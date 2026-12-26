'use strict';
// test/gmail-lijst.test.js — wv5065, wv5089: de regel boven de inbox in Gmail. Alles verzonnen. node --test test/gmail-lijst.test.js
const test = require('node:test');
const assert = require('node:assert');
const L = require('../gmail-lijst.js');
const D = function (n) { return '18c7a2b3c4d5000' + n; };
const zaak = function (n, o) { return Object.assign({ draad: D(n), gmail_id: D(n), wie: 'Afzender ' + n, wat: 'Onderwerp ' + n, laatste: '2026-12-2' + n + 'T08:00:00.000Z', reden: 'vraagt_actie', actie: 0.9, beantwoord: null, laag: 'jij' }, o); };
// Eén regel per gesprek zoals de pod de inbox van Gmail krijgt
const mail = function (n, o) { return Object.assign({ draad: D(n), gmail_id: D(n), van: 'Afzender ' + n + ' <a' + n + '@voorbeeld.example>', wat: 'Onderwerp ' + n, datum: '2026-12-2' + n + 'T08:00:00.000Z', labels: ['INBOX'], eigen: false }, o); };
const oordeel = function (o) { return Object.assign({ wacht: true, handeling: 'antwoord', soort: 'vraag', zin: null, leest: true, tot: null, voorbij: false }, o); };
function opzet(o) {
  o = Object.assign({ zaken: [], concepten: [], inbox: [], reg: [], v: {}, bezig: [], gedaan: [], ronde: null, kop: null, dm: {}, factuur: [], o: null, weg: [], fac: [] }, o);
  const s = { t: Date.parse('2026-12-24T12:00:00Z'), fouten: [], roep: { concepten: 0, inbox: 0, kop: 0 }, gemeld: [], lezen: [] };
  const l = L.maak({ nu: function () { return s.t; }, fout: function (a, e) { s.fouten.push(e.message); },
    zaken: function () { return o.zaken.filter(function (z) { return z.laag === 'jij'; }); }, zaak: function (pv, d) { return (pv === 'prive' ? o.zaken.find(function (z) { return z.draad === d; }) : o.dm[d]) || null; }, factuur: function (d) { return o.factuur.includes(d); },
    inbox: async function () { s.roep.inbox++; if (o.inbox instanceof Error) throw o.inbox; return o.inbox; }, inboxNu: function (pv, d, t) { s.gemeld.push([pv, d.length, t]); }, inFacturen: function (pv, d) { return o.fac.includes(d); },
    wacht: o.o && { kijk: function (pv, d) { return o.o[d] || null; }, laatLezen: function (pv, l) { const n = l.filter(function (z) { return !o.o[z.draad]; }); s.lezen.push(n.map(function (z) { return z.draad; })); return n.length; }, isWeg: function (pv, d, id) { return o.weg.includes(id); },
      hoeftNiet: function (pv, d, id, terug, x) { if (terug) o.weg = o.weg.filter(function (y) { return y !== id; }); else o.weg.push(id); s.afz = x.afzender; return { ok: true, al: false }; }, opruim: function () {}, health: function () { return {}; } },
    concepten: async function () { s.roep.concepten++; if (o.concepten instanceof Error) throw o.concepten; return o.concepten; },
    register: function () { return new Map(o.reg); }, voorstel: function (pv, d) { return o.v[d] || null; },
    gedrukt: function () { return { bezig: new Map(o.bezig), voorstel: new Set(o.gedaan), vraagt: new Map(o.vraagt || []) }; }, kop: async function () { s.roep.kop++; return o.kop; }, ronde: function () { return o.ronde; } });
  return { l, s, o };
}
const van = function (u, k) { return u.lijsten.find(function (x) { return x.k === k; }) || null; };
const namen = function (u) { return (van(u, 'wacht') || { l: [] }).l.map(function (x) { return x.draad.slice(-1) + ':' + x.doe; }); };

