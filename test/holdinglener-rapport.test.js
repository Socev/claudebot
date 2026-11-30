'use strict';
// wv4446: OVIS HoldingLener fase 6 — rapporten voor de boekhouder (plan v2 § 5). Alleen VERZONNEN gegevens.
// Toetst: invoer (soort, jaar, positie, lening); het leningenoverzicht per jaar (stand 1-1 en 31-12 gelijk aan het scherm, schema-aflossing en
// -rente, een afgeloste lening rekent vóór haar einde alsof ze liep, een slotaflossing vervangt de termijn van die dag, een aflossing zonder
// bedrag = het restant, niet verklaard = wat de bewegingen niet dekken, in de rc = niet in de totalen, onbekend = genoemd, niet opgeteld);
// rc-staat (hoogste stand, gemiddelde per dag, rente per dag, toets alleen met privé); aansluiting (koppeling op naam/soort/bedrag, een post die
// een ander bedrijf noemt telt niet, groep van leningen naar één rentepost, posten zonder lening, verschillenlijst, zonder jaarrekening eerlijk);
// aangifte (eigenwoningschuld, een middeldeel teruggerekend vanaf de bankstand, box 3 per 1-1, excessief lenen); saldobevestiging (alleen
// eigen partijen met saldo); de markdown geeft Excel-getallen (€ -1.234,56) en lekt geen tabelteken uit een naam.
// Draaien: node --test test/holdinglener-rapport.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));

