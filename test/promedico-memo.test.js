'use strict';
// wv5172: memo en eerste blok uit de agenda van de assistentes (promedico-memo.js) door de echte ontvanger (promedico-agenda.js). Alleen verzonnen namen en teksten. node --test test/promedico-memo.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const A = require('../promedico-agenda.js'), MEMO = require('../promedico-memo.js'), POORT = require('../intake/patientpoort.js');
const GEHEIM = 'proefgeheim-' + 'x'.repeat(40), NU = Date.parse('2027-03-01T08:00:00+01:00');
function maak(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmemo-')), dir = path.join(tmp, 'staat'), klok = { nu: NU }; fs.mkdirSync(path.join(tmp, '10_Zakelijk', 'Tolgaarde'), { recursive: true }); t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const geschreven = [], ont = A.maakOntvanger({ dir, vault: tmp, vv: { schrijf: (p) => geschreven.push(p) }, poort: POORT, podGeheimOk: (d) => d.secret === 'pod', kluisLees: async () => GEHEIM, nu: () => klok.nu });
  const stuur = (s, o) => ont.verwerk(Object.assign({ secret: 'pod', geheim: GEHEIM, type: 'application/json', lijf_b64: Buffer.from(JSON.stringify(s)).toString('base64') }, o)), lees = (n) => JSON.parse(fs.readFileSync(path.join(dir, n || 'memo.json'), 'utf8'));
  return { stuur, lees, dir, klok, ont, geschreven };
}
const op = (u) => '2027-03-01T' + u + ':00+01:00', memo = (dagen, u, o) => Object.assign({ schema: 'promedico-memo@1', extensie: '1.1.0', gezien_op: op(u || '07:50'), agenda: 'Assistentes', periode_van: '2027-03-01', periode_tot: '2027-03-05', dagen }, o);
const B = (s, d, nu) => MEMO.bronnen(s, d, nu || NU, 72 * 3600000), D = '2027-03-01', dag = (m, b, d) => Object.assign({ datum: d || D }, m === undefined ? {} : { memo: m }, b === undefined ? {} : { blok: b });

