'use strict';
// test/gmail-lijst.test.js — wv5065: de regel boven de inbox in Gmail. Alles verzonnen. node --test test/gmail-lijst.test.js
const test = require('node:test');
const assert = require('node:assert');
const L = require('../gmail-lijst.js');
const D = function (n) { return '18c7a2b3c4d5000' + n; };
const zaak = function (n, o) { return Object.assign({ draad: D(n), gmail_id: D(n), wie: 'Afzender ' + n, wat: 'Onderwerp ' + n, laatste: '2026-12-2' + n + 'T08:00:00.000Z', reden: 'vraagt_actie', actie: 0.9, beantwoord: null }, o); };
function opzet(o) {
  o = Object.assign({ zaken: [], concepten: [], inbox: [], reg: [], v: {}, bezig: [], gedaan: [], ronde: null, kop: null, dm: {}, factuur: [] }, o);
  const s = { t: Date.parse('2026-12-24T12:00:00Z'), fouten: [], roep: { concepten: 0, inbox: 0, kop: 0 } };
  const l = L.maak({ nu: function () { return s.t; }, fout: function (a, e) { s.fouten.push(e.message); },
    zaken: function () { return o.zaken; }, zaak: function (pv, d) { return o.dm[d] || null; }, factuur: function (d) { return o.factuur.includes(d); },
    inbox: async function () { s.roep.inbox++; if (o.inbox instanceof Error) throw o.inbox; return o.inbox; },
    concepten: async function () { s.roep.concepten++; if (o.concepten instanceof Error) throw o.concepten; return o.concepten; },
    register: function () { return new Map(o.reg); }, voorstel: function (pv, d) { return o.v[d] || null; },
    gedrukt: function () { return { bezig: new Map(o.bezig), voorstel: new Set(o.gedaan) }; }, kop: async function () { s.roep.kop++; return o.kop; }, ronde: function () { return o.ronde; } });
  return { l, s, o };
}
const van = function (u, k) { return u.lijsten.find(function (x) { return x.k === k; }) || null; };

