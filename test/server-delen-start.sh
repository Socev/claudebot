#!/usr/bin/env bash
# wv4735 (systeemreview C1g-2): de pod start met én zonder server-delen/. Met: /health 200 en elk deel aan:true (en precies de delen uit de
# map). Zonder (een deel laadt niet, bv. een fout bij het laden): de pod blijft in de lucht — /health 200, elk deel aan:false, een
# bank-terugkeer 404 i.p.v. 500 op elk verzoek. Vangt een nieuwe knip waarvan server.js een staartnaam ongewacht in /health of de verzoek-
# router gebruikt. Draait server.js als kopie in een wegwerpmap (eigen HOME/VAULT/IO/poort; de rest van de repo via symlinks).
# wv4744 (C1g-3): kerndelen (KERN_DELEN in server.js) zijn verplicht. "Zonder" = alleen de kerndelen (elk App-deel weg): /health 200, kern aan,
# App-delen uit. En zonder één kerndeel: de start stopt met 'kerndeel <naam>' (geen halve pod). Vangt ook een kerndeel dat ten onrechte als
# App-deel (optioneel) geknipt is: dan faalt de start met alleen de kerndelen.
set -u
cd "$(dirname "$0")/.." || exit 1
node - "$PWD" <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), { spawn } = require('child_process');
const repo = process.argv[2];
let fout = 0;
const toets = (n, ok, x) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + String(x).slice(0, 300) + ']' : '')); if (!ok) fout++; };
const delen = fs.readdirSync(path.join(repo, 'server-delen')).filter((f) => /^[a-z][a-z0-9-]*\.js$/.test(f)).map((f) => f.replace(/\.js$/, '')).sort();
const kern = require(path.join(repo, 'tools', 'knip-deel.js')).kernNamen(fs.readFileSync(path.join(repo, 'server.js'), 'utf8')) || [];
const app = delen.filter((n) => kern.indexOf(n) < 0);
function start(met) {   // met: lijst delen die meegaan (de rest ontbreekt)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'delen-start-'));
  fs.copyFileSync(path.join(repo, 'server.js'), path.join(d, 'server.js'));
  if (met.length) { fs.mkdirSync(path.join(d, 'server-delen')); for (const n of met) fs.copyFileSync(path.join(repo, 'server-delen', n + '.js'), path.join(d, 'server-delen', n + '.js')); }
  for (const f of fs.readdirSync(repo)) if (!fs.existsSync(path.join(d, f)) && f !== 'server-delen' && f !== '.git') { try { fs.symlinkSync(path.join(repo, f), path.join(d, f)); } catch (e) {} }
  ['home', 'vault', 'repo', 'io', 'jobout'].forEach((m) => fs.mkdirSync(path.join(d, m), { recursive: true }));
  const poort = 20000 + Math.floor(Math.random() * 20000);
  const env = Object.assign({}, process.env, { HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), VERLOF_DIR: path.join(d, 'verlof'),
    APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'), APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'),
    TEL_UIT_BESTAND: path.join(d, 'tel-uit'), JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
    RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'), UITROL_MARKER: path.join(d, 'uitrol-wacht'),
    ROL_BESTAND: path.join(d, 'rol'), AGY_MCP_TMP: path.join(d, 'agy-mcp.json'), TUNNEL_UIT_POD: '1', SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SERVICE_ROLE: 'proef',
    SOCEV_KANT: 'olares', OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', MAX_AGENTS: '1', PORT: String(poort) });
  const uit = fs.openSync(path.join(d, 'stdout.log'), 'a');
  const p = spawn(process.execPath, [path.join(d, 'server.js')], { cwd: d, env, detached: true, stdio: ['ignore', uit, uit] });
  return { d, p, poort };
}
const get = (s, u) => new Promise((ok, nok) => {
  const r = http.request({ host: '127.0.0.1', port: s.poort, path: u }, (x) => { let b = ''; x.on('data', (c) => { b += c; }); x.on('end', () => ok({ status: x.statusCode, body: b })); });
  r.on('error', nok); r.setTimeout(10000, () => r.destroy(new Error('timeout'))); r.end();
});
async function health(s) {
  for (let i = 0; i < 200; i++) { try { return await get(s, '/health'); } catch (e) { if (/timeout/.test(e.message)) return { status: 'timeout', body: '' }; await new Promise((r) => setTimeout(r, 150)); } }
  return { status: 'start faalt', body: fs.readFileSync(path.join(s.d, 'stdout.log'), 'utf8').slice(-600) };
}
function stop(s) { try { process.kill(-s.p.pid, 'SIGKILL'); } catch (e) {} try { fs.rmSync(s.d, { recursive: true, force: true }); } catch (e) {} }
(async function () {
  toets('KERN_DELEN gelezen (' + kern.length + ' kerndelen, ' + app.length + ' App-delen)', kern.length > 0 && kern.every((n) => delen.indexOf(n) >= 0), kern.filter((n) => delen.indexOf(n) < 0).join(','));
  for (const [w, met] of [['met alle delen', delen], ['alleen kerndelen', kern]]) {
    const s = start(met);
    try {
      const h = await health(s);
      toets(w + ': /health 200', h.status === 200, h.status + ' ' + h.body.slice(0, 300));
      let j = {}; try { j = JSON.parse(h.body); } catch (e) {}
      const sd = j.server_delen || {};
      toets(w + ': /health.server_delen noemt precies de ' + delen.length + ' delen', JSON.stringify(Object.keys(sd).sort()) === JSON.stringify(delen), Object.keys(sd).length);
      const mis = Object.entries(sd).filter(([k, v]) => !v || v.aan !== (met.indexOf(k) >= 0)).map(([k]) => k);
      toets(w + ': elk meegegeven deel aan, de rest uit', Object.keys(sd).length > 0 && mis.length === 0, mis.join(','));
      if (met !== delen) { const b = await get(s, '/bank/terug'); toets(w + ': /bank/terug 404 (niet 500)', b.status === 404, b.status); }
    } catch (e) { toets(w + ': onverwacht', false, e.message); } finally { stop(s); }
  }
  // zonder één kerndeel: de start stopt (proces weg, geen /health) en zegt welk
  if (kern.length) {
    const weg = kern.indexOf('socev-app-poort') >= 0 ? 'socev-app-poort' : kern[0];
    const s = start(delen.filter((n) => n !== weg));
    try {
      const dood = await new Promise((ok) => { s.p.on('exit', () => ok(true)); setTimeout(() => ok(false), 30000); });
      const log = fs.readFileSync(path.join(s.d, 'stdout.log'), 'utf8');
      toets('zonder kerndeel ' + weg + ': de start stopt', dood, log.slice(-300));
      toets('zonder kerndeel ' + weg + ": de fout noemt 'kerndeel " + weg + "'", log.indexOf('kerndeel ' + weg + ' laadt niet') >= 0, log.slice(-300));
    } catch (e) { toets('zonder kerndeel: onverwacht', false, e.message); } finally { stop(s); }
  }
  console.log(fout ? '\n' + fout + ' rood' : '\nALLES GROEN');
  process.exit(fout ? 1 : 0);
})();
JS
