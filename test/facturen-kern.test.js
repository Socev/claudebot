'use strict';
// Toetsen voor facturen-kern.js (wv797, Facturen-app F1a). Alles synthetisch: IBAN's met bankcode TEST, "Leverancier A B.V.",
// plaatshouders voor boekhoudadressen. Raakt geen pod, kluis, mail of vault. Draaien: bash test/facturen-kern.sh
const { test } = require('node:test');
const assert = require('node:assert/strict');
// Prestatiegrenzen gelden voor de pod; een CI-runner is trager en wisselt (wv1044: 3115–3882 ms tegen een grens van 3 s in de
// runs 239–253). build.yml zet TOETS_TIJDFACTOR=3; lokaal blijft de grens zoals hij is. Een kwadratische uitschieter valt er nog steeds uit.
const TIJDFACTOR = Math.max(1, Number(process.env.TOETS_TIJDFACTOR) || 1);
const fs = require('fs');
const path = require('path');
const K = require(path.resolve(__dirname, '..', 'facturen-kern.js'));

// ── synthetische stamgegevens ──
function maakIban(land, bank, rek) {
  const r = bank + rek + land + '00';
  let rest = 0;
  for (const ch of r) { const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch; for (const d of v) rest = (rest * 10 + Number(d)) % 97; }
  return land + String(98 - rest).padStart(2, '0') + bank + rek;
}
const IBAN = {
  TG: maakIban('NL', 'TEST', '0000000011'), GH: maakIban('NL', 'TEST', '0000000012'), HOLD: maakIban('NL', 'TEST', '0000000013'),
  PRIVE: maakIban('NL', 'TEST', '0000000019'), A: maakIban('NL', 'TEST', '0000000101'), A2: maakIban('NL', 'TEST', '0000000102'),
  B: maakIban('NL', 'TEST', '0000000201'),
};
const spatie = (i) => i.replace(/(.{4})/g, '$1 ').trim();
const sha = (s) => require('crypto').createHash('sha256').update(String(s)).digest('hex');
const ENT = [
  { sleutel: 'tolgaarde', naam: 'Huisartsenpraktijk Tolgaarde B.V.', naam_kort: 'Tolgaarde', aliassen: ['Tolgaarde'], kvk: '99000001', ibans: [IBAN.TG], boekhoud_doel: '<exact-inkoopadres-tolgaarde>' },
  { sleutel: 'groenhouten', naam: 'Huisartsenpraktijk Groenhouten', naam_kort: 'Groenhouten', aliassen: ['Groenhouten'], kvk: '99000002', ibans: [IBAN.GH], boekhoud_doel: '<exact-inkoopadres-groenhouten>' },
  { sleutel: 'holding', naam: 'Primum Non Nocere Holding B.V.', naam_kort: 'Holding', aliassen: ['PNN Holding'], kvk: '99000003', ibans: [IBAN.HOLD], boekhoud_doel: '<exact-inkoopadres-holding>' },
  { sleutel: 'pot', naam: 'Samenwerkende Werkgevers', naam_kort: 'POT', aliassen: [], ibans: [], boekhoud_doel: '<exact-inkoopadres-pot>' },
  { sleutel: 'prive', naam: 'Privé', aliassen: [{ tekst: 'D. Schaap', gewicht: 1 }], ibans: [IBAN.PRIVE], boekhoud_doel: null },
  { sleutel: 'hagro', naam: 'HAGRO Voorbeeld', aliassen: ['Tolgaarde'], actief: false },
];
const LEV_A = { id: 'a000000000000001', naam: 'Leverancier A B.V.', kvk: '99100001', domeinen: ['leverancier-a.example'], ibans: [IBAN.A], standaard_entiteit: 'tolgaarde', standaard_betaalwijze: 'zelf', mediaan: { tolgaarde: 50000 } };
const LEV_B = { id: 'b000000000000002', naam: 'Leverancier B B.V.', kvk: '99100002', domeinen: ['leverancier-b.example'], ibans: [IBAN.B], standaard_entiteit: 'groenhouten', standaard_betaalwijze: 'incasso' };
const ctxBasis = (extra) => Object.assign({ vandaag: '2026-10-22', entiteiten: ENT, leveranciers: [LEV_A, LEV_B], tekstankers: [], geenFactuur: [], bekendeSha256: [], bestaandeFacturen: [] }, extra || {});
const BERICHT_A = { message_id: 'm1', afzender: 'Leverancier A <facturen@leverancier-a.example>', onderwerp: 'Factuur VB-2026-0412' };

const pdfA = (o) => {
  o = o || {};
  return [
    'Leverancier A B.V.', 'Voorbeeldstraat 1, 1234 AB Voorbeeld', 'KvK 99100001   BTW NL999999999B01', '',
    o.titel || 'FACTUUR', 'Aan: Huisartsenpraktijk Tolgaarde B.V.', 't.a.v. D. Schaap', '',
    'Factuurnummer: ' + (o.nummer || 'VB-2026-0412'), 'Factuurdatum: ' + (o.datum || '12-10-2026'), 'Vervaldatum: ' + (o.verval || '11-11-2026'), '',
    'Omschrijving                         Bedrag', 'Verbruiksmaterialen               1.180,58', '',
    'Subtotaal                          ' + (o.excl || '1.180,58'), 'BTW 21%                              ' + (o.btw || '247,92'),
    'Totaal te betalen                ' + (o.incl || '€ 1.428,50'), '',
    o.betaalzin || ('Gelieve het bedrag binnen 30 dagen over te maken op IBAN ' + spatie(o.iban || IBAN.A) + ' t.n.v. Leverancier A B.V.'),
    'o.v.v. het factuurnummer ' + (o.nummer || 'VB-2026-0412'), o.extra || '',
  ].join('\n');
};
const doc = (tekst, o) => Object.assign({ sha256: sha(tekst + JSON.stringify(o || {})), naam: 'factuur.pdf', mime: 'application/pdf', tekst, tekstlaag: true }, o || {});

