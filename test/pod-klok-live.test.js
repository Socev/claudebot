'use strict';
// wv4601: de live-acties van de pod-klok in server.js (blok tussen "wv4601 (C71 stap a live" en het einde van PODKLOK_DOE) los in een vm,
// met nep-routes (fetch), nep-RPC's, nep-bericht en nep-box. Toetst dat elke klok precies de n8n-keten volgt.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const SRC = require(require('path').join(__dirname, 'server-bron.js')).plat();
const BEGIN = SRC.indexOf('// ── wv4601 (C71 stap a live');
const EIND = SRC.indexOf('};', SRC.indexOf('const PODKLOK_DOE = {')) + 2;
assert.ok(BEGIN > 0 && EIND > BEGIN, 'blok gevonden');
const BLOK = SRC.slice(BEGIN, EIND);

function opstelling(routes, rpc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-live-'));
  const st = { bewijs: [], calls: [], rpc: [], berichten: [], box: [], log: [], uitkomst: [], berichtStatus: 200, boxOk: true };
  const ctx = {
    require: require, path: path, fs: fs, __dirname: path.join(__dirname, '..'), KLOKKEN_DIR: dir, PORT: 9999, SECRET: 'geheim-proef',
    console: console, JSON: JSON, Date: Date, Math: Math, String: String, Number: Number, Object: Object, Array: Array, Promise: Promise, isNaN: isNaN, Error: Error,
    AbortSignal: { timeout: function () { return null; } },
    setTimeout: function (f) { f(); return 0; },   // wachttijden van bank/harvester/nieuwsbrief direct
    fetch: async function (url, o) {
      const pad = url.replace('http://127.0.0.1:9999', ''), body = o.body ? JSON.parse(o.body) : null;
      st.calls.push({ m: o.method, pad: pad, body: body });
      const h = routes[o.method + ' ' + pad];
      const r = typeof h === 'function' ? h(body, st) : h;
      if (!r) return { status: 404, text: async function () { return 'nee'; } };
      if (r.gooi) throw new Error(r.gooi);
      return { status: r.status, text: async function () { return typeof r.j === 'string' ? r.j : JSON.stringify(r.j); } };
    },
    appSbRpc: async function (fn, body) { st.rpc.push([fn, JSON.parse(JSON.stringify(body))]); const h = rpc[fn]; if (h && h.gooi) throw new Error(h.gooi); return typeof h === 'function' ? h(body) : h; },
    berichtIntern: async function (d) { st.berichten.push(JSON.parse(JSON.stringify(d))); return { status: st.berichtStatus, j: st.berichtStatus === 200 ? { ok: true, id: 'abcdefabcdefabcd' } : null }; },
    ovisBoxRij: function (t) { st.box.push(t); return st.boxOk; },
    schrijfLog: function (r) { st.log.push(r); }, nu: function () { return 'NU'; }, velden: function (o) { return JSON.stringify(o); }, logError: function () {},
    denkstand: { voor: function (soort) { return soort === 'controle' ? 'medium' : 'high'; } }, podKlok: { uitkomst: function (k, t, u) { st.uitkomst.push([k, u]); }, startBewijs: function (k, t) { st.bewijs.push(k); }, modus: function () { return {}; }, health: function () { return {}; } },
  };
  vm.createContext(ctx);
  vm.runInContext(BLOK + '\nthis.START = podKlokStart; this.N8N = PODKLOK_N8N; this.ACTIEF = podKlokN8nActief;', ctx);
  return { st: st, ctx: ctx, dir: dir };
}
const TICK = Date.parse('2026-12-07T09:01:00Z');

