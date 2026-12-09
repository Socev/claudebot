'use strict';
// server-delen/reeks.js — uit server.js geknipt (regels 21810–21890 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_AGENDA_MARGE_MS, APP_AGENDA_PER_UUR, APP_AGENDA_SOORTEN, APP_JOB_RE, APP_KANALEN, appAgendaBezig, appAgendaKnop, appAgendaKnoppen, appAgendaKnoppenBewaar, appAgendaNaarN8n, appAgendaVorm, appKnopSleutel, appRolOk, appStuur, appTeller, appVersOk, appWeiger } = S;
// ── wv3740 (besluitenpagina nr 443 = 3C143, David Ja 21-11-2026 13:12): een reeks losse afspraken op één kaart, één vingerafdruk ──
// Elke regel van een reeks (bijv. een jaarrooster) is een gewone agendakaart (wv3687): een eigen aanroep van AI - Socev Agenda met de
// vaste regels, het Poortwachter-log en een kaart-hash. n8n geeft bij zo'n kaart agenda.reeks {id, nr, van} mee; de pod bewaart die bij
// het bericht en de app tekent de berichten van één reeks als één kaart met vinkjes. Davids besluit: een reeks op één kaart = één
// bevestiging per aangevinkte regel. POST /app/agenda/reeks {kanaal, reeks, knop: uitvoeren|ongedaan, keuze: ja|nee, ids: [job_id]}:
// één verse vingerafdruk (bij ja) geldt voor precies de aangevinkte regels van díe reeks in dít kanaal; daarna per regel dezelfde weg
// als een losse ✅ (bezig, claim en hash-toets in n8n), na elkaar. Regels die al klaar, bezig of verlopen zijn slaat de pod over.
// Na APP_AGENDA_REEKS_MS stopt hij: de rest blijft open en opnieuw drukken is veilig (dubbel uitvoeren kan niet: claim in n8n).
const APP_AGENDA_REEKS_RE = /^[a-z0-9-]{6,40}$/;
const APP_AGENDA_REEKS_MAX = 30;
const APP_AGENDA_REEKS_MS = 50 * 1000;   // ruim onder de 100 s van Cloudflare (één regel kan zelf tot 45 s duren)
function appAgendaReeksUit(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return 'agenda.reeks is een object';
  if (typeof x.id !== 'string' || !APP_AGENDA_REEKS_RE.test(x.id)) return 'agenda.reeks.id is 6-40 tekens a-z, 0-9 of -';
  if (!Number.isInteger(x.van) || x.van < 2 || x.van > APP_AGENDA_REEKS_MAX) return 'agenda.reeks.van is 2 tot en met ' + APP_AGENDA_REEKS_MAX;
  if (!Number.isInteger(x.nr) || x.nr < 1 || x.nr > x.van) return 'agenda.reeks.nr is 1 tot en met van';
  return { id: x.id, nr: x.nr, van: x.van };
}
async function appAgendaReeksRoute(req, res, a, s, d) {
  const kanaal = String(d.kanaal || ''), reeks = String(d.reeks || ''), knop = String(d.knop || ''), keuze = String(d.keuze || '');
  const ids = Array.isArray(d.ids) ? d.ids.map(String) : null;
  if (!Object.hasOwn(APP_KANALEN, kanaal) || !APP_AGENDA_REEKS_RE.test(reeks) || APP_AGENDA_SOORTEN.indexOf(knop) < 0 || ['ja', 'nee'].indexOf(keuze) < 0 ||
    !ids || ids.length < 1 || ids.length > APP_AGENDA_REEKS_MAX || new Set(ids).size !== ids.length || !ids.every(function (x) { return APP_JOB_RE.test(x); }))
    return appWeiger(res, 400, 'ongeldige reeks', 'reeks velden');
  if (keuze === 'nee' && knop !== 'uitvoeren') return appWeiger(res, 400, 'ongedaan maken kent geen ❌', 'reeks nee bij ongedaan');
  const alle = appAgendaKnoppen(), nu = Date.now(), te = [];
  // Elke id moet een regel van déze reeks in dít kanaal zijn (geen sms, geen losse kaart); anders weigert de pod alles.
  for (let i = 0; i < ids.length; i++) {
    const e = alle[ids[i]];
    if (!e || e.kanaal !== kanaal || e.sms || !e.reeks || e.reeks.id !== reeks) return appWeiger(res, 404, 'deze reeks ken ik niet (meer)', 'reeks onbekend');
    const K = appAgendaKnop(ids[i], knop);
    if (K && !appAgendaBezig(K, nu) && K.stand !== 'klaar' && nu <= Number(K.verloopt) + APP_AGENDA_MARGE_MS) te.push({ id: ids[i], e: e, K: K, vorig: { stand: K.stand, sinds: K.sinds === undefined ? null : K.sinds } });
  }
  const stand = function () { return ids.map(function (id) { const e = appAgendaKnoppen()[id]; return { job_id: id, agenda: e ? appAgendaVorm(e) : null }; }); };
  if (!te.length) {
    const t = 'Niets meer open in deze reeks; zie de uitkomst per regel.';
    res._app.reden = 'reeks niets open'; return appStuur(res, 409, { ok: false, fout: t, melding: t, al_afgehandeld: true, regels: stand() });
  }
  let versOud = null;
  if (keuze === 'ja') {
    if (!appVersOk(a, s)) { res._app.reden = 'reeks, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    versOud = s.vers_tot; s.vers_tot = 0;
  }
  te.forEach(function (x) { x.K.stand = 'bezig'; x.K.sinds = nu; });
  const terugEen = function (x) {
    const K2 = appAgendaKnop(x.id, knop);
    if (K2 && K2.stand === 'bezig' && K2.sinds === nu) { K2.stand = x.vorig.stand; K2.sinds = x.vorig.sinds; }
  };
  const terug = function () { te.forEach(terugEen); appAgendaKnoppenBewaar(); if (versOud !== null && s.vers_tot === 0) s.vers_tot = versOud; };
  if (!appAgendaKnoppenBewaar()) { terug(); return appWeiger(res, 500, 'opslaan lukte niet; probeer het zo opnieuw', 'agenda-knoppen.json'); }
  if (!appTeller('agenda', APP_AGENDA_PER_UUR, 3600000)) { terug(); return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_AGENDA_PER_UUR + '); probeer het straks opnieuw', 'grens agenda'); }   // één druk = één tel
  if (!(await appRolOk())) { terug(); return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later opnieuw', 'rol passief'); }
  if (!appKnopSleutel()) { terug(); return appWeiger(res, 503, 'de agendaknoppen zijn hier nog niet ingericht; probeer het later opnieuw', 'agenda geen sleutel'); }
  const tellen = {}, regels = [];
  let gestopt = '';
  for (let i = 0; i < te.length; i++) {
    const x = te[i];
    if (gestopt) { terugEen(x); continue; }
    const u = await appAgendaNaarN8n(x.id, knop, keuze, x.K, x.e);
    const p = u.sleutel ? 'storing' : u.pagina || (u.status === 409 ? 'gebruikt' : 'geen antwoord');
    tellen[p] = (tellen[p] || 0) + 1;
    regels.push({ job_id: x.id, pagina: p, melding: u.body && u.body.melding || u.body && u.body.fout || '' });
    if (u.sleutel) gestopt = 'storing';
    else if (Date.now() - nu > APP_AGENDA_REEKS_MS && i < te.length - 1) gestopt = 'tijd';
  }
  appAgendaKnoppenBewaar();
  const n = function (k) { return tellen[k] || 0; };
  const delen = [];
  if (knop === 'ongedaan') { if (n('uitgevoerd')) delen.push('↩️ ' + n('uitgevoerd') + ' ongedaan gemaakt'); }
  else if (keuze === 'ja') { if (n('uitgevoerd')) delen.push('✅ ' + n('uitgevoerd') + ' in je agenda gezet'); }
  else if (n('afgewezen')) delen.push('❌ ' + n('afgewezen') + ' niet gedaan');
  if (n('mislukt')) delen.push('⚠️ ' + n('mislukt') + ' niet gelukt (zie de regel)');
  if (n('gebruikt')) delen.push(n('gebruikt') + ' al afgehandeld');
  if (n('verlopen')) delen.push(n('verlopen') + ' verlopen');
  if (n('geen antwoord') || n('onbekend') || n('storing')) delen.push((n('geen antwoord') + n('onbekend') + n('storing')) + ' zonder antwoord; kijk in je agenda (opnieuw drukken is veilig)');
  if (gestopt) delen.push((te.length - regels.length) + ' nog open (' + (gestopt === 'tijd' ? 'de tijd was op' : 'storing') + '); druk nog eens');
  const melding = delen.join(' · ') || 'Niets gedaan.';
  res._app.reden = 'reeks ' + knop + ' ' + keuze + ' ' + te.length + '/' + ids.length + ' -> ' + Object.keys(tellen).map(function (k) { return k + ' ' + tellen[k]; }).join(', ') + (gestopt ? ', gestopt: ' + gestopt : '');
  return appStuur(res, 200, { ok: !gestopt && regels.every(function (r) { return r.pagina === 'uitgevoerd' || r.pagina === 'afgewezen'; }), melding: melding, uitkomsten: regels, regels: stand() });
}
// ── einde wv3740 ──
  return { appAgendaReeksRoute, appAgendaReeksUit };
};
