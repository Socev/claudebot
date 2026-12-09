'use strict';
// wv4471: groep, simpel, samen en de seintjeszin van Voor jou (vj-groep.js). Titels verzonnen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const G = require('../vj-groep.js');
const M = require('../vj-moment.js');
const k = (id, titel, herkomst, extra) => Object.assign({ id: id, titel: titel, soort: 'doen', herkomst: herkomst || {}, stappen: [{ tekst: 'doe het' }] }, extra || {});

test('wv4471: groep volgens de volgorde van het ontwerp', function () {
  const g = (p, v) => G.groepVan(p, v || {}, M.isSocev);
  // trefwoorden in de titel (naar de handeling): ook een kaart uit een machinekamer-klus
  assert.strictEqual(g(k(1, 'Aanzegtermijn Piet Jansen — uiterlijk 30-11', { module: 'kalender' })).groep, 'personeel');
  assert.strictEqual(g(k(2, 'Kees en Mies — aan Aurore doorgeven', { wv: [1] })).groep, 'personeel');
  assert.strictEqual(g(k(3, 'Huurfactuur 2027 — elke maand zelf versturen (toestemmingenregister)', { wv: [1], werk: true })).groep, 'geld');
  assert.strictEqual(g(k(4, '€ 1.000 extra privébuffer', {})).groep, 'geld');
  // contractering is geen personeelszaak; waarom telt niet mee
  assert.strictEqual(g(k(5, 'Contracteringsadvies 2027 — nakijken', { wv: [1], werk: true }, { waarom: 'met de contracten van vandaag' })).groep, 'todo');
  // sleutel/inlog/register bij Socev-werk → Onderhoud met tussenkopje
  const s = g(k(6, 'GitHub-sleutel van de pod — vernieuwen', { wv: [1] }));
  assert.deepStrictEqual([s.groep, s.sub], ['onderhoud', 'sleutels']);
  assert.strictEqual(g(k(7, 'Iets met het toestemmingenregister', { register: ['x'] })).sub, 'register');
  // sleutelwoord bij Davids eigen werk = geen onderhoud
  assert.strictEqual(g(k(8, 'Inloggen bij de belastingdienst', { wv: [1], werk: true })).groep, 'geld');
  assert.strictEqual(g(k(9, 'Inloggen op het portaal van de gemeente', { wv: [1], werk: true })).groep, 'todo');
  // module / App-doel
  assert.strictEqual(g(k(10, 'Nieuwe aanmelding', { module: 'intake' })).groep, 'intake');
  assert.strictEqual(g(k(11, 'Vier nieuwe verweerpunten erbij?', { module: 'ovis-nza' })).groep, 'nza');
  assert.strictEqual(g(k(12, 'Heeft Piet zijn brief al?', { module: 'wachter-kaarten', wachter: 'personeel' })).groep, 'personeel');
  assert.strictEqual(g(k(13, 'Kennismaking vanavond via Zoom', { module: 'kalender' })).groep, 'agenda');
  assert.strictEqual(g(k(14, 'Outlook-doorsturen aanzetten', { wv: [1], doel: { scherm: 'code', focus: 'app:facturen' } })).groep, 'geld');
  // Socev zelf → Onderhoud (Apps); doorbouw → Onderhoud; rest → Todo
  assert.deepStrictEqual([g(k(15, 'NAS — script neerzetten', { wv: [1] })).groep, g(k(15, 'NAS — script neerzetten', { wv: [1] })).sub], ['onderhoud', 'apps']);
  assert.strictEqual(g(k(16, 'Nmbrs: alles opvragen — ik bouw door', { wv: [1], doorbouw: true })).groep, 'onderhoud');
  assert.strictEqual(g(k(17, 'Laadpaal op 10 A zetten', {})).groep, 'todo');
  // kaartveld groep (naam of id) wint van trefwoorden; Davids verplaatsing van de kaart wint van alles; per bron na het kaartveld
  assert.strictEqual(g(k(18, 'Aanzegging Piet', { groep: 'Todo' })).groep, 'todo');
  assert.strictEqual(g(k(19, 'NAS — script neerzetten', { wv: [1], groep: 'onderhoud' }), { kaart: { 19: 'todo' } }).groep, 'todo');
  assert.strictEqual(g(k(20, 'Kennismaking', { module: 'kalender' }), { bron: { 'module:kalender': 'todo' } }).groep, 'todo');
  assert.strictEqual(g(k(21, 'Kennismaking', { module: 'kalender', groep: 'agenda' }), { bron: { 'module:kalender': 'todo' } }).groep, 'agenda');
  assert.strictEqual(g(k(22, 'X', { groep: 'onzin' })).groep, 'todo');
});

