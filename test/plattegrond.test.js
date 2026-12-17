'use strict';
// wv4886: OVIS Plattegrond — kern (samenvoegen, bewaren, versies, terugzetten, roosterkoppeling). Alleen VERZONNEN gegevens.
// Draaien: node --test test/plattegrond.test.js   (PLATTEGROND_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const PG = require(process.env.PLATTEGROND_JS || path.join(__dirname, '..', 'plattegrond.js'));

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-toets-')); }
function zaad() {
  return { schema: 1, rev: 1, bijgewerkt: '2026-01-01T00:00:00Z', locatie: { id: 'proef', naam: 'Proefpraktijk', praktijk: 'tolgaarde' },
    viewBox: [0, 0, 100, 80], omtrek: 'M 0 0 H 100 V 80 H 0 Z', muren: [{ t: 'line', x1: 0, y1: 0, x2: 10, y2: 10, stroke: '#000' }],
    soorten: [{ id: 'sk', naam: 'Spreekkamer', kleur: '#ffee99' }, { id: 'ov', naam: 'Overig', kleur: '#eeeeee' }],
    kamers: [
      { id: 'k1', naam: 'Kamer Een', sub: 'SK-1', opp: '10 m²', soort: 'sk', kleur: '', vorm: { rect: [0, 0, 50, 40] }, label: { x: 25, y: 20, verberg: false }, mensen: '', initialen: ['AB'], notitie: '' },
      { id: 'k2', naam: 'Gang', sub: '', opp: '', soort: 'ov', kleur: '', vorm: { d: 'M 50 0 H 100 V 40 H 50 Z' }, label: { x: 75, y: 20, verberg: true }, mensen: '', initialen: [], notitie: '' },
    ],
    pcs: [{ id: 'pc-1', code: 'P-01', werkplek: 'Kamer Een', kamer: 'k1', systeem: 'proef', status: 'Blijft', notitie: '', opKaart: true, x: 10, y: 10 }] };
}
function met(map) { fs.writeFileSync(path.join(map, 'proef.json'), JSON.stringify(zaad())); return map; }

test('locaties en lees', () => {
  const m = met(tmp());
  fs.writeFileSync(path.join(m, 'Fout Naam.json'), '{}');
  assert.deepStrictEqual(PG.locaties(m), [{ id: 'proef', naam: 'Proefpraktijk' }]);
  assert.strictEqual(PG.lees(m, '../proef'), null);
  assert.strictEqual(PG.lees(m, 'bestaatniet'), null);
  assert.deepStrictEqual(PG.locaties(path.join(m, 'nergens')), []);
});

test('samenvoeg: alleen gegevens, vorm en muren blijven', () => {
  const oud = zaad();
  const n = { kamers: [{ id: 'k1', naam: ' Nieuwe\nnaam ', sub: 'SK-9', opp: '12', soort: 'bestaat-niet', kleur: 'red', mensen: 'Proefpersoon', initialen: ['XY', 'XY', '<b>', 'Q.R.'], notitie: 'regel 1\nregel 2', label: { x: 999, y: -5 }, vorm: { rect: [0, 0, 1, 1] } },
    { id: 'nieuw', naam: 'Erbij', vorm: { d: 'M 0 0' } }], pcs: oud.pcs };
  const r = PG.samenvoeg(oud, n);
  assert.ok(r.ok);
  const k1 = r.doc.kamers.find((k) => k.id === 'k1');
  assert.strictEqual(k1.naam, 'Nieuwe naam');
  assert.strictEqual(k1.soort, '');
  assert.strictEqual(k1.kleur, '');
  assert.deepStrictEqual(k1.initialen, ['XY', 'Q.R.']);
  assert.strictEqual(k1.notitie, 'regel 1\nregel 2');
  assert.deepStrictEqual(k1.vorm, { rect: [0, 0, 50, 40] });
  assert.deepStrictEqual(k1.label, { x: 100, y: 0, verberg: false });
  assert.strictEqual(r.doc.kamers.length, 2);
  assert.ok(!r.doc.kamers.some((k) => k.id === 'nieuw'));
  assert.deepStrictEqual(r.doc.muren, oud.muren);
  assert.strictEqual(r.wat, '1 kamer');
  // kamer die niet meegestuurd is blijft gelijk
  assert.deepStrictEqual(r.doc.kamers.find((k) => k.id === 'k2'), oud.kamers[1]);
});

