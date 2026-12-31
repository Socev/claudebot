'use strict';
// server-delen/apparaatsleutel.js — uit server.js geknipt (regels 6423–6611 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, SP_CHAT, appAudit, appLeesJson, appSchrijfJson, appStaat, appStandaard, appStuur, crypto, fs, logError, path, reqPath } = S;
// ── Apparaatsleutel (wv316, bouwplan § 4.4f; Fable-review wv69 § 8c "DPoP-achtige binding") ──
// Waarom: de Function ziet sessie- en apparaatcookie. Wie die oogst (gekaapte Function-code, een log, de tunnel) kon tot het
// einde van het dagdeel (§ 4.4e) als David beurten doen. Nu draagt elke sessie de publieke helft van een niet-exporteerbare
// ECDSA-P256-sleutel die alleen in Davids browser (IndexedDB) leeft, en tekent de app elk verzoek: methode, pad, tijd (podklok),
// nonce, hash van de body (JSON) of van de bestandsinhoud (upload/spraak, kop X-App-Inhoud) en de bestandsnaam. Een geoogste
// kop is één keer en hooguit 2 min bruikbaar, en alleen voor precies dat verzoek.
// De sleutel komt in de sessie via de passkey: de WebAuthn-uitdaging is 16 willekeurige bytes + sha256(RFC 7638-thumbprint)
// van de sleutel, en de app controleert dat vóór de vingerafdruk (een Function die de sleutel verwisselt, valt dan op).
// Modus 'meten' (fase A): controleren en tellen, niets weigeren. 'afdwingen' (fase B): elk verzoek op een sessie zonder geldige
// handtekening krijgt 401 met binding:<reden> (de app vraagt dan netjes de vingerafdruk; de sessie zelf blijft bestaan).
// Bron van de modus: env APP_BINDING_MODUS mag alleen 'meten' forceren (met APP_BINDING_REDEN); anders het bestand
// /opt/data/app-binding.json {modus, reden, door, op} (reden verplicht; naast app-uit, niet in socev-app-data); anders 'meten'.
// Buiten de binding: /tel/* (Tasker, eigen sleutel, geen browser), /bericht en andere API_SECRET-routes, routes zonder sessie.
const APP_BINDING_BESTAND = process.env.APP_BINDING_BESTAND || appStandaard('/opt/data/app-binding.json', 'app-binding.json');
const APP_BINDING_TELLING = path.join(APP_DATA, 'binding-telling.json');   // per dag per apparaat: ok/ontbreekt/fout; geen sleutelmateriaal
const APP_BINDING_STANDAARD = 'meten';
const APP_BINDING_VENSTER_MS = 2 * 60 * 1000;     // |ts - podklok|
const APP_BINDING_NONCE_MS = 5 * 60 * 1000;       // > 2 x venster
const APP_BINDING_NONCE_MAX = 5000;               // 1200 verzoeken per uur halen dit in 5 min nooit
const APP_BINDING_START = Date.now();             // een kop van vóór deze start (nonces weg) is 'klok' (Fable wv316 #9)
const APP_BINDING_KOP_RE = /^v1\.(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{86})$/;
const APP_BINDING_HASH_RE = /^[A-Za-z0-9_-]{43}$/;
appStaat.bindingNonces = new Map();
appStaat.bindingModus = null;
appStaat.bindingTel = null;
appStaat.bindingAuditMin = { minuut: 0, n: {} };

