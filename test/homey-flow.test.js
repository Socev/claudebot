'use strict';
// wv4826 — Homey fase 2: Socev stelt een wijziging voor aan zijn eigen lampflows, de pod schrijft pas na Davids ✅.
// Unit: woordenlijst, renderer, omzetting (fixture = teruglezing 15-12-2026), kaarttoets, flowToets (in een vm met modus).
// Knop: homey.js pod(S) met nep-S (agenda-knoppen in het geheugen) en het echte kindproces tegen een nep-Athom op 127.0.0.1:
// registerrij uit, verouderd, door David gewijzigd, weigering, geen antwoord, conflict, transactie na crash, vertraagde update,
// tweede ✅ = 409, herstart midden in schrijven = geen tweede schrijfactie, slot bezet. Plus appAgendaRoute: geen vingerafdruk alleen bij homey.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { spawn } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'homey.js');
const H = require(SCRIPT);
const FIX = require('./homey-flow-fixture.json');
const IDS = { nacht: FIX.nacht.id, dag: FIX.dag.id, buiten: FIX.buiten.id };
const HOMEY_ID = '0123456789abcdef01234567';
const KERST = '60937236-3136-4905-850b-5db6066c7787', WC = '290aaef0-8f14-4c96-aacf-09e52d8f8166', ZOLDER = '6a48add5-7349-4ff3-84b9-812e2d706e50';

