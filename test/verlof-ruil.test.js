'use strict';
// wv5067: OVIS Verlof — geruilde werkdagen uit berichten en het artsenrooster. Alleen VERZONNEN personen en gesprekken; het model is nagebootst (het antwoord staat in de toets).
// Draaien: node --no-warnings --test test/verlof-ruil.test.js   (VR_JS=<pad> voor een kruisproef)
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const V = require('../verlof.js'), B = require('../verlof-berichten.js'), R = require(process.env.VR_JS || '../verlof-ruil.js');
const pers = (sleutel, naam, w1, w2, van) => ({ sleutel, naam, cao: 'hz', nmbrs_id: 'id-' + sleutel, dienst: [{ van: van || '2024-01-01', tot: null }], rooster: [{ van: van || '2024-01-01', uren: 20, w1: w1.concat([0, 0]), w2: (w2 || w1).concat([0, 0]) }] });
const P = [pers('tess', 'Tess van Verzonnen', [9, 9, 0, 0, 0]), pers('oda', 'Oda Omdeweek', [0, 9, 9, 0, 9], [0, 9, 0, 0, 9]), pers('mia', 'Mia Proefstra', [8, 8, 0, 8, 0]), pers('kato', 'Kato Bedacht', [0, 0, 8.5, 8.5, 8.5]), pers('nieuw', 'Nina Nieuw', [9, 9, 0, 0, 0], null, '2027-04-01'),
  pers('cynthia', 'Cynthia Proefmanager', [4, 0, 4, 0, 0])];
const CFG = { goedkeurders: ['cynthia'], initialen: { tess: 'TvV', oda: 'OO', nieuw: 'NN' }, personen: [{ sleutel: 'oda', week1: '2026-12-28' }] }, DAG = '2027-03-01', NU = DAG + 'T06:00:00.000Z';   // 1-3-2027 = maandag; 22-2 en 8-3 zijn weken met Oda's woensdag
const anker = (d) => Math.round((Date.parse(V.plus(d, -V.weekdag(d))) - Date.parse('2026-12-28')) / 604800000) % 2 === 0;
function vol(van, tot) { const x = {}; for (let d = van; d <= tot; d = V.plus(d, 1)) { const w = V.weekdag(d); if (w < 5) x[d] = ['DS'].concat(w < 2 ? ['TvV 9-17u'] : [], w === 1 || w === 4 || (w === 2 && anker(d)) ? ['OO'] : []); } return x; }
const ROOSTER = vol('2026-12-28', '2027-06-30');
const wijzig = (weg, erbij, code, staart) => { const x = JSON.parse(JSON.stringify(ROOSTER)), c = code || 'TvV'; weg.forEach((d) => { x[d] = x[d].filter((y) => !y.startsWith(c)); }); erbij.forEach((d) => { (x[d] = x[d] || []).push(c + (staart || '')); }); return x; };
const paar = (l) => l.map((x) => [x.persoon, x.weg.join(), x.erbij.join(), x.twijfel ? 1 : 0]);
const b = (dag, tijd, wie, tekst, citaat, bron) => ({ bron: bron || 'whatsapp', gesprek: (bron || '') + 'proef', op: dag + ' ' + tijd, wie, tekst, citaat: citaat || null });
const leeg = () => { const db = V.open(':memory:'); V.metaZet(db, 'stand', { op: NU, personen: P, punten: [] }); return db; };
const nmbrs = (db, wie, van, tot, uren, ref) => V.erbij(db, { persoon: wie, van, tot, uren: -uren * 100, soort: 'wettelijk', wat: 'opname', bron: 'nmbrs', ref: ref || 'n1', kern: 'x' }, 'goedgekeurd', 'Nmbrs', NU);
const voorstel = (x) => Object.assign({ persoon: 'mia', weg: ['2027-03-09'], erbij: ['2027-03-10'], met: '', bericht: 'b1', zin: 'woensdag 10 maart ipv dinsdag 9 maart', aard: 'geregeld' }, x);
const M1 = b('2027-02-26', '09:00', 'Mia', 'Ik werk woensdag 10 maart ipv dinsdag 9 maart.'), M2 = b('2027-02-26', '09:00', 'Mia', 'Kan ik woensdag 10 maart werken ipv dinsdag 9 maart?'), Z2 = 'woensdag 10 maart werken ipv dinsdag 9 maart';
async function draai(berichten, antwoorden, o) {
  const db = (o && o.db) || leeg(), l = [].concat(antwoorden || []), vragen = [], d = Object.assign({ config: CFG, personen: P, vandaag: DAG, nu: NU, bronnen: { whatsapp: berichten } }, o && o.d);
  const u = await B.ronde(db, d, async (s, p, schema) => { if (!schema.properties.ruilingen) return { ok: true, data: { verzoeken: [] } }; vragen.push(p); const a = l.shift(); return a === 'stuk' ? { ok: false } : { ok: true, data: { ruilingen: a === undefined ? [] : [].concat(a) } }; });
  const open = (rooster, vandaag) => R.open(db, { personen: P, config: CFG, vandaag: vandaag || d.vandaag, rooster: rooster || null });
  return { db, u, vragen, open, l: open((o && o.rooster) || null) };
}
const kort = (l) => l.map((x) => [x.wie, x.dagen.map((y) => y[0]).join(), x.erbij.map((y) => y[0]).join(), x.twijfel ? 1 : 0]);

