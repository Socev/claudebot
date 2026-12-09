'use strict';
// wv4441: OVIS HoldingLener fase 2 — de bank-stip. Alleen VERZONNEN gegevens (namen, bedragen, rekeningnummers met een proef-landcode);
// Davids echte koppeling wordt gemeten met /opt/data/mk-scripts/wv4441/echt-meet.js (buiten de repo, alleen tellingen).
// Draaien: node --test test/holdinglener-bank.test.js   (HOLDINGLENER_JS=<pad> voor een kruisproef op een andere versie)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const HL = require(process.env.HOLDINGLENER_JS || path.join(__dirname, '..', 'holdinglener.js'));

// verzonnen rekeningnummers (landcode XX bestaat niet)
const R = { hold: 'XX11PROE0000000001', ik: 'XX22PROE0000000002', samen: 'XX33PROE0000000003', bv: 'XX44PROE0000000004', maat: 'XX55PROE0000000005',
  lease: 'XX66PROE0000000006', vreemd: 'XX77PROE0000000007' };
function tmpMap() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hl-bank-')); }
function partijen() {
  return [
    { id: 'ik', naam: 'Ik privé', soort: 'eigen', positie: 'prive', rekeningen: [R.ik], bankgroep: 'prive' },
    { id: 'samen', naam: 'Ik en partner', soort: 'eigen', positie: 'prive_cynthia', rekeningen: [R.samen], bankgroep: 'prive' },
    { id: 'hold', naam: 'Proef Holding B.V.', soort: 'eigen', positie: 'holding', rekeningen: [R.hold] },
    { id: 'bv', naam: 'Proef Praktijk B.V.', soort: 'eigen', positie: 'tolgaarde', rekeningen: [R.bv] },
    { id: 'maat', naam: 'Proef Maatschap', soort: 'eigen', positie: 'groenhouten', rekeningen: [R.maat] },
    { id: 'vriend', naam: 'Jan Voorbeeld', soort: 'persoon', groep: 'vrienden' },
    { id: 'leaser', naam: 'Proeflease N.V.', soort: 'bank', rekeningen: [R.lease], bank_tekst: ['PROEFLEASE'] },
    { id: 'firma', naam: 'Voorbeeldfirma B.V.', soort: 'bedrijf' },
  ];
}
// Woninglening: € 120 per maand op de 1e (vaste termijn), van 1-1-2026; rc met mutaties; vriend (Western Union-tekst); lease 3 termijnen.
function start(extra) {
  return Object.assign({ versie: 'b1', partijen: partijen(), leningen: [
    { id: 'huis', naam: 'Woninglening proef', gever: 'hold', nemer: 'ik', soort: 'woninglening', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2025-12-01', vorm: 'annuitair', hoofdsom: '2400', rente: '0', termijnen: 20, termijn: '120', eerste: '2026-01-01' }] },
    { id: 'rc', naam: 'Rekening-courant proef', gever: 'hold', nemer: 'samen', soort: 'rekening-courant', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
      voorwaarden: [{ vanaf: '2023-01-01', vorm: 'rekening-courant', rente: '4', grens: '10000' }], standen: [{ op: '2026-01-31', bedrag: '9000', bron: 'proef boekhouder' }],
      bank: { mutaties: true } },
    { id: 'vriend-lening', naam: 'Lening vriend', gever: 'hold', nemer: 'vriend', soort: 'lening', status: 'lopend', teken: 'contract_volgt', saldo_uit: 'stand',
      standen: [{ op: '2026-02-01', bedrag: '2500', bron: 'proef' }], verloop: [{ op: '2026-02-03', soort: 'uitbetaling', bedrag: '2500', tekst: 'uitbetaald via WU' }],
      bank: { tegen: { tekst: ['WU-PROEF-123'] } } },
    { id: 'auto', naam: 'Lease proef', gever: 'leaser', nemer: 'bv', soort: 'lease', status: 'lopend', teken: 'getekend',
      voorwaarden: [{ vanaf: '2026-01-15', vorm: 'annuitair', hoofdsom: '3000', rente: '0', termijnen: 6, termijn: '500', eerste: '2026-01-15' }] },
    { id: 'kap', naam: 'Kapitaal proef', gever: 'bv', nemer: 'maat', soort: 'kapitaal', status: 'lopend', teken: 'nvt', saldo_uit: 'stand' },
  ] }, extra || {});
}
let nr = 0;
const regel = (iban, op, euro, tegen, tekst, naam) => ({ id: 'z' + (++nr), iban, bron: 'zakelijk', op, c: Math.round(euro * 100), tegen_iban: tegen || '', tegen_naam: naam || '', tekst: tekst || '' });
// het register in het geheugen, zoals laad() het geeft
function register(st) {
  const map = tmpMap();
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(st));
  const app = HL.maak({ map, nu: () => new Date('2026-06-15T10:00:00Z') });
  app.bijwerken();
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(map, 'holdinglener.sqlite'), { readOnly: true });
  const js = (x, d) => { try { return JSON.parse(x); } catch (e) { return d; } };
  const p = new Map(db.prepare('SELECT * FROM partij').all().map((x) => [x.id, Object.assign(x, { rekeningen: js(x.rekeningen, []), bank_tekst: js(x.bank_tekst, []) })]));
  const L = new Map(db.prepare('SELECT * FROM lening ORDER BY volgorde').all().map((x) => [x.id, Object.assign(x, { bank: js(x.bank, {}), voorwaarden: [], standen: [], verloop: [], onzeker: [], stukken: [], vervaldata: [] })]));
  for (const [t, v] of [['voorwaarden', 'voorwaarden'], ['stand', 'standen'], ['verloop', 'verloop']]) for (const x of db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()) L.get(x.lening)[v].push(x);
  db.close();
  return { partijen: p, leningen: L, map };
}
const dek = (ibans, van, tot) => new Map(ibans.map((i) => [i, { van, tot }]));
const post = (k, lening, sleutel) => k.per.get(lening).posten.find((p) => p.sleutel === sleutel);

