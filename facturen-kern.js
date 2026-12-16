'use strict';
/*
 * facturen-kern.js — de kern van de Facturen-app (wv797, fase F1a, 22-10-2026). Bouwplan: vault 01_Ontwikkeling/Facturen-app - bouwplan
 * (App, 22-10-2026).md § 4.1 en § 7; ontwerp v2 (mk-scripts/facturen/overdracht-2210/bouwplan.md) § 4.4 (status en betaalspoor) en § 4.5
 * (besliskader); contracten/koerier-api.md (vingerafdruk).
 *
 * WAAROM. De beslissing welke entiteit, betaalwijze en controles bij een factuur horen, moet getoetst en puur zijn vóór er routes of
 * schermen op komen (les FV2 7: logica in getoetste code, niet in n8n). Elke stap van het besliskader is een losse functie; de uitkomst
 * is een voorstel + redenen + controles + besluitrijen. Een mens bevestigt altijd (in v1 gaat niets vanzelf door).
 *
 * PUUR. Geen bestand-, netwerk- of procesmodule, geen klok: `vandaag` en `nu` komen in de context (CI-poort in build.yml, zoals
 * bank-archief.js). Opslaan doet facturen-db.js (F1c), routes facturen.js (F2), mail en pdftotext de koerier (F4).
 *
 * NIET ONDERHANDELBAAR (bouwplan § 1). Geen code die betaalt. Privé krijgt nooit een opdracht (maakOpdracht weigert; de database
 * dwingt het in F1c nog eens af). Nieuw IBAN blokkeert Bevestigen tot Nagebeld. Deterministisch eerst: een modelkandidaat is hooguit
 * één stem en vult alleen lege velden (wv3762: ook bij een patiëntkenmerk; dat is een vlag voor David, geen rem). De factuurtekst is VLUCHTIG: geen functie geeft hem (of een
 * stuk ervan) terug; redenen en besluiten noemen velden, nooit tekstfragmenten, en een patiëntkenmerk noemt alleen de soort.
 */
const crypto = require('crypto');

class KernFout extends Error {
  constructor(code, melding) { super(melding || code); this.code = code; }
}

// ───────────────────────────── basis: tekst, bedragen, datums ─────────────────────────────

function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function zonderAccenten(s) { return String(s == null ? '' : s).normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
// Onzichtbare opmaaktekens weg, NBSP en smalle spaties gewoon, NFKC (zoals appBsnMasker in server.js). Witruimte ingeklapt (hooguit één
// spatie, hooguit één lege regel) en begrensd op 200.000 tekens (contract koerier-api.md): zo kan geen regex in deze kern op een lange
// reeks spaties of regeleinden blijven hangen (diffreview wv797 #1). Idempotent, dus posities in schoon(x) gelden ook in schoon(schoon(x)).
const MAX_TEKST = 200000;
function schoon(s) {
  return String(s == null ? '' : s).slice(0, MAX_TEKST * 2).replace(/\p{Cf}/gu, '').normalize('NFKC').replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, MAX_TEKST);
}
function normNaam(s) {
  return zonderAccenten(s).toLowerCase().replace(/&/g, ' en ')
    .replace(/\b(b\.?\s?v\.?|n\.?\s?v\.?|v\.?\s?o\.?\s?f\.?|c\.?\s?v\.?|ltd|gmbh|inc|bvba|sarl|s\.?a\.?)(?=\s|$|[.,])/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function normNummer(s) { return s == null ? null : String(s).toUpperCase().replace(/[^A-Z0-9]/g, '') || null; }

// Decimaal als tekst ("1234.5", "-0.02") → centen, exact (geen float); > 2 decimalen half van nul af.
function decimaalNaarCenten(s) {
  const m = /^\s*([+-])?(\d+)(?:\.(\d+))?\s*$/.exec(String(s == null ? '' : s));
  if (!m) return null;
  const dec = (m[3] || '');
  let c = Number(m[2]) * 100 + Number((dec + '00').slice(0, 2));
  if (dec.length > 2 && Number(dec[2]) >= 5) c += 1;
  if (!Number.isSafeInteger(c)) return null;
  return m[1] === '-' ? -c : c;
}

// Bedrag zoals op een factuur ("€ 1.234,56", "1,234.56", "-12,50", "12,50-") → centen. Altijd met twee decimalen.
function bedragNaarCenten(s) {
  const t = schoon(s).replace(/\s/g, '').replace(/[€$£]|EUR|USD|GBP|CHF/gi, '').replace(/−/g, '-').replace(/,(?:--?|—)(?=-?$)/, ',00');
  const m = /^(-)?(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+)([.,])(\d{2})(-)?$/.exec(t);
  if (!m) return null;
  if (m[2].indexOf(m[3]) >= 0) return null;   // duizendtal en decimaal met hetzelfde teken: geen bedrag
  const heel = Number(m[2].replace(/[.,]/g, ''));
  const c = heel * 100 + Number(m[4]);
  return (m[1] || m[5]) ? -c : c;
}
// Bedrag op een regel: twee decimalen of ",-"; een min telt alleen direct tegen het getal of het valutateken ("oktober - € 12,50" is
// positief); niet gevolgd door een cijfer, procent of ".2026" (datum 22.10.2026 is geen bedrag). Spatie als duizendtal alleen na een
// valutateken ("€ 1 234,56"; "aantal 3 120,00" blijft 120,00).
const BEDRAG_RE = /(?<![\d.,])(?:(-|−)(?=[€$£\d]|EUR))?(?:(?:€|EUR|USD|GBP|CHF|\$|£) ?)?(?:(-|−)(?=\d))?(\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,3}(?:,\d{3})+\.\d{2}|\d+[.,]\d{2}|(?:\d{1,3}(?:\.\d{3})+|\d+),(?:--?|—))(?![\d%]|[.\-/]\d)(-(?! ?\d))?/g;
function bedragenIn(regel) {
  let r = String(regel).replace(/((?:€|EUR) ?-?)(\d{1,3}(?: \d{3})+,\d{2})(?!\d)/g, (_, a, n) => a + n.replace(/ /g, '.'));
  // Op een kortings- of creditregel telt ook "- € 5,00" (min met een spatie) als negatief (natoets #5).
  if (/korting|credit|aftrek|verrekend|retour/i.test(r)) r = r.replace(/(^|\s)[-−] (?=€|EUR|\d)/g, '$1-');
  const uit = []; let m; BEDRAG_RE.lastIndex = 0;
  while ((m = BEDRAG_RE.exec(r))) {
    const c = bedragNaarCenten((m[1] || m[2] ? '-' : '') + m[3] + (m[4] ? '-' : ''));
    if (c != null) uit.push({ c, punt: /^\d+\.\d{2}$/.test(m[3]), komma: /,(\d{2}|--?|—)$/.test(m[3]) });
  }
  // Gemengde notatie op één regel ("€ 121,00 per 01.11"): dan is "01.11" een datum, geen bedrag.
  const nl = uit.some((x) => x.komma);
  return uit.filter((x) => !(nl && x.punt)).map((x) => x.c);
}

function geldigeDatum(j, m, d) {
  if (!(j >= 1900 && j <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const x = new Date(Date.UTC(j, m - 1, d));
  if (x.getUTCFullYear() !== j || x.getUTCMonth() !== m - 1 || x.getUTCDate() !== d) return null;
  return x.toISOString().slice(0, 10);
}
function isIsoDatum(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && geldigeDatum(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)) === s; }
function dagenTussen(a, b) { return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000); }
function plusDagen(d, n) { const x = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)); return x.toISOString().slice(0, 10); }

const MAANDEN = {
  januari: 1, jan: 1, january: 1, februari: 2, feb: 2, february: 2, maart: 3, mrt: 3, march: 3, mar: 3, april: 4, apr: 4, mei: 5, may: 5,
  juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, augustus: 8, aug: 8, august: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10,
  october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const DATUM_BRON = '(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{1,2}\\s+[a-z]{3,9}\\.?\\s+\\d{4})';
function leesDatum(s) {
  const t = zonderAccenten(schoon(s)).toLowerCase().trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return geldigeDatum(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return geldigeDatum(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})$/.exec(t);
  if (m && MAANDEN[m[2]]) return geldigeDatum(+m[3], MAANDEN[m[2]], +m[1]);
  return null;
}

// ───────────────────────────── IBAN en BSN ─────────────────────────────

// IBAN-lengte per land (SEPA + een paar gangbare andere). Een land dat hier niet staat, is geen IBAN (diffreview wv797 natoets #8).
const IBAN_LENGTE = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GI: 23, GL: 18,
  GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24,
  SE: 24, SI: 19, SK: 24, SM: 27, VA: 22, AE: 23, IL: 23, SA: 24, TR: 26,
};
function ibanNorm(i) { return i == null ? null : String(i).replace(/\s+/g, '').toUpperCase() || null; }
function ibanMod97(i) {
  const s = ibanNorm(i);
  if (!s || !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(s)) return false;
  if (IBAN_LENGTE[s.slice(0, 2)] !== s.length) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of r) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}
function bsnElfproef(c) {
  const s = String(c == null ? '' : c).replace(/\D/g, '');
  if (!/^\d{9}$/.test(s) || /^0+$/.test(s)) return false;
  let som = 0;
  for (let i = 0; i < 8; i++) som += Number(s[i]) * (9 - i);
  return (som - Number(s[8])) % 11 === 0;
}

// IBAN's in een tekst: kandidaat met spaties, dan op de landlengte afknippen (anders slokt "… 00 BIC" het volgende woord op).
// Een kandidaat die na een label "IBAN" staat maar de mod-97 niet haalt, komt mee als ongeldig: een tikfout of vervalsing moet zichtbaar zijn.
function ibansIn(tekst, opties) {
  // Alleen a–z naar hoofdletters (toUpperCase kan de lengte veranderen, ß → SS, en dan kloppen de posities niet meer).
  const t = schoon(tekst).replace(/[a-z]/g, (c) => c.toUpperCase());
  // Begin "NL91" / "NL 91" / "NL-91", daarna stukjes letters/cijfers met hooguit één spatie of streepje ertussen, tot precies de lengte van
  // het land. Een stukje dat over die lengte heen loopt, maakt het geen IBAN: zo wordt "NL833719481B01 KvK 1…" (btw-nummer + woord)
  // nooit aan elkaar geplakt (diffreview wv797 natoets #1). Ook "NL91 ABNA 0417 164 300" en "NL91-ABNA-…" (#3).
  const re = /\b([A-Z]{2})[ -]?(\d{2})/g;
  const uit = []; const gezien = new Set(); let m;
  while ((m = re.exec(t))) {
    const lengte = IBAN_LENGTE[m[1]];
    if (!lengte) continue;
    let comp = m[1] + m[2], k = m.index + m[0].length;
    while (comp.length < lengte) {
      let j = k;
      if (t[j] === ' ' || t[j] === '-') j++;
      const stuk = /^[A-Z0-9]+/.exec(t.slice(j, j + 40));
      if (!stuk || comp.length + stuk[0].length > lengte) break;
      comp += stuk[0]; k = j + stuk[0].length;
    }
    if (comp.length !== lengte || /[A-Z0-9]/.test(t[k] || '')) continue;
    const iban = comp, lengteRuw = k - m.index;
    re.lastIndex = k;
    const voor = t.slice(Math.max(0, m.index - 90), m.index);
    const geldig = ibanMod97(iban);
    if (!geldig && !/IBAN\W{0,12}$/.test(voor) && !/(REKENING|REK\.?|BANK)\W{0,20}$/.test(voor)) continue;
    if (gezien.has(iban) && !(opties && opties.alle)) continue;
    gezien.add(iban);
    // Debiteur-context: "van uw rekening", "afgeschreven van", "machtiging": dit is de rekening van de klant, niet waar je naar betaalt.
    const klant = /(VAN UW (BANK)?REKENING|AFGESCHREVEN|GEINCASSEERD|GEÏNCASSEERD|INCASSO|MACHTIGING|UW REKENING|DEBITEURENREKENING)[^\n]{0,60}$/.test(zonderAccenten(voor).toUpperCase());
    uit.push({ iban, geldig, klant, positie: m.index, lengte: lengteRuw });
  }
  return uit;
}

// ───────────────────────────── stap 3: patiëntkenmerk ─────────────────────────────

const BSN_KAND = /(?<![\dA-Za-z.,])(\d{9}|\d{4}[ .]\d{2}[ .]\d{3}|\d{3}[ .]\d{3}[ .]\d{3})(?![\dA-Za-z]|[.,]\d)/g;
const BSN_LABEL = /\b(bsn|burgerservicenummer|burger\s?service\s?nummer|sofi(?:nummer)?)\b[^\n]{0,30}$/i;
const ANDER_NUMMER = /\b(factuur|nota|kenmerk|klant|order|debiteur|referentie|contract|relatie|lid|abonnement|polis|invoice|account|rekening|tel|telefoon|fax|kvk|btw|artikel|art|bestel|dossier|ordernr|pakket|zending|transactie)\w*\W{0,15}$/i;
// Ook samenstellingen (patiëntnaam, cliëntnummer) en "geb." met een datum (diffreview wv797 #4).
const PATIENT_WOORD = /\b(pati[eë]nt|cli[eë]nt)/i;
const GEBOORTE = new RegExp('\\b(geboortedatum|geb\\.?\\s?datum|geboren(?:\\s+op)?|geb\\.?)\\s?[:.]?\\s?' + DATUM_BRON, 'i');
const DATUM_IN = new RegExp(DATUM_BRON, 'gi');

function stapPatientkenmerk(teksten, koerierVlag) {
  const soorten = new Set();
  if (koerierVlag) soorten.add('koerier');
  for (const ruw of teksten || []) {
    if (!ruw) continue;
    let tekst = schoon(ruw);
    // IBAN's eerst wegpoetsen: het rekeningdeel van een NL-IBAN haalt per constructie de elfproef.
    for (const i of ibansIn(tekst, { alle: true })) tekst = tekst.slice(0, i.positie) + ' '.repeat(i.lengte) + tekst.slice(i.positie + i.lengte);
    let m; BSN_KAND.lastIndex = 0;
    while ((m = BSN_KAND.exec(tekst))) {
      if (!bsnElfproef(m[1])) continue;
      const regelVoor = tekst.slice(tekst.lastIndexOf('\n', m.index) + 1, m.index);
      if (BSN_LABEL.test(regelVoor)) { soorten.add('bsn'); continue; }
      if (!ANDER_NUMMER.test(regelVoor)) soorten.add('bsn_los');
    }
    if (PATIENT_WOORD.test(tekst) && GEBOORTE.test(zonderAccenten(tekst))) soorten.add('patient_geboortedatum');
    // Patiëntwoord met een datum van vóór 2010 op dezelfde regel ("Patiënt: … (01-02-1950)"): vrijwel altijd een geboortedatum (natoets #7).
    for (const regel of tekst.split('\n')) {
      if (!PATIENT_WOORD.test(regel)) continue;
      let d; DATUM_IN.lastIndex = 0;
      while ((d = DATUM_IN.exec(zonderAccenten(regel)))) { const x = leesDatum(d[1]); if (x && x < '2010-01-01') { soorten.add('patient_datum'); break; } }
    }
  }
  const lijst = [...soorten].sort();
  return {
    kenmerk: lijst.length > 0,
    soorten: lijst,
    besluiten: [besluit('patientkenmerk', 'patientkenmerk', lijst.length > 0 ? 1 : 0, 'regel', lijst.length ? 'soort: ' + lijst.join(', ') : 'geen kenmerk')],
  };
}

// ───────────────────────────── lokale steun voor een modelwaarde (PDF via Claude, I1/I2) ─────────────────────────────

// Staat een waarde die het model las ook in de lokale tekst (pdftotext of OCR)? Bedragen als centen op een regel, IBAN zonder spaties,
// KvK als 8 cijfers, nummer/kenmerk op letters en cijfers (kort nummer: als los woord). Zonder lokale tekst: nooit gesteund.
function lokaleSteun(veld, waarde, tekst) {
  if (waarde == null || waarde === '') return false;
  const t = schoon(tekst || '');
  if (!/\S/.test(t)) return false;
  if (veld === 'iban') { const i = ibanNorm(waarde); return !!i && t.replace(/\s+/g, '').toUpperCase().indexOf(i) >= 0; }
  if (veld === 'incl' || veld === 'excl' || veld === 'btw') {
    const c = typeof waarde === 'number' ? waarde : decimaalNaarCenten(String(waarde));
    if (c == null) return false;
    for (const r of t.split('\n')) for (const b of bedragenIn(r)) if (Math.abs(typeof b === 'number' ? b : b.c) === Math.abs(c)) return true;
    return false;
  }
  if (veld === 'kvk') { const k = String(waarde).replace(/\D/g, ''); return k.length === 8 && t.replace(/[\s.]/g, '').indexOf(k) >= 0; }
  const n = normNummer(waarde);
  if (!n) return false;
  if (n.length >= 4) return (normNummer(t) || '').indexOf(n) >= 0;
  return new RegExp('(^|[^A-Z0-9])' + n + '($|[^A-Z0-9])').test(t.toUpperCase());
}

// ───────────────────────────── UBL 2.1 / SI-UBL 2.0 ─────────────────────────────

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function xmlOntsnap(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
    return XML_ENT[e];
  });
}
function lokaal(n) { const i = n.indexOf(':'); return i >= 0 ? n.slice(i + 1) : n; }
// Kleine, strikte XML-lezer voor UBL: geen DOCTYPE/ENTITY (geen entiteituitbreiding), tags moeten sluiten, alles wat niet past → fout.
function leesXml(xml) {
  const s = String(xml == null ? '' : xml).replace(/^﻿/, '');
  if (s.length > 20 * 1024 * 1024) throw new KernFout('xml_te_groot');
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new KernFout('xml_doctype', 'XML met DOCTYPE of ENTITY wordt niet gelezen');
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  const wortel = { naam: '#doc', attr: {}, kinderen: [], tekst: '' };
  const stapel = [wortel]; let m;
  while (re.lastIndex < s.length) {
    const bij = re.lastIndex;
    m = re.exec(s);
    if (!m || m.index !== bij) throw new KernFout('xml_ongeldig', 'XML niet te lezen bij positie ' + bij);
    const top = stapel[stapel.length - 1];
    if (m[1] !== undefined) top.tekst += m[1];
    else if (m[2]) {
      if (stapel.length < 2 || top.ruw !== m[2]) throw new KernFout('xml_ongeldig', 'sluittag past niet');
      stapel.pop();
    } else if (m[3]) {
      const attr = {}; const ar = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
      while ((a = ar.exec(m[4] || ''))) attr[lokaal(a[1])] = xmlOntsnap(a[2] !== undefined ? a[2] : a[3]);
      const el = { naam: lokaal(m[3]), ruw: m[3], attr, kinderen: [], tekst: '' };
      top.kinderen.push(el);
      if (!m[5]) { if (stapel.length > 200) throw new KernFout('xml_te_diep'); stapel.push(el); }
    } else if (m[6] !== undefined) top.tekst += xmlOntsnap(m[6]);
  }
  if (stapel.length !== 1) throw new KernFout('xml_ongeldig', 'niet alle tags gesloten');
  if (wortel.kinderen.length !== 1 || wortel.tekst.trim()) throw new KernFout('xml_ongeldig', 'precies één wortelelement, geen losse tekst');
  return wortel;
}
function kind(el, naam) { return el ? el.kinderen.find((k) => k.naam === naam) || null : null; }
function kinderen(el, naam) { return el ? el.kinderen.filter((k) => k.naam === naam) : []; }
function pad(el, p) { let x = el; for (const n of p.split('/')) { x = kind(x, n); if (!x) return null; } return x; }
function tekstVan(el) { return el ? el.tekst.trim() : null; }
function alleTekst(el, uit) { uit = uit || []; if (el.tekst.trim()) uit.push(el.tekst.trim()); for (const k of el.kinderen) alleTekst(k, uit); return uit; }
function zoek(el, naam) { if (el.naam === naam) return el; for (const k of el.kinderen) { const r = zoek(k, naam); if (r) return r; } return null; }

function partij(p) {
  if (!p) return { naam: null, kvk: null, btw: null };
  const naam = tekstVan(pad(p, 'PartyLegalEntity/RegistrationName')) || tekstVan(pad(p, 'PartyName/Name'));
  let kvk = null;
  const kandidaten = [pad(p, 'PartyLegalEntity/CompanyID'), kind(p, 'EndpointID'), ...kinderen(p, 'PartyIdentification').map((x) => kind(x, 'ID'))];
  for (const k of kandidaten) {
    if (!k) continue;
    const v = tekstVan(k).replace(/\s/g, '');
    if ((k.attr.schemeID === '0106' || !k.attr.schemeID) && /^\d{8}$/.test(v)) { kvk = v; break; }
  }
  const btwEl = kinderen(p, 'PartyTaxScheme').map((x) => kind(x, 'CompanyID')).find(Boolean);
  const btw = btwEl ? tekstVan(btwEl).replace(/\s/g, '').toUpperCase() : null;
  return { naam: naam || null, kvk, btw };
}

