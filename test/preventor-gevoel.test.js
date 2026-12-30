'use strict';
// wv5421: hoe was je dag, op de rit naar huis (preventor-gevoel.js en de tabel gevoel in preventor.js). Alles verzonnen (openbare repo): plekken in zee, geen echte dagen.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const G = require('../preventor-gevoel.js'), P = require('../preventor.js'), R = require('../preventor-reken.js');
const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'gevoel-')); test.after(() => fs.rmSync(basis, { recursive: true, force: true }));
// huis 20 km ten noorden van de praktijken A en B (1 km uit elkaar)
const km = (n) => 54 + n / 110.54, plekken = [{ klasse: 'werk', lat: km(0), lon: 4 }, { klasse: 'werk', lat: km(1), lon: 4 }, { klasse: 'thuis', lat: km(20), lon: 4 }];
const T0 = Date.parse('2030-01-09T17:00:00Z'), pt = (n, o) => Object.assign({ t: T0, lat: km(n), lon: 4, spd: 30, acc: 10 }, o);   // 18:00 plaatselijk
let nr = 0;
function opzet() {
  const s = { nu: T0, vraagt: 0, werk: [T0 - 9 * 3600000, T0 - 10 * 60000] }, map = path.join(basis, String(++nr));
  s.map = map; s.p = P.maak({ dbPad: path.join(map, 'p.sqlite'), nu: () => s.nu }); s.vraag = (p) => s.p.gevoelVraag(p, plekken, async () => { s.vraagt++; return s.werk; }); return s;
}
test('naar huis: pas vijf kilometer van beide praktijken, de goede kant op, rijdend en met een vers punt', () => {
  const ja = (p, nu) => G.naarHuis(p, plekken, nu || T0);
  assert.deepEqual([0.5, 3, 5.9, 6.2, 12, 19].map((n) => ja(pt(n))), [false, false, false, true, true, true]);
  assert.equal(ja(pt(-8)), false, 'de andere kant op'); assert.equal(ja(pt(2, { lon: 4.12 })), false, 'opzij, visite'); assert.equal(ja(pt(12, { spd: 2 })), false, 'staat stil'); assert.equal(ja(pt(12, { spd: null })), false);
  assert.equal(ja(pt(12), T0 + 5 * 60000), false, 'oud punt'); assert.equal(ja(pt(12, { acc: 900 })), false); assert.equal(ja(null), false); assert.equal(G.naarHuis(pt(12), [], T0), false);
});
test('één keer per dag: de vraag blijft staan tot hij klaar of weggetikt is, en vraagt de databank maar één keer', async () => {
  const s = opzet(); assert.equal(await s.vraag(pt(2)), null); assert.equal(s.vraagt, 0);
  const v = await s.vraag(pt(8)); assert.equal(v.datum, '2030-01-09'); assert.equal(v.eerste, true); assert.deepEqual(v.vragen.map((x) => [x.id, x.keuzes.length]), [['lengte', 4], ['drukte', 4], ['spanning', 4], ['moe', 4]]); assert.deepEqual(v.al, {});
  assert.equal(s.p.gevoelZet('2030-01-09', { lengte: 4, moe: 2 }), true); s.nu += 60000;
  const w = await s.vraag(null); assert.equal(w.eerste, false); assert.deepEqual(w.al, { lengte: 4, moe: 2 }); assert.equal(s.vraagt, 1);
  s.p.gevoelZet('2030-01-09', { lengte: 4, moe: 3, drukte: 1, spanning: 1 }); assert.equal(await s.vraag(pt(12)), null); assert.deepEqual(G.waarden(s.p.gevoelRij('2030-01-09')), { lengte: 4, drukte: 1, spanning: 1, moe: 3 });
});
test('niet nu: die dag niet meer, de volgende dag weer; na anderhalf uur vanzelf weg', async () => {
  const s = opzet(); await s.vraag(pt(8)); assert.equal(s.p.gevoelWeg('2030-01-09'), true); assert.equal(await s.vraag(pt(9)), null);
  s.nu += 86400000; s.werk = s.werk.map((x) => x + 86400000); assert.equal((await s.vraag(pt(8, { t: s.nu }))).datum, '2030-01-10'); s.nu += 91 * 60000; assert.equal(await s.vraag(pt(9, { t: s.nu })), null);
});
test('geen vraag: kort op de praktijk, al uren weg, in de ochtend, of uitgezet', async () => {
  let s = opzet(); s.werk = [T0 - 2 * 3600000, T0 - 600000]; assert.equal(await s.vraag(pt(8)), null);
  s = opzet(); s.werk = [T0 - 9 * 3600000, T0 - 3 * 3600000]; assert.equal(await s.vraag(pt(8)), null);
  s = opzet(); s.werk = [0, 0]; assert.equal(await s.vraag(pt(8)), null); assert.equal(s.p.gevoelRij('2030-01-09'), null, 'er is niets vastgelegd');
  s = opzet(); s.nu = T0 - 8 * 3600000; s.werk = [s.nu - 4 * 3600000, s.nu]; assert.equal(await s.vraag(pt(8, { t: s.nu })), null); assert.equal(s.vraagt, 0);
  s = opzet(); s.p.db(); fs.writeFileSync(path.join(s.map, 'dagscore-uit'), ''); assert.equal(await s.vraag(pt(8)), null);
});
test('bewaren: alleen bekende vragen en waarden 1 tot en met 4, geen dag in de toekomst; leegmaken kan', () => {
  const s = opzet(), z = (d, w) => s.p.gevoelZet(d, w), D = '2030-01-09';
  [[D, { moe: 0 }], [D, { moe: 5 }], [D, { moe: 1.5 }], [D, { moe: '2' }], [D, { moe: NaN }], [D, { gevraagd_op: 1 }], [D, {}], [D, null], ['2030-01-10', { moe: 1 }], ['2030-02-31', { moe: 1 }], ['x', { moe: 1 }]].forEach((x) => assert.equal(z(...x), false, JSON.stringify(x)));
  assert.equal(s.p.gevoelRij(D), null); assert.equal(z(D, { moe: 4, spanning: 3 }), true); assert.equal(s.p.dag(D).gevoel.tekst, 'spanning: beetje stress, moeheid: erg moe'); z(D, { moe: null }); assert.deepEqual(s.p.dag(D).gevoel.al, { spanning: 3 });
  assert.equal(s.p.dag('2030-01-08'), null);
  s.nu += 60000; z(D, { moe: 1 }); assert.equal(s.p.gevoelZet(D, { moe: 4, lengte: 2 }, s.nu - 1000), true); assert.deepEqual(s.p.dag(D).gevoel.al, { moe: 1, spanning: 3 }, 'te late tik uit Onderweg draait de app niet terug'); s.p.gevoelZet(D, { moe: 4 }, s.nu + 1000); assert.equal(s.p.dag(D).gevoel.al.moe, 4);
});
test('op het scherm: regel, vier strookrijen en vragen pas als er iets is ingevuld; werkduur naast wat hij te lang vond', () => {
  const plus = R.plus, dagen = Array.from({ length: 90 }, (_, i) => { const datum = plus('2030-01-07', i), werk = i % 7 < 4 ? 1 : 0, uren = werk ? (i % 2 ? 12 : 9) : 0; return { datum, volledig: 1, werkdag: werk, werk_uren: uren, weg: '[]', lijf: JSON.stringify({ slaapduur: { Band: 6.5 + (i % 5) / 10 } }), sport: '{}' }; });
  const gevoel = new Map(dagen.filter((d) => d.werkdag).map((d) => [d.datum, d.werk_uren > 10 ? { lengte: 4, drukte: 3, spanning: 3, moe: 3 } : { lengte: 2, drukte: 2, spanning: 1, moe: 2 }])), tot = dagen[89].datum;
  const kaal = R.overzicht(dagen, [], tot, undefined, null, new Map()), u = R.overzicht(dagen, [], tot, undefined, null, gevoel);
  assert.equal(kaal.strook.rijen.length + 4, u.strook.rijen.length); assert.equal(kaal.samen.vragen.length, 7); assert.equal(u.samen.vragen.length, 11); assert.deepEqual(u.samen.vragen.slice(0, 7), kaal.samen.vragen); assert.ok(!kaal.regels.some((r) => r.id === 'gevoel'));
  const r = u.regels.find((x) => x.id === 'gevoel'); assert.match(JSON.stringify(r.details), /Dagen die je lang of te lang vond","gemiddeld 12,0 uur van huis/); assert.match(JSON.stringify(r.details), /precies goed vond","gemiddeld 9,0 uur/);
  assert.match(u.samen.vragen.find((x) => x.id === 'werk-moe').tekst, /^Nog te vroeg: 5\d van de 60 ingevulde dagen/);
});
test('de telefoonroute: vraag, tikken, foute invoer, en alleen voor Onderweg', async () => {
  const s = opzet(), uit = [], S = { podMap: path.join(__dirname, '..'), require, appStaat: { tellers: {}, locatieRoute: { punten: [pt(1, { t: T0 - 60000 }), pt(8)], plekken } }, appTeller: () => true, telSoort: (t) => t.soort, preventor: s.p, preventorFoto: null, fs, path, nu: () => '', schrijfLog() {}, logError: (n, e) => { throw e; },
    telStuur: (res, st, j) => { uit.push([st, j]); }, telWeiger: (res, st) => { uit.push([st]); }, eindjesSql: async (q) => { assert.match(q, /klasse = 'werk' and gemeten >= '2030-01-08T23:00:00\.000Z'/); return [{ a: String(s.werk[0]), b: String(s.werk[1]) }]; } };
  const D = require('../server-delen/preventor.js')(S), vraag = async (q, soort) => { const res = { _tel: {} }; await D.telDagscore({}, res, { soort: soort || 'onderweg' }, new URLSearchParams('lijst=dagscore' + q)); return uit.pop().concat(res._tel.reden); };
  assert.equal((await vraag('', 'tasker'))[0], 404); let r = await vraag(''); assert.equal(r[1].vraag.datum, '2030-01-09'); assert.equal(r[2], 'dagscore gevraagd');
  r = await vraag('&datum=2030-01-09&moe=3&drukte=1'); assert.deepEqual(r, [200, { ok: true }, 'dagscore 2 van 4']);
  for (const q of ['&datum=2030-01-09', '&datum=2030-01-09&moe=0', '&datum=2030-01-09&moe=', '&datum=2030-01-09&moe=x', '&datum=2031-01-09&moe=1', '&datum=x&weg=ja']) assert.equal((await vraag(q))[0], 400, q);
  assert.deepEqual((await vraag(''))[1].vraag.al, { drukte: 1, moe: 3 }); assert.equal((await vraag('&datum=2030-01-09&weg=ja'))[2], 'dagscore 0 van 4 · weg'); assert.equal((await vraag(''))[1].vraag, null);
});
