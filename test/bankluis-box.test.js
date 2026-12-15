'use strict';
// wv4817: bankBoxRij (server-delen/bankluis.js) gaf de melding van de Facturen-koerier (bron facturen-direct) de bunq-kop
// "bunq-leesroute geweigerd" (vals alarm 3-12 en 14-12). Nu eigen tak; bunq-kop alleen zonder bron of met bron bunq.
// Alles verzonnen; raakt geen pod, vault of bank. Draaien: node --test test/bankluis-box.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'bankluis.js'), 'utf8');
const st = src.indexOf('function bankBoxRij(m)'), en = src.indexOf('const BANK_LET_OP');
let geschreven = null;
const box = 'kop\n\n## [log] 2026-01-01 10:00 — verzonnen rij\n- status: open\n';
const ctx = { path, VAULT: '/verzonnen', VV: () => ({ lees: () => box, schrijf: (p, t) => { geschreven = t; } }), logError: (w, e) => { throw e; } };
vm.createContext(ctx); vm.runInContext(src.slice(st, en) + ';this.f=bankBoxRij;', ctx);
const rij = (m) => { geschreven = null; ctx.f(m); return geschreven; };
const kop = (m) => rij(m).split('\n').find((r) => r.startsWith('## [direct]'));

test('Facturen-koerier krijgt een eigen kop, niet de bunq-kop', () => {
  for (const k of ['directe verzending onzeker', 'directe verzending werd concept']) {
    const t = rij({ bron: 'facturen-direct', kop: k, tekst: 'verzonnen tekst' });
    assert.match(t, new RegExp('Facturen-koerier: ' + k));
    assert.doesNotMatch(t, /bunq-leesroute|server_public_key/);
    assert.match(t, /- gemeten: verzonnen tekst/);
  }
});
test('bunq-fouten houden hun kop', () => {
  assert.match(kop({ reden: 'handtekening', tekst: 'x' }), /bunq-leesroute geweigerd: antwoord zonder geldige handtekening/);
  assert.match(kop({ reden: 'toegang', tekst: 'x' }), /bunq-leesroute geweigerd: thuis-IP gewijzigd/);
  assert.match(kop({ bron: 'bunq', reden: 'staat', tekst: 'x' }), /bunq: staat\.json ontbreekt/);
});
test('onbekende bron valt niet meer in de bunq-tak', () => {
  const k = kop({ bron: 'iets-nieuws', kop: 'k', tekst: 'x' });
  assert.match(k, /onbekende bron iets-nieuws/);
  assert.doesNotMatch(k, /bunq/);
});
