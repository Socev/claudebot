#!/usr/bin/env bash
# wv5142: een bestand dat David in een gesprek meestuurt bestaat na de beurt nog op het pad dat Socev kreeg (25-12-2026: twee bestanden kwijt).
# Start de ECHTE server.js (met server-delen) in een wegwerpmap met de echte socev-loper en een nep-claude die zijn prompt opschrijft en het
# bestand via het pad uit de prompt leest. Raakt de pod niet.
#   A  hoofdgesprek via de loper: pad uit de prompt bestaat na de beurt, zelfde inhoud, io-map weg, regel over 30 dagen, ACL alleen lezen
#   B  machinekamer (gewone spawn): idem; een kapot en een groter bestand (14 MB) blijven ook heel
#   C  beurt zonder bestanden: geen regel, geen map; een sessie buiten de app-gesprekken: ongewijzigd (io/<job>/in)
#   D  geen meta.json bij alleen invoer (niets erbij in Werkbestanden); mét uitvoer staat alleen de uitvoer in meta.json
#   E  opruiming: na 29 dagen nog, na 31 dagen weg; teller invoerTotaal klopt
#   F  opslag vol of niet te schrijven: de beurt gaat door met io/<job>/in en de regel zegt dat het niet bewaard is
# Kruisproef: zonder de wijziging (server.js van main) zakken A, B, E en F.
# Gebruik: bash test/app-invoer-bewaren.sh [map met server.js en server-delen]
set -u
cd "$(dirname "$0")/.." || exit 1
BRON="${1:-$PWD}" node - <<'JS'
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), vm = require('vm'), crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv5142-'));
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra && !ok ? '  [' + String(extra).slice(0, 500) + ']' : '')); if (!ok) fout++; };
const slaap = ms => new Promise(r => setTimeout(r, ms));
const wachtOp = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await slaap(100); } return false; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const d = path.join(W, 'pod'), THUIS = path.join(W, 'thuis'), SOCK = path.join(W, 'loper.sock'), BEW = path.join(d, 'app-bestanden');
['home', 'vault', 'repo', 'io', 'jobout', 'bin'].forEach(m => fs.mkdirSync(path.join(d, m), { recursive: true }));
['.claude/projects', 'tmp', '.codex/sessions'].forEach(m => fs.mkdirSync(path.join(THUIS, m), { recursive: true }));
const NEP = path.join(d, 'bin', 'claude');
fs.writeFileSync(NEP, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), prompt = a[a.length - 1];
const nieuw = a.includes('--session-id'), sid = nieuw ? a[a.indexOf('--session-id') + 1] : a[a.indexOf('--resume') + 1];
const merk = (/MERK:([a-z0-9]+)/.exec(prompt) || [])[1] || 'geen';
const map = (/invoerbestanden staan in de map (.*?)\\. Sla elk/.exec(prompt) || [])[1] || '';
let namen = []; try { namen = fs.readdirSync(map); } catch (e) {}
const gelezen = {}; namen.forEach(n => { gelezen[n] = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(map, n))).digest('hex'); });
fs.writeFileSync(path.join(${JSON.stringify(W)}, 'gezien-' + merk + '.json'), JSON.stringify({ prompt: prompt, map: map, gelezen: gelezen, home: process.env.HOME }));
if (merk === 'uitvoer') fs.writeFileSync(path.join(process.env.OUTDIR, 'resultaat.txt'), 'klaar');
const proj = path.join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
fs.appendFileSync(path.join(proj, sid + '.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', isSidechain: false, message: { id: 'm1', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'KLAAR' }] } }) + '\\n', { mode: 0o600 });
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'KLAAR', session_id: sid }));
setTimeout(() => process.exit(0), 50);
`, { mode: 0o755 });
const loper = spawn('python3', ['-c', `
import os, socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM); s.bind(sys.argv[1]); s.listen(16)
os.dup2(s.fileno(), 3); os.set_inheritable(3, True)
os.execve(sys.argv[2], [sys.argv[2], sys.argv[3]], {"PATH": os.environ["PATH"], "SOCEV_LOPER_VAULT": sys.argv[4], "SOCEV_LOPER_IO": sys.argv[5],
  "SOCEV_LOPER_THUIS": sys.argv[6], "SOCEV_LOPER_BREINEN": '{"claude": "%s", "codex": "%s"}' % (sys.argv[7], sys.argv[7])})
