# server-delen/ — server.js opgedeeld (wv4733, systeemreview 8-12 punt C1g)

Eén bestand per App-blok dat uit server.js geknipt is. server.js laadt het op de **oude plek** met `laadDeel('<naam>', S)`; zo blijft de
laadvolgorde gelijk (wat het blok bij het opstarten deed, zoals de tik aanzetten, gebeurt op hetzelfde moment).

## Vorm van een deel
```js
'use strict';
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require('./x') zoals in server.js
  const { appWeiger, appStuur, … } = S;              // kop: wat het blok uit server.js gebruikt
  … het knipsel, ongewijzigd (namen die in server.js veranderen of later bestaan: S.<naam>) …
  return { appHoldinglener, … };                      // staart: wat server.js ervan gebruikt
};
```
In server.js op de oude plek:
```js
const holdinglenerDeel = laadDeel('holdinglener', { appWeiger, …, get omzetter() { return omzetter; }, require, podMap: __dirname });
const { appHoldinglener, … } = holdinglenerDeel;
```
Faalt een deel bij het laden, dan start de pod zonder dat deel en staat het in `/health.server_delen.<naam>` (`aan: false`).

## Een blok knippen (het vaste recept)
1. Zoek het blok: de `// ── <App> … ──` en `// ── einde <App> ──`-regels in server.js (`grep -n`). Het mag geen top-level statement doormidden snijden.
2. Droog: `node tools/knip-deel.js --knip <naam> --van <regel> --tot <regel>` → kop (waarde/getter), staart, regels vóór/na.
   Stopt het met "let die verandert en die server.js leest": maak er een object van in het blok (zoals `holdinglenerTikStand`) of laat dat stuk staan.
3. `--schrijf`, dan `node tools/knip-deel.js --toets` (ESLint no-undef op server.js en elk deel; kop = gebruik; staart = uitpakken).
4. Toetsen die de tekst van server.js lezen of eruit knippen: `require('./server-bron.js')()` i.p.v. `fs.readFileSync(… 'server.js')`
   (server.js + alle delen). Draai de toetsen van die App en `node test/snel.js`.
5. Een setInterval in het blok krijgt een nieuwe sleutel `server-delen/<naam>.js:<naam>`: zet hem bij zijn werker (werkers.js `klokken`) of in
   `KLOK_INTERN`, en haal `server.js:<naam>` uit `klokken-handwerk.txt` (`node tools/klokken.js --toets`).
6. Niets in uitrol.sh: de map `server-delen` staat in `RELEASE_MAPPEN` (verplicht mee). `bash test/release-lijst.sh` volgt de delen ook.

## Regels
- Wijzig je een deel en gebruik je iets nieuws uit server.js: zet het in de kop **en** in het S-object in server.js (de toets zegt welke).
- Een deel laadt geen ander deel; wat twee delen delen blijft in server.js (of wordt een eigen module in de podmap).
- ESLint komt uit de npx-cache van de pod, `KNIP_ESLINT=<map>` of `--halen` (npm i in /tmp/knip-eslint; CI).

## Stand
| deel | uit server.js | sinds |
|---|---|---|
| holdinglener | OVIS HoldingLener: /app/holdinglener, /smal/holdinglener, tik (bank-stip + rente), contract/rapport/kwijting | wv4733, 9-12-2026 |
