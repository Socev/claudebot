'use strict';
// wv5175 (David, 26-12-2026): de stand = ingelezen portefeuille plus latere transacties, en Ingelegd uit twee bronnen elk één keer. VERZONNEN gegevens.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require(process.env.BL_JS || '../beleggen.js');

const CHIPS = 'US0000000017', ZORG = 'US0000000025';
const kom = (n) => '"' + Number(n).toFixed(2).replace('.', ',') + '"';
// wisselkoers steeds 1,25 USD per euro; kosten 2 euro
const portef = (contant, regels) => ['Product,Symbool/ISIN,Aantal,Slotkoers,Lokale waarde,,Waarde in EUR', 'CASH & CASH FUND & FTX CASH (EUR),,,,EUR,' + kom(contant) + ',' + kom(contant)]
  .concat(regels.map(([naam, isin, n, k]) => [naam, isin, n, kom(k), 'USD', kom(n * k), kom(n * k / 1.25)].join(','))).join('\n') + '\n';
let nr = 0;
const tx = (dag, tijd, naam, isin, n, k) => { nr++; const eur = -n * k / 1.25; return [dag.split('-').reverse().join('-'), tijd, naam, isin, 'NDQ', 'XNAS', n, '"' + k.toFixed(4).replace('.', ',') + '"', 'USD', kom(-n * k), 'USD', kom(eur), '"1,2500"', '"0,00"', '"-2,00"', kom(eur - 2),
  'aaaa0000-0000-0000-0000-' + String(nr).padStart(12, '0')].join(','); };
const TXKOP = 'Datum,Tijd,Product,ISIN,Beurs,Uitvoeringsplaats,Aantal,Koers,,Lokale waarde,,Waarde EUR,Wisselkoers,AutoFX Kosten,Transactiekosten en/of kosten van derden EUR,Totaal EUR,Order ID';

function wereld(o) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-stand-'));
  const w = { bank: (o && o.bank) || [], vandaag: '2026-11-28' };
  w.m = B.maak({ dbPad: path.join(map, 'beleggen.sqlite'), vaultSchrijf: () => {}, vandaag: () => w.vandaag, bankStortingen: () => w.bank });
  w.lees = (tekst, naam, datum) => { const u = w.m.app({ methode: 'POST', pad: '/app/beleggen/bestand', body: { tekst, naam: naam || 'x.csv', datum, bewaar: true } }); assert.strictEqual(u.status, 200, JSON.stringify(u.body)); return u.body; };
  // de portefeuille is op zijn eigen dag om 09:00 Nederlandse tijd ingelezen (op = UTC)
  w.port = (datum, contant, regels) => { w.lees(portef(contant, regels), 'Portfolio.csv', datum); w.m.metDb((db) => db.prepare("UPDATE bestand SET op = ? WHERE id = (SELECT MAX(id) FROM bestand)").run(datum + 'T08:00:00.000Z'), true); };
  w.tx = (rijen, naam) => w.lees([TXKOP].concat(rijen).join('\n') + '\n', naam);
  w.koersen = (isin, rij) => w.m.zetKoersen({ koersen: rij.map(([datum, slot]) => ({ isin, datum, slot: String(slot), valuta: 'USD', bron: 'nasdaq' })), wissels: rij.map(([datum]) => ({ valuta: 'USD', datum, per_eur: '1.25' })) });
  w.o = () => w.m._overzicht();
  return w;
}
const KOERS = [['2026-11-12', 90], ['2026-11-13', 100], ['2026-11-16', 100], ['2026-11-20', 100], ['2026-11-23', 110], ['2026-11-24', 125], ['2026-11-25', 125], ['2026-11-27', 125]];
const lijn = (o) => Object.fromEntries(o.stand.daglijn.punten.map((p) => [p.datum.slice(8), p.waarde_cent]));

