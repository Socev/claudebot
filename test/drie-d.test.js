'use strict';
// wv5296: OVIS 3D — kern en routes. Alleen VERZONNEN modellen. Draaien: node --test test/drie-d.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { PassThrough } = require('stream');
const DD = require('../drie-d.js');
const NU = '2099-01-01T10:00:00.000Z';
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dd-toets-')));
const bron = (map, naam, inhoud) => { const p = path.join(map, 'bron-' + naam.replace(/\W/g, '')); fs.writeFileSync(p, inhoud); return { fd: fs.openSync(p, 'r'), naam }; };
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(80)]).toString('base64');

test('toevoegen, nieuwe versie, herhaling en het origineel blijft', () => {
  const m = tmp(), d = path.join(m, 'opslag');
  const r = DD.toevoeg(d, [bron(m, 'wiel.scad', 'cube();'), bron(m, 'wiel.stl', 'solid a')], { naam: ' Proef\nwiel ', soort: 'print', project: 'Proefauto' }, NU, 'a|beurt-1');
  assert.ok(r.ok, r.fout);
  const id = r.model.id;
  assert.strictEqual(r.model.naam, 'Proef wiel');
  assert.strictEqual(r.model.versies[0].toon, r.model.versies[0].bestanden[1].b);   // de stl is te tonen, de scad niet
  assert.strictEqual(DD.vanBeurt(d, 'a|beurt-1').id, id);
  assert.strictEqual(DD.vanBeurt(d, 'b|beurt-1'), null);
  assert.ok(DD.meting(d, { id, v: 1, meting: { maat: [10, 20.004, 30], driehoeken: 12, dicht: true, open: 0 }, plaatje: webp }).ok);
  assert.ok(DD.voorApp(d, DD.leesModel(d, id)).plaatje > 0);
  const r2 = DD.toevoeg(d, [bron(m, 'wiel.stl', 'solid b')], { bij: id, noot: 'dikker' }, NU, 'a|beurt-2');
  assert.deepStrictEqual(r2.model.versies.map((v) => v.v), [1, 2]);
  assert.strictEqual(DD.voorApp(d, r2.model).plaatje, 0);
  assert.ok(!('beurt' in DD.voorApp(d, r2.model).versies[0]));
  // de oude versie is nog te downloaden, met dezelfde inhoud
  const o = DD.bestand(d, id, r.model.versies[0].bestanden[1].b);
  assert.strictEqual(fs.readFileSync(o.fd, 'utf8'), 'solid a'); fs.closeSync(o.fd);
  // precies hetzelfde bestand nog eens = geen nieuwe versie
  assert.strictEqual(DD.toevoeg(d, [bron(m, 'wiel.stl', 'solid b')], { bij: id }, NU, 'a|beurt-3').al, true);
  assert.strictEqual(DD.leesModel(d, id).versies.length, 2);
  // meting van de oude versie zet geen plaatje
  assert.ok(DD.meting(d, { id, v: 1, plaatje: webp }).ok);
  assert.strictEqual(DD.voorApp(d, DD.leesModel(d, id)).plaatje, 0);
});

test('onbekend bestand: wel bewaard, geen voorbeeld; leeg bestand geweigerd zonder model', () => {
  const m = tmp(), d = path.join(m, 'o');
  const r = DD.toevoeg(d, [bron(m, 'huis.skp', 'xx')], { naam: 'Huisje', soort: 'gebouw' }, NU, '');
  assert.strictEqual(r.model.versies[0].toon, null);
  assert.strictEqual(DD.toevoeg(d, [bron(m, 'leeg.stl', '')], { naam: 'Leeg' }, NU, '').ok, false);
  assert.strictEqual(DD.alle(d).modellen.length, 1);
  assert.strictEqual(DD.alle(d).kapot.length, 0);
  fs.writeFileSync(path.join(d, r.model.id, 'model.json'), '{kapot');
  assert.strictEqual(DD.alle(d).kapot.length, 1);
});

