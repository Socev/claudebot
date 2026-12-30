'use strict';
// wv5401: dubbele contacten. Alle namen, nummers en adressen zijn verzonnen.
const test = require('node:test'), assert = require('node:assert');
const D = require('../contacten-dubbel.js');
let n = 0;
const c = (naam, tel, mail, o) => Object.assign({ resource_name: 'people/c' + (++n), weergavenaam: naam, telefoons_e164: [].concat(tel || []), emails_plat: [].concat(mail || []), telefoons: [], adressen: [], groepen: [] }, o);
const M1 = '+31600000001', M2 = '+31600000002', V = '+31330000001', E = 'x@thuis.invalid';
const klasse = (a, b) => D.vergelijk(a, b).klasse;
test('zeker: achternaam en voorletter passen en een eigen nummer of mailadres is gelijk', () => {
  for (const [a, b] of [['Verzonnen, A.B.C. van', 'A.B.C. Verzonnen'], ['Marieke van Verzonnen-Bedacht', 'Verzonnen-Bedacht, M.M. van'], ['ABH. Verzonnen', 'Hubert van Verzonnen'], ['Verzonnen, L.A.', 'Verzonnen, L.A.'],
    ['Verzonnen, M.W. van der', 'Mirjam van der Verzonnen'], ['Verzonnen , M. (Mark) den', 'Mark Den Verzonnen (wrnmr)'], ['Vijzel, N.', 'Vyzel, N.'], ['Verzonnen de, A', 'A Verzonnen de']]) assert.equal(klasse(c(a, M1), c(b, M1)), 'zeker', a + ' / ' + b);
  assert.equal(klasse(c('Verzonnen, A.', [], E), c('Anna Verzonnen', [], E)), 'zeker');
});
test('niet: gezin, praktijk, bedrijf, stel, verjaardag', () => {
  assert.equal(klasse(c('Verzonnen, H.', M1, E), c('Verzonnen, J.M.', M1, E)), 'niet');
  assert.equal(klasse(c('Erna Verzonnen', V), c('Dirk Verzonnen', V)), 'niet');
  assert.equal(klasse(c('Janna Verzonnen', V), c('Jan-Willem Verzonnen', V)), 'niet');
  assert.equal(klasse(c('Verzonnen, A.', V), c('Bedacht, C.', V)), 'niet');
  assert.equal(klasse(c('Huisartsenpraktijk Bedacht', V), c('Anna Bedacht', V)), 'niet');
  assert.equal(klasse(c('CPA Bedacht SPOED', V), c('CPA Bedacht NIET SPOED', V)), 'niet');
  assert.equal(klasse(c('Hans/Mirjam Bedacht', M1), c('Hans Bedacht', M1)), 'niet');
  assert.equal(klasse(c('Anna Bedacht', M1, [], { verjaardag: '1980-01-02' }), c('Anna Bedacht', M1, [], { verjaardag: '1981-03-04' })), 'niet');
  assert.equal(klasse(c('A. Bedacht'), c('Anton Bedacht')), 'niet');   // alleen een letter en een achternaam is geen bewijs
});
test('waarschijnlijk: alleen een voornaam, getrouwde naam, of gelijke naam zonder gedeeld gegeven', () => {
  assert.equal(klasse(c('Lara', M1), c('Verzonnen, L.P.', M1)), 'waarschijnlijk');
  assert.equal(klasse(c('Verzonnen, P.K.', M1), c('Bedacht, P.K.', M1)), 'waarschijnlijk');
  assert.equal(klasse(c('Anna Bedacht', M1), c('anna bedacht', M2)), 'waarschijnlijk');
  assert.equal(klasse(c('Kim Bedacht', M1), c('Bedacht, R.', M1)), 'waarschijnlijk');
});
test('de samengevoegde kaart verliest niets: nummers, adressen, notities en oude namen', () => {
  const a = c('Verzonnen, M.M. van', [V, M1], 'werk@praktijk.invalid', { notities: 'Huisarts\nregel twee', groepen: ['A'], adressen: [{ volledig: 'Proefweg 1' }] }), b = c('Marieke Verzonnen (wrnmr)', [M1, M2], E, { organisatie: 'Bedacht', groepen: ['B'], adressen: [{ volledig: 'Proefweg 2' }], telefoons: [{ waarde: '1234', e164: '1234' }] });
  const g = D.maakLijst([a, b], [a.resource_name]).groepen; assert.equal(g.length, 1); const s = g[0].samen;
  assert.equal(s.blijft, a.resource_name); assert.equal(s.naam, 'Marieke van Verzonnen');
  assert.deepEqual(s.nummers.slice().sort(), [V, M1, M2, '1234'].sort()); assert.ok(s.nummers[0].startsWith('+316')); assert.deepEqual(s.mails.length, 2);
  assert.deepEqual(s.adressen.slice().sort(), ['Proefweg 1', 'Proefweg 2']); assert.equal(s.notities[0], 'Huisarts\nregel twee');
  assert.match(s.notities.join(' '), /Huisarts[^]*Stond ook als: Verzonnen, M\.M\. van; Marieke Verzonnen \(wrnmr\)/); assert.deepEqual(s.groepen, ['A', 'B']); assert.match(s.let_op, /2 mobiele nummers/);
});
test('groepen: drie kaarten één groep, nooit via een tussenkaart twee mensen bij elkaar, vaste sleutel', () => {
  const drie = [c('Verzonnen, A.', M1), c('Huisarts AB Verzonnen', M1), c('Verzonnen, A.B.', M1)];
  const l = D.maakLijst(drie); assert.equal(l.groepen.length, 1); assert.equal(l.groepen[0].kaarten.length, 3); assert.equal(l.groepen[0].klasse, 'zeker');
  assert.equal(D.maakLijst(drie.slice().reverse()).groepen[0].id, l.groepen[0].id); assert.notEqual(D.maakLijst(drie.slice(0, 2)).groepen[0].id, l.groepen[0].id);
  // V. past bij Vera én bij Victor (zelfde huisnummer), maar Vera en Victor zijn twee mensen
  const g = D.maakLijst([c('Vera Bedacht', M1), c('Bedacht, V.', M1), c('Victor Bedacht', M1)]).groepen; assert.ok(g.every((x) => !(x.kaarten.some((k) => /Vera/.test(k.naam)) && x.kaarten.some((k) => /Victor/.test(k.naam)))));
  // review: een tussenkaart maakt van twee onzekere mensen nooit een zekere groep
  const tk = D.maakLijst([c('Mark Bedacht', M1), c('Bedacht, M.', M1), c('Maria Bedacht', M1)]).groepen; assert.ok(tk.length && tk.every((x) => x.klasse === 'waarschijnlijk' || x.kaarten.length === 2)); assert.ok(!tk.some((x) => x.klasse === 'zeker' && x.kaarten.length === 3));
  const t0 = Date.now(); D.naamDelen('Anna ' + 'abcdefgh'.repeat(200) + '!!!'); D.naamDelen(('ab '.repeat(400)) + '?'); assert.ok(Date.now() - t0 < 500);
  const n2 = D.maakLijst([c('Erna Bedacht', V), c('Dirk Verzonnen', V)]); assert.equal(n2.groepen.length, 0); assert.equal(n2.niet.length, 1);
});
test('server-deel: lijst, keuze bewaren en terugzetten, onbekende groep en lege spiegel geweigerd', async () => {
  const schijf = {}, uit = [], pad = require('path').join(__dirname, '..'); let rijen = [c('Verzonnen, A.', M1), c('Anna Verzonnen', M1)];
  const S = { podMap: pad, require, path: require('path'), APP_DATA: '/x', appTeller: () => true, logError: () => {}, appLeesStreng: (p, d) => schijf[p] || d, appSchrijfJson: (p, o) => { schijf[p] = JSON.parse(JSON.stringify(o)); },
    appStuur: (r, s, j) => uit.push([s, j]), appWeiger: (r, s) => uit.push([s]), sbBeheerQuery: async (q) => { assert.doesNotMatch(q, /insert|update|delete/i); return { ok: true, json: async () => [{ j: { contacten: rijen, gekoppeld: null } }] }; } };
  const R = require('../server-delen/contacten-dubbel.js')(S).appContactenDubbel, r = async (route, d) => { await R({}, { _app: {} }, {}, route, d); return uit.pop(); };
  const id = (await r('GET /app/brain/contacten/dubbel'))[1].groepen[0].id, K = 'POST /app/brain/contacten/keuze';
  assert.equal((await r('GET /app/brain/contacten/stand'))[1].open, 1);
  assert.deepEqual((await r(K, { ids: [id], keuze: 'samen' }))[1].stand.open, 0); assert.equal(schijf['/x/contacten-keuzes.json'].groepen[id].kaarten.length, 2); assert.equal(schijf['/x/contacten-keuzes.json'].groepen[id].vinger, D.keuzeVinger(rijen.slice().reverse()));
  assert.equal((await r('GET /app/brain/contacten/dubbel'))[1].groepen[0].keuze, 'samen');
  assert.equal((await r(K, { ids: [id, 'x'], keuze: 'laat' }))[0], 409); assert.equal((await r(K, { ids: [id], keuze: 'weg' }))[0], 400); assert.equal(schijf['/x/contacten-keuzes.json'].groepen[id].keuze, 'samen');
  assert.equal((await r(K, { ids: [id], keuze: 'open' }))[1].stand.open, 1);
  schijf['/x/contacten-keuzes.json'] = { kapot: 1 }; assert.equal((await r(K, { ids: [id], keuze: 'laat' }))[0], 503); assert.deepEqual(schijf['/x/contacten-keuzes.json'], { kapot: 1 });
  schijf['/x/contacten-keuzes.json'] = { groepen: [] }; assert.equal((await r(K, { ids: [id], keuze: 'laat' }))[0], 503);
  rijen = []; const R2 = require('../server-delen/contacten-dubbel.js')(S).appContactenDubbel; await R2({}, { _app: {} }, {}, 'GET /app/brain/contacten/stand'); assert.equal(uit.pop()[0], 503);
});
