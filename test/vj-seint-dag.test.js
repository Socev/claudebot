'use strict';
// wv4793 (wv4790 "Voor jou op tijd en plek", ontwerp § 4 en § 5): het dagschema van de Voor jou-seintjes (praktijkdag 11:30/16:30,
// 07:00 met en zonder termijn, rooster onbekend, zondag, vangrail) en de route- en belpunten uit het actielijstje in de rit-ronde.
// Verzonnen punten en een vaste klok; geen netwerk. De seintjesstap en de indeling zijn de echte delen (voor-jou-tabel.js, nu-pagina.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require('../vj-moment.js');
const G = require('../vj-groep.js');

const Z = (s) => Date.parse(s);
function ymdNL(t) { return new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }); }

// ── pure kant ──
test('dagschema: praktijkdag 11:30/16:30, vroeg = ochtend + 11:30, anders de gewone momenten', function () {
  assert.deepStrictEqual(M.seintMomentenVan(1, { praktijkdag: true, vroeg: false }), [[11, 30], [16, 30]]);
  assert.deepStrictEqual(M.seintMomentenVan(1, { praktijkdag: true, vroeg: true }), [[7, 0], [11, 30]]);
  assert.deepStrictEqual(M.seintMomentenVan(2, { praktijkdag: true, vroeg: true }), [[6, 45], [11, 30]]);   // dinsdag: 06:45
  assert.deepStrictEqual(M.seintMomentenVan(1, { praktijkdag: false }), [[7, 0], [12, 30], [17, 15]]);
  assert.deepStrictEqual(M.seintMomentenVan(1, null), [[7, 0], [12, 30], [17, 15]]);                       // nog niet vastgesteld / onbekend
  assert.deepStrictEqual(M.seintMomentenVan(0, { praktijkdag: true }), [[7, 0], [12, 30], [17, 15]]);     // zondag: nooit praktijkblokken
  assert.deepStrictEqual(M.seintMomentenVan(6, { praktijkdag: true }), [[7, 0], [12, 30], [17, 15]]);
  assert.strictEqual(M.vaststelMinuut(1), 6 * 60 + 55);
  assert.strictEqual(M.vaststelMinuut(2), 6 * 60 + 40);
  // de momentstap en toon_vanaf houden de oude momenten (databank ongewijzigd)
  assert.deepStrictEqual(M.momentenVan(1), [[7, 0], [12, 30], [17, 15]]);
});

test('laatste seintmoment met dagschema, eerste moment van de dag, winter en zomer', function () {
  const dag = { '2026-12-14': { praktijkdag: true, vroeg: false } };
  const dv = (y) => dag[y] || null;
  let m = M.laatsteSeintMoment(Z('2026-12-14T10:31:00Z'), dv);    // ma 11:31 NL
  assert.strictEqual(new Date(m.ms).toISOString(), '2026-12-14T10:30:00.000Z');
  assert.strictEqual(m.klok, '11:30'); assert.strictEqual(m.praktijk, true); assert.strictEqual(m.eerste, true);
  m = M.laatsteSeintMoment(Z('2026-12-14T06:02:00Z'), dv);        // ma 07:02: geen 07:00 op deze praktijkdag → zondag 17:15
  assert.strictEqual(m.ymd, '2026-12-13'); assert.strictEqual(m.klok, '17:15');
  m = M.laatsteSeintMoment(Z('2026-12-14T15:30:00Z'), dv);
  assert.strictEqual(m.klok, '16:30'); assert.strictEqual(m.eerste, false);
  m = M.laatsteSeintMoment(Z('2026-12-13T11:31:00Z'), dv);        // zondag 12:31
  assert.strictEqual(m.klok, '12:30'); assert.strictEqual(m.praktijk, false); assert.strictEqual(m.eerste, false);
  m = M.laatsteSeintMoment(Z('2027-06-07T09:30:00Z'), () => ({ praktijkdag: true }));   // zomer: 11:30 NL = 09:30 UTC
  assert.strictEqual(m.klok, '11:30');
  m = M.laatsteSeintMoment(Z('2026-12-14T10:31:00Z'), () => { throw new Error('kapot'); });   // kapotte bron = gewone momenten
  assert.strictEqual(m.klok, '07:00');
});

