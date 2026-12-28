'use strict';
// wv4912 — Homey: Socev zet lampen direct aan, uit of dimt op Davids vraag (POST /smal/homey/lamp). Verzonnen namen en ruimten.
// Unit: lampOpdracht (onbekend apparaat, slot/laadpaal, andere capability, > 10 lampen, zone-omzetting met subzones, buitenlamp niet in een
// zone, dim-omrekening), lampToets in verzoekToets (in een vm met modus). Kind direct aangeroepen met een verboden lamp: geen enkel verzoek.
// Route: homey.js pod(S) met het echte kindproces tegen een nep-Athom op 127.0.0.1: registerrij afwezig/uit = 403 uit, zet + teruglezen,
// dim op een lamp zonder dim = 400 zonder schrijven, fout per lamp, geen antwoord, trage lamp (alleen opnieuw lezen), log 0600.
// Bedrading: smalRoute (Socev-sleutel zonder beurt = 403, beurtpas = 403, beurt van David en machinekamer door), SMAL_GRENS.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { spawn } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'homey.js');
const H = require(SCRIPT);
const KEUKEN = '99b2d5b5-a749-42a1-aa1c-561cc8b07a2e', WAND = '4070a706-2152-4c26-8f8b-ed6ff1385648', KERST = '60937236-3136-4905-850b-5db6066c7787';
const BUITEN = '2fdac91c-45d2-488b-995f-e83f3a58ba2e', GANG = 'b89132e9-ac50-4d4f-a868-d8a03e4db711';
const SLOT = '24d4eb6b-0000-4000-8000-000000000000', LAADPAAL = '569b0ee1-bda5-4342-b92d-dcfdc3c50ffb';
// Verzonnen namen; ruimten: de eerste 14 beneden (verdeeld over vijf ruimten), daarna boven en zolder.
const RUIMTEN = ['Begane grond > Woonkamer', 'Begane grond > Eetkamer', 'Begane grond > Keuken', 'Begane grond > WC', 'Begane grond > Gang'];
function namenMaak() {
  const a = {};
  H.LAMP_APPARATEN.filter(function (id) { return id !== BUITEN; }).forEach(function (id, i) {
    a[id] = { naam: 'Proeflamp ' + (i + 1), ruimte: i < 14 ? RUIMTEN[i % 5] : i < 22 ? 'Eerste verdieping > Kamer ' + (i % 3) : 'Zolder' };
  });
  a[KEUKEN] = { naam: 'Dimmer keuken', ruimte: 'Begane grond > Keuken' };
  a[WAND] = { naam: 'Lamp wand', ruimte: 'Begane grond > Woonkamer' };
  a[KERST] = { naam: 'Kerstboom', ruimte: 'Begane grond > Woonkamer' };
  a[GANG] = { naam: 'Lamp Gang', ruimte: 'Begane grond > Gang' };
  return a;
}
const BENEDEN = Object.keys(namenMaak()).filter(function (id) { return /^Begane grond/.test(namenMaak()[id].ruimte); }).length;
const NAMEN = (function () { const n = namenMaak(), o = {}; Object.keys(n).forEach(function (k) { o[k] = n[k]; }); o[BUITEN] = { naam: 'Lamp Buiten', ruimte: 'Buiten' }; return o; })();

