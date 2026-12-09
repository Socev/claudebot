'use strict';
// server-delen/weer-ochtendbericht.js — uit server.js geknipt (regels 25157–25225 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, SERVER_ECHT, appAgendaApi, appSbRpc, appYmdPlus, berichtIntern, fs, logError, ochtendBufferZet, ovisAms, ovisBoxRij, path, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Weer in het ochtendbericht (wv2389, idee 28 meetpunt 3; ontwerp vault "01_Ontwikkeling/Weer in het ochtendbericht (ontwerp
// 4-11-2026).md"; logica en waarom in weer-ochtend.js) ──
// Nachtketenstap weer-ochtend (06:40): bij een drempel één rij bron 'weer' in ochtend_buffer; de briefing zet hem letterlijk onder de kop.
// Sleutel openweathermap_api_key uit de kluis via de Management-API (als openai_api_key; NIET op de witte lijst, niet in de omgeving),
// 10 min in het geheugen. Plekken met lat/lon afgerond op 1 decimaal IN de databank (exacte coördinaten verlaten hem niet). Nooit een
// URL (appid) of fetch-foutmelding in een log. /health.weer: laatste ronde, dagteller (geen regel, geen sleutel).
const WEER_SLEUTEL_NAAM = 'openweathermap_api_key';
let weerSleutelCache = null;   // { w, tot }; alleen in het geheugen
async function weerBeheer(query) {
  if (!sbBeheerKan()) throw new Error('beheer-API niet ingesteld');
  const r = await sbBeheerQuery(query, { ua: 'socev-weer/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('beheer gaf HTTP ' + r.status); }
  return r.json();
}
async function weerSleutel() {
  if (weerSleutelCache && Date.now() < weerSleutelCache.tot) return weerSleutelCache.w;
  const rijen = await weerBeheer("select decrypted_secret as w from vault.decrypted_secrets where name = '" + WEER_SLEUTEL_NAAM + "'");
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  weerSleutelCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return weerSleutelCache.w;
}
// wv3881 (fase 2f): de bufferrij bron weer via de ene schrijver ochtendBufferZet (redactie-loket)
const weerOchtend = (function () {
  const p = path.join(__dirname, 'weer-ochtend.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ staatPad: path.join(KLOKKEN_DIR, 'weer-ochtend.json'), sleutel: weerSleutel,
      plekken: function () { return weerBeheer('select naam, klasse, round(lat::numeric, 1)::float8 as lat, round(lon::numeric, 1)::float8 as lon from secondbrain.locatie_plekken'); },
      locatie: function () { return appSbRpc('sb_app_locatie', {}); },
      kalender: function (d) { return appSbRpc('sb_kalender_tijdlijn', { p_van: d, p_tot: d }, 20000); },
      // wv2592: werkdag ook uit de locatie (aantal ma–vr-dagen op het werk in de 7 kalenderdagen vóór vandaag, lokaal: D-7 t/m D-1, + laatste
      // werkplek; alleen tellingen; diffreview MOET 3)
      werkRecent: async function () {
        const r = await weerBeheer("select (select count(distinct (gemeten at time zone 'Europe/Amsterdam')::date) from secondbrain.locatie where klasse = 'werk' and gemeten >= now() - interval '9 days' and (gemeten at time zone 'Europe/Amsterdam')::date >= (now() at time zone 'Europe/Amsterdam')::date - 7 and (gemeten at time zone 'Europe/Amsterdam')::date < (now() at time zone 'Europe/Amsterdam')::date and extract(isodow from gemeten at time zone 'Europe/Amsterdam') between 1 and 5)::int as dagen, (select plek from secondbrain.locatie where klasse = 'werk' and plek is not null and gemeten >= now() - interval '14 days' order by gemeten desc limit 1) as plek");
        return Array.isArray(r) && r[0] ? { dagen: Number(r[0].dagen) || 0, plek: r[0].plek || null } : null;
      },
      // wv2592 (§ 7): afspraken van vandaag via de Agenda-Wachter-API; de module leest alleen kalender, tijden, status en locatie
      afspraken: async function (d) {
        const j = await appAgendaApi({ actie: 'agenda', start: d, end: appYmdPlus(d, 1) });
        if (!j || !Array.isArray(j.events)) throw new Error('agenda zonder events');
        return j.events.map(function (e) { return e && { kalender: e.kalender, start: e.start, einde: e.einde, hele_dag: e.hele_dag, status: e.status, locatie: e.locatie }; });
      },
      ophalen: async function (url) {
        const r = await fetch(url, { headers: { 'User-Agent': 'socev-weer/1', accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        let j = null;
        try { j = await r.json(); } catch (e) { j = null; }
        return { status: r.status, json: j };
      },
      bufferZet: function (datum, tekst) { return ochtendBufferZet('weer', datum, tekst); }, boxRij: function (t) { return ovisBoxRij(t); },
      // wv2605: avondseintje via dezelfde weg als POST /bericht (hoofdkanaal, soort dag = met seintje); sleutel = één per avond
      melden: async function (tekst, sl) {
        const r = await berichtIntern({ kanaal: 'hoofd', bron: 'weer-avond', klasse: 'normaal', soort: 'dag', tekst: tekst, sleutel: sl });
        if (!r || r.status !== 200) throw new Error('bericht niet bezorgd (' + (r && r.status) + ')');
      },
      log: function (o) { schrijfLog(S.nu() + ' weer ' + velden(o)); } });
  } catch (e) { logError('weer-ochtend', e); return null; }
})();
function weerInfo() { if (!weerOchtend) return { aan: false }; try { return weerOchtend.info(); } catch (e) { return { aan: true, fout: true }; } }
// wv2605 (idee 28 § 9): eigen dagklok voor het avondseintje; elke 5 min (echte pod, rol primair), werk alleen 21:00–22:29 en eenmaal
// per avond (staat in weer-ochtend.json). Bewust niet in de nachtketen (die loopt 's nachts tot ± 07:00).
let weerAvondBezig = false;
async function weerAvondTik() {
  if (!weerOchtend || typeof weerOchtend.avond !== 'function' || !SERVER_ECHT || !rolPrimair() || weerAvondBezig) return;
  weerAvondBezig = true;
  try { await weerOchtend.avond({ ams: ovisAms() }); }
  catch (e) { logError('weer-avond', e); }
  finally { weerAvondBezig = false; }
}
if (weerOchtend && SERVER_ECHT) { setInterval(function () { weerAvondTik(); }, 5 * 60000).unref(); }
  return { weerInfo, weerOchtend, weerSleutel };
};
