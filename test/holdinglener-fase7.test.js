'use strict';
// wv4448: OVIS HoldingLener fase 7 — afmaken (plan v2 § 8). Alleen VERZONNEN gegevens.
// Toetst: Engels contract uit dezelfde artikelen (ook in dalasi, nooit omgerekend; een woninglening blijft Nederlands); een contract bij een lening
// die al in het register staat (vastlegging: geen tweede lening, getekend = die lening getekend, hooguit één tegelijk, bedrag = wat al is uitbetaald);
// de rekening-courantovereenkomst en de kwijtingsverklaring als tekst; wat-als (extra aflossen, dividend verrekenen) schrijft niets; de stand van de
// woninglening voor Vastgoed. Draaien: node --test test/holdinglener-fase7.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HLJS = process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js');
const HL = require(HLJS);
const CT = require(path.join(path.dirname(HLJS), 'holdinglener-contract.js'));
const { DatabaseSync } = require('node:sqlite');

const NU = () => new Date('2026-11-30T10:00:00Z');
function start() {
  return { versie: 'f7', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding', kvk: '12345678' },
    { id: 'duo', naam: 'Proef Een en Proef Twee', soort: 'groep', groep: 'gambia' },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon', groep: 'gambia' },
  ], leningen: [
    { id: 'woninglening', naam: 'Proef woninglening', gever: 'hold', nemer: 'ik', soort: 'woninglening', status: 'lopend', teken: 'niet_getekend', saldo_uit: 'schema',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'annuitair', hoofdsom: '20000', rente: '4', termijnen: 120, eerste: '2024-02-01' }] },
    { id: 'rc', naam: 'Proef rekening-courant', gever: 'hold', nemer: 'samen', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'rekening-courant', rente: '4.5', maximum: '50000', grens: '17500' }], standen: [{ op: '2025-12-31', bedrag: '30000', soort: 'boekhouding', bron: 'proef' }] },
    { id: 'taxi', naam: 'Proef taxi', gever: 'hold', nemer: 'duo', soort: 'lening', status: 'lopend', teken: 'contract_volgt', saldo_uit: 'stand', doel: 'een auto',
      voorwaarden: [{ vanaf: '2025-07-10', vorm: 'geen', rente: '5' }], standen: [{ op: '2025-09-24', bedrag: '5500', soort: 'bank', bron: 'proef' }],
      verloop: [{ op: '2025-07-10', soort: 'uitbetaling', bedrag: '5000', tekst: 'proef' }, { op: '2025-09-24', soort: 'uitbetaling', bedrag: '500', tekst: 'proef' }] },
    { id: 'getekend', naam: 'Proef getekend', gever: 'hold', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen' }], standen: [{ op: '2025-01-01', bedrag: '1000', bron: 'proef' }] },
  ] };
}
function maak() {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-f7-'));
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const h = HL.maak({ map, nu: NU, entiteit: () => null });
  return { h, map };
}
const post = (h, pad, body) => h.app({ pad: '/app/holdinglener/' + pad, methode: 'POST', body });
const ov = (h) => h.app({ pad: '/app/holdinglener', methode: 'GET' }).body;
const pos = (o, id) => o.posities.find((p) => p.positie === id);
const G = { vorm: 'bv', naam: 'Proef Holding B.V.', adres: 'Proefstraat 1, 1234 AB Proefstad', plaats: 'Proefstad', kvk: '12345678', vertegenwoordiger: 'P. Bestuurder' };
const N2 = { vorm: 'personen', naam: 'Proef Een', naam2: 'Proef Twee', adres: 'Proef Road 1, Proefdorp', plaats: 'Proefdorp' };
const BASIS = { nummer: '2026-1', kenmerk: 'HL-T-2026-01', staat: 'ter_tekening', soort: 'lening', vorm: 'ineens', bedrag_c: 550000, rente: '5', ingang: '2026-12-01', einde: '2029-12-01', gever: G, nemer: N2, vandaag: '2026-11-30' };

