'use strict';
// ── Deadlines in het actielijstje (wv3707, besluitenpagina nr 371 = 3C71, David Ja 21-11-2026 13:09) ──
// WAAROM. Van de komende deadlines in 00_Systeem/Deadlines.md is het grootste deel van David ([jij]); ze kwamen alleen als tekst in de
// heartbeat, zonder knop (44 keer geseind, nergens af te tikken). Nu wordt een [jij]-deadline op zijn seinmoment (datum − Signaleer) de
// vierde bron van het actielijstje (AI - Voorwerk, Kies portie 06:30), met Gedaan / Later (verzet) / Hoeft niet. De tik werkt precies die
// ene registerregel bij, zodat de heartbeat er daarna over zwijgt.
// HOE.
//  1. POST /voorwerk/deadlines (n8n AI - Voorwerk, knoop Lees deadlines; pod-geheim in de body): de rijpe [jij]-regels uit ## Actueel.
//     Ontleden gebeurt door kalender_deadlines.py --droog (dezelfde sleutel dl:… als OVIS Calendar; geen tweede parser).
//  2. Bijwerken (verwerk): uit voorwerk_portie de deadline-rijen. Per rij hooguit één schrijfactie in het register, onder de vault-grendel:
//     - getoond (07:05 verstuurd, nog geen tik): "**GESEIND d-m 07:05 (in je actielijstje).**" vooraan in Wat. Gemeten 24-11: dit merkteken
//       laat titel en sleutel van alle 139 regels gelijk. De heartbeat seint een GESEIND-regel pas weer de avond vóór de datum.
//     - later (ook wacht_op/geef_door: keuze later in de portielog): "**GESEIND d-m (in je actielijstje; verzet naar d-m-jjjj).**".
//     - gedaan / laten_vallen: "**AFGEHANDELD|VERVALLEN d-m-jjjj (… in je actielijstje).**" vooraan en de hele regel naar
//       ## Afgehandeld › ### Afgehandeld via je actielijstje (niets gewist; de heartbeat leest alleen ## Actueel).
//     Pas als de ↩️-tijd voorbij is (n8n neemt ↩️ tot 2 min): wacht TIK_RUST_MS na getikt_op. Een eerder merkteken van het lijstje wordt
//     vervangen, nooit gestapeld. De regel wordt gezocht op sleutel (verse --droog) en moet dan nog dezelfde datum hebben en de titel
//     bevatten; anders op datum + titel, en alleen bij precies één treffer. Geen zekere treffer = niets schrijven (logregel, volgende ronde).
const crypto = require('crypto');

const TIK_RUST_MS = 150 * 1000;              // > 2 min ↩️-venster van AI - Voorwerk-knoppen
const TERUG_DAGEN = 14;                       // verlopen [jij]-deadlines hooguit 14 dagen terug (ouder: register-opschoning, 3C86)
// wv3905 (3C56): ook het merkteken van een herinneringskaart in Voor jou (herinnering-kaart.js) telt; t.plek = 'Voor jou'
const MERK_RE = /^\*\*GESEIND \d{1,2}-\d{1,2}(?: \d{2}:\d{2})? \((?:in je actielijstje|in Voor jou)[^)]*\)\.\*\*\s*/;
const AF_KOP = '### Afgehandeld via je actielijstje (sinds 24-11-2026, wv3707)';
const AF_KOP_VJ = '### Afgehandeld via Voor jou (sinds 24-11-2026, wv3905)';
const AF_KOP_CAL = '### Afgehandeld via Calendar (sinds 26-11-2026, wv4102)';   // wv4102 (2C88 b): Afgehandeld / Hoeft niet vanuit Calendar
const VJ_MERK_RE = /^\*\*GESEIND \d{1,2}-\d{1,2}(?: \d{2}:\d{2})? \(in Voor jou[^)]*\)\.\*\*/;
const TABEL_KOP = '| Datum | Entiteit | Wat | Actie | Signaleer | Bron |';
// wv4774 (David 11/12-12-2026: "Waarom staan er bij vandaag te doen allemaal dingen die niet voor vandaag zijn?"): een regel uit de
// schoolagenda (Bron begint met "Parro-schoolagenda") meldt een gebeurtenis op die dag (studiedag, kerstfeest, vakantie, rapport mee),
// geen klus; vroeg in het lijstje drukte hij echte acties weg (12-12: 2 van de 7). Gemeten 12-12: alle 23 schoolagenda-regels in het
// register zijn zo'n dagfeit; een echt verzoek van de school (iets meenemen, inschrijven, hapjeslijst) komt als eigen regel uit een
// Parro-bericht ("Parro, <leerkracht> <datum>") en houdt zijn eigen Signaleer. Daarom: een agendafeit is pas de dag ervoor rijp.
const AGENDAFEIT_RE = /^Parro-schoolagenda\b/i;

