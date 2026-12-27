'use strict';
// server-delen/geef-iemand.js — uit server.js geknipt (regels 12448–12579 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_ACTIES_PER_UUR, APP_ACTIE_KEUZE, APP_BEURTEN_PER_UUR, APP_CHATLOG_NIET, APP_KANALEN, APP_KNOP_RIJ_MAX, APP_KNOP_WACHT_MELD_MS, APP_PORTIE_LEES, APP_PORTIE_TABEL, APP_VOORWERK_KNOP_WF, DEFAULT_WS, appActies, appActiesNu, appChatLogVoor, appKlok, appKnopInRij, appKnopSleutel, appKort, appN8nRijen, appOntmasker, appRolOk, appStaat, appStartBeurt, appStuur, appTeller, appWebhookUrl, appWeiger, appYmd, appYmdPlus, jobs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): DL_LIJSTJE, KK_MOD, appActieRegel, appSha, appSleutelMasker, dlVerwerkStil, kkVerwerkStil
// ── Geef door aan iemand (wv4132, besluitenpagina nr 449 = 3C149, David Ja 25-11-2026 22:05; review Een 9 - nachtwachters § F4) ──
// Geef door kan sinds wv4132 een naam en een weg (mail/WhatsApp) meekrijgen. De tik gaat zoals altijd naar AI - Voorwerk-knoppen (met aan):
// een actiepunt (actie_state) krijgt die eigenaar (weg uit Davids lijstje, Loopt nog › Wacht op anderen; de Actie-Bewaker volgt hem en legt
// hem terug bij David als hij blijft liggen), een taak, belofte of deadline komt zoals voorheen over een week terug met "doorgegeven aan X".
// Daarna start de pod één knopbeurt bij Socev in het hoofdkanaal: hij zet het conceptbericht klaar (Gmail-concept in Davids stem, of de
// WhatsApp-tekst om te kopiëren). Niets wordt verstuurd: David verstuurt zelf. Zonder aan/via werkt de knop zoals vóór wv4132.
const APP_GD_VIA = { mail: 'mail', whatsapp: 'WhatsApp' };
function appGeefDoorVelden(d) {
  const schoon = function (v, nl) { return String(v == null ? '' : v).replace(/\p{Cf}/gu, '').normalize('NFKC').replace(nl ? /[\u0000-\u0009\u000b-\u001f\u007f]+/g : /[\u0000-\u001f\u007f]+/g, ' ').replace(/[ \t]+/g, ' ').trim(); };
  const aan = schoon(d.aan).replace(/[‖|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (typeof d.aan !== 'string' || aan.length < 2) return { fout: 'vul in aan wie je het doorgeeft' };
  if (aan.length > 60) return { fout: 'die naam is te lang (hooguit 60 tekens)' };
  // Codex ZOU 1: Kies portie (vanDavid) en Loopt nog lezen "David…" als David zelf; zo'n naam zou in zijn lijstje blijven
  if (/^david(?:$|\s*[(\/+;,&]|\s+(?:en|of|met)\b)/i.test(aan)) return { fout: 'vul de naam van de ander in (niet David zelf)' };
  if (!Object.hasOwn(APP_GD_VIA, String(d.via || ''))) return { fout: 'kies mail of WhatsApp' };
  if (d.erbij !== undefined && d.erbij !== null && typeof d.erbij !== 'string') return { fout: 'ongeldige knop' };
  const erbij = schoon(d.erbij, true).replace(/\n{3,}/g, '\n\n');
  if (erbij.length > 500) return { fout: 'je toelichting is te lang (hooguit 500 tekens)' };
  return { aan: aan, via: String(d.via), erbij: erbij };
}
// De conceptbeurt; geeft {job_id, in_rij} of {fout: tekst voor David}. Geen appMagBeurt: die schrijft zelf een weigering, en de tik is al gelukt.
function appGeefDoorBeurt(a, rij, datum, positie, gd) {
  const kanaal = 'hoofd';
  if (appKnopInRij(kanaal) >= APP_KNOP_RIJ_MAX) return { fout: 'er staan al ' + APP_KNOP_RIJ_MAX + ' knopdrukken voor Socev in de rij' };
  if (!appTeller('beurt', APP_BEURTEN_PER_UUR, 3600000)) return { fout: 'te veel berichten aan Socev dit uur' };
  const regel = appOntmasker(appKort(S.appSleutelMasker(String(rij.regel || rij.titel || '').replace(/^\d+\.\s*/, '')), 220), 'lijstje');
  const bron = appOntmasker(appKort(String(rij.bron || ''), 30), 'lijstje');
  const aan = appOntmasker(gd.aan, 'lijstje'), erbij = gd.erbij ? appOntmasker(gd.erbij, 'lijstje') : '';
  const mail = gd.via === 'mail', actiepunt = rij.bron === 'actie_state', tijd = appKlok();
  const kop = '[KNOP] David koos GEEF DOOR bij een actie uit zijn actielijstje: ' + JSON.stringify(regel) + ' — aan ' + JSON.stringify(aan) + ', via ' + APP_GD_VIA[gd.via] + (erbij ? ' — erbij: ' + erbij : '');
  const ctx = '(Knopdruk bij het actielijstje in de app (Vandaag) om ' + tijd + '. Actielijstje van ' + datum + ', punt ' + positie + (bron ? ', bron ' + JSON.stringify(bron) : '') + '. ' +
    (actiepunt ? 'De knop zette het actiepunt al op naam van ' + JSON.stringify(aan) + ' (Loopt nog › Wacht op anderen); de Actie-Bewaker kijkt over een week of het gebeurd is en legt het anders aan David voor. '
      : 'De actie komt over een week terug in zijn lijstje om te zien of het gebeurd is. ') +
    'Zet een conceptbericht klaar waarmee David deze actie aan ' + JSON.stringify(aan) + ' overdraagt: wat er moet gebeuren, waarom en wanneer (uit de bron van de actie' + (erbij ? ' en wat David erbij schreef' : '') + '), kort en in Davids eigen stem (skill mijn-mailstem); neem een datum of termijn alleen letterlijk over uit de bron (of uit wat David erbij schreef) en laat hem anders weg. ' +
    (mail ? 'Mail: zoek het adres op (skill contacten-opzoeken) en zet een Gmail-concept klaar (skill mailconcept-aanmaken); loopt het contact met deze persoon via doktersmaten of het praktijkadres in Outlook, geef dan de kale tekst om te plakken. '
      : 'WhatsApp: geef alleen de tekst om te kopiëren in een codeblok, met het nummer erbij als je het vindt (skill contacten-opzoeken). ') +
    'Verstuur nooit zelf; David verstuurt. Weet je niet zeker wie dit is of vind je geen adres of nummer, zet de tekst dan toch klaar en zeg dat in één zin. Antwoord David kort: waar het concept staat.)';
  const socevRij = 'Actielijstje ' + datum + ', punt ' + positie + ': ' + regel;
  const davidRij = 'Geef door (knop bij het actielijstje in de app) aan ' + aan + ' via ' + APP_GD_VIA[gd.via] + ' bij ' + JSON.stringify(regel) + (erbij ? ' — erbij: ' + erbij : '');
  const drukT = Date.now();
  const bijStart = function () {
    const nu = Math.max(Date.now(), (appStaat.chatlogLaatsteTs || 0) + 2);
    const wacht = nu - drukT > APP_KNOP_WACHT_MELD_MS ? '\n(Deze knopdruk stond tot ' + appKlok() + ' in de rij omdat Socev nog bezig was.)' : '';
    return appChatLogVoor(kanaal, [{ rol: 'socev', tekst: socevRij, ts: nu - 1 }, { rol: 'david', ts: nu, bevestiging: 'knop-anders', tekst: davidRij }])
      .then(function (gelogd) { return wacht + (gelogd ? '' : APP_CHATLOG_NIET); });
  };
  const chatId = APP_KANALEN[kanaal];
  const inRij = Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === chatId && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
  const st = appStartBeurt(a, kanaal, kop + '\n' + ctx, { soort: 'knop', bijStart: bijStart, tekst: '↪ Geef door aan ' + gd.aan + ' (' + APP_GD_VIA[gd.via] + '): ' + regel });
  if (!st.job_id) return { fout: st.fout === 'noodstop' ? 'Socev staat stil (noodstop)' : 'Socev kon de beurt niet starten' };
  return { job_id: st.job_id, in_rij: inRij };
}
appStaat.tellers.actie = appStaat.tellers.actie || [];
async function appVoorwerkKnop(body) {
  const geheim = appKnopSleutel();
  if (!geheim) throw new Error('voorwerkknop: sleutel ontbreekt');
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(APP_VOORWERK_KNOP_WF, 'Knop (app)', 'voorwerkKnopUrl', poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-socev-sleutel': geheim },
      body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    if (r.status === 404 && poging === 0) continue;
    if (!r.ok) throw new Error('voorwerkknop http ' + r.status);
    return r.json();
  }
  throw new Error('voorwerkknop niet gevonden');
}
async function appActieRoute(req, res, a, d) {
  const datum = String(d.datum || ''), positie = typeof d.positie === 'number' ? d.positie : NaN, keuze = String(d.keuze || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || !Number.isInteger(positie) || positie < 1 || positie > 999999999 || !Object.hasOwn(APP_ACTIE_KEUZE, keuze)) return appWeiger(res, 400, 'ongeldige knop', 'actie velden');   // wv3710: weekstapel 11…; wv4791: daglijst zonder maximum, groepen erna (geen praktische grens, Codex MOET 1)   // hasOwn: geen 'constructor'
  const tot = keuze === 'later_datum' ? String(d.tot || '') : '';
  // wv4132: Geef door met naam en weg; zonder aan en via de oude knop (7 dagen later, geen concept)
  let gd = null;
  if (keuze === 'geef_door' && (d.aan !== undefined || d.via !== undefined)) {
    gd = appGeefDoorVelden(d);
    if (gd.fout) return appWeiger(res, 400, gd.fout, 'actie geef door');
  }
  if (keuze === 'later_datum') {   // n8n (Rij toetsen) toetst dezelfde grens nog eens
    const v = appYmd(Date.now());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tot) || !isFinite(Date.parse(tot + 'T12:00:00Z')) || appYmdPlus(tot, 0) !== tot || tot <= v || tot > appYmdPlus(v, 90)) return appWeiger(res, 400, 'kies een datum vanaf morgen en hooguit 90 dagen vooruit', 'actie datum');
  }
  if (!appTeller('actie', APP_ACTIES_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_ACTIES_PER_UUR + '); probeer het straks opnieuw', 'grens actie');
  if (!appKnopSleutel()) return appWeiger(res, 503, 'de knoppen zijn hier nog niet ingericht; probeer het later opnieuw', 'actie geen sleutel');
  let rijen;
  try { rijen = await appN8nRijen(APP_PORTIE_TABEL, null, APP_PORTIE_LEES); } catch (e) { logError('app-actie', e); return appWeiger(res, 503, 'het actielijstje is nu niet te lezen; probeer het zo opnieuw', 'actie lezen'); }
  const rij = rijen.find(function (r) { return r && r.datum === datum && Number(r.positie) === positie; });
  if (!rij || !/^[0-9a-f]{32}$/.test(String(rij.nonce || ''))) return appWeiger(res, 404, 'deze actie ken ik niet (meer); ververs je dag', 'actie onbekend');
  // wv4793 (Codex MOET 1): uit de rit-ronde komt de tekst_id van de regel mee die David hoorde; hij moet op deze verse rij slaan (dezelfde
  // datum, positie en regel), anders zou een tussentijds vervangen regel op die positie worden afgevinkt. Zonder tekst_id (de app) als vroeger.
  if (d.tekst_id !== undefined) {
    let tid = null;
    try { tid = S.appSha('actie\n' + datum + '\n' + positie + '\n' + S.appActieRegel(rij, Date.now()).regel).slice(0, 8); } catch (e) { logError('app-actie', e); }
    if (!/^[a-f0-9]{8}$/.test(String(d.tekst_id)) || tid !== d.tekst_id) {
      res._app.reden = 'actie ' + keuze + ' ' + datum + '#' + positie + ' -> tekst gewijzigd';
      return appStuur(res, 409, { ok: false, fout: 'deze actie is intussen veranderd; ververs je dag', tekst_gewijzigd: true });
    }
  }
  // wv456 verwees hier naar Telegram; sinds wv3909 (fase 1h, bouwplan § 4.2 punt 6) is Telegram geen noodingang meer: gewone taal
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de andere kant; probeer het zo opnieuw', 'rol passief');
  // wv452: message_id 0 = het lijstje ging alleen naar de app (geen Telegram-bericht om bij te werken); n8n toetst nonce en status zelf
  const mid = Number(rij.message_id) > 0 ? Number(rij.message_id) : 0;
  let j;
  try { j = await appVoorwerkKnop(Object.assign({ nonce: rij.nonce, keuze: APP_ACTIE_KEUZE[keuze], message_id: mid }, tot ? { tot: tot } : {}, gd ? { aan: gd.aan } : {})); } catch (e) {
    logError('app-actie', e);
    // Bij een time-out kan de tik toch zijn doorgegaan: niet "mislukt" zeggen, wel laten nakijken
    // 503, geen 502: de app leest 502/504 als "Socev niet bereikbaar"
    return appWeiger(res, 503, /timeout|abort/i.test(String(e && (e.name + ' ' + e.message))) ? 'geen antwoord van de knoppen; kijk zo bij Ververs of het gelukt is' : 'de knoppen reageren nu niet; probeer het zo opnieuw', 'actie n8n');
  }
  // Fable wv173 M1: n8n kent de sleutel niet (geroteerd zonder de vingerafdruk in Voorwerk-knoppen bij te werken) -> niet als
  // "deze knop ken ik niet" tonen, maar als storing laten zien en in de Foutmelder-route van de pod loggen
  if (j && j.uitkomst === 'sleutel') {
    logError('app-actie', new Error('AI - Voorwerk-knoppen weigert de sleutel van het schrijfluik (vingerafdruk in Knop lezen bijwerken?)'));
    return appWeiger(res, 503, 'de knoppen zijn hier nu niet ingericht; probeer het later opnieuw', 'actie sleutel');
  }
  const uitkomst = ['ok', 'al_afgehandeld', 'weg', 'geweigerd', 'bezig', 'mislukt'].indexOf(j && j.uitkomst) >= 0 ? j.uitkomst : 'onbekend';
  let melding = appKort(j && j.popup || 'Onbekend antwoord van de knoppen; kijk bij Ververs.', 200);
  res._app.reden = 'actie ' + keuze + ' ' + datum + '#' + positie + ' -> ' + uitkomst;
  // wv4132: na een gelukte Geef door de conceptbeurt bij Socev (een mislukte start maakt de tik niet ongedaan)
  let concept = null;
  if (uitkomst === 'ok' && gd) {
    try { concept = appGeefDoorBeurt(a, rij, datum, positie, gd); } catch (e) { logError('app-actie', e); concept = { fout: 'Socev kon de beurt niet starten' }; }
    melding += concept.job_id ? ' Socev zet het concept ' + (gd.via === 'mail' ? 'als Gmail-concept' : 'voor WhatsApp') + ' klaar; je ziet het in het gesprek.'
      : ' Het concept kon ik niet klaarzetten (' + concept.fout + '); vraag het Socev in het gesprek.';
    res._app.reden += concept.job_id ? ' concept ' + concept.job_id : ' concept niet: ' + concept.fout;
  }
  // wv3707: een tik op een deadline-regel werkt het register bij zodra ↩️ niet meer kan (deadline-lijstje.js)
  if (uitkomst === 'ok' && rij.bron === 'deadline' && S.DL_LIJSTJE) setTimeout(function () { S.dlVerwerkStil('tik'); }, S.DL_LIJSTJE.TIK_RUST_MS + 10000).unref();
  // wv4038 (3C63): Gedaan op een gekoppelde klus sluit na de ↩️-tijd ook de andere plekken (koppel-klus.js)
  if (uitkomst === 'ok' && keuze === 'gedaan' && S.KK_MOD && String(rij.koppel_json || '[]') !== '[]') setTimeout(function () { S.kkVerwerkStil('tik'); }, S.KK_MOD.TIK_RUST_MS + 15000).unref();
  // Verse stand van het lijstje terug, en het geheugen van Vandaag bijwerken (anders toont Ververs 3 min de oude stand)
  let acties = null;
  try {
    // Fable wv173 K1: loopt er net een verversing, eerst die afwachten; anders overschrijft haar (oudere) stand de onze
    const lopend = appStaat.vandaag && appStaat.vandaag.bezig;
    if (lopend) await lopend.catch(function () {});
    const vers = await appN8nRijen(APP_PORTIE_TABEL, null, APP_PORTIE_LEES);
    const vandaag = appYmd(Date.now());
    acties = appActies(vers, vandaag);
    const c = appStaat.vandaag;
    if (c && c.data && c.data.vandaag === vandaag) c.data.acties = acties;
  } catch (e) { logError('app-actie', e); if (appStaat.vandaag) appStaat.vandaag.data = null; }
  appStuur(res, 200, Object.assign({ ok: uitkomst === 'ok', uitkomst: uitkomst, melding: melding, acties: appActiesNu(acties) }, concept ? { concept: concept.job_id ? { job_id: concept.job_id, kanaal: 'hoofd', in_rij: !!concept.in_rij } : { fout: concept.fout } } : {}));
}
  return { appActieRoute };
};
