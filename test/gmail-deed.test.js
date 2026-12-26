'use strict';
// test/gmail-deed.test.js — wv5071: Socev deed in Gmail. MailMan, de ronde en de opdrachten met hun eigen echte tabellen; Intake en Facturen met een klein model. Alles verzonnen.
//   node --no-warnings --test test/gmail-deed.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const D = require('../gmail-deed.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-deed-'));
process.on('exit', function () { fs.rmSync(tmp, { recursive: true, force: true }); });
const NU = '2026-12-24T14:00:00.000Z', G = function (n) { return '18c7a2b3c4d5' + String(1000 + n); };
let map = 0;
function opzet(o) {
  o = Object.assign({ reg: [], ochtend: [], terug: {}, nog: null }, o);
  const dir = path.join(tmp, String(++map)); fs.mkdirSync(dir);
  const s = { t: Date.parse(NU), fouten: [], stuk: null };
  const mm = require('../mailman.js').maak({ dir, nu: function () { return s.t; }, fout: function () {} });
  const m = new DatabaseSync(path.join(dir, 'mailman.sqlite'));
  const ronde = require('../gmail-ronde.js').maak({ dir, io: { fout: function () {} } })._db(), opdr = require('../gmail-opdracht.js').maak({ dir, io: {} })._db();
  const intake = new DatabaseSync(':memory:'), fac = new DatabaseSync(':memory:');
  intake.exec('CREATE TABLE stuk (stuk_id TEXT, bron TEXT, bron_id TEXT, versie INTEGER DEFAULT 1); CREATE TABLE live_stuk (stuk_id TEXT, staat TEXT, keuze TEXT); CREATE TABLE uitvoering (id INTEGER PRIMARY KEY, stuk_id TEXT, lens TEXT, doel TEXT)');
  fac.exec('CREATE TABLE bron (id TEXT, naam TEXT); CREATE TABLE bericht (id TEXT, bron TEXT, message_id TEXT, draad_id TEXT, onderwerp TEXT, afzender TEXT); CREATE TABLE factuur (id TEXT, bericht TEXT, status TEXT, leverancier_naam TEXT);' +
    'CREATE TABLE opdracht (factuur TEXT, status TEXT, modus TEXT, aangemaakt_door TEXT, doeladres TEXT, verzend_reservering_op TEXT); CREATE TABLE betaal_verzending (factuur TEXT, status TEXT, aangemaakt_door TEXT, verzonden_op TEXT)');
  fac.exec("INSERT INTO bron VALUES ('b1', 'intake:gmail:david'), ('b2', 'intake:gmail:groenhouten')");
  const dbs = { mailman: m, ronde, opdracht: opdr, intake, facturen: fac };
  const zet = function (d, tabel, r) { const k = Object.keys(r); return Number(d.prepare('INSERT INTO ' + tabel + ' (' + k.join(', ') + ') VALUES (' + k.map(function () { return '?'; }).join(', ') + ')').run(...k.map(function (x) { return r[x]; })).lastInsertRowid); };
  const h = { s, dbs, mm,
    besluit: function (n, x) { const pv = x && x.postvak || 'gmail:david'; return zet(m, 'besluit', Object.assign({ postvak: pv, gmail_id: G(n), thread_id: G(n), ontvangen: '2026-12-24T07:00:00.000Z', afzender: 'afz' + n + '@voorbeeld.example', van_naam: 'Afzender ' + n, onderwerp: 'Onderwerp ' + n, stap: 'jev', stand: 'live', status: 'klaar', versie: '1', aangemaakt: '2026-12-24T07:00:00.000Z', labels: '["INBOX"]' }, x)); },
    label: function (n, label, x) { return zet(m, 'label_staat', Object.assign({ postvak: 'gmail:david', gmail_id: G(n), thread_id: G(n), label, bron: 'mailman', gezet: '2026-12-24T08:00:00.000Z' }, x)); },
    zet: function (naam, tabel, r) { return zet(dbs[naam], tabel, r); },
    d: D.maak({ nu: function () { return s.t; }, fout: function (a, e) { s.fouten.push(e.message); }, db: function (naam) { if (s.stuk === naam) throw new Error(naam + ' stuk'); return dbs[naam]; },
      register: function () { return o.reg; }, ochtend: function () { return new Set(o.ochtend); }, naarStand: function (x) { return { terug: o.terug[x.draad] || {} }; }, conceptNog: function () { return o.nog; }, conceptStand: function (pv, draad) { return (o.cstand || {})[pv + ' ' + draad] || null; } }) };
  return h;
}
const plat = function (l) { return l.map(function (r) { return r.wat + (r.n ? ' x' + r.n : '') + (r.vanzelf ? ' ~' : '') + (r.weg ? ' [' + r.weg + ']' : '') + (r.terug ? ' <' : ''); }); };