test('woninglening: beide kanten groen, één kant oranje, niets = rood open, nog niet vervallen = grijs', () => {
  const g = register(start());
  const regels = [
    regel(R.hold, '2026-01-05', 120, R.ik), regel(R.ik, '2026-01-05', -120, R.hold),        // jan: beide kanten
    regel(R.hold, '2026-02-04', 120, R.samen),                                             // feb: alleen de holding (betaald van de gezamenlijke rekening)
    regel(R.hold, '2026-03-02', 120, R.ik), regel(R.ik, '2026-03-02', -120, R.hold),        // mrt
    // apr en mei: niets
    regel(R.hold, '2026-06-01', 120, R.ik), regel(R.ik, '2026-06-01', -120, R.hold),        // jun: binnen 5 werkdagen
  ];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold, R.ik, R.samen], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(post(k, 'huis', 't2026-01-01').stip, 'groen');
  // feb: de privékant betaalde van de gezamenlijke rekening (zelfde bankgroep) en de bank van privé ziet die regel niet → één kant
  assert.strictEqual(post(k, 'huis', 't2026-02-01').stip, 'oranje');
  assert.strictEqual(post(k, 'huis', 't2026-02-01').reden, 'een_kant');
  assert.strictEqual(post(k, 'huis', 't2026-04-01').stip, 'rood');
  assert.strictEqual(post(k, 'huis', 't2026-04-01').reden, 'open');
  assert.strictEqual(post(k, 'huis', 't2026-06-01').stip, 'groen');
  assert.strictEqual(post(k, 'huis', 't2026-07-01').stip, 'grijs');
  assert.ok(!k.per.get('huis').posten.some((p) => p.op > '2026-07-30'), 'alleen tot 45 dagen vooruit in beeld');
});

test('richting telt: een terugboeking (geld de andere kant op) is geen termijn', () => {
  const g = register(start());
  const regels = [regel(R.hold, '2026-01-05', -120, R.ik, 'Retour onterecht'), regel(R.ik, '2026-01-05', 120, R.hold, 'Retour onterecht')];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold, R.ik], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(post(k, 'huis', 't2026-01-01').stip, 'rood');
});

test('te laat betaald: één termijn later = rood (laat, ingehaald); een inhaalbetaling van 3 termijnen betaalt de 3 oudste open', () => {
  const g = register(start());
  const regels = [
    regel(R.hold, '2026-01-20', 120, R.ik), regel(R.ik, '2026-01-20', -120, R.hold),        // jan: 19 dagen te laat
    regel(R.hold, '2026-05-26', 360, R.ik, 'inhaal'), regel(R.ik, '2026-05-26', -360, R.hold, 'inhaal'),   // feb, mrt, apr in één keer
  ];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold, R.ik], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const j = post(k, 'huis', 't2026-01-01');
  assert.strictEqual(j.stip, 'rood'); assert.strictEqual(j.reden, 'laat'); assert.strictEqual(j.ingehaald_op, '2026-01-20');
  for (const m of ['02', '03', '04']) { const p = post(k, 'huis', `t2026-${m}-01`); assert.strictEqual(p.reden, 'laat', m); assert.strictEqual(p.ingehaald_op, '2026-05-26'); }
  assert.strictEqual(post(k, 'huis', 't2026-05-01').reden, 'open', 'mei blijft open: de inhaal was voor drie termijnen');
});

test('toewijzing uit de startvulling wint van "oudste eerst": de inhaal is voor mrt–apr, jan–feb blijven open', () => {
  const st = start();
  st.leningen[0].bank = { toewijzing: [{ op: '2026-05-26', bedrag: '240', van: '2026-03-01', tot: '2026-04-01' }] };
  const g = register(st);
  const regels = [regel(R.hold, '2026-05-26', 240, R.ik), regel(R.ik, '2026-05-26', -240, R.hold)];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold, R.ik], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(post(k, 'huis', 't2026-01-01').reden, 'open');
  assert.strictEqual(post(k, 'huis', 't2026-02-01').reden, 'open');
  assert.strictEqual(post(k, 'huis', 't2026-03-01').reden, 'laat');
  assert.strictEqual(post(k, 'huis', 't2026-04-01').ingehaald_op, '2026-05-26');
});

