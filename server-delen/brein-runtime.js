'use strict';
// server-delen/brein-runtime.js — uit server.js geknipt (regels 787–904 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HOME, fs, logError, modelFout, ontleedModel, path, schrijfLog, serverEchteHome, serverPad } = S;
// ── Tweede/derde brein: runtime-schakelaar (claude | codex | gemini) ────────
// Eén pod, drie CLI's (claude, codex, agy), één schakelaar. De keuze per beurt komt, in deze
// volgorde, uit: (1) body.runtime, (2) een modelalias met voorvoegsel,
// (3) runtime.json op het volume (de maandstand), (4) 'claude'.
// runtime.json: { "default": "claude", "fallback": "", "models": { "codex": "gpt-6.3-astra" } }
// 'fallback' staat standaard LEEG: David wil kiezen, niet parallel draaien.
// Staat hij gevuld, dan neemt het andere brein een beurt over als het eerste
// een limietfout geeft - zonder sessiegeheugen, met één regel uitleg vooraf.
const RUNTIMES_LIJST = ['claude', 'codex', 'gemini'];
// Review-fix A3: geen gewoon object als lookup (dan komt 'constructor' erdoor).
const RUNTIMES = Object.create(null); RUNTIMES_LIJST.forEach(function (r) { RUNTIMES[r] = true; });
const RUNTIME_FILE = serverPad('runtime', process.env.RUNTIME_FILE, serverEchteHome('runtime.json'), path.join(HOME, 'runtime.json'));
const CODEX_HOME = serverPad('codex_home', process.env.CODEX_HOME, serverEchteHome('.codex'), path.join(HOME, '.codex'));
const CODEX_SESSIONS_DIR = path.join(CODEX_HOME, 'sessions');
// Derde brein (27-9-2026): Antigravity CLI. Login, gesprekken en config staan op het volume onder
// ~/.gemini; het binaire bestand komt uit het image (/usr/local/bin) of, tot dat image draait, uit
// de proefinstallatie op het volume. AGY_BIN in de omgeving gaat voor.
const GEMINI_HOME = path.join(HOME, '.gemini');
const AGY_STATE = path.join(GEMINI_HOME, 'antigravity-cli');
const AGY_CONV_DIR = path.join(AGY_STATE, 'conversations');
const AGY_TOKEN = path.join(AGY_STATE, 'antigravity-oauth-token');
const AGY_BIN = (function () {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  try { fs.accessSync('/usr/local/bin/agy', fs.constants.X_OK); return '/usr/local/bin/agy'; } catch (e) {}
  return path.join(HOME, '.local', 'bin', 'agy');
})();

const AL_GEMELD_ONGELDIG = new Set();   // leesRuntime draait elke beurt; één logregel per foute waarde is genoeg
function leesRuntime() {
  const std = { default: 'claude', fallback: '', models: {} };
  try {
    const j = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8'));
    if (j && RUNTIMES[j.default]) std.default = j.default;
    // wv3931 (2C77): de brein-terugval is weg (0 terugvalbeurten sinds 28-10, nooit ingesteld); een oud veld fallback telt niet
    if (j && j.models && typeof j.models === 'object') {
      // Ook wat er in het bestand staat, wordt getoetst (review 23-9): een ongeldige waarde daar liet
      // anders élke beurt op een onbestaand model draaien. Die waarde valt weg en komt in /health.
      for (const k in j.models) {
        const v = j.models[k] == null ? '' : String(j.models[k]);
        const ont = RUNTIMES[k] ? ontleedModel(v) : null;
        if (RUNTIMES[k] && !modelFout(v, k, ont)) std.models[k] = ont.model;
        else {
          std.ongeldig = (std.ongeldig || []).concat(k + '=' + v.slice(0, 40));
          if (!AL_GEMELD_ONGELDIG.has(k + '=' + v)) { AL_GEMELD_ONGELDIG.add(k + '=' + v); logError('runtime-model-ongeldig', { name: 'ModelOngeldig', code: k }); }
        }
      }
    }
  } catch (e) {
    // Geen bestand = de standaard. Een bestand dat er WEL is maar niet leest, is
    // een stille terugval op Claude - dat mag niet onopgemerkt (review-fix A5).
    if (e && e.code !== 'ENOENT') logError('runtime-lezen', e);
  }
  if (std.fallback === std.default) std.fallback = '';
  return std;
}
function schrijfRuntime(r) {
  // Atomair: eerst een tijdelijk bestand, dan hernoemen. Een half geschreven
  // runtime.json zou anders bij de volgende beurt stil op Claude terugvallen.
  const tmp = RUNTIME_FILE + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify({ default: r.default, fallback: r.fallback || '', models: r.models || {} }, null, 2));
  fs.renameSync(tmp, RUNTIME_FILE);
}

