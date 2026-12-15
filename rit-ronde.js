'use strict';
// wv4739 (systeemreview 8-12, keuze 2 = K2; David koos 9-12-2026 08:18 "in de auto naar huis" als derde vaste moment, vraag-id 54883803).
// Voor jou in de auto naar huis: geen klok, maar de rit van de praktijk naar huis. Ontwerp + meting + review:
// mk-scripts/systeemreview-0812/bouw/k2/ (ontwerp.md, meet.py: rit naar huis 12 van 12 praktijkdagen gezien, 0–1 min na de laatste
// locatie "werk"). Dit bestand is de pure kant + het dagbestand; server.js levert de haken (aanbod in de /tel-lus, kaarten, antwoord).
//   - aanbod: werkdag, 14:30–22:59, rit ≥ 2 min oud, vertrokken van de praktijk (laatste locatie op/vóór ritbegin + 2 min = werk en ≤ 30
//     min ouder dan het ritbegin), Onderweg ≥ 6.8 (versionCode 22), ≥ 1 kaart die in de auto af kan; ≤ 2 per dag, de tweede alleen als
//     de eerste niet getikt is en ≥ 15 min later.
//   - stem: alleen een volledige uitspraak uit een vaste lijst telt (woordUit); al het andere = niet herkend, nooit een beurt of knopdruk.
//   - 17:15: het Voor jou-seintje vervalt als de rit vast te stellen is; terugval om 20:00 als er die dag geen aanbod kwam.
// Opslag rit-ronde.json (0600 via io.schrijf, 60 dagen): per dag alleen tijden en tellingen, geen kaartinhoud. Uit zonder uitrol: {"uit": true}.

const VERSIE_MIN = 22;                 // Onderweg 6.8
const VAN_MIN = 14 * 60 + 30, TOT_MIN = 23 * 60;   // 14:30 t/m 22:59 (Nederlandse tijd); nooit na 23:00
const RIT_MIN_MS = 2 * 60 * 1000;      // geen in-/uitstappen
const LOC_VOOR_MS = 30 * 60 * 1000;    // laatste locatie hooguit 30 min ouder dan het ritbegin
const LOC_NA_MS = 2 * 60 * 1000;       // ... en hooguit 2 min na het ritbegin (de locatielus meldt bij vertrek)
const TWEEDE_NA_MS = 15 * 60 * 1000;
const MAX_PER_DAG = 2;
const TERUGVAL_MIN = 20 * 60;          // 20:00
const DAGEN = 60;
const AANBOD_TTL_MS = 20 * 60 * 1000;

const FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
function klok(ms) {
  const o = {};
  FMT.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
  return { ymd: o.year + '-' + o.month + '-' + o.day, min: Number(o.hour) * 60 + Number(o.minute), werkdag: ['Sat', 'Sun'].indexOf(o.weekday) < 0 };
}

