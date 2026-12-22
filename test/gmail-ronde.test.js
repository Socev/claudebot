'use strict';
// test/gmail-ronde.test.js — wv4942 Doktersmaten-ronde: voorstel, al doorgestuurd, waarschuwingen, versturen (uit = niets; dubbel klikken = één;
// bedenktijd; onzeker nooit opnieuw), betaald-regel, geen document, en postvakken gescheiden in opdracht.sqlite. Alles verzonnen, geen netwerk.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const ROOT = path.join(__dirname, '..');
const R = require(process.env.GMAIL_RONDE || path.join(ROOT, 'gmail-ronde.js'));
const GO = require(path.join(ROOT, 'gmail-opdracht.js'));
const T0 = Date.parse('2026-12-21T20:00:00Z');
const id = function (n) { return '18c0000000' + String(n).padStart(6, '0'); };
const uur = function (h) { return new Date(T0 - h * 3600000).toISOString(); };
const EIGEN = { kvks: new Set(['11111111']), ibans: new Set(['NL91ABNA0417164300']), btws: new Set() };
const PDF_IN = 'Leverancier Voorbeeld B.V.\nKvK 22222222\nFactuurnummer: LV-2026-0815\nFactuurdatum 20-12-2026\nTotaal te betalen € 121,00\nIBAN NL20INGB0001234567';
const PDF_UIT = 'Praktijk Proef\nKvK 11111111\nFactuurnr: VACSHING-77\nVaccinatie SHINGRIX\nTe betalen € 15,93\nIBAN NL91 ABNA 0417 1643 00';

function opzet(o) {
  o = o || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronde-')), fdb = new DatabaseSync(':memory:');
  fdb.exec(`CREATE TABLE entiteit (sleutel TEXT, kvk TEXT, btw TEXT); INSERT INTO entiteit VALUES ('groenhouten', '11111111', NULL);
    CREATE TABLE rekening (entiteit TEXT, iban TEXT); INSERT INTO rekening VALUES ('groenhouten', 'NL91ABNA0417164300');
    CREATE TABLE bron (id TEXT, naam TEXT); INSERT INTO bron VALUES ('b1', 'intake:gmail:groenhouten'), ('b2', 'verzamelpostvak'); CREATE TABLE bericht (id TEXT, draad_id TEXT, message_id TEXT, bron TEXT); CREATE TABLE document (id TEXT, sha256 TEXT);
    CREATE TABLE factuur (nummer TEXT, incl INTEGER, status TEXT, leverancier_naam TEXT, bijgewerkt_op TEXT, document TEXT, entiteit TEXT, bericht TEXT);
    CREATE TABLE bank_transactie (boekdatum TEXT, bedrag_centen INTEGER, tegenpartij_naam TEXT, omschrijving TEXT, kenmerk TEXT, verwijderd_op TEXT);`);
  const s = { nu: T0, log: [], stukken: {}, mails: {}, rij: o.rij || null, calls: [], antwoord: function () { return { status: 200, j: { uitkomst: 'verstuurd', verstuurd_id: id(900000 + s.calls.length) } }; }, bijlageCalls: 0 };
  if (o.wf !== false) fs.writeFileSync(path.join(dir, 'ronde.json'), '{"workflow":"PROEFWERKSTROOM1"}');
  const m = R.maak({ dir, nu: function () { return s.nu; }, io: {
    log: function () { if (s.logStuk) throw new Error('log stuk'); return s.log; }, draadLog: function (pv, d) { return s.log.filter(function (b) { return (b.pv || 'gmail:groenhouten') === pv && b.draad === d; }); },
    bijlage: async function (b) {
      s.bijlageCalls++;
      if (s.luikStuk) throw new Error('lees-luik http 500');
      if (s.stukFout && b.naam) return { json: { fout: 'tijdelijk' } };
      assert.strictEqual(b.account, 'doktersmaten');
      const l = s.stukken[b.id] || [];
      if (!b.naam) return { json: { bijlagen: l.map(function (x) { return { naam: x[0], mime: 'application/pdf' }; }) } };
      return { bytes: Buffer.from('%PDF-1.4 ' + l.find(function (x) { return x[0] === b.naam; })[1]) };
    },
    mail: async function (i) { return { id: i, tekst: s.mails[i] || '' }; },
    tekst: async function (b) { return { tekst: b.toString('utf8').slice(9), ocr: false }; },
    facturen: function () { return fdb; }, register: function () { if (s.regStuk) throw new Error('kapot'); return s.rij; },
    stuur: async function (wf, b) { s.calls.push(b); return s.antwoord(b); }
  } });
  s.in = function (n, van, onderwerp, h, meer) { const b = Object.assign({ gmail_id: id(n), draad: id(n), ontvangen: uur(h), afzender: van, naam: 'Proef', aan: ['facturen@hapleusden.nl'], onderwerp, bijlagen: ['application/pdf'], labels: ['INBOX'], uit: false, concept: false, stroom: 'factuur' }, meer || {}); s.log.push(b); return b; };
  s.uit = function (n, draad, doel, onderwerp, h) { s.log.push({ gmail_id: id(n), draad, ontvangen: uur(h), afzender: 'doktersmaten@hapleusden.nl', aan: [R.DOEL[doel] || doel], onderwerp, bijlagen: ['application/pdf'], labels: ['SENT'], uit: true, concept: false, stroom: null }); };
  return { m, s, fdb, dir, lees: async function () { for (let i = 0; i < 20; i++) { const r = await m.tik(); if (!r.gelezen) break; } } };
}
const AAN = { id: R.REGISTER_RIJ, status: 'aan' };
const vind = function (r, n) { return r.lijst.concat(r.overig, r.weg).find(function (x) { return x.id === id(n); }); };
const regel = function (x, doel) { return { id: x.id, doel: doel || x.doel, kies: x.stukken.filter(function (y) { return y.kies; }).map(function (y) { return y.i; }), gezien: x.waar.map(function (w) { return w.code; }) }; };

test('voorstel: buiten = inkoop, eigen nota = verkoop, tegenspraak of niets = kies zelf', function () {
  const k = function (t, o) { return R.stukKenmerken(t, EIGEN, o); };
  assert.deepStrictEqual([k(PDF_IN).kant, k(PDF_IN).factuur, k(PDF_IN).incl], ['vreemd', true, 12100]);
  assert.deepStrictEqual([k(PDF_UIT).kant, k(PDF_UIT).nummer], ['eigen', 'VACSHING-77']);
  const d = function (van, ond, st) { return R.doelVoor({ afzender: van, onderwerp: ond, stukken: st.map(function (t) { return k(t); }) }).doel; };
  assert.strictEqual(d('info@leverancier.example', 'Factuur', [PDF_IN]), 'inkoop');
  assert.strictEqual(d('info@leverancier.example', 'Factuur', [PDF_UIT]), null, 'eigen stuk van buiten: niet gokken');
  assert.strictEqual(d('info@hapleusden.nl', 'adhoc nota', [PDF_UIT]), 'verkoop');
  assert.strictEqual(d('info@hapleusden.nl', 'Zie bijlage', [PDF_IN]), 'inkoop');
  assert.strictEqual(d('info@hapleusden.nl', 'factuur gordelroos', [PDF_IN]), null, 'stuk en onderwerp spreken elkaar tegen');
  assert.strictEqual(d('info@hapleusden.nl', 'nota', []), null);
  assert.strictEqual(d('info@hapleusden.nl', 'bon bij pinbetaling', [PDF_IN]), null);
  assert.strictEqual(R.doelVoor({ afzender: 'noreply.viewer@zorgmail.nl', onderwerp: 'x', stukken: [] }).handwerk, true);
  assert.strictEqual(k('Factuur Groot B.V.\nFactuurnr. Te betalen\n9466575843 vele kolommen met tekst eronder', 'Invoice 9466575843 [DD 1]').nummer, '9466575843');
});

