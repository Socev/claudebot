'use strict';
// test/gmail-extensie.test.js — wv4900 Socev in Gmail: koppelen, handtekening, mailbox, één opdracht per draad en knop, vraag, merkjes, ontkoppelen.
// Echte controle van de apparaatsleutel (server-delen/apparaatsleutel.js) en echte opdrachtregistratie (gmail-opdracht.js, sqlite in een tmp-map).
// Alle gegevens verzonnen. node --test test/gmail-extensie.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-ext-'));
const sleutelDeel = require(path.join(ROOT, 'server-delen', 'apparaatsleutel.js'))({
  podMap: ROOT, require, APP_DATA: tmp, SP_CHAT: '0', appAudit: function () {}, appLeesJson: function (f, d) { return d; }, appSchrijfJson: function () {},
  appStaat: { sessies: {} }, appStandaard: function (a, b) { return path.join(tmp, b); }, appStuur: function () {}, crypto, fs, logError: function () {}, path,
  reqPath: function (req) { return req.url; }
});
const GO = require(path.join(ROOT, 'gmail-opdracht.js'));
const GE = require(path.join(ROOT, 'gmail-extensie.js'));
const GRONDWET = 'GRONDWET-KERN v1 (verzonnen toetsblok) '.repeat(10);
const DRAAD = '18c7a2b3c4d5e6f7', DRAAD2 = '18c7a2b3c4d5e6f8', BERICHT = '18c7a2b3c4d5e6f9';
const PRIVE = 'proef@voorbeeld.nl';

function b64u(b) { return Buffer.from(b).toString('base64url'); }
async function sleutelpaar() { return crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']); }
async function jwk(p) { const j = await crypto.webcrypto.subtle.exportKey('jwk', p.publicKey); return { kty: j.kty, crv: j.crv, x: j.x, y: j.y }; }
// een verzoek zoals de extensie het stuurt (lib/teken.js): body-bytes, kop over methode/pad/tijd/nonce/hash
async function verzoek(paar, pad, body, opties) {
  opties = opties || {};
  const tekst = JSON.stringify(body);
  const hash = crypto.createHash('sha256').update(tekst).digest('base64url');
  const ts = String(Date.now() + (opties.scheef || 0)), nonce = b64u(crypto.randomBytes(16));
  const basis = ['socev-binding-v1', 'POST', pad, ts, nonce, hash, '-'].join('\n');
  const sig = Buffer.from(await crypto.webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, paar.privateKey, Buffer.from(basis)));
  const req = { method: 'POST', url: pad, headers: { 'x-app-binding': 'kop' in opties ? opties.kop : ('v1.' + ts + '.' + nonce + '.' + b64u(sig)), 'x-app-ua': 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0' } };
  return { req, d: JSON.parse(tekst), lichaam: opties.anderLichaam ? 'x'.repeat(43) : hash };
}

function opzet(traag) {
  const dir = fs.mkdtempSync(path.join(tmp, 'o-'));
  const starts = [];
  let plek = true;
  const conceptDraden = new Set();
  const naarRoep = [];
  const opdracht = GO.maak({ dir, io: {
    aan: function () { return true; }, grondwet: function () { return GRONDWET; }, jev: function () { return null; },
    agentStand: function () { return 'loopt'; }, conceptNa: function () { return false; },
    startAgent: async function (prompt, label) { starts.push({ prompt, label }); if (traag) await new Promise(function (r) { setTimeout(r, traag); }); return plek ? { ok: true, job_id: crypto.randomBytes(8).toString('hex') } : { ok: false, status: 429 }; }
  } });
  const io = {
    sleutel: sleutelDeel.appSleutelLees, check: sleutelDeel.appBindingCheck,
    gelijk: function (a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); },
    beschrijf: function () { return 'Chrome op Windows'; },
    laag: function (d) { return d === DRAAD ? { laag: 'jij', reden: 'vraagt_actie', inbox: true } : null; },
    laatste: function (d) { return d === DRAAD ? BERICHT : null; },
    conceptOpen: function (l) { return new Set(l.filter(function (x) { return conceptDraden.has(x); })); },
    naar: function (d) { naarRoep.push(d); return { status: 200, j: { ok: true, wacht: true, label: 'FACTUUR' } }; },
    knop: function (x) { return opdracht.knop(x); }, stand: function (d) { return opdracht.stand(d); }
  }, ext = GE.maak({ dir, prive: PRIVE, io });
  return { ext, io, opdracht, starts, conceptDraden, naarRoep, zetPlek: function (v) { plek = v; } };
}
async function koppel(o, paar) {
  const k = await verzoek(paar, '/app/gmail/ext/koppel', { sleutel: await jwk(paar), naam: 'Socev in Gmail' });
  const a = await o.ext.ext(k.req, 'koppel', k.d, k.lichaam);
  assert.strictEqual(a.status, 200, JSON.stringify(a.j));
  const b = o.ext.beheer('koppel', { code: a.j.code }, true);
  assert.strictEqual(b.status, 200, JSON.stringify(b.j));
  return a.j.ext;
}
async function roep(o, paar, soort, body) {
  const v = await verzoek(paar, '/app/gmail/ext/' + soort, body);
  return o.ext.ext(v.req, soort, v.d, v.lichaam);
}

test('koppelen: ongetekend of met een andere sleutel geweigerd; code alleen met verse vingerafdruk', async function () {
  const o = opzet(), paar = await sleutelpaar(), ander = await sleutelpaar();
  // getekend met een andere sleutel dan die hij aanmeldt
  const vals = await verzoek(ander, '/app/gmail/ext/koppel', { sleutel: await jwk(paar) });
  assert.strictEqual((await o.ext.ext(vals.req, 'koppel', vals.d, vals.lichaam)).status, 401);
  const geen = await verzoek(paar, '/app/gmail/ext/koppel', { sleutel: await jwk(paar) }, { kop: '' });
  assert.strictEqual((await o.ext.ext(geen.req, 'koppel', geen.d, geen.lichaam)).status, 401);
  const k = await verzoek(paar, '/app/gmail/ext/koppel', { sleutel: await jwk(paar), naam: 'x' });
  const a = await o.ext.ext(k.req, 'koppel', k.d, k.lichaam);
  assert.strictEqual(a.status, 200);
  assert.match(a.j.code, /^[A-HJ-NP-Z2-9]{6}$/);
  // vóór bevestigen: stand = wacht, draad = 403 koppel
  const st = await roep(o, paar, 'stand', { ext: a.j.ext });
  assert.deepStrictEqual([st.j.gekoppeld, st.j.wacht, st.j.code], [false, true, a.j.code]);
  const dr = await roep(o, paar, 'draad', { ext: a.j.ext, account: PRIVE, draad: DRAAD });
  assert.strictEqual(dr.status, 403); assert.strictEqual(dr.j.koppel, true);
  // app: lijst toont de aanvraag; zonder verse vingerafdruk 403 vers_nodig; verkeerde code 400
  assert.strictEqual(o.ext.beheer('lijst', {}, false).j.aanvraag.code, a.j.code);
  const nv = o.ext.beheer('koppel', { code: a.j.code }, false);
  assert.strictEqual(nv.status, 403); assert.strictEqual(nv.j.vers_nodig, true);
  assert.strictEqual(o.ext.beheer('koppel', { code: 'AAAAAA' }, true).status, 400);
  const ok = o.ext.beheer('koppel', { code: a.j.code.toLowerCase().slice(0, 3) + ' ' + a.j.code.slice(3) }, true);
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.j));
  assert.strictEqual((await roep(o, paar, 'stand', { ext: a.j.ext })).j.gekoppeld, true);
  // nogmaals koppel met dezelfde sleutel: al gekoppeld, geen nieuwe aanvraag
  const k2 = await verzoek(paar, '/app/gmail/ext/koppel', { sleutel: await jwk(paar) });
  const a2 = await o.ext.ext(k2.req, 'koppel', k2.d, k2.lichaam);
  assert.strictEqual(a2.j.gekoppeld, true); assert.strictEqual(o.ext.beheer('lijst', {}, false).j.aanvraag, null);
});

