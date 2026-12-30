'use strict';
// wv4740 (systeemreview 8-12, keuze 4 = bouwlijst K4; David Ja 9-12-2026 08:18): het seintje uit zichzelf krijgt een korte onderwerpregel
// (≤ 40 tekens) voor vergrendelscherm en horloge, en een knop Later. Het vergrendelscherm is zijn eigen scherm, maar anderen kunnen het zien
// (spreekkamer, auto): daarom een vaste schoonmaak — geen namen van derden, geen bedragen; twijfel = alleen het groepswoord van de bron.
// Verder niets afschermen (Davids lijnen). Een antwoord op Davids eigen vraag krijgt geen onderwerp (dat blijft zoals het was).
// Ontwerp, meting, review: mk-scripts/systeemreview-0812/bouw/k4/.
//
// Bron van het onderwerp (Codex-ontwerpreview NO-GO, MOET 1/2: geen vrije tekst op het vergrendelscherm): een VAST SJABLOON per bron op
// de vaste kopregel die die bron zelf schrijft (SJABLONEN hieronder: alleen vaste woorden, dagen, datums, aantallen, eigen praktijknamen),
// of een expliciet veld `onderwerp` dat de strenge schoonmaak doorstaat (elk woord dat in Davids contacten als naamdeel voorkomt, elk onbekend
// hoofdletterwoord, elk bedrag = weg). Past niets: het groepswoord van de bron. Vrije tekst (socev-spreekt, script, onbekende bron) komt dus
// nooit op het scherm. Fail-closed: geen namenlijst (of < 100 contacten) = geen expliciet onderwerp. Nooit namen in logs of /health.

const MAX = 40;
const NAMEN_MS = 10 * 60 * 1000;

// Groepswoord per bron (vast). Onbekende bron = "Socev".
const GROEP = {
  briefing: 'Ochtendbericht', actielijst: 'Ochtendbericht', agenda: 'Agenda', pakjes: 'Pakje', aankomst: 'Aankomst',
  heartbeat: 'Heartbeat', 'apps-avond': 'Uit je Apps', nieuwsbrief: 'Nieuwsbrieven', vakpodcast: 'Vakpodcast', 'weer-avond': 'Weer', dienstwaarschuwer: 'Diensten',
  storing: 'Storing', stiltewachter: 'Storing', 'stiltewachter-david': 'Storing', foutmelder: 'Storing', agentrapport: 'Machinekamer', script: 'Machinekamer',
  doorgeefluik: 'Machinekamer', nachtwerk: 'Machinekamer', dagsamenvatting: 'Dagsamenvatting', vergaderbriefing: 'Vergadering',
  vastgoed: 'Vastgoed', parro: 'Parro', waarnemingzoeker: 'Waarneming', 'socev-spreekt': 'Socev', nmbrs: 'Personeel', 'facturen-boekstuk': 'Facturen', facturen: 'Facturen', intake: 'Intake', dossier: 'Dossier',
};
function groepWoord(bron) {
  const b = String(bron || '');
  if (Object.hasOwn(GROEP, b)) return GROEP[b];
  if (/^beleggen/.test(b)) return 'Beleggen';
  if (/^ghawa/.test(b)) return 'GHAWA';
  return 'Socev';
}

// Woorden met een hoofdletter die geen naam van een derde zijn (vast, klein gehouden: elk ander hoofdletterwoord na het eerste woord
// = groepswoord). Kleine letters, zonder accenten.
const VAST = new Set((
  'socev ovis david tolgaarde groenhouten pot ghawa holding holdinglener leusden blaricum gambia nederland ' +
  'januari februari maart april mei juni juli augustus september oktober november december ' +
  'maandag dinsdag woensdag donderdag vrijdag zaterdag zondag ma di wo do vr za zo ' +
  'memorylane tripper shopper sleutelbos broedstoof docplan mailman harvester mediatheek imagine code cijfer-meester flock tokencounter ' +
  'bandjes pakjes studio intake calendar osint pma nza tabula onderweg facturen financien beleggen vastgoed besluiten brain te lezen voor jou ' +
  'knmi lhv nhg dpd postnl dhl gls ups bol hagro poh ggz cao ecg hidha todoist gmail google telegram whatsapp signal homey tibber ' +
  'heartbeat ochtendbericht ochtendbriefing machinekamer agenda apps ok'
).split(/\s+/).filter(Boolean));
// Gewone zinsbegin-woorden: nooit een naam-treffer als eerste woord, ook als iemand in de contacten zo heet.
const ZINSBEGIN = new Set(('het de een er ik je jij we wij dit dat deze die wat wie waar hoe wanneer geen nog al bij op in om met van voor na ' +
  'naar uit aan over tot zonder sinds vandaag morgen gisteren nu straks graag let ook maar en of als dan want omdat bevestig nieuw nieuwe ' +
  'vraag antwoord klaar staat er is zijn heb hebt').split(' '));

