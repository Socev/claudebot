'use strict';
// wv4443: OVIS HoldingLener fase 4 — nieuwe lening (plan v2 § 6). Alleen VERZONNEN gegevens.
// Toetst: een nieuwe lening staat in een eigen tabel die de startvulling nooit raakt; concept en ter tekening tellen nergens mee; nummering
// JJJJ-n per gever (ook langs de nummers in het register; een ingetrokken nummer blijft bezet); kenmerk; tekenstatus alleen vooruit (de
// databank weigert de rest); een leeg invulveld houdt het contract tegen; het contract volgt de soort partij; vervaldata zonder bedragen.
// Draaien: node --test test/holdinglener-nieuw.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));
const CT = require(path.join(path.dirname(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js')), 'holdinglener-contract.js'));
const { DatabaseSync } = require('node:sqlite');

const NU = () => new Date('2026-11-30T10:00:00Z');
function start(versie) {
  return { versie: versie || 'n1', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding', kvk: '12345678' },
    { id: 'werk', naam: 'Proef Praktijk B.V.', soort: 'eigen', positie: 'tolgaarde', kvk: '87654321' },
    { id: 'partner', naam: 'Pia Partner', soort: 'persoon' },
    { id: 'pa', naam: 'Piet Proefvader', soort: 'persoon' },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon' },
  ], leningen: [
    { id: 'hold-2026-1', naam: 'Lening 2026-1 aan praktijk', gever: 'hold', nemer: 'werk', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2026-02-01', vorm: 'geen', rente: '4' }], standen: [{ op: '2026-02-01', bedrag: '3000', bron: 'proef' }] },
    { id: 'oud', naam: 'Oude lening vriend', gever: 'ik', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'geen_contract', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen' }], standen: [{ op: '2025-01-01', bedrag: '1000', bron: 'proef' }] },
  ] };
}
const ENT = { hold: { naam: 'Proef Holding B.V.', adres: 'Proefstraat 1, 1234 AB Proefstad', plaats: 'Proefstad', kvk: '12345678', iban: 'NL91ABNA0417164300', bron: 'factuurgenerator' } };
function maak() {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-nieuw-'));
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const h = HL.maak({ map, nu: NU, entiteit: (id) => ENT[id] || null });
  return { h, map };
}
const post = (h, body) => h.app({ pad: '/app/holdinglener/nieuw', methode: 'POST', body });
const ov = (h) => h.app({ pad: '/app/holdinglener', methode: 'GET' }).body;
const pos = (o, id) => o.posities.find((p) => p.positie === id);
const GEG = {
  gever: { vorm: 'bv', naam: 'Proef Holding B.V.', adres: 'Proefstraat 1, 1234 AB Proefstad', plaats: 'Proefstad', kvk: '12345678', vertegenwoordiger: 'P. Bestuurder', iban: 'NL91ABNA0417164300' },
  nemer: { vorm: 'persoon', naam: 'Piet Proefvader', adres: 'Voorbeeldweg 2, 4321 BA Ergens', plaats: 'Ergens' },
};
const VADER = { actie: 'bewaar', gever: 'hold', nemer: 'pa', soort: 'lening', vorm: 'annuitair', bedrag: '10.000', rente: '4,5', ingang: '2026-12-01', eerste: '2027-01-01', termijnen: 60, periode_mnd: 1, doel: 'een verbouwing', gegevens: GEG };

test('een nieuwe lening als concept telt nergens mee en staat in In voorbereiding; nummer en kenmerk per gever', () => {
  const { h } = maak();
  const voor = ov(h);
  const r = post(h, VADER);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.nummer, '2026-2', 'het register heeft al 2026-1 bij deze gever');
  assert.strictEqual(r.body.kenmerk, 'HL-HOLD-2026-02');
  const na = ov(h);
  assert.strictEqual(pos(na, 'holding').te_vorderen_c, pos(voor, 'holding').te_vorderen_c, 'een concept telt niet mee');
  assert.strictEqual(na.in_voorbereiding.length, 1);
  assert.strictEqual(na.in_voorbereiding[0].staat, 'concept');
  assert.deepStrictEqual(na.in_voorbereiding[0].posities, ['holding']);
  const d = h.app({ pad: '/app/holdinglener/lening/' + r.body.lening, methode: 'GET' });
  assert.strictEqual(d.status, 200, JSON.stringify(d.body));
  assert.strictEqual(d.body.nieuw.staat, 'concept');
  assert.strictEqual(d.body.nieuw.contract_kan, true, JSON.stringify(d.body.nieuw.ontbreekt));
  assert.strictEqual(d.body.leven.alleen_proef, true);
  // tweede lening van dezelfde gever in hetzelfde jaar → 2026-3; andere gever → 2026-1
  assert.strictEqual(post(h, Object.assign({}, VADER, { bedrag: '500' })).body.nummer, '2026-3');
  assert.strictEqual(post(h, Object.assign({}, VADER, { gever: 'ik', gegevens: { gever: { naam: 'Ik Proef', adres: 'Thuis 1', plaats: 'Proefstad' }, nemer: GEG.nemer } })).body.nummer, '2026-1');
});

test('de startvulling opnieuw inlezen laat een nieuwe lening staan', () => {
  const { h, map } = maak();
  const r = post(h, VADER).body;
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start('n2')));   // andere inhoud = opnieuw inlezen
  const o = ov(h);
  assert.strictEqual(o.in_voorbereiding.length, 1);
  assert.strictEqual(o.in_voorbereiding[0].id, r.id);
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM nieuw').get().n, 1);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM lening WHERE id LIKE 'nl-%'").get().n, 0, 'nooit in de tabel lening');
  db.close();
});

test('tekenstatus: concept → ter tekening → getekend; daarna telt hij mee, vanuit beide kanten hetzelfde saldo', () => {
  const { h } = maak();
  const r = post(h, Object.assign({}, VADER, { ingang: '2026-11-15', eerste: '2026-12-15' })).body;   // al uitbetaald, eerste termijn nog niet
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'getekend' }).status, 400, 'eerst ter tekening');
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'ter_tekening' }).status, 200);
  const aanpassen = post(h, Object.assign({}, VADER, { id: r.id, bedrag: '9000' }));
  assert.strictEqual(aanpassen.status, 400, 'ter tekening ligt vast; eerst terug naar concept');
  const voor = ov(h);
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'getekend' }).status, 200);
  const na = ov(h);
  assert.strictEqual(na.in_voorbereiding.length, 0);
  const regel = pos(na, 'holding').vorderingen.find((x) => x.id === r.lening);
  assert.ok(regel, 'getekend = lopend in de positie Holding');
  assert.strictEqual(regel.saldo.bedrag_c, 1000000, 'vóór de eerste termijn staat de hele hoofdsom uit');
  assert.strictEqual(pos(na, 'holding').te_vorderen_c, pos(voor, 'holding').te_vorderen_c + 1000000);
  const d = h.app({ pad: '/app/holdinglener/lening/' + r.lening, methode: 'GET' }).body;
  assert.strictEqual(d.kanten[0].saldo.bedrag_c, d.kanten[1].saldo.bedrag_c);
  assert.strictEqual(d.schema.aantal, 60);
  assert.ok(d.verloop.some((x) => x.tekst.includes('uitbetaling')), 'de uitbetaling staat in het verloop (voor de bank-stip)');
  assert.strictEqual(d.leven.alleen_proef, false);
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'concept' }).status, 400, 'getekend ligt vast');
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'ingetrokken' }).status, 400);
  // handmatig gezien werkt ook op een nieuwe lening
  const hm = h.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: `${r.lening}:t2026-12-15`, notitie: 'contant' } });
  assert.strictEqual(hm.status, 200, JSON.stringify(hm.body));
});