// ── 1. woordenlijst, renderer, omzetting ─────────────────────────────────────────────────────────────────────────────────
const NACHT = H.flowModelUit('nacht', FIX.nacht), DAG = H.flowModelUit('dag', FIX.dag), BUITEN = H.flowModelUit('buiten', FIX.buiten);
test('omzetting: model uit de huidige drie flows, render(model) genormaliseerd = teruglezing', function () {
  assert.ok(NACHT && DAG && BUITEN);
  assert.deepStrictEqual(NACHT.tijden, ['00:30', '02:00']);
  assert.deepStrictEqual(DAG.tijden, ['09:30', '13:00']);
  assert.strictEqual(BUITEN.duur_min, 10);
  for (const [n, m] of [['nacht', NACHT], ['dag', DAG], ['buiten', BUITEN]]) {
    assert.strictEqual(H.flowNorm(H.flowRender(n, m)), H.flowNorm(FIX[n]), n);
    assert.deepStrictEqual(H.flowKaartToets(H.flowRender(n, m), n), [], n);
  }
  // een kleine afwijking in Homey (andere tijd) is geen gelijke vorm meer
  const x = JSON.parse(JSON.stringify(FIX.nacht));
  Object.values(x.cards).find(function (c) { return c.args && c.args.time === '02:00'; }).args.time = '02:05';
  assert.notStrictEqual(H.flowNorm(x), H.flowNorm(FIX.nacht));
});
test('renderer deterministisch: zelfde model → zelfde JSON en sleutels (uuid v5)', function () {
  const a = JSON.stringify(H.flowRender('nacht', NACHT)), b = JSON.stringify(H.flowRender('nacht', JSON.parse(JSON.stringify(NACHT))));
  assert.strictEqual(a, b);
  const herschikt = { aan: true, tijden: ['02:00', '00:30'], zones: NACHT.zones.slice().reverse(), apparaten: NACHT.apparaten.slice().reverse() };
  assert.strictEqual(JSON.stringify(H.flowRender('nacht', herschikt)), a);
  assert.strictEqual(H.flowSha('nacht', herschikt), H.flowSha('nacht', NACHT));
  Object.keys(H.flowRender('dag', DAG).cards).forEach(function (k) { assert.match(k, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); });
});
test('nacht: tijden vóór de laatste via "beneden stil", de laatste altijd', function () {
  const f = H.flowRender('nacht', Object.assign({}, NACHT, { tijden: ['23:30', '00:30', '02:00'] }));
  const cs = Object.values(f.cards);
  const stil = Object.keys(f.cards).find(function (k) { return /:is_active$/.test(f.cards[k].id || ''); });
  const naarStil = cs.filter(function (c) { return c.type === 'trigger' && c.outputSuccess[0] === stil; }).map(function (c) { return c.args.time; }).sort();
  assert.deepStrictEqual(naarStil, ['00:30', '23:30']);
  const een = H.flowRender('nacht', Object.assign({}, NACHT, { tijden: ['01:00'] }));
  assert.ok(!Object.values(een.cards).some(function (c) { return /:is_active$/.test(c.id || ''); }));
});
test('woordenlijst: elke soort goed', function () {
  const namen = { [KERST]: 'Kerstboom' };
  const t = function (n, b, w) { const r = H.flowToepas(n, b, w, { apparaatNamen: namen, versieLees: function (v) { return v === 1 ? NACHT : null; } }); assert.ok(typeof r === 'object', JSON.stringify(w) + ' → ' + r); return r.model; };
  assert.deepStrictEqual(t('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: '01:00' }]).tijden, ['01:00', '02:00']);
  assert.deepStrictEqual(t('nacht', NACHT, [{ soort: 'tijd_erbij', tijd: '23:45' }]).tijden, ['23:45', '00:30', '02:00']);
  assert.deepStrictEqual(t('nacht', NACHT, [{ soort: 'tijd_eraf', tijd: '00:30' }]).tijden, ['02:00']);
  assert.ok(t('dag', DAG, [{ soort: 'zone_erbij', zone: 'woonkamer' }]).zones.indexOf('9eb2975d-49ea-4033-8db0-105a3e982117') >= 0);
  assert.ok(t('nacht', NACHT, [{ soort: 'zone_eraf', zone: WC }]).zones.indexOf(WC) < 0);
  assert.ok(t('nacht', NACHT, [{ soort: 'apparaat_eraf', apparaat: 'kerstboom' }]).apparaten.indexOf(KERST) < 0);
  assert.ok(t('dag', DAG, [{ soort: 'apparaat_erbij', apparaat: KERST, flow: 'dag' }]).apparaten.indexOf(KERST) >= 0);
  assert.strictEqual(t('buiten', BUITEN, [{ soort: 'duur', minuten: 15 }]).duur_min, 15);
  assert.strictEqual(t('buiten', BUITEN, [{ soort: 'flow_uit' }]).aan, false);
  const terug = t('nacht', Object.assign({}, NACHT, { tijden: ['01:00'] }), [{ soort: 'terugzetten', versie: 1 }]);
  assert.deepStrictEqual(terug.tijden, ['00:30', '02:00']);
  assert.deepStrictEqual(t('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: '01:00' }, { soort: 'zone_erbij', zone: 'Zolder' }, { soort: 'apparaat_eraf', apparaat: 'Kerstboom' }]).zones.slice(-1), [ZOLDER]);
});
test('woordenlijst: fout = foutzin (400)', function () {
  const f = function (n, b, w) { const r = H.flowToepas(n, b, w, { apparaatNamen: {}, versieLees: function () { return null; } }); assert.strictEqual(typeof r, 'string', JSON.stringify(w)); };
  f('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: '01:03' }]);   // raster
  f('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: '12:00' }]);   // buiten de nacht
  f('dag', DAG, [{ soort: 'tijd_erbij', tijd: '18:00' }]);
  f('nacht', NACHT, [{ soort: 'tijd_naar', van: '03:00', naar: '01:00' }]);   // van bestaat niet
  f('nacht', NACHT, [{ soort: 'tijd_erbij', tijd: '02:00' }]);   // dubbel
  f('nacht', Object.assign({}, NACHT, { tijden: ['22:00', '23:00', '00:30', '02:00'] }), [{ soort: 'tijd_erbij', tijd: '03:00' }]);   // max 4
  f('nacht', Object.assign({}, NACHT, { tijden: ['02:00'] }), [{ soort: 'tijd_eraf', tijd: '02:00' }]);   // min 1
  f('nacht', NACHT, [{ soort: 'zone_erbij', zone: 'Voortuin' }]);
  f('nacht', NACHT, [{ soort: 'apparaat_erbij', apparaat: '2fdac91c-45d2-488b-995f-e83f3a58ba2e' }]);   // buitenlamp
  f('nacht', NACHT, [{ soort: 'apparaat_erbij', apparaat: '24d4eb6b-0000-4000-8000-000000000000' }]);   // slot e.d.: niet op de lijst
  f('buiten', BUITEN, [{ soort: 'duur', minuten: 4 }]);
  f('buiten', BUITEN, [{ soort: 'duur', minuten: 61 }]);
  f('nacht', NACHT, [{ soort: 'duur', minuten: 15 }]);
  f('buiten', BUITEN, [{ soort: 'zone_erbij', zone: 'Woonkamer' }]);
  f('nacht', NACHT, [{ soort: 'tijd_erbij', tijd: '23:00', extra: 1 }]);   // onbekend veld
  f('nacht', NACHT, [{ soort: 'lampen_aan' }]);
  f('nacht', NACHT, [{ soort: 'tijd_erbij', tijd: '23:00', flow: 'dag' }]);   // andere flow
  f('nacht', NACHT, [{ soort: 'flow_aan' }]);   // verandert niets
  f('nacht', NACHT, new Array(6).fill({ soort: 'flow_uit' }));
  f('nacht', NACHT, []);
  f('nacht', NACHT, [{ soort: 'terugzetten', versie: 7 }]);
  f('nacht', NACHT, [{ soort: 'flow_uit' }, { soort: 'terugzetten', versie: 1 }]);
  f('zwembad', NACHT, [{ soort: 'flow_uit' }]);
  f('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: ['01:00'] }]);   // review MOET 1: tijd als lijst
  f('nacht', NACHT, [{ soort: 'tijd_erbij', tijd: ['23:00'] }]);
  assert.ok(H.flowModelToets('nacht', Object.assign({}, NACHT, { tijden: [['00:30'], '02:00'] })).length);
  f('dag', { aan: true, tijden: ['09:30'], zones: [ZOLDER], apparaten: [] }, [{ soort: 'zone_eraf', zone: 'Zolder' }]);   // minstens één ruimte of lamp
});
test('bericht voor David: alleen wat verandert, kinderen boven', function () {
  const nieuw = H.flowToepas('nacht', NACHT, [{ soort: 'tijd_naar', van: '00:30', naar: '01:00' }, { soort: 'zone_erbij', zone: 'Zolder' }]).model;
  const t = H.flowBericht('nacht', NACHT, nieuw, {}, null);
  assert.match(t, /00:30 en 02:00 → 01:00 en 02:00/);
  assert.match(t, /Gaat nu ook uit: Zolder/);
  assert.match(t, /boven slapen de kinderen/);
  assert.match(t, /Om 02:00 altijd; om 01:00 alleen als op de begane grond niemand net bewoog/);   // review ZOU 1
  assert.doesNotMatch(H.flowBericht('buiten', BUITEN, Object.assign({}, BUITEN, { duur_min: 15 }), {}, null), /Tijden/);
});
test('kaarttoets weigert slot, http, flow starten, lamp aan/dimmen, andere zone, andere naam, extra veld', function () {
  const goed = H.flowRender('nacht', NACHT);
  const met = function (kaart) { const f = JSON.parse(JSON.stringify(goed)); f.cards['11111111-2222-4333-8444-555555555555'] = kaart; Object.values(f.cards).find(function (c) { return /create_notification/.test(c.id || ''); }).outputSuccess.push('11111111-2222-4333-8444-555555555555'); return H.flowKaartToets(f, 'nacht'); };
  assert.ok(met({ type: 'action', id: 'homey:device:24d4eb6b-1111-4222-8333-444444444444:lock' }).length);
  assert.ok(met({ type: 'action', id: 'homey:manager:logic:http_get', args: { url: 'https://voorbeeld.nl' } }).length);
  assert.ok(met({ type: 'action', id: 'homey:manager:flow:start', args: { flow: { id: 'x' } } }).length);
  assert.ok(met({ type: 'action', id: 'homey:device:' + KERST + ':on' }).length);
  assert.ok(met({ type: 'action', id: 'homey:device:' + KERST + ':dim', args: { dim: 0.5 } }).length);
  assert.ok(met({ type: 'action', id: 'homey:zone:1524d174-5a4d-4605-a802-1e0f5aa4ac66:turn_off', args: { class: 'light' } }).length);
  assert.ok(met({ type: 'action', id: 'homey:zone:' + WC + ':turn_on', args: { class: 'light' } }).length);
  assert.ok(H.flowKaartToets(Object.assign({}, goed, { name: 'Voordeur Slot Open' }), 'nacht').length);
  assert.ok(H.flowKaartToets(Object.assign({}, goed, { extra: 1 }), 'nacht').length);
  const lijstTijd = JSON.parse(JSON.stringify(goed)); Object.values(lijstTijd.cards).find(function (c) { return c.args && c.args.time; }).args.time = ['00:30'];
  assert.ok(H.flowKaartToets(lijstTijd, 'nacht').length);   // review MOET 1
  assert.ok(H.flowKaartToets(H.flowRender('buiten', BUITEN), 'nacht').length);   // buitenkaarten niet in de nachtflow
  const zonderAanwezig = JSON.parse(JSON.stringify(goed));
  Object.keys(zonderAanwezig.cards).forEach(function (k) { if (/equal_boolean/.test(zonderAanwezig.cards[k].id || '')) zonderAanwezig.cards[k].inverted = false; });
  assert.ok(H.flowKaartToets(zonderAanwezig, 'nacht').length);
});
test('flowToets: zonder flowmodus geen flowtool; in lees-modus geen update; update alleen register-id + kaarttoets', function () {
  assert.throws(function () { H.verzoekToets('POST', 'https://mcp.athom.com/', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_advanced_flow', arguments: {} } }); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homey-flowtoets-'));
  fs.writeFileSync(path.join(dir, 'socev-flows.json'), JSON.stringify({ nacht: { id: IDS.nacht }, dag: { id: IDS.dag }, buiten: { id: IDS.buiten } }));
  const ctx = { require: require, module: { exports: {} }, exports: {}, process: { env: {}, pid: process.pid }, Buffer: Buffer, console: console, URL: URL, URLSearchParams: URLSearchParams, setTimeout: setTimeout, AbortSignal: AbortSignal, Intl: Intl, fetch: function () { throw new Error('geen netwerk'); } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SCRIPT, 'utf8').replace("if (require.main === module) {", "if (false) {") + '\n;this.zet = function (m, d) { flowModus = m; flowDir = d; }; this.vtJ = function (m, u, j) { return verzoekToets(m, u, JSON.parse(j)); };', ctx);
  ctx.vt = function (m, u, rpc) { return ctx.vtJ(m, u, JSON.stringify(rpc)); };   // objecten uit de vm-wereld (gewoon() toetst het prototype)
  const upd = function (id, f) { return { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'update_advanced_flow', arguments: { homeyId: HOMEY_ID, advancedFlowId: id, advancedFlow: f } } }; };
  const get = function (id) { return { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_advanced_flow', arguments: { homeyId: HOMEY_ID, flowId: id } } }; };
  ctx.zet('lees', dir);
  assert.ok(ctx.vt('POST', 'https://mcp.athom.com/', get(IDS.nacht)));
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', get('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')); }, /register/);
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', upd(IDS.nacht, H.flowRender('nacht', NACHT))); }, /flow-schrijf/);
  ctx.zet('schrijf', dir);
  assert.ok(ctx.vt('POST', 'https://mcp.athom.com/', upd(IDS.nacht, H.flowRender('nacht', NACHT))));
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', upd('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', H.flowRender('nacht', NACHT))); }, /register/);
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', upd(IDS.dag, H.flowRender('nacht', NACHT))); }, /kaarttoets/);
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_advanced_flow', arguments: {} } }); });
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'start_flow', arguments: { flowId: IDS.nacht } } }); });
  const zonderHomey = upd(IDS.nacht, H.flowRender('nacht', NACHT)); delete zonderHomey.params.arguments.homeyId;
  assert.throws(function () { ctx.vt('POST', 'https://mcp.athom.com/', zonderHomey); }, /argumentvorm/);
});

// ── 2. knop en kind tegen een nep-Athom ──────────────────────────────────────────────────────────────────────────────────
// nep-Athom: flows[id] = advanced flow; gedrag bij update: 'normaal' | 'weigeren' (JSON-RPC-fout) | 'zwijgen' (verbinding dicht, niets
// toegepast) | 'zwijgen-toegepast' (toegepast, verbinding dicht) | 'anders' (iets anders toegepast) | 'later' (pas toegepast na latere()).
const nep = { flows: {}, gedrag: 'normaal', updates: 0, uitgesteld: null };
let server, poort;
function sse(j) { return 'event: message\ndata: ' + JSON.stringify(j) + '\n\n'; }
function metUuid(f) { const a = JSON.parse(JSON.stringify(f)); Object.keys(a.cards).forEach(function (k) { a.cards[k].ownerUri = 'homey:manager:flow'; if (a.cards[k].type === 'any') a.cards[k].id = 'undefined:undefined'; }); return a; }
test.before(async function () {
  server = http.createServer(function (req, res) {
    let b = ''; req.on('data', function (c) { b += c; });
    req.on('end', function () {
      if (req.url === '/oauth2/token') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ access_token: 'access-' + crypto.randomBytes(8).toString('hex'), expires_in: 3600 })); }
      const m = JSON.parse(b);
      if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
      const ok = function (result) { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'sessie-1' }); res.end(sse({ jsonrpc: '2.0', id: m.id, result: result })); };
      if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', serverInfo: { name: 'nep' } });
      const p = m.params || {}, a = p.arguments || {};
      if (p.name === 'list_homeys') return ok({ structuredContent: { homeys: [{ id: HOMEY_ID, name: 'Proef' }] } });
      if (p.name === 'get_advanced_flow') {
        const f = nep.flows[a.flowId];
        if (!f) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end(sse({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'geen flow' } })); }
        return ok({ structuredContent: { advancedFlow: Object.assign({ id: a.flowId, uri: 'homey:advancedflow:' + a.flowId, folder: null, triggerable: false, broken: false }, metUuid(f)) } });
      }
      if (p.name === 'update_advanced_flow') {
        nep.updates++;
        const g = nep.gedrag;
        if (g === 'weigeren') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end(sse({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'nee' } })); }
        if (g === 'zwijgen') return req.socket.destroy();
        if (g === 'later') { nep.uitgesteld = { id: a.advancedFlowId, f: a.advancedFlow }; return req.socket.destroy(); }
        if (g === 'anders') { const x = JSON.parse(JSON.stringify(a.advancedFlow)); x.enabled = !x.enabled; nep.flows[a.advancedFlowId] = x; return ok({ structuredContent: { ok: true } }); }
        nep.flows[a.advancedFlowId] = JSON.parse(JSON.stringify(a.advancedFlow));
        if (g === 'zwijgen-toegepast') return req.socket.destroy();
        return ok({ structuredContent: { advancedFlow: { id: a.advancedFlowId } } });
      }
      res.writeHead(400); res.end();
    });
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  poort = server.address().port;
  process.env.HOMEY_BASIS = 'http://127.0.0.1:' + poort;
  process.env.HOMEY_PAUZE_MS = '0';
});
test.after(function () { server.close(); });

