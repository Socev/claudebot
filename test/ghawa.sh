#!/usr/bin/env bash
# Toetst OVIS GHAWA fase 1 (wv2877), fase 2 (wv2880), fase 3 (wv2883, website) en fase 4 (wv2886, stichting): CI-poort (ghawa.js laadt alleen fs, path, node:sqlite en ghawa-bij.js; ghawa-bij.js
# daarnaast os, crypto en child_process alleen voor pdftotext; geen netwerk, geen log), koppeling in server.js (GET-routes en precies vijf
# POST-routes achter de app-poort, /health.ghawa), uitrol.sh, APP_IDS, en de rekenkern + routes in test/ghawa.test.js en test/ghawa-bij.test.js
# (verzonnen cijfers; de naspeeltoetsen op het echte overdrachtsbestand en de echte bankregels staan buiten de repo).
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
f=0
C=$(grep -vE '^\s*(\*|//)' ghawa.js)
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|node:sqlite|\./ghawa-bij\.js|\./ghawa-stichting\.js|\./ghawa-voorstel\.js)'\)$|^require\(path\.resolve"; then echo "ROOD  CI-poort: ghawa.js laadt een andere module"; f=1; fi
if echo "$C" | grep -vE "require\.main === module|process\.(argv|stdout|stderr|exit)" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|child_process"; then echo "ROOD  CI-poort: ghawa.js raakt netwerk, proces of log"; f=1; fi
# losse GHAWA-bank- of donateurvelden alleen in de twee INTERNE routes (donateursRoute, indelenRoute) en in de invoer
if echo "$C" | grep -nE "FROM (bankregel_ghawa|donateur)\b" | grep -vE "SUM\(|COUNT\(|saldo_cent|DELETE|keten|naam FROM donateur|GROUP BY rek|naam, soort, vast, verwacht_cent FROM donateur|const sel = |GROUP BY 1, 2" ; then echo "ROOD  ghawa.js leest losse donateur- of GHAWA-bankvelden"; f=1; fi
B=$(grep -vE '^\s*(\*|//)' ghawa-bij.js)
if echo "$B" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|node:sqlite|os|crypto|child_process)'\)$"; then echo "ROOD  CI-poort: ghawa-bij.js laadt een andere module"; f=1; fi
if echo "$B" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|https?\b|\bnet\b"; then echo "ROOD  CI-poort: ghawa-bij.js raakt netwerk, proces of log"; f=1; fi
if [ "$(echo "$B" | grep -cE "spawnSync\(")" != 1 ] || ! echo "$B" | grep -qE "spawnSync\('pdftotext', \['-layout'"; then echo "ROOD  ghawa-bij.js: proces anders dan één pdftotext"; f=1; fi
# wv2886 (fase 4, Stichting): ghawa-stichting.js leest alleen vault-bestanden (fs, path, crypto); geen netwerk, proces, log of schrijven buiten de databank
T=$(grep -vE '^\s*(\*|//)' ghawa-stichting.js)
if echo "$T" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto)'\)$"; then echo "ROOD  CI-poort: ghawa-stichting.js laadt een andere module"; f=1; fi
if echo "$T" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|child_process|writeFile|appendFile|unlink|rmSync|mkdirSync|renameSync"; then echo "ROOD  CI-poort: ghawa-stichting.js raakt netwerk, proces, log of schrijft bestanden"; f=1; fi
if echo "$T" | grep -nE "FROM (bankregel_ghawa|donateur)\b"; then echo "ROOD  ghawa-stichting.js leest donateur- of GHAWA-bankvelden"; f=1; fi
# wv3920: ghawa-voorstel.js alleen fs, path, crypto; geen netwerk, proces of log; in de release
V=$(grep -vE '^\s*(\*|//)' ghawa-voorstel.js)
if echo "$V" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto)'\)$"; then echo "ROOD  CI-poort: ghawa-voorstel.js laadt een andere module"; f=1; fi
if echo "$V" | grep -nE "\bfetch\s*\(|process\.|import\(|console\.|\beval\(|new Function|child_process"; then echo "ROOD  CI-poort: ghawa-voorstel.js raakt netwerk, proces of log"; f=1; fi
grep -qE '^RELEASE_OPTIONEEL=".* ghawa-voorstel\.js' uitrol.sh || { echo "ROOD  uitrol.sh: ghawa-voorstel.js niet in RELEASE_OPTIONEEL"; f=1; }
[ $f = 0 ] && echo "GROEN CI-poort: ghawa.js, ghawa-bij.js, ghawa-stichting.js en ghawa-voorstel.js zonder netwerk of log; intern alleen in de interne routes"
grep -qF "|indelen|doelen|stichting|overleg|mensen|voorstellen|vbijlage\/v[0-9]{3}|activiteit" "$SERVER_PLAT" || { echo "ROOD  server.js: GET-routes van fase 4 (doelen, stichting, overleg, mensen) niet in de app-poort"; f=1; }
grep -q "const ghawaApp = (function () {" "$SERVER_PLAT" || { echo "ROOD  server.js: ghawaApp ontbreekt"; f=1; }
grep -qE "if \(route === 'GET /app/ghawa' \|\| /\^GET .*ghawa.*\.test\(route\)" "$SERVER_PLAT" || { echo "ROOD  server.js: route /app/ghawa niet in de app-poort"; f=1; }
grep -qE "^\s+ghawa: typeof ghawaInfo === 'function'" "$SERVER_PLAT" || { echo "ROOD  server.js: /health.ghawa ontbreekt"; f=1; }
P=$(grep -oE "POST \\\\/app\\\\/ghawa\\\\/\([a-z|]+\)" "$SERVER_PLAT")
[ "$P" = 'POST \/app\/ghawa\/(indelen|fonds|afschrift|ronde|bank|vraag|gmail|boek|terug|bon|voorstel)' ] || { echo "ROOD  server.js: POST-routes voor GHAWA zijn niet precies de vijf van fase 2 plus vraag en gmail (wv3919) en boek, terug, bon (wv3953) ($P)"; f=1; }
# wv3953 (L01): boeken en terugdraaien alleen met een verse vingerafdruk, vóór de rekenkern
GA=$(awk '/^async function appGhawa\(/,/^}/' "$SERVER_PLAT")
echo "$GA" | grep -qF "if ((route === 'POST /app/ghawa/boek' || route === 'POST /app/ghawa/terug') && !appVersOk(a, s))" || { echo "ROOD  server.js: boeken of terugdraaien zonder verse vingerafdruk"; f=1; }
# wv3919 (2C63 c): het Gmail-concept gaat alleen via het mailluik (bandjesMailConcept: aan, onderwerp, bericht → concept); geen eigen fetch
GM=$(awk '/^async function appGhawaGmail/,/^}/' "$SERVER_PLAT")
echo "$GM" | grep -qE "bandjesMailConcept\(\{ aan: cv\.aan, onderwerp: cv\.onderwerp, bericht: cv\.bericht \}\)" && ! echo "$GM" | grep -qE "\bfetch\s*\(" \
  || { echo "ROOD  server.js: appGhawaGmail niet alleen via het mailluik"; f=1; }
