'use strict';
// wv5086 (David 24-12-2026 22:39: "op mijn mobiel ... 'er is een vraag voor je' - maar er is nergens een vraag te vinden"). Een seintje blijft
// alleen op de telefoon zolang er iets openstaat; precies het beantwoorde of geziene gaat weg; een antwoord op een knopdruk zoemt niet.
// Laadt de echte delen (server-delen/*) met een nagebootste telefoon (test/seintje-telefoon.js). Verzonnen gegevens, geen netwerk.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../seintje-soort.js');
const { maakWereld, MIN } = require('./seintje-telefoon.js');

test('knopStil: antwoord op een knop zoemt niet; wel bij een nieuwe vraag, een fout of een leeg antwoord', () => {
  const k = (o) => M.knopStil(Object.assign({ soort: 'knop', vraag: null, ok: true, uitvoer: 'Je Ja staat vast; het gaat vanzelf verder.' }, o));
  assert.strictEqual(k({}), true);
  assert.strictEqual(k({ soort: 'bericht' }), false);   // getypt = zoemt zoals altijd
  assert.strictEqual(k({ soort: 'tel' }), false);
  assert.strictEqual(k({ vraag: { hash: 'x' } }), false);
  assert.strictEqual(k({ ok: false }), false);
  assert.strictEqual(k({ uitvoer: '' }), false);
  for (const t of ['⚠️ Het is mislukt.', 'Dat lukte niet: de mailbox gaf een fout.', 'Er ging iets mis bij het opslaan.', 'De concepten kon ik niet klaarzetten.', '**Niet gelukt.** Probeer opnieuw.', 'Je Ja is niet verwerkt.'])
    assert.strictEqual(k({ uitvoer: t }), false, t);
});

test('stukken per soort: één levend stuk houdt de melding, alles gezien = opruimen, één keer', () => {
  let st = M.noteer(undefined, 'vraag', 1000, { items: [{ id: 'a', v: '1', r: 'antwoord hoofd' }] });
  st = M.noteer(st, 'vraag', 2000, { items: [{ id: 'b', v: '2', r: 'antwoord hoofd' }] });
  st = M.noteer(st, 'machinekamer', 2500, { items: [{ id: 'c', r: 'antwoord machinekamer' }] });
  const klaar = new Set();
  const t = (s, x) => klaar.has(x.id) ? 'klaar' : 'leeft';
  assert.deepStrictEqual(M.haal(st, 3000, t).leven, ['vraag', 'machinekamer']);
  klaar.add('a');
  assert.deepStrictEqual(M.opruim(st, t).dood, []);          // vraag b staat nog open
  assert.strictEqual(M.raak(st, 'vraag', t).id, 'b');
  klaar.add('b');
  const o = M.opruim(st, t);
  assert.deepStrictEqual(o, { dood: ['vraag'], levend: ['machinekamer'], onbezorgd: false, nrs: { vraag: 2 } });
  // Codex MOET 1: komt er tijdens de opruim-push een nieuwe vraag bij, dan is die niet afgevinkt
  const st2 = M.noteer(JSON.parse(JSON.stringify(st)), 'vraag', 2600, { items: [{ id: 'd', v: '3' }] });
  M.opgeruimd(st2, o.nrs); klaar.add('d');
  assert.deepStrictEqual(M.opruim(st2, t).dood, ['vraag']);
  M.opgeruimd(st, o.nrs);
  assert.deepStrictEqual(M.opruim(st, t).dood, []);
  const h = M.haal(st, 4000, t);
  assert.deepStrictEqual([h.soorten, h.herhaal, h.leven], [['machinekamer'], true, ['machinekamer']]);   // de vraag nooit als herhaling
});

test('betalen blijft altijd staan; een soort die de telefoon zelf al opruimde vraagt geen opruim-push', () => {
  let st = M.noteer(undefined, 'betalen', 1000, { items: [{ r: 'betalen' }] });
  st = M.noteer(st, 'antwoord', 1000, { items: [{ id: 'a' }] });
  assert.deepStrictEqual(M.opruim(st, () => 'klaar').dood, ['antwoord']);
  assert.deepStrictEqual(M.opruim(st, () => 'weg').dood, []);
  assert.deepStrictEqual(M.haal(st, 2000, () => 'klaar').leven, ['betalen']);
});

test('Codex MOET 3 en 4: ouder dan 6 uur maar ongezien blijft genoemd; terugdraaien raakt alleen de eigen verzending', () => {
  let st = M.noteer(undefined, 'antwoord', 1000, { items: [{ id: 'a' }] });
  M.haal(st, 1100, () => 'leeft');
  const h = M.haal(st, 1000 + 8 * 3600 * 1000, () => 'leeft');
  assert.deepStrictEqual([h.soorten, h.herhaal, h.leven], [['antwoord'], true, ['antwoord']]);
  st = M.noteer(undefined, 'antwoord', 1000, { items: [{ id: 'a' }] }); M.haal(st, 1000, () => 'leeft');
  st = M.noteer(st, 'antwoord', 1000, { items: [{ id: 'b' }] });   // zelfde milliseconde
  M.terug(st, 'antwoord', 2);
  assert.deepStrictEqual(st.per.antwoord.items.map((x) => x.id), ['a']);
  assert.deepStrictEqual(M.haal(st, 1200, () => 'leeft').herhaal, true);   // a is niet opnieuw nieuw
});

