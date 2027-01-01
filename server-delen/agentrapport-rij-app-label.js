'use strict';
// server-delen/agentrapport-rij-app-label.js — uit server.js geknipt (regels 18997–19228 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, APP_KANALEN, BERICHT_BRONNEN, BERICHT_KANALEN, BERICHT_KLASSEN, BERICHT_SLEUTEL_MS, BERICHT_TEKST_MAX, BP, BRIEFING_VROEG_RE, CODE_APPS, MELD_SOORTEN, appBriefingVroegRij, appEenRegel, appLeesJson, appLogSchrijf, appSchrijfJson, appSha, appStaat, appUitvoer, appVraagRij, appVraagVan, appVragen, appVragenSchrijf, appYmd, appYmdPlus, berichtAppActief, berichtBundelAf, berichtIndex, berichtIndexBewaar, berichtPushGewenst, berichtPushNu, berichtPushPlan, berichtStuur, crypto, fs, jobs, klusArchief, klusArchiefAan, logError, loketBezoek, meldSeintje, meldSoort, path, schrijfLog, seintjeOnderwerpBij, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appBestandLinks, BERICHT_KAART_MS, BERICHT_KAART_TOT_MS, BERICHT_T0, agentsReg, appAgendaKnopNieuw, appAgendaKnoppen, appAgendaKnoppenBewaar, appAgendaUitBericht, appOpenKnip, berichtKaartZin, berichtVraagKaartLees, appBriefingDichtVersie, appBriefingLaterSchoon, briefingAutovragenZet, klusArchiefKaart, klusArchiefVangnet, managers, nu, smsWachtNeem, storingOpvang, homeyWachtNeem, klusTitels
// ── wv3316 (OVIS Code fase 3, bouwplan § 5d.4): een agentrapport van een rij met app-label landt in het app-gesprek ──
// Alleen bron agentrapport in kanaal machinekamer met een agent_job uit het agentregister waarvan het label bij precies één app uit het
// register past (code-apps.js appVanAgentLabel; geen of twee treffers = machinekamer). Een rapport met een VRAAG AAN DAVID blijft in de
// machinekamer: Voor jou › Moet iets leest alleen hoofd en machinekamer, en Voor jou is de ene plek voor vragen (§ 5d.5). Een mislukte,
// afgebroken, op de bovengrens of als tussenstand gestopte klus gaat óók als één regel naar de machinekamer. Lukt het schrijven in het
// app-log niet, dan gaat het hele rapport naar de machinekamer zoals vroeger (een rapport verdwijnt nooit). Puur: getoetst in
// test/ovis-code.sh (vm-knipsel).
const BERICHT_APP_MISLUKT_RE = /^\s*⚠️ Agent mislukt|LET OP: tussenstand|afgebroken op de (?:absolute )?bovengrens/;
function berichtAppDoel(kanaal, bron, agentJob, tekst, vraag, reg, register) {
  if (kanaal !== 'machinekamer' || bron !== 'agentrapport' || !agentJob || vraag || !register) return null;
  const e = reg && Object.prototype.hasOwnProperty.call(reg, agentJob) ? reg[agentJob] : null;
  if (!e || typeof e.label !== 'string') return null;
  const id = register.appVanAgentLabel(e.label), a = id ? register.app(id) : null;
  if (!a) return null;
  return { id: id, naam: a.naam, kanaal: register.kanaal(id), mislukt: e.ok === false || !!e.error || BERICHT_APP_MISLUKT_RE.test(String(tekst || '')) };
}
// nu() is in berichtNieuw geschaduwd door de lokale const nu (Date.now()); dit is dezelfde logtijd
function berichtLogTijd() { return S.nu(); }
// De ene regel in de machinekamer bij een mislukte app-klus: de kopregel van het rapport en waar het hele rapport staat.
// wv5480: in de kop van een agentrapport staat de titel van de klus in plaats van zijn label ("🤖 Agentrapport — wv1234 codenaam"). Alleen wat er in
// het gesprek komt; ontdubbelen en de app-keuze gaan over de tekst zoals die binnenkwam. Geen titel: de kop blijft zoals hij is.
function berichtKlusKop(tekst, agentJob) {
  const T = typeof S.klusTitels !== 'undefined' ? S.klusTitels : null, k = T && agentJob ? T.voorJob(agentJob) : null;
  return k ? String(tekst).replace(/^(\s*(?:🤖 Agentrapport|⚠️ Agent mislukt) — )[^\n]+/, function (x, a) { return a + k; }) : tekst;
}
function berichtAppMisluktRegel(tekst, naam) {
  const kop = String(tekst || '').split('\n').map(function (r) { return r.trim(); }).filter(Boolean)[0] || 'Agent mislukt';
  return appEenRegel(kop, 200) + ' — het hele rapport staat in OVIS Code › ' + appEenRegel(naam, 60) + '.';
}
// wv4696: meting van het kleine ochtendbericht (dagstand/weekcijfer leest dit; geen box-rij per dag). 60 dagen, per bericht één regel.
const BRIEFING_KLEIN_UIT = '/opt/data/briefing-klein-uit';
const BRIEFING_KLEIN_LOG = path.join(APP_DATA, 'briefing-klein.json');
function briefingKleinNoteer(dag, id, k) {
  let m = {};
  try { m = appLeesJson(BRIEFING_KLEIN_LOG, {}) || {}; } catch (e) { m = {}; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) m = {};
  const rij = { bericht: id, t: new Date().toISOString(), aanvulling: !!k.aanvulling, stil: !!k.stil, woorden_zicht: k.woorden_zicht, woorden_vol: k.woorden_vol,
    vandaag: k.vandaag, beschermd: k.beschermd || 0, weten: k.weten, verder: k.verder, ingegrepen: !!k.ingegrepen, woorden_weg: k.woorden_weg || 0 };
  (m[dag] = Array.isArray(m[dag]) ? m[dag] : []).push(rij);
  const grens = appYmdPlus(dag, -60);
  Object.keys(m).forEach(function (d) { if (!(d >= grens)) delete m[d]; });
  appSchrijfJson(BRIEFING_KLEIN_LOG, m);
  schrijfLog(berichtLogTijd() + ' briefing-klein ' + velden({ dag: dag, bericht: id, zicht: k.woorden_zicht, vol: k.woorden_vol, vandaag: k.vandaag, weten: k.weten, ingegrepen: k.ingegrepen ? 'ja' : 'nee', stil: k.stil ? 'ja' : 'nee' }));
}
// wv5301: hetzelfde rapport van dezelfde klus is één bericht, wie het ook brengt (n8n met zijn executie-id als sleutel, of de pod zelf na mislukte pogingen).
function berichtRapportSleutel(bron, agentJob, tekst) {
  if ((bron !== 'agentrapport' && bron !== 'agentrapport-david') || !agentJob) return null;
  return 'agentrapport:' + agentJob + ':' + appSha(String(tekst || '').replace(/\r\n?/g, '\n'));
}
async function berichtNieuw(res, d) {
  const kanaal = String(d.kanaal || ''), bron = String(d.bron || ''), klasse = String(d.klasse || 'normaal');
  if (!BERICHT_KANALEN[kanaal]) return berichtStuur(res, 400, { ok: false, fout: 'onbekend kanaal' });
  if (!BERICHT_BRONNEN.has(bron)) return berichtStuur(res, 400, { ok: false, fout: 'onbekende bron' });
  if (!BERICHT_KLASSEN[klasse]) return berichtStuur(res, 400, { ok: false, fout: 'onbekende klasse' });
  if (typeof d.tekst !== 'string' || !d.tekst.trim()) return berichtStuur(res, 400, { ok: false, fout: 'geen tekst' });
  if (d.tekst.length > BERICHT_TEKST_MAX) return berichtStuur(res, 413, { ok: false, fout: 'tekst langer dan ' + BERICHT_TEKST_MAX, terugval: true });
  if (d.knoppen !== undefined && typeof d.knoppen !== 'boolean') return berichtStuur(res, 400, { ok: false, fout: 'knoppen is true of false' });
  if (d.onderwerp !== undefined && (typeof d.onderwerp !== 'string' || d.onderwerp.length > 200)) return berichtStuur(res, 400, { ok: false, fout: 'onderwerp is tekst (hooguit 200 tekens)' });   // wv4740
  if (d.sleutel !== undefined && (typeof d.sleutel !== 'string' || !d.sleutel || d.sleutel.length > 200)) return berichtStuur(res, 400, { ok: false, fout: 'ongeldige sleutel' });
  if (d.agent_job !== undefined && d.agent_job !== '' && !APP_JOB_RE.test(String(d.agent_job))) return berichtStuur(res, 400, { ok: false, fout: 'ongeldige agent_job' });
  // wv4128 (3C29): een gemiste managerronde (zin van n8n) onthouden voor de kaart bij "te laat"; alleen kanaal machinekamer, nooit blokkerend
  if (kanaal === 'machinekamer' && S.managers) { try { S.managers.noteerGemist(d.tekst); } catch (e) { logError('managers-gemist', e); } }
  // wv804 (ontwerp § 1): optioneel veld soort van de bron
  if (d.soort !== undefined && !(typeof d.soort === 'string' && Object.prototype.hasOwnProperty.call(MELD_SOORTEN, d.soort))) return berichtStuur(res, 400, { ok: false, fout: 'soort is vraag, antwoord, dag of archief' });
  // wv315 (§ 4.13): een agendaknop (✅ uitvoeren of ↩️ ongedaan) van AI - Agenda-knoppen; alleen bij bron agenda. De nonce blijft hier.
  let ag = null;
  if (d.agenda !== undefined) {
    if (bron !== 'agenda' && bron !== 'sms' && bron !== 'homey') return berichtStuur(res, 400, { ok: false, fout: 'agenda alleen bij bron agenda, sms of homey' });
    ag = S.appAgendaUitBericht(d.agenda, Date.now());
    if (typeof ag === 'string') return berichtStuur(res, 400, { ok: false, fout: ag });
  }
  // wv3664: bron sms = een sms-voorstel van de pod zelf (smsVoorstel); het nummer en de tekst staan bij de nonce in smsWacht, nooit in de body
  let smsV = null;
  if (bron === 'sms') {
    smsV = ag && typeof S.smsWachtNeem === 'function' ? S.smsWachtNeem(ag.nonce) : null;
    if (!smsV || ag.soort !== 'uitvoeren') return berichtStuur(res, 400, { ok: false, fout: 'bron sms alleen voor een sms-voorstel van de pod' });
  }
  // wv4826: bron homey = een lampflow-voorstel van de pod zelf (homey.js homeyFlowVoorstel); model en sha's staan bij de nonce, nooit in de body
  let homeyV = null;
  if (bron === 'homey') {
    homeyV = ag && typeof S.homeyWachtNeem === 'function' ? S.homeyWachtNeem(ag.nonce) : null;
    if (!homeyV || ag.soort !== 'uitvoeren') return berichtStuur(res, 400, { ok: false, fout: 'bron homey alleen voor een lampflow-voorstel van de pod' });
  }
  let tekst = typeof S.appOpenKnip === 'function' ? S.appOpenKnip(d.tekst.replace(/\r\n?/g, '\n')) : d.tekst.replace(/\r\n?/g, '\n');   // wv1712: een bericht stuurt nooit de weergave
  if (typeof S.appBestandLinks === 'function') tekst = S.appBestandLinks(tekst, d.agent_job).tekst;   // wv5358: nooit een GitHub-link naar een bestand
  if (!tekst.trim()) return berichtStuur(res, 400, { ok: false, fout: 'geen tekst' });
  // wv4016: het verborgen vragenblok van de ochtendbriefing (```socev-autovragen) staat nooit in de app; bij de briefing in het hoofdkanaal
  // worden de vragen Voor jou-besluitkaarten (briefingAutovragenZet, ná het schrijven van het bericht). Een kapot blok gaat er ook uit.
  let autov = null;
  if (/socev-autovragen/.test(tekst) && typeof BP !== 'undefined' && BP && typeof BP.autovragen === 'function') {
    try { const av = BP.autovragen(tekst); if (av.blokken) { tekst = av.tekst; autov = av; } } catch (e) { logError('briefing-autovragen', e); }
    if (!tekst.trim()) return berichtStuur(res, 400, { ok: false, fout: 'geen tekst' });
  }
  // wv4696 (systeemreview 8-12, A1): het ochtendbericht klein in het gesprek (BP.klein: Vandaag ≤ 5, Goed om te weten ≤ 3, ≤ 150 woorden, één
  // regel "Verder: … › open"); de volle tekst blijft in de logrij (volledig) en het Overzicht toont hem zoals altijd. Nooit weigeren: een
  // fout hier = het bericht zoals het kwam. Uit: bestand /opt/data/briefing-klein-uit.
  let briefKlein = null;
  if (bron === 'briefing' && kanaal === 'hoofd' && klasse !== 'stil' && typeof BP !== 'undefined' && BP && typeof BP.klein === 'function' && !fs.existsSync(BRIEFING_KLEIN_UIT)) {
    // wv4961: eerst uit Later wat al dicht is (hooguit 3 s wachten op actie_state), zodat "voor later" telt wat het Overzicht toont; de volle
    // tekst in de logrij blijft zoals hij kwam
    let kt = tekst;
    try { if (typeof S.appBriefingDichtVersie === 'function') await S.appBriefingDichtVersie(3000); if (typeof S.appBriefingLaterSchoon === 'function') kt = S.appBriefingLaterSchoon(tekst, appYmd(Date.now())); } catch (e) { logError('briefing-later', e); kt = tekst; }
    try { const k = BP.klein(kt, { dag: appYmd(Date.now()) }); if (k && k.veranderd && String(k.antwoord || '').trim()) briefKlein = k; } catch (e) { logError('briefing-klein', e); briefKlein = null; }
  }
  const idx = berichtIndex(), nu = Date.now();
  const rapSl = berichtRapportSleutel(bron, d.agent_job, d.tekst);   // wv5301
  const sl = rapSl ? appSha(rapSl) : d.sleutel ? appSha('bericht:' + d.sleutel) : null;
  const dubbelVan = function (tNu) { return sl ? Object.keys(idx).find(function (id) { return idx[id].sleutel === sl && tNu - Date.parse(idx[id].t) < BERICHT_SLEUTEL_MS; }) : null; };
  const stuurDubbel = function (al) {
    res._log = { bericht: al, dubbel: true };
    // wv315: dubbel = niets nieuws, ook geen tweede agendaknop; agenda true als de eerste er een kreeg
    const agAl = ag && S.appAgendaKnoppen()[al] ? true : undefined;
    const soAl = idx[al].soort || null;   // wv804: soort van het eerste
    return berichtStuur(res, 200, { ok: true, id: al, dubbel: true, push: { gewenst: berichtPushGewenst(), gestart: false }, uitgesteld: null, app_actief: berichtAppActief(), agenda: agAl,
      soort: soAl, seintje: soAl ? meldSeintje(idx[al].kanaal, soAl) : null });
  };
  const al0 = dubbelVan(nu);
  if (al0) return stuurDubbel(al0);
  const id = crypto.randomBytes(8).toString('hex'), t = new Date(nu).toISOString();
  // wv4948 (David 22-12-2026: foutmeldingen in het gesprek "werken erg verstorend"): een storingsbericht van n8n gaat naar de storingsdienst
  // (tab Meldingen + opvolging) en niet het gesprek in. De afzender krijgt een gewoon 200 met id. Neemt de dienst hem niet aan (uit, niet
  // gezond, niet op schijf te zetten), dan gaat het bericht hieronder door zoals altijd: een alarm verdwijnt nooit.
  if (typeof S.storingOpvang === 'function') {
    const op = S.storingOpvang({ bron: bron, klasse: klasse, tekst: tekst, sleutel: d.sleutel, id: id });
    if (op) {
      res._log = { bericht: op.id, opgevangen: bron, dubbel: op.dubbel || undefined };
      return berichtStuur(res, 200, { ok: true, id: op.id, dubbel: op.dubbel || undefined, push: { gewenst: false, gestart: false }, uitgesteld: null, app_actief: berichtAppActief(), soort: 'archief', seintje: false, opgevangen: true });
    }
  }
  // Vraag eerst (anders staat er een bericht in de app waarvan de knoppen niet werken); dan het log; lukt dat niet, de vraag weg.
  // wv3931: ook bij knoppen:false (vroeger de schaduwfase) staan de knoppen in de app; de wissel naar Telegram is weg.
  // wv315: bij een agendaknop geen vraagregistratie, ook niet als de tekst een VRAAG AAN DAVID-regel heeft (de knop is ✅/❌)
  let vraag = ag ? null : appVraagVan(kanaal, tekst);
  const agentJob = d.agent_job ? String(d.agent_job) : undefined;
  let bronJob;   // wv1018: de /run die deze vraag schreef (ideeënmotor, droomronde …), voor de koppeling met de kaart die die run zette
  if (vraag && !agentJob) { try { bronJob = berichtBronJob(vraag.tekst, nu) || undefined; } catch (e) { logError('bericht-bronjob', e); } }
  // wv1820: zette dezelfde klus al een besluitkaart voor deze vraag, dan geen tweede knoppenset; de tekst blijft, met één zin erbij
  let opKaart = null;
  if (vraag && (agentJob || bronJob)) {
    const budget = Math.min(S.BERICHT_KAART_MS, S.BERICHT_KAART_TOT_MS - (Date.now() - (S.BERICHT_T0.get(res) || nu)));
    if (budget >= 300) { try { opKaart = await S.berichtVraagKaartLees(vraag.tekst, [agentJob || bronJob], budget); } catch (e) { logError('bericht-vraag-kaart', e); } }
    const al1 = dubbelVan(Date.now());   // review #5: tijdens het wachten kan hetzelfde bericht (zelfde sleutel) al binnengekomen zijn
    if (al1) return stuurDubbel(al1);
    if (opKaart) {
      const zin = S.berichtKaartZin(opKaart);
      tekst = tekst.replace(/^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*.+$/m, function (m) { return m + '\n' + zin; });
      vraag = null;
    }
  }
  // wv4698 (A3): archief of bericht. Alleen een agentrapport in de machinekamer (ook als het naar een code-kanaal gaat); vangnet = zichtbaar + box-rij.
  let ka = null;
  if (kanaal === 'machinekamer' && bron === 'agentrapport' && klusArchiefAan()) {
    try {
      const ent = agentJob && typeof S.agentsReg === 'object' && S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, agentJob) ? S.agentsReg[agentJob] : null;
      const o = { tekst: tekst, label: ent && ent.label, vraag: !!vraag };
      ka = klusArchief.besluit(o);
      if (ka.uitkomst === 'kaart-nodig') {
        const budget = Math.min(S.BERICHT_KAART_MS, S.BERICHT_KAART_TOT_MS - (Date.now() - (S.BERICHT_T0.get(res) || nu)));
        let hk = 'fout';
        if (agentJob && budget >= 300) { try { hk = await S.klusArchiefKaart(agentJob, budget); } catch (e) { logError('klusarchief-kaart', e); hk = 'fout'; } }
        o.heeftKaart = hk;
        ka = klusArchief.besluit(o);
        const al2 = dubbelVan(Date.now());   // zoals review #5 hierboven: tijdens het wachten kan hetzelfde bericht binnengekomen zijn
        if (al2) return stuurDubbel(al2);
      }
    } catch (e) { logError('klusarchief', e); ka = null; }
  }
  const vsl = vraag ? id + ':' + vraag.hash : null;
  // wv3316: agentrapport van een app-klus → het app-gesprek (code-<id>); vraag = machinekamer (zie berichtAppDoel)
  let appDoel = null;
  try { appDoel = berichtAppDoel(kanaal, bron, agentJob, tekst, !!vraag, typeof S.agentsReg === 'object' ? S.agentsReg : null, CODE_APPS); }
  catch (e) { logError('bericht-app', e); appDoel = null; }
  let doelKanaal = appDoel ? appDoel.kanaal : kanaal;
  const soort = briefKlein && briefKlein.stil && !vraag ? 'archief' : meldSoort(kanaal, bron, klasse, !!vraag, !!ag, opKaart && d.soort === 'vraag' ? undefined : d.soort, agentJob), seintje = meldSeintje(kanaal, soort);   // wv804 (ontwerp § 1); wv4696: aanvulling zonder nieuws zoemt niet
  if (vraag) {
    try { const v = appVragen(); v[vsl] = appVraagRij(vraag, tekst, kanaal, t, { soort: 'socev' }); appVragenSchrijf(v); }   // wv4179: + eigen knoppen
    catch (e) { logError('bericht-vragen', e); return berichtStuur(res, 500, { ok: false, fout: 'vragenregister niet schrijfbaar', terugval: true }); }
  }
  // wv315: eerst de knop, dan het log (zoals de vraag): een bericht in de app waarvan de knop niet werkt, mag er niet staan
  const agk = ag ? S.appAgendaKnoppen() : null;
  if (ag) {
    agk[id] = { kanaal: kanaal, t: t, knoppen: {} };
    if (ag.reeks) agk[id].reeks = ag.reeks;   // wv3740: regel van een reekskaart
    agk[id].knoppen[ag.soort] = S.appAgendaKnopNieuw(ag, d.tekst);   // wv3687: met kaart-hash als n8n die meegaf
    if (smsV) agk[id].sms = smsV;   // wv3664: de ✅ verstuurt dan deze sms (appSmsKnop) in plaats van Agenda-knoppen aan te roepen
    if (homeyV) agk[id].homey_flow = homeyV;   // wv4826: de ✅ schrijft dan deze lampflow (homeyFlowKnop in homey.js)
    if (!S.appAgendaKnoppenBewaar()) { delete agk[id]; return berichtStuur(res, 500, { ok: false, fout: 'agendaknop niet op te slaan', terugval: true }); }
  }
  const regel = { t: t, job_id: id, soort: 'socev', bron: bron, klasse: klasse, tekst: '', antwoord: briefKlein ? briefKlein.antwoord : berichtKlusKop(tekst, agentJob), ok: true,
    vraag_hash: vraag ? vraag.hash : undefined, agent_job: agentJob, bron_job: bronJob, bestanden: [], meld: soort };   // wv804: meld = soort (fase 4 c)
  if (ka && ka.uitkomst === 'archief') regel.archief = true;   // wv4698: geen bericht, wel in het log (bestanden, zoeken, antwoord-op blijven werken)
  // wv4175 (3C75): het merkje van de klus mee in de logregel (30 dagen), want het agentregister houdt maar ± 50 klare klussen vast
  if (agentJob && S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, agentJob) && S.agentsReg[agentJob] && S.agentsReg[agentJob].slot) regel.slot = S.agentsReg[agentJob].slot;
  if (briefKlein) regel.volledig = tekst;   // wv4696
  let goed = await appLogSchrijf(doelKanaal, regel);
  if (!goed && appDoel) {   // wv3316: bezorging bij de app mislukt → het hele rapport naar de machinekamer, zoals vroeger
    logError('bericht-app', new Error('app-log ' + doelKanaal + ' niet schrijfbaar; rapport naar de machinekamer'));
    schrijfLog(berichtLogTijd() + ' ovis-code rapport-terugval ' + velden({ bericht: id, app: appDoel.id, agent: agentJob }));
    appDoel = null; doelKanaal = kanaal;
    goed = await appLogSchrijf(kanaal, regel);
  }
  if (goed && appDoel && appDoel.mislukt) {   // wv3316: een mislukte app-klus ook als één regel in de machinekamer
    const goed2 = await appLogSchrijf(kanaal, { t: t, job_id: crypto.randomBytes(8).toString('hex'), soort: 'socev', bron: 'ovis-code', klasse: klasse, tekst: '',
      antwoord: berichtAppMisluktRegel(berichtKlusKop(tekst, agentJob), appDoel.naam), ok: true, agent_job: agentJob, app: appDoel.id, bestanden: [], meld: 'archief', archief: regel.archief });   // wv4698: mee in het archief
    if (!goed2) logError('bericht-app', new Error('foutregel in de machinekamer niet geschreven (' + appDoel.id + ')'));
  }
  if (goed && ka) {   // wv4698: één logregel per rapport; vangnet = box-rij voor de machinekamer (David hoort het niet: het rapport staat gewoon in beeld)
    schrijfLog(berichtLogTijd() + ' klusarchief ' + velden({ bericht: id, agent: agentJob || '-', uitkomst: ka.uitkomst, merk: ka.merk || '-', kanaal: doelKanaal }));
    if (ka.uitkomst === 'vangnet') setTimeout(function () { S.klusArchiefVangnet(agentJob, tekst); }, 0);
  }
  if (appDoel) schrijfLog(berichtLogTijd() + ' ovis-code rapport ' + velden({ bericht: id, app: appDoel.id, agent: agentJob, mislukt: appDoel.mislukt ? 'ja' : 'nee' }));
  if (goed && appDoel && !appDoel.mislukt) loketBezoek(appDoel.id, tekst, regel.slot);   // wv4200 (3C164): stip op de tegel + strook in de App
  if (!goed) {
    if (vsl) { try { const v = appVragen(); delete v[vsl]; appVragenSchrijf(v); } catch (e) { logError('bericht-vragen', e); } }
    if (ag) { delete agk[id]; S.appAgendaKnoppenBewaar(); }   // wv315
    return berichtStuur(res, 500, { ok: false, fout: 'app-log niet schrijfbaar', terugval: true });
  }
  idx[id] = { t: t, kanaal: doelKanaal, bron: bron, klasse: klasse, soort: soort, sleutel: sl || undefined, vraag_hash: vraag ? vraag.hash : undefined, agent_job: agentJob, push: null, getikt: null, knoppen: d.knoppen === true };
  { const sow = seintjeOnderwerpBij(bron, klasse, soort, tekst, d.onderwerp, d.knoppen === true || !!ag);   // wv4740 (K4)
    if (sow) { idx[id].ow = sow.ow; idx[id].ow_via = sow.via; idx[id].ow_later = sow.later === true; } }
  const plan = berichtPushPlan(id, kanaal, klasse, seintje);   // bewaart de index
  if (!idx[id].push) berichtIndexBewaar();
  const gewenst = berichtPushGewenst();
  // wv452 (Fable KAN 3): het actielijstje van 07:05 zegt "de knoppen staan in Voor jou"; de rijen staan dan al open (n8n markeert ze vóór
  // dit bericht), dus het geheugen van Vandaag (3 min) weg, anders toont Ververs nog "nog niet verstuurd" zonder knoppen
  // wv4151 (3C81): het lijstje staat sinds 27-11-2026 in de briefing (rijen gaan om 07:01 open, het bericht van 07:05 is alleen nog vangnet),
  // dus ook bij de briefing het geheugen van Vandaag te doen weg
  if ((bron === 'actielijst' || bron === 'briefing') && appStaat.vandaag) appStaat.vandaag.data = null;
  if (briefKlein) { try { briefingKleinNoteer(appYmd(nu), id, briefKlein); } catch (e) { logError('briefing-klein', e); } }   // wv4696
  res._log = { bericht: id, kanaal: doelKanaal, bron: bron, klasse: klasse, soort: soort, agenda: ag ? ag.soort : undefined, op_kaart: opKaart ? opKaart.sleutel : undefined,
    autovragen: autov ? autov.vragen.length + (autov.fouten.length ? '/' + autov.fouten.length + ' fout' : '') : undefined };   // wv4016
  if (bron === 'briefing' && doelKanaal === 'hoofd' && klasse !== 'stil' && typeof BRIEFING_VROEG_RE !== 'undefined' && BRIEFING_VROEG_RE.test(tekst)) {   // wv4161
    const vrDag = appYmd(nu);
    setTimeout(function () { appBriefingVroegRij(vrDag, tekst).catch(function (e) { logError('briefing-vroeg', e); }); }, 0);
  }
  if (autov && autov.vragen.length && bron === 'briefing' && doelKanaal === 'hoofd') {
    const avDag = appYmd(nu);
    setTimeout(function () { S.briefingAutovragenZet(autov, tekst, avDag).catch(function (e) { logError('briefing-autovragen', e); }); }, 0);
  }
  berichtStuur(res, 200, { ok: true, id: id, vraag: !!vraag && d.knoppen === true, push: { gewenst: gewenst, gestart: plan.direct }, uitgesteld: plan.uitgesteld, app_actief: berichtAppActief(),
    agenda: ag ? true : undefined, soort: soort, seintje: seintje, op_kaart: opKaart ? opKaart.sleutel : undefined });
  if (plan.direct && plan.gebundeld) setTimeout(function () { berichtBundelAf(kanaal); }, 0);   // Fable wv292 #3: met de wachtende mee
  else if (plan.direct) setTimeout(function () { berichtPushNu(kanaal, [id]).catch(function (e) { logError('bericht-push', e); }); }, 0);
}

