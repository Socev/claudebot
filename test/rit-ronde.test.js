'use strict';
// wv4739 (systeemreview K2): rit-ronde.js puur — het gesproken woord, het aanbod en het 17:15-seintje. Toetsdata verzonnen.
// Gebruik: node --test test/rit-ronde.test.js
const test = require('node:test');
const assert = require('node:assert');
const R = require('../rit-ronde.js');

test('woordUit: alleen een volledige korte uitspraak uit de vaste lijst', () => {
  const v = { 'Ja.': 'ja', 'ja graag!': 'ja', 'Nee, dank je.': 'nee', 'Gedaan': 'gedaan', 'is gedaan': 'gedaan', 'Klaar.': 'gedaan', 'later': 'later', 'Eh, ja': 'ja',
    'nou nee': 'nee', 'Volgende.': 'later', 'Herhaal': 'herhaal', 'JA!': 'ja', 'nog een keer': 'herhaal' };
  for (const [t, w] of Object.entries(v)) assert.strictEqual(R.woordUit(t), w, t);
  for (const t of ['ja nee', 'nee ja', 'Ondertiteld door de Amara.org gemeenschap', 'ja dat is goed maar dan wil ik ook iets anders', '', '   ', 'jaaa misschien', 'ja gedaan'])
    assert.strictEqual(R.woordUit(t), null, t);
});

test('woordPast: gedaan alleen op een doe-kaart, ja/nee alleen op een Ja/Nee-kaart', () => {
  assert.ok(R.woordPast('gedaan', 'doen') && !R.woordPast('gedaan', 'besluit'));
  assert.ok(R.woordPast('ja', 'besluit') && !R.woordPast('ja', 'doen') && !R.woordPast('nee', 'doen'));
  assert.ok(R.woordPast('later', 'doen') && R.woordPast('herhaal', 'besluit'));
});

const DI1730 = Date.parse('2026-12-08T16:30:00Z');   // dinsdag 17:30 (wintertijd)
const basis = (o) => Object.assign({ nu: DI1730, uit: false, versie: 22, rit: { begin: DI1730 - 5 * 60000 }, loc: { klasse: 'werk', gemeten: DI1730 - 6 * 60000 }, dag: {}, n: 3 }, o || {});

test('magAanbieden: de gewone rit naar huis', () => {
  assert.deepStrictEqual(R.magAanbieden(basis()), { ja: true });
});

test('magAanbieden: elke voorwaarde houdt tegen', () => {
  const nee = (o, reden) => { const r = R.magAanbieden(basis(o)); assert.strictEqual(r.ja, false, reden); assert.strictEqual(r.reden, reden); };
  nee({ uit: true }, 'uit');
  nee({ nu: Date.parse('2026-12-05T16:30:00Z'), rit: { begin: Date.parse('2026-12-05T16:25:00Z') } }, 'weekend');
  nee({ nu: Date.parse('2026-12-08T13:00:00Z'), rit: { begin: Date.parse('2026-12-08T12:55:00Z') } }, 'tijd');   // 14:00
  nee({ nu: Date.parse('2026-12-08T22:10:00Z'), rit: { begin: Date.parse('2026-12-08T22:05:00Z') } }, 'tijd');   // 23:10
  nee({ versie: 21 }, 'versie');
  nee({ versie: null }, 'versie');
  nee({ rit: null }, 'geen rit');
  nee({ rit: { begin: DI1730 - 60000 } }, 'rit te kort');
  nee({ loc: { klasse: 'overig', gemeten: DI1730 - 6 * 60000 } }, 'niet van de praktijk');
  nee({ loc: null }, 'niet van de praktijk');
  nee({ loc: { klasse: 'werk', gemeten: DI1730 - 60 * 60000 } }, 'locatie te oud');
  nee({ n: 0 }, 'geen kaarten');
  nee({ dag: { aangeboden: [new Date(DI1730 - 5 * 60000).toISOString()] } }, 'net aangeboden');
  nee({ dag: { aangeboden: [new Date(DI1730 - 60 * 60000).toISOString()], getikt: '2026-12-08T15:31:00Z' } }, 'al getikt');
  nee({ dag: { aangeboden: ['2026-12-08T14:00:00Z', '2026-12-08T15:00:00Z'] } }, 'genoeg vandaag');
});

test('magAanbieden: tweede aanbod na 15 min als het eerste niet getikt is, niet op dezelfde rit', () => {
  assert.strictEqual(R.magAanbieden(basis({ dag: { aangeboden: [new Date(DI1730 - 20 * 60000).toISOString()] }, rit: { begin: DI1730 - 3 * 60000 } })).ja, true);
  assert.strictEqual(R.magAanbieden(basis({ dag: { aangeboden: [new Date(DI1730 - 20 * 60000).toISOString()] }, rit: { begin: DI1730 - 30 * 60000 }, loc: { klasse: 'werk', gemeten: DI1730 - 31 * 60000 } })).reden, 'deze rit al');
});

