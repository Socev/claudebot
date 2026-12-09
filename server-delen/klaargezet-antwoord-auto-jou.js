'use strict';
// server-delen/klaargezet-antwoord-auto-jou.js — uit server.js geknipt (regels 20923–20979 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appLeesStreng, appRolOk, appSchrijfJson, appStaat, appTeller, logError, path, telSessieOk, telSoort, telStuur, telVjKaartVers, telWeiger } = S;
// ── wv3771 (Onderweg fase 2b; besluitenpagina 378 + 466, David Ja 21-11): een klaargezet antwoord uit de auto op de Voor jou-kaart ──
// GET /tel/uit?lijst=voorstel&id=<kaart>&keuze=ja|nee|weg&tekst_id=<8 hex> (zelfde pad als Voor jou: tunnel en Access blijven gelijk;
// alleen deze vijf /tel-paden komen door, tools/tunnel-inrichten.js): alleen een Onderweg-sleutel, app-sessie-eis, primaire kant. De pod leest de
// kaart vers: open besluit met een knop en dezelfde tekst_id (anders 409). Opslag tel-voorstellen.json (0600): per kaart keuze, tekst_id,
// tijd en apparaat; geen titel, vraag of andere inhoud. 48 uur, hooguit 50. EEN VOORSTEL IS NOOIT EEN KNOPDRUK: deze code raakt geen
// vragen.json, appKnop, kaartstatus, chat_log of Socev-beurt. De app toont het op de kaart ("in de auto zei je: Ja") en "Bevestig alles"
// in de app doet per kaart de gewone knop-POST (David tikt). Toets: test/tel-poort.sh § 8c.
const TEL_VOORSTEL = path.join(APP_DATA, 'tel-voorstellen.json');
const TEL_VOORSTEL_MS = 48 * 3600 * 1000;
const TEL_VOORSTEL_MAX = 50;
const TEL_VOORSTEL_PER_UUR = 120;
const TEL_KAARTSTEM_PER_DAG = 40;   // ± $0,005 per kaart (Gemini-stem, ± 20 s audio); max ± $0,20 per dag
appStaat.tellers['tel-voorstel'] = [];
appStaat.tellers['tel-kaartstem'] = [];
function telVoorstellen() {
  let j;
  try { j = appLeesStreng(TEL_VOORSTEL, { versie: 1, items: {} }); } catch (e) { logError('tel-voorstel', e); return {}; }
  const nu = Date.now(), uit = {};
  Object.keys(j.items && typeof j.items === 'object' ? j.items : {}).forEach(function (id) {
    const x = j.items[id];
    if (/^[1-9]\d{0,8}$/.test(id) && x && (x.keuze === 'ja' || x.keuze === 'nee') && /^[a-f0-9]{8}$/.test(String(x.tekst_id)) && nu - Date.parse(x.t) < TEL_VOORSTEL_MS) uit[id] = x;
  });
  return uit;
}
function telVoorstelBewaar(items) {
  const ids = Object.keys(items).sort(function (a, b) { return Date.parse(items[b].t) - Date.parse(items[a].t); }).slice(0, TEL_VOORSTEL_MAX);
  const o = {};
  ids.forEach(function (id) { const x = items[id]; o[id] = { keuze: x.keuze, tekst_id: x.tekst_id, t: x.t, apparaat: x.apparaat }; });
  appSchrijfJson(TEL_VOORSTEL, { versie: 1, items: o });
}
function telVoorstelVan(id) { const x = telVoorstellen()[String(id)]; return x || null; }
// Voor de app-routes (lijst en detail van Voor jou): alleen weergave.
function telVoorstelKort(id) { const x = telVoorstelVan(id); return x ? { keuze: x.keuze, t: x.t, tekst_id: x.tekst_id } : undefined; }
async function telVoorstelRoute(req, res, t, idTekst, keuze, tid) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'voorstel: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (voorstel)');
  if (!appTeller('tel-voorstel', TEL_VOORSTEL_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens voorstel');
  if (!/^[1-9]\d{0,8}$/.test(idTekst) || ['ja', 'nee', 'weg'].indexOf(keuze) < 0 || !/^[a-f0-9]{8}$/.test(tid)) return telWeiger(res, 400, 'ongeldig voorstel', 'voorstel velden');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (voorstel)');
  const id = Number(idTekst);
  const items = telVoorstellen();
  if (keuze === 'weg') {
    const was = !!items[String(id)];
    delete items[String(id)];
    if (was) telVoorstelBewaar(items);
    res._tel.reden = 'voorstel weg #' + id;
    return telStuur(res, 200, { ok: true, auto: null });
  }
  let k;
  try { k = await telVjKaartVers(id); } catch (e) { logError('tel-voorstel', e); return telWeiger(res, 503, 'de lijst is nu niet te lezen', 'voorstel lezen'); }
  if (!k) return telWeiger(res, 409, 'deze kaart staat niet meer open of heeft geen knop', 'voorstel kaart weg #' + id);
  if (k.tekst_id !== tid) return telWeiger(res, 409, 'de vraag is intussen veranderd', 'voorstel tekst gewijzigd #' + id);
  items[String(id)] = { keuze: keuze, tekst_id: tid, t: new Date().toISOString(), apparaat: t.id };
  telVoorstelBewaar(items);
  res._tel.reden = 'voorstel ' + keuze + ' #' + id;
  telStuur(res, 200, { ok: true, auto: keuze });
}
  return { TEL_KAARTSTEM_PER_DAG, telVoorstelKort, telVoorstelRoute, telVoorstelVan };
};
