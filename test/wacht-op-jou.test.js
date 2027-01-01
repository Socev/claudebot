'use strict';
// wv5489 (David 1-1-2027: "Ik zie niets wat op mij wacht, bij 'Voor jou'?"): één regel voor "wacht op jou". Verzonnen kaarten en rijen.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const W = path.join(__dirname, '..');
const NB = require(W + '/nu-blok.js'), AF = require(W + '/agents-af.js'), VG = require(W + '/vj-groep.js');
const THUIS = { vandaag: '2027-01-01', blok: 'thuis', praktijkdag: false, opWerk: false }, WERK = { vandaag: '2027-01-04', blok: 'werk', praktijkdag: true, opWerk: true };

test('plekNodig: overal en telefoon altijd; praktijk, pc en auto alleen daar; een termijn morgen gaat voor', () => {
  const t = (waar, ctx, deadline) => NB.plekNodig({ waar, deadline }, ctx);
  for (const w of ['overal', 'pixel', null, undefined]) assert.strictEqual(t(w, THUIS), null);
  assert.strictEqual(t('praktijk', THUIS), 'als je op de praktijk bent'); assert.strictEqual(t('praktijk', WERK), null);
  assert.strictEqual(t('praktijk', { ...WERK, praktijkdag: false, opWerk: false }), 'als je op de praktijk bent');
  assert.strictEqual(t('pc', THUIS), 'als je achter de pc zit'); assert.strictEqual(t('pc', WERK), null);
  assert.strictEqual(t('auto', THUIS), 'als je bij de auto bent'); assert.strictEqual(t('auto', { ...THUIS, blok: 'weekend' }), null);
  assert.strictEqual(t('thuis', THUIS), null); assert.strictEqual(t('thuis', WERK), 'als je thuis bent');
  assert.strictEqual(t('pc', THUIS, '2027-01-02'), null); assert.strictEqual(t('pc', THUIS, '2027-01-03'), 'als je achter de pc zit');
});

function opJou(punten, ctx, beantwoord) {
  const S = { podMap: W, require, appYmd: () => ctx.vandaag, appVjPunten: async () => punten, appNuPlek: async () => (p) => NB.plekNodig(p, ctx), appVjVerplaatst: () => ({}), appVjAfgeleid: async () => ({ map: {} }),
    appVragen: () => ({}), appVjVrij: async () => ({}), appVjVolgorde: () => (a, b) => a.id - b.id, appVjZichtbaar: (p) => p.status === 'open', appVjKort: (p) => ({ id: p.id, titel: p.titel, status: p.status, deadline: p.deadline || null }),
    appVjBeantwoordKort: (p) => ((beantwoord || []).includes(p.id) ? { keuze: 'ja' } : null), appVjGroepVelden: (p) => ({ groep: 'todo', weekbundel: p.weekbundel, week: p.week }), logError: (w, e) => { throw e; }, path,
    appVjSamen: (l) => { const m = VG.weekSamen(l); Object.keys(m).forEach((k) => { const o = l.find((x) => x.id === m[k]); l.find((x) => x.id === Number(k)).samen_in = o.id; (o.samen = o.samen || []).push(Number(k)); }); } };
  return require(W + '/server-delen/antwoorden-openklappen-afloop-terug.js')(S).appVjOpJou(0);
}
const kaart = (id, waar, wv, o) => Object.assign({ id, sleutel: 'proef-' + id, titel: 'Proefkaart ' + id, status: 'open', soort: 'doen', waar, herkomst: wv ? { wv: [wv] } : { module: 'proef' } }, o);
const rij = (id, o) => Object.assign({ id, label: 'machinekamer:proef-' + id, samenvatting: 'Proef ' + id, status: 'geblokkeerd', geblokkeerd_door: 'David: iets', herkomst: 'david', bron: null, ouder_id: null, aangemaakt: '2027-01-01T08:00:00Z' }, o);

