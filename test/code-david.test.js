'use strict';
// wv4705 (systeemreview 8-12, A5): code-apps.js davidInLog — typte of tikte David ooit in een app-gesprek? Verzonnen regels.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const C = require(path.join(__dirname, '..', 'code-apps.js'));

test('alleen agentrapporten = niet gebruikt', () => {
  const log = [{ t: '2026-11-21T13:28:47Z', soort: 'socev', bron: 'agentrapport', antwoord: 'Rapport' }, { soort: 'socev', bron: 'agentrapport' }].map((o) => JSON.stringify(o)).join('\n') + '\n';
  assert.strictEqual(C.davidInLog(log), false);
});
test('een getypt bericht of een knopdruk = gebruikt', () => {
  assert.strictEqual(C.davidInLog(JSON.stringify({ soort: 'socev' }) + '\n' + JSON.stringify({ soort: 'bericht', tekst: 'kan dit anders?' })), true);
  assert.strictEqual(C.davidInLog(JSON.stringify({ soort: 'knop', keuze: 'ja' })), true);
});
test('leeg, kapot of tekst met het woord bericht telt niet', () => {
  assert.strictEqual(C.davidInLog(''), false);
  assert.strictEqual(C.davidInLog(null), false);
  assert.strictEqual(C.davidInLog('{"soort":"bericht'), false);
  assert.strictEqual(C.davidInLog(JSON.stringify({ soort: 'socev', antwoord: '"soort":"bericht"' })), false);
});
