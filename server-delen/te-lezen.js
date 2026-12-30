'use strict';
// server-delen/te-lezen.js — uit server.js geknipt (regels 13803–14092 van 731f72b) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_VJ_DOORZET_MS, APP_VJ_REGISTER, appAntwoord, appGeschiedenisRuw, appKort, appLeesEcht, appLeesStreng, appLogLees, appLogPad, appSbRpc, appSchrijfJson, appSha, appSleutelMasker, appStaat, appStuur, appTeller, appVraagLeeg, appWeiger, crypto, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, APP_GEZIEN_DAVID, APP_VJ_KNOP_BEWIJS_RE, agentsReg, appGezienDavid, appVjEigenVerouderd, appVjGewoon
// ── wv2245: Te lezen (bouwplan "Eén meldingenkanaal" § 4.8; David 2-11-2026 10:19, Ja 10:20 vraag-id d5f22ee1) ──
// Berichten die voor David zijn maar niets vragen: rapporten van klussen die rechtstreeks uit zijn opdracht kwamen, antwoorden op zijn
// eigen beurt die hij nog niet zag, en wat hij zelf bewaarde. Logica puur in te-lezen.js; hier het hele app-log (30 dagen, op mtime +
// grootte bewaard), de herkomst (mk_te_lezen_klussen, alleen lezen, 30 min per klus bewaard), gezien-david.json (tabs: gezien door
// David per gesprek; punten: in beeld geweest, voor het getal) en te-lezen.json (afgevinkt, bewaard; alleen ids en tijden).
// Ontbreekt te-lezen.js in de release, dan geen te_lezen in /app/voor-jou/kanaal en 404 op POST /app/te-lezen.
const teLezenMod = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'te-lezen.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('te-lezen-module', e); return null; } })();
// wv4698 (systeemreview 8-12, bouwlijst A3): klusrapporten in het archief i.p.v. als bericht (klusarchief.js, puur). Schakelaar: het bestand
// KLUSARCHIEF_UIT bestaat = alles zoals vóór wv4698 (geen vlag, geen filter, tellers zoals vroeger, geen dagregel); terugdraaien zonder uitrol.
const klusArchief = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'klusarchief.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('klusarchief-module', e); return null; } })();
const KLUSARCHIEF_UIT = process.env.KLUSARCHIEF_UIT || '/opt/data/klusarchief-uit';
function klusArchiefAan() { if (!klusArchief) return false; try { return !fs.existsSync(KLUSARCHIEF_UIT); } catch (e) { return false; } }
// wv3967: de vaste momenten van Voor jou (vj-moment.js, puur). Ontbreekt hij: geen momentstap en geen uitstel (de databank laat een
// kaart dan om het moment zelf zien: faalt open, er raakt niets kwijt).
const vjMoment = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'vj-moment.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('vj-moment-module', e); return null; } })();
// wv4471 (Overzicht als lijst): groep, simpel, samen en de seintjeszin per Voor jou-kaart (vj-groep.js, puur). Ontbreekt hij: geen
// groep in de lijst (de app zet alles dan onder Todo, of Onderhoud OVIS als socev).
const vjGroep = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'vj-groep.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('vj-groep-module', e); return null; } })();
const APP_TE_LEZEN = path.join(APP_DATA, 'te-lezen.json');
const APP_TE_LEZEN_KLUS_MS = 30 * 60 * 1000;
const APP_TE_LEZEN_FOUT_MS = 2 * 60 * 1000;
const APP_TE_LEZEN_PER_UUR = 300;
async function appTeLezenLog(kanaal) {
  let st;
  try { st = await fs.promises.stat(appLogPad(kanaal)); } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
  const c = (appStaat.teLezenLog = appStaat.teLezenLog || {})[kanaal];
  if (c && c.mtime === st.mtimeMs && c.size === st.size) return c.items.slice();
  const items = await appLogLees(kanaal);
  appStaat.teLezenLog[kanaal] = { mtime: st.mtimeMs, size: st.size, items: items };
  return items.slice();
}
// Een niet-lege VRAAG AAN DAVID-regel (zoals appInklapRapport) of een geregistreerde vraag: dat bericht staat in Moet iets of als kaart.
function appTeLezenVraag(x) {
  if (x && x.vraag_hash) return true;
  const a = String((x && x.antwoord) || ''), vr = /^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.*)$/gm;
  for (let m; (m = vr.exec(a));) if (!appVraagLeeg(m[1])) return true;
  return false;
}
// Herkomst per agentklus; alleen de klussen die nog niet bekend zijn worden gevraagd. Onleesbaar: null (geen klus-punten, wel de rest).
async function appTeLezenKlussen(jobs) {
  const c = appStaat.teLezenKlus = appStaat.teLezenKlus || { per: {}, foutOp: 0 };
  const nu = Date.now();
  const mis = jobs.filter(function (j) { const k = c.per[j]; return !k || nu - k.op > APP_TE_LEZEN_KLUS_MS; });
  if (mis.length) {
    if (c.foutOp && nu - c.foutOp < APP_TE_LEZEN_FOUT_MS) return null;
    let r;
    try { r = await appSbRpc('mk_te_lezen_klussen', { p_jobs: mis.slice(0, 2000) }); } catch (e) { c.foutOp = nu; logError('te-lezen', e); return null; }
    const kl = r && r.klussen && typeof r.klussen === 'object' && !Array.isArray(r.klussen) ? r.klussen : null;
    if (!kl) { c.foutOp = nu; logError('te-lezen', new Error('mk_te_lezen_klussen zonder klussen')); return null; }
    c.foutOp = 0;
    mis.forEach(function (j) { c.per[j] = { op: nu, k: kl[j] && typeof kl[j] === 'object' ? kl[j] : null }; });
    Object.keys(c.per).forEach(function (j) { if (nu - c.per[j].op > 4 * APP_TE_LEZEN_KLUS_MS) delete c.per[j]; });
  }
  const uit = {};
  jobs.forEach(function (j) { if (c.per[j] && c.per[j].k) uit[j] = c.per[j].k; });
  return uit;
}
// De eerste keer (geen bestand of geen sinds) wordt het startpunt vastgelegd; daarna alleen lezen (schrijven doet POST /app/te-lezen).
function appTeLezenStaat() {
  const r = appLeesStreng(APP_TE_LEZEN, {}), s = teLezenMod.staatNorm(r, Date.now());
  if (!r.sinds) { try { appSchrijfJson(APP_TE_LEZEN, s); } catch (e) { logError('te-lezen', e); } }
  return s;
}
async function appTeLezenPer() {
  const per = {};
  for (const k of ['hoofd', 'machinekamer']) {
    const r = await appGeschiedenisRuw(k, appTeLezenLog);
    if (r.fout) throw r.fout;
    per[k] = r.items;
  }
  return per;
}
// Voor GET /app/voor-jou/kanaal. moet = de punten van Moet iets (die tonen we hier niet nog eens).
async function appTeLezen(a, moet, nu, aanKaart) {   // wv4232: aanKaart = job_ids waar een getoonde afloopregel naartoe tikt
  const per = await appTeLezenPer();
  const klussen = {};   // wv3967: machinekamer-klusrapporten niet meer in Te lezen (mkKlussen false), dus geen herkomst nodig
  const g = S.appGezienDavid();
  const moetJobs = new Set((moet || []).map(function (m) { return m.job_id; }));
  const uit = teLezenMod.uit({ per: per, klussen: klussen, staat: appTeLezenStaat(), tabs: g ? g.tabs : {}, inBeeld: g ? g.punten : {},
    vraag: appTeLezenVraag, moet: moetJobs, nu: nu, aanKaart: aanKaart instanceof Set ? aanKaart : undefined, mkKlussen: false, gehoord: typeof S.telGehoord !== 'undefined' && S.telGehoord ? S.telGehoord.stand : undefined, momentSinds: vjMoment ? vjMoment.laatsteMoment(nu) : null,   // wv3967
    slotVan: function (job) { const e = S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, job) ? S.agentsReg[job] : null; return e && e.slot ? e.slot : null; } });   // wv4175 (3C75)
  // gezien-david.json onleesbaar: dan geen tabtijden, dus antwoorden die David misschien al zag; zeg dat (de app toont geen getal)
  return Object.assign(uit, { fout: klussen === null ? 'de rapporten van je klussen zijn nu niet te lezen' : null, gezien_bekend: !!g });
}
// wv4181 (besluitenpagina nr 389 = 3C89): GET /app/te-lezen/archief — Afgevinkt als leesarchief: alles wat David de afgelopen 15 dagen
// afvinkte, met de volle tekst (te-lezen.js archief). Alleen op verzoek (als David Afgevinkt opent), niet in de poll van Voor jou.
async function appTeLezenArchief(req, res) {
  if (!teLezenMod || typeof teLezenMod.archief !== 'function') return appWeiger(res, 404, 'onbekend', 'te-lezen archief');
  let per, staat;
  try { per = await appTeLezenPer(); staat = appTeLezenStaat(); } catch (e) { logError('te-lezen', e); return appWeiger(res, 503, 'het archief is nu niet te lezen; probeer het zo opnieuw', 'te-lezen archief'); }
  const items = teLezenMod.archief({ per: per, staat: staat, nu: Date.now(),
    slotVan: function (job) { const e = S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, job) ? S.agentsReg[job] : null; return e && e.slot ? e.slot : null; } });
  if (res._app) res._app.reden = 'te-lezen archief ' + items.length;
  appStuur(res, 200, { items: items, dagen: Math.round(teLezenMod.HOUD_MS / 86400000) });
}
// POST /app/te-lezen {job_id, kanaal, actie: gezien|terug|bewaar|niet-bewaren}. Onder het invoerslot (David die werkt); geen inhoud in
// de audit. Op een vaste plek niets uit het hoofdkanaal (zoals Moet iets). Bewaren alleen van een bericht dat in dat gesprek staat.
async function appTeLezenZet(req, res, a, d) {
  if (!teLezenMod) return appWeiger(res, 404, 'onbekend', 'te-lezen module');
  // wv3678 (nr 130, 2C30): {items: [{job_id, kanaal}], actie: gezien|terug} = "Alles gezien" of Zet terug in één aanroep (telt één keer)
  if (d && Array.isArray(d.items) && typeof teLezenMod.zetVeel === 'function') {
    const actieV = String(d.actie || '');
    if (!appTeller('telezen', APP_TE_LEZEN_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens te-lezen');
    let staatV;
    try { staatV = appLeesStreng(APP_TE_LEZEN, {}); } catch (e) { logError('te-lezen', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen', 'te-lezen staat'); }
    const zv = teLezenMod.zetVeel(staatV, d.items, actieV, Date.now());
    if (zv.fout) return appWeiger(res, 400, zv.fout, 'te-lezen veel ' + actieV);
    try { appSchrijfJson(APP_TE_LEZEN, zv.staat); } catch (e) { logError('te-lezen', e); return appWeiger(res, 500, 'opslaan lukte niet', 'te-lezen schrijven'); }
    if (res._app) res._app.reden = 'te-lezen ' + actieV + ' alle ' + d.items.length;
    return appStuur(res, 200, { ok: true, actie: actieV, aantal: d.items.length,
      job_ids: d.items.map(function (i) { return String(i.job_id); }) });
  }
  const kanaal = String((d && d.kanaal) || ''), job = String((d && d.job_id) || ''), actie = String((d && d.actie) || '');
  if (!appTeller('telezen', APP_TE_LEZEN_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens te-lezen');
  let bestaat = null;
  if (actie === 'bewaar' && teLezenMod.JOB_RE.test(job) && (kanaal === 'hoofd' || kanaal === 'machinekamer')) {
    try {
      const r = await appGeschiedenisRuw(kanaal, appTeLezenLog);
      if (r.fout) throw r.fout;
      const x = r.items.find(function (i) { return i && i.job_id === job && String(i.antwoord || '').trim() && i.soort !== 'telegram' && i.soort !== 'zoek'; });
      if (x) bestaat = Date.parse(x.t) || null;
    } catch (e) { logError('te-lezen', e); return appWeiger(res, 503, 'het gesprek is nu niet te lezen; probeer het zo opnieuw', 'te-lezen lezen'); }
  }
  let staat;
  try { staat = appLeesStreng(APP_TE_LEZEN, {}); } catch (e) { logError('te-lezen', e); return appWeiger(res, 503, 'de lijst is nu niet te lezen', 'te-lezen staat'); }
  const z = teLezenMod.zet(staat, { job_id: job, kanaal: kanaal, actie: actie }, Date.now(), bestaat);
  if (z.fout) return appWeiger(res, z.fout === 'onbekende actie' || z.fout === 'ongeldig bericht' || z.fout === 'onbekend gesprek' ? 400 : 409, z.fout, 'te-lezen ' + actie);
  try { appSchrijfJson(APP_TE_LEZEN, z.staat); } catch (e) { logError('te-lezen', e); return appWeiger(res, 500, 'opslaan lukte niet', 'te-lezen schrijven'); }
  if (res._app) res._app.reden = 'te-lezen ' + actie + ' ' + kanaal + ' ' + job;
  appStuur(res, 200, { ok: true, actie: actie, job_id: job, bewaard: !!z.staat.bewaard[job], gezien: z.staat.gezien[job] || null });
}
// review wv594 #2: een kaart die niet meer op David wacht (dicht, of later met een datum na vandaag) gaat uit gezien-david.json, zodat
// hij opnieuw telt als hij terugkomt (heropend, later verlopen); zoals gezienBijwerken in de app. Alleen kaarten die de lijst echt
// noemt of die er langer dan 7 dagen dicht uit is (een lege lijst wist niets) en niet in de ↩️-minuut (een ongedaan gemaakte keuze is niet nieuw). Schrijft alleen als
// er iets weg moet.
function appMoetGezienOpruim(punten, nu, vandaag) {
  try {
    const weg = [];
    (punten || []).forEach(function (p) {
      if (!p || p.id == null) return;
      const wacht = p.status === 'open' || (p.status === 'later' && !(String(p.later_tot || '') > vandaag));
      const t = appStaat.vjTerug && appStaat.vjTerug[p.id];
      if (wacht || (t && t.tot > nu)) return;
      const g = Date.parse(p.gesloten_op || '') || 0;
      if (g && nu - g < APP_VJ_DOORZET_MS) return;   // net gekozen: na een pod-herstart kent vjTerug hem niet meer
      weg.push('k:' + p.id, 'k:' + p.id + ':over');
    });
    const g = S.appGezienDavid();
    if (!g) return;
    // Fable-diffreview wv926 #5: een kaart die de lijst niet meer noemt (langer dan 7 dagen dicht) ook; alleen bij een niet-lege lijst
    const ids = {};
    (punten || []).forEach(function (p) { if (p && p.id != null) ids[String(p.id)] = 1; });
    if (Object.keys(ids).length) Object.keys(g.punten).forEach(function (k) { const m = /^k:(\d+)(:over)?$/.exec(k); if (m && !ids[m[1]]) weg.push(k); });
    if (!weg.some(function (k) { return g.punten[k]; })) return;
    weg.forEach(function (k) {
      const x = Date.parse(g.punten[k] || '');   // wv4702: wat weggaat, telt nog voor "niets nieuws sinds …"
      if (Number.isFinite(x) && !(Date.parse(g.laatst || '') >= x)) g.laatst = new Date(x).toISOString();
      delete g.punten[k];
    });
    appSchrijfJson(S.APP_GEZIEN_DAVID, g);
  } catch (e) { logError('gezien-david', e); }
}
// Gezien door David (gezien-david.json, fase 3) voor de sleutels die Voor jou nu toont; null = bestand onleesbaar (app: onbekend).
// wv4702 (systeemreview A4, "niets nieuws sinds <moment>" bovenaan): wanneer David voor het laatst iets nieuws zag (gezien-david.json laatst,
// of anders het jongste punt dat er nog staat); null = onbekend
function appGezienLaatst() {
  const g = S.appGezienDavid();
  if (!g) return null;
  let t = Date.parse(g.laatst || '');
  Object.keys(g.punten).forEach(function (k) { const x = Date.parse(g.punten[k]); if (Number.isFinite(x) && !(x <= t)) t = x; });
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function appMoetGezien(sleutels) {
  const g = S.appGezienDavid();
  if (!g) return null;
  const uit = {};
  sleutels.forEach(function (s) { if (g.punten[s]) uit[s] = g.punten[s]; });
  return uit;
}
// wv404: {keuze, t} als dit besluit via een knop beantwoord is (kaartdruk in het bewijs, of een antwoord in vragen.json), anders null
function appVjBeantwoordKort(p, vr, afgeleid) {
  if (p.soort !== 'besluit') return null;
  const b = S.APP_VJ_KNOP_BEWIJS_RE.exec(String(p.bewijs || ''));
  if (b && p.status === 'gedaan') return { keuze: b[1].toLowerCase(), t: p.gesloten_op || null };
  const ks = appVjKaartSleutel(p), gek = appVjGekoppeld(p, afgeleid);
  const eigen = vr[ks.job + ':' + ks.hash];
  const x = (S.appVjEigenVerouderd(p, eigen) ? null : appAntwoord(eigen)) || (gek ? appAntwoord(vr[gek]) : null);
  return x ? { keuze: x.keuze, t: x.t } : null;
}
// Registerrijen (Open vragen aan David.md), op mtime bewaard. Kolommen: gesteld | kanaal | vraag | aanname | status | bewijs
async function appVjRegister() {
  const st = await fs.promises.stat(APP_VJ_REGISTER);
  const c = appStaat.vjRegister;
  if (c && c.mtime === st.mtimeMs && c.size === st.size) return c.rijen;
  const tekst = await appLeesEcht(APP_VJ_REGISTER, 'utf8');
  const rijen = [];
  tekst.split('\n').forEach(function (r) {
    if (r.indexOf('| 20') !== 0) return;
    const k = r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(function (x) { return x.replace(/\\\|/g, '|').trim(); });   // \| in een wikilink is geen kolomgrens
    if (k.length < 6) return;
    rijen.push({ gesteld: k[0], kanaal: k[1], vraag: k[2], aanname: k[3], status: k[4].replace(/\*/g, '') });
  });
  appStaat.vjRegister = { mtime: st.mtimeMs, size: st.size, rijen: rijen };
  return rijen;
}
function appVjRegisterMatch(rijen, sl) {   // zelfde regel als voor-jou.py register_match: 'tijd' of 'tijd#kenmerk'
  const i = String(sl).indexOf('#'), g = i < 0 ? String(sl) : String(sl).slice(0, i), k = i < 0 ? '' : String(sl).slice(i + 1).toLowerCase();
  return rijen.filter(function (r) { return r.gesteld === g && (!k || (r.kanaal + ' ' + r.vraag).toLowerCase().indexOf(k) >= 0); });
}
function appVjTijd(gesteld) { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(String(gesteld)); return m ? Number(m[3]) + '-' + Number(m[2]) + ' ' + m[4] : String(gesteld).slice(0, 16); }
function appVjOpmaakWeg(t) { return String(t || '').replace(/\*\*|__|`/g, '').replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2'); }
// Stap met een commando: tussen backticks, of na "Typ:" (tot een toelichting tussen haakjes) -> kopieerknop in de app
function appVjStap(s) {
  s = appKort(s, 2000);   // David 23-12-2026: een stap staat voluit op de kaart; 400 kapte een betaalopdracht af
  const bt = /`([^`]{2,300})`/.exec(s);
  if (bt) return { tekst: S.appVjGewoon(s.replace(/`/g, '')), commando: bt[1].trim() };   // wv646: commando ongemoeid
  const ty = /^(?:Typ|Voer uit|Commando)\s*:\s*(.+?)(?:\s+\([^)]*\))?\s*$/i.exec(s);
  return ty ? { tekst: S.appVjGewoon(s), commando: ty[1].trim() } : { tekst: S.appVjGewoon(s), commando: null };
}
// wv404: de vraag van een besluit uit het register (zoals de details hem tonen) plus de herkomstregels. vraag.tekst/voorstel
// zijn VOLLEDIG (geen afkapping): wat David boven de knoppen ziet, gaat letterlijk naar Socev. regOpen = de registerrij staat nog
// open; elders = hij is beantwoord of afgehandeld (met de tijd uit de statuscel als die erin staat).
const APP_VJ_VRAAG_MAX = 1500;   // langer = geen knoppen ("antwoord in het gesprek"): een Ja op een lap tekst is geen bevestiging
async function appVjRegisterVraag(p) {
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const reg = (Array.isArray(h.register) ? h.register : []).map(String).slice(0, 6);
  const uit = { herkomst: [], vraag: null, leesbaar: true };
  if (!reg.length) return uit;
  let rijen = null;
  try { rijen = await appVjRegister(); } catch (e) { logError('app-voor-jou', e); rijen = null; uit.leesbaar = false; }
  reg.forEach(function (sl) {
    const m = rijen ? appVjRegisterMatch(rijen, sl) : [];
    const tijd = appVjTijd(sl.split('#')[0]);
    // wv621: een sleutel die op meer dan één registerrij past, koppelt aan geen enkele (19-10: kaart wv561 toonde de Outlook-vraag
    // omdat "2026-10-17" ook bij die rij paste, en een Ja sloot de verkeerde handeling). Geen vraag, geen knoppen.
    if (m.length > 1) { uit.dubbel = true; uit.herkomst.push({ soort: 'vraag', tekst: 'Vraag van ' + tijd + ' (past op ' + m.length + ' vragen in het register)' }); return; }
    const r = m[0];
    if (!r) { uit.herkomst.push({ soort: 'vraag', tekst: 'Vraag van ' + tijd + (rijen ? ' (niet meer in het register)' : '') }); return; }
    // wv580: een sleutel in de vraag wordt [sleutel weggelaten]; de vraag zelf (met knoppen) blijft staan
    // vóór én na het weghalen van opmaak: `__` kan in een sleutel staan (Fable wv580 #3)
    const vt = appSleutelMasker(appVjOpmaakWeg(appSleutelMasker(r.vraag))), at = appSleutelMasker(appVjOpmaakWeg(appSleutelMasker(r.aanname)));
    // Fable wv335 #2: ook kanaal en status uit het (ongefilterde) register door de sleuteltoets
    const kanaal = appKort(appSleutelMasker(String(r.kanaal).replace(/\s*\(.*$/, '')), 40), stand = appKort(appSleutelMasker(appVjOpmaakWeg(appSleutelMasker(String(r.status).split(/[;—(]/)[0]))), 60);
    uit.herkomst.push({ soort: 'vraag', tekst: 'Vraag van ' + tijd + (kanaal ? ' (' + kanaal + ')' : '') + (stand ? ' — ' + stand : '') });
    if (uit.kanaalRuw === undefined) uit.kanaalRuw = String(r.kanaal || '');   // wv1821: kanaal van de eerste registerrij, ook bij een taakkaart (Anders)
    if (p.soort === 'besluit' && !uit.vraag) {
      const open = /^(open|deels|wacht|uitgesteld)/i.test(r.status);
      const tm = appVjStatusTijd(r.status);
      uit.vraag = { tekst: vt, voorstel: at || null, gesteld: tijd, kanaalTekst: kanaal || null,
        kanaalRuw: String(r.kanaal || ''), regSleutel: sl, regOpen: open,
        elders: open ? null : { t: tm, stand: stand || null } };
    }
  });
  return uit;
}
// Fable wv404 #4: tijd uit de statuscel ("beantwoord: JA 11-10 12:30", "afgehandeld 2026-10-11 (…)"): eerst jjjj-mm-dd, dan d-m;
// nooit een stuk van een jaartal als dag lezen. Geeft "d-m" of "d-m uu:mm", of null.
function appVjStatusTijd(st) {
  st = String(st || '');
  const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}:\d{2}))?/.exec(st);
  if (iso) return Number(iso[3]) + '-' + Number(iso[2]) + (iso[4] ? ' ' + iso[4] : '');
  const dm = /(?<![\d-])(\d{1,2})-(\d{1,2})(?:-\d{4})?(?![\d-])(?:,?\s+(?:om\s+)?(\d{1,2}:\d{2}))?/.exec(st);
  return dm && Number(dm[2]) >= 1 && Number(dm[2]) <= 12 ? Number(dm[1]) + '-' + Number(dm[2]) + (dm[3] ? ' ' + dm[3] : '') : null;
}
// FNV-1a zoals appVraagUit (vraag_id in Telegram)
function appVjFnv(t) { let h = 0x811c9dc5; for (const ch of String(t)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
// wv3010: vingerafdruk van de kaartinhoud (titel, waarom, stappen, waar, deadline) zoals de databank hem gaf bij de druk. Gaat mee in het
// antwoord in vragen.json (kaart_hash); mk-scripts/toestemming.py rekent hem na (zelfde JSON, sha256) in plaats van een tijdvenster rond
// het sluiten van de kaart: die sluit pas bij de start van de beurt, en dat kan minuten later zijn als de machinekamer bezig is.
function appVjInhoudHash(p) {
  const s = function (x) { return x == null ? '' : String(x); };
  return crypto.createHash('sha256').update(JSON.stringify([s(p.titel), s(p.waarom), (Array.isArray(p.stappen) ? p.stappen : []).map(s), s(p.waar), s(p.deadline)]), 'utf8').digest('hex');
}
// Eigen vraag-id van een kaart: stabiel per kaart + registerrij (niet op de tekst: een kleine tekstwijziging in het register mag geen
// tweede Ja mogelijk maken). De job-helft is geen echte job; appKnop krijgt de tekst dan via de kaartcontext.
function appVjKaartSleutel(p) {
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const bron = Array.isArray(h.register) && h.register.length ? String(h.register[0]) : 'kaart';
  return { job: appSha('voorjou:' + p.sleutel).slice(0, 16), hash: appVjFnv('voorjou:' + p.sleutel + ':' + bron) };
}
// herkomst.vraag = "<job>:<hash>" van een bestaande app-vraag (vragen.json), als een agent of de ronde die meegaf
function appVjHerkomstVraag(p) {
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const l = (Array.isArray(h.vraag) ? h.vraag : [h.vraag]).map(String).filter(function (x) { return /^[a-f0-9]{16}:[a-f0-9]{8}$/.test(x); });
  return l[0] || null;
}
// wv1018: herkomst.vraag, anders de afgeleide koppeling (appVjAfleidUit, als kaart-id -> "job:hash" meegegeven)
function appVjGekoppeld(p, afgeleid) {
  return appVjHerkomstVraag(p) || (afgeleid && p && Object.prototype.hasOwnProperty.call(afgeleid, p.id) ? afgeleid[p.id] : null);
}
  return { APP_TE_LEZEN, APP_VJ_VRAAG_MAX, appGezienLaatst, appMoetGezien, appMoetGezienOpruim, appTeLezen, appTeLezenArchief, appTeLezenStaat, appTeLezenZet, appVjBeantwoordKort, appVjFnv, appVjGekoppeld, appVjHerkomstVraag, appVjInhoudHash, appVjKaartSleutel, appVjOpmaakWeg, appVjRegisterVraag, appVjStap, klusArchief, klusArchiefAan, teLezenMod, vjGroep, vjMoment };
};
