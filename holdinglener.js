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

const SCHEMA_VERSIE = 1;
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
  });
  for (const l of start.leningen) if (l.in_lening && !lids.has(l.in_lening)) throw new Fout(400, 'startvulling: in_lening verwijst naar een onbekende lening');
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
      const insP = db.prepare(`INSERT INTO partij (id, naam, soort, positie, groep, kvk, toelichting, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, soort = excluded.soort, positie = excluded.positie, groep = excluded.groep, kvk = excluded.kvk,
        toelichting = excluded.toelichting, volgorde = excluded.volgorde`);
      start.partijen.forEach((p, i) => insP.run(p.id, String(p.naam).slice(0, 200), p.soort, p.positie || null, tekstOf(p.groep, 40), tekstOf(p.kvk, 20), tekstOf(p.toelichting, 400), i));
      const oud = db.prepare("SELECT id FROM lening WHERE herkomst = 'startvulling'").all().map((x) => x.id);
      const nieuwIds = new Set(start.leningen.map((l) => l.id));
      for (const t of KIND_TABELLEN) { const del = db.prepare(`DELETE FROM ${t} WHERE lening = ?`); for (const id of oud) del.run(id); }
      const delL = db.prepare('DELETE FROM lening WHERE id = ?');
      for (const id of oud) if (!nieuwIds.has(id)) delL.run(id);
      const insL = db.prepare(`INSERT INTO lening (id, naam, gever, nemer, soort, status, teken, valuta, doel, kenmerk, in_lening, saldo_uit, kort, toelichting, kant_gever, kant_nemer, herkomst, volgorde, gezet)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'startvulling', ?, ?)
        ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, gever = excluded.gever, nemer = excluded.nemer, soort = excluded.soort, status = excluded.status, teken = excluded.teken,
        valuta = excluded.valuta, doel = excluded.doel, kenmerk = excluded.kenmerk, in_lening = NULL, saldo_uit = excluded.saldo_uit, kort = excluded.kort, toelichting = excluded.toelichting,
        kant_gever = excluded.kant_gever, kant_nemer = excluded.kant_nemer, volgorde = excluded.volgorde, gezet = excluded.gezet`);
      const insV = db.prepare(`INSERT INTO voorwaarden (lening, deel, bankdeel, vanaf, vorm, hoofdsom_c, rente, termijnen, termijn_c, aflossing_c, eerste, periode_mnd, vooruit, aflossingsvrij_mnd,
        einde, rentevast_tot, start_c, start_op, maximum_c, grens_c, bron, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insS = db.prepare('INSERT INTO stand (lening, deel, op, bedrag_c, soort, bron, zeker) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insR = db.prepare('INSERT INTO verloop (lening, op, soort, bedrag_c, tekst, bron) VALUES (?, ?, ?, ?, ?, ?)');
      const insO = db.prepare('INSERT INTO onzeker (lening, tekst, bron) VALUES (?, ?, ?)');
      const insK = db.prepare('INSERT INTO stuk (lening, naam, pad, datum, getekend) VALUES (?, ?, ?, ?, ?)');
      const insD = db.prepare('INSERT INTO vervaldatum (lening, op, tekst, bedrag_c) VALUES (?, ?, ?, ?)');
      const lijst = (x) => JSON.stringify((Array.isArray(x) ? x : []).map((y) => String(y).slice(0, 400)).slice(0, 12));
      start.leningen.forEach((l, i) => {
        insL.run(l.id, String(l.naam).slice(0, 200), l.gever, l.nemer, l.soort, l.status, l.teken, l.valuta === 'GMD' ? 'GMD' : 'EUR', tekstOf(l.doel, 300), tekstOf(l.kenmerk, 40),
          l.saldo_uit || 'schema', tekstOf(l.kort, 300), tekstOf(l.toelichting, 2000), lijst(l.kant_gever), lijst(l.kant_nemer), i, tijd);
        (l.voorwaarden || []).forEach((v, j) => insV.run(l.id, v.deel || '', tekstOf(v.bankdeel, 20), v.vanaf, v.vorm, centen(v.hoofdsom), v.rente != null ? String(renteGetal(v.rente)) : null,
          v.termijnen != null ? Number(v.termijnen) : null, centen(v.termijn), centen(v.aflossing), v.eerste || null, Number(v.periode_mnd) || 1, v.vooruit ? 1 : 0,
          Number(v.aflossingsvrij_mnd) || 0, v.einde || null, v.rentevast_tot || null, centen(v.start), v.start_op || null, centen(v.maximum), centen(v.grens), tekstOf(v.bron, 300), j));
        for (const s of l.standen || []) insS.run(l.id, s.deel || '', s.op, centen(s.bedrag), String(s.soort || 'bron').slice(0, 20), String(s.bron).slice(0, 300), s.zeker === false ? 0 : 1);
        for (const s of l.verloop || []) insR.run(l.id, s.op, String(s.soort || 'gebeurtenis').slice(0, 20), centen(s.bedrag), String(s.tekst).slice(0, 400), tekstOf(s.bron, 300));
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
      const partijen = new Map(db.prepare('SELECT * FROM partij ORDER BY volgorde, naam').all().map((p) => [p.id, p]));
      const leningen = new Map();
      for (const l of db.prepare('SELECT * FROM lening ORDER BY volgorde, id').all()) {
        leningen.set(l.id, Object.assign(l, { kant_gever: JSON.parse(l.kant_gever || '[]'), kant_nemer: JSON.parse(l.kant_nemer || '[]'),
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
  function vandaagVan() { return nlVandaag(nu()); }
  function overzicht() {
    const bij = bijwerken();
    const { partijen, leningen } = laad();
    const bank = metBankstand(leningen);
    const dag = vandaagVan();
    const posities = POSITIES.map((p) => Object.assign({ naam: p.naam }, positieOverzicht(p.id, leningen, partijen, dag)));
    const eigen = Array.from(partijen.values()).filter((p) => p.soort === 'eigen').map(partijKort);
    return { ok: true, vandaag: dag, posities, eigen, aantal: leningen.size, startvulling: bij.gelezen ? 'net ingelezen' : 'bijgewerkt',
      hypotheek_bank: bank && bank.ok ? { op: bank.op, delen: bank.delen } : null, leeg: leningen.size === 0 };
  }
  function leningDetail(id) {
    bijwerken();
    const { partijen, leningen } = laad();
    metBankstand(leningen);
    const L = leningen.get(id);
    if (!L) throw new Fout(404, 'deze lening staat niet in het register');
    const dag = vandaagVan();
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
    };
  }
  function app(v) {
    const pad = String(v && v.pad || ''), post = v && v.methode === 'POST';
    try {
      if (!post && pad === '/app/holdinglener') return { status: 200, body: overzicht(), reden: 'holdinglener overzicht' };
      const m = !post && /^\/app\/holdinglener\/lening\/([a-z0-9-]{1,60})$/.exec(pad);
      if (m) return { status: 200, body: leningDetail(m[1]), reden: 'holdinglener lening' };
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
      saldo_soort: r.saldo.soort, rente: r.rente, teken: r.teken, volgende: r.volgende, telt: r.telt, onzeker: r.onzeker });
    try {
      const opdracht = String(x.opdracht || '');
      if (opdracht === 'kern') {
        const o = overzicht();
        return { status: 200, body: { ok: true, opdracht, vandaag: o.vandaag, posities: o.posities.map((p) => ({ positie: p.positie, naam: p.naam, te_vorderen_c: p.te_vorderen_c,
          schuldig_c: p.schuldig_c, netto_c: p.netto_c, waarvan_bank_c: p.waarvan_bank_c, onbekend: p.onbekend, andere_valuta: p.andere_valuta, aandacht: p.aandacht.map((a) => a.tekst) })),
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
          logboek: db.prepare('SELECT COUNT(*) AS n FROM logboek').get().n, startvulling: fs.existsSync(startPad) };
      }, false);
    } catch (e) { return { aan: true, fout: true }; }
  }
  return { app, gesprek, info, vul, bijwerken, overzicht, leningDetail };
}

module.exports = { maak, schemaDeel, schemaSaldo, annuiteit, leningSaldo, eerstvolgende, hoogsteStand, schemaSamen, schemaVoorScherm, positieOverzicht, kantVan,
  controleer, centen, maandPlus, dagenTussen, fnv, Fout, POSITIES, KRING, SCHEMA_VERSIE };
