'use strict';
// server-delen/vraag-plek.js — uit server.js geknipt (regels 19230–19474 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BESTANDEN_DIR, APP_BESTANDEN_JOB_BYTES, APP_BESTANDEN_JOB_MAX, APP_BESTANDEN_TOTAAL_BYTES, APP_BESTAND_MAX, APP_JOB_RE, APP_UIT, BERICHT_BESTAND_BODY_MAX, BERICHT_BODY_MAX, BERICHT_CONTROLE_MARGE_MS, BERICHT_GETIKT_MAX, appAntwoord, appBestandenOpruim, appEenRegel, appGezienWachtAf, appGlijd, appHandeling, appKort, appLeesJson, appRolOk, appSbRpc, appSessieTot, appSha, appSlot, appStaat, appStuur, appVeiligeNaam, appVjAfleidWoorden, appVjBeantwoordKort, appVjGewoon, appVjOpmaakWeg, appVragen, appWeiger, appYmd, appZelfdeBijAgent, berichtAppActief, berichtBody, berichtGeheimOk, berichtGezienDoorDavid, berichtGezienErgens, berichtIndex, berichtIndexBewaar, berichtNaElkaar, berichtNieuw, berichtStuur, berichtVjKnoplink, fs, klusArchief, logError, meldSeintje, ovisAms, ovisBoxRij, path, reqPath } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, mailPasRoute, smsIngangRoute, smsPasRoute
// ── wv1820: één vraag, één plek (David 28-10 07:58: "De vraag stond er twee keer in, een andere vraag ook") ──
// Een agentrapport of /run met een VRAAG AAN DAVID-regel krijgt geen knoppen als dezelfde klus al een besluitkaart in Voor jou zette
// voor dezelfde vraag. Zelfde klus = ouder_job van een rij in herkomst.wv (mk_voor_jou_vraag_jobs) of herkomst.beurt = agent_job (of
// bron_job). Dezelfde vraag, strenger dan wv1018 omdat tijd en 1-op-1 hier niet meetellen (Opus-diffreview wv1820 MOET 1: "mag ik de
// oude versie wissen?" van dezelfde klus mag niet onder een Ja op "mag ik de nachtsync repareren?" verdwijnen): de vraag deelt ten
// minste twee inhoudswoorden met de kaarttitel, ten minste de helft van zijn woorden met titel + waarom, en heeft dezelfde
// gevoeligheidssoort (appHandeling, de brede lijst van vóór wv2433: versturen/verwijderen/agenda/geld/grondwet of geen) als de titel. Alleen een kaart die nog open of later
// is, die David beantwoordde of die hij dichtzette (review ZOU 2: een door een agent of de ronde ingetrokken kaart neemt niets over).
// Anders dan wv1018 telt de tijd niet: een in de stille uren vastgehouden rapport komt na de kaart, soms na Davids antwoord, binnen
// (28-10: kaart Ja 06:25, rapport 07:02 bezorgd met knoppen). Een doe-kaart neemt nooit een vraag over (Fable wv926 #6). Puur: getoetst in 23.
function berichtVraagOpKaart(zin, klusJobs, kaarten, kaartJobs) {
  const klus = new Set((klusJobs || []).map(String).filter(function (j) { return APP_JOB_RE.test(j); }));
  const vw = appVjAfleidWoorden(zin), gev = appHandeling(zin);
  if (!klus.size || vw.size < 2) return null;
  let best = null, bestN = 0;
  (kaarten || []).forEach(function (p) {
    if (!p || p.soort !== 'besluit' || !Number.isInteger(p.id)) return;
    if (p.status !== 'open' && p.status !== 'later' && p.gesloten_door !== 'david') return;
    const js = ((kaartJobs && kaartJobs[p.id]) || []).map(String);
    if (p.herkomst && typeof p.herkomst === 'object' && p.herkomst.beurt) js.push(String(p.herkomst.beurt));
    if (!js.some(function (j) { return klus.has(j); })) return;
    const tw = appVjAfleidWoorden(p.titel), kw = appVjAfleidWoorden(String(p.titel || '') + ' ' + String(p.waarom || ''));
    let n = 0, nt = 0;
    vw.forEach(function (w) { if (kw.has(w)) n++; if (tw.has(w)) nt++; });
    if (nt < 2 || n * 2 < vw.size || appHandeling(p.titel) !== gev) return;
    if (n > bestN) { best = p; bestN = n; }
  });
  return best;
}
// Vers uit de databank (een agent zet zijn kaart vaak vlak voor zijn rapport; de caches zijn tot een minuut oud). Hooguit 3 s: n8n
// wacht 8 s op /bericht en valt daarna terug op Telegram. Niet te lezen of te laat = null: dan zoals vóór wv1820 (wel knoppen).
// Review #3: de grens telt vanaf het begin van het verzoek (berichtRoute wacht eerst op appRolOk, na een herstart tot 6 s): samen
// hooguit BERICHT_KAART_TOT_MS; minder dan 300 ms over = niet lezen.
const BERICHT_KAART_MS = 3000, BERICHT_KAART_TOT_MS = 6500;
const BERICHT_T0 = new WeakMap();
// wv4698: heeft deze klus een open of latere Voor jou-kaart? true/false; werpt bij een fout of time-out (dan vangnet = zichtbaar).
async function klusArchiefKaart(job, ms) {
  let tm;
  const te = new Promise(function (_, nee) { tm = setTimeout(function () { nee(new Error('voor_jou niet binnen ' + ms + ' ms')); }, ms); });
  try {
    const [l, j] = await Promise.race([Promise.all([appSbRpc('mk_voor_jou_lijst', { p_alles: false }), appSbRpc('mk_voor_jou_vraag_jobs', {})]), te]);
    if (!l || !Array.isArray(l.punten)) throw new Error('voor_jou zonder punten');
    return klusArchief.klusHeeftKaart(job, l.punten, (j && j.kaarten && typeof j.kaarten === 'object') ? j.kaarten : {});
  } finally { clearTimeout(tm); }
}
// wv4698 vangnet: een rapport wacht op David zonder kaart van dezelfde klus. Het blijft een gewoon bericht; de machinekamer krijgt een box-rij.
function klusArchiefVangnet(job, tekst) {
  try {
    // hooguit één box-rij per dag (stilte is de default); de rest staat in het podlog (klusarchief uitkomst=vangnet)
    const vandaag = appYmd(Date.now());
    if (appStaat.klusVangnetDag === vandaag) return;
    appStaat.klusVangnetDag = vandaag;
    const e = job && S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, job) ? S.agentsReg[job] : null;
    const k = ovisAms().klok;
    ovisBoxRij('\n## [week] ' + k + ' — Vangnet: klusrapport wacht op David zonder kaart (automatisch, wv4698) #klusarchief-vangnet\n' +
      '- status: open\n- van: pod (klusarchief)\n- klus: ' + (job || '-') + (e && e.label ? ' (' + appEenRegel(e.label, 120) + ')' : '') + '\n' +
      '- slotregel: ' + appEenRegel(klusArchief.slotTekst(tekst) || '-', 200) + '\n' +
      '- te doen: kaart zetten als David echt iets moet doen (of de agent corrigeren); het rapport staat zichtbaar in de machinekamer. ' +
      'Meer van vandaag: podlog, regels "klusarchief … uitkomst=vangnet" (hooguit één box-rij per dag)\n');
  } catch (e) { logError('klusarchief-vangnet', e); }
}
async function berichtVraagKaartLees(zin, klusJobs, ms) {
  let tm;
  ms = ms || BERICHT_KAART_MS;
  const te = new Promise(function (_, nee) { tm = setTimeout(function () { nee(new Error('voor_jou niet binnen ' + ms + ' ms')); }, ms); });
  try {
    const [l, j] = await Promise.race([Promise.all([appSbRpc('mk_voor_jou_lijst', { p_alles: false }), appSbRpc('mk_voor_jou_vraag_jobs', {})]), te]);
    if (!l || !Array.isArray(l.punten)) throw new Error('voor_jou zonder punten');
    return berichtVraagOpKaart(zin, klusJobs, l.punten, (j && j.kaarten && typeof j.kaarten === 'object') ? j.kaarten : {});
  } finally { clearTimeout(tm); }
}
// De zin onder de vraagregel: beantwoord (knop op de kaart of de eigen vraag van de kaart), nog open, of anders dicht.
// Met de kaarttitel (niet bij een privé-kaart), zodat David een verkeerde koppeling ziet (review MOET 1).
function berichtKaartZin(p) {
  let b = null;
  try { b = appVjBeantwoordKort(p, appVragen(), null); } catch (e) { b = null; }
  const titel = p.prive ? '' : appKort(appVjGewoon(appVjOpmaakWeg(p.titel)), 90);
  const kaart = titel ? 'de kaart "' + titel + '"' : 'de kaart';
  if (b && b.keuze) return '(al beantwoord op ' + kaart + ': ' + b.keuze.charAt(0).toUpperCase() + b.keuze.slice(1) + ')';
  if (p.status === 'open' || p.status === 'later') return '(deze vraag staat als kaart in Voor jou' + (titel ? ': "' + titel + '"' : '') + '; antwoord daar)';
  return '(al afgehandeld op ' + kaart + ' in Voor jou)';
}

