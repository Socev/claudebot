'use strict';
// ── Wie werkt er (wv5170, David 26-12-2026: "De assistentes zien ook graag wie er werken … in principe klopt Aurore, maar beste klopt nog de memo boven de agenda in Promedico") ──
// WAAROM. Eén plek die per dag zegt wie er op Tolgaarde werkt: Aurore (rooster min verlof), het artsenrooster en, als die er is, de memo uit Promedico als correctie.
// HOE. teams() leest het verlofbeeld (verlof-beeld.js) en geeft per dag { datum, gezien_op, groepen: [{ groep, mensen: [{ naam, dagdeel }] }], zeker }. Nooit een reden: wie er niet is, staat er niet.
// Gemeten 1-10 t/m 24-12-2026: Aurore had 88 % van de namen goed, 98 % zonder twee mensen met langdurig verlof dat er niet in staat. Ziekte en ruilen staan nooit in Aurore. Daarom:
//   · team.json { weg: [{ wie, van, tot|null, gezet, zin }] } = wie wel op het rooster staat maar er niet is (of van wie dat niet zeker is). Vervalt vanzelf bij een rooster dat ná `gezet` in Aurore kwam.
//   · de memo (leesMemo) wordt in code ontleed tegen de vaste namenlijst. Er gaat alleen { id, dagdeel } uit, nooit tekst; onbekende woorden worden alleen geteld. Een stuk met een onbekend woord, een vraagteken of twee uitleggen doet niets.
//     Hij staat op twee plekken (David 26-12-2026): boven de agenda van de assistentes en in het eerste blok vóór het spreekuur, soms verdeeld ("Irene vakantie" boven, "Mariska tot 11 uur, Abel, Anne" in het blok).
//     Samen zijn ze één bron: zegt één plek iets over iemand, dan telt dat; spreken ze elkaar tegen, dan blijft die persoon zoals Aurore zegt en komt het op de lijst (memo_tegen).
//   · de memo wint, behalve als Aurore voor die persoon en dag later is bijgewerkt dan deze memotekst er kwam (sinds_ms; onbekend = de laatste blik).
// Een verkeerde naam is erger dan geen naam: is de bron te oud of de uitkomst niet geloofwaardig, dan zeker: false (de tv laat het blok weg).
// afwezig (wv5200) = wie die dag op het rooster staat en er niet is, met de reden; alleen voor David (Apps › Verlof) en Socev, nooit voor de tv.
// Zuiver: geen netwerk, geen klok, geen log. Toets: test/wie-werkt.test.js
const V = require('./verlof.js'), B = require('./verlof-beeld.js');

const UUR = 3600000, AURORE_MAX = 48 * UUR, ARTSEN_MAX = 72 * UUR, MEMO_MAX = 72 * UUR;   // memo: 23 van 24 werkdagen was de blik om 08:00 jonger dan een dag, op maandag tot 63 uur
const GROEPEN = [['assistent', 'Assistentes'], ['poh', 'POH'], ['pa', 'PA i.o.'], ['huisarts', 'Huisartsen'], ['praktijkmanager', 'Praktijkmanager']];
const AFWEZIG = new Set('vrij ziek ziekgemeld afwezig verlof verlofdag zwangerschapsverlof ouderschapsverlof vakantie vakantiedag vak cursus nascholing school les stage weg'.split(' ')), AANWEZIG = new Set('werkt werken aanwezig aanw extra invalt wel'.split(' '));
const LANG_WEG = new Set('vakantie vakantiedag zwangerschapsverlof ouderschapsverlof'.split(' '));
const NIET = new Set(['niet', 'geen']), ERBIJ = new Set('extra invalt'.split(' ')), VUL = new Set('en met is zijn heeft de er hele dag vandaag alleen uur u'.split(' '));
const OCHTEND = new Set('ochtend ocht och vm voormiddag ochtends'.split(' ')), MIDDAG = new Set('middag midd nm namiddag middags'.split(' '));
const GROEPWOORD = new Set('assistente assistentes assistenten assistent ass balie team bezetting rooster poh pohs'.split(' '));
const bekend = (x) => [AFWEZIG, AANWEZIG, VUL, OCHTEND, MIDDAG, GROEPWOORD].some((l) => l.has(x)), MEMO_LANG = 1000;
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const woorden = (s) => norm(s).split(/[^a-z]+/).filter(Boolean);

