'use strict';
// server-delen/loopt-alles-nachtwachters-volgen.js — uit server.js geknipt (regels 14443–14487 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VJ_PER_UUR, WK_TABEL, appN8nRijen, appRolOk, appStaat, appStuur, appTeller, appVjKort, appVjPunten, appWeiger, appYmd, logError, path, wachterKaarten, wkSql } = S;
// ── wv4130 (besluitenpagina nr 457 = 3C157, David Ja 25-11-2026 22:05): "Loopt nog" — alles wat de nachtwachters volgen, alleen lezen ──
// Verdeling en regels in loopt-nog.js (puur; test/loopt-nog.test.js). Hier alleen het lezen: dezelfde vier tabellen als WK_TABEL (n8n actie,
// correspondentie, agenda; secondbrain.personeel_state). Hooguit eens per 3 minuten vers; mislukt één tabel, dan zegt het antwoord welke.
const LOOPT_NOG = (function () { try { return require(path.join(__dirname, 'loopt-nog.js')); } catch (e) { logError('loopt-nog', e); return null; } })();
const LOOPT_NOG_MAX = 500;
let looptNogLaatst = null;
async function looptNogLees() {
  const tab = {}, afgekapt = [];
  await Promise.all(['actie', 'correspondentie', 'agenda', 'personeel'].map(function (w) {
    const T = WK_TABEL[w];
    const p = T.pg ? wkSql('select row_to_json(t) as r from ' + T.pg + ' t limit ' + (LOOPT_NOG_MAX + 1)).then(function (r) { return r.map(function (x) { return x.r; }); })
      : appN8nRijen(T.n8n, null, LOOPT_NOG_MAX);   // leest hooguit 5 × 100: 500 of meer = mogelijk niet alles
    return p.then(function (r) { if (r.length >= LOOPT_NOG_MAX) afgekapt.push(w); tab[w] = r.slice(0, LOOPT_NOG_MAX); }, function (e) { logError('loopt-nog', e); tab[w] = null; });
  }));
  const u = LOOPT_NOG.verdeel(tab, appYmd(Date.now()));
  u.op = new Date().toISOString(); u.afgekapt = afgekapt;
  return u;
}
async function appLooptNog(req, res) {
  if (!LOOPT_NOG) return appWeiger(res, 404, 'Loopt nog zit niet in deze versie van de pod', 'loopt-nog ontbreekt');
  try {
    if (!looptNogLaatst || Date.now() - looptNogLaatst.t > 3 * 60000) looptNogLaatst = { t: Date.now(), u: await looptNogLees() };
    return appStuur(res, 200, Object.assign({ ok: true }, looptNogLaatst.u));
  } catch (e) { logError('loopt-nog', e); return appWeiger(res, 503, 'Loopt nog is nu niet te lezen', 'loopt-nog fout'); }
}
// POST /app/voor-jou/wachter {id, keuze}. Onder het invoerslot, sessie glijdt, alleen de primaire kant, zelfde uurteller als Voor jou.
async function appVoorJouWachter(req, res, a, d) {
  const id = d.id, keuze = String(d.keuze || '');
  if (!Number.isInteger(id) || id < 1 || id > 999999999 || !/^[a-z]{3,16}$/.test(keuze)) return appWeiger(res, 400, 'ongeldige keuze', 'wk velden');
  if (!wachterKaarten) return appWeiger(res, 404, 'deze knoppen zitten niet in deze versie', 'wk ontbreekt');
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het straks', 'rol passief');
  if (!appTeller('voorjou', APP_VJ_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_VJ_PER_UUR + ')', 'grens voor-jou');
  let punten;
  try { appStaat.vjCache = null; punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen; probeer het zo opnieuw', 'voor-jou lezen'); }
  const p = punten.find(function (x) { return x.id === id; });
  if (!p) return appWeiger(res, 404, 'dit punt staat niet (meer) in je lijst; ververs', 'wk ' + id + ' weg');
  let u;
  try { u = await wachterKaarten.tik(p, keuze); } catch (e) { logError('wachter-kaarten', e); return appWeiger(res, 503, 'dat lukte nu niet; probeer het zo opnieuw', 'wk fout'); }
  appStaat.vjCache = null;
  res._app.reden = 'wachter-knop #' + id + ' ' + keuze + ' -> ' + (u.ok ? 'ok' : String(u.status || 'fout'));
  if (!u.ok) return appStuur(res, u.status || 409, { ok: false, fout: u.fout, wachter: wachterKaarten.detail(p) || undefined });
  let punt;
  try { const lijst = await appVjPunten(); const q = lijst.find(function (x) { return x.id === id; }); if (q) punt = appVjKort(q, appYmd(Date.now())); } catch (e) { punt = undefined; }
  appStuur(res, 200, { ok: true, melding: u.melding, wachter: wachterKaarten.detail(p) || undefined, punt: punt });
}
  return { appLooptNog, appVoorJouWachter };
};
