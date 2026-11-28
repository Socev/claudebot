'use strict';
/*
 * facturen-bank.js — de bankkant van de Facturen-app (wv798, fase F1b, 22-10-2026). Bouwplan: vault 01_Ontwikkeling/Facturen-app -
 * bouwplan (App, 22-10-2026).md § 4.2 en § 7; ontwerp v2 (mk-scripts/facturen/overdracht-2210/bouwplan.md) § 4.6 (bankcontrole);
 * contracten/bank-formaten.md (formaten, normalisatie, entry_ref); oracle referentie/fv2-bankparser.js.
 *
 * WAAROM. De bankcontrole sluit de cirkel: wat is betaald zonder factuur, wat is twee keer betaald, welke incasso bleef uit. FV2 bouwde
 * die nooit (0 van 6.963 bankregels gekoppeld). De parsers moeten byte voor byte dezelfde entry_ref geven als FV2, anders stapelt een
 * upload van een periode die al binnen is (toets tegen de referentie in test/facturen-bank.sh).
 *
 * PUUR (zelfde CI-poort als facturen-kern.js): geen bestand-, netwerk- of procesmodule, geen klok. Bestanden komen als tekst of bytes
 * binnen, `vandaag` van de beller. Opslaan doet facturen-db.js (F1c), routes en de bankluis lezen facturen.js (F2).
 *
 * NIET ONDERHANDELBAAR (bouwplan § 1). Niets hier betaalt of mailt: een signaal geeft hooguit een tekst om te kopiëren. Regels van een
 * rekening met controle = 0 (Privé) gaan weg zonder dat er iets van overblijft behalve een aantal. Een onbekende rekening laat het hele
 * bestand weigeren (geen stil dekkingsgat), net als een formaat dat niet bij de rekening hoort. Een nieuw of afwijkend IBAN wordt nooit
 * vanzelf bekend: hooguit een signaal "betaald aan onbekend IBAN"; bekend maken gaat alleen via Nagebeld (kern). Weigerredenen noemen
 * regelnummer, veld en de laatste vier tekens van een rekening, nooit een bedrag, naam of omschrijving uit het bestand.
 */
const crypto = require('crypto');
const { leesMt940, parseAbnDesc, ibanFromAbnAccount, Mt940Fout, ABN_TYPES } = require('./mt940-lezer.js');
const { ibanNorm, normNaam, normNummer, dagenTussen, plusDagen, isIsoDatum, ibanNaamPast, VERZAMEL_RE, isCreditnota } = require('./facturen-kern.js');

class BankWeigering extends Error {
  constructor(code, uitleg) { super(uitleg || code); this.code = code; this.uitleg = uitleg || code; }
}
const MAX_BESTAND = 20 * 1024 * 1024;
const FORMATEN = ['ing_csv', 'abn_tab', 'abn_mt940', 'triodos_csv', 'bankluis'];
// wv1329: invoerformaten die geen eigen bank_formaat zijn. Het ABN-historiebestand is een overzetting van ABN-afschriften; de regels
// worden opgeslagen onder het formaat van de rekening, zonder schemawijziging. Alleen abn_tab: die neemt net als de historie de
// rentedatum als boekdatum (de MT940-lezer de boekdatum; review wv1329 #4), anders zou het afdekken op de dag niet kloppen.
const HISTORIE_FORMATEN = { abn_historie_csv: ['abn_tab'] };
// wv2387 (David 4-11-2026: zijn ABN-MT940 werd geweigerd omdat de rekening op TAB stond): ABN-TAB en ABN-MT940 zijn twee exports van
// dezelfde rekening. bank_formaat is de voorkeur, geen slot; regels die al onder de andere export binnen zijn, vangt facturen.js
// (kruisDekking) vóór het invoegen. MT940 op een TAB-rekening neemt de valutadatum als boekdatum (zoals TAB en de historie), anders
// verschuift een terugboeking weken (gemeten: een SEPA-terugboeking staat in TAB op de rentedatum van de oorspronkelijke incasso).
// Alleen in deze richting: een MT940-rekening (geen enkele sinds 4-11) krijgt geen TAB erbij, want TAB draagt de rentedatum en zou op zo'n
// rekening een terugboeking op een andere dag zetten dan de MT940-regels (review wv2387 MOET 1).
const FORMAAT_FAMILIE = { abn_tab: ['abn_tab', 'abn_mt940'] };
function formaatPast(bankFormaat, formaat) { return bankFormaat === formaat || (FORMAAT_FAMILIE[bankFormaat] || []).includes(formaat); }
function mt940Dag(r, bankFormaat) { return bankFormaat !== 'abn_mt940' && r.valutadatum ? r.valutadatum : r.boekdatum; }
const OMS_HASH = 500, OMS_OPSLAG = 200, TYPE_OPSLAG = 60;
// controle: 1 = zakelijk (inlezen), 0 = Privé (weggooien). Alles anders (NULL, leeg, onzin) is een onvolledige rekening: weigeren, nooit
// stil als Privé behandelen (diffreview wv798 #5).
function controleVan(rk) {
  const c = rk ? rk.controle : undefined;
  if (c === 1 || c === '1' || c === true) return 1;
  if (c === 0 || c === '0' || c === false) return 0;
  return null;
}
function eind4(iban) { const s = String(iban || ''); return '…' + s.slice(-4); }

// ───────────────────────────── entry_ref (exact zoals FV2) ─────────────────────────────

// Python-weergave van een waarde (referentie: pyStr). Bedragen zijn euro als getal: 100 → "100.0", -12.5 → "-12.5".
function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'number') {
    if (Object.is(v, -0)) return '-0.0';
    if (Number.isInteger(v)) return v.toFixed(1);
    return String(v);
  }
  return String(v);
}
function mkRef(delen) { return crypto.createHash('sha1').update(delen.map(pyStr).join('|'), 'utf8').digest('hex').slice(0, 20); }
// Rijen met { eigen_iban_ruw, boekdatum, bedrag, saldo_na, oms_hash, tegenpartij_iban } → entry_ref; duplicaten binnen één bestand -1, -2, …
function kenEntryRefsToe(rijen) {
  const gezien = new Map();
  for (const r of rijen) {
    const basis = mkRef([r.eigen_iban_ruw, r.boekdatum, r.bedrag, r.saldo_na, r.oms_hash, r.tegenpartij_iban]);
    const n = gezien.get(basis) || 0;
    gezien.set(basis, n + 1);
    r.entry_ref = basis + (n ? '-' + n : '');
  }
  return rijen;
}

// NL-notatie "1.234,56" / "-12,50" → euro als getal (referentie normAmount). Ongeldig → null.
function normBedrag(s) {
  const t = String(s == null ? '' : s);
  if (!/^\s*[+-]?[\d.]*\d(,\d*)?\s*$/.test(t)) return null;
  const v = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}
function centenVan(euro) { const c = Math.round(euro * 100); return Object.is(c, -0) ? 0 : c; }

// ───────────────────────────── tekst uit bytes, formaatherkenning ─────────────────────────────

function alsTekst(invoer) {
  if (typeof invoer === 'string') return invoer;
  if (invoer instanceof Uint8Array) {
    if (invoer.length > MAX_BESTAND) throw new BankWeigering('te_groot', 'het bestand is groter dan 20 MB');
    return new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(invoer);   // zoals FV2: UTF-8 met vervangteken
  }
  throw new BankWeigering('geen_bestand', 'geen bestandsinhoud');
}

// → 'ing_csv' | 'abn_tab' | 'abn_mt940' | 'triodos_csv' | 'abn_historie_csv' | 'camt053' | null. Alleen de vorm, nooit de rekening.
function herkenFormaat(invoer) {
  const t = alsTekst(invoer).replace(/^﻿/, '');
  const eerste = t.split('\n', 1)[0];
  if (eerste.replace(/\r$/, '') === ABN_HISTORIE_KOP.join(';')) return 'abn_historie_csv';
  if (ingTaalKop(eerste)) return 'ing_csv';
  if (/^\s*<\?xml|<BkToCstmrStmt\b/.test(t.slice(0, 2000))) return 'camt053';
  if (/^:20:/m.test(t) && /^:25:/m.test(t) && /^:6[02][FM]:/m.test(t)) return 'abn_mt940';
  if (TRIODOS_REGEL.test(t.split('\n').find((r) => r.trim()) || '')) return 'triodos_csv';
  const regel = t.split('\n').find((r) => r.trim());
  if (regel) {
    const p = regel.split('\t');
    if (p.length >= 8 && /^\d{9,10}$/.test(p[0].trim()) && /^\d{8}$/.test(p[2]) && /^\d{8}$/.test(p[5])) return 'abn_tab';
  }
  return null;
}

// ───────────────────────────── ING-CSV (puntkomma en oude komma-variant; Nederlands en Engels) ─────────────────────────────

// wv2387: de Engelstalige ING-export (gemeten 4-11-2026 op Davids twee exports): zelfde kolommen in dezelfde volgorde, andere namen,
// Debit/Credit in plaats van Af/Bij, en in de mededelingen Reference/Mandate ID/Creditor ID in plaats van Kenmerk/Machtiging ID/Incassant ID.
// Engels → Nederlands; de lezer werkt daarna met de Nederlandse namen. De mededelingentekst blijft letterlijk (hij zit in de entry_ref;
// bestaande Nederlandse sleutels veranderen niet). Dezelfde transactie uit een Nederlandse en een Engelse export vangt kruisDekking.
const ING_KOP_EN = { 'date': 'datum', 'name / description': 'naam / omschrijving', 'account': 'rekening', 'counterparty': 'tegenrekening', 'code': 'code',
  'debit/credit': 'af bij', 'amount (eur)': 'bedrag (eur)', 'transaction type': 'mutatiesoort', 'notifications': 'mededelingen',
  'resulting balance': 'saldo na mutatie', 'tag': 'tag' };
// Mutatiesoort Engels → Nederlands (alleen gemeten of eenduidige namen; een onbekende blijft Engels). Nodig omdat de validatie op de
// Nederlandse naam leest (Betaalautomaat/Geldautomaat = kaart).
const ING_SOORT_EN = { 'Transfer': 'Overschrijving', 'Online Banking': 'Online bankieren', 'Various': 'Diversen', 'SEPA direct debit': 'Incasso',
  'Payment terminal': 'Betaalautomaat', 'Cash machine': 'Geldautomaat', 'Deposit': 'Storting', 'Batch payment': 'Verzamelbetaling',
  'Telephone banking': 'Telefonisch bankieren', 'Interest': 'Rente' };
// 'nl' | 'en' | null uit de eerste regel (kop). Engels alleen met beide kenmerkende kolommen, zodat geen ander bestand "Date" claimt.
function ingTaalKop(eerste) {
  const e = String(eerste || '');
  if (e.indexOf('"Datum";') !== -1 || e.indexOf('"Datum",') !== -1) return 'nl';
  if ((e.indexOf('"Date";') !== -1 || e.indexOf('"Date",') !== -1) && e.indexOf('"Name / Description"') !== -1 && e.indexOf('"Debit/credit"') !== -1) return 'en';
  return null;
}
// Engels bedrag: ING schrijft NL-notatie ("12,50", ook in de Engelse export); een export met punt als decimaalteken ("12.50", "1,234.50")
// ook lezen. Strikt: twee decimalen of een geheel getal, anders null (bestand geweigerd met regelnummer, nooit een verkeerd bedrag).
function ingBedragEn(s) {
  const t = String(s == null ? '' : s).trim();
  if (/^[+-]/.test(t)) return null;   // het teken komt uit Debit/credit; een bedrag met teken zou dubbel draaien (review wv2387 KAN 1)
  if (/^[+-]?\d+$/.test(t) || /^[+-]?\d+,\d{2}$/.test(t) || /^[+-]?\d{1,3}(\.\d{3})+,\d{2}$/.test(t)) return normBedrag(t);
  if (/^[+-]?\d+\.\d{2}$/.test(t) || /^[+-]?\d{1,3}(,\d{3})+\.\d{2}$/.test(t)) { const v = Number(t.replace(/,/g, '')); return Number.isFinite(v) ? v : null; }
  return null;
}
// Taal van een opgeslagen ING-mededeling (voor kruisDekking): 'en' of 'nl' alleen als er labels van één taal in staan, anders null
// (dan wordt er niet over de taal heen gedekt: liever een signaal "mogelijk dubbel" dan een gemiste transactie).
const ING_LABELS = { en: /(?:^| )(?:Name|Description|Value date|Card no|Date\/time|Reference|Mandate ID|Creditor ID): /, nl: /(?:^| )(?:Naam|Omschrijving|Valutadatum|Kaartnr|Datum\/Tijd|Kenmerk|Machtiging ID|Incassant ID): / };
function ingTaalTekst(s) {
  const t = String(s || ''), en = ING_LABELS.en.test(t), nl = ING_LABELS.nl.test(t);
  return en && !nl ? 'en' : nl && !en ? 'nl' : null;
}
// Engels saldo in NL-notatie voor de saldocontrole (normBedrag); al NL of onleesbaar → ongewijzigd.
function ingSaldoEn(s) {
  const t = String(s == null ? '' : s).trim();
  if (!/^[+-]?\d+\.\d{2}$/.test(t) && !/^[+-]?\d{1,3}(,\d{3})+\.\d{2}$/.test(t)) return s;
  return t.replace(/,/g, '').replace('.', ',');
}

// CSV zoals de Python csv-module (referentie parseCsvRows), met het scheidingsteken als parameter.
function csvRijen(tekst, scheiding) {
  const rijen = [];
  let veld = '', rij = [], inQuotes = false, i = 0;
  const zetVeld = function () { rij.push(veld); veld = ''; };
  const zetRij = function () { zetVeld(); rijen.push(rij); rij = []; };
  while (i < tekst.length) {
    const ch = tekst[i];
    if (inQuotes) {
      if (ch === '"') {
        if (tekst[i + 1] === '"') { veld += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      veld += ch; i++; continue;
    }
    if (ch === '"' && veld === '') { inQuotes = true; i++; continue; }
    if (ch === scheiding) { zetVeld(); i++; continue; }
    if (ch === '\r') { if (tekst[i + 1] === '\n') i++; zetRij(); i++; continue; }
    if (ch === '\n') { zetRij(); i++; continue; }
    veld += ch; i++;
  }
  if (veld !== '' || rij.length > 0) zetRij();
  return rijen;
}

const ING_NODIG = ['datum', 'naam / omschrijving', 'rekening', 'tegenrekening', 'code', 'af bij', 'bedrag (eur)', 'mutatiesoort', 'mededelingen'];
function leesIng(tekst) {
  if (tekst.charCodeAt(0) === 0xfeff) tekst = tekst.slice(1);
  const eerste = tekst.split('\n', 1)[0];
  const taal = ingTaalKop(eerste) || 'nl';
  const scheiding = eerste.indexOf('"Datum";') !== -1 || eerste.indexOf('"Date";') !== -1 ? ';' : ',';
  const ruw = csvRijen(tekst, scheiding).filter((r) => r.length > 0 && !(r.length === 1 && r[0] === ''));
  if (!ruw.length) return [];
  // kop hoofdletterongevoelig (de oude export schrijft "MutatieSoort"); eerste voorkomen wint, zoals in de referentie het laatste
  // zou winnen bij een dubbele kolomnaam — die bestaat in geen ING-export, dus een dubbele kop weigeren we.
  const kop = ruw[0].map((k) => String(k).trim().toLowerCase()).map((k) => (taal === 'en' && Object.hasOwn(ING_KOP_EN, k) ? ING_KOP_EN[k] : k));
  if (new Set(kop).size !== kop.length) throw new BankWeigering('kop_ongeldig', 'ING-CSV: dubbele kolomnaam in de kop');
  const ontbreekt = ING_NODIG.filter((k) => !kop.includes(k));
  if (ontbreekt.length) throw new BankWeigering('kop_ongeldig', 'ING-CSV: kolom ontbreekt (' + ontbreekt.join(', ') + ')');
  const kol = (k) => kop.indexOf(k);
  const iSaldo = kol('saldo na mutatie');
  const uit = [];
  for (let ri = 1; ri < ruw.length; ri++) {
    const v = ruw[ri];
    const veld = (k) => { const i = kol(k); return i >= 0 && i < v.length ? v[i] : null; };
    const dat = veld('datum');
    if (!dat) continue;   // zoals de referentie: rij zonder datum overslaan
    if (!/^\d{8}$/.test(dat)) throw new BankWeigering('regel_ongeldig', 'ING-CSV regel ' + (ri + 1) + ': datum is geen JJJJMMDD');
    const boekdatum = dat.slice(0, 4) + '-' + dat.slice(4, 6) + '-' + dat.slice(6, 8);
    if (!isIsoDatum(boekdatum)) throw new BankWeigering('regel_ongeldig', 'ING-CSV regel ' + (ri + 1) + ': ongeldige datum');
    let bedrag = taal === 'en' ? ingBedragEn(veld('bedrag (eur)')) : normBedrag(veld('bedrag (eur)'));
    if (bedrag === null) throw new BankWeigering('regel_ongeldig', 'ING-CSV regel ' + (ri + 1) + ': ongeldig bedrag');
    const afBij = String(veld('af bij')).trim();
    const [af, bij] = taal === 'en' ? ['Debit', 'Credit'] : ['Af', 'Bij'];
    if (afBij !== af && afBij !== bij) throw new BankWeigering('regel_ongeldig', 'ING-CSV regel ' + (ri + 1) + (taal === 'en' ? ': Debit/credit is geen Debit of Credit' : ': Af Bij is geen Af of Bij'));
    if (afBij === af) bedrag = -bedrag;
    const code = String(veld('code')).trim();
    const med = String(veld('mededelingen')).trim();
    const naam = String(veld('naam / omschrijving')).trim();
    const tegen = String(veld('tegenrekening')).trim() || null;
    const km = med.match(taal === 'en' ? /Reference: (\S+)/ : /Kenmerk: (\S+)/), inc = med.match(taal === 'en' ? /Creditor ID: (\S+)/ : /Incassant ID: (\S+)/),
      mach = med.match(taal === 'en' ? /Mandate ID: (\S+)/ : /Machtiging ID: (\S+)/);
    const soortRuw = String(veld('mutatiesoort')).trim(), soort = taal === 'en' && Object.hasOwn(ING_SOORT_EN, soortRuw) ? ING_SOORT_EN[soortRuw] : soortRuw;
    const eigenRuw = String(veld('rekening')).trim();
    const saldoRuw = iSaldo >= 0 && iSaldo < v.length ? v[iSaldo] : null;
    uit.push({
      eigen_iban_ruw: eigenRuw, boekdatum, tegenpartij_iban: tegen, tegenpartij_naam: naam || null, bedrag, valuta: 'EUR',
      oms_hash: med.slice(0, OMS_HASH) || null, kenmerk: km ? km[1] : null,
      transactietype: 'ING:' + code + ':' + soort, is_incasso: code === 'IC', taal,
      incassant_id: inc ? inc[1] : null, machtiging: mach ? mach[1] : null,
      saldo_na: String(saldoRuw === null || saldoRuw === undefined ? '' : taal === 'en' ? ingSaldoEn(saldoRuw) : saldoRuw).trim(), regel: ri + 1,
    });
  }
  return uit;
}

// ───────────────────────────── Triodos-CSV (wv1299) ─────────────────────────────

/*
 * Triodos "Download mutaties" als CSV (gemeten 26-10-2026 op Davids export van vier rekeningen): GEEN kop, komma, elk veld tussen
 * aanhalingstekens, CRLF, UTF-8, negen kolommen: datum (DD-MM-JJJJ), eigen IBAN, bedrag (NL-notatie, altijd positief), Debet|Credit,
 * naam tegenpartij, "BIC IBAN" van de tegenpartij (oude mutaties: een oud rekeningnummer met punten; kosten en rente: leeg), code (ET
 * overboeking, EI incasso, ID iDEAL, KN kosten, RE rente, …; storno met ST erachter), omschrijving, saldo na mutatie. Meerdere rekeningen
 * door elkaar in één bestand, per rekening oudste eerst. Geen FV2-referentie: de entry_ref is dezelfde sha1 over dezelfde velden als bij
 * ING en ABN (eigen IBAN, datum, bedrag, saldo na, omschrijving, tegenpartij), dus deterministisch; een tweede export van dezelfde periode
 * geeft dezelfde sleutels. Bij EI staat het incassant-ID vooraan in de omschrijving; een machtigingskenmerk is niet eenduidig te herkennen
 * (niet geraden: leeg).
 */
const TRIODOS_REGEL = /^"\d{2}-\d{2}-\d{4}","[A-Z]{2}\d{2}TRIO\d{10}","[\d.]*\d,\d{2}","(Debet|Credit)",/;
const TRIODOS_KOLOMMEN = 9;
function leesTriodos(tekst) {
  if (tekst.charCodeAt(0) === 0xfeff) tekst = tekst.slice(1);
  const ruw = csvRijen(tekst, ',').filter((r) => r.length > 0 && !(r.length === 1 && r[0] === ''));
  const uit = [];
  ruw.forEach(function (v, ri) {
    const nr = ri + 1;
    if (v.length !== TRIODOS_KOLOMMEN) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': ' + v.length + ' kolommen in plaats van ' + TRIODOS_KOLOMMEN);
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(v[0]);
    if (!m) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': datum is geen DD-MM-JJJJ');
    const boekdatum = m[3] + '-' + m[2] + '-' + m[1];
    if (!isIsoDatum(boekdatum)) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': ongeldige datum');
    const eigenRuw = v[1].trim();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(eigenRuw)) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': eigen rekening is geen IBAN');
    let bedrag = normBedrag(v[2]);
    if (bedrag === null || bedrag < 0 || /^\s*[+-]/.test(v[2])) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': ongeldig bedrag');
    if (v[3] === 'Debet') bedrag = bedrag === 0 ? 0 : -bedrag;
    else if (v[3] !== 'Credit') throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': Debet/Credit ontbreekt');
    if (normBedrag(v[8]) === null) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': ongeldig saldo');
    // tegenpartij: "BIC IBAN" of alleen een IBAN → het IBAN; een oud rekeningnummer (cijfers en punten) blijft zoals het staat; leeg → null
    const tp = v[5].trim();
    const bi = /^(?:[A-Z0-9]{8}(?:[A-Z0-9]{3})? )?([A-Z]{2}\d{2}[A-Z0-9]{11,30})$/.exec(tp);
    let tegen = null;
    if (bi) tegen = bi[1];
    else if (/^\d[\d.]*\d$/.test(tp)) tegen = tp;
    else if (tp) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': tegenrekening niet herkend');
    const code = v[6].trim();
    if (!/^[A-Z]{1,6}$/.test(code)) throw new BankWeigering('regel_ongeldig', 'Triodos-CSV regel ' + nr + ': code ontbreekt');
    const oms = v[7].trim();
    const inc = code === 'EI' ? /^([A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28})(?:\s|$)/.exec(oms) : null;
    uit.push({
      eigen_iban_ruw: eigenRuw, boekdatum, tegenpartij_iban: tegen, tegenpartij_naam: v[4].trim() || null, bedrag, valuta: 'EUR',
      oms_hash: oms.slice(0, OMS_HASH) || null, kenmerk: null, transactietype: 'TRIODOS:' + code, is_incasso: code === 'EI',
      incassant_id: inc ? inc[1] : null, machtiging: null, saldo_na: v[8].trim(), regel: nr,
    });
  });
  return uit;
}

// ───────────────────────────── ABN-historie-CSV (wv1329) ─────────────────────────────

/*
 * De volledige ABN-historie vanaf rekeningstart (David 26-10-2026, via Claude Desktop uit de PDF-afschriften overgezet; per rekening een
 * CSV en een controleverslag). Gemeten op de zes bestanden: vaste kop van 21 kolommen, puntkomma, UTF-8 met BOM, één rekening per bestand,
 * oudste eerst, Bedrag met minteken bij Af (geen duizendtallen), Saldo na mutatie op elke regel (keten sluit per regel), Mutatie-ID
 * <IBAN>-<jaar>-<afschrift>-<regel> uniek. Geen bankexport: alleen de machinekamer leest het in (modus historisch).
 * boekdatum = Rentedatum, zoals de TAB-parser en FV2 (gemeten: met Rentedatum vallen alle bestaande regels van Tolgaarde samen, met
 * Boekdatum één niet). entry_ref = sha1 over 'ABN-HISTORIE' en de Mutatie-ID: een tweede overzetting van dezelfde afschriften geeft
 * dezelfde sleutels. Regels die al binnen zijn (TAB, FV2-archief) krijgen hun sleutel niet: facturen.js dekt ze af (historieDekking).
 */
const ABN_HISTORIE_KOP = ['Mutatie-ID', 'Rekening', 'Boekdatum', 'Rentedatum', 'Bedrag', 'Af Bij', 'Type', 'Tegenrekening', 'BIC', 'Naam', 'Omschrijving',
  'Kenmerk', 'Betalingskenmerk', 'Incassant', 'Machtiging', 'Volledige omschrijving', 'Saldo na mutatie', 'Afschrift datum', 'Afschrift volgnr', 'Pagina', 'Bronbestand'];
