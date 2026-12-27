'use strict';
// wv5170: wie werkt er per dag (wie-werkt.js) en de aansluiting in server-delen/verlof.js. Alleen VERZONNEN mensen en teksten; databank in het geheugen, geen netwerk.
// Draaien: node --no-warnings --test test/wie-werkt.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const V = require('../verlof.js'), W = require('../wie-werkt.js');
const DAG = '2027-03-01', NU = Date.parse(DAG + 'T07:00:00+01:00'), OP = DAG + 'T05:05:00.000Z';   // maandag
const mens = (sleutel, naam, groep, w1, o) => Object.assign({ sleutel, naam, nmbrs_id: 'n-' + sleutel, cao: 'hz', groep, functie: 'x', dienst: [{ van: '2024-01-01', tot: null }], rooster: [{ van: '2027-01-01', uren: 20, w1: w1.concat(0, 0), w2: w1.concat(0, 0), gemaakt: '2026-12-01' }], let_op: [] }, o);
const P = () => [mens('mia', 'Mia Proefstra', 'assistent', [8.5, 8.5, 0, 8.5, 0]), mens('ella', 'Ella van Verzonnen', 'assistent', [8, 0, 8, 0, 0]), mens('sterre', 'Sterre Nepstra', 'assistent', [8, 8, 0, 0, 8]), mens('jolien', 'Jolien Fictie', 'assistent', [0, 9, 9, 0, 9]),
  mens('gijsje', 'Gijsje Bedacht', 'poh', [9, 9, 9, 9, 0]), mens('noor', 'Noor Droom', 'pa', [6, 0, 9, 8, 8], { elders: [{ wat: 'les', weekdagen: [3], van: '2026-09-01', tot: '2028-01-01' }] }), mens('fenna', 'Fenna Bestier', 'praktijkmanager', [4, 0, 4, 8, 0]),
  mens('arts', 'Tess Dokter', 'huisarts', [9, 0, 9, 0, 0], { cao: 'hidha' })];
function wereld(o) {
  const db = V.open(':memory:'), p = o && o.personen ? o.personen(P()) : P();
  V.metaZet(db, 'stand', { op: (o && o.op) || OP, personen: p, punten: [], instel: { initialen: { arts: 'TD' }, buiten_vast: { DB: 'Daan Buiten' } } });
  V.metaZet(db, 'artsenrooster', { op: (o && o.artsen_op) || OP, dagen: { '2027-03-01': ['TD', 'DB tot 13u', 'Mia Waarneemster'], '2027-03-02': ['DB'], '2027-03-03': ['DB', 'TD'], '2027-03-04': ['DB'], '2027-03-05': ['DB'] }, zoekt: {} });
  return db;
}
const vrij = (db, wie, van, tot, uren, op, status) => V.erbij(db, { persoon: wie, van, tot, uren: -Math.round(uren * 100), soort: 'wettelijk', wat: 'opname', bron: 'nmbrs', ref: wie + van, bron_op: op || '2027-02-01' }, status || 'goedgekeurd', 'Aurore', OP);
const doe = (db, o) => W.teams(db, Object.assign({ vandaag: DAG, nu: NU, van: DAG, dagen: 1 }, o));
const kort = (t) => Object.fromEntries(t.groepen.map((g) => [g.groep, g.mensen.map((m) => m.naam + (m.dagdeel ? ' ' + m.dagdeel : '')).join(',')]));
const memo = (tekst, uur) => () => ({ tekst, gezien_ms: NU - (uur == null ? 1 : uur) * 3600000 });

