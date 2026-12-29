'use strict';
// wv3685 (besluitenpagina nr 367 = 3C67, David Ja 21-11 12:41): één tik per punt van het ochtendbericht (Gedaan, Later, Klopt niet, Open).
// Puur (geen I/O): server.js leest de briefing, bewaart de standen en zet de correctierij in ochtend_buffer.
//
// Punt-model (zo gehouden dat het redactie-loket 2C59 het kan hergebruiken voor een avondeditie of een App-regel):
//   editie = '<soort>:<dag>' (nu alleen 'briefing:JJJJ-MM-DD')
//   punt   = { id, tekst, rubriek, bron } ; id = vast uit dag + platte tekst (dezelfde tekst = dezelfde id, ook na herladen)
//   stand  = 'gedaan' | 'later' | 'klopt_niet' (geen stand = open)
// Een punt is een bolletje (•, -, *). Een bolletje dat op ':' eindigt is een tussenkop van een sublijst, geen punt.
// Bron = de eerste [[vaultpad]] of [tekst](link) in het bolletje (de briefingprompt zet hem erachter); een vaultpad dat niet
// bestaat telt niet (geen Open die nergens heen gaat). Een verwijzing aan het eind ("([[pad]])") gaat uit de getoonde tekst.
// Codex-review MOET 1: punten onder een kop van een blok dat n8n er letterlijk, buiten het taalmodel om, onder zet (nu: 💶 Geld deze
// maand, met bankbedragen die nooit naar de briefingsessie mogen) zijn wel aan te tikken, maar gaan nooit mee in de correctierij.
// wv3940 (besluitenpagina nr 346 = 3C46, David Ja 22-11 18:22): bolletjes onder de kop "Gambia-weekreview" (n8n zet dat blok op
// zaterdag letterlijk onder het ochtendbericht) zijn Gambia-punten: punt.gambia = { contact } (de vette naam vooraan). Hun knoppen in
// de app: Gedaan / Laat rusten / Schrijf antwoord. Extra stand 'laat_rusten' (alleen voor Gambia-punten): sluit dat contact voor die
// week; de correctierij geeft het 6 dagen door (t/m de vrijdag erna), Gambia-punten alleen met de naam (geen bedragen of medische
// inhoud naar de briefingsessie, die 's nachts in de vault wordt samengevat).
const crypto = require('crypto');

