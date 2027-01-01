#!/usr/bin/env bash
# wv4691: stroom lezen vanuit het gesprek (energie-lezen.js + /smal/energie). Verzonnen meting en Tibber-tabel in een wegwerpmap.
# Toetst: geen netwerk/schrijven in de module, nu (vers, oud met uitleg, geen bestand, prijs van nu, teruglevering), verloop (stap 5/60/1,
# van/tot, grenzen, uurrondes uit meterstanden, vers alleen vandaag en ≤ 1 per 5 min, geen bestand), uren (per uur/dag, leeg = null,
# grenzen, NL-dag), prijzen (dag, vandaag+morgen), onbekende opdracht; de koppeling in server.js (grens, niet alleen-pas, release);
# en op de pod een leesproef op de echte data (alleen of het draait, geen getallen in de uitvoer). Gebruik: bash test/energie-lezen.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
if grep -nE "fetch\(|require\('(https?|net|tls|dns|child_process)'\)" energie-lezen.js; then echo "ROOD  energie-lezen.js gaat het netwerk op of start processen"; exit 1; fi
echo "GROEN geen netwerk of kindproces in energie-lezen.js"
if grep -nE "writeFile|renameSync|unlinkSync|appendFile|mkdirSync" energie-lezen.js; then echo "ROOD  energie-lezen.js schrijft"; exit 1; fi
echo "GROEN energie-lezen.js schrijft niets"
if grep -niE "\b(insert|update|delete|drop|alter|create)\b" energie-lezen.js | grep -v '^\s*[0-9]*:\s*//' | grep -iv 'createHash'; then echo "ROOD  schrijvende SQL"; exit 1; fi
echo "GROEN geen schrijvende SQL"
grep -qE "energie: 120\b" "$SERVER_PLAT" && echo "GROEN SMAL_GRENS energie" || { echo "ROOD  SMAL_GRENS energie ontbreekt"; exit 1; }
grep -q "if (actie === 'energie')" "$SERVER_PLAT" && echo "GROEN smalActie energie" || { echo "ROOD  smalActie energie ontbreekt"; exit 1; }
if grep -n "const SMAL_ALLEEN_PAS" "$SERVER_PLAT" | grep -q "'energie'"; then echo "ROOD  energie staat in SMAL_ALLEEN_PAS (Socev kan er dan niet bij)"; exit 1; fi
echo "GROEN energie opent met de Socev-sleutel"
if grep -nE "fetch\(|require\('(https?|net|tls|dns|child_process)'\)" stroom-pieken.js; then echo "ROOD  stroom-pieken.js gaat het netwerk op"; exit 1; fi
grep -qw "stroom-pieken.js" uitrol.sh && echo "GROEN stroom-pieken.js in RELEASE_OPTIONEEL" || { echo "ROOD  stroom-pieken.js niet in RELEASE_OPTIONEEL"; exit 1; }
grep -qw "energie-lezen.js" uitrol.sh && echo "GROEN energie-lezen.js in RELEASE_OPTIONEEL" || { echo "ROOD  energie-lezen.js niet in RELEASE_OPTIONEEL"; exit 1; }
node - <<'JS'
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const M = require('./energie-lezen.js');
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'energie-lezen-'));
const hd = path.join(tmp, 'homey'); fs.mkdirSync(path.join(hd, 'meting'), { recursive: true });
const NU = Date.parse('2026-06-10T20:30:00Z');   // 22:30 NL (zomertijd)
// verzonnen meting: 22:00-22:09 NL, kolommen [A1,A2,A3,W1,W2,W3,Wtot,Wlaad]
const m = {};
for (let i = 0; i < 10; i++) m['22:0' + i] = [1, 2, -3 - i, 200, 400, 300, 900 + i * 100, i === 5 ? 7000 : 0];
m['08:15'] = [1, 1, 1, 100, 100, 100, 300, 0];
m['rommel'] = [9, 9, 9, 9, 9, 9, 99999, 0];
fs.writeFileSync(path.join(hd, 'meting', '2026-06-10.json'), JSON.stringify({ dag: '2026-06-10', m: m, standen: [
  { t: '2026-06-10T19:10:00Z', import_kwh: 1000.5, export_kwh: 50 }, { t: '2026-06-10T18:10:00Z', import_kwh: 999.0, export_kwh: 49.5 }, { t: 'x', import_kwh: 1 }] }));
