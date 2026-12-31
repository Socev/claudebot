#!/usr/bin/env bash
# Toetst wv4810 (v2 wv4815): de poort van /smal/pc-klus en /smal/pc-klus/stand (server-delen/smal-state-smal-sync.js smalPcKlus). Socev zet een
# document voor Davids werk-pc open alleen in een beurt die David zelf begon; een schermklus (opdracht) nooit meer zonder plan (wv5435, test/pc-plan.sh); stop mag altijd; geen beurtpas;
# niet op de reservekant. Nep-script in plaats van mk-scripts/pc-klus/pc-klus.py (bestaat in CI niet); staat het echte script er wel,
# dan ook één ronde ertegen in een tijdelijke map. Verzonnen toetsdata. Gebruik: bash test/pc-klus-route.sh
set -u
cd "$(dirname "$0")/.." || exit 1
W=$(mktemp -d /tmp/pcklus-route.XXXXXX); trap 'rm -rf "$W"' EXIT
cat > "$W/nep.py" <<'PY'
import json, sys
inv = sys.stdin.read()
open(sys.argv[0] + '.log', 'a').write(json.dumps({'args': sys.argv[1:], 'stdin': inv}) + '\n')
print(json.dumps({'ok': True, 'id': 'k202612141000abcd', 'args': sys.argv[1:]}))
PY
W="$W" node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const W = process.env.W;
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); }
function smalKind(cmd, args, invoer, maxMs, env) {
  return new Promise((klaar) => { let uit = '', fout = ''; const k = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    k.stdout.on('data', (c) => { uit += c; }); k.stderr.on('data', (c) => { fout += c; });
    k.on('close', (code) => klaar({ code, stdout: uit, stderr: fout })); k.stdin.end(invoer || ''); });
}
function laad(script, primair) {
  process.env.PC_KLUS_SCRIPT = script;
  delete require.cache[require.resolve('./server-delen/smal-state-smal-sync.js')];
  const maak = require('./server-delen/smal-state-smal-sync.js');
  const jobs = {}, agentsReg = {};
  const S = new Proxy({ jobs, agentsReg, nu: () => Date.now(), rolPrimair: () => primair, podMap: process.cwd(), require, path, crypto, logError: () => {}, smalKind },
    { get: (t, k) => (k in t ? t[k] : undefined) });
  return { deel: maak(S), S, jobs, agentsReg };
}
(async function () {
  const nep = path.join(W, 'nep.py'), log = nep + '.log';
  const aanroepen = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
  const { deel, jobs, agentsReg } = laad(nep, true);
  const r0 = deel.smalPcKlus;
  toets('0 toetshaak smalPcKlus', typeof r0 === 'function');
  if (typeof r0 !== 'function') { console.log('goed ' + goed + ', rood ' + fouten); process.exit(1); }
  jobs.dv0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } };
  jobs.hb0001 = { status: 'running', chat_id: 'heartbeat' };
  jobs.kn0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'knop', zelf: true } };
  jobs.kl0001 = { status: 'done', app: { kanaal: 'hoofd', soort: 'bericht' } };
  jobs.aaaaaaaaaaaaaaa1 = { status: 'running', agent: true }; agentsReg.aaaaaaaaaaaaaaa1 = { van_david: { beurt: 'dv0001', t: Date.now() } };
  jobs.aaaaaaaaaaaaaaa2 = { status: 'running', agent: true }; agentsReg.aaaaaaaaaaaaaaa2 = {};
  const goedeKlus = { groot: 'VISITE' };
  let r;
  for (const [beurt, naam] of [[undefined, 'zonder beurt'], ['hb0001', 'heartbeat/nachtronde'], ['kn0001', 'knopbeurt'], ['kl0001', 'afgelopen beurt'], ['aaaaaaaaaaaaaaa2', 'agent niet van David'], ['onbekend1', 'onbekende beurt']]) {
    r = await r0('pc-klus', Object.assign({ beurt }, goedeKlus), {});
    toets('1 weigert zonder David-beurt: ' + naam + ' (403), script niet aangeroepen', r.status === 403 && aanroepen().length === 0, r);
  }
  r = await r0('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), { pas: { sessie: 'x', routes: ['pc-klus'] } });
  toets('1 weigert een beurtpas (403)', r.status === 403 && aanroepen().length === 0, r);
  r = await r0('pc-klus', { beurt: 'dv0001', opdracht: 'Open Kladblok' }, {});
  toets('3 schermklus zonder plan: 403, ook in Davids beurt, script niet aangeroepen', r.status === 403 && /plan/.test(r.j.fout) && aanroepen().length === 0, r);
  r = await r0('pc-klus', { beurt: 'dv0001', opdracht: '  ' }, {});
  toets('3 weigert een lege opdracht (400)', r.status === 400 && aanroepen().length === 0, r);
  r = await r0('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), {});
  let a = aanroepen();
  toets('4 Davids beurt: 200, script met zet --json, door socev', r.status === 200 && r.j.ok && a.length === 1 && a[0].args.join(' ') === 'zet --json' && JSON.parse(a[0].stdin).door === 'socev' && JSON.parse(a[0].stdin).groot === 'VISITE', { r, a });
  r = await r0('pc-klus', Object.assign({ beurt: 'aaaaaaaaaaaaaaa1', door: 'machinekamer' }, goedeKlus), {});
  a = aanroepen();
  toets('4 agent die David startte mag; door uit de body telt niet (socev)', r.status === 200 && a.length === 2 && JSON.parse(a[1].stdin).door === 'socev', { r, a: a[1] });
  r = await r0('pc-klus', goedeKlus, { mk: true });
  a = aanroepen();
  toets('4 machinekamer (API_SECRET): het script krijgt door machinekamer (en weigert dat zelf)', r.status === 200 && a.length === 3 && JSON.parse(a[2].stdin).door === 'machinekamer', r);
  // wv5018: openen/groot + vanaf/tot (nep-script telt aanroepen: daarna de log terug naar drie)
  const log3 = fs.readFileSync(log, 'utf8');
  for (const [naam, body] of [['openen en opdracht samen', { opdracht: 'x', openen: 'a.docx' }], ['groot te lang', { groot: 'a'.repeat(401) }], ['vanaf geen tekst', { groot: 'a', vanaf: 5 }]]) {
    r = await r0('pc-klus', Object.assign({ beurt: 'dv0001' }, body), {});
    toets('4b weigert ' + naam + ' (400), script niet aangeroepen', r.status === 400 && aanroepen().length === 3, r);
  }
  r = await r0('pc-klus', { beurt: 'hb0001', groot: 'x' }, {});
  toets('4b groot vanuit een nachtronde: 403', r.status === 403 && aanroepen().length === 3, r);
  r = await r0('pc-klus', { beurt: 'dv0001', groot: 'VISITE', vanaf: '2026-12-24T06:00', tot: '2026-12-24T12:00', door: 'machinekamer' }, {});
  a = JSON.parse(aanroepen()[3].stdin);
  toets('4b groot met vanaf en tot gaat door, door = socev, geen opdracht', r.status === 200 && a.groot === 'VISITE' && a.vanaf === '2026-12-24T06:00' && a.tot === '2026-12-24T12:00' && a.door === 'socev' && !('opdracht' in a), a);
  fs.writeFileSync(log, log3);
  r = await r0('pc-klus/stand', { id: 'k202612141000abcd' }, {});
  a = aanroepen();
  toets('5 stand zonder David-beurt mag (alleen lezen), met --id', r.status === 200 && a.length === 4 && a[3].args.join(' ') === 'stand --id k202612141000abcd', { r, a: a[3] });
  r = await r0('pc-klus/stand', { id: '../x' }, {});
  toets('5 stand weigert een vreemd id (400)', r.status === 400 && aanroepen().length === 4, r);
  r = await r0('pc-klus/stop', { id: 'k202612141000abcd' }, {});
  a = aanroepen();
  toets('5b stop zonder David-beurt mag (stoppen is altijd veilig), door socev', r.status === 200 && a.length === 5 && a[4].args.join(' ') === 'stop --id k202612141000abcd --door socev', { r, a: a[4] });
  r = await r0('pc-klus/stop', { id: 'x;rm' }, {});
  toets('5b stop weigert een vreemd id (400)', r.status === 400 && aanroepen().length === 5, r);
  r = await r0('pc-klus/stop', { beurt: 'dv0001', id: 'k202612141000abcd' }, { pas: { sessie: 'x', routes: ['pc-klus/stop'] } });
  toets('5b stop weigert een beurtpas (403)', r.status === 403 && aanroepen().length === 5, r);
  const res = laad(nep, false);
  res.jobs.dv0001 = jobs.dv0001;
  r = await res.deel.smalPcKlus('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), {});
  toets('6 reservekant: 409', r.status === 409 && aanroepen().length === 5, r);
  // weigering van het script komt met zijn eigen status terug
  fs.writeFileSync(path.join(W, 'weiger.py'), 'import json,sys\nsys.stdin.read()\nprint(json.dumps({"ok":False,"status":409,"fout":"er loopt al een klus"}))\nsys.exit(2)\n');
  const w = laad(path.join(W, 'weiger.py'), true); w.jobs.dv0001 = jobs.dv0001;
  r = await w.deel.smalPcKlus('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), {});
  toets('7 weigering van het script: zijn status (409) en fout, zonder status-veld', r.status === 409 && r.j.ok === false && /loopt al/.test(r.j.fout) && r.j.status === undefined, r);
  // wv5018: pcKlusTik — uitslag één keer in de app, 's nachts geen mislukking
  {
    const kin = path.join(W, 'kin'), kreg = path.join(W, 'kreg'); fs.mkdirSync(kin); fs.mkdirSync(kreg);
    process.env.PC_KLUS_IN = kin; process.env.PC_KLUS_REG = kreg;
    const ms = path.join(W, 'meld.py');
    fs.writeFileSync(ms, 'import json,sys,os\nreg=' + JSON.stringify(kreg) + '\nopen(sys.argv[0]+".log","a").write(" ".join(sys.argv[1:])+"\\n")\nif sys.argv[1]=="gemeld":\n    open(reg+"/"+sys.argv[3],"w").close(); print(json.dumps({"ok":True}))\nelse:\n    ks=[{"id":"k202612141000abcd","status":"klaar","samenvatting":"\\"X.docx\\" staat open","laatste_klik":""},{"id":"k202612141001abcd","status":"fout","samenvatting":"geen venster"}]\n    print(json.dumps({"ok":True,"open":0,"klussen":[k for k in ks if not os.path.exists(reg+"/"+k["id"])]}))\n');
    const m = laad(ms, true), uit = []; let status = 500;
    m.S.berichtIntern = async function (d) { uit.push(d); return { status: status, j: {} }; };
    const kl = function () { return fs.existsSync(ms + '.log') ? fs.readFileSync(ms + '.log', 'utf8').trim().split('\n').length : 0; };
    await m.deel.pcKlusTik(3);
    toets('10 bericht mislukt: niet afgevinkt, volgende tik opnieuw', uit.length === 1 && !fs.readdirSync(kreg).length, uit);
    status = 200; uit.length = 0;
    await m.deel.pcKlusTik(3);
    toets("10 nacht: gelukte klus stil (archief), mislukte nog niet", uit.length === 1 && uit[0].soort === 'archief' && uit[0].bron === 'pc-klus' && uit[0].kanaal === 'hoofd', uit);
    await m.deel.pcKlusTik(7);
    toets('10 om 07:00: de mislukte alsnog, als antwoord', uit.length === 2 && uit[1].soort === 'antwoord' && /niet gelukt. geen venster/.test(uit[1].tekst), uit);
    await m.deel.pcKlusTik(12);   // één natik: het register veranderde door het afvinken
    const n = kl(); await m.deel.pcKlusTik(12); await m.deel.pcKlusTik(12);
    toets('10 niets open en niets veranderd: script draait niet', uit.length === 2 && kl() === n, { uit, n, nu: kl() });
    fs.mkdirSync(path.join(W, 'uit')); await m.deel.pcKlusTik(12); await m.deel.pcKlusTik(12);
    toets('10 iets nieuws in uit/ (late uitslag na onbekend): script draait weer', kl() === n + 1, kl());
    const n2 = kl(), p2 = laad(ms, false); p2.S.berichtIntern = m.S.berichtIntern; await p2.deel.pcKlusTik(12);
    toets('10 reservekant: niets', uit.length === 2 && kl() === n2);
  }
  {
    const ms = path.join(W, 'meld2.py'), uit = [];
    fs.writeFileSync(ms, 'import json,sys\nprint(json.dumps({"ok":True,"open":0,"klussen":[{"id":"k202612141002abcd","soort":"openen","status":"klaar","samenvatting":"open"},{"id":"k202612141003abcd","status":"klaar","samenvatting":"mail klaar","laatste_klik":"Verzenden"}] if sys.argv[1]=="meld" else []}))\n');
    const m = laad(ms, true); m.S.berichtIntern = async function (d) { uit.push(d); return { status: 200, j: {} }; };
    await m.deel.pcKlusTik(12);
    toets('10 overdag: geopend document zonder seintje, schermklus als antwoord met de laatste klik', uit.length === 2 && uit[0].soort === 'archief' && uit[1].soort === 'antwoord' && /laatste klik doe jij: Verzenden/.test(uit[1].tekst), uit);
  }
  const src = fs.readFileSync('server.js', 'utf8');
  toets('8 SMAL_GRENS: pc-klus 3/uur, plan 6/uur, stand 30/uur, stop 12/uur', /'pc-klus': 3, 'pc-klus\/plan': 6, 'pc-klus\/stand': 30, 'pc-klus\/stop': 12/.test(src));
  // echt script (alleen op de pod)
  const echt = '/opt/data/mk-scripts/pc-klus/pc-klus.py';
  if (fs.existsSync(echt)) {
    process.env.PC_KLUS_MAP = path.join(W, 'map'); process.env.PC_KLUS_REG = path.join(W, 'reg');
    // smalKind krijgt een kale env: de tijdelijke mappen gaan mee via een omhulsel
    fs.writeFileSync(path.join(W, 'echt.py'), 'import os, sys\nos.environ.update(PC_KLUS_MAP=' + JSON.stringify(process.env.PC_KLUS_MAP) + ', PC_KLUS_REG=' + JSON.stringify(process.env.PC_KLUS_REG) + ')\nos.execvp("python3", ["python3", ' + JSON.stringify(echt) + '] + sys.argv[1:])\n');
    const e2 = laad(path.join(W, 'echt.py'), true); e2.jobs.dv0001 = jobs.dv0001;
    r = await e2.deel.smalPcKlus('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), {});
    const id = r.j && r.j.id;
    toets('9 echt script: klus in in/<id>.v3.json', r.status === 200 && fs.existsSync(path.join(W, 'map', 'in', id + '.v3.json')), r);
    r = await e2.deel.smalPcKlus('pc-klus', Object.assign({ beurt: 'dv0001' }, goedeKlus), {});
    toets('9 echt script: tweede klus terwijl de eerste wacht: mag sinds wv5018 (409 = pc-klus.py van vóór wv5018)', r.status === 200 || r.status === 409, r);
    r = await e2.deel.smalPcKlus('pc-klus/stand', { id }, {});
    toets('9 echt script: stand = wacht', r.status === 200 && r.j.klussen[0].status === 'wacht', r);
    r = await e2.deel.smalPcKlus('pc-klus/stop', { id }, {});
    toets('9 echt script: stop zet in/<id>.stop', r.status === 200 && fs.existsSync(path.join(W, 'map', 'in', id + '.stop')), r);
  } else console.log('(echt script niet aanwezig: ronde 9 overgeslagen)');
  console.log('goed ' + goed + ', rood ' + fouten);
  process.exit(fouten ? 1 : 0);
})();
JS