test('ander bedrag op tijd: alleen oranje als de omschrijving over een lening gaat; anders blijft hij rood', () => {
  const g = register(start());
  const regels = [regel(R.hold, '2026-01-05', 90, R.ik, 'Afbetaling lening oud bedrag'), regel(R.hold, '2026-02-05', 90, R.ik, 'boodschappen')];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const j = post(k, 'huis', 't2026-01-01');
  assert.strictEqual(j.stip, 'oranje'); assert.strictEqual(j.reden, 'bedrag'); assert.strictEqual(j.kanten[0].verschil_c, -3000);
  assert.strictEqual(post(k, 'huis', 't2026-02-01').stip, 'rood');
});

test('geen bankgegevens (de bank loopt niet zo ver of begint later) = geen stip, nooit rood', () => {
  const g = register(start());
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek([R.hold, R.ik], '2026-03-15', '2026-04-03'), dag: '2026-06-15' });
  assert.strictEqual(post(k, 'huis', 't2026-01-01').stip, 'geen');   // bank begint later
  assert.strictEqual(post(k, 'huis', 't2026-05-01').stip, 'geen');   // bank stopt eerder
  assert.strictEqual(post(k, 'huis', 't2026-04-01').stip, 'geen', '4-4 valt na de laatste bankdag (3-4) + 5 werkdagen');
});

test('afkoop: één betaling van k termijnen in het venster betaalt deze en de volgende (lease)', () => {
  const g = register(start());
  const regels = [regel(R.bv, '2026-01-16', -500, R.lease), regel(R.bv, '2026-02-16', -2500, '', 'REF 123', 'PROEFLEASE N.V.')];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.bv], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const ps = k.per.get('auto').posten;
  assert.deepStrictEqual(ps.map((p) => p.stip), ['groen', 'groen', 'groen', 'groen', 'groen', 'groen']);
  assert.ok(ps.filter((p) => p.reden === 'vooruit').length >= 1);
});

test('verloop: uitbetaling aan iemand zonder rekeningnummer via een vaste tekst; uitbetaling zonder bankregel = rood', () => {
  const g = register(start());
  const ok = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [regel(R.hold, '2026-02-03', -2500, '', 'BETAALD WU-PROEF-123 EUR')],
    dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(ok.per.get('vriend-lening').posten[0].stip, 'groen');
  const nee = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [regel(R.hold, '2026-02-03', -2500, '', 'iets anders')],
    dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(nee.per.get('vriend-lening').posten[0].stip, 'rood');
});

test('rekening-courant met mutaties: lopende stand en hoogste van het jaar alleen uit rc-overboekingen; de rest gaat naar Te koppelen', () => {
  const g = register(start());
  const regels = [
    regel(R.hold, '2026-01-20', -400, R.ik, 'Prive opname'),          // vóór de stand van de boekhouder (31-1): telt niet
    regel(R.hold, '2026-02-10', -2000, R.ik, 'Prive opname'),         // stand 9000 → 11000
    regel(R.hold, '2026-03-10', 1500, R.samen, 'Terugbetaling rekening courant'),   // → 9500
    regel(R.hold, '2026-04-10', -300, R.ik, 'Fietsenmaker'),          // geen rc-woord → Te koppelen
    regel(R.hold, '2026-05-10', -3000, R.ik, 'Salaris mei'),          // salaris: niet in de rc, niet in Te koppelen
  ];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold, R.ik, R.samen], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const rc = k.per.get('rc').rc;
  assert.strictEqual(rc.stand_c, 950000);
  assert.strictEqual(rc.mutaties.length, 2);
  assert.deepStrictEqual(rc.hoogste_jaar, { op: '2026-02-10', bedrag_c: 1100000 });
  const blauw = k.te_koppelen.filter((x) => x.soort === 'blauw');
  assert.strictEqual(blauw.length, 1); assert.strictEqual(blauw[0].vraag, 'rekening-courant'); assert.strictEqual(blauw[0].regel.op, '2026-04-10');
});