test('privé zonder oordeel: MailMans laag jij, alleen wat nu in de inbox staat; elk getal is het aantal regels, een nul gaat niet mee', async () => {
  const k = opzet({ zaken: [zaak(1), zaak(2), zaak(3, { reden: 'slotje' }), zaak(4, { beantwoord: '2026-12-24T09:00:00.000Z' }), zaak(5, { reden: 'persoonlijk', actie: 0.1 }), zaak(6), zaak(7), zaak(8, { laag: 'socev' })],
    inbox: [mail(1), mail(2), mail(3), mail(4), mail(5), mail(6), mail(8)],
    v: { [D(2)]: { id: 'v2', status: 'klaar', soort: 'teken', zin: 'Teken de overeenkomst' }, [D(6)]: { id: 'v6', status: 'klaar', soort: 'taak', zin: 'Bel Piet' } },
    concepten: [{ id: D(8), draad: D(8), aan: '"Aart Boek" <aart@voorbeeld.example>', onderwerp: 'Boekstuk', datum: '2026-12-24' }, { id: 'a' + D(1).slice(1), draad: D(1), aan: 'x@y.example', onderwerp: 'Re: Onderwerp 1', datum: '2026-12-23' }, { id: D(9), draad: D(9), aan: 'zelf@getypt.example', onderwerp: 'Van David zelf', datum: '2026-12-24' }],
    reg: [[D(8), {}], [D(1), { wie: 'Piet' }], [D(7), { wie: 'al verstuurd' }]], bezig: [[D(5), 'antwoord']] });
  const u = await k.l.stand('prive');
  assert.deepEqual(u.lijsten.map(function (x) { return x.k + x.n; }), ['wacht4', 'concept2', 'teken1']);
  assert.deepEqual(namen(u), ['6:todo', '5:open', '3:open', '2:teken'], 'beantwoord (4), met concept (1), gearchiveerd (7) en laag socev (8) staan er niet');
  assert.equal(van(u, 'wacht').l[1].bezig, true); assert.equal(van(u, 'wacht').l[0].wie, 'Afzender 6');
  assert.deepEqual(van(u, 'concept').l.map(function (x) { return x.wie + ':' + x.doe; }), ['Aart Boek:concept', 'Piet:open'], 'alleen concepten van Socev die er nu echt staan');
  assert.equal(van(u, 'teken').l[0].zin, 'Teken de overeenkomst');
  assert.deepEqual([u.laadt, u.hoeftniet], [false, false]);
  assert.deepEqual(k.s.gemeld, [['prive', 7, k.s.t]], 'MailMan hoort meteen wat er nu in de inbox staat');
  const leeg = await opzet({}).l.stand('prive');
  assert.deepEqual([leeg.lijsten, leeg.laadt], [[], false]);
});
test('met oordeel: wie wacht staat erin ook als MailMan hem naar de Brain stuurde, wie niet wacht of voorbij is niet; de handeling past', async () => {
  const k = opzet({ zaken: [zaak(1), zaak(2, { laag: 'socev' }), zaak(3), zaak(4), zaak(5), zaak(6), zaak(7, { laag: 'weg', afmeld: true })],
    inbox: [1, 2, 3, 4, 5, 6, 7].map(function (n) { return mail(n, n === 5 ? { van: 'WDH <noreply@voorbeeld.example>' } : n === 6 ? { van: 'Loon <no-reply@voorbeeld.example>' } : {}); }).concat(mail(8), mail(9, { eigen: true })), fac: [D(4)],
    v: { [D(5)]: { id: 'v5', status: 'klaar', soort: 'antwoord', zin: 'x' } },
    o: { [D(1)]: oordeel({ wacht: false }), [D(2)]: oordeel({ zin: 'Geef je voorkeur door' }), [D(3)]: oordeel({ soort: 'uitnodiging', tot: '2026-12-11', voorbij: true }), [D(4)]: oordeel({ handeling: 'facturen' }), [D(5)]: oordeel({ handeling: 'facturen', leest: false }), [D(6)]: oordeel({ leest: false }) } });
  let u = await k.l.stand('prive');
  assert.deepEqual(namen(u), ['6:open', '5:facturen', '2:antwoord'], 'nooit een concept voor een no-reply; 4 staat al in Facturen; 7 is een nieuwsbrief; 8 kent MailMan niet en heeft nog geen oordeel; 9 beantwoordde hij zelf');
  assert.equal(van(u, 'wacht').l[2].zin, 'Geef je voorkeur door');
  assert.deepEqual([k.l.advies('prive', D(2)).doe, k.l.advies('prive', D(2)).zin, k.l.advies('prive', D(1)), k.l.advies('doktersmaten', D(2))], ['antwoord', 'Geef je voorkeur door', null, null], 'wv5132: de open mail zegt hetzelfde als het lijstje');
  assert.deepEqual([u.laadt, u.hoeftniet, k.s.lezen], [true, true, [[D(8)]]], 'alleen wat nog geen oordeel heeft wordt gelezen');
  k.o.o[D(8)] = oordeel({ handeling: 'taak' });
  u = await k.l.stand('prive'); assert.deepEqual([namen(u)[0], u.laadt], ['8:todo', false]);
  // het kruisje: alleen die regel, tot er een nieuw bericht komt
  assert.deepEqual(k.l.hoeftNiet('prive', D(8), D(8), false), { ok: true, al: false }); assert.match(k.s.afz, /a8@voorbeeld/);
  assert.ok(!namen(await k.l.stand('prive')).includes('8:todo'));
  k.l.hoeftNiet('prive', D(8), D(8), true); assert.ok(namen(await k.l.stand('prive')).includes('8:todo'), 'terug');
  k.l.hoeftNiet('prive', D(8), D(8), false); k.o.inbox.find(function (m) { return m.draad === D(8); }).gmail_id = D(0); k.s.t += 31000;
  assert.ok(namen(await k.l.stand('prive')).includes('8:todo'), 'nieuw bericht in het gesprek');
  assert.deepEqual(k.s.fouten, []);
});
test('gearchiveerd in Gmail: privé bij de eerstvolgende vraag weg, ook als de mail oud is', async () => {
  const k = opzet({ zaken: [zaak(1, { laatste: '2026-12-04T08:00:00.000Z' }), zaak(2)], inbox: [mail(1, { datum: '2026-12-04T08:00:00.000Z' }), mail(2)] });
  assert.deepEqual(namen(await k.l.stand('prive')), ['2:antwoord', '1:antwoord']);
  k.o.inbox = [mail(2)]; k.s.t += 60000;   // het lint vraagt elke minuut
  assert.deepEqual(namen(await k.l.stand('prive')), ['2:antwoord']); assert.equal(k.s.gemeld.length, 2);
});
test('Gmail geeft de inbox niet: privé de zaken van MailMan, nooit iets als verdwenen melden; na twintig minuten telt het oude antwoord niet meer', async () => {
  const k = opzet({ zaken: [zaak(1)], inbox: new Error('luik') });
  let u = await k.l.stand('prive'); assert.deepEqual([namen(u), k.s.gemeld, u.laadt], [['1:antwoord'], [], true]);
  k.o.inbox = [mail(1), mail(2)]; k.o.zaken.push(zaak(2)); k.s.t += 31000; assert.equal(van(await k.l.stand('prive'), 'wacht').n, 2);
  k.o.inbox = new Error('luik'); k.s.t += 60000; assert.equal(van(await k.l.stand('prive'), 'wacht').n, 2, 'even niets: het vorige blijft staan');
  k.o.zaken = [zaak(2)]; k.s.t += 21 * 60000; assert.deepEqual(namen(await k.l.stand('prive')), ['2:antwoord']);
});
test('een voorstel dat al gedaan is telt niet meer als te tekenen', async () => {
  const v = { [D(2)]: { id: 'v2', status: 'klaar', soort: 'teken', zin: 'Teken' } };
  assert.ok(van(await opzet({ zaken: [zaak(2)], inbox: [mail(2)], v }).l.stand('prive'), 'teken'));
  assert.equal(van(await opzet({ zaken: [zaak(2)], inbox: [mail(2)], v, gedaan: ['v2'] }).l.stand('prive'), 'teken'), null);
});
test('Doktersmaten: facturen vooraan, wacht alleen wat nu in de inbox staat en iets vraagt, geen Te tekenen, geen Naar Facturen', async () => {
  const o = { ronde: { n: 3, wacht: { n: 1, stuur_na: '2026-12-24T12:05:00Z', ids: [D(9)] } }, inbox: [mail(1), mail(2, { labels: ['INBOX', 'ACTIE_DS'] }), mail(3), mail(4, { labels: ['ACTIE_DS'] }), mail(5)],
    dm: { [D(1)]: zaak(1), [D(2)]: zaak(2, { actie: 0.2 }), [D(3)]: zaak(3, { actie: 0.2 }), [D(4)]: zaak(4), [D(5)]: zaak(5, { beantwoord: '2026-12-26' }), [D(6)]: zaak(6) }, factuur: [D(4)], v: { [D(1)]: { id: 'v', status: 'klaar', soort: 'teken', zin: 'x' } } };
  const k = opzet(o), u = await k.l.stand('doktersmaten');
  assert.deepEqual(u.lijsten.map(function (x) { return x.k + x.n; }), ['fac3', 'wacht2']);
  assert.deepEqual(van(u, 'wacht').l.map(function (x) { return x.draad; }), [D(2), D(1)]);
  assert.equal(u.exact.n, 1);
  const m = opzet(Object.assign({}, o, { o: { [D(1)]: oordeel({ wacht: false }), [D(2)]: oordeel({ handeling: 'facturen' }), [D(3)]: oordeel({}) } }));
  assert.deepEqual(namen(await m.l.stand('doktersmaten')), ['3:antwoord', '2:open']);
});
test('Gmail geeft geen antwoord: geen verzonnen nul, het vorige blijft staan, en hij vraagt niet elke keer opnieuw', async () => {
  const k = opzet({ zaken: [zaak(1)], inbox: [mail(1)], concepten: new Error('luik'), reg: [[D(8), {}]] });
  let u = await k.l.stand('prive');
  assert.equal(u.laadt, true); assert.equal(van(u, 'concept'), null); assert.equal(van(u, 'wacht').n, 1);
  await k.l.stand('prive'); assert.equal(k.s.roep.concepten, 1, 'binnen een halve minuut niet nog eens');
  k.o.concepten = [{ id: D(8), draad: D(8), aan: 'a@b.example', onderwerp: 'X', datum: '2026-12-24' }]; k.s.t += 91000;
  u = await k.l.stand('prive'); assert.equal(van(u, 'concept').n, 1);
  k.o.concepten = new Error('luik'); k.s.t += 91000; await k.l.stand('prive'); await new Promise(setImmediate);
  assert.equal(van(await k.l.stand('prive'), 'concept').n, 1, 'het vorige antwoord blijft staan');
  k.o.concepten = []; k.l.vergeet('prive'); await k.l.stand('prive'); await new Promise(setImmediate);
  assert.equal(van(await k.l.stand('prive'), 'concept'), null, 'na een druk meteen opnieuw kijken');
});
test('wv5116: is Socev net klaar met een mail, dan kijkt de pod meteen opnieuw in Gmail; een open vraag van Socev staat er altijd bij', async () => {
  const k = opzet({ zaken: [zaak(1), zaak(2)], inbox: [mail(1), mail(2)], bezig: [[D(1), 'antwoord']], reg: [[D(1), {}]], o: { [D(1)]: oordeel(), [D(2)]: oordeel({ wacht: false }) } });
  let u = await k.l.stand('prive'); assert.deepEqual([namen(u), k.s.roep.concepten], [['1:antwoord'], 1]);
  k.s.t += 5000; await k.l.stand('prive'); assert.equal(k.s.roep.concepten, 1, 'zolang het loopt niet vaker');
  k.o.bezig = []; k.o.concepten = [{ id: D(1), draad: D(1), aan: 'a@b.example', onderwerp: 'Re: Onderwerp 1', datum: '2026-12-24' }]; k.s.t += 5000;
  u = await k.l.stand('prive'); assert.equal(k.s.roep.concepten, 2); assert.deepEqual([van(u, 'wacht'), van(u, 'concept').n], [null, 1]);
  await k.l.stand('prive'); assert.equal(k.s.roep.concepten, 2, 'één keer');
  k.o.vraagt = [[D(2), 'Ga je akkoord?']]; u = await k.l.stand('prive'); assert.deepEqual(van(u, 'wacht').l.map(function (x) { return [x.zin, x.doe]; }), [['Vraag: Ga je akkoord?', 'open']]);
});
test('naam gewist na 14 dagen en Gmail even weg: de kop komt er op de achtergrond bij, één keer', async () => {
  const k = opzet({ zaken: [zaak(1, { wie: null, wat: null })], inbox: new Error('luik'), kop: { wie: 'Marja Visser', wat: 'Offerte' } });
  let u = await k.l.stand('prive'); assert.deepEqual([van(u, 'wacht').l[0].wie, u.laadt], ['', true]);
  await new Promise(setImmediate); u = await k.l.stand('prive'); await k.l.stand('prive');
  assert.deepEqual([van(u, 'wacht').l[0].wie, van(u, 'wacht').l[0].wat, k.s.roep.kop], ['Marja Visser', 'Offerte', 1]);
});
test('naamUit', () => { assert.deepEqual(['"Bos, W." <w@x.nl>', 'Piet <p@x.nl>, Jan <j@x.nl>', 'jan@x.nl', ''].map(L.naamUit), ['Bos, W.', 'Piet', 'jan', '']); });
