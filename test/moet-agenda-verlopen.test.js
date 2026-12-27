'use strict';
// wv5238 (David 27-12-2026): een verlopen agendakaart blijft in Voor jou staan (verlopen: true) tot hij hem wegzet, hem opnieuw laat
// voorleggen of de dag voorbij is. Verzonnen gegevens. Draaien: node --test test/moet-agenda-verlopen.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const bron = fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'meldingenkanaal-fase.js'), 'utf8')
  .replace('return { appMoetBericht,', 'return { appMoetIetsUit, appMoetBericht,');
const m = { exports: {} };
new Function('module', 'exports', 'require', bron)(m, m.exports, require);
const ymd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
const vorm = (e, nu) => ({ knoppen: Object.keys(e.knoppen).map((k) => { const K = e.knoppen[k]; return { knop: k, open: K.stand !== 'klaar' && nu < K.verloopt + 300000, verloopt: new Date(K.verloopt).toISOString(), pagina: K.pagina || null, uitkomst: K.uitkomst || null }; }) });
const S = { podMap: path.join(__dirname, '..'), require, APP_JOB_RE: /^[a-f0-9]{16}$/, APP_STILTE_TABEL: 'x', APP_VRAAG_GELDIG_MS: 72 * 3600e3, appAntwoord: () => null, appGeschiedenisRuw() {}, appLogLees() {}, appLogPad() {},
  appMoetFactuurKlaar() {}, appN8nRijen() {}, appStaat: {}, appStilLees: () => [], appVjVraagJobs() {}, appVraagKnoppenVeld() {}, appVraagUit() {}, appVragen: () => ({}), appYmd: ymd, fs, logError() {}, appAgendaVorm: vorm, appVjGekoppeld: () => null };
const { appMoetIetsUit } = m.exports(S);
const nu = Date.parse('2026-12-27T08:00:00Z'), uur = 3600e3, A = 'a'.repeat(16), B = 'b'.repeat(16);
const tekst = (titel, dag) => 'Bevestig in je agenda:\nNieuwe afspraak in Davids Gezin-agenda op ' + (dag || 'zaterdag 9 januari 2027 t/m zondag 10 januari 2027 (hele dagen)') + ': "' + titel + '".';
const it = (job, oud, o) => Object.assign({ t: new Date(nu - oud * uur).toISOString(), job_id: job, soort: 'socev', bron: 'agenda', ok: true, tekst: '', antwoord: tekst('Proefhotel') }, o);
const kn = (oud, o, e) => Object.assign({ kanaal: 'hoofd', t: new Date(nu - oud * uur).toISOString(), knoppen: { uitvoeren: Object.assign({ verloopt: nu - (oud - 2) * uur, stand: 'open', pagina: null, uitkomst: null }, o) } }, e);
const doe = (items, ag, weg, kanaal) => appMoetIetsUit({ [kanaal || 'hoofd']: items }, {}, ag, [], nu, {}, undefined, null, { weg: weg || {} }).map((x) => x.job_id + (x.verlopen ? ':verlopen' : ''));

test('verlopen en nooit gedrukt: blijft staan met verlopen', () => assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25) }), [A + ':verlopen']));
test('nog geldig: zoals altijd, zonder verlopen', () => assert.deepStrictEqual(doe([it(A, 1)], { [A]: kn(1) }), [A]));
test('gedrukt, uitkomst onzeker of bezig: weg', () => {
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25, { stand: 'klaar', pagina: 'afgewezen' }) }), []);
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25, { uitkomst: 'Geen antwoord van de agenda' }) }), []);
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25, { stand: 'bezig', sinds: nu - uur }) }), []);
});
test('weggezet of getypt beantwoord: weg', () => {
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25) }, { [A]: 'x' }), []);
  assert.deepStrictEqual(doe([it(A, 25), { t: new Date(nu - uur).toISOString(), job_id: B, soort: 'bericht', tekst: 'hoeft niet', antwoord: 'ok', antwoord_op: A }], { [A]: kn(25) }), []);
});
test('nieuwere kaart met dezelfde titel vervangt de oude, ook als die al gedrukt is', () => {
  assert.deepStrictEqual(doe([it(A, 25), it(B, 1)], { [A]: kn(25), [B]: kn(1) }), [B]);
  assert.deepStrictEqual(doe([it(A, 25), it(B, 1)], { [A]: kn(25), [B]: kn(1, { stand: 'klaar', pagina: 'uitgevoerd' }) }), []);
  assert.deepStrictEqual(doe([it(A, 25), it(B, 1, { antwoord: tekst('Iets anders') })], { [A]: kn(25), [B]: kn(1) }).sort(), [A + ':verlopen', B]);
});
test('dag voorbij: weg; vandaag of laatste dag nog niet voorbij: blijft', () => {
  assert.deepStrictEqual(doe([it(A, 25, { antwoord: tekst('X y', 'zaterdag 26 december 2026, 19:00-19:30') })], { [A]: kn(25) }), []);
  assert.deepStrictEqual(doe([it(A, 25, { antwoord: tekst('X y', 'zondag 27 december 2026, 19:00-19:30') })], { [A]: kn(25) }), [A + ':verlopen']);
  assert.deepStrictEqual(doe([it(A, 25, { antwoord: tekst('X y', 'zaterdag 26 december 2026 t/m maandag 28 december 2026 (hele dagen)') })], { [A]: kn(25) }), [A + ':verlopen']);
});
test('reeks, andere bron, machinekamer en proefagenda: niet', () => {
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25, {}, { reeks: { id: 'r', nr: 1, van: 2 } }) }), []);
  assert.deepStrictEqual(doe([it(A, 25, { bron: 'sms' })], { [A]: kn(25) }), []);
  assert.deepStrictEqual(doe([it(A, 25)], { [A]: kn(25, {}, { kanaal: 'machinekamer' }) }, {}, 'machinekamer'), []);
  assert.deepStrictEqual(doe([it(A, 25, { antwoord: tekst('SOCEV PROEF x') })], { [A]: kn(25) }), []);
});