// ── 1. lampOpdracht ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('lampOpdracht: aan, uit, dim (procent → 0..1), dim > 0 zet ook aan, dim 0 alleen dim', function () {
  const o = H.lampOpdracht('zet', [{ apparaat: 'dimmer keuken', dim: 30 }, { apparaat: WAND, aan: true }, { apparaat: 'Kerstboom', aan: false }, { apparaat: GANG, dim: 0 }], NAMEN);
  assert.ok(typeof o === 'object', o);
  assert.deepStrictEqual(o.state, { [KEUKEN]: { dim: 0.3, onoff: true }, [WAND]: { onoff: true }, [KERST]: { onoff: false }, [GANG]: { dim: 0 } });
  assert.deepStrictEqual(H.lampOpdracht('zet', [{ apparaat: KEUKEN, aan: true, dim: 55.4 }], NAMEN).state, { [KEUKEN]: { onoff: true, dim: 0.55 } });
  assert.deepStrictEqual(H.lampOpdracht('zet', [{ apparaat: 'buitenlamp', aan: true }], NAMEN).state, { [BUITEN]: { onoff: true } });
});
test('lampOpdracht: onbekend apparaat, slot, laadpaal, andere capability, verkeerde waarden = foutzin', function () {
  const f = function (l, soort) { const r = H.lampOpdracht(soort || 'zet', l, NAMEN); assert.strictEqual(typeof r, 'string', JSON.stringify(l)); return r; };
  assert.match(f([{ apparaat: 'Slaapmodus', aan: true }]), /onbekende lamp/);
  assert.match(f([{ apparaat: SLOT, aan: false }]), /onbekende lamp/);
  assert.match(f([{ apparaat: LAADPAAL, aan: true }]), /nooit slot, laadpaal/);
  assert.match(f([{ apparaat: KEUKEN, kleur: 'rood' }]), /alleen de velden/);
  assert.match(f([{ apparaat: KEUKEN, light_hue: 0.5 }]), /alleen de velden/);
  assert.match(f([{ apparaat: KEUKEN }]), /aan .*dim/);
  assert.match(f([{ apparaat: KEUKEN, aan: 'ja' }]), /true of false/);
  assert.match(f([{ apparaat: KEUKEN, dim: 101 }]), /0 tot en met 100/);
  assert.match(f([{ apparaat: KEUKEN, dim: '30' }]), /0 tot en met 100/);
  assert.match(f([{ apparaat: KEUKEN, aan: false, dim: 30 }]), /uit met een dimstand/);
  assert.match(f([{ apparaat: KEUKEN, zone: 'Keuken', aan: true }]), /precies één/);
  assert.match(f([{ zone: 'Voortuin', aan: true }]), /onbekende zone/);
  assert.match(f([{ apparaat: KEUKEN, aan: true }, { apparaat: 'Dimmer keuken', aan: false }]), /andere stand/);
  assert.match(f([]), /1 tot en met 10/);
  assert.match(f('alles'), /1 tot en met 10/);
  assert.match(f([{ apparaat: KEUKEN, aan: true }], 'schakel'), /lees of zet/);
  assert.match(f([{ apparaat: KEUKEN, aan: true }], 'lees'), /alleen de velden apparaat, zone/);
  const dubbel = Object.assign({}, NAMEN, { [WAND]: { naam: 'Dimmer keuken', ruimte: 'Begane grond > Woonkamer' } });
  assert.match(H.lampOpdracht('zet', [{ apparaat: 'Dimmer keuken', aan: true }], dubbel), /gebruik het id/);
});
test('lampOpdracht: > 10 lampen geweigerd (ook via een zone), zelfde lamp twee keer met dezelfde stand telt één keer', function () {
  const elf = H.LAMP_APPARATEN.slice(0, 11).map(function (id) { return { apparaat: id, aan: true }; });
  assert.match(H.lampOpdracht('zet', elf, NAMEN), /1 tot en met 10 regels/);
  assert.match(H.lampOpdracht('zet', [{ zone: 'Begane grond', aan: true }], NAMEN), new RegExp('hooguit 10 lampen per opdracht \\(dit zijn er ' + BENEDEN + '\\); splits per ruimte'));
  const o = H.lampOpdracht('zet', [{ zone: 'Keuken', aan: true }, { apparaat: KEUKEN, aan: true }], NAMEN);
  assert.ok(typeof o === 'object' && o.ids.indexOf(KEUKEN) >= 0 && o.ids.filter(function (x) { return x === KEUKEN; }).length === 1);
});
test('lampOpdracht: zone (naam of id) → lampen in die zone en subzones; buitenlamp nooit via een zone', function () {
  const wk = H.lampOpdracht('zet', [{ zone: 'woonkamer', aan: true }], NAMEN);
  assert.ok(wk.ids.indexOf(WAND) >= 0 && wk.ids.indexOf(KERST) >= 0 && wk.ids.indexOf(KEUKEN) < 0);
  assert.ok(wk.ids.every(function (id) { return /Woonkamer/.test(NAMEN[id].ruimte); }));
  const id = H.lampOpdracht('zet', [{ zone: '9eb2975d-49ea-4033-8db0-105a3e982117', aan: true }], NAMEN);
  assert.deepStrictEqual(id.ids, wk.ids);
  const beneden = H.lampOpdracht('lees', [{ zone: 'Begane grond' }], NAMEN);
  assert.ok(BENEDEN > 10); assert.strictEqual(beneden.ids.length, BENEDEN);
  assert.ok(beneden.ids.indexOf(BUITEN) < 0 && beneden.ids.indexOf(GANG) >= 0);
  assert.strictEqual(H.lampOpdracht('lees', [{ zone: 'Zolder' }], NAMEN).ids.length, Object.keys(NAMEN).filter(function (id) { return /^Zolder/.test(NAMEN[id].ruimte); }).length);
  assert.strictEqual(H.lampOpdracht('lees', undefined, NAMEN).ids.length, 30);
  assert.strictEqual(H.LAMP_APPARATEN.length, 30);
  assert.ok(H.LAMP_APPARATEN.indexOf(BUITEN) >= 0 && H.LAMP_APPARATEN.indexOf(LAADPAAL) < 0);
});