`, SOCK, process.execPath, path.resolve('socev-loper.js'), path.join(d, 'vault'), path.join(d, 'io'), THUIS, NEP], { stdio: 'ignore' });
const hook = http.createServer((q, s) => { q.resume(); q.on('end', () => s.end(q.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0 ? JSON.stringify([{ actieve_kant: 'olares', sinds: null }]) : '[]')); });
hook.listen(0, '127.0.0.1', async () => {
  let srv = null;
  try {
    const src = require(path.resolve('test/server-bron.js')).plat(process.env.BRON);
    const regel = 'const APP_INVOER_TOTAAL_BYTES = APP_BESTANDEN_TOTAAL_BYTES;';
    // grens 40 MB voor F (invoeropslag vol); op main bestaat de regel niet (kruisproef)
    fs.writeFileSync(path.join(d, 'server.js'), src.split(regel).join('const APP_INVOER_TOTAAL_BYTES = 40 * 1024 * 1024;'));
    fs.writeFileSync(path.join(d, 'socev-loper.json'), JSON.stringify({ sessies: ['40687'], agents: true }));
    const poort = vrijePoort();
    const env = Object.assign({}, process.env, { HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'),
      APP_BESTANDEN_DIR: BEW, APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
      JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'), RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'),
      SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'), ROL_BESTAND: path.join(d, 'rol'), UITROL_MARKER: path.join(d, 'uitrol-wacht'), OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1',
      LESSEN_INJECTIE: '0', API_SECRET: 'proef', PORT: String(poort), AGENT_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/rapport', AGENT_WEBHOOK_SECRET: 'proef',
      SUPABASE_URL: 'http://127.0.0.1:' + hook.address().port, SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares', SOCEV_LOPER_SOCK: SOCK, SOCEV_THUIS: THUIS,
      SOCEV_LOPER_UID: String(process.getuid()), SOCEV_LOPER_STAND: path.join(d, 'socev-loper.json'), SOCEV_LOPER_HERKANS_MS: '2500', PATH: path.join(d, 'bin') + ':' + process.env.PATH });
    delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.SOCEV_AGENT_RUN; delete env.SOCEV_LOPER;
    const log = fs.openSync(path.join(W, 'server.out'), 'a');
    srv = spawn(process.execPath, [path.join(d, 'server.js')], { cwd: d, env: env, stdio: ['ignore', log, log] });
    const vraag = (methode, pad, body) => new Promise((ok, nok) => { const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: methode, headers: { 'content-type': 'application/json' } },
      res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ok({ raw: b }); } }); }); r.on('error', nok); r.end(body ? JSON.stringify(body) : undefined); });
    if (!await wachtOp(async () => { try { return (await vraag('GET', '/health')).rol === 'primair'; } catch (e) { return false; } }, 30000)) throw new Error('server kwam niet op: ' + fs.readFileSync(path.join(W, 'server.out'), 'utf8').slice(-600));
    const run = async (chat, merk, files) => {
      const a = await vraag('POST', '/run', { secret: 'proef', chat_id: chat, prompt: 'MERK:' + merk, workspace: 'vault', files: (files || []).map(f => ({ name: f[0], content_base64: f[1].toString('base64') })) });
      let r = null; await wachtOp(async () => { r = await vraag('POST', '/result', { secret: 'proef', job_id: a.job_id }); return r && r.done; }, 30000);
      await wachtOp(() => !fs.existsSync(path.join(d, 'io', String(a.job_id))), 3000);
      let g = {}; try { g = JSON.parse(fs.readFileSync(path.join(W, 'gezien-' + merk + '.json'), 'utf8')); } catch (e) {}
      return Object.assign({ job: a.job_id, ok: !!(r && (r.result || r).ok), r: r, g: g });
    };
    const lees = p => { try { return sha(fs.readFileSync(p)); } catch (e) { return String(e.code); } };
    const BLIJFT = /\[Systeem: de bestanden in de invoermap blijven daar na deze beurt nog 30 dagen staan/;
    const dag = new Date().toISOString().slice(0, 10);

    const f1 = Buffer.from('wachtwoordenlijst zonder wachtwoorden\n'), f2 = crypto.randomBytes(5000);
    const A = await run('40687', 'hoofd', [['lijst voor socev.json', f1], ['scan.pdf', f2]]);
    toets('A1 beurt liep via de loper en las beide bestanden via het pad uit de prompt', A.ok && A.g.home === THUIS && A.g.gelezen['lijst voor socev.json'] === sha(f1) && A.g.gelezen['scan.pdf'] === sha(f2), JSON.stringify(A).slice(0, 500));
    toets('A2 na de beurt: het pad uit de prompt bestaat nog, inhoud gelijk', lees(path.join(A.g.map, 'lijst voor socev.json')) === sha(f1) && lees(path.join(A.g.map, 'scan.pdf')) === sha(f2), A.g.map);
    toets('A3 io-map van de beurt is weg', !fs.existsSync(path.join(d, 'io', A.job)));
    toets('A4 de prompt zegt dat het 30 dagen blijft', BLIJFT.test(A.g.prompt || ''), (A.g.prompt || '').slice(-400));
    let acl = ''; try { acl = execFileSync('getfacl', ['-cpn', BEW, path.dirname(path.dirname(A.g.map)), path.dirname(A.g.map), A.g.map, path.join(A.g.map, 'scan.pdf')]).toString(); } catch (e) { acl = String(e.message); }
    const u = 'user:' + process.getuid() + ':', per = acl.trim().split(/\n\n/).map(b => (b.split('\n').find(r => r.indexOf(u) === 0) || '').slice(u.length));
    toets('A5 rechten voor socev: --x op de drie mappen erboven, r-x op in/, r-- op het bestand; anderen niets', JSON.stringify(per) === JSON.stringify(['--x', '--x', '--x', 'r-x', 'r--']) && !/^other::[^-]/m.test(acl) && !/^other::-[^-]/m.test(acl) && !/^group::.*[rwx]/m.test(acl), acl);
    toets('A6 niet te beschrijven (Davids origineel blijft heel)', (() => { try { fs.closeSync(fs.openSync(path.join(A.g.map, 'scan.pdf'), 'r+')); return false; } catch (e) { return e.code === 'EACCES'; } })());
    toets('A7 ook niet te vervangen of weg te gooien in de map', (() => { try { fs.renameSync(path.join(A.g.map, 'scan.pdf'), path.join(A.g.map, 'weg.pdf')); return false; } catch (e) { return e.code === 'EACCES'; } })());

    const groot = crypto.randomBytes(1024 * 1024 * 14), leeg = Buffer.from('%PDF-kapot');
    const B = await run('telegram-debug', 'mk', [['groot.bin', groot], ['kapot.pdf', leeg]]);
    toets('B  machinekamer: pad uit de prompt bestaat na de beurt, inhoud gelijk, io weg', B.ok && lees(path.join(B.g.map, 'groot.bin')) === sha(groot) && lees(path.join(B.g.map, 'kapot.pdf')) === sha(leeg) && !fs.existsSync(path.join(d, 'io', B.job)), JSON.stringify(B).slice(0, 400));

    const C = await run('40687', 'zonder', []);
    toets('C1 zonder bestanden: geen regel, geen map', C.ok && !/de bestanden in de invoermap/.test(C.g.prompt) && !fs.existsSync(path.join(BEW, dag, C.job)), (C.g.prompt || '').slice(-300));
    const C2 = await run('personeels-proef', 'anders', [['x.txt', f1]]);
    toets('C2 sessie buiten de app-gesprekken: ongewijzigd (io/<job>/in, geen regel, niets bewaard)', C2.ok && C2.g.map === path.join(d, 'io', C2.job, 'in') && C2.g.gelezen['x.txt'] === sha(f1) && !/de bestanden in de invoermap/.test(C2.g.prompt) && !fs.existsSync(path.join(BEW, dag, C2.job)), JSON.stringify(C2.g).slice(0, 300));

    toets('D1 alleen invoer: geen meta.json, dus niets erbij in Werkbestanden', !fs.existsSync(path.join(BEW, dag, A.job, 'meta.json')));
    const D = await run('40687', 'uitvoer', [['bron.txt', f1]]);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(BEW, dag, D.job, 'meta.json'), 'utf8')); } catch (e) {}
    toets('D2 met uitvoer: meta.json noemt alleen de uitvoer, de invoer staat ernaast', D.ok && (meta.bestanden || []).length === 1 && meta.bestanden[0].naam === 'resultaat.txt' && lees(path.join(D.g.map, 'bron.txt')) === sha(f1), JSON.stringify(meta));

    // F: vol (grens 40 MB in deze toets; er staat al 14 MB) en niet te schrijven
    const F0 = await run('telegram-debug', 'vol0', [['g.bin', groot]]);
    const F = await run('40687', 'vol', [['te-veel.bin', groot]]);
    toets('F1 invoeropslag vol: de beurt gaat door en leest het bestand, de regel is eerlijk', F0.ok && F.ok && F.g.map === path.join(d, 'io', F.job, 'in') && F.g.gelezen['te-veel.bin'] === sha(groot) && /konden niet voor later bewaard worden; die map verdwijnt/.test(F.g.prompt), JSON.stringify(F.g).slice(-400));
    fs.chmodSync(path.join(BEW, dag), 0o500);
    const F2 = await run('telegram-debug', 'dicht', [['y.txt', f1]]);
    fs.chmodSync(path.join(BEW, dag), 0o700);
    toets('F2 bewaarmap niet te schrijven: de beurt gaat door, de regel is eerlijk', F2.ok && F2.g.gelezen['y.txt'] === sha(f1) && /konden niet voor later bewaard worden/.test(F2.g.prompt), JSON.stringify(F2.g).slice(-300));

    // E: de echte opruimfunctie met een verschoven klok, op de map van deze toets
    const fn = n => { const m = new RegExp('^(async )?function ' + n + '\\(', 'm').exec(src); return m ? src.slice(m.index, src.indexOf('\n}\n', m.index) + 3) : ''; };
    const cst = n => (new RegExp('^const ' + n + ' = [^\\n]*\\n', 'm').exec(src) || [''])[0];
    const ctx = { fs, path, Date, JSON, Number, Array, appStaat: {}, logError: (w, e) => console.log('  fout', w, e.message), appLeesJson: (p, s) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return s; } } };
    vm.createContext(ctx);
    vm.runInContext('const APP_BESTANDEN_DIR = ' + JSON.stringify(BEW) + ';\n' + ['APP_BESTANDEN_MS', 'APP_DAG_RE'].map(cst).join('') + ['appInvoerBytes', 'appBestandenOpruim'].map(fn).join(''), ctx);
    ctx.appBestandenOpruim();
    toets('E1 teller invoerTotaal = de bewaarde invoer', ctx.appStaat.invoerTotaal === f1.length * 2 + f2.length + groot.length * 2 + leeg.length && ctx.appStaat.bestandenTotaal === 5, JSON.stringify(ctx.appStaat));
    ctx.appBestandenOpruim(Date.now() + 29 * 86400e3);
    toets('E2 na 29 dagen staat het er nog', lees(path.join(A.g.map, 'scan.pdf')) === sha(f2));
    ctx.appBestandenOpruim(Date.now() + 32 * 86400e3);
    toets('E3 daarna ruimt de 30-dagenopruiming alles op (ook alleen-lezen bestanden)', String(A.g.map).indexOf(BEW) === 0 && !fs.existsSync(A.g.map) && !fs.existsSync(path.join(BEW, dag)) && ctx.appStaat.invoerTotaal === 0, JSON.stringify(ctx.appStaat));
  } catch (e) { toets('toets liep door', false, e.stack); }
  if (srv) srv.kill('SIGKILL'); loper.kill('SIGKILL'); hook.close();
  try { execFileSync('chmod', ['-R', 'u+w', W]); fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  console.log(fout ? '\n' + fout + ' ROOD' : '\nALLES GROEN'); process.exit(fout ? 1 : 0);
});
JS
