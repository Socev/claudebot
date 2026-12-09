'use strict';
// wv4566 (wv4326 fase 2): het weekmoment in de lijst (vj-groep weekSamen + server appVjSamen) en de bundelkaart als Socev zelf. Titels verzonnen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const G = require('../vj-groep.js');
const M = require('../vj-moment.js');

test('wv4566: weekSamen zet de vragen onder de nieuwste open bundel', function () {
  const l = [
    { id: 1, status: 'open', week: true }, { id: 2, status: 'later', week: true }, { id: 3, status: 'open' },
    { id: 4, status: 'open', week: true, beantwoord: { keuze: 'ja' } }, { id: 9, status: 'open', weekbundel: true }, { id: 7, status: 'gedaan', weekbundel: true },
    { id: 5, status: 'gedaan', week: true },
  ];
  assert.deepStrictEqual(G.weekSamen(l), { 1: 9, 2: 9 });
  assert.deepStrictEqual(G.weekSamen(l.filter(function (p) { return p.id !== 9; })), {}, 'zonder open bundel: los');
  assert.deepStrictEqual(G.weekSamen([]), {});
  assert.deepStrictEqual(G.weekSamen(null), {});
});

test('wv4566: de bundelkaart is Socev zelf en staat in Onderhoud OVIS', function () {
  const h = { weekbundel: '2026-12-05', groep: 'onderhoud', simpel: false };
  assert.strictEqual(M.isSocev(h), true);
  assert.strictEqual(M.isSocev({ weekbundel: '2026-12-05', werk: true }), false);
  const g = G.groepVan({ id: 1, titel: 'Vragen van Socev deze week', soort: 'doen', herkomst: h }, {}, M.isSocev);
  assert.strictEqual(g.groep, 'onderhoud');
  assert.strictEqual(G.simpelVan({ id: 1, titel: 'Vragen van Socev deze week', soort: 'doen', herkomst: h, stappen: ['a', 'b'] }), false);
});

// appVjSamen uit server.js (knipsel): weekbundel eerst, "dezelfde zaak" daarna zonder de weekvragen
function knip(naam) {
  const s = require(require('path').join(__dirname, 'server-bron.js')).plat();
  const i = s.indexOf('function ' + naam + '(');
  assert.ok(i >= 0, naam + ' niet gevonden');
  let d = 0, j = s.indexOf('{', i);
  for (; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) break; }
  return s.slice(i, j + 1);
}
test('wv4566: appVjSamen hangt de weekvragen onder de bundel en laat samenVoeg de rest doen', function () {
  const ctx = { vjGroep: G, logError: function () {}, Set: Set, Object: Object, Number: Number };
  vm.runInNewContext(knip('appVjSamen') + '; this.appVjSamen = appVjSamen;', ctx);
  const lijst = [
    { id: 10, status: 'open', groep: 'onderhoud', titel: 'Vragen van Socev deze week', weekbundel: true },
    { id: 11, status: 'open', groep: 'onderhoud', titel: 'CISO — logbestanden opruimen?', week: true },
    { id: 12, status: 'open', groep: 'onderhoud', titel: 'Data Manager — oude map weg?', week: true },
    { id: 13, status: 'open', groep: 'todo', titel: 'Iets anders' },
  ];
  ctx.appVjSamen(lijst);
  assert.strictEqual(JSON.stringify(lijst[0].samen), '[11,12]');
  assert.strictEqual(lijst[1].samen_in, 10);
  assert.strictEqual(lijst[2].samen_in, 10);
  assert.strictEqual(lijst[3].samen_in, undefined);
  // zonder bundel: niets (de vragen staan los)
  const los = [{ id: 11, status: 'open', groep: 'onderhoud', titel: 'CISO — x?', week: true }, { id: 12, status: 'open', groep: 'onderhoud', titel: 'Data — y?', week: true }];
  ctx.appVjSamen(los);
  assert.strictEqual(los[0].samen_in, undefined);
  // Codex ZOU 1: twee weekvragen die samenVoeg anders samen zou nemen (zelfde naam + onderwerp, datum, andere bron), zonder bundel: los
  const tw = [{ id: 21, status: 'open', groep: 'onderhoud', titel: 'Aanzegging Pietersen — brieven nakijken', groep_bron: 'manager:ciso', deadline: '2026-12-10', week: true },
    { id: 22, status: 'open', groep: 'onderhoud', titel: 'Aanzegging Pietersen — brieven versturen', groep_bron: 'manager:data', deadline: '2026-12-11', week: true }];
  const zonderWeek = tw.map(function (x) { return Object.assign({}, x, { week: undefined }); });
  ctx.appVjSamen(zonderWeek);
  assert.ok(zonderWeek[1].samen_in === 21 || zonderWeek[0].samen_in === 22, 'kruisproef: zonder week-merk voegt samenVoeg ze wel samen');
  ctx.appVjSamen(tw);
  assert.strictEqual(tw[0].samen_in, undefined); assert.strictEqual(tw[1].samen_in, undefined);
});
