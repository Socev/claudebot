#!/usr/bin/env bash
# test/db-opruim.sh (wv4371/wv4393) — eenmalige opruimstap van db-wacht.sh (blok opruim:begin..opruim:end): de oude Olares-databank
# (17/data.oud-20261122-131858) en wal-olares-2211 gaan alleen weg met de vlag van claude die precies die twee paden noemt, nooit de live
# datamap, geen koppelingen, niet zonder live datamap of tijdens een onderbroken terugwissel; andere data.oud-* blijven staan.
# Zonder root en zonder PostgreSQL (nepmappen). Gebruik: bash test/db-opruim.sh [bronmap]   Exit 0 = alles groen.
set -u
cd "$(dirname "$0")/.." || exit 1
SRC="${1:-$PWD}"
T="$(cd -P "$(mktemp -d)" && pwd)"; trap 'rm -rf "$T"' EXIT
fout=0
toets(){ if [ "$2" = 1 ]; then echo "GROEN $1"; else echo "ROOD  $1${3:+  [$3]}"; fout=$((fout + 1)); fi; }
sed -n '/^# opruim:begin/,/^# opruim:end/p' "$SRC/db/db-wacht.sh" > "$T/blok.sh"
toets '0 blok opruim gevonden' "$(grep -q 'opruim_olares()' "$T/blok.sh" && echo 1)"
# de root-tak roept het blok aan vóór de lus (na het WAL-blok, vóór gosu)
toets '0b root-tak roept opruim_olares aan vóór exec gosu' "$(awk '/^if \[ "\$\(id -u\)" = "0" \]/{r=1} r&&/^  opruim_olares/{a=NR} r&&/exec gosu pg/{g=NR} END{exit !(a && g && a<g)}' "$SRC/db/db-wacht.sh" && echo 1)"

opzet(){ # verse nepboom
  rm -rf "$T/pg" "$T/vlag" "$T/log"; mkdir -p "$T/pg/17/data" "$T/pg/17/data.oud-20261122-131858/base" "$T/pg/17/data.oud-andere" "$T/pg/wal-olares-2211"
  echo 17 > "$T/pg/17/data/PG_VERSION"; echo 17 > "$T/pg/17/data.oud-20261122-131858/PG_VERSION"; echo x > "$T/pg/17/data.oud-20261122-131858/base/1"
  for s in B4 B5 B6; do echo w > "$T/pg/wal-olares-2211/0000000100000006000000$s.zst"; done
  echo 17 > "$T/pg/17/data.oud-andere/PG_VERSION"
}
goede_vlag(){ printf '%s\n%s\n' "$T/pg/17/data.oud-20261122-131858" "$T/pg/wal-olares-2211" > "$T/vlag"; }
draai(){ ( BASIS="$T/pg"; DATA="$BASIS/17/data"; PG_OPRUIM="$T/vlag"; LOG="$T/log"
  log(){ printf '%s\n' "$*" >> "$LOG"; }; . "$T/blok.sh"; opruim_olares ); }
oud_er(){ [ -d "$T/pg/17/data.oud-20261122-131858" ]; }
wal_er(){ [ -d "$T/pg/wal-olares-2211" ]; }
live_ok(){ [ -s "$T/pg/17/data/PG_VERSION" ] && [ -s "$T/pg/17/data.oud-andere/PG_VERSION" ]; }

