'use strict';
// test/gmail-voortaan.test.js — wv5190 "voortaan altijd bij deze afzender" (het Socev-lint, stap 8): de zin (gmail-vak.js), het voorstel en Zet aan (gmail-doe.js), Stop (gmail-extensie.js) en Socev deed. De regel zelf en
// de grenzen: test/mailman.test.js. Alles verzonnen.   node --no-warnings --test test/gmail-voortaan.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const V = require('../gmail-vak.js'), GD = require('../gmail-doe.js'), GE = require('../gmail-extensie.js'), DEED = require('../gmail-deed.js');
const NU = Date.parse('2026-12-27T10:00:00Z'), T1 = 'a00000000001', T2 = 'a00000000002';
const K = function (o) { return Object.assign({ doen: [], direct: [], zelf: [], bestemming: '', stand: '', wanneer: '', taak: '', deel: false, samen: false, zin: '' }, o); };
const plan = function (z, o, w) { return V.plan(z, K(o), Object.assign({ postvak: 'prive', n: 1, nu: NU, voortaan: true }, w)); }, VT = { zelf: ['voortaan'] };

test('de zin: alleen met een van de vier gevolgen in zijn eigen woorden komt er een voorstel, en nooit de handeling zelf', function () {
  for (const [z, naar, o] of [['voortaan naar brain', 'brain'], ['facturen van deze afzender voortaan naar brain', 'brain'], ['altijd in facturen', 'facturen', { direct: ['facturen'] }], ['zet voortaan op nieuwsbrief', 'nieuwsbrief'], ['bewaar dit voortaan', 'brain', {}], ['voortaan label overig', 'overig']]) {
    const p = plan(z, o || VT); assert.deepStrictEqual([p.acts, p.zelf, p.vraag], [[{ k: 'voortaan', naar: naar, deel: false }], [], null], z);
  }
  for (const [z, o] of [['voortaan', VT], ['altijd bij deze afzender', VT], ['voortaan niet meer naar brain', VT], ['voortaan naar brain of naar facturen', VT], ['stuur voortaan door naar jan', { zelf: ['voortaan', 'doorsturen'] }], ['voortaan archiveren', VT], ['voortaan naar exact', VT], ['maak voortaan altijd een taak', { direct: ['taak'] }]]) { const p = plan(z, o); assert.deepStrictEqual([p.acts, p.zelf], [[], ['voortaan']], z); }
  assert.deepStrictEqual([V.antwoord('voortaan', { voortaan: true }).knop, V.antwoord('voortaan', { voortaan: true, n: 3 }).knop, V.antwoord('voortaan', {}).knop], ['voortaan', null, null]);
  for (const z of ['waarom krijg ik altijd deze mail', 'gaat dit altijd naar facturen?']) { const p = plan(z, { doen: ['uitzoeken'] }); assert.deepStrictEqual([p.doen, p.zelf, p.acts], [['uitzoeken'], [], []], z); }   // "altijd" in een vraag is geen afspraak
  assert.deepStrictEqual(plan('altijd naar brain', { direct: ['brain'] }, { voortaan: false }).zelf, ['voortaan']); assert.strictEqual(plan('voortaan naar brain', VT, { n: 3 }).acts.length, 0);   // een oudere extensie, of meer mails tegelijk: niets
});

