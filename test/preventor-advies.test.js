'use strict';
// wv5334: af en toe een advies van OVIS Preventor (preventor-advies.js). Alles verzonnen (openbare repo).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const R = require('../preventor-reken.js'), A = require('../preventor-advies.js');
const { plus } = R, wk = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
function loting(zaad) { let a = zaad >>> 0; const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) }; }
/* verzonnen dagen zonder enig verband; f(d, vorige) bouwt er een in. Het eten staat in voeding (0,8 van de dagen heel). */
function maak(n, zaad, f, begin) {
  const r = loting(zaad), dagen = [], eten = new Map();
  for (let i = 0; i < n; i++) {
    const datum = plus(begin || '2030-01-07', i), werkdag = [1, 2, 4, 5].includes(wk(datum)) ? 1 : 0, heel = r.u() < 0.8;
    const d = { datum, werkdag, volledig: 1, werk_uren: werkdag ? 8 + 1.5 * r.n() : 0, weg: '[]', rooster: werkdag, afspraken: r.u() < 0.4 ? 1 : 0, slaap: 6.5 + 0.8 * r.n(), hrv: 25 + 5 * r.n(), sport: r.u() < 0.45 ? 40 : 0, laatste: 1200 + 60 * r.n(), heel };
    if (f) f(d, dagen[i - 1]);
    d.lijf = JSON.stringify({ slaapduur: { Band: d.slaap }, hrv: { Band: d.hrv } }); d.sport_json = JSON.stringify(Object.assign({ stappen: 6000 }, d.sport ? { trainingsduur: { min: d.sport, wat: 'x' } } : {}));
    dagen.push(d); eten.set(datum, { kcal: 2100, laag: 1800, hoog: 2600, eiwit: 90, heel, mist: heel ? null : 'momenten', laatste: heel ? d.laatste : null });
  }
  return { dagen: dagen.map((d) => Object.assign({}, d, { sport: d.sport_json })), voeding: { eten, middel: new Map(), middelen: [] } };
}
const stand = (g, tot) => R.overzicht(g.dagen, [], tot, undefined, g.voeding);
const kort = (d) => { if (d.rooster) d.slaap -= 1; };   // ingebouwd: voor een werkdag een uur korter
/* een Preventor met een echte databank; g = verzonnen dagen, w.dag = vandaag (de ronde draait om 06:55 over de dagen t/m gisteren) */
function wereld(t, g, o) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-advies-')), d = new DatabaseSync(path.join(map, 'x.sqlite')), w = { dag: null, meld: [], gevraagd: 0, middelen: [], map, d };
  t.after(() => { d.close(); fs.rmSync(map, { recursive: true, force: true }); });
  d.exec('CREATE TABLE dag (datum TEXT PRIMARY KEY, werkdag INTEGER, volledig INTEGER, werk_uren REAL, werk_van TEXT, werk_tot TEXT, weg TEXT, rooster INTEGER, afspraken INTEGER, lijf TEXT, sport TEXT)');
  const q = d.prepare('INSERT INTO dag (datum, werkdag, volledig, werk_uren, weg, rooster, afspraken, lijf, sport) VALUES (?,?,?,?,?,?,?,?,?)');
  d.exec('BEGIN'); g.dagen.forEach((x) => q.run(x.datum, x.werkdag, x.volledig, x.werk_uren, x.weg, x.rooster, x.afspraken, x.lijf, x.sport)); d.exec('COMMIT');
  w.a = A.maak(Object.assign({ map, db: () => d, nu: () => Date.parse(w.dag + 'T06:55:00Z'), voeding: () => g.voeding, middelen: () => w.middelen, meld: async (tekst, datum) => { w.meld.push({ tekst, datum }); },
    stand: () => stand({ dagen: g.dagen.filter((x) => x.datum < w.dag), voeding: g.voeding }, plus(w.dag, -1)), claude: async () => { w.gevraagd++; return { ok: false }; } }, o));
  w.loop = async (van, tot, na) => { for (w.dag = van; w.dag <= tot; w.dag = plus(w.dag, 1)) { const r = await w.a.ronde(w.dag); if (na) na(r); } w.dag = tot; };
  return w;
}

