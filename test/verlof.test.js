'use strict';
// wv5027: OVIS Verlof — grootboek, recht, Nmbrs-verwerking, A4 en de routes. Alleen VERZONNEN personen en uren.
// Draaien: node --no-warnings --test test/verlof.test.js   (VERLOF_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const V = require(process.env.VERLOF_JS || path.join(__dirname, '..', 'verlof.js'));

const E1 = '11111111-1111-4111-8111-111111111111', E2 = '22222222-2222-4222-8222-222222222222', E3 = '33333333-3333-4333-8333-333333333333';
const GR = [{ leaveGroupId: 'g1', group: '1' }, { leaveGroupId: 'g2', group: '2' }, { leaveGroupId: 'g3', group: '3' }, { leaveGroupId: 'g4', group: '4' }];
const wk = (a) => { const k = ['hoursMonday', 'hoursTuesday', 'hoursWednesday', 'hoursThursday', 'hoursFriday', 'hoursSaturday', 'hoursSunday'], o = {}; k.forEach((x, i) => { o[x] = a[i] || 0; }); return o; };
const rooster = (van, uren, w1, w2, op) => ({ startDate: van + 'T00:00:00Z', hoursPerWeek: uren, week1: wk(w1), week2: wk(w2 || w1), createdAt: (op || '2026-01-01') + 'T00:00:00Z' });
let teller = 0;
const vraag = (van, tot, hours, o) => Object.assign({ leaveRequestsId: 'r' + (++teller), leaveGroupId: 'g1', status: 'approved', type: 'takeUp', startDate: van + 'T00:00:00Z', endDate: tot + 'T00:00:00Z', hours, createdAt: '2027-01-02T00:00:00Z', changedAt: '2027-01-02T00:00:00Z' }, o || {});
const config = () => ({ personen: [
  { sleutel: 'proef-een', naam: 'Proef Een', nmbrs_id: E1, cao: 'hz', contract: { weekuren: 38, vakantie: 80 } },
  { sleutel: 'proef-arts', naam: 'Aart Proefarts', nmbrs_id: null, geboren: '1980-02-03', cao: 'hidha', contract: null, dienst: [{ van: '2027-01-01', tot: null }], rooster: [{ van: '2027-01-01', uren: 27, w1: [9, 0, 9, 9, 0, 0, 0], w2: [9, 0, 9, 9, 0, 0, 0] }] }] });
function wereld(o) {
  return Object.assign({ config: config(), groepen: GR, vandaag: '2027-03-01', nu: '2027-03-01T06:00:00.000Z',
    employments: [{ employeeId: E1, employments: [{ startDate: '2022-01-01T00:00:00Z', endDate: null }] }],
    schedules: [{ employeeId: E1, schedules: [rooster('2022-01-01', 38, [7.6, 7.6, 7.6, 7.6, 7.6])] }],
    personalinfo: [{ employeeId: E1, info: [{ basicInfo: { firstName: 'Proef', lastName: 'Een' }, birthInfo: { birthDate: '1990-01-01T00:00:00Z' } }] }],
    jaren: { 2026: [], 2027: [], 2028: [] } }, o || {});
}
const rq = (...l) => [{ employeeId: E1, EmployeeLeaveRequests: l }];
const rij = (db, s, jaar, dag) => V.scherm(db, jaar || 2027, dag || '2027-03-01').personen.find((x) => x.sleutel === (s || 'proef-een'));