const nuJ = { t: '2026-06-10T20:29:50Z', stand: { import_kwh: 1001.25, export_kwh: 50, import_vandaag_kwh: 12.3456, export_vandaag_kwh: 1.5, tarief: 2, w: 2345, a: [3, 9, 1], w3: [700, 1300, 345] },
  laadpaal: { laden: true, w: 7100, a_instelling: 15, kwh: null, toestand: 'charging' } };
fs.writeFileSync(path.join(hd, 'nu.json'), JSON.stringify(nuJ));
// verzonnen Tibber-tabel
const db = path.join(tmp, 'tibber.sqlite');
const { DatabaseSync } = require('node:sqlite');
const w = new DatabaseSync(db);
w.exec('create table verbruik(home_id text, van text, tot text, kwh real, kosten real, eenheidsprijs real, eenheidsprijs_btw real, valuta text, primary key(home_id, van))');
w.exec('create table prijs(home_id text, van text, totaal real, energie real, belasting real, niveau text, primary key(home_id, van))');
const iv = w.prepare('insert into verbruik values (?,?,?,?,?,?,?,?)'), ip = w.prepare('insert into prijs values (?,?,?,?,?,?)');
for (let d = 8; d <= 10; d++) for (let h = 0; h < 24; h++) {
  const van = '2026-06-' + String(d).padStart(2, '0') + 'T' + String(h).padStart(2, '0') + ':00:00.000+02:00';
  const leeg = d === 10 && h >= 14;
  iv.run('H', van, van, leeg ? null : 1 + h / 10, leeg ? null : 0.3, 0.25, 0.05, 'EUR');
  ip.run('H', van, 0.2 + h / 100, 0.1, 0.1, h < 6 ? 'CHEAP' : 'NORMAL');
}
w.close();
let nuTel = 0, leesTel = 0;
function io(extra) {
  return M.maak(Object.assign({ homeyDir: hd, tibberDb: db, nuMs: function () { return klok; },
    nuDraai: async function () { nuTel++; return { ok: true }; }, leesDraai: async function () { leesTel++; return { ok: true }; } }, extra || {}));
}
let klok = NU;
(async function () {
  let e = io(), u = await e.actie({});
  toets('nu standaard: vermogen, fasen, vandaag, laadpaal', u.ok && u.opdracht === 'nu' && u.vermogen_w === 2345 && u.richting === 'afname' && u.fase_w[1] === 1300 && u.fase_a[1] === 9 && u.afname_vandaag_kwh === 12.346 && u.laadpaal.laden === true && u.laadpaal.vermogen_w === 7100, u);
  toets('nu: gemeten NL-tijd, 10 s oud, geen uitleg', u.gemeten === '2026-06-10 22:29:50' && u.seconden_oud === 10 && !u.uitleg && nuTel === 1, u);
  toets('nu: prijs van het lopende uur (22:00)', u.prijs_nu_kwh === 0.42, u.prijs_nu_kwh);
  toets('nu: geen namen of zones in de uitvoer', !/"(naam|name|zone|zones|apparaat|devices?)"/i.test(JSON.stringify(u)), Object.keys(u));
  klok = NU + 600000; e = io({ nuDraai: async function () { return { ok: false, reden: 'bezig' }; } }); u = await e.actie({ opdracht: 'nu' });
  toets('nu: mislukte verse meting → oude stand met uitleg', u.ok && u.meting.ok === false && /bezig/.test(u.uitleg) && /10 min oud/.test(u.uitleg), u);
  klok = NU; e = io({ nuDraai: function () { return new Promise(function () {}); }, wachtMs: 50 }); u = await e.actie({ opdracht: 'nu' });
  toets('nu: hangende momentopname → na wachttijd toch antwoord', u.ok && u.meting.reden === 'traag', u.meting);
  e = io({ nuDraai: async function () { throw new Error('x'); } }); u = await e.actie({ opdracht: 'nu' });
  toets('nu: gooiende momentopname breekt niets', u.ok && u.meting.reden === 'fout', u.meting);
  e = io({ homeyDir: path.join(tmp, 'leeg') }); u = await e.actie({ opdracht: 'nu' });
  toets('nu: geen nu.json → ok false met fout', u.ok === false && /geen momentopname/.test(u.fout), u);
  fs.writeFileSync(path.join(hd, 'nu.json'), JSON.stringify(Object.assign({}, nuJ, { stand: Object.assign({}, nuJ.stand, { w: -800 }) })));
  u = await io().actie({ opdracht: 'nu' });
  toets('nu: negatief = teruglevering', u.richting === 'teruglevering' && u.vermogen_w === -800, u);
  fs.writeFileSync(path.join(hd, 'nu.json'), JSON.stringify(nuJ));

  e = io(); u = await e.actie({ opdracht: 'verloop' });
  toets('verloop vandaag stap 5: twee blokken + 08:15', u.ok && u.stap_min === 5 && u.rijen.length === 3 && u.rijen[0][0] === '08:15' && u.rijen[1][0] === '22:00' && u.rijen[2][0] === '22:05', u.rijen);
  toets('verloop: toelichting minuutpieken', /geen kWh/.test(u.toelichting) && u.kolommen[2] === 'gem_minuutpiek_w', u.kolommen);
  toets('verloop: max/gem vermogen per blok, fase grootst, laadpaal max, minuten', JSON.stringify(u.rijen[1]) === JSON.stringify(['22:00', 1300, 1100, 1, 2, -7, 0, 5]) && u.rijen[2][6] === 7000, u.rijen);
  toets('verloop: rommelsleutel genegeerd', u.minuten_gemeten === 11 && !JSON.stringify(u.rijen).includes('99999'), u.minuten_gemeten);
  toets('verloop: uurrondes gesorteerd, NL-tijd, kWh exact', u.uurrondes.length === 1 && u.uurrondes[0].van === '20:10' && u.uurrondes[0].tot === '21:10' && u.uurrondes[0].afname_kwh === 1.5 && u.uurrondes[0].teruglevering_kwh === 0.5, u.uurrondes);
  toets('verloop vandaag, laatste minuut 21 min oud: uitleg met vers-hint', /na 22:09 nog niets/.test(u.uitleg || '') && /vers:true/.test(u.uitleg), u.uitleg);
  u = await e.actie({ opdracht: 'verloop', van: '22:00', tot: '22:09', stap: 1 });
  toets('verloop stap 1 binnen van–tot', u.ok && u.rijen.length === 10 && u.rijen[9][0] === '22:09' && u.rijen[9][1] === 1800, u.rijen.slice(-1));
  u = await e.actie({ opdracht: 'verloop', stap: 60 });
  toets('verloop stap 60', u.ok && u.rijen.length === 2 && u.rijen[1][0] === '22:00' && u.rijen[1][7] === 10, u.rijen);
  u = await e.actie({ opdracht: 'verloop', stap: 1 });
  toets('verloop stap 1 over hele dag geweigerd', u.ok === false && /hooguit 360/.test(u.fout), u);
  for (const [d, re] of [[{ stap: 7 }, /stap/], [{ dag: '2026-06-11' }, /toekomst/], [{ dag: '2026-02-30' }, /JJJJ/], [{ van: '23:00', tot: '22:00' }, /van\/tot/], [{ van: '25:00' }, /van\/tot/], [{ dag: "2026-06-10' or 1=1" }, /JJJJ/], [{ dag: '../x' }, /JJJJ/]]) {
    u = await e.actie(Object.assign({ opdracht: 'verloop' }, d));
    toets('verloop weigert ' + JSON.stringify(d), u.ok === false && re.test(u.fout), u);
  }
  u = await e.actie({ opdracht: 'verloop', dag: '2026-06-01' });
  toets('verloop dag zonder meting: lege rijen + uitleg', u.ok && u.rijen.length === 0 && /geen Homey-meting/.test(u.uitleg), u);
  leesTel = 0; e = io(); u = await e.actie({ opdracht: 'verloop', vers: true });
  toets('verloop vers vandaag: één leesronde', u.vers && u.vers.ok === true && leesTel === 1, u.vers);
  u = await e.actie({ opdracht: 'verloop', vers: true });
  toets('verloop vers binnen 5 min: geen tweede ronde', u.vers.reden === 'kort' && leesTel === 1 && u.vers.weer_na === '22:35', u.vers);
  klok = NU + 5 * 60000 + 1; u = await e.actie({ opdracht: 'verloop', vers: true }); klok = NU;
  toets('verloop vers na 5 min weer', leesTel === 2, leesTel);
  u = await io().actie({ opdracht: 'verloop', vers: true, dag: '2026-06-09' });
  toets('verloop vers alleen vandaag', u.vers.reden === 'alleen vandaag' && leesTel === 2, u.vers);
  u = await io().actie({ opdracht: 'verloop', vers: 'ja' });
  toets('verloop vers alleen met true', u.vers === null && leesTel === 2, u.vers);

  u = await io().actie({ opdracht: 'uren', van: '2026-06-09' });
  toets('uren per uur één dag: 24 rijen, NL-tijd, totaal', u.ok && u.rijen.length === 24 && u.rijen[0][0] === '2026-06-09 00:00+02:00' && u.rijen[23][1] === 3.3 && u.uren_gevuld === 24 && u.totaal_kwh === 51.6 && !u.uitleg, u);
  u = await io().actie({ opdracht: 'uren', van: '2026-06-10', tot: '2026-06-10' });
  toets('uren vandaag: lege uren null + uitleg + laatste gevuld', u.uren_leeg === 10 && u.rijen[20][1] === null && u.laatste_gevuld_uur === '2026-06-10 13:00+02:00' && u.totaal_kosten_eur === 4.2 && u.uren_zonder_kosten === 0 && /Tibber/.test(u.uitleg), u);
  u = await io().actie({ opdracht: 'uren', van: '2026-06-08', tot: '2026-06-10', per: 'dag' });
  toets('uren per dag: drie dagen met kWh en uren', u.ok && u.rijen.length === 3 && u.rijen[0][3] === 24 && u.rijen[2][3] === 14 && u.rijen[0][1] === 51.6 && u.rijen[0][2] === 7.2, u.rijen);
  for (const [d, re] of [[{ van: '2026-05-01', tot: '2026-06-10' }, /31 dagen/], [{ van: '2025-01-01', tot: '2026-06-10', per: 'dag' }, /400 dagen/], [{ van: 'x' }, /JJJJ/], [{ van: '2026-06-10', tot: '2026-06-01' }, /tot niet/], [{ van: '2026-06-10', per: 'week' }, /per/]]) {
    u = await io().actie(Object.assign({ opdracht: 'uren' }, d));
    toets('uren weigert ' + JSON.stringify(d), u.ok === false && re.test(u.fout), u);
  }
  // Codex MOET 1: dag met alleen lege uren → null, niet 0; ontbrekende kosten tellen niet als € 0
  const w2 = new DatabaseSync(db); w2.prepare('insert into verbruik values (?,?,?,?,?,?,?,?)').run('H', '2026-06-07T10:00:00.000+02:00', 'x', null, null, 0.2, 0, 'EUR');
  w2.prepare('insert into verbruik values (?,?,?,?,?,?,?,?)').run('H', '2026-06-06T10:00:00.000+02:00', 'x', 2, null, 0.2, 0, 'EUR'); w2.close();
  u = await io().actie({ opdracht: 'uren', van: '2026-06-06', tot: '2026-06-07', per: 'dag' });
  toets('uren per dag: leeg = null, kosten zonder bedrag = null', u.ok && JSON.stringify(u.rijen) === JSON.stringify([['2026-06-06', 2, null, 1], ['2026-06-07', null, null, 0]]) && u.totaal_kwh === 2 && u.totaal_kosten_eur === null && u.uren_zonder_kosten === 1, u);
  u = await io().actie({ opdracht: 'uren', van: '2026-06-07' });
  toets('uren: alleen lege uren → totaal null', u.ok && u.totaal_kwh === null && u.totaal_kosten_eur === null, u);
  u = await io({ tibberDb: path.join(tmp, 'nee.sqlite') }).actie({ opdracht: 'uren', van: '2026-06-09' });
  toets('uren zonder tabel: nette fout', u.ok === false && /niet gevonden/.test(u.fout), u);

  u = await io().actie({ opdracht: 'prijzen' });
  toets('prijzen vandaag + morgen (morgen leeg met uitleg)', u.ok && u.dagen['2026-06-10'].length === 24 && u.dagen['2026-06-11'].length === 0 && /13:00/.test(u.uitleg) && u.dagen['2026-06-10'][0].niveau === 'CHEAP', u);
  u = await io().actie({ opdracht: 'prijzen', dag: '2026-06-09' });
  toets('prijzen één dag', u.ok && Object.keys(u.dagen).length === 1 && u.dagen['2026-06-09'][23].prijs_kwh === 0.43 && u.dagen['2026-06-09'][23].van === '2026-06-09 23:00+02:00' && u.dagen['2026-06-09'][23].t === undefined, u.dagen);
  // Codex MOET 2: wintertijdwissel — 02:00 bestaat twee keer; de prijs van nu volgt het echte tijdstip
  const w3 = new DatabaseSync(db); const ip3 = w3.prepare('insert into prijs values (?,?,?,?,?,?)');
  ip3.run('H', '2026-10-25T02:00:00.000+02:00', 0.11, 0, 0, 'CHEAP'); ip3.run('H', '2026-10-25T02:00:00.000+01:00', 0.22, 0, 0, 'CHEAP'); w3.close();
  klok = Date.parse('2026-10-25T01:30:00Z'); u = await io().actie({ opdracht: 'nu' });
  toets('wintertijd: tweede 02:00 (+01:00) krijgt zijn eigen prijs', u.prijs_nu_kwh === 0.22, u.prijs_nu_kwh);
  klok = Date.parse('2026-10-25T00:30:00Z'); u = await io().actie({ opdracht: 'nu' });
  toets('wintertijd: eerste 02:00 (+02:00) krijgt zijn eigen prijs', u.prijs_nu_kwh === 0.11, u.prijs_nu_kwh);
  klok = NU;
  // wv5444: meetstekkers (verzonnen reeksen; blokken van 5 min, 1 uur en 6 uur)
  fs.writeFileSync(path.join(hd, 'meetstekkers.json'), JSON.stringify([{ naam: 'boiler proef', woorden: ['boiler'], id: 'B' }, { naam: 'lamp proef', woorden: ['lamp'], id: 'L' }, { rommel: 1 }]));
  const T = Date.parse('2026-06-09T22:00:00Z');   // 10 juni 00:00 NL
  const reeks5 = []; for (let i = 0; i < 264; i++) reeks5.push([T + i * 300000, i < 12 ? null : i >= 24 && i < 36 ? 1800 : 0]);   // eerste uur leeg, 02:00-03:00 aan
  const reeksU = []; for (let i = 0; i < 168; i++) reeksU.push([NU - 1800000 - (168 - i) * 3600000, i < 144 ? 100 : 200]);
  let gevraagd = null;
  const st = function (extra) { return io(Object.assign({ stekkerDraai: async function (id, r) { gevraagd = [id, r]; const x = { today: reeks5, last7Days: reeksU, yesterday: reeks5.map(function (y) { return [y[0] - 86400000, y[1]]; }), last31Days: [[T - 10800000, 100]] }, o = {}; r.forEach(function (k) { o[k] = x[k]; }); return { ok: true, tijd: new Date(NU).toISOString(), stand: { aan: true, w: 0, teller_kwh: 12.3 }, reeksen: o }; } }, extra || {})); };
  u = await st().actie({ opdracht: 'apparaat' });
  toets('apparaat zonder naam: de lijst', u.ok && JSON.stringify(u.meetstekkers) === '["boiler proef","lamp proef"]' && gevraagd === null, u);
  u = await st().actie({ opdracht: 'apparaat', apparaat: 'de Boiler op zolder' });
  toets('apparaat vandaag: 1,8 kWh in het uur van 02:00 tegen de prijs van 02:00', u.ok && u.kwh === 1.8 && u.kosten_eur === 0.4 && JSON.stringify(gevraagd) === '["B",["today"]]' && u.rijen.length === 21 && JSON.stringify(u.rijen[1]) === '["2026-06-10 02:00+02:00",1.8,0.396,1]' && u.uren_gemeten === 21, u);
  toets('apparaat vandaag: liep, eerste meting en uitleg', JSON.stringify(u.liep) === '[{"van":"02:00","tot":"03:00","kwh":1.8}]' && u.eerste_meting === '2026-06-10 01:00' && /gemeten vanaf/.test(u.uitleg) && u.hoogste_blok_w === 1800, u);
  u = await st().actie({ opdracht: 'apparaat', apparaat: 'boiler', periode: 'gisteren' });
  toets('apparaat gisteren', u.ok && u.kwh === 1.8 && u.rijen[0][0] === '2026-06-09 01:00+02:00', u);
  u = await st().actie({ opdracht: 'apparaat', apparaat: 'boiler', periode: 'week' });
  toets('apparaat week: 7 dagen, vandaag uit de fijne reeks, zonder prijs geen kosten', u.ok && u.rijen.length === 7 && u.rijen[0][0] === '2026-06-04' && u.rijen[6][1] === 1.8 && u.rijen[0][2] === null && u.kosten_eur === null && /kosten ontbreken/.test(u.uitleg) && u.hele_dagen === 6 && u.sinds_maandag.vanaf === '2026-06-08' && u.rijen[0][1] === 2.4, u);
  reeksU[100][1] = null; u = await st().actie({ opdracht: 'apparaat', apparaat: 'boiler', periode: 'week' }); reeksU[100][1] = 200;
  toets('apparaat week: dag met één ontbrekend uur telt niet als hele dag', u.hele_dagen === 5, u);
  u = await st().actie({ opdracht: 'apparaat', apparaat: 'boiler', periode: 'maand' });
  toets('apparaat maand: blok van 6 uur over middernacht telt tot middernacht, vandaag niet dubbel', u.ok && u.rijen.length === 2 && u.rijen[0][1] === 0.3 && u.rijen[0][2] === 0.126 && u.kwh === 2.1 && u.hele_dagen === 0 && /benadering/.test(u.uitleg), u);
  for (const [d, re] of [[{ apparaat: 'droger' }, /geen meetstekker/], [{ apparaat: 'boiler en lamp' }, /meer dan/], [{ apparaat: 'boiler', periode: 'jaar' }, /periode/]]) {
    u = await st().actie(Object.assign({ opdracht: 'apparaat' }, d)); toets('apparaat weigert ' + JSON.stringify(d), u.ok === false && re.test(u.fout), u);
  }
  u = await st({ stekkerDraai: async function () { return { ok: false, reden: 'bezig' }; } }).actie({ opdracht: 'apparaat', apparaat: 'boiler' });
  toets('apparaat: Homey bezig → fout met reden, geen getal', u.ok === false && /bezig/.test(u.fout) && u.kwh === undefined, u);
  u = await st({ stekkerDraai: async function () { return { ok: true, tijd: new Date(NU).toISOString(), stand: { aan: true, w: null }, reeksen: { today: [[T, null]] } }; } }).actie({ opdracht: 'apparaat', apparaat: 'boiler' });
  toets('apparaat zonder meting: null, nooit 0', u.ok && u.kwh === null && u.kosten_eur === null && u.nu.vermogen_w === null && /geen meting/.test(u.uitleg), u);
  // wv5475: pieken. Verzonnen etmaal: basis 400/100/100 W; boiler (fase 2, 1.900 W) elk uur 3 min; pomp (300/350/600) 01:00-05:00 met een
  // kraanpuls (fase 3, 1.600 W, 1 min) elk half uur erdoorheen; om 03:00 schakelt er iets tegelijk met niets; onbekend: fase 1, 900 W, 10 min om 07, 12 en 18 uur.
  const hp = path.join(tmp, 'pieken'); fs.mkdirSync(path.join(hp, 'meting'), { recursive: true });
  const pd = ['2026-06-09', '2026-06-10'], blok = new Map();
  pd.forEach(function (dag, di) {
    const mm = {};
    for (let i = 0; i < (di ? 1350 : 1440); i++) {
      const u60 = Math.floor(i / 60), mi = i % 60, pomp = i >= 60 && i < 300, wB = mi >= 20 && mi < 23 ? 1900 : 0;
      const x = [400 + (pomp ? 300 : 0) + ([7, 12, 18].includes(u60) && mi >= 40 && mi < 50 ? 900 : 0), 100 + (pomp ? 350 : 0) + wB, 100 + (pomp ? 600 : 0) + (mi === 5 || mi === 35 ? 1600 : 0)];
      mm[String(u60).padStart(2, '0') + ':' + String(mi).padStart(2, '0')] = [0, 0, 0, x[0], x[1], x[2], x[0] + x[1] + x[2], 0];
      if (di) { const t = Date.parse('2026-06-09T22:00:00Z') + Math.floor(i / 5) * 300000; blok.set(t, (blok.get(t) || 0) + wB / 5); }
    }
    fs.writeFileSync(path.join(hp, 'meting', dag + '.json'), JSON.stringify({ dag: dag, m: mm, standen: di ? [{ t: '2026-06-10T20:30:00Z', import_kwh: 140 }] : [{ t: '2026-06-08T22:00:00Z', import_kwh: 100 }] }));
  });
  fs.writeFileSync(path.join(hp, 'meetstekkers.json'), JSON.stringify([{ naam: 'boiler proef', woorden: ['boiler'], id: 'B' }, { naam: 'koelkast proef', woorden: ['koelkast'], id: 'K' }]));
  fs.writeFileSync(path.join(hp, 'stroom-patronen.json'), JSON.stringify([{ naam: 'pomp proef', fase_w: [300, 350, 600], marge: 0.2, volg: true }, { naam: 'kraan proef', fase_w: [0, 0, 1600], marge: 0.1, max_minuten: 5, kort_wh: 5 }, { rommel: 1 }]));
  let draai = 0;
  const pio = function (extra) { return io(Object.assign({ homeyDir: hp, stekkerDraai: async function (id) { draai++; return { ok: true, reeksen: { yesterday: [], today: Array.from(blok).map(function (b, i) { return id === 'B' ? b : [b[0], i % 12 < 6 ? 60 : 0]; }) } }; } }, extra || {})); };
  const pk = pio(); u = await pk.actie({ opdracht: 'pieken', dagen: 2 });
  const vind = function (n) { return (u.bekend || []).find(function (x) { return x.apparaat === n; }) || {}; };
  toets('pieken: boiler vandaag gemeten, gisteren via het profiel', u.ok && vind('boiler proef').hoe && vind('boiler proef').hoe.gemeten === 23 && vind('boiler proef').hoe['profiel van de stekker'] === 24, u);
  toets('pieken: pomp twee runs van 4 uur, met de kraanpulsen erdoorheen', vind('pomp proef').keren === 2 && vind('pomp proef').uren === 8 && vind('pomp proef').uren_mogelijk_extra === 0, vind('pomp proef'));
  toets('pieken: kraan telt 5 Wh per korte puls', vind('kraan proef').keren === 93 && vind('kraan proef').kwh === 0.5, vind('kraan proef'));
  toets('pieken: koelkast krijgt geen pieken van een ander toegewezen', vind('koelkast proef').keren === undefined, u.bekend);
  toets('pieken: onbekend = alleen fase 1, 900 W, 10 min', u.onbekend.length === 1 && u.onbekend[0].fase_w[0] === 900 && u.onbekend[0].keren === 6 && u.onbekend[0].duur_mediaan_min === 10, u.onbekend);
  toets('pieken: altijd aan en meter', u.altijd_aan.watt === 600 && u.meter_afname_kwh === 40 && u.minuten_dekking === 1 && u.rest_kwh === -4, u.altijd_aan);
  toets('pieken: profiel bewaard, alleen getallen', fs.readFileSync(path.join(hp, 'stroom-profielen.json'), 'utf8').includes('boiler proef') && !fs.readFileSync(path.join(hp, 'stroom-profielen.json'), 'utf8').includes('koelkast'), null);
  await pk.actie({ opdracht: 'pieken', dagen: 1 }); toets('pieken: stekkers hooguit eens per 5 minuten', draai === 2, draai);
  u = await pio({ stekkerDraai: async function () { return { ok: false, reden: 'bezig' }; } }).actie({ opdracht: 'pieken', dagen: 2 });
  toets('pieken: Homey bezig → boiler via het bewaarde profiel, en gezegd welke niet gelezen zijn', u.ok && vind('boiler proef').hoe['profiel van de stekker'] === 47 && u.stekkers_niet_gelezen.length === 2, u);
  { // twee apparaten in dezelfde minuut aan, los van elkaar uit; en een paar dat nooit klopt (het niveau zakte tussendoor weg)
    const SP = require('./stroom-pieken.js'), mm = {};
    for (let i = 0; i < 60; i++) mm['00:' + String(i).padStart(2, '0')] = [0, 0, 0, 100, 100 + (i >= 10 && i < 13 ? 1900 : 0), 100 + (i === 10 ? 1600 : 0) + (i >= 30 && i < 32 ? 320 : 0), 0, 0];
    const k = SP.keren(SP.reeks([{ dag: '2026-06-10', m: mm }]));
    toets('pieken: tegelijk aangezet, toch twee apparaten', k.length === 3 && k.some(function (x) { return x.w[1] === 1900 && !x.w[2] && x.duur === 3; }) && k.some(function (x) { return x.w[2] === 1600 && !x.w[1] && x.duur === 1; }), k);
    toets('pieken: NL-tijd naar ms, zomer en winter', SP.msVan({ dag: '2026-06-10', min: 90 }) === Date.parse('2026-06-09T23:30:00Z') && SP.msVan({ dag: '2026-12-10', min: 90 }) === Date.parse('2026-12-10T00:30:00Z'), null);
  }
  { // Codex MOET 2-4: stekker mat niets → profiel geldt niet; boiler tijdens laden telt; past op pomp maar niet door volg geteld → onbekend
    const SP = require('./stroom-pieken.js'), mm = {}, pompP = { naam: 'pomp', fase_w: [300, 350, 600], marge: 0.2, volg: true };
    for (let i = 0; i < 120; i++) { const ev = i >= 20 && i < 60; mm[String(Math.floor(i / 60)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0')] = [0, 0, 0, 100 + (ev ? 3500 : 0) + (i >= 80 && i < 83 ? 410 : 0), 100 + (ev ? 3500 : 0) + ((i >= 40 && i < 43) ? 1900 : 0) + (i >= 80 && i < 83 ? 480 : 0), 100 + (i >= 80 && i < 83 ? 735 : 0), 0, ev ? 7000 : 0]; }
    const t0 = SP.msVan({ dag: '2026-06-10', min: 0 }), nul = []; for (let t = t0 - 600000; t < t0 + 7200000; t += 300000) nul.push([t, 0]);
    const basis = { dagen: [{ dag: '2026-06-10', m: mm }], patronen: [pompP], profielen: { boiler: { fase_w: [0, 1900, 0], marge: 0.08 } }, stekkerNamen: ['boiler'], msVan: SP.msVan };
    const zonder = SP.overzicht(Object.assign({ stekkers: [] }, basis)), met = SP.overzicht(Object.assign({ stekkers: [{ naam: 'boiler', blokken: nul }] }, basis));
    toets('pieken: boiler tijdens het laden telt, de laadpaal niet', zonder.bekend.some(function (x) { return x.apparaat === 'boiler' && x.keren === 1; }) && !zonder.onbekend.some(function (x) { return x.fase_w[0] > 3000; }), zonder);
    toets('pieken: stekker mat niets → niet de boiler maar onbekend', !met.bekend.some(function (x) { return x.apparaat === 'boiler'; }) && met.onbekend.some(function (x) { return x.fase_w[1] === 1900; }), met);
    toets('pieken: lijkt op de pomp maar niet geteld → onbekend', zonder.bekend.find(function (x) { return x.apparaat === 'pomp'; }).keren === 0 && zonder.onbekend.some(function (x) { return x.fase_w[2] === 735; }), zonder);
  }
  for (const n of [0, 46, 'x', 1.5]) { u = await pio().actie({ opdracht: 'pieken', dagen: n }); toets('pieken weigert dagen ' + n, u.ok === false && /dagen/.test(u.fout), u); }
  u = await pio({ homeyDir: tmp }).actie({ opdracht: 'pieken' }); toets('pieken zonder meting: fout, geen getal', u.ok === false && /geen minutenmeting/.test(u.fout), u);
  u = await io().actie({ opdracht: 'schakel' });
  toets('onbekende opdracht geweigerd', u.ok === false && /opdracht/.test(u.fout), u);
  u = await io().actie(null);
  toets('lege body = nu', u.ok && u.opdracht === 'nu', u);
  fs.rmSync(tmp, { recursive: true, force: true });

  // Leesproef op de pod (echte data, read only; alleen vorm en tellingen, geen getallen in de uitvoer)
  const echtH = '/opt/data/homey', echtT = '/opt/data/tibber/tibber.sqlite';
  let leesbaar = false; try { fs.accessSync(path.join(echtH, 'nu.json'), fs.constants.R_OK); fs.accessSync(echtT, fs.constants.R_OK); leesbaar = true; } catch (e) {}
  if (leesbaar) {
    const echt = M.maak({ homeyDir: echtH, tibberDb: echtT, nuDraai: null, leesDraai: null });
    const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const gisteren = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    let x = await echt.actie({ opdracht: 'nu' });
    toets('pod: nu leest nu.json', x.ok && typeof x.vermogen_w === 'number', { ok: x.ok, fout: x.fout });
    x = await echt.actie({ opdracht: 'verloop', dag: gisteren, stap: 60 });
    toets('pod: verloop gisteren per uur (' + (x.rijen || []).length + ' rijen, ' + (x.uurrondes || []).length + ' uurrondes)', x.ok && x.rijen.length >= 20, { ok: x.ok, n: (x.rijen || []).length });
    x = await echt.actie({ opdracht: 'uren', van: gisteren });
    toets('pod: Tibber-uren gisteren (' + x.uren_gevuld + ' gevuld)', x.ok && x.rijen.length >= 23, { ok: x.ok, fout: x.fout });
    x = await echt.actie({ opdracht: 'uren', van: '2025-11-01', tot: '2026-11-30', per: 'dag' });
    toets('pod: Tibber per dag over 13 maanden (' + (x.rijen || []).length + ' dagen)', x.ok && x.rijen.length > 300, { ok: x.ok, fout: x.fout });
    x = await echt.actie({ opdracht: 'prijzen' });
    toets('pod: prijzen vandaag (' + (x.dagen && x.dagen[vandaag] || []).length + ' uren)', x.ok && x.dagen[vandaag].length >= 23, { ok: x.ok });
  } else console.log('(leesproef pod overgeslagen: geen leesrechten op de echte data)');
  console.log('energie-lezen: ' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  uitzondering ' + (e && e.stack)); process.exit(1); });
JS
