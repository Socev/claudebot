'use strict';
// wv3685 (3C67): punt-model van het ochtendbericht (briefing-punten.js) en de bedrading in server.js. Alle toetsdata verzonnen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const P = require(path.join(__dirname, '..', 'briefing-punten.js'));

const DAG = '2026-11-22';
const NEP = [
  '**🌅 Ochtendbericht**',
  '',
  'Weer: droog, 6 °C.',
  '',
  '**Zondag 22 november**',
  '',
  '**Vandaag te doen**',   // wv4514: kop Vandaag is sindsdien een kernkop; deze toets gaat over een gewone rubriek
  '• Om 10:00 koffie met de buren. ([[20_Prive/Buren]])',
  '• Proefconcept aan de bakker staat klaar — [[10_Werk/Bakker|bakker]]',
  '• Deze week:',
  '• het nepcontract voor de schuur tekenen',
  '',
  '**Vannacht verwerkt**',
  '• **Nepvereniging**: de ledenlijst is binnen [klik](https://voorbeeld.nl/x).',
  '• Een pagina die niet bestaat [[99_Nergens/Spook]].',
  '',
  '**Prioriteit:** de koffie.',
  '',
  'VRAAG AAN DAVID: Zal ik de proef bewaren?',
].join('\n');
const BESTAAT = function (p) { return p === '20_Prive/Buren' || p === '10_Werk/Bakker'; };

test('vijf punten, tussenkop met dubbele punt is geen punt, rubriek klopt', function () {
  const r = P.punten(NEP, DAG, { bestaat: BESTAAT });
  assert.strictEqual(r.punten.length, 5);
  assert.deepStrictEqual(r.punten.map(function (x) { return x.rubriek; }), ['Vandaag te doen', 'Vandaag te doen', 'Vandaag te doen', 'Vannacht verwerkt', 'Vannacht verwerkt']);
  assert.ok(r.blokken.some(function (b) { return b.md && /Deze week:/.test(b.md); }), 'tussenkop blijft tekst');
  assert.ok(r.blokken.some(function (b) { return b.md && /VRAAG AAN DAVID/.test(b.md); }), 'vraag blijft tekst');
  assert.ok(r.blokken[0].md && /Weer: droog/.test(r.blokken[0].md), 'kop en weer vóór de punten');
  assert.strictEqual(r.blokken.filter(function (b) { return b.punt; }).length, 5);
});

test('bron: bestaande vaultpagina, md-link; verwijzing aan het eind uit de getoonde tekst; niet-bestaand pad = geen bron', function () {
  const p = P.punten(NEP, DAG, { bestaat: BESTAAT }).punten;
  assert.deepStrictEqual(p[0].bron, { soort: 'pagina', pad: '20_Prive/Buren', naam: 'Buren' });
  assert.strictEqual(p[0].tekst, 'Om 10:00 koffie met de buren.');
  assert.deepStrictEqual(p[1].bron, { soort: 'pagina', pad: '10_Werk/Bakker', naam: 'bakker' });
  assert.strictEqual(p[1].tekst, 'Proefconcept aan de bakker staat klaar');
  assert.strictEqual(p[2].bron, null);
  assert.deepStrictEqual(p[3].bron, { soort: 'link', url: 'https://voorbeeld.nl/x', naam: 'klik' });
  assert.strictEqual(p[4].bron, null, 'spookpad geeft geen Open');
  assert.ok(/Spook/.test(p[4].tekst), 'zonder geldige bron blijft de tekst heel');
});

test('id: vast voor dezelfde tekst en dag, anders per dag, dubbele tekst krijgt een volgnummer', function () {
  const a = P.punten(NEP, DAG, { bestaat: BESTAAT }).punten.map(function (x) { return x.id; });
  const b = P.punten(NEP, DAG, { bestaat: BESTAAT }).punten.map(function (x) { return x.id; });
  const c = P.punten(NEP, '2026-11-23', { bestaat: BESTAAT }).punten.map(function (x) { return x.id; });
  assert.deepStrictEqual(a, b);
  assert.notDeepStrictEqual(a, c);
  a.forEach(function (id) { assert.match(id, /^p[a-f0-9]{12}(-\d{1,3})?$/); });
  const d = P.punten('• zelfde\n• zelfde', DAG).punten;
  assert.strictEqual(d[1].id, d[0].id + '-2');
});

test('vaultPad weigert omhoog, absoluut en protocollen', function () {
  assert.strictEqual(P.vaultPad('../x'), null);
  assert.strictEqual(P.vaultPad('a/../../x'), null);
  assert.strictEqual(P.vaultPad('javascript:alert(1)'), null);
  assert.strictEqual(P.vaultPad('/00_Systeem/X.md'), '00_Systeem/X');
  assert.strictEqual(P.bronVan('zie [x](javascript:alert(1))'), null, 'alleen https of / als link');
});

test('standen: zetten, wissen, correctietekst alleen Gedaan en Klopt niet, snoeien', function () {
  const r = P.punten(NEP, DAG, { bestaat: BESTAAT }).punten;
  const m = { versie: 1, edities: {} }, sl = P.editieSleutel('briefing', DAG), t0 = Date.parse('2026-11-22T08:00:00Z');
  assert.strictEqual(P.zetStand(m, sl, r[0], 'gedaan', t0), null);
  P.zetStand(m, sl, r[1], 'later', t0);
  P.zetStand(m, sl, r[2], 'klopt_niet', t0);
  P.zetStand(m, sl, r[3], 'gedaan', t0);
  P.zetStand(m, sl, r[4], 'later', t0);
  assert.deepStrictEqual(P.standenVan(m, sl), { [r[0].id]: 'gedaan', [r[1].id]: 'later', [r[2].id]: 'klopt_niet', [r[3].id]: 'gedaan', [r[4].id]: 'later' });
  const t = P.correctieTekst(m, sl, DAG);
  assert.match(t, /Klopt niet[^\n]*\n- het nepcontract voor de schuur tekenen/);
  assert.match(t, /Gedaan[^\n]*\n- Om 10:00 koffie met de buren\.\n- Nepvereniging: de ledenlijst is binnen\./);
  assert.ok(!/Proefconcept/.test(t), 'Later gaat niet door');
  assert.strictEqual(P.zetStand(m, sl, r[3], null, t0), 'gedaan');
  assert.ok(!(r[3].id in P.standenVan(m, sl)));
  P.zetStand(m, sl, r[0], null, t0); P.zetStand(m, sl, r[2], null, t0);
  assert.strictEqual(P.correctieTekst(m, sl, DAG), '', 'niets door te geven = lege tekst');
  m.edities['briefing:2026-10-01'] = { punten: {} };
  P.snoei(m, t0, 14);
  assert.ok(!m.edities['briefing:2026-10-01'] && m.edities[sl]);
  assert.strictEqual(P.volgendeDag('2026-12-31'), '2027-01-01');
  assert.strictEqual(P.volgendeDag('2026-03-28'), '2026-03-29');
});

test('MOET 1: punten uit het geldblok zijn aan te tikken maar gaan nooit mee naar de briefing van morgen', function () {
  const T = NEP.replace('VRAAG AAN DAVID', '**💶 Geld deze maand**\n• Nepabonnement kost nu € 99 meer.\n\nVRAAG AAN DAVID');
  const r = P.punten(T, DAG, { bestaat: BESTAAT }).punten;
  const g = r[r.length - 1];
  assert.strictEqual(g.niet_door, true);
  assert.ok(!r[0].niet_door);
  const m = { versie: 1, edities: {} }, sl = P.editieSleutel('briefing', DAG);
  P.zetStand(m, sl, g, 'klopt_niet', Date.now());
  assert.deepStrictEqual(P.standenVan(m, sl), { [g.id]: 'klopt_niet' });
  assert.ok(!JSON.stringify(m).includes('99'), 'bedrag niet eens bewaard');
  assert.strictEqual(P.correctieTekst(m, sl, DAG), '');
  P.zetStand(m, sl, r[0], 'gedaan', Date.now());
  assert.ok(!/99|Nepabonnement/.test(P.correctieTekst(m, sl, DAG)));
});

