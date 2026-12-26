#!/usr/bin/env bash
# Toets wv5214 (26-12-2026): het snelle antwoord in het gesprek, einde tot einde op de echte server.js met nep-claude (opzet uit test/beurt-stroom.sh).
#   1 vaste laag: antwoord zonder beurt (geen claude-aanroep), veld snel in uitslag, geschiedenis en app-log, ook in de machinekamer
#   2 de volgende grote beurt krijgt vraag en antwoord één keer mee; Zoek verder gaat altijd de gewone weg
#   3 middenweg: ZEKER = het antwoord, de grote beurt start niet; NIET = de grote beurt start gewoon en er blijft niets staan
#   5 het veld Zoek snel geeft uit dezelfde registers hetzelfde antwoord
#   4 uitknop: alles de gewone weg
# Kruisproef: op main (zonder snel-antwoord) is 1 en 3 rood. Alle gegevens zijn verzonnen.
set -u
cd "$(dirname "$0")/.." || exit 1
node - <<'JS'
'use strict';
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'snel-antwoord-'));
let goed = 0, fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500) + ']' : '')); if (ok) goed++; else fout++; }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => crypto.randomBytes(n).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const SE = (event, parent) => JSON.stringify({ type: 'stream_event', event: event, session_id: 's', parent_tool_use_id: parent || null, uuid: hex(4) });
const blokStart = (i, type) => SE({ type: 'content_block_start', index: i, content_block: type === 'text' ? { type: 'text', text: '' } : { type: type, id: 'x', name: 'Bash', input: {} } });
const delta = (i, t) => SE({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: t } });

