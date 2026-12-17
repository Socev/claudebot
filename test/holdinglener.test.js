'use strict';
// wv4440: OVIS HoldingLener fase 1 — rekenkern, opslag, posities en de server-koppeling. Alleen VERZONNEN gegevens (namen, bedragen);
// Davids echte schema's worden getoetst met /opt/data/mk-scripts/wv4440/echt-toets.js (buiten de repo).
// Draaien: node --test test/holdinglener.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));

const NU = () => new Date('2026-06-15T10:00:00Z');
function tmpMap() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hl-toets-')); }
// Een verzonnen register: privé, holding, een bv, een vriend, een bank.
function start(extra) {
  return Object.assign({ versie: 't1', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding' },
    { id: 'bv', naam: 'Proef Praktijk B.V.', soort: 'eigen', positie: 'tolgaarde' },
    { id: 'maat', naam: 'Proef Maatschap', soort: 'eigen', positie: 'groenhouten' },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon', groep: 'vrienden' },
    { id: 'bank', naam: 'Proefbank N.V.', soort: 'bank' },
  ], leningen: [
    { id: 'huis', naam: 'Woninglening proef', gever: 'hold', nemer: 'ik', soort: 'woninglening', status: 'lopend', teken: 'niet_getekend',
      voorwaarden: [{ vanaf: '2024-01-01', vorm: 'annuitair', hoofdsom: '12000', rente: '6', termijnen: 24, eerste: '2024-04-01', aflossingsvrij_mnd: 3 }] },
    { id: 'rc', naam: 'Rekening-courant proef', gever: 'hold', nemer: 'samen', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2023-01-01', vorm: 'rekening-courant', rente: '4', grens: '10000' }],
      standen: [{ op: '2025-12-31', bedrag: '15000', bron: 'proef' }, { op: '2026-03-01', bedrag: '9000', bron: 'proef' }] },
    { id: 'kort', naam: 'Kort proef', gever: 'hold', nemer: 'ik', soort: 'kortlopend', status: 'lopend', teken: 'geen_contract', in_lening: 'rc', saldo_uit: 'stand',
      standen: [{ op: '2026-01-10', bedrag: '500', bron: 'proef' }] },
    { id: 'vriend-lening', naam: 'Lening vriend', gever: 'hold', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'contract_volgt', saldo_uit: 'stand',
      standen: [{ op: '2026-02-01', bedrag: '2500', bron: 'proef' }] },
    { id: 'auto', naam: 'Lease proef', gever: 'bank', nemer: 'bv', soort: 'lease', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2026-01-10', vorm: 'annuitair', hoofdsom: '30000', rente: '5', termijnen: 36, eerste: '2026-01-10', vooruit: true }] },
    { id: 'hypo', naam: 'Hypotheek proef', gever: 'bank', nemer: 'samen', soort: 'hypotheek', status: 'lopend', teken: 'getekend',
      voorwaarden: [
        { deel: 'A', bankdeel: 'HypoA', vanaf: '2010-01-01', vorm: 'lineair', hoofdsom: '100000', rente: '2', aflossing: '250', start: '40000', start_op: '2026-05-20', eerste: '2026-06-01', einde: '2039-06-01' },
        { deel: 'B', vanaf: '2020-01-01', vorm: 'lineair', hoofdsom: '20000', rente: '3', aflossing: '100', start: '10000', start_op: '2026-05-20', eerste: '2026-06-01' }] },
    { id: 'oud', naam: 'Oude lening', gever: 'hold', nemer: 'bv', soort: 'lening', status: 'afgelost', teken: 'getekend', saldo_uit: 'stand',
      verloop: [{ op: '2025-01-01', soort: 'aflossing', bedrag: '1000', tekst: 'afgelost' }] },
  ] }, extra || {});
}
function metStart(s, o) {
  const map = tmpMap();
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(s));
  return { map, app: HL.maak(Object.assign({ map, nu: NU }, o || {})) };
}