const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
// → [{ mutatie_id, rekening, boekdatum, rentedatum, bedrag (euro), type, tegen_iban, naam, omschrijving, kenmerk, betalingskenmerk, incassant,
//      machtiging, volledig, saldo_na (tekst), regel }]; weigert het hele bestand bij één afwijking (regelnummer en veld, nooit een waarde)
function leesAbnHistorie(tekst) {
  tekst = alsTekst(tekst);
  if (tekst.charCodeAt(0) === 0xfeff) tekst = tekst.slice(1);
  const ruw = csvRijen(tekst, ';').filter((r) => r.length > 0 && !(r.length === 1 && r[0] === ''));
  if (!ruw.length || ruw[0].join(';') !== ABN_HISTORIE_KOP.join(';')) throw new BankWeigering('kop_ongeldig', 'ABN-historie: kop wijkt af van de 21 vaste kolommen');
  const uit = [], ids = new Set();
  let rekening = null;
  for (let ri = 1; ri < ruw.length; ri++) {
    const v = ruw[ri], nr = ri + 1;
    const fout = (wat) => { throw new BankWeigering('regel_ongeldig', 'ABN-historie regel ' + nr + ': ' + wat); };
    if (v.length !== ABN_HISTORIE_KOP.length) fout(v.length + ' kolommen in plaats van ' + ABN_HISTORIE_KOP.length);
    const k = (naam) => String(v[ABN_HISTORIE_KOP.indexOf(naam)]).trim();
    const rek = k('Rekening');
    if (!IBAN_RE.test(rek)) fout('rekening is geen IBAN');
    if (rekening === null) rekening = rek; else if (rek !== rekening) fout('meer dan één rekening in het bestand');
    const id = k('Mutatie-ID');
    if (!/^[A-Z0-9]+-\d{4}-\d{3}-\d{3}$/.test(id) || !id.startsWith(rek + '-')) fout('Mutatie-ID ongeldig');
    if (ids.has(id)) fout('Mutatie-ID dubbel');
    ids.add(id);
    const bd = k('Boekdatum'), rd = k('Rentedatum');
    if (!isIsoDatum(bd) || !isIsoDatum(rd)) fout('datum is geen JJJJ-MM-DD');
    const bTekst = k('Bedrag');
    if (!/^-?\d+,\d{2}$/.test(bTekst)) fout('ongeldig bedrag');
    const bedrag = normBedrag(bTekst);
    const afBij = k('Af Bij');
    if (afBij !== 'Af' && afBij !== 'Bij') fout('Af Bij is geen Af of Bij');
    if ((afBij === 'Af') !== bedrag < 0) fout('teken van het bedrag past niet bij Af Bij');
    const saldo = k('Saldo na mutatie');
    if (!/^-?\d+,\d{2}$/.test(saldo)) fout('ongeldig saldo');
    const tegen = k('Tegenrekening');
    if (tegen && !IBAN_RE.test(tegen)) fout('tegenrekening is geen IBAN');
    uit.push({
      mutatie_id: id, rekening: rek, boekdatum: bd, rentedatum: rd, bedrag: bedrag === 0 ? 0 : bedrag, type: k('Type'), tegen_iban: tegen || null,
      naam: k('Naam') || null, omschrijving: k('Omschrijving') || null, kenmerk: k('Kenmerk') || null, betalingskenmerk: k('Betalingskenmerk') || null,
      incassant: k('Incassant') || null, machtiging: k('Machtiging') || null, volledig: k('Volledige omschrijving') || null, saldo_na: saldo, regel: nr,
    });
  }
  return uit;
}
// historieregel → ruwe parserrij zoals de andere formaten (normaliseer). Betalingskenmerk boven het end-to-end-kenmerk: daarop matcht de
// factuurcontrole.
function abnHistorieRij(h) {
  return {
    eigen_iban_ruw: h.rekening, boekdatum: h.rentedatum, tegenpartij_iban: h.tegen_iban, tegenpartij_naam: h.naam, bedrag: h.bedrag, valuta: 'EUR',
    oms_hash: (h.omschrijving || '').slice(0, OMS_HASH) || null, kenmerk: h.betalingskenmerk || h.kenmerk, transactietype: 'ABN:' + (h.type || 'None'),
    is_incasso: /incasso/i.test(h.type || ''), incassant_id: h.incassant, machtiging: h.machtiging, saldo_na: h.saldo_na, regel: h.regel,
    entry_ref: mkRef(['ABN-HISTORIE', h.mutatie_id]),
  };
}

// ───────────────────────────── ABN-TAB en ABN-MT940 ─────────────────────────────

// Incassant-id en machtiging uit een ABN-omschrijving (SEPA-gestructureerd of vrije tekst); parseAbnDesc geeft ze niet.
function abnIncasso(desc) {
  const d = String(desc || '').replace(/\s+/g, ' ').trim();
  if (d.startsWith('/TRTP/')) {
    const csid = d.match(/\/CSID\/([^/]+?)\s*(?=\/[A-Z]{4}\/|$)/), marf = d.match(/\/MARF\/([^/]+?)\s*(?=\/[A-Z]{4}\/|$)/);
    return { incassant_id: csid ? csid[1].trim() || null : null, machtiging: marf ? marf[1].trim() || null : null };
  }
  const inc = d.match(/Incassant: (\S+)/), mach = d.match(/Machtiging: (\S+)/);
  return { incassant_id: inc ? inc[1] : null, machtiging: mach ? mach[1] : null };
}
// wv1405: een batchafschrijving ("/TRTP/SEPA Batch/PREF/<PmtInfId>/NRTX/<aantal>", gemeten 27-10 in de ABN-exports) heeft geen EREF; de PREF
// (de PmtInfId uit het pain.001-bestand) wordt dan het kenmerk, zodat de bankcontrole de batch aan zijn facturen kan koppelen. parseAbnDesc
// blijft letterlijk de referentie; entry_ref hangt niet van het kenmerk af (geen dubbele regels bij opnieuw inlezen).
function abnPref(desc, ttype) {
  if (!/^SEPA Batch/.test(String(ttype || ''))) return null;
  const m = String(desc || '').replace(/\s+/g, ' ').match(/\/PREF\/([^/]+?)\s*(?=\/[A-Z]{4}\/|$)/);
  return m ? m[1].trim() || null : null;
}
function abnVelden(desc) {
  const o = parseAbnDesc(desc);
  const x = abnIncasso(desc);
  return { ttype: o[0], tegenpartij_iban: o[1], tegenpartij_naam: o[2], oms: o[3], kenmerk: o[4] || abnPref(desc, o[0]), is_incasso: o[5], incassant_id: x.incassant_id,
    machtiging: x.machtiging };
}

function leesAbnTab(tekst) {
  const uit = [];
  tekst.split('\n').forEach(function (regel, i) {
    if (!regel.trim()) return;
    const p = regel.split('\t');
    // de referentie slaat zo'n regel stil over; wij weigeren het bestand (storingen zichtbaar, geen stil gat)
    if (p.length < 8) throw new BankWeigering('regel_ongeldig', 'ABN-TAB regel ' + (i + 1) + ': te weinig kolommen');
    const acct = p[0], d2 = p[5];
    if (!/^\d{9,10}$/.test(acct)) throw new BankWeigering('regel_ongeldig', 'ABN-TAB regel ' + (i + 1) + ': rekeningnummer ongeldig');
    if (!/^\d{8}$/.test(d2)) throw new BankWeigering('regel_ongeldig', 'ABN-TAB regel ' + (i + 1) + ': rentedatum is geen JJJJMMDD');
    const boekdatum = d2.slice(0, 4) + '-' + d2.slice(4, 6) + '-' + d2.slice(6, 8);
    if (!isIsoDatum(boekdatum)) throw new BankWeigering('regel_ongeldig', 'ABN-TAB regel ' + (i + 1) + ': ongeldige datum');
    const bedrag = normBedrag(p[6]);
    if (bedrag === null) throw new BankWeigering('regel_ongeldig', 'ABN-TAB regel ' + (i + 1) + ': ongeldig bedrag');
    const v = abnVelden(p.slice(7).join('\t'));
    uit.push({
      eigen_iban_ruw: ibanFromAbnAccount(acct), boekdatum, tegenpartij_iban: v.tegenpartij_iban, tegenpartij_naam: v.tegenpartij_naam,
      bedrag, valuta: (p[1] || '').trim().toUpperCase() || 'EUR', oms_hash: (v.oms || '').slice(0, OMS_HASH) || null, kenmerk: v.kenmerk,
      transactietype: 'ABN:' + (v.ttype === null ? 'None' : v.ttype), is_incasso: v.is_incasso, incassant_id: v.incassant_id,
      machtiging: v.machtiging, saldo_na: p[4], saldo_begin: p[3], regel: i + 1,
    });
  });
  return uit;
}

function leesAbnMt940(tekst) {
  let r;
  try { r = leesMt940(tekst); } catch (e) {
    if (e instanceof Mt940Fout) throw new BankWeigering('mt940_ongeldig', 'MT940: ' + e.message);
    throw e;
  }
  if (!r.afschriften.length) throw new BankWeigering('leeg', 'MT940 zonder afschrift');
  const uit = [];
  r.afschriften.forEach(function (b, bi) {
    // begin + mutaties ≠ eind: afgekapt of beschadigd bestand → niets inlezen (anders een stil gat in de bankcontrole)
    if (!b.sluit) throw new BankWeigering('saldo_sluit_niet', 'MT940 afschrift ' + (bi + 1) + ' (rekening ' + eind4(b.rekening) + '): beginsaldo + mutaties ≠ eindsaldo');
    b.posten.forEach(function (p) {
      if (!isIsoDatum(p.boekdatum)) throw new BankWeigering('mt940_ongeldig', 'MT940 afschrift ' + (bi + 1) + ': ongeldige boekdatum');
      const v = abnVelden(p.omschrijving86 || '');
      uit.push({
        eigen_iban_ruw: b.rekening, boekdatum: p.boekdatum, tegenpartij_iban: v.tegenpartij_iban, tegenpartij_naam: v.tegenpartij_naam,
        bedrag: p.centen === 0 ? 0 : p.centen / 100, valuta: b.begin.valuta || 'EUR', oms_hash: (v.oms || '').slice(0, OMS_HASH) || null,
        kenmerk: v.kenmerk, transactietype: 'ABN:' + (v.ttype === null ? 'None' : v.ttype), is_incasso: v.is_incasso,
        incassant_id: v.incassant_id, machtiging: v.machtiging, saldo_na: '', storno: !!p.storno, valutadatum: p.valutadatum,
      });
    });
  });
  return uit;
}

// ───────────────────────────── saldocontrole (wv944) ─────────────────────────────

/*
 * Saldocontrole per rekening over de regels van één bestand (entry_ref verandert er niet door). ABN-TAB: per regel begin + bedrag = eind,
 * en de keten tussen opeenvolgende regels; ING-CSV met "Saldo na mutatie" en Triodos-CSV (wv1299): de keten; ING zonder die kolom: niet te controleren; MT940:
 * de parser weigert al een afschrift dat niet sluit. De keten is richtingloos (oudste of nieuwste eerst): de richting met de minste breuken
 * telt, zonder aanname over gelijke datums (Fable wv944 #9). Een breuk weigert het bestand niet (losse perioden kunnen overlappen of gaten
 * hebben), maar staat in de uitkomst. → { [iban]: { gecontroleerd, sluit, breuken, regels, begin_centen?, eind_centen? } }
 */
function saldoControle(rijen, formaat) {
  const per = new Map();
  for (const r of rijen) { const k = ibanNorm(r.eigen_iban_ruw); if (!per.has(k)) per.set(k, []); per.get(k).push(r); }
  const c = (x) => { const v = normBedrag(x); return v === null ? null : centenVan(v); };
  const uit = {};
  for (const [iban, lijst] of per) {
    const n = lijst.length;
    if (formaat === 'abn_mt940') { uit[iban] = { gecontroleerd: true, sluit: true, breuken: 0, regels: n, per_afschrift: true }; continue; }
    if (formaat === 'abn_tab') {
      const b = lijst.map((r) => c(r.saldo_begin)), e = lijst.map((r) => c(r.saldo_na)), m = lijst.map((r) => centenVan(r.bedrag));
      if (b.some((x) => x === null) || e.some((x) => x === null)) { uit[iban] = { gecontroleerd: false, sluit: null, breuken: null, regels: n, reden: 'saldo ontbreekt' }; continue; }
      let regel = 0;
      for (let i = 0; i < n; i++) if (b[i] + m[i] !== e[i]) regel++;
      let vooruit = 0, achteruit = 0;
      for (let i = 0; i + 1 < n; i++) { if (e[i] !== b[i + 1]) vooruit++; if (b[i] !== e[i + 1]) achteruit++; }
      const v = vooruit <= achteruit;
      const breuken = regel + Math.min(vooruit, achteruit);
      uit[iban] = { gecontroleerd: true, sluit: breuken === 0, breuken, regels: n, begin_centen: v ? b[0] : b[n - 1], eind_centen: v ? e[n - 1] : e[0] };
      continue;
    }
    // ING-CSV en Triodos-CSV (saldo na mutatie per regel)
    const s = lijst.map((r) => (r.saldo_na === '' || r.saldo_na == null ? null : c(r.saldo_na))), m = lijst.map((r) => centenVan(r.bedrag));
    if (s.every((x) => x === null)) { uit[iban] = { gecontroleerd: false, sluit: null, breuken: null, regels: n, reden: 'geen kolom Saldo na mutatie' }; continue; }
    if (s.some((x) => x === null)) { uit[iban] = { gecontroleerd: false, sluit: null, breuken: null, regels: n, reden: 'saldo ontbreekt op een regel' }; continue; }
    let oud = 0, nieuw = 0;   // oud = oudste eerst, nieuw = nieuwste eerst (de gewone ING-export)
    for (let i = 0; i + 1 < n; i++) { if (s[i] + m[i + 1] !== s[i + 1]) oud++; if (s[i] - m[i] !== s[i + 1]) nieuw++; }
    const o = oud < nieuw;
    const breuken = Math.min(oud, nieuw);
    uit[iban] = { gecontroleerd: true, sluit: breuken === 0, breuken, regels: n,
      begin_centen: o ? s[0] - m[0] : s[n - 1] - m[n - 1], eind_centen: o ? s[n - 1] : s[0] };
  }
  return uit;
}
function refBasis(ref) { return String(ref || '').replace(/-\d+$/, ''); }

// ───────────────────────────── bestand → genormaliseerde transacties ─────────────────────────────

// Ruwe parserrij → normalisatie uit het contract. omschrijving pas NA de hash ingekort tot 200.
function normaliseer(r, formaat, rekening) {
  const oms = r.oms_hash === null ? null : r.oms_hash.slice(0, OMS_OPSLAG);
  return {
    eigen_iban: ibanNorm(r.eigen_iban_ruw), entiteit: rekening.entiteit, alleen_eigenaar: !!rekening.alleen_eigenaar, boekdatum: r.boekdatum,
    tegenpartij_iban: r.tegenpartij_iban, tegenpartij_naam: r.tegenpartij_naam, bedrag: r.bedrag, bedrag_centen: centenVan(r.bedrag),
    valuta: r.valuta, omschrijving: oms, kenmerk: r.kenmerk, transactietype: r.transactietype === null ? null : r.transactietype.slice(0, TYPE_OPSLAG),
    is_incasso: !!r.is_incasso, incassant_id: r.incassant_id || null, machtiging: r.machtiging || null, entry_ref: r.entry_ref, formaat,
    ref_basis: refBasis(r.entry_ref),
  };
}

/*
 * Een geüpload bankbestand lezen. opties.rekeningen = [{ iban, entiteit, bank_formaat, controle (0|1), alleen_eigenaar }].
 * → { ok:true, formaat, transacties, prive_weggegooid, per_rekening: { iban: aantal } }
 * of { ok:false, fout, uitleg } — dan wordt NIETS opgeslagen (hele bestand geweigerd).
 */
function leesBankbestand(invoer, opties) {
  try { return leesBestand(invoer, opties || {}); }
  catch (e) {
    if (e instanceof BankWeigering) return { ok: false, fout: e.code, uitleg: e.uitleg };
    // een onverwachte fout kan bestandsinhoud in zijn melding dragen (rekeningnummer, bedrag): nooit doorgeven (diffreview wv798 #11)
    return { ok: false, fout: 'onleesbaar', uitleg: 'het bestand is niet te lezen (' + String(e && e.name || 'fout').slice(0, 40) + ')' };
  }
}
const FORMAAT_NAAM = { ing_csv: 'ING CSV', abn_tab: 'ABN TAB', abn_mt940: 'ABN MT940', triodos_csv: 'Triodos CSV', bankluis: 'bankkoppeling' };
const KOP_WOORDEN = new Set([...ING_NODIG, 'saldo na mutatie', 'tag', 'mutatiesoort', ...Object.keys(ING_KOP_EN), 'amount', 'payee', 'balance', 'iban', 'description',
  'currency', 'valuta', 'bedrag', 'omschrijving', 'naam', 'name', 'reference', 'kenmerk', 'datum', 'date', 'rekening', 'account', 'saldo', 'type', 'boekdatum',
  'valutadatum', 'value date', 'debit', 'credit', 'af', 'bij', 'transaction date', 'booking date', 'tegenpartij', 'categorie', 'category']);
