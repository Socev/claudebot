// test/apps-manifest.test.js — één kaartje per App (wv4727, systeemreview C1c). Draait in CI en in de snelle kern (uitrolpoort).
// Kruisproeven in een kopie: handwerk dat afwijkt is rood, --schrijf herstelt, een nieuwe App zonder kaartje is rood, met kaartje groen.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const WORTEL = path.join(__dirname, '..');
const TOOL = path.join(WORTEL, 'tools', 'apps-manifest.js');
const AM = require(TOOL);
const DOELEN = ['code-apps.js', 'app-vast.js', 'uitrol.sh', 'vj-groep.js'];
// Bevroren kopie van de handwerklijst op 9-12-2026 (review ZOU 1): de lijst in de tool mag alleen krimpen.
const HANDWERK_9_12 = ['pma', 'vastgoed', 'bandjes', 'financien', 'gezondheid', 'facturen', 'docplan', 'bestanden', 'pot', 'pot-afschriften',
  'studio', 'broedstoof', 'memorylane', 'tripper', 'gambia', 'tabula', 'kalender', 'shopper', 'osint', 'pakjes', 'ghawa', 'beleggen', 'imagine',
  'personeelsscherm', 'mediatheek', 'harvester', 'flock', 'verbruik', 'tokencounter', 'sleutelbos', 'mail', 'ovis-nza', 'cijfer-meester',
  'secondbrain', 'ovis-docs', 'intake', 'forum', 'energie', 'besluiten'];

function kopie() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-manifest-'));
  DOELEN.forEach(function (n) { fs.copyFileSync(path.join(WORTEL, n), path.join(d, n)); });
  fs.mkdirSync(path.join(d, 'apps'));
  fs.readdirSync(path.join(WORTEL, 'apps')).forEach(function (n) { fs.copyFileSync(path.join(WORTEL, 'apps', n), path.join(d, 'apps', n)); });
  // releasebestanden van de kaartjes moeten bestaan
  fs.readdirSync(path.join(d, 'apps')).filter(function (n) { return n.endsWith('.json'); }).forEach(function (n) {
    (JSON.parse(fs.readFileSync(path.join(d, 'apps', n), 'utf8')).release || []).forEach(function (b) { fs.writeFileSync(path.join(d, b), '// leeg\n'); });
  });
  return d;
}
function draai(d, modus) {
  try { return { code: 0, uit: execFileSync('node', [TOOL, modus, '--wortel', d], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status, uit: String(e.stdout || '') + String(e.stderr || '') }; }
}
function wijzig(d, n, f) { const p = path.join(d, n); fs.writeFileSync(p, f(fs.readFileSync(p, 'utf8'))); }

test('de repo zelf is groen en --schrijf zou niets wijzigen', function () {
  const v = AM.verwerk(WORTEL);
  assert.deepStrictEqual(v.fouten, []);
  assert.deepStrictEqual(v.gewijzigd, [], 'afgeleide bestanden wijken af van apps/*.json: draai node tools/apps-manifest.js --schrijf');
  assert.ok(v.kaartjes.some(function (k) { return k.id === 'holdinglener'; }), 'proefkaartje holdinglener');
});

test('handwerklijst alleen krimpen; vj-groepen gelijk aan vj-groep.js', function () {
  AM.HANDWERK.forEach(function (id) { assert.ok(HANDWERK_9_12.indexOf(id) >= 0, id + ' is aan HANDWERK toegevoegd: maak een kaartje'); });
  assert.deepStrictEqual(AM.VJ_GROEPEN.slice().sort(), require(path.join(WORTEL, 'vj-groep.js')).IDS.slice().sort());
});

test('het kaartje beschrijft de registerregel letterlijk (zelfde vorm als code-apps.js)', function () {
  const k = JSON.parse(fs.readFileSync(path.join(WORTEL, 'apps', 'holdinglener.json'), 'utf8'));
  const t = fs.readFileSync(path.join(WORTEL, 'code-apps.js'), 'utf8');
  assert.ok(t.indexOf('\n' + AM.codeRegel(k) + '\n') >= 0);
  const C = require(path.join(WORTEL, 'code-apps.js'));
  assert.deepStrictEqual(C.toets(), []);
});

test('kruisproef: releasebestand met de hand weg → rood; --schrijf zet het terug', function () {
  const d = kopie();
  wijzig(d, 'uitrol.sh', function (s) { return s.replace(/^(RELEASE_OPTIONEEL="[^"$]*) holdinglener-rapport\.js/m, '$1'); });
  const r = draai(d, '--toets');
  assert.strictEqual(r.code, 1, r.uit);
  assert.match(r.uit, /holdinglener-rapport\.js in RELEASE_OPTIONEEL/);
  assert.strictEqual(draai(d, '--schrijf').code, 0);
  assert.match(fs.readFileSync(path.join(d, 'uitrol.sh'), 'utf8'), /^RELEASE_OPTIONEEL="[^"$]* holdinglener-rapport\.js"$/m);
  assert.strictEqual(draai(d, '--toets').code, 0);
});

