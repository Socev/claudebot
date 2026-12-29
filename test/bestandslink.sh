#!/usr/bin/env bash
# wv5358 (David 29-12-2026: "Nooit een GitHub-link, want dat kan ik hier helemaal niet open op mijn mobiel"): een link naar een release-bestand in
# een eigen repo wordt het bestand in de app. Deel 1: bestandslink.js en vj-knoplink.js. Deel 2: de ECHTE server.js met een nep-claude: een agent die
# het bestand meelevert (a), een die het vergeet en het na de fout van de pod alsnog neerzet (b), een die het nooit doet (c), en POST /bericht (d);
# het bestand zelf komt met het APK-type uit de app-route (e, functie). Raakt de pod niet.
# Kruisproef: met de code van main zakken a, b, c, d en e. Gebruik: bash test/bestandslink.sh [map met server.js en server-delen]
set -u
cd "$(dirname "$0")/.." || exit 1
BRON="${1:-$PWD}" node - <<'JS'
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto');
const { spawn } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv5358-'));
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra !== undefined && !ok ? '  [' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700) + ']' : '')); if (!ok) fout++; };
const wachtOp = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
const G = 'https://github.com/Socev/Proef/releases/download/v1.2/', APP = 'https://app.socev.dev/?app=bestanden&bestand=';

function deel1() {
  const B = require(path.resolve('bestandslink.js')), J = 'a'.repeat(16), b = [{ n: 1, naam: 'lees.md' }, { n: 2, naam: 'Proef-1.2.apk' }, { n: 3, naam: 'Mijn app 2.apk' }];
  const v = t => B.vervang(t, J, b), L = '[Proef-1.2.apk](' + APP + J + '/2)';
  toets('1a kaal, met leesteken erachter', v('Tik op ' + G + 'Proef-1.2.apk, of niet.').tekst === 'Tik op ' + L + ', of niet.' && v(G + 'Proef-1.2.apk.').tekst === L + '.', v(G + 'Proef-1.2.apk.'));
  toets('1b markdownlink houdt zijn tekst, haken, code, vet en latest', v('[Download 1.2](' + G + 'Proef-1.2.apk)').tekst === '[Download 1.2](' + APP + J + '/2)' && v('<' + G + 'Proef-1.2.apk>').tekst === L && v('`' + G + 'Proef-1.2.apk`').tekst === L
    && v('**' + G + 'Proef-1.2.apk**').tekst === '**' + L + '**' && v('https://github.com/socev/Proef/releases/latest/download/Proef-1.2.apk?x=1').tekst === L);
  toets('1c GitHub schrijft een spatie als punt', v(G + 'Mijn.app.2.apk').tekst === '[Mijn app 2.apk](' + APP + J + '/3)', v(G + 'Mijn.app.2.apk'));
  toets('1c2 een naam die alleen lijkt is een ander bestand', v(G + 'proef-1.2.apk').ontbreekt.length === 1 && v(G + 'Proef_1.2.apk').ontbreekt.length === 1);
  const o = v('A ' + G + 'Weg.apk en [hier](' + G + 'Weg.apk)');
  toets('1d ontbreekt: geen dode link, naam één keer terug', o.tekst === 'A Weg.apk (bestand niet meegeleverd) en hier (bestand niet meegeleverd)' && JSON.stringify(o.ontbreekt) === '["Weg.apk"]', o);
  const dubbel = B.vervang(G + 'x.apk', J, [{ n: 1, naam: 'x.apk' }, { n: 2, naam: 'x.apk' }]);
  toets('1e twee bestanden met die naam: niet gokken', dubbel.ontbreekt.length === 1, dubbel);
  const ander = 'https://github.com/Socev/Proef/releases/tag/v1.2 https://github.com/ander/x/releases/download/v1/a.apk https://github.com/Socev/Proef/pull/3 ' + APP + J + '/2';
  toets('1f andere links en een tweede keer: niets verandert', v(ander).tekst === ander && v(L).tekst === L && v('').tekst === '' && v(undefined).tekst === undefined);
  const K = require(path.resolve('vj-knoplink.js')).maak({ merkPad: path.join(W, 'm.json'), linkDir: path.join(W, 'l'), sleutel: crypto.randomBytes(32) });
  const kaart = { id: 1, sleutel: 'wv1', status: 'open' }, r = K.zet(kaart, 'Installeer', G + 'Proef-1.2.apk');
  toets('1g kaartknop: release-link geweigerd, bestand in de app mag', r.ok === false && /OUTDIR/.test(r.fout) && K.zet(kaart, 'Installeer', APP + J + '/2').ok === true, r);
}