// wv2387: zeg WAT er niet herkend werd (alleen vorm: kolomnamen van de kop, MT940-velden, aantal tabs), nooit inhoud uit een regel.
function waaromOnbekend(tekst) {
  const regels = tekst.replace(/^\uFEFF/, '').split('\n');
  const eerste = (regels.find((r) => r.trim()) || '').replace(/\r$/, '');
  const basis = 'geen ING CSV (Nederlands of Engels), ABN MT940, ABN TAB of Triodos CSV herkend';
  if (!eerste) return 'het bestand is leeg';
  if (/^\{1:|^:20:|^ABNANL/.test(eerste) || /^:(20|25|28C|60F|61|86|62F):/m.test(tekst.slice(0, 20000))) {
    const mist = [':20:', ':25:', ':60F: of :60M:'].filter((v) => !(v.startsWith(':60') ? /^:6[0][FM]:/m.test(tekst) : new RegExp('^' + v, 'm').test(tekst)));
    return basis + ': het lijkt op MT940, maar ' + (mist.length ? 'veld ' + mist.join(', ') + ' ontbreekt' : 'het is niet te lezen');
  }
  if (eerste.indexOf('\t') !== -1) return basis + ': de eerste regel heeft ' + eerste.split('\t').length + ' tabkolommen, maar is geen ABN-TAB-regel (rekeningnummer, datum, bedrag)';
  if (/[;,]/.test(eerste)) {
    // alleen kolomnamen uit een vaste woordenlijst noemen; de rest alleen tellen (de eerste regel kan gegevens zijn: review wv2387 MOET 3)
    const kop = eerste.split(/[;,]/).map((k) => k.replace(/"/g, '').trim().toLowerCase()).filter(Boolean);
    const bekend = kop.filter((k) => KOP_WOORDEN.has(k)), rest = kop.length - bekend.length;
    if (bekend.length) return basis + ': CSV met de kolommen ' + bekend.slice(0, 12).join(', ') + (rest ? ' en ' + rest + (rest === 1 ? ' andere kolom' : ' andere kolommen') : '') + ' is geen ING-export die Facturen kent';
    return basis + ': CSV met ' + kop.length + ' kolommen zonder bekende kolomnaam';
  }
  return basis;
}
function leesBestand(invoer, opties) {
  const tekst = alsTekst(invoer);
  if (tekst.length > MAX_BESTAND) throw new BankWeigering('te_groot', 'het bestand is groter dan 20 MB');
  const formaat = herkenFormaat(tekst);
  if (formaat === 'camt053') throw new BankWeigering('formaat_onbekend', 'CAMT.053 lezen we nog niet; exporteer als MT940, TAB of CSV');
  if (!formaat) throw new BankWeigering('formaat_onbekend', waaromOnbekend(tekst));
  const rijen = formaat === 'ing_csv' ? leesIng(tekst) : formaat === 'abn_tab' ? leesAbnTab(tekst) : formaat === 'triodos_csv' ? leesTriodos(tekst)
    : formaat === 'abn_historie_csv' ? leesAbnHistorie(tekst).map(abnHistorieRij) : leesAbnMt940(tekst);
  if (!rijen.length) throw new BankWeigering('leeg', 'geen transacties in het bestand');
  const rekeningen = new Map((opties.rekeningen || []).map((r) => [ibanNorm(r.iban), r]));
  // eerst het hele bestand toetsen, dan pas iets teruggeven: één onbekende rekening of één verkeerd formaat weigert alles
  const gezien = new Set(rijen.map((r) => ibanNorm(r.eigen_iban_ruw)));
  for (const iban of gezien) {
    if (!rekeningen.get(iban)) throw new BankWeigering('onbekende_rekening', 'het bestand bevat rekening ' + eind4(iban) + ' die de app niet kent; voeg hem eerst toe in Instellingen (eigenaar)');
    if (controleVan(rekeningen.get(iban)) === null) throw new BankWeigering('rekening_onvolledig', 'rekening ' + eind4(iban) + ' heeft geen geldige controle-instelling (1 of 0); zet die eerst in Instellingen');
  }
  for (const iban of gezien) {
    const rk = rekeningen.get(iban);
    if (controleVan(rk) === 0) continue;   // Privé: formaat doet er niet toe, de regels gaan hieronder weg
    if (rk.bank_formaat === 'bankluis') throw new BankWeigering('verkeerd_formaat', 'rekening ' + eind4(iban) + ' komt via de bankkoppeling binnen; een upload zou dubbel tellen');
    const past = HISTORIE_FORMATEN[formaat] ? HISTORIE_FORMATEN[formaat].includes(rk.bank_formaat) : formaatPast(rk.bank_formaat, formaat);
    if (!past) throw new BankWeigering('verkeerd_formaat', 'rekening ' + eind4(iban) + ' staat in Facturen als ' + (FORMAAT_NAAM[rk.bank_formaat] || rk.bank_formaat) + ', dit bestand is ' + (FORMAAT_NAAM[formaat] || formaat) + '; exporteer die rekening als ' + (FORMAAT_NAAM[rk.bank_formaat] || rk.bank_formaat));
  }
  // wv2387: MT940 op een TAB-rekening: de valutadatum (rentedatum) als boekdatum, vóór de entry_ref (één datumconventie per rekening)
  if (formaat === 'abn_mt940') {
    for (const r of rijen) {
      const rk = rekeningen.get(ibanNorm(r.eigen_iban_ruw));
      if (controleVan(rk) !== 1) continue;
      const d = mt940Dag(r, rk.bank_formaat);
      if (!isIsoDatum(d)) throw new BankWeigering('mt940_ongeldig', 'MT940 rekening ' + eind4(r.eigen_iban_ruw) + ': ongeldige valutadatum');
      r.boekdatum = d;
    }
  }
  // over het hele bestand, zoals FV2 (Privé zit in de eigen IBAN van de hash, dus geen verschuiving); de ABN-historie heeft al een sleutel
  if (formaat !== 'abn_historie_csv') kenEntryRefsToe(rijen);
  const transacties = [], per = {};
  let prive = 0;
  for (const r of rijen) {
    const iban = ibanNorm(r.eigen_iban_ruw), rk = rekeningen.get(iban);
    if (controleVan(rk) === 0) { prive++; continue; }   // weg zonder opslag: geen veld, geen hash blijft over
    transacties.push(normaliseer(r, HISTORIE_FORMATEN[formaat] ? rk.bank_formaat : formaat, rk));
    per[iban] = (per[iban] || 0) + 1;
  }
  // wv1329 (review #5): een historiebestand van alleen Privé hoort in de bankluis, niet hier (anders bleef het ruwe bestand als bron staan)
  if (HISTORIE_FORMATEN[formaat] && !transacties.length) throw new BankWeigering('prive_historie', 'dit historiebestand is van een rekening die Facturen niet inleest (Privé); die historie hoort in de bankluis (tools/bank-historie.js)');
  // wv944: saldocontrole en periode alleen over de zakelijke rekeningen (Privé laat geen spoor na, ook geen saldo of datum)
  const zakelijk = rijen.filter((r) => controleVan(rekeningen.get(ibanNorm(r.eigen_iban_ruw))) === 1);
  const saldo = saldoControle(zakelijk, formaat);   // abn_historie_csv: de keten over Saldo na mutatie, oudste eerst (zoals ING/Triodos)
  const datums = transacties.map((t) => t.boekdatum).sort();
  const periode = datums.length ? { van: datums[0], tot: datums[datums.length - 1] } : null;
  // wv1329: een historieformaat wordt opgeslagen als het formaat van de rekening (één per bestand: de parser weigert een tweede rekening)
  const opslag_formaat = HISTORIE_FORMATEN[formaat] ? [...new Set([...gezien].map((i) => rekeningen.get(i).bank_formaat))].join(',') : formaat;
  const taal = formaat === 'ing_csv' ? ingTaalKop(tekst.replace(/^\uFEFF/, '').split('\n', 1)[0]) : undefined;
  return { ok: true, formaat, opslag_formaat, transacties, prive_weggegooid: prive, per_rekening: per, saldo, periode, taal };
}

// wv2445: ABN via Enable Banking geeft een batchafschrijving als remittance_information ['SEPA Batch', 'Referentie: <PmtInfId, afgebroken
// op 32 tekens>', '<rest van de PmtInfId>', 'Aantal opdrachten: <n>'] (gemeten 5-11-2026 in de zakelijke bankluis, 5 batches 4-8 t/m 2-11,
// ook die van de Facturen-app) en geen kenmerk. Zonder kenmerk vond de bankcontrole het batch-id niet als los stuk ("…-1Aantal"). → de
// PmtInfId (≤ 35 tekens, zonder spaties) of null.
function bankluisBatchRef(regels) {
  if (!regels.length || regels[0].trim() !== 'SEPA Batch') return null;
  const i = regels.findIndex((x) => /^\s*Referentie:/.test(x));
  if (i < 0) return null;
  let ref = regels[i].replace(/^\s*Referentie:\s*/, '');
  for (let j = i + 1; j < regels.length && !/^\s*Aantal opdrachten:/.test(regels[j]); j++) ref += regels[j];
  ref = ref.trim();
  return ref && ref.length <= 35 && !/\s/.test(ref) ? ref : null;
}

// Bankluis-bron (F2 leest transacties.sqlite read-only): één post naar dezelfde normalisatie. Alleen status 'booked' en niet vervangen;
// pending-posten worden later vervangen door een geboekte met een ander kenmerk. rekening = Facturen-rekening { rek, iban, entiteit,
// bank_formaat: 'bankluis', controle, alleen_eigenaar }. → { ok:true, transactie } of { ok:false, fout }.
function normaliseerBankluis(post, rekening) {
  if (!post || !rekening) return { ok: false, fout: 'geen_invoer' };
  if (rekening.bank_formaat !== 'bankluis') return { ok: false, fout: 'geen_bankluis_rekening' };
  if (controleVan(rekening) !== 1) return { ok: false, fout: controleVan(rekening) === 0 ? 'prive' : 'rekening_onvolledig' };
  if (String(post.rek) !== String(rekening.rek)) return { ok: false, fout: 'andere_rekening' };
  if (post.status !== 'booked') return { ok: false, fout: 'niet_geboekt' };
  if (post.vervangen_door !== null && post.vervangen_door !== undefined) return { ok: false, fout: 'vervangen' };
  if (!post.sleutel || !isIsoDatum(post.datum)) return { ok: false, fout: 'onvolledig' };
  const bedrag = Number(post.bedrag);
  if (!Number.isFinite(bedrag)) return { ok: false, fout: 'onvolledig' };
  let j = null;
  try { j = post.ruwe_json ? JSON.parse(post.ruwe_json) : null; } catch (e) { j = null; }
  const regels = j && Array.isArray(j.remittance_information) ? j.remittance_information.map((x) => String(x == null ? '' : x)) : [];
  // ABN via Enable Banking geeft de omschrijving in vaste-breedteregels; aaneen zonder tussenteken zoals MT940 (contract)
  const ruw = regels.length ? regels.join('') : String(post.omschrijving || '');
  const code = j && j.bank_transaction_code ? [j.bank_transaction_code.description, j.bank_transaction_code.code].filter((x) => typeof x === 'string' && x).join(' ') : '';
  const abn = /^\s*\/TRTP\//.test(ruw) || ABN_TYPES.some((t) => ruw.replace(/\s+/g, ' ').trim().startsWith(t));
  const v = abn ? abnVelden(ruw) : null;
  const oms = (v ? v.oms : ruw.replace(/\s+/g, ' ').trim()) || null;
  const km = !v ? oms && oms.match(/(?:Kenmerk|Betalingskenm\.): (\S+)/) : null;
  const type = 'BANKLUIS:' + (v && v.ttype ? v.ttype : code || 'onbekend');
  return {
    ok: true,
    transactie: {
      eigen_iban: ibanNorm(rekening.iban), entiteit: rekening.entiteit, alleen_eigenaar: !!rekening.alleen_eigenaar, boekdatum: post.datum,
      tegenpartij_iban: ibanNorm(post.tegen_iban) || (v && ibanNorm(v.tegenpartij_iban)) || null,
      tegenpartij_naam: post.tegenpartij || (v && v.tegenpartij_naam) || null, bedrag, bedrag_centen: centenVan(bedrag),
      valuta: String(post.valuta || 'EUR').toUpperCase(), omschrijving: oms ? oms.slice(0, OMS_OPSLAG) : null,
      kenmerk: v ? v.kenmerk : (km ? km[1] : bankluisBatchRef(regels)), transactietype: type.slice(0, TYPE_OPSLAG),
      is_incasso: v ? v.is_incasso : /incasso|direct\s?debit/i.test(code), incassant_id: v ? v.incassant_id : null, machtiging: v ? v.machtiging : null,
      entry_ref: 'bankluis:' + rekening.rek + '|' + post.sleutel, formaat: 'bankluis',
    },
  };
}

// ───────────────────────────── uitzonderingen (stromen zonder factuur) ─────────────────────────────

const CATEGORIEEN = ['loon', 'loonheffing', 'btw', 'belasting', 'declaraties', 'rekening_courant', 'eigen_overboeking', 'bankkosten', 'creditcard',
  'prive_opname', 'abonnement_zonder_factuur', 'subsidie', 'rente', 'overig', 'winstvoorschot'];   // winstvoorschot: wv2244 (facturen-db M16)
const RICHTINGEN = ['af', 'bij', 'beide'];
function richtingVan(tx) { return tx.bedrag_centen < 0 ? 'af' : tx.bedrag_centen > 0 ? 'bij' : null; }
function eigenIbanMap(ctx) {
  const m = new Map();
  for (const e of (ctx && ctx.entiteiten) || []) for (const i of e.ibans || []) if (ibanNorm(i)) m.set(ibanNorm(i), e.sleutel);
  for (const r of (ctx && ctx.rekeningen) || []) if (ibanNorm(r.iban) && r.entiteit) m.set(ibanNorm(r.iban), r.entiteit);
  return m;
}
// Patroon = gewone tekst (geen regex: niets uit een instelling kan een regex laten hangen). Een IBAN-patroon vergelijkt het IBAN exact,
// anders hoofdletter- en accentongevoelig een deel van de genormaliseerde tegenpartijnaam (of omschrijving, als dat veld gezet is).
function uitzonderingPast(u, tx) {
  if (u.actief === 0 || u.actief === false) return false;
  const r = richtingVan(tx);
  if (!r || (u.richting && u.richting !== 'beide' && u.richting !== r)) return false;
  if (u.rekening && ibanNorm(u.rekening) !== tx.eigen_iban) return false;
  if (u.tegenpartij) {
    const p = String(u.tegenpartij);
    if (/^[A-Z]{2}\d{2}[A-Z0-9 ]{8,}$/i.test(p.trim())) { if (ibanNorm(p) !== ibanNorm(tx.tegenpartij_iban)) return false; }
    else { const n = normNaam(p); if (!n || normNaam(tx.tegenpartij_naam).indexOf(n) < 0) return false; }
  }
  if (u.omschrijving) { const n = normNaam(u.omschrijving); if (!n || normNaam(tx.omschrijving).indexOf(n) < 0) return false; }
  if (!u.tegenpartij && !u.omschrijving && !u.transactietype) return false;   // een uitzondering zonder patroon zou alles slikken
  if (u.transactietype && String(tx.transactietype || '').toLowerCase().indexOf(String(u.transactietype).toLowerCase()) < 0) return false;
  if (u.bedrag_centen !== undefined && u.bedrag_centen !== null) {
    const doel = Math.abs(Number(u.bedrag_centen)), echt = Math.abs(tx.bedrag_centen);
    const tol = Math.max(Number(u.tolerantie_centen) || 0, Math.round(doel * (Number(u.tolerantie_pct) || 0) / 100));
    if (Math.abs(echt - doel) > tol) return false;
  }
  return true;
}
/*
 * wv2244 (David 2-11-2026 09:57: "Alle salarissen staan er tussen, die hebben nooit een factuur; De voorlopige winstdeling aan de maten zit er
 * tussen"). Twee ingebouwde regels voor afschrijvingen, na Davids eigen uitzonderingen (een eigen keuze gaat voor):
 *  - salaris_omschrijving: de omschrijving BEGINT met "Salaris" of "Salarisperiode" (de bankluis-route van de POT heeft geen transactietype
 *    "Salaris" zoals de ABN-salarisbatch). Alleen aan het begin: "… Salaris en …" midden in de tekst is in de historie een leverancier met
 *    facturen; "Salarisadministratie" telt niet (geen woordgrens).
 *  - winstvoorschot: "voorschot winst", "winstdeling", "winstuitkering", "winstvoorschot" of "winstaandeel" in de omschrijving, spaties weg
 *    (de bank breekt "winstdeling" soms af als "winstdelin g"), alleen vanaf een maatschap (WINST_ENTITEITEN; review ZOU 1). Meting 2-11 op
 *    de hele historie: alleen Groenhouten aan de maten.
 * Nooit bij een incasso (een leverancier incasseert; salaris en winst worden overgemaakt).
 * Beide niet als er bij de tegenpartij facturen zijn: ctx.metFacturen = { ibans, leveranciers } (Sets; facturen.js vult ze uit factuur en
 * factuur_archief): het IBAN kwam op een factuur voor, of de herkende leverancier (IBAN, incassant of exacte naam) heeft facturen. Een
 * "leverancier" zonder één factuur telt niet: sinds wv1323 staan medewerkers en maten als leverancier uit de bankhistorie in de lijst
 * (meting 2-11: alle 13 open signalen). Zonder ctx.metFacturen (losse aanroep) blokkeert elke herkende leverancier: liever een signaal te veel.
 */
const SALARIS_OMSCHRIJVING_RE = /^\s*salaris(?:periode)?(?![a-z])/i;
const WINST_OMSCHRIJVING_RE = /voorschotwinst|winstdeling|winstuitkering|winstvoorschot|winstaandeel/i;
const WINST_ENTITEITEN = ['groenhouten', 'tolgaarde', 'kostenmaatschap'];
const INGEBOUWD_GEEN_SIGNAAL = ['salaris_omschrijving', 'winstvoorschot'];   // facturen.js sluit hun open "afschrijving zonder factuur"
function ingebouwdOmschrijving(tx, ctx) {
  if (richtingVan(tx) !== 'af' || tx.is_incasso) return null;
  const om = String(tx.omschrijving || '');
  const soort = SALARIS_OMSCHRIJVING_RE.test(om) ? 'salaris_omschrijving'
    : WINST_ENTITEITEN.includes(tx.entiteit) && WINST_OMSCHRIJVING_RE.test(om.replace(/\s+/g, '')) ? 'winstvoorschot' : null;
  if (!soort) return null;
  const mf = ctx && ctx.metFacturen;
  if (mf && mf.ibans.has(ibanNorm(tx.tegenpartij_iban))) return null;
  const lt = leverancierBijTx(tx, ctx);
  if (lt && !lt.deel && (!mf || mf.leveranciers.has(lt.leverancier.id))) return null;
  return soort === 'salaris_omschrijving' ? { categorie: 'loon', ingebouwd: soort } : { categorie: 'winstvoorschot', ingebouwd: soort };
}
// → { categorie, uitzondering (id) | ingebouwd: 'eigen_iban' | 'salarisbatch' | 'salaris_omschrijving' | 'winstvoorschot' } of null
function uitzonderingVoor(tx, ctx) {
  const eigen = eigenIbanMap(ctx);
  const tegen = ibanNorm(tx.tegenpartij_iban);
  if (tegen && eigen.has(tegen)) {
    const naar = eigen.get(tegen);
    const categorie = naar === tx.entiteit ? 'eigen_overboeking' : naar === 'prive' ? 'prive_opname' : 'rekening_courant';
    return { categorie, ingebouwd: 'eigen_iban', tegen_entiteit: naar };
  }
  if (richtingVan(tx) === 'af' && /\bSalaris\b/i.test(String(tx.transactietype || ''))) return { categorie: 'loon', ingebouwd: 'salarisbatch' };
  for (const u of (ctx && ctx.uitzonderingen) || []) if (uitzonderingPast(u, tx)) return { categorie: CATEGORIEEN.includes(u.categorie) ? u.categorie : 'overig', uitzondering: u.id };
  return ingebouwdOmschrijving(tx, ctx);
}

/*
 * wv2061 (David 30-10-2026 22:50: de oranje balk "te bekijken" zegt hem niets; per regel kiezen "bekende uitzondering" of "hoort bij
 * factuur X", en die keuze moet een regel worden zodat hij niet terugkomt). oranjePatroon: waarop een uitzondering voor deze afschrijving
 * kan passen (zelfde vorm als een rij in `uitzondering`, uitzonderingPast slikt hem) en de groepssleutel voor de lijst per tegenpartij.
 * Volgorde: IBAN van de tegenpartij; zonder tegenpartij een pinbetaling (winkelnaam uit de omschrijving, ≥ 5 tekens) of de kosten van
 * ABN AMRO zelf (tot € 250). Anders null: daar kan geen regel op (alleen een factuur koppelen of uploaden). Review wv2061 MOET 2: een naam
 * zonder IBAN wordt nooit een regel (uitzonderingPast zoekt een naam als stukje tekst, ook bij afschrijvingen mét een ander IBAN).
 */
const ORANJE_BANK_MAX = 25000;   // review wv2061 ZOU 6: bankkosten tot € 250, geen aflossing of rente van een lening
const PIN_RE = /^BEA,\s*(?:Betaalpas|Google Pay|Apple Pay|Garmin Pay|Fitbit Pay)\s+(.+?)(?:,PAS\d+|\s+NR:|,|$)/i;
function oranjePatroon(tx) {
  const iban = ibanNorm(tx.tegenpartij_iban), naam = String(tx.tegenpartij_naam || '').trim();
  if (iban) return { sleutel: 'iban:' + iban, soort: 'tegenpartij', naam: naam || iban, patroon: { tegenpartij: iban } };
  if (normNaam(naam)) return null;
  const om = String(tx.omschrijving || ''), tt = String(tx.transactietype || '');
  const pin = /\bBEA,/.test(tt) ? PIN_RE.exec(om) : null;
  if (pin && normNaam(pin[1]).length >= 5) {
    // filiaalnummer weg ("Albert Heijn 1875" → elke Albert Heijn), alleen als er genoeg naam overblijft ("Bras 73" blijft heel)
    const heel = pin[1].trim().slice(0, 80), kaal = heel.replace(/\s+\d+$/, '');
    const winkel = kaal !== heel && normNaam(kaal).length >= 6 ? kaal : heel;
    return { sleutel: 'pin:' + normNaam(winkel), soort: 'pin', naam: winkel, patroon: { transactietype: 'BEA,', omschrijving: winkel } };
  }
  if (/ABN AMRO Bank N\.?V\.?$/i.test(tt) && /^ABN AMRO Bank N\.?V\.?/i.test(om)) {
    return { sleutel: 'bank:abn', soort: 'bank', naam: 'ABN AMRO (de bank zelf)',
      patroon: { transactietype: 'ABN AMRO Bank', omschrijving: 'ABN AMRO Bank', bedrag_centen: 0, tolerantie_centen: ORANJE_BANK_MAX } };
  }
  return null;
}
// Voorgestelde categorie met één zin waarom, of null (dan kiest David zelf). `eerder` = de categorie van Davids eerdere uitzondering op
// precies dit patroon (bij een andere rekening); die gaat voor. Alleen stromen waar zeker geen factuur bij hoort; webwinkels, abonnementen
// en leveranciers krijgen geen voorstel (daar is "kies factuur" of uploaden het antwoord).
function categorieVoorstel(tx, p, eerder) {
  if (eerder && CATEGORIEEN.includes(eerder)) return { categorie: eerder, reden: 'Zo koos je het eerder bij deze tegenpartij op een andere rekening.' };
  const naam = String(tx.tegenpartij_naam || ''), om = String(tx.omschrijving || '');
  if (/belastingdienst/i.test(naam)) {
    if (/omzetbelasting|\bbtw\b|\bOB\b/i.test(om)) return { categorie: 'btw', reden: 'Betaling aan de Belastingdienst voor de btw; daar hoort geen factuur bij.' };
    if (/loonheffing|\bLH\b/i.test(om)) return { categorie: 'loonheffing', reden: 'Loonheffing aan de Belastingdienst; daar hoort geen factuur bij.' };
    return { categorie: 'belasting', reden: 'De Belastingdienst stuurt een aanslag of termijn, geen factuur.' };
  }
  if (/\bsalaris\b/i.test(om)) return { categorie: 'loon', reden: 'De omschrijving noemt salaris; daar hoort geen factuur bij.' };
  if (p && p.soort === 'bank') return { categorie: 'bankkosten', reden: 'Kosten van de bank zelf; de specificatie staat in de nota van ABN AMRO.' };
  if (p && p.soort === 'pin') return { categorie: 'overig', reden: 'Pinbetaling: er is hooguit een bon, meestal geen factuur.' };
  return null;
}

// ───────────────────────────── matching afschrijving ↔ factuur (§ 4.6) ─────────────────────────────

const AUTO_ZEKERHEID = 0.8, SUBSET_MAX = 20, SUBSET_AUTO_MAX = 8, VALUTA_MARGE = 0.03;
const INCASSO_TOL_PCT = 5, INCASSO_TOL_MIN = 100;   // incasso: ± max(5 %, € 1) tenzij de leverancier een eigen tolerantie heeft
const NIET_OPEN = ['geen_factuur', 'dubbel'];
function incassoTolerantie(l, centen) {
  const p = l ? l.incasso_tolerantie_pct : null;
  const pct = p !== null && p !== undefined && p !== '' && Number.isFinite(Number(p)) ? Number(p) : INCASSO_TOL_PCT;
  return Math.max(INCASSO_TOL_MIN, Math.round(Math.abs(centen) * pct / 100));
}

// Aflopende zekerheid in plaats van een hard datumvenster: binnen 45 dagen na de vervaldatum telt alles, daarna zakt het lineair tot
// de helft; ruim vóór de factuurdatum betalen zakt sneller (vooruitbetaling kan, maar is zeldzaam).
function datumFactor(tx, f) {
  const ref = f.vervaldatum || f.factuurdatum;
  if (!ref || !isIsoDatum(ref)) return 0.9;
  const na = dagenTussen(ref, tx.boekdatum);
  const voorFactuur = f.factuurdatum && isIsoDatum(f.factuurdatum) ? dagenTussen(tx.boekdatum, f.factuurdatum) : 0;
  let x = 1;
  if (na > 45) x = Math.max(0.5, 1 - (na - 45) / 150);
  if (voorFactuur > 7) x = Math.min(x, Math.max(0.5, 1 - (voorFactuur - 7) / 60));
  return x;
}
// Kan deze betaling redelijkerwijs voor deze factuur zijn? Vervaldatum (anders factuurdatum) hooguit 20 dagen na de boekdatum.
function opeisbaar(tx, f) { const ref = f.vervaldatum || f.factuurdatum; return !ref || !isIsoDatum(ref) || dagenTussen(tx.boekdatum, ref) <= 20; }
function afstand(tx, f) { const ref = f.vervaldatum || f.factuurdatum; return ref && isIsoDatum(ref) ? Math.abs(dagenTussen(ref, tx.boekdatum)) : 9999; }
function rond(x) { return Math.round(x * 1000) / 1000; }

// Wat de factuur van de rekening vraagt, in centen, positief = geld eraf (factuur), negatief = geld erbij (creditnota).
function teBetalen(f) { return Number(f.incl); }
function levVan(id, ctx) { return ((ctx && ctx.leveranciers) || []).find((l) => l.id === id) || null; }
function levIbans(l) { return new Set(((l && l.ibans) || []).map(ibanNorm).filter(Boolean)); }
function leverancierBijTx(tx, ctx) {
  const lijst = (ctx && ctx.leveranciers) || [];
  const tegen = ibanNorm(tx.tegenpartij_iban);
  // wv1360 (diffreview MOET 1): een rekening uit de bankhistorie hoort alleen bij deze leverancier als de naam bij de post past (of er geen
  // naam is); anders verder op incassant en naam, zodat "Leverancier X" naar andermans bekende rekening het onbekend-IBAN-signaal geeft
  if (tegen) { const l = lijst.find((x) => levIbans(x).has(tegen)); if (l && (!tx.tegenpartij_naam || ibanNaamPast(tx.tegenpartij_naam, l, tegen))) return { leverancier: l, via: 'iban' }; }
  if (tx.incassant_id) { const l = lijst.find((x) => (x.incassant_ids || []).includes(tx.incassant_id)); if (l) return { leverancier: l, via: 'incassant' }; }
  const n = normNaam(tx.tegenpartij_naam);
  if (n.length >= 4) {
    // eerst exact; anders een deel van de naam, maar alleen als precies één leverancier past (anders wint de eerste in de lijst).
    // wv2047: het ingesloten deel moet minstens twee woorden zijn ("huisartsenzorg" uit "CV Huisartsenzorg" past anders op "NAK
    // Huisartsenzorg"), alleen op hele woorden, en een deel-treffer krijgt deel: true — die geeft nooit een onbekend-IBAN-signaal en
    // draagt geen leverancier op een signaal. "X via Mollie" / "X by Buckaroo" telt als de exacte naam X (de begunstigde staat ervóór;
    // wv1360-toets: zo'n nieuwe rekening moet wél het signaal geven).
    const voorVia = n.split(/ (?:via|by) /)[0];
    let exact = lijst.filter((x) => normNaam(x.naam) === n);
    if (!exact.length && voorVia !== n && voorVia.length >= 4) exact = lijst.filter((x) => normNaam(x.naam) === voorVia);
    const tweeWoorden = (s) => s.indexOf(' ') > 0;
    const binnen = (klein, groot) => (' ' + groot + ' ').indexOf(' ' + klein + ' ') >= 0;
    const deel = exact.length ? exact : lijst.filter((x) => {
      const m = normNaam(x.naam);
      if (m.length < 6 || n.length < 6) return false;
      return (tweeWoorden(m) && binnen(m, n)) || (tweeWoorden(n) && binnen(n, m));
    });
    if (deel.length === 1) return exact.length ? { leverancier: deel[0], via: 'naam' } : { leverancier: deel[0], via: 'naam', deel: true };
  }
  return null;
}
// Is de tegenpartij van deze post aantoonbaar de leverancier van de factuur? Alleen via een IBAN dat een mens kende (leverancier_iban,
// pas na Nagebeld) of de incassant-id van die leverancier. f.iban telt niet: dat kan een nog niet nagebeld IBAN van de factuur zijn.
// Zonder borging nooit automatisch koppelen (diffreview wv798 #1).
function tegenpartijGeborgd(tx, f, ctx) {
  const l = levVan(f.leverancier, ctx);
  if (!l) return false;
  const tegen = ibanNorm(tx.tegenpartij_iban);
  if (tegen && levIbans(l).has(tegen)) return true;
  return !!(tx.is_incasso && tx.incassant_id && (l.incassant_ids || []).includes(tx.incassant_id) && (!tegen || !levIbans(l).size));
}
// wv2057 (David 30-10-2026: "jij koppelt achteraf de banktransacties zelf aan de facturen"): een factuur die David zelf betaalt (in de app
// ingevoerd, of nog te betalen en buiten de app betaald) mag ook zonder bekende leveranciersrekening automatisch gekoppeld worden als de
// betaling precies dat stuk is: naar het rekeningnummer óp de factuur, met het factuurnummer of betalingskenmerk in de omschrijving en
// precies het bedrag (methode kenmerk, één factuur). Maar alleen als dat rekeningnummer zelf vertrouwd is (diffreview wv2057 MOET 1: anders
// zou juist een vervalste factuur stil "betaald" worden en verdween het fraudesignaal): de factuur had geen nieuw IBAN, of het is nagebeld;
// en de leverancier van de factuur of de tegenpartij (op naam of incassant) is geen bekende leverancier met andere rekeningen. Een
// rekening wordt hierdoor nooit bekend (dat blijft Nagebeld).
function lijstVan(v) { if (Array.isArray(v)) return v; try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } }
function eigenBetaling(tx, f, k, ctx) {
  if (!k || k.methode !== 'kenmerk' || k.facturen.length !== 1 || k.verzamel || !f || !['ingevoerd', 'te_betalen'].includes(f.betaalspoor)) return false;
  const tegen = ibanNorm(tx.tegenpartij_iban);
  if (!(tegen && ibanNorm(f.iban) === tegen && teBetalen(f) > 0 && teBetalen(f) === -tx.bedrag_centen && noemtFactuur(referentieStukken(tx), f))) return false;
  if ((f.iban_nieuw === 1 || f.iban_nieuw === true) && !(f.nagebeld_op && lijstVan(f.nagebeld_ibans).map(ibanNorm).includes(tegen))) return false;
  const l = levVan(f.leverancier, ctx);
  if (l && levIbans(l).size && !levIbans(l).has(tegen)) return false;
  const lt = leverancierBijTx(tx, ctx);
  if (lt && !lt.deel && levIbans(lt.leverancier).size && !levIbans(lt.leverancier).has(tegen)) return false;
  return true;
}
// wv4406: een factuur die al betaald binnenkwam (betaald_vooraf: iDEAL bij de bestelling, vaak via een betaaldienst met diens eigen IBAN) koppelt
// automatisch aan de afschrijving die zijn kenmerk of nummer noemt (ook vastgeplakt, noemtDeel) en precies zijn bedrag is. Hier speelt geen
// fraudevraag: op grond van deze koppeling wordt niets betaald, de bank bevestigt alleen de bewering "al betaald"; zonder koppeling kwam er
// na de vervaldatum een kaart "betaling nakijken". Niet als de tegenpartij aantoonbaar een andere bekende leverancier is.
function voorafBetaaldBewijs(tx, f, k, ctx) {
  if (!k || k.methode !== 'kenmerk' || k.facturen.length !== 1 || k.verzamel || !f || f.betaalspoor !== 'betaald_vooraf' || richtingVan(tx) !== 'af') return false;
  if (!(teBetalen(f) > 0 && teBetalen(f) === -tx.bedrag_centen)) return false;
  const ref = referentieStukken(tx);
  if (!noemtFactuur(ref, f) && !noemtDeel(ref, f)) return false;
  const lt = leverancierBijTx(tx, ctx);
  return !(lt && !lt.deel && lt.leverancier.id !== f.leverancier);
}
// Stukken van de omschrijving en het kenmerk, elk genormaliseerd (alleen letters en cijfers). Een factuurnummer moet een heel stuk zijn
// (geen deel van een langer getal); een lang betalingskenmerk (≥ 12) mag ook met spaties ertussen staan.
// David 20-11-2026 (Nmbrs, Holding): het machtigingskenmerk van een incasso is een klant- of contractnummer, geen factuurverwijzing. Zet de
// leverancier datzelfde nummer als "kenmerk" op zijn factuur, dan noemde elke maandincasso die factuur en werd elke maand een "dubbel
// betaald" (13 meldingen over een jaar). Een factuurkenmerk gelijk aan de machtiging telt daarom niet; het factuurnummer wel (review).
// De bankluis plakt soms "Omschrijving:" aan de machtiging.
function machtigingStuk(tx) {
  const m = String((tx && tx.machtiging) || '').replace(/omschrijving:?\s*$/i, '').trim().split(/\s+/)[0];
  return normNummer(m);
}
function referentieStukken(tx) {
  const t = [tx.omschrijving, tx.kenmerk].filter(Boolean).join(' ');
  const stukken = new Set(t.split(/[\s,;:/()]+/).map(normNummer).filter(Boolean));
  return { stukken, plat: normNummer(t) || '', mach: tx.is_incasso ? machtigingStuk(tx) : null };
}
// Via welk veld noemt de betaling de factuur? 'nummer' | 'kenmerk' | null (wv3912: de bankcontrole weegt een kenmerk zwaarder af dan een nummer).
function noemtVia(ref, f) {
  for (const [veld, w] of [['nummer', f.nummer], ['kenmerk', f.kenmerk]]) {
    const n = normNummer(w);
    if (!n || n.length < 3 || !/\d/.test(n)) continue;
    if (veld === 'kenmerk' && ref.mach && n === ref.mach) continue;
    if (ref.stukken.has(n)) return veld;
    if (n.length >= 12 && /^\d+$/.test(n) && ref.plat.indexOf(n) >= 0) return veld;
  }
  return null;
}
function noemtFactuur(ref, f) { return noemtVia(ref, f) !== null; }
// wv4406 (David 28-11-2026: een kaart "betaling nakijken" voor een Lidl-factuur die allang betaald was): een betaaldienst (Rabo Smart Pay,
// Mollie) plakt het betalingskenmerk vast aan zijn eigen referentie, als voorvoegsel ("<kenmerk>1153813700ID01") of als achtervoegsel
// ("8152944717384285<kenmerk>"). Een kenmerk van alleen cijfers (≥ KENMERK_DEEL_MIN) telt dan ook als het het begin of het eind van één
// langer stuk is; midden in een stuk niet, en niet het machtigingskenmerk van een incasso. Bewust zwakker dan noemtVia: alleen in
// matchTransactie stap (1b), samen met exact bedrag en precies één factuur; nooit voor "dubbel betaald" of "kenmerk klopt, bedrag niet".
const KENMERK_DEEL_MIN = 8;
function noemtDeel(ref, f) {
  const n = normNummer(f && f.kenmerk);
  if (!n || n.length < KENMERK_DEEL_MIN || !/^\d+$/.test(n)) return false;
  for (const s of ref.stukken) {
    if (s.length <= n.length || (ref.mach && s === ref.mach)) continue;
    if (s.startsWith(n) || s.endsWith(n)) return true;
  }
  return false;
}
// wv1317 (David 26-10-2026): een betaling ruim vóór de factuurdatum is geen betaling van die factuur, tenzij de omschrijving het nummer
// noemt (stap 1). Gemeten op 153 zekere paren (kenmerk + bedrag) uit het FV2-archief: 2 vóór de factuurdatum (4 en 6 dagen), 0 meer
// dan 7 dagen. Zo koppelde de huur van september en oktober aan de factuur van november (voorstel 1 en 2, 25-10).
const VOORUIT_MARGE = 7;
const KENMERK_VENSTER = 60, KENMERK_VAST = 3, TWEEDE_VENSTER = 30, TWEEDE_VENSTER_SERIE = 20;   // wv3912 (C25), zie bankcontrole
function vooruitBetaald(tx, f) { return !!(f.factuurdatum && isIsoDatum(f.factuurdatum) && dagenTussen(tx.boekdatum, f.factuurdatum) > VOORUIT_MARGE); }
// Noemt de betaling een ánder factuurnummer? Bewust smal (diffreview wv1317 MOET 1: een te grove regel liet juiste koppelingen vallen):
// (1) het EERSTE nummerstuk direct na het woord factuur/factuurnummer/invoice/nota (de bank knipt soms met spaties: "53. 73.00303") met
// minstens 3 cijfers, geen datum (01-10-2026, 2026-10, 10-2026) en geen los betalingskenmerk van ≥ 14 cijfers, en dat niet in het
// factuurnummer zit, het factuurnummer niet bevat en ook niet op dezelfde vier cijfers eindigt ("Invoice 12345" ↔ INV-12345, een
// afgeknipt "3.2026.0098" en "factuur 00982" tellen als hetzelfde); (2) een los stuk uit dezelfde nummerreeks (even lang, zelfde eerste
// helft, geen datum), bv. 3.2026.00819 tegen 3.2026.00982.
const FACTUURWOORD = /\b(?:factuur(?:nummer|nr)?|fact(?:uur)?\.?\s*nr|invoice(?:\s*(?:no|nr|number))?|nota(?:nummer)?)\b\.?\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9.\-/]{0,30}(?: [0-9][0-9.\-/]{0,20}){0,2})/gi;
const DATUMSTUK = /^(?:\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{4}[-./]\d{1,2}(?:[-./]\d{1,2})?|\d{1,2}[-./]\d{4}|\d{8})$/;
function cijfers(s) { return String(s || '').replace(/\D/g, ''); }
function zelfdeNummer(a, n) {
  if (a.indexOf(n) >= 0 || n.indexOf(a) >= 0) return true;
  const ca = cijfers(a), cn = cijfers(n);
  return ca.length >= 4 && cn.length >= 4 && ca.slice(-4) === cn.slice(-4);
}
function andereFactuurGenoemd(tx, f, ref) {
  const n = normNummer(f.nummer);
  if (!n || n.length < 4 || !/\d/.test(n)) return false;
  ref = ref || referentieStukken(tx);
  if (noemtFactuur(ref, f)) return false;
  const tekst = [tx.omschrijving, tx.kenmerk].filter(Boolean).join(' ').slice(0, 600);
  FACTUURWOORD.lastIndex = 0;
  for (let m = FACTUURWOORD.exec(tekst); m; m = FACTUURWOORD.exec(tekst)) {
    const ruw = m[1].replace(/[.\-/]+$/, '');
    const stuk = normNummer(ruw) || '';
    const eerste = ruw.split(' ')[0];   // "d.d. 01-10-2026": het eerste stuk is een woord, geen nummer
    if (!/\d/.test(eerste) || cijfers(stuk).length < 3 || DATUMSTUK.test(eerste) || DATUMSTUK.test(ruw.replace(/\s+/g, '')) || /^\d{14,}$/.test(stuk)) continue;
    if (!zelfdeNummer(stuk, n)) return true;
  }
  if (n.length >= 6) {
    const helft = n.slice(0, Math.ceil(n.length / 2));
    for (const ruw of tekst.split(/[\s,;:()]+/)) {
      const s2 = normNummer(ruw.replace(/[.\-/]+$/, ''));
      if (!s2 || s2 === n || s2.length !== n.length || !/\d/.test(s2) || DATUMSTUK.test(ruw.replace(/[.\-/]+$/, ''))) continue;
      if (s2.slice(0, helft.length) === helft && !zelfdeNummer(s2, n)) return true;
    }
  }
  return false;
}
// Mag deze factuur zonder genoemd nummer (IBAN + bedrag, incasso, valuta) bij deze betaling horen?
function zonderNummerMogelijk(tx, f, ref) { return !vooruitBetaald(tx, f) && !andereFactuurGenoemd(tx, f, ref); }
function voorstelSleutel(txId, facturen) { return 'voorstel:' + txId + '|' + facturen.slice().sort().join(','); }
function kandidaat(methode, facturen, zekerheid, tx, extra) {
  return Object.assign({ methode, facturen: facturen.map((f) => f.id), zekerheid: rond(zekerheid), ter_bevestiging: zekerheid < AUTO_ZEKERHEID }, extra || {});
}

