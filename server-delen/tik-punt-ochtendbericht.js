'use strict';
// server-delen/tik-punt-ochtendbericht.js — uit server.js geknipt (regels 9941–10058 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, VAULT, appBriefingLaad, appLeesStreng, appSchrijfJson, appStaat, appStuur, appTeller, appWeiger, fs, logError, ovisAms, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_DAG_RE, APP_PORTIE_TABEL, appN8nRijen, appN8nZend, appYmd, appYmdPlus, ochtendBufferZet
// ── wv3685 (besluitenpagina nr 367 = 3C67, David Ja 21-11 12:41): één tik per punt van het ochtendbericht ──
// GET /app/briefing geeft naast de tekst: blokken (tekst en punten in volgorde), punten (aantal) en standen ({id: gedaan|later|
// klopt_niet}); geen bolletjes = null, de app toont dan de tekst zoals altijd. Het punt-model staat in briefing-punten.js.
// POST /app/briefing/punt {dag, id, stand: gedaan|later|klopt_niet|open}: legt alleen vast (APP_DATA/briefing-punten.json, 14 dagen);
// er wordt niets verstuurd of gepland. Gedaan en Klopt niet van de briefing van dag D gaan als één rij bron 'briefing_correctie'
// (datum D+1, upsert op bron) in ochtend_buffer; de Dagelijkse briefing van D+1 meldt die punten dan niet opnieuw als open. Alles per
// tik in één keten (geen twee schrijvers op het bestand). Lukt de rij niet, dan staat de tik er wel (buffer.ok false) en probeert
// de volgende GET /app/briefing het opnieuw.
const BP = (function () { try { return require(path.join(__dirname, 'briefing-punten.js')); } catch (e) { console.error('briefing-punten.js:', e.message); return null; } })();
const APP_BRIEFING_PUNTEN = path.join(APP_DATA, 'briefing-punten.json');
const APP_BRIEFING_PUNT_PER_UUR = 200;
const APP_BRIEFING_PUNT_ID = /^p[a-f0-9]{12}(-\d{1,3})?$/;
let appBriefingPuntKeten = Promise.resolve();
function appBriefingVaultBestaat(pad) {
  try { return fs.existsSync(path.join(VAULT, pad + '.md')) || fs.existsSync(path.join(VAULT, pad)); } catch (e) { return false; }
}
// wv4961: de tak Later zonder wat in de Actie-Bewaker al dicht is (briefing-punten.js laterDicht); geen rijen of een fout = de tekst zoals hij is.
// Twee gebruikers: het punt-model hieronder en de telling "voor later" in het gesprek (berichtNieuw, BP.klein). Een punt met een tik blijft.
function appBriefingLaterSchoon(tekst, dag) {
  if (!BP || typeof BP.laterDicht !== 'function' || !appBriefingDicht.rijen || appBriefingDicht.vol || appBriefingDicht.fout) return tekst;   // vol = misschien een open rij gemist
  try { return BP.laterDicht(tekst, appBriefingDicht.rijen, dag, BP.standenVan(appBriefingPuntenLees(), BP.editieSleutel('briefing', dag))).tekst; }
  catch (e) { logError('briefing-later', e); return tekst; }
}
function appBriefingPuntenVan(tekst, dag) {
  if (!BP) return null;
  let p = null;
  try { p = BP.punten(appBriefingLaterSchoon(tekst, dag), dag, { bestaat: appBriefingVaultBestaat }); } catch (e) { logError('briefing-punten', e); return null; }
  // wv4158 (3C154): wat David gisteren onder de kernpunten doorschoof (Later) bovenaan, als blok Van gisteren (met vaste code)
  try {
    if (p && typeof BP.metDoor === 'function') {
      let door = BP.doorVan(appBriefingPuntenLees(), dag);
      // wv4868: wat David elders al afvinkte (actie_state afgerond/genegeerd) komt niet terug onder Van gisteren
      if (appBriefingDicht.rijen && typeof BP.zonderDicht === 'function') door = BP.zonderDicht(door, appBriefingDicht.rijen);
      p = BP.metDoor(p, door, dag);
    }
  } catch (e) { logError('briefing-punten', e); }
  return p;
}
// wv4868: de dichte actiepunten (actie_state, status afgerond of genegeerd, laatste 14 dagen bijgewerkt) voor de afrondingstoets van Van
// gisteren. appBriefingLaad vraagt vóór het opbouwen appBriefingDichtVersie(ms): ouder dan 5 min = eerst opnieuw lezen (hooguit ms wachten);
// verandert de lijst, dan gaat versie omhoog en bouwt appBriefingLaad het punt-model opnieuw. Leesfout = de oude lijst blijft (begin: geen).
// wv4961: na een leesfout blijft Later ongefilterd tot het lezen weer lukt (fout). 35 dagen terug (geldpunten onder Later) plus alles wat open of gemeld staat (een open rij houdt een Later-punt staan).
const APP_ACTIE_TABEL = process.env.KK_ACTIE_TABEL || 'vNAY2dVRpSx1l3Ri';   // n8n Data Table actie_state (zoals koppel-klus)
const APP_DICHT_VERS_MS = 5 * 60000, APP_DICHT_DAGEN = 35, APP_DICHT_MAX = 500, APP_DICHT_STATUS = ['afgerond', 'genegeerd', 'open', 'gemeld'];
const appBriefingDicht = { rijen: null, t: 0, versie: 0, sleutel: '', bezig: null, vol: false, fout: false };
function appBriefingDichtVernieuw() {
  if (appBriefingDicht.bezig) return appBriefingDicht.bezig;
  const sinds = new Date(Date.now() - APP_DICHT_DAGEN * 86400000).toISOString();
  const f = { type: 'or', filters: [{ columnName: 'updatedAt', condition: 'gte', value: sinds }, { columnName: 'status', condition: 'eq', value: 'open' }, { columnName: 'status', condition: 'eq', value: 'gemeld' }] };
  const deze = Promise.resolve().then(function () { return S.appN8nRijen(APP_ACTIE_TABEL, f, APP_DICHT_MAX); }).then(function (rijen) {
    const dicht = (Array.isArray(rijen) ? rijen : []).filter(function (r) { return r && APP_DICHT_STATUS.indexOf(r.status) >= 0 && r.actie; })
      .map(function (r) { return { actie: String(r.actie).slice(0, 600), status: r.status, laatst_gecheckt: r.laatst_gecheckt || '', updatedAt: r.updatedAt || '', entiteit: String(r.entiteit || '').slice(0, 60) }; });
    const vol = Array.isArray(rijen) && rijen.length >= APP_DICHT_MAX;   // wv4961: vóór het filteren tellen (Codex MOET 3)
    const sl = JSON.stringify(dicht) + (vol ? 'vol' : '');
    if (sl !== appBriefingDicht.sleutel || appBriefingDicht.fout) { appBriefingDicht.sleutel = sl; appBriefingDicht.versie++; }
    appBriefingDicht.rijen = dicht;
    appBriefingDicht.vol = vol;
    appBriefingDicht.fout = false;
    appBriefingDicht.t = Date.now();
  }).catch(function (e) { if (!appBriefingDicht.fout) { appBriefingDicht.fout = true; appBriefingDicht.versie++; } appBriefingDicht.t = Date.now() - APP_DICHT_VERS_MS + 60000; logError('briefing-dicht', e); })   // fout: na 1 min opnieuw
    .then(function () { appBriefingDicht.bezig = null; });
  appBriefingDicht.bezig = deze;
  return deze;
}
async function appBriefingDichtVersie(wachtMs) {
  if (Date.now() - appBriefingDicht.t > APP_DICHT_VERS_MS) {
    const p = appBriefingDichtVernieuw();
    await Promise.race([p, new Promise(function (ok) { setTimeout(ok, Math.max(0, wachtMs || 0)).unref(); })]);
  }
  return appBriefingDicht.versie;
}
function appBriefingPuntenLees() {
  const m = appLeesStreng(APP_BRIEFING_PUNTEN, { versie: 1, edities: {} });
  if (!m.edities || typeof m.edities !== 'object') m.edities = {};
  return m;
}
function appBriefingPuntenVoor(b) {
  if (!BP || !b.p || !b.p.punten.length) return { blokken: null, punten: null, standen: null };
  let standen = null;
  try {
    const m = appBriefingPuntenLees(), sl = BP.editieSleutel('briefing', b.dag), e = m.edities[sl];
    standen = BP.standenVan(m, sl);
    if (e && e.buffer && e.buffer.ok === false && !appStaat.briefingDoorBezig) {   // eerder mislukt: nog eens, buiten deze leesbeurt
      appStaat.briefingDoorBezig = true;
      const deze = appBriefingPuntKeten.then(function () { return appBriefingCorrectieDoor(b.dag); });
      appBriefingPuntKeten = deze.catch(function () {}).then(function () { appStaat.briefingDoorBezig = false; });
    }
  } catch (e) { logError('briefing-punten', e); standen = null; }
  return { blokken: b.p.blokken, punten: b.p.punten.length, standen: standen };
}
// wv3881 (fase 2f): de bufferrij bron briefing_correctie via de ene schrijver ochtendBufferZet (redactie-loket)
// alleen binnen appBriefingPuntKeten aanroepen; geeft true als de rij voor morgen klopt
async function appBriefingCorrectieDoor(dag) {
  const sl = BP.editieSleutel('briefing', dag);
  let ok = true;
  try { await S.ochtendBufferZet('briefing_correctie', BP.volgendeDag(dag), BP.correctieTekst(appBriefingPuntenLees(), sl, dag)); }
  catch (e) { ok = false; logError('briefing-correctie', e); }
  try {
    const m = appBriefingPuntenLees();
    if (m.edities[sl]) { m.edities[sl].buffer = { ok: ok, t: new Date().toISOString() }; appSchrijfJson(APP_BRIEFING_PUNTEN, m); }
  } catch (e) { logError('briefing-punten', e); }
  return ok;
}
// wv4506 (stap 3, vervolg wv4503): sinds 2-12-2026 zet Kies portie elke werkdag de hele stapel (± 35 week-rijen) in voorwerk_portie. Een
// kaartje zonder keuze telt nergens mee (Kies portie: verstuurd sluit week zonder keuze uit; de app toont alleen de stapel van de jongste dag;
// tikken staan in keuze), en 'Oude rijen' (07:05) zet ze de week erna op verlopen. Wat dan na 14 dagen nog zo staat, gaat weg; rijen met een
// keuze en alle daglijstrijen blijven (portielog: nooit getoond, teller, Nog van gisteren). Alleen deze ene filter, nooit iets anders.
const APP_PORTIE_OPRUIM_DAGEN = 14;
function appPortieOpruimFilter(vandaag) {
  return { type: 'and', filters: [{ columnName: 'week', condition: 'eq', value: true }, { columnName: 'keuze', condition: 'eq', value: null },
    { columnName: 'status', condition: 'eq', value: 'verlopen' }, { columnName: 'datum', condition: 'lt', value: S.appYmdPlus(vandaag, -APP_PORTIE_OPRUIM_DAGEN) }] };
}
async function appPortieOpruimStap(ctx) {
  const vandaag = ctx && /^\d{4}-\d{2}-\d{2}$/.test(String(ctx.datum || '')) ? ctx.datum : S.appYmd(Date.now());
  const f = appPortieOpruimFilter(vandaag);
  const r = await S.appN8nZend('DELETE', '/data-tables/' + S.APP_PORTIE_TABEL + '/rows/delete?returnData=true&filter=' + encodeURIComponent(JSON.stringify(f)));
  return { ok: true, detail: { tot: f.filters[3].value, weg: Array.isArray(r) ? r.length : null } };
}
// wv3940: nachtketenstap briefing-rust (06:45). ctx.datum = de dag van vandaag (Amsterdam); de rij voor vandaag hoort bij de editie van gisteren.
async function appBriefingRustStap(ctx) {
  if (!BP || typeof BP.rustLopend !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const t = ovisAms(), vandaag = ctx && ctx.datum ? ctx.datum : t.datum;
  // na 07:00 (keten liep achter) niets meer: de briefing heeft de buffer dan al gelezen
  if (vandaag === t.datum && t.uur * 60 + t.min >= 7 * 60) return { ok: true, al_gedaan: true, detail: { te_laat: true } };
  const gisteren = new Date(Date.parse(vandaag + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  const lopend = BP.rustLopend(appBriefingPuntenLees(), gisteren);
  if (!lopend.length) return { ok: true, al_gedaan: true, detail: { lopend: 0 } };
  const deze = appBriefingPuntKeten.then(function () { return appBriefingCorrectieDoor(gisteren); });
  appBriefingPuntKeten = deze.catch(function () {});
  const ok = await deze;
  return ok ? { ok: true, detail: { lopend: lopend.length } } : { ok: false, reden: 'correctierij briefing_correctie niet geschreven', meld: true, detail: { lopend: lopend.length } };
}
async function appBriefingPuntRoute(req, res, a, d) {
  if (!BP) return appWeiger(res, 503, 'nu niet beschikbaar', 'briefing-punten.js');
  const dag = String(d.dag || ''), id = String(d.id || '');
  const stand = d.stand === null || d.stand === undefined || d.stand === 'open' ? null : String(d.stand);
  if (!S.APP_DAG_RE.test(dag) || !APP_BRIEFING_PUNT_ID.test(id) || (stand !== null && BP.STANDEN.indexOf(stand) < 0)) return appWeiger(res, 400, 'ongeldig verzoek', 'briefing-punt velden');
  if (!appTeller('briefingpunt', APP_BRIEFING_PUNT_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens briefing-punt');
  let b;
  try { b = await appBriefingLaad(); } catch (e) { logError('app-briefing', e); return appWeiger(res, 503, 'de briefing is nu niet te lezen', 'app-log'); }
  if (!b || b.dag !== dag || !b.p) return appWeiger(res, 404, 'dit is niet meer de briefing van vandaag; herlaad', 'briefing-punt dag');
  const punt = b.p.punten.find(function (x) { return x.id === id; });
  if (!punt) return appWeiger(res, 404, 'punt niet gevonden; herlaad', 'briefing-punt id');
  if (stand === 'laat_rusten' && !punt.gambia) return appWeiger(res, 400, 'Laat rusten kan alleen bij een Gambia-contact', 'briefing-punt laat_rusten');   // wv3940
  let r;
  try { r = await appBriefingPuntZet(dag, punt, stand); } catch (e) { logError('briefing-punten', e); return appWeiger(res, 500, 'opslaan lukte niet; tik nog eens', 'briefing-punten.json schrijven'); }
  res._app.reden = 'briefingpunt ' + (stand || 'open') + (r.morgen === false ? ' (rij voor morgen mislukt)' : '');
  appStuur(res, 200, { ok: true, id: id, stand: stand, standen: r.standen, morgen: r.morgen });
}
// wv5330: de actiepunten van het ochtendbericht van vandaag, met stand (nu.py alles, nu.py af, het gesprek in de auto en lijst-dicht.js).
// { dag, t, punten: [{ id, titel, rubriek, stand, punt }] }; geen bericht van vandaag = punten leeg. Gooit bij een leesfout.
async function appBriefingActiePunten() {
  const vandaag = S.appYmd(Date.now()), b = BP ? await appBriefingLaad() : null;
  if (!b || b.dag !== vandaag || !b.p) return { dag: vandaag, t: null, punten: [] };
  return { dag: b.dag, t: b.t, punten: BP.actiePunten(b.p, BP.standenVan(appBriefingPuntenLees(), BP.editieSleutel('briefing', b.dag))) };
}
// wv4016: de kern van een tik onder een briefingpunt, ook voor "gedaan"/"klopt niet" uit Onderweg (telBijVoor); in één keten
async function appBriefingPuntZet(dag, punt, stand, vanzelf) {
  const sl = BP.editieSleutel('briefing', dag);
  const deze = appBriefingPuntKeten.then(async function () {
    const m = BP.snoei(appBriefingPuntenLees(), Date.now(), 14);
    if (vanzelf) {   // wv5330: de pod sluit een punt hooguit één keer; zet David het terug op Open, dan blijft het open. Zijn eigen tik gaat altijd voor.
      const e = m.edities[sl] = m.edities[sl] || { punten: {} };
      if ((e.punten || {})[punt.id] || (e.vanzelf || []).indexOf(punt.id) >= 0) return { standen: BP.standenVan(m, sl), morgen: null, niets: true };
      e.vanzelf = (e.vanzelf || []).concat(punt.id);
    }
    const oud = BP.zetStand(m, sl, punt, stand, Date.now());
    const telt = function (x) { return x === 'gedaan' || x === 'klopt_niet' || x === 'laat_rusten' || (x === 'later' && !!punt.kern); };   // wv4158: Later op een kernpunt schuift door
    const raakt = oud !== stand && (telt(oud) || telt(stand));
    if (raakt) m.edities[sl].buffer = { ok: false, t: new Date().toISOString() };
    appSchrijfJson(APP_BRIEFING_PUNTEN, m);
    const morgen = raakt ? await appBriefingCorrectieDoor(dag) : null;
    return { standen: BP.standenVan(appBriefingPuntenLees(), sl), morgen: morgen };
  });
  appBriefingPuntKeten = deze.catch(function () {});
  return deze;
}
  return { APP_BRIEFING_PUNT_ID, APP_BRIEFING_PUNT_PER_UUR, BP, appBriefingActiePunten, appBriefingDichtVersie, appBriefingLaterSchoon, appBriefingPuntRoute, appBriefingPuntZet, appBriefingPuntenLees, appBriefingPuntenVan, appBriefingPuntenVoor, appBriefingRustStap, appBriefingVaultBestaat, appPortieOpruimStap };
};