test('al doorgestuurd in dezelfde draad = weg uit de lijst; een nieuwer stuk in die draad blijft, met waarschuwing', async function () {
  const o = opzet();
  o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 30);
  o.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur LV-2026-0815', 20);
  o.s.in(3, 'a@leverancier.example', 'Factuur LV-2026-0999', 10, { draad: id(1) });
  o.s.in(4, 'b@ander.example', 'Factuur 777001', 5);
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(3)] = [['c.pdf', PDF_IN.replace('0815', '0999')]]; o.s.stukken[id(4)] = [['b.pdf', PDF_IN.replace('LV-2026-0815', '777001')]];
  await o.lees();
  const r = o.m.ronde();
  assert.deepStrictEqual(r.lijst.map(function (x) { return x.id; }), [id(4), id(3)]);
  assert.strictEqual(vind(r, 4).aan, true); assert.strictEqual(vind(r, 4).doel, 'inkoop');
  assert.strictEqual(vind(r, 3).aan, false); assert.match(vind(r, 3).waar[0].tekst, /Uit dit gesprek ging/);
  assert.strictEqual(o.m.aantal(), 2);
});

test('waarschuwingen: zelfde nummer al weg, al in Facturen, geschil, ZorgMail; ouder dan 14 dagen staat uit', async function () {
  const o = opzet();
  o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 60); o.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur LV-2026-0815', 50);
  o.s.in(3, 'info@hapleusden.nl', 'FW: Factuur LV-2026-0815', 10);
  o.s.in(5, 'x@facturenapp.example', 'Factuur ZZ-2026-4444', 9);
  o.s.in(6, 'noreply@nl.geschil.example', 'Uw factuur 7403303', 8);
  o.s.log.push({ gmail_id: id(7), draad: id(7), ontvangen: uur(200), afzender: 'klant@nl.geschil.example', aan: [], onderwerp: 'Dispuutmelding debiteur', bijlagen: [], labels: [], uit: false, concept: false, stroom: 'info' });
  o.s.in(8, 'noreply.viewer@zorgmail.nl', 'ZorgMail Secure e-mail - Nieuw bericht', 7, { bijlagen: [] });
  o.s.in(9, 'c@oud.example', 'Factuur 880011', 24 * 20);
  for (const n of [1, 3]) o.s.stukken[id(n)] = [['a.pdf', PDF_IN]];
  o.s.stukken[id(5)] = [['z.pdf', PDF_IN.replace('LV-2026-0815', 'ZZ-2026-4444')]]; o.s.stukken[id(6)] = [['g.pdf', PDF_IN.replace('LV-2026-0815', '7403303')]]; o.s.stukken[id(9)] = [['o.pdf', PDF_IN.replace('LV-2026-0815', '880011')]];
  o.fdb.exec("INSERT INTO document VALUES ('d1', 'x'); INSERT INTO factuur VALUES ('ZZ-2026-4444', 12100, 'concept_klaar', 'X', '', 'd1', 'groenhouten', NULL)");
  await o.lees();
  const r = o.m.ronde(), code = function (n) { return vind(r, n).waar.map(function (w) { return w.code; }).join(','); };
  assert.strictEqual(code(3), 'al_door'); assert.strictEqual(code(5), 'facturen'); assert.strictEqual(code(6), 'dispuut'); assert.strictEqual(code(8), 'zorgmail');
  // een nummer dat op een datum lijkt telt alleen samen met het bedrag
  o.s.in(11, 'w@waarnemer.example', 'Waarneming 15 dec', 6); o.s.in(12, 'w@waarnemer.example', 'Waarneming 16 dec', 6);
  o.s.stukken[id(11)] = [['w.pdf', PDF_IN.replace('LV-2026-0815', '20261225')]]; o.s.stukken[id(12)] = [['w.pdf', PDF_IN.replace('LV-2026-0815', '20261225').replace('121,00', '130,00')]];
  o.fdb.exec("INSERT INTO document VALUES ('d2', 'y'); INSERT INTO factuur VALUES ('20261225', 12100, 'concept_klaar', 'W', '', 'd2', 'groenhouten', NULL)");
  o.s.nu += 120000; await o.lees(); const r2 = o.m.ronde();
  assert.deepStrictEqual([11, 12].map(function (n) { return vind(r2, n).waar.map(function (w) { return w.code; }).join(','); }), ['facturen', '']);
  for (const n of [3, 5, 6, 8, 9]) assert.strictEqual(vind(r, n).aan, false, 'vinkje uit ' + n);
  assert.strictEqual(vind(r, 9).ouder, true); assert.strictEqual(vind(r, 8).kan, false);
  // David hangt de pdf aan de mail met de toegangscode en stuurt die door: de ZorgMail-melding is dan klaar
  o.s.uit(10, id(99), 'verkoop', 'Fwd: ZorgMail Secure e-mail - Uw toegangscode', 1); o.m.oogst();
  assert.strictEqual(vind(o.m.ronde(), 8), undefined);
});

test('hoort hier niet: weg en terug; niets verdwijnt', async function () {
  const o = opzet(); o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
  assert.strictEqual(o.m.overslaan(id(1), true).status, 200);
  assert.strictEqual(o.m.ronde().lijst.length, 0); assert.strictEqual(o.m.ronde().weg.length, 1);
  o.m.overslaan(id(1), false); assert.strictEqual(o.m.ronde().lijst.length, 1);
  assert.strictEqual(o.m.overslaan(id(5), true).status, 404);
});

test('versturen UIT: zonder registerrij, met rij uit, onleesbaar register of zonder workflow gaat er niets', async function () {
  for (const [rij, wf, stuk] of [[null, true, false], [{ id: R.REGISTER_RIJ, status: 'uit' }, true, false], [{ id: 'iets-anders', status: 'aan' }, true, false], [AAN, false, false], [AAN, true, true]]) {
    const o = opzet({ rij, wf }); o.s.regStuk = stuk; o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
    const r = o.m.ronde(); assert.strictEqual(r.versturen.aan, false);
    const u = o.m.stuur([regel(r.lijst[0])], 'x'); assert.strictEqual(u.status, 409); assert.strictEqual(u.j.uit, true);
    o.s.nu += 3600000; await o.m.verzendTik();
    assert.strictEqual(o.s.calls.length, 0); assert.strictEqual(o.m._db().prepare('SELECT count(*) n FROM verzending').get().n, 0);
  }
});

test('versturen: bedenktijd, dubbel klikken = één, juiste stukken en geen adres in de aanroep; daarna uit de lijst', async function () {
  const o = opzet({ rij: AAN });
  o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN], ['verslag patient.pdf', 'Een heel ander document zonder bedrag, gewoon een lang verslag van een gesprek.']]; await o.lees();
  const x = o.m.ronde().lijst[0];
  assert.deepStrictEqual(x.stukken.map(function (y) { return y.kies; }), [true, false], 'een stuk dat geen factuur is gaat niet vanzelf mee');
  const a = o.m.stuur([regel(x)], 'e1'), b = o.m.stuur([regel(x)], 'e2');
  assert.deepStrictEqual([a.j.gezet, b.j.gezet, b.j.al], [1, 0, 1]);
  await o.m.verzendTik(); assert.strictEqual(o.s.calls.length, 0, 'binnen de bedenktijd niets');
  o.s.nu += R.BEDENK_MS + 1000;
  await Promise.all([o.m.verzendTik(), o.m.verzendTik()]); await o.m.verzendTik();
  assert.strictEqual(o.s.calls.length, 1);
  const c = o.s.calls[0], b64 = Buffer.from('%PDF-1.4 ' + PDF_IN).toString('base64');
  assert.deepStrictEqual([c.doel, c.gmail_id, c.sha256_b64], ['inkoop', id(1), [crypto.createHash('sha256').update(b64).digest('hex')]]);
  assert.doesNotMatch(JSON.stringify(c), /@/, 'geen adres vanuit de pod');
  assert.strictEqual(o.m.ronde().lijst.length, 0);
  assert.strictEqual(o.m.stuur([regel(x)], 'e1').j.al, 1);
});

