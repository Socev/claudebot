'use strict';
// wv4733 (C1g): server.js is opgedeeld; een App-blok staat nu in server-delen/<naam>.js (tools/knip-deel.js). Een toets die de tekst van
// server.js doorzoekt of er een stuk uit knipt, leest daarom server.js + alle delen samen. Gebruik: const s = require('./server-bron.js')();
const fs = require('fs');
const path = require('path');
module.exports = function serverBron(wortel) {
  const w = wortel || path.join(__dirname, '..');
  const d = path.join(w, 'server-delen');
  const delen = fs.existsSync(d) ? fs.readdirSync(d).filter(function (f) { return /\.js$/.test(f); }).sort() : [];
  return [fs.readFileSync(path.join(w, 'server.js'), 'utf8')].concat(delen.map(function (f) { return fs.readFileSync(path.join(d, f), 'utf8'); })).join('\n');
};
