'use strict';
// server-delen/ringkaart.js — uit server.js geknipt (regels 26730–26755 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, appSbRpc, appStaat, appStuur, appTeller, appWeiger, fs, logError, path } = S;
// ── Ringkaart (wv888, 23-10-2026; bouwplan "01_Ontwikkeling/Ringkaart van Socev - tandwielweergave (bouwplan 23-10-2026).md") ──
// GET /app/ringkaart: wachters (hartslagtabel via RPC mk_hartslag_stand, service_role, 60 s buffer), skills en kanalen (ringkaart.js,
// uit de vault). Alleen lezen. Op een vaste plek geen beschrijvingen (Fable wv888 #4). Stil in het auditlog bij 200 (de app ververst
// elke 2 min zolang de ringen in beeld zijn). Ontbreekt ringkaart.js in de release (terugrol), dan 404 en tekent de app de ringen zonder.
const RINGKAART_MOD = (function () { const p = path.join(__dirname, 'ringkaart.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('ringkaart', e); return null; } })();
const ringkaart = (function () { try { return RINGKAART_MOD ? RINGKAART_MOD.maak({ vault: process.env.APP_VAULT_DIR || VAULT }) : null; } catch (e) { logError('ringkaart', e); return null; } })();
const RINGKAART_HARTSLAG_MS = 60000;
let ringkaartHartslag = null;   // { t, rijen } of null
async function ringkaartRijen() {
  if (ringkaartHartslag && Date.now() - ringkaartHartslag.t < RINGKAART_HARTSLAG_MS) return ringkaartHartslag.rijen;
  try {
    const r = await appSbRpc('mk_hartslag_stand', {});
    ringkaartHartslag = { t: Date.now(), rijen: Array.isArray(r) ? r : null };
  } catch (e) { logError('app-ringkaart', e); ringkaartHartslag = { t: Date.now() - RINGKAART_HARTSLAG_MS + 15000, rijen: null }; }   // fout: 15 s niet opnieuw
  return ringkaartHartslag.rijen;
}
async function appRingkaart(req, res, a) {
  if (!ringkaart) return appWeiger(res, 404, 'De ringkaart zit niet in deze versie van de pod', 'ringkaart ontbreekt');
  appStaat.tellers.ringkaart = appStaat.tellers.ringkaart || [];
  if (!appTeller('ringkaart', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ringkaart');
  let uit;
  try { uit = ringkaart.stand(await ringkaartRijen()); }
  catch (e) { logError('app-ringkaart', e); return appWeiger(res, 500, 'fout op de pod', 'ringkaart uitzondering'); }
  res._app.stil = true;
  return appStuur(res, 200, uit);
}
  return { appRingkaart, ringkaart, ringkaartRijen };
};