test('blauw tussen eigen partijen één keer; kapitaalrekening slokt het verkeer op; ontdekt alleen vanuit de eigen kring, per tegenpartij één voorstel', () => {
  const g = register(start());
  const regels = [
    regel(R.bv, '2026-03-01', 500, R.maat, 'aflossing voorschot'), regel(R.maat, '2026-03-01', -500, R.bv, 'aflossing voorschot'),   // kapitaal: niets
    regel(R.bv, '2026-04-01', -800, R.vreemd, 'Lening aan vriend'), regel(R.bv, '2026-05-01', -800, R.vreemd, 'Lening aan vriend'),
    regel(R.bv, '2026-05-02', -900, R.vreemd, 'Voorschot salaris'),   // salaris: geen lening
    regel(R.maat, '2026-04-01', -800, 'XX88PROE0000000008', 'Voorschot winst'),   // maatschap: nooit ontdekt
  ];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.bv, R.maat], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(k.te_koppelen.filter((x) => x.soort === 'blauw').length, 0);
  assert.strictEqual(k.ontdekt.length, 1);
  assert.strictEqual(k.ontdekt[0].aantal, 2); assert.strictEqual(k.ontdekt[0].som_c, 160000); assert.strictEqual(k.ontdekt[0].regel.op, '2026-05-01');
  // handmatig gezien op de laatste regel verbergt de hele groep (en alles ervoor)
  const k2 = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.bv, R.maat], '2025-01-01', '2026-06-15'), dag: '2026-06-15',
    handmatig: [{ sleutel: 'r:' + k.ontdekt[0].regel.id, notitie: 'geen lening', op: '2026-06-15' }] });
  assert.strictEqual(k2.ontdekt.length, 0);
});

test('een bedrijf zonder rekeningnummer of tekst wordt herkend aan de kern van zijn naam', () => {
  const st = start();
  st.leningen.push({ id: 'firma-lening', naam: 'Lening firma', gever: 'hold', nemer: 'firma', soort: 'lening', status: 'lopend', teken: 'getekend', saldo_uit: 'stand',
    verloop: [{ op: '2026-03-03', soort: 'uitbetaling', bedrag: '700', tekst: 'uitbetaald' }] });
  const g = register(st);
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [regel(R.hold, '2026-03-03', -700, 'XX99PROE0000000009', 'convertible', 'VOORBEELDFIRMA BV')],
    dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(k.per.get('firma-lening').posten[0].stip, 'groen');
});

test('maskeren: een rekeningnummer komt nooit voluit in een bankregel voor het scherm', () => {
  assert.strictEqual(HL.maskeer('SEPA IBAN: XX11PROE0000000001 BIC x'), 'SEPA IBAN: …0001 BIC x');
  const g = register(start());
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [regel(R.hold, '2026-01-05', 120, R.ik, 'van XX22 PROE 0000 0000 02')],
    dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const json = JSON.stringify(Array.from(k.per.values()));
  for (const i of Object.values(R)) assert.ok(!json.includes(i), 'geen volledig rekeningnummer');
  assert.ok(!json.includes('PROE 0000 0000'), 'ook niet met spaties');
});

