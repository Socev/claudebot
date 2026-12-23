'use strict';
// wv4518 (David 2-12-2026 13:05 "Ik wil niet NU iets zien wat ik 04-01 moet doen!"): een herinnering die de pod pas op een latere dag in
// Voor jou zet (herinnering-kaart.js, herkomst.herinnering.toon + toon_vanaf), telt niet in de "wacht op het volgende moment"-regel van het
// Overzicht en telt in het seintje als nieuw op de dag dat hij verschijnt. Davids eigen Vanavond (ander toon_vanaf) valt erbuiten.
// Gebruik: node --test test/herinnering-toon.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
function knip(naam) {
  const i = src.indexOf('function ' + naam + '(');
  assert.ok(i > 0, naam);
  const j = src.indexOf('\n}\n', i);
  return src.slice(i, j + 2);
}
const f = new Function(knip('appYmd') + '\n' + knip('appVjHerinneringLater') + '\nreturn appVjHerinneringLater;')();
const ms = (s) => Date.parse(s);
const kaart = (o) => Object.assign({ sleutel: 'herinnering-v-0123456789abcdef', status: 'open', aangemaakt: '2026-12-02T11:26:53Z',
  toon_vanaf: '2026-12-30T06:00:00+00:00', herkomst: { module: 'kalender', herinnering: { vrij: true, toon: '2026-12-30T06:00:00.000Z' } } }, o);

test('herinnering voor later: niet in de wachtregel zolang hij verborgen is', function () {
  assert.strictEqual(f(kaart(), ms('2026-12-02T12:00:00Z')), true);
  assert.strictEqual(f(kaart(), ms('2026-12-29T20:00:00Z')), true);
  assert.strictEqual(f(kaart(), ms('2026-12-30T06:00:00Z')), false);   // op het moment zelf: zichtbaar
  assert.strictEqual(f(kaart({ toon_vanaf: '2026-12-02T19:00:00Z' }), ms('2026-12-02T12:00:00Z')), false);   // Davids Vanavond: ander toon_vanaf
  assert.strictEqual(f(kaart({ toon_vanaf: '2026-12-30T19:00:00Z' }), ms('2026-12-30T12:00:00Z')), false);   // Codex ZOU 1: Vanavond op de verschijndag zelf
  assert.strictEqual(f(kaart({ herkomst: { module: 'kalender', herinnering: { vrij: true } } }), ms('2026-12-02T12:00:00Z')), false);   // zonder merk
  assert.strictEqual(f(kaart({ sleutel: 'wv-123' }), ms('2026-12-02T12:00:00Z')), false);   // geen herinneringskaart
  assert.strictEqual(f(kaart({ toon_vanaf: null }), ms('2026-12-02T12:00:00Z')), false);
});
test('seintje: zonder nu alleen het merk', function () {
  assert.strictEqual(f(kaart()), true);
  assert.strictEqual(f(kaart({ toon_vanaf: '2026-12-02T19:00:00Z' })), false);
});
test('server.js: wachtregel en seintje gebruiken het merk, route geeft toon_vanaf door', function () {
  assert.match(src, /appVjWacht\(p, nu\) && !\(split && appVjIsSocev\(p\)\) && !appVjHerinneringLater\(p, nu\)/);
  assert.match(src, /const t = Math\.max\(Date\.parse\(p\.aangemaakt \|\| ''\), appVjHerinneringLater\(p\) \? Date\.parse\(p\.toon_vanaf\) : -Infinity\);/);
  assert.match(src, /toon_vanaf: typeof d\.toon_vanaf === 'string' \? d\.toon_vanaf\.trim\(\)\.slice\(0, 10\) : ''/);
  assert.match(src, /zet: async function \(p\) \{ const r = await appSbRpc\('mk_voor_jou_zet', \{ p: p \}\); appStaat\.vjCache = null; return r; \}/);
});

test('David 23-12: wat hij moet doen staat voluit op de kaart, en maar een keer', function () {
  const HK = require('../herinnering-kaart.js');
  const wat = 'In de bank een tweede periodieke overboeking naar Voorbeeld Holding B.V. (NL00BANK0123456789): € 36,04 per maand op de 1e, eerste keer 1-1-2027, laatste 1-2-2054, '
    + "omschrijving 'Afbetaling aanvullende lening voorbeeldstraat, zoals in het addendum'. De bestaande overboeking blijft daarnaast gewoon doorlopen; niet samenvoegen. Controleer op 1-1 of allebei zijn afgeschreven en EINDE.";
  const titel = 'Holding — vaste opdracht € 36,04/mnd instellen voor de extra aflossing van de tweede lening';
  const k = HK.kaart({ sleutel: '', datum: '2026-12-28', titel: titel, entiteit: 'Holding', actie: wat }, '2026-12-23', null);
  assert.strictEqual(k.stappen[0], wat);
  assert.ok(!k.stappen.join(' ').includes('…') && !k.waarom.includes('…'));
  assert.ok(k.waarom.includes(titel) && !k.waarom.includes('periodieke overboeking') && k.waarom.length <= 400 && k.titel.length <= 90);
  const zonder = HK.kaart({ sleutel: '', datum: '2026-12-28', titel: titel, entiteit: '', actie: '' }, '2026-12-23', null);
  assert.strictEqual(zonder.stappen[0], titel);
  const stap = new Function('appKort', 'appVjGewoon', knip('appVjStap') + '\nreturn appVjStap;')((s, n) => (s.length > n ? s.slice(0, n) + '…' : s), (s) => s);
  assert.strictEqual(stap(wat).tekst, wat);
});