test('de databank weigert verwijderen en wijzigen buiten de volgorde', () => {
  const { h, map } = maak();
  const r = post(h, VADER).body;
  post(h, { actie: 'staat', id: r.id, naar: 'ter_tekening' });
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  assert.throws(() => db.prepare('DELETE FROM nieuw WHERE id = ?').run(r.id), /blijft staan/);
  assert.throws(() => db.prepare("UPDATE nieuw SET invoer = '{}' WHERE id = ?").run(r.id), /concept/);
  db.prepare("UPDATE nieuw SET staat = 'getekend', staat_op = 'x' WHERE id = ?").run(r.id);
  assert.throws(() => db.prepare("UPDATE nieuw SET staat = 'concept' WHERE id = ?").run(r.id), /concept/);
  assert.throws(() => db.prepare("UPDATE nieuw SET nummer = '2026-9' WHERE id = ?").run(r.id), /concept/);
  db.prepare("UPDATE nieuw SET agenda = '{}' WHERE id = ?").run(r.id);   // alleen de Calendar-merk mag nog
  db.prepare("UPDATE nieuw SET stuk = 'a/b.pdf' WHERE id = ?").run(r.id);   // en één keer het getekende stuk
  assert.throws(() => db.prepare("UPDATE nieuw SET stuk = 'a/c.pdf' WHERE id = ?").run(r.id), /concept/);
  db.close();
});

