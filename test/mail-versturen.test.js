'use strict';
// test/mail-versturen.test.js — wv5306: de knop Versturen. Kern (mail-versturen.js) met een nagebootste Gmail, en de codeknopen van de n8n-workflow als ze er staan. Alles verzonnen.
//   node --no-warnings --test test/mail-versturen.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-versturen-')); process.on('exit', function () { fs.rmSync(tmp, { recursive: true, force: true }); });
const M = require('../mail-versturen.js'), { htmlTekst } = require('../mail-tekst.js');
const G = function (n) { return '18c7a2b3c4d5' + String(1000 + n); }, sha = function (t) { return crypto.createHash('sha256').update(t).digest('hex'); }; let map = 0;
function mail(o) { return Object.assign({ kop: { from: ['"D. Proef" <david@voorbeeld.nl>'], to: ['"Proef, Lot" <lot@voorbeeld.nl>, b@voorbeeld.nl'], cc: ['c@voorbeeld.nl'], subject: ['=?utf-8?Q?Herinnering_caf=C3=A9?='] }, tekst: ['plat'], html: ['<div>Hoi Lot,<br><br>Lukt het?</div>'], bijlagen: [{ naam: 'stuk.pdf', bytes: 1200 }] }, o); }
function opzet(dir) {
  dir = dir || path.join(tmp, String(++map)); fs.mkdirSync(dir, { recursive: true });
  const s = { t: Date.parse('2026-12-28T13:00:00Z'), aan: true, concepten: new Map(), gmail: new Map(), verzonden: [], calls: [], na: [], fouten: [], naUit: { kaart: true, wachter: true, dicht: [7] }, ervoor: null, erna: null, nr: 0, pas: null };
  const luik = async function (pv, b) {
    s.calls.push(pv + ' ' + b.opdracht); if (s.ervoor) { const u = await s.ervoor(b); if (u) return u; }
    const c = s.gmail.get(b.concept_id), uit = function (j) { return { status: 200, j }; };
    if (b.opdracht === 'lees') return uit(c ? Object.assign({ ok: true, bericht_id: c.bericht, thread_id: c.draad, sha: sha(c.bericht) }, c.mail) : { ok: false, reden: 'geen_concept' });
    if (b.opdracht === 'kijk') return uit({ ok: true, concept: c ? 'staat' : 'weg', verzonden: s.verzonden.filter(function (m) { return m.op >= b.sinds; }) });
    if (!c) return uit({ ok: false, reden: 'geen_concept', verstuurd: false });
    if (c.bericht !== b.bericht_id || sha(c.bericht) !== b.sha) return uit({ ok: false, reden: 'veranderd', verstuurd: false });
    s.pas = b; if (!s.v.pasToets(b).ok) return uit({ ok: false, reden: 'pas', verstuurd: false });
    s.gmail.delete(b.concept_id); const id = G(700 + (++s.nr)); s.verzonden.push(Object.assign({ id, op: s.t }, c.mail));
    if (s.erna) { const u = await s.erna(id); if (u) return u; }
    return uit({ ok: true, verstuurd: true, verstuurd_id: id, in_verzonden: true });
  };
  s.dir = dir; s.luik = luik;
  s.start = function () { s.v = M.maak({ dir, nu: function () { return s.t; }, fout: function (a, e) { s.fouten.push(a + ' ' + (e && e.message)); }, log: function () {}, aan: function () { return s.aan; }, alleen: function () { return s.alleen || ''; }, luik, tekst: htmlTekst,
    eigen: function (pv, w) { return Array.from(s.concepten.values()).find(function (c) { return c.postvak === pv && (w.id ? c.concept_id === w.id : c.draad === w.draad); }) || null; }, na: async function (v) { s.na.push(v); return s.naUit; } }); };
  s.start();
  s.maak = function (n, pv, m) { const id = 'r-10000' + n; s.concepten.set(id, { postvak: pv || 'prive', concept_id: id, draad: G(n), uitkomst: null }); s.gmail.set(id, { draad: G(n), bericht: G(n + 500), mail: m || mail() }); return id; };
  s.druk = function (t, o) { let vers = o && 'vers' in o ? o.vers : (s.t += 1000); return s.v.stuur({ toon: t.j.toon, sha: t.j.sha, kaart: 7 }, { apparaat: o && o.apparaat || 'tel', vers: function () { return vers; }, verbruik: function () { vers = 0; } }); };
  s.tel = function (w) { return s.calls.filter(function (x) { return x.endsWith(' ' + w); }).length; };
  return s;
}
test('gewone weg: tonen, vingerafdruk, één verzending, kaart en wachter pas daarna', async function () {
  const s = opzet(), id = s.maak(1, 'doktersmaten'); assert.strictEqual(s.v.lijst([G(1), G(2)]).length, 1); assert.strictEqual(s.v.stand(G(1)).stand, 'kan');
  const t = await s.v.toon(id, 'tel'); assert.strictEqual(t.status, 200);
  assert.deepStrictEqual([t.j.mail.aan, t.j.mail.cc, t.j.mail.onderwerp, t.j.mail.tekst, t.j.mail.bijlagen[0].naam], [['"Proef, Lot" <lot@voorbeeld.nl>', 'b@voorbeeld.nl'], ['c@voorbeeld.nl'], 'Herinnering café', 'Hoi Lot,\n\nLukt het?', 'stuk.pdf']);
  assert.strictEqual(s.na.length, 0); const r = await s.druk(t); assert.deepStrictEqual([r.status, r.j.nu.stand, r.j.nu.zin], [200, 'verstuurd', 'Verstuurd om 14:00']);
  assert.strictEqual(s.na.length, 1); assert.deepStrictEqual([s.na[0].kaart, s.na[0].draad, s.na[0].om], [7, G(1), '14:00']); assert.strictEqual(s.v.stand(G(1)).stand, 'verstuurd');
  assert.strictEqual((await s.v.toon(id, 'tel')).status, 409); assert.strictEqual((await s.druk(t)).j.reden, 'verlopen'); assert.deepStrictEqual(s.calls, ['doktersmaten lees', 'doktersmaten verstuur']); assert.deepStrictEqual(s.fouten, []);
  assert.strictEqual(fs.statSync(path.join(s.dir, 'mail-versturen.sqlite')).mode & 0o777, 0o600);
});
test('dubbel tikken en twee apparaten tegelijk geven één verzending', async function () {
  const s = opzet(), id = s.maak(1), a = await s.v.toon(id, 'tel'), b = await s.v.toon(id, 'pc'); s.t += 1000; const v = { vers: s.t };
  const u = await Promise.all([s.druk(a, v), s.druk(a, v), s.druk(b, { vers: s.t, apparaat: 'pc' })]);
  assert.deepStrictEqual(u.map(function (x) { return x.status; }), [200, 409, 409]); assert.strictEqual(s.tel('verstuur'), 1); assert.strictEqual(s.verzonden.length, 1);
});
test('vingerafdruk van vóór het tonen, geen vingerafdruk, ander apparaat, andere sha, te oud getoond: niets', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel');
  for (const vers of [0, s.t, s.t - 60000]) { const r = await s.druk(t, { vers }); assert.deepStrictEqual([r.status, r.j.vers_nodig], [403, true]); }
  assert.strictEqual((await s.druk(t, { vers: s.t + 1, apparaat: 'pc' })).j.reden, 'verlopen'); assert.strictEqual((await s.druk({ j: { toon: t.j.toon, sha: 'f'.repeat(64) } })).j.reden, 'verlopen');
  s.t += 16 * 60000; assert.strictEqual((await s.druk(t)).j.opnieuw, true); assert.strictEqual(s.tel('verstuur'), 0);
});
test('gewijzigd na het tonen: niet versturen, opnieuw tonen, en daarna gaat de nieuwe versie', async function () {
  const s = opzet(), id = s.maak(1); let t = await s.v.toon(id, 'tel'); s.gmail.get(id).bericht = G(900); s.gmail.get(id).mail = mail({ html: ['Anders'] });
  const r = await s.druk(t); assert.deepStrictEqual([r.status, r.j.reden, r.j.opnieuw, s.verzonden.length], [409, 'veranderd', true, 0]);
  assert.strictEqual(s.v.stand(G(1)).stand, 'kan'); t = await s.v.toon(id, 'tel'); assert.strictEqual(t.j.mail.tekst, 'Anders'); assert.strictEqual((await s.druk(t)).j.nu.stand, 'verstuurd'); assert.strictEqual(s.verzonden.length, 1);
});
test('time-out nadat Gmail verstuurde: onzeker, nakijken vindt precies deze mail, nooit een tweede', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.erna = async function () { throw new Error('timeout'); };
  assert.strictEqual((await s.druk(t)).j.nu.stand, 'onzeker'); assert.strictEqual(s.na.length, 0); assert.strictEqual((await s.v.toon(id, 'tel')).j.reden, 'al');
  await s.v.tik(); assert.strictEqual(s.tel('kijk'), 0); s.t += 21000; await s.v.tik(); assert.strictEqual(s.v.stand(G(1)).stand, 'verstuurd'); assert.strictEqual(s.na.length, 1); assert.strictEqual(s.tel('verstuur'), 1);
});
test('een ander verzonden bericht in het gesprek is geen bewijs (Codex MOET 1)', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.erna = async function () { s.verzonden = [Object.assign({ id: G(999), op: s.t }, mail({ html: ['Iets anders'] }))]; return { status: 0, j: null }; };
  await s.druk(t); for (let k = 0; k < 400; k++) { s.t += 20000; await s.v.tik(); }
  assert.strictEqual(s.tel('kijk'), 5); const v = s.v.stand(G(1)); assert.strictEqual(v.stand, 'onzeker'); assert.match(v.zin, /niet bij Verzonden/); assert.strictEqual(s.na.length, 0); assert.strictEqual(s.tel('verstuur'), 1);
});
test('time-out vóór Gmail: pas na vier minuten "niet weggegaan", daarna mag hij opnieuw', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.ervoor = async function (b) { if (b.opdracht === 'verstuur') return { status: 502, j: null }; };
  assert.strictEqual((await s.druk(t)).j.nu.stand, 'onzeker'); s.t += 61000; await s.v.tik(); await s.v.tik(); assert.strictEqual(s.v.stand(G(1)).stand, 'onzeker');
  s.t += 190000; await s.v.tik(); assert.match(s.v.stand(G(1)).zin, /niet weggegaan/); s.ervoor = null; assert.strictEqual((await s.druk(await s.v.toon(id, 'tel'))).j.nu.stand, 'verstuurd'); assert.strictEqual(s.verzonden.length, 1);
});
test('200 zonder SENT is niet verstuurd-gezegd; nakijken op het bericht-id', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.erna = async function (x) { return { status: 200, j: { ok: true, verstuurd: true, verstuurd_id: x, in_verzonden: false } }; };
  assert.strictEqual((await s.druk(t)).j.nu.stand, 'onzeker'); s.t += 21000; await s.v.tik(); assert.strictEqual(s.v.stand(G(1)).stand, 'verstuurd');
});
test('herstart midden in de verzending: onzeker, en geen tweede', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.erna = function () { return new Promise(function () {}); }; s.druk(t); await new Promise(setImmediate);
  s.start(); assert.strictEqual(s.v.stand(G(1)).stand, 'bezig'); assert.strictEqual((await s.v.toon(id, 'tel')).j.reden, 'al'); s.t += 151000; await s.v.tik(); assert.strictEqual(s.v.stand(G(1)).stand, 'verstuurd'); assert.strictEqual(s.tel('verstuur'), 1);
});
test('pas: één keer, 90 seconden, alleen dit concept, en niet als de schakelaar intussen uit ging', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); let u = [];
  s.ervoor = async function (b) { if (b.opdracht !== 'verstuur') return; u.push(s.v.pasToets(Object.assign({}, b, { concept_id: 'r-999999' })).ok, s.v.pasToets(b).ok); return { status: 200, j: { ok: false, reden: 'pas', verstuurd: false } }; };
  assert.strictEqual((await s.druk(t)).j.reden, 'pas'); assert.deepStrictEqual(u, [false, false]); u = [];
  for (const f of [function () { s.t += 91000; }, function () { s.aan = false; }]) { s.aan = true; const w = await s.v.toon(id, 'tel'); s.ervoor = async function (b) { if (b.opdracht !== 'verstuur') return; f(); u.push(s.v.pasToets(b).ok); return { status: 200, j: { ok: false, reden: 'pas', verstuurd: false } }; }; await s.druk(w); s.ervoor = null; }
  assert.deepStrictEqual(u, [false, false]); s.aan = true; await s.druk(await s.v.toon(id, 'tel')); assert.strictEqual(s.v.pasToets(s.pas).ok, false);
});
test('uit, niet van Socev, geen ontvanger, weggegooid, plafond', async function () {
  const s = opzet(), id = s.maak(1), t = await s.v.toon(id, 'tel'); s.aan = false; assert.strictEqual((await s.druk(t)).j.reden, 'uit'); assert.strictEqual((await s.v.toon(id, 'tel')).j.reden, 'uit'); assert.deepStrictEqual(s.v.lijst([G(1)]), []);
  s.aan = true; assert.strictEqual((await s.v.toon('r-555555', 'tel')).j.reden, 'geen_eigen'); const leeg = s.maak(2, 'prive', mail({ kop: { subject: ['x'] } })), l = await s.v.toon(leeg, 'tel'); assert.strictEqual(l.j.toon, null); assert.match(l.j.fout, /ontvanger/);
  s.gmail.delete(id); assert.strictEqual((await s.v.toon(id, 'tel')).j.reden, 'geen_concept'); assert.strictEqual(s.v.stand(G(1)), null);
  for (let k = 10; k < 10 + M.DAG_MAX; k++) assert.strictEqual((await s.druk(await s.v.toon(s.maak(k), 'tel'))).status, 200); const n = s.tel('verstuur');
  assert.strictEqual((await s.druk(await s.v.toon(s.maak(90), 'tel'))).status, 429); assert.strictEqual(s.tel('verstuur'), n);
});
test('kaart of wachter lukt niet meteen: later nog eens, de mail niet', async function () {
  const s = opzet(), id = s.maak(1); s.naUit = { kaart: false, wachter: true }; const r = await s.druk(await s.v.toon(id, 'tel')); assert.deepStrictEqual([r.j.nu.stand, r.j.nu.kaarten], ['verstuurd', []]);
  s.naUit = { kaart: true, wachter: true, dicht: [7] }; s.t += 21000; await s.v.tik(); s.t += 60000; await s.v.tik(); assert.strictEqual(s.na.length, 2); assert.deepStrictEqual(s.v.stand(G(1)).kaarten, [7]); assert.strictEqual(s.tel('verstuur'), 1);
});
test('proefstand: alleen een mail die enkel naar het eigen adres gaat', async function () {
  const s = opzet(), eigen = mail({ kop: { from: ['a@v.nl'], to: ['David <IK@voorbeeld.nl>'], subject: ['Proef'] } }), a = s.maak(1), p = s.maak(2, 'prive', eigen); s.concepten.get(p).aan = 'ik@voorbeeld.nl'; s.concepten.get(a).aan = 'lot@voorbeeld.nl';
  const t = await s.v.toon(a, 'tel'); s.alleen = 'ik@voorbeeld.nl'; assert.strictEqual(s.v.stand(G(1)), null); assert.strictEqual(s.v.stand(G(2)).stand, 'kan');
  assert.strictEqual((await s.v.toon(a, 'tel')).j.reden, 'proef'); assert.strictEqual((await s.druk(t)).j.reden, 'proef'); assert.strictEqual(s.tel('verstuur'), 0);
  s.gmail.get(p).mail = mail({ kop: { to: ['ik@voorbeeld.nl'], bcc: ['x@v.nl'] } }); assert.strictEqual((await s.v.toon(p, 'tel')).j.reden, 'proef'); s.gmail.get(p).mail = eigen; assert.strictEqual((await s.druk(await s.v.toon(p, 'tel'))).j.nu.stand, 'verstuurd');
});
test('waarschuwen, niet blokkeren: nog in te vullen en een genoemde bijlage', async function () {
  const s = opzet(), t = await s.v.toon(s.maak(1, 'prive', mail({ html: [], tekst: ['Bijgaand de brief. [nog in te vullen: datum]'], bijlagen: [] })), 'tel'); assert.strictEqual(t.j.let_op.length, 2); assert.ok(t.j.toon); assert.match(t.j.mail.tekst, /nog in te vullen/);
});
test('koppeling: welke kaart gaat dicht, en de standroute', async function () {
  const dir = path.join(tmp, 'deel'); fs.mkdirSync(dir, { recursive: true });
  const S = { gevraagd: [], appTeller: function () { return true; }, appStuur: function (r, st, j) { S.uit = j; },  podMap: path.join(__dirname, '..'), require, fs, path, CONCEPT_LEER_DIR: dir, SERVER_ECHT: false, conceptLeer: { eigen: function (pv, w) { S.gevraagd.push(w.draad); return null; } }, logError: function (a, e) { throw e; }, rolPrimair: function () { return true; }, schrijfLog: function () {} }, D = require('../server-delen/mail-versturen.js')(S);
  const P = function (id, soort, titel, stap, status) { return { id, soort, titel, stappen: [stap], status: status || 'open' }; }, l = 'https://mail.google.com/mail/?authuser=x@y.nl#all/' + G(1);
  const u = D.mvkKaarten([P(1, 'doen', 'Herinnering versturen', l), P(2, 'besluit', 'Versturen?', l), P(3, 'doen', 'Bel hem', l), P(4, 'doen', 'Bel hem', l), P(5, 'doen', 'Versturen', l + '9'), P(6, 'doen', 'Versturen', l, 'gedaan')], { draad: G(1), kaart: 4 });
  assert.deepStrictEqual(u.map(function (p) { return p.id; }), [1, 4]); 
  await D.appMailVersturen({}, { _app: {} }, {}, {}, { draden: [G(1), G(2), 'x', 5] }, 'POST /app/mail-versturen/stand'); assert.deepStrictEqual(S.uit, { ok: true, lijst: [] }); assert.deepStrictEqual(S.gevraagd, [G(1), G(1), G(2), G(2)]);
});
test('mailwachter: verstuurd = rust van vijf dagen, één keer, en een dichte of onbekende zaak blijft zoals hij is', async function () {
  let rij = { thread_id: G(1), status: 'gemeld', bevinding: 'oud' }, werk = [];
  const W = require('../wachter-kaarten.js').maak({ nu: function () { return 0; }, datum: function () { return '2026-12-28'; }, klok: function () { return '14:00'; }, lees: function () { return null; }, schrijf: function () {}, log: function () {}, rij: async function () { return rij; }, werk: async function (w, k, r, d) { werk.push([w, k, d]); rij = Object.assign({}, rij, d); return { n: 1 }; } });
  assert.strictEqual(await W.mailVerstuurd(G(1), 3, '14:00'), true); assert.strictEqual(await W.mailVerstuurd(G(1), 3, '14:00'), true); assert.strictEqual(werk.length, 1);
  assert.deepStrictEqual([werk[0][0], werk[0][2].volgende_check, werk[0][2].status], ['correspondentie', '2027-01-02', undefined]); assert.match(werk[0][2].bevinding, /^oud .*mail verstuurd om 14:00/);
  rij = { status: 'afgerond' }; assert.strictEqual(await W.mailVerstuurd(G(1), 4, '14:00'), true); rij = null; assert.strictEqual(await W.mailVerstuurd(G(1), 5, '14:00'), true); assert.strictEqual(werk.length, 1);
});