// Leest een UBL Invoice of CreditNote (ook binnen een StandardBusinessDocument). Bedragen in centen; creditnota negatief.
function leesUbl(xml) {
  let boom;
  try { boom = leesXml(xml); } catch (e) { return { ok: false, reden: e.code || 'xml_ongeldig' }; }
  const doc = zoek(boom, 'Invoice') || zoek(boom, 'CreditNote');
  if (!doc) return { ok: false, reden: 'geen_ubl_factuur' };
  const isCredit = doc.naam === 'CreditNote';
  const typecode = tekstVan(kind(doc, isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'));
  const valuta = (tekstVan(kind(doc, 'DocumentCurrencyCode')) || 'EUR').toUpperCase();
  const bedrag = (el) => (el ? decimaalNaarCenten(tekstVan(el)) : null);
  const lmt = kind(doc, 'LegalMonetaryTotal') || kind(doc, 'RequestedMonetaryTotal');
  const taxTotals = kinderen(doc, 'TaxTotal');
  const taxEl = (taxTotals.find((t) => (kind(t, 'TaxAmount') || { attr: {} }).attr.currencyID === valuta) || taxTotals[0]);
  let excl = bedrag(kind(lmt, 'TaxExclusiveAmount')), incl = bedrag(kind(lmt, 'TaxInclusiveAmount'));
  const teBetalen = bedrag(kind(lmt, 'PayableAmount')), vooraf = bedrag(kind(lmt, 'PrepaidAmount'));
  let btw = taxEl ? bedrag(kind(taxEl, 'TaxAmount')) : null;
  if (incl == null) incl = teBetalen;
  const soort = (isCredit || typecode === '381' || typecode === '396' || (incl != null && incl < 0)) ? 'creditnota' : 'factuur';
  if (soort === 'creditnota') { const neg = (x) => (x == null ? null : -Math.abs(x)); excl = neg(excl); incl = neg(incl); btw = neg(btw); }
  const lev = partij(pad(doc, 'AccountingSupplierParty/Party')), klant = partij(pad(doc, 'AccountingCustomerParty/Party'));
  const pm = kinderen(doc, 'PaymentMeans');
  const ibans = [], klantIbans = []; let kenmerk = null, hint = null;
  for (const p of pm) {
    const code = tekstVan(kind(p, 'PaymentMeansCode'));
    const iban = ibanNorm(tekstVan(pad(p, 'PayeeFinancialAccount/ID')));
    if (iban && !ibans.includes(iban)) ibans.push(iban);
    const payer = ibanNorm(tekstVan(pad(p, 'PaymentMandate/PayerFinancialAccount/ID')));
    if (payer) klantIbans.push(payer);
    if (!kenmerk && kind(p, 'PaymentID')) kenmerk = tekstVan(kind(p, 'PaymentID'));
    if (!hint) {
      if (code === '49' || code === '59' || kind(p, 'PaymentMandate')) hint = 'incasso';
      else if (['48', '54', '55', '68', '10', '97'].includes(code)) hint = 'betaald';
      else if (['30', '31', '42', '58'].includes(code)) hint = 'zelf';
    }
  }
  if (teBetalen === 0 && vooraf != null && vooraf !== 0) hint = 'betaald';
  const vervaldatum = tekstVan(kind(doc, 'DueDate')) || pm.map((p) => tekstVan(kind(p, 'PaymentDueDate'))).find(Boolean) || null;
  const bijlage = kinderen(doc, 'AdditionalDocumentReference').map((r) => pad(r, 'Attachment/EmbeddedDocumentBinaryObject')).find((b) => b && /pdf/i.test(b.attr.mimeCode || ''));
  const fd = tekstVan(kind(doc, 'IssueDate'));
  return {
    ok: true, soort, typecode: typecode || null,
    profiel: tekstVan(kind(doc, 'CustomizationID')),
    si_ubl: /nlcius/i.test(tekstVan(kind(doc, 'CustomizationID')) || ''),
    nummer: tekstVan(kind(doc, 'ID')),
    factuurdatum: isIsoDatum(fd) ? fd : null,
    vervaldatum: isIsoDatum(vervaldatum) ? vervaldatum : null,
    valuta, excl, btw, incl, te_betalen: teBetalen,
    leverancier: lev, klant,
    iban: ibans[0] || null, ibans, klant_ibans: klantIbans, kenmerk: kenmerk || null,
    betaalwijze_hint: hint,
    heeft_pdf: !!bijlage, pdf_naam: bijlage ? (bijlage.attr.filename || null) : null,
    // VLUCHTIG: alleen voor het patiëntkenmerk; wordt niet teruggegeven door beslisBericht.
    _tekst: alleTekst(doc).filter((t) => t.length < 2000 && !/^[A-Za-z0-9+/=\s]{200,}$/.test(t)).join('\n'),
  };
}

// ───────────────────────────── stap 4: regex-velden uit (vluchtige) PDF-tekst ─────────────────────────────

// Labels in volgorde van zekerheid. `laatste`: tabelregel "Totaal  excl  btw  incl" → het laatste bedrag; anders het eerste na het label.
// "te betalen/voldoen" alleen aan het begin van een regel (anders wint een betaalzin van het echte totaal; diffreview wv797 #9).
const LABEL_INCL = [
  { re: /totaal\s?(?:incl(?:usief|\.)?|inc\.)\s?(?:btw|b\.t\.w\.)?/i },
  { re: /totaal\s+te\s+(?:betalen|voldoen)/i },
  { re: /^(?:te\s+(?:betalen|voldoen)(?:\s+bedrag)?)\b/i },
  { re: /(?:total\s+)?amount\s+due|total\s+due|balance\s+due|total\s+incl\.?\s?vat|grand\s+total/i },
  { re: /eindtotaal|totaalbedrag|totaal\s+bedrag|factuurbedrag/i },
  { re: /^totaal\b(?!.*(excl|btw|vat|netto|sub))/i, laatste: true },
  { re: /^(?:nog|bedrag)\s+te\s+(?:betalen|voldoen)\b/i },   // laatste redmiddel: "nog te betalen" kan een restbedrag zijn
];
const LABEL_EXCL = [
  { re: /(?:totaal|totaalbedrag|totaal\s+bedrag)\s?(?:excl(?:usief|\.)?|ex\.)\s?(?:btw|b\.t\.w\.)?/i },
  { re: /sub-?\s?totaal/i }, { re: /netto\s?(?:bedrag|totaal)/i }, { re: /total\s+excl\.?\s?vat|subtotal|net\s+amount/i },
];
const LABEL_BTW = /\b(btw|b\.t\.w\.|vat|omzetbelasting)\b/i;
const NIET_BTW = /excl|incl|inc\.|nummer|nr\b|nr\.|id\b|number|identificatie|verlegd|vrijgesteld|\bno\b|grondslag|over\b|basis/i;

function bedragNaLabel(regels, labels, nietNa) {
  for (const lab of labels) {
    for (let i = 0; i < regels.length; i++) {
      const r = regels[i], m = lab.re.exec(r);
      if (!m) continue;
      const na = r.slice(m.index + m[0].length).replace(/\([^)]{0,80}\)/g, ' ');   // "(btw € 21,00)" is niet het totaal (natoets #5)
      if (nietNa && nietNa.test(na)) continue;   // "Totaalbedrag excl. btw" is geen incl (diffreview wv797 #5)
      let b = bedragenIn(na);
      // Label aan het eind van de regel (kolomopmaak): dan het eerste bedrag op een van de twee volgende regels.
      if (!b.length && /^[\s:€]*$/.test(na)) for (let j = i + 1; j < Math.min(regels.length, i + 3) && !b.length; j++) if (regels[j].trim()) b = bedragenIn(regels[j]).slice(0, 1);
      if (b.length) return lab.laatste ? b[b.length - 1] : b[0];
    }
  }
  return null;
}
function datumNaLabel(tekst, labels) {
  const t = zonderAccenten(tekst);
  for (const lab of labels) {
    const m = new RegExp(lab + '\\s*[:.]?\\s*' + DATUM_BRON, 'i').exec(t);
    if (m) { const d = leesDatum(m[m.length - 1]); if (d) return d; }
  }
  return null;
}
const VALUTA_RE = /\b(USD|GBP|CHF|SEK|NOK|DKK|PLN|JPY|CAD|AUD)\b|(\$)|(£)/;

// Velden die de app zelf uit de pdftotext-uitvoer haalt. De tekst wordt hier gebruikt en valt weg; de uitkomst bevat alleen velden.
function leesPdfTekst(tekst) {
  const t = schoon(tekst);
  const regels = t.split('\n');
  // Creditnota alleen op een kop (korte regel die ermee begint) of een nummerlabel, niet op een los woord in de voettekst (diffreview #6).
  const CREDIT = /^(?:credit\s?nota|creditfactuur|credit\s?note|credit\s?invoice)\b/i;
  let soort = regels.some((r) => CREDIT.test(r) && r.length <= 40) || /\b(?:credit\s?nota|creditfactuur|credit\s?note)\s?(?:nummer|nr\.?|no\.?|number|#)/i.test(t) ? 'creditnota' : 'factuur';
  let nummer = null;
  const nrRe = [
    /\b(?:factuur|nota|creditnota|creditfactuur|invoice|credit\s?note)\s*(?:nummer|nr\.?|no\.?|number|#)\s*[:.]?\s*([A-Z0-9][A-Z0-9\-\/.]{0,30})/i,
    /\b(?:factuur|invoice|nota)\s*[:#]?\s+(?!datum|date|nummer|nr|adres)([A-Z]{0,5}[-\/]?\d[A-Z0-9\-\/.]{0,30})/i,
  ];
  for (const re of nrRe) { const m = re.exec(t); if (m && /\d/.test(m[1])) { nummer = m[1].replace(/[.\-\/]+$/, ''); break; } }
  const factuurdatum = datumNaLabel(t, ['factuurdatum', 'datum factuur', 'invoice date', 'notadatum', '\\bdatum', '\\bdate']);
  let vervaldatum = datumNaLabel(t, ['vervaldatum', 'verval datum', 'uiterste betaaldatum', 'te betalen (?:voor|vóór)', 'betalen (?:voor|vóór)', 'due date', 'payment due']);
  if (!vervaldatum && factuurdatum) {
    const m = /betalings?termijn\s*[:.]?\s*(\d{1,3})\s*dagen|binnen\s+(\d{1,3})\s+dagen/i.exec(t);
    if (m) vervaldatum = plusDagen(factuurdatum, Number(m[1] || m[2]));
  }
  let incl = bedragNaLabel(regels, LABEL_INCL, /^\W{0,3}(?:excl|exclusief|ex\.|netto|zonder)/i), excl = bedragNaLabel(regels, LABEL_EXCL, /^\W{0,3}(?:incl|inclusief)/i);
  let btw = null;
  const totBtw = regels.find((r) => /totaal\s+(btw|b\.t\.w\.|vat)|btw[- ]?bedrag|total\s+vat/i.test(r) && !/excl|incl/i.test(r));
  if (totBtw) { const b = bedragenIn(totBtw); if (b.length) btw = b[b.length - 1]; }
  if (btw == null) {
    let som = null;
    for (const r of regels) {
      if (!LABEL_BTW.test(r) || NIET_BTW.test(r)) continue;
      const b = bedragenIn(r); if (!b.length) continue;
      som = (som || 0) + b[b.length - 1];
    }
    btw = som;
  }
  const inclRegel = regels.find((r) => LABEL_INCL.some((l) => l.re.test(r)) && bedragenIn(r).length);
  let valuta = 'EUR';
  const vm = (inclRegel && VALUTA_RE.exec(inclRegel)) || (!/€|\bEUR\b/.test(t) && VALUTA_RE.exec(t));
  if (vm) valuta = vm[1] || (vm[2] ? 'USD' : 'GBP');
  if (soort === 'factuur' && incl != null && incl < 0) soort = 'creditnota';
  if (soort === 'creditnota') { const neg = (x) => (x == null ? null : -Math.abs(x)); incl = neg(incl); excl = neg(excl); btw = neg(btw); }
  const ibans = ibansIn(t);
  let kenmerk = null;
  const km = /(?:betalingskenmerk|betaalkenmerk)\s*[:.]?\s*(\d[\d ]{5,22}\d)/i.exec(t) || /(?:o\.v\.v\.|onder vermelding van)\s*[:.]?\s*(?:(?:het\s+)?factuurnummer\s*)?([A-Z0-9][A-Z0-9\-\/]{2,30})/i.exec(t);
  if (km && /\d/.test(km[1])) kenmerk = km[1].replace(/\s+/g, ' ').trim();   // minstens één cijfer: geen los woord of naam (#12)
  const kvks = []; const kr = /\b(?:kvk|k\.v\.k\.|kamer van koophandel|coc)(?:[\s-]*(?:nr|nummer|no|number)\.?)?\s*[:.]?\s*(\d{8})\b/gi; let k;
  while ((k = kr.exec(t))) if (!kvks.includes(k[1])) kvks.push(k[1]);
  const btwnrs = []; const br = /\b(NL\s?\d{9}\s?B\s?\d{2})\b/gi; let b;
  while ((b = br.exec(t))) { const v = b[1].replace(/\s/g, '').toUpperCase(); if (!btwnrs.includes(v)) btwnrs.push(v); }
  return { soort, nummer, factuurdatum, vervaldatum, excl, btw, incl, valuta, ibans, kenmerk, kvks, btwnrs };
}

// ───────────────────────────── besluitrijen ─────────────────────────────

const BESLUIT_BRONNEN = ['anker', 'leverancier', 'regel', 'bank', 'model', 'mens'];
function besluit(stap, veld, waarde, bron, toelichting) {
  if (!BESLUIT_BRONNEN.includes(bron)) throw new KernFout('besluit_bron', 'onbekende besluitbron ' + bron);
  return { stap, veld, waarde: waarde == null ? null : waarde, bron, toelichting: toelichting || null };
}

// ───────────────────────────── stap 1: dubbel ─────────────────────────────

function stapDubbelBestand(sha256, ctx) {
  const bekend = new Set((ctx && ctx.bekendeSha256) || []);
  const dubbel = bekend.has(sha256);
  return { dubbel, besluiten: [besluit('dubbel', 'sha256', dubbel ? 1 : 0, 'regel', dubbel ? 'zelfde bestand al bekend' : 'nieuw bestand')] };
}
// Sleutel voor "zelfde factuur": leverancier + nummer + bedrag. Leverancier bij voorkeur als id, anders KvK of genormaliseerde naam.
function factuurSleutel(f) {
  const lev = f.leverancier_id ? 'id:' + f.leverancier_id : f.leverancier_kvk ? 'kvk:' + f.leverancier_kvk : f.leverancier_naam ? 'naam:' + normNaam(f.leverancier_naam) : null;
  const nr = normNummer(f.nummer);
  if (!lev || !nr || f.incl == null) return null;
  return lev + '|' + nr + '|' + f.incl;
}
function stapDubbelInhoud(velden, ctx) {
  const sleutel = factuurSleutel(velden);
  if (!sleutel) return { dubbel: false, besluiten: [besluit('dubbel', 'inhoud', 0, 'regel', 'leverancier, nummer of bedrag onbekend: niet te vergelijken')] };
  const treffer = ((ctx && ctx.bestaandeFacturen) || []).find((f) => factuurSleutel(f) === sleutel);
  return {
    dubbel: !!treffer, van: treffer ? treffer.id : null,
    besluiten: [besluit('dubbel', 'inhoud', treffer ? 1 : 0, 'regel', treffer ? 'zelfde leverancier, nummer en bedrag als factuur ' + treffer.id : 'geen eerdere factuur met deze leverancier, dit nummer en bedrag')],
  };
}

// ───────────────────────────── stap 2: soort ─────────────────────────────

function stapSoort(doc) {
  const naam = String(doc.naam || ''), mime = String(doc.mime || '').toLowerCase();
  const isXml = doc.ubl_xml != null || /xml/.test(mime) || /\.xml$/i.test(naam);
  if (isXml) {
    const ubl = leesUbl(doc.ubl_xml != null ? doc.ubl_xml : doc.tekst);
    if (ubl.ok) return { soort: 'ubl', ubl, besluiten: [besluit('soort', 'soort', 'ubl', 'regel', 'UBL ' + (ubl.si_ubl ? 'SI-UBL 2.0 ' : '') + (ubl.soort === 'creditnota' ? 'CreditNote' : 'Invoice'))] };
    return { soort: 'overig', reden: ubl.reden, besluiten: [besluit('soort', 'soort', 'overig', 'regel', 'XML zonder UBL-factuur (' + ubl.reden + ')')] };
  }
  const isPdf = /pdf/.test(mime) || /\.pdf$/i.test(naam);
  const isBeeld = /^image\//.test(mime) || /\.(jpe?g|png|heic|tiff?|webp)$/i.test(naam);
  if (isPdf && doc.tekstlaag !== false && String(doc.tekst || '').trim().length >= 20) return { soort: 'pdf', besluiten: [besluit('soort', 'soort', 'pdf', 'regel', 'PDF met tekstlaag')] };
  if (isPdf || isBeeld) return { soort: 'scan', besluiten: [besluit('soort', 'soort', 'scan', 'regel', (isPdf ? 'PDF' : 'afbeelding') + ' zonder tekstlaag: velden uit lokale OCR (voorstel) of met de hand')] };
  return { soort: 'overig', reden: 'onbekend_bestand', besluiten: [besluit('soort', 'soort', 'overig', 'regel', 'geen PDF, UBL of afbeelding')] };
}

// PDF en UBL uit één bericht met hetzelfde factuurnummer zijn één factuur: de UBL wordt ubl_document en levert de velden.
// Kan het nummer uit de PDF niet gelezen worden, dan koppelt een enkel paar (één PDF, één UBL) ook bij gelijk bedrag of als de
// UBL de PDF zelf bevat met dezelfde bestandsnaam.
function groepeerBericht(docs) {
  const ubls = docs.filter((d) => d.soort === 'ubl'), pdfs = docs.filter((d) => d.soort === 'pdf' || d.soort === 'scan');
  const gebruikt = new Set(), groepen = [];
  for (const u of ubls) {
    const nr = normNummer(u.ubl.nummer);
    let p = pdfs.find((x) => !gebruikt.has(x) && x.velden && nr && normNummer(x.velden.nummer) === nr);
    if (!p && ubls.length === 1 && pdfs.length === 1 && !gebruikt.has(pdfs[0])) {
      const x = pdfs[0];
      const zelfdeNaam = u.ubl.pdf_naam && x.naam && u.ubl.pdf_naam.toLowerCase() === String(x.naam).toLowerCase();
      const zelfdeBedrag = x.velden && x.velden.incl != null && x.velden.incl === u.ubl.incl;
      if ((!x.velden || !x.velden.nummer) && (zelfdeNaam || zelfdeBedrag)) p = x;
    }
    if (p) gebruikt.add(p);
    groepen.push({ pdf: p || null, ubl: u });
  }
  for (const p of pdfs) if (!gebruikt.has(p)) groepen.push({ pdf: p, ubl: null });
  return groepen;
}

// ───────────────────────────── stap 6: geen factuur ─────────────────────────────

const FACTUURWOORD = /\b(factuur|facturen|invoice|nota|creditnota|creditfactuur|credit\s?note|rekening\s?nummer\s+factuur)\b/i;
const GEEN_FACTUURWOORD = /\b(orderbevestiging|opdrachtbevestiging|bestelbevestiging|ontvangstbevestiging|pakbon|paklijst|leveringsbon|afleverbon|offerte|prijsopgave|order\s+confirmation|packing\s+slip|quotation|quote|nieuwsbrief|newsletter)\b/i;
// Zinnen als "dit is geen factuur" en "de factuur volgt" tellen niet als factuurwoord.
const NIET_FACTUUR_ZIN = /\b(?:is|dit\s+is|betreft)\s+geen\s+(?:factuur|nota|invoice)\b|\b(?:de|een|uw)\s+factuur\s+(?:volgt|ontvangt\s+u|wordt\s+(?:apart|later|na\s+\w+)\s+(?:verstuurd|gestuurd|toegezonden))|\bu\s+ontvangt\s+(?:de|een|uw)\s+factuur\b|\bnot\s+an\s+invoice\b|\binvoice\s+will\s+follow\b/gi;

function stapGeenFactuur(tekst, bericht, ctx) {
  const t = schoon(tekst || '');
  const register = ((ctx && ctx.geenFactuur) || []).find((r) => {
    const p = String(r.patroon || '').toLowerCase();
    if (!p) return false;
    if (r.leverancier_id && ctx.leverancier && ctx.leverancier.id !== r.leverancier_id) return false;
    return (bericht && String(bericht.onderwerp || '').toLowerCase().includes(p)) || t.toLowerCase().includes(p);
  });
  if (register) return { geen: true, besluiten: [besluit('geen_factuur', 'is_factuur', 0, 'regel', 'register geen factuur')] };
  const zonderZinnen = t.replace(NIET_FACTUUR_ZIN, ' ');
  const heeftWoord = FACTUURWOORD.test(zonderZinnen);
  const geenWoord = GEEN_FACTUURWOORD.exec(t);
  if (geenWoord && !heeftWoord) return { geen: true, besluiten: [besluit('geen_factuur', 'is_factuur', 0, 'regel', geenWoord[1].toLowerCase() + ' zonder factuurwoord')] };
  return { geen: false, besluiten: [besluit('geen_factuur', 'is_factuur', 1, 'regel', heeftWoord ? 'factuurwoord aanwezig' : 'geen kenmerk van een andere soort stuk')] };
}

// ───────────────────────────── stap 6a: uitgaande factuur van een eigen entiteit (wv3660) ─────────────────────────────

// David 21-11-2026: een vaccinatienota van Groenhouten AAN een patiënt (gescand, verstuurd vanaf het eigen praktijkadres) stond als
// inkoopfactuur in Beoordelen. Een stuk is een UITGAANDE factuur als (alle vier):
//  1. de afzender een eigen praktijkdomein is (EIGEN_DOMEINEN) en het bericht geen doorgestuurde mail is (Fwd:/FW:/Doorst:): David stuurt
//     inkoopfacturen door vanaf zijn praktijkadres, die blijven inkoop;
//  2. er lokaal gelezen tekst is (tekstlaag of lokale OCR, ≥ 40 tekens);
//  3. de entiteit van dat domein op het stuk staat (KvK of naam/alias) en geen andere actieve eigen entiteit (geen interne factuur);
//  4. er geen spoor van een externe leverancier op staat: geen vreemd KvK-nummer, geen vreemd btw-nummer, geen geldig IBAN dat niet van ons is.
// Gemeten op de 67 facturen in de echte db (21-11): alleen de twee vaccinatienota's voldoen. Restrisico: een leverancier zonder KvK, btw en IBAN
// op de factuur die een medewerker zonder "FW:" vanaf het praktijkadres doorstuurt; die komt dan in Geen factuur (zichtbaar, "toch factuur" kan).
const EIGEN_DOMEINEN = { 'hapleusden.nl': 'groenhouten', 'hpgroenhouten.nl': 'groenhouten', 'huisartsentolgaarde.nl': 'tolgaarde' };
// review KAN 7: ook "Doorgestuurd:", "[EXTERN] FW:" en "Re: FW:"
const DOORGESTUURD = /^\s*(?:\[[^\]]{0,40}\]\s*)*(?:(?:re|aw|antw)\s*:\s*)*(?:fwd?|fw|doorst(?:uurd)?|doorgestuurd|tr|wg)\s*:/i;
function domeinEntiteit(adres, ctx) {
  const dom = String(adres || '').split('@')[1] || '';
  const tabel = (ctx && ctx.eigenDomeinen) || EIGEN_DOMEINEN;
  for (const d of Object.keys(tabel)) if (dom === d || dom.endsWith('.' + d)) return tabel[d];
  return null;
}
function stapUitgaand(tekst, velden, bericht, ctx) {
  const ent = domeinEntiteit(adresVanAfzender(bericht && bericht.afzender), ctx);
  if (!ent) return { uitgaand: false, besluiten: [] };
  const nee = (r) => ({ uitgaand: false, besluiten: [besluit('uitgaand', 'uitgaand', 0, 'regel', r)] });
  if (DOORGESTUURD.test(String((bericht && bericht.onderwerp) || ''))) return nee('afzender is een eigen domein, maar doorgestuurde mail: inkoop');
  const t = schoon(tekst || '');
  if (t.replace(/\s/g, '').length < 40) return nee('afzender is een eigen domein, maar geen lokaal gelezen tekst');
  const ents = ((ctx && ctx.entiteiten) || []).filter((e) => e.actief !== false && e.sleutel !== 'prive');
  const tn = zonderAccenten(t).toLowerCase().replace(/\s+/g, ' ');
  const kvks = (velden && velden.kvks) || [];
  const genoemd = (e) => (!!e.kvk && kvks.includes(e.kvk)) || [e.naam].concat((e.aliassen || []).map((a) => (typeof a === 'string' ? a : a && a.tekst))).some((n) => n && bevat(tn, n));
  const eigen = ents.find((e) => e.sleutel === ent);
  if (!eigen || !genoemd(eigen)) return nee('afzender is een eigen domein, maar ' + entNaam(ctx, ent) + ' staat niet op het stuk');
  const ander = ents.find((e) => e.sleutel !== ent && genoemd(e));
  if (ander) return nee('ook ' + entNaam(ctx, ander.sleutel) + ' op het stuk: mogelijk een interne factuur');
  const kvkE = eigenKvks(ctx), ibE = eigenIbans(ctx);
  const btwE = new Set(ents.map((e) => String(e.btw || '').replace(/[\s.]/g, '').toUpperCase()).filter(Boolean));   // review KAN 8
  if (kvks.some((k) => !kvkE.has(k))) return nee('vreemd KvK-nummer op het stuk: inkoop');
  if (((velden && velden.btwnrs) || []).some((b) => !btwE.has(b))) return nee('vreemd btw-nummer op het stuk: inkoop');
  // review MOET 1: ook een IBAN dat de mod-97 niet haalt (OCR las één teken fout) is een spoor van een leverancier
  if (((velden && velden.ibans) || []).some((i) => !ibE.has(i.iban))) return nee('vreemd IBAN op het stuk: inkoop');
  // review ZOU 2: positief bewijs dat de eigen entiteit de uitgever is: haar eigen KvK, btw-nummer of rekening staat op het stuk
  const eigenBtw = String(eigen.btw || '').replace(/[\s.]/g, '').toUpperCase();
  const bewijs = (!!eigen.kvk && kvks.includes(eigen.kvk)) || (!!eigenBtw && ((velden && velden.btwnrs) || []).includes(eigenBtw)) ||
    ((velden && velden.ibans) || []).some((i) => i.geldig && ibE.get(i.iban) === ent);
  if (!bewijs) return nee('geen KvK, btw-nummer of rekening van ' + entNaam(ctx, ent) + ' op het stuk');
  return { uitgaand: true, entiteit: ent, besluiten: [besluit('uitgaand', 'uitgaand', 1, 'regel', 'uitgaande factuur van ' + entNaam(ctx, ent) + ' (eigen afzender, eigen naam op het stuk, geen externe leverancier)')] };
}

// ───────────────────────────── stap 6b: herinnering, aanmaning, offerte (wv2969) ─────────────────────────────

// David 12-11-2026 (eisen van de Exact-Scanservice): Exact keurt herinneringen, aanmaningen en offertes af. Herkend als TITEL: een cel (kolom
// in de pdftotext-opmaak) in de eerste 15 regels van het stuk, of de bestandsnaam, die met zo'n woord begint en geen verwijzing is
// ("Offerte: Q-12", "offertenummer", "herinnering 2" tellen niet); in het onderwerp van de mail alleen de sterke woorden. Een zin als "anders
// volgt een aanmaning" telt niet. Niets wordt automatisch afgewezen: de factuur blijft in Beoordelen met de reden bovenaan, en Bevestigen naar
// een entiteit met route Exact weigert met uitleg (facturen.js exactBezwaar).
const STUK_TITEL = /^(?:(?:\d+e|eerste|tweede|derde|laatste)\s+)?(betalingsherinnering|herinnering|aanmaning|sommatie|ingebrekestelling|payment\s+reminder|reminder|overdue\s+notice|offerte|prijsopgave|quotation)\b(?!\s*(?:[:#]|n[or]\.?\b|nummer|number|\d))/i;
// in de bestandsnaam ("Aanmaning_2026-17.pdf", "Offerte 88.pdf") mag er een nummer achter staan
const STUK_NAAM = new RegExp(STUK_TITEL.source.replace('|\\d))', '))'), 'i');
const STUK_ONDERWERP = /\b(betalingsherinnering|aanmaning|sommatie|ingebrekestelling|payment\s+reminder|overdue\s+notice|(?:\d+e|eerste|tweede|derde|laatste)\s+herinnering)\b/i;
const STUK_NIET = /\b(?:geen|volgt\s+(?:een|de)|ontvangt\s+u\s+(?:een|de)|sturen\s+(?:wij|we)\s+(?:u\s+)?een|zonder)\s+(?:betalings)?(?:herinnering|aanmaning|sommatie)\b/gi;
function stukSoortVan(woord) { return /offerte|prijsopgave|quotation/i.test(woord) ? 'offerte' : /aanmaning|sommatie|ingebreke/i.test(woord) ? 'aanmaning' : 'herinnering'; }
function stapSoortStuk(tekst, bericht, naam) {
  const cellen = String(tekst || '').replace(/\r\n?/g, '\n').split(/[\n\f]/).filter((r) => /\S/.test(r)).slice(0, 15)
    .flatMap((r) => r.split(/\s{3,}|\t/)).map((c) => c.replace(/\s+/g, ' ').trim()).filter((c) => c && c.length <= 60);
  const nm = String(naam || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_.\-]+/g, ' ').trim();
  let w = null, waar = null;
  for (const c of cellen) { const m = STUK_TITEL.exec(c); if (m) { w = m[1]; waar = 'titel op het stuk'; break; } }
  if (!w) { const m = STUK_NAAM.exec(nm); if (m) { w = m[1]; waar = 'bestandsnaam'; } }
  if (!w) { const m = STUK_ONDERWERP.exec(String((bericht && bericht.onderwerp) || '').replace(STUK_NIET, ' ')); if (m) { w = m[1]; waar = 'onderwerp van de mail'; } }
  if (!w) return { soort: null, besluiten: [] };
  const soort = stukSoortVan(w);
  return { soort, besluiten: [besluit('soort_stuk', 'soort_stuk', soort, 'regel', '"' + w.toLowerCase().replace(/\s+/g, ' ') + '" in ' + waar)],
    reden: (soort === 'offerte' ? 'Lijkt een offerte' : soort === 'aanmaning' ? 'Lijkt een aanmaning' : 'Lijkt een betalingsherinnering') +
      ' ("' + w.toLowerCase().replace(/\s+/g, ' ') + '" in ' + waar + '): Exact keurt die af. Staat de factuur zelf er al in, kies dan Geen factuur' };
}

// ───────────────────────────── leverancier ─────────────────────────────

function domeinVan(afzender) {
  const m = /<?([^\s<>@]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})>?\s*$/.exec(String(afzender || ''));
  return m ? m[2].toLowerCase() : null;
}
function weergaveNaam(afzender) {
  const m = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(String(afzender || ''));
  return m ? m[1].trim() : null;
}
function eigenKvks(ctx) { return new Set(((ctx && ctx.entiteiten) || []).map((e) => e.kvk).filter(Boolean)); }
function eigenIbans(ctx) {
  const m = new Map();
  for (const e of (ctx && ctx.entiteiten) || []) for (const i of e.ibans || []) m.set(ibanNorm(i), e.sleutel);
  return m;
}

// Naamverwantschap en verzamelrekeningnamen (wv1323, verhuisd uit facturen-validatie in wv1360 zodat kern en bankcontrole ze zelf kunnen gebruiken)
const NAAM_MIN = 3;
const VERZAMEL_RE = /derdengeld|\b(mollie|stripe|adyen|paypal|buckaroo|multisafepay|pay\.nl|payvision|worldline|klarna|sumup|tikkie|online payment platform|opp|ccv|ingenico|icepay|targetpay|sisow|paynl|mangopay|betaaldienst|payment ?services?)\b|\bvia\b/i;
function compactNaam(s) { return normNaam(s).replace(/ /g, ''); }
// Voorletters + achternaam ("M. den Uijl") tegen een voluit geschreven naam ("Marijke den Uijl", "Mattijs Volman Waarnemend Huisarts"): de
// rest na de voorletters (≥ 4 tekens) staat erin en de eerste letter klopt (gemeten 26-10: zo spellen bank en waarnemersfactuur dezelfde persoon).
function voorletterVerwant(kort, lang) {
  const w = normNaam(kort).split(' ').filter(Boolean);
  let i = 0;
  while (i < w.length - 1 && w[i].length === 1) i++;
  if (i === 0) return false;
  const rest = w.slice(i).join(''), l = compactNaam(lang);
  return rest.length >= 4 && l.indexOf(rest) > 0 && l[0] === w[0];
}
function naamVerwant(a, b) {
  const x = compactNaam(a), y = compactNaam(b);
  if (x.length < NAAM_MIN || y.length < NAAM_MIN) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0 || voorletterVerwant(a, b) || voorletterVerwant(b, a);
}
// wv1360: een rekening uit de bankhistorie (bron bankhistorie, l.ibans_naamtoets) herkent alleen met een passende naam op de factuur;
// een nagebelde rekening (een mens belde voor precies deze leverancier) blijft zonder naam herkennen, zoals voorheen.
function ibanNaamPast(naam, l, iban) {
  if (!l) return false;
  if (!(l.ibans_naamtoets || []).map(ibanNorm).includes(iban)) return true;
  if (!naam) return false;
  return [l.naam].concat(l.namen || []).filter(Boolean).some((n) => normNaam(n) === normNaam(naam) || naamVerwant(naam, n));
}
function herkenLeverancier(velden, bericht, ctx) {
  const lijst = (ctx && ctx.leveranciers) || [];
  const eigen = eigenKvks(ctx);
  const kvks = (velden.leverancier_kvk ? [velden.leverancier_kvk] : []).concat(velden.kvks || []).filter((k) => !eigen.has(k));
  for (const k of kvks) { const l = lijst.find((x) => x.kvk === k); if (l) return { leverancier: l, via: 'kvk' }; }
  const btws = (velden.leverancier_btw ? [velden.leverancier_btw] : []).concat(velden.btwnrs || []);
  for (const b of btws) { const l = lijst.find((x) => x.btw && x.btw.toUpperCase() === b); if (l) return { leverancier: l, via: 'btw' }; }
  const dom = domeinVan(bericht && bericht.afzender);
  if (dom) { const l = lijst.find((x) => (x.domeinen || []).some((d) => dom === d.toLowerCase() || dom.endsWith('.' + d.toLowerCase()))); if (l) return { leverancier: l, via: 'domein' }; }
  // wv1360 (diffreview MOET 1): sinds elk al eens betaald rekeningnummer bekend is (ook van medewerkers en zelfstandigen), telt een bekend
  // IBAN alleen als de naam op de factuur bij die leverancier past (zijn naam of een naam waaronder we die rekening betaalden). Anders kon
  // een factuur met andermans naam en het rekeningnummer van een medewerker het nabellen omzeilen.
  const ibans = (velden.ibans_betaal || []).filter((i) => ibanMod97(i));
  for (const i of ibans) { const l = lijst.find((x) => (x.ibans || []).map(ibanNorm).includes(i)); if (l && ibanNaamPast(velden.leverancier_naam, l, i)) return { leverancier: l, via: 'iban' }; }
  const naam = velden.leverancier_naam ? normNaam(velden.leverancier_naam) : null;
  if (naam) { const l = lijst.find((x) => normNaam(x.naam) === naam); if (l) return { leverancier: l, via: 'naam' }; }
  return { leverancier: null, via: null };
}

// wv1917: regel per afzender (David: "regels koppelen obv afzenderadres"). Een regel op het precieze adres gaat voor een domeinregel; een
// domeinregel geldt ook voor subdomeinen. ctx.afzenderRegels: [{ soort: 'adres'|'domein', patroon, leverancier_id, entiteit, betaalwijze }].
function adresVanAfzender(afzender) {
  const m = /<?([^\s<>@"]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?\s*$/.exec(String(afzender || ''));
  return m ? m[1].toLowerCase() : null;
}
function regelVoorAfzender(bericht, ctx) {
  const regels = (ctx && ctx.afzenderRegels) || [];
  const adres = adresVanAfzender(bericht && bericht.afzender);
  if (!adres || !regels.length) return null;
  const dom = adres.slice(adres.indexOf('@') + 1);
  return regels.find((r) => r.soort === 'adres' && r.patroon === adres) ||
    regels.filter((r) => r.soort === 'domein' && (dom === r.patroon || dom.endsWith('.' + r.patroon))).sort((a, b) => b.patroon.length - a.patroon.length)[0] || null;
}

// ───────────────────────────── stap 4: velden samenvoegen ─────────────────────────────

const VELDEN = ['soort', 'nummer', 'factuurdatum', 'vervaldatum', 'excl', 'btw', 'incl', 'valuta', 'iban', 'kenmerk'];
// UBL wint; lege velden mogen uit de PDF-regex; een modelkandidaat (v1: uit) vult alleen wat daarna nog leeg is.
function stapVelden(groep, ctx, opties) {
  const besluiten = [];
  const ubl = groep.ubl ? groep.ubl.ubl : null, pdf = groep.pdf && groep.pdf.velden ? groep.pdf.velden : null;
  const uit = { leverancier_naam: null, leverancier_kvk: null, leverancier_btw: null, kvks: [], btwnrs: [], ibans_betaal: [], ibans_klant: [], ibans_ongeldig: [] };
  const eigen = eigenIbans(ctx);
  for (const v of VELDEN) uit[v] = null;
  if (ubl) {
    for (const v of VELDEN) if (ubl[v] != null) { uit[v] = ubl[v]; besluiten.push(besluit('velden', v, ubl[v], 'regel', 'uit UBL')); }
    uit.leverancier_naam = ubl.leverancier.naam; uit.leverancier_kvk = ubl.leverancier.kvk; uit.leverancier_btw = ubl.leverancier.btw;
    uit.ubl_klant = ubl.klant;
    uit.betaalwijze_hint = ubl.betaalwijze_hint;
    for (const i of ubl.ibans) (ibanMod97(i) ? uit.ibans_betaal : uit.ibans_ongeldig).push(i);
    uit.ibans_klant.push(...ubl.klant_ibans);
  }
  if (pdf) {
    for (const v of VELDEN) {
      if (v === 'iban' || uit[v] != null || pdf[v] == null) continue;
      if (v === 'valuta' && ubl) continue;
      if (v === 'soort' && ubl) continue;
      uit[v] = pdf[v]; besluiten.push(besluit('velden', v, pdf[v], 'regel', ubl ? 'uit PDF (ontbrak in UBL)' : pdf._ocr ? 'uit lokale OCR (voorstel)' : 'uit PDF-tekst'));
    }
    uit.kvks = pdf.kvks; uit.btwnrs = pdf.btwnrs;
    for (const i of pdf.ibans) {
      if (!i.geldig) { if (!uit.ibans_ongeldig.includes(i.iban)) uit.ibans_ongeldig.push(i.iban); continue; }
      // Klantrekening alleen als het een eigen rekening is; een vreemd IBAN in incassotaal ("wij stoppen met incasso, maak over op …")
      // is juist een betaal-IBAN en moet door de IBAN-poort (diffreview wv797 #3).
      if (eigen.has(i.iban) && (i.klant || uit.ibans_klant.includes(i.iban))) { if (!uit.ibans_klant.includes(i.iban)) uit.ibans_klant.push(i.iban); continue; }
      if (!uit.ibans_betaal.includes(i.iban)) uit.ibans_betaal.push(i.iban);
    }
  }
  // Het betaal-IBAN uit de PDF kiest kiesBetaalIban zodra de leverancier bekend is (beslisBericht).
  if (!uit.leverancier_naam && opties && opties.bericht) uit.leverancier_naam = weergaveNaam(opties.bericht.afzender);
  // Modelkandidaat (Claude, één per document; B4) vult alleen lege velden. Het IBAN niet hier: kiesBetaalIban kiest eerst uit de regex (I1),
  // pas daarna mag het model-IBAN (beslisBericht). Een bedrag zonder lokale steun komt in model_zonder_steun: dat blokkeert Bevestigen (I1).
  const mk = opties && opties.model_kandidaat;
  const zonder = [], opmerkingen = [];
  // wv1921 (PDF-lezer live): Claude is de bron voor wat de UBL niet geeft; de tekstregels hierboven zijn terugval. Nummer, datums, kenmerk,
  // valuta, soort en de naam van de afzender neemt hij over; een bedrag alleen als het ook in de lokale tekst (pdftotext/OCR) staat, anders
  // blijft de regelwaarde (of leeg) met een opmerking. Zo komt een bedrag dat alleen Claude las nooit in een voorstel (I1, zonder dat het na
  // opslag een blokkade moet onthouden). Het IBAN loopt via beslisBericht (regex eerst, model alleen met lokale steun).
  if (mk && mk.live) {   // wv3762: ook bij een patiëntkenmerk (geen rem vóór het model)
    const st = opties.steun_tekst;
    const zet = (v, w) => { const oud = uit[v]; uit[v] = w; besluiten.push(besluit('velden', v, w, 'model', 'gelezen door Claude' + (oud != null && oud !== w ? ' (tekstregels lazen ' + oud + ')' : ''))); };
    const tekst = (x) => (x == null ? '' : String(x).replace(/\s+/g, ' ').trim());
    if (!ubl && (mk.soort_stuk === 'factuur' || mk.soort_stuk === 'creditnota') && uit.soort !== mk.soort_stuk) zet('soort', mk.soort_stuk);
    for (const [v, k, ok] of [['nummer', 'factuurnummer', (x) => x.length <= 100], ['factuurdatum', 'factuurdatum', isIsoDatum], ['vervaldatum', 'vervaldatum', isIsoDatum],
      ['kenmerk', 'kenmerk', (x) => x.length <= 100], ['valuta', 'valuta', (x) => /^[A-Z]{3}$/.test(x)]]) {
      if ((ubl && ubl[v] != null) || (v === 'valuta' && ubl)) continue;
      const w = tekst(mk[k]);
      if (w && ok(w) && uit[v] !== w) zet(v, w);
    }
    const credit = uit.soort === 'creditnota';
    for (const [v, k] of [['excl', 'bedrag_excl'], ['btw', 'btw'], ['incl', 'bedrag_incl']]) {
      if ((ubl && ubl[v] != null) || mk[k] == null) continue;
      let c = decimaalNaarCenten(String(mk[k]));
      if (c == null) continue;
      c = credit ? -Math.abs(c) : Math.abs(c);
      if (uit[v] === c) continue;
      if (lokaleSteun(v, c, st)) zet(v, c);
      else opmerkingen.push('Claude las ' + v + ' ' + (c / 100).toFixed(2).replace('.', ',') + ', maar dat staat niet in de lokale tekst: ' + (uit[v] == null ? 'leeg gelaten' : 'tekstregels aangehouden') + ', nakijken');
    }
    if (mk.iban != null) uit.model_iban = ibanNorm(mk.iban);
    if (!ubl) {
      const n = tekst(mk.leverancier_naam).slice(0, 200);
      if (n.length >= 2 && n !== uit.leverancier_naam) { uit.leverancier_naam = n; besluiten.push(besluit('velden', 'leverancier_naam', n, 'model', 'afzender op het stuk, gelezen door Claude')); }
      const kvk = String(mk.leverancier_kvk || '').replace(/\D/g, '');
      if (!uit.leverancier_kvk && kvk.length === 8 && !eigenKvks(ctx).has(kvk) && lokaleSteun('kvk', kvk, st)) uit.leverancier_kvk = kvk;
      const btw = String(mk.leverancier_btw || '').replace(/[\s.]/g, '').toUpperCase();
      if (!uit.leverancier_btw && /^[A-Z]{2}[0-9A-Z]{8,12}$/.test(btw) && lokaleSteun('nummer', btw, st)) uit.leverancier_btw = btw;
    }
  } else if (mk) {
    const kaart = { nummer: 'factuurnummer', factuurdatum: 'factuurdatum', vervaldatum: 'vervaldatum', kenmerk: 'kenmerk', valuta: 'valuta' };
    for (const v of Object.keys(kaart)) if (uit[v] == null && mk[kaart[v]] != null) { uit[v] = String(mk[kaart[v]]); besluiten.push(besluit('velden', v, uit[v], 'model', 'modelkandidaat (deterministisch leeg)')); }
    for (const [v, k] of [['excl', 'bedrag_excl'], ['btw', 'btw'], ['incl', 'bedrag_incl']]) {
      if (uit[v] == null && mk[k] != null) {
        const c = decimaalNaarCenten(String(mk[k]));
        if (c == null) continue;
        uit[v] = c;
        const steun = lokaleSteun(v, c, opties.steun_tekst);
        if (!steun) zonder.push(v);
        besluiten.push(besluit('velden', v, c, 'model', 'modelkandidaat (deterministisch leeg)' + (steun ? '' : ', niet in de lokale tekst gevonden')));
      }
    }
    if (mk.iban != null) uit.model_iban = ibanNorm(mk.iban);
    if (!uit.leverancier_naam && mk.leverancier_naam) uit.leverancier_naam = String(mk.leverancier_naam);
  }
  if (!uit.soort) uit.soort = 'factuur';
  if (!uit.valuta) uit.valuta = 'EUR';
  return { velden: uit, besluiten, model_zonder_steun: zonder, opmerkingen };
}

// Betaal-IBAN: een vreemd (niet-eigen) IBAN dat de leverancier nog niet kent gaat voor, want dat moet nagebeld worden ("rekeningnummer
// gewijzigd, maak over naar …"; diffreview wv797 #3); dan een bekend vreemd IBAN; dan een eigen rekening (intern of fout, stap 8); dan een
// ongeldig gelabeld IBAN (stap 8 meldt de mod-97-fout).
function kiesBetaalIban(velden, leverancier, ctx) {
  const eigen = eigenIbans(ctx), bekend = new Set(((leverancier && leverancier.ibans) || []).map(ibanNorm));
  const vreemd = (velden.ibans_betaal || []).filter((i) => !eigen.has(i));
  return vreemd.find((i) => !bekend.has(i)) || vreemd[0] || (velden.ibans_betaal || [])[0] || (velden.ibans_ongeldig || [])[0] || null;
}

// ───────────────────────────── stap 5: entiteit (stemmen) ─────────────────────────────

const GEWICHT = { anker: 3, kvk: 4, naam: 2, ubl_klant_kvk: 5, ubl_klant_naam: 3, klant_iban: 3, leverancier: 2, iban_historie: 1, model: 1, model_gesteund: 3 };
function bevat(tekstNorm, frase) {
  const f = zonderAccenten(frase).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!f) return false;
  const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + esc + '($|[^a-z0-9])').test(tekstNorm);
}
function entNaam(ctx, sleutel) { const e = ((ctx && ctx.entiteiten) || []).find((x) => x.sleutel === sleutel); return e ? e.naam_kort || e.naam : sleutel; }

function stapEntiteit(velden, tekst, ctx, opties) {
  const ents = ((ctx && ctx.entiteiten) || []).filter((e) => e.actief !== false);
  const stemmen = [];   // { entiteit, soort: document|leverancier|betaling|model, bron, gewicht, reden }
  const tn = zonderAccenten(schoon(tekst || '')).toLowerCase().replace(/\s+/g, ' ');
  const stem = (entiteit, soort, bron, gewicht, reden) => {
    if (!ents.some((e) => e.sleutel === entiteit)) return;
    if (stemmen.some((s) => s.entiteit === entiteit && s.reden === reden)) return;
    stemmen.push({ entiteit, soort, bron, gewicht, reden });
  };
  for (const a of (ctx && ctx.tekstankers) || []) if (bevat(tn, a.tekst)) stem(a.entiteit, 'document', 'anker', GEWICHT.anker, 'Tekstanker voor ' + entNaam(ctx, a.entiteit) + ' op de factuur');
  for (const e of ents) {
    if (e.kvk && (velden.kvks || []).includes(e.kvk)) stem(e.sleutel, 'document', 'regel', GEWICHT.kvk, 'KvK van ' + entNaam(ctx, e.sleutel) + ' op de factuur');
    const namen = [{ tekst: e.naam }].concat((e.aliassen || []).map((a) => (typeof a === 'string' ? { tekst: a } : a)));
    for (const n of namen) if (n.tekst && bevat(tn, n.tekst)) { stem(e.sleutel, 'document', 'regel', n.gewicht != null ? n.gewicht : GEWICHT.naam, 'Naam ' + entNaam(ctx, e.sleutel) + ' op de factuur'); break; }
  }
  const uk = velden.ubl_klant;
  if (uk) {
    const e1 = uk.kvk && ents.find((e) => e.kvk === uk.kvk);
    if (e1) stem(e1.sleutel, 'document', 'regel', GEWICHT.ubl_klant_kvk, 'KvK van ' + entNaam(ctx, e1.sleutel) + ' als klant in de UBL');
    else if (uk.naam) {
      const n = zonderAccenten(uk.naam).toLowerCase();
      const e2 = ents.find((e) => [e.naam].concat((e.aliassen || []).map((a) => (typeof a === 'string' ? a : a.tekst))).some((x) => x && (n.includes(zonderAccenten(x).toLowerCase()))));
      if (e2) stem(e2.sleutel, 'document', 'regel', GEWICHT.ubl_klant_naam, 'Naam ' + entNaam(ctx, e2.sleutel) + ' als klant in de UBL');
    }
  }
  const eigen = eigenIbans(ctx);
  for (const i of velden.ibans_klant || []) if (eigen.has(i)) stem(eigen.get(i), 'betaling', 'regel', GEWICHT.klant_iban, 'Rekening van ' + entNaam(ctx, eigen.get(i)) + ' staat op de factuur als af te schrijven rekening');
  const lev = opties && opties.leverancier;
  if (lev && lev.standaard_entiteit) stem(lev.standaard_entiteit, 'leverancier', 'leverancier', GEWICHT.leverancier, 'Leverancier factureert eerder aan ' + entNaam(ctx, lev.standaard_entiteit));
  const hist = velden.iban && ctx && ctx.ibanHistorie && ctx.ibanHistorie[velden.iban];
  if (hist) {
    const top = Object.keys(hist).sort((a, b) => hist[b] - hist[a])[0];
    if (top && hist[top] >= 2) stem(top, 'betaling', 'bank', GEWICHT.iban_historie, 'Dit IBAN werd eerder betaald door ' + entNaam(ctx, top));
  }
  const mk = opties && opties.model_kandidaat;
  // I2: gewicht 3 alleen als naam of KvK van die entiteit lokaal op het stuk staat (ook OCR); anders 1. Zo stuurt een ingevoegde regel in
  // een PDF de entiteit niet.
  if (mk && mk.entiteit_hint) {   // wv3762: ook bij een patiëntkenmerk
    const e = ents.find((x) => x.sleutel === mk.entiteit_hint);
    const st = zonderAccenten(schoon((opties && opties.steun_tekst) || '')).toLowerCase().replace(/\s+/g, ' ');
    const steun = !!e && ((e.kvk && lokaleSteun('kvk', e.kvk, opties.steun_tekst)) ||
      [e.naam].concat((e.aliassen || []).map((a) => (typeof a === 'string' ? a : a && a.tekst))).some((n) => n && bevat(st, n)));
    stem(mk.entiteit_hint, 'model', 'model', steun ? GEWICHT.model_gesteund : GEWICHT.model, 'Modelkandidaat noemt ' + entNaam(ctx, mk.entiteit_hint) + (steun ? ' (naam of KvK op het stuk)' : ''));
  }
  const score = {};
  for (const s of stemmen) score[s.entiteit] = (score[s.entiteit] || 0) + s.gewicht;
  const volgorde = Object.keys(score).sort((a, b) => score[b] - score[a]);
  const besluiten = stemmen.map((s) => besluit('entiteit', 'entiteit', s.entiteit, s.bron, s.reden + ' (' + s.gewicht + ')'));
  const redenen = [];
  let entiteit = null;
  // wv1917: een regel voor deze afzender gaat vóór tekstankers en andere stemmen (bijv. een oude bedrijfsnaam die nu de Holding is)
  const rg = opties && opties.regel;
  // wv1917 (diffreview ZOU 7): een sterke stem uit het stuk zelf (KvK, klant in de UBL, af te schrijven eigen rekening) voor een andere entiteit
  // gaat niet onder de regel door: dan kiest een mens. Een tekstanker of losse naam is niet sterk (precies het geval van de oude bedrijfsnaam).
  const sterkAnders = rg && rg.entiteit ? stemmen.filter((x) => x.entiteit !== rg.entiteit && x.bron === 'regel' && (x.soort === 'document' || x.soort === 'betaling') && x.gewicht >= 3) : [];
  if (rg && rg.entiteit && sterkAnders.length) {
    redenen.push('Regel voor afzender ' + rg.patroon + ' zegt ' + entNaam(ctx, rg.entiteit) + ', maar het stuk zelf wijst naar ' + [...new Set(sterkAnders.map((x) => entNaam(ctx, x.entiteit)))].join(', ') + ' (' + sterkAnders[0].reden + '): kies met de hand');
    besluiten.push(besluit('entiteit', 'voorstel', null, 'regel', 'regel voor afzender ' + rg.patroon + ' botst met ' + sterkAnders[0].reden));
    return { entiteit: null, stemmen, score, redenen, besluiten };
  }
  if (rg && rg.entiteit && ents.some((e) => e.sleutel === rg.entiteit)) {
    const ander = volgorde.filter((k) => k !== rg.entiteit);
    redenen.push('Regel voor afzender ' + rg.patroon + ': ' + entNaam(ctx, rg.entiteit) + ' (gaat vóór tekstankers)');
    if (ander.length) redenen.push('Tekst op het stuk wijst ook naar ' + ander.map((k) => entNaam(ctx, k)).join(', '));
    besluiten.push(besluit('entiteit', 'voorstel', rg.entiteit, 'regel', 'regel voor afzender ' + rg.patroon + (volgorde.length ? '; stemmen ' + volgorde.map((k) => k + '=' + score[k]).join(' · ') : '')));
    return { entiteit: rg.entiteit, stemmen, score, redenen, besluiten };
  }
  if (!volgorde.length) redenen.push('Geen aanwijzing voor de entiteit: kies hem met de hand');
  else if (volgorde.length > 1 && score[volgorde[0]] === score[volgorde[1]]) redenen.push('Stemmen staken tussen ' + entNaam(ctx, volgorde[0]) + ' en ' + entNaam(ctx, volgorde[1]) + ': kies met de hand');
  else entiteit = volgorde[0];
  if (entiteit) {
    for (const s of stemmen.filter((x) => x.entiteit === entiteit)) redenen.push(s.reden);
    if (volgorde.length > 1) redenen.push('Let op: ook stemmen voor ' + volgorde.slice(1).map((k) => entNaam(ctx, k)).join(', '));
  }
  besluiten.push(besluit('entiteit', 'voorstel', entiteit, 'regel', volgorde.map((k) => k + '=' + score[k]).join(' · ') || 'geen stemmen'));
  return { entiteit, stemmen, score, redenen, besluiten };
}

// ───────────────────────────── stap 7: betaalwijze ─────────────────────────────

const BETAALWIJZEN = ['zelf', 'incasso', 'betaald', 'onbekend'];
// Tekstpatronen (op tekst zonder accenten). Alleen de STELLENDE vorm telt: staat in hetzelfde zinsdeel ervoor een voorwaarde of
// mogelijkheid ("wanneer … is betaald", "kan worden voldaan via iDEAL", "liever automatische incasso?"), of eindigt de zin op een
// vraagteken, dan telt de treffer niet (diffreview wv797 #2 en #13).
const TEKST_BETAALD = [
  /\b(?:is|werd|zijn|werden)\s+(?:reeds\s+|al\s+)?(?:volledig\s+)?(?:voldaan|betaald)\b/i,
  /\b(?:reeds|al)\s+(?:voldaan|betaald)\b/i,
  /\b(?:voldaan|betaald)\s+(?:op|d\.d\.)\s+\d/i,
  /\b(?:voldaan|betaald)\s+(?:via|met|per)\s+(?:ideal|creditcard|credit\s+card|paypal|pin|bancontact|apple\s+pay)\b/i,
  /\b(?:te\s+betalen|nog\s+te\s+betalen|openstaand(?:\s+bedrag)?|amount\s+due|balance\s+due)\s?:?\s?(?:€|eur)?\s?0[,.]00\b/i,
  /\bpaid\s+in\s+full\b|\bpayment\s+received\b/i,
];
const TEKST_INCASSO = [
  /\bautomatisch\s+(?:ge)?incasseerd\b/i,
  /\b(?:wordt|worden|zal|zullen)\b[^.\n?]{0,60}\b(?:geincasseerd|afgeschreven)\b/i,
  /\bbetaal(?:wijze|methode)\s?:?\s?(?:automatische\s+|sepa[- ])?incasso\b/i,
  /\b(?:via|per|door\s+middel\s+van)\s+(?:automatische\s+|sepa[- ])?incasso\b/i,
  /\b(?:will\s+be|is)\s+(?:collected|debited)\b|\bdirect\s+debit\b/i,
];
const TEKST_INCASSO_ZWAK = [/\b(?:automatische|sepa)[- ]incasso\b|\bmachtiging\b/i];
// wv2038 (review ZOU 1): een stuk dat stellend zegt dat er (niet meer) wordt afgeschreven, botst met een incasso-regel. De ontkenning hoort
// hier bij de treffer, dus stellend() krijgt ontkenningMag.
const TEKST_GEEN_INCASSO = [
  /\b(?:wordt|worden|zal|zullen)\s+(?:het\s+bedrag\s+|dit\s+bedrag\s+|deze\s+factuur\s+)?(?:niet\s+meer|niet|niets|nooit)\b[^.\n?;,]{0,40}\b(?:geincasseerd|afgeschreven)\b/i,
  /\bgeen\s+(?:automatische\s+|sepa[- ])?incasso\s+(?:meer|plaats)\b/i,
];
const TEKST_ZELF = [
  /\b(?:gelieve|verzoeken?\s+(?:u|wij\s+u))\b[^\n]{0,80}\b(?:over\s+te\s+maken|te\s+voldoen|te\s+betalen)\b/i,
  /\bovermaken\s+(?:op|naar)\b|\bovermaken\s+o\.v\.v\./i,
  /\bte\s+(?:betalen|voldoen)\s+(?:voor|binnen)\b/i,
  /\bbinnen\s+\d+\s+dagen\b[^\n]{0,40}\b(?:over\s+te\s+maken|te\s+voldoen|te\s+betalen|betalen)\b/i,
  /\bplease\s+(?:pay|transfer|remit)\b/i,
  /\bbetaal\s+(?:de|deze)\s+factuur\s+(?:voor|binnen|uiterlijk)\b/i,   // wv1917: "Betaal de factuur vóór 11-11-2026" (Yourhosting)
];
const VOORWAARDE_BETAALD = /\b(wanneer|indien|als|zodra|mocht|niet|tenzij|nadat|voordat|kan|kunt|kunnen|worden|wordt|te|graag|liever|wilt|wil|die|vorige|eerdere|eerder|if|unless|when|can)\b/i;
// "Reeds betaald: € 0,00" is juist níét betaald (diffreview wv797 natoets #2).
const NA_NUL = /^\s?:?\s?(?:€|eur)?\s?0[,.]00\b/i;
// Staat er een openstaand bedrag boven nul, dan is de factuur niet al betaald.
const OPENSTAAND = /\b(?:nog\s+te\s+betalen|openstaand(?:\s+bedrag)?|amount\s+due|balance\s+due)\s?:?\s?(?:€|eur)?\s?(\d[\d.,]*\d)/gi;
const VOORWAARDE_ANDER = /\b(wanneer|indien|als|zodra|mocht|niet|tenzij|liever|wilt|wil|kunt|kunnen|kan|aanvragen|if|unless|can)\b/i;
// wv1917: ook een voorwaarde direct ná de treffer maakt hem niet-stellend ("De factuur is voldaan wanneer wij jouw betaling hebben ontvangen").
const VOORWAARDE_NA = /^\s*,?\s*(?:wanneer|indien|als|zodra|nadat|na\s+ontvangst|pas|once|when|after|upon)\b/i;
const ZEGT_BETAALD = 'factuur zegt al betaald, niet gevonden in de bank';
const ZEGT_BETAALD_UBL = 'UBL zegt al betaald, niet gevonden in de bank';
function stellend(t, patronen, voorwaarde, nietNa, voorwaardeNa, ontkenningMag) {
  for (const re of patronen) {
    const g = new RegExp(re.source, 'gi'); let m;
    while ((m = g.exec(t))) {
      const begin = Math.max(t.lastIndexOf('.', m.index - 1), t.lastIndexOf('\n', m.index - 1), t.lastIndexOf('?', m.index - 1), t.lastIndexOf('!', m.index - 1), t.lastIndexOf(';', m.index - 1), m.index - 80);
      const eindRe = /[.?!\n;]/g; eindRe.lastIndex = m.index + m[0].length;
      const eind = eindRe.exec(t);
      if (nietNa && nietNa.test(t.slice(m.index + m[0].length, m.index + m[0].length + 20))) continue;
      if (voorwaardeNa && voorwaardeNa.test(t.slice(m.index + m[0].length, m.index + m[0].length + 30))) continue;
      if (!voorwaarde.test(t.slice(begin + 1, m.index)) && (ontkenningMag || !/\b(niet|niets|nooit|geen|not|no|never)\b/i.test(m[0])) && !(eind && eind[0] === '?')) return true;
    }
  }
  return false;
}

function stapBetaalwijze(tekst, velden, ctx, opties) {
  const t = zonderAccenten(schoon(tekst || ''));
  const lev = opties && opties.leverancier;
  let wijze = null, bron = null, reden = null;
  const rg = opties && opties.regel;
  // wv1917 (diffreview ZOU 6): zegt het stuk zelf stellend iets anders (UBL-incasso of -overmaken, of incassotekst) dan de regel, dan kiest een
  // mens: een leverancier die op incasso overstapt mag niet ook nog via de batch betaald worden.
  // wv2038 (Opus-review wv2031): ook "regel incasso, stuk zegt stellend overmaken" kiest een mens; noemt het stuk óók incasso, dan
  // wint de regel (geen botsing). Bij regel zelf of betaald blijft overmakentekst gewoon (vrijwel elke factuur heeft hem).
  const rgStuk = rg && rg.betaalwijze ? (velden.betaalwijze_hint && velden.betaalwijze_hint !== 'betaald' ? velden.betaalwijze_hint
    : t && stellend(t, TEKST_INCASSO, VOORWAARDE_ANDER) ? 'incasso'
    : rg.betaalwijze === 'incasso' && t && (stellend(t, TEKST_ZELF, VOORWAARDE_ANDER) || stellend(t, TEKST_GEEN_INCASSO, VOORWAARDE_ANDER, null, null, true)) ? 'zelf' : null) : null;
  if (rg && rg.betaalwijze && BETAALWIJZEN.includes(rg.betaalwijze) && rgStuk && rgStuk !== rg.betaalwijze) {
    wijze = 'onbekend'; bron = 'regel'; reden = 'regel voor afzender ' + rg.patroon + ' zegt ' + rg.betaalwijze + ', het stuk zegt ' + rgStuk + ': kies met de hand';
  } else if (rg && rg.betaalwijze && BETAALWIJZEN.includes(rg.betaalwijze)) { wijze = rg.betaalwijze; bron = 'regel'; reden = 'regel voor afzender ' + rg.patroon; }
  else if (velden.betaalwijze_hint === 'betaald') {
    // wv1917 (diffreview ZOU 8): ook een UBL die "betaald" aangeeft (betaalcode kaart/online, of te betalen 0) is geen bankbewijs
    if (lev && ['incasso', 'betaald'].includes(lev.standaard_betaalwijze)) { wijze = lev.standaard_betaalwijze; bron = 'leverancier'; reden = 'standaard van de leverancier; UBL zegt al betaald'; }
    else { wijze = 'zelf'; bron = 'regel'; reden = ZEGT_BETAALD_UBL; }
  }
  else if (velden.betaalwijze_hint) { wijze = velden.betaalwijze_hint; bron = 'regel'; reden = 'betaalwijze uit de UBL'; }
  else if (t) {
    let open = false, om; OPENSTAAND.lastIndex = 0;
    while ((om = OPENSTAAND.exec(t))) { const c = bedragNaarCenten(om[1]); if (c != null && c > 0) open = true; }
    // wv1917 (David 28-10: "Ook is hij nog niet betaald, het systeem zegt van wel"): "al betaald" op het stuk is geen bewijs. Zonder
    // bankmatch wordt het zelf betalen met die opmerking; de bankcontrole koppelt een echte betaling later (betaald gezien).
    const B = !open && stellend(t, TEKST_BETAALD, VOORWAARDE_BETAALD, NA_NUL, VOORWAARDE_NA), I = stellend(t, TEKST_INCASSO, VOORWAARDE_ANDER), Z = stellend(t, TEKST_ZELF, VOORWAARDE_ANDER);
    const kandidaten = [B && 'betaald', I && 'incasso', Z && 'zelf'].filter(Boolean);
    if (B && !I && !Z) {
      // een standaard die een mens bij deze leverancier vastlegde (incasso, of betaald bij bijv. creditcard) gaat voor; anders zelf betalen
      if (lev && ['incasso', 'betaald'].includes(lev.standaard_betaalwijze)) { wijze = lev.standaard_betaalwijze; bron = 'leverancier'; reden = 'standaard van de leverancier; factuur zegt al betaald'; }
      else { wijze = 'zelf'; bron = 'regel'; reden = ZEGT_BETAALD; }
    } else if (kandidaten.length > 1) {
      // Tegenstrijdige tekst: de leveranciersstandaard beslist als die een van de kandidaten is, anders kiest een mens.
      if (lev && kandidaten.includes(lev.standaard_betaalwijze)) { wijze = lev.standaard_betaalwijze; bron = 'leverancier'; reden = 'tekst tegenstrijdig (' + kandidaten.join('/') + '); standaard van de leverancier'; }
      else { wijze = 'onbekend'; bron = 'regel'; reden = 'tekst tegenstrijdig (' + kandidaten.join('/') + '): kies met de hand'; }
    } else if (I) { wijze = 'incasso'; bron = 'regel'; reden = 'tekst: wordt geïncasseerd'; }
    else if (Z) { wijze = 'zelf'; bron = 'regel'; reden = 'tekst: zelf overmaken'; }
  }
  if (!wijze && lev && lev.standaard_betaalwijze && lev.standaard_betaalwijze !== 'onbekend') { wijze = lev.standaard_betaalwijze; bron = 'leverancier'; reden = 'standaard van de leverancier'; }
  // Een losse vermelding van incasso of een machtiging telt pas na de leveranciersstandaard (natoets #3).
  if (!wijze && t && !velden.betaalwijze_hint && stellend(t, TEKST_INCASSO_ZWAK, VOORWAARDE_ANDER)) { wijze = 'incasso'; bron = 'regel'; reden = 'tekst noemt incasso'; }
  if (!wijze && lev && lev.bankhistorie) {
    const h = lev.bankhistorie, top = ['incasso', 'zelf'].sort((a, b) => (h[b] || 0) - (h[a] || 0))[0];
    if ((h[top] || 0) >= 2 && (h[top] || 0) > (h[top === 'incasso' ? 'zelf' : 'incasso'] || 0)) { wijze = top; bron = 'bank'; reden = 'bankhistorie van de leverancier'; }
  }
  // wv4712 (systeemreview B5): de beller levert de historie per rekening (ctx.betaalHistorie, facturen.js); vóór B5 vulde niemand
  // lev.bankhistorie. Alleen bij een bekende leverancier, alleen incasso (≥ 2) of overboeking (≥ 3) en dan ≥ 80 % van álle afschrijvingen aan
  // zijn rekeningen (iDEAL/pas tellen in het totaal); nooit "betaald" uit historie. Terugtoets 23-10..8-12: 6 van 24 goed, 0 fout.
  if (!wijze && lev && lev.id && !lev.bankhistorie && ctx && typeof ctx.betaalHistorie === 'function') {
    const eigen = new Set([].concat(...((ctx.entiteiten || []).map((e) => e.ibans || []))).map(ibanNorm));   // nooit eigen rekeningen (interne factuur)
    const ibans = (Array.isArray(lev.ibans) ? lev.ibans : []).concat(velden && velden.iban ? [velden.iban] : []).filter((i) => ibanNorm(i) && !eigen.has(ibanNorm(i)));
    const h = ibans.length ? ctx.betaalHistorie(ibans) : null;
    if (h) {
      const inc = Number(h.incasso) || 0, zelf = Number(h.zelf) || 0, tot = inc + zelf + (Number(h.anders) || 0);
      const kies = inc >= 2 && inc >= 0.8 * tot ? 'incasso' : zelf >= 3 && zelf >= 0.8 * tot ? 'zelf' : null;
      if (kies) {
        const n = kies === 'incasso' ? inc : zelf;
        wijze = kies; bron = 'bank';
        reden = 'bank: ' + n + ' van de ' + tot + ' eerdere betalingen aan deze rekening waren ' + (kies === 'incasso' ? 'incasso\'s' : 'overboekingen');
      }
    }
  }
  if (!wijze) { wijze = 'onbekend'; bron = 'regel'; reden = 'geen aanwijzing: kies met de hand'; }
  if (!BETAALWIJZEN.includes(wijze)) throw new KernFout('betaalwijze', 'onbekende betaalwijze');
  return { betaalwijze: wijze, reden, besluiten: [besluit('betaalwijze', 'betaalwijze', wijze, bron, reden)] };
}

// ───────────────────────────── stap 8: validators + IBAN-poort ─────────────────────────────

function mediaan(lijst) {
  const a = (lijst || []).filter((x) => Number.isFinite(x)).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : Math.round((a[h - 1] + a[h]) / 2);
}

/*
 * wv2143 (David 31-10-2026 22:45): "Bij facturen krijg ik nu een waarschuwing bij een bedrag boven de 2500. Dit hoeft niet, als iemand al
 * meer dan 3 betalingen heeft ontvangen en het bedrag binnen de gebruikelijke range valt." Stil als: de beller levert de eerdere betalingen
 * (ctx.eerdereBetalingen: afschrijvingen aan het factuur-IBAN, de IBAN's en incassant-id's van de leverancier, de 12 maanden vóór de
 * factuurdatum, zonder de betaling van deze factuur zelf), er zijn er meer dan 3, en het bedrag ligt tussen 0,8× het laagste en 1,2× het op
 * één na hoogste (één uitschieter in de historie rekt de band niet op). Nooit stil bij een nieuw of onbekend IBAN (ibanPoort), zonder
 * factuurdatum, bij een andere of ontbrekende valuta of een bedrag of IBAN dat alleen Claude las. Gemeten op de jaarhistorie (mk-scripts/wv2143/meet.js): van 46 facturen boven
 * € 2.500 hadden er 22 meer dan 3 eerdere betalingen; 19 daarvan binnen deze band. Buiten de band vielen alleen echte uitschieters.
 * Haak (nog niet gebouwd): DocPlan levert later per waarnemer de verwachte hoogte uit het rooster; die gaat dan vóór de bankband.
 */
const GEBRUIKELIJK_MIN_EERDER = 4, GEBRUIKELIJK_LAAG = 0.8, GEBRUIKELIJK_HOOG = 1.2, GEBRUIKELIJK_DAGEN = 365;
function euroKort(c) { return (c / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function gebruikelijkBedrag(f, ctx, lev) {
  const nee = (reden) => ({ stil: false, reden });
  if (!ctx || typeof ctx.eerdereBetalingen !== 'function') return nee('geen bankhistorie');
  if (f.valuta !== 'EUR') return nee('geen euro');   // review wv2143 MOET 1: ook een ontbrekende valuta
  const nakijken = (Array.isArray(f.model_zonder_steun) ? f.model_zonder_steun : []).filter((v) => !(Array.isArray(f.model_afgevinkt) ? f.model_afgevinkt : []).includes(v));
  if (nakijken.length) return nee('alleen door Claude gelezen');
  if (ibanPoort(f, lev || null, ctx).iban_nieuw) return nee('nieuw of onbekend IBAN');
  const ibans = [...new Set([f.iban].concat((lev && lev.ibans) || []).map(ibanNorm).filter(Boolean))];
  const incassant_ids = [...new Set(((lev && lev.incassant_ids) || []).map((x) => String(x || '').trim().toUpperCase()).filter(Boolean))];
  if (!ibans.length && !incassant_ids.length) return nee('geen tegenpartij om te vergelijken');
  if (!isIsoDatum(f.factuurdatum)) return nee('geen factuurdatum');   // review wv2143 MOET 2: geen terugval op vandaag
  const tot = f.factuurdatum;
  const lijst = (ctx.eerdereBetalingen({ ibans, incassant_ids, van: plusDagen(tot, -GEBRUIKELIJK_DAGEN), tot, factuur: f.id || null }) || [])
    .filter((t) => t && Number.isSafeInteger(t.bedrag_centen) && t.bedrag_centen !== 0);
  const b = lijst.map((t) => Math.abs(t.bedrag_centen)).sort((x, y) => x - y);
  // een band uit regels die alleen de eigenaar ziet (oudere bankhistorie, POT) komt zonder bedragen in de tekst, tenzij de factuur zelf alleen-eigenaar is
  // (een factuur met patiëntkenmerk ziet een praktijkmanager nooit: facturen.js factuurFilter)
  const verborgen = !(f.alleen_eigenaar || f.patientkenmerk) && lijst.some((t) => !!t.alleen_eigenaar);
  if (b.length < GEBRUIKELIJK_MIN_EERDER) return nee('3 of minder eerdere betalingen');
  const laag = Math.round(b[0] * GEBRUIKELIJK_LAAG), hoog = Math.round(b[b.length - 2] * GEBRUIKELIJK_HOOG), x = Math.abs(f.incl);
  if (x < laag || x > hoog) return Object.assign(nee('buiten de gebruikelijke band'), { aantal: b.length, laag_centen: laag, hoog_centen: hoog, verborgen });
  return { stil: true, aantal: b.length, laag_centen: laag, hoog_centen: hoog, verborgen };
}

// Elke controle: { naam, ok, ernst: 'info'|'melding'|'fout', reden }. 'fout' bij een IBAN blokkeert Bevestigen als je zelf betaalt.
function valideer(f, ctx, opties) {
  const c = [];
  const voeg = (naam, ok, ernst, reden) => c.push({ naam, ok, ernst: ok ? 'info' : ernst, reden });
  if (f.excl != null && f.btw != null && f.incl != null) voeg('bedragen', Math.abs(f.excl + f.btw - f.incl) <= 2, 'melding', Math.abs(f.excl + f.btw - f.incl) <= 2 ? 'excl + btw = incl' : 'excl + btw wijkt ' + Math.abs(f.excl + f.btw - f.incl) + ' cent af van incl');
  else voeg('bedragen', false, 'melding', f.incl != null ? 'excl of btw niet gevonden: totaal niet na te rekenen' : 'geen totaalbedrag gevonden');
  // Een incl dat kleiner is dan excl of btw is bijna altijd een verkeerd gelezen regel (diffreview wv797 #5).
  if (f.incl != null && ((f.excl != null && Math.abs(f.incl) < Math.abs(f.excl)) || (f.btw != null && Math.abs(f.btw) > Math.abs(f.incl)))) voeg('bedrag_volgorde', false, 'melding', 'totaal kleiner dan excl of btw: bedragen nalopen');
  if (f.incl != null && f.soort === 'creditnota') voeg('teken', f.incl <= 0, 'melding', f.incl <= 0 ? 'creditnota negatief' : 'creditnota met positief bedrag');
  else if (f.incl != null) voeg('teken', f.incl >= 0, 'melding', f.incl >= 0 ? 'factuur positief' : 'factuur met negatief bedrag');
  const vandaag = ctx && isIsoDatum(ctx.vandaag) ? ctx.vandaag : null;
  if (!f.factuurdatum) voeg('datums', false, 'melding', 'geen factuurdatum');
  else {
    let ok = true; const r = [];
    if (vandaag && dagenTussen(vandaag, f.factuurdatum) > 31) { ok = false; r.push('factuurdatum ligt meer dan een maand in de toekomst'); }
    if (vandaag && dagenTussen(f.factuurdatum, vandaag) > 400) { ok = false; r.push('factuurdatum ouder dan 400 dagen'); }
    if (f.vervaldatum && dagenTussen(f.factuurdatum, f.vervaldatum) < 0) { ok = false; r.push('vervaldatum vóór factuurdatum'); }
    if (f.vervaldatum && dagenTussen(f.factuurdatum, f.vervaldatum) > 180) { ok = false; r.push('vervaldatum meer dan 180 dagen na factuurdatum'); }
    voeg('datums', ok, 'melding', ok ? 'datums logisch' : r.join('; '));
  }
  const lev = opties && opties.leverancier;
  const med = lev && lev.mediaan && f.entiteit ? lev.mediaan[f.entiteit] : null;
  if (med && f.incl != null) voeg('drempel', Math.abs(f.incl) <= 3 * Math.abs(med), 'melding', Math.abs(f.incl) <= 3 * Math.abs(med) ? 'bedrag ≤ 3× mediaan van deze leverancier' : 'bedrag ruim boven 3× de mediaan van deze leverancier');
  const drempel = ctx && Number.isSafeInteger(ctx.drempelCenten) ? ctx.drempelCenten : 250000;
  if (f.incl != null && Math.abs(f.incl) > drempel) {
    const gb = gebruikelijkBedrag(f, ctx, lev);
    if (gb.stil) voeg('drempel_vast', true, 'info', 'bedrag boven € ' + (drempel / 100).toLocaleString('nl-NL') + ', maar gebruikelijk: ' + gb.aantal + ' eerdere betalingen aan deze tegenpartij' +
      (gb.verborgen ? '' : ', band € ' + euroKort(gb.laag_centen) + ' – € ' + euroKort(gb.hoog_centen)));
    else voeg('drempel_vast', false, 'melding', 'bedrag boven € ' + (drempel / 100).toLocaleString('nl-NL') + ': extra opletten');
  }
  voeg('valuta', f.valuta === 'EUR', 'melding', f.valuta === 'EUR' ? 'euro' : 'valuta ' + f.valuta + ': bedrag en bankmatch met de hand controleren');
  let intern = null;
  if (f.iban) {
    const geldig = ibanMod97(f.iban);
    voeg('iban_mod97', geldig, 'fout', geldig ? 'IBAN geldig (mod-97)' : 'IBAN haalt de mod-97-controle niet');
    const eigen = eigenIbans(ctx);
    if (geldig && eigen.has(f.iban)) {
      const van = eigen.get(f.iban);
      if (f.entiteit && van === f.entiteit) voeg('iban_eigen', false, 'fout', 'IBAN is een eigen rekening van ' + entNaam(ctx, van) + ': betalen aan jezelf');
      else { intern = van; voeg('iban_eigen', true, 'info', 'interne factuur: betaling aan ' + entNaam(ctx, van)); }
    }
  } else if (f.betaalwijze === 'zelf') voeg('iban_mod97', false, 'melding', 'zelf betalen, maar geen IBAN gevonden');
  return { controles: c, intern };
}

// wv2356 (David 4-11-2026: "Er staat dat er al eens naar deze entiteit is overgeboekt... dan is de IBAN al bekend lijkt mij?"): een IBAN
// is ook bekend als een eigen rekening er al eerder aan betaalde onder de naam van deze leverancier (bank_transactie, afschrijving), of als
// een beslist archiefstuk (fv2) van deze leverancier dat IBAN had. ctx.ibanHistorie(iban) → [{ bron: 'bankhistorie'|'archief', naam, aantal,
// laatste }]. Streng op naam (gelijk, of de kortste naam als aaneengesloten hele woorden in de langste, ≥ 6 tekens): anders zou een factuur
// met naam X en het rekeningnummer van Y (een medewerker, een andere leverancier) het nabellen omzeilen. Een echt nieuw IBAN blijft rood.
const HISTORIE_NAAM_MIN = 6;
function naamZelfde(a, b) {
  const x = normNaam(a).split(' ').filter(Boolean), y = normNaam(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  const [k, l] = x.length <= y.length ? [x, y] : [y, x];
  if (k.join('').length < HISTORIE_NAAM_MIN || k.length === l.length) return false;
  for (let i = 0; i + k.length <= l.length; i++) if (k.every((w, j) => l[i + j] === w)) return true;
  return false;
}
function ibanHistorieBekend(iban, leverancier, ctx) {
  if (!leverancier || !leverancier.naam || !ctx || typeof ctx.ibanHistorie !== 'function') return null;
  const namen = [leverancier.naam].concat(Array.isArray(leverancier.namen) ? leverancier.namen : []).filter(Boolean);
  let lijst;
  try { lijst = ctx.ibanHistorie(iban) || []; } catch (e) { return null; }   // fail-closed: geen historie = niet bekend
  const passend = lijst.filter((h) => h && (h.bron === 'bankhistorie' || h.bron === 'archief') && Number(h.aantal) > 0 && namen.some((n) => naamZelfde(n, h.naam)));
  if (!passend.length) return null;
  const som = (b) => passend.filter((h) => h.bron === b).reduce((t, h) => t + Number(h.aantal), 0);
  const laatste = (b) => passend.filter((h) => h.bron === b).map((h) => String(h.laatste || '')).sort().pop() || null;
  const bank = som('bankhistorie'), archief = som('archief');
  return { bron: bank ? 'bankhistorie' : 'archief', bank, bank_laatste: laatste('bankhistorie'), archief, archief_laatste: laatste('archief') };
}
function historieTekst(h) {
  return 'IBAN bekend: ' + [h.bank ? 'een eigen rekening betaalde er ' + h.bank + '× aan (laatst ' + h.bank_laatste + ')' : '',
    h.archief ? h.archief + ' beslist' + (h.archief === 1 ? ' archiefstuk' : 'e archiefstukken') + ' van deze leverancier met dit IBAN' : ''].filter(Boolean).join('; ');
}

// Nieuw of afwijkend IBAN → iban_nieuw; Bevestigen geblokkeerd tot Nagebeld. Getoetst wordt ELK geldig vreemd betaal-IBAN in het stuk,
// niet alleen het gekozen (een tweede IBAN onderaan is de klassieke fraudezin). Een eigen rekening (intern) is bekend. Wijzigt een mens
// het IBAN in Beoordelen, dan roept F2 ibanPoort opnieuw aan.
function ibanPoort(f, leverancier, ctx) {
  const eigen = eigenIbans(ctx), bekend = new Set(((leverancier && leverancier.ibans) || []).map(ibanNorm));
  const alle = [...new Set([f.iban].concat(f.ibans_betaal || []).map(ibanNorm).filter(Boolean))];
  const vreemd = alle.filter((i) => ibanMod97(i) && !eigen.has(i));
  const historie = {};
  const onbekend = vreemd.filter((i) => {
    if (bekend.has(i)) return false;
    const h = ibanHistorieBekend(i, leverancier, ctx);   // wv2356
    if (h) { historie[i] = h; return false; }
    return true;
  });
  const hk = f.iban && historie[ibanNorm(f.iban)];
  if (!onbekend.length) return { iban_nieuw: false, onbekend, historie, reden: !f.iban ? 'geen IBAN' : !ibanMod97(f.iban) ? 'IBAN ongeldig (zie controles)' : eigen.has(ibanNorm(f.iban)) ? 'eigen rekening' : hk ? historieTekst(hk) : 'IBAN bekend bij deze leverancier' };
  const meer = vreemd.length > 1 ? ' (de factuur noemt meer dan één IBAN)' : '';
  const eerder = onbekend.length === 1 ? eerderBetaaldOnbekend(onbekend[0], leverancier ? leverancier.naam : f.leverancier_naam, ctx) : null;   // wv2610
  if (eerder) return { iban_nieuw: true, onbekend, historie, eerder, reden: eerderTekst(eerder, !!leverancier) + meer };
  return { iban_nieuw: true, onbekend, historie, reden: (leverancier ? 'Nieuw IBAN voor een bekende leverancier: eerst nabellen' : 'Nieuwe leverancier met een nog niet nagebeld IBAN: eerst nabellen') + meer };
}
/*
 * wv2610 (David 7-11-2026, factuur van een salarisbureau: "Nieuwe IBAN volgens de app, maar ook een eerdere betaling gezien: contradictio in
 * terminis"): een IBAN dat nagebeld moet worden maar waaraan eigen rekeningen al betaalden, heet niet "nieuw". Alleen uitleg: de poort
 * blijft precies zoals hij is (iban_nieuw, onbekend, ibanGeborgd). → null (geen eerdere afschrijving) of { totaal, passend, naam, namen:
 * [{ naam, aantal, laatste }] (bankregels onder deze naam), afwijkend: [{ naam, aantal, laatste }] (onder een andere naam) }.
 */
function eerderBetaaldOnbekend(iban, naam, ctx) {
  if (!ctx || typeof ctx.ibanHistorie !== 'function') return null;
  let lijst;
  try { lijst = ctx.ibanHistorie(iban) || []; } catch (e) { return null; }
  const bank = lijst.filter((h) => h && h.bron === 'bankhistorie' && Number(h.aantal) > 0 && h.naam)
    .map((h) => ({ naam: String(h.naam).trim(), aantal: Number(h.aantal), laatste: h.laatste || null }));
  if (!bank.length) return null;
  const past = (h) => !!naam && naamZelfde(naam, h.naam);
  const namen = bank.filter(past), afwijkend = bank.filter((h) => !past(h));
  const som = (l) => l.reduce((t, h) => t + h.aantal, 0);
  return { totaal: som(bank), passend: som(namen), naam: naam || null, namen, afwijkend };
}
function dagKort(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : '?'; }
function naamDatum(h) { return h.naam + (h.aantal > 1 ? ' ' + h.aantal + '×, laatst ' : ', ') + dagKort(h.laatste); }
// Eindigt altijd op "eerst nabellen …": ibanHerbereken haalt de reden zo weg zodra het IBAN bekend wordt.
function eerderTekst(e, metLeverancier) {
  const af = e.afwijkend.slice(0, 3).map(naamDatum).join('; ') + (e.afwijkend.length > 3 ? '; …' : '');
  if (!e.passend) return 'Let op: aan dit rekeningnummer is eerder alleen betaald onder een andere naam (' + af + '), niet onder ' + (e.naam || 'de naam op de factuur') +
    ': eerst nabellen';
  const kop = 'Al ' + e.passend + '× betaald aan ' + e.naam;
  if (e.afwijkend.length) return kop + ', ' + (e.totaal - e.passend) + '× onder een andere naam (' + af + '): daarom niet vanzelf bekend — eerst nabellen of kijk de kaart na';
  return kop + (metLeverancier ? '' : ', maar ' + e.naam + ' is nog geen bekende leverancier') + ': daarom niet vanzelf bekend — eerst nabellen of kijk de kaart na';
}
// Dekt het nabellen de IBAN's die nu op de factuur staan? Nodig = elk onbekend IBAN plus het gekozen IBAN; met `poort` ({ leverancier, ctx })
// rekent hij de IBAN-poort zelf opnieuw uit in plaats van op opgeslagen vlaggen te vertrouwen (diffreview wv797 #10 en natoets #6).
function ibanGeborgd(f, poort) {
  const vers = poort ? ibanPoort(f, poort.leverancier || null, poort.ctx) : null;
  if (!(vers ? vers.iban_nieuw : f.iban_nieuw)) return true;
  const gedekt = new Set(f.nagebeld_ibans || []);
  const nodig = [...new Set((vers ? vers.onbekend : f.ibans_onbekend || []).concat(f.iban ? [ibanNorm(f.iban)] : []))];
  return !!f.nagebeld_op && nodig.every((i) => gedekt.has(i));
}

// Wat houdt Bevestigen tegen (zonder de status)? Gedeeld door magBevestigen, de statusovergang en maakOpdracht (diffreview #10).
// Geef `poort` ({ leverancier, ctx }) mee waar de leverancier bekend is (F2 doet dat altijd): dan telt de verse IBAN-poort.
function bevestigBlokkades(f, poort) {
  const r = [];
  if (!f.entiteit) r.push('geen entiteit');
  if (!f.betaalwijze || f.betaalwijze === 'onbekend') r.push('betaalwijze onbekend');
  if (!ibanGeborgd(f, poort)) r.push('nieuw IBAN: eerst nabellen');
  // I1: een bedrag of IBAN dat alleen het model las (niet in de lokale tekst) houdt Bevestigen tegen tot een mens het afvinkt.
  const nakijken = (Array.isArray(f.model_zonder_steun) ? f.model_zonder_steun : []).filter((v) => !(Array.isArray(f.model_afgevinkt) ? f.model_afgevinkt : []).includes(v));
  if (nakijken.length) r.push('alleen door Claude gelezen (' + nakijken.join(', ') + '): eerst nakijken');
  if (f.betaalwijze === 'zelf') {
    if (!f.iban) r.push('zelf betalen zonder IBAN');
    else if (!ibanMod97(f.iban) || (f.controles || []).some((c) => !c.ok && c.ernst === 'fout' && /^iban/.test(c.naam))) r.push('IBAN-fout bij zelf betalen');
  }
  return r;
}
// Mag deze factuur nu bevestigd worden (status, entiteit, betaalwijze, IBAN-poort, IBAN bij zelf betalen)?
function magBevestigen(f, poort) {
  const r = f.status !== 'te_beoordelen' ? ['status is ' + f.status] : [];
  r.push(...bevestigBlokkades(f, poort));
  return { ok: r.length === 0, redenen: r };
}

// Nagebeld: wie/wanneer vastleggen; het IBAN gaat in leverancier_iban. Geeft de wijzigingen terug (schrijven doet facturen-db.js).
function nagebeld(f, wie, wanneer) {
  if (!f.iban_nieuw) throw new KernFout('niet_nodig', 'factuur heeft geen nieuw IBAN');
  if (!wie || !wanneer) throw new KernFout('wie_wanneer', 'nagebeld vraagt wie en wanneer');
  const ibans = [...new Set((f.ibans_onbekend || []).concat(f.iban ? [ibanNorm(f.iban)] : []))];
  return {
    factuur: { nagebeld_door: wie, nagebeld_op: wanneer, nagebeld_ibans: ibans },
    leverancier_iban: ibans.map((iban) => ({ leverancier_id: f.leverancier_id || null, iban, toegevoegd_door: wie, toegevoegd_op: wanneer })),
    besluit: besluit('iban', 'nagebeld', ibans.join(' '), 'mens', 'IBAN nagebeld en goedgekeurd'),
  };
}

// ───────────────────────────── het besliskader (§ 4.5) ─────────────────────────────

// David 16-12-2026 (OVIS Code): "Stripe stuurt vaak in 1 mail zowel een Receipt als een Invoice … alleen de Invoice aanbieden." Stripe (ook
// onder een eigen domein, zoals Netlify en Anthropic) hangt de factuur als Invoice-<nr>.pdf en het betaalbewijs als Receipt-<nr>.pdf aan
// dezelfde mail. Gemeten 16-12 op de echte db: 7 mails met dat paar; David koos elk Receipt met de hand en stuurde twee keer het Receipt door
// (een keer zonder de Invoice). Regel: zit er in één bericht naast een Receipt-bestand ook een Invoice-bestand, dan is het Receipt geen
// factuur (zichtbaar onder Geen factuur, "toch factuur" kan). Een Receipt zonder Invoice in de mail blijft gewoon in Beoordelen.
const ONTVANGST_NAAM = /^receipt[-_ ][\w.-]*\.pdf$/i;
const FACTUUR_NAAM_STRIPE = /^invoice[-_ ][\w.-]*\.pdf$/i;
function ontvangstbewijsNaastFactuur(naam, alleNamen) {
  return ONTVANGST_NAAM.test(String(naam || '')) && alleNamen.some((n) => FACTUUR_NAAM_STRIPE.test(String(n || '')));
}

// invoer: { bericht: {message_id, afzender, onderwerp} | null, documenten: [{ sha256, naam, mime, tekst?, tekstlaag?, ubl_xml?,
//           patientkenmerk_koerier?, model_kandidaat?, ocr_tekst?, ingebed_tekst? }] }
// model_kandidaat staat per document (B4, PDF via Claude): een mail met twee facturen krijgt per factuur zijn eigen kandidaat.
// wv3762 (David 21-11-2026 14:00): geen patiëntrem meer vóór het model. De oude modelPoort (B2/B3: één patiëntkenmerk of één niet lokaal
// gelezen onderdeel in het bericht schakelde alle kandidaten uit) is weg; het patiëntkenmerk zet alleen nog alleen-eigenaar (vlag voor David).
// ctx:    { vandaag, entiteiten, leveranciers, tekstankers, geenFactuur, bekendeSha256, bestaandeFacturen, ibanHistorie, afzenderRegels (wv1917) }
// uit:    { documenten: [{ sha256, uitkomst, factuur }], facturen: [ … ], signalen: [ … ] } — zonder tekst.
function beslisBericht(invoer, ctx) {
  ctx = ctx || {};
  const bericht = invoer.bericht || null;
  const docs = [], docUit = [], signalen = [], facturen = [];
  const alleNamen = (invoer.documenten || []).map((d) => d && d.naam);
  for (const d of invoer.documenten || []) {
    if (!/^[0-9a-f]{64}$/.test(String(d.sha256 || ''))) throw new KernFout('sha256', 'document zonder geldige sha256');
    const db = stapDubbelBestand(d.sha256, ctx);
    if (db.dubbel) { docUit.push({ sha256: d.sha256, uitkomst: 'dubbel', reden: 'zelfde bestand al bekend', besluiten: db.besluiten }); signalen.push({ soort: 'dubbele_factuur', sha256: d.sha256, zelfde_bestand: true }); continue; }
    const s = stapSoort(d);
    const doc = { sha256: d.sha256, naam: d.naam || null, soort: s.soort, ubl: s.ubl || null, tekst: s.soort === 'pdf' ? d.tekst : null, koerier: !!d.patientkenmerk_koerier, besluiten: db.besluiten.concat(s.besluiten),
      model_kandidaat: isObj(d.model_kandidaat) ? d.model_kandidaat : null, ocr_tekst: typeof d.ocr_tekst === 'string' ? d.ocr_tekst : null };
    if (s.soort === 'pdf') doc.velden = leesPdfTekst(d.tekst);
    // wv3660: scan met lokale OCR-tekst → velden uit dezelfde tekstregels; alleen gebruikt als er geen live modelkandidaat meetelt (zie hieronder)
    if (s.soort === 'scan' && doc.ocr_tekst && doc.ocr_tekst.replace(/\s/g, '').length >= 40) doc.velden_ocr = leesPdfTekst(doc.ocr_tekst);
    if (s.soort === 'overig') { docUit.push({ sha256: d.sha256, uitkomst: 'geen_factuur', reden: s.reden, besluiten: doc.besluiten }); continue; }
    docs.push(doc);
  }
  for (const g of groepeerBericht(docs)) {
    const hoofd = g.pdf || g.ubl;
    const teksten = [g.pdf && g.pdf.tekst, g.ubl && g.ubl.ubl._tekst].filter(Boolean);
    const tekst = teksten.join('\n');
    const besluiten = [].concat(g.pdf ? g.pdf.besluiten : [], g.ubl ? g.ubl.besluiten : []);
    const redenen = [];
    // wv3660: de lokale OCR van een scan telt mee voor het patiëntkenmerk (een BSN op een gescande nota → alleen de eigenaar)
    const pk = stapPatientkenmerk(teksten.concat(g.pdf && g.pdf.soort === 'scan' && g.pdf.ocr_tekst ? [g.pdf.ocr_tekst] : []), (g.pdf && g.pdf.koerier) || (g.ubl && g.ubl.koerier));
    besluiten.push(...pk.besluiten);
    const mk = g.pdf && g.pdf.model_kandidaat;
    const steunTekst = [g.pdf && g.pdf.tekst, g.pdf && g.pdf.ocr_tekst, g.ubl && g.ubl.ubl._tekst].filter(Boolean).join('\n');
    if (pk.kenmerk) redenen.push('Kenmerk van patiëntgegevens: alleen de eigenaar ziet deze factuur');
    const scan = !!(g.pdf && g.pdf.soort === 'scan' && !g.ubl);
    // wv3660: zonder (live) modelkandidaat de velden uit de lokale OCR als voorstel
    const ocrVoorstel = scan && !(mk && mk.live) && !!g.pdf.velden_ocr;
    if (ocrVoorstel) g.pdf.velden = Object.assign({}, g.pdf.velden_ocr, { _ocr: true });
    // wv3762 (review Fable KAN 3): las alleen Claude (geen lokale tekst als controle), dan zegt de reden dat; bedragen en IBAN blijven dan leeg (I1)
    const zonderSteun = steunTekst.replace(/\s/g, '').length < 40;
    if (scan) redenen.push(mk && mk.live ? (zonderSteun ? 'Scan: velden gelezen door Claude, zonder lokale tekst als controle: bedragen en IBAN zelf invullen' : 'Scan: velden gelezen door Claude, de lokale OCR is de controle') : ocrVoorstel ? 'Scan zonder tekstlaag: velden lokaal gelezen (OCR), alleen een voorstel: nakijken' : 'Scan zonder tekstlaag: velden met de hand invullen');
    const sv = stapVelden(g, ctx, { bericht, model_kandidaat: mk, patientkenmerk: pk.kenmerk, steun_tekst: steunTekst });
    const v = sv.velden; besluiten.push(...sv.besluiten);
    redenen.push(...(sv.opmerkingen || []));
    const modelZonder = sv.model_zonder_steun.slice();
    if (g.pdf && g.ubl) redenen.push('PDF en UBL uit hetzelfde bericht: één factuur, velden uit de UBL');
    const rg = regelVoorAfzender(bericht, ctx);
    const rgLev = rg && ((ctx && ctx.leveranciers) || []).find((x) => x.id === rg.leverancier_id);
    const hl = rgLev ? { leverancier: rgLev, via: 'regel voor afzender ' + rg.patroon } : herkenLeverancier(v, bericht, ctx);
    const lev = hl.leverancier;
    besluiten.push(besluit('leverancier', 'leverancier', lev ? lev.id : null, lev ? 'leverancier' : 'regel', lev ? 'herkend via ' + hl.via : 'onbekende leverancier'));
    if (v.iban == null) { v.iban = kiesBetaalIban(v, lev, ctx); if (v.iban) besluiten.push(besluit('velden', 'iban', v.iban, 'regel', g.ubl ? 'uit PDF (ontbrak in UBL)' : 'uit PDF-tekst')); }
    // I1: het model-IBAN alleen als de regex niets vond; het gaat door de IBAN-poort zoals elk IBAN (nieuw = nabellen).
    // wv1921: live alleen met lokale steun (een IBAN dat alleen Claude las komt niet in het voorstel)
    // wv3762: ook bij een patiëntkenmerk (geen rem vóór het model; de lokale steun blijft de eis)
    if (v.iban == null && v.model_iban && mk && mk.live && !lokaleSteun('iban', v.model_iban, steunTekst)) redenen.push('Claude las een IBAN dat niet in de lokale tekst staat: niet overgenomen, nakijken');
    else if (v.iban == null && v.model_iban) {
      v.iban = v.model_iban;
      const steun = lokaleSteun('iban', v.iban, steunTekst);
      if (!steun) modelZonder.push('iban');
      besluiten.push(besluit('velden', 'iban', v.iban, 'model', 'modelkandidaat (regex vond geen IBAN)' + (steun ? '' : ', niet in de lokale tekst gevonden')));
    }
    const basis = {
      document: hoofd.sha256, ubl_document: g.pdf && g.ubl ? g.ubl.sha256 : null,
      soort: v.soort, leverancier_id: lev ? lev.id : null, leverancier_naam: lev ? lev.naam : v.leverancier_naam, leverancier_kvk: lev ? lev.kvk || v.leverancier_kvk : v.leverancier_kvk,
      nummer: v.nummer, factuurdatum: v.factuurdatum, vervaldatum: v.vervaldatum, excl: v.excl, btw: v.btw, incl: v.incl, valuta: v.valuta,
      iban: v.iban, ibans_betaal: v.ibans_betaal, kenmerk: v.kenmerk, patientkenmerk: pk.kenmerk, patientkenmerk_soorten: pk.soorten, scan, alleen_eigenaar: pk.kenmerk,
    };
    const di = stapDubbelInhoud(basis, ctx);
    besluiten.push(...di.besluiten);
    const se = stapEntiteit(v, scan ? '' : tekst, ctx, { leverancier: lev, model_kandidaat: mk, patientkenmerk: pk.kenmerk, steun_tekst: steunTekst, regel: rgLev ? rg : null });
    besluiten.push(...se.besluiten);
    let status = 'te_beoordelen';
    const ontvangst = !!(g.pdf && !g.ubl && ontvangstbewijsNaastFactuur(g.pdf.naam, alleNamen));
    if (ontvangst) {
      status = 'geen_factuur';
      const b = besluit('geen_factuur', 'is_factuur', 0, 'regel', 'ontvangstbewijs (Receipt) naast de Invoice in dezelfde mail; de Invoice is de factuur');
      besluiten.push(b); redenen.unshift('Geen factuur: ' + b.toelichting);
    }
    if (di.dubbel && !ontvangst) { status = 'dubbel'; redenen.unshift('Zelfde leverancier, nummer en bedrag als een bestaande factuur'); signalen.push({ soort: 'dubbele_factuur', factuur_document: hoofd.sha256, van: di.van }); }
    if (status === 'te_beoordelen' && !scan && !g.ubl) {
      const gf = stapGeenFactuur(tekst, bericht, Object.assign({}, ctx, { leverancier: lev }));
      besluiten.push(...gf.besluiten);
      if (gf.geen) { status = 'geen_factuur'; redenen.unshift('Geen factuur: ' + gf.besluiten[0].toelichting); }
    }
    // wv3660: uitgaande factuur van een eigen entiteit (ook een scan met lokale OCR) → Geen factuur, niet in Beoordelen
    if (status === 'te_beoordelen' && g.pdf && !g.ubl) {
      const ug = stapUitgaand(scan ? g.pdf.ocr_tekst : g.pdf.tekst, g.pdf.velden || g.pdf.velden_ocr, bericht, ctx);
      besluiten.push(...ug.besluiten);
      if (ug.uitgaand) {
        status = 'geen_factuur'; redenen.unshift('Geen factuur: ' + ug.besluiten[0].toelichting); if (!se.entiteit) se.entiteit = ug.entiteit;
        basis.alleen_eigenaar = true;   // review ZOU 5: een uitgaande nota van een praktijk is vrijwel altijd aan een patiënt
      }
    }
    // wv2969: herinnering/aanmaning/offerte zichtbaar in Beoordelen (de factuur blijft daar; Bevestigen naar Exact weigert met deze reden)
    if (status === 'te_beoordelen' && g.pdf) {
      const ss = stapSoortStuk([g.pdf.tekst, g.pdf.ocr_tekst].filter(Boolean).join('\n'), bericht, g.pdf.naam);
      besluiten.push(...ss.besluiten);
      if (ss.soort) redenen.unshift(ss.reden);
    }
    if (!g.pdf) redenen.push('Alleen een UBL-bestand (XML), geen PDF: Exact neemt alleen een PDF aan; vraag de leverancier om de PDF');
    const sb = stapBetaalwijze(scan ? '' : tekst, v, ctx, { leverancier: lev, regel: rgLev ? rg : null });
    besluiten.push(...sb.besluiten);
    // wv2143: model_zonder_steun vóór valideer (een bedrag dat alleen Claude las maakt de € 2.500-waarschuwing nooit stil)
    const f = Object.assign(basis, { entiteit: se.entiteit, betaalwijze: sb.betaalwijze, status, model_zonder_steun: modelZonder });
    const va = valideer(f, ctx, { leverancier: lev });
    const ip = ibanPoort(f, lev, ctx);
    f.intern = va.intern; f.iban_nieuw = ip.iban_nieuw; f.ibans_onbekend = ip.onbekend; f.controles = va.controles;
    f.model_zonder_steun = modelZonder;
    if (modelZonder.length) redenen.push('Alleen door Claude gelezen, niet in de lokale tekst: ' + modelZonder.join(', ') + ' — eerst nakijken');
    besluiten.push(besluit('validatie', 'iban_nieuw', ip.iban_nieuw ? 1 : 0, 'regel', ip.reden));
    for (const c of va.controles) besluiten.push(besluit('validatie', c.naam, c.ok ? 1 : 0, 'regel', c.reden));
    if (ip.iban_nieuw) redenen.push(ip.reden);
    if (va.intern) redenen.push('Interne factuur: betaling aan ' + entNaam(ctx, va.intern));
    redenen.push(...se.redenen);
    if (sb.betaalwijze !== 'onbekend') redenen.push('Betaalwijze ' + sb.betaalwijze + ' (' + sb.reden + ')');
    for (const c of va.controles) if (!c.ok) redenen.push(c.reden);
    // Stap 9: in v1 komt elke factuur in Beoordelen; niets gaat vanzelf door.
    f.redenen = redenen;
    f.geslaagd = va.controles.filter((c) => c.ok).map((c) => c.naam);
    f.besluiten = besluiten;
    f.bevestigen = magBevestigen(f, { leverancier: lev, ctx });
    facturen.push(f);
    for (const d of [g.pdf, g.ubl].filter(Boolean)) docUit.push({ sha256: d.sha256, uitkomst: status, factuur: hoofd.sha256, rol: d === hoofd ? 'document' : 'ubl_document' });
  }
  return { documenten: docUit, facturen, signalen };
}

// ───────────────────────────── leren uit een bevestiging ─────────────────────────────

// Wijzigt een mens bij Bevestigen de entiteit of betaalwijze, dan wordt dat de nieuwe standaard van de leverancier. Heeft de
// leverancier nog geen standaard, dan legt de eerste bevestiging hem vast.
function leerUitBevestiging(voorstel, bevestigd, leverancier) {
  const wijzigingen = [], besluiten = [];
  if (!leverancier) return { wijzigingen, besluiten, melding: null };
  for (const [veld, std] of [['entiteit', 'standaard_entiteit'], ['betaalwijze', 'standaard_betaalwijze']]) {
    const nieuw = bevestigd[veld];
    if (nieuw == null || (veld === 'betaalwijze' && nieuw === 'onbekend')) continue;
    const gewijzigd = voorstel[veld] !== nieuw;
    if (gewijzigd || leverancier[std] == null) {
      if (leverancier[std] === nieuw) continue;
      wijzigingen.push({ veld: std, van: leverancier[std] == null ? null : leverancier[std], naar: nieuw, reden: gewijzigd ? 'aangepast bij bevestigen' : 'eerste bevestiging' });
      besluiten.push(besluit('leren', std, nieuw, 'mens', gewijzigd ? 'voorstel ' + (voorstel[veld] || '—') + ' aangepast naar ' + nieuw : 'eerste bevestiging'));
    }
  }
  const aangepast = wijzigingen.some((w) => w.reden === 'aangepast bij bevestigen');
  return { wijzigingen, besluiten, melding: aangepast ? 'Aangepast — wordt onthouden voor ' + leverancier.naam : null };
}

// ───────────────────────────── status, betaalspoor, opdracht ─────────────────────────────

const STATUSSEN = ['te_beoordelen', 'geen_factuur', 'dubbel', 'in_wachtrij', 'prive_archief', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'verzending_mislukt', 'concept_verwijderd', 'met_de_hand'];
const GEBEURTENISSEN = ['aangeboden_factuur', 'aangeboden_geen_factuur', 'aangeboden_dubbel', 'bevestigen', 'geen_factuur', 'terugdraaien', 'koerier_haalt_op', 'gelukt', 'verzonden_gezien', 'mislukt_definitief', 'geweigerd', 'opnieuw_proberen', 'terug_naar_beoordelen', 'toch_factuur', 'concept_verdwenen', 'met_de_hand_gezien'];
// [van, gebeurtenis, naar, voorwaarde(ctx) → null of reden van weigering]. van null = nieuw document.
const STATUS_OVERGANGEN = [
  [null, 'aangeboden_factuur', 'te_beoordelen'],
  [null, 'aangeboden_geen_factuur', 'geen_factuur'],
  [null, 'aangeboden_dubbel', 'dubbel'],
  ['te_beoordelen', 'bevestigen', 'in_wachtrij', (c) => (c.entiteit === 'prive' ? 'privé gaat naar het privé-archief' : bevestigFout(c))],
  ['te_beoordelen', 'bevestigen', 'prive_archief', (c) => (c.entiteit !== 'prive' ? 'alleen privé' : bevestigFout(c))],
  ['te_beoordelen', 'geen_factuur', 'geen_factuur'],
  ['in_wachtrij', 'terugdraaien', 'te_beoordelen', (c) => (c.opdracht_status === 'wacht' ? null : 'opdracht is al opgehaald')],
  ['prive_archief', 'terugdraaien', 'te_beoordelen'],
  ['in_wachtrij', 'koerier_haalt_op', 'wordt_verstuurd'],
  ['wordt_verstuurd', 'gelukt', 'verstuurd', (c) => (c.modus === 'versturen' ? null : 'modus is niet versturen')],
  ['wordt_verstuurd', 'gelukt', 'concept_klaar', (c) => (c.modus === 'concept' ? null : 'modus is niet concept')],
  ['concept_klaar', 'verzonden_gezien', 'verstuurd'],
  // wv3074 (David 14-11-2026 19:37: "Soms komt er iets foutief terecht. Bijvoorbeeld een dubbele factuur, of iets wat ik zelf al eens had
  // doorgestuurd. Dan delete ik het concept bewust"): het Gmail-concept staat niet meer in Concepten en niet in Verzonden → concept_verwijderd
  // (stil, geen signaal; de factuur blijft in de databank). Duikt het token later toch in Verzonden op: alsnog verstuurd.
  ['concept_klaar', 'concept_verdwenen', 'concept_verwijderd'],
  ['concept_verwijderd', 'verzonden_gezien', 'verstuurd'],
  ['wordt_verstuurd', 'mislukt_definitief', 'verzending_mislukt'],
  ['wordt_verstuurd', 'geweigerd', 'verzending_mislukt'],
  ['verzending_mislukt', 'opnieuw_proberen', 'in_wachtrij', (c) => (c.entiteit === 'prive' ? 'privé gaat nooit naar de boekhouder' : null)],
  ['verzending_mislukt', 'terug_naar_beoordelen', 'te_beoordelen'],
  ['geen_factuur', 'toch_factuur', 'te_beoordelen'],
  ['dubbel', 'toch_factuur', 'te_beoordelen'],
  // wv4490 (Facturen na F5: "alles wat David met de hand aan de boekhoudadressen stuurde, staat ook in de App"): David stuurde dit stuk zelf
  // naar het Exact-inkoopadres van een entiteit (zijn eigen verzonden mail, gelezen door de koerier) → met_de_hand. Eindstatus: geen
  // Bevestigen meer (dat zou hem een tweede keer naar de boekhouder sturen), geen betaalspoor; de factuur blijft in de databank.
  ['te_beoordelen', 'met_de_hand_gezien', 'met_de_hand'],
  // review wv4490 MOET 1: al bevestigd maar de opdracht wacht nog (bedenktijd) → de opdracht vervalt, de factuur wordt met_de_hand (het
  // betaalspoor en een betaalverzoek aan Cynthia lopen door; met_de_hand telt daarom mee in ONDERWEG van facturen.js)
  ['in_wachtrij', 'met_de_hand_gezien', 'met_de_hand', (c) => (c.opdracht_status === 'wacht' ? null : 'opdracht is al opgehaald')],
];
function bevestigFout(c) { return bevestigBlokkades(c, c.poort || null)[0] || null; }
// Eén overgang; geeft { ok, naar } of { ok:false, fout, reden }. Elke combinatie die niet in de tabel staat wordt geweigerd.
function statusOvergang(van, gebeurtenis, ctx) {
  ctx = ctx || {};
  if (van !== null && !STATUSSEN.includes(van)) return { ok: false, fout: 'onbekende_status', reden: String(van) };
  if (!GEBEURTENISSEN.includes(gebeurtenis)) return { ok: false, fout: 'onbekende_gebeurtenis', reden: String(gebeurtenis) };
  const kandidaten = STATUS_OVERGANGEN.filter((o) => o[0] === van && o[1] === gebeurtenis);
  if (!kandidaten.length) return { ok: false, fout: 'ongeldige_overgang', reden: (van || '—') + ' → ' + gebeurtenis };
  const redenen = [];
  for (const o of kandidaten) {
    const r = o[3] ? o[3](ctx) : null;
    if (!r) return { ok: true, naar: o[2] };
    redenen.push(r);
  }
  return { ok: false, fout: 'voorwaarde', reden: redenen.join('; ') };
}

const BETAALSPOREN = ['te_betalen', 'ingevoerd', 'incasso_verwacht', 'betaald_vooraf', 'betaald_gezien'];
const BETAALSPOOR_BEGIN = { zelf: 'te_betalen', incasso: 'incasso_verwacht', betaald: 'betaald_vooraf' };
const BETAALSPOOR_OVERGANGEN = [
  ['te_betalen', 'ingevoerd_in_bank', 'ingevoerd'],
  ['ingevoerd', 'ongedaan', 'te_betalen'],
  ['ingevoerd', 'bankmatch', 'betaald_gezien'],
  ['te_betalen', 'bankmatch', 'betaald_gezien'],          // "Is al betaald (koppelen)" bij signaal te betalen, niet betaald
  ['incasso_verwacht', 'bankmatch', 'betaald_gezien'],
  ['incasso_verwacht', 'toch_zelf_betalen', 'te_betalen'],
  ['betaald_vooraf', 'bankmatch', 'betaald_gezien'],
  // wv1415: de bank boekte een betaling uit een SEPA-batch terug (bijschrijving met de factuur-id als kenmerk): weer te betalen. Uit
  // ingevoerd als de afschrijving zelf nog niet gezien is. "Leverancier incasseert" (knop bij dat signaal): wachten op de incasso.
  ['betaald_gezien', 'teruggeboekt', 'te_betalen'],
  ['ingevoerd', 'teruggeboekt', 'te_betalen'],
  ['te_betalen', 'toch_incasso', 'incasso_verwacht'],
];
// Een creditnota vraagt nooit een betaalhandeling (wv855, overdracht F3 #1; Fable F4 #7): ongeacht de betaalwijze `betaald_vooraf`
// ("niets te betalen"); een terugboeking of verrekening in de bank zet hem via bankmatch op betaald_gezien. Een eigen spoor `geen` zou een
// herbouw van de factuurtabel vragen (CHECK); dit spoor geeft geen signaal (te betalen / incasso niet gezien) en staat niet op de betaallijst.
function isCreditnota(f) { return !!f && (f.soort === 'creditnota' || (Number.isSafeInteger(f.incl) && f.incl < 0)); }
function betaalspoorBegin(betaalwijze, f) {
  const b = BETAALSPOOR_BEGIN[betaalwijze];
  if (!b) throw new KernFout('betaalwijze_onbekend', 'Bevestigen kan niet met betaalwijze ' + betaalwijze);
  return isCreditnota(f) ? 'betaald_vooraf' : b;
}
function betaalspoorOvergang(van, gebeurtenis) {
  if (!BETAALSPOREN.includes(van)) return { ok: false, fout: 'onbekend_betaalspoor', reden: String(van) };
  const o = BETAALSPOOR_OVERGANGEN.find((x) => x[0] === van && x[1] === gebeurtenis);
  return o ? { ok: true, naar: o[2] } : { ok: false, fout: 'ongeldige_overgang', reden: van + ' → ' + gebeurtenis };
}

/*
 * wv3452 (Fable-review M3): het betaalspoor na het losmaken van de laatste betaling van een factuur (betaald_gezien → zoals het stond). De
 * bankcontrole schrijft bij bankmatch geen auditrij en laat ingevoerd_op/uitvoer_op staan, dus: stond hij in een batch (ingevoerd_op) → ingevoerd;
 * anders de laatste spoorwissel van een mens of de bank (toch incasso, toch zelf betalen, teruggeboekt; `wissel` = het na-spoor uit die auditrij);
 * anders het beginspoor van de betaalwijze (zelf → te_betalen, incasso → incasso_verwacht, betaald → betaald_vooraf; creditnota → betaald_vooraf).
 */
function betaalspoorNaOntkoppel(f, wissel) {
  if (!f) throw new KernFout('factuur', 'betaalspoorNaOntkoppel vraagt een factuur');
  if (f.ingevoerd_op) return 'ingevoerd';
  if (wissel && wissel !== 'betaald_gezien' && BETAALSPOREN.includes(wissel)) return wissel;
  try { return betaalspoorBegin(f.betaalwijze, f); } catch (e) { return 'te_betalen'; }
}

const OPDRACHT_STATUSSEN = ['wacht', 'opgehaald', 'gelukt', 'mislukt', 'geweigerd', 'teruggedraaid'];
const OPGEHAALD_TIMEOUT_MS = 30 * 60 * 1000, MAX_POGINGEN = 3;
// wv4162 (C17, facturen-kern M1): een mislukte poging is pas na 30 min weer te claimen, zodat een korte storing van de verzender niet alle
// drie de pogingen in één ronde opbrandt. Zonder leesbare bijgewerkt_op: niet claimen (veilige kant).
const MISLUKT_WACHT_MS = 30 * 60 * 1000;
function ms(iso) { const t = Date.parse(iso); if (!Number.isFinite(t)) throw new KernFout('tijd', 'ongeldige tijd'); return t; }
// Mag de koerier deze opdracht nu claimen? { claim, poging } — puur, `nu` in ms van de beller.
function claimbaar(op, nu) {
  if (!Number.isFinite(nu)) throw new KernFout('nu', 'claimbaar vraagt nu (ms)');
  const p = op.poging || 0;
  if (op.status === 'wacht') return ms(op.verstuur_na) <= nu ? { claim: true, poging: p + 1 } : { claim: false, reden: 'verstuur_na nog niet bereikt' };
  if (op.status === 'opgehaald') {
    if (nu - ms(op.opgehaald_op) <= OPGEHAALD_TIMEOUT_MS) return { claim: false, reden: 'nog onderweg' };
    return p < MAX_POGINGEN ? { claim: true, poging: p + 1 } : { claim: false, definitief: true, vastgelopen: true, reden: 'drie pogingen zonder resultaat' };
  }
  if (op.status === 'mislukt') {
    if (p >= MAX_POGINGEN) return { claim: false, definitief: true, reden: 'drie pogingen mislukt' };
    const t = Date.parse(op.bijgewerkt_op);
    if (!Number.isFinite(t) || nu - t < MISLUKT_WACHT_MS) return { claim: false, reden: 'wacht na een mislukte poging' };
    return { claim: true, poging: p + 1 };
  }
  return { claim: false, reden: 'status ' + op.status };
}
// Opdrachtovergang; een tweede 'gelukt' verandert niets (idempotent).
function opdrachtOvergang(op, gebeurtenis, nu) {
  const s = op.status;
  if (!OPDRACHT_STATUSSEN.includes(s)) return { ok: false, fout: 'onbekende_status' };
  if (gebeurtenis === 'terugdraaien') return s === 'wacht' ? { ok: true, naar: 'teruggedraaid', factuur: 'terugdraaien' } : { ok: false, fout: 'ongeldige_overgang', reden: 'terugdraaien kan alleen zolang de opdracht wacht' };
  if (gebeurtenis === 'claim') {
    const c = claimbaar(op, nu);
    // Drie keer opgehaald zonder resultaat: definitief mislukt, zodat de factuur naar verzending_mislukt gaat (diffreview wv797 #7).
    if (c.vastgelopen) return { ok: true, naar: 'mislukt', definitief: true, factuur: 'mislukt_definitief', reden: c.reden };
    if (!c.claim) return { ok: false, fout: c.definitief ? 'max_pogingen' : 'niet_claimbaar', reden: c.reden, definitief: !!c.definitief };
    return { ok: true, naar: 'opgehaald', poging: c.poging, opgehaald_op: new Date(nu).toISOString(), factuur: s === 'wacht' ? 'koerier_haalt_op' : null };
  }
  if (gebeurtenis === 'gelukt') {
    if (s === 'gelukt') return { ok: true, naar: 'gelukt', gewijzigd: false };
    return s === 'opgehaald' ? { ok: true, naar: 'gelukt', gewijzigd: true, factuur: 'gelukt' } : { ok: false, fout: 'ongeldige_overgang', reden: s + ' → gelukt' };
  }
  if (gebeurtenis === 'mislukt') {
    if (s !== 'opgehaald') return { ok: false, fout: 'ongeldige_overgang', reden: s + ' → mislukt' };
    const def = (op.poging || 0) >= MAX_POGINGEN;
    return { ok: true, naar: 'mislukt', definitief: def, factuur: def ? 'mislukt_definitief' : null };
  }
  if (gebeurtenis === 'geweigerd') return s === 'opgehaald' ? { ok: true, naar: 'geweigerd', definitief: true, factuur: 'geweigerd' } : { ok: false, fout: 'ongeldige_overgang', reden: s + ' → geweigerd' };
  return { ok: false, fout: 'onbekende_gebeurtenis' };
}

// verstuur_na: het volgende hele uur (standaard) of dagelijks op een vast uur in Nederlandse tijd. Puur: `nu` in ms.
// wv3911 (besluitenpagina nr 45 = C35, David Ja 22-11 18:20): altijd minstens BEDENKTIJD_MS na Bevestigen, zodat terugdraaien kan zolang de
// opdracht wacht: 13:20 → 14:00, 13:59 → 15:00 (was 14:00); bij dagelijks 17:00 en bevestigd 16:45 → morgen 17:00.
const BEDENKTIJD_MS = 30 * 60 * 1000;
function amsterdamOffsetMs(t) {
  const d = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
  const g = (k) => Number(d.find((x) => x.type === k).value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(t / 1000) * 1000;
}
function verstuurNa(nu, instelling) {
  if (!Number.isFinite(nu)) throw new KernFout('nu', 'verstuurNa vraagt nu (ms)');
  const ins = instelling || { soort: 'uur' };
  const vroegst = nu + BEDENKTIJD_MS;
  if (ins.soort === 'uur') return new Date(Math.ceil(vroegst / 3600000) * 3600000).toISOString();
  if (ins.soort === 'dagelijks') {
    const uur = Number(ins.uur);
    if (!(Number.isInteger(uur) && uur >= 0 && uur <= 23)) throw new KernFout('instelling', 'uur 0–23');
    const lok = new Date(nu + amsterdamOffsetMs(nu));
    for (let dag = 0; dag < 3; dag++) {
      const naief = Date.UTC(lok.getUTCFullYear(), lok.getUTCMonth(), lok.getUTCDate() + dag, uur);
      let t = naief - amsterdamOffsetMs(naief - 3600000);
      t = naief - amsterdamOffsetMs(t);
      if (t >= vroegst) return new Date(t).toISOString();
    }
  }
  throw new KernFout('instelling', 'onbekende verzendinstelling');
}

// ───────────────────────────── vingerafdruk (contracten/koerier-api.md) ─────────────────────────────

function isSha(s) { return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s); }
// Canonieke vorm: JSON zonder spaties, sleutels exact in deze volgorde, getallen geheel, niet-ASCII niet ge-escaped (JSON.stringify doet dat
// al zo). bijlagen = lijst sha256's in de volgorde van het veld `bijlagen` (objecten met .sha256 of kale strings).
function vingerafdrukCanoniek(op) {
  if (!op || typeof op.id !== 'string' || !op.id) throw new KernFout('vingerafdruk', 'id ontbreekt');
  if (op.soort !== 'boekhouder_factuur' && op.soort !== 'boekhouder_afschrift') throw new KernFout('vingerafdruk', 'onbekende soort');
  if (typeof op.doeladres !== 'string' || !op.doeladres) throw new KernFout('vingerafdruk', 'doeladres ontbreekt');
  const r = op.regel || {};
  let regel;
  if (op.soort === 'boekhouder_factuur') {
    if (!Number.isSafeInteger(r.bedrag_centen)) throw new KernFout('vingerafdruk', 'bedrag_centen moet een geheel getal zijn');
    regel = { factuur_id: String(r.factuur_id), entiteit: String(r.entiteit), bedrag_centen: r.bedrag_centen, doeladres: String(r.doeladres) };
  } else regel = { afschrift_id: String(r.afschrift_id), entiteit: String(r.entiteit), periode: String(r.periode), doeladres: String(r.doeladres) };
  for (const k of Object.keys(regel)) if (regel[k] === 'undefined' || regel[k] === 'null' || regel[k] === '') throw new KernFout('vingerafdruk', 'regel.' + k + ' ontbreekt');
  if (regel.entiteit === 'prive') throw new KernFout('prive', 'privé gaat nooit naar de boekhouder');
  const bijlagen = (op.bijlagen || []).map((b) => (typeof b === 'string' ? b : b && b.sha256));
  if (!bijlagen.length || !bijlagen.every(isSha)) throw new KernFout('vingerafdruk', 'bijlagen moeten sha256 (64 hex, kleine letters) zijn');
  return JSON.stringify({ id: op.id, soort: op.soort, doeladres: op.doeladres, regel, bijlagen });
}
function vingerafdruk(op) { return crypto.createHash('sha256').update(vingerafdrukCanoniek(op), 'utf8').digest('hex'); }

// Opdracht voor de koerier bij Bevestigen. Privé of een entiteit zonder boekhoud_doel → weigeren (de database dwingt het in F1c ook af).
// Het doeladres komt uit de entiteitentabel, nooit uit factuur- of mailtekst.
function maakOpdracht(f, entiteit, o) {
  if (!f || !entiteit) throw new KernFout('opdracht', 'factuur en entiteit nodig');
  if (f.entiteit === 'prive' || entiteit.sleutel === 'prive') throw new KernFout('prive', 'privé gaat nooit naar de boekhouder');
  if (f.entiteit !== entiteit.sleutel) throw new KernFout('opdracht_entiteit', 'entiteit van de opdracht wijkt af van de factuur');
  if (!entiteit.boekhoud_doel) throw new KernFout('geen_doel', 'entiteit heeft geen boekhoudadres');
  if (!/^[0-9a-f]{16}$/.test(String(o.id || '')) || !/^[0-9a-f]{16}$/.test(String(f.id || ''))) throw new KernFout('id', 'id is 16 hex kleine letters');
  const blok = bevestigBlokkades(f, o.poort || null);
  if (blok.length) throw new KernFout('niet_bevestigbaar', blok.join('; '));
  const shas = (o.bijlagen || []).map((b) => (typeof b === 'string' ? b : b && b.sha256));
  if (f.document && !shas.includes(f.document)) throw new KernFout('bijlagen', 'het stuk van de factuur zit niet in de bijlagen');
  if (f.ubl_document && !shas.includes(f.ubl_document)) throw new KernFout('bijlagen', 'de UBL van de factuur zit niet in de bijlagen');
  const op = {
    id: o.id, soort: 'boekhouder_factuur', entiteit: entiteit.sleutel, doeladres: entiteit.boekhoud_doel,
    regel: { factuur_id: f.id, entiteit: entiteit.sleutel, bedrag_centen: f.incl, doeladres: entiteit.boekhoud_doel },
    bijlagen: o.bijlagen, verstuur_na: o.verstuur_na, idempotentiesleutel: f.id + ':' + o.id, status: 'wacht', poging: 0,
  };
  op.vingerafdruk = vingerafdruk(op);
  return op;
}

// ───────────────────────────── rollen ─────────────────────────────

// eigenaar ziet alles; praktijkmanager (F6) alleen facturen met een entiteit anders dan Privé en zonder patiëntkenmerk. Onbekende rol ziet niets.
function zichtbaarVoor(rol, f) {
  if (rol === 'eigenaar') return true;
  if (rol === 'praktijkmanager') return !!f.entiteit && f.entiteit !== 'prive' && !f.patientkenmerk && !f.alleen_eigenaar;   // zonder entiteit: kan Privé zijn
  return false;
}

// ───────────────────────────── betaalverzoek naar Cynthia (nogbetalen@, wv3369) ─────────────────────────────

/*
 * wv3369 (David 19-11-2026 12:17: "twijfelgevallen doorzetten, waarbij je de twijfel er in meldt, bijvoorbeeld: 'LET OP - is misschien via
 * incasso'"; ontwerp Facturen naar Cynthia § 1.4 en § 9). Pure functie: uit de feiten die facturen.js op de rij in de database vaststelt
 * (x) de LET OP-regels, belangrijkste eerst, zonder bedragen, namen of patiëntgegevens. Twijfel houdt niets tegen; Cynthia beslist.
 * x = { zonder_bijlage, iban_zwak: { sinds } | null, nagebeld_op, incasso, waarschuwingen: [eerder_in_batch|zegt_betaald|mogelijk_betaald|
 * kenmerk_fout], dubbel, drempel, valuta, scan, signalen: [soort], toch: 'incasso'|'teruggeboekt'|null, eerder_cynthia: { op, zeker } | null } → [tekst]
 * (toch en eerder_cynthia sinds wv3372; onbekende waarschuwingen zoals bij_cynthia tellen niet mee)
 */
const LET_OP_MAX = 3;
const LET_OP_SIGNAAL = {
  geen_factuur: 'bank zag een betaling zonder factuur bij deze leverancier', dubbele_factuur: 'lijkt op een eerdere factuur (mogelijk dubbel)',
  incasso_niet_gezien: 'een verwachte incasso van deze leverancier is niet gezien', te_betalen_niet_betaald: 'een eerdere factuur staat nog open',
  ingevoerd_niet_gezien: 'een eerdere betaling is niet op de bank gezien', onbekend_iban: 'de bank zag een onbekend rekeningnummer bij deze leverancier',
  mogelijk_dubbel_geupload: 'mogelijk twee keer binnengekomen', teruggeboekt: 'een eerdere betaling is teruggeboekt', afwijkend_bedrag: 'een betaling week af van het factuurbedrag',
  verzending_mislukt: 'doorsturen naar de boekhouder lukte niet',
};
function dagMaand(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + '-' + Number(m[2]) : null; }
function letOp(x) {
  x = x || {};
  const w = new Set(Array.isArray(x.waarschuwingen) ? x.waarschuwingen : []);
  const r = [];
  if (x.zonder_bijlage) r.push('factuur niet bijgevoegd (mogelijk patiëntgegevens); vraag David om de factuur');
  if (x.iban_zwak) r.push('rekeningnummer pas sinds ' + (dagMaand(x.iban_zwak.sinds) || 'kort') + ' bekend, niet nagebeld');
  if (x.nagebeld_op) r.push('nieuw rekeningnummer, door David nagebeld op ' + (dagMaand(x.nagebeld_op) || 'onbekende datum'));
  // wv3372 (fase 2): David koos na een verwachte incasso "toch zelf betalen", of de bank boekte een eerdere betaling terug
  if (x.toch === 'incasso') r.push('stond eerst op incasso; David koos toch zelf betalen (kijk of hij niet al is geïncasseerd)');
  if (x.toch === 'teruggeboekt') r.push('een eerdere betaling van deze factuur is door de bank teruggeboekt; kijk het rekeningnummer na');
  if (x.eerder_cynthia) r.push((x.eerder_cynthia.zeker ? 'ging al eerder naar Cynthia' : 'ging misschien al eerder naar Cynthia') + (dagMaand(x.eerder_cynthia.op) ? ' (' + dagMaand(x.eerder_cynthia.op) + ')' : ''));
  if (x.incasso && x.toch !== 'incasso') r.push('is misschien via incasso');
  if (w.has('zegt_betaald')) r.push('factuur zegt al betaald, niet gezien op de bank');
  if (w.has('mogelijk_betaald')) r.push('er staat al een afschrijving met dit bedrag naar dit rekeningnummer');
  if (w.has('eerder_in_batch')) r.push('zat eerder in een betaalbatch');
  if (x.dubbel) r.push('lijkt op een eerdere factuur (mogelijk dubbel)');
  if (x.drempel) r.push('bedrag hoger dan gebruikelijk');
  if (x.valuta && x.valuta !== 'EUR') r.push('bedrag in ' + String(x.valuta).replace(/[^A-Z]/g, '').slice(0, 3) + ', geen euro');
  if (x.scan) r.push('gelezen van een scan; vergelijk bedrag en rekeningnummer met de factuur');
  if (w.has('kenmerk_fout')) r.push('betalingskenmerk klopt niet volgens de controle');
  for (const s of [...new Set(Array.isArray(x.signalen) ? x.signalen : [])]) if (LET_OP_SIGNAAL[s]) r.push(LET_OP_SIGNAAL[s]);
  return r;
}
/*
 * De mail zelf (ontwerp § 2): geen aanhef, geen groet. m = { id, entiteit, leverancier, centen, valuta, iban, omschrijving, vervaldatum,
 * van_rekening, let_op: [tekst], zonder_bijlage, proef } → { onderwerp, bericht, ref }. Onderwerp "NOG BETALEN - <entiteit> - <leverancier>
 * <bedrag>[ - uiterlijk d-m][ - LET OP]" (≤ 200, LET OP achteraan zodat het begin sorteerbaar blijft); hooguit 3 LET OP-regels in de tekst.
 * zonder_bijlage (kenmerk van patiëntgegevens, grondwet 3): geen omschrijving, alleen een factuurnummer zonder spaties.
 */
function eenRegel(t, max) { return String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
function bedragNl(centen, valuta) {
  if (!Number.isSafeInteger(centen)) return '(bedrag onbekend)';
  const n = Math.abs(centen), eu = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(n % 100).padStart(2, '0');
  return (centen < 0 ? '-' : '') + (!valuta || valuta === 'EUR' ? '€ ' : String(valuta).slice(0, 3) + ' ') + eu;
}
function ibanGroepen(iban) { return (ibanNorm(iban) || '').replace(/(.{4})(?=.)/g, '$1 '); }
function nogBetalenMail(m) {
  m = m || {};
  if (!/^[0-9a-f]{16}$/.test(String(m.id || ''))) throw new KernFout('nogbetalen', 'factuur-id ongeldig');
  const ref = 'NB' + m.id;
  const ent = eenRegel(m.entiteit, 40) || 'onbekend', bedrag = bedragNl(m.centen, m.valuta);
  const uiterlijk = isIsoDatum(m.vervaldatum) ? dagMaand(m.vervaldatum) : null;
  const lo = Array.isArray(m.let_op) ? m.let_op.map((t) => eenRegel(t, 160)).filter(Boolean) : [];
  const kop = (m.proef ? 'PROEF - ' : '') + 'NOG BETALEN - ' + ent + ' - ';
  const staart = ' ' + bedrag + (uiterlijk ? ' - uiterlijk ' + uiterlijk : '') + (lo.length ? ' - LET OP' : '');
  const lev = eenRegel(m.leverancier, Math.max(10, 200 - kop.length - staart.length)) || 'onbekende leverancier';
  const onderwerp = (kop + lev + staart).slice(0, 200);
  const regels = [];
  for (const t of lo.slice(0, LET_OP_MAX)) regels.push('LET OP - ' + t);
  if (lo.length > LET_OP_MAX) regels.push('(en nog ' + (lo.length - LET_OP_MAX) + (lo.length - LET_OP_MAX === 1 ? ' punt' : ' punten') + '; vraag David)');
  if (regels.length) regels.push('');
  regels.push(eenRegel(m.leverancier, 120) || 'onbekende leverancier', bedrag);
  if (m.iban) regels.push(ibanGroepen(m.iban));
  const oms = m.zonder_bijlage ? (/^[A-Za-z0-9.\/_-]{1,40}$/.test(String(m.nummer || '')) ? 'factuur ' + m.nummer : '') : eenRegel(m.omschrijving, 140);
  if (oms) regels.push('Omschrijving: ' + oms);
  if (isIsoDatum(m.vervaldatum)) regels.push('Uiterlijk: ' + dagMaand(m.vervaldatum) + '-' + m.vervaldatum.slice(0, 4));
  regels.push('Van rekening: ' + ent + (/^\d{4}$/.test(String(m.van_rekening || '')) ? ' (eindigt op ' + m.van_rekening + ')' : ''));
  regels.push('', (m.zonder_bijlage ? 'Factuur niet bijgevoegd.' : 'Factuur in de bijlage.') + ' Kenmerk ' + ref);
  if (m.proef) regels.unshift('PROEF - verzonnen factuur, niet betalen.', '');
  return { onderwerp, bericht: regels.join('\n').slice(0, 2000), ref };
}
/*
 * wv3455 (fase 3, ontwerp § 4; registerrij nogbetalen-herinnering): één herinnering per entiteit per dag aan Cynthia, zonder aanhef of groet.
 * m = { id (16 hex, de mailrij), entiteit, bank_tot (dag t/m waar de bank van die entiteit bijgewerkt is), proef, facturen: [{ id, leverancier,
 * centen, valuta, vervaldatum, verzoek_dag }] } → { onderwerp, bericht, ref }. Onderwerp "NOG NIET BETAALD GEZIEN - <entiteit> - N facturen"
 * (≤ 200); getoond = het aantal facturen dat echt in de tekst staat (nhClaim bundelt er niet meer). Per factuur één regel: leverancier, bedrag, uiterlijk, dag van het betaalverzoek en het kenmerk van dat verzoek (NB + factuur-id), zodat
 * Cynthia de eerdere mail terugvindt. Geen IBAN, omschrijving of bijlage: alles staat al in het betaalverzoek.
 */
const HERINNERING_MAX_REGELS = 25;
function herinneringMail(m) {
  m = m || {};
  if (!/^[0-9a-f]{16}$/.test(String(m.id || ''))) throw new KernFout('nogbetalen', 'herinnering-id ongeldig');
  const lijst = Array.isArray(m.facturen) ? m.facturen : [];
  if (!lijst.length || lijst.some((f) => !/^[0-9a-f]{16}$/.test(String(f && f.id || '')))) throw new KernFout('nogbetalen', 'geen of ongeldige facturen');
  const ref = 'NH' + m.id;
  const ent = eenRegel(m.entiteit, 40) || 'onbekend';
  const n = lijst.length;
  const onderwerp = ((m.proef ? 'PROEF - ' : '') + 'NOG NIET BETAALD GEZIEN - ' + ent + ' - ' + n + (n === 1 ? ' factuur' : ' facturen')).slice(0, 200);
  const regels = [];
  if (m.proef) regels.push('PROEF - verzonnen facturen, niets doen.', '');
  regels.push('Nog niet betaald gezien op de bank:', '');
  const staart = ['', 'De bank van ' + ent + (isIsoDatum(m.bank_tot) ? ' is bijgewerkt t/m ' + dagMaand(m.bank_tot) + '-' + m.bank_tot.slice(0, 4) : ' is bijgewerkt') +
    '. Al betaald, bijvoorbeeld samen in één overboeking? Dan hoeft er niets te gebeuren.', '', 'Kenmerk ' + ref];
  // binnen 3000 tekens (de verzender weigert langer) en het kenmerk altijd heel: regels tot het budget op is, dan "en nog N"
  const budget = 3000 - staart.join('\n').length - 40;
  let lengte = regels.join('\n').length, getoond = 0;
  for (const f of lijst.slice(0, HERINNERING_MAX_REGELS)) {
    const uit = isIsoDatum(f.vervaldatum) ? ' - uiterlijk ' + dagMaand(f.vervaldatum) : '';
    const vz = isIsoDatum(f.verzoek_dag) ? ' - verzoek van ' + dagMaand(f.verzoek_dag) : '';
    const r = '- ' + (eenRegel(f.leverancier, 80) || 'onbekende leverancier') + ' ' + bedragNl(f.centen, f.valuta) + uit + vz + ' (kenmerk NB' + f.id + ')';
    if (lengte + 1 + r.length > budget) break;
    regels.push(r); lengte += 1 + r.length; getoond++;
  }
  if (n > getoond) regels.push('- en nog ' + (n - getoond) + '; vraag David');
  return { onderwerp, bericht: regels.concat(staart).join('\n'), ref, getoond };
}

module.exports = {
  ontvangstbewijsNaastFactuur,
  KernFout,
  // basis
  schoon, normNaam, normNummer, decimaalNaarCenten, bedragNaarCenten, bedragenIn, leesDatum, isIsoDatum, plusDagen, dagenTussen,
  ibanNorm, ibanMod97, ibansIn, bsnElfproef, mediaan,
  // lezers
  leesXml, leesUbl, leesPdfTekst,
  // besliskader per stap (§ 4.5)
  stapDubbelBestand, stapDubbelInhoud, factuurSleutel, stapSoort, groepeerBericht, stapPatientkenmerk, stapVelden, herkenLeverancier, compactNaam, naamVerwant, ibanNaamPast, VERZAMEL_RE,
  stapEntiteit, stapGeenFactuur, stapUitgaand, EIGEN_DOMEINEN, stapSoortStuk, stapBetaalwijze, regelVoorAfzender, adresVanAfzender, ZEGT_BETAALD, ZEGT_BETAALD_UBL, valideer, gebruikelijkBedrag, GEBRUIKELIJK_MIN_EERDER, ibanPoort, naamZelfde, ibanHistorieBekend, eerderBetaaldOnbekend, eerderTekst, magBevestigen, nagebeld, beslisBericht, besluit, BESLUIT_BRONNEN, lokaleSteun, bevestigBlokkades,
  // leren
  leerUitBevestiging,
  // overgangen (§ 4.4)
  STATUSSEN, GEBEURTENISSEN, STATUS_OVERGANGEN, statusOvergang, BETAALSPOREN, BETAALSPOOR_OVERGANGEN, betaalspoorBegin, betaalspoorOvergang, betaalspoorNaOntkoppel, isCreditnota,
  OPDRACHT_STATUSSEN, claimbaar, opdrachtOvergang, verstuurNa, BEDENKTIJD_MS, MAX_POGINGEN, OPGEHAALD_TIMEOUT_MS, MISLUKT_WACHT_MS,
  // opdracht + vingerafdruk
  vingerafdrukCanoniek, vingerafdruk, maakOpdracht,
  // rollen
  zichtbaarVoor,
  // betaalverzoek naar Cynthia (wv3369)
  letOp, nogBetalenMail, LET_OP_MAX,
  // herinnering aan Cynthia (wv3455)
  herinneringMail, HERINNERING_MAX_REGELS,
};