function opzet(o) {
  o = o || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homey-flow-'));
  fs.writeFileSync(path.join(dir, 'socev-flows.json'), JSON.stringify({ nacht: { id: IDS.nacht }, dag: { id: IDS.dag }, buiten: { id: IDS.buiten } }));
  fs.writeFileSync(path.join(dir, 'gekoppeld.json'), '{}');
  const reg = path.join(dir, 'toestemmingen.json');
  fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'homey-socev-flows', status: o.uit ? 'uit' : 'aan' }] }));
  process.env.HOMEY_REGISTER = reg;
  nep.flows = {}; nep.gedrag = 'normaal'; nep.updates = 0; nep.uitgesteld = null;
  for (const n of H.FLOW_NAMEN) { nep.flows[IDS[n]] = H.flowRender(n, { nacht: NACHT, dag: DAG, buiten: BUITEN }[n]); H.flowCanoniekZet(dir, n, { nacht: NACHT, dag: DAG, buiten: BUITEN }[n], 'omzetting'); }
  const agk = {}, box = [], log = [];
  let P = null;
  const S = {
    HOMEY_DIR: dir, HOMEY_SCRIPT: SCRIPT, VAULT: dir, Date: Date,
    VV: function () { return { lees: function () { return ''; }, schrijf: function () {} }; },
    bankPagina: function () {}, logError: function (w, e) { if (process.env.TOETS_LOG) console.error(w, e); }, nu: function () { return ''; }, reqPath: function () { return ''; },
    rolPrimair: function () { return true; }, schrijfLog: function (r) { log.push(r); }, velden: function (v) { return JSON.stringify(v); },
    tibberMgmt: async function () { return [{ name: 'homey_mcp_client_id', w: 'proefclient-1234' }, { name: 'homey_mcp_client_secret', w: 'proefgeheim-123456789' }, { name: 'homey_mcp_refresh', w: 'refresh-proef-1234567890' }]; },
    smalKind: function (cmd, args, invoer, ms, env) {
      return new Promise(function (klaar) {
        const k = spawn(cmd, args, { env: env }); let out = '', err = '';
        k.stdout.on('data', function (c) { out += c; }); k.stderr.on('data', function (c) { err += c; });
        k.on('close', function (code) { klaar({ code: code, stdout: out, stderr: err }); });
        k.stdin.end(invoer);
      });
    },
    appAgendaKnoppen: function () { return agk; },
    appAgendaKnop: function (id, knop) { return agk[id] && agk[id].knoppen[knop]; },
    appAgendaKnoppenBewaar: function () { return o.bewaarFaalt ? false : true; },
    appAgendaVorm: function (e) { return { knoppen: Object.keys(e.knoppen) }; },
    appStuur: function (res, status, obj) { res.status = status; res.obj = obj; return res; },
    appWeiger: function (res, status, fout) { res.status = status; res.obj = { ok: false, fout: fout }; return res; },
    homeyBericht: async function (d) {   // zoals /bericht met bron homey: nonce → homey_flow bij de knop
      const v = P.homeyWachtNeem(d.agenda.nonce);
      if (d.bron !== 'homey' || !v) return { status: 400, j: { ok: false } };
      const id = 'job-' + crypto.randomBytes(4).toString('hex');
      agk[id] = { kanaal: 'hoofd', knoppen: { uitvoeren: { stand: 'open', verloopt: d.agenda.verloopt } }, homey_flow: v, tekst: d.tekst };
      return { status: 200, j: { ok: true, id: id } };
    },
  };
  // box-rijen tellen via homeyBoxRij: VV.lees geeft geen kop, dus we tellen de aanroep via logError niet; we kijken naar de transactie
  P = H.pod(S);
  return { dir: dir, agk: agk, P: P, log: log, reg: reg };
}
async function voorstel(o, flow, w) { return o.P.homeyFlowSmal({ opdracht: 'voorstel', flow: flow, wijzigingen: w }, { mk: false }); }
async function druk(o, id, keuze) {
  const res = { _app: {} };
  const K = o.agk[id].knoppen.uitvoeren; K.stand = 'bezig'; K.sinds = Date.now();   // zoals appAgendaRoute vóór de dispatch
  let terugGeroepen = false;
  await o.P.homeyFlowKnop(res, id, 'uitvoeren', keuze || 'ja', function () { terugGeroepen = true; K.stand = 'open'; });
  return { status: res.status, obj: res.obj, terug: terugGeroepen };
}
const W01 = [{ soort: 'tijd_naar', van: '00:30', naar: '01:00' }];
const nachtNorm = function () { return H.flowNorm(nep.flows[IDS.nacht]); };

