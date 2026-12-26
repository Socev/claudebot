#!/usr/bin/env bash
# wv5228 (David 26-12-2026: "waar is die zip? In werkbestanden staat simpelweg dat hij het niet bewaard heeft"): een bestand van 39 MB viel stil
# weg op 20 MB. Bewaren tot 200 MB, ophalen in stukken, en wat niet bewaard wordt staat in hetzelfde antwoord.
# Deel 1 laadt de echte functies uit server.js (plat) in een vm; deel 2 start de ECHTE server.js met een nep-claude. Raakt de pod niet.
#   a  39 MB bewaard; GET zonder stuk geeft {delen, grootte} zonder inhoud; de stukken aan elkaar = zelfde sha; het stuk blijft klein
#   b  verkeerd aantal stukken of stuk buiten bereik: 409; klein bestand: ongewijzigd met inhoud; precies 20 MB nog in één antwoord
#   c  201 MB, 26e bestand en boven 250 MB samen: niet bewaard, met naam en reden in meta.json en in de lijst; opslag vol idem
#   d  appBewaarNoot: chat (alleen wat weg is), agent (ook "te groot voor een knop"), niets te melden = lege tekst
#   e  POST /bericht/bestand (base64 in één verzoek) blijft 20 MB
#   f  de prompt noemt dezelfde getallen als de code
#   g  echte server: app-beurt met 39 MB en 201 MB: knopnaam in files zonder inhoud, regel onder het antwoord; sessie buiten een app-beurt: antwoord letterlijk gelijk
# Kruisproef: met de code van main zakken a, c, d, f en g.
# Gebruik: bash test/werkbestanden-groot.sh [map met server.js en server-delen]
set -u
cd "$(dirname "$0")/.." || exit 1
BRON="${1:-$PWD}" node - <<'JS'
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), vm = require('vm'), crypto = require('crypto');
const { spawn } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv5228-'));
const MB = 1048576;
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra !== undefined && !ok ? '  [' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500) + ']' : '')); if (!ok) fout++; };
const slaap = ms => new Promise(r => setTimeout(r, ms));
const wachtOp = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await slaap(100); } return false; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const src = require(path.resolve('test/server-bron.js')).plat(process.env.BRON);
function fn(naam) { const m = new RegExp('^(async )?function ' + naam + '\\(', 'm').exec(src); if (!m) return ''; return src.slice(m.index, src.indexOf('\n}\n', m.index) + 3); }
function cst(naam) { const m = new RegExp('^(const|let) ' + naam + ' = [^\\n]*\\n', 'm').exec(src); return m ? m[0] : ''; }
const ijl = (p, mb) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.closeSync(fs.openSync(p, 'w')); fs.truncateSync(p, mb * MB); };   // ijl bestand: neemt geen schijf

