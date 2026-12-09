#!/usr/bin/env bash
# Toetst de rolwachter (uitwijk stap 3, 6-10-2026). Deel A draait een kopie van de ECHTE server.js op losse poorten
# met een nep-Supabase (RPC uitwijk_stand_lees: olares | vps | 500 | hang), eigen HOME (dus eigen rolbestand) en een
# nep-offsitescript; verkorte klokken via tekstvervanging. Deel B toetst de poort in run.sh (bisync) met een nep-rclone,
# deel C vault-offsite.sh (kant in de naam, weigeren als passief). Raakt de echte pod, Supabase en Drive niet.
# Gebruik: bash test/rolwachter.sh [pad/naar/vault-offsite.sh]
set -u
cd "$(dirname "$0")/.." || exit 1
OFFSITE_SH="${1:-/opt/data/bin/vault-offsite.sh}"
FOUT=0
node - <<'JS' || FOUT=1
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), net = require('net');
const { spawn } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rolwachter-'));
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra ? '  [' + extra + ']' : '')); if (!ok) fout++; };
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));

// nep-Supabase
let modus = 'olares', lezingen = 0;
const sb = http.createServer((q, s) => {
  if (q.url !== '/rest/v1/rpc/uitwijk_stand_lees') { s.writeHead(404); return s.end(); }
  lezingen++;
  if (modus === 'hang') return;                       // nooit antwoorden
  if (modus === 'traag') {                            // olares, maar pas na 450 ms (binnen ROL_TIMEOUT_MS 600)
    return setTimeout(() => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify([{ actieve_kant: 'olares', sinds: '2026-10-06T09:00:00Z' }])); }, 450);
  }
  if (modus === '500') { s.writeHead(500); return s.end('{}'); }
  s.writeHead(200, { 'content-type': 'application/json' });
  s.end(JSON.stringify([{ actieve_kant: modus, sinds: '2026-10-06T09:00:00Z' }]));
});
// nep-offsitescript: schrijft per aanroep de kant uit zijn omgeving
const OFF = path.join(W, 'offsite.sh');
fs.writeFileSync(OFF, '#!/usr/bin/env bash\necho "$(date +%s) kant=${SOCEV_KANT:-leeg} bestand=${ROL_BESTAND:-leeg}" >> ' + JSON.stringify(path.join(W, 'offsite.log')) + '\n', { mode: 0o755 });
const offsiteN = () => { try { return fs.readFileSync(path.join(W, 'offsite.log'), 'utf8').trim().split('\n').filter(Boolean).length; } catch (e) { return 0; } };