test('Aurore: rooster min goedgekeurd verlof, les, deeldag, feestdag en weekend; precies de afgesproken vorm', () => {
  const db = wereld(); vrij(db, 'ella', '2027-03-01', '2027-03-01', 8); vrij(db, 'sterre', '2027-03-01', '2027-03-01', 4); vrij(db, 'gijsje', '2027-03-01', '2027-03-01', 9, null, 'gevraagd');
  const r = doe(db, { dagen: 7 }), t = r.dagen[0];
  assert.deepEqual(kort(t), { Assistentes: 'Mia P.,Sterre', POH: 'Gijsje', 'PA i.o.': 'Noor', Huisartsen: 'Daan ochtend,Mia W.,Tess', Praktijkmanager: 'Fenna' });   // aangevraagd is nog geen verlof; een halve dag vrij = wel op de praktijk; twee Mia's krijgen een letter
  assert.deepEqual([Object.keys(t).sort(), Object.keys(t.groepen[0]).sort(), Object.keys(t.groepen[0].mensen[0]).sort(), t.zeker, t.gezien_op], [['datum', 'gezien_op', 'groepen', 'zeker'], ['groep', 'mensen'], ['dagdeel', 'naam'], true, OP]);
  assert.equal(kort(r.dagen[3])['PA i.o.'], undefined, 'donderdag is haar lesdag');
  assert.deepEqual(r.dagen.slice(5).map((x) => [x.zeker, x.groepen.length]), [[false, 0], [false, 0]], 'weekend');
  assert.deepEqual(doe(db, { van: '2027-03-29' }).dagen.map((x) => [x.zeker, x.groepen.length]), [[false, 0]], 'tweede paasdag');
  assert.doesNotMatch(JSON.stringify(r.dagen), /vrij|ziek|verlof|les\b|geheim/i);
});
test('versheid: Aurore ouder dan 48 uur = niet zeker; oud artsenrooster laat alleen de artsen weg; buiten het jaar niets', () => {
  assert.equal(doe(wereld({ op: '2027-02-27T07:30:00.000Z' })).dagen[0].zeker, true); assert.equal(doe(wereld({ op: '2027-02-27T05:30:00.000Z' })).dagen[0].zeker, false);
  assert.equal(doe(wereld({ op: '2027-03-01T09:30:00.000Z' })).dagen[0].zeker, false, 'een tijd in de toekomst telt niet');
  const t = doe(wereld({ artsen_op: '2027-02-25T05:00:00.000Z' })).dagen[0]; assert.deepEqual([t.zeker, 'Huisartsen' in kort(t)], [true, false]);
  assert.deepEqual(doe(wereld(), { van: '2030-01-07' }).dagen[0].groepen, []);
  const leeg = wereld({ personen: (l) => l.filter((x) => x.groep === 'huisarts') }); assert.equal(doe(leeg).dagen[0].zeker, false, 'alleen artsen = niet geloofwaardig');
});
test('weg: op het rooster maar niet op de tv, met een regel voor David; vervalt bij een rooster dat later in Aurore kwam', () => {
  const config = { weg: [{ wie: 'mia', van: '2027-02-01', tot: null, gezet: '2027-02-10', zin: 'met verlof' }, { wie: 'ella', van: '2027-02-01', tot: '2027-02-28', gezet: '2027-02-10' }, { wie: 'onbekend', van: '2027-01-01', gezet: '2027-01-01' }, { wie: 'sterre', van: 'fout', gezet: 'x' }] };
  const r = doe(wereld(), { config, dagen: 2 }); assert.equal(kort(r.dagen[0]).Assistentes, 'Ella,Sterre'); assert.deepEqual(r.weg, [{ wie: 'mia', naam: 'Mia Proefstra', dagen: ['2027-03-01', '2027-03-02'], zin: 'met verlof' }]);
  const db = wereld({ personen: (l) => { l[0].rooster.push({ van: '2027-03-01', uren: 8.5, w1: [8.5, 0, 0, 0, 0, 0, 0], w2: null, gemaakt: '2027-02-20' }); return l; } });
  assert.match(kort(doe(db, { config }).dagen[0]).Assistentes, /Mia/);
  assert.match(kort(doe(wereld(), { config, memo: memo('Mia P, Ella, Sterre') }).dagen[0]).Assistentes, /Mia/, 'de memo zegt dat ze er wel is'); assert.deepEqual(doe(wereld(), { config, memo: memo('Mia P, Ella, Sterre') }).weg, []);
});
test('wv5200 afwezig: wie op het rooster staat en er niet is, met de reden; artsen alleen met verlof; feestdag met zijn naam', () => {
  const db = wereld(); vrij(db, 'ella', '2027-03-01', '2027-03-03', 16); vrij(db, 'sterre', '2027-03-01', '2027-03-01', 4); vrij(db, 'gijsje', '2027-03-02', '2027-03-02', 9, null, 'gevraagd'); vrij(db, 'arts', '2027-03-03', '2027-03-03', 9); vrij(db, 'arts', '2027-03-01', '2027-03-01', 9, null, 'gevraagd');
  const config = { weg: [{ wie: 'mia', van: '2027-02-01', tot: null, gezet: '2027-02-10', zin: 'met verlof' }] }, r = doe(db, { config, dagen: 7 }), l = (i) => r.afwezig[i].mensen.map((m) => [m.wie, m.waarom, m.tot, m.deel, m.stand, m.zin].join(' ')).sort();
  assert.deepEqual(r.afwezig.map((x) => x.datum), r.dagen.map((x) => x.datum));
  assert.deepEqual(l(0), ['ella vakantie 2027-03-03 false goedgekeurd ', 'mia bekend  false  met verlof', 'sterre vakantie 2027-03-01 true goedgekeurd ']);
  assert.deepEqual(l(1), ['mia bekend  false  met verlof'], 'aangevraagd en wel op het rooster = gewoon aanwezig');
  assert.deepEqual(l(2), ['arts vakantie 2027-03-03 false goedgekeurd ', 'ella vakantie 2027-03-03 false goedgekeurd ']); assert.deepEqual(l(3), ['mia bekend  false  met verlof', 'noor les  false  ']); assert.deepEqual(l(5), []);
  assert.deepEqual(doe(db, { van: '2027-03-29' }).afwezig, [{ datum: '2027-03-29', feest: 'Tweede Paasdag', mensen: [] }]);
  assert.deepEqual(doe(db, { memo: memo('Jolien, Sterre') }).afwezig[0].mensen.filter((m) => m.waarom === 'memo').map((m) => m.wie), ['mia']);
});
test('memo lezen: lijst, vrij, dagdeel, plakwerk, tikfout; een onbekend woord maakt de regel onbruikbaar', () => {
  const n = P().map((x) => ({ id: x.sleutel, naam: x.naam })), l = (t) => { const r = W.leesMemo(t, n); return [[...r.er].map((x) => x.join(' ').trim()).join(','), [...r.weg].join(','), r.vuil]; };
  assert.deepEqual(l('Mia, Ella en Sterre'), ['mia,ella,sterre', '', 0]);
  assert.deepEqual(l('MiaElla van VerzonnenSterre'), ['mia,ella,sterre', '', 0], 'regels die aan elkaar geplakt zijn');
  assert.deepEqual(l('Ass: Mia tot 13u, Ella vanaf 12.30, Sterre 8.30-17.00\nVrij: Jolien'), ['mia ochtend,ella middag,sterre', 'jolien', 0]);
  assert.deepEqual(l('Mia en Ella vrij'), ['', 'mia,ella', 0]); assert.deepEqual(l('Gijsje ziek'), ['', 'gijsje', 0]); assert.deepEqual(l('Mia ochtend vrij'), ['mia middag', '', 0]);
  assert.deepEqual(l('Middag: Mia, Ella'), ['mia middag,ella middag', '', 0]);
  assert.deepEqual(l('Jolien, Sterra'), ['jolien', '', 1]); assert.equal(W.leesMemo('Sterra', n).noemt.has('sterre'), true, 'lijkt op Sterre: nooit erbij, wel beschermd tegen weglaten');
  assert.deepEqual(l('Taart Mia jarig'), ['', '', 1]); assert.deepEqual(l('Telefoon: Mia, Ella, Sterre'), ['', '', 3], 'een taakverdeling is geen rooster'); assert.deepEqual(l('Begeleiding ND'), ['', '', 1]);
  assert.deepEqual(l('Mia, Mia vrij'), ['', '', 1], 'spreekt zichzelf tegen'); assert.deepEqual(l('Mia Ella'), ['', '', 1]); assert.deepEqual(l('Mia, Ella, Ste…')[2] > 0, true); assert.deepEqual(l(''), ['', '', 0]); assert.deepEqual(l('Mia bellen over uitslag 12-3'), ['', '', 1]);
  const twee = n.concat({ id: 'mia2', naam: 'Mia Waarneemster' }), k = (t) => { const r = W.leesMemo(t, twee); return [[...r.er.keys()].join(), r.vuil]; };
  assert.deepEqual([k('Mia, Ella'), k('Mia P, Ella'), k('Mia Waarneemster')], [['ella', 1], ['mia,ella', 0], ['mia2', 0]]);
});
test('memo lezen (review Fable): twijfel, lenen, koppen, twee tijden, ontkenning en ruil', () => {
  const n = P().map((x) => ({ id: x.sleutel, naam: x.naam })), l = (t) => { const r = W.leesMemo(t, n); return [[...r.er].map((x) => x.join(' ').trim()).join(','), [...r.weg].join(','), r.vuil]; };
  for (const [t, uit] of [
    ['Mia, Ella?', ['mia', '', 1]], ['Ella ziek?', ['', '', 1]],
    ['Mia, Ella, Sterre - Jolien ziek', ['', 'jolien', 3]], ['Mia, Ella, Sterre, Jolien ziek', ['', 'jolien', 3]], ['Mia, Ella en Sterre vrij', ['', 'ella,sterre', 1]], ['Mia, Ella, Sterre. Jolien vrij', ['', 'jolien', 3]],
    ['Vrij: Jolien. Ass: Mia, Ella, Sterre', ['mia,ella,sterre', 'jolien', 0]], ['Vrij: Jolien Ass: Mia, Ella, Sterre', ['mia,ella,sterre', 'jolien', 0]], ['Ziek: Gijsje / Telefoon: Mia, Ella', ['', 'gijsje', 2]], ['Vrij: Jolien, werkt: Mia, Ella', ['mia,ella', 'jolien', 0]], ['Ziek Jolien Balie: Mia, Ella', ['mia,ella', 'jolien', 0]],
    ['Ass: Mia, Ella, Sterre\nVrij:\nJolien\nGijsje', ['mia,ella,sterre', 'jolien,gijsje', 0]], ['Tel: Mia / Balie: Ella, Sterre', ['ella,sterre', '', 1]],
    ['Sterre 8-12 en 13-17', ['sterre', '', 0]], ['Sterre 8-12, 13-17', ['sterre', '', 0]], ['Sterre 8-12 13-17', ['sterre', '', 0]], ['Mia tot 15u weg', ['', '', 1]], ['Mia 12-3', ['', '', 1]],
    ['Ella niet', ['', 'ella', 0]], ['Ella is er niet', ['', 'ella', 0]], ['geen Mia', ['', 'mia', 0]], ['Ella werkt niet', ['', 'ella', 0]], ['Ella niet vrij', ['', '', 1]], ['Ella niet vergeten', ['', '', 1]],
    ['Jolien ipv Mia', ['jolien', 'mia', 0]], ['Jolien i.p.v. Mia', ['jolien', 'mia', 0]], ['ipv Mia Jolien', ['', '', 1]], ['Mia ruilt met Jolien', ['', '', 1]], ['Ella vrij, Mia en Jolien wel', ['mia,jolien', 'ella', 0]], ['Vrij Mia Ella', ['', '', 1]], ['Mia later', ['', '', 1]], ['Stagiaire: Mia', ['', '', 1]],
  ]) assert.deepEqual(l(t), uit, t);
  assert.deepEqual([...W.leesMemo('Extra: Jolien', n).extra.keys()], ['jolien']);
  const t0 = process.hrtime.bigint(); W.leesMemo('a'.repeat(2e5), n); W.leesMemo('Mia '.repeat(5e4), n); W.leesMemo('a:'.repeat(1e5), n); assert.ok(Number(process.hrtime.bigint() - t0) < 5e8, 'lange tekst blijft snel');
});
test('memo: drie deeltijden zijn geen volledige lijst; oude notitie verliest van later verlof; artsen met een onbekende titel komen er niet op', () => {
  assert.match(kort(doe(wereld(), { memo: memo('Mia P tot 13u, Ella vanaf 13u, Gijsje ochtend vrij') }).dagen[0]).Assistentes, /Sterre/);
  const db = wereld(); vrij(db, 'mia', DAG, DAG, 8.5, '2027-02-28'); const oud = () => ({ tekst: 'Ass: Mia P, Ella, Sterre', gezien_ms: NU - 3600000, sinds_ms: NU - 5 * 86400000 });
  assert.equal(kort(doe(db, { memo: oud }).dagen[0]).Assistentes, 'Ella,Sterre'); assert.match(kort(doe(db, { memo: memo('Ass: Mia P, Ella, Sterre') }).dagen[0]).Assistentes, /Mia/);
  const a = wereld(); V.metaZet(a, 'artsenrooster', { op: OP, dagen: { [DAG]: ['TD tot 13u', 'Vacature', 'XY 8-12', 'Co-assistent', 'Bram de Proef vanaf 12u', 'DB halve dag'] }, zoekt: {} });
  assert.equal(kort(doe(a).dagen[0]).Huisartsen, 'Bram middag,Daan,Tess ochtend');
});
test('memo wint van Aurore: erbij, eraf, dagdeel; het verschil zonder reden op de lijst', () => {
  let r = doe(wereld(), { memo: memo('Ass: Mia P, Jolien, Ella tot 13u') });
  assert.equal(kort(r.dagen[0]).Assistentes, 'Ella ochtend,Jolien,Mia P.'); assert.equal(kort(r.dagen[0]).POH, 'Gijsje', 'een groep die de memo niet noemt blijft zoals Aurore zegt');
  assert.deepEqual(r.verschillen.map((x) => [x.dag, x.wie, x.soort]), [[DAG, 'jolien', 'memo_wel'], [DAG, 'sterre', 'memo_niet']]); assert.deepEqual(Object.keys(r.verschillen[0]).sort(), ['dag', 'naam', 'op', 'soort', 'wie']);
  r = doe(wereld(), { memo: memo('Mia P, Jolien, Ella, Sterra Zus') }); assert.equal(kort(r.dagen[0]).Assistentes, 'Ella,Jolien,Mia P.,Sterre', 'niet alles te lezen: niemand eraf');
  r = doe(wereld(), { memo: memo('Gijsje ziek') }); assert.deepEqual([kort(r.dagen[0]).POH, r.verschillen.length], [undefined, 1]); assert.doesNotMatch(JSON.stringify(r), /ziek/);
  r = doe(wereld(), { memo: memo('Jolien') }); assert.deepEqual([/Jolien/.test(kort(r.dagen[0]).Assistentes), r.verschillen.length], [false, 0], 'een losse naam is geen rooster');
  r = doe(wereld(), { memo: memo('Jolien extra') }); assert.match(kort(r.dagen[0]).Assistentes, /Jolien/);
  r = doe(wereld(), { memo: memo('Tess vrij') }); assert.match(kort(r.dagen[0]).Huisartsen, /Tess/, 'artsen volgen het artsenrooster');
});
test('memo: te oud, uit de toekomst of ouder dan een wijziging in Aurore telt niet', () => {
  assert.equal(doe(wereld(), { memo: memo('Gijsje ziek', 71) }).verschillen.length, 1); assert.equal(doe(wereld(), { memo: memo('Gijsje ziek', 73) }).verschillen.length, 0); assert.equal(doe(wereld(), { memo: memo('Gijsje ziek', -2) }).verschillen.length, 0);
  const db = wereld(); vrij(db, 'mia', DAG, DAG, 8.5, '2027-02-28'); vrij(db, 'ella', DAG, DAG, 8, '2027-02-20');
  const r = doe(db, { memo: memo('Mia P, Ella, Sterre', 60) }); assert.equal(kort(r.dagen[0]).Assistentes, 'Ella,Sterre', 'verlof van Mia kwam na de memo in Aurore, dat van Ella ervoor');
});