test('vandaag: labels per soort op één regel, Naar Brain per mail, gisteren apart; het getal is het aantal regels', function () {
  const h = opzet();
  for (const n of [1, 2, 3]) { h.besluit(n); h.label(n, 'OVERIG'); }
  h.besluit(4); h.label(4, 'NIEUWSBRIEF', { gezet: '2026-12-24T07:30:00.000Z' }); h.label(4, 'SOCIAAL', { bron: 'david' });   // David zette het zelf: niet van Socev
  h.besluit(5); h.label(5, 'INTAKE', { keus: 'route', gezet: '2026-12-24T09:00:00.000Z' }); h.label(5, 'AI/MailMan', { gezet: '2026-12-24T09:00:00.000Z' });
  h.label(6, 'INTAKE', { thread_id: G(5), keus: 'draad', gezet: '2026-12-24T09:00:00.000Z' });
  h.besluit(7); h.label(7, 'OVERIG', { gezet: '2026-12-23T22:59:00.000Z' });   // 23:59 in Nederland
  h.besluit(8); h.label(8, 'INTAKE', { keus: 'route', gezet: '2026-12-23T23:01:00.000Z' });   // 00:01 vandaag
  h.besluit(9); h.label(9, 'OVERIG', { gezet: '2026-12-22T12:00:00.000Z' });   // eergisteren
  const u = h.d.toon('prive', null);
  assert.deepEqual(plat(u.vandaag), ['Naar Brain ~', 'Label OVERIG x3 ~', 'Label NIEUWSBRIEF ~', 'Naar Brain ~']);
  assert.equal(u.vandaag[0].wie, 'Afzender 5'); assert.equal(u.vandaag[1].leden.length, 3);
  assert.deepEqual(plat(u.gisteren), ['Label OVERIG ~']);
  assert.deepEqual([u.n, u.mail, u.mist, h.d.tel('prive', null).n], [4, null, [], 4]);
  assert.equal(h.d.toon('doktersmaten', null).n, 0, 'het andere postvak ziet dit niet');
  assert.equal(new Set(u.vandaag.map(function (r) { return r.id; })).size, 4);
});
test('waar bleef hij: Brain met plek en Intake-link, niet bewaard is doorgestreept, een patiëntkenmerk staat er gewoon bij', function () {
  const h = opzet(), st = function (n, staat, keuze, lens, doel) { h.besluit(n); h.label(n, 'INTAKE', { keus: 'route' }); h.zet('intake', 'stuk', { stuk_id: 'stk_' + n, bron: 'gmail:david', bron_id: G(n) }); h.zet('intake', 'live_stuk', { stuk_id: 'stk_' + n, staat, keuze }); if (lens) h.zet('intake', 'uitvoering', { stuk_id: 'stk_' + n, lens, doel }); };
  st(1, 'klaar', null, 'kennis', 'GH'); st(2, 'klaar', 'geen:', 'geen', null); st(3, 'bewaard', 'hard'); st(4, 'twijfel', null); st(5, 'klaar', 'facturen:TG', 'facturen', 'TG'); st(6, 'klaar', null, 'systeem', null); st(7, 'weg', 'weggooien');
  h.besluit(8); h.label(8, 'INTAKE', { keus: 'route' });
  h.besluit(9); h.label(9, 'INTAKE', { keus: 'route', weg: '2026-12-24T08:30:00.000Z', weg_door: 'david' }); h.zet('mailman', 'route', { postvak: 'gmail:david', gmail_id: G(9), doel: 'intake', status: 'ingetrokken', bron: 'mailman', aangemaakt: NU, bijgewerkt: NU });
  const r = function (n) { return h.d.toon('prive', G(n)).mail[0]; };
  assert.match(r(1).uitleg, /Staat in Brain bij Groenhouten\. Niet bewaren kan in Intake/); assert.deepEqual(r(1).link, { tekst: 'Open Intake', intake: 'stk_1' });
  assert.equal(r(2).weg, 'niet bewaard'); assert.equal(r(2).link, undefined);
  assert.match(r(3).uitleg, /patiëntkenmerk/); assert.match(r(4).uitleg, /jouw keuze/); assert.match(r(5).uitleg, /door naar Facturen/);
  assert.equal(r(6).uitleg, 'Verwerkt in Intake.', 'niets beweren over Brain als hij daar niet staat'); assert.equal(r(7).weg, 'weggegooid in Intake');
  assert.match(r(8).uitleg, /^Onderweg/); assert.equal(r(9).weg, 'label eraf, niet verwerkt');
});
test('Davids druk: wacht (terug kan), gezet, teruggedraaid; via de echte mailNaar-functies', function () {
  const h = opzet({ terug: { [G(1)]: { brain: true }, [G(3)]: { brain: true } } }), m = h.dbs.mailman;
  h.besluit(1, { juist: 'intake', juist_door: 'mail-app', juist_tijd: '2026-12-24T13:58:00.000Z' });
  h.besluit(2, { juist: 'factuur', juist_door: 'mail-app', juist_tijd: '2026-12-24T12:01:00.000Z', keuze_tijd: '2026-12-24T12:15:00.000Z' }); h.label(2, 'FACTUUR', { bron: 'keuze', gezet: '2026-12-24T12:15:00.000Z' });
  h.zet('mailman', 'naar_wens', { postvak: 'gmail:david', thread_id: G(3), doel: 'intake', tijd: '2026-12-24T13:59:00.000Z' });
  const id = h.besluit(4), w = m.prepare('INSERT INTO wijziging (tijd, wat, sleutel, oud, nieuw, door) VALUES (?, ?, ?, ?, ?, ?)');
  w.run('2026-12-24T13:00:00.000Z', 'naar', String(id), '{}', '{"juist":"intake"}', 'gmail'); w.run('2026-12-24T13:05:00.000Z', 'naar_terug', String(id), '{"juist":"intake"}', '{}', 'gmail');
  w.run('2026-12-24T13:10:00.000Z', 'naar_wens_terug', 'gmail:david ' + G(5), '{"doel":"intake","tijd":"2026-12-24T13:09:00.000Z"}', null, 'gmail');
  const u = h.d.toon('prive', null);
  assert.deepEqual(plat(u.vandaag), ['Naar Brain <', 'Naar Brain <', 'Naar Brain [teruggedraaid]', 'Naar Brain [teruggedraaid]', 'Naar Facturen']);
  assert.equal(u.n, 3, 'teruggedraaid telt niet'); assert.deepEqual(u.vandaag[1].terug, { soort: 'naar', naar: 'brain' });
  assert.equal(u.vandaag[2].t, '2026-12-24T13:09:00.000Z', 'de tijd van zijn druk'); assert.equal(u.vandaag[3].t, '2026-12-24T13:00:00.000Z');
  assert.equal(u.vandaag[4].t, '2026-12-24T12:01:00.000Z'); assert.equal(h.d.toon('prive', G(5)).mail[0].weg, 'teruggedraaid');
});
test('mailNaarTerug op een druk die nog wachtte laat een spoor na', function () {
  const h = opzet(), m = h.dbs.mailman, draad = G(1);
  m.prepare("INSERT OR IGNORE INTO postvak (id, naam, stand, jev, tekst, drempel_in, drempel_uit, twijfel_naar, altijd) VALUES ('gmail:david', 'Privé', 'live', 1, 1, 1, 0, 'intake', '[]')").run();
  h.zet('mailman', 'naar_wens', { postvak: 'gmail:david', thread_id: draad, doel: 'intake', tijd: '2026-12-24T13:59:00.000Z' });
  const r = h.mm.mailNaarTerug({ draad, naar: 'brain' });
  assert.deepEqual([r.status, r.j.terug], [200, true]);
  assert.equal(m.prepare('SELECT count(*) n FROM naar_wens').get().n, 0);
  assert.deepEqual(plat(h.d.toon('prive', draad).mail), ['Naar Brain [teruggedraaid]']);
});
test('naar Exact: tien minuten terug, daarna staat er waarom niet; teruggedraaid en tegengehouden blijven staan', function () {
  const h = opzet(), v = function (n, status, x) { return h.zet('ronde', 'verzending', Object.assign({ gmail_id: G(n), draad: G(n), doel: n % 2 ? 'inkoop' : 'verkoop', stukken: '[]', status, gemaakt: '2026-12-24T13:5' + n + ':00.000Z', stuur_na: '2026-12-24T14:0' + n + ':00.000Z' }, x)); };
  const ha = function (n, verzending, x) { return h.zet('ronde', 'handeling', Object.assign({ gmail_id: G(n), draad: G(n), soort: 'betaald', verzending, status: 'gezet', gemaakt: '2026-12-24T13:55:00.000Z' }, x)); };
  ha(1, v(1, 'wacht')); ha(2, v(2, 'verstuurd')); v(3, 'teruggedraaid'); v(4, 'teruggedraaid', { fout: 'niet verstuurd: er kwam een waarschuwing bij' }); v(5, 'onzeker');
  ha(6, null); ha(7, null, { gemaakt: '2026-12-24T13:40:00.000Z' }); ha(8, null, { status: 'terug', gemaakt: '2026-12-24T13:30:00.000Z' });
  const u = h.d.toon('doktersmaten', null), van = function (n) { return u.vandaag.find(function (r) { return r.draad === G(n); }); };
  assert.deepEqual([van(1).wat, van(1).terug, van(1).uitleg], ['Gaat 15:01 naar Exact, inkoop, betaald', { soort: 'exact', id: G(1) }, 'Tot dan kan hij terug.']);
  assert.deepEqual([van(2).wat, van(2).vast, van(2).terug], ['Naar Exact, verkoop, verwerkt', 'staat in Exact', undefined]);
  assert.equal(van(3).weg, 'teruggedraaid'); assert.deepEqual([van(4).weg, van(4).uitleg], ['niet verstuurd', 'Er kwam een waarschuwing bij']); assert.equal(van(5).let, true);
  assert.deepEqual([van(6).terug, van(7).terug, van(8).weg], [{ soort: 'exact', id: G(6) }, undefined, 'teruggedraaid']);
  assert.equal(u.n, 5); assert.equal(h.d.toon('prive', null).vandaag.length, 0);
});
test('knoppen, vaste kring en conceptregister: elk concept één keer, vanzelf of niet, loopt telt apart', function () {
  const h = opzet({ ochtend: ['r-8'], reg: [
    { aangemaakt: '2026-12-24T10:01:00.000Z', concept_id: 'r-1', thread_id: G(1), aan: 'x@y.example', onderwerp: 'Re: A', klus: 'a'.repeat(16) },
    { aangemaakt: '2026-12-24T10:01:00.000Z', concept_id: 'r-2', thread_id: G(2), aan: 'x@y.example', onderwerp: 'Re: B' },
    { aangemaakt: '2026-12-24T11:00:00.000Z', concept_id: 'r-7', thread_id: G(7), aan: 'piet@y.example', wie: 'Piet', onderwerp: 'Uit een gesprek' },
    { aangemaakt: '2026-12-24T05:20:00.000Z', concept_id: 'r-8', thread_id: G(8), aan: '"Karin" <k@y.example>', onderwerp: 'Ochtend' },
    { aangemaakt: '2026-12-24T11:05:00.000Z', concept_id: 'r-7', thread_id: G(7), aan: 'piet@y.example', bron: 'vervang' },
    { aangemaakt: '2026-12-24T11:00:00.000Z', concept_id: 'r-9', thread_id: G(9), aan: 'dm@y.example', postvak: 'doktersmaten' }, { aangemaakt: 'x', thread_id: 'y' }] });
  const op = function (n, soort, status, x) { h.zet('opdracht', 'opdracht', Object.assign({ soort, thread_id: G(n), gmail_id: G(n + 100), status, job_id: null, gezien: '2026-12-24T10:00:00.000Z', gestart: '2026-12-24T10:00:00.000Z', klaar: ['wacht', 'loopt'].includes(status) ? null : '2026-12-24T10:02:00.000Z', postvak: 'prive' }, x)); };
  op(1, 'kring', 'concept', { job_id: 'a'.repeat(16) }); op(2, 'antwoord', 'concept', { bron: 'knop' }); op(3, 'todo', 'klaar', { bron: 'knop' }); op(4, 'zoek_uit', 'loopt', { bron: 'knop' }); op(5, 'antwoord', 'mislukt', { bron: 'knop' }); op(6, 'voorstel', 'concept', { voorstel: '{"zin":"Teken de overeenkomst","soort":"teken"}', stuk: '{"naam":"x.pdf"}' });
  h.besluit(1); h.label(1, 'OVERIG'); h.zet('mailman', 'concept_klaar', { postvak: 'gmail:david', gmail_id: G(1), thread_id: G(1), bron_tijd: NU, gezet: '2026-12-24T10:15:00.000Z' });
  const u = h.d.toon('prive', null), van = function (n) { return plat(u.vandaag.filter(function (r) { return r.draad === G(n); })); };
  assert.deepEqual(van(1), ['Concept klaargezet ~', 'Label OVERIG ~'], 'het register en CONCEPT_KLAAR herhalen hem niet');
  assert.deepEqual([van(2), van(3), van(4), van(5), van(6)], [['Concept klaargezet'], ['Taak gemaakt'], ['Uitzoeken'], ['Concept maken [niet gelukt]'], ['Concept klaargezet', 'Handtekening gezet']]);
  assert.deepEqual([van(7), van(8), van(9)], [['Concept vervangen', 'Concept klaargezet'], ['Concept klaargezet ~'], []]);
  assert.equal(u.vandaag.find(function (r) { return r.draad === G(8); }).wie, 'Karin');
  assert.deepEqual([u.loopt, h.d.tel('prive', G(4)).loopt, h.d.tel('prive', G(4)).n, u.n], [1, 0, 0, 9]);
  assert.equal(opzet({ nog: false, reg: [{ aangemaakt: '2026-12-24T11:00:00.000Z', thread_id: G(7), aan: 'p@y.example' }] }).d.toon('prive', G(7)).mail[0].vast, 'concept weg');
});
test('Facturen: wat verstuurd is staat erbij, geen factuur is doorgestreept, uit de inbox gehaald ook', function () {
  const h = opzet(), f = function (n, status) { h.besluit(n, { gelezen_tijd: NU, archief_tijd: n === 1 ? '2026-12-24T12:00:00.000Z' : null }); h.label(n, 'FACTUUR'); h.zet('facturen', 'bericht', { id: 'm' + n, bron: 'b1', message_id: G(n), draad_id: G(n), onderwerp: 'Factuur ' + n }); h.zet('facturen', 'factuur', { id: 'f' + n, bericht: 'm' + n, status, leverancier_naam: 'Leverancier ' + n }); };
  f(1, 'verstuurd'); f(2, 'geen_factuur');
  h.zet('facturen', 'opdracht', { factuur: 'f1', status: 'gelukt', modus: 'versturen', aangemaakt_door: 'direct', doeladres: 'x@inkoop.exactonline.nl', verzend_reservering_op: '2026-12-24T13:00:00.000Z' });
  h.zet('facturen', 'betaal_verzending', { factuur: 'f1', status: 'verstuurd', aangemaakt_door: 'david (Laptop)', verzonden_op: '2026-12-24T13:01:00.000Z' });
  const a = h.d.toon('prive', G(1)).mail;
  assert.deepEqual(plat(a), ['NOG BETALEN naar Cynthia gestuurd', 'Factuur naar Exact gestuurd ~', 'Uit je inbox, staat in Facturen ~', 'Naar Facturen ~']);
  assert.match(a[3].uitleg, /^Op gelezen gezet\. Staat in Facturen/); assert.deepEqual(a[3].link, { tekst: 'Open Facturen', factuur: 'f1' }); assert.equal(h.d.toon('prive', G(2)).mail[0].weg, 'geen factuur');
});
test('een drukke dag: tachtig mails staan er allemaal, en boven de grens staat hoeveel er ontbreken', function () {
  const h = opzet(); for (let n = 1; n <= 90; n++) { h.besluit(n); h.label(n, n % 2 ? 'OVERIG' : 'INTAKE', { keus: 'route' }); }
  const u = h.d.toon('prive', null); assert.deepEqual([u.n, u.vandaag.length, u.vandaag.find(function (r) { return r.leden; }).leden.length, u.meer_vandaag], [46, 46, 45, 0]);
  for (let n = 91; n <= 500; n++) { h.besluit(n); h.label(n, 'INTAKE', { keus: 'route' }); }
  const w = h.d.toon('prive', null); assert.deepEqual([w.n, w.vandaag.length + w.meer_vandaag], [456, 456]); assert.equal(w.meer_vandaag, 56);
});
test('één gesprek: zes berichten op één dag is één regel; vandaag laat de open mail weg', function () {
  const h = opzet();
  for (const n of [1, 2, 3]) { h.besluit(n, { thread_id: G(1) }); h.label(n, 'OVERIG', { thread_id: G(1) }); }
  h.besluit(4, { thread_id: G(1) }); h.label(4, 'OVERIG', { thread_id: G(1), gezet: '2026-11-02T08:00:00.000Z' }); h.besluit(5); h.label(5, 'OVERIG');
  const u = h.d.toon('prive', G(1));
  assert.deepEqual([plat(u.mail), plat(u.vandaag), u.n], [['Label OVERIG x3 ~', 'Label OVERIG ~'], ['Label OVERIG ~'], 2]);
});
test('een logboek dat stuk is: de rest staat er, en welk ontbreekt wordt gezegd', function () {
  const h = opzet(); h.zet('ronde', 'verzending', { gmail_id: G(1), draad: G(1), doel: 'inkoop', stukken: '[]', status: 'verstuurd', gemaakt: NU, stuur_na: NU }); h.s.stuk = 'mailman';
  const u = h.d.toon('doktersmaten', G(1)); assert.deepEqual([u.mist, plat(u.mail)], [['MailMan'], ['Naar Exact, inkoop']]); assert.ok(h.s.fouten.length);
  for (const x of [['prive', '../../etc'], ['iemand', null], ['__proto__', null]]) assert.equal(h.d.toon(x[0], x[1]).n, 0);
});
test('middernacht in Nederland, ook rond de klokwissel', function () {
  const s = function (iso, terug) { return new Date(D.dagStart(Date.parse(iso), terug)).toISOString(); };
  assert.deepEqual([s('2026-12-24T14:00:00Z', 0), s('2026-12-23T23:30:00Z', 0), s('2026-12-24T14:00:00Z', 1)], ['2026-12-23T23:00:00.000Z', '2026-12-23T23:00:00.000Z', '2026-12-22T23:00:00.000Z']);
  assert.deepEqual([s('2027-03-28T12:00:00Z', 0), s('2027-03-29T12:00:00Z', 0), s('2027-03-29T12:00:00Z', 1), s('2026-10-26T12:00:00Z', 1)], ['2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z', '2027-03-27T23:00:00.000Z', '2026-10-24T22:00:00.000Z']);
});

