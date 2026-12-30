'use strict';
// Toets wv5214: het snelle antwoord in het gesprek (snel-mensen, snel-feit, snel-bronnen, snel-midden, snel-zoek). Alle namen, adressen en nummers zijn verzonnen.
// Kruisproef: haal in snel-feit.js de regel "collega zonder" weg, of in snel-mensen.js de praktijkadressen: dan rood.
const test = require('node:test'), assert = require('node:assert'), M = require('../snel-mensen.js'), F = require('../snel-feit.js'), MI = require('../snel-midden.js'), ZK = require('../snel-zoek.js');
const VANDAAG = '2027-03-10', NU = Date.parse('2027-03-10T12:00:00+01:00');   // een woensdag
const inf = (id, voor, tv, achter, o) => ({ employeeId: id, _bedrijf: 'b1', info: [{ createdAt: '2025-01-01', period: { year: 2025, period: 1 }, basicInfo: { firstName: voor, prefix: tv, lastName: achter }, birthInfo: { birthDate: (o && o.geb) || '1990-04-05T00:00:00Z' }, contactInfo: { privateMobilePhone: o && o.tel, privateEmail: o && o.mail } }] });
const adr = (id, l) => ({ employeeId: id, addresses: l.map((x) => ({ type: 'homeAddress', street: x[0], houseNumber: x[1], postalCode: x[2], city: x[3], period: { year: x[4] || 2025, period: 1 }, createdAt: '2025-01-01' })) });
const dv = (a, b, f) => ({ dienstverband: [{ startDate: a, endDate: b || null }], functie: [{ description: f || 'Doktersassistente', createdAt: '2025-01-01' }], rooster: [{ startDate: '2025-01-01', weekuren: 25.5, dagen1: [8.5, 0, 8.5, 0, 8.5, 0, 0], dagen2: [8.5, 0, 8.5, 0, 8.5, 0, 0] }] });
const nmbrs = (code, info, adressen, historie) => M.nmbrsMensen({ bedrijven: { b1: code }, info, adressen, historie, namen: {} });
const TG = nmbrs('TG', [inf('1', 'Fenna', 'van', 'Dorsten', { tel: '06-11111111', mail: 'fenna@voorbeeld.nl' }), inf('2', 'Joris', null, 'Plas', { geb: '1985-03-10T00:00:00Z' }), inf('3', 'Oda', null, 'Weg', { tel: '0611111119' })],
  [adr('1', [['Eikenlaan', '1', '1234 AB', 'Proefstad']]), adr('2', [['Oude Steeg', '2', '2345 BC', 'Oudstad', 2020], ['Nieuwe Steeg', '3', '3456 CD', 'Nieuwstad', 2026]]), adr('3', [['Verre Weg', '9', '9999 ZZ', 'Verstad']])],
  { 1: dv('2025-02-01'), 2: dv('2024-01-01', null, 'POH-S'), 3: dv('2020-01-01', '2024-06-30') });
const GH = nmbrs('GH', [inf('4', 'Fenna', null, 'Krol', { geb: '1979-01-02T00:00:00Z', tel: '0622222222', mail: 'krol@voorbeeld.nl' })], [adr('4', [['Beukenlaan', '7', '4567 DE', 'Anderstad']])], { 4: dv('2023-05-01', null, 'POH-S') });
const c = (naam, o) => Object.assign({ weergavenaam: naam, groepen: [], telefoons_e164: [], emails_plat: [], adressen: [] }, o);
const CONTACTEN = [c('Fenna van Dorsten', { adressen: [{ label: 'HOME', straat: '3 Praktijkplein', volledig: '3 Praktijkplein\nNL' }], telefoons_e164: ['+31611111111'] }), c('Fenna Krol (HAP)', { telefoon_primair: '+31622222222' }), c('Fenna Losman', { telefoon_primair: '+31633333333' }),
  c('Wim Bekende', { groepen: ['Friends'], telefoon_primair: '+31644444444', adressen: [{ label: 'HOME', straat: 'Dijk 5', postcode: '5678 EF', plaats: 'Dijkstad' }] }), c('Piet (co-ass 08-2020)', { telefoon_primair: '+31655555555' }), c('Joris Plas', { telefoon_primair: '+31666666666' })];
