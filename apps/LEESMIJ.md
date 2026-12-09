# apps/ — één kaartje per App (wv4727, systeemreview 8-12 punt C1c)

Een App die je toevoegt of wijzigt, registreer je op de pod alleen hier: `apps/<id>.json`. Daarna:

    node tools/apps-manifest.js --schrijf

Dat zet de registerregel in code-apps.js (OVIS Code), de id in APP_IDS (app-vast.js), de releasebestanden in RELEASE_OPTIONEEL (uitrol.sh)
en de Voor jou-groep in vj-groep.js. Die vier niet met de hand wijzigen voor een App met kaartje: `--toets` (CI en de snelle kern van de
uitrolpoort) is dan rood. Een nieuwe App zonder kaartje is ook rood. Voorbeeld: holdinglener.json.

Velden: id (a-z en -), naam, code_apps (de registerregel van OVIS Code zonder id/naam: groep, wat, waar, adressen, inlog, repos, pages,
workers, code, voorvoegsels, register = rijen uit het toestemmingenregister, vraagt_ja, scherm), app_ids (true = ordenbaar in Apps),
release (pod-bestanden die mee moeten), uitleg_release (per bestand: wat valt weg als hij ontbreekt), vj_groep (todo|personeel|agenda|geld|
intake|nza|onderhoud|lezen), app (tegel, skill, plek; nog informatief), opmerking.

Nog handwerk (volgende stappen): routes in server.js, test/socev-app-poort.sh, de app-kant (modules.ts, Icoon.tsx, api.ts, styles.css),
skill en Capaciteiten in de vault. De 39 Apps van vóór 9-12 staan in HANDWERK (tools/apps-manifest.js); die lijst mag alleen krimpen.