test('wv4471: bron voor Verplaats naar …', function () {
  assert.strictEqual(G.bronVan(k(1, 'x', { module: 'wachter-kaarten', wachter: 'personeel' })), 'module:wachter-kaarten:personeel');
  assert.strictEqual(G.bronVan(k(1, 'x', { wv: [1], doel: { scherm: 'code', focus: 'app:pma' } })), 'app:pma');
  assert.strictEqual(G.bronVan(k(1, 'x', { manager: 'ciso', wv: [1] })), 'manager:ciso');
  assert.strictEqual(G.bronVan(k(1, 'x', { wv: [1] })), null);
});

test('wv4471: simpel alleen bij één handeling zonder link, doel of meerdere stappen', function () {
  assert.strictEqual(G.simpelVan(k(1, 'Laadpaal op 10 A zetten', {})), true);
  assert.strictEqual(G.simpelVan(k(1, 'x', {}, { stappen: [{ tekst: 'a' }, { tekst: 'b' }] })), false);
  assert.strictEqual(G.simpelVan(k(1, 'x', {}, { stappen: [{ tekst: 'a', commando: 'ls' }] })), false);
  assert.strictEqual(G.simpelVan(k(1, 'x', { doel: { scherm: 'sleutelbos' } })), false);
  assert.strictEqual(G.simpelVan(k(1, 'x', {}, { waarom: 'zie https://voorbeeld.nl' })), false);
  assert.strictEqual(G.simpelVan(k(1, 'x', {}, { soort: 'besluit' })), false);
  assert.strictEqual(G.simpelVan(k(1, 'x', { simpel: true }, { stappen: [{ tekst: 'a' }, { tekst: 'b' }] })), true);
  assert.strictEqual(G.simpelVan(k(1, 'x', { simpel: false })), false);
});

test('wv4471: dezelfde zaak uit twee bronnen wordt één regel', function () {
  const l = [
    { id: 10, titel: 'Aanzegtermijn Piet Jansen — uiterlijk 30-11', groep: 'personeel', bron: 'module:kalender', deadline: '2026-11-30' },
    { id: 11, titel: 'Heeft Piet zijn schriftelijke aanzegging al gekregen?', groep: 'personeel', bron: 'module:wachter-kaarten:personeel', deadline: null },
    { id: 12, titel: 'Kees en Mies — aan Aurore doorgeven', groep: 'personeel', bron: null, deadline: '2026-12-03' },
    { id: 13, titel: 'Aurore — kopie van de getekende brief', groep: 'personeel', bron: null, deadline: '2026-12-01' },
  ];
  assert.deepStrictEqual(G.samenVoeg(l), { 11: 10 });
  // zelfde bron: niet samen; andere groep: niet samen; geen datum: niet samen
  assert.deepStrictEqual(G.samenVoeg([Object.assign({}, l[0]), Object.assign({}, l[1], { bron: 'module:kalender' })]), {});
  assert.deepStrictEqual(G.samenVoeg([Object.assign({}, l[0]), Object.assign({}, l[1], { groep: 'todo' })]), {});
  assert.deepStrictEqual(G.samenVoeg([Object.assign({}, l[0], { deadline: null }), l[1]]), {});
});

test('wv4471: de zin van het seintje, alleen groepsnamen en aantallen', function () {
  assert.strictEqual(G.bundelZin(['todo', 'todo', 'geld', 'onderhoud']), '3 nieuw: 2 Todo, 1 Facturen en geld · 1 onderhoud wacht op jou');
  assert.strictEqual(G.bundelZin(['onderhoud', 'onderhoud']), '2 onderhoud wacht op jou');
  assert.strictEqual(G.bundelZin([]), null);
  assert.ok(G.ZIN_RE.test(G.bundelZin(['todo', 'personeel', 'agenda', 'geld', 'intake', 'nza', 'onderhoud'])));
});

test('wv4471: server.js geeft groep per punt, het moment verbergt niets meer voor Moet iets, seintje voorjou', function () {
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /appVjGroepVelden\(p, verplaatst, vandaag\)/);
  assert.match(src, /appVjSamen\(lijst\)/);
  assert.match(src, /momentSinds: null, uitgesteld: uitgesteld/);
  assert.match(src, /route === 'POST \/app\/voor-jou\/groep'/);
  assert.match(src, /soort: 'voorjou'/);
  assert.ok(require('../seintje-soort.js').geldig('voorjou'));
});
