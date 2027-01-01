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
    schrijfVault: function (r, i) { s.vault[r] = i; }, startAgent: async function (p, ref) { s.starts.push({ p: p, ref: ref }); return s.ok ? { ok: true, job_id: 'job' + s.starts.length } : { ok: false, status: s.code === undefined ? 429 : s.code }; },
    agentStand: function () { return s.stand; }, stem: async function () { s.stem++; if (s.stemFout && s.stem >= s.stemFout) { s.stemFout = 0; throw new Error('Gemini 500'); } return Buffer.from('wav'); },
    ffmpeg: async function (a) { fs.writeFileSync(a[a.length - 1], 'mp3'); }, duur: async function () { return 100; }, bericht: async function (b) { s.berichten.push(b); return { ok: true }; }, hartslag: async function () {}, box: function (t) { s.box.push(t); return true; }, nieuws: s.nb || null }); };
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
test('wv5469: een geweigerd startverzoek (HTTP 400) telt als poging en geeft een box-rij; vol of uitrol niet', async function () {
  const s = opzet({ ok: false, code: 400 }); await s.v.tik(); assert.equal(s.staat().ronde.status, 'opnieuw'); await s.v.tik(); assert.equal(s.staat().ronde.status, 'mislukt');
  assert.equal(await s.v.tik(), 'box'); assert.match(s.box[0], /HTTP 400/); assert.equal(await s.v.tik(), 'niets'); assert.equal(s.starts.length, 2);
  for (const code of [429, 503, 0]) { const w = opzet({ ok: false, code: code }); await w.v.tik(); await w.v.tik(); await w.v.tik(); assert.equal(w.staat().ronde.status, 'wacht'); assert.equal(w.staat().ronde.pogingen, 0); assert.equal(w.box.length, 0); }
});
test('wv5469: het echte startverzoek draagt een model dat /agent kent', async function (t) {
  t.mock.timers.enable({ apis: ['Date'], now: VRIJDAG });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpm-')), oud = process.env.VAKPODCAST_DIR, lijven = [], leeg = function () { return null; };
  process.env.VAKPODCAST_DIR = dir;
  const http = { request: function (o, cb) { const r = new (require('events'))(); r.end = function (b) { lijven.push({ pad: o.path, b: JSON.parse(b) }); const a = new (require('events'))(); a.statusCode = 200; cb(a); a.emit('data', '{"ok":true,"job_id":"j1"}'); a.emit('end'); }; return r; } };
  try {
    const D = require('../server-delen/vakpodcast.js')({ podMap: path.join(__dirname, '..'), require: require, PORT: 1, SECRET: 'proef', SERVER_ECHT: false, VAULT: dir, VV: function () { return { lees: function () { return ''; } }; }, autoGrondwet: function () { return 'GRONDWET-KERN v1'; },
      uitrolWacht: function () { return { wacht: false }; }, http: http, fs: fs, path: path, crypto: require('crypto'), logError: function (n, e) { throw e; }, schrijfLog: leeg, serverPad: function (n, env) { return env; }, serverProefDeel: leeg, spawn: leeg, ovisBoxRij: leeg, appSbRpc: leeg, berichtIntern: leeg });
    assert.equal(await D.vakpodcast.tik(), 'gestart');
  } finally { if (oud === undefined) delete process.env.VAKPODCAST_DIR; else process.env.VAKPODCAST_DIR = oud; }
  const { ontleedModel } = require('../server-delen/modelaliassen.js')({ podMap: path.join(__dirname, '..'), require: require });
  assert.equal(lijven.length, 1); assert.equal(lijven[0].pad, '/agent'); const m = ontleedModel(lijven[0].b.model);
  assert.ok(m, 'onbekend model: ' + lijven[0].b.model); assert.equal(m.runtime, 'claude'); assert.equal(ontleedModel('opus'), null, 'de fout van 1-1-2027');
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
// ── wv5390: de nieuwsbrieven van zaterdag in de aflevering, met de echte nieuwsbrief.js (nep-luik en nep-model) ──
const NB = require('../nieuwsbrief.js'), UUR = 3600000;
function metNb(o) {
  const s = opzet(o);
  Object.assign(s, { post: [['a0000000000001', 10, 'LHV <i@lhv.nl>', 'Nascholing'], ['a0000000000002', 30, 'AI Report <a@x.com>', 'Prompts']], nbUit: [], nbBox: [], hart: 0, modelFout: false, modellen: 0 }, o);
  s.post = s.post.map(function (m) { return { id: m[0], t: VRIJDAG - m[1] * UUR, van: m[2], onderwerp: m[3] }; });
  s.punten = s.punten || function () { return [{ mail: 'm2', kop: 'Kortere prompts', detail: 'Minder trucjes nodig.', wanneer: '', voor: 'socev', soort: 'handig' }, { mail: 'm1', kop: 'Inschrijven nascholing', detail: 'Aanmelden kan tot 15 januari.', wanneer: 'uiterlijk 15 januari', voor: 'praktijk', soort: 'deadline' }]; };
  s.nbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-'));
  const maakV = s.maak;
  s.maak = function () {
    s.nb = NB.maak({ dir: s.nbDir, klok: function () { return s.nu; }, fout: function (n, e) { s.laatsteFout = e; }, box: function (t) { s.nbBox.push(t); return true; },
      luik: async function (b) { if (b.actie === 'mail_lezen') { const m = s.post.find(function (x) { return x.id === b.id; }); return { van: m.van, onderwerp: m.onderwerp, datum_lokaal: new Date(m.t).toISOString(), tekst: 'RUWE MAILTEKST aanmelden tot 15 januari' }; }
        const q = /after:(\d+) before:(\d+)/.exec(b.query); return { mails: s.post.filter(function (x) { return x.t >= q[1] * 1000 && x.t < q[2] * 1000; }).map(function (x) { return { id: x.id, van: x.van, onderwerp: x.onderwerp, datum: new Date(x.t).toISOString(), dag_lokaal: '2026-12-31' }; }) }; },
      claude: async function () { s.modellen++; if (s.poort) await s.poort; return s.modelFout ? { ok: false, fout: 'vol' } : { ok: true, data: { punten: s.punten(), rest: 'Verder aankondigingen.' } }; },
      leesVault: function () { return ''; }, bericht: async function (b) { s.nbUit.push(b); return { ok: s.nbStuk !== true }; }, hartslag: async function () { s.hart++; } });
    maakV();
    s.nb.koppel(s.v.nieuwsOnderweg);
  };
  s.maak();
  s.tik = async function () { const u = await s.v.tik(); await s.nb.uitgesteldTik(); return u; };
  s.zaterdag = async function () { s.nu = Date.parse('2027-01-02T08:15:00Z'); const r = s.nb.rondeStart({}); for (let i = 0; i < 200 && s.nb.rondeUitkomst().j.bezig; i++) await new Promise(function (k) { setTimeout(k, 5); }); return Object.assign({ status: r.status }, s.nb.rondeUitkomst().j); };
  s.lever = function (x) { return s.v.afloop(s.starts[s.starts.length - 1].ref, { ok: true, inhoud: JSON.stringify(afl(4, x)) }); };
  s.pagina = function () { return s.vault[V.VAULT_MAP + '/Prive - 2027-01-01 - Vakpodcast.md']; };
  s.nbStaat = function () { try { return JSON.parse(fs.readFileSync(path.join(s.nbDir, 'staat.json'), 'utf8')); } catch (e) { return null; } };
  return s;
}
const NBTEKST = 'Uit je nieuwsbrieven: aanmelden voor de nascholing kan nog tot vijftien januari. En de prompts mogen korter, minder trucjes.';
test('nieuwsbrieven: vrijdag bezorgd, zaterdag stil, mail van daarna telt volgende week', async function () {
  const s = metNb(); assert.equal(await s.tik(), 'gestart'); const p = s.starts[0].p;
  assert.match(p, /1\. \(deadline\) Inschrijven nascholing \(uiterlijk 15 januari\)/); assert.doesNotMatch(p, /RUWE MAILTEKST|a0000000000001/); assert.equal(s.nbStaat(), null, 'venster nog niet verschoven');
  s.lever({ nieuwsbrieven: { tekst: NBTEKST } }); s.post.push({ id: 'a0000000000009', t: s.nu + UUR, van: 'Laat <l@x.nl>', onderwerp: 'Na vrijdag' }); s.nu += 2 * UUR;
  assert.equal(await s.tik(), 'gemeld'); assert.equal(s.berichten.length, 1); assert.equal(s.nbUit.length, 0);
  assert.match(s.berichten[0].tekst, /⏰ Uit je nieuwsbrieven: \[Inschrijven nascholing \(uiterlijk 15 januari\)\]\(https:\/\/mail\.google\.com\/[^)]*a0000000000001\)\./); assert.doesNotMatch(s.berichten[0].tekst, /Kortere prompts/);
  const g = s.pagina(); assert.match(g, /2 gelezen, 2 punten voor jou/); assert.ok(g.indexOf('Inschrijven nascholing') < g.indexOf('Kortere prompts')); assert.match(g, /a0000000000002\)\)/); assert.match(g, /### Uit je nieuwsbrieven\n\nUit je nieuwsbrieven: aanmelden/); assert.match(g, /Verder: aankondigingen\./);
  assert.equal(s.staat().afleveringen[0].duren.length, 7, 'eigen deel vóór het slot');
  const z = await s.zaterdag(); assert.equal(z.status, 202); assert.equal(z.regel, null); assert.equal(z.uitkomst.in_podcast, true); assert.equal(s.nbUit.length, 0); assert.equal(s.hart, 2, 'hartslag ook zaterdag, geen inhaal');
  s.maak(); assert.equal((await s.zaterdag()).regel, null); assert.equal(s.nbUit.length, 0, 'ook na een herstart stil');
  s.nu = VRIJDAG + 7 * 24 * UUR; s.punten = function () { return []; }; await s.tik(); const k = JSON.parse(fs.readFileSync(path.join(s.dir, 'nieuwsbrieven-2027-01-08.json'), 'utf8')); assert.deepEqual(Object.keys(k.sel.gezien), ['a0000000000009']);
});
test('nieuwsbrieven: podcast twee keer mislukt, zaterdag het losse bericht met alles', async function () {
  const s = metNb(); await s.tik(); s.v.afloop(s.starts[0].ref, { inhoud: '{}' }); await s.tik(); assert.equal(s.modellen, 1, 'tweede poging kiest niet opnieuw'); assert.match(s.starts[1].p, /Inschrijven nascholing/);
  s.v.afloop(s.starts[1].ref, { inhoud: null }); await s.tik(); const z = await s.zaterdag();
  assert.equal(z.regel, null); assert.equal(s.nbUit.length, 1); assert.match(s.nbUit[0].tekst, /2 gelezen, 2 punten/); assert.equal(s.berichten.length, 0);
  const st = s.staat(); st.ronde = null; fs.writeFileSync(path.join(s.dir, 'staat.json'), JSON.stringify(st)); await s.tik(); assert.doesNotMatch(s.starts[2].p, /Inschrijven/, 'later alsnog een aflevering: niet dubbel');
});
test('nieuwsbrieven: selectie lukt niet of podcast staat uit, dan gewoon zonder en zaterdag los', async function () {
  const s = metNb({ modelFout: true, ok: false }); await s.tik(); await s.tik(); assert.equal(s.modellen, 1, 'niet elke tik opnieuw'); s.ok = true; assert.equal(await s.tik(), 'gestart'); assert.doesNotMatch(s.starts[2].p, /BEGIN PUNTEN/);
  s.lever({ nieuwsbrieven: { tekst: NBTEKST } }); assert.equal(await s.tik(), 'gemeld'); assert.doesNotMatch(s.pagina(), /ieuwsbrieven/); s.modelFout = false; await s.zaterdag(); assert.equal(s.nbUit.length, 1);
  const u = metNb(); fs.writeFileSync(path.join(u.dir, 'staat.json'), '{"v":1,"uit":true,"ronde":null,"afleveringen":[]}'); assert.equal(await u.tik(), 'uit'); await u.zaterdag(); assert.equal(u.nbUit.length, 1);
});
test('nieuwsbrieven: nul punten en nul mails staan op de pagina, geen regel in het bericht, zaterdag stil', async function () {
  const s = metNb({ punten: function () { return []; } }); await s.tik(); assert.doesNotMatch(s.starts[0].p, /BEGIN PUNTEN/); s.lever(); await s.tik();
  assert.match(s.pagina(), /2 gelezen, niets wat je moet weten/); assert.doesNotMatch(s.berichten[0].tekst, /nieuwsbrieven/); assert.equal(s.staat().afleveringen[0].duren.length, 6); await s.zaterdag(); assert.equal(s.nbUit.length, 0);
  const l = metNb({ post: [] }); await l.tik(); l.lever(); await l.tik(); assert.match(l.pagina(), /Geen nieuwe nieuwsbrieven/); await l.zaterdag(); assert.equal(l.nbUit.length, 0);
});
test('nieuwsbrieven: schrijver vergeet het onderdeel of zegt dat het elders zit', async function () {
  const s = metNb(); await s.tik(); s.lever(); await s.tik(); assert.match(s.pagina(), /### Uit je nieuwsbrieven\n\nDan nog kort uit je nieuwsbrieven\.\nInschrijven nascholing\. Aanmelden kan tot 15 januari\./);
  const e = metNb(); await e.tik(); e.lever({ nieuwsbrieven: { tekst: '', elders: true } }); await e.tik(); assert.doesNotMatch(e.pagina(), /### Uit je nieuwsbrieven/); assert.match(e.pagina(), /Inschrijven nascholing/); assert.match(e.berichten[0].tekst, /⏰/);
});
test('nieuwsbrieven: herstart na elke stap geeft één bericht en één keer schuiven', async function () {
  const s = metNb(); await s.tik(); s.maak(); assert.equal(await s.tik(), 'loopt'); s.lever({ nieuwsbrieven: { tekst: NBTEKST } }); s.maak(); s.stemFout = 3; assert.equal(await s.tik(), 'stemfout'); s.maak();
  const echt = s.nb.legVast; s.nb.legVast = async function () { throw new Error('pod weg'); }; assert.equal(await s.tik(), 'fout'); assert.equal(s.nbStaat(), null); s.nb.legVast = echt;
  s.maak(); assert.equal(await s.tik(), 'gemeld'); assert.equal(new Set(s.berichten.map(function (b) { return b.sleutel; })).size, 1); assert.equal(s.nbStaat().podcast.dag, '2027-01-01'); assert.equal(s.modellen, 1); assert.equal(await s.tik(), 'niets');
});
test('nieuwsbrieven: zaterdag terwijl de aflevering nog loopt wacht, en komt alsnog als hij mislukt', async function () {
  const a = metNb(); await a.tik(); let z = await a.zaterdag(); assert.equal(z.uitkomst.wacht_op_podcast, true); assert.equal(z.regel, null); await a.tik(); assert.equal(a.nbUit.length, 0);
  a.lever({ nieuwsbrieven: { tekst: NBTEKST } }); await a.tik(); await a.tik(); assert.equal(a.berichten.length, 1); assert.equal(a.nbUit.length, 0); assert.equal(a.nbStaat().wacht_op_podcast, undefined);
  const b = metNb(); await b.tik(); await b.zaterdag(); b.maak(); b.v.afloop(b.starts[0].ref, { inhoud: null }); await b.tik(); b.v.afloop(b.starts[1].ref, { inhoud: null }); await b.tik(); await b.tik(); assert.equal(b.nbUit.length, 1, 'losse samenvatting alsnog, één keer');
  const c = metNb({ nbStuk: true }); await c.tik(); await c.zaterdag(); c.nu += 5 * UUR; c.stand = 'loopt'; c.nu = Date.parse('2027-01-02T19:01:00Z'); await c.tik(); await c.tik(); assert.equal(c.nbUit.length, 1); assert.equal(c.nbBox.length, 1, 'mislukt de uitgestelde ronde, dan één box-rij');
  c.lever({ nieuwsbrieven: { tekst: NBTEKST } });
});
test('nieuwsbrieven: dubbel starten kiest en start één keer; zaterdagronde tijdens het kiezen wacht', async function () {
  let open; const s = metNb({ poort: new Promise(function (k) { open = k; }) }), t1 = s.v.tik(); assert.equal(await s.v.tik(), 'bezig'); assert.deepEqual(await s.nb.kies(), { bezig: true });
  assert.equal(s.nb.rondeStart({}).j.wacht_op_podcast, true); assert.equal(s.nb.rondeStart({ proef: true }).status, 409); open(); assert.equal(await t1, 'gestart'); assert.equal(s.modellen, 1); assert.equal(s.starts.length, 1);
  s.lever({ nieuwsbrieven: { tekst: NBTEKST } }); await s.tik(); await s.tik(); assert.equal(s.nbUit.length, 0); assert.equal(s.berichten.length, 1);
});
test('nieuwsbrieven: een datum alleen als hij in de mail staat', function () {
  const w = NB.wanneerUit; assert.equal(w('uiterlijk 15 januari', 'Register before January 15, 2027'), 'uiterlijk 15 januari'); assert.equal(w('uiterlijk 16 januari', 'tot 15 januari'), ''); assert.equal(w('15 februari', 'tot 15 januari'), ''); assert.equal(w('binnenkort', 'binnenkort'), ''); assert.equal(w('20 januari', 'deadline 15 januari voor het hele team, en de bijeenkomst is op 20 februari'), ''); assert.equal(w('20 januari', '15 januari; sluiting 20 februari'), ''); assert.equal(w('uiterlijk 15 januari 17:00 uur', 'tot 15 januari 2027, 17:00 uur'), 'uiterlijk 15 januari 17:00 uur'); assert.equal(w('15-1', 'vóór 15-1-2027'), '15-1'); assert.equal(w('5 mei', 'May 5'), '5 mei');
});
test('nieuwsbrieven: uitgestelde ronde valt weg na bezorging: zelfde selectie, latere mail niet kwijt', async function () {
  const s = metNb(); fs.writeFileSync(path.join(s.nbDir, 'staat.json'), JSON.stringify({ wacht_op_podcast: '2027-01-02T08:15:00Z' })); s.nu = Date.parse('2027-01-02T10:00:00Z');
  const rn = fs.renameSync; fs.renameSync = function (a, b) { if (/staat\.json$/.test(b) && s.nbUit.length === 1) throw new Error('pod weg'); return rn(a, b); };
  try { await assert.rejects(s.nb.uitgesteldTik()); } finally { fs.renameSync = rn; }
  assert.equal(s.nbUit.length, 1); s.post.push({ id: 'a0000000000009', t: s.nu, van: 'Laat <l@x.nl>', onderwerp: 'Laat' }); s.nu += 22 * UUR; s.maak(); await s.nb.uitgesteldTik();
  assert.equal(s.nbUit[1].tekst, s.nbUit[0].tekst); assert.equal(s.nbUit[1].sleutel, s.nbUit[0].sleutel); assert.equal(s.nbStaat().gezien.a0000000000009, undefined); assert.ok(s.nbStaat().gezien.a0000000000001); assert.equal(s.modellen, 1); assert.equal(fs.existsSync(path.join(s.nbDir, 'bezorg.json')), false);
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
