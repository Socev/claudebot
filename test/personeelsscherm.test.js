'use strict';
// wv2991: OVIS Personeelsscherm fase 0 — personeelsscherm.js met een nep-D1 (node:sqlite, zelfde schema) en een nep-Cloudflare-API.
// Verzonnen gegevens; geen netwerk. PS_MODULE=<pad> toetst een andere kopie (kruisproef).
// wv3884: het schermscript op de tv rekent met de klok van de tv (Nederlandse tijd); de CI-runner staat op UTC, dus de toets zet dezelfde zone.
process.env.TZ = 'Europe/Amsterdam';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const PS = require(process.env.PS_MODULE || path.join(__dirname, '..', 'personeelsscherm.js'));

function nepD1() {
  const sq = new DatabaseSync(':memory:');
  const log = [];
  const d1 = async (batch) => {
    log.push(batch.map((b) => b.sql));
    sq.exec('BEGIN');
    try {
      const uit = batch.map(({ sql, params }) => {
        const r = sq.prepare(sql), p = params || [];
        if (/^\s*select|returning/is.test(sql)) return { results: r.all(...p).map((x) => ({ ...x })), meta: {} };
        return { results: [], meta: { changes: Number(r.run(...p).changes) } };
      });
      sq.exec('COMMIT'); return uit;
    } catch (e) { sq.exec('ROLLBACK'); throw e; }
  };
  return { sq, d1, log };
}
function nepCf(opts = {}) {
  const calls = [];
  const cf = async (methode, pad, body) => {
    calls.push({ methode, pad, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) });
    if (opts.faal && opts.faal(methode, pad)) return { status: 500, j: { success: false, errors: [{ code: 1 }] } };
    if (methode === 'POST' && /\/access\/service_tokens$/.test(pad)) return { status: 200, j: { success: true, result: { id: 'tok-1', client_id: 'a'.repeat(32) + '.access', client_secret: 'b'.repeat(64), expires_at: '2027-11-13T10:00:00Z' } } };
    return { status: 200, j: { success: true, result: {} } };
  };
  return { cf, calls };
}
function opzet(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-'));
  fs.mkdirSync(path.join(dir, 'geheim'));
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(dir, 'geheim', 'teken-ed25519.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ account: 'acc', access_app_id: 'app-1', eigenaar: 'eigenaar@voorbeeld.nl',
    access_app: { name: 'Personeelsscherm', domain: 'personeel.socev.dev', type: 'self_hosted', session_duration: '720h' } }));
  const D = nepD1(), C = nepCf(o), meld = [];
  for (const q of PS.D1_SCHEMA) D.sq.exec(q);   // zoals de Worker het al zette
  let klok = o.nu || Date.parse('2026-11-16T09:00:00Z');   // maandag 10:00 in Amsterdam
  const m = PS.maak({ dir, d1: D.d1, cf: C.cf, nu: () => klok, melding: async (k, t) => { meld.push({ k, t }); }, fout: () => {} });
  return { m, D, C, meld, dir, publicKey, zet: (t) => { klok = t; }, nu: () => klok };
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function koppelRij(D, code, t, opts = {}) {
  const k = crypto.generateKeyPairSync('rsa', { modulusLength: opts.bits || 3072 });
  D.sq.prepare('INSERT INTO koppel (code_hash, poll_hash, pub, pub_fp, gemaakt, verloopt, land, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(sha('code:' + code), sha('poll:x'), k.publicKey.export({ type: 'spki', format: 'pem' }), 'fp', t, opts.verloopt || t + 600000, 'NL', opts.ip || '198.51.100.7');
  return k.privateKey;
}

test('scherm: één bestand, niets van buiten, verversen en houdbaarheid erin; leeg = zwart', () => {
  const h = PS.bouwHtml({ gemaakt: 1, houdbaar_tot: 2, leeg: false, logoSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
  assert.match(h, /<meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*connect-src 'none'/);
  assert.match(h, /<meta http-equiv="refresh" content="90">/);   // wv5169: het script laadt na 50 s zelf opnieuw, buiten een wissel; dit is het vangnet
  assert.match(h, /location\.protocol==='file:'&&Date\.now\(\)-W0>50000&&in_>=3&&rest>3\)location\.reload\(\)/);
  assert.match(h, /data-houdbaar="2"/);
  assert.doesNotMatch(h.replace(/data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+/g, ''), /https?:\/\//);
  assert.doesNotMatch(h, /fetch\(|XMLHttpRequest|WebSocket|import\(/);
  const l = PS.bouwHtml({ gemaakt: 1, houdbaar_tot: 2, leeg: true });
  assert.match(l, /data-soort="leeg"/); assert.match(l, /background:#000/); assert.doesNotMatch(l, /Personeelsscherm<\/h1>/);
});

test('publiceren: getekend, volgnr stijgt, D1 houdt alleen een hoger volgnr; leeg tekent meteen', async () => {
  const { m, D, publicKey, zet, nu } = opzet();
  const d1 = await m.publiceer();
  const r = D.sq.prepare('SELECT volgnr, bytes, sig FROM envelop WHERE id = 1').get();
  const bytes = Buffer.from(r.bytes, 'base64');
  assert.ok(crypto.verify(null, bytes, publicKey, Buffer.from(r.sig, 'base64')), 'handtekening klopt');
  const doc = JSON.parse(bytes);
  assert.strictEqual(doc.v, 1); assert.strictEqual(doc.volgnr, r.volgnr); assert.strictEqual(doc.houdbaar_tot - doc.gemaakt, PS.HOUDBAAR_MS); assert.strictEqual(doc.leeg, false); assert.strictEqual(doc.code, null);
  // een ander mag niets onderschuiven: verkeerde sleutel klopt niet
  const ander = crypto.generateKeyPairSync('ed25519').publicKey;
  assert.ok(!crypto.verify(null, bytes, ander, Buffer.from(r.sig, 'base64')));
  zet(nu() - 1000);   // klok terug: volgnr moet toch stijgen
  const d2 = await m.leeg(true);
  assert.strictEqual(d2.status, 200); assert.strictEqual(d2.body.leeg, true);
  const r2 = D.sq.prepare('SELECT volgnr, bytes FROM envelop WHERE id = 1').get();
  assert.ok(r2.volgnr > d1.volgnr, 'hoger volgnr ook als de klok terugloopt');
  assert.strictEqual(JSON.parse(Buffer.from(r2.bytes, 'base64')).leeg, true);
  // D1 weigert een lager volgnr (bv. een oude pod-kopie)
  D.sq.prepare('INSERT INTO envelop (id, volgnr, bytes, sig, op) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET volgnr = excluded.volgnr, bytes = excluded.bytes, sig = excluded.sig, op = excluded.op WHERE excluded.volgnr > envelop.volgnr').run(1, 'x', 'y', 0);
  assert.strictEqual(D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr, r2.volgnr);
});

test('koppelen: verkeerde code telt, vijf keer fout = dicht; goede code = token met IP-eis, versleuteld voor het kastje, één keer', async () => {
  const { m, D, C, nu, zet, meld, dir } = opzet();
  await m.open();
  assert.ok(Number(D.sq.prepare("SELECT waarde FROM stand WHERE sleutel = 'koppel_open_tot'").get().waarde) > nu());
  const priv = koppelRij(D, '12345678', nu());
  assert.strictEqual((await m.koppel('1234567')).status, 400);
  assert.strictEqual((await m.koppel('87654321')).status, 404);
  const ok = await m.koppel('1234 5678');
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  const post = C.calls.find((c) => c.methode === 'POST'), put = C.calls.find((c) => c.methode === 'PUT');
  assert.ok(post && /\/accounts\/acc\/access\/service_tokens$/.test(post.pad)); assert.strictEqual(post.body.name, 'personeelsscherm-pi'); assert.strictEqual(post.body.duration, '8760h');
  assert.strictEqual(put.pad, '/accounts/acc/access/apps/app-1');
  assert.strictEqual(put.body.policies.length, 2);
  assert.deepStrictEqual(put.body.policies[0].include, [{ email: { email: 'eigenaar@voorbeeld.nl' } }]);
  assert.deepStrictEqual(put.body.policies[1].include, [{ service_token: { token_id: 'tok-1' } }]);
  assert.deepStrictEqual(put.body.policies[1].require, [{ ip: { ip: '198.51.100.7/32' } }], 'review MOET 1: IP-eis');
  assert.strictEqual(put.body.policies[1].decision, 'non_identity');
  const rij = D.sq.prepare('SELECT cipher, gebruikt FROM koppel').get();
  const klaar = JSON.parse(crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(rij.cipher, 'base64')));
  assert.strictEqual(klaar.client_id, 'a'.repeat(32) + '.access'); assert.strictEqual(klaar.client_secret, 'b'.repeat(64));
  const st = Object.fromEntries(D.sq.prepare('SELECT sleutel, waarde FROM stand').all().map((x) => [x.sleutel, x.waarde]));
  assert.strictEqual(st.kastje_id, 'a'.repeat(32) + '.access'); assert.strictEqual(st.kastje_ip, '198.51.100.7'); assert.strictEqual(st.koppel_open_tot, undefined);
  // tweede keer dezelfde code = onbekend
  assert.strictEqual((await m.koppel('12345678')).status, 404);
  // nooit het geheim in de stand, een melding of info
  const alles = JSON.stringify([m.info(), meld, await m.appStand(), fs.readFileSync(path.join(dir, 'stand.json'), 'utf8')]);
  assert.ok(!alles.includes('b'.repeat(64)), 'geen geheim'); assert.ok(!alles.includes('198.51.100.7'), 'geen IP');
  assert.strictEqual((await m.appStand()).stand.token.ip_eis, true);
  // vijf foute codes binnen 30 min = dicht, ook voor een goede
  for (let i = 0; i < 3; i++) await m.koppel('1111111' + i);
  koppelRij(D, '22223333', nu());
  assert.strictEqual((await m.koppel('99999999')).status, 404);
  assert.strictEqual((await m.koppel('22223333')).status, 429, 'na vijf foute codes dicht');
  zet(nu() + 31 * 60000);
  assert.strictEqual((await m.koppel('22223333')).status, 404, 'na het venster weer open (code zelf intussen verlopen)');
});

test('koppelen: verlopen code geweigerd; sleutel van 2048 bits geweigerd; mislukt Access-beleid = token meteen weer weg', async () => {
  const a = opzet();
  koppelRij(a.D, '10000001', a.nu() - 700000, { verloopt: a.nu() - 100000 });
  assert.strictEqual((await a.m.koppel('10000001')).status, 404);
  koppelRij(a.D, '10000002', a.nu(), { bits: 2048 });
  assert.strictEqual((await a.m.koppel('10000002')).status, 409);
  const b = opzet({ faal: (meth) => meth === 'PUT' });
  koppelRij(b.D, '10000003', b.nu());
  const r = await b.m.koppel('10000003');
  assert.strictEqual(r.status, 503);
  assert.ok(b.C.calls.some((c) => c.methode === 'DELETE' && /service_tokens\/tok-1$/.test(c.pad)), 'token weer weg');
  assert.strictEqual(b.D.sq.prepare("SELECT COUNT(*) AS n FROM stand WHERE sleutel = 'kastje_id'").get().n, 0);
  assert.strictEqual((await b.m.appStand()).stand.gekoppeld, false);
});

test('wv3012: nieuw token nog niet bekend (400/12130) = beleid opnieuw; mislukt koppelen geeft de code vrij met de stap in de melding', async () => {
  // Cloudflare kent een vers service token niet meteen: twee keer 12130, daarna goed → gekoppeld
  let n = 0;
  const a = opzet();
  const cfEcht = a.C.cf;
  a.C.calls.length = 0;
  const m = PS.maak({ dir: a.dir, d1: a.D.d1, nu: a.nu, melding: async () => {}, fout: () => {},
    cf: async (meth, pad, body) => { if (meth === 'PUT' && body && body.policies && body.policies.length === 2 && n++ < 2) return { status: 400, j: { success: false, errors: [{ code: 12130 }] } }; return cfEcht(meth, pad, body); } });
  koppelRij(a.D, '20000001', a.nu());
  const ok = await m.koppel('20000001');
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.strictEqual(n, 3, 'twee keer 12130, derde keer goed');
  // token maken faalt: code weer vrij (gebruikt 0), melding met stap, en dezelfde code werkt daarna
  const b = opzet({ faal: (meth, pad) => meth === 'POST' && /service_tokens$/.test(pad) });
  koppelRij(b.D, '20000002', b.nu());
  const r = await b.m.koppel('20000002');
  assert.strictEqual(r.status, 503);
  assert.match(r.body.fout, /stap token maken: Cloudflare gaf HTTP 500/);
  assert.strictEqual(b.D.sq.prepare('SELECT gebruikt FROM koppel').get().gebruikt, 0, 'code vrijgegeven');
  assert.doesNotMatch(r.body.fout, /b{20}/, 'geen geheim in de melding');
  // ander beleidfout (geen 12130) = niet herhalen, code vrij
  const c = opzet({ faal: (meth) => meth === 'PUT' });
  koppelRij(c.D, '20000003', c.nu());
  const r2 = await c.m.koppel('20000003');
  assert.strictEqual(r2.status, 503); assert.match(r2.body.fout, /stap beleid/);
  assert.strictEqual(c.C.calls.filter((x) => x.methode === 'PUT').length, 2, 'één poging met token + één keer terugzetten');
  assert.strictEqual(c.D.sq.prepare('SELECT gebruikt FROM koppel').get().gebruikt, 0);
  assert.strictEqual((await c.m.koppel('20000003')).status, 503, 'zelfde code opnieuw te proberen (niet 404)');
});

test('intrekken: eerst D1 dicht, dan beleid alleen eigenaar, dan token weg; faalt Cloudflare, dan maakt de tik het af', async () => {
  const { m, D, C, nu } = opzet();
  koppelRij(D, '12345678', nu());
  assert.strictEqual((await m.koppel('12345678')).status, 200);
  const n0 = C.calls.length;
  const r = await m.intrek();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(D.sq.prepare("SELECT COUNT(*) AS n FROM stand WHERE sleutel IN ('kastje_id','kastje_ip')").get().n, 0);
  const na = C.calls.slice(n0);
  assert.strictEqual(na[0].methode, 'PUT'); assert.strictEqual(na[0].body.policies.length, 1);
  assert.ok(na.some((c) => c.methode === 'DELETE' && /tok-1$/.test(c.pad)));
  assert.strictEqual((await m.appStand()).stand.gekoppeld, false);
  // Cloudflare stuk tijdens intrekken
  const o = { faal: (meth) => meth === 'DELETE' };
  const b = opzet(o);
  koppelRij(b.D, '12345678', b.nu());
  // koppelen lukt (DELETE wordt pas bij intrekken gebruikt)
  assert.strictEqual((await b.m.koppel('12345678')).status, 200);
  const r2 = await b.m.intrek();
  assert.strictEqual(r2.status, 503);
  assert.strictEqual(b.D.sq.prepare("SELECT COUNT(*) AS n FROM stand WHERE sleutel = 'kastje_id'").get().n, 0, 'D1 al dicht');
  assert.strictEqual(b.m.info().intrek_open, true);
  b.C.calls.length = 0;
  o.faal = null;   // Cloudflare weer goed: de tik maakt het af
  await b.m.tik();
  assert.ok(b.C.calls.some((c) => c.methode === 'DELETE' && /tok-1$/.test(c.pad)), 'tik trekt het token alsnog in');
  assert.strictEqual(b.m.info().intrek_open, false);
});

test('tik: tekent opnieuw na 6 uur; meldt een vreemd adres één keer en stilte in werktijd één keer per dag', async () => {
  const { m, D, nu, zet, meld } = opzet();
  koppelRij(D, '12345678', nu());
  await m.koppel('12345678');
  await m.tik();
  const v1 = D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  zet(nu() + 60000); await m.tik();
  assert.strictEqual(D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr, v1, 'niet elke tik');
  zet(nu() + 6 * 3600000 + 1); await m.tik();
  assert.ok(D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v1, 'na 6 uur opnieuw');
  const t = nu();
  D.sq.prepare("INSERT INTO stand (sleutel, waarde) VALUES ('vreemd', ?)").run(JSON.stringify({ op: t, land: 'XX' }));
  await m.tik(); await m.tik();
  assert.strictEqual(meld.filter((x) => /vreemd/.test(x.k)).length, 1, 'vreemd één keer');
  // stil: maandag 16-11 is gekoppeld om 09:00Z; nu 15:00Z (16:00 Amsterdam) zonder hartslag
  const stil = meld.filter((x) => /stil/.test(x.k)).length;
  assert.ok(stil <= 1);
  zet(Date.parse('2026-11-17T09:00:00Z')); await m.tik(); await m.tik();
  assert.strictEqual(meld.filter((x) => /stil/.test(x.k)).length, stil + 1, 'volgende werkdag één keer');
  zet(Date.parse('2026-11-21T10:00:00Z')); await m.tik();   // zaterdag
  assert.strictEqual(meld.filter((x) => /stil/.test(x.k)).length, stil + 1, 'niet in het weekend');
  // met hartslag geen melding
  zet(Date.parse('2026-11-23T09:00:00Z'));
  D.sq.prepare("INSERT INTO hartslag (id, op, json, ip, land, kastje_id) VALUES (1, ?, '{\"temp_c\":51}', '198.51.100.7', 'NL', 'x') ON CONFLICT (id) DO UPDATE SET op = excluded.op").run(nu() - 60000);
  await m.tik();
  assert.strictEqual(meld.filter((x) => /stil/.test(x.k)).length, stil + 1);
  const st = (await m.appStand()).stand;
  assert.strictEqual(st.kastje.temp_c, 51); assert.ok(!JSON.stringify(st).includes('198.51.100.7'), 'geen IP naar de app');
});

test('werktijd: ma–vr 07:30–18:00 Amsterdam', () => {
  assert.strictEqual(PS.inWerktijd(Date.parse('2026-11-16T06:31:00Z')), true);   // ma 07:31 CET
  assert.strictEqual(PS.inWerktijd(Date.parse('2026-11-16T06:29:00Z')), false);
  assert.strictEqual(PS.inWerktijd(Date.parse('2026-11-16T16:59:00Z')), true);   // 17:59
  assert.strictEqual(PS.inWerktijd(Date.parse('2026-11-16T17:00:00Z')), false);
  assert.strictEqual(PS.inWerktijd(Date.parse('2026-11-14T10:00:00Z')), false);  // zaterdag
});

// ── wv3005 fase 1: inhoud, registerrij als poort (verzonnen namen en data) ──
function fase1(o = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-vault-'));
  const map = path.join(vault, '10_Zakelijk/Tolgaarde/Medewerkers');
  fs.mkdirSync(map, { recursive: true });
  const pag = (f, fm) => fs.writeFileSync(path.join(map, f + '.md'), '---\n' + Object.entries(fm).map(([k, v]) => k + ': ' + v).join('\n') + '\n---\n\ntekst\n');
  pag('Fenna Testerink', { type: 'medewerker', naam: 'Fenna Testerink', status: 'in dienst (onbepaald)', geboortedatum: '1990-11-16' });
  pag('Tygo Proefman', { type: 'medewerker', naam: 'Tygo Proefman', status: 'in dienst (onbepaald)', geboortedatum: '1985-11-19' });
  pag('Oud Collega', { type: 'medewerker', naam: 'Oud Collega', status: 'uit dienst per 2025-01-31', geboortedatum: '1970-11-17' });
  pag('Ver Weg', { type: 'medewerker', naam: 'Ver Weg', status: 'in dienst (onbepaald)', geboortedatum: '1970-12-25' });
  pag('Overzicht', { type: 'overzicht', naam: 'Personeelsoverzicht' });
  const reg = path.join(vault, 'register.json');
  const zetReg = (aan, tekst) => fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'ander', status: 'aan', tekst: [PS.VOLLE_NAAM_ZIN + ' ' + PS.INFO_ZIN + ' ' + PS.NIEUWS_ZIN] }].concat(aan ? [{ id: 'personeelsscherm-vast', status: aan === true ? 'aan' : aan, tekst: tekst || ['i. artsen van vandaag (voornaam en dagdeel)'] }] : []) }));
  zetReg(o.aan, o.tekst);
  const vragenPad = path.join(vault, 'vragen.json');
  fs.writeFileSync(vragenPad, JSON.stringify(o.vragen || {}));
  const ent = (naam) => [{ rol: 'betreft', naam, object_id: 'o-' + naam }, { rol: 'context', naam: 'Huisartsenpraktijk Tolgaarde B.V.' }];
  const rijen = [
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'WK', status: 'actief', event_id: 1, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Wietske Kwakkel') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'JB 8-12 uur', status: 'actief', event_id: 2, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Jorrit Bakkerus') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'Hidde Invaller', status: 'actief', event_id: 3, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Hidde Invaller') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'Hugo Kortnaam', status: 'actief', event_id: 6, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Hugo Kortnaam') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'Ed', status: 'actief', event_id: 7, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Ed Kort') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'SvH 13-17', status: 'actief', event_id: 8, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Sanne van Hoorn') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'SvH 8-12', status: 'actief', event_id: 9, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Sanne van Hoorn') },
    { feed: 'rooster-tg-artsen', soort: 'dienst', titel: 'MD', status: 'actief', event_id: 4, hele_dag: true, begin_datum: '2026-11-17', eind_datum: '2026-11-17', entiteiten: ent('Morgen Dokter') },
    { feed: 'rooster-gh-artsen', soort: 'dienst', titel: 'GH', status: 'actief', event_id: 5, hele_dag: true, begin_datum: '2026-11-16', eind_datum: '2026-11-16', entiteiten: ent('Andere Praktijk') },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'HAGRO-vergadering', status: 'actief', event_id: 10, hele_dag: false, begin_datum: '2026-11-19', begin_tijd: '2026-11-19T15:00:00+00:00', eind_tijd: '2026-11-19T17:00:00+00:00', entiteiten: [] },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'Privé: gesprek', status: 'actief', event_id: 11, hele_dag: false, begin_datum: '2026-11-20', begin_tijd: '2026-11-20T10:00:00+00:00', entiteiten: [] },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'Overleg', status: 'actief', event_id: 12, hele_dag: false, begin_datum: '2026-11-21', begin_tijd: '2026-11-21T10:00:00+00:00', entiteiten: ent('Iemand Anders') },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'Bel 0612345678', status: 'actief', event_id: 13, hele_dag: true, begin_datum: '2026-11-22', entiteiten: [] },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'Geannuleerd overleg', status: 'geannuleerd', event_id: 14, hele_dag: true, begin_datum: '2026-11-23', entiteiten: [] },
    { feed: 'google-werk', soort: 'afspraak', titel: 'Werkafspraak geheim', status: 'actief', event_id: 15, hele_dag: true, begin_datum: '2026-11-18', entiteiten: [] },
    { feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel: 'Nieuwjaarsborrel', status: 'actief', event_id: 16, hele_dag: true, begin_datum: '2026-12-18', entiteiten: [] },
  ];
  const weer = { current: { temp: 6.4, weather: [{ id: 801, description: 'licht bewolkt' }] }, daily: [{ dt: 1763290800, temp: { max: 8.5, min: 3.4 } }, { dt: 1763377200, temp: { max: 7 }, weather: [{ id: 800 }] }] };
  const z = opzet(o);
  const tel = { tijdlijn: 0, weer: 0, nieuws: 0, medisch: 0, medisch_bron: [], medisch_team: 0 };
  const m = PS.maak({ dir: z.dir, vault, registerPad: reg, vragenPad, d1: z.D.d1, cf: z.C.cf, nu: z.nu, melding: async () => {}, fout: () => {}, team: o.team,
    tijdlijn: async (van, tot) => { tel.tijdlijn++; tel.van = van; if (o.tijdlijnFaalt || tel.faalt) throw new Error('weg'); return rijen.filter((r) => String(r.eind_datum || r.begin_datum) >= van); },   /* wv4149: zoals de RPC vanaf 'van' */ weer: async () => { tel.weer++; return weer; },
    nieuws: o.nieuws ? async () => { tel.nieuws++; return o.nieuws(); } : undefined, nieuwsTimeoutMs: o.nieuwsTimeoutMs,   // wv3023
    medisch: o.medisch ? async (b) => { if ((PS.MEDISCH_BRONNEN.find((x) => x.id === b) || {}).team) tel.medisch_team++; else tel.medisch++; tel.medisch_bron.push(b); return o.medisch(b); } : undefined });   // wv3154; wv4210: teambronnen apart geteld
  return Object.assign(z, { m, zetReg, tel, vault, vragenPad });
}
// wv5169: pictogrammen (data:-beelden uit personeelsscherm-beeld.json) eruit vóór het vergelijken; `ruw` = precies de envelop
const kaal = (h) => (h ? h.replace(/ data-r="s-[a-z]+-(dag|grijs|avond)"/g, '').replace(/<span class="d">([^<]*)<\/span>/g, '$1').replace(/<img class="[a-z0-9 ]+" alt="[^"]*" src="data:image\/(webp|svg\+xml);base64,[A-Za-z0-9+/=]+">|<div class="tint t-[a-z]+"><\/div>/g, '') : h);
const ruw = (D) => { const r = D.sq.prepare('SELECT bytes FROM envelop WHERE id = 1').get(); return JSON.parse(Buffer.from(r.bytes, 'base64')).html; };
const html = (D) => kaal(ruw(D));
const infoS = (sc) => String(Math.max(2, sc.punten.length) * 9);   // elk punt 9 s

test('fase 1 kruisproef: zonder registerrij geen artsen of jarigen (ook niet als de rij uit staat), wel dag, weer en agenda', async () => {
  for (const aan of [false, 'uit']) {
    const { m, D } = fase1({ aan });
    const i = await m.verzamel(Date.parse('2026-11-16T09:00:00Z'));
    assert.strictEqual(i.artsen, null); assert.strictEqual(i.jarig, null); assert.strictEqual(i.persoonsvakken, false);
    await m.publiceer();
    const h = html(D);
    assert.doesNotMatch(h, /Artsen vandaag|Jarig deze week|Wietske|Jorrit|Fenna|Tygo|Waarnemer/);
    assert.match(h, /HAGRO-vergadering/); assert.match(h, /<div class="weer"><div class="t">-?\d+°/); assert.match(h, /Komende weken/);
    assert.doesNotMatch(h, /Proefscherm|wordt ingericht/);
  }
});

test('fase 1 met registerrij: voornaam + dagdeel, waarnemer zonder naam, jarigen met dag en maand; nooit achternaam, jaar of roostertitel', async () => {
  const { m, D } = fase1({ aan: true });
  const i = await m.verzamel(Date.parse('2026-11-16T09:00:00Z'));
  assert.deepStrictEqual(i.artsen, [{ naam: 'Jorrit', wanneer: 'ochtend' }, { naam: 'Sanne', wanneer: 'hele dag' }, { naam: 'Wietske', wanneer: 'hele dag' }, { naam: 'Waarnemer', wanneer: 'hele dag' }, { naam: 'Waarnemer', wanneer: 'hele dag' }, { naam: 'Waarnemer', wanneer: 'hele dag' }]);
  assert.deepStrictEqual(i.jarig, [{ naam: 'Fenna', wanneer: 'vandaag', nu: true }, { naam: 'Tygo', wanneer: 'do 19 nov', nu: false }]);   // uit dienst en buiten de week weg
  await m.publiceer();
  const h = html(D);
  assert.match(h, /Wietske/); assert.match(h, /Fenna/);
  assert.doesNotMatch(h, /Kwakkel|Bakkerus|Invaller|Testerink|Proefman|Oud|Ver Weg|1990|1985|JB 8-12|Andere|Morgen|Hugo|Kortnaam|Ed Kort|van Hoorn|SvH/);
});

// wv3438 (afspraak David 19-11: niet filteren, B31): geen woord-, naam- of nummerfilter meer op titels; alleen HAGRO, actief en gesorteerd
test('fase 1 agenda: alleen HAGRO en actief, elke titel (ook privé/persoon/nummer) op de tv, gesorteerd; tijd in Amsterdam', async () => {
  const { m } = fase1({ aan: true });
  const i = await m.verzamel(Date.parse('2026-11-16T09:00:00Z'));
  assert.deepStrictEqual(i.agenda.map((a) => a.titel), ['HAGRO-vergadering', 'Privé: gesprek', 'Overleg', 'Bel 0612345678', 'Nieuwjaarsborrel']);
  assert.strictEqual(i.agenda[0].tijd, '16:00–18:00'); assert.strictEqual(i.agenda[0].wd, 'do'); assert.strictEqual(i.agenda[1].tijd, '11:00'); assert.strictEqual(i.agenda[4].tijd, 'hele dag');
});

test('fase 1 tik: inhoud elke 30 min, publiceert bij verandering; registerrij weg = volgende tik zonder namen; weer hooguit elke 2 uur', async () => {
  const f = fase1({ aan: true });
  let t = Date.parse('2026-11-16T09:00:00Z'); f.zet(t);
  await f.m.tik();
  assert.match(html(f.D), /Wietske/);
  const v1 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.strictEqual(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr, v1, 'niets veranderd = niet opnieuw');
  f.zetReg(false);
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Wietske|Fenna|Artsen vandaag/, 'zonder rij meteen weg, niet pas na 30 min');
  assert.strictEqual(f.m.info().persoonsvakken, false);
  assert.ok(f.tel.weer <= 1, 'weer niet elke tik');
  t += 3 * 3600000; f.zet(t); await f.m.tik();
  assert.strictEqual(f.tel.weer, 2);
});