test('beslissen: nieuw, termijn alleen op praktijkblok of eerste moment, vangrail 3, 16:30 vervalt na een ochtendseintje', function () {
  const b = (o) => M.seintBeslis(Object.assign({ moment: { klok: '11:30', praktijk: true, eerste: true }, nieuw: 0, termijn: 0, verstuurd: [], ochtend: '07:00' }, o));
  assert.deepStrictEqual(b({}), { piep: false, reden: 'stil' });
  assert.deepStrictEqual(b({ nieuw: 1 }), { piep: true, reden: 'nieuw' });
  assert.deepStrictEqual(b({ termijn: 2 }), { piep: true, reden: 'termijn' });
  assert.deepStrictEqual(b({ termijn: 2, moment: { klok: '16:30', praktijk: true, eerste: false } }), { piep: true, reden: 'termijn' });
  assert.deepStrictEqual(b({ termijn: 2, moment: { klok: '12:30', praktijk: false, eerste: false } }), { piep: false, reden: 'stil' });   // geen praktijkdag: één keer per dag
  assert.deepStrictEqual(b({ termijn: 2, moment: { klok: '07:00', praktijk: false, eerste: true } }), { piep: true, reden: 'termijn' });
  assert.deepStrictEqual(b({ nieuw: 3, verstuurd: ['07:00', '12:30', '17:15'] }), { piep: false, reden: 'vangrail' });
  assert.deepStrictEqual(b({ nieuw: 3, moment: { klok: '16:30', praktijk: true }, verstuurd: ['07:00', '11:30'] }), { piep: false, reden: 'ochtend al' });
  assert.deepStrictEqual(b({ nieuw: 3, moment: { klok: '16:30', praktijk: true }, verstuurd: ['11:30'] }), { piep: true, reden: 'nieuw' });
  assert.deepStrictEqual(b({ nieuw: 3, moment: { klok: '16:30', praktijk: true }, verstuurd: ['06:45'], ochtend: '06:45' }), { piep: false, reden: 'ochtend al' });
});

// ── harnas: de echte seintjesstap (voor-jou-tabel.js) op de echte indeling (nu-pagina.js + nu-blok.js) ──
function harnas(o) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'vj-seint-'));
  const pushes = [], appStaat = {};
  const lees = function (f, s) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return s; } };
  const nuS = {
    appStaat: appStaat, logError: function () {}, appStuur: function () {}, appWeiger: function () {},
    appYmd: ymdNL,
    appVandaag: async function () { if (o.lijstFout) throw new Error('weg'); return { acties: o.acties() }; },
    appActiesNu: function (a) { return a; },
    appVjPunten: async function () { return o.kaarten(); },
    appVjZichtbaar: function (p) { return p.status === 'open'; },
    appVjKort: function (p) { return { id: p.id, soort: p.soort, titel: p.titel, deadline: p.deadline || null }; },
    appVjGroepVelden: function (p) { return { groep: p.groep }; },
    appVjVerplaatst: function () { return {}; }, appVjSplitsing: function () { return true; }, appVjIsSocev: function () { return false; },
    appVjTerugMs: function () { return 0; },
    appSbRpc: async function (fn) {
      if (fn === 'sb_kalender_tijdlijn') { if (o.rooster() === 'fout') throw new Error('rooster weg'); const v = ymdNL(o.klok()); return o.rooster() === 'ja' ? [{ soort: 'dienst', titel: 'DS', feed: 'artsen', begin_datum: v, eind_datum: v }] : []; }
      if (fn === 'sb_app_locatie') return { klasse: 'thuis', plek: 'thuis', leeftijd_s: 60 };
      throw new Error('onbekend ' + fn);
    },
    telRitNu: function () { return { rijdt: o.rijdt === true }; },
    require: function (m) { return require(path.join(ROOT, m)); }, podMap: ROOT,
  };
  const nu = require('../server-delen/nu-pagina.js')(nuS);
  const S = {
    APP_DATA: map, APP_ECHT: false, APP_VJ_PER_UUR: 60, SECRET: 'x', appKort: function (t, n) { return String(t).slice(0, n); },
    appLeesJson: lees, appSchrijfJson: function (f, d) { fs.writeFileSync(f, JSON.stringify(d)); }, appStaat: appStaat,
    appStandaard: function (a) { return a; }, appStuur: function () {}, appTeller: function () { return true; }, appVjDeadline: function () { return null; },
    appVjDichtbij: function () { return false; }, appVjHerinneringLater: function () { return false; }, appVjIsSocev: function () { return false; },
    appVjPunten: async function () { return o.kaarten(); }, appVjPuntenVers: async function () { return o.kaarten(); }, appVjSplitsing: function () { return true; },
    appVjZichtbaar: function (p) { return p.status === 'open'; }, appWeiger: function () {}, appYmd: ymdNL, logError: function (w, e) { if (o.fouten) o.fouten.push(String(e && e.message)); }, path: path,
    SOW: function () { return true; },
    appPushAlle: async function (soort, reden, f, extra) { pushes.push({ reden: reden, extra: extra, zin: appStaat.vjSeintZin }); return [{ ok: true }]; },
    appPushMag: function () { return true; }, appVjGewoon: function (t) { return t; }, berichtStuur: function () {},
    telRitSeintjeOverslaan: async function () { return false; }, telRitTerugvalTik: async function () { return null; },
    vjGroep: G, vjMoment: M, appNuVerzamel: nu.appNuVerzamel, appNuBlok: nu.appNuBlok, appRolOk: async function () { return true; },
    require: function (m) { return require(m); }, podMap: ROOT,
  };
  const vj = require('../server-delen/voor-jou-tabel.js')(S);
  return { vj: vj, pushes: pushes, map: map, appStaat: appStaat,
    dag: function () { return lees(path.join(map, 'vj-dag.json'), {}); }, seint: function () { return lees(path.join(map, 'vj-seintje.json'), {}); },
    opruim: function () { fs.rmSync(map, { recursive: true, force: true }); } };
}
const ACTIES = function (v, metVandaag) {
  return { datum: v, items: [
    { positie: 1, regel: 'Betaal de heffing van november (Holding, uiterlijk 31-12)', hard: '2026-12-31', knoppen: true, groep: 'week' },
    { positie: 2, regel: 'Meld medewerker A beter bij de arbodienst (Praktijk Proef, uiterlijk 15-12)', hard: '2026-12-15', knoppen: true, groep: 'week' },
    { positie: 3, regel: 'Haal het pakje op bij de winkel in Proefstad (Privé, open)', hard: null, knoppen: true, groep: 'week' },
    { positie: 4, regel: 'Bel de garage over de afspraak (Privé, open)', hard: null, knoppen: true, groep: 'week' },
    { positie: 5, regel: 'Lees het jaarplan van de proefgroep (Praktijk Proef, open)', hard: null, knoppen: true, groep: 'week' },
  ].concat(metVandaag ? [{ positie: 6, regel: 'Teken het formulier van vandaag (Holding, uiterlijk 14-12)', hard: v, knoppen: true, groep: 'week' }] : []), stapel: null };
};