// ── 2. lampToets in verzoekToets ──────────────────────────────────────────────────────────────────────────────────────────
test('verzoekToets: lamptools alleen in een lamp-opdracht; set alleen in lamp-zet, alleen lijst + onoff/dim, hooguit 10', function () {
  const call = function (name, args) { return { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: name, arguments: args } }; };
  const set = function (state) { return call('set_devices_capabilities_values', { state: state }); };
  const U = 'https://mcp.athom.com/';
  assert.throws(function () { H.verzoekToets('POST', U, call('get_device', { deviceId: KEUKEN })); });   // zonder modus
  assert.throws(function () { H.verzoekToets('POST', U, set({ [KEUKEN]: { onoff: true } })); });
  const ctx = { require: require, module: { exports: {} }, exports: {}, process: { env: {}, pid: process.pid }, Buffer: Buffer, console: console, URL: URL, URLSearchParams: URLSearchParams, setTimeout: setTimeout, AbortSignal: AbortSignal, Intl: Intl, fetch: function () { throw new Error('geen netwerk'); } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SCRIPT, 'utf8').replace("if (require.main === module) {", "if (false) {") + '\n;this.zet = function (m) { lampModus = m; }; this.vtJ = function (m, u, j) { return verzoekToets(m, u, JSON.parse(j)); };', ctx);
  const vt = function (rpc) { return ctx.vtJ('POST', U, JSON.stringify(rpc)); };
  ctx.zet('lees');
  assert.ok(vt(call('get_device', { deviceId: KEUKEN })));
  assert.ok(vt(call('get_device', { deviceId: BUITEN })));
  assert.throws(function () { vt(call('get_device', { deviceId: LAADPAAL })); }, /lijst/);
  assert.throws(function () { vt(call('get_device', { deviceId: KEUKEN, homeyId: 'x' })); }, /lijst/);
  assert.throws(function () { vt(set({ [KEUKEN]: { onoff: true } })); }, /lamp-zet/);
  ctx.zet('zet');
  assert.ok(vt(set({ [KEUKEN]: { onoff: true, dim: 0.3 }, [BUITEN]: { onoff: false } })));
  assert.throws(function () { vt(set({ [LAADPAAL]: { onoff: true } })); }, /lamplijst/);
  assert.throws(function () { vt(set({ [SLOT]: { onoff: false } })); }, /lamplijst/);
  assert.throws(function () { vt(set({ [KEUKEN]: { light_hue: 0.2 } })); }, /onoff en dim/);
  assert.throws(function () { vt(set({ [KEUKEN]: { dim: 30 } })); }, /dim 0 tot en met 1/);
  assert.throws(function () { vt(set({ [KEUKEN]: { onoff: 'true' } })); }, /true of false/);
  assert.throws(function () { vt(set({ [KEUKEN]: {} })); }, /ongeldige/);
  assert.throws(function () { vt(call('set_devices_capabilities_values', { state: { [KEUKEN]: { onoff: true } }, homeyId: 'x' })); }, /argumentvorm/);
  const elf = {}; H.LAMP_APPARATEN.slice(0, 11).forEach(function (id) { elf[id] = { onoff: true }; });
  assert.throws(function () { vt(set(elf)); }, /1 tot en met 10/);
  // andere schrijftools blijven dicht, ook in lamp-zet
  for (const t of ['set_device_capability_value', 'start_flow', 'set_mood', 'update_variable', 'run_flow_card_action', 'rename_device']) assert.throws(function () { vt(call(t, {})); }, t);
  assert.ok(vt(call('list_devices', {})));   // de gewone leeslijst blijft
});