test('vijf verkeerde codes: aanvraag vervalt', async function () {
  const o = opzet(), paar = await sleutelpaar();
  const k = await verzoek(paar, '/app/gmail/ext/koppel', { sleutel: await jwk(paar) });
  const a = await o.ext.ext(k.req, 'koppel', k.d, k.lichaam);
  for (let i = 0; i < 5; i++) assert.strictEqual(o.ext.beheer('koppel', { code: 'ZZZZZ' + i }, true).status, 400);
  assert.strictEqual(o.ext.beheer('koppel', { code: a.j.code }, true).status, 409);
});

test('handtekening: herhaling, verkeerde body-hash, scheve klok en onbekende extensie geweigerd', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const v = await verzoek(paar, '/app/gmail/ext/draad', { ext: id, account: PRIVE, draad: DRAAD });
  assert.strictEqual((await o.ext.ext(v.req, 'draad', v.d, v.lichaam)).status, 200);
  const nog = await o.ext.ext(v.req, 'draad', v.d, v.lichaam);
  assert.strictEqual(nog.status, 401); assert.strictEqual(nog.j.binding, 'herhaling');
  const h = await verzoek(paar, '/app/gmail/ext/draad', { ext: id, account: PRIVE, draad: DRAAD }, { anderLichaam: true });
  assert.strictEqual((await o.ext.ext(h.req, 'draad', h.d, h.lichaam)).j.binding, 'handtekening');
  const s = await verzoek(paar, '/app/gmail/ext/draad', { ext: id, account: PRIVE, draad: DRAAD }, { scheef: 5 * 60000 });
  assert.strictEqual((await o.ext.ext(s.req, 'draad', s.d, s.lichaam)).j.binding, 'klok');
  // ander pad getekend dan gevraagd (draad-kop op doe)
  const p = await verzoek(paar, '/app/gmail/ext/draad', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' });
  p.req.url = '/app/gmail/ext/doe';
  assert.strictEqual((await o.ext.ext(p.req, 'doe', p.d, p.lichaam)).status, 401);
  assert.strictEqual(o.starts.length, 0);
  const onb = await roep(o, paar, 'draad', { ext: 'ffffffffffffffff', account: PRIVE, draad: DRAAD });
  assert.strictEqual(onb.status, 403);
});

test('andere mailbox: nette melding, geen opdracht', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const r = await roep(o, paar, 'doe', { ext: id, account: 'iemand@praktijk.example', draad: DRAAD, knop: 'antwoord' });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.j.bekend, false); assert.match(r.j.melding, /kent Socev/);
  assert.strictEqual(o.starts.length, 0);
});

test('draad: regel van MailMan, en dubbel klikken = één opdracht (ook na herladen)', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const d = await roep(o, paar, 'draad', { ext: id, account: PRIVE.toUpperCase(), draad: DRAAD });
  assert.strictEqual(d.j.socev.tekst, 'voor jou: vraagt iets van je');
  assert.strictEqual(d.j.concept, false);
  const [a, b] = await Promise.all([roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' }), roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' })]);
  assert.strictEqual(a.status, 200); assert.strictEqual(b.status, 200);
  assert.strictEqual(o.starts.length, 1, 'één agent');
  assert.strictEqual(o.starts[0].label, 'socev: Antwoord uit Gmail');
  assert.match(o.starts[0].prompt, /klikte in zijn privé-Gmail/);
  assert.match(o.starts[0].prompt, new RegExp('nieuwste bericht \\(gmail-id\\): ' + BERICHT));
  const c = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' });
  assert.strictEqual(c.j.al, true); assert.strictEqual(o.starts.length, 1);
  assert.strictEqual(c.j.draad.opdrachten.find(function (x) { return x.soort === 'antwoord'; }).status, 'loopt');
  // andere knop in hetzelfde gesprek terwijl de eerste loopt: wacht, geen tweede agent
  const z = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'zoekuit' });
  assert.ok(z.j.wacht); assert.strictEqual(o.starts.length, 1);
  // labelWeg biedt knop-rijen nooit aan MailMan aan
  o.opdracht._db().prepare("UPDATE opdracht SET status = 'klaar', klaar = ? WHERE soort = 'antwoord'").run(new Date().toISOString());
  assert.strictEqual(o.opdracht.labelWeg().length, 0);
});

