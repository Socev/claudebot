#!/usr/bin/env node
'use strict';
// ── wv4733 (systeemreview 8-12, punt C1g): server.js opdelen, één vast patroon ──
// Waarom: server.js is ± 43.700 regels; elke klus leest en wijzigt hetzelfde bestand. Een App-blok (route, smal, tik, hulpfuncties) gaat
// daarom als geheel naar server-delen/<naam>.js. Het knipsel blijft regel voor regel gelijk (git diff --color-moved ziet het als verhuizing);
// alleen de kop (wat het uit server.js gebruikt) en de staart (wat server.js ervan gebruikt) zijn nieuw. Zie server-delen/LEESMIJ.md.
// Hoe: ESLint no-undef (standaardtoets, geen eigen parser) vindt de vrije namen van het knipsel en daarna de namen die server.js mist.
//   - kop: functies uit server.js en constanten die vóór het knipsel al bestaan gaan als waarde mee (const { a, b } = S);
//     al het andere (let/var, een const van verderop) als getter; het knipsel leest die dan als S.<naam> (de enige herschrijving).
//   - staart: de namen die server.js nodig heeft gaan terug; server.js pakt ze op dezelfde plek uit (const { … } = laadDeel(…)),
//     zodat de laadvolgorde gelijk blijft. Een let die het knipsel zelf verandert en die server.js leest: niet ondersteund (stopt met uitleg).
// Gebruik:
//   node tools/knip-deel.js --knip <naam> --van <regel> --tot <regel> [--schrijf]   (zonder --schrijf: droog, toont kop en staart)
//   node tools/knip-deel.js --toets [--halen]   no-undef op server.js en server-delen/*.js, kop = gebruik, één laadDeel per deel
//   node tools/knip-deel.js --lijst              delen met regels, en server.js
// ESLint: KNIP_ESLINT=<map met node_modules/eslint>, anders de npx-cache van de pod, anders /tmp/knip-eslint (--halen installeert daar 10.16.0).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const WORTEL = process.env.KNIP_WORTEL || path.join(__dirname, '..');   // KNIP_WORTEL: alleen voor test/knip-deel.test.js
const DELEN = 'server-delen';
const NAAM_RE = /^[a-z][a-z0-9-]{1,40}$/;

