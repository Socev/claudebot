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

function opzet() {
  const dir = fs.mkdtempSync(path.join(tmp, 'o-'));
  const starts = [];
  let plek = true;
  const conceptDraden = new Set();
  const naarRoep = [];
  const opdracht = GO.maak({ dir, io: {
    aan: function () { return true; }, grondwet: function () { return GRONDWET; }, jev: function () { return null; },
    agentStand: function () { return 'loopt'; }, conceptNa: function () { return false; },
    startAgent: async function (prompt, label) { starts.push({ prompt, label }); return plek ? { ok: true, job_id: crypto.randomBytes(8).toString('hex') } : { ok: false, status: 429 }; }
  } });
  const ext = GE.maak({ dir, prive: PRIVE, io: {
    sleutel: sleutelDeel.appSleutelLees, check: sleutelDeel.appBindingCheck,
    gelijk: function (a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); },
    beschrijf: function () { return 'Chrome op Windows'; },
    laag: function (d) { return d === DRAAD ? { laag: 'jij', reden: 'vraagt_actie', inbox: true } : null; },
    laatste: function (d) { return d === DRAAD ? BERICHT : null; },
    conceptOpen: function (l) { return new Set(l.filter(function (x) { return conceptDraden.has(x); })); },
    naar: function (d) { naarRoep.push(d); return { status: 200, j: { ok: true, wacht: true, label: 'FACTUUR' } }; },
    knop: function (x) { return opdracht.knop(x); }, stand: function (d) { return opdracht.stand(d); }
  } });
  return { ext, opdracht, starts, conceptDraden, naarRoep, zetPlek: function (v) { plek = v; } };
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

test('Naar Facturen/Brain via MailMan; onbekende knop 400', async function () {
  const o = opzet(), paar = await sleutelpaar(), id = await koppel(o, paar);
  const f = await roep(o, paar, 'doe', { ext: id, account: PRIVE, draad: DRAAD, knop: 'facturen' });
  assert.strictEqual(f.status, 200); assert.deepStrictEqual(o.naarRoep, [{ draad: DRAAD, naar: 'facturen' }]);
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