test('terugdraaien binnen de bedenktijd; daarna te laat', async function () {
  const o = opzet({ rij: AAN }); o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
  o.m.stuur([regel(o.m.ronde().lijst[0])], 'e'); assert.strictEqual(o.m.terug([id(1)]).j.terug, 1);
  o.s.nu += 3600000; await o.m.verzendTik(); assert.strictEqual(o.s.calls.length, 0);
  o.m.stuur([regel(o.m.ronde().lijst[0])], 'e'); o.s.nu += 3600000; await o.m.verzendTik();
  assert.strictEqual(o.s.calls.length, 1); assert.strictEqual(o.m.terug([id(1)]).j.te_laat, 1);
});

test('nieuwe waarschuwing, intussen met de hand doorgestuurd, onbekend id of te veel: niets weg', async function () {
  const o = opzet({ rij: AAN });
  o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); o.s.in(2, 'b@twee.example', 'Factuur 555123', 3);
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['b.pdf', PDF_IN.replace('LV-2026-0815', '555123')]]; await o.lees();
  const l = o.m.ronde().lijst.map(function (x) { return regel(x); });
  o.fdb.exec("INSERT INTO document VALUES ('d1', 'x'); INSERT INTO factuur VALUES ('LV-2026-0815', 12100, 'verstuurd', 'X', '', 'd1', 'groenhouten', NULL)");
  const u = o.m.stuur(l, 'e'); assert.strictEqual(u.status, 409); assert.match(u.j.fout, /nieuwe waarschuwing/);
  assert.strictEqual(o.m._db().prepare('SELECT count(*) n FROM verzending').get().n, 0, 'alles of niets');
  assert.strictEqual(o.m.stuur([{ id: id(77), doel: 'inkoop', kies: [0] }], 'e').status, 400);
  assert.strictEqual(o.m.stuur([Object.assign({}, l[0], { doel: 'iemand@elders.example' })], 'e').status, 400);
  // na klikken, vóór het versturen, stuurt David hem zelf door
  const y = o.m.ronde().lijst.find(function (x) { return x.id === id(2); }); assert.strictEqual(o.m.stuur([regel(y)], 'e').j.gezet, 1);
  o.s.uit(3, id(2), 'inkoop', 'Fwd: Factuur 555123', 0); o.s.nu += 3600000; await o.m.verzendTik();
  assert.strictEqual(o.s.calls.length, 0); assert.strictEqual(o.m._db().prepare('SELECT status FROM verzending').get().status, 'al_doorgestuurd');
  // logboek onleesbaar: niet versturen
  o.s.logStuk = true; assert.throws(function () { o.m.stuur([regel(y)], 'e'); });
});

test('onduidelijk antwoord of herstart halverwege = onzeker, nooit vanzelf opnieuw; duidelijke weigering = mislukt en mag opnieuw', async function () {
  for (const [antw, status] of [[function () { throw new Error('timeout'); }, 'onzeker'], [function () { return { status: 502, j: null }; }, 'onzeker'], [function () { return { status: 200, j: { uitkomst: 'verstuurd' } }; }, 'onzeker'], [function () { return { status: 200, j: { uitkomst: 'mislukt', fout: 'stuk gewijzigd' } }; }, 'mislukt']]) {
    const o = opzet({ rij: AAN }); o.s.antwoord = antw; o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
    const x = regel(o.m.ronde().lijst[0]); o.m.stuur([x], 'e'); o.s.nu += 3600000; await o.m.verzendTik(); await o.m.verzendTik();
    assert.strictEqual(o.s.calls.length, 1); assert.strictEqual(o.m._db().prepare('SELECT status FROM verzending').get().status, status);
    assert.strictEqual(o.m.stuur([x], 'e').j.gezet, status === 'mislukt' ? 1 : 0);
  }
  const o = opzet({ rij: AAN }); o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
  o.m.stuur([regel(o.m.ronde().lijst[0])], 'e'); o.m._db().prepare("UPDATE verzending SET status = 'bezig', claim_tijd = ?").run(new Date(o.s.nu).toISOString());
  o.s.nu += 3600000; await o.m.verzendTik(); assert.strictEqual(o.s.calls.length, 0); assert.strictEqual(o.m._db().prepare('SELECT status FROM verzending').get().status, 'onzeker');
});