async function deel1() {
  const DIR = path.join(W, 'bew');
  const code = ['const APP_BESTANDEN_DIR = ' + JSON.stringify(DIR) + ';'].concat(
    ['APP_BESTANDEN_MS', 'APP_BESTANDEN_JOB_MAX', 'APP_BESTANDEN_JOB_BYTES', 'APP_BESTANDEN_TOTAAL_BYTES', 'APP_BESTAND_MAX', 'APP_BESTAND_GROOT_MAX', 'APP_BESTAND_DEEL', 'APP_RAPPORT_MAX', 'APP_BESTAND_PER_UUR',
      'APP_JOB_RE', 'APP_DAG_RE', 'APP_VERSIE_BESTAND', 'APP_DUBBEL_MS', 'APP_DUBBEL_VOOR_MS', 'appShaCache', 'appShaBezig'].map(cst),
    [/^const APP_MIME = [\s\S]*?\};/m.exec(src)[0]],
    ['appRoute', 'appLabelGewoon', 'appVeiligeNaam', 'appBewaarKandidaten', 'appBewaarPlan', 'appUitmapEcht', 'appBewaarNoot', 'appBewaar', 'appInvoerBytes', 'appBestandenOpruim', 'appBestandenIndex', 'appLeesEcht', 'appBewaardVan',
      'appBestandPad', 'appBestandShasVul', 'appBestandSha', 'appBestandBron', 'appBestandenZichtbaar', 'appBestanden', 'appBestand', 'berichtBestand', 'appZelfdeBijAgent'].map(fn),
    ['this.__h = { appBewaar, appBestand, appBestanden, berichtBestand, noot: typeof appBewaarNoot === "function" ? appBewaarNoot : null, appBestandenOpruim };']).join('\n');
  const logs = [];
  const st = { bestandenTotaal: 0, bestandenGemeten: false, bestandenIndex: null };
  const appStuur = (res, status, j) => { res.status = status; res.j = j; };
  const ctx = vm.createContext({ fs, path, crypto, Buffer, Date, Math, JSON, Number, String, Array, Object, Set, Map, Error, RegExp, Promise, console, setTimeout, S: { bandjes: null }, SERVER_ECHT: false, APP_BEURT_LABEL_MAX: 80,
    appStaat: st, logError: (w, e) => logs.push(w + ': ' + (e && e.message)), appLeesJson: (p, t) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return t; } },
    appVersieLees: () => ({ regels: [], fout: null }), appVersieOplos: () => [], appTeller: () => true, appWerkvoorraad: async () => ({ items: [] }), appStuur,
    appWeiger: (res, status, f) => appStuur(res, status, { ok: false, fout: f }), berichtIndex: () => ({ bbbbbbbbbbbbbbbb: { t: new Date().toISOString(), kanaal: 'hoofd', bron: 'x' } }),
    berichtStuur: appStuur, berichtNaElkaar: (id, f) => f(), appSha: sha });
  try { vm.runInContext(code, ctx); } catch (e) { toets('0  de functies laden', false, e.message); return; }
  const H = ctx.__h, vraag = async p => { const res = { _app: {} }; await H.appBestand({}, res, p); return res; };
  const J = c => c.repeat(16);
  const uit = j => path.join(W, 'io', j, 'out');

  const inhoud = crypto.randomBytes(39 * MB);
  fs.mkdirSync(uit(J('a')), { recursive: true }); fs.writeFileSync(path.join(uit(J('a')), 'Pakket.zip'), inhoud); fs.writeFileSync(path.join(uit(J('a')), 'klein.txt'), 'hallo'); fs.writeFileSync(path.join(uit(J('a')), 'rand.bin'), inhoud.subarray(0, 20 * MB));
  const m = H.appBewaar(J('a'), uit(J('a')), { soort: 'beurt', kanaal: 'hoofd' });
  const nr = n => (m.bestanden.find(b => b.naam === n) || {}).n;
  toets('a1 39 MB bewaard, niets overgeslagen', !!nr('Pakket.zip') && m.overgeslagen === 0 && !m.weg, m);
  const k0 = await vraag(J('a') + '/' + nr('Pakket.zip'));
  toets('a2 zonder stuk: delen en grootte, geen inhoud', k0.status === 200 && k0.j.delen === 7 && k0.j.grootte === 39 * MB && k0.j.inhoud === undefined && k0.j.type === 'application/zip' && k0.j.naam === 'Pakket.zip', k0.j && Object.assign({}, k0.j, { inhoud: undefined }));
  const st0 = []; let max = 0;
  for (let i = 1; i <= (k0.j.delen || 0); i++) { const r = await vraag(J('a') + '/' + nr('Pakket.zip') + '/' + i + '/' + k0.j.delen); max = Math.max(max, (r.j.inhoud || '').length); st0.push(Buffer.from(r.j.inhoud || '', 'base64')); }
  toets('a3 stukken aan elkaar = zelfde inhoud, elk stuk hooguit 8 MiB als tekst', sha(Buffer.concat(st0)) === sha(inhoud) && max <= 8 * MB, max);
  const s1 = await vraag(J('a') + '/' + nr('Pakket.zip') + '/1/6'), s2 = await vraag(J('a') + '/' + nr('Pakket.zip') + '/8/7'), s3 = await vraag(J('a') + '/' + nr('Pakket.zip') + '/0/7');
  toets('b1 verkeerd aantal of stuk buiten bereik geweigerd', s1.status === 409 && s2.status === 409 && s3.status === 404, [s1.status, s2.status, s3.status]);
  const kl = await vraag(J('a') + '/' + nr('klein.txt')), ra = await vraag(J('a') + '/' + nr('rand.bin'));
  toets('b2 klein bestand zoals voorheen; precies 20 MB in één antwoord', kl.j.inhoud === Buffer.from('hallo').toString('base64') && kl.j.delen === undefined && kl.j.grootte === 5 && ra.j.delen === undefined && sha(Buffer.from(ra.j.inhoud || '', 'base64')) === sha(inhoud.subarray(0, 20 * MB)), kl.j);

  ijl(path.join(uit(J('c')), 'a reus.zip'), 201); ijl(path.join(uit(J('c')), 'b.bin'), 199); ijl(path.join(uit(J('c')), 'c.bin'), 60); fs.writeFileSync(path.join(uit(J('c')), 'd.txt'), 'x');
  const noot = H.noot ? H.noot(uit(J('c')), false) : {}, nootA = H.noot ? H.noot(uit(J('c')), true) : {};
  const mc = H.appBewaar(J('c'), uit(J('c')), { soort: 'beurt', kanaal: 'hoofd' });
  toets('c1 201 MB en boven 250 MB samen weg, met naam en reden; de rest bewaard', JSON.stringify(mc.bestanden.map(b => b.naam)) === '["b.bin","d.txt"]' && mc.overgeslagen === 2 && JSON.stringify((mc.weg || []).map(x => [x.naam, x.reden])) === '[["a reus.zip","groter dan 200 MB"],["c.bin","samen meer dan 250 MB"]]', mc);
  for (let i = 10; i < 36; i++) { fs.mkdirSync(uit(J('d')), { recursive: true }); fs.writeFileSync(path.join(uit(J('d')), i + '.txt'), 'x' + i); }
  const nd = H.noot ? H.noot(uit(J('d')), false) : {};
  const md = H.appBewaar(J('d'), uit(J('d')), { soort: 'beurt', kanaal: 'hoofd' });
  toets('c2 26e bestand weg met reden', md.bestanden.length === 25 && md.weg && md.weg.length === 1 && md.weg[0].naam === '35.txt' && /25 bestanden/.test(md.weg[0].reden), md.weg);
  const lr = { _app: {} }; await H.appBestanden({}, lr);
  toets('c3 de lijst geeft naam en reden door', !!(lr.j.items.find(x => x.job_id === J('c')) || {}).weg && lr.j.items.find(x => x.job_id === J('c')).weg.length === 2 && !(lr.j.items.find(x => x.job_id === J('a')) || {}).weg, lr.j);
  st.bestandenTotaal = 6 * 1024 * MB; fs.mkdirSync(uit(J('e')), { recursive: true }); fs.writeFileSync(path.join(uit(J('e')), 'x.txt'), 'x');
  const ne = H.noot ? H.noot(uit(J('e')), false) : {}, me = H.appBewaar(J('e'), uit(J('e')), { soort: 'beurt', kanaal: 'hoofd' });
  st.bestandenTotaal = 0;
  toets('c4 opslag vol: niets bewaard, met reden', me.vol === true && me.bestanden.length === 0 && me.weg && me.weg[0].reden === 'de opslag is vol' && /de opslag is vol/.test(ne.tekst) && !/kleiner te maken/.test(ne.tekst), me);

  toets('d1 chat: alleen wat weg is, en de grote die wel bewaard is als knopnaam', noot.tekst === 'Let op: "a reus.zip" (201 MB) is niet bewaard, groter dan 200 MB.\nLet op: "c.bin" (60 MB) is niet bewaard, samen meer dan 250 MB.\nVraag me het kleiner te maken of op te delen.'
    && JSON.stringify((noot.groot || []).map(g => g.naam)) === '["b.bin"]', noot);
  toets('d2 agent: ook waar het grote bestand staat', /^"b\.bin" \(199 MB\) is te groot voor een knop onder dit bericht; het staat in Werkbestanden\./.test(nootA.tekst || ''), nootA.tekst);
  fs.mkdirSync(uit(J('f')), { recursive: true }); fs.writeFileSync(path.join(uit(J('f')), 'x.txt'), 'x');
  const leeg = H.noot ? H.noot(uit(J('f')), true) : {}, geen = H.noot ? H.noot(path.join(W, 'bestaat-niet', 'out'), true) : {};
  toets('d3 niets te melden = lege tekst; map weg = geen fout', leeg.tekst === '' && geen.tekst === '' && /"35\.txt"/.test(nd.tekst || ''), [leeg, geen, nd]);

  const rb = {}; await H.berichtBestand(rb, { id: 'bbbbbbbbbbbbbbbb', naam: 'x.bin', base64: Buffer.alloc(20 * MB + 1).toString('base64') });
  toets('e  bericht-bestand in één verzoek blijft 20 MB', rb.status === 413, rb.j);
  const g = n => Number(vm.runInContext(n, ctx)) / MB;
  let klopt = false; try { klopt = src.includes('hooguit ' + vm.runInContext('APP_BESTANDEN_JOB_MAX', ctx) + ' bestanden, ' + g('APP_BESTAND_GROOT_MAX') + ' MB per bestand en ' + g('APP_BESTANDEN_JOB_BYTES') + ' MB samen'); } catch (e) {}
  toets('f  de prompt noemt dezelfde getallen als de code', klopt);
  toets('0  geen fouten gelogd', logs.length === 0, logs);
}

