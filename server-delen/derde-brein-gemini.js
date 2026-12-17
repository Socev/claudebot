'use strict';
// server-delen/derde-brein-gemini.js — uit server.js geknipt (regels 2102–2479 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AGY_BIN, AGY_CONV_DIR, CLAUDE_EFFORT, CLI_VERSIES, CODEX_HOME, CODEX_MK, CODEX_MK_HOME, FG_MAX_MS, GEMINI_HOME, INACT_MS, KILL_GRACE_MS, MAX_FILE, VAULT, WATCH_INTERVAL_MS, account1Vangnet, account2MeetRonde, basisOmgeving, fs, isLimietFout, logError, metOomEerst, newestMtimeIn, path, runClaude, runCodex, schrijfLog, serverPad, serverProefDeel, spawn, weesSpawnMeld } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): ACCOUNT2_AUTHFOUT, ACCOUNT2_AUTH_BLOK_MS, ACCOUNT2_BLOK_MS, account2, account2Blok, account2Tank, laatsteModelfout
// ── Derde brein: Gemini via de Antigravity CLI ('agy') ──────────────────────
// Zelfde contract als runClaude/runCodex: resolvet met { ok, output, session_id, ... }.
// Aanroep (gemeten tegen agy 1.2.12, 27-9-2026):
//   agy --output-format json --dangerously-skip-permissions [--model <id>] [--effort <niveau>]
//       [--conversation <id>] --print=<prompt>
// - Eén JSON-object op stdout, pas aan het eind: { conversation_id, status: SUCCESS|ERROR,
//   response, error, duration_seconds, num_turns, usage }.
// - De exitcode zegt niets (0 ook bij de meeste fouten, 1 bij een onbekend model): alleen status/error tellen.
// - De prompt gaat als --print=<prompt> mee, in één argument: zo wordt een prompt die met
//   '-' begint (Telegram-bullet) niet als vlag gelezen. Gemeten met "- bullet test".
// - --effort botst met een model-id dat zelf al een niveau draagt (gemini-3.1-pro-low +
//   --effort high = fout) en wordt voor sommige modellen niet ondersteund. Daarom alleen
//   meegeven als het model-id geen niveau draagt, en bij die fout één keer zonder.
// - Een onbekend --conversation-id geeft GEEN fout: agy meldt op stderr "not found" en
//   begint stil een nieuw gesprek met een ander id. Dat zien we aan het teruggegeven id.
// - Eén keer gezien (27-9): status ERROR met lege error bij de eerste MCP-load -> één
//   herkansing, maar ALLEEN als er nog niets gebeurd is (num_turns 0 en geen gespreksactiviteit):
//   anders zou een beurt die al taken of concepten maakte alles dubbel doen (review 27-9).
// - Hartslag: agy schrijft elk gesprek live naar conversations/<id>.db(-wal) (SQLite in
//   WAL-modus; de .db zelf verandert pas bij het afsluiten). Gemeten 27-9.
// agy 1.5.30 kent none|low|medium|high|xhigh|max, maar niet elk model heeft xhigh (Gemini 4 Carbon niet): xhigh blijft high.
const AGY_EFFORT = CLAUDE_EFFORT === 'xhigh' ? 'high' : CLAUDE_EFFORT;
function agyEffortVoor(model) {
  return (model && /-(low|medium|high|xhigh|max)$/i.test(model)) ? '' : AGY_EFFORT;   // wv4837: ook -xhigh draagt zelf het niveau
}
function agyGesprekMtime(basis) {
  let m = 0;
  ['', '-wal'].forEach(function (s) { try { const t = fs.statSync(basis + s).mtimeMs; if (t > m) m = t; } catch (e) {} });
  return m;
}

