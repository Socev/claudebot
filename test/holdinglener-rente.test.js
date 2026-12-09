'use strict';
// wv4445: OVIS HoldingLener fase 5 — rentewachter (plan v2 § 4). Alleen VERZONNEN gegevens en verzonnen ECB-cijfers.
// Toetst: ECB-antwoord ontleden (vreemde waarden overgeslagen), alles-of-niets bij een ontbrekende reeks; schema 5 op een databank van schema 4
// via een alleen-lezende route; een norm wijzigt nooit zonder Ja (de databank weigert de rest); een voorstel wordt getoetst (bron, citaat,
// bereik); een norm geldt pas vanaf zijn ingangsmaand; een bedrag van vorig jaar is niet zeker en een bevestiging maakt het weer zeker; de band
// per soort lening; een vaste rente telt op het moment van afspreken; de seinen (rentevast, drie maanden buiten de band, rc, excessief lenen,
// normvoorstel); stilte als alles binnen is; nooit twee keer; dicht als het niet meer speelt; ECB-storing of een gestopte reeks → één box-rij.
// Draaien: node --test test/holdinglener-rente.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));
const { DatabaseSync } = require('node:sqlite');

let KLOK = '2026-11-30T10:00:00Z';
const NU = () => new Date(KLOK);
const MND = (van, tot) => { const u = []; let [y, m] = van.split('-').map(Number); const [ty, tm] = tot.split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { u.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } return u; };
// Een verzonnen ECB-antwoord in de vorm van jsondata (structuur zoals gemeten op 30-11-2026)
function ecbJson(reeksen, maanden, extra) {
  const items = Array.from(new Set(reeksen.map((r) => r.split('.')[0]))), mats = Array.from(new Set(reeksen.map((r) => r.split('.')[1]))), amts = Array.from(new Set(reeksen.map((r) => r.split('.')[2])));
  const series = {};
  for (const r of reeksen) {
    const [b, m, a] = r.split('.');
    const obs = {};
    maanden.forEach((mm, i) => { const w = typeof extra === 'function' ? extra(r, mm) : 5; if (w !== undefined) obs[String(i)] = [w]; });
    series[`0:0:0:${items.indexOf(b)}:${mats.indexOf(m)}:0:${amts.indexOf(a)}:0:0:0`] = { observations: obs };
  }
  return { dataSets: [{ series }], structure: { dimensions: { series: [
    { id: 'FREQ', values: [{ id: 'M' }] }, { id: 'REF_AREA', values: [{ id: 'NL' }] }, { id: 'BS_REP_SECTOR', values: [{ id: 'B' }] },
    { id: 'BS_ITEM', values: items.map((id) => ({ id })) }, { id: 'MATURITY_NOT_IRATE', values: mats.map((id) => ({ id })) }, { id: 'DATA_TYPE_MIR', values: [{ id: 'R' }] },
    { id: 'AMOUNT_CAT', values: amts.map((id) => ({ id })) }, { id: 'BS_COUNT_SECTOR', values: [{ id: '2250' }] }, { id: 'CURRENCY_TRANS', values: [{ id: 'EUR' }] }, { id: 'IR_BUS_COV', values: [{ id: 'N' }] }],
    observation: [{ id: 'TIME_PERIOD', values: maanden.map((id) => ({ id })) }] } } };
}
const ALLE = Object.keys(HL.ECB_REEKS || {});
// Verzonnen markt: hypotheek 3% (2023) → 4% (2026), huishoudens 5%, doorlopend 4,6%, bedrijf ≤250k 5%, ≤1 mln 4,8%
function markt(r, m) {
  if (r.startsWith('A2C')) return m < '2024-01' ? 3 : 4;
  return { 'A2D.A.A': 5, 'A2Z.A.A': 4.6, 'A2A.A.2': 5, 'A2A.A.0': 4.8 }[r];
}
const antwoorden = (tot, f) => [ecbJson(ALLE.slice(0, 4), MND('2022-01', tot || '2026-09'), f || markt), ecbJson(ALLE.slice(4, 6), MND('2022-01', tot || '2026-09'), f || markt), ecbJson(ALLE.slice(6), MND('2022-01', tot || '2026-09'), f || markt)];

