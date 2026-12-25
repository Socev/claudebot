'use strict';
// test/concept-weg.test.js — wv5087: een eigen concept weghalen en terugzetten (concept-weg.js) en het label Socev (gmail-socevlabel.js), met een nagebootste n8n-stap. Alles verzonnen.
//   node --no-warnings --test test/concept-weg.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'concept-weg-')); process.on('exit', function () { fs.rmSync(tmp, { recursive: true, force: true }); });
const G = function (n) { return '18c7a2b3c4d5' + String(1000 + n); }; let map = 0;
function opzet() {
  const dir = path.join(tmp, String(++map)); fs.mkdirSync(dir);
  const s = { t: Date.parse('2026-12-24T10:00:00Z'), aan: true, gmail: new Map(), calls: [], reg: [], fouten: [], op: [], stuur: null, nr: 0 }, nu = function () { return s.t; }, fout = function (a, e) { s.fouten.push(a + ' ' + e.message); };
  const concept = require('../concept-leer.js').maak({ dir, nu, fout, uitkomst: function () {}, registerAan: function () { return true; }, gesprek: async function () { return null; }, correcties: {} });
  // de n8n-stap: Gmail als lijstje { concept-id: { draad, bericht, raw } }
  async function luik(pv, b) {
    s.calls.push(pv + ' ' + b.opdracht); if (s.stuur) { const u = await s.stuur(b); if (u !== undefined) return u; }
    const nee = function (reden) { return { status: 200, j: { ok: false, reden, veranderd: false } }; };
    if (b.opdracht === 'terugzet') { if (Array.from(s.gmail.values()).some(function (x) { return x.draad === b.thread_id; })) return nee('bestaand_concept'); const id = 'r-99999' + (++s.nr), ber = G(900 + s.nr); s.gmail.set(id, { draad: b.thread_id, bericht: ber, raw: b.raw }); return { status: 200, j: { ok: true, concept_id: id, thread_id: b.thread_id, bericht_id: ber } }; }
    const c = s.gmail.get(b.concept_id); if (!c) return nee('geen_concept'); if (c.bericht !== b.verwacht_bericht_id) return nee('bewerkt');
    if (b.opdracht === 'kopie') return { status: 200, j: { ok: true, bericht_id: c.bericht, raw: c.raw } };
    if (b.opdracht === 'weg') { s.gmail.delete(b.concept_id); return { status: 200, j: { ok: true, weg: true } }; }
    return { status: 200, j: { ok: true, bericht_id: c.bericht } };
  }
  const w = require('../concept-weg.js').maak({ dir, nu, fout, aan: function () { return s.aan; }, concept, luik, register: function (r) { s.reg.push(r); }, weg: function (pv, d) { s.op.push('weg ' + pv + ' ' + d); }, terug: function (pv, d) { s.op.push('terug ' + pv + ' ' + d); } });
  const maakC = function (n, o) { const id = 'r-10000' + n; o = Object.assign({ postvak: 'prive', bericht_id: G(n + 500) }, o); concept.bewaar(Object.assign({ concept_id: id, draad: G(n), aan: 'p@voorbeeld.example', cc: '', onderwerp: 'Re: Offerte', tekst: 'Hoi Piet, dit is het concept.', bron: 'chat' }, o)); s.gmail.set(id, { draad: G(n), bericht: G(n + 500), raw: 'UHJvZWZjb25jZXB0'.repeat(6) }); return id; };
  return { s, w, concept, maakC, dir };
}
test('weg: eerst een kopie op de pod, dan pas weghalen; terugzetten binnen een dag geeft weer een concept dat weg kan', async function () {
  const h = opzet(), id = h.maakC(1);
  assert.deepStrictEqual([h.w.stand('prive', G(1)).kan, h.w.isWeg('prive', G(1))], [id, false]);
  h.s.stuur = async function (b) { if (b.opdracht === 'weg') assert.strictEqual(fs.readFileSync(h.w._kopie(1), 'utf8'), 'UHJvZWZjb25jZXB0'.repeat(6)); };
  assert.strictEqual((await h.w.weg('prive', id)).j.ok, true);
  assert.deepStrictEqual(h.s.calls, ['prive kopie', 'prive weg']); assert.strictEqual(h.s.gmail.size, 0); assert.strictEqual(fs.statSync(h.w._kopie(1)).mode & 0o777, 0o600);
  assert.strictEqual(h.concept._db().prepare('SELECT reden FROM concept').get().reden, 'teruggedraaid');
  assert.strictEqual(h.w.isWeg('prive', G(1)), true); assert.strictEqual(h.w.stand('prive', G(1)).her, id);
  assert.strictEqual((await h.w.weg('prive', id)).j.al, true); assert.strictEqual(h.s.calls.length, 2);   // twee keer drukken doet niets twee keer
  h.s.t += 3600000; const r = await h.w.terug('prive', id); assert.strictEqual(r.j.ok, true); assert.strictEqual(h.s.gmail.size, 1);
  assert.strictEqual(h.s.reg[0].bron, 'terugzet'); assert.deepStrictEqual(h.s.op, ['weg prive ' + G(1), 'terug prive ' + G(1)]);
  const nieuw = h.w.stand('prive', G(1)); assert.ok(nieuw.kan && nieuw.kan !== id); assert.strictEqual((await h.w.terug('prive', id)).j.al, true); assert.strictEqual(h.s.gmail.size, 1);
  assert.strictEqual((await h.w.weg('prive', nieuw.kan)).j.ok, true); assert.deepStrictEqual(h.s.fouten, []);
});
test('niet weg: uit, onbekend, bewerkt, geen bericht-id, ander postvak; en er wordt dan niets weggehaald', async function () {
  const h = opzet(), id = h.maakC(1); let r;
  h.s.aan = false; assert.strictEqual(h.w.stand('prive', G(1)), null); r = await h.w.weg('prive', id); assert.strictEqual(r.status, 409); assert.match(r.j.fout, /staat nog uit/); h.s.aan = true;
  assert.strictEqual((await h.w.weg('prive', 'r-777777')).j.reden, 'geen_eigen'); assert.strictEqual((await h.w.weg('prive', '../x')).j.reden, 'geen_eigen'); assert.strictEqual((await h.w.weg('doktersmaten', id)).j.reden, 'geen_eigen');
  const z = h.maakC(2, { bericht_id: null }); assert.match(h.w.stand('prive', G(2)).niet, /niet vaststellen/); assert.strictEqual((await h.w.weg('prive', z)).j.reden, 'onbekend'); assert.deepStrictEqual(h.s.calls, []);
  h.s.gmail.get(id).bericht = G(700); r = await h.w.weg('prive', id); assert.strictEqual(r.j.reden, 'bewerkt'); assert.match(r.j.fout, /blijft eraf/); assert.match(h.w.stand('prive', G(1)).niet, /blijft eraf/); assert.strictEqual(h.s.gmail.size, 2); assert.deepStrictEqual(h.s.calls, ['prive kopie']);
  const v = h.maakC(3); h.s.gmail.delete(v); assert.match((await h.w.weg('prive', v)).j.fout, /verstuurd of weggegooid/); assert.strictEqual(h.w.stand('prive', G(3)), null);
  const g = h.maakC(4); h.s.gmail.get(g).raw = 'A'.repeat(15 * 1024 * 1024 + 4); assert.strictEqual((await h.w.weg('prive', g)).j.reden, 'te_groot'); assert.ok(h.s.gmail.has(g));
  assert.strictEqual(h.w.health().u30['mislukt bewerkt'], 1);
});
test('onduidelijk antwoord: één keer nakijken; weg telt als weg, anders blijft het onzeker en kan het opnieuw', async function () {
  const h = opzet(), a = h.maakC(1), b = h.maakC(2), c = h.maakC(3);
  h.s.stuur = async function (x) { if (x.opdracht === 'weg') { h.s.gmail.delete(x.concept_id); throw new Error('time-out'); } };
  assert.strictEqual((await h.w.weg('prive', a)).j.ok, true); assert.deepStrictEqual(h.s.calls.slice(-1), ['prive kijk']);
  h.s.stuur = async function (x) { if (x.opdracht === 'weg') { h.s.gmail.delete(x.concept_id); return { status: 502, j: null }; } if (x.opdracht === 'kijk') return { status: 0, j: null }; };
  const r = await h.w.weg('prive', b); assert.strictEqual(r.j.reden, 'onzeker'); h.s.stuur = null;
  assert.strictEqual((await h.w.weg('prive', b)).j.ok, true); assert.strictEqual(h.w.stand('prive', G(2)).her, b); assert.strictEqual((await h.w.terug('prive', b)).j.ok, true);   // de kopie van de eerste keer telt
  h.s.stuur = async function (x) { if (x.opdracht === 'weg') return { status: 200, j: { ok: false, reden: 'mislukt', veranderd: false } }; };
  assert.strictEqual((await h.w.weg('prive', c)).j.reden, 'mislukt'); assert.ok(h.s.gmail.has(c)); assert.strictEqual(h.w.stand('prive', G(3)).kan, c);
});
test('terugzetten: na een dag niet meer, niet naast een ander concept, onzeker wordt niet herhaald, kopie van 30 dagen weg', async function () {
  const h = opzet(), a = h.maakC(1), b = h.maakC(2);
  await h.w.weg('prive', a); h.s.gmail.set('r-5', { draad: G(1), bericht: G(800), raw: 'x' }); assert.strictEqual((await h.w.terug('prive', a)).j.reden, 'bestaand'); h.s.gmail.delete('r-5'); assert.strictEqual(h.w.stand('prive', G(1)).her, a);
  h.s.stuur = async function () { throw new Error('time-out'); }; assert.strictEqual((await h.w.terug('prive', a)).j.reden, 'terug_onzeker'); h.s.stuur = null; const n = h.s.calls.length; assert.strictEqual((await h.w.terug('prive', a)).j.reden, 'terug_onzeker'); assert.strictEqual(h.s.calls.length, n);
  await h.w.weg('prive', b); h.s.t += 86400000; assert.strictEqual(h.w.stand('prive', G(2)).her, null); assert.strictEqual((await h.w.terug('prive', b)).j.reden, 'te_laat');
  h.s.t += 30 * 86400000; assert.strictEqual(h.w.opruim(), 2); assert.strictEqual(fs.existsSync(h.w._kopie(1)), false);
});
test('Doktersmaten: eigen postvak, telt niet mee bij leren en vervangen', async function () {
  const h = opzet(), id = h.maakC(1, { postvak: 'doktersmaten' });
  assert.strictEqual(h.w.stand('prive', G(1)), null); assert.strictEqual(h.w.stand('doktersmaten', G(1)).kan, id); assert.strictEqual((await h.concept.vervangKan(G(1))).reden, 'geen_eigen'); h.s.t += 3600000; assert.strictEqual((await h.concept.ronde()).gekeken, 0);
  assert.strictEqual((await h.w.weg('doktersmaten', id)).j.ok, true); assert.deepStrictEqual(h.s.calls, ['doktersmaten kopie', 'doktersmaten weg']); await h.w.terug('doktersmaten', id); assert.strictEqual(h.s.reg[0].postvak, 'doktersmaten');
});
test('label Socev: erop per gesprek, één keer; weg als alles is teruggedraaid; haalt David het zelf weg, dan pas terug bij iets nieuws', async function () {
  const dir = path.join(tmp, String(++map)), s = { t: Date.parse('2026-12-24T10:00:00Z'), aan: false, sp: { prive: [], doktersmaten: [] }, calls: [], uit: null, stuk: false };
  const L = require('../gmail-socevlabel.js').maak({ dir, nu: function () { return s.t; }, fout: function () {}, aan: function () { return s.aan; },
    spoor: function (pv, w) { if (s.stuk && w.draad) throw new Error('stuk'); return s.sp[pv].filter(function (x) { return w.draad ? x.draad === w.draad : x.t >= w.sinds; }); },
    luik: async function (pv, b) { s.calls.push(pv + ' ' + b.opdracht + ' ' + b.stukken.map(function (x) { return x.thread_id.slice(-1) + (x.bericht_id ? '+' : ''); }).join()); return s.uit || { status: 200, j: { ok: true, uitkomsten: b.stukken.map(function (x) { return { thread_id: x.thread_id, uitkomst: b.opdracht === 'label_zet' ? 'gezet' : 'eraf' }; }) } }; } });
  s.sp.prive = [{ draad: G(1), gid: G(1), t: '2026-12-24T09:00:00.000Z' }, { draad: G(1), gid: null, t: '2026-12-24T09:30:00.000Z' }, { draad: G(2), gid: null, t: '2026-12-22T09:00:00.000Z' }]; s.sp.doktersmaten = [{ draad: G(3), gid: null, t: '2026-12-23T09:00:00.000Z' }];
  await L.tik(); assert.deepStrictEqual(s.calls, []); s.aan = true; await L.tik(); assert.deepStrictEqual(s.calls, ['prive label_zet 1+', 'doktersmaten label_zet 3']);   // niet wat van voor gisteren is
  await L.tik(); assert.strictEqual(s.calls.length, 2);
  s.sp.prive[1].t = '2026-12-24T09:50:00.000Z'; await L.tik(); assert.strictEqual(s.calls.length, 3);   // iets nieuws: opnieuw, ook als hij het eraf had gehaald
  s.sp.prive = []; s.stuk = true; await L.tik(); assert.strictEqual(s.calls.length, 3); s.stuk = false;   // logboek niet te lezen: label blijft
  await L.tik(); assert.strictEqual(s.calls[3], 'prive label_weg 1'); await L.tik(); assert.strictEqual(s.calls.length, 4);
  s.uit = { status: 500, j: null }; s.sp.prive = [{ draad: G(4), gid: null, t: '2026-12-24T09:55:00.000Z' }]; for (let i = 0; i < 8; i++) await L.tik(); assert.strictEqual(s.calls.length, 4 + 5); assert.ok(L.health().laatste_fout);
});

