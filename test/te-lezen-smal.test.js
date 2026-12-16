'use strict';
// wv4852: POST /smal/te-lezen (onderweg-2bc.js teLezenSmal) met nagebootste bronnen (verzonnen berichten). Toetst: lijst = dezelfde punten
// als Onderweg (Moet iets eruit, alleen t:-sleutels), titel + voorleestekst, ingekort-vlag; één punt met de volle tekst; foute sleutel 400;
// weg punt 404; onleesbaar 503; geen module 404. Plus de bedrading in smalActie (grens, niet alleen-pas, leeslog zonder inhoud).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const LANG = 'Dit is een lange zin over het rooster van volgende week. '.repeat(60);   // ± 3.400 tekens
function punten() {
  return [
    { sleutel: 't:aaaaaaaaaaaaaaaa', soort: 'klus', kanaal: 'hoofd', t: '2026-12-16T07:00:00.000Z', titel: 'Socev zocht het uit', van: null, ok: true, merk: 'probeer', bericht: 'Kort **rapport**.\nVerder in de app:\nrest', bestanden: ['a.pdf'] },
    { sleutel: 't:bbbbbbbbbbbbbbbb', soort: 'antwoord', kanaal: 'hoofd', t: '2026-12-16T06:00:00.000Z', titel: null, van: 'Wat staat er morgen?', ok: true, bericht: LANG, afgekapt: false },
    { sleutel: 'm:iets', soort: 'antwoord', kanaal: 'hoofd', t: '2026-12-16T05:00:00.000Z', titel: 'geen t-sleutel', bericht: 'x' },
    { sleutel: 't:cccccccccccccccc', soort: 'antwoord', kanaal: 'hoofd', t: '2026-12-16T04:00:00.000Z', titel: 'In Moet iets', bericht: 'y' },
  ];
}
function maak(o) {
  o = o || {};
  const gevraagd = [];
  const S = {
    appStaat: { tellers: {} }, telStaat: {}, logError: function () {},
    teLezenMod: o.geenModule ? null : {},
    appKort: function (t, n) { t = String(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; },
    appSpreektekst: function (t) { return String(t).replace(/[*_`#]/g, '').trim(); },
    appVoorleesDelen: function (t) { return [t]; },
    appVjPunten: async function () { return []; },
    appVjAfgeleid: async function () { return {}; },
    appMoetIets: async function () { return [{ job_id: 'cccccccccccccccc' }]; },
    appTeLezen: async function (a, moet, nu) {
      gevraagd.push(moet);
      if (o.fout) throw new Error('log weg');
      const m = new Set(moet.map(function (x) { return 't:' + x.job_id; }));
      return { punten: punten().filter(function (p) { return !m.has(p.sleutel); }) };
    },
    require: function (m) { return require(path.join(ROOT, m)); },
    podMap: ROOT,
  };
  return { deel: require('../server-delen/onderweg-2bc.js')(S), gevraagd: gevraagd };
}

test('/smal/te-lezen: open punten zoals Onderweg, titel + voorleestekst, Moet iets en vreemde sleutels eruit', async function () {
  const m = maak();
  const r = await m.deel.teLezenSmal({});
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.ok, true);
  assert.deepStrictEqual(r.j.punten.map(function (p) { return p.sleutel; }), ['t:aaaaaaaaaaaaaaaa', 't:bbbbbbbbbbbbbbbb']);
  assert.strictEqual(r.j.open, 2);
  const a = r.j.punten[0], b = r.j.punten[1];
  assert.strictEqual(a.titel, 'Socev zocht het uit');
  assert.ok(/^Socev zocht het uit\nKort rapport\.\nDe rest staat in de app\.$/.test(a.tekst), 'tot "Verder in de app", zonder opmaak: ' + JSON.stringify(a.tekst));
  assert.strictEqual(a.bestanden, 1);
  assert.strictEqual(a.ingekort, true, 'geknipt bij "Verder in de app" telt als ingekort (Codex MOET 1)');
  assert.strictEqual(a.merk, 'probeer');
  assert.strictEqual(b.titel, 'Antwoord op: Wat staat er morgen?');
  assert.strictEqual(b.ingekort, true);
  assert.ok(b.tekst.length < 1700, 'voorleestekst geknipt');
  assert.ok(m.gevraagd[0].length === 1, 'Moet iets doorgegeven');
});

test('/smal/te-lezen: één punt met de volle tekst; foute sleutel 400; weg 404; onleesbaar 503; geen module 404', async function () {
  const m = maak();
  const r = await m.deel.teLezenSmal({ sleutel: 't:bbbbbbbbbbbbbbbb' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.punt.tekst, LANG);
  assert.strictEqual((await m.deel.teLezenSmal({ sleutel: '../x' })).status, 400);
  assert.strictEqual((await m.deel.teLezenSmal({ sleutel: 't:cccccccccccccccc' })).status, 404, 'Moet iets-punt niet via sleutel');
  assert.strictEqual((await maak({ fout: true }).deel.teLezenSmal({})).status, 503);
  assert.strictEqual((await maak({ geenModule: true }).deel.teLezenSmal({})).status, 404);
});

test('/smal/te-lezen: bedrading in server.js en smalActie', function () {
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const sm = fs.readFileSync(path.join(ROOT, 'server-delen/smal-state-smal-sync.js'), 'utf8');
  assert.ok(/[{,] 'te-lezen': 60[,}]/.test(srv), 'grens in SMAL_GRENS');
  assert.ok(!/SMAL_ALLEEN_PAS = new Set\([^)]*'te-lezen'/.test(srv), 'opent met de Socev-sleutel');
  assert.ok(/get teLezenSmal\(\) \{ return teLezenSmal; \}/.test(srv), 'getter naar het smal-deel');
  const blok = sm.slice(sm.indexOf("if (actie === 'te-lezen')"), sm.indexOf("if (actie === 'afgevinkt')"));
  assert.ok(blok.length > 0 && /S\.teLezenSmal\(d\)/.test(blok));
  assert.ok(!/tekst|titel/.test(blok.slice(blok.indexOf('schrijfLog'))), 'leeslog zonder inhoud');
});