test('feestdagen: Pasen, Hemelvaart, Koningsdag op zondag, 5 mei alleen in een lustrum', () => {
  const f = V.feestdagen(2027);
  assert.ok(f.has('2027-03-28') && f.has('2027-03-29') && f.has('2027-05-06') && f.has('2027-05-17') && f.has('2027-04-27'));
  assert.ok(!f.has('2027-05-05') && V.feestdagen(2030).has('2030-05-05') && V.feestdagen(2031).has('2031-04-26'));
});
test('recht: cao-voorbeelden en het hoogste van cao en contract', () => {
  const p = (cao, uren, c) => ({ cao, contract: c || null, dienst: [{ van: '2020-01-01', tot: null }], rooster: [{ van: '2020-01-01', uren, w1: [], w2: [] }] });
  let r = V.rechtBereken(p('hz', 38, { weekuren: 38, vakantie: 80 }), 2027);
  assert.deepStrictEqual([r.wettelijk, r.bovenwettelijk, r.plb], [15200, 3800, 2500]);
  r = V.rechtBereken(p('hidha', 27, { weekuren: 27, vakantie: 157.28 }), 2027);
  assert.deepStrictEqual([r.wettelijk + r.bovenwettelijk, r.plb], [15728, 0]);
  assert.strictEqual(V.rechtBereken(p('hidha', 18), 2027).bovenwettelijk + 7200, 10485);
  r = V.rechtBereken(p('hz', 20, { weekuren: 20, vakantie: 120 }), 2027);
  assert.deepStrictEqual([r.wettelijk, r.bovenwettelijk], [8000, 4000], 'contract met meer uren wint');
});
test('recht naar rato: urenwijziging halverwege, midden in de maand in dienst, uit dienst, uren onbekend', () => {
  const b = { cao: 'hz', dienst: [{ van: '2020-01-01', tot: null }], rooster: [{ van: '2020-01-01', uren: 38 }, { van: '2027-07-01', uren: 19 }] };
  assert.strictEqual(V.rechtBereken(b, 2027).wettelijk, 11400);
  assert.strictEqual(V.rechtBereken(Object.assign({}, b, { rooster: [{ van: '2020-01-01', uren: 38 }], dienst: [{ van: '2027-04-16', tot: null }] }), 2027).wettelijk, Math.round(15200 * 8.5 / 12));
  assert.strictEqual(V.rechtBereken(Object.assign({}, b, { dienst: [{ van: '2020-01-01', tot: '2027-06-30' }] }), 2027).wettelijk, 7600);
  assert.strictEqual(V.rechtBereken(Object.assign({}, b, { rooster: [{ van: '2020-01-01', uren: 0 }] }), 2027), null);
});
test('verdeel: som klopt altijd, feestdag en vrije dag krijgen niets, geruilde dag wel', () => {
  const p = { dienst: [{ van: '2020-01-01', tot: null }], rooster: [{ van: '2020-01-01', uren: 24, w1: [8, 8, 0, 8, 0, 0, 0], w2: [8, 8, 0, 8, 0, 0, 0] }] };
  let v = V.verdeel(p, '2027-03-29', '2027-04-04', -1600);   // tweede paasdag op maandag
  assert.deepStrictEqual(v, [['2027-03-30', -800], ['2027-04-01', -800]]);
  v = V.verdeel(p, '2027-03-01', '2027-03-14', -1001);
  assert.strictEqual(v.reduce((s, x) => s + x[1], 0), -1001);
  assert.deepStrictEqual(V.verdeel(p, '2027-03-03', '2027-03-03', -400), [['2027-03-03', -400]]);
});
test('ronde: begin 0, recht, opname opgenomen of gepland; nog een ronde verandert niets', () => {
  const db = V.open(':memory:');
  const jaren = { 2026: [], 2027: rq(vraag('2027-02-01', '2027-02-05', 38), vraag('2027-06-07', '2027-06-07', 3.8), vraag('2027-02-10', '2027-02-10', 2, { type: 'buildUp', leaveGroupId: 'g4' })), 2028: [] };
  V.ronde(db, wereld({ jaren }));
  let x = rij(db);
  assert.deepStrictEqual([x.begin, x.recht, x.opgenomen, x.gepland, x.over, x.plb, x.overuren], [0, 19000, 3800, 380, 14820, 2500, 200]);
  assert.ok(x.opgebouwd > 3100 && x.opgebouwd < 3300);
  assert.strictEqual(rij(db, 'proef-arts').recht, 15728);
  const n = V.regels(db).length, u = V.ronde(db, wereld({ jaren }));
  assert.deepStrictEqual([V.regels(db).length, u.nmbrs.nieuw, u.recht], [n, 0, 0]);
});
test('Nmbrs in twee pagina\'s: dezelfde persoon twee keer in de lijst', () => {
  const db = V.open(':memory:');
  V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(vraag('2027-02-01', '2027-02-01', 7.6)).concat(rq(vraag('2027-02-02', '2027-02-02', 7.6))), 2028: [] } }));
  assert.strictEqual(rij(db).opgenomen, 1520);
});
test('gewijzigd en terug (A, B, A): tegenregels, saldo klopt, niets overschreven', () => {
  const db = V.open(':memory:'), a = vraag('2027-02-01', '2027-02-01', 7.6), b = Object.assign({}, a, { hours: 3.8 });
  const draai = (r) => V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(r), 2028: [] } }));
  draai(a); assert.strictEqual(rij(db).opgenomen, 760);
  draai(b); assert.strictEqual(rij(db).opgenomen, 380);
  draai(a); assert.strictEqual(rij(db).opgenomen, 760);
  draai(a);
  const l = V.regels(db, 'proef-een').filter((r) => r.wat === 'opname');
  assert.deepStrictEqual(l.map((r) => r.uren), [-760, 760, -380, 380, -760]);
  assert.throws(() => db.exec('update regel set uren = 1'), /verandert nooit/);
  assert.throws(() => db.exec('delete from regel'), /verdwijnt nooit/);
  assert.throws(() => db.exec('delete from status'), /verdwijnt nooit/);
});
test('verdwenen: pas op de tweede dag eraf; een lege lijst of veel tegelijk niet; terug = weer erbij', () => {
  const db = V.open(':memory:'), a = vraag('2027-02-01', '2027-02-01', 7.6), b = vraag('2027-02-02', '2027-02-02', 7.6);
  const draai = (dag, ...l) => V.ronde(db, wereld({ vandaag: dag, nu: dag + 'T06:00:00.000Z', jaren: { 2026: [], 2027: rq(...l), 2028: [] } }));
  draai('2027-03-01', a, b); draai('2027-03-02', a); draai('2027-03-02', a);
  assert.strictEqual(rij(db).opgenomen, 1520, 'zelfde dag: blijft');
  draai('2027-03-03', a); assert.strictEqual(rij(db).opgenomen, 760);
  draai('2027-03-04', a, b); assert.strictEqual(rij(db).opgenomen, 1520, 'terug in Nmbrs');
  const veel = Array.from({ length: 8 }, (_, i) => vraag('2027-02-0' + (i + 1), '2027-02-0' + (i + 1), 1));
  const db2 = V.open(':memory:'), d2 = (dag, ...l) => V.ronde(db2, wereld({ vandaag: dag, nu: dag + 'T06:00:00.000Z', jaren: { 2026: [], 2027: rq(...l), 2028: [] } }));
  d2('2027-03-01', ...veel); d2('2027-03-02'); const u = d2('2027-03-03');
  assert.strictEqual(u.nmbrs.geweigerd, 8); assert.strictEqual(rij(db2).opgenomen, 800);
  assert.ok(V.scherm(db2, 2027, '2027-03-03').punten.some((x) => /ineens niet meer/.test(x.tekst)));
});
test('ingetrokken, afgewezen, gevraagd, onbekende status en opbouw in de vakantiegroep', () => {
  const db = V.open(':memory:'), a = vraag('2027-02-01', '2027-02-01', 7.6);
  const draai = (...l) => V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(...l), 2028: [] } }));
  draai(a, vraag('2027-04-01', '2027-04-01', 7.6, { status: 'requested' }), vraag('2027-04-02', '2027-04-02', 7.6, { status: 'rejected' }),
    vraag('2027-04-05', '2027-04-05', 7.6, { status: 'vreemd' }), vraag('2027-01-01', '2027-01-01', 152, { type: 'buildUp' }));
  let s = V.scherm(db, 2027, '2027-03-01'), x = rij(db);
  assert.deepStrictEqual([x.opgenomen, x.gepland, x.over], [760, 0, 18240]);
  assert.strictEqual(s.verzoeken.length, 1);
  assert.strictEqual(s.punten.filter((p) => p.soort === 'twijfel').length, 2);
  draai(Object.assign({}, a, { status: 'cancelled' }));
  assert.strictEqual(rij(db).opgenomen, 0);
  assert.match(s.verzoeken[0].waarom, /^aangevraagd in Aurore, nog niet goedgekeurd$/);
});
test('alleen Aurore telt: opname of overuren uit een bericht, het artsenrooster of met de hand niet; een correctie wel (wv5067)', () => {
  const db = V.open(':memory:'), nu = '2027-03-01T07:00:00.000Z', jaren = (...l) => ({ 2026: [], 2027: rq(...l), 2028: [] });
  V.ronde(db, wereld({ jaren: jaren(vraag('2027-02-08', '2027-02-08', 7.6), vraag('2027-02-09', '2027-02-09', 2, { type: 'buildUp', leaveGroupId: 'g4' })) }));
  const voor = JSON.stringify(rij(db)), los = (bron, wat, soort, van, uren) => V.erbij(db, { persoon: 'proef-een', van, tot: van, uren, soort, wat, bron, ref: bron + van }, 'goedgekeurd', 'David', nu);
  for (const [i, bron] of ['hand', 'mail', 'whatsapp', 'teams', 'rooster', 'agenda'].entries()) los(bron, 'opname', 'wettelijk', '2027-04-0' + (i + 1), -760);
  los('hand', 'opbouw', 'overuren', '2027-02-10', 300); los('hand', 'opname', 'zwangerschap', '2027-06-01', 0);
  assert.strictEqual(JSON.stringify(rij(db)), voor);
  assert.ok(!V.a4Data(db, '2027-03-01', '2027-03-01').komend.length && !V.a4Data(db, '2027-05-01', '2027-05-01').mutaties.length, 'ook niet op het A4');
  V.handRegel(db, { persoon: 'proef-een', wat: 'correctie', soort: 'wettelijk', van: '2027-03-01', uren: 10 }, '2027-03-01', nu); assert.strictEqual(rij(db).over, JSON.parse(voor).over + 1000);
  // dicht = een status, geen tegenregel: ook een goedgekeurde regel die niet telt
  const r = V.regels(db, 'proef-een').find((x) => x.bron === 'whatsapp'), n = V.regels(db).length;
  V.eraf(db, r, 'hand', 'dubbel', 'proef', 'Socev', nu); assert.deepStrictEqual([V.regels(db).length, V.regels(db, 'proef-een').find((x) => x.id === r.id).status], [n, 'dubbel']);
  // oude tegenregel (van vóór wv5067) op een berichtregel telt net zo min als zijn doel; op een Aurore-regel wel
  const t = V.regels(db, 'proef-een').find((x) => x.bron === 'mail'); V.erbij(db, { persoon: t.persoon, van: t.van, tot: t.tot, uren: 760, soort: t.soort, wat: t.wat, bron: 'hand', tegen: t.id }, 'goedgekeurd', 'Socev', nu);
  assert.strictEqual(rij(db).gepland, 0);
  const a = V.regels(db, 'proef-een').find((x) => x.bron === 'nmbrs' && x.wat === 'opname'); V.eraf(db, a, 'hand', 'ingetrokken', 'proef', 'David', nu); assert.strictEqual(rij(db).opgenomen, 0);
});
test('met de hand: verbeteren en weghalen; staat dezelfde dag in Aurore, dan is de handregel dubbel (ook gesplitst over twee groepen)', () => {
  const db = V.open(':memory:'), nu = '2027-03-01T07:00:00.000Z', van = (id) => V.regels(db, 'proef-een').find((x) => x.id === id);
  V.ronde(db, wereld());
  const r = V.handRegel(db, { persoon: 'proef-een', wat: 'opname', soort: 'wettelijk', van: '2027-03-10', tot: '2027-03-10', uren: '7,6' }, '2027-03-01', nu);
  const r2 = V.handRegel(db, { persoon: 'proef-een', wat: 'opname', soort: 'wettelijk', van: '2027-03-10', uren: 4, vervangt: r.id }, '2027-03-01', nu);
  assert.strictEqual(van(r.id).status, 'vervangen');
  assert.throws(() => V.handRegel(db, { persoon: 'proef-een', wat: 'opname', soort: 'wettelijk', van: '2027-03-10', uren: 4, vervangt: r.id }, '2027-03-01', nu), /al verbeterd/);
  V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(vraag('2027-03-10', '2027-03-10', 3), vraag('2027-03-10', '2027-03-10', 1, { leaveGroupId: 'g2' })), 2028: [] } }));
  assert.strictEqual(rij(db).gepland, 400); assert.deepStrictEqual([van(r2.id).status, /dubbel met Aurore/.test(van(r2.id).status_zin)], ['dubbel', true]);
  for (const fout of [{ wat: 'opname', soort: 'wettelijk', van: '2027-02-30', uren: 1 }, { wat: 'opname', soort: 'ziek', van: '2027-03-01', uren: 1 }, { wat: 'opname', soort: 'wettelijk', van: '2027-03-01', uren: -1 },
    { wat: 'opname', soort: 'wettelijk', van: '2027-03-01' }, { wat: 'recht', soort: 'wettelijk', van: '2027-03-01', uren: 1 }]) assert.throws(() => V.handRegel(db, Object.assign({ persoon: 'proef-een' }, fout), '2027-03-01', nu), V.Fout);
  assert.throws(() => V.handStatus(db, { ids: [r2.id], status: 'ingetrokken' }, nu), /al verbeterd|telt al niet/);
});
test('om de week met week1: exact, ook ver terug en over week 53; het saldo verdeelt over de echte dagen', () => {
  const p = { week1: '2026-12-28', dienst: [{ van: '2026-01-01', tot: null }], rooster: [{ van: '2026-01-01', uren: 22.5, w1: [0, 9, 9, 0, 9, 0, 0], w2: [0, 9, 0, 0, 9, 0, 0] }] };
  assert.deepStrictEqual(['2026-12-30', '2027-01-06', '2027-01-13', '2026-12-23', '2026-10-21', '2026-07-29', '2026-07-22'].map((d) => V.dagUren(p, d)[0]), [9, 0, 9, 0, 9, 9, 0]);
  assert.strictEqual(V.dagUren(Object.assign({}, p, { week1: undefined }), '2027-01-06')[0], 4.5, 'zonder week1 het gemiddelde');
  assert.deepStrictEqual(V.verdeel(p, '2027-01-04', '2027-01-08', -1800).map((x) => x[0]), ['2027-01-05', '2027-01-08']);
  const db = V.open(':memory:'), w = wereld(); Object.assign(w.config.personen[0], { groep: 'poh', functie: 'proef', week1: '2026-12-28', elders: [{ wat: 'les', weekdagen: [3], van: '2027-01-01', tot: null }], onbekend: 'x' }); w.config.buiten_vast = { XX: 'Xandra Proef' };
  V.ronde(db, w); const st = V.metaLees(db, 'stand'), q = st.personen.find((x) => x.sleutel === 'proef-een');
  assert.deepStrictEqual([q.groep, q.functie, q.week1, q.elders.length, q.onbekend, st.instel.buiten_vast.XX], ['poh', 'proef', '2026-12-28', 1, undefined, 'Xandra Proef']);
});
test('een Aurore-regel die met de hand is teruggedraaid, dubbel gezet of beantwoord telt na de ronde weer, precies één keer (wv5067)', () => {
  const nu = '2027-03-01T07:00:00.000Z', a = vraag('2027-02-01', '2027-02-01', 7.6), g = vraag('2027-04-01', '2027-04-01', 7.6, { status: 'requested' }), jaren = { 2026: [], 2027: rq(a, g), 2028: [] };
  const db = V.open(':memory:'), van = (ref) => V.regels(db, 'proef-een').filter((r) => r.ref === ref && !r.tegen).slice(-1)[0], twee = (h, n) => { for (let i = 0; i < 2; i++) { const u = V.ronde(db, wereld({ jaren })), x = rij(db); assert.deepStrictEqual([x.opgenomen, x.gepland, u.nmbrs.gewijzigd], [760, 0, i ? 0 : n], h + ' ronde ' + (i + 1)); } };
  V.ronde(db, wereld({ jaren }));
  V.handStatus(db, { ids: [van(a.leaveRequestsId).id], status: 'ingetrokken' }, nu); assert.strictEqual(rij(db).opgenomen, 0); twee('teruggedraaid met de hand', 1);
  V.handRegel(db, { persoon: 'proef-een', wat: 'opname', soort: 'wettelijk', van: '2027-02-01', uren: 3, vervangt: van(a.leaveRequestsId).id }, '2027-03-01', nu); twee('met de hand verbeterd', 1);
  V.zetStatus(db, van(a.leaveRequestsId).id, 'dubbel', 'Socev', nu, 'proef'); twee('dubbel gezet', 1);
  for (const st of ['goedgekeurd', 'afgewezen', 'ingetrokken']) { V.handStatus(db, { ids: [van(g.leaveRequestsId).id], status: st }, nu); twee('aanvraag met de hand ' + st, 1); assert.strictEqual(van(g.leaveRequestsId).status, 'gevraagd'); }
  V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(Object.assign({}, a, { hours: 5 })), 2028: [] } })); assert.strictEqual(rij(db).opgenomen, 500);
});
test('urenwijziging in Nmbrs: alleen het verschil in het recht, met uitleg', () => {
  const db = V.open(':memory:'); V.ronde(db, wereld());
  V.ronde(db, wereld({ schedules: [{ employeeId: E1, schedules: [rooster('2022-01-01', 38, [7.6, 7.6, 7.6, 7.6, 7.6]), rooster('2027-07-01', 19, [7.6, 7.6, 3.8])] }] }));
  const l = V.regels(db, 'proef-een').filter((r) => r.wat === 'recht' && r.soort === 'wettelijk');
  assert.deepStrictEqual(l.map((r) => r.uren), [15200, -3800]);
  assert.match(l[1].zin, /recht aangepast naar 28,5 u per week/);
});
test('nieuwe medewerker: geen recht tot de cao gekozen is; Nmbrs koppelt iemand uit personen.json op geboortedatum en naam', () => {
  const db = V.open(':memory:'), extra = (id, voor, achter, geb) => ({ employments: { employeeId: id, employments: [{ startDate: '2027-01-01T00:00:00Z', endDate: null }] }, schedules: { employeeId: id, schedules: [rooster('2027-01-01', 27, [9, 0, 9, 9])] },
    personalinfo: { employeeId: id, info: [{ basicInfo: { firstName: voor, lastName: achter }, birthInfo: { birthDate: geb + 'T00:00:00Z' } }] } });
  const w = wereld(), a = extra(E2, 'A.', 'Proefarts', '1980-02-03'), b = extra(E3, 'Nieuw', 'Iemand', '1999-09-09');
  ['employments', 'schedules', 'personalinfo'].forEach((k) => { w[k] = w[k].concat([a[k], b[k]]); });
  V.ronde(db, w);
  const s = V.scherm(db, 2027, '2027-03-01');
  assert.strictEqual(s.personen.length, 3, 'arts niet dubbel');
  assert.strictEqual(rij(db, 'proef-arts').recht, 15728);
  assert.strictEqual(rij(db, 'nieuw-iemand').recht, 0);
  assert.ok(s.punten.some((x) => x.persoon === 'nieuw-iemand' && /cao/.test(x.tekst)));
  V.handCao(db, { persoon: 'nieuw-iemand', cao: 'hz' }, '2027-03-01T07:00:00.000Z');
  assert.strictEqual(rij(db, 'nieuw-iemand').recht, 13500);
  V.ronde(db, w); assert.strictEqual(rij(db, 'nieuw-iemand').recht, 13500);
});
test('jaarwisseling: opname verdeeld, eindsaldo wordt begin, wettelijk vervalt op 1 juli', () => {
  const db = V.open(':memory:');
  V.ronde(db, wereld({ vandaag: '2027-12-01', nu: '2027-12-01T06:00:00.000Z', jaren: { 2026: [], 2027: rq(vraag('2027-12-30', '2028-01-04', 30.4)), 2028: [] } }));
  const a = rij(db, 'proef-een', 2027, '2027-12-31'), b = rij(db, 'proef-een', 2028, '2028-03-01'), c = rij(db, 'proef-een', 2028, '2028-07-01');
  assert.strictEqual(a.opgenomen, 1520); assert.strictEqual(b.opgenomen, 1520);   // do, vr | ma, di
  assert.strictEqual(b.begin, a.over);
  assert.strictEqual(b.over, a.over + b.recht - 1520);
  assert.strictEqual(b.over - c.over, 15200 - 1520 - 1520, 'wettelijke rest uit 2027 telt na 1 juli niet mee');
  assert.ok(V.scherm(db, 2028, '2028-03-01').punten.some((x) => /vervallen op 1 juli/.test(x.tekst)));
});
test('open punten: meer uren dan het rooster, feestdag, buiten dienst; om-de-week niet', () => {
  const db = V.open(':memory:'), w = wereld({ jaren: { 2026: [], 2027: rq(vraag('2027-02-01', '2027-02-05', 45), vraag('2027-04-27', '2027-04-27', 7.6)), 2028: [] } });
  V.ronde(db, w);
  const p = V.scherm(db, 2027, '2027-03-01').punten.map((x) => x.tekst);
  assert.ok(p.some((x) => /45 u, het rooster geeft in die dagen 38 u/.test(x)), p.join('|'));
  assert.ok(p.some((x) => /Koningsdag/.test(x)));
  const db2 = V.open(':memory:');
  V.ronde(db2, wereld({ schedules: [{ employeeId: E1, schedules: [rooster('2022-01-01', 22.5, [0, 9, 9, 0, 9], [0, 9, 0, 0, 9])] }], jaren: { 2026: [], 2027: rq(vraag('2027-02-01', '2027-02-06', 27)), 2028: [] } }));
  assert.ok(!V.scherm(db2, 2027, '2027-03-01').punten.some((x) => x.soort === 'rooster'));
});
test('algemeen punt uit personen.json staat er tot zijn einddatum', () => {
  const db = V.open(':memory:'), w = wereld(); w.config.punten = [{ tekst: 'proefpunt', tot: '2027-03-31' }];
  V.ronde(db, w);
  const n = (d) => V.scherm(db, 2027, d, '2027-03-01').punten.filter((x) => x.tekst === 'proefpunt').length;
  assert.deepStrictEqual([n('2027-03-01'), n('2027-04-01')], [1, 0]);
});
test('Nmbrs kapot: geen medewerkers of geen groepen = niets veranderd', () => {
  const db = V.open(':memory:'); V.ronde(db, wereld()); const n = V.regels(db).length;
  assert.throws(() => V.ronde(db, wereld({ employments: [] })), /geen enkele medewerker/);
  assert.throws(() => V.ronde(db, wereld({ groepen: [] })), /verlofgroepen/);
  assert.strictEqual(V.regels(db).length, n);
});
test('A4: mutaties van de vorige maand, komend verlof, kleiner tot het past, anders een fout', async () => {
  const db = V.open(':memory:');
  V.ronde(db, wereld({ jaren: { 2026: [], 2027: rq(vraag('2027-02-01', '2027-02-05', 38), vraag('2027-01-04', '2027-01-04', 7.6, { changedAt: '2027-02-09T00:00:00Z' }), vraag('2027-06-07', '2027-06-07', 7.6), vraag('2027-06-08', '2027-06-08', 7.6, { status: 'requested' })), 2028: [] } }));
  const g = V.a4Data(db, '2027-03-01', '2027-03-01');
  assert.deepStrictEqual(g.mutaties.map((x) => [x.van, x.uren, x.tekst]), [['2027-01-04', -760, 'nagekomen: opgenomen'], ['2027-02-01', -3800, 'opgenomen']]);
  assert.deepStrictEqual(g.komend.map((x) => x.uren), [760]);
  assert.ok(g.punten.some((x) => x.naam === 'Proef Een' && /^vrij 8-6-2027, 7,6 u \(Aurore .*\): aangevraagd in Aurore, nog niet goedgekeurd$/.test(x.tekst)), JSON.stringify(g.punten));   // wv5034: open verzoeken onderaan
  const h = V.a4Html(g, 0);
  assert.match(h, /Verlofoverzicht per 1 maart 2027/); assert.match(h, /Proef Een/); assert.doesNotMatch(h, /undefined|NaN|Nmbrs/);
  const pdf = (n) => Buffer.from('%PDF /Type /Pages ' + '/Type /Page '.repeat(n));
  let k = 0;
  assert.strictEqual((await V.a4(g, async () => pdf(++k < 3 ? 2 : 1))).niveau, 2);
  await assert.rejects(V.a4(g, async () => pdf(2)), /past niet op één A4/);
  await assert.rejects(V.a4(g, async () => pdf(0)), /niet te lezen/);
  for (let i = 0; i < V.NIVEAUS.length; i++) assert.doesNotMatch(V.a4Html(g, i), /undefined|NaN/);
});