test('17:15: alleen het derde moment, alleen op een praktijkdag met Onderweg 6.8', () => {
  const mom = [[7, 0], [12, 30], [17, 15]];
  assert.ok(R.isDerdeMoment(Date.parse('2026-12-08T16:15:00Z'), mom));
  assert.ok(R.isDerdeMoment(Date.parse('2026-07-08T15:15:00Z'), mom));   // zomertijd
  assert.ok(!R.isDerdeMoment(Date.parse('2026-12-08T11:30:00Z'), mom));
  assert.ok(R.seintjeOverslaan({ uit: false, werkdag: true, praktijk: true, versieVandaag: 22 }));
  for (const o of [{ uit: true }, { werkdag: false }, { praktijk: false }, { versieVandaag: 21 }, { versieVandaag: undefined }])
    assert.ok(!R.seintjeOverslaan(Object.assign({ uit: false, werkdag: true, praktijk: true, versieVandaag: 22 }, o)), JSON.stringify(o));
});

test('terugval: 20:00–22:59, alleen na overslaan, zonder aanbod, één keer', () => {
  const d = { seintje_overgeslagen: 'x' };
  assert.ok(R.terugvalNu(Date.parse('2026-12-08T19:00:00Z'), d));
  assert.ok(!R.terugvalNu(Date.parse('2026-12-08T18:59:00Z'), d));
  assert.ok(!R.terugvalNu(Date.parse('2026-12-08T22:00:00Z'), d));
  assert.ok(!R.terugvalNu(Date.parse('2026-12-08T19:30:00Z'), { seintje_overgeslagen: 'x', aangeboden: ['y'] }));
  assert.ok(!R.terugvalNu(Date.parse('2026-12-08T19:30:00Z'), { seintje_overgeslagen: 'x', terugval: 'z' }));
  assert.ok(!R.terugvalNu(Date.parse('2026-12-08T19:30:00Z'), {}));
});

test('dagbestand: onleesbaar = niets, tellingen zonder inhoud, 60 dagen', () => {
  let opslag = null;
  const B = R.maak({ lees: () => opslag, schrijf: (j) => { opslag = JSON.parse(JSON.stringify(j)); }, nuMs: () => DI1730 });
  assert.strictEqual(B.werk('2026-12-08', () => true), null);   // onleesbaar
  assert.strictEqual(B.uit(), true);
  opslag = { versie: 1, dagen: { '2026-01-01': { versie: 20 } } };
  B.versie(22); B.versie(21); B.tel('ja'); B.tel('ja');
  assert.deepStrictEqual(opslag.dagen['2026-12-08'], { versie: 22, n: { ja: 2 } });
  assert.ok(!opslag.dagen['2026-01-01']);
  assert.strictEqual(B.stand().dagen_14.n.ja, 2);
});

// ── wv4835: voorlezen bij vertrek van de praktijk (verzonnen tijden) ──
const DI1644 = Date.parse('2026-12-08T15:44:00Z');   // dinsdag 16:44
const vb = (o) => Object.assign({ nu: DI1644 + 60000, uit: false, vertrek: DI1644, dag: {}, n: 2 }, o || {});
const iso = (ms) => new Date(ms).toISOString();