// Subset-som: welke combinatie (≥ 2) van hooguit SUBSET_MAX open facturen telt exact op tot het bedrag? Meet-in-the-middle (2 × 2^10).
// → { subset: [facturen], uniek } of null.
function subsetSom(facturen, doel) {
  const n = facturen.length;
  if (n < 2) return null;
  const h = n >> 1, A = facturen.slice(0, h), B = facturen.slice(h);
  const sommen = function (lijst) {
    const uit = new Map();
    for (let m = 0; m < (1 << lijst.length); m++) {
      let s = 0;
      for (let i = 0; i < lijst.length; i++) if (m & (1 << i)) s += teBetalen(lijst[i]);
      if (!uit.has(s)) uit.set(s, []);
      uit.get(s).push(m);
    }
    return uit;
  };
  const sa = sommen(A), sb = sommen(B);
  const oplossingen = [];
  for (const [s, maskers] of sa) {
    const rest = sb.get(doel - s);
    if (!rest) continue;
    for (const ma of maskers) for (const mb of rest) {
      const keuze = A.filter((_, i) => ma & (1 << i)).concat(B.filter((_, i) => mb & (1 << i)));
      if (keuze.length >= 2) oplossingen.push(keuze);
      if (oplossingen.length > 50) break;
    }
  }
  if (!oplossingen.length) return null;
  oplossingen.sort((x, y) => x.length - y.length);
  return { subset: oplossingen[0], uniek: oplossingen.length === 1 };
}

/*
 * Kandidaten voor één transactie, beste eerst. facturen = alle facturen van de entiteit die nog niet (helemaal) betaald gezien zijn.
 * Volgorde (§ 4.6): (1) kenmerk of factuurnummer in de omschrijving, (2) IBAN + exact bedrag, (3) incasso via incassant-id of IBAN met
 * tolerantie, (4) subset-som per IBAN (verzamelbetaling, factuur min creditnota; ≤ 20 open facturen), (5) valuta: tegenpartij + bedrag
 * ± 3 % (altijd ter bevestiging). Handmatig koppelen (6) doet een mens. Geen hard datumvenster: aflopende zekerheid. Zonder genoemd
 * nummer (2, 3, 5) nooit een factuur van ruim ná de betaling of als de betaling een ander factuurnummer noemt (wv1317).
 */
function matchTransactie(tx, facturen, ctx) {
  const r = richtingVan(tx);
  if (!r) return [];
  const bedrag = -tx.bedrag_centen;   // > 0 bij een afschrijving, < 0 bij een bijschrijving (creditnota terug)
  const open = (facturen || []).filter((f) => f.entiteit === tx.entiteit && !NIET_OPEN.includes(f.status) && Number.isFinite(teBetalen(f)) && teBetalen(f) !== 0);
  const eur = open.filter((f) => !f.valuta || f.valuta === tx.valuta);
  const lt = leverancierBijTx(tx, ctx);
  const tegen = ibanNorm(tx.tegenpartij_iban);
  const uit = [];
  const opDatum = (lijst) => lijst.slice().sort((a, b) => afstand(tx, a) - afstand(tx, b) || String(a.id).localeCompare(String(b.id)));

  // (1) kenmerk / factuurnummer
  const ref = referentieStukken(tx);
  const genoemd = eur.filter((f) => noemtFactuur(ref, f));
  if (genoemd.length) {
    const exact = genoemd.filter((f) => teBetalen(f) === bedrag);
    const som = genoemd.reduce((s, f) => s + teBetalen(f), 0);
    if (exact.length === 1) uit.push(kandidaat('kenmerk', exact, 0.98 * datumFactor(tx, exact[0]), tx));
    else if (genoemd.length > 1 && som === bedrag) uit.push(kandidaat('kenmerk', genoemd, 0.95 * Math.min.apply(null, genoemd.map((f) => datumFactor(tx, f))), tx, { verzamel: true }));
    else uit.push(kandidaat('kenmerk', [opDatum(genoemd)[0]], 0.6, tx, { reden: 'kenmerk klopt, bedrag niet' }));
  } else {
    // (1b) wv4406: kenmerk vastgeplakt aan de referentie van een betaaldienst (noemtDeel) — alleen bij exact bedrag en precies één factuur
    const deel = eur.filter((f) => teBetalen(f) === bedrag && noemtDeel(ref, f));
    if (deel.length === 1) uit.push(kandidaat('kenmerk', deel, 0.98 * datumFactor(tx, deel[0]), tx, { deel: true }));
  }
  // (2) IBAN + exact bedrag
  if (tegen) {
    const vanIban = eur.filter((f) => (ibanNorm(f.iban) === tegen || (lt && lt.via === 'iban' && f.leverancier === lt.leverancier.id)) && teBetalen(f) === bedrag &&
      zonderNummerMogelijk(tx, f, ref));
    if (vanIban.length) {
      const g = opDatum(vanIban);
      // meer opeisbare facturen met hetzelfde bedrag: niet gokken welke (abonnement september of oktober?) — een mens kiest (diffreview
      // wv798 #3). Een factuur die pas over weken vervalt (vooruit ingevoerde huur) telt niet als alternatief (natoets #5).
      const alt = g.slice(1).filter((f) => opeisbaar(tx, f));
      const twijfel = alt.length > 0;
      uit.push(kandidaat('iban_bedrag', [g[0]], (twijfel ? 0.6 : 0.95) * datumFactor(tx, g[0]), tx, twijfel ? { alternatieven: alt.slice(0, 3).map((f) => f.id) } : null));
    }
  }
  // (3) incasso met tolerantie
  if (tx.is_incasso && lt && r === 'af') {
    const l = lt.leverancier;
    const vanLev = eur.filter((f) => f.leverancier === l.id && teBetalen(f) > 0 && zonderNummerMogelijk(tx, f, ref));
    const binnen = vanLev.map((f) => ({ f, diff: Math.abs(teBetalen(f) - bedrag), tol: incassoTolerantie(l, teBetalen(f)) }))
      .filter((x) => x.diff <= x.tol).sort((a, b) => a.diff - b.diff || afstand(tx, a.f) - afstand(tx, b.f));
    if (binnen.length) {
      const b = binnen[0];
      const basis = b.diff === 0 ? 0.92 : 0.9 - 0.3 * (b.diff / b.tol);
      const gelijk = binnen.slice(1).filter((x) => x.diff === b.diff && opeisbaar(tx, x.f));
      const twijfel = gelijk.length > 0;
      uit.push(kandidaat('incasso', [b.f], (twijfel ? 0.6 : basis) * datumFactor(tx, b.f), tx, Object.assign({ verschil_centen: teBetalen(b.f) - bedrag },
        twijfel ? { alternatieven: gelijk.slice(0, 3).map((x) => x.f.id) } : null)));
    }
  }
  // (4) subset-som per IBAN (of incassant): verzamelbetaling, factuur min creditnota
  if (lt && (lt.via === 'iban' || lt.via === 'incassant')) {
    const vanLev = opDatum(eur.filter((f) => f.leverancier === lt.leverancier.id && (!vooruitBetaald(tx, f) || noemtFactuur(ref, f)))).slice(0, SUBSET_MAX);
    const s = subsetSom(vanLev, bedrag);
    if (s) {
      const f0 = Math.min.apply(null, s.subset.map((f) => datumFactor(tx, f)));
      // bij veel open facturen is een unieke combinatie vaak toeval (simulatie: 20 → ± 22 %): dan alleen automatisch als de omschrijving
      // minstens één van de facturen noemt (diffreview wv798 #4)
      const zeker = s.uniek && (vanLev.length <= SUBSET_AUTO_MAX || s.subset.some((f) => noemtFactuur(ref, f)));
      uit.push(kandidaat('subset', s.subset, (zeker ? 0.88 : 0.6) * f0, tx, { creditnota: s.subset.some((f) => teBetalen(f) < 0) }));
    }
  }
  // (5) vreemde valuta: alleen met een koers (van de factuur of van de beller), ± 3 %, altijd ter bevestiging
  if (lt && r === 'af') {
    const koersen = (ctx && ctx.koersen) || {};
    for (const f of open.filter((x) => x.valuta && x.valuta !== tx.valuta && x.leverancier === lt.leverancier.id && zonderNummerMogelijk(tx, x, ref))) {
      const verwacht = Number.isFinite(Number(f.incl_eur)) && f.incl_eur ? Number(f.incl_eur) : (koersen[f.valuta] ? Math.round(teBetalen(f) * Number(koersen[f.valuta])) : null);
      if (!verwacht) continue;
      if (Math.abs(bedrag - verwacht) <= Math.round(Math.abs(verwacht) * VALUTA_MARGE)) {
        const k = kandidaat('valuta', [f], Math.min(0.7, 0.7 * datumFactor(tx, f)), tx, { verwacht_centen: verwacht });
        k.ter_bevestiging = true;
        uit.push(k);
      }
    }
  }
  // ontdubbelen (zelfde factuurset) en sorteren
  const gezien = new Set();
  return uit.sort((a, b) => b.zekerheid - a.zekerheid).filter((k) => { const s = k.facturen.slice().sort().join(','); if (gezien.has(s)) return false; gezien.add(s); return true; });
}

// ───────────────────────────── signalen (§ 4.6) ─────────────────────────────

const LES_MAX = 300;
function naamVan(s) { return String(s.naam || 'de tegenpartij').slice(0, 80); }
function eurTekst(c) {
  const a = Math.abs(Number(c) || 0), e = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return '€ ' + (c < 0 ? '-' : '') + e + ',' + String(a % 100).padStart(2, '0');
}
function dagNL(d) { return d && isIsoDatum(d) ? Number(d.slice(8, 10)) + '-' + Number(d.slice(5, 7)) + '-' + d.slice(0, 4) : '?'; }
// wv1326: de gebruikelijke band in gewone taal ("gebruikelijk € 180,15 – € 184,90 per maand"); d = details van het signaal
const PER_FREQ = { maand: 'per maand', kwartaal: 'per kwartaal' };
function bandTekst(d) {
  d = d || {};
  if (!Number.isSafeInteger(d.laag_centen) || !Number.isSafeInteger(d.hoog_centen)) return 'gebruikelijk bedrag onbekend';
  return 'gebruikelijk ' + (d.laag_centen === d.hoog_centen ? eurTekst(d.laag_centen) : eurTekst(d.laag_centen) + ' – ' + eurTekst(d.hoog_centen)) +
    (PER_FREQ[d.frequentie] ? ' ' + PER_FREQ[d.frequentie] : '');
}
// Eén zin bij een signaal voor de kaart in de App (nu alleen afwijkend_bedrag; andere soorten: null). s = signaal met details en bedrag_centen.
// wv3913 (C57): restsignaal bij een deelbetaling
function isDeels(s) { return !!(s && s.details && s.details.deels); }
function signaalUitleg(s) {
  if (s && s.soort === 'te_betalen_niet_betaald' && isDeels(s)) {
    const d = s.details.deels;
    return 'Deels betaald: ' + eurTekst(d.betaald_centen) + (Number.isSafeInteger(d.factuur_centen) ? ' van ' + eurTekst(d.factuur_centen) : '') + ' staat op de bank. De rest (' +
      eurTekst(d.rest_centen) + ') is nog niet betaald' + (s.details.verval ? ', en de vervaldatum (' + dagNL(s.details.verval) + ') is voorbij' : '') +
      '. Betaal de rest met de hand, of kies "Klopt zo" als de leverancier minder rekende.';
  }
  // wv2057: waarom "niet gezien" (de bank van die rekening is al verder dan de termijn)
  if (s && s.soort === 'ingevoerd_niet_gezien') {
    const d = s.details || {};
    if (!d.verwacht) return null;
    return 'Zou op ' + dagNL(d.verwacht) + ' betaald worden' + (d.batch ? ' (SEPA-batch)' : '') + '; de bank van deze rekening is bijgewerkt t/m ' + dagNL(d.dekking) +
      ' en daar staat hij niet in.';
  }
  // wv2293: DocPlan-controle rooster ↔ betaling (docplan-controle.js); details zonder IBAN of bedrag, alleen praktijk, maand, dagen en datums
  if (s && DOCPLAN_SOORTEN.includes(s.soort)) return docplanUitleg(s);
  // wv3912 (C54): een teruggeboekte incasso (storno), niet een eigen SEPA-batch
  if (s && s.soort === 'teruggeboekt' && s.details && s.details.storno) {
    const st = s.details.storno;
    return 'De incasso van ' + dagNL(st.incasso_datum) + ' kwam op ' + dagNL(s.datum) + ' terug op de rekening (' + eurTekst(Math.abs(Number(s.bedrag_centen) || 0)) +
      '). Deze factuur staat daarom weer op niet betaald. Incasseert de leverancier opnieuw, dan koppelt de bank dat vanzelf.';
  }
  if (!s || s.soort !== 'afwijkend_bedrag') return null;
  const d = s.details || {};
  return bandTekst(d).replace(/^g/, 'G') + ', nu ' + eurTekst(Math.abs(Number(s.bedrag_centen) || 0)) + (d.datum ? ' op ' + dagNL(d.datum) : '') + '.' +
    (Number.isSafeInteger(d.aantal) ? ' Gerekend over ' + d.aantal + ' eerdere incasso\'s' + (d.sinds ? ' sinds ' + dagNL(d.sinds) : '') + '.' : '');
}

const DOCPLAN_SOORTEN = ['dienst_zonder_betaling', 'betaling_zonder_dienst', 'roosternaam_zonder_koppeling', 'factuur_dagen_afwijkend', 'rekening_onbekend'];
const MAANDEN_NL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
function maandNL(m) { return /^\d{4}-\d{2}$/.test(String(m || '')) ? MAANDEN_NL[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4) : '?'; }
function dagenTekst(n) { const x = Number(n) || 0; return String(x).replace('.', ',') + (x === 1 ? ' dag' : ' dagen'); }
function docplanUitleg(s) {
  const d = s.details || {};
  const pr = d.praktijk_naam || 'deze praktijk';
  if (s.soort === 'dienst_zonder_betaling') return dagenTekst(d.dagen) + ' in het rooster van ' + pr + ' in ' + maandNL(d.maand) + '; van 1 ' + maandNL(d.maand) +
    ' t/m ' + dagNL(d.venster_tot) + ' geen betaling en geen factuur aan deze waarnemer (bank bijgewerkt t/m ' + dagNL(d.bank_tm) + ').';
  if (s.soort === 'betaling_zonder_dienst') return 'Betaald op ' + dagNL(d.datum) + '; in de vier maanden ervoor (vanaf ' + dagNL(d.venster_van) +
    ') staat deze persoon niet in het rooster van ' + pr + '.';
  if (s.soort === 'factuur_dagen_afwijkend') return factuurDagenUitleg(d, pr);
  // wv3898: bekende waarnemer op een rekening die DocPlan niet kent (alleen de laatste 4 cijfers in de uitleg; het volledige IBAN staat in DocPlan › Rekeningen)
  if (s.soort === 'rekening_onbekend') return (d.spoor === 'factuur' ? 'Factuur van ' + dagNL(d.datum) + ' met rekening' : 'Betaald door ' + pr + ' op ' + dagNL(d.datum) + ' aan rekening') +
    ' …' + String(d.iban_eind || '????') + (d.naam_bank ? ' (naam op de bank: ' + String(d.naam_bank).slice(0, 80) + ')' : '') + (Number(d.aantal) > 1 ? ', ' + d.aantal + ' keer' : '') +
    '. Die ' + (d.spoor === 'factuur' ? 'leverancier' : 'naam') + ' hoort bij deze waarnemer, maar de rekening staat niet bij hem: betalingen erop tellen niet mee in het totaal en de jaaropgaaf.' +
    ' Voeg hem toe in DocPlan › Rekeningen; daarna gaat dit signaal vanzelf dicht.';
  return '"' + String(d.roosternaam || '').slice(0, 80) + '" staat ' + dagenTekst(d.dagen) + ' in het rooster van ' + pr + ' (' + (d.jaar || '?') + ') en hangt aan niemand' +
    (d.status === 'nieuw' ? ' (je vroeg een nieuwe persoon; de machinekamer maakt die)' : '') + '. Koppel in Waarnemers › Roosternamen koppelen; daarna gaat dit signaal vanzelf dicht.';
}
// wv2297: factuurtoets (§ 4.2). d.vorm: dagen (werkdagen op de factuur), maand (alleen een maand op de factuur), factuurmaand (niets gevonden).
function factuurDagenUitleg(d, pr) {
  const mis = Array.isArray(d.mis) ? d.mis : [];
  const lijst = mis.slice(0, 8).map(dagNL).join(', ') + (mis.length > 8 ? ' en nog ' + (mis.length - 8) : '');
  const maanden = (Array.isArray(d.maanden) ? d.maanden : []).map(maandNL).join(' en ');
  if (d.vorm === 'dagen') return 'Op deze factuur staan ' + dagenTekst(d.aantal).replace(/dag(en)?$/, 'werkdag$1') + '; ' + (mis.length === d.aantal ? (mis.length === 1 ? 'die staat' : 'geen daarvan staat') :
    mis.length + (mis.length === 1 ? ' daarvan staat' : ' daarvan staan')) + ' niet in het rooster van ' + pr + ' bij deze waarnemer (' + lijst + '). Klopt het toch (geruild, avond- of weekenddienst), zet het dan weg met de reden.';
  if (d.vorm === 'maand') return 'Deze factuur gaat over ' + maanden + ', maar deze waarnemer staat dan niet in het rooster van ' + pr + '.';
  return 'Geen werkdagen of periode op de factuur gevonden; in ' + maanden + ' staat deze waarnemer niet in het rooster van ' + pr + '.';
}
function docplanWeg(wat) {
  return { label: 'Wegzetten (met reden)', vereist: ['toelichting'], gevolgen: () => [],
    les: (s, o) => wat(s) + ' weggezet: ' + String(o.toelichting).slice(0, 160) };
}