// ── B en C: echte server.js ────────────────────────────────────────────────────────────────────────────────────────────
fs.mkdirSync(path.join(W, 'bin'));
const ARGLOG = path.join(W, 'args.jsonl');
// nep-claude: SLEUTEL bepaalt het scenario; stroomt bij stream-json in stukjes met pauzes, anders één json-object
fs.writeFileSync(path.join(W, 'bin', 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), prompt = a[a.length - 1];
const sleutel = (/SLEUTEL:([a-z0-9]+)/.exec(prompt) || [])[1] || 'x';
const fmt = a[a.indexOf('--output-format') + 1];
const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : a.includes('--resume') ? a[a.indexOf('--resume') + 1] : 'klein';
const lang = a.includes('--system-prompt') ? '' : prompt;
fs.appendFileSync(${JSON.stringify(ARGLOG)}, JSON.stringify({ klein: a.includes('--system-prompt'), prompt: lang, sleutel, fmt, partial: a.includes('--include-partial-messages'), verbose: a.includes('--verbose') }) + '\\n');
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const tp = path.join(proj, sid + '.jsonl');
fs.appendFileSync(tp, JSON.stringify({ type: 'user', message: { role: 'user', content: prompt }, timestamp: new Date().toISOString() }) + '\\n');
const klein = a.includes('--system-prompt');
const stukken = klein ? (/hond/.test(fs.readFileSync(0, 'utf8').split('VRAAG VAN DAVID').pop()) ? ['De hond is ', 'geboren in **mei 2020**.', '\\nBRON: 1'] : ['NIET']) : ['Groot antwoord.'];
const tekst = stukken.join('');
const isFout = sleutel === 'limiet';
const res = { type: 'result', subtype: 'success', is_error: isFout, result: isFout ? "You've hit your limit · resets 7pm" : tekst, session_id: sid,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 }, total_cost_usd: 0.01, num_turns: 1,
  modelUsage: { 'claude-opus-5-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 5, cacheCreationInputTokens: 0, costUSD: 0.01 } } };
const pauze = /traag/.test(prompt) ? 600 : 30;
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
const se = (ev) => JSON.stringify({ type: 'stream_event', event: ev, session_id: sid, parent_tool_use_id: null, uuid: 'u' });
(async () => {
  if (fmt !== 'stream-json') { await slaap(pauze); process.stdout.write(JSON.stringify(res)); return process.exit(0); }
  const w = (s) => process.stdout.write(s + '\\n');
  w(JSON.stringify({ type: 'system', subtype: 'init', session_id: sid }));
  w(se({ type: 'message_start', message: { id: 'm' } }));
  w(se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
  for (let i = 0; i < stukken.length; i++) {
    if (sleutel === 'breek' && i === 4) { await slaap(pauze); process.stderr.write('kapot\\n'); return process.exit(1); }
    w(se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: stukken[i] } }));
    w(se({ type: 'ping' }));
    await slaap(pauze);
  }
  w(se({ type: 'content_block_stop', index: 0 }));
  w(se({ type: 'message_stop' }));
  if (sleutel === 'geenresult') { process.stdout.write('Error: iets ging mis\\n'); return process.exit(1); }
  fs.appendFileSync(tp, JSON.stringify({ type: 'assistant', message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: tekst }], stop_reason: 'end_turn' }, timestamp: new Date().toISOString() }) + '\\n');
  process.stdout.write(JSON.stringify(res));   // zonder newline, zoals de CLI aan het eind
  process.exit(0);
})();
`, { mode: 0o755 });

const sb = http.createServer((q, r) => { let b = ''; q.on('data', (c) => b += c); q.on('end', () => {
  if (q.url.indexOf('/cdn-cgi/access/certs') === 0) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ keys: [jwk] })); }
  if (q.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify([{ actieve_kant: 'olares', sinds: '2026-10-01T00:00:00Z' }])); }
  r.writeHead(201, { 'content-type': 'application/json' }); r.end('[]'); }); });
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256' });

sb.listen(0, '127.0.0.1', async () => {
  const d = path.join(W, 'srv');
  ['home', 'vault', 'repo', 'io', 'jobout', 'app-data', 'app-log'].forEach((m) => fs.mkdirSync(path.join(d, m), { recursive: true, mode: 0o700 }));
  const DATA = path.join(d, 'app-data'), TEAM = 'http://127.0.0.1:' + sb.address().port, AUD = 'a'.repeat(64), CLIENT = 'proefclient.access', POORTGEHEIM = 'p'.repeat(64);
  const APPARAAT = 'abcdef0123456789', APP_GEHEIM = hex(32), SESSIE = hex(32);
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ access_team: TEAM, access_aud: AUD, servicetoken_client_id: CLIENT, herkomst: 'https://app.socev.dev', rp_id: 'app.socev.dev' }));
  fs.writeFileSync(path.join(DATA, 'apparaten.json'), JSON.stringify({ versie: 1, ooit_gekoppeld: true, apparaten: [{ id: APPARAAT, naam: 'Proef', actief: true, soort: 'reist', cookie_hash: sha(APP_GEHEIM), credential: { id: 'cred1' }, gekoppeld: new Date().toISOString() }] }), { mode: 0o600 });
  fs.writeFileSync(path.join(DATA, 'sessies.json'), JSON.stringify({ versie: 1, sessies: { [sha(SESSIE)]: { apparaat: APPARAAT, credential: 'cred1', start: Date.now() - 1000, tot: Date.now() + 3 * 3600000 } } }), { mode: 0o600 });
  const N = path.join(d, 'nmbrs'), V = path.join(d, 'vault', '20_Prive'); fs.mkdirSync(N, { recursive: true }); fs.mkdirSync(V, { recursive: true });
  fs.writeFileSync(path.join(V, 'Hond.md'), '# Hond\n- De hond is geboren in mei 2020.\n');
  fs.writeFileSync(path.join(N, 'mensen.json'), JSON.stringify({ op: new Date().toISOString(), mensen: [{ id: '1', bedrijf: 'TG', naam: 'Fenna van Dorsten', geb: '1990-04-05', tel: ['0611111111'], mail: ['fenna@voorbeeld.nl'], adres: { straat: 'Eikenlaan 1', postcode: '1234 AB', plaats: 'Proefstad' }, functie: 'assistente', begin: '2025-01-01', eind: null, rooster: [] }] }));
  fs.writeFileSync(path.join(d, 'contacten.json'), '[]');
  const poort = vrijePoort();
  Object.assign(process.env, {
    PATH: path.join(W, 'bin') + ':' + process.env.PATH, LANG: 'C.UTF-8', TZ: 'Europe/Amsterdam',
    HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'),
    APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: DATA, APP_UIT_BESTAND: path.join(d, 'app-uit'), APP_UPLOAD_DIR: path.join(d, 'upload'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
    JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
    RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'),
    OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', N8N_API_KEY: '',
    SUPABASE_URL: TEAM, SUPABASE_SERVICE_ROLE: 'nep', SOCEV_KANT: 'olares', ROL_BESTAND: path.join(d, 'uitwijk-rol'),
    APP_POORT_SECRET: POORTGEHEIM, PORT: String(poort), MAX_AGENTS: '20', NMBRS_DIR: N, VERLOF_DIR: path.join(d, 'verlof'), SNEL_PROEF_CONTACTEN: path.join(d, 'contacten.json'), SNEL_UIT: path.join(d, 'snel-uit'), ZOEK_SNEL_SCHAKELAAR: path.join(d, 'zs.json'), MIDDEN_UIT: path.join(d, 'midden-uit'), VOORPOST_UIT: path.join(d, 'voorpost-uit') });
  fs.writeFileSync(path.join(d, 'voorpost-uit'), '');
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN; delete process.env.SOCEV_AGENT_RUN; delete process.env.ANTHROPIC_MODEL;
  fs.writeFileSync(path.join(d, 'runtime.json'), JSON.stringify({ default: 'claude', fallback: '', models: { claude: 'claude-opus-5-5' } }));
  const SRV = path.join(d, 'server.js');
  fs.writeFileSync(SRV, require(require('path').resolve('test/server-bron.js')).plat() + '\n;global.__proefRunClaude = runClaude;\n');
  for (const m of ['beurt-stroom.js', 'beurt-stappen.js']) if (fs.existsSync(m)) fs.copyFileSync(m, path.join(d, m));
  for (const m of fs.readdirSync('.')) if (/\.js$/.test(m) && !fs.existsSync(path.join(d, m))) { try { fs.symlinkSync(path.resolve(m), path.join(d, m)); } catch (e) {} }
  try { fs.symlinkSync(path.resolve('node_modules'), path.join(d, 'node_modules')); } catch (e) {}
  require(SRV);
  const req = (methode, pad, body, koppen) => new Promise((ok) => {
    const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: methode, headers: Object.assign({ 'content-type': 'application/json' }, koppen || {}) }, (res) => {
      let b = ''; res.on('data', (c) => b += c); res.on('end', () => { let j; try { j = JSON.parse(b); } catch (e) { j = { raw: b }; } j._status = res.statusCode; ok(j); }); });
    r.on('error', (e) => ok({ _status: 0, fout: e.message })); if (body) r.write(JSON.stringify(body)); r.end(); });
  for (let i = 0; i < 100; i++) { const h = await req('GET', '/health'); if (h._status === 200) break; await slaap(200); }
  const aanroepen = () => { try { return fs.readFileSync(ARGLOG, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (e) { return []; } };
  try {
    // ── C: app-beurt end-to-end ──
    const jwt = () => { const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const kop = b({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), inh = b({ iss: TEAM, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600, common_name: CLIENT });
      return kop + '.' + inh + '.' + crypto.sign('RSA-SHA256', Buffer.from(kop + '.' + inh), privateKey).toString('base64url'); };
    const K = () => ({ 'x-app-poort': POORTGEHEIM, 'cf-access-jwt-assertion': jwt(), 'x-app-apparaat': APPARAAT + '.' + APP_GEHEIM, 'x-app-sessie': SESSIE, 'x-app-ua': 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/141.0' });
    let nr = 0;
    const beurt = async (kanaal, tekst, extra) => {
      const t0 = Date.now(), r = await req('POST', '/app/beurt', Object.assign({ kanaal, beurt_id: 'proef-snel-' + String(++nr).padStart(3, '0'), tekst }, extra), K()); let u = {}; const delen = [];
      for (let i = 0; i < 100; i++) { u = await req('POST', '/app/uitslag', { job_id: r.job_id }, K()); if (u.klaar) break; if (u.deel) delen.push(u.deel); await slaap(60); }
      return { r, u, ms: Date.now() - t0, delen };
    };
    await slaap(300);
    const a1 = await beurt('hoofd', 'Adres Fenna?');
    toets('1 vaste laag: het antwoord, met wie het is en de bron', a1.u.klaar && /Eikenlaan 1, 1234 AB Proefstad/.test(a1.u.antwoord) && /Nmbrs/.test(a1.u.antwoord) && a1.u.snel === true, a1.u);
    toets('1 geen enkele claude-aanroep, binnen een seconde', aanroepen().length === 0 && a1.ms < 1000, [aanroepen().length, a1.ms]);
    await slaap(200); const log = () => fs.readFileSync(path.join(d, 'app-log', 'hoofd.' + 'jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    toets('1 app-log heeft het veld snel; geschiedenis geeft het door', log()[0].snel && log()[0].snel.laag === 'vast' && (await req('GET', '/app/geschiedenis/hoofd', null, K())).items[0].snel === true, log()[0]);
    const a2 = await beurt('hoofd', 'SLEUTEL:x schrijf een gedicht'), p2 = aanroepen().filter((x) => !x.klein).pop();
    toets('2 volgende grote beurt: krijgt vraag en antwoord mee', /Groot antwoord/.test(a2.u.antwoord) && !a2.u.snel && p2 && /Adres Fenna\?/.test(p2.prompt) && /Eikenlaan 1/.test(p2.prompt), p2 && p2.prompt.slice(-600));
    await beurt('hoofd', 'SLEUTEL:x schrijf er nog een'); toets('2 daarna niet nog een keer', !/Eikenlaan/.test(aanroepen().filter((x) => !x.klein).pop().prompt));
    const a3 = await beurt('hoofd', 'Zoek verder: Adres Fenna?'), p3 = aanroepen().filter((x) => !x.klein).pop();
    toets('2 Zoek verder = een gewone beurt met uitleg erbij', /Groot antwoord/.test(a3.u.antwoord) && /tikte op "Zoek verder"/.test(p3.prompt), p3.prompt.slice(-300));
    const mk = await beurt('machinekamer', 'mail Fenna'); toets('1 ook in de machinekamer', /fenna@voorbeeld\.nl/.test(String(mk.u.antwoord)) || mk.r._status === 503, mk);
    const n0 = aanroepen().filter((x) => !x.klein).length, m1 = await beurt('hoofd', 'Hoe oud is de hond?');
    toets('3 middenweg: zeker = het antwoord, grote beurt start niet', /mei 2020/.test(m1.u.antwoord) && /Bron: Hond/.test(m1.u.antwoord) && !/BRON: 1/.test(m1.u.antwoord) && m1.u.snel === true && aanroepen().filter((x) => !x.klein).length === n0, m1.u);
    const m2 = await beurt('hoofd', 'Hoe oud is de kat?'); toets('3 middenweg: NIET = gewone beurt, niets blijft staan', /Groot antwoord/.test(m2.u.antwoord) && !m2.u.snel && !m2.delen.some((x) => /NIET/.test(x)), m2);
    const m3 = await beurt('hoofd', 'Wat vind je van de hond?'); toets('3 oordeel gaat niet naar de middenweg', /Groot antwoord/.test(m3.u.antwoord) && !m3.u.snel);
    const h = await req('GET', '/health'); toets('health telt, zonder inhoud', h.snel_antwoord && h.snel_antwoord.goed >= 2 && h.snel_antwoord.midden.goed === 1 && !/Fenna|hond/i.test(JSON.stringify(h.snel_antwoord)), h.snel_antwoord);
    fs.writeFileSync(path.join(d, 'zs.json'), JSON.stringify({ aan: true }));
    const z1 = await req('POST', '/app/zoek-snel', { zoek_id: 'ab'.repeat(8), tekst: 'adres Fenna' }, K()); toets('5 Zoek snel geeft hetzelfde antwoord', z1.soort === 'antwoord' && /Eikenlaan 1/.test(z1.tekst) && z1.waarden.length === 1 && /Nmbrs/.test(z1.bronnen[0].naam), z1);
    fs.writeFileSync(path.join(d, 'snel-uit'), ''); const u1 = await beurt('hoofd', 'Adres Fenna?'); toets('4 uitknop: de gewone weg', /Groot antwoord/.test(u1.u.antwoord) && !u1.u.snel, u1.u);
  } catch (e) { toets('geen uitzondering', false, e && e.stack); }
  console.log('\n' + goed + ' groen, ' + fout + ' rood');
  try { fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  process.exit(fout ? 1 : 0);
});
JS