function ubl(o) {
  o = o || {};
  const root = o.root || 'Invoice';
  const credit = root === 'CreditNote';
  const p = o.prefix === false ? { cbc: '', cac: '' } : { cbc: 'cbc:', cac: 'cac:' };
  const ns = o.prefix === false
    ? `xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2"`
    : `xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"`;
  const b = (n, v, a) => `<${p.cbc}${n}${a ? ' ' + a : ''}>${v}</${p.cbc}${n}>`;
  const cur = o.valuta || 'EUR';
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} ${ns}>
  ${b('CustomizationID', o.profiel || 'urn:cen.eu:en16931:2017#compliant#urn:fdc:nen.nl:nlcius:v1.0')}
  ${b('ID', o.nummer || 'VB-2026-0413')}
  ${b('IssueDate', o.datum || '2026-10-12')}
  ${!credit && o.verval !== null ? b('DueDate', o.verval || '2026-11-11') : ''}
  ${b(credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode', o.typecode || (credit ? '381' : '380'))}
  ${o.notitie ? b('Note', o.notitie) : ''}
  ${b('DocumentCurrencyCode', cur)}
  ${o.pdf ? `<${p.cac}AdditionalDocumentReference>${b('ID', '1')}<${p.cac}Attachment><${p.cbc}EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="${o.pdf}">${'QUFB'.repeat(80)}</${p.cbc}EmbeddedDocumentBinaryObject></${p.cac}Attachment></${p.cac}AdditionalDocumentReference>` : ''}
  <${p.cac}AccountingSupplierParty><${p.cac}Party>
    ${b('EndpointID', o.levKvk || '99100001', 'schemeID="0106"')}
    <${p.cac}PartyName>${b('Name', o.levNaam || 'Leverancier A &amp; Zn B.V.')}</${p.cac}PartyName>
    <${p.cac}PartyTaxScheme>${b('CompanyID', 'NL999999999B01')}<${p.cac}TaxScheme>${b('ID', 'VAT')}</${p.cac}TaxScheme></${p.cac}PartyTaxScheme>
    <${p.cac}PartyLegalEntity>${b('RegistrationName', o.levNaam || 'Leverancier A &amp; Zn B.V.')}${b('CompanyID', o.levKvk || '99100001', 'schemeID="0106"')}</${p.cac}PartyLegalEntity>
  </${p.cac}Party></${p.cac}AccountingSupplierParty>
  <${p.cac}AccountingCustomerParty><${p.cac}Party>
    <${p.cac}PartyName>${b('Name', o.klantNaam || 'Huisartsenpraktijk Groenhouten')}</${p.cac}PartyName>
    <${p.cac}PartyLegalEntity>${b('RegistrationName', o.klantNaam || 'Huisartsenpraktijk Groenhouten')}${o.klantKvk ? b('CompanyID', o.klantKvk, 'schemeID="0106"') : ''}</${p.cac}PartyLegalEntity>
  </${p.cac}Party></${p.cac}AccountingCustomerParty>
  <${p.cac}PaymentMeans>
    ${b('PaymentMeansCode', o.betaalcode || '58')}
    ${credit ? b('PaymentDueDate', o.verval || '2026-11-11') : ''}
    ${b('PaymentID', o.kenmerk || '1234567890123456')}
    ${o.betaalcode === '59' ? `<${p.cac}PaymentMandate>${b('ID', 'MANDAAT-1')}<${p.cac}PayerFinancialAccount>${b('ID', o.payer || IBAN.GH)}</${p.cac}PayerFinancialAccount></${p.cac}PaymentMandate>` : `<${p.cac}PayeeFinancialAccount>${b('ID', o.iban || IBAN.A)}</${p.cac}PayeeFinancialAccount>`}
  </${p.cac}PaymentMeans>
  <${p.cac}TaxTotal>${b('TaxAmount', o.btw || '247.92', `currencyID="${cur}"`)}</${p.cac}TaxTotal>
  <${p.cac}${credit ? 'LegalMonetaryTotal' : 'LegalMonetaryTotal'}>
    ${b('LineExtensionAmount', o.excl || '1180.58', `currencyID="${cur}"`)}
    ${b('TaxExclusiveAmount', o.excl || '1180.58', `currencyID="${cur}"`)}
    ${b('TaxInclusiveAmount', o.incl || '1428.50', `currencyID="${cur}"`)}
    ${o.vooraf ? b('PrepaidAmount', o.vooraf, `currencyID="${cur}"`) : ''}
    ${b('PayableAmount', o.tebetalen || o.incl || '1428.50', `currencyID="${cur}"`)}
  </${p.cac}LegalMonetaryTotal>
</${root}>`;
}
const ublDoc = (xml, o) => Object.assign({ sha256: sha(xml), naam: 'factuur.xml', mime: 'application/xml', ubl_xml: xml }, o || {});

// ───────────── basis ─────────────

test('bedragen: NL- en EN-notatie, teken, exact in centen', () => {
  assert.equal(K.bedragNaarCenten('€ 1.234,56'), 123456);
  assert.equal(K.bedragNaarCenten('1,234.56'), 123456);
  assert.equal(K.bedragNaarCenten('1234,56'), 123456);
  assert.equal(K.bedragNaarCenten('-12,50'), -1250);
  assert.equal(K.bedragNaarCenten('12,50-'), -1250);
  assert.equal(K.bedragNaarCenten('12.345'), null);
  assert.equal(K.bedragNaarCenten('1.234.56'), null);
  assert.equal(K.decimaalNaarCenten('1428.5'), 142850);
  assert.equal(K.decimaalNaarCenten('-0.02'), -2);
  assert.equal(K.decimaalNaarCenten('0.105'), 11);
  assert.equal(K.decimaalNaarCenten('abc'), null);
  assert.deepEqual(K.bedragenIn('BTW 21%   247,92   (over 1.180,58)'), [24792, 118058]);
});

test('datums: dd-mm-jjjj, ISO, maandnaam; ongeldige dag weigeren', () => {
  assert.equal(K.leesDatum('12-10-2026'), '2026-10-12');
  assert.equal(K.leesDatum('2026-10-12'), '2026-10-12');
  assert.equal(K.leesDatum('12 oktober 2026'), '2026-10-12');
  assert.equal(K.leesDatum('3 Oct. 2026'), '2026-10-03');
  assert.equal(K.leesDatum('31-02-2026'), null);
  assert.equal(K.leesDatum('12/13/2026'), null);
});

test('IBAN mod-97: synthetisch geldig, NL00TEST… ongeldig, landlengte', () => {
  assert.ok(K.ibanMod97(IBAN.A));
  assert.ok(K.ibanMod97(spatie(IBAN.A).toLowerCase()));
  assert.equal(K.ibanMod97('NL00TEST0000000101'), false);
  assert.equal(K.ibanMod97(IBAN.A + '1'), false);
  assert.ok(K.ibanMod97('GB82WEST12345698765432'));   // voorbeeld uit de norm
  assert.equal(K.ibanMod97('GB82WEST12345698765431'), false);
  const i = K.ibansIn('Betaal op IBAN ' + spatie(IBAN.A) + ' BIC TESTNL2A, of NL00 TEST 0000 0001 01');
  assert.deepEqual(i.map((x) => [x.iban, x.geldig]), [[IBAN.A, true]]);
  const fout = K.ibansIn('IBAN: NL00 TEST 0000 0001 01');
  assert.deepEqual(fout.map((x) => [x.iban, x.geldig]), [['NL00TEST0000000101', false]]);
});

test('BSN-elfproef', () => {
  assert.ok(K.bsnElfproef('111222333'));
  assert.ok(K.bsnElfproef('1112.22.333'));
  assert.equal(K.bsnElfproef('111222334'), false);
  assert.equal(K.bsnElfproef('000000000'), false);
  assert.equal(K.bsnElfproef('12345678'), false);
});

// ───────────── UBL ─────────────

test('UBL 2.1 / SI-UBL 2.0 Invoice: velden, centen, KvK, IBAN, kenmerk, betaalwijze', () => {
  const u = K.leesUbl(ubl());
  assert.equal(u.ok, true);
  assert.equal(u.soort, 'factuur');
  assert.equal(u.si_ubl, true);
  assert.equal(u.nummer, 'VB-2026-0413');
  assert.equal(u.factuurdatum, '2026-10-12');
  assert.equal(u.vervaldatum, '2026-11-11');
  assert.deepEqual([u.excl, u.btw, u.incl], [118058, 24792, 142850]);
  assert.equal(u.leverancier.naam, 'Leverancier A & Zn B.V.');
  assert.equal(u.leverancier.kvk, '99100001');
  assert.equal(u.leverancier.btw, 'NL999999999B01');
  assert.equal(u.iban, IBAN.A);
  assert.equal(u.kenmerk, '1234567890123456');
  assert.equal(u.betaalwijze_hint, 'zelf');
  assert.equal(u.valuta, 'EUR');
});

test('UBL zonder voorvoegsels (standaard-namespace) leest hetzelfde', () => {
  const u = K.leesUbl(ubl({ prefix: false }));
  assert.equal(u.ok, true);
  assert.deepEqual([u.nummer, u.incl, u.iban], ['VB-2026-0413', 142850, IBAN.A]);
});

test('UBL CreditNote: bedragen negatief, vervaldatum uit PaymentMeans', () => {
  const u = K.leesUbl(ubl({ root: 'CreditNote', nummer: 'CN-77', excl: '100.00', btw: '21.00', incl: '121.00' }));
  assert.equal(u.soort, 'creditnota');
  assert.deepEqual([u.excl, u.btw, u.incl], [-10000, -2100, -12100]);
  assert.equal(u.vervaldatum, '2026-11-11');
  const u2 = K.leesUbl(ubl({ typecode: '381', incl: '50.00', excl: '50.00', btw: '0.00' }));
  assert.equal(u2.soort, 'creditnota');
  assert.equal(u2.incl, -5000);
});

test('UBL incasso (code 59 + mandaat) en vooruitbetaald', () => {
  const u = K.leesUbl(ubl({ betaalcode: '59' }));
  assert.equal(u.betaalwijze_hint, 'incasso');
  assert.deepEqual(u.klant_ibans, [IBAN.GH]);
  const v = K.leesUbl(ubl({ vooraf: '1428.50', tebetalen: '0.00' }));
  assert.equal(v.betaalwijze_hint, 'betaald');
});

test('UBL weigert DOCTYPE/ENTITY en kapotte XML; ander XML is geen UBL', () => {
  assert.equal(K.leesUbl('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Invoice/>').reden, 'xml_doctype');
  assert.equal(K.leesUbl('<Invoice><ID>1</Invoice>').ok, false);
  assert.equal(K.leesUbl('<Invoice><ID>1</ID>').ok, false);
  assert.equal(K.leesUbl('<Bestelling><ID>1</ID></Bestelling>').reden, 'geen_ubl_factuur');
  assert.equal(K.leesUbl(ubl() + '<Invoice><ID>2</ID></Invoice>').ok, false, 'twee wortels');
  assert.equal(K.leesUbl(ubl() + 'rommel').ok, false, 'losse tekst na de wortel');
  const sbd = '<StandardBusinessDocument><Header/>' + ubl().replace(/^<\?xml[^>]*>/, '') + '</StandardBusinessDocument>';
  assert.equal(K.leesUbl(sbd).nummer, 'VB-2026-0413');
});

// ───────────── regex-velden ─────────────

test('PDF-tekst: velden uit de vluchtige tekst', () => {
  const v = K.leesPdfTekst(pdfA());
  assert.equal(v.nummer, 'VB-2026-0412');
  assert.equal(v.factuurdatum, '2026-10-12');
  assert.equal(v.vervaldatum, '2026-11-11');
  assert.deepEqual([v.excl, v.btw, v.incl], [118058, 24792, 142850]);
  assert.equal(v.valuta, 'EUR');
  assert.deepEqual(v.ibans.map((x) => x.iban), [IBAN.A]);
  assert.equal(v.kenmerk, 'VB-2026-0412');
  assert.deepEqual(v.kvks, ['99100001']);
  assert.deepEqual(v.btwnrs, ['NL999999999B01']);
});

test('PDF-tekst: btw over twee tarieven opgeteld, betalingstermijn → vervaldatum', () => {
  const t = 'Factuur nr. 2026/88\nFactuurdatum: 1 oktober 2026\nBetalingstermijn: 14 dagen\nTotaal excl. btw 200,00\nBTW 9% 9,00\nBTW 21% 21,00\nTotaal incl. btw 230,00';
  const v = K.leesPdfTekst(t);
  assert.equal(v.nummer, '2026/88');
  assert.equal(v.vervaldatum, '2026-10-15');
  assert.deepEqual([v.excl, v.btw, v.incl], [20000, 3000, 23000]);
});

// ───────────── fixtures besliskader ─────────────

test('gewone factuur: voorstel Tolgaarde, zelf betalen, alle controles geslaagd, bevestigen mag', () => {
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA())] }, ctxBasis());
  assert.equal(r.facturen.length, 1);
  const f = r.facturen[0];
  assert.equal(f.status, 'te_beoordelen');
  assert.equal(f.leverancier_id, LEV_A.id);
  assert.equal(f.entiteit, 'tolgaarde');
  assert.equal(f.betaalwijze, 'zelf');
  assert.equal(f.iban, IBAN.A);
  assert.equal(f.iban_nieuw, false);
  assert.equal(f.intern, null);
  assert.ok(f.controles.every((c) => c.ok), JSON.stringify(f.controles));
  assert.deepEqual(f.geslaagd.sort(), ['bedragen', 'datums', 'drempel', 'iban_mod97', 'teken', 'valuta']);
  assert.ok(f.redenen.includes('Naam Tolgaarde op de factuur'));
  assert.ok(f.redenen.includes('Leverancier factureert eerder aan Tolgaarde'));
  assert.equal(f.bevestigen.ok, true);
  for (const b of f.besluiten) assert.ok(K.BESLUIT_BRONNEN.includes(b.bron));
  for (const stap of ['dubbel', 'soort', 'patientkenmerk', 'velden', 'entiteit', 'geen_factuur', 'betaalwijze', 'validatie']) assert.ok(f.besluiten.some((b) => b.stap === stap), 'besluit voor stap ' + stap);
});

test('fixture dubbele factuur: zelfde leverancier + nummer + bedrag → dubbel + signaal; zelfde bestand ook', () => {
  const ctx = ctxBasis({ bestaandeFacturen: [{ id: 'f000000000000001', leverancier_id: LEV_A.id, nummer: 'VB 2026 0412', incl: 142850 }] });
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA())] }, ctx);
  assert.equal(r.facturen[0].status, 'dubbel');
  assert.deepEqual(r.signalen, [{ soort: 'dubbele_factuur', factuur_document: r.facturen[0].document, van: 'f000000000000001' }]);
  assert.equal(r.facturen[0].bevestigen.ok, false);
  // ander bedrag = andere factuur
  const r2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ incl: '€ 1.428,51', btw: '247,93' }))] }, ctx);
  assert.equal(r2.facturen[0].status, 'te_beoordelen');
  // zelfde bestand (sha256) al bekend
  const d = doc(pdfA());
  const r3 = K.beslisBericht({ bericht: BERICHT_A, documenten: [d] }, ctxBasis({ bekendeSha256: [d.sha256] }));
  assert.equal(r3.facturen.length, 0);
  assert.equal(r3.documenten[0].uitkomst, 'dubbel');
  assert.equal(r3.signalen[0].zelfde_bestand, true);
});

test('fixture orderbevestiging: geen factuur (ook met "is geen factuur" en "u ontvangt de factuur")', () => {
  const t = 'Leverancier A B.V.\nORDERBEVESTIGING 55123\nDatum: 10-10-2026\nHartelijk dank voor uw bestelling.\nTotaal 1.428,50\nDeze orderbevestiging is geen factuur. U ontvangt de factuur na levering.';
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t)] }, ctxBasis());
  assert.equal(r.facturen[0].status, 'geen_factuur');
  assert.match(r.facturen[0].redenen[0], /orderbevestiging zonder factuurwoord/);
  // een factuur die naar de orderbevestiging verwijst, blijft een factuur
  const r2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ extra: 'Uw orderbevestiging 55123' }))] }, ctxBasis());
  assert.equal(r2.facturen[0].status, 'te_beoordelen');
  // register "geen factuur"
  const r3 = K.beslisBericht({ bericht: { afzender: 'x@leverancier-a.example', onderwerp: 'Nieuwsbrief oktober' }, documenten: [doc(pdfA())] }, ctxBasis({ geenFactuur: [{ patroon: 'nieuwsbrief' }] }));
  assert.equal(r3.facturen[0].status, 'geen_factuur');
});

test('fixture nieuw IBAN bij bekende leverancier: iban_nieuw, Bevestigen geblokkeerd tot Nagebeld', () => {
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ iban: IBAN.A2 }))] }, ctxBasis());
  const f = r.facturen[0];
  assert.equal(f.leverancier_id, LEV_A.id, 'leverancier herkend via KvK, niet via het IBAN');
  assert.equal(f.iban, IBAN.A2);
  assert.equal(f.iban_nieuw, true);
  assert.ok(f.redenen.includes('Nieuw IBAN voor een bekende leverancier: eerst nabellen'));
  assert.equal(f.bevestigen.ok, false);
  assert.ok(f.bevestigen.redenen.includes('nieuw IBAN: eerst nabellen'));
  const s = K.statusOvergang('te_beoordelen', 'bevestigen', f);
  assert.equal(s.ok, false);
  assert.match(s.reden, /nabellen/);
  const n = K.nagebeld(f, 'eigenaar', '2026-10-22T10:00:00+02:00');
  assert.deepEqual(n.leverancier_iban, [{ leverancier_id: LEV_A.id, iban: IBAN.A2, toegevoegd_door: 'eigenaar', toegevoegd_op: '2026-10-22T10:00:00+02:00' }]);
  assert.deepEqual(n.factuur.nagebeld_ibans, [IBAN.A2]);
  assert.equal(n.besluit.bron, 'mens');
  const na = Object.assign({}, f, n.factuur);
  assert.equal(K.magBevestigen(na).ok, true);
  assert.deepEqual(K.statusOvergang('te_beoordelen', 'bevestigen', na), { ok: true, naar: 'in_wachtrij' });
  assert.throws(() => K.nagebeld(Object.assign({}, f, { iban_nieuw: false }), 'eigenaar', 'x'), /geen nieuw IBAN/);
  // nabellen hangt aan het IBAN: daarna een ander (nieuw) IBAN invullen → opnieuw geblokkeerd
  const ander = maakIban('NL', 'TEST', '0000000777');
  const herpoort = K.ibanPoort({ iban: ander }, LEV_A, ctxBasis());
  assert.equal(K.magBevestigen(Object.assign({}, na, { iban: ander, ibans_betaal: [ander], ibans_onbekend: herpoort.onbekend, iban_nieuw: herpoort.iban_nieuw })).ok, false);
  // nieuwe leverancier: ook nabellen
  const r2 = K.beslisBericht({ bericht: { afzender: 'x@onbekend.example' }, documenten: [doc(pdfA().replace('KvK 99100001', 'KvK 99100099'))] }, ctxBasis());
  assert.equal(r2.facturen[0].leverancier_id, LEV_A.id, 'onbekende KvK, maar het IBAN is bekend bij leverancier A');
  assert.ok(r2.facturen[0].besluiten.some((b) => b.stap === 'leverancier' && b.toelichting === 'herkend via iban'));
  assert.equal(r2.facturen[0].iban_nieuw, false);
  const r3 = K.beslisBericht({ bericht: { afzender: 'x@onbekend.example' }, documenten: [doc(pdfA({ iban: IBAN.A2 }).replace('KvK 99100001', 'KvK 99100099'))] }, ctxBasis());
  assert.equal(r3.facturen[0].iban_nieuw, true);
  assert.match(r3.facturen[0].redenen.join(' | '), /Nieuwe leverancier/);
});

test('fixture creditnota: UBL en PDF negatief, controle teken', () => {
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [ublDoc(ubl({ root: 'CreditNote', nummer: 'CN-77', excl: '100.00', btw: '21.00', incl: '121.00' }))] }, ctxBasis());
  const f = r.facturen[0];
  assert.equal(f.soort, 'creditnota');
  assert.deepEqual([f.excl, f.btw, f.incl], [-10000, -2100, -12100]);
  assert.ok(f.controles.find((c) => c.naam === 'teken').ok);
  assert.ok(f.controles.find((c) => c.naam === 'bedragen').ok);
  const t = pdfA({ titel: 'CREDITNOTA', nummer: 'CN-78', excl: '100,00', btw: '21,00', incl: '121,00' });
  const p = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t)] }, ctxBasis()).facturen[0];
  assert.equal(p.soort, 'creditnota');
  assert.deepEqual([p.excl, p.btw, p.incl], [-10000, -2100, -12100]);
  assert.equal(p.status, 'te_beoordelen');
});

test('fixture buitenlandse valuta: USD uit PDF en UBL → melding', () => {
  const t = 'Example Corp Ltd\nINVOICE\nInvoice number: INV-1001\nInvoice date: 2026-10-01\nDue date: 2026-10-31\nSubtotal 100.00\nVAT 0.00\nTotal due USD 120.00\nPlease pay by bank transfer.';
  const f = K.beslisBericht({ bericht: { afzender: 'billing@example.com' }, documenten: [doc(t)] }, ctxBasis()).facturen[0];
  assert.equal(f.valuta, 'USD');
  assert.equal(f.incl, 12000);
  const val = f.controles.find((c) => c.naam === 'valuta');
  assert.equal(val.ok, false);
  assert.equal(val.ernst, 'melding');
  assert.equal(f.controles.find((c) => c.naam === 'bedragen').ok, false, '100 + 0 ≠ 120');
  const u = K.beslisBericht({ bericht: BERICHT_A, documenten: [ublDoc(ubl({ valuta: 'GBP' }))] }, ctxBasis()).facturen[0];
  assert.equal(u.valuta, 'GBP');
  assert.match(u.redenen.join(' | '), /valuta GBP/);
});

test('fixture PDF + UBL uit één bericht = één factuur (velden uit de UBL)', () => {
  const x = ubl({ nummer: 'VB-2026-0413', klantNaam: 'Huisartsenpraktijk Tolgaarde B.V.' });
  const p = doc(pdfA({ nummer: 'VB-2026-0413' }));
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [p, ublDoc(x)] }, ctxBasis());
  assert.equal(r.facturen.length, 1);
  const f = r.facturen[0];
  assert.equal(f.document, p.sha256);
  assert.equal(f.ubl_document, sha(x));
  assert.equal(f.leverancier_naam, 'Leverancier A B.V.');
  assert.ok(f.besluiten.some((b) => b.veld === 'nummer' && b.toelichting === 'uit UBL'));
  assert.deepEqual(r.documenten.map((d) => d.rol).sort(), ['document', 'ubl_document']);
  // PDF-nummer onleesbaar, één paar met gelijk bedrag → toch één factuur
  const p2 = doc(pdfA().replace(/Factuurnummer: VB-2026-0412/, 'Ref: ---').replace(/o\.v\.v\.[^\n]*/, ''));
  const r2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [p2, ublDoc(x)] }, ctxBasis());
  assert.equal(r2.facturen.length, 1);
  // twee verschillende nummers → twee facturen
  const r3 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ nummer: 'VB-2026-0499' })), ublDoc(x)] }, ctxBasis());
  assert.equal(r3.facturen.length, 2);
});

test('fixture scan zonder tekstlaag → te_beoordelen, geen velden, wel leveranciersstem', () => {
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [{ sha256: sha('scan'), naam: 'scan.pdf', mime: 'application/pdf', tekst: '', tekstlaag: false }] }, ctxBasis());
  const f = r.facturen[0];
  assert.equal(f.status, 'te_beoordelen');
  assert.equal(f.scan, true);
  assert.equal(f.incl, null);
  assert.equal(f.nummer, null);
  assert.ok(f.redenen.includes('Scan zonder tekstlaag: velden met de hand invullen'));
  assert.equal(f.leverancier_id, LEV_A.id, 'via het afzenderdomein');
  assert.equal(f.entiteit, 'tolgaarde');
  const foto = K.beslisBericht({ bericht: null, documenten: [{ sha256: sha('foto'), naam: 'IMG_1.jpg', mime: 'image/jpeg' }] }, ctxBasis());
  assert.equal(foto.facturen[0].status, 'te_beoordelen');
  assert.equal(foto.facturen[0].entiteit, null);
});

test('fixture patiëntkenmerk → alleen eigenaar, model telt wél mee (wv3762), geen kenmerk in redenen', () => {
  const t = pdfA({ extra: 'Betreft patiënt: zie dossier\nBSN: 111222333\nGeboortedatum: 01-02-1950' });
  const mk = { factuurnummer: 'MODEL-1', entiteit_hint: 'groenhouten' };
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t, { model_kandidaat: mk })] }, ctxBasis());
  const f = r.facturen[0];
  assert.equal(f.patientkenmerk, true);
  assert.deepEqual(f.patientkenmerk_soorten, ['bsn', 'patient_geboortedatum']);
  assert.equal(f.alleen_eigenaar, true);
  assert.equal(K.zichtbaarVoor('eigenaar', f), true);
  assert.equal(K.zichtbaarVoor('praktijkmanager', f), false);
  assert.equal(K.zichtbaarVoor('onbekend', f), false);
  // wv3762 (David 21-11-2026): het kenmerk is een vlag voor David, geen rem vóór het model
  assert.ok(f.besluiten.some((b) => b.bron === 'model' && b.veld === 'entiteit'), 'modelkandidaat telt ook bij een patiëntkenmerk');
  assert.ok(f.redenen.includes('Kenmerk van patiëntgegevens: alleen de eigenaar ziet deze factuur'));
  assert.ok(!f.redenen.some((x) => /taalmodel/.test(x)));
  const uit = JSON.stringify(r);
  assert.ok(!uit.includes('111222333') && !uit.includes('1950'), 'kenmerk zelf niet in de uitkomst');
  // los BSN-achtig getal zonder label ook; factuurnummer, IBAN en KvK niet
  assert.deepEqual(K.stapPatientkenmerk(['Referentie zorg 111222333 overige tekst'.replace('Referentie zorg', 'Zorg')]).soorten, ['bsn_los']);
  assert.equal(K.stapPatientkenmerk(['Factuurnummer: 111222333']).kenmerk, false);
  assert.equal(K.stapPatientkenmerk(['IBAN ' + maakIban('NL', 'TEST', '0111222333')]).kenmerk, false);
  assert.equal(K.stapPatientkenmerk([pdfA()]).kenmerk, false);
  assert.equal(K.stapPatientkenmerk(['Aantal patiënten: 3']).kenmerk, false);
  assert.equal(K.stapPatientkenmerk(['x'], true).soorten[0], 'koerier');
  // zonder kenmerk telt de modelkandidaat wel als één stem en vult hij alleen lege velden
  const r2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA(), { model_kandidaat: mk })] }, ctxBasis());
  const f2 = r2.facturen[0];
  assert.equal(f2.nummer, 'VB-2026-0412', 'deterministische waarde wint');
  assert.equal(f2.entiteit, 'tolgaarde');
  assert.ok(f2.besluiten.some((b) => b.bron === 'model' && b.veld === 'entiteit'));
  const f3 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA())] }, ctxBasis()).facturen[0];
  assert.equal(K.zichtbaarVoor('praktijkmanager', f3), true);
  assert.equal(K.zichtbaarVoor('praktijkmanager', Object.assign({}, f3, { entiteit: 'prive' })), false);
  assert.equal(K.zichtbaarVoor('praktijkmanager', Object.assign({}, f3, { entiteit: null })), false, 'zonder entiteit kan het Privé zijn');
});

test('de factuurtekst komt niet in de uitkomst (vluchtig)', () => {
  const zin = 'ZEER-UNIEKE-ZIN-QX7 omschrijving van de levering';
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ extra: zin })), ublDoc(ubl({ notitie: 'UBL-NOTITIE-QX8' }))] }, ctxBasis());
  const uit = JSON.stringify(r);
  assert.ok(!uit.includes('QX7') && !uit.includes('QX8') && !uit.includes('Verbruiksmaterialen'));
});

// ───────────── entiteit, betaalwijze, validators ─────────────

test('entiteit: UBL-klant-KvK, tekstanker, staking, inactieve entiteit, klant-IBAN bij incasso', () => {
  const u = K.beslisBericht({ bericht: { afzender: 'x@onbekend.example' }, documenten: [ublDoc(ubl({ levKvk: '99100077', levNaam: 'Leverancier C', klantNaam: 'Een praktijk', klantKvk: '99000002', iban: IBAN.B }))] }, ctxBasis()).facturen[0];
  assert.equal(u.entiteit, 'groenhouten');
  assert.ok(u.redenen.includes('KvK van Groenhouten als klant in de UBL'));
  const anker = K.stapEntiteit({ kvks: [] }, 'Debiteur 4711-X', ctxBasis({ tekstankers: [{ tekst: 'debiteur 4711-x', entiteit: 'holding' }] }), {});
  assert.equal(anker.entiteit, 'holding');
  const staak = K.stapEntiteit({ kvks: [] }, 'Tolgaarde en Groenhouten', ctxBasis(), {});
  assert.equal(staak.entiteit, null);
  assert.match(staak.redenen[0], /Stemmen staken/);
  assert.ok(!K.stapEntiteit({ kvks: [] }, 'Tolgaarde', ctxBasis(), {}).stemmen.some((s) => s.entiteit === 'hagro'));
  const leeg = K.stapEntiteit({ kvks: [] }, 'niets', ctxBasis(), {});
  assert.equal(leeg.entiteit, null);
  const t = 'Factuur 2026-55\nFactuurdatum: 01-10-2026\nTotaal te betalen 50,00\nHet bedrag wordt automatisch afgeschreven van uw rekening ' + IBAN.GH;
  const f = K.beslisBericht({ bericht: { afzender: 'noreply@leverancier-b.example' }, documenten: [doc(t)] }, ctxBasis()).facturen[0];
  assert.equal(f.entiteit, 'groenhouten');
  assert.equal(f.betaalwijze, 'incasso');
  assert.equal(f.iban, null, 'de af te schrijven rekening is geen betaal-IBAN');
  assert.ok(f.redenen.includes('Rekening van Groenhouten staat op de factuur als af te schrijven rekening'));
});

const pick = (r) => [r.betaalwijze, r.reden];
test('betaalwijze: tekst → leverancierstandaard → bankhistorie → onbekend', () => {
  const v = {};
  assert.equal(K.stapBetaalwijze('Het totaalbedrag wordt automatisch geïncasseerd.', v, {}, {}).betaalwijze, 'incasso');
  // wv1917: "al betaald" op het stuk is geen bewijs: zelf betalen met de opmerking (de bankcontrole koppelt een echte betaling later)
  for (const t of ['Voldaan via iDEAL', 'Nog te betalen: € 0,00']) assert.deepEqual(pick(K.stapBetaalwijze(t, v, {}, {})), ['zelf', K.ZEGT_BETAALD], t);
  assert.equal(K.stapBetaalwijze('Gelieve binnen 30 dagen te voldoen', v, {}, {}).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('Dit bedrag dient binnen 14 dagen te worden voldaan; te betalen vóór 1-11', v, {}, {}).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('', v, {}, { leverancier: LEV_B }).betaalwijze, 'incasso');
  const bh = K.stapBetaalwijze('', v, {}, { leverancier: { bankhistorie: { incasso: 4, zelf: 1 } } });
  assert.deepEqual([bh.betaalwijze, bh.besluiten[0].bron], ['incasso', 'bank']);
  assert.equal(K.stapBetaalwijze('', v, {}, { leverancier: { bankhistorie: { incasso: 1 } } }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('', { betaalwijze_hint: 'incasso' }, {}, { leverancier: LEV_A }).betaalwijze, 'incasso', 'UBL wint van de leverancierstandaard');
  const f = K.beslisBericht({ bericht: { afzender: 'x@onbekend.example' }, documenten: [doc('Factuur 9\nFactuurdatum: 01-10-2026\nTotaal 50,00')] }, ctxBasis()).facturen[0];
  assert.equal(f.betaalwijze, 'onbekend');
  assert.ok(f.bevestigen.redenen.includes('betaalwijze onbekend'));
  assert.ok(f.bevestigen.redenen.includes('geen entiteit'));
});

test('wv4712 betaalwijze uit ctx.betaalHistorie: alleen bekende leverancier, incasso ≥ 2 / zelf ≥ 3 bij ≥ 80 %, nooit betaald, nooit eigen rekening', () => {
  const IB = 'NL91ABNA0417164300', EIGEN = 'NL02ABNA0123456789';
  const gevraagd = [];
  const ctxH = (h) => ({ entiteiten: [{ sleutel: 'tg', ibans: [EIGEN] }], betaalHistorie: (ib) => { gevraagd.push(ib); return h; } });
  const lev = { id: 'l1', ibans: [IB] };
  const r1 = K.stapBetaalwijze('', {}, ctxH({ incasso: 2, zelf: 0, anders: 0 }), { leverancier: lev });
  assert.deepEqual([r1.betaalwijze, r1.besluiten[0].bron], ['incasso', 'bank']);
  assert.match(r1.reden, /2 van de 2 eerdere betalingen aan deze rekening waren incasso's/);
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 0, zelf: 2, anders: 0 }), { leverancier: lev }).betaalwijze, 'onbekend', 'zelf pas vanaf 3');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 0, zelf: 5, anders: 0 }), { leverancier: lev }).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 8, zelf: 3, anders: 0 }), { leverancier: lev }).betaalwijze, 'onbekend', '73 % is te gemengd');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 0, zelf: 3, anders: 2 }), { leverancier: lev }).betaalwijze, 'onbekend', 'iDEAL/pas telt in het totaal');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 0, zelf: 0, anders: 9 }), { leverancier: lev }).betaalwijze, 'onbekend', 'nooit betaald uit historie');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 9 }), {}).betaalwijze, 'onbekend', 'zonder leverancier niets');
  // tekst en leveranciersstandaard gaan voor
  assert.equal(K.stapBetaalwijze('Gelieve binnen 30 dagen te voldoen', {}, ctxH({ incasso: 9, zelf: 0, anders: 0 }), { leverancier: lev }).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('', {}, ctxH({ incasso: 0, zelf: 9, anders: 0 }), { leverancier: Object.assign({ standaard_betaalwijze: 'incasso' }, lev) }).betaalwijze, 'incasso');
  // eigen rekening op het stuk (interne factuur) gaat niet naar de historie
  gevraagd.length = 0;
  K.stapBetaalwijze('', { iban: EIGEN }, ctxH({ incasso: 0, zelf: 0, anders: 0 }), { leverancier: { id: 'l2', ibans: [] } });
  assert.equal(gevraagd.length, 0);
  K.stapBetaalwijze('', { iban: 'NL20INGB0001234567' }, ctxH({ incasso: 0, zelf: 0, anders: 0 }), { leverancier: lev });
  assert.deepEqual(gevraagd[0], [IB, 'NL20INGB0001234567']);
  // zonder beller (schakelaar uit) het oude gedrag
  assert.equal(K.stapBetaalwijze('', {}, { entiteiten: [] }, { leverancier: lev }).betaalwijze, 'onbekend');
});

test('wv2143: € 2.500-waarschuwing stil bij > 3 eerdere betalingen binnen de band; anders blijft hij', () => {
  const basis = { soort: 'factuur', excl: 330579, btw: 69421, incl: 400000, factuurdatum: '2026-10-01', vervaldatum: '2026-10-31', valuta: 'EUR', entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A };
  const tx = (bedragen) => bedragen.map((b, i) => ({ id: 't' + i, boekdatum: '2026-0' + (i + 1) + '-15', bedrag_centen: -b }));
  let vraag = null;
  const ctx = (bedragen) => ctxBasis({ eerdereBetalingen: (q) => { vraag = q; return tx(bedragen); } });
  const dv = (f, lev, bedragen) => K.valideer(f, ctx(bedragen), { leverancier: lev }).controles.find((x) => x.naam === 'drempel_vast');
  const vier = [350000, 380000, 420000, 360000];
  // 5e betaling (4 eerdere) binnen 0,8× laagste – 1,2× op één na hoogste: stil (info, geen waarschuwing)
  const stil = dv(basis, LEV_A, vier);
  assert.deepEqual([stil.ok, stil.ernst], [true, 'info']);
  assert.match(stil.reden, /4 eerdere betalingen aan deze tegenpartij, band € 2\.800,00 – € 4\.560,00$/);
  // een regel die alleen de eigenaar ziet (oudere bankhistorie, POT) telt mee, maar dan geen bedragen in de tekst (tenzij de factuur zelf alleen-eigenaar is)
  const ae = (f) => K.valideer(f, ctxBasis({ eerdereBetalingen: () => tx(vier).map((t, i) => Object.assign(t, { alleen_eigenaar: i === 0 })) }), { leverancier: LEV_A }).controles.find((x) => x.naam === 'drempel_vast');
  assert.deepEqual([ae(basis).ok, /€ 2\.800/.test(ae(basis).reden)], [true, false]);
  assert.match(ae(Object.assign({}, basis, { alleen_eigenaar: true })).reden, /€ 2\.800,00/);
  assert.deepEqual([vraag.ibans, vraag.van, vraag.tot], [[IBAN.A], '2025-10-01', '2026-10-01'], 'IBAN van factuur en leverancier, 12 maanden vóór de factuurdatum');
  assert.deepEqual(K.valideer(basis, ctx(vier), { leverancier: Object.assign({}, LEV_A, { mediaan: { tolgaarde: 380000 } }) }).controles.filter((x) => !x.ok), [], 'geen enkele waarschuwing meer');
  // drie eerdere (dit is de 4e betaling): waarschuwing
  assert.equal(dv(basis, LEV_A, vier.slice(0, 3)).ok, false, '≤ 3 eerdere');
  // buiten de band: boven 1,2× het op één na hoogste (420.000 telt als uitschieter niet mee: 1,2 × 380.000 = 456.000)
  assert.equal(dv(Object.assign({}, basis, { incl: 456000 }), LEV_A, vier).ok, true);
  assert.equal(dv(Object.assign({}, basis, { incl: 456001 }), LEV_A, vier).ok, false, 'boven de band');
  assert.equal(dv(Object.assign({}, basis, { incl: 279999 }), LEV_A, vier).ok, false, 'onder 0,8× het laagste');
  // één grote eerdere uitschieter rekt de band niet op
  assert.equal(dv(Object.assign({}, basis, { incl: 900000 }), LEV_A, [350000, 360000, 370000, 1000000]).ok, false);
  // nieuw IBAN (niet bij de leverancier bekend), geen leverancier, tweede onbekend IBAN op het stuk: altijd waarschuwen
  assert.equal(dv(Object.assign({}, basis, { iban: IBAN.A2 }), LEV_A, vier).ok, false, 'nieuw IBAN');
  assert.equal(dv(basis, null, vier).ok, false, 'onbekende leverancier = IBAN niet nagebeld');
  assert.equal(dv(Object.assign({}, basis, { ibans_betaal: [IBAN.A, IBAN.A2] }), LEV_A, vier).ok, false, 'tweede IBAN op de factuur');
  // andere valuta en bedrag dat alleen Claude las: waarschuwen; afgevinkt telt weer
  assert.equal(dv(Object.assign({}, basis, { valuta: 'USD' }), LEV_A, vier).ok, false);
  assert.equal(dv(Object.assign({}, basis, { valuta: null }), LEV_A, vier).ok, false, 'ontbrekende valuta (review MOET 1)');
  assert.equal(dv(Object.assign({}, basis, { factuurdatum: null }), LEV_A, vier).ok, false, 'geen factuurdatum: geen terugval op vandaag (review MOET 2)');
  assert.equal(dv(Object.assign({}, basis, { model_zonder_steun: ['incl'] }), LEV_A, vier).ok, false);
  assert.equal(dv(Object.assign({}, basis, { model_zonder_steun: ['incl'], model_afgevinkt: ['incl'] }), LEV_A, vier).ok, true);
  // zonder bankhistorie (beller levert niets) blijft het oude gedrag
  assert.equal(K.valideer(basis, ctxBasis(), { leverancier: LEV_A }).controles.find((x) => x.naam === 'drempel_vast').ok, false);
  // incasso zonder IBAN op de factuur: via de incassant-id's van de leverancier; en de factuur zelf gaat mee (koppeling uitsluiten)
  dv(Object.assign({}, basis, { iban: null, betaalwijze: 'incasso', id: 'f1' }), Object.assign({}, LEV_B, { incassant_ids: [' nl00zzz123 '] }), vier);
  assert.deepEqual([vraag.ibans, vraag.incassant_ids, vraag.factuur], [[IBAN.B], ['NL00ZZZ123'], 'f1']);
  // onder de drempel: geen controle; aan de beslisBericht-kant zet model_zonder_steun vóór valideer
  assert.equal(dv(Object.assign({}, basis, { excl: 100000, btw: 21000, incl: 121000 }), LEV_A, vier), undefined);
});

test('validators: ±0,02, datums, 3× mediaan, mod-97, eigen IBAN fout/intern', () => {
  const basis = { soort: 'factuur', excl: 10000, btw: 2100, incl: 12102, factuurdatum: '2026-10-01', vervaldatum: '2026-10-31', valuta: 'EUR', entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A };
  const c = (f, lev) => Object.fromEntries(K.valideer(f, ctxBasis(), { leverancier: lev }).controles.map((x) => [x.naam, x]));
  assert.equal(c(basis).bedragen.ok, true);
  assert.equal(c(Object.assign({}, basis, { incl: 12103 })).bedragen.ok, false);
  assert.equal(c(Object.assign({}, basis, { excl: null, btw: null })).bedragen.ok, false, 'niet na te rekenen = melding');
  assert.equal(c(Object.assign({}, basis, { excl: null, btw: 21694, incl: 12500 })).bedrag_volgorde.ok, false);
  assert.equal(c(basis).drempel_vast, undefined);
  assert.equal(c(Object.assign({}, basis, { excl: 826446, btw: 173554, incl: 1000000 })).drempel_vast.ok, false, 'boven € 2.500');
  assert.equal(c(Object.assign({}, basis, { vervaldatum: '2026-09-01' })).datums.ok, false);
  assert.equal(c(Object.assign({}, basis, { factuurdatum: '2026-12-31', vervaldatum: '2027-01-30' })).datums.ok, false);
  assert.equal(c(Object.assign({}, basis, { factuurdatum: '2025-01-01', vervaldatum: '2025-01-31' })).datums.ok, false);
  assert.equal(c(basis, LEV_A).drempel.ok, true);
  assert.equal(c(Object.assign({}, basis, { incl: 150001, excl: 123967, btw: 26034 }), LEV_A).drempel.ok, false);
  const ongeldig = c(Object.assign({}, basis, { iban: 'NL00TEST0000000101' }));
  assert.deepEqual([ongeldig.iban_mod97.ok, ongeldig.iban_mod97.ernst], [false, 'fout']);
  assert.equal(K.magBevestigen(Object.assign({ status: 'te_beoordelen', controles: Object.values(ongeldig) }, basis, { iban: 'NL00TEST0000000101' })).ok, false);
  assert.equal(K.magBevestigen(Object.assign({ status: 'te_beoordelen', controles: Object.values(ongeldig) }, basis, { iban: 'NL00TEST0000000101', betaalwijze: 'incasso' })).ok, true, 'IBAN-fout blokkeert alleen bij zelf betalen');
  const zelf = K.valideer(Object.assign({}, basis, { iban: IBAN.TG }), ctxBasis(), {});
  assert.equal(zelf.controles.find((x) => x.naam === 'iban_eigen').ernst, 'fout');
  const intern = K.valideer(Object.assign({}, basis, { iban: IBAN.HOLD }), ctxBasis(), {});
  assert.equal(intern.intern, 'holding');
  assert.equal(K.ibanPoort(Object.assign({}, basis, { iban: IBAN.HOLD }), null, ctxBasis()).iban_nieuw, false);
});

test('rekening-courant: Holding factureert Tolgaarde → intern, geen nabellen', () => {
  const t = 'PNN Holding\nFactuur RC-2026-10\nAan: Huisartsenpraktijk Tolgaarde B.V.\nFactuurdatum: 01-10-2026\nVervaldatum: 31-10-2026\nTotaal excl. btw 1.000,00\nBTW 0,00\nTotaal te betalen 1.000,00\nGraag overmaken op ' + IBAN.HOLD;
  const f = K.beslisBericht({ bericht: null, documenten: [doc(t)] }, ctxBasis()).facturen[0];
  assert.equal(f.intern, 'holding');
  assert.equal(f.iban_nieuw, false);
  assert.ok(f.redenen.includes('Interne factuur: betaling aan Holding'));
});

// ───────────── leren ─────────────

test('leren uit een bevestiging met wijziging: nieuwe leveranciersstandaard + melding', () => {
  const l = K.leerUitBevestiging({ entiteit: 'tolgaarde', betaalwijze: 'zelf' }, { entiteit: 'groenhouten', betaalwijze: 'zelf' }, LEV_A);
  assert.deepEqual(l.wijzigingen, [{ veld: 'standaard_entiteit', van: 'tolgaarde', naar: 'groenhouten', reden: 'aangepast bij bevestigen' }]);
  assert.equal(l.melding, 'Aangepast — wordt onthouden voor Leverancier A B.V.');
  assert.equal(l.besluiten[0].bron, 'mens');
  const geen = K.leerUitBevestiging({ entiteit: 'tolgaarde', betaalwijze: 'zelf' }, { entiteit: 'tolgaarde', betaalwijze: 'zelf' }, LEV_A);
  assert.deepEqual([geen.wijzigingen, geen.melding], [[], null]);
  const eerst = K.leerUitBevestiging({ entiteit: 'pot', betaalwijze: 'incasso' }, { entiteit: 'pot', betaalwijze: 'incasso' }, { naam: 'Nieuw B.V.' });
  assert.deepEqual(eerst.wijzigingen.map((w) => [w.veld, w.naar, w.reden]), [['standaard_entiteit', 'pot', 'eerste bevestiging'], ['standaard_betaalwijze', 'incasso', 'eerste bevestiging']]);
  assert.equal(eerst.melding, null);
  assert.deepEqual(K.leerUitBevestiging({ entiteit: 'a' }, { entiteit: 'b' }, null).wijzigingen, []);
});

// ───────────── statusovergangen ─────────────

test('statusovergangen: precies de tabel uit § 4.4, elke andere combinatie geweigerd', () => {
  const ok = { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A, opdracht_status: 'wacht', modus: 'concept' };
  const geldig = new Set(K.STATUS_OVERGANGEN.map((o) => (o[0] || '—') + '|' + o[1]));
  let geweigerd = 0, toegestaan = 0;
  for (const van of [null].concat(K.STATUSSEN)) {
    for (const g of K.GEBEURTENISSEN) {
      const r = K.statusOvergang(van, g, ok);
      if (geldig.has((van || '—') + '|' + g)) {
        const alt = Object.assign({}, ok, { modus: 'versturen' }, van === 'te_beoordelen' && g === 'bevestigen' ? {} : {});
        assert.ok(r.ok || K.statusOvergang(van, g, alt).ok, (van || '—') + ' ' + g + ' hoort te kunnen');
        toegestaan++;
      } else { assert.equal(r.ok, false, (van || '—') + ' ' + g + ' hoort geweigerd'); assert.equal(r.fout, 'ongeldige_overgang'); geweigerd++; }
    }
  }
  assert.equal(toegestaan, 20);   // wv3074: concept_klaar → concept_verdwenen, concept_verwijderd → verzonden_gezien; wv4490: te_beoordelen → met_de_hand_gezien
  assert.equal(geweigerd, (K.STATUSSEN.length + 1) * K.GEBEURTENISSEN.length - 20);
  assert.equal(K.statusOvergang('bestaat_niet', 'bevestigen').fout, 'onbekende_status');
  assert.equal(K.statusOvergang('te_beoordelen', 'betalen').fout, 'onbekende_gebeurtenis');
});

test('statusovergangen: voorwaarden (privé, terugdraaien na claimen, modus)', () => {
  assert.deepEqual(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A }), { ok: true, naar: 'in_wachtrij' });
  assert.deepEqual(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'prive', betaalwijze: 'incasso' }), { ok: true, naar: 'prive_archief' });
  assert.equal(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'tolgaarde', betaalwijze: 'onbekend' }).ok, false);
  assert.equal(K.statusOvergang('te_beoordelen', 'bevestigen', { betaalwijze: 'zelf' }).ok, false);
  assert.match(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'tolgaarde', betaalwijze: 'zelf' }).reden, /zonder IBAN/);
  assert.match(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: 'NL00TEST0000000101' }).reden, /IBAN-fout/);
  assert.match(K.statusOvergang('te_beoordelen', 'bevestigen', { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A2, iban_nieuw: true, ibans_onbekend: [IBAN.A2], nagebeld_op: 'x', nagebeld_ibans: [IBAN.B] }).reden, /nabellen/);
  assert.equal(K.statusOvergang('in_wachtrij', 'terugdraaien', { opdracht_status: 'opgehaald' }).ok, false);
  assert.deepEqual(K.statusOvergang('in_wachtrij', 'terugdraaien', { opdracht_status: 'wacht' }), { ok: true, naar: 'te_beoordelen' });
  assert.deepEqual(K.statusOvergang('prive_archief', 'terugdraaien', {}), { ok: true, naar: 'te_beoordelen' });
  assert.deepEqual(K.statusOvergang('wordt_verstuurd', 'gelukt', { modus: 'concept' }), { ok: true, naar: 'concept_klaar' });
  assert.deepEqual(K.statusOvergang('wordt_verstuurd', 'gelukt', { modus: 'versturen' }), { ok: true, naar: 'verstuurd' });
  assert.equal(K.statusOvergang('wordt_verstuurd', 'gelukt', {}).ok, false);
  assert.equal(K.statusOvergang('verzending_mislukt', 'opnieuw_proberen', { entiteit: 'prive' }).ok, false);
  // wv3074: weggegooid concept → concept_verwijderd; alleen Verzonden haalt hem daar weer uit (nooit terug de wachtrij in)
  assert.deepEqual(K.statusOvergang('concept_klaar', 'concept_verdwenen', {}), { ok: true, naar: 'concept_verwijderd' });
  assert.deepEqual(K.statusOvergang('concept_verwijderd', 'verzonden_gezien', {}), { ok: true, naar: 'verstuurd' });
  for (const g of K.GEBEURTENISSEN) if (g !== 'verzonden_gezien') assert.equal(K.statusOvergang('concept_verwijderd', g, { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A, modus: 'concept' }).ok, false, g);
  for (const van of K.STATUSSEN) if (van !== 'concept_klaar') assert.equal(K.statusOvergang(van, 'concept_verdwenen', {}).ok, false, van);
  // wv4490: David stuurde hem zelf → met_de_hand; alleen vanuit te_beoordelen, en daarna kan hij nergens meer heen (nooit nog eens versturen)
  assert.deepEqual(K.statusOvergang('te_beoordelen', 'met_de_hand_gezien', {}), { ok: true, naar: 'met_de_hand' });
  assert.deepEqual(K.statusOvergang('in_wachtrij', 'met_de_hand_gezien', { opdracht_status: 'wacht' }), { ok: true, naar: 'met_de_hand' });
  assert.equal(K.statusOvergang('in_wachtrij', 'met_de_hand_gezien', { opdracht_status: 'opgehaald' }).ok, false, 'al opgehaald = te laat');
  for (const van of [null].concat(K.STATUSSEN)) if (van !== 'te_beoordelen') assert.equal(K.statusOvergang(van, 'met_de_hand_gezien', {}).ok, false, String(van));
  for (const g of K.GEBEURTENISSEN) assert.equal(K.statusOvergang('met_de_hand', g, { entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: IBAN.A, modus: 'versturen', opdracht_status: 'wacht' }).ok, false, g);
  // privé komt langs geen enkele weg in de wachtrij
  for (const van of [null].concat(K.STATUSSEN)) for (const g of K.GEBEURTENISSEN) {
    const r = K.statusOvergang(van, g, { entiteit: 'prive', betaalwijze: 'zelf', iban: IBAN.A, opdracht_status: 'wacht', modus: 'versturen' });
    assert.ok(!(r.ok && r.naar === 'in_wachtrij'), 'privé naar in_wachtrij via ' + (van || '—') + ' ' + g);
  }
});

test('betaalspoor: begin per betaalwijze, onbekend kan niet, alleen de tabel', () => {
  assert.equal(K.betaalspoorBegin('zelf'), 'te_betalen');
  assert.equal(K.betaalspoorBegin('incasso'), 'incasso_verwacht');
  assert.equal(K.betaalspoorBegin('betaald'), 'betaald_vooraf');
  assert.throws(() => K.betaalspoorBegin('onbekend'), /onbekend/);
  const geldig = new Set(K.BETAALSPOOR_OVERGANGEN.map((o) => o[0] + '|' + o[1]));
  const gebeurtenissen = [...new Set(K.BETAALSPOOR_OVERGANGEN.map((o) => o[1]))].concat(['betalen']);
  for (const van of K.BETAALSPOREN) for (const g of gebeurtenissen) assert.equal(K.betaalspoorOvergang(van, g).ok, geldig.has(van + '|' + g), van + ' ' + g);
  assert.deepEqual(K.betaalspoorOvergang('te_betalen', 'ingevoerd_in_bank'), { ok: true, naar: 'ingevoerd' });
  assert.deepEqual(K.betaalspoorOvergang('ingevoerd', 'ongedaan'), { ok: true, naar: 'te_betalen' });
  assert.deepEqual(K.betaalspoorOvergang('incasso_verwacht', 'toch_zelf_betalen'), { ok: true, naar: 'te_betalen' });
  assert.equal(K.betaalspoorOvergang('betaald_gezien', 'bankmatch').ok, false);
});

// ───────────── opdracht, claimen, verstuur_na ─────────────

test('opdracht: pas na verstuur_na, 30 min, max 3 pogingen, tweede gelukt verandert niets, terugdraaien alleen bij wacht', () => {
  const t0 = Date.parse('2026-10-22T13:00:00Z');
  const op = { status: 'wacht', verstuur_na: '2026-10-22T14:00:00.000Z', poging: 0 };
  assert.equal(K.claimbaar(op, t0).claim, false);
  const c1 = K.opdrachtOvergang(op, 'claim', Date.parse('2026-10-22T14:00:00Z'));
  assert.deepEqual([c1.ok, c1.naar, c1.poging, c1.factuur], [true, 'opgehaald', 1, 'koerier_haalt_op']);
  const opg = { status: 'opgehaald', opgehaald_op: c1.opgehaald_op, poging: 1 };
  assert.equal(K.opdrachtOvergang(opg, 'terugdraaien').ok, false);
  assert.equal(K.claimbaar(opg, Date.parse('2026-10-22T14:29:00Z')).claim, false);
  const c2 = K.opdrachtOvergang(opg, 'claim', Date.parse('2026-10-22T14:31:00Z'));
  assert.deepEqual([c2.ok, c2.poging, c2.factuur], [true, 2, null]);
  assert.equal(K.opdrachtOvergang({ status: 'opgehaald', opgehaald_op: c1.opgehaald_op, poging: 3 }, 'claim', Date.parse('2026-10-22T15:00:00Z')).definitief, true);
  const m2 = K.opdrachtOvergang({ status: 'opgehaald', poging: 2 }, 'mislukt');
  assert.deepEqual([m2.naar, m2.definitief], ['mislukt', false]);
  // wv4162 (C17): mislukt pas na 30 min weer te claimen (op bijgewerkt_op); zonder leesbare tijd niet
  assert.equal(K.claimbaar({ status: 'mislukt', poging: 2, bijgewerkt_op: new Date(t0 - 31 * 60000).toISOString() }, t0).claim, true);
  assert.equal(K.claimbaar({ status: 'mislukt', poging: 2, bijgewerkt_op: new Date(t0 - 29 * 60000).toISOString() }, t0).claim, false);
  assert.equal(K.claimbaar({ status: 'mislukt', poging: 2 }, t0).claim, false);
  assert.equal(K.claimbaar({ status: 'mislukt', poging: 3, bijgewerkt_op: new Date(t0).toISOString() }, t0).definitief, true);
  const m3 = K.opdrachtOvergang({ status: 'opgehaald', poging: 3 }, 'mislukt');
  assert.deepEqual([m3.definitief, m3.factuur], [true, 'mislukt_definitief']);
  assert.equal(K.claimbaar({ status: 'mislukt', poging: 3 }, t0).claim, false);
  assert.deepEqual(K.opdrachtOvergang({ status: 'opgehaald', poging: 1 }, 'gelukt'), { ok: true, naar: 'gelukt', gewijzigd: true, factuur: 'gelukt' });
  assert.deepEqual(K.opdrachtOvergang({ status: 'gelukt', poging: 1 }, 'gelukt'), { ok: true, naar: 'gelukt', gewijzigd: false });
  assert.equal(K.opdrachtOvergang({ status: 'opgehaald', poging: 1 }, 'geweigerd').factuur, 'geweigerd');
  assert.equal(K.claimbaar({ status: 'geweigerd', poging: 1 }, t0).claim, false);
  assert.equal(K.claimbaar({ status: 'teruggedraaid', poging: 0, verstuur_na: '2026-10-22T00:00:00Z' }, t0).claim, false);
  assert.deepEqual(K.opdrachtOvergang(op, 'terugdraaien'), { ok: true, naar: 'teruggedraaid', factuur: 'terugdraaien' });
  assert.equal(K.opdrachtOvergang({ status: 'teruggedraaid' }, 'gelukt').ok, false);
  assert.throws(() => K.claimbaar(op), /nu/);
});

test('verstuur_na: volgende hele uur, minstens 30 minuten bedenktijd (wv3911, C35); dagelijks 17:00 Nederlandse tijd (ook rond de wintertijd)', () => {
  assert.equal(K.BEDENKTIJD_MS, 30 * 60 * 1000);
  // de toets uit het besluit (NL-tijd, 22-10 = zomertijd +2): bevestigd 13:59 → 15:00, bevestigd 13:20 → 14:00
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T11:59:00Z')), '2026-10-22T13:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T11:20:00Z')), '2026-10-22T12:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T11:30:00Z')), '2026-10-22T12:00:00.000Z', 'precies 30 minuten mag');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T11:30:00.001Z')), '2026-10-22T13:00:00.000Z');
  for (let m = 0; m < 24 * 60; m += 7) {   // nooit minder dan 30 en nooit meer dan 90 minuten
    const nu = Date.parse('2026-10-22T00:00:00Z') + m * 60000, w = Date.parse(K.verstuurNa(nu)) - nu;
    assert.ok(w >= 30 * 60000 && w <= 90 * 60000, String(m));
    assert.equal(Date.parse(K.verstuurNa(nu)) % 3600000, 0);
  }
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T14:50:00Z')), '2026-10-22T16:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T14:00:00Z')), '2026-10-22T15:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T14:30:00Z'), { soort: 'dagelijks', uur: 17 }), '2026-10-22T15:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T14:45:00Z'), { soort: 'dagelijks', uur: 17 }), '2026-10-23T15:00:00.000Z', '16:45 NL: minder dan 30 minuten → morgen');
  assert.equal(K.verstuurNa(Date.parse('2026-10-22T16:30:00Z'), { soort: 'dagelijks', uur: 17 }), '2026-10-23T15:00:00.000Z');
  assert.equal(K.verstuurNa(Date.parse('2026-10-25T00:30:00Z'), { soort: 'dagelijks', uur: 17 }), '2026-10-25T16:00:00.000Z');
  assert.throws(() => K.verstuurNa(Date.parse('2026-10-22T14:00:00Z'), { soort: 'dagelijks', uur: 24 }));
  assert.throws(() => K.verstuurNa());
});

test('maakOpdracht: privé geweigerd, doeladres uit de entiteit, vingerafdruk erbij', () => {
  const f = { id: 'fedcba9876543210', entiteit: 'tolgaarde', betaalwijze: 'incasso', incl: 142850, document: 'a'.repeat(64), doeladres: 'kwaadwillig@voorbeeld.test' };
  const ent = ENT.find((e) => e.sleutel === 'tolgaarde');
  const op = K.maakOpdracht(f, ent, { id: '0123456789abcdef', bijlagen: [{ naam: 'a.pdf', sha256: 'a'.repeat(64) }], verstuur_na: '2026-10-22T15:00:00.000Z' });
  assert.equal(op.doeladres, '<exact-inkoopadres-tolgaarde>');
  assert.equal(op.regel.doeladres, '<exact-inkoopadres-tolgaarde>');
  assert.equal(op.status, 'wacht');
  assert.equal(op.vingerafdruk, K.vingerafdruk(op));
  assert.throws(() => K.maakOpdracht(Object.assign({}, f, { entiteit: 'prive' }), ENT.find((e) => e.sleutel === 'prive'), { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)] }), /privé/);
  assert.throws(() => K.maakOpdracht(f, ENT.find((e) => e.sleutel === 'prive'), { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)] }), /privé/);
  assert.throws(() => K.maakOpdracht(f, ENT.find((e) => e.sleutel === 'groenhouten'), { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)] }), /wijkt af/);
  assert.throws(() => K.maakOpdracht(f, ent, { id: 'op_1', bijlagen: ['a'.repeat(64)] }), /16 hex/);
  assert.throws(() => K.maakOpdracht(f, ent, { id: '0123456789abcdef', bijlagen: ['b'.repeat(64)] }), /niet in de bijlagen/);
  assert.throws(() => K.maakOpdracht(Object.assign({}, f, { betaalwijze: 'zelf', iban: IBAN.A2, iban_nieuw: true, ibans_onbekend: [IBAN.A2] }), ent, { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)] }), /nabellen/);
  assert.throws(() => K.maakOpdracht(Object.assign({}, f, { betaalwijze: 'onbekend' }), ent, { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)] }), /betaalwijze/);
});

// ───────────── vingerafdruk: vaste testvectoren (onafhankelijk berekend met Python json.dumps(separators=(',',':'), ensure_ascii=False)) ─────────────

test('vingerafdruk exact volgens contracten/koerier-api.md (vaste testvectoren)', () => {
  const op = {
    id: '0123456789abcdef', soort: 'boekhouder_factuur', doeladres: 'inkoop-tolgaarde@voorbeeld.test', extra: 'telt niet mee',
    regel: { doeladres: 'inkoop-tolgaarde@voorbeeld.test', bedrag_centen: 142850, entiteit: 'tolgaarde', factuur_id: 'fedcba9876543210' },
    bijlagen: [{ naam: 'VB-2026-0412.pdf', mime: 'application/pdf', sha256: 'a'.repeat(64) }, 'b'.repeat(64)],
  };
  assert.equal(K.vingerafdrukCanoniek(op), '{"id":"0123456789abcdef","soort":"boekhouder_factuur","doeladres":"inkoop-tolgaarde@voorbeeld.test","regel":{"factuur_id":"fedcba9876543210","entiteit":"tolgaarde","bedrag_centen":142850,"doeladres":"inkoop-tolgaarde@voorbeeld.test"},"bijlagen":["' + 'a'.repeat(64) + '","' + 'b'.repeat(64) + '"]}');
  assert.equal(K.vingerafdruk(op), '2b3946502c9782d6bbd8f9b93ce466382dc361929661347ced6dbccdcbf0a37a');
  const af = { id: '00000000000000aa', soort: 'boekhouder_afschrift', doeladres: 'afschrift-pöt@voorbeeld.test', regel: { afschrift_id: '00000000000000bb', entiteit: 'pot', periode: '2026-09', doeladres: 'afschrift-pöt@voorbeeld.test' }, bijlagen: ['c'.repeat(64), 'd'.repeat(64)] };
  assert.ok(K.vingerafdrukCanoniek(af).includes('pöt'), 'niet-ASCII niet ge-escaped');
  assert.equal(K.vingerafdruk(af), 'b964a98a9b18ca29c57a14146fa7373243af3928ff001dbb49ac9f9c1948edf7');
  // volgorde van bijlagen telt; een ander bedrag of adres geeft een andere afdruk
  assert.notEqual(K.vingerafdruk(Object.assign({}, op, { bijlagen: ['b'.repeat(64), 'a'.repeat(64)] })), K.vingerafdruk(op));
  assert.notEqual(K.vingerafdruk(Object.assign({}, op, { regel: Object.assign({}, op.regel, { bedrag_centen: 142851 }) })), K.vingerafdruk(op));
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { regel: Object.assign({}, op.regel, { bedrag_centen: 1428.5 }) })), /geheel getal/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { bijlagen: ['A'.repeat(64)] })), /sha256/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { bijlagen: [] })), /sha256/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { soort: 'betaling' })), /soort/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { regel: { entiteit: 'tolgaarde', bedrag_centen: 1, doeladres: 'x' } })), /factuur_id/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { regel: Object.assign({}, op.regel, { factuur_id: '' }) })), /factuur_id/);
  assert.throws(() => K.vingerafdruk(Object.assign({}, op, { regel: Object.assign({}, op.regel, { entiteit: 'prive' }) })), /privé/);
});

// ───────────── puurheid (zelfde regel als de CI-poort) ─────────────

test('facturen-kern.js is puur: geen bestand-, netwerk- of procesmodule, geen klok', () => {
  const bron = fs.readFileSync(path.resolve(__dirname, '..', 'facturen-kern.js'), 'utf8').split('\n').filter((r) => !/^\s*(\*|\/\/)/.test(r)).join('\n');
  assert.doesNotMatch(bron, /require\([`'"](node:)?(fs(\/promises)?|os|http|https|net|tls|dgram|dns|child_process|worker_threads|cluster|vm|undici)[`'"]\)|\bfetch\s*\(|process\.|import\(/);
  assert.doesNotMatch(bron.replace(/new Date\(\s*[^)\s]/g, 'NIEUWEDATUM('), /Date\.now\s*\(|new Date\b|(^|[^.A-Za-z0-9_])Date\(|\.format(ToParts)?\(\s*\)|Math\.random/);
  assert.deepEqual((bron.match(/require\(['"][^'"]+['"]\)/g) || []), ["require('crypto')"]);
});

// ───────────── diffreview wv797: vangnetten ─────────────

test('ReDoS: 200.000 tekens witruimte en vulsel lopen in alle stappen snel door', () => {
  const t0 = process.hrtime.bigint();
  const lang = [
    'saldo' + ' '.repeat(200000) + 'x', 'wordt omstreeks ' + ' '.repeat(200000), 'datum' + ' '.repeat(200000) + '1',
    'Factuur' + '\n'.repeat(100000) + 'nummer', 'patiënt geboren op' + ' \n'.repeat(90000), 'IBAN ' + 'NL12 '.repeat(40000),
    '1'.repeat(200000), ('Totaal te betalen ' + '9'.repeat(30) + ',0').repeat(5000), 'gelieve ' + 'a'.repeat(200000) + ' over te maken',
  ];
  for (const t of lang) {
    K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t)] }, ctxBasis());
    K.stapBetaalwijze(t, {}, {}, {});
    K.stapPatientkenmerk([t]);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 5000 * TIJDFACTOR, 'duurde ' + Math.round(ms) + ' ms (grens ' + 5000 * TIJDFACTOR + ' ms)');
});

