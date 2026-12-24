'use strict';
// wv5074: MemoryLane, Het huis (memorylane-huis.js + .py): alle omslagen op één plaat, dieptekaart per foto. Nep-Immich, verzonnen ids en
// gekleurde vlakken als foto; raakt /opt/data niet. Aanroep: node --test test/memorylane-huis.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const ROOT = path.join(__dirname, '..');
const H = require(path.join(ROOT, 'memorylane-huis.js'));
const MF = require(path.join(ROOT, 'memorylane-fotos.js'));

const hid = (n) => 'h' + String(n).padStart(16, '0');
const RIFF = Buffer.from('RIFF0000WEBPverzonnen');
const rust = (ms) => new Promise((r) => setTimeout(r, ms));
function opzet(over) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wv5074-')), 'wereld');
  const st = { dir, lijst: Array.from({ length: 9 }, (_, i) => ({ hid: hid(i + 1), asset: crypto.randomUUID() })), klok: Date.parse('2026-12-24T12:00:00Z'), gehaald: 0, tegelijk: 0, piek: 0,
    gebouwd: 0, weg: new Set(), uit: false, album: () => true, fouten: [], mag: true };
  const o = Object.assign({ dir, nu: () => st.klok, mag: () => st.mag, omslagen: async () => st.lijst.slice(), fout: (l, e) => st.fouten.push(l + ' ' + e.message),
    miniatuur: async (id) => {
      st.tegelijk++; st.piek = Math.max(st.piek, st.tegelijk); st.gehaald++; await rust(3); st.tegelijk--;
      if (st.uit) throw Object.assign(new Error('immich: niet bereikbaar'), { code: 'NET' });
      if (st.weg.has(id)) throw Object.assign(new Error('immich: HTTP 404'), { code: 'HTTP', status: 404 });
      return { data: Buffer.from(id) };
    },
    inAlbum: async (h, id) => st.album(h, id),
    stapel: async (l) => { st.gebouwd++; await rust(5); return { breed: 100, hoog: 50, q: 72, vakken: l.map((_, i) => [i * 10, 0, 8, 8]), data: RIFF }; } }, over || {});
  return { st, m: H.maak(o), o };
}

test('eerste keer: 503 met bezig en het maken start; daarna de plaat, met hooguit 4 miniaturen tegelijk', async () => {
  const { st, m } = opzet();
  const u = m.plaat({});
  assert.strictEqual(u.status, 503); assert.strictEqual(u.body.bezig, true); assert.strictEqual(u.body.ok, false);
  assert.strictEqual(await m.tik(), 'gemaakt');
  const p = m.plaat({});
  assert.strictEqual(p.status, 200); assert.strictEqual(p.body.mime, 'image/webp'); assert.strictEqual(p.body.data, RIFF.toString('base64'));
  assert.deepStrictEqual([p.body.breed, p.body.hoog], [100, 50]); assert.deepStrictEqual(Object.keys(p.body.vakken).sort(), st.lijst.map((x) => x.hid));
  assert.ok(p.body.versie); assert.ok(st.piek <= 4, 'tegelijk ' + st.piek); assert.strictEqual(st.gehaald, 9);
  assert.strictEqual(fs.statSync(path.join(st.dir, 'plaat.json')).mode & 0o777, 0o600);
});

test('geen dubbele bouw: gelijktijdige vragen en tikken geven één ronde; zelfde vingerafdruk (ook andere volgorde, ook na herstart) = niets', async () => {
  const { st, m, o } = opzet();
  m.plaat({}); m.plaat({}); await Promise.all([m.tik(), m.tik(), m.tik()]);
  assert.strictEqual(st.gebouwd, 1);
  st.lijst.reverse();
  assert.strictEqual(await m.tik(), 'gelijk');
  assert.strictEqual(await H.maak(o).tik(), 'gelijk');
  assert.strictEqual(st.gebouwd, 1); assert.strictEqual(st.gehaald, 9);
});