test('fase 1: oude stand met namen en registerrij weg → publiceer laat ze weg; agenda faalt → vak blijft zoals het was', async () => {
  const f = fase1({ aan: true });
  await f.m.verzamel(f.nu());
  f.zetReg(false);
  await f.m.publiceer();
  assert.doesNotMatch(html(f.D), /Wietske|Fenna/);
  const g = fase1({ aan: false, tijdlijnFaalt: true });
  const s = path.join(g.dir, 'stand.json');
  fs.writeFileSync(s, JSON.stringify({ inhoud: { datum: '2026-11-16', agenda: [{ wd: 'do', dg: '19', mn: 'nov', titel: 'Eerder gelezen', tijd: '16:00', label: 'HAGRO' }] } }));
  const i = await g.m.verzamel(g.nu());
  assert.deepStrictEqual(i.agenda.map((a) => a.titel), ['Eerder gelezen']); assert.strictEqual(i.bronnen.agenda, false);
});

test('fase 1 info: alleen tellingen, geen namen', async () => {
  const f = fase1({ aan: true });
  await f.m.verzamel(f.nu());
  const j = JSON.stringify(f.m.info());
  assert.doesNotMatch(j, /Wietske|Fenna|Jorrit|HAGRO-vergadering/);
  assert.match(j, /"vakken":\{"agenda":5,"artsen":6,"jarig":2,"weer":true,"info":0,"volle_naam":false,"nieuws":0\}/);
});

// ── wv3015 fase 2: volle naam achter de nieuwe registertekst, infoschermen alleen met Davids Ja op precies die kaart ──
const NIEUW = ['i. ... artsen van vandaag (voor- en achternaam, ook waarnemers, en dagdeel) ... Vrije tekst (weekbericht, mededeling, infoschermen) alleen na Davids knop per bericht of per set ...'];
const SET = { set: '2026-11-13', sleutel: 'wv9001', kaart: { titel: 'Personeelsscherm — deze infoschermen tonen?', waarom: 'Proef.', waar: 'overal', deadline: '2026-11-20', na: ['Ja = op het scherm.'] },
  schermen: [
    { kop: 'Proefinfo een', intro: 'Inleiding.', punten: [{ titel: 'Punt A', tekst: 'Tekst A.' }, { titel: 'Punt B', tekst: 'Tekst B.' }], bron: 'Verzonnen bron 1', tot: '2026-12-11' },
    { kop: 'Proefinfo twee', intro: '', punten: [{ titel: 'Punt C', tekst: 'Tekst C.' }], bron: 'Verzonnen bron 2', tot: '2026-11-17' },
  ] };
SET.vraag_id = PS._t.fnv('voorjou:' + SET.sleutel + ':kaart');
// Ja op de kaart zoals de module hem opbouwt; voor een ongeldige set de kaart met de hand (David zag die tekst), zodat alleen de vormtoets weigert
const kaartVan = (set) => (PS._t.setKaart(set) || { kaart: { titel: set.kaart.titel, waarom: set.kaart.waarom, waar: set.kaart.waar, deadline: set.kaart.deadline,
  stappen: set.schermen.map((x) => PS._t.stapTekst(x, set.set)).concat(set.kaart.na) } }).kaart;
const jaVoor = (set, extra) => ({ ['job1:' + set.vraag_id]: { antwoord: Object.assign({ keuze: 'ja', t: '2026-11-13T12:00:00Z', kaart_hash: PS._t.kaartHash(kaartVan(set)) }, extra || {}) } });
function fase2(o = {}) {
  const f = fase1(Object.assign({ aan: true, tekst: NIEUW }, o));
  if (o.set !== null) fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: [o.set || SET] }));
  return f;
}

test('fase 2 volle naam: alleen met de zin in de registertekst; vaste artsen en waarnemers; andere praktijk en roostertitel nooit', async () => {
  const { m, D } = fase2({ set: null });
  const i = await m.verzamel(Date.parse('2026-11-16T09:00:00Z'));
  assert.strictEqual(i.volle_naam, true);
  assert.deepStrictEqual(i.artsen.map((a) => a.naam), ['Ed Kort', 'Hidde Invaller', 'Hugo Kortnaam', 'Jorrit Bakkerus', 'Sanne van Hoorn', 'Wietske Kwakkel']);
  await m.publiceer();
  const h = html(D);
  assert.match(h, /Ed Kort/); assert.match(h, /Hidde Invaller/); assert.match(h, /Sanne van Hoorn/); assert.doesNotMatch(h, /Waarnemer|Andere Praktijk|Morgen Dokter|JB 8-12|Testerink|1990/);
  // kruisproef: oude tekst (de zin staat alleen in een ándere rij) = voornaam en Waarnemer
  const g = fase2({ set: null, tekst: ['i. artsen van vandaag (voornaam en dagdeel)'] });
  const j = await g.m.verzamel(Date.parse('2026-11-16T09:00:00Z'));
  assert.strictEqual(j.volle_naam, false); assert.ok(j.artsen.some((a) => a.naam === 'Waarnemer')); assert.ok(!j.artsen.some((a) => / /.test(a.naam)));
  // kruisproef: rij uit met de nieuwe tekst = geen artsen
  const u = fase2({ set: null, aan: 'uit' });
  assert.strictEqual((await u.m.verzamel(Date.parse('2026-11-16T09:00:00Z'))).artsen, null);
});

test('fase 2 volle naam: rij terug naar de oude tekst → publiceer zonder achternamen, ook vóór het volgende verzamelen; tik verzamelt meteen', async () => {
  const f = fase2({ set: null });
  f.zet(Date.parse('2026-11-16T09:00:00Z'));
  await f.m.tik();
  assert.match(html(f.D), /Hidde Invaller/);
  f.zetReg(true, ['i. artsen van vandaag (voornaam en dagdeel)']);
  await f.m.publiceer();
  assert.doesNotMatch(html(f.D), /Kwakkel|Invaller/);
  f.zet(f.nu() + 5 * 60000); await f.m.tik();
  const h = html(f.D);
  assert.match(h, /Wietske/); assert.match(h, /Waarnemer/); assert.doesNotMatch(h, /Kwakkel|Invaller/);
});

test('fase 2 infoschermen: zonder Ja niets; met Ja op precies deze kaart wel; einddatum telt; kruisproeven', async () => {
  const t = Date.parse('2026-11-16T09:00:00Z');
  // geen Ja
  let f = fase2();
  assert.deepStrictEqual((await f.m.verzamel(t)).info, []);
  await f.m.publiceer(); assert.doesNotMatch(html(f.D), /Proefinfo/);
  // Ja op de goede kaart
  f = fase2({ vragen: jaVoor(SET) });
  let i = await f.m.verzamel(t);
  assert.deepStrictEqual(i.info.map((x) => x.kop), ['Proefinfo een', 'Proefinfo twee']);
  await f.m.publiceer();
  let h = html(f.D);
  assert.match(h, /<section class="paneel aan" data-s="20">/); assert.strictEqual((h.match(/class="paneel info(?: smal| laag)?"/g) || []).length, 2);
  assert.match(h, /Proefinfo een/); assert.match(h, /Bron: Verzonnen bron 1/); assert.doesNotMatch(h, /Info 1\/2/);
  // kruisproeven: Nee, andere hash, tekst na de Ja gewijzigd, vraag-id van een andere kaart, rij zonder het woord infoschermen
  const kruis = [
    ['Nee', fase2({ vragen: jaVoor(SET, { keuze: 'nee' }) })],
    ['andere hash', fase2({ vragen: jaVoor(SET, { kaart_hash: 'f'.repeat(64) }) })],
    ['tekst gewijzigd', fase2({ vragen: jaVoor(SET), set: Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { intro: 'Andere inleiding.' }), SET.schermen[1]] }) })],
    ['andere sleutel', fase2({ vragen: jaVoor(SET), set: Object.assign({}, SET, { sleutel: 'wv9002' }) })],
    ['rij zonder infoschermen', fase2({ vragen: jaVoor(SET), tekst: ['i. artsen van vandaag (voor- en achternaam, ook waarnemers)'] })],
    ['rij noemt infoschermen in een ontkenning', fase2({ vragen: jaVoor(SET), tekst: ['i. artsen van vandaag (voor- en achternaam). Nooit infoschermen.'] })],
    ['einddatum > 28 dagen', fase2({ vragen: jaVoor(Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { tot: '2026-12-12' })] })), set: Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { tot: '2026-12-12' })] }) })],
    ['onbestaande datum', fase2({ vragen: jaVoor(Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { tot: '2026-11-31' })] })), set: Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { tot: '2026-11-31' })] }) })],
    ['rij uit', fase2({ vragen: jaVoor(SET), aan: 'uit' })],
  ];
  for (const [w, g] of kruis) { assert.deepStrictEqual((await g.m.verzamel(t)).info, [], w); await g.m.publiceer(); assert.doesNotMatch(html(g.D), /Proefinfo/, w); }
  // einddatum: op 18-11 is scherm twee (tot 17-11) weg
  f = fase2({ vragen: jaVoor(SET) });
  i = await f.m.verzamel(Date.parse('2026-11-18T09:00:00Z'));
  assert.deepStrictEqual(i.info.map((x) => x.kop), ['Proefinfo een']);
  // ongeldig scherm in de set (adres) = hele set weg
  const slecht = Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { punten: [{ titel: 'Mail', tekst: 'iemand@voorbeeld.nl' }] })] });
  const s2 = fase2({ vragen: jaVoor(Object.assign({}, slecht, { schermen: [SET.schermen[0]] })), set: slecht });
  assert.deepStrictEqual((await s2.m.verzamel(t)).info, []);
  assert.strictEqual(PS._t.infoNorm(slecht.schermen[0]), null);
});

test('fase 2 tik: vrijgave of Ja verschijnt bij de volgende tik (niet pas na 30 min); verlopen scherm verdwijnt bij de dagwissel', async () => {
  const f = fase2({ set: null });
  let t = Date.parse('2026-11-17T09:00:00Z'); f.zet(t);
  await f.m.tik();
  assert.doesNotMatch(html(f.D), /Proefinfo/);
  fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: [SET] }));   // echte volgorde: set vóór de kaart
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Proefinfo/, 'set zonder Ja');
  fs.writeFileSync(f.vragenPad, JSON.stringify(jaVoor(SET)));                                // Davids Ja: alleen vragen.json verandert
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.match(html(f.D), /Proefinfo twee/, 'Ja werkt bij de volgende tik');
  fs.writeFileSync(f.vragenPad, '{}');                                                        // Ja weg (bv. na 30 dagen opgeruimd)
  await f.m.publiceer();
  assert.doesNotMatch(html(f.D), /Proefinfo/, 'publiceer controleert de Ja opnieuw');
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Proefinfo/);
  fs.writeFileSync(f.vragenPad, JSON.stringify(jaVoor(SET)));
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.match(html(f.D), /Proefinfo twee/);
  t = Date.parse('2026-11-17T23:30:00Z'); f.zet(t); await f.m.tik();   // 18-11 00:30 in Amsterdam: wv4208 buiten schermtijd = zwart, wel verzameld
  assert.match(html(f.D), /data-soort="rust"/); assert.doesNotMatch(html(f.D), /Proefinfo/);
  assert.strictEqual(f.m.info().vakken.info, 1);
  t = Date.parse('2026-11-18T05:50:00Z'); f.zet(t); await f.m.tik();   // 06:50: het gewone scherm gaat vooraf mee
  const h = html(f.D);
  assert.match(h, /Proefinfo een/); assert.doesNotMatch(h, /Proefinfo twee/);
});

test('fase 2 rotatie: het script wisselt op de wandklok (20 s hoofdscherm, 9 s per punt van een infoscherm) en slaat verlopen panelen over', () => {
  const vm = require('vm');
  const tot = (d) => Date.parse(d + 'T00:00:00+01:00');
  const doc = PS.bouwHtml({ gemaakt: 0, houdbaar_tot: Date.parse('2027-01-01T00:00:00Z'), leeg: false, inhoud: { agenda: [], artsen: null, jarig: null,
    info: [Object.assign({ set: '2026-11-13' }, SET.schermen[0]), Object.assign({ set: '2026-11-13' }, SET.schermen[1])] } });
  const scr = /<script>([\s\S]*?)<\/script>/.exec(doc)[1];
  const panelen = [...doc.matchAll(/<section class="paneel( info(?: smal| laag)?)?( aan)?" data-s="(\d+)"(?: data-b="\d+" data-n="\d+")?(?: data-tot="(\d+)")?/g)].map((m) => {
    const cls = new Set(['paneel'].concat(m[2] ? ['aan'] : []));
    return { s: m[3], tot: m[4] || null, cls, getAttribute: (k) => (k === 'data-s' ? m[3] : k === 'data-tot' ? m[4] || null : null),
      classList: { remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) }, querySelectorAll: () => [] };   // wv3154: geen bladen
  });
  assert.deepStrictEqual(panelen.map((p) => p.s), ['20', infoS(SET.schermen[0]), infoS(SET.schermen[1])]);
  const A = 20, B = A + Number(panelen[1].s), C = B + Number(panelen[2].s);
  assert.strictEqual(Number(panelen[2].tot), tot('2026-11-18'));
  const zichtbaar = (ms) => {
    const ctx = { document: { getElementById: () => null, querySelectorAll: () => panelen, body: {} }, innerWidth: 1920, innerHeight: 1080, addEventListener() {}, setInterval() {},
      Date: class extends Date { constructor(...a) { super(...(a.length ? a : [ms])); } } };
    vm.runInNewContext(scr, ctx);
    return panelen.map((p) => p.cls.has('aan'));
  };
  const b = Math.floor(Date.parse('2026-11-16T09:00:00Z') / (C * 1000)) * C * 1000;   // begin van een ronde
  assert.deepStrictEqual(zichtbaar(b + 5000), [true, false, false]);
  assert.deepStrictEqual(zichtbaar(b + (A + 5) * 1000), [false, true, false]);
  assert.deepStrictEqual(zichtbaar(b + (B + 5) * 1000), [false, false, true]);
  // na 18-11 00:00 is paneel 3 verlopen: paneel 3 nooit meer
  const c = Math.ceil(tot('2026-11-18') / (B * 1000)) * B * 1000;
  for (let k = 0; k < B; k += 5) assert.strictEqual(zichtbaar(c + k * 1000)[2], false);
  assert.deepStrictEqual(zichtbaar(c + (A + 5) * 1000), [false, true, false]);
});

// ── wv3020: in de app bladeren, infoschermen aan/uit, extra pagina aanvragen ──
test('wv3020 uit: meteen een nieuwe envelop zonder dat scherm (hoger volgnr), blijft weg bij de tik; aan = weer erop', async () => {
  const f = fase2({ vragen: jaVoor(SET) });
  let t = Date.parse('2026-11-16T09:00:00Z'); f.zet(t);
  await f.m.tik();
  assert.match(html(f.D), /Proefinfo een/);
  const st = await f.m.appStand();
  const [een, twee] = st.schermen.filter((x) => x.soort === 'info' && x.id !== PS.JARIG_ID && x.id !== PS.WEEK_ID);
  assert.strictEqual(een.titel, 'Proefinfo een'); assert.strictEqual(een.aan, true); assert.strictEqual(twee.aan, true);
  const v0 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  t += 1000; f.zet(t);
  const r = await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: een.id, aan: false } });
  assert.strictEqual(r.status, 200);
  assert.ok(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v0, 'nieuwe envelop');
  let h = html(f.D);
  assert.doesNotMatch(h, /Proefinfo een/); assert.match(h, /Proefinfo twee/); assert.doesNotMatch(h, /class="stip"/);   // wv4141: één scherm = geen stipjes
  t += 5 * 60000; f.zet(t); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Proefinfo een/, 'blijft uit na de tik');
  t += 31 * 60000; f.zet(t); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Proefinfo een/, 'blijft uit na opnieuw verzamelen');
  const st2 = await f.m.appStand();
  const e2 = st2.schermen.find((x) => x.id === een.id);
  assert.strictEqual(e2.aan, false); assert.strictEqual(e2.uit, true); assert.match(e2.html, /Staat uit/); assert.match(e2.html, /Proefinfo een/);
  assert.strictEqual(f.m.info().info_uit, 1);
  // weer aan
  const r2 = await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: een.id, aan: true } });
  assert.strictEqual(r2.status, 200);
  h = html(f.D); assert.match(h, /Proefinfo een/); assert.match(h, /Proefinfo twee/);
  // alles uit = alleen Komende weken (geen wissel meer)
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: een.id, aan: false } });
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: twee.id, aan: false } });
  assert.strictEqual((html(f.D).match(/class="paneel info/g) || []).length, 0);
  assert.strictEqual((await f.m.appStand()).schermen[0].looptijd_s, 20, 'wv4141: Fenna is jarig op 16-11, de felicitatiepagina wisselt nog');
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.JARIG_ID, aan: false } });
  assert.doesNotMatch(html(f.D), /paneel jarig/);
  assert.strictEqual((await f.m.appStand()).schermen[0].looptijd_s, null);
});

test('wv3020 aan alleen met Ja en binnen de looptijd: andere/onbekende id, Ja weg, tekst gewijzigd of verlopen = geweigerd (kruisproeven)', async () => {
  const t = Date.parse('2026-11-16T09:00:00Z');
  const mk = async () => { const f = fase2({ vragen: jaVoor(SET) }); f.zet(t); await f.m.tik(); const st = await f.m.appStand(); return { f, ids: st.schermen.filter((x) => x.soort === 'info' && x.id !== PS.JARIG_ID && x.id !== PS.WEEK_ID).map((x) => x.id) }; };
  let { f, ids } = await mk();
  const aan = (id) => f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id, aan: true } });
  assert.strictEqual((await aan('nietgoed')).status, 400);
  assert.strictEqual((await aan('0123456789abcdef')).status, 409, 'onbekend scherm');
  // Ja weg na het uitzetten
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[0], aan: false } });
  fs.writeFileSync(f.vragenPad, '{}');
  assert.strictEqual((await aan(ids[0])).status, 409, 'Ja weg');
  assert.doesNotMatch(html(f.D), /Proefinfo een/);
  f.zet(t + 5 * 60000); await f.m.tik(); assert.doesNotMatch(html(f.D), /Proefinfo/, 'tik haalt de rest weg');
  // tekst na de Ja gewijzigd: oude id bestaat niet meer, nieuwe set heeft geen Ja
  ({ f, ids } = await mk());
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[0], aan: false } });
  fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: [Object.assign({}, SET, { schermen: [Object.assign({}, SET.schermen[0], { intro: 'Nieuwe tekst.' }), SET.schermen[1]] })] }));
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[0], aan: true } })).status, 409, 'tekst gewijzigd');
  // verlopen: scherm twee loopt tot 17-11; op 18-11 niet meer aan te zetten
  ({ f, ids } = await mk());
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[1], aan: false } });
  f.zet(Date.parse('2026-11-18T09:00:00Z'));
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[1], aan: true } })).status, 409, 'verlopen');
  assert.doesNotMatch(html(f.D), /Proefinfo twee/);
  // registerrij zonder infoschermen: niets aan te zetten
  ({ f, ids } = await mk());
  await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[0], aan: false } });
  f.zetReg(true, ['i. artsen van vandaag (voor- en achternaam)']);
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: ids[0], aan: true } })).status, 409, 'rij zonder infoschermen');
});

