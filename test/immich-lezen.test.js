'use strict';
// wv4859: POST /smal/immich — Socev leest Davids foto's. Nep-Immich op 127.0.0.1 met verzonnen albums en beelden (geen echte foto's).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const immich = require('../immich.js');
const lezen = require('../immich-lezen.js');

const A1 = '11111111-1111-4111-8111-111111111111', A2 = '22222222-2222-4222-8222-222222222222', A3 = '33333333-3333-4333-8333-333333333333';
const F1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', F2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', F3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const P1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const verzoeken = [];

function item(id, lt, stad, land, extra) {
  return Object.assign({ id: id, type: 'IMAGE', localDateTime: lt, fileCreatedAt: lt, visibility: 'timeline', isFavorite: false, isTrashed: false,
    originalFileName: 'IMG_' + id.slice(0, 4) + '.jpg', originalPath: '/geheim/pad', ownerId: P1, exifInfo: { city: stad, country: land, description: '' } }, extra || {});
}
function server() {
  return new Promise(function (ok) {
    const s = http.createServer(function (req, res) {
      let b = '';
      req.on('data', function (c) { b += c; });
      req.on('end', function () {
        const url = new URL(req.url, 'http://x');
        const body = b ? JSON.parse(b) : undefined;
        verzoeken.push({ m: req.method, p: url.pathname, q: Object.fromEntries(url.searchParams), body: body });
        const json = function (st, j) { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
        if (req.method === 'GET' && url.pathname === '/api/albums') return json(200, [
          { id: A1, albumName: 'Zomervakantie 2024 - Testdorp', assetCount: 3, startDate: '2024-07-02T10:00:00.000Z', endDate: '2024-08-01T10:00:00.000Z', shared: false },
          { id: A2, albumName: 'Verjaardag Test', assetCount: 1, startDate: '2025-03-01T10:00:00.000Z', endDate: '2025-03-01T12:00:00.000Z', shared: true },
          { id: A3, albumName: 'Zomervakantie 2023 - Ander', assetCount: 0, startDate: null, endDate: null }]);
        if (req.method === 'GET' && url.pathname === '/api/timeline/buckets') return json(200, [{ timeBucket: '2024-07-01', count: 2 }, { timeBucket: '2024-08-01', count: 1 }]);
        if (req.method === 'GET' && url.pathname === '/api/timeline/bucket') {
          if (url.searchParams.get('timeBucket') === '2024-07-01') return json(200, { id: [F1, F2], isImage: [true, false], fileCreatedAt: ['2024-07-02T10:00:00Z', '2024-07-03T11:30:00Z'], localOffsetHours: [2, 2], city: ['Testdorp', null], duration: [null, '0:00:12.000'], isFavorite: [true, false], isTrashed: [false, false] });
          return json(200, { id: [F3], isImage: [true], fileCreatedAt: ['2024-08-01T09:00:00Z'], localOffsetHours: [2], city: [null], isTrashed: [false] });
        }
        if (req.method === 'GET' && url.pathname === '/api/search/person') return json(200, url.searchParams.get('name') === 'Testpersoon' ? [{ id: P1, name: 'Testpersoon' }, { id: 'kapot', name: 'x' }] : []);
        if (req.method === 'POST' && url.pathname === '/api/search/smart') return json(200, { assets: { items: [item(F1, '2024-07-02T12:00:00.000Z', 'Testdorp', 'Testland'), item(F2, '2023-01-01T08:00:00.000Z', null, null, { visibility: 'archive', type: 'VIDEO', duration: '0:00:12.000' })], total: 2, nextPage: '2' } });
        if (req.method === 'POST' && url.pathname === '/api/search/metadata') {
          if (body.city === 'Nergens') return json(200, { assets: { items: [], total: 0, nextPage: null } });
          return json(200, { assets: { items: [item(F3, '2024-08-01T11:00:00.000Z', 'Testdorp', 'Testland')], total: 1, nextPage: null } });
        }
        if (req.method === 'GET' && /\/thumbnail$/.test(url.pathname)) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(JPG); }
        json(404, { message: 'nee' });
      });
    });
    s.listen(0, '127.0.0.1', function () { ok(s); });
  });
}