// Per soort: titel en knoppen. Elke knop: wat hij vraagt (vereist), welke gevolgen F2 uitvoert (declaratief: de kern voert niets uit),
// de les die bij "wat we leerden" verschijnt, en eventueel een sluimertijd (signaal komt dan terug als het probleem blijft).
// wv1415: elke knop bij een terugboeking legt eerst de terugboeking vast (koppeling sepa_terug; bij een niet-exacte terugboeking door de
// knop, diffreview MOET 3) en zet de factuur dan alleen terug als hij netto niet gedekt is en nog op de teruggeboekte batch staat (MOET 2).
function terugGevolgen(s) {
  const d = s.details || {};
  return [{ actie: 'terug_koppelen', transactie: (s.transacties || [])[0], factuur: s.facturen[0] },
    { actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'teruggeboekt', batch: d.batch || null, uitvoerdatum: d.uitvoerdatum || null }];
}
// wv2992: signaal over een POT-afschrift (verzending_mislukt van een boekhouder_afschrift-opdracht): wel details.afschrift, geen factuur.
function isAfschriftSignaal(s) { return !!(s && s.details && s.details.afschrift) && !((s.facturen || []).filter(Boolean).length); }
function afschriftTekst(s) { const p = s.details && s.details.periode; return 'het bankafschrift' + (/^\d{4}-\d{2}$/.test(String(p || '')) ? ' van ' + maandNL(p) : ''); }
// Knoppen die bij dit signaal horen (een knop met geldt(s) = false bestaat voor dit signaal niet).
function knoppenVan(s) { return Object.keys(SIGNALEN[s.soort].knoppen).filter((k) => { const g = SIGNALEN[s.soort].knoppen[k].geldt; return !g || g(s); }); }
const SIGNALEN = {
  geen_factuur: {
    titel: 'Afschrijving zonder factuur',
    knoppen: {
      factuur_uploaden: { label: 'Factuur uploaden', vereist: [], gevolgen: (s) => [{ actie: 'upload_openen', transactie: s.transacties[0] }],
        les: (s) => 'Afschrijving aan ' + naamVan(s) + ' had wel een factuur; die is alsnog geüpload.' },
      is_uitzondering: { label: 'Is een uitzondering', vereist: ['categorie'],
        gevolgen: (s, o) => [{ actie: 'uitzondering_maken', uitzondering: { richting: 'af', rekening: s.eigen_iban, tegenpartij: s.tegenpartij_iban || s.naam, categorie: o.categorie } }],
        les: (s, o) => naamVan(s) + ' is een stroom zonder factuur (' + o.categorie.replace(/_/g, ' ') + '); voortaan geen signaal meer.' },
      alleen_portaal: { label: 'Leverancier "alleen portaal"', vereist: ['leverancier'],
        gevolgen: (s, o) => [{ actie: 'leverancier_bijwerken', leverancier: o.leverancier, veld: 'alleen_portaal', waarde: 1 }],
        les: (s) => naamVan(s) + ' zet facturen alleen in een portaal; daar voortaan zelf ophalen.' },
    },
  },
  dubbel_betaald: {
    titel: 'Dubbel betaald',
    knoppen: {
      zet_op_incasso: { label: 'Zet leverancier op incasso', vereist: [],
        gevolgen: (s) => [{ actie: 'leverancier_bijwerken', leverancier: s.leverancier, veld: 'standaard_betaalwijze', waarde: 'incasso' }],
        les: (s) => naamVan(s) + ' incasseert zelf: voortaan op incasso, niet meer met de hand betalen.' },
      terugvraagtekst: { label: 'Terugvraagtekst kopiëren', vereist: [], gevolgen: (s) => [{ actie: 'tekst_tonen', tekst: terugvraagTekst(s) }],
        les: (s) => 'Dubbele betaling aan ' + naamVan(s) + ' teruggevraagd (tekst gekopieerd; de app mailt niet zelf).' },
      geen_dubbel: { label: 'Geen dubbel', vereist: [], gevolgen: () => [],
        les: (s) => 'Twee betalingen aan ' + naamVan(s) + ' waren geen dubbele betaling.' },
    },
  },
  dubbele_factuur: {
    titel: 'Dubbele factuur',
    knoppen: {
      is_dubbel: { label: 'Is dubbel (archiveren)', vereist: [], gevolgen: () => [],
        les: (s) => naamVan(s) + ' stuurde dezelfde factuur twee keer; de tweede is gearchiveerd.' },
      toch_factuur: { label: 'Toch een factuur', vereist: [], gevolgen: (s) => [{ actie: 'factuur_status', factuur: s.facturen[0], gebeurtenis: 'toch_factuur' }],
        les: (s) => 'Twee facturen van ' + naamVan(s) + ' met zelfde nummer en bedrag waren toch twee facturen.' },
    },
  },
  // wv2992 (David 13-11-2026: "Er blijven 2 signalen staan van de mislukte verzending van de POT"): een signaal over een POT-afschrift
  // (details.afschrift, geen factuur) heeft eigen knoppen. Opnieuw proberen zet hetzelfde afschrift opnieuw klaar (de app toetst eerst dat er
  // geen gelukte of lopende opdracht is: anders dubbel naar de boekhouder); "Weg, al geregeld" sluit zonder gevolg. Terug naar Beoordelen
  // bestaat alleen voor een factuur. Een gelukte latere verzending sluit het signaal zelf (facturen-db.js, afhandeling vervallen).
  verzending_mislukt: {
    titel: 'Verzending mislukt',
    knoppen: {
      opnieuw_proberen: { label: 'Opnieuw proberen', vereist: [],
        gevolgen: (s) => (isAfschriftSignaal(s) ? [{ actie: 'afschrift_opnieuw', afschrift: s.details.afschrift }]
          : [{ actie: 'factuur_status', factuur: s.facturen[0], gebeurtenis: 'opnieuw_proberen' }]),
        les: (s) => (isAfschriftSignaal(s) ? 'Verzending van ' + afschriftTekst(s) + ' opnieuw gestart.' : 'Verzending van een factuur van ' + naamVan(s) + ' opnieuw gestart.') },
      terug_naar_beoordelen: { label: 'Terug naar Beoordelen', vereist: [], geldt: (s) => !isAfschriftSignaal(s),
        gevolgen: (s) => [{ actie: 'factuur_status', factuur: s.facturen[0], gebeurtenis: 'terug_naar_beoordelen' }],
        les: (s) => 'Factuur van ' + naamVan(s) + ' terug naar Beoordelen na een mislukte verzending.' },
      al_geregeld: { label: 'Weg, al geregeld', vereist: [], geldt: (s) => isAfschriftSignaal(s), gevolgen: () => [],
        les: (s) => 'Mislukte verzending van ' + afschriftTekst(s) + ' was al geregeld; signaal weggezet.' },
    },
  },
  incasso_niet_gezien: {
    titel: 'Incasso niet gezien',
    knoppen: {
      toch_zelf_betalen: { label: 'Toch zelf betalen', vereist: [], gevolgen: (s) => [{ actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'toch_zelf_betalen' }],
        les: (s) => naamVan(s) + ' incasseerde niet; deze factuur zelf betaald.' },
      afwachten: { label: 'Afwachten', vereist: [], sluimer_dagen: 14, gevolgen: () => [],
        les: (s) => 'Incasso van ' + naamVan(s) + ' komt later; over twee weken opnieuw kijken.' },
    },
  },
  te_betalen_niet_betaald: {
    titel: 'Te betalen, niet betaald',
    knoppen: {
      // wv3913 (C57): bij een deelbetaling (details.deels) niet naar de betaallijst (die betaalt het hele bedrag; de batch weigert hem ook)
      naar_betaallijst: { label: 'Naar betaallijst', vereist: [], geldt: (s) => !isDeels(s), gevolgen: (s) => [{ actie: 'betaallijst', factuur: s.facturen[0] }],
        les: (s) => 'Factuur van ' + naamVan(s) + ' voorbij de vervaldatum; op de betaallijst gezet.' },
      rest_vervalt: { label: 'Klopt zo (rest vervalt)', vereist: ['toelichting'], geldt: (s) => isDeels(s),
        gevolgen: (s, o) => [{ actie: 'rest_vervalt', factuur: s.facturen[0], toelichting: String(o.toelichting).slice(0, 300) }, { actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'bankmatch' }],
        les: (s, o) => 'Factuur van ' + naamVan(s) + ' deels betaald en zo goed: ' + String(o.toelichting).slice(0, 160) },
      is_al_betaald: { label: 'Is al betaald (koppelen)', vereist: ['transactie'],
        gevolgen: (s, o) => [{ actie: 'koppelen', factuur: s.facturen[0], transactie: o.transactie }, { actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'bankmatch' }],
        les: (s) => 'Betaling aan ' + naamVan(s) + ' was er al maar werd niet herkend; met de hand gekoppeld.' },
    },
  },
  ingevoerd_niet_gezien: {
    titel: 'Ingevoerd, niet gezien',
    knoppen: {
      opnieuw_kijken: { label: 'Opnieuw kijken', vereist: [], sluimer_dagen: 3, gevolgen: () => [],
        les: (s) => 'Betaling aan ' + naamVan(s) + ' nog niet op de bank; over drie dagen opnieuw kijken.' },
      koppelen: { label: 'Koppelen', vereist: ['transactie'],
        gevolgen: (s, o) => [{ actie: 'koppelen', factuur: s.facturen[0], transactie: o.transactie }, { actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'bankmatch' }],
        les: (s) => 'Betaling aan ' + naamVan(s) + ' stond er wel maar werd niet herkend; met de hand gekoppeld.' },
    },
  },
  onbekend_iban: {
    titel: 'Betaald aan onbekend IBAN',
    // fraudesignaal: één knop, met verplichte toelichting; het IBAN wordt hier NOOIT bekend gemaakt (dat gaat alleen via Nagebeld)
    knoppen: {
      uitzoeken: { label: 'Uitzoeken (fraudesignaal)', vereist: ['toelichting'], gevolgen: () => [],
        les: (s, o) => 'Betaling aan ' + naamVan(s) + ' op een onbekend IBAN uitgezocht: ' + String(o.toelichting).slice(0, 160) },
    },
  },
  mogelijk_dubbel_geupload: {
    titel: 'Mogelijk dubbel geüpload',
    knoppen: {
      is_hetzelfde: { label: 'Is hetzelfde', vereist: [], voorwaarde: (s) => (s.details && s.details.te_verwijderen ? null : 'beide posten zijn al gekoppeld; ontkoppel er eerst één'),
        gevolgen: (s) => [{ actie: 'transactie_verwijderen', transactie: s.details.te_verwijderen }],
        les: (s) => 'Dezelfde betaling aan ' + naamVan(s) + ' kwam via twee bestanden binnen; de tweede is weggehaald. Upload per rekening één soort export.' },
      zijn_er_twee: { label: 'Zijn er echt twee', vereist: [], gevolgen: () => [],
        les: (s) => 'Twee gelijke betalingen aan ' + naamVan(s) + ' op één dag waren echt twee betalingen.' },
    },
  },
  // wv1415: de bank boekte een betaling uit een eigen SEPA-batch terug (ontvanger weigerde, rekening opgeheven, naam klopt niet). De factuur
  // staat dan al weer op te betalen; David kiest of hij opnieuw betaalt of dat de leverancier zelf incasseert (gemeten 12-8-2026: een
  // leverancier met incasso stuurde de batchbetaling dezelfde dag terug).
  teruggeboekt: {
    titel: 'Betaling teruggeboekt',
    knoppen: {
      opnieuw_betalen: { label: 'Opnieuw betalen (betaallijst)', vereist: [],
        gevolgen: (s) => terugGevolgen(s).concat([{ actie: 'betaallijst', factuur: s.facturen[0] }]),
        les: (s) => 'De bank boekte een betaling aan ' + naamVan(s) + ' terug; weer op de betaallijst (rekeningnummer eerst nagaan).' },
      leverancier_incasseert: { label: 'Leverancier incasseert', vereist: [],
        gevolgen: (s) => terugGevolgen(s).concat([{ actie: 'betaalspoor', factuur: s.facturen[0], gebeurtenis: 'toch_incasso' }])
          .concat(s.leverancier ? [{ actie: 'leverancier_bijwerken', leverancier: s.leverancier, veld: 'standaard_betaalwijze', waarde: 'incasso' }] : []),
        les: (s) => naamVan(s) + ' stuurde een betaling terug omdat hij zelf incasseert: voortaan op incasso, niet meer zelf betalen.' },
    },
  },
  // wv1326 (David 26-10-2026: "Wat is de gebruikelijke range, en waarbuiten is het afwijkend?"): een regelmatige incasso ruim boven zijn
  // gebruikelijke band (facturen-validatie.afwijkendeIncassos). "Klopt" legt de nieuwe prijs vast: het bedrag telt mee in de band, die dus
  // meeschuift (de band rekt op tot de laatste drie betalingen). "Uitzoeken" vraagt wat David vond; dat bedrag telt daarna niet meer mee.
  afwijkend_bedrag: {
    titel: 'Incasso hoger dan gebruikelijk',
    knoppen: {
      klopt: { label: 'Klopt (nieuwe prijs)', vereist: [], gevolgen: () => [],
        les: (s) => naamVan(s) + ' incasseerde ' + eurTekst(Math.abs(s.bedrag_centen)) + ' (' + bandTekst(s.details) + '); dat klopt: het telt mee in de gebruikelijke band.' },
      uitzoeken: { label: 'Uitzoeken', vereist: ['toelichting'], gevolgen: () => [],
        les: (s, o) => 'Hogere incasso van ' + naamVan(s) + ' uitgezocht: ' + String(o.toelichting).slice(0, 160) },
    },
  },
  // wv2293 (DocPlan § 8.1, David 31-10-2026): de vaste controle rooster ↔ betaling na de bankronde (docplan-controle.js). Alleen de eigenaar.
  // Eén knop: wegzetten met een reden (komt daarna nooit terug: zelfde sleutel). Verdwijnt de oorzaak (betaling binnen, naam gekoppeld), dan
  // sluit de controle het signaal zelf (afhandeling vanzelf_opgelost). Nooit een bericht aan een waarnemer.
  dienst_zonder_betaling: {
    titel: 'Dienst zonder betaling',
    knoppen: { wegzetten: docplanWeg((s) => 'Dienst van ' + naamVan(s) + ' in ' + maandNL((s.details || {}).maand) + ' zonder betaling') },
  },
  betaling_zonder_dienst: {
    titel: 'Betaling zonder dienst',
    knoppen: { wegzetten: docplanWeg((s) => 'Betaling aan ' + naamVan(s) + ' zonder dienst in het rooster') },
  },
  roosternaam_zonder_koppeling: {
    titel: 'Roosternaam zonder persoon',
    knoppen: { wegzetten: docplanWeg((s) => 'Roosternaam ' + naamVan(s) + ' zonder persoon') },
  },
  // wv2297 (DocPlan § 4.2, meetpunt 5): waarnemersfactuur ↔ rooster. Geen blokkade: de factuur loopt gewoon door; dit is alleen een vraag.
  factuur_dagen_afwijkend: {
    titel: 'Factuur wijkt af van het rooster',
    knoppen: { wegzetten: docplanWeg((s) => 'Factuur van ' + naamVan(s) + ' die afwijkt van het rooster') },
  },
  // wv3898 (besluit 2C26): bekende waarnemer op een onbekende rekening. Gaat vanzelf dicht als het IBAN in DocPlan › Rekeningen staat.
  rekening_onbekend: {
    titel: 'Waarnemer op een onbekende rekening',
    knoppen: { wegzetten: docplanWeg((s) => 'Onbekende rekening …' + String((s.details || {}).iban_eind || '') + ' bij ' + naamVan(s)) },
  },
};
const SIGNAAL_SOORTEN = Object.keys(SIGNALEN);

function signaalSleutel(soort, transacties, facturen, extra) {
  return soort + ':' + (transacties || []).slice().sort().join(',') + '|' + (facturen || []).slice().sort().join(',') + (extra ? '|' + extra : '');
}
function maakSignaal(soort, o) {
  const s = Object.assign({ soort, titel: SIGNALEN[soort].titel, transacties: [], facturen: [], status: 'open' }, o);
  // wv1326: sleutel_vast = een eigen sleutel los van de bankregels (afwijkend_bedrag: één signaal per tegenpartij per maand)
  s.sleutel = s.sleutel_vast ? soort + ':' + s.sleutel_vast : signaalSleutel(soort, s.transacties, s.facturen, s.sleutel_extra);
  delete s.sleutel_extra; delete s.sleutel_vast;
  s.knoppen = knoppenVan(s);
  s.alleen_eigenaar = !!s.alleen_eigenaar;
  return s;
}
// Tekst om te kopiëren (de app mailt zelf niet; David of Cynthia verstuurt).
function terugvraagTekst(s) {
  const d = s.details || {};
  return 'Beste ' + naamVan(s) + ',\n\nFactuur ' + (d.nummer || '') + ' van ' + eurTekst(s.bedrag_centen) + ' is twee keer betaald: op ' + dagNL(d.datums && d.datums[0]) +
    ' en op ' + dagNL(d.datums && d.datums[1]) + '. Wilt u het dubbel betaalde bedrag van ' + eurTekst(s.bedrag_centen) + ' terugstorten op de rekening waarvan het is afgeschreven' +
    (s.eigen_iban ? ' (' + s.eigen_iban + ')' : '') + '?\n\nMet vriendelijke groet,';
}

/*
 * Een signaal afhandelen met één van zijn knoppen. → { ok:true, signaal (afgehandeld, met les), gevolgen: [...] } of { ok:false, fout }.
 * De kern voert niets uit: F2 voert de gevolgen uit in dezelfde transactie als het afsluiten. opties: { wie, nu, categorie, leverancier,
 * transactie, toelichting }.
 */
function afhandelSignaal(signaal, knop, opties) {
  opties = opties || {};
  if (!signaal || !SIGNALEN[signaal.soort]) return { ok: false, fout: 'onbekend_signaal' };
  if (signaal.status !== 'open') return { ok: false, fout: 'niet_open' };
  const k = SIGNALEN[signaal.soort].knoppen[knop];
  if (!k) return { ok: false, fout: 'onbekende_knop', reden: signaal.soort + ' kent ' + Object.keys(SIGNALEN[signaal.soort].knoppen).join(', ') };
  if (!opties.wie) return { ok: false, fout: 'wie_ontbreekt' };
  if (typeof opties.nu !== 'string' || !isIsoDatum(opties.nu.slice(0, 10))) return { ok: false, fout: 'nu_ontbreekt' };
  for (const v of k.vereist) if (opties[v] === undefined || opties[v] === null || opties[v] === '') return { ok: false, fout: 'vereist', reden: v };
  if (k.vereist.includes('categorie') && !CATEGORIEEN.includes(opties.categorie)) return { ok: false, fout: 'onbekende_categorie', reden: CATEGORIEEN.join(', ') };
  if (k.vereist.includes('toelichting') && String(opties.toelichting).trim().length < 5) return { ok: false, fout: 'vereist', reden: 'toelichting' };
  if (k.geldt && !k.geldt(signaal)) return { ok: false, fout: 'voorwaarde', reden: 'deze knop hoort niet bij dit signaal' };
  const vw = k.voorwaarde ? k.voorwaarde(signaal) : null;
  if (vw) return { ok: false, fout: 'voorwaarde', reden: vw };
  const af = Object.assign({}, signaal, { status: 'afgehandeld', afhandeling: knop, les: k.les(signaal, opties).slice(0, LES_MAX), wie: opties.wie, wanneer: opties.nu });
  if (k.sluimer_dagen) af.sluimer_tot = plusDagen(opties.nu.slice(0, 10), k.sluimer_dagen);
  return { ok: true, signaal: af, gevolgen: k.gevolgen(signaal, opties) };
}

// Werkdagen (ma–vr) ná a tot en met b.
function werkdagenTussen(a, b) {
  const n = dagenTussen(a, b);
  if (n <= 0) return 0;
  let w = 0;
  for (let i = 1; i <= n; i++) { const dag = new Date(Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10) + i)).getUTCDay(); if (dag !== 0 && dag !== 6) w++; }
  return w;
}
// De n-de werkdag (ma–vr) ná d.
function plusWerkdagen(d, n) {
  let x = d;
  for (let w = 0; w < n;) { x = plusDagen(x, 1); const dag = new Date(x + 'T00:00:00Z').getUTCDay(); if (dag !== 0 && dag !== 6) w++; }
  return x;
}

/*
 * wv2057 (David 30-10-2026: "Jij kan dan attenderen: 'Hej, 29-10 zou zus-en-zo betaald worden, ik zie het niet terug op de bank!'"). De
 * failsafe na het inschieten: een betaling die David invoerde (los of in een SEPA-batch) moet binnen BETAAL_TERMIJN bankwerkdagen na de
 * verwachte datum op de bank staan. Of de bank dat al kan laten zien, meten we per rekening: de laatste boekdatum die binnen is
 * (gemeten 30-10: de zakelijke ABN-rekeningen komen alleen binnen als David een TAB-export uploadt, de POT twee keer per dag via de
 * bankluis, ING en Triodos los). Een latere boeking op dezelfde rekening = de bank is voorbij die dag; geen latere boeking = we weten
 * het nog niet (stand bank_achter, nooit "niet gezien"). Alleen een rekening van de entiteit met controle 1 telt.
 *   dekking: Map(ibanNorm → laatste boekdatum); sepa: batches (zie bankcontrole); rekeningen: [{ iban, entiteit, controle }].
 * → null (niet ingevoerd of geen datum) of { verwacht, termijn_tot, iban (rekening van de batch, anders null), dekking, batch, stand }
 *   stand: 'wacht' (nog binnen de termijn), 'niet_gezien' (de bank is voorbij de termijn en de betaling staat er niet),
 *          'bank_achter' (de termijn is voorbij maar de bank van die rekening is nog niet zo ver bijgewerkt).
 */
const BETAAL_TERMIJN = 2;
// ingevoerd_op is een tijdstip (UTC); de dag telt in Nederland (diffreview wv2057 KAN 11: invoer om 00:30 hoort bij die dag)
function dagNL0(t) {
  const s = String(t || '');
  if (isIsoDatum(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? (isIsoDatum(s.slice(0, 10)) ? s.slice(0, 10) : null) : d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
}
const LOS_VERVAL_MAX = 30, ACTIEF_DAGEN = 60;
function betaalVerwachting(f, o) {
  if (!f || f.betaalspoor !== 'ingevoerd' || !f.ingevoerd_op) return null;
  const ing = dagNL0(f.ingevoerd_op);
  if (!ing) return null;
  const dek = (o && o.dekking) || new Map();
  // de batch waarin hij nu loopt: de laatste met deze factuur en de uitvoerdatum van de factuur
  let batch = null;
  if (isIsoDatum(f.uitvoer_op)) for (const p of (o && o.sepa) || []) if (p.datum === f.uitvoer_op && (p.regels || []).some((x) => x.factuur === f.id)) batch = p;
  let verwacht = isIsoDatum(f.uitvoer_op) && f.uitvoer_op > ing ? f.uitvoer_op : ing;
  // los ingevoerd (diffreview ZOU 3): David kan de betaling in zijn bank op een latere dag zetten. Dan geldt de gekozen betaaldatum, anders de
  // vervaldatum als die binnen 30 dagen na de invoer ligt (later = vrijwel zeker al betaald bij invoer; dan de invoerdag)
  if (!batch && !isIsoDatum(f.uitvoer_op)) {
    if (isIsoDatum(f.betaal_op) && f.betaal_op > verwacht) verwacht = f.betaal_op;
    else if (isIsoDatum(f.vervaldatum) && f.vervaldatum > verwacht && dagenTussen(ing, f.vervaldatum) <= LOS_VERVAL_MAX) verwacht = f.vervaldatum;
  }
  let iban = null, tot = null;
  if (batch) { iban = ibanNorm(batch.eigen_iban); tot = dek.get(iban) || null; }
  // los ingevoerd: van welke rekening weten we niet → alle actieve rekeningen van de entiteit (entiteitDekking)
  else tot = entiteitDekking(f.entiteit, verwacht, o);
  const termijn_tot = plusWerkdagen(verwacht, BETAAL_TERMIJN);
  const stand = tot && tot >= termijn_tot ? 'niet_gezien' : o && isIsoDatum(o.vandaag) && o.vandaag > termijn_tot ? 'bank_achter' : 'wacht';
  return { verwacht, termijn_tot, iban, dekking: tot, batch: batch ? batch.pmtinf_id : null, batch_regels: batch ? batch.regels.length : 0, stand };
}
/*
 * Tot welke dag de bank van een entiteit bijgewerkt is: alle actieve rekeningen van de entiteit (controle 1) moeten voorbij zijn; de minst
 * bijgewerkte telt (diffreview wv2057 ZOU 2: anders vals alarm als de andere rekening verser is). Actief = uitgaande betalingen in het venster
 * (o.actief); zonder die lijst: een boeking in de 60 dagen vóór `verwacht` (natoets ZOU 2). Een actieve rekening zonder gegevens → null (bank
 * achter), ook als een andere rekening wel vers is. Geen actieve rekening → null. Gedeeld door betaalVerwachting en herinneringStand (wv3455).
 */
function entiteitDekking(entiteit, verwacht, o) {
  const dek = (o && o.dekking) || new Map();
  let tot = null;
  for (const r of (o && o.rekeningen) || []) {
    if (r.entiteit !== entiteit || controleVan(r) !== 1) continue;
    const i = ibanNorm(r.iban), d = dek.get(i);
    if (o && o.actief ? !o.actief.has(i) : (!d || dagenTussen(d, verwacht) > ACTIEF_DAGEN)) continue;
    if (!d) return null;
    if (!tot || d < tot) tot = d;
  }
  return tot;
}
/*
 * wv3455 (fase 3 nogbetalen, ontwerp § 4; registerrij nogbetalen-herinnering): wanneer is een betaalverzoek aan Cynthia te laat? De latere van
 * (uiterste betaaldatum) en (dag van het betaalverzoek + 5 werkdagen); zonder uiterste datum: dag van het betaalverzoek + 14 dagen; daarna nog
 * BETAAL_TERMIJN (2) bankwerkdagen. → 'JJJJ-MM-DD' of null.
 */
const HERINNER_NA_MAIL_WERKDAGEN = 5, HERINNER_ZONDER_VERVAL_DAGEN = 14;
function herinneringTermijn(vervaldatum, mailDag) {
  if (!isIsoDatum(mailDag)) return null;
  const na = plusWerkdagen(mailDag, HERINNER_NA_MAIL_WERKDAGEN);
  const basis = isIsoDatum(vervaldatum) ? (vervaldatum > na ? vervaldatum : na) : plusDagen(mailDag, HERINNER_ZONDER_VERVAL_DAGEN);
  return plusWerkdagen(basis, BETAAL_TERMIJN);
}
/*
 * x = { entiteit, termijn }, o = { dekking, actief, rekeningen, vandaag } (zoals betaalVerwachting). → { stand, dekking }:
 *   'wacht' (termijn nog niet voorbij), 'te_laat' (alle actieve rekeningen van de entiteit zijn bijgewerkt tot ná de termijn en de factuur staat
 *   nog open), 'bank_achter' (termijn voorbij, maar een actieve rekening is nog niet zo ver, of de entiteit heeft geen actieve rekening).
 * Bank achter = nooit een herinnering (registerrij: "alleen als de bank van die praktijk is bijgewerkt tot na de termijn").
 */
function herinneringStand(x, o) {
  if (!x || !isIsoDatum(x.termijn) || !o || !isIsoDatum(o.vandaag)) return { stand: 'wacht', dekking: null };
  const tot = entiteitDekking(x.entiteit, x.termijn, o);
  if (!(o.vandaag > x.termijn)) return { stand: 'wacht', dekking: tot };
  return { stand: tot && tot > x.termijn ? 'te_laat' : 'bank_achter', dekking: tot };
}
function dekkingVan(transacties) {
  const m = new Map();
  for (const t of transacties || []) { const i = ibanNorm(t.eigen_iban); if (i && isIsoDatum(t.boekdatum) && (!m.has(i) || t.boekdatum > m.get(i))) m.set(i, t.boekdatum); }
  return m;
}

// Mogelijk dubbel geüpload: zelfde rekening + datum + bedrag + tegenpartij, andere entry_ref, uit verschillende bestanden.
function dubbelGeupload(transacties) {
  const groepen = new Map();
  for (const t of transacties || []) {
    const tp = ibanNorm(t.tegenpartij_iban) || normNaam(t.tegenpartij_naam);
    const k = [t.eigen_iban, t.boekdatum, t.bedrag_centen, tp].join('|');
    if (!groepen.has(k)) groepen.set(k, []);
    groepen.get(k).push(t);
  }
  const paren = [];
  for (const g of groepen.values()) {
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i], b = g[j];
      if (a.entry_ref !== b.entry_ref && a.bestand && b.bestand && a.bestand !== b.bestand) paren.push([a, b]);
    }
  }
  return paren;
}