test('praktijkdag ma 14-12: 06:55 vastgesteld, 07:00 en 12:30 stil, 11:30 en 16:30 met het blok en drie punten', async function () {
  let klok = Z('2026-12-14T05:55:00Z'), kaarten = [];
  const h = harnas({ klok: () => klok, rooster: () => 'ja', acties: () => ACTIES('2026-12-14', false), kaarten: () => kaarten });
  try {
    assert.strictEqual(await h.vj.appVjDagTik(Z('2026-12-14T05:50:00Z')), null);   // 06:50: nog niet
    const d = await h.vj.appVjDagTik(klok);
    assert.strictEqual(d.praktijkdag, true); assert.strictEqual(d.vroeg, false); assert.strictEqual(d.rooster, 'ja');
    assert.strictEqual(await h.vj.appVjDagTik(klok + 60000), null);                   // één keer per dag
    // 07:00: geen moment op deze praktijkdag
    kaarten = [{ id: 7, soort: 'doen', titel: 'Nieuwe kaart van de nacht', status: 'open', aangemaakt: '2026-12-14T03:00:00Z', groep: 'geld' }];
    assert.strictEqual(await h.vj.appVjSeintTik(Z('2026-12-14T06:00:30Z')), null);
    assert.strictEqual(h.pushes.length, 0);
    // 11:30: nieuw + termijn (morgen) → seintje met het werkblok en de eerste drie punten
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T10:30:20Z'));
    assert.strictEqual(r.reden, 'nieuw');
    assert.strictEqual(h.pushes.length, 1);
    const p = h.pushes[0];
    assert.strictEqual(p.reden, 'voor jou 11:30');
    assert.strictEqual(p.extra.soort, 'voorjou');
    assert.strictEqual(p.zin.punten, true);
    assert.match(p.zin.zin, /^Werkblok op Tolgaarde, 4: Meld medewerker A beter bij de arbodienst · Betaal de heffing van november · Nieuwe kaart van de nacht$/);   // termijn morgen staat bovenaan
    assert.strictEqual(p.zin.zin.split(' · ').length, 3);
    assert.strictEqual(p.extra.onderwerp, 'Werkblok op Tolgaarde, 4');
    assert.deepStrictEqual(h.seint().verstuurd, ['11:30']);
    assert.strictEqual(await h.vj.appVjSeintTik(Z('2026-12-14T10:31:00Z')), null);    // één keer per moment
    // 12:30: geen moment
    assert.strictEqual(await h.vj.appVjSeintTik(Z('2026-12-14T11:30:30Z')), null);
    // 16:30: niets nieuws, wel een termijn morgen → toch (praktijkblok)
    const r2 = await h.vj.appVjSeintTik(Z('2026-12-14T15:30:10Z'));
    assert.strictEqual(r2.reden, 'termijn');
    assert.strictEqual(h.pushes.length, 2);
    assert.match(h.pushes[1].zin.zin, /^Afsluiten op Tolgaarde, \d+: /);
    assert.deepStrictEqual(h.seint().verstuurd, ['11:30', '16:30']);
    // 17:15: geen moment meer
    assert.strictEqual(await h.vj.appVjSeintTik(Z('2026-12-14T16:15:30Z')), null);
    assert.strictEqual(h.pushes.length, 2);
  } finally { h.opruim(); }
});

