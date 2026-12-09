'use strict';
// server-delen/sessies-over-herstart.js — uit server.js geknipt (regels 6358–6421 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_SESSIES, APP_SESSIE_DAG, APP_SESSIE_DAG_MAX_MS, APP_SESSIE_REIST_MAX_MS, APP_UIT, appGelijk, appLeesStreng, appRegister, appSchrijfJson, appStaat, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appSleutelLees
// ── Sessies over een herstart (wv231, David 8-10 20:59; bouwplan § 4.4e) ──
// Elke uitrol of crash wiste het geheugen en kostte op elk apparaat een vingerafdruk (8-10: 11 uitrollen). Op schijf staat
// per sessie alleen sha256(token) + apparaat-id, passkey-id, start en tot; het token zelf nooit, dus het bestand lezen geeft
// geen toegang (het apparaatcookie is daarnaast nodig). vers_tot gaat niet mee: na een herstart vraagt elke gevoelige
// handeling (§ 4.4d) weer een verse vingerafdruk. Geschreven na elke nieuwe, vervallen of weggehaalde sessie; een verlenging
// (glijden) met de minuuttik, dus een herstart kost hooguit een minuut verlenging (te kort, nooit te lang).
// Lukt schrijven niet, dan gaat het bestand weg (dicht): een uitgelogde of ingetrokken sessie mag na een herstart niet terugkomen.
function appSessiesBewaar() {
  appStaat.sessiesVuil = false;
  const nu = Date.now(), uit = {};
  Object.keys(appStaat.sessies).forEach(function (h) {
    const s = appStaat.sessies[h];
    if (nu <= s.tot) uit[h] = { apparaat: s.apparaat, credential: s.credential, start: s.start, tot: s.tot, binding: s.binding || null };   // wv316: publieke sleutel, geen geheim
  });
  try { appSchrijfJson(APP_SESSIES, { versie: 1, sessies: uit }); }
  catch (e) {
    logError('app-sessies', e);
    // weghalen; lukt ook dat niet (map niet schrijfbaar), dan leegmaken: een leeg bestand is bij laden kapot = dicht (Fable wv231)
    try { fs.unlinkSync(APP_SESSIES); } catch (e2) {
      if (e2 && e2.code === 'ENOENT') return;
      try { fs.truncateSync(APP_SESSIES, 0); } catch (e3) { logError('app-sessies-weg', e3); }
    }
  }
}
// Bij opstart: alleen sessies die nog lopen, van een actief apparaat in het register, met diens eigen passkey, en nooit
// langer dan de grens van de soort (sinds wv488 voor beide soorten 6 u vanaf de vingerafdruk). Kapot, onleesbaar, register kapot of
// app-uit = geen sessies en het bestand weg (dicht). Geeft het aantal herstelde sessies terug.
function appSessiesLaad() {
  appStaat.sessies = {};
  let j, reg;
  try {   // half geschreven tijdelijke bestanden van een gestopt proces (appSchrijfJson) weg
    fs.readdirSync(APP_DATA).forEach(function (n) { if (/^sessies\.json\.nieuw\.\d+$/.test(n)) { try { fs.unlinkSync(path.join(APP_DATA, n)); } catch (e) {} } });
  } catch (e) {}
  try {
    if (fs.existsSync(APP_UIT)) throw new Error('app-uit');
    j = appLeesStreng(APP_SESSIES, null);
    if (j === null) return { hersteld: 0, vervallen: 0 };
    if (j.versie !== 1 || !j.sessies || typeof j.sessies !== 'object' || Array.isArray(j.sessies)) throw new Error('kapot: sessies.json');
    reg = appRegister();
  } catch (e) {
    const fout = String(e && e.message || e).slice(0, 80);
    try { fs.unlinkSync(APP_SESSIES); } catch (e2) {}
    if (fout === 'app-uit') return { hersteld: 0, vervallen: 0 };   // noodstop: geen sessies, geen storing
    logError('app-sessies-laad', e);
    return { hersteld: 0, vervallen: 0, fout: fout };
  }
  const nu = Date.now(), uit = { hersteld: 0, vervallen: 0 };
  Object.keys(j.sessies).forEach(function (h) {
    const s = j.sessies[h] || {};
    const x = /^[a-f0-9]{64}$/.test(h) && typeof s.apparaat === 'string' && typeof s.credential === 'string' && s.credential
      ? reg.apparaten.find(function (y) { return y && y.id === s.apparaat && y.actief; }) : null;
    // wv488: vaste plek en meereizend dezelfde bovengrens (hooguit 6 u vanaf de vingerafdruk); tot zelf al met de stiltegrens
    const max = !x ? 0 : s.start + (APP_SESSIE_DAG ? APP_SESSIE_DAG_MAX_MS : APP_SESSIE_REIST_MAX_MS);   // wv4738: dagsessie
    if (!x || !x.credential || !appGelijk(s.credential, String(x.credential.id || '')) || !Number.isFinite(s.start) || !Number.isFinite(s.tot) ||
        s.start > nu || s.tot > max || nu > s.tot) { uit.vervallen++; return; }
    // wv316: sleutel ontbreekt = ongebonden sessie van vóór de binding (fase B: één nette heropening); kapotte vorm = vervalt
    let sl = null;
    if (s.binding !== undefined && s.binding !== null) { sl = S.appSleutelLees({ kty: 'EC', crv: 'P-256', x: s.binding && s.binding.x, y: s.binding && s.binding.y }); if (!sl) { uit.vervallen++; return; } }
    appStaat.sessies[h] = { apparaat: s.apparaat, credential: s.credential, start: s.start, vers_tot: 0, tot: s.tot, binding: sl };
    uit.hersteld++;
  });
  if (uit.vervallen) appSessiesBewaar();
  return uit;
}
  return { appSessiesBewaar, appSessiesLaad };
};
