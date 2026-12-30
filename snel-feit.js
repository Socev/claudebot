'use strict';
/*
 * snel-feit.js — een simpele vraag meteen beantwoorden uit de vaste registers, zonder taalmodel (wv5214, 26-12-2026).
 *
 * WAAROM. David 26-12: "Wat is …'s adres? … 2 seconden klaar. Dat duurt nu soms heel lang." Gemeten: zijn korte vragen kostten in de helft van de
 * gevallen 22 s en 1 op 10 pas na 87 s, terwijl het opzoeken zelf 0,1 s duurt. Snel en fout is erger dan langzaam: twijfel = { ok: false } en dan gaat
 * de vraag de gewone weg.
 *
 * DE REGEL DIE HET VEILIG MAAKT. Elk woord van de vraag moet verklaard zijn: het hoort bij de vaste woorden van die ene vraagsoort (VRAGEN), het is een
 * dag, of het is een naam die in het register staat. Eén woord dat overblijft ("en kunnen we iemand missen", een aanspreektitel, "ouders van") = niet snel. Zo
 * komt een oordeel, opdracht, vervolgvraag, dubbele vraag of een vraag over iemand die geen collega of contact is hier nooit langs.
 * Verder: hoort bij de vraag iemand die nu bij hem werkt en mist die persoon het gevraagde gegeven, dan ook niet (nooit stil een naamgenoot geven).
 *
 * Puur: bronnen komen binnen (maak({ mensen, team, verlof, diensten, agenda, pakjes, facturen, saldi, feit, adresTegen, nu })); elke bron mag ontbreken of
 * gooien (= niet snel). Toets: test/snel-feit.test.js; proefset: mk-scripts/snelheid-2612.
 */
const M = require('./snel-mensen.js');
const { norm, TUSSEN } = M;
const S = (s) => new Set(s.split(/\s+/).filter(Boolean));

const MAX_TEKENS = 120, MAX_WOORDEN = 16;
// Beleefdheid en vulsel die de betekenis nooit veranderen.
const VUL = S(`wat is het de een van voor mij me ik je jij hoi hey hej ha socev graag even eens ook alweer al weer nog dat precies eigenlijk nu momenteel huidige huidig
  geef zoek laat zien weet ken kun kan geven zeggen vertellen opzoeken heb hebt hebben wij we ons onze volgens nmbrs numbers aurore google contacten a u b aub alsjeblieft op in bij der den er dan toch
  uh uhm eh ehm nou zeg snel ff effe toevallig welk die haar z'n zn d'r dr hun ook gewoon ja was graag zo opgezocht zoeken alsjeblieft dankje`);
// Woorden waarmee een vraag op het gesprek ervóór leunt, of die een oordeel of opdracht dragen: nooit snel (ook niet als ze toevallig een naam zijn).
const VERVOLG = /^(?:en|maar|dus|of|oh|o|nee|ja|ok|oke|okay|want|die|deze|dit|dat|daar|hij|zij|ze|hem|haar|hun|zijn\s+(?!er\b))\b/;
// Een tikfout in een gewoon woord ("wnaneer", "adress", "telefoonummer") mag; namen worden nooit verbeterd.
const DOEL = 'wanneer adres telefoonnummer telefoon mailadres emailadres nummer eigenlijk verjaardag bezorgd rooster agenda nachtdienst vakantie maandag dinsdag woensdag donderdag vrijdag zaterdag zondag vandaag overmorgen hoeveel factuur betaald pakketje bestelling'.split(' ');
function bijna(a, b) {   // één letter erbij, weg of anders, of twee buren verwisseld
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
const SPEL = (t) => t.replace(/[a-z]{5,}/g, (w) => { if (BEKEND.has(w)) return w; const l = DOEL.filter((d) => d.length >= 5 && bijna(w, d)); return l.length === 1 ? l[0] : w; });
const FEEST = [[/\b(?:op )?(?:oudjaarsdag|oudejaarsdag|oud en nieuw|oudjaar)\b/, '12-31'], [/\b(?:op )?nieuwjaarsdag\b/, '01-01'], [/\b(?:op )?(?:eerste|1e) kerstdag\b/, '12-25'], [/\b(?:op )?(?:tweede|2e) kerstdag\b/, '12-26']];
const OPDRACHT = /^(?:zet|plan|plaats|stuur|verstuur|app|sms|bel|maak|verwerk|wijzig|verander|pas|verplaats|schuif|boek|bestel|betaal|regel|herinner|schrijf|bereid|verwijder|wis|annuleer|voeg|start|stop|reserveer|deel|publiceer|vul|meld|archiveer|controleer|check)\b/;
const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'], DKORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const MKORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const TZ = 'Europe/Amsterdam';
const dagVan = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: TZ });
const klokVan = (ms) => new Date(ms).toLocaleTimeString('nl-NL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const plus = (dag, n) => new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const wdag = (dag) => new Date(dag + 'T12:00:00Z').getUTCDay();
const iso = (j, m, d) => { const s = String(j).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), x = new Date(s + 'T12:00:00Z'); return !isNaN(x) && x.toISOString().slice(0, 10) === s ? s : null; };
const dagToon = (dag, vandaag) => { const v = vandaag && dag.slice(0, 4) === vandaag.slice(0, 4) ? '' : ' ' + dag.slice(0, 4); return DAGEN[wdag(dag)] + ' ' + Number(dag.slice(8)) + ' ' + MAANDEN[Number(dag.slice(5, 7)) - 1] + v; };
const dagKort = (dag) => Number(dag.slice(8)) + '-' + Number(dag.slice(5, 7)) + '-' + dag.slice(0, 4);
const hoofd = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const rij = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' en ' + l[l.length - 1]);
const eur = (n) => (n < 0 ? '-' : '') + '€ ' + Math.abs(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, '.').replace(/\B(?=(\d{3})+(?=\.))/g, '.');
const getal = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

