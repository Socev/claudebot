'use strict';
// test/cijfermeester-bot.test.js — wv5147: het luik van de gedeelde Cijfer-Meester-bot en de koppeling (server-delen/cijfermeester-bot.js). Alles verzonnen.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const R = path.resolve(__dirname, '..'), L = require('../cijfermeester-bot-luik.js');
const REG = [['Oud rapport', '10_Verwerkt/Oud.pdf'], ['Regel', '40_Kennisbronnen/NZa/Bronnen/Regel.md'], ['Kwaad', '../10_Zakelijk/Contract.md'], ['Kwaad 2', '40_Kennisbronnen/../10_Zakelijk/Contract.md'], ['Kwaad 3', '/etc/passwd'], ['Inbox', '90_Cijfermeester/00_INPUT/nieuw.md']];
function opzet(meer) {
  const gelezen = [], uit = {}, model = [], sql = [];
  const io = Object.assign({ sql: async function (q) { sql.push(q); if (/json_build_array/.test(q)) return { status: 200, j: { rijen: [{ lijst: REG }] } }; if (/fout/.test(q)) return { status: 403, j: { fout: 'alleen lezen' } }; return { status: 200, j: { rijen: [{ code: 'a', jaar: 2027 }, { code: 'b', jaar: null }] } }; },
    stukken90: async function () { return ['90_Cijfermeester/Dekking NZa.md', '90_Cijfermeester/00_INPUT/x.md', '90_Cijfermeester/.verborgen/x.md']; },
    leesBuf: async function (p) { gelezen.push(p); return Buffer.from('Één tekst over tarieven. ' + 'x'.repeat(100) + ' slot'); },
    pdfTekst: async function () { return 'pdf-tekst'; }, docxTekst: async function () { return 'd'; }, xlsxTekst: async function () { return 'e'; },
    rekenmodel: async function (a) { model.push(a); return 'uitkomst'; }, maakXlsx: function () { return Buffer.from('xlsx'); }, uit: async function (n, b) { uit[n] = b; } }, meer || {});
  return { l: L.maakLuik(io), gelezen: gelezen, uit: uit, model: model, sql: sql };
}
const t = async function (o, n, a) { return (await o.l.roep(n, a)).tekst; };