test('antwoord bij een concept dat er al staat: niets starten; merkje concept klaar', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  o.conceptDraden.add(DRAAD);
  const r = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' });
  assert.strictEqual(r.j.al, 'concept'); assert.strictEqual(o.starts.length, 0);
  assert.strictEqual(r.j.draad.concept, true);
  const m = await roep(o, paar, 'merkjes', { ext: id, account: PRIVE, draden: [DRAAD, DRAAD2, 'geen-id'] });
  assert.deepStrictEqual(m.j.merkjes, { [DRAAD]: ['concept'] });
});

test('vraag: per vraag één opdracht, tekst in de opdracht; geen plek = wacht', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const leeg = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD2, knop: 'vraag', vraag: '   ' });
  assert.strictEqual(leeg.status, 400);
  const v1 = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD2, knop: 'vraag', vraag: 'Wat wil deze afzender van mij?' });
  assert.strictEqual(v1.status, 200); assert.strictEqual(o.starts.length, 1);
  assert.match(o.starts[0].prompt, /VRAAG VAN DAVID[^\n]*\nWat wil deze afzender van mij\?/);
  assert.strictEqual(o.starts[0].label, 'socev: Vraag uit Gmail');
  const v2 = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD2, knop: 'vraag', vraag: 'Wat wil deze afzender van mij?' });
  assert.strictEqual(v2.j.al, true); assert.strictEqual(o.starts.length, 1);
  o.zetPlek(false);
  const v3 = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'vraag', vraag: 'Andere vraag' });
  assert.ok(v3.j.wacht); assert.strictEqual(v3.j.opdracht.status, 'wacht');
  const st = await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD2 });
  assert.strictEqual(st.j.opdrachten.filter(function (x) { return x.soort === 'vraag'; }).length, 1);
  assert.strictEqual(st.j.opdrachten[0].vraag, 'Wat wil deze afzender van mij?');
});

test('snel antwoord (wv5107): de lezer begint samen met de poort; laat die iets anders toe dan uitzoeken, dan stopt hij; stroom = meteen terug, zonder stroom wacht de pod even', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar), runs = [], SN = require(path.join(ROOT, 'gmail-snel.js')), LU = require(path.join(ROOT, 'gmail-concept-luik.js')); let w = null, poort = 0, gelegd = 0;
  const luikIo = { eigenAdres: function () { return false; }, mailZoek: async function () { return []; } };
  const snel = SN.maak({ fout: function () {}, log: function () {}, aan: function () { return true; }, eigenAdres: luikIo.eigenAdres, gesprek: async function () { gelegd++; return { berichten: [{ id: BERICHT, thread_id: DRAAD, van: 'a@b.test', aan: 'x', datum: '2026-12-20', onderwerp: 'Proef', tekst: 'Het kost 12 euro.', labels: [], bijlagen: [] }] }; }, stukken: async function () { return []; }, luik: function () { return LU.maakLuik(luikIo, {}); }, link: function () { return 'https://mail.google.com/'; },
    draai: function (x, op) { const r = { op, gestopt: false }; r.klaar = new Promise(function (k) { r.af = k; }); runs.push(r); return { klaar: r.klaar, stop: function () { r.gestopt = true; r.af({ ok: false }); } }; } });
  o.io.snel = snel; o.opdracht.metSnel(snel); o.io.vak = { weeg: async function () { poort++; await new Promise(function (k) { setTimeout(k, 900); }); return w; } };
  const vraag = function (v, x) { return roep(o, paar, 'doe', Object.assign({ ext: id, account: PRIVE, draad: DRAAD, knop: 'vraag', vraag: v }, x)); };
  w = { doen: ['uitzoeken'], zelf: [], zin: 'uitzoeken wat het kost', door: 'model' };
  let r = await vraag('wat kost het?', { stroom: true }); assert.strictEqual(runs.length, 1, 'begon al tijdens de poort'); assert.strictEqual(r.j.draad.volg_ms, 700); assert.strictEqual(r.j.draad.opdrachten[0].fase, 'lezen'); assert.strictEqual(o.starts.length, 0);
  runs[0].op.tekst('Het kost 12'); let d = (await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD, stroom: true })).j; assert.strictEqual(d.opdrachten[0].tussen, 'Het kost 12');
  const t0 = Date.now(); setTimeout(function () { runs[0].af({ ok: true, tekst: 'Het kost 12 euro.' }); }, 300); d = (await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).j;   // een extensie van voor 0.13
  assert.ok(Date.now() - t0 >= 250); assert.deepStrictEqual([d.opdrachten[0].status, d.opdrachten[0].antwoord, d.volg_ms], ['klaar', 'Het kost 12 euro.', null]);
  setTimeout(function () { runs[1].af({ ok: true, tekst: 'Van a@b.test, op 20 december.' }); }, 1200); r = await vraag('van wie is dit?'); assert.strictEqual(r.j.draad.opdrachten[0].antwoord, 'Van a@b.test, op 20 december.', 'zonder stroom staat het antwoord er in één keer');
  w = { doen: ['concept'], zelf: [], zin: 'een antwoord klaarzetten', door: 'model' }; r = await vraag('zeg maar ja'); assert.strictEqual(runs[2].gestopt, true); assert.strictEqual(o.starts.length, 1, 'een concept maakt de agent');
  r = await vraag('Zoek dieper.'); assert.strictEqual(o.starts.length, 2); assert.match(o.starts[1].prompt, /van wie is dit\? \(zoek dieper\)/); assert.strictEqual(runs.length, 3, 'nu meteen de agent'); assert.strictEqual(poort, 3);
  w = { doen: [], zelf: ['betalen'], zin: '', door: 'model' }; r = await vraag('betaal dit'); assert.strictEqual(runs[3].gestopt, true); assert.strictEqual(o.starts.length, 2); assert.match(r.j.vak.zeg, /Betalen doe jij/); assert.strictEqual(gelegd, 1); assert.strictEqual(poort, 4);
});