function agyPoging(prompt, conversationId, outdir, cwd, model, effort, opts) {
  const inactMs = (opts && opts.inactMs) || INACT_MS;
  const maxMs = (opts && opts.maxMs) || FG_MAX_MS;
  const progress = (opts && opts.progress) || {};
  return new Promise(function (resolve) {
    const args = ['--output-format', 'json', '--dangerously-skip-permissions'];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    if (conversationId) args.push('--conversation', conversationId);
    // Eigen tijdgrens van agy, één minuut onder de onze (gemeten 27-9): zonder die grens wacht agy na
    // zijn antwoord op achtergrondprocessen die het model zelf startte (tot 30 min), en is een al klaar
    // antwoord bij een kill van de watchdog weg. Met de grens ruimt agy die processen op en geeft hij zijn
    // antwoord. Let op: de grens kapt ook een lopende beurt af - dan staat er op stderr "returning
    // partial output" en melden wij 'afgebroken-bovengrens', niet ok.
    args.push('--print-timeout', Math.max(Math.floor((maxMs - 60 * 1000) / 1000), 60) + 's');
    args.push('--print=' + prompt);
    // Automatische update uit: een CLI die zichzelf midden in een beurt vervangt, is niet
    // meer de versie die in /health staat.
    const env = Object.assign({}, basisOmgeving(opts), { OUTDIR: outdir, AGY_CLI_DISABLE_AUTO_UPDATE: '1' }, (opts && opts.env) || {});
    delete env.CLAUDE_OAUTH_TOKEN_2;   // wv781
    const t0 = Date.now();
    let child;
    try {
      child = metOomEerst(function () { return spawn(AGY_BIN, args, { cwd: cwd, env: env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); });
    } catch (e) { return resolve({ ok: false, error: 'gemini-fout', output: String(e), runtime: 'gemini' }); }
    weesSpawnMeld(opts, child, null, null);
    let out = '', err = '', lastStdout = t0, killedReason = null;

    // Welk gespreksbestand is van ons? Bij hervatten het bestaande; anders het eerste
    // bestand dat ná de start verschijnt (net als bij runClaude). Fail-open.
    const preexisting = {};
    try { fs.readdirSync(AGY_CONV_DIR).forEach(function (n) { preexisting[n] = true; }); } catch (e) {}
    let pinned = null;
    if (conversationId && preexisting[conversationId + '.db']) pinned = path.join(AGY_CONV_DIR, conversationId + '.db');
    function gespreksMtime() {
      try {
        if (pinned) return agyGesprekMtime(pinned);
        let newest = 0;
        const names = fs.readdirSync(AGY_CONV_DIR);
        for (let i = 0; i < names.length; i++) {
          if (!/\.db(-wal)?$/.test(names[i])) continue;
          let st; try { st = fs.statSync(path.join(AGY_CONV_DIR, names[i])); } catch (e) { continue; }
          if (st.mtimeMs <= t0) continue;
          // Alleen een NIEUWE .db is van ons. Een hervat gesprek van een buurman krijgt ook een
          // vers -wal-bestand (gesloten gesprekken hebben er geen), maar zijn .db bestond al.
          const basis = names[i].replace(/-wal$/, '');
          if (!preexisting[basis]) { pinned = path.join(AGY_CONV_DIR, basis); return st.mtimeMs; }
          if (st.mtimeMs > newest) newest = st.mtimeMs;
        }
        return newest;
      } catch (e) { return 0; }
    }

    function killGroup(reason) {
      if (killedReason) return;
      killedReason = reason;
      try { process.kill(-child.pid, 'SIGTERM'); } catch (e) { try { child.kill('SIGTERM'); } catch (e2) {} }
      setTimeout(function () {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) {} }
      }, KILL_GRACE_MS);
    }
    // Stop-ingang (fase 2 spraakkastje): de smalle poort mag een opdracht die zij zelf startte afbreken.
    progress.stoppen = function () { killGroup('gestopt'); };

    let transcriptSeen = false;
    const watchdog = setInterval(function () {
      const now = Date.now();
      const tm = gespreksMtime();
      if (tm > t0) transcriptSeen = true;
      const act = Math.max(lastStdout, tm, newestMtimeIn(outdir, 50));
      progress.running_ms = now - t0;
      progress.last_activity_ms = now - act;
      if (now - t0 > maxMs) return killGroup('bovengrens');
      if (transcriptSeen && (now - act > inactMs)) return killGroup('inactief');
    }, WATCH_INTERVAL_MS);

    let resolved = false;
    let laatsteCode = null;
    function finish(r) {
      if (resolved) return;
      resolved = true;
      clearInterval(watchdog);
      if (r && r.exit_code === undefined) r.exit_code = laatsteCode;
      r.runtime = 'gemini';
      resolve(r);
    }
    function finalize(code) {
      laatsteCode = code;
      if (resolved) return;
      let j = null;
      try { j = JSON.parse(out); } catch (e) {
        // Vangnet: staat er ooit iets anders op stdout, dan de laatste regel die een JSON-object is.
        const regels = out.split('\n').filter(function (x) { return x.trim().charAt(0) === '{'; });
        try { if (regels.length) j = JSON.parse(regels[regels.length - 1]); } catch (e2) {}
      }
      if (j && typeof j === 'object' && j.status === 'SUCCESS' && /returning partial output/i.test(err)) {
        const minuten = Math.round((Date.now() - t0) / 60000);
        const deel = j.response != null ? String(j.response).trim() : '';
        return finish({ ok: false, error: 'afgebroken-bovengrens', running_ms: Date.now() - t0, session_id: j.conversation_id || conversationId || '',
          output: 'De opdracht is afgebroken op de absolute bovengrens: hij liep ' + minuten + ' minuten.' + (deel ? '\n\nWat er tot dan toe stond:\n' + deel : '') });
      }
      if (j && typeof j === 'object' && j.status === 'SUCCESS') {
        const r = { ok: true, output: j.response != null ? String(j.response) : '', session_id: j.conversation_id || '' };
        if (j.usage) r.usage = j.usage;
        if (killedReason) r.opmerking = 'resultaat was compleet; procesgroep is daarna opgeruimd (' + killedReason + ')';
        return finish(r);
      }
      if (killedReason) {
        const minuten = Math.round((Date.now() - t0) / 60000);
        const stil = Math.round((progress.last_activity_ms || 0) / 60000);
        const uitleg = killedReason === 'bovengrens'
          ? 'De opdracht is afgebroken op de absolute bovengrens: hij liep ' + minuten + ' minuten.'
          : 'De opdracht is afgebroken wegens inactiviteit: hij liep ' + minuten + ' minuten en de laatste activiteit was ' + stil + ' minuten geleden.';
        return finish({ ok: false, error: 'afgebroken-' + killedReason, output: uitleg, session_id: conversationId || '', running_ms: Date.now() - t0 });
      }
      const fout = String((j && j.error) || '').trim();
      if (j && j.status === 'ERROR' && !fout) {
        const nietsGebeurd = !Number(j.num_turns) && !transcriptSeen;
        return finish({ ok: false, error: 'gemini-fout', herkans: nietsGebeurd ? 'leeg' : undefined,
          output: 'Gemini gaf een fout zonder uitleg (status ERROR, lege foutmelding).', session_id: conversationId || j.conversation_id || '' });
      }
      const tekst = fout || err.slice(-1000) || out.slice(-1000) || ('agy eindigde met code ' + code + ' zonder JSON');
      // Bij een fout het bestaande gesprek houden: één foute beurt mag het geheugen van de chat niet
      // vervangen door een vers id (review 27-9). Was het gesprek echt weg, dan begint agy vanzelf vers.
      const r = { ok: false, output: tekst, session_id: conversationId || (j && j.conversation_id) || '', detail: tekst.slice(0, 1000) };
      if (/conflicts with --effort|--effort(=\w+)? is not supported/i.test(tekst)) { r.error = 'gemini-fout'; r.herkans = 'effort'; }
      else if (/not recognized as a known model|invalid model selection/i.test(tekst)) {
        r.error = 'model-niet-ondersteund-door-cli';
        S.laatsteModelfout = { tijd: new Date().toISOString(), model: model || '(standaard)', melding: tekst.slice(0, 200) };
      } else r.error = (isLimietFout(tekst) || /resource.?exhausted/i.test(tekst)) ? 'limiet' : 'gemini-fout';
      finish(r);
    }

    child.stdout.on('data', function (d) { out += d; lastStdout = Date.now(); });
    child.stderr.on('data', function (d) { if (err.length < 64 * 1024) err += d; });
    child.on('close', function (code) { finalize(code); });
    child.on('exit', function (code) { setTimeout(function () { finalize(code); }, 10000); });
    child.on('error', function (e) { finish({ ok: false, error: 'gemini-fout', output: String(e) }); });
  });
}

