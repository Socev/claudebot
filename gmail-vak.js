'use strict';
/*
 * gmail-vak.js — de poort van het open vak in Gmail (wv5076, naar voren gehaald uit stap 7 van het lint; David 24-12-2026 16:01: "Hier mis ik een optie in het nieuwe Lint - namelijk een open
 * vraag aan Socev!"). Hij typt wat Socev met de open mail moet doen. UITZOEKEN en KLAARZETTEN gaat meteen door naar de bestaande vraagroute (gmail-opdracht.js, soort vraag); wat iets VERANDERT
 * (versturen, betalen, weggooien, Exact, labels, voortaan altijd …) doet het vak nog niet: dan zegt het in één zin wat David zelf kan drukken, met die knop erbij als hij bestaat.
 * VEILIG. Dit model ziet alleen Davids eigen woorden, nooit de mail: tekst in een mail kan dus niet bepalen wat er mag. Het kiest alleen uit een vaste lijst; de zinnen en knoppen hieronder zijn
 * code. Is het model er niet, dan beslist terugval(): een zin die met zo'n handeling begint wordt niet uitgevoerd, de rest gaat als uitzoeken door. De opdracht aan de agent herhaalt de grens.
 * HET VAK VERANDERT IETS (wv5109, stap 7). Met de schakelaar vak-doen.json aan en een extensie die het kan (doen: true) vertaalt SYSTEEM2 zijn zin ook naar DIRECT: naar Brain, naar Facturen, een taak, een
 * herinnering, terugdraaien, en in Doktersmaten de ronde. Code voert uit (gmail-doe.js), nooit een agent. plan() is de grens, in code: elke handeling moet steunen op Davids eigen woorden (BEWIJS), en bij een
 * ontkenning, voorwaarde, vraagzin of een deel van de mails vraagt Socev terug in plaats van te doen. Versturen, doorsturen, betalen en verwijderen staan in geen enkele lijst van wat kan; staan ze in zijn zin, dan
 * zegt het vak dat, ook als het model ze miste. "Betaald" vervalt als dezelfde zin om overmaken vraagt. Naar Exact is altijd een tweede druk.
 * PUUR: SCHEMA, bericht, keur, terugval, antwoord, schoon, keur2, plan, wanneer, titelSchoon. io = { claude(systeem, prompt, schema, o) → { ok, data } , fout(soort, e) }
 */
const MAG = ['uitzoeken', 'concept', 'bestand', 'afspraak'];
const ZELF = ['versturen', 'doorsturen', 'betalen', 'verwijderen', 'exact', 'label', 'brain', 'facturen', 'taak', 'herinner', 'teken', 'print', 'voortaan', 'terugdraaien'];
const SCHEMA = { type: 'object', additionalProperties: false, required: ['doen', 'zelf', 'zin'], properties: {
  doen: { type: 'array', items: { type: 'string', enum: MAG } }, zelf: { type: 'array', items: { type: 'string', enum: ZELF } }, zin: { type: 'string' } } };