test('tikker: health/agents → result per afgeronde wv-job → tik met letterlijke invoer → /agent → gestart; box-regel zelf in de box', async function () {
  const recent = new Date(Date.now() - 600000).toISOString();
  const o = opstelling({
    'GET /health': { status: 200, j: { ok: true, rol: 'primair', agents: { lopend: 2, wachtrij_auto: 0 }, uitrol: { wacht: true, wacht_sinds: '2026-12-07T09:00:00Z' }, server: { echt: true } } },
    'GET /agents': { status: 200, j: { ok: true, agents: [{ job_id: 'aaaaaaaaaaaaaaaa', label: 'machinekamer:wv12 iets', status: 'done', ok: true, gestart: recent, geeindigd: recent, extra: 'weg' },
      { job_id: 'bbbbbbbbbbbbbbbb', label: 'socev: los', status: 'done', geeindigd: recent }] } },
    'POST /result': { status: 200, j: { found: true, done: true, ok: true, tussenstand: false } },
    'POST /agent': { status: 200, j: { job_id: 'cccccccccccccccc' } },
  }, {
    mk_werkvoorraad_tik: { start: true, id: 77, label: 'machinekamer:wv77 x', prompt: 'P', max_minuten: 60, soort: 'nacontrole', box_regel: '## [week] 2026-12-07 — rij\n- status: open' },
    mk_werkvoorraad_gestart: {}, mk_werkvoorraad_box_gemeld: {},
  });
  await o.ctx.START('werkvoorraad-tikker', TICK);
  const st = o.st;
  const res = st.calls.filter(function (c) { return c.pad === '/result'; });
  assert.deepStrictEqual(res.map(function (c) { return c.body.job_id; }), ['aaaaaaaaaaaaaaaa'], 'alleen wv-jobs');
  assert.strictEqual(res[0].body.secret, 'geheim-proef');
  const tik = st.rpc.find(function (r) { return r[0] === 'mk_werkvoorraad_tik'; })[1];
  assert.deepStrictEqual(tik.p_health, { lopend: 2, wachtrij_auto: 0, rol: 'primair', uitrol_wacht: true, uitrol_sinds: '2026-12-07T09:00:00.000Z' });
  assert.deepStrictEqual(Object.keys(tik.p_agents[0]), ['job_id', 'label', 'status', 'ok', 'gestart', 'geeindigd', 'rapport', 'eindcontrole', 'error']);
  assert.deepStrictEqual(tik.p_results, [{ job_id: 'aaaaaaaaaaaaaaaa', found: true, ok: true, error: null, tussenstand: false }]);
  const ag = st.calls.find(function (c) { return c.pad === '/agent'; }).body;
  assert.deepStrictEqual([ag.prompt, ag.label, ag.chat_id, ag.max_minuten, ag.effort, 'model' in ag], ['P', 'machinekamer:wv77 x', '40687', 60, 'medium', false]);
  assert.deepStrictEqual(st.rpc.find(function (r) { return r[0] === 'mk_werkvoorraad_gestart'; })[1], { p_id: 77, p_job_id: 'cccccccccccccccc' });
  assert.deepStrictEqual(st.rpc.find(function (r) { return r[0] === 'mk_werkvoorraad_denkstand'; })[1], { p_id: 77 });   // wv5265
  assert.strictEqual(st.box.length, 1); assert.match(st.box[0], /^\n## \[week\] 2026-12-07 — rij\n- status: open\n$/);
  assert.ok(st.rpc.some(function (r) { return r[0] === 'mk_werkvoorraad_box_gemeld'; }));
  assert.strictEqual(st.uitkomst[0][1].ok, true);
});
test('tikker: wegwerp → rol wegwerp en p_agents null; geen geldig /agents → p_agents null; /agent zonder job_id → startfout', async function () {
  const o = opstelling({
    'GET /health': { status: 200, j: { ok: true, rol: 'primair', agents: { lopend: 0 }, server: { echt: false } } },
    'GET /agents': { status: 200, j: { ok: true, agents: [] } },
    'POST /agent': { status: 409, j: { ok: false, fout: 'passief' } },
  }, { mk_werkvoorraad_tik: { start: true, id: 5, label: 'l', prompt: 'p', max_minuten: 30 }, mk_werkvoorraad_startfout: {} });
  await o.ctx.START('werkvoorraad-tikker', TICK);
  const tik = o.st.rpc[0][1];
  assert.strictEqual(tik.p_health.rol, 'wegwerp'); assert.strictEqual(tik.p_agents, null);
  assert.deepStrictEqual(o.st.rpc.filter(function (r) { return r[0] !== 'mk_werkvoorraad_denkstand'; })[1], ['mk_werkvoorraad_startfout', { p_id: 5, p_fout: JSON.stringify({ ok: false, fout: 'passief' }) }]);
  assert.strictEqual(o.st.uitkomst[0][1].ok, false, 'Codex r2 MOET 2: startfout = mislukte tik'); assert.match(o.st.uitkomst[0][1].fout, /startfout rij 5/);
  const p = opstelling({ 'GET /health': { gooi: 'weg' }, 'GET /agents': { status: 500, j: {} } }, { mk_werkvoorraad_tik: { start: false } });
  await p.ctx.START('werkvoorraad-tikker', TICK);
  assert.deepStrictEqual([p.st.rpc[0][1].p_health, p.st.rpc[0][1].p_agents], [null, null]);
});
test('wv5179 tikker: max-agents = alle plekken bezet, geen fout: rij via startfout terug op open, nooit een box-rij; een andere startfout wel', async function () {
  const rpc = { mk_werkvoorraad_tik: { start: true, id: 6, label: 'l', prompt: 'p', max_minuten: 30 }, mk_werkvoorraad_startfout: {} };
  const basis = { 'GET /health': { status: 200, j: {} }, 'GET /agents': { status: 200, j: {} } };
  const vol = { ok: false, error: 'max-agents', uitleg: 'Er lopen al 5 achtergrondagents (maximum 5); wacht tot er één klaar is.' };
  const o = opstelling({ ...basis, 'POST /agent': { status: 429, j: vol } }, rpc);
  for (let i = 0; i < 4; i++) await o.ctx.START('werkvoorraad-tikker', TICK);
  assert.strictEqual(o.st.box.length, 0);
  o.st.uitkomst.forEach(function (u) { assert.strictEqual(u[1].ok, true); assert.match(u[1].wat, /alle plekken bezet/); });
  assert.deepStrictEqual(o.st.rpc.filter(function (r) { return r[0] !== 'mk_werkvoorraad_denkstand'; })[1], ['mk_werkvoorraad_startfout', { p_id: 6, p_fout: JSON.stringify(vol).slice(0, 200) }]);
  const q = opstelling({ ...basis, 'POST /agent': { status: 429, j: vol } }, { ...rpc, mk_werkvoorraad_startfout: { gooi: 'http 503' } });
  await q.ctx.START('werkvoorraad-tikker', TICK); assert.strictEqual(q.st.uitkomst[0][1].ok, false, 'rij niet terug op open = wel een fout');
  const p = opstelling({ ...basis, 'POST /agent': { status: 500, j: { ok: false, error: 'spawn', uitleg: 'max-agents' } } }, rpc);
  for (let i = 0; i < 3; i++) await p.ctx.START('werkvoorraad-tikker', TICK);
  assert.strictEqual(p.st.uitkomst[0][1].ok, false); assert.strictEqual(p.st.box.length, 1);
});
test('fouten: tikker pas na 3 op rij één box-rij, niet nog eens; na een goede run opnieuw tellen (ook na herstart)', async function () {
  const routes = { 'GET /health': { status: 200, j: {} }, 'GET /agents': { status: 200, j: {} } };
  const rpc = { mk_werkvoorraad_tik: { gooi: 'rpc mk_werkvoorraad_tik http 503' } };
  const o = opstelling(routes, rpc);
  for (let i = 0; i < 2; i++) await o.ctx.START('werkvoorraad-tikker', TICK);
  assert.strictEqual(o.st.box.length, 0);
  await o.ctx.START('werkvoorraad-tikker', TICK);
  assert.strictEqual(o.st.box.length, 1); assert.match(o.st.box[0], /## \[pod-klok\] .* AI - Werkvoorraad-tikker faalt in de pod/); assert.match(o.st.box[0], /3 keer op rij/);
  // herstart (nieuwe vm, zelfde map): blijft stil
  const o2 = opstelling(routes, rpc); o2.ctx.KLOKKEN_DIR = o.dir;
  await o2.ctx.START('werkvoorraad-tikker', TICK); assert.strictEqual(o2.st.box.length, 0);
  rpc.mk_werkvoorraad_tik = { start: false };
  await o2.ctx.START('werkvoorraad-tikker', TICK);
  assert.ok(o2.st.log.some(function (r) { return /weer goed na 4/.test(r); }));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(o.dir, 'pod-klok-fouten.json'), 'utf8')), {});
});
test('ciso: claim → bericht dringend (eerste 3.900 tekens, knoppen) → pas dan gemeld; mislukt bericht = niet gemeld, geen noodbox', async function () {
  const lang = 'VRAAG AAN DAVID: mag x?\n' + 'a<b>&'.repeat(1000);
  const o = opstelling({}, { mk_ciso_bezorg_claim: [{ id: 9, tekst: lang }], mk_ciso_bundel_gemeld: {} });
  await o.ctx.START('ciso-bezorger', TICK);
  const b = o.st.berichten[0];
  assert.deepStrictEqual([b.kanaal, b.bron, b.klasse, b.knoppen, b.sleutel, b.tekst], ['machinekamer', 'ciso', 'dringend', true, 'ciso-bezorger:9', lang.slice(0, 3900)]);
  assert.deepStrictEqual(o.st.rpc[1], ['mk_ciso_bundel_gemeld', { p_id: 9 }]);
  const p = opstelling({}, { mk_ciso_bezorg_claim: [{ id: 9, tekst: 't' }] }); p.st.berichtStatus = 503;
  await p.ctx.START('ciso-bezorger', TICK);
  assert.ok(!p.st.rpc.some(function (r) { return r[0] === 'mk_ciso_bundel_gemeld'; }));
  assert.strictEqual(p.st.box.length, 0, 'drempel 2: eerste fout nog geen box');
  const q = opstelling({}, { mk_ciso_bezorg_claim: [] }); await q.ctx.START('ciso-bezorger', TICK);
  assert.strictEqual(q.st.berichten.length, 0); assert.strictEqual(q.st.uitkomst[0][1].ok, true);
});
test('quotumalarm: eerste run stil (staat zaaien), daarna één bericht per niveau per venster; 3× meting mislukt = één regel', async function () {
  const tank = { j: { ok: true, zeven_dagen: { benut: 0.93, reset: '2026-12-10T08:00:00Z', status: 'allowed_warning' } } };
  const o = opstelling({ 'GET /tank': function () { return { status: tank.j.ok ? 200 : 503, j: tank.j }; } }, {});
  await o.ctx.START('quotumalarm', TICK); assert.strictEqual(o.st.berichten.length, 0, 'eerste run: 93% gold al als gemeld');
  tank.j.zeven_dagen.benut = 1.0; await o.ctx.START('quotumalarm', TICK);
  assert.strictEqual(o.st.berichten.length, 1); assert.match(o.st.berichten[0].tekst, /weeklimiet van Claude is bereikt \(100%\)/);
  assert.deepStrictEqual([o.st.berichten[0].bron, o.st.berichten[0].klasse, o.st.berichten[0].kanaal], ['quotumalarm', 'dringend', 'machinekamer']);
  await o.ctx.START('quotumalarm', TICK); assert.strictEqual(o.st.berichten.length, 1, 'niet twee keer');
  tank.j.zeven_dagen = { benut: 0.91, reset: '2026-12-17T08:00:00Z', status: 'allowed' }; await o.ctx.START('quotumalarm', TICK);
  assert.strictEqual(o.st.berichten.length, 2, 'nieuw venster: 90 opnieuw');
  tank.j = { ok: false }; for (let i = 0; i < 4; i++) await o.ctx.START('quotumalarm', TICK);
  assert.strictEqual(o.st.berichten.length, 3); assert.match(o.st.berichten[2].tekst, /faalt al drie keer op rij/);
});
test('health-rapporten en facturen: 200/409 goed, anders fout; bank: start → uitkomst → hoofdregel naar het hoofdkanaal', async function () {
  const o = opstelling({ 'POST /health-rapporten': { status: 200, j: { ok: true, regel: 'GESTART (pid 4)' } }, 'POST /facturen-ronde': { status: 500, j: { fout: 'stuk' } },
    'POST /bank-ronde': { status: 202, j: { ok: true } }, 'POST /bank-ronde/uitkomst': { status: 200, j: { hoofd_regel: 'Toestemming ABN verlopen.' } } }, {});
  await o.ctx.START('health-rapporten', TICK); await o.ctx.START('facturen-ronde', TICK); await o.ctx.START('bank-ronde', TICK);
  assert.deepStrictEqual(o.st.uitkomst.map(function (u) { return u[0] + ':' + u[1].ok; }), ['health-rapporten:true', 'facturen-ronde:false', 'bank-ronde:true']);
  assert.match(o.st.uitkomst[1][1].fout, /pod antwoordde 500 "stuk"/);
  assert.strictEqual(o.st.box.length, 0, 'facturen drempel 3: eerste fout nog geen box');
  await o.ctx.START('facturen-ronde', TICK + 3600000); assert.strictEqual(o.st.box.length, 0, 'facturen: tweede fout nog geen box');
  await o.ctx.START('facturen-ronde', TICK + 7200000); assert.strictEqual(o.st.box.length, 1, 'facturen drempel 3: derde fout op rij = box-rij');
  assert.deepStrictEqual([o.st.berichten[0].kanaal, o.st.berichten[0].bron, o.st.berichten[0].tekst], ['hoofd', 'bank-ronde', 'Toestemming ABN verlopen.']);
  const p = opstelling({ 'POST /health-rapporten': { status: 409, j: { ok: false } } }, {}); await p.ctx.START('health-rapporten', TICK);
  assert.strictEqual(p.st.uitkomst[0][1].ok, true);
});
test('nieuwsbrief: pollen tot niet meer bezig, na 14× zelf "hangt"; harvester: regel naar machinekamer, start_ok bij 202/409', async function () {
  let n = 0;
  const o = opstelling({ 'POST /nieuwsbrief-ronde': { status: 202, j: {} }, 'POST /nieuwsbrief-ronde/uitkomst': function () { n++; return { status: 200, j: { bezig: true } }; } }, {});
  await o.ctx.START('nieuwsbrief-ronde', TICK);
  assert.strictEqual(n, 14); assert.deepStrictEqual([o.st.berichten[0].bron, o.st.berichten[0].tekst], ['nachtwerk', 'Nieuwsbrief-bloemlezing hangt (na 28 min nog bezig).']);
  let m = 0;
  const p = opstelling({ 'POST /harvester-ronde': { status: 409, j: {} }, 'POST /harvester-ronde/uitkomst': function () { m++; return { status: 200, j: m < 3 ? { bezig: true } : { bezig: false, regel: 'Drie nieuwe ideeën.' } }; } }, {});
  await p.ctx.START('harvester-ronde', TICK);
  assert.strictEqual(m, 3); assert.deepStrictEqual([p.st.berichten[0].bron, p.st.berichten[0].kanaal], ['harvester-ronde', 'machinekamer']);
  assert.deepStrictEqual([p.st.uitkomst[0][1].ok, p.st.uitkomst[0][1].start_ok], [true, true]);
  const q = opstelling({ 'POST /harvester-ronde': { status: 500, j: {} }, 'POST /harvester-ronde/uitkomst': { status: 200, j: { bezig: false } } }, {});
  await q.ctx.START('harvester-ronde', TICK); assert.strictEqual(q.st.uitkomst[0][1].start_ok, false);
  assert.strictEqual(q.st.uitkomst[0][1].ok, false, 'Codex r2 MOET 1: start 500 + lege uitkomst = fout'); assert.strictEqual(q.st.box.length, 1);
});
test('n8n-actief: onbekend tot gemeten; tweede start van dezelfde klok terwijl de eerste loopt = overgeslagen', async function () {
  const o = opstelling({}, {});
  assert.strictEqual(o.ctx.ACTIEF('x'), null);
  let los;
  const o2 = opstelling({ 'POST /facturen-ronde': function () { return { status: 200, j: {} }; } }, {});
  o2.ctx.fetch = function () { return new Promise(function (k) { los = k; }); };
  const a = o2.ctx.START('facturen-ronde', TICK);
  await o2.ctx.START('facturen-ronde', TICK + 3600000);
  assert.ok(o2.st.log.some(function (r) { return /overgeslagen: vorige start/.test(r); }));
  los({ status: 200, text: async function () { return '{}'; } }); await a;
  assert.strictEqual(o2.st.uitkomst.length, 1);
});