test('24-12 17:04: vraag op de pc beantwoord terwijl de machinekamer nog ongelezen is → alleen de vraag weg', async () => {
  const w = maakWereld('2026-12-24T15:00:00Z');
  await w.antwoord('machinekamer', { typ: 'bericht' }); await w.verder(1); w.invoer('pc'); await w.verder(3);   // hij werkt op de pc (anders de rust van wv4702)
  await w.bericht('hoofd', { vraag: true, id: '2c1f97a43ab7c338' }); await w.verder(1);
  assert.deepStrictEqual(w.opTelefoon(), ['machinekamer', 'vraag']);
  assert.strictEqual(w.tik('vraag').bericht, '2c1f97a43ab7c338');
  await w.verder(9);
  w.beantwoord('2c1f97a43ab7c338'); await w.verder(3);
  assert.deepStrictEqual(w.opTelefoon(), ['machinekamer']);
  assert.strictEqual(w.zoemen().filter((x) => x.soort === 'vraag').length, 1);
  w.ziet('machinekamer', 'pc'); await w.verder(3);
  assert.deepStrictEqual(w.opTelefoon(), []);
});

test('vraag beantwoord vóór het seintje (wachtlus) = nooit meer melden; open vraag zoemt', async () => {
  const w = maakWereld('2026-12-24T09:00:00Z');
  w.bezig(true);
  const id = await w.antwoord('hoofd', { typ: 'bericht', vraag: true }); await w.verder(1);
  assert.strictEqual(w.zoemen().length, 0);
  w.beantwoord(id); w.bezig(false); await w.verder(40);
  assert.strictEqual(w.zoemen().length, 0);
  await w.antwoord('hoofd', { typ: 'bericht', vraag: true }); await w.verder(40);
  assert.deepStrictEqual(w.zoemen().map((x) => x.soort), ['vraag']);
});

test('knopdruk van David: stil; met een nieuwe vraag of een fout wel een seintje', async () => {
  const w = maakWereld('2026-12-24T09:00:00Z');
  await w.antwoord('machinekamer', { typ: 'knop', tekst: 'Je Ja staat vast.' }); await w.verder(2);
  assert.strictEqual(w.zoemen().length, 0);
  assert.ok(w.audit().some((x) => x.route === 'push-stil' && x.reden === 'knop antwoord machinekamer'));
  await w.antwoord('machinekamer', { typ: 'knop', vraag: true }); await w.verder(2);
  assert.deepStrictEqual(w.zoemen().map((x) => x.soort), ['vraag']);
  await w.antwoord('machinekamer', { typ: 'knop', ok: false }); await w.verder(2);
  assert.deepStrictEqual(w.zoemen().map((x) => x.soort), ['vraag', 'machinekamer']);
});

test('herstart van de pod: het soort is er nog, en het opruimen werkt daarna gewoon', async () => {
  const w = maakWereld('2026-12-24T09:00:00Z');
  w.offline(true);
  const id = await w.antwoord('hoofd', { typ: 'bericht', vraag: true }); await w.verder(1);
  w.herstart(); w.offline(false); await w.bezorg();
  assert.deepStrictEqual(w.opTelefoon(), ['vraag']);
  w.beantwoord(id); await w.verder(3);
  assert.deepStrictEqual(w.opTelefoon(), []);
});

test('telefoon offline: een opruim-push verdringt een nieuw seintje niet; wat intussen gezien is, komt niet meer', async () => {
  const w = maakWereld('2026-12-24T09:00:00Z');
  const v = await w.antwoord('hoofd', { typ: 'bericht', vraag: true }); await w.verder(1);
  w.offline(true);
  await w.antwoord('machinekamer', { typ: 'bericht' }); await w.verder(1);
  w.beantwoord(v); await w.verder(10);
  w.offline(false); await w.bezorg();
  assert.deepStrictEqual(w.opTelefoon(), ['machinekamer']);
  assert.deepStrictEqual(w.zoemen().map((x) => x.soort), ['vraag', 'machinekamer']);
});

test('app op de telefoon geopend = opgeruimd; daarna geen opruim-push meer nodig', async () => {
  const w = maakWereld('2026-12-24T09:00:00Z');
  await w.antwoord('hoofd', { typ: 'bericht' }); await w.verder(2);
  w.telefoonOpen(); await w.verder(1);
  assert.deepStrictEqual(w.opTelefoon(), []);
  w.ziet('hoofd', 'pc'); await w.verder(12);
  assert.strictEqual(w.audit().filter((x) => x.reden === 'poets').length, 0);
});
module.exports = { MIN };