test('betaalwijze: voorwaardelijke en mogelijke vormen zijn geen "al betaald"; incassoaanbod wint niet van een betaalverzoek', () => {
  const nietBetaald = [
    'Wanneer het bedrag niet binnen de termijn is betaald, volgt een herinnering. Gelieve binnen 14 dagen over te maken.',
    'Het bedrag kan worden voldaan via iDEAL of overboeking.',
    'Vorig saldo € 0,00\nNieuw saldo € 121,00',
    'Amount paid € 0,00\nAmount due € 121,00',
    'Het bedrag wordt niet automatisch afgeschreven. Graag overmaken op de rekening hieronder.',
  ];
  for (const t of nietBetaald) assert.notEqual(K.stapBetaalwijze(t, {}, {}, {}).reden, K.ZEGT_BETAALD, t);
  assert.equal(K.stapBetaalwijze('Wij verzoeken u het bedrag binnen 14 dagen over te maken. Liever automatische incasso? Vraag een machtiging aan.', {}, {}, {}).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('Het bedrag wordt omstreeks 5 november van uw rekening afgeschreven.', {}, {}, {}).betaalwijze, 'incasso');
  assert.equal(K.stapBetaalwijze('Betaalwijze: automatische incasso', {}, {}, {}).betaalwijze, 'incasso');
  assert.deepEqual(pick(K.stapBetaalwijze('Deze factuur is reeds voldaan.', {}, {}, {})), ['zelf', K.ZEGT_BETAALD]);
  assert.deepEqual(pick(K.stapBetaalwijze('Betaald op 03-10-2026 via iDEAL', {}, {}, {})), ['zelf', K.ZEGT_BETAALD]);
  const tegen = K.stapBetaalwijze('Het bedrag wordt automatisch geïncasseerd. Gelieve binnen 14 dagen over te maken.', {}, {}, {});
  assert.deepEqual([tegen.betaalwijze, /tegenstrijdig/.test(tegen.reden)], ['onbekend', true]);
  assert.equal(K.stapBetaalwijze('Het bedrag wordt automatisch geïncasseerd. Gelieve binnen 14 dagen over te maken.', {}, {}, { leverancier: LEV_B }).betaalwijze, 'incasso');
});

