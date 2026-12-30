'use strict';
// wv5316: het rekenen achter OVIS Preventor (preventor-reken.js). Alles verzonnen (openbare repo).
const test = require('node:test'), assert = require('node:assert/strict'), R = require('../preventor-reken.js');
const plus = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const wk = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
function loting(zaad) { let a = zaad >>> 0; const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) }; }
/* n verzonnen dagen vanaf begin; werkdagen ma, di, do, vr; f past een dag aan zodra die gemaakt is (voor een ingebouwd verband) */
function maak(n, r, o) {
  const dagen = [], toon = [], begin = (o && o.begin) || '2030-01-07';
  for (let i = 0; i < n; i++) {
    const datum = plus(begin, i), werkdag = [1, 2, 4, 5].includes(wk(datum)) ? 1 : 0, uren = werkdag ? 8 + 1.5 * r.n() : 0, app = i < n / 2 && !(o && o.eenBand) ? 'Band A' : 'Band B', vorige = dagen[i - 1];
    const d = { datum, werkdag, volledig: 1, werk_uren: uren, werk_van: null, werk_tot: null, weg: '[]', rooster: werkdag, afspraken: r.u() < 0.4 ? 1 : 0, x: { slaap: 6.5 + (app === 'Band A' ? 0.6 : 0) + (werkdag ? 0 : 0.7) + 0.8 * r.n(), hrv: 25 + 5 * r.n(), hart: 68 + 2 * r.n(), stappen: 6000 + 2000 * r.n(), sport: r.u() < 0.45 ? 20 + 60 * r.u() : 0, irr: r.u() < 0.28 } };
    if (o && o.f) o.f(d, vorige, r);
    d.lijf = JSON.stringify({ slaapduur: { [app]: d.x.slaap }, hrv: { [app]: d.x.hrv }, rusthartslag: { [app]: d.x.hart, Horloge: d.x.hart } }); d.sport = JSON.stringify(Object.assign({ stappen: d.x.stappen }, d.x.sport ? { trainingsduur: { min: d.x.sport, wat: 'x' } } : {}));
    dagen.push(d); toon.push({ datum, stand: 'gelezen', score: d.x.irr ? 2 : 0, gericht: d.x.irr ? 'socev' : null, aanleiding: d.x.irr ? (d.x.moe || r.u() < 0.3 ? 'moe' : 'weigering') : null });
  }
  return { dagen, toon, tot: dagen[n - 1].datum };
}
/* de toon naar anderen erbij: een eigen loting, dus zonder verband met de rest; f(datum, irritatie naar Socev) → irritatie naar anderen */
const metAnder = (g, f) => { const irr = new Map(g.toon.map((t) => [t.datum, t.score >= 2])); g.ander = g.dagen.map((d) => ({ datum: d.datum, kanaal: 'ander:whatsapp', stand: 'gelezen', score: f(d.datum, irr.get(d.datum)) ? 2 : 0, gericht: 'ander', aanleiding: 'derde' })); return g; };
const alles = (g) => R.overzicht(g.dagen, g.toon.concat(g.ander || []), g.tot, undefined, g.voeding, g.gevoel);
/* zijn eigen dagscore op elke werkdag (wv5421), met een eigen loting; f past hem aan */
const metGevoel = (g, r, f) => { const v = () => 1 + Math.floor(4 * r.u()); g.gevoel = new Map(g.dagen.filter((d) => d.werkdag).map((d, i) => { const w = { lengte: v(), drukte: v(), spanning: v(), moe: v() }; if (f) f(w, d); return [d.datum, w]; })); return g; };
/* eten en één vast middel erbij, met een eigen loting; f past een dag aan. heel = 0,8 van de dagen */
const metEten = (g, r, f) => { const eten = new Map(), middel = new Map(); g.dagen.forEach((d, i) => { const heel = r.u() < 0.8, kcal = 2100 + 350 * r.n(), e = { kcal, laag: kcal * 0.8, hoog: kcal * 1.3, eiwit: 90 + 15 * r.n(), heel, mist: heel ? null : 'momenten', laatste: heel ? 1200 + 60 * r.n() : null }; if (f) f(e, d, g.dagen[i - 1], g.dagen[i + 1]);
  eten.set(d.datum, e); middel.set(d.datum, { gepland: 1, genomen: 1, lijst: [{ id: 1, naam: 'Vitamine Q', wat: 'ja' }] }); }); g.voeding = { eten, middel, middelen: [] }; return g; };