function vindEslint(halen) {
  const kandidaten = [];
  if (process.env.KNIP_ESLINT) kandidaten.push(path.join(process.env.KNIP_ESLINT, 'node_modules'));
  try {
    const npx = '/opt/data/.npm/_npx';
    for (const d of fs.readdirSync(npx)) kandidaten.push(path.join(npx, d, 'node_modules'));
  } catch (e) { /* geen npx-cache */ }
  kandidaten.push('/tmp/knip-eslint/node_modules');
  const goed = function (nm) {
    try { const v = require(path.join(nm, 'eslint', 'package.json')).version; return parseInt(v, 10) >= 9 && fs.existsSync(path.join(nm, 'espree')) ? v : null; }
    catch (e) { return null; }
  };
  for (const nm of kandidaten) if (goed(nm)) return nm;
  if (halen) {
    cp.execFileSync('npm', ['i', '--no-save', '--no-audit', '--no-fund', '--prefix', '/tmp/knip-eslint', 'eslint@10.16.0'], { stdio: 'inherit' });
    if (goed('/tmp/knip-eslint/node_modules')) return '/tmp/knip-eslint/node_modules';
  }
  throw new Error('geen ESLint >= 9 gevonden (zet KNIP_ESLINT of draai met --halen)');
}
let ES = null;
function es(halen) {
  if (ES) return ES;
  const nm = vindEslint(halen);
  ES = { Linter: require(path.join(nm, 'eslint')).Linter, espree: require(path.join(nm, 'espree')) };
  return ES;
}
// De echte globale namen van deze node + de CommonJS-wrapper (require, module, …): geen lijst om bij te houden.
// Een naam die server.js zelf top-level declareert (crypto = require('crypto'), niet de WebCrypto-global) telt niet als global: een deel
// moet hem dan uit S halen, anders verwijst hij stil naar iets anders.
function globalen(zonder) {
  const g = {};
  for (const k of Object.getOwnPropertyNames(globalThis)) g[k] = 'readonly';
  for (const k of ['require', 'module', 'exports', '__dirname', '__filename']) g[k] = 'readonly';
  for (const k of Object.keys(zonder || {})) delete g[k];
  return g;
}
// no-undef → [{ naam, line, column }] (column 1-gebaseerd, zoals ESLint)
function onbekend(code, halen, zonder) {
  const l = new (es(halen).Linter)({ configType: 'flat' });
  const m = l.verify(code, { languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: globalen(zonder) }, rules: { 'no-undef': [2, { typeof: true }] } });
  const uit = [];
  for (const x of m) {
    if (x.fatal) throw new Error('parse: ' + x.message + ' (regel ' + x.line + ')');
    const n = /^'(.+)' is not defined\.$/.exec(x.message);
    if (n) uit.push({ naam: n[1], line: x.line, column: x.column });
  }
  return uit;
}
// wv4735 (C1g-2): top-level gebruik vóór de definitie (TDZ). Een functie in server.js was gehoist; na het knippen is hij een const op de
// laadplek. Geeft een eerder geladen deel (of top-level code) hem als waarde mee, dan crasht server.js bij het opstarten. ESLint
// no-use-before-define met functions/variables uit telt alleen gebruik in dezelfde (top-level) scope: precies wat bij het laden draait.
function voorDefinitie(code) {
  const l = new (es().Linter)({ configType: 'flat' });
  return l.verify(code, { languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs' }, rules: { 'no-use-before-define': [2, { functions: false, classes: false, variables: false }] } })
    .map(function (x) { const n = /^'(.+)' was used before it was defined\.$/.exec(x.message); return { naam: n ? n[1] : x.message, line: x.line }; });
}
function parse(code) { return es().espree.parse(code, { ecmaVersion: 'latest', sourceType: 'script', loc: true, range: true }); }
// Alle Identifier-knopen met hun ouder (voor: wordt er naar geschreven? is het een korte eigenschap { x }?)
function knopen(ast) {
  const uit = new Map();
  (function loop(n, ouder, sleutel) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'Identifier') uit.set(n.loc.start.line + ':' + (n.loc.start.column + 1), { n, ouder, sleutel });
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'range' || k === 'parent') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(function (c) { loop(c, n, k); });
      else if (v && typeof v.type === 'string') loop(v, n, k);
    }
  })(ast, null, null);
  return uit;
}
function patroonNamen(p, uit) {
  if (!p) return uit;
  if (p.type === 'Identifier') uit.push(p.name);
  else if (p.type === 'ObjectPattern') p.properties.forEach(function (q) { patroonNamen(q.type === 'RestElement' ? q.argument : q.value, uit); });
  else if (p.type === 'ArrayPattern') p.elements.forEach(function (q) { patroonNamen(q && q.type === 'RestElement' ? q.argument : q, uit); });
  else if (p.type === 'AssignmentPattern') patroonNamen(p.left, uit);
  return uit;
}
// Top-level declaraties: naam → { soort: function|const|let|var|class, regel }
function declaraties(ast) {
  const uit = {};
  for (const s of ast.body) {
    if (s.type === 'FunctionDeclaration' && s.id) uit[s.id.name] = { soort: 'function', regel: s.loc.start.line };
    else if (s.type === 'ClassDeclaration' && s.id) uit[s.id.name] = { soort: 'class', regel: s.loc.start.line };
    else if (s.type === 'VariableDeclaration') s.declarations.forEach(function (d) { patroonNamen(d.id, []).forEach(function (n) { uit[n] = { soort: s.kind, regel: s.loc.start.line }; }); });
  }
  return uit;
}
// Wordt naam ergens in ast beschreven (x = …, x++, x += …)? (grof: elke Identifier met die naam als doel)
function beschreven(ast, naam) {
  let ja = false;
  (function loop(n) {
    if (ja || !n || typeof n.type !== 'string') return;
    if ((n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === naam) ||
        (n.type === 'UpdateExpression' && n.argument.type === 'Identifier' && n.argument.name === naam)) { ja = true; return; }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'range') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(loop); else if (v && typeof v.type === 'string') loop(v);
    }
  })(ast);
  return ja;
}