test('memo zonder vast format (wv5172): hoofdletters, streepjes, zonder komma, va, t/m, een mededeling ertussen', () => {
  const n = P().map((x) => ({ id: x.sleutel, naam: x.naam })), l = (t) => { const r = W.leesMemo(t, n); return [[...r.er].map((x) => x.join(' ').trim()).join(','), [...r.weg].join(','), r.vuil]; };
  for (const [t, uit] of [
    ['JOLIEN VAKANTIE', ['', 'jolien', 0]], ['MIA TOT 11 UUR, ELLA, STERRE', ['mia ochtend,ella,sterre', '', 0]], ['mia tot 11, ella, sterre', ['mia ochtend,ella,sterre', '', 0]], ['Mia (tot 11), Ella (ziek), Sterre', ['mia ochtend,sterre', 'ella', 0]],
    ['Mia - Ella - Sterre', ['mia,ella,sterre', '', 0]], ['Mia-Ella-Sterre', ['mia,ella,sterre', '', 0]], ['MIA ELLA STERRE', ['mia,ella,sterre', '', 0]], ['Mia/Ella/Sterre', ['mia,ella,sterre', '', 0]], ['Mia Ella', ['', '', 1]], ['Mia tot 11u Ella Sterre', ['', '', 1]],
    ['Mia va 13u, Ella', ['mia middag,ella', '', 0]], ['Mia v.a. 10.30 uur, Ella', ['mia,ella', '', 0]], ['Mia t/m 11 uur, Ella', ['mia ochtend,ella', '', 0]], ['Mia tot en met 12.30, Ella', ['mia ochtend,ella', '', 0]], ['Mia 8.30 t/m 12.30', ['mia ochtend', '', 0]],
    ['Jolien vakantie t/m 3-1', ['', 'jolien', 0]], ['JOLIEN VAKANTIE T/M 3 JANUARI', ['', 'jolien', 0]], ['Jolien vrij t/m vrijdag', ['', 'jolien', 0]], ['Vakantie: Jolien t/m 3/1, Ella', ['', 'jolien,ella', 0]], ['Jolien vakantie 21-12 t/m 3-1', ['', '', 1]], ['Jolien vakantie vanaf 3-1', ['', '', 1]], ['Jolien t/m vrijdag', ['', '', 1]],
    ['Mia, Ella, Sterre, taart in de keuken', ['mia,ella,sterre', '', 1]], ['Overleg 12.30\nMia, Ella, Sterre', ['mia,ella,sterre', '', 1]], ['Mia, Ella\n…\nSterre', ['mia,ella,sterre', '', 1]], ['Vera, Mia, Ella', ['mia,ella', '', 1]], ['Vandaag alleen Mia en Ella', ['mia,ella', '', 0]],
    ['vrij Mia, Ella, Sterre, Jolien', ['', 'mia', 3]], ['geen Mia, Ella, Sterre', ['', 'mia', 2]], ['Mia om 11 uur weg', ['', '', 1]], ['Mia later (10 uur), Ella', ['ella', '', 1]], ['Jolien vak, Ella zwangerschapsverlof', ['', 'jolien,ella', 0]], ['JOLIEN VAKANTIE MIA TOT 11 UUR', ['', '', 1]],
    // review Fable wv5172: een kop die geen kop is, een los "vrij", kleine uren, datums met een punt, een dagdeel achteraan
    ['Mia ziek :(\nElla, Sterre', ['ella,sterre', 'mia', 0]], ['Mia: ziek, Ella', ['', '', 3]], ['Mia, Ella, Sterre, Jolien: vrij', ['', '', 5]], ['Morgen Mia, Ella, Sterre, Jolien', ['', '', 4]], ['Mia tot 11 uur, Ella: vrij', ['mia ochtend', 'ella', 0]], ['Bezetting: Mia, Ella, Sterre', ['mia,ella,sterre', '', 0]], ['Mia vrij: tandarts\nElla\nSterre\nJolien', ['ella,sterre,jolien', '', 2]], ['Jolien - vrij\nMia\nElla\nSterre', ['mia,ella,sterre', '', 2]], ['Jolien, vrij', ['', '', 2]], ['Mia - ziek - Ella', ['', '', 3]],
    ['Mia tot 3 uur, Ella, Sterre', ['ella,sterre', '', 1]], ['Mia vanaf 1 uur', ['', '', 1]], ['Jolien vakantie t/m 3.01', ['', '', 1]], ['Jolien vakantie t/m 10.01', ['', '', 1]], ['Jolien vrij tot 10.01', ['', '', 1]], ['Jolien vakantie tot 10', ['', '', 1]], ['Jolien vrij tot 10.30', ['jolien middag', '', 0]],
    ['Mia, Ella ochtend, Sterre, Jolien middag', ['ella ochtend,jolien middag', '', 2]], ['Mia ochtend, Ella, Sterre', ['mia ochtend,ella,sterre', '', 0]], ['Ella, Sterre, Mia tot 11 uur', ['ella,sterre,mia ochtend', '', 0]],
  ]) assert.deepEqual(l(t), uit, t);
});
// wv5193: de vormen uit de eerste vier echte weken (7-12 t/m 8-1), met verzonnen namen; wat erop lijkt en iets anders kan zijn, blijft onleesbaar
test('memo in de vormen die echt binnenkwamen (wv5193)', () => {
  const n = P().map((x) => ({ id: x.sleutel, naam: x.naam })), l = (t) => { const r = W.leesMemo(t, n); return [[...r.er].map((x) => x.join(' ').trim()).join(','), [...r.weg].join(','), r.vuil]; };
  for (const [t, uit] of [
    ['Mia komt 10:00 uur', ['mia', '', 0]], ['Mia komt om 10 uur', ['mia', '', 0]], ['Mia komt 13.30', ['mia middag', '', 0]], ['Mia komt 10', ['', '', 1]], ['Mia begint 10.01', ['', '', 1]], ['Mia start 4 januari', ['', '', 1]], ['Mia komt later', ['', '', 1]], ['Mia komt niet', ['', '', 1]], ['Mia komt 13:30 uur niet', ['', '', 1]],
    ['Monteur komt 10:00 uur', ['', '', 1]], ['Moeder Mia komt 10:00 uur', ['', '', 1]], ['Mia komt 14:00 uur voor gesprek', ['', '', 1]],
    ['Mia vrij vanaf 10.30, Ella en Gijsje', ['mia ochtend,ella,gijsje', '', 0]], ['Mia vrij vanaf 11', ['', '', 1]], ['Mia vrij vanaf 11.12', ['', '', 1]], ['Mia vakantie vanaf 10.30', ['', '', 1]], ['Mia vrij vanaf 8.30', ['', '', 1]],
    ['Mia vanaf 8.30 - 12.00', ['mia ochtend', '', 0]], ['Mia van 13.00 - 17.00 uur', ['mia middag', '', 0]], ['Mia van 10.01 - 12.01', ['', '', 1]], ['Mia 10.01-12.01', ['', '', 1]], ['Mia 8.00-12.10', ['mia ochtend', '', 0]], ['Mia vrij van 8-10', ['', '', 1]], ['Mia vrij van 10.12 - 12.12', ['', '', 1]], ['Mia vakantie van 28.12 - 3.01', ['', '', 1]],
    ['Mia, Ella en Gijsje(ochtend)', ['mia,ella,gijsje ochtend', '', 0]], ['Mia, Ella en Gijsje (ochtend)', ['gijsje ochtend', '', 2]], ['Mia, Ella(vrij)', ['', 'ella', 1]],
    ['Mia, Ella Sterre', ['mia,ella,sterre', '', 0]], ['Mia Ella, Sterre Jolien', ['', '', 2]], ['Mia, Ella Mia', ['', '', 1]], ['Mia, Ella Sterre vrij', ['mia', '', 1]], ['Mia, Ella belt Sterre', ['mia', '', 1]],
  ]) assert.deepEqual(l(t), uit, t);
});
test('twee plekken (wv5172): boven de agenda en in het eerste blok zijn samen een bron; bij tegenspraak blijft Aurore', () => {
  const p = (plek, tekst, o) => Object.assign({ plek, tekst, gezien_ms: NU - 3600000 }, o), kijk = (m, b, w) => { const r = doe(w || wereld(), { memo: () => [m && p('memo', m), b && p('blok', b)].filter(Boolean) }); return [kort(r.dagen[0]).Assistentes, r.verschillen.map((x) => x.wie + ' ' + x.soort).join(','), r.memo[0]]; };
  // Davids voorbeeld, met verzonnen namen: Aurore heeft Mia, Ella en Sterre
  let r = kijk('STERRE VAKANTIE', 'Mia P tot 11 uur, Jolien, Ella'); assert.deepEqual(r.slice(0, 2), ['Ella,Jolien,Mia P. ochtend', 'sterre memo_niet,jolien memo_wel']); assert.deepEqual(r[2], { dag: DAG, plekken: 2, namen: 4, lijst: true, vuil: 0, tegen: 0 });
  assert.deepEqual(kijk(null, 'Mia P tot 11 uur, Jolien, Ella').slice(0, 2), ['Ella,Jolien,Mia P. ochtend', 'jolien memo_wel,sterre memo_niet'], 'alleen het blok: Sterre staat niet op de lijst');
  assert.deepEqual(kijk('Mia P tot 11 uur, Jolien, Ella', null).slice(0, 2), ['Ella,Mia P. ochtend,Sterre', ''], 'boven de agenda blijft de oude regel: drie namen zonder tijd');
  assert.deepEqual(kijk('Sterre ziek', null).slice(0, 2), ['Ella,Mia P.', 'sterre memo_niet']); assert.deepEqual(kijk(null, null), ['Ella,Mia P.,Sterre', '', undefined]);
  r = kijk('Sterre vakantie', 'Mia P, Ella, Sterre'); assert.deepEqual([r[0], r[1], r[2].tegen], ['Ella,Mia P.,Sterre', 'sterre memo_tegen', 1]);
  assert.deepEqual(kijk('Jolien vrij', 'Mia P, Ella, Sterre, Jolien').slice(0, 2), ['Ella,Mia P.,Sterre', 'jolien memo_tegen'], 'tegenspraak zet ook niemand erbij');
  assert.deepEqual(kijk('Mia P ochtend', 'Mia P vanaf 13u, Ella, Sterre').slice(0, 2), ['Ella,Mia P.,Sterre', 'mia memo_tegen'], 'twee dagdelen'); assert.deepEqual(kijk('Mia P', 'Mia P tot 11 uur').slice(0, 2), ['Ella,Mia P. ochtend,Sterre', ''], 'de een zegt meer dan de ander');
  assert.deepEqual(kijk('Sterre: ziek', 'Mia P, Ella, Sterre, Jolien').slice(0, 2), ['Ella,Jolien,Mia P.,Sterre', 'jolien memo_wel']); assert.deepEqual(kijk('Jolien: ziek', 'Mia P, Ella, Jolien').slice(0, 2), ['Ella,Mia P.,Sterre', ''], 'een naam in een kop telt als twijfel');
  assert.deepEqual(kijk(null, 'Mia P tot 11, Ella vanaf 12, Jolien tot 13u').slice(0, 2), ['Ella middag,Mia P. ochtend,Sterre', ''], 'drie deeltijden');
  assert.deepEqual(kijk('Taart in de keuken', 'Mia P, Ella, Jolien').slice(0, 2), ['Ella,Jolien,Mia P.,Sterre', 'jolien memo_wel'], 'ergens iets onleesbaars: niemand eraf'); assert.deepEqual(kijk('Sterre?', 'Mia P, Ella, Sterre vrij').slice(0, 2), ['Ella,Mia P.,Sterre', ''], 'twijfel op de ene plek beschermt op beide');
  assert.equal(kort(doe(wereld(), { memo: () => [p('blok', 'Mia P, Ella, Gijsje')] }).dagen[0]).POH, 'Gijsje'); assert.deepEqual(doe(wereld({ personen: (l) => { l.push(mens('roos', 'Roos Bedenksel', 'poh', [9, 9, 9, 9, 0])); return l; } }), { memo: () => [p('blok', 'Mia P, Ella, Gijsje')] }).verschillen.map((x) => x.wie), ['sterre'], 'een POH die meehelpt haalt de andere POH niet weg');
  // elke plek heeft zijn eigen tijd: verlof dat na de memo in Aurore kwam, telt tegen die memo maar niet tegen een blok van vanochtend
  const db = wereld(); vrij(db, 'mia', DAG, DAG, 8.5, '2027-02-28');
  assert.equal(kort(doe(db, { memo: () => [p('memo', 'Mia P extra', { sinds_ms: NU - 5 * 86400000 })] }).dagen[0]).Assistentes, 'Ella,Sterre'); assert.match(kort(doe(db, { memo: () => [p('memo', 'Mia P vrij', { sinds_ms: NU - 5 * 86400000 }), p('blok', 'Mia P extra')] }).dagen[0]).Assistentes, /Mia/);
  assert.deepEqual(doe(wereld(), { memo: () => [p('memo', 'Sterre ziek', { gezien_ms: NU - 73 * 3600000 })] }).memo, []);
});