function server(naam, poort, extraEnv) {
  const d = path.join(W, naam);
  ['home', 'vault', 'repo', 'io', 'jobout'].forEach((m) => fs.mkdirSync(path.join(d, m), { recursive: true }));
  let src = require(require('path').resolve('test/server-bron.js')).plat();
  [['const ROL_INTERVAL_MS = 60 * 1000;', 'const ROL_INTERVAL_MS = 700;'],
   ['const ROL_INTERVAL_FOUT_MS = 15 * 1000;', 'const ROL_INTERVAL_FOUT_MS = 400;'],
   ['const ROL_TIMEOUT_MS = 5000;', 'const ROL_TIMEOUT_MS = 600;'],
   ['const ROL_GRATIE_MS = 180 * 1000;', 'const ROL_GRATIE_MS = 3000;'],
   ['const ROL_START_WACHT_MS = 6000;', 'const ROL_START_WACHT_MS = 1500;'],
   ['OFFSITE_INTERVAL_MIN * 60 * 1000', 'OFFSITE_INTERVAL_MIN * 1000'],
   ['OFFSITE_START_DELAY_MIN * 60 * 1000', 'OFFSITE_START_DELAY_MIN * 1000']].forEach(([a, b]) => {
    if (src.indexOf(a) < 0) { toets('vervanging gevonden: ' + a, false); } src = src.split(a).join(b); });
  fs.writeFileSync(path.join(d, 'server.js'), src);
  const env = Object.assign({}, process.env, {
    HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'), APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
    JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
    RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'),
    OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', TUNNEL_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', PORT: String(poort),
    SUPABASE_URL: 'http://127.0.0.1:' + sb.address().port, SUPABASE_SERVICE_ROLE: 'nep',
    OFFSITE_SCRIPT: OFF, OFFSITE_BACKUP_LOG: path.join(d, 'backup.log') }, extraEnv || {});
  delete env.AGENT_WEBHOOK_URL; delete env.SOCEV_AGENT_RUN; delete env.ROL_BESTAND; delete env.CLOUDFLARE_TUNNEL_TOKEN_OLARES;
  if (!extraEnv || !('SOCEV_KANT' in extraEnv)) delete env.SOCEV_KANT;
  ['SCHEIDS_URL', 'SCHEIDS_LEES_SLEUTEL', 'SCHEIDS_SLEUTEL_BESTAND'].forEach((k) => { if (!extraEnv || !(k in extraEnv)) delete env[k]; });   // wv3179: nooit de echte
  const p = spawn(process.execPath, [path.join(d, 'server.js')], { env, detached: true, stdio: ['ignore', fs.openSync(path.join(d, 'out.log'), 'a'), fs.openSync(path.join(d, 'out.log'), 'a')] });
  return { p, d, poort, rolbestand: path.join(d, 'home', 'bin', 'uitwijk-rol') };
}
function req(srv, m, pad, body, kop) {
  return new Promise((ok) => {
    const t0 = Date.now();
    const r = http.request({ host: '127.0.0.1', port: srv.poort, path: pad, method: m, headers: Object.assign({ 'content-type': 'application/json' }, kop || {}) }, (res) => {
      let b = ''; res.on('data', (c) => b += c); res.on('end', () => { let j = {}; try { j = JSON.parse(b); } catch (e) { j = { raw: b }; } j._status = res.statusCode; j._ms = Date.now() - t0; ok(j); });
    });
    r.on('error', (e) => ok({ _status: 0, fout: e.code })); if (body) r.write(JSON.stringify(body)); r.end();
  });
}
function upgrade(srv) {
  return new Promise((ok) => {
    const c = net.connect(srv.poort, '127.0.0.1', () => c.write('GET /auto/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n'));
    let b = ''; c.on('data', (d) => { b += d; }); c.on('close', () => ok(b.split('\r\n')[0])); c.on('error', () => ok('fout'));
    setTimeout(() => { try { c.destroy(); } catch (e) {} }, 2000);
  });
}
const lees = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
async function wacht(srv) { for (let i = 0; i < 60; i++) { const h = await req(srv, 'GET', '/health'); if (h._status === 200) return h; await slaap(150); } throw new Error('server start niet'); }
async function wachtRol(srv, rol, maxMs) { const t = Date.now(); while (Date.now() - t < maxMs) { const h = await req(srv, 'GET', '/health'); if (h.rol === rol) return h; await slaap(100); } return await req(srv, 'GET', '/health'); }
const stop = (s) => { try { process.kill(-s.p.pid, 'SIGKILL'); } catch (e) {} };
const run = (s) => req(s, 'POST', '/run', { secret: 'fout', prompt: 'x' });
const agent = (s) => req(s, 'POST', '/agent', { secret: 'fout', prompt: 'x' });
// OTA-vraag zoals de firmware hem stelt (POST, Device-Id, body met de versie), en de firmware-download (GET + Socev-Firmware).
const ota = (s, m, pad) => req(s, m || 'POST', pad || '/auto/ota/', m === 'GET' ? undefined : { application: { version: '2.5.261008.1' } }, { 'Device-Id': '02:50:c0:ae:00:01', Host: 'socev.huisdokter.dev' });
const fwGet = (s) => req(s, 'GET', '/auto/ota/', undefined, { 'Device-Id': '02:50:c0:ae:00:01', 'Socev-Firmware': '0'.repeat(64) });