opzet; draai
toets '1 geen vlag: niets gewist, geen log' "$(oud_er && wal_er && live_ok && [ ! -e "$T/log" ] && echo 1)"
opzet; echo "$T/pg/17/data" > "$T/vlag"; draai
toets '2 vlag met ander pad (live datamap): niets gewist, vlag blijft' "$(oud_er && wal_er && live_ok && [ -e "$T/vlag" ] && grep -q 'niet precies' "$T/log" && echo 1)"
opzet; printf '%s\n' "$T/pg/17/data.oud-20261122-131858" > "$T/vlag"; draai
toets '3 vlag met één van de twee paden: niets gewist' "$(oud_er && wal_er && [ -e "$T/vlag" ] && echo 1)"
opzet; goede_vlag; rm "$T/pg/17/data/PG_VERSION"; draai
toets '4 geen geldige live datamap: niets gewist, vlag blijft' "$(oud_er && wal_er && [ -e "$T/vlag" ] && grep -q 'geen geldige live datamap' "$T/log" && echo 1)"
opzet; goede_vlag; touch "$T/pg/terug-bezig"; draai
toets '5 onderbroken terugwissel: niets gewist' "$(oud_er && wal_er && [ -e "$T/vlag" ] && grep -q 'terug-bezig' "$T/log" && echo 1)"
opzet; goede_vlag; rm -rf "$T/pg/17/data.oud-20261122-131858"; ln -s "$T/pg/17/data" "$T/pg/17/data.oud-20261122-131858"; draai
toets '6 data.oud is een koppeling naar de live datamap: koppeling en live blijven, wal wel weg, vlag blijft' "$(live_ok && [ -L "$T/pg/17/data.oud-20261122-131858" ] && ! wal_er && [ -e "$T/vlag" ] && grep -q 'geen gewone map' "$T/log" && echo 1)"
opzet; goede_vlag; mv "$T/pg/17/data" "$T/pg/17/echt"; ln -s "$T/pg/17/echt" "$T/pg/17/data"; draai
toets '7 live datamap zelf een koppeling: niets gewist' "$(oud_er && wal_er && [ -e "$T/vlag" ] && echo 1)"
opzet; goede_vlag; draai
toets '8 goede vlag: beide paden weg, live en andere data.oud blijven, vlag weg' "$(! oud_er && ! wal_er && live_ok && [ ! -e "$T/vlag" ] && echo 1)" "$(cat "$T/log" 2>/dev/null | tr '\n' ' ')"
toets '8b log noemt wv4371, aantallen en klaar' "$(grep -q 'wv4371: .*data.oud-20261122-131858 gewist (2 bestanden' "$T/log" && grep -q 'wal-olares-2211 gewist (3 bestanden' "$T/log" && grep -q 'opruimen klaar, vlag weg' "$T/log" && echo 1)" "$(tr '\n' ' ' < "$T/log")"
rm -f "$T/log"; draai
toets '9 tweede start: geen vlag meer, niets te doen' "$(live_ok && [ ! -e "$T/log" ] && echo 1)"
opzet; goede_vlag; rm -rf "$T/pg/17/data.oud-20261122-131858" "$T/pg/wal-olares-2211"; draai
toets '10 al weg + vlag: vlag weg, "al weg" gelogd' "$(live_ok && [ ! -e "$T/vlag" ] && grep -q 'al weg' "$T/log" && echo 1)"
opzet; goede_vlag; ln -s "$T/vlag" "$T/vlag2"; mv "$T/vlag" "$T/vlag-echt"; ln -s "$T/vlag-echt" "$T/vlag"; draai
toets '11 vlag is een koppeling: niets gewist' "$(oud_er && wal_er && echo 1)"

# Codex MOET 1: koppeling hoger in het pad (17 wijst naar een andere boom): niets in die boom gewist
opzet; goede_vlag; mkdir -p "$T/elders"; mv "$T/pg/17" "$T/elders/17"; ln -s "$T/elders/17" "$T/pg/17"; draai
toets '12 koppeling hoger in het pad: data.oud in de andere boom blijft, vlag blijft' "$([ -d "$T/elders/17/data.oud-20261122-131858" ] && [ -s "$T/elders/17/data/PG_VERSION" ] && [ -e "$T/vlag" ] && grep -q 'koppeling in het pad' "$T/log" && echo 1)" "$(tr '\n' ' ' < "$T/log" 2>/dev/null)"

echo "db-opruim: $fout rood"
[ "$fout" = 0 ]
