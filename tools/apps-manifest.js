#!/usr/bin/env node
// tools/apps-manifest.js — één kaartje (manifest) per App (wv4727, systeemreview 8-12 punt C1c, stap 1: pod-kant).
// WAAROM. Een nieuwe App raakte 13–15 plekken met de hand (gemeten aan HoldingLener); een vergeten plek gaf stille uitval of rood bij
// iedere andere agent. Nu staat wat een App op de pod registreert in apps/<id>.json, en deze generator schrijft de vier registerplekken:
//   code-apps.js  — de registerregel van OVIS Code ({"id": "<id>", …} in const APPS)
//   app-vast.js   — '<id>' in const APP_IDS (als app_ids true)
//   uitrol.sh     — de releasebestanden als woord in de regel RELEASE_OPTIONEEL="…"
//   vj-groep.js   — <id>: '<groep>' in const MODULE (als vj_groep gezet)
// Bijwerken OP ZIJN PLEK (geen gemarkeerd blok): uitrol.sh stap 1a, test/release-lijst.sh, ± 90 toetsen en socev-app appsVolgorde.test.ts
// lezen deze lijsten met vaste patronen; een andere vorm breekt die of laat een oudere uitrol.sh een bestand stil vergeten (ontwerp:
// mk-scripts/systeemreview-0812/bouw/c1c/ontwerp.md, Codex GO-MET-WIJZIGINGEN, ZOU 1+2 verwerkt).
// Gebruik:  node tools/apps-manifest.js --schrijf   (werk de vier bestanden bij; idempotent)
//           node tools/apps-manifest.js --toets     (exit 1 bij een fout of als --schrijf iets zou wijzigen; schrijft niets)
//           node tools/apps-manifest.js --droog     (toon wat --schrijf zou doen)
//           --wortel <map>  (andere repo-wortel, voor de toets)
// Grens: routes in server.js, test/socev-app-poort.sh en de vault zijn nog handwerk (C1g). De app-kant (modules.ts, Icoon.tsx, ringkaart.ts)
// komt sinds C1c-2 (wv4730) uit het app-blok, via socev-app scripts/apps-kaartjes.mjs; App.tsx, api.ts en styles.css blijven schermcode.
'use strict';
const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z][a-z-]{1,29}$/;   // geen cijfers: socev-app appsVolgorde.test.ts leest APP_IDS met '([a-z-]+)' (review ZOU 2)
const BESTAND_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CODE_GROEPEN = ['kern', 'app', 'site', 'lokaal', 'olares'];
const VJ_GROEPEN = ['todo', 'personeel', 'agenda', 'geld', 'intake', 'nza', 'onderhoud', 'lezen'];
const TOPVELDEN = ['id', 'naam', 'code_apps', 'app_ids', 'release', 'uitleg_release', 'vj_groep', 'app', 'opmerking'];
// De Apps van vóór 9-12-2026 zonder kaartje (APP_IDS ∪ code-apps groep "app", min holdinglener). Deze lijst mag alleen krimpen:
// test/apps-manifest.test.js houdt een bevroren kopie (review ZOU 1). Een App die een kaartje krijgt, gaat hier uit.
const HANDWERK = ['pma', 'vastgoed', 'bandjes', 'financien', 'gezondheid', 'facturen', 'docplan', 'bestanden', 'pot', 'pot-afschriften',
  'studio', 'broedstoof', 'memorylane', 'tripper', 'gambia', 'tabula', 'kalender', 'shopper', 'osint', 'pakjes', 'ghawa', 'beleggen', 'imagine',
  'personeelsscherm', 'mediatheek', 'harvester', 'flock', 'verbruik', 'tokencounter', 'sleutelbos', 'mail', 'ovis-nza', 'cijfer-meester',
  'secondbrain', 'ovis-docs', 'intake', 'forum', 'energie', 'besluiten'];

