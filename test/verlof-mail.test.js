'use strict';
// wv5035: het verlofoverzicht elke 1e vanzelf naar Cynthia (verlof-mail.js + de klok in server-delen/verlof.js). Verzonnen gegevens, nep-verzender;
// raakt Gmail, n8n en /opt/data niet. Gebruik: node --test test/verlof-mail.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const M = require('../verlof-mail.js'), V = require('../verlof.js');
const OP = (s) => Date.parse(s);
const N9 = OP('2027-01-01T08:00:00Z');   // 1-1-2027 09:00 in Amsterdam

function wereld(o) {
  const db = V.open(':memory:'), w = { mails: [], concepten: [], berichten: [], box: [], a4: 0 };
  const K = Object.assign({ register: 'aan', stop: false, vellen: 1, nmbrs: '2027-01-01', gevonden: false, verzender: true, antwoord: { status: 200, j: { ok: true, message_id: 'm1' } } }, o || {});
  let klok = N9;
  const io = {
    staat: M.staat(V, (fn) => fn(db), () => new Date(klok).toISOString()),
    register: () => K.register, stop: () => K.stop,
    a4: async (dag) => { w.a4++; if (K.a4fout) throw new Error('omzetter weg'); if (K.tijdens) K.tijdens(); return { naam: 'Verlofoverzicht Tolgaarde per ' + dag + '.pdf', buf: Buffer.from('%PDF nep'), vellen: K.vellen, nmbrs_op: K.nmbrs, restant: K.restant === true, sha256: 'x' }; },
    gevonden: async () => { if (K.gevonden === 'fout') throw new Error('gmail'); return K.gevonden; },
    verzenderOk: async () => { if (K.verzender === 'fout') throw new Error('n8n'); return K.verzender; },
    verstuur: async (v) => { w.mails.push(v); if (K.antwoord instanceof Error) throw K.antwoord; return K.antwoord; },
    concept: async (c) => { w.concepten.push(c); if (K.conceptfout) throw K.conceptfout; return { concept_id: 'c1' }; },
    bericht: async (t) => { w.berichten.push(t); }, box: async (r) => { w.box.push(r); },
  };
  return Object.assign(w, { K, io, db, tik: (t, x) => { klok = t; return M.ronde(io, Object.assign({ nu: t }, x || {})); } });
}

