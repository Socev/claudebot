'use strict';
// ── OVIS HoldingLener fase 1 (wv4440, 30-11-2026; David 30-11 11:13 "Bouwen maar!"; plan vault
//    "01_Ontwikkeling/OVIS HoldingLener - herbouwplan v2 (Fable 5.2, 30-11-2026)" § 7–8) ──
// Eén register van Davids leningen: tussen hem, hem en Cynthia, de Holding, Tolgaarde, Groenhouten, Praktijkhouders BV, de mensen om hem
// heen en de banken. Een lening is één rij met een gever en een nemer; de positie is alleen een bril. Vanuit de gever heet hij vordering,
// vanuit de nemer schuld, en het saldo komt voor beide kanten uit dezelfde functie (leningSaldo), dus het is altijd gelijk.
//
// Opslag: eigen SQLite in o.map (/opt/data/holdinglener: map 700, bestand 600), bedragen in centen (gehele getallen). De startvulling
// (Davids echte leningen uit de reconstructie, de jaarrekeningen, de contracten en de bank) staat als startvulling.json in dezelfde
// afgesloten map en wordt ingelezen zodra de inhoud verandert (vingerafdruk in meta). Het logboek (tabel logboek) is alleen aanvullen:
// een trigger weigert UPDATE en DELETE. Wat in de bronnen niet zeker is, staat per lening in onzeker (tekst + bron) en het scherm toont het
// als "niet zeker"; hier wordt niets gegokt.
//
// Rekenkern (puur, getoetst): annuïtair (achteraf of vooruit), lineair, met aflossingsvrije maanden waarvan de rente wordt bijgeteld. De
// termijn is de exacte annuïteit en de rente wordt niet per maand afgerond: zo rekenen Davids eigen schema's (woninglening, 360 termijnen)
// en het leaseschema van de bank op de cent. Een termijn uit het contract die meer dan een cent van de berekening afwijkt, wint en krijgt
// een merkje "afwijking".
//
// Grenzen (grondwet 1, 2, 8): geen netwerk, geen proces, geen log in deze module (alleen fs, path, node:sqlite). Namen en bedragen staan
// alleen in de databank en op het scherm; info() en elke reden/fout geven alleen aantallen of vaste woorden. Alleen lezen in fase 1: er is
// geen route die een lening wijzigt.
//
// Gebruik vanuit server.js: require('./holdinglener.js').maak({ map, nu?, bankstand?() })
//   → { app({ pad, methode }) → { status, body, reden }, gesprek(b), info(), vul(start), overzicht() }
//   bankstand(): optioneel de nieuwste bankstand van de hypotheek ({ op, delen: [{ model, restschuld, rente_pct, rentevast }] },
//   woning-bron.js); een deel met "bankdeel" in de startvulling neemt die stand over als hij nieuwer is.

const fs = require('fs');
const path = require('path');

