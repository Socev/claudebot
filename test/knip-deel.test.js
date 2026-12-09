'use strict';
// wv4733 (C1g): tools/knip-deel.js — knippen op een nep-server.js en de toets met kruisproeven (Codex MOET 1–3 en de crypto-valkuil).
// ESLint: npx-cache van de pod, KNIP_ESLINT of /tmp/knip-eslint (CI: node tools/knip-deel.js --toets --halen eerst).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'knip-deel.js');
const SERVER = [
  "'use strict';",                                                                  // 1
  "const fs = require('fs');",                                                      // 2
  "const path = require('path');",                                                  // 3
  "const crypto = require('crypto');",                                              // 4  schaduwt de WebCrypto-global
  'let teller = 0;',                                                                // 5
  'function hulp(x) { return x + 1; }',                                             // 6
  '// ── blok ──',                                                                   // 7
  'const blokStand = { n: 0 };',                                                    // 8
  'function blokRoute(a) {',                                                        // 9
  '  blokStand.n++; teller++;',                                                     // 10
  '  return hulp(a) + crypto.randomBytes(2).length + laat + (fs.existsSync(path.join(__dirname, "server.js")) ? 100 : 0);',   // 11
  '}',                                                                              // 12
  '// ── einde blok ──',                                                             // 13
  'const laat = 5;',                                                                // 14
  'function gebruik() { return blokRoute(1) + blokStand.n; }',                      // 15
  "function laadDeel(naam, S) { return require(path.join(__dirname, 'server-delen', naam + '.js'))(S); }",   // 16
  'module.exports = { gebruik, get teller() { return teller; } };',                 // 17
  ''
].join('\n');