test('wv5330: actiepunten met stand, en welke dicht zijn omdat de lijstregel dicht is', function () {
  const T = ['**Vandaag**', '• Beslis uiterlijk donderdag of jullie bij Nepzeker blijven (€ 211,40 per maand); niets doen is blijven.', '• Vraag je oom hoe het met de nepkat gaat.',
    '', '**Goed om te weten**', '• Het nepkarton wordt opgehaald.', '', '**Later**', '• vr 4-12: Teken het nepcontract voor de fietsenstalling.'].join('\n');
  const m = P.punten(T, DAG, { bestaat: BESTAAT }), a = P.actiePunten(m, { [m.punten[1].id]: 'gedaan' });
  assert.deepStrictEqual(a.map(function (p) { return [p.rubriek, p.stand]; }), [['Vandaag', null], ['Vandaag', 'gedaan'], ['Later', null]]);
  const rij = P.lijstRegelTekst({ regel: '2. Premiebrief binnen (Nepzeker, 16-11): € 211,40 per maand voor 5 personen; eigen… (deadline Privé, uiterlijk 31-12)' });
  assert.ok(!/deadline/.test(rij) && /^Premiebrief/.test(rij));
  const uit = function (d, o) { return P.dichtPunten(a, d, o || []).map(function (p) { return p.rubriek; }); };
  assert.deepStrictEqual(uit([rij]), ['Vandaag']);
  assert.deepStrictEqual(uit([rij], [rij]), [], 'een even goede open regel houdt het punt open');
  assert.deepStrictEqual(uit(['Betaal Nepzeker € 211,40']), [], 'andere handeling');
  assert.deepStrictEqual(uit(['Premiebrief Nepzeker € 99,00 per maand']), [], 'ander bedrag');
  assert.deepStrictEqual(uit(['Vraag je oom hoe het met de nepkat gaat']), [], 'heeft al een stand');
  assert.deepStrictEqual(uit(['Teken het nepcontract voor de fietsenstalling']), ['Later']);
});

test('briefing zonder bolletjes: geen punten (de app toont dan de tekst zoals altijd)', function () {
  const r = P.punten('**🌅 Ochtendbericht**\n\nRustige dag, niets bijzonders.', DAG);
  assert.strictEqual(r.punten.length, 0);
});

test('server.js: route, glijdroute, punten bij het laden, correctierij met teruglezen, één keten', function () {
  const s = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(s, /route === 'POST \/app\/briefing\/punt'\) return appBriefingPuntRoute\(req, res, a, d\)/);
  assert.match(s, /APP_GLIJD_ROUTES\.add\('POST \/app\/briefing\/punt'\)/);
  assert.match(s, /b\.p = appBriefingPuntenVan\(b\.tekst, b\.dag\)/);
  assert.match(s, /const \{ stem, tekst, p, laatst, \.\.\.kaal \} = b;/);
  assert.match(s, /ochtendBufferZet\('briefing_correctie', BP\.volgendeDag\(dag\)/);   // wv3881: de ene bufferschrijver
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'app-nieuws.js'), 'utf8'), /rij na het schrijven niet teruggelezen/);
  assert.match(s, /appBriefingPuntKeten = deze\.catch/);
});

// wv3940 (3C46): Gambia-weekreview als blok onder het zaterdagse ochtendbericht. Verzonnen namen en inhoud.
const ZAT = '2026-11-28';
const GAMBIA = NEP.replace('VRAAG AAN DAVID', [
  '**🇬🇲 Gambia-weekreview**',
  '🇬🇲 Gambia-weekreview (week t/m 2026-11-28)',
  '• **Nepcontact Een** — 4 berichten (NL 3, GM 1): vraagt hoe het gaat. 💰 Verzoek: D 1.500 voor nepschoolboeken — past bij het patroon. 👉 Advies: vriendelijk antwoorden.',
  '• **Nepgroep Twee** — 2 berichten: foto van een nepvergadering. 👉 Advies: niets nodig.',
  'Totaal: rustige week.',
  '',
  'VRAAG AAN DAVID'].join('\n'));

test('wv3940: bolletjes onder de Gambia-kop zijn Gambia-punten met de naam; andere punten niet', function () {
  const r = P.punten(GAMBIA, ZAT, { bestaat: BESTAAT }).punten;
  const g = r.filter(function (x) { return x.gambia; });
  assert.strictEqual(g.length, 2);
  assert.deepStrictEqual(g.map(function (x) { return x.gambia.contact; }), ['Nepcontact Een', 'Nepgroep Twee']);
  assert.ok(r.slice(0, 5).every(function (x) { return !x.gambia; }));
  assert.ok(/1\.500/.test(g[0].tekst), 'de volledige tekst blijft zichtbaar (niets afgeschermd)');
  // Codex MOET 2: zonder vette naam geen naam uit vrije tekst; tik bewaart dan niets van de tekst en geeft niets door
  const z = P.punten('**🇬🇲 Gambia-weekreview**\n• Nepfatou heeft nepkoorts en vraagt 1500 — 1 bericht', ZAT).punten[0];
  assert.strictEqual(z.gambia.contact, '');
  const mz = { versie: 1, edities: {} }, slz = P.editieSleutel('briefing', ZAT);
  P.zetStand(mz, slz, z, 'laat_rusten', Date.now());
  assert.ok(!/nepkoorts|1500/.test(JSON.stringify(mz)));
  assert.strictEqual(P.correctieTekst(mz, slz, ZAT), '');
  assert.deepStrictEqual(P.rustLopend(mz, ZAT), []);
  P.zetStand(mz, slz, z, 'gedaan', Date.now());
  assert.strictEqual(P.correctieTekst(mz, slz, ZAT), '');
});

test('wv3949 (3C99): antwoord achter ✍️ wordt een kopieerblok, niet dubbel in de tekst en nooit in opslag of correctierij', function () {
  const blok = '**🇬🇲 Gambia-weekreview**\nSteunbord: Nepcontact Een — nepschoolgeld doorlopend.\n' +
    '• **Nepcontact Een** — 2 berichten: vraagt hoe het gaat. 👉 Advies: kort groeten. ✍️ `Hello my brother, all good here. Greetings to the family!`\n' +
    '• **Nepgroep Twee** — 1 bericht. 👉 Advies: niets nodig.';
  const r = P.punten(blok, ZAT).punten;
  assert.strictEqual(r.length, 2, 'de steunbordregel is geen punt');
  assert.strictEqual(r[0].gambia.antwoord, 'Hello my brother, all good here. Greetings to the family!');
  assert.ok(!/Hello my brother|✍️/.test(r[0].tekst)); assert.ok(/Advies: kort groeten\.$/.test(r[0].tekst));
  assert.strictEqual(r[1].gambia.antwoord, undefined);
  const m = { versie: 1, edities: {} }, sl = P.editieSleutel('briefing', ZAT);
  P.zetStand(m, sl, r[0], 'laat_rusten', Date.now()); P.zetStand(m, sl, r[1], 'gedaan', Date.now());
  assert.ok(!/Hello|brother/.test(JSON.stringify(m)) && !/Hello|brother/.test(P.correctieTekst(m, sl, ZAT)));
  // zonder backticks of buiten het Gambia-blok: niets
  assert.strictEqual(P.punten('**🇬🇲 Gambia-weekreview**\n• **X Y** — advies ✍️ Hello', ZAT).punten[0].gambia.antwoord, undefined);
  assert.strictEqual(P.punten('**Agenda**\n• overleg ✍️ `Hello`', ZAT).punten[0].gambia, undefined);
});

test('wv3940: Gambia-punten alleen met naam in opslag en correctierij; Laat rusten 6 dagen (t/m vrijdag)', function () {
  const r = P.punten(GAMBIA, ZAT, { bestaat: BESTAAT }).punten;
  const g = r.filter(function (x) { return x.gambia; });
  const m = { versie: 1, edities: {} }, sl = P.editieSleutel('briefing', ZAT), t0 = Date.parse('2026-11-28T08:00:00Z');
  P.zetStand(m, sl, g[0], 'laat_rusten', t0);
  P.zetStand(m, sl, g[1], 'gedaan', t0);
  assert.deepStrictEqual(P.standenVan(m, sl), { [g[0].id]: 'laat_rusten', [g[1].id]: 'gedaan' });
  assert.ok(!/1\.500|schoolboeken|vergadering/.test(JSON.stringify(m)), 'geen inhoud bewaard, alleen de naam');
  const t = P.correctieTekst(m, sl, ZAT);
  assert.match(t, /afgehandeld[^\n]*\n- Nepgroep Twee/);
  assert.match(t, /laat rusten[^\n]*\n- Nepcontact Een \(t\/m 2026-12-04\)/);
  assert.ok(!/1\.500|schoolboeken/.test(t));
  // de dagen erna: geen eigen tikken, wel lopend tot en met de briefing van vrijdag 4-12 (correctierij van do 3-12)
  assert.deepStrictEqual(P.rustLopend(m, '2026-12-03'), [{ contact: 'Nepcontact Een', tot: '2026-12-04' }]);
  assert.match(P.correctieTekst(m, P.editieSleutel('briefing', '2026-12-01'), '2026-12-01'), /Nepcontact Een/);
  assert.deepStrictEqual(P.rustLopend(m, '2026-12-04'), [], 'de briefing van zaterdag 5-12 kent hem niet meer (nieuwe review)');
  assert.strictEqual(P.correctieTekst(m, P.editieSleutel('briefing', '2026-12-04'), '2026-12-04'), '');
  assert.deepStrictEqual(P.rustLopend(m, '2026-11-27'), [], 'niet vóór de tik');
  P.zetStand(m, sl, g[0], null, t0);
  assert.deepStrictEqual(P.rustLopend(m, '2026-12-01'), [], 'weer open = niet meer rusten');
});