test('verkoop na de portefeuille (uit de mail): aantal, contant, waarde, resultaat en daglijn kloppen; label portefeuille plus 1 transactie', () => {
  const w = wereld({ bank: [{ datum: '2026-11-13', cent: -100000 }] });
  w.koersen(CHIPS, KOERS);
  w.tx([tx('2026-11-13', '21:04', 'VOORBEELD CHIPS', CHIPS, 5, 100)]);   // -400 -2
  w.port('2026-11-23', 598, [['VOORBEELD CHIPS', CHIPS, 5, 100]]);
  let o = w.o();
  assert.strictEqual(o.stand.bij, null); assert.strictEqual(o.stand.posities[0].aantal, '5');
  w.tx([tx('2026-11-24', '15:30', 'Voorbeeld Chips', CHIPS, -4, 125)], 'mail:abc');   // +400 -2
  o = w.o();
  assert.deepStrictEqual(o.stand.bij, { datum: '2026-11-23', transacties: 1, inleg: 0, tot: '2026-11-24', koop_tot: null, contant: 'berekend', onvolledig: false });
  assert.strictEqual(o.stand.datum, '2026-11-23'); assert.strictEqual(o.stand.bron, 'bestand');
  assert.strictEqual(o.stand.posities.length, 1);
  const p = o.stand.posities[0];
  assert.deepStrictEqual([p.aantal, p.koers, p.waarde_eur_cent, p.lokaal_cent, p.bron], ['1', '125.0000', 10000, 12500, 'bestand']);
  assert.ok(!('basis' in p) && !('basis' in o.stand.cash[0]), 'intern veld niet naar de app');
  assert.strictEqual(o.stand.verdeling.cash_cent, 59800 + 39800);
  assert.strictEqual(o.stand.vandaag.waarde_cent, 10000); assert.strictEqual(o.stand.vandaag.aankoop_cent, 8040);
  assert.deepStrictEqual(lijn(o), { 13: 40000, 16: 40000, 20: 40000, 23: 44000, 24: 10000, 25: 10000, 27: 10000 }, 'per dag het aantal van die dag; niets vóór de eerste aankoop');
  assert.strictEqual(o.stand.daglijn.vanaf, null);
  // sluitproef: waarde + contant = ingelegd + resultaat na kosten
  assert.strictEqual(o.geld.ingelegd_cent, 100000);
  assert.strictEqual(o.stand.vandaag.waarde_cent + o.stand.verdeling.cash_cent, o.geld.ingelegd_cent + o.geld.resultaat_cent);
  // Financiën en de peilwaarde rekenen met hetzelfde contant, gemarkeerd
  const x = w.m.waardeOpDatum('2026-11-28');
  assert.deepStrictEqual([x.effecten_cent, x.cash_cent, x.volledig], [10000, 99600, false]);
  assert.ok(x.markering.some((m) => /contant bij DEGIRO berekend: je portefeuille van 23-11-2026 plus 1 transactie;/.test(m)), x.markering.join('|'));
  assert.strictEqual(w.m.waardeOpDatum('2026-11-23').cash_cent, 59800, 'op de portefeuilledag zelf: contant uit het bestand');
  assert.strictEqual(w.m.gesprek({ opdracht: 'stand' }).body.stand.bron_uitleg, 'portefeuille van 23-11-2026 plus 1 transactie');
});

test('koop na de portefeuille: bestaande positie groeit, nieuwe positie komt erbij; contant omlaag; ook met een storting erbij', () => {
  const w = wereld();
  w.koersen(CHIPS, KOERS); w.koersen(ZORG, KOERS);
  w.tx([tx('2026-11-13', '21:04', 'VOORBEELD CHIPS', CHIPS, 5, 100)]);
  w.port('2026-11-23', 100, [['VOORBEELD CHIPS', CHIPS, 5, 100]]);
  w.tx([tx('2026-11-24', '15:30', 'VOORBEELD CHIPS', CHIPS, 1, 100)]);   // -82
  let o = w.o();
  assert.strictEqual(o.stand.posities[0].aantal, '6'); assert.strictEqual(o.stand.verdeling.cash_cent, 1800);
  assert.strictEqual(o.stand.bij.koop_tot, '2026-11-24');
  w.tx([tx('2026-11-25', '15:30', 'VOORBEELD ZORG', ZORG, 2, 125)]);   // -202: meer dan er contant is → er mist een storting
  o = w.o();
  assert.deepStrictEqual(o.stand.posities.map((p) => [p.sleutel, p.aantal]).sort(), [['isin:' + CHIPS, '6'], ['isin:' + ZORG, '2']]);
  assert.strictEqual(o.stand.bij.contant, 'onbekend'); assert.strictEqual(o.stand.cash.length, 0);
  assert.strictEqual(w.m.gesprek({ opdracht: 'stand' }).body.stand.contant_eur, null);
  assert.strictEqual(w.m.waardeOpDatum('2026-11-28').cash_cent, null);
  assert.ok(w.m.waardeOpDatum('2026-11-28').markering.some((m) => /niet vast te stellen: 2 transacties na je portefeuille/.test(m)));
  w.bank = [{ datum: '2026-11-25', cent: -50000 }];   // de storting staat in de bank
  o = w.o();
  assert.strictEqual(o.stand.verdeling.cash_cent, 1800 - 20200 + 50000);
  assert.deepStrictEqual([o.stand.bij.transacties, o.stand.bij.inleg, o.stand.bij.contant], [2, 1, 'berekend']);
  assert.strictEqual(o.stand.vandaag.waarde_cent, 60000 + 20000); assert.strictEqual(o.stand.vandaag.aankoop_cent, 40200 + 8200 + 20200);
  assert.ok(w.m.koersData().posities.some((p) => p.isin === ZORG), 'de nieuwe positie krijgt een dagkoers');
});