test('uitzetten tijdens de bedenktijd: rijen blijven wachten, niets weg', async function () {
  const o = opzet({ rij: AAN }); o.s.in(1, 'a@leverancier.example', 'Factuur 123456', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees();
  o.m.stuur([regel(o.m.ronde().lijst[0])], 'e'); o.s.rij = null; o.s.nu += 3600000; await o.m.verzendTik();
  assert.strictEqual(o.s.calls.length, 0); assert.strictEqual(o.m.terug([id(1)]).j.terug, 1);
  // een dag later weer aan: een oude klik wordt niet alsnog uitgevoerd
  o.s.rij = AAN; o.m.stuur([regel(o.m.ronde().lijst[0])], 'e'); o.s.nu += 2 * 86400000; await o.m.verzendTik(); assert.strictEqual(o.s.calls.length, 0);
});

test('luikstoring: rustig, een uur wachten, nooit een rij aan zonder gelezen stuk', async function () {
  const o = opzet(); o.s.luikStuk = true; for (let i = 1; i < 6; i++) o.s.in(i, 'a@leverancier.example', 'Factuur 12345' + i, i);
  await o.m.tik(); assert.strictEqual(o.s.bijlageCalls, 1, 'stopt bij de eerste fout');
  await o.m.tik(); await o.m.tik(); await o.m.tik(); await o.m.tik(); await o.m.tik(); await o.m.tik(); assert.strictEqual(o.s.bijlageCalls, 5, 'per mail één poging per uur');
  assert.ok(o.m.ronde().lijst.every(function (x) { return !x.aan && !x.kan; }));
});

test('betaald: alleen bij hard bewijs', function () {
  const tx = function (d, c, n, o) { return { boekdatum: d, bedrag_centen: -c, tegenpartij_naam: n, omschrijving: o, kenmerk: null }; };
  const d = { nummers: ['LV20260815'], bedragen: [12100], namen: ['leverancier'], tijd: '2026-12-01T10:00:00Z' };
  assert.strictEqual(R.betaaldUit(d, [tx('2026-12-10', 12100, 'Leverancier Voorbeeld', 'LV-2026-0815')]).via, 'nummer');
  assert.strictEqual(R.betaaldUit(d, [tx('2026-12-10', 9900, 'Heel iemand anders', 'LV-2026-0815')]), null, 'nummer alleen is geen bewijs');
  assert.strictEqual(R.betaaldUit(d, [tx('2026-12-10', 12100, 'Leverancier Voorbeeld', 'zonder nummer')]).via, 'bedrag');
  assert.strictEqual(R.betaaldUit(d, [tx('2026-12-10', 12100, 'Heel iemand anders', 'iets')]), null, 'bedrag alleen is geen bewijs');
  assert.strictEqual(R.betaaldUit(d, [tx('2026-11-29', 12100, 'Leverancier Voorbeeld', 'vorige maand')]), null, 'van vóór de mail');
  assert.strictEqual(R.betaaldUit(d, [tx('2026-12-10', 12100, 'Leverancier Voorbeeld', 'a'), tx('2026-12-11', 12100, 'Leverancier Voorbeeld', 'b')]), null, 'twee kandidaten');
  assert.strictEqual(R.betaaldUit(Object.assign({}, d, { namen: [], los: ['wibra'] }), [tx('2026-12-10', 12100, 'Iemand', 'bonnetje Wibra')]).via, 'bedrag');
  assert.strictEqual(R.betaaldUit(Object.assign({}, d, { namen: [], los: ['wibra'] }), [tx('2026-12-10', 9900, 'Iemand', 'LV-2026-0815 Wibra')]), null, 'nummer + los woord met een ander bedrag is geen bewijs');
  assert.strictEqual(R.betaaldUit(d, []), null);
  assert.strictEqual(R.bewijsNummer('20261221'), null); assert.strictEqual(R.bewijsNummer('2026'), null);
});

test('paneelfeiten: betaald en geen document, per postvak; één luik-lezing per bericht', async function () {
  const o = opzet();
  const b = o.s.in(1, 'praktijkmanager@hapleusden.nl', 'FW: Service rapport', 5, { bijlagen: [] });
  o.s.mails[b.gmail_id] = 'Zie bijlage.\nGroet';
  assert.deepStrictEqual([o.m.feiten('doktersmaten', b.draad).bezig, o.m.feiten('doktersmaten', b.draad).geen_document], [true, false]);
  await new Promise(function (r) { setTimeout(r, 20); });
  assert.strictEqual(o.m.feiten('doktersmaten', b.draad).geen_document, true);
  // zelfde draad-id in privé: andere mail, eigen antwoord
  o.s.log.push(Object.assign({}, b, { pv: 'gmail:david', bijlagen: ['application/pdf'], onderwerp: 'Iets anders' }));
  o.m.feiten('prive', b.draad); await new Promise(function (r) { setTimeout(r, 20); });
  assert.strictEqual(o.m.feiten('prive', b.draad).geen_document, false); assert.strictEqual(o.m.feiten('doktersmaten', b.draad).geen_document, true);
  assert.strictEqual(R.verwijstNaarBijlage('Vraag', 'Kun je dit bekijken?'), false);
  assert.strictEqual(R.verwijstNaarBijlage('Re: x', 'Er zit geen bijlage bij!'), false);
  assert.strictEqual(R.verwijstNaarBijlage('Re: x', 'Dank!\nOp ma 1 dec 2026 om 10:00 schreef Jan <j@x.example>:\n> zie bijlage'), false);
});

test('betaald in een draad: een oudere betaalde factuur zegt niets over de nieuwe; factuurgegevens alleen uit het eigen postvak', async function () {
  const o = opzet(); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 24 * 20); o.s.in(2, 'a@leverancier.example', 'Factuur LV-2026-0999', 24 * 2, { draad: id(1) });
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['b.pdf', PDF_IN.replace('0815', '0999').replace('121,00', '99,00')]]; await o.lees();
  o.fdb.exec("INSERT INTO bank_transactie VALUES ('2026-12-05', -12100, 'Leverancier Voorbeeld', 'LV-2026-0815', NULL, NULL)");
  assert.strictEqual(o.m.feiten('doktersmaten', id(1)).betaald, null);
  o.fdb.exec("INSERT INTO bank_transactie VALUES ('2026-12-20', -9900, 'Leverancier Voorbeeld', 'LV-2026-0999', NULL, NULL)");
  assert.match(o.m.feiten('doktersmaten', id(1)).betaald.tekst, /Betaald op 20 december: € 99,00/);
  // zelfde bericht-id in het privé-verzamelpostvak: telt niet voor Doktersmaten
  const q = opzet(); q.s.in(5, 'x@y.example', 'hallo', 48);
  q.fdb.exec(`INSERT INTO bericht VALUES ('m', NULL, '${id(5)}', 'b2'); INSERT INTO factuur VALUES ('QQ-12345', 5000, 'verstuurd', 'Zebra', '', 'd', 'tolgaarde', 'm'); INSERT INTO bank_transactie VALUES ('2026-12-20', -5000, 'Zebra', 'QQ-12345', NULL, NULL)`);
  assert.strictEqual(q.m.feiten('doktersmaten', id(5)).betaald, null);
});

test('bekende doorsturingen: alleen van vóór de klik of van een ander stuk; een nieuwe in hetzelfde gesprek houdt het tegen', async function () {
  const o = opzet({ rij: AAN });
  o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 50); o.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur LV-2026-0815', 40); o.s.in(3, 'a@leverancier.example', 'Factuur LV-2026-0999', 30, { draad: id(1) });
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(3)] = [['c.pdf', PDF_IN.replace('0815', '0999')]]; await o.lees();
  o.m.stuur([regel(vind(o.m.ronde(), 3))], 'e'); o.s.nu += 3600000; await o.m.verzendTik();
  assert.deepStrictEqual(o.s.calls.map(function (c) { return c.bekend; }), [[id(2)]]);
  // twee open stukken A en B in één gesprek; David klikt A en stuurt tijdens de bedenktijd zelf A door (het logboek rekent die bij B)
  const p = opzet({ rij: AAN }); p.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 50); p.s.in(3, 'a@leverancier.example', 'Factuur LV-2026-0999', 30, { draad: id(1) });
  p.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; p.s.stukken[id(3)] = [['c.pdf', PDF_IN.replace('0815', '0999')]]; await p.lees();
  p.m.stuur([regel(vind(p.m.ronde(), 1))], 'e'); p.s.uit(4, id(1), 'inkoop', 'Fwd: Factuur', -0.05); p.s.nu += 3600000; await p.m.verzendTik();
  assert.strictEqual(p.s.calls.length, 0);
});

test('in de bedenktijd via Facturen of een ander gesprek verwerkt: niet verstuurd, terug in de lijst met de reden', async function () {
  const o = opzet({ rij: AAN }); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); o.s.in(2, 'info@hapleusden.nl', 'FW: Factuur LV-2026-0815 van Leverancier B.V.', 2);
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['a.pdf', PDF_IN]]; await o.lees();
  const r = o.m.ronde(); assert.strictEqual(vind(r, 2).waar[0].code, 'dubbel');
  o.m.stuur([regel(vind(r, 1)), regel(vind(r, 2))], 'e'); o.s.nu += 3600000; await o.m.verzendTik();
  assert.strictEqual(o.s.calls.length, 1, 'de tweede kopie wordt tegengehouden zodra de eerste weg is');
  assert.match(vind(o.m.ronde(), 2).waar[0].tekst, /al naar inkoop/);
  const p = opzet({ rij: AAN }); p.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); p.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await p.lees();
  p.m.stuur([regel(p.m.ronde().lijst[0])], 'e');
  p.fdb.exec("INSERT INTO document VALUES ('d1', 'x'); INSERT INTO factuur VALUES ('LV-2026-0815', 12100, 'verstuurd', 'X', '', 'd1', 'groenhouten', NULL)");
  p.s.nu += 3600000; await p.m.verzendTik(); assert.strictEqual(p.s.calls.length, 0); assert.strictEqual(p.m.ronde().lijst.length, 1);
});