test('kruisproef: registerregel met de hand gewijzigd → rood; --schrijf herstelt op dezelfde plek', function () {
  const d = kopie();
  const voor = fs.readFileSync(path.join(d, 'code-apps.js'), 'utf8');
  wijzig(d, 'code-apps.js', function (s) { return s.replace('Al Davids leningen op één plek', 'Leningen'); });
  assert.strictEqual(draai(d, '--toets').code, 1);
  assert.strictEqual(draai(d, '--schrijf').code, 0);
  assert.strictEqual(fs.readFileSync(path.join(d, 'code-apps.js'), 'utf8'), voor);
});

test('kruisproef: APP_IDS of vj-groep met de hand weg/anders → rood; --schrijf herstelt', function () {
  const d = kopie();
  wijzig(d, 'app-vast.js', function (s) { return s.replace(/, '[a-z-]+'\];/, '];'); });   // wv4886: de laatste App met kaartje eraf (--schrijf zet hem achteraan terug)
  wijzig(d, 'vj-groep.js', function (s) { return s.replace("holdinglener: 'geld'", "holdinglener: 'todo'"); });
  const r = draai(d, '--toets');
  assert.strictEqual(r.code, 1);
  assert.match(r.uit, /APP_IDS/);
  assert.match(r.uit, /holdinglener → geld/);
  assert.strictEqual(draai(d, '--schrijf').code, 0);
  DOELEN.forEach(function (n) { assert.strictEqual(fs.readFileSync(path.join(d, n), 'utf8'), fs.readFileSync(path.join(WORTEL, n), 'utf8'), n); });
});

test('kruisproef: nieuwe App zonder kaartje → rood; met kaartje → alle vier plekken, idempotent, en de modules laden', function () {
  const d = kopie();
  wijzig(d, 'app-vast.js', function (s) { return s.replace(", 'holdinglener'", ", 'holdinglener', 'proefapp'"); });
  const r = draai(d, '--toets');
  assert.strictEqual(r.code, 1);
  assert.match(r.uit, /App proefapp heeft geen kaartje/);
  wijzig(d, 'app-vast.js', function (s) { return s.replace(", 'proefapp'", ''); });
  fs.writeFileSync(path.join(d, 'proefapp.js'), '// leeg\n');
  fs.writeFileSync(path.join(d, 'apps', 'proefapp.json'), JSON.stringify({
    id: 'proefapp', naam: 'Proefapp',
    code_apps: { groep: 'app', wat: 'Proef', waar: 'app › Apps', adressen: [], inlog: false, repos: ['socev-app', 'claudebot'], pages: [], workers: [],
      code: '`proefapp.js`', voorvoegsels: ['proefapp'], register: [], vraagt_ja: '', scherm: 'proefapp' },
    app_ids: true, release: ['proefapp.js'], vj_groep: 'onderhoud', app: { tegel: 'proefapp' } }));
  assert.strictEqual(draai(d, '--schrijf').code, 0);
  assert.strictEqual(draai(d, '--toets').code, 0);
  assert.strictEqual(AM.verwerk(d).gewijzigd.length, 0, 'idempotent');
  const C = require(path.join(d, 'code-apps.js'));
  assert.ok(C.app('proefapp'));
  assert.deepStrictEqual(C.toets(), []);
  assert.ok(require(path.join(d, 'app-vast.js')).APP_IDS.indexOf('proefapp') >= 0);
  const g = require(path.join(d, 'vj-groep.js')).groepVan({ titel: 'x', herkomst: { module: 'proefapp' } });
  assert.strictEqual(g.groep, 'onderhoud');
  assert.strictEqual(g.waarom, 'module');
  const u = fs.readFileSync(path.join(d, 'uitrol.sh'), 'utf8');
  assert.match(u, /^RELEASE_OPTIONEEL="[^"$]* proefapp\.js"$/m);
  // de lezer van socev-app appsVolgorde.test.ts ziet hem ook
  const m = /const APP_IDS = (\[[^\]]*\])/.exec(fs.readFileSync(path.join(d, 'app-vast.js'), 'utf8'));
  assert.ok([...m[1].matchAll(/'([a-z-]+)'/g)].map(function (x) { return x[1]; }).indexOf('proefapp') >= 0);
});

