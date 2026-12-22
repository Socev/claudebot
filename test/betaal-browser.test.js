'use strict';
// betaal-browser.test.js — de rekenregels van betaal-browser.js (wv4877), zonder browser: site, bedrag, verboden woorden, velden.
const test = require('node:test'), assert = require('node:assert');
const B = require('../betaal-browser.js');
test('site: alleen een eigen domein, geen betaaldienst, ip of bouwdoos', () => {
  for (const [a, b] of [['https://www.q-park.nl/x', 'q-park.nl'], ['parken.duesseldorf.de', 'parken.duesseldorf.de'], ['mijnzaak.myshopify.com', 'mijnzaak.myshopify.com'], ['co.uk', null], ['myshopify.com', null],
    ['checkout.stripe.com', null], ['mollie.com', null], ['127.0.0.1', null], ['localhost', null], ['', null], ['q park.nl', null]]) assert.equal(B.siteNorm(a), b, a);
  assert.ok(B.hostMag('shop.q-park.nl', 'q-park.nl')); assert.ok(B.hostMag('pay.mollie.com', 'q-park.nl'));
  assert.ok(!B.hostMag('eviq-park.nl', 'q-park.nl')); assert.ok(!B.hostMag('q-park.nl.evil.com', 'q-park.nl')); assert.ok(!B.hostMag('evilmollie.com', 'q-park.nl'));
  // IKEA (wv4987): ACI en IXOPAY; bij IXOPAY alleen de gateway zelf, niet de rest van het domein
  for (const h of ['oppwa.com', 'eu-prod.oppwa.com', 'gateway.ixopay.com']) assert.ok(B.hostMag(h, 'ikea.com'), h);
  for (const h of ['ixopay.com', 'klant.ixopay.com', 'nepoppwa.com', 'oppwa.com.evil.test', 'gateway.ixopay.com.evil.test', 'evilgateway.ixopay.com']) assert.ok(!B.hostMag(h, 'ikea.com'), h);
  assert.equal(B.siteNorm('gateway.ixopay.com'), null); assert.equal(B.siteNorm('oppwa.com'), null); assert.equal(B.siteNorm('https://www.ikea.com/nl/nl/'), 'ikea.com');
});
test('bedrag: alleen als het zeker is', () => {
  const ok = (t, k, b) => assert.deepEqual(B.bedragVan([].concat(t), k), { ok: true, bedrag: b }, JSON.stringify([t, k]));
  const nee = (t, k) => assert.equal(B.bedragVan([].concat(t), k).ok, false, JSON.stringify([t, k]));
  ok('Subtotaal € 35,00\nBTW € 7,50\nTotaal € 42,50', 'Betaal', 42.5); ok('Totaal\n\n€ 1.042,50', '', 1042.5); ok('Totaal incl. btw: € 15,00\nArtikel € 10,00', 'Betaal € 15,00', 15);
  ok('€ 42,50 aan Q-Park', 'Betalen', 42.5); ok('Te betalen: 42,- euro', '', 42); ok('Totaal EUR 42.50', 'Pay €42.50', 42.5); ok('Totaal excl. btw € 10,00\nTotaal € 12,10', '', 12.1);
  ok('Gesamtbetrag 19,90 €\nVersand 4,90 €', 'Jetzt zahlen', 19.9); ok('Totaal\u00a0€\u00a042,50', '', 42.5); ok(['kaart', 'Total €1,042.50'], '', 1042.5);
  nee('Total $42.50', ''); nee('Totaal € 10,00\nTotaal € 12,00', ''); nee('a € 3,00 b € 4,00', ''); nee('geen bedrag', 'Betalen'); nee('Totaal € 42,50', 'Betaal € 52,50'); nee('Total £42.50', 'Pay now'); nee('Totaal 42,50', 'Betaal'); nee('€ 42,50', 'Pay $42.50');
});
test('verboden: abonnement, cadeaubon, crypto; niet het kortingsveld of de nieuwsbrief', () => {
  for (const t of ['€ 9,99 per maand', 'Wordt automatisch verlengd', 'Je abonnement start vandaag', 'Billed monthly', 'Bol cadeaubon € 25,00', 'Koop bitcoin', 'Gratis proefperiode, daarna € 5/maand']) assert.ok(B.verboden([t]), t);
  for (const t of ['Heb je een cadeaubon? Voer de code in', 'Schrijf je in voor de nieuwsbrief', 'Parkeren zaterdag 27 december', 'Code cadeaukaart inwisselen']) assert.equal(B.verboden([t]), null, t);
});
test('velden en knoppen', () => {
  for (const [a, s] of [['billing cc-number | number', 'nummer'], ['cc-exp', 'verval'], ['cc-csc', 'cvc'], ['encryptedCardNumber', 'nummer'], ['encryptedExpiryDate', 'verval'], ['encryptedSecurityCode', 'cvc'], ['MM / YY', 'verval'], ['Kaartnummer', 'nummer'],
    ['cc-exp-month', 'maand'], ['cc-exp-year', 'jaar'], ['cardHolder', 'naam'], ['email', null], ['postcode', null], ['Kortingscode', null], ['telefoonnummer', null]]) assert.equal(B.veldSoort(a), s, a);
  for (const a of ['Your payment is processed', 'Payment has been processed', 'Betaling geslaagd']) assert.ok(!B.GEWEIGERD_RE.test(a), a);
  for (const a of ['Payment could not be processed', 'Card declined', 'Betaling geweigerd', 'Zahlung fehlgeschlagen']) assert.ok(B.GEWEIGERD_RE.test(a), a);
  assert.ok(B.BETAAL_RE.test('Betaal € 42,50')); assert.ok(B.BETAAL_RE.test('Zahlungspflichtig bestellen')); assert.ok(B.BETAAL_NIET_RE.test('Betaal met Google Pay'));
  for (const a of ['Kaart bewaren voor een volgende keer', 'Bewaar mijn kaart', 'Save my info for next time', 'Kaartgegevens onthouden', 'Karte speichern']) assert.ok(B.BEWAAR_RE.test(a), a);
  for (const a of ['Ik ga akkoord met de voorwaarden', 'Nieuwsbrief ontvangen']) assert.ok(!B.BEWAAR_RE.test(a), a);
});