test('wv3020 voorbeeld per scherm: eigen doek met dat paneel zichtbaar, titel, looptijd, van/tot; hoofdscherm = de envelop', async () => {
  const f = fase2({ vragen: jaVoor(SET) });
  f.zet(Date.parse('2026-11-16T09:00:00Z')); await f.m.tik();
  const st = await f.m.appStand();
  const wk = st.schermen.splice(2, 1)[0];   // wv4149: weekpagina (zonder eigen registerrij = proef) direct na de felicitatiepagina
  assert.deepStrictEqual([wk.id, wk.titel, wk.proef, wk.aan, wk.looptijd_s], [PS.WEEK_ID, 'Deze week op Tolgaarde', true, false, 25]);
  assert.strictEqual(st.schermen.length, 4);   // wv4141: + felicitatiepagina
  assert.deepStrictEqual(st.schermen.map((x) => [x.soort, x.titel, x.looptijd_s]), [['hoofd', 'Komende weken', 20], ['info', 'Gefeliciteerd (jarig vandaag)', 20], ['info', 'Proefinfo een', Number(infoS(SET.schermen[0]))], ['info', 'Proefinfo twee', Number(infoS(SET.schermen[1]))]]);
  assert.strictEqual(st.schermen[0].html, undefined); assert.strictEqual(st.voorbeeld_html, ruw(f.D));
  const h = kaal(st.schermen[3].html);
  assert.match(h, /<section class="paneel info(?: smal| laag)? aan" data-s="\d+"/); assert.match(h, /<section class="paneel" data-s="20">/);
  assert.doesNotMatch(h, /Proefinfo een/);
  assert.strictEqual(st.schermen[2].van, '2026-11-13'); assert.strictEqual(st.schermen[2].tot, '2026-12-11');
  assert.match(st.schermen[1].html, /<section class="paneel jarig aan"/); assert.match(st.schermen[1].html, /Fenna/);
  // bouwHtml zonder toon = hoofdscherm zichtbaar (zoals de tv zonder script)
  const d = PS.bouwHtml({ gemaakt: 0, houdbaar_tot: 1, leeg: false, inhoud: { agenda: [], info: [Object.assign({}, SET.schermen[0], { set: SET.set })] } });
  assert.match(d, /<section class="paneel aan" data-s="20">/); assert.match(d, /<section class="paneel info(?: smal| laag)?" data-s="\d+"/);
});

test('wv3020 aanvraag: precies één rij met Davids woorden letterlijk; zelfde tekst dezelfde dag = geen tweede; grenzen; mislukt = niets bewaard', async () => {
  const f = fase2({ set: null });
  f.zet(Date.parse('2026-11-16T09:00:00Z'));
  const rijen = []; let faal = false;
  const m = PS.maak({ dir: f.dir, vault: f.vault, registerPad: path.join(f.vault, 'register.json'), vragenPad: f.vragenPad, d1: f.D.d1, cf: f.C.cf, nu: f.nu, melding: async () => {}, fout: () => {},
    werkvoorraad: async (o) => { if (faal) throw new Error('weg'); rijen.push(o); return { id: 4000 + rijen.length }; } });
  const vraag = (tekst) => m.app({ pad: '/app/personeelsscherm/aanvraag', methode: 'POST', body: { tekst } });
  const tekst = 'De griepvaccinatie-campagne: data en wie wat doet';
  let r = await vraag(tekst);
  assert.strictEqual(r.status, 200); assert.strictEqual(rijen.length, 1);
  assert.ok(rijen[0].prompt.includes('«' + tekst + '»'), 'letterlijk');
  assert.match(rijen[0].label, /^machinekamer:personeelsscherm-aanvraag-20261116-[0-9a-f]{8}$/);
  assert.match(rijen[0].prompt, /OVIS Scherm — dit infoscherm tonen\?/); assert.match(rijen[0].prompt, /"aanvraag"/);
  r = await vraag('  de GRIEPVACCINATIE-campagne:   data en wie wat doet ');
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.al, true); assert.strictEqual(rijen.length, 1, 'geen tweede rij');
  assert.strictEqual((await vraag('')).status, 400); assert.strictEqual((await vraag('x'.repeat(501))).status, 400); assert.strictEqual(rijen.length, 1);
  // regeleinden en stuurtekens worden spaties (één regel in de opdracht)
  await vraag('Regel een\nregel twee drie'); assert.ok(rijen[1].prompt.includes('«Regel een regel twee drie»'));
  faal = true; r = await vraag('Iets dat mislukt'); assert.strictEqual(r.status, 503); faal = false;
  assert.strictEqual((await m.appStand()).aanvragen.length, 2, 'mislukte aanvraag niet bewaard');
  await vraag('Drie'); await vraag('Vier vier'); await vraag('Vijf vijf');
  r = await vraag('Zes zes'); assert.strictEqual(r.status, 429); assert.strictEqual(rijen.length, 5);
  f.zet(Date.parse('2026-11-17T09:00:00Z')); assert.strictEqual((await vraag('Zes zes')).status, 200, 'volgende dag weer');
  // zonder werkvoorraad-koppeling: nette weigering
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/aanvraag', methode: 'POST', body: { tekst } })).status, 503);
});

test('wv3020 aanvraag-stand: wacht → kaart (set met aanvraag, nog geen Ja) → aan (Ja); nooit het wv-nummer', async () => {
  const f = fase2({ set: null });
  f.zet(Date.parse('2026-11-16T09:00:00Z'));
  const m = PS.maak({ dir: f.dir, vault: f.vault, registerPad: path.join(f.vault, 'register.json'), vragenPad: f.vragenPad, d1: f.D.d1, cf: f.C.cf, nu: f.nu, fout: () => {},
    werkvoorraad: async () => ({ id: 4321 }) });
  await m.app({ pad: '/app/personeelsscherm/aanvraag', methode: 'POST', body: { tekst: 'Proefonderwerp' } });
  let a = (await m.appStand()).aanvragen;
  assert.deepStrictEqual(a.map((x) => [x.tekst, x.stand]), [['Proefonderwerp', 'wacht']]); assert.strictEqual(JSON.stringify(a).includes('4321'), false);
  const set = Object.assign({}, SET, { aanvraag: 'wv4321' });
  fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: [set] }));
  assert.strictEqual((await m.appStand()).aanvragen[0].stand, 'kaart');
  fs.writeFileSync(f.vragenPad, JSON.stringify(jaVoor(SET)));
  assert.strictEqual((await m.appStand()).aanvragen[0].stand, 'aan');
});

// ── wv3023: nieuwsscherm (NOS-koppen) — alleen met de registerzin, pod haalt hooguit elk kwartier, alleen kop + tijd, weg bij storing of oud ──
const T0 = Date.parse('2026-11-16T09:00:00Z');   // ma 10:00 Amsterdam
const rfc = (ms) => new Date(ms).toUTCString().replace('GMT', '+0000');
function rss(items, o = {}) {
  const x = '<?xml version="1.0" encoding="UTF-8"?>\r\n<rss version="2.0">\r\n  <channel>\r\n    <title><![CDATA[NOS Nieuws]]></title>\r\n    <pubDate>' + rfc(T0) + '</pubDate>\r\n'
    + items.map((it) => '    <item>\r\n' + (it.voor || '') + '      <title>' + it.titel + '</title>\r\n      <link>https://voorbeeld.invalid/l/1</link>\r\n'
      + '      <description><![CDATA[<p>Beschrijving die nooit op het scherm mag.</p><title>Valse kop uit de beschrijving</title>]]></description>\r\n'
      + '      <pubDate>' + (it.pd || rfc(it.ms)) + '</pubDate>\r\n      <enclosure url="https://voorbeeld.invalid/b.jpg" type="image/jpeg"/>\r\n    </item>\r\n').join('')
    + '  </channel>\r\n</rss>\r\n';
  return o.afgekapt ? x.slice(0, Math.floor(x.length * 0.7)) : x;
}
const KOPPEN = ['Eerste proefkop over het weer', 'Tweede proefkop over de trein', 'Derde proefkop over de markt', 'Vierde proefkop over sport', 'Vijfde proefkop over kunst', 'Zesde proefkop die niet meer past'];
const vers = (n = 6, oud = 0) => KOPPEN.slice(0, n).map((k, i) => ({ titel: '<![CDATA[' + k + ']]>', ms: T0 - oud - (i + 1) * 7 * 60000 }));
const MET_NIEUWS = [NIEUW[0] + ' Nieuws: de vijf nieuwste koppen van de NOS (alleen kop en tijd, bron genoemd), automatisch ververst, zonder knop per kop.'];
function nieuwsOpzet(o = {}) {
  let feed = o.feed !== undefined ? o.feed : () => rss(vers());
  const f = fase1(Object.assign({ aan: true, tekst: MET_NIEUWS, nieuws: () => feed() }, o));
  f.zet(T0);
  return Object.assign(f, { zetFeed: (g) => { feed = g; } });
}
const nieuwsPaneel = (h) => { const m = /<section class="paneel nieuws[^"]*"[^>]*>[\s\S]*?<\/section>/.exec(h); return m ? m[0] : null; };

test('wv3023 nieuwsKoppen: CDATA, HTML, entiteiten, stuur- en richtingstekens, te lange kop, link, beschrijving en volgorde', () => {
  const lang = 'Een heel lange proefkop die maar doorgaat en doorgaat over van alles en nog wat zodat hij zeker langer wordt dan honderdtien tekens samen';
  const xml = rss([
    { titel: '<![CDATA[<b>Vet</b> en <script>alert(1)</script>schoon]]>', ms: T0 - 60000 },
    { titel: 'Kop met &lt;i&gt;opmaak&lt;/i&gt; &amp; entiteit &#8220;citaat&#8221;', ms: T0 - 2 * 60000 },
    { titel: '<![CDATA[' + lang + ']]>', ms: T0 - 3 * 60000 },
    { titel: 'Stuur\u0007teken‮omgekeerd​weg', ms: T0 - 4 * 60000 },
    { titel: '<![CDATA[Lees meer op https://voorbeeld.invalid]]>', ms: T0 - 5 * 60000 },
    { titel: '<![CDATA[Mail ons@voorbeeld.invalid]]>', ms: T0 - 6 * 60000 },
    { titel: '<![CDATA[Uit de toekomst]]>', ms: T0 + 3600000 },
    { titel: '<![CDATA[Van eergisteren]]>', ms: T0 - 30 * 3600000 },
    { titel: '<![CDATA[Zonder datum]]>', pd: 'geen datum' },
    { titel: '<![CDATA[Vet en schoon]]>', ms: T0 - 7 * 60000 },   // dubbel na schoonmaken
    { titel: '<![CDATA[Ouder maar wel binnen een dag]]>', ms: T0 - 10 * 3600000 },
    { titel: '<![CDATA[Nog ouder]]>', ms: T0 - 11 * 3600000 },
  ]);
  const n = PS._t.nieuwsKoppen(xml, T0);
  assert.ok(n);
  const k = n.items.map((x) => x.kop);
  assert.strictEqual(k.length, 5);
  assert.strictEqual(k[0], 'Vet en schoon');
  assert.strictEqual(k[1], 'Kop met opmaak & entiteit “citaat”');
  assert.ok([...k[2]].length <= 110 && k[2].endsWith('…') && lang.startsWith(k[2].slice(0, -1)), 'ingekort op een woordgrens');
  assert.strictEqual(k[3], 'Stuur teken omgekeerd weg');
  assert.strictEqual(k[4], 'Ouder maar wel binnen een dag', 'link, adres, toekomst, > 1 dag, zonder datum en dubbel vallen weg');
  assert.strictEqual(n.nieuwste, T0 - 60000);
  const alles = JSON.stringify(n);
  assert.doesNotMatch(alles, /script|alert|<|>|https?:|@|Beschrijving|Valse kop|\.jpg|‮|\u0007|​/);
});

test('wv3023 nieuwsKoppen: kapotte xml, afgekapt, geen RSS, te groot, oud nieuws of niets bruikbaars = null', () => {
  assert.ok(PS._t.nieuwsKoppen(rss(vers()), T0));
  assert.strictEqual(PS._t.nieuwsKoppen(rss(vers(), { afgekapt: true }), T0), null, 'afgekapt');
  assert.strictEqual(PS._t.nieuwsKoppen('<html><body>Fout 502</body></html>', T0), null, 'geen RSS');
  assert.strictEqual(PS._t.nieuwsKoppen('<rss><channel><item><title>x', T0), null, 'kapot');
  assert.strictEqual(PS._t.nieuwsKoppen('', T0), null); assert.strictEqual(PS._t.nieuwsKoppen(null, T0), null); assert.strictEqual(PS._t.nieuwsKoppen({ a: 1 }, T0), null);
  assert.strictEqual(PS._t.nieuwsKoppen(rss(vers()).replace('</channel>', ' '.repeat(2 * 1024 * 1024) + '</channel>'), T0), null, 'te groot');
  assert.strictEqual(PS._t.nieuwsKoppen(rss(vers(5, 6 * 3600000)), T0), null, 'nieuwste ouder dan 6 uur');
  assert.ok(PS._t.nieuwsKoppen(rss(vers(5, 6 * 3600000 - 8 * 60000)), T0), 'net binnen 6 uur');
  assert.strictEqual(PS._t.nieuwsKoppen(rss([{ titel: '<![CDATA[https://alleen.link]]>', ms: T0 - 60000 }]), T0), null, 'niets bruikbaars');
});

test('wv3023 zonder registerzin geen nieuws en geen ophalen (ook niet als de zin in een andere rij staat of de rij uit staat)', async () => {
  for (const [w, o] of [['oude tekst', { tekst: NIEUW }], ['rij uit', { aan: 'uit' }], ['geen rij', { aan: false }]]) {
    const f = nieuwsOpzet(o);
    await f.m.tik();
    assert.strictEqual(f.tel.nieuws, 0, w + ': niet opgehaald');
    assert.doesNotMatch(html(f.D), /paneel nieuws|<h1>Nieuws|NOS|proefkop/, w);
    assert.ok(!(await f.m.appStand()).schermen.some((x) => /Nieuws/.test(x.titel)), w + ': niet in de app');
    assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.NIEUWS_ID, aan: true } })).status, 409, w + ': niet aan te zetten');
  }
});

test('wv3023 met registerzin: vijf koppen met tijd, Bron: NOS, geen link/beeld/beschrijving; wisselt mee (20 s) en valt op de wandklok weg na 6 uur', async () => {
  const f = nieuwsOpzet();
  await f.m.tik();
  assert.strictEqual(f.tel.nieuws, 1);
  const h = html(f.D), p = nieuwsPaneel(h);
  assert.ok(p, 'nieuwspaneel');
  assert.strictEqual((p.match(/class="nws"/g) || []).length, 5);
  assert.match(p, /<span class="nt">09:53<\/span><span class="nk">Eerste proefkop over het\u00a0weer<\/span>/);
  assert.doesNotMatch(h, /Zesde proefkop|Beschrijving|Valse kop|voorbeeld\.invalid|\.jpg/);
  assert.match(p, /Bron: NOS/); assert.match(p, /data-s="20"/);
  assert.match(p, new RegExp('data-tot="' + (T0 - 7 * 60000 + 6 * 3600000) + '"'));
  assert.match(h, /<section class="paneel aan" data-s="20">/, 'Komende weken blijft eerst');
  assert.strictEqual(f.m.info().vakken.nieuws, 5); assert.strictEqual(f.m.info().nieuws_mag, true);
  assert.doesNotMatch(JSON.stringify(f.m.info()), /proefkop/, '/health: alleen het aantal');
  // app: eigen scherm Nieuws (NOS), aan, met voorbeeld; hoofdscherm wisselt
  const st = await f.m.appStand();
  const n = st.schermen.find((x) => x.id === PS.NIEUWS_ID);
  assert.deepStrictEqual([n.soort, n.titel, n.looptijd_s, n.aan, n.uit], ['info', 'Nieuws (NOS)', 20, true, false]);
  assert.match(n.html, /<section class="paneel nieuws aan"/); assert.match(n.html, /Eerste proefkop/);
  assert.strictEqual(st.schermen[0].looptijd_s, 20);
});

test('wv3023 ophalen hooguit elk kwartier; mislukt, kapot, oud of timeout = scherm weg (geen oude koppen)', async () => {
  const f = nieuwsOpzet();
  await f.m.tik(); assert.strictEqual(f.tel.nieuws, 1);
  f.zet(T0 + 5 * 60000); await f.m.tik(); f.zet(T0 + 10 * 60000); await f.m.tik();
  assert.strictEqual(f.tel.nieuws, 1, 'niet vaker dan elk kwartier');
  f.zetFeed(() => { throw new Error('weg'); });
  f.zet(T0 + 15 * 60000); await f.m.tik();
  assert.strictEqual(f.tel.nieuws, 2); assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'ophalen faalt = weg');
  f.zet(T0 + 20 * 60000); await f.m.tik(); assert.strictEqual(f.tel.nieuws, 2, 'ook na een fout hooguit elk kwartier');
  f.zetFeed(() => rss(vers())); f.zet(T0 + 30 * 60000); await f.m.tik();
  assert.ok(nieuwsPaneel(html(f.D)), 'terug');
  f.zetFeed(() => rss(vers(), { afgekapt: true })); f.zet(T0 + 45 * 60000); await f.m.tik();
  assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'kapotte xml = weg');
  f.zetFeed(() => rss(vers())); f.zet(T0 + 60 * 60000); await f.m.tik(); assert.ok(nieuwsPaneel(html(f.D)));
  f.zet(T0 + 7 * 3600000); await f.m.tik();   // feed blijft de koppen van 10:00 geven: nu > 6 uur oud
  assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'oud nieuws = weg');
  // timeout: de tik wacht niet eindeloos en het scherm valt weg
  const g = nieuwsOpzet({ nieuwsTimeoutMs: 50 });
  await g.m.tik(); assert.ok(nieuwsPaneel(html(g.D)));
  g.zetFeed(() => new Promise(() => {}));
  g.zet(T0 + 15 * 60000);
  const t0 = Date.now(); await g.m.tik();
  assert.ok(Date.now() - t0 < 2000, 'tik hangt niet'); assert.strictEqual(nieuwsPaneel(html(g.D)), null, 'timeout = weg');
  // geen ophaalfunctie (oude server.js): niets
  const h = nieuwsOpzet(); const m = PS.maak({ dir: h.dir, vault: h.vault, registerPad: path.join(h.vault, 'register.json'), vragenPad: h.vragenPad, d1: h.D.d1, cf: h.C.cf, nu: h.nu, fout: () => {} });
  await m.tik(); assert.strictEqual(nieuwsPaneel(html(h.D)), null);
});

test('wv3023 publiceer zonder vers ophalen: oud (> 6 uur) of zin weg = niet op het scherm, ook niet uit de stand; tik haalt het meteen weg', async () => {
  const f = nieuwsOpzet();
  await f.m.tik(); assert.ok(nieuwsPaneel(html(f.D)));
  f.zet(T0 + 6 * 3600000); await f.m.publiceer();
  assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'publiceer controleert de leeftijd');
  const g = nieuwsOpzet();
  await g.m.tik(); assert.ok(nieuwsPaneel(html(g.D)));
  g.zetReg(true, NIEUW);
  await g.m.publiceer(); assert.strictEqual(nieuwsPaneel(html(g.D)), null, 'zin weg = meteen weg bij publiceren');
  g.zet(T0 + 5 * 60000); await g.m.tik();
  assert.strictEqual(nieuwsPaneel(html(g.D)), null); assert.strictEqual((await g.m.verzamel(g.nu())).nieuws, null);
  assert.strictEqual(g.tel.nieuws, 1, 'zonder zin niet meer opgehaald');
});

test('wv3023 uit in de app: meteen een envelop zonder nieuws, niet meer ophalen; weer aan = volgende tik vers', async () => {
  const f = nieuwsOpzet();
  await f.m.tik();
  const v0 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  f.zet(T0 + 1000);
  const r = await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.NIEUWS_ID, aan: false } });
  assert.strictEqual(r.status, 200);
  assert.ok(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v0);
  assert.strictEqual(nieuwsPaneel(html(f.D)), null);
  f.zet(T0 + 20 * 60000); await f.m.tik(); f.zet(T0 + 40 * 60000); await f.m.tik();
  assert.strictEqual(f.tel.nieuws, 1, 'uit = niet ophalen'); assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'blijft uit');
  f.zet(Date.parse('2026-11-20T09:00:00Z')); await f.m.tik(); assert.strictEqual(nieuwsPaneel(html(f.D)), null, 'blijft uit, ook dagen later');
  const st = await f.m.appStand(); const n = st.schermen.find((x) => x.id === PS.NIEUWS_ID);
  assert.deepStrictEqual([n.aan, n.uit], [false, true]); assert.strictEqual(st.schermen[0].looptijd_s, null);
  assert.strictEqual(f.m.info().nieuws_uit, true);
  // weer aan; de feed geeft nu koppen van vrijdag
  const T1 = Date.parse('2026-11-20T09:00:00Z');
  f.zetFeed(() => rss(KOPPEN.slice(0, 5).map((k, i) => ({ titel: k, ms: T1 - (i + 1) * 60000 }))));
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.NIEUWS_ID, aan: true } })).status, 200);
  f.zet(T1 + 60000); await f.m.tik();
  assert.ok(nieuwsPaneel(html(f.D)), 'volgende tik haalt vers'); assert.strictEqual(f.tel.nieuws, 2);
});

test('wv3023 bouwHtml: nieuws na Komende weken, vóór de infoschermen; app-voorbeeld zonder vers nieuws = uitlegregel; kop altijd ge-escaped', () => {
  const nieuws = { items: [{ kop: 'Kop met <b> & "aanhalingstekens"', ms: T0 - 60000 }, { kop: 'Kop van gisteren', ms: T0 - 12 * 3600000 }], nieuwste: T0 - 60000 };
  const h = PS.bouwHtml({ gemaakt: T0, houdbaar_tot: T0 + 1, leeg: false, inhoud: { agenda: [], nieuws, info: [Object.assign({}, SET.schermen[0], { set: SET.set })] } });
  assert.ok(h.indexOf('paneel nieuws') < h.indexOf('paneel info'));
  assert.match(h, /Kop met &lt;b&gt; &amp; &quot;aanhalingstekens&quot;/); assert.match(h, /<span class="nt">gisteren<\/span>/);
  const t = PS.bouwHtml({ gemaakt: T0, houdbaar_tot: T0 + 1, leeg: false, inhoud: { agenda: [], nieuws, info: [Object.assign({}, SET.schermen[0], { set: SET.set })] }, toon: 2 });
  assert.match(t, /<section class="paneel info(?: smal| laag)? aan"/); assert.match(t, /<section class="paneel nieuws" /);
  const leeg = PS.bouwHtml({ gemaakt: T0, houdbaar_tot: T0 + 1, leeg: false, inhoud: { agenda: [], nieuws: { items: [] }, info: [] }, toon: 1 });
  assert.match(leeg, /Nu geen recent nieuws/); assert.doesNotMatch(nieuwsPaneel(leeg), /data-tot/);
});