// wv4735 (C1g-2): een deel krijgt server.js als parameter S; een knipsel dat zelf ergens een S declareert (const S = require(…),
// parameter S, catch (S)) schaduwt die. Een herschreven S.<naam> in die scope wijst dan stil naar de verkeerde S. Daarom: weigeren
// (knip) en rood (toets); hernoem de lokale S in het knipsel eerst (bv. SEPA, SB). → [regel, …]
function bindtS(ast, behalve) {
  const uit = [];
  const pat = function (p) { patroonNamen(p, []).forEach(function (n) { if (n === 'S') uit.push(p.loc.start.line); }); };
  (function loop(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n !== behalve) {
      if (n.type === 'VariableDeclarator') pat(n.id);
      else if (/^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type)) { if (n.id && n.id.name === 'S') uit.push(n.loc.start.line); n.params.forEach(pat); }
      else if (n.type === 'CatchClause' && n.param) pat(n.param);
      else if ((n.type === 'ClassDeclaration' || n.type === 'ClassExpression') && n.id && n.id.name === 'S') uit.push(n.loc.start.line);
    }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'range' || k === 'parent') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(loop); else if (v && typeof v.type === 'string') loop(v);
    }
  })(ast);
  return uit;
}

// ── knippen ──
function kop(naam, van, tot, sha) {
  return "'use strict';\n" +
    '// server-delen/' + naam + '.js — uit server.js geknipt (regels ' + van + '–' + tot + (sha ? ' van ' + sha : '') + ') met tools/knip-deel.js (wv4733, C1g).\n' +
    '// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in\n' +
    '// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.\n';
}
function knip(o) {
  const naam = o.naam, van = o.van, tot = o.tot;
  if (!NAAM_RE.test(naam || '')) throw new Error('--knip <naam>: kleine letters, cijfers en -');
  const doel = path.join(WORTEL, DELEN, naam + '.js');
  if (fs.existsSync(doel)) throw new Error(DELEN + '/' + naam + '.js bestaat al');
  const serverPadBestand = path.join(WORTEL, 'server.js');
  const bron = fs.readFileSync(serverPadBestand, 'utf8');
  const regels = bron.split('\n');
  if (!(van >= 1 && tot >= van && tot <= regels.length)) throw new Error('--van/--tot buiten server.js');
  const ast = parse(bron);
  // grenzen: geen top-level statement mag over --van of --tot heen lopen
  for (const s of ast.body) {
    const a = s.loc.start.line, b = s.loc.end.line;
    if ((a < van && b >= van) || (a <= tot && b > tot)) throw new Error('statement regels ' + a + '–' + b + ' loopt over de knipgrens heen');
  }
  const binnen = ast.body.filter(function (s) { return s.loc.start.line >= van && s.loc.end.line <= tot; });
  if (!binnen.length) throw new Error('geen code tussen --van en --tot');
  const decl = declaraties(ast);
  const eigen = {};
  binnen.forEach(function (s) { Object.assign(eigen, declaraties({ body: [s] })); });
  const knipsel = regels.slice(van - 1, tot);
  // 1. wat het knipsel uit server.js nodig heeft
  const WIK = 2;   // regels kop in de wikkel hieronder
  const wikkel = "'use strict';\nfunction __knip__() {\n" + knipsel.join('\n') + '\n}\n';
  const vrij = onbekend(wikkel, false, decl);
  const wast = parse(wikkel);
  const eigenS = bindtS(wast);
  if (eigenS.length) throw new Error("het knipsel declareert zelf een 'S' (knipselregel " + eigenS.map(function (r) { return r - WIK; }).join(', ') + '): die schaduwt de S van het deel; hernoem hem in server.js eerst (bv. SEPA)');
  const idx = knopen(wast);
  const nodig = {};
  for (const v of vrij) {
    const d = decl[v.naam];
    if (!d) throw new Error("'" + v.naam + "' (knipselregel " + (v.line - WIK) + ') staat niet top-level in server.js');
    const k = idx.get(v.line + ':' + v.column);
    if (!k) throw new Error('positie van ' + v.naam + ' niet gevonden');
    (nodig[v.naam] = nodig[v.naam] || { d, plekken: [] }).plekken.push(k);
  }
  const waarde = [], getter = [];
  for (const n of Object.keys(nodig).sort()) {
    const d = nodig[n].d;
    const vast = (d.soort === 'function' && !beschreven(ast, n)) || ((d.soort === 'const' || d.soort === 'class') && d.regel < van);
    const schrijft = nodig[n].plekken.some(function (k) { return (k.ouder.type === 'AssignmentExpression' && k.sleutel === 'left') || k.ouder.type === 'UpdateExpression'; });
    if (vast && !schrijft) waarde.push(n); else getter.push({ naam: n, schrijft });
  }
  // herschrijf de getter-namen in het knipsel tot S.<naam> (van achter naar voren per regel)
  const perRegel = {};
  for (const g of getter) for (const k of nodig[g.naam].plekken) {
    const r = k.n.loc.start.line - WIK - 1, c = k.n.loc.start.column;
    const kort = k.ouder.type === 'Property' && k.ouder.shorthand;
    (perRegel[r] = perRegel[r] || []).push({ c, len: g.naam.length, tekst: kort ? g.naam + ': S.' + g.naam : 'S.' + g.naam });
  }
  for (const r of Object.keys(perRegel)) {
    let t = knipsel[r];
    perRegel[r].sort(function (a, b) { return b.c - a.c; }).forEach(function (p) { t = t.slice(0, p.c) + p.tekst + t.slice(p.c + p.len); });
    knipsel[r] = t;
  }
  // 2. wat server.js van het knipsel nodig heeft: no-undef op server.js zonder het knipsel
  const rest = regels.slice(0, van - 1).concat(['/* knip */'], regels.slice(tot)).join('\n');
  const terug = {};
  for (const v of onbekend(rest, false, decl)) {   // Codex MOET 1: ook hier zonder de serverdeclaraties (crypto ≠ WebCrypto)
    if (!eigen[v.naam]) throw new Error("server.js mist '" + v.naam + "' na het knippen, maar het knipsel declareert hem niet top-level");
    terug[v.naam] = 1;
  }
  const staart = Object.keys(terug).sort();
  // Codex MOET 2: een staartnaam die ergens (ook binnen een functie in een initializer) beschreven wordt, is geen vaste momentopname.
  // De declaratie zelf (let x = 0) is geen AssignmentExpression en telt dus niet.
  const restAst = parse(rest);
  for (const n of staart) {
    if (eigen[n].soort === 'const' || eigen[n].soort === 'class') continue;
    if (binnen.some(function (s) { return beschreven(s, n); }) || beschreven(restAst, n))
      throw new Error("'" + n + "' is een " + eigen[n].soort + ' die verandert en die server.js leest: niet ondersteund (maak er een object van, of laat hem in server.js)');
  }
  const varNaam = naam.replace(/-([a-z0-9])/g, function (_, x) { return x.toUpperCase(); }) + 'Deel';
  const sObj = waarde.concat(getter.map(function (g) {
    return 'get ' + g.naam + '() { return ' + g.naam + '; }' + (g.schrijft ? ', set ' + g.naam + '(v) { ' + g.naam + ' = v; }' : '');
  })).join(', ');
  const modTekst = kop(naam, van, tot, o.sha) +
    'module.exports = function maak(S) {\n' +
    '  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js\n' +
    (waarde.length ? '  const { ' + waarde.join(', ') + ' } = S;\n' : '') +
    (getter.length ? '  // via S.<naam> (verandert of bestaat pas later in server.js): ' + getter.map(function (g) { return g.naam; }).join(', ') + '\n' : '') +
    knipsel.join('\n') + '\n' +
    '  return { ' + staart.join(', ') + ' };\n' +
    '};\n';
  const vervang = [
    '// ── ' + naam + ': verhuisd naar ' + DELEN + '/' + naam + '.js (wv4733, C1g; tools/knip-deel.js). Wat het uit server.js gebruikt staat in het object hieronder. ──',
    'const ' + varNaam + " = laadDeel('" + naam + "', { " + (sObj ? sObj + ', ' : '') + 'require, podMap: __dirname });',
    staart.length ? 'const { ' + staart.join(', ') + ' } = ' + varNaam + ';' : '// (server.js gebruikt niets terug)'
  ];
  const nieuw = regels.slice(0, van - 1).concat(vervang, regels.slice(tot)).join('\n');
  const tdz = voorDefinitie(nieuw).filter(function (x) { return staart.indexOf(x.naam) >= 0; });
  if (tdz.length) throw new Error('na het knippen gebruikt server.js ' + tdz.map(function (x) { return "'" + x.naam + "' (regel " + x.line + ')'; }).join(', ') +
    ' vóór de laadplek (TDZ bij het opstarten). Staat het in het S-object van een eerder deel: maak het daar een getter (get x() { return x; }) en in dat deel S.x; knip daarna opnieuw');
  return { naam, doel, modTekst, nieuw, waarde, getter, staart, regelsVoor: regels.length, regelsNa: nieuw.split('\n').length, knipRegels: tot - van + 1 };
}

