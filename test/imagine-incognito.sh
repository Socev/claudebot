#!/usr/bin/env bash
# Toetst OVIS Imagine fase 1 (wv2984), Laat bewegen (wv3266, test/imagine-bewegen.test.js; vraagt ffmpeg), fase 2 (wv3021, test/imagine-fase2.test.js; plan § 3.4) en opdracht uitbreiden (wv3044, test/imagine-uitbreiden.test.js), Naar SVG (wv4637, test/imagine-svg.test.js): test/imagine.test.js (gewone stand + incognito tegen een nagebouwde ComfyUI met mappen op
# schijf, schuifbare klok, zoektocht op merk/woord/beeld in alles wat de pod schrijft, ook uitgepakte .gz, en herstartproef) moet GROEN;
# dezelfde toets met elk van de drie kruisproeven (uitvoer via PreviewImage, geen opruiming van de geschiedenis, incognito-invoer naar schijf)
# moet ROOD. Plus de CI-poort: imagine.js laadt alleen fs/path/crypto/node:sqlite, doet zelf geen netwerk of proces, en het incognitodeel
# logt niets. Vraagt python3 met Pillow.
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT   # wv4735: server.js met de delen teruggevouwen (server-delen/)
python3 -c "import PIL" 2>/dev/null || { echo "ROOD  python3 met Pillow ontbreekt"; exit 1; }
f=0
C=$(grep -vE '^\s*(\*|//)' imagine.js)
if echo "$C" | grep -oE "require\([^)]*\)" | grep -vE "^require\('(fs|path|crypto|node:sqlite)'\)$"; then echo "ROOD  CI-poort: imagine.js laadt een andere module"; f=1; fi
if echo "$C" | grep -nE "\bfetch\s*\(|child_process|https?:|XMLHttpRequest|WebSocket|console\.|\beval\(|new Function"; then echo "ROOD  CI-poort: imagine.js raakt netwerk, proces of console"; f=1; fi
# het incognitodeel (van "── incognito" tot "── routes") roept log() niet aan en geeft fout() alleen een vaste tekst
B=$(awk '/── incognito \(alleen dit proces\)/,/── routes \(server.js/' imagine.js)
if echo "$B" | grep -nE "(^|[^a-zA-Z])log\("; then echo "ROOD  imagine.js: het incognitodeel schrijft een logregel"; f=1; fi
if echo "$B" | grep -nE "fout\([^)]*(e\.message|String\(e|\+)" ; then echo "ROOD  imagine.js: het incognitodeel logt een fouttekst met inhoud"; f=1; fi
grep -q "audit({ soort: 'incognito', uitkomst: t.status, duur_s: t.duur_s })" studio.js || { echo "ROOD  studio.js: telregel incognito niet zoals ontworpen"; f=1; }
grep -qE "^RELEASE_OPTIONEEL=\".* imagine\.js" uitrol.sh || { echo "ROOD  uitrol.sh: imagine.js niet in RELEASE_OPTIONEEL"; f=1; }
grep -qE "'beleggen', 'imagine'(, '[a-z-]+')*\]" app-vast.js || { echo "ROOD  app-vast.js: imagine niet in APP_IDS"; f=1; }
grep -qF "p === '/app/imagine/incognito/laad') ? APP_IMAGINE_MAX_BODY" "$SERVER_PLAT" || { echo "ROOD  server.js: bodygrens voor laden ontbreekt"; f=1; }
grep -qF "merk: path.join(IMAGINE_DIR, 'incognito-merk.json')" "$SERVER_PLAT" || { echo "ROOD  server.js: studio kent het incognito-merk niet"; f=1; }
S=$(awk '/── OVIS Imagine \(wv2984/,/── einde OVIS Imagine ──/' "$SERVER_PLAT")
if echo "$S" | grep -nE "logError\([^)]*(e\.message|String\(e|, e\))"; then echo "ROOD  server.js: Imagine logt een fout met inhoud"; f=1; fi
[ $f = 0 ] && echo "GROEN CI-poort en koppeling (imagine.js, server.js, uitrol.sh, APP_IDS)"
# wv3038: Imagine-antwoorden (ook incognito-beelden) via appStuur met Cache-Control: no-store; kruisproef zonder no-store moet ROOD
awk '/^async function appImagine\(/,/^}/' "$SERVER_PLAT" | grep -qF "return appStuur(res, u.status" || { echo "ROOD  server.js: appImagine antwoordt niet via appStuur"; f=1; }
node test/imagine-nostore.js || f=1
if IMAGINE_KRUIS=nostore node test/imagine-nostore.js > /dev/null; then echo "ROOD  kruisproef nostore bleef groen"; f=1; else echo "GROEN kruisproef nostore: rood zonder no-store"; fi
# wv3038: de echte MOSS-flow (fixture) door de geheugenpoort; moss-comfyui (PreviewAny) geweigerd
node test/imagine-moss-flow.test.js > /tmp/imagine-moss.$$ 2>&1 || { cat /tmp/imagine-moss.$$; echo "ROOD  test/imagine-moss-flow.test.js"; f=1; }
tail -n 1 /tmp/imagine-moss.$$; rm -f /tmp/imagine-moss.$$
node --no-warnings test/imagine.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine.test.js"; f=1; }
# wv3038: zonder de geheugenpoort voor andere uitvoerknopen moet 1m rood worden
IMAGINE_KRUIS=kmoss node --no-warnings test/imagine.test.js > /tmp/imagine-toets.$$ 2>&1
if [ $? = 0 ]; then echo "ROOD  kruisproef kmoss bleef groen"; f=1
elif grep -qF "ROOD  1m MOSS-flow met PreviewAny" /tmp/imagine-toets.$$; then echo "GROEN kruisproef kmoss: rood op 1m (PreviewAny)"
else echo "ROOD  kruisproef kmoss werd rood, maar niet op 1m"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
for k in preview geschiedenis schijf; do
  IMAGINE_KRUIS=$k node --no-warnings test/imagine.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef $k bleef groen (de toets ziet het lek niet)"; f=1
  elif grep -qE "^ROOD  [346] nul treffers" /tmp/imagine-toets.$$; then echo "GROEN kruisproef $k: zoektocht rood ($(grep -cE '^ROOD' /tmp/imagine-toets.$$) rode regels)"
  else echo "ROOD  kruisproef $k werd rood, maar niet op de zoektocht"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv3021 (fase 2): masker/naad, voorbeelden, vergelijk, bijsnijden/draaien, masker+voorbeeld in incognito; drie kruisproeven moeten ROOD
