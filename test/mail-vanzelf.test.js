'use strict';
// wv5044: "Wat Socev met je mail doet" (mail-vanzelf.js) en de dichte schrijfroutes van het Mail-scherm. Verzonnen gegevens; raakt /opt/data niet.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const M = require('../mail-vanzelf.js');
const NU = Date.parse('2026-12-24T08:00:00Z'), vers = '2026-12-20T10:00:00.000Z', oud = '2026-12-01T10:00:00.000Z';
const db = function (sql) { const d = new DatabaseSync(':memory:'); d.exec(sql); return function (q, w) { return d.prepare(q).all(...(w || [])); }; };
const basis = function (o) {
  return Object.assign({ nu: function () { return NU; }, fout: function () {},
    register: function () { return [{ id: 'mailman-prive-labels', status: 'aan', bron: [{ datum: '2026-10-30' }, { datum: '2026-10-29' }] }, { id: 'ecobank-archief', status: 'uit', bron: [{ datum: '2026-11-02' }] },
      { id: 'inkoop-direct-knop', status: 'aan', bron: [{ datum: '22-11-2026' }] }, { id: 'nieuwsbrieven-wegzetten', status: 'gebouwd maar uit', bron: [] }]; },
    mailman: db("CREATE TABLE aanbod (postvak, gmail_id, soort, eraf, tijd, uitkomst); CREATE TABLE postvak (id, stand); CREATE TABLE stroom (id, gelezen, archief);" +
      "INSERT INTO postvak VALUES ('gmail:david','live'),('gmail:groenhouten','schaduw'); INSERT INTO stroom VALUES ('factuur',1,0);" +
      "INSERT INTO aanbod VALUES ('gmail:david','a','besluit','[]','" + vers + "','ok'),('gmail:david','a','besluit','[]','" + vers + "','ok'),('gmail:david','b','besluit','[\"UNREAD\"]','" + vers + "','ok')," +
      "('gmail:david','c','besluit','[]','" + vers + "','overgeslagen'),('gmail:david','d','besluit','[]','" + oud + "','ok'),('gmail:groenhouten','e','besluit','[]','" + vers + "','ok');"),
    opdracht: db("CREATE TABLE opdracht (soort, status, klaar, gezien); INSERT INTO opdracht VALUES ('kring','concept','" + vers + "','" + vers + "'),('kring','klaar','" + vers + "','" + vers + "'),('antwoord','concept','" + vers + "','" + vers + "');"),
    ronde: db("CREATE TABLE verzending (status, klaar); CREATE TABLE handeling (status, gemaakt); INSERT INTO verzending VALUES ('verstuurd','" + vers + "'),('teruggedraaid','" + vers + "');"),
    verlof: db("CREATE TABLE meta (sleutel, waarde); INSERT INTO meta VALUES ('stand','{}'),('a4-mail:2026-12','{\"status\":\"verstuurd\",\"verzonden_op\":\"" + vers + "\"}'),('a4-mail:2026-11','{\"status\":\"verstuurd\",\"verzonden_op\":\"" + oud + "\"}'),('a4-mail:2026-10','{\"status\":\"concept\"}');"),
    concepten: db("CREATE TABLE vervang (status, auto, klaar_op, gezet); INSERT INTO vervang VALUES ('vervangen',1,'" + vers + "','" + vers + "'),('vervangen',0,'" + vers + "','" + vers + "');"),
    facturen: function () { throw new Error('dicht'); },
    kring: function () { return { aan: true }; }, sluit: function () { return { dagen: { '2026-12-20': { tel: { prullenbak_filter: 3 } }, '2026-11-01': { tel: { prullenbak_filter: 9 } } } }; },
    conceptregister: function () { return [{ soort: 'herinnering-auto', aangemaakt: vers }, { soort: 'herinnering-auto', aangemaakt: oud }, null]; },
    ochtendlog: function () { return [{ status: 'gereserveerd', tijd: vers }, { status: 'klaar', concept_id: 'r1', tijd: vers }]; },
    databank: async function (q) { return [{ n: /'david'/.test(q) ? '7' : '2' }]; }, pot: async function () { return [{ n: 0 }]; }, volgt: async function () { return { ok: true, draden: [{}, {}] }; },
    workflows: async function () { return { op: 'x', lijst: [{ id: 'nieuw1', name: 'Iets nieuws', active: true, nodes: [{ name: 'Weg ermee', type: 'n8n-nodes-base.gmail', parameters: { resource: 'message', operation: 'delete' } }] }] }; } }, o || {});
};
const regel = function (j, id) { return j.regels.find(function (r) { return r.id === id; }); };