grep -qE "^RELEASE_OPTIONEEL=\".* ghawa\.js ghawa-bij\.js" uitrol.sh || { echo "ROOD  uitrol.sh: ghawa.js/ghawa-bij.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -qE "'ghawa'" app-vast.js || { echo "ROOD  app-vast.js: ghawa niet in APP_IDS"; f=1; }
[ $f = 0 ] && echo "GROEN koppeling server.js, uitrol.sh en APP_IDS"
# wv2883 (fase 3, website): ghawa-site.js praat alleen via git met de site (geen fetch/http), pusht alleen naar staging (concept, weg) en één keer
# naar main (publiceer); server.js roept publiceer precies één keer aan, na een verse vingerafdruk (verbruikt; sinds wv4664 ook op een pc).
W=$(grep -vE '^\s*(\*|//)' ghawa-site.js)
if echo "$W" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|os|child_process|crypto)'\)$|^require\(p\)$"; then echo "ROOD  CI-poort: ghawa-site.js laadt een andere module"; f=1; fi
if echo "$W" | grep -nE "\bfetch\s*\(|require\('https?'\)|\beval\(|new Function|console\."; then echo "ROOD  CI-poort: ghawa-site.js raakt het net buiten git of logt"; f=1; fi
[ "$(echo "$W" | grep -c "'HEAD:refs/heads/staging'")" = 3 ] || { echo "ROOD  ghawa-site.js: pushen naar staging niet precies drie keer (concept, weg, bedragen wv3954)"; f=1; }
[ "$(echo "$W" | grep -c "'HEAD:refs/heads/main'")" = 1 ] || { echo "ROOD  ghawa-site.js: pushen naar main niet precies één keer"; f=1; }
echo "$W" | grep -qE "push.*--force|'-f'|\+HEAD" && { echo "ROOD  ghawa-site.js: force-push"; f=1; }
[ "$(grep -c "ghawaSite.s.publiceer(" "$SERVER_PLAT")" = 1 ] || { echo "ROOD  server.js: publiceer niet precies één aanroep"; f=1; }
PB=$(awk '/^async function appGhawaWebsite/,/^}/' "$SERVER_PLAT")
# wv4664 (David 7-12-2026, toestemmingenregister ghawa-website g): ook op een pc met een vaste plek, wel altijd een verse bevestiging van
# dat apparaat; 'door' (merge-bericht + site-log) zet de pod zelf, nooit uit de body.
echo "$PB" | grep -q "if (wat === 'publiceer') {" && echo "$PB" | grep -q "if (!appVersOk(a, s))" && echo "$PB" | grep -q "s.vers_tot = 0;" \
  || { echo "ROOD  server.js: publiceren zonder verse vingerafdruk"; f=1; }
echo "$PB" | grep -q "a.soort === 'vast') return appWeiger(res, 403" && { echo "ROOD  server.js: publiceren weer dicht op een pc (wv4664)"; f=1; }
echo "$PB" | grep -qF "ghawaSite.s.publiceer({ sha: d && d.sha, door: a && a.soort === 'vast'" || { echo "ROOD  server.js: publiceer krijgt meer dan sha uit de body"; f=1; }
grep -qF "/^(GET \/app\/ghawa\/website|POST \/app\/ghawa\/website\/(concept|weg|publiceer|bedragen))$/.test(route)" "$SERVER_PLAT" || { echo "ROOD  server.js: website-routes niet precies GET + concept/weg/publiceer/bedragen"; f=1; }
# wv3954 (L04): bedragen op de proefsite alleen met een verse vingerafdruk, en ghawa-site.js weigert zonder de eigen schakelaar
echo "$PB" | grep -q "if (wat === 'bedragen') {" && echo "$PB" | grep -q "ghawa bedragen, niet vers" || { echo "ROOD  server.js: bedragen zonder verse vingerafdruk"; f=1; }
echo "$W" | grep -q "if (!bedragenAan()) return { status: 403" || { echo "ROOD  ghawa-site.js: bedragen zonder schakelaar"; f=1; }
grep -qE "^RELEASE_OPTIONEEL=\".* ghawa-site\.js ghawa-stichting\.js" uitrol.sh || { echo "ROOD  uitrol.sh: ghawa-site.js/ghawa-stichting.js niet in RELEASE_OPTIONEEL"; f=1; }
[ $f = 0 ] && echo "GROEN website: alleen git, staging 3× / main 1×, publiceren en bedragen achter vingerafdruk"
node --no-warnings --test --test-reporter=spec test/ghawa.test.js test/ghawa-bij.test.js test/ghawa-2c63.test.js test/ghawa-teboeken.test.js test/ghawa-voorstel.test.js test/ghawa-site.test.js test/ghawa-stichting.test.js test/ghawa-mijlpalen.test.js test/ghawa-l03-l04.test.js || f=1
exit $f
