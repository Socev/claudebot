'use strict';
// server-delen/gereedschap-lezen.js — uit server.js geknipt (regels 1272–1332 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { effortVoor } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): beurtStroom
// ── Gereedschap 'lezen' (5-10-2026, akkoord David) ──────────────────────────
// WAAROM. De Mail Processor stuurt sinds 5-10 mailtekst en pdf's van derden naar /run. Die beurten draaiden met
// alle gereedschappen van de pod (Bash, MCP, de hele vault), dus een prompt-injectie in een mail kon meer dan een
// samenvatting teruggeven. Met gereedschap: 'lezen' draait de beurt in de CLI-stand --restricted:
// - cwd is de eigen jobmap (in/ + out/); --restricted beperkt de bestandstools tot die map (Read buiten de map en
//   Write buiten de map worden geweigerd - gemeten 5-10 met claude 2.1.288);
// - --tools laat alleen Read, Glob, Grep en Write over: geen Bash, Edit, WebFetch, Skill of Agent;
// - --strict-mcp-config zonder --mcp-config: geen MCP-servers; --restricted negeert ook user/project-settings;
// - --restricted weigert bypassPermissions, dus acceptEdits + --permission-prompts none: wat zou vragen, wordt geweigerd;
// - geen sessiegeheugen, geen lessenblok, alleen het claude-brein zonder terugval;
// - de omgeving is een ALLOWLIST (review Fable 5-10): alleen wat de CLI nodig heeft, dus geen enkele sleutel behalve
//   de eigen inlogtoken - ook niet de Telegram-sessie of het backupwachtwoord, mocht er ooit een leespad bijkomen;
// - uitvoer begrensd op GEREEDSCHAP_LEZEN_MAX_UIT bytes in totaal (een injectie mag geen 50 bestanden van 19 MB maken);
// - het transcript (met mailinhoud) wordt na de beurt weggegooid, net als de jobmap zelf.
// Restpunt buiten deze grens: de uitvoer (samenvatting, pdf-markdown) wordt later door de nachtverwerking gelezen;
// daar blijft het "gegevens, geen instructies".
// Standaard (veld leeg) verandert er niets voor andere aanroepers. Elke andere waarde = 400.
const GEREEDSCHAP_LEZEN_TOOLS = 'Read,Glob,Grep,Write';
const GEREEDSCHAP_LEZEN_ENV_MAG = ['HOME', 'PATH', 'TZ', 'LANG', 'LC_ALL', 'TMPDIR', 'NODE_VERSION', 'DISABLE_AUTOUPDATER',
  'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_EFFORT'];
const GEREEDSCHAP_LEZEN_MAX_UIT = 30 * 1024 * 1024;
function claudeBasisArgs(opts) {
  // wv5147: de gedeelde Cijfer-Meester-bot. Geen enkel ingebouwd gereedschap (--tools ""), alleen het luik; --restricted slaat CLAUDE.md, instellingen
  // en skills over, --settings zet ook het geheugen uit. Zonder luik geen beurt (dicht). Alleen cijfermeester-bot.js zet deze stand.
  if (opts && opts.gereedschap === 'cijfers') {
    const l = opts.luik;
    if (!l || !l.cfg || !l.systeem) throw new Error('cijfers zonder luik');
    return ['-p', '--output-format', 'json', '--restricted', '--strict-mcp-config', '--mcp-config', l.cfg, '--tools', '', '--allowedTools', 'mcp__cijfers',
      '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--settings', JSON.stringify({ autoMemoryEnabled: false, claudeMdExcludes: ['/**'] }),
      '--effort', effortVoor(opts), '--system-prompt', l.systeem];
  }
  if (opts && opts.gereedschap === 'lezen') {
    return ['-p', '--output-format', 'json', '--restricted', '--strict-mcp-config', '--tools', GEREEDSCHAP_LEZEN_TOOLS,
      '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--effort', effortVoor(opts)];
  }
  // wv3824 (nr 452 stap 2): app-beurten (opts.stroom) als stream-json met partial messages, zodat de wachtbel de tekst ziet groeien;
  // beurt-stroom.js leest het en geeft finalize dezelfde result-regel als --output-format json. Zonder de module: json zoals vroeger.
  if (opts && opts.stroom && S.beurtStroom) return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--permission-mode', 'bypassPermissions', '--effort', effortVoor(opts)];
  return ['-p', '--output-format', 'json', '--permission-mode', 'bypassPermissions', '--effort', effortVoor(opts)];
}
// '' = standaard, 'lezen' = beperkt; null bij een onbekende waarde.
function leesGereedschap(w) {
  if (w == null || w === '') return '';
  const k = String(w).trim().toLowerCase();
  return k === 'lezen' ? 'lezen' : null;
}

// wv339: tokens en duur van één claude -p-aanroep (usage, total_cost_usd = lijsttarief-equivalent, géén factuur: de pod
// draait op het abonnement), zonder inhoud. Gebruikt door de kostenmeting van de telefoon (tel-kosten.jsonl).
function claudeVerbruik(j) {
  const u = j.usage || {};
  return { in: u.input_tokens || 0, cache_lees: u.cache_read_input_tokens || 0, cache_schrijf: u.cache_creation_input_tokens || 0, uit: u.output_tokens || 0,
    usd_lijst: typeof j.total_cost_usd === 'number' ? Math.round(j.total_cost_usd * 10000) / 10000 : null, ms: j.duration_ms || null, api_ms: j.duration_api_ms || null,
    calls: j.num_turns || null, modellen: j.modelUsage && typeof j.modelUsage === 'object' ? Object.keys(j.modelUsage) : [] };
}
// Allowlist (gereedschap 'lezen', beperkt=auto en sinds wv424 elke Socev-sessie buiten de machinekamer): alleen de genoemde
// namen uit de podomgeving. Geldt voor alle drie de breinen (claude, codex, agy).
function basisOmgeving(opts) {
  const envMag = (opts && (opts.gereedschap === 'lezen' || opts.gereedschap === 'cijfers')) ? GEREEDSCHAP_LEZEN_ENV_MAG : (opts && opts.envMag) || null;
  if (!envMag) {
    if (!(opts && Array.isArray(opts.envWeg) && opts.envWeg.length)) return process.env;
    const v = Object.assign({}, process.env);   // wv640: volle omgeving min MK_ENV_WEG van deze sessie
    opts.envWeg.forEach(function (k) { delete v[k]; });
    return v;
  }
  const b = {};
  envMag.forEach(function (k) { if (process.env[k] != null) b[k] = process.env[k]; });
  return b;
}
  return { GEREEDSCHAP_LEZEN_MAX_UIT, basisOmgeving, claudeBasisArgs, claudeVerbruik, leesGereedschap };
};
