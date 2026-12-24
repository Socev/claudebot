#!/usr/bin/env bash
# Toetst mailvoorwerk.js (wv2455, 5-11-2026; voorwerk bij vragen in Mail, Mail-laag stap 4 eerste helft): CI-poort (alleen fs, path, crypto,
# node:sqlite; geen netwerk), kandidaatregel, vorm van de modeluitvoer, tik met grenzen, patiëntpoort en injectie vóór het model, op verzoek,
# Gmail-concept alleen zonder "[nog in te vullen" en één keer, opruimen na 14 dagen, en de koppeling in server.js en uitrol.sh. Verzonnen
# mail, nep-luik, nep-model. Raakt /opt/data niet. Gebruik: bash test/mailvoorwerk.sh
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
C=$(grep -vE '^\s*(\*|//)' mailvoorwerk.js)
if echo "$C" | grep -nE "require\([\`'\"](node:)?(http|https|net|tls|dgram|dns|child_process|worker_threads|cluster|vm|undici)[\`'\"]\)|\bfetch\s*\(|process\.(binding|dlopen|env)|import\(|console\.|\beval\("; then
  echo "ROOD  CI-poort: mailvoorwerk.js laadt een netwerk- of procesmodule, leest de omgeving, logt naar de console of gebruikt eval"; exit 1
fi
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto|node:sqlite|\./voorwerk-poort\.js|\./mail-ontvangers\.js|\./mail-voorstel\.js|\./mail-gewoonte\.js)'\)$"; then
  echo "ROOD  CI-poort: mailvoorwerk.js laadt een module buiten fs, path, crypto, node:sqlite, ./voorwerk-poort.js, ./mail-ontvangers.js, ./mail-voorstel.js en ./mail-gewoonte.js"; exit 1
fi
echo "GROEN CI-poort: mailvoorwerk.js alleen lokaal"
f=0
grep -q "route === 'POST /app/mail/voorwerk' || route === 'POST /app/mail/voorwerk/maak' || route === 'POST /app/mail/voorwerk/gmail') return typeof appMailVoorwerk" "$SERVER_PLAT" || { echo "ROOD  server.js: voorwerkroutes niet gekoppeld"; f=1; }
! grep -q "'voorwerk afgeschermd'" "$SERVER_PLAT" || { echo "ROOD  server.js: voorwerk schermt privépost nog af (wv3446: weg)"; f=1; }
grep -q "if (!b || b.postvak !== 'gmail:david') return null;" "$SERVER_PLAT" || { echo "ROOD  server.js: voorwerk leest niet alleen privé via mailBron"; f=1; }
grep -q "claude: harvesterClaude," "$SERVER_PLAT" || { echo "ROOD  server.js: voorwerk niet via de modelaanroep zonder tools"; f=1; }
grep -q "if (rolPrimair()) mailVoorwerk.tik()" "$SERVER_PLAT" || { echo "ROOD  server.js: tik niet alleen op de actieve kant"; f=1; }
grep -q "mail_voorwerk: typeof mailVoorwerkInfo" "$SERVER_PLAT" || { echo "ROOD  server.js: mail_voorwerk ontbreekt in /health"; f=1; }
grep -qE '^RELEASE_OPTIONEEL=".* mailvoorwerk\.js ' uitrol.sh || { echo "ROOD  uitrol.sh: mailvoorwerk.js niet in RELEASE_OPTIONEEL"; f=1; }
[ $f = 0 ] && echo "GROEN koppeling server.js en uitrol.sh"
node --no-warnings --test --test-reporter=spec test/mailvoorwerk.test.js test/mail-ontvangers.test.js || f=1
grep -qE "^RELEASE_OPTIONEEL=\".* mail-ontvangers\.js " uitrol.sh || { echo "ROOD  uitrol.sh: mail-ontvangers.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -q "gesprek: mailGesprekLees," "$SERVER_PLAT" && grep -q "if (actie === 'mailconcept') return mailconceptSmal(d);" "$SERVER_PLAT" || { echo "ROOD  server.js: gesprek of /smal/mailconcept niet gekoppeld"; f=1; }
exit $f