test('praktijkdag zonder termijn en zonder iets nieuws: 16:30 stil', async function () {
  let kaarten = [];
  const geen = function () { return { datum: '2026-12-14', items: [{ positie: 3, regel: 'Haal het pakje op (Privé, open)', hard: null, knoppen: true, groep: 'week' }], stapel: null }; };
  const h = harnas({ klok: () => Z('2026-12-14T05:55:00Z'), rooster: () => 'ja', acties: geen, kaarten: () => kaarten });
  try {
    await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T15:30:10Z'));
    assert.strictEqual(r.reden, 'stil'); assert.strictEqual(h.pushes.length, 0);
    assert.strictEqual(h.seint().reden, 'stil');
  } finally { h.opruim(); }
});

test('praktijkdag met een termijn vandaag om 06:55: 07:00 piept, 16:30 vervalt', async function () {
  const h = harnas({ klok: () => Z('2026-12-14T05:55:00Z'), rooster: () => 'ja', acties: () => ACTIES('2026-12-14', true), kaarten: () => [] });
  try {
    const d = await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    assert.strictEqual(d.vroeg, true); assert.strictEqual(d.n_vroeg, 1);
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T06:00:20Z'));
    assert.strictEqual(r.reden, 'termijn');
    assert.match(h.pushes[0].zin.zin, /Teken het formulier van vandaag/);
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-14T10:30:20Z'))).reden, 'termijn');
    assert.strictEqual(await h.vj.appVjSeintTik(Z('2026-12-14T15:30:20Z')), null);    // 16:30 bestaat vandaag niet
    assert.strictEqual(h.pushes.length, 2);
    assert.deepStrictEqual(h.seint().verstuurd, ['07:00', '11:30']);
  } finally { h.opruim(); }
});

test('rooster onbekend om 06:55: gewone momenten; blijkt het later een praktijkdag, dan vervalt 16:30', async function () {
  let rooster = 'fout', kaarten = [];
  const h = harnas({ klok: () => Z('2026-12-14T05:55:00Z'), rooster: () => rooster, acties: () => ACTIES('2026-12-14', false), kaarten: () => kaarten });
  try {
    const d = await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    assert.strictEqual(d.praktijkdag, false); assert.strictEqual(d.rooster, 'onbekend');
    kaarten = [{ id: 8, soort: 'doen', titel: 'Kaart van de nacht', status: 'open', aangemaakt: '2026-12-14T02:00:00Z', groep: 'todo' }];
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-14T06:00:20Z'))).reden, 'nieuw');   // 07:00 zoals nu
    rooster = 'ja';
    h.appStaat.nuMoment = null;                                                       // het roostergeheugen (5 min) is dan verlopen
    const d2 = await h.vj.appVjDagTik(Z('2026-12-14T08:00:00Z'));                     // herkansing: nu wel bekend
    assert.strictEqual(d2.praktijkdag, true); assert.ok(d2.eerder);
    assert.strictEqual(await h.vj.appVjDagTik(Z('2026-12-14T08:01:00Z')), null);     // daarna niet meer
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-14T10:30:20Z'))).reden, 'termijn');
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T15:30:20Z'));
    assert.strictEqual(r.reden, 'ochtend al');
    assert.strictEqual(h.pushes.length, 2);
  } finally { h.opruim(); }
  // nog steeds onbekend na 11:20: geen herkansing meer, de dag blijft op de gewone momenten
  const h2 = harnas({ klok: () => 0, rooster: () => 'fout', acties: () => ACTIES('2026-12-14', false), kaarten: () => [] });
  try {
    await h2.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    assert.strictEqual(await h2.vj.appVjDagTik(Z('2026-12-14T10:20:00Z')), null);
    assert.strictEqual(h2.dag().dagen['2026-12-14'].rooster, 'onbekend');
  } finally { h2.opruim(); }
});