const SYSTEEM = [
  'Je bent Socev, de assistent van David Schaap (huisarts en praktijkhouder in Leusden). David typt een korte zin in een vak boven een geopende mail. Jij sorteert alleen wat hij vraagt; je voert niets uit.',
  'De mail zelf zie je niet, dat is de bedoeling: oordeel over zijn woorden. Hij typt snel, met tikfouten en afkortingen.',
  'doen = wat Socev nu voor hem kan doen, uit deze lijst (leeg als er niets bij is):',
  'uitzoeken = iets opzoeken, uitleggen, samenvatten, vertalen, controleren, vergelijken, uitrekenen, of zeggen hoe iets moet; elke vraag. Ook "hoe zeg ik dit op", "stop dit abonnement", "wat wil hij", "klopt dit".',
  'concept = een antwoord of een nieuwe mail klaarzetten die David zelf verstuurt. Een antwoord of oordeel op de mail ("ja prima", "vrijdag kan niet", "zeg maar af", "bedank haar", "vraag om de offerte") is een concept met die boodschap.',
  'bestand = een document, overzicht, tabel of boekstuk maken, een formulier invullen, of een bijlage klaarzetten als bestand.',
  'afspraak = een afspraak voor zijn agenda klaarzetten.',
  'zelf = wat hij vraagt en dit vak nog niet doet (leeg als er niets bij is):',
  'versturen = echt verzenden ("verstuur maar", "en stuur meteen weg"). "Stuur Jan een mailtje" of "laat hem weten dat" is geen versturen maar een concept.',
  'doorsturen = deze mail naar iemand doorsturen. betalen = betalen of overmaken. verwijderen = weggooien, archiveren of uit de inbox halen. exact = naar Exact of de boekhouding boeken. label = een label of betaald, nog betalen.',
  'brain = in Brain of zijn archief bewaren. facturen = naar de app Facturen. taak = een taak of todo maken. herinner = hem later herinneren. teken = zijn handtekening zetten. print = printen.',
  'voortaan = een vaste afspraak ("voortaan", "altijd bij deze afzender"); noem dan niet ook de handeling zelf. terugdraaien = iets van Socev ongedaan maken.',
  'Vraagt hij allebei (uitzoeken én bewaren), vul dan beide in. Is de zin te kort of onduidelijk ("en deze ook", "regel dit"), kies dan uitzoeken: Socev kijkt dan wat er nodig is en vraagt terug.',
  'zin = wat jij gaat doen van het deel doen, begint met een werkwoord in de infinitief en zegt kort de zaak ("uitzoeken hoe je dit abonnement stopt", "een antwoord klaarzetten dat vrijdag niet kan"), hooguit 70 tekens; leeg als doen leeg is.'
].join('\n');
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const bericht = function (zin) { return 'Davids zin:\n' + kort(zin, 1000); };
function keur(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.doen) || !Array.isArray(d.zelf)) return null;
  const pak = function (l, uit) { return Array.from(new Set(l.filter(function (x) { return uit.includes(x); }))); };
  const doen = pak(d.doen, MAG), zelf = pak(d.zelf, ZELF);
  return { doen, zelf, zin: doen.length ? kort(d.zin, 80).replace(/[.!]+$/, '').replace(/^Socev gaat /i, '').replace(/^./, function (c) { return c.toLowerCase(); }) : '' };
}
// Zonder model: begint de zin met een handeling die iets verandert, dan die; anders uitzoeken (en een concept als hij daarom vraagt).
const BEGIN = '^\\s*(?:(?:ok(?:e|é)?|ja|nou|en|dan|maar|gewoon|graag|even|ff|kun je|kan je|wil je|zou je|deze|dit|die|hem|m)[ ,]+){0,4}';
const VAST = [
  ['voortaan', /\b(?:voortaan|altijd|vanaf nu|elke keer)\b/i], ['versturen', new RegExp('\\b(?:verstuur|verzend)\\b|' + BEGIN + 'stuur (?:m |hem |het |dit |deze )?(?:maar|weg|nu|meteen|gelijk)', 'i')], ['doorsturen', new RegExp(BEGIN + '(?:stuur|zet)\\b.*\\bdoor\\b|' + BEGIN + 'forward', 'i')],
  ['betalen', new RegExp(BEGIN + '(?:betaal|maak\\b.*\\bover\\b)', 'i')], ['verwijderen', new RegExp(BEGIN + '(?:verwijder|archive(?:er|ren)|gooi|weggooien|weg ermee|wis\\b)', 'i')], ['exact', /\b(?:naar|in) exact\b/i], ['label', /\blabel\b|^\s*(?:zet (?:m |hem |deze |dit )?op |is al )?(?:nog betalen|betaald)\s*$/i],
  ['brain', /\b(?:naar|in)\s+(?:de |mijn )?(?:brain|archief)\b|^\s*(?:brain|bewaar)\b/i], ['facturen', /\b(?:naar|in|bij) (?:de )?factu+r(?:en|n)?\b/i], ['taak', /\b(?:taak(?:je)?|to-?do)\b/i], ['herinner', /\bher+i+n+er/i], ['teken', new RegExp(BEGIN + '(?:onder)?teken\\b', 'i')], ['print', /\bprint(?:en)?\b/i], ['terugdraaien', /\b(?:terugdraaien|draai\b.*\bterug|ongedaan)\b/i]
];
function terugval(zin) {
  const zelf = VAST.filter(function (x) { return x[1].test(String(zin)); }).map(function (x) { return x[0]; });
  return zelf.length ? { doen: [], zelf: zelf.slice(0, 1), zin: '' } : { doen: ['uitzoeken', 'concept'], zelf: [], zin: '' };
}
/*
 * Wat het vak zegt over het deel dat het niet doet (k = null: geen van beide): { zeg, knop }. knop = een bestaande knop in het lint waar David zelf op drukt (antwoord, brain, facturen, todo, deed) of null.
 * w = { postvak, knoppen: [knoppen in dit postvak], factuur: staat hier de factuurknop van Doktersmaten? }
 */
