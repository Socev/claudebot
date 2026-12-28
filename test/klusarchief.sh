#!/usr/bin/env bash
# Toets wv4698 (systeemreview 8-12, bouwlijst A3): klusrapporten in het archief, vangnet, dagregel en stopknop.
#   A  klusarchief.js puur: archiefbesluit (vraag, uitzondering, systeemwacht, kaart, vangnet), werknummers weg, dagregel, telling.
#   B  echte server.js (proefkopie): POST /bericht agentrapport → archief: true in het app-log, behalve vraag / dagstand / vangnet; vangnet = box-rij;
#      een app-klus (code-kanaal) gaat ook in het archief.
#   C  GET /app/geschiedenis: archief niet in het gesprek, wel in /archief en in het ankervenster; telling; schakelaar klusarchief-uit = oud gedrag.
#   D  nieuw-teller (appLogTijden) telt archief niet.
#   E  dagregel: één bericht, geen werknummers, grens bewaard; tweede ronde dezelfde dag niets; een blijven staand venster (crash) precies opnieuw.
#   F  POST /app/beurt/stop: een lopende beurt stopt met "Je stopte dit antwoord"; niets lopend = 409; ander kanaal = 404.
# Kruisproef: zonder de archiefvlag in berichtNieuw zijn B en C rood (zie onderaan). Raakt niets buiten een wegwerpmap.
set -u
cd "$(dirname "$0")/.." || exit 1
node - <<'JS'
'use strict';
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'klusarchief-'));
let goed = 0, fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500) + ']' : '')); if (ok) goed++; else fout++; }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => crypto.randomBytes(n).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const BRON = process.env.KA_BRON || 'server.js';

