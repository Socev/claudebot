'use strict';
// wv4792: nu-blok.js (Voor jou op tijd en plek). Verzonnen punten in de vorm van het actielijstje en de Voor jou-kaarten
// (de echte punten van 13-12 toetst mk-scripts/wv4792/toets-echt.js buiten deze openbare repo: 39 van 40 gelijk).
const test = require('node:test');
const assert = require('node:assert');
const NB = require('../nu-blok.js');

const VANDAAG = '2026-12-14';   // maandag
const P = [
  { sleutel: 'a1', titel: 'Betaal de loonheffing over november', entiteit: 'Holding', deadline: '2026-12-31' },
  { sleutel: 'a2', titel: 'Meld medewerker A per 15-12 beter bij de arbodienst', entiteit: 'Praktijk Proef', deadline: null },
  { sleutel: 'a3', titel: 'Haal het pakje op bij de winkel in Proefstad', entiteit: 'Privé', deadline: null },
  { sleutel: 'a4', titel: 'Antwoord Kees Proef over oudejaarsavond', entiteit: 'Privé', deadline: null },
  { sleutel: 'a5', titel: 'Vul het formulier voor de vakantie in', entiteit: 'Privé', deadline: '2026-12-19' },
  { sleutel: 'a6', titel: 'Nieuwsbrief nalopen', entiteit: 'GHAWA-ECG', deadline: null },
  { sleutel: 'a7', titel: 'Regel de rekening van de kliniek', entiteit: 'Privé', deadline: VANDAAG },
  { sleutel: 'a8', titel: 'Declaratie-instellingen aanpassen per 1 januari', entiteit: 'Praktijk Proef', deadline: '2027-01-01' },
  { sleutel: 'a9', titel: 'Dien declaratie DS-0000-001 in', entiteit: 'Praktijk Proef', deadline: null },
  { sleutel: 'a10', titel: 'Verstuur het contracteringsadvies aan de factuuradressen', entiteit: 'POT', deadline: null },
  { sleutel: 'k1', titel: 'Sleutel van dienst X vernieuwen', groep: 'onderhoud', deadline: null },
  { sleutel: 'k2', titel: 'Kies een bedrag voor de beeldschermbril', groep: 'personeel', vraag: true, deadline: null },
  { sleutel: 'k3', titel: 'Iets in de schuur zoeken', groep: 'todo', waar: 'thuis', deadline: null },
  { sleutel: 'k4', titel: 'Een vraag zonder bron', groep: 'todo', vraag: true, deadline: null },
  { sleutel: 'k5', titel: 'Termijn al voorbij', groep: 'geld', deadline: '2026-12-10' },
  { sleutel: 'k6', titel: 'Formulier vóór morgen', entiteit: 'Holding', deadline: '2026-12-15' },
].map(function (p, i) { return Object.assign({ volg: i }, p); });
const per = function (r) { const o = {}; r.punten.forEach(function (p) { o[p.sleutel] = p; }); return o; };

test('indeling per punt: entiteit, kaartgroep, waar en trefwoorden; twijfel = werk', function () {
  const ind = {};
  P.forEach(function (p) { ind[p.sleutel] = NB.indeling(p); });
  assert.deepStrictEqual(ind.a1, { blok: 'werk', kopje: 'geld' });       // Holding = geld
  assert.deepStrictEqual(ind.a2, { blok: 'werk', kopje: 'personeel' });  // beter melden
  assert.deepStrictEqual(ind.a3, { blok: 'rit', kopje: 'route' });       // haal … op
  assert.deepStrictEqual(ind.a4, { blok: 'rit', kopje: 'bellen' });      // antwoord
  assert.deepStrictEqual(ind.a5, { blok: 'thuis', kopje: 'thuis' });     // privé zonder trefwoord
  assert.deepStrictEqual(ind.a6, { blok: 'thuis', kopje: 'thuis' });     // GHAWA
  assert.deepStrictEqual(ind.a8, { blok: 'werk', kopje: 'praktijk' });   // Declaratie-instellingen is geen declaratie
  assert.deepStrictEqual(ind.a9, { blok: 'werk', kopje: 'geld' });
  assert.deepStrictEqual(ind.a10, { blok: 'werk', kopje: 'praktijk' });  // contracteringsadvies/factuuradressen: geen personeel, geen geld
  assert.deepStrictEqual(ind.k1, { blok: 'werk', kopje: 'ovis' });
  assert.deepStrictEqual(ind.k2, { blok: 'werk', kopje: 'personeel' });
  assert.deepStrictEqual(ind.k3, { blok: 'thuis', kopje: 'thuis' });
  assert.deepStrictEqual(ind.k4, { blok: 'werk', kopje: 'praktijk' });   // twijfel = werk
  assert.deepStrictEqual(NB.indeling({ titel: 'Haal de sleutels op', groep: 'todo' }), { blok: 'rit', kopje: 'route' });
  assert.deepStrictEqual(NB.indeling({ titel: 'Iets met een onbekende partij', entiteit: 'Nieuwe BV' }), { blok: 'werk', kopje: 'praktijk' });
  assert.deepStrictEqual(NB.indeling({ titel: 'Iets op de pc', groep: 'todo', waar: 'pc', entiteit: 'Privé' }), { blok: 'werk', kopje: 'praktijk' });
});

