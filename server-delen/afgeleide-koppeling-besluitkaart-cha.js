'use strict';
// server-delen/afgeleide-koppeling-besluitkaart-cha.js — uit server.js geknipt (regels 13908–14280 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, APP_KNOP_KANALEN, APP_VJ_DETAIL_PER_UUR, APP_VJ_PER_UUR, APP_VJ_TERUG_MS, APP_VJ_VRAAG_MAX, APP_VRAAG_GELDIG_MS, appAntwoord, appGeschiedenisRuw, appGevoelig, appHandelingReden, appKlok, appKort, appLabelGewoon, appLeesJson, appMoetLog, appRolOk, appSbRpc, appSchrijfJson, appSleutelMasker, appStaat, appStuur, appTeller, appVjDag, appVjDoorzetLater, appVjFnv, appVjGekoppeld, appVjHerkomstVraag, appVjHeropenKan, appVjIsControle, appVjJaNee, appVjKaartSleutel, appVjKort, appVjNogNietTekst, appVjOpmaakWeg, appVjPunten, appVjRegisterVraag, appVjStap, appVjTerugMs, appVjVoorwaardeMeet, appVjVraagJobs, appVjVrijgeefLater, appVraagUit, appVragen, appWeiger, appWerkvoorraad, appYmd, appYmdPlus, hkNaKeuze, jobs, logError, path, vjKnoplinkVoor } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): CODE_APPS, appMoetCodePer, appGevStrengst, appSwSetVoor, appVjBriefing, appVjBriefingVerlopen, appVjRegelsVorm, appVjVraagRegels, doorbouwKaartKan, doorbouwStopSleutel, herinneringen, ideeen, ovisKaartHerkomst, pcPlan, telDoenKaart, telVoorstelKort, wachterKaarten
// ── wv1018: afgeleide koppeling besluitkaart <-> chatvraag (Fable wv1004 #5/#6, ontwerp mk-scripts/wv1018/ontwerp.md) ──
// David zag dezelfde vraag als kaart én als chatvraag met knoppen; een Ja op de kaart liet de knoppen in het gesprek actief (21-10:
// kaart Ja, drie minuten later Anders in het gesprek). Zonder herkomst.vraag koppelt de pod een besluitkaart aan een chatvraag als:
// dezelfde klus (ouder_job van de rij = agent_job van het rapport; of herkomst.beurt = de beurt/run die de kaart zette = job_id van
// het antwoord of bron_job van een /bericht), de vraag niet vóór het aanmaken van de kaart kwam (2 min marge) en bij een dichte kaart
// vóór het sluiten (Fable wv1018 MOET 2), kaart (titel + waarom) en vraagzin ten minste twee inhoudswoorden (>= 3 letters, buiten de stoplijst) delen, en ten minste een derde van de
// kleinste van beide woordensets (Fable MOET 1: zelfde klus, andere
// vraag koppelt niet), en het 1-op-1 is (de kaart heeft één kandidaat en die vraag één kaart). Dan loopt een druk op de kaart via de
// chatvraag (de bestaande gek-route) en omgekeerd: één vraag, één antwoord. Puur: getoetst in 9d.
const APP_VJ_AFLEID_MARGE_MS = 2 * 60 * 1000;
const APP_VJ_AFLEID_STOP = new Set(('voortaan socev david klus klussen deze door eerst zodat maar niet meer alleen voor naar jouw jij wil wilt willen graag ' +
  'wordt worden kunnen kan moet moeten gaan zijn heeft hebben omdat zoals alle alles elke iets andere ander nieuwe nieuw vanaf over onder ' +
  'zelf weer straks vandaag morgen bouwen bouw laten laat maken maak zetten stap stappen eerste kaart kaarten vraag vragen antwoord akkoord zodra ' +
  'beginnen begin even daarna dan wat welke hoe waar wanneer echt gewoon mogen mag zal zou zouden nog toch ook hier daar ' +
  'een het die dat met van bij tot uit aan toe als dus wie jou mij hem zij wij jullie zie per of en de te in op om er al nu je ik').split(' '));