// ── de stem: de hele uitspraak moet één van deze zijn (na wegpoetsen van leestekens, hoofdletters en een beleefdheidswoord) ──
const WOORDEN = {
  ja: ['ja', 'jawel', 'ja graag', 'graag', 'ja doe maar', 'doe maar', 'akkoord', 'ja akkoord', 'ja prima', 'prima', 'ja is goed', 'is goed', 'ja hoor', 'ok', 'oke', 'okay'],
  nee: ['nee', 'neen', 'nee dank je', 'nee dankje', 'nee dankjewel', 'nee dank je wel', 'niet doen', 'nee niet doen', 'liever niet', 'nee liever niet'],
  gedaan: ['gedaan', 'is gedaan', 'al gedaan', 'dat is gedaan', 'heb ik gedaan', 'klaar', 'is klaar', 'afgevinkt', 'afvinken', 'vink af'],
  later: ['later', 'straks', 'volgende', 'de volgende', 'sla over', 'overslaan', 'skip', 'nu niet', 'niet nu', 'volgende kaart'],
  herhaal: ['herhaal', 'herhalen', 'nog een keer', 'nog eens', 'opnieuw', 'wat zei je', 'sorry']
};
const OPVUL = /^(?:eh+|uh+|ehm|hm+|nou|oke|ok|okay)\s+/;
function poets(tekst) {
  return String(tekst || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[.,!?;:"'“”‘’()…-]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\s+(?:alsjeblieft|alstublieft|dank je|dankjewel|bedankt)$/, '');
}
// 'ja' | 'nee' | 'gedaan' | 'later' | 'herhaal' | null. Hooguit vier woorden; "ja nee" of een zin = null.
function woordUit(tekst) {
  const s = poets(tekst);
  if (!s || s.split(' ').length > 4) return null;
  const treffers = Object.keys(WOORDEN).filter(function (k) { return WOORDEN[k].indexOf(s) >= 0; });
  if (treffers.length === 1) return treffers[0];
  // "eh ja", "nou nee": één opvulwoord vooraan mag (maar "ja nee" niet: dat is twee antwoorden)
  const z = s.replace(OPVUL, '');
  if (z !== s && !/^(?:ja|nee)\b/.test(s)) {
    const t2 = Object.keys(WOORDEN).filter(function (k) { return WOORDEN[k].indexOf(z) >= 0; });
    if (t2.length === 1) return t2[0];
  }
  return null;
}
// Past het woord bij de kaart? besluit: ja/nee/later/herhaal; doen: gedaan/later/herhaal
function woordPast(woord, soort) {
  if (woord === 'later' || woord === 'herhaal') return true;
  return soort === 'doen' ? woord === 'gedaan' : (woord === 'ja' || woord === 'nee');
}

// ── het aanbod ──
// a: {nu, uit, versie, rit: {begin}|null, loc: {klasse, gemeten(ms)}|null, dag: {aangeboden: [iso], getikt}, n}
// → {ja: true} of {ja: false, reden}
function magAanbieden(a) {
  const nu = a.nu, k = klok(nu);
  if (a.uit) return { ja: false, reden: 'uit' };
  if (!k.werkdag) return { ja: false, reden: 'weekend' };
  if (k.min < VAN_MIN || k.min >= TOT_MIN) return { ja: false, reden: 'tijd' };
  if (!(Number(a.versie) >= VERSIE_MIN)) return { ja: false, reden: 'versie' };
  if (!a.rit || !Number.isFinite(a.rit.begin)) return { ja: false, reden: 'geen rit' };
  if (nu - a.rit.begin < RIT_MIN_MS) return { ja: false, reden: 'rit te kort' };
  const dag = a.dag || {}, eerder = Array.isArray(dag.aangeboden) ? dag.aangeboden.map(Date.parse).filter(Number.isFinite) : [];
  if (eerder.length >= MAX_PER_DAG) return { ja: false, reden: 'genoeg vandaag' };
  if (eerder.length && (dag.getikt || nu - eerder[eerder.length - 1] < TWEEDE_NA_MS)) return { ja: false, reden: dag.getikt ? 'al getikt' : 'net aangeboden' };
  if (eerder.some(function (t) { return t >= a.rit.begin; })) return { ja: false, reden: 'deze rit al' };
  const l = a.loc;
  if (!l || l.klasse !== 'werk' || !Number.isFinite(l.gemeten)) return { ja: false, reden: 'niet van de praktijk' };
  if (l.gemeten > a.rit.begin + LOC_NA_MS || a.rit.begin - l.gemeten > LOC_VOOR_MS) return { ja: false, reden: 'locatie te oud' };
  if (!(a.n >= 1)) return { ja: false, reden: 'geen kaarten' };
  return { ja: true };
}
function aankondiging(n) {
  return n === 1 ? 'Je hebt één punt in Voor jou. Tik op de knop, dan lees ik het voor.'
    : 'Je hebt ' + n + ' punten in Voor jou. Tik op de knop, dan lees ik ze voor.';
}
// Wat een Onderweg zonder rit-ronde zou horen als hij toch deel 1 vraagt (komt niet voor: versie-eis)
const OUD_DEEL = 'Open Voor jou op het scherm, dan lees ik je punten voor.';

// ── het 17:15-seintje ──
// Is dit moment (ms) het derde moment van de dag (17:15)? momenten = vj-moment.momentenVan(weekdag)
function isDerdeMoment(m, momenten) {
  const k = klok(m), d = momenten && momenten[2];
  return !!d && k.min === d[0] * 60 + d[1];
}
// a: {uit, werkdag, praktijk (locatie werk vandaag), versieVandaag (hoogste Onderweg-versie die zich vandaag meldde)}
function seintjeOverslaan(a) {
  return !a.uit && a.werkdag === true && a.praktijk === true && Number(a.versieVandaag) >= VERSIE_MIN;
}
// Terugval: 17:15 overgeslagen, geen aanbod vandaag, 20:00–22:59, nog niet gedaan
function terugvalNu(nu, dag) {
  const k = klok(nu);
  return !!(dag && dag.seintje_overgeslagen && !(Array.isArray(dag.aangeboden) && dag.aangeboden.length) && !(Array.isArray(dag.voorgelezen) && dag.voorgelezen.length) && !dag.terugval &&
    k.min >= TERUGVAL_MIN && k.min < TOT_MIN);
}

// ── wv4835 (David 15-12-2026 "Ja, en bouw door"): voorlezen bij vertrek van de praktijk, in plaats van een aanbod met tik ──
// David: "Ik stap in de auto, en in plaats van een voorgelezen bericht in de Onderweg-app verschijnt er een pop-upje". Het aanbod hierboven
// (magAanbieden, item met rit_ronde) eiste Onderweg 6.8 en een tik; op de telefoon staat 6.6 en er kwam nooit iets. Nu: één gewoon
// gesproken item (elke Onderweg-versie leest het meteen voor), alleen met de onderweg-punten (nu-blok.ritPunten). Ontwerp:
// 01_Ontwikkeling/Rit naar huis voorlezen in Onderweg (bouwplan 15-12-2026).md. magAanbieden blijft voor de toetsen, de lus roept hem niet meer.
const VERTREK_MS = 20 * 60 * 1000;     // vertrek van de praktijk hooguit 20 min geleden
const ZELFDE_VERTREK_MS = 10 * 60 * 1000;
const VOORLEES_TWEEDE_MS = 45 * 60 * 1000;   // een tweede keer (visite, daarna naar huis) pas ≥ 45 min later
const VOORLEES_MAX = 2;
const VOORLEES_TTL_MS = 20 * 60 * 1000;      // niet gehoord in de auto = vervalt (nooit later als melding)
// Het vertrek van de praktijk (ms) of null. rijen: de locatiemeldingen van de laatste 20 min, nieuwste eerst ({klasse, status, gemeten ms}).
// 1. de nieuwste melding "Autorijden" op de praktijk (klasse werk), mits er daarna geen gewone praktijkmelding kwam (dan staat hij er nog/weer);
// 2. anders: de Onderweg-rit begon ≤ 20 min geleden en de laatste melding op/vóór ritbegin + 2 min is de praktijk (≤ 30 min ouder dan de rit).
function vertrekUit(rijen, nu, rit, locBijBegin) {
  const r = (Array.isArray(rijen) ? rijen : []).filter(function (x) { return x && Number.isFinite(x.gemeten) && x.gemeten <= nu + LOC_NA_MS && nu - x.gemeten <= VERTREK_MS; })
    .sort(function (a, b) { return b.gemeten - a.gemeten; });
  const i = r.findIndex(function (x) { return x.klasse === 'werk' && x.status === 'Autorijden'; });
  // Codex MOET 2: een nieuwere melding thuis (al thuis) of gewoon op de praktijk (nog/weer daar) maakt het vertrek ongeldig
  if (i >= 0) {
    const terug = r.slice(0, i).some(function (x) { return x.klasse === 'thuis' || (x.klasse === 'werk' && x.status !== 'Autorijden'); });
    return terug ? null : r[i].gemeten;
  }
  if (r.length && (r[0].klasse === 'werk' || r[0].klasse === 'thuis')) return null;   // nog op de praktijk of al thuis
  if (rit && Number.isFinite(rit.begin) && r.some(function (x) { return x.klasse === 'thuis' && x.gemeten >= rit.begin; })) return null;
  if (rit && Number.isFinite(rit.begin) && nu - rit.begin >= RIT_MIN_MS && nu - rit.begin <= VERTREK_MS) {
    const l = locBijBegin;
    if (l && l.klasse === 'werk' && Number.isFinite(l.gemeten) && l.gemeten <= rit.begin + LOC_NA_MS && rit.begin - l.gemeten <= LOC_VOOR_MS) return rit.begin;
  }
  return null;
}
// a: {nu, uit, vertrek (ms|null), dag: {voorgelezen: [{t, vertrek}]}, n} → {ja: true} of {ja: false, reden}
function magVoorlezen(a) {
  const nu = a.nu, k = klok(nu);
  if (a.uit) return { ja: false, reden: 'uit' };
  if (!k.werkdag) return { ja: false, reden: 'weekend' };
  if (k.min < VAN_MIN || k.min >= TOT_MIN) return { ja: false, reden: 'tijd' };
  if (!Number.isFinite(a.vertrek)) return { ja: false, reden: 'niet van de praktijk' };
  if (nu - a.vertrek > VERTREK_MS) return { ja: false, reden: 'vertrek te oud' };
  const eerder = (a.dag && Array.isArray(a.dag.voorgelezen) ? a.dag.voorgelezen : []).filter(function (x) { return x && Number.isFinite(Date.parse(x.t)); });
  if (eerder.length >= VOORLEES_MAX) return { ja: false, reden: 'genoeg vandaag' };
  if (eerder.some(function (x) { return Math.abs(Date.parse(x.vertrek) - a.vertrek) < ZELFDE_VERTREK_MS || Date.parse(x.t) >= a.vertrek; })) return { ja: false, reden: 'deze rit al' };
  if (eerder.some(function (x) { return nu - Date.parse(x.t) < VOORLEES_TWEEDE_MS; })) return { ja: false, reden: 'net voorgelezen' };
  if (!(a.n >= 1)) return { ja: false, reden: 'geen punten' };
  return { ja: true };
}
// De gesproken tekst: elk punt een eigen zin met een rangwoord. titels: al schoon (zonder opmaak), in de volgorde van ritPunten.
const TELWOORD = ['Eén', 'Twee', 'Drie', 'Vier', 'Vijf', 'Zes', 'Zeven', 'Acht', 'Negen', 'Tien', 'Elf', 'Twaalf', 'Dertien'];
const AANTAL = ['geen', 'één', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien'];
function zin(t) {
  t = String(t || '').replace(/\s+/g, ' ').trim().replace(/[\s.;:,·…—–-]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + '.' : '';
}
function voorleesTekst(titels) {
  const z = (Array.isArray(titels) ? titels : []).map(zin).filter(Boolean);
  if (!z.length) return null;
  if (z.length === 1) return 'Voor onderweg heb je één punt. ' + z[0];
  const aantal = z.length < AANTAL.length ? AANTAL[z.length] : String(z.length);
  return ['Voor onderweg heb je ' + aantal + ' punten.'].concat(z.map(function (x, i) { return (i < TELWOORD.length ? TELWOORD[i] : 'Punt ' + (i + 1)) + ': ' + x; })).join('\n');
}

// ── het dagbestand ── io: {lees() -> json|null (null = onleesbaar), schrijf(json), nu?()}
function maak(io) {
  const nuMs = io.nuMs || function () { return Date.now(); };
  function lees() {
    const j = io.lees();
    if (!j || typeof j !== 'object' || !j.dagen || typeof j.dagen !== 'object') return null;
    return j;
  }
  function schrijf(j) {
    const grens = new Date(nuMs() - DAGEN * 86400000).toISOString().slice(0, 10);
    Object.keys(j.dagen).forEach(function (d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < grens) delete j.dagen[d]; });
    io.schrijf(j);
  }
  // f(dag, j) mag de dag wijzigen en geeft true als er iets te bewaren is. Onleesbaar = niets (fail-closed).
  function werk(ymd, f) {
    const j = lees();
    if (!j) return null;
    const d = j.dagen[ymd] = j.dagen[ymd] && typeof j.dagen[ymd] === 'object' ? j.dagen[ymd] : {};
    const r = f(d, j);
    if (r) schrijf(j);
    return d;
  }
  function vandaag() { return klok(nuMs()).ymd; }
  function dag(ymd) { const j = lees(); return j ? (j.dagen[ymd || vandaag()] || {}) : null; }
  function uit() { const j = lees(); return !j || j.uit === true; }
  // teller per woord/uitkomst
  function tel(veld) {
    return werk(vandaag(), function (d) { d.n = d.n && typeof d.n === 'object' ? d.n : {}; d.n[veld] = (Number(d.n[veld]) || 0) + 1; return true; });
  }
  function versie(v) {
    if (!(Number.isInteger(v) && v > 0 && v < 1000)) return;
    const d = dag();
    if (d && Number(d.versie) >= v) return;
    werk(vandaag(), function (x) { if (Number(x.versie) >= v) return false; x.versie = v; return true; });
  }
  function stand() {
    const j = lees();
    if (!j) return { leesbaar: false };
    const v = vandaag(), grens = klok(nuMs() - 14 * 86400000).ymd;
    const s = { dagen: 0, aangeboden: 0, voorgelezen: 0, gespeeld: 0, getikt: 0, overgeslagen: 0, terugval: 0, n: {} };
    Object.keys(j.dagen).forEach(function (k) {
      const d = j.dagen[k]; if (k <= grens || !d) return;
      s.dagen++;
      if (Array.isArray(d.aangeboden) && d.aangeboden.length) s.aangeboden++;
      if (Array.isArray(d.voorgelezen) && d.voorgelezen.length) s.voorgelezen++;
      if (Array.isArray(d.voorgelezen) && d.voorgelezen.some(function (x) { return x && x.gespeeld; })) s.gespeeld++;
      if (d.getikt) s.getikt++;
      if (d.seintje_overgeslagen) s.overgeslagen++;
      if (d.terugval) s.terugval++;
      Object.keys(d.n || {}).forEach(function (w) { s.n[w] = (s.n[w] || 0) + (Number(d.n[w]) || 0); });
    });
    return { uit: j.uit === true, vandaag: j.dagen[v] || null, dagen_14: s };
  }
  return { lees: lees, werk: werk, dag: dag, uit: uit, tel: tel, versie: versie, stand: stand, vandaag: vandaag };
}

module.exports = { VOORLEES_TTL_MS: VOORLEES_TTL_MS, VERTREK_MS: VERTREK_MS, vertrekUit: vertrekUit, magVoorlezen: magVoorlezen, voorleesTekst: voorleesTekst, VERSIE_MIN: VERSIE_MIN, AANBOD_TTL_MS: AANBOD_TTL_MS, OUD_DEEL: OUD_DEEL, LOC_NA_MS: LOC_NA_MS, klok: klok, woordUit: woordUit, woordPast: woordPast,
  magAanbieden: magAanbieden, aankondiging: aankondiging, isDerdeMoment: isDerdeMoment, seintjeOverslaan: seintjeOverslaan, terugvalNu: terugvalNu, maak: maak };