test('1-1-2027 09:00: precies één mail, vaste ontvanger, geen cc; elke volgende tik en een tweede pod sturen niets', async () => {
  const w = wereld({ restant: true });
  assert.equal((await w.tik(OP('2027-01-01T07:50:00Z'))).stap, 'niets', '08:50 nog niet');
  assert.equal((await w.tik(N9)).stap, 'verstuurd');
  for (const t of ['2027-01-01T08:10:00Z', '2027-01-01T20:00:00Z', '2027-01-15T09:00:00Z']) assert.equal((await w.tik(OP(t))).stap, 'al');
  assert.equal(w.mails.length, 1); assert.equal(w.concepten.length, 0); assert.equal(w.berichten.length, 0, 'stil als het goed gaat');
  const m = w.mails[0];
  assert.deepEqual([m.aan, m.cc, m.bcc, m.bron, m.modus, m.ref], ['praktijkmanager@huisartsentolgaarde.nl', undefined, undefined, 'verlof', 'versturen', 'VERLOF202701']);
  assert.equal(m.onderwerp, 'Verlofoverzicht Tolgaarde per 1 januari 2027');
  assert.match(m.bericht, /^Hoi lief,\n[\s\S]*in december bij of af[\s\S]*van 2026 over is[\s\S]*\n-x-$/);
  assert.equal((await w.tik(OP('2027-02-01T08:00:00Z'), {})).stap, 'concept', 'nieuwe maand, maar de gegevens zijn van 1 januari: te oud');
});
test('twee pods tegelijk: de reservering laat er één door', async () => {
  const w = wereld();
  const r = await Promise.all([w.tik(N9), w.tik(N9)]);
  assert.deepEqual(r.map((x) => x.stap).sort(), ['al', 'verstuurd']); assert.equal(w.mails.length, 1);
});
test('vóór 2027 en buiten 09–23 uur gebeurt er niets', async () => {
  const w = wereld({ nmbrs: '2026-12-31' });
  for (const t of ['2026-12-24T10:00:00Z', '2026-12-01T10:00:00Z', '2026-12-31T23:30:00Z', '2027-01-01T22:30:00Z']) assert.equal((await w.tik(OP(t))).stap, 'niets', t);
  assert.equal(w.a4, 0);
});
test('registerrij uit, noodstop of schakelbestand: niets, ook geen concept; ook als het tijdens het maken omgaat', async () => {
  for (const k of [{ register: 'uit' }, { stop: true }]) { const w = wereld(k); assert.equal((await w.tik(N9)).stap, 'uit'); assert.equal(w.mails.length + w.concepten.length + w.berichten.length, 0); }
  const w = wereld(); w.K.tijdens = () => { w.K.register = 'uit'; };
  assert.equal((await w.tik(N9)).stap, 'uit'); assert.equal(w.mails.length, 0); assert.equal(w.io.staat.lees('2027-01'), null);
  const x = wereld({ register: null }); assert.equal((await x.tik(N9)).stap, 'wacht', 'niet te lezen is geen ja'); assert.equal(x.mails.length, 0);
});
test('twee bladzijden of gegevens ouder dan drie dagen: concept met één regel aan David, nooit versturen', async () => {
  for (const [k, re] of [[{ vellen: 2 }, /past niet op één A4/], [{ nmbrs: '2026-12-28' }, /4 dagen oud/]]) {
    const w = wereld(k);
    assert.equal((await w.tik(N9)).stap, 'concept'); await w.tik(N9 + 600000);
    assert.equal(w.mails.length, 0); assert.equal(w.concepten.length, 1); assert.equal(w.berichten.length, 1); assert.match(w.berichten[0], re); assert.match(w.berichten[0], /https:\/\/mail\.google\.com/);
    assert.deepEqual([w.concepten[0].aan, w.concepten[0].cc, w.concepten[0].bijlage.mime], [M.MAIL.aan, undefined, 'application/pdf']);
  }
  const w = wereld({ nmbrs: '2026-12-29' }); assert.equal((await w.tik(N9)).stap, 'verstuurd', 'drie dagen oud mag');
});
test('verzender niet in orde: wachten tot 18:00, dan concept; intussen hersteld = gewoon versturen', async () => {
  let w = wereld({ verzender: false });
  assert.equal((await w.tik(N9)).stap, 'wacht'); assert.equal(w.box.length, 0); assert.equal((await w.tik(OP('2027-01-01T11:00:00Z'))).stap, 'wacht'); assert.equal(w.box.length, 1, 'box vanaf 12:00');
  assert.equal((await w.tik(OP('2027-01-01T17:00:00Z'))).stap, 'concept'); assert.equal(w.mails.length, 0);
  w = wereld({ verzender: 'fout' }); await w.tik(N9); w.K.verzender = true; assert.equal((await w.tik(OP('2027-01-01T18:00:00Z'))).stap, 'verstuurd', 'om 19:00 kan het nog');
});
test('de 1e gemist: concept; stond hij al bij Verzonden of Concepten: niets; Gmail niet te lezen: wachten', async () => {
  let w = wereld({ nmbrs: '2027-01-02' }); assert.equal((await w.tik(OP('2027-01-02T08:00:00Z'))).stap, 'concept'); assert.match(w.berichten[0], /gemist/); assert.equal(w.mails.length, 0);
  w = wereld({ gevonden: true }); assert.equal((await w.tik(N9)).stap, 'door_david'); assert.equal((await w.tik(N9 + 600000)).stap, 'al'); assert.equal(w.mails.length + w.concepten.length, 0);
  w = wereld({ gevonden: 'fout' }); assert.equal((await w.tik(N9)).stap, 'wacht'); w.K.gevonden = false; assert.equal((await w.tik(N9 + 600000)).stap, 'verstuurd');
  w = wereld({ a4fout: true }); assert.equal((await w.tik(N9)).stap, 'wacht'); assert.equal(w.io.staat.lees('2027-01'), null);
});
test('geweigerd door de verzender: concept; geen antwoord: onzeker, één regel, nooit opnieuw', async () => {
  let w = wereld({ antwoord: { status: 409, j: { ok: false, code: 'buiten_venster' } } });
  assert.equal((await w.tik(N9)).stap, 'concept'); assert.equal(w.concepten.length, 1);
  w = wereld({ antwoord: Object.assign(new Error('x'), { zekerNietVerstuurd: true }) }); assert.equal((await w.tik(N9)).stap, 'concept');
  for (const a of [new Error('timeout'), { status: 200, j: { ok: true } }, { status: 502, j: null }, { status: 502, j: { ok: false, code: 'gmail_verstuur' } }]) {
    w = wereld({ antwoord: a }); assert.equal((await w.tik(N9)).stap, 'onzeker'); assert.equal((await w.tik(N9 + 3600000)).stap, 'al');
    assert.deepEqual([w.mails.length, w.concepten.length, w.berichten.length], [1, 0, 1]); assert.equal(w.io.staat.lees('2027-01').status, 'onzeker');
  }
  w = wereld({ vellen: 2, conceptfout: Object.assign(new Error('x'), { zeker: true }) }); assert.equal((await w.tik(N9)).stap, 'concept_mislukt'); assert.deepEqual(w.box, ['concept_mislukt']);
});
test('herstart midden in het versturen: na een kwartier onzeker, nooit een tweede mail', async () => {
  const w = wereld();
  assert.ok(w.io.staat.reserveer('2027-01', { status: 'verzenden', op: new Date(N9).toISOString() }));
  assert.equal((await w.tik(N9 + 5 * 60000)).status, 'verzenden', 'een lopende verzending van de andere pod blijft met rust');
  await w.tik(OP('2027-01-01T08:20:00Z') + 60000);
  assert.equal(w.io.staat.lees('2027-01').status, 'onzeker'); assert.equal(w.mails.length, 0); assert.equal(w.berichten.length, 1);
  assert.equal(w.io.staat.zet('2027-01', 'verzenden', { status: 'verstuurd' }), false);
});
test('droog: zegt wat hij zou doen en laat niets achter', async () => {
  const w = wereld({ nmbrs: '2026-12-24' });
  const u = await w.tik(N9, { droog: true, echt: '2026-12-24' });
  assert.equal(u.stap, 'versturen'); assert.equal(u.aan, M.MAIL.aan); assert.equal(w.mails.length + w.concepten.length + w.box.length, 0); assert.equal(w.io.staat.lees('2027-01'), null);
});

