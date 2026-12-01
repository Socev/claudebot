#!/usr/bin/env bash
# Toetst de huurfactuur RondOm 2027 (wv4466, 1-12-2026): eerst de CI-poort (facturen-huur.js puur: alleen crypto, facturen-aanhef.js en
# facturen-boekstuk.js, geen klok), dan de node-toetsen met verzonnen adressen en PDF's en een nep-I/O plus de migratie op een wegwerpdatabase.
# Raakt Gmail, de verzender, /opt/data/facturen en de vault niet. Gebruik: bash test/facturen-huur.sh
set -u
cd "$(dirname "$0")/.." || exit 1
C=$(grep -vE '^\s*(\*|//)' facturen-huur.js)
if echo "$C" | grep -nE "require\([\`'\"](node:)?(fs(/promises)?|os|http|https|net|tls|dgram|dns|child_process|worker_threads|cluster|vm|undici)[\`'\"]\)|\bfetch\s*\(|process\.|import\("; then
  echo "ROOD  CI-poort: facturen-huur.js laadt een bestand-, netwerk- of procesmodule"; exit 1
fi
if echo "$C" | sed 's/new Date(\s*[^)[:space:]]/NIEUWEDATUM(/g' | grep -nE "Date\.now\s*\(|new Date\b|(^|[^.A-Za-z0-9_])Date\(|\.format(ToParts)?\(\s*\)|Math\.random"; then
  echo "ROOD  CI-poort: facturen-huur.js leest zelf de klok"; exit 1
fi
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(crypto|\./facturen-aanhef\.js|\./facturen-boekstuk\.js)'\)$"; then
  echo "ROOD  CI-poort: facturen-huur.js laadt een module buiten crypto, facturen-aanhef.js en facturen-boekstuk.js"; exit 1
fi
echo "GROEN CI-poort: facturen-huur.js puur"
node --no-warnings --test --test-reporter=spec test/facturen-huur.test.js