function leesKaartjes(wortel) {
  const map = path.join(wortel, 'apps'), uit = [], fouten = [];
  if (!fs.existsSync(map)) return { kaartjes: uit, fouten: fouten };
  fs.readdirSync(map).filter(function (n) { return n.endsWith('.json'); }).sort().forEach(function (n) {
    let k;
    try { k = JSON.parse(fs.readFileSync(path.join(map, n), 'utf8')); } catch (e) { fouten.push('apps/' + n + ': geen geldige JSON (' + e.message + ')'); return; }
    const f = keurKaartje(k, n, wortel);
    if (f.length) { f.forEach(function (x) { fouten.push('apps/' + n + ': ' + x); }); return; }
    uit.push(k);
  });
  const eigenaar = {};
  uit.forEach(function (k) {
    (k.release || []).forEach(function (b) {
      if (eigenaar[b]) fouten.push('releasebestand ' + b + ' staat in twee kaartjes: ' + eigenaar[b] + ', ' + k.id);
      eigenaar[b] = k.id;
    });
    if (HANDWERK.indexOf(k.id) >= 0) fouten.push(k.id + ' heeft een kaartje en staat nog in HANDWERK (tools/apps-manifest.js): haal hem uit de handwerklijst');
  });
  return { kaartjes: uit, fouten: fouten };
}

function keurKaartje(k, bestandsnaam, wortel) {
  const f = [];
  if (!k || typeof k !== 'object' || Array.isArray(k)) return ['geen object'];
  Object.keys(k).forEach(function (x) { if (TOPVELDEN.indexOf(x) < 0) f.push('onbekend veld ' + x + ' (toegestaan: ' + TOPVELDEN.join(', ') + ')'); });
  if (!ID_RE.test(String(k.id))) f.push('id ongeldig (^[a-z][a-z-]{1,29}$): ' + k.id);
  else if (bestandsnaam !== k.id + '.json') f.push('bestandsnaam moet ' + k.id + '.json zijn');
  if (typeof k.naam !== 'string' || !k.naam.trim()) f.push('naam ontbreekt');
  const c = k.code_apps;
  if (!c || typeof c !== 'object' || Array.isArray(c)) f.push('code_apps ontbreekt (de registerregel van OVIS Code)');
  else {
    if ('id' in c || 'naam' in c) f.push('code_apps: id en naam staan bovenin het kaartje, niet in code_apps');
    if (CODE_GROEPEN.indexOf(c.groep) < 0) f.push('code_apps.groep ongeldig: ' + c.groep);
  }
  if (k.app_ids !== undefined && typeof k.app_ids !== 'boolean') f.push('app_ids moet true of false zijn');
  if (k.release !== undefined) {
    if (!Array.isArray(k.release)) f.push('release moet een lijst zijn');
    else k.release.forEach(function (b) {
      if (typeof b !== 'string' || !BESTAND_RE.test(b) || b.indexOf('..') >= 0) f.push('releasebestand ongeldig (platte bestandsnaam): ' + b);
      else if (!fs.existsSync(path.join(wortel, b))) f.push('releasebestand bestaat niet in de repo: ' + b);
    });
  }
  if (k.uitleg_release !== undefined && (typeof k.uitleg_release !== 'object' || Array.isArray(k.uitleg_release) ||
    Object.keys(k.uitleg_release).some(function (b) { return (k.release || []).indexOf(b) < 0; }))) f.push('uitleg_release: alleen bestanden uit release');
  if (k.vj_groep !== undefined && VJ_GROEPEN.indexOf(k.vj_groep) < 0) f.push('vj_groep ongeldig: ' + k.vj_groep + ' (' + VJ_GROEPEN.join('|') + ')');
  if (k.app !== undefined && (typeof k.app !== 'object' || Array.isArray(k.app))) f.push('app moet een object zijn');
  else if (k.app !== undefined) f.push.apply(f, valideerApp(k.app));
  return f;
}

