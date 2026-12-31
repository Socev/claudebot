'use strict';
// server-delen/voor-jou-knop.js — uit server.js geknipt (regels 14809–15041 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_SLEUTEL_WEG, APP_VJ_PER_UUR, appAntwoord, appKlok, appKnop, appOntmasker, appRolOk, appSbRpc, appStaat, appStuur, appTeller, appVastJaDicht, appVersOk, appVjAfgeleid, appVjDag, appVjInhoudHash, appVjJaZelf, appVjJaZelfKan, appVjKnopStand, appVjKnopVormDb, appVjOpmaakWeg, appVjPunten, appVjRegisterVraag, appVjVraagRegels, appVragen, appVragenSchrijf, appWeiger, appYmd, bsKnopVoor, bsVrijgeven, huKnopVoor, huVrijgeven, logError, potAwKnopVoor, potAwNaStart, potVzIntrekken, potVzKnopVoor, potVzVrijgeven, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): DOORBOUW_KNOP, appVjBriefingContext, conceptLeer, doorbouwKaartKan, doorbouwStaart, doorbouwStop, doorbouwStopSleutel, doorbouwStopStaart, doorbouwVastleggen, herinneringen, ideeen, nu, ovisKaartHerkomst, ovisKnopHaak, pcPlan, scansnap, tabulaOogstContext, zoekSnelLeer, zoekSnelUitzoek
// ── einde wv4196 ──
async function appVoorJouKnop(req, res, reg, a, s, d) {
  const id = d.id, keuze = String(d.keuze || '');
  const tekstId = String(d.tekst_id || '');
  if (!Number.isInteger(id) || id < 1 || id > 999999999 || ['ja', 'nee', 'anders'].indexOf(keuze) < 0 || !/^[a-f0-9]{8}$/.test(tekstId)) return appWeiger(res, 400, 'ongeldige knop', 'voor-jou knop velden');
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later opnieuw', 'rol passief');   // wv456: kaarten staan alleen in de app
  if (!appTeller('voorjou', APP_VJ_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_VJ_PER_UUR + ')', 'grens voor-jou');   // Fable wv404 #9
  let punten;
  try { appStaat.vjCache = null; punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen; probeer het zo opnieuw', 'voor-jou lezen'); }
  const p = punten.find(function (x) { return x.id === id; });
  if (!p) return appWeiger(res, 404, 'dit punt staat niet (meer) in je lijst; ververs', 'voor-jou ' + id + ' weg');
  if (p.soort !== 'besluit') return appWeiger(res, 400, 'alleen een besluit heeft Ja / Nee / Anders', 'voor-jou knop geen besluit');
  if (appVjVraagRegels(p)) return appWeiger(res, 400, 'deze kaart beantwoord je per vraag; open hem in Voor jou', 'voor-jou knop regels');   // wv4195
  const rv = await appVjRegisterVraag(p);
  const k = appVjKnopStand(p, rv, (await appVjAfgeleid(punten, Date.now(), true)).map);   // wv1018: klussen vers (Fable MOET 3)
  if (k.beantwoord) { res._app.reden = 'voor-jou knop al beantwoord #' + id; return appStuur(res, 409, { ok: false, fout: 'al beantwoord: ' + (k.beantwoord.keuze === 'ja' ? 'Ja' : k.beantwoord.keuze === 'nee' ? 'Nee' : 'Anders') + ' ' + appKlok(k.beantwoord.t), beantwoord: k.beantwoord }); }
  if (k.elders) { res._app.reden = 'voor-jou knop elders #' + id; return appStuur(res, 409, { ok: false, fout: 'al beantwoord' + (k.elders.t ? ' op ' + k.elders.t : ''), elders: k.elders }); }
  if (k.waaromNiet) { res._app.reden = 'voor-jou knop kan niet #' + id; return appStuur(res, 409, { ok: false, fout: k.waaromNiet }); }
  // Fable wv404 #1: de Ja hangt aan precies de tekst die David zag; is de vraag (of het voorstel, de rij, het kanaal) intussen anders, dan
  // eerst opnieuw lezen
  if (tekstId !== k.tekstId) { res._app.reden = 'voor-jou knop tekst gewijzigd #' + id; return appStuur(res, 409, { ok: false, fout: 'de vraag is intussen veranderd; lees hem opnieuw', tekst_gewijzigd: true, knop: await appVjKnopVormDb(p, k) }); }
  // wv5435: plan voor zijn werk-pc. Ja = de handtekening die zijn apparaat zojuist over precies dit plan zette; geen beurt en geen taalmodel. Nee en Anders:
  // het plan vervalt (Anders gaat daarna gewoon als bericht naar Socev, die een nieuw plan maakt).
  const plan = typeof S.pcPlan !== 'undefined' && S.pcPlan ? S.pcPlan.van(p) : null;
  let planCtx = '';
  if (plan && keuze === 'ja') {
    if (d.doorbouw) return appWeiger(res, 400, 'bij een plan voor je werk-pc kan alleen Ja', 'pc-plan doorbouw');
    const bw = s && s.pc_plan;
    if (!appVersOk(a, s) || !bw || bw.vinger !== plan.vinger) { res._app.reden = 'pc-plan, geen handtekening'; return appStuur(res, 403, { ok: false, fout: 'bevestig dit plan met je vingerafdruk (staat de app al lang open, herlaad hem dan)', vers_nodig: true }); }
    s.vers_tot = 0; delete s.pc_plan;   // één handtekening = één plan
    const u = await S.pcPlan.ja(p, bw);
    if (!u.ok) { res._app.reden = 'pc-plan geweigerd #' + id; return appStuur(res, 409, { ok: false, fout: String(u.fout || 'het plan kon niet worden doorgegeven').slice(0, 300) }); }
  }
  if (plan && keuze !== 'ja') {
    const u = await S.pcPlan.nee(p);
    if (!u || !u.ok) return appWeiger(res, 503, 'het plan kon niet worden ingetrokken; probeer het zo opnieuw', 'pc-plan nee');
    planCtx = ' (Plan voor de werk-pc: David koos Anders, dus dit plan is vervallen en er is niets gebeurd op zijn pc. Verwerk zijn toelichting: kan het zonder zijn pc, doe het dan zo; anders leg je een nieuw plan voor met /smal/pc-klus/plan.)';
  }
  if (plan && keuze !== 'anders') {
    const nuMs = Date.now(), tIso = new Date(nuMs).toISOString(), antwoord = { keuze: keuze, t: tIso, apparaat: a.id, vingerafdruk: keuze === 'ja' || undefined };
    try { const v = appVragen(); v[k.ks.job + ':' + k.ks.hash] = { kanaal: k.kanaal, t: tIso, antwoord: Object.assign({ job: 'pc-plan', gestart: true }, antwoord), gevoelig: true, gevoelig_reden: 'werk-pc', soort: 'voorjou' }; appVragenSchrijf(v); } catch (e) { logError('app-vragen', e); }
    const bewijs = 'app ' + appVjDag(appYmd(nuMs)) + ' ' + appKlok(tIso) + ': David drukte ' + (keuze === 'ja' ? 'Ja' : 'Nee') + ' op de kaart (vraag-id ' + k.ks.hash + ')' + (keuze === 'ja' ? ', met verse vingerafdruk' : '');
    try { await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'david', p_bewijs: bewijs, p_later_tot: null }); } catch (e) { logError('app-voor-jou', e); }
    appStaat.vjCache = null;
    res._app.reden = 'pc-plan ' + keuze + ' ' + plan.id;
    return appStuur(res, 200, { ok: true, beantwoord: antwoord, vrijgegeven: true, melding: keuze === 'ja' ? 'Klaargezet. Je werk-pc vraagt met een klein venster of Socev mag beginnen; zonder klik op Start gebeurt er niets.' : 'Het plan is weg; er gebeurt niets op je werk-pc.' });
  }
  // wv3692: Stop-mededeling (geen Ja) en "Ja, en bouw door" (alleen waar de pod het aanbiedt; nooit stil een gewone Ja)
  const stopM = typeof S.doorbouwStopSleutel === 'function' && S.doorbouwStopSleutel(p.sleutel) ? /(\d+)$/.exec(String(p.sleutel)) : null, stopRij = stopM ? Number(stopM[1]) : null;
  if (stopRij && keuze === 'ja') return appWeiger(res, 400, 'deze mededeling heeft geen Ja; kies Stop of Anders', 'doorbouw-stop ja');
  if (d.doorbouw != null && d.doorbouw !== true && d.doorbouw !== false) return appWeiger(res, 400, 'ongeldige knop', 'voor-jou doorbouw veld');
  let dbRij = null;
  if (d.doorbouw === true) {
    if (keuze !== 'ja') return appWeiger(res, 400, 'bouw door hoort bij Ja', 'doorbouw zonder ja');
    appStaat.wvCache = null;
    dbRij = typeof S.doorbouwKaartKan === 'function' ? await S.doorbouwKaartKan(p, k) : null;
    if (!dbRij) return appWeiger(res, 400, '"Ja, en bouw door" kan niet (meer) op deze kaart; kies Ja', 'doorbouw kaart kan niet #' + id);
  }
  let jobId, hash;
  if (k.gek) { jobId = k.gek.split(':')[0]; hash = k.gek.split(':')[1]; }
  else {
    jobId = k.ks.job; hash = k.ks.hash;
    // eigen vraagrij: aanmaken, of (onbeantwoord) de tijd verversen; de kaart staat nog open, dus de vraag is nog actueel
    try {
      const v = appVragen(), sl = jobId + ':' + hash;
      if (k.eigenOud && v[sl]) v[sl].antwoord = null;   // heropende kaart (Fable #3): het oude antwoord van vóór het heropenen telt niet meer
      const oud = v[sl];
      if (!oud || !appAntwoord(oud) || k.eigenOud) {
        v[sl] = { kanaal: k.kanaal, t: new Date().toISOString(), antwoord: oud ? oud.antwoord : null, gevoelig: k.gevoelig || !!(oud && oud.gevoelig), gevoelig_reden: k.gevoeligReden || (oud && oud.gevoelig_reden) || undefined, soort: 'voorjou' };
        appVragenSchrijf(v);
      }
    } catch (e) { logError('app-vragen', e); return appWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'vragen kapot'); }
  }
  const tijd = appKlok();
  const inhoudHash = appVjInhoudHash(p);   // wv3010: de kaart zoals hij nu (vers gelezen) in de databank staat
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const wv = (Array.isArray(h.wv) ? h.wv : []).filter(function (x) { return Number.isInteger(Number(x)); }).slice(0, 6).map(function (x) { return 'wv' + Number(x); });
  const titel = appOntmasker(appVjOpmaakWeg(p.titel), 'kaart'), tekst = appOntmasker(k.tekst, 'kaart'), voorstel = k.voorstel ? appOntmasker(k.voorstel, 'kaart') : null;
  const context = planCtx + '(Voor jou-kaart ' + JSON.stringify(titel) + ' (punt ' + appOntmasker(p.sleutel, 'kaart') + ')' + (rv.vraag ? ', registerrij ' + JSON.stringify(appOntmasker(rv.vraag.regSleutel, 'kaart')) : '') + (wv.length ? ', werkvoorraad ' + wv.join(', ') : '') +
    (voorstel ? '. Voorstel op de kaart: ' + JSON.stringify(voorstel) : '') + ((tekst + (voorstel || '')).indexOf(APP_SLEUTEL_WEG) >= 0 ? '. Op de kaart is een sleutel weggelaten (' + APP_SLEUTEL_WEG + '); de volledige tekst staat in de registerrij' : '') + '. David zag precies deze vraag' + (voorstel ? ' en dit voorstel' : '') + ' boven de knoppen; een Ja geldt voor wat er staat, niets meer. ' +
    'De kaart gaat vanzelf op beantwoord. Wacht een werkvoorraadrij op dit antwoord, geef hem vrij of zet hem bij volgens het antwoord. ' +
    'Een agendawijziging uit deze druk blijft oranje bij de Poortwachter (✅ in de app onder het volledige voorstel).)' + S.appVjBriefingContext(p) + (typeof S.tabulaOogstContext === 'function' ? S.tabulaOogstContext(p) : '');
  const bericht = 'Voor jou-kaart ' + JSON.stringify(titel) + ':\n' + tekst + (voorstel ? '\nMijn voorstel: ' + voorstel : '');   // chat_log-rij van Socev (hoofdkanaal)
  // wv1964 (SB2 fase 6d): een gevoelige Ja (verse vingerafdruk, appKnop) staat zo in het bewijs; de verwijderroute in de databank eist dat
  const bijStart = function (kz, gevoeligJa) {
    const nu = Date.now();
    const bewijs = 'app ' + appVjDag(appYmd(nu)) + ' ' + appKlok(new Date(nu).toISOString()) + ': David drukte ' + (kz === 'ja' ? 'Ja' : kz === 'nee' ? 'Nee' : 'Anders') + ' op de kaart (vraag-id ' + hash + ')' +
      (kz === 'ja' && gevoeligJa === true ? ', met verse vingerafdruk' : '');
    appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'david', p_bewijs: bewijs, p_later_tot: null })
      .then(function (r) { appStaat.vjCache = null; if (!r || r.ok !== true) logError('app-voor-jou', new Error('kaart ' + p.sleutel + ' niet op beantwoord: ' + (r && r.nu))); })
      .catch(function (e) { appStaat.vjCache = null; logError('app-voor-jou', e); });
  };
  // wv921: besluitkaart van pot-verzend ("Zal ik N SLOEL-nota's … versturen?"). De pod-code legt de vrijgave zelf vast in D1, nooit het
  // taalmodel; Socev hoort alleen wat er gebeurde.
  let pot = null, ctx = context;
  if (/^pot-vrijgave-\d{1,9}$/.test(String(p.sleutel || ''))) {
    pot = await potVzKnopVoor(p, a);
    ctx = context + (keuze !== 'ja' ? ' (POT-vrijgave: geen Ja, dus niets vrijgegeven; de nota\'s komen op de verzenddag om 07:00 als concept in Gmail. Zeg dat kort; jij verstuurt niets.)'
      : !pot.reden && k.gevoelig ? ' (POT-vrijgave: de pod legt deze vrijgave zelf vast in de POT-databank zodra deze druk is aangenomen; op de verzenddag verstuurt de pod tussen 09:00 en 12:00 één mail per nota. Jij doet niets en verstuurt niets; bevestig het David in één zin.)'
      : ' (POT-vrijgave NIET vastgelegd: ' + (pot.reden || 'geen verse vingerafdruk') + '. De nota\'s komen op de verzenddag om 07:00 als concept in Gmail. Zeg dat kort; jij verstuurt niets.)');
  }
  // wv2316: vrijgavekaart van het boekstuk Google Home ("… elke maand zelf naar je vader versturen?"). De pod legt de vrijgave zelf vast in
  // facturen.sqlite (boekstuk_vrijgave), nooit het taalmodel; alleen een Ja met verse vingerafdruk van telefoon of meereizend apparaat telt.
  let bs = null;
  if (!pot && /^boekstuk-vrijgave-\d{1,9}$/.test(String(p.sleutel || ''))) {
    bs = await bsKnopVoor(p, a);
    ctx = context + (keuze !== 'ja' ? ' (Boekstuk-vrijgave: geen Ja, dus niets vrijgegeven; het boekstuk Google Home blijft elke maand een concept in Gmail. Zeg dat kort; jij verstuurt niets.)'
      : !bs.reden && k.gevoelig ? ' (Boekstuk-vrijgave: de pod legt deze vrijgave zelf vast in de Facturen-databank zodra deze druk is aangenomen; vanaf de 3e van de volgende maand verstuurt de pod het boekstuk op een werkdag tussen 09:00 en 12:00 zelf aan je vader. Jij doet niets en verstuurt niets; bevestig het David in één zin.)'
      : ' (Boekstuk-vrijgave NIET vastgelegd: ' + (bs.reden || 'geen verse vingerafdruk') + '. Het boekstuk blijft elke maand een concept in Gmail. Zeg dat kort; jij verstuurt niets.)');
  }
  // wv4466: vrijgavekaart van de huurfactuur RondOm ("… vanaf 4 januari elke maand zelf versturen (toestemmingenregister)?"). Zelfde vorm als het
  // boekstuk: de pod legt de vrijgave zelf vast in facturen.sqlite (huur_vrijgave); de registerrij zet de machinekamer met dezelfde Ja.
  if (!pot && !bs && /^huur-vrijgave-\d{1,9}$/.test(String(p.sleutel || ''))) {
    bs = await huKnopVoor(p, a);
    if (!bs.reden) bs.huur = true;
    ctx = context + (keuze !== 'ja' ? ' (Huurfactuur-vrijgave: geen Ja, dus niets vrijgegeven; de huurfactuur RondOm wordt elke maand een concept in Gmail. Zeg dat kort; jij verstuurt niets.)'
      : !bs.reden && k.gevoelig ? ' (Huurfactuur-vrijgave: de pod legt deze vrijgave zelf vast in de Facturen-databank zodra deze druk is aangenomen; de machinekamer zet daarna de regel in het toestemmingenregister. Vanaf 4 januari stuurt de pod de huurfactuur op de verzenddag tussen 09:00 en 12:00 zelf aan RondOm met Exact in cc. Jij doet niets en verstuurt niets; bevestig het David in één zin.)'
      : ' (Huurfactuur-vrijgave NIET vastgelegd: ' + (bs.reden || 'geen verse vingerafdruk') + '. De huurfactuur wordt elke maand een concept in Gmail. Zeg dat kort; jij verstuurt niets.)');
  }
  // wv3677: aantal-kaart van pot-antwoord ("Praktijk X geeft N door (mail van d-m). Overnemen?"). De pod schrijft het aantal zelf via de API
  // van de app (logboek oud → nieuw), alleen als de stand nog is wat de kaart toonde; nooit het taalmodel. Socev hoort wat er gebeurt.
  let aw = null;
  if (!pot && !bs && typeof potAwKnopVoor === 'function') {
    try { aw = await potAwKnopVoor(p.sleutel, keuze); } catch (e) { logError('pot-antwoord-knop', e); aw = null; }
    if (aw) ctx = context + aw.context;
  }
  // wv861/wv942: bundelkaart van AIX (sleutel in /opt/data/aix-winkel/bundel.json; startset of weekbundel). De pod plaatst zelf, nooit het taalmodel,
  // en alleen bij een Ja met verse vingerafdruk van telefoon of meereizend apparaat (ideeen.plaatsBundel toetst de bevestiging opnieuw). Nee = bundel dicht, niets geplaatst.
  let ib = null, ctxIb = context;
  try { ib = typeof S.ideeen !== 'undefined' && S.ideeen && typeof S.ideeen.bundelVoor === 'function' ? S.ideeen.bundelVoor(p.sleutel) : null; } catch (e) { logError('ideeen', e); ib = null; }
  if (ib && ib.afgehandeld) ctxIb = context + ' (AIX: deze bundel is al afgehandeld op ' + ib.afgehandeld + '; de pod plaatst niets meer. Jij plaatst ook niets op AIX. Zeg David wat er destijds geplaatst is (/health, ideeen.plaatsing).)';   // Fable wv861 #5
  else if (ib) ctxIb = context + (keuze === 'nee' ? ' (AIX: Nee, dus de pod plaatst niets; de bundel is dicht en de kaarten blijven als concept in de catalogus. Zeg dat kort.)'
    : keuze !== 'ja' ? ' (AIX: geen Ja, dus de pod plaatst niets; de kaarten blijven klaarstaan in de App AIX. Zeg dat kort.)'
    : !appVastJaDicht(a) ? ' (AIX: de pod plaatst nu zelf de ' + ib.aangevinkt + ' stuk(ken) die op Deel staan in Socevs winkel op aix.socev.dev en zet zelf "gedeeld op" in de catalogus. Jij plaatst niets, hebt geen toegang tot AIX en hoeft de catalogus niet te openen. Kijk na een minuut in /health (ideeen.plaatsing) en bevestig het David in één zin.)'
      : ' (AIX: NIET geplaatst, want deze Ja kwam van een vaste plek. Jij plaatst niets. Laat David op de telefoon drukken: heropen deze kaart met voor-jou-beheer.)');
  // wv1253: OVIS-kaart (herkenningskenmerken, kritiek veld, Bibliothecaris). De pod legt Davids keuze zelf vast via ovis_handvat_activeer
  // (precies de bevroren lijst; nooit het taalmodel); Socev hoort in de staart wat er werkelijk gebeurde.
  const ov = !pot && !bs && !aw && !ib && typeof S.ovisKaartHerkomst === 'function' && S.ovisKaartHerkomst(p) ? S.ovisKnopHaak(p, d.toelichting) : null;
  // wv1343: scankaart van scansnap.js. Alleen uit de eigen tabel van de pod (nooit uit de kaarttekst); Ja/Anders: kopie van de scan in de
  // invoermap van de knopbeurt; de keuze telt bij de start en gaat terug als de druk vervalt.
  let ss = null;
  try { ss = !pot && !bs && !ib && !ov && typeof S.scansnap !== 'undefined' && S.scansnap ? S.scansnap.knop(p.sleutel, keuze, d.toelichting) : null; } catch (e) { logError('scansnap-knop', e); ss = null; }
  // wv1969: markerkaart van een herinnering (herinneringen.js, eigen tabel). Ja = doorlaten, Nee = vasthouden; de pod doet het zelf, Socev krijgt
  // geen tekst. De keuze telt bij de start en gaat terug als de druk vervalt.
  let hr = null;
  try { hr = !pot && !bs && !ib && !ov && !ss && typeof S.herinneringen !== 'undefined' && S.herinneringen ? S.herinneringen.knop(p.sleutel, keuze) : null; } catch (e) { logError('ramble-knop', e); hr = null; }
  // wv3743: de weekkaart van Zoek snel ("N antwoorden uit Zoek snel — voortaan meteen?"). Alleen uit de eigen, bevroren lijst; de keuze telt bij de
  // start en gaat terug als de druk vervalt (zoals de markerkaart hierboven). Socev krijgt geen waarden.
  let zl = null;
  try { zl = !pot && !bs && !ib && !ov && !ss && !hr && typeof S.zoekSnelLeer !== 'undefined' && S.zoekSnelLeer ? S.zoekSnelLeer.knop(p.sleutel, keuze, d.toelichting) : null; } catch (e) { logError('zoek-snel-leer-knop', e); zl = null; }
  if (zl) {
    const zlStart = bijStart;
    const knopZl = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: context + zl.context, gevoelig: k.gevoelig,
        bijStart: function (kz, g) { try { zl.bijStart(); } catch (e) { logError('zoek-snel-leer-knop', e); } return zlStart(kz, g); },
        bijVerval: function () { try { zl.bijVerval(); } catch (e) { logError('zoek-snel-leer-knop', e); } } });
    await knopZl;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + ' zoek-snel-leer ' + (res._app.reden || '');
    return;
  }
  // wv4107 (nr 406/473): de weekkaart van de mailstem ("Mailconcepten — voortaan zo: …?") en de vervangkaart ("… oude verwijderen en vervangen?").
  // Alleen uit de eigen tabel van concept-leer.js; de pod schrijft de regel of vervangt het concept zelf bij de start (vervangen alleen bij een Ja met
  // verse vingerafdruk), en draait de regel terug als de druk vervalt. Socev krijgt geen mailtekst.
  let cl = null;
  try { cl = !pot && !bs && !ib && !ov && !ss && !hr && !zl && S.conceptLeer ? (S.conceptLeer.knop(p.sleutel, keuze, d.toelichting) || S.conceptLeer.vervangKnop(p.sleutel, keuze)) : null; } catch (e) { logError('concept-leer-knop', e); cl = null; }
  if (cl) {
    const clStart = bijStart;
    const knopCl = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: context + cl.context, gevoelig: k.gevoelig,
        bijStart: function (kz, g) { try { cl.bijStart(kz, g); } catch (e) { logError('concept-leer-knop', e); } return clStart(kz, g); },
        bijVerval: function () { try { cl.bijVerval(); } catch (e) { logError('concept-leer-knop', e); } } });
    await knopCl;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + ' concept-leer ' + (res._app.reden || '');
    return;
  }
  // wv3821: de kaart van "Zoek het uit" (Gevonden — onthouden? / Niet gevonden — verder laten zoeken?). Alleen uit het eigen bestand; Ja op
  // Gevonden = de pod kijkt de ankers opnieuw na en zet het paar bevestigd bij de start, terug als de druk vervalt. Socev krijgt geen waarden.
  let zu = null;
  try { zu = !pot && !bs && !ib && !ov && !ss && !hr && typeof S.zoekSnelUitzoek !== 'undefined' && S.zoekSnelUitzoek ? S.zoekSnelUitzoek.knop(p.sleutel, keuze) : null; } catch (e) { logError('zoek-snel-uitzoek-knop', e); zu = null; }
  if (zu) {
    const zuStart = bijStart;
    const knopZu = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: context + zu.context, gevoelig: k.gevoelig,
        bijStart: function (kz, g) { try { zu.bijStart(); } catch (e) { logError('zoek-snel-uitzoek-knop', e); } return zuStart(kz, g); },
        bijVerval: function () { try { zu.bijVerval(); } catch (e) { logError('zoek-snel-uitzoek-knop', e); } } });
    await knopZu;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + ' zoek-snel-uitzoek ' + (res._app.reden || '');
    return;
  }
  if (hr) {
    const hrStart = bijStart;
    const knopHr = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: context + hr.context, gevoelig: k.gevoelig,
        bijStart: function (kz, g) { try { hr.bijStart(); } catch (e) { logError('ramble-knop', e); } return hrStart(kz, g); },
        bijVerval: function () { try { hr.bijVerval(); } catch (e) { logError('ramble-knop', e); } } });
    await knopHr;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + ' herinnering ' + (res._app.reden || '');
    return;
  }
  if (ss) {
    const ssCtx = context + ss.context, ssStart = bijStart;
    const knopSs = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: ssCtx, gevoelig: k.gevoelig, upload: ss.upload || undefined,
        bijStart: function (kz, g) { try { ss.bijStart(); } catch (e) { logError('scansnap-knop', e); } return ssStart(kz, g); },
        bijVerval: function () { try { ss.bijVerval(); } catch (e) { logError('scansnap-knop', e); } } });
    await knopSs;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + ' scansnap ' + (res._app.reden || '');
    return;
  }
  // wv3692: "Ja, en bouw door" op een kaart wv<id> en Stop/Anders op de mededeling doorbouw-<rij> (beide geen pot/bs/aix/ovis/scan/herinnering)
  if (dbRij || stopRij) {
    const dbStart = bijStart;
    // review r2 MOET 1: Stop gebeurt hier, vóór en los van de [KNOP]-beurt (start die niet, dan is de klus toch tegengehouden)
    const stopU = stopRij && keuze === 'nee' ? await S.doorbouwStop(stopRij) : null;
    const dbCtx = dbRij ? ' (wv3692: David koos "' + S.DOORBOUW_KNOP + '" op deze kaart; de pod legt dat vast als doorwerk-opdracht op wv' + dbRij.id + ', zie de systeemregel onderaan.)'
      : ' (wv3692: dit is de doorbouw-mededeling van wv' + stopRij + ' ("ik bouw nu door"); de knop Nee heet daar Stop, Anders = bijsturen. Bij Anders blijft de kaart open met Stop: verwerk Davids ' +
        'toelichting in de klus (werkvoorraad.py aanvul --prompt-erbij op de volgende open rij van die klus, of een eigen vervolgrij met --ouder-job) en werk het plan op dezelfde kaart bij met doorbouw.py meld.)';
    const knopDb = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting, doorbouw: dbRij ? true : undefined },
      { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: context + dbCtx, gevoelig: k.gevoelig, doorbouw: !!dbRij, stop: !!stopRij,
        bijStart: function (kz, g) {
          // review r2 MOET 2: Anders op de mededeling sluit hem niet en laat Stop staan (antwoord in vragen.json weer leeg)
          if (stopRij && kz === 'anders') {
            try { const v = appVragen(), sl = jobId + ':' + hash; if (v[sl]) { v[sl].antwoord = null; appVragenSchrijf(v); } } catch (e) { logError('doorbouw', e); }
            return undefined;
          }
          dbStart(kz, g);
          if (dbRij && kz === 'ja') return S.doorbouwVastleggen(dbRij.id, hash, Date.now()).then(S.doorbouwStaart);
          if (stopU) return Promise.resolve(S.doorbouwStopStaart(stopU));
          return undefined;
        } });
    await knopDb;
    if (res._app) res._app.reden = 'voor-jou knop #' + id + (stopRij ? ' doorbouw-stop ' : ' doorbouw ') + (res._app.reden || '');
    return;
  }
  // wv4196 (3C72): een gewone Ja (geen vingerafdruk) op een machinekamerkaart met precies één wachtende klus: de pod geeft die klus zelf vrij,
  // zonder [KNOP]-beurt. Lukt dat niet (voorwaarde niet meer waar, databank), dan de gewone route hieronder: nooit slechter dan voorheen.
  if (keuze === 'ja' && !pot && !bs && !aw && !ib && !ov && appVjJaZelfKan(p, k)) {
    const zelf = await appVjJaZelf(res, a, s, p, k, jobId, hash, inhoudHash, titel);
    if (zelf.klaar) { res._app.reden = 'voor-jou knop #' + id + ' ' + (res._app.reden || ''); return; }
    if (zelf.waarom) schrijfLog(S.nu() + ' vj-ja-zelf ' + velden({ kaart: p.sleutel, vraag: hash, uitkomst: 'beurt', waarom: zelf.waarom }));
  }
  // wv921, wv861 en wv1253 sluiten elkaar uit (pot-vrijgave-N, de sleutel in bundel.json, intake-…); de haak van de een of de ander
  const knopRes = appKnop(req, res, reg, a, s, { job_id: jobId, vraag_hash: hash, keuze: keuze, toelichting: d.toelichting },
    { tekst: tekst, bericht: bericht, inhoudHash: inhoudHash, context: pot || bs || aw ? ctx : ov ? context + ov.context : ctxIb, gevoelig: k.gevoelig || (!pot && !!ib) || !!bs,
      bijStart: ov ? function (kz, g) { bijStart(kz, g); return ov.staart(a); } : bijStart,
      naStart: aw ? function (kz) { potAwNaStart(aw, kz); } : ov ? ov.naStart : pot && !pot.reden ? function (kz, gevoeligJa, ap, bevestiging, vraagId) { potVzVrijgeven(pot.v, kz, gevoeligJa, ap, bevestiging, vraagId); }
        : bs && !bs.reden && bs.huur ? function (kz, gevoeligJa, ap, bevestiging, vraagId) { huVrijgeven(bs.v, kz, gevoeligJa, ap, bevestiging, vraagId); }
        : bs && !bs.reden ? function (kz, gevoeligJa, ap, bevestiging, vraagId) { bsVrijgeven(bs.v, kz, gevoeligJa, ap, bevestiging, vraagId); }
        : !pot && ib && !ib.afgehandeld ? function (kz, gevoeligJa, ap, bevestiging, vraagId) {
          if (kz === 'nee') { try { S.ideeen.bundelNee(ib.kaart); } catch (e) { logError('ideeen-plaats', e); } return; }
          if (kz !== 'ja') return;
          S.ideeen.plaatsBundel({ kaart: ib.kaart, bevestiging: bevestiging, vraagId: vraagId })
            .then(function (u) { if (u && u.ok === false) logError('ideeen-plaats', new Error(u.reden)); })
            .catch(function (e) { logError('ideeen-plaats', e); });
        } : undefined,
      bijVerval: pot && !pot.reden ? function () { potVzIntrekken(pot.v); } : undefined });
  await knopRes;
  if (res._app) res._app.reden = 'voor-jou knop #' + id + ' ' + (res._app.reden || '');
}
  return { appVoorJouKnop };
};