const STANDEN = ['gedaan', 'later', 'klopt_niet', 'laat_rusten'];
const STAND_TEKST = { gedaan: 'Gedaan', later: 'Later', klopt_niet: 'Klopt niet', laat_rusten: 'Laat rusten' };
const GAMBIA_KOP = /gambia-weekreview/i;
const RUST_DAGEN = 6;   // editie van dag D telt mee in de correctierij voor D+1 .. D+6 (zaterdag -> t/m vrijdag)
const CONTACT_RE = /^\*\*([^*\n]{1,60})\*\*/;
// wv3949 (3C99): het antwoord in Davids Engels als `…` achter ✍️ aan het eind van een Gambia-regel → punt.gambia.antwoord (kopieerblok in
// de app); uit de getoonde tekst gehaald zodat het er niet dubbel staat. Nooit in de correctierij (die bewaart alleen de naam).
const ANTWOORD_RE = /\s*✍️\s*(?:Antwoord:\s*)?`([^`\n]{1,800})`\s*$/u;
const BOL_RE = /^\s*[•\-*]\s+/;
const WIKI_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/;
const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/;
// verwijzing aan het eind: ' ([[pad]])', ' — [[pad]]', ' (bron: [[pad|x]])', ' [[pad]].' ; ook een md-link in dezelfde vorm
const STAART_RE = /\s*[—–-]?\s*\(?\s*(?:bron:\s*)?(?:\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\s]+\))\s*\)?\s*([.;]?)\s*$/i;

// wv4514: de bronstaartjes uit de getoonde tekst (David 2-12: "staartje (gezien wo 2-12 07:01 in Todoist) en vaultlinks weg"). De peilzin van
// nakijk.py gaat naar punt.gezien, een wikilink midden in de zin wordt zijn naam; de bron blijft punt.bron (Open). De id blijft uit de
// volle tekst, zodat een tik van vandaag na deze wijziging bij hetzelfde punt blijft.
const GEZIEN_RE = /\s*\(\s*((?:promedico\s+)?gezien\s[^()\n]{3,160}|niet na te kijken[^()\n]{0,80})\)/gi;
function zonderStaart(t) {
  let gezien = null;
  let u = String(t || '').replace(GEZIEN_RE, function (m, g) { if (!gezien) gezien = g.trim().slice(0, 160); return ''; });
  u = u.replace(/\s*\(\s*\[\[[^\]\n]+\]\]\s*\)/g, '').replace(/\[\[(?:[^\]|\n]*\|)?([^\]\n]*)\]\]/g, function (m, x) { return String(x).split('/').pop(); });
  u = u.replace(/\s+([.;,])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  return { tekst: u || String(t || '').trim(), gezien: gezien };
}
function plat(r) {
  return String(r || '').replace(/\*\*|__|`/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, '$1')
    .replace(/\s+/g, ' ').trim();
}
function isKop(r) { return /^#/.test(r) || /^\*\*[^*]+\*\*:?$/.test(r); }
const NIET_DOOR_KOP = /geld deze maand/i;
// wv4158 (besluitenpagina nr 454 = 3C154, David Ja 25-11-2026): de kernpunten bovenaan het ochtendbericht (De drie van vandaag, Ook
// vandaag, Nieuw sinds vanochtend). punt.kern = true. Later op een kernpunt = doorschuiven naar morgen: de tekst gaat (zoals Gedaan) in de
// correctierij naar de briefing van morgen (alleen zodat het taalmodel ze niet herhaalt), en de pod zet ze morgen zelf bovenaan als
// blok "Van gisteren" in het punt-model (metDoor; Codex-ontwerpreview MOET 1: bovenaan met vaste code, niet via het taalmodel). Ze blijven
// daar tot David een andere tik geeft (Gedaan/Klopt niet/Open); nog eens Later = de dag erna weer. Later op een ander punt blijft zoals het was.
// MOET 2: geen grens van vijf; DOOR_MAX is alleen een vangnet.
// wv4514 (David 2-12-2026, twee takken): de kop "Vandaag" is ook een kernkop (Later = doorschuiven naar morgen, zoals bij De drie).
const KERN_KOP = /^[^\p{L}]*(de drie van vandaag|vandaag|ook vandaag|nieuw sinds vanochtend|van gisteren)\s*$/iu;
const DOOR_MAX = 20, DOOR_KOP = 'Van gisteren';
function isKernRubriek(r) { return KERN_KOP.test(String(r || '')); }

// veilig vaultpad: relatief, geen '..', geen protocol
function vaultPad(p) {
  p = String(p || '').trim().replace(/^\/+/, '').replace(/\.md$/i, '');
  if (!p || p.length > 300 || /(^|\/)\.\.(\/|$)/.test(p) || /^[a-z]+:/i.test(p) || /[\u0000-\u001f]/.test(p)) return null;
  return p;
}
function bronVan(r, bestaat) {
  const w = WIKI_RE.exec(r);
  if (w) {
    const pad = vaultPad(w[1]);
    if (pad && (!bestaat || bestaat(pad))) return { soort: 'pagina', pad: pad, naam: (w[2] || pad.split('/').pop()).trim().slice(0, 120) };
  }
  const l = LINK_RE.exec(r);
  if (l && /^(https:\/\/|\/)/i.test(l[2])) return { soort: 'link', url: l[2].slice(0, 500), naam: plat(l[1]).slice(0, 120) };
  return null;
}
function puntId(dag, tekst) {
  return 'p' + crypto.createHash('sha256').update(String(dag) + '|' + plat(tekst).toLowerCase()).digest('hex').slice(0, 12);
}

// tekst (markdown van de briefing) -> { blokken: [{ md } | { punt }], punten: [...] }
function punten(tekst, dag, o) {
  o = o || {};
  const regels = String(tekst || '').split('\n');
  const blokken = [], uit = [], gezien = {};
  let md = [], rubriek = null, nietDoor = false, gambia = false;
  const sluit = function () { if (md.length) { const s = md.join('\n').replace(/^\n+|\n+$/g, ''); if (s) blokken.push({ md: s }); md = []; } };
  for (const ruw of regels) {
    const r = ruw.trim();
    if (r && isKop(r)) { rubriek = plat(r).replace(/:$/, '').slice(0, 80); nietDoor = NIET_DOOR_KOP.test(rubriek); gambia = GAMBIA_KOP.test(rubriek); }
    if (!BOL_RE.test(ruw) || !r) { md.push(ruw); continue; }
    const zin = r.replace(BOL_RE, '');
    const p = plat(zin);
    if (!p || /:$/.test(p)) { md.push(ruw); continue; }   // tussenkop van een sublijst
    const bron = bronVan(zin, o.bestaat);
    const st = zonderStaart((bron ? zin.replace(STAART_RE, '$1') : zin).trim() || zin);   // wv4514
    const getoond = st.tekst;
    let id = puntId(dag, p);
    gezien[id] = (gezien[id] || 0) + 1;
    if (gezien[id] > 1) id += '-' + gezien[id];
    const punt = { id: id, tekst: getoond.slice(0, 1200), rubriek: rubriek, bron: bron };
    if (st.gezien) punt.gezien = st.gezien;   // wv4514
    if (nietDoor) punt.niet_door = true;
    else if (!gambia && isKernRubriek(rubriek)) punt.kern = true;   // wv4158
    if (gambia) {
      // Codex MOET 2: alleen een vette naam vooraan telt als contact; anders naamloos ('') - nooit vrije berichttekst als naam
      // (die zou na een tik alsnog in de correctierij naar de briefingsessie gaan)
      const c = CONTACT_RE.exec(zin), naam = c ? plat(c[1]).replace(/[\s:—–-]+$/, '') : '';
      punt.gambia = { contact: naam && naam.length <= 60 ? naam : '' };
      const a = ANTWOORD_RE.exec(punt.tekst);
      if (a) { punt.gambia.antwoord = a[1].trim(); punt.tekst = punt.tekst.slice(0, a.index).trim() || punt.tekst; }
    }
    sluit();
    blokken.push({ punt: punt });
    uit.push(punt);
  }
  sluit();
  return { blokken: blokken, punten: uit };
}

// standen-opslag: { versie: 1, edities: { 'briefing:JJJJ-MM-DD': { punten: { id: { stand, t, tekst } }, buffer: { ok, t } } } }
function editieSleutel(soort, dag) { return soort + ':' + dag; }
function snoei(m, nuMs, dagen) {
  const grens = new Date(nuMs - (dagen || 14) * 86400000).toISOString().slice(0, 10);
  Object.keys(m.edities || {}).forEach(function (k) { if (String(k.split(':')[1] || '') < grens) delete m.edities[k]; });
  return m;
}
function zetStand(m, sleutel, punt, stand, nuMs) {
  m.edities = m.edities || {};
  const e = m.edities[sleutel] = m.edities[sleutel] || { punten: {} };
  e.punten = e.punten || {};
  const oud = e.punten[punt.id] ? e.punten[punt.id].stand : null;
  // niet_door (MOET 1): de tekst wordt niet eens bewaard, alleen de stand; Gambia-punt (wv3940): alleen de naam
  if (stand) e.punten[punt.id] = punt.niet_door ? { stand: stand, t: new Date(nuMs).toISOString(), niet_door: true }
    : punt.gambia ? { stand: stand, t: new Date(nuMs).toISOString(), gambia: String(punt.gambia.contact || '').slice(0, 80) }
    : Object.assign({ stand: stand, t: new Date(nuMs).toISOString(), tekst: plat(punt.tekst).slice(0, 400) }, stand === 'later' && punt.kern ? { door: true } : {});   // wv4158
  else delete e.punten[punt.id];
  return oud;
}
function standenVan(m, sleutel) {
  const e = m && m.edities && m.edities[sleutel];
  const s = {};
  if (e && e.punten) Object.keys(e.punten).forEach(function (id) { if (STANDEN.indexOf(e.punten[id].stand) >= 0) s[id] = e.punten[id].stand; });
  return s;
}
function dagPlus(dag, n) {
  const d = new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000);
  return d.toISOString().slice(0, 10);
}
// wv3940: lopende Laat rusten (Gambia) uit de edities van de laatste RUST_DAGEN dagen t/m dag; [{ contact, tot }] (tot = laatste dag
// waarop de briefing hem nog kent), per contact de laatste
function rustLopend(m, dag) {
  const uit = {}, grens = dagPlus(dag, -(RUST_DAGEN - 1));
  Object.keys((m && m.edities) || {}).forEach(function (k) {
    const kd = String(k.split(':')[1] || '');
    if (k.split(':')[0] !== 'briefing' || kd < grens || kd > dag) return;
    const pt = (m.edities[k] && m.edities[k].punten) || {};
    Object.keys(pt).forEach(function (id) {
      const x = pt[id];
      if (x && x.stand === 'laat_rusten' && x.gambia) {
        const tot = dagPlus(kd, RUST_DAGEN);
        if (!uit[x.gambia] || uit[x.gambia].tot < tot) uit[x.gambia] = { contact: x.gambia, tot: tot };
      }
    });
  });
  return Object.keys(uit).sort().map(function (c) { return uit[c]; });
}
// de rij voor de briefing van de volgende dag: alleen Gedaan en Klopt niet (Later = gewoon open laten), plus (wv3940) Gambia-contacten
// met Gedaan van die dag en lopende Laat rusten van de laatste 6 dagen, alleen met naam; '' = niets door te geven
function correctieTekst(m, sleutel, dag) {
  const e = m && m.edities && m.edities[sleutel];
  const r = { gedaan: [], klopt_niet: [] }, gGedaan = [], door = doorVan(m, volgendeDag(dag));   // wv4158: alles wat nog doorschuift
  if (e && e.punten) Object.keys(e.punten).forEach(function (id) {
    const x = e.punten[id];
    if ('gambia' in x) { if (x.stand === 'gedaan' && x.gambia) gGedaan.push(x.gambia); return; }
    if (r[x.stand] && !x.niet_door && x.tekst) r[x.stand].push(x);
  });
  const rust = rustLopend(m, dag);
  if (!r.gedaan.length && !r.klopt_niet.length && !gGedaan.length && !rust.length && !door.length) return '';
  const regel = function (x) { return '- ' + x.tekst; };
  const delen = ['David tikte in het ochtendbericht van ' + dag + ' (zijn eigen knoppen):'];
  // Codex ZOU (ronde 2): Gambia vooraan, zodat de afkap op 3500 tekens nooit een lopende Laat rusten wegknipt
  if (gGedaan.length) delen.push('Gambia-weekreview, afgehandeld (niet meer als open melden):\n' + gGedaan.map(function (c) { return '- ' + c; }).join('\n'));
  if (rust.length) delen.push('Gambia, laat rusten (David sloot dit contact voor deze week: begin niet opnieuw over wat in de review stond en vraag er niet naar; komt er iets wezenlijk nieuws, zoals een noodgeval, noem dat in een halve zin):\n' + rust.map(function (x) { return '- ' + x.contact + ' (t/m ' + x.tot + ')'; }).join('\n'));
  // wv4158 (3C154): vóór Klopt niet/Gedaan, zodat de afkap op 3500 tekens ze niet wegknipt; hooguit DOOR_MAX, op tijd van de tik
  if (door.length) delen.push('Doorgeschoven naar vandaag (David tikte Later bij deze punten bovenaan het ochtendbericht van ' + dag + '; de app zet ze zelf bovenaan onder de kop "Van gisteren"): neem ze NIET nog eens op als bolletje en tel ze niet mee in De drie van vandaag. Zegt een bron van vannacht er iets nieuws over (bijvoorbeeld dat het al gebeurd is), zeg dat dan in een halve zin.\n' +
    door.map(function (x) { return '- ' + String(x.tekst).slice(0, 300); }).join('\n'));
  if (r.klopt_niet.length) delen.push('Klopt niet (niet opnieuw zo melden; is de bron vannacht veranderd, zeg dan in een halve zin wat er nieuw is):\n' + r.klopt_niet.map(regel).join('\n'));
  if (r.gedaan.length) delen.push('Gedaan (niet meer als open melden):\n' + r.gedaan.map(regel).join('\n'));
  let t = delen.join('\n\n');
  if (t.length > 3500) t = t.slice(0, 3500) + '\n…';
  return t;
}
function volgendeDag(dag) { return dagPlus(dag, 1); }
function doorSorteer(l) { return l.slice().sort(function (a, b) { return String(a.t).localeCompare(String(b.t)); }).slice(0, DOOR_MAX); }
// wv4158: de doorgeschoven kernpunten die nog openstaan, oudste tik eerst: [{ tekst, sinds }]. Een punt blijft doorschuiven tot David
// er in een latere editie een andere tik op geeft (Gedaan, Klopt niet, of Later op een gewoon punt), ook als hij een dag niet tikt
// (MOET 1: niet stil verdwijnen); hooguit DOOR_DAGEN terug (daarna valt hij af, de snoei bewaart 14 dagen). Herkend op de platte tekst
// (de pod zet hem morgen letterlijk zo terug).
const DOOR_DAGEN = 7;
function doorVan(m, dag) {
  const open = new Map(), grens = dagPlus(dag, -DOOR_DAGEN);
  Object.keys((m && m.edities) || {}).sort().forEach(function (k) {
    const kd = String(k.split(':')[1] || '');
    if (k.split(':')[0] !== 'briefing' || kd < grens || kd >= dag) return;
    const pt = (m.edities[k] && m.edities[k].punten) || {};
    Object.keys(pt).forEach(function (id) {
      const x = pt[id];
      if (!x || x.niet_door || 'gambia' in x || !x.tekst) return;
      const t = plat(x.tekst).slice(0, 400);
      if (x.stand === 'later' && x.door === true) open.set(t, { tekst: t, t: x.t, sinds: open.has(t) ? open.get(t).sinds : kd });
      else open.delete(t);
    });
  });
  return doorSorteer(Array.from(open.values())).filter(function (x) { return !voorbij(x.tekst, dag); })
    .map(function (x) { return { tekst: x.tekst, sinds: x.sinds }; });
}
// wv4938 (David 21-12-2026 over "Reserveer de tafel voor Cynthia's verjaardagsdiner zo 20-12": "Reserveer voor gister een tafel" — je
// moet zulke lijsten pro-actiever doorwerken): een doorgeschoven punt dat bij een moment hoort dat al voorbij is, schuift niet meer door.
// Vaste code, bewust smal: alle datums in de tekst liggen vóór dag, er staat een moment-woord in (diner, reis, afspraak, reserveren …),
// geen geld- of termijnwoord, en geen datum staat direct na een termijn- of herkomstwoord (vóór, uiterlijk, t/m, van, sinds, mailde …).
// Een verstreken termijn (betalen, indienen, antwoorden vóór een datum) blijft dus staan; twijfel = blijft staan.
const VB_DATUM_RE = /(^|[^\d\/-])(?:(?:ma|di|wo|do|vr|za|zo|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\.?\s+)?(\d{1,2})-(\d{1,2})(?:-(\d{4}))?(?![\d\/-])|(^|[^\d])(?:(?:ma|di|wo|do|vr|za|zo|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\.?\s+)?(\d{4})-(\d{2})-(\d{2})(?![\d])/gi;
const VB_MOMENT = /reserv|tafel|diner|etentje|lunch|ontbijt|feest|verjaardag|jarig|borrel|uitje|reis|vakantie|weekend|vertrek|vlucht|trein|hotel|afspraak|bezoek|wedstrijd|voorstelling|concert|kerst|oud ?en ?nieuw|meenemen|neem\b.*\bmee|cadeau|kaartjes|tickets|bruiloft|uitvaart|webinar|scholing|cursus|vergadering|overleg|bijeenkomst|kerstmarkt|excursie|optreden/i;
const VB_HOUD = /betal|factu|€|bedrag|belasting|aangifte|premie|incasso|overmak|declar|salaris|loon|pensioen|termijn|deadline|uiterlijk|uiterst|verloopt|verlopen|verstreken|achterstal|te laat|aanmaning|herinnering|opzeg|indien|inlever|rooster|dienst|waarne|personeel|medewerker|contract|sollicit|verzuim|ziek|restitu|terugbeta|terugvorder|terugkrijg|annule|claim|retour|klacht|schade|verzeker/i;   // Codex r2 MOET 2: diensten en personeel nooit
const VB_VOOR = /(vóór|voor|uiterlijk|uiterst|deadline|termijn|t\/m|tot en met|tot|vanaf|sinds|van|d\.d\.|per|na|mailde|belde|appte|stuurde|schreef|vroeg|kwam|ontvangen|gemaild|gebeld|gestuurd|binnen)\s*[:,]?\s*$/i;
const VB_TERUG = 30;
const VB_ANDERS = /\d{1,2}[\/.]\d{1,2}|(?<![\d-])\d{1,2}-\d{1,2}-\d{2}(?![\d-])|\d{1,2}\s*(jan|feb|mrt|maart|apr|mei|jun|jul|aug|sep|okt|nov|dec)|morgen|overmorgen|volgende week|verplaatst|verschoven|uitgesteld/i;
function voorbij(tekst, dag) {
  const t = plat(tekst), v = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dag || ''));
  if (!v || !t || !VB_MOMENT.test(t) || VB_HOUD.test(t)) return false;
  if (VB_ANDERS.test(t)) return false;   // Codex r6 MOET 1: een datum in een andere schrijfwijze (22/12, 22.12, 22 december) = niet zeker
  const nu = Date.UTC(Number(v[1]), Number(v[2]) - 1, Number(v[3]));
  let n = 0, re = new RegExp(VB_DATUM_RE.source, 'gi'), m;
  while ((m = re.exec(t)) !== null) {
    const iso = !!m[6], d = Number(iso ? m[8] : m[2]), mn = Number(iso ? m[7] : m[3]), jr = iso ? Number(m[6]) : (m[4] ? Number(m[4]) : null);
    const begin = m.index + (iso ? m[5] : m[1]).length;
    const ervoor = t.slice(Math.max(0, begin - 24), begin);
    if (VB_VOOR.test(ervoor)) return false;
    if (mn < 1 || mn > 12 || d < 1 || d > 31) continue;
    let best = null;
    (jr ? [jr] : [Number(v[1]) - 1, Number(v[1]), Number(v[1]) + 1]).forEach(function (j) {
      const x = Date.UTC(j, mn - 1, d);
      if (new Date(x).getUTCDate() !== d) return;
      const k = Math.round((x - nu) / 86400000);
      if (best === null || Math.abs(k) < Math.abs(best)) best = k;
    });
    if (best === null) continue;
    if (best >= 0) return false;
    if (!jr && best < -VB_TERUG) return false;   // Codex r1 MOET 2: zonder jaartal (01-07 in december) is het jaar niet zeker: blijft staan
    n++;
  }
  return n > 0;
}
// wv4868 (David 16-12-2026: "Dat hebben we al gedaan. En jij hebt al 3x beloofd dat je eea zo aanpast dat je altijd controleert wat er al
// gedaan is."): een doorgeschoven punt kwam drie ochtenden terug onder Van gisteren, terwijl David hetzelfde actiepunt (de Actie-Bewaker
// zet elk ochtendberichtpunt als rij in actie_state) al in zijn actielijstje had afgevinkt. Afrondingstoets met vaste code: een
// doorgeschoven punt valt weg als een actie_state-rij met status afgerond of genegeerd (Laten vallen) hetzelfde zegt (zelfde platte tekst,
// of actieLijkt: dezelfde maat als in_lijst van wv4506) en op of na de dag van zijn eerste Later dicht ging (laatst_gecheckt, anders
// updatedAt). Zo verbergt een oude, dichte gelijkende actie nooit een nieuw punt. rijen: [{ actie, status, laatst_gecheckt, updatedAt }].
// Geen rijen (n8n niet te lezen) = alles blijft staan: liever één keer te veel dan stil weg.
const DICHT_STATUS = new Set(['afgerond', 'genegeerd']);
function zonderDicht(door, rijen) {
  if (!Array.isArray(door) || !door.length || !Array.isArray(rijen) || !rijen.length) return door;
  const dicht = [];
  rijen.forEach(function (r) {
    if (!r || !DICHT_STATUS.has(String(r.status || '')) || !r.actie) return;
    const lg = /^\d{4}-\d{2}-\d{2}$/.test(String(r.laatst_gecheckt || '')) ? String(r.laatst_gecheckt) : String(r.updatedAt || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lg)) return;
    dicht.push({ p: plat(r.actie).toLowerCase(), w: actieWoorden(r.actie), dag: lg });
  });
  if (!dicht.length) return door;
  return door.filter(function (d) {
    const p = plat(d && d.tekst).toLowerCase(), w = actieWoorden(d && d.tekst), sinds = String((d && d.sinds) || '');
    return !dicht.some(function (x) { return x.dag >= sinds && (x.p === p || actieLijkt(w, x.w)); });
  });
}
// wv4158: zet de doorgeschoven punten als blok "Van gisteren" bovenaan het punt-model van vandaag: vóór de kop De drie van vandaag (of
// Nieuw sinds vanochtend / Ook vandaag) als die er is, anders helemaal bovenaan. Het zijn gewone kernpunten van vandaag (id uit dag +
// tekst), dus Gedaan / Later / Klopt niet / Open werken zoals bij elk punt. Staat dezelfde tekst al in het bericht, dan niet nog eens.
function metDoor(model, door, dag) {
  if (!model || !Array.isArray(door) || !door.length) return model;
  const ids = new Set(model.punten.map(function (p) { return p.id; }));
  const nieuw = [];
  door.forEach(function (d) {
    const id = puntId(dag, d.tekst);
    if (ids.has(id)) return;
    ids.add(id);
    nieuw.push({ id: id, tekst: String(d.tekst).slice(0, 1200), rubriek: DOOR_KOP, bron: null, kern: true, door_van: d.sinds || dagPlus(dag, -1) });
  });
  if (!nieuw.length) return model;
  const blok = [{ md: '**' + DOOR_KOP + '**' }].concat(nieuw.map(function (p) { return { punt: p }; }));
  const blokken = model.blokken.slice();
  let gezet = false;
  for (let i = 0; i < blokken.length && !gezet; i++) {
    if (blokken[i].md == null) continue;
    const regels = String(blokken[i].md).split('\n');
    const k = regels.findIndex(function (r) { return r.trim() && isKop(r.trim()) && isKernRubriek(plat(r.trim()).replace(/:$/, '')); });
    if (k < 0) continue;
    const voor = regels.slice(0, k).join('\n').replace(/\n+$/, ''), na = regels.slice(k).join('\n');
    const vervang = (voor.trim() ? [{ md: voor }] : []).concat(blok, [{ md: na }]);
    blokken.splice.apply(blokken, [i, 1].concat(vervang));
    gezet = true;
  }
  return { blokken: gezet ? blokken : blok.concat(blokken), punten: nieuw.concat(model.punten) };
}