test('open vak (wv5076): uitzoeken gaat door, wat iets verandert start niets en krijgt de knop; opzeggen bij een abonnement', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar); let w = null, abo = null;
  o.io.vak = { weeg: async function () { return w; } }; o.io.abonnement = { toon: function () { return abo; } };
  const vraag = function (v) { return roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'vraag', vraag: v }); };
  w = { doen: [], zelf: ['brain'], zin: '', door: 'model' }; let r = await vraag('in brain');
  assert.strictEqual(o.starts.length, 0); assert.deepStrictEqual([r.j.ok, r.j.vak.knop, r.j.opdracht], [true, 'brain', undefined]); assert.ok(r.j.wacht); assert.strictEqual(r.j.draad.opdrachten.length, 0);
  w = { doen: [], zelf: [], zin: '', door: 'model' }; r = await vraag('laat maar'); assert.strictEqual(o.starts.length, 0); assert.match(r.j.vak.zeg, /begreep/);
  w = { doen: ['concept'], zelf: ['versturen'], zin: 'een antwoord klaarzetten', door: 'model' }; r = await vraag('zeg ja en verstuur');
  assert.strictEqual(o.starts.length, 1); assert.match(r.j.vak.zeg, /Versturen doe jij/); assert.match(o.starts[0].prompt, /doe je NIET: versturen/); assert.strictEqual(r.j.opdracht.zin, 'een antwoord klaarzetten');
  assert.strictEqual(r.j.draad.feiten_bezig, true); assert.strictEqual(r.j.draad.opzeggen, null);   // abonnement wordt nog gelezen
  abo = true; const d = (await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).j; assert.strictEqual(d.opzeggen.zin, 'Uitzoeken hoe ik dit opzeg');
  w = { doen: ['uitzoeken'], zelf: [], zin: 'uitzoeken', door: 'model' }; r = await vraag(d.opzeggen.vraag); assert.strictEqual(o.starts.length, 2); assert.strictEqual(r.j.draad.opzeggen, null); assert.strictEqual(r.j.vak, undefined);
});

test('Naar Facturen/Brain via MailMan; onbekende knop 400', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const f = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'facturen' });
  assert.strictEqual(f.status, 200); assert.deepStrictEqual(o.naarRoep, [{ draad: DRAAD, naar: 'facturen', postvak: 'prive', bericht: null }]);
  assert.strictEqual((await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'verstuur' })).status, 400);
  assert.strictEqual((await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'archiveer' })).status, 400);
});

test('ontkoppelen: daarna geweigerd', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  assert.strictEqual(o.ext.beheer('lijst', {}, false).j.extensies.length, 1);
  assert.strictEqual(o.ext.beheer('ontkoppel', { id }, false).status, 200);
  const r = await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD });
  assert.strictEqual(r.status, 403); assert.strictEqual(r.j.koppel, true);
  // register bewaard met 0600 en zonder geheime sleuteldelen
  const f = fs.readdirSync(tmp).map(function (x) { return path.join(tmp, x, 'extensies.json'); }).filter(function (x) { return fs.existsSync(x); });
  assert.ok(f.length > 0);
  assert.strictEqual(fs.statSync(f[0]).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(f[0], 'utf8'), /"d"\s*:/);
});

test('socevRegel en code', function () {
  assert.strictEqual(GE.socevRegel({ laag: 'weg', reden: 'nieuwsbrief' }).tekst, 'kan weg: nieuwsbrief');
  assert.strictEqual(GE.socevRegel({ laag: 'jij', reden: 'slotje', slot: true }).tekst, 'voor jou (mogelijk medisch)');
  assert.strictEqual(GE.socevRegel({ laag: 'socev', reden: 'facturen', app_wacht: 'facturen' }).tekst, 'onderweg naar Facturen');
  assert.strictEqual(GE.socevRegel(null), null);
  assert.strictEqual(GE.codeSchoon(' ab-cd ef '), 'ABCDEF');
  assert.strictEqual(GE.schoonAccount('X@Y.nl'), 'x@y.nl');
  assert.strictEqual(GE.schoonAccount('geen adres'), '');
});

test('gelijktijdig (Codex MOET 2): twee knoppen op één draad tijdens een trage start = één agent', async function () {
  const o = opzet(80), paar = await sleutelpaar(), id = await koppel(o, paar);
  const r = await Promise.all([
    roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' }),
    roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'todo' }),
    roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' })
  ]);
  assert.ok(r.every(function (x) { return x.status === 200; }));
  assert.strictEqual(o.starts.length, 1, JSON.stringify(o.starts.map(function (x) { return x.label; })));
});

test('gelijktijdig (Codex ronde 2 ZOU 1): een tik terwijl de start van een knop nog wacht, start die rij niet nog eens', async function () {
  // vaste dagtijd (10:00 Amsterdam), werkend nep-luik zonder treffers, startAgent die pas doorgaat als de toets hem vrijgeeft
  const dir = fs.mkdtempSync(path.join(tmp, 't-'));
  const starts = [];
  let vrij = null;
  const opdracht = GO.maak({ dir, nu: function () { return Date.parse('2026-12-21T09:00:00Z'); }, io: {
    aan: function () { return true; }, grondwet: function () { return GRONDWET; }, jev: function () { return null; },
    agentStand: function () { return 'loopt'; }, conceptNa: function () { return false; },
    luik: async function () { return { mails: [], aantal: 0 }; },
    startAgent: async function (prompt, label) { starts.push(label); if (starts.length === 1) await new Promise(function (r) { vrij = r; }); return { ok: true, job_id: crypto.randomBytes(8).toString('hex') }; }
  } });
  // een tweede, gewone wachtende rij op een andere draad: bewijs dat de tik echt tot de startlus kwam
  opdracht._db().prepare("INSERT INTO opdracht (soort, thread_id, gmail_id, gezien, bron) VALUES ('todo', ?, ?, ?, 'knop')").run(DRAAD2, DRAAD2, '2026-12-21T08:59:00Z');
  const k = opdracht.knop({ soort: 'zoek_uit', draad: DRAAD, gmail_id: BERICHT });
  // wacht tot de knop zijn claim heeft gezet en in startAgent hangt
  for (let i = 0; i < 100 && !vrij; i++) await new Promise(function (r) { setTimeout(r, 5); });
  assert.ok(vrij, 'knop hangt in startAgent');
  assert.strictEqual(opdracht._db().prepare("SELECT status FROM opdracht WHERE soort = 'zoek_uit'").get().status, 'loopt');
  const t = await opdracht.tik();
  assert.strictEqual(t.stand, 'gekeken', JSON.stringify(t));
  assert.deepStrictEqual(starts, ['socev: Zoek uit vanuit Gmail', 'socev: Todo uit Gmail'], 'tik startte alleen de andere rij');
  vrij();
  const u = await k;
  assert.strictEqual(u.j.opdracht.status, 'loopt');
  assert.strictEqual(starts.length, 2);
});