test('memo en blok komen in memo.json (0600), geen vaultpagina, geen tekst in antwoord, log of health', async (t) => {
  const c = maak(t), r = await c.stuur(memo([dag('Mia vakantie\nElla ziek', 'Sterre tot 11 uur, Jolien, Noor'), dag(null, null, '2027-03-02')]));
  assert.deepEqual([r.status, r.j, r.log], [200, { ok: true, uitkomst: 'verwerkt', weggelaten: 0 }, 'memo verwerkt 2 dagen']);
  const s = c.lees(); assert.deepEqual(s.dagen[D]['a:assistentes'], { memo: { tekst: 'Mia vakantie\nElla ziek', gezien_ms: Date.parse(op('07:50')), sinds_ms: Date.parse(op('07:50')) }, blok: { tekst: 'Sterre tot 11 uur, Jolien, Noor', gezien_ms: Date.parse(op('07:50')), sinds_ms: Date.parse(op('07:50')) } });
  assert.equal(fs.statSync(path.join(c.dir, 'memo.json')).mode & 0o777, 0o600); assert.deepEqual([c.geschreven, fs.existsSync(path.join(c.dir, 'staat.json'))], [[], false]); assert.doesNotMatch(JSON.stringify([r, c.ont.health()]), /Mia|Sterre|vakantie/);
  assert.deepEqual(B(s, D).map((x) => x.plek), ['memo', 'blok']); assert.deepEqual(B(s, '2027-03-02'), [], 'gezien en leeg'); assert.equal(B(s, '2027-03-03'), null, 'niet gezien'); assert.equal(B(null, D), null); assert.equal(B(s, D, NU + 73 * 3600000), null, 'te lang geleden gezien: dan mag de dagnotitie weer');
});
test('leeg wist de vorige, een ontbrekend veld niet; dubbel en ouder doen niets; sinds blijft bij dezelfde tekst', async (t) => {
  const c = maak(t); await c.stuur(memo([dag('Mia ziek', 'Ella, Sterre, Noor')], '07:00')); await c.stuur(memo([dag(undefined, 'Ella, Sterre, Noor')], '07:30'));
  let s = c.lees().dagen[D]['a:assistentes']; assert.deepEqual([s.memo.tekst, s.memo.gezien_ms, s.blok.gezien_ms, s.blok.sinds_ms], ['Mia ziek', Date.parse(op('07:00')), Date.parse(op('07:30')), Date.parse(op('07:00'))]);
  assert.deepEqual([(await c.stuur(memo([dag('Anders')], '07:00'))).j.uitkomst, (await c.stuur(memo([dag('Anders')], '06:00'))).j.uitkomst, c.lees().dagen[D]['a:assistentes'].memo.tekst], ['dubbel', 'ouder', 'Mia ziek']);
  await c.stuur(memo([dag(null)], '07:40')); s = c.lees().dagen[D]['a:assistentes']; assert.deepEqual([s.memo.tekst, s.blok.tekst], [null, 'Ella, Sterre, Noor']);
  c.klok.nu = NU + 61 * 86400000; await c.stuur(memo([dag('Mia', undefined, '2027-05-01')], '07:00', { gezien_op: '2027-05-01T07:00:00+02:00', periode_van: '2027-05-01', periode_tot: '2027-05-01' })); assert.deepEqual(Object.keys(c.lees().dagen), ['2027-05-01'], 'na 60 dagen weg');
});
test('twee agendas voor de assistentes: elk zijn eigen plek, een lege tweede wist de eerste niet', async (t) => {
  const c = maak(t); await c.stuur(memo([dag('Mia ziek', null)], '07:00')); await c.stuur(memo([dag(null, 'Ella tot 11 uur')], '07:10', { agenda: 'T. Assistente' })); await c.stuur(memo([dag('x')], '07:20', { agenda: '__proto__' }));
  assert.deepEqual(B(c.lees(), D).map((x) => [x.plek, x.tekst]), [['memo', 'Mia ziek'], ['blok', 'Ella tot 11 uur'], ['memo', 'x']]);
});
test('patientcontrole per regel: alleen die regel valt af en laat een spoor na, zodat er niemand op grond van een onvolledige lijst verdwijnt', async (t) => {
  const c = maak(t), r = await c.stuur(memo([dag('Mia tot 11 uur\nPietersen, K. (V)\nElla\nbel 06 1234 5678\nSterre', 'Mw. Verzonnen 12-03-1950')]));
  assert.equal(r.j.weggelaten, 3); const x = c.lees().dagen[D]['a:assistentes']; assert.deepEqual([x.memo.tekst, x.blok.tekst], ['Mia tot 11 uur\n…\nElla\n…\nSterre', '…']); assert.doesNotMatch(fs.readFileSync(path.join(c.dir, 'memo.json'), 'utf8'), /Pietersen|Verzonnen|1234/);
  const W = require('../wie-werkt.js'), l = W.leesMemo(x.memo.tekst, [{ id: 'mia', naam: 'Mia P' }, { id: 'ella', naam: 'Ella V' }, { id: 'sterre', naam: 'Sterre N' }]); assert.deepEqual([[...l.er.keys()], l.vuil], [['mia', 'ella', 'sterre'], 1]); assert.equal(W.leesMemo('…', []).vuil, 1);
});
test('gewone roosterregels komen door de patientcontrole; echte kenmerken met een tijd ernaast niet', () => {
  const M = MEMO({ keurTekst: A.keurTekst, schoonTekst: A.schoonTekst });
  for (const g of ['MIA VAKANTIE', 'Mia tot 11 uur, Ella, Sterre', 'Mia 8.30-12.00', 'Mia 8.30-12', 'Mia 08:30-12:30 en 13:00-17:00', 'Mia 08.30-12.30, 13.00-17.00', 'Mia 8.30-12.30/13.30-17.00', 'Mia 8-12, Ella 13-17', 'Mia v.a. 10 uur', 'Mia vakantie t/m 3-1', 'Mia vakantie 21-12 t/m 3 januari', 'Ella ipv Mia', 'Ass: Mia, Ella', 'Mia zwangerschapsverlof', 'Mia (tot 11), Ella (ziek)', 'Overleg 12.30, borrel 17.00', 'Anke 08.30 en Suzan 13.00']) assert.deepEqual(M.keurMemo(g, POORT), { tekst: g, weg: 0 }, g);
  for (const f of ['Mia 8.30-12.00 bel 06-12345678', '06.12-34567890', 'geb 12.03.1965', '12-03-1965', '12.03-1965', 'Jansen, P. 8.30-12.00', 'mw Mia 8.30-12.00', '123456782 8.30-12.00', 'Bakker (M) 9.00-9.15', '3819 AB 8.30-12.00']) assert.deepEqual(M.keurMemo(f, POORT), { tekst: '…', weg: 1 }, f);
  assert.deepEqual(M.keurMemo('Mia\r\n\u200b\n  Ella…', null).tekst, '…\n…', 'zonder poort komt er niets door'); assert.deepEqual([M.keurMemo(' \n ', POORT).tekst, M.keurMemo(null, POORT).tekst], [null, null]);
});
test('blokken aan het begin van de dag (wv5196): de lege regel ertussen blijft, patientcontrole per regel; in de memo telt een lege regel niet', async (t) => {
  const c = maak(t), r = await c.stuur(memo([dag('Mia\n\nElla', "'Fruit op je werk' wisseldag\n\nMia en Ella\nSterre\n \nPietersen, K. (V)\n\n\nSTERRE VAKANIE\n\n ")], null, { extensie: '1.2.0' }));
  assert.equal(r.j.weggelaten, 1); const x = c.lees().dagen[D]['a:assistentes']; assert.deepEqual([x.memo.tekst, x.blok.tekst], ['Mia\nElla', "'Fruit op je werk' wisseldag\n\nMia en Ella\nSterre\n\n…\n\nSTERRE VAKANIE"]);
  await c.stuur(memo([dag(undefined, 'Holter 1 weg\n\nMia en Ella\nSterre')], '07:52')); let y = c.lees().dagen[D]['a:assistentes'].blok; assert.deepEqual([y.sinds_per, y.sinds_ms, B(c.lees(), D)[1].sinds_per], [[Date.parse(op('07:52')), Date.parse(op('07:50'))], Date.parse(op('07:52')), y.sinds_per], 'elk blok zijn eigen sinds');
  await c.stuur(memo([dag(undefined, 'Mia en Ella\nSterre')], '07:53')); y = c.lees().dagen[D]['a:assistentes'].blok; assert.deepEqual([y.sinds_per, y.sinds_ms], [undefined, Date.parse(op('07:50'))], 'het blok ernaast verdween');
  await c.stuur(memo([dag(undefined, ' \n\n ')], '07:55')); assert.equal(c.lees().dagen[D]['a:assistentes'].blok.tekst, null);
});
test('strikte vorm: 400 zonder waarden; fout geheim 401; kapotte staat 503; het oude contract blijft los hiervan', async (t) => {
  const c = maak(t);
  for (const [s, re] of [[memo([dag('x')], null, { tijden: 1 }), /onbekend veld tijden/], [memo([dag('x')], null, { agenda: '' }), /agenda/], [memo([Object.assign(dag('x'), { blokken: [] })]), /onbekend veld blokken/], [memo([dag()]), /geen memo of blok/], [memo([]), /dagen: 1/], [memo([dag(5)]), /geen tekst/], [memo([dag('é'.repeat(1002))]), /geen tekst/], [memo([dag('x', 'y', '2027-03-09')]), /datum/], [memo([dag('x'), dag('y')]), /datum/], [memo([dag('x')], '08:30'), /toekomst/], [memo([dag('x')], null, { periode_tot: '2027-03-09' }), /periode/], [memo([dag('x')], null, { gezien_op: '2027-02-01T07:00:00+01:00' }), /oud/]]) { const r = await c.stuur(s); assert.equal(r.status, 400); assert.match(r.j.fout, re); }
  assert.equal((await c.stuur(memo([dag('x')]), { geheim: 'fout' })).status, 401); assert.equal(fs.existsSync(c.dir), false);
  assert.equal((await c.stuur(memo([dag('é'.repeat(1001))]))).status, 200); fs.writeFileSync(path.join(c.dir, 'memo.json'), '{"versie":2}'); assert.equal((await c.stuur(memo([dag('x')], '07:55'))).status, 503); fs.writeFileSync(path.join(c.dir, 'memo.json'), 'half'); assert.equal((await c.stuur(memo([dag('x')], '07:55'))).status, 503);
  const oud = { schema: 'promedico-agenda@1', extensie: '1.0.0', gezien_op: op('07:50'), weergave: 'werkweek', periode_van: D, periode_tot: D, dagen: [{ datum: D, sjabloon: [], blokken: [], dagnotitie: 'Nascholing' }] }; assert.equal((await c.stuur(oud)).j.uitkomst, 'verwerkt'); assert.equal((await c.stuur(Object.assign({}, oud, { dagen: [{ datum: D, sjabloon: [], blokken: [], memo: 'x' }] }))).status, 400);
});
test('opbouw van een onbekend scherm: alleen vorm, nooit letters uit de agenda; de laatste tien blijven', async (t) => {
  const c = maak(t), o = (x) => Object.assign({ schema: 'promedico-opbouw@1', extensie: '1.1.0', gezien_op: op('07:50'), reden: 'geen agenda met "assist" in de naam', agendas: ['Balie', 'Bakker (M)'], regels: ['weergave=unit kolommen=2', 'balk l=0 b=375 tekst=Xxxxx, 99 Xxxxxxxx', 'blok van=07:30 tot=08:00 kleur=#CC99FF patient=nee lengte=34'] }, x);
  assert.equal((await c.stuur(o())).status, 200); assert.deepEqual([c.lees('opbouw.json').lijst[0].agendas, c.lees('opbouw.json').lijst[0].regels.length, fs.existsSync(path.join(c.dir, 'memo.json'))], [['Balie'], 3, false]);
  for (const fout of [{ regels: ['balk tekst=Mia vrij'] }, { regels: ['é'] }, { regels: new Array(151).fill('x') }, { agendas: 'x' }, { reden: 'x'.repeat(121) }, { dagen: [] }]) assert.equal((await c.stuur(o(fout))).status, 400);
  for (let i = 0; i < 12; i++) await c.stuur(o()); assert.equal(c.lees('opbouw.json').lijst.length, 10);
});