// De schakelaar zetten (POST /runtime en, met een vaste witte lijst ervoor, POST /app/modellen; wv138). Alleen de
// meegegeven velden veranderen; models wordt per sleutel samengevoegd. Geeft { stand } of { fout } of { schrijffout }.
function runtimeZet(d, bron) {
  const stand = leesRuntime();
  if (d.default != null) {
    const v = String(d.default).trim().toLowerCase();
    if (!RUNTIMES[v]) return { fout: { error: 'onbekende-runtime', melding: 'onbekende runtime; geldig zijn: ' + RUNTIMES_LIJST.join(', '), lengte: v.length } };
    stand.default = v;
  }
  if (d.fallback != null && String(d.fallback).trim()) {   // wv3931: leeg mag (niets te doen), een brein niet meer
    return { fout: { error: 'terugval-weg', melding: 'de terugval op een ander brein bestaat niet meer (wv3931)', lengte: String(d.fallback).trim().length } };
  }
  if (d.models && typeof d.models === 'object') {
    for (const k in d.models) {
      if (!RUNTIMES[k]) return { fout: { error: 'onbekende-runtime', melding: 'onbekende runtime in models: geldig zijn ' + RUNTIMES_LIJST.join(', '), lengte: String(k).length } };
      const v = d.models[k] == null ? '' : String(d.models[k]);
      const ont = ontleedModel(v);
      const fout = modelFout(v, k, ont);
      if (fout) return { fout: fout };
      stand.models[k] = ont.model;   // opgeslagen als volledig model-id, niet als alias
    }
  }
  if (stand.fallback === stand.default) stand.fallback = '';
  try { schrijfRuntime(stand); } catch (e) { logError('runtime-schrijf', e); return { schrijffout: true }; }
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'runtime-gezet', default: stand.default, fallback: stand.fallback || '-', bron: bron || 'api' }));
  return { stand: stand };
}

// Geeft { runtime, model } terug, of { fout } bij een onbekende runtime.
// 'model' is voor claude de ANTHROPIC_MODEL-waarde (bestaand gedrag), voor
// codex de waarde achter -m.
function resolveKeuze(d) {
  const stand = leesRuntime();
  let runtime = '';
  const ruw = (d && d.runtime != null) ? String(d.runtime).trim().toLowerCase() : '';
  if (ruw) {
    if (!RUNTIMES[ruw]) return { fout: { error: 'onbekende-runtime', melding: 'onbekende runtime; geldig zijn: ' + RUNTIMES_LIJST.join(', ') + ' (of leeg voor de standaard)', lengte: ruw.length } };
    runtime = ruw;
  }
  const ont = ontleedModel(d && d.model);
  const fout = modelFout(d && d.model, runtime, ont);
  if (fout) return { fout: fout };
  if (!runtime) runtime = ont.runtime || stand.default;
  let model = ont.model;
  if (!model && stand.models && typeof stand.models[runtime] === 'string') model = stand.models[runtime];
  return { runtime: runtime, model: model, fallback: '' };   // wv3931: geen brein-terugval meer
}

// Sessiegeheugen per brein: dezelfde chat heeft bij Claude een session_id, bij
// Codex een thread_id en bij Gemini een conversation_id; die leven naast elkaar
// in chat_sessions.json. Claude houdt de kale sleutel (bestaand gedrag).
function sessieSleutel(key, runtime) {
  if (!key) return '';
  return (runtime && runtime !== 'claude') ? runtime + ':' + key : key;
}
  return { AGY_BIN, AGY_CONV_DIR, AGY_TOKEN, CODEX_HOME, CODEX_SESSIONS_DIR, GEMINI_HOME, RUNTIMES, RUNTIMES_LIJST, leesRuntime, resolveKeuze, runtimeZet, sessieSleutel };
};
