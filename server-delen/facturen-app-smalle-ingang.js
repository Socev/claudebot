'use strict';
// server-delen/facturen-app-smalle-ingang.js — uit server.js geknipt (regels 22917–22948 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_UIT, APP_UPLOAD_DIR, FACTUREN_BANKLUIS, FACTUREN_DIR, appBody, appCerts, appConfig, appStuur, appUpload, facturenOpen, facturenRoutes, facturenUploadNeem, fs, logError, path, reqPath, rolPrimair } = S;
// ── Facturen-app, smalle ingang voor de praktijkmanager (wv856, F6, 23-10-2026; bouwplan § 4.3 en § 7) ──
// /fac/* = de eigen pod-ingang van facturen.socev.dev (eigen Access-app met Google-login, eigen doorgeef-Function, eigen servicetoken en
// poortgeheim): alleen Facturen-routes, altijd als praktijkmanager (geen Privé, geen POT-rekening, geen Instellingen, geen eigenaar, geen
// verse vingerafdruk). Sloten en waarom: facturen-ingang.js. Config in FACTUREN_DIR/ingang/ (config.json + geheim/poort.key, gezet door
// tools/tunnel-inrichten.js facturen na Davids Ja); zonder config is /fac 404 (slapend). Uploads lopen via appUpload met een eigen map
// per gebruiker ('fac-<id>'), daarna neemt POST /fac/facturen/upload het bestand over (facturenUploadNeem).
const facturenIngang = (function () {
  const p = path.join(__dirname, 'facturen-ingang.js');
  if (!facturenRoutes || !fs.existsSync(p)) return null;
  try {
    // eigen routes-instantie: de teller voor documentinzage (120/u) deelt de ingang niet met David (diffreview wv856 #2)
    const routes = require(path.join(__dirname, 'facturen.js')).maak({ fout: logError });
    return require(p).maak({ dir: FACTUREN_DIR, appUit: APP_UIT, appAud: function () { return appConfig().aud; },
      certs: function (team, kid) { return appCerts({ team: team }, kid); }, routes: routes, open: facturenOpen, primair: rolPrimair,
      uploadBytes: function () { return facturenIngangUploadBytes(); },
      body: function (req, cb) { appBody(req, function (fout, d) { cb(fout, d); }); },
      upload: function (req, res, pseudo, rest) { return appUpload(req, res, null, pseudo, rest); },
      uploadNeem: facturenUploadNeem, stuur: appStuur, bankluisPad: FACTUREN_BANKLUIS, fout: logError });
  } catch (e) { logError('facturen-ingang', e); return null; }
})();
// Wat de Facturen-ingang samen klaar heeft staan (alle mappen fac-*): de ingang begrenst dat zelf, zodat hij Davids uploadruimte niet vult.
function facturenIngangUploadBytes() {
  let n = 0, mappen = [];
  try { mappen = fs.readdirSync(APP_UPLOAD_DIR).filter(function (m) { return m.indexOf('fac-') === 0; }); } catch (e) { return 0; }
  mappen.forEach(function (m) {
    const ad = path.join(APP_UPLOAD_DIR, m);
    try { fs.readdirSync(ad).forEach(function (b) { const bd = path.join(ad, b); try { fs.readdirSync(bd).forEach(function (f) { try { n += fs.statSync(path.join(bd, f)).size; } catch (e) {} }); } catch (e) {} }); } catch (e) {}
  });
  return n;
}
function facturenIngangIsPad(req) { const p = reqPath(req); return p === '/fac' || p.indexOf('/fac/') === 0; }
function facturenIngangInfo() { if (!facturenIngang) return { aan: false }; try { return Object.assign({ aan: true }, facturenIngang.info()); } catch (e) { return { aan: true, fout: true }; } }
  return { facturenIngang, facturenIngangInfo, facturenIngangIsPad };
};
