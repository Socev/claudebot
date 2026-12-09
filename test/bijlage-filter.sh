#!/usr/bin/env bash
# wv4501/wv4516: toets van POST /outlook-bijlage/filter + bijlage-filter.py, met kruisproeven (een uitgeschakelde controle moet rood geven).
set -u
HIER="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(dirname "$HIER")"
node "$HIER/bijlage-filter.test.js" || { echo "bijlage-filter: toets rood"; exit 1; }
KR="$(mktemp -d)"; trap 'rm -rf "$KR"' EXIT
node -e 'process.stdout.write(require(process.argv[1]).plat())' "$HIER/server-bron.js" > "$KR/plat.js"   # wv4744: server.js met de delen teruggevouwen
kruis() {   # naam, oud, nieuw (in server.js)
  python3 - "$KR/plat.js" "$KR/server.js" "$2" "$3" <<'PY'
import sys
s=open(sys.argv[1],encoding='utf-8').read(); a,b=sys.argv[3],sys.argv[4]
assert s.count(a)==1, 'anker weg: '+a
open(sys.argv[2],'w',encoding='utf-8').write(s.replace(a,b))
PY
  [ $? -eq 0 ] || { echo "kruisproef $1: anker weg"; exit 1; }
  if SERVER="$KR/server.js" node "$HIER/bijlage-filter.test.js" > /dev/null 2>&1; then echo "kruisproef $1: bleef GROEN (fout)"; exit 1; else echo "kruisproef $1: rood (goed)"; fi
}
kruis sleutel "if (!berichtGeheimOk(d)) return stuur(401, { ok: false, fout: 'sleutel' });" ""
kruis tekst-bij-weigering "tekst: r.door === true ? String(r.tekst || '') : ''" "tekst: String(r.tekst || 'x')"
kruis grootte "d.bytes_b64.length > BIJLAGE_FILTER_B64_MAX" "false"
VOOR="$(ls -d /dev/shm/bijlfilter-* 2>/dev/null)"
kruis opruimen "try { fs.rmSync(werk, { recursive: true, force: true }); }" "try { }"
# de kruisproef laat lege werkmappen staan; alleen die (nieuw en leeg) weer weg, anders faalt de volgende toets op "tmpfs opgeruimd"
for d in /dev/shm/bijlfilter-*; do [ -d "$d" ] || continue; case "$VOOR" in *"$d"*) ;; *) rmdir "$d" 2>/dev/null;; esac; done
echo "bijlage-filter: toets + 4 kruisproeven goed"
