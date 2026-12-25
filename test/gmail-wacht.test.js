'use strict';
// test/gmail-wacht.test.js — wv5089: wacht dit gesprek nog op David? Alles verzonnen. node --test test/gmail-wacht.test.js
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const W = require('../gmail-wacht.js');
const D = '18c7a2b3c4d50001', E = '18c7a2b3c4d50002';
const ber = function (o) { return Object.assign({ id: D, van: 'Jan Bos <jan@voorbeeld.example>', aan: 'david@voorbeeld.example', cc: '', datum: '2026-11-25T09:00:00Z', onderwerp: 'Lustrumevent 11 december', tekst: 'Beste David, op vrijdag 11 december vieren we het lustrum. Kom je ook?', eigen: false, concept: false, bijlagen: [] }, o); };
const G = function (o) { return { postvak: 'prive', berichten: [ber(o)] }; };
const A = function (o) { return Object.assign({ wacht: true, handeling: 'antwoord', soort: 'uitnodiging', zin: 'Laat Jan weten of je komt.', leest_antwoord: true, tot: '2026-12-11', tot_citaat: 'vrijdag 11 december' }, o); };

test('voorbij alleen als code de datum in de mail terugvindt en het om een bijeenkomst gaat', () => {
  assert.equal(W.keur(A(), G()).tot, '2026-12-11');
  assert.equal(W.keur(A({ tot: '2026-12-12' }), G()).tot, null, 'andere dag dan in het citaat');
  assert.equal(W.keur(A({ tot_citaat: 'maandag 11 december' }), G()).tot, null, 'citaat staat niet in de mail');
  assert.equal(W.keur(A({ tot: '2025-12-11' }), G()).tot, null, 'verkeerd jaar');
  assert.equal(W.keur(A({ tot: '2026-12-32' }), G()).tot, null); assert.equal(W.keur(A({ tot: '', tot_citaat: '' }), G()).tot, null);
  for (const s of ['betaling', 'verzoek', 'vraag', 'melding']) assert.equal(W.keur(A({ soort: s }), G()).tot, null, s + ' vervalt nooit door een datum');
  const R = 'Betalingsherinnering: op 11 december vervalt de termijn van je factuur.'; assert.equal(W.keur(A({ soort: 'herinnering', tot_citaat: 'op 11 december' }), G({ onderwerp: 'Herinnering', tekst: R })).tot, null, 'een rekening die het model een herinnering noemt');
  assert.equal(W.keur(A({ tot_citaat: 'uiterlijk 11 december' }), G({ tekst: 'Meld je uiterlijk 11 december aan.' })).tot, null, 'een uiterste datum is geen bijeenkomst'); assert.equal(W.keur(A({ tot_citaat: 'meld je vóór vrijdag 11 december' }), G({ tekst: 'Graag meld je vóór vrijdag 11 december.' })).tot, null);
  assert.equal(W.keur(A({ soort: 'stukken', tot_citaat: 'stukken voor de Hagro van 11 december' }), G({ tekst: 'Hierbij de stukken voor de Hagro van 11 december.' })).tot, '2026-12-11');
  assert.equal(W.keur(A({ zin: 'Betaal 45 euro voor 3 maart' }), G()).zin, null, 'bedrag en datum staan niet in de mail'); assert.equal(W.keur(A({ zin: 'Zeg of je 11 december komt' }), G()).zin, 'Zeg of je 11 december komt');
  assert.deepEqual([['11-12', '2026-12-11'], ['11/12/2025', '2026-12-11'], ['Dec 11, 2026', '2026-12-11'], ['11 dec', '2026-12-11'], ['12 november', '2026-12-11'], ['1 december', '2026-12-11']].map(function (x) { return W.dagIn(x[0], x[1]); }), [true, false, true, true, false, false]);
});
test('nooit een antwoord aan wie niet leest; een vreemd antwoord van het model is geen oordeel', () => {
  assert.equal(W.keur(A(), G({ van: 'WDH <noreply@voorbeeld.example>' })).handeling, 'openen');
  assert.equal(W.keur(A({ soort: 'betaling' }), G({ van: 'WDH <no-reply@voorbeeld.example>' })).handeling, 'facturen');
  assert.equal(W.keur(A({ leest_antwoord: false }), G()).handeling, 'openen');
  assert.equal(W.keur(A({ wacht: false }), G()).handeling, null); assert.equal(W.keur(A({ wacht: 'ja' }), G()), null); assert.equal(W.keur(A({ soort: 'raar' }), G()), null); assert.equal(W.keur(null, G()), null);
  assert.deepEqual(['drive-shares-dm-noreply@google.example', 'niet-beantwoorden@x.example', 'notifications@x.example', 'jan@noreply.example', 'antonia@x.example'].map(W.leestNiet), [true, true, true, false, false]);
});
function kamer(o) {
  o = Object.assign({ data: A(), g: G() }, o);
  const db = new DatabaseSync(':memory:'), s = { t: Date.parse('2026-12-01T09:00:00Z'), fouten: [], prompts: [] };
  const w = W.maak({ db: function () { return db; }, nu: function () { return s.t; }, fout: function (a, e) { s.fouten.push(e.message); }, gesprek: async function () { if (o.g instanceof Error) throw o.g; return o.g; },
    claude: async function (sys, p) { s.prompts.push(p); return o.data ? { ok: true, data: o.data, verbruik: { kosten: 0.01 } } : { ok: false, fout: 'geen ruimte' }; } });
  const klaar = async function () { while (w._loopt.size) await Promise.all(w._loopt.values()); };
  return { w, s, o, db, klaar };
}
test('één keer lezen per bericht; voorbij volgt de dag van vandaag zonder opnieuw te lezen', async () => {
  const k = kamer(); assert.equal(k.w.kijk('prive', D, D), null);
  assert.equal(k.w.laatLezen('prive', [{ draad: D, gmail_id: D }]), 1); assert.equal(k.w.laatLezen('prive', [{ draad: D, gmail_id: D }]), 1, 'loopt al'); await k.klaar();
  assert.equal(k.w.laatLezen('prive', [{ draad: D, gmail_id: D }, { draad: 'x', gmail_id: 'y' }]), 0); assert.equal(k.s.prompts.length, 1);
  assert.deepEqual([k.w.kijk('prive', D, D).voorbij, k.w.kijk('prive', D, D).zin], [false, 'Laat Jan weten of je komt']);
  k.s.t = Date.parse('2026-12-11T20:00:00Z'); assert.equal(k.w.kijk('prive', D, D).voorbij, false, 'op de dag zelf nog niet');
  k.s.t = Date.parse('2026-12-12T07:00:00Z'); assert.equal(k.w.kijk('prive', D, D).voorbij, true);
  assert.equal(k.w.kijk('prive', D, E), null, 'een nieuw bericht vraagt een nieuw oordeel'); assert.deepEqual(k.s.fouten, []);
});
test('model weg of bericht nog onbekend: geen oordeel, later opnieuw, hooguit drie keer', async () => {
  const k = kamer({ data: null }), l = [{ draad: D, gmail_id: D }];
  for (let i = 0; i < 5; i++) { k.w.laatLezen('prive', l); await k.klaar(); k.s.t += 11 * 60000; }
  assert.equal(k.s.prompts.length, 3); assert.equal(k.w.kijk('prive', D, D), null); assert.equal(k.s.fouten.length, 3);
  const m = kamer({ g: G({ id: E }) }); m.w.laatLezen('prive', l); await m.klaar(); assert.equal(m.w.laatLezen('prive', l), 0, 'even wachten'); assert.equal(m.s.prompts.length, 0);
  m.o.g = G(); m.s.t += 11 * 60000; m.w.laatLezen('prive', l); await m.klaar(); assert.equal(m.w.kijk('prive', D, D).wacht, true);
});
test('hoogste aantal per dag', async () => {
  const k = kamer(), l = Array.from({ length: 100 }, function (x, i) { const d = '18c7a2b3c4d5' + String(1000 + i); return { draad: d, gmail_id: d }; });
  k.w.laatLezen('prive', l); await k.klaar(); k.o.g = null; assert.ok(k.db.prepare('SELECT count(*) n FROM wacht_oordeel').get().n <= 80);
});
test('hoeft niet: alleen dit bericht, terug kan, en de soort telt mee bij de volgende mail van die afzender', async () => {
  const k = kamer({ data: A({ soort: 'rondschrijven' }) }); k.w.laatLezen('prive', [{ draad: D, gmail_id: D }]); await k.klaar();
  assert.deepEqual(k.w.hoeftNiet('prive', D, D, false, {}), { ok: true, al: false }); assert.deepEqual(k.w.hoeftNiet('prive', D, D, false, {}), { ok: true, al: true });
  assert.deepEqual([k.w.isWeg('prive', D, D), k.w.isWeg('prive', D, E), k.w.isWeg('doktersmaten', D, D)], [true, false, false]);
  assert.equal(k.w.eerder('prive', 'jan@voorbeeld.example'), '1 keer rondschrijven'); assert.deepEqual(k.w.health().hoeft_niet, { rondschrijven: 1 });
  k.o.g = G({ id: E }); k.w.laatLezen('prive', [{ draad: E, gmail_id: E }]); await k.klaar();
  assert.match(k.s.prompts[1], /^David haalde eerder weg uit de lijst, van deze afzender: 1 keer rondschrijven\./);
  assert.deepEqual(k.w.hoeftNiet('prive', D, D, true, {}), { ok: true, al: false }); assert.equal(k.w.isWeg('prive', D, D), false); assert.equal(k.w.eerder('prive', 'jan@voorbeeld.example'), '');
  assert.deepEqual(k.w.hoeftNiet('prive', D, 'geen id', false, {}), { ok: false });
});