test('wv3023 nieuwsKoppen lineair (Codex MOET): kwaadaardige feeds van bijna 2 MB zijn snel klaar en geven niets of alleen goede koppen', () => {
  const kop = '<item><title>Goede proefkop</title><pubDate>' + rfc(T0 - 60000) + '</pubDate></item>';
  const vul = (stuk) => { const n = Math.floor((2 * 1024 * 1024 - 200) / stuk.length); return '<rss><channel>' + kop + stuk.repeat(n) + '</channel></rss>'; };
  for (const [w, stuk] of [['item zonder sluiting', '<item>'], ['item+title open', '<item><title>'], ['description open', '<item><description>'],
    ['CDATA open', '<item><title><![CDATA['], ['rss open', '<rss'], ['tag zonder >', '<item'], ['entiteiten', '&amp;&#x41;'], ['lege items', '<item></item>']]) {
    const x = vul(stuk); assert.ok(x.length <= 2 * 1024 * 1024, w);
    const t0 = Date.now(); const n = PS._t.nieuwsKoppen(x, T0); const ms = Date.now() - t0;
    assert.ok(ms < 1500, w + ': ' + ms + ' ms');
    assert.ok(n === null || n.items.every((y) => y.kop === 'Goede proefkop'), w);
  }
  // onafgesloten beschrijving (nesting klopt niet) = hele feed kapot
  const vals = '<rss><channel><item><description><title>Valse kop</title><pubDate>' + rfc(T0 - 60000) + '</pubDate></item>' + kop + '</channel></rss>';
  assert.strictEqual(PS._t.nieuwsKoppen(vals, T0), null);
  // Codex MOET ronde 2: item-opmaak in CDATA of commentaar (kanaal- of itembeschrijving) is geen item; titel in een kleinkind telt niet
  const pd = '<pubDate>' + rfc(T0 - 30000) + '</pubDate>';
  const listig = '<?xml version="1.0"?><rss version="2.0"><channel><title>NOS</title>'
    + '<description><![CDATA[<item><title>Kop uit CDATA</title>' + pd + '</item>]]></description>'
    + '<!-- <item><title>Kop uit commentaar</title>' + pd + '</item> -->'
    + '<item><description><item><title>Kop uit genest item</title>' + pd + '</item></description><title>Goede proefkop</title><pubDate>' + rfc(T0 - 60000) + '</pubDate></item>'
    + '<item><media:group><title>Kop uit kleinkind</title>' + pd + '</media:group></item>'
    + '<item><title><![CDATA[Tweede goede kop met </item> erin]]></title>' + pd + '</item>'
    + '</channel></rss>';
  assert.deepStrictEqual(PS._t.nieuwsKoppen(listig, T0).items.map((y) => y.kop), ['Tweede goede kop met erin', 'Goede proefkop']);
  assert.strictEqual(PS._t.nieuwsKoppen('<!DOCTYPE rss [<!ENTITY x "Kop">]><rss><channel>' + kop + '</channel></rss>', T0), null, 'DOCTYPE = weg');
  // kop of datum veel te lang = item weg
  assert.strictEqual(PS._t.nieuwsKoppen('<rss><channel><item><title>' + 'a '.repeat(1500) + '</title><pubDate>' + rfc(T0) + '</pubDate></item></channel></rss>', T0), null);
});

// ── wv3154: medisch nieuws (NHG, LHV, RIVM) dat zichzelf ververst + pagina Belangrijk (LHV/NHG langer vast); verzonnen feeds ──
const MT0 = Date.parse('2026-11-16T09:00:00Z');
const DAG = 24 * 3600000;
function mrss(items, o = {}) {
  const x = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n<title>Proefbron</title><description></description>'
    + '<atom:link href="https://voorbeeld.invalid/feed/" rel="self" type="application/rss+xml" />\n'
    + items.map((it) => '<item>\n<title>' + it.titel + '</title>\n<link>https://voorbeeld.invalid/' + encodeURIComponent(it.titel.slice(0, 20)) + '</link>\n'
      + '<pubDate>' + (it.pd || rfc(it.ms)) + '</pubDate>\n<guid isPermaLink="false">' + (it.guid || 'https://voorbeeld.invalid/?p=' + encodeURIComponent(it.titel)) + '</guid>\n'
      + '<description>' + (it.tekst === undefined ? '<![CDATA[Eerste proefzin over het bericht. Tweede proefzin met meer uitleg. Derde zin die niet meer past.]]>' : it.tekst) + '</description>\n'
      + '<content:encoded><![CDATA[<p>Volledige tekst die nooit op het scherm mag.</p>]]></content:encoded>\n</item>\n').join('')
    + '</channel>\n</rss>\n';
  return o.afgekapt ? x.slice(0, Math.floor(x.length * 0.6)) : x;
}
const MED_NHG = () => [
  { titel: 'Proefbericht NHG over duurzaam werken', ms: MT0 - 2 * 3600000 },
  { titel: 'Herziene NHG-Standaard Proefklacht verschenen', ms: MT0 - 1 * DAG },
  { titel: 'Altijd toegang tot de NHG-Richtlijnen in de proefapp', ms: MT0 - 2 * DAG },
  { titel: 'NHG-proefbericht van lang geleden', ms: MT0 - 40 * DAG },
];
const MED_LHV = () => [
  { titel: 'Proefsubsidie voor opleiden van medewerkers', ms: MT0 - 3 * 3600000 },
  { titel: 'LHV-proefbericht over regeldruk', ms: MT0 - 1 * DAG - 3600000 },
  { titel: 'Nieuwe proefpassen: controleer de vervaldata', ms: MT0 - 12 * DAG },
  { titel: 'LHV-proefbericht over het blad', ms: MT0 - 5 * DAG },
];
const MED_RIVM = () => [
  { titel: 'Proefonderzoek naar griepprik bij ouderen', ms: MT0 - 4 * 3600000, tekst: 'Het RIVM onderzocht de griepprik.\n\n&lt;img loading="lazy" src="https://voorbeeld.invalid/a.jpg" alt&gt;\n' },
  { titel: 'Proefverkenning thuisbatterijen', ms: MT0 - 5 * 3600000, tekst: 'Steeds meer huishoudens plaatsen een batterij.' },
  { titel: 'Oproep aan praktijken: proefvaccinatie registreren', ms: MT0 - 6 * 3600000 },   // past de regel, maar RIVM komt niet op Belangrijk
  { titel: 'Proefbericht uit de toekomst over vaccinatie', ms: MT0 + 3 * 3600000 },
];
const MED_TEKST = ['Medisch nieuws: berichten van NHG, LHV en RIVM uit hun openbare nieuwsfeeds (alleen kop, één à twee zinnen van de bron, bron en datum).'];
// register met basisrij (tekst NIEUW) en de eigen rij personeelsscherm-medisch; med = status van die rij (false = geen rij), medTekst = tekst
function medOpzet(o = {}) {
  const feeds = { nhg: () => mrss(MED_NHG()), lhv: () => mrss(MED_LHV()), rivm: () => mrss(MED_RIVM()) };
  const f = fase1(Object.assign({ aan: true, tekst: NIEUW, medisch: (b) => feeds[b]() }, o));
  const reg = path.join(f.vault, 'register.json');
  const zetMed = (med = 'aan', medTekst = MED_TEKST, basis = o.aan === undefined ? true : o.aan, basisTekst = o.tekst || NIEUW) => fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'ander', status: 'aan', tekst: MED_TEKST }]
    .concat(basis ? [{ id: 'personeelsscherm-vast', status: basis === true ? 'aan' : basis, tekst: basisTekst }] : [])
    .concat(med ? [{ id: PS.MEDISCH_RIJ, status: med, tekst: medTekst }] : []) }));
  zetMed(o.med === undefined ? 'aan' : o.med, o.medTekst);
  f.zet(MT0);
  return Object.assign(f, { feeds, zetMed });
}
const medPaneel = (h, kop) => { const m = new RegExp('<section class="paneel med[^"]*"[^>]*><div class="ph"><h1>' + kop + '</h1>[\\s\\S]*?</section>').exec(kaal(h)); return m ? m[0] : null; };
const koppen = (p) => [...(p || '').matchAll(/<div class="mk(?: klein)?">([^<]*)<\/div>/g)].map((m) => m[1]);

test('wv3154 medischTekst: hele zinnen uit de bron (≤ 2, ≤ 220 tekens), Lees meer en afgebroken staart eraf, link = geen tekst, beeld weg', () => {
  const T = PS._t.medischTekst;
  assert.strictEqual(T('<![CDATA[<p>Eerste zin hier. Tweede zin daar. Derde zin niet.</p>]]>'), 'Eerste zin hier. Tweede zin daar.');
  assert.strictEqual(T('Wil je meedoen? Meld je aan via de praktijk. Lees het artikel.'), 'Wil je meedoen? Meld je aan via de praktijk.');
  assert.strictEqual(T('Een zin die af is. En een staart die halverwege ophoudt [&#8230;]'), 'Een zin die af is.');
  assert.strictEqual(T('Het RIVM onderzocht iets.\n\n&lt;img loading="lazy" src="https://voorbeeld.invalid/a.jpg" alt&gt;'), 'Het RIVM onderzocht iets.');
  assert.strictEqual(T('Kijk op https://voorbeeld.invalid voor meer.'), '');
  assert.strictEqual(T('Mail naar iemand@voorbeeld.invalid. Of bel.'), '');
  assert.strictEqual(T('Stuur\u0007teken weg. Klaar.'), 'Stuur teken weg. Klaar.');
  const lang = 'Een eerste zin die maar doorgaat ' + 'en nog verder '.repeat(20) + 'tot het einde.';
  const u = T(lang); assert.ok([...u].length <= 220 && u.endsWith('…'), 'te lange eerste zin afgekapt: ' + u);
  assert.strictEqual(T('Korte zin. ' + 'Lange tweede zin '.repeat(20) + 'eind.'), 'Korte zin.');
  assert.strictEqual(T(''), ''); assert.strictEqual(T(null), '');
});

test('wv3154 medischItems: alleen kop, samenvatting, datum; ≤ 30 dagen, niet uit de toekomst; RIVM alleen over zorg; kapot = null', () => {
  const B = (id) => PS.MEDISCH_BRONNEN.find((b) => b.id === id);
  const n = PS._t.medischItems(mrss(MED_NHG()), B('nhg'), MT0);
  assert.deepStrictEqual(n.map((x) => x.kop), ['Proefbericht NHG over duurzaam werken', 'Herziene NHG-Standaard Proefklacht verschenen', 'Altijd toegang tot de NHG-Richtlijnen in de proefapp']);
  assert.strictEqual(n[0].tekst, 'Eerste proefzin over het bericht. Tweede proefzin met meer uitleg.');
  assert.ok(n.every((x) => /^[0-9a-f]{16}$/.test(x.id) && x.bron === 'nhg'));
  assert.doesNotMatch(JSON.stringify(n), /Volledige tekst|voorbeeld\.invalid|Derde zin/);
  const r = PS._t.medischItems(mrss(MED_RIVM()), B('rivm'), MT0);
  assert.deepStrictEqual(r.map((x) => x.kop), ['Proefonderzoek naar griepprik bij ouderen', 'Oproep aan praktijken: proefvaccinatie registreren'], 'RIVM: batterijen en toekomst vallen weg');
  assert.strictEqual(r[0].tekst, 'Het RIVM onderzocht de griepprik.');
  assert.strictEqual(PS._t.medischItems(mrss(MED_NHG(), { afgekapt: true }), B('nhg'), MT0), null);
  assert.strictEqual(PS._t.medischItems('<html>Fout 502</html>', B('nhg'), MT0), null);
  assert.deepStrictEqual(PS._t.medischItems('<rss><channel><title>Leeg</title></channel></rss>', B('lhv'), MT0), []);
  // zelfde guid twee keer = één bericht; zelfde id over rondes heen
  const dubbel = PS._t.medischItems(mrss([{ titel: 'Een', ms: MT0 - 1000, guid: 'g1' }, { titel: 'Twee', ms: MT0 - 2000, guid: 'g1' }]), B('lhv'), MT0);
  assert.strictEqual(dubbel.length, 1);
  assert.strictEqual(PS._t.medischItems(mrss([{ titel: 'Een', ms: MT0 - 1000, guid: 'g1' }]), B('lhv'), MT0 + DAG)[0].id, dubbel[0].id);
});

test('wv3154 zonder eigen registerrij: wel opgehaald voor Davids proef in de app, niet op de tv en niet aan te zetten (kruisproef)', async () => {
  for (const [w, o] of [['geen medische rij', { med: false }], ['medische rij uit', { med: 'uit' }], ['rij zonder de zin', { medTekst: ['Medisch nieuws: alleen koppen.'] }],
    ['zin alleen in de basisrij', { med: false, tekst: [NIEUW[0] + ' ' + MED_TEKST[0]] }], ['NOS-tekst', { med: false, tekst: MET_NIEUWS }]]) {
    const f = medOpzet(o);
    await f.m.tik();
    assert.strictEqual(f.tel.medisch, 3, w + ': drie bronnen opgehaald');
    assert.doesNotMatch(html(f.D), /paneel med|Medisch nieuws|Belangrijk|Proefbericht|Proefsubsidie/, w + ': niet op de tv');
    const st = await f.m.appStand();
    const md = st.schermen.find((x) => x.id === PS.MEDISCH_ID), bl = st.schermen.find((x) => x.id === PS.BELANGRIJK_ID);
    assert.deepStrictEqual([md.proef, md.aan, bl.proef, bl.aan], [true, false, true, false], w);
    assert.match(md.html, /Proefbericht NHG over duurzaam werken/); assert.match(bl.html, /Proefsubsidie voor opleiden/);
    assert.ok(md.berichten.length > 0 && bl.berichten.length > 0);
    assert.strictEqual(st.schermen[0].looptijd_s, 20, w + ': alleen de felicitatiepagina (Fenna 16-11) wisselt nog');   // wv4141
    assert.doesNotMatch(html(f.D), /paneel med/, w);
    assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.MEDISCH_ID, aan: true } })).status, 409, w);
    assert.strictEqual(f.m.info().medisch.mag, false);
  }
  // zonder basisrij (ook al staat de medische rij aan): niets ophalen, niets in de app, niets op de tv
  for (const basis of [false, 'uit']) {
    const g = medOpzet({ aan: basis }); await g.m.tik();
    assert.strictEqual(g.tel.medisch, 0); assert.ok(!(await g.m.appStand()).schermen.some((x) => x.id === PS.MEDISCH_ID));
    assert.strictEqual(g.m.info().medisch.mag, false); await g.m.publiceer(); assert.doesNotMatch(html(g.D), /paneel med/);
  }
});

test('wv3154 met registerzin: Medisch nieuws (één bericht per blad, twee bladen per beurt, nieuwste eerst) en Belangrijk (LHV/NHG volgens de regel) op de tv; alleen kop, zinnen, bron, datum', async () => {
  const f = medOpzet();
  await f.m.tik();
  const h = html(f.D), mn = medPaneel(h, 'Medisch nieuws'), bl = medPaneel(h, 'Belangrijk');
  assert.ok(mn && bl);
  assert.deepStrictEqual(koppen(mn), ['Proefbericht NHG over duurzaam werken', 'Proefonderzoek naar griepprik bij ouderen', 'Oproep aan praktijken: proefvaccinatie registreren', 'LHV-proefbericht over regeldruk',
    'Altijd toegang tot de NHG-Richtlijnen in de proefapp', 'LHV-proefbericht over het blad']);
  assert.strictEqual((mn.match(/class="blad mb/g) || []).length, 6); assert.strictEqual((mn.match(/<div class="blad mb aan"/g) || []).length, 1); assert.match(mn, /data-b="13" data-n="2"/);
  assert.deepStrictEqual(koppen(bl), ['Proefsubsidie voor opleiden van medewerkers', 'Herziene NHG-Standaard Proefklacht verschenen', 'Nieuwe proefpassen: controleer de vervaldata']);
  assert.doesNotMatch(h, /blijft staan/, 'wv5169: de einddatum staat alleen in de app');
  assert.match(mn, /<span class="bron">NHG<\/span><span class="md"> · 16 nov<\/span>/); assert.match(mn, /data-s="26"/);
  assert.match(mn, /Eerste proefzin over het bericht\. Tweede proefzin met meer uitleg\./);
  assert.doesNotMatch(h, /Volledige tekst|voorbeeld\.invalid|Derde zin|thuisbatterijen|lang geleden|toekomst|<img/);
  assert.ok(h.indexOf('Medisch nieuws') < h.indexOf('>Belangrijk</h1>'));
  const i = f.m.info().medisch;
  assert.deepStrictEqual([i.mag, i.op_tv, i.bronnen.nhg.n, i.bronnen.rivm.n], [true, { nieuws: 6, belangrijk: 3 }, 3, 2]);
  assert.doesNotMatch(JSON.stringify(f.m.info()), /Proef/, '/health: alleen aantallen');
  const st = await f.m.appStand();
  assert.strictEqual(st.schermen.find((x) => x.id === PS.MEDISCH_ID).aan, true); assert.strictEqual(st.schermen[0].looptijd_s, 20);
});

test('wv3154 ophalen hooguit elk uur; een bron die faalt houdt zijn berichten; nieuwe berichten = nieuwe envelop', async () => {
  const f = medOpzet();
  await f.m.tik(); assert.strictEqual(f.tel.medisch, 3);
  for (const k of [5, 30, 55]) { f.zet(MT0 + k * 60000); await f.m.tik(); }
  assert.strictEqual(f.tel.medisch, 3, 'niet vaker dan elk uur');
  f.feeds.lhv = () => { throw new Error('weg'); };
  f.feeds.nhg = () => mrss([{ titel: 'Vers proefbericht NHG van vanmiddag', ms: MT0 + 50 * 60000 }].concat(MED_NHG()));
  const v0 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  f.zet(MT0 + 60 * 60000); await f.m.tik();
  assert.strictEqual(f.tel.medisch, 6);
  const h = html(f.D);
  assert.strictEqual(koppen(medPaneel(h, 'Medisch nieuws'))[0], 'Vers proefbericht NHG van vanmiddag');
  assert.match(h, /LHV-proefbericht over regeldruk/, 'LHV faalde: bewaarde berichten blijven');
  assert.ok(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v0);
  const b = f.m.info().medisch.bronnen;
  assert.deepStrictEqual([b.lhv.ok, b.lhv.fout, b.nhg.ok, b.nhg.fout], [new Date(MT0).toISOString(), new Date(MT0 + 3600000).toISOString(), new Date(MT0 + 3600000).toISOString(), null]);
  // timeout: hangt niet
  const g = medOpzet({ nieuwsTimeoutMs: 50 }); g.feeds.rivm = () => new Promise(() => {});
  const t0 = Date.now(); await g.m.tik(); assert.ok(Date.now() - t0 < 2000); assert.ok(medPaneel(html(g.D), 'Medisch nieuws'));
});

test('wv3154 vasthouden: Belangrijk vervalt 21 dagen na het bericht; berichten > 30 dagen weg; zin weg = volgende tik zonder medisch nieuws', async () => {
  const f = medOpzet();
  await f.m.tik();
  f.zet(MT0 + 10 * DAG); await f.m.tik();
  assert.ok(!koppen(medPaneel(html(f.D), 'Belangrijk')).includes('Nieuwe proefpassen: controleer de vervaldata'), 'na 21 dagen (bericht van 4-11) van Belangrijk');
  assert.ok(koppen(medPaneel(html(f.D), 'Medisch nieuws')).includes('Nieuwe proefpassen: controleer de vervaldata'), 'daarna gewoon bericht tot 30 dagen');
  f.zet(MT0 + 19 * DAG); await f.m.tik();
  assert.ok(!/Nieuwe proefpassen/.test(html(f.D)), 'ouder dan 30 dagen = weg');
  // rij uit: meteen bij de volgende tik
  f.zet(MT0 + 15 * DAG); await f.m.tik(); assert.match(html(f.D), /paneel med/);
  f.zetMed('uit'); f.zet(MT0 + 15 * DAG + 5 * 60000); await f.m.tik();
  assert.doesNotMatch(html(f.D), /paneel med/);
  // publiceer zonder verzamelen controleert zelf (rij weg, of basisrij weg)
  const g = medOpzet(); await g.m.tik(); g.zetMed(false); await g.m.publiceer(); assert.doesNotMatch(html(g.D), /paneel med/);
  const k = medOpzet(); await k.m.tik(); k.zetMed('aan', MED_TEKST, false); await k.m.publiceer(); assert.doesNotMatch(html(k.D), /paneel med/);
});

test('wv3154 David houdt vast of laat los (zonder nieuwe tekst); los blijft los na het volgende ophalen; uit-knop per pagina', async () => {
  const f = medOpzet();
  await f.m.tik();
  const st = await f.m.appStand();
  const md = st.schermen.find((x) => x.id === PS.MEDISCH_ID), bl = st.schermen.find((x) => x.id === PS.BELANGRIJK_ID);
  const blad = md.berichten.find((x) => x.kop === 'LHV-proefbericht over het blad'), sub = bl.berichten.find((x) => /Proefsubsidie/.test(x.kop));
  assert.deepStrictEqual([blad.vast, sub.vast, sub.door, sub.bron], [false, true, 'regel', 'LHV']);
  const zet = (id, vast) => f.m.app({ pad: '/app/personeelsscherm/medisch', methode: 'POST', body: { id, vast } });
  const v0 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  f.zet(MT0 + 1000);
  assert.strictEqual((await zet(blad.id, true)).status, 200);
  assert.ok(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v0, 'meteen een nieuwe envelop');
  let h = html(f.D);
  assert.strictEqual(koppen(medPaneel(h, 'Belangrijk'))[0], 'LHV-proefbericht over het blad', 'door David vastgezet = bovenaan');
  assert.ok(!koppen(medPaneel(h, 'Medisch nieuws')).includes('LHV-proefbericht over het blad'), 'niet dubbel');
  assert.strictEqual((await zet(sub.id, false)).status, 200);
  h = html(f.D); assert.ok(!koppen(medPaneel(h, 'Belangrijk')).some((k) => /Proefsubsidie/.test(k)));
  f.zet(MT0 + 2 * 3600000); await f.m.tik();
  assert.ok(!koppen(medPaneel(html(f.D), 'Belangrijk')).some((k) => /Proefsubsidie/.test(k)), 'los blijft los, ook al past de regel');
  assert.ok(koppen(medPaneel(html(f.D), 'Medisch nieuws')).some((k) => /Proefsubsidie/.test(k)));
  // grenzen
  assert.strictEqual((await zet('xyz', true)).status, 400); assert.strictEqual((await zet('0123456789abcdef', true)).status, 404);
  // uit-knop: alleen die pagina weg
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.MEDISCH_ID, aan: false } })).status, 200);
  h = html(f.D); assert.strictEqual(medPaneel(h, 'Medisch nieuws'), null); assert.ok(medPaneel(h, 'Belangrijk'));
  f.zet(MT0 + 4 * 3600000); await f.m.tik(); assert.strictEqual(medPaneel(html(f.D), 'Medisch nieuws'), null, 'blijft uit');
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.MEDISCH_ID, aan: true } })).status, 200);
  assert.ok(medPaneel(html(f.D), 'Medisch nieuws'), 'weer aan');
  // vóór de Ja mag vasthouden ook (alleen proef), maar er komt niets op de tv
  const g = medOpzet({ med: false }); await g.m.tik();
  const id = (await g.m.appStand()).schermen.find((x) => x.id === PS.MEDISCH_ID).berichten[0].id;
  assert.strictEqual((await g.m.app({ pad: '/app/personeelsscherm/medisch', methode: 'POST', body: { id, vast: true } })).status, 200);
  assert.doesNotMatch(html(g.D), /paneel med/);
});

