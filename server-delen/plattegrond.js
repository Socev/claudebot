'use strict';
// server-delen/plattegrond.js — wv4886: OVIS Plattegrond (Apps › Plattegrond). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appSbRpc, appStaat, appStuur, appTeller, appWeiger, logError } = S;
// ── wv4886 (David 17-12-2026 12:09, "Ja, en bouw door"): OVIS Plattegrond — kamers bewerkbaar, gekoppeld aan artsenrooster en pc's ──────
// WAAROM. David wil de plattegrond van de praktijk (eerst Tolgaarde, uit zijn Gemini-app) in de eigen app: kamers bewerken, pc's als laag,
// en zien wie er volgens de agendaplanning in welke kamer zit. HOE. De kern (plattegrond.js) bewaart één json per locatie in
// PLATTEGROND_DIR met geschiedenis; dit deel geeft de routes. Het rooster komt read-only uit de databank (sb_rooster_nakijk, dezelfde
// roosterfeeds als nakijk.py), per praktijk van de locatie, vandaag + 6 dagen, 5 min in een cache. Alleen een app-sessie (David).
//   GET  /app/plattegrond[/<locatie>]      → { locaties, doc, rooster }
//   POST /app/plattegrond/bewaar  { locatie, rev, kamers?, pcs?, soorten? } → { doc } | 409 { doc }
//   POST /app/plattegrond/versies { locatie } → { versies }
//   POST /app/plattegrond/terug   { locatie, naar, rev } → { doc }
let PG = null;
try { PG = require('./plattegrond.js'); } catch (e) { logError('plattegrond-laden', e); }
const PLATTEGROND_DIR = process.env.PLATTEGROND_DIR || '/opt/data/plattegrond';
const PG_STANDAARD = 'tolgaarde';
const pgRoosterCache = new Map();   // sleutel praktijk|van → { t, r }
appStaat.tellers.plattegrond = [];
appStaat.tellers.plattegrond_bewaar = [];
function pgDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
// kalenderdag + n (review ZOU 2: geen 24-uursstappen, die rond de klokwissel een dag overslaan of dubbel geven)
function pgDagPlus(ymd, n) { const [j, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(j, m - 1, d + n)).toISOString().slice(0, 10); }
async function pgRooster(doc, nuMs) {
  const praktijk = doc && doc.locatie && typeof doc.locatie.praktijk === 'string' ? doc.locatie.praktijk : '';
  if (!/^(tolgaarde|groenhouten)$/.test(praktijk)) return { dagen: [], fout: null, feed: null, geen: true };
  const van = pgDag(nuMs), tot = pgDagPlus(van, 6), sleutel = praktijk + '|' + van;
  const c = pgRoosterCache.get(sleutel);
  let r = c && nuMs - c.t < 300000 ? c.r : null;
  if (!r) {
    try {
      const j = await appSbRpc('sb_rooster_nakijk', { p_van: van, p_tot: tot }, 8000);
      if (!j || typeof j !== 'object' || !Array.isArray(j.dagen)) throw new Error('rooster: onverwacht antwoord');
      const feed = (Array.isArray(j.feeds) ? j.feeds : []).find((f) => f && f.naam === 'rooster-' + (praktijk === 'tolgaarde' ? 'tg' : 'gh') + '-artsen');
      r = { dagen: j.dagen.filter((d) => d && d.praktijk === praktijk).map((d) => ({ datum: d.datum, artsen: d.artsen })), feed: feed ? feed.laatste_gelukt || null : null };
      pgRoosterCache.clear();
      pgRoosterCache.set(sleutel, { t: nuMs, r });
    } catch (e) { logError('plattegrond-rooster', e); return { dagen: [], fout: 'Het rooster is nu niet te lezen.', feed: null }; }
  }
  const gekoppeld = PG.roosterKoppel(doc, r.dagen);
  // elke dag van de week, ook zonder artsen (weekend), zodat de app een vaste rij dagen kan tonen
  const dagen = [];
  const eerste = pgDag(nuMs);
  for (let i = 0; i < 7; i++) {
    const dag = pgDagPlus(eerste, i);
    dagen.push(gekoppeld.find((d) => d.datum === dag) || { datum: dag, artsen: [] });
  }
  return { dagen, fout: null, feed: r.feed };
}
async function appPlattegrond(req, res, a, route, d) {
  if (!PG) return appWeiger(res, 404, 'Plattegrond zit niet in deze versie van de pod', 'plattegrond ontbreekt');
  if (!appTeller('plattegrond', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens plattegrond');
  const nuMs = Date.now();
  try {
    if (route.indexOf('GET ') === 0) {
      const m = /^GET \/app\/plattegrond(?:\/([a-z-]{2,30}))?$/.exec(route);
      const locs = PG.locaties(PLATTEGROND_DIR);
      const loc = m && m[1] ? m[1] : (locs.find((l) => l.id === PG_STANDAARD) || locs[0] || {}).id;
      const doc = loc ? PG.lees(PLATTEGROND_DIR, loc) : null;
      if (m && m[1] && !doc) return appWeiger(res, 404, 'onbekende locatie', 'plattegrond locatie');
      const rooster = doc ? await pgRooster(doc, nuMs) : { dagen: [], fout: null, feed: null };
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, locaties: locs, doc, rooster, vandaag: pgDag(nuMs) });
    }
    const loc = String(d && d.locatie || '');
    if (!PG.LOC.test(loc)) return appWeiger(res, 400, 'locatie ontbreekt', 'plattegrond locatie');
    if (route === 'POST /app/plattegrond/versies') {
      const v = PG.versies(PLATTEGROND_DIR, loc);
      if (!v) return appWeiger(res, 404, 'onbekende locatie', 'plattegrond locatie');
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, versies: v });
    }
    if (!appTeller('plattegrond_bewaar', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens plattegrond bewaar');
    const oud = PG.lees(PLATTEGROND_DIR, loc);
    if (!oud) return appWeiger(res, 404, 'onbekende locatie', 'plattegrond locatie');
    let r;
    if (route === 'POST /app/plattegrond/terug') {
      r = PG.terug(PLATTEGROND_DIR, loc, d && d.naar, d && d.rev, new Date(nuMs).toISOString());
    } else {
      const s = PG.samenvoeg(oud, d);
      if (!s.ok) return appWeiger(res, 400, s.fout, 'plattegrond ongeldig');
      if (!s.wat) { res._app.stil = true; return appStuur(res, 200, { ok: true, doc: oud, ongewijzigd: true }); }
      r = PG.bewaar(PLATTEGROND_DIR, loc, s.doc, d && d.rev, new Date(nuMs).toISOString(), s.wat);
    }
    if (!r.ok) {
      if (r.status === 409) return appStuur(res, 409, { ok: false, fout: r.fout, doc: r.doc });
      return appWeiger(res, r.status || 400, r.fout || 'dat lukte niet', 'plattegrond bewaar');
    }
    res._app.reden = 'plattegrond ' + loc + ' rev ' + r.doc.rev;
    return appStuur(res, 200, { ok: true, doc: r.doc });
  } catch (e) {
    logError('plattegrond', e);
    return appWeiger(res, 503, 'De plattegrond lukte nu niet; probeer het zo opnieuw', 'plattegrond fout');
  }
}
// ── einde OVIS Plattegrond ──
  return { appPlattegrond };
};