test('wv3940: server.js weigert Laat rusten buiten Gambia, telt het voor de correctierij en heeft de nachtketenstap', function () {
  const s = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(s, /stand === 'laat_rusten' && !punt\.gambia\) return appWeiger\(res, 400/);
  assert.match(s, /x === 'klopt_niet' \|\| x === 'laat_rusten'/);
  assert.match(s, /naam: 'briefing-rust', start_na: \[6, 45\][^\n]*appBriefingRustStap\(ctx\)/);
  assert.match(s, /BP\.rustLopend\(appBriefingPuntenLees\(\), gisteren\)/);
});

// wv4260: de databank eist titel 3..90 en waarom <= 400; een te lange briefingvraag gaf geen kaart (25..27-11). Toetsdata verzonnen.
test('kaartVanVraag: titel <= 90 met ?, waarom <= 400, volle vraag vooraan bij inkorten', () => {
  const lang = 'Zal ik de nepafspraak bij de proefgarage in je Werk-agenda zetten, vrijdag 11-12 van 14:00 tot 17:45 in Proefstad?';
  const geen = 'Zal ik op de proefrekening nakijken of de nepaangifte over oktober van € 1.234 al helemaal betaald is?';
  const uitlegLang = 'Lange uitleg met veel woorden. '.repeat(40);
  const gevallen = [lang, geen, 'a'.repeat(84) + ' abcde?', 'a'.repeat(85) + ' abcde?', 'b'.repeat(200) + '?', 'Zal ik het doen?', 'c'.repeat(89) + '?'];
  for (const v of gevallen) {
    for (const u of ['Korte uitleg van genoeg tekens.', uitlegLang]) {
      const k = P.kaartVanVraag(v, u);
      assert.ok(k.titel.length >= 3 && k.titel.length <= P.KAART_TITEL_MAX, 'titel ' + k.titel.length + ': ' + k.titel);
      assert.ok(/\?$/.test(k.titel), 'titel zonder ?: ' + k.titel);
      assert.ok(k.waarom.length <= P.KAART_WAAROM_MAX, 'waarom ' + k.waarom.length);
      assert.strictEqual(k.kort, v.length > 90);
      if (k.kort) assert.ok(k.waarom.indexOf(v) === 0 || v.length > 360, 'volle vraag vooraan');
      else assert.strictEqual(k.titel, v);
    }
  }
  assert.strictEqual(P.kaartVanVraag(lang, 'x'.repeat(30)).titel, 'Zal ik de nepafspraak bij de proefgarage in je Werk-agenda zetten?');
  assert.ok(/ al…\?$/.test(P.kaartVanVraag(geen, 'x'.repeat(30)).titel), 'woordgrens');
  assert.ok(/…$/.test(P.kaartVanVraag(lang, uitlegLang).waarom), 'uitleg ingekort met …');
  // samen met autovragen: een vraag van 300 tekens + uitleg van 900 past daarna altijd
  const av = P.autovragen('```socev-autovragen\n' + JSON.stringify([{ punt: 'x', vraag: 'd'.repeat(400) + '?', uitleg: 'e '.repeat(600), gevoelig: '-' }]) + '\n```');
  assert.strictEqual(av.vragen.length, 0);   // na slice(0,300) geen ? meer aan het eind: valt al in autovragen weg (bestaand gedrag)
});

test('wv5186: alGevraagd herkent een al beantwoorde vraag, ook anders gezegd, en laat een andere zaak door', () => {
  const vel = 'Zal ik het vel met de 16-jaar-kaartjes 4 keer in kleur op A4 printen op de praktijkprinter?';
  assert.strictEqual(P.alGevraagd(vel, ['Zal ik iets anders uitzoeken?', vel]), vel);
  for (const v of ['Zal ik de 16-jaar-kaartjes voor Daan printen?', 'Zal ik het vel kaartjes 4 keer op de praktijk printen?']) assert.strictEqual(P.alGevraagd(v, [vel]), vel, v);
  const nee = [
    ['Zal ik een mail aan Proefzeker klaarzetten over het verzuim?', 'Zal ik een mail aan Proefzeker klaarzetten om de naam op de polissen te laten aanpassen?'],
    ['Zal ik een mail aan Proefzeker klaarzetten over de naam op de polissen?', 'Zal ik een mail aan Voorbeeldnet klaarzetten over de naam op de polissen?'],
    ['Zal ik de proefborrel van vr 8-1 in je agenda zetten met locatie?', 'Zal ik de proefborrel van vr 11-12 in je agenda zetten met locatie?'],
    ['Zal ik de proefborrel van 8 januari met locatie noteren?', 'Zal ik de proefborrel van 11 december met locatie noteren?'],
    ['Zal ik voor Groenhouten de folder printen in kleur?', 'Zal ik voor Tolgaarde de folder printen in kleur?'],
    ['Zal ik uitzoeken hoe het zit?', 'Zal ik uitzoeken waar het is?']
  ];
  nee.forEach((x) => { assert.strictEqual(P.alGevraagd(x[0], [x[1]]), null, x[0]); assert.strictEqual(P.alGevraagd(x[1], [x[0]]), null, x[1]); });
  assert.strictEqual(P.alGevraagd('Zal ik de proefborrel van 8 januari met locatie noteren?', ['Zal ik de proefborrel van vr 8-1 met locatie noteren?']) !== null, true, 'zelfde datum in twee schrijfwijzen');
  assert.strictEqual(P.alGevraagd(vel, null), null);
  assert.strictEqual(P.alGevraagd('', [vel]), null);
});

test('wv5186: briefingAutovragenZet slaat een beantwoorde vraag over, houdt de nummers, en vraagt gewoon als lezen mislukt', async () => {
  const gezet = [], log = [], fouten = [];
  const maakDeel = (eerder) => require('../server-delen/onderweg-briefing.js')({
    podMap: require('path').join(__dirname, '..'), require: require, BP: P, APP_BRIEFING_PUNT_ID: /^p/, appStaat: { tellers: {} }, telStaat: {}, nu: () => 'nu',
    appRolOk: async () => true, appBriefingVaultBestaat: () => false, appVjPunten: async () => [], appSbRpc: async (n, a) => { gezet.push(a.p.sleutel + '|' + a.p.titel); return { sleutel: a.p.sleutel }; },
    logError: (w) => fouten.push(w), schrijfLog: (r) => log.push(r), velden: (o) => JSON.stringify(o), appYmd: () => DAG, appBriefingLaad: async () => null, briefingVragenEerder: eerder
  });
  const v = (t) => ({ punt: 'x', vraag: t, uitleg: 'Uitleg bij de proefvraag.', gevoelig: '-' });
  const av = { vragen: [v('Zal ik het proefvel met kaartjes printen?'), v('Zal ik de proefgarage bellen over de keuring?')], fouten: [] };
  const r = await maakDeel(async () => ['Zal ik het proefvel met kaartjes printen?']).briefingAutovragenZet(av, 'tekst', DAG);
  assert.deepStrictEqual(gezet, ['briefing-' + DAG + '-2|Zal ik de proefgarage bellen over de keuring?']);
  assert.strictEqual(r.gezet, 1); assert.strictEqual(r.herhaald, 1);
  assert.ok(/"herhaald":1/.test(log.join('')));
  gezet.length = 0;
  const r2 = await maakDeel(async () => { throw new Error('databank'); }).briefingAutovragenZet(av, 'tekst', DAG);
  assert.strictEqual(r2.gezet, 2); assert.strictEqual(r2.herhaald, 0); assert.strictEqual(fouten[0], 'briefing-autovragen');
});

test('wv5302: een punt dat David liet vallen is ook een antwoord, ook met de naam in de tweede naamval', () => {
  const vr = 'Zal ik het addendum voor Proefelles 40 uur opmaken, klaar om te tekenen?', regel = 'Zet Proefelle per 1-1 op 40 uur: addendum en bericht aan Voorbeeldloon.';
  assert.strictEqual(P.alGevraagd(vr, [regel]), regel);
  assert.strictEqual(P.alGevraagd(vr, ['Zet Anderssen per 1-1 op 40 uur: addendum en bericht aan Voorbeeldloon.']), null, 'andere persoon');
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  const f = src.slice(src.indexOf('async function briefingVragenEerder'), src.indexOf('async function afgevinktSmal'));
  assert.ok(/lijstje-laten-vallen/.test(f) && /ochtendbericht-klopt-niet/.test(f) && /afgevinkt\.haal/.test(f), 'de bron van de poort leest ook wat David liet vallen');
});