test('velden en links', () => {
  const m = tmp(), d = path.join(m, 'o'), id = DD.toevoeg(d, [bron(m, 'a.stl', 'x')], { naam: 'A' }, NU, '').model.id;
  assert.ok(DD.bewaar(d, { id, claude: 'https://claude.ai/artifact/abc', site: 'https://voorbeeld.nl/x', stand: 'geprint', notitie: 'regel 1\nregel 2' }, NU).ok);
  const x = DD.leesModel(d, id);
  assert.strictEqual(x.notitie, 'regel 1\nregel 2'); assert.strictEqual(x.naam, 'A');
  for (const slecht of [{ claude: 'https://claude.ai.voorbeeld.nl/x' }, { claude: 'javascript:alert(1)' }, { site: 'http://voorbeeld.nl' }, { site: 'https://a:b@voorbeeld.nl' }, { naam: '  ' }, { soort: 'auto' }, { stand: 'x' }]) assert.strictEqual(DD.bewaar(d, Object.assign({ id }, slecht), NU).ok, false, JSON.stringify(slecht));
  assert.ok(DD.zetWeg(d, id, true).model.weg); assert.ok(!DD.zetWeg(d, id, false).model.weg);
  assert.strictEqual(DD.leesModel(d, '../../etc'), null);
  assert.strictEqual(DD.bestand(d, id, '../model.json'), null);
  for (const p of ['', 'aGFsbG8=', Buffer.alloc(200000, 1).toString('base64')]) assert.strictEqual(DD.meting(d, { id, v: 1, plaatje: p }).ok, false);
  assert.strictEqual(DD.meting(d, { id, v: 1, meting: { maat: [1, 2] } }).ok, false);
  assert.strictEqual(DD.meting(d, { id, v: 9 }).status, 404);
});

test('zoeken: Carbage run vindt Carbagerun, en de maat voor Socev', () => {
  const l = [{ naam: 'Houder', project: 'Carbagerun', soort: 'print', versies: [] }, { naam: 'Kliniek', project: 'Proef', soort: 'gebouw', versies: [] }];
  assert.deepStrictEqual(DD.zoek(l, 'carbage run').map((m) => m.naam), ['Houder']);
  assert.deepStrictEqual(DD.zoek(l, 'printen houder').map((m) => m.naam), ['Houder']);
  assert.strictEqual(DD.zoek(l, '').length, 2);
  const v = (maat, dicht) => [{ v: 1, bestanden: [], toon: null, meting: { maat, driehoeken: 1, dicht, open: 3 } }];
  assert.strictEqual(DD.kort({ id: 'x', naam: 'a', soort: 'gebouw', versies: v([12340, 8000, 6000], false) }).maat, '12,3 × 8 × 6 m');
  const p = DD.kort({ id: 'x', naam: 'a', soort: 'print', versies: v([12.34, 8, 6], false) });
  assert.strictEqual(p.maat, '12,3 × 8 × 6 mm'); assert.strictEqual(p.dicht, 'nee, 3 open randen');
});

test('bestand uit de map van een beurt: geen pad, koppeling of harde koppeling', () => {
  const io = tmp(), job = 'a'.repeat(16), uit = path.join(io, job, 'out');
  fs.mkdirSync(path.join(io, job, 'in'), { recursive: true }); fs.mkdirSync(uit);
  fs.writeFileSync(path.join(io, 'geheim'), 'g'); fs.writeFileSync(path.join(uit, 'goed.stl'), 'x');
  const o = DD.openUitBeurt(io, job, 'out', 'goed.stl'); assert.ok(o.fd > 0); fs.closeSync(o.fd);
  fs.symlinkSync(path.join(io, 'geheim'), path.join(uit, 'k.stl')); fs.linkSync(path.join(io, 'geheim'), path.join(uit, 'h.stl'));
  fs.mkdirSync(path.join(uit, 'map.stl'));
  for (const n of ['k.stl', 'h.stl', 'map.stl', '../in/x', '..', '', 'nietes.stl']) assert.ok(DD.openUitBeurt(io, job, 'out', n).fout, n);
  // de map zelf vervangen door een koppeling: het echte pad klopt dan niet
  const el = path.join(io, 'elders'); fs.mkdirSync(el); fs.writeFileSync(path.join(el, 'x.stl'), 'geheim');
  fs.rmSync(uit, { recursive: true }); fs.symlinkSync(el, uit);
  assert.ok(DD.openUitBeurt(io, job, 'out', 'x.stl').fout);
  assert.ok(DD.openUitBeurt(io, '../..', 'out', 'x.stl').fout); assert.ok(DD.openUitBeurt(io, job, 'tmp', 'x.stl').fout);
});