test('een andere omslag: tijdens het maken blijft de oude plaat komen, daarna een nieuwe versie en het oude bestand is weg', async () => {
  const { st, m } = opzet();
  await m.tik(); const oud = m.plaat({}).body.versie;
  st.lijst[2] = { hid: st.lijst[2].hid, asset: crypto.randomUUID() };
  const t = m.tik(); await rust(1);
  assert.strictEqual(m.plaat({}).body.versie, oud);
  assert.strictEqual(await t, 'gemaakt');
  assert.notStrictEqual(m.plaat({}).body.versie, oud);
  assert.strictEqual(fs.readdirSync(st.dir).filter((n) => n.endsWith('.webp')).length, 1);
});

test('gat: een miniatuur die Immich niet heeft staat niet in vakken, de rest wel; na 6 uur nog een keer geprobeerd', async () => {
  const { st, m } = opzet();
  st.weg.add(st.lijst[4].asset);
  assert.strictEqual(await m.tik(), 'gemaakt');
  const v = m.plaat({}).body.vakken;
  assert.strictEqual(v[st.lijst[4].hid], undefined); assert.strictEqual(Object.keys(v).length, 8);
  assert.deepStrictEqual(v[st.lijst[5].hid], [40, 0, 8, 8], 'vakken schuiven niet een plek op');
  assert.strictEqual(m.info().plaat.gaten, 1);
  assert.strictEqual(await m.tik(), 'gelijk');
  st.weg.clear(); st.klok += 6 * 3600000;
  assert.strictEqual(await m.tik(), 'gemaakt'); assert.strictEqual(Object.keys(m.plaat({}).body.vakken).length, 9);
});

test('Immich weg: de goede plaat blijft, 10 minuten wachten, dan opnieuw; een lege lijst vervangt nooit iets', async () => {
  const { st, m } = opzet();
  await m.tik(); const oud = m.plaat({}).body.versie;
  st.uit = true; const bewaard = st.lijst; st.lijst = st.lijst.slice(1);
  assert.strictEqual(await m.tik(), 'mislukt'); assert.strictEqual(m.plaat({}).body.versie, oud); assert.strictEqual(st.fouten.length, 1);
  st.uit = false; assert.strictEqual(await m.tik(), 'wacht');
  st.klok += 10 * 60000; st.lijst = []; assert.strictEqual(await m.tik(), 'leeg'); assert.strictEqual(m.plaat({}).body.versie, oud);
  st.lijst = bewaard.slice(1); assert.strictEqual(await m.tik(), 'gemaakt');
});

test('geen goede plaat en Immich weg: 503 zonder bezig; een pod zonder schrijfrol begint niet', async () => {
  const { st, m } = opzet(); st.uit = true; await m.tik();
  assert.strictEqual(m.plaat({}).body.bezig, false);
  const b = opzet(); b.st.mag = false;
  assert.strictEqual(b.m.plaat({}).status, 503); assert.strictEqual(await b.m.tik(), 'wacht'); assert.strictEqual(b.st.gehaald, 0);
});

test('plaat.json zonder beeldbestand: geen fout, wel opnieuw maken', async () => {
  const { st, m, o } = opzet(); await m.tik();
  for (const n of fs.readdirSync(st.dir)) if (n.endsWith('.webp')) fs.unlinkSync(path.join(st.dir, n));
  const m2 = H.maak(o); assert.strictEqual(m2.plaat({}).status, 503); assert.strictEqual(await m2.tik(), 'gemaakt'); assert.strictEqual(m2.plaat({}).status, 200);
});

test('toonmodus: plaat en ruimte 404, er wordt niets gemaakt; de poort in server.js laat beide routes daar niet door', async () => {
  const { st, m } = opzet();
  assert.strictEqual(m.plaat({ toon: true }).status, 404); assert.strictEqual((await m.ruimte(st.lijst[0].hid, { toon: true })).status, 404); assert.strictEqual(st.gehaald, 0);
  const s = require('./server-bron.js').plat();
  const regels = /const ML_TOON_ROUTES = (\[[\s\S]*?\]);/.exec(s); assert.ok(regels);
  const R = new Function('return ' + regels[1])();
  for (const r of ['GET /app/memorylane/huis/plaat', 'GET /app/memorylane/h/' + hid(1) + '/ruimte']) assert.ok(!R.some((x) => x.test(r)), r);
  assert.ok(/mlHuis\.ruimte\(m\[1\], t\)/.test(s) && /const t = \{ toon: mlToonAan\(a\.id\) \}; return m \? /.test(s), 'server.js geeft de toonmodus door');
});