test('wv5078: wat al een vaste knop heeft wordt een tip (die knop krijgt kleur), de rest komt ernaast; onder 60 geen kleur; het boekhoudersadres komt van de pod', async function () {
  const o = opzet(), paar = await sleutelpaar(), st = { l: [], bh: { stand: 'kan', n: 1 }, naar: {}, gedrukt: 0, adres: 'boek@kantoor.example', knop: [] };
  const v = function (n, soort, zeker) { return { id: String(n).repeat(16), soort, zin: 'Zin ' + soort, knop: 'Knop ' + soort, zeker: zeker == null ? 90 : zeker, stappen: [], bijlage: null }; };
  const kern = GE.maak({ dir: fs.mkdtempSync(path.join(tmp, 'tip-')), prive: PRIVE, io: { sleutel: sleutelDeel.appSleutelLees, check: sleutelDeel.appBindingCheck, gelijk: function (a, b) { return a === b; }, beschrijf: function () { return 'x'; }, laag: function () { return null; }, laatste: function () { return BERICHT; }, conceptOpen: function () { return new Set(); },
    naarStand: function () { return st.naar; }, knop: async function (x) { st.knop.push(x); return { status: 200, j: { ok: true } }; }, stand: function () { return st.st || []; }, voorstel: { toon: function () { return st.l && { lijst: st.l, gewoonte: 'Eerder bij deze afzender (4 mails): 4 keer naar de boekhouder.' }; }, vind: function (pv, d, id) { return Object.assign({ gmail_id: BERICHT }, st.l.find(function (y) { return y.id === id; })); }, vers: async function () { return { ok: true }; } },
    boekhouder: { stand: function () { return st.bh; }, druk: function (d, z) { st.gedrukt++; st.draad = d; assert.strictEqual(z, BERICHT); return { status: 200, j: { ok: true }, _klaar: Promise.resolve() }; }, adres: function () { return st.adres; } } } });
  const x = { ext: kern }, id = await koppel(x, paar), DM = GE.DOKTERSMATEN, kijk = async function (account) { return (await roep(x, paar, 'draad', { ext: id, account, draad: DRAAD })).j; };
  st.l = [v(1, 'boekhouder'), v(2, 'antwoord', 80)]; let j = await kijk(DM); assert.strictEqual(j.tip.knop, 'boekhouder'); assert.match(j.tip.waarom, /4 keer naar de boekhouder/); assert.deepStrictEqual(j.voorstellen, [], 'wv5132: een antwoord is de vaste knop, geen tweede'); assert.deepStrictEqual([j.antwoord.zin, j.antwoord.hoofd], ['Zin antwoord', false]); assert.strictEqual(j.boekhouder.stand, 'kan');
  st.bh = { stand: 'weg', op: 'x' }; j = await kijk(DM); assert.strictEqual(j.tip, null); st.bh = { leest: true }; j = await kijk(DM); assert.strictEqual(j.boekhouder, null); assert.strictEqual(j.feiten_bezig, true); st.bh = { stand: 'kan', n: 1 };
  st.l = [v(1, 'boekhouder', 45)]; assert.strictEqual((await kijk(DM)).tip, null, 'onder 60 geen kleur'); st.l = [v(1, 'antwoord', 59), v(2, 'taak')]; j = await kijk(PRIVE); assert.deepStrictEqual(j.voorstellen.map(function (y) { return [y.soort, y.zwak]; }), [['taak', true]]); assert.strictEqual(j.antwoord.hoofd, false); st.l = [v(1, 'antwoord')]; assert.strictEqual((await kijk(PRIVE)).antwoord.hoofd, true);
  st.l = [v(1, 'brain')]; assert.strictEqual((await kijk(PRIVE)).tip.knop, 'brain'); st.naar = { brain: 'in' }; j = await kijk(PRIVE); assert.strictEqual(j.tip, null); assert.strictEqual(j.voorstel, null); st.naar = {};
  st.l = [v(1, 'facturen')]; assert.strictEqual((await kijk(PRIVE)).tip.knop, 'facturen'); assert.strictEqual((await kijk(PRIVE)).boekhouder, null);
  st.l = [v(1, 'boekhouder')]; assert.strictEqual((await kijk(PRIVE)).voorstellen[0].soort, 'boekhouder'); const d = await roep(x, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'voorstel', voorstel: '1'.repeat(16), adres: 'boef@elders.example' }); assert.strictEqual(d.status, 200); assert.strictEqual(st.knop[0].voorstel.adres, 'boek@kantoor.example');
  st.adres = null; assert.strictEqual((await kijk(PRIVE)).voorstellen.length, 0); assert.strictEqual((await roep(x, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'voorstel', voorstel: '1'.repeat(16) })).status, 409);
  const b = await roep(x, paar, 'doe', { ext: id, account: DM, draad: DRAAD, knop: 'boekhouder', bericht: BERICHT }); assert.ok(b.j.ok); assert.strictEqual(st.gedrukt, 1); assert.strictEqual(st.draad, DRAAD); assert.ok(!('_klaar' in b.j)); assert.strictEqual((await roep(x, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'boekhouder' })).status, 400, 'alleen in Doktersmaten');
  assert.ok(!JSON.stringify(await kijk(DM)).includes('kantoor.example'), 'geen adres naar de extensie');
});
test('wv4942: Doktersmaten is een eigen postvak: zelfde draad-id, eigen opdracht; wel Naar Brain, geen Naar Facturen; de ronde alleen daar', async function () {
  const o = opzet(), paar = await sleutelpaar(), roepen = [], naarRoep = [];
  const ronde = { ronde: function () { return { ok: true, bekend: true, lijst: [], overig: [], weg: [], verzonden: [], versturen: { aan: false } }; }, aantal: function () { return 3; },
    overslaan: function (i, w) { roepen.push(['overslaan', i, w]); return { status: 200, j: { ok: true } }; }, terug: function (l) { roepen.push(['terug', l]); return { status: 200, j: { ok: true, terug: 0 } }; },
    stuur: function (l) { roepen.push(['stuur', l]); return { status: 409, j: { ok: false, uit: true, fout: 'Versturen staat nog niet aan.' } }; },
    draadRegel: function () { return { aantal: 3, regels: [] }; }, feiten: function (pv) { roepen.push(['feiten', pv]); return { betaald: null, geen_document: pv === 'doktersmaten', bezig: false }; } };
  const kern = GE.maak({ dir: fs.mkdtempSync(path.join(tmp, 'dm-')), prive: PRIVE, ronde, io: { sleutel: sleutelDeel.appSleutelLees, check: sleutelDeel.appBindingCheck,
    gelijk: function (a, b) { return a === b; }, beschrijf: function () { return 'x'; }, laag: function () { return { laag: 'jij', reden: 'vraagt_actie' }; }, laatste: function () { return BERICHT; },
    conceptOpen: function (l) { return new Set(l); }, naar: function (d) { naarRoep.push(d); return { status: 200, j: { ok: true } }; }, naarTerug: function (d) { naarRoep.push(Object.assign({ terug: true }, d)); return { status: 200, j: { ok: true } }; }, lijst: { stand: async function () { return { lijsten: [{ k: 'fac', n: 2 }], laadt: false }; }, vergeet: function () {} },
    knop: function (x) { return o.opdracht.knop(x); }, stand: function (d, pv) { return o.opdracht.stand(d, pv); } } });
  const x = { ext: kern }, id = await koppel(x, paar), DM = GE.DOKTERSMATEN;
  const d = await roep(x, paar, 'draad', { ext: id, account: DM, draad: DRAAD });
  assert.strictEqual(d.j.postvak, 'doktersmaten'); assert.strictEqual(d.j.socev, null, 'geen regel van een privé-draad met hetzelfde id'); assert.strictEqual(d.j.concept, false);
  assert.deepStrictEqual(d.j.knoppen, ['antwoord', 'zoekuit', 'todo', 'brain', 'vraag', 'voorstel', 'boekhouder']); assert.strictEqual(d.j.geen_document, true); assert.strictEqual(d.j.exact.aantal, 3);
  const p = await roep(x, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD });
  assert.strictEqual(p.j.postvak, 'prive'); assert.ok(p.j.socev); assert.strictEqual(p.j.exact, null); assert.strictEqual(p.j.geen_document, false);
  await roep(x, paar, 'doe', { ext: id, account: DM, draad: DRAAD, knop: 'todo' });
  assert.strictEqual((await roep(x, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).j.opdrachten.length, 0);
  assert.strictEqual((await roep(x, paar, 'draad', { ext: id, account: DM, draad: DRAAD })).j.opdrachten.length, 1);
  assert.strictEqual((await roep(x, paar, 'doe', { ext: id, account: DM, draad: DRAAD, knop: 'facturen' })).status, 400);
  // wv5065: Naar Brain ook hier, met zijn eigen postvak en het bericht dat Gmail toont; terugdraaien; de lijstjes
  for (const terug of [undefined, true]) assert.strictEqual((await roep(x, paar, 'doe', { ext: id, account: DM, draad: DRAAD, bericht: BERICHT, knop: 'brain', terug })).status, 200);
  assert.deepStrictEqual(naarRoep, [{ draad: DRAAD, naar: 'brain', postvak: 'doktersmaten', bericht: BERICHT }, { terug: true, draad: DRAAD, naar: 'brain', postvak: 'doktersmaten', bericht: BERICHT }]);
  const li = await roep(x, paar, 'lijst', { ext: id, account: DM });
  assert.deepStrictEqual([li.status, li.stil, li.j.postvak, li.j.lijsten], [200, true, 'doktersmaten', [{ k: 'fac', n: 2 }]]);
  assert.strictEqual((await roep(x, paar, 'lijst', { ext: id, account: 'iemand@elders.example' })).j.bekend, false);
  assert.strictEqual((await roep(x, paar, 'merkjes', { ext: id, account: DM, draden: [DRAAD] })).j.ronde, 3);
  const m = await roep(x, paar, 'merkjes', { ext: id, account: PRIVE, draden: [DRAAD] }); assert.strictEqual(m.j.ronde, undefined);
  for (const s of GE.RONDE_SOORTEN) assert.strictEqual((await roep(x, paar, s, { ext: id, account: PRIVE, id: DRAAD, stukken: [], ids: [] })).status, 400, s + ' in privé');
  assert.strictEqual((await roep(x, paar, 'ronde', { ext: id, account: 'iemand@praktijk.example' })).j.bekend, false);
  const s = await roep(x, paar, 'stuur', { ext: id, account: DM, stukken: [{ id: DRAAD, doel: 'inkoop', kies: [0] }] });
  assert.strictEqual(s.status, 409); assert.strictEqual(s.j.uit, true); assert.ok(s.j.ronde);
});

