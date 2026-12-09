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
   Knip je meer blokken in één klus: **van onder naar boven** (regelnummers erboven blijven gelijk; een later geladen deel wordt zo een getter).
2. Droog: `node tools/knip-deel.js --knip <naam> --van <regel> --tot <regel>` → kop (waarde/getter), staart, regels vóór/na. Het stopt bij:
   - "let die verandert en die server.js leest": maak er een object van in het blok (zoals `bankArchiefFoutStand = { laatste }`) of een const;
   - "declareert zelf een 'S'": hernoem die lokale S in server.js eerst (bv. `SEPA`, `STR`); hij zou de S van het deel schaduwen;
   - "gebruikt server.js '<x>' vóór de laadplek (TDZ)": een eerder geladen deel kreeg x als waarde →
     `node tools/knip-deel.js --getter <dat deel> --naam <x> --schrijf`, daarna opnieuw knippen. Is het top-level code in server.js die x bij
     het laden vastpakt (zoals mailVoorwerk → harvesterClaude): blok overslaan of die plek lui maken.
3. `--schrijf`, dan `node tools/knip-deel.js --toets` (ESLint no-undef op server.js en elk deel; kop = gebruik; staart = uitpakken; eigen S;
   top-level gebruik vóór de definitie).
4. Toetsen die de tekst van server.js lezen: `require('./server-bron.js').plat()` (server.js met elk deel teruggevouwen op zijn laadplek =
   de tekst van vóór het knippen; een vm-knipsel werkt dan ongewijzigd), in shell `"$SERVER_PLAT"` (zie test/ghawa.sh). Bijna alle toetsen
   staan al zo (wv4735). Draai de toetsen van die App en `node test/snel.js`.
5. Een setInterval in het blok krijgt een nieuwe sleutel `server-delen/<naam>.js:<naam>`: zet hem bij zijn werker (werkers.js `klokken`, nieuwe
   werker mag) of in `KLOK_INTERN`, en haal `server.js:<naam>` uit `klokken-handwerk.txt` (`node tools/klokken.js --toets`).
6. Gebruikt server.js een staartnaam in /health of in de verzoek-router (elk verzoek): zet er `typeof x === 'function' &&` (of `? : { aan: false }`)
   voor. `bash test/server-delen-start.sh` start de pod met en zonder server-delen/ en is rood als /health dan 500 geeft.
7. Niets in uitrol.sh: de map `server-delen` staat in `RELEASE_MAPPEN` (verplicht mee). `bash test/release-lijst.sh` volgt de delen ook.

## Regels
- Wijzig je een deel en gebruik je iets nieuws uit server.js: zet het in de kop **en** in het S-object in server.js (de toets zegt welke).
- Een deel laadt geen ander deel; wat twee delen delen blijft in server.js (of wordt een eigen module in de podmap).
- ESLint komt uit de npx-cache van de pod, `KNIP_ESLINT=<map>` of `--halen` (npm i in /tmp/knip-eslint; CI).

## Stand
server.js 43.695 (vóór C1g) → 43.306 (wv4733) → 32.069 regels (wv4735, 51 delen). Bewust nog in server.js (zie bouwlijst C1g-2): Harvester,
Spraakkastje, Passief-poort (handleApp), automatisch versturen, Financiën, Facturen, POT-afschriften, Vandaag, Cynthia-herinnering, OVIS-register-gebied.

