'use strict';
// server-delen/agenda-n8n.js — uit server.js geknipt (regels 19687–19769 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_AGENDA_GEEN_ANTWOORD, APP_AGENDA_MARGE_MS, APP_AGENDA_NONCE_RE, APP_AGENDA_ONGEDAAN_MS, APP_AGENDA_PER_UUR, APP_AGENDA_SOORTEN, APP_AGENDA_UITKOMST, APP_AGENDA_VERLOPEN, APP_JOB_RE, APP_KANALEN, appAgendaBezig, appAgendaKnop, appAgendaKnopBody, appAgendaKnopN8n, appAgendaKnoppen, appAgendaKnoppenBewaar, appAgendaLink, appAgendaPlat, appAgendaVorm, appKnopSleutel, appRolOk, appSmsKnop, appStuur, appTeller, appVersOk, appWeiger, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): homeyFlowKnop
// ── einde wv3668 ──
// Volgorde (contract wv315; synchroon tot en met bezig, Fable #11): velden, entry, kanaal, knop, bezig, klaar, verlopen,
// vingerafdruk (verbruikt), bezig + bewaren, grens, rol, sleutel; dan n8n.
async function appAgendaRoute(req, res, a, s, d) {
  const kanaal = String(d.kanaal || ''), id = String(d.job_id || ''), knop = String(d.knop || ''), keuze = String(d.keuze || '');
  if (!Object.hasOwn(APP_KANALEN, kanaal) || !APP_JOB_RE.test(id) || APP_AGENDA_SOORTEN.indexOf(knop) < 0 || ['ja', 'nee'].indexOf(keuze) < 0) return appWeiger(res, 400, 'ongeldige knop', 'agenda velden');
  if (keuze === 'nee' && knop !== 'uitvoeren') return appWeiger(res, 400, 'ongedaan maken kent geen ❌', 'agenda nee bij ongedaan');
  const e = appAgendaKnoppen()[id];
  if (!e) return appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'agenda onbekend');
  if (e.kanaal !== kanaal) return appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'agenda ander kanaal');
  const K = appAgendaKnop(id, knop);
  if (!K) return appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'agenda geen ' + knop);
  const nu = Date.now();
  if (appAgendaBezig(K, nu)) { res._app.reden = 'agenda bezig'; return appStuur(res, 409, { ok: false, fout: 'hier ben ik al mee bezig; even geduld', bezig: true }); }
  if (K.stand === 'klaar') {
    res._app.reden = 'agenda al afgehandeld';
    const t = 'Al afgehandeld: ' + (K.uitkomst || 'zie je agenda');
    return appStuur(res, 409, { ok: false, fout: t, melding: t, al_afgehandeld: true, agenda: appAgendaVorm(e, nu) });
  }
  if (!(nu <= Number(K.verloopt) + APP_AGENDA_MARGE_MS)) { res._app.reden = 'agenda verlopen'; return appStuur(res, 410, { ok: false, fout: APP_AGENDA_VERLOPEN, melding: APP_AGENDA_VERLOPEN, verlopen: true, agenda: appAgendaVorm(e, nu) }); }
  // ✅ en ↩️: verse vingerafdruk, controleren én verbruiken vóór de eerste await (twee tabbladen = niet twee drukken; wv135 #5)
  let versOud = null;
  if (keuze === 'ja' && !e.homey_flow) {   // wv4826: lampflow-voorstel zonder verse vingerafdruk (ontwerp § 3: alleen lampen-uit in eigen flows, één tik terug)
    if (!appVersOk(a, s)) { res._app.reden = 'agenda, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    versOud = s.vers_tot; s.vers_tot = 0;
  }
  const vorig = { stand: K.stand, sinds: K.sinds === undefined ? null : K.sinds };
  K.stand = 'bezig'; K.sinds = nu;
  // Alles terug (stand, vingerafdruk) als er niets naar n8n gaat
  const terug = function () {
    const K2 = appAgendaKnop(id, knop);
    if (K2 && K2.stand === 'bezig' && K2.sinds === nu) { K2.stand = vorig.stand; K2.sinds = vorig.sinds; appAgendaKnoppenBewaar(); }
    if (versOud !== null && s.vers_tot === 0) s.vers_tot = versOud;
  };
  if (!appAgendaKnoppenBewaar()) { terug(); return appWeiger(res, 500, 'opslaan lukte niet; probeer het zo opnieuw', 'agenda-knoppen.json'); }
  if (!appTeller('agenda', APP_AGENDA_PER_UUR, 3600000)) { terug(); return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_AGENDA_PER_UUR + '); probeer het straks opnieuw', 'grens agenda'); }
  if (!(await appRolOk())) { terug(); return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later opnieuw', 'rol passief'); }
  if (e.sms) {   // wv3664: sms-voorstel; zonder de sms-code in deze versie (vm-knipsel, terugrol) nooit naar Agenda-knoppen
    if (typeof appSmsKnop === 'function') return appSmsKnop(res, id, knop, keuze, terug);
    terug(); return appWeiger(res, 503, 'versturen van sms zit niet in deze versie van de pod', 'sms ontbreekt');
  }
  if (e.homey_flow) {   // wv4826: lampflow-voorstel; zonder homey.js in deze versie nooit naar Agenda-knoppen
    if (typeof S.homeyFlowKnop === 'function') return S.homeyFlowKnop(res, id, knop, keuze, terug);
    terug(); return appWeiger(res, 503, 'lampflows aanpassen zit niet in deze versie van de pod', 'homey-flow ontbreekt');
  }
  if (!appKnopSleutel()) { terug(); return appWeiger(res, 503, 'de agendaknoppen zijn hier nog niet ingericht; probeer het later opnieuw', 'agenda geen sleutel'); }
  const u = await appAgendaNaarN8n(id, knop, keuze, K, e);   // wv3740: gedeeld met de reekskaart
  res._app.reden = u.reden;
  return appStuur(res, u.status, u.body);
}
// wv3740: vanaf de aanroep van Agenda-knoppen, voor één knop die deze druk al op bezig zette (losse ✅ én elke regel van een reeks).
// Geeft { status, reden, body, pagina?, sleutel? }; schrijft zelf niets naar de app.
async function appAgendaNaarN8n(id, knop, keuze, K, e) {
  let j = null, fout = null;
  try { j = await appAgendaKnopN8n(appAgendaKnopBody(K, keuze)); } catch (x) { fout = x; }   // wv3687: h en t bij een kaart
  const pagina = j && typeof j.pagina === 'string' ? j.pagina : '';
  // Opnieuw opzoeken na het wachten (de cache kan intussen herladen zijn); de bezig-stand van déze druk wordt de uitkomst
  const e2 = appAgendaKnoppen()[id] || e, K2 = appAgendaKnop(id, knop) || K;
  const open = function (uitkomst) { K2.stand = 'open'; K2.sinds = null; if (uitkomst) K2.uitkomst = uitkomst; appAgendaKnoppenBewaar(); };
  if (!fout && pagina === 'sleutel') {
    // Fable wv173 M1: n8n kent de sleutel niet (geroteerd zonder de vingerafdruk in Knop lezen bij te werken) -> storing, geen "onbekend"
    open(null);
    logError('app-agenda', new Error('Agenda-knoppen weigert de sleutel van het schrijfluik (vingerafdruk in Knop lezen bijwerken?)'));
    return { status: 503, reden: 'agenda sleutel', sleutel: true, body: { ok: false, fout: 'de agendaknoppen zijn hier nu niet ingericht; probeer het later opnieuw' } };
  }
  if (fout || !Object.hasOwn(APP_AGENDA_UITKOMST, pagina)) {
    // Time-out, 5xx of geen leesbaar antwoord: de claim kan al gebeurd zijn. Open laten (n8n weigert een tweede claim) en zeggen
    // dat opnieuw drukken veilig is; de vingerafdruk blijft verbruikt. 503, geen 502: de app leest 502/504 als "pod weg".
    open(APP_AGENDA_GEEN_ANTWOORD);
    const waarom = fout ? (/timeout|abort/i.test(String(fout.name) + ' ' + String(fout.message)) ? 'time-out' : (String(fout.message).match(/http \d{3}|sleutel ontbreekt|niet gevonden/) || ['onleesbaar'])[0]) : 'onbekende pagina';
    logError('app-agenda', new Error('Agenda-knoppen gaf geen bruikbaar antwoord (' + waarom + ')'));
    return { status: 503, reden: 'agenda ' + knop + ' ' + keuze + ' -> geen antwoord (' + waarom + ')', body: { ok: false, fout: APP_AGENDA_GEEN_ANTWOORD, melding: APP_AGENDA_GEEN_ANTWOORD, agenda: appAgendaVorm(e2) } };
  }
  const tekst = appAgendaPlat(j.tekst);
  const uitkomst = pagina === 'uitgevoerd' ? '✅ ' + (tekst || 'Gedaan.') : pagina === 'mislukt' ? '⚠️ ' + (tekst || 'Niet gelukt.') : APP_AGENDA_UITKOMST[pagina];
  // Fable-review diff wv315 #4: kwam een eerdere druk intussen terug met "uitgevoerd", dan overschrijft een latere "gebruikt" dat niet
  if (pagina === 'gebruikt' && K2.stand === 'klaar' && K2.pagina === 'uitgevoerd') {
    return { status: 409, reden: 'agenda ' + knop + ' ' + keuze + ' -> gebruikt (al uitgevoerd)', body: { ok: false, al_afgehandeld: true, fout: 'Al afgehandeld: ' + K2.uitkomst, melding: 'Al afgehandeld: ' + K2.uitkomst, agenda: appAgendaVorm(e2) } };
  }
  K2.stand = 'klaar'; K2.sinds = null; K2.pagina = pagina; K2.uitkomst = uitkomst;
  K2.link = pagina === 'uitgevoerd' ? appAgendaLink(j.link) : null;   // wv3703 (besluit nr 353): Open in Google Agenda
  // Na plaatsen of wijzigen maakt n8n een ongedaan-rij: ↩️ bij hetzelfde bericht, 24 u (ook na een ↩️ die zelf weer een wijziging was)
  if (typeof j.ongedaan_nonce === 'string' && APP_AGENDA_NONCE_RE.test(j.ongedaan_nonce))
    e2.knoppen.ongedaan = { nonce: j.ongedaan_nonce, verloopt: Date.now() + APP_AGENDA_ONGEDAAN_MS, stand: 'open', sinds: null, pagina: null, uitkomst: knop === 'ongedaan' ? uitkomst : null };
  appAgendaKnoppenBewaar();   // mislukt: gelogd; de stand in het geheugen geldt tot een herstart
  return { status: 200, reden: 'agenda ' + knop + ' ' + keuze + ' -> ' + pagina, pagina: pagina, body: { ok: pagina === 'uitgevoerd' || pagina === 'afgewezen', pagina: pagina, melding: uitkomst, agenda: appAgendaVorm(e2) } };
}
  return { appAgendaNaarN8n, appAgendaRoute };
};
