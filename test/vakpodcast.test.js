'use strict';
// wv5386: keuring, venster, staat (herstart, tweede poging, box), inspreken zonder dubbel werk, mediatheekpagina, aanbod in de auto en de haken.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const V = require('../vakpodcast.js');
const zin = 'Dit is een verzonnen zin voor de toets, met twaalf komma zeven procent erin. ';
function afl(n, x) { return Object.assign({ titel: 'Proef: "een" en twee', intro: zin.repeat(2), slot: zin, hoofdstukken: Array.from({ length: n || 4 }, function (_, i) { return { kop: 'Onderwerp ' + (i + 1), waarom: 'Omdat het raakt', tekst: zin.repeat(18), stukken: [{ titel: 'Stuk [' + i + ']', bron: 'Proefblad', datum: '2026-12-30', url: 'https://voorbeeld.example/a_(b)/' + i, gelezen: 'volledig' }] }; }), net_niet: [{ titel: 'Bijna', bron: 'X', url: 'http://geenhttps.example', reden: 'te oud' }], gezocht: 'Overal' }, x); }
const VRIJDAG = Date.parse('2027-01-01T11:00:00Z');   // 12:00 NL
function opzet(o) {
  const s = Object.assign({ nu: VRIJDAG, starts: [], vault: {}, berichten: [], stem: 0, box: [], stand: 'loopt', stemFout: 0, ok: true }, o);
  s.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-'));
  s.maak = function () { s.v = V.maak({ dir: s.dir, klok: function () { return s.nu; }, fout: function (n, e) { s.laatsteFout = e; }, log: function () {}, grondwet: function () { return 'GRONDWET-KERN v1'; }, leesVault: function () { return 'bronnen'; },
    schrijfVault: function (r, i) { s.vault[r] = i; }, startAgent: async function (p, ref) { s.starts.push({ p: p, ref: ref }); return s.ok ? { ok: true, job_id: 'job' + s.starts.length } : { ok: false, status: 429 }; },
    agentStand: function () { return s.stand; }, stem: async function () { s.stem++; if (s.stemFout && s.stem >= s.stemFout) { s.stemFout = 0; throw new Error('Gemini 500'); } return Buffer.from('wav'); },
    ffmpeg: async function (a) { fs.writeFileSync(a[a.length - 1], 'mp3'); }, duur: async function () { return 100; }, bericht: async function (b) { s.berichten.push(b); return { ok: true }; }, hartslag: async function () {}, box: function (t) { s.box.push(t); return true; } }); };
  s.maak(); s.staat = function () { return JSON.parse(fs.readFileSync(path.join(s.dir, 'staat.json'), 'utf8')); };
  return s;
}
test('venster: vrijdag 11:30 t/m zaterdag 13:30, ook in de zomertijd', function () {
  const d = function (s) { return V.rondeDag(Date.parse(s)); };
  assert.equal(d('2027-01-01T10:29:00Z'), null); assert.equal(d('2027-01-01T10:30:00Z'), '2027-01-01');
  assert.equal(d('2027-01-02T12:29:00Z'), '2027-01-01'); assert.equal(d('2027-01-02T12:31:00Z'), null); assert.equal(d('2027-01-02T23:30:00Z'), null, 'zondagnacht');
  assert.equal(d('2026-12-30T12:00:00Z'), null); assert.equal(d('2027-07-02T09:30:00Z'), '2027-07-02'); assert.equal(d('2027-01-01T22:59:00Z'), '2027-01-01');
});
test('keuring: goed stuk, en elke fout met een reden', function () {
  const g = V.keur(JSON.stringify(afl()));
  assert.ok(g.a, g.fout); assert.equal(g.a.net_niet[0].url, null); assert.match(g.a.hoofdstukken[0].stukken[0].url, /%28b%29/);
  const dt = afl(); dt.hoofdstukken[0].stukken[0].datum = '2026-02-31'; dt.hoofdstukken[1].stukken[0].datum = '2099-01-01'; const dk = V.keur(dt).a.hoofdstukken; assert.equal(dk[0].stukken[0].datum + dk[1].stukken[0].datum, '');
  assert.match(V.keur('{').fout, /geldige JSON/); assert.match(V.keur(afl(2)).fout, /hoofdstukken/); assert.match(V.keur(afl(4, { intro: 'kort' })).fout, /intro/);
  const zonder = afl(); zonder.hoofdstukken[1].stukken[0].url = 'http://x.example'; assert.match(V.keur(zonder).fout, /hoofdstuk 2: geen bron/);
  const lang = afl(9); lang.hoofdstukken.forEach(function (h) { h.tekst = zin.repeat(50); }); assert.match(V.keur(lang).fout, /hele tekst/);
  const op = afl(); op.hoofdstukken[0].tekst = '## Kop\n**vet** [woord](https://x.example) https://y.example ' + op.hoofdstukken[0].tekst; assert.doesNotMatch(V.keur(op).a.hoofdstukken[0].tekst, /[*#\[\]]|http/);
});
test('knippen: niets kwijt, geen stuk boven 900', function () {
  const t = zin.repeat(40) + 'x'.repeat(50) + ' zonder punt', k = V.knip(t);
  assert.ok(k.every(function (x) { return x.length <= 900; })); assert.equal(k.join(' ').replace(/\s+/g, ''), t.replace(/\s+/g, ''));
});
test('hele ronde: start, afloop, inspreken, vault, één bericht; daarna niets meer', async function () {
  const s = opzet();
  assert.equal(await s.v.tik(), 'gestart'); assert.match(s.starts[0].p, /^GRONDWET-KERN v1/); assert.equal(await s.v.tik(), 'loopt');
  assert.equal(s.v.afloop('verkeerd', { inhoud: '{}' }), 'verlopen'); assert.equal(s.v.afloop(s.starts[0].ref, { ok: true, inhoud: JSON.stringify(afl()) }), 'goedgekeurd');
  assert.equal(await s.v.tik(), 'gemeld'); assert.equal(s.berichten.length, 1); assert.match(s.berichten[0].tekst, /1 januari staat klaar: 10 minuten, 4 onderwerpen/);
  assert.ok(s.berichten[0].tekst.split(/\s+/).length < 60);
  assert.ok(s.vault[V.VAULT_MAP + '/Prive - 2027-01-01 - Vakpodcast.mp3']); assert.equal(await s.v.tik(), 'niets'); assert.equal(s.starts.length, 1); assert.equal(s.staat().ronde.status, 'klaar');
  s.nu += 7 * 86400000; assert.equal(await s.v.tik(), 'gestart'); assert.match(s.starts[1].p, /Onderwerp 1 \(https/);
});
test('stemfout halverwege: na een herstart verder, ingesproken delen blijven', async function () {
  const s = opzet({ stemFout: 5 }); await s.v.tik(); s.v.afloop(s.starts[0].ref, { ok: true, inhoud: JSON.stringify(afl()) });
  assert.equal(await s.v.tik(), 'stemfout'); const n = s.stem; s.maak(); assert.equal(await s.v.tik(), 'gemeld');
  const alles = V.delenVan(V.keur(afl()).a).reduce(function (x, d) { return x + V.knip(d.tekst).length; }, 0);
  assert.ok(s.stem - n < alles, 'niet alles opnieuw'); assert.equal(s.berichten.length, 1);
});
test('afgekeurd: één nieuwe poging met de reden, dan één box-rij en geen bericht', async function () {
  const s = opzet(); await s.v.tik(); assert.equal(s.v.afloop(s.starts[0].ref, { ok: true, inhoud: '{}' }), 'afgekeurd');
  assert.equal(await s.v.tik(), 'gestart'); assert.match(s.starts[1].p, /Vorige poging\nDie werd geweigerd: intro/);
  s.v.afloop(s.starts[1].ref, { ok: false, inhoud: null }); assert.equal(await s.v.tik(), 'box'); assert.equal(await s.v.tik(), 'niets');
  assert.equal(s.box.length, 1); assert.equal(s.berichten.length, 0); assert.equal(s.starts.length, 2);
});
test('geen plek telt niet als poging; een weggevallen agent wel', async function () {
  const s = opzet({ ok: false }); await s.v.tik(); await s.v.tik(); await s.v.tik(); assert.equal(s.staat().ronde.pogingen, 0);
  s.ok = true; await s.v.tik(); assert.equal(s.staat().ronde.pogingen, 1); s.stand = null; s.nu += 16 * 60000; assert.equal(await s.v.tik(), 'weg'); assert.equal(await s.v.tik(), 'gestart'); assert.equal(s.staat().ronde.pogingen, 2);
});
test('kapotte staat: niets doen en niets overschrijven', async function () {
  const s = opzet(); fs.writeFileSync(path.join(s.dir, 'staat.json'), '{kapot'); assert.equal(await s.v.tik(), 'fout'); assert.equal(s.starts.length, 0); assert.equal(fs.readFileSync(path.join(s.dir, 'staat.json'), 'utf8'), '{kapot');
});
test('de Mediatheek leest de pagina', async function () {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'vpv-')), a = V.keur(afl()).a, d = path.join(vault, V.VAULT_MAP);
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(vault, '20_Prive/Mediatheek.md'), '# M\n\n## Vakpodcast\n\nUitleg.\n');
  fs.writeFileSync(path.join(d, V.naamVan('2026-12-30 proef') + '.md'), V.pagina('2026-12-30 proef', a, 600)); fs.writeFileSync(path.join(d, V.naamVan('2026-12-30 proef') + '.mp3'), 'mp3');
  const M = require('../mediatheek.js'), m = M.maak({ vault: vault }), f = m.lijst || m.overzicht || m.haal;
  assert.ok(f, Object.keys(m).join()); const u = await f.call(m), t = JSON.stringify(u);
  assert.match(t, /30 december: Proef: 'een' en twee/); assert.match(t, /Onderwerp 1; Onderwerp 2/); assert.doesNotMatch(t, /te_herstellen":\[\{/);
});
test('aanbod in de auto: niet vóór tien op een werkdag, hooguit drie keer, hervat bij het hoofdstuk, klaar na het slot', async function () {
  const s = opzet(); s.v.zetKlaar('2027-01-01', afl()); await s.v.tik();
  assert.equal(s.v.aanbodMag(true), null); const x = s.v.aanbodMag(false); assert.equal(x.id, '2027-01-01');
  s.v.aangeboden(x.id); assert.equal(s.v.aanbodMag(false), null);
  s.v.begonnen(x.id, 3); s.v.klaarMet(x.id, 3, 5000); assert.equal(s.v.laatste().voortgang, 2); assert.equal(s.v.laatste().gehoord, null);
  s.nu = Date.parse('2027-01-04T08:00:00Z'); assert.equal(s.v.aanbodMag(false), null);   // maandag 09:00
  s.nu = Date.parse('2027-01-04T15:00:00Z'); assert.ok(s.v.aanbodMag(false)); s.v.aangeboden(x.id); s.nu += 4 * 3600000; s.v.aangeboden(x.id); s.nu += 4 * 3600000 - 7 * 3600000 + 24 * 3600000; assert.equal(s.v.aanbodMag(false), null);
  s.v.begonnen(x.id, 6); s.v.klaarMet(x.id, 6, 10000); assert.equal(s.v.laatste().gehoord, null, 'slot meteen gestopt'); s.v.klaarMet(x.id, 6, 95000); assert.ok(s.v.laatste().gehoord); assert.equal(s.v.laatste().voortgang, 0);
});
test('gesproken vraag om de podcast', function () {
  ['Speel de podcast', 'Start de vakpodcast maar', 'ga verder met de podcast', 'Zet de podcast aan'].forEach(function (z) { assert.equal(V.vraag(z), 'verder', z); });
  assert.equal(V.vraag('speel de podcast opnieuw vanaf het begin'), 'begin');
  ['wat zei de podcast over statines', 'speel muziek', 'zoek een podcast over AI', 'vertel meer over het tweede stuk uit de podcast', 'stop de podcast'].forEach(function (z) { assert.equal(V.vraag(z), null, z); });
});
test('haken: een tel-item met podcast loopt langs de echte rijfuncties', async function () {
  const rij = [], tel = { rij: rij, audio: {}, delen: {}, soort: {}, plek: {} }, uit = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpd-')), leeg = function () {};
  const D = require('../server-delen/vakpodcast.js')({ podMap: path.join(__dirname, '..'), require: require, PORT: 1, SECRET: '', SERVER_ECHT: false, VAULT: dir, VV: leeg, appRolOk: async function () { return true; }, appSbRpc: leeg, autoGrondwet: leeg, berichtIntern: leeg,
    crypto: require('crypto'), fs: fs, http: require('http'), logError: function (n, e) { throw e; }, ovisBoxRij: leeg, path: path, rolPrimair: leeg, schrijfLog: leeg, serverPad: function () { return dir; }, serverProefDeel: leeg, spawn: leeg,
    telAudio: function () { return null; }, telAudit: leeg, telRij: function () { return rij; }, telRijBewaar: leeg, telSoort: function (t) { return t.soort; }, telStaat: tel, telStuur: function (r, st, j) { uit.push(j); }, telUit: function () { return false; }, telWek: leeg, uitrolWacht: leeg });
  fs.mkdirSync(path.join(dir, 'afleveringen', '2027-01-01'), { recursive: true }); for (let i = 1; i <= 6; i++) fs.writeFileSync(path.join(dir, 'afleveringen', '2027-01-01', 'deel-0' + i + '.mp3'), 'deel' + i);
  fs.writeFileSync(path.join(dir, 'staat.json'), JSON.stringify({ v: 1, afleveringen: [{ id: '2027-01-01', titel: 'T', status: 'klaar', klaar_op: new Date().toISOString(), duren: [10, 10, 10, 10, 10, 10], koppen: [], voortgang: 2, aanbod: [] }] }));
  const ow = { id: 'a', soort: 'onderweg' };
  assert.equal(D.podcastVraag({ _tel: {} }, { id: 'b', soort: 'tasker' }, 'speel de podcast'), false); assert.equal(D.podcastVraag({ _tel: {} }, ow, 'hoe laat is het'), false);
  assert.equal(D.podcastVraag({ _tel: {} }, ow, 'speel de podcast'), true); const x = rij[0];
  assert.equal(uit[0].id, x.id); assert.equal(x.soort, 'antwoord'); assert.equal(D.podcastDelen(x).length, 4); assert.equal(String(await D.podcastMp3(x, 1)), 'deel3'); assert.doesNotMatch(x.spreek, /\?$/);
  D.podcastBegonnen(x, 2); assert.equal(x.soort, 'zelf', 'nooit vanzelf opnieuw'); D.podcastGespeeld(x); assert.equal(D.vakpodcast.laatste().voortgang, 3);
  D.podcastVraag({ _tel: {} }, ow, 'speel de podcast vanaf het begin'); assert.equal(rij[1].podcast.van, 0); assert.ok(x.tot <= Date.now(), 'het vorige item vervalt');
});
test('de echte tel-delen: hoofdstukken als mp3, alleen aanbod met tik, stop onthoudt de plek', async function () {
  const log = [], x = { id: '0123456789abcdef', apparaat: 'a', soort: 'antwoord', podcast: { id: 'p', van: 1, n: 3 }, spreek: 'T.', tot: Date.now() + 1e6, uitgifte_t: 1 };
  const tel = { rij: [x], audio: {}, delen: {}, soort: {}, deelOpen: {}, polls: {} };
  const basis = { podMap: path.join(__dirname, '..'), require: require, telStaat: tel, telRij: function () { return tel.rij; }, telRijBewaar: function () {}, appStaat: { tellers: {} }, TEL_LEASE_MS: 1000, TEL_WACHT_MAX_S: 5, TEL_TTL_MS: 1, APP_VOORLEES_TEKST_MAX: 1, TEL_DELEN_MAX: 8,
    logError: function (n, e) { throw e; }, telWeiger: function (r, st, f) { r.status = st; r.fout = f; }, telStuur: function (r, st, j) { r.status = st; r.j = j; }, telWek: function () {}, telSoort: function () { return 'onderweg'; }, crypto: require('crypto'),
    podcastDelen: function (y) { return new Array(y.podcast.n).fill('x'); }, podcastMp3: async function (y, n) { return Buffer.from('mp3-' + (y.podcast.van + n)); }, podcastBegonnen: function (y, n) { log.push('begon ' + n); }, podcastGespeeld: function () { log.push('gespeeld'); }, telKostenRegel: function () {} };
  const P = function (extra) { return new Proxy(Object.assign({}, basis, extra), { get: function (o, k) { return k in o ? o[k] : undefined; } }); };
  const R = require('../server-delen/rij-beurt-item-schijf.js')(P()), D = require('../server-delen/onderweg-2bc.js')(P({ telDelen: R.telDelen, telAudio: R.telAudio }));
  const sleutel = process.env.GEMINI_API_KEY_AUTO; process.env.GEMINI_API_KEY_AUTO = 'toets';
  const haal = async function (n) { const r = { _tel: {}, on: function () {}, writeHead: function (st, k) { r.status = st; r.koppen = k; }, end: function (b) { r.b = String(b); } }; await D.telDeel({}, r, { id: 'a' }, x.id, n); return r; };
  const r = await haal(2); assert.equal(r.status, 200); assert.equal(r.koppen['Content-Type'], 'audio/mpeg'); assert.equal(r.b, 'mp3-3'); assert.equal((await haal(4)).status, 404);
  const g = { _tel: {} }; D.telGespeeld({}, g, { id: 'a' }, x.id); assert.equal(g.j.ok, true); assert.deepEqual(log, ['begon 2', 'gespeeld']);
  if (sleutel === undefined) delete process.env.GEMINI_API_KEY_AUTO; else process.env.GEMINI_API_KEY_AUTO = sleutel;
});