// ── getter (wv4735, C1g-2) ──
// Een naam die een deel als waarde kreeg, maar die door een latere knip pas verderop bestaat (TDZ), wordt een getter: uit de kop, in de
// via-regel, elke vrije verwijzing in het deel S.<naam> (no-undef vindt ze; korte eigenschap { x } → x: S.x), en in het S-object van
// server.js get <naam>() { return <naam>; }. Gebruik: --getter <deel> --naam <naam> [--schrijf]
function maakGetter(deel, naam) {
  const pd = path.join(WORTEL, DELEN, deel + '.js'), ps = path.join(WORTEL, 'server.js');
  const t = fs.readFileSync(pd, 'utf8').split('\n'), server = fs.readFileSync(ps, 'utf8').split('\n');
  const ki = t.findIndex(function (r) { return /^ {2}const \{ [^}]* \} = S;$/.test(r); });
  if (ki < 0) throw new Error(deel + ': geen kopregel');
  const kop = /^ {2}const \{ ([^}]*) \} = S;$/.exec(t[ki])[1].split(',').map(function (x) { return x.trim(); });
  if (kop.indexOf(naam) < 0) throw new Error(deel + ": '" + naam + "' staat niet als waarde in de kop");
  const rest = kop.filter(function (x) { return x !== naam; });
  t[ki] = '  const { ' + rest.join(', ') + ' } = S;';
  if (/^ {2}\/\/ via S\.<naam> /.test(t[ki + 1] || '')) t[ki + 1] = t[ki + 1] + ', ' + naam;
  else t.splice(ki + 1, 0, '  // via S.<naam> (verandert of bestaat pas later in server.js): ' + naam);
  const code = t.join('\n');
  const ast = parse(code), idx = knopen(ast);
  const plekken = onbekend(code, false, {}).filter(function (v) { return v.naam === naam; });
  const perRegel = {};
  for (const v of plekken) {
    const k = idx.get(v.line + ':' + v.column);
    if (!k) throw new Error('positie van ' + naam + ' niet gevonden');
    const kort = k.ouder.type === 'Property' && k.ouder.shorthand;
    (perRegel[v.line - 1] = perRegel[v.line - 1] || []).push({ c: v.column - 1, tekst: kort ? naam + ': S.' + naam : 'S.' + naam });
  }
  for (const r of Object.keys(perRegel)) {
    let x = t[r];
    perRegel[r].sort(function (a, b) { return b.c - a.c; }).forEach(function (p) { x = x.slice(0, p.c) + p.tekst + x.slice(p.c + naam.length); });
    t[r] = x;
  }
  const si = server.findIndex(function (r) { return r.indexOf("laadDeel('" + deel + "',") >= 0; });
  if (si < 0) throw new Error('laadregel van ' + deel + ' niet gevonden');
  const re = new RegExp('([{,]) ' + naam.replace(/\$/g, '\\$') + '(,| \\})');
  if (!re.test(server[si])) throw new Error("S-object van " + deel + " geeft '" + naam + "' niet als waarde");
  server[si] = server[si].replace(re, function (_, a, b) { return b === ',' ? a : (a === '{' ? '{ ' : ''); }).replace(/,\s*,/g, ',')
    .replace(' require, podMap: __dirname });', ' get ' + naam + '() { return ' + naam + '; }, require, podMap: __dirname });');
  return { deel: t.join('\n'), server: server.join('\n'), plekken: plekken.length, pd, ps };
}