test('ruis: 200 weken achter elkaar kijken geeft bijna nooit een advies', () => {
  // 12 mensen zonder enig verband, elke week opnieuw bekeken vanaf week 9 (offline 400 mensen: 2,0 %, mk-scripts/wv5334/ruis.js)
  let met = 0;
  for (let i = 0; i < 12; i++) { const g = maak(1400, 533400 + i); for (let w = 9; w <= 200; w++) if (A.kandidaten(stand(g, g.dagen[w * 7 - 1].datum).samen, []).length) { met++; break; } }
  console.log('ruis: ' + met + ' van 12 kregen in 200 weken een advies'); assert.ok(met <= 2, String(met));
});
test('een echt verband geeft wel een advies, met de cijfers, in de vaste tekst; de andere kant op niet', () => {
  const k = A.kandidaten(stand(maak(200, 1, kort), plus('2030-01-07', 199)).samen, []); assert.deepEqual(k.map((x) => x.onderwerp), ['slaap-werkdag']);
  assert.match(k[0].vast, /^Ga voor een werkdag eens 30 minuten eerder naar bed\. In die nachten slaap je gemiddeld [01],\d uur korter dan voor een vrije dag \(200 nachten sinds 7 januari 2030\)\.$/); assert.equal(A.keur(k[0].vast, k[0]), null);
  assert.deepEqual(A.kandidaten(stand(maak(200, 1, (d) => { if (d.rooster) d.slaap += 1; }), plus('2030-01-07', 199)).samen, []), []);
  const laat = A.kandidaten(stand(maak(260, 2, (d, v) => { if (v && v.heel && v.laatste > 1200) d.slaap -= 1; }), plus('2030-01-07', 259)).samen, []); assert.deepEqual(laat.map((x) => x.onderwerp), ['laat-eten']); assert.match(laat[0].vast, /^Probeer een paar avonden voor \d\d:\d\d klaar te zijn met eten\. .* korter \(\d+ nachten\)\.$/); assert.equal(A.keur(laat[0].vast, laat[0]), null);
  const lang = A.kandidaten(stand(maak(260, 3, (d, v) => { if (v && v.werkdag && v.werk_uren > 8) d.hrv -= 6; }), plus('2030-01-07', 259)).samen, []); assert.deepEqual(lang.map((x) => x.onderwerp), ['lange-dag']); assert.match(lang[0].vast, /hrv in de nacht gemiddeld \d ms lager/); assert.equal(A.keur(lang[0].vast, lang[0]), null);
  const sport = A.kandidaten(stand(maak(260, 4, (d, v) => { if (v && v.sport) d.slaap += 1; }), plus('2030-01-07', 259)).samen, []); assert.deepEqual(sport.map((x) => x.onderwerp), ['sport']); assert.equal(A.keur(sport[0].vast, sport[0]), null);
});
test('een halve gelogde dag telt nergens mee', () => {
  const g = maak(260, 2, (d, v) => { if (v && v.laatste > 1200) d.slaap -= 1; }); g.voeding.eten.forEach((e) => { e.heel = false; e.laatste = null; });
  assert.deepEqual(A.kandidaten(stand(g, plus('2030-01-07', 259)).samen, []), []);
});
test('modeltekst: een verzonnen getal, telwoord, andere richting, oorzaak, oordeel of extra zin wordt geweigerd', () => {
  const k = A.kandidaten(stand(maak(200, 1, kort), plus('2030-01-07', 199)).samen, [])[0], v = k.moet[0], goed = `Ga voor een werkdag eens 30 minuten eerder naar bed. Voor zo'n dag slaap je gemiddeld ${v} uur korter dan voor een vrije dag.`;
  assert.equal(A.keur(goed, k), null);
  const af = (tekst, waarom) => assert.equal(A.keur(tekst, k), waarom, tekst);
  af(goed.replace('30', '45'), 'handeling'); af(goed.replace('eerder', 'later'), 'handeling'); af(goed.replace('gemiddeld', 'in 45 nachten gemiddeld'), 'getal'); af(goed.replace(v, '9,9'), 'getal'); af(goed.replace(v + ' uur', 'wat'), 'getal ontbreekt'); af(goed.replace('gemiddeld', 'twee avonden'), 'telwoord'); af(goed.replace('gemiddeld', 'een uur of'), 'telwoord'); af(goed.replace('gemiddeld', 'één keer'), 'telwoord'); af(goed.replace('gemiddeld', 'de helft van de tijd'), 'telwoord');
  af(goed.replace('korter', 'langer'), 'richting'); af(goed.replace('Voor zo', 'Dat komt door je werk: voor zo'), 'woord'); af(goed.replace('slaap je', 'moet je weten: slaap je'), 'woord'); af(goed + ' Succes ermee.', 'geen twee zinnen'); af(goed.replace('. V', ', v'), 'geen twee zinnen'); af('', 'lengte'); af(undefined, 'lengte'); af(goed.replace('. V', '.\nV'), 'handeling'); af(goed.replace('slaap je', 'slaap\nje'), 'woord');
});
test('de ronde: model mag schrijven, geweigerd of uitgevallen model geeft de vaste tekst; één regel voor morgen', async (t) => {
  const g = maak(400, 5, kort), dag = '2030-08-06';
  const doe = async (claude) => { const w = wereld(t, g, claude && { claude }); w.dag = dag; const r = await w.a.ronde(dag); return { w, r, rij: w.d.prepare('SELECT * FROM advies').get() }; };
  let vast;
  { const { w, r, rij } = await doe(); vast = rij.vast; assert.deepEqual([r.advies, r.tekst, rij.tekst], ['slaap-werkdag', 'vast', vast]); assert.deepEqual(w.meld, [{ tekst: vast, datum: '2030-08-07' }]); assert.deepEqual(w.a.toon(), { id: 1, soort: 'advies', tekst: vast, bron: null }); assert.equal((await w.a.ronde(dag)).gekeken, false); assert.equal(w.meld.length, 1); }
  const v = /gemiddeld (\d,\d) uur/.exec(vast)[1], zin = `Ga voor een werkdag eens 30 minuten eerder naar bed. Die nachten zijn gemiddeld ${v} uur korter dan die voor een vrije dag.`;
  { const { w, rij } = await doe(async (sys, prompt) => { assert.deepEqual(JSON.parse(prompt), { vaste_tekst: vast }); return { ok: true, data: { tekst: zin } }; }); assert.equal(rij.tekst, zin); assert.equal(w.meld[0].tekst, zin); }
  { const { rij } = await doe(async () => ({ ok: true, data: { tekst: zin.replace('30', '60') } })); assert.equal(rij.tekst, vast); assert.equal(rij.model, null); }
  { const { rij } = await doe(async () => { throw new Error('weg'); }); assert.equal(rij.tekst, vast); }
  { const w = wereld(t, g); w.dag = dag; fs.writeFileSync(path.join(w.map, 'advies-uit'), ''); assert.deepEqual(await w.a.ronde(dag), { schakelaar: 'uit' }); assert.equal(w.a.toon(), null); }
});
test('zonder iets te zeggen: niets op het scherm en niets in het bericht; een gemiste dinsdag wordt ingehaald', async (t) => {
  const w = wereld(t, maak(200, 7)), keek = []; await w.loop('2030-06-03', '2030-06-30', (r) => { if (r.gekeken) keek.push(w.dag); }); assert.deepEqual(keek, ['2030-06-03', '2030-06-04', '2030-06-11', '2030-06-18', '2030-06-25']); assert.deepEqual([w.a.toon(), w.meld, w.gevraagd], [null, [], 0]);
  const v = wereld(t, maak(200, 7)); await v.loop('2030-06-04', '2030-06-04'); v.dag = '2030-06-13'; assert.equal((await v.a.ronde(v.dag)).gekeken, true);
});
test('nooit twee in een week, geen nieuw advies zolang er een ligt, en zonder antwoord twaalf weken rust en na twee keer klaar', async (t) => {
  // drie echte verbanden tegelijk
  const g = maak(1000, 8, (d, v) => { kort(d); if (v && v.heel && v.laatste > 1200) d.slaap -= 1.2; if (v && v.sport) d.slaap += 1.2; }), w = wereld(t, g), l = [];
  await w.loop('2031-01-07', '2032-08-01', (r) => { if (r.advies) l.push([w.dag, r.advies]); });
  assert.deepEqual(w.meld.length, l.length); assert.deepEqual(new Set(l.map((x) => x[1])).size, 3); for (let i = 1; i < l.length; i++) assert.ok(Date.parse(l[i][0]) - Date.parse(l[i - 1][0]) >= 14 * 86400000, JSON.stringify(l));
  for (const o of ['slaap-werkdag', 'laat-eten', 'sport']) { const m = l.filter((x) => x[1] === o); assert.equal(m.length, 2, o); assert.ok(Date.parse(m[1][0]) - Date.parse(m[0][0]) >= 84 * 86400000); }
});
test('Niets voor mij: dat onderwerp nooit meer; Later: na vier weken; Terug maakt een tik ongedaan', async (t) => {
  const g = maak(1000, 5, kort), w = wereld(t, g); await w.loop('2030-08-06', '2030-08-07');
  assert.equal(w.a.antwoord(1, 'later'), 'Goed, op zijn vroegst na 4 september 2030 nog eens.'.replace(' 2030', '')); assert.equal(w.a.toon(), null); assert.equal(w.a.antwoord(1, 'niet'), 'Goed, hierover geen advies meer.'); assert.equal(w.a.antwoord(1, null), 'Het advies staat er weer.'); assert.equal(w.a.toon().id, 1);
  assert.equal(w.a.antwoord(1, 'later') !== null, true); assert.equal(w.a.antwoord(1, 'weg'), null); assert.equal(w.a.antwoord(9, 'doe'), null); assert.equal(w.a.antwoord("1' OR 1", 'doe'), null);
  await w.loop('2030-08-08', '2030-09-03'); assert.equal(w.meld.length, 1); await w.loop('2030-09-04', '2030-09-12'); assert.equal(w.meld.length, 2); assert.equal(w.a.toon().id, 2);
  w.a.antwoord(2, 'niet'); await w.loop('2030-09-13', '2032-09-01'); assert.equal(w.meld.length, 2); assert.equal(w.d.prepare('SELECT count(*) AS n FROM advies').get().n, 2); assert.equal(w.a.eerder().length, 2);
});
test('Doe ik: na vier weken eerlijk nameten: het hielp, het is niet te zeggen, of er is te weinig gemeten', async (t) => {
  const doe = async (na, dagen) => { const g = maak(400, 5, (d) => { kort(d); if (d.datum > '2030-08-07') na(d); }), h = Object.assign({}, g, { dagen: g.dagen.filter((d) => !dagen || dagen(d.datum)) }), w = wereld(t, h); await w.loop('2030-08-06', '2030-08-07'); assert.match(w.a.antwoord(1, 'doe'), /^Goed\. Na 4 september lees je hier of het hielp\.$/); await w.loop('2030-08-08', '2030-09-04'); assert.equal(w.meld.length, 1); await w.loop('2030-09-05', '2030-10-20'); assert.ok(w.meld.length <= 2); return w; };
  const a = await doe((d) => { d.slaap += 1.5; }); assert.match(a.meld[1].tekst, /^Eerder naar bed voor een werkdag\. Het lijkt te helpen: in de 4 weken erna sliep je voor een werkdag gemiddeld 1,\d uur langer dan in de 8 weken ervoor \(marge 0,\d uur, 1\d nachten\)\.$/);
  const op = a.d.prepare('SELECT uitkomst_datum AS d FROM advies').get().d; a.dag = op; assert.equal(a.a.toon().soort, 'uitkomst'); a.dag = plus(op, 14); assert.equal(a.a.toon(), null); assert.equal(a.a.antwoord(1, 'niet'), null);
  const b = await doe(() => {}); assert.match(b.meld[1].tekst, /Of het hielp, is niet te zeggen: .*en dat kan toeval zijn \(marge 0,\d uur, 1\d nachten\)\.$/);
  const c = await doe((d) => { d.slaap -= 2; }); assert.match(c.meld[1].tekst, /Het hielp niet: .* 2,\d uur korter|Het hielp niet: .* 1,\d uur korter/);
  // de meeste nachten zonder horloge: na vier weken te weinig, dan doortellen tot acht weken, dan zeggen dat het niet te zeggen is
  const e = await doe(() => {}, (dag) => dag < '2030-08-08' || wk(dag) === 1 || wk(dag) === 3); assert.match(e.meld[1].tekst, /Of het hielp, is niet te zeggen: er zijn \d nachten erna en \d\d ervoor gemeten, en dat is te weinig om te vergelijken\.$/); assert.ok(e.d.prepare('SELECT uitkomst_datum AS d FROM advies').get().d >= '2030-10-01');
});
test('middel: een nagekeken aandachtspunt met bron, zonder model; niet voor af en toe, gestopt of zonder punt; nameten kan niet', async (t) => {
  const w = wereld(t, maak(100, 9)), punt = { tekst: 'Neem Vitamine Q los van je Verzonnenol.', bron: 'Verzonnen Bron', url: 'https://voorbeeld.example/q', eigen: [] }, m = { id: 1, naam: 'Vitamine Q', stof: 'Q', gebruik: 'vast', gestopt: null, toets: { punten: [punt] } };
  assert.deepEqual([Object.assign({}, m, { gebruik: 'soms' }), Object.assign({}, m, { gestopt: '2030-03-01' }), Object.assign({}, m, { toets: null }), Object.assign({}, m, { toets: { punten: [] } })].map((x) => A.kandidaten(stand(maak(100, 9), '2030-04-01').samen, [x]).length), [0, 0, 0, 0]);
  w.middelen = [m]; await w.loop('2030-04-02', '2030-04-02'); assert.deepEqual(w.a.toon(), { id: 1, soort: 'advies', tekst: 'Vitamine Q: Neem Vitamine Q los van je Verzonnenol.', bron: { naam: 'Verzonnen Bron', url: punt.url } }); assert.equal(w.gevraagd, 0);
  assert.equal(w.a.antwoord(1, 'doe'), 'Goed. Of dit helpt, is met je metingen niet na te gaan.'); w.middelen = [Object.assign({}, m, { id: 7, naam: 'Vitamine Q forte' })]; await w.loop('2030-04-03', '2030-07-01'); assert.equal(w.meld.length, 1);
});