| deel | uit server.js | sinds |
|---|---|---|
| holdinglener | OVIS HoldingLener: /app/holdinglener, /smal/holdinglener, tik (bank-stip + rente), contract/rapport/kwijting | wv4733, 9-12-2026 |
| ah-bonnen | wv2703: AH-kassabonnen in Financiën (159 regels) | wv4735, 9-12-2026 |
| bandjes | Bandjes (87 regels) | wv4735, 9-12-2026 |
| bankluis | wv680: bankluis (1700 regels) | wv4735, 9-12-2026 |
| beleggen-strateeg | wv3993: OVIS Beleggen › Strateeg — een maand droog oefenen met € 1.000 FICTIEF geld (144 regels) | wv4735, 9-12-2026 |
| besluiten | wv3588 (110 regels) | wv4735, 9-12-2026 |
| brain-entiteiten | Brain › Entiteiten & Personen (110 regels) | wv4735, 9-12-2026 |
| calendar | OVIS Calendar in de app (109 regels) | wv4735, 9-12-2026 |
| doorbouw | wv3692 (117 regels) | wv4735, 9-12-2026 |
| doorgeefluik | Doorgeefluik (559 regels) | wv4735, 9-12-2026 |
| energie | wv3586 (83 regels) | wv4735, 9-12-2026 |
| gambia | Apps › Gambia (79 regels) | wv4735, 9-12-2026 |
| ghawa | OVIS GHAWA (458 regels) | wv4735, 9-12-2026 |
| gmail-labels | wv4105 (83 regels) | wv4735, 9-12-2026 |
| ideeenbeurs | Ideeënbeurs → AIX (229 regels) | wv4735, 9-12-2026 |
| imagine | OVIS Imagine (136 regels) | wv4735, 9-12-2026 |
| ja-vingerafdruk | wv3862 (128 regels) | wv4735, 9-12-2026 |
| mail-sluit | wv3091: OVIS Mail fase 2 — de nachtelijke sluitcontrole en de lijst "Niet in je inbox geko (100 regels) | wv4735, 9-12-2026 |
| managers | Managers op afroep (178 regels) | wv4735, 9-12-2026 |
| nmbrs | wv2797: Nmbrs (436 regels) | wv4735, 9-12-2026 |
| noodknop | Noodknop machinekamer (103 regels) | wv4735, 9-12-2026 |
| nza-dubbelcheck | OVIS NZa Dubbelcheck (128 regels) | wv4735, 9-12-2026 |
| nza-rechter | OVIS NZa Rechter (149 regels) | wv4735, 9-12-2026 |
| nza-scherm | OVIS NZa scherm (107 regels) | wv4735, 9-12-2026 |
| onderweg-briefing | wv4016 (281 regels) | wv4735, 9-12-2026 |
| onderweg-gesprek | wv3878 (245 regels) | wv4735, 9-12-2026 |
| onderweg-herhaal | wv4017 (157 regels) | wv4735, 9-12-2026 |
| osint | OVIS OSINT (194 regels) | wv4735, 9-12-2026 |
| pakjes | OVIS Pakjes (288 regels) | wv4735, 9-12-2026 |
| personeelsscherm | OVIS Personeelsscherm (141 regels) | wv4735, 9-12-2026 |
| ploeg | Ploeg-register (202 regels) | wv4735, 9-12-2026 |
| pma | OVIS PMA (192 regels) | wv4735, 9-12-2026 |
| praktijken-berekend | Berekend: eigen volume × tarief van volgend jaar (184 regels) | wv4735, 9-12-2026 |
| praktijken-dichtbij | dichtbij (75 regels) | wv4735, 9-12-2026 |
| praktijken-heden | heden en toekomst (173 regels) | wv4735, 9-12-2026 |
| praktijken-naast | Naast elkaar (97 regels) | wv4735, 9-12-2026 |
| reeks | wv3740 (91 regels) | wv4735, 9-12-2026 |
| shopper | OVIS Shopper (299 regels) | wv4735, 9-12-2026 |
| sleutelportaal | Sleutelportaal (803 regels) | wv4735, 9-12-2026 |
| sms-tik | wv3664 (89 regels) | wv4735, 9-12-2026 |
| studio | Studio (207 regels) | wv4735, 9-12-2026 |
| tabula | Apps › Tabula (191 regels) | wv4735, 9-12-2026 |
| tripper | OVIS Tripper (86 regels) | wv4735, 9-12-2026 |
| vastgoed | OVIS Vastgoed (339 regels) | wv4735, 9-12-2026 |
| zoeksnel | Zoek snel (606 regels) | wv4735, 9-12-2026 |
| gezondheid | App Gezondheid (84 regels) | wv4735, 9-12-2026 |
| intake-facturen | OVIS Intake stap 3d (298 regels) | wv4735, 9-12-2026 |
| mailman | OVIS MailMan: de mailrouter vóór OVIS Intake, in de schaduw (247 regels) | wv4735, 9-12-2026 |
| meldingen-fase3 | wv804: één meldingenkanaal fase 3 (315 regels) | wv4735, 9-12-2026 |
| sleutelluik | Sleutelluik (249 regels) | wv4735, 9-12-2026 |
| te-lezen | wv2245: Te lezen (301 regels) | wv4735, 9-12-2026 |