// wv4735 (Codex MOET 3): een getter-aanroep S.f() geeft f als this het S-object i.p.v. undefined. Gebruikt f zelf this, dan verandert het
// gedrag: --toets is dan rood. Functiedeclaraties met this in hun eigen lichaam (pijlfuncties tellen mee, gewone functies erin niet):
function functiesMetThis(body) {
  const uit = new Set();
  const gebruiktThis = function (n) {
    let ja = false;
    (function loop(x) {
      if (ja || !x || typeof x.type !== 'string') return;
      if (x.type === 'ThisExpression') { ja = true; return; }
      if (x.type === 'FunctionDeclaration' || x.type === 'FunctionExpression') return;
      for (const k of Object.keys(x)) { if (k === 'loc' || k === 'range') continue; const v = x[k]; if (Array.isArray(v)) v.forEach(loop); else if (v && typeof v.type === 'string') loop(v); }
    })(n);
    return ja;
  };
  for (const s of body) if (s.type === 'FunctionDeclaration' && s.id && gebruiktThis(s.body)) uit.add(s.id.name);
  return uit;
}
// Alle S.<naam>-knopen (niet berekend) in een AST: [{ naam, aanroep }]
function sLeden(ast) {
  const uit = [];
  (function loop(n, ouder, sleutel) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === 'S' && n.property.type === 'Identifier')
      uit.push({ naam: n.property.name, aanroep: !!(ouder && ouder.type === 'CallExpression' && sleutel === 'callee') });
    for (const k of Object.keys(n)) { if (k === 'loc' || k === 'range') continue; const v = n[k]; if (Array.isArray(v)) v.forEach(function (c) { loop(c, n, k); }); else if (v && typeof v.type === 'string') loop(v, n, k); }
  })(ast, null, null);
  return uit;
}

