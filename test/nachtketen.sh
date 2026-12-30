#!/usr/bin/env bash
# Toetst nachtketen.js (wv1868, SB2 fase 3d: de nachtorkestrator) met een nepklok in een wegwerpmap: volgorde en start_na, elke stap één
# keer per datum, herhaling na een fout, onderhoudsstand midden in de keten (pauze, daarna verder, nooit twee keer), uitrol-pauze,
# herstart (bezig van een ander proces: dood = herhalen, levende wees = wachten, tweede keer = fout:onderbroken), in-process time-out,
# voorwaarde + vangnet (onvolledig), einde 07:40, wintertijd (uur dubbel) en zomertijd (uur weg), hartslag en box-rij; n8nKlaar met een
# nep-API; een ECHTE herstart (node-proces met SIGKILL weg terwijl zijn kind doorleeft); de R6-staat op schijf van maakDagRonde/maakVeeg en
# de keten-ingang van sb2-nacht.js; tot slot de koppeling in server.js en uitrol.sh.
# Gebruik: bash test/nachtketen.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFileSync } = require('child_process');
const K = require('./nachtketen.js');
const N = require('./sb2-nacht.js');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 500) + ']' : '')); }
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nachtketen-'));
const wacht = (ms) => new Promise(r => setTimeout(r, ms));

// nepklok: ams() en nu() uit één tijd; T0 = 28-10 00:00 (Nederlandse tijd in de toets = gewoon de getallen)
let klok = { datum: '2026-10-29', uur: 0, min: 0 }, ms = Date.parse('2026-10-29T00:00:00Z');
function zet(uur, min, datum) { const oud = klok.uur * 60 + klok.min; klok = { datum: datum || klok.datum, uur: uur, min: min }; ms += Math.max(0, (uur * 60 + min - oud)) * 60000 + 1000; }
function vooruit(min) { ms += min * 60000; }
function maakKeten(map, stappen, extra) {
  const uit = { log: [], hart: [], box: [] };
  const k = K.maak(Object.assign({ staatMap: map, stappen: stappen, nu: () => ms, ams: () => Object.assign({ klok: klok.datum + ' ' + klok.uur + ':' + klok.min }, klok),
    log: (r) => uit.log.push(r), fout: () => {}, hartslag: async (s) => { uit.hart.push(s); }, boxRij: (s) => uit.box.push(s), procLeeft: () => false, procStart: () => '1', boot: 'b' }, extra || {}));
  return Object.assign(uit, { k: k });
}
const teller = {};
function stap(naam, extra) { teller[naam] = 0; return Object.assign({ naam: naam, pogingen: 2, doe: async () => { teller[naam]++; return { ok: true }; } }, extra || {}); }
async function tikTot(k, n) { let r; for (let i = 0; i < (n || 1); i++) { r = await k.tik(); await wacht(5); } return r; }
const stand = (k, n) => { const s = k._lees(klok.datum); return s && s.stappen[n] ? s.stappen[n].stand : null; };