test('rode kaart: alleen open rood van lopende leningen, één kaart, nooit twee keer dezelfde; niets nieuw = geen kaart', () => {
  const g = register(start());
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek([R.hold, R.ik, R.bv], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const a = HL.roodKaart(k, new Set(), g.leningen, '2026-06-15');
  assert.ok(a.kaart);
  assert.match(a.kaart.sleutel, /^holdinglener-rood-[0-9a-f]{12}$/);
  assert.ok(a.kaart.titel.length <= 90 && a.kaart.waarom.length <= 400);
  assert.strictEqual(a.kaart.herkomst.werk, true);
  assert.ok(!/XX\d\d/.test(JSON.stringify(a.kaart)), 'geen rekeningnummer in de kaart');
  assert.ok(a.nieuw.includes('huis:t2026-01-01'));
  const b = HL.roodKaart(k, new Set(a.nieuw), g.leningen, '2026-06-15');
  assert.strictEqual(b.kaart, null, 'alles al gemeld: stilte');
  const c = HL.roodKaart(k, new Set(a.nieuw.slice(1)), g.leningen, '2026-06-15');
  assert.ok(c.kaart && c.nieuw.length === 1 && c.kaart.sleutel !== a.kaart.sleutel, 'één nieuwe = nieuwe kaart met een andere sleutel');
});

// ── met echte (verzonnen) bankdatabanken in de vorm van Facturen en de bank-lezer ──
function bankDbs(dir) {
  const { DatabaseSync } = require('node:sqlite');
  const f = new DatabaseSync(path.join(dir, 'facturen.sqlite'));
  f.exec(`CREATE TABLE rekening (id TEXT PRIMARY KEY, entiteit TEXT, iban TEXT);
    CREATE TABLE bank_transactie (id INTEGER PRIMARY KEY, rekening TEXT, boekdatum TEXT, bedrag_centen INTEGER, valuta TEXT, tegenpartij_iban TEXT, tegenpartij_naam TEXT,
      omschrijving TEXT, kenmerk TEXT, verwijderd_op TEXT);`);
  f.prepare('INSERT INTO rekening VALUES (?, ?, ?)').run('r1', 'holding', R.hold);
  f.prepare('INSERT INTO rekening VALUES (?, ?, ?)').run('r2', 'prive', R.samen);   // leeg in Facturen, zoals de echte Privé-rekening
  const ti = f.prepare('INSERT INTO bank_transactie (rekening, boekdatum, bedrag_centen, valuta, tegenpartij_iban, tegenpartij_naam, omschrijving, kenmerk, verwijderd_op) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const [d, c] of [['2026-01-05', 12000], ['2026-02-04', 12000], ['2026-03-04', 12000], ['2026-06-01', 12000]]) ti.run('r1', d, c, 'EUR', R.samen, 'Ik en partner', 'Afbetaling woninglening', 'NOTPROVIDED', null);
  ti.run('r1', '2026-04-03', 12000, 'EUR', R.samen, 'Ik en partner', 'Afbetaling woninglening', null, '2026-04-04');   // verwijderd: telt niet
  ti.run('r1', '2026-06-14', -100000, 'EUR', R.ik, 'Ik', 'Kortlopende lening', null, null);   // na de stand van 31-1: rc (holding betaalt uit)
  f.close();
  const b = new DatabaseSync(path.join(dir, 'transacties.sqlite'));
  b.exec(`CREATE TABLE rekeningen (rek TEXT PRIMARY KEY, iban TEXT, eigenaar TEXT);
    CREATE TABLE transacties (nr INTEGER PRIMARY KEY, rek TEXT, status TEXT, datum TEXT, bedrag REAL, valuta TEXT, tegenpartij TEXT, tegen_iban TEXT, omschrijving TEXT, ruwe_json TEXT, vervangen_door INTEGER);`);
  b.prepare('INSERT INTO rekeningen VALUES (?, ?, ?)').run('s', R.samen, 'samen');
  const tb = b.prepare('INSERT INTO transacties (rek, status, datum, bedrag, valuta, tegenpartij, tegen_iban, omschrijving, ruwe_json, vervangen_door) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  tb.run('s', 'booked', '2026-01-05', -120, 'EUR', 'Proef Holding', R.hold, 'SEPA Periodieke overb.', null, null);
  tb.run('s', 'booked', '2026-02-04', -120, 'EUR', 'Proef Holding', '', 'SEPA Periodieke overb. IBAN: ' + R.hold + ' BIC: X', null, null);   // tegen-iban alleen in de omschrijving
  tb.run('s', 'booked', '2026-03-04', -120, 'EUR', 'Proef Holding', '', 'SEPA', JSON.stringify({ creditor_account: { iban: R.hold }, debtor_account: { iban: R.samen } }), null);   // alleen in ruwe_json
  tb.run('s', 'booked', '2026-06-01', -120, 'EUR', 'Proef Holding', R.hold, 'SEPA', null, null);
  tb.run('s', 'pending', '2026-05-04', -120, 'EUR', 'Proef Holding', R.hold, 'SEPA', null, null);   // niet geboekt: telt niet
  tb.run('s', 'booked', '2026-06-14', 1000, 'EUR', 'Proef Holding', R.hold, 'Kortlopende lening', null, null);
  b.close();
}
function appMet(extra) {
  const map = tmpMap(), dir = tmpMap();
  bankDbs(dir);
  const st = start(extra);
  st.partijen.find((p) => p.id === 'ik').rekeningen = [R.ik];
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(st));
  const app = HL.maak({ map, nu: () => new Date('2026-06-15T10:00:00Z'), bank: { facturen: path.join(dir, 'facturen.sqlite'), prive: path.join(dir, 'transacties.sqlite') } });
  return { app, map, dir };
}

test('maak: overzicht en lening lezen beide bronnen (alleen lezen), stip per termijn, rc-stand, de bankbestanden blijven ongewijzigd', () => {
  const { app, dir } = appMet();
  const voor = ['facturen.sqlite', 'transacties.sqlite'].map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
  const o = app.overzicht();
  assert.ok(o.bank && o.bank.bronnen.zakelijk && o.bank.bronnen.prive);
  const hold = o.posities.find((p) => p.positie === 'holding');
  const huis = hold.vorderingen.find((r) => r.id === 'huis');
  assert.strictEqual(huis.bankstip.rood_open, 2, 'april (de verwijderde regel telt niet) en mei (de niet-geboekte regel telt niet)');
  assert.ok(hold.aandacht.some((a) => a.soort === 'bank' && /Woninglening proef/.test(a.tekst)));
  const d = app.leningDetail('huis');
  const st = (s) => d.bank.posten.find((p) => p.sleutel === s);
  for (const m of ['01', '02', '03']) assert.strictEqual(st(`t2026-${m}-01`).stip, 'groen', m + ': beide kanten, tegenrekening uit kolom, omschrijving of ruwe json');
  assert.strictEqual(st('t2026-04-01').stip, 'rood');
  assert.strictEqual(st('t2026-05-01').stip, 'rood', 'een niet-geboekte regel telt niet');
  const rc = app.leningDetail('rc');
  assert.strictEqual(rc.bank.rc.stand_c, 900000 + 100000, 'één overboeking, één keer geteld (de kant van de gever)');
  assert.ok(rc.standen.some((x) => x.soort === 'bank' && x.zeker === false), 'de afgeleide stand staat als niet zeker bij de standen');
  const na = ['facturen.sqlite', 'transacties.sqlite'].map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
  assert.deepStrictEqual(na, voor, 'de bankbestanden zijn niet aangeraakt');
});

test('handmatig gezien: groen met notitie, logboekregel, terug te draaien; zonder notitie of met een onbekende sleutel geweigerd', () => {
  const { app } = appMet();
  assert.strictEqual(app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: 'huis:t2026-04-01', notitie: '' } }).status, 400);
  assert.strictEqual(app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: "huis:t2026-04-01'; DROP", notitie: 'contant' } }).status, 400);
  assert.strictEqual(app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: 'bestaatniet:t2026-04-01', notitie: 'contant' } }).status, 404);
  const u = app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: 'huis:t2026-04-01', notitie: 'contant gegeven' } });
  assert.strictEqual(u.status, 200);
  let p = app.leningDetail('huis').bank.posten.find((x) => x.sleutel === 't2026-04-01');
  assert.strictEqual(p.stip, 'groen'); assert.strictEqual(p.handmatig.notitie, 'contant gegeven');
  assert.strictEqual(app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: 'huis:t2026-04-01', notitie: 'nog eens' } }).body.al, true, 'twee keer = één markering');
  app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: 'huis:t2026-04-01', terug: true } });
  p = app.leningDetail('huis').bank.posten.find((x) => x.sleutel === 't2026-04-01');
  assert.strictEqual(p.stip, 'rood');
  const log = app.leningDetail('huis');
  assert.ok(app.info().logboek >= 3, 'startvulling + gezien + terug in het logboek');
  void log;
});