test('wv5302: agendavraag — datum uit de vraag en de afspraak die er al staat', () => {
  const D = '2026-12-13';
  assert.strictEqual(P.vraagDatum('Zal ik Proeffest van vrijdag 20 augustus 2027 in je privé-agenda zetten?', D), '2027-08-20');
  assert.strictEqual(P.vraagDatum('Zal ik de borrel van vr 8-1 in je agenda zetten?', D), '2027-01-08');
  assert.strictEqual(P.vraagDatum('Zal ik de borrel van 8-1-2028 in je agenda zetten?', D), '2028-01-08');
  assert.strictEqual(P.vraagDatum('Zal ik het gesprek vanavond in je agenda zetten?', D), D);
  assert.strictEqual(P.vraagDatum('Zal ik het gesprek morgen in je agenda zetten?', D), '2026-12-14');
  assert.strictEqual(P.vraagDatum('Zal ik de borrel in je agenda zetten?', D), null);
  assert.strictEqual(P.vraagDatum('Zal ik de borrel van 31-2 in je agenda zetten?', D), null);
  const ev = [{ kalender: 'Schapies', titel: 'Proeffest 2027', start: '2027-08-20', hele_dag: true }, { kalender: 'David', titel: 'Iemand is jarig', start: '2027-08-20', hele_dag: true }, { kalender: 'David', titel: 'Proeffest 2027 - Ticket', start: '2027-08-20T10:00:00+02:00', hele_dag: false }];
  const v = 'Zal ik Proeffest van vrijdag 20 augustus 2027 in je privé-agenda zetten?';
  assert.strictEqual(P.agendaStaatAl(v, ev), 'Let op: die dag staat "Proeffest 2027 - Ticket" (10:00) al in je agenda.');
  assert.strictEqual(P.agendaStaatAl(v, [ev[1]]), null);
  assert.strictEqual(P.agendaStaatAl(v, null), null);
});

test('wv5302: de agendavraag krijgt de regel in de uitleg; geen agenda te lezen = de vraag zoals hij was', async () => {
  const kaarten = [], gevraagd = [];
  const deel = (agenda) => require('../server-delen/onderweg-briefing.js')({
    podMap: require('path').join(__dirname, '..'), require: require, BP: P, APP_BRIEFING_PUNT_ID: /^p/, appStaat: { tellers: {} }, telStaat: {}, nu: () => 'nu',
    appRolOk: async () => true, appBriefingVaultBestaat: () => false, appVjPunten: async () => [], appSbRpc: async (n, a) => { kaarten.push(a.p); return { sleutel: a.p.sleutel }; },
    logError: () => {}, schrijfLog: () => {}, velden: (o) => JSON.stringify(o), appYmd: () => DAG, appBriefingLaad: async () => null, briefingVragenEerder: async () => [], briefingAgendaDag: agenda
  });
  const av = { vragen: [{ punt: 'x', vraag: 'Zal ik Proeffest van 20-8 in je agenda zetten?', uitleg: 'Uitleg bij de proefvraag.', gevoelig: 'agenda' }, { punt: 'y', vraag: 'Zal ik de proefgarage van 20-8 bellen?', uitleg: 'Uitleg bij de tweede.', gevoelig: '-' }], fouten: [] };
  await deel(async (d) => { gevraagd.push(d); return [{ kalender: 'Gezin', titel: 'Proeffest', start: d, hele_dag: true }]; }).briefingAutovragenZet(av, 'tekst', DAG);
  assert.strictEqual(gevraagd.length, 1);
  assert.strictEqual(kaarten[0].waarom, 'Let op: die dag staat "Proeffest" al in de gezinsagenda. Uitleg bij de proefvraag.');
  assert.strictEqual(kaarten[1].waarom, 'Uitleg bij de tweede.');
  kaarten.length = 0;
  await deel(async () => { throw new Error('luik'); }).briefingAutovragenZet(av, 'tekst', DAG);
  assert.strictEqual(kaarten[0].waarom, 'Uitleg bij de proefvraag.');
});

test('server: briefingAutovragenZet gebruikt kaartVanVraag en slaat niet-briefingkaarten over', () => {
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  const f = src.slice(src.indexOf('async function briefingAutovragenZet'), src.indexOf('const TEL_GESPREK_PER_UUR'));
  assert.ok(/BP\.kaartVanVraag\(v\.vraag, uitleg\)/.test(f) && /titel: kt\.titel, waarom: kt\.waarom/.test(f));
  assert.ok(/const b = appVjBriefing\(p\);\s*\n\s*if \(!b\) continue;/.test(f), 'null-kaart overslaan');
});

test('wv4080: gesprek kort een te lang tekst- of puntstuk in (één stemaanroep), vraagstuk niet', () => {
  const zin = 'Proefactie nummer zoveel bij de proefstichting moet nog worden nagekeken. ';
  const lijst = '**✅ Je acties van vandaag (99)**\n' + Array.from({ length: 70 }, (_, i) => (i + 1) + '. ' + zin).join('\n');
  const tekst = '**🌅 Ochtendbericht**\n\nWeer: droog.\n\n**De drie van vandaag**\n• ' + zin.repeat(12) + '\n• Kort proefpunt over de garage.\n\n' + lijst + '\n\n**Slot**\n\n' + zin.repeat(20);
  const m = P.punten(tekst, DAG, { bestaat: () => true });
  const uitleg = 'Uitleg bij de proefvraag die lang is. '.repeat(31).trim();   // ± 1170 tekens (server: hooguit 900 + vraag 600)
  const vraag = 'Zal ik de proefgarage morgen om tien uur bellen over de keuring van de proefauto?';
  const st = P.gesprek(m, [{ n: 1, punt_id: null, vraag: vraag, uitleg: uitleg }], { kaart: () => ({ id: 1 }) });
  const lang = st.filter((s) => s.soort !== 'vraag' && /De rest staat in de app/.test(s.spreek));
  assert.ok(lang.length >= 1, 'lange lijst in de toetsdata');
  lang.forEach((s) => {
    assert.ok(s.spreek.length <= P.GESPREK_STUK_MAX, 'hooguit ' + P.GESPREK_STUK_MAX + ' tekens: ' + s.spreek.length);
    assert.ok(/[^\d\s][.!?…] De rest staat in de app\.$/.test(s.spreek), 'op een regel- of zinsgrens, niet na een lijstnummer: ' + s.spreek.slice(-60));
  });
  const kort = st.find((s) => /Kort proefpunt/.test(s.spreek));
  assert.ok(kort && !/De rest staat/.test(kort.spreek), 'kort stuk ongemoeid');
  const vr = st.find((s) => s.soort === 'vraag');
  assert.ok(vr && vr.spreek.length > P.GESPREK_STUK_MAX && vr.spreek.endsWith(vraag), 'vraagstuk heel, de vraag aan het eind');
  // stem = hash van de ingekorte tekst (anders maakt de pod een andere wav dan de telefoon vraagt)
  const crypto = require('crypto');
  st.forEach((s) => assert.strictEqual(s.stem, crypto.createHash('sha256').update(s.spreek).digest('hex').slice(0, 12)));
  // zonder zinsgrens: woordgrens
  const w = P.gesprekKort('woord '.repeat(400));
  assert.ok(w.length <= P.GESPREK_STUK_MAX && /woord De rest staat in de app\.$/.test(w), w.slice(-40));
  assert.strictEqual(P.gesprekKort('kort'), 'kort');
});