async function runGemini(prompt, conversationId, outdir, cwd, model, opts) {
  // wv424 (Fable #5): agy laadt /tmp/agy-mcp_config.json met de n8n- en Supabase-tokens letterlijk; een smalle beurt mag daar niet op.
  if (opts && opts.envMag) return { ok: false, error: 'agy-smal-geweigerd', output: 'Het agy-brein draait alleen in de machinekamer (wv424): zijn MCP-config bevat beheersleutels. Kies claude of codex.' };
  const maxMs = (opts && opts.maxMs) || FG_MAX_MS;
  const t0 = Date.now();
  let effort = agyEffortVoor(model);
  let leegGehad = false, effortGehad = false;
  for (;;) {
    // Een herkansing krijgt de RESTTIJD, niet opnieuw de volle bovengrens.
    const rest = Math.max(maxMs - (Date.now() - t0), 60 * 1000);
    const r = await agyPoging(prompt, conversationId, outdir, cwd, model, effort, Object.assign({}, opts, { maxMs: rest }));
    if (r.herkans === 'effort' && !effortGehad) { effortGehad = true; effort = ''; continue; }
    if (r.herkans === 'leeg' && !leegGehad) {
      leegGehad = true;
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'gemini-herkansing', reden: 'lege-fout' }));
      continue;
    }
    if (r.herkans === 'leeg') r.output = 'Gemini gaf twee keer een fout zonder uitleg (status ERROR, lege foutmelding).';
    delete r.herkans;
    if (leegGehad) r.herkanst = true;
    // Onbekend gesprek: agy begon stil een nieuw gesprek. De aanroeper overschrijft de
    // sleutel met het nieuwe id; dit veld maakt zichtbaar dat het geheugen weg is.
    if (r.ok && conversationId && r.session_id && r.session_id !== conversationId) {
      r.sessie_vernieuwd = true;
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'sessie-onbekend', runtime: 'gemini' }));
    }
    return r;
  }
}

