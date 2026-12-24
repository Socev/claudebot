'use strict';
// wv4702 (systeemreview 8-12, bouwlijst A4): seintje-rust.js (wachtlus na een beurt, rust tussen seintjes) en de koppeling in server.js.
// Verzonnen tijden; geen netwerk.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const R = require('../seintje-rust.js');
const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
const MIN = 60 * 1000;

test('wachtlus: gezien = stil, bezig = wacht, weg = stuur, 30 min = stuur', function () {
  const start = 1e12;
  const b = (o) => R.wachtBeslis(Object.assign({ start: start, nu: start + 30000, gezien: false, laatsteInvoer: start, vragerVast: false, bezigNu: false }, o));
  assert.strictEqual(b({ gezien: true }), 'stil');
  assert.strictEqual(b({ gezien: true, nu: start + 40 * MIN }), 'stil');                     // gezien wint ook na de grens
  assert.strictEqual(b({ bezigNu: true }), 'wacht');
  assert.strictEqual(b({ nu: start + 90000, laatsteInvoer: start }), 'wacht');               // 1,5 min stil: nog wachten
  assert.strictEqual(b({ nu: start + 2 * MIN, laatsteInvoer: start }), 'stuur');             // 2 min stil (telefoon/laptop)
  assert.strictEqual(b({ nu: start + 2 * MIN, laatsteInvoer: start, vragerVast: true }), 'wacht');   // spreekkamer: 15 min
  assert.strictEqual(b({ nu: start + 14 * MIN, laatsteInvoer: start, vragerVast: true }), 'wacht');
  assert.strictEqual(b({ nu: start + 15 * MIN, laatsteInvoer: start, vragerVast: true }), 'stuur');
  assert.strictEqual(b({ nu: start + 29 * MIN, laatsteInvoer: start + 28 * MIN, bezigNu: true }), 'wacht');
  assert.strictEqual(b({ nu: start + 30 * MIN, laatsteInvoer: start + 29 * MIN, bezigNu: true }), 'stuur');   // nooit ongezien zonder seintje
  assert.strictEqual(b({ nu: start + 3 * MIN, laatsteInvoer: 0 }), 'stuur');                 // geen invoer bekend = weg
});

test('rust: vorig seintje onbeantwoord = overslaan; invoer sinds, storing, rust:false, oud of van vóór de pod = sturen', function () {
  const nu = Date.parse('2026-12-09T06:05:00Z'), start = Date.parse('2026-12-09T02:00:00Z');
  const laatst = { op: '2026-12-09T06:00:00.000Z', status: 201 };
  const r = (o) => R.rustOverslaan(Object.assign({ soort: 'antwoord', laatst: laatst, podStart: start, nu: nu, actiefSinds: () => false }, o));
  assert.strictEqual(r({}), true);                                                    // ochtend: Voor jou 07:00, ochtendbericht 07:05
  assert.strictEqual(r({ soort: 'vraag' }), true);
  assert.strictEqual(r({ soort: 'voorjou' }), true);
  assert.strictEqual(r({ soort: undefined }), true);
  assert.strictEqual(r({ actiefSinds: (op) => op === Date.parse(laatst.op) && false }), true);
  assert.strictEqual(r({ actiefSinds: () => true }), false);                         // hij keek sinds het vorige seintje
  assert.strictEqual(r({ soort: 'storing' }), false);                                // storing zoemt altijd
  assert.strictEqual(r({ rust: false }), false);                                     // antwoord op zijn eigen vraag (Codex MOET 1)
  assert.strictEqual(r({ laatst: null }), false);
  assert.strictEqual(r({ laatst: { op: laatst.op, status: 404 } }), false);         // niet bezorgd = er ligt niets op zijn scherm
  assert.strictEqual(r({ laatst: { op: laatst.op, status: 0 } }), false);
  assert.strictEqual(r({ laatst: { op: 'kapot', status: 201 } }), false);
  assert.strictEqual(r({ podStart: Date.parse('2026-12-09T06:01:00Z') }), false);    // vóór deze pod: activiteit onbekend
  assert.strictEqual(r({ nu: Date.parse('2026-12-09T09:00:00Z') }), false);           // 3 u: weer zoemen
  assert.strictEqual(r({ nu: Date.parse('2026-12-09T08:59:00Z') }), true);
  // actiefSinds krijgt het tijdstip van het vorige seintje
  let gevraagd = null;
  r({ actiefSinds: (op) => { gevraagd = op; return false; } });
  assert.strictEqual(gevraagd, Date.parse(laatst.op));
});

