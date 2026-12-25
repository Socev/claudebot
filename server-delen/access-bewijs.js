'use strict';
// server-delen/access-bewijs.js — uit server.js geknipt (regels 6194–6357 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_MAX_BODY, APP_SESSIE_MS, APP_SESSIE_REIST_MAX_MS, APP_SESSIE_VAST_MS, APP_SESSIE_VAST_STIL_MS, APP_VERS_MS, appGelijk, appSha, appStaat, crypto } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appSessiesBewaar
// ── Access-bewijs (RS256 tegen de certs van het teamdomein) ──
// Eén gedeelde ophaalpoging tegelijk (Fable-review 7-10 #5). De Date-kop van het antwoord meet de podklok: loopt die
// meer dan 2 minuten mis, dan falen alle Access-bewijzen (exp/nbf) en staat dat in /health.app (#12).
function appCerts(cfg, kid) {
  const nu = Date.now();
  const c = appStaat.certs;
  if (c && c.team === cfg.team && nu < c.tot && (c.keys.some(function (k) { return k.kid === kid; }) || nu - c.op < 60000)) return Promise.resolve(c.keys);
  if (appStaat.certsBezig) return appStaat.certsBezig;
  if (nu - appStaat.certsFout < 10000) return Promise.reject(new Error('certs kort geleden mislukt'));
  appStaat.certsBezig = (async function () {
    try {
      const r = await fetch(cfg.team + '/cdn-cgi/access/certs', { signal: AbortSignal.timeout(8000) });
      const datum = Date.parse(r.headers && typeof r.headers.get === 'function' ? (r.headers.get('date') || '') : '');
      if (!isNaN(datum)) appStaat.klok = { afwijking_ms: Date.now() - datum, op: Date.now() };
      if (!r.ok) throw new Error('certs HTTP ' + r.status);
      const j = await r.json();
      const keys = Array.isArray(j && j.keys) ? j.keys : [];
      appStaat.certs = { team: cfg.team, keys: keys, op: Date.now(), tot: Date.now() + 10 * 60 * 1000 };
      return keys;
    } catch (e) { appStaat.certsFout = Date.now(); throw e; }
    finally { appStaat.certsBezig = null; }
  })();
  return appStaat.certsBezig;
}
function appB64Json(s) { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); }
async function appAccessOk(req, cfg) {
  if (!cfg.aud || !cfg.clientId) return 'config';
  const token = String(req.headers['cf-access-jwt-assertion'] || '');
  const d = token.split('.');
  if (d.length !== 3) return 'geen bewijs';
  let kop, inh;
  try { kop = appB64Json(d[0]); inh = appB64Json(d[1]); } catch (e) { return 'vorm'; }
  if (kop.alg !== 'RS256' || typeof kop.kid !== 'string') return 'alg';
  let keys;
  try { keys = await appCerts(cfg, kop.kid); } catch (e) { return 'certs'; }
  const jwk = keys.find(function (k) { return k.kid === kop.kid; });
  if (!jwk) return 'onbekende sleutel';
  let geldig = false;
  try {
    const sleutel = crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
    geldig = crypto.verify('RSA-SHA256', Buffer.from(d[0] + '.' + d[1]), sleutel, Buffer.from(d[2], 'base64url'));
  } catch (e) { return 'handtekening'; }
  if (!geldig) return 'handtekening';
  const nu = Math.floor(Date.now() / 1000);
  if (typeof inh.exp !== 'number' || inh.exp + 60 < nu) return 'verlopen';
  if (typeof inh.nbf === 'number' && inh.nbf - 60 > nu) return 'nog niet geldig';
  if (inh.iss !== cfg.team) return 'iss';
  if ((Array.isArray(inh.aud) ? inh.aud : [inh.aud]).indexOf(cfg.aud) < 0) return 'aud';
  // Alleen het servicetoken van de app-Functions; een gebruikersidentiteit (e-mail) hoort hier niet.
  if (typeof inh.common_name !== 'string' || !appGelijk(inh.common_name, cfg.clientId)) return 'servicetoken';
  return null;
}