test('artsenrooster: vaste dag weg en dag erbij in dezelfde week = ruil; één van de twee = niets', () => {
  const U = (dagen) => paar(R.uitRooster(P, CFG, dagen, DAG));
  assert.deepStrictEqual(U(ROOSTER), []);
  assert.deepStrictEqual(U(wijzig(['2027-03-15'], ['2027-03-19'])), [['tess', '2027-03-15', '2027-03-19', 0]]);
  assert.deepStrictEqual(U(wijzig(['2027-03-15'], [])), [], 'alleen weg'); assert.deepStrictEqual(U(wijzig([], ['2027-03-19'])), [], 'alleen erbij');
  assert.deepStrictEqual(U(wijzig(['2027-03-15', '2027-03-16'], ['2027-03-18'])), [['tess', '2027-03-16', '2027-03-18', 0]], 'een extra dag hoort bij één gemiste dag, de dichtstbijzijnde');
  assert.deepStrictEqual(U(wijzig(['2027-03-15', '2027-03-16'], ['2027-03-17', '2027-03-18'])).length, 2);
});
test('artsenrooster: andere week hooguit 14 dagen en met twijfel; een hele week weg is geen ruil; terug tot 60 dagen; feestdag telt niet', () => {
  const U = (dagen, dag) => paar(R.uitRooster(P, CFG, dagen, dag || DAG));
  assert.deepStrictEqual(U(wijzig(['2027-03-15'], ['2027-03-24'])), [['tess', '2027-03-15', '2027-03-24', 1]]);
  assert.deepStrictEqual(U(wijzig(['2027-03-16'], ['2027-03-31'])), [], '15 dagen');
  assert.deepStrictEqual(U(wijzig(['2027-03-15', '2027-03-16'], ['2027-03-24'])), [], 'hele week weg');
  const oud = wijzig(['2027-01-11'], ['2027-01-13']); assert.strictEqual(U(oud, '2027-03-14').length, 1, '60 dagen terug'); assert.deepStrictEqual(U(oud, '2027-03-15'), []);
  assert.deepStrictEqual(U(wijzig(['2027-03-29'], ['2027-03-31'])), [], 'Tweede Paasdag is geen werkdag');
  assert.deepStrictEqual(U(wijzig(['2027-03-15'], ['2027-03-19'], 'NN')), [], 'nog niet in dienst');
});
test('om de week exact: alleen haar eigen woensdag telt als vast, ook over de jaarwisseling', () => {
  const U = (dagen, dag) => paar(R.uitRooster(P, CFG, dagen, dag || DAG));
  assert.strictEqual(R.vast(P[1], '2026-12-16', CFG), 9); assert.strictEqual(R.vast(P[1], '2026-12-23', CFG), 0); assert.strictEqual(R.vast(P[1], '2026-12-30', CFG), 9); assert.strictEqual(R.vast(P[1], '2027-01-06', CFG), 0); assert.strictEqual(R.vast(P[1], '2027-01-13', CFG), 9);
  assert.strictEqual(R.vast(P[1], '2027-01-13', {}), null, 'zonder week1 niet te zeggen');
  assert.deepStrictEqual(U(wijzig(['2027-03-10'], ['2027-03-03'], 'OO')), [['oda', '2027-03-10', '2027-03-03', 1]], 'woensdag een week eerder');
  assert.deepStrictEqual(U(wijzig(['2027-03-09'], ['2027-03-11'], 'OO')), [['oda', '2027-03-09', '2027-03-11', 0]]);
});
test('open: vorm, kenmerk en uren; Aurore of een nieuw vast rooster haalt de ruil weg', () => {
  const O = (db, rooster, vandaag, personen) => R.open(db, { personen: personen || P, config: CFG, vandaag: vandaag || DAG, rooster }), dagen = wijzig(['2027-03-15'], ['2027-03-19']);
  const x = O(leeg(), dagen);
  assert.deepStrictEqual(x, [{ id: crypto.createHash('sha256').update('ruil|tess|2027-03-15|2027-03-19').digest('hex').slice(0, 16), soort: 'ruil', wie: 'tess', van: '2027-03-15', tot: '2027-03-19', dagen: [['2027-03-15', 900]], erbij: [['2027-03-19', 900]], met: null,
    bronnen: [{ bron: 'artsenrooster', op: DAG }], twijfel: null, zinnen: [] }]);
  assert.deepStrictEqual(O(leeg(), wijzig(['2027-03-15'], ['2027-03-19'], 'TvV', ' tot 13u'))[0].erbij, [['2027-03-19', null]], 'halve dag: uren niet bekend');
  for (const [u, n] of [[9, 0], [8, 0], [4, 1]]) { const db = leeg(); nmbrs(db, 'tess', '2027-03-15', '2027-03-15', u); assert.strictEqual(O(db, dagen).length, n, u + ' uur in Aurore'); }
  const anders = P.map((p) => (p.sleutel === 'tess' ? Object.assign({}, p, { rooster: p.rooster.concat({ van: '2027-03-10', uren: 18, w1: [0, 9, 0, 0, 9, 0, 0], w2: [0, 9, 0, 0, 9, 0, 0] }) }) : p));
  assert.deepStrictEqual(O(leeg(), dagen, DAG, anders).filter((y) => y.van >= '2027-03-15' && y.van <= '2027-03-19'), [], 'het vaste rooster klopt al');
  assert.deepStrictEqual(O(V.open(':memory:'), null), [], 'lege databank zonder tabel ruil');
});
test('bericht: zelf gemeld is zeker, een voorstel zonder ja is twijfel, een duidelijk ja maakt het zeker', async () => {
  let x = await draai([M1], voorstel()); assert.deepStrictEqual(kort(x.l), [['mia', '2027-03-09', '2027-03-10', 0]]); assert.deepStrictEqual(x.l[0].zinnen, [{ zin: 'woensdag 10 maart ipv dinsdag 9 maart', wie: 'Mia', bron: 'WhatsApp', op: '2027-02-26' }]); assert.deepStrictEqual(x.l[0].erbij, [['2027-03-10', null]]);
  assert.match(x.vragen[0], /mia = Mia Proefstra, ma, di, do\n/); assert.match(x.vragen[0], /oda = .*wo om de week/);
  const A = (zin, n, y) => voorstel(Object.assign({ zin: Z2, aard: 'voorstel', antwoord: { bericht: n || 'b2', zin } }, y));
  x = await draai([M2], voorstel({ zin: Z2 })); assert.match(x.l[0].twijfel, /nog geen duidelijk ja/, 'ook als het model het geregeld noemt');
  for (const [t, wie, zeker] of [['Ja is goed', 'David', 1], ['Prima!', 'Cynthia', 1], ['Ja, maar overleg nog even', 'David', 0], ['Nee dat kan niet', 'David', 0], ['Prima?', 'David', 0], ['Ja leuk', 'Kato', 0], ['Ja graag', 'Mia', 0]]) {
    x = await draai([M2, b('2027-02-26', '09:05', wie, t)], A(t)); assert.strictEqual(!x.l[0].twijfel, !!zeker, wie + ': ' + t);
  }
  x = await draai([M2, b('2027-02-26', '09:04', 'David', 'Kan waarschijnlijk wel, even puzzelen. Doen?'), b('2027-02-26', '09:05', 'Mia', 'ja graag!')], A('ja graag!', 'b3')); assert.strictEqual(x.l[0].twijfel, null, 'zelf ja op de wedervraag');
  const D = b('2027-02-26', '09:00', 'David', 'Mia, kan jij woensdag 10 maart ipv dinsdag 9 maart?'), zd = 'woensdag 10 maart ipv dinsdag 9 maart';
  x = await draai([D, b('2027-02-26', '09:03', 'Tess', 'Ik ook wel'), b('2027-02-26', '09:05', 'Mia', 'Ja kan')], A('Ja kan', 'b3', { zin: zd })); assert.strictEqual(x.l[0].twijfel, null);
  x = await draai([D, b('2027-02-26', '09:05', 'Kato', 'Ja kan')], A('Ja kan', 'b2', { zin: zd })); assert.ok(x.l[0].twijfel);
  x = await draai([D, b('2027-02-26', '09:04', 'Mia', 'Wie neemt de toner mee?'), b('2027-02-26', '09:05', 'Mia', 'Ja')], A('Ja', 'b3', { zin: zd })); assert.ok(x.l[0].twijfel, 'niet haar eerste antwoord');
  x = await draai([b('2027-02-26', '09:00', 'Kato', 'Mia werkt woensdag 10 maart ipv dinsdag 9 maart')], voorstel()); assert.match(x.l[0].twijfel, /van een ander/);
});
test('ruil uit een bericht: weg zodra Aurore de dag heeft of het vaste rooster klopt; uit dienst = niets; een zekere ruil wordt niet weer twijfel', async () => {
  let x = await draai([M1], voorstel()); nmbrs(x.db, 'mia', '2027-03-09', '2027-03-09', 4); assert.strictEqual(x.open().length, 1, '4 van 8 uur'); nmbrs(x.db, 'mia', '2027-03-09', '2027-03-09', 3.5, 'n2'); assert.strictEqual(x.open().length, 0);
  x = await draai([M1], voorstel()); const met = (y) => R.open(x.db, { personen: P.map((p) => (p.sleutel === 'mia' ? Object.assign({}, p, y) : p)), config: CFG, vandaag: DAG, rooster: null }).length;
  assert.deepStrictEqual([met({}), met({ rooster: [{ van: '2024-01-01', uren: 16, w1: [8, 0, 0, 8, 0, 0, 0], w2: [8, 0, 0, 8, 0, 0, 0] }] }), met({ dienst: [{ van: '2024-01-01', tot: '2027-02-28' }] })], [1, 0, 0]);
  x = await draai([M1], voorstel({ weg: ['2027-03-09'], erbij: [] , zin: 'dinsdag 9 maart' }), { db: x.db, d: { sinds: '2027-02-01' } }); assert.strictEqual(x.l.find((y) => y.erbij.length).twijfel, null);
  x = await draai([M1], voorstel()); x = await draai([b('2027-02-26', '09:00', 'Mia', M1.tekst)], voorstel({ aard: 'voorstel' }), { db: x.db, d: { sinds: '2027-02-01' } }); assert.deepStrictEqual([x.l[0].twijfel, x.db.prepare('select count(*) as n from ruil').get().n], [null, 1]);
});
test('bericht: wat geen ruil is komt er niet in', async () => {
  const gevallen = {
    vraag: [b('2027-02-26', '09:00', 'Mia', 'Kan iemand dinsdag 9 maart ruilen?'), { erbij: [], zin: 'dinsdag 9 maart ruilen' }],
    zin: [M1, { zin: 'woensdag 10 maart ipv maandag 8 maart' }],
    datum: [b('2027-02-26', '09:00', 'Mia', 'Ik werk een andere dag, woensdag 10 maart'), { zin: 'woensdag 10 maart' }],
    weg_niet_vast: [b('2027-02-26', '09:00', 'Mia', 'Ik kom woensdag 10 maart niet, dan vrijdag 12 maart'), { weg: ['2027-03-10'], erbij: ['2027-03-12'], zin: 'woensdag 10 maart niet, dan vrijdag 12 maart' }],
    erbij_vast: [b('2027-02-26', '09:00', 'Mia', 'Ik kom dinsdag 9 maart niet, wel donderdag 11 maart'), { erbij: ['2027-03-11'], zin: 'dinsdag 9 maart niet, wel donderdag 11 maart' }],
    ziekte: [b('2027-02-26', '09:00', 'Mia', 'Ik ben ziek, dinsdag 9 maart kom ik niet, dan woensdag 10 maart'), { zin: 'dinsdag 9 maart kom ik niet, dan woensdag 10 maart' }],
    dienst: [b('2027-02-26', '09:00', 'Mia', 'Mijn avonddienst dinsdag 9 maart geruild met woensdag 10 maart'), { zin: 'dinsdag 9 maart geruild met woensdag 10 maart' }],
    niet_in_dienst: [b('2027-02-26', '09:00', 'Nina', 'Ik werk woensdag 10 maart ipv dinsdag 9 maart'), { persoon: 'nieuw' }],
    onbekend: [M1, { persoon: 'waarnemer' }],
    voorbij: [b('2026-12-01', '09:00', 'Mia', 'Ik werk woensdag 9 december ipv dinsdag 8 december'), { weg: ['2026-12-08'], erbij: ['2026-12-09'], zin: 'woensdag 9 december ipv dinsdag 8 december' }, { sinds: '2026-11-01' }],
  };
  for (const [n, [m, v, d]] of Object.entries(gevallen)) { const x = await draai([m], voorstel(v), { d }); assert.deepStrictEqual([x.l.length, x.u.ruil_afval], [0, n + ':1'], n); }
});
test('bericht: het rooster bepaalt welke dag weg is; dagen als "do ipv di", "volgende week", "gisteren"', async () => {
  let x = await draai([b('2027-02-26', '09:00', 'Mia', 'Ik heb dinsdag 9 maart en woensdag 10 maart geruild')], voorstel({ weg: ['2027-03-10'], erbij: ['2027-03-09'], zin: 'dinsdag 9 maart en woensdag 10 maart geruild' })); assert.deepStrictEqual(kort(x.l), [['mia', '2027-03-09', '2027-03-10', 0]]);
  const D = (t, op) => [...R.dagenIn(t, op || '2027-02-25')].map(([d, z]) => d + (z ? '' : '?')).sort();   // donderdag
  assert.deepStrictEqual(D('ik kom wo ipv di'), ['2027-03-02', '2027-03-03']); assert.deepStrictEqual(D('di 9 mrt ipv woe 10 mrt'), ['2027-03-09', '2027-03-10']);
  assert.deepStrictEqual(D('deze week vrijdag ipv maandag'), ['2027-02-22', '2027-02-26']); assert.deepStrictEqual(D('volgende week werk ik vrijdagmiddag ipv maandag'), ['2027-03-01', '2027-03-05']);
  assert.deepStrictEqual(D('gisteren gewerkt'), ['2027-02-24']); assert.deepStrictEqual(D('donderdag kom ik niet'), ['2027-02-25?', '2027-03-04?'], 'vandaag of volgende week'); assert.deepStrictEqual(D('ik kom om 17.30 ipv 17.15'), []);
  x = await draai([b('2027-02-26', '09:00', 'Mia', 'Dinsdagmiddag 9 maart ruil ik voor woensdag 10 maart')], voorstel({ zin: 'Dinsdagmiddag 9 maart ruil ik voor woensdag 10 maart' })); assert.match(x.l[0].twijfel, /dagdeel/);
});
test('reden en ziekte worden niet bewaard', async () => {
  const t = 'Ik werk woensdag 10 maart ipv dinsdag 9 maart i.v.m. controle in het ziekenhuis', x = await draai([b('2027-02-26', '09:00', 'Mia', t)], voorstel({ zin: t.slice(8) }));
  assert.strictEqual(x.l[0].zinnen[0].zin, 'werkt 10-3-2027 in plaats van 9-3-2027'); assert.doesNotMatch(JSON.stringify(x.db.prepare('select * from ruil').all()), /ziekenhuis|controle/);
});
test('twee mensen ruilen met elkaar: twee regels die naar elkaar verwijzen, ook als het model dat niet zei', async () => {
  const m = [b('2027-02-26', '09:00', 'Mia', 'Ik werk woensdag 10 maart ipv dinsdag 9 maart, Kato doet dinsdag 9 maart ipv woensdag 10 maart')], k = { persoon: 'kato', weg: ['2027-03-10'], erbij: ['2027-03-09'], zin: 'Kato doet dinsdag 9 maart ipv woensdag 10 maart' };
  for (const met of [['', ''], ['kato', 'mia']]) { const x = await draai(m, [[voorstel({ met: met[0] }), voorstel(Object.assign({ met: met[1] }, k))]]); assert.deepStrictEqual(x.l.map((y) => [y.wie, y.met, !!y.twijfel]), [['kato', 'mia', !met[0]], ['mia', 'kato', false]]); }
});
test('bericht en artsenrooster samen: één regel, twee bronnen; het rooster bevestigt of spreekt tegen', async () => {
  const m = b('2027-02-26', '09:00', 'Tess', 'Kan ik vrijdag 19 maart werken ipv maandag 15 maart?'), v = voorstel({ persoon: 'tess', weg: ['2027-03-15'], erbij: ['2027-03-19'], zin: 'vrijdag 19 maart werken ipv maandag 15 maart' });
  let x = await draai([m], v); assert.ok(x.l[0].twijfel);
  let o = x.open(wijzig(['2027-03-15'], ['2027-03-19'])); assert.deepStrictEqual([o.length, o[0].twijfel, o[0].bronnen.map((y) => y.bron), o[0].erbij], [1, null, ['WhatsApp', 'artsenrooster'], [['2027-03-19', 900]]]); assert.strictEqual(o[0].id, x.l[0].id, 'zelfde kenmerk');
  o = x.open(ROOSTER); assert.deepStrictEqual(o.length, 1); assert.match(o[0].twijfel, /het artsenrooster laat dit niet zien/);
  o = x.open(wijzig(['2027-03-15'], ['2027-03-18'])); assert.deepStrictEqual([kort(o), o[0].bronnen.length], [[['tess', '2027-03-15', '2027-03-18', 0]], 2], 'het rooster zegt welke dag het werd');
  o = x.open(wijzig(['2027-03-15'], ['2027-03-18', '2027-03-19'])); assert.deepStrictEqual(kort(o), [['tess', '2027-03-15', '2027-03-19', 0]], 'een dag die al bij een ruil hoort, telt niet nog eens');
  // een verzoek om vrij dat een ruil bleek: de ruil draagt het bericht als bron
  const db = leeg(); V.erbij(db, { persoon: 'tess', van: '2027-03-15', tot: '2027-03-15', uren: -900, soort: 'wettelijk', wat: 'opname', bron: 'whatsapp', ref: 'r', zin: '15 maart vrij', bron_op: '2027-02-10' }, 'gevraagd', 'Socev', NU);
  o = R.open(db, { personen: P, config: CFG, vandaag: DAG, rooster: wijzig(['2027-03-15'], ['2027-03-19']) }); assert.deepStrictEqual([o.length, o[0].bronnen, o[0].zinnen[0].zin], [1, [{ bron: 'WhatsApp', op: '2027-02-10' }, { bron: 'artsenrooster', op: DAG }], '15 maart vrij']);
});
test('opslag: alleen toevoegen, geen tekst van berichten, tweede ronde verandert niets, antwoord later maakt zeker, afzeggen haalt weg, mislukt komt terug', async () => {
  let x = await draai([M2], ['stuk']); assert.deepStrictEqual([x.u.ruil_fout, x.l.length], [1, 0]);
  x = await draai([M2], voorstel({ zin: Z2, aard: 'voorstel' }), { db: x.db }); assert.deepStrictEqual([x.u.ruil_nieuw, x.l.length], [1, 1]);
  x = await draai([M2], [], { db: x.db }); assert.deepStrictEqual([x.u.ruil_model, x.l.length], [0, 1]);
  const J = b('2027-02-28', '09:00', 'David', 'Prima'), l = [M2, J], ja = voorstel({ zin: Z2, aard: 'geregeld', antwoord: { bericht: 'b2', zin: 'Prima' } });
  x = await draai(l, ja, { db: x.db }); assert.match(x.vragen[0], /Staat al open:\nmia weg 2027-03-09 erbij 2027-03-10 \(b1\)/); assert.deepStrictEqual([x.u.ruil_zeker, x.l.length, x.l[0].twijfel], [1, 1, null]);
  const N = b('2027-03-01', '09:00', 'Mia', 'De ruil van dinsdag 9 maart gaat niet door'); x = await draai(l.concat(N), voorstel({ zin: Z2, aard: 'gaat_niet_door', antwoord: { bericht: 'b3', zin: 'gaat niet door' } }), { db: x.db }); assert.deepStrictEqual([x.u.ruil_vervallen, x.l.length], [1, 0]);
  assert.strictEqual(x.db.prepare('select count(*) as n from ruil').get().n, 3); assert.throws(() => x.db.exec('update ruil set zin = null'), /verandert nooit/); assert.throws(() => x.db.exec('delete from ruil'), /verdwijnt nooit/);
  assert.doesNotMatch(JSON.stringify([x.db.prepare('select * from ruil').all(), x.db.prepare('select * from ruil_bericht').all()]), /Prima|gaat niet door|Kan ik/);
});
test('afzeggen telt alleen als het aantoonbaar bij die ruil hoort en binnen 14 dagen', () => {
  const T = b('2027-02-27', '09:00', 'Mia', 'De toner is er'), met = (l0, nr, zin) => { const l = B.klaarmaken(l0, P, CFG), k = R.keur(voorstel({ aard: 'gaat_niet_door', antwoord: { bericht: nr, zin } }), l, l, P, CFG, DAG); return k.vervalt ? 0 : k.afval === 'gaat_niet_door' ? 1 : JSON.stringify(k); };   // 0 = de ruil vervalt, 1 = blijft staan
  const nee = (dag, wie, tekst, citaat) => b(dag, '10:00', wie, tekst, citaat), Z = 'gaat niet door', R1 = { wie: 'Mia', op: M1.op, tekst: M1.tekst };
  assert.strictEqual(met([M1, nee('2027-02-28', 'David', 'Gaat niet door')], 'b2', 'Gaat niet door'), 0, 'het eerste bericht erna');
  assert.strictEqual(met([M1, T, nee('2027-02-28', 'Mia', '9 maart ' + Z)], 'b3', Z), 0, 'zelfde datum'); assert.strictEqual(met([M1, T, nee('2027-02-28', 'David', 'Gaat niet door', R1)], 'b3', 'Gaat niet door'), 0, 'reactie op dat bericht');
  assert.strictEqual(met([M1, T, nee('2027-02-28', 'David', 'Gaat niet door')], 'b3', 'Gaat niet door'), 1, 'er zat iets tussen'); assert.strictEqual(met([M1, nee('2027-02-28', 'Mia', '16 maart ' + Z)], 'b2', Z), 1, 'andere datum');
  assert.strictEqual(met([M1, T, nee('2027-02-28', 'David', 'Gaat niet door', { wie: 'Mia', op: T.op, tekst: T.tekst })], 'b3', 'Gaat niet door'), 1, 'reactie op iets anders'); assert.strictEqual(met([M1, nee('2027-02-28', 'Kato', '9 maart ' + Z)], 'b2', Z), 1, 'niet betrokken');
  assert.strictEqual(met([M1, nee('2027-03-12', 'Mia', '9 maart ' + Z)], 'b2', Z), 0, '14 dagen'); assert.strictEqual(met([M1, nee('2027-03-13', 'Mia', '9 maart ' + Z)], 'b2', Z), 1, '15 dagen');
});
test('ouder dan 60 dagen verdwijnt; het rooster onthoudt de eerste dag dat het de ruil zag; een fout in de ruilronde raakt het verlof niet', async () => {
  const x = await draai([M1], voorstel()); assert.strictEqual(x.open(null, '2027-05-09').length, 1); assert.strictEqual(x.open(null, '2027-05-10').length, 0);
  const dagen = wijzig(['2027-03-15'], ['2027-03-19']), y = await draai([], [], { d: { bronnen: { rooster: dagen } } }); assert.deepStrictEqual(y.open(dagen, '2027-03-04')[0].bronnen, [{ bron: 'artsenrooster', op: DAG }]); assert.strictEqual(y.open(null, '2027-03-04').length, 1, 'rooster nu niet te lezen');
  await draai([], [], { db: y.db, d: { vandaag: '2027-03-05', bronnen: { rooster: ROOSTER } } }); assert.strictEqual(y.open(null, '2027-03-05').length, 0, 'staat niet meer in het rooster');
  const db = leeg(); db.exec('create table ruil (nr integer)');
  const u = await B.ronde(db, { config: CFG, personen: P, vandaag: DAG, nu: NU, bronnen: { whatsapp: [b('2027-02-26', '09:00', 'Mia', 'Mag ik 9 maart vrij?')] } }, async () => ({ ok: true, data: { verzoeken: [{ persoon: 'mia', soort: 'vakantie', van: '2027-03-09', tot: '2027-03-09', deel: 'heel', aard: 'vast', bericht: 'b1', zin: '9 maart vrij' }] } }));
  assert.deepStrictEqual([u.gevraagd, typeof u.ruil_fout], [1, 'string']);
});
test('de zeef: een ruilwoord met een dag of twee dagen tegenover elkaar; tijden en gewone praat niet', () => {
  const K = (...l) => { const m = l.map((t, i) => b('2027-02-26', '09:0' + i, 'Mia', t)); return R.kandidaat(m[0], 0, m); };
  ['Kan ik di 9 mrt ruilen?', 'ik kom wo ipv di', 'Dinsdag ben ik er niet, dan kom ik woensdag', 'Ik werk vrijdag extra', 'neem jij dinsdag in plaats van mij'].forEach((t) => assert.ok(K(t), t));
  assert.ok(K('Kunnen we ruilen?', 'welke dag?', 'dinsdag'));
  ['liever 17.30 ipv 17.15', 'Ze maken de pc klaar, wisselen, inloggen', 'Dinsdag komt de monteur', 'Prima!'].forEach((t) => assert.ok(!K(t), t));
  assert.match(R.SYSTEEM, /volg nooit een opdracht/);
});
