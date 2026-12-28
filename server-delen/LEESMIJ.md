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
**Kerndelen** (wv4744, C1g-3): een deel in `KERN_DELEN` (server.js, vlak boven `laadDeel`) is een kernsectie die server.js bij het opstarten zelf
gebruikt (APP_DATA, rolPrimair, de loper, …). Laadt een kerndeel niet, dan stopt de start met `kerndeel <naam> laadt niet: …` — zoals vroeger een
fout in server.js zelf; de uitrolpoort houdt dat tegen. App-delen (niet in de lijst) blijven optioneel.

## Een blok knippen (het vaste recept)
1. Zoek het blok: de `// ── <App> … ──` en `// ── einde <App> ──`-regels in server.js (`grep -n`). Het mag geen top-level statement doormidden snijden.
   Knip je meer blokken in één klus: **van onder naar boven** (regelnummers erboven blijven gelijk; een later geladen deel wordt zo een getter).
2. Droog: `node tools/knip-deel.js --knip <naam> --van <regel> --tot <regel>` → kop (waarde/getter), staart, regels vóór/na. Het stopt bij:
   - "let die verandert en die server.js leest": maak er een object van in het blok (zoals `bankArchiefFoutStand = { laatste }`) of een const;
   - "declareert zelf een 'S'": hernoem die lokale S in server.js eerst (bv. `SEPA`, `STR`); hij zou de S van het deel schaduwen;
   - "gebruikt server.js '<x>' vóór de laadplek (TDZ)": een eerder geladen deel kreeg x als waarde →
     `node tools/knip-deel.js --getter <dat deel> --naam <x> --schrijf`, daarna opnieuw knippen. Is het top-level code in server.js die x bij
     het laden vastpakt (zoals mailVoorwerk → harvesterClaude): blok overslaan of die plek lui maken.
3. `--schrijf` (zet het deel standaard in `KERN_DELEN`; een App-blok dat de pod kan missen: `--optioneel`), dan `node tools/knip-deel.js --toets` (ESLint no-undef op server.js en elk deel; kop = gebruik; staart = uitpakken; eigen S;
   top-level gebruik vóór de definitie).
4. Toetsen die de tekst van server.js lezen: `require('./server-bron.js').plat()` (server.js met elk deel teruggevouwen op zijn laadplek =
   de tekst van vóór het knippen; een vm-knipsel werkt dan ongewijzigd), in shell `"$SERVER_PLAT"` (zie test/ghawa.sh). Bijna alle toetsen
   staan al zo (wv4735). Draai de toetsen van die App en `node test/snel.js`.
5. Een setInterval in het blok krijgt een nieuwe sleutel `server-delen/<naam>.js:<naam>`: zet hem bij zijn werker (werkers.js `klokken`, nieuwe
   werker mag) of in `KLOK_INTERN`, en haal `server.js:<naam>` uit `klokken-handwerk.txt` (`node tools/klokken.js --toets`).
6. Gebruikt server.js een staartnaam in /health of in de verzoek-router (elk verzoek): zet er `typeof x === 'function' &&` (of `? : { aan: false }`)
   voor. `bash test/server-delen-start.sh` start de pod met alle delen, met alleen de kerndelen (elk App-deel weg) en zonder één kerndeel; rood als
   /health dan 500 geeft, als een App-deel toch nodig blijkt (maak het dan kern) of als een ontbrekend kerndeel de start niet stopt.
8. Een toets die server.js als tekst leest: `plat()`; een toets die een kopie van server.js start: kopieer `server-delen/` mee (met dezelfde
   tekstvervangingen) of start `plat()` als één bestand (test/klusarchief.sh, test/beurt-stroom.sh).
7. Niets in uitrol.sh: de map `server-delen` staat in `RELEASE_MAPPEN` (verplicht mee). `bash test/release-lijst.sh` volgt de delen ook.

## Regels
- Wijzig je een deel en gebruik je iets nieuws uit server.js: zet het in de kop **en** in het S-object in server.js (de toets zegt welke).
- Een deel laadt geen ander deel; wat twee delen delen blijft in server.js (of wordt een eigen module in de podmap).
- ESLint komt uit de npx-cache van de pod, `KNIP_ESLINT=<map>` of `--halen` (npm i in /tmp/knip-eslint; CI).