test('alleen paden uit het register of 90_Cijfermeester; al het andere bereikt de schijf niet', async function () {
  const o = opzet();
  for (const p of ['10_Zakelijk/Contract.md', '../10_Zakelijk/Contract.md', '90_Cijfermeester/../10_Zakelijk/Contract.md', '40_Kennisbronnen/../10_Zakelijk/Contract.md', '/opt/data/AI_SecondBrain/10_Zakelijk/Contract.md', '/etc/passwd', '40_Kennisbronnen/NZa/Bronnen/Niet genoemd.md',
    '90_Cijfermeester/00_INPUT/x.md', '90_Cijfermeester/00_INPUT/nieuw.md', '90_Cijfermeester/.verborgen/x.md', '90_Cijfermeester//Dekking NZa.md', 'CLAUDE.md', '', null, { a: 1 }, ['10_Zakelijk/Contract.md']])
    for (const n of ['stuk_lees', 'stuk_lever']) assert.match(await t(o, n, { pad: p }), /^niet beschikbaar/, n + ' ' + p);
  assert.deepStrictEqual(o.gelezen, []); assert.deepStrictEqual(o.uit, {});
  assert.match(await t(o, 'stuk_lees', { pad: '40_Kennisbronnen/NZa/Bronnen/Regel.md' }), /tarieven/);
  assert.match(await t(o, 'stuk_lees', { pad: '10_Verwerkt/Oud.pdf' }), /pdf-tekst/);   // oude vorm
  assert.match(await t(o, 'stuk_lever', { pad: '90_Cijfermeester/Dekking NZa.md' }), /klaargezet: Dekking NZa\.md/);
  assert.deepStrictEqual(o.gelezen, ['40_Kennisbronnen/NZa/Bronnen/Regel.md', '90_Cijfermeester/10_Verwerkt/Oud.pdf', '90_Cijfermeester/Dekking NZa.md']);
  const z = await t(o, 'stukken_zoek', { woorden: 'contract' }); assert.match(z, /^niets gevonden/); assert.doesNotMatch(await t(o, 'stukken_zoek', { woorden: 'md' }), /INPUT|verborgen|Zakelijk/);
});
test('rekenmodel: vaste opdrachten, geen --eigen, argumenten blijven losse woorden', async function () {
  const o = opzet();
  for (const a of [['toets'], ['scherm'], ['--eigen', '-'], ['omzet', '--eigen', '-'], ['omzet', '--eigen=-'], ['../x']]) assert.doesNotMatch(await t(o, 'rekenmodel', { opdracht: a[0], argumenten: a.slice(1) }), /uitkomst$/, a.join(' '));
  assert.strictEqual(o.model.length, 0);
  assert.strictEqual(await t(o, 'rekenmodel', { opdracht: 'omzet', argumenten: ['--jaar', '2027; rm -rf /', '$(id)'] }), 'uitkomst'); assert.deepStrictEqual(o.model[0], ['omzet', '--jaar', '2027; rm -rf /', '$(id)']);
  assert.match(await t(o, 'rekenmodel', { opdracht: 'omzet', argumenten: 'x' }), /losse woorden/);
});
test('databank, bestanden en onbekende namen', async function () {
  const o = opzet();
  assert.match(await t(o, 'zorgdata', { sql: 'select code, jaar from v_actueel' }), /aantal rijen: 2\nkolommen: \["code","jaar"\]\n\["a",2027\]\n\["b",null\]/); assert.match(await t(o, 'zorgdata', { sql: 'fout' }), /alleen lezen/);
  assert.match(await t(o, 'bestand_maak', { naam: '../../weg/a.md', inhoud: 'x' }), /klaargezet: a\.md/); assert.match(await t(o, 'bestand_maak', { naam: 'a.md', inhoud: 'y' }), /a \(2\)\.md/);
  assert.match(await t(o, 'bestand_maak', { naam: 'a.sh', inhoud: 'y' }), /extensie/); assert.match(await t(o, 'bestand_maak', { naam: 't.xlsx', bladen: [{ naam: 'x', rijen: [['a']] }] }), /klaargezet/);
  assert.deepStrictEqual(Object.keys(o.uit), ['a.md', 'a (2).md', 't.xlsx']);
  const z = opzet({ stukken90: async function () { return ['90_Cijfermeester/LEESMIJ']; } }); for (let i = 0; i < 2; i++) await t(z, 'stuk_lever', { pad: '90_Cijfermeester/LEESMIJ' }); assert.deepStrictEqual(Object.keys(z.uit), ['LEESMIJ', 'LEESMIJ (2)']);   // zonder extensie: geen eindeloze lus
  for (const n of ['Bash', 'constructor', '__proto__', '']) assert.strictEqual((await o.l.roep(n, {})).fout, true);
  assert.match(await t(o, 'stuk_lees', { pad: '90_Cijfermeester/Dekking NZa.md', zoek: 'SLOT' }), /1 keer gevonden/); assert.match(await t(o, 'stuk_lees', { pad: '90_Cijfermeester/Dekking NZa.md', zoek: 'EEN TEKST' }), /1 keer/);
});
test('valt het register weg, dan is er geen enkel stuk (dicht)', async function () {
  const o = opzet({ sql: async function () { return { status: 503, j: { fout: 'x' } }; } }); assert.strictEqual((await o.l.roep('stuk_lees', { pad: '90_Cijfermeester/Dekking NZa.md' })).fout, true); assert.deepStrictEqual(o.gelezen, []);
});
test('vakkennis uit de skill: zonder toegang, contracttarief en werkscherm', function () {
  const v = L.vak('kop\n## De databank\nA\n**Toegang (sinds x)** zd.py\n\n## IJzeren regels\nB\n\n## Rekenmodellen van zorgverzekeraars (x)\nC\n- **Werkscherm (y)**: D\n  vervolg D\n- **Contracttarief (z)**: E\n  vervolg E\n- **Profielen**: F\n\n## Werkstromen\n\n**1. Vraag beantwoorden.** G\n\n**2. Cijfer-inbox** H\n\n## Afbakening\nI');
  for (const x of 'ABCFG') assert.ok(v.indexOf(x) >= 0, x); assert.doesNotMatch(v, /zd\.py|vervolg D|vervolg E|\bH\b|\bI\b|Contracttarief/);
});
test('koppeling: echte map met symlinks, kopie van het luik in de jobmap, token dicht na afloop', async function (tt) {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'cmbot-')); tt.after(function () { fs.rmSync(W, { recursive: true, force: true }); });
  const V = path.join(W, 'vault'), IO = path.join(W, 'io'), base = path.join(IO, 'j1'), schrijf = function (p, x) { fs.mkdirSync(path.dirname(path.join(V, p)), { recursive: true }); fs.writeFileSync(path.join(V, p), x); };
  schrijf('10_Zakelijk/Contract.md', 'GEHEIM'); schrijf('90_Cijfermeester/Goed.md', 'goed'); schrijf('90_Cijfermeester/00_INPUT/in.md', 'GEHEIM'); schrijf('.claude/skills/cijfer-meester/SKILL.md', '\n## De databank\nX\n');
  schrijf('.claude/skills/cijfer-meester/rekenmodel.py', 'import os,sys,json\nprint(json.dumps([sorted(k for k in os.environ if k in ("OUTDIR","SOCEV_BEURT","SB_SQL_LOKAAL","API_SECRET")), sys.argv[1:]]))');
  fs.symlinkSync(path.join(V, '10_Zakelijk/Contract.md'), path.join(V, '90_Cijfermeester/link.md')); fs.symlinkSync(path.join(V, '10_Zakelijk'), path.join(V, '90_Cijfermeester/linkmap')); fs.mkdirSync(path.join(V, '40_Kennisbronnen')); fs.symlinkSync(path.join(V, '10_Zakelijk'), path.join(V, '40_Kennisbronnen/NZa'));
  fs.mkdirSync(path.join(base, 'out'), { recursive: true });
  const reg = [['l', '90_Cijfermeester/link.md'], ['m', '90_Cijfermeester/linkmap/Contract.md'], ['n', '40_Kennisbronnen/NZa/Contract.md']]; let luik = null, dicht = 0;
  const cp = require('child_process'), kind = async function (b, a, i) { return cp.spawnSync(b, a, { input: i, encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout; };
  process.env.OUTDIR = '/x'; tt.after(function () { delete process.env.OUTDIR; });
  const D = require('../server-delen/cijfermeester-bot.js')({ podMap: R, require: function (m) { return require(m.indexOf('./') === 0 ? path.join(R, m) : m); }, IO: IO, VAULT: V, VV: function () { return require('../vault-veilig.js'); }, fs: fs, path: path, schrijfLog: function () {}, velden: function () { return ''; }, voorwerkKind: kind,
    smalZorgdataActie: async function () { return { status: 200, j: { rijen: [{ lijst: reg }] } }; }, voorwerkLuikOpen: function (l) { luik = l; return { url: 'http://127.0.0.1:1/x', token: 'tok', dicht: function () { dicht++; } }; } });
  const b = D.cijfermeesterBot.klaar('j1', base, path.join(base, 'out'));
  assert.strictEqual(b.cwd, path.join(IO, 'cijfermeester-bot')); assert.ok(b.cwd.indexOf(V) < 0);
  const cfg = JSON.parse(fs.readFileSync(b.luik.cfg, 'utf8')); assert.deepStrictEqual(Object.keys(cfg.mcpServers), ['cijfers']); assert.strictEqual(fs.statSync(b.luik.cfg).mode & 0o077, 0); assert.ok(fs.existsSync(cfg.mcpServers.cijfers.args[0]) && fs.existsSync(path.join(base, 'luik', 'voorwerk-lees.js')));
  const roep = async function (n, a) { return (await luik.roep(n, a)).tekst; };
  assert.match(await roep('stuk_lees', { pad: '90_Cijfermeester/Goed.md' }), /goed/);
  for (const p of ['90_Cijfermeester/link.md', '90_Cijfermeester/linkmap/Contract.md', '40_Kennisbronnen/NZa/Contract.md', '90_Cijfermeester/00_INPUT/in.md']) for (const n of ['stuk_lees', 'stuk_lever']) assert.doesNotMatch(await roep(n, { pad: p }), /GEHEIM|klaargezet/, p);
  assert.deepStrictEqual(fs.readdirSync(path.join(base, 'out')), []);
  assert.strictEqual((await roep('rekenmodel', { opdracht: 'omzet', argumenten: ['--jaar', '2027'] })).trim(), '[[], ["omzet", "--jaar", "2027"]]');
  await roep('bestand_maak', { naam: 'uit.xlsx', bladen: [{ naam: 'B', rijen: [['k'], ['1']] }] }); assert.ok(fs.statSync(path.join(base, 'out', 'uit.xlsx')).size > 500);
  b.af(); assert.strictEqual(dicht, 1);
});
test('een beurt zonder luik start niet, en de omgeving heeft geen sleutels', function () {
  const G = require('../server-delen/gereedschap-lezen.js')({ podMap: R, require: require, effortVoor: function () { return 'high'; } });
  assert.throws(function () { G.claudeBasisArgs({ gereedschap: 'cijfers' }); }); const a = G.claudeBasisArgs({ gereedschap: 'cijfers', luik: { cfg: '/c', systeem: 's' } });
  assert.strictEqual(a[a.indexOf('--tools') + 1], ''); for (const v of ['--restricted', '--strict-mcp-config']) assert.ok(a.includes(v)); assert.ok(!a.join(' ').includes('bypassPermissions'));
  process.env.N8N_API_KEY = 'x'; assert.ok(!('N8N_API_KEY' in G.basisOmgeving({ gereedschap: 'cijfers' }))); delete process.env.N8N_API_KEY;
});