// ── A: puur ──
{
  const K = require(path.resolve('klusarchief.js'));
  const r = (slot) => '🤖 Agentrapport — x\nUitkomst: De archiefknop staat erin (wv4698).\n\nblabla\n\nVoor David: ' + slot;
  const b = (o) => K.besluit(o).uitkomst;
  toets('A1 Niets / geen slotregel / Probeer → archief', b({ tekst: r('Niets doen'), label: 'machinekamer:x' }) === 'archief' && b({ tekst: 'hallo' }) === 'archief' && b({ tekst: r('Probeer het: Apps › Energie') }) === 'archief');
  toets('A2 vraag → vraag; dagstand → uitzondering', b({ tekst: r('Niets doen'), vraag: true }) === 'vraag' && b({ tekst: r('Niets doen'), label: 'machinekamer:systeemreview-dagstand' }) === 'uitzondering');
  toets('A3 Wacht: uitrol / op de uitrol / pod-uitrol → archief (systeemwacht)', b({ tekst: r('Wacht: pod-uitrol (daarna één regel in de app)') }) === 'archief' && b({ tekst: r('Wacht: uitrol') }) === 'archief' && b({ tekst: r('Wacht: op de uitrol (± 1 uur)') }) === 'archief');
  toets('A4 Codex MOET 1: systeemwoord met David erin → kaart nodig', b({ tekst: r('Wacht: David moet de uitrol goedkeuren') }) === 'kaart-nodig' && b({ tekst: r('Wacht: uitrol of zijn kaart') }) === 'kaart-nodig');
  // wv5301: de echte slotregels van 9 t/m 28-12-2026. Stil = wachtte op het systeem; zichtbaar = noemt een handeling, kaart of keuze van David
  const STIL = ['op de update van de server, daarna staat het onder Apps › Sites (https://app.socev.dev/?app=proefdorp)', 'tot morgenochtend, dan staat het vanzelf in Gmail', 'de volgende uitrol, daarna werkt alles vanzelf',
    'de nieuwe versie komt morgenochtend na 07:10 vanzelf op je pc', 'de update van Beleggen, binnen ruim een uur live', 'de eerstvolgende uitrol, naar verwachting vanavond', 'op de vervolgklus die de snelle versie uitgeeft',
    'op de uitrol en de limietmeting vanmiddag; je krijgt vanzelf bericht.', 'uitrol, daarna kun je Socev vragen "hoe vaak is Spoed bezocht?"', 'de uitrol, daarna probeer je het in Apps › Plattegrond',
    'de twee klussen die de schermen en kanalen leesbaar maken', 'de uitrol, daarna staan Melssen, Focuskliniek en Leef vanzelf weer in je inbox.', 'de bouw van de pagina Nu (daarna kun je hem proberen)'.replace('hem', 'het'),
    'de uitrol, daarna staat het overzicht van wat je kunt proberen in het dagoverzicht van 07:05.', 'de nieuwe film, in de loop van vanmiddag', 'de film, op zijn vroegst eind van de middag; die meldt zich in de app',
    'op het bericht in de app na 07:35 dat de IKEA-kassa live is', 'de beelden worden vanavond gerekend, daarna krijg je de link', 'de test op Windows vanaf 1 januari, daarna staat de ronde van 20 in Voor jou'];
  const ZICHTBAAR = ['tot hij het zwarte venster op zijn werk-pc heeft gesloten.', 'je Ja op de kaart om de scholing Valrisico van 21 januari in de HAGRO-agenda te zetten', 'uitrol en je Ja op de kaart "mag Socev lampen ook aanzetten en dimmen" in Voor jou.',
    'zijn installatiekaart in Voor jou na de bouw', 'op de kaart om Chrome één keer opnieuw te starten', 'je kaart in Voor jou, morgenochtend', 'uitrol, je akkoord en de test', 'de handtekening, daarna gaat alles vanzelf',
    'uitrol, dan moet je opnieuw inloggen', 'uitrol en je scan', 'de beelden van je huis', 'de film die David nog moet kiezen', 'de update, die David zelf installeert', 'morgen, dan de zorgverzekeraar', 'het paspoort, daarna gaat het vanzelf', 'de uitrol van vannacht; open daarna één keer de app op je telefoon', 'de update op je telefoon zetten, dan sluit je hem'];
  const misS = STIL.filter((x) => b({ tekst: r('Wacht: ' + x) }) !== 'archief'), misZ = ZICHTBAAR.filter((x) => b({ tekst: r('Wacht: ' + x), heeftKaart: false }) !== 'vangnet');
  toets('A12 wv5301: echte systeemwachten geven geen vangnetrij', misS.length === 0, misS);
  toets('A13 wv5301: een wacht op David blijft zichtbaar', misZ.length === 0, misZ);
  toets('A5 wacht op David: kaart → archief, geen kaart of fout → vangnet', b({ tekst: r('Wacht: zijn kaart'), heeftKaart: true }) === 'archief' && b({ tekst: r('Wacht: zijn kaart'), heeftKaart: false }) === 'vangnet' && b({ tekst: r('Wacht: jouw keuze'), heeftKaart: 'fout' }) === 'vangnet');
  toets('A6 slotregel in een codeblok telt niet', b({ tekst: '```\nVoor David: Wacht: jouw kaart\n```\nVoor David: Niets doen' }) === 'archief');
  toets('A7 werknummers weg', K.zonderNummers('Klaar (wv4698, rij 2): zie wv4701 en #4500 machinekamer:a3-x job c7a22dc316b6f48d.') === 'Klaar: zie en job.', K.zonderNummers('Klaar (wv4698, rij 2): zie wv4701 en #4500 machinekamer:a3-x job c7a22dc316b6f48d.'));
  const d = K.dagregel([{ antwoord: r('Probeer het: Apps › Energie (wv12)'), ok: true }, { antwoord: r('Probeer het: Apps › Energie (wv12)'), ok: true }, { antwoord: r('Niets doen'), ok: true }, { antwoord: '⚠️ Agent mislukt\nUitkomst: Het lukte niet wv99', ok: false }]);
  toets('A8 dagregel: aantal, mislukt, probeer ontdubbeld, geen werknummers', /4 klussen \(1 mislukt\)/.test(d) && (d.match(/Energie/g) || []).length === 1 && !/wv\d/.test(d) && /Klusrapporten/.test(d), d);
  toets('A9 dagregel leeg = null', K.dagregel([]) === null);
  const dag = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); const nu = Date.parse('2026-12-09T10:00:00Z');
  const tl = K.telling([{ archief: true, t: '2026-12-09T08:00:00Z' }, { archief: true, t: '2026-12-05T08:00:00Z' }, { t: '2026-12-09T08:00:00Z' }, { archief: true, t: '2026-11-01T08:00:00Z' }], nu, dag);
  toets('A10 telling vandaag/7 dagen/laatst', tl.vandaag === 1 && tl.sinds_7d === 2 && tl.laatst === '2026-12-09T08:00:00Z', tl);
  toets('A11 kaart van de klus (via ouder_job of herkomst.beurt), dichte kaart telt niet', K.klusHeeftKaart('aaaa', [{ id: 1, status: 'open' }, { id: 2, status: 'dicht' }], { 1: ['aaaa'] }) &&
    !K.klusHeeftKaart('aaaa', [{ id: 2, status: 'dicht' }], { 2: ['aaaa'] }) && K.klusHeeftKaart('bb', [{ id: 3, status: 'later', herkomst: { beurt: 'bb' } }], {}));
}