test('wv3154 rotatie: elke keer dat Medisch nieuws langskomt het volgende blad (op de wandklok); hoofdscherm, NOS en info schuiven goed op', () => {
  const vm = require('vm');
  const it = (n, pre) => Array.from({ length: n }, (_, k) => ({ bron: 'nhg', kop: pre + ' ' + (k + 1), tekst: '', ms: MT0 - k * 60000 }));
  const doc = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + DAG, leeg: false, inhoud: { agenda: [], medisch: { nieuws: it(7, 'Bericht'), belangrijk: it(1, 'Vast') },
    info: [Object.assign({ set: '2026-11-13' }, SET.schermen[0])] } });
  const scr = /<script>([\s\S]*?)<\/script>/.exec(doc)[1];
  const secties = [...doc.matchAll(/<section class="paneel([^"]*)" data-s="(\d+)"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.deepStrictEqual(secties.map((m) => m[2]), ['20', '26', '13', infoS(SET.schermen[0])]);
  const mk = (cls0) => { const cls = new Set(cls0.split(' ').filter(Boolean)); return { cls, classList: { remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } }; };
  const panelen = secties.map((m) => {
    const p = mk('paneel' + m[1]);
    p.bladen = [...m[3].matchAll(/<div class="blad mb( aan)?"/g)].map((b) => mk('blad' + (b[1] || '')));
    return Object.assign(p, { getAttribute: (k) => (k === 'data-s' ? m[2] : (new RegExp(k + '="(\\d+)"').exec(m[0].slice(0, 200)) || [])[1] || null), querySelectorAll: (q) => (q === '.blad' ? p.bladen : []) });
  });
  assert.strictEqual(panelen[1].bladen.length, 7);
  const op = (ms) => {
    const ctx = { document: { getElementById: () => null, querySelectorAll: () => panelen, body: {} }, innerWidth: 1920, innerHeight: 1080, addEventListener() {}, setInterval() {},
      Date: class extends Date { constructor(...a) { super(...(a.length ? a : [ms])); } } };
    vm.runInNewContext(scr, ctx);
    return { zicht: panelen.map((p) => p.cls.has('aan')), blad: panelen[1].bladen.findIndex((b) => b.cls.has('aan')) };
  };
  // wv4141: Komende weken komt na elke twee pagina's terug: H(20) med(2 x 13) bel(13) H(20) info
  const I = Number(infoS(SET.schermen[0])), S = (79 + I) * 1000, b = Math.floor(MT0 / S) * S, c = Math.floor(MT0 / S);
  assert.deepStrictEqual(op(b + 5000).zicht, [true, false, false, false]);
  assert.deepStrictEqual(op(b + 25000).zicht, [false, true, false, false]);
  assert.deepStrictEqual(op(b + 50000).zicht, [false, false, true, false]);
  assert.deepStrictEqual(op(b + 65000).zicht, [true, false, false, false]);
  assert.deepStrictEqual(op(b + 85000).zicht, [false, false, false, true]);
  // wv5169: per beurt twee berichten (13 s elk), de volgende ronde de volgende twee; na 7 weer vooraan
  const bladen = [0, 1, 2, 3].map((k) => [op(b + k * S + 25000).blad, op(b + k * S + 38000).blad]).flat();
  assert.deepStrictEqual(bladen, [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (k + 2 * c) % 7), 'elk bericht komt om de beurt');
  // toon: index in de app; info staat na de twee medische panelen
  const t3 = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + DAG, leeg: false, inhoud: { agenda: [], medisch: { nieuws: it(2, 'B'), belangrijk: [] }, info: [Object.assign({ set: '2026-11-13' }, SET.schermen[0])] }, toon: 2 });
  assert.match(t3, /<section class="paneel info(?: smal| laag)? aan"/); assert.doesNotMatch(t3, /Belangrijk/, 'lege Belangrijk niet op de tv');
});

test('wv3154 kop en samenvatting altijd ge-escaped; app-voorbeeld zonder berichten = uitlegregel', () => {
  const h = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 1, leeg: false, inhoud: { agenda: [], medisch: { nieuws: [{ bron: 'lhv', kop: 'Kop <b>&"', tekst: '<script>x</script>', ms: MT0 }], belangrijk: [] } } });
  assert.match(h, /Kop &lt;b&gt;&amp;&quot;/); assert.match(h, /&lt;script&gt;x&lt;\/script&gt;/);
  const l = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 1, leeg: false, inhoud: { agenda: [], medisch: { nieuws: [], belangrijk: null, leeg_tonen: true } }, toon: 1 });
  assert.match(l, /Nog geen berichten/);
});

test('wv3438 + wv3560: agendatitel met volle naam komt op de tv; een lange titel komt helemaal in de envelop (geen knip, geen weglaten)', () => {
  const P = require('../personeelsscherm.js');
  const rij = (titel, d) => ({ feed: 'google-hagro', sync_agenda: 'hagro', soort: 'afspraak', titel, status: 'actief', event_id: d, hele_dag: true, begin_datum: '2026-11-2' + d, entiteiten: [{ naam: 'Iemand', rol: 'betreft' }] });
  const lang = 'Afscheid Jan Jansen en Piet de Vries van de huisartsenpraktijk met een hele lange titel erachteraan';
  const a = P._t.agendaPunten([rij('Afscheid Jan Jansen', 1), rij('Patiëntenraad ziekenhuis overleg', 2), rij(lang, 3)], '2026-11-20', []);
  assert.deepStrictEqual(a.map((x) => x.titel).slice(0, 2), ['Afscheid Jan Jansen', 'Patiëntenraad ziekenhuis overleg']);
  assert.strictEqual(a[2].titel, lang);
  // wv3560 (2B20): 90 tekens, HAGRO én eigen praktijkpunt: volledig in agendaPunten en in de HTML; het titelvak groeit mee (wv5188: er staan dan minder afspraken onder elkaar)
  const t90 = 'Minisymposium Goede oncologische zorg in de eerste lijn voor de regio Eemland en omstreken';
  assert.strictEqual(t90.length, 90);
  const b = P._t.agendaPunten([rij(t90, 4)], '2026-11-20', [{ datum: '2026-11-25', titel: '  ' + t90 + '  ', tijd: '12:30' }]);
  assert.deepStrictEqual(b.map((x) => x.titel), [t90, t90]);
  const h = P.bouwHtml({ gemaakt: Date.parse('2026-11-20T09:00:00Z'), houdbaar_tot: Date.parse('2026-11-21T09:00:00Z'), leeg: false, inhoud: { agenda: b } });
  assert.strictEqual(h.split('<div class="tt">' + t90 + '</div>').length, 3, 'volle titel twee keer in de HTML');
  assert.doesNotMatch(h, /oncologisc…/);
  assert.doesNotMatch(h, /\.tt\{[^}]*(line-clamp|nowrap|overflow:hidden)/, 'wv5188: een titel wordt nooit ingekort');
  assert.match(kaal(h), /<section class="paneel aan" data-s="\d+"><div class="ph"><h1 id="agenda">Komende weken<\/h1>/);
});

// ── wv4141 (2C55): zichzelf opruimen (nieuw vervangt oud, einddatum per punt), felicitatiepagina, Komende weken na elke twee pagina's ──
test('wv4141 zonder einddatum per punt: kaart-hash en scherm-id bit-gelijk aan vóór wv4141 (bestaande Ja en uit-standen blijven geldig)', () => {
  const k = PS._t.setKaart(SET);
  assert.strictEqual(PS._t.kaartHash(k.kaart), '99d058a2fac4b8fa3669c8c0144c6b3b5498ad7cd47658219f3e29d0e30fb66d');
  assert.strictEqual(PS._t.schermId('wv9001', k.schermen[0]), '8df0de79fbe9c337');
  assert.ok(!('tot' in k.schermen[0].punten[0]));
});

const SET_PT = { set: '2026-11-13', sleutel: 'wv9004', kaart: SET.kaart, schermen: [
  { kop: 'Proefdata', intro: '', punten: [{ titel: 'Bijeenkomst', tekst: 'Middag.', tot: '2026-11-17' }, { titel: 'Blijft', tekst: 'Tekst.' }], bron: 'Verzonnen bron 4', tot: '2026-12-11' },
  { kop: 'Alleen datum', intro: '', punten: [{ titel: 'Eenmalig', tekst: 'Kort.', tot: '2026-11-16' }], bron: 'Verzonnen bron 5', tot: '2026-12-11' }] };
SET_PT.vraag_id = PS._t.fnv('voorjou:' + SET_PT.sleutel + ':kaart');

test('wv4141 einddatum per punt: op de kaart, op de tv, daarna weg; scherm zonder punten weg; ongeldige datum = set ongeldig', async () => {
  const k = PS._t.setKaart(SET_PT);
  assert.match(k.kaart.stappen[0], /Bijeenkomst: Middag\. \(tot en met 17-11-2026\) \| Blijft: Tekst\. \(bron/);
  const fout = (pt) => PS._t.setKaart(Object.assign({}, SET_PT, { schermen: [Object.assign({}, SET_PT.schermen[0], { punten: [Object.assign({ titel: 'X', tekst: 'Y' }, pt)] })] }));
  assert.strictEqual(fout({ tot: '2026-02-30' }), null, 'geen echte datum');
  assert.strictEqual(fout({ tot: '2026-12-12' }), null, 'na het scherm');
  assert.strictEqual(fout({ tot: '2026-11-12' }), null, 'vóór de set');
  assert.ok(fout({ tot: '' }), 'leeg = geen einddatum');
  const f = fase2({ set: SET_PT, vragen: jaVoor(SET_PT) });
  f.zet(Date.parse('2026-11-16T09:00:00Z')); await f.m.tik();
  let h = html(f.D);
  assert.match(h, /Bijeenkomst/); assert.match(h, /t\/m 17 nov/); assert.match(h, /Eenmalig/);
  f.zet(Date.parse('2026-11-18T09:00:00Z')); await f.m.tik();
  h = html(f.D);
  assert.doesNotMatch(h, /Bijeenkomst/, 'punt van gisteren weg'); assert.match(h, /Blijft/); assert.doesNotMatch(h, /Eenmalig|Alleen datum/, 'scherm zonder punten weg');
  const st = await f.m.appStand();
  const pd = st.schermen.find((x) => x.titel === 'Proefdata');
  assert.ok(pd && pd.aan); assert.doesNotMatch(pd.html, /Bijeenkomst/);
});

const SET_OUD = { set: '2026-11-13', sleutel: 'wv9002', kaart: SET.kaart, schermen: [
  { kop: 'In het nieuws', intro: '', punten: [{ titel: 'Oud bericht', tekst: 'Oud.' }], bron: 'Verzonnen bron 6', tot: '2026-12-01' },
  { kop: 'Blijvend', intro: '', punten: [{ titel: 'Anders', tekst: 'Eigen kop.' }], bron: 'Verzonnen bron 7', tot: '2026-12-01' }] };
const SET_NIEUW = { set: '2026-11-15', sleutel: 'wv9003', kaart: SET.kaart, schermen: [
  { kop: 'In het Nieuws ', intro: '', punten: [{ titel: 'Nieuw bericht', tekst: 'Nieuw.' }], bron: 'Verzonnen bron 8', tot: '2026-12-10' }] };
for (const x of [SET_OUD, SET_NIEUW]) x.vraag_id = PS._t.fnv('voorjou:' + x.sleutel + ':kaart');

test('wv4141 nieuw vervangt oud: één scherm per kop; oud in de app als vervangen, weer aan = naast het nieuwe; nieuw uit = oud komt niet terug', async () => {
  const f = fase2({ set: SET_OUD, vragen: Object.assign(jaVoor(SET_OUD), jaVoor(SET_NIEUW)) });
  fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: [SET_NIEUW, SET_OUD] }));   // volgorde in het bestand telt niet, de setdatum wel
  f.zet(Date.parse('2026-11-16T09:00:00Z')); await f.m.tik();
  let h = html(f.D);
  assert.match(h, /Nieuw bericht/); assert.doesNotMatch(h, /Oud bericht/); assert.match(h, /Eigen kop/);
  assert.strictEqual((h.match(/class="paneel info/g) || []).length, 2);
  let st = await f.m.appStand();
  const oud = st.schermen.find((x) => x.titel === 'In het nieuws · vervangen door nieuwer'), nw = st.schermen.find((x) => x.titel === 'In het Nieuws');
  assert.deepStrictEqual([oud.aan, oud.uit, oud.vervangen], [false, true, true]); assert.match(oud.html, />Vervangen</);
  assert.deepStrictEqual([nw.aan, nw.uit, !!nw.vervangen], [true, false, false]);
  const zet = (id, aan) => f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id, aan } });
  // MOET 1 (ontwerpreview): het nieuwe uit → het oude komt niet vanzelf terug
  assert.strictEqual((await zet(nw.id, false)).status, 200);
  h = html(f.D); assert.doesNotMatch(h, /Nieuw bericht|Oud bericht/);
  f.zet(Date.parse('2026-11-16T09:10:00Z')); await f.m.tik(); assert.doesNotMatch(html(f.D), /Oud bericht/, 'ook niet na de tik');
  // David zet het oude bewust weer aan: naast het nieuwe
  assert.strictEqual((await zet(nw.id, true)).status, 200);
  assert.strictEqual((await zet(oud.id, true)).status, 200);
  h = html(f.D); assert.match(h, /Nieuw bericht/); assert.match(h, /Oud bericht/);
  st = await f.m.appStand(); assert.deepStrictEqual(['aan', 'titel'].map((k) => st.schermen.find((x) => x.id === oud.id)[k]), [true, 'In het nieuws'], 'naast het nieuwe = gewone titel');
  // weer uit = weg, en de keuze 'naast' is vergeten
  assert.strictEqual((await zet(oud.id, false)).status, 200);
  assert.doesNotMatch(html(f.D), /Oud bericht/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8')).info_naast[oud.id], undefined);
});

test('wv4141 felicitatiepagina: alleen op de dag zelf, maandag ook het weekend; alleen voornaam; registerrij uit of in de app uit = weg', async () => {
  const meds = [{ voornaam: 'Fenna', naam: 'x', geboren: '11-16', actief: true }, { voornaam: 'Zara', naam: 'y', geboren: '11-14', actief: true },
    { voornaam: 'Zeno', naam: 'z', geboren: '11-15', actief: true }, { voornaam: 'Oud', naam: 'o', geboren: '11-16', actief: false }, { voornaam: 'Leeg', naam: 'l', geboren: null, actief: true }];
  assert.deepStrictEqual(PS._t.jarigDag(meds, '2026-11-16'), [{ naam: 'Fenna', wanneer: 'vandaag' }, { naam: 'Zara', wanneer: 'zaterdag' }, { naam: 'Zeno', wanneer: 'zondag' }], 'maandag');
  assert.deepStrictEqual(PS._t.jarigDag(meds, '2026-11-15'), [{ naam: 'Zeno', wanneer: 'vandaag' }], 'zondag: geen terugblik');
  assert.deepStrictEqual(PS._t.jarigDag(meds, '2026-11-17'), [], 'dinsdag');
  const f = fase2({ set: null });
  f.zet(Date.parse('2026-11-16T09:00:00Z')); await f.m.tik();
  const h = html(f.D);
  const sec = /<section class="paneel jarig" data-s="20" data-tot="(\d+)">([\s\S]*?)<\/section>/.exec(h);
  assert.ok(sec, 'felicitatiepagina in de wissel');
  assert.strictEqual(Number(sec[1]), Date.parse('2026-11-17T00:00:00+01:00'), 'weg om middernacht (wandklok)');
  assert.match(sec[2], /Gefeliciteerd!/); assert.match(sec[2], /Fenna/); assert.match(sec[2], /is vandaag jarig/);
  assert.doesNotMatch(sec[2], /Testerink|1990|\bjaar\b|Oud/, 'geen achternaam, jaar, leeftijd of oud-collega');
  assert.ok(h.indexOf('paneel jarig') < h.indexOf('paneel info') || h.indexOf('paneel info') < 0, 'direct na Komende weken');
  f.zet(Date.parse('2026-11-17T09:00:00Z')); await f.m.tik();
  assert.doesNotMatch(html(f.D), /paneel jarig/, 'dinsdag niemand jarig');
  // kruisproef: registerrij uit
  const u = fase2({ set: null, aan: 'uit' });
  u.zet(Date.parse('2026-11-16T09:00:00Z')); await u.m.tik();
  assert.doesNotMatch(html(u.D), /paneel jarig|Fenna/);
  assert.strictEqual((await u.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.JARIG_ID, aan: true } })).status, 409);
  // in de app uit en weer aan
  const g = fase2({ set: null });
  g.zet(Date.parse('2026-11-16T09:00:00Z')); await g.m.tik();
  assert.strictEqual((await g.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.JARIG_ID, aan: false } })).status, 200);
  assert.doesNotMatch(html(g.D), /paneel jarig/);
  assert.strictEqual((await g.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.JARIG_ID, aan: true } })).status, 200);
  assert.match(html(g.D), /paneel jarig/);
});

test('wv4141 wissel: Komende weken na elke twee pagina\'s (H a b H c d H e), verlopen panelen eerst eruit', () => {
  const vm = require('vm');
  const mk = (s, tot) => { const cls = new Set(['paneel']); return { cls, getAttribute: (k) => (k === 'data-s' ? String(s) : k === 'data-tot' ? (tot ? String(tot) : null) : null),
    classList: { remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) }, querySelectorAll: () => [] }; };
  const doc = PS.bouwHtml({ gemaakt: 0, houdbaar_tot: Date.parse('2027-01-01T00:00:00Z'), leeg: false, inhoud: { agenda: [] } });
  const scr = /<script>([\s\S]*?)<\/script>/.exec(doc)[1];
  const T = Date.parse('2026-11-16T09:00:00Z');
  const panelen = [mk(30), mk(20), mk(20), mk(20), mk(20), mk(20, T - 1), mk(20)];   // paneel 5 is verlopen
  const zicht = (ms) => { vm.runInNewContext(scr, { document: { getElementById: () => null, querySelectorAll: () => panelen, body: {} }, innerWidth: 1920, innerHeight: 1080,
    addEventListener() {}, setInterval() {}, Date: class extends Date { constructor(...a) { super(...(a.length ? a : [ms])); } } }); return panelen.findIndex((p) => p.cls.has('aan')); };
  // geldig: H 1 2 3 4 6 → H 1 2 H 3 4 H 6 = 30+20+20+30+20+20+30+20 = 190 s
  const S = 190000, b = Math.ceil(T / S) * S;
  const reeks = [5, 35, 55, 85, 105, 125, 155, 175].map((s) => zicht(b + s * 1000));
  assert.deepStrictEqual(reeks, [0, 1, 2, 0, 3, 4, 0, 6]);
  assert.ok(panelen.filter((p) => p.cls.has('aan')).length === 1, 'altijd precies één paneel');
});

test('wv4141 verjaardag zonder jaar: veld verjaardag MM-DD telt als er geen geboortedatum is; ongeldig = niets', () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-vj-'));
  const map = path.join(vault, '10_Zakelijk/Tolgaarde/Medewerkers'); fs.mkdirSync(map, { recursive: true });
  const pag = (f, fm) => fs.writeFileSync(path.join(map, f + '.md'), '---\n' + Object.entries(fm).map(([k, v]) => k + ': ' + v).join('\n') + '\n---\n');
  pag('a', { type: 'medewerker', naam: 'Proef Een', verjaardag: '"03-12"' });
  pag('b', { type: 'medewerker', naam: 'Proef Twee', verjaardag: '02-30' });
  pag('c', { type: 'medewerker', naam: 'Proef Drie', geboortedatum: '1980-05-01', verjaardag: '06-06' });
  const m = PS._t.leesMedewerkers(vault, '2026-11-25').sort((x, y) => x.voornaam.localeCompare(y.voornaam));
  assert.deepStrictEqual(m.map((x) => x.geboren).sort(), ['03-12', '05-01', null].sort());
});

test('wv4936 jarige met pagina buiten de map via het Personeelsoverzicht (alleen met geboortedatum, alleen voor jarigen)', () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-ov-'));
  const map = path.join(vault, '10_Zakelijk/Tolgaarde/Medewerkers'); fs.mkdirSync(map, { recursive: true });
  const schrijf = (rel, fm) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel + '.md'), '---\n' + Object.entries(fm).map(([k, v]) => k + ': ' + v).join('\n') + '\n---\n'); };
  schrijf('10_Zakelijk/Tolgaarde/Medewerkers/Proef Een', { type: 'medewerker', naam: 'Proef Een', geboortedatum: '1980-05-01' });
  schrijf('20_Prive/Familie/Wieke Proef', { type: 'persoon', onderwerp: 'Wieke Proef', status: 'actueel', geboortedatum: '1985-12-21' });
  schrijf('20_Prive/Familie/Zonder Datum', { type: 'persoon', onderwerp: 'Zonder Datum' });
  schrijf('10_Zakelijk/_Gedeeld/POH-S', { type: 'begrip', onderwerp: 'POH-S', geboortedatum: '1999-01-01' });
  schrijf('20_Prive/Familie/Oud Proef', { type: 'persoon', onderwerp: 'Oud Proef', status: 'uit dienst', geboortedatum: '1970-12-21' });
  schrijf('Dubbel/Proef Een', { type: 'persoon', onderwerp: 'Proef Een', geboortedatum: '1980-12-21' });
  fs.writeFileSync(path.join(map, 'Personeelsoverzicht.md'), '---\ntype: themapagina\n---\n| [[20_Prive/Familie/Wieke Proef\\|Wieke]] | x |\n| [[10_Zakelijk/Tolgaarde/Medewerkers/Proef Een\\|Proef]] | [[10_Zakelijk/_Gedeeld/POH-S|POH-S]] |\n'
    + '[[20_Prive/Familie/Zonder Datum]] [[20_Prive/Familie/Oud Proef]] [[Dubbel/Proef Een]] [[../../etc/passwd]] [[20_Prive/Familie/Bestaat Niet]]\n');
  const m = PS._t.leesMedewerkers(vault, '2026-12-21');
  assert.deepStrictEqual(m.map((x) => [x.voornaam, x.geboren, x.actief, !!x.alleen_jarig]).sort(), [['Oud', '12-21', false, true], ['Proef', '05-01', true, false], ['Wieke', '12-21', true, true]]);
  assert.deepStrictEqual(PS._t.jarigDag(m, '2026-12-21'), [{ naam: 'Wieke', wanneer: 'vandaag' }]);
  assert.deepStrictEqual(PS._t.jarigen(m, '2026-12-20').map((x) => x.naam), ['Wieke']);
  // telt niet mee als bekende naam voor het artsenrooster (roosterrij met haar volle naam zonder code = "Waarnemer", niet haar voornaam)
  const rij = { feed: 'rooster-tg-artsen', status: 'actief', soort: 'dienst', begin_datum: '2026-12-21', titel: 'Wieke Proef', entiteiten: [{ rol: 'betreft', naam: 'Wieke Proef' }] };
  assert.ok(!PS._t.artsenVandaag([rij], '2026-12-21', m, false).some((a) => a.naam === 'Wieke'));
  // zonder Personeelsoverzicht: alleen de map
  fs.unlinkSync(path.join(map, 'Personeelsoverzicht.md'));
  assert.deepStrictEqual(PS._t.leesMedewerkers(vault, '2026-12-21').map((x) => x.voornaam), ['Proef']);
});