test('opdracht.sqlite: zelfde draad-id in twee postvakken = twee opdrachten; oude tabel wordt omgezet met behoud van rijen', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opd-')), oud = new DatabaseSync(path.join(dir, 'opdracht.sqlite'));
  oud.exec(`CREATE TABLE opdracht (id INTEGER PRIMARY KEY, soort TEXT NOT NULL, thread_id TEXT NOT NULL, gmail_id TEXT NOT NULL, bericht TEXT, status TEXT NOT NULL DEFAULT 'wacht',
    pogingen INTEGER NOT NULL DEFAULT 0, job_id TEXT, waarschuw INTEGER NOT NULL DEFAULT 0, gezien TEXT NOT NULL, gestart TEXT, klaar TEXT, reden TEXT, UNIQUE (soort, gmail_id));
    INSERT INTO opdracht (id, soort, thread_id, gmail_id, status, gezien, klaar) VALUES (7, 'todo', '${id(1)}', '${id(1)}', 'klaar', '2026-12-20T10:00:00Z', '2026-12-20T10:05:00Z')`);
  oud.close();
  const starts = [], stand = {}, uit = {};
  const g = GO.maak({ dir, io: { aan: function () { return true; }, grondwet: function () { return 'GRONDWET '.repeat(40); }, jev: function () { return null; }, conceptNa: function (d, s, pv) { return pv === 'doktersmaten'; },
    berichten: function (d, pv) { return [{ gmail_id: id(1), ontvangen: uur(1), afzender: 'a@b.example', bijlagen: [] }]; }, uitkomst: function (j) { return uit[j] || null; },
    agentStand: function (j) { return stand[j] || 'loopt'; }, startAgent: async function (p, l) { const j = crypto.randomBytes(8).toString('hex'); starts.push({ p, l, j }); return { ok: true, job_id: j }; } } });
  assert.strictEqual(g.stand(id(1))[0].status, 'klaar'); assert.strictEqual(g.stand(id(1), 'doktersmaten').length, 0);
  await g.knop({ soort: 'antwoord', draad: id(1), gmail_id: id(1), bericht: id(1) });
  await g.knop({ soort: 'antwoord', draad: id(1), gmail_id: id(1), bericht: id(1), postvak: 'doktersmaten' });
  assert.strictEqual(starts.length, 2, 'per postvak een eigen opdracht');
  assert.match(starts[0].p, /privé-Gmail/); assert.match(starts[1].p, /"account": "doktersmaten"/); assert.match(starts[1].p, /authuser=doktersmaten@hapleusden\.nl/); assert.match(starts[1].p, new RegExp('bericht ' + id(1)));
  assert.doesNotMatch(starts[1].p, /mail_gesprek met de thread_id/);
  uit[starts[1].j] = 'Concept staat klaar.'; stand[starts[1].j] = 'klaar'; g.afloop();
  assert.strictEqual(g.stand(id(1), 'doktersmaten')[0].status, 'concept'); assert.strictEqual(g.stand(id(1), 'doktersmaten')[0].uitkomst, 'Concept staat klaar.');
  assert.strictEqual(g.stand(id(1)).find(function (x) { return x.soort === 'antwoord'; }).status, 'loopt');
  assert.strictEqual(g.conceptKlaar().length, 0, 'Doktersmaten nooit naar MailMans CONCEPT_KLAAR (privé)');
  assert.strictEqual((await g.knop({ soort: 'antwoord', draad: id(1), gmail_id: id(1), postvak: 'elders' })).status, 400);
});

// ── wv4947: gecombineerde handelingen (labels, archief, versturen) ──
const RUIM = Object.assign({}, AAN, { ruim: ['labels'] });
// nep-Gmail: per bericht de sleutels; label_stand leest, label_zet past toe. s.lab.fout = 'mislukt' | 'later' | 'weg' (time-out), s.lab.na = haak vóór het antwoord
function metLabels(o, begin) {
  const s = o.s, door = s.antwoord; s.lab = { ber: begin, n: { label_stand: 0, label_zet: 0 }, zet: [] };
  s.antwoord = function (b) {
    if (!/^label_/.test(b.opdracht)) { s.verstuurd = (s.verstuurd || 0) + 1; return (s.doorAntwoord || door)(b); }
    s.lab.n[b.opdracht]++; const f = s.lab.fout && s.lab.fout[b.opdracht];
    if (f === 'weg') throw new Error('timeout'); if (f) return { status: 200, j: { uitkomst: f, fout: 'het label "FACTUREN/NOG BETALEN" bestaat niet (meer) in Doktersmaten' } };
    if (b.opdracht === 'label_stand') return { status: 200, j: { uitkomst: 'stand', berichten: Object.keys(s.lab.ber).map(function (k) { return { id: k, heeft: s.lab.ber[k].slice() }; }) } };
    s.lab.zet.push(b.wijzig); for (const w of b.wijzig) s.lab.ber[w.id] = s.lab.ber[w.id].filter(function (k) { return !w.eraf.includes(k); }).concat(w.erbij.filter(function (k) { return !s.lab.ber[w.id].includes(k); }));
    if (s.lab.na) { const g = s.lab.na; s.lab.na = null; g(); }
    return { status: 200, j: { uitkomst: 'gezet' } };
  };
  return s.lab;
}
const even = function () { return new Promise(function (r) { setTimeout(r, 15); }); };
const heeft = function (o, n) { return o.s.lab.ber[id(n)].slice().sort().join(','); };
async function een(rij) { const o = opzet({ rij: rij || RUIM }); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await o.lees(); metLabels(o, { [id(1)]: ['inbox', 'facturen'] }); return o; }
const met = function (o, h, n) { return Object.assign(regel(vind(o.m.ronde(), n || 1)), { handeling: h }); };
const vst = function (o) { return o.m._db().prepare('SELECT status, fout FROM verzending ORDER BY id DESC LIMIT 1').get(); };
const hst = function (o) { return o.m._db().prepare('SELECT status, fout FROM handeling ORDER BY id DESC LIMIT 1').get(); };

test('handeling nog betalen en betaald: labels meteen, versturen na de bedenktijd; daarna Nu betaald zonder opnieuw te sturen', async function () {
  for (const [h, na] of [['nog_betalen', 'inbox,maatschap,nog_betalen'], ['betaald', 'betaald,maatschap']]) {
    const o = await een(); const u = o.m.stuur([met(o, h)], 'e'); assert.deepStrictEqual([u.status, u.j.gezet], [200, 1]);
    assert.strictEqual(o.m.stuur([Object.assign({ id: id(1), doel: 'inkoop', kies: [0], gezien: [] }, { handeling: h })], 'e2').j.al, 1, 'dubbel klikken = één');
    await even(); assert.strictEqual(heeft(o, 1), na); assert.strictEqual(o.s.verstuurd || 0, 0, 'binnen de bedenktijd niets naar Exact');
    const w = o.m.draadRegel(id(1)).hoofd; assert.deepStrictEqual([w.stand, w.terug, w.handeling.soort, w.handeling.status], ['wacht', true, h, 'gezet']);
    o.s.nu += R.BEDENK_MS + 1000; await o.m.verzendTik(); await o.m.verzendTik(); await o.m.labelTik();
    assert.strictEqual(o.s.verstuurd, 1); assert.strictEqual(vst(o).status, 'verstuurd'); assert.strictEqual(heeft(o, 1), na);
    if (h === 'nog_betalen') {
      o.s.nu += 3600000; o.m.draadRegel(id(1)); await even();
      const v = o.m.draadRegel(id(1)).hoofd; assert.strictEqual(v.stand, 'weg'); assert.deepStrictEqual(v.labels, { nog_betalen: true, betaald: false, inbox: true });
      assert.strictEqual(o.m.stuur([{ id: id(1), alleen_label: true, handeling: 'betaald' }], 'e').j.gelabeld, 1); await even();
      assert.strictEqual(heeft(o, 1), 'betaald,maatschap'); assert.strictEqual(o.s.verstuurd, 1, 'niet opnieuw verstuurd');
      assert.strictEqual(o.m.terug([id(1)]).j.terug, 1); await even(); assert.strictEqual(heeft(o, 1), na, 'Nu betaald teruggedraaid');
      o.m.stuur([{ id: id(1), alleen_label: true, handeling: 'betaald' }], 'e'); await even(); o.s.nu += R.BEDENK_MS + 1000; assert.strictEqual(o.m.terug([id(1)]).j.te_laat, 1);
    }
  }
});

