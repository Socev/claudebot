'use strict';
// wv5127: de twee nachtketenstappen van De straat (ml-straat-nacht.js). Zonder netwerk en zonder echte ronde.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const M = require('../ml-straat-nacht.js');
const map = fs.mkdtempSync(path.join(os.tmpdir(), 'mlstraat-')), script = path.join(map, 'nacht.py'), ctx = { datum: '2026-12-26' };
test.after(() => fs.rmSync(map, { recursive: true, force: true }));
const zet = (o) => fs.writeFileSync(path.join(map, 'uitslag.json'), typeof o === 'string' ? o : JSON.stringify(o));
test('zonder script: niets te doen', async () => { const m = M.maak({ script, map }); assert.equal((await m.start()).al_gedaan, true); assert.equal((await m.uitslag(ctx)).al_gedaan, true); });
test('start: los proces, meteen klaar; niet te starten = fout', async () => {
  fs.writeFileSync(script, ''); let g = null, los = false;
  const m = M.maak({ script, map, spawn: (...a) => { g = a; const k = new EventEmitter(); k.unref = () => { los = true; }; setImmediate(() => k.emit('spawn')); return k; } });
  assert.deepEqual(await m.start(), { ok: true, detail: { gestart: true } }); assert.equal(g[1][1], 'nacht'); assert.equal(g[2].detached, true); assert.equal(g[2].stdio, 'ignore'); assert.ok(los);
  const n = M.maak({ script, map, spawn: () => { const k = new EventEmitter(); setImmediate(() => k.emit('error', new Error('ENOENT'))); return k; } }); assert.equal((await n.start()).ok, false);
});
test('uitslag: van vannacht en gelukt = ok; niets, kapot, van gisteren, blijven steken of mislukt = fout met reden', async () => {
  const m = M.maak({ script, map }); assert.match((await m.uitslag(ctx)).reden, /geen uitslag/); zet('{'); assert.match((await m.uitslag(ctx)).reden, /geen uitslag/);
  const u = { start: '2026-12-26T01:05:03', wat: 'nacht', ok: true, bezig: false, gedaan: ['ronde cafe'], minuten: 31 };
  zet({ ...u, start: '2026-12-25T01:05:03' }); assert.equal((await m.uitslag(ctx)).ok, false); zet({ ...u, wat: 'stand' }); assert.match((await m.uitslag(ctx)).reden, /geen uitslag/);
  zet({ ...u, start: '2026-12-26T03:00:18', wat: 'ronde' }); const h = await m.uitslag(ctx); assert.equal(h.ok, true); assert.equal(h.detail.met_de_hand, true);   // wv5179
  zet({ ...u, start: '2026-12-25T03:00:18', wat: 'ronde' }); assert.match((await m.uitslag(ctx)).reden, /geen uitslag/); zet({ ...u, wat: 'ronde', ok: false, fout: 'x1' }); assert.match((await m.uitslag(ctx)).reden, /x1/);
  zet({ ...u, ok: false, bezig: true }); assert.match((await m.uitslag(ctx)).reden, /niet afgemaakt/); zet({ ...u, ok: false, fout: 'toets openingen' }); assert.match((await m.uitslag(ctx)).reden, /toets openingen/);
  zet(u); assert.deepEqual(await m.uitslag(ctx), { ok: true, detail: { gedaan: ['ronde cafe'], anders: {}, minuten: 31, met_de_hand: undefined } });
});
