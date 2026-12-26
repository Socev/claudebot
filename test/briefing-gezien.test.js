'use strict';
// wv5222: het vakje van de briefing. GET /app/briefing geeft gezien uit te-lezen.json (POST /app/te-lezen met het job_id van de briefing). Verzonnen data.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const T = require(path.join(__dirname, '..', 'te-lezen.js'));
const JOB = 'ab12ab12ab12ab12', NU = Date.parse('2026-12-29T09:00:00Z');
function deel(staat, over) {
  const uit = {};
  const S = Object.assign({ appLogLees: async function () { return []; }, appLogPad: function () { return '/nergens'; }, appStaat: {}, appStuur: function (r, c, j) { uit.j = j; }, fs: { statSync: function () { return { mtimeMs: 1, size: 1 }; } },
    logError: function (n) { uit.fout = n; }, schrijfLog: function () {}, velden: function () { return ''; }, require: require, podMap: path.join(__dirname, '..'),
    appBriefingPuntenVoor: function () { return { blokken: null, punten: null, standen: null }; }, appTeLezenStaat: function () { return staat; } }, over || {});
  const D = require(path.join(__dirname, '..', 'server-delen', 'ochtendbriefing-overzicht.js'))(S);
  return { D: D, S: S, uit: uit };
}
async function lees(staat, b, over) {
  const d = deel(staat, over);
  d.S.appStaat.briefing = { mtime: 1, size: 1, dv: 0, b: b };
  await d.D.appBriefingRoute({}, { _app: {} }, {});
  return d.uit;
}
const B = { job_id: JOB, t: '2026-12-29T06:05:00Z', dag: '2026-12-29', kop: null, regels: [], tekst: 'x', stem: [], p: null, laatst: '2026-12-29T06:05:00Z' };
test('afvinken langs te-lezen: het job_id van de briefing is een geldig stuk, terug haalt het weg', function () {
  const z = T.zet({}, { job_id: JOB, kanaal: 'hoofd', actie: 'gezien' }, NU, null);
  assert.ok(z.staat.gezien[JOB]);
  assert.strictEqual(T.zet(z.staat, { job_id: JOB, kanaal: 'hoofd', actie: 'terug' }, NU, null).staat.gezien[JOB], undefined);
});
test('GET /app/briefing: gezien = het vinkje, null zonder vinkje, en laatst blijft binnen de pod', async function () {
  const a = await lees({ gezien: { [JOB]: '2026-12-29T07:00:00.000Z' } }, B);
  assert.strictEqual(a.j.briefing.gezien, '2026-12-29T07:00:00.000Z');
  assert.ok(!('laatst' in a.j.briefing));
  assert.strictEqual((await lees({ gezien: {} }, B)).j.briefing.gezien, null);
});
test('een vinkje op de vroege versie telt niet voor de aanvulling van later', async function () {
  const b = Object.assign({}, B, { laatst: '2026-12-29T07:00:00Z' });
  assert.strictEqual((await lees({ gezien: { [JOB]: '2026-12-29T06:30:00.000Z' } }, b)).j.briefing.gezien, null);
});
test('te-lezen.json niet te lezen: de briefing komt gewoon, zonder vinkje', async function () {
  const u = await lees({}, B, { appTeLezenStaat: function () { throw new Error('kapot'); } });
  assert.strictEqual(u.j.briefing.gezien, null);
  assert.strictEqual(u.fout, 'briefing-gezien');
});
test('afgevinkt staat hij in het archief (Gelezen)', function () {
  const l = T.archief({ per: { hoofd: [{ job_id: JOB, soort: 'socev', bron: 'briefing', t: '2026-12-29T06:05:00Z', antwoord: 'Nepbriefing van dinsdag.' }] }, staat: { gezien: { [JOB]: '2026-12-29T07:00:00.000Z' } }, nu: NU });
  assert.strictEqual(l.length, 1);
  assert.strictEqual(l[0].soort, 'klus');
});