test('ruis: in 3000 ronden zonder verband toont hooguit 6 % er minstens één (veertien vragen, en apart de vergelijking over langere tijd)', () => {
  let vragen = 0, lang = 0, gesteld = 0;
  for (let i = 0; i < 3000; i++) {
    const g = maak(200, loting(5316 + i), { f: (d, v, r) => { d.x.slaap = 6.5 + 0.8 * r.n(); } }), r2 = loting(99000 + i), kans = 0.12 + 0.3 * r2.u(), u = alles(metGevoel(metEten(metAnder(g, () => r2.u() < kans), loting(777000 + i)), loting(5421000 + i))).samen; assert.equal(u.vragen.length, 14);
    if (u.vragen.some((v) => v.stand === 'verband')) vragen++;
    if (u.lang.gevonden.length) lang++;
    if (u.vragen.every((v) => v.stand !== 'te vroeg')) gesteld++;
  }
  console.log('ruis: vragen ' + (vragen / 30).toFixed(1) + ' %, langere tijd ' + (lang / 30).toFixed(1) + ' %, alle veertien te beantwoorden in ' + (gesteld / 30).toFixed(1) + ' %');
  assert.ok(gesteld > 2700, 'de proef stelt de vragen echt: ' + gesteld); assert.ok(vragen <= 180, String(vragen)); assert.ok(lang <= 180, String(lang));
});
test('een ingebouwd verband wordt gevonden, met de goede richting; de andere vragen blijven stil', () => {
  const g = maak(200, loting(1), { f: (d, v) => { if (v && v.werk_uren > 8) d.x.slaap -= 1.5; } }), v = Object.fromEntries(alles(g).samen.vragen.map((x) => [x.id, x]));
  assert.equal(v['werk-slaap'].stand, 'verband'); assert.match(v['werk-slaap'].tekst, /^Na je langere werkdagen \([78],\d uur of meer\) slaap je gemiddeld 1,\d uur korter dan na je kortere \(marge 0,\d uur, 199 dagen\)\.$/);
  assert.deepEqual(Object.values(v).filter((x) => x.stand === 'verband').map((x) => x.id), ['werk-slaap']); assert.doesNotMatch(JSON.stringify(v), /komt door|veroorzaakt/);
});
test('dagscore: een ingebouwd verband tussen lange dag en moeheid, en tussen stress en slaap, wordt gevonden', () => {
  const g = maak(200, loting(31)), u = alles(metGevoel(g, loting(32), (w, d) => { w.moe = d.werk_uren > 8 ? 3 + (w.moe > 2) : 1 + (w.moe > 2); })), v = u.samen.vragen.find((x) => x.id === 'werk-moe');
  assert.match(v.tekst, /^Op je langere werkdagen \([78],\d uur of meer\) geef je op de rit naar huis gemiddeld \d,\d punt meer moeheid aan, op een schaal van 1 tot 4 \(marge 0,\d punt, 11\d dagen\)\.$/);
  const st = new Set(), h = maak(200, loting(33), { f: (d, x) => { if (x && x.werkdag && x.x.sport > 0) { st.add(x.datum); d.x.slaap -= 1.5; } } }), s = alles(metGevoel(h, loting(34), (w, d) => { w.spanning = st.has(d.datum) ? 4 : 1; })).samen.vragen.find((x) => x.id === 'stress-slaap');
  assert.match(s.tekst, /^Na een dag met stress slaap je gemiddeld 1,\d uur korter dan na een dag zonder/);
});
test('irritatie: het verband staat er met de controle zonder wat door Socev kwam', () => {
  const doe = (moe) => alles(maak(260, loting(7), { f: (d, v, r) => { if (d.werkdag) { d.x.irr = r.u() < 0.5; if (d.x.irr) { d.werk_uren += 2.5; d.x.moe = moe; } } } })).samen.vragen.find((x) => x.id === 'werk-irritatie');
  assert.match(doe(true).tekst, /^Werkdagen met irritatie duurden gemiddeld 2,\d uur langer.*Dat blijft zo zonder de irritatie die door Socev kwam\.$/);
  const g = maak(260, loting(7), { f: (d, v, r) => { if (d.werkdag) { d.x.irr = r.u() < 0.5; if (d.x.irr) d.werk_uren += 2.5; } } }); g.toon.forEach((t) => { if (t.aanleiding === 'moe') t.aanleiding = 'fout_socev'; });
  assert.match(alles(g).samen.vragen.find((x) => x.id === 'werk-irritatie').tekst, /zijn er te weinig dagen om dit te zeggen\.$/);
});
test('naar anderen: staat apart, telt nergens op bij de toon naar Socev, en de zevende vraag vindt een ingebouwd verband', () => {
  const kaal = alles(maak(200, loting(21))), g = metAnder(maak(200, loting(21)), (d, irr) => (irr ? Number(d.slice(8)) % 5 > 0 : Number(d.slice(8)) % 5 === 0)), u = alles(g);
  const v = u.samen.vragen.find((x) => x.id === 'socev-ander'); assert.equal(v.stand, 'verband'); assert.match(v.tekst, /^Op dagen met irritatie naar Socev is er vaker ook irritatie naar anderen: \d\d procentpunt verschil met dagen zonder \(marge \d\d procentpunt, 200 dagen\)\./);
  const rij = (x, id) => x.strook.rijen.find((r) => r.id === id); assert.deepEqual(rij(u, 'toon').waarden, rij(kaal, 'toon').waarden); assert.equal(rij(u, 'ander').naam, 'Naar anderen'); assert.deepEqual(rij(kaal, 'ander').waarden, Array(56).fill(null));
  const zonder = (x) => x.samen.vragen.filter((y) => y.id !== 'socev-ander'); assert.deepEqual(zonder(u), zonder(kaal)); assert.equal(u.zin, kaal.zin); assert.equal(u.regels[3].waarde, kaal.regels[3].waarde); assert.equal(u.toon.gelezen, kaal.toon.gelezen);
  assert.match(u.regels[3].details.find((x) => x[0] === 'Naar anderen')[1], /^\d keer in 7 berichten$/); assert.ok(!kaal.regels[3].details.some((x) => x[0] === 'Naar anderen'));
});
test('naar anderen: weinig irritatie is te vroeg, ook na 200 dagen; een dag waarvan mail of WhatsApp ontbreekt is niet bekend', () => {
  const g = metAnder(maak(200, loting(22)), (d) => d.slice(8) === '10'), v = alles(g).samen.vragen.find((x) => x.id === 'socev-ander');   // één dag per maand
  assert.equal(v.stand, 'te vroeg'); assert.match(v.tekst, /de kleinste groep heeft [67] van de 15 dagen\. Op dit tempo kan het rond /); assert.equal(v.verschil, undefined);
  const heel = new Set(g.dagen.map((d) => d.datum).filter((d) => d !== g.tot)), w = R.overzicht(g.dagen, g.toon.concat(g.ander), g.tot, heel).strook.rijen.find((r) => r.id === 'ander').waarden; assert.equal(w[55], null); assert.equal(w[54], 0);
});
test('drempels: 59 dagen is te vroeg, en een groep van 14 ook; dan staat er een datum en geen voorlopig cijfer', () => {
  const v = (n, o) => alles(maak(n, loting(3), o)).samen.vragen;
  v(60).forEach((x) => { assert.equal(x.stand, 'te vroeg', x.id); assert.match(x.tekst, /^Nog te vroeg/); assert.equal(x.verschil, undefined); });
  assert.match(v(40)[0].tekst, /^Nog te vroeg: 39 van de 60 dagen\. Op dit tempo kan het rond \d+ (maart|april) 2030\.$/);
  const weinig = v(200, { f: (d) => { d.x.irr = d.datum <= '2030-02-01' && [1, 2, 4].includes(wk(d.datum)); } }).find((x) => x.id === 'werk-irritatie');   // 12 irritatiedagen
  assert.equal(weinig.stand, 'te vroeg'); assert.match(weinig.tekst, /de kleinste groep heeft 12 van de 15 dagen/);
});
test('apparaatwissel: een band die anders meet is geen verband, en twee horloges op één dag tellen als één dag', () => {
  // band B meet 2 uur meer, en in die tijd waren de werkdagen langer
  const g = maak(200, loting(11), { f: (d, v, r) => { const b = d.datum >= plus('2030-01-07', 100); d.x.slaap = 6 + (b ? 2 : 0) + 0.5 * r.n(); if (d.werkdag && b) d.werk_uren += 1; } });
  assert.equal(alles(g).samen.vragen[0].stand, 'niets');
  const l = alles(g).samen.lang.lijst.find((x) => x.id === 'agenda-hart'); assert.equal(l.groepen[0] + l.groepen[1], 200);
});
test('niet bekend is geen nul: dagen zonder berichten, met ongelezen berichten of met een gat in de gps tellen niet mee', () => {
  const g = maak(100, loting(5)); g.toon = g.toon.filter((t, i) => i >= 20 && i % 10); g.toon[5].stand = 'wacht'; g.dagen[60].volledig = 0;
  const n = g.toon.length - 1 - (60 % 10 ? 1 : 0); assert.equal(alles(g).samen.vragen.find((x) => x.id === 'werk-irritatie').dagen, n);
  assert.equal(alles(g).strook.rijen.find((r) => r.id === 'toon').waarden[6], null);   // een dag zonder berichten: leeg, geen nul
  const s = R.klaarzetten([{ datum: '2030-01-07', sport: '{}' }, { datum: '2030-01-08', sport: '{"stappen":5}' }], []).d; assert.equal(s.get('2030-01-07').sport, null); assert.equal(s.get('2030-01-08').sport, 0);
});
test('losse oudere berichten uit een ander gesprek laten de toon niet eerder beginnen dan het hoofdgesprek', () => {
  const g = maak(70, loting(9)); g.toon.forEach((t, i) => { if (i < 30) t.kanaal = 'code-proef'; });
  assert.equal(alles(g).toon.vanaf, g.dagen[30].datum); assert.ok(alles(g).samen.vragen.find((x) => x.id === 'werk-irritatie').dagen === 40);
});
test('de week: tegen de middelste van zijn acht weken, één uitschieter telt niet door, te weinig weken geeft geen oordeel', () => {
  const doe = (uren, slaap, n, wissel) => { const g = maak(n || 63, loting(2), { eenBand: !wissel, f: (d) => { const w = Math.floor((Date.parse(d.datum) - Date.parse('2030-01-07')) / 604800000); if (d.werkdag) d.werk_uren = uren[w] / 4; d.x.slaap = slaap[w]; d.x.irr = false; d.x.sport = 0; } }); return alles(g); };
  const a = doe([40, 41, 39, 0, 42, 40, 38, 41, 20], Array(9).fill(6.5)), w = a.regels.find((r) => r.id === 'werk');
  assert.equal(w.stand, 'minder'); assert.equal(w.waarde, '20 uur'); assert.equal(w.gewoon, 40); assert.equal(w.bij, 'minder dan gewoon (40)'); assert.equal(w.weken.length, 9);
  assert.equal(a.zin, 'De afgelopen zeven dagen was je korter van huis voor je werk dan gewoon (20 tegen 40 uur).');
  assert.equal(doe(Array(9).fill(40), Array(9).fill(6.5)).zin, 'Een gewone week: 40 uur van huis voor je werk en 6,5 uur slaap per nacht.');
  assert.equal(doe(Array(9).fill(40), Array(9).fill(6.5), 63, true).zin, 'De afgelopen zeven dagen: 40 uur van huis voor je werk en 6,5 uur slaap per nacht.');   // net een andere band: nog geen eigen gewoon
  assert.match(doe(Array(9).fill(40), [6.5, 6.4, 6.6, 6.5, 6.5, 6.4, 6.6, 6.5, 7.5]).zin, /sliep je langer \(7,5 tegen 6,5 uur\)\.$/);
  assert.equal(doe(Array(9).fill(40), Array(9).fill(6.5), 28).regels[0].bij, 'nog geen acht weken om mee te vergelijken');
});
test('sport telt pas vanaf de dag dat het te vergelijken is', () => {
  const g = maak(80, loting(4), { begin: '2026-09-01' }), u = alles(g), voor = g.dagen.filter((d) => d.datum < R.SPORT_VANAF).length; assert.ok(voor > 40);
  assert.ok(u.samen.vragen.find((x) => x.id === 'sport-slaap').dagen <= 80 - voor); assert.equal(u.regels.find((r) => r.id === 'sport').weken[0], null);
});
test('over langere tijd: het ingebouwde verschil voor een werkdag wordt gevonden, ook als de gps er nog niet was', () => {
  const g = maak(300, loting(6)); g.dagen.forEach((d) => { d.volledig = null; d.werkdag = null; d.werk_uren = null; });
  const u = alles(g).samen; assert.deepEqual(u.lang.gevonden.length, 1); assert.match(u.lang.gevonden[0], /^In de nacht voor een werkdag slaap je 0,\d uur korter dan voor een vrije dag \(marge 0,\d uur\)\.$/); assert.equal(u.dagen, 0);
});
test('t-grens klopt met de tabel', () => { for (const [df, t] of [[10, 3.581], [30, 3.03], [100, 2.871]]) assert.ok(Math.abs(R.tq(R.Z995, df) - t) < 0.01, df + ': ' + R.tq(R.Z995, df)); });
test('een dag in regels: niet gemeten, niet geweest en onvolledig staan er als woord', () => {
  const c = (r) => Object.fromEntries(R.dagCijfers(Object.assign({ datum: '2030-01-07', weg: '[]', lijf: '{}', sport: '{}', volledig: 1 }, r)));
  assert.equal(c({ werk_uren: null })['Van huis voor werk'], 'niet gemeten'); assert.equal(c({ werk_uren: 0 })['Van huis voor werk'], 'niet op de praktijk geweest'); assert.equal(c({ werk_uren: 0 })['Slaap ervoor'], 'niet gemeten');
  assert.equal(c({ werk_uren: 8.33, werk_van: '08:00', werk_tot: '17:00' })['Van huis voor werk'], '8,3 uur, 08:00 tot 17:00'); const u = c({ werk_uren: 8.33, werk_van: '08:00', werk_tot: '17:00', uit_uren: 10.2, uit_van: '07:20', uit_tot: '17:32' });   // wv5353
  assert.deepEqual([u['Van huis voor werk'], u['Op de praktijk']], ['10,2 uur, 07:20 tot 17:32', '08:00 tot 17:00']);
  assert.match(c({ werk_uren: 8, volledig: 0 })['Let op'], /niet te volgen/); assert.deepEqual(R.dagCijfers(undefined), []);
});
test('een week met een ontbrekende dag of ongelezen berichten krijgt geen oordeel, en zegt dat', () => {
  const g = maak(63, loting(8), { eenBand: true, f: (d) => { if (d.werkdag) d.werk_uren = 10; } }), laatste = g.dagen.filter((d) => d.werkdag).pop(), regel = (id) => alles(g).regels.find((r) => r.id === id);
  assert.equal(regel('werk').stand, 'gewoon'); laatste.werk_uren = null; laatste.sport = '{}'; laatste.volledig = 0;
  assert.deepEqual([regel('werk').stand, regel('werk').waarde, regel('werk').bij, regel('werk').weken[8]], [null, '30 uur', 'gemeten op 6 van de 7 dagen', null]); assert.equal(regel('sport').stand, null); assert.doesNotMatch(alles(g).zin, /korter van huis|sportte je minder/);
  g.toon.slice(-7).forEach((t) => { t.score = 0; }); g.toon[g.toon.length - 2].stand = 'wacht'; g.toon[g.toon.length - 2].score = null;
  assert.deepEqual([regel('toon').stand, regel('toon').waarde, regel('toon').bij, regel('toon').weken[8]], [null, 'niet bekend', 'nog niet alles gelezen', null]);
});