test('geval 1: thuis, alleen een kaart voor achter de pc = geen knop; op het werk wel', async () => {
  const l = [kaart(1, 'pc')];
  assert.strictEqual((await opJou(l, THUIS)).n, 0);
  const r = await opJou(l, WERK); assert.strictEqual(r.n, 1); assert.strictEqual(r.punt, 1);
});
test('geval 2: kaart beantwoord, of de rij wacht ook op een andere klus = in de rij', async () => {
  const stand = (o, w) => AF.gevraagd([w], { kaartVan: o.rij })[0].stand;
  const dicht = await opJou([kaart(2, 'overal', 20, { status: 'gedaan' })], THUIS); assert.strictEqual(stand(dicht, rij(20)), 'in_de_rij');
  const ja = await opJou([kaart(2, 'overal', 20, { soort: 'besluit' })], THUIS, [2]); assert.strictEqual(ja.n, 0); assert.strictEqual(stand(ja, rij(20)), 'in_de_rij');
  const open = await opJou([kaart(2, 'overal', 20)], THUIS); assert.strictEqual(open.n, 1);
  assert.strictEqual(stand(open, rij(20)), 'wacht_op_jou'); assert.strictEqual(stand(open, rij(20, { wacht_item_open: true })), 'in_de_rij');
  assert.strictEqual(AF.gevraagd([rij(20)], {})[0].stand, 'wacht_op_jou', 'Voor jou niet te lezen: de rij zelf');
});
test('geval 3: kaart voor een andere plek = de plek erbij, niet "wacht op jou"', async () => {
  const o = await opJou([kaart(3, 'praktijk', 30), kaart(4, 'auto', 40)], THUIS);
  assert.strictEqual(o.n, 0);
  const g = AF.gevraagd([rij(30), rij(40)], { kaartVan: o.rij });
  assert.deepStrictEqual(g.map((x) => [x.sleutel, x.stand, x.plek, x.klussen[0].plek]).sort(), [['wv30', 'in_de_rij', 'als je op de praktijk bent', 'als je op de praktijk bent'], ['wv40', 'in_de_rij', 'als je bij de auto bent', 'als je bij de auto bent']]);
  const p = await opJou([kaart(3, 'praktijk', 30), kaart(4, 'auto', 40)], WERK); assert.strictEqual(p.n, 1); assert.strictEqual(p.rij(rij(30)).plek, null);
});
test('samengevoegd telt via de open kaart; de bundelkaart van de week telt niet naast zijn vragen', async () => {
  const s = await opJou([kaart(5, 'overal', 50, { status: 'samengevoegd', samengevoegd_in: 'proef-6' }), kaart(6, 'overal', 60)], THUIS);
  assert.deepStrictEqual(s.rij(rij(50)), { punt: 6, plek: null });
  assert.strictEqual((await opJou([kaart(7, 'overal', null, { weekbundel: true }), kaart(8, 'overal', null, { week: true }), kaart(9, 'overal', null, { week: true })], THUIS)).n, 2);
  const b = await opJou([kaart(7, 'overal', null, { weekbundel: true }), kaart(8, 'praktijk', null, { week: true })], THUIS);
  assert.strictEqual(b.n, 0); assert.deepStrictEqual(Object.keys(b.kaart), ['8']);
});
test('OVIS Code: kaart voor een andere plek staat bij Gepland met die plek, zonder kaart gewoon in de rij', () => {
  const m = require(W + '/code-nu.js').maak({ rijen: [rij(30), rij(31), rij(32)], reg: {}, appVan: () => 'proef', nu: 0 });
  const k = { per: { 30: 3, 32: 9 }, elders: { 30: 'als je op de praktijk bent' } };
  assert.deepStrictEqual(m.straks(k).map((x) => [x.wv, x.wanneer]), [[30, { soort: 'plek', tekst: 'als je op de praktijk bent' }], [31, { soort: 'rij' }]]);
  assert.strictEqual(m.straks(null).length, 0);
});
