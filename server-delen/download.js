'use strict';
// server-delen/download.js — uit server.js geknipt (regels 28332–28361 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStuur, appTeller, appWeiger, fs, logError, path } = S;
// ── Download als… (wv1854; bouwplan vault 01_Ontwikkeling/Download als - bouwplan (28-10-2026).md) ──
// WAAROM. David 28-10-2026: "Als ik in onze Markdown-Viewer een knop "Download als..." krijg en dan kiezen voor PDF, PDF met huisstijl, Word,
// Xlsx - als voorbeelden, dan is dat al super." De app (Lezer en Docs) stuurt de tekst die David al in beeld heeft; omzet.js maakt er een PDF
// (Chromium, JS uit, netwerk dicht), Word (pandoc) of Excel (eigen schrijver) van. Het bestand gaat terug naar zijn eigen apparaat, net als
// Download; niets wordt bewaard. In APP_SLOT_VRIJ (Opus-review 28-10 #3): de uitkomst is alleen een functie van de meegestuurde tekst
// plus de openbare huisstijl; de route leest niets uit de vault of de bestanden, dus er komt op een vaste plek geen gegeven bij dat de app
// niet al had (de app biedt het origineel daar ook zonder pod als download aan). Het werk draait in een eigen kindproces met tijd- en
// geheugengrens (omzet.js). Audit: formaat, soort, huisstijl, grootte, ms, het aantal geblokkeerde verzoeken en een eventuele afbreekreden.
const omzetter = (function () {
  const p = path.join(__dirname, 'omzet.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ fout: logError }); } catch (e) { logError('omzet', e); return null; }
})();
function omzetInfo() {
  if (!omzetter) return { aan: false };
  try { return omzetter.health(); } catch (e) { return { aan: true, fout: true }; }
}
async function appOmzet(req, res, a, d, route) {
  if (!omzetter) return appWeiger(res, 404, 'Download als… zit niet in deze versie van de pod', 'omzet ontbreekt');
  if (route === 'GET /app/omzet') { res._app.stil = true; return appStuur(res, 200, { ok: true, huisstijlen: omzetter.stijlen() }); }
  if (!appTeller('omzet', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 120)', 'grens omzet');
  let r;
  try { r = await omzetter.omzet(d || {}); }
  catch (e) { logError('app-omzet', e); return appWeiger(res, 500, 'fout op de pod', 'omzet uitzondering'); }
  const au = r.audit || {};
  res._app.reden = ('omzet ' + [au.formaat, au.soort, au.huisstijl].filter(Boolean).join(' ') + (au.in_kb ? ' ' + au.in_kb + 'kB' : '') +
    (au.uit_kb ? '→' + au.uit_kb + 'kB' : '') + (au.ms !== undefined ? ' ' + au.ms + 'ms' : '') + (au.pogingen !== undefined ? ' geblokkeerd=' + au.pogingen : '') + (au.afgebroken ? ' afgebroken=' + au.afgebroken : '') +
    (r.status !== 200 ? ' (' + r.status + ')' : '')).slice(0, 160);
  return appStuur(res, r.status, r.j);
}
  return { appOmzet, omzetInfo, omzetter };
};