// ── de routes en de ronde (server-delen/verlof.js) met een nagebootste server ──
function deel(map, o) {
  process.env.VERLOF_DIR = map;
  const D = path.join(__dirname, '..', 'server-delen', 'verlof.js');
  delete require.cache[require.resolve(D)];
  const bewaard = [], logs = [];
  const S = Object.assign({ podMap: path.join(__dirname, '..'), require: (p) => (p[0] === '.' ? require(path.join(__dirname, '..', p)) : require(p)), fs, path, crypto: require('crypto'), appStaat: { tellers: {} }, appTeller: () => true,
    logError: () => {}, schrijfLog: (r) => logs.push(r), velden: (x) => JSON.stringify(x), nu: () => 'NU', rolPrimair: () => true,
    appBewaar: (id, dir) => { bewaard.push(fs.readdirSync(dir)); return { bestanden: [1] }; },
    omzetter: { omzet: async (d) => ({ status: 200, j: { inhoud: Buffer.from('%PDF /Type /Page ' + d.tekst.length).toString('base64') } }) },
    appStuur: (res, status, b) => { res.status = status; res.body = b; }, appWeiger: (res, status, fout) => { res.status = status; res.body = { ok: false, fout }; } }, o || {});
  return Object.assign({ bewaard, logs }, require(D)(S));
}
const res = () => ({ _app: {} });
test('ronde + routes + smal: compleet antwoord nodig, lezen, regel, A4 in Bestanden', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-01T12:00:00Z') });   // vaste dag: de toets blijft ook na 2027 groen
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'verlof-toets-'));
  fs.writeFileSync(path.join(map, 'personen.json'), JSON.stringify(Object.assign({ bedrijf: E3 }, config())));
  const j = new Date().getFullYear(), w = wereld(), vragen = [];
  let kapot = null;
  const nmbrsSmal = async (d, wie) => {
    vragen.push(d.eindpunt.split('/').pop() + (d.query.year || '')); assert.ok(wie.mk);
    const k = d.eindpunt.split('/').pop();
    if (k === kapot) return { status: 200, j: { ok: true, data: [], onvolledig: true } };
    return { status: 200, j: { ok: true, data: { leaveGroups: GR, employments: w.employments, schedules: w.schedules, personalinfo: w.personalinfo, leaverequests: d.query.year === '2027' ? rq(vraag('2027-02-01', '2027-02-05', 38)) : [] }[k] } };
  };
  const D = deel(map, { nmbrsSmal });
  let r = await D.verlofSmal({}, { mk: false }); assert.strictEqual(r.status, 409, 'nog geen stand');
  kapot = 'schedules'; assert.strictEqual((await D.verlofRonde('toets')).ok, false);
  kapot = null; r = await D.verlofRonde('toets'); assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(vragen.slice(-3), ['leaverequests' + (j - 1), 'leaverequests' + j, 'leaverequests' + (j + 1)]);
  assert.ok(D.logs.every((x) => !/Proef/.test(x)), 'log zonder namen');
  assert.strictEqual(fs.statSync(path.join(map, 'verlof.sqlite')).mode & 0o777, 0o600);
  let x = res(); await D.appVerlof({}, x, {}, 'GET /app/verlof/2027'); assert.strictEqual(x.body.personen.length, 2);
  x = res(); await D.appVerlof({}, x, {}, 'GET /app/verlof/proef-een/2027'); assert.ok(x.body.regels.length > 3); assert.strictEqual(x.body.rij.recht, 19000);
  x = res(); await D.appVerlof({}, x, {}, 'GET /app/verlof/niemand'); assert.strictEqual(x.status, 404);
  for (const w2 of ['regel', 'status', 'cao']) { x = res(); await D.appVerlof({}, x, {}, 'POST /app/verlof/' + w2, { persoon: 'proef-een', wat: 'opname', soort: 'plb', van: '2027-09-06', uren: 7.6, status: 'goedgekeurd', cao: 'hz' }); assert.strictEqual(x.status, 404, 'schrijven kan niet meer (wv5067)'); }
  x = res(); await D.appVerlof({}, x, {}, 'POST /app/verlof/a4', { dag: '2027-03-01' }); assert.strictEqual(x.status, 200, JSON.stringify(x.body)); assert.deepStrictEqual(D.bewaard, [['Verlofoverzicht Tolgaarde per 1-3-2027.pdf']]);
  r = await D.verlofSmal({ opdracht: 'persoon', naam: 'proef e', jaar: 2027 }, {}); assert.strictEqual(r.j.stand.recht, 190); assert.strictEqual(r.j.per_soort.plb.over, 25); assert.match(r.j.noot, /Aurore geeft geen saldo/); assert.doesNotMatch(JSON.stringify(r.j.regels), /nmbrs/i);
  { const db = V.open(map); V.erbij(db, { persoon: 'proef-een', van: '2027-04-05', tot: '2027-04-06', uren: -1520, soort: 'wettelijk', wat: 'opname', bron: 'whatsapp', ref: 'b1', zin: '5 en 6 april', bron_op: '2027-02-20' }, 'gevraagd', 'Socev', '2027-02-20T07:00:00.000Z'); db.close(); }
  r = await D.verlofSmal({ opdracht: 'open' }, {}); assert.deepStrictEqual([r.j.verzoeken.length, r.j.verzoeken[0].waarom, r.j.genegeerd, r.j.link], [1, 'niet teruggezien in Aurore', 0, 'https://app.socev.dev/?app=verlof']);
  { const db = V.open(map), id = require('../verlof-beeld.js').openLijst(db, { vandaag: '2027-03-01' })[0].id; db.prepare('insert into negeer (nr, id, aan, door, op) values (1, ?, 1, ?, ?)').run(id, 'David', '2027-03-01T10:00:00Z'); db.close(); }
  fs.writeFileSync(path.join(map, 'site.json'), JSON.stringify({ d1: E3, host: 'verlof.proef.nl' }));
  r = await D.verlofSmal({ opdracht: 'open' }, {}); assert.deepStrictEqual([r.j.verzoeken.length, r.j.genegeerd, r.j.link], [0, 1, 'https://verlof.proef.nl']);
  assert.strictEqual((await D.verlofSmal({ opdracht: 'site' }, {})).status, 403); r = await D.verlofSmal({ opdracht: 'site' }, { mk: true }); assert.deepStrictEqual([r.status, r.j.droog.mensen, r.j.genegeerd, r.j.aan], [200, 2, 1, false]); assert.doesNotMatch(JSON.stringify(r.j), /Proef/);
  assert.strictEqual((await D.verlofSmal({ opdracht: 'persoon', naam: 'xx' }, {})).status, 404);
  assert.strictEqual((await D.verlofSmal({ opdracht: 'persoon', naam: 'proef' }, {})).status, 409);
  assert.strictEqual((await D.verlofSmal({ opdracht: 'ronde' }, {})).status, 403);
  assert.strictEqual((await D.verlofSmal({ opdracht: 'regel' }, { mk: true })).status, 400, 'smal schrijft niet');
  assert.strictEqual((await deel(map, { rolPrimair: () => false }).verlofRonde('x')).ok, false);
  fs.rmSync(map, { recursive: true, force: true });
});
test('aansluiting in server.js en de poort', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(s, /^const SMAL_GRENS = \{[^\n]*\bverlof: 60[ ,}]/m);
  assert.match(s, /route === 'POST \/app\/verlof\/a4'\) return typeof appVerlof/); assert.match(s, /verlof: typeof verlofInfo === 'function'/);
  assert.match(s, /get verlofSmal\(\) \{ return verlofSmal; \}/); assert.match(s, /get verlofRonde\(\) \{ return verlofRonde; \}/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'nmbrs.js'), 'utf8'), /S\.verlofRonde\('nmbrs-ronde'\)/);
});
