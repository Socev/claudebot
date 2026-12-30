'use strict';
/*
 * snel-mensen.js — één lijst van mensen voor het snelle antwoord (wv5214, 26-12-2026).
 *
 * WAAROM. David 26-12: "Wat is …'s adres? … Ik geef allebei de adressen … 2 seconden klaar." De snelle laag las alleen Google Contacten: hij gaf bij
 * een voornaam het adres van de praktijk en maar één van de twee naamgenoten, en bij een ander een oude co-assistent. Hier komen Nmbrs (woonadres, telefoon,
 * mail, geboortedatum, uren, in en uit dienst) en Contacten samen tot één persoon, met erbij wie het is en hoe dichtbij hij staat.
 *
 * HOE (puur: geen net, geen schijf, geen klok).
 *   nmbrsMensen({ bedrijven, info, adressen, historie, namen, vandaag }) → wat er in de nachtkopie komt (nmbrs/mensen.json, 0600; server-delen/snel-antwoord.js)
 *   maakLijst({ nmbrs, team, contacten, vandaag }) → [{ naam, namen, wat, rang, dienst, tel, mail, adres, werkadres, geb, uren, dagen, sinds, … }]
 *   zoek(lijst, woorden) → { kern, rest }
 * rang: 0 werkt nu bij een van zijn praktijken · 1 dichtbij (familie, vrienden, collega's in Leusden) · 2 contact · 3 oud (uit dienst, co-assistent).
 * Dezelfde persoon = zelfde voornaam plus zelfde telefoon, mail, geboortedatum of achternaam. Een adres dat van een praktijk is, is nooit een woonadres.
 */
const norm = (s) => String(s == null ? '' : s).normalize('NFKD').replace(/[̀-ͯ​]/g, '').toLowerCase();
const woorden = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const TUSSEN = new Set('van de der den ter ten het t la le v d vd vdr von el al'.split(' '));
const tel9 = (t) => { const d = String(t == null ? '' : t).replace(/[^0-9]/g, ''); return d.length >= 8 ? d.slice(-9) : ''; };
const eenRegel = (s) => String(s == null ? '' : s).replace(/[​]/g, '').replace(/\s+/g, ' ').trim();
// wv5382 (David 30-12-2026): alle mailadressen van Groenhouten zijn over van hapleusden.nl naar hpgroenhouten.nl. Een oude kaart toont dus het nieuwe adres, en oud en nieuw tellen als hetzelfde.
const mailSchoon = (m) => eenRegel(m).toLowerCase().replace(/@hapleusden\.nl$/, '@hpgroenhouten.nl');

const KORT_NET = /^0(?:1[0358]|2[0346]|3[03568]|4[0356]|5[0358]|7\d|8[58])/;   // netnummers van drie cijfers; de rest heeft er vier (0342)
function telToon(t) {
  const s = String(t == null ? '' : t).trim(), d = s.replace(/[^0-9]/g, '');
  const nl = /^\+?31\d{9}$/.test(d) || (/^\+31/.test(s) && d.length === 11) ? '0' + d.slice(-9) : /^0\d{9}$/.test(d) ? d : /^[1-9]\d{8}$/.test(d) && !/^\+/.test(s) ? '0' + d : null;
  if (!nl) return s;
  return nl[1] === '6' ? nl.replace(/^(06)(\d{4})(\d{4})$/, '$1 $2 $3') : KORT_NET.test(nl) ? nl.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3') : nl.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3');
}
const FUNCTIE = [[/poh.?ggz|po ggz/i, 'POH-GGZ'], [/^poh-?s/i, 'POH-S']];
const functieKort = (f) => { const t = eenRegel(f); const x = FUNCTIE.find((y) => y[0].test(t)); return x ? x[1] : t.charAt(0).toLowerCase() + t.slice(1); };
const nieuwste = (l, sleutel) => l.slice().sort((a, b) => (sleutel(a) < sleutel(b) ? 1 : -1))[0];
const per = (p) => (p ? String(p.year).padStart(4, '0') + '-' + String(p.period).padStart(2, '0') : '');