test('review MOET 1 (ronde 2): overzicht zonder storting — totaal inleg onbekend, maar een latere bankstorting telt wel in contant', () => {
  const w = wereld({ bank: [{ datum: '2026-11-25', cent: -50000 }] });
  w.koersen(CHIPS, KOERS);
  w.m.metDb((db) => db.prepare("INSERT INTO rekening (sleutel, datum, omschrijving, mutatie_cent, mutatie_valuta, op) VALUES ('r', '2026-11-13', 'DEGIRO Aansluitingskosten', -250, 'EUR', 'x')").run(), true);
  w.port('2026-11-23', 100, [['VOORBEELD CHIPS', CHIPS, 5, 100]]);
  const o = w.o();
  assert.strictEqual(o.geld.ingelegd_cent, null);
  assert.strictEqual(o.stand.verdeling.cash_cent, 60000);
  assert.deepStrictEqual([o.stand.bij.transacties, o.stand.bij.inleg, o.stand.bij.tot], [0, 1, null]);
  assert.strictEqual(w.m.waardeOpDatum('2026-11-28').cash_cent, 60000);
});

test('later ingelezen portefeuille wint: niets dubbel, en een transactie op de portefeuilledag telt alleen als hij van na het inlezen is', () => {
  const w = wereld();
  w.koersen(CHIPS, KOERS);
  w.tx([tx('2026-11-13', '21:04', 'VOORBEELD CHIPS', CHIPS, 5, 100)]);
  w.port('2026-11-23', 598, [['VOORBEELD CHIPS', CHIPS, 5, 100]]);
  w.tx([tx('2026-11-24', '15:30', 'VOORBEELD CHIPS', CHIPS, -4, 125)]);
  w.port('2026-11-25', 996, [['VOORBEELD CHIPS', CHIPS, 1, 125]]);
  let o = w.o();
  assert.strictEqual(o.stand.bij, null); assert.strictEqual(o.stand.posities[0].aantal, '1'); assert.strictEqual(o.stand.verdeling.cash_cent, 99600);
  assert.strictEqual(lijn(o)[23], 44000); assert.strictEqual(lijn(o)[24], 10000);
  w.tx([tx('2026-11-25', '08:59', 'VOORBEELD CHIPS', CHIPS, 1, 125)]);
  assert.strictEqual(w.o().stand.posities[0].aantal, '1', 'vóór het inlezen (09:00): zit al in het bestand');
  w.tx([tx('2026-11-25', '15:30', 'VOORBEELD CHIPS', CHIPS, 2, 125)]);
  o = w.o();
  assert.strictEqual(o.stand.posities[0].aantal, '3', 'na het inlezen op dezelfde dag');
  assert.strictEqual(w.m.waardeOpDatum('2026-11-25').posities[0].aantal, '3');
});