test('wv5087: concept van Socev: Terugdraaien bij het nieuwste, daarna doorgestreept met Terugzetten; oudere versies zeggen dat ze vervangen zijn', function () {
  const reg = [{ thread_id: G(1), concept_id: 'r-1', aangemaakt: '2026-12-24T09:00:00.000Z', aan: 'a@voorbeeld.example', onderwerp: 'X' }, { thread_id: G(1), concept_id: 'r-1', aangemaakt: '2026-12-24T10:00:00.000Z', aan: 'a@voorbeeld.example', onderwerp: 'X', bron: 'vervang' }];
  const cstand = { ['prive ' + G(1)]: { concept: 'r-1', gemaakt: '2026-12-24T10:00:00.100Z', kan: 'r-1' } }, h = opzet({ reg, cstand });
  let l = h.d.toon('prive', G(1)).mail; assert.deepStrictEqual(plat(l), ['Concept vervangen <', 'Concept klaargezet']); assert.deepStrictEqual(l[0].terug, { soort: 'concept', id: 'r-1' }); assert.strictEqual(l[1].vast, 'vervangen');
  cstand['prive ' + G(1)] = { concept: 'r-1', gemaakt: '2026-12-24T10:00:00.100Z', weg: '2026-12-24T13:00:00.000Z', her: 'r-1' };
  l = h.d.toon('prive', G(1)).mail; assert.deepStrictEqual(plat(l)[0], 'Concept vervangen [teruggedraaid]'); assert.deepStrictEqual(l[0].her, { soort: 'concept', id: 'r-1' }); assert.match(l[0].uitleg, /morgen 14:00/); assert.strictEqual(h.d.toon('prive', G(1)).n, 1);
  reg.push({ thread_id: G(1), concept_id: 'r-2', aangemaakt: '2026-12-24T13:30:00.000Z', aan: 'a@voorbeeld.example', onderwerp: 'X', bron: 'terugzet' }); cstand['prive ' + G(1)] = { concept: 'r-2', gemaakt: '2026-12-24T13:30:00.000Z', kan: 'r-2' };
  assert.deepStrictEqual(plat(h.d.toon('prive', G(1)).mail), ['Concept teruggezet <', 'Concept vervangen [teruggedraaid]', 'Concept klaargezet']);
  cstand['prive ' + G(1)] = { concept: 'r-2', gemaakt: '2026-12-24T13:30:00.000Z', niet: 'Er is iets veranderd.' }; l = h.d.toon('prive', G(1)).mail; assert.strictEqual(l[0].uitleg, 'Er is iets veranderd.'); assert.ok(!l[0].terug);
  assert.deepStrictEqual(h.s.fouten, []);
});
test('wv5087: een teruggedraaide opdracht blijft doorgestreept staan, en een concept uit een vraag aan een ander telt mee in dat postvak', function () {
  const cstand = {}, h = opzet({ cstand }), af = JSON.stringify({ draad: G(9), postvak: 'prive', aan: 'b@voorbeeld.example' });
  h.zet('opdracht', 'opdracht', { soort: 'antwoord', thread_id: G(1), gmail_id: G(1), status: 'opgegeven', reden: 'teruggedraaid', gezien: '2026-12-24T09:00:00.000Z', gestart: '2026-12-24T09:00:00.000Z', klaar: '2026-12-24T09:01:00.000Z', bron: 'knop' });
  h.zet('opdracht', 'opdracht', { soort: 'vraag', thread_id: G(2), gmail_id: G(2), postvak: 'doktersmaten', status: 'klaar', vraag: 'Stuur dit naar B', gezien: '2026-12-24T09:00:00.000Z', gestart: '2026-12-24T09:00:00.000Z', klaar: '2026-12-24T09:05:00.000Z', bron: 'knop', af });
  assert.deepStrictEqual(plat(h.d.toon('prive', G(1)).mail), ['Concept klaargezet [teruggedraaid]']);
  cstand['prive ' + G(9)] = { gemaakt: '2026-12-24T09:04:00.000Z', kan: 'r-9' };
  const l = h.d.toon('doktersmaten', G(2)).mail; assert.deepStrictEqual(plat(l), ['Vraag beantwoord, concept klaargezet <']); assert.deepStrictEqual(l[0].terug, { soort: 'concept', id: 'r-9', postvak: 'prive' });
});
test('wv5087: spoor voor het label Socev: concept, Brain, Facturen en Exact; niet alleen een label, niet wat terug is, en nooit gokken bij een stuk logboek', function () {
  const h = opzet({ reg: [{ thread_id: G(5), concept_id: 'r-5', aangemaakt: '2026-12-24T09:00:00.000Z', aan: 'a@voorbeeld.example' }] });
  h.besluit(1); h.label(1, 'OVERIG'); h.besluit(2); h.label(2, 'INTAKE'); h.besluit(3); h.label(3, 'INTAKE');
  h.zet('intake', 'stuk', { stuk_id: 'stk_2', bron: 'gmail:david', bron_id: G(2) }); h.zet('intake', 'live_stuk', { stuk_id: 'stk_2', staat: 'klaar' }); h.zet('intake', 'uitvoering', { stuk_id: 'stk_2', lens: 'kennis', doel: 'TG' });
  const sinds = '2026-12-23T00:00:00.000Z';
  assert.deepStrictEqual(h.d.spoor('prive', { sinds }).map(function (x) { return x.draad; }).sort(), [G(2), G(5)]); assert.strictEqual(h.d.spoor('prive', { sinds }).find(function (x) { return x.draad === G(2); }).gid, G(2));
  assert.strictEqual(h.d.spoor('prive', { draad: G(5) }).length, 1); h.s.stuk = 'intake'; assert.throws(function () { h.d.spoor('prive', { draad: G(2) }); }, /niet te lezen/);
});

