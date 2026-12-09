'use strict';
// wv4731 (systeemreview C1d): toets tools/klokken.js — elke setInterval-plek in de pod-code staat in het register. Kruisproeven op een kopie in
// een wegwerpmap: een nieuwe klok, een extra plek met een bekende sleutel, een regel erbij in de handwerklijst en een gewijzigde basis geven rood.
// Toetsdata verzonnen. Gebruik: node --test test/klokken.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const K = require('../tools/klokken.js');
const WORTEL = path.join(__dirname, '..');

function kopie() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wv4731-'));
  const code = K.scan(WORTEL);
  for (const f of new Set(Object.keys(code).map((k) => k.split(':')[0]).concat(['werkers.js', 'pod-klok.js', 'managers.js']))) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.copyFileSync(path.join(WORTEL, f), path.join(d, f));
  }
  fs.mkdirSync(path.join(d, 'tools'));
  fs.copyFileSync(path.join(WORTEL, K.BASIS_BESTAND), path.join(d, K.BASIS_BESTAND));
  fs.copyFileSync(path.join(WORTEL, K.HANDWERK_BESTAND), path.join(d, K.HANDWERK_BESTAND));
  return d;
}
function keurIn(d) {
  const o = K.laad(d);
  return K.keur(o);
}

test('de echte repo is groen', () => {
  const r = K.keur(K.laad(WORTEL));
  assert.deepStrictEqual(r.fouten, []);
  assert.ok(r.telling.plekken >= 100 && r.telling.bij_werker >= 17, JSON.stringify(r.telling));
});

test('sleutel: naam als argument, anders de eerste aanroep zonder taalwoorden', () => {
  assert.strictEqual(K.sleutelUit('fooTik, 1000)'), 'fooTik');
  assert.strictEqual(K.sleutelUit('function () { if (rolPrimair()) barTik(); }, 5)'), 'rolPrimair');
  assert.strictEqual(K.sleutelUit('function () { try { x.y.tik(); } catch (e) {} }, 5)'), 'x.y.tik');
});

test('kruisproef: een nieuwe klok in server.js = rood', () => {
  const d = kopie();
  fs.appendFileSync(path.join(d, 'server.js'), '\nsetInterval(function () { nieuweRondeTik(); }, 60000).unref();\n');
  const r = keurIn(d);
  assert.ok(r.fouten.some((f) => /nieuwe klok buiten het register: server\.js:nieuweRondeTik/.test(f)), r.fouten.join('\n'));
});

test('kruisproef: een nieuwe module met een klok = rood', () => {
  const d = kopie();
  fs.writeFileSync(path.join(d, 'nieuw-ding.js'), "'use strict';\nsetInterval(rondje, 1000);\n");
  assert.ok(keurIn(d).fouten.some((f) => /nieuw-ding\.js:rondje/.test(f)));
});

test('kruisproef: nog een plek achter een bekende sleutel (rolPrimair) = rood', () => {
  const d = kopie();
  fs.appendFileSync(path.join(d, 'server.js'), '\nsetInterval(function () { if (rolPrimair()) ietsAnders(); }, 60000);\n');
  assert.ok(keurIn(d).fouten.some((f) => /server\.js:rolPrimair staat \d+× in de code/.test(f)));
});

test('kruisproef: regel erbij in de handwerklijst = rood (alleen krimpen)', () => {
  const d = kopie();
  fs.appendFileSync(path.join(d, 'server.js'), '\nsetInterval(function () { nieuweRondeTik(); }, 60000);\n');
  fs.appendFileSync(path.join(d, K.HANDWERK_BESTAND), 'server.js:nieuweRondeTik\n');
  assert.ok(keurIn(d).fouten.some((f) => /niet in de basis van 9-12/.test(f)));
  const d2 = kopie();
  fs.appendFileSync(path.join(d2, 'server.js'), '\nsetInterval(function () { if (rolPrimair()) ietsAnders(); }, 60000);\n');
  // wv4735: de lijst krimpt met C1g (delen); voeg zoveel regels toe dat hij boven de bevroren basis komt
  const basisRol = JSON.parse(fs.readFileSync(path.join(d2, K.BASIS_BESTAND), 'utf8'))['server.js:rolPrimair'] || 0;
  const nuRol = fs.readFileSync(path.join(d2, K.HANDWERK_BESTAND), 'utf8').split('\n').filter((r) => r === 'server.js:rolPrimair').length;
  fs.appendFileSync(path.join(d2, K.HANDWERK_BESTAND), 'server.js:rolPrimair\n'.repeat(basisRol - nuRol + 1));
  assert.ok(keurIn(d2).fouten.some((f) => /mag alleen krimpen/.test(f)));
});

test('kruisproef: bevroren basis wijzigen = rood', () => {
  const d = kopie();
  const p = path.join(d, K.BASIS_BESTAND), b = JSON.parse(fs.readFileSync(p, 'utf8'));
  b['server.js:nieuweRondeTik'] = 1; fs.writeFileSync(p, JSON.stringify(b, null, 1) + '\n');
  assert.ok(keurIn(d).fouten.some((f) => /bevroren basis/.test(f)));
});

test('kruisproef: klok weg uit de code maar nog in het register = rood (dood register)', () => {
  const o = K.laad(WORTEL);
  // wv4744: de sleutel volgt de klok als zijn blok naar server-delen/ verhuist
  const vz = Object.keys(o.code).find((k) => /:vaultzoekTik$/.test(k));
  const code = Object.assign({}, o.code); delete code[vz];
  assert.ok(K.keur(Object.assign({}, o, { code: code })).fouten.some((f) => f.indexOf(vz + ' staat in het register maar niet') >= 0));
});

test('kruisproef: geduid en toch op de handwerklijst = rood; pod-klok zonder n8n-werker = rood', () => {
  const o = K.laad(WORTEL);
  const vz = Object.keys(o.code).find((k) => /:vaultzoekTik$/.test(k));
  assert.ok(K.keur(Object.assign({}, o, { handwerk: o.handwerk.concat([vz]) })).fouten.some((f) => /haal hem uit de handwerklijst/.test(f)));
  assert.ok(K.keur(Object.assign({}, o, { podKlok: o.podKlok.concat([{ klok: 'nep', id: 'Zzzzzzzzzzzzzzz9' }]) })).fouten.some((f) => /pod-klok nep/.test(f)));
  assert.ok(K.keur(Object.assign({}, o, { intern: Object.assign({}, o.intern, { 'server.js:x': 'kort' }) })).fouten.some((f) => /reden ontbreekt/.test(f)));
});

test('commentaarregel met setInterval telt niet', () => {
  const d = kopie();
  fs.appendFileSync(path.join(d, 'server.js'), '\n// setInterval(fooTik, 1000) staat hier alleen als uitleg\n  * setInterval(barTik)\n');
  assert.deepStrictEqual(keurIn(d).fouten, []);
});
