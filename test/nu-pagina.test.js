'use strict';
// wv4792: pod-harnas voor GET /app/nu (server-delen/nu-pagina.js) met nagebootste bronnen (verzonnen punten).
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function ymdNL(t) { return new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }); }

function maak(o) {
  o = o || {};
  const vandaag = ymdNL(Date.now());
  const rpc = [];
  const S = {
    appStaat: {}, logError: function () {},
    appStuur: function (res, st, j) { res.st = st; res.j = j; },
    appWeiger: function (res, st, m) { res.st = st; res.j = { ok: false, fout: m }; },
    appYmd: ymdNL,
    appVandaagLaatst: function () { return null; },
    appVandaag: async function () { if (o.vandaagFout) throw new Error('weg'); return { acties: o.acties === undefined ? ACTIES(vandaag) : o.acties }; },
    appActiesNu: function (a) { return a; },
    appVjPunten: async function () { if (o.vjFout) throw new Error('weg'); return KAARTEN; },
    appVjZichtbaar: function (p) { return p.status === 'open'; },
    appVjKort: function (p) { return { id: p.id, soort: p.soort, titel: p.titel, deadline: p.deadline || null }; },
    appVjGroepVelden: function (p) { return { groep: p.groep, simpel: p.simpel, bij: p.bij }; },
    appVjVerplaatst: function () { return {}; },
    appVjSplitsing: function () { return true; },
    appVjIsSocev: function (p) { return p.socev === true; },
    appVjTerugMs: function (id) { return id === 5 ? 30000 : 0; },
    appSbRpc: async function (fn) {
      rpc.push(fn);
      if (fn === 'sb_kalender_tijdlijn') { if (o.roosterFout) throw new Error('rooster weg'); return o.dienst ? [{ soort: 'dienst', titel: 'DS', feed: 'artsen', begin_datum: vandaag, eind_datum: vandaag }] : []; }
      if (fn === 'sb_app_locatie') return o.loc || { klasse: 'thuis', plek: 'thuis', leeftijd_s: 60 };
      throw new Error('onbekend ' + fn);
    },
    telRitNu: function () { return { rijdt: !!o.rijdt }; },
    require: function (m) { return require(path.join(ROOT, m)); },
    podMap: ROOT,
  };
  return { deel: require('../server-delen/nu-pagina.js')(S), rpc: rpc, vandaag: vandaag, S: S };
}
const ACTIES = function (v) {
  return {
    datum: v,
    items: [
      { positie: 1, regel: 'Betaal de heffing van november (Holding, uiterlijk 31-12)', hard: '2099-12-31', knoppen: true, groep: 'week', vraag: null },
      { positie: 2, regel: 'Haal het pakje op bij de winkel (Privé, open)', hard: null, knoppen: true, groep: 'week' },
      { positie: 3, regel: 'Wacht op de boekhouder (Holding, open)', hard: null, knoppen: true, groep: 'wacht' },
      { positie: 4, regel: 'Al gedaan iets (Privé, open)', hard: null, knoppen: false, terug_ms: 0, groep: 'week' },
      { positie: 5, regel: 'Net afgevinkt (Praktijk Proef, open)', hard: null, knoppen: false, terug_ms: 40000, groep: 'week' },
      { positie: 6, regel: 'Vandaag nog iets (Privé, uiterlijk vandaag)', hard: v, knoppen: true, groep: 'week' },
    ],
    stapel: { datum: v, items: [
      { positie: 11, regel: 'Geparkeerd maar nodig (Praktijk Proef, open; past niet meer in deze week)', hard: null, knoppen: true, groep: 'geparkeerd' },
      { positie: 12, regel: 'Socev doet het (OVIS, open)', hard: null, knoppen: true, groep: 'socev' },
      { positie: 13, regel: 'Betaal de heffing van november (Holding, uiterlijk 31-12)', hard: '2099-12-31', knoppen: true, groep: 'geparkeerd' },
      { positie: 14, regel: 'Betaal de heffing van november (Praktijk Proef, uiterlijk 31-12)', hard: '2099-12-31', knoppen: true, groep: 'geparkeerd' },
      { positie: 15, regel: 'Al gedaan iets (Privé, open)', hard: null, knoppen: true, groep: 'geparkeerd' },
    ] },
  };
};
const KAARTEN = [
  { id: 1, soort: 'besluit', titel: 'Kies een bedrag voor de bril', status: 'open', groep: 'personeel', waar: null },
  { id: 2, soort: 'doen', titel: 'Sleutel vernieuwen', status: 'open', groep: 'onderhoud', simpel: true, waar: 'pc' },
  { id: 3, soort: 'doen', titel: 'Iets in de schuur', status: 'open', groep: 'todo', waar: 'thuis' },
  { id: 4, soort: 'doen', titel: 'Socev zelf', status: 'open', groep: 'onderhoud', socev: true },
  { id: 5, soort: 'doen', titel: 'Net gedaan', status: 'gedaan', groep: 'todo', simpel: true },
  { id: 6, soort: 'doen', titel: 'Later', status: 'later', groep: 'todo' },
];

