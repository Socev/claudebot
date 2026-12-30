'use strict';
// server-delen/telefoon-poort.js — uit server.js geknipt (regels 19779–19937 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_UIT, appAuditRegel, appGelijk, appLeesJson, appLeesStreng, appSha, appStaat, appStandaard, appVraagLeeg, appVragen, fs, logError, path } = S;
// ── Telefoon (Tasker) poort (/tel/*, wv264, 9-10-2026) ────────────────────────────────────────────
// Spraak via de telefoon in de auto: één Tasker-knop op Davids Pixel neemt op, stuurt de opname hierheen, Socev antwoordt
// in het hoofdkanaal (40687) en Tasker haalt het antwoord als audio op en speelt het af. Bouwplan: vault 01_Ontwikkeling/
// Spraak via de telefoon (Tasker) - bouwplan (9-10-2026).md § 4-6 en § 8 (Fable-gereviewd, akkoord David 9-10 09:31).
// Paden (de tunnel laat alleen deze door op socev.huisdokter.dev, tools/tunnel-inrichten.js stap 'tel'):
//   POST /tel/koppel               eenmalige code uit de app (⚙ → Telefoon) -> apparaatsleutel + servicetoken; ZONDER Access
//   POST /tel/beurt                opname (audio/mp4, 3gpp, wav) of tekst -> Whisper -> beurt '[APP] [AUTO] …' -> 202 {id}
//   GET  /tel/uit?wacht=0-50       lange vraag (ook de hartslag): {id, soort, delen, aankondigen, bezig} of {bezig}
//   GET  /tel/deel/<id>/<n>        WAV van deel n (Gemini-stem, zoals /app/voorlees); n = 0 = alleen de aankondiging
//   POST /tel/gespeeld/<id>        afgeleverd; idempotent, nooit opnieuw
// wv3700 (21-11-2026, app Onderweg, bouwplan vault 01_Ontwikkeling/Onderweg - native app in plaats van Tasker): koppelen met
// {"code","app":"onderweg"} geeft een eigen sleutel naast die van Tasker (intrekken alleen binnen dezelfde soort); voor een
// Onderweg-sleutel krijgt de uitgifte tekst/wedervraag/knopvraag/rest en het 202-antwoord 'verstaan', en geeft
// GET /tel/uit?lijst=voorjou de open Ja/Nee-kaarten (alleen lezen; zelfde pad zodat tunnel en Access niet veranderen).
// Sloten, in deze volgorde: noodstop (/opt/data/tel-uit of app-uit) -> 503; passieve kant -> 503; Access-bewijs van de
// eigen Access-app (eigen aud, common_name = client-id van servicetoken "tasker-pixel") -> 403; apparaatsleutel
// (Authorization: Bearer, alleen sha256 in tel-apparaten.json, 90 dagen) -> 401. /tel/beurt daarnaast alleen als de Pixel
// waarmee gekoppeld is in dit dagdeel een app-sessie (vingerafdruk) heeft -> 423 (sinds wv3976 alleen nog voor Tasker). Grenzen: 5 MB en 3 min audio of 4000
// tekens; 30 beurten per uur, 150 per dag; 1 lopend + 2 wachtend; 1 open lange vraag per apparaat (een nieuwe vervangt de
// oude, die krijgt een leeg antwoord). Een /tel-beurt is NOOIT een knopdruk: markeringen in de tekst krijgen "(gesproken)".
// De uit-rij (tel-uit.json) staat op schijf vóór de beurt als opgehaald telt (uitrol); een open lange vraag telt niet als
// lopend en krijgt bij SIGTERM netjes een leeg antwoord. Audio wordt nergens bewaard (alleen in het geheugen, tot gespeeld
// of verlopen). Auditlog tel-audit.jsonl: tijd, route, apparaat, uitkomst, seconden/tekens; nooit inhoud.
const TEL_REGISTER = path.join(APP_DATA, 'tel-apparaten.json');
const TEL_RIJ = path.join(APP_DATA, 'tel-uit.json');
const TEL_AUDIT = path.join(APP_DATA, 'tel-audit.jsonl');
const TEL_AUDIT_VOOR = path.join(APP_DATA, 'tel-audit-voor-auth.jsonl');
// wv339 (kostenmeting 10-16 okt): één regel per beurt zodra zijn item de rij verlaat (gespeeld, verlopen, ingetrokken), zonder
// inhoud: invoer (soort, seconden, tekens), Claude (tokens, lijsttarief, duur), Gemini (aanroepen, tekens, tokens, seconden).
// Whisper-seconden van alle beurten (ook 'niets verstaan') staan in tel-audit.jsonl (stt: 1). Rapport: mk-scripts/tel-kosten.py.
const TEL_KOSTEN = path.join(APP_DATA, 'tel-kosten.jsonl');
const TEL_CONFIG = path.join(APP_DATA, 'tel-config.json');                 // aud + client-id van de /tel-Access-app; geen geheimen
const TEL_TOKEN = path.join(APP_DATA, 'geheim', 'tel-servicetoken.json');  // servicetoken tasker-pixel; alleen /tel/koppel geeft het door
const TEL_UIT = process.env.TEL_UIT_BESTAND || appStandaard('/opt/data/tel-uit', 'tel-uit');
const TEL_ROUTE_RE = /^\/tel\/(koppel|beurt|uit|deel\/[0-9a-f]{16}\/[0-9]{1,2}|gespeeld\/[0-9a-f]{16})$/;
const TEL_SLEUTEL_MS = 90 * 24 * 3600 * 1000;
const TEL_CODE_MS = 2 * 60 * 1000;
const TEL_CODE_POGINGEN = 5;
const TEL_CODES_PER_DAG = 10;
const TEL_KOPPEL_PER_UUR = 10;
const TEL_MAX_BYTES = 5 * 1024 * 1024;
const TEL_MAX_S = 180;
const TEL_TEKST_MAX = 4000;
const TEL_BEURTEN_PER_UUR = 30;
const TEL_BEURTEN_PER_DAG = 150;
const TEL_LOPEND_MAX = 3;                   // 1 lopend + 2 wachtend
const TEL_WACHT_MAX_S = 50;                 // Cloudflare kapt na 100 s; gemeten 9-10: 50 en 58 s komen heel door de tunnel
const TEL_LEASE_MS = 3 * 60 * 1000;
const TEL_TTL_MS = 20 * 60 * 1000;
const TEL_HARTSLAG_MS = 90 * 1000;
const TEL_DELEN_PER_DAG = 400;              // eigen plafond op de Gemini-sleutel van kastje en app (bouwplan § 5); wv5215: 200 → 400, een vraag kost nu 3 à 4 korte stukjes (samen ± $0,006)
const TEL_DELEN_MAX = 8;                    // ± 7 min geluid; de rest staat in de app
const TEL_VERZOEKEN_PER_UUR = 600;          // lange vraag ± 70/uur + delen
const TEL_AUDIT_VOOR_PER_MIN = 5;
const TEL_AFZEGGEN = 'Dat is niet gelukt. Kijk even in de app.';
appStaat.tellers['tel-alles'] = []; appStaat.tellers['tel-beurt'] = []; appStaat.tellers['tel-beurtdag'] = []; appStaat.tellers['tel-koppel'] = [];
appStaat.tellers['tel-codes'] = []; appStaat.tellers['tel-delen'] = [];
const telStaat = { code: null, polls: {}, hartslag: {}, audio: {}, delen: {}, rij: null, inBehandeling: 0, voorAuth: { minuut: 0, n: 0, overgeslagen: 0 }, gestopt: false,
  plek: {}, zelf: { merk: 0, merk_mis: 0, hint: 0, items: 0, niet_aanwezig: 0, niets: 0, dubbel: 0 }, telefoon: {}, soort: {}, deelOpen: {} };   // soort: wv3700 (apparaat-id -> tasker|onderweg)   // wv275; telefoon: wv622