test('ingetrokken: het nummer blijft bezet; een eigen nummer dat al bestaat wordt geweigerd', () => {
  const { h } = maak();
  const r = post(h, VADER).body;
  assert.strictEqual(post(h, { actie: 'staat', id: r.id, naar: 'ingetrokken' }).status, 200);
  assert.strictEqual(ov(h).in_voorbereiding.length, 0);
  assert.strictEqual(post(h, VADER).body.nummer, '2026-3', 'een ingetrokken nummer komt niet terug');
  const bezet = post(h, Object.assign({}, VADER, { nummer: '2026-1' }));
  assert.strictEqual(bezet.status, 400, 'het register heeft 2026-1 al');
  assert.match(bezet.body.fout, /al gebruikt/);
  assert.strictEqual(post(h, Object.assign({}, VADER, { nummer: '2026-7' })).body.kenmerk, 'HL-HOLD-2026-07');
});

test('een leeg invulveld houdt het contract tegen en zegt wat er ontbreekt', () => {
  const { h } = maak();
  const zonder = JSON.parse(JSON.stringify(VADER));
  delete zonder.gegevens.gever.kvk; zonder.gegevens.nemer.adres = '';
  const v = post(h, Object.assign({}, zonder, { actie: 'voorstel' })).body;
  assert.ok(v.ontbreekt.some((x) => /KvK/.test(x)) && v.ontbreekt.some((x) => /Nemer: het adres/.test(x)), JSON.stringify(v.ontbreekt));
  const r = post(h, zonder).body;
  const t = post(h, { actie: 'staat', id: r.id, naar: 'ter_tekening' });
  assert.strictEqual(t.status, 400);
  assert.match(t.body.fout, /niet compleet/);
  assert.throws(() => h.contractVan(r.id), /niet compleet/);
});

test('voorstel rekent mee: schema, betekenis, fouten; schrijft niets', () => {
  const { h, map } = maak();
  const v = post(h, Object.assign({}, VADER, { actie: 'voorstel' })).body;
  assert.strictEqual(v.schema.aantal, 60);
  assert.strictEqual(v.schema.termijn_c, 18643, 'annuïteit 10.000 / 4,5% / 60 mnd = € 186,43');
  assert.ok(v.betekenis.some((b) => /zakelijke rente/.test(b.tekst)));
  const p = post(h, { actie: 'voorstel', gever: 'ik', nemer: 'pa', vorm: 'opeisbaar', bedrag: '10000', rente: '0', ingang: '2026-12-01' }).body;
  const sch = p.betekenis.find((b) => /schenking/.test(b.tekst));
  assert.ok(sch && /€ 600 per jaar/.test(sch.tekst) && /onder de vrijstelling/.test(sch.tekst) && !sch.zeker && sch.bron, JSON.stringify(p.betekenis));
  const f = post(h, { actie: 'voorstel', gever: 'ik', nemer: 'ik', vorm: 'annuitair', bedrag: '-5', rente: '99' }).body;
  assert.ok(f.fouten.length >= 3, JSON.stringify(f.fouten));
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM nieuw').get().n, 0);
  db.close();
});