const NU = () => new Date('2026-11-30T10:00:00Z');
function start() {
  return { versie: 'r6', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding', kvk: '12345678' },
    { id: 'werk', naam: 'Proef Praktijk B.V.', soort: 'eigen', positie: 'tolgaarde' },
    { id: 'beheer', naam: 'Proef Beheer B.V.', soort: 'eigen', positie: 'praktijkhouders' },
    { id: 'vriend', naam: 'Jan Voorbeeld | Zoon', soort: 'persoon' },
    { id: 'start', naam: 'Startup Proef B.V.', soort: 'bedrijf' },
    { id: 'bank', naam: 'Proefbank N.V.', soort: 'bank' },
  ], leningen: [
    // annuïtair 2024: 10.000, 6%, 24 termijnen vanaf 1-2-2024 (stand = schema)
    { id: 'annu', naam: 'Annuïtaire proef', gever: 'hold', nemer: 'beheer', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'schema',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'annuitair', hoofdsom: '10000', rente: '6', termijnen: 24, eerste: '2024-02-01' }],
      verloop: [{ op: '2024-01-01', soort: 'uitbetaling', bedrag: '10000', tekst: 'uitbetaald' }] },
    // rekening-courant met de DGA: standen van de boekhouder, 4% rente, grens 17.500
    { id: 'rc', naam: 'Rekening-courant proef', gever: 'hold', nemer: 'ik', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2023-01-01', vorm: 'rekening-courant', rente: '4', grens: '17500' }],
      standen: [{ op: '2024-12-31', bedrag: '10000', soort: 'boekhouding', bron: 'jaarrekening 2024' }, { op: '2025-07-01', bedrag: '20000', soort: 'boekhouding', bron: 'proef' }, { op: '2025-12-31', bedrag: '12000', soort: 'boekhouding', bron: 'jaarrekening 2025' }] },
    // een kortlopende die in de rc zit: niet in de totalen
    { id: 'kort', naam: 'Kortlopend in de rc', gever: 'hold', nemer: 'ik', soort: 'kortlopend', status: 'lopend', teken: 'geen_contract', in_lening: 'rc', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-03-01', vorm: 'geen' }], standen: [{ op: '2025-03-01', bedrag: '1500', bron: 'bank' }] },
    // afgelost in 2025 met een aflossing zonder bedrag (het restant), geen standen: saldo uit het verloop
    { id: 'oud', naam: 'Oude lening beheer', gever: 'hold', nemer: 'beheer', soort: 'lening', status: 'afgelost', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2022-06-01', vorm: 'geen', hoofdsom: '50000', rente: '5' }],
      verloop: [{ op: '2022-06-01', soort: 'uitbetaling', bedrag: '50000', tekst: 'proef' }, { op: '2025-03-01', soort: 'aflossing', bedrag: '20000', tekst: 'proef' }, { op: '2025-09-30', soort: 'aflossing', tekst: 'proef' }] },
    // lineair 12 × 1.000 vanaf 1-1-2025, 3%, met een slotaflossing op 1-7-2025 (de termijn van die dag vervalt)
    { id: 'lin', naam: 'Lineaire proef', gever: 'hold', nemer: 'start', soort: 'lening', status: 'afgelost', teken: 'getekend', saldo_uit: 'schema',
      voorwaarden: [{ vanaf: '2024-12-01', vorm: 'lineair', hoofdsom: '12000', rente: '3', aflossing: '1000', termijnen: 12, eerste: '2025-01-01' }],
      verloop: [{ op: '2024-12-01', soort: 'uitbetaling', bedrag: '12000', tekst: 'proef' }, { op: '2025-07-01', soort: 'aflossing', bedrag: '6000', tekst: 'restant' }] },
    // privé aan een vriend, stand onbekend vóór 2026 (alleen een stand in 2026)
    { id: 'vriend', naam: 'Lening vriend', gever: 'ik', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'geen_contract', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2020-01-01', vorm: 'geen' }], standen: [{ op: '2026-05-01', bedrag: '800', bron: 'opgave' }] },
    // woninglening holding → samen; hypotheek bank → samen: middeldeel lineair vanaf een stand op 1-10-2026, 300 per maand
    { id: 'woning', naam: 'Woninglening proef', gever: 'hold', nemer: 'samen', soort: 'woninglening', status: 'lopend', teken: 'getekend', saldo_uit: 'schema',
      voorwaarden: [{ vanaf: '2023-01-01', vorm: 'annuitair', hoofdsom: '30000', rente: '4', termijnen: 360, eerste: '2023-02-01' }] },
    { id: 'hypo', naam: 'Hypotheek proef', gever: 'bank', nemer: 'samen', soort: 'hypotheek', status: 'lopend', teken: 'getekend', saldo_uit: 'schema',
      voorwaarden: [{ deel: 'A', vanaf: '2015-01-01', vorm: 'lineair', hoofdsom: '200000', rente: '1.2', aflossing: '300', start: '100000', start_op: '2026-10-15', eerste: '2026-11-01', einde: '2050-01-01' }] },
  ] };
}
function maak(st) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-rapport-'));
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(st || start()));
  return { h: HL.maak({ map, nu: NU }), map };
}
const rij = (md, naam) => { const r = md.split('\n').find((x) => x.startsWith(`| ${naam} |`)); assert.ok(r, 'rij ' + naam); return r.split('|').slice(1, -1).map((x) => x.trim()); };
const JR = [   // verzonnen jaarrekening 2025 van de holding
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'balans_activa', pagina: 5, post: 'Vorderingen op participanten', bedrag: 12000 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 9, post: 'Rekening-courant directeur', bedrag: 12000 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 9, post: 'Hypothecaire lening u/g directeur', bedrag: 29000 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 9, post: 'Lening u/g Proef Beheer B.V.', bedrag: 4300 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 10, post: 'Lening u/g Proef Praktijk B.V.', bedrag: 7777 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 10, post: 'Deze lening is aangegaan met een looptijd van', bedrag: 2 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_wv', pagina: 12, post: 'Ontvangen rente rekening-courant Proef Praktijk B.V.', bedrag: 999 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_wv', pagina: 12, post: 'Ontvangen rente rekening-courant directeur', bedrag: 600 },
  { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_wv', pagina: 12, post: 'Ontvangen rente Proef Beheer B.V.', bedrag: 1500 },
  { entiteit: 'HOLD', boekjaar: 2024, jaar: 2024, sectie: 'toel_balans', pagina: 9, post: 'Rekening-courant directeur', bedrag: 10000 },
];