test('vertrekUit: Autorijden op de praktijk is het vertrek; daarna weer gewoon op de praktijk = geen vertrek', () => {
  const nu = DI1644 + 60000;
  assert.strictEqual(R.vertrekUit([{ klasse: 'werk', status: 'Wakker', gemeten: DI1644 - 240000 }, { klasse: 'werk', status: 'Autorijden', gemeten: DI1644 }], nu, null, null), DI1644);
  assert.strictEqual(R.vertrekUit([{ klasse: 'overig', status: 'Autorijden', gemeten: DI1644 + 50000 }, { klasse: 'werk', status: 'Autorijden', gemeten: DI1644 }], nu, null, null), DI1644);
  // auto even verzet: Autorijden, daarna weer Wakker op de praktijk
  assert.strictEqual(R.vertrekUit([{ klasse: 'werk', status: 'Autorijden', gemeten: DI1644 - 300000 }, { klasse: 'werk', status: 'Wakker', gemeten: DI1644 - 60000 }], nu, null, null), null);
  // te oud (21 min)
  assert.strictEqual(R.vertrekUit([{ klasse: 'werk', status: 'Autorijden', gemeten: nu - 21 * 60000 }], nu, null, null), null);
  // thuis of onderweg zonder praktijk: niets
  assert.strictEqual(R.vertrekUit([{ klasse: 'thuis', status: 'Autorijden', gemeten: DI1644 }], nu, { begin: DI1644 - 300000 }, { klasse: 'thuis', gemeten: DI1644 - 400000 }), null);
  // Codex MOET 2: daarna al thuis = geen vertrek meer
  assert.strictEqual(R.vertrekUit([{ klasse: 'thuis', status: 'Wakker', gemeten: nu - 10000 }, { klasse: 'overig', status: 'Wakker', gemeten: DI1644 + 30000 }, { klasse: 'werk', status: 'Autorijden', gemeten: DI1644 }], nu, null, null), null);
  assert.strictEqual(R.vertrekUit([{ klasse: 'overig', status: 'Wakker', gemeten: nu - 10000 }, { klasse: 'thuis', status: 'Wakker', gemeten: nu - 60000 }], nu, { begin: nu - 5 * 60000 }, { klasse: 'werk', gemeten: nu - 6 * 60000 }), null);
  // terugval: geen Autorijden-melding, wel een Onderweg-rit die vlak na een praktijkmelding begon
  assert.strictEqual(R.vertrekUit([{ klasse: 'overig', status: 'Wakker', gemeten: nu - 60000 }], nu, { begin: nu - 5 * 60000 }, { klasse: 'werk', gemeten: nu - 6 * 60000 }), nu - 5 * 60000);
  // terugval: de Onderweg-rit staat al anderhalf uur open (15-12: rit 15:13–17:23, ertussen op de praktijk) = geen vertrek
  assert.strictEqual(R.vertrekUit([], nu, { begin: nu - 90 * 60000 }, { klasse: 'werk', gemeten: nu - 91 * 60000 }), null);
  // nog op de praktijk volgens de nieuwste melding
  assert.strictEqual(R.vertrekUit([{ klasse: 'werk', status: 'Wakker', gemeten: nu - 60000 }], nu, { begin: nu - 5 * 60000 }, { klasse: 'werk', gemeten: nu - 6 * 60000 }), null);
});

test('magVoorlezen: de gewone rit en elke grens', () => {
  assert.deepStrictEqual(R.magVoorlezen(vb()), { ja: true });
  const nee = (o, reden) => { const r = R.magVoorlezen(vb(o)); assert.strictEqual(r.ja, false, reden); assert.strictEqual(r.reden, reden); };
  nee({ uit: true }, 'uit');
  nee({ nu: Date.parse('2026-12-05T15:45:00Z'), vertrek: Date.parse('2026-12-05T15:44:00Z') }, 'weekend');
  nee({ nu: Date.parse('2026-12-08T12:30:00Z'), vertrek: Date.parse('2026-12-08T12:29:00Z') }, 'tijd');   // 13:30
  nee({ vertrek: null }, 'niet van de praktijk');
  nee({ nu: DI1644 + 21 * 60000 }, 'vertrek te oud');
  nee({ n: 0 }, 'geen punten');
  nee({ dag: { voorgelezen: [{ t: iso(DI1644 + 30000), vertrek: iso(DI1644) }] } }, 'deze rit al');
  nee({ dag: { voorgelezen: [{ t: iso(DI1644 - 30 * 60000), vertrek: iso(DI1644 - 31 * 60000) }] } }, 'net voorgelezen');
  nee({ dag: { voorgelezen: [{ t: iso(DI1644 - 200 * 60000), vertrek: iso(DI1644 - 201 * 60000) }, { t: iso(DI1644 - 100 * 60000), vertrek: iso(DI1644 - 101 * 60000) }] } }, 'genoeg vandaag');
  // visite om 15:12, naar huis om 16:44: tweede keer mag
  assert.deepStrictEqual(R.magVoorlezen(vb({ dag: { voorgelezen: [{ t: iso(DI1644 - 91 * 60000), vertrek: iso(DI1644 - 92 * 60000) }] } })), { ja: true });
});

test('voorleesTekst: elk punt een eigen zin met een telwoord; geen punten = niets', () => {
  assert.strictEqual(R.voorleesTekst([]), null);
  assert.strictEqual(R.voorleesTekst(['bel de garage …']), 'Voor onderweg heb je één punt. Bel de garage.');
  const t = R.voorleesTekst(['Haal de proefdoos op bij het proefpunt', 'Bel de proefgarage.', 'tank']);
  assert.strictEqual(t, 'Voor onderweg heb je drie punten.\nEén: Haal de proefdoos op bij het proefpunt.\nTwee: Bel de proefgarage.\nDrie: Tank.');
  const veel = R.voorleesTekst(Array.from({ length: 15 }, (_, i) => 'punt ' + i));
  assert.ok(/^Voor onderweg heb je 15 punten\./.test(veel) && /\nDertien: Punt 12\./.test(veel) && /\nPunt 15: Punt 14\.$/.test(veel), veel);
});
