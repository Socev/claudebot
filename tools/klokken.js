#!/usr/bin/env node
'use strict';
// ── wv4731 (systeemreview 8-12, punt C1d): één planner-register ──
// Waarom: er waren vier manieren van plannen (n8n-rooster, pod-klok, setInterval-klokken in de pod-code, werkvoorraad-reeksen) en alleen de
// n8n-kant werd tegen het register (werkers.js) gehouden (Data Manager DM12). Een nieuwe klok in server.js kwam er zonder register in.
// Deze toets houdt elke setInterval-plek in de pod-code tegen het register: hij hoort bij een werker (werkers.js, veld klokken), is een
// huishoudtimer die niets plant (werkers.js KLOK_INTERN, met reden), of staat op de handwerklijst van vóór 9-12 (klokken-handwerk.txt) die
// per sleutel alleen mag krimpen t.o.v. de bevroren basis (tools/klokken-basis-0912.json; Codex MOET 1). Verder: elke pod-klok is een
// n8n-werker en een reeks begint met machinekamer:.
// Sleutel = <bestand>:<naam>: het eerste argument als dat een naam is, anders de eerste aangeroepen naam in de terugroepfunctie (taalwoorden
// overgeslagen). Grof maar stabiel tegen verschuivende regels; een herschreven regel kan een andere sleutel geven: dan rood met uitleg.
// Restrisico (bewust): recursieve setTimeout, Python en mk-scripts ziet hij niet. Ontwerp + review: mk-scripts/systeemreview-0812/bouw/c1d/.
// Gebruik: node tools/klokken.js --toets | --lijst [--json]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WORTEL = path.join(__dirname, '..');
const HANDWERK_BESTAND = 'klokken-handwerk.txt';
const BASIS_BESTAND = path.join('tools', 'klokken-basis-0912.json');
// sha256 van de bevroren basis (9-12-2026). Nooit ophogen: de basis is de stand van vóór het register; nieuw = register.
const BASIS_SHA = '4252ceff774348a50ed1309bab1ad6a9b9414364c5bcddb89a482a8d7c0c08c3';
const OVERSLAAN = new Set(['test', 'tools', 'node_modules', '.git', '.github', 'docs']);
const TAAL = new Set(['function', 'if', 'try', 'catch', 'return', 'Promise', 'resolve', 'setTimeout', 'async', 'await', 'new', 'typeof', 'Date',
  'String', 'Number', 'JSON', 'Math', 'console', 'then', 'for', 'while', 'switch', 'Boolean', 'Array']);