/*
 * De bankcontrole over de hele stand (puur; F2 roept hem na elke upload en bankluis-ronde aan).
 * inv = { vandaag, transacties, facturen, leveranciers, uitzonderingen, entiteiten, rekeningen, koppelingen, opdrachten, bestaandeSignalen,
 *         afgewezenVoorstellen, koersen, afwijkend (wv1326: kandidaten uit facturen-validatie.afwijkendeIncassos),
 *         ontkoppeld (wv3452: [{ id, transactie, factuur, wanneer }] — door David losgemaakte paren: nooit opnieuw automatisch of als voorstel) }.
 *   transacties: genormaliseerd + { id, bestand, bestand_op? }; facturen: { id, entiteit, leverancier, nummer, kenmerk, incl (centen,
 *   creditnota negatief), valuta, incl_eur?, iban, factuurdatum, vervaldatum, betaalwijze, betaalspoor, status, ingevoerd_op, dubbel_van?,
 *   patientkenmerk?, alleen_eigenaar? }; koppelingen: { transactie, factuur, bron ('auto'|'mens'), methode? }.
 * → { koppelingen (nieuw, bron 'auto'), voorstellen (ter bevestiging, met sleutel), uitzonderingen (toegepast), betaalspoor ('bankmatch'),
 *     signalen (nieuw), heropenen (sleutels van gesluimerde signalen waarvan de sluimer voorbij is en het probleem blijft) }.
 * Automatisch koppelen alleen als de tegenpartij geborgd is (bekend IBAN of incassant van die leverancier) én de zekerheid ≥ 0,8 én er
 * geen gelijkwaardig alternatief is; al het andere wordt een voorstel dat een mens bevestigt.
 */
