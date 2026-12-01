'use strict';
// Toetsen voor wv4466: huurfactuur RondOm 2027 elke maand zelf versturen (facturen-huur.js; staat in facturen-db.js migratie 33).
// Alles verzonnen (de repo is openbaar): adressen huurder@voorbeeld.nl en verkoop@voorbeeld.nl, testalias proef@voorbeeld.nl, PDF's van een
// paar bytes (de toets zet hun sha256 in REEKS). Raakt Gmail, de verzender, /opt/data/facturen en de vault niet.
// Draaien: bash test/facturen-huur.sh
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const H = require(path.join(ROOT, 'facturen-huur.js'));
const D = require(path.join(ROOT, 'facturen-db.js'));
const ECHT = { aan: H.HUUR.aan, cc: H.HUUR.cc, sha: H.REEKS.map((r) => r.sha256) };
H.HUUR.aan = 'huurder@voorbeeld.nl'; H.HUUR.cc = 'verkoop@voorbeeld.nl';
const PDF = new Map(H.REEKS.map((r) => [r.nummer, Buffer.from('%PDF-1.3 proef ' + r.nummer + '\n%%EOF\n', 'latin1')]));
H.REEKS.forEach((r) => { r.sha256 = crypto.createHash('sha256').update(PDF.get(r.nummer)).digest('hex'); });
const VAN = '"David Schaap" <dokterschaap@gmail.com>';

function nepIo(o) {
  o = o || {};
  const rijen = new Map(), log = { verstuur: [], concept: [], bericht: [], zoek: [] };
  const vrijgave = o.vrijgave === undefined ? { id: 1, vraag_id: 'abcd1234', bevestiging: H.BEVESTIGING, bevestigd_op: '2026-12-10T09:00:00Z', ingetrokken_op: null, reeks_hash: H.reeksHash() } : o.vrijgave;
  return {
    log, rijen,
    pdf: (n) => (o.pdf ? o.pdf(n) : PDF.get(n) || null),
    zoek: async (q) => { log.zoek.push(q); if (o.luikFout) return { mails: null, melding: 'fout' }; return { mails: o.verzonden || [] }; },
    staat: {
      lees: (t) => rijen.get(t) || null,
      open: () => [...rijen.values()].filter((r) => ['verzenden', 'concept_bezig', 'onzeker'].includes(r.status)).sort((a, b) => (a.termijn < b.termijn ? -1 : 1)),
      reserveer: (r) => { if (rijen.has(r.termijn)) return false; rijen.set(r.termijn, Object.assign({}, r)); return true; },
      zet: (t, van, v) => { const r = rijen.get(t); if (!r || r.status !== van) return false; Object.assign(r, v, { bijgewerkt_op: o.zetTijd || r.bijgewerkt_op }); return true; },
      vrijgave: () => vrijgave,
    },
    registerAan: () => (o.register === undefined ? true : o.register),
    verzenderOk: async () => (o.verzenderOk === undefined ? true : o.verzenderOk),
    verstuur: async (v) => { log.verstuur.push(v); if (o.verstuur) return o.verstuur(v); return { status: 200, j: { ok: true, message_id: 'msg-' + log.verstuur.length } }; },
    concept: async (c) => { log.concept.push(c); if (o.concept) return o.concept(c); return { ok: true, concept_id: 'r-1', bijlagen: 1 }; },
    bericht: async (t) => { log.bericht.push(t); },
  };
}
const ronde = (io, iso, x) => H.ronde(io, Object.assign({ nu: Date.parse(iso), modus: 'auto', van: VAN }, x || {}));
const FEB = '2027-02-01T09:30:00Z';   // maandag 1 februari 10:30 Amsterdam

