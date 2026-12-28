#!/usr/bin/env bash
# Toetst (wv3248, 17-11-2026) de stille afloop van machinekamer:-agents. Draait de ECHTE server.js op een losse poort met
# een nep-`claude` (zelfde opzet als test/agent-start.sh) en een webhook-ontvanger als AI - Agent-rapport. Toetst:
#  S1 machinekamer:, geslaagd, eindtekst exact NIETS -> geen webhook, geen rapport.md in app-bestanden, register 'stil',
#     logregel agent-stil
#  S2 idem met "NIETS." en witruimte -> stil
#  S3 machinekamer:, gewone eindtekst -> webhook en rapport.md (zoals altijd)
#  S4 socev: (en zonder prefix) met NIETS -> webhook (Socev weegt dat zelf in n8n)
#  S5 machinekamer:, NIETS maar een bestand in OUTDIR -> webhook (bestanden gaan nooit stil)
#  S6 machinekamer:, NIETS maar mislukt (is_error) -> webhook
#  S7 machinekamer:, NIETS na een herstart (geen levensteken) -> webhook (de herstartregel staat erachter)
#  S8 david:, NIETS -> webhook
#  R  wv5301: een rapport dat niet aankomt (webhook 500) raakt niet kwijt en komt nooit dubbel: R1 blijft hij stuk, dan zet de pod het na vijf
#     pogingen zelf in de app, met het bestand; R2 lukt het later, dan geen eigen bericht; R3 een herstart midden in de pogingen verliest niets;
#     R4 kwam het ondanks de fout toch aan, dan stopt de pod; R5 brengt n8n hetzelfde rapport alsnog, dan blijft het één bericht
#  W  de wees-aflevering gebruikt dezelfde poort (statisch: agentStil vóór sendReport en appBewaarAgent met null)
# Kruisproef: AGENT_STIL_BRON=<pad naar oude server.js> -> S1/S2 en W moeten rood worden.
set -u
cd "$(dirname "$0")/.." || exit 1
node - <<'JS'
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn } = require('child_process');
const BRON = process.env.AGENT_STIL_BRON || 'server.js';
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'agentstil-'));
let fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra && !ok ? '  [' + extra + ']' : '')); if (!ok) fout++; }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(path.join(W, 'bin'));
fs.writeFileSync(path.join(W, 'bin', 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : (a.includes('--resume') ? a[a.indexOf('--resume') + 1] : 'GEEN-ID');
const prompt = a[a.length - 1];
const modus = (/MODUS:([A-Z0-9]+)/.exec(prompt) || [])[1] || 'NORMAAL';
const sleutel = (/SLEUTEL:([a-z0-9]+)/.exec(prompt) || [])[1] || 'x';
const uit = ((/UIT:\\[([^\\]]*)\\]/.exec(prompt) || [])[1] || 'klaar').replace(/\\\\n/g, '\\n');
const W = ${JSON.stringify(W)};
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const tf = path.join(proj, sid + '.jsonl');
const regel = () => fs.appendFileSync(tf, JSON.stringify({ type: 'user', message: { role: 'user', content: 'opdracht' } }) + '\\n');
let poging = 0; const tel = path.join(W, 'teller-' + sleutel);
try { poging = parseInt(fs.readFileSync(tel, 'utf8'), 10) || 0; } catch (e) {}
fs.writeFileSync(tel, String(poging + 1));
const klaar = (t, fout) => { process.stdout.write(JSON.stringify({ type: 'result', is_error: !!fout, result: t, session_id: sid })); process.exit(fout ? 1 : 0); };
if (modus === 'HANG1' && poging === 0) setInterval(() => {}, 1e9);
else setTimeout(() => {
  regel();
  if (modus === 'BESTAND') fs.writeFileSync(path.join(process.env.OUTDIR, 'stand.md'), 'stand');
  setTimeout(() => klaar(uit, modus === 'FOUT'), 300);
}, 300);
`, { mode: 0o755 });

const rapporten = []; let runPoort = 0;
const hook = http.createServer((req, res) => { let b = ''; req.on('data', (c) => b += c); req.on('end', () => {
  if (req.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0) return res.end(JSON.stringify([{ actieve_kant: 'olares', sinds: null }]));
  if (req.url.indexOf('/rest/v1/') === 0) return res.end('[]');
  let p = null; try { p = JSON.parse(b); rapporten.push(p); } catch (e) {}
  const n = p ? rapporten.filter((x) => x.job_id === p.job_id).length : 0, kapot = p && /kapot(\d+)/.exec(String(p.label));
  if (p && /toch-binnen/.test(p.label) && n === 1) { fs.appendFileSync(path.join(W, 's', 'app-log', 'machinekamer.jsonl'), JSON.stringify({ t: new Date().toISOString(), job_id: 'a'.repeat(16), soort: 'socev', agent_job: p.job_id, antwoord: '🤖 Agentrapport — ' + p.label.replace(/^machinekamer:/, '') + '\n\n' + p.output }) + '\n'); res.writeHead(500); return res.end(); }
  if (p && /weegt-al/.test(p.label) && n === 1) { const q = http.request({ host: '127.0.0.1', port: runPoort, path: '/run', method: 'POST', headers: { 'content-type': 'application/json' } }, () => { res.writeHead(500); res.end(); }); return q.end(JSON.stringify({ secret: 'proef', chat_id: 'proef-weeg', agent_job: p.job_id, prompt: '[AGENTRAPPORT] x\n\n--- RAPPORT VAN DE AGENT ---\n' + p.output })); }
  if (kapot && n <= Number(kapot[1])) { res.writeHead(500); return res.end(); }
  res.end('ok'); }); });

function maakServer(bron, naam, poort) {
  const d = path.join(W, naam);
  ['home', 'vault', 'repo', 'io', 'jobout'].forEach((m) => fs.mkdirSync(path.join(d, m), { recursive: true }));
  let s = fs.readFileSync(bron, 'utf8');
  const vervang = [['const INACT_MS = 20 * 60 * 1000;', 'const INACT_MS = 4000;'], ['const WATCH_INTERVAL_MS = 30 * 1000;', 'const WATCH_INTERVAL_MS = 500;'],
   ['const KILL_GRACE_MS = 10 * 1000;', 'const KILL_GRACE_MS = 1000;'], ['const AGENT_START_SPREIDING_MS = 20 * 1000;', 'const AGENT_START_SPREIDING_MS = 300;'],
   ['const VROEG_LEVEN_MS = 3 * 60 * 1000;', 'const VROEG_LEVEN_MS = 3000;'], ['const EIND_POLL_MS = 15 * 1000;', 'const EIND_POLL_MS = 300;'],
   ['const EIND_BEZINK_MS = 5 * 1000;', 'const EIND_BEZINK_MS = 200;'],
   ['const RAPPORT_PAUZES_MS = [30 * 1000, 60 * 1000, 10 * 60 * 1000, 60 * 60 * 1000];', 'const RAPPORT_PAUZES_MS = [300, 300, 1500, 1500];'],
   ['if (d[0] >= 7 && d[0] < 23) return 0;', 'return 0;'], ['const WEES_POLL_MS = 30 * 1000;', 'const WEES_POLL_MS = 1000;']];
  vervang.forEach(([x, y]) => { s = s.split(x).join(y); });
  fs.writeFileSync(path.join(d, 'server.js'), s);
  // wv4744 (C1g-3): de kerndelen (server-delen/) gaan mee, met dezelfde vervangingen (een deel laadt verplicht; zonder start de pod niet)
  if (fs.existsSync('server-delen')) {
    fs.mkdirSync(path.join(d, 'server-delen'), { recursive: true });
    for (const f of fs.readdirSync('server-delen').filter((x) => /\.js$/.test(x))) {
      let t = fs.readFileSync(path.join('server-delen', f), 'utf8');
      vervang.forEach(([x, y]) => { t = t.split(x).join(y); });
      fs.writeFileSync(path.join(d, 'server-delen', f), t);
    }
  }
  const env = Object.assign({}, process.env, {
    HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'), APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
    JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
    RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'),
    UITROL_MARKER: path.join(d, 'uitrol-wacht'), ROL_BESTAND: path.join(d, 'rol'), AGY_MCP_TMP: path.join(d, 'agy-mcp.json'), TUNNEL_UIT_POD: '1',
    SUPABASE_URL: 'http://127.0.0.1:' + hook.address().port, SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares',
    OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', MAX_AGENTS: '12',
    PORT: String(poort), AGENT_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/', AGENT_WEBHOOK_SECRET: 'proef',
    PATH: path.join(W, 'bin') + ':' + process.env.PATH
  });
  delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.SOCEV_AGENT_RUN;
  const p = spawn(process.execPath, [path.join(d, 'server.js')], { env, detached: true, stdio: ['ignore', fs.openSync(path.join(d, 'stdout.log'), 'a'), fs.openSync(path.join(d, 'stdout.log'), 'a')] });
  return { p, d, poort };
}
function req(srv, methode, pad, body) {
  return new Promise((ok, nok) => {
    const r = http.request({ host: '127.0.0.1', port: srv.poort, path: pad, method: methode, headers: { 'content-type': 'application/json' } }, (res) => {
      let b = ''; res.on('data', (c) => b += c); res.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ok({ raw: b, status: res.statusCode }); } });
    });
    r.on('error', nok); if (body) r.write(JSON.stringify(body)); r.end();
  });
}
const get = (s, p) => req(s, 'GET', p);
async function wachtOp(srv) { for (let i = 0; i < 50; i++) { try { await get(srv, '/health'); return; } catch (e) { await slaap(200); } } throw new Error('server start niet'); }
const agent = (s, label, prompt) => req(s, 'POST', '/agent', { secret: 'proef', label, prompt, chat_id: '40687', workspace: 'vault', runtime: 'claude' });
async function klaarIn(srv, id, maxMs) {
  const t = Date.now();
  while (Date.now() - t < maxMs) {
    const l = await get(srv, '/agents'); const a = (l.agents || []).find((x) => x.job_id === id);
    if (a && a.status !== 'running' && a.status !== 'pending' && a.rapport && a.rapport !== '-' && a.rapport.indexOf('herkansing') !== 0) return a;
    await slaap(250);
  }
  return null;
}
function rapportMd(srv, id) {
  const b = path.join(srv.d, 'app-bestanden');
  try { return fs.readdirSync(b).some((dag) => fs.existsSync(path.join(b, dag, id, 'rapport.md'))); } catch (e) { return false; }
}
const stop = (srv) => { try { process.kill(-srv.p.pid, 'SIGKILL'); } catch (e) {} };

(async function () {
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  let srv = null;
  try {
    srv = maakServer(BRON, 's', vrijePoort()); await wachtOp(srv);
    const gevallen = [
      ['S1', 'machinekamer:wv1 fto-ronde', 'UIT:[NIETS] SLEUTEL:s1', true],
      ['S2', 'machinekamer: fto-ronde2', 'UIT:[  NIETS.\\n] SLEUTEL:s2', true],
      ['S3', 'machinekamer:wv3 fto-ronde3', 'UIT:[Stand gewijzigd: 1 nieuw stuk] SLEUTEL:s3', false],
      ['S4', 'socev:uitzoeken', 'UIT:[NIETS] SLEUTEL:s4', false],
      ['S4b', 'zonder prefix', 'UIT:[NIETS] SLEUTEL:s4b', false],
      ['S5', 'machinekamer:met bestand', 'MODUS:BESTAND UIT:[NIETS] SLEUTEL:s5', false],
      ['S6', 'machinekamer:mislukt', 'MODUS:FOUT UIT:[NIETS] SLEUTEL:s6', false],
      ['S7', 'machinekamer:herstart', 'MODUS:HANG1 UIT:[NIETS] SLEUTEL:s7', false],
      ['S8', 'david:op verzoek', 'UIT:[NIETS] SLEUTEL:s8', false]
    ];
    const jobs = [];
    for (const [k, label, prompt, stil] of gevallen) { const r = await agent(srv, label, prompt); if (!r.job_id) toets(k + ' gestart', false, JSON.stringify(r).slice(0, 120)); jobs.push({ k, label, stil, id: r.job_id }); }
    for (const j of jobs) {
      const a = await klaarIn(srv, j.id, 40000);
      await slaap(600);
      const hooks = rapporten.filter((x) => x.job_id === j.id);
      if (j.stil) {
        toets(j.k + ' ' + j.label + ': geen webhook', a && hooks.length === 0, 'hooks=' + hooks.length + ' rapport=' + (a && a.rapport));
        toets(j.k + ' register rapport stil, ok', a && a.rapport === 'stil' && a.ok === true, a && JSON.stringify({ r: a.rapport, ok: a.ok }));
        toets(j.k + ' geen rapport.md in app-bestanden', a && !rapportMd(srv, j.id));
      } else {
        toets(j.k + ' ' + j.label + ': webhook komt', a && hooks.length === 1, 'hooks=' + hooks.length + ' rapport=' + (a && a.rapport));
        if (j.k === 'S3' || j.k === 'S7') toets(j.k + ' rapport.md in app-bestanden', rapportMd(srv, j.id));
        if (j.k === 'S7') toets('S7 herstartregel staat in het rapport', hooks[0] && /\[Pod: de eerste start kwam niet op gang/.test(hooks[0].output), hooks[0] && hooks[0].output.slice(0, 80));
      }
    }
    const log = fs.readFileSync(path.join(srv.d, 'api.log'), 'utf8');
    const stilRegels = log.split('\n').filter((r) => /"soort":"agent-stil"/.test(r));
    toets('log: precies twee agent-stil-regels (S1, S2)', stilRegels.length === 2, stilRegels.length + '');
    // ── R: wv5301 ──
    const applog = (k) => { try { return fs.readFileSync(path.join(srv.d, 'app-log', k + '.jsonl'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)); } catch (e) { return []; } };
    const vanJob = (id) => applog('machinekamer').concat(applog('hoofd')).filter((x) => x.agent_job === id);
    const wachtMap = path.join(srv.d, 'home', 'agent-rapport-wacht'), aantal = (id) => rapporten.filter((x) => x.job_id === id).length;
    fs.mkdirSync(path.join(srv.d, 'app-log'), { recursive: true });
    const r1 = (await agent(srv, 'machinekamer:kapot99 blijft stuk', 'MODUS:BESTAND UIT:[Rapport een] SLEUTEL:r1')).job_id;
    const r1b = (await agent(srv, 'socev: kapot99 voor David', 'UIT:[Rapport voor David] SLEUTEL:r1b')).job_id;
    const r2 = (await agent(srv, 'machinekamer:kapot3 later goed', 'UIT:[Rapport twee] SLEUTEL:r2')).job_id;
    const r4 = (await agent(srv, 'machinekamer:toch-binnen', 'UIT:[Rapport vier] SLEUTEL:r4')).job_id;
    runPoort = srv.poort;
    const r6 = (await agent(srv, 'socev: weegt-al', 'UIT:[Rapport zes] SLEUTEL:r6')).job_id;
    const zag = []; const kijk = setInterval(() => { try { fs.readdirSync(wachtMap).forEach((f) => { if (zag.indexOf(f) < 0) { zag.push(f); const t = fs.readFileSync(path.join(wachtMap, f), 'utf8'); if (/"secret"/.test(t)) zag.push('SECRET'); } }); } catch (e) {} }, 50);
    const a1 = await klaarIn(srv, r1, 40000), a1b = await klaarIn(srv, r1b, 40000), a2 = await klaarIn(srv, r2, 40000), a4 = await klaarIn(srv, r4, 40000), a6 = await klaarIn(srv, r6, 40000);
    clearInterval(kijk);
    toets('R1 webhook blijft stuk: vijf pogingen, dan zelf in de app (één regel, zelfde vorm als n8n)', a1 && a1.rapport === 'verzonden' && aantal(r1) === 5 && vanJob(r1).length === 1 && vanJob(r1)[0].antwoord === '🤖 Agentrapport — kapot99 blijft stuk\n\nRapport een' && vanJob(r1)[0].bron === 'agentrapport', JSON.stringify([a1, aantal(r1), vanJob(r1)]));
    const mR1 = vanJob(r1)[0] ? fs.readdirSync(path.join(srv.d, 'app-bestanden')).map((d) => { try { return JSON.parse(fs.readFileSync(path.join(srv.d, 'app-bestanden', d, vanJob(r1)[0].job_id, 'meta.json'), 'utf8')); } catch (e) { return null; } }).filter(Boolean)[0] : null;
    toets('R1 het bestand hangt aan het bericht', mR1 && mR1.bestanden.length === 1 && mR1.bestanden[0].naam === 'stand.md', JSON.stringify(mR1));
    toets('R1b route socev: het rapport staat in het hoofdgesprek', a1b && vanJob(r1b).length === 1 && applog('hoofd').some((x) => x.agent_job === r1b && x.bron === 'agentrapport-david' && /Rapport voor David/.test(x.antwoord)), JSON.stringify(vanJob(r1b)));
    toets('R2 vierde poging lukt: verzonden, geen eigen bericht', a2 && a2.rapport === 'verzonden' && aantal(r2) === 4 && vanJob(r2).length === 0, JSON.stringify([a2, aantal(r2)]));
    toets('R4 kwam ondanks de 500 toch aan: geen tweede poging, één bericht', a4 && a4.rapport === 'verzonden' && aantal(r4) === 1 && vanJob(r4).length === 1, JSON.stringify([a4, aantal(r4), vanJob(r4).length]));
    toets('R6 Socev weegt het al (via /run) terwijl de webhook 500 gaf: geen tweede keer', a6 && a6.rapport === 'verzonden' && aantal(r6) === 1 && vanJob(r6).length === 0, JSON.stringify([a6, aantal(r6), vanJob(r6)]));
    toets('R wachtbestanden zonder het geheim, na afloop leeg', zag.length >= 3 && zag.indexOf('SECRET') < 0 && fs.readdirSync(wachtMap).length === 0, JSON.stringify([zag, fs.existsSync(wachtMap) && fs.readdirSync(wachtMap)]));
    const laat = await req(srv, 'POST', '/bericht', { secret: 'proef', kanaal: 'machinekamer', bron: 'agentrapport', klasse: 'normaal', tekst: '🤖 Agentrapport — kapot99 blijft stuk\n\nRapport een', agent_job: r1, sleutel: '12345:agentrapport' });
    toets('R5 n8n brengt hetzelfde rapport alsnog: dubbel, nog steeds één regel', laat.ok === true && laat.dubbel === true && vanJob(r1).length === 1, JSON.stringify(laat));
    const r3 = (await agent(srv, 'machinekamer:kapot3 herstart', 'UIT:[Rapport drie] SLEUTEL:r3')).job_id;
    for (let i = 0; i < 200 && aantal(r3) < 3; i++) await slaap(50);
    await slaap(150); stop(srv); await slaap(300);
    toets('R3 rapport staat op schijf tijdens de pogingen', fs.existsSync(path.join(wachtMap, r3 + '.json')), fs.existsSync(wachtMap) && fs.readdirSync(wachtMap).join());
    srv = maakServer(BRON, 's', vrijePoort()); await wachtOp(srv);
    const a3 = await klaarIn(srv, r3, 40000);
    toets('R3 na de herstart gaat het gewoon verder: verzonden, vier pogingen', a3 && a3.rapport === 'verzonden' && aantal(r3) === 4 && fs.readdirSync(wachtMap).length === 0, JSON.stringify([a3, aantal(r3)]));
  } catch (e) { console.log('ROOD  uitzondering: ' + (e && e.stack || e)); fout++; }
  // W: wees-aflevering (statisch; de wees-toets zelf is test/wees-agent.sh)
  const s = process.env.AGENT_STIL_BRON ? fs.readFileSync(BRON, 'utf8') : require(path.join(process.cwd(), 'test', 'server-bron.js')).plat();   // wv4744: delen teruggevouwen
  const wb = s.indexOf('function weesAfleveren('), we = s.indexOf('\nfunction ', wb + 10);
  const wees = wb > 0 ? s.slice(wb, we) : '';
  toets('W wees-aflevering: agentStil vóór sendReport (wv3821: of een zoektocht van Zoek het uit)', /const stil = (?:[A-Za-z]+ \|\| )*agentStil\(a\.label, r, files\);\s*\n\s*if \(stil\) agentStilAf\(a, id\); else sendReport\(a, r\);/.test(wees));
  toets('W wees-aflevering: geen rapport.md bij stil', /appBewaarAgent\(id, a, outdir, stil \? null : r\.output/.test(wees));
  if (srv) stop(srv);
  hook.close();
  console.log(fout ? ('ROOD: ' + fout + ' toets(en) mislukt — werkmap ' + W) : 'ALLES GROEN');
  if (!fout && process.env.BEWAAR !== '1') fs.rmSync(W, { recursive: true, force: true });
  process.exit(fout ? 1 : 0);
})();
JS