test('IBAN-poort: tweede IBAN, vreemd IBAN in incassotaal en andere notaties blokkeren; zelf zonder IBAN blokkeert', () => {
  const tweede = pdfA({ extra: 'Let op: ons rekeningnummer is gewijzigd, maak over naar IBAN ' + IBAN.A2 });
  const f1 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(tweede)] }, ctxBasis()).facturen[0];
  assert.deepEqual([f1.iban, f1.iban_nieuw, f1.bevestigen.ok], [IBAN.A2, true, false]);
  assert.deepEqual(f1.ibans_onbekend, [IBAN.A2]);
  assert.match(f1.redenen.join(' | '), /meer dan één IBAN/);
  const n = K.nagebeld(f1, 'eigenaar', '2026-10-22T10:00:00Z');
  assert.equal(K.magBevestigen(Object.assign({}, f1, n.factuur)).ok, true);
  const incassotaal = pdfA({ betaalzin: 'Wij stoppen met incasso, maak over op ' + IBAN.A2 });
  const f2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(incassotaal)] }, ctxBasis()).facturen[0];
  assert.deepEqual([f2.iban, f2.iban_nieuw], [IBAN.A2, true]);
  for (const vorm of [IBAN.A2.replace(/(.{4})/g, '$1-').replace(/-$/, ''), IBAN.A2.slice(0, 2) + ' ' + IBAN.A2.slice(2, 4) + ' ' + spatie(IBAN.A2.slice(4)), IBAN.A2.slice(0, 4) + ' ' + IBAN.A2.slice(4, 8) + ' ' + IBAN.A2.slice(8, 12) + ' ' + IBAN.A2.slice(12, 15) + ' ' + IBAN.A2.slice(15)]) {
    const f = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ betaalzin: 'Gelieve over te maken op IBAN ' + vorm + ' t.n.v. Leverancier A' }))] }, ctxBasis()).facturen[0];
    assert.deepEqual([f.iban, f.iban_nieuw], [IBAN.A2, true], vorm);
  }
  const zonder = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(pdfA({ betaalzin: 'Gelieve binnen 30 dagen over te maken.' }))] }, ctxBasis()).facturen[0];
  assert.equal(zonder.iban, null);
  assert.ok(zonder.bevestigen.redenen.includes('zelf betalen zonder IBAN'));
});