test('Codex: twee tabbladen zetten nooit twee concepten terug in één gesprek; een leesfout verbergt een kopie niet; onzeker staat er als onzeker', async function () {
  const h = opzet(), a = h.maakC(1); await h.w.weg('prive', a); h.s.t += 1000; h.concept.bewaar({ concept_id: 'r-200001', draad: G(1), aan: 'p@voorbeeld.example', onderwerp: 'Re: Offerte', tekst: 'Tweede versie.', bron: 'chat', bericht_id: G(601) }); h.s.gmail.set('r-200001', { draad: G(1), bericht: G(601), raw: 'VHdlZWRl'.repeat(8) });
  await h.w.weg('prive', 'r-200001'); assert.strictEqual(h.s.gmail.size, 0);
  const u = await Promise.all([h.w.terug('prive', a), h.w.terug('prive', 'r-200001')]); assert.deepStrictEqual(u.map(function (x) { return x.j.reden || 'ok'; }).sort(), ['loopt', 'ok']); assert.strictEqual(h.s.gmail.size, 1);
  const b = h.maakC(2); h.s.stuur = async function (x) { if (x.opdracht === 'weg') { h.s.gmail.delete(x.concept_id); return { status: 502, j: null }; } if (x.opdracht === 'kijk') return { status: 0, j: null }; };
  assert.strictEqual((await h.w.weg('prive', b)).j.reden, 'onzeker'); assert.match(h.w.stand('prive', G(2)).onzeker, /Onzeker/);
  h.s.stuur = async function () { return { status: 200, j: { ok: false, reden: 'lezen', veranderd: false } }; }; assert.strictEqual((await h.w.weg('prive', b)).j.reden, 'lezen'); assert.match(h.w.stand('prive', G(2)).onzeker, /Onzeker/); h.s.stuur = null;
  assert.strictEqual((await h.w.weg('prive', b)).j.ok, true); assert.strictEqual((await h.w.terug('prive', b)).j.ok, true);
});