function start(extra) {
  return { versie: 'r1', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding' },
    { id: 'werk', naam: 'Proef Praktijk B.V.', soort: 'eigen', positie: 'tolgaarde' },
    { id: 'phbv', naam: 'Proef Beheer B.V.', soort: 'eigen', positie: 'praktijkhouders' },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon' },
    { id: 'derde', naam: 'Proef Financier B.V.', soort: 'bedrijf' },
  ], leningen: [
    // vaste rente, afgesproken in 2023 (markt 3%): 3,8% was toen binnen (3,0–4,0), nu onder (4,0–5,0); oordeel = toen
    { id: 'woning', naam: 'Woninglening proef', gever: 'hold', nemer: 'samen', soort: 'woninglening', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2023-06-01', vorm: 'annuitair', hoofdsom: '30000', rente: '3,8', termijnen: 360, eerste: '2023-07-01' }] },
    // variabel, al lang 2%: drie maanden onder de band → sein
    { id: 'opeis', naam: 'Opeisbare lening proef', gever: 'hold', nemer: 'ik', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen', rente: '2' }], standen: [{ op: '2025-01-01', bedrag: '5000', bron: 'proef' }] },
    // bv → bv met rentevast tot over 3 maanden → sein
    { id: 'groep', naam: 'Groepslening proef', gever: 'hold', nemer: 'werk', soort: 'lening', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'lineair', hoofdsom: '20000', rente: '5,5', termijnen: 60, eerste: '2024-02-01', rentevast_tot: '2027-03-01' }] },
    // rekening-courant zonder rente, stand dit jaar 16.000 → sein rc (voorwaarschuwing)
    { id: 'rc', naam: 'Rekening-courant proef', gever: 'werk', nemer: 'ik', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2022-01-01', vorm: 'rekening-courant', grens: '17500' }], standen: [{ op: '2026-01-01', bedrag: '3000', bron: 'proef' }, { op: '2026-06-01', bedrag: '16000', bron: 'proef' }] },
    // derde → eigen bv: geen band, wel ijkpunt
    { id: 'markt', naam: 'Lening financier proef', gever: 'derde', nemer: 'werk', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'geen', rente: '8' }], standen: [{ op: '2024-01-01', bedrag: '10000', bron: 'proef' }] },
    // privé → vriend renteloos: band op het scherm, nooit een sein
    { id: 'vriend', naam: 'Lening vriend proef', gever: 'ik', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'geen_contract', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen', rente: '0' }], standen: [{ op: '2025-01-01', bedrag: '1000', bron: 'proef' }] },
  ].concat(extra || []) };
}
function maak(st) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-rente-'));
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(st || start()));
  return { h: HL.maak({ map, nu: NU }), map };
}
const ov = (h) => h.app({ pad: '/app/holdinglener', methode: 'GET' }).body;
const det = (h, id) => h.app({ pad: '/app/holdinglener/lening/' + id, methode: 'GET' }).body;
const db = (map) => new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
const VOORSTEL = { soort: 'vast:excessief', maand: '2027-01', waarde: '420.000', bron: 'https://www.eerstekamer.nl/behandeling/20261112/gewijzigd_voorstel_van_wet_2',
  citaat: 'Voor 2027 bedraagt het grensbedrag € 420.000 per belastingplichtige (proeftekst).' };

test.beforeEach(() => { KLOK = '2026-11-30T10:00:00Z'; });