test('geen praktijkdag (rooster nee): gewone momenten; termijn alleen bij het eerste moment; lijstje kapot = vroeg', async function () {
  const h = harnas({ klok: () => Z('2026-12-15T05:40:00Z'), rooster: () => 'nee', acties: () => ACTIES('2026-12-15', false), kaarten: () => [] });
  try {
    const d = await h.vj.appVjDagTik(Z('2026-12-15T05:40:00Z'));                       // dinsdag 06:40
    assert.strictEqual(d.praktijkdag, false); assert.strictEqual(d.vroeg, true);       // Meld … uiterlijk 15-12 = vandaag
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-15T05:45:20Z'))).reden, 'termijn');   // 06:45 = eerste moment
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-15T11:30:20Z'))).reden, 'stil');      // 12:30: geen praktijkdag, geen nieuws
    assert.strictEqual(h.pushes.length, 1);
  } finally { h.opruim(); }
  const h2 = harnas({ klok: () => Z('2026-12-16T05:55:00Z'), rooster: () => 'ja', lijstFout: true, acties: () => null, kaarten: () => [] });
  try {
    const d = await h2.vj.appVjDagTik(Z('2026-12-16T05:55:00Z'));
    assert.strictEqual(d.praktijkdag, true); assert.strictEqual(d.vroeg, true); assert.strictEqual(d.fout, 1);
  } finally { h2.opruim(); }
});

test('zondag 13-12: niets vastgesteld, 07:00 / 12:30 / 17:15, blok Weekend; vangrail na drie', async function () {
  let kaarten = [];
  const h = harnas({ klok: () => Z('2026-12-13T05:55:00Z'), rooster: () => 'ja', acties: () => ACTIES('2026-12-13', false), kaarten: () => kaarten });
  try {
    assert.strictEqual(await h.vj.appVjDagTik(Z('2026-12-13T05:55:00Z')), null);
    assert.deepStrictEqual(h.dag(), {});
    kaarten = [{ id: 1, soort: 'doen', titel: 'Een', status: 'open', aangemaakt: '2026-12-13T03:00:00Z', groep: 'todo' }];
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-13T06:00:20Z'))).reden, 'nieuw');
    assert.match(h.pushes[0].zin.zin, /^Weekend, /);
    kaarten.push({ id: 2, soort: 'doen', titel: 'Twee', status: 'open', aangemaakt: '2026-12-13T09:00:00Z', groep: 'todo' });
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-13T11:30:20Z'))).reden, 'nieuw');
    kaarten.push({ id: 3, soort: 'doen', titel: 'Drie', status: 'open', aangemaakt: '2026-12-13T14:00:00Z', groep: 'todo' });
    assert.strictEqual((await h.vj.appVjSeintTik(Z('2026-12-13T16:15:20Z'))).reden, 'nieuw');
    assert.strictEqual(h.pushes.length, 3);
    assert.deepStrictEqual(h.seint().verstuurd, ['07:00', '12:30', '17:15']);
    // een vierde zou niet kunnen (geen vierde moment); de vangrail zelf staat in de pure toets
  } finally { h.opruim(); }
});