async function roep(o) {
  const m = maak(o);
  const res = { _app: {} };
  await m.deel.appNuRoute({}, res, { id: 'app-proef' });
  return Object.assign(res, { rpc: m.rpc, vandaag: m.vandaag });
}
const sl = function (l) { return l.map(function (p) { return p.sleutel; }); };

test('/app/nu: één lijst uit actielijstje + Voor jou, geen maximum, wachtend en Socev zelf eruit, niets dubbel', async function () {
  const r = await roep({ dienst: true });
  assert.strictEqual(r.st, 200);
  const j = r.j, v = r.vandaag;
  const alle = sl(j.punten).concat(sl(j.overig));
  assert.deepStrictEqual(alle.slice().sort(), ['a:' + v + ':1', 'a:' + v + ':11', 'a:' + v + ':14', 'a:' + v + ':2', 'a:' + v + ':5', 'a:' + v + ':6', 'k:1', 'k:2', 'k:3', 'k:5'].sort());
  assert.ok(alle.indexOf('a:' + v + ':3') < 0, 'wacht op iemand niet');
  assert.ok(alle.indexOf('k:4') < 0, 'Socev zelf niet');
  assert.ok(alle.indexOf('a:' + v + ':13') < 0, 'dezelfde regel uit de stapel niet nog eens');
  assert.ok(alle.indexOf('a:' + v + ':14') >= 0, 'zelfde titel bij een andere entiteit blijft (Codex MOET 1)');
  assert.ok(alle.indexOf('a:' + v + ':15') < 0, 'stapel-tweeling van een afgehandelde daglijstregel komt niet als open terug');
  const p = {}; j.punten.concat(j.overig).forEach(function (x) { p[x.sleutel] = x; });
  assert.strictEqual(p['a:' + v + ':1'].bij, 'Holding');
  assert.strictEqual(p['a:' + v + ':1'].titel, 'Betaal de heffing van november');
  assert.strictEqual(p['a:' + v + ':1'].kopje, 'geld');
  assert.strictEqual(p['a:' + v + ':1'].actie.positie, 1);
  assert.strictEqual(p['a:' + v + ':1'].datum, v);
  assert.strictEqual(p['a:' + v + ':5'].af, true);
  assert.strictEqual(p['k:5'].af, true);
  assert.strictEqual(p['k:5'].terug_ms, 30000);
  assert.strictEqual(p['k:1'].vraag, true);
  assert.strictEqual(p['k:2'].simpel, true);
  assert.strictEqual(p['a:' + v + ':6'].kopje, 'eerst');
  assert.strictEqual(p['a:' + v + ':6'].mee, true);
  assert.strictEqual(j.praktijkdag, true);
  assert.strictEqual(j.praktijkdag_bron, 'rooster');
  assert.ok(j.kopjes && j.volgorde && j.ook);
  assert.strictEqual(j.punten.length + j.overig.length, 10);
  assert.strictEqual(j.fouten.length, 0);
});

test('/app/nu: rit gaat voor; vandaag-punt staat in elk blok', async function () {
  const r = await roep({ rijdt: true });
  assert.strictEqual(r.j.blok, 'rit');
  const s = sl(r.j.punten);
  assert.ok(s.indexOf('a:' + r.vandaag + ':2') >= 0, 'route-punt');
  assert.ok(s.indexOf('a:' + r.vandaag + ':6') >= 0, 'vandaag gaat mee');
  assert.ok(s.indexOf('k:2') < 0, 'pc-kaart niet in de rit');
  assert.strictEqual(r.j.ook.werk, r.j.overig.filter(function (p) { return p.blok === 'werk'; }).length);
  assert.strictEqual(r.j.ook.werk, 7);
});