test('rekenkern: annuïteit zonder tussentijds afronden = gesloten formule', () => {
  const sch = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 1000000, rente: '6', termijnen: 12, eerste: '2025-01-01', vanaf: '2024-12-01' });
  const r = 0.005, t = 1000000 * r / (1 - Math.pow(1 + r, -12));
  assert.strictEqual(sch.regels.length, 12);
  for (let k = 1; k < 12; k++) {
    const saldo = 1000000 * Math.pow(1 + r, k) - t * (Math.pow(1 + r, k) - 1) / r;
    assert.strictEqual(sch.regels[k - 1].saldo, Math.round(saldo), 'saldo na termijn ' + k);
  }
  assert.strictEqual(sch.regels[11].saldo, 0);
  assert.strictEqual(sch.termijn_berekend, Math.round(t));
});
test('rekenkern: aflossingsvrije maanden enkelvoudig bijgeteld', () => {
  const sch = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 1200000, rente: '6', termijnen: 24, eerste: '2024-04-01', vanaf: '2024-01-01', aflossingsvrij_mnd: 3 });
  assert.strictEqual(sch.regels[0].soort, 'bijgeschreven');
  assert.strictEqual(sch.regels[0].rente, 18000);   // 12.000 × 6% × 3/12
  assert.strictEqual(sch.regels[0].saldo, 1218000);
  assert.strictEqual(sch.regels.filter((x) => x.nr > 0).length, 24);
});
test('rekenkern: vooruit betalen (lease) = eerste termijn zonder rente', () => {
  const sch = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 3000000, rente: '5', termijnen: 36, eerste: '2026-01-10', vanaf: '2026-01-10', vooruit: 1 });
  assert.strictEqual(sch.regels[0].rente, 0);
  const r = 0.05 / 12, t = 3000000 * r / (1 - Math.pow(1 + r, -36)) / (1 + r);
  assert.strictEqual(sch.regels[1].rente, Math.round((3000000 - t) * r));
  assert.strictEqual(sch.regels[35].saldo, 0);
});
test('rekenkern: contracttermijn die meer dan een cent afwijkt wint en krijgt een merkje', () => {
  const sch = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 1000000, rente: '6', termijnen: 12, termijn_c: 90000, eerste: '2025-01-01', vanaf: '2024-12-01' });
  assert.strictEqual(sch.afwijking, true);
  assert.strictEqual(sch.regels[0].termijn, 90000);
  const gelijk = HL.schemaDeel({ vorm: 'annuitair', hoofdsom_c: 1000000, rente: '6', termijnen: 12, termijn_c: 86066, eerste: '2025-01-01', vanaf: '2024-12-01' });
  assert.strictEqual(gelijk.afwijking, false);
});
test('rekenkern: lineair vanaf een bankstand, restant op de einddatum', () => {
  const sch = HL.schemaDeel({ vorm: 'lineair', hoofdsom_c: 10000000, rente: '2', aflossing_c: 25000, start_c: 4000010, start_op: '2026-05-20', eerste: '2026-06-01', einde: '2039-06-01' });
  assert.strictEqual(sch.regels[0].rente, Math.round(4000010 * 0.02 / 12));
  assert.strictEqual(sch.regels[0].aflossing, 25000);
  const l = sch.regels[sch.regels.length - 1];
  assert.strictEqual(l.saldo, 0);
  assert.ok(l.op <= '2039-06-01', l.op);
  assert.strictEqual(HL.schemaSaldo(sch, '2026-05-25'), 4000010);
  assert.strictEqual(HL.schemaSaldo(sch, '2026-05-01'), 0);   // vóór het begin
});
test('maandPlus: einde van de maand', () => {
  assert.strictEqual(HL.maandPlus('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(HL.maandPlus('2026-11-01', 2), '2027-01-01');
  assert.strictEqual(HL.maandPlus('2026-03-01', -3), '2025-12-01');
});
test('centen: exact, leeg is geen nul', () => {
  assert.strictEqual(HL.centen('12345.67'), 1234567);
  assert.strictEqual(HL.centen('0.1'), 10);
  assert.strictEqual(HL.centen(''), null);
  assert.strictEqual(HL.centen('1.234,56'), null);
});

test('opslag: map 700, databank 600, startvulling één keer ingelezen, logboek alleen aanvullen', () => {
  const { map, app } = metStart(start());
  const o = app.overzicht();
  assert.strictEqual(o.aantal, 7);
  assert.strictEqual(fs.statSync(map).mode & 0o777, 0o700);
  assert.strictEqual(fs.statSync(path.join(map, 'holdinglener.sqlite')).mode & 0o777, 0o600);
  assert.strictEqual(app.bijwerken().gelezen, false);   // ongewijzigd
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM logboek').get().n, 1);
  assert.throws(() => db.prepare("UPDATE logboek SET tekst = 'x'").run(), /alleen aanvullen/);
  assert.throws(() => db.prepare('DELETE FROM logboek').run(), /alleen aanvullen/);
  db.close();
  // gewijzigde startvulling: opnieuw ingelezen, geen dubbele regels, logboek groeit met één
  const s2 = start(); s2.leningen = s2.leningen.filter((l) => l.id !== 'oud'); s2.versie = 't2';
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(s2));
  assert.strictEqual(app.overzicht().aantal, 6);
  const db2 = new DatabaseSync(path.join(map, 'holdinglener.sqlite'), { readOnly: true });
  assert.strictEqual(db2.prepare('SELECT COUNT(*) AS n FROM logboek').get().n, 2);
  assert.strictEqual(db2.prepare("SELECT COUNT(*) AS n FROM stand WHERE lening = 'rc'").get().n, 2);
  db2.close();
  fs.rmSync(map, { recursive: true, force: true });
});
test('startvulling: een fout noemt geen naam of bedrag', () => {
  const s = start(); s.leningen[0].gever = 'onbekend';
  assert.throws(() => HL.controleer(s), (e) => e instanceof HL.Fout && !/Woninglening|12000|hold/.test(e.message));
  const s2 = start(); s2.leningen[1].standen[0].bedrag = '15.000,00';
  assert.throws(() => HL.controleer(s2), /stand/);
  const s3 = start(); s3.partijen[0].positie = 'groep';
  assert.throws(() => HL.controleer(s3), /positie/);
});

test('posities: één lening, twee kanten, overal hetzelfde saldo', () => {
  const { map, app } = metStart(start());
  const o = app.overzicht();
  const per = new Map();
  for (const p of o.posities) for (const r of p.vorderingen.concat(p.schulden, p.binnen)) {
    if (per.has(r.id)) assert.strictEqual(per.get(r.id), r.saldo.bedrag_c, 'saldo ' + r.id + ' in ' + p.positie);
    per.set(r.id, r.saldo.bedrag_c);
    const d = app.leningDetail(r.id);
    assert.strictEqual(d.kanten[0].saldo.bedrag_c, d.kanten[1].saldo.bedrag_c);
    assert.strictEqual(d.kanten[0].heet, 'vordering'); assert.strictEqual(d.kanten[1].heet, 'schuld');
    assert.strictEqual(d.lening.saldo.bedrag_c, r.saldo.bedrag_c);
  }
  const hold = o.posities.find((p) => p.positie === 'holding'), ik = o.posities.find((p) => p.positie === 'prive');
  assert.ok(hold.vorderingen.some((r) => r.id === 'huis') && ik.schulden.some((r) => r.id === 'huis'));
  // netto = te vorderen − schuldig; de kortlopende in de rekening-courant telt niet dubbel
  assert.strictEqual(hold.netto_c, hold.te_vorderen_c - hold.schuldig_c);
  const kort = hold.vorderingen.find((r) => r.id === 'kort');
  assert.strictEqual(kort.telt, false);
  assert.strictEqual(hold.te_vorderen_c, hold.vorderingen.filter((r) => r.telt).reduce((a, r) => a + r.saldo.bedrag_c, 0));
  fs.rmSync(map, { recursive: true, force: true });
});
test('Groep: binnen de kring valt weg, buiten de kring telt; de maatschap is buiten de kring', () => {
  const { map, app } = metStart(start());
  const g = app.overzicht().posities.find((p) => p.positie === 'groep');
  assert.deepStrictEqual(g.binnen.map((r) => r.id).sort(), ['huis', 'kort', 'rc']);
  assert.deepStrictEqual(g.vorderingen.map((r) => r.id), ['vriend-lening']);
  assert.deepStrictEqual(g.schulden.map((r) => r.id).sort(), ['auto', 'hypo']);
  assert.strictEqual(g.te_vorderen_c, 250000);
  assert.strictEqual(g.waarvan_bank_c, g.schuldig_c);
  assert.ok(HL.KRING.has('praktijkhouders') && !HL.KRING.has('groenhouten'));
  fs.rmSync(map, { recursive: true, force: true });
});
test('Aandacht: de rentegrens geldt het hele jaar (hoogste stand tot vandaag), en leningen zonder contract', () => {
  // 1-1-2026 stond hij op 15.000 (boven 10.000), nu op 9.000: toch rentedragend (review Codex MOET 4)
  const { map, app } = metStart(start());
  const o = app.overzicht();
  const sam = o.posities.find((p) => p.positie === 'prive_cynthia');
  const a = sam.aandacht.find((x) => x.soort === 'grens');
  assert.ok(a && /kwam in 2026 boven de grens van € 10\.000/.test(a.tekst) && /hoogste stand € 15\.000 op 1-1-2026/.test(a.tekst) && /ook al staat hij nu lager/.test(a.tekst), a && a.tekst);
  const rc = app.leningDetail('rc');
  assert.deepStrictEqual(rc.lening.hoogste, { op: '2026-01-01', bedrag_c: 1500000 });
  const hold = o.posities.find((p) => p.positie === 'holding');
  const t = hold.aandacht.find((x) => x.soort === 'teken');
  assert.ok(t && /Woninglening proef \(niet getekend\)/.test(t.tekst) && /Lening vriend \(contract volgt\)/.test(t.tekst), t && t.tekst);
  // het hele jaar onder de grens: geen melding; een stand ná vandaag telt niet
  const s1 = start(); s1.leningen[1].standen = [{ op: '2025-12-31', bedrag: '8000', bron: 'proef' }, { op: '2026-03-01', bedrag: '9000', bron: 'proef' }, { op: '2026-09-01', bedrag: '20000', bron: 'proef' }];
  const m1 = metStart(s1);
  assert.ok(!m1.app.overzicht().posities.find((p) => p.positie === 'prive_cynthia').aandacht.some((x) => x.soort === 'grens'));
  // nu boven de grens
  const s2 = start(); s2.leningen[1].standen.push({ op: '2026-05-01', bedrag: '12000', bron: 'proef' });
  const m2 = metStart(s2);
  const a2 = m2.app.overzicht().posities.find((p) => p.positie === 'prive_cynthia').aandacht.find((x) => x.soort === 'grens');
  assert.ok(a2 && /staat op € 12\.000/.test(a2.tekst) && /Hoogste stand in 2026: € 15\.000 op 1-1-2026/.test(a2.tekst), a2 && a2.tekst);
  for (const m of [map, m1.map, m2.map]) fs.rmSync(m, { recursive: true, force: true });
});
test('valuta: dalasi wordt nooit bij euro opgeteld (eigen regel per valuta)', () => {
  const s = start(); s.partijen.push({ id: 'buur', naam: 'Buur Proef', soort: 'persoon' });
  s.leningen.push({ id: 'gmd', naam: 'Lening in dalasi', gever: 'hold', nemer: 'buur', soort: 'lening', status: 'lopend', teken: 'getekend', valuta: 'GMD', saldo_uit: 'stand',
    standen: [{ op: '2026-01-01', bedrag: '50000', bron: 'proef' }] });
  const { map, app } = metStart(s);
  const zonder = metStart(start());
  const h = app.overzicht().posities.find((p) => p.positie === 'holding'), h0 = zonder.app.overzicht().posities.find((p) => p.positie === 'holding');
  assert.strictEqual(h.te_vorderen_c, h0.te_vorderen_c);
  assert.deepStrictEqual(h.andere_valuta, [{ valuta: 'GMD', te_vorderen_c: 5000000, schuldig_c: 0 }]);
  assert.strictEqual(h.vorderingen.find((r) => r.id === 'gmd').valuta, 'GMD');
  fs.rmSync(map, { recursive: true, force: true }); fs.rmSync(zonder.map, { recursive: true, force: true });
});
test('deels onbekend: een deel zonder saldo maakt het totaal onbekend; het telt niet mee en wordt geteld als onbekend', () => {
  const s = start();
  s.leningen.find((l) => l.id === 'hypo').voorwaarden.push({ deel: 'C', vanaf: '2020-01-01', vorm: 'geen', bron: 'proef' });
  const { map, app } = metStart(s);
  const sam = app.overzicht().posities.find((p) => p.positie === 'prive_cynthia');
  const r = sam.schulden.find((x) => x.id === 'hypo');
  assert.strictEqual(r.saldo.bedrag_c, null);
  assert.strictEqual(r.saldo.soort, 'onvolledig');
  assert.ok(r.saldo.bekend_c > 0);
  assert.strictEqual(sam.onbekend, 1);
  assert.strictEqual(sam.schuldig_c, 900000, 'alleen de rekening-courant (9.000); de hypotheek telt niet mee');
  fs.rmSync(map, { recursive: true, force: true });
});
test('annuïtair vanaf een bankstand: restlooptijd uit de einddatum, niet uit het oorspronkelijke aantal', () => {
  const v = { vorm: 'annuitair', hoofdsom_c: 2000000, rente: '6', termijnen: 120, eerste: '2026-07-01', start_c: 1000000, start_op: '2026-06-15', einde: '2027-06-01' };
  const sch = HL.schemaDeel(v);
  assert.strictEqual(sch.regels.length, 12);
  assert.strictEqual(sch.regels[11].op, '2027-06-01');
  assert.strictEqual(sch.regels[11].saldo, 0);
  // in de app: een bankstand op een annuïtair deel zonder einddatum wordt niet overgenomen
  const s = start(); s.leningen.push({ id: 'ann', naam: 'Annuïtair bankdeel', gever: 'bank', nemer: 'samen', soort: 'hypotheek', status: 'lopend', teken: 'getekend',
    voorwaarden: [{ deel: 'X', bankdeel: 'HypoX', vanaf: '2020-01-01', vorm: 'annuitair', hoofdsom: '20000', rente: '6', termijnen: 60, eerste: '2020-02-01' }] });
  const { map, app } = metStart(s, { bankstand: () => ({ op: '2026-06-05', delen: [{ model: 'HypoX', restschuld: 5000 }] }) });
  assert.strictEqual(app.leningDetail('ann').delen[0].start_c, null);
  fs.rmSync(map, { recursive: true, force: true });
});
test('hypotheek: delen samen per maand; nieuwere bankstand uit de vault wint', () => {
  const { map, app } = metStart(start(), { bankstand: () => ({ op: '2026-06-05', delen: [{ model: 'HypoA', restschuld: 39500.5, rente_pct: 2.1 }] }) });
  const d = app.leningDetail('hypo');
  assert.strictEqual(d.delen.length, 2);
  const a = d.delen.find((x) => x.deel === 'A');
  assert.strictEqual(a.start_c, 3950050); assert.strictEqual(a.start_op, '2026-06-05'); assert.strictEqual(a.eerste, '2026-07-01');
  const juli = d.schema.regels.find((r) => r.op === '2026-07-01');
  assert.strictEqual(juli.aflossing, 25000 + 10000);
  assert.ok(d.standen.some((s) => s.soort === 'bank' && s.op === '2026-06-05'));
  // een oudere bankstand verandert niets
  const m2 = metStart(start(), { bankstand: () => ({ op: '2026-01-01', delen: [{ model: 'HypoA', restschuld: 1 }] }) });
  assert.strictEqual(m2.app.leningDetail('hypo').delen.find((x) => x.deel === 'A').start_c, 4000000);
  fs.rmSync(map, { recursive: true, force: true }); fs.rmSync(m2.map, { recursive: true, force: true });
});
test('app(): routes, 404 voor een onbekende lening, nooit de foutinhoud', () => {
  const { map, app } = metStart(start());
  assert.strictEqual(app.app({ pad: '/app/holdinglener', methode: 'GET' }).status, 200);
  assert.strictEqual(app.app({ pad: '/app/holdinglener/lening/huis', methode: 'GET' }).status, 200);
  const x = app.app({ pad: '/app/holdinglener/lening/bestaat-niet', methode: 'GET' });
  assert.strictEqual(x.status, 404);
  assert.strictEqual(app.app({ pad: '/app/holdinglener', methode: 'POST' }).status, 404);   // fase 1: niets schrijven
  fs.writeFileSync(path.join(map, 'startvulling.json'), '{kapot');
  const k = app.app({ pad: '/app/holdinglener', methode: 'GET' });
  assert.strictEqual(k.status, 500); assert.ok(!/kapot/.test(JSON.stringify(k.body)));
  fs.rmSync(map, { recursive: true, force: true });
});
test('info() en gesprek(): info zonder namen of bedragen; gesprek dezelfde cijfers als het scherm', () => {
  const { map, app } = metStart(start());
  const o = app.overzicht();
  const i = JSON.stringify(app.info());
  assert.ok(!/Voorbeeld|Proef|15000|1500000/.test(i), i);
  const k = app.gesprek({ opdracht: 'kern' });
  assert.strictEqual(k.status, 200);
  for (const p of o.posities) assert.strictEqual(k.body.posities.find((x) => x.positie === p.positie).netto_c, p.netto_c);
  const p = app.gesprek({ opdracht: 'positie', positie: 'holding' });
  assert.strictEqual(p.body.te_vorderen_c, o.posities.find((x) => x.positie === 'holding').te_vorderen_c);
  assert.strictEqual(app.gesprek({ opdracht: 'positie', positie: 'x' }).status, 400);
  const l = app.gesprek({ opdracht: 'lening', lening: 'hypo' });
  assert.strictEqual(l.status, 200); assert.ok(l.body.komend.length > 0 && l.body.komend.every((r) => r.op > '2026-06-15'));
  assert.ok(/\?app=holdinglener#l=hypo$/.test(l.body.link), l.body.link);
  fs.rmSync(map, { recursive: true, force: true });
});

// server.js: route achter de app-sessie, grens in SMAL_GRENS, smalActie, /health, alleen bekende velden door, module in de uitrol
test('server.js en uitrol: HoldingLener is gekoppeld', () => {
  const s = require('./server-bron.js').plat();   // wv4733: server.js + server-delen/
  assert.ok(s.includes("if (route === 'GET /app/holdinglener' || /^GET \\/app\\/holdinglener\\/lening\\/[a-z0-9-]{1,60}$/.test(route) || route === 'POST /app/holdinglener/gezien' || route === 'POST /app/holdinglener/gebeurtenis' || route === 'POST /app/holdinglener/notitie-pdf' || route === 'POST /app/holdinglener/nieuw' || route === 'POST /app/holdinglener/adresboek' || route === 'POST /app/holdinglener/contract' || route === 'POST /app/holdinglener/agenda' || route === 'POST /app/holdinglener/norm' || route === 'POST /app/holdinglener/rapport' || route === 'POST /app/holdinglener/wat-als' || route === 'POST /app/holdinglener/kwijting' || route === 'POST /app/holdinglener/peil') return typeof appHoldinglener === 'function'"));   // wv4448: + wat-als, kwijting   // wv4441: + gezien; wv4442: + gebeurtenis, notitie-pdf; wv4443: + nieuw, adresboek, contract, agenda; wv4445: + norm
  assert.ok(s.includes("get vault() { return VAULT; }"), 'wv4442: stuk = bestand in de vault');
  // wv4443: de notitie (pdf) en het contract (pdf + Word) gaan samen door holdinglenerBestanden (één appBewaar-plek)
  assert.ok(/async function holdinglenerNotitiePdf\(id\) \{[\s\S]{0,600}return holdinglenerBestanden\(n, \['pdf'\], 'notitie'\);/.test(s)
    && /async function holdinglenerBestanden\(n, formaten, soort\) \{[\s\S]{0,800}omzetter\.omzet\(\{ naam: n\.naam \+ '\.md', soort: 'md', tekst: n\.md, formaat: f \}\)[\s\S]{0,1200}appBewaar\(/.test(s), 'wv4442: notitie via de bestaande omzetter naar Bestanden');
  assert.ok(/const SMAL_GRENS = \{[^\n]*holdinglener: 60/.test(s));
  assert.ok(s.includes("if (actie === 'holdinglener') return holdinglenerSmal(d, wie);"))   // wv4445: wie (normvoorstel alleen machinekamer);
  assert.ok(s.includes("holdinglener: typeof holdinglenerApp !== 'undefined' && holdinglenerApp ? Object.assign(holdinglenerApp.info(), { tik:"));   // wv4441: + tik
  assert.ok(s.includes("['opdracht', 'positie', 'lening', 'soort', 'bedrag', 'op'].forEach"))   // wv4448: + wat-als (soort, bedrag, op);
  assert.ok(!/logError\('holdinglener', e\)/.test(s), 'geen foutinhoud in de log');
  const u = fs.readFileSync(path.join(__dirname, '..', 'uitrol.sh'), 'utf8');
  assert.ok(/\nRELEASE_OPTIONEEL="[^"]* holdinglener\.js[ "]/.test(u));
  const v = fs.readFileSync(path.join(__dirname, '..', 'app-vast.js'), 'utf8');
  assert.ok(/'holdinglener'[,\]]/.test(v));   // wv4886: niet meer per se de laatste App
  const m = fs.readFileSync(path.join(__dirname, '..', 'holdinglener.js'), 'utf8');
  const req = Array.from(m.matchAll(/require\('([^']+)'\)/g)).map((x) => x[1]).filter((x) => !x.startsWith('./')).sort();   // ./holdinglener.js staat alleen in het kopcommentaar
  assert.deepStrictEqual(Array.from(new Set(req)), ['fs', 'node:sqlite', 'path'], 'alleen fs, path, node:sqlite (geen netwerk)');
});
