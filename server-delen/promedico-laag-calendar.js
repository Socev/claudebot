'use strict';
// server-delen/promedico-laag-calendar.js — uit server.js geknipt (regels 27708–27744 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAgendaApi, appSbRpc, appStaat, appStuur, appTeller, appWeiger, fs, logError, path } = S;
// ── Promedico-laag in Calendar (wv3143) ──
// wv3143 (15-11-2026): Promedico-agenda als eigen laag in Apps › Calendar (fase A, bouwplan "Promedico-agenda meelezen" § Kalender-laag).
//   GET /app/promedico/<van>/<tot>     YYYY-MM-DD, hooguit 62 dagen
// promedico-betekenis.js leest de staat van de ontvanger (PROMEDICO_AGENDA_DIR/staat.json) ALLEEN-LEZEND en de Google-regels uit dezelfde
// tijdlijn als de Calendar, en geeft per dag blokken met betekenis/zekerheid/reden, open uren en botsingen. Omschrijvingen, dagnotitie en
// Google-titels gaan alleen in het antwoord; de audit-reden en /health.promedico_agenda.app noemen alleen venster, aantal dagen en ms.
// wv3704 (besluit nr 361): narekenen van een agendavoorstel; zelfde Promedico-staat als de Calendar-laag, live agenda via het lees-luik.
const agendaNarekenen = (function () {
  const p = path.join(__dirname, 'agenda-narekenen.js');
  if (!fs.existsSync(p) || !fs.existsSync(path.join(__dirname, 'promedico-betekenis.js'))) return null;
  try {
    const staatPad = path.join(process.env.PROMEDICO_AGENDA_DIR || '/opt/data/promedico-agenda', 'staat.json');
    return require(p).maak({ agenda: function (body) { return appAgendaApi(body, { timeoutMs: 30000 }); },
      rpc: function (fn, body) { return appSbRpc(fn, body, 20000); },
      leesPromedico: function () { try { return fs.readFileSync(staatPad, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } } });
  } catch (e) { logError('agenda-narekenen', e); return null; }
})();
const promedicoApp = (function () {
  const p = path.join(__dirname, 'promedico-betekenis.js');
  if (!fs.existsSync(p)) return null;
  try {
    const staatPad = path.join(process.env.PROMEDICO_AGENDA_DIR || '/opt/data/promedico-agenda', 'staat.json');
    return require(p).maakApp({ rpc: function (fn, body) { return appSbRpc(fn, body, 20000); },
      leesStaat: function () { try { return fs.readFileSync(staatPad, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } } });
  } catch (e) { logError('promedico-app', e); return null; }
})();
function promedicoAppInfo() { if (!promedicoApp) return { aan: false }; try { return promedicoApp.info(); } catch (e) { return { aan: true, fout: true }; } }
appStaat.tellers.promedico = [];
async function appPromedico(req, res, a, route) {
  if (!promedicoApp) return appWeiger(res, 404, 'De Promedico-laag zit niet in deze versie van de pod', 'promedico ontbreekt');
  if (!appTeller('promedico', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens promedico');
  let u;
  try { u = await promedicoApp.app({ methode: req.method, pad: route.replace(/^[A-Z]+ /, ''), nu: Date.now() }); }
  catch (e) { logError('promedico-app', new Error(String(e && e.message || 'fout').slice(0, 80))); return appWeiger(res, 503, 'De Promedico-stand is nu niet te lezen; probeer het zo opnieuw', 'promedico fout'); }
  res._app.reden = String(u.reden || 'promedico').slice(0, 80);
  return appStuur(res, u.status, u.body);
}
// wv5163 (25-12-2026): laag "Diensten post" in Apps › Calendar: Davids diensten op de huisartsenpost, live uit het lees-luik (diensten.js).
//   GET /app/diensten/<van>/<tot>      YYYY-MM-DD, hooguit 62 dagen; niet te lezen = 503, nooit een lege lijst.
const dienstenApp = (function () {
  const p = path.join(__dirname, 'diensten.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maakApp({ agenda: function (body) { return appAgendaApi(body, { timeoutMs: 30000 }); } }); }
  catch (e) { logError('diensten-app', e); return null; }
})();
function dienstenAppInfo() { return dienstenApp ? dienstenApp.info() : { aan: false }; }
appStaat.tellers.diensten = [];
async function appDiensten(req, res, a, route) {
  if (!dienstenApp) return appWeiger(res, 404, 'De diensten zitten niet in deze versie van de pod', 'diensten ontbreekt');
  if (!appTeller('diensten', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens diensten');
  const u = await dienstenApp.app({ methode: req.method, pad: route.replace(/^[A-Z]+ /, ''), nu: Date.now() });
  res._app.reden = String(u.reden || 'diensten').slice(0, 80);
  return appStuur(res, u.status, u.body);
}
  return { agendaNarekenen, appDiensten, appPromedico, dienstenAppInfo, promedicoAppInfo };
};
