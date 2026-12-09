'use strict';
// server-delen/werkstroom.js — uit server.js geknipt (regels 26840–26864 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStaat, appStuur, appTeller, appWeiger, facturenOpen, facturenRoutes, fs, intakeRouterHaal, intakeRouterStand, logError, mailman, path, rolPrimair } = S;
// ── Werkstroom (wv2002; ontwerp vault "01_Ontwikkeling/Werkstroom - één lichte werkplek voor MailMan, Intake en Facturen (ontwerp 29-10-2026).md") ──
// GET /app/werkstroom (tellers per stap) en GET /app/werkstroom/lijst/<stap>[/<postvak>] (hooguit 200 regels): alleen lezen, uit MailMan (ook Verkoop, wv2008),
// de Intake-router en Facturen (werkstroom.js). Alleen achter de app-poort (David); de praktijkmanager-ingang /fac kent deze route niet.
// Geen nieuwe opslag. Ontbreekt werkstroom.js in de release (terugrol), dan 404 en toont het venster "komt eraan".
const WERKSTROOM_MOD = (function () { const p = path.join(__dirname, 'werkstroom.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('werkstroom', e); return null; } })();
const werkstroom = WERKSTROOM_MOD ? WERKSTROOM_MOD.maak({ fout: logError,
  mailman: function () { return mailman; },
  intake: function () { return intakeRouterStand() ? intakeRouterHaal() : null; },
  facturen: function (pad, opt) {
    if (!facturenRoutes) return null;
    const fdb = facturenOpen();
    const rol = facturenRoutes.rolVoor(fdb, { ingang: 'app', wie: 'david (' + String(opt.wie || '').slice(0, 60) + ')' });
    return facturenRoutes.app(fdb, { methode: 'GET', pad: pad, d: {}, rol: rol, primair: rolPrimair() });
  } }) : null;
async function appWerkstroom(req, res, a, route) {
  if (!werkstroom) return appWeiger(res, 404, 'De Werkstroom zit niet in deze versie van de pod', 'werkstroom ontbreekt');
  appStaat.tellers.werkstroom = appStaat.tellers.werkstroom || [];
  if (!appTeller('werkstroom', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens werkstroom');
  let r;
  try { r = await werkstroom.app(route, { wie: a.naam || a.id }); }
  catch (e) { logError('app-werkstroom', e); return appWeiger(res, 500, 'fout op de pod', 'werkstroom uitzondering'); }
  if (r.status === 200) res._app.stil = true;
  else res._app.reden = 'werkstroom: ' + String(r.j && r.j.fout || '').slice(0, 60);
  return appStuur(res, r.status, r.j);
}
  return { appWerkstroom };
};
