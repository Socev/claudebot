'use strict';
// server-delen/antwoorden-openklappen-afloop-terug.js — uit server.js geknipt (regels 13573–13735 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_JOB_RE, APP_VJ_MAX, appGeschiedenisRuw, appKort, appSleutelMasker, appStaat, appStuur, appVjBesloot, appVjControleBijLijst, appVjDoel, appVjGroepVelden, appVjHerinneringLater, appVjHeropenKan, appVjIsSocev, appVjJaNee, appVjKort, appVjModuleKaart, appVjPunten, appVjSamen, appVjSplitsing, appVjTerugMs, appVjVerplaatst, appVjVolgorde, appVjVrij, appVjWacht, appVjZichtbaar, appVragen, appWerkvoorraad, appYmd, jobs, logError, path, vjKnoplinkOpruim, vjKnoplinkVoor } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): AGENTS_AF, APP_VJ_KNOP_BEWIJS_RE, VJU, appGezienLaatst, appMoetGezien, appMoetGezienOpruim, appMoetIets, appMoetLog, appNuPlek, appSwSetVoor, appTeLezen, appVjAfgeleid, appVjBeantwoordKort, appVjGekoppeld, appVjGewoon, appVjKaartSleutel, appVjKnopStand, appVjKnopVormDb, appVjRegisterVraag, appVjStap, appVjUitgang, appVjVraagRegels, teLezenMod, telVoorstelKort, vjMoment, wachterKaarten
// ── wv4232 (besluitenpagina nr 948 = L48, David Ja 25-11-2026 22:18): antwoorden zonder openklappen, en de afloop terug op de kaart ──
// (1) snel: voor de eerste APP_VJ_SNEL_MAX open besluiten in de lijst de knopstand (dezelfde vorm als knop in het detail), zodat de app
// Ja / Nee / Anders meteen onder de vraag zet. Niet bij een gevoelige vraag (vingerafdruk), Stop (doorbouw-mededeling), knopstap,
// steekwoorden, regels of wachterknoppen: die blijven openklappen. De druk zelf loopt via POST /app/voor-jou/knop zoals altijd (tekst_id).
// (2) afloop: na een knopdruk één regel met wat er gebeurde (vj-afloop.js), en het antwoord of rapport daarbij niet ook los in Te lezen.
const APP_VJ_SNEL_MAX = 10;
const APP_VJ_AFLOOP_MS = 7 * 24 * 3600 * 1000;
const VJA = (function () { try { return require(typeof __dirname === 'string' ? path.join(__dirname, 'vj-afloop.js') : './vj-afloop.js'); } catch (e) { logError('vj-afloop', e); return null; } })();
async function appVjSnel(lijst, afMap) {
  const uit = {};
  let n = 0;
  for (const p of lijst) {
    if (n >= APP_VJ_SNEL_MAX) break;
    if (!p || p.soort !== 'besluit' || p.status !== 'open') continue;
    n++;
    try {
      if (S.appVjVraagRegels(p) || await S.appSwSetVoor(p)) continue;
      let wk = null;
      try { wk = typeof S.wachterKaarten !== 'undefined' && S.wachterKaarten ? S.wachterKaarten.detail(p) : null; } catch (e) { wk = null; }
      if (wk || vjKnoplinkVoor(p)) continue;
      const k = await S.appVjKnopVormDb(p, S.appVjKnopStand(p, await S.appVjRegisterVraag(p), afMap));
      if (!k.kan || k.gevoelig || k.stop) continue;
      const jn = appVjJaNee((Array.isArray(p.stappen) ? p.stappen : []).slice(0, 12).map(S.appVjStap));
      uit[p.id] = { knop: k, ja: jn && jn.ja ? jn.ja : undefined };
    } catch (e) { logError('vj-snel', e); }
  }
  return uit;
}
// De beurt die Davids knopdruk verwerkte (eigen kaartvraag of de gekoppelde chatvraag); een zelf-vrijgave (wv4196) heeft geen echte job.
function appVjKnopJob(p, v, afMap) {
  const ks = S.appVjKaartSleutel(p), sl = [ks.job + ':' + ks.hash], g = S.appVjGekoppeld(p, afMap);
  if (g) sl.push(g);
  for (const k of sl) { const x = v && v[k] && v[k].antwoord; if (x && APP_JOB_RE.test(String(x.job || ''))) return x.job; }
  return null;
}
async function appVjAfloopAlle(punten, nu, afMap) {
  const uit = { per: {} };
  if (!VJA) return uit;
  const kaarten = (punten || []).filter(function (p) { return p && p.status === 'gedaan' && p.gesloten_door === 'david' && nu - (Date.parse(p.gesloten_op || '') || 0) < APP_VJ_AFLOOP_MS; });
  if (!kaarten.length) return uit;
  let rijen = [];
  try { const wv = await appWerkvoorraad(); rijen = (wv && wv.items) || []; } catch (e) { logError('vj-afloop', e); }
  let v = {};
  try { v = appVragen(); } catch (e) { v = {}; }
  const perJob = {}, perKlus = {};
  for (const k of ['hoofd', 'machinekamer']) {
    try {
      const r = await appGeschiedenisRuw(k, S.appMoetLog);
      if (r.fout) throw r.fout;
      r.items.forEach(function (x) {
        if (!x || !APP_JOB_RE.test(String(x.job_id || ''))) return;
        const it = Object.assign({ kanaal: k }, x);
        perJob[x.job_id] = it;
        if (x.soort === 'socev' && APP_JOB_RE.test(String(x.agent_job || ''))) perKlus[x.agent_job] = it;
      });
    } catch (e) { logError('vj-afloop', e); }
  }
  const zin = function (t) { const u = S.AGENTS_AF ? S.AGENTS_AF.uitkomstUitRapport(t) : null; return u ? appSleutelMasker(S.appVjGewoon(u.zin)) : null; };
  const status = function (j) { return jobs[j] ? jobs[j].status : null; };
  kaarten.forEach(function (p) {
    const o = { rijen: rijen, knopJob: appVjKnopJob(p, v, afMap), log: function (j, klus) { return klus ? perKlus[j] : perJob[j]; }, zin: zin, jobStatus: status };
    try {
      const x = VJA.afloop(p, o);
      if (x) uit.per[p.id] = x;
    } catch (e) { logError('vj-afloop', e); }
  });
  return uit;
}
// Wat de app van een afloop krijgt (geen open/t: die zijn voor de pod)
function appVjAfloopVorm(x) {
  return x ? { stand: x.stand, tekst: appKort(x.tekst, 160), kanaal: x.kanaal === 'hoofd' || x.kanaal === 'machinekamer' ? x.kanaal : null, job_id: x.kanaal && x.job_id ? x.job_id : null } : undefined;
}
// ── wv5489 (David 1-1-2027 23:18: Agents zei "1 ding wacht op jou", Voor jou liet niets zien): één bron voor "wacht op jou" ──
// Wat in Voor jou open staat en nog geen antwoord heeft (zoals telbaar in de app, ook kaarten van klussen), met per kaart de plek waar het
// pas kan (null = nu). Agents (knop en stand), klustabjes, Broedstoof en OVIS Code lezen alleen dit.
// Uit: { n (regels die nu kunnen), punt (de eerste daarvan), kaart: {id: plek|null}, rij(w) → {punt, plek}|null voor een werkvoorraadrij }
async function appVjOpJou(nu) {
  const punten = await appVjPunten(), vandaag = appYmd(nu), plekVan = await S.appNuPlek(nu), verplaatst = appVjVerplaatst();
  const af = await S.appVjAfgeleid(punten, nu);
  let vr = {};
  try { vr = appVragen(); } catch (e) { vr = {}; }
  const lijst = punten.filter(function (p) { return appVjZichtbaar(p, vandaag); }).sort(appVjVolgorde(await appVjVrij(punten)))
    .map(function (p) { return Object.assign(appVjKort(p, vandaag), { beantwoord: S.appVjBeantwoordKort(p, vr, af.map), plek: plekVan(p) }, appVjGroepVelden(p, verplaatst, vandaag)); })
    .filter(function (x) { return !x.beantwoord && !x.voorbij; });
  appVjSamen(lijst);
  const kaart = {}, open = {};
  lijst.forEach(function (x) { open[x.id] = x; if (!(x.weekbundel && (x.samen || []).length)) kaart[x.id] = x.plek; });
  const hier = lijst.filter(function (x) {
    const ouder = x.samen_in != null ? open[x.samen_in] : null;
    if (!Object.prototype.hasOwnProperty.call(kaart, x.id)) return false;   // de vragen zelf staan los in de lijst
    return !x.plek && !(ouder && !ouder.weekbundel && !ouder.plek);
  });
  const rij = function (w) {
    if (!w || w.wacht_item_open === true || w.wacht_op_item === true) return null;   // wacht (ook) op een andere klus
    const bij = punten.filter(function (p) { return p.herkomst && Array.isArray(p.herkomst.wv) && p.herkomst.wv.some(function (n) { return Number(n) === Number(w.id); }); });
    const ids = bij.map(function (p) { return p.id; }).concat(bij.filter(function (p) { return p.status === 'samengevoegd' && p.samengevoegd_in; })
      .map(function (p) { const q = punten.find(function (x) { return x.sleutel === p.samengevoegd_in; }); return q ? q.id : null; }))
      .filter(function (id) { return id != null && Object.prototype.hasOwnProperty.call(kaart, id); })
      .sort(function (x, y) { return (kaart[x] ? 1 : 0) - (kaart[y] ? 1 : 0) || y - x; });
    return ids.length ? { punt: ids[0], plek: kaart[ids[0]] } : null;
  };
  return { n: hier.length, punt: hier.length ? hier[0].id : null, kaart: kaart, rij: rij };
}
async function appVoorJouRoute(req, res, a, kanaal) {
  res._app.stil = true;   // de app leest bij openen van Vandaag en op Ververs
  let punten;
  try { punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); return appStuur(res, 200, { ok: true, punten: [], later: [], meer: 0, fout: 'de lijst is nu niet te lezen' }); }
  if (await appVjControleBijLijst(punten)) { try { appStaat.vjCache = null; punten = await appVjPunten(); } catch (e) { logError('app-voor-jou', e); } }   // wv4197
  vjKnoplinkOpruim(punten);   // wv4192: knopstap van een kaart die dicht is weg
  const nu = Date.now(), vandaag = appYmd(nu);
  const eigen = punten;
  const zichtbaar = eigen.filter(function (p) { return appVjZichtbaar(p, vandaag); }).sort(appVjVolgorde(await appVjVrij(eigen))).slice(0, APP_VJ_MAX);   // wv4193 (3C52)
  // Net gekozen (↩️ nog mogelijk): blijft een minuut in de lijst, met de nieuwe stand
  const net = eigen.filter(function (p) { return !appVjZichtbaar(p, vandaag) && appVjTerugMs(p.id, nu, a.id) > 0; });
  const later = eigen.filter(function (p) { return p.status === 'later' && String(p.later_tot || '') > vandaag && !(appVjTerugMs(p.id, nu, a.id) > 0); })
    .map(function (p) { return { id: p.id, titel: appKort(p.titel, 120), later_tot: p.later_tot }; });
  // wv404: een kaart die via Ja / Nee / Anders dicht ging, blijft met "beantwoord" staan tot de volgende beheerronde (die meet elk open
  // punt: max laatst_gemeten = de laatste ronde), hooguit 24 u. Een besluit dat nog open staat maar al een druk heeft (in de rij) idem.
  // wv1705 (review #3): een modulekaart (Facturen, bank …) zet zelf laatst_gemeten; die telt niet als ronde
  const laatsteRonde = punten.reduce(function (m, p) { if (appVjModuleKaart(p)) return m; const t = Date.parse(p.laatst_gemeten || '') || 0; return t > m ? t : m; }, 0);
  const viaKaart = eigen.filter(function (p) {
    const g = Date.parse(p.gesloten_op || '') || 0;
    return p.status === 'gedaan' && S.APP_VJ_KNOP_BEWIJS_RE.test(String(p.bewijs || '')) && g > laatsteRonde && nu - g < 24 * 3600 * 1000 && net.indexOf(p) < 0;
  });
  let vr = {};
  try { vr = appVragen(); } catch (e) { vr = {}; }
  const af = await S.appVjAfgeleid(punten, nu);   // wv1018: vóór de lijst (beantwoord leest de afgeleide koppeling ook)
  // wv4232 (L48): knopstand voor de eerste besluiten in de lijst (alleen op het kanaal: de huidige app) en de afloop na een knopdruk
  let snel = {}, afl = { per: {} };
  if (kanaal) {
    try { snel = await appVjSnel(zichtbaar, af.map); } catch (e) { logError('vj-snel', e); snel = {}; }
    try { afl = await appVjAfloopAlle(eigen, nu, af.map); } catch (e) { logError('vj-afloop', e); }
  }
  const split = appVjSplitsing();   // wv4366: Socev-werk apart (socev: true), telt niet mee
  const verplaatst = appVjVerplaatst();   // wv4471: Davids "Verplaats naar …"
  let plekVan = function () { return null; };   // wv5489: "als je op de praktijk bent" achter de bron; niet vast te stellen = niets erbij
  if (kanaal) { try { plekVan = await S.appNuPlek(nu); } catch (e) { logError('app-nu', e); } }
  const lijst = zichtbaar.concat(net, viaKaart).map(function (p) { return Object.assign(appVjKort(p, vandaag), appVjDoel(p, a), { bundel: S.vjMoment && S.vjMoment.isMk(p.herkomst) ? 'machinekamer' : undefined, socev: split && appVjIsSocev(p) ? true : undefined, terug_ms: appVjTerugMs(p.id, nu, a.id), beantwoord: S.appVjBeantwoordKort(p, vr, af.map), auto: p.soort === 'besluit' && typeof S.telVoorstelKort === 'function' ? S.telVoorstelKort(p.id) : undefined,   // wv1706: module + doel; wv3771: klaargezet in de auto (alleen weergave)
    plek: plekVan(p) || undefined, snel: snel[p.id], afloop: appVjAfloopVorm(afl.per[p.id]) }, appVjGroepVelden(p, verplaatst, vandaag)); });   // wv4232; wv4471 groep
  appVjSamen(lijst);   // wv4471: dezelfde zaak uit twee bronnen = één regel
  // wv3100 (David 14-11 23:28, "inbox zero"): wat David vandaag zelf afhandelde (Gedaan, Niet meer nodig, Ja / Nee / Anders op de kaart) en
  // niet meer in de lijst staat, voor de ingeklapte regel "Afgehandeld vandaag" onderaan Voor jou. De app haalt beantwoorde en net gekozen
  // punten zelf uit de lijst; dit is alleen de terugvindplek. Geen lijst van de ronde of een agent (gesloten_door david), hooguit 30.
  const inLijst = new Set(lijst.map(function (p) { return p.id; }));
  const afgehandeld = eigen.filter(function (p) {
    const g = Date.parse(p.gesloten_op || '');
    // wv4197: ook een kaart die Socev zelf dichtzette omdat de controle het zag ("Gezien: …")
    const zelf = p.gesloten_door === 'david' || (p.gesloten_door === 'beheer' && p.status === 'gedaan' && /^Gezien: /.test(String(p.bewijs || '')));
    // wv4232 (L48): ook een eerder beantwoorde kaart zolang de afloop nog loopt, of als hij vandaag klaar kwam
    const x = afl.per[p.id], afloopNu = !!x && (x.open === true || (Number.isFinite(Date.parse(x.t || '')) && appYmd(Date.parse(x.t)) === vandaag));
    return (p.status === 'gedaan' || p.status === 'vervallen') && zelf && Number.isFinite(g) && (appYmd(g) === vandaag || (p.gesloten_door === 'david' && afloopNu) || appVjHeropenKan(p, nu)) && !inLijst.has(p.id);   // wv4471: wat terug kan, 7 dagen
  }).sort(function (x, y) { return String(y.gesloten_op).localeCompare(String(x.gesloten_op)); }).slice(0, 30)
    .map(function (p) { return { id: p.id, titel: appKort(p.titel, 120), status: p.status, t: p.gesloten_op, beantwoord: S.appVjBeantwoordKort(p, vr, af.map), afloop: appVjAfloopVorm(afl.per[p.id]),
      heropen: appVjHeropenKan(p, nu) || undefined }; });   // wv4471
  // wv4232 (Codex MOET 2): alleen een bericht waar een getoonde afloopregel naartoe tikt, staat niet ook los in Te lezen
  const aanKaart = new Set();
  lijst.concat(afgehandeld).forEach(function (x) { if (x.afloop && x.afloop.job_id) aanKaart.add(x.afloop.job_id); });
  // wv4194 (3C17): Doe jij het — zolang Socevs beurt loopt staat de kaart hier als "Socev doet het" (status socev; oude app toont het woord)
  if (S.VJU) eigen.forEach(function (p) {
    if (inLijst.has(p.id) || (p.status !== 'open' && p.status !== 'later')) return;
    const u = S.appVjUitgang(p.id, nu);
    if (S.VJU.verborgen(u)) afgehandeld.unshift({ id: p.id, titel: appKort(p.titel, 120), status: 'socev', t: u.t });
  });
  // wv594: Moet iets + gezien door David; een fout hier raakt de kaarten niet (moet_iets null = de app toont alleen de kaarten).
  // wv926 (Fable-diffreview #1): alleen op GET /app/voor-jou/kanaal (sinds wv946 de enige weg van de app); /app/voor-jou blijft zoals main.
  // wv3967: wat nog op een vast moment wacht (kaarten; in het kanaal ook de uitgestelde machinekamer-vragen), met het eerstvolgende moment
  const wachtend = eigen.filter(function (p) { return appVjWacht(p, nu) && !(split && appVjIsSocev(p)) && !appVjHerinneringLater(p, nu); });   // wv4366 (Codex MOET 1): Socev zelf telt niet; wv4518: een herinnering voor later ook niet
  const wacht = { n: wachtend.length, moment: null, tekst: null };
  const besloot = await appVjBesloot();   // wv4566: Socev besloot zelf (null = niet te lezen: geen veld)
  const basisAntwoord = { ok: true, punten: lijst, later: later, afgehandeld: afgehandeld, zichtbaar: 5, meer: Math.max(0, zichtbaar.length - 5),
    bijgewerkt: new Date(appStaat.vjCache && appStaat.vjCache.op || nu).toISOString(), fout: null, wacht: wacht, splitsing: split,
    besloot: besloot || undefined };
  const wachtMoment = function () {
    const eerst = wachtend.reduce(function (m, p) { const t = Date.parse(p.toon_vanaf); return t < m ? t : m; }, Infinity);
    const m = wacht.n ? (Number.isFinite(eerst) && wachtend.length === wacht.n ? eerst : S.vjMoment ? S.vjMoment.volgendMoment(nu) : eerst) : null;
    wacht.moment = Number.isFinite(m) ? new Date(m).toISOString() : null;
    wacht.tekst = wacht.moment && S.vjMoment ? S.vjMoment.momentTekst(m, nu) : null;
  };
  if (!kanaal) { wachtMoment(); return appStuur(res, 200, basisAntwoord); }
  let moet = null, moetFout = null;
  const uitgesteld = { n: 0 };
  // review wv594 #1: ontdubbelen tegen ALLE kaarten
  try { moet = await S.appMoetIets(punten, nu, af, uitgesteld); } catch (e) { logError('app-voor-jou', e); moetFout = 'de vragen zijn nu niet te lezen'; }
  wacht.n += uitgesteld.n; wachtMoment();
  const sleutels = [];
  lijst.forEach(function (p) { sleutels.push('k:' + p.id); if (p.deadline && p.deadline < vandaag) sleutels.push('k:' + p.id + ':over'); });
  (moet || []).forEach(function (m) { sleutels.push(m.punt); });
  // wv2245: Te lezen; een fout hier raakt Moet iets en de kaarten niet (te_lezen.fout, lege lijst). Zonder module: geen veld (oude stand).
  let teLezen;
  if (S.teLezenMod) {
    try { teLezen = await S.appTeLezen(a, moet, nu, aanKaart); } catch (e) { logError('te-lezen', e); teLezen = { punten: [], meer: 0, ongezien: 0, nieuw: 0, afgevinkt: [], bewaard: null, fout: 'Te lezen is nu niet te lezen', gezien_bekend: false }; }
    teLezen.punten.forEach(function (p) { sleutels.push(p.sleutel); });
  }
  S.appMoetGezienOpruim(punten, nu, vandaag);
  appStuur(res, 200, Object.assign(basisAntwoord, { moet_iets: moet, moet_fout: moetFout, gezien: S.appMoetGezien(sleutels), gezien_laatst: S.appGezienLaatst() }, teLezen ? { te_lezen: teLezen } : {}));   // wv4702: gezien_laatst
}
  return { appVoorJouRoute, appVjOpJou };
};
