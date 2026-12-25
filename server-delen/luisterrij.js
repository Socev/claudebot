'use strict';
// server-delen/luisterrij.js — uit server.js geknipt (regels 18390–18473 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_ECHT, APP_UIT, APP_VOORLEES_TEKST_MAX, appAanvraagGeldig, appBindingInfo, appConfig, appGoedkeurder, appHerstelUit, appKoppelOpen, appLeesStreng, appOmlijsting, appPoortGeheim, appPushInfo, appRegister, appSchrijfJson, appSpreektekst, appStaat, appStuur, appTeller, appVoorleesDelen, appWebauthn, appWeiger, berichtInfo, crypto, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telInfo
// ── wv4127 (besluitenpagina nr 179 = 2C79, David Ja 25-11-2026 21:59): de luisterrij ──
// POST /app/luisterrij { tekst }: "Zet in luisterrij" naast Voorlezen. De pod bewaart de tekst (APP_DATA/luisterrij/<id>.json, 0600,
// APP_LUISTER_DAGEN dagen, hooguit APP_LUISTER_MAX stukken) en geeft {id, delen, titel}; de muziekspeler van de app houdt alleen die
// verwijzing (review ontwerp MOET 1: geen volledige teksten in localStorage) en speelt het stuk deel voor deel via POST /app/voorlees
// { stuk, deel }. Bewaren kost geen stemaanroep; elk afgespeeld deel kost er één, met dezelfde grenzen als Voorlezen.
const APP_LUISTER_DIR = path.join(APP_DATA, 'luisterrij');
const APP_LUISTER_DAGEN = 7;
const APP_LUISTER_MAX = 200;
const APP_LUISTER_PER_UUR = 60;
const APP_LUISTER_ID = /^[a-f0-9]{16}$/;
appStaat.tellers.luisterrij = [];
function appLuisterLees(id) {
  if (typeof id !== 'string' || !APP_LUISTER_ID.test(id)) return null;
  let j;
  try { j = appLeesStreng(path.join(APP_LUISTER_DIR, id + '.json'), null); } catch (e) { logError('app-luisterrij', e); return null; }
  if (!j || j.v !== 1 || typeof j.tekst !== 'string' || !j.tekst.trim() || !Number.isFinite(j.t)) return null;
  if (Date.now() - j.t > APP_LUISTER_DAGEN * 86400000) return null;
  return j;
}
function appLuisterOpruimen() {
  let namen = [];
  try { namen = fs.readdirSync(APP_LUISTER_DIR); } catch (e) { return; }
  const grens = Date.now() - APP_LUISTER_DAGEN * 86400000;
  const st = [];
  namen.forEach(function (n) {
    const f = path.join(APP_LUISTER_DIR, n);
    let m = 0;
    try { m = fs.statSync(f).mtimeMs; } catch (e) { return; }
    if (!/^[a-f0-9]{16}\.json$/.test(n)) { if (/\.nieuw\./.test(n) && m < Date.now() - 3600000) try { fs.unlinkSync(f); } catch (e) { /* */ } return; }
    st.push({ f: f, m: m });
  });
  st.sort(function (x, y) { return y.m - x.m; });
  st.forEach(function (x, i) { if (x.m < grens || i >= APP_LUISTER_MAX) try { fs.unlinkSync(x.f); } catch (e) { logError('app-luisterrij', e); } });
}
// review diff MOET 1: ook opruimen zonder nieuw stuk (na de start en elk uur), zodat geen tekst langer dan APP_LUISTER_DAGEN blijft staan
setTimeout(function () { try { appLuisterOpruimen(); } catch (e) { logError('app-luisterrij', e); } }, 60000).unref();
setInterval(function () { try { appLuisterOpruimen(); } catch (e) { logError('app-luisterrij', e); } }, 3600000).unref();
// titel voor Hierna: de eerste regel van de spreektekst, kort
function appLuisterTitel(spreek) {
  const r = (String(spreek || '').split('\n').find(function (x) { return x.trim(); }) || '').trim().replace(/[.:;,]$/, '');
  return r.length > 60 ? r.slice(0, 57).replace(/\s+\S*$/, '') + '…' : r || 'Voorgelezen stuk';
}
function appLuisterrij(req, res, a, d) {
  if (typeof d.tekst !== 'string' || !d.tekst.trim()) return appWeiger(res, 400, 'geen tekst', 'luisterrij leeg');
  if (d.tekst.length > APP_VOORLEES_TEKST_MAX) return appWeiger(res, 413, 'te lang om voor te lezen (max ' + APP_VOORLEES_TEKST_MAX + ' tekens)', 'luisterrij te lang');
  const spreek = appSpreektekst(d.tekst);
  const delen = appVoorleesDelen(spreek);
  if (!delen.length) return appWeiger(res, 422, 'hier staat niets in om voor te lezen', 'luisterrij niets');
  if (!appTeller('luisterrij', APP_LUISTER_PER_UUR, 3600000)) return appWeiger(res, 429, 'te veel stukken in de luisterrij gezet dit uur', 'grens luisterrij');
  const id = crypto.createHash('sha256').update('wv4127\n' + d.tekst).digest('hex').slice(0, 16);
  try {
    appSchrijfJson(path.join(APP_LUISTER_DIR, id + '.json'), { v: 1, t: Date.now(), tekst: d.tekst });   // dezelfde tekst opnieuw = zelfde id, 7 dagen vanaf nu
    appLuisterOpruimen();
  } catch (e) {
    logError('app-luisterrij', e);
    return appWeiger(res, 503, 'bewaren lukte niet', 'luisterrij schrijven');
  }
  res._app.reden = 'luisterrij ' + delen.length + ' delen (' + d.tekst.length + ' tekens)';
  appStuur(res, 200, { ok: true, id: id, delen: delen.length, titel: appLuisterTitel(spreek) });
}