test('ruimte: alleen als de foto nog in het album zit; geen, kapot of te grote stap = null; Immich weg = 503', async () => {
  const { st, m } = opzet(); const h = st.lijst[0].hid, asset = st.lijst[0].asset, r = path.join(st.dir, 'ruimte');
  assert.deepStrictEqual((await m.ruimte(h, {})).body, { ok: true, ruimte: null });
  fs.mkdirSync(r, { recursive: true }); fs.writeFileSync(path.join(r, h + '.webp'), RIFF);
  const zet = (j) => fs.writeFileSync(path.join(r, h + '.json'), typeof j === 'string' ? j : JSON.stringify(j));
  zet({ asset, stap: 0.02 });
  st.album = (hh, id) => hh === h && id === asset;
  assert.deepStrictEqual((await m.ruimte(h, {})).body.ruimte, { asset, mime: 'image/webp', data: RIFF.toString('base64'), stap: 0.02 });
  st.album = () => false; assert.strictEqual((await m.ruimte(h, {})).body.ruimte, null);
  st.album = () => { throw new Error('weg'); }; assert.strictEqual((await m.ruimte(h, {})).status, 503);
  st.album = () => true;
  for (const j of [{ asset, stap: 0.5 }, { asset, stap: 0 }, { asset: '../x', stap: 0.01 }, 'geen json']) { zet(j); assert.strictEqual((await m.ruimte(h, {})).body.ruimte, null); }
  assert.strictEqual((await m.ruimte('../../etc', {})).status, 404);
});

test('memorylane-fotos: gevelId en inAlbum — omslag zonder fotolijst, een uit het album gehaalde foto telt niet meer, een video niet', async () => {
  const a = crypto.randomUUID(), b = crypto.randomUUID(), v = crypto.randomUUID(), album = crypto.randomUUID(); let fotos = [{ id: a, beeld: true }, { id: b, beeld: true }, { id: v, beeld: false }], n = 0, klok = Date.now();
  const F = MF.maak({ db: new DatabaseSync(':memory:'), nu: () => klok, immich: { basis: 'https://verzonnen.invalid', albumFotos: async () => { n++; return fotos; } } });
  F._db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, omslag, gemaakt_op, gezien_op) VALUES (?, 'x', ?, 'actief', 3, ?, '', '')").run(hid(1), album, a);
  assert.strictEqual(await F.gevelId(hid(1)), a); assert.strictEqual(await F.inAlbum(hid(1), a), true); assert.strictEqual(n, 0, 'geen fotolijst nodig');
  assert.strictEqual(await F.inAlbum(hid(1), b), true); assert.strictEqual(await F.inAlbum(hid(1), v), false); assert.strictEqual(await F.inAlbum(hid(1), crypto.randomUUID()), false); assert.strictEqual(await F.inAlbum(hid(2), a), false);
  F._db.prepare('UPDATE ml_album SET gevel = ?').run(b); assert.strictEqual(await F.gevelId(hid(1)), b);
  fotos = [{ id: a, beeld: true }]; klok += 11 * 60000;
  assert.strictEqual(await F.inAlbum(hid(1), b), false); assert.strictEqual(await F.gevelId(hid(1)), a, 'gekozen gevel uit het album: de omslag');
});