// wv3238: fout voor logError na een niet-200 van berichtIntern: status en de vaste foutzin van de route (code), nooit de tekst.
function berichtFout(r) {
  const e = new Error('bericht gaf ' + (r ? r.status : '?'));
  e.status = r ? r.status : 0;
  if (r && r.j && typeof r.j.fout === 'string') e.code = r.j.fout.slice(0, 80);
  return e;
}
// wv895: een bericht van de pod zelf (manager-ronde op afroep), via precies dezelfde weg als POST /bericht: een kleine stand-in voor res
// (berichtStuur gebruikt alleen headersSent, writeHead en end; res._log mag). Geeft {status, j}; na 30 s zonder antwoord {status: 0}.
function berichtIntern(d) { return berichtViaStandIn(function (res) { return berichtNieuw(res, d); }); }
// wv5301: een bestand bij zo'n eigen bericht, via dezelfde weg als POST /bericht/bestand
function berichtBestandIntern(d) { return berichtViaStandIn(function (res) { return berichtBestand(res, d); }); }
function berichtViaStandIn(doe) {
  return new Promise(function (klaar) {
    let status = 0, af = false;
    const eind = function (x) { if (!af) { af = true; clearTimeout(tm); klaar(x); } };
    const tm = setTimeout(function () { eind({ status: 0, j: null }); }, 30000);
    const res = { headersSent: false, _log: null,
      writeHead: function (st) { status = st; this.headersSent = true; },
      end: function (b) { let j = null; try { j = JSON.parse(b); } catch (e) {} eind({ status: status, j: j }); } };
    Promise.resolve().then(function () { return doe(res); }).catch(function (e) { logError('bericht-intern', e); eind({ status: 500, j: null }); });
  });
}