// ── 3. nep-Athom ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// nep.lampen[id] = {onoff, dim|null}; dim null = geen dim. gedrag bij set: 'normaal' | 'fout' (error bij de eerste lamp, niets toegepast)
// | 'zwijgen' (toegepast, verbinding dicht) | 'traag' (pas na de eerste teruglezing toegepast) | 'weigeren' (JSON-RPC-fout).
const nep = { lampen: {}, gets: {}, gedrag: 'normaal', sets: 0, verzoeken: 0, laatste: null, uitgesteld: null };
let server;
function sse(j) { return 'event: message\ndata: ' + JSON.stringify(j) + '\n\n'; }
function toepas(state) { Object.keys(state).forEach(function (id) { Object.assign(nep.lampen[id], state[id]); }); }
test.before(async function () {
  server = http.createServer(function (req, res) {
    let b = ''; req.on('data', function (c) { b += c; });
    req.on('end', function () {
      nep.verzoeken++;
      if (req.url === '/oauth2/token') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ access_token: 'access-' + crypto.randomBytes(8).toString('hex'), expires_in: 3600 })); }
      const m = JSON.parse(b);
      if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
      const ok = function (result) { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'sessie-1' }); res.end(sse({ jsonrpc: '2.0', id: m.id, result: result })); };
      if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', serverInfo: { name: 'nep' } });
      const p = m.params || {}, a = p.arguments || {};
      if (p.name === 'get_device') {
        nep.gets[a.deviceId] = (nep.gets[a.deviceId] || 0) + 1;
        if (nep.uitgesteld) { if (nep.uitgesteld.wacht > 0) nep.uitgesteld.wacht--; else { toepas(nep.uitgesteld.state); nep.uitgesteld = null; } }   // traag: eerste teruglezing nog oud
        const l = nep.lampen[a.deviceId];
        if (!l) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end(sse({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'onbekend' } })); }
        const caps = { onoff: { type: 'boolean', getable: true, setable: true } };
        if (l.dim !== null) caps.dim = { type: 'number', getable: true, setable: true, min: 0, max: 1 };
        return ok({ structuredContent: { device: { id: a.deviceId, name: 'Nep ' + a.deviceId.slice(0, 4), type: 'light', zoneId: null, state: { onoff: l.onoff, dim: l.dim }, capabilities: caps, available: true, unavailableMessage: null } } });
      }
      if (p.name === 'set_devices_capabilities_values') {
        nep.sets++; nep.laatste = a;
        const g = nep.gedrag, result = {};
        if (g === 'weigeren') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end(sse({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'nee' } })); }
        if (g === 'traag') { nep.uitgesteld = { wacht: Object.keys(a.state).length, state: JSON.parse(JSON.stringify(a.state)) }; }
        else if (g === 'fout') {
          const ids = Object.keys(a.state);
          ids.forEach(function (id, i) { result[id] = {}; Object.keys(a.state[id]).forEach(function (k) { result[id][k] = i === 0 ? { error: 'device unavailable' } : { value: a.state[id][k] }; }); if (i) Object.assign(nep.lampen[id], a.state[id]); });
        } else toepas(a.state);
        if (g === 'zwijgen') return req.socket.destroy();
        Object.keys(a.state).forEach(function (id) { if (!result[id]) { result[id] = {}; Object.keys(a.state[id]).forEach(function (k) { result[id][k] = { value: a.state[id][k] }; }); } });
        return ok({ structuredContent: { result: result } });
      }
      res.writeHead(400); res.end();
    });
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  process.env.HOMEY_BASIS = 'http://127.0.0.1:' + server.address().port;
  process.env.HOMEY_PAUZE_MS = '0';
});
test.after(function () { server.close(); });

