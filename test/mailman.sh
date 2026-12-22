#!/usr/bin/env bash
# Toetst OVIS MailMan in de schaduw (wv1856, 28-10-2026; bouwplan vault "01_Ontwikkeling/OVIS MailMan - mailrouter vóór OVIS Intake
# (bouwplan 27-10-2026).md" § O.3–O.11b): de tien Jev-proefuitslagen van O.1, de reviewpunten #1–#15, de ronde tegen een wegwerp-logboek,
# de App-routes, en de koppeling in server.js en uitrol.sh. Eerst de CI-poort: alleen fs, path, crypto en node:sqlite; een RegExp uit
# invoer alleen in veiligeRegex. Raakt /opt/data niet. Gebruik: bash test/mailman.sh
set -u
cd "$(dirname "$0")/.." || exit 1
export NODE_OPTIONS="${NODE_OPTIONS:-} --require $PWD/test/geen-fsync.js"   # wv4948: wegwerpdatabanken niet op de schijf laten wachten
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
C=$(grep -vE '^\s*(\*|//)' mailman.js)
if echo "$C" | grep -nE "require\([\`'\"](node:)?(http|https|net|tls|dgram|dns|child_process|worker_threads|cluster|vm|undici)[\`'\"]\)|\bfetch\s*\(|process\.(binding|dlopen)|import\(|console\.|\beval\("; then
  echo "ROOD  CI-poort: mailman.js laadt een netwerk- of procesmodule, logt naar de console of gebruikt eval"; exit 1
fi
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto|node:sqlite)'\)$"; then
  echo "ROOD  CI-poort: mailman.js laadt een module buiten fs, path, crypto en node:sqlite"; exit 1
fi
# vaste patronen uit letterlijke tekst (wv1998: const X_RE = new RegExp('…' + BEDRAG, …)) tellen niet als invoer (wv2029: poort was rood)
R=$(echo "$C" | grep 'new RegExp(' | grep -vE "^const [A-Z_]+_RE = new RegExp\('[^']*' \+ BEDRAG, '[gi]+'\);$")
if [ "$(echo "$R" | grep -c 'new RegExp(')" != "1" ] || ! echo "$R" | grep -q "return { ok: true, re: new RegExp(s, 'i') }"; then
  echo "ROOD  CI-poort: een RegExp uit invoer buiten veiligeRegex"; exit 1
fi
echo "GROEN CI-poort: mailman.js alleen lokaal, regex alleen na de vormtoets"
f=0
grep -q "mailmanIsPad(req)) return mailmanRoute" "$SERVER_PLAT" || { echo "ROOD  server.js: /mailman/* niet vóór handleRequest"; f=1; }
grep -q "route.indexOf('POST /app/mailman/') === 0" "$SERVER_PLAT" || { echo "ROOD  server.js: /app/mailman niet in de app-routes"; f=1; }
grep -q "if (route === 'POST /app/mailman/mail') return appMailmanMail(res, a, d || {});" "$SERVER_PLAT" || { echo "ROOD  server.js: voorbeeld rechts (wv2029) niet gekoppeld"; f=1; }
! grep -q "appAfscherm" "$SERVER_PLAT" || { echo "ROOD  server.js: afscherming per apparaat nog aanwezig (wv3446: weg)"; f=1; }
grep -q "return typeof appMailZaken === 'function' ? appMailZaken(req, res, a, route)" "$SERVER_PLAT" || { echo "ROOD  server.js: GET /app/mail/zaken (wv2218) niet gekoppeld"; f=1; }
! grep -q "Privépost is op dit apparaat afgeschermd" "$SERVER_PLAT" || { echo "ROOD  server.js: de mail-lijst schermt privépost nog af (wv3446: weg)"; f=1; }
grep -q "mailman: typeof mailmanInfo" "$SERVER_PLAT" || { echo "ROOD  server.js: mailman ontbreekt in /health"; f=1; }
grep -q "r = toets ? await mailman.verkoopToets(d) : mailman.n8n" "$SERVER_PLAT" || { echo "ROOD  server.js: /mailman/verkoop/toets niet via verkoopToets"; f=1; }
grep -q "proces: intakeProces, verkoopTmp: '/dev/shm'" "$SERVER_PLAT" || { echo "ROOD  server.js: verkoop-lezer niet lokaal in /dev/shm"; f=1; }
grep -q "if (toets && typeof mailman.verkoopBezig === 'function' && mailman.verkoopBezig()) { req.resume(); return mailmanStuur(res, 429" "$SERVER_PLAT" || { echo "ROOD  server.js: tweede pdf-toets wordt eerst ingelezen"; f=1; }
grep -q "if (!rolPrimair()) { req.resume(); return mailmanStuur(res, 503" "$SERVER_PLAT" || { echo "ROOD  server.js: /mailman niet alleen op de primaire kant"; f=1; }
grep -qE '^RELEASE_OPTIONEEL=".* mailman\.js ' uitrol.sh || { echo "ROOD  uitrol.sh: mailman.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -q "^COPY mailman.js /app/release-bootstrap/mailman.js" Dockerfile || { echo "ROOD  Dockerfile: mailman.js niet in release-bootstrap"; f=1; }
[ $f = 0 ] && echo "GROEN koppeling server.js, uitrol.sh en Dockerfile"
node --no-warnings --test --test-reporter=spec test/mailman.test.js || f=1
node --no-warnings --test --test-reporter=spec test/mailman-poort.test.js || f=1   # wv4326 Intake-poort
node --no-warnings --test --test-reporter=spec test/mailman-contact-start.test.js || f=1   # wv4565 contactencache bij start
node --no-warnings --test --test-reporter=spec test/mail-intake-stuk.test.js || f=1   # wv2344: Intake-stuk per mailzaak
exit $f