test('patiëntkenmerk: samenstellingen en "geb." worden gevangen', () => {
  for (const t of ['Patiëntnaam: J. Voorbeeld\nGeb.datum: 01-02-1950', 'Patiënt: J. Voorbeeld geb. 01-02-1950', 'Cliëntnummer 123 Geboortedatum: 01-02-1950', 'Patiëntgegevens\nGeboortedatum 01-02-1950']) {
    assert.ok(K.stapPatientkenmerk([t]).soorten.includes('patient_geboortedatum'), t);
  }
  assert.equal(K.stapPatientkenmerk(['IBAN ' + maakIban('NL', 'TEST', '0111222333') + '\nnogmaals ' + maakIban('NL', 'TEST', '0111222333')]).kenmerk, false, 'tweede keer hetzelfde IBAN');
});

test('bedragen: "excl" na een totaallabel, ",-", datum na een bedrag, spatie als duizendtal, losse min, betaalzin vóór het totaal', () => {
  const v1 = K.leesPdfTekst('Factuur 1\nTotaalbedrag excl. btw € 100,00\nBtw € 21,00\nTotaalbedrag incl. btw € 121,00');
  assert.deepEqual([v1.excl, v1.btw, v1.incl], [10000, 2100, 12100]);
  const v2 = K.leesPdfTekst('Factuur 2\nTotaal € 1.250,-\nWaarvan btw € 216,94');
  assert.deepEqual([v2.incl, v2.btw], [125000, 21694]);
  assert.equal(K.leesPdfTekst('Factuur 3\nTotaal te betalen: € 121,00 vóór 22.10.2026').incl, 12100);
  assert.equal(K.leesPdfTekst('Factuur 4\nTotaal € 121,00 per 01.11').incl, 12100);
  assert.deepEqual(K.bedragenIn('Totaal € 1 234,56'), [123456]);
  assert.deepEqual(K.bedragenIn('aantal 3 120,00'), [12000]);
  assert.deepEqual(K.bedragenIn('Abonnement oktober - € 12,50'), [1250]);
  assert.deepEqual(K.bedragenIn('Korting -€ 5,00 en € -2,50 en 7,50-'), [-500, -250, -750]);
  const v3 = K.leesPdfTekst('Factuur 5\nGelieve het bedrag binnen 30 dagen te voldoen.\nSubtotaal € 100,00\nBtw 21% € 21,00\nTotaal € 121,00');
  assert.deepEqual([v3.excl, v3.incl], [10000, 12100]);
});