(async () => {
  await new Promise((r) => sb.listen(0, '127.0.0.1', r));
  const alle = [];
  try {
    // ── 1. olares actief -> primair; poortjes open (401 = voorbij de rolpoort, op de secretcontrole)
    modus = 'olares';
    const s1 = server('s1', vrijePoort(), { OFFSITE_INTERVAL_MIN: '1', OFFSITE_START_DELAY_MIN: '1' }); alle.push(s1); await wacht(s1);
    let h = await wachtRol(s1, 'primair', 3000), r0;
    toets('1 rol primair bij actieve_kant olares', h.rol === 'primair' && h.kant === 'olares' && h.uitwijk && h.uitwijk.actieve_kant === 'olares', JSON.stringify(h.uitwijk));
    toets('1 /health ok blijft true', h.ok === true);
    toets('1 proefkopie zonder SCHEIDS_URL leest de nep-RPC (bron rpc-proef)', h.uitwijk && h.uitwijk.bron === 'rpc-proef', h.uitwijk && h.uitwijk.bron);
    const pub = await req(s1, 'GET', '/health/publiek');
    toets('1 /health/publiek: ok, dienst, kant, rol', pub.ok === true && pub.kant === 'olares' && pub.rol === 'primair' && Object.keys(pub).filter((k) => k[0] !== '_').sort().join(',') === 'dienst,kant,ok,rol', JSON.stringify(pub));
    toets('1 rolbestand primair + kant + gelezen', /^rol=primair$/m.test(lees(s1.rolbestand)) && /^kant=olares$/m.test(lees(s1.rolbestand)) && /^gelezen=[1-9]\d+$/m.test(lees(s1.rolbestand)), lees(s1.rolbestand).replace(/\n/g, ' '));
    toets('1 /run voorbij de rolpoort (401)', (await run(s1))._status === 401);
    toets('1 /agent voorbij de rolpoort (401)', (await agent(s1))._status === 401);
    toets('1 /auto/hartslag voorbij de rolpoort (503 auto-uit)', (await req(s1, 'POST', '/auto/hartslag', {}))._status === 503);
    r0 = await ota(s1);
    toets('1 POST /auto/ota/ voorbij de rolpoort (503 auto-uit, niet passief)', r0._status === 503 && r0.error === 'auto-uit', JSON.stringify(r0));
    r0 = await ota(s1, 'POST', '/auto/ota');
    toets('1 POST /auto/ota (zonder slash) voorbij de rolpoort', r0._status === 503 && r0.error === 'auto-uit', JSON.stringify(r0));
    await slaap(2600);
    const offPrim = offsiteN();
    toets('1 offsite draait als primair, met kant en rolbestand mee', offPrim >= 1 && /kant=olares bestand=\S+uitwijk-rol/.test(lees(path.join(W, 'offsite.log'))), offPrim + ' x; ' + lees(path.join(W, 'offsite.log')).split('\n')[0]);

    // ── 2. vps actief -> passief; alles dicht behalve /health, /auto/ota
    modus = 'vps';
    h = await wachtRol(s1, 'passief', 3000);
    toets('2 rol passief bij actieve_kant vps', h.rol === 'passief' && /actieve kant is vps/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    let r = await run(s1);
    toets('2 /run 409 passief', r._status === 409 && r.error === 'passief' && r.actieve_kant === 'vps' && r.kant === 'olares', JSON.stringify(r));
    toets('2 /agent 409 passief', (await agent(s1))._status === 409);
    toets('2 /auto/hartslag 409', (await req(s1, 'POST', '/auto/hartslag', {}))._status === 409);
    toets('2 /auto-intern/bericht 409', (await req(s1, 'POST', '/auto-intern/bericht', { secret: 'proef' }))._status === 409);
    // stap 9 (wv118): de OTA-vraag 503 passief, zodat firmware 2.5.261008.1 naar zijn andere vaste adres gaat
    r0 = await ota(s1);
    toets('2 POST /auto/ota/ 503 passief (geen OTA-antwoord van de passieve kant)', r0._status === 503 && r0.error === 'passief' && Object.keys(r0).filter((k) => k[0] !== '_').join(',') === 'error', JSON.stringify(r0));
    r0 = await ota(s1, 'POST', '/auto/ota');
    toets('2 POST /auto/ota (zonder slash) 503 passief', r0._status === 503 && r0.error === 'passief', JSON.stringify(r0));
    r0 = await ota(s1, 'GET');
    toets('2 GET /auto/ota/ zonder Socev-Firmware 503 passief', r0._status === 503 && r0.error === 'passief', JSON.stringify(r0));
    r0 = await ota(s1);
    toets('2 passief antwoordt meteen (geen startwacht)', r0._ms < 300, r0._ms + ' ms');
    r0 = await fwGet(s1);
    toets('2 firmware-download (GET + Socev-Firmware) blijft open (503 auto-uit)', r0._status === 503 && r0.error === 'auto-uit', JSON.stringify(r0));
    toets('2 passieve OTA gelogd met rol', /pad=\/auto\/ota\/ status=503 \S+ auto=ota rol=passief/.test(lees(path.join(s1.d, 'api.log'))));
    toets('2 websocket /auto/ws 409', /^HTTP\/1\.1 409/.test(await upgrade(s1)));
    toets('2 /health en /result blijven open', (await req(s1, 'GET', '/health'))._status === 200 && (await req(s1, 'POST', '/result', { secret: 'fout' }))._status === 401);
    toets('2 rolbestand passief', /^rol=passief$/m.test(lees(s1.rolbestand)));
    const n0 = offsiteN(); await slaap(3000);
    toets('2 offsite stil als passief', offsiteN() === n0, n0 + ' -> ' + offsiteN());
    toets('2 wissel gelogd', /rol .*van=primair.*naar=passief/.test(lees(path.join(s1.d, 'api.log'))));

    // ── 3. terug naar olares -> alles hervat
    modus = 'olares';
    h = await wachtRol(s1, 'primair', 3000);
    toets('3 terug primair', h.rol === 'primair');
    toets('3 /run weer voorbij de rolpoort', (await run(s1))._status === 401);
    r0 = await ota(s1);
    toets('3 POST /auto/ota/ weer voorbij de rolpoort', r0._status === 503 && r0.error === 'auto-uit', JSON.stringify(r0));
    const n1 = offsiteN(); await slaap(2600);
    toets('3 offsite hervat', offsiteN() > n1, n1 + ' -> ' + offsiteN());

    // ── 4. Supabase weg tijdens bedrijf: binnen de gratie primair, daarna passief; terug -> primair
    modus = '500';
    await slaap(1200);
    h = await req(s1, 'GET', '/health');
    toets('4 binnen de gratie blijft primair (met fout zichtbaar)', h.rol === 'primair' && /500/.test(h.uitwijk.fout || ''), JSON.stringify(h.uitwijk && [h.uitwijk.rol, h.uitwijk.fout]));
    h = await wachtRol(s1, 'passief', 4000);
    toets('4 na de gratie passief', h.rol === 'passief' && /niet te lezen/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    modus = 'olares';
    h = await wachtRol(s1, 'primair', 2000);
    toets('4 Supabase terug -> primair (snel, foutinterval)', h.rol === 'primair');
    stop(s1);

    // ── 5. Supabase weg bij de start -> passief; daarna terug -> primair
    modus = '500';
    const s2 = server('s2', vrijePoort()); alle.push(s2); await wacht(s2);
    await slaap(500);
    h = await req(s2, 'GET', '/health');
    toets('5 start zonder Supabase: passief', h.rol === 'passief' && /start: lezing mislukt/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    toets('5 /run 409', (await run(s2))._status === 409);
    toets('5 rolbestand passief, gelezen=0', /^rol=passief$/m.test(lees(s2.rolbestand)) && /^gelezen=0$/m.test(lees(s2.rolbestand)));
    modus = 'olares';
    h = await wachtRol(s2, 'primair', 2000);
    toets('5 Supabase terug -> primair', h.rol === 'primair');
    stop(s2);

    // ── 6. lezing hangt bij de start: /run wacht hooguit de startgrens, dan 409; rolbestand meteen passief
    modus = 'hang';
    const s3 = server('s3', vrijePoort()); alle.push(s3);
    for (let i = 0; i < 40 && !lees(s3.rolbestand); i++) await slaap(50);
    toets('6 rolbestand direct bij de start passief', /^rol=passief$/m.test(lees(s3.rolbestand)) && /nog niet gelezen/.test(lees(s3.rolbestand)), lees(s3.rolbestand).replace(/\n/g, ' '));
    await wacht(s3);
    r = await run(s3);
    toets('6 /run tijdens hangende startlezing: 409 binnen de grens', r._status === 409 && r._ms < 2500, r._status + ' na ' + r._ms + ' ms');
    r = await ota(s3);
    toets('6 POST /auto/ota/ na mislukte startlezing: 503 passief', r._status === 503 && r.error === 'passief', r._status + ' ' + JSON.stringify(r));
    stop(s3);

    // ── 6b. eerste OTA-vraag vlak na de start, stand olares maar traag (450 ms): wacht op de eerste lezing en gaat
    //        dan door (auto-uit), nooit een valse 503 passief door een code-uitrol (stap 9, wv118)
    modus = 'traag';
    const s6 = server('s6', vrijePoort()); alle.push(s6);
    let eerste = null;
    for (let i = 0; i < 200 && !eerste; i++) { const x = await ota(s6); if (x._status) eerste = x; else await slaap(25); }
    toets('6b eerste OTA-vraag na de start: door de rolpoort (auto-uit), niet passief', eerste && eerste._status === 503 && eerste.error === 'auto-uit', JSON.stringify(eerste));
    toets('6b die vraag wachtte op de lezing (> 100 ms)', eerste && eerste._ms > 100, eerste && (eerste._ms + ' ms'));
    stop(s6);
    modus = 'hang';

    // ── 7. kant vps leest vps -> primair; ongeldige kant -> passief
    modus = 'vps';
    const s4 = server('s4', vrijePoort(), { SOCEV_KANT: 'vps' }); alle.push(s4); await wacht(s4);
    h = await wachtRol(s4, 'primair', 2000);
    toets('7 SOCEV_KANT=vps + stand vps -> primair', h.rol === 'primair' && h.kant === 'vps');
    stop(s4);
    const s5 = server('s5', vrijePoort(), { SOCEV_KANT: 'mars' }); alle.push(s5); await wacht(s5);
    await slaap(800); h = await req(s5, 'GET', '/health');
    toets('7 ongeldige SOCEV_KANT -> passief', h.rol === 'passief' && h.kant === 'onbekend', h.uitwijk && h.uitwijk.reden);
    stop(s5);

    // ── 8. uitwijk stap 3b (wv498): olares-kant + stand vps -> uitwijk-3b stil; weer primair + klaarbestand -> box
    const U3 = path.join(W, 'u3b.sh'), U3LOG = path.join(W, 'u3b.log'), U3WACHT = path.join(W, 'u3b-box.jsonl');
    fs.writeFileSync(U3, '#!/usr/bin/env bash\necho "$SOCEV_KANT $*" >> ' + JSON.stringify(U3LOG) + '\necho \'{"klaar":true,"uitkomst":"gestopt","volgende_s":60}\'\n', { mode: 0o755 });
    const u3n = () => lees(U3LOG).split('\n').filter(Boolean);
    modus = 'vps';
    const s7 = server('s7', vrijePoort(), { UITWIJK_3B_BIN: U3, UITWIJK_3B_BOX_WACHT: U3WACHT }); alle.push(s7); await wacht(s7);
    h = await wachtRol(s7, 'passief', 2000);
    for (let i = 0; i < 30 && u3n().length < 1; i++) await slaap(100);
    toets('8 stand vps op de olares-kant -> uitwijk-3b stil met stand_sinds', /^olares stil --stand-sinds 2026-10-06T09:00:00Z$/.test(u3n()[0] || ''), u3n().join(' | '));
    await slaap(2500);
    toets('8 niet vaker dan volgende_s (60 s) opnieuw', u3n().length === 1, u3n().length + ' x');
    h = await req(s7, 'GET', '/health');
    toets('8 /health uitwijk.n8n_3b toont de laatste uitkomst', h.uitwijk && h.uitwijk.n8n_3b && h.uitwijk.n8n_3b.laatste_uitkomst === 'gestopt' && h.uitwijk.n8n_3b.aanroepen === 1, JSON.stringify(h.uitwijk && h.uitwijk.n8n_3b));
    toets('8 gestopt gelogd', /uitwijk3b wat=stil uitkomst=gestopt/.test(lees(path.join(s7.d, 'api.log'))));
    fs.writeFileSync(U3WACHT, '{"soort":"gestopt"}\n'); modus = 'olares';
    h = await wachtRol(s7, 'primair', 3000);
    for (let i = 0; i < 30 && u3n().length < 2; i++) await slaap(100);
    toets('8 weer primair + klaarbestand -> uitwijk-3b box --primair-sinds', /^olares box --primair-sinds \d{10}$/.test(u3n()[1] || ''), u3n().join(' | '));
    toets('8 nooit iets met start of resume', !/start|resume/.test(lees(U3LOG)));
    stop(s7);
    const n8a = u3n().length; modus = 'vps';
    const s8 = server('s8', vrijePoort(), { SOCEV_KANT: 'vps', UITWIJK_3B_BIN: U3, UITWIJK_3B_BOX_WACHT: U3WACHT }); alle.push(s8); await wacht(s8);
    await wachtRol(s8, 'primair', 2000); await slaap(1500);
    toets('8 vps-kant roept uitwijk-3b nooit aan', u3n().length === n8a, u3n().join(' | '));
    h = await req(s8, 'GET', '/health');
    toets('8 vps-kant: n8n_3b null', h.uitwijk && h.uitwijk.n8n_3b === null);
    stop(s8);
    // s1 kreeg geen UITWIJK_3B_BIN en zag in deel 2 de stand vps: een proefkopie roept nooit het echte script aan
    toets('8 proefkopie zonder UITWIJK_3B_BIN: echt script niet aangeroepen, één logregel', (lees(path.join(s1.d, 'api.log')).match(/uitwijk3b fout=script_ontbreekt/g) || []).length === 1
      && !/\/opt\/data\/bin\/uitwijk-3b/.test(lees(path.join(s1.d, 'api.log'))), (lees(path.join(s1.d, 'api.log')).match(/uitwijk3b.*/g) || []).join(' | '));

    // ── 9. scheidsrechter op Cloudflare (wv3179): nep-Worker POST /lees met Bearer-leessleutel; Supabase niet meer gelezen
    const SLEUTEL = 'scheids_' + 'a1'.repeat(24);
    let wModus = 'olares', wLezingen = 0, wKop = null;
    const nepW = http.createServer((q, s) => {
      if (q.method !== 'POST' || q.url !== '/lees') { s.writeHead(404); return s.end('{}'); }
      wLezingen++; wKop = { auth: q.headers.authorization || '', apikey: q.headers.apikey || null };
      if (wKop.auth !== 'Bearer ' + SLEUTEL) { s.writeHead(401, { 'content-type': 'application/json' }); return s.end('{"ok":false}'); }
      if (wModus === '503') { s.writeHead(503); return s.end('{"ok":false,"fout":"databank"}'); }
      s.writeHead(200, { 'content-type': 'application/json' });
      s.end(JSON.stringify([{ actieve_kant: wModus, sinds: '2026-11-16T08:00:00.000Z', versie: 4, door: 'toets', reden: null }]));
    });
    await new Promise((r) => nepW.listen(0, '127.0.0.1', r));
    const WURL = 'http://127.0.0.1:' + nepW.address().port;
    const SBEST = path.join(W, 'scheids-lees.key'); fs.writeFileSync(SBEST, SLEUTEL + '\n', { mode: 0o600 });
    modus = 'vps'; const sbVoor = lezingen;        // nep-Supabase zegt vps: wie hem nog leest, wordt passief
    const s9 = server('s9', vrijePoort(), { SCHEIDS_URL: WURL, SCHEIDS_SLEUTEL_BESTAND: SBEST }); alle.push(s9); await wacht(s9);
    h = await wachtRol(s9, 'primair', 3000);
    toets('9 scheids olares -> primair, bron scheids, versie zichtbaar', h.rol === 'primair' && h.uitwijk.bron === 'scheids' && h.uitwijk.stand_versie === 4 && h.uitwijk.stand_sinds === '2026-11-16T08:00:00.000Z', JSON.stringify(h.uitwijk && [h.uitwijk.bron, h.uitwijk.reden, h.uitwijk.fout, h.uitwijk.stand_versie]));
    toets('9 Bearer-leessleutel uit het bestand, geen apikey-kop', wKop && wKop.auth === 'Bearer ' + SLEUTEL && wKop.apikey === null);
    toets('9 Supabase-RPC niet meer gelezen', lezingen === sbVoor, (lezingen - sbVoor) + ' lezing(en)');
    wModus = 'vps'; h = await wachtRol(s9, 'passief', 3000);
    toets('9 scheids vps -> passief', h.rol === 'passief' && /actieve kant is vps/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    wModus = 'olares'; h = await wachtRol(s9, 'primair', 3000);
    toets('9 scheids weer olares -> primair', h.rol === 'primair');
    wModus = '503'; await slaap(1000); h = await req(s9, 'GET', '/health');
    toets('9 scheids 503: binnen de gratie primair, fout zichtbaar', h.rol === 'primair' && /scheids http 503/.test(h.uitwijk.fout || ''), JSON.stringify(h.uitwijk && [h.uitwijk.rol, h.uitwijk.fout]));
    h = await wachtRol(s9, 'passief', 4000);
    toets('9 scheids 503: na de gratie passief (fail-closed)', h.rol === 'passief' && /niet te lezen/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    wModus = 'olares'; h = await wachtRol(s9, 'primair', 2000);
    toets('9 scheids terug -> primair', h.rol === 'primair');
    stop(s9);
    // foute sleutel (401) en ontbrekende sleutel: passief vanaf de start
    const SFOUT = path.join(W, 'scheids-fout.key'); fs.writeFileSync(SFOUT, 'scheids_' + 'b2'.repeat(24) + '\n');
    const s10 = server('s10', vrijePoort(), { SCHEIDS_URL: WURL, SCHEIDS_SLEUTEL_BESTAND: SFOUT }); alle.push(s10); await wacht(s10);
    await slaap(600); h = await req(s10, 'GET', '/health');
    toets('9 foute leessleutel (401) -> passief', h.rol === 'passief' && /scheids http 401/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    stop(s10);
    const s11 = server('s11', vrijePoort(), { SCHEIDS_URL: WURL, SCHEIDS_SLEUTEL_BESTAND: path.join(W, 'bestaat-niet.key') }); alle.push(s11); await wacht(s11);
    await slaap(600); h = await req(s11, 'GET', '/health');
    toets('9 geen leessleutel -> passief, met reden', h.rol === 'passief' && /leessleutel ontbreekt/.test(h.uitwijk.reden), h.uitwijk && h.uitwijk.reden);
    toets('9 zonder sleutel geen aanroep naar de Worker met lege kop', !wKop || wKop.auth !== 'Bearer ');
    stop(s11);
    // env SCHEIDS_LEES_SLEUTEL (fetch-secrets, ook op de R230) gaat voor het bestand
    const s12 = server('s12', vrijePoort(), { SCHEIDS_URL: WURL, SCHEIDS_SLEUTEL_BESTAND: SFOUT, SCHEIDS_LEES_SLEUTEL: SLEUTEL }); alle.push(s12); await wacht(s12);
    h = await wachtRol(s12, 'primair', 3000);
    toets('9 env-leessleutel gaat voor het bestand', h.rol === 'primair' && h.uitwijk.bron === 'scheids');
    stop(s12);
    // een proefkopie zonder SCHEIDS_URL leest de nep-RPC (bron rpc-proef); productie niet (SERVER_ECHT = vast adres)
    toets('9 productiepad: vast Worker-adres in de code', /const SCHEIDS_URL_ECHT = 'https:\/\/socev-scheids\.d-schaap\.workers\.dev';/.test(require(require('path').resolve('test/server-bron.js')).plat())
      && /process\.env\.SCHEIDS_URL \|\| \(SERVER_ECHT \? SCHEIDS_URL_ECHT : ''\)/.test(require(require('path').resolve('test/server-bron.js')).plat()));
    nepW.close();
  } catch (e) { toets('uitzondering', false, e.stack); }
  alle.forEach(stop); sb.close();
  console.log(fout ? ('ROOD: ' + fout + ' toets(en)') : 'deel A groen');
  process.exit(fout ? 1 : 0);
})();
JS

# ── Deel B: run.sh-poort voor bisync ──
B="$(mktemp -d)"; mkdir -p "$B/bin" "$B/vault" "$B/nep"
cat > "$B/nep/rclone" <<EOF
#!/usr/bin/env bash
case "\$1" in listremotes) echo "gdrive:";; bisync) echo "\$(date +%s) bisync" >> "$B/bisync-aanroepen";; esac
exit 0
EOF
chmod +x "$B/nep/rclone"
# wv3184: de lus mag nooit het echte bericht.py of de echte filtertoets raken. De echte filtertoets draait rclone, en dat is
# hier de nep: hij faalde dus altijd → tak SYNC STOP → elke run een echt bericht aan David (16-11, vijf keer). Nu een nep-bericht
# dat in $B schrijft en een nep-filtertoets die slaagt (of bewust faalt voor de SYNC STOP-toets).
printf 'import sys\nopen("%s/berichten", "a").write(" | ".join(sys.argv[1:]) + "\\n")\n' "$B" > "$B/nep/bericht.py"
printf '#!/usr/bin/env bash\necho "bisync-filter-toets: ok (nep)"\n' > "$B/nep/filtertoets-ok"
printf '{"aan": true}' > "$B/bisync.json"
printf '#!/usr/bin/env bash\necho "bisync-filter-toets: KAPOT (nep)"; exit 1\n' > "$B/nep/filtertoets-faalt"
lusB(){ # $1 = scriptnaam, $2 = BIN-map, $3 = filtertoets
  { echo 'set -u'; echo "export PATH=$B/nep:\$PATH"; echo "VAULT=$B/vault; BIN=$2; log(){ echo \"\$*\"; }"
    sed -n '/^SYNC_ENABLED=/,/^start_sync(){/p' run.sh | sed '$d'
    echo "SYNC_FILTER_TOETS=$3; SYNC_BERICHT=$B/nep/bericht.py"
    # eigen schakelbestand en onderhoudsstand (wv1308): anders leest de proef /opt/data/bisync.json van de pod (uit sinds 26-10)
    echo "BISYNC_SCHAKELAAR=$B/bisync.json; ONDERHOUD_BESTAND=$B/onderhoud-bestaat-niet.json; ROL_BESTAND=$2/uitwijk-rol"
    echo 'rol_reset_podstart'; echo 'sync_lus'
  } > "$1"
}
# Start in een eigen procesgroep (setsid zonder fork: pid = pgid) en ruim de hele groep op, kinderen en lus tegelijk:
# "kill lus; pkill -P lus" liet elke run een wees-sleep 3600 achter (ouder 1).
startB(){ setsid bash "$1" </dev/null & LUS=$!; sleep 0.2; [ "$(ps -o pgid= -p "$LUS" | tr -d ' ')" = "$LUS" ] || { echo "ROOD  B lus niet in eigen procesgroep"; FOUT=1; }; }
stopB(){ kill -TERM -- "-$1" 2>/dev/null; for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -g "$1" >/dev/null || break; sleep 0.2; done; kill -KILL -- "-$1" 2>/dev/null; wait "$1" 2>/dev/null; }
toetsB(){ if eval "$2"; then echo "GROEN $1"; else echo "ROOD  $1"; FOUT=1; fi; }
lusB "$B/lus.sh" "$B/bin" "$B/nep/filtertoets-ok"
# Poort: draait run.sh het bericht nog via een vast pad (oud run.sh zonder SYNC_BERICHT), dan de lus NIET starten.
if grep -v '^SYNC_BERICHT=' "$B/lus.sh" | grep -q '/opt/data/mk-scripts/bericht\.py'; then
  echo "ROOD  B run.sh stuurt SYNC STOP via een vast berichtpad: lus niet gestart (zou David echt berichten)"; FOUT=1
else
export SYNC_INTERVAL=1
startB "$B/lus.sh"
sleep 3
toetsB 'B podstart zet het rolbestand op passief' 'grep -q "^reden=podstart$" "$B/bin/uitwijk-rol"'
toetsB 'B passief: geen bisync' '[ ! -s "$B/bisync-aanroepen" ]'
toetsB 'B passief staat in het synclog' 'grep -q "PASSIEF: bisync overgeslagen" "$B/bin/bisync.log"'
n=$(date +%s); printf 'rol=primair\nkant=olares\ntijd=%s\ngelezen=%s\nreden=x\n' "$n" "$n" > "$B/bin/uitwijk-rol"
sleep 33
toetsB 'B primair (vers): bisync hervat' '[ "$(wc -l < "$B/bisync-aanroepen" 2>/dev/null || echo 0)" -ge 1 ] && grep -q "PRIMAIR: bisync hervat" "$B/bin/bisync.log"'
o=$(( $(date +%s) - 400 )); printf 'rol=primair\nkant=olares\ntijd=%s\ngelezen=%s\nreden=x\n' "$(date +%s)" "$o" > "$B/bin/uitwijk-rol"
sleep 2; c1=$(wc -l < "$B/bisync-aanroepen"); sleep 3; c2=$(wc -l < "$B/bisync-aanroepen")
toetsB 'B primair maar laatste lezing te oud: bisync stil' '[ "$c1" = "$c2" ]'
stopB "$LUS"
toetsB 'B opgeruimd: niets meer in de procesgroep van de lus' '! pgrep -g "$LUS" >/dev/null'
# SYNC STOP: filtertoets faalt → geen bisync, één bericht via SYNC_BERICHT (de nep), regel in het synclog
mkdir -p "$B/bin2"; : > "$B/bisync-aanroepen"
lusB "$B/lus-stop.sh" "$B/bin2" "$B/nep/filtertoets-faalt"
startB "$B/lus-stop.sh"; sleep 2
toetsB 'B filtertoets faalt: SYNC STOP in het synclog, geen bisync' 'grep -q "SYNC STOP: syncfilter" "$B/bin2/bisync.log" && [ ! -s "$B/bisync-aanroepen" ]'
toetsB 'B filtertoets faalt: precies één bericht, via de nep' '[ "$(grep -c "Vault-sync staat stil" "$B/berichten" 2>/dev/null)" = 1 ]'
stopB "$LUS"
toetsB 'B opgeruimd na SYNC STOP: geen wees-sleep' '! pgrep -g "$LUS" >/dev/null'
fi
# rol_primair los: ontbrekend bestand
( BIN="$B/bin"; source <(sed -n '/^ROL_BESTAND=/,/^rol_reset_podstart(){/p' run.sh | sed '$d'); ROL_BESTAND="$B/bestaat-niet"; rol_primair ) && { echo "ROOD  B ontbrekend rolbestand = niet primair"; FOUT=1; } || echo "GROEN B ontbrekend rolbestand = niet primair"

# ── Deel C: vault-offsite.sh ──
C="$(mktemp -d)"; mkdir -p "$C/bin" "$C/backups" "$C/nep"; dag="$(date '+%Y-%m-%d')"
head -c 1000 /dev/urandom > "$C/backups/vault-$dag.tgz"; printf '%s' "$dag" > "$C/bin/laatste-vault-snapshot"
cat > "$C/nep/rclone" <<EOF
#!/usr/bin/env bash
case "\$1" in listremotes) echo "vaultcrypt:";; copyto) echo "\$3" >> "$C/uploads";; lsf) for f in \$(cat "$C/uploads" 2>/dev/null); do echo "\${f#vaultcrypt:}|1000"; done;; esac
exit 0
EOF
chmod +x "$C/nep/rclone"
offrun(){ PATH="$C/nep:$PATH" BIN_DIR="$C/bin" BACKUP_DIR="$C/backups" OFFSITE_BACKOFF=0 bash "$OFFSITE_SH"; }
n=$(date +%s); printf 'rol=passief\nkant=olares\ntijd=%s\ngelezen=%s\nreden=x\n' "$n" "$n" > "$C/bin/uitwijk-rol"
offrun; toetsB 'C passief: geen upload' '[ ! -s "$C/uploads" ] && grep -q "overgeslagen: niet de actieve kant" "$C/bin/backup.log"'
printf 'rol=primair\nkant=olares\ntijd=%s\ngelezen=%s\nreden=x\n' "$n" "$n" > "$C/bin/uitwijk-rol"
offrun; toetsB 'C primair: upload als vault-olares-<dag>.tgz en geverifieerd' 'grep -qx "vaultcrypt:vault-olares-$dag.tgz" "$C/uploads" && grep -q "offsite-kopie klaar: vault-olares-$dag.tgz" "$C/bin/backup.log"'
rm -f "$C/bin/uitwijk-rol" "$C/bin/laatste-vault-offsite" "$C/uploads"
offrun; toetsB 'C geen rolbestand: geen upload' '[ ! -s "$C/uploads" ]'
rm -rf "$B" "$C"
[ "$FOUT" = 0 ] && echo "ALLES GROEN" || { echo "ROOD"; exit 1; }
