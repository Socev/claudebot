'use strict';
// wv4697 (systeemreview 8-12, punt A2 "kaarten halveren"): Facturen-dagkaart uit (getal op de tegel), bouwmededeling als regel met Stop
// onder "Socev besloot zelf" (pod-route POST /app/voor-jou/besloot-stop). Verzonnen data, geen netwerk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const K = require('../facturen-kaart.js');
const src = require(require('path').join(__dirname, 'server-bron.js')).plat();

function knip(naam) {   // een functie (sync of async) uit server.js, tot de sluitende } op kolom 0
  const i = src.search(new RegExp('^(async )?function ' + naam + '\\(', 'm'));
  assert.ok(i >= 0, naam + ' niet gevonden');
  const j = src.indexOf('\n}\n', i);
  return src.slice(i, j + 2);
}

test('facturen opruimen: open en geparkeerde dagkaarten dicht met tegel-bewijs, nooit een nieuwe kaart', async () => {
  const log = [];
  const io = { zet: async function () { throw new Error('mag niet'); }, status: async function (s, van, naar, x) { log.push([s, van, naar, x.bewijs]); return { ok: true }; } };
  const u = await K.opruimen({ nuKort: '9-12 08:00', punten: [
    { sleutel: 'facturen-2026-12-09', status: 'open' }, { sleutel: 'facturen-2026-12-01', status: 'later' }, { sleutel: 'facturen-2026-12-02', status: 'gedaan' },
    { sleutel: 'facturen-onbetaald-0123456789abcdef', status: 'open' }, { sleutel: 'bank-verleng-ab', status: 'open' }] }, io);
  assert.deepEqual(u.gesloten.sort(), ['facturen-2026-12-01', 'facturen-2026-12-09']);
  assert.equal(u.gezet, null); assert.equal(u.overgeslagen, 'tegel');
  assert.ok(log.every(function (x) { return x[2] === 'gedaan' && /tegel Facturen/.test(x[3]); }));
  const f = await K.opruimen({ punten: [{ sleutel: 'facturen-2026-12-09', status: 'open' }] }, { status: async function () { return { ok: false, fout: 'conflict' }; } });
  assert.deepEqual(f.fouten, ['facturen-2026-12-09: conflict']);
});

test('server.js: facturen-ronde kiest opruimen tenzij /opt/data/tellerkaarten-aan; intake krijgt de schakelaar; /health kaarten_a2', () => {
  assert.match(src, /const tegel = typeof facturenKaartMod\.opruimen === 'function' && !tellerKaartenAan\(\);/);
  assert.match(src, /facturenKaartMod\[tegel \? 'opruimen' : 'bijwerken'\]/);
  assert.match(src, /TELLERKAART_AAN_PAD = process\.env\.TELLERKAART_AAN_PAD \|\| '\/opt\/data\/tellerkaarten-aan'/);
  assert.match(src, /tellerKaarten: function \(\) \{ return typeof tellerKaartenAan === 'function' && tellerKaartenAan\(\); \}/);
  assert.match(src, /kaarten_a2: \{ doorbouw_regel: typeof appVjBeslootStop === 'function'/);
  // facturen-onbetaald (betaling nakijken) loopt gewoon door: na de dagkaart-stap, niet afhankelijk van tegel
  const r = knip('facturenKaartRonde');
  assert.ok(r.indexOf('onbetaaldPlan') > r.indexOf("[tegel ? 'opruimen' : 'bijwerken']"));
});

test('route en glijdroute geregistreerd', () => {
  assert.match(src, /if \(route === 'POST \/app\/voor-jou\/besloot-stop'\) return appVjBeslootStop\(req, res, d\);/);
  assert.match(src, /APP_GLIJD_ROUTES\.add\('POST \/app\/voor-jou\/besloot-stop'\);/);
});

test('appVjBeslootLoopt: rij of een afstammeling open/geblokkeerd/gestart', () => {
  const c = vm.createContext({}); vm.runInContext(knip('appVjBeslootLoopt'), c);
  const items = [{ id: 1, status: 'klaar' }, { id: 2, ouder_id: 1, status: 'klaar' }, { id: 3, ouder_id: 2, status: 'open' }, { id: 9, status: 'gestart' }];
  assert.equal(c.appVjBeslootLoopt(1, items), true);
  assert.equal(c.appVjBeslootLoopt(9, items), true);
  assert.equal(c.appVjBeslootLoopt(1, items.slice(0, 2)), false);
  assert.equal(c.appVjBeslootLoopt(77, items), false);
});

function stopCtx(rpc) {
  const uit = { stuur: null, weiger: null, stop: [], box: [] };
  const c = vm.createContext({ appStaat: {}, APP_VJ_PER_UUR: 60, appTeller: function () { return true; }, logError: function () {},
    appSbRpc: async function (f, b) { return rpc(f, b); },
    doorbouwStop: async function (rij) { uit.stop.push(rij); return { rij: rij, vervallen: [rij, rij + 1], gestopt: [rij], al_af: [], fout: [] }; },
    ovisBoxRij: function (t) { uit.box.push(t); return true; }, ovisAms: function () { return { klok: '2026-12-09 10:00' }; },
    appStuur: function (res, st, j) { uit.stuur = [st, j]; }, appWeiger: function (res, st, f) { uit.weiger = [st, f]; } });
  vm.runInContext(knip('appVjBeslootStop'), c);
  return { c, uit };
}

test('POST besloot-stop: databank geeft de rij → keten gestopt, box-rij, 200', async () => {
  const { c, uit } = stopCtx(function (f, b) { assert.equal(f, 'mk_socev_besloot_stop'); assert.equal(JSON.stringify(b), '{"p_id":12}'); return { ok: true, rij: 4700 }; });
  await c.appVjBeslootStop({}, { _app: {} }, { id: 12 });
  assert.deepEqual(uit.stop, [4700]);
  assert.equal(uit.stuur[0], 200); assert.equal(uit.stuur[1].vervallen, 2);
  assert.equal(uit.box.length, 1); assert.match(uit.box[0], /Stop van David op de bouwmededeling van wv4700/);
});

test('POST besloot-stop: al gestopt, al klaar of geen Stop → 409 en geen doorbouwStop', async () => {
  for (const [fout, tekst] of [['al gestopt', 'al gestopt'], ['al klaar', 'deze klus is al klaar'], ['deze regel heeft geen Stop', 'deze regel heeft geen Stop']]) {
    const { c, uit } = stopCtx(function () { return { ok: false, fout: fout }; });
    await c.appVjBeslootStop({}, { _app: {} }, { id: 3 });
    assert.equal(uit.stuur[0], 409); assert.equal(uit.stuur[1].fout, tekst); assert.deepEqual(uit.stop, []);
  }
  const { c, uit } = stopCtx(function () { throw new Error('nooit'); });
  await c.appVjBeslootStop({}, { _app: {} }, { id: 'x' });
  assert.equal(uit.weiger[0], 400);
});