// ── wv5333: eten en middelen ──
test('eten: ingebouwde verbanden worden gevonden, en alleen hele dagen tellen mee', () => {
  const vind = (f, o) => { const g = metEten(maak(260, loting(31), Object.assign({ eenBand: true }, o)), loting(32), f); return Object.fromEntries(alles(g).samen.vragen.filter((v) => v.stand === 'verband').map((v) => [v.id, v.tekst])); };
  const a = vind((e, d, v, n) => { if (n && e.heel) { const x = JSON.parse(n.lijf); x.slaapduur['Band B'] -= e.laatste > 1200 ? 1.2 : 0; n.lijf = JSON.stringify(x); } }); assert.match(a['laat-slaap'], /^Als je laatste eten om \d\d:\d\d of later was, slaap je gemiddeld 1,\d uur korter dan als je eerder klaar was \(marge 0,\d uur, \d+ dagen\)\.$/);
  const b = vind((e, d) => { if (JSON.parse(d.lijf).slaapduur['Band B'] < 6.4) e.kcal += 500; }); assert.match(b['slaap-eten'], /^Na een korte nacht eet je gemiddeld \d\d0 kcal meer dan na een langere \(marge \d{2,3} kcal/);
  const half = metEten(maak(260, loting(31), { eenBand: true }), loting(32), (e) => { e.heel = false; e.laatste = null; }), u = alles(half); assert.ok(u.samen.vragen.filter((v) => /laat|eten/.test(v.id)).every((v) => v.stand === 'te vroeg' && v.dagen === 0)); assert.equal(u.regels.find((r) => r.id === 'voeding').waarde, 'niet bekend'); assert.equal(u.regels.find((r) => r.id === 'voeding').bij, "foto's van 7 dagen, nog geen hele dag");
  assert.ok(u.strook.rijen.find((r) => r.id === 'voeding').waarden.every((x) => x === null));
});
test('eten naast zijn eigen acht weken; middelen: elke dag, gemist en los', () => {
  const g = metEten(maak(63, loting(41)), loting(42), (e, d) => { e.heel = true; e.mist = null; e.kcal = d.datum > '2030-03-03' ? 2600 : 2000; }), r = (id) => alles(g).regels.find((x) => x.id === id); assert.deepEqual([r('voeding').stand, r('voeding').waarde, r('voeding').bij], ['meer', '2.600 kcal', 'per dag, over 7 hele dagen, meer dan gewoon (2.000)']);
  assert.deepEqual([r('middel').waarde, r('middel').bij, r('middel').details], ['elke dag', '1 vast middel', [['Vitamine Q', 'elke dag']]]);
  g.voeding.middel.set(g.tot, { gepland: 1, genomen: 1, lijst: [{ id: 1, naam: 'Vitamine Q', wat: 'niet' }, { id: 2, naam: 'Pijnstiller', wat: 'los' }] }); assert.deepEqual([r('middel').waarde, r('middel').details], ['1 keer niet', [['Vitamine Q', '6 van de 7 dagen'], ['Pijnstiller', '1 keer']]]);
});