test('werkblok: geen maximum, verlopen/vandaag/morgen gaan mee en staan onder Eerst, in volgorde', function () {
  const r = NB.indeel(P, { vandaag: VANDAAG, blok: 'werk' });
  const o = per(r);
  // alles wat werk is + wat vandaag/morgen moet (a7 is privé maar vandaag)
  assert.deepStrictEqual(Object.keys(o).sort(), ['a1', 'a10', 'a2', 'a7', 'a8', 'a9', 'k1', 'k2', 'k4', 'k5', 'k6'].sort());
  assert.strictEqual(r.punten.length + r.overig.length, P.length, 'niets valt weg');
  assert.deepStrictEqual(r.punten.slice(0, 3).map(function (p) { return p.sleutel; }), ['k5', 'a7', 'k6']);   // verlopen, vandaag, morgen
  assert.ok(r.punten.slice(0, 3).every(function (p) { return p.kopje === 'eerst'; }));
  assert.strictEqual(o.k5.verlopen, true);
  assert.deepStrictEqual(r.ook, { werk: 0, rit: 2, thuis: 3 });
  // kopjes in de vaste volgorde, vragen bovenaan binnen hun kopje
  const kop = r.punten.map(function (p) { return p.kopje; });
  const volg = NB.KOPJE_VOLGORDE.werk;
  for (let i = 1; i < kop.length; i++) assert.ok(volg.indexOf(kop[i - 1]) <= volg.indexOf(kop[i]), 'kopjes op volgorde: ' + kop.join(','));
  const pers = r.punten.filter(function (p) { return p.kopje === 'personeel'; }).map(function (p) { return p.sleutel; });
  assert.deepStrictEqual(pers, ['k2', 'a2']);
});

test('rit, thuis, weekend en alles', function () {
  const rit = NB.indeel(P, { vandaag: VANDAAG, blok: 'rit' });
  assert.deepStrictEqual(rit.punten.map(function (p) { return p.sleutel; }), ['k5', 'a7', 'k6', 'a3', 'a4']);
  const thuis = NB.indeel(P, { vandaag: VANDAAG, blok: 'thuis' });
  assert.deepStrictEqual(thuis.punten.map(function (p) { return p.sleutel; }).sort(), ['a5', 'a6', 'a7', 'k3', 'k5', 'k6'].sort());
  // weekend (za 19-12): privé + wat vóór/op dinsdag moet; verder werk = Ook nog
  const za = NB.indeel(P, { vandaag: '2026-12-19', blok: 'weekend' });
  const s = za.punten.map(function (p) { return p.sleutel; });
  ['a3', 'a4', 'a5', 'a6', 'a7', 'k3', 'k5', 'k6'].forEach(function (k) { assert.ok(s.indexOf(k) >= 0, k + ' in het weekend'); });
  assert.ok(s.indexOf('a1') < 0 && s.indexOf('k1') < 0);
  assert.strictEqual(za.ook.werk, za.overig.length);
  const alles = NB.indeel(P, { vandaag: VANDAAG, blok: 'alles' });
  assert.strictEqual(alles.punten.length, P.length);
  assert.strictEqual(alles.overig.length, 0);
});

test('blok van nu: rit gaat voor, weekend, werk tot 17:30 op een praktijkdag (anders 17:00), daarna thuis', function () {
  assert.strictEqual(NB.blokNu({ dag: 1, min: 11 * 60 + 30, praktijkdag: true }), 'werk');
  assert.strictEqual(NB.blokNu({ dag: 1, min: 17 * 60 + 15, praktijkdag: true }), 'werk');
  assert.strictEqual(NB.blokNu({ dag: 1, min: 17 * 60 + 15, praktijkdag: false }), 'thuis');
  assert.strictEqual(NB.blokNu({ dag: 1, min: 17 * 60 + 40, praktijkdag: true, rijdt: true }), 'rit');
  assert.strictEqual(NB.blokNu({ dag: 1, min: 5 * 60, praktijkdag: true }), 'thuis');
  assert.strictEqual(NB.blokNu({ dag: 0, min: 12 * 60 }), 'weekend');
  assert.strictEqual(NB.blokNu({ dag: 6, min: 12 * 60, rijdt: true }), 'rit');
  assert.strictEqual(NB.blokNaam('werk', { min: 11 * 60 + 30, praktijkdag: true, praktijk: 'Tolgaarde' }), 'Werkblok op Tolgaarde');
  assert.strictEqual(NB.blokNaam('werk', { min: 16 * 60 + 30, praktijkdag: true, praktijk: 'Tolgaarde' }), 'Afsluiten op Tolgaarde');
  assert.strictEqual(NB.blokNaam('werk', { min: 11 * 60, praktijkdag: false }), 'Werkblok');
  assert.strictEqual(NB.blokNaam('rit', { min: 17 * 60 }), 'Rit naar huis');
});

