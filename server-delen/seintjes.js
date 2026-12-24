'use strict';
// server-delen/seintjes.js — uit server.js geknipt (regels 17148–17204 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PUSH, APP_PUSH_HOSTS, appConfig, appLeesStreng, appSbRpc, appSchrijfJson, appStaat, crypto, logError, path } = S;
// ── seintjes (web-push zonder inhoud) ──
function appPushLees() {
  const p = appLeesStreng(APP_PUSH, { versie: 1, apparaten: {} });
  if (!p.apparaten || typeof p.apparaten !== 'object') throw new Error('kapot: push.json');
  return p;
}
// Lezen, wijzigen, schrijven in één synchrone stap (geen await ertussen: geen verloren wijziging).
function appPushWijzig(fn) { const p = appPushLees(); const uit = fn(p); appSchrijfJson(APP_PUSH, p); return uit; }
function appPushEndpointOk(ep) {
  if (typeof ep !== 'string' || ep.length > 1024 || /[\s\u0000-\u001f]/.test(ep)) return false;
  let u;
  try { u = new URL(ep); } catch (e) { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && u.port === '' && !u.hash && ep.indexOf('#') < 0 && APP_PUSH_HOSTS.some(function (re) { return re.test(u.hostname); });
}
async function appVapid() {
  const c = appStaat.vapid;
  if (c && c.key) return c;
  if (c && c.fout && Date.now() - c.op < 10 * 60000) return null;   // niet bij elk verzoek de kluis opnieuw vragen
  try {
    const w = await appSbRpc('sb_app_vapid_lezen', {});
    if (typeof w !== 'string' || !/^[A-Za-z0-9_-]{100,400}$/.test(w)) throw new Error('geen sleutel in de kluis');
    const key = crypto.createPrivateKey({ key: Buffer.from(w, 'base64url'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ec' || (key.asymmetricKeyDetails || {}).namedCurve !== 'prime256v1') throw new Error('geen P-256-sleutel');
    const jwk = crypto.createPublicKey(key).export({ format: 'jwk' });
    const publiek = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
    appStaat.vapid = { key: key, publiek: publiek, op: Date.now() };
    return appStaat.vapid;
  } catch (e) {
    logError('app-vapid', { name: 'vapid', code: String(e && e.message || e).replace(/[^a-z0-9 -]/gi, '').slice(0, 60) });
    appStaat.vapid = { fout: String(e && e.message || e).slice(0, 80), op: Date.now() };
    return null;
  }
}
function appVapidJwt(v, aud) {
  const k = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const i = Buffer.from(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: appConfig().herkomst })).toString('base64url');
  return k + '.' + i + '.' + crypto.sign('sha256', Buffer.from(k + '.' + i), { key: v.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}
// wv4121 (nr 316 = 3C16, David Ja 25-11): welk soort seintje (vraag, antwoord, machinekamer, storing) per apparaat. Sinds wv5086 in push.json
// (veld seintje bij het apparaat) in plaats van alleen in het geheugen: na een herstart weet de pod nog wat er op de telefoon staat (geen lege
// zin meer) en kan hij het opruimen. Ontbreekt seintje-soort.js, dan gewoon zonder soort.
let SEINTJE_SOORT_MOD;
function SS() {
  if (SEINTJE_SOORT_MOD === undefined) { try { SEINTJE_SOORT_MOD = require(path.join(__dirname, 'seintje-soort.js')); } catch (e) { logError('seintje-soort', e); SEINTJE_SOORT_MOD = null; } }
  return SEINTJE_SOORT_MOD;
}
function appSeintjeSoortNoteer(id, soort, info) {
  const m = SS();
  if (!m || !m.geldig(soort)) return;
  let n = 0;
  try { appPushWijzig(function (p) { const x = p.apparaten[id]; if (x) { x.seintje = m.noteer(x.seintje, soort, Date.now(), info || undefined); n = x.seintje.n; } }); }   // wv4740: info = { ow, later }; wv5086: + items
  catch (e) { logError('seintje-soort', e); }
  return n;   // het volgnummer van deze verzending
}
// wv5086: de pushdienst weigerde het: dit seintje staat niet op de telefoon
function appSeintjeSoortTerug(id, soort, n) {
  const m = SS();
  if (!m || !n) return;
  try { appPushWijzig(function (p) { const x = p.apparaten[id]; if (x && x.seintje) m.terug(x.seintje, soort, n); }); } catch (e) { logError('seintje-soort', e); }
}
function appSeintjeSoortHaal(id, toestand) {
  const m = SS();
  if (!m) return null;
  return appPushWijzig(function (p) {
    const x = p.apparaten[id];
    if (!x || !x.seintje) return null;
    const h = m.haal(x.seintje, Date.now(), toestand);
    // een Later-token van vóór een herstart kent de pod niet meer: dan geen Later-knop
    const lt = appStaat.seintjeLater || {};
    if (h.later) { Object.keys(h.later).forEach(function (s) { if (!Object.hasOwn(lt, h.later[s])) delete h.later[s]; }); if (!Object.keys(h.later).length) delete h.later; }
    return h;
  });
}
  return { SS, appPushEndpointOk, appPushLees, appPushWijzig, appSeintjeSoortHaal, appSeintjeSoortNoteer, appSeintjeSoortTerug, appVapid, appVapidJwt };
};
