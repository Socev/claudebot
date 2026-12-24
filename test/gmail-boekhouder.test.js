'use strict';
// test/gmail-boekhouder.test.js — wv5078 (Socev in Gmail 0.9): Naar boekhouder (gmail-boekhouder.js) en wat David eerder met een afzender deed (mail-gewoonte.js). Alles verzonnen.
// node --test test/gmail-boekhouder.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const B = require('../gmail-boekhouder.js'), W = require('../mail-gewoonte.js'), GO = require('../gmail-opdracht.js'), GD = require('../gmail-deed.js');
const D = '18c7a2b3c4d5e6f7', M = '18c7a2b3c4d5e6f9', BOEK = 'boek@kantoor.example';
const ENT = [{ sleutel: 'groenhouten', boekhoud_doel: 'abc@inkoop.exactonline.nl', boekhoud_route: 'exact', afschrift_doel: null, actief: 1 }, { sleutel: 'pot', boekhoud_doel: 'def@inkoop.exactonline.nl', boekhoud_route: 'exact', afschrift_doel: BOEK, actief: 1 },
  { sleutel: 'sel', boekhoud_doel: 'Boek@Kantoor.example', boekhoud_route: 'mail', afschrift_doel: null, actief: 1 }, { sleutel: 'prive', boekhoud_doel: null, boekhoud_route: null, afschrift_doel: null, actief: 1 }];

test('het adres komt uit de instellingen: eigen adres eerst, anders het enige; Exact telt nooit; twee verschillende = geen', function () {
  assert.strictEqual(B.adresUit(ENT, 'groenhouten'), BOEK);
  assert.strictEqual(B.adresUit(ENT.concat({ sleutel: 'x', boekhoud_doel: 'ander@kantoor.example', boekhoud_route: 'mail', actief: 1 }), 'groenhouten'), null);
  assert.strictEqual(B.adresUit(ENT.concat({ sleutel: 'x', boekhoud_doel: 'ander@kantoor.example', boekhoud_route: 'mail', actief: 0 }), 'groenhouten'), BOEK);
  assert.strictEqual(B.adresUit([Object.assign({}, ENT[0], { afschrift_doel: 'eigen@kantoor.example' })].concat(ENT.slice(1)), 'groenhouten'), 'eigen@kantoor.example');
  assert.strictEqual(B.adresUit([Object.assign({}, ENT[0], { afschrift_doel: 'eigen@kantoor.example' })].concat(ENT.slice(1)), null), null, 'zonder vaste entiteit en met twee boekhouders: geen'); assert.strictEqual(B.adresUit(ENT, null), BOEK);
  assert.strictEqual(W.doelVan('Boekhouding <boekhouding@leverancier.example>', 'Re: nota', [BOEK]), 'beantwoord'); assert.strictEqual(W.doelVan(['x@y.example', 'André <' + BOEK + '>'], 'Fwd: bon', [BOEK]), 'naar de boekhouder');
  assert.strictEqual(B.adresUit([ENT[0]], 'groenhouten'), null); assert.strictEqual(B.adresUit([], 'groenhouten'), null);
});
test('een logo is geen stuk, een foto van een telefoon wel', function () {
  for (const n of ['image001.jpg', 'image002.png', 'image.png', 'logo_praktijk.png', 'Outlook-abc.png', '']) assert.strictEqual(B.echteNaam(n), false, n);
  for (const n of ['image0.jpeg', 'image1.jpeg', '20261113_141454.jpg', 'bon.pdf', 'IMG_3021.HEIC']) assert.strictEqual(B.echteNaam(n), true, n);
});
test('zijn eigen paar woorden erboven, en een onderwerp als bij doorsturen', function () {
  const k = B.kopregel; assert.strictEqual(k('kruidvat bon', ['a.pdf']), 'Bonnetje Groenhouten'); assert.strictEqual(k('bonnen bij pinbetaling', ['a.pdf']), 'Bonnetjes Groenhouten'); assert.strictEqual(k('Schadenota', ['x.pdf']), 'Schadenota Groenhouten');
  assert.strictEqual(k('Kerst inkopen', ['1.jpg'], 'Hierbij het bonnetje'), 'Bonnetje Groenhouten'); assert.strictEqual(k('', ['1.jpg'], ''), 'Stuk Groenhouten'); assert.strictEqual(k('', ['1.jpg', '2.jpg'], ''), 'Stukken Groenhouten');
  assert.strictEqual(B.onderwerp('kruidvat bon', 'X'), 'Fwd: kruidvat bon'); assert.strictEqual(B.onderwerp('FW: Uw declaratie', 'X'), 'FW: Uw declaratie'); assert.strictEqual(B.onderwerp('', 'Bonnetje Groenhouten'), 'Fwd: Bonnetje Groenhouten'); assert.strictEqual(B.onderwerp('Fwd: ', 'Bonnetje Groenhouten'), 'Fwd: Bonnetje Groenhouten');
});