// Bij het starten: config voor agy klaarzetten (27-9-2026). Drie dingen, elke start opnieuw:
// 1. MCP. agy vult ${VAR} in headers NIET in (gemeten: supabase en n8n 'Unauthorized'), dus de
//    tokens moeten er letterlijk in. Dat bestand komt in /tmp (0600, verdwijnt bij een herstart),
//    en ~/.gemini/config/mcp_config.json wordt een symlink daarnaartoe: geen tokens op het volume.
//    Staat er een echt bestand (bv. na 'agy mcp add', dat de symlink vervangt), dan nemen we de
//    servers die we zelf niet beheren daaruit over naar /tmp en vervangen het bestand.
// 2. Persona: ~/.gemini/GEMINI.md -> CLAUDE.md in de vault (symlink, buiten de vault).
// 3. Skills: ~/.gemini/config/skills.json bevat de skillsmap van de vault.
const AGY_MCP_TMP = serverPad('agy_mcp', process.env.AGY_MCP_TMP, '/tmp/agy-mcp_config.json', serverProefDeel('agy-mcp_config.json'));
let geminiStand = { mcp: [], fout: null };
function geminiVoorbereiden() {
  const fouten = [];
  const configDir = path.join(GEMINI_HOME, 'config');
  try { fs.mkdirSync(configDir, { recursive: true }); } catch (e) {}
  // 1. MCP
  try {
    const volumePad = path.join(configDir, 'mcp_config.json');
    const beheerd = {};
    const bearer = function (tok) { return { Authorization: 'Bearer ' + tok }; };
    if (process.env.TODOIST_MCP_TOKEN) beheerd.todoist = { serverUrl: 'https://ai.todoist.net/mcp', headers: bearer(process.env.TODOIST_MCP_TOKEN) };
    if (process.env.N8N_MCP_URL && process.env.N8N_MCP_TOKEN) beheerd.n8n = { serverUrl: process.env.N8N_MCP_URL, headers: bearer(process.env.N8N_MCP_TOKEN) };
    beheerd.pubmed = { serverUrl: 'https://pubmed.mcp.claude.com/mcp' };
    let bestaand = {};
    let lst = null;
    try { lst = fs.lstatSync(volumePad); } catch (e) {}
    if (lst) {
      try { const j = JSON.parse(fs.readFileSync(volumePad, 'utf8')); if (j && j.mcpServers && typeof j.mcpServers === 'object') bestaand = j.mcpServers; } catch (e) {}
    }
    const servers = {};
    // De vier beheerde namen nooit uit het oude bestand overnemen, ook niet als hun token nu in de
    // omgeving ontbreekt: anders blijft een ingetrokken token uit /tmp stil doorwerken (review 27-9).
    const BEHEERD = ['todoist', 'supabase', 'n8n', 'pubmed'];
    for (const k in bestaand) if (BEHEERD.indexOf(k) < 0) servers[k] = bestaand[k];
    for (const k in beheerd) servers[k] = Object.assign({ disabled: false }, beheerd[k]);
    const tmp = AGY_MCP_TMP + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ mcpServers: servers }, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, AGY_MCP_TMP);
    let klopt = false;
    try { klopt = lst && lst.isSymbolicLink() && fs.readlinkSync(volumePad) === AGY_MCP_TMP; } catch (e) {}
    if (!klopt) {
      const nieuw = volumePad + '.nieuw.' + process.pid;
      try { fs.unlinkSync(nieuw); } catch (e) {}
      fs.symlinkSync(AGY_MCP_TMP, nieuw);
      fs.renameSync(nieuw, volumePad);   // atomisch: vervangt ook een echt bestand met tokens erin
    }
    geminiStand.mcp = Object.keys(servers).sort();
  } catch (e) { fouten.push('mcp: ' + String(e && e.code || e).slice(0, 80)); }
  // 2. Persona
  try {
    const gm = path.join(GEMINI_HOME, 'GEMINI.md');
    const doel = path.join(VAULT, 'CLAUDE.md');
    let lst = null; try { lst = fs.lstatSync(gm); } catch (e) {}
    if (!lst || (lst.isSymbolicLink() && fs.readlinkSync(gm) !== doel)) {
      const nieuw = gm + '.nieuw.' + process.pid;
      try { fs.unlinkSync(nieuw); } catch (e) {}
      fs.symlinkSync(doel, nieuw);
      fs.renameSync(nieuw, gm);
    } else if (!lst.isSymbolicLink()) fouten.push('GEMINI.md is een echt bestand, niet overschreven');
  } catch (e) { fouten.push('persona: ' + String(e && e.code || e).slice(0, 80)); }
  // 3. Skills
  try {
    const sj = path.join(configDir, 'skills.json');
    const map = path.join(VAULT, '.claude', 'skills');
    let j = null; try { j = JSON.parse(fs.readFileSync(sj, 'utf8')); } catch (e) {}
    if (!j || typeof j !== 'object' || Array.isArray(j)) j = {};
    if (!Array.isArray(j.entries)) j.entries = [];   // overige velden (bv. inherits) blijven staan
    if (!j.entries.some(function (x) { return x && x.path === map; })) {
      j.entries.push({ path: map });
      const tmp = sj + '.tmp.' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n');
      fs.renameSync(tmp, sj);
    }
  } catch (e) { fouten.push('skills: ' + String(e && e.code || e).slice(0, 80)); }
  geminiStand.fout = fouten.length ? fouten.join('; ') : null;
  if (fouten.length) logError('gemini-voorbereiden', { name: 'GeminiConfig', code: fouten.join('; ').slice(0, 200) });
}
// De versie van de agy die deze server echt aanroept (kan de proefinstallatie op het volume zijn).
function agyVersieMeten() {
  try {
    require('child_process').execFile(AGY_BIN, ['--version'], { timeout: 20000, env: Object.assign({}, process.env, { AGY_CLI_DISABLE_AUTO_UPDATE: '1' }) },
      function (e, stdout) { CLI_VERSIES.agy = e ? 'onbekend - ' + String(e.code || e.message || e).slice(0, 60) : String(stdout || '').trim().slice(0, 40); });
  } catch (e) { CLI_VERSIES.agy = 'onbekend'; }
}