test('creditnota alleen op een kop of nummerlabel, niet op een los woord in de voettekst', () => {
  for (const voet of ['Bij een klacht volgt creditering.', "Creditnota's worden verrekend met de volgende factuur."]) {
    const v = K.leesPdfTekst(pdfA({ extra: voet }));
    assert.deepEqual([v.soort, v.incl], ['factuur', 142850], voet);
  }
  assert.equal(K.leesPdfTekst('Leverancier A\nCreditnotanummer: CN-9\nTotaal 10,00').soort, 'creditnota');
  assert.equal(K.leesPdfTekst('Factuur 6\nTotaal -10,00').soort, 'creditnota', 'negatief totaal');
});

test('kenmerk vraagt minstens één cijfer', () => {
  assert.equal(K.leesPdfTekst('Factuur 7\nGelieve te betalen o.v.v. het factuurnummer.').kenmerk, null);
  assert.equal(K.leesPdfTekst('Factuur 8\nonder vermelding van Voorbeeldnaam').kenmerk, null);
  assert.equal(K.leesPdfTekst('Factuur 9\nBetalingskenmerk: 1234 5678 9012 3456').kenmerk, '1234 5678 9012 3456');
});

test('opdracht drie keer opgehaald zonder resultaat → definitief mislukt', () => {
  const r = K.opdrachtOvergang({ status: 'opgehaald', opgehaald_op: '2026-10-22T14:00:00Z', poging: 3 }, 'claim', Date.parse('2026-10-22T15:00:00Z'));
  assert.deepEqual([r.ok, r.naar, r.definitief, r.factuur], [true, 'mislukt', true, 'mislukt_definitief']);
});

// ───────────── natoets diffreview wv797 ─────────────

test('IBAN-lezer: btw-nummer + woord is nooit een IBAN; onbekend land weigeren; exacte landlengte', () => {
  for (let i = 0; i < 2000; i++) assert.deepEqual(K.ibansIn('Btw-nr NL' + String(100000000 + i * 37).slice(0, 9) + 'B01 KvK 12345678'), []);
  assert.deepEqual(K.ibansIn('IBAN LT12 1000 0111 0100 1000 BIC HABALT22').map((x) => x.iban), ['LT121000011101001000']);
  assert.equal(K.ibanMod97('XX121000011101001000'), false);
  assert.equal(K.ibansIn('IBAN ' + spatie(IBAN.A) + 'X').length, 0, 'laatste stukje loopt over de lengte: liever geen IBAN dan een geplakt (zelf betalen blokkeert dan)');
  assert.equal(K.ibansIn('IBAN ' + spatie(IBAN.A) + ' BIC TESTNL2A').length, 1);
});

test('betaalwijze: "reeds betaald € 0,00", vorige factuur en rentebeding zijn geen betaald; "niets afgeschreven" geen incasso', () => {
  for (const t of ['Reeds betaald: € 0,00\nNog te betalen: € 121,00', 'Uw vorige factuur is betaald, bedankt!', 'Over facturen die na de vervaldatum zijn voldaan, rekenen wij rente.']) {
    assert.notEqual(K.stapBetaalwijze(t, {}, {}, {}).reden, K.ZEGT_BETAALD, t);
    assert.equal(K.stapBetaalwijze(t, {}, {}, { leverancier: LEV_A }).betaalwijze, 'zelf', t);
  }
  assert.notEqual(K.stapBetaalwijze('Er wordt niets afgeschreven; maak het bedrag zelf over.', {}, {}, {}).betaalwijze, 'incasso');
  assert.equal(K.stapBetaalwijze('Betaal via bankoverschrijving. Wilt u liever automatische incasso? Vraag dan een machtiging aan.', {}, {}, { leverancier: LEV_A }).betaalwijze, 'zelf');
  assert.equal(K.stapBetaalwijze('Er is een machtiging afgegeven.', {}, {}, {}).betaalwijze, 'incasso', 'zwak patroon zonder standaard');
});

test('bedragen: "nog/bedrag te betalen" als laatste redmiddel, haakjes overslaan, korting met losse min', () => {
  assert.equal(K.leesPdfTekst('Factuur 10\nNog te betalen: € 121,00').incl, 12100);
  assert.equal(K.leesPdfTekst('Factuur 11\nBedrag te betalen: € 121,00').incl, 12100);
  assert.equal(K.leesPdfTekst('Factuur 12\nTotaal 121,00\nBetaald 50,00\nNog te betalen 71,00').incl, 12100);
  const v = K.leesPdfTekst('Factuur 13\nTotaal te betalen (btw € 21,00): € 121,00');
  assert.equal(v.incl, 12100);
  assert.deepEqual(K.bedragenIn('Korting - € 5,00'), [-500]);
  assert.deepEqual(K.bedragenIn('Abonnement oktober - € 12,50'), [1250]);
});

test('nabellen hangt aan de IBANs van nu: gewijzigd IBAN of verouderde vlag blokkeert met verse poort', () => {
  const NL20 = maakIban('NL', 'TEST', '0000000888'), NL91 = maakIban('NL', 'TEST', '0000000999');
  const f = { status: 'te_beoordelen', entiteit: 'tolgaarde', betaalwijze: 'zelf', iban: NL20, iban_nieuw: true, ibans_onbekend: [NL91], nagebeld_ibans: [NL91], nagebeld_op: 'x', leverancier_id: LEV_A.id };
  assert.equal(K.magBevestigen(f).ok, false, 'het gekozen IBAN is niet nagebeld');
  const oud = Object.assign({}, f, { iban_nieuw: false, ibans_onbekend: [], nagebeld_ibans: [] });
  assert.equal(K.magBevestigen(oud).ok, true, 'zonder poort vertrouwt hij de vlag');
  assert.equal(K.magBevestigen(oud, { leverancier: LEV_A, ctx: ctxBasis() }).ok, false, 'met verse poort niet');
  assert.equal(K.magBevestigen(Object.assign({}, oud, { iban: IBAN.A }), { leverancier: LEV_A, ctx: ctxBasis() }).ok, true);
  const n = K.nagebeld(Object.assign({}, f), 'eigenaar', 'y');
  assert.deepEqual(n.factuur.nagebeld_ibans.sort(), [NL20, NL91].sort());
  assert.equal(K.statusOvergang('te_beoordelen', 'bevestigen', Object.assign({}, oud, { poort: { leverancier: LEV_A, ctx: ctxBasis() } })).ok, false);
  assert.throws(() => K.maakOpdracht(Object.assign({ id: 'fedcba9876543210', incl: 100 }, oud), ENT[0], { id: '0123456789abcdef', bijlagen: ['a'.repeat(64)], poort: { leverancier: LEV_A, ctx: ctxBasis() } }), /nabellen/);
});

test('patiëntkenmerk: patiënt met oude datum op één regel en "Geb:"', () => {
  assert.ok(K.stapPatientkenmerk(['Patiënt: J. Voorbeeld (01-02-1950)']).kenmerk);
  assert.ok(K.stapPatientkenmerk(['Naam patiënt: Voorbeeld\nGeb: 01-02-1950']).kenmerk);
  assert.equal(K.stapPatientkenmerk(['Aantal patiënten oktober 2026: 3']).kenmerk, false);
});

test('wv1360: herkennen op een bekend IBAN alleen als de naam op de factuur bij de leverancier past', () => {
  const K2 = K;
  const iban = 'NL91ABNA0417164300';
  const lev = { id: 'm1', naam: 'Anja Proefmedewerker', namen: ['A.J. Proefmedewerker'], ibans: [iban], ibans_naamtoets: [iban], domeinen: [] };
  const ctx = { leveranciers: [lev], entiteiten: [] };
  const v = (naam) => ({ leverancier_naam: naam, ibans_betaal: [iban], kvks: [], btwnrs: [] });
  assert.equal(K2.herkenLeverancier(v('Leverancier X B.V.'), null, ctx).leverancier, null);
  assert.equal(K2.herkenLeverancier(v(null), null, ctx).leverancier, null);
  assert.equal(K2.herkenLeverancier(v('A. Proefmedewerker'), null, ctx).via, 'iban');
  assert.equal(K2.herkenLeverancier(v('A.J. Proefmedewerker'), null, ctx).via, 'iban');
  assert.equal(K2.herkenLeverancier(v('Anja Proefmedewerker'), null, ctx).via, 'iban');
  // nagebeld (geen naamtoets): zoals voorheen ook zonder naam herkend
  assert.equal(K2.herkenLeverancier(v(null), null, { leveranciers: [Object.assign({}, lev, { ibans_naamtoets: [] })], entiteiten: [] }).via, 'iban');
  // naam op de factuur zonder IBAN-match: gewoon de naamweg zoals voorheen
  assert.equal(K2.herkenLeverancier({ leverancier_naam: 'Anja Proefmedewerker', ibans_betaal: [], kvks: [], btwnrs: [] }, null, ctx).via, 'naam');
});

test('wv1415 betaalspoor: teruggeboekt (betaald gezien of ingevoerd → te betalen) en toch_incasso (te betalen → incasso verwacht); niet vanuit andere sporen', () => {
  assert.deepEqual(K.betaalspoorOvergang('betaald_gezien', 'teruggeboekt'), { ok: true, naar: 'te_betalen' });
  assert.deepEqual(K.betaalspoorOvergang('ingevoerd', 'teruggeboekt'), { ok: true, naar: 'te_betalen' });
  assert.deepEqual(K.betaalspoorOvergang('te_betalen', 'toch_incasso'), { ok: true, naar: 'incasso_verwacht' });
  for (const [van, g] of [['incasso_verwacht', 'teruggeboekt'], ['betaald_vooraf', 'teruggeboekt'], ['ingevoerd', 'toch_incasso'], ['betaald_gezien', 'toch_incasso']])
    assert.equal(K.betaalspoorOvergang(van, g).ok, false, van + ' → ' + g);
});

// ── PDF via Claude (wv1431): modelkandidaat per document (B4), fail-closed (B2/B3), IBAN en Bevestigen (I1), entiteitsgewicht (I2) ──

test('lokaleSteun: bedrag, IBAN, KvK en nummer in de lokale tekst', () => {
  const t = pdfA();
  assert.equal(K.lokaleSteun('incl', '1428.50', t), true);
  assert.equal(K.lokaleSteun('incl', 142850, t), true);
  assert.equal(K.lokaleSteun('incl', '1428.51', t), false);
  assert.equal(K.lokaleSteun('iban', IBAN.A, t), true, 'IBAN met spaties in de tekst');
  assert.equal(K.lokaleSteun('iban', IBAN.B, t), false);
  assert.equal(K.lokaleSteun('kvk', '99100001', t), true);
  assert.equal(K.lokaleSteun('kvk', '99100009', t), false);
  assert.equal(K.lokaleSteun('nummer', 'VB-2026-0412', t), true);
  assert.equal(K.lokaleSteun('nummer', 'VB-2026-9999', t), false);
  assert.equal(K.lokaleSteun('nummer', '15', 'Order 2615 geleverd'), false, 'kort nummer alleen als los woord');
  assert.equal(K.lokaleSteun('nummer', '15', 'Factuur 15 van oktober'), true);
  assert.equal(K.lokaleSteun('incl', '10.00', ''), false, 'zonder lokale tekst nooit gesteund');
});

