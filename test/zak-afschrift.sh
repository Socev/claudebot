#!/usr/bin/env bash
# wv4830: pot-afschrift.js met profiel (zakelijke ING-rekening: SLOEL, kostenmaatschap). Verzonnen IBAN's en namen. Toetst: ING-regels →
# SEPA-vorm (overboeking, incasso) en vrije vorm (bankkosten, pin) zonder aaneengeplakte woorden, kop/bestandsnamen per profiel, `vanaf`
# (eerdere posten in het beginsaldo, :60F: op de dag ervoor), round-trip door de lezer, en dat POT zonder profiel ongewijzigd ABN blijft.
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const P = require('./pot-afschrift.js'), L = require('./mt940-lezer.js');
let f = 0, g = 0; const t = (n, ok, x) => { ok ? g++ : f++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + JSON.stringify(x).slice(0, 400) + ']' : '')); };
const IB = 'NL00TEST0000000001', A = 'NL11TEST0000000002', B = 'NL22TEST0000000003';
let s = 100000, nr = 1;
const p = (datum, bedrag, regels, tegen_iban, soort) => { s = s + Math.round(bedrag * 100); return { nr: nr++, datum, bedrag, saldo_na: s / 100, tegenpartij: null, tegen_iban, regels, soort_bank: soort || null, code: null }; };
const voor = [p('2026-07-31', -1, ['Kosten Zakelijk Betalingsverkeer', 'Factuurnr. 1', 'Betreft IBAN: ' + IB])];
const post = [
  p('2026-08-03', 50, ['Naam: Praktijk Proef', 'Omschrijving: factuur 7', 'IBAN: ' + A, 'Datum/Tijd: 03-08-2026 10:00:00', 'Valutadatum: 03-08-2026'], A, 'Online bankieren'),
  p('2026-08-12', -20.5, ['Naam: Leverancier Proef B.V.', 'Omschrijving: 26X1', 'IBAN: ' + B, 'Kenmerk: K1', 'Machtiging ID: M1', 'Incassant ID: NL00ZZZ0', 'Doorlopende incasso', 'Valutadatum: 12-08-2026'], B, 'Incasso'),
  p('2026-08-20', -3.1, ['Winkel Proef 12 PROEFDORP NLD', 'Pasvolgnr: 001 20-08-2026 10:32', 'Transactie: X Term: Y', 'Valutadatum: 20-08-2026'], null, 'Betaalautomaat'),
  p('2026-08-26', -22.87, ['Kosten Zakelijk Betalingsverkeer', 'Factuurnr. 2', 'Betreft IBAN: ' + IB, 'Periode: 01-07-2026 / 31-07-2026'], null, 'Diversen'),
];
const inv = (x) => Object.assign({ rekening: { iban: IB }, maand: '2026-08', posten: post, voorDag: voor, eersteMaand: '2026-01', laatstGezien: '2026-09-15T08:00:00Z',
  nieuwstePost: '2026-09-01', vandaag: '2026-09-20', eigenIbans: [], gemaakt: '2026-09-20T10:00:00Z', profiel: { kort: 'PROEF', naam: 'Stichting Proef', bank: 'ING', bic: 'INGBNL2A' } }, x || {});
const r = P.maakAfschrift(inv());
t('maakt afschrift met profiel', r.ok === true, r.reden);
const a = L.leesMt940(r.mt940).afschriften[0];
t('kop ING en :20: per profiel', /^INGBNL2A\r\n940\r\nINGBNL2A\r\n:20:PROEF260831\r\n/.test(r.mt940));
t('bestandsnamen per profiel', r.bestandsnamen.mt940 === 'PROEF-2026-08.sta' && r.bestandsnamen.pdf === 'PROEF-afschrift 2026-08.pdf');
t('round-trip sluit, 4 posten', a.sluit && a.posten.length === 4 && a.begin.centen === 99900 && a.eind.centen === 100253, a);
t('overboeking in SEPA-vorm met naam en omschrijving', a.posten[0].ontleed.tegen_iban === A && a.posten[0].ontleed.naam === 'Praktijk Proef' && a.posten[0].ontleed.omschrijving === 'factuur 7', a.posten[0].ontleed);
t('incasso herkend met machtiging', a.posten[1].ontleed.is_incasso === true && /\/MARF\/M1\//.test(a.posten[1].omschrijving86) && /\/CSID\/NL00ZZZ0\//.test(a.posten[1].omschrijving86), a.posten[1]);
t('bankkosten vrije vorm zonder aaneengeplakte woorden', /Betalingsverkeer Factuurnr\. 2/.test(a.posten[3].omschrijving86), a.posten[3].omschrijving86);
t('verrijking: bijdrage praktijk, incasso, pin, bankkosten', r.regels.map((x) => x.wat).join('|') === 'Bijdrage praktijk|Incasso|Pinbetaling of overig|Bankkosten', r.regels.map((x) => x.wat));
t('pin: tegenpartij = eerste bankregel, omschrijving = rest', r.regels[2].tegenpartij === 'Winkel Proef 12 PROEFDORP NLD' && /^Pasvolgnr/.test(r.regels[2].omschrijving), r.regels[2]);
const v = P.maakAfschrift(inv({ vanaf: '2026-08-11' }));
const av = L.leesMt940(v.mt940).afschriften[0];
t('vanaf: eerdere post in het beginsaldo, :60F: op de dag ervoor', v.ok && av.posten.length === 3 && av.begin.centen === 104900 && av.begin.datum === '2026-08-10' && av.sluit, av);
t('vanaf zonder profiel genegeerd', (() => { const x = P.maakAfschrift(inv({ vanaf: '2026-08-11', profiel: undefined })); return x.ok === true && L.leesMt940(x.mt940).afschriften[0].posten.length === 4; })());
t('profiel ongeldig geweigerd', P.maakAfschrift(inv({ profiel: { kort: 'x', naam: 'y', bic: 'Z' } })).ok === false);
const z = P.maakAfschrift(inv({ profiel: undefined }));
t('zonder profiel: ABN-kop zoals altijd', z.ok === true && /^ABNANL2A\r\n940\r\nABNANL2A\r\n:20:ABN AMRO BANK NV\r\n/.test(z.mt940), z.reden);
console.log('\n' + g + ' groen, ' + f + ' rood'); process.exit(f ? 1 : 0);
JS