test('Codex MOET 1: n8n-meting telt alleen na de laatste schakelaarwijziging en hooguit 30 min', async function () {
  const o = opstelling({}, {});
  const pad = path.join(o.dir, 'pod-klok-modus.json');
  fs.writeFileSync(pad, '{}'); fs.utimesSync(pad, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  o.ctx.N8N.wf = { actief: false, op: Date.now() - 1000 };
  assert.strictEqual(o.ctx.ACTIEF('wf'), false);
  fs.writeFileSync(pad, '{"quotumalarm":"live"}');   // nieuwe zet: oude meting ongeldig
  assert.strictEqual(o.ctx.ACTIEF('wf'), null);
  o.ctx.N8N.wf = { actief: false, op: Date.now() + 5 };
  assert.strictEqual(o.ctx.ACTIEF('wf'), false);
  o.ctx.N8N.wf = { actief: false, op: Date.now() - 31 * 60000 }; fs.utimesSync(pad, new Date(Date.now() - 3600000), new Date(Date.now() - 3600000));
  assert.strictEqual(o.ctx.ACTIEF('wf'), null, 'ouder dan 30 min');
});
test('Codex MOET 2: startbewijs direct na een bevestigde rondestart, ook als het pollen daarna stuk gaat', async function () {
  const o = opstelling({ 'POST /harvester-ronde': { status: 202, j: {} }, 'POST /harvester-ronde/uitkomst': { gooi: 'verbinding weg' } }, {});
  await o.ctx.START('harvester-ronde', TICK);
  assert.deepStrictEqual(o.st.bewijs, ['harvester-ronde']);
  assert.deepStrictEqual([o.st.uitkomst[0][1].ok, o.st.uitkomst[0][1].start_ok], [false, true]);
  const p = opstelling({ 'POST /harvester-ronde': { status: 500, j: {} } }, {});
  await p.ctx.START('harvester-ronde', TICK); assert.deepStrictEqual(p.st.bewijs, []);
});