test('lees: canonieke kopie in gewone taal, zonder Athom', async function () {
  const o = opzet();
  const r = await o.P.homeyFlowSmal({ opdracht: 'lees' }, { mk: false });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.j.flows.nacht.tijden, ['00:30', '02:00']);
  assert.deepStrictEqual(r.j.flows.dag.zones, ['Begane grond', 'Eerste verdieping', 'Zolder']);
  assert.strictEqual(r.j.flows.buiten.duur_min, 10);
  assert.strictEqual(nep.updates, 0);
});
test('voorstel → ✅ → staat in Homey, canonieke kopie v2, tweede ✅ = 409 zonder tweede schrijfactie', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  assert.strictEqual(v.status, 200, JSON.stringify(v.j));
  assert.match(o.agk[v.j.bericht].tekst, /00:30 en 02:00 → 01:00 en 02:00/);
  assert.strictEqual(nep.updates, 0);
  const r = await druk(o, v.j.bericht);
  assert.strictEqual(r.status, 200, JSON.stringify(r.obj));
  assert.match(r.obj.melding, /Staat in Homey: de nachtronde is nu 01:00 en 02:00/);
  assert.strictEqual(nep.updates, 1);
  assert.strictEqual(nachtNorm(), H.flowNorm(H.flowRender('nacht', Object.assign({}, NACHT, { tijden: ['01:00', '02:00'] }))));
  const c = H.flowCanoniekLees(o.dir, 'nacht');
  assert.strictEqual(c.versie, 2); assert.deepStrictEqual(c.model.tijden, ['01:00', '02:00']);
  assert.ok(!fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')));
  const r2 = await druk(o, v.j.bericht);
  assert.strictEqual(r2.status, 409); assert.strictEqual(nep.updates, 1);
  // terugzetten naar versie 1 via de woordenlijst
  const t = await voorstel(o, 'nacht', [{ soort: 'terugzetten', versie: 1 }]);
  assert.strictEqual(t.status, 200);
  assert.strictEqual((await druk(o, t.j.bericht)).status, 200);
  assert.strictEqual(nachtNorm(), H.flowNorm(FIX.nacht));
});
test('❌ = niets gewijzigd', async function () {
  const o = opzet();
  const v = await voorstel(o, 'buiten', [{ soort: 'duur', minuten: 15 }]);
  const r = await druk(o, v.j.bericht, 'nee');
  assert.match(r.obj.melding, /Niets gewijzigd/); assert.strictEqual(nep.updates, 0);
});
test('registerrij uit na het voorstel: niets geschreven', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  fs.writeFileSync(o.reg, JSON.stringify({ rijen: [{ id: 'homey-socev-flows', status: 'uit' }] }));
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /staat uit/); assert.strictEqual(nep.updates, 0);
  assert.strictEqual((await voorstel(o, 'nacht', W01)).status, 403);
});
test('verouderd voorstel (canonieke kopie intussen anders): niets geschreven', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  H.flowCanoniekZet(o.dir, 'nacht', Object.assign({}, NACHT, { tijden: ['00:45', '02:00'] }), 'proef');
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /intussen al aangepast/); assert.strictEqual(nep.updates, 0);
});
test('nieuw voorstel laat het vorige op dezelfde flow vervallen', async function () {
  const o = opzet();
  const a = await voorstel(o, 'nacht', W01), b = await voorstel(o, 'nacht', [{ soort: 'tijd_naar', van: '00:30', naar: '00:45' }]);
  assert.strictEqual(o.agk[a.j.bericht].knoppen.uitvoeren.stand, 'klaar');
  assert.strictEqual(o.agk[b.j.bericht].knoppen.uitvoeren.stand, 'open');
});
test('door David in Homey gewijzigd: pod laat hem staan', async function () {
  const o = opzet();
  const v = await voorstel(o, 'dag', [{ soort: 'tijd_eraf', tijd: '13:00' }]);
  const eigen = H.flowRender('dag', Object.assign({}, DAG, { tijden: ['09:30', '14:00'] }));
  nep.flows[IDS.dag] = eigen;
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /zelf in Homey aangepast/); assert.strictEqual(nep.updates, 0);
  assert.strictEqual(H.flowNorm(nep.flows[IDS.dag]), H.flowNorm(eigen));
});
test('Athom weigert (antwoord, oud blijft): niet gelukt, transactie weg', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  nep.gedrag = 'weigeren';
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /Niet gelukt, er is niets veranderd/);
  assert.strictEqual(nep.updates, 1);
  assert.ok(!fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')));
  assert.strictEqual(H.flowCanoniekLees(o.dir, 'nacht').versie, 1);
});
test('geen antwoord, Homey = oud: onzeker, blokkade; vertraagde update komt later → herstel zet nieuw', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  nep.gedrag = 'later';
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /geen bevestiging/);
  assert.ok(fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')));
  // nieuw voorstel op die flow: herstel ziet nog oud zonder antwoord → blokkade, niets geschreven
  nep.gedrag = 'normaal';
  const b = await voorstel(o, 'nacht', [{ soort: 'tijd_naar', van: '00:30', naar: '00:45' }]);
  assert.strictEqual(b.status, 409); assert.strictEqual(nep.updates, 1);
  // andere flow kan wel
  assert.strictEqual((await voorstel(o, 'buiten', [{ soort: 'duur', minuten: 15 }])).status, 200);
  // de uitgestelde update komt alsnog aan (na een herstart): herstel → nieuw, transactie weg, geen tweede schrijfactie
  nep.flows[nep.uitgesteld.id] = nep.uitgesteld.f;
  const c = await voorstel(o, 'nacht', [{ soort: 'tijd_naar', van: '01:00', naar: '00:45' }]);
  assert.strictEqual(c.status, 200, JSON.stringify(c.j));
  assert.strictEqual(nep.updates, 1);
  assert.deepStrictEqual(H.flowCanoniekLees(o.dir, 'nacht').model.tijden, ['01:00', '02:00']);
  assert.ok(!fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')));
});
test('geen antwoord maar wel toegepast: teruglezen = nieuw → gelukt', async function () {
  const o = opzet();
  const v = await voorstel(o, 'buiten', [{ soort: 'duur', minuten: 15 }]);
  nep.gedrag = 'zwijgen-toegepast';
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /Staat in Homey/);
  assert.strictEqual(H.flowCanoniekLees(o.dir, 'buiten').model.duur_min, 15);
});
test('teruglezen geeft iets anders: conflict, niets meer schrijven, transactie blijft', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  nep.gedrag = 'anders';
  const r = await druk(o, v.j.bericht);
  assert.match(r.obj.melding, /iets anders terug/);
  assert.strictEqual(nep.updates, 1);
  assert.ok(fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')));
  nep.gedrag = 'normaal';
  assert.strictEqual((await voorstel(o, 'nacht', [{ soort: 'tijd_naar', van: '00:30', naar: '00:45' }])).status, 409);
  assert.strictEqual(nep.updates, 1);
});
test('transactie na gesimuleerde crash: Homey = nieuw / oud met antwoord / oud zonder / anders', async function () {
  for (const [geval, homey, antwoord, blijft, versie] of [['nieuw', 'nieuw', false, false, 2], ['oud+antwoord', 'oud', true, false, 1], ['oud-zonder', 'oud', false, true, 1], ['anders', 'anders', true, true, 1]]) {
    const o = opzet();
    const nieuw = Object.assign({}, NACHT, { tijden: ['01:00', '02:00'] });
    fs.writeFileSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json'), JSON.stringify({ nonce: 'x', flow: 'nacht', oud_sha: H.flowSha('nacht', NACHT), nieuw_sha: H.flowSha('nacht', nieuw), oud_model: NACHT, nieuw_model: nieuw, antwoord: antwoord }));
    nep.flows[IDS.nacht] = homey === 'nieuw' ? H.flowRender('nacht', nieuw) : homey === 'oud' ? H.flowRender('nacht', NACHT) : H.flowRender('nacht', Object.assign({}, NACHT, { tijden: ['03:00'] }));
    const r = await o.P.homeyFlowSmal({ opdracht: 'herstel' }, { mk: true });
    assert.strictEqual(r.status, 200, geval);
    assert.strictEqual(fs.existsSync(path.join(o.dir, 'socev-flows', 'bezig-nacht.json')), blijft, geval + ' ' + JSON.stringify(r.j));
    assert.strictEqual(H.flowCanoniekLees(o.dir, 'nacht').versie, versie, geval);
    assert.strictEqual(nep.updates, 0, geval);
  }
});
test('herstart midden in schrijven (claim op schijf, knop weer open): geen tweede schrijfactie', async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  o.agk[v.j.bericht].homey_flow.geclaimd = new Date().toISOString();
  const r = await druk(o, v.j.bericht);
  assert.strictEqual(r.status, 409); assert.strictEqual(nep.updates, 0);
});
test('slot bezet (uurronde): na 10 s "probeer het zo", claim terug, niets geschreven', { timeout: 30000 }, async function () {
  const o = opzet();
  const v = await voorstel(o, 'nacht', W01);
  fs.writeFileSync(path.join(o.dir, 'ronde.lock'), JSON.stringify({ pid: process.pid, sinds: new Date().toISOString() }));
  const r = await druk(o, v.j.bericht);
  assert.strictEqual(r.status, 503); assert.ok(r.terug);
  assert.ok(!o.agk[v.j.bericht].homey_flow.geclaimd); assert.strictEqual(nep.updates, 0);
  fs.unlinkSync(path.join(o.dir, 'ronde.lock'));
  assert.strictEqual((await druk(o, v.j.bericht)).status, 200);
  assert.strictEqual(nep.updates, 1);
});
test('voorstel: fout in de woordenlijst = 400, onbekende opdracht = 400, Socev mag geen herstel', async function () {
  const o = opzet();
  assert.strictEqual((await voorstel(o, 'nacht', [{ soort: 'lampen_aan' }])).status, 400);
  assert.strictEqual((await voorstel(o, 'zwembad', [{ soort: 'flow_uit' }])).status, 400);
  assert.strictEqual((await o.P.homeyFlowSmal({ opdracht: 'herstel' }, { mk: false })).status, 400);
  assert.strictEqual(nep.updates, 0);
});

