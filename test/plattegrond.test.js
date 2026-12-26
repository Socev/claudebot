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
const DEEL = process.env.PLATTEGROND_DEEL || path.join(__dirname, '..', 'server-delen', 'plattegrond.js');   // wv4887: kruisproef op een andere versie
function deel(map, rpc, alles) {
  process.env.PLATTEGROND_DIR = map; process.env.VERLOF_DIR = map;   // wv5200: personen.json staat in de proefmap of nergens, nooit de echte
  delete require.cache[require.resolve(DEEL)];
  const tellers = {};
  const S = { fs, path, podMap: path.join(__dirname, '..'), require: (p) => require(path.join(__dirname, '..', p)),
    appSbRpc: rpc, appStaat: { tellers }, appTeller: () => true, logError: () => {},
    appStuur: (res, status, obj) => { res.status = status; res.body = obj; return obj; },
    appWeiger: (res, status, fout) => { res.status = status; res.body = { ok: false, fout }; return res.body; } };
  const uit = require(DEEL)(S);
  return alles ? uit : uit.appPlattegrond;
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
test('wv5200: naam bij de code uit personen.json; onbekende code, kapotte lijst of Groenhouten = alleen de code', async () => {
  const m = met(tmp()), vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const rpc = async () => ({ dagen: [{ datum: vandaag, praktijk: 'tolgaarde', artsen: ['AB', 'ZZ 8-12', 'QQ'] }, { datum: vandaag, praktijk: 'groenhouten', artsen: ['AB'] }], feeds: [] });
  const lees = async (ap) => { const res = nepRes(); await ap({}, res, {}, 'GET /app/plattegrond/proef', undefined); return res.body.rooster.dagen[0].artsen.map((a) => a.naam); };
  fs.writeFileSync(path.join(m, 'personen.json'), JSON.stringify({ personen: [{ sleutel: 'ab', naam: 'Abeltje Proef' }], initialen: { ab: 'AB', weg: 'QQ' }, buiten_vast: { ZZ: 'Zus Verzonnen' } }));
  assert.deepStrictEqual(await lees(deel(m, rpc)), ['Abeltje', 'Zus', undefined]);
  const g = zaad(); g.locatie.praktijk = 'groenhouten'; fs.writeFileSync(path.join(m, 'proef.json'), JSON.stringify(g));
  assert.deepStrictEqual(await lees(deel(m, rpc)), [undefined]);
  fs.writeFileSync(path.join(m, 'proef.json'), JSON.stringify(zaad())); fs.writeFileSync(path.join(m, 'personen.json'), '{kapot');
  assert.deepStrictEqual(await lees(deel(m, rpc)), [undefined, undefined, undefined]);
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

// ── wv4887: Socev leest mee (POST /smal/plattegrond). Alleen VERZONNEN gegevens. ──
test('kamerVind en pcVind: genormaliseerd exact, anders een stuk tekst', () => {
  const doc = zaad();
  assert.deepStrictEqual(PG.kamerVind(doc, 'sk1').map((k) => k.id), ['k1']);
  assert.deepStrictEqual(PG.kamerVind(doc, 'SK-01').map((k) => k.id), ['k1']);
  assert.deepStrictEqual(PG.kamerVind(doc, 'ab').map((k) => k.id), ['k1'], 'op initialen');
  assert.deepStrictEqual(PG.kamerVind(doc, 'gan').map((k) => k.id), ['k2'], 'stuk van de naam');
  assert.deepStrictEqual(PG.kamerVind(doc, '---'), []);
  assert.deepStrictEqual(PG.pcVind(doc, 'p1').map((p) => p.id), ['pc-1']);
  assert.deepStrictEqual(PG.pcVind(doc, 'P-0001').map((p) => p.id), ['pc-1']);
  assert.deepStrictEqual(PG.pcVind(doc, 'kamer een').map((p) => p.id), ['pc-1'], 'op werkplek');
  assert.deepStrictEqual(PG.pcVind(doc, 'Q-9'), []);
  const k = PG.kamerKort(doc, doc.kamers[0]);
  assert.strictEqual(k.code, 'SK-1');
  assert.strictEqual(k.soort, 'Spreekkamer');
  assert.deepStrictEqual(k.pcs, [{ code: 'P-01', werkplek: 'Kamer Een', status: 'Blijft' }]);
  assert.ok(!('vorm' in k) && !('label' in k));
  assert.deepStrictEqual(PG.pcKort(doc, doc.pcs[0]).kamer, { id: 'k1', naam: 'Kamer Een', code: 'SK-1' });
});

function smalMap() {
  const m = met(tmp());
  const d = zaad();
  d.pcs.push({ id: 'pc-2', code: 'P-02', werkplek: 'Gang', kamer: 'k2', systeem: 'proef', status: 'Vervangen', notitie: '', opKaart: false, x: 1, y: 1 });
  fs.writeFileSync(path.join(m, 'proef.json'), JSON.stringify(d));
  return m;
}
function nepRooster(log) {
  return async (fn, body) => { log.push(body); const dag = body.p_van; const volgende = new Date(Date.parse(dag + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    return { dagen: [{ datum: dag, praktijk: 'tolgaarde', artsen: ['AB 8-12', 'ZZ'] }, { datum: volgende, praktijk: 'tolgaarde', artsen: ['ZZ'] }], feeds: [] }; };
}
test('smal: kamers, kamer, pc, pcs, locaties', async () => {
  const m = smalMap();
  const voor = fs.readFileSync(path.join(m, 'proef.json'));
  const { plattegrondSmal } = deel(m, nepRooster([]), true);
  assert.strictEqual(typeof plattegrondSmal, 'function');
  let r = await plattegrondSmal({ locatie: 'proef' }, Date.now());
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.opdracht, 'kamers');
  assert.strictEqual(r.j.kamers.length, 2);
  assert.match(r.j.link, /\?app=plattegrond$/);
  assert.ok(!JSON.stringify(r.j).includes('omtrek') && !JSON.stringify(r.j).includes('"vorm"'), 'geen tekening in het antwoord');
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'kamer', kamer: 'sk 1' }, Date.now());
  assert.deepStrictEqual(r.j.kamers.map((k) => k.id), ['k1']);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'kamer' }, Date.now());
  assert.strictEqual(r.status, 400);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'pc', pc: 'p-2' }, Date.now());
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.j.pcs.map((p) => [p.code, p.kamer && p.kamer.naam]), [['P-02', 'Gang']]);
  assert.match(r.j.noot, /inventaris/);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'pcs', status: 'vervangen' }, Date.now());
  assert.deepStrictEqual(r.j.pcs.map((p) => p.code), ['P-02']);
  assert.deepStrictEqual(r.j.telling, { Blijft: 1, Vervangen: 1 });
  r = await plattegrondSmal({ opdracht: 'locaties' }, Date.now());
  assert.deepStrictEqual(r.j.locaties, [{ id: 'proef', naam: 'Proefpraktijk' }]);
  r = await plattegrondSmal({ locatie: 'nergens' }, Date.now());
  assert.strictEqual(r.status, 404);
  r = await plattegrondSmal({ locatie: '../proef' }, Date.now());
  assert.strictEqual(r.status, 400);
  assert.ok(fs.readFileSync(path.join(m, 'proef.json')).equals(voor), 'lezen laat het bestand ongemoeid');
});
test('smal: schrijfpoging en onbekende opdracht = 400, niets gewijzigd', async () => {
  const m = smalMap();
  const voor = fs.readFileSync(path.join(m, 'proef.json'));
  const { plattegrondSmal } = deel(m, nepRooster([]), true);
  for (const opdracht of ['bewaar', 'terug', 'versies', 'zet', '']) {
    const r = await plattegrondSmal({ locatie: 'proef', opdracht, rev: 1, kamers: [{ id: 'k1', naam: 'Gewijzigd' }], naar: 1 }, Date.now());
    if (opdracht === '') { assert.strictEqual(r.status, 200, 'leeg = kamers'); continue; }
    assert.strictEqual(r.status, 400, opdracht);
    assert.match(r.j.fout, /onbekende opdracht/);
  }
  assert.ok(fs.readFileSync(path.join(m, 'proef.json')).equals(voor));
  assert.ok(!fs.existsSync(path.join(m, 'geschiedenis')));
});
test('smal: rooster per dag, week en kamer', async () => {
  const m = smalMap();
  const log = [];
  const { plattegrondSmal } = deel(m, nepRooster(log), true);
  const nu = Date.parse('2026-03-10T10:00:00Z');   // dinsdag
  let r = await plattegrondSmal({ locatie: 'proef', opdracht: 'rooster' }, nu);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(log[0], { p_van: '2026-03-10', p_tot: '2026-03-10' });
  assert.strictEqual(r.j.dagen.length, 1);
  assert.strictEqual(r.j.dagen[0].weekdag, 'dinsdag');
  assert.deepStrictEqual(r.j.dagen[0].artsen, [{ titel: 'AB 8-12', initialen: 'AB', kamers: [{ id: 'k1', naam: 'Kamer Een', code: 'SK-1' }] }, { titel: 'ZZ', initialen: 'ZZ', kamers: [] }]);
  assert.match(r.j.noot, /niet raden/);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'rooster', dag: 'morgen', week: true }, nu);
  assert.deepStrictEqual(log[1], { p_van: '2026-03-11', p_tot: '2026-03-17' });
  assert.strictEqual(r.j.dagen.length, 7);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'rooster', dag: '2026-03-12', kamer: 'SK-1' }, nu);
  assert.deepStrictEqual(r.j.dagen[0].artsen.map((a) => a.titel), ['AB 8-12']);
  assert.deepStrictEqual(r.j.kamers.map((k) => k.id), ['k1']);
  r = await plattegrondSmal({ locatie: 'proef', opdracht: 'rooster', dag: '2026-03-12', kamer: 'bestaat niet' }, nu);
  assert.strictEqual(r.status, 404);
  for (const dag of ['2026-02-30', 'dinsdag', '2027-01-01', '2026-01-01']) {
    r = await plattegrondSmal({ locatie: 'proef', opdracht: 'rooster', dag }, nu);
    assert.strictEqual(r.status, 400, dag);
  }
  const kapot = deel(m, async () => { throw new Error('databank weg'); }, true).plattegrondSmal;
  r = await kapot({ locatie: 'proef', opdracht: 'rooster' }, nu);
  assert.strictEqual(r.status, 200);
  assert.match(r.j.fout, /niet te lezen/);
});
test('smal: via smalRoute met Socev-sleutel; zonder sleutel 401; schrijfpoging 400', async () => {
  const m = smalMap();
  const voor = fs.readFileSync(path.join(m, 'proef.json'));
  const { plattegrondSmal } = deel(m, nepRooster([]), true);
  const logs = [];
  const S = new Proxy({
    podMap: path.join(__dirname, '..'), require, path, crypto: require('crypto'),
    SMAL_GRENS: { plattegrond: 60 }, SMAL_ALLEEN_PAS: new Set(), smalTellers: {},
    readBody: (req, cb) => cb(req.body), reqPath: (req) => req.url,
    smalSleutelOk: (s) => s === 'socev-nep', socevAgentSleutelOk: (s) => s === 'socev-nep', beurtpasRoutes: () => null,
    schrijfLog: (r) => logs.push(r), velden: (o) => JSON.stringify(o), logError: () => {}, nu: () => 'NU', plattegrondSmal,
  }, { get: (o, k) => (k in o ? o[k] : undefined), has: () => true });
  const d = require(path.join(__dirname, '..', 'server-delen', 'smal-state-smal-sync.js'))(S);
  const vraag = (body) => new Promise((ok) => { const res = { writeHead(st) { this.st = st; }, end(b) { ok({ st: this.st, j: JSON.parse(b) }); } };
    d.smalRoute({ url: '/smal/plattegrond', body }, res); });
  let r = await vraag({ secret: 'socev-nep', locatie: 'proef', opdracht: 'pc', pc: 'P-01' });
  assert.strictEqual(r.st, 200);
  assert.strictEqual(r.j.pcs[0].code, 'P-01');
  assert.ok(logs.length === 1 && /plattegrond-lezen/.test(logs[0]) && !/P-01|Kamer Een/.test(logs[0]), 'leeslog zonder inhoud');
  r = await vraag({ secret: 'socev-nep', locatie: 'proef', opdracht: 'bewaar', rev: 1, kamers: [{ id: 'k1', naam: 'X' }] });
  assert.strictEqual(r.st, 400);
  r = await vraag({ secret: 'fout', locatie: 'proef' });
  assert.strictEqual(r.st, 401);
  assert.ok(fs.readFileSync(path.join(m, 'proef.json')).equals(voor));
});
test('smal: koppeling in server.js', () => {
  const src = require(path.join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /^const SMAL_GRENS = \{[^\n]*\bplattegrond: 60[ ,}]/m);
  assert.doesNotMatch(src, /SMAL_ALLEEN_PAS = new Set\([^)]*'plattegrond'/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), /get plattegrondSmal\(\) \{ return plattegrondSmal; \}/);
});

