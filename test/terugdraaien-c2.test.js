'use strict';
// wv4723 (systeemreview 8-12, punt C2): Terugdraaien per regel onder "Socev besloot zelf" (POST /app/voor-jou/besloot-terug).
// Verzonnen data, geen netwerk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = require(require('path').join(__dirname, 'server-bron.js')).plat();

function knip(naam) {
  const i = src.search(new RegExp('^(async )?function ' + naam + '\\(', 'm'));
  assert.ok(i >= 0, naam + ' niet gevonden');
  const j = src.indexOf('\n}\n', i);
  return src.slice(i, j + 2);
}

test('route en glijdroute geregistreerd', () => {
  assert.match(src, /if \(route === 'POST \/app\/voor-jou\/besloot-terug'\) return appVjBeslootTerug\(req, res, d\);/);
  assert.match(src, /APP_GLIJD_ROUTES\.add\('POST \/app\/voor-jou\/besloot-terug'\);/);
  assert.match(src, /if \(x\.stop \|\| x\._rij\) x\.terug = undefined;/);
});

test('appVjBeslootTerugStand: knop, net gevraagd, halve poging, gestopt', () => {
  const c = vm.createContext({}); vm.runInContext(knip('appVjBeslootTerugStand'), c);
  const nu = Date.parse('2026-12-09T10:00:00Z');
  assert.deepEqual(JSON.parse(JSON.stringify(c.appVjBeslootTerugStand({ id: 1 }, nu))), { terug: true });
  assert.deepEqual(JSON.parse(JSON.stringify(c.appVjBeslootTerugStand({ id: 1, teruggedraaid_op: '2026-12-09T09:59:30Z' }, nu))), { teruggedraaid: '2026-12-09T09:59:30Z' });
  assert.deepEqual(JSON.parse(JSON.stringify(c.appVjBeslootTerugStand({ id: 1, teruggedraaid_op: '2026-12-09T09:50:00Z' }, nu))), { terug: true });   // halve poging: opnieuw
  assert.deepEqual(JSON.parse(JSON.stringify(c.appVjBeslootTerugStand({ id: 1, teruggedraaid_op: '2026-12-09T09:50:00Z', terug_rij: 5 }, nu))), { teruggedraaid: '2026-12-09T09:50:00Z' });
  assert.deepEqual(JSON.parse(JSON.stringify(c.appVjBeslootTerugStand({ id: 1, gestopt_op: '2026-12-09T09:00:00Z' }, nu))), {});
});

function ctx(rpc) {
  const uit = { stuur: null, weiger: null, box: [], rpc: [] };
  const c = vm.createContext({ appStaat: {}, APP_VJ_PER_UUR: 60, appTeller: function () { return true; }, logError: function () {},
    appSbRpc: async function (f, b) { uit.rpc.push([f, b]); return rpc(f, b); },
    mkBlokVoor: function (t) { return '```\nGRONDWET-KERN v1\n```\n\n' + t; },
    ovisBoxRij: function (t) { uit.box.push(t); return true; }, ovisAms: function () { return { klok: '2026-12-09 10:00' }; },
    appStuur: function (res, st, j) { uit.stuur = [st, j]; }, appWeiger: function (res, st, f) { uit.weiger = [st, f]; } });
  vm.runInContext(knip('appVjBeslootTerugOpdracht'), c);
  vm.runInContext(knip('appVjBeslootTerug'), c);
  return { c, uit };
}

test('POST besloot-terug: markeren → werkvoorraadrij (grondwetblok, herkomst david) → rij vastgelegd → 200', async () => {
  const { c, uit } = ctx(function (f, b) {
    if (f === 'mk_socev_besloot_terug') return { ok: true, id: 12, tekst: 'Verlopen deadlines gaan voortaan vanzelf naar Afgehandeld.', rij: 4717, soort: 'kaart:machinekamer:bouwen' };
    if (f === 'mk_werkvoorraad_zet') return { ok: true, id: 9001, bestond: false };
    if (f === 'mk_werkvoorraad_herkomst') return { ok: true };
    if (f === 'mk_socev_besloot_terug_rij') return { ok: true };
    throw new Error('onverwacht ' + f);
  });
  await c.appVjBeslootTerug({}, { _app: { apparaat: 'abc123' } }, { id: 12 });
  assert.equal(uit.stuur[0], 200); assert.equal(uit.stuur[1].ok, true);
  const zet = uit.rpc.find(function (x) { return x[0] === 'mk_werkvoorraad_zet'; })[1];
  assert.equal(zet.p_label, 'machinekamer:terugdraaien-12');
  assert.match(zet.p_prompt, /^```\nGRONDWET-KERN v1/);
  assert.match(zet.p_prompt, /«Verlopen deadlines gaan voortaan vanzelf naar Afgehandeld\.»/);
  assert.match(zet.p_prompt, /werkvoorraadrij 4717/); assert.match(zet.p_prompt, /--soort kaart:machinekamer:bouwen/);
  assert.match(zet.p_prompt, /eerst een eigen Voor jou-kaart/);
  assert.equal(JSON.stringify(uit.rpc.find(function (x) { return x[0] === 'mk_werkvoorraad_herkomst'; })[1]), '{"p_id":9001,"p_herkomst":"david"}');
  assert.equal(JSON.stringify(uit.rpc.find(function (x) { return x[0] === 'mk_socev_besloot_terug_rij'; })[1]), '{"p_id":12,"p_rij":9001}');
  assert.equal(uit.box.length, 0);
});

test('POST besloot-terug: al gevraagd / Stop loopt / gestopt → 409 zonder werkvoorraad', async () => {
  for (const [fout, tekst] of [['al teruggedraaid', 'al gevraagd'], ['stop loopt', 'deze klus loopt nog: gebruik Stop'], ['al gestopt', 'deze klus is al gestopt'], ['regel bestaat niet', 'deze regel is niet te vinden']]) {
    const { c, uit } = ctx(function (f) { if (f === 'mk_socev_besloot_terug') return { ok: false, fout: fout }; throw new Error('mag niet: ' + f); });
    await c.appVjBeslootTerug({}, { _app: {} }, { id: 3 });
    assert.equal(uit.stuur[0], 409); assert.equal(uit.stuur[1].fout, tekst);
    assert.equal(uit.rpc.length, 1);
  }
  const { c, uit } = ctx(function () { throw new Error('nooit'); });
  await c.appVjBeslootTerug({}, { _app: {} }, { id: 'x' });
  assert.equal(uit.weiger[0], 400);
});

test('POST besloot-terug: werkvoorraad weigert → box-rij (vangnet) en 200 met waarschuwing', async () => {
  const { c, uit } = ctx(function (f) {
    if (f === 'mk_socev_besloot_terug') return { ok: true, id: 7, tekst: 'Iets intern besloten, terug te draaien.' };
    if (f === 'mk_werkvoorraad_zet') throw new Error('HTTP 400');
    throw new Error('mag niet: ' + f);
  });
  await c.appVjBeslootTerug({}, { _app: {} }, { id: 7 });
  assert.equal(uit.stuur[0], 200); assert.match(uit.stuur[1].waarschuwing, /probeer het over een paar minuten opnieuw/);
  assert.equal(uit.box.length, 1); assert.match(uit.box[0], /werkvoorraadrij NIET gezet/);
});

test('POST besloot-terug: databank onbereikbaar → 503', async () => {
  const { c, uit } = ctx(function () { throw new Error('ECONNREFUSED'); });
  await c.appVjBeslootTerug({}, { _app: {} }, { id: 4 });
  assert.equal(uit.weiger[0], 503);
});
