'use strict';
// server-delen/invoer.js — wv5347: OVIS Invoer (app.socev.dev/invoer), de keuze Brain. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appStaat, appStuur, appTeller, appUploadLijst, appUploadMap, appWeiger, fs, harvesterClaude, intake, intakeLiveBron, intakeRouterHaal, logError, nu, path, schrijfLog, serverPad, serverProefDeel, smalKind } = S;
// ── wv5347 (David 29-12-2026: "Snelle keuzeknoppen (Preventor, Brain, Analyseer) ... gevolgd door schieten van een foto (of meerdere)") ──────
// Preventor gaat langs /app/preventor/foto, Analyseer is een gewoon bericht (/app/beurt); hier alleen de Brain. De kern staat in invoer.js.
//   POST /app/invoer        { id, delen: [{ beurt, n: [..] }], tekst, tijd }   bestanden via /app/upload/<beurt>/<n> (tien per beurt); zelfde id = hetzelfde stuk
//   GET  /app/invoer        → wat dit toestel het laatste etmaal stuurde, met waar het nu is
//   POST /app/invoer/terug  { id }   "toch naar …": uit de Brain
const INVOER_ID = /^[a-z0-9-]{8,64}$/;
const INVOER_PLEK = { TG: 'Tolgaarde', GH: 'Groenhouten', HAGRO: 'HAGRO', POT: 'POT', HOLD: 'Holding', PHBV: 'Praktijkhouders BV', SEL: 'SEL', DBH: 'DBH', GHAWA: 'GHAWA', PRIVE: 'Privé' };
appStaat.tellers.invoer = [];
const invoerKern = (function () {
  const p = path.join(__dirname, 'invoer.js');
  if (!fs.existsSync(p) || !intake || typeof intake.leverIntern !== 'function') return null;
  const py = async function (script, args, ms) {
    const r = await smalKind('python3', ['-I', path.join(__dirname, script)].concat(args), '', ms, { PATH: '/usr/bin:/bin:/usr/local/bin', LANG: 'C.UTF-8' });
    if (r.code !== 0) throw new Error(script + ': ' + (r.signaal || r.code) + ' ' + String(r.stderr).slice(0, 80));
    return JSON.parse(r.stdout);
  };
  try {
    const map = serverPad('invoer', process.env.INVOER_DIR, '/opt/data/invoer', serverProefDeel('invoer'));
    fs.mkdirSync(map, { recursive: true, mode: 0o700 });
    return require(p).maak({ map: map, log: function (r) { schrijfLog(nu() + ' ' + r); }, fout: function (e) { logError('invoer', e); }, claude: function (s, v, schema, opt) { return harvesterClaude(s, v, schema, opt); },
      klein: function (bron, doel) { return py('preventor-foto.py', [bron, doel], 90000); },
      pdf: function (doel, grens, bronnen) { return py('invoer-pdf.py', [doel, String(grens)].concat(bronnen), 300000); },
      lever: function (env, bytes) { if (!intakeLiveBron('web:david')) return Promise.resolve({ ok: false, http: 503, reden: 'web:david staat uit' }); return intake.leverIntern('invoer', env, bytes); },
      vind: function (l) { const r = intake._db.prepare("SELECT stuk_id FROM stuk WHERE bron = 'web:david' AND bron_id IN (?, ?) AND status <> 'onvolledig' ORDER BY aangemaakt DESC LIMIT 1").get(l[0], l[1]); return r ? r.stuk_id : null; },
      plek: function (id) { const r = intakeRouterHaal(); return r ? r.plekVan(id) : null; }, plekNaam: function (k) { return INVOER_PLEK[k] || null; },
      ronde: async function () { const r = intakeRouterHaal(); if (r) await r.ronde(); },
      keuze: function (id, versie, wat) { const r = intakeRouterHaal(); return r ? r.appKeuze(Object.assign({ stuk_id: id, versie: versie }, wat), 'app:invoer') : Promise.resolve(null); } });
  } catch (e) { logError('invoer', e); return null; }
})();
if (invoerKern && SERVER_ECHT) setTimeout(function () { invoerKern.hervat().catch(function (e) { logError('invoer', e); }); }, 90000).unref();   // wat een herstart onderbrak
function invoerInfo() { try { return invoerKern ? Object.assign({ aan: true }, invoerKern.info()) : { aan: false }; } catch (e) { return { fout: true }; } }
async function appInvoer(req, res, a, route, d) {
  const K = invoerKern;
  if (!K) return appWeiger(res, 404, 'De Brain neemt dit nog niet aan in deze versie van de pod', 'invoer ontbreekt');
  if (!appTeller('invoer', 1500, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens invoer');
  try {
    if (route === 'GET /app/invoer') { res._app.stil = true; return appStuur(res, 200, { ok: true, stukken: K.lijst(a.id) }); }
    const id = String(d && d.id || ''), sleutel = a.id + '|' + id;
    if (!INVOER_ID.test(id)) return appWeiger(res, 400, 'dit stuk ken ik niet', 'invoer id');
    if (route === 'POST /app/invoer/terug') { const al = K.terug(sleutel); res._app.reden = 'invoer terug'; return appStuur(res, 200, { ok: true, terug: al }); }
    const delen = Array.isArray(d.delen) ? d.delen : [];
    if (delen.length > 4 || delen.some(function (x) { return !x || !INVOER_ID.test(String(x.beurt || '')) || !Array.isArray(x.n) || !x.n.length || x.n.some(function (n) { return !Number.isInteger(n) || n < 1; }); })) return appWeiger(res, 400, 'de lijst met bestanden klopt niet', 'invoer delen');
    let r = K.vanSleutel(sleutel);
    const mappen = delen.map(function (x) { return { dir: appUploadMap(a, String(x.beurt)), n: x.n }; });
    if (!r) {
      const bestanden = [];
      try {
        for (const m of mappen) {
          const lijst = appUploadLijst(m.dir);
          for (const n of m.n) {
            const b = lijst.find(function (y) { return y.n === n; });
            if (!b) return appWeiger(res, 409, 'niet alles kwam binnen', 'invoer upload');
            bestanden.push({ fd: fs.openSync(path.join(m.dir, String(n)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), naam: b.naam || 'bestand' });
          }
        }
        r = await K.neem({ sleutel: sleutel, bestanden: bestanden, tekst: d.tekst, tijd: d.tijd });
      } finally { bestanden.forEach(function (b) { try { fs.closeSync(b.fd); } catch (e) { /* al dicht */ } }); }
    }
    mappen.forEach(function (m) {   // pas nu het bewaard is
      m.n.forEach(function (n) { try { fs.rmSync(path.join(m.dir, String(n)), { force: true }); fs.rmSync(path.join(m.dir, n + '.json'), { force: true }); } catch (e) { logError('invoer', e); } });
      try { fs.rmdirSync(m.dir); } catch (e) { /* niet leeg of al weg: de opruimronde */ }
    });
    K.verwerk(r.id).catch(function (e) { logError('invoer', e); });
    res._app.reden = 'invoer brain ' + mappen.reduce(function (t, m) { return t + m.n.length; }, 0);
    return appStuur(res, 200, { ok: true, stuk: K.een(r.id) });
  } catch (e) {
    if (e && e.david) return appWeiger(res, e.status || 400, e.message, 'invoer');
    logError('invoer', e);
    return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'invoer fout');
  }
}
// ── einde OVIS Invoer ──
  return { appInvoer, invoerInfo };
};