// wv4158 (3C154, David Ja 25-11-2026): Later op een kernpunt (De drie van vandaag, Ook vandaag, Nieuw sinds vanochtend) schuift door naar
// morgen; Later elders niet. Alle toetsdata verzonnen.
const KERN = [
  '**🌅 Ochtendbericht**',
  '**Goedemorgen David, woensdag 2 december**',
  '**De drie van vandaag**',
  '• Bel de nepverhuurder over de schuur. ([[20_Prive/Buren]])',
  '• Teken het nepcontract voor de fietsenstalling.',
  '• Kies een nepcadeau voor de buurman.',
  '**Ook vandaag**',
  '• Stuur de nepfoto naar de vereniging.',
  '**Groenhouten**',
  '• Het nepoverleg is verzet naar donderdag.',
  '**🌅 Ochtendbericht, aanvulling**',
  '**Nieuw sinds vanochtend**',
  '• De nepbakker belde terug.',
].join('\n');
test('wv4158: kernpunten krijgen kern; Later op een kernpunt gaat als Doorgeschoven door, Later elders niet', function () {
  const p = P.punten(KERN, DAG, { bestaat: BESTAAT }).punten;
  assert.deepStrictEqual(p.map(function (x) { return !!x.kern; }), [true, true, true, true, false, true]);
  assert.ok(P.isKernRubriek('De drie van vandaag') && P.isKernRubriek('Ook vandaag') && !P.isKernRubriek('Groenhouten') && !P.isKernRubriek('Ook vandaag nog dit'));
  const m = { versie: 1, edities: {} }, sl = P.editieSleutel('briefing', DAG), t0 = Date.parse('2026-11-22T17:00:00Z');
  P.zetStand(m, sl, p[0], 'gedaan', t0);
  P.zetStand(m, sl, p[1], 'later', t0);
  P.zetStand(m, sl, p[3], 'later', t0 + 1000);
  P.zetStand(m, sl, p[4], 'later', t0);   // geen kernpunt
  assert.strictEqual(m.edities[sl].punten[p[1].id].door, true);
  assert.ok(!('door' in m.edities[sl].punten[p[4].id]));
  const t = P.correctieTekst(m, sl, DAG);
  assert.match(t, /Doorgeschoven naar vandaag[^\n]*\n- Teken het nepcontract voor de fietsenstalling\.\n- Stuur de nepfoto naar de vereniging\./);
  assert.ok(!/nepoverleg/.test(t), 'Later buiten de kern gaat niet door');
  assert.ok(t.indexOf('Doorgeschoven') < t.indexOf('Gedaan (niet meer'), 'doorgeschoven vóór Gedaan');
  // Gedaan na Later: niet meer doorgeschoven
  P.zetStand(m, sl, p[1], 'gedaan', t0 + 2000);
  assert.ok(!('door' in m.edities[sl].punten[p[1].id]));
  assert.ok(!/fietsenstalling\.\n- Stuur/.test(P.correctieTekst(m, sl, DAG)));
  // alleen Later buiten de kern = niets door te geven
  const m2 = { versie: 1, edities: {} };
  P.zetStand(m2, sl, p[4], 'later', t0);
  assert.strictEqual(P.correctieTekst(m2, sl, DAG), '');
  // MOET 2: geen grens van vijf; alles gaat door, de oudste tik eerst
  const m3 = { versie: 1, edities: {} };
  for (let i = 0; i < 7; i++) P.zetStand(m3, sl, { id: 'p00000000000' + i, tekst: 'Nepklus ' + i, kern: true }, 'later', t0 + (7 - i) * 1000);
  const t3 = P.correctieTekst(m3, sl, DAG);
  assert.strictEqual((t3.match(/^- Nepklus/gm) || []).length, 7);
  assert.match(t3, /- Nepklus 6\n[\s\S]*- Nepklus 0$/);
});
test('wv4158: metDoor zet Van gisteren vóór De drie van vandaag; blijft doorschuiven tot een andere tik (MOET 1)', function () {
  const D1 = '2026-11-22', D2 = '2026-11-23', D3 = '2026-11-24';
  const m = { versie: 1, edities: {} }, t0 = Date.parse('2026-11-22T17:00:00Z');
  const p1 = P.punten(KERN, D1, {}).punten;
  P.zetStand(m, P.editieSleutel('briefing', D1), p1[1], 'later', t0);   // Teken het nepcontract
  P.zetStand(m, P.editieSleutel('briefing', D1), p1[3], 'later', t0 + 1);   // Stuur de nepfoto
  P.zetStand(m, P.editieSleutel('briefing', D1), p1[4], 'later', t0);   // geen kern
  const door = P.doorVan(m, D2);
  assert.deepStrictEqual(door.map(function (x) { return x.tekst; }), ['Teken het nepcontract voor de fietsenstalling.', 'Stuur de nepfoto naar de vereniging.']);
  const BER2 = KERN.replace('Teken het nepcontract voor de fietsenstalling.', 'Nep: bel de loodgieter.');
  const mod = P.metDoor(P.punten(BER2, D2, {}), door, D2);
  const md = mod.blokken.map(function (b) { return b.md != null ? 'MD:' + b.md.split('\n').filter(Boolean).join('|') : 'P:' + b.punt.rubriek + ':' + b.punt.tekst.slice(0, 12); });
  assert.deepStrictEqual(md.slice(0, 4), ['MD:**🌅 Ochtendbericht**|**Goedemorgen David, woensdag 2 december**', 'MD:**Van gisteren**', 'P:Van gisteren:Teken het ne', 'MD:**De drie van vandaag**']);
  assert.strictEqual(mod.punten[0].kern, true);
  assert.strictEqual(mod.punten[0].id, P.puntId(D2, 'Teken het nepcontract voor de fietsenstalling.'));
  // dezelfde tekst staat al in het bericht (de nepfoto): niet nog eens
  assert.strictEqual(mod.punten.filter(function (p) { return /nepfoto/.test(p.tekst); }).length, 1);
  // geen kernkop in het bericht: helemaal bovenaan
  const kaal = P.metDoor(P.punten('**Groenhouten**\n• Nepregel.', D2, {}), door, D2);
  assert.strictEqual(kaal.blokken[0].md, '**Van gisteren**');
  // D2: David tikt niets → op D3 staan ze er nog; Gedaan op D2 → weg
  assert.strictEqual(P.doorVan(m, D3).length, 2);
  P.zetStand(m, P.editieSleutel('briefing', D2), mod.punten[0], 'gedaan', t0 + 86400000);
  assert.deepStrictEqual(P.doorVan(m, D3).map(function (x) { return x.tekst; }), ['Stuur de nepfoto naar de vereniging.']);
  // nog eens Later op het Van gisteren-punt: blijft (het is een kernpunt)
  P.zetStand(m, P.editieSleutel('briefing', D2), mod.punten[0], 'later', t0 + 86400001);
  assert.strictEqual(P.doorVan(m, D3).length, 2);
  // na DOOR_DAGEN valt hij af
  assert.strictEqual(P.doorVan(m, '2026-12-05').length, 0);
  // de correctierij van D2 noemt ook wat al sinds D1 doorschuift
  assert.match(P.correctieTekst(m, P.editieSleutel('briefing', D2), D2), /Doorgeschoven[^\n]*\n- Stuur de nepfoto naar de vereniging\.\n- Teken het nepcontract/);
  assert.strictEqual(P.metDoor(null, door, D2), null);
});
test('wv4158: server.js telt Later op een kernpunt mee voor de rij van morgen', function () {
  const s = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(s, /x === 'later' && !!punt\.kern\)/);
  assert.match(s, /let door = BP\.doorVan\(appBriefingPuntenLees\(\), dag\);/);
  assert.match(s, /door = BP\.zonderDicht\(door, appBriefingDicht\.rijen\)/);
  assert.match(s, /p = BP\.metDoor\(p, door, dag\)/);
});
test('wv4868: Van gisteren toetst eerst of het actiepunt al dicht is (afgerond/genegeerd, op of na de eerste Later)', function () {
  const D1 = '2026-11-22', D2 = '2026-11-23', D3 = '2026-11-24';
  const m = { versie: 1, edities: {} }, t0 = Date.parse('2026-11-22T17:00:00Z');
  const p1 = P.punten(KERN, D1, {}).punten;
  P.zetStand(m, P.editieSleutel('briefing', D1), p1[1], 'later', t0);   // Teken het nepcontract
  P.zetStand(m, P.editieSleutel('briefing', D1), p1[3], 'later', t0 + 1);   // Stuur de nepfoto
  const door = P.doorVan(m, D3);
  assert.strictEqual(door.length, 2);
  // geen rijen of n8n niet te lezen: alles blijft staan
  assert.strictEqual(P.zonderDicht(door, null), door);
  assert.strictEqual(P.zonderDicht(door, []), door);
  // zelfde tekst, afgerond op D2 (na de eerste Later): weg
  const r1 = [{ actie: 'Teken het nepcontract voor de fietsenstalling.', status: 'afgerond', laatst_gecheckt: D2, updatedAt: D2 + 'T09:18:20.286Z' }];
  assert.deepStrictEqual(P.zonderDicht(door, r1).map(function (x) { return x.tekst; }), ['Stuur de nepfoto naar de vereniging.']);
  // andere bewoording van dezelfde actie (Laten vallen) telt ook; open telt niet
  const r2 = [{ actie: 'Stuur de nepfoto van de vereniging door.', status: 'genegeerd', laatst_gecheckt: D2 }];
  assert.deepStrictEqual(P.zonderDicht(door, r2).map(function (x) { return x.tekst; }), ['Teken het nepcontract voor de fietsenstalling.']);
  assert.strictEqual(P.zonderDicht(door, [{ actie: r1[0].actie, status: 'open', laatst_gecheckt: D2 }]).length, 2);
  // dicht vóór de eerste Later (een oudere gelijkende actie): blijft staan
  assert.strictEqual(P.zonderDicht(door, [{ actie: r1[0].actie, status: 'afgerond', laatst_gecheckt: '2026-11-20' }]).length, 2);
  // zonder laatst_gecheckt telt updatedAt; zonder bruikbare datum niets
  assert.strictEqual(P.zonderDicht(door, [{ actie: r1[0].actie, status: 'afgerond', laatst_gecheckt: '', updatedAt: D2 + 'T01:00:00Z' }]).length, 1);
  assert.strictEqual(P.zonderDicht(door, [{ actie: r1[0].actie, status: 'afgerond' }]).length, 2);
  // een ander actiepunt met één gedeeld woord haalt niets weg
  assert.strictEqual(P.zonderDicht(door, [{ actie: 'Kies met de buren een bedrag voor het nepcontract.', status: 'afgerond', laatst_gecheckt: D2 }]).length, 2);
  // metDoor met de gefilterde lijst: alleen wat open is komt onder Van gisteren
  const mod = P.metDoor(P.punten('**Groenhouten**\n• Nepregel.', D3, {}), P.zonderDicht(door, r1), D3);
  assert.deepStrictEqual(mod.punten.filter(function (p) { return p.rubriek === 'Van gisteren'; }).map(function (p) { return p.tekst; }), ['Stuur de nepfoto naar de vereniging.']);
});

