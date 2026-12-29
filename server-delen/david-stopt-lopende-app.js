'use strict';
// server-delen/david-stopt-lopende-app.js — uit server.js geknipt (regels 8948–9319 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_ANTWOORD_OP_KANALEN, APP_ANTWOORD_OP_MS, APP_KANALEN, APP_KNOP_RIJ_MAX, APP_KNOP_WACHT_MELD_MS, APP_RIJ_GETYPT_MAX, CODE_APPS, DEFAULT_WS, appKlok, appKnopInRij, appLogLees, appMagBeurt, appOntmasker, appRijAan, appStaat, appStartBeurt, appStartFout, appStuur, appUitvoer, appVastJaDicht, appVersOk, appVraagKnoppenVeld, appVraagUit, appVraagVan, appVragen, appVragenSchrijf, appWeiger, beurtStappen, beurtStroom, codeIdVanKanaal, crypto, jobs, logError, nu, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_CHATLOG_NIET, APP_JOB_RE, DOORBOUW_KNOP, VOORPOST, appAgendaKnoppen, appAgendaVorm, appBewaardVan, appChatLogVoor, appGezienDoor, appKlapVoor, appNietGezien, appOpenUitslag, appOpenVoor, appReacties, appVjSluitGekoppeld, appYmd, doorbouwLuikKan, doorbouwVraagVeld, doorgeefHerken, doorgeefKnop, doorgeefZelf, doorgeefZelfKan, klusArchief, klusArchiefAan, voorpostUitslagVeld
// ── wv4698 (A3, systeemreview: "in het gesprek zit geen knop om een lopend antwoord te stoppen"): David stopt een lopende app-beurt ──
// POST /app/beurt/stop {kanaal, job_id}: alleen een app-beurt van dat kanaal die nu loopt; dezelfde stopingang als de noodknop (wv3083:
// procesgroep SIGTERM, daarna SIGKILL). Het antwoord wordt "Je stopte dit antwoord na N min." Een beurt in de rij heeft al Haal terug (wv628).
function appBeurtStop(req, res, a, d) {
  const id = String(d.job_id || ''), kanaal = String(d.kanaal || '');
  if (!S.APP_JOB_RE.test(id)) return appWeiger(res, 400, 'job_id ontbreekt', 'job_id');
  const j = jobs[id];
  if (!j || !j.app || j.app.kanaal !== kanaal) return appWeiger(res, 404, 'dit antwoord loopt niet (meer)', 'stop onbekend');
  if (j.status !== 'running' || !j.progress || typeof j.progress.stoppen !== 'function') {
    res._app.reden = 'stop: niet lopend ' + id + ' (' + j.status + ')';
    return appStuur(res, 409, { ok: false, fout: j.status === 'done' ? 'Het antwoord is al klaar.' : 'Het antwoord is nog niet begonnen; haal het terug als je het niet meer wilt.', status: j.status });
  }
  if (j.noodknop) return appStuur(res, 200, { ok: true, al: true });
  const t = Date.now();
  j.noodknop = { door: 'david', t: t };
  try { j.progress.stoppen(); } catch (e) { logError('beurt-stop', e); delete j.noodknop; return appWeiger(res, 500, 'Stoppen lukte niet; het antwoord loopt nog.', 'stop fout'); }
  schrijfLog(JSON.stringify({ t: new Date(t).toISOString(), soort: 'beurt-stop', job_id: id, kanaal: kanaal, apparaat: a.id, liep_s: Math.round((t - (j.started || j.created || t)) / 1000) }));
  res._app.reden = 'stop ' + id;
  appStuur(res, 200, { ok: true });
}

// wv405: een knopdruk staat in de rij tot zijn beurt start (antwoord.job; gestart pas bij de start). Is die job weg zonder
// gestart te zijn én was de druk van vóór deze processtart (pod herstart vóór de start), dan is de druk verloren: de vraag telt
// weer als open, zodat David opnieuw kan drukken. Binnen één proces verdwijnt een wachtende job niet stil (bijVerval); een
// mislukte gestart-schrijf mag een afgehandelde Ja na de jobopruiming dus niet heropenen (Fable-diffreview wv405 #3).
// Naar buiten alleen de vier velden van vóór wv405.
const APP_PROCES_START = Date.now();
function appAntwoord(r) {
  const x = r && r.antwoord;
  if (!x) return null;
  if (x.job && x.gestart !== true && !jobs[x.job] && Date.parse(x.t) < APP_PROCES_START) return null;
  return { keuze: x.keuze, t: x.t, apparaat: x.apparaat, vingerafdruk: x.vingerafdruk, tekst: x.keuze === 'eigen' ? x.tekst : undefined };   // wv4179
}
function appBeantwoord(jobId, hash) {
  try { return appAntwoord(appVragen()[jobId + ':' + hash]); } catch (e) { return null; }
}
// Alleen als de rij nog bij déze beurt hoort (een latere druk na een verloren druk heeft een eigen job).
function appKnopRijZet(sleutel, jobId, f) {
  try {
    const w = appVragen();
    if (!w[sleutel] || !w[sleutel].antwoord || w[sleutel].antwoord.job !== jobId) return;
    f(w[sleutel]); appVragenSchrijf(w);
  } catch (e) { logError('app-vragen', e); }
}
function appDoorbouwVraag(jobId, vraag, bericht) {   // wv3810: zie doorbouwVraagVeld
  try { const v = appVragen()[jobId + ':' + vraag.hash]; return v ? S.doorbouwVraagVeld(v, vraag.tekst, bericht) : undefined; } catch (e) { return undefined; }
}
function appVraagKnoppenVan(jobId, hash) {   // wv4179
  try { return appVraagKnoppenVeld(appVragen()[jobId + ':' + hash]); } catch (e) { return undefined; }
}
function appVraagGevoelig(jobId, hash) {
  try { const v = appVragen()[jobId + ':' + hash]; return !v || v.gevoelig !== false; } catch (e) { return true; }
}