function opzet(o) {
  o = o || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homey-lamp-'));
  fs.mkdirSync(path.join(dir, 'socev-flows'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'socev-flows', 'namen.json'), JSON.stringify({ gemeten: 'toets', apparaten: namenMaak() }));
  fs.writeFileSync(path.join(dir, 'gekoppeld.json'), '{}');
  const reg = path.join(dir, 'toestemmingen.json');
  if (o.register !== 'afwezig') fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'homey-socev-flows', status: 'aan' }].concat(o.register === 'geen-rij' ? [] : [{ id: 'homey-lampen-direct', status: o.register || 'aan' }]) }));
  process.env.HOMEY_REGISTER = reg;
  nep.lampen = {}; nep.gets = {}; nep.gedrag = 'normaal'; nep.sets = 0; nep.verzoeken = 0; nep.laatste = null; nep.uitgesteld = null;
  H.LAMP_APPARATEN.forEach(function (id) { nep.lampen[id] = { onoff: false, dim: [WAND, KERST, GANG, BUITEN].indexOf(id) >= 0 ? null : 0 }; });
  const log = [];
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
  };
  return { dir: dir, P: H.pod(S), log: log, reg: reg };
}
const zet = function (o, lampen) { return o.P.homeyLampSmal({ opdracht: 'zet', beurt: 'beurt-proef', lampen: lampen }, { mk: false }); };

