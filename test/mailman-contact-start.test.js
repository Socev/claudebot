// wv4565: de contactencache van de Intake-poort (V3) wordt bij het opstarten gevuld, zonder poortaanroep, en ververst op een
// eigen klok (unref). Knipt het blok mailmanContact:begin/end uit server.js en draait het in een vm met een nep-databank.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BRON = require(require('path').join(__dirname, 'server-bron.js')).plat();
const b = BRON.indexOf('/* mailmanContact:begin'), e = BRON.indexOf('/* mailmanContact:end */');
assert.ok(b > 0 && e > b, 'blok mailmanContact:begin/end niet gevonden in server.js');
const BLOK = BRON.slice(b, e);

function ctx(antwoord) {
  const c = { klokken: [], fouten: [], vragen: 0 };
  c.sandbox = {
    Date, Promise, Set, JSON, String, Array, Error,
    sbBeheerQuery: function () {
      c.vragen++;
      const a = typeof antwoord === 'function' ? antwoord() : antwoord;
      if (a === null) return Promise.resolve(null);
      return Promise.resolve(new Response(JSON.stringify(a.body), { status: a.status || 201 }));
    },
    logError: function (w, x) { c.fouten.push(w + ': ' + ((x && x.message) || x)); },
    setInterval: function (f, ms) { const t = { f, ms, unref: false }; t.unref = function () { t.ontkoppeld = true; return t; }; c.klokken.push(t); return t; },
  };
  vm.createContext(c.sandbox);
  vm.runInContext(BLOK + '\n;this.__ = { mailmanContact, mailmanContactStart, mailmanContactAdressen };', c.sandbox);
  c.x = c.sandbox.__;
  return c;
}
const rust = function () { return new Promise(function (r) { setImmediate(r); }); };

test('start vult de cache zonder poortaanroep; eerste poortaanroep krijgt meteen de set', async () => {
  const c = ctx({ body: [{ e: 'vriend@thuis.invalid' }, { e: 'buur@straat.invalid' }] });
  c.x.mailmanContactStart();
  await rust(); await rust();
  assert.equal(c.vragen, 1);
  assert.ok(c.x.mailmanContact.set instanceof Object && c.x.mailmanContact.set.has('vriend@thuis.invalid'));
  const s = c.x.mailmanContactAdressen();
  assert.ok(s && s.has('buur@straat.invalid'), 'eerste poortaanroep na start mag geen null meer krijgen');
  assert.equal(c.vragen, 1, 'binnen het uur geen tweede databankvraag');
  assert.deepEqual(c.fouten, []);
});

test('eigen klok: elke 5 min nakijken, ontkoppeld (unref), ververst na een uur', async () => {
  const c = ctx({ body: [{ e: 'vriend@thuis.invalid' }] });
  c.x.mailmanContactStart();
  await rust(); await rust();
  assert.equal(c.klokken.length, 1);
  assert.equal(c.klokken[0].ms, 5 * 60 * 1000);
  assert.ok(c.klokken[0].ontkoppeld, 'klok moet unref zijn');
  c.klokken[0].f(); await rust(); await rust();
  assert.equal(c.vragen, 1, 'binnen het uur slaat de klok over');
  c.x.mailmanContact.op -= 61 * 60 * 1000;
  c.klokken[0].f(); await rust(); await rust();
  assert.equal(c.vragen, 2, 'na een uur ververst de klok zonder poortaanroep');
});

test('databank weg of leeg bij de start: null (= oude gedrag), na 5 min een nieuwe poging die wel lukt', async () => {
  let n = 0;
  const c = ctx(function () { n++; return n === 1 ? null : { body: [{ e: 'vriend@thuis.invalid' }] }; });
  c.x.mailmanContactStart();
  await rust(); await rust();
  assert.equal(c.x.mailmanContactAdressen(), null);
  assert.ok(c.fouten.some(function (f) { return f.indexOf('mailman-poort-contacten') === 0; }));
  c.klokken[0].f(); await rust(); await rust();
  assert.equal(c.vragen, 1, 'binnen 5 min geen nieuwe poging');
  c.x.mailmanContact.op -= 6 * 60 * 1000;
  c.klokken[0].f(); await rust(); await rust();
  assert.equal(c.vragen, 2);
  assert.ok(c.x.mailmanContactAdressen().has('vriend@thuis.invalid'));
});

test('server.js start de verversing direct na het maken van MailMan', () => {
  const i = BRON.indexOf('const mailman = (function () {');
  const j = BRON.indexOf('if (mailman) mailmanContactStart();');
  assert.ok(i > 0 && j > i, 'mailmanContactStart() moet na de MailMan-maker staan');
  assert.ok(j - i < 4000, 'mailmanContactStart() hoort direct onder de MailMan-maker');
});