test('B4: twee facturen in één mail krijgen elk hun eigen modelkandidaat', () => {
  const t1 = pdfA({ nummer: 'VB-1', incl: 'zie bijlage', excl: '-', btw: '-' });
  const t2 = pdfA({ nummer: 'VB-2', incl: 'zie bijlage', excl: '-', btw: '-' });
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [
    doc(t1, { naam: 'a.pdf', model_kandidaat: { bedrag_incl: '111.00' } }),
    doc(t2, { naam: 'b.pdf', model_kandidaat: { bedrag_incl: '222.00' } }) ] }, ctxBasis());
  assert.equal(r.facturen.length, 2);
  const per = Object.fromEntries(r.facturen.map((f) => [f.nummer, f.incl]));
  assert.deepEqual(per, { 'VB-1': 11100, 'VB-2': 22200 });
  // geen van beide bedragen staat in de lokale tekst → Bevestigen geblokkeerd
  for (const f of r.facturen) {
    assert.deepEqual(f.model_zonder_steun, ['incl']);
    assert.ok(f.bevestigen.redenen.some((x) => /alleen door Claude gelezen \(incl\)/.test(x)));
  }
  // een kandidaat op bericht-niveau telt niet meer (oude vorm)
  const oud = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t1)], model_kandidaat: { bedrag_incl: '111.00' } }, ctxBasis());
  assert.equal(oud.facturen[0].incl, null);
});

test('wv3762 (was B2): scan zonder OCR-tekst → kandidaat telt (bedrag zonder steun gemarkeerd); met OCR-tekst → velden; OCR met kenmerk → kandidaat telt, alleen eigenaar', () => {
  const scan = (o) => Object.assign({ sha256: sha('scan' + JSON.stringify(o)), naam: 'scan.pdf', mime: 'application/pdf', tekst: '', tekstlaag: false }, o);
  const mk = { factuurnummer: 'S-77', bedrag_incl: '1428.50', entiteit_hint: 'groenhouten' };
  const zonder = K.beslisBericht({ bericht: BERICHT_A, documenten: [scan({ model_kandidaat: mk })] }, ctxBasis()).facturen[0];
  assert.equal(zonder.nummer, 'S-77');
  assert.equal(zonder.incl, 142850);
  assert.deepEqual(zonder.model_zonder_steun, ['incl'], 'bedrag zonder lokale steun blijft gemarkeerd (I1)');
  assert.ok(!zonder.besluiten.some((b) => b.veld === 'model_kandidaat'), 'geen "modelkandidaat niet gebruikt" meer');
  // live (Claude) zonder OCR-tekst: nummer van Claude, het bedrag zonder lokale steun niet in het voorstel (I1, geen patiëntregel)
  const live = K.beslisBericht({ bericht: BERICHT_A, documenten: [scan({ model_kandidaat: Object.assign({ live: true, soort_stuk: 'factuur' }, mk) })] }, ctxBasis()).facturen[0];
  assert.equal(live.nummer, 'S-77');
  assert.equal(live.incl, null);
  assert.ok(live.redenen.includes('Scan: velden gelezen door Claude, zonder lokale tekst als controle: bedragen en IBAN zelf invullen'), JSON.stringify(live.redenen));
  const ocr = pdfA({ nummer: 'S-77' });
  const met = K.beslisBericht({ bericht: BERICHT_A, documenten: [scan({ model_kandidaat: mk, ocr_tekst: ocr })] }, ctxBasis()).facturen[0];
  assert.equal(met.nummer, 'S-77');
  assert.equal(met.incl, 142850);
  assert.deepEqual(met.model_zonder_steun, [], 'bedrag staat in de OCR-tekst');
  const pat = K.beslisBericht({ bericht: BERICHT_A, documenten: [scan({ model_kandidaat: mk, ocr_tekst: ocr + '\nBSN: 111222333' })] }, ctxBasis()).facturen[0];
  // wv3660/wv3762: kenmerk → velden uit de lokale OCR als voorstel, de kandidaat telt mee, en alleen voor de eigenaar
  assert.equal(pat.nummer, 'S-77');
  assert.equal(pat.alleen_eigenaar, true);
  assert.ok(pat.besluiten.some((b) => b.bron === 'model' && b.veld === 'entiteit'), 'wv3762: model telt ook bij een kenmerk');
  const patLive = K.beslisBericht({ bericht: BERICHT_A, documenten: [scan({ model_kandidaat: Object.assign({ live: true, soort_stuk: 'factuur' }, mk), ocr_tekst: ocr + '\nBSN: 111222333' })] }, ctxBasis()).facturen[0];
  assert.deepEqual([patLive.nummer, patLive.incl, patLive.alleen_eigenaar], ['S-77', 142850, true]);
  assert.ok(patLive.besluiten.some((b) => b.bron === 'model' && b.veld === 'nummer'));
});

test('wv3762 (was B3): kenmerk in een ánder onderdeel (UBL) of een ongelezen ingebedde PDF sluit de kandidaat niet meer', () => {
  const mk = { bedrag_incl: '999.00' };
  const t = pdfA({ incl: 'zie bijlage', excl: '-', btw: '-' });
  const xmlKenmerk = ubl({ nummer: 'VB-9', notitie: 'Patiënt geboortedatum 01-02-1950 BSN 111222333' });
  const r = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t, { model_kandidaat: mk }), { sha256: sha('x1'), naam: 'f.xml', mime: 'application/xml', ubl_xml: xmlKenmerk }] }, ctxBasis());
  const f = r.facturen.find((x) => x.document === sha(t + JSON.stringify({ model_kandidaat: mk })));
  assert.ok(r.facturen.some((x) => x.incl === 99900), 'kenmerk in de UBL sluit de PDF niet meer');
  assert.ok(!f || f.alleen_eigenaar === true || r.facturen.some((x) => x.alleen_eigenaar), 'het kenmerk blijft een vlag');
  const xmlPdf = ubl({ nummer: 'VB-8', pdf: 'bijlage.pdf' });
  const r2 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t, { model_kandidaat: mk }), { sha256: sha('x2'), naam: 'g.xml', mime: 'application/xml', ubl_xml: xmlPdf }] }, ctxBasis());
  assert.ok(r2.facturen.some((x) => x.incl === 99900), 'ingebedde PDF zonder lokale tekst: niet meer dicht');
  const r3 = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t, { model_kandidaat: mk }), { sha256: sha('x3'), naam: 'g.xml', mime: 'application/xml', ubl_xml: xmlPdf, ingebed_tekst: pdfA({ nummer: 'VB-8' }) }] }, ctxBasis());
  assert.ok(r3.facturen.some((x) => x.incl === 99900), 'ingebedde PDF lokaal gelezen, geen kenmerk: kandidaat telt');
  assert.equal(K.modelPoort, undefined, 'de modelpoort is weg');
});

test('I1: regex-IBAN wint van het model-IBAN; model-IBAN alleen bij leeg, door de IBAN-poort, en zonder lokale steun geblokkeerd tot afvinken', () => {
  const t = pdfA();
  const f = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(t, { model_kandidaat: { iban: IBAN.B } })] }, ctxBasis()).facturen[0];
  assert.equal(f.iban, IBAN.A, 'regex wint');
  assert.ok(!f.besluiten.some((b) => b.bron === 'model' && b.veld === 'iban'));
  const zonderIban = pdfA({ betaalzin: 'Betaling volgens afspraak.' });
  const g = K.beslisBericht({ bericht: BERICHT_A, documenten: [doc(zonderIban, { model_kandidaat: { iban: IBAN.B } })] }, ctxBasis()).facturen[0];
  assert.equal(g.iban, IBAN.B);
  assert.ok(g.besluiten.some((b) => b.bron === 'model' && b.veld === 'iban'));
  assert.equal(g.iban_nieuw, true, 'onbekend IBAN voor leverancier A: nabellen');
  assert.deepEqual(g.model_zonder_steun, ['iban']);
  const blok = K.bevestigBlokkades(Object.assign({}, g, { betaalwijze: 'zelf', nagebeld_op: '2026-10-27', nagebeld_ibans: [IBAN.B] }));
  assert.ok(blok.some((x) => /alleen door Claude gelezen \(iban\)/.test(x)));
  const af = K.bevestigBlokkades(Object.assign({}, g, { betaalwijze: 'zelf', nagebeld_op: '2026-10-27', nagebeld_ibans: [IBAN.B], model_afgevinkt: ['iban'] }));
  assert.ok(!af.some((x) => /alleen door Claude/.test(x)), 'afgevinkt: geen blokkade meer');
});

test('I2: entiteitsstem van het model weegt 3 met naam of KvK op het stuk, anders 1', () => {
  const zonderNaam = pdfA().replace('Aan: Huisartsenpraktijk Tolgaarde B.V.', 'Aan: de klant').replace('t.a.v. D. Schaap', '');
  const ctx = ctxBasis({ leveranciers: [] });
  const zwak = K.beslisBericht({ bericht: null, documenten: [doc(zonderNaam, { model_kandidaat: { entiteit_hint: 'groenhouten' } })] }, ctx).facturen[0];
  assert.ok(zwak.besluiten.some((b) => b.bron === 'model' && b.veld === 'entiteit' && /\(1\)$/.test(b.toelichting)));
  const metNaam = zonderNaam + '\nLeveradres: Huisartsenpraktijk Groenhouten';
  const sterk = K.beslisBericht({ bericht: null, documenten: [doc(metNaam, { model_kandidaat: { entiteit_hint: 'groenhouten' } })] }, ctx).facturen[0];
  assert.ok(sterk.besluiten.some((b) => b.bron === 'model' && b.veld === 'entiteit' && /op het stuk\) \(3\)$/.test(b.toelichting)));
  // een ingevoegde modelstem zonder steun wint niet van een naam op de factuur (2 tegen 1)
  const tg = K.beslisBericht({ bericht: null, documenten: [doc(pdfA(), { model_kandidaat: { entiteit_hint: 'groenhouten' } })] }, ctx).facturen[0];
  assert.equal(tg.entiteit, 'tolgaarde');
});

test('wv1921 live: Claude is de bron (nummer, datum, naam van de afzender), een bedrag alleen met lokale steun, IBAN alleen met lokale steun; UBL wint; wv3762: patiëntkenmerk remt het model niet', () => {
  const BERICHT_KAAL = { message_id: 'm9', afzender: 'noreply@hosting.example', onderwerp: 'Fwd: Factuur 99' };
  const ctx = ctxBasis({ leveranciers: [] });
  // tekstregels lezen een ander nummer dan Claude; Claude wint, met de oude waarde in het besluit
  const t = pdfA({ nummer: 'VB-2026-0412' });
  const mk = { live: true, soort_stuk: 'factuur', factuurnummer: 'VB-2026-0413', factuurdatum: '2026-10-13', vervaldatum: '2026-11-12', bedrag_incl: '1428.50', leverancier_naam: 'Hosting Voorbeeld B.V.', leverancier_kvk: '99100001' };
  const f = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(t, { model_kandidaat: mk })] }, ctx).facturen[0];
  assert.equal(f.nummer, 'VB-2026-0413');
  assert.equal(f.factuurdatum, '2026-10-13');
  assert.equal(f.leverancier_naam, 'Hosting Voorbeeld B.V.', 'naam van de afzender op het stuk, ook bij een kaal noreply-adres');
  assert.equal(f.leverancier_kvk, '99100001', 'KvK met lokale steun');
  assert.ok(f.besluiten.some((b) => b.bron === 'model' && b.veld === 'nummer' && /tekstregels lazen VB-2026-0412/.test(b.toelichting)));
  assert.deepEqual(f.model_zonder_steun, []);
  // zonder Claude: geen naam (kaal adres)
  assert.equal(K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(t)] }, ctx).facturen[0].leverancier_naam, null);
  // een bedrag dat niet in de lokale tekst staat, komt niet in het voorstel
  const g = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(t, { model_kandidaat: Object.assign({}, mk, { bedrag_incl: '9999.99', bedrag_excl: '1180.58' }) })] }, ctx).facturen[0];
  assert.equal(g.incl, 142850, 'tekstregels aangehouden');
  assert.ok(g.redenen.some((x) => /Claude las incl 9999,99, maar dat staat niet in de lokale tekst/.test(x)));
  assert.deepEqual(g.model_zonder_steun, [], 'geen blokkade die na opslag vergeten wordt: het bedrag komt er gewoon niet in');
  // IBAN: regex wint; model-IBAN zonder lokale steun niet overgenomen
  const zonderIban = pdfA({ betaalzin: 'Betaling volgens afspraak.' });
  const h = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(zonderIban, { model_kandidaat: Object.assign({}, mk, { iban: IBAN.B }) })] }, ctx).facturen[0];
  assert.equal(h.iban, null);
  assert.ok(h.redenen.some((x) => /Claude las een IBAN dat niet in de lokale tekst staat/.test(x)));
  const i = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(t, { model_kandidaat: Object.assign({}, mk, { iban: IBAN.B }) })] }, ctx).facturen[0];
  assert.equal(i.iban, IBAN.A, 'regex-IBAN wint (I1)');
  // UBL wint van Claude
  const u = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [ublDoc(ubl({ nummer: 'UBL-77' })), doc(t, { model_kandidaat: mk })] }, ctx).facturen[0];
  assert.equal(u.nummer, 'UBL-77');
  assert.notEqual(u.leverancier_naam, 'Hosting Voorbeeld B.V.');
  // wv3762: patiëntkenmerk in het bericht → Claude telt gewoon, alleen de eigenaar ziet de factuur
  const p = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(t, { model_kandidaat: mk, patientkenmerk_koerier: true })] }, ctx).facturen[0];
  assert.equal(p.nummer, 'VB-2026-0413');
  assert.equal(p.leverancier_naam, 'Hosting Voorbeeld B.V.');
  assert.equal(p.alleen_eigenaar, true);
  // en een model-IBAN (niet-live kandidaat, regex vond niets) telt ook bij een kenmerk; zonder lokale steun gemarkeerd (I1)
  const pi = K.beslisBericht({ bericht: BERICHT_KAAL, documenten: [doc(zonderIban, { model_kandidaat: { iban: IBAN.B }, patientkenmerk_koerier: true })] }, ctx).facturen[0];
  assert.deepEqual([pi.iban, pi.model_zonder_steun.includes('iban'), pi.alleen_eigenaar], [IBAN.B, true, true]);
});

// ───────────────────────────── wv1917: regel per afzender, "al betaald" alleen op bewijs ─────────────────────────────