function bestanden(wortel, rel, uit) {
  for (const n of fs.readdirSync(path.join(wortel, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + n.name : n.name;
    if (n.isDirectory()) { if (!OVERSLAAN.has(n.name) && !n.name.startsWith('.')) bestanden(wortel, r, uit); }
    else if (/\.(c|m)?js$/.test(n.name)) uit.push(r);
  }
  return uit;
}
function sleutelUit(na) {
  const d = /^\s*([A-Za-z_$][\w$.]*)\s*,/.exec(na);
  if (d) return d[1];
  const re = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g;
  let x;
  while ((x = re.exec(na))) { const n = x[1]; if (!TAAL.has(n) && !TAAL.has(n.split('.')[0])) return n; }
  return '?';
}
// scan(wortel) → { '<bestand>:<naam>': [regel, …] }
function scan(wortel) {
  const uit = {};
  for (const f of bestanden(wortel, '', []).sort()) {
    const s = fs.readFileSync(path.join(wortel, f), 'utf8');
    const re = /\bsetInterval\s*\(/g;
    let m;
    while ((m = re.exec(s))) {
      const begin = s.lastIndexOf('\n', m.index) + 1, voor = s.slice(begin, m.index);
      if (/^\s*(\/\/|\*)/.test(voor)) continue;                       // commentaarregel
      if (/\/\/[^'"`]*$/.test(voor) && !/['"`]/.test(voor)) continue; // na // op dezelfde regel, zonder tekenreeks ervoor
      const k = f + ':' + sleutelUit(s.slice(m.index + m[0].length, m.index + m[0].length + 400));
      (uit[k] = uit[k] || []).push(s.slice(0, m.index).split('\n').length);
    }
  }
  return uit;
}
function tel(lijst) { const t = {}; lijst.forEach(function (k) { t[k] = (t[k] || 0) + 1; }); return t; }
function leesHandwerk(wortel) {
  const p = path.join(wortel, HANDWERK_BESTAND);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').map(function (r) { return r.replace(/#.*$/, '').trim(); }).filter(Boolean);
}

// keur({ code, werkers, intern, handwerk, basis, podKlok, basisSha }) → { fouten: [], telling: {} }  (puur, voor de toets)
function keur(o) {
  const f = [];
  const geduid = [];   // sleutels uit werkers (klokken)
  const doel = {};
  (o.werkers || []).forEach(function (w) {
    if (w.klokken !== undefined) {
      if (w.n8n) f.push('werker ' + w.id + ' draait in n8n maar heeft klokken: klokken horen alleen bij pod-werkers');
      if (!Array.isArray(w.klokken) || !w.klokken.every(function (k) { return typeof k === 'string' && /^[\w./-]+:[\w$.?]+$/.test(k); })) f.push('werker ' + w.id + ': klokken is een lijst sleutels <bestand>:<naam>');
      else w.klokken.forEach(function (k) { geduid.push(k); doel[k] = w.id; });
    }
    if (w.reeks !== undefined && !(typeof w.reeks === 'string' && /^machinekamer:[a-z0-9-]+$/.test(w.reeks))) f.push('werker ' + w.id + ': reeks is een labelvoorvoegsel machinekamer:<naam>');
  });
  const intern = o.intern || {};
  Object.keys(intern).forEach(function (k) {
    if (!(typeof intern[k] === 'string' && intern[k].trim().length >= 8)) f.push('KLOK_INTERN ' + k + ': reden ontbreekt of te kort');
    if (doel[k]) f.push(k + ' staat zowel bij werker ' + doel[k] + ' als in KLOK_INTERN');
  });
  const hw = tel(o.handwerk || []), basis = o.basis || {}, code = o.code || {};
  if (o.basisSha && o.basisShaVerwacht && o.basisSha !== o.basisShaVerwacht) f.push('de bevroren basis ' + BASIS_BESTAND + ' is gewijzigd: die mag nooit veranderen (nieuwe klok = register)');
  Object.keys(hw).forEach(function (k) {
    if (!(k in basis)) f.push(k + ' staat in ' + HANDWERK_BESTAND + ' maar niet in de basis van 9-12: een nieuwe klok hoort in het register (werkers.js klokken of KLOK_INTERN), niet op de handwerklijst');
    else if (hw[k] > basis[k]) f.push(k + ' staat ' + hw[k] + '× in ' + HANDWERK_BESTAND + ', de basis van 9-12 had ' + basis[k] + '×: de handwerklijst mag alleen krimpen');
    if (doel[k] || intern[k]) f.push(k + ' is geduid (' + (doel[k] ? 'werker ' + doel[k] : 'KLOK_INTERN') + ') en staat nog in ' + HANDWERK_BESTAND + ': haal hem uit de handwerklijst');
  });
  const mag = tel(geduid);
  Object.keys(intern).forEach(function (k) { mag[k] = (mag[k] || 0) + Number.MAX_SAFE_INTEGER / 4; });   // intern: elk aantal (huishouden)
  Object.keys(hw).forEach(function (k) { mag[k] = (mag[k] || 0) + hw[k]; });
  Object.keys(code).forEach(function (k) {
    const n = code[k].length;
    if (!mag[k]) f.push('nieuwe klok buiten het register: ' + k + ' (regel ' + code[k].join(', ') + '). Zet de sleutel bij zijn werker in werkers.js (veld klokken; nieuwe werker = nieuwe regel in POD met rooster) of, als hij niets plant, in KLOK_INTERN met reden');
    else if (n > mag[k]) f.push(k + ' staat ' + n + '× in de code (regel ' + code[k].join(', ') + '), het register kent ' + mag[k] + '×: de extra klok hoort bij een werker (klokken) of in KLOK_INTERN');
  });
  geduid.concat(Object.keys(intern), Object.keys(hw)).forEach(function (k) {
    if (!code[k]) f.push(k + ' staat in het register maar niet (meer) in de code: weghalen (of de sleutel bijwerken als de regel herschreven is)');
  });
  const ids = new Set((o.werkers || []).filter(function (w) { return w.n8n; }).map(function (w) { return w.n8n; }));
  (o.podKlok || []).forEach(function (k) { if (!ids.has(k.id)) f.push('pod-klok ' + k.klok + ' (' + k.id + ') is geen n8n-werker in werkers.js'); });
  const plekken = Object.keys(code).reduce(function (a, k) { return a + code[k].length; }, 0);
  const plekWerker = Object.keys(code).reduce(function (a, k) { return a + Math.min(code[k].length, tel(geduid)[k] || 0); }, 0);
  const plekIntern = Object.keys(code).reduce(function (a, k) { return a + (intern[k] ? code[k].length : 0); }, 0);
  return { fouten: Array.from(new Set(f)), telling: { plekken: plekken, bij_werker: plekWerker, intern: plekIntern, handwerk: (o.handwerk || []).length,
    sleutels: Object.keys(code).length } };
}

function laad(wortel) {
  const W = require(path.join(wortel, 'werkers.js'));
  const PK = require(path.join(wortel, 'pod-klok.js'));
  const bp = path.join(wortel, BASIS_BESTAND);
  const ruw = fs.existsSync(bp) ? fs.readFileSync(bp) : Buffer.from('{}');
  return { code: scan(wortel), werkers: W.WERKERS, intern: W.KLOK_INTERN || {}, handwerk: leesHandwerk(wortel), basis: JSON.parse(String(ruw)),
    basisSha: crypto.createHash('sha256').update(ruw).digest('hex'), basisShaVerwacht: BASIS_SHA, podKlok: PK.KLOKKEN };
}

// telling voor Ploeg.md (werkers.js markdown); faalt stil naar null
function telling(wortel) { try { return keur(laad(wortel || WORTEL)).telling; } catch (e) { return null; } }

function main(argv) {
  const o = laad(WORTEL);
  if (argv.includes('--lijst')) {
    const doel = {};
    o.werkers.forEach(function (w) { (w.klokken || []).forEach(function (k) { doel[k] = 'werker ' + w.id; }); });
    const hw = new Set(o.handwerk);
    const rijen = Object.keys(o.code).sort().map(function (k) { return { sleutel: k, regels: o.code[k], bij: doel[k] || (o.intern[k] ? 'intern: ' + o.intern[k] : hw.has(k) ? 'handwerk' : 'BUITEN REGISTER') }; });
    if (argv.includes('--json')) console.log(JSON.stringify(rijen, null, 1));
    else rijen.forEach(function (r) { console.log(r.sleutel.padEnd(44) + ' ' + String(r.regels.join(',')).padEnd(14) + ' ' + r.bij); });
    return 0;
  }
  if (argv.includes('--toets')) {
    const r = keur(o);
    r.fouten.forEach(function (x) { console.log('ROOD  ' + x); });
    const t = r.telling;
    console.log('klokken: ' + t.plekken + ' setInterval-plekken (' + t.sleutels + ' sleutels): ' + t.bij_werker + ' bij een werker, ' + t.intern + ' intern, ' +
      t.handwerk + ' nog handwerk; ' + (r.fouten.length ? r.fouten.length + ' rood' : 'groen'));
    return r.fouten.length ? 1 : 0;
  }
  console.error('gebruik: node tools/klokken.js --toets | --lijst [--json]');
  return 2;
}

module.exports = { scan: scan, sleutelUit: sleutelUit, keur: keur, laad: laad, telling: telling, HANDWERK_BESTAND: HANDWERK_BESTAND, BASIS_BESTAND: BASIS_BESTAND };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