test('ronde: één kaart, gemeld = stilte, opgelost = sluiten; de ronde schrijft zelf niets', () => {
  const { app } = appMet();
  const r1 = app.ronde();
  assert.ok(r1.kaart, 'rood open → kaart');
  assert.deepStrictEqual(r1.sluit, []);
  const r1b = app.ronde();
  assert.ok(r1b.kaart && r1b.kaart.sleutel === r1.kaart.sleutel, 'zonder gemeld() dezelfde kaart opnieuw (zet mislukt → volgende tik)');
  app.gemeld(r1.kaart.sleutel, r1.nieuw);
  const r2 = app.ronde();
  assert.strictEqual(r2.kaart, null, 'alles gemeld: geen tweede kaart');
  assert.deepStrictEqual(r2.sluit, []);
  for (const s of r1.nieuw) app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: s, notitie: 'contant' } });
  const r3 = app.ronde();
  assert.strictEqual(r3.kaart, null);
  assert.deepStrictEqual(r3.sluit.map((x) => x.sleutel), [r1.kaart.sleutel]);
  app.gesloten(r1.kaart.sleutel);
  assert.deepStrictEqual(app.ronde().sluit, [], 'gesloten = niet nog eens sluiten');
  assert.throws(() => app.gemeld('iets-anders', []), /ongeldig/);
});

test('zonder bankbestanden blijft het register gewoon werken (geen stip, geen fout)', () => {
  const map = tmpMap();
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const app = HL.maak({ map, nu: () => new Date('2026-06-15T10:00:00Z'), bank: { facturen: '/bestaat/niet.sqlite', prive: null } });
  const o = app.overzicht();
  assert.strictEqual(o.ok, true);
  const huis = o.posities.find((p) => p.positie === 'holding').vorderingen.find((r) => r.id === 'huis');
  assert.ok(!huis.bankstip || huis.bankstip.rood_open === 0, 'zonder bank geen rood');
  assert.strictEqual(typeof huis.bank, 'boolean', 'r.bank blijft het fase-1-veld (tegenpartij is een bank)');
  assert.strictEqual(app.ronde().kaart, null, 'zonder bank geen kaart');
});

test('startvulling: ongeldig rekeningnummer of korte tekst geweigerd, zonder het nummer in de fout', () => {
  const st = start(); st.partijen[0].rekeningen = ['GEEN-IBAN-1234'];
  assert.throws(() => HL.controleer(st), (e) => /ongeldig rekeningnummer/.test(e.message) && !/GEEN-IBAN/.test(e.message));
  const st2 = start(); st2.leningen[2].bank = { tegen: { tekst: ['ab'] } };
  assert.throws(() => HL.controleer(st2), /bank.tegen ongeldig/);
});

test('een verloopregel met bank: false (niet via de bank, of al in het schema) is geen eigen post', () => {
  const st = start();
  st.leningen[2].verloop.push({ op: '2026-03-01', soort: 'uitbetaling', bedrag: '100', tekst: 'contant, niet via de bank', bank: false });
  const g = register(st);
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.deepStrictEqual(k.per.get('vriend-lening').posten.map((p) => p.op), ['2026-02-03']);
});