function dagNr(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; }
function dm(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (+m[3]) + '-' + (+m[2]) : '?'; }
function dmj(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (+m[3]) + '-' + (+m[2]) + '-' + m[1] : '?'; }
function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function kaal(s) {
  return String(s || '').replace(/\[\[([^\]]*?)\\?\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, function (m, x) { return x.split('/').pop(); })
    .replace(/\*\*|__|~~|`/g, '').replace(/<br\/?>/g, ' ').replace(/\s+/g, ' ').trim();
}
// Celgrenzen van een tabelregel: '|' buiten [[…]] en niet na een backslash. Geeft de posities van de scheidingstekens.
function grenzen(r) {
  const uit = [];
  let diep = 0;
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '[' && r[i + 1] === '[') { diep++; i++; continue; }
    if (r[i] === ']' && r[i + 1] === ']' && diep > 0) { diep--; i++; continue; }
    if (r[i] === '\\') { i++; continue; }
    if (r[i] === '|' && diep === 0) uit.push(i);
  }
  return uit;
}
function cellen(r) { const g = grenzen(r), c = []; for (let i = 0; i + 1 < g.length; i++) c.push(r.slice(g[i] + 1, g[i + 1]).trim()); return c; }
// Sectie per regelindex (0-based)
function secties(regels) { let s = null; return regels.map(function (r) { if (r.startsWith('## ')) s = r.slice(3).trim(); return s; }); }

// Weergavetitel: de droog-titel, behalve als die een notitie is ("NIET GESEIND …", "IN DAGPLAN …": kalender_deadlines kent die
// woorden niet als status). Dan: de vetgedrukte notities vooraan eraf (eerste woord een statuswoord); begint de rest met een vetgedrukt
// stuk, dan dat; anders de eerste zin van de rest (hooguit 120 tekens).
const STATUSWOORD = /^(?:NIET|IN|APART|GESEIND|GEMETEN|UPDATE|BESLOTEN|VERSCHOVEN|INGEDIEND|AFGEHANDELD|AFGEROND|AFGEZIEN|VERVALLEN|LOSGELATEN|VERLOPEN|GEPARKEERD|GEANNULEERD|GECORRIGEERD|LET|NB|STAND)\b(?![a-zäëïöüé])/;
function weergave(item, wat) {
  const t = String(item.titel || '');
  if (!STATUSWOORD.test(t)) return t;
  let w = String(wat || '').trim(), m;
  while ((m = /^(?:~~)?\*\*(.+?)\*\*(?:~~)?[\s.:—-]*/.exec(w)) && (STATUSWOORD.test(kaal(m[1])) || /^\d{1,2}-\d{1,2}\b/.test(kaal(m[1])))) w = w.slice(m[0].length);
  m = /^\*\*(.+?)\*\*/.exec(w);
  let k = m ? kaal(m[1]) : kaal(w).split(/(?<=\w{3}[.!?])\s+(?=[A-ZÀ-Þ])/)[0];
  k = String(k || '').replace(/\*/g, '').replace(/^[\s.:—-]+|[\s.:—-]+$/g, '');
  if (k.length < 6) return t;
  return k.length > 120 ? k.slice(0, 119).replace(/\s+\S*$/, '') + '…' : k;
}

// De rijpe [jij]-deadlines op dag `vandaag` (JJJJ-MM-DD): seinmoment (datum − Signaleer, standaard 7) bereikt, datum hooguit 14 dagen
// voorbij. items = --droog-uitvoer; tekst = de pagina (voor de weergavetitel).
// vol (wv3711, besluit nr 423): ook de ruwe cellen Actie en Bron (voor het werkblok-voorstel: werklast "⏱ ± 1 u" staat achteraan in Actie,
// voorbij de 300 tekens van `actie`). Alleen voor POST /deadlines/rijp; de Voorwerk-uitvoer blijft gelijk.
function rijp(items, tekst, vandaag, vol) {
  const v = dagNr(vandaag), regels = String(tekst || '').split('\n'), uit = [];
  if (v === null) return uit;
  for (const i of items || []) {
    if (!i || !i.bron || i.bron.etiket !== 'jij' || !/^dl:[0-9a-f]{40}$/.test(String(i.sleutel))) continue;
    const d = dagNr(i.datum);
    if (d === null) continue;
    let sig = Number.isInteger(i.bron.signaleer) && i.bron.signaleer >= 0 && i.bron.signaleer <= 400 ? i.bron.signaleer : 7;
    const r = regels[(Number(i.bron.regel) || 0) - 1] || '';
    const c = r.startsWith('| ' + i.datum + ' |') ? cellen(r) : [];
    // wv4774: een agendafeit (zie AGENDAFEIT_RE) is alleen de dag ervoor en de dag zelf rijp; erna niet meer (een voorbij feit is geen klus)
    const feit = AGENDAFEIT_RE.test(kaal(c[5] || ''));
    if (feit) sig = Math.min(sig, 1);
    if (d - sig > v || d < v - (feit ? 0 : TERUG_DAGEN)) continue;
    const actie = /^Actie: (.*)$/m.exec(String(i.omschrijving || ''));
    const it = { sleutel: i.sleutel, datum: i.datum, titel: weergave(i, c[2] || ''), entiteit: String(i.bron.entiteit || '').slice(0, 120),
      signaleer: sig, actie: actie ? actie[1].slice(0, 2000) : '' };   // voluit: hij komt op de kaart (David 23-12-2026)
    if (feit) it.agendafeit = true;
    if (VJ_MERK_RE.test(String(c[2] || ''))) it.voor_jou = true;   // wv3905: staat als herinneringskaart in Voor jou
    if (vol) { it.actie_cel = String(c[3] || '').slice(0, 2000); it.bron_cel = String(c[5] || '').slice(0, 500); }   // wv3711
    uit.push(it);
  }
  uit.sort(function (a, b) { return a.datum.localeCompare(b.datum) || a.sleutel.localeCompare(b.sleutel); });
  return uit;
}

// wv4102 (2C88 b): de deadlines in ## Actueel met een datum vóór vandaag (alle etiketten), oudste eerst, voor Calendar. items = --droog-uitvoer
// (alleen niet-afgehandelde regels van ## Actueel), tekst = de pagina. Dezelfde weergavetitel als het actielijstje. Een regel die het lijstje of
// Voor jou met "verzet naar <datum>" opschoof en waarvan die datum nog niet voorbij is, telt niet als verlopen.
function verlopen(items, tekst, vandaag) {
  const v = dagNr(vandaag), regels = String(tekst || '').split('\n'), uit = [];
  if (v === null) return uit;
  for (const i of items || []) {
    if (!i || !i.bron || !/^dl:[0-9a-f]{40}$/.test(String(i.sleutel))) continue;
    const d = dagNr(i.datum);
    if (d === null || d >= v) continue;
    const r = regels[(Number(i.bron.regel) || 0) - 1] || '';
    const c = r.startsWith('| ' + i.datum + ' |') ? cellen(r) : [];
    const vz = /^\*\*GESEIND [^*]*verzet naar (\d{1,2})-(\d{1,2})-(\d{4})\)\.\*\*/.exec(String(c[2] || ''));
    if (vz && Date.UTC(+vz[3], +vz[2] - 1, +vz[1]) / 86400000 >= v) continue;
    const actie = /^Actie: (.*)$/m.exec(String(i.omschrijving || ''));
    uit.push({ sleutel: i.sleutel, datum: i.datum, titel: weergave(i, c[2] || ''), entiteit: String(i.bron.entiteit || '').slice(0, 120),
      etiket: i.bron.etiket === 'socev' || i.bron.etiket === 'ter info' ? (i.bron.etiket === 'socev' ? 'socev' : 'info') : 'jij',
      actie: actie ? actie[1].replace(/^\s*\[(?:jij|socev|ter info)\]\s*/i, '').slice(0, 300) : '' });
  }
  uit.sort(function (a, b) { return a.datum.localeCompare(b.datum) || a.sleutel.localeCompare(b.sleutel); });
  return uit;
}

// wv4741 (David 9-12-2026: "een aparte manager, die bij vragen nog eens kritisch nakijkt … volgens een vast stramien"): vóór het
// actielijstje gaat elke rijpe [jij]-deadline langs de Nakijker (.claude/skills/_ochtend-nakijken/nakijk.py --alleen-vault: dossier,
// Logboek, Bronnen, WhatsApp/Signal-pagina's, actueel; lokaal, alleen lezen, dezelfde regels als de nachtwachters). Alleen het vault-oordeel
// "gedaan" (2+ pagina's zeggen dat het rond is, uitkomst tegen, geen geld of termijn) haalt hem uit het lijstje van vandaag; het register blijft ongewijzigd (heartbeat en
// Calendar zien hem nog). Geld en termijnen (houd_open van nakijk.py) verdwijnen nooit: een vorige termijn mag een nieuwe niet
// wegpoetsen. Faalt de Nakijker of past de uitvoer niet: lijstje ongewijzigd (een harde datum valt nooit stil weg).
const NK_MAX = 25;
// Codex wv4741 (r1 MOET 2-3, r2 MOET 1-2): geld en termijnen kent alleen nakijk.py (veld houd_open, één bron voor wachters, ochtendbericht en
// dit lijstje); een deadline gaat er alleen langs als hij aan een vaste medewerker hangt (medewerkerslink in de bronkolom: contract, rooster,
// indiensttreding — het gemeten soort valse melding), en verdwijnt alleen bij vault "gedaan" en houd_open false.
const NK_STOP = new Set(['deadline', 'david', 'uiterlijk', 'tijdens', 'zodra', 'worden', 'wordt', 'nieuwe', 'nieuw', 'binnen', 'gedaan',
  'klaar', 'vooraf', 'januari', 'februari', 'maart', 'april', 'augustus', 'september', 'oktober', 'november', 'december', 'maandag',
  'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag', 'tolgaarde', 'groenhouten', 'praktijk', 'huisartsen', 'eerst',
  'alleen', 'moeten', 'kunnen', 'zelf', 'samen', 'graag', 'tenminste', 'daarna', 'vandaag', 'morgen', 'volgende', 'vorige']);
function nkIso(n) { const d = new Date(n * 86400000); return d.toISOString().slice(0, 10); }
// De naam uit de bronkolom: een wikilink naar een medewerkerspagina "…/Medewerkers/<Naam> - <functie>" (alleen daar is het zeker een persoon).
function nkWie(bronCel) {
  const m = /\[\[[^\]|]*\/Medewerkers\/([^\]|\\/]+?)\s+-\s+[^\]|]*(?:\\?\|[^\]]*)?\]\]/.exec(String(bronCel || ''));
  return m ? m[1].trim().slice(0, 80) : '';
}
// Eén punt voor nakijk.py, of null (geld, of te weinig woorden om iets te zeggen). it = een rijp()-item met vol (bron_cel).
function nakijkPunt(it, vandaag) {
  const titel = kaal(it.titel);
  const wie = nkWie(it.bron_cel);
  if (!titel || !wie) return null;
  const naam = new Set(norm(wie).split(' '));
  const ws = [];
  for (const w of norm(titel).split(' ')) {
    if (w.length >= 5 && !/^\d+$/.test(w) && !NK_STOP.has(w) && !naam.has(w) && ws.indexOf(w) < 0) ws.push(w);
    if (ws.length >= 3) break;
  }
  if (!ws.length) return null;
  const d = dagNr(it.datum), v = dagNr(vandaag);
  if (d === null || v === null) return null;
  const sinds = nkIso(Math.min(d - (Number.isInteger(it.signaleer) ? it.signaleer : 7), v));
  // de actie hoort bij het punt: houd_open (geld, termijn) kijkt ook daarnaar
  return { punt: titel + (it.actie ? ' (' + kaal(it.actie).slice(0, 300) + ')' : ''), soort: 'anders', wie: wie, woorden: ws.join(' '), sinds: sinds };
}
// zoals kort(s, 200) in nakijk.py (die kort het punt in de uitvoer in; houd_open kijkt naar de volle tekst): tekens = code points
function nkKort(s) { const c = Array.from(String(s || '').replace(/\s+/g, ' ').trim()); return c.length <= 200 ? c.join('') : c.slice(0, 199).join('') + '…'; }
// lijst = de items die het lijstje krijgt; vol = dezelfde items met bron_cel; nakijk(punten) → de uitvoer van nakijk.py.
// Geeft { lijst, weg: [{ sleutel, bewijs }], nagekeken } ; bij elke twijfel aan de uitvoer de lijst ongewijzigd.
async function nakijkLijst(lijst, vol, vandaag, nakijk) {
  const per = new Map((vol || []).map(function (i) { return [i.sleutel, i]; }));
  const punten = [], sl = [];
  for (const i of lijst) {
    if (punten.length >= NK_MAX) break;
    const p = nakijkPunt(per.get(i.sleutel) || i, vandaag);
    if (p) { punten.push(p); sl.push(i.sleutel); }
  }
  if (!punten.length) return { lijst: lijst, weg: [], nagekeken: 0 };
  const u = await nakijk(punten);
  const pu = u && u.ok === true && Array.isArray(u.punten) ? u.punten : null;
  if (!pu || pu.length !== punten.length || pu.some(function (x, k) { return !x || x.punt !== nkKort(punten[k].punt); })) throw new Error('nakijk: uitvoer past niet');
  const weg = [];
  pu.forEach(function (x, k) { if (x.vault === 'gedaan' && x.uitkomst === 'tegen' && x.houd_open === false) weg.push({ sleutel: sl[k], bewijs: String(x.bewijs || '').slice(0, 300) }); });
  const wegSet = new Set(weg.map(function (w) { return w.sleutel; }));
  return { lijst: lijst.filter(function (i) { return !wegSet.has(i.sleutel); }), weg: weg, nagekeken: punten.length };
}

// Zoek de ene regel (index) in ## Actueel. t = { sleutel, datum, titel }. items = verse --droog-uitvoer van dezelfde tekst.
function zoekRegel(regels, items, t) {
  const sec = secties(regels), nt = norm(t.titel).slice(0, 60);
  const past = function (idx) {
    if (idx < 0 || idx >= regels.length || sec[idx] !== 'Actueel' || !regels[idx].startsWith('| ' + t.datum + ' |')) return false;
    // Codex MOET 1: alleen de cel Wat (niet Actie of Bron, waar een andere deadline de titel kan noemen)
    const c = cellen(regels[idx]);
    return c.length === 6 && (!nt || norm(kaal(c[2])).indexOf(nt) >= 0);
  };
  const it = (items || []).find(function (i) { return i && i.sleutel === t.sleutel; });
  if (it) { const idx = (Number(it.bron && it.bron.regel) || 0) - 1; if (past(idx)) return idx; }
  if (!nt || nt.length < 8) return -1;
  const kand = [];
  regels.forEach(function (r, idx) { if (past(idx)) kand.push(idx); });
  return kand.length === 1 ? kand[0] : -1;
}

// Pas één tik toe op de pagina. t = { sleutel, datum, titel, keuze: getoond|later|gedaan|laten_vallen, later_tot, vandaag, tijd }.
// Geeft { tekst } (nieuwe pagina), { niets: reden } (al zo / niet te vinden), nooit een half bewerkte pagina.
function pasToe(tekst, items, t) {
  const regels = String(tekst).split('\n');
  const idx = zoekRegel(regels, items, t);
  if (idx < 0) {
    if (t.keuze === 'gedaan' || t.keuze === 'laten_vallen') {
      const nt = norm(t.titel).slice(0, 60), sec = secties(regels);
      if (nt && regels.some(function (r, i) { const c = cellen(r); return sec[i] === 'Afgehandeld' && r.startsWith('| ' + t.datum + ' |') && c.length === 6 && norm(kaal(c[2])).indexOf(nt) >= 0; })) return { niets: 'al afgehandeld' };
    }
    return { niets: 'regel niet gevonden' };
  }
  const r = regels[idx], g = grenzen(r);
  if (g.length !== 7) return { niets: 'regel heeft geen zes kolommen' };
  const wat = r.slice(g[2] + 1, g[3]).trim(), rest = wat.replace(MERK_RE, '');
  let merk;
  const vj = t.plek === 'Voor jou', cal = t.plek === 'Calendar';
  const plek = vj ? 'in Voor jou' : cal ? 'in Calendar' : 'in je actielijstje', afKop = vj ? AF_KOP_VJ : cal ? AF_KOP_CAL : AF_KOP;
  // wv4102: Calendar sluit alleen (Gedaan / Hoeft niet); opschuiven loopt daar via Socev (de datum zelf verandert dan)
  if (cal && t.keuze !== 'gedaan' && t.keuze !== 'laten_vallen') return { niets: 'onbekende keuze' };
  if (t.keuze === 'getoond') merk = '**GESEIND ' + dm(t.vandaag) + (t.tijd ? ' ' + t.tijd : '') + ' (' + plek + ').** ';
  else if (t.keuze === 'later') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.later_tot))) return { niets: 'later zonder datum' };
    merk = '**GESEIND ' + dm(t.vandaag) + ' (' + plek + '; verzet naar ' + dmj(t.later_tot) + ').** ';
  } else if (t.keuze === 'gedaan' || t.keuze === 'laten_vallen') {
    // wv4038 (3C63): gesloten omdat David een gekoppelde klus (actiepunt of Todoist-taak) op Gedaan zette
    merk = t.keuze === 'gedaan' ? '**AFGEHANDELD ' + dmj(t.vandaag) + ' (Gedaan ' + plek + (t.gekoppeld ? ', via de gekoppelde klus' : '') + ').** '
      : '**VERVALLEN ' + dmj(t.vandaag) + ' (' + (vj ? 'Niet meer nodig, ' : 'Hoeft niet, ') + plek + ').** ';
  } else return { niets: 'onbekende keuze' };
  if (t.keuze === 'getoond' && MERK_RE.test(wat)) {   // getoond overschrijft nooit een verzet-merkteken
    if (!vj || VJ_MERK_RE.test(wat)) return { niets: 'al gemerkt' };
    // wv3905 Codex MOET 2: een nieuwe Voor jou-kaart neemt het lijstje-merkteken over (met een eventuele verzetdatum), zodat de regel
    // niet ook in het actielijstje blijft komen
    const v = /; verzet naar (\d{1,2}-\d{1,2}-\d{4})\)/.exec(wat.match(MERK_RE)[0]);
    if (v) merk = '**GESEIND ' + dm(t.vandaag) + ' (in Voor jou; verzet naar ' + v[1] + ').** ';
  }
  if (t.keuze === 'later' && wat.startsWith(merk.trim())) return { niets: 'al zo' };
  const nieuw = r.slice(0, g[2] + 1) + ' ' + merk + rest + ' ' + r.slice(g[3]);
  if (t.keuze === 'getoond' || t.keuze === 'later') { regels[idx] = nieuw; return { tekst: regels.join('\n'), regel: idx + 1 }; }
  // Gedaan / Hoeft niet: de regel uit Actueel en onderaan de eigen tabel in ## Afgehandeld (aanmaken vóór de volgende ## -kop)
  regels.splice(idx, 1);
  const sec = secties(regels);
  const af = sec.indexOf('Afgehandeld');
  if (af < 0) return { niets: 'geen sectie Afgehandeld' };
  let eind = af + 1;
  while (eind < regels.length && sec[eind] === 'Afgehandeld') eind++;   // eerste regel na de sectie (## Meetlog of einde)
  let kop = -1;
  for (let i = af; i < eind; i++) if (regels[i] === afKop) kop = i;
  if (kop < 0) {
    let k = eind; while (k > af + 1 && regels[k - 1].trim() === '') k--;
    regels.splice(k, 0, '', afKop, '', TABEL_KOP, '|---|---|---|---|---|---|', nieuw);
    return { tekst: regels.join('\n'), regel: idx + 1 };
  }
  // Laatste tabelregel onder de kop: lege regels tot de tabel, dan aaneengesloten '|'-regels
  let i = kop + 1, laatste = -1;
  while (i < regels.length && regels[i].trim() === '' && laatste < 0) i++;
  while (i < regels.length && regels[i].startsWith('|')) { laatste = i; i++; }
  if (laatste < 0) return { niets: 'tabel onder ' + afKop + ' ontbreekt' };
  regels.splice(laatste + 1, 0, nieuw);
  return { tekst: regels.join('\n'), regel: idx + 1 };
}

// ── wv4717 (systeemreview 8-12, B6): verlopen regels vanzelf sluiten, niets wissen ──
// WAAROM. Na 14 dagen biedt niets een verlopen regel nog aan (TERUG_DAGEN), maar hij bleef in ## Actueel staan (gemeten 9-12: 37 van de
// 142 regels > 14 dagen over datum, 20 zonder enig merkteken); Calendar en tellingen zagen ze als open. De opschoning van 22-11 (3C86) was
// eenmalig. Nu: één nachtketen-stap (deadline-verlopen) verplaatst ze ongewijzigd naar ## Afgehandeld › AF_KOP_VERLOPEN, met vooraan in
// Wat een VERLOPEN-merkteken dat zegt dat niemand heeft nagekeken of het gedaan is. Een verzet-merkteken telt als nieuwe datum.
const AF_KOP_VERLOPEN = '### Vanzelf gesloten na 14 dagen (sinds 9-12-2026, wv4717)';
const SLUIT_DAGEN = TERUG_DAGEN;
function tabelRegels(regels) { return regels.filter(function (r) { return /^\| \d{4}-\d{2}-\d{2} \|/.test(r); }).length; }
// tekst → { tekst, verplaatst } of { niets: reden }. vandaag = 'jjjj-mm-dd'.
function sluitVerlopen(tekst, vandaag, dagen) {
  const v = dagNr(vandaag), n = dagen == null ? SLUIT_DAGEN : dagen;
  if (v === null) return { niets: 'geen datum' };
  const regels = String(tekst).split('\n'), sec = secties(regels), weg = [];
  if (sec.indexOf('Afgehandeld') < 0) return { niets: 'geen sectie Afgehandeld' };
  regels.forEach(function (r, idx) {
    if (sec[idx] !== 'Actueel') return;
    const m = /^\| (\d{4}-\d{2}-\d{2}) \|/.exec(r);
    if (!m) return;
    const g = grenzen(r);
    if (g.length !== 7) return;   // geen zes kolommen: niet raden
    let d = dagNr(m[1]);
    if (d === null) return;
    const wat = r.slice(g[2] + 1, g[3]);
    const vz = /verzet naar (\d{1,2})-(\d{1,2})-(\d{4})\)/.exec(wat);
    if (vz) d = Math.max(d, Date.UTC(+vz[3], +vz[2] - 1, +vz[1]) / 86400000);
    if (d < v - n) weg.push(idx);
  });
  if (!weg.length) return { niets: 'niets verlopen' };
  const voorTel = tabelRegels(regels);
  const merk = '**VERLOPEN ' + dmj(vandaag) + ' (vanzelf gesloten: ' + n + ' dagen na de datum; niet nagekeken of het gedaan is).** ';
  const nieuw = weg.map(function (idx) { const r = regels[idx], g = grenzen(r); return r.slice(0, g[2] + 1) + ' ' + merk + r.slice(g[2] + 1, g[3]).trim() + ' ' + r.slice(g[3]); });
  for (let i = weg.length - 1; i >= 0; i--) regels.splice(weg[i], 1);
  const sec2 = secties(regels), af = sec2.indexOf('Afgehandeld');
  let eind = af + 1;
  while (eind < regels.length && sec2[eind] === 'Afgehandeld') eind++;
  let kop = -1;
  for (let i = af; i < eind; i++) if (regels[i] === AF_KOP_VERLOPEN) kop = i;
  if (kop < 0) {
    let k = eind; while (k > af + 1 && regels[k - 1].trim() === '') k--;
    regels.splice.apply(regels, [k, 0, '', AF_KOP_VERLOPEN, '', TABEL_KOP, '|---|---|---|---|---|---|'].concat(nieuw));
  } else {
    let i = kop + 1, laatste = -1;
    while (i < regels.length && regels[i].trim() === '' && laatste < 0) i++;
    while (i < regels.length && regels[i].startsWith('|')) { laatste = i; i++; }
    if (laatste < 0) return { niets: 'tabel onder ' + AF_KOP_VERLOPEN + ' ontbreekt' };
    regels.splice.apply(regels, [laatste + 1, 0].concat(nieuw));
  }
  if (tabelRegels(regels) !== voorTel) return { niets: 'telling klopt niet' };   // invariant: niets gewist, niets verdubbeld
  return { tekst: regels.join('\n'), verplaatst: weg.length };
}

// Welke portierijen nu een schrijfactie vragen. rijen = voorwerk_portie (n8n), nu = ms, gedaan = Set van al verwerkte merken.
function teDoen(rijen, nu, gedaan, vandaag) {
  const uit = [];
  for (const p of rijen || []) {
    if (!p || p.bron !== 'deadline' || !/^dl:[0-9a-f]{40}$/.test(String(p.sleutel)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.datum))) continue;
    if (dagNr(p.datum) < dagNr(vandaag) - 4) continue;   // alleen recente rijen (na een storing: 4 dagen inhalen)
    let keuze = null, tijd = '';
    if (p.status === 'afgehandeld' && ['gedaan', 'laten_vallen', 'later'].indexOf(p.keuze) >= 0) {
      if (!(nu - Date.parse(p.getikt_op || '') >= TIK_RUST_MS)) continue;   // ↩️ kan nog
      keuze = p.keuze;
    } else if (p.status === 'open' && !p.keuze && p.verzonden_op && p.datum === vandaag && p.week !== true) {   // wv3710: een kaartje in de weekstapel zonder tik is niet 'getoond'
      // wv3708 (3C87): het tijdstip waarop het lijstje echt verstuurd werd (zaterdag 08:30); onleesbaar = 07:05 zoals vroeger
      keuze = 'getoond';
      const vt = Date.parse(p.verzonden_op);
      tijd = isFinite(vt) ? new Date(vt).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }) : '07:05';
    }
    else continue;
    const merk = crypto.createHash('sha256').update([p.nonce, keuze, p.later_tot || '', p.getikt_op || ''].join('|')).digest('hex').slice(0, 24);
    if (gedaan && gedaan.has(merk)) continue;
    uit.push({ merk: merk, sleutel: p.sleutel, datum: String(p.hard || ''), titel: String(p.titel || ''), keuze: keuze, later_tot: p.later_tot || '',
      vandaag: keuze === 'getoond' ? p.datum : new Date(Date.parse(p.getikt_op)).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }), tijd: tijd, portiedatum: p.datum });
  }
  // Oudste eerst, zodat een latere tik (bv. Later na getoond) het laatste woord heeft
  uit.sort(function (a, b) { return (a.keuze === 'getoond' ? 0 : 1) - (b.keuze === 'getoond' ? 0 : 1) || a.portiedatum.localeCompare(b.portiedatum); });
  return uit;
}

// Eén tik veilig in het register (ook voor herinnering-kaart.js, wv3905). Codex wv3707 ronde 2 MOET 1: de regelnummers van --droog gelden
// alleen voor de tekst die het las; lees vóór en na de droog en schrijf alleen als beide en de tekst onder de grendel gelijk zijn.
// MOET 2: de rol ook binnen de schrijfactie, vlak vóór het schrijven. Geeft { u: uitkomst van pasToe, ok: geschreven }.
async function schrijf(o, t) {
  const voor = o.lees(), items = (await o.droog()).items, na = o.lees();
  let u = null;
  const ok = voor === na && o.wijzig(function (tekst) {
    if (tekst !== voor) { u = { niets: 'pagina veranderde' }; return null; }
    if (o.mag && !o.mag()) { u = { niets: 'pagina veranderde' }; return null; }
    u = pasToe(tekst, items, t); return u.tekst || null;
  });
  if (voor !== na) u = { niets: 'pagina veranderde' };
  return { u: u, ok: !!ok };
}

// Runner. o = { mag(): bool (primaire pod), droog(): Promise<{items}> of {items}, lees(): tekst, wijzig(f): bool, rijen(): Promise<portierijen>, log(s), fout(e), vandaag() }
function maak(o) {
  const gedaan = new Set(), pogingen = new Map();
  let bezig = null;
  async function deadlines(vol) {
    const d = await o.droog();
    // wv3905: een regel met een herinneringskaart in Voor jou komt niet ook in het actielijstje (één plek per herinnering).
    // wv3711: vol (werkblok-voorstel) neemt ze wel mee: een werkblok is iets anders dan de herinnering.
    const tekst = o.lees(), vandaag = o.vandaag();
    const lijst = rijp(d.items, tekst, vandaag, !!vol);
    if (vol) return lijst;
    const kort = lijst.filter(function (i) { return !i.voor_jou; });
    if (typeof o.nakijk !== 'function') return kort;
    // wv4741: de Nakijker (zie nakijkLijst); fout = lijstje ongewijzigd, met een logregel
    try {
      const n = await nakijkLijst(kort, rijp(d.items, tekst, vandaag, true), vandaag, o.nakijk);
      for (const w of n.weg) o.log('deadline-lijstje nakijk weg ' + w.sleutel.slice(0, 11) + ': ' + w.bewijs);
      return n.lijst;
    } catch (e) { o.log('deadline-lijstje nakijk overgeslagen: ' + String(e && e.message || e).slice(0, 200)); return kort; }
  }
  async function verwerk() {
    if (bezig) return bezig;
    bezig = (async function () {
      const lijst = teDoen(await o.rijen(), Date.now(), gedaan, o.vandaag());
      const uit = { gedaan: 0, niets: 0 };
      for (const t of lijst) {
        if (!t.datum || !t.titel) { gedaan.add(t.merk); uit.niets++; continue; }
        if (o.mag && !o.mag()) { uit.niets++; break; }   // Codex MOET 2: alleen de primaire pod schrijft (rol vóór elke schrijfactie)
        const { u, ok } = await schrijf(o, t);   // Codex ronde 2 MOET 1 + 2: zie schrijf()
        if (u && u.tekst && ok) { gedaan.add(t.merk); uit.gedaan++; o.log('deadline-lijstje ' + t.keuze + ' ' + t.sleutel.slice(0, 11) + ' regel ' + u.regel); }
        else if (u && u.niets && u.niets !== 'regel niet gevonden' && u.niets !== 'pagina veranderde') { gedaan.add(t.merk); uit.niets++; }
        else {
          // Niet zeker te vinden: niets schrijven; na 3 rondes opgeven (logregel), zodat het niet elke ronde terugkomt
          const n = (pogingen.get(t.merk) || 0) + 1; pogingen.set(t.merk, n);
          if (n >= 3) gedaan.add(t.merk);
          uit.niets++; o.log('deadline-lijstje ' + t.keuze + ' ' + t.sleutel.slice(0, 11) + ' niet geschreven (' + n + '/3): ' + (u ? u.niets || 'pagina veranderde' : 'geen uitkomst'));
        }
      }
      return uit;
    })();
    try { return await bezig; } finally { bezig = null; }
  }
  return { deadlines: deadlines, verwerk: verwerk };
}

module.exports = { nakijkPunt, nakijkLijst, nkWie, sluitVerlopen, AF_KOP_VERLOPEN, rijp, verlopen, AF_KOP_CAL, pasToe, teDoen, zoekRegel, weergave, cellen, maak, schrijf, kaal, norm, TIK_RUST_MS, AF_KOP, AF_KOP_VJ, MERK_RE };
