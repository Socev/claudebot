#!/usr/bin/env bash
# test/app-lees.sh (wv4856, bouwplan 'Socev leest alles wat David leest' groep A): POST /smal/app-lees — Socev leest een app-scherm.
# Start de ECHTE server.js als proefkopie (kant olares, primair; nep-scheidsrechter en nep-Access zoals test/app-passief-poort.sh) en toetst:
#   T  tabel: elk scherm GET-pad dat handleApp kent; niets uit de nooit-lijst (sleutels, apparaten, voor-jou, meldingen, nieuw …) haalbaar.
#   L  met de Socev-sleutel: lijst; elk scherm (zonder verplicht deel) komt door de poort (binnenstatus nooit 401/403/409); bestanden = 200
#      (leeg); gesprek machinekamer = 200; foute invoer 400; deel dat niet past 400.
#   B  buitenkant: GET /app/bestanden met poortgeheim + Access maar zonder sessie blijft 401 (de omweg is van buiten niet te maken),
#      ook met x-app-niet-gezien; POST via de smalle route bestaat niet (alleen GET).
#   A  de app-audit schrijft de lezingen onder apparaat socev-lezer; geen sessie of apparaat erbij in de app-staat.
# Kruisproef: KRUIS=1 bash test/app-lees.sh draait tegen de server.js van origin/main (verwacht: rood, de route bestaat niet).
set -u
cd "$(dirname "$0")/.." || exit 1
SRV="${SERVER_JS:-$PWD/server.js}"
if [ "${KRUIS:-0}" = 1 ]; then K="$(mktemp -d)"; git archive origin/main | tar -x -C "$K"; SRV="$K/server.js"; echo "KRUISPROEF tegen origin/main"; fi
[ -d /app/node_modules ] && export NODE_PATH="/app/node_modules${NODE_PATH:+:$NODE_PATH}"
SERVER_JS="$SRV" node - <<'JS'
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const SRV = process.env.SERVER_JS, BRON = fs.readFileSync(SRV, 'utf8');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'applees-'));
let goed = 0, fout = 0;
const toets = (n, ok, x) => { if (ok) goed++; else fout++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + String(x).slice(0, 400) + ']' : '')); };

