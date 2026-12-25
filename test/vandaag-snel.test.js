'use strict';
// wv5104: GET /app/vandaag/snel geeft meteen het laatst gelezene van vandaag, haalt niets op, en niets van gisteren
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ymd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
function maak() {
  let aanroepen = 0;
  const S = { appStaat: {}, logError() {}, appStuur(res, st, j) { res.st = st; res.j = j; }, appWeiger(res, st, f) { res.st = st; res.j = { ok: false, fout: f }; },
    appN8nRijen: async () => { aanroepen++; return []; }, appN8n: async () => { aanroepen++; return {}; }, appN8nBasis: () => 'http://nep', appKlok: () => '', fs: require('fs'), path, appSleutelMasker: (x) => x,
    dagplanStand: () => null, require, podMap: path.join(__dirname, '..') };
  return { deel: require('../server-delen/vandaag-dag-oogopslag-lezen.js')(S), S, n: () => aanroepen };
}
const data = (dag) => ({ vandaag: dag, morgen: 'x', agenda: { vandaag: [], morgen: [] }, acties: null, concepten: null, voorwerk: [], fouten: [], op: Date.now() - 3600000 });
test('van vandaag, een uur oud: meteen, met oud: true en zonder aanroep', async () => {
  const m = maak(), res = { _app: {} };
  m.S.appStaat.vandaag = { data: data(ymd(Date.now())), bezig: null };
  await m.deel.appVandaagRoute({}, res, {}, true);
  assert.equal(res.st, 200); assert.equal(res.j.oud, true); assert.equal(res.j.vandaag, ymd(Date.now())); assert.equal(m.n(), 0);
  assert.ok(Date.now() - Date.parse(res.j.bijgewerkt) > 3500000, 'het tijdstip is dat van het lezen');
});
test('niets, gewist of van gisteren: leeg', async () => {
  const m = maak();
  for (const c of [undefined, { data: null, bezig: null }, { data: data(ymd(Date.now() - 86400000)), bezig: null }]) {
    m.S.appStaat.vandaag = c;
    const res = { _app: {} };
    await m.deel.appVandaagRoute({}, res, {}, true);
    assert.deepEqual(res.j, { ok: true, leeg: true });
  }
  assert.equal(m.n(), 0);
});