test('server.js: rust in appPushAlle, wachtlus in appPushNaBeurt, eigen antwoorden rust:false, audit push-stil', function () {
  const alle = src.slice(src.indexOf('async function appPushAlle('), src.indexOf('// ── wv4702 (systeemreview 8-12, bouwlijst A4): wachtlus en rust'));
  assert.match(alle, /if \(appSeintjeRust\(p\.apparaten\[id\], extra\)\) \{ rust\+\+; appAudit\(\{ route: 'push-stil'/);
  assert.match(alle, /continue; \}\n    uit\.push\(await appPushStuur\(id, reden, null, extra\)\);/);
  const na = src.slice(src.indexOf('function appPushNaBeurt('), src.indexOf('// ── wv804: één meldingenkanaal fase 3'));
  assert.match(na, /\{ soort: soort, rust: false, items: items \} : \{ rust: false \}/);
  assert.match(na, /if \(!bezig\) return stuur\(\);/);
  assert.match(na, /appPushWachtlus\(jobId, Date\.now\(\), vast, stuur\);/);
  assert.match(na, /va\.soort === 'vast'/);
  assert.match(src, /appPushAlle\('antwoord', 'studio ' \+ taakId, function \(id\) \{ return appPushMag\(id\); \}, \{ soort: 'antwoord', rust: false \}\)/);
  assert.match(src, /appPushAlle\('antwoord', 'imagine', function \(id\) \{ return appPushMag\(id\); \}, \{ soort: 'antwoord', rust: false \}\)/);
  // de Voor jou-momenten en berichten krijgen geen rust:false (die mogen rusten)
  const vj = src.slice(src.indexOf('async function appVjSeintTik('), src.indexOf('\n}\n', src.indexOf('async function appVjSeintTik(')));   // wv4793: hele functie
  assert.match(vj, /\{ soort: 'voorjou'[^\n]*\}\);/);   // wv4740: + onderwerp/later
  assert.doesNotMatch(vj.split('\n').filter((r) => /soort: 'voorjou'/.test(r)).join('\n'), /rust: false/);
  // berichtPushNu: een rust-overslag is niet mislukt
  assert.match(src, /uit\.rust \? \{ rust: uit\.rust \} : \{\}/);
});

// De koppeling los gedraaid: appPushAlle + appSeintjeRust + appLaatsteInvoer met nep-omgeving
function knip(naam, asyncFn) {
  const kop = (asyncFn ? 'async function ' : 'function ') + naam + '(';
  const i = src.indexOf(kop);
  assert.ok(i >= 0, naam);
  const j = src.indexOf('\n}\n', i);
  return src.slice(i, j + 2);
}
test('appPushAlle: tweede seintje zonder invoer ertussen rust, na invoer weer sturen; storing en rust:false altijd', async function () {
  const code = [knip('appPushAlle', true), knip('appLaatsteInvoer'), knip('appSeintjeRust'), knip('SRUST')].join('\n');
  const audit = [], verstuurd = [];
  const push = { apparaten: { pix: { soorten: ['antwoord', 'zoem'], endpoint: 'x', laatst: null } } };
  const appStaat = { aanwezig: {} };
  const ctx = {
    appRolOk: async () => true, appPushLees: () => push, logError: () => {}, appAudit: (o) => audit.push(o),
    appStuur: null, appStaat: appStaat, path: path, __dirname: path.join(__dirname, '..'), require: require,
    appGoedkeurder: () => ({ id: 'pix' }), appRegister: () => ({}), berichtNieuwLaatst: () => ({}),
    appPushStuur: async (id, reden, poets, extra) => { verstuurd.push(reden); push.apparaten[id].laatst = { op: new Date().toISOString(), status: 201, soort: extra && extra.soort }; return { ok: true }; },
  };
  ctx.fs = { existsSync: (f) => f === '/proef/uit' && uit };
  let uit = false;
  const f = new Function(...Object.keys(ctx), "let SEINTJE_RUST_MOD; const SEINTJE_RUST_UIT = '/proef/uit'; const APP_PUSH_POD_START = Date.now() - 1000;\n" + code + '\nreturn appPushAlle;')(...Object.values(ctx));
  let u = await f('antwoord', 'voor jou 07:00', null, { soort: 'voorjou' });
  assert.strictEqual(u.length, 1);
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'antwoord' });             // ochtendbericht kort erna: rust
  assert.strictEqual(u.length, 0); assert.strictEqual(u.rust, 1);
  assert.strictEqual(audit[0].route, 'push-stil'); assert.match(audit[0].reden, /^rust antwoord hoofd/);
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'storing' });               // storing: wel
  assert.strictEqual(u.length, 1);
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'antwoord', rust: false });   // eigen antwoord: wel
  assert.strictEqual(u.length, 1);
  await new Promise((ok) => setTimeout(ok, 5));
  appStaat.aanwezig.pc = Date.now();                                                   // David tikte op de pc
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'vraag' });
  assert.strictEqual(u.length, 1);
  assert.deepStrictEqual(verstuurd, ['voor jou 07:00', 'antwoord hoofd', 'antwoord hoofd', 'antwoord hoofd']);
  // terugzetschakelaar: met het uit-bestand geen rust (oud gedrag)
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'antwoord' });
  assert.strictEqual(u.length, 0);
  uit = true;
  u = await f('antwoord', 'antwoord hoofd', null, { soort: 'antwoord' });
  assert.strictEqual(u.length, 1);
});