/* Eén rij per dienstverband. info/adressen = antwoorden van Nmbrs per bedrijf (personalinfo, addresses); historie = wat de dagelijkse ronde al
   bewaart (dienstverband, functie, rooster); namen = { employeeId: naam uit het personeelsdossier }. prive = privateInfos: het BSN gaat sinds
   wv5382 mee (David 30-12: "in een vingerknip beschikbaar"). Velden buiten deze lijst gaan niet mee (geen IBAN). */
function nmbrsMensen(o) {
  const uit = [];
  const adr = {}; (o.adressen || []).forEach((e) => { adr[e.employeeId] = e.addresses || []; });
  const bsn = {}; (o.prive || []).forEach((e) => { const x = nieuwste((e.privateInfos || []).filter((y) => y && y.BSN), (y) => String(y.createdAt || '')); if (x) bsn[e.employeeId] = String(x.BSN); });
  (o.info || []).forEach((e) => {
    const ruw = (e.info || []).slice().sort((a, b) => (per(a.period) + a.createdAt < per(b.period) + b.createdAt ? -1 : 1)), nuGeldig = ruw.filter((x) => per(x.period) <= String(o.vandaag || '9999-12').slice(0, 7));
    const l = nuGeldig.length ? nuGeldig : ruw;   // een wijziging die nog moet ingaan telt nog niet
    if (!l.length) return;
    const h = (o.historie || {})[e.employeeId] || {}, laatst = l[l.length - 1], b = laatst.basicInfo || {}, k = laatst.contactInfo || {};
    const voor = l.map((x) => (x.basicInfo || {}).firstName).filter(Boolean).pop() || h.voornaam || '';
    const naam = eenRegel([voor, b.prefix, b.lastName].filter(Boolean).join(' '));
    // het adres dat nu geldt: een al ingevoerde verhuizing telt pas vanaf haar maand (wie nog moet beginnen heeft alleen een toekomstig adres)
    const al = (adr[e.employeeId] || []).filter((x) => x.type === 'homeAddress' && !/^postbus$/i.test(String(x.street || '').trim())), geldig = al.filter((x) => per(x.period) <= String(o.vandaag || '9999-12').slice(0, 7));
    const a = geldig.length ? nieuwste(geldig, (x) => per(x.period) + x.createdAt) : al.slice().sort((x, y) => (per(x.period) < per(y.period) ? -1 : 1))[0];
    const dv = nieuwste(h.dienstverband || [], (x) => x.startDate) || {}, fu = nieuwste(h.functie || [], (x) => x.createdAt), ro = (h.rooster || []);
    uit.push({ id: e.employeeId, bedrijf: o.bedrijven[e.companyId || e._bedrijf] || e._bedrijf, naam, dossiernaam: (o.namen || {})[e.employeeId] || null,
      geb: ((laatst.birthInfo || {}).birthDate || '').slice(0, 10) || null, bsn: bsnGoed(bsn[e.employeeId]),
      tel: [k.privateMobilePhone, k.privatePhone, k.businessMobilePhone, k.businessPhone, k.otherPhone].filter(Boolean), mail: [k.privateEmail, k.businessEmail].filter(Boolean),
      adres: a ? { straat: eenRegel([a.street, a.houseNumber].filter(Boolean).join(' ') + (a.houseNumberAddition ? ' ' + a.houseNumberAddition : '')), postcode: eenRegel(a.postalCode), plaats: eenRegel(a.city) } : null,
      functie: fu ? functieKort(fu.description) : null, begin: (dv.startDate || '').slice(0, 10) || null, eind: (dv.endDate || '').slice(0, 10) || null, dienstjaren: (dv.seniorityDate || '').slice(0, 10) || null,
      rooster: ro.map((x) => ({ van: String(x.startDate || '').slice(0, 10), uren: x.weekuren != null ? x.weekuren : x.hoursPerWeek, dagen1: x.dagen1, dagen2: x.dagen2 })).sort((x, y) => (x.van < y.van ? 1 : -1)).slice(0, 4) });
  });
  return uit;
}