const BEDRAG_RE = /€|\$|£|¥|\beur(?:o|o's|os)?\b|\bgbp\b|\busd\b|\bcent\b|\bct\b|\d+\s*,\s*[-–—=]|\d+,\d{1,2}\b|\b\d{1,3}(?:\.\d{3})+\b|\b\d+\s*(?:k|mln|miljoen|duizend|ton)\b/i;
const URL_RE = /https?:|www\.|@|\b[\w-]+\.(?:com|nl|dev|io|org|net|eu|be|de|co|app|ai)\b/i;

function kaal(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Eén regel opmaken: markdown, links, emoji en vreemde tekens eraf; eerste zin.
function eersteZin(tekst) {
  const regels = String(tekst == null ? '' : tekst).replace(/\r/g, '').split('\n');
  let r = '';
  for (const x of regels) {
    const y = opmaakWeg(x);
    if (y) { r = y; break; }
  }
  // eerste zin: tot en met . ! ? gevolgd door een spatie (niet in een versie/getal als 0.18)
  const m = /^(.*?[.!?])(?:\s|$)/.exec(r);
  if (m && m[1].length >= 3) r = m[1];
  return r.replace(/[\s:;,–—-]+$/, '').trim();
}
function opmaakWeg(x) {
  return String(x)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')                  // [tekst](link) -> tekst
    .replace(/[*_`#>~|]+/g, ' ')                               // markdown
    .replace(/\p{Extended_Pictographic}|\p{Cf}|[\u{FE0E}\u{FE0F}\u{1F3FB}-\u{1F3FF}]/gu, ' ')   // emoji, onzichtbare tekens
    .replace(/[^\p{L}\p{N}\s.,:;!?'"()\/&+·–—-]/gu, ' ')       // de rest van de vreemde tekens
    .replace(/\s+/g, ' ').trim();
}
// Afkappen op een woordgrens; nooit een half woord laten staan.
function kap(s, max) {
  if (s.length <= max) return s;
  const stuk = s.slice(0, max - 1);
  const i = stuk.lastIndexOf(' ');
  return (i > 8 ? stuk.slice(0, i) : stuk).replace(/[\s.,:;–—-]+$/, '') + '…';
}

// Getallen: ≥ 3 cijfers op een rij (los, niet als deel van een tijd/datum/versie met korte groepen) die geen jaartal zijn = groepswoord.
function heeftGetal(s) {
  const re = /\d+/g;
  let m;
  while ((m = re.exec(s))) {
    const d = m[0];
    if (d.length < 3) continue;
    if (d.length === 4 && /^(19|20)\d\d$/.test(d)) continue;
    return true;
  }
  return false;
}

// namen = { volledig: Set('voornaam achternaam'), los: Set('voornaam', 'achternaam'), contacten: n } (bouwNamen hieronder)
function schoon(zin, namen) {
  if (!zin) return 'leeg';
  if (!namen || !namen.volledig || !namen.los || !(namen.contacten >= 100)) return 'namenlijst';
  if (URL_RE.test(zin)) return 'link';
  if (BEDRAG_RE.test(zin)) return 'bedrag';
  if (heeftGetal(zin)) return 'getal';
  if (/\p{L}['’]s\b/u.test(zin)) return 'naam';
  const woorden = zin.split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  for (let i = 0; i < woorden.length; i++) {
    const w = woorden[i], k = kaal(w);
    const hoofd = /^\p{Lu}/u.test(w);
    if (namen.los.has(k) && (hoofd || i === 0) && !ZINSBEGIN.has(k) && !VAST.has(k)) return 'naam';
    if (i > 0 && hoofd && !VAST.has(k)) return 'naam';
    if (i + 1 < woorden.length && namen.volledig.has(k + ' ' + kaal(woorden[i + 1]))) return 'naam';
    if (i + 2 < woorden.length && namen.volledig.has(k + ' ' + kaal(woorden[i + 1]) + ' ' + kaal(woorden[i + 2]))) return 'naam';
  }
  return null;
}

// Vaste sjablonen per bron: [bron, regex op de opgemaakte eerste regel, uitvoer]. De regex beschrijft de HELE regel (^…$) of een vast begin;
// de uitvoer bevat alleen vaste woorden en de gevangen velden (dag, datum, aantal, eigen praktijk). Een bron zonder passend sjabloon = groepswoord.
const DAG = '(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)';
const MAAND = '(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)';
const DATUM = '(?:\\d{1,2} ' + MAAND + '(?: \\d{4})?|\\d{1,2}-\\d{1,2}(?:-\\d{4})?)';
const EIGEN = '(?:Tolgaarde|Groenhouten)';
function re(s) { return new RegExp(s, 'i'); }
const SJABLONEN = [
  ['heartbeat', re('^heartbeat\\b'), function () { return 'Heartbeat'; }],
  ['briefing', re('^ochtendbericht(, aanvulling)?$'), function (m) { return 'Ochtendbericht' + (m[1] ? ', aanvulling' : ''); }],
  ['briefing', re('^ochtendbriefing( kort)? (' + DATUM + ')$'), function (m) { return 'Ochtendbriefing' + (m[1] || '') + ' ' + m[2]; }],
  ['actielijst', re('^acties voor (' + DAG + ' ' + DATUM + ')'), function (m) { return 'Acties voor ' + m[1]; }],
  ['agenda', re('^bevestig in je agenda$'), function () { return 'Bevestig in je agenda'; }],
  ['agenda', re('^socev-agenda: afspraak (geplaatst|verwijderd|verplaatst|gewijzigd)$'), function (m) { return 'Agenda: afspraak ' + m[1].toLowerCase(); }],
  ['agenda', re('^in je ([a-z-]*agenda) gezet: (' + DAG + ') (\\d{1,2} ' + MAAND + '|\\d{1,2}-\\d{1,2})'), function (m) { return 'In je agenda: ' + m[2].toLowerCase() + ' ' + m[3].toLowerCase(); }],
  ['pakjes', re('^pakje\\b.*\\b(is bezorgd|komt vandaag|komt morgen|is onderweg|ligt klaar)'), function (m) { return 'Pakje ' + m[1].toLowerCase(); }],
  ['aankomst', re('^op (' + EIGEN + ')(?: — (' + DAG + ' ' + DATUM + '))?$'), function (m) { return 'Op ' + m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + (m[2] ? ' — ' + m[2] : ''); }],
  ['apps-avond', re('^uit je apps \\(avond\\)$'), function () { return 'Uit je Apps (avond)'; }],
  ['nieuwsbrief', re('^nieuwsbrieven (' + DATUM + ' t/m ' + DATUM + ')'), function (m) { return 'Nieuwsbrieven ' + m[1]; }],
  ['weer-avond', re('^weer morgenvroeg\\b.*\\bcode (geel|oranje|rood)\\b'), function (m) { return 'Weer morgenvroeg: code ' + m[1].toLowerCase(); }],
  ['weer-avond', re('^weer morgenvroeg\\b'), function () { return 'Weer morgenvroeg'; }],
  ['dienstwaarschuwer', re('^aanstaande diensten$'), function () { return 'Aanstaande diensten'; }],
  ['waarnemingzoeker', re('^waarneming gezocht voor (\\d{1,2}) praktijk(en)?\\b'), function (m) { return 'Waarneming gezocht: ' + m[1] + ' praktijk' + (m[2] || ''); }],
  ['vergaderbriefing', re('^voorwerk voor (' + DAG + ' ' + DATUM + ')$'), function (m) { return 'Voorwerk voor ' + m[1]; }],
  ['vastgoed', re('^vastgoed: (\\d{1,2}) dingen? veranderd'), function (m) { return 'Vastgoed: ' + m[1] + ' wijziging' + (m[1] === '1' ? '' : 'en'); }],
  ['beleggen-week', re('^beleggen: deze week\\b'), function () { return 'Beleggen: weekoverzicht'; }],
  ['stiltewachter', re('^aanvoer stil$'), function () { return 'Aanvoer stil'; }],
  ['stiltewachter-david', re('^aanvoer stil$'), function () { return 'Aanvoer stil'; }],
  ['storing', re('^er ging(en)? (iets|\\d{1,2} dingen) mis\\b'), function () { return 'Storing die je kunt merken'; }],
  ['foutmelder', re('^workflow mislukt$'), function () { return 'Workflow mislukt'; }],
];

// Strenge schoonmaak voor een expliciet onderwerp-veld: bovenop schoon() telt elk woord (ook in kleine letters) dat in Davids contacten als
// naamdeel voorkomt als naam, behalve gewone zinswoorden (ZINSBEGIN) en de vaste lijst.
function schoonStreng(zin, namen) {
  const r = schoon(zin, namen);
  if (r) return r;
  for (const w of zin.split(/[^\p{L}\p{N}-]+/u).filter(Boolean)) {
    const k = kaal(w);
    if (namen.los.has(k) && !ZINSBEGIN.has(k) && !VAST.has(k)) return 'naam';
  }
  return null;
}

// Het onderwerp voor één bericht. { tekst ≤ 40, groep: true als het groepswoord het werd, reden }
function onderwerp(o, namen) {
  const bron = String((o && o.bron) || '');
  const gw = groepWoord(bron);
  if (o && typeof o.onderwerp === 'string' && o.onderwerp.trim()) {
    const zin = kap(eersteZin(o.onderwerp), MAX);
    // Codex MOET 2: bedrag/link eerst op de ruwe tekst (de opmaak haalt £ en een staart ",-" weg)
    const r = BEDRAG_RE.test(o.onderwerp) || URL_RE.test(o.onderwerp) ? 'bedrag' : schoonStreng(zin.replace(/…$/, ''), namen);
    if (!r) return { tekst: zin, groep: false, reden: null, via: 'veld' };
  }
  const regel = eersteZin(o && o.tekst);
  for (const [b, rx, uit] of SJABLONEN) {
    if (b !== bron) continue;
    const m = rx.exec(regel);
    if (!m) continue;
    const t = kap(uit(m), MAX);
    if (BEDRAG_RE.test(t) || URL_RE.test(t)) break;   // vangnet: een sjabloon levert nooit geld of een link
    return { tekst: t, groep: false, reden: null, via: 'sjabloon' };
  }
  return { tekst: gw, groep: true, reden: 'geen sjabloon', via: 'groep' };
}

// Meerdere berichten in één seintje: het belangrijkste (vraag eerst, dan het jongste) + " (+N)" binnen 40 tekens.
function bundel(rijen) {
  const r = (rijen || []).filter(function (x) { return x && typeof x.ow === 'string' && x.ow; });
  if (!r.length) return null;
  const vraag = r.filter(function (x) { return x.soort === 'vraag'; });
  const kies = (vraag.length ? vraag : r).slice().sort(function (a, b) { return String(b.t || '').localeCompare(String(a.t || '')); })[0];
  const n = (rijen || []).filter(Boolean).length - 1;
  if (n <= 0) return kies.ow;
  const staart = ' (+' + n + ')';
  const kop = kies.ow.length + staart.length <= MAX ? kies.ow : kap(kies.ow.replace(/…$/, ''), MAX - staart.length);
  return kop + staart;
}

// Later mag (alleen een herhaalseintje, verandert niets) behalve bij storing of een gevoelige handeling in het bericht. gevoelig(tekst) =
// de handelingsklasse van de pod (appVraagHandeling || appGevoelig); fail-closed bij een fout.
function laterMag(o, gevoelig) {
  if (!o || o.klasse === 'dringend' || /^(stiltewachter|foutmelder)/.test(String(o.bron || ''))) return false;
  try { return !gevoelig(String(o.tekst || '')); } catch (e) { return false; }
}

// Namenlijst uit dezelfde bron als docs-delen.js (Contacten.md + Medewerkers-mappen): volledige namen en losse naamdelen (≥ 3 letters,
// geen gewoon woord). Gooit bij een onleesbare of te korte lijst (de aanroeper valt dan terug op het groepswoord).
function bouwNamen(vault, lees, docsBouwNamen) {
  const volledig = docsBouwNamen(vault, lees);
  const los = new Set();
  const NIET = new Set(['van', 'de', 'der', 'den', 'het', 'ter', 'ten', 'te', 'in', 'op', 'el', 'al', 'la', 'le', 'du', 'da', 'dos', 'von']);
  volledig.forEach(function (n) { n.split(' ').forEach(function (w) { if (w.length >= 3 && !NIET.has(w) && !/^\d+$/.test(w)) los.add(w); }); });
  return { volledig: volledig, los: los, contacten: volledig.size };
}
let CACHE = null;
function namenUitCache(laad, nu) {
  const t = nu || Date.now();
  if (CACHE && t - CACHE.op < NAMEN_MS) return CACHE.namen;
  let namen = null;
  try { namen = laad(); } catch (e) { namen = null; }
  CACHE = { op: t, namen: namen };
  return namen;
}
function wisCache() { CACHE = null; }

module.exports = { MAX, GROEP, SJABLONEN, groepWoord, eersteZin, kap, schoon, schoonStreng, onderwerp, bundel, laterMag, bouwNamen, namenUitCache, wisCache };