// wv3824 (nr 452 stap 2): {deel} voor /app/uitslag zolang de beurt loopt; leeg (oude pod-module weg, geen tekst, alles weggeknipt) = geen veld.
function appDeelVeld(j) {
  if (typeof beurtStroom === 'undefined' || !beurtStroom || !j || !j.progress || typeof j.progress.deel !== 'string' || !j.progress.deel) return {};
  const d = beurtStroom.deelVoorApp(j.progress.deel);
  return d ? { deel: d } : {};
}
function appUitslag(req, res, reg, a, s, d) {
  const id = String(d.job_id || '');
  if (!/^[a-f0-9]{16}$/.test(id)) return appWeiger(res, 400, 'job_id ontbreekt', 'job_id');
  const j = jobs[id];
  // Alleen jobs die via /app zijn gestart; van een andere job verraden we niet eens dat hij bestaat.
  if (!j || !j.app) return appStuur(res, 200, { ok: true, gevonden: false });
  // wv628: teruggehaald uit de rij = eigen stand (geen fout, geen antwoord, niet in het log)
  if (j.app.teruggehaald) { res._app.stil = true; return appStuur(res, 200, { ok: true, gevonden: true, klaar: true, teruggehaald: true, kanaal: j.app.kanaal, job_id: id, gelukt: false, antwoord: '', fout: null, vraag: null, bestanden: [] }); }
  if (j.status !== 'done') {
    res._app.stil = true;   // elke 3 s een regel zou de koppelsporen wegspoelen (Fable-review wv56 #7)
    return appStuur(res, 200, { ok: true, gevonden: true, klaar: false, status: j.status, kanaal: j.app.kanaal, gestart: j.app.gestart === true,   // wv628: gestart = niet meer terug te halen
      running_ms: (j.progress && j.progress.running_ms) || 0, last_activity_ms: (j.progress && j.progress.last_activity_ms) || 0,
      stappen: typeof beurtStappen !== 'undefined' && beurtStappen && j.progress ? beurtStappen.stappenUitslag(j.progress, Date.now()) : [],   // wv3693: wat Socev nu doet (vaste tabel, geen inhoud)
      ...appDeelVeld(j), ...(typeof S.voorpostUitslagVeld === 'function' ? S.voorpostUitslagVeld(id) : {}) });   // wv4199: eerste reactie van de voorpost   // wv3824: de tekst tot nu toe van het lopende tekstblok (platte tekst, zonder half getoonde vraag- of markerregel)
  }
  if (!j.opgehaald) j.opgehaald = Date.now();
  // wv1243 (OVIS M1c, ontwerplijnen § 2.5): het gesprek staat op de laptop vast rechts en haalt het antwoord ook op als David elders typt;
  // met X-App-Niet-Gezien: 1 telt ophalen dan niet als gezien (het seintje blijft). Alleen die richting: de kop kan nooit een seintje onderdrukken.
  if (!S.appNietGezien(req)) S.appGezienDoor(id, a.id);   // dit apparaat haalde het antwoord op (fase 5c: seintje alleen als niemand / de vrager niet keek)
  const r = j.result || {};
  const out = appUitvoer(j);
  const vraag = j.app.vraag !== undefined ? j.app.vraag : appVraagVan(j.app.kanaal, out);
  appStuur(res, 200, { ok: true, gevonden: true, klaar: true, kanaal: j.app.kanaal, job_id: id, gelukt: r.ok !== false,
    antwoord: out, fout: r.ok === false ? String(r.error || 'onbekend').slice(0, 200) : null,
    vraag: vraag ? { hash: vraag.hash, tekst: vraag.tekst, beantwoord: appBeantwoord(id, vraag.hash), gevoelig: appVraagGevoelig(id, vraag.hash), knoppen: appVraagKnoppenVan(id, vraag.hash),   // wv4179
      doorbouw: typeof S.doorbouwVraagVeld === 'function' ? appDoorbouwVraag(id, vraag, out) : undefined } : null,   // wv3810
    bestanden: Array.isArray(r.files) ? r.files.map(function (f) { return f && f.name; }).filter(Boolean) : [],
    snel: j.app.snel ? true : undefined,   // wv5214
    open: j.app.open && typeof S.appOpenUitslag === 'function' ? S.appOpenUitslag(j, a) : undefined });   // wv1712 (§ 3.6)
}

// Vraagzin en het hele bericht waaronder gedrukt is (wv171: dat bericht gaat als Socev-rij naar chat_log, net als in Telegram).
async function appKnopVraagTekst(jobId, kanaal, hash) {
  const j = jobs[jobId];
  if (j && j.app && j.status === 'done') { const out = appUitvoer(j), v = appVraagUit(out); if (v && v.hash === hash) return { tekst: v.tekst, bericht: out }; }
  try {
    const l = (await appLogLees(kanaal)).filter(function (x) { return x.job_id === jobId; }).pop();
    const v = l ? appVraagUit(l.antwoord) : null;
    if (v && v.hash === hash) return { tekst: v.tekst, bericht: String(l.antwoord || '') };
  } catch (e) {}
  return null;
}

// wv393 (Fable M1): sinds een app-Ja met verse vingerafdruk de agenda direct mag aanpassen (Poortwachter groen bij exact
// knop-ja-vers), heette een gevoelige Ja vanaf een apparaat met een vaste plek knop-ja-vers-vast (bleef oranje). Sinds wv2356 alleen nog
// met APP_VAST_JA_DICHT = true; anders is een verse Ja van de pc gewoon knop-ja-vers (de ✅ onder /app/agenda mag sinds wv2369 ook op de pc, APP_VAST_AGENDA_DICHT). De vraag-id gaat mee in
// Davids chat_log-tekst; de Poortwachter logt hem en de CISO-check C2-agenda-groen koppelt er de auditregel exact op.
// wv404: een Ja op een Voor jou-kaart heet knop-ja-kaart / knop-ja-vers-kaart: de Poortwachter laat de rem alleen vallen bij exact
// knop-ja-vers, dus een agendawijziging uit een kaart blijft oranje (✅ in de app onder het volledige voorstel; Fable M8).
function appKnopBevestiging(keuze, gevoeligJa, a, kaart) {
  const b = keuze === 'eigen' ? 'knop-eigen' : keuze === 'anders' ? 'knop-anders' : keuze === 'nee' ? 'knop-nee' : gevoeligJa ? (appVastJaDicht(a) ? 'knop-ja-vers-vast' : 'knop-ja-vers') : 'knop-ja';
  return kaart && keuze === 'ja' ? b + '-kaart' : b;
}