function appInfo() {
  let reg;
  try { reg = appRegister(); } catch (e) { return { echt: APP_ECHT, data: APP_DATA, register: 'kapot', uit: fs.existsSync(APP_UIT) }; }
  const k = appStaat.klok;
  const afw = k ? Math.round(k.afwijking_ms / 1000) : null;
  return { echt: APP_ECHT, data: APP_DATA,   // wv318: valt dit op false of een /tmp-pad, dan draait productie in een wegwerpmap
    uit: fs.existsSync(APP_UIT), ingericht: !!(appPoortGeheim() && appConfig().aud && appConfig().clientId),
    apparaten: reg.apparaten.filter(function (a) { return a.actief; }).length, koppelen_open: appKoppelOpen(reg),
    goedkeurder: (appGoedkeurder(reg) || {}).naam || null,
    aanvraag_open: !!appAanvraagGeldig(), sessies: Object.keys(appStaat.sessies).length,
    beurten_lopend: Object.keys(jobs).filter(function (id) { return jobs[id].app && (jobs[id].status === 'pending' || jobs[id].status === 'running'); }).length,
    omlijsting: !!appOmlijsting(),
    tel: S.telInfo(),   // wv264
    binding: appBindingInfo(),   // wv316: modus, bron, telling vandaag (geen apparaat-ids)
    bestanden_mb: Math.round((appStaat.bestandenTotaal || 0) / 1048576), invoer_mb: Math.round((appStaat.invoerTotaal || 0) / 1048576),
    passkey_bibliotheek: appWebauthn() ? appStaat.webauthnBron : 'ontbreekt',
    seintjes: typeof appPushInfo === 'function' ? appPushInfo() : { aan: false },   // wv4735: deel niet geladen → /health blijft
    berichten: berichtInfo(),   // wv263
    herstel: (function () { const h = appHerstelUit(reg); return { bestaat: h.bestaat, bevestigd: h.bevestigd, vervalt: h.vervalt }; })(),
    // podklok tegen de Date-kop van de Access-certs (Fable-review 7-10 #12); > 2 min = alle Access-bewijzen falen
    klok_afwijking_s: afw, klok_gemeten: k ? new Date(k.op).toISOString() : null,
    klok_waarschuwing: afw !== null && Math.abs(afw) > 120 ? 'podklok wijkt ' + afw + ' s af; Access-bewijzen falen dan (exp/nbf)' : null };
}
  return { APP_LUISTER_DAGEN, appInfo, appLuisterLees, appLuisterrij };
};