test('entiteit uit een regel van het actielijstje', function () {
  assert.deepStrictEqual(NB.uitRegel('Iets regelen. (Privé, uiterlijk 14-12)'), { titel: 'Iets regelen.', entiteit: 'Privé', onder: null });
  assert.deepStrictEqual(NB.uitRegel('Kerstfeest — do 17 december (deadline Privé / School, uiterlijk 17-12)'), { titel: 'Kerstfeest — do 17 december', entiteit: 'Privé', onder: 'School' });
  assert.deepStrictEqual(NB.uitRegel('Tarief op de sites (HAGRO (Praktijk A en Praktijk B), uiterlijk 31-12; komt terug op 24-12)'), { titel: 'Tarief op de sites', entiteit: 'HAGRO', onder: null });
  assert.deepStrictEqual(NB.uitRegel('Betaal de heffing (€ 100); verzonden. (Holding, open; past niet meer in deze week)'), { titel: 'Betaal de heffing (€ 100); verzonden.', entiteit: 'Holding', onder: null });
  assert.deepStrictEqual(NB.uitRegel('Zonder haakjes'), { titel: 'Zonder haakjes', entiteit: null, onder: null });
  assert.deepStrictEqual(NB.uitRegel('Lever iets (vóór 14:00)'), { titel: 'Lever iets (vóór 14:00)', entiteit: null, onder: null });   // geen komma: geen metagroep
  assert.strictEqual(NB.entiteitSoort('Privé'), 'prive');
  assert.strictEqual(NB.entiteitSoort('GHAWA-ECG'), 'ghawa');
});

// wv4835: de onderweg-punten voor het voorlezen in de auto (alleen eigen blok rit, geen vraag, ontdubbeld)
test('ritPunten: alleen echte onderweg-punten, niets dubbel, verlopen eerst', () => {
  const r = NB.ritPunten([
    { sleutel: 'x1', titel: 'Beslis of de Holding een ander aangiftetijdvak wil', entiteit: 'Holding', deadline: '2026-12-14' },   // werk, alleen "mee"
    { sleutel: 'x2', bron: 'actie', titel: 'Haal de taart op bij de bakker in Proefstad — uiterlijk 15-12', entiteit: 'Privé', deadline: '2026-12-15' },
    { sleutel: 'x3', bron: 'kaart', titel: 'Haal de taart op bij de bakker in Proefstad (Privé, mee…', waar: 'auto', deadline: null },   // zelfde punt uit Voor jou
    { sleutel: 'x4', titel: 'Bel de proefgarage over de winterbanden', entiteit: 'Privé', deadline: '2026-12-13' },
    { sleutel: 'x5', titel: 'Haal het pakje op', entiteit: 'Privé', vraag: true },   // een Ja/Nee-vraag
    { sleutel: 'x6', titel: 'Tank de auto', entiteit: 'Privé', af: true },   // al gedaan
    { sleutel: 'x7', titel: 'Kerststukjes maken in de klas', entiteit: 'Privé', deadline: '2026-12-14' },   // thuis, alleen "mee"
  ], VANDAAG);
  assert.deepStrictEqual(r.map((p) => p.sleutel), ['x4', 'x2']);
  assert.throws(() => NB.ritPunten([], null));
});

test('ontdubbel: zelfde titel met alleen een haakjes- of termijnstaart extra telt één keer; verschillende taken blijven (Codex MOET 1)', () => {
  const r = NB.ontdubbel([
    { titel: 'Kerststukjes maken in de klas — wo 16 december (meester Proef) — uiterlijk 16-12' },
    { titel: 'Kerststukjes maken in de klas — wo 16 december' },
    { titel: 'Kerststukjes maken in de klas — wo 16 december.' },
    { titel: 'Bel de garage (auto A)' }, { titel: 'Bel de garage (auto B)' },
    { titel: 'Haal de lange proefbestelling op bij winkel één' }, { titel: 'Haal de lange proefbestelling op bij winkel twee' },
    { titel: '' }, { titel: '' },
  ]);
  assert.deepStrictEqual(r.map((p) => p.titel), ['Kerststukjes maken in de klas — wo 16 december (meester Proef) — uiterlijk 16-12', 'Bel de garage (auto A)', 'Bel de garage (auto B)',
    'Haal de lange proefbestelling op bij winkel één', 'Haal de lange proefbestelling op bij winkel twee', '', '']);
  // Codex r2: (voor auto A) is inhoud, (voor vrijdag) een termijn
  assert.strictEqual(NB.ontdubbel([{ titel: 'Bel de garage (voor auto A)' }, { titel: 'Bel de garage (voor auto B)' }]).length, 2);
  assert.strictEqual(NB.ontdubbel([{ titel: 'Bel de garage (voor vrijdag)' }, { titel: 'Bel de garage — uiterlijk 18-12' }]).length, 1);
  // andersom (eerst de kale titel) ook één
  assert.strictEqual(NB.ontdubbel([{ titel: 'Bel de garage' }, { titel: 'Bel de garage (uiterlijk vrijdag)' }]).length, 1);
});