test('contract: Davids tekst per soort partij, bedrag in woorden, kenmerk, schema als bijlage, concept alleen als concept', () => {
  const { h } = maak();
  const r = post(h, VADER).body;
  const c = h.contractVan(r.id);
  assert.match(c.md, /^# LENINGSOVEREENKOMST 2026-2/);
  assert.match(c.md, /\*\*CONCEPT\*\*/);
  assert.match(c.md, /besloten vennootschap met beperkte aansprakelijkheid, statutair gevestigd te Proefstad/);
  assert.match(c.md, /\*\*Piet Proefvader\*\*, wonende te Voorbeeldweg 2/);
  assert.match(c.md, /zegge: tienduizend euro/);
  assert.match(c.md, /kenmerk \*\*HL-HOLD-2026-02\*\*/);
  assert.match(c.md, /60 maandelijkse termijnen van € 186,43/);
  assert.ok(!/maandelijkselijk|\{\{|undefined|null/.test(c.md));
  assert.strictEqual((c.md.match(/^\| \d+ \|/gm) || []).length, 60, 'bijlage 1 met 60 termijnen');
  post(h, { actie: 'staat', id: r.id, naar: 'ter_tekening' });
  assert.ok(!/CONCEPT/.test(h.contractVan(r.id).md), 'ter tekening = schoon document');
  // woninglening aan jou privé met toestemming van de echtgenoot
  const w = post(h, { actie: 'bewaar', gever: 'hold', nemer: 'ik', soort: 'woninglening', vorm: 'annuitair', bedrag: '25000', rente: '4,2', ingang: '2026-12-01', eerste: '2027-07-01',
    termijnen: 360, aflossingsvrij_mnd: 7, toestemming: 'Pia Partner', woning: 'Thuis 1, 1111 AA Proefstad', gegevens: { gever: GEG.gever, nemer: { naam: 'Ik Proef', adres: 'Thuis 1, 1111 AA Proefstad', plaats: 'Proefstad' } } }).body;
  const wc = h.contractVan(w.id).md;
  assert.match(wc, /OVEREENKOMST VAN GELDLENING EIGEN WONING/);
  assert.match(wc, /artikel 1:88 lid 1 sub a/);
  assert.match(wc, /bijgeteld/);
  assert.match(wc, /bankrekening NL91 ABNA 0417 1643 00 ten name van Schuldeiser/, 'betalen op de rekening van de schuldeiser, niet die van de schuldenaar');
  // rekening-courant: sinds wv4448 (fase 7) een eigen contracttekst; zonder gegevens houdt hij het tegen (net als elk contract)
  const rc = post(h, { actie: 'bewaar', gever: 'hold', nemer: 'samen', soort: 'rekening-courant', vorm: 'rekening-courant', bedrag: '20000', rente: '0', ingang: '2026-12-01' }).body;
  assert.throws(() => h.contractVan(rc.id), /nog niet compleet/);
  assert.strictEqual(post(h, { actie: 'staat', id: rc.id, naar: 'ter_tekening' }).status, 400, 'wv4448: ter tekening alleen met een compleet contract');
});

test('nieuwe partij uit het adresboek; contractgegevens worden onthouden per partij', () => {
  const { h } = maak();
  const r = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Kees Nieuwkomer', soort: 'persoon', bron: 'Contacten' },
    gegevens: { gever: GEG.gever, nemer: { naam: 'Kees Nieuwkomer', adres: 'Nieuwlaan 3', plaats: 'Nergens' } } }));
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const o = ov(h);
  assert.match(o.in_voorbereiding[0].nemer.id, /^np-[0-9a-f]{10}$/);
  assert.strictEqual(o.in_voorbereiding[0].nemer.naam, 'Kees Nieuwkomer');
  // een naam die al in het register staat wordt die partij
  const b = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'jan voorbeeld', soort: 'persoon' } })).body;
  assert.strictEqual(ov(h).in_voorbereiding.find((x) => x.id === b.id).nemer.id, 'vriend');
  // onthouden: de holding heeft nu een vertegenwoordiger; de factuurgenerator vult een partij zonder eerdere invoer
  assert.strictEqual(post(h, { actie: 'partij', partij: 'hold' }).body.gegevens.vertegenwoordiger, 'P. Bestuurder');
  assert.strictEqual(post(h, { actie: 'partij', partij: 'werk' }).body.gegevens.vorm, 'bv');
  assert.ok(h.adresLokaal('kees').some((x) => x.naam === 'Kees Nieuwkomer'));
});

test('vervaldata naar Calendar: alleen getekend, zonder bedragen', () => {
  const { h } = maak();
  const r = post(h, Object.assign({}, VADER, { periode_mnd: 12, termijnen: 5, eerste: '2027-12-01', rentevast_tot: '2029-12-01' })).body;
  assert.throws(() => h.agendaRijen(r.id), /getekend/);
  post(h, { actie: 'staat', id: r.id, naar: 'ter_tekening' });
  post(h, { actie: 'staat', id: r.id, naar: 'getekend' });
  const a = h.agendaRijen(r.id);
  assert.strictEqual(a.rijen.filter((x) => /loopt af/.test(x.wat)).length, 1);
  assert.strictEqual(a.rijen.find((x) => /loopt af/.test(x.wat)).datum, '2031-12-01');
  assert.ok(a.rijen.some((x) => /rentevaste/.test(x.wat) && x.datum === '2029-12-01'));
  assert.strictEqual(a.rijen.filter((x) => /jaarlijkse termijn/.test(x.wat)).length, 4);
  for (const x of a.rijen) { assert.ok(!/€|\d+,\d{2}/.test(x.wat + x.actie), x.wat); assert.match(x.actie, /^\[jij\]/); }
  h.agendaGezet(r.id, a.rijen.length);
  // review Codex ronde 4: ook bij meer dan 30 jaarlijkse termijnen staan ze er allemaal in
  const lang = post(h, Object.assign({}, VADER, { periode_mnd: 12, termijnen: 40, eerste: '2027-12-01' })).body;
  post(h, { actie: 'staat', id: lang.id, naar: 'ter_tekening' }); post(h, { actie: 'staat', id: lang.id, naar: 'getekend' });
  assert.strictEqual(h.agendaRijen(lang.id).rijen.filter((x) => /jaarlijkse termijn/.test(x.wat)).length, 39);
  assert.strictEqual(h.agendaRijen(r.id).al.aantal, a.rijen.length);
});

