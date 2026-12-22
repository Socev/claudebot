#!/usr/bin/env bash
# wv4686: elke deeltoets draait één keer (uitvoer bewaard voor de telling); twee keer liep de stap onder podbelasting over de 120 s van de snelle kern.
# Toetst OVIS PMA fase 1 (wv3037), fase 2 (wv3047) en de bomgrens (wv3409): CI-poort (pma.js laadt alleen fs, path, crypto, zlib en node:sqlite; geen netwerk, proces of log),
# koppeling in server.js (één GET en precies vier POST-routes achter de app-poort, glijden, bodygrens van controleer, /health.pma, geen inhoud
# in de log), uitrol.sh en APP_IDS, en de lezer + overlap + pseudoniem + routes in test/pma.test.js (verzonnen exports, test/pma-maak.js).
set -u
cd "$(dirname "$0")/.." || exit 1
export NODE_OPTIONS="${NODE_OPTIONS:-} --require $PWD/test/geen-fsync.js"   # wv4948: wegwerpdatabanken niet op de schijf laten wachten
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
f=0
C=$(grep -vE '^\s*(\*|//)' pma.js)
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto|zlib|node:sqlite)'\)$"; then echo "ROOD  CI-poort: pma.js laadt een andere module"; f=1; fi
if echo "$C" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|child_process|https?:|\bnet\b|XMLHttpRequest|WebSocket"; then echo "ROOD  CI-poort: pma.js raakt netwerk, proces of log"; f=1; fi
[ $f = 0 ] && echo "GROEN CI-poort: pma.js heeft geen netwerk, proces of log"
grep -q "const pmaApp = (function () {" "$SERVER_PLAT" || { echo "ROOD  server.js: pmaApp ontbreekt"; f=1; }
P=$(grep -oE "POST \\\\/app\\\\/pma\\\\/\([a-z|]+\)" "$SERVER_PLAT")
[ "$P" = 'POST \/app\/pma\/(controleer|inlees|intrek|code|koppel|rol|rooster|persoon)' ] || { echo "ROOD  server.js: POST-routes van PMA zijn niet precies de acht ($P)"; f=1; }
grep -qF "route === 'GET /app/pma/personeel'" "$SERVER_PLAT" || { echo "ROOD  server.js: GET /app/pma/personeel ontbreekt (wv3047)"; f=1; }
grep -qF "['controleer', 'inlees', 'intrek', 'code', 'koppel', 'rol', 'rooster', 'persoon'].forEach(function (r) { APP_GLIJD_ROUTES.add('POST /app/pma/' + r); });" "$SERVER_PLAT" || { echo "ROOD  server.js: PMA-routes verlengen de sessie niet"; f=1; }
grep -qF "p === '/app/pma/controleer' ? APP_PMA_MAX_BODY" "$SERVER_PLAT" || { echo "ROOD  server.js: bodygrens voor controleer ontbreekt"; f=1; }
grep -qE "^\s+pma: typeof pmaInfo === 'function'" "$SERVER_PLAT" || { echo "ROOD  server.js: /health.pma ontbreekt"; f=1; }
grep -qE "^RELEASE_OPTIONEEL=\".* pma\.js" uitrol.sh || { echo "ROOD  uitrol.sh: pma.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -qE "'pma'(, '[a-z-]+')*\]" app-vast.js || { echo "ROOD  app-vast.js: pma niet in APP_IDS"; f=1; }
B=$(awk '/── OVIS PMA \(wv3037/,/── einde OVIS PMA ──/' "$SERVER_PLAT")
[ -n "$B" ] || { echo "ROOD  server.js: blok OVIS PMA niet gevonden"; f=1; }
# wv3047: het personeel komt alleen via de lokale Nmbrs-opdracht 'pma' (geen netwerk) en de bestandsnamen van de dossiers
if echo "$B" | grep -nE "nmbrsKind\('(ronde|peil|wissel|ververs|intrek)'"; then echo "ROOD  server.js: PMA start een Nmbrs-opdracht met netwerk"; f=1; fi
echo "$B" | grep -qF "nmbrsKind('pma', {})" || { echo "ROOD  server.js: PMA leest het personeel niet via nmbrsKind('pma')"; f=1; }
if echo "$B" | grep -nE "logError\([^)]*(e\.message|String\(e|d\.|u\.body)|schrijfLog"; then echo "ROOD  server.js: PMA logt inhoud"; f=1; fi
if echo "$B" | grep -nE "finD1\(" | grep -viE "SELECT"; then echo "ROOD  server.js: PMA doet iets anders dan lezen op fin-datahub"; f=1; fi
[ $f = 0 ] && echo "GROEN koppeling: server.js, uitrol.sh, APP_IDS"
o=$(node --test test/pma.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma.test.js"; f=1; }
o=$(node --test test/pma-werkdag.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-werkdag.test.js (wv3047: werkdagregels en personeel)"; f=1; }
o=$(node --test test/pma-vergoed.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-vergoed.test.js (wv4486: exportvorm met Vergoed en Actief)"; f=1; }
o=$(node --test test/pma-waarnemer.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-waarnemer.test.js (wv4218: waarnemers via het DocPlan-rooster)"; f=1; }
o=$(node --test test/pma-bom.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-bom.test.js (wv3409: kapotte of opgeblazen ZIP wordt snel en zuinig geweigerd)"; f=1; }
o=$(node --test test/pma-chat.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-chat.test.js (wv4212: PMA-ZIP via de chat, wacht, ontbreekt)"; f=1; }
o=$(node --test test/pma-chat-server.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-chat-server.test.js (wv4212: regel in het hoofdkanaal)"; f=1; }
grep -qF "if (kanaal === 'hoofd' && upload) { try { pmaChat = pmaChatIn(upload); }" "$SERVER_PLAT" || { echo "ROOD  server.js: PMA-ZIP in het hoofdkanaal wordt niet gecontroleerd (wv4212)"; f=1; }
o=$(node --test test/pma-export.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-export.test.js (wv4219: exportherinnering, kwartaalkaart en ochtendregel)"; f=1; }
grep -qF "{ naam: 'pma-export', start_na: [6, 30]" "$SERVER_PLAT" || { echo "ROOD  server.js: nachtketenstap pma-export ontbreekt (wv4219)"; f=1; }
o=$(node --test test/pma-brief.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-brief.test.js (wv4220: brief na inlezen, loketregel)"; f=1; }
grep -qF "if (route === 'POST /app/pma/inlees' && u.status === 200 && u.body && u.body.brief) pmaBriefMeld(u.body.brief)" "$SERVER_PLAT" || { echo "ROOD  server.js: brief na inlezen gaat niet naar het loket (wv4220)"; f=1; }
o=$(node --test test/pma-chatvraag.test.js 2>&1); r=$?; echo "$o" | grep -E "^# (pass|fail)"; [ $r = 0 ] || { echo "ROOD  test/pma-chatvraag.test.js (wv4354: PMA-vragen in de chat, /smal/pma, schakelaar per medewerker)"; f=1; }
exit $f
