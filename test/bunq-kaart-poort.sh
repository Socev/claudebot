#!/bin/bash
# bunq-kaart-poort.sh — bunq-kaart.js is het enige schrijfpad naar bunq: één PUT, alleen card_limit, alleen /card/<id> (wv4877).
set -u
cd "$(dirname "$0")/.."
f="${1:-bunq-kaart.js}"
C=$(grep -vE '^\s*(\*|//|/\*)' "$f")
fout() { echo "::error::$f: $1"; exit 1; }
[ "$(grep -cE '\bfetch\(' <<< "$C")" = 1 ] || fout 'meer of minder dan één netwerkaanroep'
grep -qF "r = await fetch(url, { method: 'PUT', headers: h, body: data, redirect: 'manual'" <<< "$C" || fout 'de netwerkaanroep is veranderd'
grep -qF "const url = L.BASIS + limietPad(ctx.staat.user_id, kaart.id), data = limietBody(bedrag);" <<< "$C" || fout 'url of body niet uit limietPad/limietBody'
grep -qF "return '/v1/user/' + userId + '/card/' + kaartId;" <<< "$C" || fout 'limietPad veranderd'
grep -qF "return JSON.stringify({ card_limit: { value: (c / 100).toFixed(2), currency: 'EUR' } });" <<< "$C" || fout 'limietBody veranderd'
[ "$(grep -cF '/v1/' <<< "$C")" = 1 ] || fout 'een ander bunq-pad dan de kaart'
[ "$(grep -cE "^const MAX_EUR = 100;" <<< "$C")" = 1 ] || fout 'bovengrens is geen 100 euro'
grep -nE "['\"\`](POST|PATCH|DELETE)['\"\`]|payment-batch|draft-|request-|schedule|child_process|require\('(node:)?(http|https|net|tls|undici)'\)" <<< "$C" && fout 'verboden woord'
# verder schrijft niets in de podcode naar bunq
A=$(grep -lE "api\.bunq\.com" *.js server-delen/*.js | grep -vE '^bunq-lezer\.js$')
[ -z "$A" ] || fout "ook deze bestanden noemen de bunq-API: $A"
echo "$f: alleen de limiet van de betaalkaart."
