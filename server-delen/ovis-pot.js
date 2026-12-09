'use strict';
// server-delen/ovis-pot.js — uit server.js geknipt (regels 26911–26945 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_POT_DB, appStuur, appTeller, appWeiger, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): POT_VZ_DIR, finD1, potDhD1
// ── OVIS POT (wv1894, fase P1: lezen; bouwplan vault "01_Ontwikkeling/OVIS POT - POT POH-GGZ-app in de Socev-app (bouwplan 28-10-2026).md") ──
// De POT-cyclus (werk.socev.dev/pot) als App in de Socev-app. Logica in pot-app.js (puur: de 10 leesroutes van de Function, letterlijk,
// met gebundelde D1-vragen); hier alleen GET /app/pot/<pad> (padstukken, zie pot-app.js), de sessie (zoals elke app-route), een
// auditregel per opvraging (route, status, rondgangen, duur; geen bedragen) en /health.pot_app. D1 `pot` via potDhD1 (sinds wv2764; personeel uit `fin` via finD1), alleen SELECT.
// Op een vaste plek gewoon open (David 28-10 16:51: "op ALLE pc's toegang tot ALLES"; wv1901).
// wv1933 (P3 + P4) schreef hier ook (planning, vaststellen, correctie, patiënten, nota-status, klaarzetten, annuleren, adres); sinds
// wv4140 (25-11-2026, besluitenpagina nr 16 = A23 en nr 68 = C58) is dat weg: POST /app/pot/* geeft 404 en schrijven gebeurt alleen op
// pot.socev.dev. potAppSchrijvenOpen blijft: de schakelaar <POT_VZ_DIR>/ovis-pot-schrijft bepaalt nog de kaartteksten van pot-verzend.js.
// Ontbreekt pot-app.js in de release (terugrol), dan 404 en /health.pot_app.aan=false.
const POT_APP_MOD = (function () { const p = path.join(__dirname, 'pot-app.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('pot-app', e); return null; } })();
function potAppSchrijvenOpen() {
  try { return fs.existsSync(path.join(S.POT_VZ_DIR, 'ovis-pot-schrijft')); } catch (e) { return false; }
}
const potApp = (function () {
  try {
    return POT_APP_MOD ? POT_APP_MOD.maak({ d1: function (batch) { if (batch.some(function (q) { return !/^\s*select\b/i.test(q.sql); })) return Promise.reject(new Error('alleen lezen')); return S.potDhD1(batch); },
      // wv2764: de personeelsregel (dienstverband_maand) staat alleen in `fin`: aparte leesweg, alleen SELECT
      d1Fin: function (batch) { if (batch.some(function (q) { return !/^\s*select\b/i.test(q.sql); })) return Promise.reject(new Error('alleen lezen')); return S.finD1(batch); } }) : null;
  } catch (e) { logError('pot-app', e); return null; }
})();
function potAppInfo() { return { aan: !!potApp, sleutel: !!process.env.CLOUDFLARE_API_TOKEN, schrijft: false,   // wv4140: schrijven alleen op pot.socev.dev
  db: APP_POT_DB === '289701d1-357d-4a44-9715-2faae71bdbf8' ? 'pot' : 'APP_POT_DB' }; }   // wv2764: welke D1 de POT-modules gebruiken
async function appPot(req, res, a, route) {
  if (!potApp) return appWeiger(res, 404, 'POT zit niet in deze versie van de pod', 'pot ontbreekt');
  if (!process.env.CLOUDFLARE_API_TOKEN) return appWeiger(res, 503, 'de POT-gegevens zijn nu niet te lezen (geen Cloudflare-sleutel op de pod)', 'pot geen sleutel');
  if (!appTeller('pot', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 600)', 'grens pot');
  const pad = route.slice('GET /app/pot/'.length);
  if (pad === 'stand') { res._app.reden = 'pot stand'; return appStuur(res, 200, { ok: true, schrijft: false, adres_hier: false }); }   // wv4140
  const t0 = Date.now();
  let r;
  try { r = await potApp.lees(pad); } catch (e) { logError('app-pot', e); return appWeiger(res, 500, 'fout op de pod', 'pot uitzondering'); }
  if (r.status >= 500) logError('app-pot', new Error(String(r.j && r.j.fout || r.status)));
  res._app.reden = 'pot ' + (r.route || 'onbekend') + ' (' + r.status + ', ' + r.rondgangen + ' rondgang' + (r.rondgangen === 1 ? '' : 'en') + ', ' + (Date.now() - t0) + ' ms)';
  return appStuur(res, r.status, r.j);
}
  return { appPot, potAppInfo, potAppSchrijvenOpen };
};