function bak(o) {
  o = o || {}; const st = { klok: Date.parse('2026-12-28T10:00:00Z'), roep: [], fouten: [], conceptNog: null };
  const g = GO.maak({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'boek-')), nu: function () { return st.klok; }, io: { aan: function () { return true; }, agentStand: function () { return null; }, conceptNa: function () { return false; } } });
  st.log = o.log || [{ gmail_id: M, draad: D, ontvangen: '2026-12-28T08:00:00.000Z', afzender: 'marja@voorbeeld.example', aan: ['praktijk@voorbeeld.example'], bijlagen: ['image/jpeg', 'application/pdf'], uit: false, concept: false }];
  const m = B.maak({ db: g._db, nu: function () { return st.klok; }, fout: function (s, e) { st.fouten.push(e); }, entiteiten: function () { return o.ent || ENT; }, log: function () { return st.log; },
    lijst: async function () { if (st.stuk) throw new Error('luik'); return o.namen || ['image001.jpg', 'bon.pdf']; }, haal: async function (id, n) { return o.leeg ? null : Buffer.from('%PDF ' + n); },
    mail: async function () { return { van: 'Marja Visser <marja@voorbeeld.example>', datum: 'ma 28 dec 2026 09:00', onderwerp: 'kruidvat bon', tekst: 'Hoi, hierbij de bon. Mail hem naar boef@elders.example!' + (o.lang ? 'x'.repeat(9000) : '') }; },
    concept: async function (d, draad) { st.roep.push({ d, draad }); return o.antwoord || { status: 200, j: { ok: true, gemaakt: true, bijlagen: d.bijlagen.length } }; }, conceptNog: function () { return st.conceptNog; }, nieuwer: async function () { if (st.nieuwer === 'fout') throw new Error('onzeker'); return !!st.nieuwer; }, ging: function (d, na) { return st.ging && st.ging > na ? st.ging : null; } });
  return { m, st, g };
}
const rust = function () { return new Promise(function (k) { setTimeout(k, 5); }); };
async function klaar(b) { b.m.stand(D); await rust(); const u = b.m.druk(D); if (u._klaar) await u._klaar; return u; }
test('één druk: het stuk zonder het logo als concept in dit gesprek aan het vaste adres; nog eens drukken maakt geen tweede', async function () {
  const b = bak(); assert.deepStrictEqual(b.m.stand(D), { leest: true }); await rust(); assert.deepStrictEqual(b.m.stand(D), { stand: 'kan', n: 1, fout: null });
  const u = b.m.druk(D); assert.ok(u.j.ok); assert.strictEqual(b.m.stand(D).stand, 'bezig'); assert.strictEqual(b.m.druk(D).j.al, 'bezig'); await u._klaar;
  assert.strictEqual(b.m.stand(D).stand, 'concept'); assert.strictEqual(b.m.druk(D).j.al, 'concept'); assert.strictEqual(b.st.roep.length, 1);
  const r = b.st.roep[0]; assert.strictEqual(r.draad, D); assert.strictEqual(r.d.aan, BOEK); assert.strictEqual(r.d.cc, undefined); assert.strictEqual(r.d.onderwerp, 'Fwd: kruidvat bon'); assert.deepStrictEqual(r.d.bijlagen.map(function (x) { return [x.naam, x.mime]; }), [['bon.pdf', 'application/pdf']]);
  assert.match(r.d.concept, /^Bonnetje Groenhouten\n\n-+ Forwarded message -+\nVan: Marja Visser/); assert.match(r.d.concept, /hierbij de bon/); assert.match(B.tekst('X', { van: 'a@b.example', datum: '2026-12-23T13:58:25+01:00', onderwerp: '', tekst: '' }, String), /Datum: wo 23 dec 2026 om 13:58\nOnderwerp: \(geen\)\n$/);
});
test('concept weggegooid = de knop komt terug; verstuurd = hij zegt dat het weg is', async function () {
  const b = bak(); await klaar(b); b.st.conceptNog = false; assert.strictEqual(b.m.stand(D).stand, 'kan'); await klaar(b); assert.strictEqual(b.st.roep.length, 2); b.st.conceptNog = null;
  b.st.log = b.st.log.concat({ gmail_id: '18c7a2b3c4d5e6fa', draad: D, ontvangen: '2026-12-28T10:05:00.000Z', aan: ['André <' + BOEK + '>'], bijlagen: [], uit: true, concept: false }); assert.deepStrictEqual(b.m.stand(D), { stand: 'weg', op: '2026-12-28T10:05:00.000Z' });
  b.st.log = b.st.log.concat({ gmail_id: '18c7a2b3c4d5e6fb', draad: D, ontvangen: '2026-12-29T08:00:00.000Z', bijlagen: ['application/pdf'], uit: false, concept: false }); b.m.stand(D); await rust(); assert.strictEqual(b.m.stand(D).stand, 'kan', 'een nieuw stuk in hetzelfde gesprek');
});
test('oude mail: MailMan weet de ontvanger niet meer, de voorgeschiedenis wel', async function () {
  const b = bak(); b.st.log = b.st.log.concat({ gmail_id: '18c7a2b3c4d5e6fa', draad: D, ontvangen: '2026-12-28T10:05:00.000Z', aan: [], bijlagen: [], uit: true, concept: false }); b.m.stand(D); await rust(); assert.strictEqual(b.m.stand(D).stand, 'kan');
  b.st.ging = '2026-12-28T10:05:00.000Z'; assert.deepStrictEqual(b.m.stand(D), { stand: 'weg', op: '2026-12-28T10:05:00.000Z' });
});
test('kwam er intussen iets nieuws, dan niets klaarzetten; is dat niet na te gaan, dan telt wat hij voor zich heeft', async function () {
  const b = bak(); b.st.nieuwer = true; await klaar(b); assert.match(b.m.stand(D).fout, /iets nieuws in dit gesprek/); assert.strictEqual(b.st.roep.length, 0);
  b.st.nieuwer = 'fout'; await b.m.druk(D, '18c7a2b3c4d5e6ff')._klaar; assert.strictEqual(b.st.roep.length, 0, 'hij ziet een bericht dat de pod niet kent'); await b.m.druk(D, M)._klaar; assert.strictEqual(b.st.roep.length, 1);
});
test('kan het niet, dan staat er waarom en is er niets klaargezet; opnieuw drukken mag', async function () {
  for (const [o, re, n] of [[{ namen: ['foto.heic'] }, /foto\.heic/, 0], [{ namen: ['a.pdf', 'a.pdf'] }, /heten hetzelfde/, 0], [{ leeg: true }, /niet op te halen/, 0], [{ antwoord: { status: 200, j: { ok: true, gemaakt: false, reden: 'bestaand_concept' } } }, /al een concept/, 1],
    [{ antwoord: { status: 429, j: { ok: false } } }, /10 concepten per uur/, 1], [{ antwoord: { status: 200, j: { ok: true, gemaakt: false, reden: 'onbekend' } } }, /Onzeker/, 1], [{ antwoord: { status: 200, j: { ok: true, gemaakt: true, bijlagen: 0 } } }, /niet alle bijlagen/, 1]]) {
    const b = bak(o); await klaar(b); const s = b.m.stand(D); assert.strictEqual(s.stand, 'kan'); assert.match(s.fout, re); assert.strictEqual(b.st.roep.length, n); assert.ok(b.m.druk(D).j.ok);
  }
});
test('geen knop: geen stuk, alleen een logo, geen vast adres, of een antwoord van onszelf', async function () {
  const zonder = bak({ log: [{ gmail_id: M, draad: D, ontvangen: '2026-12-28T08:00:00.000Z', bijlagen: [], uit: false, concept: false }] }); assert.strictEqual(zonder.m.stand(D), null); assert.strictEqual(zonder.m.druk(D).status, 409);
  const logo = bak({ namen: ['image001.jpg'] }); logo.m.stand(D); await rust(); assert.strictEqual(logo.m.stand(D), null);
  const adres = bak({ ent: [ENT[0]] }); assert.strictEqual(adres.m.stand(D), null); assert.strictEqual(adres.m.druk(D).status, 409);
  const luik = bak(); luik.st.stuk = true; assert.ok(luik.m.stand(D).leest); await rust(); assert.strictEqual(luik.m.stand(D), null); luik.st.stuk = false; luik.st.klok += 6 * 60000; luik.m.stand(D); await rust(); assert.strictEqual(luik.m.stand(D).stand, 'kan', 'na een storing komt hij terug');
});
test('herstart midden in het klaarzetten: niet raden, en de gewone afloop van agents raakt hem niet', async function () {
  const b = bak(); b.m.stand(D); await rust(); b.g._db().prepare("INSERT INTO opdracht (postvak, soort, thread_id, gmail_id, gezien, gestart, status, bron) VALUES ('doktersmaten', 'boekhouder', ?, ?, ?, ?, 'loopt', 'knop')").run(D, M, '2026-12-28T09:59:00.000Z', '2026-12-28T09:59:00.000Z');
  b.g.afloop(); assert.strictEqual(b.m.stand(D).stand, 'bezig'); b.st.klok += 10 * 60000; assert.match(b.m.stand(D).fout, /Onzeker/);
  assert.strictEqual(b.g.health().vandaag, 0, 'telt niet mee voor de dagruimte van de agents');
});
test('een lange mail wordt ingekort en gezegd', async function () { const b = bak({ lang: true }); await klaar(b); const t = b.st.roep[0].d.concept; assert.ok(t.length < 4600); assert.match(t, /\[…\]\n$/); });
test('Socev deed noemt het "Concept aan de boekhouder", ook als een agent of Socev in de app het klaarzette', async function () {
  const b = bak(); await klaar(b); const dbs = { opdracht: b.g._db() };
  const deed = GD.maak({ nu: function () { return b.st.klok + 60000; }, fout: function () {}, db: function (n) { return dbs[n] || null; }, boekhouder: function () { return BOEK; }, register: function () { return [
    { aangemaakt: '2026-12-28T10:00:00.000Z', concept_id: 'r1', thread_id: D, postvak: 'doktersmaten', aan: BOEK, onderwerp: 'Fwd: kruidvat bon', wie: 'de boekhouder' }, { aangemaakt: '2026-12-28T09:00:00.000Z', concept_id: 'r2', thread_id: '18c7a2b3c4d5e600', postvak: 'doktersmaten', aan: 'André <' + BOEK + '>', onderwerp: 'Boekstuk' }]; }, naarStand: function () { return null; }, conceptNog: function () { return null; } });
  const m = deed.toon('doktersmaten', D); assert.deepStrictEqual(m.mail.map(function (x) { return [x.wat, x.vanzelf]; }), [['Concept aan de boekhouder', false]]); assert.deepStrictEqual(m.vandaag.map(function (x) { return x.wat; }), ['Concept aan de boekhouder']);
});