test('een bestaande databank van fase 3 (zonder tabel nieuw): het formulier rekent meteen mee', () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-nieuw-oud-'));
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));   // zoals fase 3 hem achterliet: schema 3, geen nieuw/partij_gegevens
  db.exec("CREATE TABLE meta (sleutel TEXT PRIMARY KEY, waarde TEXT); INSERT INTO meta VALUES ('schema', '3');");
  db.close();
  const h = HL.maak({ map, nu: NU });
  h.overzicht();   // leest de startvulling in (schrijvend), zoals het eerste scherm
  const d2 = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  d2.exec('DROP TABLE IF EXISTS nieuw; DROP TABLE IF EXISTS partij_gegevens'); d2.prepare("UPDATE meta SET waarde = '3' WHERE sleutel = 'schema'").run(); d2.close();
  const h2 = HL.maak({ map, nu: NU });   // een nieuw proces na de uitrol
  const v = post(h2, Object.assign({}, VADER, { actie: 'voorstel' }));
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  assert.strictEqual(v.body.nummer, '2026-2');
});

test('review Codex MOET 1: een getekende lening aan een nieuwe partij die eerder bij een concept ontstond, valt nooit weg', () => {
  const { h } = maak();
  const a = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Kees Nieuwkomer', soort: 'persoon', bron: 'Contacten' } })).body;
  const npId = ov(h).in_voorbereiding[0].nemer.id;
  const b = post(h, Object.assign({}, VADER, { ingang: '2026-11-15', eerste: '2026-12-15', nemer: npId })).body;   // via het register gekozen (alleen de id)
  assert.ok(b.id, JSON.stringify(b));
  post(h, { actie: 'staat', id: a.id, naar: 'ingetrokken' });
  post(h, { actie: 'staat', id: b.id, naar: 'ter_tekening' });
  post(h, { actie: 'staat', id: b.id, naar: 'getekend' });
  const r = pos(ov(h), 'holding').vorderingen.find((x) => x.id === b.lening);
  assert.ok(r, 'de getekende lening staat in de totalen');
  assert.strictEqual(r.tegenpartij.naam, 'Kees Nieuwkomer');
});

test('review Codex MOET 2: woningcontract volgt de partijvorm (maatschap als gever, twee personen als nemer)', () => {
  const basis = { nummer: '2026-1', kenmerk: 'HL-X-2026-01', staat: 'ter_tekening', soort: 'woninglening', vorm: 'annuitair', bedrag_c: 1000000, valuta: 'EUR', rente: '4', ingang: '2026-12-01', termijnen: 1,
    eerste: '2027-01-01', schema: [{ nr: 1, op: '2027-01-01', termijn: 1004000, rente: 4000, aflossing: 1000000, saldo: 0 }], vandaag: '2026-11-30',
    gever: { vorm: 'maatschap', naam: 'Maatschap Proef', adres: 'Plein 2, Dorp', plaats: 'Dorp', kvk: '11112222', vertegenwoordiger: 'C Maat' },
    nemer: { vorm: 'personen', naam: 'A Proef', naam2: 'B Proef', adres: 'Straat 1, Stad', plaats: 'Stad' } };
  assert.deepStrictEqual(CT.contract(basis).ontbreekt, ['het adres van de woning'], 'ronde 2 MOET 2: de woning apart, verplicht');
  basis.woning = 'Nieuwbouwlaan 5, Stad';
  const md = CT.contract(basis).md;
  assert.match(md, /staande en gelegen te Nieuwbouwlaan 5, Stad/);
  assert.match(md, /te allen tijde bevoegd tot gehele of gedeeltelijke vervroegde aflossing/);
  assert.match(CT.contract(Object.assign({}, basis, { vervroegd: false })).md, /alleen mogelijk met voorafgaande schriftelijke toestemming/, 'ronde 2 MOET 3');
  assert.match(CT.contract(Object.assign({}, basis, { rentevast_tot: '2036-12-01' })).md, /De rente staat vast tot 1 december 2036/, 'ronde 3 MOET 1 (woning)');
  assert.match(CT.contract(Object.assign({}, basis, { soort: 'lening', rentevast_tot: '2036-12-01' })).md, /De rente staat vast tot 1 december 2036/, 'ronde 3 MOET 1 (algemeen)');
  assert.ok(!/besloten vennootschap/.test(md), 'een maatschap is geen bv');
  assert.match(md, /een maatschap, gevestigd te Dorp/);
  assert.match(md, /\*\*A Proef\*\* en \*\*B Proef\*\*, wonende te Straat 1/);
});