// ── toets ──
function delen() {
  const d = path.join(WORTEL, DELEN);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(function (f) { return /^[a-z][a-z0-9-]*\.js$/.test(f); }).sort();
}
function toets(halen) {
  es(halen);
  const fouten = [];
  const server = fs.readFileSync(path.join(WORTEL, 'server.js'), 'utf8');
  const decl = declaraties(parse(server));
  // wv4744: elke naam in KERN_DELEN is een bestaand deel (een verdwenen deel in de lijst = start faalt op MODULE_NOT_FOUND), en niet dubbel
  const kern = kernNamen(server);
  if (kern) {
    const bestaand = delen().map(function (f) { return f.replace(/\.js$/, ''); });
    kern.forEach(function (n, i) {
      if (bestaand.indexOf(n) < 0) fouten.push("server.js KERN_DELEN noemt '" + n + "' maar server-delen/" + n + '.js bestaat niet');
      if (kern.indexOf(n) !== i) fouten.push("server.js KERN_DELEN noemt '" + n + "' dubbel");
    });
  }
  // Wat een deel top-level declareert, telt voor server.js niet als global (anders ziet no-undef een verdwenen crypto niet).
  const deelDecl = {};
  for (const f of delen()) {
    try {
      const a = parse(fs.readFileSync(path.join(WORTEL, DELEN, f), 'utf8'));
      const m = a.body.find(function (x) { return x.type === 'ExpressionStatement' && x.expression.type === 'AssignmentExpression' && x.expression.right.type === 'FunctionExpression'; });
      if (m) Object.assign(deelDecl, declaraties({ body: m.expression.right.body.body }));
    } catch (e) { /* parsefout meldt de deeltoets hieronder */ }
  }
  ['require', 'module', 'exports', '__dirname', '__filename'].forEach(function (k) { delete deelDecl[k]; });   // de kop van elk deel schaduwt die bewust
  const metThis = functiesMetThis(parse(server).body);
  for (const f of delen()) {
    try {
      const a = parse(fs.readFileSync(path.join(WORTEL, DELEN, f), 'utf8'));
      const m = a.body.find(function (x) { return x.type === 'ExpressionStatement' && x.expression.type === 'AssignmentExpression' && x.expression.right.type === 'FunctionExpression'; });
      if (m) functiesMetThis(m.expression.right.body.body).forEach(function (n) { metThis.add(n); });
    } catch (e) { /* parsefout meldt de deeltoets */ }
  }
  onbekend(server, false, deelDecl).forEach(function (v) { fouten.push('server.js:' + v.line + ": '" + v.naam + "' bestaat niet (no-undef)"); });
  if (!/^function laadDeel\(/m.test(server) && delen().length) fouten.push('server.js heeft geen function laadDeel');
  voorDefinitie(server).forEach(function (v) { fouten.push('server.js:' + v.line + ": '" + v.naam + "' gebruikt vóór de definitie (top-level; TDZ bij het opstarten): maak er in het S-object een getter van"); });
  for (const f of delen()) {
    const naam = f.replace(/\.js$/, '');
    const t = fs.readFileSync(path.join(WORTEL, DELEN, f), 'utf8');
    onbekend(t, false, decl).forEach(function (v) { fouten.push(DELEN + '/' + f + ':' + v.line + ": '" + v.naam + "' bestaat niet: zet hem in de kop (const { … } = S) en in het S-object in server.js"); });
    if (!/^module\.exports = function maak\(S\) \{$/m.test(t)) fouten.push(DELEN + '/' + f + ': begint niet met module.exports = function maak(S) {');
    try {
      const a = parse(t);
      const m = a.body.find(function (x) { return x.type === 'ExpressionStatement' && x.expression.type === 'AssignmentExpression' && x.expression.right.type === 'FunctionExpression'; });
      const sRegels = m ? bindtS(m.expression.right, m.expression.right) : [];
      if (sRegels.length) fouten.push(DELEN + '/' + f + ":" + sRegels.join(',') + ": declareert zelf een 'S' (schaduwt de S van het deel); hernoem hem");
      // Codex MOET 2: test/server-bron.js plat() vouwt S.<getter> tekstueel terug; dat mag alleen echte verwijzingen raken
      const via = (/^ {2}\/\/ via S\.<naam> \([^)]*\): (.*)$/m.exec(t) || [])[1];
      const leden = m ? sLeden(m.expression.right.body) : [];
      (via ? via.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : []).forEach(function (g) {
        const tekst = (t.match(new RegExp('(^|[^\\w$.])S\\.' + g.replace(/\$/g, '\\$') + '(?![\\w$])', 'g')) || []).length;
        const echt = leden.filter(function (x) { return x.naam === g; }).length;
        if (tekst !== echt) fouten.push(DELEN + '/' + f + ": S." + g + ' staat ' + (tekst - echt) + '× in tekst/commentaar/regex; plat() zou dat terugschrijven: herformuleer die plek');
      });
      leden.filter(function (x) { return x.aanroep && metThis.has(x.naam); }).forEach(function (x) {
        fouten.push(DELEN + '/' + f + ': S.' + x.naam + '() — ' + x.naam + ' gebruikt this; als getter-aanroep wordt this het S-object (gebruik (0, S.' + x.naam + ')() of maak hem een waarde)');
      });
    } catch (e) { fouten.push(DELEN + '/' + f + ': parse: ' + e.message); }
    const n = server.split("laadDeel('" + naam + "',").length - 1;
    if (n !== 1) fouten.push(DELEN + '/' + f + ': server.js laadt hem ' + n + ' keer (moet 1)');
    // elke naam in de kop moet het S-object in server.js ook geven
    const k = /^ {2}const \{ ([^}]*) \} = S;$/m.exec(t);
    const sRegel = (server.split('\n').find(function (r) { return r.indexOf("laadDeel('" + naam + "',") >= 0; }) || '');
    if (k) k[1].split(',').map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (x) {
      if (!new RegExp('[{,] ' + x.replace(/\$/g, '\\$') + '(,| \\})').test(sRegel)) fouten.push(DELEN + '/' + f + ": kop vraagt '" + x + "' maar server.js geeft hem niet mee");
    });
    (t.match(/\bS\.([A-Za-z_$][\w$]*)/g) || []).map(function (x) { return x.slice(2); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).forEach(function (x) {
      if (x === 'podMap' || x === 'require') return;
      if (sRegel.indexOf('get ' + x + '()') < 0 && !new RegExp('[{,] ' + x + '(,| \\})').test(sRegel)) fouten.push(DELEN + '/' + f + ": gebruikt S." + x + ' maar server.js geeft hem niet mee');
    });
    // Codex MOET 3: wat server.js uitpakt, moet het deel ook teruggeven (anders krijgt server.js stil undefined)
    const varNaam = naam.replace(/-([a-z0-9])/g, function (_, x) { return x.toUpperCase(); }) + 'Deel';
    const lijstUit = function (x) { return x ? x.split(',').map(function (y) { return y.trim(); }).filter(Boolean) : []; };
    const uitgepakt = lijstUit((new RegExp('^const \\{ ([^}]*) \\} = ' + varNaam + ';$', 'm').exec(server) || [])[1]);
    const ret = /\n {2}return \{ ([^}]*) \};\n\};\s*$/.exec(t);
    if (!ret) fouten.push(DELEN + '/' + f + ': eindigt niet met "  return { … };" en "};"');
    else uitgepakt.forEach(function (x) { if (lijstUit(ret[1]).indexOf(x) < 0) fouten.push(DELEN + '/' + f + ": server.js pakt '" + x + "' uit maar het deel geeft hem niet terug"); });
    try { const m = require(path.join(WORTEL, DELEN, f)); if (typeof m !== 'function') fouten.push(DELEN + '/' + f + ': export is geen functie'); }
    catch (e) { fouten.push(DELEN + '/' + f + ': laden faalt: ' + e.message); }
  }
  return fouten;
}