async function deel2() {
  const src = require(path.resolve('test/server-bron.js')).plat(process.env.BRON);
  toets('e  een APK krijgt het type waarmee Android hem installeert', /apk: 'application\/vnd\.android\.package-archive'/.test(/^const APP_MIME = [\s\S]*?\};/m.exec(src)[0]));
  const d = path.join(W, 'pod');
  ['home', 'vault', 'repo', 'io', 'jobout', 'bin'].forEach(m => fs.mkdirSync(path.join(d, m), { recursive: true }));
  fs.writeFileSync(path.join(d, 'bin', 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), prompt = a[a.length - 1];
const her = a.includes('--resume'), sid = her ? a[a.indexOf('--resume') + 1] : a[a.indexOf('--session-id') + 1];
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const merkPad = path.join(proj, 'merk-' + sid), merk = her ? fs.readFileSync(merkPad, 'utf8') : (/MERK:(\\w+)/.exec(prompt) || [])[1];
if (!her) fs.writeFileSync(merkPad, String(merk));
fs.appendFileSync(path.join(process.env.HOME, 'aanroepen'), merk + (her ? ' hervat ' + (/FOUT in je eindrapport/.test(prompt) && prompt.includes('Proef-1.2.apk') ? 'fout' : '?') : ' start') + '\\n');
if (merk === 'mee' || (merk === 'later' && her)) { fs.writeFileSync(path.join(process.env.OUTDIR, 'A-lees.md'), 'x'); fs.writeFileSync(path.join(process.env.OUTDIR, 'b.apk'.replace('b', 'Proef-1.2')), 'apk'); }
const tekst = 'Uitkomst: klaar.\\n\\nInstalleer: ${G}Proef-1.2.apk\\n\\nVoor David: Probeer het: Proef, ${G}Proef-1.2.apk';
fs.appendFileSync(path.join(proj, sid + '.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', isSidechain: false, message: { id: 'm1', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: tekst }] } }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: tekst, session_id: sid }));
setTimeout(() => process.exit(0), 50);
`, { mode: 0o755 });
  const rapporten = {};
  const hook = http.createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { if (q.url === '/rapport') { try { const j = JSON.parse(b); rapporten[j.job_id] = j; } catch (e) {} }
    s.end(q.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0 ? JSON.stringify([{ actieve_kant: 'olares', sinds: null }]) : '[]'); }); });
  await new Promise(ok => hook.listen(0, '127.0.0.1', ok));
  fs.writeFileSync(path.join(d, 'server.js'), src);
  if (fs.existsSync(path.join(process.env.BRON, 'bestandslink.js'))) fs.copyFileSync(path.join(process.env.BRON, 'bestandslink.js'), path.join(d, 'bestandslink.js'));
  const poort = vrijePoort(), basis = 'http://127.0.0.1:' + hook.address().port, env = Object.assign({}, process.env, { HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'),
    APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'), APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'), JOBOUT_DIR: path.join(d, 'jobout'),
    API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'), RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'), ROL_BESTAND: path.join(d, 'rol'),
    UITROL_MARKER: path.join(d, 'uitrol-wacht'), OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', PORT: String(poort), AGENT_WEBHOOK_URL: basis + '/rapport', AGENT_WEBHOOK_SECRET: 'proef',
    SUPABASE_URL: basis, SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares', SOCEV_LOPER_STAND: path.join(d, 'socev-loper.json'), PATH: path.join(d, 'bin') + ':' + process.env.PATH });
  delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.SOCEV_AGENT_RUN; delete env.SOCEV_LOPER;
  const log = fs.openSync(path.join(W, 'server.out'), 'a');
  const srv = spawn(process.execPath, [path.join(d, 'server.js')], { cwd: d, env: env, stdio: ['ignore', log, log] });
  try {
    const vraag = (methode, pad, body) => new Promise((ok, nok) => { const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: methode, headers: { 'content-type': 'application/json' } },
      res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ok({ raw: b, status: res.statusCode }); } }); }); r.on('error', nok); r.end(body ? JSON.stringify(body) : undefined); });
    if (!await wachtOp(async () => { try { return (await vraag('GET', '/health')).rol === 'primair'; } catch (e) { return false; } }, 30000)) throw new Error('server kwam niet op: ' + fs.readFileSync(path.join(W, 'server.out'), 'utf8').slice(-600));
    const agent = async merk => {
      const a = await vraag('POST', '/agent', { secret: 'proef', label: 'machinekamer:proef ' + merk, prompt: 'MERK:' + merk, workspace: 'vault', chat_id: 'telegram-debug' });
      await wachtOp(() => rapporten[a.job_id], 60000);
      const map = path.join(d, 'app-bestanden', new Date().toISOString().slice(0, 10), String(a.job_id));
      await wachtOp(() => fs.existsSync(path.join(map, 'meta.json')), 5000);
      let meta = {}, md = ''; try { meta = JSON.parse(fs.readFileSync(path.join(map, 'meta.json'), 'utf8')); md = fs.readFileSync(path.join(map, 'rapport.md'), 'utf8'); } catch (e) {}
      const n = ((meta.bestanden || []).find(x => x.naam === 'Proef-1.2.apk') || {}).n;
      return { a: a, job: a.job_id, uit: (rapporten[a.job_id] || {}).output || '', md: md, n: n, roep: fs.readFileSync(path.join(d, 'home', 'aanroepen'), 'utf8').split('\n').filter(x => x.indexOf(merk + ' ') === 0) };
    };
    const goed = x => x.n > 0 && !/github\.com/.test(x.uit + x.md) && x.uit.split('[Proef-1.2.apk](' + APP + x.job + '/' + x.n + ')').length === 3 && x.md === x.uit;
    const A = await agent('mee');
    toets('a  bestand mee: rapport en bewaarde tekst wijzen naar het juiste nummer, geen extra ronde', goed(A) && A.n === 2 && A.roep.length === 1, A);
    const B = await agent('later');
    toets('b  bestand vergeten: de klus krijgt de fout terug, zet het neer, en de link klopt', goed(B) && JSON.stringify(B.roep) === '["later start","later hervat fout"]', B);
    const C = await agent('nooit');
    toets('c  bestand komt nooit: één keer gevraagd, rapport komt aan zonder dode link', !/github\.com/.test(C.uit + C.md) && /Installeer: Proef-1\.2\.apk \(bestand niet meegeleverd\)/.test(C.uit) && C.roep.length === 2, C);
    const lees = () => fs.readdirSync(path.join(d, 'app-log'), { recursive: true }).map(f => { try { return fs.readFileSync(path.join(d, 'app-log', String(f)), 'utf8'); } catch (e) { return ''; } }).join('');
    const r1 = await vraag('POST', '/bericht', { secret: 'proef', kanaal: 'machinekamer', bron: 'agentrapport', tekst: 'Proef D1 ' + G + 'Proef-1.2.apk', agent_job: A.job });
    const r2 = await vraag('POST', '/bericht', { secret: 'proef', kanaal: 'machinekamer', bron: 'script', tekst: 'Proef D2 ' + G + 'Proef-1.2.apk' });
    const t = lees();
    toets('d  /bericht: met klus het bestand, zonder klus geen dode link, niets geweigerd', r1.ok && r2.ok && t.includes('Proef D1 [Proef-1.2.apk](' + APP + A.job + '/2)') && t.includes('Proef D2 Proef-1.2.apk (bestand niet meegeleverd)') && !/github\.com/.test(t), [r1, r2, t.slice(-600)]);
  } finally { srv.kill('SIGKILL'); hook.close(); hook.closeAllConnections && hook.closeAllConnections(); }
}
(async () => {
  try { deel1(); await deel2(); } catch (e) { toets('de proef liep door', false, e.stack); }
  try { fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  console.log(fout ? fout + ' ROOD' : 'ALLES GROEN'); process.exit(fout ? 1 : 0);
})();
JS
