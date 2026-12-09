#!/usr/bin/env bash
# wv4456 (David 01-12-2026, "ik kan dit nergens afvinken"): een klus in OVIS Code is met één tik af te vinken.
#  A. appCodeKlussen (code-apps.js pod) zet af: true alleen bij een rij die open of geblokkeerd is en niet loopt of gesloten staat;
#     klaar met een open vraag, gestart, mislukt en vervallen = af false. Kruisproef: zonder de statusgrens wordt A rood.
#  B. POST /app/agents/rij (server.js appAgentsRij, vm-knipsel): met bron ovis-code zegt p_door "<apparaat>, OVIS Code" (komt zo in de
#     notitie van de rij: "app (<apparaat>, OVIS Code): Hoeft niet meer"); zonder bron ongewijzigd; een andere bron telt niet.
# Verzonnen proefgegevens; raakt niets buiten het geheugen. Gebruik: bash test/ovis-code-klus-af.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), vm = require('vm');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); }
const C = require('./code-apps.js');
const SRC = require(require('path').resolve('test/server-bron.js')).plat();
(async function () {
// ── A ──
const LABEL = 'machinekamer:crisis-proef';
toets('A proeflabel valt bij een app', C.appVanLabel(LABEL) === 'crisis', C.appVanLabel(LABEL));
const items = [
  { id: 9001, label: LABEL, status: 'geblokkeerd' },   // wacht op jou (kaart open)
  { id: 9002, label: LABEL, status: 'open' },          // in de wacht
  { id: 9003, label: LABEL, status: 'gestart' },       // loopt
  { id: 9004, label: LABEL, status: 'klaar' },         // klaar met open vraag = wacht op jou
  { id: 9005, label: LABEL, status: 'mislukt' },       // vastgelopen
  { id: 9006, label: LABEL, status: 'vervallen' },     // gesloten vandaag
  { id: 9007, label: 'machinekamer:zonder-app-xyz', status: 'open' } ];
const indeling = { wacht_op_jou: [{ wv: 9001, onderwerp: 'A' }, { wv: 9004, onderwerp: 'D' }], loopt: [{ wv: 9003, onderwerp: 'C' }],
  vastgelopen: [{ wv: 9005, onderwerp: 'E' }], in_de_wacht: [{ wv: 9002, onderwerp: 'B' }, { wv: 9007, onderwerp: 'G' }], gesloten: [{ wv: 9006, onderwerp: 'F' }] };
const S = { CODE_APPS: C, CODE_WERK: { gewijzigdBij: function () {} }, appStaat: {}, appMoetLog: null,
  appWerkvoorraad: async function () { return { items: items, stand: {} }; }, appGeschiedenisRuw: async function () { return { items: [] }; },
  appVjPunten: async function () { return []; }, appMoetIets: async function () { return []; }, appVjAfgeleid: async function () { return {}; },
  appAgentsReg: function () { return {}; }, appDradenUit: function () { return indeling; }, logError: function () {} };
async function meetA(code) {
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: require, __dirname: process.cwd(), console: console, process: process, Buffer: Buffer, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval });
  const P = mod.exports.pod(S);
  const per = await P.appCodeKlussen({ id: 'proef' });
  return Object.fromEntries((per.crisis || []).map(function (k) { return [k.wv, k.af]; }));
}
const CA = fs.readFileSync('code-apps.js', 'utf8');
const af = await meetA(CA);
toets('A af alleen bij open/geblokkeerd, niet bij loopt, klaar, mislukt of vervallen', JSON.stringify(af) === JSON.stringify({ 9001: true, 9002: true, 9003: false, 9004: false, 9005: false, 9006: false }), af);
toets('A klus zonder app komt niet in de lijst', !Object.prototype.hasOwnProperty.call(af, 9007));
const zonder = CA.replace("(status[d.wv] === 'open' || status[d.wv] === 'geblokkeerd')", 'true');
toets('A kruisproef: statusgrens uit de kopie gehaald', zonder !== CA);
const afZ = await meetA(zonder);
toets('A kruisproef: zonder statusgrens krijgen klaar en mislukt een knop (de toets bijt)', afZ[9004] === true && afZ[9005] === true, afZ);
// ── B ──
const knip = function (naam) { const i = SRC.indexOf('async function ' + naam + '('); const j = SRC.indexOf('\n}\n', i); return SRC.slice(i, j + 3); };
const fouttabel = SRC.match(/const APP_AGENTS_STUUR_FOUT = \{[\s\S]*?\};\n/)[0];
async function meetB(body, a) {
  const rpc = [], uit = {};
  const ctx = vm.createContext({ APP_AGENTS_STUUR_PER_UUR: 40, appStaat: {}, appRolOk: async function () { return true; }, appTeller: function () { return true; },
    appSbRpc: async function (fn, b) { rpc.push({ fn: fn, b: b }); return { ok: true, id: b.p_id, actie: b.p_actie, status: 'vervallen', wachters: 1 }; },
    appWeiger: function (res, st, t) { uit.st = st; uit.t = t; }, appStuur: function (res, st, j) { uit.st = st; uit.j = j; }, logError: function () {} });
  vm.runInContext(fouttabel + knip('appAgentsRij') + '\nthis.f = appAgentsRij;', ctx);
  const res = { _app: {} };
  await ctx.f({}, res, a, body);
  return { rpc: rpc, uit: uit, reden: res._app.reden };
}
const b1 = await meetB({ wv: 4279, actie: 'weg', bron: 'ovis-code' }, { naam: 'Telefoon David', id: 'x' });
toets('B bron ovis-code: één aanroep mk_werkvoorraad_app_stuur weg met p_door "<apparaat>, OVIS Code"', b1.rpc.length === 1 && b1.rpc[0].fn === 'mk_werkvoorraad_app_stuur' && b1.rpc[0].b.p_actie === 'weg' && b1.rpc[0].b.p_door === 'Telefoon David, OVIS Code', b1.rpc);
toets('B antwoord 200 met wachters; auditreden noemt OVIS Code', b1.uit.st === 200 && b1.uit.j.wachters === 1 && /OVIS Code/.test(b1.reden), b1);
const b2 = await meetB({ wv: 4279, actie: 'weg' }, { naam: 'Telefoon David', id: 'x' });
toets('B zonder bron ongewijzigd (Agents)', b2.rpc[0].b.p_door === 'Telefoon David' && !/OVIS Code/.test(b2.reden), b2.rpc);
const b3 = await meetB({ wv: 4279, actie: 'weg', bron: 'iets-anders' }, { naam: 'A'.repeat(60), id: 'x' });
toets('B andere bron telt niet; apparaatnaam blijft ≤ 40 tekens', b3.rpc[0].b.p_door === 'A'.repeat(40), b3.rpc);
const b4 = await meetB({ wv: 4279, actie: 'terug', bron: 'ovis-code' }, { naam: 'Telefoon David', id: 'x' });
toets('B Zet terug vanuit OVIS Code gaat over dezelfde route', b4.rpc[0].b.p_actie === 'terug' && b4.uit.st === 200, b4.rpc);
console.log('\n' + goed + ' groen, ' + fouten + ' rood');
process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  onverwachte fout: ' + (e && e.stack || e)); process.exit(1); });
JS