const team = [{ naam: 'Fenna van Dorsten', sleutel: 'fenna', groep: 'assistent', functie: 'doktersassistente' }, { naam: 'Joris Plas', sleutel: 'joris', groep: 'poh', functie: 'POH-S' }];
const lijst = (o) => M.maakLijst(Object.assign({ nmbrs: TG.concat(GH), team, contacten: CONTACTEN, vandaag: VANDAAG, praktijkadressen: ['Praktijkplein 3'] }, o));
const DAGEN = (dag) => ({ dagen: [{ datum: dag, zeker: [0, 6].indexOf(new Date(dag + 'T12:00:00Z').getUTCDay()) < 0, gezien_op: '2027-03-10T06:00:00Z', groepen: [{ groep: 'Assistentes', mensen: [{ naam: 'Fenna', dagdeel: 'ochtend' }] }, { groep: 'Huisartsen', mensen: [{ naam: 'David', dagdeel: '' }] }] }], afwezig: [{ datum: dag, feest: null, mensen: [{ naam: 'Joris Plas', zin: 'heeft vakantie' }] }] });
const bron = (o) => Object.assign({ nu: () => NU, mensen: async () => ({ lijst: lijst(), op: { nmbrs: '2027-03-10' } }), team: async (d) => DAGEN(d), adresTegen: async () => false,
  diensten: async () => ({ op: NU, tot: '2027-08-01', lijst: [{ a: Date.parse('2027-03-19T22:45:00+01:00'), b: Date.parse('2027-03-20T08:00:00+01:00'), nacht: true, plek: 'Proefpost' }] }), agenda: async () => [{ titel: 'Proefoverleg maatschap', soort: 'afspraak', voor_wie: 'david', begin_datum: '2027-03-12', eind_datum: '2027-03-12', begin_tijd: '2027-03-12T09:00:00Z', eind_tijd: '2027-03-12T10:00:00Z' }],
  pakjes: async () => ({ lopend: [{ winkel: 'Proefwinkel', stand: 'onderweg', vervoerder: 'PostNL', verwacht_dag: '2027-03-11', eerste: '2027-03-09' }], aandacht: [], eerder: [] }), documenten: async () => '| Document | Nummer | Vervalt |\n|---|---|---|\n| Paspoort **Fenna Kind** | **NX1234567** | 2030-01-02 | x |\n',
  saldi: async () => [{ naam: 'Proefpot', eind: '0001', saldo: 1234.5, op: '2027-03-10T06:00:00Z' }], facturen: async () => null, verlof: async () => ({ ok: true, jaar: 2027, medewerker: 'Fenna van Dorsten', stand: { over: 40.5 }, nmbrs_op: '2027-03-10T06:00:00Z' }),
  feit: async (v) => (/proefzaak/i.test(v) ? { tekst: 'KvK-nummer: 12345678 (Proefzaak).', waarden: [{ label: 'Proefzaak', waarde: '12345678' }], bronnen: [{ naam: 'Proefzaak', updated: '2027-01-01' }] } : null) }, o);
const vraag = (v, o) => F.maak(bron(o)).vraag(v);