test('uit-schakelaar: {"uit": true} in vj-dag.json = gewone momenten en de oude zin met groepsnamen', async function () {
  const kaarten = [{ id: 1, soort: 'doen', titel: 'Een', status: 'open', aangemaakt: '2026-12-14T03:00:00Z', groep: 'todo' }];
  const h = harnas({ klok: () => 0, rooster: () => 'ja', acties: () => ACTIES('2026-12-14', false), kaarten: () => kaarten });
  try {
    fs.writeFileSync(path.join(h.map, 'vj-dag.json'), JSON.stringify({ uit: true }));
    assert.strictEqual(await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z')), null);
    await h.vj.appVjSeintTik(Z('2026-12-14T06:00:20Z'));
    assert.strictEqual(h.pushes.length, 1);
    assert.ok(G.ZIN_RE.test(h.pushes[0].zin.zin)); assert.notStrictEqual(h.pushes[0].zin.punten, true);
  } finally { h.opruim(); }
});

test('seintje-stand: puntenzin met doel nu; stuurtekens niet', function () {
  const src = fs.readFileSync(path.join(ROOT, 'server-delen', 'meldingen-fase3.js'), 'utf8');
  const re = new Function(/const APP_VJ_PUNTEN_RE = (\/.*\/u);/.exec(src)[1].replace(/^/, 'return '))();
  assert.ok(re.test('Werkblok op de praktijk, 28: Betaal de proefnota € 1.234 · Meld Zoë Proefmans beter · Beslis (formulier vóór 15-12)'));
  assert.ok(!re.test('a\nb')); assert.ok(!re.test('<script>')); assert.ok(!re.test('x'.repeat(241)));
  assert.match(src, /vz\.punten === true[^\n]*uit\.vj_doel = 'nu'/);
});

// ── rit-ronde: route- en belpunten uit het actielijstje ──
test('rit: alleen route- en belpunten, vast id ≥ 900000000, gedaan via de knop van het actielijstje', async function () {
  const nuS = {
    appStaat: {}, logError: function () {}, appYmd: ymdNL,
    appVandaag: async function () { return { acties: ACTIES(ymdNL(Date.now()), false) }; }, appActiesNu: function (a) { return a; },
    require: function (m) { return require(path.join(ROOT, m)); }, podMap: ROOT,
  };
  const nu = require('../server-delen/nu-pagina.js')(nuS);
  const ritA = await nu.appNuRitActies();
  assert.deepStrictEqual(ritA.map((x) => x.positie).sort(), [3, 4]);                 // pakje ophalen (route), garage bellen (bellen)
  ritA.forEach(function (x) { assert.ok(x.id >= 900000001 && x.id <= 999999999, x.id); });
  assert.strictEqual(nu.appNuRitId('2026-12-14', 3), nu.appNuRitId('2026-12-14', 3));
  assert.notStrictEqual(nu.appNuRitId('2026-12-14', 3), nu.appNuRitId('2026-12-14', 4));
  nuS.appVandaag = async function () { return { acties: null }; };
  assert.strictEqual(await nu.appNuRitActies(), null);

  // tel-voor-jou: met=doen geeft de acties als doe-kaart na de kaarten
  const rit = (function () {
    const lijst = ritA;
    const telS = {
      TEL_VOORJOU_MAX: 12, TEL_VOORJOU_PER_UUR: 60, appKort: (t, n) => String(t).slice(0, n), appRolOk: async () => true, appTeller: () => true,
      appVjAfgeleid: async () => ({ map: {} }), appVjGewoon: (t) => t, appVjKnopStand: () => ({}), appVjKnopVorm: () => ({ kan: false }), appVjOpmaakWeg: (t) => t,
      appVjPunten: async () => [], appVjRegisterVraag: async () => null, appVjZichtbaar: () => true, appYmd: ymdNL, logError: () => {},
      telDoenKaart: () => null, telSessieOk: () => true, telSoort: () => 'onderweg', telStuur: (res, st, j) => { res.st = st; res.j = j; }, telWeiger: (res, st) => { res.st = st; },
      appVjBriefing: () => null, telVoorstelKnoppen: async () => [], telVoorstelVan: () => null,
      appNuRitActies: async () => lijst,
      telActieKaart: (x) => ({ id: x.id, soort: 'doen', titel: x.titel, tekst_id: 'abcdef12', gevoelig: false }),
      require: require, podMap: ROOT,
    };
    return require('../server-delen/tel-voor-jou.js')(telS);
  })();
  const res = { _tel: {} };
  await rit.telVoorJou({ url: '/tel/uit?lijst=voorjou&met=doen' }, res, {});
  assert.strictEqual(res.st, 200);
  assert.deepStrictEqual(res.j.voorjou.map((k) => k.soort), ['doen', 'doen']);
  assert.match(res._tel.reden, /waarvan 2 actie/);
  const res2 = { _tel: {} };
  await rit.telVoorJou({ url: '/tel/uit?lijst=voorjou' }, res2, {});                   // zonder met=doen (oude Onderweg): geen acties
  assert.strictEqual(res2.j.voorjou.length, 0);
});

test('rit: woord gedaan op een actie = POST /app/actie gedaan; gewijzigde regel = 409; besluitwoord past niet', async function () {
  const acties = [{ id: 912345678, datum: '2026-12-14', positie: 3, titel: 'Haal het pakje op bij de winkel', entiteit: 'Privé', kopje: 'route', deadline: null, regel: 'Haal het pakje op bij de winkel (Privé, open)' }];
  const aanroepen = [], audits = [];
  const S = {
    APP_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'rit-')), TEL_VOORJOU_MAX: 12, appAudit: (o) => audits.push(o), appGevoelig: () => null, appKort: (t, n) => String(t).slice(0, n),
    appLeesStreng: () => ({ versie: 1, dagen: {} }), appRegister: () => ({ apparaten: [{ id: 'app1', actief: true, credential: { id: 'c' } }] }), appRolOk: async () => true,
    appSchrijfJson: () => {}, appSha: (t) => require('crypto').createHash('sha256').update(t).digest('hex'), appStaat: { tellers: {} }, appTeller: () => true,
    appVjAfgeleid: async () => ({ map: {} }), appVjGewoon: (t) => t, appVjOpmaakWeg: (t) => t, appVjPunten: async () => [], appVjSeintTik: async () => null,
    appVjZichtbaar: () => true, appVoorJouKeuze: () => {}, appVoorJouKnop: () => {}, appYmd: ymdNL, crypto: require('crypto'), logError: () => {}, path: path,
    telAudio: () => null, telAudit: () => {}, telGeldig: () => true, telRegister: () => ({ apparaten: [] }), telRij: () => [], telRijBewaar: () => {}, telRitLaad: () => ({}),
    telSoort: () => 'onderweg', telStaat: { plek: {} }, telStuur: (res, st, j) => { res.st = st; res.j = j; }, telUit: () => false,
    telWeiger: (res, st, m) => { res.st = st; res.j = { ok: false, fout: m }; }, telWek: () => {}, vjMoment: M, TEL_PLEK_MAX_MS: 1, eindjesSql: async () => [],
    telAppSessieVan: () => null, telVjKaart: async () => null, telVjKaartVers: async () => { throw new Error('mag niet: actie-id'); },
    appActieRoute: function () {}, appNuRitActies: async () => acties,
    telViaApp: async (fn, args) => { aanroepen.push({ fn: fn, d: args[2] }); return { status: 200, j: { ok: true, uitkomst: 'ok' }, reden: 'actie gedaan' }; },
    require: require, podMap: ROOT,
  };
  const R = require('../server-delen/rit-naar-huis.js')(S);
  const k = R.telActieKaart(acties[0]);
  assert.strictEqual(k.soort, 'doen'); assert.match(k.tekst_id, /^[a-f0-9]{8}$/); assert.strictEqual(k.waarom, 'Uit je actielijstje, Privé.');
  const q = (o) => new URLSearchParams(o);
  let res = { _tel: {} };
  await R.telKaartWoordRoute({}, res, { id: 'ow1', app_apparaat: 'app1' }, q({ id: '912345678', woord: 'gedaan', tekst_id: k.tekst_id }));
  assert.strictEqual(res.st, 200); assert.strictEqual(res.j.zin, 'Gedaan.');
  assert.strictEqual(aanroepen.length, 1);
  assert.strictEqual(aanroepen[0].fn, S.appActieRoute);
  assert.deepStrictEqual(aanroepen[0].d, { datum: '2026-12-14', positie: 3, keuze: 'gedaan', tekst_id: k.tekst_id });
  assert.strictEqual(audits[0].route, '/app/actie');
  res = { _tel: {} };
  await R.telKaartWoordRoute({}, res, { id: 'ow1', app_apparaat: 'app1' }, q({ id: '912345678', woord: 'gedaan', tekst_id: '00000000' }));
  assert.strictEqual(res.st, 409); assert.strictEqual(aanroepen.length, 1);
  res = { _tel: {} };
  await R.telKaartWoordRoute({}, res, { id: 'ow1', app_apparaat: 'app1' }, q({ id: '912345678', woord: 'ja', tekst_id: k.tekst_id }));
  assert.strictEqual(res.st, 422); assert.strictEqual(aanroepen.length, 1);
  res = { _tel: {} };
  await R.telKaartWoordRoute({}, res, { id: 'ow1', app_apparaat: 'app1' }, q({ id: '999999999', woord: 'gedaan', tekst_id: k.tekst_id }));
  assert.strictEqual(res.st, 409);                                                    // niet (meer) in het lijstje
  fs.rmSync(S.APP_DATA, { recursive: true, force: true });
});

