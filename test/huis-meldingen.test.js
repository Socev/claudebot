'use strict';
// wv5457: server-delen/huis-meldingen.js. Verzonnen namen, geen netwerk. node --test test/huis-meldingen.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const BRON = fs.readFileSync(path.join(__dirname, '../server-delen/huis-meldingen.js'), 'utf8');
const H = new Function(BRON.slice(BRON.indexOf('const MELD_ONTLEDER'), BRON.indexOf('  const meldStand')) + '\nreturn { ontleed: meldOntleed, zelfdeVoorval: meldZelfde };')();
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-')), fouten = [];
test.after(() => fs.rmSync(W, { recursive: true, force: true }));
const res = () => ({ _tel: {} }), uit = [];
const D = require('../server-delen/huis-meldingen.js')({ HOMEY_DIR: W, fs, path, require, podMap: path.join(__dirname, '..'), logError: (w, e) => fouten.push([w, e]), telStuur: (r, s, o) => uit.push([s, o]), telWeiger: (r, s, z, i) => uit.push([s, i]) });
const stuur = o => { const r = res(); D.huisMeldingenRoute(r, { id: 'x' }, typeof o === 'string' ? o : JSON.stringify(o)); return uit.pop().concat(r._tel.reden); };
const id = n => String(n).padStart(32, '0'), T = Date.parse('2027-01-02T18:00:00Z');
const m = (n, s, titel, tekst, rest) => ({ id: id(n), t: T + s * 1000, titel: titel || '', tekst: tekst || '', rest: rest || '' });
const alles = q => { const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(path.join(W, 'huis-tijden.sqlite'), { readOnly: true }); const r = db.prepare(q).all().map(x => ({ ...x })); db.close(); return r; };

test('ontleden', () => {
  const o = (a, b, c) => { const r = H.ontleed(a, b, c); return [r.wie, r.wat, r.voertuig]; };
  assert.deepEqual(o('Voordeur', 'Sanne arriveert in een grijze suv'), ['Sanne', 'aankomst', 'grijze suv']);
  assert.deepEqual(o('Sanne komt aan', 'Oprit • Thuis'), ['Sanne', 'aankomst', null]);
  assert.deepEqual(o('', 'Sanne en Joost vertrekken op een fiets'), ['Sanne en Joost', 'vertrek', 'fiets']);
  assert.deepEqual(o('', 'Jan van den Berg staat voor de deur'), ['Jan van den Berg', 'voor_de_deur', null]);
  assert.deepEqual(o('Voordeurbel', 'Persoon gezien'), ['onbekend', 'persoon', null]);
  assert.deepEqual(o('', 'Een man belt aan'), ['onbekend', 'aangebeld', null]);
  assert.deepEqual(o('', 'Bekend gezicht: Sanne'), ['Sanne', 'persoon', null]);
  assert.deepEqual(o('', 'Een bezorger arriveert met een pakket in een witte bestelbus'), [null, 'pakket', 'witte bestelbus']);
  assert.deepEqual(o('', 'Sanne vertrekt met een pakket'), ['Sanne', 'vertrek', null]);
  assert.deepEqual(o('', 'Someone is at the front door'), ['onbekend', 'voor_de_deur', null]);
  assert.deepEqual(o('', 'Sanne gezien'), ['Sanne', 'persoon', null]);
  assert.deepEqual(o('Camera offline', 'De verbinding met Floodlight is verbroken'), [null, null, null]);
  assert.deepEqual(o('', 'Sanne heeft een routine gewijzigd'), [null, null, null]);
  assert.equal(H.ontleed('', '', '').herkend, 0);
});
test('een dier is geen persoon', () => { const r = H.ontleed('', 'Hond gezien in de tuin'); assert.equal(r.wat, 'dier'); assert.equal(r.wie, null); });
test('bewaren: ruw volledig, nooit dubbel, voorvallen', () => {
  const lang = 'Sanne arriveert. "Regel: één"\n🚗 '.repeat(200), a = [m(1, 0, 'Voordeur', 'Persoon gezien'), m(2, 25, 'Voordeur', 'Sanne arriveert in een grijze suv'), m(3, 30, 'Voordeur', 'Joost arriveert'), m(4, 600, 'Voordeur', 'Persoon gezien'), m(5, 610, '', 'iets raars'), m(6, 615, '', 'iets heel anders'), m(7, 9000, 'X', lang)];
  assert.deepEqual(stuur({ aan: true, leest: true, proef: T, v: 40, meldingen: a }).slice(0, 2), [200, { ok: true, nieuw: 7 }]);
  assert.deepEqual(stuur({ aan: true, leest: true, proef: T, v: 40, meldingen: a })[1].nieuw, 0);
  assert.equal(alles("select tekst from melding where id like '%7'")[0].tekst, lang);
  const v = Object.fromEntries(alles('select id, voorval from melding').map(r => [Number(r.id), Number(r.voorval)]));
  assert.deepEqual([v[2], v[3], v[4], v[5], v[6]], [1, 1, 4, 5, 6]);   // 3 (Joost) hoort bij de algemene melding van hetzelfde moment; de losse rij houdt zijn naam
  const g = alles('select wie, wat, voertuig, ontvangen from melding_voorval where voorval like ' + "'%0001'")[0];
  assert.equal(g.wat, 'aankomst'); assert.equal(g.voertuig, 'grijze suv');
  const i = D.huisMeldingenInfo(); assert.equal(i.aan, true); assert.equal(i.n, 7); assert.equal(i.niet_herkend, 2); assert.ok(!/Sanne|raars/.test(JSON.stringify(i)));
});
test('twee namen vlak na elkaar blijven twee voorvallen', () => {
  const a = { t: T, titel: 'Thuis', tekst: 'Sanne arriveert', rest: '', wie: 'Sanne', wat: 'aankomst' };
  assert.equal(H.zelfdeVoorval(a, { ...a, t: T + 5000, tekst: 'Joost arriveert', wie: 'Joost' }), false);
  assert.equal(H.zelfdeVoorval(a, { ...a, t: T + 5000, tekst: 'Sanne vertrekt', wat: 'vertrek' }), false);
  assert.equal(H.zelfdeVoorval({ ...a, titel: '' }, { ...a, titel: '', tekst: 'anders', wie: 'onbekend', t: T + 5000 }), false);
  assert.equal(H.zelfdeVoorval(a, { ...a, t: T + 121000 }), false);
});
test('weigeren zonder iets weg te gooien', () => {
  for (const x of ['geen json', '{}', { aan: true, meldingen: Array(41).fill(m(9, 0, 'a')) }, { aan: true, meldingen: [{ id: 'kort', t: T }] }]) assert.equal(stuur(x)[0], 400);
  assert.equal(alles('select count(*) as n from melding')[0].n, 7);
});
test('databank bezet: 503, niets half opgeslagen', () => {
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(path.join(W, 'huis-tijden.sqlite')); db.exec('begin immediate');
  assert.equal(stuur({ aan: true, meldingen: [m(20, 0, 'a', 'b')] })[0], 503); db.exec('rollback'); db.close();
  assert.equal(stuur({ aan: false, meldingen: [m(20, 0, 'a', 'b')] })[1].nieuw, 1); assert.equal(D.huisMeldingenInfo().aan, false);
  assert.ok(!JSON.stringify(fouten).includes('iets'));
});