// C1c-2 (wv4730): het app-blok voedt in socev-app de catalogusregel (modules.ts), het icoon (Icoon.tsx) en de skillgroep (ringkaart.ts);
// de generator staat daar (scripts/apps-kaartjes.mjs). Hier alleen de vorm, zodat een typfout al op de pod rood is.
const APP_VELDEN = ['tegel', 'plek', 'kort', 'uitleg', 'stuurbaar', 'standaard_vast', 'icoon', 'skill', 'skill_groep'];
const APP_PLEKKEN = ['overzicht', 'intake', 'apps', 'brain', 'code', 'machinekamer'];
const PAD_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/;
function valideerApp(a) {
  const f = [];
  Object.keys(a).forEach(function (x) { if (APP_VELDEN.indexOf(x) < 0) f.push('app: onbekend veld ' + x + ' (toegestaan: ' + APP_VELDEN.join(', ') + ')'); });
  if (a.tegel !== undefined && !/^[a-z][a-z0-9-]{1,29}$/.test(String(a.tegel))) f.push('app.tegel ongeldig: ' + a.tegel);
  if (a.plek !== undefined && APP_PLEKKEN.indexOf(a.plek) < 0) f.push('app.plek ongeldig: ' + a.plek + ' (' + APP_PLEKKEN.join('|') + ')');
  ['kort', 'uitleg', 'skill_groep'].forEach(function (x) { if (a[x] !== undefined && (typeof a[x] !== 'string' || !a[x].trim() || /[\n\r]/.test(a[x]))) f.push('app.' + x + ' moet een niet-lege regel tekst zijn'); });
  if (a.uitleg !== undefined && a.plek === undefined) f.push('app.uitleg zonder app.plek: de catalogusregel heeft een plek nodig');
  ['stuurbaar', 'standaard_vast'].forEach(function (x) { if (a[x] !== undefined && typeof a[x] !== 'boolean') f.push('app.' + x + ' moet true of false zijn'); });
  if (a.icoon !== undefined && (!Array.isArray(a.icoon) || !a.icoon.length || a.icoon.some(function (d) { return typeof d !== 'string' || !PAD_RE.test(d); }))) f.push('app.icoon: lijst SVG-paden (alleen padletters, cijfers, spatie, punt, komma, min)');
  if (a.skill !== undefined && !/^[a-z0-9][a-z0-9-]{1,60}$/.test(String(a.skill))) f.push('app.skill ongeldig: ' + a.skill);
  if (a.skill_groep !== undefined && a.skill === undefined) f.push('app.skill_groep zonder app.skill');
  return f;
}

