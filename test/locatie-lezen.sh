#!/usr/bin/env bash
# wv4603: Davids locatie lezen vanuit het gesprek (locatie-lezen.js + /smal/locatie). Verzonnen rijen (coördinaten van de Dam, geen echte
# locatie). Toetst: geen schrijvende SQL en geen netwerk in de module, nu (thuis zonder coördinaten/plaats, elders met afronding + lokale
# woonplaats, ver weg = null, echte lijst Dam → Amsterdam, oud > 30 min, onzeker, geen rij), verloop (wissels samengevoegd, dagcontrole, 7 dagen terug, toekomst, rommel, afkappen),
# onbekende opdracht, de koppeling in server.js (grens, niet alleen-pas, blok, leeslog zonder plek), en op de pod beide queries echt
# (read only, alleen of ze draaien; geen inhoud in de uitvoer). Gebruik: bash test/locatie-lezen.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
if grep -niE '\b(insert|update|delete|truncate|drop|alter|create)\b' locatie-lezen.js | grep -v '^\s*[0-9]*:\s*//'; then echo "ROOD  locatie-lezen.js bevat schrijvende SQL"; exit 1; fi
echo "GROEN geen schrijvende SQL in locatie-lezen.js"
if grep -nE "fetch\(|require\('(https?|net|tls|dns)'\)|pdok" locatie-lezen.js; then echo "ROOD  locatie-lezen.js gaat het netwerk op"; exit 1; fi
echo "GROEN geen netwerk in locatie-lezen.js"
if grep -n "pdok\|locatieGeocode" "$SERVER_PLAT"; then echo "ROOD  server.js geocodeert nog extern"; exit 1; fi
echo "GROEN server.js geocodeert niet extern"
node - <<'JS'
'use strict';
const fs = require('fs'), { execFileSync } = require('child_process');
const M = require('./locatie-lezen.js');
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const NU = Date.parse('2026-06-10T10:00:00Z');
function io(rijen, extra) {
  const log = { q: [], geo: [] };
  const o = Object.assign({ nuMs: function () { return NU; }, sql: async function (q) { log.q.push(q); return typeof rijen === 'function' ? rijen(q) : rijen; },
    rit: function () { return { rijdt: true, sinds: '2026-06-10T09:38:00.000Z' }; },
    woonplaatsen: [['Proefstad', 'Proefgemeente', 'NH', 52.37, 4.89], ['Nepdorp', 'Proefgemeente', 'NH', 52.40, 4.95], ['Verweg', 'Elders', 'GR', 53.2, 6.5]] }, extra || {});
  return { m: M.maak(o), log: log };
}
const rij = { klasse: 'overig', status: 'Autorijden', plek: null, gemeten: '2026-06-10T09:55:00Z', minuten_geleden: 5, onzeker: false, nauwkeurigheid_m: 12.7, snelheid_ms: 25, lat: 52.373149, lon: 4.892651 };
(async function () {
  let t = io([rij]); let u = await t.m.actie({});
  toets('nu standaard: overig met plaats, rit, km/u', u.ok && u.opdracht === 'nu' && u.klasse === 'overig' && u.plaats.woonplaats === 'Proefstad' && u.onderweg.rijdt === true && u.snelheid_kmu === 90 && u.oud === false && !u.uitleg, u);
  toets('dichtstbijzijnde + ook_dichtbij binnen 15 km, verweg niet', u.plaats.afstand_km < 1 && u.plaats.ook_dichtbij.length === 1 && u.plaats.ook_dichtbij[0].woonplaats === 'Nepdorp', u.plaats);
  toets('coördinaten 4 decimalen naar Socev', u.lat === 52.3731 && u.lon === 4.8927, [u.lat, u.lon]);
  toets('gemeten in Nederlandse tijd', u.gemeten === '2026-06-10 11:55', u.gemeten);
  t = io([Object.assign({}, rij, { klasse: 'thuis', plek: 'Thuis', status: 'Wakker' })]); u = await t.m.actie({ opdracht: 'nu' });
  toets('thuis: geen coördinaten, geen plaats', u.plek === 'Thuis' && u.lat === undefined && u.plaats === undefined, u);
  t = io([Object.assign({}, rij, { klasse: 'werk', plek: 'Tolgaarde' })]); u = await t.m.actie({ opdracht: 'nu' });
  toets('werk: plek + plaats', u.plek === 'Tolgaarde' && u.plaats && u.plaats.woonplaats === 'Proefstad', u);
  t = io([Object.assign({}, rij, { lat: 48.85, lon: 2.35 })]); u = await t.m.actie({});
  toets('ver van elke woonplaats (buitenland): plaats null, coördinaten wel', u.ok && u.plaats === null && u.lat === 48.85, u);
  t = io([rij], { woonplaatsen: [] }); u = await t.m.actie({});
  toets('lege lijst breekt niets', u.ok && u.plaats === null, u);
  const echteLijst = M.maak({ sql: async function () { return [rij]; }, rit: function () { return null; } });
  u = await echteLijst.actie({});
  toets('echte lijst: Dam → Amsterdam', u.plaats && u.plaats.woonplaats === 'Amsterdam' && u.plaats.provincie === 'NH', u.plaats);
  u = await M.maak({ sql: async function () { return [Object.assign({}, rij, { lat: 52.1561, lon: 5.3878 })]; } }).actie({});
  toets('echte lijst: centrum Amersfoort → Amersfoort', u.plaats && u.plaats.woonplaats === 'Amersfoort', u.plaats);
  t = io([rij], { rit: function () { throw new Error('x'); } }); u = await t.m.actie({});
  toets('rit-fout breekt niets', u.ok && u.onderweg === null, u);
  t = io([Object.assign({}, rij, { minuten_geleden: 95 })]); u = await t.m.actie({});
  toets('oud > 30 min: uitleg onbekend sinds', u.oud === true && /onbekend sinds 2026-06-10 11:55/.test(u.uitleg), u);
  t = io([Object.assign({}, rij, { onzeker: true, plek: 'Tolgaarde', klasse: 'werk' })]); u = await t.m.actie({});
  toets('onzeker: waarschijnlijk nog op', u.onzeker && /waarschijnlijk nog op Tolgaarde/.test(u.uitleg), u);
  t = io([]); u = await t.m.actie({});
  toets('geen rij: bekend false', u.ok && u.bekend === false && u.onderweg.rijdt === true, u);
  t = io([Object.assign({}, rij, { lat: null, lon: null })]); u = await t.m.actie({});
  toets('geen coördinaten: geen plaats', u.lat === undefined && u.plaats === undefined, u);

  const ver = [
    { gemeten: '2026-06-10T05:00:00Z', klasse: 'thuis', plek: 'Thuis', status: 'Slapen', onzeker: false },
    { gemeten: '2026-06-10T05:10:00Z', klasse: 'thuis', plek: 'Thuis', status: 'Slapen', onzeker: false },
    { gemeten: '2026-06-10T06:30:00Z', klasse: 'thuis', plek: 'Thuis', status: 'Wakker', onzeker: false },
    { gemeten: '2026-06-10T07:10:00Z', klasse: 'overig', plek: null, status: 'Autorijden', onzeker: false },
    { gemeten: '2026-06-10T07:30:00Z', klasse: 'werk', plek: 'Tolgaarde', status: 'Wakker', onzeker: false },
    { gemeten: '2026-06-10T07:40:00Z', klasse: 'werk', plek: 'Tolgaarde', status: 'Wakker', onzeker: true }];
  t = io(ver); u = await t.m.actie({ opdracht: 'verloop' });
  toets('verloop vandaag: 4 wissels, samengevoegd, NL-tijd', u.ok && u.dag === '2026-06-10' && u.wissels.length === 4 && u.wissels[0].meldingen === 2 && u.wissels[0].tot === '2026-06-10 07:10' && u.wissels[3].plek === 'Tolgaarde' && u.wissels[3].van === '2026-06-10 09:30' && u.wissels[3].onzeker === true && u.wissels[0].onzeker === false && u.meldingen === 6 && u.afgekapt === false, u);
  toets('verloop: geen coördinaten in query of uitvoer', !/lat|lon/.test(t.log.q[0]) && !/lat|lon/.test(JSON.stringify(u)), t.log.q[0]);
  toets('verloop: query met dag en proef uitgesloten', /'2026-06-10'::date/.test(t.log.q[0]) && /bron <> 'proef'/.test(t.log.q[0]) && /limit 401/.test(t.log.q[0]), t.log.q[0]);
  t = io(ver); u = await t.m.actie({ opdracht: 'verloop', dag: '2026-06-03' });
  toets('verloop 7 dagen terug mag', u.ok && u.dag === '2026-06-03', u);
  for (const [naam, dag] of [['8 dagen terug', '2026-06-02'], ['toekomst', '2026-06-11'], ['rommel', "2026-06-10'; drop table x; --"], ['vorm', '10-06-2026'], ['geen datum', '2026-02-31x'], ['onmogelijke datum', '2026-06-31']]) {
    t = io(ver); u = await t.m.actie({ opdracht: 'verloop', dag: dag });
    toets('verloop ' + naam + ' → fout zonder query', u.ok === false && t.log.q.length === 0, u);
  }
  const veel = Array.from({ length: 401 }, function (_, i) { return { gemeten: new Date(NU - (401 - i) * 60000).toISOString(), klasse: 'thuis', plek: 'Thuis', status: i % 2 ? 'Wakker' : 'Slapen', onzeker: false }; });
  t = io(veel); u = await t.m.actie({ opdracht: 'verloop' });
  toets('verloop afgekapt bij 400', u.afgekapt === true && u.meldingen === 400 && u.wissels.length === 400, { a: u.afgekapt, m: u.meldingen, w: u.wissels.length });
  t = io([rij]); u = await t.m.actie({ opdracht: 'wis' });
  toets('onbekende opdracht → fout zonder query', u.ok === false && t.log.q.length === 0, u);

  const src = require(require('path').resolve('test/server-bron.js')).plat();
  toets('grens locatie in SMAL_GRENS', /signal: 60, locatie: 120[ ,]/.test(src));
  toets('niet alleen met beurtpas', !/SMAL_ALLEEN_PAS = new Set\([^)]*'locatie'/.test(src));
  const a = src.indexOf("  if (actie === 'locatie') {"), b = src.indexOf("  if (actie === 'rooster') {", a);
  toets('blok in smalActie', a > 0 && b > a);
  toets('leeslog zonder plek of coördinaten', a > 0 && !/plek|lat|lon|plaats/.test(src.slice(src.indexOf('schrijfLog', a), src.indexOf('\n', src.indexOf('schrijfLog', a)))));
  toets('module krijgt eindjesSql en telRitNu', /require\(p\)\.maak\(\{ sql: eindjesSql, rit: telRitNu, routeZin:/.test(src));
  toets('woonplaatsenlijst compleet', require('./woonplaatsen-nl.json').rijen.length > 2400);

  if (fs.existsSync('/app/sb-sql')) {
    // Echt op de pod: draaien beide queries (read only)? Alleen de sleutels/aantallen tonen, geen locatie.
    const echt = M.maak({ sql: async function (q) { const out = execFileSync('/app/sb-sql', [], { input: 'set transaction read only;\n' + q, encoding: 'utf8' }); const j = out.trim() ? JSON.parse(out) : []; if (!Array.isArray(j)) throw new Error(JSON.stringify(j).slice(0, 200)); return j; }, rit: function () { return null; } });
    try { u = await echt.actie({ opdracht: 'nu' }); toets('pod: nu-query draait', u.ok && u.bekend === true && typeof u.klasse === 'string', Object.keys(u)); } catch (e) { toets('pod: nu-query draait', false, String(e.message)); }
    try { u = await echt.actie({ opdracht: 'verloop' }); toets('pod: verloop-query draait', u.ok && u.meldingen > 0 && u.wissels.length > 0, { ok: u.ok, m: u.meldingen, fout: u.fout }); } catch (e) { toets('pod: verloop-query draait', false, String(e.message)); }
  } else console.log('OVERGESLAGEN pod-queries (geen /app/sb-sql)');
  console.log('locatie-lezen: ' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})();
JS