function appBody(req, cb, max) {
  max = max || APP_MAX_BODY;   // wv1854: Download als… (POST /app/omzet) neemt een grotere tekst aan (APP_OMZET_MAX_BODY)
  if (req.method !== 'POST') return cb(null, {}, '-');
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') { req.resume(); return cb('soort'); }
  const delen = []; let n = 0, klaar = false;
  req.on('data', function (c) {
    if (klaar) return;
    n += c.length;
    if (n > max) { klaar = true; delen.length = 0; req.destroy(); return cb('groot'); }
    delen.push(c);
  });
  req.on('error', function () { if (!klaar) { klaar = true; cb('lezen'); } });
  req.on('end', function () {
    if (klaar) return; klaar = true;
    const buf = Buffer.concat(delen);
    let d = null; try { d = JSON.parse(buf.toString('utf8') || '{}'); } catch (e) {}
    if (!d || typeof d !== 'object' || Array.isArray(d)) return cb('json');
    cb(null, d, crypto.createHash('sha256').update(buf).digest('base64url'));   // wv316: de app tekent precies deze bytes
  });
}

// Apparaatcookie "<id>.<geheim>"; het register kent alleen sha256(geheim).
function appApparaat(req, reg) {
  const c = String(req.headers['x-app-apparaat'] || '');
  const m = /^([a-f0-9]{16})\.([a-f0-9]{64})$/.exec(c);
  if (!m) return null;
  const a = reg.apparaten.find(function (x) { return x.id === m[1]; });
  if (!a || !a.actief || !a.cookie_hash || !appGelijk(appSha(m[2]), a.cookie_hash)) return null;
  return a;
}
// Alleen schrijvende, door David gestarte routes schuiven de sessie op (glijd = true); lezen en pollen niet, anders
// houdt een open app de sessie tot de harde grens in leven en werkt de stilte-time-out niet (Fable-review 7-10 #1).
function appGlijd(s, apparaat) {
  const oud = s.tot;
  s.tot = appSessieTot(s.start, apparaat, Date.now());
  if (s.tot !== oud) appStaat.sessiesVuil = true;   // wv231: verlenging gaat met de minuuttik naar schijf, niet per verzoek
}
// Einde van het dagdeel (00–06, 06–12, 12–18, 18–24 Europe/Amsterdam) waarin t valt. De zomertijdwissel (02–03 u) valt
// nooit op een grens, dus de grens is altijd een bestaand, eenduidig lokaal uur.
function appDagdeelEinde(t) {
  const d = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(t)).forEach(function (p) { d[p.type] = Number(p.value); });
  const lokaal = Date.UTC(d.year, d.month - 1, d.day, (Math.floor(d.hour / 6) + 1) * 6);   // uur 24 = volgende dag 00:00
  let utc = lokaal - 2 * 3600000;
  for (let i = 0; i < 2; i++) {   // verschuiving van Amsterdam op dat moment (1 of 2 u)
    const q = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(utc)).forEach(function (p) { q[p.type] = Number(p.value); });
    utc = lokaal - (Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - utc);
  }
  return utc;
}
// wv4738 (systeemreview K1, David Ja 9-12-2026: "ontgrendelen op mijn eigen apparaten hooguit één keer per dag"): een vingerafdruk opent de
// sessie tot middernacht (Europe/Amsterdam) van die dag, meereizend én vaste plek; wie bezig is glijdt hooguit 30 min (vast 5 min) over
// middernacht. Geen 6-uursgrens en geen 60-min stiltegrens meer. Handelingen blijven per keer een verse vingerafdruk vragen (vers_tot,
// APP_VERS_MS), nieuwe apparaten blijven langs de Pixel. Codex-review ZOU 1: een kalenderdag kan 25 u duren (wintertijd), dus de grens is de
// echte volgende middernacht, niet start + 24 u. false = het oude dagdeelgedrag (terugrol).
const APP_SESSIE_DAG = true;
const APP_SESSIE_DAG_MAX_MS = 25 * 60 * 60 * 1000 + APP_SESSIE_MS;   // bovengrens bij het laden na een herstart (langste dag + glijden)
function appDagEinde(t) {
  const d = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(t)).forEach(function (p) { d[p.type] = Number(p.value); });
  const lokaal = Date.UTC(d.year, d.month - 1, d.day + 1, 0);   // volgende dag 00:00 lokaal (Date.UTC rolt de maand zelf door)
  let utc = lokaal - 2 * 3600000;
  for (let i = 0; i < 2; i++) {   // verschuiving van Amsterdam op dat moment (1 of 2 u); middernacht is nooit een wisseluur
    const q = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(utc)).forEach(function (p) { q[p.type] = Number(p.value); });
    utc = lokaal - (Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - utc);
  }
  return utc;
}
function appSessieTot(start, apparaat, nu) {
  if (APP_SESSIE_DAG) {
    const einde = appDagEinde(start), glijd = apparaat.soort === 'vast' ? APP_SESSIE_VAST_MS : APP_SESSIE_MS;
    return Math.min(einde + glijd, Math.max(einde, nu + glijd));
  }
  // Minder dan 30 min van het dagdeel over (23:50): dan telt het volgende dagdeel mee, anders twee keer vragen in een half uur
  // (Fable-review wv205 K2); de 6 u blijft de grens.
  let einde = appDagdeelEinde(start);
  if (einde - start < APP_SESSIE_MS) einde = appDagdeelEinde(einde);
  if (apparaat.soort === 'vast') return Math.min(start + APP_SESSIE_REIST_MAX_MS, Math.max(einde, nu + APP_SESSIE_VAST_MS), nu + APP_SESSIE_VAST_STIL_MS);
  return Math.min(start + APP_SESSIE_REIST_MAX_MS, Math.max(einde, nu + APP_SESSIE_MS));
}
function appSessie(req, apparaat, glijd) {
  const c = String(req.headers['x-app-sessie'] || '');
  if (!/^[a-f0-9]{64}$/.test(c)) return null;
  const h = appSha(c), s = appStaat.sessies[h];
  if (!s) return null;
  const nu = Date.now();
  if (nu > s.tot || !apparaat || s.apparaat !== apparaat.id) { if (nu > s.tot) { delete appStaat.sessies[h]; S.appSessiesBewaar(); } return null; }
  if (glijd) appGlijd(s, apparaat);
  return s;
}
function appNieuweSessie(apparaat, credentialId, sleutel) {
  // één sessie per apparaat: een nieuwe vingerafdruk vervangt de vorige
  Object.keys(appStaat.sessies).forEach(function (h) { if (appStaat.sessies[h].apparaat === apparaat.id) delete appStaat.sessies[h]; });
  const id = crypto.randomBytes(32).toString('hex'), nu = Date.now();
  // credential: met welke passkey deze sessie geopend is (goedkeuren eist die van het apparaat zelf)
  appStaat.sessies[appSha(id)] = { apparaat: apparaat.id, credential: String(credentialId || ''), start: nu, vers_tot: nu + APP_VERS_MS,
    tot: appSessieTot(nu, apparaat, nu), binding: sleutel ? { x: sleutel.x, y: sleutel.y } : null };   // wv316: publieke apparaatsleutel (§ 4.4f)
  S.appSessiesBewaar();
  return { w: id, s: Math.floor((APP_SESSIE_DAG ? APP_SESSIE_DAG_MAX_MS : APP_SESSIE_REIST_MAX_MS) / 1000) };   // wv4738: cookie tot na middernacht
}
// wv5100: sleutel voor het plaatselijke schermbeeld in de browser (App.tsx/kopie.ts): na een weggegooid tabblad staat het scherm er meteen weer.
// Hij komt uit het sessiecookie (httpOnly, script ziet het niet) en gaat alleen mee aan wie nu een geldige sessie heeft: zonder sessie (slot,
// uitloggen, na middernacht, ingetrokken) is een bewaard beeld niet meer te openen. Een nieuwe vingerafdruk geeft een nieuwe sleutel.
function appKopieSleutel(cookie) {
  const c = String(cookie || '');
  return /^[a-f0-9]{64}$/.test(c) ? crypto.createHmac('sha256', Buffer.from(c, 'hex')).update('ovis-schermbeeld-v1').digest('base64') : null;
}
function appSessiesWeg(apparaatId) {
  Object.keys(appStaat.sessies).forEach(function (h) { if (appStaat.sessies[h].apparaat === apparaatId) delete appStaat.sessies[h]; });
  S.appSessiesBewaar();
}
  return { APP_SESSIE_DAG, APP_SESSIE_DAG_MAX_MS, appAccessOk, appApparaat, appBody, appCerts, appGlijd, appKopieSleutel, appNieuweSessie, appSessie, appSessieTot, appSessiesWeg };
};
