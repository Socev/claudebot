'use strict';
// wv5456: tijden in huis (homey.js opdracht huis). Poort, wissels, tellerstappen, en het kind tegen een nep-Athom op 127.0.0.1 (verzonnen tijden).
const test = require('node:test'), assert = require('node:assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const SCRIPT = path.join(__dirname, '..', 'homey.js'), H = require(SCRIPT);
const { DatabaseSync } = require('node:sqlite');
const iso = function (ms) { return new Date(ms).toISOString(); };

test('poort: alleen de vaste logs, tellers en resoluties', function () {
  const ja = function (n, a) { assert.ok(H.huisToets({ name: n, arguments: a })); }, nee = function (n, a) { assert.throws(function () { H.huisToets({ name: n, arguments: a }); }, /niet toegestaan/, n + JSON.stringify(a)); };
  const teller = 'homey:manager:logic:' + H.HUIS_TELLERS.aangebeld;
  ja('list_variables', {}); ja('get_insights_log_entries_boolean', { logId: H.HUIS_SNEL.slot_voor }); ja('get_insights_log_entries_boolean', { logId: 'homey:device:' + H.LAMP_APPARATEN[0] + ':onoff' });
  ja('get_insights_log_entries_number', { logId: teller, resolution: 'lastHour' }); ja('get_insights_log_entries_number', { logId: teller, resolution: 'last24Hours' });
  nee('list_variables', { homeyId: 'x' }); nee('get_insights_log_entries_boolean', { logId: 'homey:device:31dd295a-0000-4000-8000-000000000000:onoff' }); nee('get_insights_log_entries_boolean', { logId: H.HUIS_SNEL.slot_voor, limit: 1 });
  nee('get_insights_log_entries_number', { logId: teller, resolution: 'thisYear' }); nee('get_insights_log_entries_number', { logId: 'homey:device:' + H.LAMP_APPARATEN[0] + ':energy_power', resolution: 'lastHour' });
  for (const n of ['set_devices_capabilities_values', 'update_variable', 'run_flow_card_action', 'list_devices', 'update_advanced_flow']) nee(n, {});
  // buiten de kindopdracht huis blijft de gewone leeslijst gelden
  assert.throws(function () { H.leesToets({ name: 'get_insights_log_entries_boolean', arguments: { logId: H.HUIS_SNEL.slot_voor } }); }, /niet toegestaan/);
});
test('wissels: alleen nieuwer dan bekend; gat alleen bij een volle, losse reeks', function () {
  const t0 = Date.parse('2026-06-01T10:00:00Z'), reeks = function (n, van) { return Array.from({ length: n }, function (_, i) { return { t: iso(van + i * 1000), v: i % 2 === 0 }; }); };
  assert.deepStrictEqual(H.huisWissels(reeks(3, t0), iso(t0 + 1000)), { rijen: [[iso(t0 + 2000), 1]], gaten: [] });
  assert.strictEqual(H.huisWissels(reeks(50, t0), null).rijen.length, 50);
  assert.deepStrictEqual(H.huisWissels(reeks(50, t0), iso(t0 - 9e6), iso(t0 - 60000)).gaten, [[iso(t0 - 60000), iso(t0)]]);   // begint bij de laatste lezing, niet bij de laatste wissel
  assert.deepStrictEqual(H.huisWissels(reeks(50, t0), iso(t0 - 9e6), iso(t0)).gaten, []);
  assert.deepStrictEqual(H.huisWissels(reeks(49, t0), iso(t0 - 9e6), iso(t0 - 60000)).gaten, []);
  assert.deepStrictEqual(H.huisWissels([{ t: 'x', v: true }, { t: iso(t0), v: 1 }, null], null).rijen, []);
});
test('teller: elke stap één tijdstip, ook bij blokgemiddelden, lege blokken en terugzetten', function () {
  const t0 = Date.parse('2026-06-01T10:00:00Z'), r = function (l) { return l.map(function (v, i) { return { t: iso(t0 + i * 5000), v: v }; }); };
  const s = H.huisStappen(r([2, 2, null, 3, 3, 5]), { t: iso(t0 - 1000), v: 2 });
  assert.deepStrictEqual(s, { rijen: [[iso(t0 + 15000), 1], [iso(t0 + 25000), 2]], t: iso(t0 + 25000), v: 5, gaten: [] });
  assert.deepStrictEqual(H.huisStappen([{ t: iso(t0), v: 1 }, { t: iso(t0 + 3600000), v: 2 }, { t: iso(t0 + 3605000), v: 3 }, { t: iso(t0 + 7200000), v: 4 }], { t: iso(t0 - 1000), v: 1 }),
    { rijen: [[iso(t0 + 3605000), 1]], t: iso(t0 + 7200000), v: 4, gaten: [[iso(t0), iso(t0 + 3600000)], [iso(t0 + 3605000), iso(t0 + 7200000)]] });   // twee gaten blijven twee gaten
  assert.deepStrictEqual(H.huisStappen(r([2, 2.4, 3]), { t: iso(t0), v: 2 }).rijen, [[iso(t0 + 5000), 1]]);
  assert.deepStrictEqual(H.huisStappen(r([2, 3]), { t: iso(t0 + 5000), v: 3 }).rijen, []);
  assert.deepStrictEqual(H.huisStappen(r([0, 1]), { t: iso(t0 - 1000), v: 9 }), { rijen: [[iso(t0 + 5000), 1]], t: iso(t0 + 5000), v: 1, gaten: [] });
  assert.deepStrictEqual(H.huisStappen(r([7, 7]), { t: iso(t0 - 48 * 3600000), v: 4 }), { rijen: [], t: iso(t0 + 5000), v: 7, gaten: [[iso(t0 - 48 * 3600000), iso(t0)]] });
});
test('kind huis: bewaart zonder dubbele, lampen niet elke ronde, één kapotte bron houdt de rest niet tegen', async function () {
  const nu = Date.now(); let bel = 1, gezien = [], extra = [];
  const srv = http.createServer(function (req, res) { let b = ''; req.on('data', function (c) { b += c; }); req.on('end', function () {
    const m = JSON.parse(b), uit = function (x) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(Object.assign({ jsonrpc: '2.0', id: m.id }, x))); };
    if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
    if (m.method === 'initialize') return uit({ result: { protocolVersion: '2025-06-18' } });
    const a = m.params.arguments; gezien.push(m.params.name + ' ' + (a.logId || ''));
    if (m.params.name === 'list_variables') return uit({ result: { structuredContent: { variables: [{ id: H.HUIS_TELLERS.aangebeld, name: 'Proef', type: 'number', value: bel }, { id: H.HUIS_TELLERS.persoon_oprit, name: 'Proef', type: 'number', value: 0 }] } } });
    if (m.params.name === 'get_insights_log_entries_number') return uit({ result: { structuredContent: { entries: [{ t: iso(nu - 9000), v: 1 }, { t: iso(nu + 60000), v: bel }] } } });
    if (a.logId === H.HUIS_SNEL.deur_garage) return uit({ error: { code: -32602, message: 'stuk' } });
    uit({ result: { structuredContent: { entries: [{ t: iso(nu - 60000), v: true }, { t: iso(nu - 30000), v: false }].concat(a.logId === H.HUIS_SNEL.beweging_wc ? extra : []) } } });
  }); });
  await new Promise(function (r) { srv.listen(0, '127.0.0.1', r); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homey-huis-'));
  const draai = function () { gezien = []; return new Promise(function (ok) { const p = spawn(process.execPath, ['--no-warnings', SCRIPT, 'huis'], { env: { PATH: process.env.PATH, HOMEY_DIR: dir, HOMEY_BASIS: 'http://127.0.0.1:' + srv.address().port, HOMEY_PAUZE_MS: '0' } }); let o = ''; p.stdout.on('data', function (c) { o += c; }); p.on('close', function () { ok(JSON.parse(o)); }); p.stdin.end(JSON.stringify({ access: 'access-proef-1234567890' })); }); };
  try {
    const een = await draai();
    assert.strictEqual(een.ok, true, JSON.stringify(een)); assert.deepStrictEqual(een.fouten, ['deur_garage', 'persoon_voordeur']); assert.strictEqual(een.lampen, true); assert.strictEqual(een.nieuw.deur_voor, 2); assert.strictEqual(een.nieuw.aangebeld, undefined);
    extra = [{ t: iso(nu - 1000), v: true }]; bel = 2;
    const twee = await draai();
    assert.strictEqual(twee.lampen, false); assert.ok(!gezien.some(function (x) { return x.indexOf(H.LAMP_APPARATEN[0]) >= 0; })); assert.deepStrictEqual(twee.nieuw, { beweging_wc: 1, aangebeld: 1 });
    const drie = await draai(); assert.deepStrictEqual(drie.nieuw, {}); assert.ok(!gezien.some(function (x) { return /number/.test(x); }));
    const db = new DatabaseSync(path.join(dir, 'huis-tijden.sqlite'), { readOnly: true });
    assert.strictEqual(db.prepare("select count(*) as n from gebeurtenis where bron = 'beweging_wc'").get().n, 3);
    assert.strictEqual(db.prepare('select count(*) as n from gat').get().n, 0); db.close();
    assert.strictEqual(fs.statSync(path.join(dir, 'huis-tijden.sqlite')).mode & 0o777, 0o600);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
