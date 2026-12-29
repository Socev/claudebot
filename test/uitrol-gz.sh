#!/usr/bin/env bash
# Toetst wv5324 (29-12-2026): uitrol.sh en een .gz in RELEASE_OPTIONEEL. Een heel .gz gaat mee (byte voor byte), een kapot .gz of een .json.gz
# zonder geldige JSON weigert de uitrol. Waarom: wegen-nl.json.gz ging door node --check en hield elke uitrol tegen.
# Alles in een eigen map; droog. Kruisproef: UITROL_SCRIPT=<oude uitrol.sh> - dan is 1 rood.
set -u
cd "$(dirname "$0")/.." || exit 1
HIER="$(pwd)"; SCRIPT="${UITROL_SCRIPT:-$HIER/uitrol.sh}"
W="$(mktemp -d /tmp/uitrol-gz-XXXXXX)"; trap 'rm -rf "$W"' EXIT
fout=0; toets(){ if [ "$2" = 0 ]; then echo "GROEN $1"; else echo "ROOD  $1${3:+  [$3]}"; fout=$((fout+1)); fi; }
git init -q --bare "$W/origin.git"; git clone -q "$W/origin.git" "$W/kloon" 2>/dev/null
cd "$W/kloon" || exit 1
git config user.email t@t; git config user.name t
for f in server.js telegram-reader.js koppel-telegram.js; do echo "// $f" > "$f"; done; echo '{}' > package.json
cp "$HIER/vault_veilig.py" .
sed -e 's/^RELEASE_OPTIONEEL="[^"]*"$/RELEASE_OPTIONEEL="w.json.gz t.gz"/' -e 's/^RELEASE_MAPPEN="[^"]*"$/RELEASE_MAPPEN="intake"/' "$SCRIPT" > uitrol.sh
APP="$W/app"
proef(){ git add -A; git commit -qm x; git push -q origin HEAD:main 2>/dev/null; S="$(git rev-parse HEAD)"; : > "$W/uitrol.log"; printf '# box\n\n**Formaat** x\n' > "$W/box.md"
  env APP_ROOT="$APP" BIN_DIR="$W" UITROL_REPO="$W/kloon" UITROL_MARKER="$W/marker" UITROL_NU=1 UITROL_DATAKAART=0 UITROL_DROOG=1 \
    UITROL_BOX="$W/box.md" PORT=1 bash "$W/kloon/uitrol.sh" "$S" >> "$W/out" 2>&1; rc=$?; R="$APP/releases/${S:0:12}"; }
weigert(){ [ "$rc" = 1 ] && grep -q "FOUT: $2" "$W/uitrol.log" && [ ! -e "$R" ]; toets "$1" $? "rc $rc $(tail -1 "$W/uitrol.log")"; }

head -c 200000 /dev/urandom | base64 | tr -d '\n' | sed 's/.*/{"wegen":"&"}/' | gzip -n > w.json.gz; echo 'geen json' | gzip -n > t.gz; proef
[ "$rc" = 0 ] && cmp -s w.json.gz "$R/w.json.gz" && cmp -s t.gz "$R/t.gz"; toets "1 heel .json.gz en .gz gaan ongewijzigd mee" $? "rc $rc $(tail -1 "$W/uitrol.log")"
cp w.json.gz "$W/goed"; head -c 100000 "$W/goed" > w.json.gz; proef; weigert "2 afgekapt .json.gz geweigerd" "w.json.gz van .* is geen heel gzip-bestand"
echo '{"a":' | gzip -n > w.json.gz; proef; weigert "3 heel .gz met kapotte JSON geweigerd" "w.json.gz van .* bevat geen geldige JSON"
cp "$W/goed" w.json.gz; echo 'platte tekst' > t.gz; proef; weigert "4 .gz dat geen gzip is geweigerd" "t.gz van .* is geen heel gzip-bestand"

[ "$fout" = 0 ] && { echo; echo "ALLES GROEN"; exit 0; }
echo; echo "$fout ROOD"; exit 1