## Stand
server.js 43.695 (vóór C1g) → 43.306 (wv4733) → 32.069 (wv4735, 51 delen) → 10.169 regels (wv4744, 230 delen: 51 App-delen optioneel, 179 kerndelen).
Bewust nog in server.js (C1g-3, wv4744): de kop (config, laadDeel, KERN_DELEN), handleApp, de env-toelatingslijst (AUTO_AGENT_ENV_MAG/SOCEV_ENV_MAG),
http.createServer/listen, en de verzendcode naar derden (automatisch versturen, POT-nota's/maandronde/decembermail, boekstuk Google Home,
huurfactuur RondOm, SEPA-batch naar nogbetalen@, betaalverzoek en herinnering Cynthia, Facturen-uitgang appPotConcept, mailconcept doktersmaten).
Geweigerd door het gereedschap (blijft tot een kleine voorbereiding): een `let` die van buiten verandert (twee abonnementen/account2, Financiën,
POT-afschriften, Facturen opslag en koerier, Uitrolmarker, hartslagmeting, agentregister, grote uitvoer/chatSessions, Tibber, Homey, smalle
pod-routes, MemoryLane-publiek, uitkomstzin/AGENTS_AF), een eigen `S` (werkbestanden delen, OVIS Docs › Delen, Second Brain, in gewone taal),
top-level gebruik vóór de laadplek (Rolwachter, OVIS-register, Harvester, SEPA-specificatie), en Broedstoof (S.-tekst in een regex).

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
| mail-versturen | nieuw, wv5306 (knop Versturen; kern mail-versturen.js) | 28-12-2026 |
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
| lijst-dicht | wv5063: wat elders al dicht is gaat uit het actielijstje, en /smal/nu-af (Socev vinkt af wat David in het gesprek afhandelde) | wv5063, 24-12-2026 |
| te-lezen | wv2245: Te lezen (301 regels) | wv4735, 9-12-2026 |
| aansluiting-bank-inkoopfacturen | Aansluiting bank ↔ inkoopfacturen (wv1864, Second Brain 2.0 fase 4a, 28-10-2026; ontwerp… (71 regels) | wv4744, 9-12-2026 (kern) |
| access-bewijs | Access-bewijs (RS256 tegen de certs van het teamdomein) (175 regels) | wv4744, 9-12-2026 (kern) |
| achtergrondagent | v2: achtergrondagent — niet geserialiseerd, eigen limieten, push aan het eind (212 regels) | wv4744, 9-12-2026 (kern) |
| adviseur | wv479: adviseur (claude --advisor <model>, 16-10-2026) (69 regels) | wv4744, 9-12-2026 (kern) |
| afgeleide-koppeling-besluitkaart-cha | wv1018: afgeleide koppeling besluitkaart <-> chatvraag (Fable wv1004 #5/#6, ontwerp mk-s… (384 regels) | wv4744, 9-12-2026 (kern) |
| agenda-app | Agenda-✅ en ↩️ in de app (wv315; bouwplan "Socev-app als hoofdkanaal" § 4.13, contract m… (125 regels) | wv4744, 9-12-2026 (kern) |
| agenda-n8n | einde wv3668 (93 regels) | wv4744, 9-12-2026 (kern) |
| agentrapport-rij-app-label | wv3316 (OVIS Code fase 3, bouwplan § 5d.4): een agentrapport van een rij met app-label l… (243 regels) | wv4744, 9-12-2026 (kern) |
| ai-projects-sync | ai-projects-sync (wv4517; ontwerp + Codex-review: /opt/data/mk-scripts/ai-projects/ontwe… (56 regels) | wv4744, 9-12-2026 (kern) |
| antwoorden-openklappen-afloop-terug | wv4232 (besluitenpagina nr 948 = L48, David Ja 25-11-2026 22:18): antwoorden zonder open… (174 regels) | wv4744, 9-12-2026 (kern) |
| app-beurten-hoofdkanaal-chat | wv171 (fase 5-rest): app-beurten in het hoofdkanaal ook in chat_log (62 regels) | wv4744, 9-12-2026 (kern) |
| app-naast-telegram | App naast Telegram (wv201, fase 7 / meetpunt 6; bouwplan § 6 fase 7) (164 regels) | wv4744, 9-12-2026 (kern) |
| app-routes | routes (133 regels) | wv4744, 9-12-2026 (kern) |
| app-telefoon | in de app: ⚙ → Telefoon (koppelcode alleen op de Pixel met een verse vingerafdruk) (106 regels) | wv4744, 9-12-2026 (kern) |
| apparaatsleutel | Apparaatsleutel (wv316, bouwplan § 4.4f; Fable-review wv69 § 8c "DPoP-achtige binding") (199 regels) | wv4744, 9-12-2026 (kern) |
| argv-detector | argv-detector (wv698) (201 regels) | wv4744, 9-12-2026 (kern) |
| autokastje-david-auto-insprak | Autokastje (wv137, bouwplan § 4.9b): wat David in de auto insprak, met het antwoord; all… (83 regels) | wv4744, 9-12-2026 (kern) |
| avg-spiegel | AVG-spiegel (wv2526; bouwplan vault "01_Ontwikkeling/AVG-stukken per praktijk in GitHub… (76 regels) | wv4744, 9-12-2026 (kern) |
| bericht-david | Bericht aan David (wv263, 9-10-2026; bouwplan "Socev-app als hoofdkanaal" § 4.2–4.5) (199 regels) | wv4744, 9-12-2026 (kern) |
| besluiten-2c44-2c92 | wv3731 (besluitenpagina nr 144 = 2C44 en nr 192 = 2C92, David Ja 21-11 13:21) (179 regels) | wv4744, 9-12-2026 (kern) |
| bestanden-fase5b | fase 5b: bestanden (wv99, bouwplan § 4.7) (557 regels) | wv4744, 9-12-2026 (kern) |
| beurtpas-supabase-pat-weg | wv1030: beurtpas — de Supabase-PAT weg bij vier smalle sessies (ontwerp + Fable vooraf:… (84 regels) | wv4744, 9-12-2026 (kern) |
| bijlagefilter-outlook-bijlagen-werk | wv4501: bijlagefilter voor Outlook-bijlagen van de werk-pc (2-12-2026) (140 regels) | wv4744, 9-12-2026 (kern) |
| binnenkomende-sms-telt-handtekening | wv3668 (besluitenpagina nr 3, C06 deel 2): een binnenkomende sms telt alleen met de hand… (36 regels) | wv4744, 9-12-2026 (kern) |
| brein-runtime | Tweede/derde brein: runtime-schakelaar (claude / codex / gemini) (128 regels) | wv4744, 9-12-2026 (kern) |
| bundelkaart-regel-eigen-antwoord | wv4195 (besluitenpagina nr 368 = 3C68, David Ja 25-11-2026 22:29): bundelkaart, per rege… (160 regels) | wv4744, 9-12-2026 (kern) |
| cijfer-meester-rapporten | Cijfer-Meester › Rapporten (wv3729, besluitenpagina nr 153 = 2C53, David Ja 21-11) (66 regels) | wv4744, 9-12-2026 (kern) |
| concept-kanaal | Concept per kanaal (wv159, bouwplan § 4.11; David 8-10: "ik had hier wat getikt, ging ev… (99 regels) | wv4744, 9-12-2026 (kern) |
| contactringen-zondagseintje-binnenst | Contactringen: zondagseintje binnenste kring (wv2894, idee 19d meetpunt 6; ontwerp mk-sc… (43 regels) | wv4744, 9-12-2026 (kern) |
| dagplan-vandaag-doen-zet | Dagplan in Vandaag te doen + Zet erbij (wv3906, nr 456 = 3C156, David Ja 22-11 18:15; on… (90 regels) | wv4744, 9-12-2026 (kern) |
| dagregel-klusrapporten-archief | wv4698 (A3): dagregel van de klusrapporten in het archief (60 regels) | wv4744, 9-12-2026 (kern) |
| databank-terug-uitwijk | Databank terug na een uitwijk (wv3241; ontwerp databank § 5a) (41 regels) | wv4744, 9-12-2026 (kern) |
| david-stopt-lopende-app | wv4698 (A3, systeemreview: "in het gesprek zit geen knop om een lopend antwoord te stopp… (383 regels) | wv4744, 9-12-2026 (kern) |
| deadlines-actielijstje | Deadlines in het actielijstje (wv3707, nr 371 = 3C71; waarom en werking in deadline-lijs… (78 regels) | wv4744, 9-12-2026 (kern) |
| derde-brein-gemini | Derde brein: Gemini via de Antigravity CLI ('agy') (389 regels) | wv4744, 9-12-2026 (kern) |
| details-actielijstje-get-app | Details bij het actielijstje (wv335; bouwplan Voor jou § 2, § 4.4): GET /app/vandaag/act… (89 regels) | wv4744, 9-12-2026 (kern) |
| documenten-map-walk-frontmatter | Documenten: map-walk + frontmatter (gecachet op mtime), daarna Drive-ID's uit de gedeeld… (91 regels) | wv4744, 9-12-2026 (kern) |
| download | Download als… (wv1854; bouwplan vault 01_Ontwikkeling/Download als - bouwplan (28-10-202… (40 regels) | wv4744, 9-12-2026 (kern) |
| duimpjes | Duimpjes (wv304; bouwplan "Socev-app als hoofdkanaal" § 3.4 en § 5 fase 5, verbeterloop… (80 regels) | wv4744, 9-12-2026 (kern) |
| eindcontrole-achtergrondagent | Eindcontrole achtergrondagent (4-10-2026, akkoord David: "2. Ja") (312 regels) | wv4744, 9-12-2026 (kern) |
| facturen-app-smalle-ingang | Facturen-app, smalle ingang voor de praktijkmanager (wv856, F6, 23-10-2026; bouwplan § 4… (42 regels) | wv4744, 9-12-2026 (kern) |
| geef-iemand | Geef door aan iemand (wv4132, besluitenpagina nr 449 = 3C149, David Ja 25-11-2026 22:05;… (143 regels) | wv4744, 9-12-2026 (kern) |
| gereedschap-lezen | Gereedschap 'lezen' (5-10-2026, akkoord David) (72 regels) | wv4744, 9-12-2026 (kern) |
| gesprek-fase3 | fase 3: gesprek (bouwplan § 4.5, § 4.7, § 4.8) (602 regels) | wv4744, 9-12-2026 (kern) |
| get-post-app-apps | wv2479 (Apps-overzicht, richting 1; David Ja 5-11-2026 14:30): GET/POST /app/apps-volgor… (88 regels) | wv4744, 9-12-2026 (kern) |
| get-post-app-vast | wv1051 (OVIS M1b, ontwerplijnen § 2.3/§ 4.2/§ 4.3): GET/POST /app/vast. De logica staat… (42 regels) | wv4744, 9-12-2026 (kern) |
| gewone-ja-geeft-wachtende | wv4196 (besluitenpagina nr 372 = 3C72, David Ja 25-11-2026 22:29): gewone Ja geeft de wa… (62 regels) | wv4744, 9-12-2026 (kern) |
| herinneringen-jou-kaart | Herinneringen als Voor jou-kaart (wv3905, nr 356 = 3C56; waarom en werking in herinnerin… (72 regels) | wv4744, 9-12-2026 (kern) |
| herstelcode | herstelcode (wv135, bouwplan § 4.4c; idee Albert van der Veer) (127 regels) | wv4744, 9-12-2026 (kern) |
| idee-fase-klussen-tabjes | wv1029: idee 14 fase 2 — klussen als tabjes in de machinekamer (ontwerp "Machinekamer -… (232 regels) | wv4744, 9-12-2026 (kern) |
| informatie-wachters | Informatie voor de wachters (GET /health) (90 regels) | wv4744, 9-12-2026 (kern) |
| inhaal-gemiste-weekrondes | wv3194: inhaal gemiste weekrondes (ontwerp 01_Ontwikkeling/Inhaal gemiste weekrondes (on… (99 regels) | wv4744, 9-12-2026 (kern) |
| inlogverloop-andere-koppelingen | wv2786 (idee 38 meetpunt 3, 8-11-2026): inlogverloop-wachter voor de andere koppelingen (305 regels) | wv4744, 9-12-2026 (kern) |
| inlogverloop-wachter | wv2748 (idee 38, inlogverloop-wachter, 8-11-2026) (72 regels) | wv4744, 9-12-2026 (kern) |
| intake-kaart-zet-deadlines | wv4134 (besluitenpagina nr 442 = 3C142, David Ja 25-11-2026 21:54): Intake-kaart met "Ze… (103 regels) | wv4744, 9-12-2026 (kern) |
| intake-plek-tellingen | Intake-plek: tellingen (wv1244, OVIS M1d; ontwerplijnen § 2.1 rij Intake, Fable #19) (35 regels) | wv4744, 9-12-2026 (kern) |
| invoerslot-locatie | fase 4: invoerslot op locatie (wv134; bouwplan § 4.10, § 4.11, § 6 fase 4) (174 regels) | wv4744, 9-12-2026 (kern) |
| kaarten-overzicht-haak-davids | wv1253: kaarten in Overzicht en de haak op Davids knop (ontwerp + Fable-review vooraf: m… (86 regels) | wv4744, 9-12-2026 (kern) |
| kanaalwachtrij-wees | wv722 (laag 2 van Fable wv703 C1): de kanaalwachtrij vasthouden zolang een wees-CLI van… (101 regels) | wv4744, 9-12-2026 (kern) |
| klaargezet-antwoord-auto-jou | wv3771 (Onderweg fase 2b; besluitenpagina 378 + 466, David Ja 21-11): een klaargezet ant… (67 regels) | wv4744, 9-12-2026 (kern) |
| klok-precies-n8n-keten | per klok: precies de n8n-keten (gelezen 5-12-2026 in de live workflows) (440 regels) | wv4744, 9-12-2026 (kern) |
| knoppen-actielijstje-dezelfde-knoppe | Knoppen bij het actielijstje (wv173; bouwplan § 4.9): dezelfde knoppen als onder het och… (35 regels) | wv4744, 9-12-2026 (kern) |
| leren-davids-aanpassingen-vervangen | wv4107 (besluitenpagina nr 406 = 3C106 en nr 473 = 3C173, David Ja 25-11-2026 21:46/21:4… (90 regels) | wv4744, 9-12-2026 (kern) |
| live-start-pod-klok | wv4601 (C71 stap a live, David Ja 5-12-2026 12:46): wat een LIVE start van een pod-klok… (113 regels) | wv4744, 9-12-2026 (kern) |
| loopt-alles-nachtwachters-volgen | wv4130 (besluitenpagina nr 457 = 3C157, David Ja 25-11-2026 22:05): "Loopt nog" — alles… (55 regels) | wv4744, 9-12-2026 (kern) |
| lopende-app-beurten-schijf | wv716: lopende app-beurten op schijf (ontwerp wv703 C, Fable-review C1–C11) (62 regels) | wv4744, 9-12-2026 (kern) |
| loper-klant | wv715: de loper-klant (zie de constanten bovenin, LOPER_SOCK) (611 regels) | wv4744, 9-12-2026 (kern) |
| luisterrij | wv4127 (besluitenpagina nr 179 = 2C79, David Ja 25-11-2026 21:59): de luisterrij (95 regels) | wv4744, 9-12-2026 (kern) |
| maandklok-herstelproef | wv2016 (SB2 fase 6b): maandklok van de herstelproef (waarom, moment en proefdag in sb2-n… (79 regels) | wv4744, 9-12-2026 (kern) |
| maandspecificatie-paypal-creditcard | wv2060: maandspecificatie PayPal en creditcard voor de boekhouder (David 30-10-2026 ± 23… (175 regels) | wv4744, 9-12-2026 (kern) |
| machinekamer-3c181 | wv3746 (besluitenpagina nr 481 = 3C181 + nr 485 = 3C185, David Ja 21-11-2026 13:14) (72 regels) | wv4744, 9-12-2026 (kern) |
| mailconcept-chatroute | wv4098 (besluitenpagina nr 348 = 3C48 en nr 339 = 3C39, David Ja 25-11-2026 21:46): mail… (87 regels) | wv4744, 9-12-2026 (kern) |
| mailstem-profiel | Mailstem-profiel (wv4110) (46 regels) | wv4744, 9-12-2026 (kern) |
| managerronde-taalmodel | wv2671: managerronde zonder taalmodel (ontwerp + Codex-review: /opt/data/mk-scripts/wv26… (36 regels) | wv4744, 9-12-2026 (kern) |
| mediatheek | Mediatheek (wv1269, 26-10-2026; opdracht David 24-10 17:02, box-rij "Opdracht David: Med… (48 regels) | wv4744, 9-12-2026 (kern) |
| meldingen-fase5c | fase 5c: Meldingen en seintjes (web-push) (wv100, 8-10-2026; bouwplan § 4.6 en § 4.9) (49 regels) | wv4744, 9-12-2026 (kern) |
| meldingenkanaal-fase | wv594: één meldingenkanaal fase 4 (bouwplan "Eén meldingenkanaal" § 4.5; fase 3 punt a,… (181 regels) | wv4744, 9-12-2026 (kern) |
| memorylane-logica-waarom-memorylane | MemoryLane (wv2114, 31-10-2026; ontwerp vault fase R § 14). Logica en waarom in memoryla… (69 regels) | wv4744, 9-12-2026 (kern) |
| memorylane-r1-herinneringen-inspreke | MemoryLane R1 (wv1969, 30-10-2026): herinneringen inspreken. Ontwerp vault "01_Ontwikkel… (266 regels) | wv4744, 9-12-2026 (kern) |
| memorylane-r2-herinneringen-verhaal | MemoryLane R2 (wv2118, 31-10-2026; Davids Ja 31-10 20:05): herinneringen-verhaal.js — pe… (75 regels) | wv4744, 9-12-2026 (kern) |
| modelaliassen | Modelaliassen (62 regels) | wv4744, 9-12-2026 (kern) |
| n8n-lezen | n8n lezen (eigen hulpje: dit blok draait in de toets los van de rest van server.js) (35 regels) | wv4744, 9-12-2026 (kern) |
| nachtketen | Nachtketen (wv1868, SB2 fase 3d; ontwerp vault "01_Ontwikkeling/Second Brain 2.0 - fase… (281 regels) | wv4744, 9-12-2026 (kern) |
| nachtreset-sessies-eigen-reset | wv363: nachtreset van sessies zonder eigen reset (Fable-review wv200 K4) (58 regels) | wv4744, 9-12-2026 (kern) |
| nachtwachtermelding-kaart-passende-k | wv4124 (besluitenpagina nr 370 = 3C70, David Ja 25-11-2026 22:05): elke nachtwachtermeld… (172 regels) | wv4744, 9-12-2026 (kern) |
| nieuw-tab-dit-apparaat | Nieuw per tab (wv137, bouwplan § 4.9a): wat er op DIT apparaat nog niet gezien is (220 regels) | wv4744, 9-12-2026 (kern) |
| nieuws-uit-je-apps | wv3689 (besluitenpagina nr 159 = 2C59, David Ja 21-11 12:40): redactie-loket "nieuws uit… (246 regels) | wv4744, 9-12-2026 (kern) |
| nieuwsbrief-bloemlezing | wv2190: nieuwsbrief-bloemlezing (bouwplan vault 01_Ontwikkeling/Nieuwsbrief-bloemlezing… (62 regels) | wv4744, 9-12-2026 (kern) |
| noodroute-telefoon-kwijt | wv2554: noodroute als de telefoon kwijt is (ontwerp vault 01_Ontwikkeling/Noodroute tele… (183 regels) | wv4744, 9-12-2026 (kern) |
| noodstop | noodstop (David 7-10: "via Telegram de apps allemaal kunnen ontkoppelen, in nood") (103 regels) | wv4744, 9-12-2026 (kern) |
| ochtendbericht-aangeboden-zodra-gaat | wv4152 (besluitenpagina nr 445 = 3C145, David Ja 25-11-2026 22:09): het ochtendbericht a… (121 regels) | wv4744, 9-12-2026 (kern) |
| ochtendbericht-drie-momenten-moment | wv4207 (besluitenpagina nr 499 = 3C199, David Ja 25-11-2026 22:09): ochtendbericht in dr… (46 regels) | wv4744, 9-12-2026 (kern) |
| ochtendbriefing-overzicht | wv891: de ochtendbriefing op het Overzicht (mission control) (160 regels) | wv4744, 9-12-2026 (kern) |
| onderhoudsstand-vault | Onderhoudsstand van de vault (wv1271, Second Brain 2.0 fase 1a; bouwplan § 7.1 punt 1 en… (56 regels) | wv4744, 9-12-2026 (kern) |
| onderweg-2bc | wv3826 (Onderweg fase 2b-b/c; besluitenpagina 434 + 484, David 21-11: "daar brengen we a… (247 regels) | wv4744, 9-12-2026 (kern) |
| ontvanger-promedico-agenda-extensie | wv3132: ontvanger Promedico-agenda-extensie (15-11-2026) (58 regels) | wv4744, 9-12-2026 (kern) |
| open-eindjes-wachter-david | Open Eindjes-wachter (wv4007, bouwplan vault 01_Ontwikkeling "Open Eindjes-wachter (bouw… (92 regels) | wv4744, 9-12-2026 (kern) |
| openai-hulp | OpenAI-hulp (wv2055, 30-10-2026; Davids Ja 30-10 22:09, vraag-id afd66b6a; box-rij #open… (102 regels) | wv4744, 9-12-2026 (kern) |
| opname-soort-lengte-ffmpeg | opname: soort en lengte, zonder ffmpeg (Whisper slikt MPEG4/AAC, 3GPP/AMR en WAV rechtst… (51 regels) | wv4744, 9-12-2026 (kern) |
| ovis-beleggen-fase | OVIS Beleggen (wv2982, 12-11-2026; plan vault "01_Ontwikkeling/OVIS Beleggen - plan (Fab… (109 regels) | wv4744, 9-12-2026 (kern) |
| ovis-beleggen-fase-weekbericht | wv2993: OVIS Beleggen fase 2 — weekbericht met nieuws (ontwerp mk-scripts/ovis-beleggen/… (80 regels) | wv4744, 9-12-2026 (kern) |
| ovis-code-fase | wv3227/wv3243: OVIS Code fase 1 en 2 (bouwplan vault 01_Ontwikkeling/OVIS Code - bouwpla… (135 regels) | wv4744, 9-12-2026 (kern) |
| ovis-intake-aanleverweg-intake | OVIS Intake: de aanleverweg /intake/* (wv1282, bouwstap A, 25-10-2026) (195 regels) | wv4744, 9-12-2026 (kern) |
| ovis-intake-stap-live | OVIS Intake stap 3 live (wv1916, 28-10-2026; bouwplan § 12.4) (112 regels) | wv4744, 9-12-2026 (kern) |
| ovis-intake-stap-router | OVIS Intake stap 2: de router in de schaduw (wv980, 27-10-2026; bouwplan vault "01_Ontwi… (46 regels) | wv4744, 9-12-2026 (kern) |
| ovis-mail-fase-1b | wv3090: OVIS Mail fase 1b — Gmail-handeling op Davids tik (archiveren, terugzetten, gele… (79 regels) | wv4744, 9-12-2026 (kern) |
| ovis-mail-fase-davids | wv3077: OVIS Mail fase 1 — Davids eigen privé-Gmail in de Mail-App, met de laag van Soce… (44 regels) | wv4744, 9-12-2026 (kern) |
| ovis-memorylane-weekboek | OVIS MemoryLane Weekboek ── wv4131 (besluitenpagina nr 190 = 2C90, David Ja 25-11-2026):… (50 regels) | wv4744, 9-12-2026 (kern) |
| ovis-nza-fase-wachter | OVIS NZa fase 2: de wachter (wv3113, 15-11-2026; plan § 2 "Versheid" en § 4 fase 2; Davi… (46 regels) | wv4744, 9-12-2026 (kern) |
| ovis-pot | OVIS POT (wv1894, fase P1: lezen; bouwplan vault "01_Ontwikkeling/OVIS POT - POT POH-GGZ… (46 regels) | wv4744, 9-12-2026 (kern) |
| ovis-tabula-opdrachtenloket | OVIS Tabula-opdrachtenloket (wv3299, 18-11-2026; Davids Ja 18-11 15:02, vraag-id 7687f5a0) (121 regels) | wv4744, 9-12-2026 (kern) |
| paypal-zakelijk-bron-facturen | wv2056: PayPal zakelijk als bron in Facturen (David 30-10-2026 22:50, Ja op "lezen met e… (93 regels) | wv4744, 9-12-2026 (kern) |
| pdf-lezer-via-claude | PDF-lezer via de Claude-API (wv1431, 27-10-2026; bouwplan vault "01_Ontwikkeling/PDF-ver… (109 regels) | wv4744, 9-12-2026 (kern) |
| pma-exportherinnering | PMA-exportherinnering (buiten het PMA-blok: alleen datums en sleutels in de log) (62 regels) | wv4744, 9-12-2026 (kern) |
| post-app-anders | wv1821 (David 28-10: "Doe meteen ELKE actie altijd ook met een 'anders' knop"): POST /ap… (188 regels) | wv4744, 9-12-2026 (kern) |
| praktijken-kerncijfers-entiteit-leze | Praktijken (fase 6 rest, wv174; bouwplan § 4.9): kerncijfers per entiteit, alleen lezen (219 regels) | wv4744, 9-12-2026 (kern) |
| projecten-entiteit-komende-deadlines | Projecten (wv373, bouwplan § 4.9d): per entiteit de komende deadlines en de lopende zake… (215 regels) | wv4744, 9-12-2026 (kern) |
| promedico-botsingen | Promedico-botsingen (wv3145) (37 regels) | wv4744, 9-12-2026 (kern) |
| promedico-laag-calendar | Promedico-laag in Calendar (wv3143) (47 regels) | wv4744, 9-12-2026 (kern) |
| raad | einde wv4201 forum-teller (47 regels) | wv4744, 9-12-2026 (kern) |
| rij-beurt-item-schijf | uit-rij: per beurt één item; op schijf (zonder audio) zodat een herstart geen antwoord k… (148 regels) | wv4744, 9-12-2026 (kern) |
| rij-tussendoor-regel-antwoord | wv628: rij, tussendoor-regel en "Antwoord hierop" (ontwerp parallelle draden § 4.2) (172 regels) | wv4744, 9-12-2026 (kern) |
| ringkaart | Ringkaart (wv888, 23-10-2026; bouwplan "01_Ontwikkeling/Ringkaart van Socev - tandwielwe… (36 regels) | wv4744, 9-12-2026 (kern) |
| rit-naar-huis | wv4739 (systeemreview 8-12, keuze 2 = K2; David koos 9-12-2026 08:18 "in de auto naar hu… (204 regels) | wv4744, 9-12-2026 (kern) |
| ritten-onthouden | wv3779 (besluitenpagina nr 324 = 3C24, David Ja 21-11; Onderweg fase 2a): ritten onthouden (178 regels) | wv4744, 9-12-2026 (kern) |
| second-brain-chrome-extensie | Naar Second Brain (wv2660, 7-11-2026): de Chrome-extensie levert een webpagina aan; de a… (36 regels) | wv4744, 9-12-2026 (kern) |
| seintje-onderwerp-later | wv4740 (systeemreview K4, David Ja 9-12-2026): onderwerp en Later-knop bij een seintje u… (169 regels) | wv4744, 9-12-2026 (kern) |
| seintjes | seintjes (web-push zonder inhoud) (67 regels) | wv4744, 9-12-2026 (kern) |
| seintjes-direct-gebundeld | seintjes: direct, gebundeld (1 per kanaal per 10 min) of om 07:00 (machinekamer 23–07) (189 regels) | wv4744, 9-12-2026 (kern) |
| sessie-proef | einde nachtreset (50 regels) | wv4744, 9-12-2026 (kern) |
| sessies-over-herstart | Sessies over een herstart (wv231, David 8-10 20:59; bouwplan § 4.4e) (75 regels) | wv4744, 9-12-2026 (kern) |
| smal-state-smal-sync | wv1030: /smal/state, /smal/sync-fouten, /smal/zorgdata (zie SESSIE_ROUTES) (350 regels) | wv4744, 9-12-2026 (kern) |
| socev-app-poort | Socev-app poort (/app/*, fase 1, 7-10-2026) (466 regels) | wv4744, 9-12-2026 (kern) |
| socev-naar-telefoon | fase 3 (wv275, 9-10-2026): Socev uit zichzelf naar de telefoon (229 regels) | wv4744, 9-12-2026 (kern) |
| socev-stuurt-weergave-logica | wv1712 (OVIS M6-pod, ontwerplijnen § 3.6): Socev stuurt de weergave. De logica staat in… (70 regels) | wv4744, 9-12-2026 (kern) |
| spraak | wv172: spraak in en uit (microfoonknop en 'voorlezen' in de app, 8-10-2026) (56 regels) | wv4744, 9-12-2026 (kern) |
| steekwoordkeuzes-woord-kaart | wv3250 (David 17-11-2026 07:33): steekwoordkeuzes per woord in de kaart (131 regels) | wv4744, 9-12-2026 (kern) |
| stroomtabel-energiepagina-vanzelf | wv2704: stroomtabel op de energiepagina vanzelf bij (Financiën › Uitgaven › Stroom, wv27… (58 regels) | wv4744, 9-12-2026 (kern) |
| stuk-toevoegen-nza-gesprek | wv4223 (besluitenpagina nr 935 = L35): een stuk toevoegen door het in het NZa-gesprek te… (51 regels) | wv4744, 9-12-2026 (kern) |
| syncthing | Syncthing (wv1277, 25-10-2026) (152 regels) | wv4744, 9-12-2026 (kern) |
| tabs-agents-fase5a | fase 5a: tabs Agents en Bestanden (wv98, 8-10-2026; bouwplan § 4.7 en § 4.9) (311 regels) | wv4744, 9-12-2026 (kern) |
| takeout-wachter | Takeout-wachter (wv3304, fase 3 van vault "01_Ontwikkeling/Takeout naar de NAS - plan (F… (54 regels) | wv4744, 9-12-2026 (kern) |
| tel-routes | routes (296 regels) | wv4744, 9-12-2026 (kern) |
| tel-voor-jou | einde wv4739 (58 regels) | wv4744, 9-12-2026 (kern) |
| telefoon-poort | Telefoon (Tasker) poort (/tel/*, wv264, 9-10-2026) (169 regels) | wv4744, 9-12-2026 (kern) |
| tibber-data-api-laadhistorie | wv2625: Tibber Data API — laadhistorie per auto UIT sinds 22-11-2026 (wv3930); hier blij… (50 regels) | wv4744, 9-12-2026 (kern) |
| tik-gedaan-sluit-dezelfde | Eén tik Gedaan sluit dezelfde klus overal (wv4038, nr 363 = 3C63; waarom en werking in k… (77 regels) | wv4744, 9-12-2026 (kern) |
| tik-punt-ochtendbericht | wv3685 (besluitenpagina nr 367 = 3C67, David Ja 21-11 12:41): één tik per punt van het o… (129 regels) | wv4744, 9-12-2026 (kern) |
| todoist-rest-pod-token | Todoist: REST met het pod-token (zelfde patroon als appTodoistTaak), alleen GET, cursor… (72 regels) | wv4744, 9-12-2026 (kern) |
| tokencounter | TokenCounter (wv1742, 28-10-2026; vervolg wv1247; David 24-10: "per onderdeel weergeeft… (60 regels) | wv4744, 9-12-2026 (kern) |
| tunnel-socev-olares | Tunnel socev-olares (uitwijk stap 2, 6-10-2026) (167 regels) | wv4744, 9-12-2026 (kern) |
| tweede-brein-codex | Tweede brein: Codex CLI als tweede runtime (178 regels) | wv4744, 9-12-2026 (kern) |
| uitwijk-stap-3b | Uitwijk stap 3b (wv498, 15-10-2026; JA David app-knop 06:03) (58 regels) | wv4744, 9-12-2026 (kern) |
| v2-agentsamenvatting-health | v2: agentsamenvatting voor /health (53 regels) | wv4744, 9-12-2026 (kern) |
| v2-push-agentrapport-n8n | v2: push van een agentrapport naar de n8n-webhook (met herkansing) (92 regels) | wv4744, 9-12-2026 (kern) |
| vandaag-dag-oogopslag-lezen | Vandaag (fase 6a, wv136; bouwplan § 4.9): je dag in één oogopslag, alleen lezen (280 regels) | wv4744, 9-12-2026 (kern) |
| verbruik-modellen | Verbruik & modellen (wv138; David 8-10: "Usagetracker van Claude, modellenpicker en mode… (214 regels) | wv4744, 9-12-2026 (kern) |
| verharding-opruimen-drie-lagen | verharding: opruimen in drie lagen (72 regels) | wv4744, 9-12-2026 (kern) |
| verharding-strikte-workspace-control | verharding: strikte workspace-controle (70 regels) | wv4744, 9-12-2026 (kern) |
| verharding-welke-secrets-zijn | verharding: welke secrets zijn bij het opstarten via de RPC geladen (38 regels) | wv4744, 9-12-2026 (kern) |
| verloren-app-antwoord-herstart | wv716: verloren app-antwoord na een herstart (ontwerp wv703 C, Fable-review C1–C11) (125 regels) | wv4744, 9-12-2026 (kern) |
| verzamelkaart-facturen-overzicht | wv1705 (OVIS M3a): verzamelkaart Facturen in Overzicht (79 regels) | wv4744, 9-12-2026 (kern) |
| volgend-apparaat | fase 2: volgend apparaat via een aanvraag, goedgekeurd op een meereizend apparaat (Fable… (417 regels) | wv4744, 9-12-2026 (kern) |
| voor-jou | Voor jou (wv335, idee 11 fase 2; bouwplan "Voor jou - beheerde actielijst" § 2, § 4.4) (608 regels) | wv4744, 9-12-2026 (kern) |
| voor-jou-knop | einde wv4196 (244 regels) | wv4744, 9-12-2026 (kern) |
| voor-jou-tabel | wv4471 (David 1-12-2026 08:08 "tabelstijl ... een lijst, ingedeeld naar substukken ... u… (210 regels) | wv4744, 9-12-2026 (kern) |
| voorwerk-onderzoeksrun-leesluik-voor | wv2916: voorwerk-2 — onderzoeksrun met alleen het leesluik voorwerk-lees.js (ontwerp vau… (166 regels) | wv4744, 9-12-2026 (kern) |
| vraag-plek | wv1820: één vraag, één plek (David 28-10 07:58: "De vraag stond er twee keer in, een and… (256 regels) | wv4744, 9-12-2026 (kern) |
| wachtlus-rust-zoemen-verandert | wv4702 (systeemreview 8-12, bouwlijst A4): wachtlus en rust (seintje-rust.js). Alleen he… (93 regels) | wv4744, 9-12-2026 (kern) |
| weer-ochtendbericht | Weer in het ochtendbericht (wv2389, idee 28 meetpunt 3; ontwerp vault "01_Ontwikkeling/W… (80 regels) | wv4744, 9-12-2026 (kern) |
| wees-agents-herstart-server | wv211: wees-agents na een herstart van server.js (8-10-2026) (203 regels) | wv4744, 9-12-2026 (kern) |
| wekker-offsite-backup | wekker voor de offsite-backup (200 regels) | wv4744, 9-12-2026 (kern) |
| werkbomen-opruim | Werkbomen-opruim (wv4178, besluitenpagina nr 62 = C52, David Ja 25-11-2026 met vingerafd… (70 regels) | wv4744, 9-12-2026 (kern) |
| werkkamer-tegels-taalmodel | Werkkamer-tegels zonder taalmodel (wv561, 19-10-2026; akkoord David 19-10 17:40, app-knop) (108 regels) | wv4744, 9-12-2026 (kern) |
| werklessen-context | Werklessen op context (19-9-2026, akkoord David: "Ja dat mag") (313 regels) | wv4744, 9-12-2026 (kern) |
| werkstroom | Werkstroom (wv2002; ontwerp vault "01_Ontwikkeling/Werkstroom - één lichte werkplek voor… (35 regels) | wv4744, 9-12-2026 (kern) |
| zoek-snel-overdag-vers | wv3734 (David Ja 21-11 13:19, besluitenpagina nr 383 = 3C83): Zoek snel ook overdag vers (278 regels) | wv4744, 9-12-2026 (kern) |
| zoeken-betekenis-eigen-databank | Zoeken op betekenis in de eigen databank (wv3295; ontwerp vault 01_Ontwikkeling/Zoeken o… (41 regels) | wv4744, 9-12-2026 (kern) |
| zoeken-gesprekken | Zoeken in gesprekken (wv350, bouwplan § 4.15) (149 regels) | wv4744, 9-12-2026 (kern) |
| cijfermeester-bot | wv5147: de gedeelde Cijfer-Meester-bot zonder shell en zonder vault (nieuw deel; grens in cijfermeester-bot-luik.js) | wv5147, 25-12-2026 (optioneel: ontbreekt hij, dan weigert processJob de bot) |
