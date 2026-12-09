#!/usr/bin/env bash
# Filterwacht (wv4708, 9-12-2026, systeemreview B2 "Davids lijnen als vaste toets"). Davids lijn, in zijn woorden: "voor mij nooit
# filteren". In de systeemreview van 8-12 bleek dat zeven keer opnieuw een filter of masker naar hem toe werd ingebouwd, drie keer op
# aandringen van een reviewer, en dat geen toets het tegenhield. Deze wacht telt per bestand (niet test/) de regels met filtertaal en
# vergelijkt met test/filterwacht-basis.txt. Meer regels dan de basis (of een nieuw bestand met filtertaal) = rood.
# Bewust een drempel, geen verbod: gaat het om iets dat naar DERDEN gaat (publiek, mail, een andere partij), zet dan de nieuwe stand in
# de basis met erachter '# naar derden: <wat>'. Gaat het naar David zelf (zijn app, zijn opslag): niet bouwen.
# Heuristiek (restrisico): een filter zonder deze woorden glipt erdoor; 'afscherm' komt ook voor bij bestandsrechten (dan basis + reden).
# Minder regels dan de basis = groen (verlaag de basis gerust). Basis opnieuw schrijven: bash test/filterwacht.sh --schrijf-basis.
set -u
export LC_ALL=C.UTF-8   # wv4722: zonder LANG (de pod) ziet grep de ë in pati[eë]nt niet en is de wacht stil groen; CI heeft C.UTF-8
cd "$(dirname "$0")/.." || exit 1
PATROON='masker|maskeer|redact|anonimis|anonymis|pseudonim|afscherm|pati[eë]nt.?filter|patient.?filter|privacy.?filter'
BASIS=test/filterwacht-basis.txt
PLAT=$(node -e "process.stdout.write(require('./test/server-bron.js').plat())") || { echo "ROOD  filterwacht: server.js + server-delen/ niet terug te vouwen (test/server-bron.js)"; exit 1; }
PLAT_N=$(printf '%s\n' "$PLAT" | grep -ciE "$PATROON")
tel() { git ls-files '*.js' '*.mjs' '*.cjs' '*.py' '*.sh' | grep -v '^test/' | grep -vE '^server-delen/[a-z][a-z0-9-]*\.js$' | while read -r f; do
  [ -f "$f" ] || continue
  if [ "$f" = server.js ]; then n=$PLAT_N
  else n=$(grep -ciE "$PATROON" "$f" 2>/dev/null); fi
  [ "${n:-0}" -gt 0 ] && echo "$n $f"; done | sort -k2; }
# wv4735 (C1g-2): server-delen/*.js is uit server.js geknipt (regel voor regel). server.js telt daarom als de teruggevouwen tekst
# (test/server-bron.js plat(): elk deel op zijn laadplek, zonder de nieuwe kop- en laadregels): verhuizen is niet rood, een nieuwe
# filterregel in een deel telt wél tegen de basis van server.js. Alleen wat plat() terugvouwt (server-delen/<naam>.js) valt weg; al het
# andere onder server-delen/ telt als eigen bestand (Codex MOET 1).
if [ "${1:-}" = "--schrijf-basis" ]; then
  { echo "# Filterwacht-basis (test/filterwacht.sh): <regels met filtertaal> <bestand> [# reden]. Alleen met reden ophogen."; tel; } > "$BASIS"
  echo "basis geschreven: $(grep -vc '^#' "$BASIS") bestanden"; exit 0
fi
[ -f "$BASIS" ] || { echo "ROOD  filterwacht: $BASIS ontbreekt"; exit 1; }
rood=0; groen=0
while read -r n f; do
  b=$(awk -v f="$f" '$1 !~ /^#/ && $2 == f { print $1; exit }' "$BASIS")
  if [ -z "$b" ]; then echo "ROOD  filterwacht: nieuw bestand met filtertaal: $f ($n regels)"; rood=$((rood+1))
  elif [ "$n" -gt "$b" ]; then echo "ROOD  filterwacht: $f heeft $n regels met filtertaal, basis $b"; rood=$((rood+1))
  else groen=$((groen+1)); fi
done < <(tel)
if [ "$rood" -gt 0 ]; then
  echo "Davids lijn: naar David toe (zijn app, zijn opslag) nooit filteren, maskeren of afschermen. Gaat dit naar derden, zet dan de nieuwe"
  echo "stand in $BASIS met '# naar derden: <wat>'. Regels: grep -niE '$PATROON' <bestand>"
fi
echo "filterwacht: $groen bestanden binnen de basis, $rood erboven"
[ "$rood" -eq 0 ]