test('privé: wacht op jou, concepten en te tekenen; elk getal is het aantal regels, een nul gaat niet mee', async () => {
  const k = opzet({ zaken: [zaak(1), zaak(2), zaak(3, { reden: 'slotje' }), zaak(4, { beantwoord: '2026-12-24T09:00:00.000Z' }), zaak(5, { reden: 'persoonlijk', actie: 0.1 }), zaak(6)],
    v: { [D(2)]: { id: 'v2', status: 'klaar', soort: 'teken', zin: 'Teken de overeenkomst' }, [D(6)]: { id: 'v6', status: 'klaar', soort: 'taak', zin: 'Bel Piet' } },
    concepten: [{ id: D(8), draad: D(8), aan: '"Aart Boek" <aart@voorbeeld.example>', onderwerp: 'Boekstuk', datum: '2026-12-24' }, { id: 'a' + D(1).slice(1), draad: D(1), aan: 'x@y.example', onderwerp: 'Re: Onderwerp 1', datum: '2026-12-23' }, { id: D(9), draad: D(9), aan: 'zelf@getypt.example', onderwerp: 'Van David zelf', datum: '2026-12-24' }],
    reg: [[D(8), {}], [D(1), { wie: 'Piet' }], [D(7), { wie: 'al verstuurd' }]], bezig: [[D(5), 'antwoord']] });
  const u = await k.l.stand('prive');
  assert.deepEqual(u.lijsten.map(function (x) { return x.k + x.n; }), ['wacht4', 'concept2', 'teken1']);
  assert.deepEqual(van(u, 'wacht').l.map(function (x) { return x.wat + ':' + x.doe; }), ['Onderwerp 6:todo', 'Onderwerp 5:open', 'Onderwerp 3:open', 'Onderwerp 2:teken'], 'beantwoord (4) en met concept (1) staan er niet');
  assert.equal(van(u, 'wacht').l[1].bezig, true);
  assert.deepEqual(van(u, 'concept').l.map(function (x) { return x.wie + ':' + x.doe; }), ['Aart Boek:concept', 'Piet:open'], 'alleen concepten van Socev die er nu echt staan');
  assert.equal(van(u, 'teken').l[0].zin, 'Teken de overeenkomst');
  assert.equal(u.laadt, false);
  const leeg = await opzet({}).l.stand('prive');
  assert.deepEqual([leeg.lijsten, leeg.laadt], [[], false]);
});
test('een voorstel dat al gedaan is telt niet meer als te tekenen', async () => {
  const v = { [D(2)]: { id: 'v2', status: 'klaar', soort: 'teken', zin: 'Teken' } };
  assert.ok(van(await opzet({ zaken: [zaak(2)], v }).l.stand('prive'), 'teken'));
  assert.equal(van(await opzet({ zaken: [zaak(2)], v, gedaan: ['v2'] }).l.stand('prive'), 'teken'), null);
});
test('Doktersmaten: facturen vooraan, wacht alleen wat nu in de inbox staat en iets vraagt, geen Te tekenen', async () => {
  const k = opzet({ ronde: { n: 3, wacht: { n: 1, stuur_na: '2026-12-24T12:05:00Z', ids: [D(9)] } }, inbox: [{ draad: D(1), labels: ['INBOX'] }, { draad: D(1), labels: ['INBOX'] }, { draad: D(2), labels: ['INBOX', 'ACTIE_DS'] }, { draad: D(3), labels: [] }, { draad: D(4), labels: ['ACTIE_DS'] }, { draad: D(5), labels: [] }],
    dm: { [D(1)]: zaak(1), [D(2)]: zaak(2, { actie: 0.2 }), [D(3)]: zaak(3, { actie: 0.2 }), [D(4)]: zaak(4), [D(5)]: zaak(5, { beantwoord: '2026-12-26' }), [D(6)]: zaak(6) }, factuur: [D(4)], v: { [D(1)]: { id: 'v', status: 'klaar', soort: 'teken', zin: 'x' } } });
  const u = await k.l.stand('doktersmaten');
  assert.deepEqual(u.lijsten.map(function (x) { return x.k + x.n; }), ['fac3', 'wacht2']);
  assert.deepEqual(van(u, 'wacht').l.map(function (x) { return x.draad; }), [D(2), D(1)]);
  assert.equal(u.exact.n, 1);
});
test('Gmail geeft geen antwoord: geen verzonnen nul, het vorige blijft staan, en hij vraagt niet elke keer opnieuw', async () => {
  const k = opzet({ zaken: [zaak(1)], concepten: new Error('luik'), reg: [[D(8), {}]] });
  let u = await k.l.stand('prive');
  assert.equal(u.laadt, true); assert.equal(van(u, 'concept'), null); assert.equal(van(u, 'wacht').n, 1);
  await k.l.stand('prive'); assert.equal(k.s.roep.concepten, 1, 'binnen anderhalve minuut niet nog eens');
  k.o.concepten = [{ id: D(8), draad: D(8), aan: 'a@b.example', onderwerp: 'X', datum: '2026-12-24' }]; k.s.t += 91000;
  u = await k.l.stand('prive'); assert.equal(van(u, 'concept').n, 1);
  k.o.concepten = new Error('luik'); k.s.t += 91000; await k.l.stand('prive'); await new Promise(setImmediate);
  assert.equal(van(await k.l.stand('prive'), 'concept').n, 1, 'het vorige antwoord blijft staan');
  k.o.concepten = []; k.l.vergeet('prive'); await k.l.stand('prive'); await new Promise(setImmediate);
  assert.equal(van(await k.l.stand('prive'), 'concept'), null, 'na een druk meteen opnieuw kijken');
});
test('naam gewist na 14 dagen: de kop komt er op de achtergrond bij, één keer', async () => {
  const k = opzet({ zaken: [zaak(1, { wie: null, wat: null })], kop: { wie: 'Marja Visser', wat: 'Offerte' } });
  let u = await k.l.stand('prive'); assert.deepEqual([van(u, 'wacht').l[0].wie, u.laadt], ['', true]);
  await new Promise(setImmediate); u = await k.l.stand('prive'); await k.l.stand('prive');
  assert.deepEqual([van(u, 'wacht').l[0].wie, van(u, 'wacht').l[0].wat, u.laadt, k.s.roep.kop], ['Marja Visser', 'Offerte', false, 1]);
});
test('naamUit', () => { assert.deepEqual(['"Bos, W." <w@x.nl>', 'Piet <p@x.nl>, Jan <j@x.nl>', 'jan@x.nl', ''].map(L.naamUit), ['Bos, W.', 'Piet', 'jan', '']); });