// ── wv5050 (0.5): versie van de extensie, de controle voor de kaart, en de stille meting ──
test('versie: komt mee bij stand; bijgewerkt pas goed als elke gekoppelde extensie een versie meldt die zichzelf bijwerkt', async function () {
  const o = opzet(), a = await sleutelpaar(), b = await sleutelpaar(), ia = await koppel(o, a), ib = await koppel(o, b);
  assert.strictEqual(o.ext.bijgewerkt().laatste_meting.uitkomst, 'mist 2 van 2');
  await roep(o, a, 'stand', { ext: ia, versie: '0.5.0', bijwerken: 'gelijk' });
  assert.strictEqual(o.ext.bijgewerkt().laatste_meting.uitkomst, 'mist 2 van 2');   // de extensie is nieuw, de knoppen in Gmail nog niet
  await roep(o, a, 'stand', { ext: ia, versie: '0.5.0', bijwerken: 'gelijk', paneel: true });
  await roep(o, b, 'stand', { ext: ib, versie: '0.4.1', paneel: true });
  assert.strictEqual(o.ext.bijgewerkt().laatste_meting.uitkomst, 'mist 1 van 2');
  assert.deepStrictEqual(o.ext.info().versies.map(function (x) { return [x.versie, x.bij]; }), [['0.5.0', 'gelijk'], ['0.4.1', null]]);
  await roep(o, b, 'stand', { ext: ib, versie: '0.5.1', bijwerken: 'x'.repeat(50), paneel: true });
  const m = o.ext.bijgewerkt().laatste_meting;
  assert.strictEqual(m.uitkomst, 'goed'); assert.ok(Date.parse(m.t) > 0);
  await roep(o, b, 'stand', { ext: ib, versie: '<script>' });   // onzin verandert niets
  assert.strictEqual(o.ext.info().versies[1].versie, '0.5.1'); assert.strictEqual(o.ext.info().versies[1].bij, null);
  assert.deepStrictEqual(['0.4.9', '0.5', '0.5.0', '0.10.0', '1.0', '', 'x', null].map(GE.zelfBij), [false, true, true, true, true, false, false, false]);
});
test('meting: alleen vaste woorden en getallen; de nieuwste per soort lijst; andere mailbox en onbekende vorm niet', async function () {
  const o = opzet(), p = await sleutelpaar(), id = await koppel(o, p), plek = { wat: 'plek', soort: 'inbox', leeg: false, balk: true, dicht: 40, hoog: 900, breed: 1920, blijft: true, uit: [{ plek: 'boven-main', reden: 'ok', breed: 1600, schuift: 48, onderbalk: 0, tekst: 'Beste David' }], onderwerp: 'geheim' };
  const m = function (meting, account) { return roep(o, p, 'meting', { ext: id, account: account || PRIVE, meting }); };
  assert.strictEqual((await m(plek)).j.ok, true);
  assert.strictEqual((await m(Object.assign({}, plek, { blijft: false, weg: 'gescrold' }))).j.ok, true);
  assert.strictEqual((await m({ wat: 'selectie', rijen: 50, met_id: 50, vinkjes: 50, gekozen: 3, gekozen_id: 3, uniek: 3 })).status, 200);
  assert.strictEqual((await m({ wat: 'klik', goed: true }, GE.DOKTERSMATEN)).status, 200);
  for (const fout of [null, {}, { wat: 'plek', soort: 'geheim zoekwoord', uit: plek.uit }, Object.assign({}, plek, { uit: [{ plek: 'boven-main', reden: 'Beste David' }] }), { wat: 'selectie', rijen: 'veel' }, { wat: 'klik', goed: 'ja' }]) assert.strictEqual((await m(fout)).status, 400);
  assert.strictEqual((await m(plek, 'iemand@elders.example')).j.bekend, false);
  const dir = path.dirname(fs.readdirSync(tmp, { recursive: true }).map(String).filter(function (x) { return /lint-meting\.json$/.test(x); }).map(function (x) { return path.join(tmp, x); }).sort(function (a, b) { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; })[0]);
  const t = fs.readFileSync(path.join(dir, 'lint-meting.json'), 'utf8'), j = JSON.parse(t);
  assert.strictEqual(j.metingen.length, 3); assert.strictEqual(j.metingen.find(function (x) { return x.wat === 'plek'; }).blijft, false);
  assert.strictEqual(j.metingen.find(function (x) { return x.wat === 'plek'; }).weg, 'gescrold');
  assert.strictEqual(GE.meetSchoon(Object.assign({}, plek, { weg: 'Beste David' })).weg, null);
  // wv5106: tijden, alleen getallen
  assert.deepStrictEqual(GE.meetSchoon({ wat: 'tijd', n: 10, teken: 6, teken_max: 14, pod: 210, pod_max: 900, eerst: 1800, onder: 48, kopie: true, wie: 'Beste David' }), { wat: 'tijd', kopie: true, n: 10, teken: 6, teken_max: 14, pod: 210, pod_max: 900, eerst: 1800, onder: 48 });
  assert.strictEqual(GE.meetSchoon({ wat: 'tijd', n: 'tien', teken: 6 }), null);
  assert.ok(!/Beste|geheim|onderwerp/.test(t));
});
test('deed (wv5071): deze mail en vandaag, alleen lezen; het getal reist mee met draad en lijst; een fout is een eerlijke fout', async function () {
  const o = opzet(), p = await sleutelpaar(), id = await koppel(o, p), roepen = [];
  const vraag = function (body) { return roep(o, p, 'deed', Object.assign({ ext: id, account: PRIVE }, body)); };
  assert.strictEqual((await vraag({ draad: DRAAD })).status, 404);   // een pod zonder gmail-deed.js
  assert.strictEqual((await roep(o, p, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).j.deed, null);
  o.io.deed = { toon: function (pv, d) { roepen.push([pv, d]); if (d === DRAAD2) throw new Error('stuk'); return { n: 2, loopt: 0, mail: d ? [] : null, vandaag: [], gisteren: [], mist: [] }; }, tel: function (pv, d) { return { n: d ? 1 : 5, loopt: 0 }; } };
  assert.deepStrictEqual([(await vraag({ draad: DRAAD })).j.n, (await vraag({})).j.mail, (await vraag({ draad: null, account: GE.DOKTERSMATEN })).j.postvak], [2, null, 'doktersmaten']);
  assert.deepStrictEqual(roepen, [['prive', DRAAD], ['prive', null], ['doktersmaten', null]]);
  assert.deepStrictEqual([(await vraag({ draad: '../x' })).status, (await vraag({ draad: DRAAD2 })).status, (await vraag({ account: 'iemand@elders.example' })).j.bekend], [400, 500, false]);
  assert.strictEqual((await roep(o, p, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).j.deed.n, 1);
});
test('elke route die de extensie gebruikt staat in de poort van server.js (0.4: beeld en post ontbraken daar)', function () {
  const s = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), m = /gmail\\\/ext\\\/\(([a-z|]+)\)\$/.exec(s);
  assert.ok(m); const poort = m[1].split('|').sort();
  const uur = /GMAIL_EXT_UUR = \{([^}]+)\}/.exec(fs.readFileSync(path.join(ROOT, 'server-delen', 'gmail-extensie.js'), 'utf8'))[1].match(/[a-z]+(?=:)/g).sort();
  assert.deepStrictEqual(poort, uur);
});
test('lintwacht (wv5075): telt alleen lijst, merkjes en draad van een bekend postvak; een fout daarin raakt het antwoord niet', async function () {
  const o = opzet(), p = await sleutelpaar(), id = await koppel(o, p), geteld = [];
  o.io.wacht = { tel: function (ext, pv, soort, versie, ms) { geteld.push([ext, pv, soort, versie, typeof ms].join(' ')); throw new Error('stuk'); } }; o.io.lijst = { stand: async function () { return { lijsten: [] }; } };
  await roep(o, p, 'stand', { ext: id, versie: '0.7.0', paneel: true });
  assert.strictEqual((await roep(o, p, 'lijst', { ext: id, account: PRIVE })).status, 200);
  assert.strictEqual((await roep(o, p, 'merkjes', { ext: id, account: GE.DOKTERSMATEN, draden: [DRAAD] })).status, 200);
  assert.strictEqual((await roep(o, p, 'draad', { ext: id, account: PRIVE, draad: DRAAD })).status, 200);
  await roep(o, p, 'merkjes', { ext: id, account: 'iemand@elders.example', draden: [DRAAD] }); await roep(o, p, 'draad', { ext: id, account: PRIVE, draad: 'x' });
  const e = id.slice(0, 6); assert.deepStrictEqual(geteld, [e + ' prive lijst 0.7.0 number', e + ' doktersmaten merkjes 0.7.0 undefined', e + ' prive draad 0.7.0 undefined']);
});
test('hoeft niet (wv5089): het kruisje haalt alleen de regel weg, in beide postvakken, en kan terug; zonder lijst of bericht een nette weigering', async function () {
  const o = opzet(), p = await sleutelpaar(), id = await koppel(o, p), roepen = [], DR = '18c7a2b3c4d50001';
  const doe = function (x) { return roep(o, p, 'doe', Object.assign({ ext: id, account: PRIVE, draad: DR, knop: 'hoeftniet', bericht: DR }, x)); };
  assert.strictEqual((await doe({})).status, 400);
  o.io.lijst = { stand: async function () { return { lijsten: [] }; }, vergeet: function () { roepen.push('vergeet'); }, hoeftNiet: function (pv, d, b, terug) { roepen.push([pv, d, b, terug].join(' ')); return { ok: /^[0-9a-f]{16}$/.test(b), al: false }; } };
  assert.deepStrictEqual((await doe({})).j, { ok: true, al: false }); assert.strictEqual((await doe({ terug: true, account: GE.DOKTERSMATEN })).status, 200);
  assert.strictEqual((await doe({ bericht: 'x' })).status, 400);
  assert.deepStrictEqual(roepen, ['prive ' + DR + ' ' + DR + ' false', 'doktersmaten ' + DR + ' ' + DR + ' true', 'prive ' + DR + ' x false']);
});