(async function () {
  // 1. volgorde, start_na, één keer per datum, afsluiten met hartslag
  let map = path.join(d, 'k1');
  let x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] }), stap('c', { start_na: [2, 30], na: ['b'] })]);
  zet(0, 30); toets('vóór 01:00: niets en geen staatbestand', (await tikTot(x.k)) === null && !fs.existsSync(path.join(map, klok.datum + '.json')));
  zet(1, 0); let r = await tikTot(x.k);
  toets('01:00: a start', r && r.gestart === 'a' && teller.a === 1, r);
  r = await tikTot(x.k); toets('daarna b (na a)', r && r.gestart === 'b', r);
  r = await tikTot(x.k); toets('c wacht op 02:30', r === null && teller.c === 0, r);
  zet(2, 30); r = await tikTot(x.k); toets('02:30: c start', r && r.gestart === 'c', r);
  r = await tikTot(x.k); toets('alle stappen klaar: afgesloten', r && r.afgesloten === true && x.hart.length === 1 && x.hart[0].klaar === 3 && x.box.length === 0, [r, x.hart]);
  await tikTot(x.k, 3); toets('na afsluiten niets meer (elke stap één keer)', teller.a === 1 && teller.b === 1 && teller.c === 1 && x.hart.length === 1);
  // wintertijd: het uur 02:00–02:59 komt terug
  klok.uur = 2; klok.min = 5; await tikTot(x.k, 2);
  toets('wintertijd: klok terug naar 02:05 draait niets dubbel', teller.a === 1 && teller.c === 1 && x.hart.length === 1);
  const sf = fs.statSync(path.join(map, '2026-10-29.json'));
  toets('staatbestand 0600 in map 0700', (sf.mode & 0o777) === 0o600 && (fs.statSync(map).mode & 0o777) === 0o700);

  // 2. zomertijd: 01:59 → 03:00, stap zonder start_na (na a) draait toch
  klok = { datum: '2026-03-28', uur: 1, min: 59 }; map = path.join(d, 'k2');
  x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] })]);
  await tikTot(x.k); klok.uur = 3; klok.min = 0; vooruit(1); await tikTot(x.k); await tikTot(x.k);
  toets('zomertijd: a en b draaien (geen stap hangt aan 02:xx)', teller.a === 1 && teller.b === 1 && x.hart.length === 1, x.log);

  // 3. mislukt → na 10 min opnieuw → fout; meldtZelf = geen box-rij; uitzondering = wel (meld)
  klok = { datum: '2026-10-30', uur: 1, min: 0 }; map = path.join(d, 'k3');
  let pog = 0;
  x = maakKeten(map, [stap('a', { start_na: [1, 0], meldtZelf: true, doe: async () => { pog++; return { ok: false, reden: 'exit 1' }; } }),
    stap('b', { start_na: [1, 0], doe: async () => { throw new Error('kapot'); } }), stap('c', { start_na: [1, 0] })]);
  await tikTot(x.k); toets('mislukt: opnieuw met opnieuw_na', stand(x.k, 'a') === 'opnieuw' && pog === 1, x.k._lees(klok.datum));
  await tikTot(x.k); await tikTot(x.k);
  toets('de keten gaat door met de volgende stappen', teller.c === 1 && stand(x.k, 'b') === 'opnieuw', x.k._lees(klok.datum));
  await tikTot(x.k); toets('binnen 10 min geen herhaling', pog === 1);
  vooruit(10); await tikTot(x.k, 3);
  toets('na 10 min tweede poging, daarna fout', pog === 2 && stand(x.k, 'a') === 'fout' && stand(x.k, 'b') === 'fout', x.k._lees(klok.datum));
  toets('fout: geen hartslag; box alleen voor de uitzondering', x.hart.length === 0 && x.box.length === 1 && x.box[0].meld.length === 1 && x.box[0].meld[0].naam === 'b', x.box);

  // 4. onderhoudsstand midden in de keten: pauze, daarna verder bij dezelfde stap, nooit twee keer
  klok = { datum: '2026-10-31', uur: 1, min: 0 }; map = path.join(d, 'k4');
  let ohd = false;
  x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] }), stap('c', { na: ['b'] })], { onderhoud: () => ohd });
  await tikTot(x.k); ohd = true;
  r = await tikTot(x.k, 4);
  toets('onderhoud aan na a: pauze, b start niet', r && r.pauze === 'onderhoud' && teller.b === 0 && !!x.k._lees(klok.datum).pauze_sinds, r);
  ohd = false; await tikTot(x.k, 3);
  const s4 = x.k._lees(klok.datum);
  toets('onderhoud uit: verder met b en c, a niet opnieuw', teller.a === 1 && teller.b === 1 && teller.c === 1 && s4.pauzes && s4.pauzes.length === 1 && !s4.pauze_sinds, s4);
  // onderhoud tot het einde
  klok = { datum: '2026-11-01', uur: 1, min: 0 }; map = path.join(d, 'k5');
  x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] })], { onderhoud: () => ohd });
  await tikTot(x.k); ohd = true; zet(7, 40); r = await tikTot(x.k);
  const s5 = x.k._lees(klok.datum);
  toets('onderhoud tot 07:40: rest overgeslagen:onderhoud en afgesloten', r && r.afgesloten && s5.stappen.b.stand === 'overgeslagen' && s5.stappen.b.reden === 'onderhoud' && teller.b === 0, s5);
  ohd = false;
  // einde zonder staat van vandaag
  klok = { datum: '2026-11-02', uur: 8, min: 0 }; map = path.join(d, 'k6');
  x = maakKeten(map, [stap('a', { start_na: [1, 0] })]);
  toets('pod pas na 07:40 op zonder staat: niets, geen bestand, geen melding', (await tikTot(x.k)) === null && !fs.existsSync(map) && !x.hart.length && !x.box.length);
  // uitrol wacht
  klok = { datum: '2026-11-03', uur: 1, min: 0 }; map = path.join(d, 'k7');
  let uitrol = true;
  x = maakKeten(map, [stap('a', { start_na: [1, 0] })], { magStarten: () => !uitrol });
  r = await tikTot(x.k); toets('uitrol wacht: geen nieuwe stap', r && r.pauze === 'uitrol' && teller.a === 0, r);
  uitrol = false; await tikTot(x.k); toets('uitrol klaar: stap start', teller.a === 1);

  // 5. herstart: bezig van een ander proces
  klok = { datum: '2026-11-04', uur: 1, min: 0 }; map = path.join(d, 'k8');
  fs.mkdirSync(map, { recursive: true, mode: 0o700 });
  const nep = (st) => fs.writeFileSync(path.join(map, klok.datum + '.json'), JSON.stringify({ datum: klok.datum, stappen: st }));
  nep({ a: { stand: 'bezig', poging: 1, eigenaar: 'ander', pid: 999999, pid_start: '5', boot: 'b', start: new Date(ms).toISOString(), token: 'x' } });
  let levend = true;
  x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] })], { procLeeft: () => levend });
  r = await tikTot(x.k); toets('levende wees: wachten, niet herhalen', r && /^wees/.test(r.wacht) && teller.a === 0, r);
  levend = false; r = await tikTot(x.k); await tikTot(x.k);
  toets('wees weg: één herhaling (poging 2), daarna verder', teller.a === 1 && x.k._lees(klok.datum).stappen.a.poging === 2 && stand(x.k, 'a') === 'klaar' && teller.b === 1, x.k._lees(klok.datum));
  map = path.join(d, 'k9'); fs.mkdirSync(map, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(map, klok.datum + '.json'), JSON.stringify({ datum: klok.datum, stappen: { a: { stand: 'bezig', poging: 2, eigenaar: 'ander', start: new Date(ms).toISOString() } } }));
  x = maakKeten(map, [stap('a', { start_na: [1, 0] })]);
  await tikTot(x.k, 2);
  toets('tweede herstart in dezelfde stap: fout:onderbroken + box-rij', stand(x.k, 'a') === 'fout' && x.k._lees(klok.datum).stappen.a.reden === 'onderbroken' && x.box.length === 1 && teller.a === 0, [x.k._lees(klok.datum), x.box]);

  // 6. in-process time-out
  klok = { datum: '2026-11-05', uur: 2, min: 30 }; map = path.join(d, 'k10');
  let los; let biblio = 0;
  x = maakKeten(map, [stap('bib', { start_na: [2, 30], inProces: true, limiet_min: 15, pogingen: 2, doe: () => { biblio++; return new Promise(r => { los = r; }); } }), stap('z', { na: ['bib'] })]);
  await tikTot(x.k); vooruit(5); r = await tikTot(x.k);
  toets('in-process stap binnen zijn limiet: keten wacht', r && r.bezig === 'bib' && teller.z === 0, r);
  vooruit(11); await tikTot(x.k); await tikTot(x.k);
  toets('na de limiet: fout:tijd, geen tweede poging, keten gaat door', stand(x.k, 'bib') === 'fout' && x.k._lees(klok.datum).stappen.bib.reden === 'tijd' && biblio === 1 && teller.z === 1, x.k._lees(klok.datum));
  los({ ok: true }); await wacht(10); await tikTot(x.k);
  toets('late uitkomst schrijft niets in de staat; afsluiten met één box-rij (tijd)', stand(x.k, 'bib') === 'fout' && x.box.length === 1 && x.box[0].meld[0].reden === 'tijd', x.box);

  // 7. voorwaarde + vangnet onvolledig
  klok = { datum: '2026-11-06', uur: 5, min: 0 }; map = path.join(d, 'k11');
  let klaarN8n = false;
  const vw = async (c) => klaarN8n ? { ga: true } : (c.ams.uur * 60 + c.ams.min >= 400 ? { ga: true, onvolledig: 'vangnet 6:40' } : { wacht: 'raw_input nog niet' });
  x = maakKeten(map, [stap('f', { start_na: [5, 0], voorwaarde: vw }), stap('i', { na: ['f'] })]);
  await tikTot(x.k); toets('voorwaarde wacht: stap niet gestart', teller.f === 0 && /^wacht/.test(x.k._lees(klok.datum).stappen.f.reden), x.k._lees(klok.datum));
  vooruit(1); await tikTot(x.k); toets('binnen de wachttijd geen nieuwe vraag', teller.f === 0);
  zet(6, 40); await tikTot(x.k); await tikTot(x.k); await tikTot(x.k);
  toets('vangnet 06:40: toch, onvolledig, daarna afgesloten met hartslag (bevinding) en één box-rij', teller.f === 1 && teller.i === 1 && x.k._lees(klok.datum).stappen.f.onvolledig && x.hart.length === 1 && x.box.length === 1 && !!x.box[0].onvolledig, [x.k._lees(klok.datum), x.hart, x.box]);
  klok = { datum: '2026-11-07', uur: 5, min: 0 }; map = path.join(d, 'k12');
  x = maakKeten(map, [stap('f', { start_na: [5, 0], voorwaarde: vw })]);
  await tikTot(x.k); klaarN8n = true; vooruit(4); await tikTot(x.k); await tikTot(x.k);
  toets('n8n klaar vóór het vangnet: stap draait, niet onvolledig, geen box', teller.f === 1 && !x.k._lees(klok.datum).stappen.f.onvolledig && x.box.length === 0 && x.hart.length === 1, x.k._lees(klok.datum));
  // stap die "wacht" teruggeeft (loopt al) telt niet als poging
  klok = { datum: '2026-11-08', uur: 1, min: 0 }; map = path.join(d, 'k13');
  let w = 2;
  x = maakKeten(map, [stap('a', { start_na: [1, 0], pogingen: 1, doe: async () => (w-- > 0 ? { wacht: 'loopt al' } : { ok: true }) })]);
  await tikTot(x.k); vooruit(4); await tikTot(x.k); vooruit(4); await tikTot(x.k);
  toets('wacht-uitkomst telt niet als poging', stand(x.k, 'a') === 'klaar', x.k._lees(klok.datum));
  // opruimen: 14 bewaard
  map = path.join(d, 'k14'); fs.mkdirSync(map, { mode: 0o700 });
  for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(map, '2026-09-' + String(i).padStart(2, '0') + '.json'), '{"datum":"x","stappen":{}}');
  klok = { datum: '2026-11-09', uur: 1, min: 0 };
  x = maakKeten(map, [stap('a', { start_na: [1, 0] })]); await tikTot(x.k, 2);
  toets('opruimen: de 14 nieuwste staatbestanden blijven', fs.readdirSync(map).filter(n => /\.json$/.test(n)).length === 14 && fs.existsSync(path.join(map, '2026-11-09.json')));
  let fout1 = null; try { K.maak({ staatMap: map, stappen: [stap('a', { na: ['b'] }), stap('b')], ams: () => klok }); } catch (e) { fout1 = e.message; }
  toets('stap die op een latere of onbekende stap wacht: geweigerd', /wacht op onbekende/.test(fout1 || ''), fout1);

  // 7b. 2B09 (Fable-review sb2-nacht M1): een leesfout op het staatbestand is geen "geen staat". Alleen ENOENT begint vers; EIO/EACCES of
  // kapotte JSON = tik overslaan, één logregel; een uitkomst die niet in de staat kon, wordt bij de volgende leesbare tik alsnog geschreven;
  // ná het einde één box-rij (ook na een herstart niet opnieuw).
  const echtRead = fs.readFileSync; let kapotPad = null;
  fs.readFileSync = function (p) { if (kapotPad && String(p) === kapotPad) { const e = new Error('EIO: i/o error, read'); e.code = 'EIO'; throw e; } return echtRead.apply(fs, arguments); };
  try {
    klok = { datum: '2026-11-10', uur: 1, min: 0 }; map = path.join(d, 'k15');
    const pad15 = path.join(map, '2026-11-10.json');
    x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { na: ['a'] })]);
    await tikTot(x.k); toets('2B09: a klaar vóór de leesfout', stand(x.k, 'a') === 'klaar' && teller.a === 1, x.k._lees(klok.datum));
    kapotPad = pad15; vooruit(1); r = await tikTot(x.k, 3);
    toets('2B09: EIO vóór 07:40 → a loopt niet nog eens, tik overgeslagen', teller.a === 1 && teller.b === 0 && r && r.wacht === 'staat onleesbaar', [teller, r]);
    toets('2B09: één logregel staat=onleesbaar code=EIO (niet elke tik)', x.log.filter(l => /staat=onleesbaar.*code=EIO/.test(l)).length === 1, x.log);
    const inf15 = x.k.info();
    toets('2B09: info() blijft antwoorden (lopend 0, onleesbaar EIO)', inf15.lopend === 0 && inf15.onleesbaar === 'EIO', inf15);
    kapotPad = null; r = await tikTot(x.k, 2);
    toets('2B09: weer leesbaar → b loopt, a niet opnieuw, afgesloten', teller.a === 1 && teller.b === 1 && x.hart.length === 1, [teller, x.log]);
    // leesfout precies bij het wegschrijven van de uitkomst (rond)
    klok = { datum: '2026-11-11', uur: 1, min: 0 }; map = path.join(d, 'k16');
    const pad16 = path.join(map, '2026-11-11.json');
    x = maakKeten(map, [stap('a', { start_na: [1, 0], doe: async () => { teller.a++; kapotPad = pad16; return { ok: true }; } }), stap('b', { na: ['a'] })]);
    await tikTot(x.k, 3);
    toets('2B09: uitkomst niet weg te schrijven → geen nieuwe start', teller.a === 1 && teller.b === 0, teller);
    kapotPad = null; await tikTot(x.k);
    toets('2B09: volgende leesbare tik schrijft de uitkomst alsnog (a klaar, één keer)', stand(x.k, 'a') === 'klaar' && teller.a === 1, x.k._lees(klok.datum));
    await tikTot(x.k, 2);
    toets('2B09: daarna gewoon door (b), afgesloten', teller.b === 1 && x.hart.length === 1, [teller, x.log]);
    // kapotte JSON: ook geen verse start
    klok = { datum: '2026-11-12', uur: 1, min: 0 }; map = path.join(d, 'k17');
    x = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { start_na: [1, 0] })]);
    await tikTot(x.k); fs.writeFileSync(path.join(map, '2026-11-12.json'), '{"datum":"2026-11-12","stap');
    r = await tikTot(x.k, 2);
    toets('2B09: kapotte JSON → geen verse keten (a niet nog eens), logregel code=json', teller.a === 1 && teller.b === 0 && r && r.wacht === 'staat onleesbaar' && x.log.some(l => /staat=onleesbaar.*code=json/.test(l)), [teller, x.log]);
    // ná het einde: één box-rij, ook na een herstart (nieuw proces, zelfde map) niet nog eens
    zet(7, 45); r = await tikTot(x.k, 2);
    toets('2B09: na 07:40 met onleesbare staat → één box-rij met de oorzaak', x.box.length === 1 && x.box[0].meld.length === 1 && /onleesbaar \(json\)/.test(x.box[0].meld[0].reden) && r && r.wacht === 'staat onleesbaar', [x.box, r]);
    const y = maakKeten(map, [stap('a', { start_na: [1, 0] }), stap('b', { start_na: [1, 0] })]);
    await tikTot(y.k, 2);
    toets('2B09: herstart na 07:40 → geen tweede box-rij (grondwet 10)', y.box.length === 0 && teller.a === 0 && fs.existsSync(path.join(map, '2026-11-12.onleesbaar')), y.box);
    // review MOET 1: een uitgestelde uitkomst van gisteren (bestand blijft kapot) blokkeert de nacht van vandaag niet
    klok = { datum: '2026-11-13', uur: 1, min: 0 }; map = path.join(d, 'k18');
    const pad18 = path.join(map, '2026-11-13.json');
    x = maakKeten(map, [stap('a', { start_na: [1, 0], doe: async () => { teller.a++; kapotPad = pad18; return { ok: true }; } })]);
    await tikTot(x.k, 2);
    klok = { datum: '2026-11-14', uur: 1, min: 0 }; vooruit(1440); await tikTot(x.k, 2);
    toets('2B09: uitgesteld van gisteren blokkeert vandaag niet (a draait op 14-11), logregel vervallen', teller.a === 2 && stand(x.k, 'a') === 'klaar' && x.log.some(l => /uitgesteld vervallen datum=2026-11-13/.test(l)), [teller, x.log]);
    kapotPad = null;
    // review MOET 2: mislukte box-rij telt niet als gemeld; volgende tik opnieuw, daarna niet meer
    klok = { datum: '2026-11-15', uur: 7, min: 45 }; map = path.join(d, 'k19'); fs.mkdirSync(map, { mode: 0o700 });
    fs.writeFileSync(path.join(map, '2026-11-15.json'), 'kapot');
    let boxPoging = 0;
    x = maakKeten(map, [stap('a', { start_na: [1, 0] })], { boxRij: (s) => { boxPoging++; if (boxPoging === 1) throw new Error('box dicht'); x.box.push(s); } });
    await tikTot(x.k);
    toets('2B09: box-rij mislukt → geen merkbestand', boxPoging === 1 && x.box.length === 0 && !fs.existsSync(path.join(map, '2026-11-15.onleesbaar')), boxPoging);
    await tikTot(x.k, 3);
    toets('2B09: volgende tik meldt alsnog, daarna niet meer', boxPoging === 2 && x.box.length === 1 && fs.existsSync(path.join(map, '2026-11-15.onleesbaar')), boxPoging);
  } finally { fs.readFileSync = echtRead; }

  // 8. n8nKlaar met een nep-API
  const a = { datum: '2026-10-29', uur: 5, min: 50 };
  const amsVan = (iso) => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(iso); return m ? { datum: m[1], uur: +m[2], min: +m[3] } : null; };   // nep: ISO = NL-tijd
  function api(runs, actief, lopend) {
    return async (p) => {
      if (/^\/workflows\//.test(p)) return { active: actief !== false };
      if (/status=running/.test(p)) return { data: lopend || [] };
      return { data: runs };
    };
  }
  const W = [{ id: 'w1', naam: 'raw_input', vanaf: [5, 0] }];
  const af = (start, extra) => Object.assign({ status: 'success', mode: 'trigger', startedAt: start, stoppedAt: start }, extra || {});
  let k8 = await K.n8nKlaar(W, api([af('2026-10-29T05:00:31')]), a, amsVan, () => false);
  toets('n8nKlaar: run van vandaag na 05:00 afgerond = klaar', k8.klaar === true, k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-28T05:00:31')]), a, amsVan, () => false);
  toets('n8nKlaar: alleen een run van gisteren = niet klaar', k8.klaar === false, k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-29T04:59:00')]), a, amsVan, () => false);
  toets('n8nKlaar: run vóór het uur = niet klaar', k8.klaar === false, k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-29T05:00:31', { mode: 'manual' })]), a, amsVan, () => false);
  toets('n8nKlaar: proefrun (manual) telt niet', k8.klaar === false, k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-29T05:00:31', { status: 'error' })]), a, amsVan, () => false);
  toets('n8nKlaar: mislukte run is ook afgerond', k8.klaar === true, k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-29T05:00:31')], true, [{ status: 'running' }]), a, amsVan, () => false);
  toets('n8nKlaar: een lopende run = niet klaar', k8.klaar === false && /loopt/.test(k8.reden), k8);
  k8 = await K.n8nKlaar(W, api([{ status: 'running', startedAt: '2026-10-29T05:00:31' }]), a, amsVan, () => false);
  toets('n8nKlaar: run zonder stoppedAt = niet klaar', k8.klaar === false, k8);
  k8 = await K.n8nKlaar(W, api([], false), a, amsVan, () => false);
  toets('n8nKlaar: inactieve workflow telt als klaar, met notitie', k8.klaar === true && /inactief/.test(k8.notitie), k8);
  k8 = await K.n8nKlaar(W, api([af('2026-10-29T05:00:31')]), a, amsVan, () => true);
  toets('n8nKlaar: lopende pod-beurt in de nachtrij = niet klaar', k8.klaar === false && /pod-beurt/.test(k8.reden), k8);
  k8 = await K.n8nKlaar(W, async () => { throw new Error('n8n http 401'); }, a, amsVan, () => false);
  toets('n8nKlaar: n8n niet te lezen = wachten (geen klaar)', k8.klaar === false && /niet te lezen/.test(k8.reden), k8);

  // 9. ECHTE herstart: een node-proces draait de keten met een echte kindstap (sleep), wordt met SIGKILL gedood terwijl het kind doorleeft
  const echt = path.join(d, 'echt'); fs.mkdirSync(echt, { mode: 0o700 });
  const prog = path.join(d, 'keten-proces.js');
  fs.writeFileSync(prog, `
const K = require(${JSON.stringify(path.resolve('nachtketen.js'))}), { spawn } = require('child_process');
const slaap = process.argv[2];
const k = K.maak({ staatMap: ${JSON.stringify(echt)}, ams: () => ({ datum: '2026-11-10', uur: 2, min: 0 }), herhaalNaMs: 0,
  stappen: [{ naam: 'kind', pogingen: 2, start_na: [1, 0], doe: (ctx) => new Promise((res) => {
    const c = spawn('sleep', [slaap], { stdio: 'ignore' }); ctx.opSpawn(c.pid);
    c.on('exit', (code) => res({ ok: code === 0 })); }) }, { naam: 'na', na: ['kind'], doe: async () => ({ ok: true }) }] });
(async () => { for (let i = 0; i < 40; i++) { await k.tik(); await new Promise(r => setTimeout(r, 100)); } })();
`);
  const p1 = spawn(process.execPath, [prog, '30'], { stdio: 'ignore' });
  let st1 = null;
  for (let i = 0; i < 50 && !(st1 && st1.stappen.kind && st1.stappen.kind.pid); i++) { await wacht(100); try { st1 = JSON.parse(fs.readFileSync(path.join(echt, '2026-11-10.json'), 'utf8')); } catch (e) {} }
  const kindPid = st1 && st1.stappen.kind && st1.stappen.kind.pid;
  toets('echt: stempel bezig met pid + starttijd van het kind', !!kindPid && !!st1.stappen.kind.pid_start && st1.stappen.kind.stand === 'bezig', st1);
  process.kill(p1.pid, 'SIGKILL'); await wacht(300);
  toets('echt: na SIGKILL van de keten leeft het kind door (wees)', K.procLeeft(kindPid, st1.stappen.kind.pid_start, st1.stappen.kind.boot));
  const p2 = spawn(process.execPath, [prog, '0'], { stdio: 'ignore' });
  await wacht(1200);
  let st2 = JSON.parse(fs.readFileSync(path.join(echt, '2026-11-10.json'), 'utf8'));
  toets('echt: nieuwe keten wacht op de levende wees (geen tweede kind)', st2.stappen.kind.stand === 'bezig' && st2.stappen.kind.pid === kindPid && !st2.stappen.na, st2);
  process.kill(kindPid, 'SIGKILL');
  for (let i = 0; i < 40; i++) { await wacht(100); st2 = JSON.parse(fs.readFileSync(path.join(echt, '2026-11-10.json'), 'utf8')); if (st2.afgesloten) break; }
  toets('echt: wees weg → één herhaling (poging 2) en de keten loopt af', st2.stappen.kind.stand === 'klaar' && st2.stappen.kind.poging === 2 && st2.stappen.na.stand === 'klaar' && !!st2.afgesloten, st2);
  try { process.kill(p2.pid, 'SIGKILL'); } catch (e) {}

  // 10. R6: dagronde en veeg onthouden hun datum op schijf; doe() zonder venster
  const nr = path.join(d, 'socev-run'); const nrLog = path.join(d, 'run.log');
  fs.writeFileSync(nr, '#!/usr/bin/env bash\necho "$*" >> ' + nrLog + '\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n', { mode: 0o755 });
  const sb = path.join(d, 'klokken', 'x.json');
  const mk = () => N.maakDagRonde({ naam: 'xx', venster: { van: [3, 30], tot: [4, 0] }, socevRun: nr, argv: ['true'], staatBestand: sb, pogingen: 2 });
  let dr = mk();
  let u = await dr.tik({ ams: { datum: '2026-10-29', uur: 3, min: 30 } });
  toets('dagronde: ronde in het venster', u && u.exit === 0);
  dr = mk();   // "herstart"
  toets('dagronde R6: na een herstart geen tweede ronde (datum op schijf)', (await dr.tik({ ams: { datum: '2026-10-29', uur: 3, min: 35 } })) === null && (fs.statSync(sb).mode & 0o777) === 0o600);
  u = await dr.doe({ ams: { datum: '2026-10-29', uur: 5, min: 0 } });
  toets('dagronde doe: al gedaan vandaag', u && u.al_gedaan === true, u);
  let pids = [];
  u = await dr.doe({ ams: { datum: '2026-10-30', uur: 5, min: 0 }, opSpawn: (p) => pids.push(p) });
  toets('dagronde doe: buiten het venster, met opSpawn', u && u.exit === 0 && pids.length === 1, [u, pids]);
  toets('dagronde: oude tik daarna stil (zelfde stempel, vlag-uit-richting)', (await mk().tik({ ams: { datum: '2026-10-30', uur: 3, min: 40 } })) === null);
  const vb = path.join(d, 'klokken', 'veeg.json');
  fs.writeFileSync(path.join(d, 'veeg-run'), '#!/usr/bin/env bash\nif [ "$1" = "--veeg" ]; then echo \'{"opgeveegd": 0}\'; exit 0; fi\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n', { mode: 0o755 });
  let vg = N.maakVeeg({ socevRun: path.join(d, 'veeg-run'), staatBestand: vb });
  u = await vg.tik({ ams: { datum: '2026-10-29', uur: 3, min: 50 } });
  toets('veeg: ronde in het venster', u && u.exit === 0, u);
  vg = N.maakVeeg({ socevRun: path.join(d, 'veeg-run'), staatBestand: vb });
  toets('veeg R6: na een herstart geen tweede ronde', (await vg.tik({ ams: { datum: '2026-10-29', uur: 4, min: 0 } })) === null);
  toets('veeg doe: al gedaan', ((await vg.doe({ ams: { datum: '2026-10-29', uur: 5, min: 0 } })) || {}).al_gedaan === true);
  // halve ronde (herstart midden in): datum op schijf maar geen uitkomst van vandaag → doe draait opnieuw
  fs.writeFileSync(vb, JSON.stringify({ datum: '2026-10-31', laatste: { datum: '2026-10-30', exit: 0 } }));
  vg = N.maakVeeg({ socevRun: path.join(d, 'veeg-run'), staatBestand: vb });
  u = await vg.doe({ ams: { datum: '2026-10-31', uur: 5, min: 0 } });
  toets('veeg doe na een onderbroken ronde: draait opnieuw', u && u.exit === 0 && !u.al_gedaan, u);

  // 11. sb2-nacht keten-ingang (MOET 4)
  const s2 = path.join(d, 'sb2'); fs.mkdirSync(path.join(s2, 'src'), { recursive: true }); fs.mkdirSync(path.join(s2, 'mf'));
  fs.writeFileSync(path.join(s2, 'src', 'linter.py'), 'import json\nprint(json.dumps({"pagina\'s": 1}))\n');
  fs.writeFileSync(path.join(s2, 'src', 'manifest.py'), 'import json,sys\na=sys.argv[1:]\nif a[0]=="maak":\n    open(a[a.index("--uit")+1],"w").write("x")\n    print(json.dumps({"bestanden": 5}))\nelse:\n    print("verschillen: 0 (verwacht 0, onverwacht 0)")\n');
  const sn = N.maak({ staatMap: path.join(s2, 'staat'), manifestMap: path.join(s2, 'mf'), socevRun: nr, sb2Src: path.join(s2, 'src'), vault: d });
  toets('sb2-nacht: zonder keten buiten het venster niets', (await sn.tik({ ams: { datum: '2026-10-29', uur: 4, min: 0 } })) === null);
  pids = [];
  u = await sn.tik({ ams: { datum: '2026-10-29', uur: 4, min: 0 }, keten: true, ovisNacht: true, opSpawn: (p) => pids.push(p) });
  toets('sb2-nacht keten: buiten het venster, OVIS-toets genegeerd, opSpawn per kind', u && u.ok === true && pids.length >= 2, [u, pids]);
  u = await sn.tik({ ams: { datum: '2026-10-29', uur: 4, min: 5 }, keten: true });
  toets('sb2-nacht keten: geslaagd vandaag = al_gedaan', u && u.al_gedaan === true && u.ok === true, u);
  const sp = path.join(s2, 'staat', 'staat.json');
  const sj = JSON.parse(fs.readFileSync(sp, 'utf8')); sj.datum = '2026-10-30'; sj.bezig = new Date().toISOString(); fs.writeFileSync(sp, JSON.stringify(sj));
  toets('sb2-nacht oud: datum gezet (ook met bezig) = geen ronde', (await sn.tik({ ams: { datum: '2026-10-30', uur: 2, min: 5 } })) === null);
  u = await sn.tik({ ams: { datum: '2026-10-30', uur: 4, min: 0 }, keten: true });
  toets('sb2-nacht keten: bezig van een onderbroken ronde = opnieuw (niet al_gedaan)', u && !u.al_gedaan && u.ok === true, u);
  u = await sn.tik({ ams: { datum: '2026-10-31', uur: 4, min: 0 }, keten: true, onderhoud: true });
  toets('sb2-nacht keten: onderhoud = overgeslagen (de keten wacht)', u && u.overgeslagen === 'onderhoud', u);

  // 12. koppeling in server.js en uitrol.sh
  const sv = require(require('path').resolve('test/server-bron.js')).plat(), ur = fs.readFileSync('uitrol.sh', 'utf8');
  toets('server.js: oude klokken zwijgen met de vlag (6 tikken + secondbrain + ovisTik)', (sv.match(/if \(nachtketenActief\(\)\) return;   \/\/ wv1868/g) || []).length === 6 && /!nachtketenActief\(\)\) secondbrain\.nacht\(/.test(sv) && /const keten = nachtketenActief\(\);/.test(sv));
  toets('server.js: vlag NACHTKETEN=uit wint, aan.json standaard uit', /process\.env\.NACHTKETEN === 'uit'\) return false/.test(sv) && /j\.aan === true/.test(sv));
  toets('server.js: keten tikt elke minuut, alleen echt + primair + vlag', /if \(!nachtketen \|\| !SERVER_ECHT \|\| !rolPrimair\(\) \|\| !nachtketenAan\(\)\) return;/.test(sv) && /nachtketenTik\(\); \}, 60000\)/.test(sv));
  toets('server.js: keten wacht 10 min onafgebroken primair (wv3169)', /const NACHTKETEN_RUST_MS = 10 \* 60 \* 1000;/.test(sv) && /!NK_MOD\.rolRustig\(rol\.rol, rol\.sinds_rol, Date\.now\(\), NACHTKETEN_RUST_MS\)\) return;/.test(sv));
  {
    const R = 10 * 60000, t = Date.parse('2026-11-16T04:32:24Z');
    toets('rolRustig: 5 min primair = geen stap (wv3169)', K.rolRustig('primair', t, t + 5 * 60000, R) === false);
    toets('rolRustig: 11 min primair = stap (wv3169)', K.rolRustig('primair', t, t + 11 * 60000, R) === true);
    toets('rolRustig: precies 10 min = stap', K.rolRustig('primair', t, t + R, R) === true);
    toets('rolRustig: passief (ook lang) = geen stap', K.rolRustig('passief', t, t + 60 * 60000, R) === false);
    toets('rolRustig: geen sinds_rol = geen stap', K.rolRustig('primair', undefined, t, R) === false && K.rolRustig('primair', NaN, t, R) === false);
  }
  toets('server.js: geen nieuwe stap tijdens een wachtende uitrol', /magStarten: function \(\) \{ return !uitrolWacht\(\)\.wacht; \}/.test(sv));
  toets('server.js: /health.nachtketen', /nachtketen: typeof nachtketenInfo === 'function' \? nachtketenInfo\(\)/.test(sv));
  toets('server.js: R6-staatbestand voor veeg en de zeven dagrondes (wv1430: + sb2-steekwoorden; wv1963: + sb2-proefloper; wv2016: + maandklok herstelproef; wv2041: + uitwijk-cred; wv2273: + shopper-proactief, buiten de keten; wv3113: + ovis-nza-wachter, buiten de keten; wv3295: + vaultzoek, buiten de keten; wv3893: + uitwijk-sleutelkopie)', (sv.match(/staatBestand: path\.join\(KLOKKEN_DIR/g) || []).length === 13);
  toets('server.js: sb2-proefloper alleen met de schakelaar, ná intake-publicatie, meldt zelf (socev-run + script) (wv1963)', /naam: 'sb2-proefloper', start_na: \[2, 45\], na: \['intake-publicatie', 'sb2-synapsen'\], limiet_min: 7, pogingen: 2, meldtZelf: true/.test(sv) && /if \(!sb2ProefloperAan\(\)\) return \{ ok: true, al_gedaan: true/.test(sv) && /\/proefloper\.py', 'ronde'\]/.test(sv) && /sb2_proeven: typeof sb2ProevenInfo === 'function'/.test(sv));
  toets('server.js: sb2-steekwoorden alleen met de schakelaar, ná deadlines en zoekleer, vangnet 06:40, sw.py nacht onder --grendel', /naam: 'sb2-steekwoorden', start_na: \[5, 0\], na: \['ovis-deadlines', 'sb2-zoekleer'\]/.test(sv) && /if \(!sb2SteekwoordenAan\(\)\) return \{ ok: true, al_gedaan: true/.test(sv) && /\/sw\.py', 'nacht', '--vault', VAULT, '--grendel', OVIS_LOCK\]/.test(sv));
  toets('server.js: OVIS-nacht in de keten met --buiten-venster', /buitenVenster: true, opSpawn: ctx\.opSpawn/.test(sv) && /opt\.buitenVenster \? \['--buiten-venster'\]/.test(sv));
  toets('server.js: zoeken wacht op raw_input, Teams en WhatsApp-consolidatie, vangnet 06:40 onvolledig', /\[NACHT_N8N\.rawInput, NACHT_N8N\.teams, NACHT_N8N\.whatsapp\], \[6, 40\], true\)/.test(sv));
  toets('uitrol.sh: wachtsom telt nachtketen.lopend', /int\(k\.get\("lopend",0\)\)/.test(ur) && /k=j\.get\("nachtketen"\)/.test(ur));
  toets('uitrol.sh: nachtketen.js in RELEASE_OPTIONEEL', /RELEASE_OPTIONEEL="[^"]*\bnachtketen\.js\b/.test(ur));

  // 12b. wv2526: avgSpiegelRonde uit server.js als echt kindproces (nepscript): exit 0 met uitvoer, exit 1, tijdslimiet met kleinkind
  {
    const vm = require('vm');
    const b = sv.indexOf('const AVG_SPIEGEL_SCRIPT'), e = sv.indexOf('\n// ── Nachtketen', b);
    toets('avg-spiegel: knipsel gevonden in server.js', b > 0 && e > b);
    const nep = path.join(d, 'avg-nep.py');
    const knip = sv.slice(b, e).replace("'/opt/data/mk-scripts/avg-spiegel/spiegel.py'", JSON.stringify(nep)).replace("'/opt/data/scripts-staat/avg-spiegel/laatste.jsonl'", JSON.stringify(path.join(d, 'avg-staat', 'laatste.jsonl'))).replace('AVG_SPIEGEL_MAX_S = 240', 'AVG_SPIEGEL_MAX_S = 1') + '\n;({ avgSpiegelRonde });';
    const boxRijen = []; let boxLukt = true;   // wv3399: nep-box (ovisBoxRij) en nepklok
    const mk = () => vm.runInContext(knip, vm.createContext({ fs: fs, path: path, spawn: require('child_process').spawn, process: process, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, String: String, Array: Array, Date: Date, Promise: Promise,
      ovisAms: () => ({ klok: '2026-11-19 04:00' }), ovisBoxRij: (t) => { if (!boxLukt) return false; boxRijen.push(t); return true; } })).avgSpiegelRonde;
    let pids = [];
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"praktijk":"tolgaarde","ok":True,"commit":"abc1234","overgeslagen":[]}))\nprint(json.dumps({"praktijk":"groenhouten","ok":True,"overgeslagen":[{"bestand":"x","reden":"y"}]}))\nsys.exit(0)\n');
    let r = await mk()({ opSpawn: (pid) => pids.push(pid) });
    toets('avg-spiegel: exit 0 → ok met stand per praktijk en opSpawn', r.ok === true && r.detail.praktijken.tolgaarde === 'gepusht abc1234' && r.detail.praktijken.groenhouten === 'gelijk, 1 niet mee' && pids.length === 1, r);
    // wv3399 (B13): niet mee = één box-rij, niet elke nacht opnieuw; mislukte box = morgen opnieuw; lege lijst = stil
    toets('avg-spiegel: niet mee → één box-rij [log] met bestand en reden (wv3399)', r.detail.niet_mee_gemeld === true && boxRijen.length === 1 && /^\n## \[log\] 2026-11-19 04:00 — AVG-spiegel: 1 bestand\(en\) niet naar GitHub/.test(boxRijen[0]) && /groenhouten: x \(y\)/.test(boxRijen[0]), [r.detail, boxRijen]);
    r = await mk()({});
    toets('avg-spiegel: zelfde lijst de volgende nacht → geen nieuwe rij (grondwet 10)', r.ok === true && r.detail.niet_mee_gemeld === false && boxRijen.length === 1, [r.detail, boxRijen.length]);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"praktijk":"groenhouten","ok":True,"overgeslagen":[{"bestand":"x","reden":"y"},{"bestand":"scan.pdf","reden":"geen leesbare tekst"}]}))\n');
    boxLukt = false; r = await mk()({});
    toets('avg-spiegel: box lukt niet → null, vingerafdruk niet bijgewerkt', r.ok === true && r.detail.niet_mee_gemeld === null && boxRijen.length === 1, r.detail);
    boxLukt = true; r = await mk()({});
    toets('avg-spiegel: daarna wél → nieuwe rij met beide bestanden', r.detail.niet_mee_gemeld === true && boxRijen.length === 2 && /2 bestand\(en\)/.test(boxRijen[1]) && /scan\.pdf/.test(boxRijen[1]), [r.detail, boxRijen[1]]);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"praktijk":"groenhouten","ok":True,"overgeslagen":[]}))\n');
    r = await mk()({});
    toets('avg-spiegel: lege lijst → geen rij', r.detail.niet_mee_gemeld === false && boxRijen.length === 2, r.detail);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"ok":True,"overgeslagen":"onderhoudsstand"}))\n');
    r = await mk()({});
    toets('avg-spiegel: onderhoudsstand → geen vergelijking', r.ok === true && r.detail.niet_mee_gemeld === undefined && boxRijen.length === 2, r.detail);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"praktijk":"tolgaarde","ok":True,"commit":"abc1234","overgeslagen":[]}))\nprint(json.dumps({"praktijk":"groenhouten","ok":True,"overgeslagen":[{"bestand":"x","reden":"y"}]}))\nsys.exit(0)\n');
    const um = fs.statSync(path.join(d, 'avg-staat', 'laatste.jsonl')).mode & 0o777, mm = fs.statSync(path.join(d, 'avg-staat')).mode & 0o777;
    toets('avg-spiegel: uitvoer in een bestand 0600 in een map 0700 (geen pipe: wees na herstart zonder EPIPE)', um === 0o600 && mm === 0o700, [um.toString(8), mm.toString(8)]);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"praktijk":"tolgaarde","ok":False,"fout":"git push: geweigerd"}))\nsys.exit(1)\n');
    r = await mk()({});
    toets('avg-spiegel: exit 1 → ok false, reden exit 1, fout per praktijk', r.ok === false && r.reden === 'exit 1' && /^fout: git push/.test(r.detail.praktijken.tolgaarde), r);
    const kk = path.join(d, 'avg-kleinkind.pid');
    fs.writeFileSync(nep, 'import subprocess,time\np=subprocess.Popen(["sleep","30"])\nopen(' + JSON.stringify(kk) + ',"w").write(str(p.pid))\ntime.sleep(30)\n');
    const t0 = Date.now(); r = await mk()({});
    let kpid = 0; try { kpid = Number(fs.readFileSync(kk, 'utf8')); } catch (x) {}
    await wacht(200);
    let kleinLeeft = false; try { const st = fs.readFileSync('/proc/' + kpid + '/stat', 'utf8'); kleinLeeft = !/\) Z /.test(st); } catch (x) {}
    toets('avg-spiegel: tijdslimiet → ok false (tijdslimiet), hele procesgroep weg (ook het kleinkind)', r.ok === false && /^tijdslimiet/.test(r.reden) && Date.now() - t0 < 10000 && kpid > 1 && !kleinLeeft, [r, kpid, kleinLeeft]);
    fs.unlinkSync(nep);
    r = await mk()({});
    toets('avg-spiegel: script weg → al_gedaan (niet in deze pod)', r.ok === true && r.al_gedaan === true, r);
    toets('server.js: avg-spiegel in de keten om 04:00, kindstap, meldt via de keten (meldtZelf false) (wv2526)', /naam: 'avg-spiegel', start_na: \[4, 0\], limiet_min: 5, pogingen: 2, meldtZelf: false, doe: function \(ctx\) \{ return avgSpiegelRonde\(ctx\); \}/.test(sv) && !/naam: 'avg-spiegel'[^\n]*inProces/.test(sv));
  }

  // 12d. wv4178: werkbomenOpruimRonde uit server.js als echt kindproces (nepscript): nieuw overgeslagen → één box-rij en register om;
  // box mislukt → register blijft; niets nieuw → geen rij; exit 1, tijdslimiet, script weg
  {
    const vm = require('vm');
    const b = sv.indexOf('const WBO_SCRIPT'), e = sv.indexOf('\n// ── Takeout-wachter', b);
    toets('werkbomen-opruim: knipsel gevonden in server.js', b > 0 && e > b);
    const nep = path.join(d, 'wbo-nep.py'), st = path.join(d, 'wbo-staat');
    const knip = sv.slice(b, e).replace("'/opt/data/mk-scripts/werkbomen-opruim/opruim.py'", JSON.stringify(nep)).replace("'/opt/data/scripts-staat/werkbomen-opruim'", JSON.stringify(st)).replace('WBO_MAX_S = 540', 'WBO_MAX_S = 1') + '\n;({ werkbomenOpruimRonde });';
    const boxen = []; let lukt = true;
    const mk = () => vm.runInContext(knip, vm.createContext({ fs: fs, path: path, spawn: require('child_process').spawn, process: process, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, String: String, Array: Array, Date: Date, Promise: Promise, Math: Math,
      ovisAms: () => ({ klok: '2026-11-28 04:25' }), ovisBoxRij: (t) => { if (!lukt) return false; boxen.push(t); return true; } })).werkbomenOpruimRonde;
    const nepUit = (n) => fs.writeFileSync(nep, 'import json,sys,os\nst=sys.argv[sys.argv.index("--staat")+1]\nopen(os.path.join(st,"gemeld.nieuw.json"),"w").write("[]")\nprint(json.dumps({"ok":True,"weg":3,"takken_weg":5,"overgeslagen":2,"overgeslagen_nieuw":' + n + ',"vrij_gekomen_mb":12,"nieuw_voorbeeld":["wt-wv1-x: niet gemerged in origin/main"]}))\n');
    nepUit(1); let pids = [];
    let r = await mk()({ opSpawn: (pid) => pids.push(pid) });
    toets('werkbomen-opruim: nieuw overgeslagen → ok, één box-rij #werkbomen-opruim, register om, opSpawn', r.ok === true && r.detail.box === true && r.detail.weg === 3 && boxen.length === 1 && /#werkbomen-opruim/.test(boxen[0]) && /^\n## \[log\] 2026-11-28 04:25 — /.test(boxen[0]) && fs.existsSync(path.join(st, 'gemeld.json')) && pids.length === 1, [r, boxen]);
    fs.unlinkSync(path.join(st, 'gemeld.json')); lukt = false;
    r = await mk()({});
    toets('werkbomen-opruim: box-rij mislukt → register blijft oud (morgen opnieuw)', r.ok === true && r.detail.box === null && !fs.existsSync(path.join(st, 'gemeld.json')), r);
    lukt = true; nepUit(0);
    r = await mk()({});
    toets('werkbomen-opruim: niets nieuw → geen rij, register om', r.ok === true && r.detail.box === false && boxen.length === 1 && fs.existsSync(path.join(st, 'gemeld.json')), r);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"ok":False,"fout":"RuntimeError: databank"}))\nsys.exit(1)\n');
    r = await mk()({});
    toets('werkbomen-opruim: exit 1 → ok false met de fout in de reden', r.ok === false && /^exit 1 \(RuntimeError: databank/.test(r.reden), r);
    fs.writeFileSync(nep, 'import time\ntime.sleep(30)\n');
    const t0 = Date.now(); r = await mk()({});
    toets('werkbomen-opruim: tijdslimiet → ok false (tijdslimiet)', r.ok === false && /^tijdslimiet/.test(r.reden) && Date.now() - t0 < 10000, r);
    fs.unlinkSync(nep);
    r = await mk()({});
    toets('werkbomen-opruim: script weg → al_gedaan', r.ok === true && r.al_gedaan === true, r);
    toets('server.js: werkbomen-opruim in de keten om 04:25, kindstap, meldt via de keten (meldtZelf false) (wv4178)', /naam: 'werkbomen-opruim', start_na: \[4, 25\], limiet_min: 11, pogingen: 2, meldtZelf: false, doe: function \(ctx\) \{ return werkbomenOpruimRonde\(ctx\); \}/.test(sv) && !/naam: 'werkbomen-opruim'[^\n]*inProces/.test(sv));
  }

  // 12d. wv4110: mailStemProfielRonde uit server.js als echt kindproces (nepscript): exit 0 met tellingen, schakelaar uit, exit 1, script weg
  {
    const vm = require('vm');
    const b = sv.indexOf('const MAILSTEM_PROFIEL_SCRIPT'), e = sv.indexOf('\n// ── Nachtketen', b);
    toets('mailstem-profiel: knipsel gevonden in server.js', b > 0 && e > b);
    const nep = path.join(d, 'mailstem-nep.py');
    const knip = sv.slice(b, e).replace("'/opt/data/AI_SecondBrain/.claude/skills/mijn-mailstem/profiel.py'", JSON.stringify(nep)).replace('MAILSTEM_PROFIEL_MAX_S = 420', 'MAILSTEM_PROFIEL_MAX_S = 1') + '\n;({ mailStemProfielRonde });';
    const mk = () => vm.runInContext(knip, vm.createContext({ fs: fs, path: path, spawn: require('child_process').spawn, process: process, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, String: String, Array: Array, Date: Date, Promise: Promise, Math: Math })).mailStemProfielRonde;
    let pids = [];
    fs.writeFileSync(nep, 'import json,sys\nprint("<!-- blok -->")\nprint(json.dumps({"adressen":4,"profielen":3,"overlap":1,"luikfout":0,"paginas_gewijzigd":2,"zonder_pagina":1,"fouten":[],"ok":True}))\nsys.exit(0)\n');
    let r = await mk()({ opSpawn: (pid) => pids.push(pid) });
    toets('mailstem-profiel: exit 0 → ok met tellingen (laatste regel) en opSpawn', r.ok === true && r.detail.profielen === 3 && r.detail.overlap === 1 && r.detail.paginas_gewijzigd === 2 && pids.length === 1, r);
    fs.writeFileSync(nep, 'import json\nprint(json.dumps({"ok":True,"al_gedaan":True,"schakelaar":"uit"}))\n');
    r = await mk()({});
    toets('mailstem-profiel: schakelaar uit → al_gedaan', r.ok === true && r.al_gedaan === true, r);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"profielen":0,"fouten":["privé: luik weg"],"ok":False}))\nsys.exit(1)\n');
    r = await mk()({});
    toets('mailstem-profiel: exit 1 → ok false met de fout in de reden', r.ok === false && /^exit 1 \(privé: luik weg/.test(r.reden), r);
    fs.writeFileSync(nep, 'import time\ntime.sleep(30)\n');
    const t0 = Date.now(); r = await mk()({});
    toets('mailstem-profiel: tijdslimiet → ok false (tijdslimiet)', r.ok === false && /^tijdslimiet/.test(r.reden) && Date.now() - t0 < 10000, r);
    fs.unlinkSync(nep);
    r = await mk()({});
    toets('mailstem-profiel: script weg → al_gedaan', r.ok === true && r.al_gedaan === true, r);
    toets('server.js: mailstem-profiel in de keten om 04:45, kindstap, meldt via de keten (wv4110)', /naam: 'mailstem-profiel', start_na: \[4, 45\], limiet_min: 9, pogingen: 2, meldtZelf: false, doe: function \(ctx\) \{ return mailStemProfielRonde\(ctx\); \}/.test(sv));
  }

  // 12c. wv3304: takeoutWachterRonde uit server.js als echt kindproces (nepscript): exit 0 met samenvatting, exit 1 met fout, script weg
  {
    const vm = require('vm');
    const b = sv.indexOf('const TAKEOUT_WACHTER_SCRIPT'), e = sv.indexOf('\n// ── Nachtketen', b);
    toets('takeout-wachter: knipsel gevonden in server.js', b > 0 && e > b);
    const nep = path.join(d, 'takeout-nep.py');
    const knip = sv.slice(b, e).replace("'/opt/data/mk-scripts/takeout-nas/wachter.py'", JSON.stringify(nep)).replace("'/opt/data/scripts-staat/takeout-wachter/laatste.jsonl'", JSON.stringify(path.join(d, 'tw-staat', 'laatste.jsonl'))).replace('TAKEOUT_WACHTER_MAX_S = 300', 'TAKEOUT_WACHTER_MAX_S = 1') + '\n;({ takeoutWachterRonde });';
    const mk = () => vm.runInContext(knip, vm.createContext({ fs: fs, path: path, spawn: require('child_process').spawn, process: process, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, String: String, Array: Array, Date: Date, Promise: Promise, Math: Math })).takeoutWachterRonde;
    let pids = [];
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"ok":True,"opdracht_nieuw":["20261205T101500Z"],"box":2,"kaarten":[],"vrij_bytes":2402286077207,"fouten":[]}))\nsys.exit(0)\n');
    let r = await mk()({ opSpawn: (pid) => pids.push(pid) });
    toets('takeout-wachter: exit 0 → ok met samenvatting en opSpawn', r.ok === true && r.detail.nieuw === 1 && r.detail.box === 2 && r.detail.kaarten === 0 && r.detail.vrij_gb === 2402 && pids.length === 1, r);
    const um = fs.statSync(path.join(d, 'tw-staat', 'laatste.jsonl')).mode & 0o777, mm = fs.statSync(path.join(d, 'tw-staat')).mode & 0o777;
    toets('takeout-wachter: uitvoer in een bestand 0600 in een map 0700', um === 0o600 && mm === 0o700, [um.toString(8), mm.toString(8)]);
    fs.writeFileSync(nep, 'import json,sys\nprint(json.dumps({"ok":False,"fout":"MeetFout: rclone lsjson exit 1"}))\nsys.exit(1)\n');
    r = await mk()({});
    toets('takeout-wachter: exit 1 → ok false met de fout in de reden', r.ok === false && /^exit 1 \(MeetFout: rclone/.test(r.reden), r);
    fs.writeFileSync(nep, 'import time\ntime.sleep(30)\n');
    const t0 = Date.now(); r = await mk()({});
    toets('takeout-wachter: tijdslimiet → ok false (tijdslimiet)', r.ok === false && /^tijdslimiet/.test(r.reden) && Date.now() - t0 < 10000, r);
    fs.unlinkSync(nep);
    r = await mk()({});
    toets('takeout-wachter: script weg → al_gedaan', r.ok === true && r.al_gedaan === true, r);
    toets('server.js: takeout-wachter in de keten om 04:40, kindstap, meldt via de keten (meldtZelf false) (wv3304)', /naam: 'takeout-wachter', start_na: \[4, 40\], limiet_min: 6, pogingen: 2, meldtZelf: false, doe: function \(ctx\) \{ return takeoutWachterRonde\(ctx\); \}/.test(sv) && !/naam: 'takeout-wachter'[^\n]*inProces/.test(sv));
  }

  // 13. het echte keten-blok uit server.js in een vm met nep-objecten: één hele nacht, elke stap roept het juiste object met de juiste vorm
  {
    const vm = require('vm');
    const begin = sv.indexOf('const NACHT_N8N = {'), eind = sv.indexOf('if (nachtketen && SERVER_ECHT) {');
    toets('vm: keten-blok gevonden in server.js', begin > 0 && eind > begin);
    const code = sv.slice(begin, eind) + '\n;({ nachtketen, nachtketenInfo, nachtketenTik, nachtrijPodBezig, nachtAmsVan });';
    const roep = []; let foto5321 = 0;
    let tijd = { datum: '2026-11-11', uur: 0, min: 50 };
    const dag = (naam) => ({ doe: async (c) => { roep.push(naam + ':' + c.ams.datum + ':' + (typeof c.opSpawn)); return { datum: c.ams.datum, exit: 0, ms: 5 }; } });
    const ns = { ovisNacht: null };
    let swAan = false, plAan = false;
    const ctx = vm.createContext({
      require: require, __dirname: process.cwd(), path: path, fs: fs, console: console, Date: Date, Promise: Promise, Object: Object, String: String, Number: Number, JSON: JSON, Intl: Intl, isNaN: isNaN, setTimeout: setTimeout,
      NACHTKETEN_DIR: path.join(d, 'vm-keten'), SERVER_ECHT: true, rolPrimair: () => true, nachtketenAan: () => true, rol: { rol: 'primair', sinds_rol: Date.now() - 5 * 60000 },   // wv3169: eerst pas 5 min primair
      logError: (w, e) => roep.push('FOUT ' + w + ' ' + (e && e.message)), schrijfLog: () => {}, nu: () => 'nu',
      ovisAms: () => Object.assign({ klok: tijd.datum + ' ' + String(tijd.uur).padStart(2, '0') + ':' + String(tijd.min).padStart(2, '0') }, tijd),
      ovisStaatLees: () => ({}), ovisLoopt: { nu: null, sinds: 0 }, OVIS_NACHT_MAX_MS: 1200000, ovis: {},
      ovisNachtRonde: async (t, opt) => { roep.push('ovis-nacht:' + t.datum + ':' + opt.buitenVenster + ':' + typeof opt.opSpawn); return { ok: true, nacht: { paginas: 3, blokken: 2, fouten: 0 } }; },
      ovisBiblioRonde: async (t, s) => { roep.push('biblio:' + t.datum + ':' + typeof s); return { ok: true, open: 1, nieuw: 0 }; },
      sb2Nacht: { tik: async (c) => { roep.push('sb2:' + c.ams.datum + ':' + c.keten + ':' + typeof c.onderhoud + ':' + typeof c.opSpawn); return { datum: c.ams.datum, ok: true, linter: { exit: 0 }, manifest: { exit: 0 }, verschil: { totaal: 1 } }; } },
      onderhoud: { stand: () => ({ aan: false }) }, uitrolWacht: () => ({ wacht: false }),
      intakePublicatie: { ronde: async () => { roep.push('publicatie'); return { uit: true }; } },   // wv1869: schakelaar uit = al_gedaan
      intakeVoorstelMaak: () => ({ ronde: async () => { roep.push('voorstel'); return { uit: true }; } }),   // wv1945: schakelaar uit = al_gedaan
      herstelReferentie: { ronde: async (c) => { roep.push('herstelref:' + c.datum + ':' + typeof c.ams); return { ok: true }; } },   // wv1962
      uitwijkCred: { ronde: async (c) => { roep.push('uitwijkcred:' + c.datum); return { ok: true, detail: { uitkomst: 'ongewijzigd' } }; } },   // wv2041
      uitwijkSleutelkopie: { ronde: async (c) => { roep.push('sleutelkopie:' + c.datum); return { ok: true, detail: {} }; } },   // wv3893
      ovisAgenda: dag('agenda'), ovisDeadlines: dag('deadlines'), scriptsVeeg: dag('veeg'), sb2Feitenlijst: dag('feitenlijst'), sb2Zoekindex: dag('zoekindex'), sb2Zoekleer: dag('zoekleer'), sb2Datumcontrole: dag('datumcontrole'), ovisKalender: dag('kalender'), sb2Steekwoorden: dag('steekwoorden'), sb2SteekwoordenAan: () => swAan, sb2Proefloper: dag('proefloper'), sb2ProefloperAan: () => plAan,
      sb2SynapsenAan: () => plAan, sb2SynapsenRonde: async () => { roep.push('synapsen'); return { ok: true, detail: { synapsen: 2 } }; },   // wv2022
      sb2BerichtenAan: () => plAan, sb2BerichtenRonde: async () => { roep.push('berichten'); return { ok: true, detail: {} }; },   // wv2383
      avgSpiegelRonde: async (c) => { roep.push('avg:' + c.datum + ':' + typeof c.opSpawn); return { ok: true, detail: { praktijken: {} } }; },   // wv2526
      takeoutWachterRonde: async (c) => { roep.push('takeout:' + c.datum + ':' + typeof c.opSpawn); return { ok: true, detail: {} }; },   // wv3304
      mailStemProfielRonde: async (c) => { roep.push('mailstem:' + c.datum + ':' + typeof c.opSpawn); return { ok: true, detail: {} }; },   // wv4110
      werkbomenOpruimRonde: async () => ({ ok: true, detail: {} }),   // wv4178 (eigen toets: 12d)
      tripperBoekingenStap: async () => ({ ok: true, detail: {} }),   // wv4334 (eigen toets: test/reis-boekingen.sh)
      appPortieOpruimStap: async (c) => { roep.push('portie:' + c.datum); return { ok: true, detail: { weg: 0 } }; },
      deadlineVerlopenStap: async (c) => { roep.push('dlverlopen:' + c.datum); return { ok: true, detail: { verplaatst: 1 } }; },   // wv4717 (03:50 ná ovis-deadlines; eigen toets: test/deadline-lijstje.sh)   // wv4506 (05:10; eigen toets: test/briefing-punten.test.js)
      preventorNacht: async (c) => { foto5321++; roep.push('preventor:' + c.datum); return { ok: true, detail: {} }; },   // wv5315 (06:55 ná apps-editie), wv5334: verzamelen, wachtende foto's (wv5321) en het advies; eigen toetsen: test/preventor*.test.js
      mlStraatNacht: { start: async () => { roep.push('mlstraat'); return { ok: true, detail: { gestart: true } }; }, uitslag: async (c) => { roep.push('mlstraatuit:' + c.datum); return { ok: true, detail: {} }; } },   // wv5127
      loketOchtendEditie: async (c) => { roep.push('apps:' + c.datum); return { ok: true, detail: { regels: 0 } }; },   // wv3815
      appBriefingRustStap: async (c) => { roep.push('rust:' + c.datum); return { ok: true, detail: { lopend: 1 } }; },   // wv3940
      gezondheidWeekStap: async (c) => { roep.push('gezondheid:' + c.datum); return { ok: true, detail: { afwijkingen: 0, nieuw: 0 } }; },   // wv3936
      ghawaOchtendStap: async (c) => { roep.push('ghawa:' + c.datum); return { ok: true, detail: { veranderingen: 0 } }; },   // wv3955
      pmaExportStap: async (c) => { roep.push('pmaexport:' + c.datum); return { ok: true, detail: { kaart: null, dicht: 0, regel: false, reden: [] } }; },   // wv4219
      imagineNachtStap: async () => ({ ok: true, al_gedaan: true, detail: { uit: true } }), imagineNachtKaartStap: async () => ({ ok: true, al_gedaan: true }),   // wv4109 (eigen toets: test/imagine-nacht.test.js)
      weerOchtend: { doe: async (c) => { roep.push('weer:' + c.ams.datum + ':' + c.ams.uur + ':' + c.ams.min); return { ok: true, detail: { treffers: [] } }; } },   // wv2389
      promedicoBotsingen: { doe: async (c) => { roep.push('botsingen:' + c.ams.datum + ':' + c.ams.uur + ':' + c.ams.min); return { ok: true, detail: {} }; } },   // wv3145
      contactringen: { doe: async (c) => { roep.push('contactringen:' + c.ams.datum + ':' + c.ams.uur + ':' + c.ams.min); return { ok: true, detail: {} }; } },   // wv2894
      boxArchief: { ronde: async (c) => { roep.push('boxarchief:' + c.datum); return { ok: true, detail: {} }; } },   // wv2902
      systeemoverzicht: { ronde: async (c) => ({ ok: true, detail: {} }) },   // wv4729 (eigen toets: test/systeemoverzicht.sh)
      secondbrain: { nacht: (x) => { roep.push('kaart:' + x); return true; } },
      appSbRpc: async (fn, body) => { roep.push('rpc:' + fn + ':' + body.p_component + ':' + body.p_gemeten_rijen + ':' + body.p_bevindingen); return []; },
      ovisBoxRij: (tekst) => { roep.push('box'); return true; },
      appN8n: async (p) => { roep.push('n8n:' + p.split('?')[0]); if (/^\/workflows\//.test(p)) return { active: true }; if (/status=running/.test(p)) return { data: [] };
        return { data: [{ status: 'success', mode: 'trigger', startedAt: tijd.datum + 'T05:59:00Z', stoppedAt: tijd.datum + 'T06:00:00Z' }] }; },   // 06:59 NL (wintertijd), op de dag van de nepklok
      jobs: {}, appWeesVast: {}
    });
    const K2 = vm.runInContext(code, ctx);
    toets('vm: keten geladen met 12 stappen', !!K2.nachtketen && K2.nachtketenInfo().aan === true);
    const tikk = async () => { await K2.nachtketenTik(); await wacht(15); };
    const zetT = async (u, m, n) => { tijd = { datum: '2026-11-11', uur: u, min: m }; for (let i = 0; i < (n || 4); i++) await tikk(); };
    await zetT(0, 50); toets('vm: vóór 01:00 niets', roep.length === 0, roep);
    await zetT(1, 0, 3); toets('vm: rol pas 5 min primair = geen stap, ook na 01:00 (wv3169)', roep.length === 0, roep);
    ctx.rol.sinds_rol = Date.now() - 11 * 60000;
    await zetT(1, 0, 3); await zetT(2, 30, 3);
    toets('vm: ovis-nacht (buiten-venster, opSpawn) → linter/manifest (keten) → Bibliothecaris → herstelreferentie (wv1962, vanaf 02:05)', roep.join('|') === 'ovis-nacht:2026-11-11:true:function|sb2:2026-11-11:true:function:function|biblio:2026-11-11:object|herstelref:2026-11-11:object|mlstraat', roep);
    roep.length = 0; await zetT(3, 5, 5);   // wv2022: één tik meer voor sb2-synapsen; wv2383: en één voor sb2-berichten
    toets('vm: uitwijk-cred niet vóór 03:10 (wv2041)', roep.filter(x => x !== 'publicatie' && x !== 'voorstel').length === 0, roep);
    await zetT(3, 10, 2);
    toets('vm: uitwijk-cred om 03:10 (wv2041)', roep.indexOf('uitwijkcred:2026-11-11') >= 0, roep);
    toets('vm: uitwijk-sleutelkopie niet vóór 03:15 (wv3893)', roep.indexOf('sleutelkopie:2026-11-11') < 0, roep);
    await zetT(3, 15, 2);
    toets('vm: uitwijk-sleutelkopie om 03:15, ná uitwijk-cred (wv3893)', roep.indexOf('sleutelkopie:2026-11-11') > roep.indexOf('uitwijkcred:2026-11-11'), roep);
    roep.length = 0; await zetT(3, 30, 2); await zetT(3, 34, 2);   // wv3145
    toets('vm: promedico-botsingen niet vóór 03:35 (wv3145)', roep.filter(x => /^botsingen/.test(x)).length === 0, roep);
    await zetT(3, 45, 4);   // wv3145: één tik meer voor promedico-botsingen
    toets('vm: promedico-botsingen ná de spiegel (ovis-agenda) en vóór deadlines, met de NL-klok (wv3145)', roep.indexOf('botsingen:2026-11-11:3:45') > roep.indexOf('agenda:2026-11-11:function') && roep.indexOf('agenda:2026-11-11:function') >= 0 && roep.indexOf('deadlines:2026-11-11:function') > roep.indexOf('botsingen:2026-11-11:3:45'), roep);
    toets('vm: deadlines wacht op de n8n-run van de nachtconsolidatie (vandaag ≥ 03:00)', roep.filter(x => x !== 'publicatie').indexOf('agenda:2026-11-11:function') === 0 && roep.indexOf('publicatie') < roep.indexOf('agenda:2026-11-11:function') && roep.some(x => x === 'n8n:/workflows/lKcF3Oxt8WVeELPJ') && roep.indexOf('deadlines:2026-11-11:function') > 0, roep);
    roep.length = 0; await zetT(3, 50, 4);   // wv4717: één tik meer voor deadline-verlopen
    toets('vm: deadline-verlopen (wv4717), secondbrain-kaart met de oude datumvorm, daarna veeg', roep.join('|') === 'dlverlopen:2026-11-11|kaart:2026-11-11|veeg:2026-11-11:function', roep);
    roep.length = 0; await zetT(3, 59, 2);
    toets('vm: avg-spiegel niet vóór 04:00 (wv2526)', roep.length === 0, roep);
    await zetT(4, 0, 2);
    toets('vm: avg-spiegel om 04:00 met opSpawn (wv2526)', roep.join('|') === 'avg:2026-11-11:function', roep);
    roep.length = 0; await zetT(4, 19, 2);
    toets('vm: box-archief niet vóór 04:20 (wv2902)', roep.length === 0, roep);
    await zetT(4, 20, 2);
    toets('vm: box-archief om 04:20 met de ketendatum (wv2902)', roep.join('|') === 'boxarchief:2026-11-11', roep);
    roep.length = 0; await zetT(4, 39, 2);
    toets('vm: takeout-wachter niet vóór 04:40 (wv3304)', roep.length === 0, roep);
    await zetT(4, 40, 2);
    toets('vm: takeout-wachter om 04:40 met opSpawn (wv3304)', roep.join('|') === 'takeout:2026-11-11:function', roep);
    roep.length = 0; await zetT(4, 44, 2);
    toets('vm: mailstem-profiel niet vóór 04:45 (wv4110)', roep.length === 0, roep);
    await zetT(4, 45, 2);
    toets('vm: mailstem-profiel om 04:45 met opSpawn (wv4110)', roep.join('|') === 'mailstem:2026-11-11:function', roep);
    roep.length = 0; await zetT(5, 0, 6);
    toets('vm: zoeken wacht op raw_input/Teams/WhatsApp (via de API) en loopt dan feitenlijst → zoekindex → zoekleer', ['vNsdkyTQIaGhU0Fj', 'vmFrhWxNc7KrpdIL', 'agntIie8d9mqOlm6'].every(id => roep.indexOf('n8n:/workflows/' + id) >= 0) &&
      roep.filter(x => !/^n8n:/.test(x)).join('|') === 'feitenlijst:2026-11-11:function|zoekindex:2026-11-11:function|zoekleer:2026-11-11:function|datumcontrole:2026-11-11:function|mlstraatuit:2026-11-11', roep);
    roep.length = 0; await zetT(5, 10, 2);   // wv4506: portie-opruim om 05:10
    toets('vm: portie-opruim om 05:10 (wv4506)', roep.join('|') === 'portie:2026-11-11', roep);
    roep.length = 0; await zetT(6, 35, 5);   // wv3955: één tik meer voor ghawa-ochtend; wv4219: en voor pma-export
    toets('vm: kalender 06:35, pma-export, gezondheid-week en ghawa-ochtend (06:30, wv4219/wv3936/wv3955); weer-ochtend nog niet vóór 06:40 (wv2389), keten nog open', roep.join('|') === 'kalender:2026-11-11:function|pmaexport:2026-11-11|gezondheid:2026-11-11|ghawa:2026-11-11', roep);
    roep.length = 0; await zetT(6, 40, 4);   // wv2894: één tik meer voor contactringen
    toets('vm: weer-ochtend om 06:40, dan contactringen; apps-editie nog niet vóór 06:50 (wv3815)', roep.join('|') === 'weer:2026-11-11:6:40|contactringen:2026-11-11:6:40', roep);
    roep.length = 0; await zetT(6, 45, 2);   // wv3940: briefing-rust om 06:45
    toets('vm: briefing-rust om 06:45 (wv3940), apps-editie nog niet', roep.join('|') === 'rust:2026-11-11', roep);
    roep.length = 0; await zetT(6, 50, 3);   // wv3815: apps-editie om 06:50
    toets('vm: apps-editie om 06:50 (wv3815), preventor nog niet (wv5315)', roep.join('|') === 'apps:2026-11-11', roep);
    roep.length = 0; await zetT(6, 55, 3); await zetT(6, 56, 2);   // wv5402: besluitenlijst als laatste
    toets('vm: preventor om 06:55 (wv5315), daarna afgesloten met één hartslag sb2_nachtketen (30 klaar, 0 bevindingen; wv3715 entiteit-nu, wv3750 secondbrain-schik, wv3893 uitwijk-sleutelkopie erbij, wv3936 gezondheid-week, wv3940 briefing-rust, wv3955 ghawa-ochtend, wv4178 werkbomen-opruim, wv4131 ml-weekboek, wv4109 imagine-nacht + imagine-nacht-kaart, wv4110 mailstem-profiel, wv4219 pma-export, wv4334 tripper-boekingen, wv4506 portie-opruim, wv4729 systeemoverzicht-indelen, wv5127 ml-straat + ml-straat-uitslag, wv5315 preventor, wv5402 besluitenlijst: 47), geen box', roep.join('|') === 'preventor:2026-11-11|rpc:mk_hartslag_stempel:sb2_nachtketen:47:0', roep);
    const inf = K2.nachtketenInfo();
    toets('vm: /health-info zonder inhoud: stand per stap, lopend 0, afgesloten', inf.lopend === 0 && !!inf.afgesloten && Object.keys(inf.stappen).length === 47 && inf.stappen['ml-weekboek'] === 'klaar:al_gedaan' && inf.stappen['entiteit-nu'] === 'klaar:al_gedaan' && inf.stappen['sb2-steekwoorden'] === 'klaar:al_gedaan' && inf.stappen['intake-publicatie'] === 'klaar:al_gedaan' && inf.stappen['intake-voorstel'] === 'klaar:al_gedaan' && inf.stappen['sb2-berichten'] === 'klaar:al_gedaan' && inf.stappen['sb2-synapsen'] === 'klaar:al_gedaan' && inf.stappen['sb2-proefloper'] === 'klaar:al_gedaan' && Object.entries(inf.stappen).every(([k, x]) => x === 'klaar' || k === 'besluitenlijst' || k === 'entiteit-nu' || k === 'sb2-steekwoorden' || k === 'intake-publicatie' || k === 'intake-voorstel' || k === 'sb2-berichten' || k === 'sb2-synapsen' || k === 'sb2-proefloper' || k === 'secondbrain-schik' || k === 'ml-weekboek' || k === 'imagine-nacht' || k === 'imagine-nacht-kaart'), inf);   // wv3750: de nep-secondbrain kent geen schikNacht = al_gedaan (eigen toets: test/brein-schik.sh)
    // wv1430: tweede nacht met de schakelaar aan — sb2-steekwoorden loopt na zoekleer, vóór de kalender van 06:35
    swAan = true; plAan = true; roep.length = 0;
    const zetT2 = async (u, m, n) => { tijd = { datum: '2026-11-12', uur: u, min: m }; for (let i = 0; i < (n || 4); i++) await tikk(); };
    await zetT2(1, 0, 3); await zetT2(2, 30, 3); await zetT2(2, 45, 5);   // wv2383: één tik meer voor sb2-berichten
    toets('vm: schakelaar aan — proefloper ná de publicatie (wv1963)', roep.indexOf('publicatie') >= 0 && roep.indexOf('proefloper:2026-11-12:function') > roep.indexOf('publicatie'), roep);
    toets('vm: schakelaar aan — synapsen ná de voorstelservice en vóór de proefloper (wv2022)', roep.indexOf('voorstel') >= 0 && roep.indexOf('synapsen') > roep.indexOf('voorstel') && roep.indexOf('proefloper:2026-11-12:function') > roep.indexOf('synapsen'), roep);
    toets('vm: schakelaar aan — berichten ná de voorstelservice en vóór de synapsen (wv2383)', roep.indexOf('berichten') > roep.indexOf('voorstel') && roep.indexOf('synapsen') > roep.indexOf('berichten'), roep);
    await zetT2(3, 30, 2); await zetT2(3, 45, 4); await zetT2(3, 50, 4); await zetT2(4, 0, 2); await zetT2(4, 20, 2); await zetT2(4, 40, 2); await zetT2(4, 45, 3);   // wv2526: avg-spiegel; wv2902: box-archief; wv3304: takeout-wachter; wv4110: mailstem-profiel; wv4729: systeemoverzicht-indelen (één tik meer)
    roep.length = 0; await zetT2(5, 0, 8);
    toets('vm: schakelaar aan — feitenlijst → zoekindex → zoekleer → steekwoorden (via socev-run-object)', roep.filter(x => !/^n8n:/.test(x)).join('|') === 'feitenlijst:2026-11-12:function|zoekindex:2026-11-12:function|zoekleer:2026-11-12:function|datumcontrole:2026-11-12:function|steekwoorden:2026-11-12:function|mlstraatuit:2026-11-12', roep);
    toets('vm: steekwoorden wacht op de n8n-run van de nachtconsolidatie', roep.indexOf('n8n:/workflows/lKcF3Oxt8WVeELPJ') >= 0 && roep.indexOf('n8n:/workflows/lKcF3Oxt8WVeELPJ') < roep.indexOf('steekwoorden:2026-11-12:function'), roep);
    await zetT2(5, 10, 2);   // wv4506: portie-opruim
    roep.length = 0; await zetT2(6, 35, 5); await zetT2(6, 40, 4); await zetT2(6, 45, 2); await zetT2(6, 50, 3); await zetT2(6, 55, 3); await zetT2(6, 56, 2);
    toets('vm: tweede nacht: kalender, pma-export, gezondheid-week, ghawa-ochtend, weer-ochtend, contactringen, briefing-rust, apps-editie, preventor, daarna hartslag (47 klaar)', roep.join('|') === 'kalender:2026-11-12:function|pmaexport:2026-11-12|gezondheid:2026-11-12|ghawa:2026-11-12|weer:2026-11-12:6:40|contactringen:2026-11-12:6:40|rust:2026-11-12|apps:2026-11-12|preventor:2026-11-12|rpc:mk_hartslag_stempel:sb2_nachtketen:47:0', roep);
    toets('vm: elke nacht krijgen foto\'s en middelen die nog wachten een kans (wv5321)', foto5321 === 2, foto5321);
    toets('vm: nachtAmsVan zet UTC om naar Nederlandse tijd (winter +1)', JSON.stringify(K2.nachtAmsVan('2026-11-11T04:00:31Z')) === '{"datum":"2026-11-11","uur":5,"min":0}');
    ctx.jobs.x = { status: 'running', chat_id: '40687' };
    toets('vm: lopende /run-beurt in 40687 = nachtrij bezig', K2.nachtrijPodBezig() === true);
    ctx.jobs.x = { status: 'running', chat_id: '40687', agent: true };
    toets('vm: een agent telt niet als nachtrij', K2.nachtrijPodBezig() === false);
  }

  console.log('\n' + goed + ' groen, ' + fouten + ' rood');
  fs.rmSync(d, { recursive: true, force: true });
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  uitzondering: ' + (e && e.stack || e)); process.exit(1); });
JS
