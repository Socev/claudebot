'use strict';
// test/mail-tekst.test.js — wv5051: tekst van een mail die alleen html heeft. Alle mails verzonnen. node --test test/mail-tekst.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const { htmlTekst, vulTekst } = require(path.join(ROOT, 'mail-tekst.js'));
const MAIL = '<!DOCTYPE html PUBLIC "x"><html><head><title>Titel weg</title><style>p { color: red } a > b {}</style></head><body><!--[if mso]><p>alleen Outlook</p><![endif]-->' +
  '<div style="display:none;max-height:0px">Voorbeeldtekst <div>dieper</div> weg &zwnj;&#847;</div><script>var x = "<p>";</script>' +
  '<p>Beste David,</p><p>Kun je v&oacute;&oacute;r 8 januari\n laten weten of het bedrag van &euro;&nbsp;120,00 klopt?</p><table><tr><td>Aantal</td><td>3</td></tr><tr><td>Prijs</td><td>&lt; 40</td></tr></table>' +
  '<img alt="a > b" src="x"><p>Groet,<br>Piet Proef &amp; Zn&#46;</p><!--[if !mso]><!--><p>Tot ziens</p><!--<![endif]--></body></html>';

test('html-mail: opmaak, script en verborgen voorbeeldtekst weg, regels en tekens behouden', function () {
  assert.strictEqual(htmlTekst(MAIL).replace(/\n+/g, '\n'), 'Beste David,\nKun je vóór 8 januari laten weten of het bedrag van € 120,00 klopt?\nAantal 3\nPrijs < 40\nGroet,\nPiet Proef & Zn.\nTot ziens');
});
test('rare html: kapotte tags, verborgen element zonder einde, pre, losse <, leeg', function () {
  assert.strictEqual(htmlTekst('<div style="display:none">a<p>Tekst die er wel moet zijn'), 'a\nTekst die er wel moet zijn');
  assert.strictEqual(htmlTekst('als 3 < 5 dan <b>ja</b>'), 'als 3 < 5 dan ja');
  assert.strictEqual(htmlTekst('<pre>regel 1\nregel 2</pre>'), 'regel 1\nregel 2');
  assert.strictEqual(htmlTekst('<BR>twee pakketten<a href="x'), 'twee pakketten');
  assert.strictEqual(htmlTekst('<p style="max-height:0.5em">blijft</p>'), 'blijft');
  assert.strictEqual(htmlTekst('&#146;s avonds &amp;lt; &onbekend;'), '’s avonds &lt; &onbekend;');
  for (const x of [null, undefined, '', '<img src="x">', '<style>p{}']) assert.strictEqual(htmlTekst(x), '');
});
test('kwaadaardig lange html blijft snel', function () {
  for (const x of ['<a "', '<', '<div style="display:none">', '<!--', '<style>', '&#1', '<p \'']) {
    const t = Date.now(); htmlTekst(x.repeat(Math.ceil(400000 / x.length))); assert.ok(Date.now() - t < 2500, x + ' ' + (Date.now() - t) + ' ms');
  }
});
test('vulTekst: bestaande tekst blijft, html eerst, dan pas los lezen; een fout breekt het gesprek niet', async function () {
  const b = [{ id: 'a', tekst: 'eigen tekst', html: '<p>anders</p>' }, { id: 'b', tekst: ' \n', html: '<p>uit html</p>' }, { id: 'c', tekst: '', html: '', html_te_groot: true }, { id: 'd', tekst: '', html: '<img>' }, { id: 'e', tekst: '', html: '' }];
  const gelezen = [], fouten = [];
  await vulTekst(b, async function (id) { gelezen.push(id); if (id === 'd') throw new Error('luik'); return id === 'c' ? { id: 'c', tekst: 'los gelezen' } : { id: 'ander', tekst: 'van een andere mail' }; }, function (e) { fouten.push(e.message); });
  assert.deepStrictEqual(b.map(function (x) { return x.tekst; }), ['eigen tekst', 'uit html', 'los gelezen', '', '']);
  assert.deepStrictEqual(gelezen, ['c', 'd', 'e']); assert.deepStrictEqual(fouten, ['luik']);
  const lang = [{ id: 'f', tekst: '', html: '<p>' + 'woord '.repeat(5000) + '</p>' }]; await vulTekst(lang, null, null);
  assert.strictEqual(lang[0].tekst.length, 20000); assert.strictEqual(lang[0].tekst_afgekapt, true);
});
test('koppeling: mailGesprekLees vult aan, en de module gaat mee in de release', async function () {
  assert.match(fs.readFileSync(path.join(ROOT, 'uitrol.sh'), 'utf8'), /^RELEASE_OPTIONEEL="[^"]*\bmail-tekst\.js\b/m);
  const vraag = [];
  const D = require(path.join(ROOT, 'server-delen', 'voorwerk-onderzoeksrun-leesluik-voor.js'))({ podMap: ROOT, require: function (n) { return require(n.startsWith('./') ? path.join(ROOT, n) : n); }, fs, path, logError: function () {},
    appAgendaApi: async function (d) { vraag.push(d.actie); return d.actie === 'mail_gesprek' ? { berichten: [{ id: 'a', tekst: '', html: MAIL }, { id: 'b', tekst: '', html: '' }] } : { id: d.id, tekst: 'los' }; } });
  const g = await D.mailGesprekLees('x');
  assert.match(g.berichten[0].tekst, /^Beste David,/); assert.strictEqual(g.berichten[1].tekst, 'los'); assert.deepStrictEqual(vraag, ['mail_gesprek', 'mail_lezen']);
});