// ── de memo ──
// "vakantie t/m 3-1", "t/m vrijdag": loopt nog; telt alleen bij wie weg is. Met een begindatum erbij kan het een aankondiging zijn: dan blijft het onleesbaar.
const TM_DAG = /(?<![\d./-]\s*)\btm\s+(?:\d{1,2}\s*[-/]\s*\d{1,2}(?:[-/]\d{2,4})?(?!\d|\s*(?:uur|u)\b)|\d{1,2}\s+(?:jan|feb|mrt|maart|apr|mei|jun|jul|aug|sep|okt|nov|dec)\p{L}*(?:\s+\d{4})?|(?:ma|di|wo|do|vr|maan|dins|woens|donder|vrij|zon)(?:dag)?(?!\p{L}))/giu;
function scheelt1(a, b) {   // hooguit één letter anders, erbij of weg
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
// Een uur van 1 t/m 6 is niet te lezen: "tot 3 uur" is de middag, "t/m 3.01" een datum.
function tijdUit(t) {   // "tot 13u", "vanaf 12:30", "8.30-12.00" → dagdeel; twee tijden in één stuk = de hele dag; rest = de tekst zonder de tijd
  let deel = '', n = 0, fout = false;
  const zet = (a, b) => { n++; if (b <= a || b > 24 || (a > 0 && a < 7) || b < 7) fout = true; deel = n > 1 ? '' : a >= 12 ? 'middag' : b <= 13 ? 'ochtend' : ''; return ' '; }, T = '(\\d{1,2})(?:[:.]\\d{2})?\\s*(?:uur|u)?';
  // wv5193, uit de vormen die echt binnenkwamen: "Mia komt 10:00 uur" = vanaf 10 uur; "vanaf 8.30 - 12.00" = het tijdvak. Alleen met minuten of "uur" erbij, anders kan het een datum zijn.
  const t2 = t.replace(/\b(?:komt|begint|start)\s+(?:om\s+)?(?=\d{1,2}(?:[:.](?:00|15|30|45)(?!\d)|\s*(?:uur|u)(?![a-z0-9])))/g, 'vanaf ').replace(/\bvan(?:af)?\s+(?=\d{1,2}[:.]\d{2}\s*(?:uur|u)?\s*(?:-|–|tot|tm)\s*\d)/g, ' ');
  const rest = t2.replace(new RegExp('\\b' + T + '\\s*(?:-|–|tot|tm)\\s*' + T + '(?![a-z0-9])', 'g'), (_, a, b) => zet(Number(a), Number(b)))
    .replace(new RegExp('\\btot\\s*' + T + '(?![a-z0-9])', 'g'), (_, b) => zet(0, Number(b))).replace(/\btm\s*(\d{1,2})(?:[:.]\d{2}(?!\d)|\s*(?:uur|u)(?![a-z0-9]))\s*(?:(?:uur|u)(?![a-z0-9]))?/g, (_, b) => zet(0, Number(b))).replace(new RegExp('\\bvanaf\\s*' + T + '(?![a-z0-9])', 'g'), (_, a) => zet(Number(a), 24));
  if (/\b\d{1,2}\.(?:0[1-9]|1[0-2])\s*(?:uur|u)?\s*(?:-|–|tot|tm)\s*\d{1,2}\.(?:0[1-9]|1[0-2])(?!\d)/.test(t)) fout = true;   // "van 10.01 - 12.01" kan een periode zijn
  const weg = n === 1 && !fout && /\bvanaf\s*1[01](?:[:.](?:00|15|30|45)(?!\d)|\s*(?:uur|u)(?![a-z0-9]))/.test(t2);   // "weg vanaf 10.30": 's ochtends is ze er wel
  return { deel, rest, n, fout, weg, komt: /\b(?:komt|begint|start)\b/.test(t) };
}
// Eén stuk tussen komma's: { wie: [naam], af, aan, extra, deel, tijd, vreemd, ipv }. Alles wat niet zeker te lezen is, is vreemd.
function stukLees(ruw, namen, noemt) {
  const t = norm(ruw), { deel: tijd, rest, n, fout, weg, komt } = tijdUit(t), w = rest.split(/[^a-z0-9]+/).filter(Boolean).map((x) => (x.length > 6 && scheelt1(x, 'vakantie') ? 'vakantie' : x)), g = { wie: [], af: false, aan: false, extra: false, deel: tijd, tijd: n > 0, tmdag: false, voorop: false, vreemd: fout || /\?/.test(t), ipv: false, vast: /\p{L}\((?:\p{L}|['’])+\)\s*$/u.test(ruw) };   // vast: "Mia, Ella(ochtend)" zonder spatie = alleen Ella
  let niet = false;
  w.forEach((x, j) => {
    let l = namen.filter((y) => y.voor === x);
    if (l.length > 1 && w[j + 1]) { const b = l.filter((y) => [...y.rest].some((z) => z === w[j + 1] || (w[j + 1].length === 1 && z[0] === w[j + 1]))); if (b.length === 1) l = b; }   // twee mensen met dezelfde voornaam: de achternaam of zijn eerste letter beslist
    if (l.length === 1) { g.wie.push(l[0]); return; }
    if (l.length) { l.forEach((y) => noemt.add(y.id)); g.vreemd = true; return; }
    const v = g.wie[g.wie.length - 1];
    if ((NIET.has(x) || AFWEZIG.has(x)) && !g.wie.length) g.voorop = true;
    if (NIET.has(x)) niet = true; else if (AFWEZIG.has(x)) g.af = true; else if (AANWEZIG.has(x)) { g.aan = true; if (ERBIJ.has(x)) g.extra = true; } else if (OCHTEND.has(x)) g.deel = 'ochtend'; else if (MIDDAG.has(x)) g.deel = 'middag';
    else if (x === 'ipv') g.ipv = true; else if (x === 'tmdag') g.tmdag = true;
    else if (!VUL.has(x) && !GROEPWOORD.has(x) && !(v && (v.rest.has(x) || (x.length === 1 && [...v.rest].some((y) => y[0] === x))))) {
      g.vreemd = true; if (!g.wie.length) g.voorop = true;
      if (x.length >= 6) namen.forEach((y) => { if (y.voor.length >= 6 && scheelt1(y.voor, x)) noemt.add(y.id); });   // lijkt op iemand: die blijft zoals Aurore zegt, er komt nooit iemand door bij
    }
  });
  if (niet) { if (g.af) g.vreemd = true; g.af = true; g.aan = g.extra = false; }   // "niet vrij" is niet te lezen, "werkt niet" wel
  if (g.af && weg && !g.deel) g.deel = 'middag';
  if (g.af && (g.aan || komt || (g.tijd && !g.deel))) g.vreemd = true;
  if (g.af && (/\b\d{1,2}\.(?:0[1-9]|1[0-2])\b/.test(t) || (n && w.some((x) => LANG_WEG.has(x))))) g.vreemd = true;   // "vakantie tot 10.01": een datum, geen tijd
  if (g.wie.length > (g.ipv ? 2 : 1) || (g.ipv && (g.wie.length !== 2 || g.af || g.deel || g.tijd || !/^\s*[a-z]+(?:\s+[a-z]+)*\s+ipv\s+[a-z]+/.test(t)))) g.vreemd = true;
  return g;
}
// mensen: [{ id, naam }] van wie die dag in dienst is of als arts werkt → { er: Map(id → dagdeel), extra: Map, weg: Set, noemt: Set, kaal: Set (zonder tijd of dagdeel genoemd), kop: ids onder "Assistentes:", vuil: aantal stukken dat niet te lezen was }
function leesMemo(tekst, mensen) {
  const namen = mensen.map((m) => { const w = woorden(m.naam); return { id: m.id, voor: w[0], rest: new Set(w.slice(1)) }; }).filter((n) => n.voor);
  const er = new Map(), extra = new Map(), weg = new Set(), noemt = new Set(), kaal = new Set(), onder = new Set(), dubbel = new Set(), twijfel = new Set();
  let vuil = 0, kop = null, blijft = false;
  const ruw = String(tekst || '').slice(0, MEMO_LANG + 1).normalize('NFC');
  if (ruw.length > MEMO_LANG || /(?:…|\.\.\.)[ \t]*$/m.test(ruw)) vuil++;   // afgekapt, of een regel die de patiëntcontrole tegenhield: er kan nog iemand staan
  const zet = (n, soort, deel, isExtra) => {
    if (er.has(n) || weg.has(n)) { dubbel.add(n); return; }
    if (soort === 'weg') weg.add(n); else { er.set(n, deel); if (isExtra) extra.set(n, deel); }
  };
  // Regels komen soms aan elkaar geplakt ("AnneIrene") of met een spatie ertussen binnen; elke kop ("Vrij:", "Ass:", "Telefoon:") begint daarom zelf een regel.
  const tekst2 = ruw.replace(/…|(?<=^|\s)[:;]-?[()]+(?=\s|$)/gm, ' ').replace(/\bin plaats van\b|\bi\.?p\.?v\b\.?/gi, 'ipv').replace(/\bt\s*\/\s*m\b|\btot en met\b/gi, 'tm').replace(/\bv\s?[./]?\s?a\.?(?=\s*\d)/gi, 'vanaf').replace(/(\d[:.]\d{2}(?:\s*(?:uur|u))?)\s+[-–]\s+(?=\d{1,2}[:.]\d{2})/gi, '$1-').replace(TM_DAG, 'tmdag').replace(/(?<=\p{Ll}{2})(?=\p{Lu}\p{Ll})/gu, '\n').replace(/((?:\p{L}+[ \t]+){0,3}\p{L}+)[ \t]*:(?!\d)/gu, (_, k) => {
    const w = k.split(/[ \t]+/); let i = w.length - 1; while (i > 0 && bekend(norm(w[i])) && bekend(norm(w[i - 1])) && !AFWEZIG.has(norm(w[i - 1]))) i--;
    if ((i > 0 && AFWEZIG.has(norm(w[i]))) || namen.some((y) => y.voor === norm(w[i]))) return _;   // "Mia vrij: tandarts", "Mia, Ella: vrij": hoort bij die namen en is geen kop voor de regels eronder
    return w.slice(0, i).join(' ') + '\n' + w.slice(i).join(' ') + ':';
  });
  tekst2.split(/[\r\n|;•]+/).forEach((regel) => {
    let inhoud = regel;
    const m = /^\s*([^:\d]{2,60}):(?!\d)(.*)$/.exec(regel);
    if (m) {
      const w = woorden(m[1]), af = w.some((x) => AFWEZIG.has(x)), och = w.some((x) => OCHTEND.has(x)), mid = w.some((x) => MIDDAG.has(x));
      kop = !w.length || !w.every(bekend) || (och && mid) || (af && (och || mid || w.some((x) => AANWEZIG.has(x)))) ? { vreemd: true } : af ? { af } : { er: true, deel: och ? 'ochtend' : mid ? 'middag' : '', extra: w.some((x) => ERBIJ.has(x)) };   // "Telefoon: Anne" is een taak, geen rooster
      namen.forEach((y) => { if (w.includes(y.voor)) { noemt.add(y.id); twijfel.add(y.id); vuil++; } });   // "Mia: ziek", "Mia, Ella: vrij": over haar staat hier iets wat niet zeker te lezen is
      inhoud = m[2]; blijft = !/\p{L}/u.test(inhoud);   // een kale kop geldt voor de regels eronder
    } else if (!blijft && /\p{L}/u.test(regel)) kop = null;
    // "Abel Anne Mariska", "Abel, Anne Mariska" (minstens drie; met komma's hooguit één vergeten) of "Abel-Anne": staan er alleen verschillende voornamen, dan is het een lijst; met één ander woord erbij niet
    const los = norm(inhoud).split(/[^a-z0-9]+/).filter(Boolean);
    if ((/^[\p{L}\s-]+$/u.test(inhoud) || (/^[\p{L}\s,]+$/u.test(inhoud) && (inhoud.match(/\p{L}\s+\p{L}/gu) || []).length === 1)) && (los.length > 2 || (los.length === 2 && inhoud.includes('-'))) && new Set(los).size === los.length && los.every((x) => namen.some((y) => y.voor === x))) inhoud = los.join(',');
    const stukken = [];
    inhoud.split(/([,/+&]|\.(?=\s|$)|\s[-–]\s|\ben\b)/i).forEach((x, i, alle) => { if (i % 2 || !/[\p{L}\d]/u.test(x)) return; stukken.push(Object.assign(stukLees(x, namen, noemt), { via: /^(?:en|\+|&)$/i.test(String(alle[i - 1] || '')) })); });
    stukken.forEach((g, i) => {
      const v = stukken[i - 1];
      if (!g.wie.length && !g.vreemd && v && v.wie.length && (g.tijd || g.deel) && !g.af && !g.aan) { if (v.af) v.vreemd = true; v.deel = ''; g.tijd = false; g.klaar = true; }   // "Irene 8-12 en 13-17" = de hele dag
      if (g.af && !g.wie.length && v && v.wie.length && !v.af) v.vreemd = true;   // "Jolien - vrij": hoort bij de naam ervoor
      // "Mia, Ella ochtend": geldt dat ook voor Mia?
      if (g.deel && !g.tijd && !g.af && !g.vast && g.wie.length) for (let j = i - 1; j >= 0; j--) { const y = stukken[j]; if (y.wie.length !== 1 || y.vreemd || y.af || y.aan || y.deel || y.tijd) break; y.vreemd = true; }
      // "Vrij Anne, Irene, Kim" zonder dubbele punt: Anne is vrij, van de andere twee is het niet te zeggen. "Morgen Anne, Irene, Kim": van alle drie niet
      if (g.voorop && !g.ipv && (g.af || (g.vreemd && g.wie.length))) for (let j = i + 1; j < stukken.length; j++) { const y = stukken[j]; if (y.wie.length !== 1 || y.vreemd || y.af || y.aan || y.deel || y.tijd) break; y.vreemd = true; }
      if (!g.af || g.vreemd || g.wie.length !== 1) return;
      // "Anne en Kim vrij" = allebei; "Anne, Irene, Kim vrij" kan twee dingen zijn: Kim is vrij, de rest blijft zoals Aurore zegt
      let samen = g.via && !g.deel;
      for (let j = i - 1; j >= 0; j--) { const y = stukken[j]; if (y.wie.length !== 1 || y.vreemd || y.af || y.aan || y.deel || y.tijd) break; if (samen) y.af = true; else y.vreemd = true; samen = samen && y.via; }
    });
    stukken.forEach((g) => {
      g.wie.forEach((n) => noemt.add(n.id));
      if (g.klaar) return;
      if (g.vreemd || (kop && kop.vreemd) || (g.tmdag && !g.af && !(kop && kop.af))) { vuil++; g.wie.forEach((n) => twijfel.add(n.id)); return; }
      if (g.ipv) { if (kop && kop.af) { vuil++; return; } zet(g.wie[0].id, 'er', '', true); zet(g.wie[1].id, 'weg'); return; }   // "Belinda ipv Mariska"
      if (!g.wie.length) { if (g.af) vuil++; return; }   // los groepswoord
      const n = g.wie[0].id, af = g.af || (kop && kop.af && !g.aan), deel = g.deel || (kop && kop.deel) || '';
      if (af && deel) zet(n, 'er', deel === 'ochtend' ? 'middag' : 'ochtend');   // "Kim ochtend vrij" = ze werkt 's middags
      else if (af) zet(n, 'weg');
      else { zet(n, 'er', deel, g.extra || !!(kop && kop.extra)); if (!g.deel && !g.tijd) kaal.add(n); if (kop && kop.er && !kop.extra) onder.add(n); }
    });
  });
  dubbel.forEach(() => vuil++);
  [...dubbel, ...twijfel].forEach((n) => { er.delete(n); extra.delete(n); weg.delete(n); });   // twee keer genoemd, of ook in een stuk dat niet te lezen was: niets mee doen
  return { er, extra, weg, noemt, kaal, onder, vuil };
}

// Het begin van de dag (wv5196): de extensie stuurt alle grijze en paarse blokken, met een lege regel ertussen. Elk blok staat op zichzelf, met zijn eigen sinds (sinds_per). "Holter 1 weg" en "Fruit op je werk" gaan over niemand en
// tellen niet mee; staat er een naam in, iets wat op een naam lijkt, of viel er een regel af ("…"), dan wel.
function delen(bron, namen) {
  if (bron.plek !== 'blok') return [bron];
  const voor = namen.map((m) => woorden(m.naam)[0]).filter(Boolean);
  return bron.tekst.split('\n\n').map((tekst, i) => Object.assign({}, bron, { tekst }, Array.isArray(bron.sinds_per) ? { sinds_ms: bron.sinds_per[i] } : {})).filter(({ tekst: t }) => /…|\.\.\.[ \t]*$/m.test(t) || woorden(t.replace(/(?<=\p{Ll}{2})(?=\p{Lu}\p{Ll})/gu, ' ')).some((x) => voor.some((v) => v === x || (v.length > 3 && x.length > 2 && scheelt1(v, x)))));
}

// ── de basis: Aurore en het artsenrooster ──
const later = (dag, ms) => !!dag && dag > new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });   // Aurore op een latere dag bijgewerkt dan deze memotekst er kwam
// d = { vandaag, nu: ms, van, dagen (1–21), config: team.json of null, memo: (dag) → [{ plek: 'memo'|'blok', tekst, gezien_ms, sinds_ms? }], één zo'n object of null, fout? }
// → { dagen: [team], verschillen: [{ dag, wie, naam, soort: memo_wel|memo_niet|memo_tegen, op }], weg: [{ wie, naam, dagen, zin }], memo: [{ dag, plekken, namen, lijst, vuil, tegen }] = alleen tellingen,
//   afwezig: [{ datum, feest: naam of null, mensen: [{ wie, naam, waarom: verlof soort | school | les | stage | bekend | memo, tot: laatste dag of null, deel: een deel van de dag, stand, zin }] }] }
function teams(db, d) {
  const { beeld: b } = B.beeld(db, { vandaag: d.vandaag, nu: new Date(d.nu).toISOString(), fout: d.fout }), stand = V.metaLees(db, 'stand', null), ar = V.metaLees(db, 'artsenrooster', null) || { dagen: {} }, inst = stand.instel || {}, perCode = new Map(Object.entries(inst.initialen || {}).map(([k, c]) => [c, k])), opId = new Map(stand.personen.concat(stand.eruit || []).map((p) => [p.sleutel, p]));
  const nul = Date.parse(b.van), auroreOk = d.nu - Date.parse(b.aurore_op) <= AURORE_MAX && Date.parse(b.aurore_op) <= d.nu + UUR, artsenOk = !!b.artsenrooster_op && d.nu - Date.parse(b.artsenrooster_op) <= ARTSEN_MAX;
  const regels = (d.config && Array.isArray(d.config.weg) ? d.config.weg : []).filter((x) => x && opId.has(x.wie) && V.goed(x.van) && (!x.tot || V.goed(x.tot)) && V.goed(x.gezet)), verschillen = [], gelezen = [], wegLijst = new Map(), uit = [], afwezig = [];
  for (let k = 0, dag = d.van; k < Math.max(1, Math.min(21, d.dagen || 1)); k++, dag = V.plus(dag, 1)) {
    const i = Math.round((Date.parse(dag) - nul) / 86400000), team = { datum: dag, gezien_op: b.aurore_op, groepen: [], zeker: false };
    const thuis = { datum: dag, feest: V.feest(dag), mensen: [] };
    uit.push(team); afwezig.push(thuis);
    if (i < 0 || i >= b.n) continue;
    const vast = !V.feest(dag) && V.weekdag(dag) < 5, er = new Map(), laatst = new Map();
    b.mensen.filter((m) => m.groep !== 'huisarts' && V.inDienst(opId.get(m.id), dag)).forEach((m) => {
      const p = opId.get(m.id), r = V.roosterOp(p, dag), verlof = m.verlof.filter((v) => v.stand === 'goedgekeurd' && v.dagen.some((x) => x[0] === i)), vrij = verlof.reduce((n, v) => n + v.dagen.filter((x) => x[0] === i).reduce((q, x) => q + (x[1] || 0), 0), 0);
      laatst.set(m.id, [r && String(r.gemaakt || '').slice(0, 10)].concat(verlof.map((v) => v.ingevoerd)).filter(Boolean).sort().pop() || null);
      if (!m.werk[i] || m.elders[i] || m.werk[i] - vrij <= 100) return;   // rooster min goedgekeurd verlof; tot een uur over = vrij
      const w = regels.find((x) => x.wie === m.id && x.van <= dag && (!x.tot || dag <= x.tot) && !(r && String(r.gemaakt || '').slice(0, 10) > x.gezet));
      if (w) { const y = wegLijst.get(m.id) || { wie: m.id, naam: m.naam, dagen: [], zin: String(w.zin || '').slice(0, 160) }; y.dagen.push(dag); wegLijst.set(m.id, y); return; }
      er.set(m.id, '');
    });
    // artsen uit het artsenrooster: in loondienst via hun code, vaste waarnemers via buiten_vast, anderen met voor- en achternaam. Een onbekende code of een los woord is geen naam.
    const artsen = new Map();
    if (vast && artsenOk) (ar.dagen[dag] || []).forEach((t) => {
      const x = B.titelLees(t); if (!x) return;
      const p = opId.get(perCode.get(x.code)), naam = p ? p.naam : x.naam ? (/^\p{Lu}[\p{L}'’.-]*(?: [\p{L}'’.-]+)+$/u.test(x.naam) ? x.naam : null) : (inst.buiten_vast || {})[x.code];
      if (!naam) return;
      if (p && V.inDienst(p, dag) && b.mensen.some((m) => m.id === p.sleutel && m.verlof.some((v) => v.stand === 'goedgekeurd' && v.dagen.some((y) => y[0] === i && !(y[1] < m.werk[i] - 100))))) return;   // twee bronnen spreken elkaar tegen: niet tonen
      const deel = x.deel === 'dag' ? '' : x.deel; artsen.set(naam, artsen.has(naam) && artsen.get(naam) !== deel ? '' : deel);
    });
    // de memo erbovenop: alleen voor wie in dienst is en geen arts is (artsen: het artsenrooster)
    const bronnen = (vast && d.memo ? [].concat(d.memo(dag) || []) : []).filter((m) => m.tekst && m.gezien_ms <= d.nu + UUR && d.nu - m.gezien_ms <= MEMO_MAX);
    if (bronnen.length) {
      const kan = b.mensen.filter((m) => m.groep !== 'huisarts' && V.inDienst(opId.get(m.id), dag)), groepVan = new Map(kan.map((m) => [m.id, m.groep])), naamVan = new Map(kan.map((m) => [m.id, m.naam]));
      const arts = new Set([...artsen.keys(), ...b.mensen.filter((m) => m.groep === 'huisarts' && V.inDienst(opId.get(m.id), dag)).map((m) => m.naam)]), namen = kan.concat([...arts].map((naam) => ({ id: 'arts:' + naam, naam })));
      const lees = bronnen.flatMap((m) => delen(m, namen)).map((m) => {
        const l = leesMemo(m.tekst, namen), wie = [...l.er.keys()].filter((id) => groepVan.has(id)), tel = (s) => wie.filter((id) => s.has(id)).length, n = wie.length, blok = m.plek === 'blok';
        // Een lijst van wie er is. Vanaf drie namen: in de memo zonder tijd of onder een kop; in een blok mag er één met een tijd bij ("Mariska tot 11 uur, Abel, Anne").
        const lijst = n >= 3 && (tel(l.onder) >= 3 || tel(l.kaal) >= (blok ? 2 : 3));
        // Twee namen (wv5196; op 28 t/m 31-12-2026 was zo'n lijstje vier van de vier keer precies wie er is) kunnen ook een taak of wie er vrij is zijn. Dus alleen als de hele tekst te lezen was, het assistentes
        // zijn (een POH helpt mee: "Kim en Abel") en Aurore minstens een van die assistentes die dag ook heeft staan.
        const paar = n === 2 && !l.vuil && (tel(l.onder) === 2 || tel(l.kaal) >= (blok ? 1 : 2)) && wie.every((id) => ['assistent', 'poh'].includes(groepVan.get(id))) && wie.some((id) => groepVan.get(id) === 'assistent' && er.has(id));
        return Object.assign(l, { plek: m.plek, wie, lijst, paar, sinds: Number.isFinite(m.sinds_ms) ? Math.min(m.sinds_ms, m.gezien_ms) : m.gezien_ms, op: new Date(m.gezien_ms).toISOString() });
      });
      // Staat iemand van het tweetal elders als weg, of staat dit tweetal niet helemaal in een lijst van elders, dan is niet te zeggen wat dit tweetal betekent.
      const goedPaar = lees.filter((l) => l.paar && !lees.some((x) => x !== l && (l.wie.some((id) => x.weg.has(id)) || ((x.lijst || x.paar) && !l.wie.every((id) => x.wie.includes(id))))));
      goedPaar.forEach((l) => { l.lijst = true; });
      const op = bronnen.map((m) => new Date(m.gezien_ms).toISOString()).sort()[0], vuil = lees.reduce((n, l) => n + l.vuil, 0), genoemd = new Set(lees.flatMap((l) => [...l.noemt]).filter((id) => groepVan.has(id)));
      const mag = (id, l) => !later(laatst.get(id), l.sinds), zeg = (id, soort) => verschillen.push({ dag, wie: id, naam: naamVan.get(id), soort, op });
      let tegen = 0;
      genoemd.forEach((id) => {
        if (lees.some((l) => l.noemt.has(id) && !l.er.has(id) && !l.weg.has(id))) return;   // ergens genoemd in een stuk dat niet te lezen was: niets mee doen
        const ja = lees.filter((l) => l.er.has(id) && mag(id, l)), nee = lees.some((l) => l.weg.has(id) && mag(id, l)), delen = new Set(ja.map((l) => l.er.get(id)).filter(Boolean)), deel = [...delen][0] || '';
        if ((ja.length && nee) || delen.size > 1) { tegen++; zeg(id, 'memo_tegen'); return; }
        if (nee) { if (er.delete(id)) zeg(id, 'memo_niet'); return; }
        const zeker = ja.some((l) => l.lijst || l.extra.has(id));   // een losse naam zonder "extra" is geen rooster
        if (!er.has(id) && zeker) zeg(id, 'memo_wel');
        if (zeker || (deel && er.has(id))) er.set(id, deel);
      });
      // Wie op een volledige lijst ontbreekt is er niet: alleen als alles te lezen was. Het is de lijst van de assistentes: daar is één assistente op de lijst genoeg ("Kim en Abel"); een andere groep pas als er minstens
      // twee van op een lijst van drie of meer staan (Kim is POH maar helpt ook als assistente).
      const vol = vuil ? [] : lees.filter((l) => l.lijst), raakt = (l, groep) => { const n = l.wie.filter((x) => groepVan.get(x) === groep).length; return groep === 'assistent' ? n > 0 : n > 1 && l.wie.length > 2; };
      [...er.keys()].forEach((id) => { if (!genoemd.has(id) && vol.some((l) => raakt(l, groepVan.get(id)) && mag(id, l))) { er.delete(id); zeg(id, 'memo_niet'); } });
      gelezen.push({ dag, plekken: new Set(bronnen.map((m) => m.plek)).size, namen: genoemd.size, lijst: lees.some((l) => l.lijst), vuil, tegen });   // alleen tellingen
      team.gezien_op = op > b.aurore_op ? b.aurore_op : op;
    }
    er.forEach((x, id) => { const y = wegLijst.get(id); if (!y) return; y.dagen = y.dagen.filter((q) => q !== dag); if (!y.dagen.length) wegLijst.delete(id); });   // de memo zegt dat ze er wel is
    const mensen = b.mensen.filter((m) => er.has(m.id)).map((m) => ({ groep: m.groep, naam: m.naam, dagdeel: er.get(m.id) }));
    artsen.forEach((dagdeel, naam) => mensen.push({ groep: 'huisarts', naam, dagdeel }));
    const voor = (n) => n.split(' ')[0], tel = new Map(); mensen.forEach((m) => tel.set(voor(m.naam), (tel.get(voor(m.naam)) || 0) + 1));
    const toon = (n) => (tel.get(voor(n)) > 1 ? voor(n) + ' ' + ((/\p{Lu}/u.exec(n.split(' ').slice(1).join(' ')) || [''])[0]) + '.' : voor(n)).replace(/ \.$/, '');
    team.groepen = GROEPEN.map(([id, groep]) => ({ groep, mensen: mensen.filter((m) => m.groep === id).map((m) => ({ naam: toon(m.naam), dagdeel: m.dagdeel })).sort((x, y) => x.naam.localeCompare(y.naam, 'nl')) })).filter((g) => g.mensen.length);
    team.zeker = auroreOk && vast && mensen.some((m) => m.groep !== 'huisarts');
    if (vast) b.mensen.filter((m) => m.werk[i] > 0 && V.inDienst(opId.get(m.id), dag)).forEach((m) => {
      const arts = m.groep === 'huisarts', goed = m.verlof.filter((x) => x.stand === 'goedgekeurd'), v = goed.find((x) => x.dagen.some((y) => y[0] === i && y[1] > 0)), u = goed.reduce((n, x) => n + x.dagen.filter((y) => y[0] === i).reduce((q, y) => q + y[1], 0), 0);   // aangevraagd is nog geen verlof
      const is = (o) => thuis.mensen.push(Object.assign({ wie: m.id, naam: m.naam, waarom: 'memo', tot: null, deel: false, stand: null, zin: '' }, o)), bekend = wegLijst.get(m.id);
      if (v) return is({ waarom: v.soort, tot: v.tot, deel: m.werk[i] - u > 100, stand: v.stand });
      if (arts || er.has(m.id)) return;
      if (m.elders[i]) return is({ waarom: m.elders[i] });
      if (bekend && bekend.dagen.includes(dag)) return is({ waarom: 'bekend', zin: bekend.zin });
      is({});
    });
  }
  return { dagen: uit, verschillen, weg: [...wegLijst.values()], memo: gelezen, afwezig };
}
module.exports = { teams, leesMemo, GROEPEN, AURORE_MAX, MEMO_MAX };
