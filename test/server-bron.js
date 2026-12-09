'use strict';
// wv4733 (C1g): server.js is opgedeeld; een App-blok staat nu in server-delen/<naam>.js (tools/knip-deel.js). Een toets die de tekst van
// server.js doorzoekt of er een stuk uit knipt, leest daarom server.js + alle delen samen. Gebruik: const s = require('./server-bron.js').plat();
// wv4735 (C1g-2): require('./server-bron.js').plat() geeft server.js met elk deel teruggevouwen op zijn laadplek (knipsel in plaats van de
// drie laadregels, S.<naam> weer <naam>): dezelfde tekst als vóór het knippen. Voor toetsen die een blok tussen twee merktekens knippen en
// in een vm draaien; zij hoeven dan alleen de leesregel te wisselen. Faalt het terugvouwen (vorm van een deel onbekend): een fout, geen gok.
const fs = require('fs');
const path = require('path');
function lijst(w) {
  const d = path.join(w, 'server-delen');
  return fs.existsSync(d) ? fs.readdirSync(d).filter(function (f) { return /^[a-z][a-z0-9-]*\.js$/.test(f); }).sort() : [];
}
module.exports = function serverBron(wortel) {
  const w = wortel || path.join(__dirname, '..');
  const d = path.join(w, 'server-delen');
  return [fs.readFileSync(path.join(w, 'server.js'), 'utf8')].concat(lijst(w).map(function (f) { return fs.readFileSync(path.join(d, f), 'utf8'); })).join('\n');
};
// Het knipsel van een deel, met de getter-namen terug als gewone naam.
function knipsel(tekst, f) {
  const r = tekst.split('\n');
  const begin = r.indexOf('module.exports = function maak(S) {');
  if (begin < 0) throw new Error('server-bron.plat: ' + f + ' heeft geen maak(S)-kop');
  let i = begin + 1;
  if (!/^ {2}const __dirname = S\.podMap, require = S\.require;/.test(r[i] || '')) throw new Error('server-bron.plat: ' + f + ': regel na de kop onbekend');
  i++;
  if (/^ {2}const \{ [^}]* \} = S;$/.test(r[i] || '')) i++;
  let getters = [];
  const g = /^ {2}\/\/ via S\.<naam> \([^)]*\): (.*)$/.exec(r[i] || '');
  if (g) { getters = g[1].split(',').map(function (x) { return x.trim(); }).filter(Boolean); i++; }
  let eind = r.length - 1;
  while (eind > i && r[eind] === '') eind--;
  if (r[eind] !== '};' || !/^ {2}return \{ [^}]* \};$/.test(r[eind - 1] || '')) throw new Error('server-bron.plat: ' + f + ' eindigt niet met return { … }; };');
  let t = r.slice(i, eind - 1).join('\n');
  for (const n of getters) {
    const e = n.replace(/\$/g, '\\$');
    t = t.replace(new RegExp('(^|[^\\w$.])' + e + ': S\\.' + e + '(?![\\w$])', 'g'), '$1' + n + ': ' + n)
      .replace(new RegExp('(^|[^\\w$.])S\\.' + e + '(?![\\w$])', 'g'), '$1' + n);
  }
  return t;
}
module.exports.plat = function plat(wortel) {
  const w = wortel || path.join(__dirname, '..');
  let s = fs.readFileSync(path.join(w, 'server.js'), 'utf8');
  for (const f of lijst(w)) {
    const naam = f.replace(/\.js$/, '');
    const r = s.split('\n');
    const b = r.findIndex(function (x) { return x.indexOf("laadDeel('" + naam + "',") >= 0; });
    if (b < 1 || r[b - 1].indexOf('// ── ' + naam + ': verhuisd naar server-delen/' + naam + '.js') !== 0) throw new Error('server-bron.plat: laadregels van ' + naam + ' niet gevonden');
    const c = r[b + 1] || '';
    if (!/^const \{ [^}]* \} = \w+Deel;$/.test(c) && c !== '// (server.js gebruikt niets terug)') throw new Error('server-bron.plat: uitpakregel van ' + naam + ' onbekend');
    s = r.slice(0, b - 1).concat([knipsel(fs.readFileSync(path.join(w, 'server-delen', f), 'utf8'), f)], r.slice(b + 2)).join('\n');
  }
  return s;
};