test('alles verkocht na de portefeuille: positie weg uit de stand, dagen ervoor blijven in de lijn; meer verkocht dan er was = onvolledig', () => {
  const w = wereld();
  w.koersen(CHIPS, KOERS); w.koersen(ZORG, KOERS);
  w.tx([tx('2026-11-13', '21:04', 'VOORBEELD CHIPS', CHIPS, 5, 100), tx('2026-11-13', '20:04', 'VOORBEELD ZORG', ZORG, 2, 100)]);
  w.port('2026-11-23', 500, [['VOORBEELD CHIPS', CHIPS, 5, 100], ['VOORBEELD ZORG', ZORG, 2, 100]]);
  w.tx([tx('2026-11-24', '15:30', 'VOORBEELD ZORG', ZORG, -2, 125)]);
  let o = w.o();
  assert.deepStrictEqual(o.stand.posities.map((p) => p.sleutel), ['isin:' + CHIPS]);
  assert.strictEqual(lijn(o)[23], 44000 + 17600); assert.strictEqual(lijn(o)[24], 50000);
  w.tx([tx('2026-11-25', '15:30', 'VOORBEELD CHIPS', CHIPS, -6, 125)]);
  o = w.o();
  assert.strictEqual(o.stand.bij.onvolledig, true); assert.strictEqual(o.stand.onvolledig, true); assert.strictEqual(o.stand.posities.length, 0);
});

test('historie van vóór de eerste transactie onbekend: de lijn begint bij de oudste portefeuille die klopt', () => {
  const w = wereld();
  w.koersen(CHIPS, KOERS);
  w.port('2026-11-16', 100, [['VOORBEELD CHIPS', CHIPS, 7, 100]]);   // 7 stuks waarvan geen aankoop bekend is
  w.port('2026-11-23', 100, [['VOORBEELD CHIPS', CHIPS, 7, 110]]);
  w.tx([tx('2026-11-24', '15:30', 'VOORBEELD CHIPS', CHIPS, -4, 125)]);
  let o = w.o();
  assert.strictEqual(o.stand.daglijn.vanaf, '2026-11-16');
  assert.deepStrictEqual(lijn(o), { 16: 56000, 20: 56000, 23: 61600, 24: 30000, 25: 30000, 27: 30000 });
  assert.strictEqual(o.geld.resultaat_reden, 'aankoop', 'aankoopwaarde onbekend: geen resultaat verzinnen');
  // klopt de oudste portefeuille niet met de transacties, dan begint de lijn bij de volgende
  const v = wereld();
  v.koersen(CHIPS, KOERS);
  v.port('2026-11-16', 100, [['VOORBEELD CHIPS', CHIPS, 2, 100]]);
  v.port('2026-11-23', 100, [['VOORBEELD CHIPS', CHIPS, 7, 110]]);
  assert.strictEqual(v.o().stand.daglijn.vanaf, '2026-11-23');
});

test('signaal: "Niets doen" blijft staan na een verkoop, een aankoop na de portefeuille geeft een nieuw signaal', () => {
  const w = wereld();
  w.tx([tx('2026-11-13', '21:04', 'VOORBEELD CHIPS', CHIPS, 5, 100)]);
  w.port('2026-11-23', 598, [['VOORBEELD CHIPS', CHIPS, 5, 100]]);
  const post = (pad, body) => { const u = w.m.app({ methode: 'POST', pad: '/app/beleggen/' + pad, body }); assert.strictEqual(u.status, 200, JSON.stringify(u.body)); };
  post('soort', { sleutel: 'isin:' + CHIPS, soort: 'tech' });
  post('plan', { vraag: 8, tekst: 'x', waarden: { max_aandeel: '30' } });
  const max = () => w.o().signalen.filter((s) => s.soort === 'boven_maximum');
  assert.strictEqual(max().length, 1);
  post('signaal', { sleutel: max()[0].sleutel, keuze: 'niets' });
  w.tx([tx('2026-11-24', '15:30', 'VOORBEELD CHIPS', CHIPS, -4, 125)]);
  assert.strictEqual(max().length, 0);
  w.tx([tx('2026-11-25', '15:30', 'VOORBEELD CHIPS', CHIPS, 1, 125)]);
  assert.strictEqual(max().length, 1); assert.match(max()[0].wat, /^Volgens je portefeuille van 23-11-2026 plus 2 transacties is /);
});