function wereld(o) {
  o = o || {}; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-voortaan-')), d = new DatabaseSync(':memory:'), w = { gezet: [], gestopt: [], tel: async function () { return 6; }, kijk: { ok: true, adres: 'info@club.example', naar: 'brain', al: false, vervangt: null, n14: 3, facturen14: 0 }, vroeg: [], fouten: [], aan: true };
  w.daad = GD.maak({ nu: function () { return NU; }, fout: function (s, e) { w.fouten.push(e.message); }, db: function () { return d; }, aan: function () { return w.aan; }, telAfzender: function (pv, a) { return w.tel(pv, a); }, kopAdres: async function () { return w.kop || null; },
    afspraak: { kijk: function (x) { w.vroeg.push(x); return w.kijk.kop_nodig && !x.adres ? { status: 200, j: { ok: true, kop_nodig: T1 } } : w.weiger ? { status: 409, j: { ok: false, fout: w.weiger } } : { status: 200, j: Object.assign({}, w.kijk, { naar: x.naar, kop_nodig: undefined }) }; }, zet: function (x, door) { w.gezet.push([x, door]); return w.zetUit || { status: 200, j: { ok: true, id: 9 } }; } } });
  w.ext = GE.maak({ dir, prive: 'proef@voorbeeld.nl', nu: function () { return NU; }, io: { fout: function (s, e) { throw e; }, sleutel: function (k) { return k; }, check: function () { return { u: 'ok' }; }, gelijk: function (a, b) { return a === b; }, beschrijf: function () { return 'Chrome'; }, laag: function () { return null; }, laatste: function (t) { return t; },
    conceptOpen: function () { return new Set(); }, naarStand: function () { return { brain: null, facturen: null }; }, daad: w.daad, stand: function () { return []; }, knop: function () { throw new Error('nooit een agent'); }, vak: { weeg2: async function () { return Object.assign(K(VT), { door: 'model' }); }, weeg: async function () { return { doen: [], zelf: ['voortaan'], zin: '' }; } },
    deed: { toon: function () { return { n: 0, mail: null, vandaag: [], gisteren: [], mist: [] }; }, tel: function () { return { n: 0, loopt: 0 }; } }, afspraken: { lijst: function (pv) { return pv === 'prive' ? [{ id: 9, adres: 'info@club.example', naar: 'brain', sinds: 'x', n: 2 }] : []; }, stop: function (x, door) { w.gestopt.push([x, door]); return x.id === 9 ? { status: 200, j: { ok: true } } : { status: 404, j: { ok: false, fout: 'die afspraak is er niet' } }; } } } });
  fs.writeFileSync(path.join(dir, 'extensies.json'), JSON.stringify({ versie: 1, extensies: [{ id: 'aaaaaaaaaaaaaaaa', x: 'x', y: 'y', naam: 'p', laatst: new Date(NU).toISOString() }], aanvraag: null }));
  w.roep = async function (soort, b) { return (await w.ext.ext({}, soort, Object.assign({ ext: 'aaaaaaaaaaaaaaaa', account: 'proef@voorbeeld.nl' }, b), '')).j; };
  return w;
}
test('het voorstel staat er uitgeschreven met het aantal; pas Zet aan maakt de regel, één keer', async function () {
  const w = wereld(), u = await w.roep('doe', { draad: T1, knop: 'voortaan', naar: 'brain' });
  assert.deepStrictEqual(u.vak.afspraak, { naar: 'brain', zin: 'Voortaan gaat elke mail van info@club.example naar Brain.', uitleg: ['De laatste 30 dagen waren dat er 6.', 'De mail blijft in je inbox.', 'Het geldt vanaf de volgende mail; stoppen kan bij Socev deed.'] });
  assert.deepStrictEqual([u.vak.keuzes, w.gezet.length], [[{ tekst: 'Zet aan', nee: false }, { tekst: 'Nee', nee: true }], 0]);
  assert.strictEqual((await w.roep('doe', { draad: T2, knop: 'vakkeuze', nr: u.vak.nr, keuze: 0 })).ok, false); assert.strictEqual(w.gezet.length, 0, 'alleen bij dezelfde mail');
  const z = await w.roep('doe', { draad: T1, knop: 'vakkeuze', nr: u.vak.nr, keuze: 0, adres: 'ander@x.example' }); assert.match(z.vak.zeg, /staat aan$/);
  assert.deepStrictEqual(w.gezet, [[{ postvak: 'prive', adres: 'info@club.example', naar: 'brain' }, 'gmail aaaaaaaaaaaaaaaa']], 'het adres van de pod, niet van de extensie');
  assert.strictEqual((await w.roep('doe', { draad: T1, knop: 'vakkeuze', nr: u.vak.nr, keuze: 0 })).al, true); assert.strictEqual(w.gezet.length, 1);
  const n = await w.roep('doe', { draad: T1, knop: 'vraag', vraag: 'voortaan naar brain', doen: true, afspraak: true }); assert.match(n.vak.zeg, /^Voortaan gaat elke mail van/); assert.strictEqual((await w.roep('doe', { draad: T1, knop: 'vakkeuze', nr: n.vak.nr, keuze: 1 })).vak.zeg, 'Goed, er gebeurt niets'); assert.strictEqual(w.gezet.length, 1);
  assert.match((await w.roep('doe', { draad: T1, knop: 'vraag', vraag: 'voortaan naar brain', doen: true })).vak.zeg, /kan hier nog niet/, 'een oudere extensie toont geen voorstel');
  assert.strictEqual((await w.daad.voer('prive', T1, null, { k: 'voortaan_ja', naar: 'brain', adres: 'a@b.example' }, {})).ok, false, 'nooit zonder druk op een bewaarde vraag'); assert.strictEqual(w.gezet.length, 1);
});
test('eerlijk over het aantal, wat er nu heen gaat, en waarom iets niet kan', async function () {
  const w = wereld(), zeg = async function (naar) { return (await w.roep('doe', { draad: T1, knop: 'voortaan', naar: naar })).vak; };
  w.tel = async function () { throw new Error('lees-luik'); }; assert.match((await zeg('overig')).zeg, /krijgt elke mail van info@club\.example het label Overig\. De laatste 14 dagen waren dat er 3\./); assert.strictEqual(w.fouten.length, 1);
  w.tel = async function () { return 1; }; w.kijk.facturen14 = 1; w.kijk.vervangt = 'facturen'; const v = (await zeg('nieuwsbrief')).zeg; assert.match(v, /was dat er 1\. Dit komt in plaats van naar Facturen\. Let op: 1 daarvan ging naar Facturen; dat stopt dan\./);
  w.tel = async function () { return 0; }; w.kijk.vervangt = null; assert.match((await zeg('facturen')).zeg, /kwam er geen\. Zoals nu gaat de mail uit je inbox zodra Facturen de factuur heeft\./);
  w.kijk.al = true; const al = await zeg('brain'); assert.match(al.zeg, /^Die loopt al/); assert.strictEqual(al.keuzes, null); w.kijk.regel = true; const rg = await zeg('brain'); assert.deepStrictEqual([/een regel in MailMan/.test(rg.zeg), rg.knop], [true, null]); w.kijk.al = false;
  w.weiger = 'dat is van de praktijk'; const nee = await zeg('brain'); assert.deepStrictEqual([nee.zeg, nee.keuzes, nee.goed], ['Dat is van de praktijk', null, false]); w.weiger = null;
  for (const n of ['verwijderen', 'exact', 'constructor', '']) assert.strictEqual((await zeg(n)).keuzes, null, n);
  w.kijk.kop_nodig = true; assert.match((await zeg('brain')).zeg, /kon de afzender niet lezen/); w.kop = 'oud@club.example'; await zeg('brain'); assert.strictEqual(w.vroeg.pop().adres, 'oud@club.example'); assert.strictEqual(w.gezet.length, 0);
});
test('Stop, ook vanuit de lijst; het menu volgt het postvak en de schakelaar', async function () {
  const w = wereld(); assert.deepStrictEqual((await w.roep('deed', {})).afspraken.map(function (x) { return x.id; }), [9]);
  const s = await w.roep('doe', { knop: 'afspraakstop', nr: 9 }); assert.strictEqual(s.ok, true); assert.deepStrictEqual(w.gestopt[0], [{ postvak: 'prive', id: 9 }, 'gmail aaaaaaaaaaaaaaaa']); assert.strictEqual((await w.roep('doe', { knop: 'afspraakstop', nr: 1 })).ok, false);
  assert.deepStrictEqual((await w.roep('draad', { draad: T1 })).voortaan, ['brain', 'facturen', 'nieuwsbrief', 'overig']); assert.deepStrictEqual((await w.roep('draad', { draad: T1, account: 'doktersmaten@hapleusden.nl' })).voortaan, ['brain', 'nieuwsbrief', 'overig']);
  w.aan = false; assert.deepStrictEqual((await w.roep('draad', { draad: T1 })).voortaan, []); assert.strictEqual((await w.roep('doe', { knop: 'afspraakstop', nr: 9 })).ok, true, 'stoppen kan altijd');
});
test('Socev deed: elke keer dat een afspraak werkte een eigen regel "vanzelf"; een gewoon label blijft in de groep', function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-voortaan-')); require('../mailman.js').maak({ dir, nu: function () { return NU; }, fout: function () {} }); const m = new DatabaseSync(path.join(dir, 'mailman.sqlite'));
  const rg = function (bron) { return Number(m.prepare("INSERT INTO regel (postvak, stap, volgorde, naam, voorwaarden, stroom, actief, weg, bron, aangemaakt, bijgewerkt, versie) VALUES ('gmail:david', 'weg', 1, 'x', '{}', NULL, 0, 1, ?, 'x', 'x', 1)").run(bron).lastInsertRowid); }, va = rg('gmail'), gewoon = rg('David');
  const mail = function (n, label, regel, x) { const g = 'b0000000000' + n; m.prepare("INSERT INTO besluit (postvak, gmail_id, thread_id, ontvangen, afzender, van_naam, onderwerp, stap, regel_id, stand, status, versie, aangemaakt) VALUES ('gmail:david', ?, ?, ?, 'a@b.example', ?, 'O', 'weg', ?, 'live', 'klaar', 'x', ?)").run(g, g, '2026-12-27T08:00:00.000Z', 'Wie ' + n, regel, '2026-12-27T08:00:00.000Z');
    for (const l of [label].concat(x || [])) m.prepare("INSERT INTO label_staat (postvak, gmail_id, thread_id, label, bron, gezet) VALUES ('gmail:david', ?, ?, ?, 'mailman', ?)").run(g, g, l, '2026-12-27T08:0' + n + ':00.000Z'); };
  mail(1, 'OVERIG', va, ['TODO']); mail(2, 'OVERIG', va); mail(3, 'OVERIG', gewoon); mail(4, 'OVERIG', null); mail(5, 'INTAKE', va);
  const leeg = new DatabaseSync(':memory:'); leeg.exec('CREATE TABLE stuk (stuk_id TEXT, bron TEXT, bron_id TEXT, versie INTEGER); CREATE TABLE live_stuk (stuk_id TEXT, staat TEXT, keuze TEXT)');
  const u = DEED.maak({ nu: function () { return NU; }, fout: function () {}, db: function (n) { if (n === 'mailman') return m; if (n === 'intake') return leeg; throw new Error('x'); }, register: function () { return []; }, naarStand: function () { return {}; } }).toon('prive', null).vandaag;
  assert.deepStrictEqual(u.map(function (r) { return [r.wat, r.wie, r.n || 1, r.vanzelf]; }), [['Naar Brain, vaste afspraak', 'Wie 5', 1, true], ['Label OVERIG', '', 2, true], ['Label OVERIG, vaste afspraak', 'Wie 2', 1, true], ['Label OVERIG, vaste afspraak', 'Wie 1', 1, true], ['Label TODO', 'Wie 1', 1, true]]);
});