// wv4744 (C1g-3): KERN_DELEN in server.js — kernsecties die server.js bij het opstarten gebruikt; laadt er één niet, dan stopt de start.
// kernNamen(tekst) leest de lijst; kernErbij(tekst, naam) zet een naam erbij (alfabetisch, regels tot 150 tekens).
const KERN_RE = /^const KERN_DELEN = new Set\(\[\n?([\s\S]*?)\n?\]\);$/m;
function kernNamen(tekst) {
  const m = KERN_RE.exec(tekst);
  if (!m) return null;
  return (m[1].match(/'([a-z][a-z0-9-]*)'/g) || []).map(function (x) { return x.slice(1, -1); });
}
function kernErbij(tekst, naam) {
  const m = KERN_RE.exec(tekst);
  if (!m) return tekst;   // geen lijst (oude server.js of een toetsrepo): niets bij te zetten; laadDeel leest hem dan ook niet
  const namen = kernNamen(tekst);
  if (namen.indexOf(naam) >= 0) return tekst;
  namen.push(naam); namen.sort();
  const regels = []; let cur = '  ';
  for (const n of namen) { const t = "'" + n + "', "; if (cur.length + t.length > 150) { regels.push(cur.trimEnd()); cur = '  '; } cur += t; }
  regels.push(cur.trimEnd().replace(/,$/, ''));
  return tekst.slice(0, m.index) + 'const KERN_DELEN = new Set([\n' + regels.join('\n') + '\n]);' + tekst.slice(m.index + m[0].length);
}