test('Codex MOET 1: de knoproute van het actielijstje controleert de tekst_id uit de rit-ronde op de verse rij, vlak vóór n8n', async function () {
  const sha = (t) => require('crypto').createHash('sha256').update(t).digest('hex');
  const rijen = [{ datum: '2026-12-14', positie: 3, regel: 'Haal het pakje op bij de winkel (Privé, open)', nonce: 'b'.repeat(32), message_id: 0 }];
  const fetches = [];
  const keys = /const \{([^}]*)\} = S;/.exec(fs.readFileSync(path.join(ROOT, 'server-delen', 'geef-iemand.js'), 'utf8'))[1].split(',').map((x) => x.trim()).filter(Boolean);
  const S = {}; keys.forEach((k) => { S[k] = undefined; });
  Object.assign(S, {
    APP_ACTIES_PER_UUR: 60, APP_ACTIE_KEUZE: { gedaan: 'g' }, APP_PORTIE_LEES: 'x', APP_PORTIE_TABEL: 't', appStaat: { tellers: {} },
    appWeiger: (res, st, m) => { res.st = st; res.j = { ok: false, fout: m }; }, appStuur: (res, st, j) => { res.st = st; res.j = j; },
    appTeller: () => true, appKnopSleutel: () => 'geheim', appN8nRijen: async () => rijen, appRolOk: async () => true, appYmd: ymdNL,
    appWebhookUrl: async () => 'https://n8n.proef/webhook/knop', appKort: (t, n) => String(t).slice(0, n), logError: () => {},
    appActies: () => null, appActiesNu: (a) => a,
    appSha: sha, appActieRegel: (r) => ({ regel: String(r.regel) }), appSleutelMasker: (t) => t,
    require: require, podMap: ROOT,
  });
  const G2 = require('../server-delen/geef-iemand.js')(S);
  const oud = globalThis.fetch;
  globalThis.fetch = async (url, o) => { fetches.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ uitkomst: 'ok', popup: 'Gedaan' }) }; };
  try {
    const goed = sha('actie\n2026-12-14\n3\nHaal het pakje op bij de winkel (Privé, open)').slice(0, 8);
    let res = { _app: {} };
    await G2.appActieRoute({}, res, { id: 'a' }, { datum: '2026-12-14', positie: 3, keuze: 'gedaan', tekst_id: 'deadbeef' });
    assert.strictEqual(res.st, 409); assert.strictEqual(res.j.tekst_gewijzigd, true); assert.strictEqual(fetches.length, 0);
    res = { _app: {} };
    await G2.appActieRoute({}, res, { id: 'a' }, { datum: '2026-12-14', positie: 3, keuze: 'gedaan', tekst_id: goed });
    assert.strictEqual(res.st, 200); assert.strictEqual(fetches.length, 1); assert.strictEqual(fetches[0].nonce, 'b'.repeat(32)); assert.strictEqual(fetches[0].keuze, 'g');
    res = { _app: {} };
    await G2.appActieRoute({}, res, { id: 'a' }, { datum: '2026-12-14', positie: 3, keuze: 'gedaan' });   // de app zelf: zonder tekst_id als vroeger
    assert.strictEqual(res.st, 200); assert.strictEqual(fetches.length, 2);
  } finally { globalThis.fetch = oud; }
});

