'use strict';
// server-delen/locatie-app.js — wv5311 (David 28-12-2026): Onderweg meet zelf waar de telefoon is, een proef NAAST Tasker. Patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appLeesJson, appPushEndpointOk, appSbRpc, appSchrijfJson, appSha, appStaat, appVapid, appVapidJwt, appYmd, logError, path, rolPrimair, telAudit, telStuur, telWeiger } = S;
// WAT. De telefoon stuurt zijn metingen als POST /tel/uit?lijst=locatie (bestaand pad: tunnel en Access blijven gelijk; de plaats staat in de
// inhoud, niet in het adres). Ze gaan naar secondbrain.locatie_app (db/locatie_app.sql), NIET naar secondbrain.locatie: het invoerslot,
// locatie_nu en waar-is-david blijven op Tasker tot David kiest.
// WEKKEN. "Meet nu" gaat als web-push zonder inhoud naar Google (dezelfde dienst en sleutel als de seintjes van de Socev-app), via de lijn die de
// telefoon toch al open heeft. Geen inhoud, geen Google-project, geen eigen lijn, geen kosten. De telefoon toont niets; hij meet en antwoordt.
// Wanneer: het invoerslot gaat dicht (locatieAppVraag('slot')) en, zolang de proef loopt (14 dagen), drie keer per dag op een wisselend moment
// tussen 08:00 en 22:00 om de antwoordtijd te kennen. Hooguit een vraag per 5 minuten en 40 per dag.
const LA_BESTAND = path.join(APP_DATA, 'locatie-app.json');
const LA_PAUZE_MS = 5 * 60000, LA_PER_DAG = 40, LA_PROEF_DAGEN = 14;
const LA_REDENEN = ['aankomst', 'vertrek', 'vast', 'verzoek', 'start'];
const laStand = appStaat.locatieApp = appStaat.locatieApp || { bezig: false, dag: null, n: 0, proef: null, fout: null };
function laLees() { const d = appLeesJson(LA_BESTAND, null); return d && typeof d === 'object' ? d : { aan: false }; }
function laGetal(v, van, tot) { return typeof v === 'number' && Number.isFinite(v) && v >= van && v <= tot ? v : null; }
// Eén meting, streng nagekeken; null = overslaan (een rare meting houdt de rest niet tegen)
function laMeting(m) {
  if (!m || typeof m !== 'object' || LA_REDENEN.indexOf(m.reden) < 0 || laGetal(m.t, 1.7e12, 4e12) === null) return null;
  const lat = laGetal(m.lat, -90, 90), lon = laGetal(m.lon, -180, 180), heel = function (v, a, b) { const g = laGetal(v, a, b); return g === null ? null : Math.round(g); };
  const vb = {};
  if (m.verbruik && typeof m.verbruik === 'object') ['cpu_ms', 'gps_ms', 'wek_ms', 'sinds', 'auto_ms'].forEach(function (k) { const g = heel(m.verbruik[k], 0, 1e13); if (g !== null) vb[k] = g; });
  return { t: Math.round(m.t), g: heel(m.g, 1.7e12, 4e12), reden: m.reden, gebied: heel(m.gebied, 1, 1e9), lat: lon === null ? null : lat, lon: lat === null ? null : lon,
    acc: laGetal(m.acc, 0, 1e6), spd: laGetal(m.spd, 0, 200), ms: heel(m.ms, 0, 1e7), bat: heel(m.bat, 0, 100), laadt: typeof m.laadt === 'boolean' ? m.laadt : null, verbruik: Object.keys(vb).length ? vb : null };
}
// De inhoud is al gelezen (tel-routes.js). Volgorde: databank eerst, dan pas 200; bij een fout houdt de telefoon zijn metingen vast.
async function locatieAppRoute(res, t, tekst) {
  let d;
  try { d = JSON.parse(tekst); } catch (e) { d = null; }
  if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.aan !== 'boolean' || (d.metingen !== undefined && !Array.isArray(d.metingen))) return telWeiger(res, 400, 'onbekende melding', 'locatie: inhoud');
  const metingen = (d.metingen || []).slice(0, 50).map(laMeting).filter(Boolean);
  const v = await appVapid();
  let uit;
  try { uit = await appSbRpc('sb_locatie_app', { p: { apparaat: t.id, v: laGetal(d.v, 0, 9999), metingen: metingen } }); }
  catch (e) { logError('locatie-app', e); laStand.fout = new Date().toISOString(); return telWeiger(res, 503, 'nu niet op te slaan', 'locatie: databank'); }
  const o = laLees(), nu = new Date().toISOString(), zelfde = o.apparaat === t.id;
  const merk = v ? appSha(v.publiek).slice(0, 16) : null;
  // de wekcode hoort bij een pushsleutel: past die niet meer (of kent Google hem niet meer), dan maakt de telefoon een nieuwe
  const push = d.aan && typeof d.push === 'string' && /^[A-Za-z0-9_:-]{40,500}$/.test(d.push) && v && d.push_sleutel === v.publiek && d.push !== o.push_dood ? d.push : null;
  const n = { versie: 1, apparaat: t.id, aan: d.aan, sinds: d.aan ? (zelfde && o.aan && o.sinds ? o.sinds : nu) : null, uit_sinds: d.aan ? null : (!o.aan && o.uit_sinds) || nu,
    push: push, push_merk: push ? merk : null, push_dood: o.push_dood || null, laatst: nu, app: laGetal(d.v, 0, 9999),
    mag: { altijd: !!(d.mag && d.mag.altijd), accu: !!(d.mag && d.mag.accu), precies: !!(d.mag && d.mag.precies), gebieden: laGetal(d.mag && d.mag.gebieden, 0, 99) } };
  try { appSchrijfJson(LA_BESTAND, n); } catch (e) { logError('locatie-app', e); return telWeiger(res, 503, 'nu niet op te slaan', 'locatie: stand'); }
  // alleen een verandering is een auditregel; elke meting staat al in de databank
  const wissel = !zelfde || o.aan !== n.aan || !!o.push !== !!n.push || JSON.stringify(o.mag || null) !== JSON.stringify(n.mag);
  if (res._tel) { res._tel.stil = !wissel; res._tel.reden = 'locatie ' + (n.aan ? 'aan' : 'uit') + ' · wekken ' + (n.push ? 'kan' : 'kan niet') + ' · altijd ' + (n.mag.altijd ? 'ja' : 'nee') + ' · accu vrij ' + (n.mag.accu ? 'ja' : 'nee') + ' · gebieden ' + (n.mag.gebieden || 0); }
  telStuur(res, 200, { ok: true, nieuw: uit && uit.nieuw || 0, plekken: n.aan && uit && uit.plekken || [], sleutel: v ? v.publiek : null, wek_nieuw: n.aan && !!v && !push });
  if (n.push && !o.push) locatieAppVraag('eerste');   // meteen weten of wekken werkt
}
// Vraag de telefoon om een meting. Geeft terug of de vraag de deur uit is; nooit een fout naar de aanroeper.
async function locatieAppVraag(reden) {
  try {
    if (!rolPrimair()) return false;
    const o = laLees(), nu = Date.now(), dag = appYmd(nu);
    if (!o.aan || !o.push || laStand.bezig) return false;
    if (laStand.dag !== dag) { laStand.dag = dag; laStand.n = 0; }
    if (nu - (laStand.laatst || 0) < LA_PAUZE_MS || laStand.n >= LA_PER_DAG) return false;
    const adres = 'https://fcm.googleapis.com/fcm/send/' + o.push;
    if (!appPushEndpointOk(adres)) return false;
    laStand.bezig = true;
    try {
      const v = await appVapid();
      if (!v || o.push_merk !== appSha(v.publiek).slice(0, 16)) return false;
      laStand.laatst = nu; laStand.n++;
      const id = await appSbRpc('sb_locatie_app_verzoek', { p_reden: reden });
      let status = 0;
      try {
        const r = await S.fetch(adres, { method: 'POST', body: '', redirect: 'manual', signal: AbortSignal.timeout(10000),
          headers: { TTL: '300', Urgency: 'high', Topic: 'meet', Authorization: 'vapid t=' + appVapidJwt(v, 'https://fcm.googleapis.com') + ', k=' + v.publiek } });
        status = r.status; try { await r.text(); } catch (e) {}
      } catch (e) { logError('locatie-app-wek', { name: e && e.name, code: e && e.cause && e.cause.code }); }
      await appSbRpc('sb_locatie_app_verzoek', { p_reden: reden, p_id: id, p_status: status });
      if (status === 404 || status === 410 || status === 401 || status === 403) {   // deze wekcode doet het niet meer: de telefoon maakt bij zijn volgende melding een nieuwe
        const x = laLees();
        if (x.push === o.push) { x.push = null; x.push_dood = o.push; appSchrijfJson(LA_BESTAND, x); }
        telAudit({ route: 'locatie', m: '-', status: status, apparaat: o.apparaat, reden: 'wekken geweigerd' });
      }
      return status >= 200 && status < 300;
    } finally { laStand.bezig = false; }
  } catch (e) { laStand.bezig = false; logError('locatie-app-vraag', e); return false; }
}
// Drie proefmomenten per dag tussen 08:00 en 22:00 Nederlandse tijd, per dag anders maar vast (ook na een herstart): één in elk deel van de dag.
function laProefMomenten(dag) {
  const h = appSha('locatie ' + dag);
  return [0, 1, 2].map(function (i) { return 480 + i * 280 + parseInt(h.slice(i * 4, i * 4 + 4), 16) % 280; });
}
function locatieAppTik(nuMs) {
  try {
    const o = laLees(), nu = nuMs || Date.now();
    if (!o.aan || !o.push || !(nu - Date.parse(o.sinds) < LA_PROEF_DAGEN * 86400000)) return false;
    const dag = appYmd(nu), k = new Date(nu).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour12: false }).split(':'), min = Number(k[0]) * 60 + Number(k[1]);
    const i = laProefMomenten(dag).findIndex(function (m) { return min >= m && min < m + 10; });
    if (i < 0 || laStand.proef === dag + '/' + i) return false;
    laStand.proef = dag + '/' + i;
    locatieAppVraag('proef');
    return true;
  } catch (e) { logError('locatie-app-tik', e); return false; }
}
setInterval(function () { locatieAppTik(); }, 5 * 60000).unref();
function locatieAppInfo() {
  const o = laLees();
  return { aan: !!o.aan, sinds: o.sinds || null, laatst: o.laatst || null, wekken: !!o.push, mag: o.mag || null, vandaag_gevraagd: laStand.dag === appYmd(Date.now()) ? laStand.n : 0, fout: laStand.fout };
}
  return { locatieAppInfo, locatieAppRoute, locatieAppTik, locatieAppVraag };
};