test('naamgenoten: allebei, met wie het is; het praktijkadres nooit als woonadres; nieuwste adres telt', async () => {
  const r = await vraag('Wat is Fenna\'s adres?');
  assert.ok(r.ok, r.reden); assert.match(r.kaal, /Eikenlaan 1, 1234 AB Proefstad/); assert.match(r.kaal, /Beukenlaan 7, 4567 DE Anderstad/); assert.doesNotMatch(r.kaal, /Praktijkplein/); assert.match(r.kaal, /doktersassistente, Tolgaarde/); assert.match(r.bron, /Nmbrs \(stand 10-3-2027\)/);
  const j = await vraag('adress Joris'); assert.match(j.kaal, /Nieuwe Steeg 3/); assert.doesNotMatch(j.kaal, /Oude Steeg/);
});
test('telefoon: contact en Nmbrs zijn één persoon; een losse naamgenoot staat erachter', async () => {
  const r = await vraag('telefoonnummer Fenna graag'); assert.ok(r.ok, r.reden); assert.equal((r.kaal.match(/06 2222 2222/g) || []).length, 1); assert.match(r.kaal, /Ook in je contacten: Fenna Losman 06 3333 3333/);
  assert.match((await vraag('Van wie is 0622222222?')).kaal, /Fenna Krol/);
});
test('twee naamgenoten bij dezelfde praktijk worden nooit één persoon; de rol hangt aan het personeelsnummer', () => {
  const l = nmbrs('TG', [inf('7', 'Fenna', null, 'Zuid', { geb: '1999-01-01T00:00:00Z' })], [adr('7', [['Zuidlaan', '8', '8888 HH', 'Zuidstad']])], { 7: dv('2026-01-01') });
  const z = M.zoek(lijst({ nmbrs: TG.concat(GH, l), team: [{ naam: 'Fenna Zuid', sleutel: 'fenna-z', functie: 'balie', nmbrs_id: '7' }, { naam: 'Fenna van Dorsten', sleutel: 'fenna', functie: 'triage' }] }), ['fenna']).kern;
  assert.equal(z.length, 3); assert.equal(z.find((p) => p.team === 'fenna-z').adres[0].w, 'Zuidlaan 8, 8888 HH Zuidstad'); assert.equal(z.find((p) => p.team === 'fenna').adres[0].w, 'Eikenlaan 1, 1234 AB Proefstad');
});
test('collega zonder het gegeven: niet stil een ander', async () => {
  const l = nmbrs('TG', [inf('5', 'Piet', null, 'Nieuw', {})], [adr('5', [['Laan', '1', '1111 AA', 'Stad']])], { 5: dv('2026-01-01') });
  const r = await vraag('telefoonnummer Piet', { mensen: async () => ({ lijst: lijst({ nmbrs: TG.concat(l) }), op: { nmbrs: VANDAAG } }) }); assert.equal(r.ok, false); assert.match(r.reden, /collega zonder/);
});
test('dossier vult het nummer aan en herkent de oude contactkaart als dezelfde persoon', async () => {
  const l = nmbrs('TG', [inf('5', 'Piet', null, 'Nieuw', {})], [], { 5: dv('2026-01-01') });
  const d = M.dossier('10_Zakelijk/Tolgaarde/Medewerkers/Piet Nieuw - triagist.md', '| Mobiel | +31 6 55555555 |\n| Adres | Pad 4, 6789 FG Padstad |\n| E-mail | piet@voorbeeld.nl |');
  const r = await vraag('telefoonnummer Piet', { mensen: async () => ({ lijst: lijst({ nmbrs: TG.concat(l), dossiers: [d] }), op: { nmbrs: VANDAAG } }) }); assert.ok(r.ok, r.reden); assert.match(r.kaal, /Piet Nieuw/); assert.doesNotMatch(r.kaal, /co-ass/);
});
test('adres alleen uit Contacten: niet als de Brain iets anders zegt', async () => {
  assert.match((await vraag('adres Wim Bekende')).kaal, /Dijk 5, 5678 EF Dijkstad/); assert.equal((await vraag('adres Wim Bekende', { adresTegen: async () => true })).ok, false);
});
test('rooster, vrij, diensten, agenda, verlof, uren', async () => {
  assert.match((await vraag('Wie werkt er morgen?')).kaal, /Donderdag 11 maart op Tolgaarde:\n- \*\*Assistentes\*\*: Fenna \(ochtend\)/); assert.match((await vraag('wie werkt er zaterdag')).kaal, /dicht/);
  assert.match((await vraag('is Joris vrijdag vrij?')).kaal, /^Ja, \*\*Joris Plas\*\* heeft vakantie/); assert.match((await vraag('Werk ik vrijdag?')).kaal, /^Ja, jij werkt/); assert.match((await vraag('Wie is er vrijdag vrij?')).kaal, /Joris Plas\*\* heeft vakantie/);
  assert.match((await vraag('wnaneer heb ik nachtdienst')).kaal, /vrijdag 19 maart van 22:45 tot zaterdag 08:00/); assert.match((await vraag('heb ik in april nog dienst?')).kaal, /geen dienst/);
  assert.match((await vraag('Wat staat er vrijdag in mijn agenda?')).kaal, /10:00–11:00 Proefoverleg maatschap/); assert.match((await vraag('Wanneer is het volgende proefoverleg?')).kaal, /Vrijdag 12 maart om 10:00/);
  assert.match((await vraag('Hoeveel verlof heeft Fenna van Dorsten nog?')).kaal, /40,5 uur/); assert.match((await vraag('hoeveel uur werkt Joris')).kaal, /25,5 uur per week\*\* \(ma, wo, vr\)/); assert.match((await vraag('Hoe oud is Joris?')).kaal, /is 42 .*vandaag jarig/);
});
test('twee collega\'s met dezelfde voornaam in het team, dicht op zondag, afspraak over middernacht', async () => {
  const twee = lijst({ team: team.concat([{ naam: 'Joris Tweede', sleutel: 'joris2', groep: 'poh' }]) });
  assert.equal((await vraag('is Joris Plas vrijdag vrij?', { mensen: async () => ({ lijst: twee, op: { nmbrs: VANDAAG } }) })).ok, false);
  assert.match((await vraag('ben ik zondag vrij?')).kaal, /^Zondag 14 maart is Tolgaarde dicht/);
  const r = await vraag('Wat staat er vrijdag in mijn agenda?', { agenda: async () => [{ titel: 'Nachtreis', soort: 'afspraak', voor_wie: 'david', begin_datum: '2027-03-11', eind_datum: '2027-03-12', begin_tijd: '2027-03-11T22:00:00Z', eind_tijd: '2027-03-12T06:00:00Z' }] });
  assert.match(r.kaal, /- Nachtreis \(11-3-2027 23:00 t\/m 12-3-2027 07:00\)/);
});
test('dagdeel, lopende nachtdienst, uit dienst op die dag', async () => {
  assert.equal((await vraag('Werkt Joris vrijdagavond?')).ok, false); assert.match((await vraag('heb ik vrijdagavond dienst?')).kaal, /geen dienst/); assert.equal((await vraag('heb ik vrijdagochtend dienst?')).ok, false); assert.doesNotMatch((await vraag('wie werkt er vrijdagmiddag')).kaal, /Fenna/); assert.match((await vraag('wie werkt er vrijdagochtend')).kaal, /Fenna/);
  assert.equal((await vraag('wie is er morgen ziek')).ok, false); assert.equal((await vraag('paspoort en rijbewijs Fenna Kind')).ok, false); assert.equal((await vraag('had ik op 1 maart dienst')).ok, false); assert.equal((await vraag('wie werkt er vanavond')).ok, false);
  assert.match((await vraag('heb ik vandaag nachtdienst?', { nu: () => Date.parse('2027-03-20T02:00:00+01:00') })).kaal, /^Ja: Vrijdag 19 maart/);
  const uit = nmbrs('GH', [inf('8', 'Kaat', null, 'Baan')], [], { 8: dv('2024-01-01', '2027-03-11') });
  assert.equal((await vraag('werkt Kaat vrijdag?', { mensen: async () => ({ lijst: lijst({ nmbrs: uit }), op: { nmbrs: VANDAAG } }) })).ok, false);
  const paar = nmbrs('TG', [inf('10', 'Lin', null, 'Een'), inf('11', 'Lin', null, 'Twee')], [], { 10: dv('2024-01-01'), 11: dv('2024-01-01') }); assert.equal(M.zoek(lijst({ nmbrs: paar, contacten: [] }), ['lin']).kern.length, 2);
});
test('contactkaart van een naamgenoot met een andere geboortedatum blijft een ander mens', () => {
  const z = M.zoek(lijst({ contacten: [c('Joris Plas', { verjaardag: '1950-01-01', telefoon_primair: '+31677777777' })] }), ['joris', 'plas']).alle; assert.equal(z.length, 2); assert.equal(z[0].tel.length, 0);
});
test('hetzelfde praktijknummer maakt van twee mensen niet één mens', () => {
  const l = nmbrs('GH', [inf('12', 'Mees', null, 'Jansma', { tel: '0334567890' })], [adr('12', [['Privéweg', '1', '1212 AB', 'Stad']])], { 12: dv('2024-01-01') });
  const z = M.zoek(lijst({ nmbrs: l, contacten: [c('Mees Pieterse', { telefoon_primair: '+31334567890' })] }), ['mees']).alle; assert.equal(z.length, 2); assert.equal(z.find((p) => p.naam === 'Mees Pieterse').adres.length, 0);
});
test('een verhuizing die nog moet ingaan telt nog niet', () => {
  const m = M.nmbrsMensen({ bedrijven: { b1: 'TG' }, info: [inf('9', 'Kaat', null, 'Baan')], adressen: [adr('9', [['Oud', '1', '1111 AA', 'Stad', 2025], ['Later', '2', '2222 BB', 'Dorp', 2028]])], historie: {}, namen: {}, vandaag: VANDAAG });
  assert.equal(m[0].adres.straat, 'Oud 1');
});
test('pakje, saldo, paspoort, KvK', async () => {
  assert.match((await vraag('waar blijft mijn pakje van Proefwinkel')).kaal, /verwacht donderdag 11 maart/); assert.match((await vraag('saldo proefpot')).kaal, /€ 1\.234,50/); assert.equal((await vraag('saldo proefpot', { saldi: async () => [{ naam: 'Proefpot', eind: '1', saldo: 1, op: '2027-03-01T00:00:00Z' }] })).ok, false);
  assert.match((await vraag('paspoortnummer Fenna Kind')).kaal, /NX1234567\*\*, geldig tot 2-1-2030/); assert.match((await vraag('id nummer Fenna Kind')).kaal, /geen ID-kaartnummer, wel het paspoort/); assert.match((await vraag('kvk proefzaak')).kaal, /12345678/); assert.equal((await vraag('kvk onbekend')).ok, false);
});
test('hoort hier niet: vervolg, oordeel, opdracht, dubbel, patiënt, andermans gegevens, ontkenning, kapotte bron', async () => {
  for (const v of ['En morgen?', 'en zijn mail?', 'Wat vind je van het adres van Fenna?', 'Zet het adres van Fenna in mijn agenda', 'Wat is het adres van Fenna en wie woont het dichtst bij?', 'Wat is het adres van mevrouw Krol?', 'telefoonnummer patient Krol', 'adres van de ouders van Joris',
    'nummer van het paspoort van Joris', 'wie is er vrijdag niet op vakantie', 'betaal de factuur van Proefwinkel', 'Bel Fenna', 'waar blijft mijn bestelling van Proefwinkel van 1 maart', 'hoeveel diensten heb ik in maart', 'mailadres van de praktijk van Wim Bekende', 'wie is er vrijdag niet vrij', 'hoeveel verlof had Fenna in 2024', 'als Fenna vrijdag niet kan wie dan', 'waarom staat Joris niet op het rooster', 'Kun je Fenna bellen?', 'wie werkt er meer uren, Joris of Fenna', 'Wie werkte er vorige week maandag?', 'heb je haar nummer', 'wachtwoord van de mail van Joris']) { const r = await vraag(v); assert.equal(r.ok, false, v + ' → ' + r.kaal); }
  assert.equal((await vraag('Wie werkt er morgen?', { team: async () => { throw new Error('dicht'); } })).ok, false); assert.equal((await vraag('Wie werkt er morgen?', { team: async (d) => { const t = DAGEN(d); t.dagen[0].zeker = false; return t; } })).ok, false);
});
test('middenweg: wie mag erin', () => {
  for (const v of ['Hoe oud is de hond?', 'data mexico 2027?', 'Er is een nieuwe omgeving. Wat is de link?', 'Wat is de premie dit jaar voor de auto?', '[AUTO] Waar komt de muziek vandaan?']) assert.ok(MI.mag(v).ok, v + ' ' + MI.mag(v).reden);
  for (const v of ['En morgen?', 'Waarom doet hij het niet?', 'Wat vind je daarvan?', 'Stuur Wim een bericht', 'Wat is de uitslag van mevrouw Krol?', 'Wat is de prijs en wie levert het?', 'Zie https://voorbeeld.nl/x', 'Kun je dit uitzoeken?', 'Is hij al klaar?', 'Bestel de sensoren', 'Moet ik dit betalen?', 'x'.repeat(200)]) assert.equal(MI.mag(v).ok, false, v);
});
test('middenweg: een eerder antwoord alleen is geen bewijs', () => {
  const B = [{ naam: 'Eerder antwoord van Socev', tekst: 'Het kost 412 euro.', zacht: true }, { naam: 'Pagina', tekst: 'Over de kosten.' }];
  assert.equal(MI.lees('Het kost 412 euro.\nBRON: 1', B, 'x', null).zeker, false); assert.equal(MI.lees('Het kost 412 euro.\nBRON: 1, 2', B, 'x', null).zeker, false); assert.ok(MI.lees('Het kost 412 euro.\nBRON: 1, 2', [B[0], { naam: 'Pagina', tekst: 'Kosten: 412.' }], 'x', null).zeker);
});
test('middenweg: alleen met bron, zonder verzonnen getal, zonder twijfel; NIET blijft niet staan', async () => {
  const B = [{ naam: 'Hond', datum: null, tekst: 'Geboren in mei 2020. Chipnummer 123456.', pad: 'a.md' }], l = (t) => MI.lees(t, B, 'Hoe oud is de hond?', null);
  assert.ok(l('De hond is geboren in **mei 2020**.\nBRON: 1').zeker); for (const t of ['NIET', 'NIET\nstaat er niet', 'De hond is van 2020.', 'De hond is van 2020.\nBRON: 9', 'De hond is van 2019.\nBRON: 1', 'Waarschijnlijk van 2020.\nBRON: 1', '']) assert.equal(l(t).zeker, false, t);
  const stroom = [], m = (uit) => MI.maak({ zoek: async () => B, natoets: null, vandaag: () => 'vandaag', model: async (s, p, o) => { assert.match(await p, /VRAAG VAN DAVID: "Hoe oud is de hond\?"/); for (let i = 5; i <= uit.length; i += 5) o.opTekst(uit.slice(0, i)); return { ok: true, tekst: uit }; } }).vraag('Hoe oud is de hond?', { opTekst: (t) => stroom.push(t) });
  const r = await m('De hond is geboren in mei 2020.\nBRON: 1'); assert.ok(r.ok); assert.match(r.tekst, /\*Bron: Hond\*/); assert.ok(stroom.length > 2 && stroom.every((x) => !/BR?O?N?:?/.test(x))); stroom.length = 0;
  assert.equal((await m('NIET, dat staat er niet in.')).ok, false); assert.equal(stroom.length, 0);
  assert.equal((await m('De hond is geboren in mei 1999 in de stad.\nBRON: 1')).ok, false); assert.ok(stroom.every((x) => !/1999/.test(x)));   // een getal dat niet klopt komt ook niet even in beeld
  const leeg = await MI.maak({ zoek: async () => [], vandaag: () => '', model: async (s, p) => { assert.equal(await p, null); return { ok: false }; } }).vraag('Hoe oud is de hond?'); assert.equal(leeg.reden, 'niets gevonden');
});
test('zoeker: de regel met het gevraagde gegeven komt mee, ook diep in een lange pagina; een bron die hangt telt niet', async () => {
  const lang = '---\ntitel: x\n---\n# Proefcentrale\n' + 'vulling\n'.repeat(300) + '## Hulp\n- Proefcentrale bellen: 0800-1234\n' + 'nog meer\n'.repeat(50);
  const z = ZK.maak({ zoekSnel: { groepen: () => [], grep: async () => ({ regels: [] }), context: () => ({ tekst: '### 10_Zakelijk/Proefcentrale.md\n1: # Proefcentrale' }), indexZoek: () => new Promise(() => {}) }, betekenis: async () => ({ rijen: [] }), mensen: async () => ({ lijst: [], op: {} }), agenda: async () => [], vandaag: () => VANDAAG, eerder: async () => [], lees: async () => lang });
  const b = await z.zoek('Wat is het nummer van de proefcentrale?'); assert.ok(b.some((x) => /0800-1234/.test(x.tekst)));
});
test('wv5246: het adres van de praktijk(en) staat vast; een woonadres blijft een woonadres', async () => {
  const p = [{ naam: 'Tolgaarde', op: 'op', adres: 'Plein 1, 1234 AB Dorp' }, { naam: 'Groenhouten', op: 'op de', adres: 'Weg 2, 1234 CD Dorp' }], m = F.maak(bron({ praktijken: () => p }));
  for (const v of ['Wat is het adres van de praktijk?', 'Waar zit de praktijk?', 'Geef de adressen van de praktijken']) assert.equal((await m.vraag(v)).kaal, 'Tolgaarde zit op Plein 1, 1234 AB Dorp.\nGroenhouten zit op de Weg 2, 1234 CD Dorp.', v);
  assert.equal((await m.vraag('Adres Groenhouten?')).kaal, 'Groenhouten zit op de Weg 2, 1234 CD Dorp.');
  assert.match((await m.vraag('Wat is het adres van Joris?')).kaal, /Nieuwe Steeg/); assert.ok(!(await m.vraag('Wat is het adres van de praktijk van Onbekend?')).ok);
});

