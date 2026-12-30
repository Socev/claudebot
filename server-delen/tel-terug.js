'use strict';
// server-delen/tel-terug.js — terugluisteren in Onderweg (wv5391, 30-12-2026): de routes; waarom en werking staan in tel-terug.js. Nieuw deel, patroon LEESMIJ.md.
//   GET /tel/uit?lijst=terug                     → {terug:[{id, soort: podcast|antwoord, kop, tijd, duur_s, plek_s, plek_t, gehoord, stukken:[{kop,s}]}]}
//   GET /tel/uit?lijst=terugaudio&id=<id>        → het hele stuk (mp3 of wav)
//   GET /tel/uit?lijst=terugplek&id=&s=[&klaar=ja] → onthoudt waar hij is
// Optioneel deel: ontbreekt het, dan 400 "onbekende lijst" en laat Onderweg de plek leeg.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;
  const { TEL_DELEN_PER_DAG, appRolOk, appStaat, appTeller, appYmd, fs, logError, path, serverPad, serverProefDeel, telSoort, telStaat, telStuur, telWeiger, vakpodcast } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appGeminiStem
// In een eigen functie: de toetsen vouwen dit deel terug in server.js (geen losse namen daar).
const telTerugHaken = (function () {
  const p = path.join(__dirname, 'tel-terug.js');
  if (!fs.existsSync(p)) return {};
  try {
    const KLOK = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const PER_UUR = 240;
    const tt = require(p).maak({ dir: serverPad('tel-terug', process.env.TEL_TERUG_DIR, '/opt/data/tel-terug', serverProefDeel('tel-terug')),
      nu: function () { return Date.now(); }, dag: appYmd, klok: function (ms) { return KLOK.format(new Date(ms)); }, fout: function (e) { logError('tel-terug', e); },
      stem: function (t) { if (!appTeller('tel-delen', TEL_DELEN_PER_DAG, 86400000)) return Promise.reject(Object.assign(new Error('dagplafond'), { plafond: true })); return S.appGeminiStem(t, {}, { vlug: true }); },
      podcast: vakpodcast && vakpodcast.terug ? vakpodcast.terug : null });
    appStaat.tellers['tel-terug'] = [];

    // Een deel dat Onderweg ophaalde (telDeel). Nooit een reden om het voorlezen te laten mislukken.
    function telTerugMerk(x, n, wav, delen) {
      if (n < 1 || x.podcast || x.ochtend || x.tussen || x.rit_ronde || x.soort === 'fout' || telStaat.soort[x.apparaat] !== 'onderweg') return;
      try { tt.merk(x.id, n, wav, delen, x.onderwerp); } catch (e) { logError('tel-terug', e); }
    }
    async function telTerugRoute(req, res, t, q) {
      if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'terug: geen onderweg-sleutel');
      if (!appTeller('tel-terug', PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens terug');
      if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (terug)');
      const l = q.get('lijst'), id = String(q.get('id') || '');
      if (l === 'terug') { const u = tt.lijst(); res._tel.stil = true; return telStuur(res, 200, { ok: true, terug: u }); }
      if (!/^[0-9a-f]{16}$/.test(id)) return telWeiger(res, 400, 'onbekend stuk', 'terug: id');
      if (l === 'terugplek') {
        const s = String(q.get('s') || ''), klaar = q.get('klaar') === 'ja';
        if (!/^\d{1,5}$/.test(s)) return telWeiger(res, 400, 'onbekende plek', 'terug: plek');
        if (!tt.plek(id, Number(s), klaar)) return telWeiger(res, 404, 'dit stuk is er niet meer', 'terug: weg');
        res._tel.reden = 'terug ' + (klaar ? 'uitgeluisterd' : 'plek ' + s + ' s');
        return telStuur(res, 200, { ok: true });
      }
      let a = null;
      try { a = await tt.audio(id); } catch (e) {
        if (e && e.plafond) return telWeiger(res, 429, 'genoeg voorgelezen voor vandaag', 'grens delen dag');
        logError('tel-terug', e); return telWeiger(res, 503, 'dit stuk is nu niet te laden', 'terug audio');
      }
      if (!a) return telWeiger(res, 404, 'dit stuk is er niet meer', 'terug: weg');
      res._tel.reden = 'terug audio';
      if (res.headersSent) return;
      res.writeHead(200, { 'Content-Type': a.soort, 'Content-Length': a.buf.length, 'Cache-Control': 'no-store' });
      res.end(a.buf);
    }
    return { telTerugMerk, telTerugRoute };
  } catch (e) { logError('tel-terug', e); return {}; }
})();
const { telTerugMerk, telTerugRoute } = telTerugHaken;
  return { telTerugMerk, telTerugRoute };
};