test('invoer: soort, jaar, positie en lening worden getoetst; standaard vorig jaar', () => {
  const { h, map } = maak();
  assert.throws(() => h.rapport({ soort: 'x', positie: 'holding' }), /soort is een van/);
  assert.throws(() => h.rapport({ soort: 'overzicht', positie: 'holding', jaar: 2027 }), /jaar tussen 2015 en 2026/);
  assert.throws(() => h.rapport({ soort: 'overzicht', positie: 'mars', jaar: 2025 }), /positie is een van/);
  assert.throws(() => h.rapport({ soort: 'dossier', positie: 'holding', jaar: 2025, lening: 'X;Y' }), /lening/);
  assert.throws(() => h.rapport({ soort: 'dossier', positie: 'holding', jaar: 2025, lening: 'bestaat-niet' }), /niet in het register/);
  const r = h.rapport({ soort: 'overzicht', positie: 'holding' });
  assert.match(r.titel, /2025$/);
  assert.strictEqual(h.rapportInvoer({ soort: 'aangifte' }).positie, 'prive');
  assert.strictEqual(h.rapportInvoer({ soort: 'aansluiting', positie: 'holding' }).fin, 'HOLD');
  assert.strictEqual(h.rapportInvoer({ soort: 'aansluiting', positie: 'prive' }).fin, null);
  assert.ok(h.app({ pad: '/app/holdinglener', methode: 'GET' }).body.rapporten.length === 7, 'het scherm weet welke rapporten er zijn');
  fs.rmSync(map, { recursive: true, force: true });
});