// ── T: tabel tegen handleApp ──
let deel = null;
try { deel = require(path.join(path.dirname(SRV), 'server-delen', 'app-lees.js'))({ require, handleApp: function () {}, logError: function () {} }); } catch (e) {}
toets('T0 server-delen/app-lees.js laadt', !!deel);
if (deel) {
  const hs = BRON.indexOf('\nfunction handleApp(req, res) {'), he = BRON.indexOf('\n}\n', hs), H = BRON.slice(hs, he);
  const mis = [];
  Object.keys(deel.APP_LEES_SCHERMEN).forEach((k) => {
    const r = deel.APP_LEES_SCHERMEN[k];
    const kent = H.indexOf("'GET " + r.pad + "'") >= 0 || H.indexOf("'GET " + r.pad + "/'") >= 0 || H.indexOf('GET \\/app\\/' + r.pad.slice(5).replace(/\//g, '\\/')) >= 0 || H.indexOf("route.indexOf(' " + r.pad + "/') > 0") >= 0;
    if (!kent) mis.push(k + ' ' + r.pad);
  });
  toets('T1 elk scherm is een GET-route van handleApp (' + Object.keys(deel.APP_LEES_SCHERMEN).length + ')', mis.length === 0, mis.join(', '));
  const nooit = ['/app/sleutels', '/app/apparaten', '/app/apparaat/aanvraag', '/app/koppel/stand', '/app/slot', '/app/push', '/app/status', '/app/seintje-stand',
    '/app/voor-jou', '/app/voor-jou/kanaal', '/app/voor-jou/abc', '/app/meldingen', '/app/nieuw', '/app/tel', '/app/concept/hoofd', '/app/vast', '/app/werkruimtes'];
  toets('T2 nooit-lijst dicht (Sleutelbos, apparaten, sessie, gezien-routes)', nooit.every((p) => !deel.appInternLeesMag('GET', p)), nooit.filter((p) => deel.appInternLeesMag('GET', p)).join(','));
  toets('T3 alleen GET', !deel.appInternLeesMag('POST', '/app/bestanden') && !deel.appInternLeesMag('POST', '/app/broedstoof') && deel.appInternLeesMag('GET', '/app/bestanden'));
  toets('T4 deel moet passen; alleenDeel-scherm niet kaal', !deel.appInternLeesMag('GET', '/app/agent') && deel.appInternLeesMag('GET', '/app/agent/0123456789abcdef')
    && !deel.appInternLeesMag('GET', '/app/agent/0123456789abcdef/x') && !deel.appInternLeesMag('GET', '/app/geschiedenis/hoofd/vanaf/zz') && !deel.appInternLeesMag('GET', '/app/shopper/1/taak'));
  toets('T5 nep-verzoek van buiten telt niet als intern', !deel.appIsInternLees({ method: 'GET', url: '/app/bestanden', headers: {} }) && !deel.appIsInternLees(null));
}

// ── server ──
const stand = { kant: 'olares' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'proef', alg: 'RS256' });
let TEAM = '';
const bewijs = () => {
  const k = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'proef', typ: 'JWT' })).toString('base64url');
  const n = Math.floor(Date.now() / 1000);
  const i = Buffer.from(JSON.stringify({ iss: TEAM, aud: ['aud-proef'], common_name: 'client-proef', exp: n + 300, nbf: n - 5, iat: n })).toString('base64url');
  return k + '.' + i + '.' + crypto.sign('RSA-SHA256', Buffer.from(k + '.' + i), privateKey).toString('base64url');
};
const nep = http.createServer((q, s) => {
  if (q.url === '/lees') { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify([{ actieve_kant: stand.kant, sinds: '2026-11-22T00:00:00Z', versie: 7 }])); }
  if (q.url === '/cdn-cgi/access/certs') { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify({ keys: [jwk] })); }
  s.writeHead(404); s.end();
});
nep.listen(0, '127.0.0.1', async () => {
  const lp = nep.address().port, poort = 19000 + Math.floor(Math.random() * 900);
  TEAM = 'http://127.0.0.1:' + lp;
  ['home', 'vault', 'repo', 'io', 'jobout', 'ad', 'ab', 'al'].forEach((m) => fs.mkdirSync(path.join(D, m), { recursive: true }));
  fs.writeFileSync(path.join(D, 'ad', 'config.json'), JSON.stringify({ access_team: TEAM, access_aud: 'aud-proef', servicetoken_client_id: 'client-proef' }));
  const env = Object.assign({}, process.env, { HOME: D + '/home', VAULT_DIR: D + '/vault', REPO_DIR: D + '/repo', IO_DIR: D + '/io', APP_BESTANDEN_DIR: D + '/ab', APP_LOG_DIR: D + '/al', APP_DATA_DIR: D + '/ad',
    APP_UIT_BESTAND: D + '/au', TEL_UIT_BESTAND: D + '/tu', JOBOUT_DIR: D + '/jobout', API_LOG: D + '/api.log', SYNC_LOG: D + '/sync.log', RUNTIME_FILE: D + '/runtime.json', CODEX_HOME: D + '/codex',
    SLEUTELPORTAAL_SLEUTEL: D + '/geen.key', UITROL_MARKER: D + '/uw', ROL_BESTAND: D + '/rol', AGY_MCP_TMP: D + '/agy.json', TUNNEL_UIT_POD: '1', SUPABASE_URL: 'http://127.0.0.1:9',
    SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares', OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', MAX_AGENTS: '1', PORT: String(poort),
    SCHEIDS_URL: TEAM, SCHEIDS_LEES_SLEUTEL: 'x', APP_POORT_SECRET: 'poort-proef-' + 'p'.repeat(32) });
  ['CLAUDE_CODE_OAUTH_TOKEN', 'SOCEV_AGENT_RUN', 'RELEASE_DIR', 'SUPABASE_MCP_TOKEN', 'SB_SQL_LOKAAL'].forEach((k) => delete env[k]);
  const SOCEV = crypto.createHmac('sha256', 'proef').update('wv424-socev-agent').digest('hex');   // zoals beurtpas-supabase-pat-weg.js
  const uit = fs.openSync(D + '/stdout.log', 'a');
  const p = spawn(process.execPath, [SRV], { env, detached: true, stdio: ['ignore', uit, uit], cwd: path.dirname(SRV) });
  const stop = (rc) => { try { process.kill(-p.pid, 'SIGTERM'); } catch (e) {} nep.close(); setTimeout(() => { fs.rmSync(D, { recursive: true, force: true }); process.exit(rc); }, 400); };
  const B = 'http://127.0.0.1:' + poort;
  const health = async () => { try { return await (await fetch(B + '/health', { signal: AbortSignal.timeout(3000) })).json(); } catch (e) { return null; } };
  const smal = async (body) => {
    const r = await fetch(B + '/smal/app-lees', { method: 'POST', signal: AbortSignal.timeout(70000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ secret: SOCEV }, body)) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
    return { s: r.status, j, t };
  };
  const app = async (m, pad, kop) => {
    const r = await fetch(B + pad, { method: m, signal: AbortSignal.timeout(15000), headers: Object.assign({ 'x-app-poort': env.APP_POORT_SECRET, 'cf-access-jwt-assertion': bewijs(), 'content-type': 'application/json' }, kop || {}), body: m === 'POST' ? '{}' : undefined });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
    return { s: r.status, j, t };
  };
  try {
    let h = null;
    for (let n = 0; n < 120; n++) { h = await health(); if (h && h.uitwijk && h.uitwijk.rol === 'primair') break; await new Promise((x) => setTimeout(x, 500)); }
    toets('L0 server.js start en is primair', !!(h && h.uitwijk && h.uitwijk.rol === 'primair'), h && JSON.stringify(h.uitwijk));
    const l = await smal({ scherm: 'lijst' });
    toets('L1 lijst met de Socev-sleutel', l.s === 200 && l.j && l.j.ok && Array.isArray(l.j.schermen) && l.j.schermen.length >= 40, l.s + ' ' + l.t.slice(0, 200));
    if (l.j && l.j.schermen) {
      const dicht = [], uitslag = [];
      for (const sc of l.j.schermen) {
        if (sc.deel_nodig) continue;
        const r = await smal({ scherm: sc.scherm });
        uitslag.push(sc.scherm + ':' + (r.j && r.j.status));
        if (r.s !== 200 || !r.j || [401, 403, 409, 423].indexOf(r.j.status) >= 0) dicht.push(sc.scherm + ' ' + r.s + '/' + (r.j && r.j.status) + ' ' + (r.j && (r.j.fout || (r.j.json && r.j.json.fout)) || ''));
      }
      toets('L2 elk scherm komt door de poort (binnen nooit 401/403/409/423)', dicht.length === 0, dicht.join(' | '));
      console.log('      binnenstatus per scherm: ' + uitslag.join(' '));
    }
    const b = await smal({ scherm: 'bestanden' });
    toets('L3 bestanden: 200, json met items (leeg in de proef)', b.s === 200 && b.j.ok && b.j.soort === 'json' && Array.isArray(b.j.json.items) && b.j.json.nu_ms === undefined, b.t.slice(0, 300));
    const g = await smal({ scherm: 'gesprek', deel: 'machinekamer' });
    toets('L4 gesprek machinekamer: 200 met items (Codex ZOU 2)', g.s === 200 && g.j && g.j.status === 200 && g.j.json && Array.isArray(g.j.json.items), g.t.slice(0, 300));
    const f1 = await smal({ scherm: 'sleutels' }), f2 = await smal({ scherm: 'rapport', deel: '../x' }), f3 = await smal({ scherm: 'rapport' }), f4 = await smal({ scherm: 'tabula', deel: 'blad/x/../../sleutels' });
    toets('L5 onbekend scherm (sleutels) / fout deel / deel ontbreekt: 400', f1.s === 400 && f2.s === 400 && f3.s === 400 && f4.s === 400, [f1.s, f2.s, f3.s, f4.s].join(','));
    const r404 = await smal({ scherm: 'rapport', deel: '0123456789abcdef' });
    toets('L6 rapport van een onbekende klus: door de poort, binnen 404', r404.s === 200 && r404.j.status === 404 && r404.j.ok === false, r404.t.slice(0, 200));
    const zonder = await fetch(B + '/smal/app-lees', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: 'fout', scherm: 'bestanden' }) });
    toets('L7 zonder sleutel: 401', zonder.status === 401, zonder.status);
    // B: buitenkant
    const x1 = await app('GET', '/app/bestanden'), x2 = await app('GET', '/app/bestanden', { 'x-app-niet-gezien': '1' }), x3 = await app('GET', '/app/sleutels');
    toets('B1 /app/bestanden van buiten zonder sessie blijft 401 (ook met x-app-niet-gezien)', x1.s === 401 && x2.s === 401, x1.s + ' ' + x2.s);
    toets('B2 /app/sleutels van buiten 401', x3.s === 401, x3.s);
    const x4 = await app('GET', '/app/bestanden', { 'x-app-poort': 'fout' });
    toets('B3 fout poortgeheim blijft 401', x4.s === 401, x4.s);
    // A: audit
    await new Promise((x) => setTimeout(x, 300));
    let audit = ''; try { audit = fs.readFileSync(D + '/ad/audit.jsonl', 'utf8'); } catch (e) {}
    toets('A1 app-audit: lezingen onder apparaat socev-lezer', /"apparaat":"socev-lezer"/.test(audit) && /"route":"\/app\/bestanden"/.test(audit), audit.slice(-400));
    let sess = '{}'; try { sess = fs.readFileSync(D + '/ad/sessies.json', 'utf8'); } catch (e) {}
    toets('A2 geen sessie van het leesapparaat bewaard', !/socev-lezer/.test(sess), sess.slice(0, 200));
  } catch (e) { toets('uitzondering', false, e && e.stack); }
  console.log('── app-lees: ' + goed + ' groen, ' + fout + ' rood');
  stop(fout ? 1 : 0);
});
JS
rc=$?
[ -n "${K:-}" ] && rm -rf "$K"
exit $rc