test('ECB-antwoord ontleden: bekende reeksen, vreemde waarden en een ander land overgeslagen', () => {
  const j = ecbJson(['A2C.F.A', 'A2D.A.A', 'XXX.A.A'], ['2026-08', '2026-09', 'kapot'], (r, m) => (r === 'A2D.A.A' && m === '2026-09' ? 99 : 4.25));
  const u = HL.ecbLees(j);
  assert.strictEqual(u.leesbaar, true);
  assert.deepStrictEqual(u.rijen.map((x) => `${x.reeks} ${x.maand} ${x.waarde}`).sort(), ['A2C.F.A 2026-08 4.25', 'A2C.F.A 2026-09 4.25', 'A2D.A.A 2026-08 4.25']);
  assert.strictEqual(u.overgeslagen, 4, 'reeks XXX (1), waarde 99 (1), maand kapot (2 reeksen)');
  j.structure.dimensions.series[1].values[0].id = 'DE';
  assert.strictEqual(HL.ecbLees(j).rijen.length, 0, 'alleen Nederland');
  assert.strictEqual(HL.ecbLees({ iets: 1 }).leesbaar, false);
});

test('schema 5 op een databank van schema 4 via een alleen-lezende route; startnormen 2026; ECB alles of niets', () => {
  const { h, map } = maak();
  ov(h);
  // terug naar schema 4: de tabellen van fase 5 weg (zoals op een pod met fase 4)
  const d = db(map);
  d.exec("DROP TABLE rentenorm; DROP TABLE rente_moment; DROP TABLE rente_melding; UPDATE meta SET waarde = '4' WHERE sleutel = 'schema';");
  d.close();
  const h2 = HL.maak({ map, nu: NU });
  const o = ov(h2);
  assert.ok(o.rente, 'het overzicht heeft het blok rente');
  assert.strictEqual(o.rente.normen.length, 12);
  assert.strictEqual(o.rente.ecb.zeker, false, 'nog geen ECB-cijfers = niet zeker');
  assert.strictEqual(det(h2, 'woning').ok, true, 'het detail werkt ook zonder ECB-cijfers');
  const v = h2.app({ pad: '/app/holdinglener/nieuw', methode: 'POST', body: { actie: 'voorstel', gever: 'hold', nemer: 'ik', soort: 'lening', vorm: 'opeisbaar', bedrag: '1000', rente: '5', ingang: '2026-12-01' } });
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  const d2 = db(map);
  assert.strictEqual(d2.prepare("SELECT waarde FROM meta WHERE sleutel = 'schema'").get().waarde, '5');
  assert.strictEqual(d2.prepare("SELECT COUNT(*) AS n FROM rentenorm WHERE staat = 'geldig'").get().n, 12);
  d2.close();
  assert.deepStrictEqual((({ nodig, eerste }) => ({ nodig, eerste }))(h2.ecbNodig()), { nodig: true, eerste: true });
  const half = antwoorden(); half[1] = ecbJson(['A2D.A.A'], ['2026-09'], () => 5);   // A2Z ontbreekt
  assert.strictEqual(h2.ecbBij(half).ok, false);
  assert.strictEqual(h2.ecbStand().metingen, 0, 'niets bewaard bij een ontbrekende reeks');
  assert.strictEqual(h2.ecbNodig().nodig, false, 'vandaag al geprobeerd');
  KLOK = '2026-12-01T10:00:00Z';
  assert.strictEqual(h2.ecbNodig().nodig, true, 'na een mislukte dag de volgende dag opnieuw');
  const r = h2.ecbBij(antwoorden());
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.nieuw, 8 * 57);
  assert.strictEqual(h2.ecbBij(antwoorden()).nieuw, 0, 'dezelfde cijfers: niets nieuw');
  const her = antwoorden('2026-09', (rr, m) => (rr === 'A2D.A.A' && m === '2026-09' ? 5.1 : markt(rr, m)));
  assert.strictEqual(h2.ecbBij(her).herzien, 1, 'een ECB-herziening overschrijft de meting');
});