/* De vraag in woorden, met de dag er alvast uit. "Jan's" → jan, "Jans" blijft (wie() probeert ook zonder s). */
function ontleed(vraag, vandaag) {
  let t = norm(String(vraag || '').replace(/^\s*\[AUTO\]\s*/i, '')).replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
  t = t.replace(/\b(?:z'n|d'r)\b/g, ' ').replace(/'s\b(?!-)/g, ' ').replace(/[?!,;:"“”„()]+/g, ' ').replace(/\.(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  t = SPEL(t);
  let deel = null;   // "maandagmiddag", "vanavond": de dag telt gewoon, en wie naar het rooster vraagt krijgt alleen antwoord als dat dagdeel erin te zien is
  t = t.replace(/\b(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|morgen|overmorgen)\s?s?(ochtend|middag|avond)\b/g, (_, d, x) => { deel = x; return d; }).replace(/\bvan(ochtend|middag|avond)\b/g, (m, x) => { deel = x; return m; });
  const p = dagUit(t, vandaag);
  const w = p.rest.split(/[^\p{L}\p{N}@.+\-/]+/u).flatMap((x) => (/@/.test(x) ? [x] : x.split(/[-/](?=\p{L})/u))).map((x) => x.replace(/^[.\-+/]+(?!\d)|[.\-/]+$/g, '')).filter(Boolean);
  return { t: t, w: w, dag: p.dag, deel: deel };
}
/* Eén dag of periode uit de vraag: { van, tot, soort } ; { rest } = de vraag zonder die woorden. Een kale weekdag is de eerstvolgende, vandaag meegeteld. */
function dagUit(t, vandaag) {
  let dag = null, n = 0;
  FEEST.forEach((f) => { t = t.replace(f[0], () => { let x = vandaag.slice(0, 4) + '-' + f[1]; if (x < vandaag) x = (Number(vandaag.slice(0, 4)) + 1) + '-' + f[1]; return Number(x.slice(8)) + '-' + Number(x.slice(5, 7)) + '-' + x.slice(0, 4); }); });
  const zet = (van, tot, soort) => { n++; if (van && tot && van <= tot) dag = { van: van, tot: tot, soort: soort || (van === tot ? 'dag' : 'periode') }; else n = 9; return ' '; };
  const mNr = (m) => { const i = MKORT.indexOf(m.slice(0, 3) === 'maa' ? 'mrt' : m.slice(0, 3)); return i + 1; };
  const MD = '(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sept?|okt|nov|dec)';
  const jaarBij = (m, d, j) => { if (j) return iso(j.length === 2 ? '20' + j : j, m, d); const x = iso(vandaag.slice(0, 4), m, d); return x && x < plus(vandaag, -60) ? iso(Number(vandaag.slice(0, 4)) + 1, m, d) : x; };
  const volg = (i, na) => { let k = (i - wdag(vandaag) + 7) % 7; if (na && k === 0) k = 7; return plus(vandaag, k); };
  const WD = '(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)';
  const ma = plus(vandaag, -((wdag(vandaag) + 6) % 7));
  let r = ' ' + t + ' ';
  r = r.replace(new RegExp('\\s(?:het weekend van |van )?(?:ergens )?(\\d{1,2})\\s*(?:t/m|tot en met|tot|-)\\s*(\\d{1,2}) ' + MD + '(?: (\\d{4}))?(?=\\s)'), (_, a, b, m, j) => zet(jaarBij(mNr(m), +a, j), jaarBij(mNr(m), +b, j)));
  r = r.replace(new RegExp('\\s(?:op )?(?:' + WD + ' )?(\\d{1,2}) ' + MD + '(?: (\\d{4}))?(?=\\s)', 'g'), (_, wd, d, m, j) => { const x = jaarBij(mNr(m), +d, j); return wd && x && DAGEN[wdag(x)] !== wd ? zet(null) : zet(x, x); });
  r = r.replace(/\s(?:op )?(\d{1,2})-(\d{1,2})(?:-(\d{4}|\d{2}))?(?=\s)/g, (_, d, m, j) => { const x = jaarBij(+m, +d, j); return zet(x, x); });
  r = r.replace(/\s(overmorgen|vandaag|vandaag de dag|morgen|vanavond|vanmiddag|vanochtend)(?=\s)/g, (_, x) => { const d = plus(vandaag, x === 'overmorgen' ? 2 : x === 'morgen' ? 1 : 0); return zet(d, d); });
  r = r.replace(new RegExp('\\s(?:op )?(?:volgende week ' + WD + '|' + WD + ' volgende week)(?=\\s)'), (_, a, b) => { const d = plus(ma, 7 + ((DAGEN.indexOf(a || b) + 6) % 7)); return zet(d, d); });
  r = r.replace(new RegExp('\\s(?:op )?(aanstaande |komende |volgende |deze )?' + WD + '(?=\\s)', 'g'), (_, k, a) => { if (k === 'volgende ') return zet(null); const d = volg(DAGEN.indexOf(a), !!k && k !== 'deze '); return zet(d, d); });
  r = r.replace(/\s(?:in )?(?:het )?(dit|komend) weekend(?=\s)/, () => { const z = volg(6, false); return wdag(vandaag) === 0 ? zet(vandaag, vandaag) : zet(z, plus(z, 1)); });
  r = r.replace(/\s(deze|volgende) week(?=\s)/, (_, k) => { const a = k === 'deze' ? vandaag : plus(ma, 7); return zet(a, k === 'deze' ? plus(ma, 6) : plus(a, 6)); });
  r = r.replace(new RegExp('\\sin ' + MD + '(?: (\\d{4}))?(?=\\s)'), (_, m, j) => { const i = mNr(m), a = j ? iso(j, i, 1) : (iso(vandaag.slice(0, 4), i, 1) < vandaag.slice(0, 7) + '-01' ? iso(Number(vandaag.slice(0, 4)) + 1, i, 1) : iso(vandaag.slice(0, 4), i, 1));
    const e = plus(iso(i === 12 ? Number(a.slice(0, 4)) + 1 : a.slice(0, 4), i === 12 ? 1 : i + 1, 1), -1); return zet(a, e, 'maand'); });
  return { dag: n > 1 ? { fout: true } : dag, rest: r.replace(/\s+/g, ' ').trim() };
}

// ── de vraagsoorten ──
// als = waaraan je hem herkent (op de hele vraag, zonder dag); woorden = wat er verder in mag staan; naam: hoort er een naam bij?
const ADRES = S('adres adressen address woonadres huisadres postadres woont wonen waar zit zitten ligt staat'), TEL = S('telefoonnummer telefoonnr telefoon tel telnr nrs mobiel mobiele mobieltje gsm nummer nr 06 06nummer belnummer bereiken bereik ik'),
  MAIL = S('mail email e mailadres emailadres mailadressen adres');
const G_WOORD = { assistent: S('assistente assistentes assistenten doktersassistentes doktersassistente balie'), huisarts: S('huisarts huisartsen arts artsen dokter dokters'), poh: S('poh pohs ondersteuners praktijkondersteuners praktijkondersteuner') };
const PRAKTIJK = { tolgaarde: 'Tolgaarde', tg: 'Tolgaarde', groenhouten: 'Groenhouten', gh: 'Groenhouten' };
const PRAKTIJKWOORD = S('praktijk praktijken huisartsenpraktijk huisartsenpraktijken');
const VRAGEN = [
  { soort: 'document', als: /\b(?:paspoort|paspoortnummer|id-?kaart|idkaart|id-?nummer|id nummer|id kaart|identiteitskaart|identiteitsbewijs|rijbewijs|rijbewijsnummer)\b/, woorden: S('paspoort paspoortnummer paspoortnummers idkaart id kaart idnummer identiteitskaart identiteitsbewijs rijbewijs rijbewijsnummer nummer nummers verloopt vervalt geldig tot wanneer hoe lang en'), naam: true },
  { soort: 'nummervan', als: /^(?:van )?wie(?:ns)?\b.*(?:\+?\d[\d \-]{7,}\d)/, woorden: S('wie wiens nummer telefoonnummer telefoon mobiel belt belde hoort') },
  { soort: 'jarig', als: /\b(?:jarig|verjaardag|geboortedatum|geboren|leeftijd|hoe oud)\b/, woorden: S('wanneer jarig verjaardag geboortedatum geboren leeftijd hoe oud wordt'), naam: true },
  { soort: 'uren', als: /\bhoeveel (?:uur|uren)\b.*\b(?:werkt|contract)\b|\b(?:contracturen|werkuren)\b/, niet: /\bhier\b.*\bal\b/, woorden: S('hoeveel uur uren per week werkt contracturen werkuren contract staat'), naam: true },
  { soort: 'sinds', als: /\b(?:sinds wanneer|hoe lang|hoelang) (?:werkt|is)\b|\bwanneer is\b.*\bbegonnen\b|\bin dienst sinds\b|\bwanneer (?:is|kwam)\b.*\bin dienst\b|\bdatum in dienst\b/, woorden: S('sinds wanneer hoe lang hoelang werkt dienst gekomen kwam datum begonnen hier'), naam: true },
  { soort: 'dagen', als: /\b(?:welke dagen|wanneer) werkt\b|\bwerkdagen\b/, woorden: S('welke dagen wanneer werkt werkdagen'), naam: true },
  { soort: 'verlof', als: /\b(?:verlof|verlofuren|verlofstand|vakantie uren|vakantieuren|vakantiedagen|verlofsaldo)\b/, niet: /\bwie\b|^(?:heeft|is)\b/, woorden: S('hoeveel verlof verlofuren verlofstand verlofsaldo vakantie uren vakantieuren uur heeft over staat stand'), naam: true },
  { soort: 'vrij', als: /^(?:wie|welke)\b.*\b(?:vrij|afwezig|weg|verlof|vakantie|ziek|niet)\b/, woorden: S('wie welke is zijn vrij afwezig weg verlof vakantie met heeft hebben werkt werken niet praktijk tolgaarde') },
  { soort: 'werkers', als: /^(?:(?:wie|welke|hoeveel)\b.*\b(?:werkt|werken|staat|staan|zit|zitten|aanwezig|is|zijn)\b|(?:bezetting|rooster)\b)/, woorden: S('wie welke hoeveel is zijn werkt werken staat staan zit zitten aanwezig rooster bezetting praktijk ingeroosterd werk aan') },
  { soort: 'werktnaam', als: /^(?:werkt|werk|staat|is|ben|heeft|heb)\b/, woorden: S('heeft heb vrij verlof vakantie weg afwezig werkt werk is ben staat aanwezig rooster ingeroosterd praktijk aan het tolgaarde'), naam: 'ik' },
  { soort: 'dienst', als: /\b(?:nachtdienst|nachtdiensten|avonddienst|avonddiensten|weekenddienst|weekenddiensten|dienst|diensten|huisartsenpost|naar de post)\b/, woorden: S('hoe laat begint zijn wanneer moet ga mijn nachtdienst nachtdiensten avonddienst avonddiensten weekenddienst weekenddiensten dienst diensten huisartsenpost hap post naar volgende eerstvolgende eerst staan staat komende welke weekend') },
  { soort: 'agendadag', als: /\bagenda\b|^wat (?:heb|doe|moet) ik\b|^wat staat er\b|^heb ik\b.*\b(?:afspraak|afspraken|iets|gepland)\b/, woorden: S('mijn agenda staat staan doe moet afspraak iets gepland afspraken voor hoe ziet eruit uit'), dag: true },
  { soort: 'pakjes', als: /\b(?:pakje|pakjes|pakket|pakketje|pakketten|pakketjes|bestelling|bestellingen|zending)\b/, woorden: S('waar blijft wanneer komt komen mijn pakje pakjes pakket pakketje pakketten pakketjes bestelling bestellingen zending bezorgd geleverd binnen onderweg welke krijg worden wordt zijn aan aangekomen'), naam: 'winkel' },
  { soort: 'factuur', als: /\bfactuur\b/, woorden: S('factuur betaald betaling binnen gekomen binnengekomen ontvangen doorgestuurd status laatste'), naam: 'leverancier' },
  { soort: 'saldo', als: /\bsaldo\b|\bhoeveel (?:geld )?staat er op\b|\bwat staat er op\b/, woorden: S('saldo hoeveel staat geld rekening spaarrekening bankrekening bunq abn'), naam: 'rekening' },
  { soort: 'mail', als: /\b(?:mail|email|e-?mail|mailadres|e-?mailadres|emailadres)\b/, woorden: MAIL, naam: true },
  { soort: 'adres', als: /\b(?:adres|adressen|address|woonadres|huisadres|woont|wonen)\b|^waar (?:zit|ligt|staat)\b.*\bpraktijk/, woorden: ADRES, naam: true },
  { soort: 'tel', als: /\b(?:telefoonnummer|telefoon|tel|telnr|mobiel|mobiele|mobieltje|gsm|nummer|06|06-?nummer|bereiken|bereik)\b/, woorden: TEL, naam: true },
  { soort: 'wieis', als: /^wie is\b/, woorden: S('wie'), naam: true },
  { soort: 'wanneer', als: /^(?:wanneer|hoe laat|welke dag|op welke dag)\b/, woorden: S('wanneer hoe laat welke dag volgende eerstvolgende eerste gepland staat begint afspraak agenda komt'), titel: true }
];
const BEKEND = new Set();
[VUL, ADRES, TEL, MAIL].concat(Object.values(G_WOORD), VRAGEN.map((v) => v.woorden)).forEach((x) => x.forEach((w) => BEKEND.add(w)));
MAANDEN.concat(MKORT, DAGEN, DOEL, ['weekend', 'morgen', 'vanavond', 'vanmiddag', 'vanochtend']).forEach((w) => BEKEND.add(w));
const FEITSOORT = /\b(?:btw|btw-?nummer|btw-?id|kvk|kvk-?nummer|iban|rekeningnummer|agb|agb-?code|zorgmail|zorgmailadres|edi|edifact|lifeline|kenteken|kentekens|vektis|uzi|contractnummer|klantnummer)\b/;
const FEIT_WOORD = S('btw kvk iban agb code nummer id zorgmail zorgmailadres edi edifact lifeline adres kenteken kentekens rekeningnummer vektis uzi bv b.v maatschap btwnummer kvknummer telefoonnummer telefoon praktijk huisartsenpraktijk stichting');

// ── stamgegevens van een persoon (wv5382) ──
// WAAROM. David 30-12: "BSN en geboortedatum en naam, mail en mobiel nummer van de 3 praktijkhouders van groenhouten? Ivm aanvraag uzi passen" duurde minuten; "Dit soort
// basale stamgegevens moeten altijd in een vingerknip beschikbaar zijn." Dus: BSN, BIG of AGB van iemand, of meer gegevens tegelijk, van één of meer personen of van "de
// praktijkhouders van …". Dezelfde regel als hierboven: elk woord verklaard, en mist er bij iemand iets of spreken bronnen elkaar tegen, dan de gewone weg.
const VELD = { bsn: 'bsn', bsns: 'bsn', bsnnummer: 'bsn', bsnnummers: 'bsn', burgerservicenummer: 'bsn', burgerservicenummers: 'bsn', big: 'big', bignummer: 'big', bignummers: 'big', agb: 'agb', agbcode: 'agb', agbcodes: 'agb',
  geboortedatum: 'geb', geboortedata: 'geb', geboortedatums: 'geb', geboren: 'geb', naam: 'naam', namen: 'naam', voornaam: 'naam', voornamen: 'naam', achternaam: 'naam', achternamen: 'naam',
  mail: 'mail', email: 'mail', mailadres: 'mail', emailadres: 'mail', mailadressen: 'mail', emailadressen: 'mail', mobiel: 'mob', mobiele: 'mob', telefoon: 'tel', telefoonnummer: 'tel', telefoonnummers: 'tel', gsm: 'mob', '06': 'mob',
  adres: 'adres', adressen: 'adres', woonadres: 'adres', woonadressen: 'adres' };
const VELDNAAM = { naam: 'Naam', geb: 'Geboren', bsn: 'BSN', big: 'BIG', agb: 'AGB', mob: 'Mobiel', tel: 'Telefoon', mail: 'Mail', adres: 'Adres' }, VELDRIJ = Object.keys(VELDNAAM);
const STAMGROEP = S('praktijkhouders praktijkhouder maten'), STAMVUL = S('alle allemaal gegevens overzicht lijst lijstje rij rijtje volledige volledig hun'), TELW = { twee: 2, drie: 3, vier: 4, vijf: 5 };
// De reden erachter ("ivm aanvraag uzi passen") verandert de vraag niet; staat er een tweede zin, opdracht of voorwaarde in, dan blijft hij staan en valt de vraag af.
const REDEN = /[\s,.?!;:(]+(?:i\.?v\.?m\.?|in verband met|t\.?b\.?v\.?|ten behoeve van|vanwege)\s+([^?.!,;:()]{2,60})[.!?)\s]*$/i;
const REDEN_NIET = /\b(?:en|dan|maar|als|of|niet|geen|zonder|behalve|stuur|mail|zet|maak|vul|regel|bel|app|schrijf|check|controleer|kijk|wil|moet|moeten|kun|kan|graag|wat|wie|welke?)\b/i;
function stamOntleed(ruw) {
  if (ruw.length > 240 || /\n/.test(ruw)) return null;
  const re = REDEN.exec(ruw), t = norm(re && !REDEN_NIET.test(re[1]) ? ruw.slice(0, re.index) : ruw).replace(/[’`´]/g, "'").replace(/[?!.\s]+$/, '');
  if (/[?!.:]\s/.test(t) || OPDRACHT.test(t) || VERVOLG.test(t)) return null;
  const w = t.replace(/'s\b/g, ' ').replace(/\be-?mail/g, 'mail').replace(/\bmail adres/g, 'mailadres').replace(/[,&+/]/g, ' en ').replace(/[^\p{L}\p{N}']+/gu, ' ').trim().split(/\s+/);
  if (w.length > 34) return null;
  const velden = new Set(), namen = [], uit = { velden, namen, groep: false, praktijk: null, aantal: null, mijn: false }; let deel = [], vorig = '';
  const sluit = () => { if (deel.some((x) => !TUSSEN.has(x))) namen.push(deel); deel = []; };
  for (const x of w) {
    if (VELD[x]) { velden.add(VELD[x]); sluit(); }
    else if (/^(?:nummers?|codes?|registratie|registratienummers?)$/.test(x)) { if (!VELD[vorig] && !/^registratie/.test(vorig)) return null; }   // "nummer" alleen als het bij het woord ervoor hoort
    else if (x === 'en') sluit();
    else if (STAMGROEP.has(x)) { uit.groep = true; sluit(); }
    else if (PRAKTIJK[x]) { if (uit.praktijk && uit.praktijk !== PRAKTIJK[x]) return null; uit.praktijk = PRAKTIJK[x]; }
    else if (TELW[x] || /^[2-9]$/.test(x)) { if (uit.aantal) return null; uit.aantal = TELW[x] || Number(x); }
    else if (x === 'stamgegevens' || x === 'personalia') uit.alles = true;
    else if (x === 'mijn') uit.mijn = true;
    else if (TUSSEN.has(x)) { if (deel.length) deel.push(x); }   // vóór VUL: "van der Wiel" is een naam
    else if (!VUL.has(x) && !STAMVUL.has(x)) deel.push(x);
    vorig = x;
  }
  sluit(); if (velden.has('mob')) velden.delete('tel');   // "mobiel telefoonnummer" is één gegeven
  const nr = ['bsn', 'big', 'agb'].some((x) => velden.has(x));
  if (!nr && velden.size < 2 && !uit.alles) return null;
  if ([uit.groep, uit.mijn, namen.length > 0].filter(Boolean).length !== 1 || namen.length > 5) return null;
  if (uit.aantal && !uit.groep && uit.aantal !== namen.length) return null;
  if (uit.groep && !uit.praktijk) return null;
  return uit;
}

function maak(b) {
  const nuMs = () => (b.nu ? b.nu() : Date.now());
  const nee = (reden, soort) => ({ ok: false, reden: reden, soort: soort || null });
  const goed = (soort, tekst, bron, meer) => Object.assign({ ok: true, soort: soort, tekst: tekst + '\n\n*' + bron + '*', kaal: tekst, bron: bron, waarden: [] }, meer || {});

  async function vraag(tekst) {
    const ruw = String(tekst || '').replace(/^\s*\[AUTO\]\s*/i, '').trim();
    if (!ruw) return nee('leeg');
    const st = stamOntleed(ruw);
    if (st) { let r; try { r = await stam(st); } catch (e) { if (b.fout) b.fout('snel-feit stam', e); r = nee('bron: ' + String(e && e.message || e).slice(0, 80), 'stam'); } if (!r.door) return r; }
    if (ruw.length > MAX_TEKENS || /\n/.test(ruw)) return nee('lang');
    if (/[?.!].*\p{L}.*[?.!]?$/u.test(ruw.replace(/\b(?:b\.v|dr|mr|a\.u\.b|vd)\./gi, '').replace(/[?.!\s]+$/, ''))) { if (/[?!]\s+\p{L}|\.\s+\p{Lu}/u.test(ruw)) return nee('meer zinnen'); }
    const vandaag = dagVan(nuMs()), o = ontleed(ruw, vandaag);
    if (OPDRACHT.test(norm(ruw))) return nee('opdracht');   // vóór de spelling: "betaal" is geen tikfout van "betaald"
    if (VERVOLG.test(o.t)) return nee('vervolg');
    if (o.t.split(' ').length > MAX_WOORDEN) return nee('lang');
    if (o.dag && o.dag.fout) return nee('dag onduidelijk');
    if (FEITSOORT.test(o.t)) return feit(ruw, o);
    const heel = o.t, zonder = o.w.join(' ');
    for (const v of VRAGEN) {
      if (!v.als.test(zonder) && !v.als.test(heel)) continue;
      if (v.niet && v.niet.test(heel)) continue;
      const over = v.soort === 'nummervan' ? o.w.filter((x) => !/^[+\d-]+$/.test(x) && !VUL.has(x) && !v.woorden.has(x)) : o.w.filter((x) => !v.woorden.has(x) && !(VUL.has(x) && !(v.naam === 'ik' && x === 'ik')));
      const f = SOORT[v.soort];
      let r;
      try { r = await f({ over: over, deel: o.deel, dag: o.dag, vandaag: vandaag, t: heel, w: o.w, ruw: ruw, v: v }); } catch (e) { if (b.fout) b.fout('snel-feit ' + v.soort, e); return nee('bron: ' + String(e && e.message || e).slice(0, 80), v.soort); }
      if (r && r.door) continue;   // deze soort past toch niet: kijk verder
      return r;
    }
    return nee('geen soort');
  }

  // ── mensen ──
  // Namen in de vraag → mensen. Elk overgebleven woord moet in de naam zitten; "jans" mag ook zonder s.
  async function wie(over) {
    const l = await b.mensen();
    if (!l || !l.lijst.length) throw new Error('geen mensenlijst');
    const w = over.filter((x) => !TUSSEN.has(x));
    if (!w.length || w.length > 4) return { leeg: true, op: l.op };
    let z = M.zoek(l.lijst, w);
    if (!z.alle.length && w.some((x) => /[^s]s$/.test(x) && x.length > 3)) z = M.zoek(l.lijst, w.map((x) => x.replace(/s$/, '')));
    return Object.assign({ op: l.op, w: w }, z);
  }
  const wieRegel = (p) => '**' + p.naam + '**' + (p.oms ? ' (' + p.oms + ')' : '');
  const bronMens = (ps, op, veld) => { const s = new Set(); ps.forEach((p) => (veld ? p[veld] : []).forEach((x) => x.bron.forEach((y) => s.add(y)))); const l = Array.from(s); return 'Bron: ' + rij(l.map((x) => (x === 'Nmbrs' ? 'Nmbrs (stand ' + dagKort(op.nmbrs) + ')' : x === 'dossier' ? 'personeelsdossier' : x === 'stam' ? 'Stamgegevens personen' : 'je contacten'))) ; };
  async function gegeven(c, veld, soort, woord) {
    if (c.dag) return nee('dag bij gegeven', soort);
    const z = await wie(c.over);
    if (z.leeg || !z.alle.length) return nee('geen naam', soort);
    let kern = z.kern;
    if (!kern.length) { if (z.w.length < 2 && z.alle.length > 1) return nee('alleen oude namen', soort); kern = z.alle; }
    if (kern[0].rang === 2 && kern.length > 6) return nee('te veel namen', soort);
    if (z.kern.length === 0 && kern[0].rang === 3 && z.w.length < 2 && !(kern.length === 1 && kern[0].bronnen.has('nmbrs'))) return nee('alleen een oude naam', soort);
    const nuIn = kern.filter((p) => p.rang === 0);
    if (nuIn.some((p) => !p[veld].length)) return nee('collega zonder ' + woord, soort);   // nooit stil de naamgenoot geven
    const met = kern.filter((p) => p[veld].length);
    if (!met.length) return nee('geen ' + woord, soort);
    if (veld === 'adres') {   // een adres alleen uit Contacten kan oud zijn: het telt als de Brain niets anders zegt
      for (const p of met) if (p.adres.some((x) => x.bron[0] === 'Contacten')) { if (!b.adresTegen || await b.adresTegen(p)) return nee('adres niet zeker', soort); }
    }
    const waarde = (p) => { const l = p[veld].slice(0, veld === 'mail' ? 4 : 3).map((x) => x.w); return l.join(veld === 'adres' ? ' of ' : ' · '); };
    const rest = z.rest.filter((p) => p[veld].length && p.rang === 2), oud = z.rest.filter((p) => p[veld].length && p.rang === 3 && kern.indexOf(p) < 0);
    const zonderW = nuIn.length ? [] : kern.filter((p) => !p[veld].length);
    const r = [];
    if (met.length === 1) r.push(wieRegel(met[0]) + ': ' + waarde(met[0])); else met.forEach((p) => r.push('- ' + wieRegel(p) + ': ' + waarde(p)));
    if (zonderW.length) r.push('', 'Geen ' + woord + ' van ' + rij(zonderW.map((p) => p.naam)) + '.');
    if (z.w.length < 2 && rest.length + oud.length) {
      const toon = rest.concat(oud).slice(0, 4), meer = rest.length + oud.length - toon.length;
      r.push('', 'Ook in je contacten: ' + toon.map((p) => p.naam + (p.rang === 3 && p.oms ? ' (' + p.oms + ')' : '') + ' ' + waarde(p)).join('; ') + (meer > 0 ? '; en nog ' + meer : '') + '.');
    }
    return goed(soort, r.join('\n'), bronMens(met, z.op, veld), { waarden: met.flatMap((p) => p[veld].slice(0, 3).map((x) => ({ label: p.naam, waarde: x.w }))), mensen: met.length });
  }

  async function stam(q) {
    const l = await b.mensen(); if (!l || !l.lijst.length) throw new Error('geen mensenlijst');
    let ps = [];
    if (q.groep) { const g = 'praktijkhouders ' + norm(q.praktijk); ps = l.lijst.filter((p) => p.groep.indexOf(g) >= 0); if (!ps.length) return nee('groep onbekend', 'stam'); if (q.aantal && q.aantal !== ps.length) return nee('ander aantal', 'stam'); }
    const nrs = q.alles ? [] : ['bsn', 'big', 'agb'].filter((n) => q.velden.has(n));
    // "mobiel" is alleen een 06 of een buitenlands nummer, nooit het vaste nummer (Codex wv5382)
    const wrd = (p, v) => (v === 'mob' ? p.tel.filter((x) => /^(?:06|\+)/.test(x.w)) : p.nr[v] || p[v]), zonder = [];
    const heeft = (p, v) => (v === 'naam' ? true : v === 'geb' ? !!p.geb : wrd(p, v).length > 0), wil = q.alles ? VELDRIJ.filter((v) => v !== 'adres' && v !== 'mob') : VELDRIJ.filter((v) => q.velden.has(v));
    for (const n of q.mijn ? [['david', 'schaap']] : q.namen) {
      const z = await wie(n); if (z.leeg || !z.alle.length || !z.heel) return { door: true };   // geen bekend mens ("AGB van …"): misschien een praktijk of zaak
      let k = z.kern.length ? z.kern : z.alle; if (q.praktijk) k = k.filter((p) => p.dienst.some((d) => d.nu && d.praktijk === q.praktijk) || p.groep.some((g) => g.indexOf(norm(q.praktijk)) >= 0));
      if (k.length > 1 && k.some((p) => p.rang === 0 && !wil.every((v) => heeft(p, v)))) return nee('collega zonder gegeven', 'stam');   // nooit stil een naamgenoot geven
      const met = k.filter((p) => (nrs.length ? nrs : wil).every((v) => heeft(p, v))); if (!met.length || met.length > 4) return nee(met.length ? 'te veel namen' : 'gegeven ontbreekt', 'stam');
      k.filter((p) => met.indexOf(p) < 0).forEach((p) => zonder.push(p)); if (zonder.length > 3) return nee('te veel namen', 'stam');   // naamgenoten zonder het nummer worden genoemd, niet stil weggelaten (Codex wv5382)
      met.forEach((p) => { if (ps.indexOf(p) < 0) ps.push(p); });
    }
    if (!ps.length || ps.length > 8) return nee('geen personen', 'stam');
    const bron = new Set(), waarden = [], uit = [];
    for (const p of ps) {
      const r = [];
      for (const v of wil) {
        if (!heeft(p, v) && !(q.alles && !(p.nr[v] || {}).fout)) return nee('gegeven ontbreekt', 'stam');
        if (!heeft(p, v)) continue;
        if (p.nr[v] && (p.nr[v].length !== 1 || p.nr[v].fout)) return nee('nummer niet zeker', 'stam');   // twee bronnen met een ander nummer, of een nummer dat niet klopt
        if (v === 'adres' && p.adres.some((x) => x.bron[0] === 'Contacten') && (!b.adresTegen || await b.adresTegen(p))) return nee('adres niet zeker', 'stam');
        const x = v === 'naam' ? [p.voluit || p.naam] : v === 'geb' ? [dagKort(p.geb)] : wrd(p, v).slice(0, 3).map((y) => { y.bron.forEach((z) => bron.add(z)); return y.w; });
        if (v === 'naam' || v === 'geb') p.bronnen.forEach((z) => bron.add(z === 'nmbrs' ? 'Nmbrs' : z === 'contacten' ? 'Contacten' : z));
        waarden.push({ label: p.naam + ' ' + VELDNAAM[v], waarde: x[0] }); r.push([v, x.join(' · ')]);
      }
      uit.push(r.length === 1 ? (ps.length > 1 ? '- ' : '') + wieRegel(p) + ': ' + VELDNAAM[r[0][0]] + ' **' + r[0][1] + '**' : wieRegel(p) + '\n' + r.map((y) => '- ' + VELDNAAM[y[0]] + ': ' + y[1]).join('\n'));
    }
    if (zonder.length) uit.push((wil.length > 1 ? '' : '\n') + 'Niet bekend van ' + rij(zonder.map((p) => p.naam + (p.oms ? ' (' + p.oms + ')' : ''))) + '.');
    const s = ['stam', 'Nmbrs', 'dossier', 'Contacten'].filter((x) => bron.has(x)).map((x) => (x === 'stam' ? 'Stamgegevens personen' : x === 'Nmbrs' ? 'Nmbrs (stand ' + dagKort(l.op.nmbrs) + ')' : x === 'dossier' ? 'personeelsdossier' : 'je contacten'));
    return goed('stam', uit.join(wil.length > 1 ? '\n\n' : '\n'), 'Bron: ' + rij(s), { waarden, mensen: ps.length });
  }

  function praktijkAdres(c) {
    const welke = new Set(c.over.map((x) => PRAKTIJK[x]).filter(Boolean)), l = b.praktijken().filter((p) => !welke.size || welke.has(p.naam));
    if (!l.length) return nee('praktijk', 'adres');
    return goed('adres', l.map((p) => p.naam + ' zit ' + p.op + ' ' + p.adres).join('.\n') + '.', 'Bron: praktijkgegevens', { waarden: l.map((p) => ({ label: p.naam, waarde: p.adres })) });
  }

  const SOORT = {
    // wv5246 (David in de auto: "Wat is het adres van de praktijk?" → "geen woonadres"): het adres van de praktijken staat vast
    adres: (c) => (!c.dag && c.over.length && c.over.every((x) => PRAKTIJK[x] || TUSSEN.has(x) || PRAKTIJKWOORD.has(x)) && !/\bwoon/.test(c.t) && b.praktijken ? praktijkAdres(c) : gegeven(c, 'adres', 'adres', 'woonadres')),
    mail: (c) => (/\b(?:sturen|stuur|gestuurd|gemaild|van mij)\b/.test(c.t) || c.over.some((x) => PRAKTIJK[x]) ? nee('mail anders', 'mail') : gegeven(c, 'mail', 'mail', 'mailadres')),
    tel: (c) => (c.over.length && c.over.every((x) => PRAKTIJK[x] || x === 'praktijk') ? feit(c.ruw, { w: c.w, t: c.t }) : gegeven(c, 'tel', 'tel', 'telefoonnummer')),
    nummervan: async (c) => {
      if (c.over.length) return nee('woord over', 'nummervan');
      const k = M.tel9((/\+?\d[\d \-]{7,}\d/.exec(c.ruw) || [''])[0]); if (!k) return nee('geen nummer', 'nummervan');
      const l = await b.mensen(), ps = l.lijst.filter((p) => p.tel.some((x) => x.k === k));
      if (!ps.length) return nee('nummer onbekend', 'nummervan');
      return goed('nummervan', 'Dat is het nummer van ' + rij(ps.slice(0, 4).map(wieRegel)) + '.', bronMens(ps, l.op, 'tel'));
    },
    jarig: async (c) => {
      if (c.dag) return nee('dag', 'jarig');
      const z = await wie(c.over); if (z.leeg || !z.kern.length) return nee('geen naam', 'jarig');
      if (z.kern.some((p) => p.rang === 0 && !p.geb) || (z.kern[0].rang === 2 && z.kern.length > 1)) return nee('geen geboortedatum', 'jarig');
      const met = z.kern.filter((p) => p.geb); if (!met.length) return nee('geen geboortedatum', 'jarig');
      const regel = (p) => {
        const md = p.geb.slice(5), dit = Number(c.vandaag.slice(0, 4)) - Number(p.geb.slice(0, 4)) - (c.vandaag.slice(5) < md ? 1 : 0);
        const jaar = Number(c.vandaag.slice(0, 4)) + (c.vandaag.slice(5) <= md ? 0 : 1), eerst = iso(jaar, md.slice(0, 2), md.slice(3)) || iso(jaar, 3, 1);
        return wieRegel(p) + ' is ' + dit + ' (geboren ' + dagKort(p.geb) + ')' + (c.vandaag.slice(5) === md ? ' en vandaag jarig.' : ' en is jarig op ' + dagToon(eerst, c.vandaag) + '.');
      };
      return goed('jarig', met.length === 1 ? regel(met[0]) : met.map((p) => '- ' + regel(p)).join('\n'), 'Bron: ' + (met.some((p) => p.bronnen.has('nmbrs')) ? 'Nmbrs (stand ' + dagKort(z.op.nmbrs) + ')' : 'je contacten'));
    },
    uren: async (c) => mensNu(c, 'uren', (p, d) => { const r = d.rooster.find((x) => x.van <= c.vandaag); return r && r.uren != null ? wieRegel(p) + ' werkt **' + getal(r.uren) + ' uur per week**' + dagenZin(r) + ', sinds ' + dagKort(r.van) + '.' : null; }),
    dagen: async (c) => {
      const z = await wie(c.over), nul = z.leeg ? [] : z.kern.filter((p) => p.rang === 0); if (nul.length !== 1) return nee('geen of meer medewerkers', 'dagen');
      const p = nul[0], d = p.dienst.find((x) => x.nu && x.rooster && x.rooster.length), r = d && d.rooster.find((x) => x.van <= c.vandaag);
      if (!c.dag) { const zin = r && dagenZin(r).replace(/^ \(|\)$/g, ''); return zin ? goed('dagen', wieRegel(p) + ' werkt vast ' + zin + (r.uren != null ? ', ' + getal(r.uren) + ' uur per week' : '') + '.', 'Bron: Nmbrs, vast rooster sinds ' + dagKort(r.van)) : nee('geen vast rooster', 'dagen'); }
      const n = Math.round((Date.parse(c.dag.tot) - Date.parse(c.dag.van)) / 86400000) + 1; if (n > 14 || !p.team) return nee('periode', 'dagen');
      if (!(await enigeVoornaam(p))) return nee('twee collega\'s met die voornaam', 'dagen');
      const t = await b.team(c.dag.van, n), v = norm(p.naam).split(' ')[0]; if (!t) return nee('geen rooster', 'dagen');
      if (t.dagen.some((x) => x.zeker !== true && !dicht(x.datum, x, t))) return nee('rooster niet zeker', 'dagen');
      const l = t.dagen.filter((x) => x.zeker === true).map((x) => ({ d: x.datum, m: x.groepen.flatMap((g) => g.mensen).find((m) => norm(m.naam).split(' ')[0] === v) })).filter((x) => x.m);
      return goed('dagen', l.length ? wieRegel(p) + ' werkt ' + rij(l.map((x) => dagToon(x.d, c.vandaag) + (x.m.dagdeel ? ' (' + x.m.dagdeel + ')' : ''))) + '.' : wieRegel(p) + ' staat dan niet op het rooster.', 'Bron: rooster Tolgaarde');
    },
    sinds: async (c) => mensNu(c, 'sinds', (p, d) => (d.begin ? wieRegel(p) + (d.begin > c.vandaag ? ' begint op **' : ' is in dienst sinds **') + dagKort(d.begin) + '**' + (d.dienstjaren && d.dienstjaren < d.begin ? ' (dienstjaren tellen vanaf ' + dagKort(d.dienstjaren) + ')' : '') + '.' : null)),
    wieis: async (c) => {
      const z = await wie(c.over); if (z.leeg || !z.kern.length || z.kern.some((p) => p.rang !== 0 || !p.dienst.some((d) => d.nu && d.functie))) return nee('niet van de praktijk', 'wieis');
      return goed('wieis', z.kern.map((p) => { const d = p.dienst.find((x) => x.nu); return (z.kern.length > 1 ? '- ' : '') + '**' + p.naam + '** is ' + d.functie + ' bij ' + d.praktijk + (d.begin ? (d.begin > c.vandaag ? ', begint ' : ', in dienst sinds ') + dagKort(d.begin) : '') + '.'; }).join('\n'), 'Bron: Nmbrs (stand ' + dagKort(z.op.nmbrs) + ')');
    },
    // Paspoort, ID-kaart en rijbewijs van het gezin: de tabel in het Documentenregister ("| Paspoort **Naam** | **NR** | datum | …").
    document: async (c) => {
      if (c.dag) return nee('dag', 'document');
      const t = await b.documenten(), w = c.over.filter((x) => !TUSSEN.has(x)); if (!t || !w.length || w.length > 6) return nee('geen naam', 'document');
      const alle = []; t.split('\n').forEach((r) => { const m = /^\|\s*(paspoort|id-kaart|rijbewijs)\s+\*\*([^*|]+)\*\*\s*\|\s*([^|]*)\|\s*([^|]*)\|/i.exec(r); if (m) { const nr = /\*\*([A-Z0-9]{6,12})\*\*/.exec(m[3]), d = /\b(\d{4}-\d{2}-\d{2})\b/.exec(m[4]); alle.push({ soort: m[1].toLowerCase(), naam: m[2].trim(), nr: nr ? nr[1] : null, tot: d && !/aanname/i.test(m[4]) ? d[1] : null }); } });
      if ([/rijbewijs/, /paspoort/, /\bid\b|id-?kaart|idnummer|identiteit/].filter((x) => x.test(c.t)).length !== 1) return nee('meer soorten', 'document');
      const wil = /rijbewijs/.test(c.t) ? 'rijbewijs' : /paspoort/.test(c.t) ? 'paspoort' : 'id-kaart', uit = [];
      const groepen = w.length > 1 && alle.some((x) => w.every((q) => M.woorden(x.naam).indexOf(q) >= 0)) ? [w] : w.map((x) => [x]);
      for (const g of groepen) {
        const van = alle.filter((x) => g.every((q) => M.woorden(x.naam).indexOf(q) >= 0)), n = new Set(van.map((x) => x.naam)); if (n.size !== 1) return nee('naam niet in het register', 'document');
        const x = van.find((y) => y.soort === wil && y.nr), pas = van.find((y) => y.soort === 'paspoort' && y.nr);
        if (x) uit.push('**' + x.naam + '**, ' + x.soort + ': **' + x.nr + '**' + (x.tot ? ', geldig tot ' + dagKort(x.tot) : '')); else if (wil === 'id-kaart' && pas) uit.push('Van **' + pas.naam + '** heb ik geen ID-kaartnummer, wel het paspoort: **' + pas.nr + '**' + (pas.tot ? ', geldig tot ' + dagKort(pas.tot) : '')); else return nee('geen nummer', 'document');
      }
      return goed('document', uit.length === 1 ? uit[0] + '.' : uit.map((x) => '- ' + x).join('\n'), 'Bron: Documentenregister');
    },
    // ── praktijk ──
    werkers: async (c) => {
      let groep = null, praktijk = 'Tolgaarde';
      const over = c.over.filter((x) => { const g = Object.keys(G_WOORD).find((k) => G_WOORD[k].has(x)); if (g) { groep = g; return false; } if (PRAKTIJK[x]) { praktijk = PRAKTIJK[x]; return false; } return true; });
      if (over.length) return { door: true };
      if (/\bniet\b/.test(c.t)) return nee('niet', 'werkers');
      if (c.deel === 'avond' || (c.deel && praktijk === 'Groenhouten')) return nee('dagdeel', 'werkers');
      if (c.dag && c.dag.van !== c.dag.tot) return nee('periode', 'werkers');
      if (!c.dag && !/\b(?:nu|werkt|werken|rooster|bezetting)\b/.test(c.t)) return { door: true };   // "wie is Jan" is geen roostervraag
      const dag = c.dag ? c.dag.van : c.vandaag;
      if (praktijk === 'Groenhouten') return groenhouten(dag, groep, c.vandaag);
      const t = await b.team(dag, 1), d = t && t.dagen && t.dagen[0]; if (!d) return nee('geen rooster', 'werkers');
      const kop = hoofd(dagToon(dag, c.vandaag)) + (c.deel ? ' (' + c.deel + ')' : ''), bron = 'Bron: rooster Tolgaarde uit Aurore, artsenrooster en Promedico (stand ' + dagKort(dagVan(Date.parse(d.gezien_op || nuMs()))) + '); een ziekmelding van vandaag kan ontbreken';
      if (d.zeker !== true) return dicht(dag, d, t) ? goed('werkers', kop + ' is Tolgaarde dicht; er staat niemand op het rooster.', bron) : nee('rooster niet zeker', 'werkers');
      const G = { assistent: ['Assistentes'], huisarts: ['Huisartsen'], poh: ['POH', 'PA i.o.'] };
      // gevraagd dagdeel: wie de hele dag of juist dat deel werkt
      const gs = d.groepen.filter((g) => !groep || G[groep].indexOf(g.groep) >= 0).map((g) => ({ groep: g.groep, mensen: g.mensen.filter((m) => !c.deel || !m.dagdeel || m.dagdeel === c.deel) })).filter((g) => g.mensen.length), naam = (m) => m.naam + (m.dagdeel ? ' (' + m.dagdeel + ')' : '');
      if (!gs.length) return goed('werkers', kop + ' staat er in die groep niemand op het rooster.', bron);
      const n = gs.reduce((a, g) => a + g.mensen.length, 0), tel = /^hoeveel/.test(c.t) ? n + ': ' : '';
      if (groep) return goed('werkers', kop + ' op Tolgaarde: ' + tel + rij(gs.flatMap((g) => g.mensen.map(naam))) + '.', bron);
      return goed('werkers', kop + ' op Tolgaarde:\n' + gs.map((g) => '- **' + g.groep + '**: ' + g.mensen.map(naam).join(', ')).join('\n'), bron);
    },
    werktnaam: async (c) => {
      if (!c.dag || c.dag.van !== c.dag.tot) return { door: true };
      const ik = c.w.indexOf('ik') >= 0, over = c.over.filter((x) => x !== 'ik'); if (/^heb\b/.test(c.t) && !/\b(?:vrij|verlof|vakantie)\b/.test(c.t)) return { door: true };
      if (c.deel) return nee('dagdeel', 'werktnaam');
      if (ik ? over.length : !over.length) return nee('woord over', 'werktnaam');
      const t = await b.team(c.dag.van, 1), d = t && t.dagen && t.dagen[0]; if (!d) return nee('geen rooster', 'werktnaam');
      const dag = dagToon(c.dag.van, c.vandaag), bron = 'Bron: rooster Tolgaarde (stand ' + dagKort(dagVan(Date.parse(d.gezien_op || nuMs()))) + '); een ziekmelding van vandaag kan ontbreken';
      let mens = null, gh = [];
      if (ik) mens = { naam: 'David', team: 'david' };
      else {
        const z = await wie(over); if (z.leeg || !z.kern.length || z.kern[0].rang !== 0) return nee('geen collega', 'werktnaam');
        const nul = z.kern.filter((p) => p.rang === 0), tg = nul.filter((p) => p.team && p.dienst.some((x) => x.nu && x.praktijk === 'Tolgaarde')); gh = nul.filter((p) => tg.indexOf(p) < 0);
        if (tg.length > 1) return nee('meer namen', 'werktnaam');
        if (!tg.length) return gh.length === 1 ? vastRooster(gh[0], c) : nee('meer namen', 'werktnaam');
        mens = tg[0];
      }
      if (!ik && !(await enigeVoornaam(mens))) return nee('twee collega\'s met die voornaam', 'werktnaam');
      if (d.zeker !== true) return dicht(c.dag.van, d, t) ? goed('werktnaam', hoofd(dag) + ' is Tolgaarde dicht.', bron) : nee('rooster niet zeker', 'werktnaam');
      const voor = ik ? 'david' : norm(mens.naam).split(' ')[0];
      const m = d.groepen.flatMap((g) => g.mensen).filter((x) => norm(x.naam).split(' ')[0] === voor);
      const af = ((t.afwezig || []).find((x) => x.datum === c.dag.van) || { mensen: [] }).mensen.find((x) => norm(x.naam).split(' ')[0] === voor);
      if (/\b(?:vrij|verlof|vakantie|weg|afwezig)\b/.test(c.t)) {
        const n = ik ? 'jij' : '**' + mens.naam + '**';
        if (af && !m.length) return goed('werktnaam', 'Ja, ' + n + ' ' + (af.zin || 'heeft verlof in Aurore') + ' (' + dag + ').', bron);
        if (af) return nee('deels vrij', 'werktnaam');
        return m.length ? goed('werktnaam', 'Nee, ' + n + ' werkt ' + dag + (m[0].dagdeel ? ', alleen de ' + m[0].dagdeel : '') + '.', bron) : goed('werktnaam', (ik ? 'Jij staat ' : n + ' staat ') + dag + ' niet op het rooster van Tolgaarde; een vaste vrije dag, geen verlof.', bron);
      }
      const wieT = ik ? 'jij' : '**' + mens.naam + '**', extra = gh.length ? '\nVan ' + rij(gh.map((p) => p.naam + (p.oms ? ' (' + p.oms + ')' : ''))) + ' heb ik hier geen dagrooster.' : '';
      if (m.length) return goed('werktnaam', 'Ja, ' + wieT + (ik ? ' werkt ' : ' werkt ') + dag + (m[0].dagdeel ? ', alleen de ' + m[0].dagdeel : '') + ' op Tolgaarde.' + extra, bron);
      return goed('werktnaam', 'Nee, ' + wieT + ' staat ' + dag + ' niet op het rooster van Tolgaarde' + (af ? '; ' + mens.naam.split(' ')[0] + ' ' + af.zin : '') + '.' + extra, bron);
    },
    vrij: async (c) => {
      const over = c.over.filter((x) => !PRAKTIJK[x]); if (over.length || c.w.some((x) => PRAKTIJK[x] === 'Groenhouten')) return nee('woord over', 'vrij');
      if (/\bniet\b/.test(c.t) && !/\b(?:werkt|werken) (?:er )?niet\b/.test(c.t)) return nee('ontkenning', 'vrij');
      if (/\bziek\b/.test(c.t) || c.deel) return nee('ziek of dagdeel', 'vrij');   // ziekte staat niet in het rooster
      if (c.dag && c.dag.van !== c.dag.tot) {
        const n = Math.round((Date.parse(c.dag.tot) - Date.parse(c.dag.van)) / 86400000) + 1; if (n > 14) return nee('periode', 'vrij');
        const t = await b.team(c.dag.van, n); if (!t || t.dagen.some((x) => x.zeker !== true && !dicht(x.datum, x, t))) return nee('rooster niet zeker', 'vrij');
        const per = new Map(); (t.afwezig || []).filter((x) => [0, 6].indexOf(wdag(x.datum)) < 0 && !x.feest).forEach((x) => x.mensen.forEach((m) => { const e = per.get(m.naam) || []; e.push(DKORT[wdag(x.datum)] + ' ' + Number(x.datum.slice(8)) + '-' + Number(x.datum.slice(5, 7))); per.set(m.naam, e); }));
        const kop = 'Van ' + dagToon(c.dag.van, c.vandaag) + ' t/m ' + dagToon(c.dag.tot, c.vandaag);
        return goed('vrij', per.size ? kop + ' zijn er op Tolgaarde niet, terwijl ze wel op het rooster staan:\n' + Array.from(per).map((x) => '- **' + x[0] + '**: ' + x[1].join(', ')).join('\n') : kop + ' is er op Tolgaarde niemand met verlof of afwezig.', 'Bron: rooster Tolgaarde uit Aurore, artsenrooster en Promedico');
      }
      const dag = c.dag ? c.dag.van : c.vandaag, t = await b.team(dag, 1), d = t && t.dagen && t.dagen[0], a = t && (t.afwezig || []).find((x) => x.datum === dag);
      if (!d) return nee('geen rooster', 'vrij');
      const bron = 'Bron: rooster Tolgaarde uit Aurore, artsenrooster en Promedico (stand ' + dagKort(dagVan(Date.parse(d.gezien_op || nuMs()))) + '); wie een vaste vrije dag heeft staat er niet bij';
      if (d.zeker !== true || !a) return dicht(dag, d, t) ? goed('vrij', hoofd(dagToon(dag, c.vandaag)) + ' is Tolgaarde dicht.', bron) : nee('rooster niet zeker', 'vrij');
      if (!a.mensen.length) return goed('vrij', hoofd(dagToon(dag, c.vandaag)) + ' is er op Tolgaarde niemand met verlof of afwezig die eigenlijk zou werken.', bron);
      return goed('vrij', hoofd(dagToon(dag, c.vandaag)) + ' zijn er op Tolgaarde niet:\n' + a.mensen.map((m) => '- **' + m.naam + '** ' + (m.zin || (m.stand === 'aangevraagd' ? 'heeft verlof aangevraagd' : 'heeft verlof in Aurore'))).join('\n'), bron);
    },
    verlof: async (c) => {
      if (c.dag) return nee('dag', 'verlof');
      const z = await wie(c.over.filter((x) => x !== 'uur')); if (z.leeg || !z.kern.length || z.kern.filter((p) => p.rang === 0).length !== 1 || !z.kern[0].team) return nee('geen medewerker van Tolgaarde', 'verlof');
      const r = await b.verlof(z.kern[0].naam); if (!r || r.ok !== true || !r.stand || (r.punten || []).length) return nee('verlof niet zeker', 'verlof');
      const s = r.stand; if (typeof s.over !== 'number') return nee('geen saldo', 'verlof');
      return goed('verlof', '**' + r.medewerker + '** heeft voor ' + r.jaar + ' nog **' + getal(s.over) + ' uur** vakantie vrij te plannen' + (s.gepland ? ' (' + getal(s.gepland) + ' uur is al ingepland)' : '') + (s.plb ? ', plus ' + getal(s.plb) + ' uur PLB' : '') + (r.uren_per_week ? '; een werkweek is ' + getal(r.uren_per_week) + ' uur' : '') + '.' + ((r.verzoeken || []).length ? ' Er ' + (r.verzoeken.length === 1 ? 'staat nog een verzoek' : 'staan nog ' + r.verzoeken.length + ' verzoeken') + ' open.' : ''),
        'Bron: OVIS Verlof, uit Aurore (stand ' + dagKort(dagVan(Date.parse(r.nmbrs_op))) + ')' + (r.link ? ' · ' + r.link : ''));
    },
    dienst: async (c) => {
      if (c.over.length) return nee('woord over', 'dienst');
      if (c.dag && c.dag.van < c.vandaag) return nee('verleden', 'dienst');
      if (c.deel && c.deel !== 'avond') return nee('dagdeel', 'dienst');
      const tot = c.dag ? c.dag.tot : plus(c.vandaag, 120);
      const l = await b.diensten(); if (!l || !Array.isArray(l.lijst)) return nee('diensten niet te lezen', 'dienst');
      const soort = /\bnacht/.test(c.t) ? 'nacht' : /\bavond/.test(c.t) ? 'avond' : /weekenddienst/.test(c.t) ? 'weekend' : null, nu = nuMs();
      if (l.tot && tot > l.tot) return nee('te ver vooruit', 'dienst');
      let d = l.lijst.filter((x) => x.b > nu && dagVan(x.a) <= tot && (!c.dag || dagVan(x.b) >= c.dag.van));   // overlap: de nacht van gisteren op vandaag telt ook
      if (c.deel) d = d.filter((x) => dagVan(x.a) === c.dag.van && Number(klokVan(x.a).slice(0, 2)) >= 16);
      if (soort === 'nacht') d = d.filter((x) => x.nacht); if (soort === 'avond') d = d.filter((x) => !x.nacht && Number(klokVan(x.a).slice(0, 2)) >= 16); if (soort === 'weekend') d = d.filter((x) => [0, 5, 6].indexOf(wdag(dagVan(x.a))) >= 0);
      const bron = 'Bron: WaarneemApp-agenda (gelezen ' + dagKort(dagVan(l.op)) + ' ' + klokVan(l.op) + '); een net geruilde dienst kan nog ontbreken', w = soort === 'nacht' ? 'nachtdienst' : soort === 'avond' ? 'avonddienst' : soort === 'weekend' ? 'weekenddienst' : 'dienst op de post';
      const waar = c.dag ? (c.dag.soort === 'maand' ? 'in ' + MAANDEN[Number(c.dag.van.slice(5, 7)) - 1] : c.dag.van === c.dag.tot ? dagToon(c.dag.van, c.vandaag) : 'van ' + dagToon(c.dag.van, c.vandaag) + ' t/m ' + dagToon(c.dag.tot, c.vandaag)) : 'tot en met ' + dagToon(tot, c.vandaag);
      if (!d.length) return goed('dienst', 'Er staat ' + waar + ' geen ' + w + ' voor je in de WaarneemApp.', bron);
      const regel = (x, i) => (i === 0 ? hoofd : (y) => y)(dagToon(dagVan(x.a), c.vandaag)) + ' van ' + klokVan(x.a) + ' tot ' + (dagVan(x.b) !== dagVan(x.a) ? DAGEN[wdag(dagVan(x.b))] + ' ' : '') + klokVan(x.b) + (x.nacht ? ' (nacht)' : '') + (i === 0 && x.plek ? ', ' + x.plek : '');
      if (/\bwanneer\b|volgende/.test(c.t) && !c.dag) return goed('dienst', 'Je volgende ' + w + ': **' + regel(d[0]) + (d[0].plek ? '**, ' + d[0].plek : '**') + '.' + (d.length > 1 ? '\nDaarna: ' + d.slice(1, 4).map((x) => regel(x)).join('; ') + '.' : ''), bron);
      return goed('dienst', (/^(?:heb|staat|staan|zijn|is|moet)/.test(c.t) ? 'Ja: ' : '') + (d.length === 1 ? regel(d[0], 0) + '.' : '\n' + d.slice(0, 12).map((x) => '- ' + regel(x)).join('\n') + (d.length > 12 ? '\n- en nog ' + (d.length - 12) : '')), bron);
    },
    // ── agenda ──
    agendadag: async (c) => {
      if (c.over.length) return /\bsaldo|rekening\b/.test(c.t) || /^wat staat er op/.test(c.t) || /^hoeveel/.test(c.t) ? { door: true } : nee('woord over', 'agendadag');
      if (!c.dag) return /\bop\b/.test(c.t) ? { door: true } : nee('geen dag', 'agendadag');
      if (c.dag.tot > plus(c.dag.van, 7) || c.dag.van < c.vandaag) return nee('periode', 'agendadag');
      const a = await b.agenda(c.dag.van, c.dag.tot), l = await b.diensten(); if (!a || !l || !l.lijst || (l.tot && c.dag.tot > l.tot)) return nee('agenda niet te lezen', 'agendadag');
      const r = afspraken(a, c.dag.van, c.dag.tot), di = l.lijst.filter((x) => dagVan(x.a) <= c.dag.tot && dagVan(x.b) >= c.dag.van);
      di.forEach((x) => r.push({ dag: dagVan(x.a) < c.dag.van ? c.dag.van : dagVan(x.a), t: dagVan(x.a) < c.dag.van ? '00:00' : klokVan(x.a), titel: (x.nacht ? 'Nachtdienst' : 'Dienst') + ' op de huisartsenpost', eind: klokVan(x.b), wie: 'david', soort: 'afspraak' }));
      r.sort((x, y) => (x.dag + x.t < y.dag + y.t ? -1 : 1));
      const af = r.filter((x) => x.soort !== 'deadline' && x.wie !== 'info'), info = r.filter((x) => x.soort !== 'deadline' && x.wie === 'info'), dl = r.filter((x) => x.soort === 'deadline' && x.wie !== 'info'), een = c.dag.van === c.dag.tot;
      const kop = een ? hoofd(dagToon(c.dag.van, c.vandaag)) : 'Van ' + dagToon(c.dag.van, c.vandaag) + ' t/m ' + dagToon(c.dag.tot, c.vandaag), bron = 'Bron: je agenda\'s en de WaarneemApp';
      const regel = (x) => '- ' + (een ? '' : DKORT[wdag(x.dag)] + ' ') + (x.t ? x.t + (x.eind ? '–' + x.eind : '') + ' ' : '') + x.titel + (x.loopt || '') + (x.wie === 'gezin' ? ' (gezin)' : '');
      const uit = [af.length ? kop + ':\n' + af.map(regel).join('\n') : kop + ' staat er niets in je agenda.'];
      if (info.length) uit.push('Ter info: ' + info.map((x) => (x.t ? x.t + ' ' : '') + x.titel).join('; ') + '.');
      if (dl.length) uit.push('Uiterlijk dan: ' + dl.map((x) => x.titel).join('; ') + '.');
      return goed('agendadag', uit.join('\n\n'), bron);
    },
    wanneer: async (c) => {
      if (c.dag) return nee('dag', 'wanneer');
      const w = c.over.filter((x) => !TUSSEN.has(x) && x.length > 1); if (!w.length || w.length > 4 || (w.length === 1 && w[0].length < 4)) return nee('te vaag', 'wanneer');
      const a = await b.agenda(c.vandaag, plus(c.vandaag, 200)); if (!a) return nee('agenda niet te lezen', 'wanneer');
      const nu = klokVan(nuMs()), l = afspraken(a, c.vandaag, plus(c.vandaag, 200)).filter((x) => { const ww = M.woorden(x.titel.slice(0, 90)); return !(x.dag === c.vandaag && (x.eind || x.t) && (x.eind || x.t) < nu) && w.every((q) => ww.some((y) => (q.length < 4 ? y === q : y.indexOf(q) === 0))); });
      if (!l.length) return nee('niet in agenda', 'wanneer');
      const titels = new Map(); l.forEach((x) => { const k = x.dag + ' ' + x.t, al = titels.get(k); if (!al) titels.set(k, Object.assign({}, x)); else if (norm(al.titel).indexOf(norm(x.titel)) < 0) al.titel += ' / ' + x.titel; });   // zelfde moment = één regel met beide titels (dezelfde afspraak staat vaak in twee agenda's)
      const u = Array.from(titels.values()), eerst = u[0], versch = new Set(u.map((x) => norm(x.titel)));
      if (versch.size > 3) return nee('te veel afspraken', 'wanneer');
      const regel = (x) => '**' + dagToon(x.dag, c.vandaag) + (x.t ? ' om ' + x.t : '') + '** — ' + x.titel + (x.plek ? ', ' + x.plek : '') + (x.soort === 'deadline' ? ' (deadline)' : '');
      return goed('wanneer', hoofd(regel(eerst).replace(/^\*\*(\p{L})/u, (m, y) => '**' + y.toUpperCase())) + (u.length > 1 ? '\nDaarna: ' + u.slice(1, 4).map((x) => dagToon(x.dag, c.vandaag) + (x.t ? ' ' + x.t : '') + (norm(x.titel) === norm(eerst.titel) ? '' : ' (' + x.titel + ')')).join('; ') + '.' : ''), 'Bron: je agenda\'s');
    },
    // ── pakjes, facturen, bank ──
    pakjes: async (c) => {
      const l = await b.pakjes(); if (!l) return nee('pakjes niet te lezen', 'pakjes');
      if (c.dag) return nee('dag', 'pakjes');
      const w = c.over.filter((x) => !TUSSEN.has(x)), alle = l.lopend.concat(l.aandacht || []), hooi = (x) => norm([x.winkel, x.omschrijving, x.onderwerp, x.vervoerder].filter(Boolean).join(' '));
      const naam = (x) => '**' + String(x.winkel || x.omschrijving || x.vervoerder || 'onbekend').replace(/^'|'$/g, '') + '**' + (x.omschrijving && x.winkel ? ' (' + String(x.omschrijving).replace(/[,\s]+$/, '').slice(0, 60) + ')' : '');
      const stand = (x) => (x.stand === 'bezorgd' ? 'bezorgd op ' + dagToon(dagVan(Date.parse(x.bezorgd_op)), c.vandaag) : (x.stand || 'onderweg') + (x.verwacht_dag ? ', verwacht ' + dagToon(x.verwacht_dag, c.vandaag) : x.vervoerder ? ', ' + String(x.vervoerder).replace(/^Nog geen/, 'nog geen') : ''));
      const bron = 'Bron: Pakjes (uit je mail en de bezorgers)';
      if (w.length) {
        const pool = alle.concat(l.eerder || []).filter((x) => w.every((q) => hooi(x).indexOf(q) >= 0)).sort((x, y) => (x.eerste < y.eerste ? 1 : -1)); if (!pool.length) return nee('winkel onbekend', 'pakjes');
        const open = pool.filter((x) => x.stand !== 'bezorgd'), toon = (open.length ? open : pool).slice(0, 3);
        return goed('pakjes', toon.map((x) => (toon.length > 1 ? '- ' : '') + naam(x) + ': ' + stand(x) + '.').join('\n'), bron);
      }
      const open = alle.filter((x) => x.stand !== 'bezorgd');
      return goed('pakjes', open.length ? (open.length === 1 ? 'Eén pakje nog niet bezorgd: ' : 'Nog niet bezorgd:\n') + open.slice(0, 8).map((x) => (open.length > 1 ? '- ' : '') + naam(x) + ': ' + stand(x)).join('\n') + (open.length === 1 ? '.' : '') : 'Er is geen pakje meer onderweg.', bron);
    },
    factuur: async (c) => {
      if (c.dag) return nee('dag', 'factuur');
      const w = c.over.filter((x) => !TUSSEN.has(x) && !/^(?:b\.?v|n\.?v)$/.test(x)); if (!w.length || w.length > 4) return nee('welke factuur', 'factuur');
      const l = await b.facturen(w); if (!l || !l.length || l.length > 3) return nee(l && l.length ? 'te veel facturen' : 'factuur onbekend', 'factuur');
      const r = l.map((f) => (l.length > 1 ? '- ' : '') + 'Factuur ' + (f.nummer || 'zonder nummer') + ' van **' + f.naam + '**' + (f.bedrag != null ? ' (' + eur(f.bedrag) + (f.datum ? ', ' + dagKort(f.datum) : '') + ')' : f.datum ? ' (' + dagKort(f.datum) + ')' : '') + ': ' + f.stand + '.');
      return goed('factuur', r.join('\n'), 'Bron: Facturen' + (l[0].bank_tot ? ', bank gelezen t/m ' + dagKort(l[0].bank_tot) : ''));
    },
    saldo: async (c) => {
      if (c.dag) return nee('dag', 'saldo');
      const w = c.over.filter((x) => !TUSSEN.has(x)).concat(/spaarrekening/.test(c.t) ? ['spaar'] : []); if (!w.length || w.length > 4) return nee('welke rekening', 'saldo');
      const l = await b.saldi(); if (!l) return nee('bank niet te lezen', 'saldo');
      const h = l.filter((x) => w.every((q) => M.woorden(x.naam + ' ' + (x.eind || '')).some((y) => y.indexOf(q) === 0 || (q.length > 4 && y.indexOf(q) >= 0)))); if (!h.length || h.length > 4) return nee('rekening onbekend', 'saldo');
      if (h.some((x) => typeof x.saldo !== 'number' || nuMs() - Date.parse(x.op) > 20 * 3600000)) return nee('saldo te oud', 'saldo');
      const regel = (x) => '**' + x.naam + '** (…' + x.eind + '): **' + eur(x.saldo) + '**' + (x.extern ? ', dat is niet jouw geld' : '');
      return goed('saldo', h.length === 1 ? regel(h[0]) + '.' : h.map((x) => '- ' + regel(x)).join('\n'), 'Bron: bank, stand ' + dagKort(dagVan(Date.parse(h[0].op))) + ' ' + klokVan(Date.parse(h[0].op)));
    }
  };
  // Het rooster kent alleen voornamen: heten twee teamleden hetzelfde, dan is het antwoord niet zeker.
  async function enigeVoornaam(p) { const l = await b.mensen(), v = norm(p.naam).split(' ')[0]; return l.lijst.filter((x) => x.team && norm(x.naam).split(' ')[0] === v).length === 1; }
  const dagenZin = (r) => { if (!Array.isArray(r.dagen1)) return ''; const f = (d) => d.map((u, i) => (u > 0 ? ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'][i] : null)).filter(Boolean), a = f(r.dagen1), x = f(r.dagen2 || r.dagen1); return !a.length ? '' : a.join() === x.join() ? ' (' + a.join(', ') + ')' : ' (om de week ' + a.join(', ') + ' en ' + x.join(', ') + ')'; };
  const dicht = (dag, d, t) => { const a = (t.afwezig || []).find((x) => x.datum === dag); return [0, 6].indexOf(wdag(dag)) >= 0 || !!(a && a.feest); };
  async function mensNu(c, soort, zin) {
    if (c.dag) return nee('dag', soort);
    const z = await wie(c.over); const nul = z.leeg ? [] : z.kern.filter((p) => p.rang === 0); if (!nul.length) return nee('geen medewerker', soort);
    const r = nul.map((p) => { const d = p.dienst.find((x) => x.nu && x.begin); return d ? zin(p, d) : null; }); if (r.some((x) => !x)) return nee('gegeven ontbreekt', soort);
    return goed(soort, r.length === 1 ? r[0] : r.map((x) => '- ' + x).join('\n'), 'Bron: Nmbrs (stand ' + dagKort(z.op.nmbrs) + ')');
  }
  function vastRooster(p, c) {
    const d = p.dienst.find((x) => x.nu && x.rooster.length && x.begin && x.begin <= c.dag.van && (!x.eind || x.eind >= c.dag.van)), r = d && d.rooster.find((x) => x.van <= c.dag.van), i = (wdag(c.dag.van) + 6) % 7;
    if (!r || !Array.isArray(r.dagen1) || (r.dagen1[i] > 0) !== ((r.dagen2 || r.dagen1)[i] > 0)) return nee('geen vast rooster', 'werktnaam');
    return goed('werktnaam', wieRegel(p) + ' werkt vast op ' + dagenZin(r).replace(/^ \(|\)$/g, '') + '; ' + dagToon(c.dag.van, c.vandaag) + ' dus ' + (r.dagen1[i] > 0 ? 'wel een werkdag' : 'geen werkdag') + '. Verlof van die dag zie ik hier niet.', 'Bron: Nmbrs, vast rooster sinds ' + dagKort(r.van));
  }
  async function groenhouten(dag, groep, vandaag) {
    const l = await b.mensen(), a = b.artsen ? await b.artsen(dag) : null, i = (wdag(dag) + 6) % 7;
    if (i > 4) return goed('werkers', hoofd(dagToon(dag, vandaag)) + ' is Groenhouten dicht.', 'Bron: vast rooster');
    if (!a) return nee('artsenrooster niet te lezen', 'werkers');
    const ass = [], poh = [], rest = [], wissel = [];
    l.lijst.forEach((p) => { const d = p.dienst.find((x) => x.nu && x.praktijk === 'Groenhouten' && x.begin && x.begin <= dag && (!x.eind || x.eind >= dag)); const r = d && d.rooster.find((x) => x.van <= dag); if (!r || !Array.isArray(r.dagen1)) return;
      const een = r.dagen1[i] > 0, twee = (r.dagen2 || r.dagen1)[i] > 0; if (!een && !twee) return; const v = p.naam.split(' ')[0]; if (een !== twee) { wissel.push(v); return; } (/^poh/i.test(d.functie || '') ? poh : /assistent/i.test(d.functie || '') ? ass : rest).push(v); });
    const r = [['Huisartsen', a, 'huisarts'], ['Assistentes', ass, 'assistent'], ['POH', poh, 'poh'], ['Praktijkmanager', rest, null], ['Om de week', wissel, null]].filter((x) => x[1].length && (!groep || x[2] === groep));
    return goed('werkers', hoofd(dagToon(dag, vandaag)) + ' op Groenhouten:\n' + r.map((x) => '- **' + x[0] + '**: ' + x[1].join(', ')).join('\n') + (groep === 'huisarts' ? '' : '\n\nHuisartsen uit het artsenrooster, de anderen volgens hun vaste dagen; verlof en ziekte van Groenhouten zie ik hier niet.'), 'Bron: artsenrooster en Nmbrs (stand ' + dagKort(l.op.nmbrs) + ')');
  }
  function afspraken(a, van, tot) {
    return a.filter((x) => x && x.titel && x.soort !== 'ophaaldag' && x.status !== 'vervallen' && !/^NIET GESEIND/.test(x.titel) && x.voor_wie !== 'socev' && String(x.begin_datum) <= tot && String(x.eind_datum || x.begin_datum) >= van)
      .map((x) => { const eerder = String(x.begin_datum) < van, later = String(x.eind_datum || x.begin_datum) > String(x.begin_datum), heel = x.hele_dag || !x.begin_tijd;   // begon hij eerder of loopt hij door, dan staan de dagen erbij en geen misleidende tijd
        return { dag: eerder ? van : String(x.begin_datum), t: heel || later ? '' : klokVan(Date.parse(x.begin_tijd)), eind: heel || later || !x.eind_tijd ? '' : klokVan(Date.parse(x.eind_tijd)), loopt: later ? ' (' + dagKort(String(x.begin_datum)) + (heel ? '' : ' ' + klokVan(Date.parse(x.begin_tijd))) + ' t/m ' + dagKort(String(x.eind_datum)) + (heel || !x.eind_tijd ? '' : ' ' + klokVan(Date.parse(x.eind_tijd))) + ')' : '', titel: String(x.titel).replace(/\s+/g, ' ').trim().slice(0, 140), plek: x.locatie ? String(x.locatie).split(',')[0].slice(0, 60) : '', wie: x.voor_wie, soort: x.soort }; })
      .sort((x, y) => (x.dag + x.t < y.dag + y.t ? -1 : 1));
  }
  // Vaste nummers van een praktijk of zaak: de feitenlijst (zoek-snel.js laag 1, met zijn eigen natoets op de bronpagina). Hier alleen de woordcontrole.
  const ENT = { TG: 'Tolgaarde', GH: 'Groenhouten', PHBV: 'Praktijkhouders B.V.', HOLD: 'Primum Non Nocere Holding' };
  async function feit(ruw, o) {
    if (o.dag) return nee('dag', 'feit');
    const over = o.w.filter((x) => !VUL.has(x) && !FEIT_WOORD.has(x)); if (over.length > 3 || !over.length) return nee('welke zaak', 'feit');
    let r; try { r = await b.feit(ruw); } catch (e) { return nee('feitenlijst: ' + String(e.message).slice(0, 60), 'feit'); }
    if (!r || !r.waarden || !r.waarden.length || r.waarden.length > 6) return nee('niet zeker in de feitenlijst', 'feit');
    const br = (r.bronnen || [])[0], voluit = (x) => String(x).replace(/\b(TG|GH|PHBV|HOLD)\b(?=[,)]|$)/g, (_, k) => ENT[k]).replace(/, Telefoon\)/, ')');
    return goed('feit', r.waarden.length === 1 ? voluit(r.tekst).replace(r.waarden[0].waarde, '**' + r.waarden[0].waarde + '**') : r.waarden.map((w) => '- ' + (w.label ? voluit(w.label) + ': ' : '') + '**' + w.waarde + '**').join('\n'),
      'Bron: ' + (br ? br.naam + (br.updated ? ' (bijgewerkt ' + dagKort(br.updated) + ')' : '') : 'feitenlijst'), { waarden: r.waarden, bronnen: r.bronnen });
  }
  return { vraag: vraag };
}
module.exports = { maak, stamOntleed, ontleed, dagUit, dagToon, VRAGEN };