// ── B t/m F: echte server.js ──
fs.mkdirSync(path.join(W, 'bin'));
const ARGLOG = path.join(W, 'args.jsonl');
// nep-claude: SLEUTEL bepaalt het scenario; stroomt bij stream-json in stukjes met pauzes, anders één json-object
fs.writeFileSync(path.join(W, 'bin', 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), prompt = a[a.length - 1];
const sleutel = (/SLEUTEL:([a-z0-9]+)/.exec(prompt) || [])[1] || 'x';
const fmt = a[a.indexOf('--output-format') + 1];
const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : a[a.indexOf('--resume') + 1];
fs.appendFileSync(${JSON.stringify(ARGLOG)}, JSON.stringify({ sleutel, fmt, partial: a.includes('--include-partial-messages'), verbose: a.includes('--verbose') }) + '\\n');
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const tp = path.join(proj, sid + '.jsonl');
fs.appendFileSync(tp, JSON.stringify({ type: 'user', message: { role: 'user', content: prompt }, timestamp: new Date().toISOString() }) + '\\n');
const stukken = ['Goed', 'emorgen ', 'David.\\n\\n', 'Het ', 'weer is ', 'mooi.', '\\n\\nVRAAG AAN ', 'DAVID: Zal ik de ', 'fiets pakken?'];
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
  if (q.url.indexOf('/rest/v1/rpc/mk_voor_jou_lijst') === 0) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ punten: [{ id: 77, status: 'open', soort: 'doe', titel: 'Proefkaart' }] })); }
  if (q.url.indexOf('/rest/v1/rpc/mk_voor_jou_vraag_jobs') === 0) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ kaarten: { 77: ['cccccccccccc0003'] } })); }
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
  const poort = vrijePoort();
  Object.assign(process.env, {
    PATH: path.join(W, 'bin') + ':' + process.env.PATH, LANG: 'C.UTF-8', TZ: 'Europe/Amsterdam',
    HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'),
    APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: DATA, APP_UIT_BESTAND: path.join(d, 'app-uit'), APP_UPLOAD_DIR: path.join(d, 'upload'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
    JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
    RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'),
    OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', N8N_API_KEY: '',
    SUPABASE_URL: TEAM, SUPABASE_SERVICE_ROLE: 'nep', SOCEV_KANT: 'olares', ROL_BESTAND: path.join(d, 'uitwijk-rol'),
    APP_POORT_SECRET: POORTGEHEIM, PORT: String(poort), MAX_AGENTS: '20' });
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN; delete process.env.SOCEV_AGENT_RUN; delete process.env.ANTHROPIC_MODEL;
  fs.writeFileSync(path.join(d, 'runtime.json'), JSON.stringify({ default: 'claude', fallback: '', models: { claude: 'claude-opus-5-5' } }));
    const SRV = path.join(d, 'server.js');
  // agentregister zaaien (de pod leest het bij het laden)
  const nuMs = Date.now();
  const ag = (id, label, ok) => ({ job_id: id, label: label, status: 'done', ok: ok !== false, started: nuMs - 60000, ended: nuMs, rapport: 'verzonden' });
  fs.writeFileSync(path.join(d, 'home', 'agent_jobs.json'), JSON.stringify({
    'cccccccccccc0001': ag('cccccccccccc0001', 'machinekamer:proef-niets'), 'cccccccccccc0002': ag('cccccccccccc0002', 'machinekamer:systeemreview-dagstand'),
    'cccccccccccc0003': ag('cccccccccccc0003', 'machinekamer:proef-kaart'), 'cccccccccccc0004': ag('cccccccccccc0004', 'machinekamer:proef-zonder-kaart'),
    'cccccccccccc0005': ag('cccccccccccc0005', 'machinekamer:proef-uitrol'), 'cccccccccccc0006': ag('cccccccccccc0006', 'machinekamer:crisis-proef'),
    'cccccccccccc0007': ag('cccccccccccc0007', 'machinekamer:proef-probeer'), 'cccccccccccc0008': ag('cccccccccccc0008', 'machinekamer:proef-vraag'), 'cccccccccccc0009': ag('cccccccccccc0009', 'machinekamer:proef-zonder-kaart-2') }));
  fs.mkdirSync(path.join(d, 'vault', '00_Systeem', 'Meldingen'), { recursive: true });
  const BOX = path.join(d, 'vault', '00_Systeem', 'Meldingen', 'machinekamer.md');
  fs.writeFileSync(BOX, '# Box\n\n## [week] 2026-12-01 10:00 — oude rij\n- status: open\n');
  process.env.KLUSARCHIEF_UIT = path.join(d, 'klusarchief-uit');
  const KDP = path.join(DATA, 'klusdag.json');   // standaardpad (geen env): de pod moet zonder KLUSDAG_PAD starten
  // wv4744 (C1g-3): appLogTijden en klusDagRonde staan in een deel; de proefkopie is server.js met alle delen teruggevouwen (plat(), zoals
  // test/beurt-stroom.sh), zodat de proefhaak ze bij naam ziet. KA_BRON=<oude server.js> blijft het bestand zelf (+ delen ernaast).
  const BRON_TEKST = process.env.KA_BRON ? fs.readFileSync(BRON, 'utf8') : require(path.resolve('test/server-bron.js')).plat();
  fs.writeFileSync(SRV, BRON_TEKST + '\n;global.__proef = { appLogTijden: appLogTijden, klusDagRonde: klusDagRonde };\n');
  if (process.env.KA_BRON) { const sd = path.join(path.dirname(path.resolve(BRON)), 'server-delen'); if (fs.existsSync(sd)) fs.cpSync(sd, path.join(d, 'server-delen'), { recursive: true }); }   // wv4735: delen mee
  for (const m of fs.readdirSync('.')) if (/\.js$/.test(m) && !fs.existsSync(path.join(d, m))) { try { fs.symlinkSync(path.resolve(m), path.join(d, m)); } catch (e) {} }
  try { fs.symlinkSync(path.resolve('node_modules'), path.join(d, 'node_modules')); } catch (e) {}
  require(SRV);
  const req = (methode, pad, body, koppen) => new Promise((ok) => {
    const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: methode, headers: Object.assign({ 'content-type': 'application/json' }, koppen || {}) }, (res) => {
      let b = ''; res.on('data', (c) => b += c); res.on('end', () => { let j; try { j = JSON.parse(b); } catch (e) { j = { raw: b }; } j._status = res.statusCode; ok(j); }); });
    r.on('error', (e) => ok({ _status: 0, fout: e.message })); if (body) r.write(JSON.stringify(body)); r.end(); });
  for (let i = 0; i < 100; i++) { const h = await req('GET', '/health'); if (h._status === 200 && h.rol === 'primair') break; await slaap(200); }
  const leesLog = (k) => { try { return fs.readFileSync(path.join(d, 'app-log', k + '.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (e) { return []; } };
  const jwt = () => { const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const kop = b({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), inh = b({ iss: TEAM, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600, common_name: CLIENT });
    return kop + '.' + inh + '.' + crypto.sign('RSA-SHA256', Buffer.from(kop + '.' + inh), privateKey).toString('base64url'); };
  const K = () => ({ 'x-app-poort': POORTGEHEIM, 'cf-access-jwt-assertion': jwt(), 'x-app-apparaat': APPARAAT + '.' + APP_GEHEIM, 'x-app-sessie': SESSIE, 'x-app-ua': 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/141.0' });
  try {
    // ── B ──
    const rap = (titel, slot, extra) => '🤖 Agentrapport — ' + titel + '\n\nUitkomst: ' + titel + ' is af (wv9001).\n\nDetails.' + (extra || '') + '\n\nVoor David: ' + slot;
    const bericht = (job, tekst, sl) => req('POST', '/bericht', { secret: 'proef', kanaal: 'machinekamer', bron: 'agentrapport', klasse: 'normaal', tekst: tekst, agent_job: job, sleutel: sl || ('ka:' + job) });
    const b1 = await bericht('cccccccccccc0001', rap('proef niets', 'Niets doen'));
    const b2 = await bericht('cccccccccccc0002', rap('dagstand', 'Niets doen'));
    const b3 = await bericht('cccccccccccc0003', rap('proef kaart', 'Wacht: zijn kaart'));
    const b4 = await bericht('cccccccccccc0004', rap('proef zonder kaart', 'Wacht: jouw keuze over de knop'));
    const b5 = await bericht('cccccccccccc0005', rap('proef uitrol', 'Wacht: uitrol'));
    const b6 = await bericht('cccccccccccc0006', rap('crisis proef', 'Probeer het: OVIS Crisis › Start'));
    const b7 = await bericht('cccccccccccc0007', rap('proef probeer', 'Probeer het: Apps › Energie (wv4691)'));
    const b8 = await bericht('cccccccccccc0008', rap('proef vraag', 'Niets doen', '\n\nVRAAG AAN DAVID: Mag de proefknop blijven staan?'));
    const b10 = await bericht('cccccccccccc0009', rap('proef zonder kaart twee', 'Wacht: je tweede keuze'));
    toets('B0 alle /bericht 200', [b1, b2, b3, b4, b5, b6, b7, b8, b10].every((x) => x._status === 200), [b1, b2, b3, b4, b5, b6, b7, b8, b10].map((x) => x._status + ' ' + (x.fout || '')));
    const mk = leesLog('machinekamer'), rij = (b) => mk.find((x) => x.job_id === b.id);
    toets('B1 "Niets doen" → archief: true (regel staat wel in het log)', rij(b1) && rij(b1).archief === true, rij(b1));
    toets('B2 dagstand-uitzondering → geen archief', rij(b2) && rij(b2).archief === undefined);
    toets('B3 wacht op kaart met open kaart van dezelfde klus → archief', rij(b3) && rij(b3).archief === true, rij(b3));
    toets('B4 wacht op David zonder kaart → zichtbaar (vangnet)', rij(b4) && rij(b4).archief === undefined, rij(b4));
    toets('B5 wacht op uitrol → archief', rij(b5) && rij(b5).archief === true);
    toets('B6 app-klus → code-crisis met archief: true', leesLog('code-crisis').some((x) => x.job_id === b6.id && x.archief === true), leesLog('code-crisis'));
    toets('B7 vraag → geen archief, vraag geregistreerd', rij(b8) && rij(b8).archief === undefined && !!rij(b8).vraag_hash, rij(b8));
    await slaap(400);
    const box = fs.readFileSync(BOX, 'utf8');
    toets('B8 vangnet: één box-rij per dag (tweede vangnet niet), met de klus en de slotregel', rij(b10) && rij(b10).archief === undefined && !/cccccccccccc0009/.test(box) && (box.match(/#klusarchief-vangnet/g) || []).length === 1 && /cccccccccccc0004/.test(box) && /jouw keuze over de knop/.test(box), box.slice(0, 600));
    const api = fs.readFileSync(path.join(d, 'api.log'), 'utf8');
    toets('B9 api.log: klusarchief-regel per rapport (9) met uitkomst', (api.match(/ klusarchief bericht=/g) || []).length === 9 && /uitkomst=vangnet/.test(api) && /uitkomst=uitzondering/.test(api) && /uitkomst=vraag/.test(api), (api.match(/klusarchief[^\n]*/g) || []));
    // ── C ──
    const g = await req('GET', '/app/geschiedenis/machinekamer', null, K());
    const ids = (x) => (x.items || []).map((i) => i.job_id);
    toets('C1 gesprek: archief eruit; dagstand, vangnet en vraag erin', g._status === 200 && !ids(g).includes(b1.id) && !ids(g).includes(b3.id) && !ids(g).includes(b5.id) && !ids(g).includes(b7.id) &&
      ids(g).includes(b2.id) && ids(g).includes(b4.id) && ids(g).includes(b8.id), ids(g));
    toets('C2 telling: vandaag 4 in de machinekamer; beurt_stop bekend', g.beurt_stop === true && g.archief && g.archief.vandaag === 4 && g.archief.sinds_7d === 4, g.archief);
    const ga = await req('GET', '/app/geschiedenis/machinekamer/archief', null, K());
    toets('C3 /archief: precies de vier archiefrijen, met archief: true, zonder lopend', ga._status === 200 && ga.archief_lijst === true && ids(ga).sort().join() === [b1.id, b3.id, b5.id, b7.id].sort().join() && ga.items.every((i) => i.archief === true) && ga.lopend.length === 0, ids(ga));
    const gc = await req('GET', '/app/geschiedenis/code-crisis', null, K());
    toets('C4 code-kanaal: rapport uit het gesprek, telling 1', gc._status === 200 && !ids(gc).includes(b6.id) && gc.archief && gc.archief.vandaag === 1, [gc._status, ids(gc), gc.archief]);
    const gv = await req('GET', '/app/geschiedenis/machinekamer/vanaf/' + b1.id, null, K());
    toets('C5 ankervenster (zoektreffer) toont het archiefrapport', gv._status === 200 && ids(gv).includes(b1.id), [gv._status, ids(gv)]);
    // ── D ──
    const tijden = await global.__proef.appLogTijden('machinekamer', false);
    toets('D1 nieuw-teller telt archiefrijen niet (5 van 9 rapporten zichtbaar)', Array.isArray(tijden) && tijden.length === mk.length - 4, [tijden && tijden.length, mk.length]);
    // schakelaar uit = oud gedrag
    fs.writeFileSync(process.env.KLUSARCHIEF_UIT, '');
    const gu = await req('GET', '/app/geschiedenis/machinekamer', null, K());
    const tijdenU = await global.__proef.appLogTijden('machinekamer', false);
    const gau = await req('GET', '/app/geschiedenis/machinekamer/archief', null, K());
    toets('C6 schakelaar uit: alles weer in het gesprek, geen telling, /archief leeg, teller telt alles', ids(gu).includes(b1.id) && !gu.archief && (gau.items || []).length === 0 && tijdenU.length === mk.length, [ids(gu).length, gu.archief, tijdenU.length]);
    const b9 = await bericht('cccccccccccc0001', rap('proef niets 2', 'Niets doen'), 'ka:uit');
    toets('C7 schakelaar uit: nieuw rapport krijgt geen vlag', leesLog('machinekamer').find((x) => x.job_id === b9.id).archief === undefined);
    fs.unlinkSync(process.env.KLUSARCHIEF_UIT);
    // ── E: dagregel ──
    const e1 = await global.__proef.klusDagRonde(Date.now(), { nu: true });
    const mk2 = leesLog('machinekamer'), dagr = mk2.filter((x) => x.bron === 'klusdag');
    toets('E1 één dagregel in de machinekamer, soort archief (geen seintje), niet zelf in het archief', e1 && e1.ok && dagr.length === 1 && dagr[0].meld === 'archief' && dagr[0].archief === undefined, [e1, dagr.length]);
    const tk = dagr[0] ? dagr[0].antwoord : '';
    toets('E2 dagregel: 5 klussen, Probeer met plek, zonder werknummers', /5 klussen/.test(tk) && /Probeer het:/.test(tk) && /Apps › Energie/.test(tk) && /OVIS Crisis › Start/.test(tk) && !/wv\d/.test(tk), tk);
    const st = JSON.parse(fs.readFileSync(KDP, 'utf8'));
    toets('E3 grens bewaard, geen lopend venster', st.tot && st.dag && !st.lopend, st);
    const e2 = await global.__proef.klusDagRonde(Date.now(), { nu: true });
    toets('E4 tweede ronde dezelfde dag: niets', e2 === null && leesLog('machinekamer').filter((x) => x.bron === 'klusdag').length === 1, e2);
    // crash tussen bericht en grens: lopend venster van een eerdere dag blijft staan → precies dat venster opnieuw
    const van = new Date(Date.now() - 3600000).toISOString(), tot = new Date().toISOString();
    fs.writeFileSync(KDP, JSON.stringify({ dag: '2026-12-01', tot: van, lopend: { dag: '2026-12-02', van: van, tot: tot } }));
    const e3 = await global.__proef.klusDagRonde(Date.now(), { nu: true });
    const st3 = JSON.parse(fs.readFileSync(KDP, 'utf8'));
    toets('E5 lopend venster precies opnieuw (zelfde van/tot), grens = lopend.tot, sleutel van die dag', e3 && e3.ok && e3.rapporten === 5 && st3.tot === tot && st3.dag === '2026-12-02' && !st3.lopend, [e3, st3]);
    // ── F: stopknop ──
    const s0 = await req('POST', '/app/beurt/stop', { kanaal: 'hoofd', job_id: 'dddddddddddd0001' }, K());
    toets('F1 stop zonder lopende beurt: 404', s0._status === 404, s0);
    const r = await req('POST', '/app/beurt', { kanaal: 'hoofd', beurt_id: 'proef-stop-0001', tekst: 'SLEUTEL:gewoon traag proefvraag' }, K());
    let loopt = false;
    for (let i = 0; i < 60 && !loopt; i++) { const u = await req('POST', '/app/uitslag', { job_id: r.job_id }, K()); loopt = !!(u.deel || (u.stappen && u.stappen.length)); if (!loopt) await slaap(150); }
    const sx = await req('POST', '/app/beurt/stop', { kanaal: 'machinekamer', job_id: r.job_id }, K());
    toets('F2 stop met het verkeerde kanaal: 404', sx._status === 404, sx);
    const s1 = await req('POST', '/app/beurt/stop', { kanaal: 'hoofd', job_id: r.job_id }, K());
    toets('F3 stop lopende beurt: 200', s1._status === 200 && s1.ok === true, s1);
    let u = {};
    for (let i = 0; i < 80; i++) { u = await req('POST', '/app/uitslag', { job_id: r.job_id }, K()); if (u.klaar) break; await slaap(150); }
    toets('F4 beurt klaar met "Je stopte dit antwoord"', u.klaar === true && /^Je stopte dit antwoord/.test(String(u.antwoord || u.fout || '')), u);
    const s2 = await req('POST', '/app/beurt/stop', { kanaal: 'hoofd', job_id: r.job_id }, K());
    toets('F5 nogmaals stoppen: 409 (al klaar)', s2._status === 409, s2);
    toets('F6 api.log: beurt-stop', /"soort":"beurt-stop"/.test(fs.readFileSync(path.join(d, 'api.log'), 'utf8')));
  } catch (e) { toets('onverwachte fout', false, e && e.stack); }
  console.log('\n' + goed + ' groen, ' + fout + ' rood');
  fs.rmSync(W, { recursive: true, force: true });
  process.exit(fout ? 1 : 0);
});
JS
