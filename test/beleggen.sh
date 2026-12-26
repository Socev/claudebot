#!/usr/bin/env bash
# Toetst OVIS Beleggen fase 1 (wv2982): CI-poort (beleggen.js laadt alleen fs, path, crypto en node:sqlite; geen netwerk, proces of log;
# geen koersdoel of handelsknop-tekst), koppeling in server.js (één GET en precies acht POST-routes achter de app-poort, glijden, bodygrens
# van het bestand, /health.beleggen), uitrol.sh en APP_IDS, en de lezer + rekenwerk + routes in test/beleggen.test.js (verzonnen gegevens).
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
f=0
C=$(grep -vE '^\s*(\*|//)' beleggen.js)
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto|node:sqlite)'\)$"; then echo "ROOD  CI-poort: beleggen.js laadt een andere module"; f=1; fi
if echo "$C" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|child_process|https?:|\bnet\b|XMLHttpRequest|WebSocket"; then echo "ROOD  CI-poort: beleggen.js raakt netwerk, proces of log"; f=1; fi
if echo "$C" | grep -niE "koersdoel|koopadvies|'kopen'|'verkopen'|\"kopen\"|\"verkopen\"|degiro\.(nl|com)|trader\.degiro"; then echo "ROOD  beleggen.js: handelsknop, koersdoel of DEGIRO-adres"; f=1; fi
[ $f = 0 ] && echo "GROEN CI-poort: beleggen.js zonder netwerk, proces, log, handelsknop of DEGIRO-adres"
grep -q "const beleggenApp = (function () {" "$SERVER_PLAT" || { echo "ROOD  server.js: beleggenApp ontbreekt"; f=1; }
P=$(grep -oE "POST \\\\/app\\\\/beleggen\\\\/\([a-z|\\\\/]+\)" "$SERVER_PLAT")
[ "$P" = 'POST \/app\/beleggen\/(plan|soort|positie|transactie|bestand|dagboek|volglijst|signaal|bedrijf|week\/keuze|past)' ] || { echo "ROOD  server.js: POST-routes van Beleggen zijn niet precies de elf ($P)"; f=1; }   # wv2993: +bedrijf, week/keuze; wv3755: +past (leest alleen)
grep -qF "['plan', 'soort', 'positie', 'transactie', 'bestand', 'dagboek', 'volglijst', 'signaal', 'bedrijf', 'week/keuze', 'past'].forEach(function (r) { APP_GLIJD_ROUTES.add('POST /app/beleggen/' + r); });" "$SERVER_PLAT" || { echo "ROOD  server.js: Beleggen-routes verlengen de sessie niet"; f=1; }
grep -qF "p === '/app/beleggen/bestand' ? APP_BELEGGEN_MAX_BODY_VROEG" "$SERVER_PLAT" || { echo "ROOD  server.js: bodygrens voor het bestand ontbreekt"; f=1; }
grep -qE "^\s+beleggen: typeof beleggenInfo === 'function'" "$SERVER_PLAT" || { echo "ROOD  server.js: /health.beleggen ontbreekt"; f=1; }
grep -qE "^RELEASE_OPTIONEEL=\".* beleggen\.js" uitrol.sh || { echo "ROOD  uitrol.sh: beleggen.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -qE "'ghawa', 'beleggen'(, '[a-z-]+')*\]" app-vast.js || { echo "ROOD  app-vast.js: beleggen niet in APP_IDS"; f=1; }
# de route mag geen inhoud loggen: in het server.js-blok alleen vaste teksten in logError
B=$(awk '/── OVIS Beleggen \(wv2982/,/── einde OVIS Beleggen ──/' "$SERVER_PLAT")
if echo "$B" | grep -nE "logError\([^)]*(e\.message|String\(e|d\.|u\.body)"; then echo "ROOD  server.js: Beleggen logt inhoud"; f=1; fi
[ $f = 0 ] && echo "GROEN koppeling: server.js, uitrol.sh, APP_IDS"
# wv3756: /smal/beleggen — grens in SMAL_GRENS, route in smalActie, alleen de bekende velden door (de secret niet), fout zonder inhoud
grep -qE "^const SMAL_GRENS = \{.*\bbeleggen: [0-9]+( \}|,)" "$SERVER_PLAT" || { echo "ROOD  server.js: beleggen niet in SMAL_GRENS"; f=1; }
grep -qF "if (actie === 'beleggen') return beleggenSmal(d);" "$SERVER_PLAT" || { echo "ROOD  server.js: /smal/beleggen niet in smalActie"; f=1; }
node -e '
const fs = require("fs"); const s = require(require("path").resolve("test/server-bron.js")).plat();
const a = s.indexOf("function beleggenSmal(d) {"), b = s.indexOf("// ── einde OVIS Beleggen ──");
let gezien = null, logs = [];
const f = new Function("beleggenApp", "logError", s.slice(a, b) + "; return beleggenSmal;")({ gesprek: (x) => { gezien = x; if (x.opdracht === "boem") throw new Error("geheim-inhoud"); return { status: 200, body: { ok: true } }; } }, (k, e) => logs.push(k + " " + e.message));
let u = f({ secret: "S", beurt: "B", opdracht: "dagboek", naam: "Voorbeeld", waarom: "w", richting: "koop", extra: 1 });
if (u.status !== 200 || "secret" in gezien || "beurt" in gezien || "extra" in gezien || gezien.naam !== "Voorbeeld") { console.log("ROOD  beleggenSmal geeft meer of minder door: " + JSON.stringify(gezien)); process.exit(1); }
u = f({ secret: "S", opdracht: "boem" });
if (u.status !== 503 || logs.join(" ").includes("geheim")) { console.log("ROOD  beleggenSmal: fout lekt inhoud of geen 503"); process.exit(1); }
const g = new Function("beleggenApp", "logError", s.slice(a, b) + "; return beleggenSmal;")(null, () => {});
if (g({ opdracht: "stand" }).status !== 404) { console.log("ROOD  beleggenSmal zonder module geen 404"); process.exit(1); }
console.log("GROEN /smal/beleggen: alleen bekende velden door, fout zonder inhoud, 404 zonder module");
' || f=1
node --test test/beleggen.test.js 2>&1 | tail -n 12 | grep -E "^# (pass|fail)" ; node --test test/beleggen.test.js >/dev/null 2>&1 || { echo "ROOD  test/beleggen.test.js"; f=1; }
node --test test/beleggen-dash.test.js >/dev/null 2>&1 && echo "GROEN test/beleggen-dash.test.js (daglijn, wereldindex, geld-tegels; wv3754)" || { echo "ROOD  test/beleggen-dash.test.js"; f=1; }
node --test test/beleggen-stand.test.js >/dev/null 2>&1 && echo "GROEN test/beleggen-stand.test.js (portefeuille plus latere transacties, Ingelegd uit twee bronnen; wv5175)" || { echo "ROOD  test/beleggen-stand.test.js"; f=1; }
node --test test/beleggen-regels.test.js >/dev/null 2>&1 && echo "GROEN test/beleggen-regels.test.js (opbouwfase, Past dit?, eigen woorden bij een daling; wv3755)" || { echo "ROOD  test/beleggen-regels.test.js"; f=1; }
node --test test/beleggen-bron-koppen.test.js >/dev/null 2>&1 && echo "GROEN test/beleggen-bron-koppen.test.js (Nasdaq-koppen alleen naar Nasdaq, ingepakt antwoord; wv4945)" || { echo "ROOD  test/beleggen-bron-koppen.test.js"; f=1; }
# wv3757 (nr 910 / L10): waarde op datum, peilwaarde 1 januari, Beleggen in Financiën › Vermogen; koppeling in server.js en de bank-lezer
node --test test/beleggen-peil.test.js 2>&1 | grep -E "^# (pass|fail)"
node --test test/beleggen-peil.test.js >/dev/null 2>&1 || { echo "ROOD  test/beleggen-peil.test.js"; node --test test/beleggen-peil.test.js 2>&1 | grep -E "^not ok"; f=1; }
grep -qF "bankKind(['app-financien'], typeof beleggenFinInvoer === 'function' ? beleggenFinInvoer() : {}" "$SERVER_PLAT" || { echo "ROOD  server.js: app-financien krijgt Beleggen niet mee"; f=1; }
grep -qF "appFinBankRoute(res, 'app-vermogen', typeof beleggenFinInvoer === 'function' ? beleggenFinInvoer() : {}" "$SERVER_PLAT" || { echo "ROOD  server.js: app-vermogen krijgt Beleggen niet mee"; f=1; }
grep -qE "^\s+beleggenPeilTik\(\);" "$SERVER_PLAT" || { echo "ROOD  server.js: peilstap niet in de ochtendtik"; f=1; }
[ "$(grep -c "beleggen: geheim.beleggen || null" bank-lezer.js)" = 2 ] || { echo "ROOD  bank-lezer.js: Beleggen niet doorgegeven (app-financien en app-vermogen)"; f=1; }
grep -qF "beleggen: o.beleggen || null" financien-app.js || { echo "ROOD  financien-app.js: Beleggen niet naar het overzicht"; f=1; }
[ $f = 0 ] && echo "GROEN wv3757: peil, Financiën-koppeling"
exit $f