// Eén keer per vraag (job + hash), van welk apparaat ook; de tekst is die van de Telegram-knop (n8n "Vraagknop lezen"),
// met kanaal "app-knop".
// wv404: kaart = {tekst, bericht, context, bijStart} van appVoorJouKnop: de vraag staat dan op een Voor jou-kaart (niet per se in
// een bericht); de tekst die David boven de knoppen zag gaat letterlijk mee, met een regel kaartcontext.
async function appKnop(req, res, reg, a, s, d, kaart) {
  const jobId = String(d.job_id || ''), hash = String(d.vraag_hash || ''), keuze = String(d.keuze || '');
  if (!/^[a-f0-9]{16}$/.test(jobId) || !/^[a-f0-9]{8}$/.test(hash) || ['ja', 'nee', 'anders', 'eigen'].indexOf(keuze) < 0) return appWeiger(res, 400, 'ongeldige knop', 'knop velden');
  // wv4179 (3C64): eigen knop van Socev = keuze 'eigen' met knop k1..k3; nooit op een Voor jou-kaart (besluit) en nooit met toelichting
  if (keuze === 'eigen' && (kaart || !/^k[1-3]$/.test(String(d.knop || '')) || d.toelichting)) return appWeiger(res, 400, 'ongeldige knop', 'knop eigen velden');
  const toel = String(d.toelichting == null ? '' : d.toelichting).replace(/\r\n?/g, '\n').trim();
  if (keuze === 'anders' && !toel) return appWeiger(res, 400, 'typ je toelichting', 'geen toelichting');
  if (toel.length > 4000) return appWeiger(res, 413, 'toelichting te lang', 'te lang');
  // wv3692: "Ja, en bouw door" = Ja met doorbouw: true. Alleen bij Ja; waar het niet kan 400 (nooit stil een gewone Ja)
  if (d.doorbouw != null && d.doorbouw !== true && d.doorbouw !== false) return appWeiger(res, 400, 'ongeldige knop', 'knop doorbouw veld');
  const doorbouw = d.doorbouw === true;
  if (doorbouw && keuze !== 'ja') return appWeiger(res, 400, 'bouw door hoort bij Ja', 'doorbouw zonder ja');
  if (doorbouw && kaart && kaart.doorbouw !== true) return appWeiger(res, 400, '"Ja, en bouw door" kan niet op deze kaart; kies Ja', 'doorbouw kaart kan niet');
  const sleutel = jobId + ':' + hash;
  let v;
  try { v = appVragen(); } catch (e) { logError('app-vragen', e); return appWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'vragen kapot'); }
  const rij = v[sleutel];
  if (!rij) return appWeiger(res, 404, 'deze vraag ken ik niet (meer); antwoord gewoon in tekst', 'onbekende vraag');
  if (rij.soort === 'voorjou' && !kaart) return appWeiger(res, 409, 'deze vraag beantwoord je op de kaart in Voor jou', 'kaartvraag via knop');   // wv404
  if (rij.soort === 'voorjou-regels' && !(kaart && kaart.regels)) return appWeiger(res, 409, 'deze vragen beantwoord je op de kaart in Voor jou', 'regelsvraag via knop');   // wv4195
  const al = function (x) { return appStuur(res, 409, { ok: false, fout: 'al beantwoord: ' + (x.keuze === 'ja' ? 'Ja' : x.keuze === 'nee' ? 'Nee' : x.keuze === 'eigen' ? '"' + x.tekst + '"' : 'Anders') + ' ' + appKlok(x.t), beantwoord: x }); };   // wv4179
  if (appAntwoord(rij)) { res._app.reden = 'al beantwoord'; return al(appAntwoord(rij)); }
  // wv4179: een vraag met eigen knoppen beantwoord je met een van die knoppen of Anders (Ja/Nee zou niet zeggen wat David koos);
  // de knoppen gelden alleen op een niet-gevoelige rij (appVraagKnoppenVeld), anders bestaan ze niet.
  const eigenKn = appVraagKnoppenVeld(rij);
  const eigen = keuze === 'eigen' ? (eigenKn || []).find(function (k) { return k.id === String(d.knop); }) : null;
  if (keuze === 'eigen' && !eigen) return appWeiger(res, 400, 'deze knop hoort niet bij deze vraag', 'knop eigen onbekend');
  if (eigenKn && !kaart && (keuze === 'ja' || keuze === 'nee')) return appWeiger(res, 400, 'deze vraag heeft eigen knoppen: ' + eigenKn.map(function (k) { return k.tekst; }).join(' / ') + '; kies er een in de app, of Anders', 'knop ja/nee op eigen knoppen');
  // wv350 (Fable #4): een oude vraag die via zoeken weer in beeld kwam, start geen beurt meer (de sessie weet er niets meer van)
  if (Date.now() - Date.parse(rij.t || 0) > APP_VRAAG_GELDIG_MS) { res._app.reden = 'vraag verlopen'; return appStuur(res, 410, { ok: false, fout: 'deze vraag is verlopen (ouder dan 3 dagen); typ je antwoord als het nog speelt', verlopen: true }); }
  // wv135 (§ 4.4d): Ja op een gevoelige vraag (versturen, verwijderen, agenda, geld; rij zonder veld = gevoelig) eist een verse
  // vingerafdruk met de passkey van dit apparaat, en verbruikt hem: controleren én verbruiken vóór de eerste await, zodat twee
  // tabbladen niet twee gevoelige Ja's op één vingerafdruk krijgen (Fable-ontwerpreview wv135 #5). Start er niets, dan terug.
  const gevoeligJa = keuze === 'ja' && (rij.gevoelig !== false || !!(kaart && kaart.gevoelig));   // wv404: kaarttekst telt ook
  let versOud = null;
  if (gevoeligJa) {
    if (!appVersOk(a, s)) { res._app.reden = 'gevoelig, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig deze Ja met je vingerafdruk', vers_nodig: true }); }
    versOud = s.vers_tot; s.vers_tot = 0;
  }
  const terug = function () { if (versOud !== null && s.vers_tot === 0) s.vers_tot = versOud; };
  const vb = kaart ? { tekst: kaart.tekst, bericht: kaart.bericht } : await appKnopVraagTekst(jobId, rij.kanaal, hash);
  const vz = (vb && vb.tekst) || '(vraagzin niet leesbaar in het bericht)';
  // wv1267: doorgeefluik. Ja op "Zal ik dit op de werklijst van de machinekamer zetten: …" met #mk-werklijst (alleen hoofdkanaal, geen kaart)
  const luik = keuze === 'ja' && !kaart && vb && typeof S.doorgeefHerken === 'function' ? S.doorgeefHerken(rij, vb.tekst, vb.bericht) : null;
  if (doorbouw && !kaart && !(luik && typeof S.doorbouwLuikKan === 'function' && S.doorbouwLuikKan(rij, vb.tekst, vb.bericht))) { terug(); return appWeiger(res, 400, '"Ja, en bouw door" kan alleen onder de vraag om iets op de werklijst te zetten; kies Ja', 'doorbouw geen luik'); }   // wv3692
  if (doorbouw && gevoeligJa) { terug(); return appWeiger(res, 400, 'bij versturen, verwijderen, geld of agenda kan "bouw door" niet; kies Ja', 'doorbouw gevoelig'); }
  if (!(await appMagBeurt(res, rij.kanaal, true))) return terug();
  // wv3931: de wachtlus op een getypt bericht dat nog bij binnenkomst zijn chat_log-rij schreef (Fable-diffreview wv405 #2) is weg:
  // elke beurt schrijft zijn rij nu pas bij de start, in de volgorde van de wachtrij.
  // opnieuw lezen ná de awaits: een tweede druk die intussen binnenkwam, wint niet. Vanaf hier geen await meer tot de
  // beurt in de rij staat (wv405: chat_log gaat pas bij de start, in bijStart).
  try { v = appVragen(); } catch (e) { logError('app-vragen', e); terug(); return appWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'vragen kapot'); }
  if (!v[sleutel]) { terug(); return appWeiger(res, 404, 'deze vraag ken ik niet (meer)', 'onbekende vraag'); }
  if (appAntwoord(v[sleutel])) { terug(); res._app.reden = 'al beantwoord'; return al(appAntwoord(v[sleutel])); }
  // wv4195 (3C68): bundelkaart — is een van deze regels intussen via een andere verzending (ander apparaat) beantwoord, dan niet nog eens
  if (kaart && typeof kaart.nogVrij === 'function') { const w = kaart.nogVrij(v); if (w) { terug(); res._app.reden = 'regels al beantwoord'; return appStuur(res, 409, { ok: false, fout: w, regels_bezet: true }); } }
  // wv4598 (3C144 deel 3): een Ja op de werklijst-vraag (#mk-werklijst) in het hoofdkanaal handelt de pod zelf af (rij zetten, vaste zin als antwoord,
  // terugmelding voor Socevs volgende beurt), zonder [KNOP]-beurt. Lukt dat niet (fout, time-out, luik of schakelaar uit), dan de gewone route hieronder.
  if (luik && !gevoeligJa && !rij.voorpost && !(s && s.onderweg) && typeof S.doorgeefZelfKan === 'function' && S.doorgeefZelfKan(rij)) {
    const zelf = await S.doorgeefZelf(res, a, { sleutel: sleutel, jobId: jobId, hash: hash, vb: vb, vz: vz, luik: luik, doorbouw: doorbouw,
      knopTekst: (doorbouw ? '✓ Ja, en bouw door' : '✓ Ja') + ' — op de vraag: ' + vz });
    if (zelf.klaar) return;
    schrijfLog(nu() + ' doorgeef-zelf ' + velden({ vraag: hash, uitkomst: 'beurt', waarom: zelf.waarom || '-' }));
    // na de await opnieuw lezen (doorgeefZelf gaf de vraag weer vrij; een tweede druk kreeg intussen "al beantwoord")
    try { v = appVragen(); } catch (e) { logError('app-vragen', e); terug(); return appWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'vragen kapot'); }
    if (!v[sleutel]) { terug(); return appWeiger(res, 404, 'deze vraag ken ik niet (meer)', 'onbekende vraag'); }
    if (appAntwoord(v[sleutel])) { terug(); res._app.reden = 'al beantwoord'; return al(appAntwoord(v[sleutel])); }
  }
  if (appKnopInRij(rij.kanaal) >= APP_KNOP_RIJ_MAX) { terug(); return appWeiger(res, 429, 'er staan al ' + APP_KNOP_RIJ_MAX + ' knopdrukken in de rij; wacht tot Socev die heeft afgehandeld', 'knop rij vol'); }   // Fable #4: na de awaits opnieuw
  const tijd = appKlok();
  const kanaalNaam = ({ hoofd: 'het hoofdkanaal', machinekamer: 'de machinekamer', 'cijfer-meester': 'de Cijfer-Meester', 'ovis-nza': 'OVIS NZa' })[rij.kanaal] ||
    (codeIdVanKanaal(rij.kanaal) ? 'OVIS Code › ' + CODE_APPS.app(codeIdVanKanaal(rij.kanaal)).naam : rij.kanaal);   // wv3227   // Fable-review wv200 K1
  // wv3862: een JA met vingerafdruk uit Onderweg (s.onderweg = tel-apparaat) loopt door deze zelfde code; alleen de plaatsnaam verschilt
  const viaOw = !!(s && s.onderweg);
  // wv4016: een tik op JA/NEE in Onderweg (ook rijdend, alleen niet-gevoelig) heet "Knopdruk in Onderweg (auto)"; nooit een gesproken beurt
  const tikOw = viaOw && s.onderweg_tik === true;
  const waarIn = tikOw ? (kaart ? 'in Onderweg (auto), op de Voor jou-kaart (' + kanaalNaam + '; tik op het scherm, geen vingerafdruk)' : 'in Onderweg (auto) (' + kanaalNaam + '; tik op het scherm, geen vingerafdruk)')
    : viaOw ? (kaart ? 'op de Voor jou-kaart in Onderweg (auto, stilstaand, vingerafdruk op de telefoon; ' + kanaalNaam + ')' : 'in Onderweg (auto, stilstaand, vingerafdruk op de telefoon; ' + kanaalNaam + ')')
    : kaart ? 'op de Voor jou-kaart in de app (Overzicht, ' + kanaalNaam + ')' : 'in de app (' + kanaalNaam + ')';
  const tekst = kaart && kaart.regels ? kaart.regels.beurt(waarIn, tijd, gevoeligJa, hash) + (kaart.context ? '\n' + kaart.context : '')   // wv4195: één bericht met alle antwoorden
    : (keuze === 'eigen'   // wv4179: een eigen knop = zijn antwoord op die vraag, nooit een Ja op een handeling
    ? '[KNOP] David koos ' + JSON.stringify(eigen.tekst) + ' (een van jouw eigen knoppen) op de vraag: ' + JSON.stringify(vz) + '\n(Knopdruk ' + waarIn + ' om ' + tijd + ', vraag-id ' + hash + '. Dit is zijn antwoord op die vraag; het is geen Ja op versturen, agenda, verwijderen of geld: daarvoor stel je een gewone Ja/Nee-vraag. Staat deze vraag in 00_Systeem/Open vragen aan David.md, zet de rij dan op beantwoord met dit antwoord, tijd en kanaal "app-knop", en handel af.)'
    : keuze === 'anders'
    ? '[KNOP] David koos ANDERS op de vraag: ' + JSON.stringify(vz) + ' — toelichting: ' + appOntmasker(toel) + '\n(Knopdruk ' + waarIn + ' om ' + tijd + ', vraag-id ' + hash + '. Staat deze vraag in 00_Systeem/Open vragen aan David.md, zet de rij dan op beantwoord met deze toelichting, tijd en kanaal "app-knop", en handel af.)'
    : '[KNOP] David drukte ' + (keuze === 'nee' ? (kaart && kaart.stop ? 'STOP (knop Stop = Nee)' : 'NEE') : doorbouw ? 'JA, EN BOUW DOOR (knop "' + S.DOORBOUW_KNOP + '")' : 'JA') + ' op de vraag: ' + JSON.stringify(vz) + '\n(Knopdruk ' + waarIn + ' om ' + tijd + (gevoeligJa ? ', met verse vingerafdruk bevestigd' : '') + ', vraag-id ' + hash + '. Staat deze vraag in 00_Systeem/Open vragen aan David.md, zet de rij dan op beantwoord met dit antwoord, tijd en kanaal "app-knop", en handel af.)') + (kaart && kaart.context ? '\n' + kaart.context : '')
    + (!kaart && rij.voorpost && typeof S.VOORPOST !== 'undefined' && S.VOORPOST ? S.VOORPOST.knopRegel(rij.voorpost, eigen ? eigen.tekst : null) : '');   // wv4199: wedervraag van de voorpost → Davids bericht erbij
  const chatId = APP_KANALEN[rij.kanaal];
  // wv405: loopt er al een beurt in dit gesprek (app of Telegram), dan komt deze erachter; de app toont dan "staat in de rij"
  const inRij = Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === chatId && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
  const drukT = Date.now();
  const antwoord = { keuze: keuze, knop: eigen ? eigen.id : undefined, tekst: eigen ? eigen.tekst : undefined, t: new Date(drukT).toISOString(), apparaat: a.id, vingerafdruk: gevoeligJa || undefined, doorbouw: doorbouw || undefined, stop: (keuze === 'nee' && kaart && kaart.stop) || undefined,   // wv3692; wv4179: knop + tekst van een eigen knop
    via: viaOw ? 'onderweg' : undefined,   // wv3862
    kaart_hash: kaart && /^[a-f0-9]{64}$/.test(String(kaart.inhoudHash || '')) ? kaart.inhoudHash : undefined };   // wv3010
  const jobId2 = crypto.randomBytes(8).toString('hex');   // vooraf, zodat de druk in één schrijfactie aan zijn beurt vastzit
  v[sleutel].antwoord = Object.assign({ job: jobId2, gestart: false }, antwoord);
  try { appVragenSchrijf(v); } catch (e) { logError('app-vragen', e); terug(); return appWeiger(res, 500, 'opslag', 'vragen niet schrijfbaar'); }
  // wv171: de druk als Davids bericht in chat_log, met het bericht waaronder gedrukt is 1 ms eerder als Socev-rij (zoals
  // "Claude via Telegram" > Log David voorbereiden), zodat de Poortwachter de druk aan dát voorstel koppelt. Hooguit
  // APP_CHATLOG_WACHT_MS wachten (Fable-review wv171 M1): staat de rij er niet op tijd, dan zegt de prompt dat deze beurt geen
  // agenda-actie doet. wv405: dit gebeurt pas als de beurt aan de beurt is (bijStart), zodat Davids laatste rij in chat_log
  // ook na een wachttijd deze druk is en niet een bericht dat ertussen kwam. De vingerafdruk is gecontroleerd bij het drukken;
  // het bewijs (knop-ja-vers, "met verse vingerafdruk bevestigd") reist mee en verloopt in de rij niet.
  const bijStart = function () {
    appKnopRijZet(sleutel, jobId2, function (x) { x.antwoord.gestart = true; });
    let kaartStaart = null;   // wv1253: een kaart-haak kan een staart voor de prompt teruggeven (belofte van tekst), bv. de uitkomst van OVIS
    if (kaart && kaart.bijStart) { try { kaartStaart = kaart.bijStart(keuze, gevoeligJa); } catch (e) { logError('app-voor-jou', e); } }   // wv404: kaart op beantwoord (wv1964: + of de Ja een verse vingerafdruk had)
    else S.appVjSluitGekoppeld(sleutel, keuze);   // wv1018 (Fable diffreview #1): een antwoord in het gesprek sluit ook de gekoppelde kaart
    // Fable-diffreview wv405 #1: het antwoord van de vorige beurt kan in dezelfde milliseconde in chat_log zijn gezet; dan zou
    // de Poortwachter de druk aan dát antwoord koppelen. Altijd ná de laatst geschreven rij.
    const nu = Math.max(Date.now(), (appStaat.chatlogLaatsteTs || 0) + 2);
    const wacht = nu - drukT > APP_KNOP_WACHT_MELD_MS ? '\n(Deze knopdruk stond tot ' + appKlok() + ' in de rij omdat Socev nog bezig was' + (gevoeligJa ? '; de vingerafdruk is gecontroleerd op het moment van drukken' : '') + '.)' : '';
    return S.appChatLogVoor(rij.kanaal, [
      { rol: 'socev', tekst: vb ? vb.bericht : vz, ts: nu - 1 },
      { rol: 'david', ts: nu, bevestiging: appKnopBevestiging(keuze, gevoeligJa, a, !!kaart),
        tekst: kaart && kaart.regels ? kaart.regels.log(gevoeligJa, hash) : (keuze === 'eigen' ? JSON.stringify(eigen.tekst) : keuze === 'anders' ? 'Anders' : keuze === 'nee' ? (kaart && kaart.stop ? 'Stop' : 'Nee') : doorbouw ? 'Ja, en bouw door' : 'Ja') + ' (knop ' + (kaart ? 'op een Voor jou-kaart ' : '') + (tikOw ? 'in Onderweg (auto)' : viaOw ? 'in Onderweg, stilstaand' : 'in de app') + (gevoeligJa ? ', met verse vingerafdruk' : '') + ') op de vraag: ' + JSON.stringify(vz) +
          (keuze === 'anders' ? ' — toelichting: ' + appOntmasker(toel) : '') + '\n(vraag-id ' + hash + ')' }])
      .then(function (gelogd) { return wacht + (gelogd ? '' : S.APP_CHATLOG_NIET); })
      .then(function (st) {
        if (!kaartStaart || typeof kaartStaart.then !== 'function') return st;
        return kaartStaart.then(function (x) { return st + (typeof x === 'string' ? x : ''); }, function (e) { logError('app-voor-jou', e); return st; });
      });
  };
  // vervalt hij in de rij (noodstop), dan staat de vraag weer open; de vingerafdruk is dan verbruikt (nieuwe druk = nieuwe)
  const bijVerval = function () {
    appKnopRijZet(sleutel, jobId2, function (x) { x.antwoord = null; });
    if (kaart && kaart.bijVerval) { try { kaart.bijVerval(); } catch (e) { logError('app-voor-jou', e); } }   // wv921: vrijgave POT-nota's intrekken
  };
  // wv1267: het doorgeefluik zet de rij pas als de [KNOP]-beurt echt start (review #2: vervalt hij in de rij, dan geen rij); de
  // systeemregel komt achter de staart van bijStart. doorgeefKnop wijst nooit af en duurt hooguit DOORGEEF_WACHT_MS.
  const bijStartMet = !luik ? bijStart : function () {
    return Promise.all([Promise.resolve().then(bijStart).catch(function (e) { logError('app-bij-start', e); return ''; }), S.doorgeefKnop(sleutel, jobId, hash, luik.zin, drukT, luik.app, doorbouw)])
      .then(function (x) { return (x[0] || '') + (x[1] || ''); });
  };
  const st = appStartBeurt(a, rij.kanaal, tekst, { soort: 'knop', job_id: jobId2, bijStart: bijStartMet, bijVerval: bijVerval, knop_sleutel: sleutel,
    anders: keuze === 'anders' && toel && !(kaart && kaart.regels) ? toel : undefined,   // wv4843 (A3c): Davids eigen getypte Anders-toelichting (niet Socevs vraag) voor de doorgeefregel
    knop: !kaart && vb && (keuze === 'ja' || keuze === 'anders') ? { keuze: keuze, vraag: vb.tekst } : undefined,   // wv5297: lampen schakelen na Ja op een lampvraag
    upload: kaart && kaart.upload ? kaart.upload : undefined,   // wv1343: scankaart geeft Socev de scan mee (kopie)
    tekst: kaart && kaart.regels ? kaart.regels.knop : (keuze === 'eigen' ? '✓ ' + eigen.tekst : keuze === 'ja' ? (doorbouw ? '✓ Ja, en bouw door' : '✓ Ja') + (gevoeligJa ? ' (vingerafdruk)' : '') : keuze === 'nee' ? (kaart && kaart.stop ? '■ Stop' : '✗ Nee') : '✎ Anders: ' + toel) + ' — op de vraag: ' + vz });
  if (!st.job_id) {
    // niet gestart: de vraag is dan ook niet beantwoord, en de vingerafdruk niet gebruikt
    try { const w = appVragen(); if (w[sleutel]) { w[sleutel].antwoord = null; appVragenSchrijf(w); } } catch (e) { logError('app-vragen', e); }
    terug();
    return appStartFout(res, st);
  }
  res._app.reden = 'knop ' + keuze + (gevoeligJa ? ' (vingerafdruk)' : '') + ' ' + hash + ' -> ' + st.job_id + (inRij ? ' (in de rij)' : '');
  if (luik) res._app.reden += ' doorgeefluik';   // wv1267
  if (doorbouw) res._app.reden += ' doorbouw';   // wv3692
  // wv921: pas ná een geslaagde appStartBeurt (Fable #3); de haak beslist zelf of deze druk iets vastlegt
  if (kaart && kaart.naStart) { try { kaart.naStart(keuze, gevoeligJa, a, appKnopBevestiging(keuze, gevoeligJa, a, true), hash); } catch (e) { logError('app-voor-jou', e); } }
  appStuur(res, 200, { ok: true, job_id: st.job_id, beantwoord: antwoord, in_rij: inRij });
}