// Komt een batch-id (PmtInfId) als los stuk in de tekst van de bank voor? Hoofdletterongevoelig; "…-1" telt niet in "…-10" (wv1405).
// wv3912 (C54): storno = bijschrijving van een incasso terug, binnen 10 dagen (zelfde regel als fin-toewijzing en keten-match). Dezelfde tegenpartij:
// beide IBAN's bekend → gelijk; anders hetzelfde incassant-id; anders exact dezelfde (genormaliseerde) naam van minstens 4 tekens.
const STORNO_DAGEN = 10;
function zelfdePartij(a, b) {
  const ia = ibanNorm(a.tegenpartij_iban), ib = ibanNorm(b.tegenpartij_iban);
  if (ia && ib) return ia === ib;
  if (a.incassant_id && b.incassant_id) return String(a.incassant_id).trim().toUpperCase() === String(b.incassant_id).trim().toUpperCase();
  const na = normNaam(a.tegenpartij_naam || ''), nb = normNaam(b.tegenpartij_naam || '');
  return na.length >= 4 && na === nb;
}
function noemtBatchId(tekst, id) {
  if (!tekst || !id) return false;
  const t = String(tekst).toUpperCase(), p = String(id).toUpperCase();
  for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) if (!/[0-9A-Z]/.test(t.charAt(i - 1)) && !/[0-9A-Z]/.test(t.charAt(i + p.length))) return true;
  return false;
}
function bankcontrole(inv) {
  const vandaag = inv && inv.vandaag;
  if (!isIsoDatum(vandaag)) throw new BankWeigering('vandaag', 'vandaag ontbreekt');
  const ctx = { leveranciers: inv.leveranciers || [], uitzonderingen: inv.uitzonderingen || [], entiteiten: inv.entiteiten || [], rekeningen: inv.rekeningen || [], koersen: inv.koersen || {},
    metFacturen: inv.metFacturen ? { ibans: new Set((inv.metFacturen.ibans || []).map(ibanNorm).filter(Boolean)), leveranciers: new Set(inv.metFacturen.leveranciers || []) } : null };
  // wv1360: rekeningen van betaaldiensten en derdengelden (de beller telt per rekening de afschrijvingen met zo'n naam in de hele bankhistorie)
  const verzamelTel = inv.verzamelTel || {}, verzamelNaam = typeof inv.verzamelNaam === 'function' ? inv.verzamelNaam : (n) => VERZAMEL_RE.test(String(n || ''));
  const isVerzamel = (tx, tegen) => (verzamelTel[tegen] || 0) - (verzamelNaam(tx.tegenpartij_naam) ? 1 : 0) > 0 || (!!tx.is_incasso && verzamelNaam(tx.tegenpartij_naam));
  const txs = (inv.transacties || []).slice().sort((a, b) => (a.boekdatum < b.boekdatum ? -1 : a.boekdatum > b.boekdatum ? 1 : String(a.entry_ref).localeCompare(String(b.entry_ref))));
  const facturen = inv.facturen || [];
  const fMap = new Map(facturen.map((f) => [f.id, f]));
  const fPerEnt = new Map();
  for (const f of facturen) { if (!fPerEnt.has(f.entiteit)) fPerEnt.set(f.entiteit, []); fPerEnt.get(f.entiteit).push(f); }
  const txMap = new Map(txs.map((t) => [t.id, t]));
  const betaald = new Map();   // factuur → [{ tx, methode, bron }]
  const txFacturen = new Map();   // tx → [factuur-id's]
  const koppel = (txId, fId, methode, bron) => {
    if (!betaald.has(fId)) betaald.set(fId, []);
    betaald.get(fId).push({ tx: txId, methode: methode || null, bron: bron || null });
    if (!txFacturen.has(txId)) txFacturen.set(txId, []);
    txFacturen.get(txId).push(fId);
  };
  for (const k of inv.koppelingen || []) { koppel(k.transactie, k.factuur, k.methode, k.bron); if (k.volledig === true) betaald.get(k.factuur)[betaald.get(k.factuur).length - 1].volledig = true; }
  // voldaan: de gekoppelde betalingen dekken het bedrag; of een mens koppelde; of de koppeling was een incasso binnen de tolerantie of
  // een valutabetaling (euro tegen vreemde valuta is niet op te tellen); of de factuur zit in een verzamelbetaling (één post voor meer
  // facturen, ook factuur min creditnota: de post dekt dan de groep, niet de factuur los) (diffreview wv798 #2)
  // wv1415: een terugboeking (methode sepa_terug) heft één betaling van die factuur op (bij voorkeur een SEPA-koppeling): die tellen beide niet.
  const TERUG = 'sepa_terug';
  const netto = (fid) => {
    const ks = betaald.get(fid) || [];
    const terug = ks.filter((k) => k.methode === TERUG);
    if (!terug.length) return ks;
    const af = ks.filter((k) => k.methode !== TERUG && txMap.has(k.tx) && txMap.get(k.tx).bedrag_centen < 0);
    const weg = new Set();
    // wv3913 (C57, diffreview): bij voorkeur de betaling met precies het teruggeboekte bedrag (termijn 40 + 60, de 60 terug → 40 betaald), dan
    // een SEPA-koppeling, dan de eerste; zo kloppen "deels betaald" en de rest
    for (const tb of terug) {
      const tbb = txMap.has(tb.tx) ? txMap.get(tb.tx).bedrag_centen : null;
      const vrij = af.filter((k) => !weg.has(k)), gelijk = (k) => tbb !== null && -txMap.get(k.tx).bedrag_centen === tbb, sepa = (k) => /^sepa_/.test(String(k.methode || ''));
      const k = vrij.find((x) => gelijk(x) && sepa(x)) || vrij.find(gelijk) || vrij.find(sepa) || vrij[0];
      if (k) weg.add(k);
    }
    return ks.filter((k) => k.methode !== TERUG && !weg.has(k));
  };
  const heeftTerug = (fid) => (betaald.get(fid) || []).some((k) => k.methode === TERUG);
  const voldaan = (f) => {
    const ks = netto(f.id);
    if (!ks.length) return false;
    // een mens-koppeling telt alleen als volledig als hij dat zegt (termijnbetalingen: de eerste termijn dekt de factuur niet; natoets #3)
    if (ks.some((k) => k.volledig === true || k.methode === 'incasso' || k.methode === 'valuta' || (txFacturen.get(k.tx) || []).length > 1)) return true;
    const som = ks.reduce((s, k) => s + (txMap.has(k.tx) ? -txMap.get(k.tx).bedrag_centen : 0), 0);
    // wv3913 (C57): kwijt_centen = wat David bij deels betaald liet vervallen (Klopt zo)
    return teBetalen(f) > 0 ? som + (Number(f.kwijt_centen) || 0) >= teBetalen(f) : som <= teBetalen(f);
  };
  const isPrive = (f) => !!f && (f.entiteit === 'prive' || !!f.prive || !!f.alleen_eigenaar || !!f.patientkenmerk);
  const eigenaarVan = (tx, fids) => !!(tx && tx.alleen_eigenaar) || (fids || []).some((id) => isPrive(fMap.get(id)));
  const afgewezen = new Set(inv.afgewezenVoorstellen || []);
  // wv3452 (Fable-review M3): een paar dat David losmaakte, koppelt de controle niet opnieuw (ook niet als voorstel of terugboeking); het
  // factuursignaal krijgt na de laatste ontkoppeling een eigen sleutel (een eerder vanzelf gesloten "te betalen, niet betaald" houdt hem anders tegen)
  const losPaar = new Set(), losLaatst = new Map();
  for (const o of inv.ontkoppeld || []) {
    losPaar.add(o.transactie + '|' + o.factuur);
    const w = String(o.wanneer || '').replace(/\D/g, '').slice(0, 17);   // tijdstip, niet het rij-id: een kopie (bankluis-vervanging) geeft geen nieuwe sleutel
    if (w && !(losLaatst.get(o.factuur) >= w)) losLaatst.set(o.factuur, w);
  }
  const los = (txId, fids) => (fids || []).some((fid) => losPaar.has(txId + '|' + fid));
  /*
   * wv3912 (Fable-review facturen-bank H1, besluit C25, David Ja 22-11-2026): de kenmerk-route van "dubbel betaald". Een factuurkenmerk is vaak
   * een klant- of contractnummer dat in elke betaling staat (13 valse meldingen over één abonnementsfactuur, alle maandincasso's van een jaar,
   * alle vóór de factuurdatum). Het kenmerk telt daarom alleen als (1) de betaling niet ruim vóór de factuurdatum ligt (VOORUIT_MARGE), (2) binnen
   * ± 60 dagen van een gekoppelde betaling van die factuur valt, en (3) het kenmerk niet vast is: niet ook het kenmerk van een andere factuur
   * van die leverancier en niet in ≥ 3 afschrijvingen aan die tegenpartij. Het factuurnummer zelf blijft altijd tellen (ook vooruit; wv20-11).
   */
  const vastKenmerk = new Map();
  const kenmerkVast = (f, tx) => {
    if (vastKenmerk.has(f.id)) return vastKenmerk.get(f.id);
    const n = normNummer(f.kenmerk), l = levVan(f.leverancier, ctx), li = levIbans(l), fi = ibanNorm(f.iban);
    let vast = facturen.some((g) => g.id !== f.id && g.entiteit === f.entiteit && f.leverancier && g.leverancier === f.leverancier && normNummer(g.kenmerk) === n);
    if (!vast) {
      const zelf = { kenmerk: f.kenmerk };
      const naar = (t) => { const ti = ibanNorm(t.tegenpartij_iban); if (ti && (ti === fi || li.has(ti))) return true; const lt = leverancierBijTx(t, ctx); return !!(lt && !lt.deel && l && lt.leverancier.id === l.id); };
      vast = txs.filter((t) => t.bedrag_centen < 0 && t.entiteit === tx.entiteit && naar(t) && noemtFactuur(referentieStukken(t), zelf)).length >= KENMERK_VAST;
    }
    vastKenmerk.set(f.id, vast);
    return vast;
  };
  const kenmerkTelt = (tx, f, eerdere) => !vooruitBetaald(tx, f) && eerdere.some((e) => Math.abs(dagenTussen(e.boekdatum, tx.boekdatum)) <= KENMERK_VENSTER) && !kenmerkVast(f, tx);
  /*
   * wv3912 (H2, besluit C25): een echte tweede overboeking zonder factuurnummer. Twee overboekingen (geen incasso: incasso tegen handmatig dekt de
   * regel hierboven al) naar het rekeningnummer van een al voldane factuur, exact zijn bedrag, binnen TWEEDE_VENSTER dagen van een gekoppelde
   * overboeking. Niet als er nog een open factuur met dat bedrag bij die tegenpartij is (dan is het waarschijnlijk die), niet vooruit en niet als
   * de betaling een ander factuurnummer noemt. Vaste maandbedragen (≥ 3 afschrijvingen met dit bedrag aan dit rekeningnummer) liggen ± 28–31
   * dagen uit elkaar: daar telt alleen een tweede binnen TWEEDE_VENSTER_SERIE dagen.
   */
  const serieTel = new Map();
  const isSerie = (tx, tegen, bedrag) => {
    const s = tx.entiteit + '|' + tegen + '|' + bedrag;
    if (!serieTel.has(s)) serieTel.set(s, txs.filter((t) => t.entiteit === tx.entiteit && t.bedrag_centen === -bedrag && ibanNorm(t.tegenpartij_iban) === tegen).length);
    return serieTel.get(s) >= KENMERK_VAST;
  };
  const tweedeOverboeking = (tx, al, ref, tegen) => {
    if (tx.is_incasso || !tegen) return null;
    const bedrag = -tx.bedrag_centen;
    const venster = isSerie(tx, tegen, bedrag) ? TWEEDE_VENSTER_SERIE : TWEEDE_VENSTER;
    return al.find((f) => {
      const l = levVan(f.leverancier, ctx);
      if (teBetalen(f) !== bedrag || !(ibanNorm(f.iban) === tegen || levIbans(l).has(tegen))) return false;
      if (vooruitBetaald(tx, f) || andereFactuurGenoemd(tx, f, ref)) return false;
      const eerdere = netto(f.id).map((k) => txMap.get(k.tx)).filter((e) => e && e.id !== tx.id && e.bedrag_centen < 0 && !e.is_incasso);
      if (!eerdere.some((e) => Math.abs(dagenTussen(e.boekdatum, tx.boekdatum)) <= venster)) return false;
      return !(fPerEnt.get(tx.entiteit) || []).some((g) => g.id !== f.id && !NIET_OPEN.includes(g.status) && !voldaan(g) && teBetalen(g) === bedrag &&
        (ibanNorm(g.iban) === tegen || (!!f.leverancier && g.leverancier === f.leverancier)));
    }) || null;
  };
  const uit = { koppelingen: [], voorstellen: [], uitzonderingen: [], betaalspoor: [], signalen: [], heropenen: [] };
  const signalen = [];
  /*
   * wv1405: batches uit de Facturen-app (inv.sepa: per PmtInf de eigen rekening, uitvoerdatum, totaal en regels). Een afschrijving op die
   * rekening die het batch-id noemt (ABN: PREF → kenmerk) en precies het totaal is, hoort bij alle facturen van dat blok; een losse betaling
   * met de factuur-id als kenmerk (EndToEndId; ABN boekt een blok van één betaling los) bij die ene. Ons eigen kenmerk is de borging, dus
   * automatisch, ook zonder tegenpartij. Noemt de bank het batch-id niet (andere bank, ander exportformaat), dan alleen een voorstel als er
   * precies één blok is met dat totaal op die rekening rond de uitvoerdatum (−3 … +10 dagen) en de regel geen tegenpartij heeft.
   */
  const sepa = (inv.sepa || []).filter((p) => p && p.pmtinf_id && p.eigen_iban && Array.isArray(p.regels) && p.regels.length);
  const sepaKand = (tx) => {
    if (richtingVan(tx) !== 'af' || !sepa.length) return null;
    const bedrag = -tx.bedrag_centen, eigen = ibanNorm(tx.eigen_iban), bank = [tx.kenmerk, tx.omschrijving].filter(Boolean).join(' ');
    const ken = String(tx.kenmerk || '').trim().toLowerCase();
    const bekend = (ids) => ids.every((id) => fMap.has(id) && fMap.get(id).entiteit === tx.entiteit);
    const open = (ids) => bekend(ids) && ids.every((id) => !voldaan(fMap.get(id)));
    const klopt = (x) => teBetalen(fMap.get(x.factuur)) === x.centen;   // de factuur is na de batch niet van bedrag veranderd (diffreview ZOU 5)
    const opRek = sepa.filter((p) => ibanNorm(p.eigen_iban) === eigen);
    for (const p of opRek) {
      const ids = p.regels.map((x) => x.factuur);
      if (bedrag === p.centen && noemtBatchId(bank, p.pmtinf_id)) {
        if (open(ids)) return p.regels.every(klopt) ? kandidaat('sepa_batch', ids.map((id) => fMap.get(id)), 1, tx, { pmtinf_id: p.pmtinf_id })
          : Object.assign(kandidaat('sepa_batch', ids.map((id) => fMap.get(id)), 0.6, tx, { pmtinf_id: p.pmtinf_id }), { ter_bevestiging: true });
        // dezelfde batch nog een keer afgeschreven (twee keer geüpload en ondertekend): dubbel betaald (diffreview ZOU 4)
        if (bekend(ids) && ids.every((id) => voldaan(fMap.get(id)))) return { dubbel: p.regels.map((x) => x.factuur), pmtinf_id: p.pmtinf_id };
      }
      for (const x of p.regels) if (ken && ken === x.factuur && bedrag === x.centen) {
        if (open([x.factuur]) && klopt(x)) return kandidaat('sepa_e2e', [fMap.get(x.factuur)], 1, tx, { pmtinf_id: p.pmtinf_id });
        if (bekend([x.factuur]) && voldaan(fMap.get(x.factuur)) && !(betaald.get(x.factuur) || []).some((k) => k.tx === tx.id)) return { dubbel: [x.factuur], pmtinf_id: p.pmtinf_id };
      }
    }
    // wv2057 (David: "bedrag op de bank wijkt af van de factuur"): de bank noemt ons eigen kenmerk (EndToEndId = factuur-id, of het
    // batch-id), maar het bedrag is anders dan in de batch. Nooit automatisch: een voorstel met het verschil (reden 'bedrag wijkt af'),
    // waar de betaalmelding over gaat. Een batch-id telt alleen als geen regel van die batch dit bedrag of deze EndToEndId heeft (een
    // bank die per regel boekt met het batch-id erbij is geen afwijking van de hele batch).
    for (const p of opRek) for (const x of p.regels) if (ken && ken === x.factuur && bedrag > 0 && bedrag !== x.centen && open([x.factuur])) {
      const k = kandidaat('sepa_e2e', [fMap.get(x.factuur)], 0.6, tx, { pmtinf_id: p.pmtinf_id, verschil_centen: teBetalen(fMap.get(x.factuur)) - bedrag, reden: 'bedrag wijkt af' });
      k.ter_bevestiging = true;
      return k;
    }
    for (const p of opRek) {
      const ids = p.regels.map((x) => x.factuur);
      if (!(bedrag > 0) || bedrag === p.centen || !noemtBatchId(bank, p.pmtinf_id) || p.regels.some((x) => x.factuur === ken || x.centen === bedrag) || !open(ids)) continue;
      const k = kandidaat('sepa_batch', ids.map((id) => fMap.get(id)), 0.6, tx, { pmtinf_id: p.pmtinf_id, verschil_centen: p.centen - bedrag, reden: 'bedrag wijkt af' });
      k.ter_bevestiging = true;
      return k;
    }
    if (tx.tegenpartij_iban || opRek.some((p) => noemtBatchId(bank, p.pmtinf_id))) return null;
    const kan = opRek.filter((p) => p.regels.length > 1 && bedrag === p.centen && isIsoDatum(p.datum) && dagenTussen(p.datum, tx.boekdatum) >= -3 &&
      dagenTussen(p.datum, tx.boekdatum) <= 10 && open(p.regels.map((x) => x.factuur)));
    if (kan.length !== 1) return null;
    const k = kandidaat('sepa_bedrag', kan[0].regels.map((x) => fMap.get(x.factuur)), 0.7, tx, { pmtinf_id: kan[0].pmtinf_id });
    k.ter_bevestiging = true;
    return k;
  };
  /*
   * Ronde T (wv1415, vóór ronde 0): terugboekingen van eigen batchregels. Een bijschrijving op de rekening van een batch die de factuur-id
   * noemt (ABN: "/TRTP/SEPA Terugboeking/…/RTRN/<reden>/REMI/…/EREF/<EndToEndId>", EREF → kenmerk; de afschrift-CSV zet hem los achter de
   * omschrijving; gemeten 27-10 op een batch van 12-8-2026). Bedrag precies dat van de regel en (als de bank hem noemt) de rekening van de
   * ontvanger: koppeling sepa_terug, die één betaling van die factuur opheft. Klopt het bedrag of de rekening niet, dan alleen het signaal
   * (David beslist met de knop). Nooit vóór de uitvoerdatum − 3 dagen; hooguit één terugboeking per batch waar de factuur in zat (een
   * tweede gelijke bijschrijving is een dubbele upload). Eerst, zodat ronde 0 en 1 de netto-stand zien; het betaalspoor volgt pas na ronde 1
   * uit de eindstand (diffreview wv1415 MOET 1).
   */
  const terugKand = (tx) => {
    if (richtingVan(tx) !== 'bij' || !sepa.length) return null;
    const eigen = ibanNorm(tx.eigen_iban), ken = String(tx.kenmerk || '').trim().toLowerCase(), tegen = ibanNorm(tx.tegenpartij_iban);
    let best = null;
    for (const p of sepa) {
      if (ibanNorm(p.eigen_iban) !== eigen || (isIsoDatum(p.datum) && dagenTussen(p.datum, tx.boekdatum) < -3)) continue;
      for (const x of p.regels) {
        if (!(ken === x.factuur || noemtBatchId(tx.omschrijving, x.factuur))) continue;
        const f = fMap.get(x.factuur);
        if (!f || f.entiteit !== tx.entiteit) continue;
        if (best && !(isIsoDatum(p.datum) && (!isIsoDatum(best.datum) || p.datum > best.datum))) continue;   // de laatste batch met deze factuur
        best = { factuur: x.factuur, pmtinf_id: p.pmtinf_id, datum: p.datum, centen: x.centen,
          exact: tx.bedrag_centen === x.centen && (!tegen || !x.iban || tegen === ibanNorm(x.iban)) };
      }
    }
    return best;
  };
  const batchesVan = (fid) => sepa.filter((p) => p.regels.some((x) => x.factuur === fid)).length;
  const sepaAf = new Set();   // posten die hier al een signaal krijgen (dubbel uitgevoerde batch, niet-exacte terugboeking): niet ook nog iets anders
  const terugKand0 = [];   // { tx, k }: kandidaten voor het signaal, beoordeeld na ronde 1
  const nieuwTerug = new Map();   // factuur → batchregel (k) van een terugboeking die deze ronde gekoppeld werd
  for (const tx of txs) {
    if (richtingVan(tx) !== 'bij') continue;
    const k = terugKand(tx);
    if (!k || los(tx.id, [k.factuur])) continue;
    const al = txFacturen.get(tx.id) || [];
    const eigen = (betaald.get(k.factuur) || []).some((e) => e.tx === tx.id && e.methode === TERUG);
    if (al.length && !eigen) continue;   // met de hand aan iets anders gekoppeld: daar blijft hij
    if (!eigen) {
      if (!k.exact) { sepaAf.add(tx.id); terugKand0.push({ tx, k }); continue; }
      if ((betaald.get(k.factuur) || []).filter((e) => e.methode === TERUG).length >= batchesVan(k.factuur)) continue;   // al opgeheven (ZOU 2)
      uit.koppelingen.push({ transactie: tx.id, factuur: k.factuur, bron: 'auto', methode: TERUG, zekerheid: 1, alleen_eigenaar: eigenaarVan(tx, [k.factuur]) });
      koppel(tx.id, k.factuur, TERUG, 'auto');
      nieuwTerug.set(k.factuur, k);
    }
    terugKand0.push({ tx, k });
  }
  const naTerug = new Set();   // facturen met een terugboeking die deze ronde een koppeling kregen: spoor pas na ronde 1

  // Ronde 0: eigen batches (vóór ronde 1: zo pakt geen andere regel een factuur uit een batch die de bank als één post boekte)
  for (const tx of txs) {
    if (txFacturen.has(tx.id)) continue;
    const k = sepaKand(tx);
    if (k && k.dubbel) {
      sepaAf.add(tx.id);
      for (const fid of k.dubbel) {
        const f = fMap.get(fid), l = levVan(f.leverancier, ctx);
        const eerdere = (betaald.get(fid) || []).map((x) => txMap.get(x.tx)).filter(Boolean);
        signalen.push(maakSignaal('dubbel_betaald', { transacties: eerdere.map((e) => e.id).concat([tx.id]), facturen: [fid], eigen_iban: tx.eigen_iban, entiteit: tx.entiteit,
          naam: l ? l.naam : null, leverancier: f.leverancier || null, bedrag_centen: teBetalen(f), datum: tx.boekdatum, alleen_eigenaar: !!tx.alleen_eigenaar || isPrive(f),
          details: { nummer: f.nummer, datums: eerdere.map((e) => e.boekdatum).concat([tx.boekdatum]), batch: k.pmtinf_id } }));
      }
      continue;
    }
    if (!k || k.ter_bevestiging || los(tx.id, k.facturen)) continue;
    const eigenaar = eigenaarVan(tx, k.facturen);
    for (const fid of k.facturen) {
      uit.koppelingen.push({ transactie: tx.id, factuur: fid, bron: 'auto', methode: k.methode, zekerheid: k.zekerheid, alleen_eigenaar: eigenaar });
      koppel(tx.id, fid, k.methode, 'auto');
      const f = fMap.get(fid);
      if (heeftTerug(fid)) { naTerug.add(fid); continue; }   // wv1415: spoor pas na ronde 1, uit de netto-eindstand
      if (f && f.betaalspoor && f.betaalspoor !== 'betaald_gezien') uit.betaalspoor.push({ factuur: fid, gebeurtenis: 'bankmatch', van: f.betaalspoor, naar: 'betaald_gezien' });
    }
  }
  const bestaandOpen = new Set((inv.bestaandeSignalen || []).filter((s) => s.status === 'open').map((s) => s.sleutel));
  const bestaandSleutel = new Set((inv.bestaandeSignalen || []).map((s) => s.sleutel));

  const voorgesteld = new Set();
  const wensen = [];

  // Ronde 1: alleen de zekere koppelingen (geborgde tegenpartij, ≥ 0,8, geen gelijkwaardig alternatief). Zo hangt "dubbel betaald" niet
  // af van de volgorde in het bestand: een incasso die maar net binnen de tolerantie valt, ziet in ronde 2 de exacte handbetaling al
  // gekoppeld staan (natoets wv798 #1).
  const ronde1 = (tx) => {
    if (txFacturen.has(tx.id) || uitzonderingVoor(tx, ctx)) return;
    const kand = matchTransactie(tx, (fPerEnt.get(tx.entiteit) || []).filter((f) => !voldaan(f)), ctx).filter((x) => !los(tx.id, x.facturen));
    const k = kand[0];
    if (!k || k.ter_bevestiging) return;
    if (!k.facturen.every((fid) => fMap.has(fid) && (tegenpartijGeborgd(tx, fMap.get(fid), ctx) || eigenBetaling(tx, fMap.get(fid), k, ctx) ||
      voorafBetaaldBewijs(tx, fMap.get(fid), k, ctx)))) return;
    if (kand[1] && kand[1].zekerheid >= k.zekerheid - 0.05 && kand[1].facturen.join() !== k.facturen.join()) return;
    const eigenaar = eigenaarVan(tx, k.facturen);
    for (const fid of k.facturen) {
      uit.koppelingen.push({ transactie: tx.id, factuur: fid, bron: 'auto', methode: k.methode, zekerheid: k.zekerheid, alleen_eigenaar: eigenaar });
      koppel(tx.id, fid, k.methode, 'auto');
      const f = fMap.get(fid);
      if (heeftTerug(fid)) { naTerug.add(fid); continue; }   // wv1415: spoor pas na ronde 1, uit de netto-eindstand
      if (f && f.betaalspoor && f.betaalspoor !== 'betaald_gezien') uit.betaalspoor.push({ factuur: fid, gebeurtenis: 'bankmatch', van: f.betaalspoor, naar: 'betaald_gezien' });
    }
  };
  txs.forEach(ronde1);

  /*
   * wv3912 (Fable-review facturen-bank M3, besluit C54, David Ja 22-11-2026): een teruggeboekte incasso (storno). Dezelfde regel als
   * fin-toewijzing en keten-match: een bijschrijving van precies het bedrag van een gekoppelde incasso, van dezelfde tegenpartij (IBAN, anders
   * incassant-id, anders exact dezelfde naam), op dezelfde eigen rekening, binnen STORNO_DAGEN na die incasso. Dan een koppeling sepa_terug
   * (heft die betaling op, zoals bij een eigen batch), het spoor uit de eindstand (betaald_gezien → te_betalen; stond hij nog niet op betaald,
   * dan blijft het spoor) en het signaal Teruggeboekt. Een her-incasso koppelt daarna gewoon (ronde 1 nog eens voor wat nu open is), zonder vals
   * "dubbel betaald". Niet bij een bijschrijving die al ergens aan hangt, een open creditnota met dat bedrag (geld terug op een creditnota), een
   * eerdere losmaking door David, of een incasso die meer facturen tegelijk betaalde.
   */
  const stornoAf = new Set();
  const stornoRonde = () => {
  let stornoNieuw = 0;
  for (const b of txs) {
    if (richtingVan(b) !== 'bij' || txFacturen.has(b.id) || sepaAf.has(b.id)) continue;
    let kand = txs.filter((t) => t.is_incasso && t.bedrag_centen === -b.bedrag_centen && t.entiteit === b.entiteit && ibanNorm(t.eigen_iban) === ibanNorm(b.eigen_iban) &&
      !stornoAf.has(t.id) && t.boekdatum <= b.boekdatum && dagenTussen(t.boekdatum, b.boekdatum) <= STORNO_DAGEN && zelfdePartij(t, b) &&
      (txFacturen.get(t.id) || []).length === 1 && netto(txFacturen.get(t.id)[0]).some((k) => k.tx === t.id));
    // Codex MOET (ronde 2): meer incasso's van verschillende facturen passen → alleen als de terugboeking precies één van die facturen noemt; anders
    // niets (niet gokken welke factuur weer te betalen wordt)
    const fidsVan = (lijst) => new Set(lijst.map((t) => txFacturen.get(t.id)[0]));
    if (fidsVan(kand).size > 1) { const ref = referentieStukken(b); kand = kand.filter((t) => noemtVia(ref, fMap.get(txFacturen.get(t.id)[0]) || {}) === 'nummer'); }
    if (fidsVan(kand).size !== 1) continue;
    const a = kand[kand.length - 1];
    const fid = txFacturen.get(a.id)[0], f = fMap.get(fid);
    if (!f || los(b.id, [fid])) continue;
    if ((fPerEnt.get(b.entiteit) || []).some((g) => isCreditnota(g) && teBetalen(g) === -b.bedrag_centen && !voldaan(g) && (!!f.leverancier && g.leverancier === f.leverancier))) continue;
    stornoAf.add(a.id);
    uit.koppelingen.push({ transactie: b.id, factuur: fid, bron: 'auto', methode: TERUG, zekerheid: 1, alleen_eigenaar: eigenaarVan(b, [fid]) });
    koppel(b.id, fid, TERUG, 'auto');
    uit.betaalspoor = uit.betaalspoor.filter((x) => !(x.factuur === fid && x.gebeurtenis === 'bankmatch'));   // een bankmatch van deze ronde vervalt
    const k = { factuur: fid, pmtinf_id: null, datum: null, centen: -a.bedrag_centen, exact: true, storno: { incasso: a.id, incasso_datum: a.boekdatum } };
    nieuwTerug.set(fid, k);
    terugKand0.push({ tx: b, k });
    stornoNieuw++;
  }
  return stornoNieuw;
  };
  // incasso → storno → her-incasso → nog een storno in één upload (Codex MOET 4): herhalen tot er geen nieuwe storno meer is (elke ronde verbruikt
  // minstens één bijschrijving, dus dit eindigt)
  while (stornoRonde()) txs.forEach(ronde1);

  /*
   * wv1415: één spoorbesluit per factuur met een terugboeking, uit de eindstand van deze ronde en steeds vanaf het opgeslagen spoor (zo
   * hangt het niet af van de volgorde in het bestand): netto gedekt → bankmatch; niet gedekt en deze ronde teruggeboekt → weer te betalen
   * (vanaf ingevoerd alleen als de factuur nog op de teruggeboekte batch staat, niet als hij intussen in een nieuwe batch zit of na
   * Ongedaan met de hand is ingevoerd: uitvoer_op leeg; natoets wv1415). Het signaal
   * alleen als de factuur niet al opnieuw betaald is, of als de terugboeking niet exact klopte.
   */
  for (const fid of new Set([...naTerug, ...nieuwTerug.keys()])) {
    const f = fMap.get(fid);
    if (!f || !f.betaalspoor) continue;
    if (voldaan(f)) { if (f.betaalspoor !== 'betaald_gezien') uit.betaalspoor.push({ factuur: fid, gebeurtenis: 'bankmatch', van: f.betaalspoor, naar: 'betaald_gezien' }); continue; }
    const k = nieuwTerug.get(fid);
    if (k && (f.betaalspoor === 'betaald_gezien' || (!k.storno && f.betaalspoor === 'ingevoerd' && f.uitvoer_op === k.datum)))
      uit.betaalspoor.push({ factuur: fid, gebeurtenis: 'teruggeboekt', van: f.betaalspoor, naar: 'te_betalen' });
  }
  const terugSig = new Map();   // factuur → sleutels van zijn terugboekingssignalen (factuursignalen wachten zolang er één open staat)
  for (const { tx, k } of terugKand0) {
    const f = fMap.get(k.factuur), l = levVan(f.leverancier, ctx);
    if (k.exact && voldaan(f)) continue;   // al opnieuw betaald: niets te doen
    const s = maakSignaal('teruggeboekt', { transacties: [tx.id], facturen: [k.factuur], eigen_iban: tx.eigen_iban, entiteit: tx.entiteit, naam: l ? l.naam : tx.tegenpartij_naam,
      leverancier: f.leverancier || null, tegenpartij_iban: tx.tegenpartij_iban, bedrag_centen: tx.bedrag_centen, datum: tx.boekdatum, alleen_eigenaar: !!tx.alleen_eigenaar || isPrive(f),
      details: Object.assign({ nummer: f.nummer, batch: k.pmtinf_id, uitvoerdatum: k.datum, verwacht_centen: k.centen, automatisch: k.exact }, k.storno ? { storno: k.storno } : {}) });
    signalen.push(s);
    terugSig.set(k.factuur, (terugSig.get(k.factuur) || []).concat([s.sleutel]));
  }

  // Dubbel geüpload: welke post gaat bij "Is hetzelfde" weg? Die krijgt in ronde 2 geen eigen voorstel of signaal ernaast (natoets #7).
  // F2 sluit bij transactie_verwijderen ook de open signalen en voorstellen van die post.
  const getal = (x) => (x !== undefined && x !== null && /^\d+$/.test(String(x)) ? Number(x) : null);
  const jonger = (x, y) => {
    if (x.bestand_op && y.bestand_op) return String(x.bestand_op) > String(y.bestand_op);
    const gx = getal(x.bestand), gy = getal(y.bestand);
    if (gx !== null && gy !== null) return gx > gy;   // "10" is jonger dan "9" (natoets #6)
    return String(x.bestand) > String(y.bestand);
  };
  const dubbelParen = dubbelGeupload(txs).map(([a, b]) => {
    const volgorde = jonger(a, b) ? [a, b] : [b, a];
    const weg = volgorde.find((t) => !txFacturen.has(t.id)) || null;
    return { a, b, weg };
  });
  const overslaan = new Set(dubbelParen.map((p) => p.weg && p.weg.id).filter(Boolean));

  // Ronde 2: wat over is → fraudesignaal, uitzondering, voorstel, dubbel betaald of geen factuur
  for (const tx of txs) {
    if (txFacturen.has(tx.id) || overslaan.has(tx.id) || sepaAf.has(tx.id)) continue;
    const lt = leverancierBijTx(tx, ctx);
    const tegen = ibanNorm(tx.tegenpartij_iban);
    const lv = lt && !lt.deel ? lt : null;   // wv2047: een deel van de naam zet geen leverancier op een signaal
    const basis = { transacties: [tx.id], eigen_iban: tx.eigen_iban, entiteit: tx.entiteit, naam: lv ? lv.leverancier.naam : tx.tegenpartij_naam,
      tegenpartij_iban: tx.tegenpartij_iban, bedrag_centen: tx.bedrag_centen, datum: tx.boekdatum, alleen_eigenaar: !!tx.alleen_eigenaar, leverancier: lv ? lv.leverancier.id : null };
    // betaald aan onbekend IBAN: de tegenpartij is een bekende leverancier (incassant of exacte naam), het IBAN niet. wv2047: nooit op een
    // deel van de naam (NAK Huisartsenzorg ≠ CV Huisartsenzorg). Vóór de uitzonderingen,
    // zodat een uitzondering op naam het fraudesignaal nooit uitzet (diffreview wv798 #13). wv1360: niet als die rekening al eerder als
    // betaaldienst of derdengeldenrekening betaald werd ("X via Mollie", PayPal, Amazon Payments …), of bij een incasso van zo'n dienst:
    // dat rekeningnummer is niet van X (archieftoets: anders ± 8 loze meldingen per maand).
    if (richtingVan(tx) === 'af' && tegen && lt && lt.via !== 'iban' && !lt.deel && levIbans(lt.leverancier).size && !eigenIbanMap(ctx).has(tegen)
      && !isVerzamel(tx, tegen)) {
      signalen.push(maakSignaal('onbekend_iban', Object.assign({}, basis, { details: { via: lt.via } })));
    }
    const u = uitzonderingVoor(tx, ctx);
    if (u) { uit.uitzonderingen.push(Object.assign({ transactie: tx.id, alleen_eigenaar: !!tx.alleen_eigenaar }, u)); continue; }
    // eerst: is dit een tweede betaling van een al voldane factuur? (zelf betaald én geïncasseerd, of hetzelfde factuurnummer opnieuw)
    if (richtingVan(tx) === 'af') {
      const ref = referentieStukken(tx);
      const bedrag = -tx.bedrag_centen;
      const al = (fPerEnt.get(tx.entiteit) || []).filter((f) => {
        if (!voldaan(f) || NIET_OPEN.includes(f.status) || !(teBetalen(f) > 0)) return false;
        const incassoSpel = tx.is_incasso || (betaald.get(f.id) || []).some((k) => k.methode === 'incasso');
        const tol = incassoSpel ? incassoTolerantie(levVan(f.leverancier, ctx), teBetalen(f)) : 0;   // incasso: binnen de tolerantie (natoets #1)
        return Math.abs(teBetalen(f) - bedrag) <= tol;
      });
      const dubbel = al.find((f) => {
        const l = levVan(f.leverancier, ctx);
        const zelfdeLev = !!(l && ((lv && lv.leverancier.id === l.id) || (tegen && levIbans(l).has(tegen))));
        if (!zelfdeLev) return false;   // een factuurnummer alleen is niet genoeg: "1001" komt bij veel leveranciers voor (diffreview wv798 #1)
        const eerdere = (betaald.get(f.id) || []).map((k) => txMap.get(k.tx)).filter(Boolean);
        const via = noemtVia(ref, f);
        if (via === 'nummer') return true;
        if (via === 'kenmerk' && kenmerkTelt(tx, f, eerdere)) return true;
        // ander soort betaling (handmatig vs incasso) aan dezelfde leverancier binnen 60 dagen: het klassieke "zelf betaald én geïncasseerd"
        return eerdere.some((e) => e.is_incasso !== tx.is_incasso && Math.abs(dagenTussen(e.boekdatum, tx.boekdatum)) <= 60);
      }) || tweedeOverboeking(tx, al, ref, tegen);
      if (dubbel) {
        const eerdere = (betaald.get(dubbel.id) || []).map((k) => txMap.get(k.tx)).filter(Boolean);
        signalen.push(maakSignaal('dubbel_betaald', Object.assign({}, basis, {
          transacties: eerdere.map((e) => e.id).concat([tx.id]), facturen: [dubbel.id], leverancier: dubbel.leverancier || basis.leverancier,
          naam: (levVan(dubbel.leverancier, ctx) || {}).naam || basis.naam, bedrag_centen: teBetalen(dubbel),
          alleen_eigenaar: basis.alleen_eigenaar || isPrive(dubbel), details: { nummer: dubbel.nummer, datums: eerdere.map((e) => e.boekdatum).concat([tx.boekdatum]) },
        })));
        continue;
      }
    }
    // wv1317: eerst alle wensen verzamelen; daarna krijgt elke factuur hooguit één open voorstel (de beste betaling, dan de dichtstbijzijnde)
    const sk = sepaKand(tx);
    const kand = (sk && !sk.dubbel && sk.ter_bevestiging ? [sk] : []).concat(matchTransactie(tx, (fPerEnt.get(tx.entiteit) || []).filter((f) => !voldaan(f)), ctx))
      .map((k) => Object.assign({ sleutel: voorstelSleutel(tx.id, k.facturen) }, k)).filter((k) => !afgewezen.has(k.sleutel) && !los(tx.id, k.facturen));
    if (kand.length) { wensen.push({ tx, kand, basis }); continue; }
    // wv2260: inv.geen_factuur_signaal === false (facturen.js ZONDER_FACTUUR) maakt geen "afschrijving zonder factuur" meer; zonder vlag ongewijzigd
    if (inv.geen_factuur_signaal !== false && richtingVan(tx) === 'af' && dagenTussen(tx.boekdatum, vandaag) > 7) signalen.push(maakSignaal('geen_factuur', basis));
  }
  // afstand tot de periode van de factuur: 0 tussen factuur- en vervaldatum, anders tot de dichtstbijzijnde grens (diffreview wv1317 ZOU 4)
  const afstandVan = (w) => {
    const f = fMap.get(w.kand[0].facturen[0]) || {}, d = w.tx.boekdatum;
    const van = isIsoDatum(f.factuurdatum) ? f.factuurdatum : null, tot = isIsoDatum(f.vervaldatum) ? f.vervaldatum : van;
    if (!van && !tot) return 9999;
    if (van && d < van) return dagenTussen(d, van);
    if (tot && d > tot) return dagenTussen(tot, d);
    return 0;
  };
  wensen.sort((a, b) => b.kand[0].zekerheid - a.kand[0].zekerheid || afstandVan(a) - afstandVan(b) || (a.tx.boekdatum < b.tx.boekdatum ? -1 : a.tx.boekdatum > b.tx.boekdatum ? 1 : 0) ||
    String(a.tx.id).localeCompare(String(b.tx.id)));
  const bezet = new Set();
  for (const { tx, kand, basis } of wensen) {
    const k = kand.find((x) => x.facturen.every((fid) => !bezet.has(fid)));
    if (k) {
      const geborgd = k.facturen.every((fid) => fMap.has(fid) && tegenpartijGeborgd(tx, fMap.get(fid), ctx));
      const alt = (k.alternatieven || []).filter((fid) => !bezet.has(fid) && !k.facturen.includes(fid));
      const alle = k.facturen.concat(alt);
      uit.voorstellen.push(Object.assign({ transactie: tx.id }, k, { alternatieven: alt.length ? alt : undefined, ter_bevestiging: true, tegenpartij_geborgd: geborgd,
        alleen_eigenaar: eigenaarVan(tx, alle) }));
      k.facturen.forEach((f) => bezet.add(f));
      alle.forEach((f) => voorgesteld.add(f));   // ook de alternatieven: een mens kiest, geen vals signaal ernaast
      continue;
    }
    // elke kandidaat-factuur is al voorgesteld bij een betere betaling: geen voorstel en ook (nog) geen "geen factuur" — wijst David de
    // winnaar af, dan krijgt deze betaling bij de volgende controle het voorstel; bevestigt hij, dan volgt het signaal vanzelf (ZOU 4)
  }

  // signalen per factuur — alleen voor entiteiten waarvan de app een bank ziet (rekening met controle 1); Privé-regels worden niet
  // opgeslagen, dus daar zou elk signaal vals zijn (diffreview wv798 #12)
  const zichtbaar = new Set((ctx.rekeningen || []).filter((r) => controleVan(r) === 1).map((r) => r.entiteit));
  const dekking = dekkingVan(txs);   // wv2057: per eigen rekening de laatste boekdatum die binnen is
  const actief = new Set(txs.filter((t) => t.bedrag_centen < 0).map((t) => ibanNorm(t.eigen_iban)).filter(Boolean));   // natoets ZOU 2
  const gekoppeld = (f) => netto(f.id).length > 0 || voorgesteld.has(f.id);
  // wv3913 (C57, Fable-review M5): deels betaald = netto een betaling gekoppeld die de factuur niet dekt (en geen voorstel open); dan wel een
  // restsignaal ("te betalen, niet betaald" met details.deels en de rest als bedrag), met een eigen sleutel per set deelbetalingen
  const deelsVan = (f) => {
    const ks = netto(f.id);
    if (!ks.length || voorgesteld.has(f.id) || voldaan(f) || !(teBetalen(f) > 0) || f.betaalspoor === 'betaald_gezien') return null;
    const som = ks.reduce((x, k) => x + (txMap.has(k.tx) ? -txMap.get(k.tx).bedrag_centen : 0), 0);
    // sleutel = de hele set netto deelbetalingen (diffreview MOET 2: een extra post met een oudere boekdatum is ook een nieuwe gebeurtenis)
    const set = [...new Set(ks.map((k) => k.tx))].sort();
    // eigen: een meegetelde bankpost is alleen voor de eigenaar → het restsignaal ook (de bedragen staan erin; diffreview ronde 7)
    const eigen = ks.some((k) => txMap.has(k.tx) && !!txMap.get(k.tx).alleen_eigenaar);
    return set.length ? { betaald_centen: som, rest_centen: teBetalen(f) - som - (Number(f.kwijt_centen) || 0), set: set.join(','), eigen } : null;
  };
  for (const f of facturen) {
    const deels = NIET_OPEN.includes(f.status) ? null : deelsVan(f);
    if (NIET_OPEN.includes(f.status) || (gekoppeld(f) && !deels) || f.entiteit === 'prive' || !zichtbaar.has(f.entiteit)) continue;
    // een creditnota vraagt geen betaling: nooit "te betalen, niet betaald" (wv855, overdracht F3 #1; "incasso niet gezien" bestaat sinds wv3981 niet meer)
    if (f.soort === 'creditnota' || (Number.isSafeInteger(Number(f.incl)) && Number(f.incl) < 0)) continue;
    // wv1415: na een terugboeking spreekt eerst dat signaal; is het afgehandeld, dan het gewone factuursignaal met een eigen sleutel (een
    // eerder afgehandeld "te betalen, niet betaald" van vóór de batch houdt het anders tegen; grondwet 10 telt per gebeurtenis)
    const terug = (betaald.get(f.id) || []).filter((k) => k.methode === TERUG).map((k) => txMap.get(k.tx)).filter(Boolean)
      .sort((a, b) => (a.boekdatum < b.boekdatum ? -1 : a.boekdatum > b.boekdatum ? 1 : String(a.id).localeCompare(String(b.id)))).map((t) => t.id);
    if ((terugSig.get(f.id) || []).some((sl) => bestaandOpen.has(sl) || !bestaandSleutel.has(sl))) continue;
    const l = levVan(f.leverancier, ctx);
    const basis = { facturen: [f.id], entiteit: f.entiteit, naam: l ? l.naam : null, leverancier: f.leverancier || null, bedrag_centen: teBetalen(f) - (Number(f.kwijt_centen) || 0),   // wv3913: min wat vervallen is
      datum: f.vervaldatum || null, alleen_eigenaar: isPrive(f),
      sleutel_extra: [terug.length ? 'na_terug=' + terug[terug.length - 1] : '', losLaatst.has(f.id) ? 'na_los=' + losLaatst.get(f.id) : ''].filter(Boolean).join(';') || undefined };
    let verval = f.vervaldatum && isIsoDatum(f.vervaldatum) ? f.vervaldatum : (f.factuurdatum && isIsoDatum(f.factuurdatum) ? plusDagen(f.factuurdatum, 14) : null);
    // wv1415 (diffreview ZOU 3): na een terugboeking telt de termijn opnieuw, vanaf twee weken na de terugboeking
    if (terug.length) { const tb = plusDagen(txMap.get(terug[terug.length - 1]).boekdatum, 14); if (!verval || tb > verval) verval = tb; }
    if (deels) {
      if (['te_betalen', 'ingevoerd', 'incasso_verwacht'].includes(f.betaalspoor) && verval && vandaag > verval)
        signalen.push(maakSignaal('te_betalen_niet_betaald', Object.assign({}, basis, { bedrag_centen: deels.rest_centen, alleen_eigenaar: basis.alleen_eigenaar || deels.eigen,
          sleutel_extra: [basis.sleutel_extra, 'deels=' + deels.set].filter(Boolean).join(';'),
          details: { nummer: f.nummer, deels: { betaald_centen: deels.betaald_centen, rest_centen: deels.rest_centen, factuur_centen: teBetalen(f) }, verval } })));
      continue;
    }
    // wv3981 (David 23-11-2026: "Ik wil geen waarschuwingen dat iemand niet incasseert - dat is hun probleem; ze incasseren altijd rond de 17e tot
    // 23e, geduld dus"): een incasso_verwacht-factuur geeft geen signaal "incasso niet gezien" meer (de soort blijft bestaan voor oude rijen;
    // facturen.js sluit de open ones met afhandeling niet_meer_gemeld)
    if (f.betaalspoor === 'te_betalen' && verval && vandaag > verval) signalen.push(maakSignaal('te_betalen_niet_betaald', basis));
    // wv1405: een betaling die in een batch met een latere uitvoerdatum staat, telt pas vanaf die datum (anders een vals signaal per regel).
    // wv2057: niet meer "> 5 werkdagen na vandaag" maar op de bank zelf: de rekening is bijgewerkt tot ná de termijn (2 bankwerkdagen) en de
    // betaling staat er niet. Zonder verse bankgegevens geen signaal (de lijst in Betalen zegt dan "bank nog niet zo ver"). De datum hoort in
    // de sleutel: na Ongedaan en opnieuw invoeren is het een nieuwe gebeurtenis (grondwet 10 telt per gebeurtenis).
    else if (f.betaalspoor === 'ingevoerd') {
      const v = betaalVerwachting(f, { dekking, actief, sepa, rekeningen: ctx.rekeningen, vandaag });
      // diffreview ZOU 4: staat er voor deze factuur al een open "niet gezien" (ook met een oudere sleutel), dan geen tweede ernaast
      const pre = 'ingevoerd_niet_gezien:|' + f.id;
      // natoets ZOU 1: alleen een oude sleutel (zonder datum) houdt tegen; een open signaal met een andere datum sluit facturen.js (niet_meer_ingevoerd)
      const alOpen = [...bestaandOpen].some((sl) => (sl === pre || sl.indexOf(pre + '|') === 0) && sl.indexOf('v=') < 0);
      if (v && v.stand === 'niet_gezien' && v.verwacht <= vandaag && !alOpen) {
        signalen.push(maakSignaal('ingevoerd_niet_gezien', Object.assign({}, basis, { datum: v.verwacht,
          sleutel_extra: [basis.sleutel_extra, 'v=' + v.verwacht].filter(Boolean).join(';'),
          details: { nummer: f.nummer || null, verwacht: v.verwacht, termijn_tot: v.termijn_tot, dekking: v.dekking, batch: v.batch, batch_regels: v.batch_regels } })));
      }
    }
  }
  for (const f of facturen) {
    if (f.status === 'dubbel' && f.dubbel_van) {
      const l = levVan(f.leverancier, ctx);
      signalen.push(maakSignaal('dubbele_factuur', { facturen: [f.id, f.dubbel_van], entiteit: f.entiteit, naam: l ? l.naam : null, leverancier: f.leverancier || null,
        bedrag_centen: teBetalen(f), alleen_eigenaar: isPrive(f) || isPrive(fMap.get(f.dubbel_van)) }));
    }
  }
  for (const op of inv.opdrachten || []) {
    if (op.status === 'geweigerd' || (op.status === 'mislukt' && Number(op.poging) >= 3)) {
      const f = fMap.get(op.factuur) || {};
      const l = levVan(f.leverancier, ctx);
      // de opdracht hoort in de sleutel: na "Opnieuw proberen" is een tweede mislukking een nieuw signaal (diffreview wv798 #7)
      signalen.push(maakSignaal('verzending_mislukt', { facturen: [op.factuur], entiteit: op.entiteit, naam: l ? l.naam : null, leverancier: f.leverancier || null,
        details: { opdracht: op.id, status: op.status }, sleutel_extra: 'op=' + op.id, alleen_eigenaar: isPrive(f) }));
    }
  }
  for (const { a, b, weg } of dubbelParen) {
    // "Is hetzelfde" haalt de post uit het jongste bestand weg, nooit een gekoppelde (diffreview wv798 #14)
    signalen.push(maakSignaal('mogelijk_dubbel_geupload', { transacties: [a.id, b.id], eigen_iban: a.eigen_iban, entiteit: a.entiteit, naam: a.tegenpartij_naam,
      bedrag_centen: a.bedrag_centen, datum: a.boekdatum, alleen_eigenaar: !!(a.alleen_eigenaar || b.alleen_eigenaar), details: { te_verwijderen: weg ? weg.id : null } }));
  }

  /*
   * wv1326: afwijkend bedrag. inv.afwijkend = uitkomst van facturen-validatie.afwijkendeIncassos (de beller rekent: alleen incasso's op of na
   * de startdatum, de band uit het jaar ervoor). Eén signaal per tegenpartij per entiteit per maand (de sleutel noemt de tegenpartij alleen als
   * hash); niet naast een ander signaal over dezelfde bankregel (dubbel betaald, onbekend IBAN, dubbel geüpload: die zeggen al meer).
   */
  const AFWIJKEND_NIET = ['eigen_overboeking', 'rekening_courant', 'prive_opname', 'creditcard'];
  const alGemeld = new Set();
  for (const s of signalen) for (const id of s.transacties || []) alGemeld.add(id);
  for (const a of inv.afwijkend || []) {
    const tx = a && a.tx, p = a && a.patroon;
    if (!tx || !p || !tx.id || richtingVan(tx) !== 'af' || !tx.is_incasso || alGemeld.has(tx.id) || overslaan.has(tx.id) || sepaAf.has(tx.id)) continue;
    // een uitzondering die deze ronde pas de categorie zet (creditcard, eigen rekening): geen signaal (diffreview wv1326 MOET 1)
    const uz = uitzonderingVoor(tx, ctx);
    if (uz && AFWIJKEND_NIET.includes(uz.categorie)) continue;
    const lt = leverancierBijTx(tx, ctx), lv = lt && !lt.deel ? lt : null;
    const tp = crypto.createHash('sha1').update(String(a.tegenpartij || ''), 'utf8').digest('hex').slice(0, 16);
    signalen.push(maakSignaal('afwijkend_bedrag', { transacties: [tx.id], eigen_iban: tx.eigen_iban, entiteit: tx.entiteit, naam: lv ? lv.leverancier.naam : tx.tegenpartij_naam,
      leverancier: lv ? lv.leverancier.id : null, bedrag_centen: tx.bedrag_centen, datum: tx.boekdatum, alleen_eigenaar: !!tx.alleen_eigenaar || !!a.alleen_eigenaar,
      sleutel_vast: tx.entiteit + '|' + tp + '|' + tx.boekdatum.slice(0, 7),
      details: { laag_centen: p.laag_centen, hoog_centen: p.hoog_centen, mediaan_centen: p.mediaan_centen, frequentie: p.frequentie, aantal: p.aantal, sinds: p.sinds,
        drempel_centen: a.drempel_centen } }));
    alGemeld.add(tx.id);
  }

  // nooit twee keer dezelfde melding (grondwet 10). Bestaande sleutel → niet opnieuw. Een gesluimerd signaal waarvan de sluimer voorbij is
  // en waarvan het probleem blijft, gaat naar `heropenen` (zelfde rij weer open; geen tweede rij met dezelfde sleutel). Staat dezelfde
  // sleutel er zowel open als afgehandeld, dan wint open (diffreview wv798 #8).
  const bestaand = new Map();
  for (const s of inv.bestaandeSignalen || []) {
    const b = bestaand.get(s.sleutel);
    if (!b || s.status === 'open') bestaand.set(s.sleutel, s);
  }
  const gezien = new Set();
  for (const s of signalen) {
    if (gezien.has(s.sleutel)) continue;
    gezien.add(s.sleutel);
    const b = bestaand.get(s.sleutel);
    if (!b) { uit.signalen.push(s); continue; }
    if (b.status === 'afgehandeld' && b.sluimer_tot && b.sluimer_tot <= vandaag) uit.heropenen.push({ sleutel: s.sleutel, soort: s.soort });
  }
  return uit;
}