test('een norm wijzigt nooit zonder Ja: de databank weigert wijzigen, wissen en zelf geldig zetten', () => {
  const { h, map } = maak();
  ov(h);
  const d = db(map);
  assert.throws(() => d.prepare("UPDATE rentenorm SET waarde = '1' WHERE soort = 'vast:excessief'").run(), /alleen van voorstel naar geldig/);
  assert.throws(() => d.prepare("DELETE FROM rentenorm WHERE soort = 'vast:excessief'").run(), /blijft staan/);
  assert.throws(() => d.prepare("INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES ('vast:excessief', '2027-01', '1', 'x', 'x', 'geldig', 'machinekamer')").run(), /alleen als voorstel/);
  assert.throws(() => d.prepare("INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES ('vast:excessief', '2027-01', '1', 'x', 'x', 'geldig', 'plan v2')").run(), /alleen als voorstel/);
  assert.throws(() => d.prepare("INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES ('vast:excessief', '2027-01', '1', 'x', 'x', 'meting', 'ecb')").run(), /alleen als voorstel/);
  const id = d.prepare("INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES ('vast:excessief', '2027-01', '1', 'x', 'x', 'voorstel', 'proef')").run().lastInsertRowid;
  assert.throws(() => d.prepare("UPDATE rentenorm SET staat = 'geldig', waarde = '2', besloten_op = 'x' WHERE id = ?").run(id), /alleen van voorstel naar geldig/);
  d.close();
});