// Kanaal in het pad (/app/geschiedenis/<kanaal>): het doorgeefluik geeft alleen het pad door, geen querystring.
// wv350 (§ 4.15): /app/geschiedenis/<kanaal>/vanaf/<job> = het venster rond een zoektreffer (10 vóór, 200 erna).
const APP_GESCH_MAX = 300;   // wv277: Telegram-beurten delen het plafond (± 20-60 per dag in de machinekamer; Fable wv277 #3)
const APP_ANKER_VOOR = 10, APP_ANKER_NA = 200;
// wv350 (Fable-ontwerpreview #4): een VRAAG AAN DAVID ouder dan 3 dagen krijgt geen knoppen meer (de sessie weet er dan niets
// meer van); via zoeken komt zo'n oud bericht anders weer met Ja/Nee/Anders in beeld. Zelfde orde als de agendaknoppen (50 u).
const APP_VRAAG_GELDIG_MS = 72 * 3600 * 1000;
// Log + afgeronde beurten die (nog) niet in het log staan (schrijffout of net klaar): uit het geheugen erbij, anders is het
// antwoord voor een app die dicht was onvindbaar (Fable-review wv56 #2). Gesorteerd op tijd. Onleesbaar log: fout gezet, de
// beurten uit het geheugen komen er toch bij (fail-open, Fable-diffreview wv350 #1).
async function appGeschiedenisRuw(kanaal, lees) {
  let items = [], fout = null;
  try { items = await (lees || appLogLees)(kanaal); } catch (e) { if (!(e && e.code === 'ENOENT')) { fout = e; items = []; } }
  const inLog = {};
  items.forEach(function (x) { inLog[x.job_id] = 1; });
  Object.keys(jobs).forEach(function (id) {
    const j = jobs[id];
    if (!j.app || j.app.kanaal !== kanaal || j.status !== 'done' || j.app.gelogd === true || inLog[id] || j.app.teruggehaald || j.app.rijVerloren) return;   // wv628: teruggehaald staat nergens; verloren schrijft zijn eigen regel
    const r = j.result || {}, out = appUitvoer(j), v = appVraagVan(kanaal, out);
    items.push({ t: new Date(j.done_at || j.created).toISOString(), getypt: new Date(j.created).toISOString(), antwoord_op: j.app.antwoord_op || undefined, job_id: id, beurt_id: j.app.beurt_id, soort: j.app.soort, tekst: j.app.tekst,
      apparaat: j.app.apparaat, open: j.app.open || undefined, over: j.app.over || undefined,   // wv1712; wv4235
      invoer: j.app.invoer, antwoord: out, ok: r.ok !== false, fout: r.ok === false ? String(r.error || 'onbekend').slice(0, 200) : undefined, vraag_hash: v ? v.hash : undefined,
      bestanden: Array.isArray(r.files) ? r.files.map(function (f) { return f && f.name; }).filter(Boolean) : [] });
  });
  // wv628 (§ 4.2 1a): in de machinekamer op typtijd, zodat een bericht uit de rij niet ónder rapporten staat die binnenkwamen terwijl
  // het wachtte (het log krijgt de beurt pas na afloop). wv2965: ook het hoofdkanaal; wv3931: ook Cijfer-Meester en NZa (rij).
  const sk = kanaal === 'machinekamer' || kanaal === 'hoofd' || kanaal === 'cijfer-meester' || kanaal === 'ovis-nza' ? function (x) { return String(x.getypt && x.getypt < x.t ? x.getypt : x.t); } : function (x) { return String(x.t); };
  items.sort(function (a, b) { return sk(a).localeCompare(sk(b)); });
  return { items: items, fout: fout };
}
async function appGeschiedenis(req, res, reg, a, pad) {
  const delen = String(pad || '').split('/');
  const kanaal = delen[0];
  if (!APP_KANALEN[kanaal]) return appWeiger(res, 400, 'onbekend kanaal', 'kanaal');
  let anker = null, archiefLijst = false;
  if (delen.length === 2 && delen[1] === 'archief') archiefLijst = true;   // wv4698: GET /app/geschiedenis/<kanaal>/archief = alleen de klusrapporten
  else if (delen.length > 1) {
    if (delen.length !== 3 || delen[1] !== 'vanaf' || !S.APP_JOB_RE.test(delen[2])) return appWeiger(res, 404, 'onbekend', 'geschiedenis pad');
    anker = delen[2];
  }
  const kaAan = S.klusArchiefAan();
  const lopend = archiefLijst ? [] : Object.keys(jobs).filter(function (id) { const j = jobs[id]; return j.app && j.app.kanaal === kanaal && (j.status === 'pending' || j.status === 'running'); })
    .map(function (id) { const j = jobs[id]; return { job_id: id, beurt_id: j.app.beurt_id, soort: j.app.soort, tekst: j.app.tekst, invoer: j.app.invoer || [], sinds: new Date(j.created).toISOString(), in_rij: (j.status === 'pending' && !j.app.gestart) || undefined,   // wv405
      terug: (j.app.rij && j.app.soort === 'bericht' && j.app.apparaat === a.id && j.status === 'pending' && !j.app.gestart) || undefined, antwoord_op: j.app.antwoord_op || undefined, over: j.app.over || undefined,   /* wv4235 */
      wacht_op_plek: j.app.wachtOpPlek === true || undefined }; });   // wv3227   // wv628: Haal terug alleen voor het eigen apparaat
  const ruw = await appGeschiedenisRuw(kanaal);
  let items = ruw.items, fout = null;
  if (ruw.fout) { logError('app-log-lees', ruw.fout); fout = 'geschiedenis nu niet leesbaar'; }
  let meerNieuw = false;
  // wv4698: klusrapporten in het archief staan niet in het gesprek (wel in het ankervenster van een zoektreffer); telling voor de regel boven het invoervak
  const archiefTel = kaAan ? S.klusArchief.telling(items, Date.now(), function (t) { return S.appYmd(t); }) : null;
  if (archiefLijst) {
    if (!kaAan) items = [];
    else items = items.filter(function (x) { return x && x.archief === true; });
    res._app.reden = 'archief ' + items.length + ' items';
  } else if (kaAan && !anker) items = items.filter(function (x) { return !(x && x.archief === true); });
  if (anker) {
    if (fout) return appWeiger(res, 503, fout, 'app-log');
    const i = items.findIndex(function (x) { return x.job_id === anker; });
    if (i < 0) return appWeiger(res, 404, 'dit bericht is niet meer beschikbaar', 'anker onbekend');
    meerNieuw = items.length > i + 1 + APP_ANKER_NA;
    items = items.slice(Math.max(0, i - APP_ANKER_VOOR), i + 1 + APP_ANKER_NA);
    res._app.reden = 'anker ' + items.length + ' items' + (meerNieuw ? ', meer nieuw' : '');
  } else items = items.slice(-APP_GESCH_MAX);
  let vragen = {};
  try { vragen = appVragen(); } catch (e) {}
  let reacties = null;   // wv304: onleesbaar = geen duimpjes tonen (reacties: false), de geschiedenis zelf gaat door
  try { reacties = S.appReacties(); } catch (e) { logError('app-reacties', e); }
  const klap = typeof S.appKlapVoor === 'function' ? S.appKlapVoor(kanaal) : null;   // wv5337: wat David zelf open hield of inklapte
  const agendaKnoppen = S.appAgendaKnoppen(), agNu = Date.now();   // wv315: kapot = leeg (gelogd); nooit de nonce naar de app
  items = items.map(function (x) {
    const bRij = x.vraag_hash && vragen[x.job_id + ':' + x.vraag_hash];
    const b = bRij ? Object.assign({}, bRij, { antwoord: appAntwoord(bRij) }) : bRij;   // wv405: verloren knopdruk = open
    // wv277: Telegram-beurt (soort telegram): een vraag erin is alleen in Telegram te beantwoorden (staat niet in vragen.json)
    const tv = x.soort === 'telegram' && !x.vraag_hash ? appVraagVan(kanaal, x.antwoord) : null;
    // wv263: soort "socev" (n8n via /bericht; "bericht" is al Davids getypte beurt): Socevs bericht zonder vraag van David; bestanden staan in app-bestanden (meta.json)
    const bericht = x.soort === 'socev';
    let bnamen = x.bestanden || [];
    if (bericht) { try { const m = S.appBewaardVan(x.job_id); bnamen = m ? m.bestanden.map(function (f) { return f.naam; }) : []; } catch (e) { bnamen = []; } }
    // wv350: onbeantwoord en ouder dan APP_VRAAG_GELDIG_MS (vanaf de registratie, anders het bericht) = verlopen, geen knoppen
    const verlopen = x.vraag_hash && !(b && b.antwoord) && agNu - Date.parse((b && b.t) || x.t) > APP_VRAAG_GELDIG_MS;
    return { t: x.t, getypt: x.getypt || undefined, antwoord_op: x.antwoord_op || undefined, over: typeof x.over === 'string' ? x.over : undefined, eigen: x.soort === 'rij-verloren' ? x.apparaat === a.id : undefined,   // wv628
      job_id: x.job_id, beurt_id: x.beurt_id || null, soort: x.soort, tekst: x.tekst, invoer: Array.isArray(x.invoer) ? x.invoer : [], antwoord: x.antwoord, ok: x.ok !== false, fout: x.fout || null,
      vraag: x.vraag_hash ? { hash: x.vraag_hash, tekst: (appVraagUit(x.antwoord) || {}).tekst || '', beantwoord: b ? b.antwoord : null, gevoelig: !b || b.gevoelig !== false, verlopen: verlopen || undefined, knoppen: verlopen ? undefined : appVraagKnoppenVeld(b),   // wv4179
        doorbouw: !verlopen && typeof S.doorbouwVraagVeld === 'function' ? S.doorbouwVraagVeld(bRij, (appVraagUit(x.antwoord) || {}).tekst, x.antwoord) : undefined }   // wv3810
        : tv ? { hash: tv.hash, tekst: tv.tekst, beantwoord: null, gevoelig: true, naar_telegram: true, verlopen: agNu - Date.parse(x.t) > APP_VRAAG_GELDIG_MS || undefined } : null,
      bestanden: bnamen, bron: bericht ? x.bron || null : undefined, klasse: bericht ? x.klasse || null : undefined, agent_job: bericht ? x.agent_job || null : undefined,
      reactie: reacties && reacties[kanaal + ':' + x.job_id] ? reacties[kanaal + ':' + x.job_id].duim : null,
      agenda: agendaKnoppen[x.job_id] && agendaKnoppen[x.job_id].kanaal === kanaal ? S.appAgendaVorm(agendaKnoppen[x.job_id], agNu) : undefined,
      open: x.open && typeof S.appOpenVoor === 'function' ? S.appOpenVoor(x.open, x.apparaat, a, false) : undefined,   // wv1712: alleen het typende apparaat, uit de geschiedenis nooit een wissel
      voorpost: x.voorpost && x.voorpost.tekst && !x.voorpost.geparkeerd ? { soort: x.voorpost.soort, tekst: x.voorpost.tekst, bronnen: x.voorpost.bronnen || undefined } : undefined,   // wv4199
      klap: klap && klap[kanaal + ':' + x.job_id] ? { s: klap[kanaal + ':' + x.job_id].s, stuk: klap[kanaal + ':' + x.job_id].stuk } : undefined,   // wv5337
      snel: x.snel ? true : undefined,   // wv5214: meteen uit de registers beantwoord (de app zet er "Zoek verder" onder)
      archief: kaAan && x.archief === true ? true : undefined };   // wv4698
  });
  // wie de geschiedenis met een afgerond antwoord ophaalt, heeft het gezien (fase 5c, Fable-review wv100 B2)
  if (!S.appNietGezien(req)) items.forEach(function (x) { if (jobs[x.job_id] && jobs[x.job_id].app && jobs[x.job_id].status === 'done') S.appGezienDoor(x.job_id, a.id); });   // wv1243
  const uit = { ok: true, kanaal: kanaal, items: items, lopend: lopend, fout: fout, reacties: !!reacties };
  // wv628: wat deze pod kent (de app zet de Stuur-knop alleen open en toont Antwoord hierop als het er staat; oude pod = oud gedrag)
  if (appRijAan(kanaal)) { uit.rij_getypt = true; uit.rij_max = APP_RIJ_GETYPT_MAX; }
  if (APP_ANTWOORD_OP_KANALEN[kanaal]) { uit.antwoord_op = true; uit.antwoord_op_ms = APP_ANTWOORD_OP_MS; }   // wv2964: ook hoofd; wv3607: grens mee
  if (klap) uit.losse_vragen = true;   // wv5337: de app klapt losse vragen in (ontbreekt het: alles voluit)
  if (kanaal === 'hoofd') uit.over = true;   // wv4235 (L51): de app mag het label "Over: …" tonen (oude pod = geen label)
  if (anker) { uit.anker = anker; uit.meer_nieuw = meerNieuw; }
  if (archiefTel) uit.archief = archiefTel;   // wv4698: {vandaag, sinds_7d, laatst}; oude pod = geen veld = geen regel in de app
  if (archiefLijst) uit.archief_lijst = true;
  uit.beurt_stop = true;   // wv4698: de app toont Stop alleen als de pod POST /app/beurt/stop kent
  appStuur(res, 200, uit);
}
  return { APP_PROCES_START, APP_VRAAG_GELDIG_MS, appAntwoord, appBeurtStop, appGeschiedenis, appGeschiedenisRuw, appKnop, appKnopBevestiging, appKnopRijZet, appKnopVraagTekst, appUitslag };
};