test('telt per mail één keer, alleen gelukt en binnen 14 dagen; elke regel los', async function () {
  const j = await M.maak(basis()).overzicht();
  assert.equal(regel(j, 'label-prive').n, 2);
  assert.equal(regel(j, 'factuur-gelezen').n, 1);
  assert.equal(regel(j, 'kring').n, 1);
  assert.equal(regel(j, 'dm-exact').n, 1);
  assert.equal(regel(j, 'concept-vervang').n, 1);
  assert.equal(regel(j, 'herinnering').n, 1);
  assert.equal(regel(j, 'ochtend').n, 1);
  assert.equal(regel(j, 'brain-prive').n, 7);
  assert.equal(regel(j, 'volgt').n, 2);
  assert.equal(regel(j, 'verlof-a4').n, 1);
  assert.equal(regel(j, 'nogbetalen').n, null, 'databank dicht = niet te tellen, geen nul');
  assert.equal(j.filters, 3);
});
test('stand en akkoord: uit het register, eerste datum in beide schrijfwijzen; zonder rij zegt hij dat', async function () {
  const j = await M.maak(basis()).overzicht();
  assert.deepEqual([regel(j, 'label-prive').sinds, regel(j, 'label-prive').register, regel(j, 'label-prive').aan], ['2026-10-29', true, true]);
  assert.equal(regel(j, 'inkoop-knop').sinds, '2026-11-22');
  assert.equal(regel(j, 'label-dm').aan, false, 'postvak niet live');
  assert.equal(regel(j, 'factuur-archief').aan, false, 'archief-vinkje uit');
  assert.equal(regel(j, 'ecobank').aan, false, 'registerrij uit');
  assert.deepEqual([regel(j, 'kring').register, regel(j, 'kring').nooit], [false, true]);
  assert.deepEqual([regel(j, 'volgt').register, regel(j, 'volgt').nooit], [false, false]);
  assert.ok(j.uitstaand.includes('nieuwsbrieven vanzelf uit je inbox'));
});
test('postvak in de schaduw: ook de factuurregels staan dan uit, al staat hun vinkje aan (Codex MOET 1)', async function () {
  const j = await M.maak(basis({ mailman: db("CREATE TABLE aanbod (postvak, gmail_id, soort, eraf, tijd, uitkomst); CREATE TABLE postvak (id, stand); CREATE TABLE stroom (id, gelezen, archief); INSERT INTO postvak VALUES ('gmail:david','schaduw'); INSERT INTO stroom VALUES ('factuur',1,1);") })).overzicht();
  assert.deepEqual(['factuur-gelezen', 'factuur-archief'].map(function (i) { return regel(j, i).aan; }), [false, false]);
});
test('register onleesbaar: nergens beweren dat iets niet is goedgekeurd', async function () {
  const j = await M.maak(basis({ register: function () { throw new Error('stuk'); } })).overzicht();
  assert.equal(regel(j, 'kring').nooit, false); assert.equal(regel(j, 'label-prive').register, null); assert.deepEqual(j.uitstaand, []);
});
test('vreemd: elke schrijvende knoop buiten de lijst, ook in een bekende workflow; lezen, uit en inactief niet', function () {
  const k = function (type, parameters, name, extra) { return Object.assign({ type: 'n8n-nodes-base.' + type, parameters, name: name || 'k' }, extra || {}); };
  const H = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  for (const [n, ja] of [[k('gmail', {}), true], [k('gmail', { operation: 'getAll' }), false], [k('gmail', { resource: 'label', returnAll: true }), false], [k('gmail', { resource: 'thread' }), false], [k('gmail', { resource: 'thread', operation: 'trash' }), true],
    [k('gmail', { resource: 'draft' }), true], [k('httpRequest', { url: H }), false], [k('httpRequest', { url: H, method: 'POST' }), true], [k('httpRequest', { url: "={{ 'https://gmail.googleapis.com/x/' + $json.id }}", method: 'DELETE' }), true],
    [k('httpRequest', { url: 'https://voorbeeld.invalid', method: 'POST' }), false], [k('emailSend', {}), true], [k('gmail', {}, 'k', { disabled: true }), false], [k('gmailTrigger', {}), false]]) assert.equal(M.schrijftKnoop(n), ja, JSON.stringify(n));
  const wf = function (id, active, name) { return { id, name: 'W', active, nodes: [k('gmail', {}, name)] }; };
  assert.equal(M.vreemd([wf('x', true, 'a'), wf('y', false, 'a')]).length, 1);
  assert.equal(M.vreemd([wf('ruUxLjRmYxgM8jzp', true, 'Gmail concept aanmaken')]).length, 0);
  assert.equal(M.vreemd([wf('ruUxLjRmYxgM8jzp', true, 'Nieuwe knoop')]).length, 1);
});
test('elke registerrij die de lijst noemt heeft een geldige vorm, en de mailstromen in het echte register staan op de lijst', function (t) {
  const f = '/opt/data/mk-scripts/toestemmingen.json';
  if (!fs.existsSync(f)) return t.skip('geen register (CI)');
  const genoemd = new Set(M.REGELS.map(function (r) { return r.rij; }).concat(M.UIT_RIJEN.map(function (r) { return r.rij; })));
  const over = JSON.parse(fs.readFileSync(f, 'utf8')).rijen.filter(function (r) { return /mail|gmail|doktersmaten/i.test([r.onderdeel, r.waar, r.soort].join(' ')) && !genoemd.has(r.id); }).map(function (r) { return r.id; });
  // bewust niet op de lijst: grenzen, wat niet gebouwd is, en knoppen of concepten op Davids eigen vraag
  assert.deepEqual(over.filter(function (x) { return !['prive-grens', 'doktersmaten-grens', 'uitnodiging-archiveren', 'mailman-socev-labels', 'mailconcept-doktersmaten', 'pot-afschrift-knop', 'mail-versturen-knop'].includes(x); }), []);
});
test('server.js: de zeven schrijfroutes van het Mail-scherm zijn dicht vóór elke koppeling; lezen en de extensie blijven', function () {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const m = /const MAIL_SCHERM_DICHT = new Set\(\[([^\]]+)\]\);/.exec(s);
  const dicht = [...m[1].matchAll(/'([^']+)'/g)].map(function (x) { return x[1]; });
  assert.deepEqual(dicht.sort(), ['POST /app/mail/naar', 'POST /app/mail/todo', 'POST /app/mail/todo/voorstel', 'POST /app/mail/voorwerk/gmail', 'POST /app/mail/voorwerk/maak', 'POST /app/mail/wijzig', 'POST /app/mailman/naar']);
  assert.match(s, /const MAIL_SCHERM_AAN = process\.env\.MAIL_SCHERM === 'aan';/);
  const poort = s.indexOf('if (!MAIL_SCHERM_AAN && MAIL_SCHERM_DICHT.has(route)) return appWeiger(res, 410');
  assert.ok(poort > 0);
  for (const r of dicht) assert.ok(s.indexOf("route === '" + r + "'") === -1 || s.indexOf("route === '" + r + "'") > poort, r);
  assert.ok(s.indexOf("route.indexOf('POST /app/mailman/') === 0") > poort);
});