test('ingelegd: twee gelijke stortingen op één dag waarvan het overzicht er één kent, en één kwam terug', () => {
  const g = (rekening, bank) => { const x = B.geldOverzicht({ rekening, bank, transacties: [], vandaag: null }); return [x.ingelegd_cent, x.ingelegd_bron, x.ingelegd_bank || 0]; };
  const r = (datum, omschrijving, mutatie_cent) => ({ datum, omschrijving, mutatie_cent, mutatie_valuta: 'EUR' });
  const b = (datum, cent) => ({ datum, cent });
  const een = [r('2026-11-13', 'Reservation iDEAL', 100000), r('2026-11-13', 'Koop', -40000)];
  assert.deepStrictEqual(g(een, [b('2026-11-13', -100000), b('2026-11-13', -100000), b('2026-11-17', 100000)]), [100000, 'export+bank', 2]);
  assert.deepStrictEqual(g(een, [b('2026-11-13', -100000), b('2026-11-13', -100000)]), [200000, 'export+bank', 1]);
  assert.deepStrictEqual(g(een, [b('2026-11-13', -100000)]), [100000, 'export', 0], 'dezelfde storting maar één keer');
  assert.deepStrictEqual(g(een, [b('2026-11-12', -100000)]), [100000, 'export', 0], 'een dag verschil in boekdatum');
  assert.deepStrictEqual(g(een, [b('2026-11-01', -100000)]), [200000, 'export+bank', 1], 'zelfde bedrag, te ver uit elkaar = een andere storting');
  assert.deepStrictEqual(g(een, [b('2026-11-13', -50000)]), [150000, 'export+bank', 1], 'ander bedrag = een andere storting');
  // reservering, terugdraaien en echte storting = één; het terugdraaien is niet de opname die later in de bank staat
  const drie = [r('2026-11-10', 'Reservation iDEAL', 100000), r('2026-11-11', 'iDEAL storting', 100000), r('2026-11-11', 'Reservation iDEAL', -100000)];
  assert.deepStrictEqual(g(drie, [b('2026-11-10', -100000)]), [100000, 'export', 0]);
  assert.deepStrictEqual(g(drie, [b('2026-11-10', -100000), b('2026-11-14', 100000)]), [0, 'export+bank', 1]);
  // opname in beide bronnen
  assert.deepStrictEqual(g(een.concat([r('2026-11-20', 'Terugstorting', -30000)]), [b('2026-11-13', -100000), b('2026-11-22', 30000)]), [70000, 'export', 0]);
  // elke dag dezelfde inleg: het aantal paren is wat telt, niet welke
  const week = ['2026-11-02', '2026-11-04', '2026-11-06'];
  assert.deepStrictEqual(g(week.map((d) => r(d, 'iDEAL storting', 10000)), week.concat(['2026-11-08']).map((d) => b(d, -10000))), [40000, 'export+bank', 1]);
});

test('review MOET 1: een stand zonder aantal (eigen invoer) wordt nooit als nul stuks verder gerekend', () => {
  const d = { stand_bron: 'hand', stand_datum: '2026-11-24', portefeuille: { datum: '2026-11-23', tijd: null }, inleg: [], posities: [
    { sleutel: 'isin:' + CHIPS, regelsoort: 'effect', naam: 'VOORBEELD CHIPS', isin: CHIPS, aantal: null, koers: null, valuta: 'USD', waarde_eur_cent: 100000, bron: 'hand', basis: { datum: '2026-11-24', tijd: '10:00' } },
    { sleutel: 'cash:EUR', regelsoort: 'cash', naam: 'CASH', aantal: null, valuta: 'EUR', waarde_eur_cent: 50000, bron: 'bestand', basis: { datum: '2026-11-23', tijd: null } }],
  transacties: [{ sleutel: 't', datum: '2026-11-25', tijd: '15:30', naam: 'VOORBEELD CHIPS', isin: CHIPS, aantal: '2', koers: '125', valuta: 'USD', waarde_eur_cent: -20000, kosten_eur_cent: -200, totaal_eur_cent: -20200 }] };
  const x = B.metNaStand(d);
  assert.deepStrictEqual([x.posities[0].aantal, x.posities[0].waarde_eur_cent, x.stand_bij.onvolledig, x.aankoop_onvolledig], [null, 100000, true, true]);
  const w = B.waardeOp(d, () => null, () => null, '2026-11-28');
  assert.strictEqual(w.effecten_cent, 100000); assert.strictEqual(w.volledig, false);
  assert.ok(w.markering.some((m) => /eigen invoer zonder aantal/.test(m)));
});