// ── wv4149 (2C31): pagina "Deze week op Tolgaarde"; verzonnen rooster uit fase1 (ma 16-11: Jorrit ochtend, Sanne, Wietske, 3 waarnemers; di 17-11 Morgen Dokter) ──
const WEEK_TEKST = ['Deze week op Tolgaarde: per werkdag (maandag tot en met vrijdag) welke artsen en waarnemers volgens het artsenrooster werken.'];
function weekOpzet(o = {}) {
  const f = fase1(Object.assign({ aan: true }, o));
  const reg = path.join(f.vault, 'register.json');
  const zetWeek = (wk = 'aan', wkTekst = WEEK_TEKST, basis = o.aan === undefined ? true : o.aan, basisTekst = o.tekst || ['i. artsen van vandaag (voornaam en dagdeel)']) => fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'ander', status: 'aan', tekst: WEEK_TEKST }]
    .concat(basis ? [{ id: 'personeelsscherm-vast', status: basis === true ? 'aan' : basis, tekst: basisTekst }] : [])
    .concat(wk ? [{ id: PS.WEEK_RIJ, status: wk, tekst: wkTekst }] : []) }));
  zetWeek(o.wk === undefined ? 'aan' : o.wk, o.wkTekst);
  return Object.assign(f, { zetWeek });
}
const weekPaneel = (h) => { const m = /<section class="paneel week[^"]*"[^>]*>[\s\S]*?<\/section>/.exec(kaal(h)); return m ? m[0] : null; };
const weekRijen = (p) => [...(p || '').matchAll(/<div class="wr( nu)?( voorbij)?"><div class="wd2">(\w+) (\d+)<\/div><div class="wn">(?:<span class="fd">([^<]*)<\/span>)?([\s\S]*?)<\/div><\/div>/g)]
  .map((m) => ({ nu: !!m[1], voorbij: !!m[2], dag: m[3] + ' ' + m[4], feest: m[5] || '', leeg: /Geen rooster bekend/.test(m[6]),
    namen: [...m[6].replace(/<\/?i>/g, '').matchAll(/<span class="nm">([^<]*?),?<\/span>/g)].map((x) => x[1]) }));

test('wv4149 Pasen, feestdagen en weekkeuze (vrijdag 12:00, weekend = volgende week)', () => {
  const T = PS._t;
  assert.deepStrictEqual([2024, 2025, 2026, 2027, 2038].map(T.paasZondag), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  assert.strictEqual(T.feestdag('2025-04-26'), 'Koningsdag', '27-4-2025 is een zondag'); assert.strictEqual(T.feestdag('2025-04-27'), '');
  assert.strictEqual(T.feestdag('2025-05-05'), 'Bevrijdingsdag'); assert.strictEqual(T.feestdag('2026-05-05'), '', 'alleen lustrumjaren');
  assert.deepStrictEqual(['2026-12-25', '2026-12-26', '2027-01-01', '2027-03-29', '2027-05-06', '2027-05-17', '2026-12-24', '2026-12-31'].map(T.feestdag),
    ['Eerste Kerstdag', 'Tweede Kerstdag', 'Nieuwjaarsdag', 'Tweede Paasdag', 'Hemelvaartsdag', 'Tweede Pinksterdag', '', '']);
  const w = (x) => { const r = T.weekMaandag(Date.parse(x)); return r.maandag + (r.volgende ? ' volgende' : ''); };
  assert.deepStrictEqual(['2026-11-16T07:00:00Z', '2026-11-18T09:00:00Z', '2026-11-20T10:59:00Z', '2026-11-20T11:00:00Z', '2026-11-21T12:00:00Z', '2026-11-22T22:59:00Z', '2026-11-22T23:00:00Z'].map(w),
    ['2026-11-16', '2026-11-16', '2026-11-16', '2026-11-23 volgende', '2026-11-23 volgende', '2026-11-23 volgende', '2026-11-23']);
  assert.strictEqual(T.weekBeeld({ sleutel: '2026-11-09', dagen: [{}, {}, {}, {}, {}] }, Date.parse('2026-11-18T09:00:00Z')), null, 'bewaarde week van vorige week = niets');
});

test('wv4149 zonder eigen registerrij: proef in de app, niet op de tv, niet aan te zetten (kruisproef); zonder basisrij ook geen namen in de stand', async () => {
  const t = Date.parse('2026-11-18T09:00:00Z');
  for (const [w, o] of [['geen weekrij', { wk: false }], ['weekrij uit', { wk: 'uit' }], ['rij zonder de zin', { wkTekst: ['Deze week: artsen.'] }],
    ['zin alleen in de basisrij', { wk: false, tekst: ['i. artsen van vandaag (voornaam en dagdeel). ' + WEEK_TEKST[0]] }]]) {
    const f = weekOpzet(o); f.zet(t); await f.m.tik();
    assert.strictEqual(weekPaneel(html(f.D)), null, w + ': niet op de tv');
    assert.doesNotMatch(html(f.D), /op Tolgaarde/, w);
    const st = await f.m.appStand(), wk = st.schermen.find((x) => x.id === PS.WEEK_ID);
    assert.deepStrictEqual([wk.proef, wk.aan], [true, false], w);
    assert.deepStrictEqual(weekRijen(weekPaneel(wk.html))[0].namen, ['Jorrit (ochtend)', 'Sanne', 'Wietske', 'Waarnemer', 'Waarnemer', 'Waarnemer'], w + ': proef toont het rooster');
    assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WEEK_ID, aan: true } })).status, 409, w);
    assert.strictEqual(f.m.info().week.mag, false); assert.strictEqual(f.m.info().week.op_tv, null);
  }
  for (const basis of [false, 'uit']) {
    const g = weekOpzet({ aan: basis }); g.zet(t); await g.m.tik(); await g.m.publiceer();
    assert.strictEqual(weekPaneel(html(g.D)), null); assert.ok(!(await g.m.appStand()).schermen.some((x) => x.id === PS.WEEK_ID));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(g.dir, 'stand.json'), 'utf8')).week, null, 'geen namen bewaard zonder basisrij');
  }
});

test('wv4149 met registerrij: vijf werkdagen gelijk aan het railvak per dag, vandaag gemarkeerd, voorbije dagen grijs; tijdlijn vanaf maandag (Codex MOET 1)', async () => {
  const f = weekOpzet(); f.zet(Date.parse('2026-11-18T09:00:00Z')); await f.m.tik();
  assert.strictEqual(f.tel.van, '2026-11-16', 'woensdag: lezen vanaf maandag');
  const p = weekPaneel(html(f.D)); assert.ok(p);
  assert.match(p, /<h1>Deze week op Tolgaarde<\/h1>/); assert.match(p, /data-s="25"/); assert.match(p, new RegExp('data-tot="' + Date.parse('2026-11-21T00:00:00+01:00') + '"'));
  const r = weekRijen(p);
  assert.deepStrictEqual(r.map((x) => x.dag), ['ma 16', 'di 17', 'wo 18', 'do 19', 'vr 20']);
  assert.deepStrictEqual(r.map((x) => [x.nu, x.voorbij]), [[false, true], [false, true], [true, false], [false, false], [false, false]]);
  // zelfde namen als het railvak die dag zou tonen (één bron: artsenVandaag)
  assert.deepStrictEqual(r[0].namen, ['Jorrit (ochtend)', 'Sanne', 'Wietske', 'Waarnemer', 'Waarnemer', 'Waarnemer']);
  assert.deepStrictEqual(r[1].namen, ['Morgen'], 'roostercode MD = voornaam, zoals het railvak'); assert.deepStrictEqual(r[2].namen, []); assert.match(p, /Geen rooster bekend/);
  assert.doesNotMatch(p, /Andere|Kwakkel|JB 8-12|SvH|assistent|POH/i, 'andere praktijk, achternaam zonder zin, roostertitel en assistentes niet');
  const i = f.m.info();
  assert.deepStrictEqual(i.week, { mag: true, uit: false, sleutel: '2026-11-16', op_tv: 5 }); assert.doesNotMatch(JSON.stringify(i), /Jorrit|Sanne|Wietske/, '/health zonder namen');
  assert.strictEqual((await f.m.appStand()).schermen.find((x) => x.id === PS.WEEK_ID).aan, true);
  // volle naam alleen met de zin in de basisrij
  const v = weekOpzet({ tekst: ['i. ' + PS.VOLLE_NAAM_ZIN + ', ook waarnemers, en dagdeel)'] }); v.zet(Date.parse('2026-11-18T09:00:00Z')); await v.m.tik();
  assert.deepStrictEqual(weekRijen(weekPaneel(html(v.D)))[1].namen, ['Morgen Dokter']);
  assert.ok(weekRijen(weekPaneel(html(v.D)))[0].namen.includes('Hidde Invaller'));
  // zin daarna weg uit de basisrij: bewaarde volle namen niet meer op de tv
  v.zetWeek('aan', WEEK_TEKST, true, ['i. artsen van vandaag (voornaam en dagdeel)']); await v.m.publiceer();
  assert.strictEqual(weekPaneel(html(v.D)), null);
});

test('wv4149 vrijdag 12:00 de volgende week (nieuwe envelop), uit in de app = meteen weg, tijdlijn mislukt = oude week alleen als het dezelfde week is', async () => {
  const f = weekOpzet();
  f.zet(Date.parse('2026-11-20T10:50:00Z')); await f.m.tik();
  assert.match(weekPaneel(html(f.D)), />Deze week op Tolgaarde</);
  const v0 = f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  f.zet(Date.parse('2026-11-20T11:25:00Z')); await f.m.tik();
  assert.ok(f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr > v0, 'nieuwe envelop');
  const p = weekPaneel(html(f.D));
  assert.match(p, />Volgende week op Tolgaarde</); assert.deepStrictEqual(weekRijen(p).map((x) => x.dag), ['ma 23', 'di 24', 'wo 25', 'do 26', 'vr 27']);
  assert.ok(weekRijen(p).every((x) => !x.nu && !x.voorbij));
  // uit / aan
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WEEK_ID, aan: false } })).status, 200);
  assert.strictEqual(weekPaneel(html(f.D)), null); assert.strictEqual(f.m.info().week.uit, true);
  f.zet(Date.parse('2026-11-20T12:00:00Z')); await f.m.tik(); assert.strictEqual(weekPaneel(html(f.D)), null, 'blijft uit bij de tik');
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WEEK_ID, aan: true } })).status, 200);
  assert.ok(weekPaneel(html(f.D)));
  // tijdlijn mislukt: dezelfde week blijft, de week erna niet
  f.tel.faalt = true;
  f.zet(Date.parse('2026-11-23T08:00:00Z')); await f.m.tik();
  assert.match(weekPaneel(html(f.D)), />Deze week op Tolgaarde</, 'maandag: zelfde week als vrijdagmiddag, uit de stand');
  f.zet(Date.parse('2026-11-27T12:00:00Z')); await f.m.tik();
  assert.strictEqual(weekPaneel(html(f.D)), null, 'nieuwe week zonder tijdlijn = geen pagina');
});

test('wv4149 feestdag als label, meer dan zes namen = +n, lege week = uitlegregel (alleen app-voorbeeld)', () => {
  const T = PS._t, t = Date.parse('2026-12-22T09:00:00Z');
  const veel = Array.from({ length: 10 }, (_, k) => ({ naam: 'Proefarts ' + k, wanneer: k ? 'hele dag' : 'middag' }));
  const w = T.weekBeeld({ sleutel: '2026-12-21', dagen: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'].map((d, k) => ({ datum: d, artsen: k === 1 ? veel : [] })) }, t);
  const p = weekPaneel(PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 1, leeg: false, inhoud: { agenda: [], week: w }, toon: 1 }));
  const r = weekRijen(p);
  assert.strictEqual(r[4].feest, 'Eerste Kerstdag'); assert.strictEqual(r[3].feest, ''); assert.deepStrictEqual([r[3].leeg, r[4].leeg], [true, false], 'op een feestdag geen "geen rooster"');
  assert.strictEqual(r[1].namen.length, 7); assert.strictEqual(r[1].namen[0], 'Proefarts 0 (middag)'); assert.strictEqual(r[1].namen[6], '+4');
  const lang = (n) => ({ sleutel: '2026-12-21', dagen: w.dagen.map((d) => ({ datum: d.datum, artsen: Array.from({ length: n }, (_, k) => ({ naam: 'Proefnaam van Acht ' + k, wanneer: 'ochtend' })) })) });
  const wn = (n) => weekRijen(weekPaneel(PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 1, leeg: false, inhoud: { agenda: [], week: T.weekBeeld(lang(n), t) } })))[0].namen;
  assert.deepStrictEqual([wn(2)[1], wn(6)[1]], ['Proefnaam van Acht 1 (ochtend)', 'Proefnaam 1 (ochtend)'], 'wv5188: volle namen, tenzij de week dan niet past: voornamen'); assert.match(p, /paneel week aan/);
  const leeg = weekPaneel(PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 1, leeg: false, inhoud: { agenda: [], week: { kop: 'Deze week op Tolgaarde', maandag: null, dagen: [] } } }));
  assert.match(leeg, /Nog geen rooster/); assert.doesNotMatch(leeg, /data-tot/);
  // esc: een naam met opmaak komt als tekst op het scherm
  const x = PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 1, leeg: false, inhoud: { agenda: [], week: Object.assign({}, w, { dagen: w.dagen.map((d) => Object.assign({}, d, { artsen: [{ naam: '<b>x</b>', wanneer: 'hele dag' }] })) }) } });
  assert.doesNotMatch(x, /<b>x<\/b>/);
});

// ── wv4208: schermtijd (nr 925 = L25) en QR-code "lees verder" (nr 921 = L21); verzonnen gegevens ──
const ams = (s) => Date.parse(s + '+01:00');   // Amsterdamse wintertijd
test('wv4208 schermtijd: werkdag 07:00–18:30, envelop met inhoud vanaf 06:45; weekend en feestdag rust', () => {
  assert.strictEqual(PS.inSchermtijd(ams('2026-11-16T06:59:00')), false);
  assert.strictEqual(PS.inSchermtijd(ams('2026-11-16T07:00:00')), true);
  assert.strictEqual(PS.inSchermtijd(ams('2026-11-16T18:29:00')), true);
  assert.strictEqual(PS.inSchermtijd(ams('2026-11-16T18:30:00')), false);
  assert.strictEqual(PS.inSchermtijd(ams('2026-11-21T10:00:00')), false, 'zaterdag');
  assert.strictEqual(PS.inSchermtijd(ams('2026-12-25T10:00:00')), false, 'Eerste Kerstdag (vrijdag)');
  assert.strictEqual(PS.inSchermtijd(Date.parse('2027-06-14T10:00:00+02:00')), true, 'zomertijd');
  assert.strictEqual(PS.inSchermtijd(Date.parse('2027-06-14T18:31:00+02:00')), false);
  assert.strictEqual(PS.inhoudVenster(ams('2026-11-16T06:44:00')), false);
  assert.strictEqual(PS.inhoudVenster(ams('2026-11-16T06:45:00')), true);
  assert.strictEqual(PS.inhoudVenster(ams('2026-11-16T18:30:00')), false);
});
// het klokscript van een envelop op een nagespeelde wandklok: zit body op 'rust'?
function rustOp(doc, ms) {
  const vm = require('vm');
  const scr = /<script>([\s\S]*?)<\/script>/.exec(doc)[1];
  const cls = new Set(), tekst = {};
  const el = (id) => (id === 'rklok' || id === 'rdag' ? { set textContent(v) { tekst[id] = v; } } : null);
  const ctx = { document: { getElementById: el, querySelectorAll: () => [], body: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } }, innerWidth: 1920, innerHeight: 1080, addEventListener() {}, setInterval() {},
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [ms])); } } };
  vm.runInNewContext(scr, ctx);
  return { rust: cls.has('rust'), tekst };
}
test('wv4208 tik: 18:31 en 06:40 zwart met klok zonder inhoud; 06:50 gewoon scherm dat op de wandklok tot 07:00 zwart blijft; rust = geen herpublicatie bij nieuwe inhoud', async () => {
  const f = fase1({ aan: true });
  f.zet(ams('2026-11-16T10:00:00')); await f.m.tik();
  let h = html(f.D);
  assert.match(h, /data-soort="scherm"/); assert.match(h, /HAGRO-vergadering/);
  assert.match(h, /<div id="rust">/, 'het gewone scherm heeft zijn eigen zwarte laag');
  // 18:31: rust-envelop, nergens agenda of namen
  f.zet(ams('2026-11-16T18:31:00')); await f.m.tik();
  h = html(f.D);
  assert.match(h, /data-soort="rust"/); assert.match(h, /<div id="rklok">18:31<\/div>/); assert.match(h, /werkdagen van 07:00 tot 18:30/);
  assert.doesNotMatch(h, /HAGRO-vergadering|Wietske|Waarnemer|Komende weken|class="rail"/);
  const v1 = JSON.parse(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8')).volgnr;
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8')).rust, true);
  // nieuwe inhoud in de nacht (30 min later opnieuw verzameld) = geen nieuwe zwarte envelop
  f.zet(ams('2026-11-16T22:00:00')); await f.m.tik();
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8')).volgnr, v1, 'geen herpublicatie in de rust');
  f.zet(ams('2026-11-17T06:40:00')); await f.m.tik();
  assert.match(html(f.D), /data-soort="rust"/, '06:40 nog rust (na 6 uur opnieuw getekend)');
  // 06:50: gewoon scherm met inhoud; op de wandklok 06:59 zwart, 07:00 gewoon, 18:29 gewoon, 18:30 zwart, zaterdag zwart
  f.zet(ams('2026-11-17T06:50:00')); await f.m.tik();
  h = html(f.D);
  assert.match(h, /data-soort="scherm"/); assert.match(h, /HAGRO-vergadering/);
  assert.strictEqual(rustOp(h, ams('2026-11-17T06:59:00')).rust, true);
  assert.strictEqual(rustOp(h, ams('2026-11-17T07:00:00')).rust, false);
  assert.strictEqual(rustOp(h, ams('2026-11-17T18:29:00')).rust, false);
  assert.strictEqual(rustOp(h, ams('2026-11-17T18:30:00')).rust, true);
  assert.strictEqual(rustOp(h, ams('2026-11-21T10:00:00')).rust, true, 'zaterdag');
  assert.strictEqual(rustOp(h, ams('2026-12-25T10:00:00')).rust, true, 'feestdag');
  assert.strictEqual(rustOp(h, ams('2026-11-17T06:59:00')).tekst.rklok, '06:59');
  // noodknop gaat altijd voor
  await f.m.app({ methode: 'POST', pad: '/app/personeelsscherm/leeg', body: { aan: true } });
  assert.match(html(f.D), /data-soort="leeg"/);
  f.zet(ams('2026-11-17T19:00:00')); await f.m.tik();
  assert.match(html(f.D), /data-soort="leeg"/, 'leeg blijft leeg, ook buiten schermtijd');
});

// QR: verzonnen artikels op de echte domeinen van de bronnen (alleen de link telt, niet de guid)
const QR_TEKST = ['QR-code naar het artikel: naast een medisch bericht (NHG, LHV, RIVM) en bij een infoscherm met een openbare bron een kleine QR-code naar dat artikel bij de bron zelf.'];
function qrRss(items) {
  return '<?xml version="1.0"?><rss version="2.0"><channel><title>Proef</title>' + items.map((it) => '<item><title>' + it.titel + '</title>'
    + (it.link === null ? '' : '<link>' + it.link + '</link>') + '<pubDate>' + rfc(it.ms) + '</pubDate><guid isPermaLink="false">https://www.nhg.org/?post_type=news&amp;p=' + it.ms + '</guid>'
    + '<description>Eerste proefzin. Tweede proefzin.</description></item>').join('') + '</channel></rss>';
}
test('wv4208 openbareUrl: alleen https, eigen domein, zonder #, volg- en reclamecodes; geen inlog, poort, IP of socev.dev', () => {
  const U = PS._t.openbareUrl;
  assert.strictEqual(U('https://www.nhg.org/actueel/proef/', ['nhg.org']), 'https://www.nhg.org/actueel/proef/');
  assert.strictEqual(U('https://nhg.org/actueel/proef/?utm_source=rss&utm_medium=rss#reacties', ['nhg.org']), 'https://nhg.org/actueel/proef/');
  assert.strictEqual(U('https://www.rivm.nl/nieuws/proef?pagina=2&fbclid=abc', ['rivm.nl']), 'https://www.rivm.nl/nieuws/proef?pagina=2');
  assert.strictEqual(U('http://www.nhg.org/actueel/proef/', ['nhg.org']), '', 'geen http');
  assert.strictEqual(U('https://www.nhg.org.voorbeeld.invalid/x', ['nhg.org']), '', 'ander domein');
  assert.strictEqual(U('https://nepnhg.org/x', ['nhg.org']), '', 'ander domein dat op de naam lijkt');
  assert.strictEqual(U('https://iemand:geheim@www.nhg.org/x', ['nhg.org']), '');
  assert.strictEqual(U('https://www.nhg.org:8443/x', ['nhg.org']), '');
  assert.strictEqual(U('https://192.0.2.7/x', null), '');
  assert.strictEqual(U('https://personeel.socev.dev/x', null), '');
  assert.strictEqual(U('https://www.welzijnoprecept.nl/proef', null), 'https://www.welzijnoprecept.nl/proef');
  assert.strictEqual(U('https://voorbeeld.nl/' + 'a'.repeat(250), null), '', 'te lang voor een kleine code');
  assert.strictEqual(U('javascript:alert(1)', null), '');
});
test('wv4208 QR: link per medisch bericht bewaard; op de tv alleen met rij personeelsscherm-qr, in het app-voorbeeld altijd; code = het artikel', async () => {
  const items = [{ titel: 'Proefbericht met link', ms: MT0 - 3600000, link: 'https://www.nhg.org/actueel/verzonnen-proefbericht/?utm_source=rss' },
    { titel: 'Proefbericht met vreemde link', ms: MT0 - 2 * 3600000, link: 'https://voorbeeld.invalid/x' }, { titel: 'Proefbericht zonder link', ms: MT0 - 3 * 3600000, link: null }];
  const it = PS._t.medischItems(qrRss(items), PS.MEDISCH_BRONNEN[0], MT0);
  assert.deepStrictEqual(it.map((x) => x.url || null), ['https://www.nhg.org/actueel/verzonnen-proefbericht/', null, null], 'alleen de eigen link, zonder volgcode; nooit de guid');
  const f = medOpzet();
  f.feeds.nhg = () => qrRss(items);
  await f.m.tik();
  const st = JSON.parse(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8'));
  assert.strictEqual(Object.values(st.medisch.items).filter((x) => x.url).length, 1);
  let p = medPaneel(html(f.D), 'Medisch nieuws');
  assert.ok(p, 'medisch paneel op de tv'); assert.doesNotMatch(p, /class="qr"/, 'zonder QR-rij geen code op de tv');
  const app = await f.m.app({ methode: 'GET', pad: '/app/personeelsscherm' });
  const vb = app.body.schermen.find((x) => x.id === PS.MEDISCH_ID).html;
  assert.strictEqual((vb.match(/class="qr"/g) || []).length, 1, 'app-voorbeeld: precies één code (alleen het bericht met link)');
  // rij erbij → volgende tik meteen op de tv
  const reg = path.join(f.vault, 'register.json'), r = JSON.parse(fs.readFileSync(reg, 'utf8'));
  r.rijen.push({ id: PS.QR_RIJ, status: 'aan', tekst: QR_TEKST }); fs.writeFileSync(reg, JSON.stringify(r));
  f.zet(MT0 + 5 * 60000); await f.m.tik();
  p = medPaneel(html(f.D), 'Medisch nieuws');
  assert.strictEqual((p.match(/class="qr"/g) || []).length, 1, 'met de rij: code op de tv');
  assert.match(p, /<div class="blad mb[^"]*"[^>]*>[\s\S]*?Proefbericht met link[\s\S]*?Lees verder/);
  assert.doesNotMatch(html(f.D), /verzonnen-proefbericht/, 'het adres staat niet als tekst op het scherm, alleen in de code');
  // de code is het artikel: matrix uit de svg == matrix van de link
  const svg = /<svg class="qr"[\s\S]*?<\/svg>/.exec(p)[0];
  assert.strictEqual(svg, PS._t.qrSvg('https://www.nhg.org/actueel/verzonnen-proefbericht/', 260));
  // kruisproeven: rij uit, zin weg, basisrij weg
  for (const [w, mut] of [['uit', (x) => { x.status = 'uit'; }], ['zin weg', (x) => { x.tekst = ['Iets anders.']; }]]) {
    const r2 = JSON.parse(JSON.stringify(r)); mut(r2.rijen.find((x) => x.id === PS.QR_RIJ)); fs.writeFileSync(reg, JSON.stringify(r2));
    await f.m.publiceer();
    assert.doesNotMatch(html(f.D), /class="qr"/, w);
  }
  fs.writeFileSync(reg, JSON.stringify({ rijen: r.rijen.filter((x) => x.id !== 'personeelsscherm-vast') }));
  await f.m.publiceer();
  assert.doesNotMatch(html(f.D), /class="qr"/, 'zonder basisrij niets');
});
test('wv4208 infoscherm met openbare bron: bron_url op Davids kaart en in de code; zonder veld kaart, hash en id gelijk; vuil adres = set ongeldig', () => {
  const sc = SET.schermen[0];
  const zonder = PS._t.setKaart(SET);
  const met = PS._t.setKaart(Object.assign({}, SET, { schermen: [Object.assign({}, sc, { bron_url: 'https://www.welzijnoprecept.nl/proef' })].concat(SET.schermen.slice(1)) }));
  assert.ok(met && zonder);
  assert.strictEqual(met.kaart.stappen[0], zonder.kaart.stappen[0].replace(/\)$/, '; QR-code naar https://www.welzijnoprecept.nl/proef)'));
  assert.notStrictEqual(PS._t.schermId('wv9001', met.schermen[0]), PS._t.schermId('wv9001', zonder.schermen[0]));
  assert.strictEqual(PS._t.schermId('wv9001', PS._t.infoNorm(sc)), PS._t.schermId('wv9001', zonder.schermen[0]), 'zonder veld gelijk');
  for (const vuil of ['https://www.welzijnoprecept.nl/proef?utm_source=x', 'http://www.welzijnoprecept.nl/proef', 'https://personeel.socev.dev/a', 'geen adres'])
    assert.strictEqual(PS._t.infoNorm(Object.assign({}, sc, { bron_url: vuil })), null, vuil);
  const h = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 3600000, leeg: false, inhoud: { agenda: [], qr: true, info: [Object.assign({ set: SET.set }, met.schermen[0])] } });
  assert.match(h, /<div class="voet">[^<]*Bron: [^<]+<\/div><\/div><div class="qrv"><svg class="qr"/);
  const h2 = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 3600000, leeg: false, inhoud: { agenda: [], qr: false, info: [Object.assign({ set: SET.set }, met.schermen[0])] } });
  assert.doesNotMatch(h2, /class="qr"/, 'zonder qr-vlag (geen rij) geen code');
});