// ── de pod-tik in server.js (geknipt en in een vm gedraaid, met nep-onderdelen) ──
function tikBlok(nep) {
  const vm = require('vm');
  const s = require('./server-bron.js').plat();   // wv4733: server.js + server-delen/
  const a = s.indexOf('const holdinglenerTikStand'), b = s.indexOf('if (holdinglenerApp && SERVER_ECHT) {', a);
  assert.ok(a > 0 && b > a, 'tik-blok gevonden');
  const ctx = vm.createContext(Object.assign({ Intl, Date, String, Error, console }, nep));
  vm.runInContext(s.slice(a, b).replace('const holdinglenerTikStand', 'var holdinglenerTikStand') + '\nthis.tik = holdinglenerTik; this.stand = holdinglenerTikStand;', ctx);
  return ctx;
}
test('pod-tik: één ronde per vak (07:30 en 18:30), kaart zetten dan pas gemeld; mislukte zet = volgende tik opnieuw; sluiten met bewijs', async () => {
  const log = [];
  let zetFaalt = true;
  const app = {
    ronde: () => ({ ok: true, kaart: { sleutel: 'holdinglener-rood-aaaaaaaaaaaa', titel: 't' }, nieuw: ['huis:t2026-01-01'], sluit: [{ sleutel: 'holdinglener-rood-bbbbbbbbbbbb', bewijs: 'Gezien: x' }], open: 1 }),
    gemeld: (s, p) => log.push(['gemeld', s, p.length]), gesloten: (s) => log.push(['gesloten', s]),
  };
  const ctx = tikBlok({ holdinglenerApp: app, SERVER_ECHT: true, rolPrimair: () => true, logError: () => log.push(['fout']), appStaat: {},
    appSbRpc: async () => { throw new Error('niet gebruiken'); } });
  const nep = { lijst: async () => ({ punten: [{ sleutel: 'holdinglener-rood-bbbbbbbbbbbb', status: 'open' }] }),
    zet: async (k) => { log.push(['zet', k.sleutel]); if (zetFaalt) throw new Error('db weg'); }, status: async (y) => log.push(['status', y.sleutel, y.van, y.bewijs]) };
  const t = (iso) => Object.assign({ nu: Date.parse(iso) }, nep);
  const J = (x) => JSON.parse(JSON.stringify(x));   // ander realm (vm): vergelijk als gewone json
  assert.deepStrictEqual(J(await ctx.tik(t('2026-06-15T05:00:00Z'))), { ok: true, niets: true }, '07:00 NL: nog voor het ochtendvak');
  assert.strictEqual((await ctx.tik(t('2026-06-15T06:00:00Z'))).ok, false, '08:00: zet faalt');
  assert.ok(!log.some((x) => x[0] === 'gemeld'), 'niet gemeld als de zet faalde');
  zetFaalt = false;
  const u = await ctx.tik(t('2026-06-15T06:15:00Z'));
  assert.strictEqual(u.ok, true);
  assert.deepStrictEqual(log.filter((x) => x[0] === 'gemeld'), [['gemeld', 'holdinglener-rood-aaaaaaaaaaaa', 1]]);
  assert.ok(log.some((x) => x[0] === 'status' && x[1] === 'holdinglener-rood-bbbbbbbbbbbb' && x[2] === 'open' && /^Gezien/.test(x[3])));
  assert.ok(log.some((x) => x[0] === 'gesloten'));
  const n = log.length;
  assert.deepStrictEqual(J(await ctx.tik(t('2026-06-15T09:00:00Z'))), { ok: true, niets: true }, 'zelfde vak: niets');
  assert.strictEqual(log.length, n);
  assert.strictEqual((await ctx.tik(t('2026-06-15T16:45:00Z'))).ok, true, '18:45 NL: avondvak');
  assert.deepStrictEqual(J(await ctx.tik(t('2026-06-15T20:30:00Z'))), { ok: true, niets: true }, '22:30: stille uren');
  assert.ok(!JSON.stringify(ctx.stand).includes('huis'), 'de stand in /health heeft geen inhoud');
});

