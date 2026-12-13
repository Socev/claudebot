'use strict';
// wv3967 (David 22-11-2026 19:41 "Less is more, een korte todolijst in 'Voor Jou', die ook slechts op vaste momenten een paar keer per dag
// bijvullen"; Ja 22:31): de vaste momenten van Voor jou. Puur (geen bestand, geen netwerk): server.js en te-lezen.js rekenen hiermee.
// De databank houdt dezelfde momenten aan (machinekamer.voor_jou_moment_na, mk_voor_jou_moment); wijzig ze samen.
//   - een nieuwe kaart krijgt toon_vanaf = het eerste moment ≥ 10 min later (databank-trigger), machinekamer-zaken alleen 17:15;
//   - 5 minuten vóór elk moment kiest de momentstap (mk_voor_jou_moment) hooguit 5 nieuwe punten, hooguit 8 in beeld (Socev zelf: hooguit 5, wv4366);
//   - een vraag uit het machinekamer-gesprek en een klusrapport in Te lezen tellen pas na het eerstvolgende moment.

// wv4702 (systeemreview 8-12, A4): ochtend 07:15 → 07:00, dinsdag 06:45 (dan begint het spreekuur om 07:00; 07:15 viel erin en werd
// mediaan 38 min later geopend). 12:30 en 17:15 blijven (het derde moment is Davids keuze). De databank (mk_voor_jou_moment,
// voor_jou_moment_na) houdt dezelfde momenten aan.
const MOMENTEN = [[7, 0], [12, 30], [17, 15]];
const OCHTEND_DINSDAG = [6, 45];
// De momenten van een dag; weekdag 0 = zondag … 2 = dinsdag
function momentenVan(weekdag) { return weekdag === 2 ? [OCHTEND_DINSDAG, MOMENTEN[1], MOMENTEN[2]] : MOMENTEN; }
const STAP_VOOR_MS = 5 * 60 * 1000;     // de stap loopt 5 min vóór het moment (de pod tikt elke minuut)
const STAP_VENSTER_MS = 6 * 60 * 1000;  // ... in het venster [M − 6 min, M − 30 s]
// Dag-modules: wat over Davids dag gaat (zelfde lijst als machinekamer.voor_jou_dag_module)
const DAG_MODULES = ['facturen', 'intake', 'bandjes', 'agenda', 'kalender', 'bank', 'financien', 'nogbetalen', 'mail'];

const FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
// Nederlandse wandklok van een tijdstip: {y, mo, d, h, mi}
function wand(ms) {
  const o = {};
  FMT.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = Number(p.value); });
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}
// UTC-milliseconden van een Nederlandse wandkloktijd (zomer- en wintertijd; twee keer bijstellen is genoeg)
function nlMs(y, mo, d, h, mi) {
  const doel = Date.UTC(y, mo - 1, d, h, mi);
  let t = doel;
  for (let i = 0; i < 2; i++) { const w = wand(t); t += doel - Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s); }
  return t;
}
// Alle momenten van gisteren, vandaag en morgen (oplopend)
function rond(nu) {
  const w = wand(nu), uit = [];
  for (let dd = -1; dd <= 2; dd++) {
    const dag = new Date(Date.UTC(w.y, w.mo - 1, w.d + dd));
    momentenVan(dag.getUTCDay()).forEach(function (m) { uit.push(nlMs(dag.getUTCFullYear(), dag.getUTCMonth() + 1, dag.getUTCDate(), m[0], m[1])); });
  }
  return uit;
}
// Het laatste moment op of vóór nu (ms)
function laatsteMoment(nu) { return rond(nu).filter(function (m) { return m <= nu; }).pop(); }
// Het eerste moment ná nu (ms)
function volgendMoment(nu) { return rond(nu).filter(function (m) { return m > nu; })[0]; }
// Moet de momentstap nu lopen? Dan het moment (ms), anders null. gedaan = het moment waarvoor de stap al liep.
function stapMoment(nu, gedaan) {
  const m = volgendMoment(nu);
  if (m == null || m === gedaan) return null;
  const voor = m - nu;
  return voor <= STAP_VENSTER_MS && voor >= 30 * 1000 ? m : null;
}
// "12:30", "morgen 07:00" of "di 06:45" (voor de regel "N wachten op …")
function momentTekst(ms, nu) {
  const w = wand(ms), n = wand(nu);
  const klok = String(w.h).padStart(2, '0') + ':' + String(w.mi).padStart(2, '0');
  const dag = Date.UTC(w.y, w.mo - 1, w.d), vandaag = Date.UTC(n.y, n.mo - 1, n.d);
  if (dag === vandaag) return klok;
  if (dag - vandaag === 86400000) return 'morgen ' + klok;
  return ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][new Date(dag).getUTCDay()] + ' ' + klok;
}
// wv4366 (wv4326 stap 2, David 27-11-2026 "een lijst die leeg kan raken"): is deze kaart Socev-werk (werk AAN Socev) of Davids eigen werk?
// Socev-werk = alle drie: (1) herkomst heeft wv, register, manager of grondwet (een machinekamer-klus, de voor-jou-ronde/het register,
// een managerronde of een grondwetkaart); (2) herkomst.module staat niet in DAG_MODULES; (3) herkomst.werk is niet true (de kaartmaker
// zet "werk": true als de kaart over Davids werk of leven gaat en niet over hoe Socev werkt). Alles anders is Davids werk.
// De databank houdt dezelfde regel aan (machinekamer.voor_jou_is_mk); wijzig ze samen.
// wv4566: ook de bundelkaart van het weekmoment (weekbundel)
const SOCEV_BRONNEN = ['wv', 'register', 'manager', 'grondwet', 'weekbundel'];
function isSocev(herkomst) {
  const h = herkomst && typeof herkomst === 'object' && !Array.isArray(herkomst) ? herkomst : null;
  if (!h || h.werk === true) return false;
  return SOCEV_BRONNEN.some(function (k) { return Object.prototype.hasOwnProperty.call(h, k); }) && DAG_MODULES.indexOf(String(h.module || '')) < 0;
}
// Oude naam (wv3967: de bundel "Machinekamer"); zelfde regel
const isMk = isSocev;