let srv, io, im, l;
const jobs = { beurt_loopt1: { status: 'running' }, beurt_klaar1: { status: 'done' } };
test.before(async function () {
  srv = await server();
  io = fs.mkdtempSync(path.join(os.tmpdir(), 'immich-lezen-'));
  fs.mkdirSync(path.join(io, 'beurt_loopt1', 'out'), { recursive: true });
  fs.mkdirSync(path.join(io, 'beurt_klaar1'), { recursive: true });
  im = immich.maak({ basis: 'http://127.0.0.1:' + srv.address().port, sleutel: async function () { return 'nep-sleutel'; } });
  l = lezen.maak({ immich: im, io: io, jobs: jobs, basis: 'https://immich.test' });
});
test.after(function () { srv.close(); fs.rmSync(io, { recursive: true, force: true }); });

test('witte lijst: zoekvormen precies, al het andere geweigerd', function () {
  const w = immich.weiger;
  assert.strictEqual(w('POST', '/api/search/smart', {}, { query: 'strand', size: 25, withExif: true }), null);
  assert.strictEqual(w('POST', '/api/search/smart', {}, { query: 'strand', size: 25, personIds: [P1], takenAfter: '2024-01-01T00:00:00.000Z', city: 'X', page: 2 }), null);
  assert.strictEqual(w('POST', '/api/search/metadata', {}, { size: 25, order: 'desc', withExif: true, country: 'X' }), null);
  assert.strictEqual(w('GET', '/api/search/person', { name: 'Testpersoon' }), null);
  const nee = [
    ['POST', '/api/search/smart', {}, { query: 'x', size: 25, visibility: 'timeline' }],
    ['POST', '/api/search/smart', {}, { query: 'x', size: 25, withDeleted: true }],
    ['POST', '/api/search/smart', {}, { query: 'x', size: 51 }],
    ['POST', '/api/search/smart', {}, { query: '', size: 5 }],
    ['POST', '/api/search/smart', {}, { size: 5, city: 'X' }],
    ['POST', '/api/search/smart', { a: '1' }, { query: 'x', size: 5 }],
    ['POST', '/api/search/smart', {}, { query: 'x', size: 5, page: 21 }],
    ['POST', '/api/search/smart', {}, { query: 'x', size: 5, personIds: ['kapot'] }],
    ['POST', '/api/search/smart', {}, { query: 'x', size: 5, withExif: false }],
    ['POST', '/api/search/metadata', {}, { size: 5, order: 'desc' }],
    ['POST', '/api/search/metadata', {}, { size: 5, city: 'X', originalPath: '/x' }],
    ['POST', '/api/search/metadata', {}, { size: 5, city: 'X', albumIds: [A1] }],
    ['POST', '/api/search/metadata', {}, { size: 5, takenAfter: '2024-01-01' }],
    ['POST', '/api/search/explore', {}, { size: 5 }],
    ['GET', '/api/search/person', { name: 'a', withHidden: 'true' }],
    ['GET', '/api/search/person', {}],
    ['GET', '/api/people', {}],
    ['DELETE', '/api/search/smart', {}, undefined]];
  nee.forEach(function (x) { assert.notStrictEqual(w(x[0], x[1], x[2], x[3]), null, JSON.stringify(x)); });
});