// ── review Codex (NO-GO, 6 MOET) ──
test('MOET 1: maskeren ook voor DE/FR-vormen, kleine letters en groepjes met spaties', () => {
  for (const t of ['de89370400440532013000', 'FR76 3000 6000 0112 3456 7890 189', 'nl91abna0417164300', 'XX11 PROE 0000 0000 01']) {
    const u = HL.maskeer('rek ' + t + ' klaar');
    assert.ok(!u.includes(t) && /…\w{4} klaar$/.test(u), u);
  }
});
test('MOET 2: één rekening van de pool loopt achter = niet te controleren, geen vals rood', () => {
  const st = start();
  st.partijen.find((p) => p.id === 'ik').rekeningen = [R.ik, 'XX88PROE0000000008'];
  const g = register(st);
  const dekking = new Map([[R.hold, { van: '2025-01-01', tot: '2026-06-15' }], [R.ik, { van: '2025-01-01', tot: '2026-06-15' }], ['XX88PROE0000000008', { van: '2025-01-01', tot: '2026-03-20' }]]);
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [regel(R.hold, '2026-04-03', 120, R.ik)], dekking, dag: '2026-06-15' });
  const apr = post(k, 'huis', 't2026-04-01');
  assert.deepStrictEqual(apr.kanten.map((x) => x.status), ['gezien', 'geen_data']);
  assert.strictEqual(apr.stip, 'groen', 'de holding zag hem; de privékant is niet te controleren');
  assert.strictEqual(post(k, 'huis', 't2026-05-01').stip, 'rood', 'mei: de holding-kant is wel gedekt en ziet niets');
  // een opgeheven rekening die al vóór de vervaldatum ophield telt niet mee
  const dek2 = new Map([[R.hold, { van: '2025-01-01', tot: '2026-06-15' }], [R.ik, { van: '2025-01-01', tot: '2026-06-15' }], ['XX88PROE0000000008', { van: '2019-01-01', tot: '2020-01-01', actief: false }]]);
  const k2 = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek2, dag: '2026-06-15' });
  assert.deepStrictEqual(post(k2, 'huis', 't2026-04-01').kanten.map((x) => x.status), ['open', 'open']);
});
test('MOET 3: een betaling met het kenmerk van lening B gaat nooit naar lening A (zelfde bedrag en tegenpartij, A eerst en met een eigen kenmerk)', () => {
  const st = start();
  st.leningen.unshift({ id: 'b-lening', naam: 'Lening B', kenmerk: 'HL 2026-3', gever: 'hold', nemer: 'ik', soort: 'lening', status: 'lopend', teken: 'getekend',
    voorwaarden: [{ vanaf: '2025-12-01', vorm: 'annuitair', hoofdsom: '2400', rente: '0', termijnen: 20, termijn: '120', eerste: '2026-01-01' }] });
  st.leningen.sort((a, b) => (a.id === 'huis' ? -1 : b.id === 'huis' ? 1 : 0));   // de woninglening eerst in de startvulling
  st.leningen[0].kenmerk = 'HL 2026-1';   // ook met een eigen kenmerk: zijn ronde zonder kenmerk mag de regel van B niet pakken
  const g = register(st);
  const regels = [regel(R.hold, '2026-01-02', 120, R.ik, 'termijn HL 2026-3')];
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels, dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  assert.strictEqual(post(k, 'b-lening', 't2026-01-01').stip, 'groen');
  assert.strictEqual(post(k, 'huis', 't2026-01-01').stip, 'rood');
});
test('MOET 4: handmatig gezien op een uitbetaling blijft na het opnieuw inlezen van de startvulling (blijvende sleutel)', () => {
  const map = tmpMap();
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(start()));
  const app = HL.maak({ map, nu: () => new Date('2026-06-15T10:00:00Z'), bank: { facturen: null, prive: null } });
  app.bijwerken();
  const sl = 'vriend-lening:v2026-02-03u250000';
  assert.strictEqual(app.app({ pad: '/app/holdinglener/gezien', methode: 'POST', body: { sleutel: sl, notitie: 'contant' } }).status, 200);
  const st2 = start(); st2.versie = 'b2'; st2.leningen[2].verloop.unshift({ op: '2026-01-01', soort: 'opmerking', tekst: 'nieuwe regel ervoor' });
  fs.writeFileSync(path.join(map, 'startvulling.json'), JSON.stringify(st2));
  assert.strictEqual(app.bijwerken().gelezen, true);
  const g = register(st2);
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek([R.hold], '2025-01-01', '2026-06-15'), dag: '2026-06-15',
    handmatig: [{ sleutel: sl, notitie: 'contant', op: 'x' }] });
  assert.strictEqual(k.per.get('vriend-lening').posten[0].sleutel, 'v2026-02-03u250000');
  assert.strictEqual(k.per.get('vriend-lening').posten[0].stip, 'groen');
});
test('MOET 5: een kaart blijft staan als de bank (tijdelijk) niet te lezen is of de post niet te controleren is', () => {
  const { app, dir } = appMet();
  const r1 = app.ronde();
  app.gemeld(r1.kaart.sleutel, r1.nieuw);
  fs.renameSync(path.join(dir, 'transacties.sqlite'), path.join(dir, 'weg.sqlite'));
  fs.renameSync(path.join(dir, 'facturen.sqlite'), path.join(dir, 'weg2.sqlite'));
  const r2 = app.ronde();
  assert.deepStrictEqual(r2.sluit, [], 'bank weg: niet sluiten');
  assert.strictEqual(r2.kaart, null, 'bank weg: ook geen nieuwe kaart');
});
test('MOET 6: de kaart noemt precies de posten die hij registreert (alleen de nieuwe)', () => {
  const g = register(start());
  const k = HL.koppel({ leningen: g.leningen, partijen: g.partijen, regels: [], dekking: dek([R.hold, R.ik, R.bv], '2025-01-01', '2026-06-15'), dag: '2026-06-15' });
  const alle = HL.roodKaart(k, new Set(), g.leningen, '2026-06-15').nieuw;
  const oud = alle.filter((x) => x.startsWith('huis:'));
  const c = HL.roodKaart(k, new Set(oud), g.leningen, '2026-06-15');
  assert.ok(c.kaart);
  assert.ok(!/Woninglening proef/.test(c.kaart.waarom), 'de al gemelde woninglening staat niet op de nieuwe kaart');
  assert.ok(c.nieuw.every((x) => !x.startsWith('huis:')));
});