// json.dumps-stijl (", " en ": ", geen ASCII-escape), zoals de regels in code-apps.js
function dump(v) {
  if (Array.isArray(v)) return '[' + v.map(dump).join(', ') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).map(function (x) { return JSON.stringify(x) + ': ' + dump(v[x]); }).join(', ') + '}';
  return JSON.stringify(v);
}
function codeRegel(k) {
  const o = { id: k.id, naam: k.naam };
  Object.keys(k.code_apps).forEach(function (x) { o[x] = k.code_apps[x]; });
  return '  ' + dump(o) + ',';
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Elke stap: (tekst, kaartje) → { tekst, wat[] } of gooit een Error met een leesbare reden.
function zetCodeApps(t, k) {
  const begin = t.indexOf('\nconst APPS = [\n');
  if (begin < 0) throw new Error('code-apps.js: const APPS = [ niet gevonden');
  const eind = t.indexOf('\n];\n', begin);
  if (eind < 0) throw new Error('code-apps.js: einde van APPS niet gevonden');
  const regel = codeRegel(k), blok = t.slice(begin, eind + 1);
  const re = new RegExp('\\n  \\{"id": ' + escRe(JSON.stringify(k.id)) + ',[^\\n]*\\n', 'g');
  const raak = blok.match(re) || [];
  if (raak.length > 1) throw new Error('code-apps.js: ' + k.id + ' staat ' + raak.length + '× in APPS');
  if (raak.length === 1) {
    if (raak[0] === '\n' + regel + '\n') return { tekst: t, wat: [] };
    const nieuw = blok.replace(re, '\n' + regel + '\n');
    return { tekst: t.slice(0, begin) + nieuw + t.slice(eind + 1), wat: ['code-apps.js: registerregel ' + k.id + ' gelijkgezet aan het kaartje'] };
  }
  return { tekst: t.slice(0, eind + 1) + regel + '\n' + t.slice(eind + 1), wat: ['code-apps.js: registerregel ' + k.id + ' toegevoegd'] };
}
function zetAppIds(t, k) {
  if (!k.app_ids) return { tekst: t, wat: [] };
  const m = /const APP_IDS = \[([^\]]*)\];/.exec(t);
  if (!m) throw new Error('app-vast.js: const APP_IDS = [...]; niet gevonden');
  if (new RegExp("'" + escRe(k.id) + "'").test(m[1])) return { tekst: t, wat: [] };
  const i = m.index + m[0].length - 2;   // vóór de ]
  return { tekst: t.slice(0, i) + ", '" + k.id + "'" + t.slice(i), wat: ['app-vast.js: ' + k.id + ' in APP_IDS gezet'] };
}
function zetRelease(t, k) {
  if (!k.release || !k.release.length) return { tekst: t, wat: [] };
  const re = /^RELEASE_OPTIONEEL="([^"$]*)"$/m, m = re.exec(t);
  if (!m) throw new Error('uitrol.sh: de letterlijke regel RELEASE_OPTIONEEL="…" niet gevonden');
  if ((t.match(/^RELEASE_OPTIONEEL="[^"$]*"$/mg) || []).length !== 1) throw new Error('uitrol.sh: RELEASE_OPTIONEEL="…" staat niet precies één keer letterlijk');
  const woorden = m[1].split(/\s+/).filter(Boolean), mist = k.release.filter(function (b) { return woorden.indexOf(b) < 0; });
  if (!mist.length) return { tekst: t, wat: [] };
  const regel = 'RELEASE_OPTIONEEL="' + m[1] + (m[1] ? ' ' : '') + mist.join(' ') + '"';
  return { tekst: t.slice(0, m.index) + regel + t.slice(m.index + m[0].length), wat: ['uitrol.sh: ' + mist.join(', ') + ' in RELEASE_OPTIONEEL gezet'] };
}
function zetVjGroep(t, k) {
  if (!k.vj_groep) return { tekst: t, wat: [] };
  const begin = t.indexOf('\nconst MODULE = {');
  if (begin < 0) throw new Error('vj-groep.js: const MODULE = { niet gevonden');
  const eind = t.indexOf('\n};', begin);
  if (eind < 0) throw new Error('vj-groep.js: einde van MODULE niet gevonden');
  const blok = t.slice(begin, eind);
  const sleutel = /^[a-z_$][a-z0-9_$]*$/i.test(k.id) ? k.id : "'" + k.id + "'";
  const re = new RegExp("([\\s{,])(?:" + escRe(k.id) + "|'" + escRe(k.id) + "')\\s*:\\s*'([a-z-]+)'", 'g');
  const raak = [];
  let m;
  while ((m = re.exec(blok))) raak.push(m);
  if (raak.length > 1) throw new Error('vj-groep.js: ' + k.id + ' staat ' + raak.length + '× in MODULE');
  if (raak.length === 1) {
    if (raak[0][2] === k.vj_groep) return { tekst: t, wat: [] };
    const nieuw = blok.slice(0, raak[0].index) + raak[0][1] + sleutel + ": '" + k.vj_groep + "'" + blok.slice(raak[0].index + raak[0][0].length);
    return { tekst: t.slice(0, begin) + nieuw + t.slice(eind), wat: ['vj-groep.js: ' + k.id + ' → ' + k.vj_groep] };
  }
  return { tekst: t.slice(0, eind) + '\n  ' + sleutel + ": '" + k.vj_groep + "'," + t.slice(eind), wat: ['vj-groep.js: ' + k.id + ": '" + k.vj_groep + "' toegevoegd"] };
}

const DOELEN = [['code-apps.js', zetCodeApps], ['app-vast.js', zetAppIds], ['uitrol.sh', zetRelease], ['vj-groep.js', zetVjGroep]];

// Ratel: elke App (APP_IDS ∪ code-apps groep "app") heeft een kaartje of staat in HANDWERK.
function ratel(wortel, teksten, kaartjes) {
  const ids = new Set(), f = [];
  const m = /const APP_IDS = \[([^\]]*)\];/.exec(teksten['app-vast.js'] || '');
  if (m) (m[1].match(/'([^']+)'/g) || []).forEach(function (x) { ids.add(x.slice(1, -1)); });
  const c = teksten['code-apps.js'] || '', b = c.indexOf('\nconst APPS = ['), e = c.indexOf('\n];\n', b);
  const re = /\n  \{"id": "([^"]+)", "naam": "[^"]*", "groep": "app"/g;
  let x;
  const blok = b >= 0 && e > b ? c.slice(b, e + 1) : '';
  while ((x = re.exec(blok))) ids.add(x[1]);
  const met = new Set(kaartjes.map(function (k) { return k.id; }));
  Array.from(ids).sort().forEach(function (id) {
    if (!met.has(id) && HANDWERK.indexOf(id) < 0) f.push('App ' + id + ' heeft geen kaartje: maak apps/' + id + '.json (zie apps/holdinglener.json) en draai node tools/apps-manifest.js --schrijf');
  });
  return f;
}