function maakRepo(server) {
  const w = fs.mkdtempSync(path.join(os.tmpdir(), 'knip-deel-'));
  fs.writeFileSync(path.join(w, 'server.js'), server || SERVER);
  return w;
}
function draai(w, args) {
  try { return { rc: 0, uit: cp.execFileSync('node', [TOOL].concat(args), { env: Object.assign({}, process.env, { KNIP_WORTEL: w }), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { rc: e.status, uit: String(e.stdout || '') + String(e.stderr || '') }; }
}

test('knippen: kop, getters, staart; het deel werkt als voorheen (crypto = require, teller live)', () => {
  const w = maakRepo();
  const r = draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf']);
  assert.strictEqual(r.rc, 0, r.uit);
  assert.match(r.uit, /kop als waarde \(5\): crypto, fs, hulp, path, blokStand|kop als waarde \(\d+\): [^\n]*crypto/);
  assert.match(r.uit, /getter S\.<naam> \(2\): laat, teller \(schrijft\)/);
  assert.match(r.uit, /staart terug naar server\.js \(2\): blokRoute, blokStand/);
  const deel = fs.readFileSync(path.join(w, 'server-delen', 'blok.js'), 'utf8');
  assert.ok(deel.includes('blokStand.n++; S.teller++;'), 'schrijfnaam wordt S.<naam>');
  assert.ok(deel.includes('const { crypto, fs, hulp, path } = S;'), 'crypto uit server.js, niet de global');
  const s = fs.readFileSync(path.join(w, 'server.js'), 'utf8');
  assert.ok(s.includes("set teller(v) { teller = v; }"));
  const m = require(path.join(w, 'server.js'));
  assert.strictEqual(m.gebruik(), 2 + 2 + 5 + 100 + 1);
  assert.strictEqual(m.teller, 1, 'teller in server.js is meegeteld');
  const t = draai(w, ['--toets']);
  assert.strictEqual(t.rc, 0, t.uit);
});

test('kruisproeven: de toets wordt rood', () => {
  const w = maakRepo();
  assert.strictEqual(draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf']).rc, 0);
  const pd = path.join(w, 'server-delen', 'blok.js'), ps = path.join(w, 'server.js');
  const deel = fs.readFileSync(pd, 'utf8'), server = fs.readFileSync(ps, 'utf8');
  const rood = function (d, s, re, wat) {
    fs.writeFileSync(pd, d); fs.writeFileSync(ps, s);
    const t = draai(w, ['--toets']);
    assert.strictEqual(t.rc, 1, wat + ': ' + t.uit);
    assert.match(t.uit, re, wat);
    fs.writeFileSync(pd, deel); fs.writeFileSync(ps, server);
  };
  rood(deel.replace('const { crypto, fs, hulp, path } = S;', 'const { crypto, fs, path } = S;'), server, /'hulp' bestaat niet/, '(a) naam uit de kop');
  rood(deel.replace('function blokRoute(a) {', 'function blokRoute(a) {\n  if (nieuweServerNaam) return 0;'), server, /'nieuweServerNaam' bestaat niet/, '(b) nieuwe naam zonder kop');
  rood(deel, server.replace(/^(const blokDeel = laadDeel\('blok',.*)$/m, function (r) { return r + '\n' + r.replace('const blokDeel', 'const blokDeel2'); }), /laadt hem 2 keer/, '(c) twee keer geladen');
  rood(deel.replace('return { blokRoute, blokStand };', 'return { blokRoute };'), server, /pakt 'blokStand' uit maar het deel geeft hem niet terug/, '(d) staart-naam weg');
  rood(deel, server.replace(/, hulp, /, ', '), /kop vraagt 'hulp' maar server\.js geeft hem niet mee/, '(e) S-object mist een kopnaam');
  rood(deel, server.replace(/get laat\(\) \{ return laat; \}, /, ''), /gebruikt S\.laat maar server\.js geeft hem niet mee/, '(f) S-object mist een getter');
});

test('weigert: grens door een statement, let die verandert en die server.js leest (ook binnen een initializer)', () => {
  const w = maakRepo();
  assert.match(draai(w, ['--knip', 'blok', '--van', '10', '--tot', '13']).uit, /loopt over de knipgrens/);
  const w2 = maakRepo(SERVER.replace('const blokStand = { n: 0 };', 'let blokStand = 0; const tik = () => blokStand++;').replace('blokStand.n++; ', '').replace('blokStand.n; }', 'blokStand; }'));
  assert.match(draai(w2, ['--knip', 'blok', '--van', '7', '--tot', '13']).uit, /'blokStand' is een let die verandert en die server\.js leest/);
});

// wv4735 (C1g-2): een knipsel met een eigen S schaduwt de S van het deel; een staartnaam die server.js eerder (top-level) al gebruikt = TDZ
test('weigert: knipsel declareert zelf een S; staartnaam top-level gebruikt vóór de laadplek (TDZ)', () => {
  const w = maakRepo(SERVER.replace('  blokStand.n++; teller++;', '  const S = { n: 1 }; blokStand.n += S.n; teller++;'));
  assert.match(draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13']).uit, /declareert zelf een 'S'/);
  const w2 = maakRepo(SERVER.replace("const crypto = require('crypto');", "const crypto = require('crypto');\nconst vroeg = { f: blokRoute };"));
  assert.match(draai(w2, ['--knip', 'blok', '--van', '8', '--tot', '14']).uit, /'blokRoute' \(regel \d+\) vóór de laadplek/);
});

test('kruisproeven toets: eigen S in een deel, TDZ in server.js', () => {
  const w = maakRepo();
  assert.strictEqual(draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf']).rc, 0);
  const pd = path.join(w, 'server-delen', 'blok.js'), ps = path.join(w, 'server.js');
  const deel = fs.readFileSync(pd, 'utf8'), server = fs.readFileSync(ps, 'utf8');
  fs.writeFileSync(pd, deel.replace('function blokRoute(a) {', 'function blokRoute(a) {\n  const S = 1; if (!S) return 0;'));
  let t = draai(w, ['--toets']);
  assert.strictEqual(t.rc, 1, t.uit); assert.match(t.uit, /declareert zelf een 'S'/);
  fs.writeFileSync(pd, deel);
  fs.writeFileSync(ps, server.replace("const crypto = require('crypto');", "const crypto = require('crypto');\nconst vroeg = { f: blokRoute };"));
  t = draai(w, ['--toets']);
  assert.strictEqual(t.rc, 1, t.uit); assert.match(t.uit, /'blokRoute' gebruikt vóór de definitie/);
});

// wv4735 Codex MOET 2/3: S.<getter> in tekst/commentaar (plat() zou het terugschrijven) en een getter-aanroep op een functie met this
test('kruisproeven toets: S.<getter> in commentaar; getter-functie met this', () => {
  const w = maakRepo();
  assert.strictEqual(draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf']).rc, 0);
  const pd = path.join(w, 'server-delen', 'blok.js'), ps = path.join(w, 'server.js');
  const deel = fs.readFileSync(pd, 'utf8'), server = fs.readFileSync(ps, 'utf8');
  fs.writeFileSync(pd, deel.replace('function blokRoute(a) {', 'function blokRoute(a) {   // telt S.laat mee'));
  let t = draai(w, ['--toets']);
  assert.strictEqual(t.rc, 1, t.uit); assert.match(t.uit, /S\.laat staat 1× in tekst/);
  fs.writeFileSync(pd, deel.replace('function blokRoute(a) {', 'function blokRoute(a) {\n  S.laatF();').replace('// via S.<naam> (verandert of bestaat pas later in server.js): laat', '// via S.<naam> (verandert of bestaat pas later in server.js): laat, laatF'));
  fs.writeFileSync(ps, server.replace('const laat = 5;', 'const laat = 5;\nfunction laatF() { return this; }').replace('get laat() { return laat; }', 'get laat() { return laat; }, get laatF() { return laatF; }'));
  t = draai(w, ['--toets']);
  assert.strictEqual(t.rc, 1, t.uit); assert.match(t.uit, /S\.laatF\(\) — laatF gebruikt this/);
});

test('echte repo: server.js en de delen zijn groen', () => {
  const t = draai(path.join(__dirname, '..'), ['--toets']);
  assert.strictEqual(t.rc, 0, t.uit);
});

test('wv4744 (C1g-3): KERN_DELEN — knip zet een nieuw deel erbij, --optioneel niet; --toets rood op een naam zonder deel', () => {
  const metKern = SERVER.replace(/\n$/, '') + '\nconst KERN_DELEN = new Set([\n]);\n';
  const w = maakRepo(metKern);
  assert.strictEqual(draai(w, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf']).rc, 0);
  const K = require(TOOL);
  assert.deepStrictEqual(K.kernNamen(fs.readFileSync(path.join(w, 'server.js'), 'utf8')), ['blok']);
  assert.strictEqual(draai(w, ['--toets']).rc, 0);
  const w2 = maakRepo(metKern);
  assert.strictEqual(draai(w2, ['--knip', 'blok', '--van', '7', '--tot', '13', '--schrijf', '--optioneel']).rc, 0);
  assert.deepStrictEqual(K.kernNamen(fs.readFileSync(path.join(w2, 'server.js'), 'utf8')), []);
  // kruisproef: een kernnaam waarvan het deel weg is = rood (de echte start zou falen op MODULE_NOT_FOUND)
  const ps = path.join(w, 'server.js');
  fs.writeFileSync(ps, K.kernErbij(fs.readFileSync(ps, 'utf8'), 'weg'));
  const t = draai(w, ['--toets']);
  assert.notStrictEqual(t.rc, 0);
  assert.match(t.uit, /KERN_DELEN noemt 'weg' maar server-delen\/weg\.js bestaat niet/);
  // kernErbij houdt de lijst alfabetisch en breekt lange regels
  let x = 'const KERN_DELEN = new Set([\n]);';
  for (let i = 0; i < 40; i++) x = K.kernErbij(x, 'deel-' + String(i).padStart(2, '0'));
  assert.strictEqual(K.kernNamen(x).length, 40);
  assert.ok(x.split('\n').every((r) => r.length <= 150));
});