// wv4961: laterDicht — een Later-punt dat in de Actie-Bewaker al dicht is valt weg; geld wordt één regel. Verzonnen tekst.
const LD_DAG = '2026-12-02';
const LD_TEKST = [
  '**Vandaag**', '• Antwoord nepbakker Zwaan op zijn vraag over de broodjes.', '',
  '**Later**',
  '• do 31-12: Holding: nepheffing van € 1.250 betalen, mogelijk al rond: je tikte Gedaan in je lijstje op ma 23-11. (gezien wo 2-12 07:01 in Todoist)',
  '• zo 31-1: Holding: loonheffing december (€ 830) betalen.',
  '• Buurman Zwaan vroeg op 28-11 naar je plannen voor het tuinfeest en wacht nog op antwoord. ([[20_Prive/Buren]])',
  '• Nepkliniek: de inkoopfactuur van Drukkerij Proef moet naar de boekhouding van Zwaan.',
  '• vr 11-12: Nepschool: sportdag, gymschoenen mee.', '',
  '**Ter info**', '• Neef was jarig.',
].join('\n');
const ldRij = function (actie, o) { return Object.assign({ actie: actie, status: 'afgerond', laatst_gecheckt: '2026-11-28', entiteit: 'Privé' }, o || {}); };
const ldLater = function (t) { return P.punten(t, LD_DAG, {}).punten.filter(function (p) { return p.rubriek === 'Later'; }).map(function (p) { return p.tekst; }); };
test('wv4961: Later zonder wat al dicht is; geld wordt één regel; de rest blijft', function () {
  const rijen = [
    ldRij('Laat de nepheffing van € 1.250 vóór do 31-12 overboeken.', { laatst_gecheckt: '2026-11-23' }),
    ldRij('Betaal de loonheffing over november (€ 830); de aangifte is verzonden.'),   // andere maand
    ldRij('Antwoord Zwaan op zijn vraag naar de plannen voor het tuinfeest.'),
    ldRij('Beantwoord Zwaan: hoort de inkoopfactuur van Drukkerij Proef bij de Nepkliniek?'),   // gaat over een andere handeling
  ];
  const x = P.laterDicht(LD_TEKST, rijen, LD_DAG, {});
  assert.strictEqual(x.weg.length, 1); assert.ok(/tuinfeest/.test(x.weg[0]));
  assert.strictEqual(x.geld.length, 1);
  assert.strictEqual(x.tekst.split('\n').filter(function (r) { return /^Afschrijving nog niet gezien: /.test(r); }).join('|'),
    'Afschrijving nog niet gezien: do 31-12: Holding: nepheffing van € 1.250 betalen (op gedaan sinds ma 23-11).');
  const l = ldLater(x.tekst);
  assert.deepStrictEqual(l.map(function (t) { return t.slice(0, 12); }), ['zo 31-1: Hol', 'Nepkliniek: ', 'vr 11-12: Ne']);
  // de ids van wat blijft zijn gelijk; Vandaag en Ter info blijven staan
  const id = function (t) { return P.punten(t, LD_DAG, {}).punten.map(function (p) { return p.id; }); };
  const voor = id(LD_TEKST); assert.ok(id(x.tekst).every(function (i) { return voor.indexOf(i) >= 0; }));
  assert.strictEqual(id(x.tekst).length, voor.length - 2);
  // klein telt wat er blijft
  assert.strictEqual(P.klein(LD_TEKST, { dag: LD_DAG }).verder.later, 5);
  assert.strictEqual(P.klein(x.tekst, { dag: LD_DAG }).verder.later, 3);
});
test('wv4961: twijfel = het Later-punt blijft staan', function () {
  const feest = 'Antwoord Zwaan op zijn vraag naar de plannen voor het tuinfeest.';
  const gelijk = function (rijen, dag, st) { const x = P.laterDicht(LD_TEKST, rijen, dag || LD_DAG, st || {}); assert.strictEqual(x.tekst, LD_TEKST); };
  gelijk(null); gelijk([]);
  gelijk([ldRij(feest, { status: 'open' })]);
  gelijk([ldRij(feest), ldRij(feest, { status: 'gemeld' })]);   // staat ook nog open
  gelijk([ldRij(feest, { laatst_gecheckt: '2026-11-10' })]);   // te lang geleden dicht
  gelijk([ldRij(feest, { laatst_gecheckt: '2026-12-03' })]);   // later dicht dan dit bericht
  gelijk([ldRij(feest, { laatst_gecheckt: '', updatedAt: '' })]);
  gelijk([ldRij('Antwoord Zwaan over de schutting.')]);
  // David tikte er zelf op: blijft zichtbaar met zijn tik
  const p = P.punten(LD_TEKST, LD_DAG, {}).punten.find(function (q) { return /tuinfeest/.test(q.tekst); }), st = {}; st[p.id] = 'later';
  gelijk([ldRij(feest)], LD_DAG, st);
  // vervolgregel onder het bolletje: niet aankomen
  const v = '**Later**\n• Antwoord Zwaan over de plannen voor het tuinfeest.\n  Hij belt vrijdag.';
  assert.strictEqual(P.laterDicht(v, [ldRij(feest)], LD_DAG, {}).tekst, v);
  // zelfde stuk naar iemand anders
  const j = '**Later**\n• Stuur de definitieve planning voor het tuinfeest naar Jansen.';
  assert.strictEqual(P.laterDicht(j, [ldRij('Stuur de definitieve planning voor het tuinfeest naar Zwaan.')], LD_DAG, {}).tekst, j);
  assert.strictEqual(P.laterDicht(j, [ldRij('Stuur de definitieve planning voor het tuinfeest naar Jansen.')], LD_DAG, {}).weg.length, 1);
  const j2 = '**Later**\n• Stuur de planning voor het tuinfeest naar Jansen en Pieters.';
  assert.strictEqual(P.laterDicht(j2, [ldRij('Stuur de planning voor het tuinfeest naar Jansen en Zwaan.')], LD_DAG, {}).tekst, j2);
  // de mail nakijken is niet de mail versturen
  assert.strictEqual(P.laterDicht(j, [ldRij('Controleer de mail met de definitieve planning voor het tuinfeest van Jansen.')], LD_DAG, {}).tekst, j);
  // andere praktijk, ander kenmerk
  const w = '**Later**\n• Tolgaarde: stuur het nepformulier 1234567 naar de nepverzekeraar.';
  assert.strictEqual(P.laterDicht(w, [ldRij('Stuur het nepformulier naar de nepverzekeraar.', { entiteit: 'Groenhouten' })], LD_DAG, {}).tekst, w);
  assert.strictEqual(P.laterDicht(w, [ldRij('Stuur het nepformulier 7654321 naar de nepverzekeraar.', { entiteit: 'Tolgaarde' })], LD_DAG, {}).tekst, w);
  assert.strictEqual(P.laterDicht(w, [ldRij('Stuur het nepformulier naar de nepverzekeraar.', { entiteit: 'Tolgaarde' })], LD_DAG, {}).weg.length, 1);
});
test('wv4961: geld met een termijn binnen twee dagen blijft een punt, ook na Gedaan', function () {
  const r = [ldRij('Laat de nepheffing van € 1.250 vóór do 31-12 overboeken.', { laatst_gecheckt: '2026-12-09' })];
  const t = '**Later**\n• do 31-12: Holding: nepheffing van € 1.250 betalen.\n• Neppunt.';
  assert.strictEqual(P.laterDicht(t, r, '2026-12-29', {}).tekst, t);
  assert.strictEqual(P.laterDicht(t, r, '2027-01-04', {}).tekst, t);   // verstreken: blijft ook
  const f = '**Later**\n• do 31-12: betaal factuur 1234 van Nepbakker (€ 80).';
  const fr = function (n) { return [ldRij('Betaal factuur ' + n + ' van Nepbakker (€ 80).')]; };
  assert.strictEqual(P.laterDicht(f, fr('5678'), LD_DAG, {}).tekst, f);   // zelfde bedrag, andere factuur
  assert.strictEqual(P.laterDicht(f, fr('1234'), LD_DAG, {}).geld.length, 1);
  // zelfde bedrag en soort spullen, andere leverancier (geen factuurnummer); en alleen algemene betaalwoorden
  const h = '**Later**\n• Betaal de factuur van Nepbakker voor kantoorartikelen (€ 80).';
  assert.strictEqual(P.laterDicht(h, [ldRij('Betaal de factuur van Proefslager voor kantoorartikelen (€ 80).')], LD_DAG, {}).tekst, h);
  assert.strictEqual(P.laterDicht(h, [ldRij('Betaal de factuur van € 80.')], LD_DAG, {}).tekst, h);
  assert.strictEqual(P.laterDicht(h, [ldRij('Laat de factuur van Nepbakker (€ 80) overmaken.')], LD_DAG, {}).geld.length, 1);
  assert.strictEqual(P.laterDicht(t, r, '2026-12-28', {}).geld.length, 1);   // 19 dagen na Gedaan: de regel blijft
  assert.strictEqual(P.punten(P.laterDicht(t, r, '2026-12-28', {}).tekst, '2026-12-28', {}).punten.length, 1);
});