test('terugdraaien zet labels en inbox terug zoals ze waren, ook midden in de labelstap; wat David zelf zette blijft', async function () {
  const o = await een(); o.m.stuur([met(o, 'betaald')], 'e'); await even();
  o.s.lab.ber[id(1)].push('nog_betalen');   // David zet intussen zelf iets
  assert.strictEqual(o.m.terug([id(1)]).j.terug, 1); await even(); assert.strictEqual(heeft(o, 1), 'facturen,inbox,nog_betalen');
  assert.strictEqual(hst(o).status, 'terug'); o.s.nu += 3600000; await o.m.verzendTik(); assert.strictEqual(o.s.verstuurd || 0, 0); assert.strictEqual(o.m.ronde().let_op.length, 0, 'eigen terugdraaien is geen melding');
  const p = await een(); p.s.lab.na = function () { p.m.terug([id(1)]); }; p.m.stuur([met(p, 'betaald')], 'e'); await even(); await even();
  assert.strictEqual(heeft(p, 1), 'facturen,inbox'); assert.strictEqual(hst(p).status, 'terug');
  // zolang het terugzetten loopt kan er niets nieuws beginnen (anders ging hij weg zonder labels)
  const q = await een(); q.m.stuur([met(q, 'betaald')], 'e'); await even(); q.s.lab.fout = { label_zet: 'weg' }; q.m.terug([id(1)]); await even();
  assert.strictEqual(q.m.stuur([met(q, 'betaald')], 'e').status, 409); q.s.lab.fout = null; q.s.nu += 120000; await q.m.labelTik(); assert.strictEqual(heeft(q, 1), 'facturen,inbox');
  assert.strictEqual(q.m.stuur([met(q, 'betaald')], 'e').j.gezet, 1);
});

test('mislukt, onzeker of tegengehouden: mail terug in de inbox, labels terug, bovenaan de ronde tot Gezien', async function () {
  for (const [antw, status] of [[function () { throw new Error('timeout'); }, 'onzeker'], [function () { return { status: 200, j: { uitkomst: 'mislukt', fout: 'stuk gewijzigd' } }; }, 'mislukt']]) {
    const o = await een(); o.s.lab.ber[id(1)] = ['facturen']; o.s.doorAntwoord = antw;   // stond al niet meer in de inbox
    o.m.stuur([met(o, 'betaald')], 'e'); await even(); o.s.nu += 3600000; await o.m.verzendTik(); await o.m.labelTik();
    assert.strictEqual(vst(o).status, status); assert.strictEqual(heeft(o, 1), 'facturen,inbox');
    const r = o.m.ronde(); assert.strictEqual(r.let_op.length, 1); assert.match(r.let_op[0].tekst, status === 'onzeker' ? /Kijk in Verzonden/ : /stuk gewijzigd/);
    assert.strictEqual(r.lijst.length, status === 'mislukt' ? 1 : 0); if (status === 'onzeker') assert.strictEqual(o.m.aantal(), 1);
    assert.strictEqual(o.m.gezien(id(1)).status, 200); assert.strictEqual(o.m.ronde().let_op.length, 0);
    await o.m.verzendTik(); assert.strictEqual(o.s.verstuurd, 1, 'nooit vanzelf opnieuw');
  }
  // onzeker, maar het logboek toont hem in Verzonden: de melding verdwijnt vanzelf
  const p = await een(); p.s.doorAntwoord = function () { throw new Error('timeout'); }; p.m.stuur([met(p, 'betaald')], 'e'); await even(); p.s.nu += 3600000; await p.m.verzendTik();
  p.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur LV-2026-0815', -0.9); p.m.oogst(); assert.strictEqual(p.m.ronde().let_op.length, 0);
  // in de bedenktijd via Facturen verstuurd: tegengehouden, alles terug
  const q = await een(); q.m.stuur([met(q, 'betaald')], 'e'); await even();
  q.fdb.exec("INSERT INTO document VALUES ('d1', 'x'); INSERT INTO factuur VALUES ('LV-2026-0815', 12100, 'verstuurd', 'X', '', 'd1', 'groenhouten', NULL)");
  q.s.nu += 3600000; await q.m.verzendTik(); await q.m.labelTik(); assert.strictEqual(q.s.verstuurd || 0, 0); assert.strictEqual(heeft(q, 1), 'facturen,inbox'); assert.match(q.m.ronde().let_op[0].tekst, /Niet verstuurd: Deze factuur is al via Facturen/);
});