test('fouten in een kaartje: onbekend veld, cijfer in id, bestaand bestand, dubbel eigendom, ook in HANDWERK', function () {
  const d = kopie();
  const goed = JSON.parse(fs.readFileSync(path.join(d, 'apps', 'holdinglener.json'), 'utf8'));
  fs.writeFileSync(path.join(d, 'apps', 'app2.json'), JSON.stringify({ id: 'app2', naam: 'x', code_apps: { groep: 'app' } }));
  fs.writeFileSync(path.join(d, 'apps', 'pma.json'), JSON.stringify({ id: 'pma', naam: 'PMA', code_apps: { groep: 'app' }, relese: [], release: ['holdinglener.js', 'bestaat-niet.js'] }));
  const r = draai(d, '--toets');
  assert.strictEqual(r.code, 1);
  assert.match(r.uit, /id ongeldig/);
  assert.match(r.uit, /onbekend veld relese/);
  assert.match(r.uit, /bestaat niet in de repo: bestaat-niet\.js/);
  assert.strictEqual(draai(d, '--schrijf').code, 1, 'bij fouten schrijft --schrijf niets');
  fs.unlinkSync(path.join(d, 'apps', 'app2.json'));
  fs.writeFileSync(path.join(d, 'apps', 'pma.json'), JSON.stringify({ id: 'pma', naam: 'PMA', code_apps: { groep: 'app' }, release: ['holdinglener.js'] }));
  const r2 = draai(d, '--toets');
  assert.match(r2.uit, /holdinglener\.js staat in twee kaartjes/);
  assert.match(r2.uit, /pma heeft een kaartje en staat nog in HANDWERK/);
  assert.ok(goed.id === 'holdinglener');
});

test('app-blok (C1c-2, wv4730): de velden voor socev-app worden op de pod al gekeurd', function () {
  const goed = JSON.parse(fs.readFileSync(path.join(WORTEL, 'apps', 'holdinglener.json'), 'utf8')).app;
  assert.deepStrictEqual(AM.valideerApp(goed), []);
  const f = AM.valideerApp({ tegl: 'x', tegel: 'X!', plek: 'ergens', uitleg: 'a\nb', stuurbaar: 'ja', icoon: ['<script>'], skill_groep: 'Geld' }).join('\n');
  ['onbekend veld tegl', 'app.tegel ongeldig', 'app.plek ongeldig', 'app.uitleg moet', 'app.stuurbaar', 'app.icoon', 'skill_groep zonder app.skill'].forEach(function (w) {
    assert.ok(f.indexOf(w) >= 0, w + ' ontbreekt in: ' + f);
  });
  assert.match(AM.valideerApp({ uitleg: 'x' }).join('\n'), /uitleg zonder app\.plek/);
});