/*
 * wv2057: het bericht aan David in gewone taal (David 30-10-2026: "Hej, 29-10 zou zus-en-zo betaald worden, ik zie het niet terug op de bank!").
 * items (facturen.betaalMeldingen): { soort: 'niet_gezien', verwacht, batch, batch_regels, centen, leverancier, entiteit, nummer } of
 * { soort: 'afwijkend', boekdatum, betaald, centen, leverancier, entiteit, nummer, aantal }. Een SEPA-batch waarvan alle regels ontbreken
 * wordt één zin ("is hij wel ingeladen?"). Platte tekst, geen opmaak; geen rekeningnummers. vandaag: het jaartal valt weg als het dit jaar is.
 */
function betaalMeldingTekst(items, vandaag) {
  const dag = (d) => (isIsoDatum(d) ? Number(d.slice(8, 10)) + '-' + Number(d.slice(5, 7)) + (vandaag && d.slice(0, 4) === String(vandaag).slice(0, 4) ? '' : '-' + d.slice(0, 4)) : '?');
  const wie = (x) => x.leverancier || 'een factuur zonder leveranciersnaam';
  const zinnen = [];
  const perBatch = new Map();
  for (const x of items || []) if (x.soort === 'niet_gezien' && x.batch && x.batch_regels > 1) { if (!perBatch.has(x.batch)) perBatch.set(x.batch, []); perBatch.get(x.batch).push(x); }
  const heleBatch = new Set([...perBatch].filter(([, l]) => l.length >= l[0].batch_regels).map(([b]) => b));
  for (const b of heleBatch) {
    const l = perBatch.get(b), som = l.reduce((t, x) => t + (Number(x.centen) || 0), 0);
    zinnen.push('De SEPA-batch van ' + dag(l[0].verwacht) + ' van ' + l[0].entiteit + ' (' + l.length + ' betalingen, samen ' + eurTekst(som) + ') zie ik helemaal niet op de bank. Is hij wel ingeladen en ondertekend?');
  }
  for (const x of items || []) {
    if (x.soort === 'niet_gezien' && !(x.batch && heleBatch.has(x.batch)))
      zinnen.push(dag(x.verwacht) + ' zou ' + wie(x) + ' ' + eurTekst(x.centen) + ' betaald worden (' + x.entiteit + (x.nummer ? ', factuur ' + x.nummer : '') + '), ik zie het niet op de bank.');
    else if (x.soort === 'afwijkend')
      // diffreview ZOU 6: de naam van de tegenpartij zoals de bank hem geeft (niet aannemen dat het de leverancier van de factuur is)
      zinnen.push('Op ' + dag(x.boekdatum) + ' ging ' + eurTekst(x.betaald) + ' naar ' + (x.tegenpartij || x.leverancier || 'de tegenpartij') +
        (x.aantal > 1 ? ' voor ' + x.aantal + ' facturen, maar die zijn samen ' : ' voor ' + (x.nummer ? 'factuur ' + x.nummer : 'een factuur') +
          (x.leverancier && x.leverancier !== x.tegenpartij ? ' van ' + x.leverancier : '') + ', maar die factuur is ') + eurTekst(x.centen) + ' (' + x.entiteit + '). Het bedrag wijkt af.');
  }
  // diffreview ZOU 7: per entiteit één zin als de bank te ver achterloopt om te kunnen controleren
  const achter = new Map();
  for (const x of items || []) if (x.soort === 'achter') { if (!achter.has(x.entiteit)) achter.set(x.entiteit, []); achter.get(x.entiteit).push(x); }
  for (const [ent, l] of achter) {
    const vroegst = l.map((x) => x.verwacht).sort()[0], tot = l.map((x) => x.dekking).filter(Boolean).sort()[0] || null;
    zinnen.push((l.length === 1 ? 'Een betaling van ' + ent + ' van ' + eurTekst(l[0].centen) + ' (verwacht ' + dag(vroegst) + ')' : l.length + ' betalingen van ' + ent +
      ' (samen ' + eurTekst(l.reduce((t, x) => t + (Number(x.centen) || 0), 0)) + ', verwacht vanaf ' + dag(vroegst) + ')') + ' kan ik niet controleren: ' +
      (tot ? 'de bankgegevens lopen t/m ' + dag(tot) : 'er zijn geen recente bankgegevens') + '. Upload een nieuwe bankexport in Facturen.');
  }
  if (!zinnen.length) return '';
  const nakijken = (items || []).some((x) => x.soort === 'niet_gezien' || x.soort === 'afwijkend');
  return (zinnen.length > 1 ? 'Bankcontrole: dit zie ik niet goed terug op de bank.\n\n' + zinnen.join('\n\n') : zinnen[0]) +
    (nakijken ? '\n\nKijk het na in Facturen, tab Bankcontrole: koppel de betaling als hij er wel is, of pas de betaling in je bank aan.' : '');
}

// ───────────────────────────── uitleg in gewone taal (wv1317) ─────────────────────────────

/*
 * Wat David akkordeert als hij op "Ja, koppel" drukt, in één zin, met het waarom en de zekerheid in woorden (David 26-10-2026: "Als ik ja
 * geef op een koppeling, moet heel duidelijk zijn wat ik akkordeer"). v = { methode, zekerheid, tegenpartij_geborgd, verschil_centen?,
 * verwacht_centen? }; tx = bankregel; facturen = [{ nummer, factuurdatum, vervaldatum, incl, valuta, leverancier_naam, iban }];
 * alternatieven = idem; patroon = uitkomst van facturen-validatie.bedragPatroon (of null).
 * → { zin, waarom: [..], let_op: [..], zekerheid_tekst }. Geen bedragen of namen buiten wat David in de App al ziet.
 */
function zekerheidTekst(z) {
  return z >= 0.9 ? 'vrijwel zeker' : z >= 0.75 ? 'waarschijnlijk' : z >= 0.55 ? 'mogelijk: kijk even na' : 'twijfelachtig: kijk goed na';
}
function datumZin(tx, f) {
  if (!f || !isIsoDatum(f.factuurdatum)) return null;
  const d = dagenTussen(f.factuurdatum, tx.boekdatum);
  if (d === 0) return 'betaald op de factuurdatum';
  if (d > 0) return 'betaald ' + d + (d === 1 ? ' dag' : ' dagen') + ' na de factuurdatum';
  return 'betaald ' + -d + (d === -1 ? ' dag' : ' dagen') + ' vóór de factuurdatum';
}
function voorstelUitleg(v, tx, facturen, alternatieven, patroon) {
  facturen = (facturen || []).filter(Boolean);
  const af = tx.bedrag_centen < 0;
  const rek = tx.tegenpartij_iban ? ' (rekening ' + eind4(tx.tegenpartij_iban) + ')' : '';
  const wie = (tx.tegenpartij_naam || 'een onbekende tegenpartij') + rek;
  const levNaam = (f) => (f.leverancier_naam ? 'van ' + f.leverancier_naam : 'leverancier nog niet bekend');
  const credit = (f) => f.soort === 'creditnota' || teBetalen(f) < 0;
  const fTekst = (f) => (credit(f) ? 'creditnota ' : 'factuur ') + (f.nummer || 'zonder nummer') + ' (' + levNaam(f) + ', factuurdatum ' + dagNL(f.factuurdatum) + ', ' +
    eurTekst(Math.abs(teBetalen(f))) + ')';
  const wat = facturen.length > 1 ? 'betaling van ' + facturen.length + ' stukken samen: ' + facturen.map(fTekst).join('; ')
    : facturen.length ? (credit(facturen[0]) ? 'terugbetaling van ' : 'betaling van ') + fTekst(facturen[0]) : 'een factuur';
  const zin = (af ? 'Afschrijving van ' + dagNL(tx.boekdatum) + ' van ' + eurTekst(-tx.bedrag_centen) + ' aan ' : 'Bijschrijving van ' + dagNL(tx.boekdatum) + ' van ' +
    eurTekst(tx.bedrag_centen) + ' van ') + wie + ' = ' + wat + '.';
  const waarom = [];
  const f0 = facturen[0] || {};
  const zelfdeIban = !!(tx.tegenpartij_iban && f0.iban && ibanNorm(tx.tegenpartij_iban) === ibanNorm(f0.iban));
  // bedrag en verschil zelf uitrekenen, niet uit opgeslagen details (een voorstel van vóór wv1317 of een heropend voorstel heeft ze niet;
  // diffreview wv1317 MOET 2): wat hier staat is wat David akkordeert
  const betaald = -tx.bedrag_centen, som = facturen.reduce((x, f) => x + teBetalen(f), 0), verschil = som - betaald;
  const verschilTekst = (vs) => 'bedrag ' + eurTekst(Math.abs(vs)) + ' ' + (vs > 0 ? 'lager' : 'hoger') + ' dan ' + (facturen.length > 1 ? 'de facturen samen' : 'de factuur');
  switch (v.methode) {
    case 'kenmerk': waarom.push('het factuurnummer staat in de omschrijving van de betaling' + (verschil ? '; ' + verschilTekst(verschil) :
      facturen.length > 1 ? ' en de facturen tellen precies op tot het bedrag' : ' en het bedrag klopt precies')); break;
    case 'iban_bedrag': waarom.push((zelfdeIban ? 'zelfde rekeningnummer als op de factuur' : 'rekening van deze leverancier') + (verschil ? '; ' + verschilTekst(verschil) : ' en precies hetzelfde bedrag')); break;
    case 'incasso': waarom.push('incasso van deze leverancier' + (verschil ? ', ' + verschilTekst(verschil) + ' (binnen de marge)' : ', zelfde bedrag')); break;
    case 'subset': waarom.push('één betaling voor ' + facturen.length + ' facturen van deze leverancier; ' + (verschil ? verschilTekst(verschil) : 'samen precies het bedrag') +
      (facturen.some(credit) ? ' (een creditnota is verrekend)' : '')); break;
    case 'valuta': waarom.push('factuur in vreemde valuta; omgerekend bedrag binnen 3 %'); break;
    case 'sepa_batch': case 'sepa_e2e': waarom.push('de bank noemt het kenmerk van een batch die je met de Facturen-app maakte' + (verschil ? ', maar het ' + verschilTekst(verschil) : ', en het bedrag klopt precies')); break;
    case 'sepa_bedrag': waarom.push('één afschrijving voor ' + facturen.length + ' betalingen uit een batch van de Facturen-app; ' + (verschil ? verschilTekst(verschil) : 'samen precies het bedrag')); break;
    default: break;
  }
  const dz = datumZin(tx, f0);
  if (dz) waarom.push(dz);
  const let_op = [];
  if ((alternatieven || []).length) let_op.push('er staat nog ' + (alternatieven.length === 1 ? 'een factuur' : alternatieven.length + ' facturen') + ' met hetzelfde bedrag open (' +
    alternatieven.map((f) => f.nummer || 'zonder nummer').join(', ') + '); kies je Ja, dan hoort deze betaling bij ' + (f0.nummer || 'de eerste'));
  if (v.methode === 'sepa_bedrag') let_op.push('de bank noemt het batchkenmerk niet; kijk in je bank of dit de batch met deze uitvoerdatum is');
  else if (!v.tegenpartij_geborgd && af) let_op.push(f0.leverancier_naam ? (tx.tegenpartij_iban ? 'rekening ' + eind4(tx.tegenpartij_iban) : 'deze tegenpartij') + ' is nog niet als ' +
    (tx.tegenpartij_iban ? 'rekening' : 'incassant') + ' van ' + f0.leverancier_naam + ' bevestigd'
    : 'de leverancier van deze factuur is nog niet bekend; Ja koppelt alleen deze betaling aan deze factuur');
  if (patroon && patroon.aantal) {
    const band = eurTekst(patroon.laag_centen) + (patroon.hoog_centen !== patroon.laag_centen ? ' – ' + eurTekst(patroon.hoog_centen) : '');
    const per = patroon.frequentie && FREQ_TEKST[patroon.frequentie] ? ' ' + FREQ_TEKST[patroon.frequentie] : '';
    waarom.push('gebruikelijk aan deze rekening: ' + band + per + ' (' + patroon.aantal + ' betalingen in 12 maanden)');
    if (patroon.oordeel === 'boven' || patroon.oordeel === 'onder') let_op.push('bedrag ligt ' + (patroon.oordeel === 'boven' ? 'boven' : 'onder') + ' het gebruikelijke (' + band + ')');
  }
  return { zin, waarom, let_op, zekerheid_tekst: zekerheidTekst(Number(v.zekerheid) || 0) };
}
const FREQ_TEKST = { week: 'per week', twee_weken: 'per twee weken', maand: 'per maand', twee_maanden: 'per twee maanden', kwartaal: 'per kwartaal', halfjaar: 'per half jaar', jaar: 'per jaar' };

/*
 * "Wat we deze maand leerden" gegroepeerd en in gewone taal (wv1317: 200 losse regels "Afschrijving zonder factuur: historie_voor_start").
 * groep = { soort, titel, afhandeling, les, aantal }. Interne codes komen nooit in de tekst.
 */
const AFHANDELING_TEKST = {
  historie_voor_start: (n) => n + (n === 1 ? ' afschrijving' : ' afschrijvingen') + ' van vóór de start van de App zonder factuur: genegeerd (oude historie).',
  transactie_verwijderd: (n) => n + (n === 1 ? ' melding verviel' : ' meldingen vervielen') + ': de bankregel was dubbel binnengekomen en is weggehaald.',
  vals_signaal: (n) => n + (n === 1 ? ' melding was' : ' meldingen waren') + ' vals alarm en is gesloten.',   // wv2047
  vanzelf_gezien: (n) => n + (n === 1 ? ' betaling kwam' : ' betalingen kwamen') + ' alsnog op de bank; de melding is vanzelf gesloten.',   // wv2057
  niet_meer_gemeld: (n) => n + (n === 1 ? ' melding "incasso niet gezien" verviel' : ' meldingen "incasso niet gezien" vervielen') + ': een uitblijvende incasso melden we niet meer (hun zaak; ze incasseren rond de 17e tot 23e).',   // wv3981
  niet_meer_ingevoerd: (n) => n + (n === 1 ? ' melding "niet gezien" verviel' : ' meldingen "niet gezien" vervielen') + ': de betaling is teruggezet naar te betalen.',   // wv2057
};
function leerRegel(g) {
  const n = Number(g.aantal) || 1;
  if (g.les) return n > 1 ? g.les + ' (' + n + '×)' : g.les;
  if (AFHANDELING_TEKST[g.afhandeling]) return AFHANDELING_TEKST[g.afhandeling](n);
  const knop = g.soort && SIGNALEN[g.soort] && SIGNALEN[g.soort].knoppen[g.afhandeling];
  return (g.titel || 'Melding') + ': ' + (knop ? '"' + knop.label + '"' : 'afgehandeld') + (n > 1 ? ' (' + n + '×)' : '') + '.';
}
const VERVAL_TEKST = {
  vooruit: 'de betaling lag ruim vóór de factuurdatum',
  ander_nummer: 'de betaling noemt een ander factuurnummer',
  al_betaald: 'de factuur is al aan een andere betaling gekoppeld',
  andere_betaling: 'een betere betaling kreeg deze factuur',
  weg: 'de bankregel of factuur is er niet meer',
  geen_match: 'bij herbeoordeling past de betaling niet meer bij de factuur',
};
function vervalRegel(reden, n) {
  return n + (n === 1 ? ' koppelvoorstel verviel' : ' koppelvoorstellen vervielen') + ': ' + (VERVAL_TEKST[reden] || VERVAL_TEKST.geen_match) + '.';
}

/*
 * wv1323: feitkaart "rekening …1234 is van <naam>" in gewone taal (David 26-10-2026: "moet heel duidelijk zijn wat ik akkordeer"). k =
 * { iban, naam (wordt de leverancier), bank_naam, namen: [{ naam, aantal }], aantal, eerste, laatste, entiteiten: [naam], facturen:
 * [{ nummer, leverancier_naam, incl, valuta }], leverancier_bestaat (naam of null) }. → { zin, bron, aanleiding, ja, nee }.
 */
function feitUitleg(k) {
  const rek = 'Rekening ' + eind4(k.iban);
  const andere = (k.namen || []).map((n) => n.naam).filter((n) => n !== k.bank_naam);
  const ents = (k.entiteiten || []).filter(Boolean);
  const entTekst = ents.length ? ' vanaf ' + (ents.length > 1 ? ents.slice(0, -1).join(', ') + ' en ' + ents[ents.length - 1] : ents[0]) : '';
  const af = (k.afwijkend || []).filter((a) => a && a.naam);
  const bron = k.aantal + ' betalingen sinds ' + dagNL(k.eerste) + ' (laatste ' + dagNL(k.laatste) + ')' + entTekst +
    (af.length && Number.isSafeInteger(k.aantal_passend) ? ', waarvan ' + k.aantal_passend + ' aan ' : ', steeds aan ') + k.bank_naam +
    (andere.length ? ' (ook gespeld als ' + andere.slice(0, 3).join(', ') + ')' : '') + '.';
  const fs = (k.facturen || []).filter(Boolean);
  const fTekst = (f) => (f.nummer || 'zonder nummer') + (f.leverancier_naam ? ' van ' + f.leverancier_naam : '') + (Number.isSafeInteger(f.incl) ? ' (' + eurTekst(Math.abs(f.incl)) + ')' : '');
  const aanleiding = (fs.length === 1 ? 'Factuur ' + fTekst(fs[0]) + ' noemt deze rekening; die moet nu eerst nagebeld worden.'
    : fs.length + ' facturen noemen deze rekening (' + fs.slice(0, 3).map(fTekst).join('; ') + (fs.length > 3 ? '; …' : '') + '); die moeten nu eerst nagebeld worden.') +
    (k.zonder_naam ? ' Let op: op ' + (fs.length === 1 ? 'de factuur' : 'een van de facturen') + ' is geen leveranciersnaam herkend; kijk op het stuk of hij van ' + k.naam +
      ' komt. Ja maakt ' + k.naam + ' de leverancier.' : '') +
    (k.nog_onbekend ? ' Let op: er staat nog een andere onbekende rekening op; die blijft nabellen.' : '') +
    // wv2610: een uitschieter (een betaling onder een andere naam aan deze rekening) hardop, met naam en datum
    (af.length ? ' Let op: ' + (k.aantal_afwijkend || af.reduce((t, a) => t + a.aantal, 0)) + '× betaald onder een andere naam (' +
      af.map((a) => a.naam + (a.aantal > 1 ? ', ' + a.aantal + '×, laatst ' : ', ') + dagNL(a.laatste)).join('; ') +   // allemaal (ibanHistorie laat er hooguit 3 toe)
      '). Kijk na of dat klopt (een doorbetaling, terugboeking of verkeerde naam) voor je Ja zegt; twijfel je, bel dan na.' : '');
  return {
    zin: rek + ' is van ' + k.naam + '.',
    bron,
    aanleiding,
    ja: 'Ja: ' + (k.leverancier_bestaat ? k.naam + ' krijgt deze rekening erbij' : k.naam + ' wordt een bekende leverancier met deze rekening') +
      '. Facturen met deze rekening hoeven dan niet meer nagebeld te worden, en betalingen eraan worden aan hun factuur gekoppeld. Een betaling onder deze naam aan een ander rekeningnummer wordt voortaan gemeld als mogelijke fraude.',
    nee: 'Nee: er wordt niets vastgelegd en deze kaart komt niet terug; nabellen blijft nodig.',
  };
}

module.exports = {
  BankWeigering, isAfschriftSignaal, knoppenVan, FORMATEN, HISTORIE_FORMATEN, ABN_HISTORIE_KOP, leesAbnHistorie, CATEGORIEEN, RICHTINGEN, SIGNALEN, SIGNAAL_SOORTEN, DOCPLAN_SOORTEN, AUTO_ZEKERHEID, SUBSET_MAX, SUBSET_AUTO_MAX,
  // parsers
  pyStr, mkRef, kenEntryRefsToe, refBasis, saldoControle, normBedrag, herkenFormaat, csvRijen, leesIng, leesTriodos, leesAbnTab, leesAbnMt940, abnIncasso, leesBankbestand, normaliseerBankluis,
  formaatPast, mt940Dag, ingTaalKop, ingTaalTekst, FORMAAT_FAMILIE, FORMAAT_NAAM,
  // controle
  uitzonderingVoor, uitzonderingPast, INGEBOUWD_GEEN_SIGNAAL, oranjePatroon, categorieVoorstel, leverancierBijTx, tegenpartijGeborgd, controleVan, matchTransactie, subsetSom, datumFactor, bankcontrole, dubbelGeupload, werkdagenTussen,
  plusWerkdagen, betaalVerwachting, entiteitDekking, herinneringTermijn, herinneringStand, dekkingVan, eigenBetaling, BETAAL_TERMIJN, betaalMeldingTekst, eurTekst,
  // signalen
  maakSignaal, signaalSleutel, afhandelSignaal, terugvraagTekst, bandTekst, signaalUitleg,
  // uitleg (wv1317)
  VOORUIT_MARGE, vooruitBetaald, andereFactuurGenoemd, referentieStukken, noemtDeel, voorafBetaaldBewijs, KENMERK_DEEL_MIN, voorstelSleutel, voorstelUitleg, zekerheidTekst, leerRegel, vervalRegel, VERVAL_TEKST,
  // feitkaarten (wv1323)
  feitUitleg,
};