test('review Codex ronde 2 MOET 1: naamgenoten zijn niet vanzelf dezelfde partij', () => {
  const { h } = maak();
  const a = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Kees Gelijk', soort: 'persoon', adres: 'Weg 1, Dorp A' } })).body;
  const b = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Kees Gelijk', soort: 'persoon', adres: 'Laan 9, Dorp B' } })).body;
  const c = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Kees Gelijk', soort: 'persoon', adres: 'Weg 1, Dorp A' } })).body;
  const ids = Object.fromEntries(ov(h).in_voorbereiding.map((x) => [x.id, x.nemer.id]));
  assert.notStrictEqual(ids[a.id], ids[b.id], 'twee adressen = twee partijen');
  assert.strictEqual(ids[a.id], ids[c.id], 'zelfde naam en adres = dezelfde partij');
  const bedrijf = post(h, Object.assign({}, VADER, { nemer: undefined, nemer_nieuw: { naam: 'Jan Voorbeeld', soort: 'bedrijf', kvk: '99998888' } })).body;
  assert.notStrictEqual(ov(h).in_voorbereiding.find((x) => x.id === bedrijf.id).nemer.id, 'vriend', 'een bedrijf met dezelfde naam als een persoon is een andere partij');
});

test('review Codex MOET 4: 2026-01 is hetzelfde nummer als 2026-1', () => {
  const { h } = maak();
  const r = post(h, Object.assign({}, VADER, { nummer: '2026-01' }));
  assert.strictEqual(r.status, 400, 'het register heeft 2026-1 al bij deze gever');
  const a = post(h, Object.assign({}, VADER, { nummer: '2026-05' })).body;
  assert.strictEqual(a.nummer, '2026-5');
  assert.strictEqual(post(h, Object.assign({}, VADER, { nummer: '2026-5' })).status, 400);
});

test('contracttekst los: woorden, partijvormen, vangnet', () => {
  assert.strictEqual(CT.bedragWoorden(823429, 'EUR'), 'achtduizend tweehonderdvierendertig euro en negenentwintig cent');
  assert.strictEqual(CT.woorden(22), 'tweeëntwintig');
  assert.strictEqual(CT.woorden(1250000), 'een miljoen tweehonderdvijftigduizend');
  const basis = { nummer: '2026-1', kenmerk: 'HL-X-2026-01', staat: 'ter_tekening', soort: 'lening', vorm: 'ineens', bedrag_c: 500000, valuta: 'EUR', rente: '0', ingang: '2026-12-01',
    einde: '2027-12-01', gever: { vorm: 'echtpaar', naam: 'A Proef', naam2: 'B Proef', adres: 'Straat 1, Stad', plaats: 'Stad' },
    nemer: { vorm: 'maatschap', naam: 'Maatschap Proef', adres: 'Plein 2, Dorp', plaats: 'Dorp', kvk: '11112222', vertegenwoordiger: 'C Maat' }, vandaag: '2026-11-30' };
  const c = CT.contract(basis);
  assert.deepStrictEqual(c.ontbreekt, []);
  assert.match(c.md, /in gemeenschap van goederen gehuwd, beiden wonende te Straat 1/);
  assert.match(c.md, /een maatschap, gevestigd te Dorp/);
  assert.match(c.md, /Over de Lening is geen rente verschuldigd/);
  assert.match(c.md, /in één keer afgelost op 1 december 2027/);
  assert.strictEqual(CT.contract(Object.assign({}, basis, { gever: Object.assign({}, basis.gever, { naam2: '' }) })).ontbreekt[0], 'Gever: de naam van de tweede persoon');
});