// Publieke sleutel uit een verzoek: alleen EC P-256 met x/y van precies 43 tekens die Node als punt op de kromme aanneemt én
// ongewijzigd terug-exporteert. Geeft {x, y} of null.
function appSleutelLees(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j) || j.kty !== 'EC' || j.crv !== 'P-256') return null;
  const x = String(j.x || ''), y = String(j.y || '');
  if (!APP_BINDING_HASH_RE.test(x) || !APP_BINDING_HASH_RE.test(y)) return null;
  try {
    const t = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: x, y: y }, format: 'jwk' }).export({ format: 'jwk' });
    return t.x === x && t.y === y ? { x: x, y: y } : null;
  } catch (e) { return null; }
}
// RFC 7638: velden crv, kty, x, y in die volgorde, zonder spaties.
function appSleutelThumb(k) { return crypto.createHash('sha256').update('{"crv":"P-256","kty":"EC","x":"' + k.x + '","y":"' + k.y + '"}').digest(); }
// Uitdaging voor koppelen/ontgrendelen: zonder sleutel 32 willekeurige bytes (zoals de bibliotheek), met sleutel 16 + thumbprint.
// wv5435: met vinger (sha256 van een plan voor de werk-pc) staat daartussen sha256('socev-pc-plan-v1\n' + vinger): 80 bytes. Zo tekent zijn apparaat precies dat
// plan, en toetst zijn werk-pc dat zelf (socev_plan.py uitdaging). Zonder apparaatsleutel geen plan.
function appSleutelUitdaging(k, vinger) {
  if (vinger) return Buffer.concat([crypto.randomBytes(16), crypto.createHash('sha256').update('socev-pc-plan-v1\n' + vinger).digest(), appSleutelThumb(k)]);
  return k ? Buffer.concat([crypto.randomBytes(16), appSleutelThumb(k)]) : crypto.randomBytes(32);
}

function appBindingModus() {
  const nu = Date.now(), c = appStaat.bindingModus;
  if (c && nu - c.gelezen < 5000) return c;
  let uit = { modus: APP_BINDING_STANDAARD, bron: 'standaard', reden: null, bestand: 'geen' };
  const em = process.env.APP_BINDING_MODUS, er = String(process.env.APP_BINDING_REDEN || '').trim();
  if (em === 'meten' && er) uit = { modus: 'meten', bron: 'env', reden: er.slice(0, 200), bestand: 'genegeerd' };
  else {
    let t = null;
    try { t = fs.readFileSync(APP_BINDING_BESTAND, 'utf8'); } catch (e) { if (!e || e.code !== 'ENOENT') uit.bestand = 'onleesbaar'; }
    if (t !== null) {
      let j = null; try { j = JSON.parse(t); } catch (e) {}
      const reden = j && typeof j.reden === 'string' ? j.reden.trim() : '';
      if (j && (j.modus === 'meten' || j.modus === 'afdwingen') && reden && reden.length <= 200)
        uit = { modus: j.modus, bron: 'bestand', reden: reden, bestand: 'geldig', op: typeof j.op === 'string' ? j.op.slice(0, 40) : null };
      else uit.bestand = 'ongeldig';
    }
    if (em && em !== 'meten') uit.env = 'genegeerd (alleen meten mag)';
  }
  uit.gelezen = nu;
  // Elke wissel van de werkende modus: auditregel en één regel naar de debug-bot (het bestand is schrijfbaar voor dezelfde uid
  // als een machinekamer-beurt; Fable wv316 #6). Bij de start alleen als het niet de standaard is.
  if (c ? c.modus !== uit.modus || c.bron !== uit.bron || c.bestand !== uit.bestand : uit.bron !== 'standaard' || uit.bestand !== 'geen') {
    if (uit.bestand === 'ongeldig' || uit.bestand === 'onleesbaar') logError('app-binding-modus', new Error('app-binding.json ' + uit.bestand));
    appAudit({ route: 'binding-modus', m: c ? 'WISSEL' : 'START', status: 200, apparaat: null,
      reden: 'modus ' + uit.modus + ' (bron ' + uit.bron + ', bestand ' + uit.bestand + ')' + (uit.reden ? ': ' + uit.reden.slice(0, 120) : '') });
    if (c) appTelegram('Socev-app: apparaatsleutel-modus is nu "' + uit.modus + '" (bron ' + uit.bron + (uit.reden ? ', reden: ' + uit.reden.slice(0, 120) : '') + '). Niet door de machinekamer gedaan? /app-noodstop en meld het.');
  }
  appStaat.bindingModus = uit;
  return uit;
}