// ── de aansluiting: server-delen/verlof.js met een nagebootste pod (echte databank, echt A4-html, nep-pdf-maker en nep-verzender) ──
function pod(o) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'verlof-mail-')), w = { mails: [], concepten: [], berichten: [], box: [], logs: [], fouten: [], pdf: '%PDF /Type /Page ', map };
  fs.writeFileSync(path.join(map, 'reg.json'), JSON.stringify({ rijen: [{ id: 'verlof-a4-cynthia', status: 'aan' }] }));
  process.env.VERLOF_DIR = map; process.env.TOESTEMMINGEN_PAD = path.join(map, 'reg.json'); process.env.VERLOF_LUIK_PAUZE_MS = '1';
  const D = path.join(__dirname, '..', 'server-delen', 'verlof.js'); delete require.cache[require.resolve(D)];
  const db = V.open(map); V.metaZet(db, 'stand', { op: '2027-01-01T06:03:00.000Z', personen: [{ sleutel: 'proef-een', naam: 'Proef Een', cao: 'huisartsenzorg', dienst: [{ van: '2020-01-01', tot: null }], roosters: [] }], punten: [{ naam: 'Restanten van 2026', tekst: 'proef' }] }); db.close();
  const echteInterval = global.setInterval; let tik = null; global.setInterval = (fn) => { tik = fn; return { unref() {} }; };
  const S = Object.assign({ podMap: path.join(__dirname, '..'), require: (p) => (p[0] === '.' ? require(path.join(__dirname, '..', p)) : require(p)), fs, path, crypto: require('crypto'), SERVER_ECHT: true, APP_UIT: path.join(map, 'noodstop'), appStaat: { tellers: {} }, appTeller: () => true,
    logError: (n, e) => w.fouten.push(n + ': ' + e.message), schrijfLog: (r) => w.logs.push(r), velden: (x) => JSON.stringify(x), nu: () => 'NU', rolPrimair: () => true, appBewaar: () => { throw new Error('de maandmail zet niets in Bestanden'); },
    appAgendaApi: async (b) => { w.zoek = b.query; return { mails: [] }; }, omzetter: { omzet: async () => ({ status: 200, j: { inhoud: Buffer.from(w.pdf).toString('base64') } }) }, ovisBoxRij: (t) => { w.box.push(t); return true; },
    berichtIntern: async (b) => { w.berichten.push(b); return { status: 200 }; }, potVzVerzenderOk: async () => true, potVzVerstuur: async (v) => { w.mails.push(v); return { status: 200, j: { ok: true, message_id: 'm1' } }; }, facturenSpecMailluik: async (c) => { w.concepten.push(c); return { concept_id: 'c' }; } }, o || {});
  let deel; try { deel = require(D)(S); } finally { global.setInterval = echteInterval; }
  const rust = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  return Object.assign(w, { deel, tik: async () => { tik(); await rust(); } });
}
test('pod: klok op 1-1-2027 09:05 stuurt één keer; register uit = stil; /health en droog', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: OP('2027-01-01T08:05:00Z') });
  const p = pod(); await p.tik(); await p.tik();
  assert.deepEqual(p.fouten, []); assert.equal(p.mails.length, 1); assert.equal(p.mails[0].aan, 'praktijkmanager@huisartsentolgaarde.nl'); assert.equal(p.mails[0].bijlage.naam, 'Verlofoverzicht Tolgaarde per 1-1-2027.pdf');
  assert.match(p.mails[0].bericht, /van 2026 over is/); assert.match(p.zoek, /^to:praktijkmanager@huisartsentolgaarde\.nl subject:"Verlofoverzicht Tolgaarde per 1 januari 2027" \{in:sent in:drafts\}$/);
  assert.ok(p.logs.length && p.logs.every((x) => !/Proef Een/.test(x)), 'log zonder namen');
  assert.deepEqual(p.deel.verlofMailInfo().maanden.map((x) => [x.maand, x.status]), [['2027-01', 'verstuurd']]);
  const na = pod(); fs.copyFileSync(path.join(p.map, 'verlof.sqlite'), path.join(na.map, 'verlof.sqlite')); await na.tik(); assert.equal(na.mails.length, 0, 'na een herstart met dezelfde databank niets');
  const u = pod(); fs.writeFileSync(path.join(u.map, 'reg.json'), JSON.stringify({ rijen: [{ id: 'verlof-a4-cynthia', status: 'uit' }] })); await u.tik(); assert.equal(u.mails.length + u.concepten.length, 0); assert.equal(u.deel.verlofMailInfo().aan, false);
  const b = pod(); fs.writeFileSync(path.join(b.map, 'a4-mail-uit'), ''); await b.tik(); assert.equal(b.mails.length, 0);
  const n = pod(); fs.writeFileSync(path.join(n.map, 'noodstop'), ''); await n.tik(); assert.equal(n.mails.length, 0);
  const r = pod({ rolPrimair: () => false }); await r.tik(); assert.equal(r.mails.length, 0, 'de reservekant verstuurt niet');
  const v = pod(); v.pdf = '%PDF /Type /Page /Type /Page '; await v.tik(); assert.equal(v.mails.length, 0); assert.equal(v.concepten.length, 1); assert.equal(v.berichten[0].soort, 'dag'); assert.equal(v.berichten[0].bron, 'verlof-a4');
  const d = pod(); assert.equal((await d.deel.verlofSmal({ opdracht: 'a4-mail', maand: '2027-02' }, {})).status, 403);
  const x = await d.deel.verlofSmal({ opdracht: 'a4-mail', maand: '2027-02' }, { mk: true }); assert.equal(x.status, 200, JSON.stringify(x)); assert.equal(x.j.droog.stap, 'versturen'); assert.equal(d.mails.length, 0); assert.deepEqual(d.deel.verlofMailInfo().maanden, []);
  [p, na, u, b, n, r, v, d].forEach((y) => fs.rmSync(y.map, { recursive: true, force: true }));
});
test('het blad zelf: een vrij getypte reden bij een teruggedraaide regel gaat niet mee', () => {
  const db = V.open(':memory:'), p = { sleutel: 'proef-een', naam: 'Proef Een', cao: 'huisartsenzorg', dienst: [{ van: '2020-01-01', tot: null }], roosters: [] };
  V.metaZet(db, 'stand', { op: '2027-03-01T06:00:00Z', personen: [p], punten: [] });
  const zet = (van, zin) => V.samen(db, () => { const id = V.erbij(db, { persoon: p.sleutel, van, tot: van, uren: -800, soort: 'wettelijk', wat: 'opname', bron: 'nmbrs', ref: van }, 'goedgekeurd', 'Nmbrs', '2027-01-05T08:00:00Z'); V.eraf(db, V.regels(db, p.sleutel).find((r) => r.id === id), 'hand', 'ingetrokken', zin, 'Socev', '2027-02-10T08:00:00Z'); });
  zet('2027-01-11', 'was ziek, geheime reden'); zet('2027-01-12', 'gewijzigd in Nmbrs');
  assert.match(V.a4Html(V.a4Data(db, '2027-03-01', '2027-03-01'), 0), /teruggedraaid \(was ziek, geheime reden\)/, 'Davids eigen A4 houdt alles');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'verlof.js'), 'utf8'), /await verlofA4Pdf\(dag, true\); return \{ naam, buf/);
  const h = V.a4Html(V.a4Data(db, '2027-03-01', '2027-03-01', true), 0);
  assert.doesNotMatch(h, /geheime reden|ziek/); assert.match(h, /teruggedraaid \(verbeterd\)/); assert.match(h, /teruggedraaid \(gewijzigd in Aurore\)/);
});
test('aansluiting: verzender kent hetzelfde adres en onderwerp, werker en lijst in de app', () => {
  const lees = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(lees('tools/n8n/facturen-verzender-toetsen.js'), new RegExp("const AAN_VERLOF = \\['" + M.MAIL.aan.replace(/\./g, '\\.') + "'\\];"));
  assert.match(lees('server.js'), /verlof_a4: typeof verlofMailInfo === 'function'/);
  assert.ok(require('../mail-vanzelf.js').REGELS.some((r) => r.id === 'verlof-a4' && r.rij === M.MAIL.registerrij));
});