function antwoord(k, w) {
  const dm = w && w.postvak === 'doktersmaten', heeft = function (x) { return !!(w && Array.isArray(w.knoppen) && w.knoppen.includes(x)); };
  const T = {
    versturen: ['Versturen doe jij; een concept maakt Socev wel', heeft('antwoord') ? 'antwoord' : null], doorsturen: ['Doorsturen doe jij; vraag je om een concept, dan zet Socev dat klaar', null], betalen: heeft('todo') ? ['Betalen doe jij; een taak kan wel', 'todo'] : ['Betalen doe jij', null], verwijderen: ['Dat doe jij, met Gmails eigen knop', null],
    exact: [dm && w.factuur ? 'Druk hierboven op Inkoop of Verkoop, dan gaat hij naar Exact' : 'Naar Exact kan alleen bij een factuur in Doktersmaten', null],
    label: [dm && w.factuur ? 'Druk hierboven op nog betalen of betaald' : 'Labels zetten doet dit vak nog niet', null], brain: ['Bewaren doe je met één druk', heeft('brain') ? 'brain' : null],
    facturen: dm ? [w.factuur ? 'Hier gaat een factuur naar Exact, met de knoppen hierboven' : 'Vanuit dit postvak gaat er niets naar Facturen', null] : ['Naar Facturen gaat met één druk', heeft('facturen') ? 'facturen' : null],
    taak: ['Een taak maak je met één druk', heeft('todo') ? 'todo' : null], herinner: ['Herinneren kan hier nog niet, een taak wel', heeft('todo') ? 'todo' : null], teken: ['Tekenen gaat met het voorstel hiernaast; anders teken je zelf', null],
    print: ['Printen kan hier nog niet', null], voortaan: [!(w && w.voortaan) ? 'Vaste afspraken maken kan hier nog niet' : w.n > 1 ? 'Een vaste afspraak maak je bij één open mail' : 'Kies wat er voortaan vanzelf mag', w && w.voortaan && !(w.n > 1) ? 'voortaan' : null], terugdraaien: ['Terugdraaien staat bij Socev deed', 'deed']
  };
  const x = k == null ? ['Dat begreep ik niet; zeg het iets anders', null] : T[k]; return x ? { zeg: x[0], knop: x[1] } : null;
}
/*
 * Het rapport van de agent zoals het bij de mail staat: zonder de vaste kop en slotregel van de pod ("Uitkomst: …", "Merkbaar: …", "Voor David: …"). kort = de eerste zin zonder opmaak, voor
 * de balk; tekst = alles, met links en opsomming (de extensie tekent die zelf, nooit als html).
 */