test('albums: naam, aantal, periode, nieuwste eerst', async function () {
  const r = await l.actie({ opdracht: 'albums' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.aantal, 3);
  assert.deepStrictEqual(r.albums.map(function (a) { return a.id; }), [A2, A1, A3]);
  assert.deepStrictEqual(r.albums[1], { id: A1, naam: 'Zomervakantie 2024 - Testdorp', aantal: 3, van: '2024-07-02', tot: '2024-08-01', gedeeld: undefined });
  assert.strictEqual(r.albums[0].gedeeld, true);
});

test('album: op naam, per maand, keuzelijst bij meer treffers', async function () {
  const r = await l.actie({ opdracht: 'album', album: 'zomervakantie 2024 - testdorp' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.album.id, A1);
  assert.strictEqual(r.totaal, 3);
  assert.deepStrictEqual(r.maanden.map(function (m) { return [m.maand, m.aantal]; }), [['2024-07', 2], ['2024-08', 1]]);
  assert.deepStrictEqual(r.maanden[0].fotos[0], { id: F1, dag: '2024-07-02', tijd: '12:00', plaats: 'Testdorp', video: undefined, duur: undefined, fav: true });
  assert.strictEqual(r.maanden[0].fotos[1].video, true);
  assert.strictEqual(r.maanden[0].fotos[1].duur, 12);
  const k = await l.actie({ opdracht: 'album', album: 'Zomervakantie' });
  assert.strictEqual(k.ok, true);
  assert.strictEqual(k.keuze.length, 2);
  const id = await l.actie({ opdracht: 'album', album: A2 });
  assert.strictEqual(id.album.naam, 'Verjaardag Test');
  const g = await l.actie({ opdracht: 'album', album: 'bestaat niet' });
  assert.strictEqual(g.ok, false);
});

test('zoek: slim met tekst, geen filter op archief, link erbij', async function () {
  verzoeken.length = 0;
  const r = await l.actie({ opdracht: 'zoek', zoek: 'strand', van: '2023', tot: '2024-07', max: 10 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.soort, 'slim');
  const v = verzoeken.find(function (x) { return x.p === '/api/search/smart'; });
  assert.deepStrictEqual(v.body, { size: 10, withExif: true, query: 'strand', takenAfter: '2023-01-01T00:00:00.000Z', takenBefore: '2024-07-31T23:59:59.999Z' });
  assert.strictEqual(r.aantal, 2);
  assert.strictEqual(r.volgende, true);
  assert.strictEqual(r.fotos[0].link, 'https://immich.test/photos/' + F1);
  assert.strictEqual(r.fotos[0].plaats, 'Testdorp');
  assert.strictEqual(r.fotos[1].waar, 'archive');   // archief komt gewoon mee, met waar erbij
  assert.strictEqual(r.fotos[1].video, true);
  assert.strictEqual(JSON.stringify(r).indexOf('/geheim/pad'), -1);   // geen pad op de schijf
});

test('zoek: persoon en plaats (stad, dan land); onbekende persoon = uitleg', async function () {
  verzoeken.length = 0;
  const r = await l.actie({ opdracht: 'zoek', persoon: 'Testpersoon' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.soort, 'gegevens');
  assert.deepStrictEqual(r.personen, [{ id: P1, naam: 'Testpersoon' }]);
  assert.deepStrictEqual(verzoeken.find(function (x) { return x.p === '/api/search/metadata'; }).body, { size: 25, withExif: true, order: 'desc', personIds: [P1] });
  const n = await l.actie({ opdracht: 'zoek', persoon: 'Niemand' });
  assert.strictEqual(n.ok, true); assert.strictEqual(n.aantal, 0); assert.ok(n.uitleg);
  verzoeken.length = 0;
  const p = await l.actie({ opdracht: 'zoek', plaats: 'Nergens' });
  assert.strictEqual(p.plaats_als, 'land');
  const m = verzoeken.filter(function (x) { return x.p === '/api/search/metadata'; }).map(function (x) { return x.body; });
  assert.deepStrictEqual(m, [{ size: 25, withExif: true, order: 'desc', city: 'Nergens' }, { size: 25, withExif: true, order: 'desc', country: 'Nergens' }]);
  assert.strictEqual((await l.actie({ opdracht: 'zoek' })).ok, false);
  assert.strictEqual((await l.actie({ opdracht: 'zoek', zoek: 'x', van: 'gisteren' })).ok, false);
  assert.strictEqual((await l.actie({ opdracht: 'zoek', zoek: 'x', van: '2024-02-31' })).ok, false);   // Codex ZOU 2
  assert.strictEqual(lezen.grens('2024-02-29', true), '2024-02-29T23:59:59.999Z');
  assert.strictEqual(lezen.grens('2023-02-29', false), null);
});

test('bekijk: voorbeeld in de jobmap (niet out/), nooit het origineel; hergebruik; geen symlink volgen', async function () {
  verzoeken.length = 0;
  const r = await l.actie({ opdracht: 'bekijk', id: F1, beurt: 'beurt_loopt1' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.pad, path.join(io, 'beurt_loopt1', 'immich-' + F1 + '-groot.jpg'));
  assert.deepStrictEqual(fs.readFileSync(r.pad), JPG);
  assert.strictEqual(fs.statSync(r.pad).mode & 0o777, 0o640);
  assert.deepStrictEqual(fs.readdirSync(path.join(io, 'beurt_loopt1', 'out')), []);
  assert.deepStrictEqual(verzoeken.map(function (x) { return [x.m, x.p, x.q.size]; }), [['GET', '/api/assets/' + F1 + '/thumbnail', 'preview']]);
  const k = await l.actie({ opdracht: 'bekijk', id: F1, maat: 'klein', beurt: 'beurt_loopt1' });
  assert.strictEqual(verzoeken[1].q.size, 'thumbnail'); assert.ok(k.ok);
  const nog = await l.actie({ opdracht: 'bekijk', id: F1, beurt: 'beurt_loopt1' });
  assert.strictEqual(nog.opnieuw, true); assert.strictEqual(verzoeken.length, 2);
  // een vooraf geplaatste symlink op de naam van een andere foto wordt niet gevolgd
  const doel = path.join(io, 'doel.txt'); fs.writeFileSync(doel, 'heel');
  fs.symlinkSync(doel, path.join(io, 'beurt_loopt1', 'immich-' + F2 + '-groot.jpg'));
  const s = await l.actie({ opdracht: 'bekijk', id: F2, beurt: 'beurt_loopt1' });
  assert.strictEqual(s.ok, false);
  assert.strictEqual(fs.readFileSync(doel, 'utf8'), 'heel');
  assert.ok(verzoeken.every(function (x) { return !/\/original$/.test(x.p); }));
});

test('bekijk: zonder lopende beurt alleen de link', async function () {
  for (const b of [undefined, 'beurt_klaar1', 'bestaat_niet', '../beurt_loopt1', 'toString']) {
    const r = await l.actie({ opdracht: 'bekijk', id: F3, beurt: b });
    assert.strictEqual(r.ok, false, String(b));
    assert.strictEqual(r.link, 'https://immich.test/photos/' + F3);
  }
  assert.strictEqual((await l.actie({ opdracht: 'bekijk', id: 'kapot', beurt: 'beurt_loopt1' })).ok, false);
});

test('fouten zonder sleutel of inhoud; onbekende opdracht', async function () {
  const zonder = lezen.maak({ immich: immich.maak({ basis: im.basis, sleutel: async function () { return null; } }), io: io, jobs: jobs });
  const r = await zonder.actie({ opdracht: 'albums' });
  assert.deepStrictEqual(r, { ok: false, fout: 'geen Immich-sleutel op de pod' });
  assert.strictEqual((await l.actie({ opdracht: 'wis' })).ok, false);
});

test('poort: immich-lezen.js schrijft niets naar Immich en niets in out/; route en release-regel', function () {
  const src = fs.readFileSync(path.join(__dirname, '..', 'immich-lezen.js'), 'utf8');
  assert.ok(!/verzoek\('(POST|PUT|PATCH|DELETE)'/.test(src), 'geen schrijvend verzoek');
  assert.ok(!/maakAlbum|hernoemAlbum|uploaden|stapelen|inAlbum|origineel\(|videoNaarBestand/.test(src), 'geen schrijvende of origineel-functie');
  assert.ok(!/'out'/.test(src), 'nooit in out/');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(/^const SMAL_GRENS = \{[^\n]*\bimmich: 120[ ,}]/m.test(server), 'SMAL_GRENS immich');   // wv4896: niet meer de laatste in de rij
  assert.ok(/ immich-lezen\.js[ "]/.test(fs.readFileSync(path.join(__dirname, '..', 'uitrol.sh'), 'utf8')), 'RELEASE_OPTIONEEL');
  assert.ok(/actie === 'immich'/.test(fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'smal-state-smal-sync.js'), 'utf8')), 'route');
});