const SCHEMA_VERSIE = 2;   // 2 = fase 2 (wv4441): bankkolommen bij partij/lening/verloop, bank_handmatig, bank_melding
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (sleutel TEXT PRIMARY KEY, waarde TEXT);
CREATE TABLE IF NOT EXISTS partij (id TEXT PRIMARY KEY, naam TEXT NOT NULL, soort TEXT NOT NULL CHECK (soort IN ('eigen','persoon','bedrijf','bank','groep')),
  positie TEXT, groep TEXT, kvk TEXT, toelichting TEXT, volgorde INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS lening (id TEXT PRIMARY KEY, naam TEXT NOT NULL, gever TEXT NOT NULL REFERENCES partij(id), nemer TEXT NOT NULL REFERENCES partij(id),
  soort TEXT NOT NULL, status TEXT NOT NULL, teken TEXT NOT NULL, valuta TEXT NOT NULL DEFAULT 'EUR', doel TEXT, kenmerk TEXT, in_lening TEXT,
  saldo_uit TEXT NOT NULL DEFAULT 'schema' CHECK (saldo_uit IN ('schema','stand')), kort TEXT, toelichting TEXT, kant_gever TEXT NOT NULL DEFAULT '[]',
  kant_nemer TEXT NOT NULL DEFAULT '[]', herkomst TEXT NOT NULL DEFAULT 'startvulling', volgorde INTEGER NOT NULL DEFAULT 0, gezet TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS voorwaarden (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), deel TEXT NOT NULL DEFAULT '',
  bankdeel TEXT, vanaf TEXT NOT NULL, vorm TEXT NOT NULL, hoofdsom_c INTEGER, rente TEXT, termijnen INTEGER, termijn_c INTEGER, aflossing_c INTEGER,
  eerste TEXT, periode_mnd INTEGER NOT NULL DEFAULT 1, vooruit INTEGER NOT NULL DEFAULT 0, aflossingsvrij_mnd INTEGER NOT NULL DEFAULT 0, einde TEXT,
  rentevast_tot TEXT, start_c INTEGER, start_op TEXT, maximum_c INTEGER, grens_c INTEGER, bron TEXT, volgorde INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stand (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), deel TEXT NOT NULL DEFAULT '', op TEXT NOT NULL,
  bedrag_c INTEGER NOT NULL, soort TEXT NOT NULL, bron TEXT NOT NULL, zeker INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS verloop (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), op TEXT NOT NULL, soort TEXT NOT NULL,
  bedrag_c INTEGER, tekst TEXT NOT NULL, bron TEXT);
CREATE TABLE IF NOT EXISTS onzeker (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), tekst TEXT NOT NULL, bron TEXT);
CREATE TABLE IF NOT EXISTS stuk (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), naam TEXT NOT NULL, pad TEXT, datum TEXT, getekend INTEGER);
CREATE TABLE IF NOT EXISTS vervaldatum (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL REFERENCES lening(id), op TEXT NOT NULL, tekst TEXT NOT NULL, bedrag_c INTEGER);
CREATE TABLE IF NOT EXISTS logboek (id INTEGER PRIMARY KEY AUTOINCREMENT, op TEXT NOT NULL, lening TEXT, soort TEXT NOT NULL, tekst TEXT NOT NULL, wie TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bank_handmatig (id INTEGER PRIMARY KEY AUTOINCREMENT, sleutel TEXT NOT NULL, lening TEXT, notitie TEXT NOT NULL, op TEXT NOT NULL,
  wie TEXT NOT NULL, weg_op TEXT);
CREATE TABLE IF NOT EXISTS bank_melding (sleutel TEXT NOT NULL, post TEXT NOT NULL, op TEXT NOT NULL, dicht_op TEXT, PRIMARY KEY (sleutel, post));
CREATE TRIGGER IF NOT EXISTS logboek_vast_u BEFORE UPDATE ON logboek BEGIN SELECT RAISE(ABORT, 'het logboek is alleen aanvullen'); END;
CREATE TRIGGER IF NOT EXISTS logboek_vast_d BEFORE DELETE ON logboek BEGIN SELECT RAISE(ABORT, 'het logboek is alleen aanvullen'); END;
`;
const KIND_TABELLEN = ['voorwaarden', 'stand', 'verloop', 'onzeker', 'stuk', 'vervaldatum'];

const POSITIES = [
  { id: 'prive', naam: 'Privé' },
  { id: 'prive_cynthia', naam: 'Privé + Cynthia' },
  { id: 'holding', naam: 'Holding' },
  { id: 'tolgaarde', naam: 'Tolgaarde' },
  { id: 'groenhouten', naam: 'Groenhouten' },
  { id: 'praktijkhouders', naam: 'Praktijkhouders' },
  { id: 'groep', naam: 'Groep' },
];
const POSITIE_IDS = new Set(POSITIES.map((p) => p.id));
// De eigen kring voor de weergave Groep: wat helemaal van David is. Groenhouten is een maatschap waarin Praktijkhouders BV één van vier
// maten is (25%): die telt als buiten de kring (plan v2 § 1).
const KRING = new Set(['prive', 'prive_cynthia', 'holding', 'tolgaarde', 'praktijkhouders']);
const SOORTEN = new Set(['lening', 'woninglening', 'rekening-courant', 'kortlopend', 'hypotheek', 'lease', 'kapitaal', 'vordering', 'converteerbaar', 'krediet']);
const STATUSSEN = new Set(['concept', 'ter_tekening', 'getekend', 'lopend', 'afgelost', 'omgezet', 'opgeeist', 'overgesloten', 'vervallen']);
const LOPEND = new Set(['concept', 'ter_tekening', 'getekend', 'lopend', 'opgeeist']);
const TEKEN = new Set(['getekend', 'niet_getekend', 'contract_volgt', 'geen_contract', 'onbekend', 'nvt']);
const VORMEN = new Set(['annuitair', 'lineair', 'aflossingsvrij', 'ineens', 'rekening-courant', 'geen']);
const MAX_RIJEN_DETAIL = 1200;      // een schema met meer regels wordt per jaar samengevat (hypotheek: 8 delen × ± 270 maanden)
const VERVAL_DAGEN = 90;

class Fout extends Error { constructor(status, bericht) { super(bericht); this.status = status; } }

// ── datums ──
const isoGoed = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && (() => { const d = new Date(x + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === x; })();
const nlVandaag = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
function maandPlus(iso, n) {   // zelfde dag n maanden later; bestaat die dag niet (31-2), dan de laatste dag van die maand
  const j = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
  const t = (j * 12 + (m - 1)) + n, jj = Math.floor(t / 12), mm = t % 12 + 1;
  const laatste = new Date(Date.UTC(jj, mm, 0)).getUTCDate();
  return `${jj}-${String(mm).padStart(2, '0')}-${String(Math.min(d, laatste)).padStart(2, '0')}`;
}
function dagenTussen(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }

// ── bedragen ──
function centen(x) {   // "25000", "12345.67", 12345.67 → 1234567; leeg of ongeldig → null (nooit 0 bij twijfel)
  if (x === null || x === undefined || x === '') return null;
  const s = String(x).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-'), [h, c = ''] = s.replace('-', '').split('.');
  const v = Number(h) * 100 + Number((c + '00').slice(0, 2));
  return neg ? -v : v;
}
function renteGetal(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(String(x).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n < 100 ? n : null;
}
const rond = (x) => Math.round(x + (x >= 0 ? 1e-9 : -1e-9));   // centen; het epsilon vangt 0,5 dat als 0,4999999 binnenkomt

// ── rekenkern ──
// Exacte annuïteit (centen, niet afgerond). vooruit = betaling aan het begin van elke periode (lease).
function annuiteit(s, r, n, vooruit) {
  if (n <= 0) return s;
  if (r === 0) return s / n;
  const t = s * r / (1 - Math.pow(1 + r, -n));
  return vooruit ? t / (1 + r) : t;
}
// Het schema van één deel. v: { vorm, hoofdsom_c, rente, termijnen, termijn_c, aflossing_c, eerste, periode_mnd, vooruit, aflossingsvrij_mnd,
// start_c, start_op, vanaf }. Uit: { regels: [{ nr, op, termijn, rente, aflossing, saldo, soort? }] (centen, afgerond), begin_c, begin_op,
// termijn_berekend, afwijking }. Zonder vorm met termijnen (rekening-courant, ineens, geen) een leeg schema.
function schemaDeel(v) {
  const p = Math.max(1, Number(v.periode_mnd) || 1);
  const pct = renteGetal(v.rente);
  const r = pct === null ? null : pct / 100 / 12 * p;
  const leeg = { regels: [], begin_c: v.start_c != null ? v.start_c : v.hoofdsom_c, begin_op: v.start_op || v.vanaf, termijn_berekend: null, afwijking: false };
  if ((v.vorm !== 'annuitair' && v.vorm !== 'lineair') || r === null || !isoGoed(v.eerste || '')) return leeg;
  let s = v.start_c != null ? v.start_c : v.hoofdsom_c;
  if (s == null || s <= 0) return leeg;
  const regels = [];
  const mid = v.start_c != null;   // middenin een lopend schema (bijv. vanaf een bankstand): geen bijgeschreven rente meer
  const vrij = Math.max(0, Number(v.aflossingsvrij_mnd) || 0);
  if (!mid && vrij > 0) {   // rente over de aflossingsvrije maanden enkelvoudig bijgeteld (contract woninglening: 7 maanden, € 612,50)
    const kap = s * (pct / 100) * vrij / 12;
    s += kap;
    regels.push({ nr: 0, op: maandPlus(v.eerste, -p), termijn: 0, rente: rond(kap), aflossing: 0, saldo: rond(s), soort: 'bijgeschreven' });
  }
  const begin = s;
  if (v.vorm === 'annuitair') {
    // middenin (vanaf een bankstand) met een einddatum: het resterende aantal termijnen volgt uit de einddatum, niet uit het oorspronkelijke
    // aantal (review Codex MOET 2); zonder einddatum geldt termijnen als het resterende aantal
    let n = Number(v.termijnen) || 0;
    if (mid && isoGoed(v.einde || '')) { n = 0; for (let e = v.eerste; e <= v.einde && n < 1200; e = maandPlus(v.eerste, (n) * p)) n++; }
    if (n <= 0) return leeg;
    const berekend = annuiteit(s, r, n, !!v.vooruit);
    let t = berekend, afwijking = false;
    if (v.termijn_c != null && Math.abs(rond(berekend) - v.termijn_c) > 1) { t = v.termijn_c; afwijking = true; }
    for (let k = 1; k <= n && s > 0.5; k++) {
      const rente = v.vooruit && k === 1 ? 0 : s * r;
      let afl = t - rente, term = t;
      if (k === n || afl >= s) { afl = s; term = afl + rente; }
      s -= afl;
      regels.push({ nr: k, op: maandPlus(v.eerste, (k - 1) * p), termijn: rond(term), rente: rond(rente), aflossing: rond(afl), saldo: rond(Math.max(0, s)) });
    }
    return { regels, begin_c: rond(begin), begin_op: mid ? v.start_op : v.vanaf, termijn_berekend: rond(berekend), afwijking };
  }
  // lineair: vaste aflossing per periode, rente over het saldo vóór de betaling
  const afl0 = v.aflossing_c != null ? v.aflossing_c : (Number(v.termijnen) > 0 ? s / Number(v.termijnen) : null);
  if (!afl0 || afl0 <= 0) return leeg;
  for (let k = 1; k <= 1200 && s > 0.5; k++) {
    const op = maandPlus(v.eerste, (k - 1) * p);
    const rente = s * r, afl = v.einde && op >= v.einde ? s : Math.min(afl0, s);   // op de einddatum gaat het restant mee (afrondingsrest van de bankstand)
    s -= afl;
    regels.push({ nr: k, op, termijn: rond(afl + rente), rente: rond(rente), aflossing: rond(afl), saldo: rond(Math.max(0, s)) });
  }
  return { regels, begin_c: rond(begin), begin_op: mid ? v.start_op : v.vanaf, termijn_berekend: null, afwijking: false };
}
// Saldo van een schema op een dag: na de laatste termijn op of vóór die dag; daarvoor het begin (vanaf de begindatum), vóór het begin 0.
function schemaSaldo(sch, dag) {
  let s = null;
  for (const x of sch.regels) { if (x.op <= dag) s = x.saldo; else break; }
  if (s !== null) return s;
  if (sch.begin_op && dag < sch.begin_op) return 0;
  return sch.begin_c != null ? sch.begin_c : null;
}

// ── een lening uitrekenen ──
// L: { …lening, voorwaarden: [], standen: [], verloop, onzeker, stukken, vervaldata }. Per deel de jongste voorwaarden met vanaf ≤ dag.
function delenVan(L, dag) {
  const per = new Map();   // per deel: de jongste met vanaf ≤ dag; is er geen, dan de vroegste (een lening die nog moet ingaan)
  const beter = (v, oud) => (v.vanaf <= dag ? (oud.vanaf > dag || v.vanaf >= oud.vanaf) : (oud.vanaf > dag && v.vanaf < oud.vanaf));
  for (const v of L.voorwaarden) {
    const k = v.deel || '', oud = per.get(k);
    if (!oud || beter(v, oud)) per.set(k, v);
  }
  return Array.from(per.entries()).map(([deel, v]) => ({ deel, v, sch: schemaDeel(v) }));
}
function laatsteStand(L, deel, dag) {
  let s = null;
  for (const x of L.standen) if ((x.deel || '') === deel && x.op <= dag && (!s || x.op >= s.op)) s = x;
  return s;
}
// Het saldo van een lening op een dag. Voor beide kanten dezelfde uitkomst (er is maar één lening). Uit: { bedrag_c, op, soort, bron, zeker,
// schema_c (wat het schema zegt, ook als de stand leidend is), delen: [{ deel, bedrag_c, op, soort }] }.
function leningSaldo(L, dag) {
  if (!LOPEND.has(L.status)) {
    const eind = L.verloop.filter((x) => x.op <= dag).map((x) => x.op).sort().pop() || null;
    return { bedrag_c: 0, op: eind, soort: 'afgesloten', bron: null, zeker: true, schema_c: null, delen: [] };
  }
  const uit = [];
  let schemaSom = 0, heeftSchema = false;
  for (const d of delenVan(L, dag)) {
    const st = laatsteStand(L, d.deel, dag);
    const sc = d.sch.regels.length ? schemaSaldo(d.sch, dag) : null;
    if (sc !== null) { schemaSom += sc; heeftSchema = true; }
    const metSchema = sc !== null && (L.saldo_uit === 'schema' || !st);
    if (metSchema) {
      const vorige = d.sch.regels.filter((x) => x.op <= dag).pop();
      uit.push({ deel: d.deel, bedrag_c: sc, op: vorige ? vorige.op : d.sch.begin_op, soort: 'schema', bron: 'volgens schema', zeker: true });
    } else if (st) uit.push({ deel: d.deel, bedrag_c: st.bedrag_c, op: st.op, soort: st.soort, bron: st.bron, zeker: !!st.zeker });
    else uit.push({ deel: d.deel, bedrag_c: null, op: null, soort: 'onbekend', bron: null, zeker: false });
  }
  if (!uit.length) {   // geen voorwaarden: alleen standen
    const st = laatsteStand(L, '', dag);
    if (st) uit.push({ deel: '', bedrag_c: st.bedrag_c, op: st.op, soort: st.soort, bron: st.bron, zeker: !!st.zeker });
  }
  const bekend = uit.filter((x) => x.bedrag_c !== null);
  if (!bekend.length) return { bedrag_c: null, op: null, soort: 'onbekend', bron: null, zeker: false, schema_c: heeftSchema ? schemaSom : null, delen: uit };
  // een deel zonder bekend saldo: het totaal is onbekend (telt niet mee in de optelling), het bekende deel staat apart (review Codex MOET 3)
  if (bekend.length < uit.length) return { bedrag_c: null, bekend_c: bekend.reduce((a, x) => a + x.bedrag_c, 0), op: null, soort: 'onvolledig', bron: null, zeker: false, schema_c: null, delen: uit };
  const ops = bekend.map((x) => x.op).filter(Boolean).sort();
  const soorten = Array.from(new Set(bekend.map((x) => x.soort)));
  const bronnen = Array.from(new Set(bekend.map((x) => x.bron).filter(Boolean)));
  return {
    bedrag_c: bekend.reduce((a, x) => a + x.bedrag_c, 0),
    op: ops.length ? ops[0] : null,
    soort: soorten.length === 1 ? soorten[0] : 'gemengd',
    bron: bronnen.length === 1 ? bronnen[0] : (bronnen.length ? 'meerdere bronnen' : null),
    zeker: bekend.length === uit.length && bekend.every((x) => x.zeker),
    schema_c: heeftSchema ? schemaSom : null,
    delen: uit,
  };
}
// Eerstvolgende termijn na dag (alle delen op dezelfde dag opgeteld), anders de eerste vervaldatum na dag.
function eerstvolgende(L, dag) {
  if (!LOPEND.has(L.status)) return null;
  let op = null;
  const delen = delenVan(L, dag);
  for (const d of delen) { const x = d.sch.regels.find((y) => y.op > dag && y.termijn > 0); if (x && (!op || x.op < op)) op = x.op; }
  const vv = L.vervaldata.filter((x) => x.op > dag).sort((a, b) => (a.op < b.op ? -1 : 1))[0];
  if (vv && (!op || vv.op < op)) return { op: vv.op, bedrag_c: vv.bedrag_c != null ? vv.bedrag_c : null, tekst: vv.tekst, soort: 'vervaldatum' };
  if (!op) return null;
  let som = 0;
  for (const d of delen) for (const x of d.sch.regels) if (x.op === op) som += x.termijn;
  return { op, bedrag_c: som, tekst: 'termijn', soort: 'termijn' };
}
// Hoogste stand in een jaar (rekening-courant): de stand op 1 januari (laatste stand vóór het jaar) en elke stand in het jaar.
function hoogsteStand(L, jaar, tot) {   // tot = alleen standen tot en met die dag (Aandacht: tot vandaag)
  const begin = `${jaar}-01-01`, eind = tot && tot < `${jaar}-12-31` ? tot : `${jaar}-12-31`;
  const st = L.standen.filter((x) => !x.deel);
  const voor = st.filter((x) => x.op < begin).sort((a, b) => (a.op < b.op ? -1 : 1)).pop();
  const kand = st.filter((x) => x.op >= begin && x.op <= eind).map((x) => ({ op: x.op, bedrag_c: x.bedrag_c }));
  if (voor) kand.push({ op: begin, bedrag_c: voor.bedrag_c });
  if (!kand.length) return null;
  return kand.reduce((a, x) => (x.bedrag_c > a.bedrag_c || (x.bedrag_c === a.bedrag_c && x.op < a.op) ? x : a));
}
// Alle termijnen van de delen samen per dag (voor het scherm). Saldo = som van de delen na die dag.
function schemaSamen(L, dag) {
  const delen = delenVan(L, dag).filter((d) => d.sch.regels.length);
  if (!delen.length) return [];
  if (delen.length === 1) return delen[0].sch.regels.map((x) => Object.assign({}, x));
  const per = new Map();
  for (const d of delen) for (const x of d.sch.regels) {
    const r = per.get(x.op) || { op: x.op, termijn: 0, rente: 0, aflossing: 0, saldo: 0, soort: x.soort };
    r.termijn += x.termijn; r.rente += x.rente; r.aflossing += x.aflossing;
    per.set(x.op, r);
  }
  const lijst = Array.from(per.values()).sort((a, b) => (a.op < b.op ? -1 : 1));
  for (const r of lijst) r.saldo = delen.reduce((a, d) => a + (schemaSaldo(d.sch, r.op) || 0), 0);
  return lijst.map((r, i) => Object.assign(r, { nr: i + 1 }));
}
// Te veel regels: per jaar samenvatten (som van termijn/rente/aflossing, saldo eind van het jaar), met de komende 12 maanden voluit.
function schemaVoorScherm(regels, dag) {
  if (regels.length <= MAX_RIJEN_DETAIL) return { regels, per_jaar: false };
  const komend = maandPlus(dag, 12), uit = [], jaren = new Map();
  for (const x of regels) {
    if (x.op > dag && x.op <= komend) { uit.push(x); continue; }
    const j = x.op.slice(0, 4), r = jaren.get(j) || { op: `${j}-12-31`, jaar: j, termijn: 0, rente: 0, aflossing: 0, saldo: 0, aantal: 0 };
    r.termijn += x.termijn; r.rente += x.rente; r.aflossing += x.aflossing; r.saldo = x.saldo; r.aantal++;
    jaren.set(j, r);
  }
  return { regels: uit.concat(Array.from(jaren.values())).sort((a, b) => (a.op < b.op ? -1 : 1)), per_jaar: true };
}

// ── posities ──
function kantVan(L, positie, partijen) {
  const g = partijen.get(L.gever), n = partijen.get(L.nemer);
  if (positie === 'groep') {
    const gk = !!(g && KRING.has(g.positie)), nk = !!(n && KRING.has(n.positie));
    if (gk && nk) return 'binnen';
    return gk ? 'vordering' : nk ? 'schuld' : null;
  }
  if (g && g.positie === positie) return 'vordering';
  if (n && n.positie === positie) return 'schuld';
  return null;
}
function partijKort(p) { return p ? { id: p.id, naam: p.naam, soort: p.soort, positie: p.positie || null, groep: p.groep || null, kvk: p.kvk || null, toelichting: p.toelichting || null } : null; }
function regelVan(L, partijen, dag, kant) {
  const sal = leningSaldo(L, dag), vlg = eerstvolgende(L, dag);
  const g = partijen.get(L.gever), n = partijen.get(L.nemer);
  const tegen = kant === 'schuld' ? g : n;
  const hoofd = delenVan(L, dag).map((d) => d.v)[0] || null;
  const tegenBank = !!(tegen && tegen.soort === 'bank');
  return {
    id: L.id, naam: L.naam, soort: L.soort, status: L.status, teken: L.teken, valuta: L.valuta, kant,
    gever: partijKort(g), nemer: partijKort(n), tegenpartij: partijKort(tegen),
    saldo: sal, volgende: vlg, kort: L.kort || null,
    rente: hoofd && hoofd.rente != null ? String(hoofd.rente) : null, vorm: hoofd ? hoofd.vorm : null,
    delen: new Set(L.voorwaarden.map((v) => v.deel || '')).size,
    in_lening: L.in_lening || null, telt: !L.in_lening, bank: tegenBank,
    onzeker: L.onzeker.length, volgorde: L.volgorde,
  };
}
const geldTekst = (c) => { const v = Math.abs(c) / 100, [h, d] = v.toFixed(2).split('.'); return `${c < 0 ? '− ' : ''}€ ${h.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${d === '00' ? '' : ',' + d}`; };
const nlDag = (x) => (isoGoed(x || '') ? `${Number(x.slice(8, 10))}-${Number(x.slice(5, 7))}-${x.slice(0, 4)}` : '');
// Aandacht voor een positie: alleen als er iets is (rekening-courant boven de grens, lopende leningen zonder getekend contract).
function aandachtVan(rijen, leningen, dag) {
  const uit = [];
  for (const r of rijen) {
    const L = leningen.get(r.id);
    const g = L.voorwaarden.find((v) => v.grens_c != null);
    if (!g) continue;
    // de grens geldt het hele jaar: toets de hoogste stand tot vandaag, niet alleen de huidige (review Codex MOET 4)
    const h = hoogsteStand(L, dag.slice(0, 4), dag);
    const nu = r.saldo.bedrag_c;
    if (nu != null && nu > g.grens_c) {
      uit.push({ soort: 'grens', lening: L.id, tekst: `${L.naam} staat op ${geldTekst(nu)} (${nlDag(r.saldo.op)}), boven de grens van ${geldTekst(g.grens_c)}: dit jaar is rentedragend.`
        + (h ? ` Hoogste stand in ${dag.slice(0, 4)}: ${geldTekst(h.bedrag_c)} op ${nlDag(h.op)}.` : '') });
    } else if (h && h.bedrag_c > g.grens_c) {
      uit.push({ soort: 'grens', lening: L.id, tekst: `${L.naam} kwam in ${dag.slice(0, 4)} boven de grens van ${geldTekst(g.grens_c)} (hoogste stand ${geldTekst(h.bedrag_c)} op ${nlDag(h.op)}): dit jaar is rentedragend, ook al staat hij nu lager.` });
    }
  }
  const zonder = rijen.filter((r) => ['niet_getekend', 'contract_volgt', 'geen_contract'].includes(r.teken) && LOPEND.has(r.status));
  if (zonder.length) {
    const woord = { niet_getekend: 'niet getekend', contract_volgt: 'contract volgt', geen_contract: 'geen contract' };
    uit.push({ soort: 'teken', lening: null, tekst: `Zonder getekend contract: ${zonder.map((r) => `${r.naam} (${woord[r.teken]})`).join(', ')}.` });
  }
  return uit;
}
function vervaldataVan(rijen, leningen, dag) {
  const tot = maandPlus(dag, 3), uit = [];
  for (const r of rijen) {
    const L = leningen.get(r.id);
    if (!LOPEND.has(L.status)) continue;
    const delen = delenVan(L, dag);
    const per = new Map();
    for (const d of delen) for (const x of d.sch.regels) if (x.op > dag && x.op <= tot && x.termijn > 0) per.set(x.op, (per.get(x.op) || 0) + x.termijn);
    for (const [op, c] of per) uit.push({ op, lening: L.id, naam: L.naam, tekst: 'termijn', bedrag_c: c });
    for (const v of L.vervaldata) if (v.op > dag && v.op <= tot) uit.push({ op: v.op, lening: L.id, naam: L.naam, tekst: v.tekst, bedrag_c: v.bedrag_c });
  }
  return uit.sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.naam < b.naam ? -1 : 1));
}
function positieOverzicht(pos, leningen, partijen, dag) {
  const rijen = [], binnen = [];
  for (const L of leningen.values()) {
    const kant = kantVan(L, pos, partijen);
    if (!kant) continue;
    if (kant === 'binnen') { binnen.push(regelVan(L, partijen, dag, 'binnen')); continue; }
    rijen.push(regelVan(L, partijen, dag, kant));
  }
  const lopend = rijen.filter((r) => LOPEND.has(r.status)), archief = rijen.filter((r) => !LOPEND.has(r.status));
  // alleen euro's tellen op; een lening in een andere munt (dalasi) staat apart per valuta en wordt nooit omgerekend (review Codex MOET 1)
  const som = (k, f, val) => lopend.filter((r) => r.kant === k && r.telt && r.saldo.bedrag_c != null && r.valuta === (val || 'EUR') && (!f || f(r))).reduce((a, r) => a + r.saldo.bedrag_c, 0);
  const onbekend = lopend.filter((r) => r.telt && r.saldo.bedrag_c == null).length;
  const andere = Array.from(new Set(lopend.filter((r) => r.telt && r.valuta !== 'EUR').map((r) => r.valuta))).sort()
    .map((val) => ({ valuta: val, te_vorderen_c: som('vordering', null, val), schuldig_c: som('schuld', null, val) }));
  const sorteer = (a, b) => (a.volgorde - b.volgorde) || (a.naam < b.naam ? -1 : 1);
  const v = som('vordering'), s = som('schuld');
  return {
    positie: pos, valuta: 'EUR', te_vorderen_c: v, schuldig_c: s, netto_c: v - s, waarvan_bank_c: som('schuld', (r) => r.bank), onbekend, andere_valuta: andere,
    vorderingen: lopend.filter((r) => r.kant === 'vordering').sort(sorteer),
    schulden: lopend.filter((r) => r.kant === 'schuld').sort(sorteer),
    binnen: binnen.filter((r) => LOPEND.has(r.status)).sort(sorteer),
    archief: archief.concat(pos === 'groep' ? binnen.filter((r) => !LOPEND.has(r.status)) : []).sort(sorteer),
    aandacht: aandachtVan(lopend.concat(pos === 'groep' ? binnen.filter((r) => LOPEND.has(r.status)) : []), leningen, dag),
    vervaldata: vervaldataVan(lopend.concat(pos === 'groep' ? binnen : []), leningen, dag),
  };
}

// ── fase 2: de bank kijkt mee (wv4441, 30-11-2026; plan v2 § 3) ──
// Per verwachte post van een lening (termijn uit het schema, of een uitbetaling/aflossing uit het verloop) zoeken we de bankregel aan elke
// kant die een eigen partij met bankgegevens is. Vaste regels, geen taalmodel: tegenrekening (IBAN, of een vaste tekst uit de startvulling),
// richting, bedrag en een venster rond de vervaldatum; een betalingskenmerk van de lening gaat voor. Een bankregel hoort bij hooguit één post.
// Uitkomst per post één stip: groen (gezien, bedrag klopt), grijs (nog niet vervallen of nog binnen 5 werkdagen), oranje (ander bedrag of maar
// aan één kant), rood (meer dan 5 werkdagen te laat: open, of later ingehaald), geen (niet te controleren: de bank van die kant loopt niet zo
// ver of begint later). Blauw = een bankregel tussen twee partijen uit het register die bij geen post hoort; "ontdekt" = een betaling met
// lening/loan/voorschot zonder lening in het register. Nooit stil boeken: de koppeling verandert geen saldo van een lening, behalve de
// rekening-courant met "mutaties": die krijgt een afgeleide lopende stand (zeker = nee) naast de standen van de boekhouder.
const BANK_WOORDEN = /\b(lening|leningen|loan|aflossing|afbetaling|termijn|voorschot|rente|courant)\b/i;
const ONTDEK_WOORDEN = /\b(loan|lening|leen|voorschot)\b/i;
const RC_NIET = /\b(salaris|loon|nmbrs|dividend|management ?fee|vakantiegeld|declaratie)\b/i;
// alleen deze overboekingen tellen vanzelf in de lopende stand van een rekening-courant; de rest tussen dezelfde twee gaat naar Te koppelen
const RC_WEL = /(opname|courant|\br\/?c\b|lening|terugbetaling|retour|aflossing|afbetaling|voorschot|storting)/i;
const VENSTER_VOOR = 10;            // kalenderdagen vóór de vervaldatum telt nog als op tijd (bank boekt soms eerder)
const WERKDAGEN_TE_LAAT = 5;        // daarna is een termijn rood
const LAAT_MAX_DAGEN = 400;         // een latere betaling (inhaal) tot zo lang na de vervaldatum
const KOPPEL_MAANDEN = 12;          // Te koppelen (blauw) en leningen ontdekken kijken zo ver terug (oranje: ook 12 maanden)
const ONTDEK_MIN_C = 25000;         // vanaf € 250
const HORIZON_DAGEN = 45;           // posten tot zo ver vooruit in beeld (grijs)
const ONTDEK_NIET = /\b(salaris\w*|loon|winst\w*|huur|premie|belasting|btw)\b/i;
const IBAN_RE = /\b([A-Z]{2}\d{2}[A-Z]{4}\d{6,26})\b/;

function ibanNorm(x) { const s = String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(s) ? s : ''; }
function dagPlus(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function werkdagPlus(iso, n) { let d = iso, k = 0; while (k < n) { d = dagPlus(d, 1); const w = new Date(d + 'T12:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) k++; } return d; }
// een rekeningnummer nooit voluit op het scherm of in een kaart: alleen de laatste vier
// review Codex MOET 1: elke IBAN-vorm (ook DE/FR met alleen cijfers, kleine letters, groepjes van vier met spaties) en lange rekeningreeksen
const maskeer = (t) => String(t || '').replace(/\b[A-Za-z]{2}\d{2}(?:[A-Za-z0-9]{10,30}|(?: [A-Za-z0-9]{4}){2,7}(?: [A-Za-z0-9]{1,3})?)\b/g, (m) => '…' + m.replace(/\s/g, '').slice(-4));   // te veel maskeren mag, te weinig niet
function bankCfg(L) { const b = L.bank && typeof L.bank === 'object' ? L.bank : {}; return b; }
function margeVan(L) { const m = centen(bankCfg(L).marge); return m != null && m >= 0 ? m : 1; }   // standaard: op de cent (1 ct speling)

// De pools: een eigen partij met rekeningen; partijen met dezelfde bankgroep (privé en privé + Cynthia) delen hun rekeningen, want jullie
// betalen van elkaars rekening (gemeenschap van goederen).
function bankPools(partijen) {
  const pool = new Map(), ibanPool = new Map();
  for (const p of partijen.values()) {
    const rek = (p.rekeningen || []).map(ibanNorm).filter(Boolean);
    if (p.soort !== 'eigen' || !rek.length) continue;
    const k = p.bankgroep || p.id;
    const x = pool.get(k) || { id: k, partijen: [], ibans: new Set() };
    x.partijen.push(p.id); rek.forEach((i) => { x.ibans.add(i); ibanPool.set(i, k); });
    pool.set(k, x);
  }
  const vanPartij = new Map();
  for (const x of pool.values()) for (const id of x.partijen) vanPartij.set(id, x);
  return { pool, ibanPool, vanPartij };
}
// Herkent een bankregel deze partij als tegenpartij? IBAN (ook van de pool) of een vaste tekst (startvulling, of de lening zelf).
function herkent(regel, p, pools, extra) {
  if (!p) return false;
  const pl = pools.vanPartij.get(p.id);
  const ibans = new Set(pl ? Array.from(pl.ibans) : (p.rekeningen || []).map(ibanNorm).filter(Boolean));
  for (const i of (extra && extra.rekeningen) || []) { const n = ibanNorm(i); if (n) ibans.add(n); }
  if (regel.tegen_iban && ibans.has(regel.tegen_iban)) return true;
  const teksten = ((p.bank_tekst || []).concat((extra && extra.tekst) || [])).map((x) => String(x).toLowerCase()).filter((x) => x.length >= 4);
  const hooi = (regel.tegen_naam + ' ' + regel.tekst).toLowerCase();
  if (teksten.some((t) => hooi.includes(t))) return true;
  // laatste redmiddel voor een bedrijf zonder rekeningnummer of tekst: de kern van zijn naam in de naam van de tegenpartij (OurMind B.V. → "ourmind")
  if (p.soort !== 'bedrijf' || ibans.size || teksten.length) return false;
  const kern = naamKern(p.naam);
  return kern.length >= 5 && naamKern(regel.tegen_naam).includes(kern);
}
function naamKern(n) { return String(n || '').toLowerCase().replace(/\b(b\.?\s?v\.?|n\.?\s?v\.?|u\.?\s?a\.?|holding)(?=\s|$)/g, ' ').replace(/[^a-z0-9]+/g, ''); }
// De verwachte posten van een lening. naar = welke kant het geld ontvangt.
function postenVan(L, dag, alles) {   // alles = ook de termijnen na de horizon (nodig om een afkoop van k termijnen te herkennen)
  if (L.valuta !== 'EUR' || bankCfg(L).uit) return [];
  const van = isoGoed(bankCfg(L).van || '') ? bankCfg(L).van : null;
  const eind = LOPEND.has(L.status) ? null : (L.verloop.map((x) => x.op).sort().pop() || null);
  const tot = alles ? '9999-12-31' : dagPlus(dag, HORIZON_DAGEN), uit = [];
  for (const r of schemaSamen(L, dag)) {
    if (!(r.termijn > 0) || r.soort === 'bijgeschreven' || r.op > tot || (van && r.op < van) || (eind && r.op > eind)) continue;
    uit.push({ sleutel: 't' + r.op, soort: 'termijn', op: r.op, c: r.termijn, naar: 'gever' });
  }
  // review Codex MOET 4: de sleutel komt uit datum, soort en bedrag (de startvulling vervangt de verlooprijen, het rij-id is niet blijvend)
  const gezien = new Map();
  for (const v of L.verloop.slice().sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.id - b.id))) {
    if (v.bank === 0 || !(v.bedrag_c > 0) || !['uitbetaling', 'aflossing', 'termijn'].includes(v.soort) || v.op > tot) continue;
    const basis = 'v' + v.op + v.soort.charAt(0) + v.bedrag_c, n = (gezien.get(basis) || 0) + 1;
    gezien.set(basis, n);
    uit.push({ sleutel: n > 1 ? basis + '-' + n : basis, soort: v.soort, op: v.op, c: v.bedrag_c, naar: v.soort === 'uitbetaling' ? 'nemer' : 'gever', tekst: v.tekst });
  }
  return uit.sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.sleutel < b.sleutel ? -1 : 1));
}
function kantenVan(L, partijen, pools) {
  const uit = [];
  for (const rol of ['gever', 'nemer']) {
    const p = partijen.get(L[rol]), pl = p && pools.vanPartij.get(p.id);
    if (!pl) continue;
    const ander = partijen.get(rol === 'gever' ? L.nemer : L.gever);
    if (ander && pools.vanPartij.get(ander.id) === pl) continue;   // beide kanten in dezelfde pool: geen bankverkeer te zien
    uit.push({ rol, partij: p, pool: pl, ander, extra: ander && ander.soort !== 'eigen' ? bankCfg(L).tegen || null : null });
  }
  return uit;
}
// review Codex MOET 2: een post is pas 'open' als ELKE rekening van de pool die rond de vervaldatum in gebruik was (begonnen vóór de datum en
// toen nog bijgewerkt) bijgewerkt is tot na het venster. Eén achterlopende rekening = niet te controleren (nooit vals rood).
function gedekt(pool, dekking, op, grens) {
  // in gebruik = begonnen vóór de datum en (nog actief, of opgeheven na de datum); een actieve rekening die achterloopt telt dus mee
  const rel = Array.from(pool.ibans).map((i) => dekking.get(i)).filter((d) => d && d.van && d.tot && d.van <= op && (d.actief !== false || d.tot >= op));
  return rel.length > 0 && rel.every((d) => d.tot >= grens);
}
function dekkingVan(pool, dekking) {
  let van = null, tot = null;
  for (const i of pool.ibans) { const d = dekking.get(i); if (!d) continue; if (!van || d.van < van) van = d.van; if (!tot || d.tot > tot) tot = d.tot; }
  return { van, tot };
}
const regelKort = (r) => ({ id: r.id, op: r.op, c: r.c, tegen: maskeer(r.tegen_naam).slice(0, 60), tekst: maskeer(r.tekst).slice(0, 120), bron: r.bron });
const klopt = (a, b, marge) => Math.abs(Math.abs(a) - b) <= marge;

// De koppeling. In: leningen (Map, met verloop.bank en lening.bank), partijen (Map, met rekeningen/bank_tekst/bankgroep), regels (genormaliseerde
// bankregels: { id, iban, bron, op, c, tegen_iban, tegen_naam, tekst }), dekking (Map iban → { van, tot }), handmatig ([{ sleutel, notitie, op }]),
// dag. Uit: { per: Map(lening → { posten, mutaties, rc }), te_koppelen, ontdekt, telling }. Puur: schrijft niets.
function koppel(o) {
  const { leningen, partijen, regels, dekking, dag } = o;
  const pools = bankPools(partijen);
  const hand = new Map((o.handmatig || []).map((h) => [h.sleutel, h]));
  const gebruikt = new Set();
  const opIban = new Map();
  for (const r of regels) { if (!pools.ibanPool.has(r.iban)) continue; const l = opIban.get(r.iban) || []; l.push(r); opIban.set(r.iban, l); }
  for (const l of opIban.values()) l.sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.id < b.id ? -1 : 1));
  const regelsVan = (pool) => Array.from(pool.ibans).flatMap((i) => opIban.get(i) || []);
  const per = new Map();
  // eerst leningen met een kenmerk, dan de lopende, dan het archief; rekening-courant met mutaties als laatste (die krijgt de rest)
  const volg = Array.from(leningen.values()).sort((a, b) => ((bankCfg(a).mutaties ? 1 : 0) - (bankCfg(b).mutaties ? 1 : 0)) || ((a.kenmerk ? 0 : 1) - (b.kenmerk ? 0 : 1))
    || ((LOPEND.has(a.status) ? 0 : 1) - (LOPEND.has(b.status) ? 0 : 1)) || (a.volgorde - b.volgorde));
  // review Codex MOET 3: een regel met het kenmerk van een lening is voor die lening; een andere lening mag hem niet zonder dat kenmerk pakken
  const kenmerken = Array.from(new Set(Array.from(leningen.values()).map((L) => (L.kenmerk ? String(L.kenmerk).toLowerCase() : null)).filter((x) => x && x.length >= 4)));
  const kenmerkVan = (r) => { const t = (r.tekst + ' ' + r.tegen_naam).toLowerCase(); return kenmerken.find((k) => t.includes(k)) || null; };
  for (const L of volg) {
    const posten = postenVan(L, dag, true), kanten = kantenVan(L, partijen, pools), marge = margeVan(L);
    const uitPosten = posten.map((p) => Object.assign({}, p, { kanten: [] }));
    for (const k of kanten) {
      const eigenKenmerk = L.kenmerk ? String(L.kenmerk).toLowerCase() : null;
      const cand = regelsVan(k.pool).filter((r) => herkent(r, k.ander, pools, k.extra) && (() => { const km = kenmerkVan(r); return !km || km === eigenKenmerk; })())
        .sort((a, b) => (a.op < b.op ? -1 : 1));
      const st = uitPosten.map((p) => ({ rol: k.rol, partij: k.partij.id, naam: k.partij.naam, teken: p.naar === k.rol ? 1 : -1, status: null, regel: null }));
      const vrij = (r, p, s) => !gebruikt.has(r.id) && Math.sign(r.c) === s.teken;
      const zet = (i, r, status, extra) => { st[i].status = status; st[i].regel = r; Object.assign(st[i], extra || {}); gebruikt.add(r.id); };
      const venster = (p) => [dagPlus(p.op, -VENSTER_VOOR), werkdagPlus(p.op, WERKDAGEN_TE_LAAT)];
      const kenmerk = L.kenmerk ? String(L.kenmerk).toLowerCase() : null;
      // A. kenmerk + bedrag, dan bedrag op tijd (dichtstbij de vervaldatum)
      for (const metKenmerk of kenmerk ? [true, false] : [false]) {
        uitPosten.forEach((p, i) => {
          if (st[i].status) return;
          const [a, b] = venster(p);
          let best = null;
          for (const r of cand) {
            if (r.op < a) continue; if (r.op > b) break;
            if (!vrij(r, p, st[i]) || !klopt(r.c, p.c, marge)) continue;
            if (metKenmerk && !(r.tekst + ' ' + r.tegen_naam).toLowerCase().includes(kenmerk)) continue;
            if (!best || Math.abs(dagenTussen(p.op, r.op)) < Math.abs(dagenTussen(p.op, best.op))) best = r;
          }
          if (best) zet(i, best, 'gezien');
        });
      }
      // B. toewijzing uit de startvulling: één betaling voor een reeks termijnen (bijv. inhaalbetaling jan–okt 2026)
      for (const t of bankCfg(L).toewijzing || []) {
        const bedrag = centen(t.bedrag);
        if (!isoGoed(t.op || '') || bedrag == null) continue;
        const teken = k.rol === 'gever' ? 1 : -1;   // termijnen gaan naar de gever
        const r = cand.find((x) => !gebruikt.has(x.id) && Math.abs(dagenTussen(t.op, x.op)) <= 5 && klopt(x.c, bedrag, marge) && Math.sign(x.c) === teken);
        if (!r) continue;
        let n = 0;
        uitPosten.forEach((p, i) => {
          if (st[i].status || p.soort !== 'termijn' || p.op < t.van || p.op > t.tot) return;
          const laat = r.op > venster(p)[1];
          st[i].status = laat ? 'laat' : 'gezien'; st[i].regel = r; st[i].deel = true; n++;
        });
        if (n) gebruikt.add(r.id);
      }
      // C. later betaald: een regel van k × de termijn betaalt de k oudste open termijnen (op volgorde, zoals een schuldenaar aflost)
      for (const r of cand) {
        if (gebruikt.has(r.id)) continue;
        const open = uitPosten.map((p, i) => i).filter((i) => !st[i].status && uitPosten[i].soort === 'termijn' && venster(uitPosten[i])[1] < r.op
          && dagenTussen(uitPosten[i].op, r.op) <= LAAT_MAX_DAGEN && Math.sign(r.c) === st[i].teken);
        if (!open.length) continue;
        let k = 0, som = 0;
        for (let n = 1; n <= open.length; n++) {
          som += uitPosten[open[n - 1]].c;
          if (klopt(r.c, som, marge * n)) { k = n; break; }
          if (som > Math.abs(r.c) + marge * n) break;
        }
        if (!k) continue;
        open.slice(0, k).forEach((i) => { st[i].status = 'laat'; st[i].regel = r; st[i].deel = k > 1; });
        gebruikt.add(r.id);
      }
      // C1. vooruit of afgekocht: een regel binnen het venster van een open termijn van k × de termijn (k ≥ 2) betaalt die en de k − 1 volgende
      //     (lease 2022: één betaling van 11 termijnen bij de inruil). Alleen als die volgende termijnen er zijn en hetzelfde bedrag hebben.
      for (const r of cand) {
        if (gebruikt.has(r.id)) continue;
        const i0 = uitPosten.findIndex((p, i) => !st[i].status && p.soort === 'termijn' && Math.sign(r.c) === st[i].teken && r.op >= venster(p)[0] && r.op <= venster(p)[1]);
        if (i0 < 0) continue;
        const reeks = uitPosten.map((p, i) => i).filter((i) => i >= i0 && uitPosten[i].soort === 'termijn');
        // som van de termijnen, of k × de eerste (een afkoop rekent soms de laatste, kleinere termijn als een volle)
        let k = 0, som = 0;
        const c0 = uitPosten[i0].c;
        for (let n = 1; n <= reeks.length; n++) {
          if (st[reeks[n - 1]].status) break;
          som += uitPosten[reeks[n - 1]].c;
          if (n >= 2 && (klopt(r.c, som, marge * n) || klopt(r.c, c0 * n, marge * n))) { k = n; break; }
          if (Math.min(som, c0 * n) > Math.abs(r.c) + marge * n) break;
        }
        if (!k) continue;
        reeks.slice(0, k).forEach((i, j) => { st[i].status = 'gezien'; st[i].regel = r; st[i].deel = true; if (j) st[i].vooruit = true; });
        gebruikt.add(r.id);
      }
      // D. op tijd, ander bedrag: alleen als de omschrijving over een lening gaat (of het kenmerk noemt)
      uitPosten.forEach((p, i) => {
        if (st[i].status) return;
        const [a, b] = venster(p);
        const r = cand.find((x) => x.op >= a && x.op <= b && vrij(x, p, st[i]) && (BANK_WOORDEN.test(x.tekst) || (kenmerk && x.tekst.toLowerCase().includes(kenmerk))));
        if (r) zet(i, r, 'afwijkend', { verschil_c: Math.abs(r.c) - p.c });
      });
      // de rest: wacht, geen bankgegevens, of open
      uitPosten.forEach((p, i) => {
        if (st[i].status) return;
        const grens = venster(p)[1];
        if (grens >= dag) st[i].status = 'wacht';
        else if (!gedekt(k.pool, dekking, p.op, grens)) st[i].status = 'geen_data';
        else st[i].status = 'open';
      });
      uitPosten.forEach((p, i) => p.kanten.push(Object.assign(st[i], { regel: st[i].regel ? regelKort(st[i].regel) : null, betaald_op: st[i].regel ? st[i].regel.op : null })));
    }
    for (const p of uitPosten) Object.assign(p, stipVan(p, dag, hand.get(L.id + ':' + p.sleutel)));
    const horizon = dagPlus(dag, HORIZON_DAGEN);
    per.set(L.id, { posten: uitPosten.filter((p) => p.op <= horizon), kanten: kanten.map((k) => ({ rol: k.rol, partij: k.partij.id, naam: k.partij.naam, dekking: dekkingVan(k.pool, dekking) })), mutaties: [], rc: null });
    if (bankCfg(L).mutaties) per.get(L.id).rc = rcUitBank(L, kanten, regelsVan, pools, gebruikt, dag);
  }
  // blauw en ontdekt: wat over is, in de laatste 12 maanden. Per paar (eigen pool ↔ andere pool of partij) de leningen ertussen; staat er een
  // rekening-courant of kapitaalrekening tussen, dan hoort al het andere verkeer daar (geen blauw). Tussen twee eigen pools één kant tonen.
  const sinds = maandPlus(dag, -KOPPEL_MAANDEN), te_koppelen = [], ontdektPer = new Map();
  const tussen = new Map();
  const sleutelVan = (id) => { const pl = pools.vanPartij.get(id); return pl ? 'pool:' + pl.id : 'p:' + id; };
  for (const L of leningen.values()) for (const [a, b] of [[L.gever, L.nemer], [L.nemer, L.gever]]) {
    const pl = pools.vanPartij.get(a); if (!pl) continue;
    const x = tussen.get(pl.id) || new Map(), k = sleutelVan(b);
    const y = x.get(k) || { partij: partijen.get(b), leningen: [] };
    if (!y.leningen.includes(L)) y.leningen.push(L);
    x.set(k, y); tussen.set(pl.id, x);
  }
  const KRING_POOL = (pl) => pl.partijen.some((id) => KRING.has((partijen.get(id) || {}).positie));
  for (const pl of pools.pool.values()) {
    for (const r of regelsVan(pl)) {
      if (gebruikt.has(r.id) || r.op < sinds || r.op > dag) continue;
      let gevonden = null;
      for (const [k, y] of tussen.get(pl.id) || new Map()) {
        if (y.partij && (herkent(r, y.partij, pools, null) || y.leningen.some((L) => bankCfg(L).tegen && y.partij.soort !== 'eigen' && herkent(r, { id: '-', soort: '-', rekeningen: [], bank_tekst: [] }, pools, bankCfg(L).tegen)))) { gevonden = Object.assign({ sleutel: k }, y); break; }
      }
      if (gevonden) {
        const tegenPool = pools.vanPartij.get(gevonden.partij.id);
        if (tegenPool) { const td = dekkingVan(tegenPool, dekking); if (td.tot && td.tot >= r.op && td.van && td.van <= r.op && tegenPool.id < pl.id) continue; }
        // rekening-courant met mutaties: wat er na de laatste stand van de boekhouder tussen jullie ging en niet vanzelf meetelde → Te koppelen
        // ("hoort deze bij de rekening-courant?"); salaris, dividend en declaraties niet
        const rcm = gevonden.leningen.find((L) => bankCfg(L).mutaties && per.get(L.id) && per.get(L.id).rc);
        if (rcm) {
          if (r.op > per.get(rcm.id).rc.vanaf.op && !hand.has('r:' + r.id) && !RC_NIET.test(r.tekst + ' ' + r.tegen_naam)) te_koppelen.push({ soort: 'blauw', sleutel: 'r:' + r.id,
            pool: pl.id, regel: regelKort(r), tegenpartij: gevonden.partij.naam, leningen: [{ id: rcm.id, naam: rcm.naam }], vraag: 'rekening-courant' });
          continue;
        }
        if (gevonden.leningen.some((L) => L.soort === 'rekening-courant' || L.soort === 'kapitaal')) continue;   // hoort in de rekening-courant (zonder bankstand)
        if (hand.has('r:' + r.id)) continue;
        const termijnen = new Set(gevonden.leningen.flatMap((L) => L.voorwaarden.map((v) => v.termijn_c).filter((c) => c > 0)));
        if (BANK_WOORDEN.test(r.tekst) || termijnen.has(Math.abs(r.c))) te_koppelen.push({ soort: 'blauw', sleutel: 'r:' + r.id, pool: pl.id, regel: regelKort(r),
          tegenpartij: gevonden.partij.naam, leningen: gevonden.leningen.map((L) => ({ id: L.id, naam: L.naam })) });
        continue;
      }
      // leningen ontdekken: alleen vanuit de eigen kring (de maatschap Groenhouten betaalt zijn maten voorschotten; dat zijn geen leningen)
      if (!KRING_POOL(pl) || r.c >= 0 || Math.abs(r.c) < ONTDEK_MIN_C) continue;
      const hooi = r.tekst + ' ' + r.tegen_naam;
      if (!ONTDEK_WOORDEN.test(hooi) || ONTDEK_NIET.test(hooi)) continue;
      if (r.tegen_iban && pools.ibanPool.get(r.tegen_iban)) continue;   // tussen eigen rekeningen: geen nieuwe lening
      const k = pl.id + '|' + (r.tegen_iban || naamKern(r.tegen_naam) || '?');
      const x = ontdektPer.get(k) || { pool: pl.id, regels: [] };
      x.regels.push(r);
      ontdektPer.set(k, x);
    }
  }
  // per tegenpartij één voorstel; handmatig gezien op een regel verbergt die en alles ervóór van dezelfde tegenpartij
  const ontdekt = [];
  for (const x of ontdektPer.values()) {
    const merk = x.regels.filter((r) => hand.has('r:' + r.id)).map((r) => r.op).sort().pop() || null;
    const rest = x.regels.filter((r) => !merk || r.op > merk).sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.id < b.id ? -1 : 1));
    if (!rest.length) continue;
    const laatste = rest[rest.length - 1];
    ontdekt.push({ soort: 'ontdekt', sleutel: 'r:' + laatste.id, pool: x.pool, regel: regelKort(laatste), aantal: rest.length, som_c: rest.reduce((a, r) => a + Math.abs(r.c), 0), eerste_op: rest[0].op });
  }
  for (const [id, x] of per) {
    const L = leningen.get(id);
    if (!LOPEND.has(L.status)) continue;
    for (const p of x.posten) if (p.stip === 'oranje' && p.op >= sinds) te_koppelen.push({ soort: 'oranje', sleutel: id + ':' + p.sleutel, lening: { id, naam: L.naam }, post: p });
  }
  te_koppelen.sort((a, b) => ((b.post ? b.post.op : b.regel.op) < (a.post ? a.post.op : a.regel.op) ? -1 : 1));
  ontdekt.sort((a, b) => (b.regel.op < a.regel.op ? -1 : 1));
  return { per, te_koppelen, ontdekt };
}
// Eén stip per post uit de kanten.
function stipVan(p, dag, h) {
  if (h) return { stip: 'groen', handmatig: { notitie: h.notitie, op: h.op } };
  const ks = p.kanten, st = ks.map((k) => k.status);
  if (st.length && st.every((s) => s === 'gezien') && ks.some((k) => k.vooruit)) return { stip: 'groen', reden: 'vooruit' };
  if (p.op > dag || (st.length && st.every((s) => s === 'wacht' || s === 'gezien') && st.includes('wacht'))) return { stip: 'grijs' };
  const meet = ks.filter((k) => k.status !== 'geen_data');
  if (!meet.length) return { stip: 'geen' };
  const s = meet.map((k) => k.status);
  const gezien = (x) => x === 'gezien' || x === 'laat' || x === 'afwijkend';
  if (s.includes('open') && s.some(gezien)) return { stip: 'oranje', reden: 'een_kant' };
  if (s.includes('open')) return { stip: 'rood', reden: 'open' };
  if (s.includes('wacht') && s.some(gezien)) return { stip: 'grijs' };
  if (s.includes('laat')) return { stip: 'rood', reden: 'laat', ingehaald_op: meet.filter((k) => k.status === 'laat').map((k) => k.betaald_op).sort().pop() };
  if (s.includes('afwijkend')) return { stip: 'oranje', reden: 'bedrag' };
  return { stip: 'groen' };
}
// Rekening-courant met mutaties: lopende stand = laatste stand van de boekhouder + wat er daarna tussen de twee partijen over de bank ging
// (salaris en dividend niet). Alleen de kant van de gever telt (anders twee keer); zonder bankgegevens bij de gever de kant van de nemer.
function rcUitBank(L, kanten, regelsVan, pools, gebruikt, dag) {
  const k = kanten.find((x) => x.rol === 'gever') || kanten[0];
  if (!k) return null;
  const st = L.standen.filter((x) => !x.deel && x.soort !== 'bank').sort((a, b) => (a.op < b.op ? -1 : 1)).pop();
  if (!st) return null;
  const mut = [], jaar = dag.slice(0, 4), begin = jaar + '-01-01';
  let stand = st.bedrag_c, hoog = st.op >= begin ? { op: st.op, bedrag_c: st.bedrag_c } : null;
  for (const r of regelsVan(k.pool).filter((x) => x.op > st.op && x.op <= dag && !gebruikt.has(x.id) && herkent(x, k.ander, pools, null) && RC_WEL.test(x.tekst) && !RC_NIET.test(x.tekst + ' ' + x.tegen_naam))
    .sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.id < b.id ? -1 : 1))) {
    if (!hoog && r.op >= begin) hoog = { op: begin, bedrag_c: stand };   // de stand op 1 januari telt mee
    stand += k.rol === 'gever' ? -r.c : r.c;   // de gever betaalt uit (negatief): de stand loopt op
    gebruikt.add(r.id);
    mut.push(Object.assign(regelKort(r), { stand_c: stand }));
    if (r.op >= begin && stand > hoog.bedrag_c) hoog = { op: r.op, bedrag_c: stand };
  }
  if (!hoog) hoog = { op: begin, bedrag_c: stand };
  return { vanaf: { op: st.op, bedrag_c: st.bedrag_c, bron: st.bron }, stand_c: stand, op: mut.length ? mut[mut.length - 1].op : st.op, mutaties: mut, hoogste_jaar: hoog, kant: k.rol };
}
// Rood = één Voor jou-kaart: alleen open rode posten van lopende leningen die nog niet gemeld zijn. Geen nieuwe = geen kaart (stilte).
function roodKaart(kop, gemeld, leningen, dag) {
  const open = [];
  for (const [id, x] of kop.per) {
    const L = leningen.get(id);
    if (!L || !LOPEND.has(L.status)) continue;
    for (const p of x.posten) if (p.stip === 'rood' && p.reden === 'open') open.push({ lening: L, post: p, sleutel: id + ':' + p.sleutel });
  }
  const nieuw = open.filter((x) => !gemeld.has(x.sleutel));
  if (!nieuw.length) return { kaart: null, open: open.map((x) => x.sleutel), nieuw: [] };
  // review Codex MOET 6: de kaart noemt precies de posten die hij registreert (de nieuwe); oudere open posten staan op hun eigen kaart
  const per = new Map();
  for (const x of nieuw) { const l = per.get(x.lening.id) || []; l.push(x); per.set(x.lening.id, l); }
  const mnd = (iso) => `${['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  const regels = Array.from(per.values()).map((l) => {
    const ops = l.map((x) => x.post.op).sort(), som = l.reduce((a, x) => a + x.post.c, 0);
    const wat = l.every((x) => x.post.soort === 'termijn') ? (l.length === 1 ? 'termijn' : 'termijnen') : (l.length === 1 ? 'betaling' : 'betalingen');
    return `${l[0].lening.naam}: ${l.length} ${wat} (${ops.length > 1 ? mnd(ops[0]) + ' – ' + mnd(ops[ops.length - 1]) : nlDag(ops[0])}), samen ${geldTekst(som)}`;
  });
  const waarom = ('Niet op de bank gezien, meer dan 5 werkdagen na de vervaldatum: ' + regels.join('; ') + '. De app boekt en betaalt zelf niets.').slice(0, 400);
  return {
    kaart: {
      sleutel: 'holdinglener-rood-' + fnv(nieuw.map((x) => x.sleutel).sort().join('|')).slice(0, 12),
      soort: 'doen', waar: 'overal', duur_min: 5,
      titel: 'HoldingLener — betaling niet op de bank gezien',
      waarom,
      stappen: ['Open Apps › HoldingLener en tik op de lening; bij Bank zie je per termijn welke rood is.',
        'Wel betaald, maar contant, via Western Union of van een andere rekening? Tik bij die termijn op Handmatig gezien en zet erbij hoe.',
        'Niet betaald? Dan weet je nu wat er openstaat. Deze kaart gaat vanzelf dicht als de betaling op de bank staat of je hem handmatig als gezien zet.'],
      herkomst: { module: 'holdinglener', werk: true, doel: { scherm: 'holdinglener' } },
    },
    open: open.map((x) => x.sleutel), nieuw: nieuw.map((x) => x.sleutel),
  };
}

// ── startvulling ──
function fnv(t) {   // korte vaste vingerafdruk zonder crypto (twee FNV-1a-rondes van 32 bit)
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ c ^ (i & 255), 0x01000193) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
const tekstOf = (x, max) => (x === null || x === undefined || x === '' ? null : String(x).slice(0, max || 2000));
function controleer(start) {   // vorm van de startvulling; een fout noemt alleen het veld, nooit een bedrag of naam
  if (!start || typeof start !== 'object' || !Array.isArray(start.partijen) || !Array.isArray(start.leningen)) throw new Fout(400, 'startvulling: partijen en leningen ontbreken');
  const ids = new Set();
  start.partijen.forEach((p, i) => {
    if (!p || typeof p.id !== 'string' || !/^[a-z0-9_-]{1,60}$/.test(p.id) || !p.naam) throw new Fout(400, `startvulling: partij ${i + 1} zonder geldige id of naam`);
    if (!['eigen', 'persoon', 'bedrijf', 'bank', 'groep'].includes(p.soort)) throw new Fout(400, `startvulling: partij ${i + 1} heeft een onbekende soort`);
    if (p.positie != null && (!POSITIE_IDS.has(p.positie) || p.positie === 'groep')) throw new Fout(400, `startvulling: partij ${i + 1} heeft een onbekende positie`);
    if (ids.has(p.id)) throw new Fout(400, `startvulling: partij ${i + 1} dubbel`);
    if (p.rekeningen != null && (!Array.isArray(p.rekeningen) || p.rekeningen.some((x) => !ibanNorm(x)))) throw new Fout(400, `startvulling: partij ${i + 1} heeft een ongeldig rekeningnummer`);
    if (p.bank_tekst != null && (!Array.isArray(p.bank_tekst) || p.bank_tekst.some((x) => typeof x !== 'string' || x.trim().length < 4))) throw new Fout(400, `startvulling: partij ${i + 1} bank_tekst ongeldig (minstens 4 tekens)`);
    if (p.bankgroep != null && !/^[a-z0-9_-]{1,40}$/.test(String(p.bankgroep))) throw new Fout(400, `startvulling: partij ${i + 1} bankgroep ongeldig`);
    ids.add(p.id);
  });
  const lids = new Set();
  start.leningen.forEach((l, i) => {
    const w = `startvulling: lening ${i + 1}`;
    if (!l || typeof l.id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(l.id) || !l.naam) throw new Fout(400, `${w} zonder geldige id of naam`);
    if (lids.has(l.id)) throw new Fout(400, `${w} dubbel`);
    lids.add(l.id);
    if (!ids.has(l.gever) || !ids.has(l.nemer) || l.gever === l.nemer) throw new Fout(400, `${w}: gever of nemer onbekend`);
    if (!SOORTEN.has(l.soort)) throw new Fout(400, `${w}: onbekende soort`);
    if (!STATUSSEN.has(l.status)) throw new Fout(400, `${w}: onbekende status`);
    if (!TEKEN.has(l.teken)) throw new Fout(400, `${w}: onbekende tekenstand`);
    if (l.saldo_uit && !['schema', 'stand'].includes(l.saldo_uit)) throw new Fout(400, `${w}: saldo_uit onbekend`);
    for (const v of l.voorwaarden || []) {
      if (!VORMEN.has(v.vorm) || !isoGoed(v.vanaf || '')) throw new Fout(400, `${w}: voorwaarden zonder vorm of vanaf`);
      for (const k of ['eerste', 'einde', 'rentevast_tot', 'start_op']) if (v[k] != null && !isoGoed(v[k])) throw new Fout(400, `${w}: datum ${k} ongeldig`);
      for (const k of ['hoofdsom', 'termijn', 'aflossing', 'start', 'maximum', 'grens']) if (v[k] != null && centen(v[k]) === null) throw new Fout(400, `${w}: bedrag ${k} ongeldig`);
      if (v.rente != null && renteGetal(v.rente) === null) throw new Fout(400, `${w}: rente ongeldig`);
    }
    for (const s of l.standen || []) if (!isoGoed(s.op || '') || centen(s.bedrag) === null || !s.bron) throw new Fout(400, `${w}: stand zonder datum, bedrag of bron`);
    for (const s of l.verloop || []) if (!isoGoed(s.op || '') || !s.tekst || (s.bedrag != null && centen(s.bedrag) === null)) throw new Fout(400, `${w}: verloop zonder datum of tekst`);
    for (const s of l.vervaldata || []) if (!isoGoed(s.op || '') || !s.tekst) throw new Fout(400, `${w}: vervaldatum zonder datum of tekst`);
    for (const s of l.onzeker || []) if (!s || !s.tekst) throw new Fout(400, `${w}: niet-zeker zonder tekst`);
    if (l.bank != null) {   // fase 2: { van?, marge?, mutaties?, uit?, toewijzing?: [{ op, bedrag, van, tot }], tegen?: { rekeningen?, tekst? } }
      const b = l.bank;
      if (typeof b !== 'object' || Array.isArray(b)) throw new Fout(400, `${w}: bank is geen object`);
      if (b.van != null && !isoGoed(b.van)) throw new Fout(400, `${w}: bank.van ongeldig`);
      if (b.marge != null && centen(b.marge) === null) throw new Fout(400, `${w}: bank.marge ongeldig`);
      for (const t of b.toewijzing || []) if (!isoGoed(t.op || '') || !isoGoed(t.van || '') || !isoGoed(t.tot || '') || centen(t.bedrag) === null) throw new Fout(400, `${w}: bank.toewijzing ongeldig`);
      if (b.tegen != null && ((b.tegen.rekeningen || []).some((x) => !ibanNorm(x)) || (b.tegen.tekst || []).some((x) => typeof x !== 'string' || x.trim().length < 4))) throw new Fout(400, `${w}: bank.tegen ongeldig`);
    }
  });
  for (const l of start.leningen) if (l.in_lening && !lids.has(l.in_lening)) throw new Fout(400, 'startvulling: in_lening verwijst naar een onbekende lening');
}

function bankSchoon(b) {   // alleen de bekende velden van lening.bank (fase 2)
  if (!b || typeof b !== 'object') return {};
  const u = {};
  if (isoGoed(b.van || '')) u.van = b.van;
  if (b.marge != null && centen(b.marge) !== null) u.marge = String(b.marge);
  if (b.mutaties) u.mutaties = true;
  if (b.uit) u.uit = true;
  if (Array.isArray(b.toewijzing)) u.toewijzing = b.toewijzing.slice(0, 20).map((t) => ({ op: t.op, bedrag: String(t.bedrag), van: t.van, tot: t.tot }));
  if (b.tegen && typeof b.tegen === 'object') u.tegen = { rekeningen: (b.tegen.rekeningen || []).map(ibanNorm).filter(Boolean).slice(0, 10), tekst: (b.tegen.tekst || []).map((x) => String(x).slice(0, 60)).slice(0, 10) };
  return u;
}

function maak(o) {
  const map = o.map;
  const dbPad = path.join(map, 'holdinglener.sqlite');
  const startPad = path.join(map, 'startvulling.json');
  const nu = typeof o.nu === 'function' ? o.nu : () => new Date();
  const bankstand = typeof o.bankstand === 'function' ? o.bankstand : null;
  function mappen() { if (!fs.existsSync(map)) fs.mkdirSync(map, { recursive: true, mode: 0o700 }); try { fs.chmodSync(map, 0o700); } catch (e) { /* niet van ons */ } }
  function open(alleenLezen) {
    const { DatabaseSync } = require('node:sqlite');
    mappen();
    const nieuw = !fs.existsSync(dbPad);
    if (alleenLezen && nieuw) return null;
    const db = new DatabaseSync(dbPad, alleenLezen ? { readOnly: true } : {});
    if (!alleenLezen) {
      if (nieuw) { try { fs.chmodSync(dbPad, 0o600); } catch (e) { /* al gezet */ } }
      db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE;');
      db.exec(SCHEMA);
      // fase 2 (wv4441): kolommen erbij op een bestaande databank (herhaalbaar)
      const kol = (t) => new Set(db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((x) => x.name));
      const erbij = [['partij', 'rekeningen', "TEXT NOT NULL DEFAULT '[]'"], ['partij', 'bank_tekst', "TEXT NOT NULL DEFAULT '[]'"], ['partij', 'bankgroep', 'TEXT'],
        ['lening', 'bank', "TEXT NOT NULL DEFAULT '{}'"], ['verloop', 'bank', 'INTEGER']];
      for (const [t, k, def] of erbij) if (!kol(t).has(k)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${k} ${def}`);
      db.prepare("INSERT INTO meta (sleutel, waarde) VALUES ('schema', ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde").run(String(SCHEMA_VERSIE));
    }
    return db;
  }
  function metDb(f, schrijf) {
    const db = open(!schrijf);
    if (!db) return f(null);
    try {
      if (!schrijf) return f(db);
      db.exec('BEGIN IMMEDIATE');
      try { const u = f(db); db.exec('COMMIT'); return u; } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* al weg */ } throw e; }
    } finally { db.close(); }
  }
  // De startvulling inlezen: partijen bijwerken, leningen van de startvulling (herkomst 'startvulling') met al hun regels vervangen, één
  // regel in het logboek. Leningen die later in de app zijn gemaakt (herkomst anders) blijven staan.
  function vul(start, vinger) {
    controleer(start);
    const tijd = nu().toISOString();
    return metDb((db) => {
      const insP = db.prepare(`INSERT INTO partij (id, naam, soort, positie, groep, kvk, toelichting, volgorde, rekeningen, bank_tekst, bankgroep) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, soort = excluded.soort, positie = excluded.positie, groep = excluded.groep, kvk = excluded.kvk,
        toelichting = excluded.toelichting, volgorde = excluded.volgorde, rekeningen = excluded.rekeningen, bank_tekst = excluded.bank_tekst, bankgroep = excluded.bankgroep`);
      start.partijen.forEach((p, i) => insP.run(p.id, String(p.naam).slice(0, 200), p.soort, p.positie || null, tekstOf(p.groep, 40), tekstOf(p.kvk, 20), tekstOf(p.toelichting, 400), i,
        JSON.stringify((p.rekeningen || []).map(ibanNorm).slice(0, 40)), JSON.stringify((p.bank_tekst || []).map((x) => String(x).slice(0, 60)).slice(0, 12)), tekstOf(p.bankgroep, 40)));
      const oud = db.prepare("SELECT id FROM lening WHERE herkomst = 'startvulling'").all().map((x) => x.id);
      const nieuwIds = new Set(start.leningen.map((l) => l.id));
      for (const t of KIND_TABELLEN) { const del = db.prepare(`DELETE FROM ${t} WHERE lening = ?`); for (const id of oud) del.run(id); }
      const delL = db.prepare('DELETE FROM lening WHERE id = ?');
      for (const id of oud) if (!nieuwIds.has(id)) delL.run(id);
      const insL = db.prepare(`INSERT INTO lening (id, naam, gever, nemer, soort, status, teken, valuta, doel, kenmerk, in_lening, saldo_uit, kort, toelichting, kant_gever, kant_nemer, herkomst, volgorde, gezet, bank)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'startvulling', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, gever = excluded.gever, nemer = excluded.nemer, soort = excluded.soort, status = excluded.status, teken = excluded.teken,
        valuta = excluded.valuta, doel = excluded.doel, kenmerk = excluded.kenmerk, in_lening = NULL, saldo_uit = excluded.saldo_uit, kort = excluded.kort, toelichting = excluded.toelichting,
        kant_gever = excluded.kant_gever, kant_nemer = excluded.kant_nemer, volgorde = excluded.volgorde, gezet = excluded.gezet, bank = excluded.bank`);
      const insV = db.prepare(`INSERT INTO voorwaarden (lening, deel, bankdeel, vanaf, vorm, hoofdsom_c, rente, termijnen, termijn_c, aflossing_c, eerste, periode_mnd, vooruit, aflossingsvrij_mnd,
        einde, rentevast_tot, start_c, start_op, maximum_c, grens_c, bron, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insS = db.prepare('INSERT INTO stand (lening, deel, op, bedrag_c, soort, bron, zeker) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insR = db.prepare('INSERT INTO verloop (lening, op, soort, bedrag_c, tekst, bron, bank) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insO = db.prepare('INSERT INTO onzeker (lening, tekst, bron) VALUES (?, ?, ?)');
      const insK = db.prepare('INSERT INTO stuk (lening, naam, pad, datum, getekend) VALUES (?, ?, ?, ?, ?)');
      const insD = db.prepare('INSERT INTO vervaldatum (lening, op, tekst, bedrag_c) VALUES (?, ?, ?, ?)');
      const lijst = (x) => JSON.stringify((Array.isArray(x) ? x : []).map((y) => String(y).slice(0, 400)).slice(0, 12));
      start.leningen.forEach((l, i) => {
        insL.run(l.id, String(l.naam).slice(0, 200), l.gever, l.nemer, l.soort, l.status, l.teken, l.valuta === 'GMD' ? 'GMD' : 'EUR', tekstOf(l.doel, 300), tekstOf(l.kenmerk, 40),
          l.saldo_uit || 'schema', tekstOf(l.kort, 300), tekstOf(l.toelichting, 2000), lijst(l.kant_gever), lijst(l.kant_nemer), i, tijd, JSON.stringify(bankSchoon(l.bank)));
        (l.voorwaarden || []).forEach((v, j) => insV.run(l.id, v.deel || '', tekstOf(v.bankdeel, 20), v.vanaf, v.vorm, centen(v.hoofdsom), v.rente != null ? String(renteGetal(v.rente)) : null,
          v.termijnen != null ? Number(v.termijnen) : null, centen(v.termijn), centen(v.aflossing), v.eerste || null, Number(v.periode_mnd) || 1, v.vooruit ? 1 : 0,
          Number(v.aflossingsvrij_mnd) || 0, v.einde || null, v.rentevast_tot || null, centen(v.start), v.start_op || null, centen(v.maximum), centen(v.grens), tekstOf(v.bron, 300), j));
        for (const s of l.standen || []) insS.run(l.id, s.deel || '', s.op, centen(s.bedrag), String(s.soort || 'bron').slice(0, 20), String(s.bron).slice(0, 300), s.zeker === false ? 0 : 1);
        for (const s of l.verloop || []) insR.run(l.id, s.op, String(s.soort || 'gebeurtenis').slice(0, 20), centen(s.bedrag), String(s.tekst).slice(0, 400), tekstOf(s.bron, 300), s.bank === false ? 0 : null);
        for (const s of l.onzeker || []) insO.run(l.id, String(s.tekst).slice(0, 600), tekstOf(s.bron, 300));
        for (const s of l.stukken || []) insK.run(l.id, String(s.naam).slice(0, 300), tekstOf(s.pad, 400), isoGoed(s.datum || '') ? s.datum : null, s.getekend == null ? null : (s.getekend ? 1 : 0));
        for (const s of l.vervaldata || []) insD.run(l.id, s.op, String(s.tekst).slice(0, 200), centen(s.bedrag));
      });
      const zetIn = db.prepare('UPDATE lening SET in_lening = ? WHERE id = ?');
      for (const l of start.leningen) if (l.in_lening) zetIn.run(l.in_lening, l.id);
      db.prepare("INSERT INTO meta (sleutel, waarde) VALUES ('start', ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde").run(vinger || fnv(JSON.stringify(start)));
      db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, NULL, ?, ?, ?)').run(tijd, 'startvulling',
        `startvulling ingelezen: ${start.partijen.length} partijen, ${start.leningen.length} leningen${start.versie ? ` (versie ${String(start.versie).slice(0, 20)})` : ''}`, 'pod');
      return { partijen: start.partijen.length, leningen: start.leningen.length };
    }, true);
  }
  // Lees de startvulling als die er is en veranderd is (alleen in de afgesloten map; nooit een ander pad).
  function bijwerken() {
    let t;
    try { t = fs.readFileSync(startPad, 'utf8'); } catch (e) { return { gelezen: false, reden: 'geen startvulling' }; }
    const vinger = fnv(t);
    const nuVinger = metDb((db) => (db ? ((db.prepare("SELECT waarde FROM meta WHERE sleutel = 'start'").get() || {}).waarde || null) : null), false);
    if (nuVinger === vinger) return { gelezen: false, reden: 'ongewijzigd' };
    let j;
    try { j = JSON.parse(t); } catch (e) { throw new Fout(500, 'startvulling is geen geldige json'); }
    return Object.assign({ gelezen: true }, vul(j, vinger));
  }
  function laad() {
    return metDb((db) => {
      if (!db) return { partijen: new Map(), leningen: new Map() };
      const js = (x, d) => { try { return JSON.parse(x); } catch (e) { return d; } };
      const partijen = new Map(db.prepare('SELECT * FROM partij ORDER BY volgorde, naam').all().map((p) => [p.id, Object.assign(p, { rekeningen: js(p.rekeningen || '[]', []), bank_tekst: js(p.bank_tekst || '[]', []) })]));
      const leningen = new Map();
      for (const l of db.prepare('SELECT * FROM lening ORDER BY volgorde, id').all()) {
        leningen.set(l.id, Object.assign(l, { kant_gever: JSON.parse(l.kant_gever || '[]'), kant_nemer: JSON.parse(l.kant_nemer || '[]'), bank: js(l.bank || '{}', {}),
          voorwaarden: [], standen: [], verloop: [], onzeker: [], stukken: [], vervaldata: [] }));
      }
      const kind = (t, veld, order) => { for (const x of db.prepare(`SELECT * FROM ${t} ORDER BY ${order}`).all()) { const L = leningen.get(x.lening); if (L) L[veld].push(x); } };
      kind('voorwaarden', 'voorwaarden', 'lening, volgorde, id');
      kind('stand', 'standen', 'lening, op, id');
      kind('verloop', 'verloop', 'lening, op, id');
      kind('onzeker', 'onzeker', 'lening, id');
      kind('stuk', 'stukken', 'lening, datum, id');
      kind('vervaldatum', 'vervaldata', 'lening, op, id');
      const logboek = db.prepare('SELECT op, lening, soort, tekst FROM logboek ORDER BY id DESC LIMIT 50').all();
      return { partijen, leningen, logboek };
    }, false);
  }
  // De bankstand van de hypotheek (vault) overnemen voor delen met een bankdeel, als die nieuwer is dan wat er staat. Alleen in het
  // geheugen van deze opvraging: de databank blijft de startvulling.
  function metBankstand(leningen) {
    if (!bankstand) return null;
    let b;
    try { b = bankstand(); } catch (e) { return { ok: false }; }
    if (!b || !isoGoed(b.op || '') || !Array.isArray(b.delen)) return { ok: false };
    let gebruikt = 0;
    for (const L of leningen.values()) {
      for (const v of L.voorwaarden) {
        if (!v.bankdeel) continue;
        if (v.vorm === 'annuitair' && !isoGoed(v.einde || '')) continue;   // zonder einddatum is de restlooptijd na een nieuwe stand niet te weten (review Codex MOET 2)
        const d = b.delen.find((x) => x && x.model === v.bankdeel);
        const c = d ? centen(Number(d.restschuld).toFixed(2)) : null;
        if (c === null || (v.start_op && v.start_op >= b.op)) continue;
        v.start_c = c; v.start_op = b.op;
        if (d.rente_pct != null && renteGetal(d.rente_pct) !== null) v.rente = String(renteGetal(d.rente_pct));
        // het schema loopt vanaf de eerste termijn na de bankstand (zelfde dag van de maand als in de startvulling)
        if (v.eerste) { let e = v.eerste; while (e <= b.op) e = maandPlus(e, Number(v.periode_mnd) || 1); v.eerste = e; }
        L.standen.push({ deel: v.deel || '', op: b.op, bedrag_c: c, soort: 'bank', bron: 'bankstand hypotheek in de vault (zelfde als Vastgoed)', zeker: 1 });
        gebruikt++;
      }
    }
    return { ok: true, op: b.op, delen: gebruikt };
  }

  // ── fase 2: bankregels lezen (alleen lezen, readOnly + query_only; een bron die niet te lezen is = geen bankgegevens voor die rekeningen) ──
  // o.bank = { facturen: pad naar facturen.sqlite (zakelijk), prive: pad naar transacties.sqlite (bank-lezer) }. Per rekening de bron met de
  // meeste regels (de Privé-rekening staat ook leeg in Facturen). Een bankregel: { id, iban, bron, op, c, tegen_iban, tegen_naam, tekst }.
  const bankPaden = o.bank && typeof o.bank === 'object' ? o.bank : {};
  function leesRo(pad, f) {
    if (!pad || !fs.existsSync(pad)) return null;
    const { DatabaseSync } = require('node:sqlite');
    let db = null;
    try { db = new DatabaseSync(pad, { readOnly: true }); db.exec('PRAGMA query_only = ON'); return f(db); }
    catch (e) { return null; }
    finally { if (db) { try { db.close(); } catch (e) { /* dicht */ } } }
  }
  function tegenUitRuw(ruw, eigen) {
    if (!ruw) return '';
    try {
      const j = JSON.parse(ruw);
      for (const k of ['creditor_account', 'debtor_account']) { const n = ibanNorm(j && j[k] && j[k].iban); if (n && n !== eigen) return n; }
    } catch (e) { /* geen json */ }
    return '';
  }
  function leesBank(ibans) {
    const zak = leesRo(bankPaden.facturen, (db) => {
      const kol = new Set(db.prepare("SELECT name FROM pragma_table_info('rekening')").all().map((x) => x.name));
      const rek = db.prepare(`SELECT id, iban, ${kol.has('laatste_invoer_op') ? 'laatste_invoer_op' : 'NULL'} AS bij FROM rekening`).all()
        .map((r) => ({ id: r.id, iban: ibanNorm(r.iban), bij: r.bij ? String(r.bij).slice(0, 10) : null })).filter((r) => ibans.has(r.iban));
      const q = db.prepare(`SELECT id, boekdatum, bedrag_centen, valuta, tegenpartij_iban, tegenpartij_naam, omschrijving, kenmerk FROM bank_transactie
        WHERE rekening = ? AND verwijderd_op IS NULL ORDER BY boekdatum, id`);
      return rek.map((r) => ({ iban: r.iban, bij: r.bij, regels: q.all(r.id).filter((x) => !x.valuta || x.valuta === 'EUR').map((x) => ({ id: 'z' + x.id, iban: r.iban, bron: 'zakelijk', op: String(x.boekdatum).slice(0, 10),
        c: Number(x.bedrag_centen), tegen_iban: ibanNorm(x.tegenpartij_iban), tegen_naam: String(x.tegenpartij_naam || ''),
        tekst: (String(x.omschrijving || '') + (x.kenmerk && x.kenmerk !== 'NOTPROVIDED' ? ' ' + x.kenmerk : '')).trim() })) }));
    });
    const pri = leesRo(bankPaden.prive, (db) => {
      const kol = new Set(db.prepare("SELECT name FROM pragma_table_info('rekeningen')").all().map((x) => x.name));
      const bijKol = kol.has('laatst_gezien') && kol.has('status') ? "CASE WHEN status = 'ACTIVE' THEN laatst_gezien END" : 'NULL';
      const actKol = kol.has('status') ? "CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END" : '1';
      const rek = db.prepare(`SELECT rek, iban, ${bijKol} AS bij, ${actKol} AS actief FROM rekeningen`).all()
        .map((r) => ({ rek: r.rek, iban: ibanNorm(r.iban), bij: r.bij ? String(r.bij).slice(0, 10) : null, actief: !!r.actief })).filter((r) => ibans.has(r.iban));
      const q = db.prepare(`SELECT nr, datum, bedrag, valuta, tegenpartij, tegen_iban, omschrijving, ruwe_json FROM transacties
        WHERE rek = ? AND status = 'booked' AND vervangen_door IS NULL ORDER BY datum, nr`);
      return rek.map((r) => ({ iban: r.iban, bij: r.bij, actief: r.actief, regels: q.all(r.rek).filter((x) => !x.valuta || x.valuta === 'EUR').map((x) => {
        const om = String(x.omschrijving || '');
        let tegen = ibanNorm(x.tegen_iban);
        if (!tegen || tegen === r.iban) tegen = tegenUitRuw(x.ruwe_json, r.iban);
        if (!tegen) { const m = /IBAN:\s*([A-Z]{2}\d{2}[A-Z0-9]{8,30})/.exec(om); if (m && ibanNorm(m[1]) !== r.iban) tegen = ibanNorm(m[1]); }
        return { id: 'p' + x.nr, iban: r.iban, bron: 'prive', op: String(x.datum).slice(0, 10), c: Math.round(Number(x.bedrag) * 100), tegen_iban: tegen, tegen_naam: String(x.tegenpartij || ''), tekst: om };
      }) }));
    });
    const per = new Map();
    for (const lijst of [zak || [], pri || []]) for (const x of lijst) { const oud = per.get(x.iban); if (!oud || x.regels.length > oud.regels.length) per.set(x.iban, x); }
    const regels = [], dekking = new Map();
    for (const x of per.values()) {
      if (!x.regels.length) continue;
      regels.push(...x.regels);
      // tot = de laatste bankregel, of later als de bron de rekening daarna nog bijwerkte (een stille rekening is niet achter; een opgeheven wel)
      const laatst = x.regels[x.regels.length - 1].op;
      dekking.set(x.iban, { van: x.regels[0].op, tot: x.bij && x.bij > laatst ? x.bij : laatst, bron: x.regels[0].bron, actief: x.actief !== false });
    }
    return { regels, dekking, bronnen: { zakelijk: zak !== null, prive: pri !== null } };
  }
  function leesHandmatig() {
    return metDb((db) => (db ? db.prepare('SELECT sleutel, lening, notitie, op FROM bank_handmatig WHERE weg_op IS NULL ORDER BY id').all() : []), false);
  }
  // De koppeling, een paar minuten bewaard (de bank verandert twee keer per dag; handmatig gezien wist de bewaarde uitkomst).
  let kopBewaard = null;
  function koppeling(partijen, leningen, dag) {
    const sleutel = dag + '|' + fnv(JSON.stringify(Array.from(leningen.values()).map((L) => [L.id, L.status, L.gezet, L.standen.length])));
    if (kopBewaard && kopBewaard.sleutel === sleutel && Date.now() - kopBewaard.t < 5 * 60000) return kopBewaard.u;
    const ibans = new Set();
    for (const p of partijen.values()) if (p.soort === 'eigen') for (const i of p.rekeningen || []) { const n = ibanNorm(i); if (n) ibans.add(n); }
    if (!ibans.size) return null;
    const b = leesBank(ibans);
    const k = koppel({ leningen, partijen, regels: b.regels, dekking: b.dekking, handmatig: leesHandmatig(), dag });
    const pools = bankPools(partijen);
    const dekking = Array.from(pools.pool.values()).map((pl) => { const d = dekkingVan(pl, b.dekking); return { pool: pl.id, naam: pl.partijen.map((id) => (partijen.get(id) || {}).naam).join(' / '), van: d.van, tot: d.tot }; });
    const u = Object.assign(k, { dekking, bronnen: b.bronnen, regels: b.regels.length });
    kopBewaard = { sleutel, t: Date.now(), u };
    return u;
  }
  // de afgeleide stand van een rekening-courant met mutaties gaat (alleen in het geheugen) bij de standen, zeker = nee
  function rcStanden(kop, leningen) {
    if (!kop) return;
    for (const [id, x] of kop.per) {
      if (!x.rc || !x.rc.mutaties.length) continue;
      const L = leningen.get(id);
      for (const m of x.rc.mutaties) L.standen.push({ deel: '', op: m.op, bedrag_c: m.stand_c, soort: 'bank', bron: `afgeleid uit de bank: stand ${nlDag(x.rc.vanaf.op)} plus de overboekingen daarna`, zeker: 0 });
    }
  }
  function bankSamen(x) {   // samenvatting per lening voor de lijst: tellingen per stip en de stip van de laatste vervallen post
    if (!x || !x.posten.length) return null;
    const t = { groen: 0, grijs: 0, oranje: 0, rood: 0, geen: 0 };
    for (const p of x.posten) t[p.stip] = (t[p.stip] || 0) + 1;
    const laatste = x.posten.filter((p) => p.stip !== 'grijs').pop() || null;
    const rood_open = x.posten.filter((p) => p.stip === 'rood' && p.reden === 'open').length;
    return { telling: t, rood_open, laatste: laatste ? { op: laatste.op, stip: laatste.stip, reden: laatste.reden || null } : null };
  }
  function vandaagVan() { return nlVandaag(nu()); }
  function positiesVan(ids, partijen) { return Array.from(new Set(ids.map((id) => (partijen.get(id) || {}).positie).filter(Boolean))); }
  function bankBlok(kop, partijen, leningen) {
    if (!kop) return null;
    const pools = bankPools(partijen);
    const pos = (x) => (x.lening ? positiesVan([leningen.get(x.lening.id).gever, leningen.get(x.lening.id).nemer], partijen) : positiesVan((pools.pool.get(x.pool) || { partijen: [] }).partijen, partijen));
    return { dekking: kop.dekking, bronnen: kop.bronnen, te_koppelen: kop.te_koppelen.slice(0, 200).map((x) => Object.assign({}, x, { posities: pos(x) })),
      ontdekt: kop.ontdekt.slice(0, 50).map((x) => Object.assign({}, x, { posities: pos(x) })) };
  }
  function overzicht() {
    const bij = bijwerken();
    const { partijen, leningen } = laad();
    const bank = metBankstand(leningen);
    const dag = vandaagVan();
    let kop = null;
    try { kop = koppeling(partijen, leningen, dag); } catch (e) { kop = null; }   // de bank is een aanvulling: zonder koppeling blijft het register
    rcStanden(kop, leningen);
    const posities = POSITIES.map((p) => {
      const x = Object.assign({ naam: p.naam }, positieOverzicht(p.id, leningen, partijen, dag));
      if (kop) {
        for (const r of x.vorderingen.concat(x.schulden, x.binnen, x.archief)) r.bankstip = bankSamen(kop.per.get(r.id));   // r.bank = tegenpartij is een bank (fase 1)
        const rood = x.vorderingen.concat(x.schulden, x.binnen).filter((r) => r.bankstip && r.bankstip.rood_open);
        if (rood.length) x.aandacht.unshift({ soort: 'bank', lening: rood.length === 1 ? rood[0].id : null,
          tekst: 'Niet op de bank gezien: ' + rood.map((r) => `${r.naam} (${r.bankstip.rood_open} ${r.bankstip.rood_open === 1 ? 'betaling' : 'betalingen'})`).join(', ') + '.' });
      }
      return x;
    });
    const eigen = Array.from(partijen.values()).filter((p) => p.soort === 'eigen').map(partijKort);
    return { ok: true, vandaag: dag, posities, eigen, aantal: leningen.size, startvulling: bij.gelezen ? 'net ingelezen' : 'bijgewerkt',
      hypotheek_bank: bank && bank.ok ? { op: bank.op, delen: bank.delen } : null, leeg: leningen.size === 0, bank: bankBlok(kop, partijen, leningen) };
  }
  function leningDetail(id) {
    bijwerken();
    const { partijen, leningen } = laad();
    metBankstand(leningen);
    const L = leningen.get(id);
    if (!L) throw new Fout(404, 'deze lening staat niet in het register');
    const dag = vandaagVan();
    let kop = null;
    try { kop = koppeling(partijen, leningen, dag); } catch (e) { kop = null; }
    rcStanden(kop, leningen);
    const kb = kop && kop.per.get(L.id);
    const g = partijen.get(L.gever), n = partijen.get(L.nemer);
    const sal = leningSaldo(L, dag);
    const kanten = [
      { rol: 'gever', heet: 'vordering', partij: partijKort(g), positie: g && g.positie || null, saldo: sal, regels: L.kant_gever },
      { rol: 'nemer', heet: 'schuld', partij: partijKort(n), positie: n && n.positie || null, saldo: sal, regels: L.kant_nemer },
    ];
    const delen = delenVan(L, dag).map((d) => ({ deel: d.deel, bankdeel: d.v.bankdeel || null, vorm: d.v.vorm, rente: d.v.rente, hoofdsom_c: d.v.hoofdsom_c,
      termijnen: d.v.termijnen, termijn_c: d.v.termijn_c, termijn_berekend_c: d.sch.termijn_berekend, afwijking: d.sch.afwijking, aflossing_c: d.v.aflossing_c,
      eerste: d.v.eerste, vooruit: !!d.v.vooruit, aflossingsvrij_mnd: d.v.aflossingsvrij_mnd, einde: d.v.einde, rentevast_tot: d.v.rentevast_tot,
      maximum_c: d.v.maximum_c, grens_c: d.v.grens_c, vanaf: d.v.vanaf, start_c: d.v.start_c, start_op: d.v.start_op, bron: d.v.bron,
      saldo_c: sal.delen.find((x) => x.deel === d.deel) ? sal.delen.find((x) => x.deel === d.deel).bedrag_c : null,
      laatste: d.sch.regels.length ? d.sch.regels[d.sch.regels.length - 1].op : null }));
    const alle = schemaSamen(L, dag);
    const scherm = schemaVoorScherm(alle, dag);
    const h = L.voorwaarden.some((v) => v.grens_c != null) ? hoogsteStand(L, dag.slice(0, 4)) : null;
    return {
      ok: true, vandaag: dag,
      lening: { id: L.id, naam: L.naam, soort: L.soort, status: L.status, teken: L.teken, valuta: L.valuta, doel: L.doel, kenmerk: L.kenmerk, kort: L.kort,
        toelichting: L.toelichting, gever: partijKort(g), nemer: partijKort(n), in_lening: L.in_lening ? { id: L.in_lening, naam: (leningen.get(L.in_lening) || {}).naam || null } : null,
        saldo: sal, volgende: eerstvolgende(L, dag), hoogste: h, opgenomen: Array.from(leningen.values()).filter((x) => x.in_lening === L.id).map((x) => ({ id: x.id, naam: x.naam })) },
      kanten, delen,
      schema: { regels: scherm.regels, per_jaar: scherm.per_jaar, aantal: alle.length, termijnen_c: alle.reduce((a, x) => a + x.termijn, 0), rente_c: alle.reduce((a, x) => a + x.rente, 0) },
      standen: L.standen.map((x) => ({ deel: x.deel || null, op: x.op, bedrag_c: x.bedrag_c, soort: x.soort, bron: x.bron, zeker: !!x.zeker })).sort((a, b) => (a.op < b.op ? 1 : -1)),
      verloop: L.verloop.map((x) => ({ op: x.op, soort: x.soort, bedrag_c: x.bedrag_c, tekst: x.tekst, bron: x.bron })),
      onzeker: L.onzeker.map((x) => ({ tekst: x.tekst, bron: x.bron })),
      stukken: L.stukken.map((x) => ({ naam: x.naam, pad: x.pad, datum: x.datum, getekend: x.getekend == null ? null : !!x.getekend })),
      vervaldata: L.vervaldata.map((x) => ({ op: x.op, tekst: x.tekst, bedrag_c: x.bedrag_c })),
      bank: kb ? { kanten: kb.kanten, posten: kb.posten.slice().reverse(), samen: bankSamen(kb), rc: kb.rc,
        te_koppelen: kop.te_koppelen.filter((x) => (x.lening && x.lening.id === L.id) || (x.leningen || []).some((y) => y.id === L.id)) } : null,
    };
  }
  // Handmatig gezien (fase 2): een termijn of bankregel die David zelf als gezien markeert (contant, Western Union, andere rekening), met een
  // notitie. Raakt geen saldo; één regel in het logboek (alleen aanvullen). Terugdraaien kan: de markering krijgt weg_op, ook met logboekregel.
  const SLEUTEL_RE = /^([a-z0-9-]{1,60}:(t\d{4}-\d{2}-\d{2}|v\d{4}-\d{2}-\d{2}[uat]\d{1,12}(-\d{1,2})?)|r:[zp]\d{1,12})$/;
  function handmatig(b) {
    const x = b && typeof b === 'object' ? b : {};
    const sleutel = String(x.sleutel || ''), notitie = String(x.notitie || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!SLEUTEL_RE.test(sleutel)) throw new Fout(400, 'onbekende termijn of bankregel');
    const lening = sleutel.startsWith('r:') ? null : sleutel.split(':')[0];
    const terug = !!x.terug;
    if (!terug && notitie.length < 2) throw new Fout(400, 'zet er kort bij hoe het betaald is (bijvoorbeeld contant of Western Union)');
    bijwerken();
    const tijd = nu().toISOString();
    const u = metDb((db) => {
      if (lening && !db.prepare('SELECT 1 FROM lening WHERE id = ?').get(lening)) throw new Fout(404, 'deze lening staat niet in het register');
      const open = db.prepare('SELECT id FROM bank_handmatig WHERE sleutel = ? AND weg_op IS NULL').get(sleutel);
      if (terug) {
        if (!open) return { ok: true, al: true };
        db.prepare('UPDATE bank_handmatig SET weg_op = ? WHERE id = ?').run(tijd, open.id);
        db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, lening, 'bank', `handmatig gezien teruggedraaid (${sleutel.replace(/^[a-z0-9-]+:/, '')})`, 'david');
        return { ok: true };
      }
      if (open) return { ok: true, al: true };
      db.prepare('INSERT INTO bank_handmatig (sleutel, lening, notitie, op, wie) VALUES (?, ?, ?, ?, ?)').run(sleutel, lening, notitie, tijd, 'david');
      db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, lening, 'bank', `handmatig gezien (${sleutel.replace(/^[a-z0-9-]+:/, '')}): ${notitie}`, 'david');
      return { ok: true };
    }, true);
    kopBewaard = null;
    return u;
  }
  // De ronde na de bankronde (pod-tik): wat rood en open is en nog niet gemeld → één kaart; gemelde kaarten waarvan niets meer open is → dicht.
  // Schrijft niets: de pod zet de kaart en roept daarna gemeld() (pas na een geslaagde zet; mislukt het, dan de volgende tik opnieuw).
  function ronde() {
    bijwerken();
    const { partijen, leningen } = laad();
    metBankstand(leningen);
    const dag = vandaagVan();
    kopBewaard = null;
    const kop = koppeling(partijen, leningen, dag);
    if (!kop) return { ok: true, dag, kaart: null, sluit: [], open: 0 };
    const meld = metDb((db) => (db ? db.prepare('SELECT sleutel, post, dicht_op FROM bank_melding').all() : []), false);
    const gemeld = new Set(meld.map((x) => x.post));
    const k = roodKaart(kop, gemeld, leningen, dag);
    // review Codex MOET 5: een kaart gaat alleen dicht als elke post erop vastgesteld betaald is (op de bank gezien, ook te laat of met een
    // ander bedrag) of handmatig gezien, of als de lening niet meer loopt. Geen bankgegevens of een onbekende post = kaart blijft staan.
    const afgehandeld = new Set();
    for (const [id, x] of kop.per) {
      const L = leningen.get(id);
      for (const p of x.posten) if (!L || !LOPEND.has(L.status) || p.stip === 'groen' || p.stip === 'oranje' || (p.stip === 'rood' && p.reden === 'laat')) afgehandeld.add(id + ':' + p.sleutel);
    }
    const perKaart = new Map();
    for (const x of meld) if (!x.dicht_op) { const l = perKaart.get(x.sleutel) || []; l.push(x.post); perKaart.set(x.sleutel, l); }
    const sluit = [];
    for (const [sl, posten] of perKaart) if (posten.every((p) => afgehandeld.has(p))) sluit.push({ sleutel: sl, bewijs: 'Gezien: alle betalingen van deze kaart staan nu op de bank of zijn handmatig als gezien gezet.' });
    return { ok: true, dag, kaart: k.kaart, nieuw: k.nieuw, sluit, open: k.open.length };
  }
  function gemeld(sleutel, posten) {
    if (!/^holdinglener-rood-[0-9a-f]{12}$/.test(String(sleutel)) || !Array.isArray(posten)) throw new Fout(400, 'gemeld: ongeldig');
    const tijd = nu().toISOString();
    return metDb((db) => {
      const ins = db.prepare('INSERT INTO bank_melding (sleutel, post, op) VALUES (?, ?, ?) ON CONFLICT(sleutel, post) DO NOTHING');
      for (const p of posten) if (SLEUTEL_RE.test(String(p))) ins.run(sleutel, String(p), tijd);
      return { ok: true };
    }, true);
  }
  function gesloten(sleutel) {
    const tijd = nu().toISOString();
    return metDb((db) => { db.prepare('UPDATE bank_melding SET dicht_op = ? WHERE sleutel = ? AND dicht_op IS NULL').run(tijd, String(sleutel)); return { ok: true }; }, true);
  }
  function app(v) {
    const pad = String(v && v.pad || ''), post = v && v.methode === 'POST';
    try {
      if (!post && pad === '/app/holdinglener') return { status: 200, body: overzicht(), reden: 'holdinglener overzicht' };
      const m = !post && /^\/app\/holdinglener\/lening\/([a-z0-9-]{1,60})$/.exec(pad);
      if (m) return { status: 200, body: leningDetail(m[1]), reden: 'holdinglener lening' };
      if (post && pad === '/app/holdinglener/gezien') return { status: 200, body: handmatig(v.body), reden: 'holdinglener handmatig gezien' };
      return { status: 404, body: { ok: false, fout: 'onbekend' }, reden: 'holdinglener onbekend' };
    } catch (e) {
      if (e instanceof Fout) return { status: e.status, body: { ok: false, fout: e.message }, reden: 'holdinglener ' + e.status };
      return { status: 500, body: { ok: false, fout: 'HoldingLener kon dit niet verwerken' }, reden: 'holdinglener fout' };   // nooit de foutinhoud
    }
  }
  // Socev in het gewone gesprek (alleen lezen): kern = per positie de drie getallen; positie = de lopende leningen van één positie;
  // lening = één lening met beide kanten en de komende 12 termijnen. Zelfde rekenweg als het scherm.
  function gesprek(b) {
    const x = b && typeof b === 'object' ? b : {};
    const link = (h) => `https://app.socev.dev/?app=holdinglener${h ? '#' + h : ''}`;
    const kort = (r) => ({ id: r.id, naam: r.naam, kant: r.kant, tegenpartij: r.tegenpartij && r.tegenpartij.naam, saldo_c: r.saldo.bedrag_c, saldo_op: r.saldo.op,
      saldo_soort: r.saldo.soort, rente: r.rente, teken: r.teken, volgende: r.volgende, telt: r.telt, onzeker: r.onzeker, bankstip: r.bankstip || null });
    try {
      const opdracht = String(x.opdracht || '');
      if (opdracht === 'kern') {
        const o = overzicht();
        return { status: 200, body: { ok: true, opdracht, vandaag: o.vandaag, posities: o.posities.map((p) => ({ positie: p.positie, naam: p.naam, te_vorderen_c: p.te_vorderen_c,
          schuldig_c: p.schuldig_c, netto_c: p.netto_c, waarvan_bank_c: p.waarvan_bank_c, onbekend: p.onbekend, andere_valuta: p.andere_valuta, aandacht: p.aandacht.map((a) => a.tekst) })),
          te_koppelen: o.bank ? o.bank.te_koppelen.length : null, ontdekt: o.bank ? o.bank.ontdekt.length : null,
          let_op: 'bedragen in eurocenten; andere valuta staan apart en zijn nooit omgerekend; een lening met onbekend saldo telt niet mee (onbekend)', link: link() } };
      }
      if (opdracht === 'positie') {
        const o = overzicht(), p = o.posities.find((y) => y.positie === String(x.positie || ''));
        if (!p) return { status: 400, body: { ok: false, fout: 'positie is een van: ' + POSITIES.map((y) => y.id).join(', ') } };
        return { status: 200, body: { ok: true, opdracht, vandaag: o.vandaag, positie: p.positie, naam: p.naam, te_vorderen_c: p.te_vorderen_c, schuldig_c: p.schuldig_c, netto_c: p.netto_c,
          vorderingen: p.vorderingen.map(kort), schulden: p.schulden.map(kort), binnen: p.binnen.map(kort), aandacht: p.aandacht.map((a) => a.tekst),
          vervaldata: p.vervaldata.slice(0, 20), link: link(`p=${p.positie}`) } };
      }
      if (opdracht === 'lening') {
        const id = String(x.lening || '');
        if (!/^[a-z0-9-]{1,60}$/.test(id)) return { status: 400, body: { ok: false, fout: 'lening (id) ontbreekt' } };
        const d = leningDetail(id), dag = d.vandaag;
        return { status: 200, body: { ok: true, opdracht, vandaag: dag, lening: d.lening, kanten: d.kanten.map((k) => ({ rol: k.rol, heet: k.heet, partij: k.partij && k.partij.naam, regels: k.regels })),
          komend: d.schema.regels.filter((r) => r.op > dag).slice(0, 12), standen: d.standen.slice(0, 8), onzeker: d.onzeker, link: link(`l=${id}`) } };
      }
      return { status: 200, body: { ok: true, opdracht: null, uitleg: 'opdracht = kern | positie (+ positie) | lening (+ lening)', posities: POSITIES.map((y) => y.id) } };
    } catch (e) {
      if (e instanceof Fout) return { status: e.status, body: { ok: false, fout: e.message } };
      return { status: 500, body: { ok: false, fout: 'HoldingLener kon dit niet verwerken' } };
    }
  }
  function info() {   // alleen aantallen, nooit een naam of bedrag (voor /health)
    try {
      return metDb((db) => {
        if (!db) return { aan: true, leningen: 0, startvulling: fs.existsSync(startPad) };
        return { aan: true, leningen: db.prepare('SELECT COUNT(*) AS n FROM lening').get().n, partijen: db.prepare('SELECT COUNT(*) AS n FROM partij').get().n,
          logboek: db.prepare('SELECT COUNT(*) AS n FROM logboek').get().n, startvulling: fs.existsSync(startPad),
          bank: { handmatig: db.prepare('SELECT COUNT(*) AS n FROM bank_handmatig WHERE weg_op IS NULL').get().n, gemeld: db.prepare('SELECT COUNT(*) AS n FROM bank_melding').get().n } };
      }, false);
    } catch (e) { return { aan: true, fout: true }; }
  }
  return { app, gesprek, info, vul, bijwerken, overzicht, leningDetail, ronde, gemeld, gesloten, handmatig };
}

module.exports = { maak, schemaDeel, schemaSaldo, annuiteit, leningSaldo, eerstvolgende, hoogsteStand, schemaSamen, schemaVoorScherm, positieOverzicht, kantVan,
  controleer, centen, maandPlus, dagenTussen, fnv, Fout, POSITIES, KRING, SCHEMA_VERSIE,
  koppel, stipVan, postenVan, roodKaart, werkdagPlus, ibanNorm, maskeer, bankPools };
