'use strict';
// wv5167: Opknappen/Inkleuren zonder gezichtsmodel (gezichtSnoei, gezichtFout) en het levensteken van ComfyUI. Raakt /opt/data niet.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
process.chdir(path.join(__dirname, '..'));
const S = require('../studio.js');
let goed = 0, rood = 0;
function toets(n, ok, x) { if (ok) goed++; else rood++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? ' [' + JSON.stringify(x).slice(0, 400) + ']' : '')); }
const flow = (aan) => ({ 1: { class_type: 'LoadImage', inputs: { image: 'studio/fotoherstel-invoer.png' } }, 2: { class_type: 'DDColor_Colorize', inputs: { image: ['1', 0], checkpoint: 'a.pth' } },
  g1: { class_type: 'FaceRestoreModelLoader', inputs: { model_name: 'cf.pth' } }, g2: { class_type: 'FaceRestoreCFWithModel', inputs: { facerestore_model: ['g1', 0], image: ['2', 0] } },
  g3: { class_type: 'ImageBlend', inputs: { image1: ['2', 0], image2: ['g2', 0], blend_factor: 0.35 } },
  g4: { class_type: 'ComfySwitchNode', inputs: { switch: aan, on_false: ['2', 0], on_true: ['g3', 0] } }, 3: { class_type: 'PreviewImage', inputs: { images: ['g4', 0] } } });
const info = (m) => ({ FaceRestoreModelLoader: { python_module: 'custom_nodes.facerestore_cf', input: { required: { model_name: [m] } } } });
const uit = S.gezichtSnoei(flow(false)), aan = S.gezichtSnoei(flow(true));
toets('1 uit: alleen laden, inkleuren en uitvoer over', Object.keys(uit).sort().join() === '1,2,3' && uit[3].inputs.images[0] === '2', uit);
toets('2 aan: gezichtsknopen blijven, uitvoer via g3', !!aan.g1 && !!aan.g2 && !!aan.g3 && !aan.g4 && aan[3].inputs.images[0] === 'g3', aan);
toets('3 zonder model: uit geeft geen fout, aan zegt wat wel werkt', S.gezichtFout(uit, info([])) === null && /Zet Gezichten op "uit"/.test(S.gezichtFout(aan, info([])) || ''));
toets('4 met model: aan geeft geen fout', S.gezichtFout(aan, info(['cf.pth'])) === null);
const ander = { a: { class_type: 'X', inputs: {} }, s: { class_type: 'ComfySwitchNode', inputs: { switch: false, on_false: ['a', 0], on_true: ['a', 0] } }, u: { class_type: 'PreviewImage', inputs: { images: ['s', 0] } } };
toets('5 een flow zonder gezichtsknoop blijft hetzelfde object', S.gezichtSnoei(ander) === ander);
const koppel = flow(false); koppel.g4.inputs.switch = ['1', 0];
toets('6 een schakelaar aan een andere knoop blijft staan', !!S.gezichtSnoei(koppel).g4 && !!S.gezichtSnoei(koppel).g1);
const oud = flow(false); S.gezichtSnoei(oud);
toets('7 de invoer verandert niet', JSON.stringify(oud) === JSON.stringify(flow(false)));
(async function () {
  let antwoord = [200, { system: { comfyui_version: '0.48.0' } }], n = 0, primair = true, nu = 1e12, stuk = false;
  const srv = http.createServer(function (q, r) { r.writeHead(antwoord[0], { 'Content-Type': 'application/json' }); r.end(JSON.stringify(antwoord[1])); });
  await new Promise(function (k) { srv.listen(0, '127.0.0.1', k); });
  const st = S.maak({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'wv5167-')), bewaar: function () {}, primair: function () { return primair; }, sleutel: async function () { return null; }, nu: function () { return nu; },
    log: function () {}, fout: function () {}, comfyUrl: 'http://127.0.0.1:' + srv.address().port, hartslag: async function () { if (stuk) throw new Error('db'); n++; } });
  await st._comfyLeeft(); toets('8 draait: één stempel', n === 1, n);
  await st._comfyLeeft(); toets('9 binnen 10 min geen tweede', n === 1, n);
  nu += 11 * 60000; antwoord = [503, { error: 'ComfyUI Unavailable' }]; await st._comfyLeeft(); toets('10 uit (503): geen stempel', n === 1, n);
  antwoord = [200, {}]; await st._comfyLeeft(); toets('11 200 zonder ComfyUI-versie: geen stempel', n === 1, n);
  antwoord = [200, { system: { comfyui_version: '0.48.0' } }]; primair = false; await st._comfyLeeft(); toets('12 passieve kant: geen stempel', n === 1, n);
  primair = true; await st._comfyLeeft(); toets('13 weer aan: meteen een stempel', n === 2, n);
  nu += 11 * 60000; stuk = true; await st._comfyLeeft(); stuk = false; nu += 6 * 60000; await st._comfyLeeft(); toets('14 databankfout: na 5 min opnieuw', n === 3, n);
  st.stopTimers(); srv.close();
  console.log(rood + ' ROOD, ' + goed + ' GROEN'); process.exit(rood ? 1 : 0);
})();