// wv5196 (David 26-12-2026 11:34: "het wisselt hoe het boven de dag staat, ook niet altijd eerste blok, wel altijd een grijze of een paarse"): zijn schermafdruk van vier dagen, met verzonnen namen
test('alle grijze en paarse blokken aan het begin van de dag, en lijstjes van twee', () => {
  const p = (plek, tekst) => ({ plek, tekst, gezien_ms: NU - 3600000 }), kijk = (m, b, o) => { const r = doe(wereld(), Object.assign({ memo: () => [m && p('memo', m), b && p('blok', b)].filter(Boolean) }, o)), t = r.dagen[0]; return [kort(t).Assistentes, r.verschillen.map((x) => x.wie + ' ' + x.soort).join(','), r.memo[0]]; };
  // Aurore: maandag Mia, Ella, Sterre (assistentes) en Gijsje (POH)
  let r = kijk('STERRE VAKANTIE', "'Fruit op je werk' wisseldag\n\nMia P en Ella\n\nSTERRE VAKANTIE"); assert.deepEqual(r, ['Ella,Mia P.', 'sterre memo_niet', { dag: DAG, plekken: 2, namen: 3, lijst: true, vuil: 0, tegen: 0 }], 'dag 1');
  r = kijk('STERRE VAKANTIE, ELLA VRIJ', 'Holter 1 weg\n\nJolien, Gijsje en Mia P\n\nSTERRE VAKANIE'); assert.deepEqual([r[0], r[1], r[2].vuil, r[2].tegen], ['Jolien,Mia P.', 'sterre memo_niet,ella memo_niet,jolien memo_wel', 0, 0], 'dag 2, met de tikfout');
  r = kijk('Mia P, Ella', 'Holter 1 weg'); assert.deepEqual([r[0], r[1], r[2].vuil], ['Ella,Mia P.', 'sterre memo_niet', 0], 'dag 3: de memo zegt hier wie er is');
  r = kijk('Sterre vakantie', 'Holter 1 weg\n\nGijsje en Mia P'); assert.deepEqual([r[0], r[1]], ['Mia P.', 'sterre memo_niet,ella memo_niet'], 'dag 4: een POH helpt mee, Ella staat niet op de lijst');
  assert.equal(kort(doe(wereld({ personen: (l) => { l.push(mens('roos', 'Roos Bedenksel', 'poh', [9, 9, 9, 9, 0])); return l; } }), { memo: () => [p('blok', 'Gijsje en Mia P')] }).dagen[0]).POH, 'Gijsje,Roos', 'de lijst gaat over de assistentes: een andere POH blijft staan');
  const niets = 'Ella,Mia P.,Sterre';
  for (const [m, b, uit, waarom] of [
    [null, 'Jolien, Ella', 'Ella,Jolien', 'geruild: Jolien erbij, de rest niet op de lijst'], [null, 'Mia P tot 11 uur en Ella', 'Ella,Mia P. ochtend', 'in een blok mag er een met een tijd bij'], ['Assistentes: Mia P, Ella', null, 'Ella,Mia P.', 'onder een kop'],
    ['Mia P tot 11 uur, Ella', null, 'Ella,Mia P. ochtend,Sterre', 'in de memo twee namen zonder tijd'], [null, 'Mia P', niets, 'een losse naam'], [null, 'Mia P\n\nElla', niets, 'twee losse blokken zijn geen lijst'],
    [null, 'Overleg Mia P en Ella', niets, 'een taak'], [null, 'Mia P en Ella lunch', niets, 'een taak'], [null, 'Mia P en Ella?', niets, 'vraagteken'], ['Telefoon: Mia P, Ella', null, niets, 'taakverdeling'], [null, 'Mia P en Ella\nHolter ophalen', niets, 'in hetzelfde blok nog iets anders'],
    [null, 'Mia P en Fenna', niets, 'met de praktijkmanager: een overleg'], [null, 'Mia P en Noor', niets, 'met de PA'], [null, 'Mia P en Tess', niets, 'met een arts'], [null, 'Gijsje en Jolien', niets, 'geen assistente bij die Aurore vandaag ook heeft'],
    ['Jolien, Ella', 'Mia P en Sterre', niets, 'twee tweetallen zonder iemand gemeen: een ervan kan vrij betekenen'], ['Sterre, Jolien', 'Sterre vakantie\n\nMia P en Ella', niets, 'het tweetal in de memo is hier wie er weg is'],
    ['Mia P, Ella', 'Mia P en Ella', 'Ella,Mia P.', 'twee keer hetzelfde'], ['Mia P, Ella', 'Mia P, Ella, Sterre', niets, 'samen zijn ze het'], ['Mia P, Ella', 'Mia P, Jolien', niets, 'twee verschillende tweetallen: Aurore blijft'], ['Mia P, Jolien', 'Mia P, Ella, Sterre', niets, 'het tweetal past niet in de langere lijst'], [null, 'Mia P en Ella\n\nEla ruilt', niets, 'lijkt op een naam: niemand eraf'], [null, 'Mia P en Ella\n\n…', niets, 'een afgevallen regel: niemand eraf'],
    [null, 'Mia P en Ella\n\nSterre om 9 uur bellen', niets, 'over Sterre staat iets wat niet te lezen is'], [null, 'Vrij:\nSterre\n\nMia P en Ella', 'Ella,Mia P.', 'een kop geldt niet voor het volgende blok'], [null, 'Taart\n\nBalie open 8 uur', niets, 'blokken zonder naam doen niets'], ['Sterre anwezig', null, niets, 'alleen vakantie mag een tikfout hebben'],
  ]) assert.equal(kijk(m, b)[0], uit, waarom + ': ' + m + ' | ' + b);
  assert.equal(kort(doe(wereld(), { van: '2027-03-05', memo: () => [p('memo', 'Mia P, Ella')] }).dagen[0]).Assistentes, 'Jolien,Sterre', 'vrijdag werken ze volgens Aurore geen van beiden: kan de lijst zijn van wie er vrij is');
  // elk blok zijn eigen sinds: verlof dat na het lijstje in Aurore kwam wint, ook als "Holter" vanochtend veranderde
  const db = wereld(), oud = NU - 5 * 86400000; vrij(db, 'mia', DAG, DAG, 8.5, '2027-02-28'); const met = (sinds_per) => kort(doe(db, { memo: () => [Object.assign(p('blok', 'Holter 2 weg\n\nMia P, Ella, Sterre'), { sinds_ms: NU - 3600000, sinds_per })] }).dagen[0]).Assistentes;
  assert.deepEqual([met([NU - 3600000, oud]), met([oud, NU - 3600000])], ['Ella,Sterre', 'Ella,Mia P.,Sterre']);
  assert.deepEqual(kijk(null, 'Taart\n\nHolter 1 weg')[2], { dag: DAG, plekken: 1, namen: 0, lijst: false, vuil: 0, tegen: 0 });
});

