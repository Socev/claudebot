'use strict';
// wv5391: eerdere berichten van vandaag terugluisteren (tel-terug.js) en de plek in de podcast (vakpodcast.js). Geen pod, geen stem.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const T = require('../tel-terug.js'), V = require('../vakpodcast.js');
function wav(s, rate, staart) {
  const r = rate || 24000, pcm = Buffer.alloc(Math.round(s * r) * 2, 1), k = Buffer.alloc(44);
  k.write('RIFF', 0); k.writeUInt32LE(36 + pcm.length, 4); k.write('WAVEfmt ', 8); k.writeUInt32LE(16, 16); k.writeUInt16LE(1, 20); k.writeUInt16LE(1, 22); k.writeUInt32LE(r, 24); k.writeUInt32LE(r * 2, 28); k.writeUInt16LE(2, 32); k.writeUInt16LE(16, 34); k.write('data', 36); k.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([k, pcm, Buffer.from(staart || '')]);
}
const A = 'a'.repeat(16), B = 'b'.repeat(16);
function opzet(pod) {
  const s = { nu: Date.parse('2026-12-30T11:00:00Z'), stem: [], fouten: [], dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tt-')) };
  s.maak = function () { s.t = T.maak({ dir: s.dir, nu: () => s.nu, dag: (ms) => new Date(ms + 3600000).toISOString().slice(0, 10), klok: (ms) => new Date(ms + 3600000).toISOString().slice(11, 16),
    stem: async (t) => { s.stem.push(t); return wav(2); }, fout: (e) => s.fouten.push(e), podcast: pod || null }); };
  s.maak(); return s;
}
test('een antwoord: in de lijst met tijd en duur, als één bestand, ook na een herstart', async function () {
  const s = opzet(); s.t.merk(A, 1, wav(1, 24000, 'C2PA-staart'), ['Goedemorgen. Er is nieuws.', 'En dit ook.']); s.t.merk(A, 2, wav(3), ['Goedemorgen. Er is nieuws.', 'En dit ook.']);
  s.maak(); const l = s.t.lijst(); assert.equal(l.length, 1); assert.equal(l[0].kop, 'Goedemorgen'); assert.equal(l[0].tijd, '12:00'); assert.equal(l[0].duur_s, 4);
  const a = await s.t.audio(A); assert.equal(a.soort, 'audio/wav'); assert.equal(T.wavDuur(a.buf), 4.25); assert.equal(s.stem.length, 0); assert.equal(s.fouten.length, 0);
});
test('gestopt na deel 1: de rest wordt pas bij terugluisteren ingesproken, één keer', async function () {
  const s = opzet(); s.t.merk(A, 1, wav(1), ['Een.', 'Twee.', 'Drie.']);
  const [a, b] = await Promise.all([s.t.audio(A), s.t.audio(A)]); assert.equal(T.wavDuur(a.buf), 5.5); assert.equal(b, a); await s.t.audio(A); assert.deepEqual(s.stem, ['Twee.', 'Drie.']);
});
test('nieuwste eerst; de volgende dag leeg, ook op schijf', function () {
  const s = opzet(); s.t.merk(A, 1, wav(1), ['Een.']); s.nu += 60000; s.t.merk(B, 1, wav(1), ['Twee.']);
  assert.deepEqual(s.t.lijst().map((x) => x.id), [B, A]); s.nu += 86400000; assert.equal(s.t.lijst().length, 0); assert.deepEqual(fs.readdirSync(s.dir), ['stand.json']);
});
test('plek onthouden, uitgeluisterd = weer vooraan, onbekend stuk', function () {
  const s = opzet(); s.t.merk(A, 1, wav(40), ['Een.']); assert.equal(s.t.plek(A, 20, false), true); assert.equal(s.t.lijst()[0].plek_s, 20); assert.equal(s.t.lijst()[0].plek_t, s.nu);
  s.t.plek(A, 40, true); assert.equal(s.t.lijst()[0].plek_s, 0); assert.equal(s.t.plek(B, 1, false), false);
});
test('kop: op een woordgrens afgekapt', function () { const k = T.kopVan('Dit is een heel lange eerste zin die nergens ophoudt en dus moet worden afgekapt ergens.'); assert.ok(k.length <= 61 && /…$/.test(k), k); });
function podcast(over) {
  const s = { nu: Date.parse('2026-12-30T12:00:00Z'), dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tp-')) }, id = '2026-12-30 proef', d = path.join(s.dir, 'afleveringen', id);
  fs.mkdirSync(d, { recursive: true }); for (let i = 1; i <= 4; i++) fs.writeFileSync(path.join(d, 'deel-0' + i + '.mp3'), 'mp3' + i);
  fs.writeFileSync(path.join(s.dir, 'staat.json'), JSON.stringify({ v: 1, ronde: null, afleveringen: [Object.assign({ id: id, titel: 'Proef', status: 'klaar', koppen: ['Een', 'Twee'], voortgang: 2, aanbod: [], gehoord: null, klaar_op: '2026-12-30T09:00:00Z', duur: 200, duren: [20, 60, 80, 40], bericht: true }, over)] }));
  s.v = V.maak({ dir: s.dir, nu: () => s.nu, klok: () => s.nu, fout: () => {} }); s.staat = () => s.v.laatste(); return s;
}
test('podcast: bovenaan tot hij uit is, begint bij het hoofdstuk van de oude Onderweg, één geluid', async function () {
  const p = podcast(), s = opzet(p.v.terug); s.t.merk(A, 1, wav(1), ['Een.']);
  const x = s.t.lijst()[0]; assert.equal(x.soort, 'podcast'); assert.equal(x.plek_s, 80); assert.equal(x.duur_s, 200); assert.equal(x.tijd, '30 december'); assert.deepEqual(x.stukken.map((y) => y.kop + y.s), ['Opening0', 'Een20', 'Twee80', 'Slot160']);
  assert.equal((await s.t.audio(x.id)).buf.toString(), 'mp31mp32mp33mp34');
});
test('podcast: plek in seconden stuurt het hoofdstuk en het aanbod van de volgende rit; uit = gehoord', function () {
  const p = podcast(), s = opzet(p.v.terug), id = s.t.lijst()[0].id;
  s.t.plek(id, 165, false); assert.equal(p.staat().voortgang, 3); assert.equal(p.v.plekVan(p.staat()), 165); s.t.plek(id, 19, false); assert.equal(p.staat().voortgang, 0); assert.equal(p.staat().gehoord, null);
  s.t.plek(id, 193, false); assert.ok(p.staat().gehoord); assert.equal(p.staat().plek_s, 0); assert.equal(s.t.lijst()[0].gehoord, 'ja'); p.nu += 86400000; assert.equal(p.v.terug.stuk(), null);
  p.v.gevraagd('2026-12-30 proef'); assert.equal(p.v.terug.stuk().plek_s, 0, 'gisteren uit, vandaag gevraagd');
});
test('podcast: niet uitgeluisterd blijft een week', function () { const p = podcast(); p.nu += 6 * 86400000; assert.ok(p.v.terug.stuk()); p.nu += 2 * 86400000; assert.equal(p.v.terug.stuk(), null); });
test('de routes: alleen Onderweg, lijst, geluid, plek; antwoorden en geen aanbod of fout in de lijst', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-')), p = podcast(), uit = [];
  const D = require('../server-delen/tel-terug.js')({ podMap: path.join(__dirname, '..'), require, TEL_DELEN_PER_DAG: 9, appRolOk: async () => true, appStaat: { tellers: {} }, appTeller: () => true, appYmd: (ms) => new Date(ms).toISOString().slice(0, 10), fs, logError: (n, e) => { throw e; }, path,
    serverPad: () => dir, serverProefDeel: () => dir, telSoort: (t) => t.soort, telStaat: { soort: { T1: 'onderweg', T2: 'tasker' } }, telStuur: (r, st, j) => uit.push([st, j]), telWeiger: (r, st, f) => uit.push([st, f]), vakpodcast: p.v, appGeminiStem: async () => wav(1) });
  const O = { id: 'T1', soort: 'onderweg' }, vraag = async (s, t) => { const r = { _tel: {}, writeHead: (st, k) => uit.push([st, k['Content-Type']]), end: (b) => uit.push(b.length) }; uit.length = 0; await D.telTerugRoute({}, r, t || O, new URLSearchParams(s)); return uit; };
  const x = (o) => Object.assign({ id: A, apparaat: 'T1', soort: 'antwoord' }, o);
  [{ podcast: {} }, { ochtend: 1 }, { rit_ronde: 1 }, { soort: 'fout' }, { apparaat: 'T2' }].forEach((o) => D.telTerugMerk(x(o), 1, wav(1), ['Nee.']));
  D.telTerugMerk(x({ id: B }), 1, wav(1), ['Ja hoor.', 'Tweede.']);
  let u = await vraag('lijst=terug'); assert.deepEqual(u[0][1].terug.map((y) => y.kop), ['Vakpodcast: Proef', 'Ja hoor']); const pid = u[0][1].terug[0].id;
  u = await vraag('lijst=terugaudio&id=' + B); assert.deepEqual(u[0], [200, 'audio/wav']);
  u = await vraag('lijst=terugaudio&id=' + pid); assert.deepEqual(u, [[200, 'audio/mpeg'], 16]);
  assert.equal((await vraag('lijst=terugplek&id=' + pid + '&s=90'))[0][0], 200); assert.equal(p.staat().plek_s, 90);
  assert.equal((await vraag('lijst=terugplek&id=' + pid + '&s=-1'))[0][0], 400); assert.equal((await vraag('lijst=terugaudio&id=../x'))[0][0], 400); assert.equal((await vraag('lijst=terugaudio&id=' + A))[0][0], 404);
  assert.equal((await vraag('lijst=terug', { id: 'T2', soort: 'tasker' }))[0][0], 404);
});