async function berichtBestand(res, d) {
  const id = String(d.id || '');
  if (!APP_JOB_RE.test(id)) return berichtStuur(res, 400, { ok: false, fout: 'ongeldig id' });
  const b = berichtIndex()[id];
  if (!b) return berichtStuur(res, 404, { ok: false, fout: 'onbekend bericht', terugval: true });
  if (typeof d.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(d.base64)) return berichtStuur(res, 400, { ok: false, fout: 'geen base64' });
  const inhoud = Buffer.from(d.base64, 'base64');
  if (!inhoud.length) return berichtStuur(res, 400, { ok: false, fout: 'leeg bestand' });
  if (inhoud.length > APP_BESTAND_MAX) return berichtStuur(res, 413, { ok: false, fout: 'bestand groter dan 20 MB', terugval: true });
  const sha = appSha(inhoud);
  return berichtNaElkaar(id, async function () {
    if (!appStaat.bestandenGemeten) appBestandenOpruim();
    const dir = path.join(APP_BESTANDEN_DIR, String(b.t).slice(0, 10), id);
    const mpad = path.join(dir, 'meta.json');
    let m = appLeesJson(mpad, null);
    if (!m) m = { job_id: id, soort: 'socev', kanaal: b.kanaal, app: false, label: b.bron, ok: true, op: b.t, bestanden: [], overgeslagen: 0, vol: false, rapport: false };
    const dubbel = m.bestanden.find(function (x) { return x.sha === sha; });
    if (dubbel) return berichtStuur(res, 200, { ok: true, n: dubbel.n, naam: dubbel.naam, dubbel: true });
    // wv2663: staat dit bestand al bij de agent van dit rapport, dan alleen een verwijzing (geen tweede kopie, geen ruimte)
    let van = null;
    if (b.agent_job) { try { van = appZelfdeBijAgent(b.agent_job, inhoud); } catch (e) { logError('bericht-bestand', e); van = null; } }
    const eigen = m.bestanden.filter(function (x) { return !x.van; });
    if (m.bestanden.length >= APP_BESTANDEN_JOB_MAX || (!van && (eigen.reduce(function (s, x) { return s + x.grootte; }, 0) + inhoud.length > APP_BESTANDEN_JOB_BYTES ||
        (appStaat.bestandenTotaal || 0) + inhoud.length > APP_BESTANDEN_TOTAAL_BYTES)))
      return berichtStuur(res, 413, { ok: false, fout: 'geen ruimte meer voor dit bestand in de app', terugval: true });
    const n = m.bestanden.length + 1;
    const naam = appVeiligeNaam(d.naam, new Set(m.bestanden.map(function (x) { return String(x.naam).toLowerCase(); })));
    try {
      if (!van) {
        fs.mkdirSync(path.join(dir, 'b'), { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(dir, 'b', String(n)), inhoud, { mode: 0o600 });
      } else fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      m.bestanden.push(van ? { n: n, naam: naam, grootte: inhoud.length, sha: sha, van: van } : { n: n, naam: naam, grootte: inhoud.length, sha: sha });
      const tmp = mpad + '.nieuw';
      fs.writeFileSync(tmp, JSON.stringify(m), { mode: 0o600 });
      fs.renameSync(tmp, mpad);
    } catch (e) { logError('bericht-bestand', e); return berichtStuur(res, 500, { ok: false, fout: 'bestand niet op te slaan', terugval: true }); }
    if (!van) appStaat.bestandenTotaal = (appStaat.bestandenTotaal || 0) + inhoud.length;
    appStaat.bestandenIndex = null;
    res._log = { bericht: id, bestand: n, verwijzing: van ? van.job_id : undefined };
    berichtStuur(res, 200, van ? { ok: true, n: n, naam: naam, verwijzing: true } : { ok: true, n: n, naam: naam });
  });
}

function berichtStandVan(id) {
  const b = berichtIndex()[id];
  if (!b) return null;
  let beantwoord = false;
  if (b.vraag_hash) { try { const r = appVragen()[id + ':' + b.vraag_hash]; beantwoord = !!appAntwoord(r); } catch (e) {} }
  const p = b.push || {};
  // wv292 (Fable wv263 #10): noodstop = de app staat uit; wat er nog niet uit was, haalt David daar niet. Voor n8n dan: seintje klaar,
  // 0 bezorgd (en app_uit), zodat n8n een kopie (sinds wv3931 zonder knoppen) naar Telegram stuurt.
  const uit = fs.existsSync(APP_UIT);
  const klaar = uit || p.klaar === true;
  return { ok: true, id: id, kanaal: b.kanaal, bron: b.bron, klasse: b.klasse, t: b.t,
    push_klaar: klaar, verstuurd: uit ? 0 : klaar ? (p.verstuurd || 0) : 0, overbodig: !uit && p.overbodig === true, uitgesteld_tot: !klaar ? p.uitgesteld_tot || null : null,
    // wv292 (Fable wv263 #7): wanneer n8n opnieuw moet kijken als het seintje nog niet weg is (bundel, stille uren, Pixel kijkt)
    controle_na: !klaar && p.uitgesteld_tot ? new Date((Date.parse(p.uitgesteld_tot) || Date.now()) + BERICHT_CONTROLE_MARGE_MS).toISOString() : null,
    // wv804: gezien_pixel = door David gezien (naam blijft, n8n leest hem); gezien_ergens = een apparaat zette de tab op gezien
    gezien_pixel: berichtGezienDoorDavid(b.kanaal, Date.parse(b.t)), gezien_ergens: berichtGezienErgens(b.kanaal, Date.parse(b.t)),
    soort: b.soort || null, seintje: b.soort ? meldSeintje(b.kanaal, b.soort) : null, getikt: !!b.getikt, beantwoord: beantwoord, vraag: !!b.vraag_hash,
    app_uit: uit, app_actief: !uit && berichtAppActief() };
}
function berichtStand(res, d) {
  const id = String(d.id || '');
  if (!APP_JOB_RE.test(id)) return berichtStuur(res, 400, { ok: false, fout: 'ongeldig id' });
  const s = berichtStandVan(id);
  if (!s) return berichtStuur(res, 404, { ok: false, fout: 'onbekend bericht' });
  berichtStuur(res, 200, s);
}
// wv3931 (2C77, David Ja 22-11 18:26): de wissel naar Telegram is weg. Vroeger zette n8n hier een vraag op "beantwoord in Telegram"
// (voorlopig, bevestig, terug); gebruikt 1× in 25 dagen. Nu altijd 409 {weg: true}: n8n (AI - Bericht aan David, knoop "Knoppen in
// Telegram?", neverError) stuurt dan een kopie ZONDER knoppen met "Staat ook in de app; antwoord daar" en rondt niets af.
// Codex-review wv3931 ZOU 1: al in de app beantwoord -> ook al_beantwoord, dan stuurt n8n niets meer (knoop geeft [] terug).
function berichtNaarTelegram(res, d) {
  const id = String(d && d.id || '');
  res._log = { bericht: APP_JOB_RE.test(id) ? id : undefined, naar_telegram: 'weg' };
  let al = false;
  if (APP_JOB_RE.test(id)) {
    try { const b = berichtIndex()[id]; if (b && b.vraag_hash) al = !!appAntwoord(appVragen()[id + ':' + b.vraag_hash]); } catch (e) { logError('bericht-vragen', e); }
  }
  berichtStuur(res, 409, al ? { ok: false, fout: 'al beantwoord in de app', al_beantwoord: true, weg: true }
    : { ok: false, fout: 'de wissel naar Telegram bestaat niet meer; de vraag blijft in de app', weg: true });
}

// Aangeroepen door de server vóór handleRequest. Volgorde van weigeren: methode, noodstop (503), body, geheim (401), rol (409).
function berichtRoute(req, res) {
  const p = reqPath(req);
  BERICHT_T0.set(res, Date.now());   // wv1820 (review #3): de kaartlezing in berichtNieuw rekent vanaf hier (n8n wacht 8 s)
  if (req.method !== 'POST') { req.resume(); return berichtStuur(res, 405, { ok: false, fout: 'alleen POST' }); }
  // wv292 (Fable wv263 #10): stand en naar-telegram ook tijdens de noodstop, zodat n8n wat al in de app stond naar Telegram haalt
  const naUit = p === '/bericht/stand' || p === '/bericht/naar-telegram' || p === '/bericht/sms-ingang';   // wv3668: sms-toets los van de app-noodstop
  if (!naUit && fs.existsSync(APP_UIT)) { req.resume(); return berichtStuur(res, 503, { ok: false, fout: 'app staat uit (noodstop)', terugval: true }); }
  berichtBody(req, p === '/bericht/bestand' ? BERICHT_BESTAND_BODY_MAX : BERICHT_BODY_MAX, function (fout, d) {
    if (fout === 'afgebroken') return;
    if (fout === 'te-groot') return berichtStuur(res, 413, { ok: false, fout: p === '/bericht/bestand' ? 'bestand groter dan 20 MB' : 'verzoek te groot', terugval: true });
    if (fout || !d) return berichtStuur(res, 400, { ok: false, fout: 'ongeldige json' });
    if (!berichtGeheimOk(d)) return berichtStuur(res, 401, { ok: false, fout: 'niet toegestaan' });
    appRolOk().then(function (primair) {
      if (!primair) return berichtStuur(res, 409, { ok: false, error: 'passief', terugval: true });
      if (!naUit && fs.existsSync(APP_UIT)) return berichtStuur(res, 503, { ok: false, fout: 'app staat uit (noodstop)', terugval: true });
      if (p === '/bericht') return berichtNieuw(res, d);
      if (p === '/bericht/sms-pas') return S.smsPasRoute(res, d);   // wv3664
      if (p === '/bericht/mail-pas') return typeof S.mailPasRoute === 'function' ? S.mailPasRoute(res, d) : berichtStuur(res, 200, { ok: false });   // wv5306: n8n toetst de pas van de knop Versturen
      if (p === '/bericht/sms-ingang') return S.smsIngangRoute(res, d);   // wv3668
      if (p === '/bericht/bestand') return berichtBestand(res, d);
      if (p === '/bericht/voor-jou-knoplink') return berichtVjKnoplink(res, d);   // wv4192 (3C91)
      if (p === '/bericht/stand') return berichtStand(res, d);
      return berichtNaarTelegram(res, d);
    }).catch(function (e) { logError('bericht', e); berichtStuur(res, 500, { ok: false, fout: 'fout op de pod', terugval: true }); });
  });
}

// App: POST /app/aanwezig {} (wv374, gebruiksronde 1). De app stuurt dit hooguit één keer per minuut zolang David in de
// zichtbare app tikt, scrolt of typt (alleen echte invoer, isTrusted), en één keer bij wegklikken als er sinds de vorige keer
// invoer was. Gemeten 9-10: op de Spreekkamer-pc (vaste plek, 5 min glijdend) viel de sessie 7 keer dicht terwijl David een
// antwoord las en daarna ging typen (401-golf, vingerafdruk midden in het werk), want lezen verlengde niets. "5 minuten stilte"
// (besluit David 7-10, § 4.10) blijft: zonder invoer verlengt niets; de grenzen van appSessieTot (vast max 4 u, meereizend
// dagdeel/6 u) gelden ongewijzigd. Verlengen doet de dispatcher (APP_GLIJD_ROUTES); stil (geen auditregel bij 200).
function appAanwezig(req, res, a, s) {
  res._app.stil = true;
  // wv804 (ontwerp § 2, Fable M6): laatste echte invoer per apparaat (David bezig; door_david aanvaarden); vaste plek alleen met open slot
  const invoer = function () { (appStaat.aanwezig || (appStaat.aanwezig = {}))[a.id] = Date.now(); appGezienWachtAf(a); };
  if (a.soort !== 'vast') invoer();
  if (a.soort !== 'vast') return appStuur(res, 200, { ok: true, sessie_rest_s: Math.max(0, Math.floor((appSessieTot(s.start, a, Date.now()) - Date.now()) / 1000)) });
  // wv488 (Fable 2e ronde #1): op een vaste plek telt aanwezig (ook de hartslag "pc in gebruik") alleen als Davids telefoon op die
  // plek is (of de pc vanaf de telefoon is opengezet). Anders werkt er misschien een ander op de ontgrendelde pc: niet verlengen,
  // dan sluit de pod hem na 60 min stilte. Geen 423: aanwezig is geen invoer.
  const klaar = function () { appStuur(res, 200, { ok: true, sessie_rest_s: Math.max(0, Math.floor((s.tot - Date.now()) / 1000)) }); };
  return appSlot(a).then(function (sl) { if (sl.open && appStaat.sessies[appSha(String(req.headers['x-app-sessie'] || ''))] === s) { appGlijd(s, a); invoer(); } klaar(); }, function () { klaar(); });
}
// App: POST /app/bericht/getikt {ids} — het bericht was in beeld en is aangetikt, of de app werd via het seintje geopend.
function appBerichtGetikt(req, res, a, d) {
  res._app.stil = true;
  const ids = Array.isArray(d.ids) ? d.ids.slice(0, BERICHT_GETIKT_MAX).map(String).filter(function (x) { return APP_JOB_RE.test(x); }) : [];
  if (!ids.length) return appWeiger(res, 400, 'ongeldig verzoek', 'getikt ids');
  const idx = berichtIndex(), t = new Date().toISOString();
  let n = 0;
  ids.forEach(function (id) { if (idx[id] && !idx[id].getikt) { idx[id].getikt = t; n++; } });
  if (n && !berichtIndexBewaar()) return appWeiger(res, 500, 'opslaan lukte niet', 'berichten.json');
  appStuur(res, 200, { ok: true, gezet: n });
}
  return { BERICHT_KAART_MS, BERICHT_KAART_TOT_MS, BERICHT_T0, appAanwezig, appBerichtGetikt, berichtBestandIntern, berichtFout, berichtIntern, berichtKaartZin, berichtRoute, berichtVraagKaartLees, klusArchiefKaart, klusArchiefVangnet };
};
