'use strict';
// tools/nevo-maak.js — wv5321: maakt nevo.json (voedingswaarden voor OVIS Preventor) uit het csv-bestand van het RIVM.
// Bron: https://www.rivm.nl/nederlands-voedingsstoffenbestand/toegang-nevo-gegevens/aanvragen-dataset (NEVO2025_v9.0.csv). Licentie CC BY 4.0 (voorwaarden
// van 11-12-2026): overnemen mag met bronvermelding; de getallen zelf blijven zoals het RIVM ze geeft. Alleen de kolommen die Preventor gebruikt.
// Gebruik: node tools/nevo-maak.js <NEVO2025_v9.0.csv> > nevo.json     Een nieuwe uitgave van het RIVM: opnieuw draaien, de toets telt de regels.
const fs = require('fs');
const regels = fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((r) => r.split('|').map((v) => v.replace(/^"|"$/g, '').trim()));
const kop = regels.shift(), k = (n) => { const i = kop.findIndex((x) => x === n || x.startsWith(n)); if (i < 0) throw new Error('kolom ontbreekt: ' + n); return i; };
const K = { groep: k('Voedingsmiddelgroep'), code: k('NEVO-code'), naam: k('Voedingsmiddelnaam'), per: k('Hoeveelheid'), kcal: k('ENERCC'), eiwit: k('PROT (g)'), kh: k('CHO (g)'), vet: k('FAT (g)'), vezel: k('FIBT'), alcohol: k('ALC') };
const getal = (v) => (v === '' ? null : Number(v.replace(',', '.')));
const groepen = [], rijen = regels.map((r) => {
  if (r.length !== kop.length) throw new Error('regel met ' + r.length + ' velden bij code ' + r[K.code]);
  if (!groepen.includes(r[K.groep])) groepen.push(r[K.groep]);
  return [Number(r[K.code]), r[K.naam], groepen.indexOf(r[K.groep]), r[K.per].replace('per ', ''), getal(r[K.kcal]), getal(r[K.eiwit]), getal(r[K.kh]), getal(r[K.vet]), getal(r[K.vezel]), getal(r[K.alcohol])];
});
process.stdout.write('{"bron":"Nederlands Voedingsstoffenbestand, NEVO-online versie 2025/9.0, Rijksinstituut voor Volksgezondheid en Milieu (RIVM). Licentie: CC BY 4.0",\n"velden":["code","naam","groep","per","kcal","eiwit","kh","vet","vezel","alcohol"],\n"groepen":' + JSON.stringify(groepen) + ',\n"rijen":[\n' + rijen.map((r) => JSON.stringify(r)).join(',\n') + '\n]}\n');