// ── wv4209 (nr 919 = L19, nr 920 = L20): mededelingen, voorstel van Socev, feestdagen en 'mag vanzelf' per vaste bron (verzonnen gegevens) ──
const VZ_TEKST = [PS.FEEST_ZIN + ', berekend door de pod. ' + PS.VANZELF_ZIN + ' (proef), zonder knop per set.'];
function fase4209(o = {}) {
  const f = fase2(Object.assign({ set: null }, o));
  const rijen = [{ id: 'personeelsscherm-vast', status: 'aan', tekst: NIEUW.map((x) => x + ' ' + PS.INFO_ZIN) }];
  if (o.vz !== false) rijen.push({ id: PS.VANZELF_RIJ, status: o.vzStatus || 'aan', tekst: o.vzTekst || VZ_TEKST });
  fs.writeFileSync(path.join(f.vault, 'register.json'), JSON.stringify({ rijen }));
  if (o.sets) fs.writeFileSync(path.join(f.dir, 'infoschermen.json'), JSON.stringify({ sets: o.sets }));
  return f;
}
const post = (m, wat, body) => m.app({ pad: '/app/personeelsscherm/' + wat, methode: 'POST', body });
const stand4209 = async (m) => (await m.app({ pad: '/app/personeelsscherm', methode: 'GET' })).body;

test('wv4209 mededeling: David zet een punt in Komende weken (label Praktijk), dubbel = al; grenzen; weghalen; weg na de datum', async () => {
  const f = fase4209({ vz: false });
  let r = await post(f.m, 'mededeling', { titel: 'Proefborrel om half vijf', datum: '2026-11-20', tijd: '16:30' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.strictEqual(r.body.al, false);
  let h = html(f.D);
  assert.match(h, /Proefborrel om half vijf<\/div><div class="sub">vrijdag 16:30 · Praktijk<\/div>/);
  assert.strictEqual((fs.statSync(path.join(f.dir, 'punten.json')).mode & 0o777), 0o600);
  let st = await stand4209(f.m);
  assert.deepStrictEqual(st.mededelingen.map((x) => [x.titel, x.datum, x.tijd, x.door]), [['Proefborrel om half vijf', '2026-11-20', '16:30', 'david']]);
  r = await post(f.m, 'mededeling', { titel: 'proefborrel om half vijf', datum: '2026-11-20', tijd: '16:30' });
  assert.strictEqual(r.body.al, true, 'zelfde tekst (hoofdletters tellen niet), datum en tijd = geen tweede');
  for (const [b, w] of [[{ titel: 'x', datum: '2026-11-20' }, 'te kort'], [{ titel: 'a'.repeat(81), datum: '2026-11-20' }, 'te lang'], [{ titel: 'Proef', datum: '2026-11-15' }, 'voorbij'],
    [{ titel: 'Proef', datum: '2026-12-15' }, '> 28 dagen'], [{ titel: 'Proef', datum: '2026-11-31' }, 'geen datum'], [{ titel: 'Proef', datum: '2026-11-20', tijd: '25:00' }, 'tijd']]) {
    r = await post(f.m, 'mededeling', b); assert.strictEqual(r.status, 400, w);
  }
  r = await post(f.m, 'mededeling', { titel: 'Proefdag zonder tijd', datum: '2026-11-17' });
  assert.strictEqual(r.status, 200); assert.match(html(f.D), /Proefdag zonder tijd<\/div><div class="sub">morgen · Praktijk</);
  const id = (await stand4209(f.m)).mededelingen.find((x) => x.titel === 'Proefborrel om half vijf').id;
  r = await post(f.m, 'mededeling', { weg: id }); assert.strictEqual(r.status, 200);
  assert.doesNotMatch(html(f.D), /Proefborrel/); assert.strictEqual((await post(f.m, 'mededeling', { weg: id })).status, 404);
  // de dag na de datum: weg van het scherm en uit de lijst in de app
  f.zet(Date.parse('2026-11-18T09:00:00Z'));
  const i = await f.m.verzamel(f.nu());
  assert.ok(!i.agenda.some((a) => /Proefdag/.test(a.titel))); assert.deepStrictEqual((await stand4209(f.m)).mededelingen, []);
});

test('wv4209 voorstel van Socev: alleen bewaard, niet op de tv; pas na Davids overnemen erop; laten liggen; onbekend/ongeldig', async () => {
  const f = fase4209({ vz: false });
  let v = f.m.voorstel({ titel: 'Proeflunch met het team', datum: '2026-11-19', tijd: '12:30' });
  assert.strictEqual(v.status, 200); assert.strictEqual(v.j.link, 'https://app.socev.dev/?app=personeelsscherm'); assert.match(v.j.op_scherm, /12:30 · Proeflunch met het team \(Praktijk\)/);
  await f.m.verzamel(f.nu()); await f.m.publiceer();
  assert.doesNotMatch(html(f.D), /Proeflunch/, 'kruisproef: voorstel staat niet op de tv');
  let st = await stand4209(f.m); assert.strictEqual(st.voorstellen.length, 1); assert.deepStrictEqual(st.mededelingen, []);
  let r = await post(f.m, 'mededeling', { voorstel: v.j.id });
  assert.strictEqual(r.status, 200); assert.match(html(f.D), /Proeflunch met het team/);
  st = await stand4209(f.m); assert.deepStrictEqual(st.voorstellen, []); assert.strictEqual(st.mededelingen[0].door, 'socev');
  v = f.m.voorstel({ titel: 'Proefvoorstel dat blijft liggen', datum: '2026-11-19' });
  r = await post(f.m, 'mededeling', { voorstel: v.j.id, laat: true }); assert.strictEqual(r.status, 200);
  assert.deepStrictEqual((await stand4209(f.m)).voorstellen, []); assert.doesNotMatch(html(f.D), /blijft liggen/);
  assert.strictEqual((await post(f.m, 'mededeling', { voorstel: 'abc' })).status, 404);
  assert.strictEqual(f.m.voorstel({ titel: 'Proef', datum: '2026-11-01' }).status, 400);
  for (let k = 0; k < 7; k++) f.m.voorstel({ titel: 'Proefvoorstel ' + k, datum: '2026-11-19' });
  assert.strictEqual((await stand4209(f.m)).voorstellen.length, 5, 'hooguit vijf open voorstellen');
});

test('wv4209 feestdagen: alleen met de eigen rij, Eerste en Tweede op één regel (kruisproef zonder rij)', async () => {
  assert.deepStrictEqual(PS._t.feestPunten('2026-12-20', 14).map((x) => [x.datum, x.titel]), [['2026-12-25', 'Eerste en Tweede Kerstdag'], ['2027-01-01', 'Nieuwjaarsdag']]);
  assert.deepStrictEqual(PS._t.feestPunten('2027-03-26', 5).map((x) => x.titel), ['Eerste en Tweede Paasdag']);
  assert.deepStrictEqual(PS._t.feestPunten('2026-12-26', 3).map((x) => x.titel), ['Tweede Kerstdag'], 'alleen de tweede dag nog in het venster');
  const t = Date.parse('2026-12-14T09:00:00Z');
  let f = fase4209({}); let i = await f.m.verzamel(t);
  assert.deepStrictEqual(i.agenda.filter((a) => a.label === 'Feestdag').map((a) => [a.dg, a.titel]), [['25', 'Eerste en Tweede Kerstdag'], ['1', 'Nieuwjaarsdag']]);
  await f.m.publiceer(); assert.match(html(f.D), /Eerste en Tweede Kerstdag<\/div><div class="sub">vrijdag · Feestdag<\/div>/);
  for (const [w, o] of [['geen rij', { vz: false }], ['rij uit', { vzStatus: 'uit' }], ['rij zonder de zin', { vzTekst: [PS.VANZELF_ZIN] }]]) {
    f = fase4209(o); i = await f.m.verzamel(t); assert.ok(!i.agenda.some((a) => a.label === 'Feestdag'), w);
  }
});

const VZ_SCHERM = { id: 'wijk', kop: 'Proefwijk', intro: 'Verzonnen inleiding.', punten: [{ titel: 'Punt W', tekst: 'Tekst W.' }], bron: 'Verzonnen nieuwsbrief 16-11', tot: '2026-12-01' };
test('wv4209 mag vanzelf: bron uit = niets; aan (vanaf de setdag) = op de tv zonder Ja; uit = meteen weg; kruisproeven', async () => {
  const set = { set: '2026-11-16', vanzelf: [VZ_SCHERM, Object.assign({}, VZ_SCHERM, { id: 'onbekend', kop: 'Proefonbekend' }), Object.assign({}, VZ_SCHERM, { id: 'nieuws', kop: 'Proefnieuws', punten: [{ titel: 'Mail', tekst: 'iemand@voorbeeld.nl' }] })] };
  let f = fase4209({ sets: [set] });
  assert.deepStrictEqual((await f.m.verzamel(f.nu())).info, [], 'standaard uit');
  let r = await post(f.m, 'vanzelf', { bron: 'wijk', aan: true }); assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(f.m.infoSchermen('2026-11-16').map((x) => x.kop), ['Proefwijk']);
  assert.match(html(f.D), /Proefwijk/); assert.doesNotMatch(html(f.D), /Proefonbekend|iemand@/);
  assert.strictEqual((await post(f.m, 'vanzelf', { bron: 'nieuws', aan: true })).status, 200);
  assert.deepStrictEqual(f.m.infoSchermen('2026-11-16').map((x) => x.kop), ['Proefwijk'], 'scherm met een mailadres valt weg, de rest blijft');
  let st = await stand4209(f.m);
  assert.deepStrictEqual(st.vanzelf.bronnen.map((b) => [b.id, b.aan]), [['wijk', true], ['nieuws', true], ['wor', false]]); assert.strictEqual(st.vanzelf.rij, true);
  r = await post(f.m, 'vanzelf', { bron: 'wijk', aan: false }); assert.strictEqual(r.status, 200);
  assert.doesNotMatch(html(f.D), /Proefwijk/); assert.deepStrictEqual(f.m.infoSchermen('2026-11-16'), []);
  assert.strictEqual((await post(f.m, 'vanzelf', { bron: 'anders', aan: true })).status, 400);
  // set van vóór het aanzetten telt niet (standaard uit voor wat er al lag)
  f = fase4209({ sets: [Object.assign({}, set, { set: '2026-11-13' })] }); await post(f.m, 'vanzelf', { bron: 'wijk', aan: true });
  assert.deepStrictEqual(f.m.infoSchermen('2026-11-16'), [], 'set van vóór het aanzetten');
  // zonder de eigen rij: niet op de tv, wel als proef in de app; zonder INFO_ZIN in de basisrij ook niet
  for (const [w, o] of [['geen rij', { vz: false }], ['rij zonder de zin', { vzTekst: [PS.FEEST_ZIN] }]]) {
    f = fase4209(Object.assign({ sets: [set] }, o)); await post(f.m, 'vanzelf', { bron: 'wijk', aan: true });
    assert.deepStrictEqual(f.m.infoSchermen('2026-11-16'), [], w); await f.m.publiceer(); assert.doesNotMatch(html(f.D), /Proefwijk/, w);
    st = await stand4209(f.m); const p = st.schermen.find((x) => /Proefwijk/.test(x.titel));
    assert.ok(p && p.proef && /mag vanzelf \(nog niet op de tv\)/.test(p.titel) && /Proefwijk/.test(p.html), w + ': proef in de app');
  }
  // nieuw vervangt oud: zelfde kop als een goedgekeurd scherm uit een oudere set
  f = fase4209({ sets: [SET, { set: '2026-11-16', vanzelf: [Object.assign({}, VZ_SCHERM, { kop: 'Proefinfo een' })] }], vragen: jaVoor(SET) }); await post(f.m, 'vanzelf', { bron: 'wijk', aan: true });
  const k = f.m.infoKandidaten('2026-11-16').map((x) => [x.kop, x.sleutel, x.vervangen]);
  assert.deepStrictEqual(k, [['Proefinfo een', 'wv9001', true], ['Proefinfo twee', 'wv9001', false], ['Proefinfo een', 'vanzelf', false]]);
  // de kaart van een set met een vanzelf-deel is dezelfde (hash gelijk): het vanzelf-deel staat nooit op de kaart
  assert.strictEqual(PS._t.kaartHash(PS._t.setKaart(Object.assign({}, SET, { vanzelf: [VZ_SCHERM] })).kaart), PS._t.kaartHash(PS._t.setKaart(SET).kaart));
});

test('wv4209 voorbeeld van een set die op Davids Ja wacht: in de app als proef (geen aan-knop), niet op de tv; na de Ja gewoon', async () => {
  let f = fase4209({ sets: [SET], vz: false });
  let st = await stand4209(f.m);
  const c = st.schermen.filter((x) => x.concept);
  assert.deepStrictEqual(c.map((x) => x.titel), ['Proefinfo een · wacht op je Ja', 'Proefinfo twee · wacht op je Ja']);
  assert.ok(c.every((x) => x.proef && /Proefinfo/.test(x.html))); await f.m.publiceer(); assert.doesNotMatch(html(f.D), /Proefinfo/);
  f = fase4209({ sets: [SET], vz: false, vragen: jaVoor(SET) }); st = await stand4209(f.m);
  assert.deepStrictEqual(st.schermen.filter((x) => x.concept), []); assert.ok(st.schermen.some((x) => x.titel === 'Proefinfo een' && !x.proef));
  // ouder dan 7 dagen: geen voorbeeld meer
  f = fase4209({ sets: [SET], vz: false }); f.zet(Date.parse('2026-11-21T09:00:00Z')); st = await stand4209(f.m);
  assert.deepStrictEqual(st.schermen.filter((x) => x.concept), []);
});

// ── wv4210 (nr 922 = L22): nieuws voor het hele team (NVDA, NVvPO, Thuisarts), 'voor wie' en Davids eigen zin; verzonnen feeds ──
const TEAM_TEKST = ['Nieuws voor het hele team: ook berichten van NVDA (doktersassistenten), NVvPO (praktijkondersteuners) en Thuisarts (alleen kop, één à twee zinnen, bron en datum).'];
const MED_NVDA = () => [
  { titel: 'Proefoproep: denk mee over de cao voor doktersassistenten', ms: MT0 - 7 * 3600000, tekst: '<![CDATA[<p>De NVDA zoekt proefleden. Meld je aan voor de commissie. Wat [&#8230;]</p><p>The post <a href="https://www.nvda.nl/x/">Proef</a> appeared first on <a href="https://www.nvda.nl">NVDA</a>.</p>]]>' },
  { titel: 'Proefworkshop telefoontriage in Zwolle', ms: MT0 - 2 * DAG },
];
const MED_NVVPO = () => [{ titel: 'Proefblog: emoties in de huisartsenpraktijk', ms: MT0 - 8 * 3600000, tekst: '<![CDATA[]]>' }];
const MED_THUIS = () => [{ titel: 'Proeftips bij keelpijn', ms: MT0 - 3 * DAG, tekst: 'Drink regelmatig water. Neem bij veel pijn paracetamol.' }];
function teamOpzet(o = {}) {
  const f = medOpzet(o);
  Object.assign(f.feeds, { nvda: () => mrss(MED_NVDA()), nvvpo: () => mrss(MED_NVVPO()), thuisarts: () => mrss(MED_THUIS()) });
  const reg = path.join(f.vault, 'register.json');
  f.zetTeam = (status = 'aan', tekst = TEAM_TEKST, med = 'aan') => fs.writeFileSync(reg, JSON.stringify({ rijen: [{ id: 'personeelsscherm-vast', status: 'aan', tekst: NIEUW }]
    .concat(med ? [{ id: PS.MEDISCH_RIJ, status: med, tekst: MED_TEKST }] : []).concat(status ? [{ id: PS.TEAM_RIJ, status, tekst }] : []) }));
  if (o.team !== false) f.zetTeam(o.team || 'aan');
  return f;
}
const TEAMKOP = /NVDA|NVvPO|Thuisarts|Proefoproep|Proefworkshop|Proefblog|Proeftips/;

test('wv4210 teambronnen: NVDA-staart eraf, NVvPO zonder tekst = alleen kop; voorVan en eigenZin', () => {
  const B = (id) => PS.MEDISCH_BRONNEN.find((b) => b.id === id);
  const n = PS._t.medischItems(mrss(MED_NVDA()), B('nvda'), MT0);
  assert.strictEqual(n[0].tekst, 'De NVDA zoekt proefleden. Meld je aan voor de commissie.');
  assert.doesNotMatch(JSON.stringify(n), /appeared first|The post/);
  const p = PS._t.medischItems(mrss(MED_NVVPO()), B('nvvpo'), MT0);
  assert.deepStrictEqual([p.length, p[0].tekst], [1, '']);
  assert.deepStrictEqual(['nhg', 'lhv', 'rivm', 'nvda', 'nvvpo', 'thuisarts'].map((b) => PS._t.voorVan({ bron: b })), ['artsen', 'artsen', 'iedereen', 'assistentes', 'poh', 'iedereen']);
  assert.strictEqual(PS._t.voorVan({ bron: 'lhv', voor: 'iedereen' }), 'iedereen'); assert.strictEqual(PS._t.voorVan({ bron: 'lhv', voor: 'onzin' }), 'artsen');
  const Z = PS._t.eigenZin;
  assert.strictEqual(Z('  Dit geldt voor ons\nvanaf januari  '), 'Dit geldt voor ons vanaf januari');
  assert.deepStrictEqual([Z(''), Z('   '), Z(null), Z(undefined)], ['', '', '', '']);
  for (const fout of ['x'.repeat(121), 'Zie www.voorbeeld.invalid', 'Mail a@b.invalid', 'Kijk https://x.invalid', '<b>vet</b>', 42, {}]) assert.strictEqual(Z(fout), null, String(fout));
  assert.strictEqual(Z('é'.repeat(120)), 'é'.repeat(120));
});

test('wv4210 zonder teamrij: teambronnen opgehaald voor het app-voorbeeld, niet op de tv; oude tv-pagina bit-gelijk (kruisproef)', async () => {
  const oud = medOpzet(); await oud.m.tik(); const hOud = html(oud.D);
  for (const [w, o] of [['geen teamrij', { team: false }], ['teamrij uit', { team: 'uit' }]]) {
    const f = teamOpzet(o); await f.m.tik();
    assert.strictEqual(f.tel.medisch_team, 3, w + ': drie teambronnen opgehaald');
    const h = html(f.D);
    assert.doesNotMatch(h, TEAMKOP, w + ': niet op de tv'); assert.doesNotMatch(h, /class="mvoor"|class="mz"|Voor het hele team/, w);
    assert.strictEqual(medPaneel(h, 'Medisch nieuws'), medPaneel(hOud, 'Medisch nieuws'), w + ': Medisch nieuws ongewijzigd');
    assert.strictEqual(medPaneel(h, 'Belangrijk'), medPaneel(hOud, 'Belangrijk'), w + ': Belangrijk ongewijzigd');
    assert.strictEqual(f.m.info().medisch.team, false);
    const st = await f.m.appStand(), md = st.schermen.find((x) => x.id === PS.MEDISCH_ID), bl = st.schermen.find((x) => x.id === PS.BELANGRIJK_ID);
    assert.match(kaal(md.html), /Proefblog: emoties/, w + ': wel in het app-voorbeeld'); assert.match(md.html, /voor POH&#39;s|voor POH's/);
    assert.strictEqual(bl.titel, 'Belangrijk (LHV, NHG)');
    assert.ok(md.berichten.every((x) => x.team_proef === true));
    assert.strictEqual(md.berichten.find((x) => x.bron === 'NVDA').voor, 'assistentes');
  }
  // teamrij zonder de medische rij: ook niets
  const g = teamOpzet(); g.zetTeam('aan', TEAM_TEKST, false); g.zet(MT0 + 60000); await g.m.tik(); assert.doesNotMatch(html(g.D), /paneel med/);
  assert.strictEqual(g.m.info().medisch.team, false);
  // teamrij zonder de zin
  const k = teamOpzet(); k.zetTeam('aan', ['Nieuws voor het team.']); k.zet(MT0 + 60000); await k.m.tik(); assert.doesNotMatch(html(k.D), TEAMKOP);
});

test('wv4210 met teamrij: teambronnen op de tv, hooguit 4 per bron, voor wie bij elk bericht, NVDA-cao op Belangrijk; rij weg = meteen terug', async () => {
  const f = teamOpzet();
  // LHV met 6 berichten deze maand: hooguit 4 op Medisch nieuws
  f.feeds.lhv = () => mrss(MED_LHV().concat([1, 2, 3, 4].map((k) => ({ titel: 'Extra LHV-proefbericht ' + k, ms: MT0 - k * 3600000 - 1800000 }))));
  await f.m.tik();
  const h = html(f.D), mn = medPaneel(h, 'Medisch nieuws'), bl = medPaneel(h, 'Belangrijk');
  assert.match(mn, /Proefblog: emoties/); assert.match(mn, /Proeftips bij keelpijn/); assert.match(mn, /Proefworkshop telefoontriage/);
  assert.match(mn, /<span class="bron">NVvPO<\/span> · <span class="mvoor">voor POH&#39;s<\/span><span class="md"> · \d+ nov<\/span>/);
  assert.ok((mn.match(/class="mvoor"/g) || []).length === koppen(mn).length, 'voor wie bij elk bericht');
  const lhv = koppen(mn).filter((k) => /LHV|Extra LHV/.test(k)); assert.ok(lhv.length <= 4, 'LHV hooguit 4: ' + lhv.length);
  assert.ok(koppen(bl).includes('Proefoproep: denk mee over de cao voor doktersassistenten'), 'NVDA-oproep op Belangrijk');
  assert.match(bl, /<span class="mvoor">voor assistentes<\/span>/);
  assert.deepStrictEqual([f.m.info().medisch.team, (await f.m.appStand()).schermen.find((x) => x.id === PS.BELANGRIJK_ID).titel], [true, 'Belangrijk']);
  // rij uit: volgende tik zonder teambronnen, oude koppen terug
  f.zetTeam('uit'); f.zet(MT0 + 5 * 60000); await f.m.tik();
  assert.doesNotMatch(html(f.D), TEAMKOP); assert.doesNotMatch(html(f.D), /class="mvoor"/);
});

test('wv4210 voor wie kiezen en eigen zin: alleen bij een bericht dat David vasthoudt; loslaten haalt de zin weg; ongeldig = 400', async () => {
  const f = teamOpzet(); await f.m.tik();
  const zet = (body) => f.m.app({ pad: '/app/personeelsscherm/medisch', methode: 'POST', body });
  const st = await f.m.appStand();
  const nw = st.schermen.find((x) => x.id === PS.MEDISCH_ID).berichten.find((x) => x.kop === 'LHV-proefbericht over regeldruk');
  // zin bij een bericht dat niet vastgehouden wordt: 409
  assert.strictEqual((await zet({ id: nw.id, zin: 'Geldt voor ons vanaf januari' })).status, 409);
  assert.strictEqual((await zet({ id: nw.id, vast: true })).status, 200);
  assert.strictEqual((await zet({ id: nw.id, zin: 'Geldt voor ons vanaf januari', voor: 'iedereen' })).status, 200);
  let bl = medPaneel(html(f.D), 'Belangrijk');
  const blok = (bl.split('<div class="blad mb').find((x) => x.includes('LHV-proefbericht over regeldruk')) || '');
  assert.match(blok, /<span class="mvoor">voor iedereen<\/span>[\s\S]*LHV-proefbericht over regeldruk<\/div>[\s\S]*<div class="mz">Geldt voor ons vanaf januari<\/div>/, blok.slice(0, 600));
  // ongeldig
  for (const b of [{ id: nw.id, voor: 'patiënten' }, { id: nw.id, zin: 'Zie www.voorbeeld.invalid' }, { id: nw.id, zin: 'x'.repeat(121) }]) assert.strictEqual((await zet(b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.match(medPaneel(html(f.D), 'Belangrijk'), /Geldt voor ons vanaf januari/, 'ongeldig verandert niets');
  // voor terug naar de standaard, zin weg ('' zonder vingerafdruk)
  assert.strictEqual((await zet({ id: nw.id, voor: null })).status, 200);
  assert.strictEqual((await zet({ id: nw.id, zin: '' })).status, 200);
  bl = medPaneel(html(f.D), 'Belangrijk'); assert.doesNotMatch(bl, /Geldt voor ons|class="mz"/);
  // zin terug, loslaten = zin weg; opnieuw vasthouden zonder zin
  await zet({ id: nw.id, zin: 'Bespreken we dinsdag' });
  assert.match(html(f.D), /Bespreken we dinsdag/);
  await zet({ id: nw.id, vast: false });
  assert.doesNotMatch(html(f.D), /Bespreken we dinsdag/);
  await zet({ id: nw.id, vast: true });
  assert.doesNotMatch(html(f.D), /Bespreken we dinsdag/, 'oude zin komt niet terug');
  const b2 = (await f.m.appStand()).schermen.find((x) => x.id === PS.BELANGRIJK_ID).berichten.find((x) => x.id === nw.id);
  assert.deepStrictEqual([b2.zin, b2.voor, b2.vast], [null, 'artsen', true]);
  // zonder teamrij: zin bewaard maar niet op de tv
  await zet({ id: nw.id, zin: 'Alleen in de app' });
  f.zetTeam(false); f.zet(MT0 + 5 * 60000); await f.m.tik();
  assert.doesNotMatch(html(f.D), /Alleen in de app|class="mz"/);
  assert.strictEqual((await f.m.appStand()).schermen.find((x) => x.id === PS.BELANGRIJK_ID).berichten.find((x) => x.id === nw.id).zin, 'Alleen in de app');
});

test('wv4210 bouwHtml: zin en voor wie worden ge-escaped; zonder team geen mvoor', () => {
  const h = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 1, leeg: false, inhoud: { agenda: [], medisch: { team: true, nieuws: [], belangrijk: [{ bron: 'nvda', kop: 'Kop', tekst: 't', ms: MT0, tot: MT0 + DAG, voor: 'assistentes', zin: 'Zin <script>x</script> & "y"' }] } }, toon: 1 });
  assert.match(h, /<div class="mz">Zin &lt;script&gt;x&lt;\/script&gt; &amp; &quot;y&quot;<\/div>/); assert.match(h, /voor assistentes/);
  for (const voor of ['onzin', 'artsen']) {   // Codex ZOU 1: ook een geldige doelgroep en een zin zonder teamvlag komen er niet op
    const g = PS.bouwHtml({ gemaakt: MT0, houdbaar_tot: MT0 + 1, leeg: false, inhoud: { agenda: [], medisch: { nieuws: [{ bron: 'lhv', kop: 'K2', tekst: 't', ms: MT0, voor }], belangrijk: [{ bron: 'lhv', kop: 'Kop', tekst: 't', ms: MT0, tot: MT0 + DAG, voor, zin: 'Geheime proefzin' }] } }, toon: 1 });
    assert.doesNotMatch(g, /class="mvoor"|class="mz"|Geheime proefzin/, voor);
  }
});

// ── wv5169 (David 26-12-2026: "De assistentes zien ook graag wie er werken"): teamblok in de vaste rand (verzonnen namen) ──
const WERK_TEKST = [PS.WERK_ZIN + ' (proef), alleen voornaam en dagdeel.'];
const WT = Date.parse('2026-11-18T09:00:00Z');
const TEAM_OK = () => ({ datum: '2026-11-18', gezien_op: '2026-11-18T06:00:00Z', zeker: true, groepen: [{ groep: 'POH', mensen: [{ naam: 'Karlijn', dagdeel: 'middag' }] }, { groep: 'Artsen', mensen: [{ naam: 'Dubbel', dagdeel: '' }] },
  { groep: 'Assistentes', mensen: [{ naam: 'Loes', dagdeel: '' }, { naam: 'Anne-Fleur', dagdeel: 'ochtend' }] }] });
function werkOpzet({ rij = 'aan', tekst = WERK_TEKST, basis = 'aan', team } = {}) {
  const tel = { team: 0 };
  const f = fase2({ set: null, team: async (d) => { tel.team++; return team ? team(d) : TEAM_OK(); } });
  const zetRij = (r, b = 'aan') => { const rijen = []; if (b) rijen.push({ id: 'personeelsscherm-vast', status: b, tekst: NIEUW }); if (r) rijen.push({ id: PS.WERK_RIJ, status: r, tekst }); fs.writeFileSync(path.join(f.vault, 'register.json'), JSON.stringify({ rijen })); };
  zetRij(rij, basis); f.zet(WT);
  return Object.assign(f, { tel, zetRij });
}
test('wv5169 zonder eigen registerrij: het team wordt niet eens opgevraagd en staat nergens (tv, app, stand, /health); artsen blijven', async () => {
  for (const [w, o] of [['geen rij', { rij: null }], ['rij uit', { rij: 'uit' }], ['rij zonder de zin', { tekst: ['Wie werkt er vandaag: alleen artsen.'] }], ['geen basisrij', { basis: null }], ['basisrij uit', { basis: 'uit' }]]) {
    const f = werkOpzet(o); await f.m.tik();
    assert.strictEqual(f.tel.team, 0, w); assert.doesNotMatch(html(f.D), />Assistentes<|Loes|Karlijn/, w);
    const st = await f.m.appStand(); assert.ok(!st.schermen.some((x) => x.id === PS.WERK_ID), w); assert.doesNotMatch(JSON.stringify(st), /Loes|Karlijn/, w);
    assert.doesNotMatch(fs.readFileSync(path.join(f.dir, 'stand.json'), 'utf8'), /Loes|Karlijn/, w);
    assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WERK_ID, aan: true } })).status, 409, w);
    assert.deepStrictEqual([f.m.info().werk.mag, f.m.info().werk.op_tv], [false, null], w);
  }
  const f = werkOpzet({ rij: null }); await f.m.tik(); assert.match(html(f.D), /<span class="ll">Artsen<\/span>/); assert.doesNotMatch(html(f.D), /<span class="ll">(Assistentes|POH)</);
});
test('wv5169 met de rij: voornaam en dagdeel per groep, vaste volgorde, artsen uit het artsenrooster; uitzetten werkt meteen, rij weg = blok weg', async () => {
  const f = werkOpzet(); await f.m.tik();
  let h = html(f.D);
  assert.doesNotMatch(h, /Dubbel/);
  const groepen = [.../<div class="lijst werk">[\s\S]*?<div class="lijst vdg">/.exec(h)[0].matchAll(/<span class="ll">([^<]*)<\/span>/g)].map((m) => m[1]); assert.deepStrictEqual(groepen.slice(-2), ['Assistentes', 'POH']);
  assert.match(h, /<span class="nm">Loes,<\/span> <span class="nm">Anne-Fleur <i>\(ochtend\)<\/i><\/span>/); assert.match(h, /<span class="nm">Karlijn <i>\(middag\)<\/i><\/span>/); assert.match(h, /\.nm\{white-space:nowrap\}/, 'afbreken alleen tussen twee namen');
  assert.strictEqual(f.m.info().werk.op_tv, 3); assert.doesNotMatch(JSON.stringify(f.m.info()), /Loes|Karlijn/, '/health zonder namen');
  const sc = (await f.m.appStand()).schermen.find((x) => x.id === PS.WERK_ID); assert.deepStrictEqual([sc.titel, sc.aan, sc.uit], ['Wie werkt er vandaag', true, false]);
  // andere meettijd, zelfde mensen = geen nieuwe envelop
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WERK_ID, aan: false } })).status, 200);
  assert.doesNotMatch(html(f.D), /Loes|>Assistentes</, 'uit = meteen weg'); f.zet(WT + 31 * 60000); await f.m.tik(); assert.doesNotMatch(html(f.D), /Loes/, 'blijft uit');
  assert.strictEqual((await f.m.app({ pad: '/app/personeelsscherm/info', methode: 'POST', body: { id: PS.WERK_ID, aan: true } })).status, 200);
  f.zet(WT + 36 * 60000); await f.m.tik(); assert.match(html(f.D), /Loes/, 'weer aan: bij de volgende tik');
  f.zetRij('uit'); await f.m.publiceer(); assert.doesNotMatch(html(f.D), /Loes|>Assistentes</, 'rij uit = ook niet uit de stand');
});
test('wv5169 teamGeldig: onzeker, andere dag, te oud, onbekende groep of dagdeel, achternaam of opmaak = het hele blok weg', () => {
  const ok = (f) => { const x = TEAM_OK(); f(x); return PS._t.teamGeldig(x, '2026-11-18', WT); };
  assert.deepStrictEqual(ok(() => {}).groepen.map((g) => g.groep), ['Assistentes', 'POH']);
  for (const [w, f] of [['onzeker', (x) => { x.zeker = false; }], ['zeker ontbreekt', (x) => { delete x.zeker; }], ['gisteren', (x) => { x.datum = '2026-11-17'; }], ['te oud', (x) => { x.gezien_op = '2026-11-16T08:00:00Z'; }], ['toekomst', (x) => { x.gezien_op = '2026-11-18T12:00:00Z'; }], ['geen meettijd', (x) => { delete x.gezien_op; }],
    ['onbekende groep', (x) => { x.groepen[0].groep = 'Ziek'; }], ['reden als dagdeel', (x) => { x.groepen[0].mensen[0].dagdeel = 'verlof'; }], ['volle naam', (x) => { x.groepen[0].mensen[0].naam = 'Karlijn Testerink'; }], ['opmaak', (x) => { x.groepen[0].mensen[0].naam = '<b>x</b>'; }],
    ['te veel', (x) => { x.groepen[0].mensen = Array.from({ length: 25 }, () => ({ naam: 'Loes', dagdeel: '' })); }], ['leeg', (x) => { x.groepen = []; }], ['geen lijst', (x) => { x.groepen = null; }]]) assert.strictEqual(ok(f), null, w);
  assert.strictEqual(PS._t.teamGeldig(null, '2026-11-18', WT), null);
  assert.ok(ok((x) => { x.groepen[0].mensen[0].naam = 'Karlijn T'; }), 'eerste letter erbij mag (twee keer dezelfde voornaam)');
});
// wv5188 (David 26-12-2026: "een pagina vol met allemaal grote en kleine letters"): vier lettermaten en twee gewichten voor de hele ronde; geen losse maat in de html
const maten = (h) => { const css = /<style>([\s\S]*?)<\/style>/.exec(h)[1].replace(/#rust[^}]*\}|#rzweef[^}]*\}|#rklok[^}]*\}|#rdag[^}]*\}/g, ''); assert.doesNotMatch(h.slice(h.indexOf('<body')), /style="[^"]*font/, 'geen eigen lettermaat op een element');
  for (const m of css.matchAll(/font-weight:([^;}]+)/g)) assert.match(m[1], /^(bold|normal)$/, 'twee gewichten'); return [...new Set([...css.matchAll(/font-size:([^;}]+)/g)].map((m) => m[1]))].map((x) => { assert.match(x, /^\d+px$/); return parseInt(x, 10); }).sort((a, b) => b - a); };