test('/app/nu: praktijkdag uit de locatie als het rooster niet te lezen is; een bron weg = fout-regel, de rest blijft', async function () {
  const r = await roep({ roosterFout: true, loc: { klasse: 'werk', plek: 'Praktijk Tolgaarde', leeftijd_s: 120 } });
  assert.strictEqual(r.j.praktijkdag, true);
  assert.strictEqual(r.j.praktijkdag_bron, 'locatie');
  const r2 = await roep({ vjFout: true });
  assert.strictEqual(r2.st, 200);
  assert.ok(r2.j.fouten.some(function (f) { return /Voor jou/.test(f); }));
  assert.ok(r2.j.punten.concat(r2.j.overig).every(function (p) { return p.bron === 'actie'; }));
  const r3 = await roep({ vandaagFout: true });
  assert.ok(r3.j.fouten.some(function (f) { return /actielijstje/.test(f); }));
  assert.ok(r3.j.punten.concat(r3.j.overig).every(function (p) { return p.bron === 'kaart'; }));
  const r4 = await roep({});
  assert.strictEqual(r4.j.praktijkdag, false);
  assert.strictEqual(r4.j.praktijkdag_bron, 'geen');
});

// wv4833: POST /smal/nu (appNuSmal) — dezelfde indeling als tekst, alleen open punten, geen knoppen of sleutels
test('/smal/nu: blok nu volgt de app; vast blok rit ook zonder Onderweg-rit; alleen open, geen knop- of kaartvelden', async function () {
  const m = maak({ rijdt: false });
  const r = await m.deel.appNuSmal({ blok: 'rit' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.blok, 'rit');
  assert.strictEqual(r.j.gevraagd, 'rit');
  assert.strictEqual(r.j.rijdt, false);
  const t = r.j.punten.map(function (p) { return p.titel; });
  assert.ok(t.indexOf('Haal het pakje op bij de winkel') >= 0, 'route-punt');
  assert.ok(t.indexOf('Vandaag nog iets') >= 0, 'vandaag gaat mee');
  assert.ok(t.indexOf('Net afgevinkt') < 0, 'afgehandeld niet');
  assert.ok(t.indexOf('Sleutel vernieuwen') < 0, 'pc-kaart niet in de rit');
  r.j.punten.forEach(function (p) {
    assert.deepStrictEqual(Object.keys(p).sort(), ['bij', 'blok', 'bron', 'deadline', 'kopje', 'sleutel', 'titel', 'vandaag_of_morgen', 'verlopen', 'vraag']);
  });
  assert.strictEqual(r.j.open, r.j.punten.length);
  const pak = r.j.punten.find(function (p) { return p.titel === 'Haal het pakje op bij de winkel'; });
  assert.strictEqual(pak.kopje, 'Route');
  assert.strictEqual(pak.bron, 'lijstje');
  const th = await maak({}).deel.appNuSmal({ blok: 'thuis' });
  assert.ok(th.j.punten.some(function (p) { return p.titel === 'Iets in de schuur' && p.bron === 'Voor jou'; }));
  const nu = await maak({ rijdt: true }).deel.appNuSmal({});
  assert.strictEqual(nu.j.blok, 'rit');
  assert.strictEqual(nu.j.gevraagd, 'nu');
  const fout = await maak({}).deel.appNuSmal({ blok: 'zolder' });
  assert.strictEqual(fout.status, 400);
});
// wv5104: GET /app/nu/snel = het laatst gelezene van vandaag, zonder één nieuwe aanroep; niets van vandaag = leeg
test('snel: laatst gelezen lijstje en moment, geen nieuwe aanroep; leeg als er niets van vandaag is', async function () {
  const m = maak({ dienst: true });
  const r0 = { _app: {} };
  await m.deel.appNuRoute({}, r0, null, true);
  assert.deepEqual(r0.j, { ok: true, leeg: true });
  const vol = { _app: {} };
  await m.deel.appNuRoute({}, vol, null);
  const n = m.rpc.length;
  m.S.appVandaagLaatst = function () { return { acties: ACTIES(m.vandaag), op: 1000 }; };
  m.S.appVandaag = function () { throw new Error('mag niet'); };
  const snel = { _app: {} };
  await m.deel.appNuRoute({}, snel, null, true);
  assert.equal(m.rpc.length, n);
  assert.equal(snel.j.oud, true);
  assert.equal(snel.j.bijgewerkt, new Date(1000).toISOString());   // de leestijd, niet nu
  assert.deepEqual(snel.j.punten, vol.j.punten);
  assert.equal(vol.j.oud, undefined);
});