// ── wv4793 (wv4790 "Voor jou op tijd en plek", ontwerp § 5; David 13-12-2026 19:35 "op werk om 11.30u ... nog eens rond 16.30") ──
// De SEINTJES volgen voortaan het dagschema hieronder; de momentstap (mk_voor_jou_moment) en de zichtbaarheid (toon_vanaf, voor_jou_moment_na)
// houden MOMENTEN hierboven aan: sinds wv4471 telt de momentstap alleen nog, en "Niet nu › Vanavond" blijft 17:15. De databank wijzigt dus niet.
//   - praktijkdag (ma–vr, David staat vandaag in het artsenrooster; vastgesteld vlak vóór het ochtendmoment): 11:30 en 16:30;
//     07:00 (di 06:45) en 12:30 vervallen. Uitzondering: stond er bij het vaststellen iets open dat verlopen is of vandaag moet (vroeg),
//     dan piept het ochtendmoment tóch (de ochtendrit kan uitvallen) en vervalt 16:30.
//   - geen praktijkdag, weekend, rooster onbekend of nog niet vastgesteld: de bestaande momenten (momentenVan).
// Een maximum op seintjes (3 per dag), nooit op taken.
const PRAKTIJK_MOMENTEN = [[11, 30], [16, 30]];
const SEINT_MAX_PER_DAG = 3;
const VASTSTEL_VOOR_MIN = 5;   // vaststellen 5 min vóór het ochtendmoment: 06:55, dinsdag 06:40
function seintMomentenVan(weekdag, dag) {
  const werkdag = weekdag >= 1 && weekdag <= 5;
  if (!werkdag || !dag || dag.praktijkdag !== true) return momentenVan(weekdag);
  return dag.vroeg === true ? [momentenVan(weekdag)[0], PRAKTIJK_MOMENTEN[0]] : PRAKTIJK_MOMENTEN;
}
// Minuut van de dag waarop het dagschema wordt vastgesteld
function vaststelMinuut(weekdag) { const o = momentenVan(weekdag)[0]; return o[0] * 60 + o[1] - VASTSTEL_VOOR_MIN; }
function ymdVan(ms) { const w = wand(ms); return w.y + '-' + String(w.mo).padStart(2, '0') + '-' + String(w.d).padStart(2, '0'); }
// Seintmomenten van gisteren t/m morgen; dagVan(ymd) geeft het vastgestelde dagschema ({praktijkdag, vroeg}) of null
function seintRond(nu, dagVan) {
  const w = wand(nu), uit = [];
  for (let dd = -1; dd <= 1; dd++) {
    const dag = new Date(Date.UTC(w.y, w.mo - 1, w.d + dd));
    const ymd = dag.toISOString().slice(0, 10);
    let info = null;
    try { info = typeof dagVan === 'function' ? dagVan(ymd) : null; } catch (e) { info = null; }
    seintMomentenVan(dag.getUTCDay(), info).forEach(function (m) {
      uit.push({ ms: nlMs(dag.getUTCFullYear(), dag.getUTCMonth() + 1, dag.getUTCDate(), m[0], m[1]), ymd: ymd, klok: String(m[0]).padStart(2, '0') + ':' + String(m[1]).padStart(2, '0'),
        praktijk: !!(info && info.praktijkdag === true && dag.getUTCDay() >= 1 && dag.getUTCDay() <= 5), eerste: false });
    });
  }
  // het eerste moment van elke dag
  let vorige = null;
  uit.forEach(function (x) { x.eerste = x.ymd !== vorige; vorige = x.ymd; });
  return uit;
}
// Het laatste seintmoment op of vóór nu ({ms, ymd, klok, praktijk, eerste}) of null
function laatsteSeintMoment(nu, dagVan) { return seintRond(nu, dagVan).filter(function (m) { return m.ms <= nu; }).pop() || null; }
// Piept dit moment? o: {moment: {klok, praktijk, eerste}, nieuw (nieuwe kaarten sinds het vorige moment), termijn (open punten verlopen,
// vandaag of morgen), verstuurd (klokken die vandaag al piepten), ochtend ('07:00' of '06:45')}
// → {piep, reden}. Stilte: alleen bij iets nieuws of een termijn; een termijn telt op een praktijkdag bij elk blok en op andere dagen bij het
// eerste moment van de dag (zo blijft een verlopen punt nooit een hele dag stil, zonder drie keer per dag te zoemen; seintjesbudget, wv4793).
function seintBeslis(o) {
  const v = Array.isArray(o.verstuurd) ? o.verstuurd : [];
  if (v.length >= SEINT_MAX_PER_DAG) return { piep: false, reden: 'vangrail' };
  // het rooster bleek pas laat: ging de ochtend al, dan vervalt 16:30
  if (o.moment.klok === '16:30' && o.ochtend && v.indexOf(o.ochtend) >= 0) return { piep: false, reden: 'ochtend al' };
  if (Number(o.nieuw) > 0) return { piep: true, reden: 'nieuw' };
  if (Number(o.termijn) > 0 && (o.moment.praktijk || o.moment.eerste)) return { piep: true, reden: 'termijn' };
  return { piep: false, reden: 'stil' };
}

module.exports = { MOMENTEN: MOMENTEN, OCHTEND_DINSDAG: OCHTEND_DINSDAG, momentenVan: momentenVan, DAG_MODULES: DAG_MODULES, STAP_VOOR_MS: STAP_VOOR_MS, laatsteMoment: laatsteMoment, volgendMoment: volgendMoment,
  stapMoment: stapMoment, momentTekst: momentTekst, isMk: isMk, isSocev: isSocev, SOCEV_BRONNEN: SOCEV_BRONNEN, nlMs: nlMs,
  PRAKTIJK_MOMENTEN: PRAKTIJK_MOMENTEN, SEINT_MAX_PER_DAG: SEINT_MAX_PER_DAG, seintMomentenVan: seintMomentenVan, vaststelMinuut: vaststelMinuut, ymdVan: ymdVan,
  seintRond: seintRond, laatsteSeintMoment: laatsteSeintMoment, seintBeslis: seintBeslis, wand: wand };