function deel(map) {
  process.env.DRIE_D_DIR = path.join(map, 'opslag');
  const appStuur = (res, st, j) => { res.st = st; res.j = j; }, up = path.join(map, 'upload');
  fs.mkdirSync(up, { recursive: true });
  const S = { podMap: path.join(__dirname, '..'), require: (x) => require(x.replace(/^\.\//, '../')), APP_IO: path.join(map, 'io'), appStaat: { tellers: {} }, appStuur, appTeller: () => true,
    appUploadMap: () => up, appUploadLijst: () => fs.readdirSync(up).filter((n) => /^\d+$/.test(n)).map((n) => ({ n: Number(n), naam: JSON.parse(fs.readFileSync(path.join(up, n + '.json'))).naam })),
    appWeiger: (res, st, f) => appStuur(res, st, { ok: false, fout: f }), fs, logError: (w, e) => { throw e; }, path };
  delete require.cache[require.resolve('../server-delen/drie-d.js')];
  const x = require('../server-delen/drie-d.js')(S);
  const zet = (n, naam, inhoud) => { fs.writeFileSync(path.join(up, String(n)), inhoud); fs.writeFileSync(path.join(up, n + '.json'), JSON.stringify({ naam })); };
  const vraag = (route, d) => { const res = { _app: {} }; x.appDrieD({}, res, { id: 'app-1' }, route, d); return res; };
  return { x, zet, vraag, up };
}
test('routes: toevoegen via upload, herhaling, downloaden als stroom, Socev leest', async () => {
  const m = tmp(), { x, zet, vraag, up } = deel(m);
  zet(1, 'Steun links.stl', 'solid steun');
  const d = { beurt: 'beurt-0001', n: [1], naam: 'Steun', soort: 'print', project: 'Proefauto' };
  assert.strictEqual(vraag('POST /app/drie-d/toevoeg', Object.assign({}, d, { n: [2] })).st, 409);
  const r = vraag('POST /app/drie-d/toevoeg', d); assert.strictEqual(r.st, 200, r.j.fout);
  assert.ok(!fs.existsSync(path.join(up, '1')));
  const r2 = vraag('POST /app/drie-d/toevoeg', d); assert.strictEqual(r2.j.model.id, r.j.model.id); assert.strictEqual(r2.j.al, true);
  assert.strictEqual(vraag('GET /app/drie-d').j.modellen.length, 1);
  const id = r.j.model.id, b = r.j.model.versies[0].bestanden[0].b;
  const res = new PassThrough(); res._app = {}; let kop; res.writeHead = (st, k) => { kop = k; assert.strictEqual(st, 200); };
  x.appDrieD({}, res, { id: 'app-1' }, 'GET /app/drie-d/bestand/' + id + '/' + b, {});
  const uit = []; for await (const c of res) uit.push(c);
  assert.strictEqual(Buffer.concat(uit).toString(), 'solid steun'); assert.strictEqual(kop['Content-Length'], '11'); assert.strictEqual(kop['X-App-Pod'], '1');
  assert.strictEqual(vraag('GET /app/drie-d/bestand/' + id + '/' + '0'.repeat(16)).st, 404);
  const s = x.drieDSmal({ opdracht: 'lijst', zoek: 'proef auto' }).j; assert.strictEqual(s.aantal, 1); assert.strictEqual(s.modellen[0].soort, 'om te printen');
  vraag('POST /app/drie-d/weg', { id });
  assert.strictEqual(x.drieDSmal({ opdracht: 'lijst' }).j.aantal, 0); assert.strictEqual(vraag('GET /app/drie-d').j.weg.length, 1);
  assert.strictEqual(x.drieDSmal({ opdracht: 'model', id }).status, 404); assert.strictEqual(x.drieDSmal({ opdracht: 'weg', id }).status, 400);
  const job = 'b'.repeat(16); fs.mkdirSync(path.join(m, 'io', job, 'in'), { recursive: true }); fs.writeFileSync(path.join(m, 'io', job, 'in', 'klem.3mf'), 'PK');
  const t = x.drieDSmal({ opdracht: 'toevoeg', job, bestand: 'klem.3mf', naam: 'Klem', project: 'Proefauto' }); assert.strictEqual(t.status, 200, t.j.fout);
  assert.strictEqual(x.drieDSmal({ opdracht: 'toevoeg', job, bestand: '../x', naam: 'Klem' }).status, 400);
});