// Controle van de kop X-App-Binding tegen de sleutel van de sessie. lichaam: '-' (GET), sha256 van de JSON-bytes (base64url),
// of bij een ruwe route de waarde van X-App-Inhoud (de pod vergelijkt die na afloop met wat er echt binnenkwam).
// Uitslag: { u: 'ok'|'ontbreekt'|'fout', r: reden, klok_s }. Nooit iets van de kop, nonce of sleutel in de uitslag.
function appBindingCheck(req, s, lichaam) {
  if (!s || !s.binding) return { u: 'ontbreekt', r: 'sessie zonder sleutel' };
  const kop = String(req.headers['x-app-binding'] || '');
  if (!kop) return { u: 'fout', r: 'geen-kop' };
  const m = APP_BINDING_KOP_RE.exec(kop);
  if (!m) return { u: 'fout', r: 'vorm' };
  const ts = Number(m[1]), nu = Date.now();
  if (Math.abs(ts - nu) > APP_BINDING_VENSTER_MS || ts < APP_BINDING_START) return { u: 'fout', r: 'klok', klok_s: Math.round((ts - nu) / 1000) };
  const naam = String(req.headers['x-app-naam'] || '') || '-';
  const basis = ['socev-binding-v1', req.method, reqPath(req), m[1], m[2], lichaam, naam].join('\n');
  let goed = false;
  try {
    // KeyObject per sessie bewaard (niet opsombaar: gaat niet naar sessies.json), opnieuw als de sleutel van de sessie wijzigt
    if (!s._sleutel || s._sleutel.x !== s.binding.x || s._sleutel.y !== s.binding.y)
      Object.defineProperty(s, '_sleutel', { value: { x: s.binding.x, y: s.binding.y, ko: crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: s.binding.x, y: s.binding.y }, format: 'jwk' }) },
        enumerable: false, writable: true, configurable: true });
    goed = crypto.verify('sha256', Buffer.from(basis), { key: s._sleutel.ko, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
  } catch (e) { goed = false; }
  if (!goed) return { u: 'fout', r: 'handtekening' };
  const nn = appStaat.bindingNonces;
  if (nn.has(m[2]) && nn.get(m[2]) > nu) return { u: 'fout', r: 'herhaling' };
  if (nn.size >= APP_BINDING_NONCE_MAX) {
    for (const [k, t] of nn) { if (t <= nu) nn.delete(k); }
    while (nn.size >= APP_BINDING_NONCE_MAX) nn.delete(nn.keys().next().value);
  }
  nn.set(m[2], nu + APP_BINDING_NONCE_MS);
  return { u: 'ok', r: null };
}
// wv316: na een ruwe stroom (upload/spraak) de getekende inhoudshash vergelijken. Klopt hij niet: in 'meten' alleen tellen
// (true), in 'afdwingen' false (de route weigert met 401 en gooit het deel weg).
function appInhoudKlopt(res, hash) {
  if (hash.digest('base64url') === res._app.inhoud) return true;
  res._app.binding = 'fout:inhoud'; res._app.reden = 'binding fout:inhoud';
  return appBindingModus().modus !== 'afdwingen';
}
function appBindingTekst(b) { return b.u === 'fout' ? 'fout:' + b.r : b.u; }
// 401 in fase B: de app vraagt de vingerafdruk (bij klok/herhaling eerst één keer opnieuw tekenen). De sessie blijft.
function appBindingWeiger(res, b) {
  if (res._app) res._app.reden = 'binding ' + appBindingTekst(b);
  appStuur(res, 401, { ok: false, fout: 'open opnieuw met je vingerafdruk', binding: b.u === 'fout' ? b.r : 'ontbreekt' });
}