// ── wv4904: pc's gekoppeld aan de pc-inventaris (koppelbestand naast de plattegrond; David kiest de nummering). VERZONNEN gegevens. ──
function invMap() {
  const m = smalMap();
  fs.mkdirSync(path.join(m, 'inventaris'));
  fs.writeFileSync(path.join(m, 'inventaris', 'proef.json'), JSON.stringify({ schema: 1, bron: 'proefinventaris', gemeten: '2026-01-01', items: [
    { id: 'P-01', model: 'Proefmodel A', processor: 'x1', ram: '8 GB', status: 'op voorraad', bestemming: 'Gang' },
    { id: 'P-07', model: 'Proefmodel B', processor: 'x2', ram: '16 GB', status: 'op voorraad', bestemming: 'Kamer Een' }],
    koppeling: { 'pc-1': 'P-07', 'pc-2': 'P-01', 'pc-weg': 'P-01', 'pc-3': 'Q-99' } }));
  return m;
}
test('inventarisLees: alleen geldige koppelingen; zonder bestand null; locatie niet in de lijst', () => {
  const m = invMap();
  const inv = PG.inventarisLees(m, 'proef');
  assert.deepStrictEqual(inv.koppeling, { 'pc-1': 'P-07', 'pc-2': 'P-01', 'pc-weg': 'P-01' }, 'onbekend inventaris-ID valt weg');
  assert.strictEqual(inv.items.length, 2);
  assert.strictEqual(PG.inventarisLees(met(tmp()), 'proef'), null);
  assert.strictEqual(PG.inventarisLees(m, '../proef'), null);
  assert.deepStrictEqual(PG.locaties(m).map((l) => l.id), ['proef'], 'map inventaris is geen locatie');
});
test('pcInventaris: voorstel, botsing, Davids keuze en "andere pc onder deze code"', () => {
  const m = invMap();
  const doc = PG.lees(m, 'proef'), inv = PG.inventarisLees(m, 'proef');
  let i = PG.pcInventaris(doc, inv, doc.pcs[0]);   // plattegrond P-01, inventaris P-07
  assert.strictEqual(i.inventaris_id, 'P-07');
  assert.strictEqual(i.bron, 'inventaris');
  assert.strictEqual(i.botsing, true);
  assert.deepStrictEqual(i.anders, { id: 'P-01', model: 'Proefmodel A', bestemming: 'Gang' });
  i = PG.pcInventaris(doc, inv, Object.assign({}, doc.pcs[0], { nummering: 'plattegrond' }));
  assert.strictEqual(i.botsing, false, 'na Davids keuze geen botsing meer');
  i = PG.pcInventaris(doc, inv, Object.assign({}, doc.pcs[0], { code: 'P-7', nummering: 'inventaris', inventaris_id: 'P-07' }));
  assert.strictEqual(i.botsing, false);
  assert.strictEqual(i.anders, null);
  assert.strictEqual(i.bron, 'bewaard');
  i = PG.pcInventaris(doc, inv, Object.assign({}, doc.pcs[0], { inventaris_id: '' }));
  assert.strictEqual(i.inventaris_id, '', 'bewust leeg gaat voor het voorstel');
  assert.strictEqual(i.botsing, false);
  i = PG.pcInventaris(doc, inv, Object.assign({}, doc.pcs[0], { code: '–' }));
  assert.strictEqual(i.botsing, false, 'geen plattegrondcode = geen botsing');
  i = PG.pcInventaris(doc, null, doc.pcs[0]);
  assert.deepStrictEqual([i.inventaris_id, i.botsing, i.anders], ['', false, null], 'zonder inventaris niets');
});
test('samenvoeg: inventaris_id en nummering bewaard; pc zonder die velden blijft gelijk', () => {
  const oud = zaad();
  let r = PG.samenvoeg(oud, { pcs: oud.pcs });
  assert.strictEqual(r.wat, '', 'zelfde pc zonder nieuwe velden = geen wijziging');
  assert.ok(!('inventaris_id' in r.doc.pcs[0]) && !('nummering' in r.doc.pcs[0]));
  r = PG.samenvoeg(oud, { pcs: [Object.assign({}, oud.pcs[0], { code: 'P-07', inventaris_id: ' P-07\n', nummering: 'inventaris' })] });
  assert.strictEqual(r.doc.pcs[0].inventaris_id, 'P-07');
  assert.strictEqual(r.doc.pcs[0].nummering, 'inventaris');
  assert.strictEqual(r.doc.pcs[0].code, 'P-07');
  assert.strictEqual(r.wat, '1 pc');
  r = PG.samenvoeg(oud, { pcs: [Object.assign({}, oud.pcs[0], { inventaris_id: 'x'.repeat(50), nummering: 'iets' })] });
  assert.strictEqual(r.doc.pcs[0].inventaris_id.length, 20);
  assert.ok(!('nummering' in r.doc.pcs[0]), 'onbekende keuze valt weg');
  r = PG.samenvoeg(oud, { pcs: [Object.assign({}, oud.pcs[0], { inventaris_id: 7 })] });
  assert.ok(!('inventaris_id' in r.doc.pcs[0]), 'geen tekst = niet bewaard');
});
test('routes + smal: inventaris mee, keuze via Bewaar, koppelbestand en plattegrond ongemoeid bij lezen', async () => {
  const m = invMap();
  const invVoor = fs.readFileSync(path.join(m, 'inventaris', 'proef.json'));
  const alles = deel(m, nepRooster([]), true);
  let res = nepRes();
  await alles.appPlattegrond({}, res, {}, 'GET /app/plattegrond/proef', undefined);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body.inventaris.koppeling, { 'pc-1': 'P-07', 'pc-2': 'P-01', 'pc-weg': 'P-01' });
  assert.ok(!('inventaris_id' in res.body.doc.pcs[0]), 'het voorstel komt niet in het doc');
  const voor = fs.readFileSync(path.join(m, 'proef.json'));
  let r = await alles.plattegrondSmal({ locatie: 'proef', opdracht: 'pc', pc: 'P-01' }, Date.now());
  assert.deepStrictEqual(r.j.pcs.map((p) => [p.id, p.code, p.inventaris_id]), [['pc-1', 'P-01', 'P-07'], ['pc-2', 'P-02', 'P-01']], 'beide pc\'s: plattegrondcode en inventaris-ID');
  assert.match(r.j.pcs[0].botsing, /plattegrond zegt P-01, inventaris zegt P-07/);
  assert.match(r.j.pcs[0].let_op, /P-01 een andere pc/);
  assert.strictEqual(r.j.pcs[0].inventaris.model, 'Proefmodel B, x2, 16 GB');
  assert.match(r.j.noot, /kies niet zelf/);
  r = await alles.plattegrondSmal({ locatie: 'proef', opdracht: 'pcs' }, Date.now());
  assert.deepStrictEqual(r.j.pcs.map((p) => p.inventaris_id), ['P-07', 'P-01']);
  assert.ok(fs.readFileSync(path.join(m, 'proef.json')).equals(voor), 'lezen laat de plattegrond ongemoeid');
  // Davids tik "P-07 geldt" = gewone Bewaar met versie
  const doc = PG.lees(m, 'proef');
  res = nepRes();
  await alles.appPlattegrond({}, res, {}, 'POST /app/plattegrond/bewaar', { locatie: 'proef', rev: doc.rev,
    pcs: [Object.assign({}, doc.pcs[0], { code: 'P-07', inventaris_id: 'P-07', nummering: 'inventaris' }), doc.pcs[1]] });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.doc.rev, doc.rev + 1);
  assert.strictEqual(res.body.doc.wat, '1 pc');
  r = await alles.plattegrondSmal({ locatie: 'proef', opdracht: 'pc', pc: 'P-07' }, Date.now());
  assert.deepStrictEqual(r.j.pcs.map((p) => [p.code, p.inventaris_id, p.botsing || null, p.geldt]), [['P-07', 'P-07', null, 'inventarisnummer (David koos)']]);
  assert.ok(fs.readFileSync(path.join(m, 'inventaris', 'proef.json')).equals(invVoor), 'koppelbestand nooit door de app gewijzigd');
});