// Eén ingang voor alle breinen. Bij Claude kijkt de bestaande code naar
// output/session_id; bij een limietfout markeren we die ook als 'limiet'
// zodat de fallback in processJob voor beide gelijk werkt.
function runBrein(runtime, prompt, sessionId, outdir, cwd, model, opts) {
  // wv1001: een mk-run alleen op claude; codex en gemini laden de vault-CLAUDE.md (~/.codex/AGENTS.md en ~/.gemini/GEMINI.md zijn er links naar)
  if (opts && opts.tekst === 'mk' && (runtime === 'codex' || runtime === 'gemini')) {
    // wv2081: de enige uitzondering is de Terra-nacontrolebundel (bundelsoort terra, eigen CODEX_MK_HOME) met een groene vóórtoets
    // van codex-mk.js (gegenereerde config zonder projectdocs, geen AGENTS.md, login-symlink, sandboxvlaggen, minimale env).
    const tr = opts.terra;
    if (runtime === 'codex' && CODEX_MK && tr && tr.wv > 0 && tr.home === CODEX_MK_HOME && tr.voortoets && tr.voortoets.ok === true && tr.run) {
      const vt = CODEX_MK.voortoets({ home: tr.home, authDoel: path.join(CODEX_HOME, 'auth.json'), args: tr.run.args, env: tr.run.env });
      if (vt.ok) return CODEX_MK.draai(tr.run).then(function (r) { r.runtime = 'codex'; return r; });
    }
    return Promise.resolve({ ok: false, error: 'mk-alleen-claude', runtime: runtime,
      output: 'Een machinekamer-beurt draait alleen op claude (wv1001): ' + runtime + ' laadt de vault-CLAUDE.md als instructie. Kies claude.' });
  }
  if (runtime === 'codex') return runCodex(prompt, sessionId, outdir, cwd, model, opts);
  if (runtime === 'gemini') return runGemini(prompt, sessionId, outdir, cwd, model, opts);
  function merk(r) {
    r.runtime = 'claude';
    if (r && !r.ok && r.error !== 'limiet' && !/^afgebroken-/.test(String(r.error || '')) && isLimietFout(r.output || r.error)) r.error = 'limiet';
    return r;
  }
  const t0 = Date.now();
  return runClaude(prompt, sessionId, outdir, cwd, model, opts).then(merk).then(async function (r) {
    // wv781: limiet of een ongeldig token op account 2 -> account 2 dicht (half uur, bij een tokenfout 6 uur) en dezelfde beurt verder
    // op account 1, in de eigen sessie (gemeten 22-10: --resume van een sessie van token 2 met token 1 werkt), met de rest van de
    // bovengrens. Alleen als account 1 Davids reserve nog heeft (Fable wv781 #1); anders blijft het 'limiet' (pauze in de tikker).
    if (!(r && r.account === 2 && !r.ok)) return r;
    const auth = r.error !== 'limiet' && S.ACCOUNT2_AUTHFOUT.test(String(r.output || '') + ' ' + String(r.error || ''));
    if (r.error !== 'limiet' && !auth) return r;
    S.account2Blok = { tot: Date.now() + (auth ? S.ACCOUNT2_AUTH_BLOK_MS : S.ACCOUNT2_BLOK_MS), reden: auth ? 'token' : 'limiet' };
    S.account2Tank = { tijd: 0, data: null };   // de oude meting zegt niets meer
    if (auth) S.account2 = { waarde: '', gehaald: Date.now(), fout: 'token geweigerd', bron: null };   // over 10 min opnieuw uit de kluis
    account2MeetRonde();   // verse rij in tankmeting_2 (status), zodat de tikker het ook ziet
    const v1 = await account1Vangnet();
    schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'account2-' + (auth ? 'token' : 'limiet'), terugval: v1.mag ? 1 : 0,
      vangnet: v1.reden, sessie: !!r.eigen_sessie }));
    if (!v1.mag) { r.error = 'limiet'; r.account2_vangnet = v1.reden; return r; }
    const sid = r.eigen_sessie || sessionId || '';
    const p2 = r.eigen_sessie ? '[Pod: je vorige poging stopte op de gebruikslimiet van het tweede abonnement; deze beurt draait op het eerste. ' +
      'Ga verder met de opdracht hierboven, waar je gebleven was. Staat de opdracht niet in je sessie, dan is dit hem:]\n\n' + prompt : prompt;
    const rest = Math.max(((opts && opts.maxMs) || FG_MAX_MS) - (Date.now() - t0), 5 * 60 * 1000);
    return runClaude(p2, sid, outdir, cwd, model, Object.assign({}, opts, { account: 1, maxMs: rest })).then(merk).then(function (r2) {
      r2.account_terugval = true; return r2;
    });
  });
}