test('label ontbreekt of Gmail antwoordt niet: niets naar Exact', async function () {
  const o = await een(); o.s.lab.fout = { label_stand: 'mislukt' }; o.m.stuur([met(o, 'nog_betalen')], 'e'); await even();
  assert.deepStrictEqual([vst(o).status, hst(o).status, heeft(o, 1)], ['teruggedraaid', 'mislukt', 'facturen,inbox']); assert.match(o.m.ronde().let_op[0].tekst, /NOG BETALEN" bestaat niet/);
  o.s.nu += 3600000; await o.m.verzendTik(); assert.strictEqual(o.s.verstuurd || 0, 0);
  const p = await een(); p.s.lab.fout = { label_stand: 'weg' }; p.m.stuur([met(p, 'nog_betalen')], 'e'); await even();
  for (let i = 0; i < 30; i++) { p.s.nu += 60001; await p.m.verzendTik(); await p.m.labelTik(); }
  assert.strictEqual(p.s.verstuurd || 0, 0); assert.strictEqual(vst(p).status, 'teruggedraaid'); assert.ok(p.s.lab.n.label_stand <= 5);
  // zetten halverwege onduidelijk: opnieuw (herhaalbaar), en dan pas versturen
  const q = await een(); q.s.lab.fout = { label_zet: 'weg' }; q.m.stuur([met(q, 'nog_betalen')], 'e'); await even(); q.s.nu += R.BEDENK_MS + 1000; await q.m.verzendTik(); assert.strictEqual(q.s.verstuurd || 0, 0, 'zonder labels gaat hij niet weg');
  q.s.lab.fout = null; await q.m.labelTik(); await q.m.verzendTik(); assert.strictEqual(q.s.verstuurd, 1); assert.strictEqual(q.s.lab.n.label_stand, 1);
});

test('labels alleen met ruim in de registerrij; alleen_label verstuurt nooit en een verstuurknop labelt nooit stil', async function () {
  const o = await een(AAN); assert.strictEqual(o.m.stuur([met(o, 'betaald')], 'e').status, 409); assert.strictEqual(o.s.calls.length, 0); assert.strictEqual(o.m.ronde().versturen.labels, false);
  const p = await een(); assert.strictEqual(p.m.stuur([{ id: id(1), alleen_label: true, handeling: 'betaald' }], 'e').status, 409, 'nog niet bij Exact');
  for (const y of [{ handeling: 'weggooien' }, { handeling: 'constructor' }, { alleen_label: true }]) assert.strictEqual(p.m.stuur([Object.assign(regel(vind(p.m.ronde(), 1)), y)], 'e').status, 400);
  const x = met(p, 'betaald'); p.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur LV-2026-0815', 0); assert.strictEqual(p.m.stuur([x], 'e').status, 409); await even(); assert.strictEqual(p.s.calls.length, 0);
  // uitgezet tijdens de bedenktijd: terugzetten mag nog
  const q = await een(); q.m.stuur([met(q, 'betaald')], 'e'); await even(); q.s.rij = null; q.m.terug([id(1)]); await even(); assert.strictEqual(heeft(q, 1), 'facturen,inbox');
});

test('herstart: halve labelstap en halve verzending komen goed uit de twee tabellen', async function () {
  const o = await een(); o.m.stuur([met(o, 'betaald')], 'e'); await even();
  o.m._db().prepare("UPDATE verzending SET status = 'bezig', claim_tijd = ?").run(new Date(o.s.nu).toISOString()); o.s.nu += 3600000;
  await o.m.verzendTik(); await o.m.labelTik(); assert.strictEqual(vst(o).status, 'onzeker'); assert.strictEqual(heeft(o, 1), 'facturen,inbox');
});

test('gesprek met twee facturen: de andere houdt zijn labels en blijft in de inbox; een herinnering met dezelfde factuur gaat mee', async function () {
  const o = opzet({ rij: RUIM }); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 9); o.s.in(2, 'a@leverancier.example', 'Factuur LV-2026-0999', 5, { draad: id(1) }); o.s.in(3, 'a@leverancier.example', 'Herinnering factuur LV-2026-0815', 3, { draad: id(1) });
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(3)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['b.pdf', PDF_IN.replace('0815', '0999')]]; await o.lees();
  o.s.log.push({ gmail_id: id(50), draad: id(1), ontvangen: uur(2), afzender: 'a@leverancier.example', aan: [], onderwerp: 'Re: Factuur', bijlagen: [], labels: ['INBOX'], uit: false, concept: false, stroom: 'info' });
  metLabels(o, { [id(1)]: ['inbox', 'facturen'], [id(2)]: ['inbox', 'facturen'], [id(3)]: ['inbox'], [id(50)]: ['inbox'] });
  assert.strictEqual(o.m.draadRegel(id(1)).hoofd.andere, 2);
  o.m.stuur([met(o, 'betaald')], 'e'); await even();
  assert.deepStrictEqual([1, 2, 3, 50].map(function (n) { return heeft(o, n); }), ['betaald,maatschap', 'facturen,inbox', 'betaald,maatschap', 'inbox']);
  // dezelfde factuur in een andere mail van dit gesprek: niet tegelijk (ze zouden elkaars labels raken); de andere factuur mag wel
  const nog = o.m.stuur([met(o, 'nog_betalen', 3)], 'e'); assert.strictEqual(nog.status, 409); assert.match(nog.j.fout, /zelfde factuur/);
  assert.strictEqual(o.m.stuur([met(o, 'nog_betalen', 2)], 'e').j.gezet, 1); await even(); assert.strictEqual(heeft(o, 2), 'inbox,maatschap,nog_betalen'); assert.strictEqual(heeft(o, 1), 'betaald,maatschap');
  // één factuur: een gewoon antwoord gaat mee, een bericht dat MailMan nog niet zag of een ongelezen stuk blijft staan
  const p = opzet({ rij: RUIM }); p.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 9); p.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; await p.lees();
  p.s.log.push({ gmail_id: id(50), draad: id(1), ontvangen: uur(2), afzender: 'a@leverancier.example', aan: [], onderwerp: 'Re: Factuur', bijlagen: [], labels: ['INBOX'], uit: false, concept: false, stroom: 'info' });
  p.s.log.push({ gmail_id: id(61), draad: id(1), ontvangen: uur(1), afzender: 'doktersmaten@hapleusden.nl', aan: [], onderwerp: 'Re: Factuur', bijlagen: ['application/pdf'], labels: [], uit: false, concept: false, stroom: 'info' });   // stuk dat de ronde niet las
  metLabels(p, { [id(1)]: ['inbox'], [id(50)]: ['inbox'], [id(60)]: ['inbox'], [id(61)]: ['inbox'] }); p.m.stuur([met(p, 'betaald')], 'e'); await even();
  assert.deepStrictEqual([1, 50, 60, 61].map(function (n) { return heeft(p, n); }), ['betaald,maatschap', 'betaald,maatschap', 'inbox', 'inbox']);
  // A, B en een verzamelmail met allebei: de verzamelmail blijft van beide handelingen vrij
  const q = opzet({ rij: RUIM }), B = PDF_IN.replace('0815', '0999'); q.s.in(1, 'a@leverancier.example', 'Factuur A', 9); q.s.in(2, 'a@leverancier.example', 'Factuur B', 8, { draad: id(1) }); q.s.in(3, 'a@leverancier.example', 'Beide', 7, { draad: id(1) });
  q.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; q.s.stukken[id(2)] = [['b.pdf', B]]; q.s.stukken[id(3)] = [['a.pdf', PDF_IN], ['b.pdf', B]]; await q.lees(); metLabels(q, { [id(1)]: ['inbox'], [id(2)]: ['inbox'], [id(3)]: ['inbox'] });
  assert.strictEqual(q.m.stuur([met(q, 'betaald', 1), met(q, 'nog_betalen', 2)], 'e').j.gezet, 2); await even(); assert.deepStrictEqual([1, 2, 3].map(function (n) { return heeft(q, n); }), ['betaald,maatschap', 'inbox,maatschap,nog_betalen', 'inbox']);
  assert.strictEqual(q.m.stuur([met(q, 'betaald', 3)], 'e').status, 409);
  p.m.terug([id(1)]); await even(); assert.deepStrictEqual([1, 50, 60].map(function (n) { return heeft(p, n); }), ['inbox', 'inbox', 'inbox']);
});

test('voorstel: incasso, voldaan of bank = betaald; anders nog betalen', async function () {
  for (const [t, u] of [['Het bedrag wordt omstreeks 28 december van uw rekening afgeschreven.', 'incasso'], ['Betaling via automatische incasso', 'incasso'], ['Wij schrijven € 12,00 van uw rekening af', 'incasso'], ['U kunt ook betalen via automatische incasso.', ''], ['Indien u reeds betaald heeft, kunt u dit negeren.', ''], ['Deze factuur is voldaan.', 'voldaan'],
    ['Reeds voldaan', 'voldaan'], ['Totaal te incasseren bedrag: € 1.200,00', 'incasso'], ['Bij niet tijdig betalen volgen incassokosten.', ''], ['Gelieve binnen 30 dagen te betalen', ''], ['De automatische incasso is mislukt.', '']]) assert.strictEqual(R.betaalwijs(t), u, t);
  const o = opzet(); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 72); o.s.in(2, 'b@twee.example', 'Factuur 555123', 5); o.s.in(3, 'c@drie.example', 'Factuur 555124', 5);
  o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['b.pdf', PDF_IN.replace('LV-2026-0815', '555123') + '\n\nWordt automatisch afgeschreven.']]; o.s.stukken[id(3)] = [['c.pdf', PDF_IN.replace('LV-2026-0815', '555124').replace('121,00', '88,00')]]; await o.lees();
  o.fdb.exec("INSERT INTO bank_transactie VALUES ('2026-12-20', -12100, 'Leverancier Voorbeeld', 'LV-2026-0815', NULL, NULL)");
  assert.deepStrictEqual([1, 2, 3].map(function (n) { return vind(o.m.ronde(), n).voorstel.inkoop; }), ['betaald', 'betaald', 'nog_betalen']); assert.match(vind(o.m.ronde(), 1).voorstel.waarom, /betaald op 20 december/);
});

