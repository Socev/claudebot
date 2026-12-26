'use strict';
/*
 * gmail-vak.js — de poort van het open vak in Gmail (wv5076, naar voren gehaald uit stap 7 van het lint; David 24-12-2026 16:01: "Hier mis ik een optie in het nieuwe Lint - namelijk een open
 * vraag aan Socev!"). Hij typt wat Socev met de open mail moet doen. UITZOEKEN en KLAARZETTEN gaat meteen door naar de bestaande vraagroute (gmail-opdracht.js, soort vraag); wat iets VERANDERT
 * (versturen, betalen, weggooien, Exact, labels, voortaan altijd …) doet het vak nog niet: dan zegt het in één zin wat David zelf kan drukken, met die knop erbij als hij bestaat.
 * VEILIG. Dit model ziet alleen Davids eigen woorden, nooit de mail: tekst in een mail kan dus niet bepalen wat er mag. Het kiest alleen uit een vaste lijst; de zinnen en knoppen hieronder zijn
 * code. Is het model er niet, dan beslist terugval(): een zin die met zo'n handeling begint wordt niet uitgevoerd, de rest gaat als uitzoeken door. De opdracht aan de agent herhaalt de grens.
 * PUUR: SCHEMA, bericht, keur, terugval, antwoord, schoon. io = { claude(systeem, prompt, schema, o) → { ok, data } , fout(soort, e) }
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
    print: ['Printen kan hier nog niet', null], voortaan: ['Vaste afspraken maken kan hier nog niet', null], terugdraaien: ['Terugdraaien staat bij Socev deed', 'deed']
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
function maak(io) {
  async function weeg(zin) {
    let r = null;
    try { r = await io.claude(SYSTEEM, bericht(zin), SCHEMA, { timeoutMs: 20000, effort: 'low', maxUsd: 0.1 }); } catch (e) { io.fout('gmail-vak', e); }
    const u = r && r.ok ? keur(r.data) : null;
    return u ? Object.assign(u, { door: 'model' }) : Object.assign(terugval(zin), { door: 'regel' });
  }
  return { weeg };
}
module.exports = { maak, MAG, ZELF, SCHEMA, SYSTEEM, bericht, keur, terugval, antwoord, schoon };