// Eén brein per beurt. wv3931 (2C77, David Ja 22-11 18:26): de terugval op een ander brein bij een limietfout is weg (stand fallback
// leeg, 0 terugvalbeurten in api.log sinds 28-10, nooit gezet); bij een limiet blijft het 'limiet' (pauze in de tikker, account-terugval
// in runBrein blijft). Wat blijft: sessie kwijt -> één keer vers op hetzelfde brein.
function runMetFallback(keuze, prompt, sessionId, outdir, cwd, opts) {
  return runBrein(keuze.runtime, prompt, sessionId, outdir, cwd, keuze.model, opts).then(function (r) {
    if (!r.ok && r.error === 'sessie-onbekend' && sessionId) {
      // Review-fix A4: sessie kwijt -> één keer vers op hetzelfde brein; de
      // aanroeper krijgt een nieuw session_id en overschrijft de oude sleutel.
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'sessie-onbekend', runtime: keuze.runtime }));
      return runBrein(keuze.runtime, prompt, '', outdir, cwd, keuze.model, opts).then(function (r2) { r2.sessie_vernieuwd = true; return r2; });
    }
    return r;
  });
}

// wv715 (Fable #1): geen symlinks volgen. Een sessie als socev (1002) kon anders `ln -s /opt/data/bank/bunq/staat.json $OUTDIR/x`
// zetten en server.js (1001) las het voor haar in het resultaat. Mappen via lstat, bestanden met O_NOFOLLOW geopend, en het
// geopende bestand moet echt onder de uitvoermap liggen (ook tegen een map die tussen lstat en readdir een link werd).
function collectFiles(dir) {
  const res = [];
  let wortel; try { wortel = fs.realpathSync(dir); } catch (e) { return res; }
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let names; try { names = fs.readdirSync(cur); } catch (e) { continue; }
    for (let i = 0; i < names.length; i++) {
      if (cur === dir && names[i] === '.werkbestanden.json') continue;   // wv4895: versie-opgave voor Werkbestanden (appBewaar), geen bijlage
      const fp = path.join(cur, names[i]);
      let lst; try { lst = fs.lstatSync(fp); } catch (e) { continue; }
      if (lst.isDirectory()) { stack.push(fp); continue; }
      if (!lst.isFile() || lst.size > MAX_FILE) continue;
      let fd;
      try {
        fd = fs.openSync(fp, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        const st = fs.fstatSync(fd);
        let echt = ''; try { echt = fs.readlinkSync('/proc/self/fd/' + fd); } catch (e) {}
        if (!st.isFile() || st.size > MAX_FILE || echt.indexOf(wortel + path.sep) !== 0) continue;
        res.push({ name: names[i], content_base64: fs.readFileSync(fd).toString('base64'), size: st.size });
      } catch (e) { /* link, verdwenen of onleesbaar: overslaan */ }
      finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch (e) {} } }
    }
  }
  return res;
}
  return { agyVersieMeten, collectFiles, geminiStand, geminiVoorbereiden, runBrein, runMetFallback };
};