test("samenvoeg: pc's toetsen", () => {
  const oud = zaad();
  let r = PG.samenvoeg(oud, { pcs: [{ id: 'pc-1', code: 'P-01', kamer: 'k1', x: 10, y: 10, opKaart: true }, { id: 'pc-1' }] });
  assert.strictEqual(r.ok, false);
  r = PG.samenvoeg(oud, { pcs: [{ id: 'PC 2' }] });
  assert.strictEqual(r.ok, false);
  r = PG.samenvoeg(oud, { pcs: [{ id: 'pc-2', code: 'P-02', kamer: 'kwijt', x: 'abc', y: 500, opKaart: 'ja' }] });
  assert.ok(r.ok);
  assert.deepStrictEqual(r.doc.pcs[0], { id: 'pc-2', code: 'P-02', werkplek: '', kamer: '', systeem: '', status: '', notitie: '', opKaart: false, x: 50, y: 80 });
  assert.strictEqual(r.wat, "2 pc's");
  r = PG.samenvoeg(oud, { pcs: Array.from({ length: 401 }, (_, i) => ({ id: 'p' + i })) });
  assert.strictEqual(r.ok, false);
});

test('samenvoeg: kamertypes', () => {
  const oud = zaad();
  let r = PG.samenvoeg(oud, { soorten: [{ id: 'sk', naam: 'Spreekkamer', kleur: 'geel' }] });
  assert.strictEqual(r.ok, false);
  r = PG.samenvoeg(oud, { soorten: [{ id: 'sk', naam: 'Spreekkamer', kleur: '#ffee99' }, { id: 'bk', naam: 'Behandel', kleur: '#88ccff' }] });
  assert.ok(r.ok);
  // 'ov' is weg: de gang verliest zijn soort
  assert.strictEqual(r.doc.kamers.find((k) => k.id === 'k2').soort, '');
  assert.match(r.wat, /kamertypes/);
});

test('ongewijzigd geeft lege wat', () => {
  const oud = zaad();
  const r = PG.samenvoeg(oud, { kamers: oud.kamers, pcs: oud.pcs, soorten: oud.soorten });
  assert.ok(r.ok);
  assert.strictEqual(r.wat, '');
});

test('bewaar, 409, versies en terug', () => {
  const m = met(tmp());
  const oud = PG.lees(m, 'proef');
  const s = PG.samenvoeg(oud, { kamers: [Object.assign({}, oud.kamers[0], { naam: 'Twee' })] });
  let r = PG.bewaar(m, 'proef', s.doc, 1, '2026-01-02T00:00:00Z', s.wat);
  assert.ok(r.ok);
  assert.strictEqual(r.doc.rev, 2);
  assert.strictEqual(PG.lees(m, 'proef').kamers[0].naam, 'Twee');
  r = PG.bewaar(m, 'proef', s.doc, 1, '2026-01-02T00:00:00Z', s.wat);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.doc.rev, 2);
  const v = PG.versies(m, 'proef');
  assert.deepStrictEqual(v.map((x) => x.rev), [2, 1]);
  assert.ok(v[0].huidig);
  r = PG.terug(m, 'proef', 1, 2, '2026-01-03T00:00:00Z');
  assert.ok(r.ok);
  assert.strictEqual(r.doc.rev, 3);
  assert.strictEqual(r.doc.kamers[0].naam, 'Kamer Een');
  assert.strictEqual(r.doc.wat, 'terug naar versie 1');
  assert.deepStrictEqual(PG.versies(m, 'proef').map((x) => x.rev), [3, 2, 1]);
  assert.strictEqual(PG.terug(m, 'proef', '../x', 3, 'x').status, 404);
  assert.strictEqual(PG.terug(m, 'proef', 99, 3, 'x').status, 404);
  assert.strictEqual(PG.bewaar(m, 'anders', s.doc, 1, 'x').status, 404);
});

test('geschiedenis wordt gesnoeid', () => {
  const m = met(tmp());
  for (let i = 1; i <= PG.MAX_VERSIES + 5; i++) {
    const oud = PG.lees(m, 'proef');
    const s = PG.samenvoeg(oud, { kamers: [Object.assign({}, oud.kamers[0], { notitie: 'n' + i })] });
    assert.ok(PG.bewaar(m, 'proef', s.doc, oud.rev, 't', s.wat).ok);
  }
  const v = PG.versies(m, 'proef');
  assert.strictEqual(v.length, PG.MAX_VERSIES + 1);
});

