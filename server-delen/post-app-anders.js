'use strict';
// server-delen/post-app-anders.js — uit server.js geknipt (regels 15043–15219 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CHATLOG_NIET, APP_JOB_RE, APP_KANALEN, APP_KNOP_KANALEN, APP_KNOP_RIJ_MAX, APP_KNOP_WACHT_MELD_MS, APP_PORTIE_LEES, APP_PORTIE_TABEL, DEFAULT_WS, VJU, appChatLogVoor, appEenRegel, appKlok, appKnopInRij, appKort, appLogLees, appMagBeurt, appN8nRijen, appOntmasker, appRolOk, appSha, appSleutelMasker, appStaat, appStartBeurt, appStartFout, appStuur, appTeller, appTijdKort, appUitvoer, appVjAfgeleid, appVjGekoppeld, appVjKanaal, appVjKnopStand, appVjOpmaakWeg, appVjPuntenVers, appVjRegisterVraag, appVjUitgang, appVjUitgangZet, appVragen, appWeiger, jobs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_AGENDA_MARGE_MS, appAgendaBezig, appAgendaKnop, appAgendaKnoppen
// ── wv1821 (David 28-10: "Doe meteen ELKE actie altijd ook met een 'anders' knop"): POST /app/anders ──
// Davids toelichting bij een actie die geen vraag is: een Voor jou-kaart (taak, proef, of besluit zonder werkende knoppen), een regel
// uit het actielijstje of een agendavoorstel. Body {soort: kaart|lijstje|agenda, id | datum+positie | kanaal+job_id, toelichting,
// gedaan?, anders_id?}. De pod zoekt de context zelf op (de app stuurt geen kaarttekst) en start een beurt bij wie de kaart zette:
// kaart = kanaal van de kaart (registerrij, anders appVjKanaal: privé = hoofdkanaal, de rest machinekamer), actielijstje = hoofdkanaal,
// agendavoorstel = het kanaal van dat bericht. Anders sluit niets af en beantwoordt geen vraag: geen rij in vragen.json, geen
// statuswissel. gedaan = David vinkte "Zet hem ook op Gedaan" aan; de app deed dan eerst de gewone Gedaan-route, en de pod noemt het
// alleen als hij de kaart/regel ook echt op gedaan ziet. Hoofdkanaal: chat_log zoals een knopdruk, met bevestiging knop-anders (de
// Poortwachter leest er nooit een Ja in). Rij, noodstop en verval zoals appKnop (soort knop, hooguit APP_KNOP_RIJ_MAX per kanaal).
const APP_ANDERS_PER_UUR = 30;
const APP_ANDERS_HERHAAL_MS = 10 * 60 * 1000;   // dezelfde anders_id binnen 10 min (netwerk weg na het versturen) = dezelfde beurt
appStaat.tellers.anders = appStaat.tellers.anders || [];
const APP_ANDERS_KANAALNAAM = { hoofd: 'het hoofdkanaal', machinekamer: 'de machinekamer' };
// Kanaal van een kaart: registerkanaal van de eerste registerrij (ook bij een taakkaart), anders de regel van de besluitknoppen
function appAndersKaartKanaal(p, rv, gekRij) {
  const k = rv && !rv.vraag && typeof rv.kanaalRuw === 'string' ? rv.kanaalRuw.trim().toLowerCase() : '';
  if (/^(debug|machinekamer|box)/.test(k)) return 'machinekamer';
  if (/^(hoofd|socev|auto)/.test(k)) return 'hoofd';
  return appVjKanaal(p, rv, gekRij);
}
// Het bericht met het agendavoorstel: uit het geheugen (net klaar) of uit het app-log
async function appAndersBericht(kanaal, jobId) {
  const j = jobs[jobId];
  if (j && j.app && j.app.kanaal === kanaal && j.status === 'done') { const o = appUitvoer(j); if (String(o || '').trim()) return String(o); }
  try {
    const l = (await appLogLees(kanaal)).filter(function (x) { return x.job_id === jobId; }).pop();
    if (l && String(l.antwoord || '').trim()) return String(l.antwoord);
  } catch (e) { if (!(e && e.code === 'ENOENT')) logError('app-anders', e); }
  return null;
}
async function appAnders(req, res, reg, a, s, d) {
  const soort = String(d.soort || '');
  if (['kaart', 'lijstje', 'agenda'].indexOf(soort) < 0) return appWeiger(res, 400, 'ongeldige knop', 'anders soort');
  const toel = String(d.toelichting == null ? '' : d.toelichting).replace(/\r\n?/g, '\n').trim();
  if (!toel && d.uitgang !== 'lukt_niet' && d.uitgang !== 'doe_jij') return appWeiger(res, 400, 'typ je toelichting', 'anders leeg');   // wv4194: die twee mogen zonder
  if (toel.length > 4000) return appWeiger(res, 413, 'toelichting te lang', 'anders te lang');
  if (d.gedaan !== undefined && d.gedaan !== null && typeof d.gedaan !== 'boolean') return appWeiger(res, 400, 'ongeldige knop', 'anders gedaan');
  if (d.gedaan === true && soort === 'agenda') return appWeiger(res, 400, 'een agendavoorstel kent geen Gedaan', 'anders gedaan agenda');
  // wv4194 (3C17): uitgang = de knop Gedaan, met opmerking / Lukt niet / Doe jij het op een doe-kaart; zelfde beurt als Anders
  const uitgang = d.uitgang === undefined || d.uitgang === null ? null : String(d.uitgang);
  if (uitgang !== null && (soort !== 'kaart' || !VJU || VJU.UITGANGEN.indexOf(uitgang) < 0)) return appWeiger(res, 400, 'ongeldige knop', 'anders uitgang');
  if (uitgang === 'opmerking' && d.gedaan !== true) return appWeiger(res, 400, 'ongeldige knop', 'anders opmerking zonder gedaan');
  if ((uitgang === 'lukt_niet' || uitgang === 'doe_jij') && d.gedaan === true) return appWeiger(res, 400, 'ongeldige knop', 'anders uitgang met gedaan');
  const aid = d.anders_id === undefined || d.anders_id === null ? '' : String(d.anders_id);
  if (aid && !/^[a-z0-9-]{8,64}$/.test(aid)) return appWeiger(res, 400, 'ongeldige knop', 'anders_id');
  // herhaling van hetzelfde verzoek (app kreeg geen antwoord): dezelfde beurt terug, geen tweede bericht
  const nu0 = Date.now();
  appStaat.andersIds = appStaat.andersIds || {};
  Object.keys(appStaat.andersIds).forEach(function (k) { if (nu0 - appStaat.andersIds[k].t > APP_ANDERS_HERHAAL_MS) delete appStaat.andersIds[k]; });
  const ah = aid ? appSha(a.id + ':' + aid) : null;
  if (ah && appStaat.andersIds[ah]) {
    const x = appStaat.andersIds[ah];
    if (x.job) { res._app.reden = 'anders herhaling ' + x.job; return appStuur(res, 200, { ok: true, job_id: x.job, kanaal: x.kanaal, al: true, in_rij: false }); }
    return appWeiger(res, 409, 'dit wordt al verstuurd; even geduld', 'anders herhaling bezig');
  }
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later opnieuw', 'rol passief');
  if (!appTeller('anders', APP_ANDERS_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_ANDERS_PER_UUR + ')', 'grens anders');
  const tijd = appKlok();
  const t = appOntmasker(toel);
  let kanaal, kop, ctx, socevRij, davidRij, gedaanWaar = false, reden;
  if (soort === 'kaart') {
    const id = d.id;
    if (!Number.isInteger(id) || id < 1 || id > 999999999) return appWeiger(res, 400, 'ongeldige knop', 'anders kaart id');
    let punten;
    try { punten = await appVjPuntenVers(); } catch (e) { logError('app-voor-jou', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen; probeer het zo opnieuw', 'voor-jou lezen'); }
    const p = punten.find(function (x) { return x.id === id; });
    if (!p) return appWeiger(res, 404, 'dit punt staat niet (meer) in je lijst; ververs', 'anders kaart ' + id + ' weg');
    if (uitgang) { const nee = VJU.magOp(uitgang, p.soort); if (nee) return appWeiger(res, 409, nee, 'anders uitgang ' + uitgang + ' op ' + p.soort); }
    if ((uitgang === 'lukt_niet' || uitgang === 'doe_jij') && ['open', 'later'].indexOf(p.status) < 0) return appWeiger(res, 409, 'deze kaart is al afgehandeld; ververs', 'anders uitgang dicht');
    const rv = await appVjRegisterVraag(p);
    let gekRij = null;
    if (p.soort === 'besluit') {
      let afg = {};
      try { afg = (await appVjAfgeleid(punten, Date.now())).map || {}; const gek = appVjGekoppeld(p, afg); gekRij = gek ? appVragen()[gek] || null : null; } catch (e) { gekRij = null; }
      // Opus-review wv1821 ZOU 3: een besluit waarvan de vraag nog Ja / Nee / Anders heeft, beantwoord je daar (één antwoordplek)
      const k = appVjKnopStand(p, rv, afg);
      if (!k.beantwoord && !k.elders && !k.waaromNiet) return appWeiger(res, 409, 'deze vraag beantwoord je met Ja / Nee / Anders onder de vraag', 'anders besluit met knoppen');
    }
    kanaal = appAndersKaartKanaal(p, rv, gekRij);
    // Opus-review KAN 5: alleen Davids eigen Gedaan van zojuist (niet een kaart die de ronde eerder sloot)
    gedaanWaar = d.gedaan === true && p.status === 'gedaan' && p.gesloten_door === 'david' && Date.now() - (Date.parse(p.gesloten_op || '') || 0) < APP_ANDERS_HERHAAL_MS;
    const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
    const wv = (Array.isArray(h.wv) ? h.wv : []).filter(function (x) { return Number.isInteger(Number(x)); }).slice(0, 6).map(function (x) { return 'wv' + Number(x); });
    const regSl = (Array.isArray(h.register) ? h.register : []).map(String).filter(function (x) { return x.length <= 80; }).slice(0, 1);
    const titel = appOntmasker(appVjOpmaakWeg(p.titel), 'kaart');
    kop = '[KNOP] David koos ANDERS bij de Voor jou-kaart ' + JSON.stringify(titel) + ' — toelichting: ' + t;
    ctx = '(Knopdruk op de Voor jou-kaart in de app (Overzicht, ' + APP_ANDERS_KANAALNAAM[kanaal] + ') om ' + tijd + '. Dit is Davids toelichting bij een ' + (p.soort === 'besluit' ? 'besluitkaart' : p.soort === 'proef' ? 'proefkaart' : 'taakkaart') +
      ', geen antwoord op een vraag en geen bevestiging. ' +
      (gedaanWaar ? 'David zette de kaart er zelf bij op Gedaan (de gewone knop, net vóór deze toelichting); laat hem dicht tenzij de toelichting iets anders zegt. '
        : (d.gedaan === true ? 'David vinkte "Zet hem ook op Gedaan" aan, maar de kaart staat niet op gedaan; behandel hem als open. ' : '') + 'De kaart blijft open; Anders sluit niets af. ') +
      'Kaart: punt ' + appOntmasker(String(p.sleutel || ''), 'kaart') + ' (status ' + (gedaanWaar ? 'gedaan' : String(p.status || '?')) + ')' + (rv.vraag ? ', registerrij ' + JSON.stringify(appOntmasker(rv.vraag.regSleutel, 'kaart')) : regSl.length ? ', registerrij ' + JSON.stringify(appOntmasker(regSl[0], 'kaart')) : '') + (wv.length ? ', werkvoorraad ' + wv.join(', ') : '') + '. ' +
      'Lees de toelichting als Davids woorden bij precies deze kaart en handel ernaar: past hij de opdracht aan, neem dat mee (een werkvoorraadrij die op deze kaart wacht krijgt de toelichting erbij); ' +
      'zegt hij dat iets af of niet meer nodig is, zet de kaart dan zelf goed. Antwoord David kort in dit gesprek.)';
    socevRij = 'Voor jou-kaart ' + JSON.stringify(titel);
    davidRij = 'Anders (knop bij een Voor jou-kaart in de app' + (gedaanWaar ? ', kaart op Gedaan gezet' : '') + ') bij ' + JSON.stringify(titel) + ' — toelichting: ' + t;
    reden = 'anders kaart #' + id + ' -> ' + kanaal + (gedaanWaar ? ' (gedaan)' : '');
    if (uitgang) {   // wv4194: eigen kop en uitleg; de kaartregel (punt, registerrij, werkvoorraad) blijft dezelfde
      const kaartRegel = 'Kaart: punt ' + appOntmasker(String(p.sleutel || ''), 'kaart') + ' (status ' + (gedaanWaar ? 'gedaan' : String(p.status || '?')) + ')' + (rv.vraag ? ', registerrij ' + JSON.stringify(appOntmasker(rv.vraag.regSleutel, 'kaart')) : regSl.length ? ', registerrij ' + JSON.stringify(appOntmasker(regSl[0], 'kaart')) : '') + (wv.length ? ', werkvoorraad ' + wv.join(', ') : '') + '.';
      const bt = VJU.beurtTekst(uitgang, { titel: titel, toelichting: toel ? t : '', tijd: tijd, kanaalNaam: APP_ANDERS_KANAALNAAM[kanaal], gedaanWaar: gedaanWaar, kaartRegel: kaartRegel });
      kop = bt.kop; ctx = bt.ctx;
      const knopNaam = { opmerking: 'Gedaan, met opmerking', lukt_niet: 'Lukt niet', doe_jij: 'Doe jij het' }[uitgang];
      davidRij = knopNaam + ' (knop bij een Voor jou-kaart in de app' + (gedaanWaar ? ', kaart op Gedaan gezet' : '') + ') bij ' + JSON.stringify(titel) + (toel ? ' — ' + t : '');
      reden = uitgang + ' kaart #' + id + ' -> ' + kanaal + (gedaanWaar ? ' (gedaan)' : '');
    }
  } else if (soort === 'lijstje') {
    const datum = String(d.datum || ''), positie = typeof d.positie === 'number' ? d.positie : NaN;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || !Number.isInteger(positie) || positie < 1 || positie > 999999999) return appWeiger(res, 400, 'ongeldige knop', 'anders lijstje velden');   // wv4791: geen praktische grens (Codex MOET 1)
    let rijen;
    try { rijen = await appN8nRijen(APP_PORTIE_TABEL, null, APP_PORTIE_LEES); } catch (e) { logError('app-anders', e); return appWeiger(res, 503, 'het actielijstje is nu niet te lezen; probeer het zo opnieuw', 'anders lijstje lezen'); }
    const rij = rijen.find(function (r) { return r && r.datum === datum && Number(r.positie) === positie; });
    if (!rij) return appWeiger(res, 404, 'deze actie ken ik niet (meer); ververs je dag', 'anders lijstje onbekend');
    kanaal = 'hoofd';
    gedaanWaar = d.gedaan === true && rij.keuze === 'gedaan' && Date.now() - (Date.parse(rij.getikt_op || '') || 0) < APP_ANDERS_HERHAAL_MS;
    const regel = appOntmasker(appKort(appSleutelMasker(String(rij.regel || rij.titel || '').replace(/^\d+\.\s*/, '')), 220), 'lijstje');
    const bron = appOntmasker(appKort(String(rij.bron || ''), 30), 'lijstje');
    kop = '[KNOP] David koos ANDERS bij een actie uit zijn actielijstje: ' + JSON.stringify(regel) + ' — toelichting: ' + t;
    ctx = '(Knopdruk bij het actielijstje in de app (Vandaag) om ' + tijd + '. Actielijstje van ' + datum + ', punt ' + positie + (bron ? ', bron ' + JSON.stringify(bron) : '') + '. ' +
      'Dit is Davids toelichting bij die actie, geen antwoord op een vraag en geen bevestiging. ' +
      (gedaanWaar ? 'David vinkte de actie er zelf bij af (✅ Gedaan, net vóór deze toelichting). '
        : (d.gedaan === true ? 'David vinkte "Zet hem ook op Gedaan" aan, maar de actie staat niet op gedaan; behandel hem als open. ' : '') + 'De actie blijft open; Anders vinkt niets af. ') +
      'Werk de bron bij naar wat David zegt (Todoist-taak, actiepunt of toezegging; via de gewone weg, niets naar buiten) en antwoord David kort in dit gesprek.)';
    socevRij = 'Actielijstje ' + datum + ', punt ' + positie + ': ' + regel;
    davidRij = 'Anders (knop bij het actielijstje in de app' + (gedaanWaar ? ', actie afgevinkt' : '') + ') bij ' + JSON.stringify(regel) + ' — toelichting: ' + t;
    reden = 'anders lijstje ' + datum + '#' + positie + (gedaanWaar ? ' (gedaan)' : '');
  } else {
    kanaal = String(d.kanaal || '');
    const id = String(d.job_id || '');
    if (!Object.hasOwn(APP_KNOP_KANALEN, kanaal) || !APP_JOB_RE.test(id)) return appWeiger(res, 400, 'ongeldige knop', 'anders agenda velden');
    const e = S.appAgendaKnoppen()[id], K = S.appAgendaKnop(id, 'uitvoeren');
    if (!e || e.kanaal !== kanaal || !K) return appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'anders agenda onbekend');
    // Opus-review wv1821 MOET 1: de echte stand van de ✅ (al uitgevoerd, bezig, verlopen of open), niet altijd "blijft staan"
    const kNu = Date.now();
    const sms = !!e.sms;   // wv3664: Anders bij een sms-voorstel
    const stand = sms ? (S.appAgendaBezig(K, kNu) ? 'De ✅ onder dat sms-voorstel wordt op dit moment uitgevoerd; wacht de uitkomst af.'
        : K.stand === 'klaar' ? 'Dat sms-voorstel is al afgehandeld' + (K.uitkomst ? ' ("' + appEenRegel(K.uitkomst, 200) + '")' : '') + '.'
        : !(kNu <= Number(K.verloopt) + S.APP_AGENDA_MARGE_MS) ? 'Dat sms-voorstel is verlopen; er is niets verstuurd.'
        : 'Er is niets verstuurd; de ✅ blijft staan. Pas het voorstel aan naar wat David zegt en zet een nieuw sms-voorstel klaar (skill sms-berichten), of laat het vallen als hij dat zegt.')
      : S.appAgendaBezig(K, kNu) ? 'De ✅ onder dat voorstel wordt op dit moment uitgevoerd; wacht de uitkomst af voor je iets aanpast.'
      : K.stand === 'klaar' ? 'De ✅ onder dat voorstel is al afgehandeld' + (K.uitkomst ? ' ("' + appEenRegel(K.uitkomst, 200) + '")' : '') + '; staat de afspraak er al, dan is een wijziging verplaatsen: leg dat voor met een nieuwe agendaknop.'
      : !(kNu <= Number(K.verloopt) + S.APP_AGENDA_MARGE_MS) ? 'De ✅ onder dat voorstel is verlopen; er is niets in de agenda gezet. Leg zo nodig een nieuw voorstel met agendaknop voor.'
      : 'De ✅ onder dat voorstel blijft staan en er verandert niets in de agenda. Pas het voorstel aan naar wat David zegt en leg het opnieuw voor met een agendaknop, of laat het vallen als hij dat zegt.';
    const bericht = await appAndersBericht(kanaal, id);
    kop = '[KNOP] David koos ANDERS bij het ' + (sms ? 'sms-voorstel' : 'agendavoorstel') + ' in jouw bericht van ' + appTijdKort(Date.parse(e.t) || Date.now()) + ' — toelichting: ' + t;
    ctx = '(Knopdruk bij het ' + (sms ? 'sms-voorstel' : 'agendavoorstel') + ' in de app om ' + tijd + (bericht ? '. Het voorstel begon met: "' + appEenRegel(bericht, 300) + '"' : '. Het bericht met het voorstel is niet meer leesbaar') + '. ' +
      'Dit is GEEN bevestiging. ' + stand + ')';
    socevRij = bericht || '(agendavoorstel)';
    davidRij = 'Anders (knop bij een ' + (sms ? 'sms-voorstel' : 'agendavoorstel') + ' in de app) — toelichting: ' + t;
    reden = 'anders ' + (sms ? 'sms ' : 'agenda ') + id + ' -> ' + kanaal;
  }
  if (!(await appMagBeurt(res, kanaal, true))) return;
  if (appKnopInRij(kanaal) >= APP_KNOP_RIJ_MAX) return appWeiger(res, 429, 'er staan al ' + APP_KNOP_RIJ_MAX + ' knopdrukken in de rij; wacht tot Socev die heeft afgehandeld', 'knop rij vol');
  if (ah && appStaat.andersIds[ah]) {   // tweede kwam tijdens het lezen (Opus-review KAN 4: staat de beurt er al, dan die)
    const x = appStaat.andersIds[ah];
    if (x.job) { res._app.reden = 'anders herhaling ' + x.job; return appStuur(res, 200, { ok: true, job_id: x.job, kanaal: x.kanaal, al: true, in_rij: false }); }
    return appWeiger(res, 409, 'dit wordt al verstuurd; even geduld', 'anders herhaling bezig');
  }
  const promptTekst = kop + '\n' + ctx;
  const chatId = APP_KANALEN[kanaal];
  const inRij = Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === chatId && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
  const drukT = Date.now();
  // chat_log pas bij de start (zoals appKnop, wv405): Davids laatste rij is dan deze toelichting, met knop-anders
  const bijStart = function () {
    const nu = Math.max(Date.now(), (appStaat.chatlogLaatsteTs || 0) + 2);
    const wacht = nu - drukT > APP_KNOP_WACHT_MELD_MS ? '\n(Deze toelichting stond tot ' + appKlok() + ' in de rij omdat Socev nog bezig was.)' : '';
    return appChatLogVoor(kanaal, [{ rol: 'socev', tekst: socevRij, ts: nu - 1 }, { rol: 'david', ts: nu, bevestiging: 'knop-anders', tekst: davidRij }])
      .then(function (gelogd) { return wacht + (gelogd ? '' : APP_CHATLOG_NIET); });
  };
  if (ah) appStaat.andersIds[ah] = { t: Date.now(), job: null, kanaal: kanaal };
  const bijVerval = function () { if (ah && appStaat.andersIds && appStaat.andersIds[ah]) delete appStaat.andersIds[ah]; };   // Opus-review KAN 6: vervallen = opnieuw sturen mag
  const knopTekst = uitgang === 'lukt_niet' ? 'Lukt niet' : uitgang === 'doe_jij' ? 'Doe jij het' : uitgang === 'opmerking' ? 'Gedaan, met opmerking' : '✎ Anders';   // wv4194
  const st = appStartBeurt(a, kanaal, promptTekst, { soort: 'knop', bijStart: bijStart, bijVerval: bijVerval, anders: toel || undefined,   // wv4843: Davids eigen toelichting (doorgeefregel)
    tekst: knopTekst + (toel ? ': ' + toel : '') + ' — bij ' + (soort === 'kaart' ? 'de kaart ' : soort === 'lijstje' ? 'de actie ' : 'het agendavoorstel ') + (soort === 'agenda' ? '' : socevRij.replace(/^(Voor jou-kaart |Actielijstje [^:]*: )/, '')) });
  if (!st.job_id) { if (ah) delete appStaat.andersIds[ah]; return appStartFout(res, st); }
  if (ah) appStaat.andersIds[ah].job = st.job_id;
  if (uitgang) appVjUitgangZet(d.id, uitgang, st.job_id);   // wv4194: Socev kijkt ernaar / Socev doet het, zolang deze beurt loopt
  res._app.reden = reden + ' -> ' + st.job_id + (inRij ? ' (in de rij)' : '');
  appStuur(res, 200, { ok: true, job_id: st.job_id, kanaal: kanaal, in_rij: inRij, uitgang: uitgang ? appVjUitgang(d.id) || undefined : undefined });
}
  return { appAnders, appAndersBericht };
};