test('registerrij afwezig, zonder rij of uit: zet = 403 uit, geen verzoek naar Homey; lees mag', async function () {
  for (const r of ['afwezig', 'geen-rij', 'uit']) {
    const o = opzet({ register: r });
    const u = await zet(o, [{ apparaat: KEUKEN, aan: true }]);
    assert.strictEqual(u.status, 403, r);
    assert.strictEqual(u.j.uit, true);
    assert.match(u.j.fout, /Ja op de kaart/);
    assert.strictEqual(nep.verzoeken, 0, r);
  }
  const o = opzet({ register: 'uit' });
  const l = await o.P.homeyLampSmal({ opdracht: 'lees', lampen: [{ zone: 'Keuken' }] }, { mk: false });
  assert.strictEqual(l.status, 200);
  assert.strictEqual(nep.sets, 0);
});
test('zet: één schrijfactie, teruggelezen stand per lamp, log 0600 in lamp-log.jsonl', async function () {
  const o = opzet();
  const u = await zet(o, [{ apparaat: 'Dimmer keuken', dim: 30 }, { apparaat: 'buitenlamp', aan: true }, { apparaat: WAND, aan: true }]);
  assert.strictEqual(u.status, 200, JSON.stringify(u.j));
  assert.strictEqual(u.j.alle_gelukt, true);
  assert.strictEqual(nep.sets, 1);
  assert.deepStrictEqual(nep.laatste, { state: { [KEUKEN]: { dim: 0.3, onoff: true }, [BUITEN]: { onoff: true }, [WAND]: { onoff: true } } });
  const k = u.j.lampen.find(function (l) { return l.id === KEUKEN; });
  assert.deepStrictEqual([k.aan, k.dim, k.gelukt, k.ruimte], [true, 30, true, 'Begane grond > Keuken']);
  assert.strictEqual(u.j.lampen.find(function (l) { return l.id === BUITEN; }).aan, true);
  const lp = path.join(o.dir, 'lamp-log.jsonl');
  assert.strictEqual(fs.statSync(lp).mode & 0o777, 0o600);
  const r = JSON.parse(fs.readFileSync(lp, 'utf8').trim());
  assert.strictEqual(r.uitkomst, 'gelukt'); assert.strictEqual(r.beurt, 'beurt-proef'); assert.strictEqual(r.lampen.length, 3);
});
test('dim op een lamp zonder dim: 400 met de naam, niets geschreven', async function () {
  const o = opzet();
  const u = await zet(o, [{ apparaat: KEUKEN, dim: 40 }, { apparaat: 'Lamp wand', dim: 50 }]);
  assert.strictEqual(u.status, 400);
  assert.match(u.j.fout, /kan dit niet: Nep 4070/);
  assert.strictEqual(nep.sets, 0);
  assert.strictEqual(nep.lampen[KEUKEN].onoff, false);
});
test('fout bij één lamp: die lamp gelukt false met de fout, de rest gelukt; niet opnieuw geschreven', async function () {
  const o = opzet();
  nep.gedrag = 'fout';
  const u = await zet(o, [{ apparaat: KEUKEN, aan: true }, { apparaat: GANG, aan: true }]);
  assert.strictEqual(u.status, 200);
  assert.strictEqual(u.j.alle_gelukt, false);
  const k = u.j.lampen.find(function (l) { return l.id === KEUKEN; }), g = u.j.lampen.find(function (l) { return l.id === GANG; });
  assert.deepStrictEqual([k.gelukt, k.aan], [false, false]); assert.match(k.fout, /unavailable/);
  assert.deepStrictEqual([g.gelukt, g.aan], [true, true]);
  assert.strictEqual(nep.sets, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(o.dir, 'lamp-log.jsonl'), 'utf8').trim()).uitkomst, 'deels');
});
test('geen antwoord op het schrijven: toch teruglezen (antwoord geen), weigering: antwoord geweigerd; nooit tweede schrijfactie', async function () {
  let o = opzet();
  nep.gedrag = 'zwijgen';
  let u = await zet(o, [{ apparaat: KEUKEN, aan: true }]);
  assert.strictEqual(u.status, 200, JSON.stringify(u.j));
  assert.strictEqual(u.j.antwoord, 'geen'); assert.strictEqual(u.j.alle_gelukt, true); assert.strictEqual(nep.sets, 1);
  o = opzet();
  nep.gedrag = 'weigeren';
  u = await zet(o, [{ apparaat: KEUKEN, aan: true }]);
  assert.strictEqual(u.j.antwoord, 'geweigerd'); assert.strictEqual(u.j.alle_gelukt, false); assert.strictEqual(nep.sets, 1);
});
test('trage lamp: eerste teruglezing nog oud, tweede lezing goed; één schrijfactie', async function () {
  const o = opzet();
  nep.gedrag = 'traag';
  const u = await zet(o, [{ apparaat: KEUKEN, aan: true }]);
  assert.strictEqual(u.j.alle_gelukt, true, JSON.stringify(u.j));
  assert.strictEqual(nep.sets, 1);
  assert.strictEqual(nep.gets[KEUKEN], 3, 'vooraf, eerste teruglezing (oud), tweede teruglezing (nieuw)');
});
test('lees: alle 30 lampen met aan, dim (procent), kan_dimmen; zonder schrijven', async function () {
  const o = opzet();
  nep.lampen[KEUKEN] = { onoff: true, dim: 0.42 };
  const u = await o.P.homeyLampSmal({ opdracht: 'lees' }, { mk: false });
  assert.strictEqual(u.status, 200);
  assert.strictEqual(u.j.lampen.length, 30);
  const k = u.j.lampen.find(function (l) { return l.id === KEUKEN; }), w = u.j.lampen.find(function (l) { return l.id === WAND; });
  assert.deepStrictEqual([k.aan, k.dim, k.kan_dimmen], [true, 42, true]);
  assert.deepStrictEqual([w.dim, w.kan_dimmen], [null, false]);
  assert.strictEqual(u.j.lampen.find(function (l) { return l.id === BUITEN; }).ruimte, 'Buiten (in Homey zone Gang)');
  assert.strictEqual(nep.sets, 0);
});
test('route: foute invoer 400 zonder Homey, onbekende opdracht 400', async function () {
  const o = opzet();
  assert.strictEqual((await zet(o, [{ apparaat: LAADPAAL, aan: true }])).status, 400);
  assert.strictEqual((await zet(o, [{ zone: 'Begane grond', aan: true }])).status, 400);
  assert.strictEqual((await o.P.homeyLampSmal({ opdracht: 'flow' }, { mk: false })).status, 400);
  assert.strictEqual(nep.verzoeken, 0);
});
test('kind direct aangeroepen met een verboden lamp of capability: weigert vóór elk verzoek aan Homey', async function () {
  const o = opzet();
  const kind = function (opdracht, invoer) {
    return new Promise(function (klaar) {
      const k = spawn(process.execPath, [SCRIPT, opdracht], { env: { PATH: process.env.PATH, HOMEY_DIR: o.dir, HOMEY_BASIS: process.env.HOMEY_BASIS, HOMEY_PAUZE_MS: '0' } });
      let out = ''; k.stdout.on('data', function (c) { out += c; });
      k.on('close', function () { klaar(JSON.parse(out.trim().split('\n').pop())); });
      k.stdin.end(JSON.stringify(invoer));
    });
  };
  const tok = 'access-proef-1234567890';
  for (const st of [{ [LAADPAAL]: { onoff: true } }, { [KEUKEN]: { light_hue: 0.1 } }, { [KEUKEN]: { dim: 2 } }, {}]) {
    const r = await kind('lamp-zet', { access: tok, zet: st });
    assert.strictEqual(r.ok, false, JSON.stringify(st)); assert.strictEqual(r.reden, 'invoer');
  }
  const r = await kind('lamp-lees', { access: tok, lampen: [SLOT] });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(nep.verzoeken, 0);
  assert.strictEqual(nep.sets, 0);
});

