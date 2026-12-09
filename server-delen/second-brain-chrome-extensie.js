'use strict';
// server-delen/second-brain-chrome-extensie.js — uit server.js geknipt (regels 28364–28389 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStuur, appTeller, appWeiger, intake, intakeLiveBron, logError, path } = S;
// ── Naar Second Brain (wv2660, 7-11-2026): de Chrome-extensie levert een webpagina aan; de app (Davids sessie + binding) stuurt hem hierheen.
// Omzetten, grenzen en geheimenpoort in brain-web.js (alleen crypto), pandoc en het ophalen van een link met SSRF-slot in brain-web-io.js;
// aanlevering als eigen bron bij OVIS Intake (webpagina@1, web:david, interne sleutel). Alleen met intake/router.json live › web:david.
// Ontwerp en review: vault "01_Ontwikkeling/Chrome-extensie Naar Second Brain - pagina als markdown via Intake (ontwerp 7-11-2026).md".
let brainWeb = null, brainWebFout = false;
function brainWebMaak() {
  if (brainWeb || brainWebFout) return brainWeb;
  try {
    const io = require(path.join(__dirname, 'brain-web-io.js'));
    brainWeb = require(path.join(__dirname, 'brain-web.js')).maak({ pandoc: function (h) { return io.pandoc(h); }, haal: function (u) { return io.haal(u); },
      lever: function (env) { return intake && typeof intake.leverIntern === 'function' ? intake.leverIntern('webpagina', env, {}) : Promise.resolve(null); },
      live: function () { return intakeLiveBron('web:david'); }, fout: logError });
  } catch (e) { brainWebFout = true; logError('brain-web', e); brainWeb = null; }
  return brainWeb;
}
async function appBrainWeb(req, res, a, d) {
  const m = brainWebMaak();
  if (!m) return appWeiger(res, 404, 'Naar Second Brain zit niet in deze versie van de pod', 'brain-web ontbreekt');
  if (!appTeller('brain-web', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (hooguit 60 pagina’s)', 'grens brain-web');
  let r;
  try { r = await m.verwerk(d || {}); }
  catch (e) { logError('app-brain-web', e); return appWeiger(res, 500, 'fout op de pod', 'brain-web uitzondering'); }
  const j = r.j || {};
  res._app.reden = ('brain-web ' + (j.ok ? j.uitkomst + ' ' + (j.wijze || '') + ' ' + (j.tekens || 0) + 't' + (j.sleutels_weggelaten ? ' sleutels=' + j.sleutels_weggelaten : '') + (j.stuk_id ? ' ' + j.stuk_id : '') : 'geweigerd ' + r.status)).slice(0, 160);
  return appStuur(res, r.status, j);
}
  return { appBrainWeb };
};