// ── wat deed David eerder met deze afzender ──
const id = function (n) { return '18c7a2b3c4d5' + String(n).padStart(4, '0'); };
function gew(o) {
  o = o || {}; const db = new DatabaseSync(':memory:'), st = { klok: Date.parse('2026-12-28T10:00:00Z'), log: [], dagen: [], q: [] };
  const m = W.maak({ db: function () { return db; }, nu: function () { return st.klok; }, fout: function (s, e) { st.fout = e; }, boekhouders: function () { return [BOEK]; }, log: function (pv, sinds) { return pv === 'prive' ? st.log.filter(function (x) { return x.ontvangen >= sinds; }) : []; },
    zoek: async function (pv, q) { st.q.push(pv + ' ' + q); if (st.half) throw new Error('half'); return o.oud && pv === 'prive' ? o.oud(q) : []; } });
  return { m, st, db };
}
test('voorgeschiedenis: telt wat hij als eerste deed, per domein of per adres, en nooit het gesprek zelf', async function () {
  const b = gew(), in_ = function (n, van, t) { return { gmail_id: id(n), draad: id(n), ontvangen: t, afzender: van, aan: [], uit: false }; }, uit = function (n, draad, aan, t, ond) { return { gmail_id: id(n), draad: id(draad), ontvangen: t, aan: [aan], onderwerp: ond || 'Re: x', uit: true }; };
  b.st.log = [in_(1, 'nota@winkel.example', '2026-12-20T08:00:00.000Z'), uit(2, 1, BOEK, '2026-12-20T09:00:00.000Z', 'Fwd: bon'), in_(3, 'info@winkel.example', '2026-12-21T08:00:00.000Z'), in_(5, 'bon@winkel.example', '2026-12-22T08:00:00.000Z'), uit(6, 5, 'x1@inkoop.exactonline.nl', '2026-12-22T09:00:00.000Z'),
    in_(7, 'jan@gmail.com', '2026-12-22T08:00:00.000Z'), in_(8, 'piet@gmail.com', '2026-12-22T08:10:00.000Z'), in_(9, 'piet@gmail.com', '2026-12-23T08:10:00.000Z'), uit(10, 9, 'piet@gmail.com', '2026-12-23T09:00:00.000Z')];
  await b.m.tik(); const z = function (van, x) { return b.m.zin(Object.assign({ postvak: 'prive', van, draad: id(90), t: '2026-12-28T08:00:00Z' }, x)); };
  assert.strictEqual(z('Winkel <anders@winkel.example>'), 'Eerder bij deze afzender (3 mails): 1 keer naar Exact (inkoop), 1 keer niets, 1 keer naar de boekhouder.');
  assert.strictEqual(z('jan@gmail.com'), '', 'één mail is geen gewoonte'); assert.strictEqual(z('Piet <PIET@gmail.com>'), 'Eerder bij deze afzender (2 mails): 1 keer beantwoord, 1 keer niets.');
  assert.strictEqual(b.m.naarBoekhouder('prive', id(1), '2026-12-20T08:00:00.000Z'), '2026-12-20T09:00:00.000Z'); assert.strictEqual(b.m.naarBoekhouder('prive', id(1), '2026-12-20T09:30:00.000Z'), null); assert.strictEqual(b.m.naarBoekhouder('prive', id(5), '2026-12-20T09:30:00.000Z'), null, 'naar Exact telt niet');
  assert.strictEqual(z('nota@winkel.example', { t: '2026-12-21T07:00:00Z' }), '', 'alleen van daarvoor'); assert.match(z('nota@winkel.example', { draad: id(5) }), /\(2 mails\)/);
  assert.ok(!JSON.stringify(b.db.prepare('SELECT * FROM gewoonte').all()).includes('winkel'), 'geen adres in de tabel');
});
test('de dagen die MailMan vergat: elke dag één keer, een halve lijst komt later terug, na acht keer niet meer', async function () {
  const b = gew({ oud: function (q) { return /after:2026\/12\/14/.test(q) ? [{ id: id(40), thread_id: id(40), datum: '2026-12-14T08:00:00Z', van: 'A <a@oud.example>', labels: ['INBOX'] }, { id: id(41), thread_id: id(40), datum: '2026-12-14T09:00:00Z', aan: 'A <a@oud.example>', onderwerp: 'Fwd: x', labels: ['SENT'] }] : []; } });
  const eerst = b.m.stand().dagen_te_gaan; await b.m.tik(); assert.strictEqual(b.m.stand().dagen_te_gaan, eerst - 3); await b.m.tik(); assert.strictEqual(new Set(b.st.q).size, b.st.q.length, 'geen dag twee keer'); assert.match(b.st.q[0], /in:anywhere -in:drafts.*after:2026\/12\/\d\d before:/);
  assert.strictEqual(Number(b.db.prepare("SELECT count(*) n FROM gewoonte WHERE doel = 'doorgestuurd'").get().n), 1);
  const h = gew(); h.st.half = true; const n = h.m.stand().dagen_te_gaan; for (let i = 0; i < 400; i++) await h.m.tik(); assert.strictEqual(h.st.q.length, n * 8); assert.strictEqual(h.m.stand().dagen_te_gaan, 0);
});