// ── wv4514: twee takken (Vandaag / Later / Ter info / Socev zelf). Verzonnen tekst. ──
const TAKKEN = [
  '**🌅 Ochtendbericht**', '', 'Weer: droog, 5 °C.', '',
  '**Goedemorgen David, woensdag 2 december**', '',
  '**Vandaag**',
  '• Nepbakker: bestelling vóór morgen doorgeven (gezien wo 2-12 07:01 in Todoist) ([[20_Prive/Buren]])',
  '• Proefclub wacht vandaag op je antwoord, zie [[10_Werk/Bakker|de bakker]] voor de rest.',
  '', '❓ Je vraag van vandaag: Zal ik de proef bewaren? *(Ja/Nee onderaan)*', '',
  '**✅ Je acties van vandaag (2)**', '1. Verzonnen actie een', '2. Verzonnen actie twee', '',
  '**Later**', '• vr 11-12: Nepschool: sportdag, gymschoenen mee.', '• Proefvereniging: kies een cadeau.', '',
  '**Ter info**', '_Werk_', '• Nepkliniek: de nieuwe printer is besteld (Promedico gezien di 1-12 14:03).', '_Privé_', '• Neef was jarig.', '',
  '**Socev zelf**', '• Eén proefmail kwam niet in je inbox.', '',
  'VRAAG AAN DAVID: Zal ik de proef bewaren?',
].join('\n');
test('wv4514: staartjes uit de getoonde tekst, peilzin in gezien, id uit de volle tekst', function () {
  const r = P.punten(TAKKEN, DAG, { bestaat: BESTAAT });
  const a = r.punten[0];
  assert.strictEqual(a.tekst, 'Nepbakker: bestelling vóór morgen doorgeven');
  assert.strictEqual(a.gezien, 'gezien wo 2-12 07:01 in Todoist');
  assert.deepStrictEqual(a.bron, { soort: 'pagina', pad: '20_Prive/Buren', naam: 'Buren' });
  assert.strictEqual(a.id, P.puntId(DAG, '• Nepbakker: bestelling vóór morgen doorgeven (gezien wo 2-12 07:01 in Todoist) ([[20_Prive/Buren]])'.replace(/^• /, '')));
  assert.strictEqual(r.punten[1].tekst, 'Proefclub wacht vandaag op je antwoord, zie de bakker voor de rest.');
  const pk = r.punten.find(function (p) { return /printer/.test(p.tekst); });
  assert.strictEqual(pk.tekst, 'Nepkliniek: de nieuwe printer is besteld.');
  assert.strictEqual(pk.gezien, 'Promedico gezien di 1-12 14:03');
});
test('wv4514: kop Vandaag = kernkop (Later schuift door); Later / Ter info / Socev zelf niet', function () {
  const r = P.punten(TAKKEN, DAG, { bestaat: BESTAAT });
  assert.deepStrictEqual(r.punten.map(function (p) { return !!p.kern; }), [true, true, false, false, false, false, false]);
  assert.deepStrictEqual(r.punten.map(function (p) { return p.rubriek; }), ['Vandaag', 'Vandaag', 'Later', 'Later', 'Ter info', 'Ter info', 'Socev zelf']);
  const m = P.metDoor(r, [{ tekst: 'Oud doorgeschoven proefpunt', sinds: '2026-11-21' }], DAG);
  const i = m.blokken.findIndex(function (b) { return b.md === '**Van gisteren**'; }), v = m.blokken.findIndex(function (b) { return b.md && /^\*\*Vandaag\*\*/m.test(b.md); });
  assert.ok(i >= 0 && v > i, 'Van gisteren vóór Vandaag');
});
test('wv4514: gesprek (Onderweg) leest alleen Vandaag + telling; vraag bij een punt in een tak gaat mee', function () {
  const r = P.punten(TAKKEN, DAG, { bestaat: BESTAAT });
  const later = r.punten.find(function (p) { return /cadeau/.test(p.tekst); });
  const s = P.gesprek(r, [{ punt_id: later.id, vraag: 'Zal ik er een kiezen?', uitleg: 'Verzonnen uitleg.', kaart_id: 'k1' }], { kaart: function () { return { id: 'k1' }; } });
  const alles = s.map(function (x) { return x.spreek; }).join(' | ');
  assert.ok(/Nepbakker/.test(alles) && /Proefclub/.test(alles), alles);
  assert.ok(!/sportdag|printer|jarig|proefmail/.test(alles), 'Later/Ter info/Socev zelf niet hardop: ' + alles);
  assert.ok(/Op je lijstje staan vandaag 2 acties\./.test(alles), 'acties als telling');
  assert.ok(!/Verzonnen actie een/.test(alles));
  const tel = s.findIndex(function (x) { return /^Verder staan in de app: 2 dingen voor later en 2 berichtjes ter info\.$/.test(x.spreek); });
  const vr = s.findIndex(function (x) { return x.soort === 'vraag'; });
  assert.ok(tel > 0 && vr > tel, 'telling na de punten, vraag erna: ' + tel + ' ' + vr);
  // oude krant: geen takken = alles zoals vroeger
  const oud = P.gesprek(P.punten(NEP, DAG, { bestaat: BESTAAT }), [], {});
  assert.ok(oud.some(function (x) { return /Nepvereniging/.test(x.spreek); }) && !oud.some(function (x) { return /Verder staan in de app/.test(x.spreek); }));
});
test('wv4514: server.js voorvertoning + delen herkennen Vandaag, aanvulling staat nooit alleen', function () {
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  const knip = function (naam) { const a = src.indexOf('function ' + naam + '('); let d = 0, i = src.indexOf('{', a); for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) break; } return src.slice(a, i + 1); };
  const vm = require('vm'), ctx = { APP_BRIEFING_REGELS: 4, appKort: function (s, n) { return String(s).slice(0, n); }, appYmd: function (ms) { return new Date(ms).toISOString().slice(0, 10); },
    BRIEFING_VROEG_RE: /De rest van je ochtendbericht volgt om 07:00\./ };
  vm.createContext(ctx);
  vm.runInContext([knip('appBriefingTekst'), knip('appBriefingPlat'), knip('appBriefingVorm'), knip('appBriefingIsBericht'), knip('appBriefingDelen')].join('\n') + '\nthis.V = appBriefingVorm; this.D = appBriefingDelen;', ctx);
  const b = ctx.V({ job_id: 'a', t: '2026-12-02T06:00:00Z', antwoord: TAKKEN });
  assert.strictEqual(JSON.stringify(b.regels.slice(0, 3)), JSON.stringify(['• Nepbakker: bestelling vóór morgen doorgeven', '• Proefclub wacht vandaag op je antwoord, zie de bakker voor de rest.', '❓ Je vraag van vandaag: Zal ik de proef bewaren? *(Ja/Nee onderaan)*']));
  const x = function (id, t, a) { return { soort: 'socev', bron: 'briefing', klasse: 'normaal', job_id: id, t: t, antwoord: a }; };
  const vroeg = x('aaaaaaaaaaaaaaaa', '2026-12-02T04:30:00Z', '**Goedemorgen**\n\n**Vandaag**\n• a\n\n*De rest van je ochtendbericht volgt om 07:00.*');
  const aanv = x('bbbbbbbbbbbbbbbb', '2026-12-02T06:03:00Z', '**🌅 Ochtendbericht, aanvulling**\n\n**Vandaag**\n• toch een kop\n\n**Later**\n• b');
  const vol = x('cccccccccccccccc', '2026-12-02T06:03:00Z', TAKKEN);
  assert.strictEqual(ctx.D([vroeg, aanv]).length, 2, 'aanvulling met kop Vandaag blijft bij de vroege versie');
  assert.strictEqual(ctx.D([vroeg, vol]).length, 1, 'volledig bericht met eigen Vandaag staat alleen');
});