test('leningenoverzicht 2025: zelfde standen als het scherm, bewegingen, niet verklaard, totalen', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'overzicht', positie: 'holding', jaar: 2025 });
  const md = r.md;
  // annuïtair: stand 31-12-2025 = schema (zelfde functie als het scherm), afgelost = aflossingsdeel 2025
  const a = rij(md, 'Annuïtaire proef');
  const sch = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 1000000, rente: '6', termijnen: 24, eerste: '2024-02-01', vanaf: '2024-01-01' });
  const s24 = HL.schemaSaldo(sch, '2024-12-31'), s25 = HL.schemaSaldo(sch, '2025-12-31');
  const afl25 = sch.regels.filter((x) => x.op.startsWith('2025')).reduce((t, x) => t + x.aflossing, 0), rente25 = sch.regels.filter((x) => x.op.startsWith('2025')).reduce((t, x) => t + x.rente, 0);
  const e = (c) => `€\u00a0${(c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  assert.strictEqual(a[3], e(s24)); assert.strictEqual(a[8], e(s25)); assert.strictEqual(a[5], e(afl25));
  assert.strictEqual(a[9], '', 'schema sluit: niets onverklaard');
  assert.ok(rij(md, 'Annuïtaire proef').length && md.includes(e(rente25)), 'rente 2025 volgens schema');
  // afgelost in 2025: stand 1-1 uit het verloop (50.000 − 0), 20.000 + restant 30.000 afgelost, stand 31-12 = 0
  const o = rij(md, 'Oude lening beheer');
  assert.deepStrictEqual([o[3], o[5], o[8], o[9]], ['€\u00a050.000,00', '€\u00a050.000,00', '€\u00a00,00', '']);
  // lineair met slotaflossing 1-7: termijnen jan–jun (6 × 1.000) + slot 6.000, geen termijn op 1-7
  const l = rij(md, 'Lineaire proef');
  assert.deepStrictEqual([l[3], l[5], l[8], l[9]], ['€\u00a012.000,00', '€\u00a012.000,00', '€\u00a00,00', '']);
  // rc: 10.000 → 12.000 zonder bekende beweging = 2.000 niet verklaard (eerlijk, niet weggepoetst)
  const rc = rij(md, 'Rekening-courant proef');
  assert.deepStrictEqual([rc[3], rc[8], rc[9]], ['€\u00a010.000,00', '€\u00a012.000,00', '€\u00a02.000,00']);
  assert.ok(r.samenvatting.niet_verklaard.some((x) => x.lening === 'rc' && x.verschil_c === 200000));
  // kortlopend in de rc staat erbij maar telt niet mee
  assert.match(rij(md, 'Kortlopend in de rc')[2], /zit in de rc/);
  const totaal = s25 + 1200000 + 2913145;   // annu + rc + woning (schema)
  const w = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 3000000, rente: '4', termijnen: 360, eerste: '2023-02-01', vanaf: '2023-01-01' });
  assert.strictEqual(r.samenvatting.te_vorderen.eind_c, s25 + 1200000 + HL.schemaSaldo(w, '2025-12-31'), 'totaal zonder de kortlopende in de rc');
  assert.ok(totaal > 0);
  // Excel-getallen: negatief met gewoon minteken, nooit het wiskundige min
  assert.ok(!/−\s?€|€\s?−/.test(md), 'geen wiskundig min bij een bedrag');
  assert.ok(/€\u00a0-\d/.test(h.rapport({ soort: 'aansluiting', positie: 'holding', jaar: 2025, jr: JR }).md), 'negatief: € -1.234,56 (Excel leest het als getal)');
  fs.rmSync(map, { recursive: true, force: true });
});

test('leningenoverzicht privé: onbekende stand genoemd, niet opgeteld; tabelteken uit een naam lekt niet', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'overzicht', positie: 'prive', jaar: 2025 });
  const v = rij(r.md, 'Lening vriend');
  assert.strictEqual(v[1], 'Jan Voorbeeld / Zoon', 'een | in een naam breekt de tabel niet');
  assert.strictEqual(v[8], '?');
  assert.ok(r.samenvatting.onbekend.some((x) => /Lening vriend/.test(x)));
  assert.match(r.md, /Niet in de totalen, want onbekend: [^\n]*Lening vriend/);
  fs.rmSync(map, { recursive: true, force: true });
});

test('rekening-courantstaat: hoogste stand, gemiddelde en rente per dag, toets op de grens alleen met privé', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'rc', positie: 'holding', jaar: 2025 });
  const x = r.samenvatting.rc.find((y) => y.lening === 'rc');
  assert.deepStrictEqual(x.hoogste, { op: '2025-07-01', bedrag_c: 2000000 });
  // 10.000 van 1-1 t/m 30-6 (181 dagen), 20.000 van 1-7 t/m 30-12 (183), 12.000 op 31-12 (1)
  assert.strictEqual(x.gemiddeld_c, Math.round((1000000 * 181 + 2000000 * 183 + 1200000 * 1) / 365));
  assert.strictEqual(x.rente_c, Math.round((1000000 * 181 + 2000000 * 183 + 1200000) * 0.04 / 365));
  assert.strictEqual(x.boven, true);
  assert.match(r.md, /boven de grens: dit jaar rentedragend/);
  fs.rmSync(map, { recursive: true, force: true });
});

test('aansluiting: koppeling op naam, soort en bedrag; andere bv telt niet; groep naar één rentepost; verschillen; zonder jaarrekening eerlijk', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'aansluiting', positie: 'holding', jaar: 2025, jr: JR });
  const md = r.md;
  const rc = rij(md, 'Rekening-courant proef');
  assert.match(rc[5], /^Rekening-courant directeur/, 'de toelichting wint van de balanspost met hetzelfde bedrag');
  assert.strictEqual(rc[7], '€\u00a00,00');
  const woning = rij(md, 'Woninglening proef');
  assert.match(woning[5], /^Hypothecaire lening/);
  // de post "Lening u/g Proef Praktijk B.V." noemt een ander bedrijf: nooit gekoppeld aan een lening aan Beheer
  assert.ok(!/Proef Praktijk/.test(rij(md, 'Annuïtaire proef')[5]));
  assert.ok(r.samenvatting.los.some((p) => /Proef Praktijk/.test(p.post)), 'blijft over als post zonder lening');
  assert.ok(!r.samenvatting.los.some((p) => /aangegaan/.test(p.post)), 'geen tekstregels als post');
  assert.ok(!r.samenvatting.los.some((p) => /Vorderingen op participanten/.test(p.post)), 'balanspost met hetzelfde bedrag is geen losse post');
  // twee leningen aan Beheer met rente in 2025 → samen naast één rentepost
  assert.match(md, /Annuïtaire proef, Oude lening beheer \(samen\) \|[^\n]*Ontvangen rente Proef Beheer B\.V\./);
  // de rc-rente naast de rentepost van de directeur, niet die van de praktijk
  const rcRente = md.split('\n').filter((x) => x.startsWith('| Rekening-courant proef |'))[1];
  assert.match(rcRente, /Ontvangen rente rekening-courant directeur/, 'niet de rentepost die de praktijk noemt');
  assert.ok(r.samenvatting.verschillen.length > 0 && r.samenvatting.jaarrekening === true);
  const z = h.rapport({ soort: 'aansluiting', positie: 'holding', jaar: 2025, jr_fout: 'de financiële databank antwoordt nu niet' });
  assert.match(z.md, /nu niet te lezen[^\n]*antwoordt nu niet/);
  assert.match(z.md, /Niet vast te stellen zonder de jaarrekening/);
  const p = h.rapport({ soort: 'aansluiting', positie: 'prive', jaar: 2025 });
  assert.match(p.md, /de aansluiting kan alleen voor een bv/);
  fs.rmSync(map, { recursive: true, force: true });
});

test('aangifte: eigenwoningschuld (middeldeel teruggerekend), box 3 per 1-1, excessief lenen', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'aangifte', jaar: 2025 });
  // hypotheek: stand 100.000 op 15-10-2026, termijnen 1-1 t/m 1-10-2026 (10) zaten er nog in: 31-12-2025 = 103.000
  assert.strictEqual(rij(r.md, 'Hypotheek proef')[3], '€\u00a0103.000,00');
  // rente 2025: 12 termijnen over het saldo vóór de termijn (106.600 … 103.300) × 1,2% / 12
  let rente = 0; for (let k = 0; k < 12; k++) rente += Math.round((10660000 - k * 30000) * 0.012 / 12);
  assert.strictEqual(rij(r.md, 'Hypotheek proef')[4], `€\u00a0${(rente / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`);
  assert.match(r.md, /teruggerekend|Eigenwoningschuld/);
  // box 3 per 1-1-2025: rc 10.000 schuld; vriend onbekend → genoemd
  assert.strictEqual(r.samenvatting.box3.schulden_c, 1000000);
  assert.match(r.md, /stand per 1-1-2025 is onbekend: Lening vriend/);
  // excessief: rc 12.000 zonder eigenwoningschuld; grens uit de norm (2026) = niet zeker voor 2025
  assert.strictEqual(r.samenvatting.excessief.zonder_ew_c, 1200000);
  assert.match(r.md, /voor 2025 niet zeker/);
  assert.match(r.md, /## Niet zeker/);
  fs.rmSync(map, { recursive: true, force: true });
});

test('saldobevestiging: alleen tussen eigen partijen met een saldo; dossier met schema en achterstand', () => {
  const { h, map } = maak();
  const r = h.rapport({ soort: 'saldo', positie: 'holding', jaar: 2025 });
  assert.strictEqual(r.samenvatting.bevestigingen, 3, 'annu, rc, woning (niet: afgelost, in de rc, aan een bedrijf)');
  assert.match(r.md, /\| gever: Proef Holding B\.V\. \|/);
  assert.ok(!/Oude lening beheer \(/.test(r.md) && !/## Saldobevestiging Kortlopend/.test(r.md));
  const d = h.rapport({ soort: 'dossier', positie: 'holding', jaar: 2025, lening: 'annu' });
  assert.strictEqual(d.titel, 'Dossier Annuïtaire proef 2025');
  assert.strictEqual((d.md.match(/^\| 1-\d+-2025 \| termijn \|/gm) || []).length, 12);
  assert.match(d.md, /geen bankgegevens/);
  assert.match(d.naam, /^HoldingLener - Dossier Annuïtaire proef 2025$/);
  fs.rmSync(map, { recursive: true, force: true });
});

test('Excel: elk bedrag uit een rapport is voor de Excel-schrijver een getal in euro', () => {
  const R = require(path.join(path.dirname(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js')), 'holdinglener-rapport.js'));
  const X = require(path.join(__dirname, '..', 'xlsx-schrijver.js'));
  for (const c of [0, 1, 99, 123456, -123456, -5, 100000000]) assert.deepStrictEqual(X.alsGetal(R.eur(c)), { getal: c / 100, euro: true }, R.eur(c));
});

// review Codex (NO-GO, 4 MOET): rente per dag volgt een nieuwe rente; geen norm = geen crash; een dubbele post van een ander bedrijf blijft
// zichtbaar; een afwijkend bedrag is geen betaalde rente
test('review: een nieuwe rente halverwege het jaar telt vanaf haar ingang (rc 10.000: 4% tot 1-7, daarna 6%)', () => {
  const st = start();
  st.leningen = st.leningen.filter((l) => l.id !== 'kort');
  const rc = st.leningen.find((l) => l.id === 'rc');
  rc.standen = [{ op: '2024-12-31', bedrag: '10000', soort: 'boekhouding', bron: 'proef' }];
  rc.voorwaarden.push({ vanaf: '2025-07-01', vorm: 'rekening-courant', rente: '6', grens: '17500' });
  const { h, map } = maak(st);
  const x = h.rapport({ soort: 'rc', positie: 'holding', jaar: 2025 }).samenvatting.rc.find((y) => y.lening === 'rc');
  assert.strictEqual(x.rente_c, Math.round(1000000 * 0.04 * 181 / 365 + 1000000 * 0.06 * 184 / 365));
  fs.rmSync(map, { recursive: true, force: true });
});
const R6 = () => require(path.join(path.dirname(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js')), 'holdinglener-rapport.js'));
function wereldMet(leningen, partijen) {   // een kleine wereld in de vorm van laadIn (centen), voor de module zelf
  return { partijen: new Map(partijen.map((p) => [p.id, p])), leningen: new Map(leningen.map((L) => [L.id, Object.assign({ valuta: 'EUR', volgorde: 1, saldo_uit: 'schema', standen: [], verloop: [], onzeker: [], stukken: [], vervaldata: [], teken: 'getekend' }, L)])), gebeurtenissen: [] };
}
const H6 = (extra) => Object.assign({ leningSaldo: HL.leningSaldo, schemaSamen: HL.schemaSamen, delenVan: HL.delenVan, hoogsteStand: HL.hoogsteStand, kantVan: HL.kantVan, LOPEND: HL.LOPEND, POSITIES: HL.POSITIES, normOp: HL.normOp || (() => null) }, extra || {});
const P6 = [{ id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding' }, { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' }];
const L6 = { id: 'an', naam: 'Annuïteit', gever: 'hold', nemer: 'ik', soort: 'lening', status: 'lopend', voorwaarden: [{ deel: '', vanaf: '2025-01-01', vorm: 'annuitair', hoofdsom_c: 1200000, rente: '6', termijnen: 12, eerste: '2025-02-01' }] };
test('review: zonder norm voor excessief lenen geen crash maar "niet vast te stellen"', () => {
  const W = wereldMet([L6], P6);
  const r = R6().maak({ soort: 'aangifte', positie: 'prive', jaar: 2025, dag: '2026-11-30', W0: W, Wb: null, bankOp: null, kop: null, N: null, jr: null, H: H6({ normOp: () => null }) });
  assert.match(r.md, /niet vast te stellen \(geen grens\)/);
});
test('review: een termijn met een afwijkend bedrag telt niet als betaalde rente (onbekend)', () => {
  const W = wereldMet([L6], P6);
  const sch = HL.schemaSamen(W.leningen.get('an'), '2025-12-31');
  const post = (op, status) => ({ soort: 'termijn', op, c: sch.find((r) => r.op === op).termijn, stip: status === 'gezien' ? 'groen' : 'oranje', kanten: [{ rol: 'gever', status }] });
  const kop = (st) => ({ per: new Map([['an', { posten: [post('2025-02-01', 'gezien'), post('2025-03-01', st)], rc: null }]]) });
  const maak6 = (st) => R6().maak({ soort: 'overzicht', positie: 'holding', jaar: 2025, dag: '2026-11-30', W0: W, Wb: null, bankOp: null, kop: kop(st), N: null, jr: null, H: H6() });
  const rij6 = (md) => md.split('\n').filter((x) => x.startsWith('| Annuïteit |'))[1].split('|').map((x) => x.trim());
  const r1 = sch.find((r) => r.op === '2025-02-01').rente, r2 = sch.find((r) => r.op === '2025-03-01').rente;
  assert.strictEqual(rij6(maak6('gezien').md)[6], R6().eur(r1 + r2), 'twee termijnen gezien: hun rente');
  assert.strictEqual(rij6(maak6('afwijkend').md)[6], '? (afwijkend bedrag)', 'een afwijkend bedrag: niet toe te rekenen');
});
test('review: een post met hetzelfde bedrag die een ander bedrijf noemt, blijft zichtbaar als losse post', () => {
  const { h, map } = maak();
  const jr = [
    { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'balans_activa', pagina: 5, post: 'Rekening-courant directeur', bedrag: 12000 },
    { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 9, post: 'Lening u/g Proef Praktijk B.V.', bedrag: 12000 },
    { entiteit: 'HOLD', boekjaar: 2025, jaar: 2025, sectie: 'toel_balans', pagina: 9, post: 'Hypothecaire lening directeur (oud)', bedrag: 12000 },
  ];
  const r = h.rapport({ soort: 'aansluiting', positie: 'holding', jaar: 2025, jr });
  assert.match(rij(r.md, 'Rekening-courant proef')[5], /^Rekening-courant directeur/);
  assert.ok(r.samenvatting.los.some((p) => /Proef Praktijk/.test(p.post)), JSON.stringify(r.samenvatting.los));
  assert.ok(r.samenvatting.los.some((p) => /Hypothecaire lening directeur \(oud\)/.test(p.post)) || /Hypothecaire lening directeur \(oud\)/.test(rij(r.md, 'Woninglening proef')[5]), 'een andere soort post met hetzelfde bedrag blijft zichtbaar (ronde 2)');
  fs.rmSync(map, { recursive: true, force: true });
});

// wv4449 (zakelijk overzicht, David 30-11-2026 15:57): kale kolommen per regel, één peildatum, Leningenstand als tabel ("Naar Excel")
test('wv4449: regel heeft hoofdsom, ingang, einde en termijn; peildatum vandaag = de totalen van het scherm', () => {
  const { h, map } = maak();
  const o = h.overzicht();
  const hold = o.posities.find((p) => p.positie === 'holding');
  const annu = hold.vorderingen.find((r) => r.id === 'annu');
  assert.strictEqual(annu.hoofdsom_c, 1000000); assert.strictEqual(annu.ingang, '2024-01-01'); assert.strictEqual(annu.einde, '2026-01-01');
  assert.strictEqual(annu.termijn_c, null, 'schema af: geen termijn meer');
  const won = hold.vorderingen.find((r) => r.id === 'woning');
  assert.ok(won.termijn_c > 14000 && won.termijn_c < 14400, 'annuïteit woninglening ' + won.termijn_c); assert.strictEqual(won.periode_mnd, 1);
  assert.strictEqual(won.termijn_op, won.volgende.op);
  const p = h.peil({});
  assert.strictEqual(p.op, '2026-11-30');
  for (const P of o.posities) {
    const q = p.posities.find((x) => x.positie === P.positie);
    assert.deepStrictEqual([q.te_vorderen_c, q.schuldig_c, q.netto_c, q.onbekend], [P.te_vorderen_c, P.schuldig_c, P.netto_c, P.onbekend], 'totalen ' + P.positie);
    for (const r of P.vorderingen.concat(P.schulden)) assert.strictEqual(q.rijen[r.id].bedrag_c, r.saldo.bedrag_c, 'saldo ' + r.id);
  }
  assert.strictEqual(p.posities.find((x) => x.positie === 'holding').rijen.oud.mee, false, 'afgelost = niet mee vandaag');
  fs.rmSync(map, { recursive: true, force: true });
});
test('wv4449: peildatum in het verleden = de standen van het jaaroverzicht; validatie', () => {
  const { h, map } = maak();
  const p = h.peil({ op: '2025-12-31' }), hold = p.posities.find((x) => x.positie === 'holding');
  const md = h.rapport({ soort: 'overzicht', positie: 'holding', jaar: 2025 }).md;
  for (const [id, naam] of [['annu', 'Annuïtaire proef'], ['rc', 'Rekening-courant proef'], ['woning', 'Woninglening proef']]) {
    const s1 = rij(md, naam)[8];
    assert.strictEqual(s1, require('../holdinglener-rapport.js').eur(hold.rijen[id].bedrag_c), 'stand 31-12 ' + id);
  }
  const half = h.peil({ op: '2025-06-30' }).posities.find((x) => x.positie === 'holding');
  assert.strictEqual(half.rijen.oud.mee, true, 'liep halverwege 2025 nog'); assert.strictEqual(half.rijen.oud.bedrag_c, 3000000);
  assert.strictEqual(hold.rijen.oud.mee, false);
  assert.strictEqual(h.peil({ op: '2023-06-30' }).posities.find((x) => x.positie === 'holding').rijen.lin.mee, false, 'nog niet begonnen');
  // een afgeloste lineaire lening op een peildatum waarop hij nog liep: termijn van toen (review Codex MOET 3)
  const lin = h.peil({ op: '2025-03-15' }).posities.find((x) => x.positie === 'holding').rijen.lin;
  assert.strictEqual(lin.mee, true); assert.strictEqual(lin.termijn_op, '2025-04-01'); assert.ok(lin.termijn_c > 100000 && lin.termijn_c < 103000, String(lin.termijn_c));
  assert.throws(() => h.peil({ op: '30-11-2026' }), /peildatum/); assert.throws(() => h.peil({ op: '2014-12-31' }), /peildatum/);
  assert.strictEqual(h.app({ pad: '/app/holdinglener/peil', methode: 'POST', body: { op: '2025-12-31' } }).status, 200);
  assert.strictEqual(h.app({ pad: '/app/holdinglener/peil', methode: 'POST', body: { op: 'x' } }).status, 400);
  fs.rmSync(map, { recursive: true, force: true });
});
test('wv4449: Leningenstand (Naar Excel) = de tabel van het scherm met totalen', () => {
  const { h, map } = maak();
  const o = h.overzicht(), hold = o.posities.find((p) => p.positie === 'holding');
  const r = h.rapport({ soort: 'stand', positie: 'holding' });
  assert.match(r.titel, /Leningenstand Holding per 30-11-2026/);
  const E = require('../holdinglener-rapport.js').eur;
  const totalen = r.md.split('\n').filter((x) => x.startsWith('|  | Totaal |')).map((x) => x.split('|').slice(1, -1).map((y) => y.trim())[9]);
  assert.deepStrictEqual(totalen, [E(hold.te_vorderen_c), E(hold.schuldig_c)].filter((x, i) => (i ? hold.schulden : hold.vorderingen).length));
  const w = r.md.replace(/\u00a0/g, ' ').split('\n').find((x) => x.includes('| Woninglening proef |')).split('|').slice(1, -1).map((x) => x.trim());
  const won = hold.vorderingen.find((x) => x.id === 'woning');
  assert.deepStrictEqual(w.slice(1, 9), ['Woninglening proef', 'Ik en partner', 'woninglening', '€ 30.000,00', '4%', '1-1-2023', '1-1-2053', E(won.termijn_c).replace(/\u00a0/g, ' ')], 'kolommen woninglening');
  assert.strictEqual(w[9], E(won.saldo.bedrag_c).replace(/\u00a0/g, ' '));
  assert.strictEqual(w[10], `${Number(won.volgende.op.slice(8, 10))}-${Number(won.volgende.op.slice(5, 7))}-${won.volgende.op.slice(0, 4)}`);
  assert.ok(!/\| Oude lening beheer \|/.test(r.md), 'afgelost niet in de stand van vandaag');
  const oud = h.rapport({ soort: 'stand', positie: 'holding', jaar: 2025, op: '2025-06-30' });
  assert.match(oud.md, /\| Oude lening beheer \|/);
  // een lening in een andere munt: elke geldkolom in die munt (review Codex MOET 1)
  const st2 = start(); st2.leningen.push({ id: 'gmd', naam: 'Dalasi proef', gever: 'hold', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'getekend', valuta: 'GMD', saldo_uit: 'schema',
    voorwaarden: [{ vanaf: '2026-01-01', vorm: 'annuitair', hoofdsom: '100000', rente: '0', termijnen: 24, eerste: '2026-02-01' }] });
  const m2 = maak(st2), g = m2.h.rapport({ soort: 'stand', positie: 'holding' }).md.replace(/\u00a0/g, ' ').split('\n').find((x) => x.includes('| Dalasi proef |'));
  assert.ok(/GMD 100\.000,00/.test(g) && /GMD 4\.166,67/.test(g) && !/€/.test(g), g);
  fs.rmSync(m2.map, { recursive: true, force: true });
  assert.strictEqual(h.rapportInvoer({ soort: 'stand', positie: 'holding', jaar: 2024 }).op, '2024-12-31');
  // onbekend saldo: niet in het totaal, wel genoemd (zoals het scherm); totalen = peil
  const pr = h.rapport({ soort: 'stand', positie: 'prive', op: '2025-12-31' }), pp = h.peil({ op: '2025-12-31' }).posities.find((x) => x.positie === 'prive');
  assert.strictEqual(pr.samenvatting.te_vorderen_c, pp.te_vorderen_c); assert.strictEqual(pr.samenvatting.onbekend, pp.onbekend);
  assert.ok(pp.onbekend >= 1 && /Niet in de totalen, want het saldo op 31-12-2025 is onbekend: Lening vriend/.test(pr.md), pr.md);
  assert.ok(/^\| --- /m.test(r.md), 'tabel → Excel');
  fs.rmSync(map, { recursive: true, force: true });
});