test('Engels contract: dezelfde artikelen, bedrag in Engelse woorden, Nederlands recht; geen Nederlandse kernwoorden', () => {
  const c = CT.contract(Object.assign({}, BASIS, { taal: 'en' }));
  assert.deepStrictEqual(c.ontbreekt, []);
  assert.match(c.md, /^# LOAN AGREEMENT 2026-1/);
  assert.match(c.md, /EUR 5,500\.00 \(in words: five thousand five hundred euros\)/);
  assert.match(c.md, /jointly and severally liable/);
  assert.match(c.md, /governed by the laws of the Netherlands/);
  const nl = CT.contract(BASIS), zk = CT.contract(Object.assign({}, BASIS, { taal: 'en', zekerheden: 'a pledge on the car', bijzonderheden: 'none' }));
  assert.strictEqual((c.md.match(/\*\*Article \d+\./g) || []).length, (nl.md.match(/\*\*Artikel \d+\./g) || []).length, 'evenveel artikelen als de Nederlandse tekst');
  assert.strictEqual((zk.md.match(/\*\*Article \d+\./g) || []).length, 15, 'met zekerheden en bijzondere bepalingen');
  assert.doesNotMatch(c.md, /Leninggever|Leningnemer|zegge|Artikel/);
  assert.match(c.titel, /^Loan Agreement 2026-1/);
  assert.strictEqual(CT.bedragWoordenEn(10110001, 'GMD'), 'one hundred and one thousand one hundred dalasi and one butut');
});

test('dalasi: GMD in het contract, nooit omgerekend; een woninglening alleen in het Nederlands', () => {
  const c = CT.contract(Object.assign({}, BASIS, { taal: 'en', valuta: 'GMD', bedrag_c: 25000000 }));
  assert.match(c.md, /GMD 250,000\.00 \(in words: two hundred and fifty thousand dalasi\)/);
  assert.match(c.md, /no conversion into another currency applies/);
  assert.doesNotMatch(c.md, /EUR|€/);
  const nl = CT.contract(Object.assign({}, BASIS, { valuta: 'GMD', bedrag_c: 25000000 }));
  assert.match(nl.md, /GMD 250\.000,00 \(zegge: tweehonderdvijftigduizend dalasi\)/);
  const w = CT.contract(Object.assign({}, BASIS, { taal: 'en', soort: 'woninglening', vorm: 'annuitair' }));
  assert.ok(w.ontbreekt.some((x) => /alleen in het Nederlands/.test(x)));
});

test('rekening-courantovereenkomst: tekst zonder de vergeten invulplekken; rente, rentevrij-grens en jaarlijkse aflossing alleen als ingevuld', () => {
  const x = Object.assign({}, BASIS, { soort: 'rekening-courant', vorm: 'rekening-courant', bedrag_c: 5000000, rente: '4.5', ingang: '2026-10-01', rc_aflossing_c: 1000000, rc_vrij_c: 1750000 });
  const c = CT.contract(x);
  assert.deepStrictEqual(c.ontbreekt, []);
  assert.match(c.md, /^# REKENING-COURANTOVEREENKOMST 2026-1/);
  assert.match(c.md, /ten hoogste € 50\.000,00 \(zegge: vijftigduizend euro\)/);
  assert.match(c.md, /gemiddelde stand van het jaar/);
  assert.match(c.md, /op geen enkel moment hoger is geweest dan € 17\.500,00/);
  assert.match(c.md, /jaarlijks € 10\.000,00 af, per 31 december, voor het eerst op 31 december 2027/);
  assert.match(c.md, /komen voor rekening van Schuldenaar/, 'art. kosten ingevuld');
  assert.match(c.md, /arrondissement waar Schuldeiser gevestigd is \(Proefstad\)/, 'rechter ingevuld');
  assert.doesNotMatch(c.md, /<<|>>/);
  const z = CT.contract(Object.assign({}, x, { rente: '0', rc_aflossing_c: null, rc_vrij_c: null }));
  assert.match(z.md, /geen rente verschuldigd/);
  assert.doesNotMatch(z.md, /17\.500/);
  const en = CT.contract(Object.assign({}, x, { taal: 'en' }));
  assert.match(en.md, /^# CURRENT ACCOUNT AGREEMENT 2026-1/);
  assert.ok(CT.contract(Object.assign({}, x, { gever: null })).ontbreekt.length > 0);
});

test('kwijtingsverklaring: Nederlands en Engels, beide tekenen, geheel of deels', () => {
  const k = CT.kwijting({ taal: 'nl', gever: { naam: 'Piet Proef', vorm: 'persoon' }, nemer: { naam: 'Jan Voorbeeld', vorm: 'persoon' }, lening: 'Proeflening', geheel: true, bedrag_c: 550000, op: '2026-12-01', openstaand_c: 550000 });
  assert.match(k.md, /^# KWIJTINGSVERKLARING/);
  assert.match(k.md, /het gehele openstaande bedrag van € 5\.500,00/);
  assert.match(k.md, /Schuldenaar aanvaardt/);
  assert.strictEqual((k.md.match(/_{10,}/g) || []).length, 4, 'plaats, datum en twee handtekeningen');
  const e = CT.kwijting({ taal: 'en', gever: G, nemer: N2, lening: 'Proeflening', geheel: false, bedrag_c: 200000, valuta: 'GMD', op: '2026-12-01', openstaand_c: 550000 });
  assert.match(e.md, /^# RELEASE FROM DEBT/);
  assert.match(e.md, /GMD 3,500\.00 remains outstanding/);
  assert.ok(CT.kwijting({ taal: 'nl', lening: 'x', bedrag_c: 0, op: 'x' }).ontbreekt.length >= 3);
});

test('contract bij een bestaande lening: geen tweede lening, getekend = die lening getekend, hooguit één tegelijk', () => {
  const { h, map } = maak();
  const voor = ov(h);
  const d0 = h.leningDetail('taxi');
  assert.strictEqual(d0.contract.kan, true);
  assert.strictEqual(d0.contract.voorstel.taal, 'en', 'Gambia: Engels');
  assert.strictEqual(d0.contract.voorstel.bedrag_c, 550000);
  assert.deepStrictEqual(d0.contract.voorstel.al_verstrekt.map((y) => y.op), ['2025-07-10', '2025-09-24']);
  assert.strictEqual(h.leningDetail('getekend').contract.kan, false);
  assert.strictEqual(h.leningDetail('woninglening').contract.kan, false);
  const inv = { bij: 'taxi', gever: 'ik', nemer: 'vriend', vorm: 'ineens', einde: '2029-07-10', bedrag: '5.500', rente: '5', ingang: '2025-07-10', taal: 'en', doel: 'a car for taxi work', gegevens: { gever: G, nemer: N2 } };
  const fout = post(h, 'nieuw', Object.assign({ actie: 'voorstel' }, inv, { bedrag: '6.000' })).body;
  assert.ok(fout.fouten.some((x) => /al is uitbetaald/.test(x)), 'het bedrag is wat er al is uitbetaald');
  const vs = post(h, 'nieuw', Object.assign({ actie: 'voorstel' }, inv)).body;
  assert.deepStrictEqual(vs.fouten, []);
  assert.strictEqual(vs.gever.id, 'hold', 'gever en nemer komen van de lening');
  const b = post(h, 'nieuw', Object.assign({ actie: 'bewaar' }, inv));
  assert.strictEqual(b.status, 200, JSON.stringify(b.body));
  assert.strictEqual(post(h, 'nieuw', Object.assign({ actie: 'bewaar' }, inv)).status, 409, 'hooguit één contract tegelijk');
  const c = h.contractVan(b.body.id);
  assert.match(c.md, /LOAN AGREEMENT/);
  assert.match(c.md, /already been made available: EUR 5,000\.00 on 10 July 2025 and EUR 500\.00 on 24 September 2025/);
  assert.strictEqual(post(h, 'nieuw', { actie: 'staat', id: b.body.id, naar: 'ter_tekening' }).status, 200);
  assert.strictEqual(post(h, 'nieuw', { actie: 'staat', id: b.body.id, naar: 'getekend' }).status, 200);
  const na = ov(h);
  assert.strictEqual(na.aantal, voor.aantal, 'geen tweede lening');
  assert.strictEqual(pos(na, 'holding').te_vorderen_c, pos(voor, 'holding').te_vorderen_c);
  const d = h.leningDetail('taxi');
  assert.strictEqual(d.lening.teken, 'getekend');
  assert.strictEqual(d.lening.kenmerk, b.body.kenmerk);
  assert.strictEqual(d.contract.kan, false);
  assert.strictEqual(d.contract.details.length, 1);
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM lening WHERE id LIKE 'nl-%'").get().n, 0);
  db.close();
});

test('wat-als extra aflossen: saldo, lagere termijn, minder rente, zelfde termijn eerder klaar; schrijft niets', () => {
  const { h, map } = maak();
  const tel = () => { const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite')); const n = db.prepare('SELECT (SELECT COUNT(*) FROM gebeurtenis) + (SELECT COUNT(*) FROM logboek) AS n').get().n; db.close(); return n; };
  ov(h);
  const n0 = tel();
  const r = post(h, 'wat-als', { soort: 'aflossing', lening: 'woninglening', bedrag: '5.000' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const g = r.body.getallen;
  assert.strictEqual(g.voor_c - g.na_c, 500000);
  assert.ok(g.schema.na.termijn_c < g.schema.voor.termijn_c, 'lagere termijn');
  assert.strictEqual(g.schema.na.laatste, g.schema.voor.laatste, 'looptijd blijft');
  assert.ok(g.schema.rente_minder_c > 0);
  assert.ok(g.zelfde_termijn && g.zelfde_termijn.termijnen < g.schema.voor.termijnen, 'zelfde termijn: eerder klaar');
  assert.ok(g.zelfde_termijn.rente_c < g.schema.na.rente_c, 'eerder klaar scheelt meer rente');
  assert.strictEqual(r.body.telt, false);
  assert.ok(r.body.regels.some((x) => !x.zeker && /eigenwoningschuld/.test(x.tekst)), 'fiscaal = niet zeker');
  assert.strictEqual(tel(), n0, 'wat-als schrijft niets');
  assert.strictEqual(h.leningDetail('woninglening').lening.saldo.bedrag_c, g.voor_c, 'het register is niet veranderd');
  assert.strictEqual(post(h, 'wat-als', { soort: 'aflossing', lening: 'woninglening', bedrag: '999999' }).status, 400, 'meer dan het saldo');
  assert.strictEqual(post(h, 'wat-als', { soort: 'aflossing', lening: 'woninglening', bedrag: '10', op: '2020-01-01' }).status, 400, 'niet in het verleden');
});

test('wat-als dividend: 15% dividendbelasting, verrekend met de rekening-courant, box 2 met de voorheffing; schrijft niets', () => {
  const { h } = maak();
  const r = post(h, 'wat-als', { soort: 'dividend', bedrag: '20.000', op: '2026-12-15' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const g = r.body.getallen;
  assert.strictEqual(r.body.lening.id, 'rc');
  assert.strictEqual(g.dividendbelasting_c, 300000);
  assert.strictEqual(g.netto_c, 1700000);
  assert.strictEqual(g.stand_voor_c, 3000000);
  assert.strictEqual(g.verrekend_c, 1700000);
  assert.strictEqual(g.stand_na_c, 1300000);
  assert.strictEqual(g.box2_c, 490000, '24,5% over € 20.000');
  assert.strictEqual(g.box2_bij_c, 190000);
  assert.strictEqual(g.excessief_voor_c - g.excessief_na_c, 1700000);
  const groot = post(h, 'wat-als', { soort: 'dividend', bedrag: '100.000' }).body.getallen;
  assert.strictEqual(groot.box2_c, Math.round(6884300 * 0.245 + (10000000 - 6884300) * 0.31), 'boven € 68.843: 31%');
  assert.strictEqual(groot.uitbetaald_c, 8500000 - 3000000, 'wat niet te verrekenen is, wordt uitbetaald');
  assert.strictEqual(h.leningDetail('rc').lening.saldo.bedrag_c, 3000000, 'het register is niet veranderd');
  assert.strictEqual(post(h, 'wat-als', { soort: 'dividend', lening: 'taxi', bedrag: '1000' }).status, 400, 'alleen de rekening-courant van de Holding met jou');
  assert.strictEqual(post(h, 'wat-als', { soort: 'dividend', lening: 'bestaat-niet', bedrag: '1000' }).status, 404, 'review ZOU 1: nooit stil een andere lening');
  const box = r.body.regels.find((x) => /Box 2/.test(x.tekst));
  assert.strictEqual(box.zeker, false, 'review MOET 2: het box 2-bedrag hangt af van ander inkomen');
  assert.match(box.tekst, /enige box 2-inkomen/);
  const r28 = post(h, 'wat-als', { soort: 'dividend', bedrag: '1000', op: '2028-01-15' }).body;
  assert.strictEqual(r28.getallen.tarief_zeker, false, 'review MOET 1: een niet nagelezen belastingjaar');
  assert.strictEqual(r28.getallen.tarief_jaar, 2027, 'het laatst nagelezen jaar ervoor');
  assert.ok(r28.regels.filter((x) => /dividendbelasting in|Box 2/.test(x.tekst)).every((x) => !x.zeker && /tarieven van 2027; voor 2028 nog niet nagelezen/.test(x.tekst)));
  assert.strictEqual(r.body.getallen.tarief_jaar, 2026);
  assert.strictEqual(r.body.getallen.tarief_zeker, true);
  assert.strictEqual(h.leningDetail('rc').wat_als.dividend, true);
  assert.notStrictEqual(h.leningDetail('taxi').wat_als.dividend, true);
});

test('wv4862: dividend in 2027 rekent met 23,5/29 % (grens € 68.843, 15 % dividendbelasting), zeker; excessief lenen € 420.000 pas na Davids Ja', () => {
  const { h } = maak();
  const r = post(h, 'wat-als', { soort: 'dividend', bedrag: '100.000', op: '2027-03-01' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const g = r.body.getallen;
  assert.strictEqual(g.tarief_jaar, 2027);
  assert.strictEqual(g.tarief_zeker, true);
  assert.strictEqual(g.dividendbelasting_c, 1500000, '15%');
  assert.strictEqual(g.box2_c, Math.round(6884300 * 0.235 + (10000000 - 6884300) * 0.29), '23,5% tot € 68.843, daarboven 29%');
  const box = r.body.regels.find((x) => /Box 2/.test(x.tekst));
  assert.match(box.tekst, /^Box 2 \(2027\): 23,5% tot € 68\.843, daarboven 29%/);
  assert.match(box.bron, /eerstekamer\.nl/);
  assert.ok(r.body.regels.find((x) => /dividendbelasting in/.test(x.tekst)).zeker, 'de dividendbelasting is voor 2027 nagelezen');
  const r26 = post(h, 'wat-als', { soort: 'dividend', bedrag: '100.000', op: '2026-12-15' }).body.getallen;
  assert.strictEqual(r26.box2_c, Math.round(6884300 * 0.245 + (10000000 - 6884300) * 0.31), '2026: nog 24,5/31%');
  assert.strictEqual(HL.divVoor(2031).zeker, false, '2031 (weer 24,5/31%) is nog niet ingevoerd');
  // excessief lenen: de grens staat in de databank; een nieuw jaar komt er als voorstel bij en geldt pas na Davids Ja
  const exc = (op) => post(h, 'wat-als', { soort: 'dividend', bedrag: '1000', op }).body.regels.find((x) => /excessief lenen/.test(x.tekst)).tekst;
  assert.match(exc('2027-03-01'), /grens excessief lenen op 31-12: € 500\.000\)/, 'zonder Ja blijft het oude bedrag');
  const v = h.normVoorstel({ soort: 'vast:excessief', maand: '2027-01', waarde: '420.000', bron: 'https://www.eerstekamer.nl/behandeling/20261112/gewijzigd_voorstel_van_wet',
    citaat: 'In de artikelen 4.14a, tweede lid, 4.14b, eerste en tweede lid, en 4.14c, eerste lid, wordt “€ 500.000” vervangen door “€ 420.000”.' });
  assert.strictEqual(v.ok, true, JSON.stringify(v));
  assert.strictEqual(post(h, 'norm', { actie: 'ja', id: v.id }).body.ok, true);
  assert.match(exc('2027-03-01'), /grens excessief lenen op 31-12: € 420\.000\)/);
  assert.match(exc('2026-12-15'), /grens excessief lenen op 31-12: € 500\.000\)/, '2026 blijft € 500.000');
  assert.strictEqual(post(h, 'wat-als', { soort: 'dividend', bedrag: '1000', op: '2027-03-01' }).body.getallen.excessief_voor_c >= 0, true);
});

test('Socev in het gesprek: wat-als via gesprek', () => {
  const { h } = maak();
  const u = h.gesprek({ opdracht: 'wat-als', soort: 'aflossing', lening: 'woninglening', bedrag: '5000' });
  assert.strictEqual(u.status, 200, JSON.stringify(u.body));
  assert.match(u.body.let_op, /telt nergens mee/);
  assert.match(u.body.link, /l=woninglening/);
});

test('kwijtingsverklaring bij een kwijtschelding (op proef) als stuk; de stand van de woninglening voor Vastgoed', () => {
  const { h } = maak();
  const p = post(h, 'gebeurtenis', { actie: 'proef', soort: 'kwijtschelding', lening: 'taxi', geheel: true, op: '2026-12-01', reden: 'proef' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  const k = h.kwijtingVan(p.body.id, 'en');
  assert.match(k.md, /RELEASE FROM DEBT/);
  assert.match(k.md, /TRIAL/);
  assert.match(k.md, /EUR 5,500\.00/);
  const s = h.woningStand('2026-11-30');
  assert.strictEqual(s.bron, 'HoldingLener');
  assert.strictEqual(s.hoofdsom, 20000);
  assert.strictEqual(s.rente_pct, 4);
  assert.strictEqual(Math.round(s.stand * 100), h.leningDetail('woninglening').lening.saldo.bedrag_c, 'zelfde stand als het scherm');
  // review MOET 3: een afgeloste woninglening = stand 0 (niet null, anders toont Vastgoed de oude vault-stand)
  const st = start(); st.leningen[0].status = 'afgelost'; st.versie = 'f7b';
  const map2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-f7-'));
  fs.writeFileSync(path.join(map2, 'startvulling.json'), JSON.stringify(st));
  const h2 = HL.maak({ map: map2, nu: NU, entiteit: () => null });
  const s2 = h2.woningStand('2026-11-30');
  assert.ok(s2 && s2.stand === 0 && s2.stand_bron === 'afgelost', JSON.stringify(s2));
  st.leningen[0].verloop = [{ op: '2026-06-01', soort: 'aflossing', bedrag: '16000', tekst: 'proef: rest afgelost' }]; st.versie = 'f7c';
  fs.writeFileSync(path.join(map2, 'startvulling.json'), JSON.stringify(st));
  const vroeg = h2.woningStand('2026-01-15'), laat = h2.woningStand('2026-11-30');
  assert.ok(vroeg && vroeg.stand > 0, 'vóór het einde: de stand van toen (review ronde 2) ' + JSON.stringify(vroeg));
  assert.strictEqual(laat.stand, 0);
});

test('server.js en Vastgoed: routes, Socev-luik en de woninglening uit HoldingLener', () => {
  const s = require('./server-bron.js').plat();   // wv4733: server.js + server-delen/
  assert.ok(s.includes("route === 'POST /app/holdinglener/wat-als' || route === 'POST /app/holdinglener/kwijting'"));
  assert.ok(/async function holdinglenerKwijting\(id, taal\) \{[\s\S]{0,600}return holdinglenerBestanden\(n, \['pdf', 'docx'\], 'contract'\);/.test(s));
  assert.ok(s.includes("['opdracht', 'positie', 'lening', 'soort', 'bedrag', 'op'].forEach"));
  assert.ok(s.includes('holdingLening: function (dag) { try { return typeof holdinglenerApp'));
  const v = fs.readFileSync(path.join(__dirname, '..', 'vastgoed.js'), 'utf8');
  assert.ok(v.includes("if (holdingBron) { try { const h = holdingBron(nu().toISOString().slice(0, 10)); if (h && Number.isFinite(h.stand)) d.holding = h; }"));
});