test('wv5132: na tekenen staat de handtekening er apart bij, een agendakaart alleen als het verslag dat zegt, en een voorstel staat er als gedaan', function () {
  const h = opzet(), op = function (n, soort, status, uitkomst, x) { h.zet('opdracht', 'opdracht', Object.assign({ soort: 'voorstel', thread_id: G(1), gmail_id: G(n + 100), status, uitkomst: uitkomst, bron: 'knop', gezien: '2026-12-24T10:00:00.000Z', gestart: '2026-12-24T10:0' + n + ':00.000Z', klaar: status === 'loopt' ? null : '2026-12-24T10:0' + n + ':30.000Z', postvak: 'prive', voorstel: JSON.stringify({ zin: 'Zin ' + n, soort }) }, x)); };
  op(1, 'teken', 'loopt', null, { stuk: '{"naam":"Overeenkomst (getekend).pdf","pagina":2}' });
  let m = h.d.toon('prive', G(1)).mail; const hand = m.find(function (r) { return r.wat === 'Handtekening gezet'; });
  assert.ok(hand, 'ook terwijl het concept nog komt'); assert.match(hand.uitleg, /bladzijde 2 van Overeenkomst/); assert.equal(hand.terug, undefined);
  op(2, 'afspraak', 'klaar', 'Uitkomst: de kaart staat in Voor jou.'); op(3, 'afspraak', 'klaar', 'De kaart moet nog worden klaargezet; dat kon niet.'); op(4, 'antwoord', 'klaar', 'Er is geen antwoord nodig.'); op(5, 'taak', 'klaar', 'x');
  m = h.d.toon('prive', G(1)).mail; const wat = m.map(function (r) { return r.wat; });
  assert.deepEqual(wat, ['Taak gemaakt', 'Uitgezocht, geen concept', 'Afspraak nagekeken', 'Agendakaart klaargezet', 'Handtekening gezet', 'Zin 1']);
  assert.match(m[3].uitleg, /vingerafdruk/); assert.match(m[2].uitleg, /moet nog/);
});