function telUit() { return fs.existsSync(TEL_UIT) || fs.existsSync(APP_UIT); }
function telConfig() {
  const c = appLeesJson(TEL_CONFIG, {}) || {};
  return { team: String(c.access_team || 'https://huisdokter.cloudflareaccess.com').replace(/\/+$/, ''), aud: String(c.access_aud || ''), clientId: String(c.servicetoken_client_id || '') };
}
function telToken() {
  const t = appLeesJson(TEL_TOKEN, null);
  return t && typeof t.client_id === 'string' && typeof t.client_secret === 'string' && t.client_id && t.client_secret ? t : null;
}
function telIngericht() { const c = telConfig(); return !!(c.aud && c.clientId && telToken()); }
function telRegister() {
  const r = appLeesStreng(TEL_REGISTER, { versie: 1, apparaten: [] });
  if (!Array.isArray(r.apparaten)) throw new Error('kapot: tel-apparaten.json');
  return r;
}
function telAudit(o, voorAuth) {
  try {
    if (!voorAuth) return appAuditRegel(TEL_AUDIT, o);
    const va = telStaat.voorAuth, minuut = Math.floor(Date.now() / 60000);
    if (va.minuut !== minuut) { va.minuut = minuut; va.n = 0; }
    if (++va.n > TEL_AUDIT_VOOR_PER_MIN) { va.overgeslagen++; return; }
    if (va.overgeslagen) { o = Object.assign({}, o, { overgeslagen_voor_auth: va.overgeslagen }); va.overgeslagen = 0; }
    appAuditRegel(TEL_AUDIT_VOOR, o);
  } catch (e) { logError('tel-audit', e); }
}
function telKostenRegel(x, afloop) {
  if (!x || !x.k || x.k_gelogd) return;   // zonder k: van vóór de meting (Fable wv339 #7)
  x.k_gelogd = afloop;
  try {
    const k = x.k || {};
    appAuditRegel(TEL_KOSTEN, { id: x.id, start: x.t_start ? new Date(x.t_start).toISOString() : null, afloop: afloop, soort: x.soort, in: k.in, s: k.s, tekens_in: k.tekens_in, stt_ms: k.stt_ms, stt_weg: k.stt_weg, eerste_ms: k.eerste_ms, antwoord_ms: k.antwoord_ms, kies: k.kies,   // wv5215: eerste_ms/antwoord_ms = opname binnen tot het eerste geluid / het antwoord de deur uit ging
     
      claude: k.claude || null, beurt_s: k.beurt_s, spreek_tekens: k.spreek_tekens, delen: k.delen, tts: k.tts || null });
  } catch (e) { logError('tel-kosten', e); }
}
function telStuur(res, status, obj) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function telWeiger(res, status, fout, reden) { if (res._tel) res._tel.reden = reden || fout; telStuur(res, status, { ok: false, fout: fout }); }
// Apparaatsleutel uit "Authorization: Bearer <64 hex>"; het register kent alleen sha256(sleutel).
function telApparaat(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(String(req.headers.authorization || '').trim());
  if (!m) return { fout: 'geen sleutel' };
  const h = appSha(m[1]);
  let reg;
  try { reg = telRegister(); } catch (e) { logError('tel-register', e); return { fout: 'register kapot', kapot: true }; }
  const t = reg.apparaten.find(function (x) { return x && x.actief && typeof x.sleutel_hash === 'string' && appGelijk(h, x.sleutel_hash); });
  if (!t) return { fout: 'sleutel onbekend' };
  if (!(Date.parse(t.verloopt) > Date.now())) return { fout: 'sleutel verlopen', verlopen: true, id: t.id };
  return { t: t };
}
// Persoonsbinding (bouwplan § 6.3): de Pixel waarmee gekoppeld is, heeft in dit dagdeel een app-sessie (vingerafdruk).
// wv3976 (David 23-11-2026 06:23, rijdend: "In de app moet natuurlijk alles gewoon direct werken, niks veiligheid"): een
// Onderweg-sleutel hoeft dat niet meer; uit de auto-app naar de Socev-app wisselen voor een vingerafdruk kan niet tijdens het rijden.
// Blijven staan: noodstop, passieve kant, Access-bewijs en de apparaatsleutel (handleTel). Tasker houdt de eis.
function telSessieOk(t) {
  if (telSoort(t) === 'onderweg') return true;
  const nu = Date.now();
  return Object.keys(appStaat.sessies).some(function (h) { const s = appStaat.sessies[h]; return s && s.apparaat === t.app_apparaat && nu <= s.tot; });
}
function telLuistert(id) { return !!id && Date.now() - (telStaat.hartslag[id] || 0) < TEL_HARTSLAG_MS; }
// wv3700: een registerrij zonder soort is Tasker (alles van vóór Onderweg)
function telSoort(x) { return x && x.soort === 'onderweg' ? 'onderweg' : 'tasker'; }
// wv4725 (systeemreview C3): een sleutel telt in de stand alleen als hij actief én niet verlopen is. De oude Tasker-sleutel loopt op
// 7-1-2027 bewust af (niet vernieuwen; Onderweg neemt het over): daarna is hij weg uit /health, ⚙ Telefoon en telActief, in plaats van
// een verlopen datum te tonen. telApparaat toetst los en blijft 401 "sleutel verlopen" geven.
function telGeldig(x, nu) { return !!(x && x.actief && Date.parse(x.verloopt) > (nu || Date.now())); }
// wv3700: extra velden voor Onderweg (Tasker krijgt ze niet): de spreektekst, of hij op een wedervraag eindigt, of er een Ja/Nee-vraag
// in de app staat, en of er een deel "Verder in de app" was
function telOnderwegVelden(x) {
  if (x.rit_ronde) return { tekst: String(x.aankondiging || '').slice(0, 2000), wedervraag: 'nee', snel: 'nee', knopvraag: 'nee', rest: 'nee', vraagzin: '', vraag_job: '', vraag_hash: '', vraag_gevoelig: '', rit_ronde: 'ja', rit_n: x.rit_n || 0 };   // wv4739
  const s = String(x.spreek || '');
  const knop = /(^|\n)Ik heb een vraag voor je in [^\n]*\.$/.test(s);
  const kern = s.replace(/(^|\n)Ik heb een vraag voor je in [^\n]*\.$/, '').trim();
  return { podcast: x.podcast ? String(x.podcast.terug || '') : '',   // wv5391: Onderweg 8.3 opent hiermee zijn speler
    tekst: s.slice(0, 2000), wedervraag: !x.snel && (x.soort === 'antwoord' || x.soort === 'zelf') && /\?["'”’)]*$/.test(kern) ? 'ja' : 'nee', snel: x.snel ? 'ja' : 'nee',
    knopvraag: knop ? 'ja' : 'nee', rest: x.rest ? 'ja' : 'nee', vraagzin: knop && x.vraag ? String(x.vraag).slice(0, TEL_VRAAGZIN_MAX) : '',
    vraag_job: knop && x.vraag && x.vraag_hash ? x.id : '', vraag_hash: knop && x.vraag && x.vraag_hash ? x.vraag_hash : '',   // wv3862
    vraag_gevoelig: knop && x.vraag && x.vraag_hash ? telVraagGevoelig(x.id + ':' + x.vraag_hash) : '' };   // wv4016: '' = geen, 'nee' = gewoon, anders de reden
}
// wv4016: is de vraag onder dit antwoord gevoelig? (vragen.json; onleesbaar of zonder veld = gevoelig, zoals appKnop)
function telVraagGevoelig(sl) {
  let r = null;
  try { r = appVragen()[sl]; } catch (e) { return 'onbekend'; }
  if (!r) return 'onbekend';
  return r.gevoelig === false ? 'nee' : String(r.gevoelig_reden || 'onbekend');
}
// wv3770: de zin van de VRAAG AAN DAVID-regel (zelfde knip als telSpreektekst: alleen vóór "Verder in de app:"), zonder opmaak.
const TEL_VRAAGZIN_MAX = 300;
function telVraagzin(antwoord) {
  let t = String(antwoord || '').replace(/\r\n?/g, '\n');
  const m = /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:/im.exec(t);
  if (m) t = t.slice(0, m.index);
  let zin = null;
  t.replace(/^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*(.*)$/gm, function (r, z) { if (!zin && !appVraagLeeg(z)) zin = z; return ''; });
  if (!zin) return null;
  zin = zin.replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, '$1').replace(/\s+/g, ' ').trim();
  return zin ? zin.slice(0, TEL_VRAAGZIN_MAX) : null;
}
  return { TEL_AFZEGGEN, TEL_AUDIT, TEL_BEURTEN_PER_DAG, TEL_BEURTEN_PER_UUR, TEL_CODES_PER_DAG, TEL_CODE_MS, TEL_CODE_POGINGEN, TEL_DELEN_MAX, TEL_DELEN_PER_DAG, TEL_KOPPEL_PER_UUR, TEL_LEASE_MS, TEL_LOPEND_MAX, TEL_MAX_BYTES, TEL_MAX_S, TEL_REGISTER, TEL_RIJ, TEL_ROUTE_RE, TEL_SLEUTEL_MS, TEL_TEKST_MAX, TEL_TTL_MS, TEL_UIT, TEL_VERZOEKEN_PER_UUR, TEL_WACHT_MAX_S, telApparaat, telAudit, telConfig, telGeldig, telIngericht, telKostenRegel, telLuistert, telOnderwegVelden, telRegister, telSessieOk, telSoort, telStaat, telStuur, telToken, telUit, telVraagzin, telWeiger };
};