// ── 4. bedrading ──────────────────────────────────────────────────────────────────────────────────────────────────────────
test('smalRoute homey/lamp: Socev zonder beurt van David 403, beurtpas 403, beurt van David en machinekamer door', async function () {
  const gezien = [];
  const jobs = { 'beurt-david-1': { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } }, 'beurt-nacht-1': { status: 'running', app: { kanaal: 'hoofd', soort: 'heartbeat' } } };
  const S = new Proxy({
    podMap: path.join(__dirname, '..'), require, path, crypto, jobs,
    SMAL_GRENS: { 'homey/lamp': 30 }, SMAL_ALLEEN_PAS: new Set(), smalTellers: {},
    readBody: (req, cb) => cb(req.body), reqPath: (req) => req.url,
    smalSleutelOk: (s) => s === 'socev-nep' || s === 'mk-nep', socevAgentSleutelOk: (s) => s === 'socev-nep',
    beurtpasRoutes: (s) => (s === 'pas-nep' ? { sessie: 'p1', routes: ['homey/lamp'] } : null),
    schrijfLog: () => {}, velden: (o) => JSON.stringify(o), logError: () => {}, nu: () => 'NU',
    HOMEY_POD: { homeyLampSmal: async (d, wie) => { gezien.push(wie.mk ? 'mk' : 'socev'); return { status: 200, j: { ok: true } }; } },
  }, { get: (o, k) => (k in o ? o[k] : undefined), has: () => true });
  const d = require(path.join(__dirname, '..', 'server-delen', 'smal-state-smal-sync.js'))(S);
  const vraag = (body) => new Promise((ok) => { const res = { writeHead(st) { this.st = st; }, end(b) { ok({ st: this.st, j: JSON.parse(b) }); } };
    d.smalRoute({ url: '/smal/homey/lamp', body }, res); });
  assert.strictEqual((await vraag({ secret: 'socev-nep', opdracht: 'zet', lampen: [] })).st, 403);
  assert.strictEqual((await vraag({ secret: 'socev-nep', beurt: 'beurt-nacht-1', opdracht: 'zet' })).st, 403);
  assert.strictEqual((await vraag({ secret: 'socev-nep', beurt: 'bestaat-niet', opdracht: 'lees' })).st, 403);
  assert.strictEqual((await vraag({ secret: 'pas-nep', beurt: 'beurt-david-1', opdracht: 'zet' })).st, 403);
  assert.strictEqual((await vraag({ secret: 'fout', beurt: 'beurt-david-1' })).st, 401);
  assert.deepStrictEqual(gezien, []);
  assert.strictEqual((await vraag({ secret: 'socev-nep', beurt: 'beurt-david-1', opdracht: 'zet' })).st, 200);
  assert.strictEqual((await vraag({ secret: 'mk-nep', opdracht: 'lees' })).st, 200);
  assert.deepStrictEqual(gezien, ['socev', 'mk']);
});
// wv5297: Davids Ja (of getypte Anders) op een lampvraag telt ook; alleen voor de lampen
test('homey/lamp na een knop: Ja of Anders op een lampvraag door; Nee, andere vraag, kaart en ander kanaal 403; publiceren en flows blijven dicht', async function () {
  const V = 'Zal ik de lampen beneden nu uitzetten, inclusief de kerstboom?';
  const j = (app, rest) => Object.assign({ status: 'running', app: Object.assign({ kanaal: 'hoofd', soort: 'knop', knop: { keuze: 'ja', vraag: V } }, app) }, rest);
  const jobs = { 'ja-lamp': j(), 'ja-licht': j({ knop: { keuze: 'ja', vraag: 'Zal ik het licht in de keuken aandoen?' } }), 'ja-buitenlamp': j({ knop: { keuze: 'ja', vraag: 'Buitenlamp uit?' } }),
    'anders-lamp': j({ anders: 'alleen de keuken', knop: { keuze: 'anders', vraag: V } }), 'anders-lampwoord': j({ anders: 'nee, doe de lampen uit', knop: { keuze: 'anders', vraag: 'Zal ik afsluiten?' } }),
    'nee-lamp': j({ knop: undefined }), 'nee-lamp2': j({ knop: { keuze: 'nee', vraag: V } }), 'eigen-lamp': j({ knop: { keuze: 'eigen', vraag: V } }),
    'ja-mail': j({ knop: { keuze: 'ja', vraag: 'Zal ik dit verder toelichten in een verplichte mail?' } }), 'ja-kaart': j({ knop: undefined, tekst: '✓ Ja — op de vraag: ' + V }),
    'ja-mk': j({ kanaal: 'machinekamer' }), 'ja-zelf': j({ zelf: true }), 'ja-klaar': j({}, { status: 'done' }), 'ja-agent': j({}, { agent: true }), 'ja-rapport': j({}, { agent_job: 'a'.repeat(16) }),
    'nacht-lamp': j({ soort: 'heartbeat' }), 'anders-leeg': j({ knop: { keuze: 'anders', vraag: V } }) };
  const S = new Proxy({
    podMap: path.join(__dirname, '..'), require, path, crypto, jobs, agentsReg: {}, rolPrimair: () => true, docsDelen: { socevPubliceer: async () => ({ status: 200, j: { ok: true } }) },
    SMAL_GRENS: { 'homey/lamp': 100, 'homey/flow': 100 }, SMAL_ALLEEN_PAS: new Set(), smalTellers: {}, readBody: (req, cb) => cb(req.body), reqPath: (req) => req.url,
    smalSleutelOk: (s) => s === 'socev-nep', socevAgentSleutelOk: (s) => s === 'socev-nep', beurtpasRoutes: () => null,
    schrijfLog: () => {}, velden: (o) => JSON.stringify(o), logError: () => {}, nu: () => 'NU',
    HOMEY_POD: { homeyLampSmal: async () => ({ status: 200, j: { ok: true } }), homeyFlowSmal: async () => ({ status: 200, j: { ok: true } }) },
  }, { get: (o, k) => (k in o ? o[k] : undefined), has: () => true });
  const d = require(path.join(__dirname, '..', 'server-delen', 'smal-state-smal-sync.js'))(S);
  const vraag = (url, body) => new Promise((ok) => { const res = { writeHead(st) { this.st = st; }, end() { ok(this.st); } }; d.smalRoute({ url, body }, res); });
  const door = ['ja-lamp', 'ja-licht', 'ja-buitenlamp', 'anders-lamp', 'anders-lampwoord'];
  for (const b of Object.keys(jobs)) {
    assert.strictEqual(await vraag('/smal/homey/lamp', { secret: 'socev-nep', beurt: b, opdracht: 'zet' }), door.includes(b) ? 200 : 403, b);
    assert.strictEqual(await vraag('/smal/homey/flow', { secret: 'socev-nep', beurt: b, opdracht: 'voorstel' }), 403, 'flow ' + b);
    assert.strictEqual(d.publiceerBeurtVanDavid(b), false, 'publiceren ' + b);
  }
});
test('appKnop geeft de knop alleen mee bij Ja of Anders zonder kaart, appStartBeurt alleen bij soort knop', function () {
  const src = require(path.join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /knop: !kaart && vb && \(keuze === 'ja' \|\| keuze === 'anders'\) \? \{ keuze: keuze, vraag: vb\.tekst \} : undefined,/);
  assert.match(src, /knop: meta\.soort === 'knop' && meta\.knop \? meta\.knop : undefined,/);
});
test('server.js: SMAL_GRENS homey/lamp 30, niet alleen-pas', function () {
  const src = require(path.join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /^const SMAL_GRENS = \{[^\n]*'homey\/lamp': 30[ ,}]/m);
  assert.doesNotMatch(src, /SMAL_ALLEEN_PAS = new Set\([^)]*'homey\/lamp'/);
});