const pil = spawnSync('python3', ['-I', '-c', 'from PIL import Image, features; import sys; sys.exit(0 if features.check("webp") else 1)']).status === 0;
test('echte plaat (Pillow): elk vak heeft de goede kleur, ook aan de rand; onleesbaar = null; onder de grens', { skip: pil ? false : 'geen Pillow op deze machine' }, async () => {
  const kleuren = [[220, 30, 30], [30, 200, 40], [30, 40, 220], [230, 220, 30], [200, 40, 200]], maten = [[250, 167], [167, 250], [251, 251], [60, 33], [250, 90]];
  const beeld = (k, m) => spawnSync('python3', ['-I', '-c', 'import sys\nfrom PIL import Image\na=list(map(int,sys.argv[1:]))\nImage.new("RGB",(a[3],a[4]),tuple(a[:3])).save(sys.stdout.buffer,"PNG")', ...k.concat(m).map(String)]).stdout;
  const l = kleuren.map((k, i) => beeld(k, maten[i])); l.splice(2, 0, Buffer.from('geen beeld'));
  const r = await H.plaatPy(l);
  assert.strictEqual(r.vakken[2], null); const v = r.vakken.filter(Boolean);
  assert.deepStrictEqual(v.map((x) => Math.max(x[2], x[3])), [128, 128, 128, 60, 128]);
  for (const [x, y, b, h] of v) assert.ok(x >= 2 && y >= 2 && x + b + 2 <= r.breed && y + h + 2 <= r.hoog);
  // de hoeken van het vak én 1 punt erbuiten hebben de kleur van de foto zelf
  const punten = v.flatMap(([x, y, b, h]) => [[x, y], [x + b - 1, y + h - 1], [x - 1, y - 1], [x + b, y + h], [x + (b >> 1), y + (h >> 1)]]);
  const u = JSON.parse(spawnSync('python3', ['-I', '-c', 'import sys,io,json\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\nprint(json.dumps([im.size]+[im.getpixel(tuple(p)) for p in json.loads(sys.argv[1])]))', JSON.stringify(punten)], { input: r.data }).stdout);
  assert.deepStrictEqual(u[0], [r.breed, r.hoog]);
  u.slice(1).forEach((p, i) => { const k = kleuren[Math.floor(i / 5)]; assert.ok(p.every((c, j) => Math.abs(c - k[j]) <= 14), 'punt ' + i + ': ' + p + ' hoort ' + k); });
  await assert.rejects(H.plaatPy([Buffer.from('niets')]), /mislukte/);
  await assert.rejects(H.plaatPy(l, { max: 50 }), /mislukte/, 'past nooit onder de grens');
});

test('server.js: de twee routes komen bij het huis uit (knipsel van appMemorylane), met de toonmodus van dit apparaat', async () => {
  const s = require('./server-bron.js').plat(), a = s.indexOf('async function appMemorylane('), b = s.indexOf('// ── einde MemoryLane delen ──', a); assert.ok(a > 0 && b > a);
  const roep = [], nep = { plaat: (t) => { roep.push(['plaat', t.toon]); return { status: 200, body: { ok: true } }; }, ruimte: async (h, t) => { roep.push(['ruimte', h, t.toon]); return { status: 200, body: { ok: true, ruimte: null } }; } };
  const mk = (huis) => new Function('memorylaneDelen', 'mlHuis', 'mlToonAan', 'appTeller', 'appStuur', 'appWeiger', 'logError', s.slice(a, b) + '\nreturn appMemorylane;')({}, huis, (id) => id === 'toon', () => true, (res, st, o) => ({ st, o }), (res, st, f) => ({ st, f }), () => {});
  const f = mk(nep), gaan = (r, app, g) => (g || f)({}, { _app: {} }, { id: app || 'x' }, {}, r, {});
  assert.strictEqual((await gaan('GET /app/memorylane/huis/plaat')).st, 200);
  assert.deepStrictEqual((await gaan('GET /app/memorylane/h/' + hid(7) + '/ruimte', 'toon')).o, { ok: true, ruimte: null });
  assert.deepStrictEqual(roep, [['plaat', false], ['ruimte', hid(7), true]]);
  assert.strictEqual((await gaan('GET /app/memorylane/huis/plaat', 'x', mk(null))).st, 404);
});