test('roosterInit en roosterKoppel', () => {
  assert.strictEqual(PG.roosterInit('MU 9-17 uur'), 'MU');
  assert.strictEqual(PG.roosterInit('SvH'), 'SvH');
  assert.strictEqual(PG.roosterInit('Hanneke ter Riet'), null);
  assert.strictEqual(PG.roosterInit(''), null);
  const r = PG.roosterKoppel(zaad(), [{ datum: '2026-01-05', artsen: ['ab', 'CD 8-12', 'Voornaam Achternaam'] }]);
  assert.deepStrictEqual(r, [{ datum: '2026-01-05', artsen: [
    { titel: 'ab', init: 'ab', kamers: ['k1'] }, { titel: 'CD 8-12', init: 'CD', kamers: [] }, { titel: 'Voornaam Achternaam', init: null, kamers: [] }] }]);
});

// De routes (server-delen/plattegrond.js) met een nagebootste server: sessie en poort zitten in handleApp, hier alleen de afhandeling.
function deel(map, rpc) {
  process.env.PLATTEGROND_DIR = map;
  delete require.cache[require.resolve('../server-delen/plattegrond.js')];
  const tellers = {};
  const S = { podMap: path.join(__dirname, '..'), require: (p) => require(path.join(__dirname, '..', p)),
    appSbRpc: rpc, appStaat: { tellers }, appTeller: () => true, logError: () => {},
    appStuur: (res, status, obj) => { res.status = status; res.body = obj; return obj; },
    appWeiger: (res, status, fout) => { res.status = status; res.body = { ok: false, fout }; return res.body; } };
  return require('../server-delen/plattegrond.js')(S).appPlattegrond;
}
const nepRes = () => ({ _app: {} });
test('routes: lezen met rooster, bewaren, 409, versies, terug', async () => {
  const m = met(tmp());
  let rpcAantal = 0;
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const ap = deel(m, async (fn, body) => { rpcAantal++; assert.strictEqual(fn, 'sb_rooster_nakijk'); assert.strictEqual(body.p_van, vandaag);
    return { dagen: [{ datum: vandaag, praktijk: 'tolgaarde', artsen: ['AB', 'ZZ 8-12'] }, { datum: vandaag, praktijk: 'groenhouten', artsen: ['AB'] }],
      feeds: [{ naam: 'rooster-tg-artsen', laatste_gelukt: '2026-01-01T05:00:00Z' }] }; });
  let res = nepRes();
  await ap({}, res, {}, 'GET /app/plattegrond', undefined);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.doc.locatie.id, 'proef');
  assert.strictEqual(res.body.rooster.dagen.length, 7);
  assert.deepStrictEqual(res.body.rooster.dagen[0].artsen.map((a) => a.kamers), [['k1'], []]);
  assert.strictEqual(res.body.rooster.feed, '2026-01-01T05:00:00Z');
  res = nepRes();
  await ap({}, res, {}, 'GET /app/plattegrond/proef', undefined);
  assert.strictEqual(rpcAantal, 1, 'rooster uit de cache');
  res = nepRes();
  await ap({}, res, {}, 'GET /app/plattegrond/anders', undefined);
  assert.strictEqual(res.status, 404);
  const doc = PG.lees(m, 'proef');
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: 'proef', rev: 1, kamers: [Object.assign({}, doc.kamers[0], { mensen: 'Proef' })] });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.doc.rev, 2);
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: 'proef', rev: 1, kamers: [Object.assign({}, doc.kamers[0], { mensen: 'Ander' })] });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.doc.rev, 2);
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: 'proef', rev: 2, kamers: [Object.assign({}, doc.kamers[0], { mensen: 'Proef' })] });
  assert.strictEqual(res.body.ongewijzigd, true);
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: 'proef', rev: 2, soorten: [{ id: 'x', naam: 'x', kleur: 'rood' }] });
  assert.strictEqual(res.status, 400);
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/versies', { locatie: 'proef' });
  assert.deepStrictEqual(res.body.versies.map((v) => v.rev), [2, 1]);
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/terug', { locatie: 'proef', naar: 1, rev: 2 });
  assert.strictEqual(res.body.doc.rev, 3);
  assert.strictEqual(res.body.doc.kamers[0].mensen, '');
  res = nepRes();
  await ap({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: '../x', rev: 1 });
  assert.strictEqual(res.status, 400);
});
test('routes: rooster kapot geeft toch de plattegrond', async () => {
  const m = met(tmp());
  const ap = deel(m, async () => { throw new Error('databank weg'); });
  const res = nepRes();
  await ap({}, res, {}, 'GET /app/plattegrond', undefined);
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.doc);
  assert.match(res.body.rooster.fout, /niet te lezen/);
});
