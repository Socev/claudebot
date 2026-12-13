#!/usr/bin/env bash
# wv4700 (A1b systeemreview 8-12, "de lijst klein"): groepen in GET /app/vandaag. Leest appActies/appActiesStapel/appActiesNu statisch uit
# server.js en draait ze met verzonnen rijen (vaste klok: woensdag 9-12-2026 10:00 NL; maandag = 7-12).
#   1. daglijst met kolom groep (week/vraag) + groepsrijen van dezelfde ochtend: stapel.groepen telt open per groep; groep + vraag 'gedaan' door
#   2. (Codex MOET 2) dag zonder groepsrijen = geen groepen van gisteren; zaterdag met eigen (privé-)groepen = alleen die
#   3. oude rijen zonder groep: weekstapel zoals sinds wv3710 (groepen null)
#   4. wv4791: daglijst zonder maximum (40 regels) en groepen erna (95, posities 41…135): niets gekapt
# Gebruik: bash test/actielijst-groepen.sh [pad/naar/server.js]
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4744: server.js met de delen teruggevouwen (server-delen/)
BRON="${1:-$SERVER_PLAT}" node - <<'JS'
const fs = require('fs'), vm = require('vm');
const s = fs.readFileSync(process.env.BRON, 'utf8');
const kop = fs.readFileSync('test/actielijst-kop.sh', 'utf8');
const { blok, regel } = new Function('s', kop.slice(kop.indexOf('function blok('), kop.indexOf('const NU =')) + '\nreturn { blok, regel };')(s);
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); if (!ok) fout++; };
const NU = Date.parse('2026-12-09T09:00:00Z');
let nn = 0;
const rij = (datum, positie, extra) => Object.assign({ datum, positie, nonce: (++nn).toString(16).padStart(32, 'e'), message_id: 0, status: 'open', verloopt: NU + 864e5, regel: positie + '. Proefklus ' + positie, bron: 'actie_state', sleutel: 'k' + nn, verzonden_op: datum + 'T06:05:00Z' }, extra || {});
const RealDate = Date;
class FD extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NU); } static now() { return NU; } }
const ctx = { console, Date: FD, JSON, Object, String, Number, Math, isFinite, Array, RegExp, appSleutelMasker: (x) => x, appStaat: { tellers: {} } };
vm.createContext(ctx);
const code = [blok('function appYmd('), blok('function appYmdPlus('), blok('function appKort('), regel("const APP_KEUZE = {"), regel('const APP_TERUG_MS'),
  blok('function appPortieLopend('), blok('function appActieRegel('), blok('function appActies('), blok('function appActiesStapel('), blok('function appActiesTeller('), blok('function appActiesNu(')].join('\n');
try { vm.runInContext(code + '\nthis.__f = { appActies, appActiesNu };', ctx); }
catch (e) { console.log('ROOD  laden: ' + e.message); process.exit(1); }
const F = ctx.__f;
const di = [rij('2026-12-08', 1, { groep: 'week' }), rij('2026-12-08', 11, { week: true, groep: 'geparkeerd' }), rij('2026-12-08', 12, { week: true, groep: 'wacht' })];
const wo = [rij('2026-12-09', 1, { groep: 'week' }), rij('2026-12-09', 2, { groep: 'vraag', vraag: 'gedaan' }), rij('2026-12-09', 3, { groep: 'vraag', vraag: 'besluit' }),
  rij('2026-12-09', 11, { week: true, groep: 'geparkeerd' }), rij('2026-12-09', 12, { week: true, groep: 'geparkeerd' }), rij('2026-12-09', 13, { week: true, groep: 'socev' }),
  rij('2026-12-09', 14, { week: true, groep: 'geparkeerd', status: 'afgehandeld', keuze: 'gedaan', getikt_op: '2026-12-09T08:00:00Z' })];
const a = F.appActiesNu(F.appActies(di.concat(wo), '2026-12-09', NU));
toets('1 daglijst wo: 3 regels met groep, vraag gedaan doorgegeven', a.datum === '2026-12-09' && a.items.length === 3 && a.items[1].groep === 'vraag' && a.items[1].vraag === 'gedaan' && a.items[0].groep === 'week', a.items);
toets('1b groepen van wo (4 rijen), open: 2 geparkeerd, 0 wacht, 1 socev', a.stapel && a.stapel.datum === '2026-12-09' && a.stapel.totaal === 4 && JSON.stringify(a.stapel.groepen) === '{"geparkeerd":2,"wacht":0,"socev":1}', a.stapel);
toets('1c groep per regel in de groepen', a.stapel.items.map((x) => x.groep).join() === 'geparkeerd,geparkeerd,socev,geparkeerd', a.stapel.items);
const zonder = F.appActiesNu(F.appActies(di.concat(wo.filter((r) => !r.week)), '2026-12-09', NU));
toets('2 wo zonder groepsrijen: geen groepen van dinsdag (MOET 2)', zonder.stapel === null && zonder.datum === '2026-12-09', zonder.stapel);
const za = [rij('2026-12-12', 1, { groep: 'week' }), rij('2026-12-12', 11, { week: true, groep: 'geparkeerd' })];
const zat = F.appActiesNu(F.appActies(di.concat(wo, za), '2026-12-12', Date.parse('2026-12-12T09:00:00Z')));
toets('2b zaterdag: alleen de eigen (privé-)groepen van zaterdag', zat.stapel && zat.stapel.datum === '2026-12-12' && zat.stapel.totaal === 1, zat.stapel);
const oud = [rij('2026-12-09', 1), rij('2026-12-07', 11, { week: true }), rij('2026-12-07', 12, { week: true })];
const o = F.appActiesNu(F.appActies(oud, '2026-12-09', NU));
toets('3 oude rijen zonder groep: weekstapel van maandag, groepen null, groep null op de regel', o.stapel && o.stapel.datum === '2026-12-07' && o.stapel.groepen === null && o.items[0].groep === null, o.stapel);
toets('3b onbekende vraag wordt null', F.appActies([rij('2026-12-09', 1, { vraag: 'iets', groep: 'raar' })], '2026-12-09', NU).items[0].vraag === null, null);
// wv4791 (geen maximum): 40 regels daglijst + groepen vanaf 41; de app krijgt alle 40, de groepen allemaal (ook boven 90)
const lang = Array.from({ length: 40 }, (_, i) => rij('2026-12-14', i + 1, { groep: i < 38 ? 'week' : 'vraag', vraag: i < 38 ? '' : 'besluit' }))
  .concat(Array.from({ length: 95 }, (_, i) => rij('2026-12-14', 41 + i, { week: true, groep: i % 2 ? 'wacht' : 'geparkeerd' })));
const L = F.appActiesNu(F.appActies(lang, '2026-12-14', Date.parse('2026-12-14T09:00:00Z')));
toets('4 lange daglijst: alle 40 regels, op positie', L.items.length === 40 && L.items[39].positie === 40 && L.items[39].vraag === 'besluit', L.items.length);
toets('4b groepen ná de daglijst: alle 95, eerste op 41, laatste op 135', L.stapel && L.stapel.totaal === 95 && L.stapel.items[0].positie === 41 && L.stapel.items[94].positie === 135, L.stapel && L.stapel.totaal);
console.log((fout ? 'ROOD' : 'GROEN') + ' fouten: ' + fout);
process.exit(fout ? 1 : 0);
JS