// Telling (per dag, per apparaat). Alleen tellers en tijden; nooit sleutel, nonce of handtekening.
function appBindingTelling() {
  if (!appStaat.bindingTel) {
    const j = appLeesJson(APP_BINDING_TELLING, null);
    appStaat.bindingTel = j && j.versie === 1 && j.dagen && typeof j.dagen === 'object' ? j : { versie: 1, dagen: {}, apparaten: {} };
    if (!appStaat.bindingTel.apparaten) appStaat.bindingTel.apparaten = {};
  }
  return appStaat.bindingTel;
}
function appBindingTel(apparaatId, uitslag, extra) {
  try {
    const t = appBindingTelling(), nu = new Date(), iso = nu.toISOString(), dag = iso.slice(0, 10), id = apparaatId || '-';
    const d = (t.dagen[dag] = t.dagen[dag] || {});
    const x = (d[id] = d[id] || { ok: 0, ontbreekt: 0, fout: {}, opties_zonder_sleutel: 0, opties_met_sleutel: 0 });
    const ap = (t.apparaten[id] = t.apparaten[id] || {});
    if (uitslag === 'ok') { x.ok++; if (!ap.eerste_ok) ap.eerste_ok = iso; ap.laatste_ok = iso; }
    else if (uitslag === 'ontbreekt') { x.ontbreekt++; ap.laatste_ontbreekt = iso; if (ap.eerste_ok) ap.ontbreekt_na_ok = (ap.ontbreekt_na_ok || 0) + 1; }
    else if (uitslag === 'opties_zonder_sleutel' || uitslag === 'opties_met_sleutel') { x[uitslag]++; if (uitslag === 'opties_zonder_sleutel') ap.laatste_opties_zonder_sleutel = iso; }
    else if (uitslag.indexOf('fout:') === 0) {
      const r = uitslag.slice(5, 30); x.fout[r] = (x.fout[r] || 0) + 1; ap.laatste_fout = iso; ap.laatste_fout_reden = r;
      if (extra && Number.isFinite(extra.klok_s)) ap.laatste_klok_s = extra.klok_s;
    }
    t.vuil = true;
  } catch (e) { logError('app-binding-tel', e); }
}
function appBindingTelBewaar() {
  const t = appStaat.bindingTel;
  if (!t || !t.vuil) return;
  t.vuil = false;
  const grens = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
  Object.keys(t.dagen).forEach(function (d) { if (d < grens) delete t.dagen[d]; });
  try { appSchrijfJson(APP_BINDING_TELLING, { versie: 1, dagen: t.dagen, apparaten: t.apparaten, bijgewerkt: new Date().toISOString() }); }
  catch (e) { logError('app-binding-tel', e); }
}
function appBindingInfo() {
  const m = appBindingModus(), t = appBindingTelling(), d = t.dagen[new Date().toISOString().slice(0, 10)] || {};
  const som = { ok: 0, ontbreekt: 0, fout: 0, opties_zonder_sleutel: 0 };
  Object.keys(d).forEach(function (id) {
    const x = d[id]; som.ok += x.ok; som.ontbreekt += x.ontbreekt; som.opties_zonder_sleutel += x.opties_zonder_sleutel || 0;
    Object.keys(x.fout).forEach(function (r) { som.fout += x.fout[r]; });
  });
  return { modus: m.modus, bron: m.bron, bestand: m.bestand, env: m.env || null, reden: m.reden ? m.reden.slice(0, 120) : null, vandaag: som,
    gebonden_sessies: Object.keys(appStaat.sessies).filter(function (h) { return !!appStaat.sessies[h].binding; }).length };
}

function appSysteem(req) {
  const ua = String(req.headers['x-app-ua'] || '').slice(0, 300);
  return /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'onbekend systeem';
}
function appBeschrijf(req) {
  // Ter herkenning (koppelbericht, apparatenlijst). Alleen het systeemdeel dient bij goedkeuren als extra rem (geen bewijs).
  const ua = String(req.headers['x-app-ua'] || '').slice(0, 300);
  const sys = appSysteem(req);
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'onbekende browser';
  return br + ' op ' + sys;
}

async function appTelegram(tekst) {
  const tok = process.env.TELEGRAM_DEBUG_BOT_TOKEN;
  if (!tok) return false;
  try {
    const r = await fetch('https://api.telegram.org/bot' + tok + '/sendMessage', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: SP_CHAT, text: tekst, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    await r.text().catch(function () {});
    return r.ok;
  } catch (e) { logError('app-telegram', { name: e && e.name, code: e && e.code }); return false; }
}
  return { APP_BINDING_HASH_RE, appBeschrijf, appBindingCheck, appBindingInfo, appBindingModus, appBindingTekst, appBindingTel, appBindingTelBewaar, appBindingWeiger, appInhoudKlopt, appSleutelLees, appSleutelUitdaging, appSysteem, appTelegram };
};
