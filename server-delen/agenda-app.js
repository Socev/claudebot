'use strict';
// server-delen/agenda-app.js — uit server.js geknipt (regels 19545–19658 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appKnopSleutel, appKort, appLeesStreng, appSchrijfJson, appStaat, appWebhookUrl, crypto, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appAgendaReeksUit
// ── Agenda-✅ en ↩️ in de app (wv315; bouwplan "Socev-app als hoofdkanaal" § 4.13, contract mk-scripts/wv315) ──
// Tot nu toe bestonden de ✅ (uitvoeren) en ↩️ (ongedaan) van AI - Agenda-knoppen alleen in Telegram. n8n zet zo'n knop nu ook in
// de app: POST /bericht met bron agenda en veld agenda {nonce, soort: uitvoeren|ongedaan, verloopt (ms)}. De nonce blijft op de pod
// (agenda-knoppen.json, 0600, 50 u) en gaat nooit naar de app, het app-log, de audit, api.log of logError. Een druk in de app,
// POST /app/agenda {kanaal, job_id, knop, keuze: ja|nee}, gaat naar de ingang Knop (app) van Agenda-knoppen ({n, a} met de
// sleutel van het schrijfluik als kop, zoals Voorwerk-knoppen wv173). Daar dezelfde claim in agenda_knoppen als bij een druk in
// Telegram: wie eerst claimt wint, dubbel uitvoeren kan niet. De Poortwachter verandert niet (Davids druk is de bevestiging).
// ✅ en ↩️ eisen een verse vingerafdruk van dít apparaat (§ 4.4d), verbruikt vóór de eerste await; ❌ niet. Sinds wv2369 ook vanaf
// een vaste plek, daar onder het invoerslot (APP_VAST_AGENDA_DICHT = true: weer telefoon-only via APP_BEHEER_ROUTES). Stand per knop: open -> bezig (tijdens de aanroep, synchroon gezet: twee drukken = één aanroep) -> klaar.
// Bezig ouder dan 60 s telt weer als open, ook na een herstart (Fable #2): de claim in n8n vangt een tweede druk toch op.
const APP_AGENDA_KNOPPEN = path.join(APP_DATA, 'agenda-knoppen.json');
const APP_AGENDA_KNOP_WF = process.env.APP_AGENDA_KNOP_WF || 'LeqoYYEvJPhAKPS3';   // AI - Agenda-knoppen, webhookknoop "Knop (app)"
const APP_AGENDA_KNOPPEN_MS = 50 * 3600 * 1000;
const APP_AGENDA_MARGE_MS = 5 * 60 * 1000;          // ruime marge rond verloopt (podklok; Fable #7)
const APP_AGENDA_VOORUIT_MS = 48 * 3600 * 1000;     // verloopt verder weg = fout van de afzender
const APP_AGENDA_BEZIG_MS = 120 * 1000;   // Fable-review diff wv315 #4: URL-opzoeken (8 s) + 45 s fetch, bij 404 twee keer
const APP_AGENDA_ONGEDAAN_MS = 24 * 3600 * 1000;    // ↩️ na een ✅ in de app (zoals de ongedaan-rij in n8n)
const APP_AGENDA_PER_UUR = 30;
const APP_AGENDA_N8N_MS = 45 * 1000;
const APP_AGENDA_NONCE_RE = /^[0-9a-f]{32}$/;
const APP_AGENDA_SOORTEN = ['uitvoeren', 'ongedaan'];
const APP_AGENDA_GEEN_ANTWOORD = 'Geen antwoord van de agenda; kijk even in je agenda. Opnieuw drukken is veilig — dubbel uitvoeren kan niet.';
const APP_AGENDA_VERLOPEN = 'Deze knop is verlopen; vraag Socev het opnieuw voor te leggen.';
// pagina van n8n -> uitkomst in gewone taal (uitgevoerd en mislukt krijgen de tekst van n8n erachter)
const APP_AGENDA_UITKOMST = { uitgevoerd: '✅ ', afgewezen: '❌ Niet gedaan.', mislukt: '⚠️ ', verlopen: '⌛ Verlopen; er is niets gedaan.',
  gebruikt: 'Al afgehandeld (eerder of op een ander apparaat); niets opnieuw gedaan.', onbekend: 'Deze knop kent de agenda niet (meer); niets gedaan.' };