test('wv5132: een factuur die David uit de lijst haalde staat erbij, met de weg terug; staat hij er weer in, dan is de regel weg', function () {
  const h = opzet(); h.zet('ronde', 'bericht', { gmail_id: G(31), draad: G(31), ontvangen: '2026-12-24T08:00:00.000Z', afzender: 'f@y.example', naam: 'Groothandel', onderwerp: 'Herinnering', weg: '2026-12-24T09:00:00.000Z' });
  let r = h.d.toon('doktersmaten', G(31)).mail.find(function (x) { return /facturenlijst/.test(x.wat); }); assert.ok(r); assert.deepEqual(r.terug, { soort: 'lijst', id: G(31) }); assert.equal(r.vanzelf, false);
  assert.ok(!h.d.toon('prive', G(31)).mail.some(function (x) { return /facturenlijst/.test(x.wat); }));
  const h2 = opzet(); h2.zet('ronde', 'bericht', { gmail_id: G(31), draad: G(31), ontvangen: '2026-12-24T08:00:00.000Z', afzender: 'f@y.example', naam: 'Groothandel', onderwerp: 'Herinnering', weg: null }); assert.ok(!h2.d.toon('doktersmaten', G(31)).mail.some(function (x) { return /facturenlijst/.test(x.wat); }));
});