test('Codex r2 MOET 1: niets open in het blok van nu, wel iets nieuws elders = toch een seintje met de punten van de hele lijst', async function () {
  const alleenThuis = function () { return { datum: '2026-12-14', items: [{ positie: 3, regel: 'Haal het pakje op bij de winkel (Privé, open)', hard: null, knoppen: true, groep: 'week' }], stapel: null }; };
  const kaarten = [{ id: 9, soort: 'doen', titel: 'Iets in de schuur', status: 'open', aangemaakt: '2026-12-14T09:00:00Z', groep: 'todo', waar: 'thuis' }];
  const h = harnas({ klok: () => Z('2026-12-14T05:55:00Z'), rooster: () => 'ja', acties: alleenThuis, kaarten: () => kaarten });
  try {
    await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T10:30:20Z'));
    assert.strictEqual(r.reden, 'nieuw');
    assert.strictEqual(h.pushes.length, 1);
    assert.match(h.pushes[0].zin.zin, /^Voor jou, 1: Iets in de schuur$/);   // wv4835: het ophaalpunt (blok rit) leest Onderweg voor, niet in het seintje
    assert.strictEqual(h.pushes[0].zin.punten, true);
  } finally { h.opruim(); }
});

// wv4835 (David 15-12: "Ik kom thuis, en zie DIT als melding"): om 16:30 op de praktijk met een open Onderweg-rit was het seintje
// "Rit naar huis, 4: …" met een werkbesluit en een dubbel punt. Nu: het blok uit klok en rooster (Afsluiten), zonder onderweg-punten, ontdubbeld.
test('wv4835: 16:30 met een open Onderweg-rit = Afsluiten, geen onderweg-punten, niets dubbel', async function () {
  const lijst = function () { return { datum: '2026-12-14', items: [
    { positie: 1, regel: 'Haal het pakje op bij de winkel (Privé, open)', hard: '2026-12-15', knoppen: true, groep: 'week' },
    { positie: 2, regel: 'Kerststukjes maken in de klas — wo 16 december (Privé, uiterlijk 15-12)', hard: '2026-12-15', knoppen: true, groep: 'week' },
    { positie: 4, regel: 'Beslis over het aangiftetijdvak (Holding, uiterlijk 15-12)', hard: '2026-12-15', knoppen: true, groep: 'week' }], stapel: null }; };
  const kaarten = [{ id: 11, soort: 'doen', titel: 'Kerststukjes maken in de klas — wo 16 december', status: 'open', aangemaakt: '2026-12-14T15:00:00Z', groep: 'todo', waar: 'thuis' }];
  const h = harnas({ klok: () => Z('2026-12-14T05:55:00Z'), rooster: () => 'ja', acties: lijst, kaarten: () => kaarten, rijdt: true });
  try {
    await h.vj.appVjDagTik(Z('2026-12-14T05:55:00Z'));
    const r = await h.vj.appVjSeintTik(Z('2026-12-14T15:30:20Z'));
    assert.ok(r && r.zin, JSON.stringify(r));
    const zin = h.pushes[0].zin.zin;
    assert.match(zin, /^Afsluiten/);
    assert.doesNotMatch(zin, /pakje/);
    assert.strictEqual((zin.match(/Kerststukjes/g) || []).length, 1, zin);
  } finally { h.opruim(); }
});
