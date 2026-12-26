'use strict';
// server-delen/plattegrond.js — wv4886: OVIS Plattegrond (Apps › Plattegrond). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appSbRpc, appStaat, appStuur, appTeller, appWeiger, fs, logError, path } = S;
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
// wv5200: wie bij welke code in het artsenrooster hoort (Tolgaarde), uit dezelfde lijst als verlof en de tv: personen.json. Zonder die lijst blijft het de code.
function pgNamen() {
  const uit = new Map();
  try {
    const c = JSON.parse(fs.readFileSync(path.join(process.env.VERLOF_DIR || '/opt/data/verlof', 'personen.json'), 'utf8')), voor = (n) => String(n || '').trim().split(' ')[0], zet = (code, naam) => { if (typeof code === 'string' && code && voor(naam)) uit.set(code.toLowerCase(), voor(naam)); };
    Object.entries(c.buiten_vast || {}).forEach(([code, naam]) => zet(code, naam));
    Object.entries(c.initialen || {}).forEach(([wie, code]) => zet(code, ((Array.isArray(c.personen) ? c.personen : []).find((p) => p && p.sleutel === wie) || {}).naam));
  } catch (e) { if (e.code !== 'ENOENT') logError('plattegrond-namen', e); }
  return uit;
}
// van/aantal (wv4887): Socev vraagt ook een andere dag of week; de app blijft vandaag + 6.
async function pgRooster(doc, nuMs, vanDag, aantal) {
  const praktijk = doc && doc.locatie && typeof doc.locatie.praktijk === 'string' ? doc.locatie.praktijk : '';
  if (!/^(tolgaarde|groenhouten)$/.test(praktijk)) return { dagen: [], fout: null, feed: null, geen: true };
  const n = aantal || 7;
  const van = vanDag || pgDag(nuMs), tot = pgDagPlus(van, n - 1), sleutel = praktijk + '|' + van + '|' + tot;
  const c = pgRoosterCache.get(sleutel);
  let r = c && nuMs - c.t < 300000 ? c.r : null;
  if (!r) {
    try {
      const j = await appSbRpc('sb_rooster_nakijk', { p_van: van, p_tot: tot }, 8000);
      if (!j || typeof j !== 'object' || !Array.isArray(j.dagen)) throw new Error('rooster: onverwacht antwoord');
      const feed = (Array.isArray(j.feeds) ? j.feeds : []).find((f) => f && f.naam === 'rooster-' + (praktijk === 'tolgaarde' ? 'tg' : 'gh') + '-artsen');
      r = { dagen: j.dagen.filter((d) => d && d.praktijk === praktijk).map((d) => ({ datum: d.datum, artsen: d.artsen })), feed: feed ? feed.laatste_gelukt || null : null };
      if (pgRoosterCache.size >= 20) pgRoosterCache.clear();
      pgRoosterCache.set(sleutel, { t: nuMs, r });
    } catch (e) { logError('plattegrond-rooster', e); return { dagen: [], fout: 'Het rooster is nu niet te lezen.', feed: null }; }
  }
  const gekoppeld = PG.roosterKoppel(doc, r.dagen), namen = praktijk === 'tolgaarde' ? pgNamen() : new Map();
  gekoppeld.forEach((d) => d.artsen.forEach((a) => { const naam = a.init && namen.get(a.init.toLowerCase()); if (naam) a.naam = naam; }));
  // elke dag van de reeks, ook zonder artsen (weekend), zodat de app een vaste rij dagen kan tonen
  const dagen = [];
  for (let i = 0; i < n; i++) {
    const dag = pgDagPlus(van, i);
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
      // wv4904: de pc-inventaris (voorstel per pc + inventarisregels); de app rekent zelf de botsingen uit, ook vóór Bewaar
      let inventaris = null;
      try { inventaris = doc ? PG.inventarisLees(PLATTEGROND_DIR, loc) : null; } catch (e) { logError('plattegrond-inventaris', e); }
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, locaties: locs, doc, rooster, inventaris, vandaag: pgDag(nuMs) });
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
// ── wv4887 (Broedstoof idee 49, meetpunt 2): POST /smal/plattegrond — Socev leest de plattegrond mee ─────────────────────────────────
// WAAROM. Socev kon "waar staat pc TG-05", "wie zit er dinsdag in SK-4" en "welke pc's moeten nog vervangen" niet beantwoorden: de data staat
// in PLATTEGROND_DIR (alleen claude) en het rooster in de databank (Socev kan /app/sb-sql niet). HOE. Socev-sleutel of API_SECRET (smalRoute),
// grens SMAL_GRENS.plattegrond. ALLEEN LEZEN: er is geen opdracht die schrijft; elke andere opdracht = 400. Opdrachten:
//   locaties | kamers {zoek?} | kamer {kamer} | pc {pc} | pcs {status?} | rooster {dag?: vandaag|morgen|jjjj-mm-dd, week?: true, kamer?}
// Elk antwoord noemt de link naar Apps › Plattegrond; wijzigen doet David daar.
const PG_LINK = 'https://app.socev.dev/?app=plattegrond';
const PG_NOOT_PC = 'code = het nummer op de plattegrond; inventaris_id = het ID uit de pc-inventaris van 7-11-2026. Die wijken vaak af: staat er botsing, dan heeft David nog niet gekozen welke geldt (dat doet hij in de app); kies niet zelf en noem beide nummers.';
const PG_NOOT_ROOSTER = 'Een arts hoort bij een kamer via de initialen die op de plattegrond bij die kamer staan. Staan ze er niet, dan is de kamer onbekend: niet raden.';
async function plattegrondSmal(d, nuMs) {
  if (!PG) return { status: 404, j: { ok: false, fout: 'plattegrond.js zit niet in deze release' } };
  const opdracht = String(d && d.opdracht || 'kamers');
  if (!/^(locaties|kamers|kamer|pc|pcs|rooster)$/.test(opdracht)) return { status: 400, j: { ok: false, fout: 'onbekende opdracht (alleen lezen: locaties, kamers, kamer, pc, pcs, rooster)' } };
  const locs = PG.locaties(PLATTEGROND_DIR);
  if (opdracht === 'locaties') return { status: 200, j: { ok: true, opdracht, locaties: locs, link: PG_LINK } };
  const loc = d && d.locatie != null ? String(d.locatie) : PG_STANDAARD;
  if (!PG.LOC.test(loc)) return { status: 400, j: { ok: false, fout: 'locatie ongeldig' } };
  const doc = PG.lees(PLATTEGROND_DIR, loc);
  if (!doc) return { status: 404, j: { ok: false, fout: 'onbekende locatie', locaties: locs } };
  let inv = null;
  try { inv = PG.inventarisLees(PLATTEGROND_DIR, loc); } catch (e) { logError('plattegrond-inventaris', e); }
  const kop = { ok: true, opdracht, locatie: { id: loc, naam: (doc.locatie && doc.locatie.naam) || loc }, rev: doc.rev, bijgewerkt: doc.bijgewerkt || null, link: PG_LINK };
  const zoek = (v) => String(v == null ? '' : v).slice(0, 80);
  if (opdracht === 'kamers') {
    const z = zoek(d.zoek);
    const lijst = z ? PG.kamerVind(doc, z) : (doc.kamers || []);
    return { status: 200, j: Object.assign(kop, { zoek: z || undefined, kamers: lijst.map((k) => PG.kamerKort(doc, k)) }) };
  }
  if (opdracht === 'kamer') {
    const z = zoek(d.kamer || d.zoek);
    if (!z) return { status: 400, j: { ok: false, fout: 'kamer ontbreekt (naam, code zoals SK-4, of initialen)' } };
    return { status: 200, j: Object.assign(kop, { zoek: z, kamers: PG.kamerVind(doc, z).map((k) => PG.kamerKort(doc, k)) }) };
  }
  if (opdracht === 'pc') {
    const z = zoek(d.pc || d.zoek);
    if (!z) return { status: 400, j: { ok: false, fout: 'pc ontbreekt (code zoals TG-05, of een stuk van de werkplek)' } };
    return { status: 200, j: Object.assign(kop, { zoek: z, pcs: PG.pcVind(doc, z, inv).map((p) => PG.pcKort(doc, p, inv)), noot: PG_NOOT_PC }) };
  }
  if (opdracht === 'pcs') {
    const st = zoek(d.status).toLowerCase().trim();
    const alle = doc.pcs || [];
    const per = {};
    alle.forEach((p) => { const s = p.status || '(geen)'; per[s] = (per[s] || 0) + 1; });
    const lijst = st ? alle.filter((p) => String(p.status || '').toLowerCase() === st) : alle;
    return { status: 200, j: Object.assign(kop, { status: st || undefined, telling: per, pcs: lijst.map((p) => PG.pcKort(doc, p, inv)), noot: PG_NOOT_PC }) };
  }
  // rooster
  const vandaag = pgDag(nuMs);
  const dagIn = String(d.dag == null ? 'vandaag' : d.dag).toLowerCase().trim();
  const dag = dagIn === 'vandaag' ? vandaag : dagIn === 'morgen' ? pgDagPlus(vandaag, 1) : dagIn;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dag) || isNaN(Date.parse(dag + 'T00:00:00Z')) || new Date(dag + 'T00:00:00Z').toISOString().slice(0, 10) !== dag) return { status: 400, j: { ok: false, fout: 'dag: vandaag, morgen of jjjj-mm-dd' } };
  const verschil = Math.round((Date.parse(dag + 'T00:00:00Z') - Date.parse(vandaag + 'T00:00:00Z')) / 86400000);
  if (verschil < -31 || verschil > 90) return { status: 400, j: { ok: false, fout: 'dag: hooguit 31 dagen terug of 90 dagen vooruit' } };
  let kamerFilter = null;
  if (d.kamer) {
    const kv = PG.kamerVind(doc, zoek(d.kamer));
    if (!kv.length) return { status: 404, j: Object.assign(kop, { ok: false, fout: 'geen kamer gevonden bij "' + zoek(d.kamer) + '"', kamers: (doc.kamers || []).map((k) => ({ id: k.id, naam: k.naam, code: k.sub || '' })) }) };
    kamerFilter = new Set(kv.map((k) => k.id));
  }
  const r = await pgRooster(doc, nuMs, dag, d.week === true || d.week === 'ja' ? 7 : 1);
  const dagen = r.dagen.map((x) => {
    let artsen = x.artsen.map((a) => ({ titel: a.titel, initialen: a.init, kamers: a.kamers.map((id) => PG.kamerRef(doc, id)).filter(Boolean) }));
    if (kamerFilter) artsen = artsen.filter((a) => a.kamers.some((k) => kamerFilter.has(k.id)));
    return { datum: x.datum, weekdag: new Date(x.datum + 'T12:00:00Z').toLocaleDateString('nl-NL', { weekday: 'long', timeZone: 'UTC' }), artsen };
  });
  const uit = Object.assign(kop, { dagen, rooster_bijgewerkt: r.feed || null, noot: PG_NOOT_ROOSTER });
  if (kamerFilter) uit.kamers = (doc.kamers || []).filter((k) => kamerFilter.has(k.id)).map((k) => PG.kamerKort(doc, k));
  if (r.fout) uit.fout = r.fout;
  if (r.geen) uit.fout = 'deze locatie heeft geen gekoppeld artsenrooster';
  return { status: 200, j: uit };
}
// ── einde OVIS Plattegrond ──
  return { appPlattegrond, plattegrondSmal };
};