function appVjAfleidWoorden(t) {
  const uit = new Set();
  String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).forEach(function (w) {
    if ((w.length >= 3 || /^\d{2,}$/.test(w)) && !APP_VJ_AFLEID_STOP.has(w)) uit.add(w);   // 3: app, pot, n8n tellen mee
  });
  return uit;
}
function appVjAfleidUit(kaarten, perKanaal, vragen, kaartJobs, nu) {
  const klus = {}, kaartW = {}, kand = {}, perVraag = {};
  (kaarten || []).forEach(function (p) {
    if (!p || p.soort !== 'besluit' || !Number.isInteger(p.id) || appVjHerkomstVraag(p)) return;
    const js = ((kaartJobs && kaartJobs[p.id]) || []).map(String);
    const b = p.herkomst && typeof p.herkomst === 'object' ? String(p.herkomst.beurt || '') : '';
    if (APP_JOB_RE.test(b)) js.push(b);
    js.forEach(function (j) { if (APP_JOB_RE.test(j) && (klus[j] = klus[j] || []).indexOf(p) < 0) klus[j].push(p); });
  });
  if (!Object.keys(klus).length) return {};
  // wv4773: ook de OVIS Code-gesprekken (code-<id>, draden) die in perKanaal staan; hoofd en machinekamer eerst
  ['hoofd', 'machinekamer'].concat(Object.keys(perKanaal || {}).filter(function (k) { return /^code-[a-z0-9][a-z0-9-]{1,60}$/.test(k); }).sort()).forEach(function (kanaal) {
    ((perKanaal && perKanaal[kanaal]) || []).forEach(function (x) {
      if (!x || !x.vraag_hash || x.soort === 'telegram' || !APP_JOB_RE.test(String(x.job_id || ''))) return;
      const prod = [x.agent_job, x.job_id, x.bron_job].map(String).filter(function (j) { return klus[j]; });
      if (!prod.length) return;
      const t = Date.parse(x.t), id = x.job_id + ':' + x.vraag_hash, r = vragen && vragen[id];
      if (!isFinite(t) || !r || (r.soort && r.soort !== 'socev') || r.kanaal !== kanaal) return;
      if (!(nu - Date.parse(r.t || x.t) < APP_VRAAG_GELDIG_MS)) return;
      const v = appVraagUit(x.antwoord);
      if (!v || v.hash !== x.vraag_hash) return;
      const vw = appVjAfleidWoorden(v.tekst), gehad = {};
      prod.forEach(function (j) {
        klus[j].forEach(function (p) {
          if (gehad[p.id]) return;
          gehad[p.id] = 1;
          if (!(t >= Date.parse(p.aangemaakt || '') - APP_VJ_AFLEID_MARGE_MS)) return;
          if (p.status !== 'open' && p.status !== 'later' && !(t < Date.parse(p.gesloten_op || ''))) return;
          const kw = kaartW[p.id] || (kaartW[p.id] = appVjAfleidWoorden(String(p.titel || '') + ' ' + String(p.waarom || '')));
          let n = 0;
          vw.forEach(function (w) { if (kw.has(w)) n++; });
          if (n < 2 || n * 3 < Math.min(kw.size, vw.size)) return;   // Fable diffreview #3: ook ≥ ⅓ van de kleinste woordenset
          (kand[p.id] = kand[p.id] || []).push(id);
          (perVraag[id] = perVraag[id] || []).push(p.id);
        });
      });
    });
  });
  const uit = {};
  Object.keys(kand).forEach(function (k) { if (kand[k].length === 1 && perVraag[kand[k][0]].length === 1) uit[k] = kand[k][0]; });
  return uit;
}
// wv1018 (Fable diffreview #1): David antwoordde in het gesprek op een chatvraag. Een open besluitkaart die aan precies die vraag hangt
// (herkomst.vraag of afgeleid) gaat op gedaan, zoals na een kaartdruk; anders valt de koppeling na 72 u weg en is de kaart weer drukbaar.
// Op de achtergrond en nooit fataal: de beurt loopt al.
function appVjSluitGekoppeld(sleutel, keuze) {
  (async function () {
    appStaat.vjCache = null;
    const punten = await appVjPunten(), nu = Date.now(), af = await appVjAfgeleid(punten, nu, true);
    const tijd = 'app ' + appVjDag(appYmd(nu)) + ' ' + appKlok(new Date(nu).toISOString());
    for (const p of punten) {
      if (p.soort !== 'besluit' || (p.status !== 'open' && p.status !== 'later') || appVjGekoppeld(p, af.map) !== sleutel) continue;
      const r = await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'david', p_later_tot: null,
        p_bewijs: tijd + ': David drukte ' + (keuze === 'ja' ? 'Ja' : keuze === 'nee' ? 'Nee' : keuze === 'eigen' ? 'een eigen knop' : 'Anders') + ' in het gesprek op de gekoppelde vraag (vraag-id ' + String(sleutel).split(':')[1] + ')' });
      appStaat.vjCache = null;
      if (!r || r.ok !== true) logError('app-voor-jou', new Error('kaart ' + p.sleutel + ' niet dicht na antwoord in het gesprek: ' + (r && r.nu)));
    }
  })().catch(function (e) { appStaat.vjCache = null; logError('app-voor-jou', e); });
}
// Leest de invoer voor appVjAfleidUit (app-log via de Moet iets-cache, vragen.json, klussen). vers = de klussen niet uit de cache
// (Fable MOET 3: een kaartdruk op een kaart van < 1 min moet de koppeling al zien). Een fout = geen afgeleide koppeling (gedrag als vóór
// wv1018) + logregel; de per-kanaal-items en klussen gaan mee naar appMoetIets (één keer lezen).
async function appVjAfgeleid(punten, nu, vers) {
  const uit = { per: null, jobs: null, map: {} };
  if (!(punten || []).some(function (p) { return p && p.soort === 'besluit' && !appVjHerkomstVraag(p); })) return uit;   // Fable diffreview #5
  try {
    const per = {};
    for (const k of ['hoofd', 'machinekamer']) {
      const r = await appGeschiedenisRuw(k, appMoetLog);
      if (r.fout) throw r.fout;
      per[k] = r.items;
    }
    uit.per = per;
  } catch (e) { logError('app-voor-jou', e); return uit; }
  if (typeof S.appMoetCodePer === 'function') { try { uit.per = await S.appMoetCodePer(uit.per, nu); } catch (e) { logError('app-voor-jou', e); } }   // wv4773: + OVIS Code-gesprekken met een open vraag
  if (vers) appStaat.vjVraagJobsCache = null;
  try { uit.jobs = await appVjVraagJobs(); } catch (e) { logError('app-voor-jou', e); uit.jobs = null; }   // herkomst.beurt telt dan nog
  try { uit.map = appVjAfleidUit(punten, uit.per, appVragen(), uit.jobs || {}, nu); } catch (e) { logError('app-voor-jou', e); uit.map = {}; }
  return uit;
}
// Kanaal van de beurt: gekoppelde vraag -> zijn kanaal; registerkanaal; anders privé = hoofdkanaal, de rest = machinekamer
function appVjKanaal(p, rv, gekRij) {
  if (gekRij && APP_KNOP_KANALEN[gekRij.kanaal] === true) return gekRij.kanaal;
  const k = rv && rv.vraag ? rv.vraag.kanaalRuw.trim().toLowerCase() : '';
  if (/^(debug|machinekamer|box)/.test(k)) return 'machinekamer';
  if (/^(hoofd|socev|auto)/.test(k)) return 'hoofd';
  // wv1253 (Fable diffreview #5): een kenmerken- of kritiek-kaart is Davids besluit over zijn partijen; de bevestiging hoort in het hoofdkanaal
  if (typeof S.ovisKaartHerkomst === 'function' && S.ovisKaartHerkomst(p) && p.herkomst.ovis.soort !== 'biblio') return 'hoofd';
  if (typeof S.pcPlan !== 'undefined' && S.pcPlan && S.pcPlan.van(p)) return S.pcPlan.van(p).door === 'socev' ? 'hoofd' : 'machinekamer';   // wv5435
  return p.prive === true ? 'hoofd' : 'machinekamer';
}
// Fable wv404 #3: het eigen kaartantwoord telt niet meer als de kaart ná een gestarte druk weer open is gezet (heropend door de ronde
// of de trigger): dan mag David opnieuw antwoorden. Een druk die nog in de rij staat (niet gestart) telt wel.
function appVjEigenVerouderd(p, rij) {
  const x = rij && rij.antwoord;
  if (!x || x.gestart !== true || (p.status !== 'open' && p.status !== 'later')) return false;
  const b = Date.parse(p.bijgewerkt || '');
  return Number.isFinite(b) && Date.parse(x.t) < b;
}
// Bewijsregel van een kaartdruk (ook het herkenningsteken in de lijst)
const APP_VJ_KNOP_BEWIJS_RE = /David drukte (Ja|Nee|Anders) op de kaart \(vraag-id ([a-f0-9]{8})\)/;
// Stand van de knoppen onder een besluit: vraag-id, kan er gedrukt worden, al beantwoord (hier of elders), gevoelig.
function appVjKnopStand(p, rv, afgeleid) {
  const ks = appVjKaartSleutel(p), gek = appVjGekoppeld(p, afgeleid);
  let v = {};
  let vragenOk = true;
  try { v = appVragen(); } catch (e) { vragenOk = false; }
  const gekRij = gek && v[gek] ? v[gek] : null;
  const eigenRij = v[ks.job + ':' + ks.hash] || null, eigenOud = appVjEigenVerouderd(p, eigenRij);
  const eigen = eigenOud ? null : eigenRij;
  let beantwoord = appAntwoord(eigen) || appAntwoord(gekRij);
  const q = rv && rv.vraag;
  const tekst = q ? q.tekst : appVjGewoon(appVjOpmaakWeg(p.titel)).trim();   // wv646: zoals de lijst hem toont; Socev krijgt dezelfde tekst
  const voorstel = q ? q.voorstel : null;
  const kanaal = appVjKanaal(p, rv, gekRij);
  // wv4738 (K1): kaartveld herkomst.handeling (pod-bekende klasse) wint; anders het smalle vangnet op de tekst
  let gev = appHandelingReden(p.herkomst && typeof p.herkomst === 'object' ? p.herkomst.handeling : null) || appGevoelig(tekst + (voorstel ? '\n' + voorstel : ''));
  // wv861 (Fable #4): de bundelkaart van de Ideeënbeurs is altijd gevoelig (Ja · vingerafdruk), welke woorden Socev ook koos
  if (gev === null) { try { if (typeof S.ideeen !== 'undefined' && S.ideeen && S.ideeen.isBundel && S.ideeen.isBundel(p.sleutel)) gev = 'versturen'; } catch (e) {} }
  // wv1253: OVIS-kaart met een rekeningnummer of adres waarnaar verstuurd wordt (de databank eist zelf een verse vingerafdruk per regel)
  if (gev === null && typeof S.ovisKaartHerkomst === 'function' && S.ovisKaartHerkomst(p) && p.herkomst.ovis.gevoelig === true) gev = 'geld';
  // wv1969 (Opus-review KAN 9): doorlaten van een herinnering met markertreffer is onomkeerbaar (vault, Syncthing, offsite): Ja met vingerafdruk
  if (gev === null && /^herinnering-[0-9a-f]{10}$/.test(String(p.sleutel || '')) && typeof S.herinneringen !== 'undefined' && S.herinneringen) gev = 'versturen';
  // wv2316: de vrijgavekaart van het boekstuk Google Home is altijd gevoelig (versturen aan een derde), welke woorden er ook staan
  if (gev === null && /^boekstuk-vrijgave-\d{1,9}$/.test(String(p.sleutel || ''))) gev = 'versturen';
  // wv4466: idem de vrijgavekaart van de huurfactuur RondOm
  if (gev === null && /^huur-vrijgave-\d{1,9}$/.test(String(p.sleutel || ''))) gev = 'versturen';
  // wv5435: een plan voor zijn werk-pc: Ja is altijd een handtekening van zijn eigen apparaat over precies dit plan
  const pcp = typeof S.pcPlan !== 'undefined' && S.pcPlan ? S.pcPlan.van(p) : null;
  if (pcp) gev = 'werk-pc';
  // wv2347: een kaart die de grondregels raakt (vlag van werkvoorraad.py --voor-jou, via mk_voor_jou_van_wv in herkomst) is altijd gevoelig
  if (gev === null && p.herkomst && typeof p.herkomst === 'object' && p.herkomst.grondwet === true) gev = 'grondwet';
  // wv4016: vraag uit de briefing: het strengste van Socevs label (herkomst.briefing.gevoelig) en de eigen classificatie hierboven
  const bv = S.appVjBriefing(p);
  if (bv) gev = S.appGevStrengst(gev, bv.gevoelig);
  // gekoppeld en bruikbaar: de druk loopt via die vraag (ook de knoppen onder het oorspronkelijke bericht tonen dan beantwoord)
  const gekBruik = !!(gekRij && Date.now() - Date.parse(gekRij.t || 0) <= APP_VRAAG_GELDIG_MS);
  // wv1018 (Fable diffreview #2): appKnop eist een vingerafdruk zodra de chatvraag gevoelig is (rij zonder gevoelig: false); zeg het de app vooraf
  if (gev === null && gekBruik && gekRij.gevoelig !== false) gev = gekRij.gevoelig_reden || 'versturen';
  let elders = null, waaromNiet = null;
  const knopBewijs = APP_VJ_KNOP_BEWIJS_RE.exec(String(p.bewijs || ''));
  if (!beantwoord && knopBewijs && p.status === 'gedaan') beantwoord = { keuze: knopBewijs[1].toLowerCase(), t: p.gesloten_op || null };
  if (!beantwoord) {
    if (p.status !== 'open' && p.status !== 'later') elders = { t: p.gesloten_op ? appVjDag(appYmd(Date.parse(p.gesloten_op))) + ' ' + appKlok(p.gesloten_op) : null, stand: p.status === 'gedaan' ? 'afgehandeld' : p.status === 'samengevoegd' ? 'samengevoegd met een ander punt' : 'niet meer nodig' };
    else if (q && q.elders) elders = q.elders;
  }
  if (!vragenOk) waaromNiet = 'de knoppen zijn nu niet te gebruiken; probeer het straks of antwoord in het gesprek';
  else if (rv && !rv.leesbaar) waaromNiet = 'de vraag is nu niet te lezen; probeer het straks';
  else if (rv && rv.dubbel) waaromNiet = 'deze kaart wijst naar meer dan één vraag; antwoord in het gesprek';   // wv621
  else if (tekst.length + (voorstel ? voorstel.length : 0) > APP_VJ_VRAAG_MAX) waaromNiet = 'deze vraag is te lang voor een knop; antwoord in het gesprek';
  else if (!tekst.trim() || (!q && !/\?$/.test(tekst) && !(typeof S.doorbouwStopSleutel === 'function' && S.doorbouwStopSleutel(p.sleutel)))) waaromNiet = 'deze kaart heeft geen vraag';   // wv3692: mededeling doorbouw-<rij> heeft Stop/Anders   // Fable wv404 #5: een titel zonder vraagteken is geen vraag
  else if (!/^[a-z0-9][a-z0-9_-]{1,60}$/.test(String(p.sleutel || ''))) waaromNiet = 'deze kaart heeft een onverwachte sleutel; antwoord in het gesprek';   // Fable wv404 #2
  else if (S.appVjBriefingVerlopen(p, appYmd(Date.now()))) waaromNiet = 'deze vraag uit de ochtendbriefing is verlopen; vraag het Socev opnieuw als het nog speelt';   // wv4016
  return { p: p, rv: rv, ks: ks, gek: gekBruik ? gek : null, gekRij: gekRij, eigenOud: eigenOud, beantwoord: beantwoord, elders: beantwoord ? null : elders, knopBewijs: knopBewijs,
    // wv4016 (Codex MOET 2): bij een briefingvraag hoort de uitleg bij wat David bevestigt; verandert hij, dan een nieuwe tekst_id
    tekstId: appVjFnv(tekst + '\n' + (voorstel || '') + '\n' + (q ? q.regSleutel : 'kaart') + '\n' + kanaal + '\n' + (gev !== null) + (bv ? '\n' + String(p.waarom || '') : '') + (pcp ? '\n' + pcp.vinger : '')), pcPlan: pcp || undefined,
    waaromNiet: waaromNiet, tekst: tekst, voorstel: voorstel, kanaal: kanaal, gevoelig: gev !== null, gevoeligReden: gev };
}
// wv646: tekst van een kaart en machinetekst in de details (titel, waarom, stappen, samenvatting van een klus, meting, bewijs) zonder interne nummers:
// een werkvoorraadnummer wordt "een klus van Socev", het vraag-id achter een knopdruk valt weg (APP_VJ_KNOP_BEWIJS_RE leest het
// ruwe bewijs, niet deze weergave). Een pad (/…/wv646/…) en een commando blijven staan. De bronnen schrijven het sinds wv618/wv646
// zelf al zo; dit vangt oudere rijen.
function appVjGewoon(t) {
  return String(t == null ? '' : t)
    .replace(/(^|[^A-Za-z0-9_\/])(?:werkvoorraad(?:rij)?\s+)?wv\d+[a-z]?(?:-\d+)?(?:=(?:open|gestart|klaar|geblokkeerd|vervallen|mislukt|afgebroken|weg)\b)?(?![A-Za-z0-9_])/gi, '$1een klus van Socev')
    .replace(/\s*\(vraag-id [a-f0-9]{8}\)/g, '');
}
function appVjKnopVorm(k) {
  return { vraag_id: k.gek ? k.gek.split(':')[1] : k.ks.hash, tekst_id: k.tekstId, kanaal: k.kanaal, gevoelig: k.gevoelig, pc_plan: k.pcPlan ? { vinger: k.pcPlan.vinger } : undefined, vraag: k.waaromNiet ? null : k.tekst, voorstel: k.waaromNiet ? null : k.voorstel,
    beantwoord: k.beantwoord, elders: k.elders, kan: !k.beantwoord && !k.elders && !k.waaromNiet, waarom_niet: k.beantwoord || k.elders ? null : k.waaromNiet };
}
// wv3692: knopvorm met "Ja, en bouw door" (doorbouw) of Stop/Anders (stop, mededeling doorbouw-<rij>)
async function appVjKnopVormDb(p, k) {
  const v = appVjKnopVorm(k);
  if (typeof S.doorbouwStopSleutel !== 'function') return v;   // release zonder het blok wv3692
  if (S.doorbouwStopSleutel(p.sleutel)) v.stop = true;
  else if (v.kan && await S.doorbouwKaartKan(p, k)) v.doorbouw = true;
  return v;
}
// wv5055: hoort deze klus bij een app uit OVIS Code, dan {app, wv}; anders niets
function codeKlusVan(w, n) {
  try { const id = w && S.CODE_APPS && typeof S.CODE_APPS.appVanLabel === 'function' ? S.CODE_APPS.appVanLabel(w.label) : null; return id ? { app: id, wv: Number(n) } : undefined; }
  catch (e) { return undefined; }
}
async function appVoorJouDetail(req, res, a, idTekst) {
  res._app.stil = true;
  if (!/^[1-9]\d{0,8}$/.test(idTekst)) return appWeiger(res, 404, 'onbekend', 'voor-jou id');
  if (!appTeller('vjdetail', APP_VJ_DETAIL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur; probeer het straks', 'grens details');
  let punten;
  try { punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen', 'voor-jou lezen'); }
  const p = punten.find(function (x) { return x.id === Number(idTekst); });
  if (!p) return appWeiger(res, 404, 'dit punt staat niet (meer) in je lijst; ververs', 'voor-jou ' + idTekst + ' weg');
  const nu = Date.now(), vandaag = appYmd(nu);
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const herkomst = [];
  // werkvoorraad: samenvatting en stand, geen opdracht of notitie
  const wvIds = (Array.isArray(h.wv) ? h.wv : []).filter(function (x) { return Number.isInteger(Number(x)); }).slice(0, 6);
  if (wvIds.length) {
    let items = null;
    try { const wv = await appWerkvoorraad(); items = (wv && wv.items) || []; } catch (e) { items = null; }
    wvIds.forEach(function (n) {
      const w = items && items.find(function (x) { return Number(x.id) === Number(n); });
      const stand = !w ? (items ? 'afgerond' : null) : w.status === 'geblokkeerd' && /^\s*david/i.test(String(w.geblokkeerd_door || '')) ? 'wacht op jou' : w.status === 'gestart' ? 'loopt' : w.status === 'open' ? 'in de rij' : String(w.status || '');
      const wat = w ? appSleutelMasker(w.samenvatting ? String(w.samenvatting) : appLabelGewoon(w.label)) : '';
      // wv646: geen nummer; David kent de werkvoorraad niet ("Geen idee wat dat laatste betekend", 19-10)
      herkomst.push({ soort: 'werkvoorraad', tekst: 'Klus van Socev' + (wat ? ': ' + appKort(appVjGewoon(wat), 200) : '') + (stand ? ' (' + stand + ')' : ''),
        klus: codeKlusVan(w, n) });   // wv5055: tikbaar, opent die klus in OVIS Code
    });
  }
  // register: de vraag zoals hij gesteld is; bij een besluit ook het voorstel (wv404: helper, ook voor de kaartknop)
  const rv = await appVjRegisterVraag(p);
  herkomst.push.apply(herkomst, rv.herkomst);
  const vraag = rv.vraag ? { tekst: rv.vraag.tekst, voorstel: rv.vraag.voorstel, gesteld: rv.vraag.gesteld, kanaal: rv.vraag.kanaalTekst } : null;
  (Array.isArray(h.todoist) ? h.todoist : []).map(String).filter(function (t) { return /^[A-Za-z0-9]{6,40}$/.test(t); }).slice(0, 6).forEach(function (t) {
    herkomst.push({ soort: 'todoist', tekst: 'Todoist-taak', link: 'https://app.todoist.com/app/task/' + t });
  });
  if (typeof h.bericht === 'string' && h.bericht) herkomst.push({ soort: 'bericht', tekst: 'Bericht of rapport van Socev' });   // wv646: zonder job-id
  // wv4007: een link die het gesprek opent (Open Eindjes-wachter); alleen WhatsApp, Telegram, Signal en Teams, hooguit 6
  (Array.isArray(h.links) ? h.links : []).filter(function (l) { return l && typeof l.link === 'string' && /^https:\/\/(wa\.me|t\.me|signal\.me|teams\.microsoft\.com)\/[^\s"<>]{1,280}$/.test(l.link); }).slice(0, 6).forEach(function (l) {
    herkomst.push({ soort: 'link', tekst: appKort(appVjGewoon(String(l.tekst || 'Gesprek openen')), 80), link: l.link });
  });
  const stappen = (Array.isArray(p.stappen) ? p.stappen : []).slice(0, 12).map(appVjStap);
  const rg = S.appVjVraagRegels(p);   // wv4195
  const sw = await S.appSwSetVoor(p);   // wv3250: steekwoordkeuzes per woord; dan geen Ja / Nee / Anders voor de hele rij
  let wk = null;
  try { wk = S.wachterKaarten ? S.wachterKaarten.detail(p) : null; } catch (e) { logError('wachter-kaarten', e); }   // wv4124: knoppen van de nachtwachter
  appStuur(res, 200, Object.assign(appVjKort(p, vandaag), { ok: true, woorden: sw || undefined, wachter: wk || undefined,
    auto: p.soort === 'besluit' && typeof S.telVoorstelKort === 'function' ? S.telVoorstelKort(p.id) : undefined,   // wv3771: klaargezet in de auto (weergave; de knop blijft de knop)
    waarom: p.waarom ? appKort(appVjGewoon(p.waarom), 600) : null, stappen: stappen, herkomst: herkomst, vraag: vraag,
    knoplink: vjKnoplinkVoor(p),   // wv4192 (3C91): { tekst, url } zolang hij geldt, { tekst, verlopen } daarna; alleen hier
    meting: p.meting ? appKort(appVjGewoon(p.meting), 400) : null, laatst_gemeten: p.laatst_gemeten || null,
    bewijs: p.bewijs ? appKort(appVjGewoon(p.bewijs), 400) : null, gesloten_door: p.gesloten_door || null, gesloten_op: p.gesloten_op || null,
    regels: rg ? S.appVjRegelsVorm(p, rg, appVjKanaal(p, rv, null)) : undefined,   // wv4195 (3C68): per regel een eigen antwoord, één Verstuur
    terug_ms: appVjTerugMs(p.id, nu, a.id), knop: p.soort === 'besluit' && !sw && !rg ? await appVjKnopVormDb(p, appVjKnopStand(p, rv, (await appVjAfgeleid(punten, nu)).map)) : undefined,   // wv1018, wv3692
    ja_nee: p.soort === 'besluit' && !sw && !rg ? appVjJaNee(stappen) || undefined : undefined }));   // wv4193 (3C11): Ja/Nee-uitleg bij de knoppen
}
// POST /app/voor-jou/keuze {id, van, keuze: gedaan|later|vanavond|wacht|vervallen|terug, tot?}. Onder het invoerslot (niet in APP_SLOT_VRIJ),
// sessie glijdt, alleen de primaire kant, 60 per uur, auditregel zonder tekst. ↩️ alleen binnen een minuut na een keuze op deze pod.
// wv4194 (3C84): "Niet nu" — vanavond = de kaart blijft open en wacht tot 20:00 (toon_vanaf, mk_voor_jou_toon; vanaf 22:00 niet meer);
// wacht = later tot over 2, 7 of 14 dagen, met "wacht op iemand anders" in het bewijs. later blijft voor Morgen en een oude app.
const VJU = (function () { try { return require(typeof __dirname === 'string' ? path.join(__dirname, 'vj-uitgang.js') : './vj-uitgang.js'); } catch (e) { logError('vj-uitgang', e); return null; } })();
// wv4194 (3C17): Lukt niet / Doe jij het per kaart {soort, t, job} in APP_DATA/vj-uitgang.json (0600, 2 dagen); de stand volgt de beurt
const APP_VJ_UITGANG = path.join(APP_DATA, 'vj-uitgang.json');
function appVjUitgangStaat() { if (!appStaat.vjUitgang) appStaat.vjUitgang = appLeesJson(APP_VJ_UITGANG, {}) || {}; return appStaat.vjUitgang; }
function appVjUitgang(id, nu) {
  if (!VJU) return null;
  const u = appVjUitgangStaat()[id];
  return u ? VJU.stand(u, function (j) { return j && jobs[j] ? jobs[j].status : null; }, nu == null ? Date.now() : nu) : null;
}
function appVjUitgangZet(id, soort, job) {
  const st = appVjUitgangStaat();
  VJU.ruim(st, Date.now());
  if (soort === 'opmerking') delete st[id];
  else st[id] = { soort: soort, t: Date.now(), job: job };
  try { appSchrijfJson(APP_VJ_UITGANG, st); } catch (e) { logError('vj-uitgang', e); }   // lukt schrijven niet: de stand geldt tot een herstart
}
async function appVoorJouKeuze(req, res, a, d) {
  const id = d.id, keuze = String(d.keuze || ''), van = String(d.van || '');
  if (!Number.isInteger(id) || id < 1 || id > 999999999 || !Object.hasOwn({ gedaan: 1, later: 1, vanavond: 1, wacht: 1, vervallen: 1, terug: 1, heropen: 1 }, keuze)) return appWeiger(res, 400, 'ongeldige keuze', 'voor-jou velden');
  if (keuze === 'vanavond' && !VJU) return appWeiger(res, 503, 'Vanavond kan nu niet; kies Morgen', 'vj-uitgang ontbreekt');
  const nu = Date.now(), vandaag = appYmd(nu);
  let tot = null, toon = null;
  if (keuze === 'later' || keuze === 'wacht') {
    tot = String(d.tot || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tot) || !(tot > vandaag) || tot > appYmdPlus(vandaag, 60)) return appWeiger(res, 400, 'kies een dag na vandaag (hooguit 60 dagen)', 'voor-jou tot');
  }
  if (keuze === 'vanavond') {
    toon = VJU.vanavondTot(nu);
    if (!toon) return appWeiger(res, 400, 'na 22:00 kan Vanavond niet meer; kies Morgen', 'voor-jou vanavond te laat');
  }
  if (keuze !== 'terug' && keuze !== 'heropen' && ['open', 'later'].indexOf(van) < 0) return appWeiger(res, 400, 'ongeldige keuze', 'voor-jou van');
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het straks', 'rol passief');
  if (!appTeller('voorjou', APP_VJ_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_VJ_PER_UUR + ')', 'grens voor-jou');
  let punten;
  try { appStaat.vjCache = null; punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen; probeer het zo opnieuw', 'voor-jou lezen'); }
  const p = punten.find(function (x) { return x.id === id; });
  if (!p) return appWeiger(res, 404, 'dit punt staat niet (meer) in je lijst; ververs', 'voor-jou ' + id + ' weg');
  // wv4739 (Codex MOET 1): Gedaan uit de auto bindt aan de kaarttekst die David hoorde en eist een niet-gevoelige doe-kaart, op deze verse lezing
  if (d.tekst_id !== undefined && (keuze !== 'gedaan' || typeof S.telDoenKaart !== 'function' || !(function () { const k = S.telDoenKaart(p); return k && !k.gevoelig && k.tekst_id === d.tekst_id; })())) {
    res._app.reden = 'voor-jou gedaan #' + id + ' -> tekst gewijzigd of gevoelig (onderweg)';
    return appStuur(res, 409, { ok: false, fout: 'deze kaart is intussen veranderd; lees hem opnieuw', tekst_gewijzigd: true });
  }
  let body;
  const t = appStaat.vjTerug[id];
  // Fable wv335 #3: elke app-keuze krijgt een herkomstregel als bewijs (geen tekst van David); de beheerronde leest daaraan af
  // dat David het in de app deed, en bij een besluit ("Al beantwoord") zoekt hij het antwoord zelf in het register.
  const wat = keuze === 'gedaan' ? (p.soort === 'besluit' ? 'Al beantwoord' : 'Gedaan') : keuze === 'later' ? 'Later tot ' + appVjDag(tot)
    : keuze === 'wacht' ? 'Niet nu: wacht op iemand anders, vraag het opnieuw op ' + appVjDag(tot) : keuze === 'vanavond' ? 'Niet nu: vanavond om ' + VJU.klokNL(toon)
    : keuze === 'vervallen' ? 'Niet meer nodig' : keuze === 'heropen' ? 'Terug (weer open)' : 'Terugdraaien';
  const bewijs = 'app ' + appVjDag(vandaag) + ' ' + appKlok(new Date(nu).toISOString()) + ': David tikte ' + wat;
  let fn = 'mk_voor_jou_status';
  if (keuze === 'terug') {
    if (!t || t.apparaat !== a.id) return appWeiger(res, 409, 'terugdraaien kan hier niet (meer); zet het punt zelf goed of zeg het Socev', 'voor-jou terug onbekend');
    if (t.tot <= nu) return appWeiger(res, 409, 'terugdraaien kan alleen tot een minuut na je keuze', 'voor-jou terug te laat');
    // wv4194: Vanavond terug = weer meteen zichtbaar (open; een zichtbare later-kaart was dat in feite al)
    if (t.naar === 'vanavond') { fn = 'mk_voor_jou_toon'; body = { p_sleutel: p.sleutel, p_van: 'open', p_toon: null, p_door: 'david', p_bewijs: bewijs, p_was: t.toon || null }; }   // review MOET 1: alleen de eigen Vanavond
    else body = { p_sleutel: p.sleutel, p_van: t.naar, p_naar: t.van, p_door: 'david', p_bewijs: bewijs, p_later_tot: t.van === 'later' ? t.later_tot : null };
  } else if (keuze === 'heropen') {
    // wv4471 (Overzicht als lijst, review MOET 5): een afgevinkte kaart kan 7 dagen terug, vanuit Afgehandeld en voorbij
    if (!appVjHeropenKan(p, nu)) return appWeiger(res, 409, 'deze kaart kan niet meer terug; zeg het Socev als hij toch nog moet', 'voor-jou heropen kan niet');
    body = { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'open', p_door: 'david', p_bewijs: bewijs };
  } else if (keuze === 'vanavond') {
    fn = 'mk_voor_jou_toon';
    body = { p_sleutel: p.sleutel, p_van: van, p_toon: new Date(toon).toISOString(), p_door: 'david', p_bewijs: bewijs };
  } else {
    body = { p_sleutel: p.sleutel, p_van: van, p_naar: keuze === 'wacht' ? 'later' : keuze, p_door: 'david', p_bewijs: bewijs, p_later_tot: tot };
  }
  // wv1229: Gedaan op een kaart met een voorwaarde (bv. herstart naar een nieuwe versie) telt pas als die nu waar is
  let vwGezien = null;   // wv4197: wat de controle zag, voor de melding na Gedaan
  const vw = keuze === 'gedaan' && p.soort !== 'besluit' && p.voorwaarde && typeof p.voorwaarde === 'object' && p.voorwaarde.veld ? p.voorwaarde : null;   // Fable diffreview #2
  if (vw) {
    const m = await appVjVoorwaardeMeet(vw, p);
    if (m.waar === false) {
      const tekst = appVjNogNietTekst(vw, m);
      let rn;
      try { rn = await appSbRpc('mk_voor_jou_nog_niet', { p_sleutel: p.sleutel, p_van: van, p_tik: bewijs, p_meting: tekst }); } catch (e) {
        logError('app-voor-jou', e); appStaat.vjCache = null;
        return appWeiger(res, 503, 'opslaan lukte nu niet; probeer het zo opnieuw', 'voor-jou rpc');
      }
      appStaat.vjCache = null;
      res._app.reden = 'voor-jou gedaan #' + id + ' -> nog niet (voorwaarde)';
      if (!rn || rn.ok !== true) return appStuur(res, 409, { ok: false, fout: 'dit punt is intussen veranderd; ververs de lijst', nu: rn && typeof rn.nu === 'string' ? rn.nu : null });
      const n = Number(rn.punt && rn.punt.voorwaarde && rn.punt.voorwaarde.nog_niet_n) || 1;
      if (n >= 2) logError('app-voor-jou', new Error('voorwaarde ' + p.sleutel + ' al ' + n + 'x niet waar bij Gedaan: ' + m.spoor));   // Fable vooraf #1: de ronde ziet dit
      return appStuur(res, 409, { ok: false, fout: tekst, nog_niet: true, nu: van });
    }
    if (m.waar === null && appVjIsControle(vw)) {   // wv4197: controle niet vast te stellen = Davids tik telt, zonder versie-kanttekening
      body.p_reden = 'wv4197 controle niet vast te stellen: ' + m.spoor;
    } else if (m.waar === null) {   // niet vast te stellen: David niet vastzetten op een meetfout (zoals vóór wv1229), wel een spoor
      body.p_bewijs = bewijs + ' (nieuwe versie niet vast te stellen)';
      body.p_reden = 'wv1229 voorwaarde niet vast te stellen: ' + m.spoor;
      logError('app-voor-jou', new Error('voorwaarde ' + p.sleutel + ' niet vast te stellen: ' + m.spoor));
    } else { body.p_reden = (appVjIsControle(vw) ? 'wv4197 controle waar: ' : 'wv1229 voorwaarde waar: ') + m.spoor; if (m.gezien) vwGezien = m.gezien; }
  }
  let r;
  try { r = await appSbRpc(fn, body); } catch (e) {
    logError('app-voor-jou', e); appStaat.vjCache = null;
    // Fable wv335 #7: bij een time-out kan het toch gelukt zijn
    return appWeiger(res, 503, /timeout|abort/i.test(String(e && (e.name + ' ' + e.message))) ? 'geen antwoord van de databank; kijk zo bij Ververs of het gelukt is' : 'opslaan lukte nu niet; probeer het zo opnieuw', 'voor-jou rpc');
  }
  appStaat.vjCache = null;
  res._app.reden = 'voor-jou ' + keuze + ' #' + id + ' -> ' + (r && r.ok ? 'ok' : 'conflict');
  if (!r || r.ok !== true) {
    if (keuze === 'terug') delete appStaat.vjTerug[id];
    return appStuur(res, 409, { ok: false, fout: 'dit punt is intussen veranderd; ververs de lijst', nu: r && typeof r.nu === 'string' ? r.nu : null });
  }
  if (keuze === 'heropen') { /* geen ↩️ op Terug zelf: vink hem gewoon opnieuw af */ }
  else if (keuze === 'terug') { delete appStaat.vjTerug[id]; clearTimeout(appStaat.vjDoorzet[id]); delete appStaat.vjDoorzet[id]; clearTimeout(appStaat.vjVrijgeef[id]); delete appStaat.vjVrijgeef[id]; }
  else appStaat.vjTerug[id] = { van: van, naar: keuze === 'wacht' ? 'later' : keuze, later_tot: van === 'later' ? (p.later_tot || null) : null, tot: nu + APP_VJ_TERUG_MS, apparaat: a.id,
    toon: keuze === 'vanavond' && r.punt && r.punt.toon_vanaf ? r.punt.toon_vanaf : undefined };
  if (keuze === 'vervallen') appVjDoorzetLater(id, p.sleutel);   // wv506: de klus erachter na de ↩️-minuut ook dicht
  if (keuze !== 'terug' && keuze !== 'vanavond' && keuze !== 'heropen' && typeof hkNaKeuze === 'function') hkNaKeuze(p.sleutel);   // wv3905: herinneringskaart → de tik na de ↩️-minuut in het register
  const metKlus = p.soort !== 'besluit' && !!(p.herkomst && Array.isArray(p.herkomst.wv) && p.herkomst.wv.length);   // review wv1853 #5
  if (keuze === 'gedaan' && metKlus) appVjVrijgeefLater(id, p.sleutel);   // wv1853: de klus erachter na de ↩️-minuut vrij
  Object.keys(appStaat.vjTerug).forEach(function (k) { if (appStaat.vjTerug[k].tot <= nu) delete appStaat.vjTerug[k]; });
  const q = r.punt || {};
  const blijft = keuze === 'vanavond' && !(Date.parse(q.toon_vanaf || '') > Date.now());   // wv4194: spoed of deadline vandaag = de databank laat hem niet wachten
  const melding = keuze === 'gedaan' && vwGezien ? 'Gedaan. Gezien: ' + vwGezien + '.' : keuze === 'gedaan' ? (metKlus ? 'Gedaan. De klus erachter gaat zo verder en meet of het gelukt is.' : 'Gedaan. Socev kijkt bij de volgende ronde of het ook zo gemeten wordt.')
    : keuze === 'later' ? 'Op later gezet tot ' + appVjDag(tot) + '.' : keuze === 'wacht' ? 'Komt ' + appVjDag(tot) + ' terug; dan vraagt Socev het opnieuw.'
    : keuze === 'vanavond' ? (blijft ? 'Deze kaart moet vandaag af; hij blijft in je lijst.' : 'Komt vanavond om ' + VJU.klokNL(Date.parse(q.toon_vanaf)) + ' terug.')
    : keuze === 'vervallen' ? 'Weggehaald: niet meer nodig.' : keuze === 'heropen' ? 'Staat weer open.' : 'Teruggedraaid.';
  appStuur(res, 200, { ok: true, melding: melding, blijft: blijft || undefined, punt: Object.assign(appVjKort(Object.assign({}, p, { status: q.status || p.status, later_tot: q.later_tot, toon_vanaf: q.toon_vanaf }), vandaag), { terug_ms: appVjTerugMs(id, Date.now(), a.id) }) });
}
  return { APP_VJ_KNOP_BEWIJS_RE, VJU, appVjAfgeleid, appVjAfleidWoorden, appVjEigenVerouderd, appVjGewoon, appVjKanaal, appVjKnopStand, appVjKnopVorm, appVjKnopVormDb, appVjSluitGekoppeld, appVjUitgang, appVjUitgangZet, appVoorJouDetail, appVoorJouKeuze };
};