test('wv5132: één antwoordknop: het voorstel en wat hij typte gaan mee; anders de kale knop; een ouder voorstel telt niet', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar), st = { l: [{ id: 'a'.repeat(16), soort: 'antwoord', zin: 'Antwoord Piet over het stuk', zeker: 90, stappen: [], bijlage: null }], vers: true };
  o.io.voorstel = { toon: function () { return { lijst: st.l, gewoonte: null }; }, vind: function (pv, d, x) { const y = st.l.find(function (z) { return z.id === x; }); return y ? Object.assign({ gmail_id: BERICHT }, y) : null; }, vers: async function () { return { ok: st.vers }; } };
  const druk = function (x) { return roep(o, paar, 'doe', Object.assign({ ext: id, account: PRIVE, draad: DRAAD, bericht: BERICHT, knop: 'antwoord' }, x)); }, leeg = function () { o.opdracht._db().exec('DELETE FROM opdracht'); o.starts.length = 0; };
  let r = await druk({ aanvulling: 'zeg dat het goed is' }); assert.ok(r.j.ok, JSON.stringify(r.j)); assert.strictEqual(o.starts.length, 1); assert.match(o.starts[0].prompt, /Antwoord Piet over het stuk/); assert.match(o.starts[0].prompt, /zeg dat het goed is/);
  let q = r.j.draad.opdrachten.find(function (x) { return x.soort === 'voorstel'; }); assert.deepStrictEqual([q.wat, q.status, q.vraag], ['antwoord', 'loopt', 'zeg dat het goed is']); assert.strictEqual(r.j.draad.antwoord, null, 'loopt al');
  await druk({ aanvulling: 'zeg dat het goed is' }); assert.strictEqual(o.starts.length, 1, 'twee keer drukken = één klus');
  leeg(); st.vers = false; await druk({}); assert.strictEqual(o.starts.length, 1); assert.doesNotMatch(o.starts[0].prompt, /Antwoord Piet over het stuk/, 'nieuwer bericht: de kale knop'); assert.match(o.starts[0].prompt, /klikte in zijn privé-Gmail/);
  leeg(); st.l = []; await druk({ aanvulling: 'bedank hem' }); assert.match(o.starts[0].prompt, /bedank hem/); leeg(); const goed = o.io.voorstel.toon; o.io.voorstel.toon = function () { throw new Error('stuk'); }; r = await druk({ aanvulling: 'bedank hem ook' }); assert.match(o.starts[0].prompt, /bedank hem ook/, 'voorstel niet te lezen: zijn tekst gaat toch mee'); assert.strictEqual(r.j.mee, true); o.io.voorstel.toon = goed; assert.match(o.starts[0].prompt, /nooit versturen/i);
  leeg(); await druk({ aanvulling: '   ' }); assert.match(o.starts[0].prompt, /klikte in zijn privé-Gmail/);
  leeg(); o.conceptDraden.add(DRAAD); r = await druk({ aanvulling: 'nog iets' }); assert.strictEqual(r.j.al, 'concept'); assert.ok(!r.j.mee, 'niet gebruikt, dus blijft het in het vak staan'); assert.strictEqual(o.starts.length, 0, 'er ligt al een concept');
});

test('wv5132: raadt het lijstje een concept aan, dan is de vaste knop in de mail ook gekleurd; niet als er al iets loopt of het om een ouder bericht gaat', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar), st = { a: { doe: 'antwoord', zin: 'Karin vraagt of vrijdag klopt.', bericht: BERICHT } };
  o.io.lijst = { advies: function () { return st.a; }, vergeet: function () {} }; const kijk = async function (ber) { return (await roep(o, paar, 'draad', { ext: id, account: PRIVE, draad: DRAAD, bericht: ber || BERICHT })).j.antwoord; };
  assert.deepStrictEqual(await kijk(), { zin: 'Karin vraagt of vrijdag klopt.', hoofd: true, waarom: null, los: true });
  assert.strictEqual(await kijk('18c7a2b3c4d5e6aa'), null, 'nieuwer bericht dan het oordeel'); st.a = { doe: 'open', zin: 'x', bericht: BERICHT }; assert.strictEqual(await kijk(), null);
  st.a = { doe: 'antwoord', zin: 'x', bericht: BERICHT }; await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'antwoord' }); assert.strictEqual(await kijk(), null, 'loopt al');
});
