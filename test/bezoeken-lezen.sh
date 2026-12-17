#!/usr/bin/env bash
# wv4896: Socev leest de bezoekcijfers van OVIS Spoed (bezoeken-lezen.js + POST /smal/bezoeken). Nep-Cloudflare: verzonnen GraphQL-antwoorden.
# Toetst: module zonder netwerk/omgeving/sleutel, omzetting uurgroepen → Nederlandse dagen (ook over middernacht en de week), blokken ≤ 7
# dagen, steekproef opgerekend + geschat, vaste host (nooit van de beller), onbekende site en dagen buiten 1..90 geweigerd zonder
# Cloudflare-vraag, cache 10 min, fout van Cloudflare, token nooit in antwoord of query; de koppeling in server.js (grens, getter,
# smalCf naar /graphql, releaselijst) en de route zelf via het echte smal-deel met een nepbeurt (kruisproef: zonder route-blok 404).
# Gebruik: bash test/bezoeken-lezen.sh
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -nE "fetch\(|require\('(https?|net|tls|dns)'\)|process\.env|CLOUDFLARE" bezoeken-lezen.js | grep -vE '^[0-9]+:\s*//'; then echo "ROOD  bezoeken-lezen.js gaat zelf het netwerk op of leest de omgeving"; exit 1; fi
echo "GROEN bezoeken-lezen.js zonder netwerk, omgeving of sleutel"
grep -qE '^RELEASE_OPTIONEEL=".* bezoeken-lezen\.js( |")' uitrol.sh && echo "GROEN bezoeken-lezen.js in RELEASE_OPTIONEEL" || { echo "ROOD  bezoeken-lezen.js niet in RELEASE_OPTIONEEL"; exit 1; }
BEZOEKEN_DEEL="${BEZOEKEN_DEEL:-server-delen/smal-state-smal-sync.js}" node - <<'JS'
'use strict';
const fs = require('fs'), path = require('path');
const M = require(path.resolve('bezoeken-lezen.js'));
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const NEP_TOKEN = 'nep-cf-token-wv4896-zz';
process.env.CLOUDFLARE_API_TOKEN = NEP_TOKEN;
// Donderdag 17-12-2026 21:00 Nederlandse tijd (20:00Z, winter +1)
const NU = Date.parse('2026-12-17T20:00:00Z');
function groep(uur, count, visits, iv) { return { count: count, sum: { visits: visits }, avg: { sampleInterval: iv || 1 }, dimensions: { datetimeHour: uur } }; }
function nep(groepen, extra) {
  const log = [];
  const io = Object.assign({ account: 'acc-nep', nuMs: function () { return NU; }, heeftSleutel: function () { return true; },
    post: async function (b) { log.push(JSON.parse(JSON.stringify(b))); const v = Date.parse(b.variables.van), t = Date.parse(b.variables.tot);
      const rijen = (typeof groepen === 'function' ? groepen(b) : groepen).filter(function (g) { const x = Date.parse(g.dimensions.datetimeHour); return x >= v && x < t; });
      return { status: 200, j: { data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: rijen }] } }, errors: null } }; } }, extra || {});
  return { m: M.maak(io), log: log, io: io };
}
const G = [
  groep('2026-12-16T22:00:00Z', 5, 2),   // 16-12 23:00 NL
  groep('2026-12-16T23:00:00Z', 7, 3),   // 17-12 00:00 NL (UTC-datum nog 16-12)
  groep('2026-12-17T19:00:00Z', 36, 10), // 17-12 20:00 NL
  groep('2026-12-14T08:00:00Z', 4, 1),   // maandag 14-12
  groep('2026-12-13T08:00:00Z', 2, 2),   // zondag 13-12 (vóór telt_sinds en vóór deze week)
];
(async function () {
  let t = nep(G); let u = await t.m.actie({});
  toets('standaard spoed, 7 dagen, één Cloudflare-vraag', u.ok && u.site === 'spoed' && u.dagen === 7 && u.van === '2026-12-11' && u.tot === '2026-12-17' && t.log.length === 1, { u: u, n: t.log.length });
  toets('uur over middernacht telt op de Nederlandse dag', u.vandaag.bezoeken === 13 && u.vandaag.weergaven === 43, u.vandaag);
  toets('per_dag begint bij telt_sinds (17-12)', u.per_dag.length === 1 && u.per_dag[0].datum === '2026-12-17' && u.per_dag[0].bezoeken === 13, u.per_dag);
  toets('totaal 7 dagen = alles in het venster', u.totaal.bezoeken === 18 && u.totaal.weergaven === 54 && u.laatste_7_dagen.bezoeken === 18, u.totaal);
  toets('deze week vanaf maandag 14-12', u.deze_week.vanaf === '2026-12-14' && u.deze_week.bezoeken === 16 && u.deze_week.weergaven === 52, u.deze_week);
  toets('venster begint om middernacht NL (23:00Z) en eindigt nu', t.log[0].variables.van === '2026-12-10T23:00:00.000Z' && t.log[0].variables.tot === new Date(NU).toISOString(), t.log[0].variables);
  toets('vaste host, account en query', t.log[0].variables.h === 'spoed.dokterschaap.nl' && t.log[0].variables.a === 'acc-nep' && t.log[0].query === M.QUERY && /requestHost:\$h/.test(M.QUERY) && !/mutation/i.test(M.QUERY));
  toets('link naar Web Analytics, niet geschat', u.link === 'https://dash.cloudflare.com/acc-nep/web-analytics' && u.geschat === false && u.telt_sinds === '2026-12-17' && /proef/.test(u.opmerking), u);
  toets('token nooit in antwoord of query', !JSON.stringify(u).includes(NEP_TOKEN) && !JSON.stringify(t.log).includes(NEP_TOKEN));

  t = nep(G); u = await t.m.actie({ dagen: 1 });
  toets('dagen 1 = vandaag, toch vandaag/week erbij', u.ok && u.van === '2026-12-17' && u.totaal.bezoeken === 13 && u.deze_week.bezoeken === 16 && t.log.length === 1, u);
  t = nep(G); u = await t.m.actie({ dagen: '30' });
  const blokken = t.log.map(function (b) { return (Date.parse(b.variables.tot) - Date.parse(b.variables.van)) / 3600000; });
  toets('30 dagen in blokken van ≤ 7 dagen, aaneensluitend', u.ok && u.dagen === 30 && t.log.length === 5 && blokken.every(function (h) { return h <= 168; }) &&
    t.log.every(function (b, i) { return i === 0 || b.variables.van === t.log[i - 1].variables.tot; }), blokken);
  t = nep(G); u = await t.m.actie({ dagen: 90 });
  toets('90 dagen: 13 blokken, zelfde totaal', u.ok && t.log.length === 13 && u.totaal.bezoeken === 18 && u.van === '2026-09-19', { n: t.log.length, tot: u.totaal });

  t = nep([groep('2026-12-17T10:00:00Z', 4, 3, 10)]); u = await t.m.actie({});
  toets('steekproef: opgerekend en geschat', u.geschat === true && u.vandaag.weergaven === 40 && u.vandaag.bezoeken === 30, u.vandaag);

  for (const fout of [{ site: 'ander.voorbeeld.nl' }, { site: '__proto__' }, { site: 'constructor' }, { site: 5 }, { dagen: 0 }, { dagen: 91 }, { dagen: 1.5 }, { dagen: -3 }, { dagen: 'x' }, { dagen: '1e2' }, { dagen: true }]) {
    t = nep(G); u = await t.m.actie(fout);
    toets('geweigerd zonder Cloudflare-vraag: ' + JSON.stringify(fout), u.ok === false && typeof u.fout === 'string' && t.log.length === 0, u);
  }
  t = nep(G); u = await t.m.actie({ host: 'ander.voorbeeld.nl', requestHost: 'x' });
  toets('host van de beller telt niet', u.ok && t.log[0].variables.h === 'spoed.dokterschaap.nl');
  t = nep(G, { heeftSleutel: function () { return false; } }); u = await t.m.actie({});
  toets('zonder sleutel: nette fout, geen vraag', u.ok === false && /sleutel/.test(u.fout) && t.log.length === 0, u);

  t = nep(G); await t.m.actie({}); await t.m.actie({}); await t.m.actie({ dagen: 3 });
  toets('cache: binnen 10 min geen tweede vraag (ook niet voor dagen ≤ 7)', t.log.length === 1, t.log.length);
  let klok = NU; t = nep(G, { nuMs: function () { return klok; } }); await t.m.actie({}); klok += 11 * 60 * 1000; await t.m.actie({});
  toets('na 10 min opnieuw gevraagd', t.log.length === 2, t.log.length);

  const fm = M.maak({ account: 'a', nuMs: function () { return NU; }, post: async function () { return { status: 200, j: { data: null, errors: [{ message: 'not authorized for that account' }] } }; } });
  let e = null; try { await fm.actie({}); } catch (x) { e = x; }
  toets('Cloudflare-fout wordt een leesbare fout', e && /^Cloudflare gaf not authorized/.test(e.message), e && e.message);
  const fm2 = M.maak({ account: 'a', nuMs: function () { return NU; }, post: async function () { return { status: 403, j: null }; } });
  e = null; try { await fm2.actie({}); } catch (x) { e = x; }
  toets('HTTP-fout wordt een leesbare fout', e && e.message === 'Cloudflare gaf HTTP 403', e && e.message);
  // zomertijd: middernacht 1-7-2026 NL = 30-6 22:00Z
  toets('middernacht NL in de zomer', new Date(M._amsMiddernacht('2026-07-01')).toISOString() === '2026-06-30T22:00:00.000Z');

  // Koppeling in server.js (met de delen teruggevouwen)
  const src = require(path.resolve('test/server-bron.js')).plat();
  toets('grens bezoeken in SMAL_GRENS', /^const SMAL_GRENS = \{[^\n]*\bbezoeken: 30[ ,}]/m.test(src));
  toets('niet alleen met beurtpas', !/SMAL_ALLEEN_PAS = new Set\([^)]*'bezoeken'/.test(src));
  toets('getter naar het smal-deel', /get bezoekenLezen\(\) \{ return bezoekenLezen; \}/.test(fs.readFileSync('server.js', 'utf8')));
  const bi = src.indexOf('const bezoekenLezen = (function () {'), be = src.indexOf('})();', bi);
  toets('binding: smalCf naar /client/v4/graphql, account uit SMAL_CF_ACCOUNT', bi > 0 && /smalCf\(SMAL_CF_BASIS \+ '\/client\/v4\/graphql', body\)/.test(src.slice(bi, be)) && /account: SMAL_CF_ACCOUNT/.test(src.slice(bi, be)));
  // de binding echt draaien met een nep-smalCf: wat gaat er naar buiten?
  const gezien = [];
  const binding = new Function('path', 'fs', '__dirname', 'require', 'logError', 'SMAL_CF_ACCOUNT', 'SMAL_CF_BASIS', 'smalCf', 'process',
    src.slice(bi, be + 5) + '\nreturn bezoekenLezen;')(path, fs, process.cwd(), require, function () {}, 'acc-echt', 'https://cf.nep',
    async function (url, body, tok) { gezien.push({ url: url, body: body, tok: tok }); return { status: 200, j: { data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: [] }] } } } }; }, process);
  u = await binding.actie({ dagen: 2 });
  toets('binding: één vraag naar de graphql-url, pod-token (geen eigen tok), token niet in body of antwoord',
    u.ok && gezien.length === 1 && gezien[0].url === 'https://cf.nep/client/v4/graphql' && gezien[0].tok === undefined && !JSON.stringify(gezien[0].body).includes(NEP_TOKEN) && !JSON.stringify(u).includes(NEP_TOKEN) && u.link.includes('acc-echt'), gezien);

  // De route zelf: het echte smal-deel met een nepbeurt (Socev-sleutel). Kruisproef: BEZOEKEN_DEEL=<kopie zonder het blok> → 404.
  const smalDeel = require(path.resolve(process.env.BEZOEKEN_DEEL));
  const logs = [];
  const S = new Proxy({
    podMap: process.cwd(), require: require, path: path, crypto: require('crypto'),
    SMAL_GRENS: { bezoeken: 30 }, SMAL_ALLEEN_PAS: new Set(), smalTellers: {},
    readBody: function (req, cb) { cb(req.body); }, reqPath: function (req) { return req.url; },
    smalSleutelOk: function (s) { return s === 'socev-nep'; }, socevAgentSleutelOk: function (s) { return s === 'socev-nep'; }, beurtpasRoutes: function () { return null; },
    schrijfLog: function (r) { logs.push(r); }, velden: function (o) { return JSON.stringify(o); }, logError: function () {}, nu: function () { return 'NU'; },
    bezoekenLezen: nep(G).m
  }, { get: function (o, k) { return k in o ? o[k] : undefined; }, has: function () { return true; } });
  const d = smalDeel(S);
  function vraag(body) { return new Promise(function (ok) { const res = { writeHead: function (st) { this.st = st; }, end: function (b) { ok({ st: this.st, j: JSON.parse(b) }); } };
    d.smalRoute({ url: '/smal/bezoeken', body: body }, res); }); }
  let r = await vraag({ secret: 'socev-nep', dagen: 7 });
  toets('route: Socev-sleutel → 200 met cijfers', r.st === 200 && r.j.ok && r.j.vandaag.bezoeken === 13, r);
  toets('route: leeslog zonder getallen', logs.length === 1 && /bezoeken-lezen/.test(logs[0]) && !/13|43/.test(logs[0]), logs);
  r = await vraag({ secret: 'socev-nep', dagen: 0 });
  toets('route: dagen 0 → 400', r.st === 400 && r.j.ok === false, r);
  r = await vraag({ secret: 'fout', dagen: 7 });
  toets('route: zonder geldige sleutel → 401', r.st === 401, r);

  console.log('bezoeken-lezen: ' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  toets brak: ' + (e && e.stack || e)); process.exit(1); });
JS
