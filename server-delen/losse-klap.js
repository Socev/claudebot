'use strict';
// server-delen/losse-klap.js — wv5337 (David 29-12-2026: "korte losse vragen ... opruimen uit het Socev gesprek ... klein wegklappen en
// uitvouwbaar"). De app herkent een losse vraag zelf (socev-app src/losseVragen.ts) en klapt hem een half uur later in; dat schrijft hier niets.
// Hier staat alleen wat David zelf koos, zodat het op al zijn apparaten geldt:
//   POST /app/klap {kanaal: 'hoofd', jobs: [job_id, ...], stand: 'open' | 'dicht'}
//     open  = "Laat open": klapt nooit meer vanzelf in;  dicht = "Klap in": dit stukje gesprek is een regel (jobs[0] = het eerste bericht ervan).
// klap.json: {'hoofd:<job>': {s, stuk?, t}}, geen inhoud. De keuze is altijd jonger dan het bericht, dus 30 dagen na de keuze is het bericht zelf
// ook uit het log. Alleen weergave: app-log, zoeken en wat Socev leest veranderen niet.
// Schakelaar: het bestand /opt/data/losse-vragen-uit = geen veld losse_vragen in de geschiedenis = de app klapt niets in.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, APP_LOG_MS, appLeesStreng, appSchrijfJson, appStuur, appWeiger, fs, logError, path } = S;
const APP_KLAP = path.join(APP_DATA, 'klap.json');
const LOSSE_VRAGEN_UIT = process.env.LOSSE_VRAGEN_UIT || '/opt/data/losse-vragen-uit';
const APP_KLAP_MAX = 60;
  function losseVragenAan() { try { return !fs.existsSync(LOSSE_VRAGEN_UIT); } catch (e) { return false; } }
  function appKlapLees() {
    const m = appLeesStreng(APP_KLAP, {}), grens = Date.now() - APP_LOG_MS;
    Object.keys(m).forEach(function (k) { if (!m[k] || !(Date.parse(m[k].t) >= grens)) delete m[k]; });
    return m;
  }
  // voor de geschiedenis: null = niets inklappen (schakelaar uit, of het bestand is nu niet leesbaar: dan liever alles voluit)
  function appKlapVoor(kanaal) {
    if (kanaal !== 'hoofd' || !losseVragenAan()) return null;
    try { return appKlapLees(); } catch (e) { logError('app-klap', e); return null; }
  }
  function appKlapRoute(req, res, a, d) {
    const jobs = Array.isArray(d.jobs) ? d.jobs : [], stand = String(d.stand || '');
    if (d.kanaal !== 'hoofd' || (stand !== 'open' && stand !== 'dicht') || !jobs.length || jobs.length > APP_KLAP_MAX || !jobs.every(function (j) { return typeof j === 'string' && APP_JOB_RE.test(j); }))
      return appWeiger(res, 400, 'ongeldig verzoek', 'klap velden');
    try {
      const m = appKlapLees(), t = new Date().toISOString();
      jobs.forEach(function (j) { m['hoofd:' + j] = stand === 'dicht' ? { s: 'dicht', stuk: jobs[0], t: t } : { s: 'open', t: t }; });
      appSchrijfJson(APP_KLAP, m);
    } catch (e) { logError('app-klap', e); return appWeiger(res, 503, 'niet bewaard; probeer het straks opnieuw', 'klap.json'); }
    appStuur(res, 200, { ok: true });
  }
  return { appKlapRoute, appKlapVoor };
};