// wv4506: actiepunten van het ochtendbericht voor de Actie-Bewaker (route /smal/briefing-acties). Toetsdata verzonnen.
test('wv4506: actiesVoorWachter — Vandaag + Later, niet Ter info/Socev zelf/Gambia; tikken; in_lijst', function () {
  const T = [
    '**Goedemorgen David, donderdag 3 december**', '',
    '**Vandaag**',
    '• Breng de nepschoenendoos vandaag naar de proefschool (gezien do 3-12 06:18 in Todoist)',
    '• Bel de nepbakker over de taartbestelling ([[20_Prive/Bakker]])', '',
    '**Later**',
    '• vr 11-12: declareer de nepuren van 2026 via het proefportaal ([[10_Werk/Portaal]])',
    '• Neplid vroeg naar jullie plannen voor de proefavond. Je hebt nog niet geantwoord.', '',
    '**Ter info**', '_Werk_',
    '• De nepvereniging heeft een nieuwe voorzitter.', '',
    '**Socev zelf**',
    '• Drie nepmails kwamen niet in je inbox.', '',
    '**🇬🇲 Gambia-weekreview**',
    '• **Nepcontact**: appte over de proefschool.',
  ].join('\n');
  const m = P.punten(T, '2026-12-03', {});
  const ids = {}; m.punten.forEach(function (p) { ids[p.tekst.slice(0, 12)] = p.id; });
  const lijst = [{ titel: 'Nepuren 2026 declareren in het proefportaal', regel: '12. Nepuren 2026 declareren in het proefportaal (deadline Werk, uiterlijk 11-12)' }];
  const st = {}; st[ids['Bel de nepba']] = 'gedaan';
  const a = P.actiesVoorWachter(m, '2026-12-03', st, lijst);
  assert.deepStrictEqual(a.map(function (x) { return x.rubriek; }), ['Vandaag', 'Later', 'Later'], 'Vandaag + Later, zonder Ter info, Socev zelf, Gambia en het Gedaan-punt');
  assert.strictEqual(a[0].tekst, 'Breng de nepschoenendoos vandaag naar de proefschool', 'peilzin weg');
  assert.strictEqual(a[0].in_lijst, false);
  assert.strictEqual(a[1].in_lijst, true, 'lijkt op een regel van het lijstje');
  assert.strictEqual(a[1].bron, '10_Werk/Portaal');
  assert.strictEqual(a[2].in_lijst, false);
  assert.strictEqual(a[2].bron, null);
  assert.strictEqual(a[1].datum, '2026-12-11', 'datum vooraan (vaste code)');
  assert.strictEqual(a[1].volgende_check, '2026-12-11', 'hooguit 7 dagen na de nachtrun (4-12 + 7)');
  assert.strictEqual(a[0].datum, null);
  assert.strictEqual(a[0].volgende_check, '2026-12-11');
  const kort = P.actiesVoorWachter(P.punten('**Later**\n• za 5-12: neppakket ophalen bij de proefwinkel\n• di 1-12: nepformulier invullen voor de proefclub', '2026-12-03', {}), '2026-12-03', null, null);
  assert.deepStrictEqual(kort.map(function (x) { return [x.datum, x.volgende_check]; }), [['2026-12-05', '2026-12-06'], ['2026-12-01', '2026-12-05']], 'dag na de datum; verstreken = de nacht erna');
  assert.strictEqual(P.actiesVoorWachter(m, '2026-12-03', null, null).length, 4, 'zonder tikken en lijst: alle vier, niets in_lijst');
  assert.ok(P.actiesVoorWachter(m, '2026-12-03', null, null).every(function (x) { return x.in_lijst === false; }));
  // twee woorden gelijk maar minder dan de helft van het kortste: geen treffer
  assert.strictEqual(P.actieLijkt(P.actieWoorden('proefportaal nepuren aaaa bbbb cccc dddd'), P.actieWoorden('proefportaal nepuren eeee ffff gggg hhhh')), false);
});

test('wv4506: server.js — route briefing-acties alleen met de beurtpas van de Actie-Bewaker; opruimfilter', function () {
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /'actie-bewaker': \[[^\]]*'briefing-acties'/);
  assert.match(src, /SMAL_ALLEEN_PAS = new Set\(\[[^\]]*'briefing-acties'/);
  assert.match(src, /'briefing-acties': \d+/);
  const knip = function (naam) { const a = src.indexOf('function ' + naam + '('); let d = 0, i = src.indexOf('{', a); for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) break; } return src.slice(a, i + 1); };
  const vm = require('vm'), ctx = { APP_PORTIE_OPRUIM_DAGEN: 14 };
  vm.createContext(ctx);
  vm.runInContext([knip('appYmdPlus'), knip('appPortieOpruimFilter')].join('\n') + '\nthis.F = appPortieOpruimFilter;', ctx);
  const f = JSON.parse(JSON.stringify(ctx.F('2026-12-17')));
  assert.deepStrictEqual(f, { type: 'and', filters: [{ columnName: 'week', condition: 'eq', value: true }, { columnName: 'keuze', condition: 'eq', value: null },
    { columnName: 'status', condition: 'eq', value: 'verlopen' }, { columnName: 'datum', condition: 'lt', value: '2026-12-03' }] });
});
test('wv4938: een doorgeschoven punt bij een voorbij moment schuift niet meer door; termijnen en herkomstdatums blijven', function () {
  const D1 = '2026-12-14', D2 = '2026-12-21';
  const m = { versie: 1, edities: {} }, t0 = Date.parse('2026-12-14T18:00:00Z');
  const sl = P.editieSleutel('briefing', D1);
  P.zetStand(m, sl, { id: 'p000000000a1', tekst: 'Reserveer de tafel voor het nepdiner zo 20-12 in Nepstad.', kern: true }, 'later', t0);
  P.zetStand(m, sl, { id: 'p000000000a2', tekst: 'Betaal de nepfactuur van het restaurant vóór 18-12.', kern: true }, 'later', t0 + 1);
  P.zetStand(m, sl, { id: 'p000000000a3', tekst: 'Reserveer de tafel voor het nepdiner zo 27-12.', kern: true }, 'later', t0 + 2);
  P.zetStand(m, sl, { id: 'p000000000a4', tekst: 'Bel de nepbuurman terug over de afspraak (hij belde ma 14-12).', kern: true }, 'later', t0 + 3);
  assert.deepStrictEqual(P.doorVan(m, '2026-12-19').length, 4);   // vóór het diner: alles staat er nog
  assert.deepStrictEqual(P.doorVan(m, D2).map(function (x) { return x.tekst; }),
    ['Betaal de nepfactuur van het restaurant vóór 18-12.', 'Reserveer de tafel voor het nepdiner zo 27-12.', 'Bel de nepbuurman terug over de afspraak (hij belde ma 14-12).']);
  assert.doesNotMatch(P.correctieTekst(m, P.editieSleutel('briefing', '2026-12-20'), '2026-12-20'), /zo 20-12 in Nepstad/);
  assert.strictEqual(P.voorbij('Neem het nepcadeau mee naar het feest op za 19-12.', D2), true);
  assert.strictEqual(P.voorbij('Nepweekend za 19 t/m ma 21-12: tafel reserveren', D2), false);
  assert.strictEqual(P.voorbij('Reserveer vandaag 21-12 een tafel.', D2), false);
  assert.strictEqual(P.voorbij('Stuur de nepfoto naar de vereniging.', D2), false);
  assert.strictEqual(P.voorbij('Nepkerstdiner 2-1 reserveren', D2), false);
  assert.strictEqual(P.voorbij('Boek het nephotel voor de reis op 2026-12-19.', D2), true);
  assert.strictEqual(P.voorbij('Meld je aan voor het nepwebinar van 15-12, uiterlijk 10-12.', D2), false);
  assert.strictEqual(P.voorbij('Boek het nephotel voor de vakantie op 01-07.', D2), false);   // Codex r1 MOET 2: jaar niet zeker
  assert.strictEqual(P.voorbij('Boek het nephotel voor de vakantie op 01-07-2026.', D2), true);
  assert.strictEqual(P.voorbij('Bel de nepbuurman terug over de afspraak (hij belde ma 2026-12-14).', '2026-12-21'), false);   // Codex r3 MOET 2
  assert.strictEqual(P.voorbij('Vraag restitutie voor de geannuleerde nepvlucht op 20-12-2026.', D2), false);   // Codex r5 MOET 1
  assert.strictEqual(P.voorbij('Reserveer het nepdiner 20-12, verplaatst naar 22/12.', D2), false);   // Codex r6 MOET 1
  assert.strictEqual(P.voorbij('Reserveer het nepdiner voor 23 december.', D2), false);
  assert.strictEqual(P.voorbij('Reserveer het nepdiner 20-12 of 22-12-26.', D2), false);   // Codex r7
  assert.strictEqual(P.voorbij('Controleer het neprooster voor de kerstvakantie op 20-12-2026.', D2), false);   // Codex r2 MOET 2
});
