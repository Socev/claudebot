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
// wv4121 (nr 316 = 3C16, David Ja 25-11): welk soort seintje (vraag, antwoord, machinekamer, storing) per apparaat; alleen in het
// geheugen (een herstart = de zin van vroeger, restrisico). Ontbreekt seintje-soort.js, dan gewoon zonder soort.
let SEINTJE_SOORT_MOD;
function SS() {
  if (SEINTJE_SOORT_MOD === undefined) { try { SEINTJE_SOORT_MOD = require(path.join(__dirname, 'seintje-soort.js')); } catch (e) { logError('seintje-soort', e); SEINTJE_SOORT_MOD = null; } }
  return SEINTJE_SOORT_MOD;
}
function appSeintjeSoortNoteer(id, soort, info) {
  const m = SS();
  if (!m || !m.geldig(soort)) return;
  const st = appStaat.seintjeSoort || (appStaat.seintjeSoort = {});
  st[id] = m.noteer(st[id], soort, Date.now(), info || undefined);   // wv4740: info = { ow, later }
}
function appSeintjeSoortHaal(id) {
  const m = SS();
  const st = appStaat.seintjeSoort || {};
  if (!m || !st[id]) return null;
  return m.haal(st[id], Date.now());
}
  return { SS, appPushEndpointOk, appPushLees, appPushWijzig, appSeintjeSoortHaal, appSeintjeSoortNoteer, appVapid, appVapidJwt };
};
