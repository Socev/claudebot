'use strict';
// wv4442: OVIS HoldingLener fase 3 — levenscyclus (oninbaar, dubieus, kwijtschelding, oversluiten, addendum, rente herzien, aflossing, herstel).
// Alleen VERZONNEN gegevens. Toetst: het logboek en de gebeurtenissen zijn niet te overschrijven (de databank weigert), een proef telt nergens
// mee en is terug te draaien, het saldo volgt de gebeurtenissen met één rekenweg voor beide kanten, en een saldo verandert nooit stil.
// Draaien: node --test test/holdinglener-leven.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));
const { DatabaseSync } = require('node:sqlite');

const NU = () => new Date('2026-11-30T10:00:00Z');
function start() {
  return { versie: 'l1', partijen: [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding' },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon' },
    { id: 'duo', naam: 'Piet en Klaas', soort: 'groep' },
    { id: 'bank', naam: 'Proefbank N.V.', soort: 'bank' },
  ], leningen: [
    { id: 'huis', naam: 'Woninglening proef', gever: 'hold', nemer: 'ik', soort: 'woninglening', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2026-01-01', vorm: 'annuitair', hoofdsom: '12000', rente: '6', termijnen: 24, eerste: '2026-02-01' }] },
    { id: 'auto', naam: 'Autolening proef', gever: 'hold', nemer: 'ik', soort: 'lening', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2026-01-01', vorm: 'annuitair', hoofdsom: '6000', rente: '5', termijnen: 24, eerste: '2026-02-01' }] },
    { id: 'rc', naam: 'Rekening-courant proef', gever: 'hold', nemer: 'samen', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2023-01-01', vorm: 'rekening-courant', rente: '4', grens: '17500' }], bank: { mutaties: true },
      standen: [{ op: '2025-12-31', bedrag: '15000', bron: 'proef boekhouder' }] },
    { id: 'kort-a', naam: 'Kort A', gever: 'hold', nemer: 'ik', soort: 'kortlopend', status: 'lopend', teken: 'geen_contract', in_lening: 'rc', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-04-09', vorm: 'geen' }], standen: [{ op: '2025-04-09', bedrag: '6500', bron: 'proef' }] },
    { id: 'kort-b', naam: 'Kort B', gever: 'hold', nemer: 'ik', soort: 'kortlopend', status: 'lopend', teken: 'geen_contract', in_lening: 'rc', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-12-10', vorm: 'geen' }], standen: [{ op: '2025-12-10', bedrag: '1200', bron: 'proef' }] },
    { id: 'vriend-lening', naam: 'Lening vriend', gever: 'hold', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'contract_volgt', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-07-10', vorm: 'geen', rente: '5' }], standen: [{ op: '2025-12-31', bedrag: '5500', bron: 'proef jaarrekening' }] },
    { id: 'prive-duo', naam: 'Privélening duo', gever: 'ik', nemer: 'duo', soort: 'lening', status: 'lopend', teken: 'geen_contract', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2025-01-01', vorm: 'geen' }], standen: [{ op: '2025-01-01', bedrag: '8000', bron: 'proef' }] },
    { id: 'lening-bank', naam: 'Banklening proef', gever: 'bank', nemer: 'hold', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      standen: [{ op: '2026-01-01', bedrag: '50000', bron: 'proef' }] },
  ] };
}
function maak(o) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-leven-'));
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-vault-'));
  fs.mkdirSync(path.join(vault, '10_Zakelijk'), { recursive: true });
  fs.writeFileSync(path.join(vault, '10_Zakelijk', 'brief.pdf'), 'x');
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const app = HL.maak(Object.assign({ map, nu: NU, vault }, o || {}));
  return { map, vault, app, db: () => new DatabaseSync(path.join(map, 'holdinglener.sqlite')) };
}
const doe = (a, body) => a.app.app({ pad: '/app/holdinglener/gebeurtenis', methode: 'POST', body });
const detail = (a, id) => a.app.app({ pad: '/app/holdinglener/lening/' + id, methode: 'GET' }).body;
const pos = (a, p) => a.app.overzicht().posities.find((x) => x.positie === p);
const regel = (p, id) => p.vorderingen.concat(p.schulden, p.binnen, p.archief).find((r) => r.id === id);
const telLog = (a) => { const db = a.db(); try { return db.prepare('SELECT COUNT(*) AS n FROM logboek').get().n; } finally { db.close(); } };

test('voorstel schrijft niets; proef telt nergens mee en is terug te draaien; het logboek houdt alles', () => {
  const a = maak();
  a.app.overzicht();   // startvulling inlezen
  const log0 = telLog(a);
  const v = doe(a, { actie: 'voorstel', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'auto stil' });
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  assert.strictEqual(v.body.voorstel.effect.per[0].voor_c, 550000);
  assert.strictEqual(v.body.voorstel.effect.per[0].na_c, 0);
  assert.ok(v.body.voorstel.routes && v.body.voorstel.routes.length === 3, 'drie routes bij oninbaar vanuit een bv');
  assert.strictEqual(telLog(a), log0, 'voorstel schrijft geen logboekregel');
  assert.strictEqual(a.app.info().gebeurtenissen.proef, undefined);
  const holdVoor = pos(a, 'holding').te_vorderen_c;
  const p = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'auto staat stil' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  const o = a.app.overzicht();
  assert.strictEqual(o.posities.find((x) => x.positie === 'holding').te_vorderen_c, holdVoor, 'een proef telt niet mee in de totalen');
  assert.strictEqual(o.proef.length, 1);
  assert.strictEqual(regel(o.posities.find((x) => x.positie === 'holding'), 'vriend-lening').proef.id, p.body.id);
  const d = detail(a, 'vriend-lening');
  assert.strictEqual(d.lening.saldo.bedrag_c, 550000, 'het saldo zelf blijft zonder de proef');
  assert.strictEqual(d.leven.proef.met_c, 0, 'zo wordt het met de proef');
  assert.strictEqual(d.leven.proef.zonder_c, 550000);
  assert.ok(Object.values(d.leven.acties).every((x) => x !== true), 'met een open proef geen tweede handeling');
  const nog = doe(a, { actie: 'proef', soort: 'dubieus', lening: 'vriend-lening', op: '2026-12-01', reden: 'nog een' });
  assert.strictEqual(nog.status, 400);
  const t = doe(a, { actie: 'terug', id: p.body.id });
  assert.strictEqual(t.body.staat, 'teruggedraaid');
  const d2 = detail(a, 'vriend-lening');
  assert.strictEqual(d2.leven.proef, null);
  assert.strictEqual(d2.lening.saldo.bedrag_c, 550000);
  assert.strictEqual(d2.leven.gebeurtenissen[0].staat, 'teruggedraaid', 'de teruggedraaide proef blijft zichtbaar');
  assert.strictEqual(d2.leven.logboek.length, 2, 'proef + teruggedraaid in het logboek');
  assert.strictEqual(doe(a, { actie: 'bevestig', id: p.body.id }).body.al, true, 'een teruggedraaide proef is niet meer te bevestigen');
  assert.strictEqual(a.app.info().gebeurtenissen.teruggedraaid, 1);
});

test('de databank weigert het logboek en een gebeurtenis te overschrijven of te verwijderen', () => {
  const a = maak();
  a.app.overzicht();
  const p = doe(a, { actie: 'proef', soort: 'dubieus', lening: 'vriend-lening', op: '2026-11-30', reden: 'geen reactie' });
  const db = a.db();
  try {
    assert.throws(() => db.prepare('DELETE FROM logboek').run(), /alleen aanvullen/);
    assert.throws(() => db.prepare("UPDATE logboek SET tekst = 'x'").run(), /alleen aanvullen/);
    assert.throws(() => db.prepare('DELETE FROM gebeurtenis').run(), /blijft staan/);
    assert.throws(() => db.prepare("UPDATE gebeurtenis SET reden = 'anders' WHERE id = ?").run(p.body.id), /alleen van proef/);
    assert.throws(() => db.prepare("UPDATE gebeurtenis SET bedrag_c = 1, staat = 'bevestigd', staat_op = 'x' WHERE id = ?").run(p.body.id), /alleen van proef/);
    assert.throws(() => db.prepare("UPDATE gebeurtenis SET staat = 'bevestigd' WHERE id = ?").run(p.body.id), /alleen van proef/, 'zonder tijdstip niet');
    db.prepare("UPDATE gebeurtenis SET staat = 'bevestigd', staat_op = 'nu' WHERE id = ?").run(p.body.id);
    assert.throws(() => db.prepare("UPDATE gebeurtenis SET staat = 'teruggedraaid', staat_op = 'later' WHERE id = ?").run(p.body.id), /alleen van proef/, 'bevestigd is vast');
  } finally { db.close(); }
});

test('oninbaar geheel, daarna kwijtschelden: boekwaarde 0, juridisch nog open, dan einde; beide kanten gelijk', () => {
  const a = maak();
  a.app.overzicht();
  const p = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'auto staat stil' });
  assert.strictEqual(doe(a, { actie: 'bevestig', id: p.body.id }).body.staat, 'bevestigd');
  assert.strictEqual(a.app.leningDetail('vriend-lening').lening.saldo.bedrag_c, 550000, 'vóór de datum nog niet');
  const a2 = maak({ nu: () => new Date('2026-12-02T10:00:00Z') });
  // zelfde handelingen in een register op 2-12
  a2.app.overzicht();
  const holdVoor = pos(a2, 'holding').te_vorderen_c;
  const p2 = doe(a2, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'auto staat stil' });
  doe(a2, { actie: 'bevestig', id: p2.body.id });
  const d = detail(a2, 'vriend-lening');
  assert.strictEqual(d.lening.saldo.bedrag_c, 0);
  assert.strictEqual(d.kanten[0].saldo.bedrag_c, d.kanten[1].saldo.bedrag_c, 'één saldo voor beide kanten');
  assert.strictEqual(d.leven.afgeboekt_c, 550000);
  assert.strictEqual(d.leven.juridisch_c, 550000);
  assert.strictEqual(pos(a2, 'holding').te_vorderen_c, holdVoor - 550000);
  const k = doe(a2, { actie: 'proef', soort: 'kwijtschelding', lening: 'vriend-lening', op: '2026-12-02', geheel: true, reden: 'afgesproken' });
  assert.strictEqual(k.status, 200, JSON.stringify(k.body));
  assert.ok(k.body.voorstel.betekenis.some((b) => !b.zeker && /uitdeling/.test(b.tekst)), 'bv: uitdeling = niet zeker');
  doe(a2, { actie: 'bevestig', id: k.body.id });
  const d2 = detail(a2, 'vriend-lening');
  assert.strictEqual(d2.lening.status, 'kwijtgescholden');
  assert.strictEqual(d2.leven.juridisch_c, 0);
  assert.ok(regel(pos(a2, 'holding'), 'vriend-lening'), 'staat nog in het archief');
  assert.ok(pos(a2, 'holding').archief.some((r) => r.id === 'vriend-lening'));
});

test('deels oninbaar en dubieus; een tweede afboeking boven het saldo wordt geweigerd', () => {
  const a = maak({ nu: () => new Date('2026-12-05T10:00:00Z') });
  a.app.overzicht();
  const p = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', bedrag: '1.000,00', reden: 'deel kwijt' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  doe(a, { actie: 'bevestig', id: p.body.id });
  assert.strictEqual(a.app.leningDetail('vriend-lening').lening.saldo.bedrag_c, 450000);
  const te = doe(a, { actie: 'voorstel', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-02', bedrag: '4600', reden: 'x' });
  assert.strictEqual(te.status, 400);
  assert.match(te.body.fout, /meer dan het saldo/);
  const db = doe(a, { actie: 'proef', soort: 'dubieus', lening: 'vriend-lening', op: '2026-12-03', reden: 'reageert niet' });
  doe(a, { actie: 'bevestig', id: db.body.id });
  const h = pos(a, 'holding');
  assert.ok(h.aandacht.some((x) => x.soort === 'dubieus'), 'dubieus in Aandacht');
  assert.strictEqual(regel(h, 'vriend-lening').afgeboekt_c, 100000);
});

test('privé kwijtschelden = schenking met de vrijstelling uit de bron; twee ontvangers niet zeker', () => {
  const a = maak();
  a.app.overzicht();
  const v = doe(a, { actie: 'voorstel', soort: 'kwijtschelding', lening: 'prive-duo', op: '2026-12-01', geheel: true, reden: 'gift' });
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  const b = v.body.voorstel.betekenis;
  assert.ok(b.some((x) => x.zeker && /schenking/.test(x.tekst) && /2\.769/.test(x.tekst) && /belastingdienst\.nl/.test(x.bron)));
  assert.ok(b.some((x) => !x.zeker && /€ 4\.000 per persoon/.test(x.tekst)), 'bij twee gelijke delen, niet zeker');
  const bank = doe(a, { actie: 'voorstel', soort: 'kwijtschelding', lening: 'lening-bank', op: '2026-12-01', geheel: true, reden: 'x' });
  assert.strictEqual(bank.status, 400, 'alleen voor een lening die jij of je bv verstrekte');
});

test('aflossing op een annuïtair schema: nieuwe versie, zelfde looptijd, lagere termijn, de oude termijnen blijven', () => {
  const a = maak();
  a.app.overzicht();
  const d0 = a.app.leningDetail('auto');
  const t0 = d0.schema.regels.find((r) => r.op === '2027-01-01').termijn;
  const p = doe(a, { actie: 'proef', soort: 'aflossing', lening: 'auto', op: '2026-12-15', bedrag: '1000', bank: true, reden: 'extra' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  doe(a, { actie: 'bevestig', id: p.body.id });
  const d = a.app.leningDetail('auto');
  const voor = d0.schema.regels.find((r) => r.op === '2026-12-01').saldo;
  const w = d.schema.regels.find((r) => r.soort === 'wijziging');
  assert.ok(w && w.op === '2026-12-15' && w.saldo === voor - 100000, 'wijziging op de datum met het nieuwe saldo');
  assert.ok(d.schema.regels.some((r) => r.op === '2026-03-01' && r.termijn > 0), 'de oude termijnen staan er nog');
  const t1 = d.schema.regels.find((r) => r.op === '2027-01-01').termijn;
  assert.ok(t1 < t0, 'lagere termijn');
  const laatste = d.schema.regels.filter((r) => r.termijn > 0).pop();
  assert.strictEqual(laatste.op, '2028-01-01', 'zelfde einde');
  assert.strictEqual(laatste.saldo, 0);
  // de bank verwacht de extra aflossing
  assert.ok(d.verloop.some((x) => x.soort === 'aflossing' && x.bedrag_c === 100000));
  // saldo vandaag (30-11) nog het oude; na 15-12 het nieuwe
  assert.strictEqual(d.lening.saldo.bedrag_c, d0.lening.saldo.bedrag_c);
});

test('rente herzien: nieuwe termijn vanaf de datum, saldo ervoor ongewijzigd; woninglening noemt de renteaftrek als niet zeker', () => {
  const a = maak();
  a.app.overzicht();
  const d0 = a.app.leningDetail('huis');
  const v = doe(a, { actie: 'voorstel', soort: 'rente', lening: 'huis', op: '2026-12-01', rente: '4,5', reden: 'herzien' });
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  assert.ok(v.body.voorstel.betekenis.some((x) => !x.zeker && /renteaftrek/.test(x.tekst)));
  assert.ok(v.body.voorstel.effect.termijn_c > 0);
  const p = doe(a, { actie: 'proef', soort: 'rente', lening: 'huis', op: '2026-12-01', rente: '4,5', reden: 'herzien' });
  doe(a, { actie: 'bevestig', id: p.body.id });
  const d = a.app.leningDetail('huis');
  assert.strictEqual(d.lening.saldo.bedrag_c, d0.lening.saldo.bedrag_c, 'saldo vóór de ingang gelijk');
  const oud = d0.schema.regels.find((r) => r.op === '2027-01-01'), nw = d.schema.regels.find((r) => r.op === '2027-01-01');
  assert.ok(nw.termijn < oud.termijn, 'lagere rente = lagere termijn');
  const r1 = d.schema.regels.find((r) => r.op === '2026-12-01' && r.termijn > 0), r0 = d.schema.regels.find((r) => r.op === '2026-11-01');
  assert.strictEqual(r1.rente, Math.round(r0.saldo * 0.045 / 12), 'de termijn van 1-12 rekent al met 4,5%');
  assert.strictEqual(d.schema.regels.filter((r) => r.termijn > 0).pop().op, d0.schema.regels.filter((r) => r.termijn > 0).pop().op, 'zelfde looptijd');
});

test('oversluiten: twee kortlopende → één nieuwe met de rente van het plan; de oude overgesloten; de rekening-courant omlaag; proef eerst', () => {
  const a = maak({ nu: () => new Date('2026-12-02T10:00:00Z') });
  a.app.overzicht();
  const body = { soort: 'oversluiten', oud: ['kort-a', 'kort-b'], op: '2026-12-01', uitkomst: 'nieuw', rente_mee: true, rente_pct: '4,5', naam: 'Lening 2026-1',
    voorwaarden: { vorm: 'annuitair', rente: '4,5', termijnen: 24, eerste: '2027-01-01' }, reden: 'samenvoegen met contract' };
  const v = doe(a, Object.assign({ actie: 'voorstel' }, body));
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  const e = v.body.voorstel.effect;
  assert.deepStrictEqual(e.rente.map((x) => x.rente_c), [48162, 5267], 'rente tot 1-12-2026 bij 4,5%: € 481,62 en € 52,67');
  assert.strictEqual(e.totaal_c, 823429, '€ 8.234,29');
  const rcVoor = a.app.leningDetail('rc').lening.saldo.bedrag_c;
  const p = doe(a, Object.assign({ actie: 'proef' }, body));
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  const nid = 'ov-' + p.body.id;
  assert.strictEqual(a.app.overzicht().posities.find((x) => x.positie === 'holding').vorderingen.some((r) => r.id === nid), false, 'de nieuwe lening bestaat nog niet buiten de proef');
  const dp = detail(a, nid);
  assert.strictEqual(dp.leven.alleen_proef, true, 'de nieuwe lening is als proef te openen');
  assert.strictEqual(dp.lening.saldo.bedrag_c, 823429);
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, rcVoor, 'de rekening-courant verandert niet door een proef');
  doe(a, { actie: 'bevestig', id: p.body.id });
  const o = a.app.overzicht();
  const h = o.posities.find((x) => x.positie === 'holding');
  const n = regel(h, nid);
  assert.ok(n && n.saldo.bedrag_c === 823429 && n.telt, 'de nieuwe lening telt mee');
  assert.strictEqual(regel(h, 'kort-a').status, 'overgesloten');
  assert.strictEqual(regel(h, 'kort-a').overgesloten_naar.id, nid);
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, rcVoor - 770000, 'uit de rekening-courant gehaald');
  const dn = a.app.leningDetail(nid);
  assert.strictEqual(dn.schema.regels.filter((r) => r.termijn > 0).length, 24);
  assert.deepStrictEqual(dn.leven.ontstaan_uit.map((x) => x.id), ['kort-a', 'kort-b']);
  // geen geldstroom: de bank verwacht voor de oversluiting niets
  assert.ok(!dn.verloop.some((x) => x.soort === 'aflossing' || x.soort === 'uitbetaling'));
  assert.match(a.app.notitie(p.body.id).md, /vervangt met ingang van 1-12-2026/);
});

test('oversluiten weigert de woninglening en leningen met een andere nemer', () => {
  const a = maak();
  a.app.overzicht();
  const w = doe(a, { actie: 'voorstel', soort: 'oversluiten', oud: ['huis', 'auto'], op: '2026-12-01', uitkomst: 'nieuw', naam: 'x', voorwaarden: { vorm: 'geen' }, reden: 'x' });
  assert.strictEqual(w.status, 400);
  assert.match(w.body.fout, /woninglening doet nooit mee/);
  const n = doe(a, { actie: 'voorstel', soort: 'oversluiten', oud: ['auto', 'vriend-lening'], op: '2026-12-01', uitkomst: 'nieuw', naam: 'x', voorwaarden: { vorm: 'geen' }, reden: 'x' });
  assert.strictEqual(n.status, 400);
  assert.strictEqual(a.app.leningDetail('huis').leven.acties.oversluiten !== true, true);
});

test('opnemen in de rekening-courant: al meegeteld = alleen de rente erbij', () => {
  const a = maak({ nu: () => new Date('2026-12-02T10:00:00Z') });
  a.app.overzicht();
  const rcVoor = a.app.leningDetail('rc').lening.saldo.bedrag_c;
  const p = doe(a, { actie: 'proef', soort: 'oversluiten', oud: ['kort-a', 'kort-b'], op: '2026-12-01', uitkomst: 'rc', doel: 'rc', rente_mee: true, rente_pct: '4.5', reden: 'officieel in de rc' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  doe(a, { actie: 'bevestig', id: p.body.id });
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, rcVoor + 48162 + 5267);
  assert.strictEqual(a.app.leningDetail('kort-b').lening.status, 'overgesloten');
});

test('herstel maakt een bevestigde gebeurtenis ongedaan met een eigen regel; beide blijven staan', () => {
  const a = maak({ nu: () => new Date('2026-12-05T10:00:00Z') });
  a.app.overzicht();
  const p = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'per ongeluk' });
  doe(a, { actie: 'bevestig', id: p.body.id });
  assert.strictEqual(a.app.leningDetail('vriend-lening').lening.saldo.bedrag_c, 0);
  const h = doe(a, { actie: 'proef', soort: 'herstel', lening: 'vriend-lening', verwijst: p.body.id, op: '2026-12-05', reden: 'verkeerd geklikt' });
  assert.strictEqual(h.status, 200, JSON.stringify(h.body));
  assert.strictEqual(a.app.leningDetail('vriend-lening').lening.saldo.bedrag_c, 0, 'een herstel op proef telt nog niet');
  doe(a, { actie: 'bevestig', id: h.body.id });
  const d = a.app.leningDetail('vriend-lening');
  assert.strictEqual(d.lening.saldo.bedrag_c, 550000);
  assert.strictEqual(d.leven.gebeurtenissen.length, 2);
  assert.ok(d.leven.gebeurtenissen.find((g) => g.id === p.body.id).hersteld);
  assert.strictEqual(doe(a, { actie: 'voorstel', soort: 'herstel', lening: 'vriend-lening', verwijst: p.body.id, reden: 'nog eens' }).status, 400);
});

test('bevestigen weigert een proef die niet meer past (geen saldo dat stil verandert)', () => {
  const a = maak({ nu: () => new Date('2026-12-05T10:00:00Z') });
  a.app.overzicht();
  const p1 = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', bedrag: '5000', reden: 'deel' });
  doe(a, { actie: 'bevestig', id: p1.body.id });
  const p2 = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-02', bedrag: '400', reden: 'deel 2' });
  assert.strictEqual(p2.status, 200);
  // een herstel van de eerste is geen probleem; maar een afboeking ervóór die het saldo opmaakt laat de tweede botsen: toets via pasToe direct
  const t = HL.pasToe(new Map([['x', { id: 'x', naam: 'X', gever: 'g', nemer: 'n', soort: 'lening', status: 'lopend', valuta: 'EUR', saldo_uit: 'stand', voorwaarden: [],
    standen: [{ deel: '', op: '2026-01-01', bedrag_c: 1000, soort: 'bron', bron: 'p', zeker: 1 }], verloop: [], onzeker: [], stukken: [], vervaldata: [] }]]),
    new Map([['g', { id: 'g', soort: 'eigen', positie: 'holding' }], ['n', { id: 'n', soort: 'persoon' }]]),
    [{ id: 1, soort: 'oninbaar', lening: 'x', op: '2026-02-01', bedrag_c: 800, staat: 'bevestigd', gegevens: {} }, { id: 2, soort: 'oninbaar', lening: 'x', op: '2026-03-01', bedrag_c: 800, staat: 'bevestigd', gegevens: {} }], {});
  assert.strictEqual(t.fouten.length, 1, 'de tweede past niet: overgeslagen en gemeld');
  assert.strictEqual(t.fouten[0].id, 2);
});

test('rekening-courant: een verschil uit het logboek komt bovenop de stand die uit de bank is afgeleid', () => {
  const L = { id: 'rc', naam: 'RC', status: 'lopend', saldo_uit: 'stand', voorwaarden: [{ deel: '', vanaf: '2023-01-01', vorm: 'rekening-courant', rente: '4' }],
    standen: [{ deel: '', op: '2025-12-31', bedrag_c: 1000000, soort: 'bron', bron: 'boekhouder', zeker: 1 },
      { deel: '', op: '2026-06-01', bedrag_c: 1500000, soort: 'bank', bron: 'afgeleid', zeker: 0, basis_op: '2025-12-31' }],
    deltas: [{ deel: '', op: '2026-03-01', c: -200000 }], verloop: [], onzeker: [], stukken: [], vervaldata: [] };
  assert.strictEqual(HL.leningSaldo(L, '2026-02-01').bedrag_c, 1000000);
  assert.strictEqual(HL.leningSaldo(L, '2026-04-01').bedrag_c, 800000);
  assert.strictEqual(HL.leningSaldo(L, '2026-07-01').bedrag_c, 1300000, 'bankafleiding (+5.000) plus het verschil (−2.000): niets valt weg');
  L.standen.push({ deel: '', op: '2026-09-30', bedrag_c: 1250000, soort: 'bron', bron: 'boekhouder Q3', zeker: 1 });
  assert.strictEqual(HL.leningSaldo(L, '2026-10-01').bedrag_c, 1250000, 'een latere stand van de boekhouder bevat het al');
  assert.strictEqual(HL.hoogsteStand(L, '2026', '2026-08-01').bedrag_c, 1300000, 'hoogste stand van het jaar met het verschil');
});

test('stuk: alleen een bestaand bestand in de vault; notitie en kwijting als tekst; startvulling opnieuw wist niets', () => {
  const a = maak();
  a.app.overzicht();
  assert.strictEqual(doe(a, { actie: 'voorstel', soort: 'dubieus', lening: 'vriend-lening', reden: 'x', stuk: '../geheim.txt' }).status, 400);
  assert.strictEqual(doe(a, { actie: 'voorstel', soort: 'dubieus', lening: 'vriend-lening', reden: 'x', stuk: '10_Zakelijk/bestaat-niet.pdf' }).status, 400);
  const p = doe(a, { actie: 'proef', soort: 'kwijtschelding', lening: 'prive-duo', op: '2026-12-01', bedrag: '500', reden: 'verjaardag', stuk: '10_Zakelijk/brief.pdf' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  const n = a.app.notitie(p.body.id);
  assert.match(n.md, /PROEF — nog niet bevestigd/);
  assert.match(n.md, /Kwijtingsverklaring \(concept\)/);
  assert.match(n.md, /10_Zakelijk\/brief\.pdf/);
  assert.match(n.naam, /\(proef\)$/);
  const o = maak();   // bv oninbaar: niet zeker in de notitie
  o.app.overzicht();
  const q = doe(o, { actie: 'proef', soort: 'oninbaar', lening: 'vriend-lening', op: '2026-12-01', geheel: true, reden: 'stil' });
  assert.match(o.app.notitie(q.body.id).md, /\*\*Niet zeker:\*\* .*onzakelijke lening/);
  // startvulling opnieuw inlezen: de gebeurtenis blijft
  const s = start(); s.versie = 'l2';
  fs.writeFileSync(path.join(o.map, 'startvulling.json'), JSON.stringify(s));
  o.app.overzicht();
  assert.strictEqual(o.app.info().gebeurtenissen.proef, 1);
});

test('hypotheek, lease en vreemde munt kennen hier geen levenscyclus', () => {
  const p = new Map([['b', { id: 'b', soort: 'bank' }], ['s', { id: 's', soort: 'eigen', positie: 'prive_cynthia' }]]);
  const hyp = { id: 'h', naam: 'H', gever: 'b', nemer: 's', soort: 'hypotheek', status: 'lopend', valuta: 'EUR', voorwaarden: [{ deel: 'A' }, { deel: 'B' }] };
  assert.match(String(HL.actiesVan(hyp, p).aflossing), /Vastgoed/);
  assert.notStrictEqual(HL.actiesVan(Object.assign({}, hyp, { soort: 'lening', valuta: 'GMD', voorwaarden: [] }), p).rente, true);
});

test('review Codex MOET 1: twee gebeurtenissen op dezelfde dag tellen allebei (stand en schema)', () => {
  const a = maak({ nu: () => new Date('2026-12-20T10:00:00Z') });
  a.app.overzicht();
  for (const [bedrag, id] of [['1000', 'vriend-lening'], ['2000', 'vriend-lening']]) {
    const p = doe(a, { actie: 'proef', soort: 'aflossing', lening: id, op: '2026-12-15', bedrag, reden: 'contant' });
    assert.strictEqual(p.status, 200, JSON.stringify(p.body));
    doe(a, { actie: 'bevestig', id: p.body.id });
  }
  assert.strictEqual(a.app.leningDetail('vriend-lening').lening.saldo.bedrag_c, 250000, '5.500 − 1.000 − 2.000');
  const te = doe(a, { actie: 'voorstel', soort: 'aflossing', lening: 'vriend-lening', op: '2026-12-15', bedrag: '2600', reden: 'x' });
  assert.strictEqual(te.status, 400, 'boven het resterende saldo van dezelfde dag');
  const d0 = a.app.leningDetail('auto'), s0 = d0.schema.regels.filter((r) => r.op < '2026-12-15').pop().saldo;
  for (const bedrag of ['500', '700']) { const p = doe(a, { actie: 'proef', soort: 'aflossing', lening: 'auto', op: '2026-12-15', bedrag, reden: 'extra' }); assert.strictEqual(p.status, 200, JSON.stringify(p.body)); doe(a, { actie: 'bevestig', id: p.body.id }); }
  const d = a.app.leningDetail('auto');
  assert.strictEqual(d.lening.saldo.bedrag_c, s0 - 120000, 'schema: beide aflossingen, de tweede overschrijft de eerste niet');
  assert.strictEqual(d.schema.regels.filter((r) => r.termijn > 0).pop().saldo, 0);
});

test('review Codex MOET 2: een aflossing via de bank op de rekening-courant (of een lening daarin) wordt geweigerd; buiten de bank telt één keer', () => {
  const a = maak({ nu: () => new Date('2026-12-20T10:00:00Z') });
  a.app.overzicht();
  const r1 = doe(a, { actie: 'voorstel', soort: 'aflossing', lening: 'rc', op: '2026-12-15', bedrag: '1000', bank: true, reden: 'x' });
  assert.strictEqual(r1.status, 400);
  assert.match(r1.body.fout, /telt de bank de betaling al mee/);
  assert.strictEqual(doe(a, { actie: 'voorstel', soort: 'aflossing', lening: 'kort-a', op: '2026-12-15', bedrag: '100', bank: true, reden: 'x' }).status, 400);
  assert.strictEqual(a.app.leningDetail('rc').leven.bank_kan, false);
  assert.strictEqual(a.app.leningDetail('auto').leven.bank_kan, true);
  const voor = a.app.leningDetail('rc').lening.saldo.bedrag_c;
  const p = doe(a, { actie: 'proef', soort: 'aflossing', lening: 'rc', op: '2026-12-15', bedrag: '1000', bank: false, reden: 'verrekend met dividend' });
  doe(a, { actie: 'bevestig', id: p.body.id });
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, voor - 100000);
});

test('review Codex MOET 3: wat een lening in de rekening-courant verlaagt, verlaagt de rekening-courant en de totalen ook', () => {
  const a = maak({ nu: () => new Date('2026-12-20T10:00:00Z') });
  a.app.overzicht();
  const rc0 = a.app.leningDetail('rc').lening.saldo.bedrag_c, tot0 = pos(a, 'prive_cynthia').schuldig_c;
  const p = doe(a, { actie: 'proef', soort: 'oninbaar', lening: 'kort-a', op: '2026-12-15', bedrag: '500', reden: 'deel kwijt' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  assert.ok(p.body.voorstel.effect.per.some((x) => x.lening === 'rc' && x.na_c === x.voor_c - 50000), 'het voorstel noemt de rekening-courant');
  doe(a, { actie: 'bevestig', id: p.body.id });
  assert.strictEqual(a.app.leningDetail('kort-a').lening.saldo.bedrag_c, 600000);
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, rc0 - 50000);
  assert.strictEqual(pos(a, 'prive_cynthia').schuldig_c, tot0 - 50000, 'de totalen volgen');
  const k = doe(a, { actie: 'proef', soort: 'kwijtschelding', lening: 'kort-b', op: '2026-12-16', geheel: true, reden: 'gift' });
  doe(a, { actie: 'bevestig', id: k.body.id });
  assert.strictEqual(a.app.leningDetail('rc').lening.saldo.bedrag_c, rc0 - 50000 - 120000, 'geheel kwijtgescholden: de rekening-courant ook omlaag');
});
