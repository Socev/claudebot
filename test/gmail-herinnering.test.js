'use strict';
// test/gmail-herinnering.test.js — wv5184: is de factuur uit een herinnering betaald? Alles verzonnen.
const test = require('node:test'), assert = require('node:assert'), H = require('../gmail-herinnering.js'), R = require('../gmail-ronde.js');
const tx = function (boekdatum, c, naam, om, o) { return Object.assign({ boekdatum, bedrag_centen: c, tegenpartij_naam: naam, tegenpartij_iban: null, omschrijving: om, kenmerk: null }, o); };
const D = function (o) { return Object.assign({ nummers: [{ n: '7403303', t: '7403303' }], bedragen: [31245], namen: ['groothandel'], tijd: '2026-12-24T09:00:00Z' }, o); };
const st = function (d, t, f) { const u = H.zoek(d, t, f || [], R.woorden); return u && u.stand; };
const z = function (d, t, f, prive) { return H.zin(H.zoek(d, t, f || [], R.woorden), { dagKort: function (x) { return x.slice(8, 10) + '-' + x.slice(5, 7); }, euro: function (c) { return 'E' + c; }, bank: '2026-12-27T06:00:00Z', prive: prive || null }); };
test('wat is een betalingsherinnering', function () {
  for (const [o, t] of [['Herinnering factuur 7403303', ''], ['Betalingsherinnering', ''], ['Herinnering', 'bijgaande factuur is nog niet voldaan'], ['Tweede aanmaning', ''], ['Payment reminder', ''], ['Fwd: iets', 'Dit is een vriendelijke herinnering: factuur 99887 staat nog open']]) assert.strictEqual(H.isHerinnering(o, t), true, o + '|' + t);
  for (const [o, t] of [['Herinnering: inleverdatum', 'breng het boek terug'], ['Factuur 7403303', 'Wij verzoeken u te betalen'], ['Herinnering jaarlijks onderhoud', 'plan een afspraak'], ['Reminder: overleg', 'tot morgen']]) assert.strictEqual(H.isHerinnering(o, t), false, o + '|' + t);
});
test('nummers alleen direct na factuur of nota, nooit een klantnummer of datum', function () {
  assert.deepStrictEqual(H.nummersIn('facturen 123456, 123457 en 99-1234, klantnummer 13296555; factuur 20261224', R.bewijsNummer).map(function (x) { return x.t; }), ['123456', '123457', '99-1234']);
});
test('betaald: ook van vóór de herinnering, met nummer én bedrag of naam', function () {
  assert.strictEqual(z(D(), [tx('2026-12-19', -31245, 'Groothandel Medisch', 'factuur 7403303')]), 'Betaald op 19-12: E31245, aan Groothandel Medisch');
  assert.strictEqual(st(D({ namen: [] }), [tx('2026-10-01', -31245, 'Iemand via Mollie', '7403303Kenmerk: x')]), 'betaald');
});
test('nooit "niet gevonden" als er wel iets ligt: dan onzeker', function () {
  assert.strictEqual(st(D({ namen: [], bedragen: [] }), [tx('2026-12-19', -31245, 'Groothandel Medisch', '7403303')]), 'onzeker', 'nummer zonder steun');
  assert.strictEqual(st(D(), [tx('2026-12-10', -31245, 'Groothandel Medisch', 'dank')]), 'onzeker', 'bedrag en naam zonder nummer');
  assert.strictEqual(st(D({ nummers: [] }), [tx('2026-12-10', -31245, 'Groothandel Medisch', 'maand')]), 'onzeker', 'zonder nummer nooit betaald');
  assert.strictEqual(st(D(), [tx('2026-12-10', -31245, 'Groothandel', '7403303'), tx('2026-12-11', -31245, 'Groothandel', '7403303')]), 'onzeker');
});
test('Codex MOET: te weinig betaald is niet betaald, en een langer nummer is een ander nummer', function () {
  assert.strictEqual(z(D(), [tx('2026-12-19', -1000, 'Groothandel', '7403303')]), 'Op 19-12 ging E1000 weg met dit nummer; dat is niet het factuurbedrag');
  assert.strictEqual(z(D({ bedragen: [] }), [tx('2026-12-19', -1000, 'Groothandel', '7403303')]), 'Betaling gezien op 19-12: E1000, aan Groothandel');
  assert.strictEqual(st(D({ bedragen: [] }), [tx('2026-12-19', -1000, 'Groothandel', '7403303')], [{ nummer: '7403303', incl: 31245, leverancier_naam: 'Groothandel Medisch', betaalspoor: 'te_betalen' }]), 'onzeker', 'het bedrag uit Facturen telt');
  assert.strictEqual(st(D(), [tx('2026-12-10', -10000, 'Groothandel', '7403303'), tx('2026-12-19', -21245, 'Groothandel', '7403303')]), 'betaald', 'in twee delen');
  for (const n of ['74033030', '17403303', 'x74033031retour']) assert.notStrictEqual(st(D(), [tx('2026-12-19', -31245, 'Groothandel', n)]), 'betaald', n);
});
test('niet gevonden zegt waar en tot wanneer er gezocht is', function () {
  assert.strictEqual(z(D(), []), 'Geen betaling gevonden (bank t/m 27-12)'); assert.strictEqual(z(D(), [], [], 'ook'), 'Geen betaling gevonden (bank t/m 27-12)'); assert.strictEqual(z(D(), [], [], 'niet'), 'Zakelijk geen betaling gevonden, privé nu niet na te gaan');
  assert.strictEqual(st(D({ nummers: [], bedragen: [] }), []), null, 'niets om op te zoeken'); assert.strictEqual(st(D({ nummers: [], namen: [] }), []), null);
});
test('teruggeboekt, klaargezet, incasso, en meer facturen in één herinnering', function () {
  assert.strictEqual(st(D(), [tx('2026-12-10', -31245, 'Groothandel', '7403303'), tx('2026-12-14', 31245, 'GROOTHANDEL', 'storno')]), 'teruggeboekt');
  const f = function (s, o) { return [Object.assign({ nummer: '740-3303', incl: 31245, leverancier_naam: 'Groothandel Medisch', betaalspoor: s, betaald_gezien_op: null, ingevoerd_op: '2026-12-20T10:00:00Z' }, o)]; };
  assert.strictEqual(z(D(), [], f('ingevoerd')), 'Betaling klaargezet op 20-12, nog niet op de bank gezien'); assert.strictEqual(st(D(), [], f('incasso_verwacht')), 'incasso'); assert.strictEqual(st(D(), [], f('te_betalen')), 'niet');
  assert.strictEqual(z(D(), [], f('betaald_gezien', { betaald_gezien_op: '2026-12-19' })), 'Betaald op 19-12: E31245, aan Groothandel Medisch');
  const twee = D({ nummers: [{ n: '7403303', t: '7403303' }, { n: '7403399', t: '7403399' }] }), a = tx('2026-12-19', -31245, 'Groothandel', '7403303'); twee.bedragen = [31245, 500];
  assert.strictEqual(z(twee, [a]), '1 van 2 facturen betaald; 7403399 niet gevonden'); assert.strictEqual(z(twee, [a, tx('2026-12-20', -500, 'Groothandel', '7403399')]), 'Alle 2 facturen zijn betaald, de laatste op 20-12');
});
test('privé: eerst de eigen rekeningen, dan pas een zin; in de facturenlijst dezelfde uitkomst als in de mail', async function () {
  const fs = require('fs'), os = require('os'), path = require('path'), { DatabaseSync } = require('node:sqlite'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'her-')), f = new DatabaseSync(':memory:');
  f.exec("CREATE TABLE bank_transactie (boekdatum TEXT, bedrag_centen INTEGER, tegenpartij_naam TEXT, tegenpartij_iban TEXT, omschrijving TEXT, kenmerk TEXT, verwijderd_op TEXT); CREATE TABLE factuur (nummer TEXT, incl INTEGER, leverancier_naam TEXT, betaalspoor TEXT, betaald_gezien_op TEXT, ingevoerd_op TEXT, status TEXT, bericht TEXT); CREATE TABLE bericht (id TEXT, bron TEXT, message_id TEXT); CREATE TABLE bron (id TEXT, naam TEXT); CREATE TABLE rekening (controle INTEGER, bank_formaat TEXT, laatste_invoer_op TEXT); INSERT INTO rekening VALUES (1, 'bankluis', '2026-12-27T06:00:00Z')");
  const b = { gmail_id: '18c7a2b3c4d50001', draad: '18c7a2b3c4d50001', onderwerp: 'Betalingsherinnering factuur 2026-0417', afzender: 'info@dakdekker.example', naam: 'Dakdekker Voorbeeld', ontvangen: '2026-12-22T09:00:00.000Z', bijlagen: [], uit: false, concept: false, labels: [] }, gevraagd = [];
  let posten = [{ nr: 1, datum: '2026-12-18', bedrag: -845, tegenpartij: 'Dakdekker Voorbeeld', omschrijving: 'factuur 2026-0417' }];
  let klok = Date.parse('2026-12-27T08:00:00Z'); const maak = function () { return R.maak({ dir, nu: function () { return klok; }, io: { draadLog: function () { return [b]; }, log: function () { return []; }, facturen: function () { return f; }, fout: function () {}, eigenBank: async function (t) { gevraagd.push(t); return posten; }, mail: async function () { return { id: b.gmail_id, tekst: 'Factuur 2026-0417 van € 845,00 staat nog open.' }; } } }); };
  let m = maak(); await m._leesFeit('prive', b); let u = m.feiten('prive', b.draad); assert.deepStrictEqual([u.bezig, u.herinnering], [true, null], 'eerst kijken');
  await new Promise(function (k) { setTimeout(k, 10); }); u = m.feiten('prive', b.draad); assert.deepStrictEqual([u.bezig, u.herinnering.tekst], [false, 'Betaald op 18 december: € 845,00, aan Dakdekker Voorbeeld']); assert.deepStrictEqual(gevraagd, ['2026-0417', 'dakdekker']);
  posten = null; klok += 11 * 60000; m.feiten('prive', b.draad); await new Promise(function (k) { setTimeout(k, 10); }); assert.strictEqual(m.feiten('prive', b.draad).herinnering.tekst, 'Zakelijk geen betaling gevonden, privé nu niet na te gaan', 'verversen mislukt: geen oud Betaald');
  m = maak(); m.feiten('prive', b.draad); await new Promise(function (k) { setTimeout(k, 10); }); assert.strictEqual(m.feiten('prive', b.draad).herinnering.tekst, 'Zakelijk geen betaling gevonden, privé nu niet na te gaan');
  fs.rmSync(dir, { recursive: true, force: true });
});