test('geopende mail die nog niet gelezen is: de pod leest hem meteen; een stuk zonder factuur is twijfel', async function () {
  const o = opzet(); o.s.in(1, 'a@leverancier.example', 'Factuur LV-2026-0815', 3); o.s.in(2, 'x@y.example', 'Folder', 2, { stroom: 'info' }); o.s.stukken[id(1)] = [['a.pdf', PDF_IN]]; o.s.stukken[id(2)] = [['f.pdf', 'Een folder met alleen maar vriendelijke tekst over de opening van een winkel in de buurt.']];
  assert.strictEqual(o.m.draadRegel(id(1)).hoofd.leest, true); await even(); assert.strictEqual(o.m.draadRegel(id(1)).hoofd.gelezen, true);
  assert.strictEqual(o.m.draadRegel(id(2)).hoofd, null); await o.lees(); assert.strictEqual(o.m.draadRegel(id(2)).hoofd.twijfel, true); assert.strictEqual(o.m.draadRegel(id(9)).bekend, false);
  // een stuk dat nog zonder 'bw' gelezen is wordt één keer opnieuw gelezen
  o.m._db().prepare("UPDATE bericht SET stukken = replace(stukken, ',\"bw\":\"\"', ''), lees_pogingen = 1 WHERE gmail_id = ?").run(id(1)); o.s.nu += 2 * 3600000; await o.m.tik();
  assert.match(o.m._db().prepare('SELECT stukken FROM bericht WHERE gmail_id = ?').get(id(1)).stukken, /"bw"/);
});

test('wv4944 handNaarExact: de eigen stukken van de doorsturing tellen; ander bedrag met zelfde nummer = geen treffer; verkoop telt niet', async function () {
  const o = opzet(), sha = function (t) { return crypto.createHash('sha256').update(Buffer.from('%PDF-1.4 ' + t)).digest('hex'); };
  // de leverancier stuurde alleen Word (staat dus niet in de ronde); David hing zelf een pdf aan de doorsturing
  o.s.uit(2, id(1), 'inkoop', 'Fwd: Waarneming', 20); o.s.stukken[id(2)] = [['zelf.pdf', PDF_IN]];
  o.s.uit(3, id(5), 'verkoop', 'Fwd: nota', 18); o.s.stukken[id(3)] = [['nota.pdf', PDF_IN.replace('0815', '0444')]];
  o.s.uit(4, id(6), 'inkoop', 'Fwd: heel oud', 15 * 24); o.s.stukken[id(4)] = [['oud.pdf', PDF_IN.replace('0815', '0333')]];
  o.s.uit(5, id(7), 'inkoop', 'Fwd: datumnummer', 3); o.s.stukken[id(5)] = [['d.pdf', PDF_IN.replace('LV-2026-0815', '20261220')]];
  assert.strictEqual(o.m.handNaarExact({ shas: [], nummer: 'LV-2026-0815', incl: 12100 }), null, 'nog niet gelezen = niets');
  await o.lees();
  const t = function (nummer, incl, shas) { return o.m.handNaarExact({ shas: shas || [], nummer, incl }); };
  assert.deepStrictEqual(t('LV-2026-0815', 12100), { tijd: uur(20), via: 'nummer' });
  assert.deepStrictEqual(t('lv 2026 0815', 12100), { tijd: uur(20), via: 'nummer' }, 'schrijfwijze van het nummer');
  assert.deepStrictEqual(t('20261220', 12100), { tijd: uur(3), via: 'nummer' }, 'een nummer dat op een datum lijkt telt samen met het bedrag');
  assert.deepStrictEqual(t(null, null, [sha(PDF_IN)]), { tijd: uur(20), via: 'stuk' });
  assert.strictEqual(t('LV-2026-0815', 12101), null, 'ander bedrag, zelfde nummer');
  assert.strictEqual(t('LV-2026-0815', -12100), null, 'creditnota');
  assert.strictEqual(t('LV-2026-0815', null), null, 'bedrag onbekend');
  assert.strictEqual(t('LV-2026-0816', 12100), null, 'ander nummer, zelfde bedrag');
  assert.strictEqual(t(null, 12100), null); assert.strictEqual(t('', 12100, ['x', null]), null);
  assert.strictEqual(t('LV-2026-0444', 12100), null, 'verkoop');
  assert.strictEqual(t('LV-2026-0333', 12100), null, 'ouder dan 14 dagen: niet gelezen');
  const n = o.s.bijlageCalls; await o.m.tik(); assert.strictEqual(o.s.bijlageCalls, n, 'elke doorsturing één keer gelezen');
  assert.strictEqual(o.s.calls.length, 0, 'niets verstuurd');
});

test('wv4944: luikstoring bij een doorsturing = geen treffer, een uur wachten, daarna alsnog; een databank van vóór wv4944 krijgt de kolommen', async function () {
  const o = opzet();
  o.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur', 20); o.s.stukken[id(2)] = [['a.pdf', PDF_IN]];
  o.s.luikStuk = true; await o.m.tik();
  assert.strictEqual(o.m.handNaarExact({ shas: [], nummer: 'LV-2026-0815', incl: 12100 }), null);
  const n = o.s.bijlageCalls; await o.m.tik(); assert.strictEqual(o.s.bijlageCalls, n, 'binnen het uur niet opnieuw');
  o.s.luikStuk = false; o.s.nu += 61 * 60000; await o.m.tik();
  assert.ok(o.m.handNaarExact({ shas: [], nummer: 'LV-2026-0815', incl: 12100 }));
  // het luik geeft de lijst wel, het stuk zelf niet: niet als gelezen bewaren, een uur later opnieuw; na de laatste poging klaar
  const p = opzet(), hit = function () { return p.m.handNaarExact({ shas: [], nummer: 'LV-2026-0815', incl: 12100 }); };
  p.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur', 20); p.s.stukken[id(2)] = [['a.pdf', PDF_IN]]; p.s.stukFout = true;
  await p.m.tik(); assert.strictEqual(hit(), null); assert.strictEqual(p.m._db().prepare('SELECT stukken s FROM door').get().s, null);
  p.s.stukFout = false; p.s.nu += 61 * 60000; await p.m.tik(); assert.ok(hit());
  const q = opzet(); q.s.uit(2, id(1), 'inkoop', 'Fwd: Factuur', 20); q.s.stukken[id(2)] = [['a.pdf', PDF_IN]]; q.s.stukFout = true;
  for (let i = 0; i < 10; i++) { await q.m.tik(); q.s.nu += 61 * 60000; }
  assert.deepStrictEqual(Object.assign({}, q.m._db().prepare('SELECT lees_pogingen n, stukken IS NOT NULL k FROM door').get()), { n: 8, k: 1 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronde-')), oud = new DatabaseSync(path.join(dir, 'ronde.sqlite'));
  oud.exec("CREATE TABLE door (gmail_id TEXT PRIMARY KEY, draad TEXT NOT NULL, tijd TEXT NOT NULL, doel TEXT NOT NULL, onderwerp TEXT, afzender TEXT, voor TEXT, bron TEXT NOT NULL); INSERT INTO door VALUES ('" + id(9) + "', '" + id(9) + "', '" + uur(5) + "', 'inkoop', 'x', NULL, NULL, 'set')");
  oud.close();
  const m = R.maak({ dir, nu: function () { return T0; }, io: {} });
  assert.strictEqual(m.handNaarExact({ shas: [], nummer: 'LV-2026-0815', incl: 12100 }), null);
  assert.strictEqual(m._db().prepare('SELECT lees_pogingen n, stukken s FROM door').get().n, 0);
});
