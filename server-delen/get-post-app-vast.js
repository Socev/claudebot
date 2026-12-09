'use strict';
// server-delen/get-post-app-vast.js — uit server.js geknipt (regels 21582–21613 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VAST, appLeesStreng, appSchrijfJson, appStuur, appWeiger, fs, logError, path } = S;
// ── wv1051 (OVIS M1b, ontwerplijnen § 2.3/§ 4.2/§ 4.3): GET/POST /app/vast. De logica staat in app-vast.js (zonder opslag of HTTP);
// hier alleen lezen, schrijven (atomisch, alleen dit proces) en antwoorden. Ontbreekt app-vast.js in de release (terugrol), dan 404
// en toont de app de standaard (Facturen en Bestanden). Een kapot bestand = de standaard (de volgende wijziging schrijft hem opnieuw).
// Lui geladen (binnen de poort, zoals de rest van /app/*); niet gevonden = volgende keer opnieuw kijken (alleen bij deze route).
let appVastMod = null;
function appVastModule() {
  if (appVastMod) return appVastMod;
  try { const p = path.join(__dirname, 'app-vast.js'); if (fs.existsSync(p)) appVastMod = require(p); } catch (e) { logError('app-vast', e); }
  return appVastMod;
}
function appVastRoute(req, res, a, d) {
  const L = appVastModule();
  if (!L) return appWeiger(res, 404, 'onbekend', 'vast ontbreekt');
  let j = null;
  try { j = appLeesStreng(APP_VAST, null); }
  catch (e) {   // Fable diff #5: kapot = apart zetten (één keer loggen, met de hand te herstellen), dan de standaard
    logError('vast.json', e);
    try { fs.renameSync(APP_VAST, APP_VAST + '.kapot-' + Date.now()); } catch (e2) {}
  }
  const nu = L.uitBestand(j);
  const antwoord = function (lijst, standaard) {
    appStuur(res, 200, { ok: true, vast: lijst.slice(), standaard: standaard, per_plek: 5 });
  };
  if (req.method !== 'POST') { res._app.reden = 'vast'; res._app.stil = true; return antwoord(nu.lijst, nu.standaard); }   // de app vraagt dit om de paar minuten
  const u = L.pas(nu.lijst, d);
  if (!u.ok) return appWeiger(res, u.status, u.fout, u.reden);
  res._app.reden = 'vast ' + d.actie + ' ' + String(d.scherm).slice(0, 40) + (u.veranderd ? '' : ' (al zo)');
  if (!u.veranderd) return antwoord(nu.lijst, nu.standaard);
  try { appSchrijfJson(APP_VAST, { versie: 1, bijgewerkt: new Date().toISOString(), vast: u.lijst }); }
  catch (e) { logError('vast.json schrijven', e); return appWeiger(res, 500, 'opslaan lukte niet; probeer het zo nog eens', 'vast schrijven'); }
  return antwoord(u.lijst, false);
}
  return { appVastModule, appVastRoute };
};