async function deel2() {
  const d = path.join(W, 'pod');
  ['home', 'vault', 'repo', 'io', 'jobout', 'bin'].forEach(m => fs.mkdirSync(path.join(d, m), { recursive: true }));
  fs.writeFileSync(path.join(d, 'bin', 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), prompt = a[a.length - 1];
const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : a[a.indexOf('--resume') + 1];
if (/MERK:groot/.test(prompt)) [['pakket.zip', 39], ['reus.zip', 201]].forEach(x => { const p = path.join(process.env.OUTDIR, x[0]); fs.closeSync(fs.openSync(p, 'w')); fs.truncateSync(p, x[1] * 1048576); });
const tekst = /MERK:niets/.test(prompt) ? 'NIETS' : 'Je pakket staat klaar.';
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
fs.appendFileSync(path.join(proj, sid + '.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', isSidechain: false, message: { id: 'm1', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: tekst }] } }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: tekst, session_id: sid }));
setTimeout(() => process.exit(0), 50);
`, { mode: 0o755 });
  const hook = http.createServer((q, s) => { q.resume(); q.on('end', () => s.end(q.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0 ? JSON.stringify([{ actieve_kant: 'olares', sinds: null }]) : '[]')); });
  await new Promise(ok => hook.listen(0, '127.0.0.1', ok));
  // een app-beurt vraagt een gekoppeld apparaat; voor de proef telt chat telegram-debug met MERK:groot als app-beurt
  fs.writeFileSync(path.join(d, 'server.js'), src.replace(/if \(!lezen && j\.app && ((?:S\.)?APP_KANAAL_VAN_CHAT\[chatId\])\) \{\n(\s*const noot = )/, "if (!lezen && chatId === 'telegram-debug' && $1) {\n$2"));
  const poort = vrijePoort(), env = Object.assign({}, process.env, { HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'),
    APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'), JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'),
    SYNC_LOG: path.join(d, 'sync.log'), RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'), ROL_BESTAND: path.join(d, 'rol'), UITROL_MARKER: path.join(d, 'uitrol-wacht'),
    OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', PORT: String(poort), AGENT_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/rapport', AGENT_WEBHOOK_SECRET: 'proef',
    SUPABASE_URL: 'http://127.0.0.1:' + hook.address().port, SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares', SOCEV_LOPER_STAND: path.join(d, 'socev-loper.json'), PATH: path.join(d, 'bin') + ':' + process.env.PATH });
  delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.SOCEV_AGENT_RUN; delete env.SOCEV_LOPER;
  const log = fs.openSync(path.join(W, 'server.out'), 'a');
  const srv = spawn(process.execPath, [path.join(d, 'server.js')], { cwd: d, env: env, stdio: ['ignore', log, log] });
  try {
    const vraag = (methode, pad, body) => new Promise((ok, nok) => { const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: methode, headers: { 'content-type': 'application/json' } },
      res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ok({ raw: b }); } }); }); r.on('error', nok); r.end(body ? JSON.stringify(body) : undefined); });
    if (!await wachtOp(async () => { try { return (await vraag('GET', '/health')).rol === 'primair'; } catch (e) { return false; } }, 30000)) throw new Error('server kwam niet op: ' + fs.readFileSync(path.join(W, 'server.out'), 'utf8').slice(-600));
    const run = async (chat, merk) => {
      const a = await vraag('POST', '/run', { secret: 'proef', chat_id: chat, prompt: 'MERK:' + merk, workspace: 'vault' });
      let r = null; await wachtOp(async () => { r = await vraag('POST', '/result', { secret: 'proef', job_id: a.job_id }); return r && r.done; }, 30000);
      await wachtOp(() => !fs.existsSync(path.join(d, 'io', String(a.job_id))), 3000);
      return { job: a.job_id, r: (r && r.result) || r || {} };
    };
    const A = await run('telegram-debug', 'groot'), fA = A.r.files || [];
    toets('g1 regel onder het antwoord over het bestand dat niet bewaard is', A.r.output === 'Je pakket staat klaar.\n\nLet op: "reus.zip" (201 MB) is niet bewaard, groter dan 200 MB.\nVraag me het kleiner te maken of op te delen.', A.r.output);
    toets('g2 het grote bestand geeft wel een knop (naam, geen inhoud)', fA.length === 1 && fA[0].name === 'pakket.zip' && fA[0].groot === true && fA[0].content_base64 === undefined, fA);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(d, 'app-bestanden', new Date().toISOString().slice(0, 10), A.job, 'meta.json'), 'utf8')); } catch (e) {}
    toets('g3 en staat in Werkbestanden', (meta.bestanden || []).length === 1 && meta.bestanden[0].naam === 'pakket.zip' && meta.bestanden[0].grootte === 39 * MB, meta);
    const B = await run('40687', 'groot'), C = await run('40687', 'niets');
    toets('g4 geen app-beurt (heartbeat, script): antwoord letterlijk gelijk', B.r.output === 'Je pakket staat klaar.' && (B.r.files || []).length === 0 && C.r.output === 'NIETS', [B.r.output, C.r.output]);
  } finally { srv.kill('SIGKILL'); hook.close(); hook.closeAllConnections && hook.closeAllConnections(); }
}
(async () => {
  try { await deel1(); await deel2(); } catch (e) { toets('de proef liep door', false, e.stack); }
  try { fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  console.log(fout ? fout + ' ROOD' : 'ALLES GROEN'); process.exit(fout ? 1 : 0);
})();
JS