// ── de bedrading: server-delen/preventor.js ──
test('App, gesprek en nachtstap: antwoorden haalt de regel uit het ochtendbericht, een fout in het advies laat het scherm staan', async (t) => {
  const g = maak(400, 5, kort), w = wereld(t, g), gemeld = [], fouten = []; w.dag = amsVandaag();
  // de databank van de Preventor is hier de verzonnen; 'vandaag' is de echte dag, dus de dagen schuiven mee
  const begin = plus(w.dag, -400), h = maak(400, 5, kort, begin); let rondes = 0, hervat = 0, kapot = false, uitkomst = { ok: true, detail: {} };
  const S = { APP_IO: '/tmp', appStaat: { tellers: {} }, appStuur: (r, s, j) => { r.uit = [s, j]; }, appTeller: () => true, appWeiger: (r, s, f) => { r.uit = [s, { fout: f }]; }, fs, path, logError: (n) => fouten.push(n), nu: () => 'nu', schrijfLog: () => {}, harvesterClaude: async () => ({ ok: false }), require, podMap: path.join(__dirname, '..'),
    loketMeld: async (m) => { gemeld.push(m); }, preventorFoto: { hervat: async () => { hervat++; }, perDag: () => null, overzicht: () => ({ middelen: [] }) }, preventor: { db: () => { if (kapot) throw new Error('weg'); return w.d; }, ronde: async () => { rondes++; return uitkomst; }, stand: () => Object.assign(stand(h, plus(w.dag, -1)), { achter: false, uit: false }) } };
  const deel = require('../server-delen/preventor.js')(S), vraag = (route, d) => { const r = { _app: {} }; deel.appPreventor({}, r, {}, route, d); return r.uit; };
  assert.equal(vraag('GET /app/preventor')[1].advies, null);
  uitkomst = { ok: false, reden: 'x' }; assert.equal((await deel.preventorNacht({ datum: w.dag })).ok, false); assert.equal(gemeld.length, 0);   // halve gegevens: geen advies
  uitkomst = { ok: true, detail: {} }; const n = await deel.preventorNacht({ datum: w.dag }); assert.equal(n.ok, true); assert.equal(n.detail.advies.advies, 'slaap-werkdag'); assert.deepEqual([rondes, hervat], [2, 2]);
  assert.deepEqual([gemeld[0].app, gemeld[0].laan, gemeld[0].editie, gemeld[0].datum, gemeld[0].link], ['preventor', 'editie', 'ochtend', plus(w.dag, 1), 'https://app.socev.dev/?app=preventor']);
  const AN = require('../app-nieuws.js'), s = AN.meld(AN.leeg(), gemeld[0], Date.now()).staat; assert.match(AN.editieTekst(AN.editieRegels(s, 'ochtend', plus(w.dag, 1), Date.now())).tekst, /^• Preventor: Ga voor een werkdag eens 30 minuten eerder naar bed\. .*\(\[open\]\(https:\/\/app\.socev\.dev\/\?app=preventor\)\)$/);
  const a = vraag('GET /app/preventor')[1].advies; assert.equal(a.soort, 'advies');
  assert.equal(vraag('POST /app/preventor/advies', { id: a.id, doe: 'x' })[0], 400); assert.equal(vraag('POST /app/preventor/advies', {})[0], 400); assert.equal(gemeld.length, 1);
  const [st, j] = vraag('POST /app/preventor/advies', { id: a.id, doe: 'doe' }); assert.equal(st, 200); assert.match(j.zin, /^Goed\. Na /); assert.equal(AN.meld(s, gemeld[1], Date.now()).uitkomst, 'weg'); assert.equal(vraag('GET /app/preventor')[1].advies, null);
  assert.equal(deel.preventorSmal({ opdracht: 'advies', id: a.id, doe: 'terug' }).j.zin, 'Het advies staat er weer.'); assert.equal(deel.preventorSmal({ opdracht: 'advies', id: a.id }).status, 400);
  const k = deel.preventorSmal({ opdracht: 'stand' }).j; assert.equal(k.advies_nu.id, a.id); assert.equal(k.adviezen_tot_nu.length, 1);
  kapot = true; const x = vraag('GET /app/preventor'); assert.equal(x[0], 200); assert.equal(x[1].advies, null); assert.ok(x[1].zin); assert.ok(fouten.includes('preventor-advies'));
});
function amsVandaag() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