node --no-warnings test/imagine-fase2.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-fase2.test.js"; f=1; }
for k in naad:"F2 NAAD" pod:"F3 knipmaten" vinger:"F4 vergelijk met één vingerafdruk" refs:"F6 voorbeeld gewist tijdens de taak"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-fase2.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4335: MiniMax-H3 als derde vrije opdracht, stuk/voorbeeld (beeld-plus-minimax-<n>), Vergelijk met MiniMax als derde; twee kruisproeven moeten ROOD
node --no-warnings test/imagine-minimax.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-minimax.test.js"; f=1; }
for k in derde:"M4 vergelijk met MiniMax" half:"M5 MiniMax kan niet"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-minimax.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv3044: opdracht uitbreiden (tekst over de websocket, alleen in het procesgeheugen); drie kruisproeven moeten ROOD
node --no-warnings test/imagine-uitbreiden.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-uitbreiden.test.js"; f=1; }
for k in khist:"1 geschiedenis van ComfyUI leeg na uitbreiden" klog:"1 tekst en eigen woord nergens op schijf" kpoort:"U3 PreviewAny op iets anders" kwis:"1w prompt nog in de rij na afloop" kstart:"2r wissen tijdens het starten"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-uitbreiden.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4637: Naar SVG (SaveSVGNode, bestand op Olares leeg overschreven, saneerder svg-schoon.py, alleen in het procesgeheugen); vijf kruisproeven moeten ROOD
node --no-warnings test/imagine-svg.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-svg.test.js"; f=1; }
for k in kleeg:"P2 SVG-bestand op \"Olares\" leeg overschreven" kschoon:"P2 klaar: geschoonde SVG" kpoort:"S4 SaveSVGNode met een andere bron" kprefix:"S3 bestandsnaam in de flow telt niet" kwis:"I1 bestand op \"Olares\" leeg"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-svg.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef svg ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef svg ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef svg ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv3266: Laat bewegen (videoflows, beelden over de websocket, mp4 met ffmpeg, geheugenwacht); vier kruisproeven moeten ROOD
node --no-warnings test/imagine-bewegen.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-bewegen.test.js"; f=1; }
for k in kwacht:"B8 geheugenwacht" kfree:"B3 /free vóór het indienen" khist:"B5 eigen /history-regel weg" kpoort:"B10 videoflow zonder geheugenpoort" kstop:"B14 Stop tijdens"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-bewegen.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4092: opruimronde (telweek, rem, echt beeld blijft), hangende taak, Opnieuw, herstart, server te vol, stapel; vier kruisproeven moeten ROOD
node --no-warnings test/imagine-opruim.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-opruim.test.js"; f=1; }
for k in kecht:"1g kruisproef: echt beeld" ktel:"1c telweek: niets gewist" kafrond:"2e afronding gooit" kstapel:"4c niet zolang de server bezig is"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-opruim.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4096: Maak er 4, Nog een (variant als versie), stand vast aanzetten; drie kruisproeven moeten ROOD
node --no-warnings test/imagine-reeks.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-reeks.test.js"; f=1; }
for k in kvers:"1a Maak er 4" kreeks:"1d resultaat = één beeld" kvast:"6b aan zonder verse vingerafdruk"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-reeks.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4099: recepten en meteen maken (Nederlands → uitschrijven → beeld); twee kruisproeven moeten ROOD
node --no-warnings test/imagine-recept.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-recept.test.js"; f=1; }
for k in kmeteen:"1a meteen maken" kvers:"1d daarna vanzelf de beeldflow" kdag:"2c daggrens telt"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-recept.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
# wv4109: levende herinneringen 's nachts (nachtStart/nachtOchtend/nachtStand); twee kruisproeven moeten ROOD
node --no-warnings test/imagine-nacht.test.js > /tmp/imagine-toets.$$ 2>&1; r=$?
tail -n 1 /tmp/imagine-toets.$$; grep -E "^ROOD" /tmp/imagine-toets.$$
[ $r = 0 ] || { echo "ROOD  test/imagine-nacht.test.js"; f=1; }
for k in kseintje:"3b. geen seintje" kdavid:"6a. eigen beeld van David"; do
  IMAGINE_KRUIS=${k%%:*} node --no-warnings test/imagine-nacht.test.js > /tmp/imagine-toets.$$ 2>&1
  if [ $? = 0 ]; then echo "ROOD  kruisproef ${k%%:*} bleef groen"; f=1
  elif grep -qF "ROOD  ${k#*:}" /tmp/imagine-toets.$$; then echo "GROEN kruisproef ${k%%:*}: rood op ${k#*:}"
  else echo "ROOD  kruisproef ${k%%:*} werd rood, maar niet op ${k#*:}"; grep -E "^ROOD" /tmp/imagine-toets.$$ | head -3; f=1; fi
done
rm -f /tmp/imagine-toets.$$
exit $f