function verwerk(wortel) {
  const r = leesKaartjes(wortel), teksten = {}, origineel = {}, wat = [], fouten = r.fouten.slice();
  DOELEN.forEach(function (d) { teksten[d[0]] = origineel[d[0]] = fs.readFileSync(path.join(wortel, d[0]), 'utf8'); });
  r.kaartjes.forEach(function (k) {
    DOELEN.forEach(function (d) {
      try { const u = d[1](teksten[d[0]], k); teksten[d[0]] = u.tekst; wat.push.apply(wat, u.wat); } catch (e) { fouten.push(k.id + ': ' + e.message); }
    });
  });
  fouten.push.apply(fouten, ratel(wortel, teksten, r.kaartjes));
  const gewijzigd = DOELEN.map(function (d) { return d[0]; }).filter(function (n) { return teksten[n] !== origineel[n]; });
  return { kaartjes: r.kaartjes, teksten: teksten, gewijzigd: gewijzigd, wat: wat, fouten: fouten };
}

function hoofd(argv) {
  const a = argv.slice(2), wi = a.indexOf('--wortel');
  const wortel = wi >= 0 ? path.resolve(a[wi + 1]) : path.resolve(__dirname, '..');
  const modus = a.indexOf('--schrijf') >= 0 ? 'schrijf' : a.indexOf('--droog') >= 0 ? 'droog' : a.indexOf('--toets') >= 0 ? 'toets' : null;
  if (!modus) { process.stderr.write('gebruik: node tools/apps-manifest.js --schrijf|--toets|--droog [--wortel <map>]\n'); return 2; }
  const v = verwerk(wortel);
  v.fouten.forEach(function (f) { console.log('ROOD  ' + f); });
  if (modus === 'schrijf' && !v.fouten.length) {
    v.gewijzigd.forEach(function (n) { fs.writeFileSync(path.join(wortel, n), v.teksten[n]); });
    v.wat.forEach(function (w) { console.log('gezet  ' + w); });
    console.log('apps-manifest: ' + v.kaartjes.length + ' kaartje(s), ' + v.gewijzigd.length + ' bestand(en) bijgewerkt');
    return 0;
  }
  if (modus === 'schrijf') { console.log('apps-manifest: niets geschreven (eerst de fouten hierboven)'); return 1; }
  if (modus === 'droog') { v.wat.forEach(function (w) { console.log('zou    ' + w); }); return v.fouten.length ? 1 : 0; }
  // toets
  v.wat.forEach(function (w) { console.log('ROOD  handwerk wijkt af van het kaartje: ' + w + ' (wijzig apps/<id>.json, niet het bestand, en draai node tools/apps-manifest.js --schrijf)'); });
  const rood = v.fouten.length + v.wat.length;
  console.log('apps-manifest: ' + v.kaartjes.length + ' kaartje(s), ' + HANDWERK.length + ' App(s) nog handwerk, ' + (rood ? rood + ' rood' : 'groen'));
  return rood ? 1 : 0;
}

module.exports = { verwerk: verwerk, keurKaartje: keurKaartje, valideerApp: valideerApp, codeRegel: codeRegel, dump: dump, HANDWERK: HANDWERK, ID_RE: ID_RE, VJ_GROEPEN: VJ_GROEPEN };
if (require.main === module) process.exitCode = hoofd(process.argv);
