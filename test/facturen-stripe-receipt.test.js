'use strict';
// David 16-12-2026 (OVIS Code › Facturen): Stripe stuurt in één mail een Invoice-<nr>.pdf en een Receipt-<nr>.pdf; alleen de Invoice is de
// factuur. Alles verzonnen (leverancier, nummers, bedragen). Draaien: bash test/facturen-stripe-receipt.sh
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const K = require(path.resolve(__dirname, '..', 'facturen-kern.js'));

const sha = (s) => require('crypto').createHash('sha256').update(String(s)).digest('hex');
const ENT = [{ sleutel: 'tolgaarde', naam: 'Huisartsenpraktijk Tolgaarde B.V.', naam_kort: 'Tolgaarde', aliassen: ['Tolgaarde'], kvk: '99000001', ibans: [] }];
const ctx = () => ({ vandaag: '2026-12-16', entiteiten: ENT, leveranciers: [], tekstankers: [], geenFactuur: [], bekendeSha256: [], bestaandeFacturen: [] });
const INVOICE = ['Invoice', 'Invoice number VOORB-0001', 'Date of issue December 1, 2026', 'Voorbeeld Software Inc.', 'Bill to Huisartsenpraktijk Tolgaarde B.V.',
  'Subtotal €20,00', 'Total €20,00', 'Amount due €20,00'].join('\n');
const RECEIPT = ['Receipt', 'Invoice number VOORB-0001', 'Receipt number 1234-5678', 'Date paid December 1, 2026', 'Voorbeeld Software Inc.',
  'Subtotal €20,00', 'Total €20,00', 'Amount paid €20,00'].join('\n');
const pdf = (naam, t) => ({ sha256: sha(naam + t), naam, mime: 'application/pdf', tekst: t, tekstlaag: true });
const BER = { message_id: 'm1', afzender: 'Voorbeeld Software <invoice+statements+acct_TEST@stripe.com>', onderwerp: 'Your receipt from Voorbeeld Software #1234-5678' };
const beslis = (docs) => K.beslisBericht({ bericht: BER, documenten: docs }, ctx());
const vanNaam = (uit, docs, naam) => uit.facturen.find((f) => f.document === docs.find((d) => d.naam === naam).sha256);

test('Invoice + Receipt in één mail → Invoice in Beoordelen, Receipt onder Geen factuur met reden', () => {
  const docs = [pdf('Invoice-VOORB-0001.pdf', INVOICE), pdf('Receipt-1234-5678.pdf', RECEIPT)];
  const uit = beslis(docs);
  assert.equal(vanNaam(uit, docs, 'Invoice-VOORB-0001.pdf').status, 'te_beoordelen');
  const r = vanNaam(uit, docs, 'Receipt-1234-5678.pdf');
  assert.equal(r.status, 'geen_factuur');
  assert.match(r.redenen[0], /^Geen factuur: ontvangstbewijs \(Receipt\) naast de Invoice/);
  assert.ok(r.besluiten.some((b) => b.stap === 'geen_factuur' && b.waarde === 0));
  assert.equal(uit.documenten.find((d) => d.sha256 === docs[1].sha256).uitkomst, 'geen_factuur');
  assert.ok(!uit.signalen.some((s) => s.factuur_document === docs[1].sha256), 'geen dubbel-signaal voor het Receipt');
});
test('volgorde, hoofdletters en een Nederlands Stripe-ontvangstbewijs maken niet uit', () => {
  const docs = [pdf('RECEIPT-ASZ-00012.pdf', RECEIPT.replace('Receipt', 'Ontvangstbewijs')), pdf('invoice-ASZ-00012.pdf', INVOICE)];
  const uit = beslis(docs);
  assert.equal(vanNaam(uit, docs, 'RECEIPT-ASZ-00012.pdf').status, 'geen_factuur');
  assert.equal(vanNaam(uit, docs, 'invoice-ASZ-00012.pdf').status, 'te_beoordelen');
});
test('Receipt is ook geen factuur als de Invoice al eerder binnen was (zelfde bestand bekend)', () => {
  const docs = [pdf('Invoice-VOORB-0001.pdf', INVOICE), pdf('Receipt-1234-5678.pdf', RECEIPT)];
  const uit = K.beslisBericht({ bericht: BER, documenten: docs }, Object.assign(ctx(), { bekendeSha256: [docs[0].sha256] }));
  assert.equal(uit.facturen.length, 1);
  assert.equal(uit.facturen[0].status, 'geen_factuur');
});
test('Receipt zonder Invoice in de mail blijft gewoon in Beoordelen; losse Invoice ook', () => {
  assert.equal(beslis([pdf('Receipt-1234-5678.pdf', RECEIPT)]).facturen[0].status, 'te_beoordelen');
  assert.equal(beslis([pdf('Invoice-VOORB-0001.pdf', INVOICE)]).facturen[0].status, 'te_beoordelen');
});
test('andere bestandsnamen tellen niet: "receipts-overzicht.pdf", "Receipt.pdf" zonder nummer, "factuur.pdf"', () => {
  const docs = [pdf('factuur.pdf', INVOICE), pdf('Receipt.pdf', RECEIPT)];
  assert.ok(beslis(docs).facturen.every((f) => f.status === 'te_beoordelen'));
  assert.equal(K.ontvangstbewijsNaastFactuur('receipts-overzicht.pdf', ['Invoice-1.pdf']), false);
  assert.equal(K.ontvangstbewijsNaastFactuur('Receipt-2252-4643-6883.pdf', ['Invoice-9BF0758D-21541304.pdf', 'Receipt-2252-4643-6883.pdf']), true);
});