test('wv1917 betaalwijze: "voldaan wanneer wij uw betaling ontvangen" is geen claim; een echte claim wordt zelf betalen, behalve bij een menselijke standaard', () => {
  const yh = 'Betaal de factuur vóór 11-11-2026. Betaal je handmatig? Vermeld dan onderstaande gegevens. De factuur is voldaan wanneer wij jouw betaling hebben ontvangen\nen verwerkt.';
  assert.notEqual(K.stapBetaalwijze(yh, {}, {}, {}).reden, K.ZEGT_BETAALD);
  // "Machtig ons voor automatische incasso" is een aanbod; "Betaal de factuur vóór" is het betaalverzoek
  assert.equal(K.stapBetaalwijze(yh + '\nAutomatische incasso\nMachtig ons voor automatische incasso om deze kosten te voorkomen.', {}, {}, {}).betaalwijze, 'zelf');
  assert.notEqual(K.stapBetaalwijze('Het bedrag is voldaan zodra het op onze rekening staat.', {}, {}, {}).reden, K.ZEGT_BETAALD);
  const claim = 'Deze factuur is al betaald via iDEAL.';
  assert.deepEqual(pick(K.stapBetaalwijze(claim, {}, {}, {})), ['zelf', K.ZEGT_BETAALD]);
  assert.equal(K.stapBetaalwijze(claim, {}, {}, { leverancier: { standaard_betaalwijze: 'incasso' } }).betaalwijze, 'incasso');
  assert.equal(K.stapBetaalwijze(claim, {}, {}, { leverancier: { standaard_betaalwijze: 'betaald' } }).betaalwijze, 'betaald');
  assert.equal(K.stapBetaalwijze(claim, {}, {}, { leverancier: { standaard_betaalwijze: 'zelf' } }).betaalwijze, 'zelf');
  // incasso blijft de bestaande herkenning
  assert.equal(K.stapBetaalwijze('Het totaalbedrag wordt automatisch geïncasseerd.', {}, {}, {}).betaalwijze, 'incasso');
  // een regel voor de afzender gaat voor de tekst
  assert.deepEqual(pick(K.stapBetaalwijze(claim, {}, {}, { regel: { patroon: 'x.nl', betaalwijze: 'incasso' } })), ['incasso', 'regel voor afzender x.nl']);
});

test('wv1917 regelVoorAfzender: adres gaat voor domein, subdomein telt, hoofdletters en weergavenaam doen niet mee', () => {
  const ctx = { afzenderRegels: [
    { soort: 'domein', patroon: 'yourhosting.nl', leverancier_id: 'a'.repeat(16), entiteit: 'tolgaarde', betaalwijze: null },
    { soort: 'adres', patroon: 'facturen@yourhosting.nl', leverancier_id: 'b'.repeat(16), entiteit: 'holding', betaalwijze: 'zelf' },
  ] };
  assert.equal(K.adresVanAfzender('"Your Hosting" <NoReply@YourHosting.nl>'), 'noreply@yourhosting.nl');
  assert.equal(K.regelVoorAfzender({ afzender: 'noreply@yourhosting.nl' }, ctx).entiteit, 'tolgaarde');
  assert.equal(K.regelVoorAfzender({ afzender: 'Facturen <FACTUREN@yourhosting.nl>' }, ctx).entiteit, 'holding');
  assert.equal(K.regelVoorAfzender({ afzender: 'x@mail.yourhosting.nl' }, ctx).entiteit, 'tolgaarde');
  assert.equal(K.regelVoorAfzender({ afzender: 'x@notyourhosting.nl' }, ctx), null);
  assert.equal(K.regelVoorAfzender(null, ctx), null);
});

test('wv1917 beslisBericht: regel voor de afzender kiest leverancier en entiteit vóór het tekstanker; het IBAN gaat nog steeds door de poort', () => {
  const ents = [{ sleutel: 'holding', naam: 'Primum Non Nocere Holding B.V.', naam_kort: 'Holding', aliassen: [], kvk: null, actief: true, ibans: [] },
    { sleutel: 'tolgaarde', naam: 'Huisartsenpraktijk Tolgaarde B.V.', naam_kort: 'Tolgaarde', aliassen: [], kvk: null, actief: true, ibans: [] }];
  const lev = { id: 'c'.repeat(16), naam: 'Your Hosting B.V.', kvk: null, btw: null, domeinen: [], ibans: [], standaard_entiteit: null, standaard_betaalwijze: null };
  const tekst = 'Factuur\nPrimum Non Nocere\nFactuurnummer 20260000001\nFactuurdatum 28-10-2026\nVervaldatum 11-11-2026\nTotaal € 45,82\nIBAN ' + spatie(IBAN.A) + '\nDeze factuur is al betaald.';
  const invoer = { bericht: { message_id: 'm1', afzender: 'noreply@yourhosting.nl', onderwerp: 'Factuur' }, documenten: [{ sha256: 'd'.repeat(64), naam: 'f.pdf', mime: 'application/pdf', tekst }] };
  const basis = { vandaag: '2026-10-28', entiteiten: ents, leveranciers: [lev], tekstankers: [{ tekst: 'primum non nocere', entiteit: 'holding' }] };
  const zonder = K.beslisBericht(invoer, basis).facturen[0];
  assert.equal(zonder.entiteit, 'holding');
  assert.equal(zonder.leverancier_id, null);
  assert.equal(zonder.betaalwijze, 'zelf');
  assert.ok(zonder.redenen.some((r) => r.includes(K.ZEGT_BETAALD)));
  const met = K.beslisBericht(invoer, Object.assign({}, basis, { afzenderRegels: [{ soort: 'domein', patroon: 'yourhosting.nl', leverancier_id: lev.id, entiteit: 'tolgaarde', betaalwijze: 'zelf' }] })).facturen[0];
  assert.equal(met.leverancier_id, lev.id);
  assert.equal(met.leverancier_naam, 'Your Hosting B.V.');
  assert.equal(met.entiteit, 'tolgaarde');
  assert.equal(met.betaalwijze, 'zelf');
  assert.ok(met.redenen.some((r) => /Regel voor afzender yourhosting\.nl: Tolgaarde/.test(r)));
  assert.ok(met.redenen.some((r) => /ook naar Holding/.test(r)));
  assert.equal(met.iban_nieuw, true, 'een regel omzeilt het nabellen niet');
  // een regel naar een leverancier die niet (meer) bestaat doet niets
  const wees = K.beslisBericht(invoer, Object.assign({}, basis, { afzenderRegels: [{ soort: 'domein', patroon: 'yourhosting.nl', leverancier_id: 'e'.repeat(16), entiteit: 'tolgaarde', betaalwijze: null }] })).facturen[0];
  assert.equal(wees.entiteit, 'holding');
});

test('wv1917 diffreview: regel botst met het stuk → een mens kiest (betaalwijze en sterke entiteitstem); UBL "betaald" is geen bewijs', () => {
  const rg = { patroon: 'x.nl', betaalwijze: 'zelf', entiteit: 'tolgaarde' };
  const b = K.stapBetaalwijze('Het totaalbedrag wordt automatisch geïncasseerd.', {}, {}, { regel: rg });
  assert.equal(b.betaalwijze, 'onbekend'); assert.match(b.reden, /regel voor afzender x\.nl zegt zelf, het stuk zegt incasso/);
  assert.equal(K.stapBetaalwijze('', { betaalwijze_hint: 'incasso' }, {}, { regel: rg }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('Gelieve binnen 14 dagen over te maken.', {}, {}, { regel: rg }).betaalwijze, 'zelf', 'geen botsing');
  // wv2038: regel incasso, stuk zegt stellend overmaken (tekst of UBL) → een mens kiest; noemt het stuk ook incasso, dan wint de regel
  const ri = { patroon: 'y.nl', betaalwijze: 'incasso', entiteit: 'tolgaarde' };
  const z = K.stapBetaalwijze('Gelieve het bedrag binnen 14 dagen over te maken op NL00TEST0123456789.', {}, {}, { regel: ri });
  assert.equal(z.betaalwijze, 'onbekend'); assert.match(z.reden, /regel voor afzender y\.nl zegt incasso, het stuk zegt zelf/);
  assert.equal(K.stapBetaalwijze('Betaal de factuur vóór 11-11-2026.', {}, {}, { regel: ri }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('', { betaalwijze_hint: 'zelf' }, {}, { regel: ri }).betaalwijze, 'onbekend', 'UBL overmaken');
  assert.deepEqual(pick(K.stapBetaalwijze('Het bedrag wordt automatisch geïncasseerd. Gelieve binnen 14 dagen over te maken.', {}, {}, { regel: ri })), ['incasso', 'regel voor afzender y.nl']);
  assert.deepEqual(pick(K.stapBetaalwijze('Het bedrag wordt omstreeks 5 november afgeschreven.', {}, {}, { regel: ri })), ['incasso', 'regel voor afzender y.nl']);
  assert.deepEqual(pick(K.stapBetaalwijze('', { betaalwijze_hint: 'incasso' }, {}, { regel: ri })), ['incasso', 'regel voor afzender y.nl']);
  assert.equal(K.stapBetaalwijze('Wilt u liever overmaken op NL00TEST0123456789? Vraag het ons.', {}, {}, { regel: ri }).betaalwijze, 'incasso', 'voorwaardelijk overmaken botst niet');
  assert.equal(K.stapBetaalwijze('Gelieve binnen 14 dagen over te maken.', {}, {}, { regel: { patroon: 'z.nl', betaalwijze: 'betaald' } }).betaalwijze, 'betaald', 'regel betaald: overmakentekst botst niet');
  // review ZOU 1: de overstapzin met komma; ontkenning in de treffer telt hier juist als botsing, een voorwaarde ervoor niet
  assert.equal(K.stapBetaalwijze('Het bedrag wordt niet meer automatisch afgeschreven, gelieve binnen 14 dagen over te maken op NL00TEST0123456789.', {}, {}, { regel: ri }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('Er wordt niets afgeschreven; maak het bedrag zelf over.', {}, {}, { regel: ri }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('Er vindt geen incasso plaats.', {}, {}, { regel: ri }).betaalwijze, 'onbekend');
  assert.equal(K.stapBetaalwijze('Mocht het bedrag niet worden afgeschreven, neem dan contact op.', {}, {}, { regel: ri }).betaalwijze, 'incasso');
  assert.equal(K.stapBetaalwijze('Indien er geen incasso plaatsvindt, bel ons.', {}, {}, { regel: ri }).betaalwijze, 'incasso');
  assert.equal(K.stapBetaalwijze('Gelieve binnen 14 dagen over te maken.', { betaalwijze_hint: 'betaald' }, {}, { regel: ri }).betaalwijze, 'onbekend', 'UBL betaald + overmaken');
  assert.deepEqual(pick(K.stapBetaalwijze('', {}, {}, { regel: ri })), ['incasso', 'regel voor afzender y.nl'], 'scan of lege tekst');
  assert.equal(K.stapBetaalwijze('Het bedrag wordt niet meer automatisch afgeschreven.', {}, {}, { regel: rg }).betaalwijze, 'zelf', 'regel zelf: geen botsing');
  assert.deepEqual(pick(K.stapBetaalwijze('', { betaalwijze_hint: 'betaald' }, {}, {})), ['zelf', K.ZEGT_BETAALD_UBL]);
  assert.equal(K.stapBetaalwijze('', { betaalwijze_hint: 'betaald' }, {}, { leverancier: { standaard_betaalwijze: 'betaald' } }).betaalwijze, 'betaald');
  const ents = [{ sleutel: 'holding', naam: 'Holding BV', naam_kort: 'Holding', kvk: '11112222', aliassen: [], actief: true },
    { sleutel: 'tolgaarde', naam: 'Tolgaarde BV', naam_kort: 'Tolgaarde', kvk: null, aliassen: [], actief: true }];
  const ctx = { entiteiten: ents, tekstankers: [{ tekst: 'oude naam', entiteit: 'holding' }] };
  // KvK van de Holding op het stuk = sterk → geen regel-entiteit
  const sterk = K.stapEntiteit({ kvks: ['11112222'] }, 'factuur aan oude naam', ctx, { regel: rg });
  assert.equal(sterk.entiteit, null); assert.ok(sterk.redenen.some((r) => /kies met de hand/.test(r)));
  // alleen het tekstanker (de oude bedrijfsnaam) = niet sterk → de regel wint
  assert.equal(K.stapEntiteit({ kvks: [] }, 'factuur aan oude naam', ctx, { regel: rg }).entiteit, 'tolgaarde');
});

test('wv2356: IBAN bekend uit eigen betalingen of het archief, streng op naam; een echt nieuw IBAN blijft nabellen', () => {
  assert.equal(K.naamZelfde('Info | Poetsdienst Proefstad', 'Poetsdienst Proefstad'), true);
  assert.equal(K.naamZelfde('Leverancier A B.V.', 'leverancier a'), true);
  assert.equal(K.naamZelfde('ING', 'Ingrid Jansen'), false, 'geen deelwoord');
  assert.equal(K.naamZelfde('Jan', 'Jan Jansen'), false, 'te kort voor bevat');
  assert.equal(K.naamZelfde('Proef Tien', 'Proef Elf'), false);
  const iban = IBAN.A, lev = { id: 'l1', naam: 'Info | Poetsdienst Proefstad', ibans: [] };
  const f = { iban, ibans_betaal: [iban] };
  const hist = (lijst) => ({ entiteiten: [], ibanHistorie: (i) => (i === iban ? lijst : []) });
  const p1 = K.ibanPoort(f, lev, hist([{ bron: 'bankhistorie', naam: 'Poetsdienst Proefstad', aantal: 17, laatste: '2026-10-08' }]));
  assert.equal(p1.iban_nieuw, false); assert.equal(p1.reden, 'IBAN bekend: een eigen rekening betaalde er 17× aan (laatst 2026-10-08)');
  const p2 = K.ibanPoort(f, lev, hist([{ bron: 'archief', naam: 'Poetsdienst Proefstad', aantal: 3, laatste: '2026-07-02' }]));
  assert.equal(p2.iban_nieuw, false); assert.match(p2.reden, /3 besliste archiefstukken/);
  const p3 = K.ibanPoort(f, lev, hist([{ bron: 'bankhistorie', naam: 'Iemand Anders', aantal: 40, laatste: '2026-10-08' }]));
  assert.equal(p3.iban_nieuw, true, 'andere naam (bv. een medewerker): nabellen');
  assert.equal(K.ibanPoort(f, null, hist([{ bron: 'bankhistorie', naam: 'Poetsdienst Proefstad', aantal: 5 }])).iban_nieuw, true, 'zonder leverancier geen historie');
  assert.equal(K.ibanPoort(f, lev, { entiteiten: [] }).iban_nieuw, true, 'zonder ibanHistorie: nabellen');
  assert.equal(K.ibanPoort(f, lev, { entiteiten: [], ibanHistorie: () => { throw new Error('db'); } }).iban_nieuw, true, 'fout = niet bekend');
  // tweede IBAN op de factuur zonder historie: blijft nabellen
  const tweede = IBAN.B;
  const p4 = K.ibanPoort({ iban, ibans_betaal: [iban, tweede] }, lev, hist([{ bron: 'bankhistorie', naam: 'Poetsdienst Proefstad', aantal: 2, laatste: '2026-10-08' }]));
  assert.equal(p4.iban_nieuw, true); assert.deepEqual(p4.onbekend, [tweede]);
});