test('normvoorstel: getoetst op soort, bereik, bron en citaat; geldig pas na Ja en pas vanaf zijn ingangsmaand; bevestiging voor een nieuw jaar', () => {
  const { h } = maak();
  ov(h);
  const fout = (b, re) => assert.throws(() => h.normVoorstel(b), re);
  fout(Object.assign({}, VOORSTEL, { soort: 'vast:iets' }), /onbekende norm/);
  fout(Object.assign({}, VOORSTEL, { bron: 'https://www.voorbeeld.nl/belastingdienst.nl' }), /bron/);
  fout(Object.assign({}, VOORSTEL, { bron: 'http://www.belastingdienst.nl/x' }), /bron/);
  fout(Object.assign({}, VOORSTEL, { citaat: 'te kort' }), /citaat/);
  fout(Object.assign({}, VOORSTEL, { citaat: 'Voor 2027 bedraagt het grensbedrag € 4.200.000 per persoon (proef).' }), /noemt dit getal niet/);
  fout(Object.assign({}, VOORSTEL, { waarde: '9.000.000' }), /bereik/);
  fout(Object.assign({}, VOORSTEL, { maand: '2025-01' }), /niet eerder ingaan/);
  fout({ soort: 'marge:bv_bv', maand: '2027-01', waarde: '2,5' }, /toelichting/);
  const v = h.normVoorstel(VOORSTEL);
  assert.strictEqual(v.ok, true);
  assert.throws(() => h.normVoorstel(VOORSTEL), /al een voorstel/);
  let o = ov(h);
  assert.strictEqual(o.rente.voorstellen.length, 1);
  assert.strictEqual(o.rente.voorstellen[0].nieuw, '€ 420.000');
  assert.strictEqual(o.rente.voorstellen[0].oud, '€ 500.000');
  assert.strictEqual(o.rente.normen.find((n) => n.soort === 'vast:excessief').tekst, '€ 500.000', 'een voorstel geldt nog niet');
  // Ja in december: in december blijft 500.000 gelden (review MOET 2), in januari 420.000
  const r = h.app({ pad: '/app/holdinglener/norm', methode: 'POST', body: { actie: 'ja', id: v.id } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(h.app({ pad: '/app/holdinglener/norm', methode: 'POST', body: { actie: 'ja', id: v.id } }).status, 404, 'niet twee keer');
  const { N } = h.normen();
  assert.strictEqual(HL.normOp(N, 'vast:excessief', '2026-12').waarde, 50000000);
  assert.strictEqual(HL.normOp(N, 'vast:excessief', '2027-01').waarde, 42000000);
  assert.strictEqual(HL.normOp(N, 'vast:excessief', '2027-01').zeker, true);
  // jaargrens: in 2027 is de rc-grens van 2026 niet zeker; een bevestiging met hetzelfde bedrag maakt hem weer zeker (review ZOU 1)
  KLOK = '2027-01-15T10:00:00Z';
  o = ov(h);
  const rc = o.rente.normen.find((n) => n.soort === 'vast:rc_grens');
  assert.strictEqual(rc.zeker, false);
  assert.match(rc.reden, /bedrag van 2026; voor 2027 nog niet nagelezen/);
  const b = h.normVoorstel({ soort: 'vast:rc_grens', maand: '2027-01', waarde: '17500', bron: 'https://zoek.officielebekendmakingen.nl/stcrt-2027-1.html', citaat: 'de rekening-courantschuld niet meer bedraagt dan € 17.500 (proeftekst)' });
  h.app({ pad: '/app/holdinglener/norm', methode: 'POST', body: { actie: 'ja', id: b.id } });
  assert.strictEqual(ov(h).rente.normen.find((n) => n.soort === 'vast:rc_grens').zeker, true);
  // Nee = afgewezen, telt nergens mee
  const c = h.normVoorstel({ soort: 'marge:bv_bv', maand: '2027-02', waarde: '3', toelichting: 'proef: ruimere marge zonder zekerheden' });
  h.app({ pad: '/app/holdinglener/norm', methode: 'POST', body: { actie: 'nee', id: c.id } });
  assert.strictEqual(HL.normOp(h.normen().N, 'marge:bv_bv', '2027-03').waarde, 2);
});

test('de band per soort lening, afgerond op 0,1 punt; vaste rente telt op het moment van afspreken; derde en vriend', () => {
  const { h } = maak();
  ov(h);
  h.ecbBij(antwoorden());
  const w = det(h, 'woning').rente;
  assert.strictEqual(w.soort, 'woning');
  assert.strictEqual(w.vast, true);
  assert.deepStrictEqual([w.toen.maand, w.toen.band.onder, w.toen.band.boven, w.toen.oordeel], ['2023-06', 3, 4, 'binnen']);
  assert.deepStrictEqual([w.band.onder, w.band.boven], [4, 5]);
  assert.strictEqual(w.oordeel, 'binnen', 'vast: het moment van afspreken telt, niet de markt van nu');
  assert.strictEqual(w.band.vergelijk[0].naam, 'hypotheken, rente meer dan 10 jaar vast', '360 maanden zonder rentevast = looptijd > 10 jaar');
  assert.ok(w.band.niet_zeker.some((x) => /marge/.test(x)), 'de marge is altijd "niet zeker"');
  const g = det(h, 'groep').rente;
  assert.deepStrictEqual([g.soort, g.band.onder, g.band.boven], ['bv_bv', 4.8, 7]);
  assert.deepStrictEqual(g.ijkpunten, [{ naam: 'Lening financier proef', rente: 8 }]);
  const o = det(h, 'opeis').rente;
  assert.deepStrictEqual([o.soort, o.band.onder, o.band.boven, o.oordeel, o.vast], ['bv_prive', 4.6, 6.5, 'onder', false]);
  assert.strictEqual(det(h, 'rc').rente.oordeel, 'vrij');
  assert.match(det(h, 'markt').rente.tekst, /markt zelf/);
  assert.strictEqual(det(h, 'vriend').rente.soort, 'prive_persoon');
  // naast het rentevak van een nieuwe lening
  const v = h.app({ pad: '/app/holdinglener/nieuw', methode: 'POST', body: { actie: 'voorstel', gever: 'hold', nemer: 'werk', soort: 'lening', vorm: 'opeisbaar', bedrag: '1000', rente: '9', ingang: '2026-12-01' } }).body;
  assert.deepStrictEqual([v.rente.soort, v.rente.oordeel, v.rente.band.maand], ['bv_bv', 'boven', '2026-09']);
  const v0 = h.app({ pad: '/app/holdinglener/nieuw', methode: 'POST', body: { actie: 'voorstel', gever: 'ik', nemer: 'vriend', soort: 'lening', vorm: 'opeisbaar', bedrag: '1000', rente: '0', ingang: '2026-12-01' } }).body;
  assert.match(v0.rente.tekst, /Renteloos aan familie of vrienden mag/);
});

test('seinen: één kaart met precies de nieuwe seinen; nooit twee keer; dicht als het niet meer speelt; vriend en derde nooit', () => {
  const { h } = maak();
  ov(h);
  h.ecbBij(antwoorden());
  const r = h.renteRonde();
  assert.deepStrictEqual(r.nieuw.map((x) => x.split(':').slice(0, 2).join(':')).sort(), ['band:opeis', 'rc:rc', 'rentevast:groep']);
  assert.ok(r.kaart && /^holdinglener-rente-[0-9a-f]{12}$/.test(r.kaart.sleutel));
  assert.ok(r.kaart.waarom.length <= 400 && r.kaart.titel.length <= 90);
  assert.ok(!/Jan Voorbeeld|financier/i.test(r.kaart.waarom), 'vriend en derde nooit in een sein');
  assert.strictEqual(r.momenten, 2, 'het moment van afspreken van de woninglening en de groepslening (rentevast) is vastgelegd');
  h.renteGemeld(r.kaart.sleutel, r.nieuw);
  const r2 = h.renteRonde();
  assert.strictEqual(r2.kaart, null, 'stilte: niets nieuw');
  assert.deepStrictEqual(r2.sluit, []);
  // de opeisbare lening krijgt een zakelijke rente (bevestigd): het bandsein speelt niet meer, maar de kaart heeft nog rc en rentevast
  const p = h.gebeurtenis({ actie: 'proef', soort: 'rente', lening: 'opeis', op: '2026-06-01', rente: '5', reden: 'proef: zakelijke rente', wie: 'david' });
  h.gebeurtenis({ actie: 'bevestig', id: p.id, wie: 'david' });
  const r3 = h.renteRonde();
  assert.strictEqual(r3.kaart, null);
  assert.deepStrictEqual(r3.sluit, [], 'de kaart blijft zolang er nog één sein op speelt');
});

test('stilte als alles binnen de band is; drie maanden nodig, twee is niet genoeg; excessief lenen boven 80% en in december', () => {
  const rustig = start();
  rustig.leningen = rustig.leningen.filter((l) => l.id === 'woning' || l.id === 'markt' || l.id === 'vriend');
  const { h } = maak(rustig);
  ov(h);
  h.ecbBij(antwoorden());
  const r = h.renteRonde();
  assert.strictEqual(r.kaart, null, 'stilte');
  assert.strictEqual(r.seinen, 0);
  // markt daalt pas twee maanden geleden onder 2% + … : een lening op 4% valt alleen in aug en sep buiten de band → geen sein
  const st = start([{ id: 'kort', naam: 'Korte proef', gever: 'hold', nemer: 'ik', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
    voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen', rente: '4' }], standen: [{ op: '2025-01-01', bedrag: '450000', bron: 'proef' }] }]);
  st.leningen = st.leningen.filter((l) => l.id === 'kort');
  const { h: h2 } = maak(st);
  ov(h2);
  h2.ecbBij(antwoorden('2026-09', (rr, m) => (rr === 'A2Z.A.A' && m >= '2026-08' ? 4.5 : rr === 'A2D.A.A' || rr === 'A2Z.A.A' ? 3.5 : markt(rr, m))));
  const s = h2.renteRonde();
  assert.ok(!s.nieuw.some((x) => x.startsWith('band:')), 'twee maanden buiten de band is geen sein');
  assert.deepStrictEqual(s.nieuw, ['excessief:2026'], 'schuld 450.000 > 80% van 500.000');
  assert.match(s.kaart.waarom, /meer dan 80% van de grens van € 500\.000/);
  h2.renteGemeld(s.kaart.sleutel, s.nieuw);
  KLOK = '2026-12-02T10:00:00Z';
  const dec = h2.renteRonde();
  assert.deepStrictEqual(dec.nieuw, ['excessief-dec:2026']);
  assert.match(dec.kaart.waarom, /Je zit er nu nog onder/);
});

test('normvoorstel → kaart; na Ja dicht. ECB-storing en een gestopte reeks → één box-rij, niet nog eens', () => {
  const st = start();
  st.leningen = st.leningen.filter((l) => l.id === 'woning');
  const { h } = maak(st);
  ov(h);
  h.ecbBij(antwoorden());
  const v = h.normVoorstel(VOORSTEL);
  const r = h.renteRonde();
  assert.deepStrictEqual(r.nieuw, ['norm:' + v.id]);
  assert.match(r.kaart.titel, /rentenorm: klopt het\?/);
  h.renteGemeld(r.kaart.sleutel, r.nieuw);
  h.normBesluit({ actie: 'ja', id: v.id });
  assert.deepStrictEqual(h.renteRonde().sluit.map((x) => x.sleutel), [r.kaart.sleutel]);
  assert.strictEqual(r.box, null, 'gezond: geen box-rij');
  // drie dagen mislukt
  for (const d of ['2026-12-01', '2026-12-02', '2026-12-03']) { KLOK = d + 'T10:00:00Z'; h.ecbMislukt('netwerk'); h.ecbMislukt('netwerk'); }
  assert.strictEqual(h.ecbStand().mislukt, 3, 'telt dagen, niet pogingen');
  const b = h.renteRonde();
  assert.ok(b.box && /mislukt al 3 dagen/.test(b.box.problemen[0]));
  h.boxGemeld(b.box.sleutel);
  KLOK = '2026-12-04T10:00:00Z'; h.ecbMislukt('netwerk');
  assert.strictEqual(h.renteRonde().box, null, 'dezelfde storing: niet nog eens');
  // weer gezond, maar een reeks staat stil (de ECB stopt hem): A2Z blijft op juni
  KLOK = '2027-02-10T10:00:00Z';
  const stil = antwoorden('2026-12'); stil[1] = ecbJson(['A2D.A.A', 'A2Z.A.A'], MND('2022-01', '2026-12'), (rr, m) => (rr === 'A2Z.A.A' && m > '2026-06' ? undefined : markt(rr, m)));
  assert.strictEqual(h.ecbBij(stil).ok, true);
  const o = h.renteRonde();
  assert.ok(o.box && o.box.problemen.some((x) => /A2Z\.A\.A/.test(x)), 'gestopte reeks gemeld');
  assert.ok(det(h, 'woning').rente.band.niet_zeker.length >= 1);
  const ov2 = ov(h);
  assert.strictEqual(ov2.rente.ecb.zeker, false, 'het scherm zegt niet zeker');
});

// ── de pod-tik in server.js (geknipt en in een vm gedraaid, met nep-onderdelen; zoals de bank-toets van fase 2) ──
test('pod-tik: ECB eens per dag, alles of niets; rente-ronde na de bankronde; mislukte zet komt terug zonder de bankronde te herhalen; box één keer', async () => {
  const vm = require('vm');
  const s = require('./server-bron.js').plat();   // wv4733: server.js + server-delen/
  const a = s.indexOf('const holdinglenerTikStand'), b = s.indexOf('if (holdinglenerApp && SERVER_ECHT) {', a);
  assert.ok(a > 0 && b > a);
  const log = [];
  let nodig = true, zetFaalt = true, box = { sleutel: 'rente-aaaaaaaaaa', problemen: ['verouderde reeks(en): A2Z.A.A'] };
  const app = {
    ronde: () => { log.push(['bankronde']); return { ok: true, kaart: null, nieuw: [], sluit: [], open: 0 }; },
    gemeld: () => {}, gesloten: () => {},
    ecbNodig: () => (nodig ? { nodig: true, eerste: false, urls: ['u1', 'u2', 'u3'] } : { nodig: false }),
    ecbBij: (j) => { log.push(['ecbBij', j.length]); nodig = false; return { ok: true, nieuw: 3, herzien: 0 }; },
    ecbMislukt: (r) => { log.push(['mislukt', r]); return { ok: false }; },
    renteRonde: () => ({ ok: true, kaart: { sleutel: 'holdinglener-rente-aaaaaaaaaaaa', titel: 't' }, nieuw: ['rc:x:2026'], sluit: [], seinen: 1, box, box_wis: false }),
    renteGemeld: (k, n) => log.push(['renteGemeld', k, n.length]), renteGesloten: () => {}, boxGemeld: (k) => { log.push(['boxGemeld', k]); box = null; },
  };
  const ctx = vm.createContext({ Intl, Date, String, Error, console, Object, holdinglenerApp: app, SERVER_ECHT: true, rolPrimair: () => true, logError: () => log.push(['fout']), appStaat: {},
    appSbRpc: async () => { throw new Error('niet gebruiken'); }, ovisBoxRij: () => { throw new Error('niet gebruiken'); } });
  vm.runInContext(s.slice(a, b).replace('const holdinglenerTikStand', 'var holdinglenerTikStand') + '\nthis.tik = holdinglenerTik; this.stand = holdinglenerTikStand;', ctx);
  let haalFaalt = true;
  const nep = { lijst: async () => ({ punten: [] }), zet: async (k) => { log.push(['zet', k.sleutel]); if (zetFaalt) throw new Error('db weg'); }, status: async () => {},
    haal: async (u) => { log.push(['haal', u]); if (haalFaalt && u === 'u2') throw Object.assign(new Error('x'), { code: 'HTTP 503' }); return { j: u }; },
    box: (rij) => { log.push(['box', /#holdinglener-rente/.test(rij) && /A2Z/.test(rij)]); return true; } };
  const t = (iso) => Object.assign({ nu: Date.parse(iso) }, nep);
  await ctx.tik(t('2026-12-08T05:30:00Z'));   // 06:30 NL: nog geen ECB, geen vak
  assert.ok(!log.some((x) => x[0] === 'haal'), 'voor 07:00 niets');
  await ctx.tik(t('2026-12-08T06:05:00Z'));   // 07:05: ECB, u2 faalt → alles mislukt
  assert.deepStrictEqual(log.filter((x) => x[0] === 'haal').map((x) => x[1]), ['u1', 'u2'], 'na de eerste fout gestopt');
  assert.deepStrictEqual(log.filter((x) => x[0] === 'mislukt'), [['mislukt', 'HTTP 503']]);
  assert.ok(!log.some((x) => x[0] === 'ecbBij'));
  haalFaalt = false;
  await ctx.tik(t('2026-12-08T06:35:00Z'));   // 07:35: ECB opnieuw (de module zegt nodig) en het ochtendvak: bankronde, rente-ronde, zet faalt
  assert.deepStrictEqual(log.filter((x) => x[0] === 'ecbBij'), [['ecbBij', 3]]);
  assert.strictEqual(log.filter((x) => x[0] === 'bankronde').length, 1);
  assert.ok(!log.some((x) => x[0] === 'renteGemeld'), 'niet gemeld als de zet faalde');
  assert.ok(!log.some((x) => x[0] === 'box'), 'de ronde brak af bij de zet, vóór de box');
  zetFaalt = false;
  await ctx.tik(t('2026-12-08T06:50:00Z'));   // volgende tik: alleen de rente-ronde opnieuw
  assert.strictEqual(log.filter((x) => x[0] === 'bankronde').length, 1, 'de bankronde niet nog eens');
  assert.deepStrictEqual(log.filter((x) => x[0] === 'renteGemeld'), [['renteGemeld', 'holdinglener-rente-aaaaaaaaaaaa', 1]]);
  assert.deepStrictEqual(log.filter((x) => x[0] === 'box'), [['box', true]]);
  assert.deepStrictEqual(log.filter((x) => x[0] === 'boxGemeld'), [['boxGemeld', 'rente-aaaaaaaaaa']]);
  const n = log.length;
  await ctx.tik(t('2026-12-08T07:05:00Z'));
  assert.strictEqual(log.length, n, 'zelfde vak, ECB al gedaan: niets');
  assert.ok(!JSON.stringify(ctx.stand).includes('rc:x'), 'de stand in /health heeft geen inhoud');
});