// wv1018: n8n zet de vraag van een /run (ideeënmotor, droomronde) via POST /bericht met een nieuw id; welke run het was, staat er niet
// bij. De pod zoekt hem op inhoud: een afgeronde job (geen agent, geen app-beurt, niet het hoofdkanaal of de Cijfer-Meester: daar
// citeert Socev zelf), < 2 u, waarvan de uitvoer de vraagzin (>= 20 tekens) bevat, zonder opmaak en HTML. Alleen bij precies één
// zo'n job (Fable wv1018: niet "de jongste"); anders niets. Geen n8n-wijziging nodig.
const BERICHT_BRONJOB_MS = 2 * 60 * 60 * 1000;   // = DONE_TTL_MS: langer blijft een afgeronde job niet in jobs[]
function berichtNorm(t) { return String(t || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
function berichtBronJob(zin, nu, lijst) {
  const z = berichtNorm(zin);
  if (z.length < 20) return null;
  const alle = lijst || jobs, raak = [];
  Object.keys(alle).forEach(function (id) {
    const j = alle[id];
    if (!j || j.agent || j.app || j.status !== 'done' || (j.result && j.result.ok === false) || !APP_JOB_RE.test(id)) return;   // alleen geslaagd afgerond (Fable #6)
    if (j.chat_id === APP_KANALEN.hoofd || j.chat_id === APP_KANALEN['cijfer-meester'] || j.chat_id === APP_KANALEN['ovis-nza'] || j.chat_id === 'ovis-nza-check' || /^ovis-nza-rechter/.test(String(j.chat_id || ''))) return;   // wv3157; wv4376 Rechter
    if (!(nu - (j.done_at || 0) < BERICHT_BRONJOB_MS)) return;
    let out = '';
    try { out = appUitvoer(j); } catch (e) { out = ''; }
    if (out && berichtNorm(out).indexOf(z) >= 0) raak.push(id);
  });
  return raak.length === 1 ? raak[0] : null;
}
  return { berichtLogTijd, berichtNieuw };
};