test('wv5188 rustig scherm: hooguit vier lettermaten en twee gewichten over alle schermen, tekst nooit onder 30 px, op een drukke dag overal dezelfde kleinere maat', () => {
  const m = (n, d = 'ochtend') => ({ naam: n, dagdeel: d }), lang = 'Lange proeftekst met gewone woorden over het spreekuur en de verdeling van taken binnen de praktijk ';
  const bouw = (n, extra) => PS.bouwHtml({ gemaakt: WT, houdbaar_tot: WT + 1, leeg: false, inhoud: Object.assign({ datum: '2026-11-18', agenda: [], artsen: [{ naam: 'Jan de Boer', wanneer: 'hele dag' }, { naam: 'Jan van Aken', wanneer: 'middag' }], team: { groepen: [{ groep: 'Assistentes', mensen: Array.from({ length: n }, () => m('Annemarieke')) }] } }, extra) });
  assert.match(bouw(1), /<span class="nm">Jan B,<\/span> <span class="nm">Jan A <i>\(middag\)<\/i><\/span>/, 'twee dezelfde voornamen: eerste letter van de achternaam');
  const tekst = (n) => { const x = maten(bouw(n)); assert.deepStrictEqual([x[0], x[1], x[x.length - 1]], [140, 64, 30]); assert.ok(x.length <= 4); return x.length === 4 ? x[2] : 30; };
  assert.ok(tekst(1) >= 34); assert.ok(tekst(12) < tekst(1)); assert.ok(tekst(12) >= 30);
  assert.strictEqual((bouw(12).match(/Annemarieke/g) || []).length, 12);
  const veel = bouw(24), er = (veel.match(/Annemarieke/g) || []).length; assert.ok(er >= 10); assert.match(veel, new RegExp('<span class="nm">\\+' + (24 - er) + '<'), 'past niet iedereen leesbaar, dan staat er hoeveel er nog zijn (Codex MOET 1)');
  const jr = PS.bouwHtml({ gemaakt: WT, houdbaar_tot: WT + 1, leeg: false, inhoud: { agenda: [], jarig_dag: [1, 2, 3, 4, 5, 6].map((k) => ({ naam: 'Proef' + k, wanneer: 'vandaag' })) } }); assert.strictEqual((jr.match(/class="jn"/g) || []).length, 6, 'zes jarigen (Codex MOET 2)');
  const ag = (label) => (PS.bouwHtml({ gemaakt: WT, houdbaar_tot: WT + 1, leeg: false, inhoud: { agenda: [0, 1, 2, 3, 4].map((k) => ({ datum: '2026-11-' + (18 + k), wd: 'wo', dg: '1', mn: 'nov', titel: 'Kort', tijd: '12:30', label })) } }).match(/class="rij/g) || []).length;
  assert.ok(ag(lang + lang) < ag('HAGRO'), 'een lange onderregel telt mee in de hoogte (Codex MOET 3)');
  const vol = bouw(3, { jarig: [{ naam: 'Proefje', wanneer: 'vandaag', nu: true }], jarig_dag: [{ naam: 'Proefje', wanneer: 'vandaag' }], qr: true, nieuws: { items: [0, 1, 2, 3, 4].map((k) => ({ kop: lang.trim(), ms: WT - k * 3600000 })), nieuwste: WT },
    agenda: [0, 1, 2, 3, 4].map((k) => ({ datum: '2026-11-' + (18 + k), wd: 'wo', dg: String(18 + k), mn: 'nov', titel: lang.trim(), tijd: '12:30–14:30', label: 'HAGRO' })), medisch: { team: true, nieuws: [{ bron: 'nhg', kop: lang.trim(), tekst: (lang + lang).trim(), ms: WT, voor: 'artsen' }], belangrijk: [] },
    info: [{ kop: 'Nieuw uit de wijk', intro: (lang + lang).slice(0, 160), punten: [{ titel: lang.slice(0, 50), tekst: (lang + lang).slice(0, 130) }, { titel: '14 jan: werksessie', tekst: 'Kort.' }], bron: (lang + lang).slice(0, 130), tot: '2027-01-14' }] });
  assert.ok(maten(vol).length <= 4); assert.match(vol, /<div class="pd">14 jan<\/div><div class="pt( klein)?">Werksessie<\/div>/);
});
test('wv5188 regels tellen met de letterbreedtes van het echte lettertype; een naam met zijn dagdeel breekt nooit', () => {
  const T = PS._t; assert.strictEqual(Math.round(T.breedte('Assistentes', 100)), 511); assert.strictEqual(T.breedte('é', 100), T.breedte('e', 100)); assert.ok(T.breedte('Assistentes', 100, true) > 511);
  assert.strictEqual(T.regelsVan(['Fenna,', 'Lotte,', 'Mirjam,', 'Anouk (ochtend)'], 38, 370), 2); assert.strictEqual(T.regelsVan(['Een woord', 'x'.repeat(200)], 38, 370) > 5, true); assert.strictEqual(T.regelsVan([], 38, 370), 0);
});

test('wv5169 voorbeeld per scherm in de app toont dat scherm zelf, ook als de weekpagina op de tv staat (stond sinds 27-11 op alle voorbeelden)', async () => {
  const f = weekOpzet({ tekst: ['i. artsen van vandaag (voornaam en dagdeel). ' + PS.NIEUWS_ZIN] }); f.zet(Date.parse('2026-11-18T09:00:00Z')); await f.m.tik(); assert.ok(weekPaneel(html(f.D)), 'week staat op de tv');
  const st = await f.m.appStand(); assert.ok(st.schermen.some((x) => x.id === PS.NIEUWS_ID));
  for (const x of st.schermen.slice(1)) { const aan = [...x.html.matchAll(/<section class="paneel([^"]*) aan"/g)].map((m) => m[1].trim().split(' ')[0]); assert.strictEqual(aan.length, 1, x.titel); assert.strictEqual(aan[0] === 'week', x.id === PS.WEEK_ID, x.titel + ' toont ' + aan[0]); }
});

// ── wv5174: een ruimte per onderwerp achter de tekst, dagbeeld en avondbeeld ──
test('wv5174 ruimtes: elke ruimte een keer in het bestand, precies één aan, alleen de lichtversie van nu; bestand < 700 kB', () => {
  const D = require('../personeelsscherm-beeld.json');
  for (const r of ['overleg', 'koffie', 'lees', 'spreek', 'omroep', 'feest', 'straat']) for (const l of ['dag', 'grijs', 'avond']) assert.ok(D['s-' + r + '-' + l].length > 5000, r + l);
  const bouw = (iso, soort) => { const t = Date.parse(iso); return PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 3600000, leeg: false, inhoud: { weer: { temp: 4, soort }, agenda: [], info: [{ kop: 'Uit de wijk', intro: '', bron: 'b', tot: '2027-01-14', punten: [{ titel: 'a', tekst: 'b' }] }, { kop: 'Nieuw in de wijk', intro: '', bron: 'b', tot: '2027-01-14', punten: [{ titel: 'a', tekst: 'b' }] }] } }); };
  for (const [iso, soort, l] of [['2026-12-28T10:15:00+01:00', 'zon', 'dag'], ['2026-12-28T10:15:00+01:00', 'regen', 'grijs'], ['2026-12-28T15:45:00+01:00', 'zon', 'avond'], ['2026-12-28T08:30:00+01:00', 'zon', 'avond'], ['2027-06-21T17:30:00+02:00', 'wolk', 'grijs']]) {
    const h = bouw(iso, soort), s = [...h.matchAll(/<img class="sc( aan)?" data-r="(s-[a-z]+-[a-z]+)"/g)];
    assert.deepStrictEqual(s.map((x) => x[2]).sort(), ['s-overleg-' + l, 's-straat-' + l], iso + soort); assert.strictEqual(s.filter((x) => x[1]).length, 1);
    assert.match(h, new RegExp('<div id="doek" class="' + (l === 'avond' ? 'avond' : 'dag') + '">')); assert.ok(h.length < 700000);
  }
});
test('wv5174 kalender aan de muur: vijf weken vanaf deze maandag, vandaag en alleen getoonde afspraken gemerkt', () => {
  const t = Date.parse('2026-12-30T10:15:00+01:00'), h = PS.bouwHtml({ gemaakt: t, houdbaar_tot: t + 3600000, leeg: false, inhoud: { agenda: [{ datum: '2027-01-07', wd: 'do', dg: '7', mn: 'jan', titel: 'Proefborrel', tijd: '17:00', label: 'HAGRO' }] } });
  const k = /<div class="kd">([\s\S]*?)<\/div>/.exec(h)[1], d = [...k.matchAll(/<span( class="([a-z]+)")?>(\d+)<\/span>/g)].map((x) => (x[2] || '') + x[3]);
  assert.strictEqual(d.length, 35); assert.deepStrictEqual(d.slice(0, 4), ['weg28', 'weg29', 'nu30', '31']); assert.deepStrictEqual(d.filter((x) => /^af/.test(x)), ['af7']);
});
test('wv5174 tik: als het buiten donker wordt komt er een nieuwe envelop met het avondbeeld, ook zonder nieuwe inhoud', async () => {
  const f = medOpzet(), t = Date.parse('2026-11-16T15:30:00+01:00'), v = () => f.D.sq.prepare('SELECT volgnr FROM envelop').get().volgnr;
  f.zet(t); await f.m.tik(); assert.match(ruw(f.D), /<div id="doek" class="dag">/); const v0 = v();
  f.zet(t + 5 * 60000); await f.m.tik(); assert.strictEqual(v(), v0, 'nog licht: geen nieuwe envelop');
  f.zet(Date.parse('2026-11-16T15:50:00+01:00')); await f.m.tik(); assert.ok(v() > v0); assert.match(ruw(f.D), /<div id="doek" class="avond">/);
});
