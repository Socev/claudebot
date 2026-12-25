'use strict';
// wv5029: POST /app/cijfer-meester/model en /a4 — witte lijst voor de invoer, geheugen, fouttekst uit het model, A4 in Bestanden.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), POORT = fs.readFileSync(path.join(ROOT, 'server-delen', 'socev-app-poort.js'), 'utf8'), SERVER = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
function bouw(antw, extra) {
  const l = { aanroepen: [], bewaard: [], fouten: [] };
  const deel = require('../server-delen/cijfer-meester-model.js')(Object.assign({ podMap: ROOT, require: (p) => require(p[0] === '.' ? path.join(ROOT, p) : p), VAULT: '/v', fs, path, crypto: require('crypto'), appStaat: { tellers: {} },
    appTeller: () => true, appStuur: (r, c, j) => { r.c = c; r.j = j; }, appWeiger: (r, c, f) => { r.c = c; r.j = { ok: false, fout: f }; }, logError: (a, e) => l.fouten.push(String(e && e.message)),
    smalEigenTarieven: async () => { l.eigen = (l.eigen || 0) + 1; return { status: 200, j: { ok: true, tarieven: [{ regio: 'Proef', bedrag: 1 }] } }; },
    smalKind: async (cmd, args, inv, ms, env) => { l.aanroepen.push({ cmd, args, env, inv }); return typeof antw === 'function' ? antw(args) : antw; },
    appBewaar: (id, dir, m) => { l.bewaard.push({ namen: fs.readdirSync(dir), m }); return { bestanden: [1] }; },
    omzetter: { omzet: async (x) => ({ status: 200, j: { inhoud: Buffer.from('%PDF ' + x.tekst.length).toString('base64') } }) } }, extra));
  const vraag = async (d, r) => { const res = { _app: {} }; await deel.appCmModel({}, res, {}, 'POST /app/cijfer-meester/' + (r || 'model'), d); return res; };
  return { l, vraag, deel };
}
const GOED = { code: 0, stdout: '{"jaar":2027,"rijen":[]}', stderr: '' };

