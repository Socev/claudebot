'use strict';
// server-delen/energie.js — uit server.js geknipt (regels 38736–38807 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HOMEY_DIR, HOMEY_POD, TIBBER_DIR, appStaat, appStuur, appTeller, appWeiger, fs, logError, path, rolPrimair, tibberUurDraai, tibberUurScript } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): homeyMod, tibberUurBezig
// ── wv3586 (David 20-11-2026 16:38, Ja 16:48): OVIS Energie — App Energie (Homey-fasemeting + Tibber-uurprijs), alleen lezen ──────────
// WAAROM. Thuis klapt de hoofdzekering (3 × 25 A) bij laden + koken; David wil op zijn telefoon zien hoe vol elke fase nu is, wat de
// laadpaal doet, het dagverloop en de stroomprijs. HOE. GET /app/energie rekent uit HOMEY_DIR (homey.js energieScherm, puur) en leest de
// uurprijzen read-only uit TIBBER_DIR/tibber.sqlite. POST /app/energie/nu = momentopname (homey.js soort 'nu': alleen list_devices, de
// getallen van dongle en laadpaal naar HOMEY_DIR/nu.json), hooguit één per 30 s, alleen als het scherm open is; niet tegelijk met de
// uurronde (bestandsslot + homeyNuBezig). Morgenprijzen: na 13:00 zonder prijzen voor morgen start één extra Tibber-uurronde (≤ 1 per uur).
// Niets schakelt; bouwplan vault 01_Ontwikkeling/OVIS Energie - app (bouwplan 20-11-2026).md.
let energieMorgenPoging = 0;
function energieNlDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
// Uurprijzen (Tibber, totaal per kWh) van vandaag en morgen, read-only. → { vandaag: [{uur, totaal, niveau}], morgen: [...] }
function energiePrijzen(nuMs) {
  const uit = { vandaag: [], morgen: [] };
  const f = path.join(TIBBER_DIR, 'tibber.sqlite');
  if (!fs.existsSync(f)) return uit;
  const dagen = { vandaag: energieNlDag(nuMs), morgen: energieNlDag(nuMs + 86400000) };
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(f, { readOnly: true });
    db.exec('pragma busy_timeout = 3000');
    // review ZOU 1: één woning (die met de jongste prijs); nu staat er één in de tabel (gemeten 20-11)
    const h = db.prepare('select home_id from prijs where totaal is not null order by van desc limit 1').get();
    if (!h) return uit;
    const q = db.prepare('select van, totaal, niveau from prijs where home_id = ? and substr(van, 1, 10) = ? and totaal is not null order by van');
    Object.keys(dagen).forEach(function (k) {
      q.all(h.home_id, dagen[k]).forEach(function (r) {
        const t = Date.parse(r.van);
        if (!isFinite(t) || energieNlDag(t) !== dagen[k] || typeof r.totaal !== 'number') return;
        const uur = new Date(t).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        uit[k].push({ uur: uur, van: r.van, totaal: Math.round(r.totaal * 10000) / 10000, niveau: typeof r.niveau === 'string' ? r.niveau.replace(/[^A-Z_]/g, '').slice(0, 20) : null });
      });
    });
  } catch (e) { logError('energie-prijzen', e); }
  finally { try { if (db) db.close(); } catch (e) {} }
  return uit;
}
// Na 13:00 zonder prijzen voor morgen: één extra Tibber-uurronde op de achtergrond (hooguit één per uur; de ochtendronde is te vroeg)
function energieMorgenMisschien(prijzen, nuMs) {
  try {
    const uur = Number(new Date(nuMs).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
    if (uur < 13 || (prijzen.morgen && prijzen.morgen.length) || nuMs - energieMorgenPoging < 3600000) return false;
    if (typeof tibberUurDraai !== 'function' || S.tibberUurBezig || !rolPrimair() || !fs.existsSync(tibberUurScript())) return false;
    energieMorgenPoging = nuMs;
    tibberUurDraai('energie-app').catch(function (e) { logError('energie-morgen', e); });
    return true;
  } catch (e) { logError('energie-morgen', e); return false; }
}
appStaat.tellers.energie = [];
appStaat.tellers.energie_nu = [];
async function appEnergie(req, res, a, route, d) {
  if (!S.homeyMod || !HOMEY_POD || typeof S.homeyMod.energieScherm !== 'function') return appWeiger(res, 404, 'Energie zit niet in deze versie van de pod', 'energie ontbreekt');
  if (!appTeller('energie', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens energie');
  let meting = null;
  if (route === 'POST /app/energie/nu') {
    if (!appTeller('energie_nu', 150, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 150)', 'grens energie nu');
    const r = await Promise.race([HOMEY_POD.homeyNuDraai(), new Promise(function (ok) { setTimeout(function () { ok({ ok: false, reden: 'traag' }); }, 20000).unref(); })]);
    meting = { ok: r.ok === true, reden: r.reden || null };
  }
  const nuMs = Date.now();
  let body;
  try { body = S.homeyMod.energieScherm(HOMEY_DIR, new Date(nuMs).toISOString()); }
  catch (e) { logError('energie', e); return appWeiger(res, 503, 'Energie kon de meting nu niet lezen; probeer het zo opnieuw', 'energie fout'); }
  body.prijzen = energiePrijzen(nuMs);
  body.prijzen.morgen_gevraagd = energieMorgenMisschien(body.prijzen, nuMs);
  const r = HOMEY_POD.homeyRondeLees();
  body.koppeling = { gekoppeld: fs.existsSync(path.join(HOMEY_DIR, 'gekoppeld.json')), ronde: r ? { tijd: r.eind || null, ok: r.ok === true } : null };
  if (meting) body.meting = meting;
  if (!meting || meting.ok) res._app.stil = true;
  else res._app.reden = 'energie nu ' + String(meting.reden || 'fout').slice(0, 20);
  return appStuur(res, 200, Object.assign({ ok: true }, body));
}
// ── einde OVIS Energie ──
  return { appEnergie };
};