// ── 3. appAgendaRoute: geen verse vingerafdruk alleen bij een lampflow-knop ────────────────────────────────────────────────
test('appAgendaRoute: homey_flow zonder vingerafdruk naar homeyFlowKnop; gewone agenda-✅ eist hem', async function () {
  const agk = {};
  let homeyGeroepen = 0;
  const S = { podMap: path.join(__dirname, '..'), require: require, APP_AGENDA_SOORTEN: ['uitvoeren', 'ongedaan'], APP_JOB_RE: /^[a-z0-9-]{3,64}$/, APP_KANALEN: { hoofd: 1 }, APP_AGENDA_MARGE_MS: 0,
    appAgendaKnoppen: function () { return agk; }, appAgendaKnop: function (id, k) { return agk[id] && agk[id].knoppen[k]; }, appAgendaBezig: function () { return false; },
    appAgendaVorm: function () { return {}; }, appAgendaKnoppenBewaar: function () { return true; }, appTeller: function () { return true; }, appRolOk: async function () { return true; },
    appVersOk: function () { return false; }, appKnopSleutel: function () { return null; },
    appStuur: function (res, st, o) { res.status = st; res.obj = o; }, appWeiger: function (res, st, f) { res.status = st; res.obj = { fout: f }; }, logError: function () {},
    get homeyFlowKnop() { return async function (res) { homeyGeroepen++; res.status = 200; }; } };
  const D = require('../server-delen/agenda-n8n.js')(S);
  agk['job-h'] = { kanaal: 'hoofd', knoppen: { uitvoeren: { stand: 'open', verloopt: Date.now() + 60000 } }, homey_flow: { flow: 'nacht' } };
  agk['job-a'] = { kanaal: 'hoofd', knoppen: { uitvoeren: { stand: 'open', verloopt: Date.now() + 60000 } } };
  const r1 = { _app: {} }; await D.appAgendaRoute({}, r1, {}, { vers_tot: 0 }, { kanaal: 'hoofd', job_id: 'job-h', knop: 'uitvoeren', keuze: 'ja' });
  assert.strictEqual(r1.status, 200); assert.strictEqual(homeyGeroepen, 1);
  const r2 = { _app: {} }; await D.appAgendaRoute({}, r2, {}, { vers_tot: 0 }, { kanaal: 'hoofd', job_id: 'job-a', knop: 'uitvoeren', keuze: 'ja' });
  assert.strictEqual(r2.status, 403); assert.ok(r2.obj.vers_nodig);
});