test('reeks: twaalf nummers, 2027, verzenddagen (1 jan Nieuwjaar, 1 mei zaterdag, 1 aug zondag)', () => {
  assert.equal(H.REEKS.length, 12);
  assert.deepEqual(H.REEKS.map((r) => r.nummer), Array.from({ length: 12 }, (_, i) => 'HUUR2027' + String(i + 1).padStart(3, '0')));
  assert.deepEqual(H.REEKS.map((r) => H.verzenddag(r.termijn)), ['2027-01-04', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-03', '2027-06-01', '2027-07-01',
    '2027-08-02', '2027-09-01', '2027-10-01', '2027-11-01', '2027-12-01']);
  assert.ok(ECHT.sha.every((s) => /^[0-9a-f]{64}$/.test(s)) && new Set(ECHT.sha).size === 12);
  assert.ok(/@rondompodotherapeuten\.nl$/.test(ECHT.aan) && /@verkoop\.exactonline\.nl$/.test(ECHT.cc));
});
test('mail: vaste tekst, onderwerp begint met "Factuur HUUR2027" (verzender), geen "automatisch"', () => {
  const m = H.mail(H.REEKS[1]);
  assert.equal(m.onderwerp, 'Factuur HUUR2027002 — huur unit 2.18 (dinsdag) februari 2027 — Huisartsenpraktijk Tolgaarde');
  assert.equal(m.bericht, 'Beste,\n\nHierbij de factuur voor de huur van unit 2.18 (dinsdag) over februari 2027: HUUR2027002, € 260,00. De betaalgegevens staan op de factuur.\n\nMet vriendelijke groet,\nDavid Schaap\nHuisartsenpraktijk Tolgaarde');
  assert.ok(m.onderwerp.length <= 150 && m.bericht.length <= 1500);
});
test('controle: sha256, ontbrekend, geen PDF', () => {
  const r = H.REEKS[0];
  assert.deepEqual(H.controle({ r, pdf: PDF.get(r.nummer) }), []);
  assert.match(H.controle({ r, pdf: Buffer.from('%PDF-1.3 anders') })[0], /niet meer de PDF/);
  assert.match(H.controle({ r, pdf: null })[0], /ontbreekt/);
  assert.match(H.controle({ r: null, pdf: null })[0], /geen factuur/);
});
test('ronde: buiten het venster niets (december 2026, vóór de verzenddag, vóór 09:00, weekend)', async () => {
  for (const t of ['2026-12-15T09:30:00Z', '2027-01-01T09:30:00Z', '2027-01-04T07:30:00Z', '2027-05-01T09:30:00Z', '2027-05-02T09:30:00Z', '2028-01-04T09:30:00Z']) {
    const io = nepIo(); const u = await ronde(io, t);
    assert.equal(u.stap, 'niets', t); assert.equal(io.log.verstuur.length + io.log.concept.length + io.log.zoek.length, 0, t);
  }
});
test('ronde: alles klopt → één mail met de vaste PDF, aan + cc, één regel; tweede ronde doet niets', async () => {
  const io = nepIo();
  const u = await ronde(io, FEB);
  assert.equal(u.stap, 'verstuurd', JSON.stringify(u));
  assert.equal(io.log.verstuur.length, 1);
  const v = io.log.verstuur[0];
  assert.equal(v.bron, 'huur'); assert.equal(v.modus, 'versturen'); assert.equal(v.ref, 'HUUR2027002');
  assert.equal(v.aan, 'huurder@voorbeeld.nl'); assert.equal(v.cc, 'verkoop@voorbeeld.nl'); assert.equal(v.van, VAN);
  assert.equal(v.bijlage.naam, 'Tolgaarde - Factuur HUUR2027002.pdf'); assert.ok(v.bijlage.bytes.equals(PDF.get('HUUR2027002')));
  assert.equal(io.rijen.get('2027-02').status, 'verstuurd'); assert.equal(io.rijen.get('2027-02').message_id, 'msg-1');
  assert.deepEqual(io.log.bericht, ['Huurfactuur RondOm februari 2027 (HUUR2027002, € 260,00) gestuurd.']);
  assert.match(io.log.zoek[0], /^in:sent to:huurder@voorbeeld\.nl "HUUR2027002"$/);   // review MOET 1: zonder datumgrens
  assert.equal((await ronde(io, '2027-02-01T09:40:00Z')).stap, 'al');
  assert.equal(io.log.verstuur.length, 1);
});
test('ronde: januari pas op maandag 4-1 (1 januari = Nieuwjaar)', async () => {
  const io = nepIo();
  assert.equal((await ronde(io, '2027-01-01T09:30:00Z')).stap, 'niets');
  assert.equal((await ronde(io, '2027-01-04T08:05:00Z')).stap, 'verstuurd');
  assert.equal(io.log.verstuur[0].ref, 'HUUR2027001');
});
test('ronde: geen vrijgave, register uit, modus concept, oude vrijgave → concept aan dezelfde adressen met Exact in cc', async () => {
  const gevallen = [[{ vrijgave: null }, /nog niet door jou vrijgegeven/], [{ register: false }, /toestemmingenregister staat niet aan/],
    [{ modus: 'concept' }, /staat uit op de pod/], [{ vrijgave: { id: 1, vraag_id: 'x', bevestiging: H.BEVESTIGING, reeks_hash: 'oud' } }, /geldt niet meer/]];
  for (const [x, re] of gevallen) {
    const io = nepIo(x);
    const u = await ronde(io, FEB, x.modus ? { modus: x.modus } : undefined);
    assert.equal(u.stap, 'concept', JSON.stringify(x)); assert.match(u.reden, re);
    assert.equal(io.log.verstuur.length, 0);
    assert.equal(io.log.concept.length, 1);
    const c = io.log.concept[0];
    assert.equal(c.aan, 'huurder@voorbeeld.nl'); assert.equal(c.cc, 'verkoop@voorbeeld.nl'); assert.equal(c.bijlage.mime, 'application/pdf');
    assert.ok(Buffer.from(c.bijlage.inhoud_base64, 'base64').equals(PDF.get('HUUR2027002')));
    assert.equal(io.rijen.get('2027-02').status, 'concept');
    assert.match(io.log.bericht[0], /staat als concept in Gmail, met Exact in cc/);
  }
});
test('ronde: na 12:00 of een latere dag → concept (dag gemist), nooit versturen', async () => {
  let io = nepIo(); let u = await ronde(io, '2027-02-01T11:05:00Z');
  assert.equal(u.stap, 'concept'); assert.match(u.reden, /vóór 12:00/); assert.equal(io.log.verstuur.length, 0);
  io = nepIo(); u = await ronde(io, '2027-02-03T09:30:00Z');
  assert.equal(u.stap, 'concept'); assert.match(u.reden, /verzenddag \(1 februari\) was gemist/); assert.equal(io.log.verstuur.length, 0);
});
test('ronde: al in Verzonden → door_david; luik faalt → niets vastgelegd', async () => {
  let io = nepIo({ verzonden: [{ id: 'x', onderwerp: 'Factuur HUUR2027002 huur' }] });
  assert.equal((await ronde(io, FEB)).stap, 'door_david'); assert.equal(io.log.verstuur.length, 0); assert.equal(io.rijen.get('2027-02').status, 'door_david');
  io = nepIo({ luikFout: true });
  const u = await ronde(io, FEB);
  assert.deepEqual(u.fouten, ['luik']); assert.equal(io.rijen.size, 0); assert.equal(io.log.verstuur.length, 0);
});
test('ronde: PDF wijkt af of ontbreekt → niet_gemaakt, geen concept, één regel', async () => {
  for (const pdf of [() => Buffer.from('%PDF-1.3 vervalst'), () => null]) {
    const io = nepIo({ pdf });
    const u = await ronde(io, FEB);
    assert.equal(u.stap, 'niet_gemaakt'); assert.equal(io.log.verstuur.length + io.log.concept.length, 0); assert.equal(io.log.bericht.length, 1);
    assert.equal((await ronde(io, '2027-02-01T09:40:00Z')).stap, 'al'); assert.equal(io.log.bericht.length, 1);
  }
});
test('ronde: verzender niet in orde → wacht (geen rij), om 12:00 concept', async () => {
  const io = nepIo({ verzenderOk: false });
  const u = await ronde(io, FEB);
  assert.equal(u.stap, 'wacht'); assert.deepEqual(u.fouten, ['toetsen']); assert.equal(io.rijen.size, 0);
  assert.equal((await ronde(io, '2027-02-01T11:01:00Z')).stap, 'concept');
});
test('ronde: weigering (4xx) → concept; geen antwoord → onzeker, nooit opnieuw; na 24 uur zoeken, anders één regel', async () => {
  let io = nepIo({ verstuur: () => ({ status: 403, j: { ok: false, code: 'witte_lijst' } }) });
  let u = await ronde(io, FEB);
  assert.equal(u.stap, 'concept'); assert.match(u.reden, /weigerde \(witte_lijst\)/); assert.equal(io.log.concept.length, 1);
  io = nepIo({ verstuur: () => { throw new Error('time-out'); } });
  u = await ronde(io, FEB);
  assert.equal(u.stap, 'onzeker'); assert.equal(io.rijen.get('2027-02').status, 'onzeker');
  io.rijen.get('2027-02').bijgewerkt_op = '2027-02-01T09:30:00Z';
  assert.equal((await ronde(io, '2027-02-01T10:30:00Z')).stap, 'al');
  assert.equal(io.log.verstuur.length, 1);
  u = await ronde(io, '2027-02-02T10:00:00Z');
  assert.equal(u.stap, 'onzeker_gemeld'); assert.equal(io.log.verstuur.length, 1); assert.equal(io.log.bericht.length, 1);
  assert.equal((await ronde(io, '2027-02-02T10:10:00Z')).stap, 'al'); assert.equal(io.log.bericht.length, 1);
  io = nepIo({ verstuur: () => { const e = new Error('geen geheim'); e.zekerNietVerstuurd = true; throw e; } });
  assert.equal((await ronde(io, FEB)).stap, 'concept');
});
test('ronde: blijft hangen op verzenden (herstart) → onzeker, niet opnieuw', async () => {
  const io = nepIo();
  io.rijen.set('2027-02', { termijn: '2027-02', status: 'verzenden', aangemaakt_op: '2027-02-01T09:00:00Z', bijgewerkt_op: '2027-02-01T09:00:00Z' });
  const u = await ronde(io, FEB);
  assert.equal(u.stap, 'onzeker'); assert.equal(io.rijen.get('2027-02').status, 'onzeker'); assert.equal(io.log.verstuur.length, 0);
  assert.equal((await ronde(io, '2027-02-01T09:40:00Z')).stap, 'al'); assert.equal(io.log.verstuur.length, 0);
});
test('ronde: onzekere rij van een vorige maand (en na 2027) wordt nog afgehandeld, vóór de nieuwe maand (review ZOU 1)', async () => {
  let io = nepIo();
  io.rijen.set('2027-01', { termijn: '2027-01', nummer: 'HUUR2027001', status: 'onzeker', aangemaakt_op: '2027-01-04T08:05:00Z', bijgewerkt_op: '2027-01-04T08:05:00Z' });
  let u = await ronde(io, FEB);
  assert.equal(u.stap, 'onzeker_gemeld'); assert.equal(u.termijn, '2027-01'); assert.equal(io.rijen.get('2027-01').status, 'onzeker_gemeld');
  assert.match(io.log.bericht[0], /januari 2027 \(HUUR2027001\)/); assert.equal(io.log.verstuur.length, 0);
  u = await ronde(io, '2027-02-01T09:40:00Z');
  assert.equal(u.stap, 'verstuurd'); assert.equal(io.log.verstuur[0].ref, 'HUUR2027002');
  io = nepIo({ verzonden: [{ id: 'x', onderwerp: 'Factuur HUUR2027012 — huur' }] });
  io.rijen.set('2027-12', { termijn: '2027-12', nummer: 'HUUR2027012', status: 'onzeker', aangemaakt_op: '2027-12-01T08:05:00Z', bijgewerkt_op: '2027-12-01T08:05:00Z' });
  u = await ronde(io, '2028-01-10T10:00:00Z');
  assert.equal(u.stap, 'onzeker_gevonden'); assert.equal(io.rijen.get('2027-12').status, 'verstuurd');
  io = nepIo();
  io.rijen.set('2027-03', { termijn: '2027-03', nummer: 'HUUR2027003', status: 'concept_bezig', aangemaakt_op: '2027-03-01T10:00:00Z', bijgewerkt_op: '2027-03-01T10:00:00Z' });
  u = await ronde(io, '2027-04-01T08:30:00Z');
  assert.equal(u.stap, 'concept_onzeker'); assert.equal(io.rijen.get('2027-03').status, 'concept_onzeker'); assert.equal(io.log.bericht.length, 1);
  assert.equal((await ronde(io, '2027-04-01T08:40:00Z')).stap, 'verstuurd');
});
test('vrijgavekaart: besluit met toestemmingenregister, registerrij letterlijk als één stap ≤ 400, vingerafdruk-toets', () => {
  const k = H.kaartVrijgave({ id: 7, voorbeeld: 'proef' });
  assert.equal(k.sleutel, 'huur-vrijgave-7'); assert.equal(k.soort, 'besluit'); assert.match(k.titel, /toestemmingenregister\)\?$/); assert.equal(k.herkomst.grondwet, true);
  // databank (wv621): herkomst.register is alleen een Open vragen-sleutel JJJJ-MM-DD UU:MM#kenmerk
  assert.ok(!Array.isArray(k.herkomst.register) || k.herkomst.register.every((r) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}#[^#\s|]{2,60}$/.test(r)), JSON.stringify(k.herkomst.register));
  const stap = 'Registerrij huurfactuur-rondom-2027: «' + H.REGELTEKST + '»';
  assert.equal(k.stappen.filter((s) => s === stap).length, 1);
  assert.ok(k.stappen.every((s) => s.length <= 400) && k.waarom.length <= 400 && k.titel.length <= 90, JSON.stringify(k.stappen.map((s) => s.length)));
  const v = { id: 7, kaart_tekst_hash: H.kaartHash(k), reeks_hash: H.reeksHash(), vraag_id: null, ingetrokken_op: null };
  assert.equal(H.vrijgaveToets(k, v), null);
  assert.match(H.vrijgaveToets(Object.assign({}, k, { stappen: k.stappen.concat('extra') }), v), /niet meer de kaart/);
  assert.match(H.vrijgaveToets(k, Object.assign({}, v, { reeks_hash: 'x' })), /veranderden/);
  assert.match(H.vrijgaveToets(k, Object.assign({}, v, { vraag_id: 'a' })), /al vrijgegeven/);
  assert.match(H.vrijgaveToets(Object.assign({}, k, { sleutel: 'huur-vrijgave-8' }), v), /hoort niet bij/);
  assert.equal(H.vrijgaveGeldig(Object.assign({}, v, { vraag_id: 'a', bevestiging: H.BEVESTIGING })), true);
  assert.equal(H.vrijgaveGeldig(Object.assign({}, v, { vraag_id: 'a', bevestiging: 'knop-ja' })), false);
});
test('proef: echte PDF naar de testalias, zonder cc, zelfde onderwerp en tekst', async () => {
  const io = nepIo();
  const u = await H.proef(io, { termijn: '2027-01', aan: 'proef@voorbeeld.nl', van: VAN });
  assert.equal(u.ok, true); assert.equal(u.nummer, 'HUUR2027001');
  const v = io.log.verstuur[0];
  assert.equal(v.aan, 'proef@voorbeeld.nl'); assert.equal(v.cc, undefined); assert.equal(v.onderwerp, H.mail(H.REEKS[0]).onderwerp);
  assert.equal((await H.proef(nepIo({ pdf: () => Buffer.from('x') }), { termijn: '2027-01', aan: 'proef@voorbeeld.nl' })).ok, false);
  assert.equal((await H.proef(io, { termijn: '2026-12', aan: 'proef@voorbeeld.nl' })).ok, false);
});
test('migratie 33: huur_verzending alleen vooruit, rijen blijven, één vrijgave-sleutel', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huur-'));
  try {
    const f = D.open(dir);
    const db = f.db, nu = '2027-02-01T09:30:00Z';
    const ins = (t, s) => db.prepare('INSERT INTO huur_verzending (reeks, termijn, nummer, status, aangemaakt_op, bijgewerkt_op) VALUES (?, ?, ?, ?, ?, ?)').run('rondom-2027', t, 'HUUR2027002', s, nu, nu);
    ins('2027-02', 'verzenden');
    assert.throws(() => ins('2027-02', 'concept_bezig'), /UNIQUE/);
    assert.throws(() => db.prepare("UPDATE huur_verzending SET status = 'concept' WHERE termijn = '2027-02'").run(), /alleen vooruit/);
    db.prepare("UPDATE huur_verzending SET status = 'onzeker' WHERE termijn = '2027-02'").run();
    assert.throws(() => db.prepare("UPDATE huur_verzending SET status = 'verzenden' WHERE termijn = '2027-02'").run(), /alleen vooruit/);
    assert.throws(() => db.prepare("DELETE FROM huur_verzending").run(), /rijen blijven/);
    assert.throws(() => db.prepare("INSERT INTO huur_verzending (reeks, termijn, nummer, status, aangemaakt_op, bijgewerkt_op) VALUES ('rondom-2027', '2027-13', 'HUUR2027013', 'concept', ?, ?)").run(nu, nu), /CHECK/);
    db.prepare("INSERT INTO huur_vrijgave (reeks, reeks_hash, aangemaakt_op) VALUES ('rondom-2027', ?, ?)").run('a'.repeat(64), nu);
    assert.throws(() => db.prepare("DELETE FROM huur_vrijgave").run(), /rijen blijven/);
    assert.throws(() => db.prepare("UPDATE huur_vrijgave SET vraag_id = 'x' WHERE id = 1").run(), /CHECK/);
    assert.ok(D.TABELLEN.includes('huur_verzending') && D.TABELLEN.includes('huur_vrijgave'));
    f.db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