test('routes, teller en server.js', () => {
  assert.ok(SERVER.includes("route === 'POST /app/cijfer-meester/model' || route === 'POST /app/cijfer-meester/a4'"));
  assert.ok(/laadDeel\('cijfer-meester-model'/.test(SERVER));
  assert.ok(/APP_LICHTE_ROUTES = new Set\(\[[^\]]*'POST \/app\/cijfer-meester\/model'/.test(POORT));
});
test('geldige vraag wordt een vaste argv, zonder sleutels in de omgeving', async () => {
  const { l, vraag } = bouw(GOED);
  const r = await vraag({ profiel: 'middel', jaar: 2027, regio: 'Westelijke Mijnstreek en Midden-Limburg', invoer: { ouderen_75plus: 315, praktijkhouders: 1.254 } });
  assert.equal(r.c, 200); assert.equal(r.j.ok, true); assert.equal(r.j.jaar, 2027);
  assert.deepEqual(l.aanroepen[0].args.slice(1), ['/v/.claude/skills/cijfer-meester/rekenmodel.py', 'scherm', '--jaar', '2027', '--profiel', 'middel', '--plaats', 'regio Westelijke Mijnstreek en Midden-Limburg', 'ouderen_75plus=315', 'praktijkhouders=1.25', '--eigen', '-']);
  assert.deepEqual(JSON.parse(l.aanroepen[0].inv), { tarieven: [{ regio: 'Proef', bedrag: 1 }] }, 'contracttarieven alleen via stdin (wv5032)');
  assert.ok(!l.aanroepen[0].args.join(' ').includes('Proef'));
  assert.deepEqual(Object.keys(l.aanroepen[0].env).sort(), ['LANG', 'PATH', 'PYTHONUTF8']);
  await vraag({ profiel: 'middel', jaar: 2027, regio: 'Westelijke Mijnstreek en Midden-Limburg', invoer: { ouderen_75plus: 315, praktijkhouders: 1.254 } });
  assert.equal(l.aanroepen.length, 1, 'tweede keer uit het geheugen');
});
test('eigen aantal patiënten vervangt het profiel', () => {
  const { deel } = bouw(GOED);
  assert.deepEqual(deel.cmArgv({ jaar: 2026, invoer: { ingeschrevenen: 4000 } }), ['--jaar', '2026', 'ingeschrevenen=4000']);
  assert.deepEqual(deel.cmArgv({ keuzes: true }), ['--keuzes']);
});
test('alles buiten de witte lijst wordt geweigerd zonder het script te starten', async () => {
  const { l, vraag } = bouw(GOED);
  for (const d of [null, {}, { jaar: '2027; rm', profiel: 'middel' }, { jaar: 2027 }, { jaar: 2027, profiel: 'eigen' }, { jaar: 2027, profiel: 'middel', regio: '--json' }, { jaar: 2027, profiel: 'middel', verzekeraar: 'a=b' }, { jaar: 2027, profiel: 'middel', detail: ['x'] },
    { jaar: 2027, profiel: 'middel', invoer: { kosten_totaal: 1 } }, { jaar: 2027, profiel: 'middel', invoer: { __proto__x: 1 } }, { jaar: 2027, invoer: { ingeschrevenen: 0 } }, { jaar: 2027, invoer: { ingeschrevenen: '4000' } }, { jaar: 2027, invoer: { ingeschrevenen: 4000.5 } },
    { jaar: 2027, invoer: { ingeschrevenen: NaN } }, { jaar: 2027, profiel: 'middel', invoer: [1] }]) assert.equal((await vraag(d)).c, 400, JSON.stringify(d));
  assert.equal((await vraag({ jaar: 2027, profiel: 'middel', detail: 'DSW' }, 'a4')).c, 400);
  assert.equal(l.aanroepen.length, 0);
});
test('fout van het model komt in gewone taal door; een kapot script is 503 en wordt niet bewaard', async () => {
  const a = bouw({ code: 1, stdout: 'FOUT: zoveel praktijkhouders past niet bij deze praktijk (gemiddeld is het 1,25 fte)\n', stderr: '' });
  const r = await a.vraag({ jaar: 2027, profiel: 'middel', invoer: { praktijkhouders: 9 } });
  assert.equal(r.c, 422); assert.match(r.j.fout, /zoveel praktijkhouders/);
  let n = 0; const b = bouw(() => (n++ ? GOED : { code: 1, stdout: '', stderr: 'Traceback\nKeyError' }));
  assert.equal((await b.vraag({ jaar: 2027, profiel: 'middel' })).c, 503); assert.match(b.l.fouten[0], /KeyError/);
  assert.equal((await b.vraag({ jaar: 2027, profiel: 'middel' })).c, 200);
});
test('A4: html van het model → pdf in Bestanden, naam met praktijk en regio', async () => {
  const { l, vraag } = bouw({ code: 0, stdout: '<html><head><title>Praktijk met 3.307 patiënten, 2027</title></head></html>', stderr: '' });
  const r = await vraag({ jaar: 2027, profiel: 'middel', regio: 'Eemland' }, 'a4');
  assert.equal(r.c, 200); assert.match(r.j.bestand, /^[0-9a-f]{16}\/1$/);
  assert.deepEqual(l.bewaard[0].namen, ['Cijfer-Meester - Praktijk met 3.307 patiënten, 2027 (Eemland).pdf']); assert.deepEqual(l.aanroepen[0].args.slice(-3), ['--a4', '--eigen', '-']);
});
test('contracttarieven: niet te lezen is hoorbaar en wordt niet bewaard; keuzes vraagt ze niet (wv5032)', async () => {
  let n = 0; const { l, vraag } = bouw(GOED, { smalEigenTarieven: async () => (n++ ? { status: 200, j: { tarieven: [] } } : { status: 503, j: { fout: 'weg' } }) });
  await vraag({ keuzes: true }); assert.equal(n, 0); assert.ok(!l.aanroepen[0].args.includes('--eigen'));
  await vraag({ profiel: 'middel', jaar: 2027 }); assert.match(l.aanroepen[1].inv, /"fout"/); assert.match(l.fouten[0], /contracttarieven/);
  await vraag({ profiel: 'middel', jaar: 2027 }); assert.equal(l.aanroepen.length, 3, 'na herstel opnieuw gerekend, niet uit het geheugen'); assert.equal(l.aanroepen[2].inv, '{"tarieven":[]}');
  await vraag({ profiel: 'middel', jaar: 2027 }); assert.equal(l.aanroepen.length, 3); assert.equal(n, 2);
});