appStaat.tellers.agenda = appStaat.tellers.agenda || [];

// Veld agenda van POST /bericht toetsen; geeft {nonce, soort, verloopt} of een foutzin (nooit met de nonce erin).
function appAgendaUitBericht(x, nu) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return 'agenda is een object';
  if (typeof x.nonce !== 'string' || !APP_AGENDA_NONCE_RE.test(x.nonce)) return 'agenda.nonce is 32 hex';
  if (APP_AGENDA_SOORTEN.indexOf(x.soort) < 0) return 'agenda.soort is uitvoeren of ongedaan';
  if (typeof x.verloopt !== 'number' || !Number.isFinite(x.verloopt)) return 'agenda.verloopt is een tijd in ms';
  if (x.verloopt < nu - APP_AGENDA_MARGE_MS || x.verloopt > nu + APP_AGENDA_VOORUIT_MS) return 'agenda.verloopt ligt buiten het venster';
  // wv3687 (besluit nr 369): een agendakaart (voorstel = kaart) heeft een kaart-hash van n8n; alleen bij uitvoeren
  if (x.hash !== undefined && (typeof x.hash !== 'string' || !/^[0-9a-f]{64}$/.test(x.hash) || x.soort !== 'uitvoeren')) return 'agenda.hash is 64 hex en alleen bij uitvoeren';
  const r = { nonce: x.nonce, soort: x.soort, verloopt: Math.round(x.verloopt) };
  if (x.hash !== undefined) r.hash = x.hash;
  // wv3740 (besluit nr 443): een kaart die bij een reeks hoort (alleen een kaart: n8n geeft de reeks alleen dan mee)
  if (x.reeks !== undefined) {
    if (r.hash === undefined) return 'agenda.reeks alleen bij een kaart';
    const rk = S.appAgendaReeksUit(x.reeks);
    if (typeof rk === 'string') return rk;
    r.reeks = rk;
  }
  return r;
}
// wv3687 (besluit nr 369 / 3C69): een knop bij een nieuw bericht. Bij een agendakaart bewaart de pod de kaart-hash van n8n en de sha256
// van de kaarttekst zoals hij die kreeg (vóór elke bewerking); bij de ✅ gaan beide mee terug (appAgendaKnopBody), zodat n8n alleen
// uitvoert wat letterlijk op de kaart stond.
function appAgendaKnopNieuw(ag, tekstRuw) {
  const K = { nonce: ag.nonce, verloopt: ag.verloopt, stand: 'open', sinds: null, pagina: null, uitkomst: null };
  if (ag.hash) { K.hash = ag.hash; K.th = crypto.createHash('sha256').update(String(tekstRuw), 'utf8').digest('hex'); }
  return K;
}
function appAgendaKnopBody(K, keuze) {
  const b = { n: K.nonce, a: keuze };
  if (typeof K.hash === 'string' && typeof K.th === 'string') { b.h = K.hash; b.t = K.th; }
  return b;
}
// In het geheugen, op schijf na elke wijziging (zoals berichten.json). Kapot = leeg en gelogd, zonder de inhoud: een
// JSON-fout van Node citeert het bestand, en daar staan nonces in.
function appAgendaKnoppen() {
  if (!appStaat.agendaKnoppen) {
    try { appStaat.agendaKnoppen = appLeesStreng(APP_AGENDA_KNOPPEN, {}); }
    catch (e) { logError('app-agenda', new Error('agenda-knoppen.json onleesbaar of kapot; verder met leeg')); appStaat.agendaKnoppen = {}; }
  }
  const m = appStaat.agendaKnoppen, grens = Date.now() - APP_AGENDA_KNOPPEN_MS;
  Object.keys(m).forEach(function (k) { if (!m[k] || typeof m[k] !== 'object' || !m[k].knoppen || typeof m[k].knoppen !== 'object' || !(Date.parse(m[k].t) >= grens)) delete m[k]; });
  return m;
}
function appAgendaKnoppenBewaar() {
  try { appSchrijfJson(APP_AGENDA_KNOPPEN, appStaat.agendaKnoppen || {}); return true; }
  catch (e) { logError('app-agenda', new Error('agenda-knoppen.json niet schrijfbaar (' + String(e && e.code || 'fout') + ')')); return false; }
}
function appAgendaBezig(K, nu) { return K.stand === 'bezig' && Number(K.sinds) > 0 && nu - Number(K.sinds) < APP_AGENDA_BEZIG_MS; }
function appAgendaKnop(id, knop) {
  const e = appAgendaKnoppen()[id];
  const K = e && e.knoppen[knop];
  return K && typeof K === 'object' ? K : null;
}
// Vorm voor de app (geschiedenis en antwoord op een druk): nooit de nonce.
function appAgendaVorm(e, nu) {
  nu = nu || Date.now();
  return { knoppen: APP_AGENDA_SOORTEN.filter(function (k) { return e.knoppen[k] && typeof e.knoppen[k] === 'object'; }).map(function (k) {
    const K = e.knoppen[k], v = Number(K.verloopt), bezig = appAgendaBezig(K, nu);
    return { knop: k, open: !bezig && K.stand !== 'klaar' && Number.isFinite(v) && nu < v + APP_AGENDA_MARGE_MS, verloopt: Number.isFinite(v) ? new Date(v).toISOString() : null,
      pagina: bezig ? 'bezig' : typeof K.pagina === 'string' ? K.pagina : null, uitkomst: typeof K.uitkomst === 'string' ? K.uitkomst : null,
      link: K.pagina === 'uitgevoerd' ? appAgendaLink(K.link) : null };   // wv3703
  }), reeks: e.reeks && typeof e.reeks === 'object' ? { id: e.reeks.id, nr: e.reeks.nr, van: e.reeks.van } : undefined,   // wv3740
    vers: e.homey_flow ? false : undefined };   // wv4826: lampflow-✅ zonder verse vingerafdruk (de app slaat dan het ontgrendelen over)
}
// wv3703 (besluit nr 353, David Ja 21-11-2026): de Google-link van de afspraak die n8n na een ✅ meegeeft; alleen de bekende vorm,
// anders geen link (nooit verzinnen of doorgeven wat n8n niet als afspraaklink herkende).
function appAgendaLink(x) {
  return typeof x === 'string' && /^https:\/\/www\.google\.com\/calendar\/event\?eid=[A-Za-z0-9_-]{8,200}$/.test(x) ? x : null;
}
// Tekst van n8n (zelfde zin als het Telegram-bericht, mogelijk met HTML) als platte regel.
function appAgendaPlat(t) {
  return appKort(String(t == null ? '' : t).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'), 300);
}
async function appAgendaKnopN8n(body) {
  const geheim = appKnopSleutel();
  if (!geheim) throw new Error('agendaknop: sleutel ontbreekt');
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(APP_AGENDA_KNOP_WF, 'Knop (app)', 'agendaKnopUrl', poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-socev-sleutel': geheim },
      body: JSON.stringify(body), signal: AbortSignal.timeout(APP_AGENDA_N8N_MS) });
    if (r.status === 404 && poging === 0) continue;   // webhookpad gewijzigd: één keer opnieuw opzoeken
    if (!r.ok) throw new Error('agendaknop http ' + r.status);
    return r.json();
  }
  throw new Error('agendaknop niet gevonden');
}
  return { APP_AGENDA_GEEN_ANTWOORD, APP_AGENDA_MARGE_MS, APP_AGENDA_NONCE_RE, APP_AGENDA_ONGEDAAN_MS, APP_AGENDA_PER_UUR, APP_AGENDA_SOORTEN, APP_AGENDA_UITKOMST, APP_AGENDA_VERLOPEN, appAgendaBezig, appAgendaKnop, appAgendaKnopBody, appAgendaKnopN8n, appAgendaKnopNieuw, appAgendaKnoppen, appAgendaKnoppenBewaar, appAgendaLink, appAgendaPlat, appAgendaUitBericht, appAgendaVorm };
};
