#!/usr/bin/env bash
# Toetst wv5336: de poort van /smal/outlook (smalOutlook) en het late bericht (pcOutlookTik) in server-delen/smal-state-smal-sync.js: alleen in een
# beurt die David zelf begon, geen beurtpas, niet op de reservekant, bestanden alleen uit de eigen registermap, en geen verzendwoord in de
# opdrachten. Staat mk-scripts/pc-klus/pc-outlook.py er (pod), dan ook een ronde ertegen in een tijdelijke map. Verzonnen data.
set -u
cd "$(dirname "$0")/.." || exit 1
W=$(mktemp -d /tmp/outlook-pc.XXXXXX); trap 'rm -rf "$W"' EXIT
W="$W" node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const W = process.env.W, REG = path.join(W, 'reg'), MAP = path.join(W, 'map'), TM = path.join(W, 'tm.json');
let fouten = 0, goed = 0;
function toets(n, ok, x) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + JSON.stringify(x).slice(0, 500) + ']' : '')); }
function smalKind(cmd, args, invoer, maxMs, env) {
  return new Promise((k) => { let u = '', f = ''; const p = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    p.stdout.on('data', (c) => { u += c; }); p.stderr.on('data', (c) => { f += c; }); p.on('close', (code) => k({ code, stdout: u, stderr: f })); p.stdin.end(invoer || ''); });
}
const log = [];
function laad(script, primair) {
  Object.assign(process.env, { PC_OUTLOOK_SCRIPT: script, PC_OUTLOOK_REG: REG, PC_KLUS_MAP: MAP, PUBLICEER_REGISTER: TM });
  delete require.cache[require.resolve('./server-delen/smal-state-smal-sync.js')];
  const jobs = {}, S = new Proxy({ jobs, agentsReg: {}, nu: () => 'nu', rolPrimair: () => primair, podMap: process.cwd(), require, path, crypto, logError: () => {}, smalKind, velden: JSON.stringify, schrijfLog: (r) => log.push(r) },
    { get: (t, k) => (k in t ? t[k] : undefined) });
  jobs.dv0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } }; jobs.hb0001 = { status: 'running', chat_id: 'heartbeat' };
  return { deel: require('./server-delen/smal-state-smal-sync.js')(S), S };
}
(async function () {
  for (const m of [REG, MAP, path.join(MAP, 'in'), path.join(MAP, 'uit')]) fs.mkdirSync(m, { recursive: true });
  const ID = 'o202612291000abcd', nep = path.join(W, 'nep.py'), nlog = nep + '.log';
  fs.mkdirSync(path.join(REG, ID)); fs.writeFileSync(path.join(REG, ID, 'a.pdf'), '%PDF'); fs.writeFileSync(path.join(W, 'geheim.txt'), 'x');
  fs.writeFileSync(nep, 'import json,sys\nopen(sys.argv[0]+".log","a").write(json.dumps([sys.argv[1:],sys.stdin.read()])+"\\n")\nprint(json.dumps({"ok":True,"id":"' + ID + '","status":"klaar","bestanden":["' + path.join(REG, ID, 'a.pdf') + '","' + path.join(W, 'geheim.txt') + '"]} if sys.argv[1]=="stand" else {"ok":True,"id":"' + ID + '","pc_aan":True}))\n');
  const n = () => (fs.existsSync(nlog) ? fs.readFileSync(nlog, 'utf8').trim().split('\n').map(JSON.parse) : []);
  let { deel } = laad(nep, true), r; const f = deel.smalOutlook;
  for (const [naam, d, wie, st] of [['nachtronde', { opdracht: 'zoek', beurt: 'hb0001', woorden: 'x' }, {}, 403], ['zonder beurt', { opdracht: 'concept' }, {}, 403], ['stand zonder beurt', { opdracht: 'stand', id: ID }, {}, 403],
    ['beurtpas', { opdracht: 'zoek', beurt: 'dv0001' }, { pas: { routes: ['outlook'] } }, 403], ['versturen bestaat niet', { opdracht: 'verstuur', beurt: 'dv0001' }, {}, 400], ['vreemd id', { opdracht: 'stand', beurt: 'dv0001', id: '../x' }, {}, 400]]) {
    r = await f(d, wie); toets('1 geweigerd: ' + naam, r.status === st && n().length === 0, r);
  }
  r = await laad(nep, false).deel.smalOutlook({ opdracht: 'zoek', beurt: 'dv0001' }, {}); toets('1 reservekant: 409', r.status === 409 && n().length === 0, r);
  deel = laad(nep, true).deel;
  r = await deel.smalOutlook({ opdracht: 'concept', beurt: 'dv0001', tekst: 'geheime tekst', door: 'machinekamer', sleutel: 'z' }, {});
  const inv = JSON.parse(n()[0][1]);
  toets('2 door komt van de pod, vreemde velden vallen weg', r.status === 200 && inv.door === 'socev' && !('sleutel' in inv) && !('beurt' in inv), inv);
  toets('2 log zonder inhoud', log.length > 0 && !log.join().includes('geheime'), log);
  r = await deel.smalOutlook({ opdracht: 'stand', beurt: 'dv0001', id: ID }, {});
  toets('3 alleen bestanden uit de eigen map', r.j.inhoud.length === 1 && r.j.inhoud[0].naam === 'a.pdf' && !r.j.bestanden, r);
  const ms = path.join(W, 'meld.py'); fs.writeFileSync(ms, 'import json,sys\nprint(json.dumps({"ok":True,"open":0,"klussen":[{"id":"' + ID + '","status":"klaar","tekst":"Concept staat er"}]}))\n');
  const m = laad(ms, true), uit = []; m.S.berichtIntern = async (d) => { uit.push(d); return { status: 200 }; };
  await m.deel.pcOutlookTik(3); toets('4 nacht: stil', uit.length === 0);
  await m.deel.pcOutlookTik(8); toets('4 overdag: één antwoord', uit.length === 1 && uit[0].soort === 'antwoord' && uit[0].bron === 'pc-klus', uit);
  await m.deel.pcOutlookTik(8); toets('4 daarna niets', uit.length === 1, uit);
  const src = fs.readFileSync('server.js', 'utf8'); toets('5 grens per uur', /outlook: 900/.test(src));
  const echt = '/opt/data/mk-scripts/pc-klus/pc-outlook.py';
  if (fs.existsSync(echt)) {
    fs.rmSync(REG, { recursive: true });
    const e = laad(echt, true), g = (d) => e.deel.smalOutlook(Object.assign({ beurt: 'dv0001' }, d), {});
    e.S.berichtIntern = m.S.berichtIntern;
    const c = { opdracht: 'concept', aan: 'an@voorbeeld.nl', onderwerp: 'Proef', tekst: 'Dag <An>,\n\n- **een**\n- twee', bijlagen: [{ naam: 'a.pdf', inhoud_base64: Buffer.from('%PDF').toString('base64') }] };
    fs.writeFileSync(TM, '{"rijen":[]}'); r = await g(c); toets('6 concept uit zolang de registerrij uit staat', r.status === 403 && r.j.uit === true, r);
    fs.writeFileSync(TM, '{"rijen":[{"id":"outlook-concept","status":"aan"}]}');
    r = await g(c); const id = r.j.id, o = JSON.parse(fs.readFileSync(path.join(MAP, 'in', id + '.outlook.json'), 'utf8'));
    toets('6 concept klaargezet, tekst ontsnapt met opmaak, pc onbekend gemeld', r.status === 200 && /&lt;An&gt;/.test(o.html) && /<li><b>een<\/b><\/li>/.test(o.html) && r.j.pc_aan === false && /dubbelklik/.test(r.j.let_op), { r, o });
    r = await g(c); toets('6 dubbel = zelfde opdracht', r.j.id === id && r.j.bestond_al === true, r);
    r = await g(Object.assign({ opnieuw: true }, c)); toets('6 bewust een tweede', r.j.id !== id && r.status === 200, r);
    for (const [naam, d] of [['adres met naam', { aan: 'An <an@voorbeeld.nl>' }], ['programma als bijlage', { bijlagen: [{ naam: 'a.exe', inhoud_base64: 'QQ==' }] }], ['cc zonder aan bij antwoord', { aan: '', cc: 'x@y.nl', vorm: 'antwoord', ref: 'A'.repeat(40) }], ['lege tekst', { tekst: ' ' }]]) {
      r = await g(Object.assign({}, c, d)); toets('6 geweigerd: ' + naam, r.status === 400, r);
    }
    r = await g({ opdracht: 'bijlage', ref: 'A'.repeat(40) }); const bid = r.j.id, inh = Buffer.from('%PDF-x');
    fs.mkdirSync(path.join(MAP, 'uit', bid)); fs.writeFileSync(path.join(MAP, 'uit', bid + '.json'), JSON.stringify({ id: bid, status: 'klaar', bestanden: [{ naam: 'b.pdf', sha256: crypto.createHash('sha256').update(inh).digest('hex') }] }));
    fs.writeFileSync(path.join(MAP, 'uit', bid, 'b.pdf'), 'half'); r = await g({ opdracht: 'stand', id: bid }); toets('7 half overgekomen = nog bezig', r.j.status === 'bezig' && !r.j.inhoud.length, r);
    fs.writeFileSync(path.join(MAP, 'uit', bid, 'b.pdf'), inh); r = await g({ opdracht: 'stand', id: bid });
    toets('7 bijlage heel binnen, gesyncte map leeg', r.j.status === 'klaar' && Buffer.from(r.j.inhoud[0].base64, 'base64').equals(inh) && !fs.existsSync(path.join(MAP, 'uit', bid)) && !fs.existsSync(path.join(MAP, 'in', bid + '.outlook.json')), r);
    process.env.PC_KLUS_NU = String(Date.now() / 1000 + 25 * 3600); r = await smalKind('python3', [echt, 'meld'], '', 9000, process.env); delete process.env.PC_KLUS_NU;
    toets('8 pc bleef uit: niet_gedaan, eerst 6 minuten stil', JSON.parse(r.stdout).klussen.length === 0 && JSON.parse(r.stdout).open === 2, r);
  }
  console.log('goed ' + goed + ', rood ' + fouten); process.exit(fouten ? 1 : 0);
})();
JS