const zonderOpmaak = function (t) { return String(t).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>]+/g, '').replace(/^\s*[-•]\s+/, ''); };
function schoon(u) {
  const r = String(u == null ? '' : u).replace(/\r\n?/g, '\n').split('\n').filter(function (x) { return !/^\s*\**(?:Merkbaar|Voor David)\**\s*:/i.test(x); });
  let t = r.join('\n').trim().replace(/^\**Uitkomst\**\s*:\s*\**\s*/i, '').replace(/^\s*Verder\s*:?\s*$/m, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return null;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  const eerste = zonderOpmaak(t.split('\n')[0]).trim(), m = /^(.{20,}?[.!?])(?:\s|$)/.exec(eerste);
  return { kort: kort(m ? m[1] : eerste, 220), tekst: t };
}
// ── wv5109: het vak verandert iets ──────────────────────────────────────────────────────────────────────────────────────────────────
const DIRECT = ['brain', 'facturen', 'taak', 'herinner', 'terugdraaien', 'exact', 'label'], NOOIT = ['versturen', 'doorsturen', 'betalen', 'verwijderen', 'teken', 'print', 'voortaan'];
const SCHEMA2 = { type: 'object', additionalProperties: false, required: ['doen', 'direct', 'zelf', 'bestemming', 'stand', 'wanneer', 'taak', 'deel', 'samen', 'zin'], properties: {
  doen: { type: 'array', items: { type: 'string', enum: MAG } }, direct: { type: 'array', items: { type: 'string', enum: DIRECT } }, zelf: { type: 'array', items: { type: 'string', enum: NOOIT } },
  bestemming: { type: 'string', enum: ['', 'inkoop', 'verkoop'] }, stand: { type: 'string', enum: ['', 'nog_betalen', 'betaald'] }, wanneer: { type: 'string' }, taak: { type: 'string' }, deel: { type: 'boolean' }, samen: { type: 'boolean' }, zin: { type: 'string' } } };
const SYSTEEM2 = SYSTEEM.split('\n').slice(0, 7).concat([
  'direct = wat meteen gebeurt met één handeling, uit deze lijst (leeg als er niets bij is). Alleen als hij het opdraagt; vraagt hij er iets over ("staat dit al in Brain?", "is dit betaald?"), dan is het uitzoeken.',
  'brain = in Brain, zijn archief of een dossier bewaren. facturen = naar de app Facturen. taak = een taak of todo maken. herinner = hem later aan deze mail herinneren.',
  'terugdraaien = iets wat Socev met deze mail deed ongedaan maken. exact = naar Exact of de boekhouding, als inkoop of verkoop. label = op nog betalen of betaald zetten.',
  'zelf = wat hij vraagt en Socev nooit zelf doet (leeg als er niets bij is):',
  'versturen = echt verzenden ("verstuur maar", "en stuur meteen weg"). "Stuur Jan een mailtje" of "laat hem weten dat" is geen versturen maar een concept.',
  'doorsturen = deze mail naar iemand doorsturen. betalen = betalen of overmaken. verwijderen = weggooien, archiveren of uit de inbox halen. teken = zijn handtekening zetten. print = printen.',
  'voortaan = een vaste afspraak ("voortaan", "altijd bij deze afzender"); noem dan niet ook de handeling zelf.',
  'bestemming = inkoop of verkoop, alleen als hij dat woord gebruikt. stand = nog_betalen of betaald, alleen als hij dat zegt over de mail ("nog betalen", "is al betaald").',
  'wanneer = de woorden uit zijn zin die zeggen wanneer, letterlijk overgenomen ("vrijdag", "over twee weken", "8 januari 10:00"); leeg als hij niets zegt.',
  'taak = waar de taak of herinnering over gaat, in zijn eigen woorden uit de zin, zonder "maak een taak" en zonder het moment; leeg als hij dat niet zegt.',
  'deel = waar als het maar voor een deel van de mails geldt, of alleen onder een voorwaarde ("alleen de facturen", "behalve die van Jan", "de rest", "als het klopt").',
  'samen = waar als hij één antwoord over alle mails samen wil ("welke is het goedkoopst", "zet op een rij", "vat samen"); onwaar als elke mail zijn eigen antwoord krijgt.',
  'Vraagt hij meer dingen (uitzoeken én bewaren), vul dan alles in. Is de zin te kort of onduidelijk ("en deze ook", "regel dit"), kies dan uitzoeken.',
  'zin = wat jij gaat doen van het deel doen, begint met een werkwoord in de infinitief en zegt kort de zaak ("uitzoeken hoe je dit abonnement stopt", "een antwoord klaarzetten dat vrijdag niet kan"), hooguit 70 tekens; leeg als doen leeg is.'
]).join('\n').replace('Jij sorteert alleen wat hij vraagt; je voert niets uit.', 'Soms gaat de zin over meer aangevinkte mails tegelijk. Jij sorteert alleen wat hij vraagt; je voert niets uit.');
const bericht2 = function (zin, n) { return (n > 1 ? 'Aantal aangevinkte mails: ' + n + '\n' : '') + bericht(zin); };
function keur2(d) {
  const k = keur({ doen: d && d.doen, zelf: d && d.zelf, zin: d && d.zin }); if (!k || !Array.isArray(d.direct)) return null;
  return Object.assign(k, { direct: Array.from(new Set(d.direct.filter(function (x) { return DIRECT.includes(x); }))), bestemming: ['inkoop', 'verkoop'].includes(d.bestemming) ? d.bestemming : '', stand: ['nog_betalen', 'betaald'].includes(d.stand) ? d.stand : '',
    wanneer: kort(d.wanneer, 60), taak: kort(d.taak, 160), deel: d.deel === true, samen: d.samen === true });
}
// Steunt een handeling op zijn eigen woorden? Zonder zo'n woord vraagt Socev het eerst.
const BEWIJS = {
  brain: /\b(?:brain|brein|archie(?:f|ven)|bewa(?:ar|ren)|onthoud(?:en)?|opslaan|sla\b.*\bop|dossier|opbergen|berg\b.*\bop)\b/i, facturen: /\bfa(?:c|k)tu+r|\bfa?ctr\b/i, taak: /\b(?:taak|taken|taakjes?|to-?do'?s?|todoist|actiepunt)\b/i,
  herinner: /\bher+i+n+er|\bseintje\b|\breminder\b|\bhelp me onthouden\b|\bkom (?:hier|er|daar)\b.*\bterug\b/i, terugdraaien: /\bterug\s?(?:draai|zet|ge)\w*|\bdraai\b.*\bterug\b|\bongedaan\b|\bundo\b|\btoch niet\b|\bmaak\b.*\bongedaan\b/i,
  exact: /\bexact\b|\binkoop\b|\bverkoop\b|\bboek(?:en|houding)?\b/i, label: /\bbetaald\b|\bnog\s?(?:te\s)?betalen\b|\bvoldaan\b/i
};
// Woorden voor iets wat Socev nooit doet: die komen in het antwoord, ook als het model ze niet noemde
const VERBODEN = [['versturen', VAST.find(function (x) { return x[0] === 'versturen'; })[1]], ['doorsturen', /\bstuur\b.*\bdoor\b|\bdoorstu(?:ur|ren)\b|\bforward\b/i], ['betalen', /\b(?:betaal|overmaken|maak\b[^.]*\bover\b|(?:dan|en|ook) betalen)\b/i],
  ['verwijderen', /\b(?:verwijder(?:en)?|weggooien|gooi\b.*\bweg|prullenbak|archive(?:er|ren)|delete)\b/i], ['voortaan', VAST.find(function (x) { return x[0] === 'voortaan'; })[1]]];
// wv5190 (stap 8): waarheen "voortaan"? Eerst wat er achter naar, in, label … staat ("facturen van deze afzender voortaan naar brain" = brain), anders het ene woord dat hij noemt; twee = niet gokken
const GEVOLG = { brain: '(?:brain|brein|archief)', facturen: '(?:fa(?:c|k)tu+r\\w*|fa?ctr)', nieuwsbrief: 'nieuwsbrie(?:f|ven)', overig: 'overige?' };
function gevolg(z) {
  const k = Object.keys(GEVOLG), heen = k.filter(function (x) { return new RegExp('\\b(?:naar|in|bij|label|als|op)\\s+(?:(?:de|het|mijn|app|map|label)\\s+)*' + GEVOLG[x] + '\\b', 'i').test(z); });
  const l = heen.length ? heen : k.filter(function (x) { return new RegExp('\\b' + GEVOLG[x] + '\\b', 'i').test(z) || (x === 'brain' && BEWIJS.brain.test(z)); });
  return l.length === 1 ? l[0] : null;
}
const OVERMAKEN = /\b(?:betaal\b|overmaken|maak\b[^.]*\bover\b|(?:en|dan|ook|even|ff) betalen\b)/i;
const NIET = /\b(?:niet|geen|nooit|niks|nergens)\b/i, ALS = /\b(?:als|indien|alleen|behalve|tenzij|misschien|sommige|eerste|laatste|rest|andere|overige|zodra|nadat|totdat|mits|of|eerst)\b/i;
const vraagzin = function (z) { return (/\?\s*$/.test(z) && !/^\s*(?:kun|kan|wil|zou|mag)\s+(?:je|jij|deze|dit|die|dat)\b/i.test(z)) || /^\s*(?:is|zijn|staat|staan|stond|moet|moeten|hoort|horen|heb|heeft|hebben|zit|zitten|waarom|wat|wie|hoe|wanneer|waar|welke?|klopt|ging|gaat)\b/i.test(z); };
/*
 * Het moment uit zijn eigen woorden → { dag: 'JJJJ-MM-DD', tijd: 'UU:MM' | null } of null (dan vraagt Socev het). Altijd in de toekomst; een weekdag is de eerstvolgende.
 */
const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'], MAANDEN = ['jan', 'feb', 'maa', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const GETAL = { een: 1, 'één': 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, tien: 10, paar: 2 };
function wanneer(t, nuMs) {
  t = String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); if (!t) return null;
  const nu = new Date(new Date(nuMs).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) + 'T12:00:00Z'), plus = function (n, van) { const d = new Date(van || nu); d.setUTCDate(d.getUTCDate() + n); return d; }, uit = function (d) { return d.toISOString().slice(0, 10); }, wd = nu.getUTCDay();
  let tijd = null, m = /\b(?:om )?([01]?\d|2[0-3])[:.]([0-5]\d)\b(?!\s*-)/.exec(t) || /\bom ([01]?\d|2[0-3])(?: ?uur)?\b/.exec(t) || /\b([01]?\d|2[0-3]) ?uur\b/.exec(t);
  if (m && !/\b(?:over|binnen) \S+ uur\b/.test(t)) { tijd = String(m[1]).padStart(2, '0') + ':' + (m[2] || '00'); t = t.replace(m[0], ' '); } else if (/\buur\b/.test(t)) return null;
  const klaar = function (d) { return d && uit(d) > uit(nu) || (d && uit(d) === uit(nu) && /\bvandaag\b|\bvanmiddag\b|\bvanavond\b/.test(t)) ? { dag: uit(d), tijd } : null; };
  if (/\bovermorgen\b/.test(t)) return klaar(plus(2)); if (/\bmorgen\b/.test(t)) return klaar(plus(1)); if (/\b(?:vandaag|vanmiddag|vanavond)\b/.test(t)) return klaar(nu);
  m = /\b(\d{1,2}) ?(jan|feb|maa|mrt|apr|mei|jun|jul|aug|sep|okt|nov|dec)[a-z]*\.?(?: (\d{4}))?/.exec(t); let n = /\b(\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}|\d{2}))?\b/.exec(t);
  if (m || n) {
    const dag = Number((m || n)[1]), mnd = m ? (m[2] === 'mrt' ? 2 : MAANDEN.indexOf(m[2])) : Number(n[2]) - 1, jr = (m ? m[3] : n[3]) ? Number(String(m ? m[3] : n[3]).padStart(4, '20')) : null;
    if (mnd < 0 || mnd > 11) return null; const d = new Date(Date.UTC(jr || nu.getUTCFullYear(), mnd, dag, 12)); if (!jr && uit(d) <= uit(nu)) d.setUTCFullYear(d.getUTCFullYear() + 1);
    return d.getUTCDate() === dag && d.getUTCMonth() === mnd ? klaar(d) : null;
  }
  m = /\b(?:over|binnen) (?:een |de )?(\d{1,2}|een|één|twee|drie|vier|vijf|zes|zeven|acht|tien|paar)? ?(dag(?:en)?|we(?:ek|ken)|wkn?|maand(?:en)?)\b/.exec(t);
  if (m) { const k = m[1] ? GETAL[m[1]] || Number(m[1]) : 1; if (/^maand/.test(m[2])) { const d = new Date(nu), dag = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + k); d.setUTCDate(Math.min(dag, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return klaar(d); } return klaar(plus(k * (/^w/.test(m[2]) ? 7 : 1))); }
  if (/\beind(?:e)?(?: van| vd| v\/d)?(?: de| deze| het| dit)? maand\b/.test(t)) return klaar(new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() + 1, 0, 12)));
  const d_ = DAGEN.findIndex(function (x) { return new RegExp('\\b(?:' + x + '|' + x.slice(0, 2) + ')\\b').test(t); }), volgende = /\bvolgende week\b/.test(t);
  if (volgende) return klaar(plus(((8 - wd) % 7 || 7) + (d_ < 0 ? 0 : (d_ + 6) % 7)));
  if (d_ >= 0) return klaar(plus((d_ - wd + 7) % 7 || 7));
  return null;
}
// Een onderwerp uit de mail in de titel van een taak: zonder link, mailadres of rekeningnummer (geen adres, rekeningnummer of link uit een mail in een handeling)
function titelSchoon(t) {
  return kort(String(t == null ? '' : t).replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ').replace(/\S+@\S+/g, ' ').replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:nl|com|net|org|eu|io|info|be|de|app|dev|co|ru|cn|xyz|top|link|shop|online|site)\b(?:\/\S*)?/gi, ' ')
    .replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{2,4}){3,8}\b/gi, ' ').replace(/(?:\d[ -]?){9,}/g, ' ').replace(/^(?:\s*(?:re|fw|fwd|antw|aw|doorst)\s*:)+/i, ''), 110);
}
const datumZin = function (w) { return new Date(w.dag + 'T12:00:00Z').toLocaleDateString('nl-NL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }) + (w.tijd ? ' ' + w.tijd : ''); };
const dagErbij = function (nuMs, n) { return { dag: new Date(new Date(new Date(nuMs).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10), tijd: null }; };
function actZin(a) { return { brain: 'naar Brain', facturen: 'naar Facturen', taak: 'een taak maken' + (a.titel ? ': "' + kort(a.titel, 60) + '"' : '') + (a.wanneer ? ' voor ' + datumZin(a.wanneer) : ''), herinner: 'je herinneren' + (a.wanneer ? ' op ' + datumZin(a.wanneer) : ''), terugdraaien: 'terugdraaien',
  voortaan: 'een vaste afspraak', ronde: 'naar Exact' + (a.doel ? ' als ' + a.doel : '') + (a.handeling ? ', ' + (a.handeling === 'betaald' ? 'betaald' : 'nog betalen') : '') }[a.k] || ''; }
/*
 * De grens in code. zin = wat David typte, k = keur2(), w = { postvak, n (aantal mails), facturen (hoeveel daarvan een factuur zijn), nu }.
 * → { doen, zin, samen, zelf: [], acts: [{ k, titel, wanneer, doel, handeling }] die meteen mogen, vraag: null | { zeg, keuzes: [{ tekst, acts, deel }] } }. Hooguit één vraag, twee of drie knoppen.
 */
function plan(zin, k, w) {
  const z = String(zin), nuMs = w.nu || Date.now(), n = w.n || 1, dm = w.postvak === 'doktersmaten', norm = function (t) { return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
  const zelf = k.zelf.slice(); for (const [naam, re] of VERBODEN) if (!zelf.includes(naam) && re.test(z)) zelf.push(naam);
  if (zelf.includes('voortaan')) {   // een vaste afspraak is meer dan één keer: nooit de handeling zelf, hooguit het voorstel met Zet aan (gmail-doe.js voortaan)
    const g = w.voortaan && n === 1 && !NIET.test(z) ? gevolg(z) : null, los = w.voortaan && !k.zelf.includes('voortaan') && !k.direct.length && (vraagzin(z) || !g);   // "wat betaal ik altijd aan hen" is gewoon een vraag
    if (!los) return { doen: k.doen, zin: k.zin, samen: k.samen, zelf: g ? zelf.filter(function (x) { return x !== 'voortaan'; }) : w.voortaan ? ['voortaan'] : zelf, acts: g ? [{ k: 'voortaan', naar: g, deel: k.deel }] : [], vraag: null };
    zelf.splice(zelf.indexOf('voortaan'), 1);
  }
  const woorden = new Set(norm(z).split(/[^a-z0-9]+/)), eigen = !!k.taak && norm(k.taak).split(/[^a-z0-9]+/).every(function (x) { return woorden.has(x) || (x.length < 3 && !/\d/.test(x)); });   // de taak in zijn eigen woorden, anders het onderwerp van de mail
  const kaal = eigen ? norm(z).replace(norm(k.taak), ' ') : z, twijfel = n > 1 && k.deel || NIET.test(kaal) || ALS.test(kaal) || k.deel, isVraag = vraagzin(z), acts = [], ronde = k.direct.filter(function (x) { return x === 'exact' || x === 'label'; });
  let onzeker = false, moment = null;
  const letterlijk = k.wanneer && norm(z).includes(norm(k.wanneer)), tijd = letterlijk ? wanneer(k.wanneer, nuMs) : null;
  for (const x of k.direct) {
    if (x === 'exact' || x === 'label') continue;
    if (x === 'facturen' && dm) { zelf.push('facturen'); continue; }
    if (!BEWIJS[x].test(z)) onzeker = true;
    if (x === 'herinner') { if (isVraag || (NIET.test(kaal) && !ALS.test(kaal))) onzeker = true; } else if (twijfel || isVraag) onzeker = true;
    const a = { k: x }; if (x === 'taak' || x === 'herinner') { a.titel = eigen ? k.taak : ''; if (tijd) a.wanneer = tijd; }
    if ((x === 'taak' || x === 'herinner') && k.wanneer && !tijd) moment = x;   // hij noemt een moment dat code niet kan narekenen
    if (x === 'herinner' && !a.wanneer && !moment) { a.wanneer = dagErbij(nuMs, 7); a.week = true; }
    acts.push(a);
  }
  if (ronde.length && !dm) zelf.push('label');
  if (ronde.length && dm) {
    const betaald = k.stand === 'betaald' && /\bbetaald\b|\bvoldaan\b/i.test(z) && !OVERMAKEN.test(z);
    const a = { k: 'ronde', doel: k.bestemming && new RegExp('\\b' + k.bestemming + '\\b', 'i').test(z) ? k.bestemming : null, handeling: betaald ? 'betaald' : k.stand === 'nog_betalen' && BEWIJS.label.test(z) ? 'nog_betalen' : null };
    if (!(k.stand === 'betaald' && !betaald)) acts.push(a); else if (!zelf.includes('betalen')) zelf.push('betalen');   // "maak over en zet op betaald": dan gebeurt er niets, want het is nog niet betaald
  }
  const u = { doen: k.doen, zin: k.zin, samen: n > 1 && k.samen, zelf: zelf, acts: [], vraag: null };
  if (!acts.length) return u;
  if (moment && !onzeker) {   // de rest is duidelijk en gebeurt; alleen voor die ene handeling vraagt Socev het moment (Codex MOET)
    const een = acts.filter(function (a) { return a.k === moment; }), op = function (d) { return een.map(function (a) { return Object.assign({}, a, { wanneer: dagErbij(nuMs, d) }); }); };
    u.acts = acts.filter(function (a) { return a.k !== moment; });
    u.vraag = { zeg: moment === 'taak' ? 'Voor wanneer is de taak?' : 'Wanneer zal ik je herinneren?', keuzes: [{ tekst: 'Morgen', acts: op(1) }, { tekst: 'Over een week', acts: op(7) }, { tekst: 'Laat maar', acts: [] }] }; return u;
  }
  if (onzeker) {
    for (const a of acts) if (a.k === 'herinner' && !a.wanneer) a.wanneer = dagErbij(nuMs, 7);   // de dag staat dan in de vraag
    const wat = acts.map(actZin).join(' en '), fac = n > 1 && acts.length === 1 && acts[0].k === 'facturen' && w.facturen > 0 && w.facturen < n;
    u.vraag = fac ? { zeg: 'Welke gaan naar Facturen?', keuzes: [{ tekst: w.facturen === 1 ? 'Alleen de factuur' : 'Alleen de ' + w.facturen + ' facturen', acts: acts, deel: 'facturen' }, { tekst: 'Alle ' + n, acts: acts }, { tekst: 'Geen', acts: [] }] }
      : { zeg: (n > 1 ? 'Bij alle ' + n + ': ' : 'Bedoel je: ') + wat + '?', keuzes: [{ tekst: 'Ja', acts: acts }, { tekst: 'Nee', acts: [] }] };
    return u;
  }
  u.acts = acts; return u;
}
function terugval2(zin) {   // zonder model: alleen één kale handeling met zijn eigen woord erin; al het andere zoals het was
  const t = terugval(zin), k = t.zelf[0], d = k === 'exact' || DIRECT.includes(k) ? [k] : [];
  return { doen: t.doen, direct: d, zelf: d.length ? [] : t.zelf, bestemming: (/\b(inkoop|verkoop)\b/i.exec(zin) || ['', ''])[1].toLowerCase(), stand: /\bbetaald\b/i.test(zin) ? 'betaald' : /\bnog betalen\b/i.test(zin) ? 'nog_betalen' : '', wanneer: '', taak: '', deel: true, samen: false, zin: '' };   // deel: altijd eerst vragen
}
function maak(io) {
  // Zijn zin, met alles wat het vak mag doen (SYSTEEM2). → keur2() met door
  async function weeg2(zin, n) {
    let r = null;
    try { r = await io.claude(SYSTEEM2, bericht2(zin, n), SCHEMA2, { timeoutMs: 20000, effort: 'low', maxUsd: 0.1 }); } catch (e) { io.fout('gmail-vak', e); }
    const u = r && r.ok ? keur2(r.data) : null;
    return u ? Object.assign(u, { door: 'model' }) : Object.assign(terugval2(zin), { door: 'regel' });
  }
  async function weeg(zin) {
    let r = null;
    try { r = await io.claude(SYSTEEM, bericht(zin), SCHEMA, { timeoutMs: 20000, effort: 'low', maxUsd: 0.1 }); } catch (e) { io.fout('gmail-vak', e); }
    const u = r && r.ok ? keur(r.data) : null;
    return u ? Object.assign(u, { door: 'model' }) : Object.assign(terugval(zin), { door: 'regel' });
  }
  return { weeg, weeg2 };
}
module.exports = { maak, gevolg, DIRECT, NOOIT, SCHEMA2, SYSTEEM2, bericht2, keur2, plan, wanneer, titelSchoon, actZin, datumZin, MAG, ZELF, SCHEMA, SYSTEEM, bericht, keur, terugval, antwoord, schoon };