function arg(n) { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; }
if (require.main === module) {
  try {
    if (process.argv.includes('--toets')) {
      const f = toets(process.argv.includes('--halen'));
      f.forEach(function (x) { console.log('ROOD  ' + x); });
      console.log(f.length ? '\n' + f.length + ' rood' : 'GROEN server.js en ' + delen().length + ' delen: geen onbekende namen, kop = gebruik, elk deel één keer geladen\n\nALLES GROEN');
      process.exit(f.length ? 1 : 0);
    } else if (process.argv.includes('--lijst')) {
      const tel = function (p) { return fs.readFileSync(p, 'utf8').split('\n').length; };
      console.log('server.js ' + tel(path.join(WORTEL, 'server.js')) + ' regels');
      for (const f of delen()) console.log(DELEN + '/' + f + ' ' + tel(path.join(WORTEL, DELEN, f)) + ' regels');
    } else if (arg('--getter')) {
      const g = maakGetter(arg('--getter'), arg('--naam'));
      console.log(arg('--getter') + ": '" + arg('--naam') + "' wordt getter (" + g.plekken + ' plek(ken) in het deel)');
      if (process.argv.includes('--schrijf')) { fs.writeFileSync(g.pd, g.deel); fs.writeFileSync(g.ps, g.server); console.log('geschreven; nu: node tools/knip-deel.js --toets'); }
      else console.log('(droog; --schrijf om te schrijven)');
    } else if (arg('--knip')) {
      let sha = '';
      try { sha = cp.execFileSync('git', ['-C', WORTEL, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch (e) { /* geen git */ }
      const r = knip({ naam: arg('--knip'), van: parseInt(arg('--van'), 10), tot: parseInt(arg('--tot'), 10), sha });
      console.log('kop als waarde (' + r.waarde.length + '): ' + r.waarde.join(', '));
      console.log('kop als getter S.<naam> (' + r.getter.length + '): ' + r.getter.map(function (g) { return g.naam + (g.schrijft ? ' (schrijft)' : ''); }).join(', '));
      console.log('staart terug naar server.js (' + r.staart.length + '): ' + r.staart.join(', '));
      console.log('server.js ' + r.regelsVoor + ' → ' + r.regelsNa + ' regels (knipsel ' + r.knipRegels + ')');
      if (process.argv.includes('--schrijf')) {
        fs.mkdirSync(path.dirname(r.doel), { recursive: true });
        fs.writeFileSync(r.doel, r.modTekst);
        const kern = !process.argv.includes('--optioneel') && kernNamen(r.nieuw) !== null;   // wv4744: standaard kerndeel (zoals vroeger in server.js); App-blok: --optioneel
        fs.writeFileSync(path.join(WORTEL, 'server.js'), kern ? kernErbij(r.nieuw, r.naam) : r.nieuw);
        console.log('geschreven: ' + DELEN + '/' + r.naam + '.js en server.js' + (kern ? ' (kerndeel: KERN_DELEN)' : ' (optioneel)') + '; nu: node tools/knip-deel.js --toets');
      } else console.log('(droog; --schrijf om te schrijven)');
    } else {
      console.log('gebruik: --knip <naam> --van <regel> --tot <regel> [--schrijf] [--optioneel] | --getter <deel> --naam <naam> [--schrijf] | --toets [--halen] | --lijst');
      process.exit(2);
    }
  } catch (e) { console.error('FOUT ' + e.message); process.exit(1); }
}
module.exports = { knip, toets, onbekend, maakGetter, kernNamen, kernErbij };
