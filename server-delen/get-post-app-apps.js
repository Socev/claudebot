'use strict';
// server-delen/get-post-app-apps.js — uit server.js geknipt (regels 21615–21692 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_APPS_GEOPEND, APP_APPS_VOLGORDE, APP_VAST, APP_WERKRUIMTES, appLeesStreng, appSchrijfJson, appStuur, appVastModule, appWeiger, fs, logError } = S;
// ── wv2479 (Apps-overzicht, richting 1; David Ja 5-11-2026 14:30): GET/POST /app/apps-volgorde en POST /app/apps-geopend. De logica staat
// in app-vast.js (volgordeUitBestand, volgordePas, telOpen, meest); hier lezen, schrijven (atomisch, alleen dit proces) en antwoorden.
// apps-volgorde.json: { versie, bijgewerkt, volgorde, favorieten, sortering } (alleen App-id's). Zonder bestand: de catalogus en als
// favorieten de vastgezette Apps uit vast.json. apps-geopend.json: per dag per App een aantal (geen inhoud, geen apparaat).
function appVastLijstVoorVolgorde(L) {
  try { return L.uitBestand(appLeesStreng(APP_VAST, null)).lijst; } catch (e) { return L.STANDAARD.slice(); }
}
function appAppsTelling(L) {
  try { return L.tellingUitBestand(appLeesStreng(APP_APPS_GEOPEND, null)); } catch (e) { logError('apps-geopend.json', e); return L.tellingUitBestand(null); }
}
function appAppsVandaag() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }); }
function appAppsVolgordeRoute(req, res, a, d) {
  const L = appVastModule();
  if (!L || typeof L.volgordePas !== 'function') return appWeiger(res, 404, 'onbekend', 'volgorde ontbreekt');
  let j = null;
  try { j = appLeesStreng(APP_APPS_VOLGORDE, null); }
  catch (e) {   // kapot = apart zetten (zoals vast.json) en de standaard tonen
    logError('apps-volgorde.json', e);
    try { fs.renameSync(APP_APPS_VOLGORDE, APP_APPS_VOLGORDE + '.kapot-' + Date.now()); } catch (e2) {}
  }
  const nu = L.volgordeUitBestand(j, appVastLijstVoorVolgorde(L));
  const antwoord = function (stand, status, extra) {
    const m = L.meest(appAppsTelling(L), appAppsVandaag());
    appStuur(res, status || 200, Object.assign({ ok: status ? false : true }, L.volgordeVoorApparaat(stand),
      { bekend: L.APP_IDS, max: L.VOLGORDE_MAX, meest: m }, extra || {}));
  };
  if (req.method !== 'POST') { res._app.reden = 'apps-volgorde'; res._app.stil = true; return antwoord(nu); }
  const u = L.volgordePas(nu, d);
  if (!u.ok && u.status === 409) { res._app.reden = u.reden; return antwoord(nu, 409, { fout: u.fout }); }   // de app neemt de stand van nu over
  if (!u.ok) return appWeiger(res, u.status, u.fout, u.reden);
  res._app.reden = 'apps-volgorde ' + d.sortering + (u.veranderd ? '' : ' (al zo)');
  if (!u.veranderd) return antwoord(nu);
  try { appSchrijfJson(APP_APPS_VOLGORDE, L.naarBestand(u.stand, new Date().toISOString())); }
  catch (e) { logError('apps-volgorde.json schrijven', e); return appWeiger(res, 500, 'opslaan lukte niet; probeer het zo nog eens', 'volgorde schrijven'); }
  return antwoord(u.stand);
}
// wv2929 (OVIS als besturingssysteem, fase 4): GET/POST /app/werkruimtes. Logica in app-vast.js (werkruimtesUitBestand, werkruimtePas,
// werkruimtesVoorApparaat); hier lezen, schrijven (atomisch, alleen dit proces) en antwoorden, zoals de Apps-volgorde. werkruimtes.json:
// { versie, bijgewerkt, sets: { <id>: { tabs, naast } } } (alleen id's). Op elk apparaat hetzelfde (wv3446).
function appWerkruimtesRoute(req, res, a, d) {
  const L = appVastModule();
  if (!L || typeof L.werkruimtePas !== 'function') return appWeiger(res, 404, 'onbekend', 'werkruimtes ontbreekt');
  let j = null;
  try { j = appLeesStreng(APP_WERKRUIMTES, null); }
  catch (e) {
    logError('werkruimtes.json', e);
    try { fs.renameSync(APP_WERKRUIMTES, APP_WERKRUIMTES + '.kapot-' + Date.now()); } catch (e2) {}
  }
  const nu = L.werkruimtesUitBestand(j);
  const antwoord = function (stand, status, extra) {
    appStuur(res, status || 200, Object.assign({ ok: status ? false : true }, L.werkruimtesVoorApparaat(stand),
      typeof L.werkruimteTelling === 'function' ? { gekozen: L.werkruimteTelling(appAppsTelling(L)) } : {}, extra || {}));   // wv3747: keuzes per werkruimte
  };
  if (req.method !== 'POST') { res._app.reden = 'werkruimtes'; res._app.stil = true; return antwoord(nu); }
  const u = L.werkruimtePas(nu, d);
  if (!u.ok && u.status === 409) { res._app.reden = u.reden; return antwoord(nu, 409, { fout: u.fout }); }
  if (!u.ok) return appWeiger(res, u.status, u.fout, u.reden);
  res._app.reden = 'werkruimte ' + d.id + (d.set === null ? ' standaard' : '') + (u.veranderd ? '' : ' (al zo)');
  if (!u.veranderd) return antwoord(nu);
  try { appSchrijfJson(APP_WERKRUIMTES, L.werkruimtesNaarBestand(u.stand, new Date().toISOString())); }
  catch (e) { logError('werkruimtes.json schrijven', e); return appWeiger(res, 500, 'bewaren lukte niet; probeer het zo nog eens', 'werkruimte schrijven'); }
  return antwoord(u.stand);
}
var appAppsLaatst = null;   // id → ms van de laatste getelde opening (dubbel binnen een minuut telt één keer); var: zie server-js-tdz
function appAppsGeopendRoute(req, res, a, d) {
  const L = appVastModule();
  if (!L || typeof L.telOpen !== 'function') return appWeiger(res, 404, 'onbekend', 'geopend ontbreekt');
  if (!appAppsLaatst) appAppsLaatst = new Map();
  res._app.stil = true;
  const u = L.telOpen(appAppsTelling(L), d && d.id, appAppsVandaag(), Date.now(), appAppsLaatst);
  if (!u.ok) return appWeiger(res, u.status, u.fout, u.reden);
  res._app.reden = 'apps-geopend' + (u.geteld ? '' : ' (dubbel)');
  if (u.geteld) {
    try { appSchrijfJson(APP_APPS_GEOPEND, u.t); }
    catch (e) { logError('apps-geopend.json schrijven', e); return appWeiger(res, 500, 'tellen lukte niet', 'geopend schrijven'); }
  }
  return appStuur(res, 200, { ok: true, geteld: u.geteld });
}
  return { appAppsGeopendRoute, appAppsTelling, appAppsVandaag, appAppsVolgordeRoute, appWerkruimtesRoute };
};