// ── de aansluiting: server-delen/verlof.js met een nagebootste pod ──
test('pod: opdracht team voor Socev, de lijst alleen in Davids eigen antwoord, kapotte instelling = geen team', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NU });
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'wie-werkt-')), pm = path.join(map, 'pm'), fouten = [], logs = []; fs.mkdirSync(pm); t.after(() => fs.rmSync(map, { recursive: true, force: true }));
  { const db = V.open(map), bron = wereld(); for (const k of ['stand', 'artsenrooster']) V.metaZet(db, k, V.metaLees(bron, k, null)); db.close(); }
  fs.writeFileSync(path.join(map, 'team.json'), JSON.stringify({ weg: [{ wie: 'sterre', van: '2027-02-01', tot: null, gezet: '2027-02-10', zin: 'met verlof' }] }));
  fs.writeFileSync(path.join(pm, 'staat.json'), JSON.stringify({ versie: 2, datums: { [DAG]: { gezien_ms: NU - 3600000, dag: { dagnotitie: 'Gijsje ziek' } } }, log: {} }));
  const oud = [process.env.VERLOF_DIR, process.env.PROMEDICO_AGENDA_DIR]; process.env.VERLOF_DIR = map; process.env.PROMEDICO_AGENDA_DIR = pm;
  t.after(() => ['VERLOF_DIR', 'PROMEDICO_AGENDA_DIR'].forEach((k, i) => { if (oud[i] === undefined) delete process.env[k]; else process.env[k] = oud[i]; }));
  const F = require.resolve('../server-delen/verlof.js'); delete require.cache[F]; t.after(() => delete require.cache[F]);
  const D = require(F)({ podMap: path.join(__dirname, '..'), require: (p) => (p[0] === '.' ? require(path.join(__dirname, '..', p)) : require(p)), fs, path, crypto: require('crypto'), appStaat: { tellers: {} }, appTeller: () => true, logError: (n) => fouten.push(n), schrijfLog: (r) => logs.push(r), velden: JSON.stringify,
    nu: () => 'NU', rolPrimair: () => true, appStuur: (r, s, b) => Object.assign(r, { status: s, body: b }), appWeiger: (r, s, f) => Object.assign(r, { status: s, body: { fout: f } }) });
  let r = await D.verlofSmal({ opdracht: 'team', dagen: 2 }, { mk: false });
  assert.deepEqual([r.status, r.j.dagen.length, kort(r.j.dagen[0]).Assistentes, kort(r.j.dagen[0]).POH, r.j.verschillen.length, r.j.weg.length], [200, 2, 'Ella,Mia P.', undefined, 1, 1]); assert.doesNotMatch(JSON.stringify(r.j.dagen), /ziek|verlof/);
  for (const fout of [{ dag: 'gisteren' }, { dagen: 15 }, { dagen: 'x' }]) assert.equal((await D.verlofSmal(Object.assign({ opdracht: 'team' }, fout), {})).status, 400);
  const get = async (route) => { const x = { _app: {} }; await D.appVerlof({}, x, null, route, null); return x.body; };
  assert.deepEqual([(await get('GET /app/verlof')).rooster_nakijken.verschillen[0].soort, (await get('GET /app/verlof/2027')).rooster_nakijken], ['memo_niet', undefined]);
  // wv5172: is de agenda van de assistentes gezien, dan telt die (ook leeg); de dagnotitie van Davids eigen agenda alleen voor dagen die daar niet in zitten
  const mj = (dag) => fs.writeFileSync(path.join(pm, 'memo.json'), JSON.stringify({ versie: 1, dagen: { [DAG]: { 'a:assistentes': dag } } })), v = (tekst) => ({ tekst, gezien_ms: NU - 3600000, sinds_ms: NU - 3600000 });
  mj({ memo: v('Ella ziek'), blok: v(null) }); assert.deepEqual([kort(D.verlofTeam(DAG, 1).dagen[0]).Assistentes, kort(D.verlofTeam(DAG, 1).dagen[0]).POH], ['Mia P.', 'Gijsje']);
  mj({ memo: v(null) }); assert.deepEqual([kort(D.verlofTeam(DAG, 1).dagen[0]).POH, D.verlofTeam(DAG, 1).memo], ['Gijsje', []]);
  fs.writeFileSync(path.join(pm, 'memo.json'), 'kapot'); assert.equal(kort(D.verlofTeam(DAG, 1).dagen[0]).POH, undefined); fs.rmSync(path.join(pm, 'memo.json'));
  fs.writeFileSync(path.join(pm, 'staat.json'), 'kapot'); assert.equal(kort(D.verlofTeam(DAG, 1).dagen[0]).POH, 'Gijsje', 'geen memo: Aurore telt');
  fs.writeFileSync(path.join(map, 'team.json'), '{'); assert.deepEqual([D.verlofTeam(DAG, 1), (await D.verlofSmal({ opdracht: 'team' }, {})).status, 'rooster_nakijken' in await get('GET /app/verlof')], [null, 503, false]);
  assert.equal(logs.length, 0); assert.deepEqual(new Set(fouten), new Set(['wie-werkt-config']));
});
test('ontvanger: notitie_ms = sinds wanneer de dagnotitie er zo staat; blijft bij dezelfde tekst, ook voor een rij van vóór dit veld', () => {
  const A = require('../promedico-agenda.js'), poort = { beoordeel: () => ({ tegenhouden: false }), maakEigen: () => ({}) }, st = A.legeStaat(), zie = (ms, t) => { A.verwerkStand(st, { weergave: 'werkweek', periode_van: DAG, periode_tot: DAG, dagen: [Object.assign({ datum: DAG, sjabloon: [], blokken: [] }, t ? { dagnotitie: t } : {})] }, ms, ms, poort, null); return st.datums[DAG].notitie_ms; };
  assert.deepEqual([zie(1000, 'Mia vrij'), zie(2000, 'Mia vrij'), zie(3000, 'Ella vrij'), zie(4000, null)], [1000, 1000, 3000, undefined]);
  zie(5000, 'Mia vrij'); delete st.datums[DAG].notitie_ms; assert.equal(zie(6000, 'Mia vrij'), 5000);
});
test('verlof.tolgaarde.nl krijgt niets van dit alles: het beeld kent geen veld voor memo, team of weg', () => {
  const b = require('../verlof-beeld.js').beeld(wereld(), { vandaag: DAG, nu: OP }).beeld; for (const k of ['team', 'memo', 'weg', 'rooster_nakijken']) { assert.equal(k in b, false); assert.throws(() => require('../verlof-beeld.js').mag(Object.assign({}, b, { [k]: [] }))); }
});