/* Een BSN telt alleen als de elfproef klopt; een kwijtgeraakte voorloopnul komt terug. → '012345678' of null */
function bsnGoed(x) {
  const d = String(x == null ? '' : x).replace(/[\s.-]/g, ''); if (!/^\d{8,9}$/.test(d)) return null;
  const n = d.padStart(9, '0'), som = n.split('').reduce((a, c, i) => a + Number(c) * (i === 8 ? -1 : 9 - i), 0);
  return som !== 0 && som % 11 === 0 ? n : null;
}
/* De naslagpagina "Stamgegevens personen" (wv5382): elke tabel met een kolom Persoon; de kop erboven zegt wie het zijn ("Praktijkhouders Groenhouten").
   → [{ naam, voluit, groep, geb, bsn, big, agb, tel, mail }]. Een nummer dat niet klopt (elfproef, lengte) wordt { fout: true }: dan geen snel antwoord. */
const STAMKOLOM = [['naam', /^persoon$/], ['voluit', /^naam\b/], ['geb', /^gebo/], ['bsn', /^bsn/], ['big', /^big/], ['agb', /^agb/], ['tel', /^(?:mobiel|telefoon)/], ['mail', /^e?-?mail/]];
function stamgegevens(tekst) {
  const uit = []; let groep = '', kol = null;
  const cellen = (r) => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((x) => eenRegel(x.replace(/\[\[[^\]]*?\\?\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, (_, y) => y.split('/').pop()).replace(/[*`]/g, '')));
  String(tekst || '').split('\n').forEach((r) => {
    const k = /^#+\s+(.+)$/.exec(r); if (k) { groep = eenRegel(k[1]); kol = null; return; }
    if (!/^\s*\|/.test(r)) { kol = null; return; }
    const c = cellen(r); if (c.every((x) => /^:?-*:?$/.test(x))) return;
    if (!kol) { kol = c.map((x) => (STAMKOLOM.find((y) => y[1].test(norm(x))) || [null])[0]); if (kol.indexOf('naam') < 0) kol = []; return; }
    const p = { groep, tel: [], mail: [] };
    kol.forEach((n, i) => { const w = c[i]; if (!n || !w || /^[-–?]+$/.test(w)) return;
      if (n === 'tel') p.tel.push(...(w.match(/(?:\+31|0)[\s\d()-]{8,16}\d/g) || [])); else if (n === 'mail') p.mail.push(...(w.match(/[^\s@<>;,|()]+@[^\s@<>;,|()]+\.[a-z]{2,}/gi) || []));
      else if (n === 'geb') { const g = /^(\d{1,2})-(\d{1,2})-((?:19|20)\d{2})$/.exec(w); p.geb = g ? g[3] + '-' + g[2].padStart(2, '0') + '-' + g[1].padStart(2, '0') : { fout: true }; }
      else if (n === 'bsn') p.bsn = bsnGoed(w) || { fout: true };
      else if (n === 'big' || n === 'agb') { const d = w.replace(/[\s.-]/g, ''); p[n] = (n === 'big' ? /^\d{10,11}$/ : /^\d{8}$/).test(d) ? d.padStart(n === 'big' ? 11 : 8, '0') : { fout: true }; }
      else p[n] = w; });
    if (p.naam && woorden(p.naam).length > 1) uit.push(p);
  });
  return uit;
}

const PRAKTIJK = { TG: 'Tolgaarde', GH: 'Groenhouten', POT: 'POT', HOLD: 'Holding' };
const DICHT_GROEP = /^(family|friends|ice|starred|shizzle|sl - tolgaarde|huisartsen leusden)/i;
const DICHT_MAIL = /@(huisartsentolgaarde|hapleusden|hpgroenhouten|huisartsengroenhouten|huisartseneemland)\.nl$/i;
const OUD = /\b(co-?ass\w*|oud-|ex-|voormalig\w*|stagiair\w*|\(oud\))/i;
// achternaam die telt voor "dezelfde": het eerste woord na de voornaam dat geen tussenvoegsel is
/* Contactregels uit een personeelsdossier in de Brain ("| Mobiel | … |"): [{ naam, praktijk, oud, tel, mail, adres, geb }]. Vult aan wat Nmbrs en Contacten missen. */
function dossier(pad, tekst) {
  const kop = String(pad).split('/'), bestand = kop.pop().replace(/\.md$/, ''), naam = bestand.split(' - ')[0].trim(), wat = bestand.split(' - ').slice(1).join(' - ');
  if (woorden(naam).length < 2 || /^(?:personeel|index|sollicit|vacature|format|sjabloon)/i.test(naam) || /\d/.test(naam)) return null;
  const uit = { naam, praktijk: /Tolgaarde/.test(pad) ? 'Tolgaarde' : /Groenhouten/.test(pad) ? 'Groenhouten' : 'POT', functie: eenRegel(wat.replace(/\([^)]*\)/g, '')) || null, oud: /\boud\b|uit dienst|gestopt|vertrokken|sollicit/i.test(wat), tel: [], mail: [], adres: null, geb: null };
  String(tekst || '').split('\n').forEach((r) => {
    const m = /^\|\s*([^|]+?)\s*\|\s*(.+?)\s*\|\s*$/.exec(r.replace(/\*\*/g, '')); if (!m) return; const k = norm(m[1]), w = m[2];
    if (/^(?:mobiel|telefoon|telefoonnummer|mobiel nummer)$/.test(k)) (w.match(/(?:\+31|0)[\s\d()-]{8,16}\d/g) || []).forEach((t) => uit.tel.push(t));
    else if (/^(?:e-?mail|mailadres|e-?mail \((?:prive|werk)\))$/.test(k)) (w.match(/[^\s@<>;,|()[\]`]+@[^\s@<>;,|()[\]`]+\.[a-z]{2,}/gi) || []).forEach((t) => uit.mail.push(t));
    else if (/^(?:adres|woonadres|woonplaats)$/.test(k) && !uit.adres) { const a = /^(?:[^(|]*\()?([^,;(|]*?\d+\s?[a-z]{0,3}(?:-\d+)?)\s*,?\s*(\d{4})\s?([A-Z]{2})\s+([^,;()|.]+)/.exec(w); if (a) uit.adres = { straat: eenRegel(a[1]), postcode: a[2] + ' ' + a[3], plaats: eenRegel(a[4]) }; }
    else if (/^(?:geboortedatum|geboren)$/.test(k) && !uit.geb) { const g = /\b(\d{1,2})-(\d{1,2})-(19|20)(\d{2})\b/.exec(w); if (g) uit.geb = g[3] + g[4] + '-' + g[2].padStart(2, '0') + '-' + g[1].padStart(2, '0'); }
  });
  return uit;
}
const KRUIMEL = /\((?:[^)]*)\)|\s[-|–]\s.*$|\bREAL\b|\s\d+$/g;
const naamKern = (s) => eenRegel(String(s || '').replace(KRUIMEL, ' '));
let geheugen = new Map();   // per lijstbouw: dezelfde namen worden vaak vergeleken
function achter(s) { let l = geheugen.get(s); if (!l) { l = woorden(naamKern(s)).slice(1).filter((x) => !TUSSEN.has(x)); geheugen.set(s, l); } return l; }

const huisnr = (s) => (/\s(\d+\s?[a-z]{0,3})(?:,|$)/i.exec(String(s)) || ['', ''])[1].replace(/\s/g, '').toLowerCase();
function contactAdres(a) {
  if (!a || typeof a !== 'object') return null;
  let straat = eenRegel(a.straat).replace(/\b\d{4}\s?[A-Z]{2}\b,?/g, '').replace(/[,\s]+$/, '').trim().replace(/^(\d+\s?[A-Za-z]?)\s+(\D.*)$/, '$2 $1'), pc = eenRegel(a.postcode).toUpperCase().replace(/^(\d{4})\s?([A-Z]{2})$/, '$1 $2'), plaats = eenRegel(a.plaats);
  const vol = eenRegel(String(a.volledig || '').replace(/\n/g, ', '));
  if (!pc) { const m = /\b(\d{4})\s?([A-Z]{2})\b/.exec(vol); if (m) pc = m[1] + ' ' + m[2]; }
  if (!straat) straat = vol.split(',')[0] || '';
  return { straat: straat, postcode: pc, plaats: plaats, label: String(a.label || '').toUpperCase() };
}
const adresSleutel = (a) => norm(a.straat).replace(/[^\p{L}\p{N}]/gu, '');
const adresToon = (a) => [a.straat, [a.postcode, a.plaats].filter(Boolean).join(' ')].filter(Boolean).join(', ');

function maakLijst(o) {
  const vandaag = o.vandaag, lijst = [];
  geheugen = new Map();
  const plus = (dag, n) => new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const nieuw = (naam) => { const p = { naam: naam, namen: [naam], rang: 9, dienst: [], tel: [], mail: [], adres: [], werkadres: [], geb: null, nr: { bsn: [], big: [], agb: [] }, voluit: null, groep: [], wat: null, bronnen: new Set() }; lijst.push(p); return p; };
  const zet = (l, w, sleutel, bron) => { const x = l.find((y) => y.k === sleutel); if (x) { if (x.bron.indexOf(bron) < 0) x.bron.push(bron); return; } l.push({ w: w, k: sleutel, bron: [bron] }); };
  const telZet = (p, t, bron) => { const k = tel9(t); if (k) zet(p.tel, telToon(t), k, bron); };
  const mailZet = (p, m, bron) => { const s = mailSchoon(m); if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(s)) zet(p.mail, s, s, bron); };
  // ── Nmbrs: één persoon per voornaam + geboortedatum, met ook dezelfde achternaam, mail of telefoon (wie terugkwam staat er vaker in) ──
  const perMens = new Map(), hoortBij = (p, e) => { const a = achter(e.naam); return p.namen.some((n) => achter(n).some((w) => a.indexOf(w) >= 0)) || e.tel.some((t) => tel9(t) && p.tel.some((x) => x.k === tel9(t))) || e.mail.some((m) => p.mail.some((x) => x.k === mailSchoon(m))); };
  (o.nmbrs || []).slice().sort((a, b) => ((b.begin || '') < (a.begin || '') ? -1 : 1)).forEach((e) => {
    const sl = (woorden(e.naam)[0] || '') + '|' + (e.geb || e.id);
    let p = (perMens.get(sl) || []).find((x) => hoortBij(x, e));
    if (!p) { p = nieuw(e.dossiernaam || e.naam); perMens.set(sl, (perMens.get(sl) || []).concat([p])); p.bronnen.add('nmbrs'); p.geb = e.geb; }
    if (e.dossiernaam && p.namen.indexOf(e.dossiernaam) < 0) p.namen.push(e.dossiernaam);
    if (e.naam && p.namen.indexOf(e.naam) < 0) p.namen.push(e.naam);
    const nu = !!e.begin && e.begin <= plus(vandaag, 120) && (!e.eind || e.eind >= vandaag);
    (p.ids = p.ids || []).push(e.id);
    p.dienst.push({ praktijk: PRAKTIJK[e.bedrijf] || e.bedrijf, functie: e.functie, begin: e.begin, eind: e.eind, dienstjaren: e.dienstjaren, nu: nu, rooster: e.rooster || [] });
    if (e.bsn) zet(p.nr.bsn, e.bsn, e.bsn, 'Nmbrs');
    e.tel.forEach((t) => telZet(p, t, 'Nmbrs')); e.mail.forEach((m) => mailZet(p, m, 'Nmbrs'));
    if (e.adres && e.adres.straat) zet(p.adres, adresToon(e.adres), adresSleutel(e.adres), 'Nmbrs');
    p.rang = Math.min(p.rang, nu ? 0 : 3);
  });
  lijst.forEach((p) => { p.adres = p.adres.slice(0, 1); });   // het jongste dienstverband wint
  // ── het team van Tolgaarde (ook wie niet in Nmbrs staat: de waarnemers en praktijkhouders) ──
  (o.team || []).forEach((t) => {
    // op personeelsnummer; zonder nummer op voornaam én achternaam. Nooit op alleen de voornaam: dan raken twee naamgenoten door elkaar (review 26-12)
    const ac = achter(t.naam), kan = lijst.filter((x) => (t.nmbrs_id ? (x.ids || []).indexOf(t.nmbrs_id) >= 0 : x.dienst.some((d) => d.praktijk === 'Tolgaarde' && d.nu) && x.namen.some((n) => woorden(n)[0] === woorden(t.naam)[0] && achter(n).some((w) => ac.indexOf(w) >= 0))));
    let p = kan.length === 1 ? kan[0] : null;
    if (!p) { p = nieuw(t.naam); p.rang = 0; p.dienst.push({ praktijk: 'Tolgaarde', functie: t.functie || t.groep, begin: null, eind: null, nu: true, rooster: [] }); }
    else { if (p.namen.indexOf(t.naam) < 0) p.namen.unshift(t.naam); p.naam = t.naam; if (t.functie) p.dienst.forEach((d) => { if (d.praktijk === 'Tolgaarde' && d.nu) d.functie = t.functie; }); }
    p.team = t.sleutel;
  });
  // ── de naslagpagina Stamgegevens personen (wv5382): praktijkhouders en waarnemers met BSN, BIG en AGB; staat vóór Contacten, dus een kaart hoort er daarna bij ──
  (o.stam || []).forEach((e) => {
    const v = woorden(e.naam)[0], ac = achter(e.naam), kan = lijst.filter((x) => !(typeof e.geb === 'string' && x.geb && x.geb !== e.geb) && x.namen.some((n) => woorden(n)[0] === v && achter(n).some((w) => ac.indexOf(w) >= 0 && w.length > 2)));
    let p = kan.length === 1 ? kan[0] : null;
    if (!p) { p = nieuw(e.naam); p.rang = 1; p.wat = e.groep ? e.groep.replace(/^(praktijkhouder|waarnemer)s\b/i, (_, x) => x.toLowerCase()) : null; }
    else if (p.namen.indexOf(e.naam) < 0) p.namen.push(e.naam);
    if (e.groep) p.groep.push(norm(e.groep)); if (e.voluit) p.voluit = e.voluit;
    ['bsn', 'big', 'agb'].forEach((n) => { if (typeof e[n] === 'string') zet(p.nr[n], e[n], e[n], 'stam'); else if (e[n]) p.nr[n].fout = true; });
    if (typeof e.geb === 'string' && !p.geb) p.geb = e.geb;
    e.tel.forEach((t) => telZet(p, t, 'stam')); e.mail.forEach((m) => mailZet(p, m, 'stam')); p.bronnen.add('stam');
  });
  // ── personeelsdossiers uit de Brain: vult aan (het adres alleen als Nmbrs er geen heeft); wie nergens anders staat (een waarnemer) komt erbij ──
  (o.dossiers || []).forEach((e) => {
    const v = woorden(e.naam)[0], ac = achter(e.naam);
    let p = lijst.find((x) => x.namen.some((n) => woorden(n)[0] === v) && ((e.geb && x.geb === e.geb) || x.namen.some((n) => achter(n).some((w) => ac.indexOf(w) >= 0 && w.length > 2))));
    if (!p) { p = nieuw(e.naam); p.rang = e.oud ? 3 : 1; p.wat = (e.functie ? e.functie + ', ' : '') + e.praktijk; }
    else if (p.namen.indexOf(e.naam) < 0) p.namen.push(e.naam);
    e.tel.forEach((t) => telZet(p, t, 'dossier')); e.mail.forEach((m) => mailZet(p, m, 'dossier')); if (!p.geb) p.geb = e.geb;
    if (e.adres && !p.adres.length) zet(p.adres, adresToon(e.adres), adresSleutel(e.adres), 'dossier');
  });
  // ── Contacten ──
  const werk = werkadressen(o);
  // per voornaam zoeken, niet door de hele lijst: 3.111 contacten × 3.000 mensen kostte 2,9 s rekenen in de server (gemeten 26-12)
  const perVoor = new Map(), leg = (n, p) => { const v = woorden(n)[0]; if (!v) return; const l = perVoor.get(v) || []; if (l.indexOf(p) < 0) l.push(p); perVoor.set(v, l); };
  lijst.forEach((p) => p.namen.forEach((n) => leg(n, p)));
  const gedeeld = new Map(), wieHeeft = new Map();
  (o.contacten || []).forEach((c) => { const v = eenRegel(c.weergavenaam).toLowerCase(); [c.telefoon_primair].concat(c.telefoons_e164 || []).map(tel9).concat([c.email_primair].concat(c.emails_plat || []).map(mailSchoon)).filter(Boolean).forEach((k) => { if (!wieHeeft.has(k)) wieHeeft.set(k, new Set()); wieHeeft.get(k).add(v); }); });
  wieHeeft.forEach((v, k) => gedeeld.set(k, v.size));
  (o.contacten || []).forEach((c) => {
    const naam = eenRegel(c.weergavenaam); if (!naam) return;
    const kern = naamKern(naam) || naam, voor = woorden(kern)[0] || '', ac = achter(kern);
    const tels = [c.telefoon_primair].concat(c.telefoons_e164 || []).map(tel9).filter(Boolean), mails = [c.email_primair].concat(c.emails_plat || []).filter(Boolean).map(mailSchoon);
    const eigenNr = (k, x) => /^6/.test(k) && (gedeeld.get(k) || 0) < 3 || achter(kern).some((w) => x.namen.some((n) => achter(n).indexOf(w) >= 0));   // een praktijknummer bewijst niet wie het is
    const past = voor ? (perVoor.get(voor) || []).filter((x) => {
      if (c.verjaardag && x.geb && /^\d{4}-/.test(c.verjaardag) && c.verjaardag !== x.geb) return false;   // andere geboortedatum = een ander mens
      if (c.verjaardag && x.geb && c.verjaardag === x.geb) return true;
      if (x.tel.some((t) => tels.indexOf(t.k) >= 0 && eigenNr(t.k, x)) || x.mail.some((m) => mails.indexOf(m.k) >= 0 && (gedeeld.get(m.k) || 0) < 3 && !/^(?:info|praktijk|assistente?|balie|receptie|contact|huisarts(?:en)?)@/.test(m.k))) return true;
      return ac.length > 0 && x.namen.some((n) => { const b = achter(n); return b.some((w) => ac.indexOf(w) >= 0 && w.length > 2) && (b[0] === ac[0] || ac.every((w) => b.indexOf(w) >= 0) || b.every((w) => ac.indexOf(w) >= 0)); });
    }) : [];
    // hoort de kaart bij twee mensen, dan alleen bij wie ook telefoon, mail of geboortedatum gelijk is; blijft het dubbel, dan een eigen kaart
    const vast = past.filter((x) => (c.verjaardag && x.geb === c.verjaardag) || x.tel.some((t) => tels.indexOf(t.k) >= 0) || x.mail.some((m) => mails.indexOf(m.k) >= 0));
    let p = past.length === 1 ? past[0] : vast.length === 1 ? vast[0] : null;
    const groepen = c.groepen || [];
    const oud = OUD.test(naam) || OUD.test(c.notities || '') || OUD.test(c.functie || '');
    const dicht = !oud && (groepen.some((g) => DICHT_GROEP.test(g)) || mails.some((m) => DICHT_MAIL.test(m)) || /hap leusden/i.test(naam));
    if (!p) { p = nieuw(naam); p.rang = oud ? 3 : dicht ? 1 : 2; p.wat = watContact(c, naam, groepen); leg(kern, p); }
    else { if (p.namen.indexOf(naam) < 0) p.namen.push(naam); if (p.rang > 0 && p.rang < 3) p.rang = Math.min(p.rang, oud ? 3 : dicht ? 1 : 2); if (!p.wat) p.wat = watContact(c, naam, groepen); }
    p.bronnen.add('contacten');
    [c.telefoon_primair].concat(c.telefoons_e164 || []).forEach((t) => telZet(p, t, 'Contacten'));
    [c.email_primair].concat(c.emails_plat || []).forEach((m) => mailZet(p, m, 'Contacten'));
    if (!p.geb && /^\d{4}-\d{2}-\d{2}$/.test(c.verjaardag || '')) p.geb = c.verjaardag;
    (c.adressen || []).map(contactAdres).forEach((a) => {
      if (!a || !a.straat || !/\d/.test(a.straat)) return;
      const k = adresSleutel(a);
      if (a.label === 'WORK' || werk.has(k)) { if (!p.werkadres.some((x) => x.k === k)) p.werkadres.push({ w: adresToon(a), k: k, bron: ['Contacten'] }); return; }
      if (p.adres.some((x) => x.bron[0] !== 'Contacten')) return;   // Nmbrs of het dossier is de bron voor een medewerker
      if (!a.postcode && !a.plaats) return;                     // half adres = geen adres
      const zelfde = p.adres.find((x) => x.k === k || (a.postcode && x.pc === a.postcode && huisnr(x.w) === huisnr(a.straat)));
      if (!zelfde) p.adres.push({ w: adresToon(a), k: k, pc: a.postcode || null, bron: ['Contacten'] });
      else if (a.postcode && !zelfde.pc) { zelfde.w = adresToon(a); zelfde.pc = a.postcode; }
    });
  });
  lijst.forEach((p) => { const v = woorden(p.naam)[0], m = p.namen.map((n) => String(n).split(' ')[0]).find((x) => norm(x) === v && x !== norm(x) && /[^\x00-\x7f]/.test(x)); if (m) p.naam = p.naam.replace(/^\S+/, m); });   // René, niet Rene
  lijst.forEach((p) => { p.oms = omschrijf(p); p._voluit = p.namen.map(woorden); p._kaal = p.namen.map((n) => woorden(String(n).replace(ERBIJ, ' '))); });
  geheugen = new Map();
  return lijst;
}
// Een adres dat bij de praktijk hoort: de vaste lijst, plus elk adres dat bij drie of meer verschillende voornamen in Contacten staat.
function werkadressen(o) {
  const s = new Set((o.praktijkadressen || []).map((x) => norm(x).replace(/[^\p{L}\p{N}]/gu, ''))), tel = new Map();
  (o.contacten || []).forEach((c) => (c.adressen || []).map(contactAdres).forEach((a) => {
    if (!a || !/\d/.test(a.straat)) return;
    const k = adresSleutel(a); if (!tel.has(k)) tel.set(k, new Set()); tel.get(k).add(woorden(c.weergavenaam).slice(-1)[0]);
  }));
  tel.forEach((v, k) => { if (v.size >= 3) s.add(k); });
  return s;
}
function watContact(c, naam, groepen) {
  if (c.functie && c.organisatie) return eenRegel(c.functie) + ', ' + eenRegel(c.organisatie);
  if (c.organisatie || c.functie) return eenRegel(c.organisatie || c.functie);
  const g = (groepen || []).find((x) => /^(family|friends|shizzle)/i.test(x)) || (groepen || []).find((x) => /waarnemers|huisartsen/i.test(x));
  if (!g) return null;
  return /^family/i.test(g) ? 'familie' : /^friends/i.test(g) ? 'vriend' : /^shizzle/i.test(g) ? 'Shizzle' : /waarnemers/i.test(g) ? 'waarnemer' : 'huisarts';
}
function omschrijf(p) {
  const nu = p.dienst.filter((d) => d.nu), l = nu.length ? nu : p.dienst;
  if (l.length) { const d = l[0]; return (d.functie ? d.functie + ', ' : '') + d.praktijk + (nu.length ? '' : ', uit dienst sinds ' + String(d.eind || '').split('-').reverse().map(Number).join('-')); }
  return p.wat || null;
}

/* Elk woord uit de vraag moet een heel woord van één en dezelfde naam zijn; pas als niemand zo past telt het begin van een woord. Een voornaam
   in de vraag raakt bij één woord alleen de voornaam of de achternaam, nooit een woord tussen haakjes ("moeder Pieter"). */
const ERBIJ = /\([^)]*\)|\bmoeder\b.*|\bvader\b.*|\bmdr\b.*/gi;
function zoek(lijst, w0) {
  const w = w0.map(norm).filter((x) => x && !TUSSEN.has(x));
  if (!w.length || w.some((x) => x.length < 2)) return { kern: [], rest: [], alle: [] };
  const raak = (test) => lijst.filter((p) => (w.length === 1 ? p._kaal : p._voluit).some((ww) => w.every((x) => ww.some((y) => test(y, x)))));
  let l = raak((y, x) => y === x), heel = true;
  if (!l.length) { l = raak((y, x) => x.length >= 3 && y.indexOf(x) === 0); heel = false; }
  // bij één woord: is er iemand die zo van voren heet, dan tellen achternamen niet ("Pieter" is niet Jan Pieter)
  if (w.length === 1) { const v = l.filter((p) => p._voluit.some((ww) => (heel ? ww[0] === w[0] : (ww[0] || '').indexOf(w[0]) === 0))); if (v.length) l = v; }
  l = l.slice().sort((a, b) => a.rang - b.rang || (a.naam < b.naam ? -1 : 1));
  const kern = l.filter((p) => p.rang <= 1);
  return { kern: kern.length ? kern : l.filter((p) => p.rang === 2), rest: kern.length ? l.filter((p) => p.rang > 1) : l.filter((p) => p.rang > 2), alle: l, heel: heel };
}

module.exports = { nmbrsMensen, bsnGoed, stamgegevens, mailSchoon, dossier, maakLijst, zoek, telToon, tel9, woorden, norm, adresToon, naamKern, TUSSEN };