// ── wv4016 (Onderweg — dagbriefing als gesprek, fase 1; David Ja 22-11 22:33, vraag-id c4d5ba57) ──
// 1. autovragen(tekst): het verborgen blok ```socev-autovragen (JSON-lijst, hooguit AV_MAX) uit de briefingtekst. Geeft altijd de tekst
//    zonder elk zo'n blok terug (ook een kapot blok gaat eruit: David ziet nooit JSON) en de geldige vragen. n8n (Opmaak/Briefing sturen)
//    zet het blok onderaan met de taal erbij; de oude omzetting (<pre> terug naar ```) gaf "```\nsocev-autovragen\n…": beide vormen tellen.
//    Een vraag = { punt, vraag, uitleg, gevoelig }; vraag eindigt op ?, gevoelig = '-' | agenda | versturen | geld (onbekend = versturen).
// 2. gesprek(model, vragen, o): de briefing als reeks stukken voor Onderweg (lijst=gesprek): tekstblokken en punten in volgorde, met
//    direct na het punt waar een vraag bij hoort die vraag (o.kaart(v) geeft de Voor jou-kaart of null = geen knop meer). Vragen zonder
//    passend punt komen na het laatste punt. Wat n8n letterlijk onder het bericht zet (Geld deze maand, Uit je Apps, Gambia-weekreview)
//    staat ook niet in de gesproken briefing van nu (Spreektekst leest alleen de pod-uitvoer): hier ook niet. o.spreek = appSpreektekst.
const AV_MAX = 3;
const AV_GEVOELIG = ['-', 'agenda', 'versturen', 'geld'];
const AV_BLOK_RE = /```[ \t]*(?:socev-autovragen[ \t]*\n|\n[ \t]*socev-autovragen[ \t]*\n)([\s\S]*?)(?:```|$)/g;
function autovragen(tekst) {
  const vragen = [], fouten = [];
  let n = 0;
  const schoon = String(tekst || '').replace(AV_BLOK_RE, function (m, inhoud) {
    n++;
    let j = null;
    try { j = JSON.parse(String(inhoud).trim()); } catch (e) { fouten.push('geen json'); return ''; }
    if (!Array.isArray(j)) { fouten.push('geen lijst'); return ''; }
    j.forEach(function (x) {
      if (vragen.length >= AV_MAX) { fouten.push('meer dan ' + AV_MAX); return; }
      if (!x || typeof x !== 'object') { fouten.push('geen object'); return; }
      const vraag = plat(x.vraag).slice(0, 300), uitleg = plat(x.uitleg).slice(0, 900), punt = plat(x.punt).slice(0, 300);
      if (vraag.length < 8 || !/\?$/.test(vraag)) { fouten.push('vraag zonder ?'); return; }
      if (uitleg.length < 20) { fouten.push('uitleg te kort'); return; }
      const g = String(x.gevoelig == null ? '-' : x.gevoelig).trim().toLowerCase() || '-';
      vragen.push({ punt: punt, vraag: vraag, uitleg: uitleg, gevoelig: AV_GEVOELIG.indexOf(g) >= 0 ? g : 'versturen' });   // onbekend label = streng
    });
    return '';
  }).replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return { tekst: n ? schoon : String(tekst || ''), vragen: vragen, blokken: n, fouten: fouten };
}
// wv4260: een vraag als Voor jou-kaart. De databank eist titel 3..90 en waarom <= 400 (voor_jou_titel_check, voor_jou_waarom_check);
// autovragen laat een vraag tot 300 en een uitleg tot 900 tekens toe (25..27-11 weigerde mk_voor_jou_zet daardoor vragen van 92..118).
// Past de vraag: titel = vraag, waarom = uitleg (op een woordgrens ingekort). Te lang: titel = de kern vóór de eerste komma, puntkomma,
// dubbele punt of gedachtestreep (als die 20..89 tekens is) + '?', anders op een woordgrens + '…?'; de volle vraag staat dan vooraan in
// waarom (de uitleg wordt ingekort, nooit de vraag) en kort = true (server zet de volle vraag ook in herkomst.briefing.vraag).
const KAART_TITEL_MAX = 90, KAART_WAAROM_MAX = 400;
function woordKort(t, max, staart) {
  t = String(t || '').trim();
  if (t.length <= max) return t;
  let k = t.slice(0, max - staart.length + 1);
  const sp = k.lastIndexOf(' ');
  k = sp >= Math.floor((max - staart.length) / 2) ? k.slice(0, sp) : k.slice(0, max - staart.length);
  return k.replace(/[\s,;:—–\-(]+$/, '') + staart;
}
function kaartVanVraag(vraag, uitleg) {
  vraag = plat(vraag); uitleg = plat(uitleg);
  if (vraag.length <= KAART_TITEL_MAX) return { titel: vraag, waarom: woordKort(uitleg, KAART_WAAROM_MAX, '…'), kort: false };
  const romp = vraag.replace(/\?+$/, '').trim();
  const m = /^(.*?)\s*(?:[,;:]|\s[—–-]\s)/.exec(romp);
  const kern = m ? m[1].replace(/[\s,;:—–\-(]+$/, '') : '';
  const titel = kern.length >= 20 && kern.length <= KAART_TITEL_MAX - 1 ? kern + '?' : woordKort(romp, KAART_TITEL_MAX - 1, '…') + '?';
  const kop = vraag.slice(0, KAART_WAAROM_MAX - 40);
  const rest = KAART_WAAROM_MAX - kop.length - 2;
  return { titel: titel, waarom: uitleg && rest >= 20 ? kop + '\n\n' + woordKort(uitleg, rest, '…') : kop, kort: true };
}
// Bij welk punt hoort de vraag: het punt waarvan de platte tekst begint met (of bevat) het opgegeven begin (hoofdletterongevoelig, de
// eerste 60 tekens); anders het punt met de meeste gedeelde woorden (>= 3, woorden van 4+ letters). null = geen.
function norm(s) { return plat(s).toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim(); }
function puntBij(model, begin) {
  const b = norm(begin).slice(0, 60);
  if (!b || !model || !Array.isArray(model.punten)) return null;
  const pp = model.punten.filter(function (p) { return !p.niet_door && !p.gambia; });
  const raak = pp.find(function (p) { return norm(p.tekst).indexOf(b) === 0; }) || pp.find(function (p) { return norm(p.tekst).indexOf(b) >= 0; });
  if (raak) return raak.id;
  const w = new Set(b.split(' ').filter(function (x) { return x.length >= 4; }));
  let best = null, bestN = 2;
  pp.forEach(function (p) { const n = norm(p.tekst).split(' ').filter(function (x) { return w.has(x); }).length; if (n > bestN) { best = p.id; bestN = n; } });
  return best;
}
// wv5186 (David 26-12-2026: "dit stel je voor de 3e keer voor. Is al geprint, gister ook afgevink, en nu staat het er weer"): stelde een
// eerder ochtendbericht deze vraag al en antwoordde David, dan wordt hij niet nog eens een kaart. Vaste code, naast nakijk.py (dat hangt af van
// de kernwoorden die het taalmodel kiest). Zelfde vraag = dezelfde platte tekst, of minstens twee en 60 % van de woorden die de zaak noemen
// (zonder "klaarzetten", "uitzoeken" e.d.). Noemen beide een datum of een naam en delen ze er geen, dan is het een andere vraag. Teruggetoetst op
// de 22 briefingvragen van 25-11 t/m 26-12: twee vallen samen, de kaartjes en de kerstpakketten (4-12, toen al besteld). Geeft de eerdere vraag of null.
const VRAAG_STOP = new Set(['klaar', 'klaarzetten', 'zetten', 'uitzoeken', 'opzoeken', 'zoeken', 'maken', 'opmaken', 'laten', 'vragen', 'sturen', 'versturen', 'agenda',
  'concept', 'conceptmail', 'mailconcept', 'mailtje', 'appje', 'bericht', 'korte', 'tekst', 'opnieuw', 'morgen', 'vanavond', 'jullie', 'waarin', 'twee', 'drie', 'vier', 'vijf',
  'kunt', 'gaat', 'wilt', 'waar', 'welke', 'hoeveel', 'erbij']);
const VRAAG_MAAND = 'jan|feb|mrt|maa|apr|mei|jun|jul|aug|sep|okt|nov|dec';
function vraagKern(s) {
  const t = plat(s), datum = new Set(), naam = new Set(), l = t.toLowerCase();
  let m, re = /(?<![\d-])(\d{1,2})-(\d{1,2})(?![\d])/g;
  while ((m = re.exec(l)) !== null) datum.add(Number(m[1]) + '-' + Number(m[2]));
  re = new RegExp('(?<!\\d)(\\d{1,2}) (' + VRAAG_MAAND + ')[a-z]*', 'g');
  while ((m = re.exec(l)) !== null) { const i = VRAAG_MAAND.split('|').indexOf(m[2]); datum.add(Number(m[1]) + '-' + (i < 3 ? i + 1 : i)); }   // mrt en maa zijn allebei 3
  (t.match(/(?<=[^\s.:!?]\s)\p{Lu}[\p{L}\d.&'-]{2,}/gu) || []).forEach(function (x) { naam.add(x.toLowerCase().replace(/[^\p{L}\d]+$/u, '')); });
  return { plat: norm(t), datum: datum, naam: naam, w: Array.from(actieWoorden(t)).filter(function (w) { return !VRAAG_STOP.has(w); }) };
}
function woordGelijk(a, b) {
  if (a === b) return true;
  const kort = a.length < b.length ? a : b, lang = kort === a ? b : a;
  return kort.length >= 5 && lang.indexOf(kort.slice(0, Math.max(5, Math.min(kort.length, 7)))) === 0;
}
function alGevraagd(vraag, eerdere) {
  // wv5302: namen met woordGelijk ("Proefelles" = "Proefelle"), anders gold dezelfde persoon als een andere zaak
  const v = vraagKern(vraag), anders = function (a, b) { return a.size > 0 && b.size > 0 && !Array.from(a).some(function (x) { return Array.from(b).some(function (y) { return woordGelijk(x, y); }); }); };
  if (!v.plat) return null;
  return (Array.isArray(eerdere) ? eerdere : []).find(function (e) {
    const o = vraagKern(e);
    if (!o.plat) return false;
    if (o.plat === v.plat) return true;
    if (anders(v.datum, o.datum) || anders(v.naam, o.naam)) return false;
    const kl = v.w.length <= o.w.length ? v.w : o.w, gr = kl === v.w ? o.w : v.w;
    const g = kl.filter(function (x) { return gr.some(function (y) { return woordGelijk(x, y); }); }).length;
    return g >= 2 && g / kl.length >= 0.6;
  }) || null;
}
// wv5302 (13-12-2026: het ochtendbericht vroeg Lowlands 2027 in de agenda te zetten terwijl Gmail het ticket er al in had gezet): bij een agendavraag
// zoekt de pod die dag op en zet wat er al staat vooraan in de uitleg. De vraag blijft (David kan een ruimere afspraak willen).
function vraagDatum(vraag, dag) {   // eerste datum in de vraag als JJJJ-MM-DD; zonder jaar de eerstvolgende; null = geen (geldige) datum
  const l = plat(vraag).toLowerCase(), nu = Date.parse(String(dag) + 'T12:00:00Z');
  if (!Number.isFinite(nu)) return null;
  const iso = function (j, m, d) { const t = new Date(Date.UTC(j, m - 1, d, 12)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
  let m = /(?<![\d-])(\d{1,2})-(\d{1,2})(?:-(20\d\d))?(?![\d-])/.exec(l), mnd = m ? Number(m[2]) : 0;
  if (!m) { m = new RegExp('(?<!\\d)(\\d{1,2}) (' + VRAAG_MAAND + ')[a-z]*(?: (20\\d\\d))?').exec(l); if (m) { const i = VRAAG_MAAND.split('|').indexOf(m[2]); mnd = i < 3 ? i + 1 : i; } }
  if (m) {
    if (m[3]) return iso(Number(m[3]), mnd, Number(m[1]));
    const j = new Date(nu).getUTCFullYear(), a = iso(j, mnd, Number(m[1]));
    return a && a < String(dag) ? iso(j + 1, mnd, Number(m[1])) : a;
  }
  if (/\b(vandaag|vanmiddag|vanavond)\b/.test(l)) return String(dag);
  return /\bmorgen\b/.test(l) ? new Date(nu + 864e5).toISOString().slice(0, 10) : null;
}
const AGENDA_NAAM = { David: 'je agenda', Werk: 'je Werk-agenda', Gezin: 'de gezinsagenda', HAGRO: 'de HAGRO-agenda' };
function agendaStaatAl(vraag, events) {   // de afspraak die een naam of zaakwoord met de vraag deelt, als één zin; null = niets gevonden
  const v = vraagKern(vraag), w = v.w.concat(Array.from(v.naam)).filter(function (x) { return x.length >= 4; });
  const e = (Array.isArray(events) ? events : []).find(function (x) {
    if (!x || !AGENDA_NAAM[x.kalender] || x.status === 'cancelled') return false;
    const t = norm(x.titel).split(' ');
    return w.some(function (a) { return t.some(function (b) { return woordGelijk(a, b); }); });
  });
  if (!e) return null;
  const tijd = e.hele_dag ? '' : (/T(\d\d:\d\d)/.exec(String(e.start || '')) || [])[1];
  return 'Let op: die dag staat "' + woordKort(plat(e.titel), 80, '…') + '"' + (tijd ? ' (' + tijd + ')' : '') + ' al in ' + AGENDA_NAAM[e.kalender] + '.';
}
const GESPREK_NIET = /geld deze maand|uit je apps|gambia-weekreview/i;
const TAK_KOP = /^[^\p{L}]*(later|ter info|socev zelf)\s*$/iu;   // wv4514
// wv4514 Codex MOET 1: een Later-punt met een datum vooraan t/m overmorgen (of voorbij) hoort bij Vandaag (vaste regel; app: dagenTot in
// briefingPunten.ts, n8n: Spreektekst). Jaar = waar die datum het dichtst bij dag ligt. null = geen datum vooraan.
const VOOR_DATUM_RE = /^\s*(?:(?:ma|di|wo|do|vr|za|zo|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\.?\s+)?(\d{1,2})-(\d{1,2})(?:-(\d{4}))?(?!\d)/i;
const BIJNA_DAGEN = 2;
function dagenTot(tekst, dag) {
  const m = VOOR_DATUM_RE.exec(String(tekst || '').replace(/^[\s*_]+/, '')), v = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dag || ''));
  if (!m || !v) return null;
  const d = Number(m[1]), mn = Number(m[2]), nu = Date.UTC(Number(v[1]), Number(v[2]) - 1, Number(v[3]));
  if (mn < 1 || mn > 12 || d < 1 || d > 31) return null;
  let best = null;
  (m[3] ? [Number(m[3])] : [Number(v[1]) - 1, Number(v[1]), Number(v[1]) + 1]).forEach(function (j) {
    const t = Date.UTC(j, mn - 1, d);
    if (new Date(t).getUTCDate() !== d) return;
    const n = Math.round((t - nu) / 86400000);
    if (best === null || Math.abs(n) < Math.abs(best)) best = n;
  });
  return best;
}
const GESPREK_MAX = 40;
// wv4080: één stuk = één stemaanroep (pod: hooguit 45 s; gemeten 3,3 s + 25 ms per teken). 27-11 stond er een lijst van 4.687 tekens in
// de briefing ("Je acties van vandaag (396)"): die haalde twee keer de 45 s niet en het gesprek bleef staan. Een tekst- of puntstuk
// langer dan GESPREK_STUK_MAX wordt op een zinsgrens (anders woordgrens) ingekort met "De rest staat in de app."; vraagstukken niet
// (uitleg <= 900 + vraag <= 600: de vraag mag nooit wegvallen).
const GESPREK_STUK_MAX = 1200, GESPREK_REST = ' De rest staat in de app.';
function gesprekKort(z) {
  z = String(z || '');
  if (z.length <= GESPREK_STUK_MAX) return z;
  const max = GESPREK_STUK_MAX - GESPREK_REST.length;
  let k = z.slice(0, max);
  // eerst een regelgrens (lijst), dan een zinseinde (niet "15." van een genummerde regel), anders een woordgrens
  const nl = k.lastIndexOf('\n'), zin = /[\s\S]*[^\d\s][.!?…](?=\s)/.exec(k), sp = k.lastIndexOf(' ');
  if (nl >= max / 2) k = k.slice(0, nl);
  else if (zin && zin[0].length >= max / 2) k = zin[0];
  else if (sp >= max / 2) k = k.slice(0, sp);
  return k.replace(/[\s,;:—–\-(]+$/, '') + GESPREK_REST;
}
function gesprek(model, vragen, o) {
  o = o || {};
  const spreek = o.spreek || plat, kaart = o.kaart || function () { return null; };
  if (!model || !Array.isArray(model.blokken) || !model.blokken.length) return null;
  const stukken = [], bij = {}, los = [];
  (vragen || []).forEach(function (v) { const id = v.punt_id; if (id && model.punten.some(function (p) { return p.id === id; })) (bij[id] = bij[id] || []).push(v); else los.push(v); });
  const vraagStuk = function (v) {
    const k = kaart(v);
    if (!k) return;
    stukken.push({ soort: 'vraag', punt_id: v.punt_id || null, tekst: v.vraag, uitleg: v.uitleg, spreek: spreek(v.uitleg + '\n' + v.vraag), kaart: k });
  };
  let weg = false, laatstePunt = -1;
  // wv4514 (twee takken): staat er een kop Later / Ter info / Socev zelf, dan alleen het stuk daarvóór (Vandaag) hardop; van Later en
  // Ter info het aantal, als één tekststuk na het laatste punt. Vragen bij een punt in een tak gaan mee als vraag zonder punt.
  const takken = model.punten.some(function (p) { return TAK_KOP.test(String(p.rubriek || '')); });
  const tel = { later: 0, info: 0 };
  let inTak = false;
  // per kop een eigen tekstblok (een tekstblok loopt tot het volgende punt en kan dus Vandaag-regels én de kop Later bevatten)
  const blokken = !takken ? model.blokken : [].concat.apply([], model.blokken.map(function (b) {
    if (b.md == null) return [b];
    const uit = [];
    String(b.md).split('\n').forEach(function (r) { if (isKop(r.trim()) || !uit.length) uit.push([r]); else uit[uit.length - 1].push(r); });
    return uit.map(function (l) { return { md: l.join('\n') }; }).filter(function (x) { return x.md.trim(); });
  }));
  blokken.forEach(function (b) {
    if (b.md != null) {
      const koppen = String(b.md).split('\n').map(function (r) { return r.trim(); }).filter(function (r) { return r && isKop(r); });
      if (koppen.length) weg = GESPREK_NIET.test(plat(koppen[koppen.length - 1]));
      if (takken && koppen.length) {
        const k = plat(koppen[koppen.length - 1]).replace(/:$/, '');
        inTak = TAK_KOP.test(k) || (!isKernRubriek(k) && !/goedemorgen|ochtendbericht|je acties van vandaag/i.test(k) && inTak);
      }
      // een blok dat begint met een kop van n8n slaat alleen dat blok over; een gewone kop daarna zet het weer aan
      if (weg || GESPREK_NIET.test(b.md) || (takken && inTak)) return;
      const ac = takken ? /^\s*\*\*\s*(?:✅\s*)?je acties van vandaag\s*(?:\((\d+)\))?\s*\*\*/im.exec(b.md) : null;
      if (ac) {
        const n = Number(ac[1]) || 0;
        if (n) stukken.push({ soort: 'tekst', tekst: plat(b.md).slice(0, 1500), spreek: n === 1 ? 'Op je lijstje staat vandaag één actie.' : 'Op je lijstje staan vandaag ' + n + ' acties.' });
        return;
      }
      const z = spreek(b.md).trim();
      if (z) stukken.push({ soort: 'tekst', tekst: plat(b.md).slice(0, 1500), spreek: gesprekKort(z) });
      return;
    }
    const p = b.punt;
    if (!p || p.niet_door || p.gambia || GESPREK_NIET.test(String(p.rubriek || ''))) return;
    const bijna = String(p.rubriek || '').toLowerCase() === 'later' && o.dag && (function (n) { return n !== null && n <= BIJNA_DAGEN; })(dagenTot(p.tekst, o.dag));
    if (takken && (inTak || TAK_KOP.test(String(p.rubriek || ''))) && !bijna) {
      const r = String(p.rubriek || '').toLowerCase();
      if (r === 'later') tel.later++; else if (r !== 'socev zelf') tel.info++;
      (bij[p.id] || []).forEach(function (v) { los.push(v); });
      return;
    }
    stukken.push({ soort: 'punt', punt_id: p.id, tekst: plat(p.tekst).slice(0, 1200), rubriek: p.rubriek || null, spreek: gesprekKort(spreek(p.tekst)) });
    (bij[p.id] || []).forEach(vraagStuk);
    laatstePunt = stukken.length - 1;   // ná de eigen vragen van dit punt
  });
  if (takken && (tel.later || tel.info)) {
    const d = [];
    if (tel.later) d.push(tel.later === 1 ? 'één ding voor later' : tel.later + ' dingen voor later');
    if (tel.info) d.push(tel.info === 1 ? 'één berichtje ter info' : tel.info + ' berichtjes ter info');
    const z = 'Verder staan in de app: ' + d.join(' en ') + '.';
    stukken.splice(laatstePunt + 1, 0, { soort: 'tekst', tekst: z, spreek: z });
    laatstePunt++;
  }
  // vragen zonder punt: na het laatste punt (vóór een slotzin), anders achteraan
  if (los.length) {
    const rest = laatstePunt >= 0 ? stukken.splice(laatstePunt + 1) : [];
    los.forEach(vraagStuk);
    rest.forEach(function (s) { stukken.push(s); });
  }
  return stukken.filter(function (s) { return s.spreek; }).slice(0, GESPREK_MAX).map(function (s, i) {
    return Object.assign({ i: i, stem: crypto.createHash('sha256').update(s.spreek).digest('hex').slice(0, 12) }, s);
  });
}

// wv4153 (besluitenpagina nr 347 = 3C47, David Ja 25-11-2026): "een punt dat jij rechtzet gaat ook bij de nachtwachter dicht". De vier
// nachtwachters halen via /smal/wachter-correcties (hun beurtpas) Davids tikken Gedaan / Klopt niet van de laatste `dagen` dagen t/m vandaag;
// de wachter beslist zelf of een correctie over een van zijn open rijen gaat (skill, stap "Correcties van David"). Punten zonder tekst
// (niet_door: Geld deze maand; Gambia: alleen de naam) gaan nooit mee. Puur; [{ dag, stand, tekst }] op volgorde van dag.
function correctiesVoorWachter(m, vandaag, dagen) {
  const n = Math.max(1, Math.min(Number(dagen) || 3, 14)), grens = dagPlus(vandaag, -n), uit = [];
  Object.keys((m && m.edities) || {}).sort().forEach(function (k) {
    const soort = k.split(':')[0], dag = String(k.split(':')[1] || '');
    if (soort !== 'briefing' || dag < grens || dag > vandaag) return;
    const pt = (m.edities[k] && m.edities[k].punten) || {};
    Object.keys(pt).forEach(function (id) {
      const x = pt[id];
      if (!x || (x.stand !== 'gedaan' && x.stand !== 'klopt_niet') || x.niet_door || 'gambia' in x) return;
      const t = plat(x.tekst).slice(0, 400);
      if (t) uit.push({ dag: dag, stand: x.stand, tekst: t });
    });
  });
  return uit.slice(0, 60);
}

// wv4506 (David 2-12-2026 "Ja, en bouw door": alles wat David moet doen komt in zijn lijstje, nooit ongezien in een hoek). De actiepunten
// van een ochtendbericht (kernkoppen Vandaag/De drie/Ook vandaag/Nieuw sinds vanochtend/Van gisteren en de tak Later van wv4514) gaan
// 's nachts naar de Actie-Bewaker (route /smal/briefing-acties, beurtpas); die zet wat nog nergens staat als actiepunt in actie_state,
// zodat Kies portie het de volgende ochtend oppakt en Gedaan het sluit. Hier alleen de selectie (vaste code); dedup tegen actie_state doet
// de bewaker. in_lijst = lijkt op een regel van het lijstje (daglijst of stapel) van die dag: dan staat het er al.
const LATER_KOP = /^[^\p{L}]*later\s*$/iu;
const ACTIE_STOP = new Set(['voor', 'met', 'van', 'een', 'het', 'de', 'en', 'of', 'naar', 'bij', 'dat', 'die', 'nog', 'ook', 'als', 'aan', 'over', 'zijn',
  'wordt', 'worden', 'maken', 'regelen', 'david', 'davids', 'deadline', 'uiterlijk', 'verstreken', 'gemeld', 'vandaag', 'moet', 'moeten', 'jouw',
  'heeft', 'hebt', 'staat', 'staan', 'gezien', 'todoist', 'mail', 'open', 'vóór', 'voor', 'tolgaarde', 'groenhouten', 'hagro', 'privé', 'prive', 'holding']);
function actieWoorden(s) {
  return new Set(plat(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter(function (w) { return w.length >= 4 && !ACTIE_STOP.has(w) && !/^\d+$/.test(w); }));
}
function actieLijkt(a, b) {
  let g = 0; a.forEach(function (w) { if (b.has(w)) g++; });
  const k = Math.min(a.size, b.size);
  return g >= 2 && k > 0 && g / k >= 0.5;
}
const ACTIES_MAX = 60;   // Codex MOET 2 (ronde 2): ruim boven de gemeten 14-29 punten per bericht; de bewaker verwerkt ze allemaal
function actiesVoorWachter(model, dag, standen, lijst) {
  const st = standen || {}, rijen = (Array.isArray(lijst) ? lijst : []).map(function (r) { return actieWoorden(r ? String(r.titel || '') + ' ' + String(r.regel || '') : ''); });
  const uit = [];
  ((model && model.punten) || []).forEach(function (p) {
    if (!p || p.niet_door || p.gambia || !(p.kern || LATER_KOP.test(String(p.rubriek || '')))) return;
    if (st[p.id] === 'gedaan' || st[p.id] === 'klopt_niet') return;
    const t = plat(p.tekst).replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!t) return;
    const w = actieWoorden(t);
    // Codex MOET 1: de datum (vooraan in het punt, zoals de tak Later hem zet: "vr 4-12: …") en de eerste controle komen uit vaste code,
    // niet van het taalmodel. Geen datum vooraan = null. volgende_check: de dag na de datum, hooguit 7 dagen na de nachtrun, nooit vóór morgen.
    const n = dagenTot(t, dag), datum = n === null ? null : dagPlus(dag, n);
    const nacht = dagPlus(dag, 1), check = datum && datum < dagPlus(nacht, 7) ? (datum < nacht ? dagPlus(nacht, 1) : dagPlus(datum, 1)) : dagPlus(nacht, 7);
    uit.push({ dag: dag, id: p.id, rubriek: String(p.rubriek || '').slice(0, 40), tekst: t, bron: p.bron && p.bron.soort === 'pagina' ? p.bron.pad : null,
      datum: datum, volgende_check: check, stand: st[p.id] || null, in_lijst: rijen.some(function (r) { return actieLijkt(w, r); }) });
  });
  return uit.slice(0, ACTIES_MAX);
}

// wv4961 (David 21-12-2026: "Je moet echt pro-actiever dit soort lijsten doorwerken"): de tak Later noemde punten die in de Actie-Bewaker al
// dicht waren (21-12: zes, 22-12: de dividendbelasting). laterDicht haalt ze met vaste code uit de tekst van het ochtendbericht, vóór het
// punt-model en vóór klein() telt. Strenger dan zonderDicht: hier is geen "eerste Later" als ondergrens, dus een punt valt alleen weg als
//   - een rij afgerond/genegeerd is, hooguit LD_DAGEN terug (geld: LD_GELD_DAGEN), en hetzelfde zegt: >= 3 gedeelde woorden en >= 60 % van
//     de kortste, of hetzelfde bedrag met een gedeeld woord, én dezelfde soort handeling (betalen, antwoorden …): "Beantwoord X over de
//     factuur" dicht sluit "de factuur moet naar Y" niet. Noemt het punt geen handeling, dan pas vanaf 80 % (zie ldLijkt);
//   - niets botst: maand of kwartaal, datum, bedrag, kenmerk (factuurnummer), eigennaam of praktijk (loonheffing december is niet die van november);
//   - geen rij die nog open of gemeld staat er minstens zo goed op lijkt;
//   - David er zelf niet op tikte in dit bericht (standen) en er geen vervolgregel onder staat.
// Geld blijft zichtbaar: de Gedaan-tik zegt niet dat het is afgeschreven (nakijk.py laat een punt weg zodra de bank het ziet). Dan komt er
// onderaan Later één regel met wat nog niet is gezien; vanaf BIJNA_DAGEN vóór de datum (en erna) blijft het punt zelf staan. Geen rijen = tekst ongewijzigd.
const LD_DAGEN = 14, LD_GELD_DAGEN = 35;
const LD_OPEN = new Set(['open', 'gemeld']);
const LD_STAART = /[\s,;.–—-]*\(?mogelijk al rond\b[\s\S]*$/i;
const LD_GELD = /betaal|betal|overboek|overmak|overgemaakt|\bmaak\b.*\bover\b|factu|\bnota\b|belasting|heffing|aanslag|incasso|declaratie|premie|aflos|storten|€/i;
const LD_SOORT = [/betaal|betal|overboek|overmak|overgemaakt|\bmaak\b.*\bover\b|storten|voldoen/i, /antwoord|reage|reactie/i, /stuur|sturen|gestuurd|concept|(^|:\s)mail\b|\bmailen\b/i,
  /bestel/i, /reserv/i, /teken/i, /beslis|besluit|\bkies/i, /controleer|\bkijk\b|nakijk/i, /aanmeld|\bmeld|bericht|inschrij|\bschrijf\b.*\bin\b|doorg[ea]/i];
const LD_MAAND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
// woorden die op elke betaling passen: samen met een gelijk bedrag bewijzen ze niets (Codex r2 MOET 1)
const LD_GEWOON = /^(betal|betaal|overboek|overmak|overgemaakt|factu|rekening|nota|bedrag|declaratie|premie|belasting|laat|laten|open|vroeg|iemand|erom|mogelijk|tikte|lijstje|maand|jaar)/;
function ldKenmerk(tekst, entiteit) {
  const t = plat(tekst), l = t.toLowerCase(), k = { w: actieWoorden(t), bedrag: new Set(), maand: new Set(), datum: new Set(), nr: new Set(), praktijk: new Set(), soort: new Set(), geld: LD_GELD.test(t), naam: new Set() };
  let m;
  const b = /€\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g;
  while ((m = b.exec(t)) !== null) k.bedrag.add(m[1].replace(/\./g, '') + ',' + (m[2] || '00'));
  LD_MAAND.forEach(function (x) { if (new RegExp('(^|[^a-z])' + x + '($|[^a-z])').test(l)) k.maand.add(x); });
  (l.match(/\bq[1-4]\b|\b[1-4]e kwartaal\b/g) || []).forEach(function (x) { k.maand.add('q' + /[1-4]/.exec(x)[0]); });
  const d = /(^|[^\d\/-])(\d{1,2})-(\d{1,2})(?:-\d{4})?(?![\d\/-])/g;
  while ((m = d.exec(l)) !== null) if (Number(m[2]) >= 1 && Number(m[2]) <= 31 && Number(m[3]) >= 1 && Number(m[3]) <= 12) k.datum.add(m[2] === '1' && m[3] === '1' ? '31-12' : Number(m[2]) + '-' + Number(m[3]));   // per 1-1 = vóór 31-12
  // factuur- of dossiernummer: 3+ cijfers, zonder bedragen, datums, tijden en jaartallen (Codex MOET 1: zelfde bedrag, andere factuur)
  (l.replace(/€\s*[\d.,]+/g, ' ').replace(/\d{1,2}-\d{1,2}(?:-\d{4})?|\d{1,2}[:.]\d{2}/g, ' ').match(/\d{3,}/g) || []).forEach(function (x) { if (!/^(19|20)\d\d$/.test(x)) k.nr.add(x); });
  (l + ' ' + String(entiteit || '').toLowerCase()).replace(/tolgaarde|groenhouten/g, function (x) { k.praktijk.add(x); return x; });
  // eigennamen midden in een zin (leverancier, ontvanger): iemand anders = een andere zaak
  (t.match(/[^\s.:!?;]\s+\p{Lu}[\p{L}\d.&-]{2,}/gu) || []).forEach(function (x) { actieWoorden(x.replace(/^\S+\s+/, '')).forEach(function (w) { k.naam.add(w); }); });
  LD_SOORT.forEach(function (re, i) { if (re.test(t)) k.soort.add(i); });
  return k;
}
function ldRaakt(a, b) { for (const x of a) if (b.has(x)) return true; return false; }
function ldBotst(a, b) { return a.size > 0 && b.size > 0 && !ldRaakt(a, b); }
// elk noemt iemand die in de andere tekst nergens staat (Jansen en Zwaan tegenover Jansen en Pieters): een andere zaak
function ldNaamBotst(p, r) {
  const mist = function (a, b) { return Array.from(a.naam).some(function (n) { return !Array.from(b.w).some(function (w) { return w.indexOf(n) === 0 || n.indexOf(w) === 0; }); }); };
  return mist(p, r) && mist(r, p);
}
// 0 = een andere zaak; anders hoe goed de rij op het punt lijkt (0..1; 1 ook bij hetzelfde bedrag). ruim = zonder de soorteis (open rijen)
function ldLijkt(p, r, ruim) {
  if (['bedrag', 'maand', 'datum', 'nr', 'praktijk'].some(function (x) { return ldBotst(p[x], r[x]); }) || ldNaamBotst(p, r)) return 0;
  let g = 0, eigen = 0;
  p.w.forEach(function (w) {
    if (r.w.has(w)) { g++; if (!LD_GEWOON.test(w)) eigen++; return; }
    if (w.length >= 6) for (const x of r.w) if (x.length >= 6 && (x.indexOf(w) === 0 || w.indexOf(x) === 0)) { g++; return; }   // Sevilay/Sevilays
  });
  const kl = Math.min(p.w.size, r.w.size), q = kl ? g / kl : 0, zelfde = ldRaakt(p.soort, r.soort);
  if (eigen >= 1 && ldRaakt(p.bedrag, r.bedrag) && (zelfde || ruim)) return 1;
  if (ruim) return g >= 2 && q >= 0.5 ? q : 0;
  // geen handeling in het punt genoemd: alleen als de rij er ook geen heeft, of als beide over betalen gaan ("de declaratie staat nog open")
  const kaal = !p.soort.size && (!r.soort.size || (p.geld && r.soort.has(0)));
  return g >= 3 && ((zelfde && q >= 0.6) || (kaal && q >= 0.8)) ? q : 0;
}
// wv5330 (David 29-12-2026 06:45: "Unive staat er nog steeds hoor, en bericht over Lieneke ook!"): wat in de briefing een actiepunt is (kernkop of
// Later, net als actiesVoorWachter; geen geldregel van n8n), met zijn stand. Voor nu.py alles / nu.py af en het gesprek in de auto.
function actiePunten(model, standen) {
  const st = standen || {};
  return ((model && model.punten) || []).filter(function (p) { return p && !p.niet_door && !p.gambia && (p.kern || LATER_KOP.test(String(p.rubriek || ''))); })
    .map(function (p) { return { id: p.id, titel: plat(p.tekst).slice(0, 400), rubriek: String(p.rubriek || '').replace(/^[^\p{L}]+/u, '').slice(0, 40), stand: st[p.id] || null, punt: p }; });
}
// Welke open briefingpunten zijn dezelfde zaak als een regel die David vandaag op zijn lijstje afhandelde? dicht/open: teksten van lijstregels. Even streng
// als laterDicht (ldLijkt), of hetzelfde bedrag met een eigen woord zonder dat de handeling botst; lijkt een open regel er net zo goed op, dan blijft het staan.
function lijstRegelTekst(r) {
  return String((r && (r.regel || r.titel)) || '').replace(/^\s*\d+\.\s*/, '').replace(/^✅\s*(?:\([^()]*\)\s*)?/u, '').replace(/\s*\([^()]*(?:\([^()]*\)[^()]*)*\)\s*$/, '');
}
function dichtPunten(punten, dicht, open) {
  const d = (dicht || []).map(function (t) { return ldKenmerk(t); }), o = (open || []).map(function (t) { return ldKenmerk(t); });
  const maat = function (k, x) {
    const s = ldLijkt(k, x, false);
    if (s) return s;
    return ldRaakt(k.bedrag, x.bedrag) && !ldBotst(k.soort, x.soort) && ldLijkt(k, x, true) === 1 ? 1 : 0;
  };
  return (punten || []).filter(function (p) {
    if (!p || p.stand) return false;
    const k = ldKenmerk(p.titel), q = d.reduce(function (m, x) { return Math.max(m, maat(k, x)); }, 0);
    return q > 0 && !o.some(function (x) { return ldLijkt(k, x, true) >= q; });
  });
}
function zelfdeZaak(a, b) { return actieLijkt(actieWoorden(a), actieWoorden(b)); }
function ldDag(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][d.getUTCDay()] + ' ' + d.getUTCDate() + '-' + (d.getUTCMonth() + 1);
}
// tekst + rijen [{ actie, status, laatst_gecheckt, updatedAt, entiteit }] -> { tekst, weg: [platte tekst], geld: [platte tekst] }
function laterDicht(tekst, rijen, dag, standen) {
  const bron = String(tekst || ''), niets = { tekst: bron, weg: [], geld: [] };
  if (!Array.isArray(rijen) || !rijen.length || !/^\d{4}-\d{2}-\d{2}$/.test(String(dag || ''))) return niets;
  const dicht = [], open = [];
  rijen.forEach(function (r) {
    if (!r || !r.actie) return;
    if (LD_OPEN.has(String(r.status || ''))) { open.push(ldKenmerk(r.actie, r.entiteit)); return; }
    if (!DICHT_STATUS.has(String(r.status || ''))) return;
    const lg = /^\d{4}-\d{2}-\d{2}$/.test(String(r.laatst_gecheckt || '')) ? String(r.laatst_gecheckt) : String(r.updatedAt || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lg) || lg > dag || lg < dagPlus(dag, -LD_GELD_DAGEN)) return;
    dicht.push({ k: ldKenmerk(r.actie, r.entiteit), dag: lg, status: String(r.status) });
  });
  if (!dicht.length) return niets;
  const st = standen || {}, regels = bron.split('\n'), uit = [], weg = [], geld = [];
  let later = false, regel = [];
  const sluit = function () {   // de geldregel onderaan de tak, los van het bolletje erboven (klein() ziet hem dan niet als vervolgregel)
    if (!regel.length) return;
    let n = uit.length;
    while (n > 0 && !uit[n - 1].trim()) n--;
    uit.splice(n, 0, '', 'Afschrijving nog niet gezien: ' + regel.join('; ') + '.');
    regel = [];
  };
  regels.forEach(function (ruw, i) {
    const r = ruw.trim();
    if (r && isKop(r)) { sluit(); later = LATER_KOP.test(plat(r).replace(/:$/, '')); uit.push(ruw); return; }
    const volgt = String(regels[i + 1] || '').trim();
    if (!later || !BOL_RE.test(ruw) || (volgt && !BOL_RE.test(regels[i + 1]) && !isKop(volgt))) { uit.push(ruw); return; }
    const zin = r.replace(BOL_RE, ''), p = plat(zin);
    if (!p || /:$/.test(p) || st[puntId(dag, p)]) { uit.push(ruw); return; }
    const kern = plat(zonderStaart(zin.replace(STAART_RE, '$1')).tekst).replace(LD_STAART, '').trim(), k = ldKenmerk(kern), isGeld = k.geld;
    let best = null, q = 0;
    dicht.forEach(function (x) {
      if (!isGeld && x.dag < dagPlus(dag, -LD_DAGEN)) return;
      const s = ldLijkt(k, x.k, false);
      if (s > q || (s && s === q && x.dag > best.dag)) { best = x; q = s; }
    });
    if (!best || open.some(function (x) { return ldLijkt(k, x, true) >= q; })) { uit.push(ruw); return; }
    if (!isGeld) { weg.push(p); return; }
    const n = dagenTot(kern, dag);
    if (n !== null && n <= BIJNA_DAGEN) { uit.push(ruw); return; }   // ook een verstreken termijn (Codex MOET 2)
    geld.push(p);
    regel.push(kern.replace(/[.;,\s]+$/, '') + ' (' + (best.status === 'afgerond' ? 'op gedaan sinds ' : 'laten vallen op ') + ldDag(best.dag) + ')');
  });
  sluit();
  return weg.length || geld.length ? { tekst: uit.join('\n'), weg: weg, geld: geld } : niets;
}

// ── wv4696 (systeemreview 8-12, voorstel 1 / bouwlijst A1): het ochtendbericht klein in het gesprek, de rest één tik verderop ─────────
// Gemeten 25-11 t/m 8-12: 1.325 woorden en 45 punten per ochtend; David tikt alleen onder Vandaag. Vaste regel, geen taalmodel: in het
// gesprek (logrij.antwoord, ook het seintje) staat alleen wat zijn dag vandaag raakt — de kop, de weerregel, Vandaag / Nieuw sinds vanochtend
// (samen ≤ 5), Goed om te weten (≤ 3), de VRAAG AAN DAVID-regel en de slotregel van de vroege versie — plus één regel "Verder: … › open"
// met tellers. Al het andere (Later, Ter info, Socev zelf, Je acties, Uit je Apps, Geld, Gambia, rechtgezet, onbekende koppen) staat in de
// volle tekst (logrij.volledig): het Overzicht toont die zoals altijd, met die takken dicht. Niets valt weg; het bericht gaat altijd door.
// Bewaking (r2c § 6): zichtbaar > 150 platte woorden → bolletjes van achteraf (eerst Goed om te weten, dan Vandaag) naar Verder; altijd ≥ 1
// Vandaag-bolletje. Herkomstzinnen "(gezien … in …)" alleen uit het zichtbare deel. Puur; server.js vangt elke fout (dan de tekst zoals hij kwam).
const KLEIN_VANDAAG_MAX = 5, KLEIN_WETEN_MAX = 3, KLEIN_WOORDEN_MAX = 150;
const KLEIN_LINK = 'https://app.socev.dev/?app=overzicht';
const KLEIN_HERKEN = /^(vandaag|nieuw sinds vanochtend|goed om te weten|later|ter info|socev zelf)$/i;
const KLEIN_VROEG_RE = /De rest van je ochtendbericht volgt om 07:00\./;
const KLEIN_NAAR_SOCEV = /^\s*(?:↩️\s*Gisteren rechtgezet|Let op: de WhatsApp-berichten van vannacht)/u;
const KLEIN_PUNT_RE = /^\s*(?:[•\-*–]|\d{1,2}[.)])\s+\S/;
function kleinKop(r) {
  const t = String(r || '').trim();
  if (!(/^#{1,6}\s+\S/.test(t) || /^\*\*[^*\n]+\*\*:?$/.test(t))) return null;
  return t.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/:\s*$/, '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
}
// zone van een kop: zichtbaar (boven, vandaag, weten) of een Verder-soort
function kleinZone(naam) {
  const n = naam.toLowerCase();
  if (/^ochtendbericht\b/.test(n) || /^goedemorgen\b/.test(n)) return 'boven';
  if (/^(vandaag|nieuw sinds vanochtend|van gisteren|ook vandaag|de drie van vandaag)$/.test(n)) return 'vandaag';
  if (/^goed om te weten$/.test(n)) return 'weten';
  if (/^later$/.test(n)) return 'later';
  if (/^(ter info|uit je apps|geld deze maand)$/.test(n)) return 'info';
  if (/^socev zelf$/.test(n)) return 'socev';
  if (/^je acties van vandaag\b/.test(n)) return 'acties';
  if (/^gambia-weekreview$/.test(n)) return 'gambia';
  return 'anders';
}
const KLEIN_GEZIEN_RE = /\s*\(\s*(?:(?:promedico\s+)?gezien\s[^()\n]{3,160}|niet na te kijken[^()\n]{0,80})\)/gi;
function kleinWoorden(r) {
  const t = String(r || '').replace(KLEIN_GEZIEN_RE, '').replace(/\(\s*\[\[[^\]\n]*\]\]\s*\)/g, '').replace(/\[\[(?:[^\]|\n]*\|)?([^\]\n]*)\]\]/g, function (m, x) { return String(x).split('/').pop(); })
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1').replace(/\*\*|__|`/g, '');
  return t.split(/\s+/).filter(function (w) { return /[\p{L}\p{N}]/u.test(w); }).length;
}
const KLEIN_DEEL = [['vandaag', 'meer voor vandaag'], ['weten', 'meer om te weten'], ['later', 'voor later'], ['acties', 'op je lijstje'], ['info', 'ter info'],
  ['gambia', 'uit Gambia'], ['anders', 'overig'], ['socev', 'van Socev']];
function kleinRegel(verder, link) {
  const d = KLEIN_DEEL.filter(function (x) { return verder[x[0]] > 0; }).map(function (x) { return verder[x[0]] + ' ' + x[1]; });
  return d.length ? 'Verder: ' + d.join(' · ') + ' › [open](' + (link || KLEIN_LINK) + ')' : '';
}
// Codex-ontwerpreview MOET 1: een termijn mag niet achter Verder verdwijnen. Vaste datumregel (dezelfde als wv4514 in de app en Spreektekst):
// een Later-bolletje met een datum vooraan t/m overmorgen (of voorbij) en een regel uit Je acties met "uiterlijk <datum>" t/m overmorgen staan
// zichtbaar onder Vandaag (beschermd: geen grens haalt ze weg; hooguit 7 dagen voorbij), tenzij hetzelfde punt daar al staat. Zo'n punt geeft ook de aanvulling een seintje.
const KLEIN_VERSTREKEN_DAGEN = 7;   // een termijn die langer dan een week voorbij is, is geen nieuws meer: die staat in het lijstje (Verder)
const KLEIN_UITERLIJK_RE = /uiterlijk\s+(?:(?:ma|di|wo|do|vr|za|zo)\.?\s+)?(\d{1,2}-\d{1,2}(?:-\d{4})?)(?!\d)/i;
function klein(tekst, o) {
  o = o || {};
  const max = { vandaag: o.vandaag_max || KLEIN_VANDAAG_MAX, weten: o.weten_max || KLEIN_WETEN_MAX, woorden: o.woorden_max || KLEIN_WOORDEN_MAX };
  const bron = String(tekst || '');
  const r = bron.split('\n');
  const koppen = r.map(kleinKop);
  if (!koppen.some(function (k) { return k && KLEIN_HERKEN.test(k); })) return { veranderd: false, reden: 'geen takken' };
  const aanvulling = koppen.some(function (k) { return k && /^ochtendbericht,\s*aanvulling$/i.test(k); });
  const dag = /^\d{4}-\d{2}-\d{2}$/.test(String(o.dag || '')) ? o.dag : null;
  const bijnaVan = function (t) { if (!dag) return false; const n = dagenTot(String(t).replace(/^\s*(?:[•\-*–]|\d{1,3}[.)])\s+/, ''), dag); return n !== null && n <= BIJNA_DAGEN && n >= -KLEIN_VERSTREKEN_DAGEN; };
  // 1. elke regel een zone; bolletjes in vandaag/weten worden items (met hun vervolgregels)
  const zicht = new Array(r.length).fill(false), zoneVan = new Array(r.length).fill('boven');
  const verder = { vandaag: 0, weten: 0, later: 0, acties: 0, info: 0, gambia: 0, anders: 0, socev: 0 };
  const items = { vandaag: [], weten: [] }, kopVan = { vandaag: [], weten: [] }, bijna = [];
  let zone = 'boven', item = null, vraag = false, actiesKop = null, laterItem = null;
  r.forEach(function (x, i) {
    const k = koppen[i];
    if (k !== null) {
      zone = kleinZone(k); item = null; laterItem = null; zoneVan[i] = zone;
      if (zone === 'boven') zicht[i] = true;
      else if (zone === 'vandaag' || zone === 'weten') kopVan[zone].push(i);
      else if (zone === 'acties') { const m = /\((\d{1,3})\)/.exec(k); actiesKop = m ? Number(m[1]) : null; }
      return;
    }
    zoneVan[i] = zone;
    if (/VRAAG AAN DAVID:/.test(x)) { zicht[i] = true; zoneVan[i] = 'slot'; vraag = true; item = null; return; }
    if (KLEIN_VROEG_RE.test(x)) { zicht[i] = true; zoneVan[i] = 'slot'; item = null; return; }
    if (KLEIN_NAAR_SOCEV.test(x)) { verder.socev++; item = null; return; }
    if (!x.trim()) { if (zone === 'boven') zicht[i] = true; laterItem = null; return; }
    if (zone === 'boven') { zicht[i] = true; return; }
    if (zone === 'vandaag' || zone === 'weten') {
      if (KLEIN_PUNT_RE.test(x)) { item = { regels: [i], woorden: kleinWoorden(x) }; items[zone].push(item); }
      else if (item) { item.regels.push(i); item.woorden += kleinWoorden(x); }
      else { item = { regels: [i], woorden: kleinWoorden(x), los: true }; items[zone].push(item); }
      return;
    }
    if (zone === 'acties') {
      if (!/^\s*\d{1,3}[.)]\s+\S/.test(x)) return;
      const u = KLEIN_UITERLIJK_RE.exec(x);
      if (u && bijnaVan(u[1])) bijna.push({ regels: [i], woorden: kleinWoorden(x), tekst: x.replace(/^\s*\d{1,3}[.)]\s+/, '• ') });
      else verder.acties++;
      return;
    }
    if (zone === 'later' && KLEIN_PUNT_RE.test(x) && bijnaVan(x)) { laterItem = { regels: [i], woorden: kleinWoorden(x) }; bijna.push(laterItem); return; }
    if (zone === 'later' && laterItem && !KLEIN_PUNT_RE.test(x)) { laterItem.regels.push(i); laterItem.woorden += kleinWoorden(x); return; }
    laterItem = null;
    if (KLEIN_PUNT_RE.test(x)) verder[zone]++;
    else if (zone === 'socev' || zone === 'anders') verder[zone] += /^\s*[_*][^_*\n]{1,30}[_*]\s*:?\s*$/.test(x) ? 0 : 1;   // losse zin = één punt; soortkopje niet
  });
  if (actiesKop !== null && !verder.acties && !bijna.some(function (b) { return zoneVan[b.regels[0]] === 'acties'; })) verder.acties = actiesKop;
  // 2. beschermd: een Vandaag-punt over dezelfde zaak als een termijn t/m overmorgen valt door geen enkele grens weg (Codex-diffreview MOET 1);
  // die termijn staat dan niet dubbel. Een termijn zonder zo'n Vandaag-punt komt er zelf bij, buiten de grenzen om.
  const tekstVan = function (it) { return it.tekst || it.regels.map(function (i) { return r[i]; }).join(' '); };
  const bw = bijna.map(function (b) { return actieWoorden(tekstVan(b)); });
  items.vandaag.forEach(function (it) { if (!it.los) { const w = actieWoorden(tekstVan(it)); if (bw.some(function (x) { return actieLijkt(x, w); })) it.beschermd = true; } });
  const vw = items.vandaag.filter(function (it) { return it.beschermd; }).map(function (it) { return actieWoorden(tekstVan(it)); });
  const extra = bijna.filter(function (b, j) {
    const dub = vw.some(function (v) { return actieLijkt(bw[j], v); });
    if (dub) { if (zoneVan[b.regels[0]] === 'acties') verder.acties++; else verder.later++; }
    return !dub;
  });
  // grenzen: Vandaag ≤ 5, Goed om te weten ≤ 3 (losse tekstregels zonder bolletje tellen niet als punt; beschermde blijven altijd)
  const houd = { vandaag: [], weten: [] }, weg = { vandaag: [], weten: [] };
  ['vandaag', 'weten'].forEach(function (z) {
    let n = 0;
    items[z].forEach(function (it) {
      if (it.los) { houd[z].push(it); return; }
      if (it.beschermd || n < max[z]) { houd[z].push(it); n++; } else weg[z].push(it);
    });
  });
  // 3. woordgrens op het zichtbare deel (platte woorden, zonder herkomstzin/links): eerst Goed om te weten, dan Vandaag van achteraf
  const vast = r.reduce(function (s, x, i) { return s + (zicht[i] ? kleinWoorden(x) : 0); }, 0)
    + kopVan.vandaag.concat(kopVan.weten).reduce(function (s, i) { return s + kleinWoorden(r[i]); }, 0)
    + extra.reduce(function (s, b) { return s + b.woorden; }, 0);
  const som = function () { return vast + houd.vandaag.concat(houd.weten).reduce(function (s, it) { return s + it.woorden; }, 0); };
  const echte = function (z) { return houd[z].filter(function (it) { return !it.los; }); };
  const weghaalbaar = function (z) { return houd[z].filter(function (it) { return !it.los && !it.beschermd; }); };
  let ingegrepen = weg.vandaag.length + weg.weten.length > 0, woordenWeg = 0;
  while (som() > max.woorden) {
    const z = weghaalbaar('weten').length ? 'weten' : weghaalbaar('vandaag').length && echte('vandaag').length + extra.length > 1 ? 'vandaag' : null;
    if (!z) break;
    const l = weghaalbaar(z), it = l[l.length - 1];
    houd[z].splice(houd[z].indexOf(it), 1); weg[z].unshift(it); woordenWeg += it.woorden; ingegrepen = true;
  }
  verder.vandaag = weg.vandaag.length; verder.weten = weg.weten.length;
  ['vandaag', 'weten'].forEach(function (z) {
    houd[z].forEach(function (it) { it.regels.forEach(function (i) { zicht[i] = true; }); });
    if (echte(z).length) kopVan[z].forEach(function (i) { zicht[i] = true; });
  });
  // 4. de zichtbare tekst in vaste volgorde: boven, Vandaag (+ beschermde punten), Goed om te weten, losse slotregels, Verder, VRAAG
  const schoon = function (x) { return String(x).replace(KLEIN_GEZIEN_RE, '').replace(/[ \t]+$/, ''); };
  const deel = function (z) { const l = []; r.forEach(function (x, i) { if (zicht[i] && zoneVan[i] === z && x.trim()) l.push(schoon(x)); }); return l; };
  const boven = [];
  r.forEach(function (x, i) { if (zicht[i] && zoneVan[i] === 'boven') { const y = schoon(x); if (y.trim() || (boven.length && boven[boven.length - 1] !== '')) boven.push(y); } });
  while (boven.length && !boven[boven.length - 1].trim()) boven.pop();
  const vd = deel('vandaag');
  if (extra.length) {
    if (!echte('vandaag').length) vd.splice(0, vd.length, '**Vandaag**');   // geen eigen Vandaag-kop meer zichtbaar: losse regels blijven er niet onder hangen
    extra.forEach(function (b) { b.regels.forEach(function (i, j) { vd.push(schoon(j === 0 && b.tekst ? b.tekst : r[i])); }); });
    if (!echte('vandaag').length) houd.vandaag.filter(function (it) { return it.los; }).forEach(function (it) { it.regels.forEach(function (i) { vd.push(schoon(r[i])); }); });
  }
  const slot = [], vragen = [];
  r.forEach(function (x, i) { if (zicht[i] && zoneVan[i] === 'slot') (/VRAAG AAN DAVID:/.test(x) ? vragen : slot).push(schoon(x)); });
  const regel = kleinRegel(verder, o.link);
  const blokken = [boven, vd, deel('weten'), slot, regel ? [regel] : [], vragen].filter(function (b) { return b.length; });
  const antwoord = blokken.map(function (b) { return b.join('\n'); }).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  const nVandaag = echte('vandaag').length + extra.length, nWeten = echte('weten').length;
  return {
    veranderd: antwoord !== bron.trim(), antwoord: antwoord, aanvulling: aanvulling,
    stil: aanvulling && nVandaag === 0 && !vraag,   // aanvulling zonder nieuws, termijn of vraag: geen seintje
    woorden_zicht: kleinWoorden(regel ? antwoord.replace(regel, '') : antwoord), woorden_vol: kleinWoorden(bron), woorden_weg: woordenWeg,
    vandaag: nVandaag, beschermd: extra.length, weten: nWeten, verder: verder, ingegrepen: ingegrepen, regel: regel,
  };
}

module.exports = { voorbij, STANDEN, STAND_TEKST, RUST_DAGEN, DOOR_MAX, DOOR_KOP, isKernRubriek, doorVan, metDoor, zonderDicht, laterDicht, punten, puntId, plat, vaultPad, bronVan, editieSleutel, snoei, zetStand, standenVan, correctieTekst, rustLopend, volgendeDag, correctiesVoorWachter,
  AV_MAX, AV_GEVOELIG, dagenTot, autovragen, alGevraagd, vraagDatum, agendaStaatAl, puntBij, gesprek, gesprekKort, GESPREK_STUK_MAX, KAART_TITEL_MAX, KAART_WAAROM_MAX, kaartVanVraag, actiePunten, dichtPunten, lijstRegelTekst, zelfdeZaak, actiesVoorWachter, actieWoorden, actieLijkt,
  klein, kleinWoorden, KLEIN_LINK, KLEIN_VANDAAG_MAX, KLEIN_WETEN_MAX, KLEIN_WOORDEN_MAX };