// ── wv5382: stamgegevens (verzonnen nummers; de BSN's halen de elfproef) ──
const PAGINA = ['# Stamgegevens', '', '## Praktijkhouders Groenhouten', '', '| Persoon | Naam volgens KvK | Geboren | BSN | BIG | AGB | Mobiel | Mail praktijk | Mail privé |', '|---|---|---|---|---|---|---|---|---|',
  '| [[10_Zakelijk/Proef/Mina van der Plas\\|Mina van der Plas]] | Wilhelmina van der Plas | 01-02-1980 | 111222333 | 12345678901 | 01234567 | 06 66666601 | mina@hpgroenhouten.nl | mina@voorbeeld.nl |',
  '| Tom Berk | Thomas Berk | 3-4-1981 | 123456782 | 12345678902 | 01234568 | 06 66666602 | tom@hpgroenhouten.nl | |', '',
  '## Waarnemers', '| Persoon | BSN | BIG |', '|---|---|---|', '| Kas Fout | 123456789 | 12345678903 |'].join('\n');
const stamLijst = (o) => ({ mensen: async () => ({ lijst: lijst(Object.assign({ stam: M.stamgegevens(PAGINA) }, o)), op: { nmbrs: VANDAAG } }) });
test('elfproef en het lezen van de naslagpagina', () => {
  assert.equal(M.bsnGoed('111222333'), '111222333'); assert.equal(M.bsnGoed('123456789'), null); assert.equal(M.bsnGoed('000000000'), null); assert.equal(M.bsnGoed('1234'), null);
  const l = M.stamgegevens(PAGINA); assert.equal(l.length, 3); assert.equal(l[0].naam, 'Mina van der Plas'); assert.equal(l[0].geb, '1980-02-01'); assert.deepEqual(l[0].mail, ['mina@hpgroenhouten.nl', 'mina@voorbeeld.nl']); assert.ok(l[2].bsn.fout);
});
test('Davids eigen vraag van 30-12: meer gegevens van de praktijkhouders, met de reden erachter', async () => {
  const r = await vraag('Heb je voor mij BSN en geboortedatum en naam, mail en mobiel nummer van de 2 praktijkhouders van groenhouten? Ivm aanvraag uzi passen', stamLijst());
  assert.ok(r.ok, r.reden); for (const x of ['Wilhelmina van der Plas', '1-2-1980', '111222333', '06 6666 6601', 'mina@hpgroenhouten.nl', 'Thomas Berk', '123456782']) assert.ok(r.kaal.includes(x), x); assert.doesNotMatch(r.kaal, /12345678901/);
  assert.equal((await vraag('BSN van de 3 praktijkhouders van Groenhouten', stamLijst())).ok, false);
});
test('één gegeven, meer personen, BSN uit Nmbrs', async () => {
  const n = TG.map((x) => Object.assign({}, x, x.id === '2' ? { bsn: '111222333' } : {}));
  assert.match((await vraag('BIG-nummer Tom?', stamLijst())).kaal, /Tom Berk.*BIG \*\*12345678902\*\*/); assert.match((await vraag('bsn Joris', stamLijst({ nmbrs: n }))).kaal, /111222333/);
  const r = await vraag('bsn van Tom en Mina van der Plas', stamLijst()); assert.equal(r.mensen, 2); assert.match((await vraag('stamgegevens Tom Berk', stamLijst())).kaal, /AGB: 01234568/);
  const m = M.nmbrsMensen({ bedrijven: { b1: 'TG' }, info: [inf('9', 'Kaat', null, 'Baan')], adressen: [], historie: {}, namen: {}, prive: [{ employeeId: '9', privateInfos: [{ BSN: '123456782', createdAt: '2024' }, { BSN: '111222333', createdAt: '2025' }] }] }); assert.equal(m[0].bsn, '111222333');
});
test('twijfel = de gewone weg: ontbreekt, klopt niet, spreekt elkaar tegen, opdracht, tweede vraag', async () => {
  for (const v of ['BSN Kas Fout', 'BIG van Wim Bekende', 'BSN van mevrouw Krol', 'BSN Tom is 123456782', 'Stuur Tom het BSN van Mina', 'BSN van Tom ivm uzi en stuur hem naar Joris', 'BSN van Tom? Wat vind je?', 'BSN en nummer van Tom', 'AGB van Groenhouten', 'mail van Tom en mijn BSN', 'geen BSN van Tom'])
    assert.equal((await vraag(v, stamLijst())).ok, false, v);
  const n = TG.concat([{ id: '20', bedrijf: 'GH', naam: 'Tom Berk', geb: '1981-04-03', bsn: '111222333', tel: [], mail: [], begin: '2020-01-01', rooster: [] }]); assert.equal((await vraag('bsn Tom', stamLijst({ nmbrs: n }))).reden, 'nummer niet zeker');
});
test('naamgenoot zonder het nummer wordt genoemd; een vast nummer is nooit "mobiel"', async () => {
  const r = await vraag('BSN Tom', stamLijst({ contacten: [c('Tom Ander', { groepen: ['Friends'], telefoon_primair: '+31334567890' })] })); assert.match(r.kaal, /Niet bekend van Tom Ander/);
  assert.equal((await vraag('mobiel en mail van Tom Ander', stamLijst({ contacten: [c('Tom Ander', { groepen: ['Friends'], telefoon_primair: '+31334567890', email_primair: 'tomander@voorbeeld.nl' })] }))).ok, false);
});
test('oude Groenhouten-adressen tonen het nieuwe domein, één keer', async () => {
  const r = await vraag('mailadres Tom Berk', stamLijst({ contacten: [c('Tom Berk', { emails_plat: ['tom@hapleusden.nl'] })] })); assert.equal((r.kaal.match(/tom@/g) || []).length, 1); assert.match(r.kaal, /tom@hpgroenhouten\.nl/);
});
