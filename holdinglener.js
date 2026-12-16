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

const SCHEMA_VERSIE = 5;   // 2 = fase 2 (wv4441): bankkolommen bij partij/lening/verloop, bank_handmatig, bank_melding; 3 = fase 3 (wv4442): gebeurtenis;
                           // 4 = fase 4 (wv4443): nieuw (nieuwe leningen uit de app) en partij_gegevens (adres, KvK, wie tekent: onthouden per partij)
                           // 5 = fase 5 (wv4445): rentenorm (ECB-metingen en normen), rente_moment (band bij het afspreken), rente_melding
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
CREATE TABLE IF NOT EXISTS gebeurtenis (id INTEGER PRIMARY KEY AUTOINCREMENT, lening TEXT NOT NULL,
  soort TEXT NOT NULL CHECK (soort IN ('oninbaar','dubieus','kwijtschelding','oversluiten','addendum','rente','aflossing','herstel')),
  op TEXT NOT NULL, bedrag_c INTEGER, geheel INTEGER NOT NULL DEFAULT 0, reden TEXT NOT NULL, stuk TEXT, gegevens TEXT NOT NULL DEFAULT '{}',
  betekenis TEXT NOT NULL DEFAULT '[]', staat TEXT NOT NULL DEFAULT 'proef' CHECK (staat IN ('proef','bevestigd','teruggedraaid')),
  gemaakt_op TEXT NOT NULL, gemaakt_door TEXT NOT NULL, staat_op TEXT);
CREATE TRIGGER IF NOT EXISTS gebeurtenis_vast_d BEFORE DELETE ON gebeurtenis BEGIN SELECT RAISE(ABORT, 'een gebeurtenis blijft staan'); END;
CREATE TRIGGER IF NOT EXISTS gebeurtenis_vast_u BEFORE UPDATE ON gebeurtenis WHEN NOT (OLD.staat = 'proef' AND NEW.staat IN ('bevestigd','teruggedraaid')
  AND NEW.id IS OLD.id AND NEW.lening IS OLD.lening AND NEW.soort IS OLD.soort AND NEW.op IS OLD.op AND NEW.bedrag_c IS OLD.bedrag_c AND NEW.geheel IS OLD.geheel
  AND NEW.reden IS OLD.reden AND NEW.stuk IS OLD.stuk AND NEW.gegevens IS OLD.gegevens AND NEW.betekenis IS OLD.betekenis AND NEW.gemaakt_op IS OLD.gemaakt_op
  AND NEW.gemaakt_door IS OLD.gemaakt_door AND NEW.staat_op IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'een gebeurtenis gaat alleen van proef naar bevestigd of teruggedraaid'); END;
CREATE TABLE IF NOT EXISTS nieuw (id INTEGER PRIMARY KEY AUTOINCREMENT, nummer TEXT NOT NULL, gever TEXT NOT NULL, kenmerk TEXT NOT NULL UNIQUE,
  staat TEXT NOT NULL DEFAULT 'concept' CHECK (staat IN ('concept','ter_tekening','getekend','ingetrokken')), invoer TEXT NOT NULL, stuk TEXT,
  agenda TEXT, gemaakt_op TEXT NOT NULL, gewijzigd_op TEXT NOT NULL, staat_op TEXT, UNIQUE (gever, nummer));
CREATE TRIGGER IF NOT EXISTS nieuw_vast_d BEFORE DELETE ON nieuw BEGIN SELECT RAISE(ABORT, 'een nieuwe lening blijft staan; trek hem in'); END;
CREATE TRIGGER IF NOT EXISTS nieuw_vast_u BEFORE UPDATE ON nieuw WHEN NEW.id IS NOT OLD.id OR NEW.gemaakt_op IS NOT OLD.gemaakt_op
  OR (OLD.staat IN ('getekend','ingetrokken') AND (NEW.staat IS NOT OLD.staat OR NEW.invoer IS NOT OLD.invoer OR NEW.nummer IS NOT OLD.nummer OR NEW.gever IS NOT OLD.gever
      OR NEW.kenmerk IS NOT OLD.kenmerk OR NEW.staat_op IS NOT OLD.staat_op OR (NEW.stuk IS NOT OLD.stuk AND NOT (OLD.staat = 'getekend' AND OLD.stuk IS NULL AND NEW.stuk IS NOT NULL))))
  OR (OLD.staat = 'ter_tekening' AND (NEW.invoer IS NOT OLD.invoer OR NEW.nummer IS NOT OLD.nummer OR NEW.gever IS NOT OLD.gever OR NEW.kenmerk IS NOT OLD.kenmerk))
  OR (OLD.staat = 'concept' AND NEW.staat NOT IN ('concept','ter_tekening','ingetrokken'))
  OR (OLD.staat = 'ter_tekening' AND NEW.staat NOT IN ('ter_tekening','concept','getekend','ingetrokken'))
  BEGIN SELECT RAISE(ABORT, 'een nieuwe lening gaat alleen concept → ter tekening → getekend (of ingetrokken); getekend ligt vast'); END;
CREATE TABLE IF NOT EXISTS partij_gegevens (partij TEXT PRIMARY KEY, gegevens TEXT NOT NULL, op TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rentenorm (id INTEGER PRIMARY KEY AUTOINCREMENT, soort TEXT NOT NULL, maand TEXT NOT NULL, waarde TEXT NOT NULL, bron TEXT NOT NULL,
  opgehaald_op TEXT NOT NULL, staat TEXT NOT NULL CHECK (staat IN ('meting','geldig','voorstel','afgewezen')), toelichting TEXT, door TEXT NOT NULL, besloten_op TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS rentenorm_meting ON rentenorm (soort, maand) WHERE staat = 'meting';
CREATE UNIQUE INDEX IF NOT EXISTS rentenorm_geldig ON rentenorm (soort, maand) WHERE staat = 'geldig';
CREATE UNIQUE INDEX IF NOT EXISTS rentenorm_voorstel ON rentenorm (soort, maand) WHERE staat = 'voorstel';
CREATE TRIGGER IF NOT EXISTS rentenorm_vast_d BEFORE DELETE ON rentenorm BEGIN SELECT RAISE(ABORT, 'een rentenorm blijft staan'); END;
CREATE TRIGGER IF NOT EXISTS rentenorm_vast_u BEFORE UPDATE ON rentenorm WHEN NOT (NEW.id IS OLD.id AND NEW.soort IS OLD.soort AND NEW.maand IS OLD.maand AND (
    (OLD.staat = 'meting' AND NEW.staat = 'meting')
    OR (OLD.staat = 'voorstel' AND NEW.staat IN ('geldig','afgewezen') AND NEW.waarde IS OLD.waarde AND NEW.bron IS OLD.bron AND NEW.opgehaald_op IS OLD.opgehaald_op
        AND NEW.toelichting IS OLD.toelichting AND NEW.door IS OLD.door AND NEW.besloten_op IS NOT NULL)))
  BEGIN SELECT RAISE(ABORT, 'een norm wijzigt alleen van voorstel naar geldig of afgewezen (Davids Ja of Nee)'); END;
CREATE TRIGGER IF NOT EXISTS rentenorm_nieuw BEFORE INSERT ON rentenorm WHEN (NEW.staat = 'meting' AND NEW.soort NOT LIKE 'ecb:%')
  OR (NEW.staat <> 'meting' AND NEW.soort LIKE 'ecb:%') OR NEW.staat = 'afgewezen'
  OR (NEW.staat = 'geldig' AND (NEW.door IS NOT 'plan v2' OR EXISTS (SELECT 1 FROM rentenorm WHERE soort = NEW.soort)))
  BEGIN SELECT RAISE(ABORT, 'een norm komt er alleen als voorstel bij; geldig wordt hij pas na Davids Ja'); END;
CREATE TABLE IF NOT EXISTS rente_moment (lening TEXT NOT NULL, vanaf TEXT NOT NULL, rente TEXT NOT NULL, band TEXT NOT NULL, op TEXT NOT NULL, PRIMARY KEY (lening, vanaf, rente));
CREATE TRIGGER IF NOT EXISTS rente_moment_u BEFORE UPDATE ON rente_moment BEGIN SELECT RAISE(ABORT, 'de band van het moment van afspreken blijft staan'); END;
CREATE TRIGGER IF NOT EXISTS rente_moment_d BEFORE DELETE ON rente_moment BEGIN SELECT RAISE(ABORT, 'de band van het moment van afspreken blijft staan'); END;
CREATE TABLE IF NOT EXISTS rente_melding (sleutel TEXT NOT NULL, sein TEXT NOT NULL, op TEXT NOT NULL, dicht_op TEXT, PRIMARY KEY (sleutel, sein));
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
const STATUSSEN = new Set(['concept', 'ter_tekening', 'getekend', 'lopend', 'afgelost', 'omgezet', 'opgeeist', 'overgesloten', 'vervallen', 'kwijtgescholden']);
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

// ── fase 3: levenscyclus (wv4442, 30-11-2026; David 30-11 11:13 "Bouwen maar!"; plan v2 § 2 en § 8) ──
// Een lening leeft: oninbaar (geheel of deels), dubieus, kwijtschelding (geheel of deels), oversluiten (twee of meer → één nieuwe lening, of
// opnemen in de rekening-courant), addendum (nieuwe voorwaarden vanaf een datum), rente herzien, extra aflossing, en herstel (een bevestigde
// gebeurtenis ongedaan maken met een eigen, nieuwe regel). Elke gebeurtenis is één rij in de tabel gebeurtenis met datum, reden, stuk (pad in de
// vault) en de tekst "wat betekent dit" zoals David hem zag. Die tabel is alleen aanvullen: een trigger staat alleen proef → bevestigd of
// proef → teruggedraaid toe; verwijderen of iets anders wijzigen weigert de databank zelf.
// Het register (de startvulling) wordt nooit gewijzigd: pasToe() rekent de gebeurtenissen in het geheugen door op de leningen, op volgorde van
// datum, met één rekenweg voor beide kanten (een stand op de datum, en bij een schema een nieuwe versie vanaf die datum: de keten in delenVan).
// Een proef telt niet mee in de totalen, de bank of Voor jou: hij staat ernaast ("zo wordt het") tot David hem bevestigt of terugdraait.
// Een gebeurtenis die niet (meer) past, wordt overgeslagen en zichtbaar gemeld, nooit stil. De app legt alleen vast wat David besluit; tekenen,
// de boekhouder en alles naar buiten blijven bij hem.
const GEB_SOORTEN = new Set(['oninbaar', 'dubieus', 'kwijtschelding', 'oversluiten', 'addendum', 'rente', 'aflossing', 'herstel']);
const GEB_NAAM = { oninbaar: 'Oninbaar', dubieus: 'Dubieus', kwijtschelding: 'Kwijtschelding', oversluiten: 'Oversluiten', addendum: 'Addendum', rente: 'Rente herzien', aflossing: 'Aflossing', herstel: 'Herstel' };
const BV_POS = new Set(['holding', 'tolgaarde', 'praktijkhouders']);
const PRIVE_POS = new Set(['prive', 'prive_cynthia']);
const NIET_LEVEN = new Set(['hypotheek', 'lease', 'kapitaal', 'converteerbaar']);   // ABN-hypotheek (Vastgoed), leases (bank), kapitaal: geen levenscyclus hier
const BRON = {
  schenk: 'https://www.belastingdienst.nl/wps/wcm/connect/nl/schenken/content/tot-welk-bedrag-belastingvrij-schenken',
  buitenland: 'https://www.belastingdienst.nl/wps/wcm/connect/nl/schenken/content/ik-schenk-aan-iemand-in-het-buitenland-kan-dat-belastingvrij',
  box3: 'https://www.belastingdienst.nl/wps/wcm/connect/fisin/fisin2026/bezittingen_en_schulden_box_3_',
  row: 'https://zoek.officielebekendmakingen.nl/stcrt-2026-1724.html',
  woning: 'https://www.belastingdienst.nl/wps/wcm/connect/nl/koopwoning/content/renteaftrek-hypotheek-lening-eigen-woning-familie-bv-buitenlandse-bank',
  eigen: 'eigen kennis, niet in een bron nagelezen; de boekhouder beslist',
};
const SCHENK_VRIJ_C = 276900, SCHENK_KIND_C = 690800, SCHENK_PCT = 30;   // 2026, gelezen bij de Belastingdienst (plan v2 § 2)

// Meerdere versies van één deel: elke versie geldt vanaf haar ingang tot de volgende; het schema is de keten. Een latere versie zonder eigen
// beginstand begint met het saldo van de keten op haar ingang. Op de ingang van een latere versie staat een regel 'wijziging' (termijn 0) met
// het nieuwe saldo, zodat het saldo tussen de ingang en de eerste nieuwe termijn klopt.
function schemaKeten(lijst, huidig) {
  const st = lijst.map((v, i) => ({ v, i })).sort((a, b) => (a.v.vanaf < b.v.vanaf ? -1 : a.v.vanaf > b.v.vanaf ? 1 : a.i - b.i)).map((x) => x.v);
  const regels = [];
  let eerste = null, nu = null;
  for (let i = 0; i < st.length; i++) {
    let v = st[i];
    const tot = i + 1 < st.length ? st[i + 1].vanaf : null;
    if (i > 0) {
      while (regels.length && regels[regels.length - 1].op >= v.vanaf) regels.pop();
      if (v.start_c == null && regels.some((x) => x.termijn > 0)) v = Object.assign({}, v, { start_c: regels[regels.length - 1].saldo, start_op: v.vanaf });
      if (v.start_c != null && (regels.length || eerste.begin_c != null)) regels.push({ op: v.vanaf, termijn: 0, rente: 0, aflossing: 0, saldo: v.start_c, soort: 'wijziging' });
    }
    const sch = schemaDeel(v);
    if (i === 0) eerste = sch;
    if (st[i] === huidig) nu = sch;
    for (const x of sch.regels) if ((i === 0 || x.op >= v.vanaf) && (!tot || x.op < tot)) regels.push(Object.assign({}, x));
  }
  let k = 0;
  for (const x of regels) if (x.soort !== 'bijgeschreven') x.nr = ++k;
  const h = nu || eerste;
  return { regels, begin_c: eerste.begin_c, begin_op: eerste.begin_op, termijn_berekend: h.termijn_berekend, afwijking: h.afwijking, versies: st.length };
}

// ── een lening uitrekenen ──
// L: { …lening, voorwaarden: [], standen: [], verloop, onzeker, stukken, vervaldata }. Per deel de jongste voorwaarden met vanaf ≤ dag.
function delenVan(L, dag) {
  const per = new Map(), alle = new Map();   // per deel: de jongste met vanaf ≤ dag; is er geen, dan de vroegste (een lening die nog moet ingaan)
  const beter = (v, oud) => (v.vanaf <= dag ? (oud.vanaf > dag || v.vanaf >= oud.vanaf) : (oud.vanaf > dag && v.vanaf < oud.vanaf));
  for (const v of L.voorwaarden) {
    const k = v.deel || '', oud = per.get(k);
    if (!oud || beter(v, oud)) per.set(k, v);
    if (!alle.has(k)) alle.set(k, []);
    alle.get(k).push(v);
  }
  // wv4442: meer versies van één deel (addendum, rente herzien, aflossing) = de keten; één versie = zoals in fase 1
  return Array.from(per.entries()).map(([deel, v]) => ({ deel, v, sch: alle.get(deel).length > 1 ? schemaKeten(alle.get(deel), v) : schemaDeel(v) }));
}
function laatsteStand(L, deel, dag) {
  let s = null;
  for (const x of L.standen) if ((x.deel || '') === deel && x.op <= dag && (!s || x.op >= s.op)) s = x;
  return s;
}
// wv4442: de verschillen uit het logboek (gebeurtenissen) na de basis van een stand tot en met dag. Een stand uit de bronnen bevat wat ervóór
// gebeurde; een stand die uit de bank is afgeleid (basis_op) telt alleen bankregels op de stand van de boekhouder op, dus de verschillen na die
// basis komen erbij.
function deltaNa(L, deel, st, dag) {
  if (!L.deltas || !L.deltas.length) return { c: 0, op: null };
  const basis = st ? (st.basis_op || st.op) : '';
  let c = 0, op = null;
  for (const x of L.deltas) if ((x.deel || '') === deel && x.op > basis && x.op <= dag) { c += x.c; if (!op || x.op > op) op = x.op; }
  return { c, op };
}
function standMetLogboek(L, deel, st, dag) {
  const dl = deltaNa(L, deel, st, dag);
  if (!dl.op) return { deel, bedrag_c: st.bedrag_c, op: st.op, soort: st.soort, bron: st.bron, zeker: !!st.zeker };
  return { deel, bedrag_c: st.bedrag_c + dl.c, op: dl.op, soort: 'logboek', bron: `stand van ${nlDag(st.op)} plus het logboek`, zeker: !!st.zeker };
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
    } else if (st) uit.push(standMetLogboek(L, d.deel, st, dag));
    else uit.push({ deel: d.deel, bedrag_c: null, op: null, soort: 'onbekend', bron: null, zeker: false });
  }
  if (!uit.length) {   // geen voorwaarden: alleen standen
    const st = laatsteStand(L, '', dag);
    if (st) uit.push(standMetLogboek(L, '', st, dag));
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
  // wv4442: met de verschillen uit het logboek erbij (een stand zelf, en elke dag met een verschil)
  const kand = st.filter((x) => x.op >= begin && x.op <= eind).map((x) => ({ op: x.op, bedrag_c: x.bedrag_c + deltaNa(L, '', x, x.op).c }));
  if (voor) { const s0 = laatsteStand(L, '', dagPlus(begin, -1)); kand.push({ op: begin, bedrag_c: s0.bedrag_c + deltaNa(L, '', s0, dagPlus(begin, -1)).c }); }
  for (const x of (L.deltas || []).filter((y) => !y.deel && y.op >= begin && y.op <= eind)) { const s1 = laatsteStand(L, '', x.op); if (s1) kand.push({ op: x.op, bedrag_c: s1.bedrag_c + deltaNa(L, '', s1, x.op).c }); }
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
    // wv4442: levenscyclus (alleen bevestigde gebeurtenissen; een open proef staat er als merkje naast)
    afgeboekt_c: L.afgeboekt_c || 0, dubieus: L.dubieus ? { op: L.dubieus.op } : null, proef: L.proef_open || null,
    overgesloten_naar: L.overgesloten_naar || null, ontstaan_uit: L.ontstaan_uit || null, uit_logboek: L.herkomst === 'gebeurtenis',
    // wv4449 (zakelijk overzicht, David 30-11-2026 15:57): kale kolommen voor de tabel; alleen gelezen uit de voorwaarden en het schema
    ...tabelVelden(L, dag),
  };
}
// Hoofdsom (som van de delen; één onbekend = onbekend), ingang (vroegste voorwaarde of uitbetaling), einde (laatste termijn of einddatum),
// de eerstvolgende termijn (alle delen op die dag samen, zonder een losse vervaldatum) en de periode van de eerste voorwaarde.
function tabelVelden(L, dag) {
  const delen = delenVan(L, dag), hoofd = delen.map((d) => d.v)[0] || null;
  const hs = delen.map((d) => (d.v.hoofdsom_c != null ? d.v.hoofdsom_c : null));
  const ingang = [].concat(L.voorwaarden.map((v) => v.vanaf), L.verloop.filter((x) => x.soort === 'uitbetaling').map((x) => x.op)).filter((x) => isoGoed(x || '')).sort()[0] || null;
  const eindes = delen.map((d) => (d.sch.regels.length ? d.sch.regels[d.sch.regels.length - 1].op : d.v.einde || null));
  let tOp = null, tC = null;
  // lopend, of op deze dag nog lopend (een afgesloten lening op een eerdere peildatum; review Codex MOET 3)
  if (LOPEND.has(L.status) || (L.verloop.map((x) => x.op).filter(Boolean).sort().pop() || '') > dag) {
    for (const d of delen) { const x = d.sch.regels.find((y) => y.op > dag && y.termijn > 0); if (x && (!tOp || x.op < tOp)) tOp = x.op; }
    if (tOp) { tC = 0; for (const d of delen) for (const x of d.sch.regels) if (x.op === tOp) tC += x.termijn; }
  }
  return {
    kenmerk: L.kenmerk || null, hoofdsom_c: hs.length && hs.every((x) => x !== null) ? hs.reduce((a, x) => a + x, 0) : null, ingang,
    einde: eindes.length && eindes.every(Boolean) ? eindes.sort().pop() : null, termijn_c: tC, termijn_op: tOp,
    periode_mnd: hoofd ? Math.max(1, Number(hoofd.periode_mnd) || 1) : null, maximum_c: hoofd && hoofd.maximum_c != null ? hoofd.maximum_c : null,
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
  const dub = rijen.filter((r) => r.dubieus);   // wv4442
  if (dub.length) uit.push({ soort: 'dubieus', lening: dub.length === 1 ? dub[0].id : null, tekst: `Dubieus: ${dub.map((r) => `${r.naam} (sinds ${nlDag(r.dubieus.op)})`).join(', ')}.` });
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

// ── fase 3: gebeurtenissen doorrekenen (wv4442) ──
// pasToe(leningen, partijen, gebeurtenissen, { proef }) past de actieve gebeurtenissen (bevestigd; met proef ook de open proeven) op volgorde van
// datum toe op de leningen in het geheugen. Elke gebeurtenis wordt eerst helemaal getoetst en pas dan toegepast (nooit half). Uit: { fouten:
// [{ id, lening, tekst }], effect: Map(id → { per: [{ lening, voor_c, na_c }], … }) }.
function addDelta(L, deel, op, c, bron) { if (!L.deltas) L.deltas = []; L.deltas.push({ deel: deel || '', op, c, bron }); }
function huishouden(p) { return p && PRIVE_POS.has(p.positie) ? 'prive' : p ? p.id : null; }
function enkelDeel(L, d) {
  const delen = delenVan(L, d);
  if (delen.length > 1) throw new Fout(400, `${L.naam} heeft meer dan één deel; dat kan hier niet`);
  return delen[0] || null;
}
function saldoVoor(L, d) {   // het saldo bij het begin van dag d, met eerdere gebeurtenissen op dezelfde dag erbij (review Codex MOET 1)
  const s = leningSaldo(L, dagPlus(d, -1));
  if (s.bedrag_c == null) throw new Fout(400, `het saldo van ${L.naam} op ${nlDag(dagPlus(d, -1))} is niet bekend; leg eerst een stand vast`);
  return s.bedrag_c + (L.deltas || []).filter((x) => x.op === d).reduce((a, x) => a + x.c, 0);
}
const voorIngang = (regels, d) => regels.filter((x) => x.op < d || (x.op === d && x.soort === 'wijziging'));   // een eerdere wijziging op dezelfde dag telt mee
// Een lening die in een rekening-courant meetelt (in_lening): wat haar saldo verlaagt, verlaagt ook die rekening-courant (review Codex MOET 3)
function ookInRc(L, leningen, d, x, bron, tekst) {
  const R = L.in_lening ? leningen.get(L.in_lening) : null;
  if (!R || !LOPEND.has(R.status) || !x) return null;
  const voor = leningSaldo(R, d).bedrag_c;
  addDelta(R, '', d, -x, bron);
  R.verloop.push({ op: d, soort: 'gebeurtenis', bedrag_c: -x, tekst: `${tekst} (${L.naam}, telt hierin mee)`, bron, bank: 0 });
  return { lening: R.id, voor_c: voor, na_c: voor == null ? null : voor - x };
}
// Een aflossing via de bank op een lening waarvan de bank het saldo al afleidt (rekening-courant met mutaties), of die in een rekening-courant
// meetelt, zou dubbel tellen (review Codex MOET 2): daar alleen een aflossing buiten de bank vastleggen.
function bankTeltAl(L, leningen) {
  const R = L.in_lening ? leningen.get(L.in_lening) : null;
  return !!((L.bank && L.bank.mutaties) || L.in_lening || (R && R.bank && R.bank.mutaties));
}
// Een nieuwe versie van de voorwaarden vanaf d (in het geheugen). Met een lopend schema: beginstand = het saldo van het schema vóór d (of
// schemaNa), eerste termijn = de eerstvolgende oude termijn, einde = de laatste oude termijn (zelfde looptijd), tenzij de wijziging iets anders zegt.
function nieuweVersie(L, d, wijz, schemaNa) {
  const dl = enkelDeel(L, d);
  const cur = dl ? dl.v : { deel: '', vorm: 'geen', vanaf: d, periode_mnd: 1 };
  const nv = Object.assign({}, cur, { id: null, vanaf: d, bankdeel: null, aflossingsvrij_mnd: 0, vooruit: 0, bron: wijz.bron || null, volgorde: 1000 + L.voorwaarden.length,
    start_c: null, start_op: null, termijn_c: null });
  const regels = dl ? dl.sch.regels : [];
  if (regels.some((x) => x.termijn > 0)) {
    const voor = voorIngang(regels, d), rest = regels.filter((x) => x.op >= d && x.termijn > 0);
    nv.start_c = schemaNa != null ? schemaNa : (voor.length ? voor[voor.length - 1].saldo : dl.sch.begin_c);
    nv.start_op = d;
    nv.eerste = rest.length ? rest[0].op : null;
    nv.einde = rest.length ? rest[rest.length - 1].op : null;
    if (!rest.length) nv.vorm = 'geen';
  } else if (schemaNa != null) { nv.start_c = schemaNa; nv.start_op = d; }
  for (const k of ['vorm', 'rente', 'eerste', 'einde', 'termijnen', 'termijn_c', 'aflossing_c', 'grens_c', 'maximum_c', 'rentevast_tot']) if (wijz[k] != null) nv[k] = wijz[k];
  if (wijz.termijnen != null && wijz.einde == null) nv.einde = null;   // een nieuwe looptijd in termijnen vervangt de oude einddatum
  if (nv.start_c === 0) nv.vorm = 'geen';
  if (nv.vorm === 'annuitair' || nv.vorm === 'lineair') {
    if (nv.start_c == null) { nv.start_c = saldoVoor(L, d); nv.start_op = d; }
    if (!isoGoed(nv.eerste || '') || nv.eerste < d) throw new Fout(400, 'kies de datum van de eerste termijn (op of na de ingang)');
    if (renteGetal(nv.rente) === null) throw new Fout(400, 'zet een rente (0 mag)');
    if (nv.vorm === 'annuitair' && !isoGoed(nv.einde || '') && !(Number(nv.termijnen) > 0)) throw new Fout(400, 'kies de looptijd: aantal termijnen of einddatum');
    if (nv.vorm === 'lineair' && nv.aflossing_c == null && !(Number(nv.termijnen) > 0)) throw new Fout(400, 'kies de aflossing per maand of het aantal termijnen');
    if (nv.start_c > 0 && !schemaDeel(nv).regels.length) throw new Fout(400, 'het nieuwe schema komt niet uit; kijk de looptijd en de eerste termijn na');
  }
  L.voorwaarden.push(nv);
  return nv;
}
// Saldo vanaf d met x omlaag. Eén rekenweg: een stand op d (beide kanten lezen dezelfde lening) en, bij een schema, een nieuwe versie.
function verlaag(L, d, x, bron, versie) {
  if (!(x > 0)) throw new Fout(400, 'het bedrag moet groter dan nul zijn');
  const voor = saldoVoor(L, d), na = voor - x;
  if (na < 0) throw new Fout(400, `meer dan het saldo van ${L.naam} (${geldTekst(voor)} op ${nlDag(dagPlus(d, -1))})`);
  const dl = enkelDeel(L, d);
  const nodig = dl && dl.sch.regels.some((r) => r.termijn > 0);
  return { voor, na, toepassen: () => {
    if (nodig) {
      const vs = voorIngang(dl.sch.regels, d).pop();
      const s0 = vs ? vs.saldo : dl.sch.begin_c;
      nieuweVersie(L, d, Object.assign({ bron }, versie || {}), versie && versie.vorm === 'geen' ? 0 : Math.max(0, (s0 || 0) - x));
    } else if (versie && versie.vorm === 'geen' && dl && dl.v.vorm !== 'geen') nieuweVersie(L, d, { bron, vorm: 'geen' }, 0);
    // een verschil, geen vaste stand: een latere stand uit de bronnen (de boekhouder) bevat hem al; een stand die uit de bank is afgeleid niet
    // (die telt zijn eigen overboekingen op de stand van de boekhouder), dus de bankafleiding van de rekening-courant blijft heel
    addDelta(L, dl ? dl.deel : '', d, -x, bron);
  } };
}
function nieuwLeningObject(g, oud0, totaal, partijen) {
  const x = g.gegevens || {}, w = x.voorwaarden || {};
  const vorm = ['annuitair', 'lineair', 'ineens', 'geen'].includes(w.vorm) ? w.vorm : 'geen';
  const v = { id: null, deel: '', bankdeel: null, vanaf: g.op, vorm, hoofdsom_c: totaal, rente: w.rente != null ? String(w.rente) : null, termijnen: w.termijnen != null ? Number(w.termijnen) : null,
    termijn_c: null, aflossing_c: w.aflossing_c != null ? w.aflossing_c : null, eerste: w.eerste || null, periode_mnd: 1, vooruit: 0, aflossingsvrij_mnd: 0, einde: w.einde || null,
    rentevast_tot: null, start_c: null, start_op: null, maximum_c: null, grens_c: null, bron: 'oversluiting (logboek)', volgorde: 0 };
  const L = { id: x.nieuw_id, naam: String(x.naam || 'Nieuwe lening').slice(0, 200), gever: oud0.gever, nemer: oud0.nemer, soort: 'lening', status: 'lopend', teken: 'niet_getekend',
    valuta: 'EUR', doel: null, kenmerk: null, in_lening: null, saldo_uit: vorm === 'annuitair' || vorm === 'lineair' ? 'schema' : 'stand', kort: null,
    toelichting: null, kant_gever: [], kant_nemer: [], herkomst: 'gebeurtenis', volgorde: (oud0.volgorde || 0) + 0.5, gezet: g.gemaakt_op, bank: { van: g.op },
    voorwaarden: [v], standen: [{ deel: '', op: g.op, bedrag_c: totaal, soort: 'gebeurtenis', bron: 'oversluiting: saldo plus opgelopen rente van de oude leningen', zeker: 1 }],
    verloop: [], onzeker: [], stukken: g.stuk ? [{ naam: g.stuk.split('/').pop(), pad: g.stuk, datum: g.op, getekend: null }] : [], vervaldata: [] };
  if (vorm === 'ineens' && isoGoed(w.einde || '')) L.vervaldata.push({ op: w.einde, tekst: 'alles terug (ineens)', bedrag_c: null });
  if ((vorm === 'annuitair' || vorm === 'lineair') && totaal > 0 && !schemaDeel(v).regels.length) throw new Fout(400, 'het schema van de nieuwe lening komt niet uit; kijk rente, looptijd en eerste termijn na');
  if (!partijen.get(L.gever) || !partijen.get(L.nemer)) throw new Fout(400, 'gever of nemer onbekend');
  return L;
}
// ── fase 4: nieuwe lening (wv4443, 30-11-2026; David 30-11 11:13 "Bouwen maar!"; plan v2 § 6 en § 8) ──
// Een nieuwe lening uit de app is één rij in de eigen tabel nieuw (niet in lening): de startvulling vervangt bij elke wijziging alle leningrijen
// met herkomst 'startvulling' en raakt deze tabel nooit. Bij het laden wordt een rij in het geheugen een lening (nieuwLeningUit), net als een
// lening uit een oversluiting. Concept en ter tekening tellen nergens mee (zoals een proef: alleen in hun eigen scherm en in "In voorbereiding");
// pas getekend telt hij mee in de totalen, de bank-stip en de vervaldata. Een trigger houdt de volgorde concept → ter tekening → getekend
// (of ingetrokken) vast; een getekende of ingetrokken lening is niet meer te wijzigen, verwijderen weigert de databank.
const NIEUW_SOORTEN = new Set(['lening', 'woninglening', 'kortlopend', 'rekening-courant']);
const NIEUW_VORMEN = new Set(['annuitair', 'lineair', 'aflossingsvrij', 'ineens', 'opeisbaar', 'rekening-courant']);
const NIEUW_STAAT_NAAM = { concept: 'concept', ter_tekening: 'ter tekening', getekend: 'getekend', ingetrokken: 'ingetrokken' };
const PARTIJ_VORMEN = new Set(['bv', 'maatschap', 'bedrijf', 'persoon', 'echtpaar', 'personen']);
const KENMERK_CODE = { prive: 'DS', 'prive-cynthia': 'DSC', holding: 'HOLD', tolgaarde: 'TOLG', praktijkhouders: 'PHBV', groenhouten: 'GRH' };
function kenmerkVoor(geverId, nummer) {
  const m = /^(\d{4})-(\d{1,3})$/.exec(nummer);
  const code = KENMERK_CODE[geverId] || String(geverId).replace(/^np-/, '').replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'X';
  return m ? `HL-${code}-${m[1]}-${m[2].padStart(2, '0')}` : null;
}
// De partijvorm voor het contract (bv, maatschap, persoon, echtpaar …) uit de partij in het register
function partijVorm(p) {
  if (!p) return 'persoon';
  if (p.positie === 'prive_cynthia') return 'echtpaar';
  if (p.positie === 'groenhouten' || /\bmaatschap\b/i.test(p.naam)) return 'maatschap';
  if (p.soort === 'groep') return 'personen';
  if (p.soort === 'eigen' && p.positie === 'prive') return 'persoon';
  if (p.soort === 'persoon') return 'persoon';
  return /\bb\.?\s?v\.?(\s|$)/i.test(p.naam) ? 'bv' : 'bedrijf';
}
// wv4448 (fase 7): kan er een contract (vastlegging) bij deze bestaande lening? true of de reden waarom niet
const BIJ_TEKEN = new Set(['contract_volgt', 'geen_contract', 'niet_getekend', 'onbekend']);
function bijKan(L, partijen) {
  if (!L || L.herkomst === 'app' || L.herkomst === 'gebeurtenis' || L.nieuw) return 'alleen bij een lening uit je register';
  if (!LOPEND.has(L.status)) return 'deze lening loopt niet meer';
  if (!BIJ_TEKEN.has(L.teken)) return L.teken === 'getekend' ? 'deze lening heeft al een getekend contract' : 'deze lening heeft geen contract nodig';
  if (!['lening', 'kortlopend', 'rekening-courant'].includes(L.soort)) return L.soort === 'woninglening' ? 'voor de woninglening is er al de overeenkomst van 2023' : 'voor dit soort lening maakt de app geen contract';
  const g = partijen.get(L.gever), n = partijen.get(L.nemer);
  if (!g || !n || (g.soort !== 'eigen' && n.soort !== 'eigen')) return 'één van de twee is jij of een van je eigen partijen';
  return true;
}
// Het formulier alvast ingevuld voor een contract bij een bestaande lening
function bijVoorstel(L, partijen) {
  const np = partijen ? partijen.get(L.nemer) : null, gp = partijen ? partijen.get(L.gever) : null;
  const taal = (np && np.groep === 'gambia') || (gp && gp.groep === 'gambia') ? 'en' : 'nl';   // Gambia: Engels (plan v2 § 8 fase 7)
  const uitb = L.verloop.filter((y) => y.soort === 'uitbetaling' && y.bedrag_c > 0 && isoGoed(y.op || '')).sort((a, b) => (a.op < b.op ? -1 : 1));
  const v = L.voorwaarden[L.voorwaarden.length - 1] || {};
  const rc = L.soort === 'rekening-courant';
  return { bij: L.id, gever: L.gever, nemer: L.nemer, gever_naam: gp ? gp.naam : L.gever, nemer_naam: np ? np.naam : L.nemer, soort: rc ? 'rekening-courant' : L.soort === 'kortlopend' ? 'kortlopend' : 'lening', vorm: rc ? 'rekening-courant' : 'opeisbaar', valuta: L.valuta === 'GMD' ? 'GMD' : 'EUR',
    bedrag_c: rc ? (v.maximum_c || null) : uitb.reduce((a, y) => a + y.bedrag_c, 0) || null, ingang: rc ? (v.vanaf || null) : uitb.length ? uitb[0].op : null, rente: v.rente != null ? String(v.rente) : null,
    doel: taal === 'en' ? null : L.doel || null, doel_nl: L.doel || null, taal, naam: L.naam, al_verstrekt: rc ? [] : uitb.map((y) => ({ op: y.op, bedrag_c: y.bedrag_c })) };
}
// wv4448 (fase 7, plan v2 § 8): wat-als. Kan het bij deze lening? { aflossing: true | reden, dividend: true | reden }
function watAlsKan(L, partijen) {
  const a = actiesVan(L, partijen).aflossing;
  const g = partijen.get(L.gever), n = partijen.get(L.nemer);
  const div = L.soort === 'rekening-courant' && LOPEND.has(L.status) && g && g.positie === 'holding' && n && PRIVE_POS.has(n.positie);
  return { aflossing: a === true ? true : String(a), dividend: div ? true : 'alleen bij de rekening-courant van de Holding met jou' };
}
// Dividend per belastingjaar. Dividendbelasting is een voorheffing op box 2.
// 2026: Belastingdienst, gelezen 30-11-2026. 2027 (wv4862, gelezen 16-12-2026): wettekst zoals de Eerste Kamer hem 15-12-2026 aannam:
// novelle box 3 (37 053) art. II A: box 2 23,5 % / 29 % vanaf 1-1-2027 (art. VI: 24,5 % / 31 % vanaf 2031); Belastingplan 2027 (37 022)
// art. XLVIIIB: de schijfgrens van art. 2.12 wordt 2027-2031 niet geïndexeerd, dus € 68.843. Dividendbelasting 15 %: Belastingplan 2027
// raakt de Wet op de dividendbelasting niet, Overige fiscale maatregelen 2027 (37 023) voegt alleen art. 10b (teruggaaf) in; art. 5 blijft.
// 2028-2030 staan ook al in de wet, maar komen er pas bij als iemand ze naleest (één jaar tegelijk, zoals in OVIS Financiën).
const DIV_BRON_DB = 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/dividendbelasting/als_u_dividend_uitkeert/dividendbelasting-aangifte-betalen';
const DIV_JAAR = {
  2026: { dbel_pct: 15, box2_grens_c: 6884300, box2_laag_pct: 24.5, box2_hoog_pct: 31, bron_db: DIV_BRON_DB,
    bron_ab: 'https://www.belastingdienst.nl/wps/wcm/connect/fisin/fisin2026/aanmerkelijk_belang' },
  2027: { dbel_pct: 15, box2_grens_c: 6884300, box2_laag_pct: 23.5, box2_hoog_pct: 29, bron_db: DIV_BRON_DB,
    bron_ab: 'https://www.eerstekamer.nl/behandeling/20261112/gewijzigd_voorstel_van_wet' },
};
const DIV_BW = 'https://wetten.overheid.nl/jci1.3:c:BWBR0003045&boek=2&titeldeel=5&afdeling=3&artikel=216';
// De tarieven voor jaar j: dat jaar zelf (zeker), anders het dichtstbijzijnde nagelezen jaar ervoor (of het eerste) en niet zeker
function divVoor(j) {
  const jaren = Object.keys(DIV_JAAR).map(Number).sort((a, b) => a - b), y = Number(j);
  const k = DIV_JAAR[y] ? y : (jaren.filter((x) => x < y).pop() || jaren[0]);
  return Object.assign({ jaar: k, zeker: k === y, bron_bw: DIV_BW }, DIV_JAAR[k]);
}
const DIV = divVoor(2026);   // terugwaartse naam (export); rekenen gaat via divVoor(jaar)
// Een annuïteit met dezelfde termijn: hoeveel termijnen en hoeveel rente nog (rente per periode, op de cent afgerond per termijn)
function zelfdeTermijn(saldo, termijn, pct, periode) {
  const i = pct / 100 * (periode || 1) / 12;
  let s = saldo, n = 0, rente = 0;
  while (s > 0 && n < 1200) { const r = rond(s * i); if (termijn <= r) return null; rente += r; s = s + r - termijn; n++; if (s < 0) { s = 0; } }
  return n >= 1200 ? null : { termijnen: n, rente_c: rente };
}
// De voorwaarden (één deel) van een nieuwe lening, in de vorm van de rekenkern
function nieuwVoorwaarden(inv) {
  const schema = inv.vorm === 'annuitair' || inv.vorm === 'lineair';
  return { id: null, deel: '', bankdeel: null, vanaf: inv.ingang, vorm: schema ? inv.vorm : inv.vorm === 'rekening-courant' ? 'rekening-courant' : inv.vorm === 'opeisbaar' ? 'geen' : inv.vorm,
    hoofdsom_c: inv.vorm === 'rekening-courant' ? null : inv.bedrag_c, rente: inv.rente != null ? String(inv.rente) : null, termijnen: schema ? inv.termijnen : null, termijn_c: null,
    aflossing_c: null, eerste: schema ? inv.eerste : null, periode_mnd: inv.periode_mnd || 1, vooruit: 0, aflossingsvrij_mnd: schema ? inv.aflossingsvrij_mnd || 0 : 0,
    einde: inv.einde || null, rentevast_tot: inv.rentevast_tot || null, start_c: null, start_op: null, maximum_c: inv.vorm === 'rekening-courant' ? inv.bedrag_c : null,
    grens_c: null, bron: 'nieuwe lening in HoldingLener', volgorde: 0 };
}
// Een nieuwe partij uit het adresboek (Contacten, register, leverancier, KvK): in het geheugen, met een vaste id uit soort en naam
// review Codex ronde 2 MOET 1: naam alleen is niet genoeg (naamgenoten); KvK-nummer en het adres uit het adresboek tellen mee
function nieuwePartijId(soort, naam, kvk, adres) { const n = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim(); return 'np-' + fnv([soort, n(naam), n(kvk), n(adres)].join('|')).slice(0, 10); }
// Een rij uit nieuw → een lening (in het geheugen). partijen wordt aangevuld met nieuwe partijen uit het adresboek.
function nieuwLeningUit(rij, partijen) {
  const inv = rij.invoer;
  for (const k of ['gever', 'nemer']) {
    const id = inv[k];
    if (partijen.has(id)) continue;
    const np = inv.nieuwe_partij && inv.nieuwe_partij[k];
    if (!np || !/^np-[0-9a-f]{10}$/.test(id)) return null;
    partijen.set(id, { id, naam: String(np.naam).slice(0, 200), soort: np.soort === 'bedrijf' ? 'bedrijf' : 'persoon', positie: null, groep: null, kvk: np.kvk || null,
      toelichting: np.bron ? `uit ${np.bron} (nieuwe lening ${rij.nummer})` : null, volgorde: 900, rekeningen: [], bank_tekst: [], bankgroep: null, nieuw: true });
  }
  const v = nieuwVoorwaarden(inv);
  const schema = v.vorm === 'annuitair' || v.vorm === 'lineair';
  const status = rij.staat === 'getekend' ? 'lopend' : rij.staat === 'ingetrokken' ? 'vervallen' : rij.staat;
  const L = { id: 'nl-' + rij.id, naam: inv.naam || `Lening ${rij.nummer}`, gever: inv.gever, nemer: inv.nemer, soort: inv.soort, status,
    teken: rij.staat === 'getekend' ? 'getekend' : 'niet_getekend', valuta: inv.valuta, doel: inv.doel || null, kenmerk: rij.kenmerk, in_lening: null,
    saldo_uit: schema ? 'schema' : 'stand', kort: `${rij.nummer} · ${NIEUW_STAAT_NAAM[rij.staat]}`, toelichting: inv.bijzonderheden || null, kant_gever: [], kant_nemer: [],
    herkomst: 'app', volgorde: 1000 + rij.id, gezet: rij.gewijzigd_op, bank: { van: inv.ingang },
    voorwaarden: [v], standen: schema ? [] : [{ deel: '', op: inv.ingang, bedrag_c: inv.vorm === 'rekening-courant' ? 0 : inv.bedrag_c, soort: 'contract', bron: `nieuwe lening ${rij.nummer} (HoldingLener)`, zeker: 1 }],
    verloop: inv.vorm === 'rekening-courant' ? [] : [{ id: 0, op: inv.ingang, soort: 'uitbetaling', bedrag_c: inv.bedrag_c, tekst: `uitbetaling lening ${rij.nummer}`, bron: 'nieuwe lening (HoldingLener)', bank: null }],
    onzeker: [], stukken: rij.stuk ? [{ naam: rij.stuk.split('/').pop(), pad: rij.stuk, datum: String(rij.staat_op || '').slice(0, 10) || null, getekend: 1 }] : [],
    vervaldata: [], nieuw: { id: rij.id, nummer: rij.nummer, staat: rij.staat } };
  if (status === 'vervallen') L.verloop.push({ id: 0, op: String(rij.staat_op || rij.gewijzigd_op).slice(0, 10), soort: 'gebeurtenis', bedrag_c: null, tekst: 'ingetrokken (nooit getekend)', bron: null, bank: 0 });
  if ((inv.vorm === 'aflossingsvrij' || inv.vorm === 'ineens') && isoGoed(inv.einde || '')) L.vervaldata.push({ op: inv.einde, tekst: 'alles terug', bedrag_c: null });
  if (isoGoed(inv.rentevast_tot || '')) L.vervaldata.push({ op: inv.rentevast_tot, tekst: 'einde rentevaste periode', bedrag_c: null });
  return L;
}
// Wat deze combinatie van gever en nemer betekent (plan v2 § 6 stap 1), in gewone taal; fiscaal niet zeker = met de bron of "eigen kennis"
function nieuwBetekenis(inv, gp, np, sch) {
  const u = [], z = (tekst, zeker, bron) => u.push({ tekst, zeker: !!zeker, bron: bron || null });
  const gBv = gp && BV_POS.has(gp.positie), nBv = np && BV_POS.has(np.positie);
  const gPr = gp && PRIVE_POS.has(gp.positie), nPr = np && PRIVE_POS.has(np.positie);
  const gEigen = gp && gp.soort === 'eigen', nEigen = np && np.soort === 'eigen';
  const r = inv.rente == null ? null : Number(inv.rente);
  const c = inv.bedrag_c || 0;
  if (gp && gp.positie === 'groenhouten' || np && np.positie === 'groenhouten') z('Groenhouten is een maatschap met vier maten: een lening van of aan de maatschap is een besluit van de maten, niet van jou alleen.', true);
  if (gBv && nPr) {
    z('Bv → jou privé: de bv moet een zakelijke rente rekenen; anders kan de Belastingdienst het verschil als uitdeling (dividend) zien.', false, BRON.eigen);
    z('Telt mee voor excessief lenen bij je eigen bv (grens € 500.000 schulden aan je eigen bv, eigenwoningschuld telt niet mee). De boekhouder bevestigt het.', false, BRON.eigen);
    z('Je tekent aan beide kanten (als bestuurder van de bv en privé). Leg vast waarom de voorwaarden zakelijk zijn.', true);
    if (inv.soort === 'woninglening') z('Eigen woning: alleen aftrekbaar bij annuïtair of lineair aflossen in hooguit 30 jaar, en de bv moet het melden bij de Belastingdienst (gegevens verstrekker in de aangifte).', false, BRON.woning);
  }
  if (gPr && nBv) z('Jij privé → je eigen bv: de rente die de bv jou betaalt, valt bij jou meestal in box 1 (terbeschikkingstellingsregeling).', false, BRON.eigen);
  if (gBv && nBv) z('Lening binnen de groep (bv → bv): zakelijke rente; zitten beide in dezelfde fiscale eenheid, dan valt rente voor de vennootschapsbelasting tegen elkaar weg.', false, BRON.eigen);
  if (gEigen && !nEigen && gBv) z('Bv → iemand buiten de kring: reken een zakelijke rente en vraag zekerheid; een onzakelijke lening kan bij verlies vaak niet ten laste van de winst.', false, BRON.eigen);
  if (gPr && np && !nEigen) {
    if (r === 0 || r === null) {
      const jaar = Math.round(c * 0.06), vrij = np.id === 'benthe' || np.id === 'ilvy' || np.id === 'fiore' ? SCHENK_KIND_C : SCHENK_VRIJ_C;
      z(`Renteloos aan een persoon: de rente die je niet vraagt, is een schenking. Bij een direct opeisbare lening rekent de Belastingdienst 6% per jaar: ${geldTekst(jaar)} per jaar, ${jaar <= vrij ? 'onder' : 'boven'} de vrijstelling van ${geldTekst(vrij)}${jaar <= vrij ? ', dus geen schenkbelasting' : '; dan is er schenkbelasting'}.`, false, BRON.schenk);
    } else z(`Met ${String(r).replace('.', ',')}% rente: is dat een zakelijke rente, dan is het een gewone lening; ligt hij eronder, dan is het verschil een schenking. De vordering en de rente vallen bij jou in box 3.`, false, BRON.schenk);
    z(`De vordering telt in box 3 bij jou mee als bezitting (bij 6% forfait en 36%: tot ${geldTekst(Math.round(c * 0.06 * 0.36))} belasting per jaar).`, false, BRON.box3);
  }
  if (nPr && gp && !gEigen) z('Iemand buiten de kring leent aan jou: de schuld telt in box 3 als schuld (boven de drempel).', false, BRON.box3);
  if (inv.valuta === 'GMD') z('In dalasi: de app rekent het bedrag niet om en telt het niet bij de euro\'s op; het contract noemt GMD.', true);
  if (inv.vorm === 'rekening-courant') z('Rekening-courant: de stand volgt de bank. Het contract is je rekening-courantovereenkomst (rente over de gemiddelde stand van 1 januari en 31 december; de kosten voor de schuldenaar; de rechter van de plaats van de gever).', true);
  if (inv.taal === 'en') z('Het contract wordt in het Engels gemaakt (dezelfde artikelen als je Nederlandse overeenkomst); het recht blijft Nederlands.', true);
  if (inv.bij) z('Dit contract legt een lening vast die al in je register staat: er komt geen tweede lening bij. Na Getekend staat de lening op getekend en telt het kenmerk voor de bank.', true);
  return u;   // het schema zelf staat in "Zo wordt het" (niet dubbel)
}
function opgelopenRente(L, d, pct) {   // enkelvoudig, dagen/365, over het saldo vóór d, vanaf de laatste termijn (of de ingang)
  const dl = enkelDeel(L, d);
  const s = saldoVoor(L, d);
  const vt = dl ? dl.sch.regels.filter((r) => r.op < d && r.termijn > 0).pop() : null;
  const vanaf = vt ? vt.op : dl ? dl.v.vanaf : null;
  if (!isoGoed(vanaf || '') || vanaf >= d || !(pct > 0)) return { saldo_c: s, rente_c: 0, vanaf: vanaf || null, dagen: 0 };
  const dagen = dagenTussen(vanaf, d);
  return { saldo_c: s, rente_c: rond(s * pct / 100 * dagen / 365), vanaf, dagen };
}
// Welke handelingen bij deze lening kunnen (uit: soort → true of de reden waarom niet).
function actiesVan(L, partijen) {
  const g = partijen.get(L.gever);
  const lopend = LOPEND.has(L.status), eigenGever = !!(g && g.soort === 'eigen');
  const leven = !NIET_LEVEN.has(L.soort) && L.valuta === 'EUR' && new Set(L.voorwaarden.map((v) => v.deel || '')).size <= 1 && !L.voorwaarden.some((v) => v.bankdeel);
  const nee = !lopend ? 'deze lening loopt niet meer' : !leven ? (L.soort === 'hypotheek' ? 'de hypotheek houd je bij in Vastgoed' : L.valuta !== 'EUR' ? 'alleen voor leningen in euro' : 'dit soort lening kent hier geen levenscyclus') : null;
  const u = {};
  for (const s of ['aflossing', 'rente', 'addendum']) u[s] = nee || true;
  for (const s of ['oninbaar', 'dubieus', 'kwijtschelding']) u[s] = nee || (eigenGever ? true : 'alleen voor een lening die jij of je eigen bv verstrekte');
  u.dubieus = u.dubieus === true && L.dubieus ? 'staat al op dubieus' : u.dubieus;
  u.oversluiten = nee || (L.soort === 'woninglening' ? 'de woninglening doet nooit mee: samenvoegen kost het zicht op de renteaftrek' : true);
  return u;
}
function pasToe(leningen, partijen, gebeurtenissen, o) {
  const metProef = !!(o && o.proef);
  const telt = (g) => g.staat === 'bevestigd' || (metProef && g.staat === 'proef');
  const hersteld = new Set(gebeurtenissen.filter((g) => g.soort === 'herstel' && telt(g)).map((g) => Number((g.gegevens || {}).verwijst)));
  const lijst = gebeurtenissen.filter((g) => g.soort !== 'herstel' && telt(g) && !hersteld.has(g.id))
    .sort((a, b) => (a.op < b.op ? -1 : a.op > b.op ? 1 : a.id - b.id));
  for (const L of leningen.values()) { L.afgeboekt_c = 0; L.dubieus = null; L.overgesloten_naar = null; L.ontstaan_uit = null; }
  const fouten = [], effect = new Map();
  for (const g of lijst) {
    try { effect.set(g.id, pasEen(g, leningen, partijen)); }
    catch (e) { if (!(e instanceof Fout)) throw e; fouten.push({ id: g.id, lening: g.lening, soort: g.soort, staat: g.staat, tekst: e.message }); }
  }
  return { fouten, effect, hersteld };
}
function pasEen(g, leningen, partijen) {
  const d = g.op, x = g.gegevens || {}, bron = `${GEB_NAAM[g.soort]} ${nlDag(d)} (logboek)`;
  if (!isoGoed(d || '')) throw new Fout(400, 'ongeldige datum');
  const L = leningen.get(g.lening);
  if (!L) throw new Fout(400, 'deze lening staat niet (meer) in het register');
  const acties = actiesVan(L, partijen);
  if (g.soort !== 'oversluiten' && acties[g.soort] !== true) throw new Fout(400, String(acties[g.soort] || 'kan niet'));
  if (g.soort === 'aflossing') {
    if (x.bank && bankTeltAl(L, leningen)) throw new Fout(400, 'hier telt de bank de betaling al mee (rekening-courant); leg alleen een aflossing buiten de bank vast (contant of verrekend)');
    const v = verlaag(L, d, g.bedrag_c, bron);
    v.toepassen();
    L.verloop.push({ op: d, soort: 'aflossing', bedrag_c: g.bedrag_c, tekst: x.bank ? 'extra aflossing (logboek)' : 'extra aflossing, niet via de bank (logboek)', bron, bank: x.bank ? null : 0 });
    const rc = ookInRc(L, leningen, d, g.bedrag_c, bron, 'aflossing');
    return { per: [{ lening: L.id, voor_c: v.voor, na_c: v.na }].concat(rc ? [rc] : []) };
  }
  if (g.soort === 'oninbaar') {
    const voor = saldoVoor(L, d), bedrag = g.geheel ? voor : g.bedrag_c;
    const v = verlaag(L, d, bedrag, bron, g.geheel ? { vorm: 'geen' } : null);
    v.toepassen();
    L.afgeboekt_c = (L.afgeboekt_c || 0) + bedrag;
    L.verloop.push({ op: d, soort: 'afboeking', bedrag_c: bedrag, tekst: g.geheel ? 'geheel oninbaar: afgeboekt (de vordering blijft juridisch bestaan)' : 'deels oninbaar: afgeboekt', bron, bank: 0 });
    const rc = ookInRc(L, leningen, d, bedrag, bron, 'afgeboekt');
    return { per: [{ lening: L.id, voor_c: v.voor, na_c: v.na }].concat(rc ? [rc] : []), afgeboekt_c: bedrag };
  }
  if (g.soort === 'dubieus') { L.dubieus = { op: d, reden: g.reden }; return { per: [] }; }
  if (g.soort === 'kwijtschelding') {
    const voor = saldoVoor(L, d), afg = L.afgeboekt_c || 0, jur = voor + afg;
    const bedrag = g.geheel ? jur : g.bedrag_c;
    if (!(bedrag > 0)) throw new Fout(400, 'er staat niets meer open om kwijt te schelden');
    if (bedrag > jur) throw new Fout(400, `meer dan er openstaat (${geldTekst(jur)})`);
    const uitAfg = Math.min(bedrag, afg), daling = bedrag - uitAfg;
    let na = voor;
    if (g.geheel) { na = 0; L.status = 'kwijtgescholden'; if (voor) addDelta(L, '', d, -voor, bron); }
    else if (daling > 0) { const v = verlaag(L, d, daling, bron); v.toepassen(); na = v.na; }
    L.afgeboekt_c = afg - uitAfg;
    L.verloop.push({ op: d, soort: 'kwijtschelding', bedrag_c: bedrag, tekst: g.geheel ? 'kwijtgescholden (het juridische einde)' : 'deels kwijtgescholden', bron, bank: 0 });
    const rc = ookInRc(L, leningen, d, voor - na, bron, 'kwijtgescholden');
    return { per: [{ lening: L.id, voor_c: voor, na_c: na }].concat(rc ? [rc] : []), kwijt_c: bedrag };
  }
  if (g.soort === 'rente' || g.soort === 'addendum') {
    const wijz = g.soort === 'rente' ? { rente: x.rente } : Object.assign({}, x);
    if (g.soort === 'rente' && renteGetal(x.rente) === null) throw new Fout(400, 'zet de nieuwe rente');
    if (g.soort === 'addendum' && !['rente', 'vorm', 'einde', 'termijnen', 'eerste', 'aflossing_c', 'grens_c', 'maximum_c', 'rentevast_tot'].some((k) => x[k] != null)) throw new Fout(400, 'het addendum wijzigt niets');
    const voor = leningSaldo(L, dagPlus(d, -1)).bedrag_c;
    const nv = nieuweVersie(L, d, Object.assign({ bron }, wijz));
    const sch = schemaDeel(nv);
    return { per: [{ lening: L.id, voor_c: voor, na_c: voor }], termijn_c: sch.termijn_berekend, eerste: sch.regels.length ? sch.regels[0].op : null, laatste: sch.regels.length ? sch.regels[sch.regels.length - 1].op : null };
  }
  if (g.soort === 'oversluiten') {
    const oud = (Array.isArray(x.oud) ? x.oud : []).map((id) => leningen.get(String(id)));
    if (oud.some((y) => !y)) throw new Fout(400, 'een van de leningen staat niet (meer) in het register');
    if (new Set(oud.map((y) => y.id)).size !== oud.length) throw new Fout(400, 'een lening staat er dubbel in');
    const uitkomst = x.uitkomst === 'rc' ? 'rc' : 'nieuw';
    if (uitkomst === 'nieuw' && oud.length < 2) throw new Fout(400, 'kies minstens twee leningen om samen te voegen');
    if (!oud.length) throw new Fout(400, 'kies de leningen');
    for (const y of oud) {
      const a = actiesVan(y, partijen).oversluiten;
      if (a !== true) throw new Fout(400, `${y.naam}: ${a}`);
      if (y.soort === 'rekening-courant') throw new Fout(400, `${y.naam} is een rekening-courant; kies die als doel`);
    }
    const g0 = oud[0];
    for (const y of oud) {
      if (y.gever !== g0.gever) throw new Fout(400, 'alle leningen moeten dezelfde gever hebben');
      if (uitkomst === 'nieuw' && y.nemer !== g0.nemer) throw new Fout(400, 'alle leningen moeten dezelfde nemer hebben');
      if (uitkomst === 'rc' && huishouden(partijen.get(y.nemer)) !== huishouden(partijen.get(g0.nemer))) throw new Fout(400, 'alle leningen moeten bij dezelfde nemer horen');
    }
    let T = null;
    if (uitkomst === 'rc') {
      T = leningen.get(String(x.doel || ''));
      if (!T || T.soort !== 'rekening-courant' || !LOPEND.has(T.status)) throw new Fout(400, 'kies een lopende rekening-courant als doel');
      if (T.gever !== g0.gever || huishouden(partijen.get(T.nemer)) !== huishouden(partijen.get(g0.nemer))) throw new Fout(400, 'de rekening-courant hoort bij een andere gever of nemer');
      if (oud.some((y) => y.id === T.id)) throw new Fout(400, 'het doel staat ook tussen de oude leningen');
    }
    const pct = x.rente_mee ? renteGetal(x.rente_pct) : 0;
    if (x.rente_mee && pct === null) throw new Fout(400, 'zet de rente voor de opgelopen rente');
    const per = oud.map((y) => Object.assign({ lening: y.id, naam: y.naam, in_lening: y.in_lening || null }, opgelopenRente(y, d, pct || 0)));
    const totaal = per.reduce((a, y) => a + y.saldo_c + y.rente_c, 0);
    // uit een rekening-courant halen (nieuw) of erin opnemen (rc): de rekening-courant krijgt een stand op d
    const rcBij = new Map();
    for (const y of per) {
      if (uitkomst === 'nieuw' && y.in_lening) rcBij.set(y.in_lening, (rcBij.get(y.in_lening) || 0) - y.saldo_c);
      if (uitkomst === 'rc') rcBij.set(T.id, (rcBij.get(T.id) || 0) + (y.in_lening === T.id ? 0 : y.saldo_c) + y.rente_c);
      if (uitkomst === 'rc' && y.in_lening && y.in_lening !== T.id) rcBij.set(y.in_lening, (rcBij.get(y.in_lening) || 0) - y.saldo_c);
    }
    const rcNa = [];
    for (const [id, delta] of rcBij) {
      const R = leningen.get(id);
      if (!R || !LOPEND.has(R.status)) throw new Fout(400, 'de rekening-courant waar ze in zitten loopt niet meer');
      const s = saldoVoor(R, d);
      if (s + delta < 0) throw new Fout(400, `${R.naam} zou onder nul komen`);
      rcNa.push({ R, voor: s, na: s + delta });
    }
    let N = null;
    if (uitkomst === 'nieuw') {
      if (!/^ov-\d{1,9}$/.test(String(x.nieuw_id || ''))) throw new Fout(400, 'ongeldige nieuwe lening');
      if (leningen.has(x.nieuw_id)) throw new Fout(400, 'de nieuwe lening bestaat al');
      N = nieuwLeningObject(g, g0, totaal, partijen);
    }
    // toepassen (alles hierboven is getoetst)
    for (const y of oud) {
      y.status = 'overgesloten';
      y.overgesloten_naar = N ? { id: N.id, naam: N.naam } : { id: T.id, naam: T.naam };
      y.verloop.push({ op: d, soort: 'oversluiting', bedrag_c: null, tekst: `overgesloten naar ${y.overgesloten_naar.naam} (geen geldstroom)`, bron, bank: 0 });
    }
    for (const r of rcNa) {
      addDelta(r.R, '', d, r.na - r.voor, bron);
      r.R.verloop.push({ op: d, soort: 'oversluiting', bedrag_c: r.na - r.voor, tekst: r.na >= r.voor ? 'leningen opgenomen (oversluiting)' : 'leningen eruit gehaald (oversluiting)', bron, bank: 0 });
    }
    if (N) { N.ontstaan_uit = oud.map((y) => ({ id: y.id, naam: y.naam })); N.verloop.push({ op: d, soort: 'oversluiting', bedrag_c: totaal, tekst: 'ontstaan uit ' + oud.map((y) => y.naam).join(' en '), bron, bank: 0 }); leningen.set(N.id, N); }
    return { per: per.map((y) => ({ lening: y.lening, voor_c: y.saldo_c, na_c: 0 })).concat(rcNa.map((r) => ({ lening: r.R.id, voor_c: r.voor, na_c: r.na }))),
      rente: per.map((y) => ({ lening: y.lening, naam: y.naam, saldo_c: y.saldo_c, rente_c: y.rente_c, vanaf: y.vanaf, dagen: y.dagen })), totaal_c: totaal,
      nieuw: N ? { id: N.id, naam: N.naam } : null, doel: T ? { id: T.id, naam: T.naam } : null };
  }
  throw new Fout(400, 'onbekende gebeurtenis');
}

// "Wat betekent dit" voor de boekhouding en de belasting. Elke regel heeft zeker: ja/nee en zo mogelijk de bron. Een fiscale conclusie die niet
// in een bron is nagelezen, staat altijd als "niet zeker" (plan v2 § 9: Marco loopt het niet na).
function betekenisVan(g, L, partijen, leningen, eff) {
  const gp = partijen.get(L.gever), np = partijen.get(L.nemer);
  const gPos = gp && gp.positie, nNaam = np ? np.naam : 'de nemer', gNaam = gp ? gp.naam : 'de gever';
  const u = [], z = (tekst, bron) => u.push({ tekst, zeker: true, bron: bron || null }), nz = (tekst, bron) => u.push({ tekst, zeker: false, bron: bron || BRON.eigen });
  const per = eff && eff.per && eff.per[0];
  if (g.soort === 'aflossing') {
    z(`Het saldo gaat van ${geldTekst(per.voor_c)} naar ${geldTekst(per.na_c)} per ${nlDag(g.op)}; beide kanten zien hetzelfde.`);
    z('Boekhouding: een aflossing raakt alleen de balans, niet de winst.');
    z(g.gegevens && g.gegevens.bank ? 'De bank kijkt mee: de app verwacht deze betaling op de bank.' : 'Niet via de bank (contant of verrekend): de bank verwacht hier niets voor.');
  } else if (g.soort === 'oninbaar') {
    z(`In de boeken gaat de vordering omlaag met ${geldTekst(eff.afgeboekt_c)} (${g.geheel ? 'geheel' : 'deels'}), naar ${geldTekst(per.na_c)}. Juridisch blijft hij bestaan: ${nNaam} is het nog steeds schuldig. Komt er later toch geld, dan is dat een ontvangst op een afgeboekte lening.`);
    if (BV_POS.has(gPos)) nz(`Vanuit ${gNaam}: afwaarderen gaat ten laste van de winst, tenzij het een onzakelijke lening is (een risico dat een onafhankelijke derde niet had genomen; arresten Hoge Raad 9-5-2008 en 25-11-2011). Dan is het verlies niet aftrekbaar.${np && np.soort !== 'eigen' && np.soort !== 'bank' ? ' Een lening aan iemand uit je kring zonder zekerheid valt daar waarschijnlijk onder.' : ''}`);
    if (gPos === 'groenhouten') z('Groenhouten is een maatschap: afboeken is een besluit van de maten.');
    if (PRIVE_POS.has(gPos)) { z('Vanuit privé telt de vordering in box 3 mee voor de waarde op 1 januari.', BRON.box3); nz('Vanuit privé is er geen aftrek voor het verlies; of je een dubieuze vordering in box 3 lager mag waarderen, is niet in een bron bevestigd.'); }
  } else if (g.soort === 'dubieus') {
    z('Er verandert niets aan het saldo of de boeken: de lening krijgt alleen het merkje dubieus en de bank blijft meekijken.');
  } else if (g.soort === 'kwijtschelding') {
    z(`Kwijtschelden is het juridische einde${g.geheel ? '' : ' voor dit deel'}: ${geldTekst(eff.kwijt_c)} hoeft ${nNaam} niet meer te betalen. De app maakt de kwijtingsverklaring als concept; jij tekent en geeft hem zelf.`);
    if (PRIVE_POS.has(gPos)) {
      const kind = np && np.groep === 'kinderen', vrij = kind ? SCHENK_KIND_C : SCHENK_VRIJ_C;
      z(`Kwijtschelden vanuit privé is een schenking aan ${nNaam}. Vrijstelling 2026: ${geldTekst(SCHENK_VRIJ_C)} per ontvanger per jaar (eigen kind ${geldTekst(SCHENK_KIND_C)}); daarboven ${SCHENK_PCT}% bij anderen dan je kinderen.`, BRON.schenk);
      if (np && np.soort === 'persoon' && !kind && eff.kwijt_c > vrij) z(`Bij één ontvanger: ${geldTekst(eff.kwijt_c - vrij)} boven de vrijstelling, ${SCHENK_PCT}% = ${geldTekst(rond((eff.kwijt_c - vrij) * SCHENK_PCT / 100))} schenkbelasting. Verdeeld over twee kalenderjaren telt de vrijstelling twee keer.`, BRON.schenk);
      if (np && np.soort === 'groep') nz(`${nNaam} zijn meer personen; hoe de schuld tussen hen verdeeld is, staat nergens. Bij twee gelijke delen is het ${geldTekst(rond(eff.kwijt_c / 2))} per persoon${rond(eff.kwijt_c / 2) > SCHENK_VRIJ_C ? `: ${geldTekst(rond(eff.kwijt_c / 2) - SCHENK_VRIJ_C)} boven de vrijstelling per persoon` : ', binnen de vrijstelling'}.`, 'berekening HoldingLener; de verdeling is niet bekend');
      z('De vrijstelling geldt ook als de ontvanger in het buitenland woont.', BRON.buitenland);
    }
    if (BV_POS.has(gPos)) nz(`Kwijtschelden door ${gNaam} aan jou, of om jouw persoonlijke redenen aan iemand anders, is een uitdeling aan jou, belast in box 2.`);
    if (gPos === 'groenhouten') z('Groenhouten is een maatschap: kwijtschelden is een besluit van de maten.');
  } else if (g.soort === 'rente' || g.soort === 'addendum') {
    z(`Nieuwe voorwaarden vanaf ${nlDag(g.op)}; het oude schema blijft in het logboek staan.${eff.termijn_c ? ` Nieuwe termijn ${geldTekst(eff.termijn_c)}${eff.eerste ? `, eerste op ${nlDag(eff.eerste)}` : ''}${eff.laatste ? `, laatste op ${nlDag(eff.laatste)}` : ''}.` : ''}`);
    nz('Of de rente zakelijk is, wordt beoordeeld op het moment van afspreken of herzien.');
    if (L.soort === 'woninglening') nz('Voor de renteaftrek moet de rente van een lening eigen woning bij je eigen bv zakelijk zijn; de Belastingdienst geeft voorbeelden van een zakelijk percentage.', BRON.woning);
    if (g.soort === 'addendum') z('Leg het getekende addendum bij de lening (stuk); de app tekent en verstuurt niets.');
  } else if (g.soort === 'oversluiten') {
    z('Geen geldstroom: de bank verwacht hiervoor niets en het overzicht toont "oversluiting", geen aflossing.');
    for (const r of eff.rente || []) if (r.rente_c > 0) nz(`${r.naam}: opgelopen rente ${geldTekst(r.rente_c)} over ${geldTekst(r.saldo_c)}, ${r.dagen} dagen vanaf ${nlDag(r.vanaf)} (enkelvoudig, dagen/365). Is er al rente betaald of bijgeschreven, dan klopt dit bedrag niet.`, 'berekening HoldingLener');
    if (eff.nieuw) z(`Eén nieuwe lening ${eff.nieuw.naam} van ${geldTekst(eff.totaal_c)}; de oude krijgen "overgesloten" met een verwijzing. Het nieuwe contract (met de zin dat het de oude vervangt) teken je zelf.`);
    const uitRc = (eff.per || []).filter((p) => p.na_c < p.voor_c && leningen.get(p.lening) && leningen.get(p.lening).soort === 'rekening-courant');
    for (const p of uitRc) z(`${leningen.get(p.lening).naam} gaat van ${geldTekst(p.voor_c)} naar ${geldTekst(p.na_c)}: de leningen tellen daar niet meer in mee. De boekhouder telt ze nu nog bij de rekening-courant; dat moet hij ook aanpassen.`);
    if (eff.doel) {
      const p = (eff.per || []).find((y) => y.lening === eff.doel.id), T = leningen.get(eff.doel.id), gr = T && T.voorwaarden.find((v) => v.grens_c != null);
      if (p) z(`${eff.doel.naam} gaat van ${geldTekst(p.voor_c)} naar ${geldTekst(p.na_c)}.${gr ? ` Grens ${geldTekst(gr.grens_c)}: ${p.na_c > gr.grens_c ? 'daarboven, dus dit jaar rentedragend' : 'blijft eronder'}.` : ''}`, gr ? BRON.row : null);
    }
  }
  return u;
}
// Drie routes bij oninbaar (plan § 2, voorbeeld taxi-lening): afboeken, overnemen naar privé en kwijtschelden, laten staan als dubieus.
function routesOninbaar(L, partijen, leningen, d) {
  const gp = partijen.get(L.gever), np = partijen.get(L.nemer);
  if (!gp || !BV_POS.has(gp.positie)) return null;
  let s;
  try { s = saldoVoor(L, d); } catch (e) { return null; }
  const rc = Array.from(leningen.values()).find((R) => R.soort === 'rekening-courant' && LOPEND.has(R.status) && R.gever === L.gever && PRIVE_POS.has((partijen.get(R.nemer) || {}).positie));
  let rcTekst = 'er is geen rekening-courant tussen de bv en jou in het register';
  if (rc) {
    const r = leningSaldo(rc, dagPlus(d, -1)).bedrag_c, gr = rc.voorwaarden.find((v) => v.grens_c != null);
    if (r != null) rcTekst = `${rc.naam} stijgt van ${geldTekst(r)} naar ${geldTekst(r + s)}${gr ? ` (grens ${geldTekst(gr.grens_c)}: ${r + s > gr.grens_c ? 'erboven' : 'eronder'})` : ''}`;
  }
  const half = np && np.soort === 'groep' ? rond(s / 2) : null;
  return [
    { route: 'afboeken', titel: `Afboeken in ${gp.naam}`, tekst: `Snel; de vordering blijft juridisch bestaan. Het verlies (${geldTekst(s)}) is waarschijnlijk niet aftrekbaar als de lening onzakelijk was.`, zeker: false },
    { route: 'overnemen', titel: 'Overnemen naar privé en dan kwijtschelden', tekst: `${gp.naam} draagt de vordering via de rekening-courant aan jou over: ${rcTekst}. Daarna scheld je privé kwijt: een schenking (vrijstelling ${geldTekst(SCHENK_VRIJ_C)} per ontvanger per jaar)${half != null ? `; met twee ontvangers ± ${geldTekst(half)} per persoon` : ''}. Dit zijn twee stappen die je met de boekhouder vastlegt; de app rekent alleen.`, zeker: false },
    { route: 'dubieus', titel: 'Laten staan als dubieus', tekst: 'Niets afboeken, wel gemarkeerd; de bank blijft kijken.', zeker: true },
  ];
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

// ── fase 5 (wv4445): de rentewachter (plan v2 § 4; ontwerp mk-scripts/wv4445/ontwerp.md, review Codex NO-GO 2 MOET verwerkt) ──
// Twee soorten getallen. ECB-cijfers (dataset MIR, Nederland, nieuwe contracten) zijn een METING: de pod haalt ze op (server.js), deze module
// ontleedt en bewaart ze; de band volgt de markt zonder Ja. Vaste bedragen (fiscaal) en de marges van de band zijn een NORM: die staan met
// ingangsmaand, bron en jaar in rentenorm en worden alleen geldig na Davids Ja in de app (een voorstel komt van de machinekamer en wordt
// hier tegen NORM_DEF getoetst). Een norm geldt vanaf zijn ingangsmaand (review MOET 2); een bedrag van een eerder jaar is "niet zeker".
const ECB_BRON = 'https://data-api.ecb.europa.eu/service/data/MIR/';
const ECB_REEKS = {
  'A2C.F.A': 'hypotheken, rente tot 1 jaar vast', 'A2C.I.A': 'hypotheken, rente 1–5 jaar vast', 'A2C.O.A': 'hypotheken, rente 5–10 jaar vast',
  'A2C.P.A': 'hypotheken, rente meer dan 10 jaar vast', 'A2D.A.A': 'overige leningen aan huishoudens', 'A2Z.A.A': 'doorlopend krediet aan huishoudens',
  'A2A.A.2': 'bedrijfsleningen tot € 250.000', 'A2A.A.0': 'bedrijfsleningen tot € 1 mln',
};
const ECB_SLEUTELS = ['M.NL.B.A2C.F+I+O+P.R.A.2250.EUR.N', 'M.NL.B.A2D+A2Z.A.R.A.2250.EUR.N', 'M.NL.B.A2A.A.R.0+2.2240.EUR.N'];
const ECB_OUD_MND = 4;        // nieuwste maand meer dan 4 maanden oud = verouderd (normaal ± 2 maanden achter)
const ECB_MISLUKT_DAGEN = 3;  // zoveel dagen achter elkaar mislukt → één box-rij
function ecbVerzoeken(eerste) { return ECB_SLEUTELS.map((k) => `${ECB_BRON}${k}?${eerste ? 'startPeriod=2015-01' : 'lastNObservations=6'}&detail=dataonly&format=jsondata`); }
// jsondata van de ECB → [{ reeks, maand, waarde }]; alleen bekende reeksen van Nederland, maand JJJJ-MM, waarde 0–25. De rest telt als overgeslagen.
function ecbLees(j) {
  const dims = j && j.structure && j.structure.dimensions;
  const sd = dims && Array.isArray(dims.series) ? dims.series : null, od = dims && Array.isArray(dims.observation) ? dims.observation[0] : null;
  const series = j && Array.isArray(j.dataSets) && j.dataSets[0] ? j.dataSets[0].series : null;
  if (!sd || !od || !Array.isArray(od.values) || !series || typeof series !== 'object') return { rijen: [], overgeslagen: 0, leesbaar: false };
  const plek = (id) => sd.findIndex((d) => d && d.id === id);
  const iB = plek('BS_ITEM'), iM = plek('MATURITY_NOT_IRATE'), iA = plek('AMOUNT_CAT'), iR = plek('REF_AREA');
  if (iB < 0 || iM < 0 || iA < 0 || iR < 0) return { rijen: [], overgeslagen: 0, leesbaar: false };
  const rijen = [];
  let overgeslagen = 0;
  for (const [k, s] of Object.entries(series)) {
    const idx = String(k).split(':').map(Number);
    const val = (i) => { const v = sd[i] && Array.isArray(sd[i].values) ? sd[i].values[idx[i]] : null; return v && v.id; };
    const reeks = `${val(iB)}.${val(iM)}.${val(iA)}`;
    if (val(iR) !== 'NL' || !ECB_REEKS[reeks] || !s || typeof s.observations !== 'object') { overgeslagen++; continue; }
    for (const [oi, ov] of Object.entries(s.observations || {})) {
      const maand = (od.values[Number(oi)] || {}).id, w = Array.isArray(ov) ? ov[0] : null;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(maand || '')) || typeof w !== 'number' || !isFinite(w) || w < 0 || w > 25) { overgeslagen++; continue; }
      rijen.push({ reeks, maand, waarde: String(Math.round(w * 1000) / 1000) });
    }
  }
  return { rijen, overgeslagen, leesbaar: true };
}
const BRON_AB = 'https://www.belastingdienst.nl/wps/wcm/connect/fisin/fisin2026/aanmerkelijk_belang';
const BRON_WR = 'https://www.rijksoverheid.nl/onderwerpen/schulden/vraag-en-antwoord/hoogte-wettelijke-rente';
const BRON_SCHENKRENTE = 'https://www.eerstekamer.nl/behandeling/20261112/gewijzigd_voorstel_van_wet_2';
const MARGE_BRON = 'voorstel uit het plan (v2 § 4), geen wet; de boekhouder heeft het niet nagelopen';
// De normen die de wachter kent: eenheid, bereik, startwaarde (2026, gelezen 30-11-2026, plan v2 § 4) en bron. Een voorstel buiten dit kader
// wordt geweigerd (review MOET 1). eur = centen (geheel getal als tekst), pct = procent als tekst.
const NORM_DEF = {
  'vast:rc_grens': { naam: 'Rekening-courant met je bv zonder rente, als de stand het hele jaar niet hoger komt dan', eenheid: 'eur', min: 0, max: 10000000, start: [['2026-01', '1750000']], bron: BRON.row },
  'vast:excessief': { naam: 'Excessief lenen: grens voor je schulden aan je eigen bv op 31-12', eenheid: 'eur', min: 0, max: 200000000, start: [['2026-01', '50000000']], bron: BRON_AB },
  'vast:schenk_vrij': { naam: 'Schenkvrijstelling per jaar (overige personen)', eenheid: 'eur', min: 0, max: 5000000, start: [['2026-01', String(SCHENK_VRIJ_C)]], bron: BRON.schenk },
  'vast:schenk_kind': { naam: 'Schenkvrijstelling per jaar (kind)', eenheid: 'eur', min: 0, max: 10000000, start: [['2026-01', String(SCHENK_KIND_C)]], bron: BRON.schenk },
  'vast:schenk_rente': { naam: 'Renteloze lening, direct opeisbaar: rente die als schenking geldt', eenheid: 'pct', min: 0, max: 20, start: [['2026-01', '6']], bron: BRON_SCHENKRENTE },
  'vast:box3_forfait': { naam: 'Box 3: forfaitair rendement overige bezittingen (uitgeleend geld)', eenheid: 'pct', min: 0, max: 20, start: [['2026-01', '6']], bron: BRON.box3 },
  'vast:box3_tarief': { naam: 'Box 3: tarief', eenheid: 'pct', min: 0, max: 60, start: [['2026-01', '36']], bron: BRON.box3 },
  'vast:wettelijk': { naam: 'Wettelijke rente (particulier; alleen bij te laat betalen)', eenheid: 'pct', min: 0, max: 25, start: [['2026-01', '4']], bron: BRON_WR },
  'vast:wettelijk_handel': { naam: 'Wettelijke handelsrente (alleen bij te laat betalen)', eenheid: 'pct', min: 0, max: 25, start: [['2026-07', '10.4']], bron: BRON_WR },
  'marge:woning': { naam: 'Band eigenwoninglening: bankrente tot bankrente plus', eenheid: 'pct', min: 0, max: 5, start: [['2026-01', '1']], bron: MARGE_BRON },
  'marge:bv_prive': { naam: 'Band bv → privé: bovenkant = overige leningen huishoudens plus', eenheid: 'pct', min: 0, max: 5, start: [['2026-01', '1.5']], bron: MARGE_BRON },
  'marge:bv_bv': { naam: 'Band tussen bv\'s en privé → bv: bovenkant = bedrijfsleningen tot € 250.000 plus', eenheid: 'pct', min: 0, max: 5, start: [['2026-01', '2']], bron: MARGE_BRON },
};
const NORM_DOMEIN = /^https:\/\/(www\.|zoek\.|download\.)?(belastingdienst\.nl|officielebekendmakingen\.nl|rijksoverheid\.nl|wetten\.overheid\.nl|eerstekamer\.nl|tweedekamer\.nl)\/\S*$/;
const MAAND_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const SEIN_RC_VOOR_C = 250000;   // voorwaarschuwing: € 2.500 onder de rc-grens (2026: € 15.000)
const SEIN_EXC_PCT = 80, SEIN_RV_MND = 6, SEIN_BAND_MND = 3;
function maandMin(m, n) { const [y, mm] = m.split('-').map(Number); const t = y * 12 + (mm - 1) - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; }
function maandVerschil(a, b) { const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number); return (yb - ya) * 12 + (mb - ma); }
function maandEinde(m) { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); }
const MND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const maandTekst = (m) => (MAAND_RE.test(m || '') ? `${MND[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '?');
const pctTekst = (x) => (x == null || !isFinite(x) ? '?' : `${(Math.round(x * 100) / 100).toFixed(2).replace('.', ',')}%`);
const normTekst = (def, w) => (def.eenheid === 'eur' ? geldTekst(Number(w)) : pctTekst(Number(w)));
// De startrijen van de normen (alleen bij een lege tabel per soort; de databank weigert een tweede "geldig" zonder Ja)
function normStart(tijd) {
  const uit = [];
  for (const [soort, d] of Object.entries(NORM_DEF)) for (const [maand, waarde] of d.start) uit.push({ soort, maand, waarde, bron: d.bron, opgehaald_op: tijd, staat: 'geldig', door: 'plan v2' });
  return uit;
}
function normenVan(rijen) {
  const ecb = new Map(), geldig = new Map(), voorstel = [];
  for (const r of rijen || []) {
    const m = r.staat === 'meting' ? ecb : r.staat === 'geldig' ? geldig : null;
    if (m) { if (!m.has(r.soort)) m.set(r.soort, []); m.get(r.soort).push(r); } else if (r.staat === 'voorstel') voorstel.push(r);
  }
  for (const m of [ecb, geldig]) for (const l of m.values()) l.sort((a, b) => (a.maand < b.maand ? -1 : a.maand > b.maand ? 1 : 0));
  return { ecb, geldig, voorstel, alle: rijen || [] };
}
// De geldige norm voor maand m: de grootste ingangsmaand ≤ m. Een bedrag van een eerder jaar is niet zeker (voor dit jaar niet nagelezen).
function normOp(N, soort, m) {
  const def = NORM_DEF[soort];
  const l = ((N && N.geldig.get(soort)) || []).filter((r) => r.maand <= m);
  const r = l[l.length - 1];
  if (!r) { const s = def.start[0]; return { soort, waarde: Number(s[1]), maand: s[0], bron: def.bron, zeker: false, reden: 'geen geldige norm in de databank; startwaarde uit het plan' }; }
  const oud = soort.startsWith('vast:') && r.maand.slice(0, 4) < m.slice(0, 4);
  return { soort, waarde: Number(r.waarde), maand: r.maand, bron: r.bron, zeker: !oud, reden: oud ? `bedrag van ${r.maand.slice(0, 4)}; voor ${m.slice(0, 4)} nog niet nagelezen` : null };
}
function ecbOp(N, reeks, m) {   // de waarde van maand m, of de laatste ervoor
  const l = ((N && N.ecb.get('ecb:' + reeks)) || []).filter((r) => r.maand <= m);
  const r = l[l.length - 1];
  return r ? { reeks, naam: ECB_REEKS[reeks], waarde: Number(r.waarde), maand: r.maand } : null;
}
function ecbNieuwste(N, reeksen) {   // de nieuwste maand die ALLE reeksen hebben
  let m = null;
  for (const r of reeksen) { const l = (N && N.ecb.get('ecb:' + r)) || []; if (!l.length) return null; const x = l[l.length - 1].maand; if (m === null || x < m) m = x; }
  return m;
}
const ZAAK_POS = new Set(['holding', 'tolgaarde', 'praktijkhouders', 'groenhouten']);
const BAND_NAAM = { woning: 'eigenwoninglening', bv_prive: 'bv → privé', bv_bv: 'zakelijke lening (bv of maatschap)', prive_persoon: 'privé → familie of vrienden', bv_derde: 'bv → iemand buiten de kring' };
// Welke band bij welke lening (ontwerp, tabel). null + reden = geen rentetoets.
function bandSoort(soort, gp, np) {
  if (!gp || !np) return { soort: null, reden: 'partij onbekend' };
  if (['hypotheek', 'lease', 'kapitaal', 'converteerbaar', 'vordering', 'krediet'].includes(soort) || gp.soort === 'bank' || gp.soort === 'bedrijf')
    return { soort: null, reden: gp.soort === 'bank' || gp.soort === 'bedrijf' ? 'rente met een bank of bedrijf afgesproken: dat is de markt zelf' : 'geen rentetoets voor deze soort' };
  const gZ = ZAAK_POS.has(gp.positie), nZ = ZAAK_POS.has(np.positie), gP = PRIVE_POS.has(gp.positie), nP = PRIVE_POS.has(np.positie);
  if (soort === 'woninglening') return { soort: 'woning' };
  if (gZ && nP) return { soort: 'bv_prive' };
  if ((gZ || gP) && nZ) return { soort: 'bv_bv' };
  if (gP && np.soort !== 'eigen') return { soort: 'prive_persoon' };
  if (gZ && np.soort !== 'eigen') return { soort: 'bv_derde' };
  return { soort: null, reden: 'tussen jou en jullie samen: geen rentetoets' };
}
function woningReeks(rvMnd) { return rvMnd == null ? null : rvMnd <= 12 ? 'A2C.F.A' : rvMnd <= 60 ? 'A2C.I.A' : rvMnd <= 120 ? 'A2C.O.A' : 'A2C.P.A'; }
function bandReeksen(bs, rvMnd) {
  if (bs === 'woning') { const r = woningReeks(rvMnd); return r ? [r] : ['A2C.F.A', 'A2C.I.A', 'A2C.O.A', 'A2C.P.A']; }
  if (bs === 'bv_bv') return ['A2A.A.2', 'A2A.A.0'];
  return ['A2D.A.A', 'A2Z.A.A'];
}
// De band voor maand m (of: de nieuwste maand als nu). → { soort, maand, onder, boven, vergelijk, marge, zeker, niet_zeker[] } of null (geen cijfers)
function bandVoor(bs, rvMnd, N, m, o) {
  const x = o || {};
  const reeksen = bandReeksen(bs, rvMnd);
  const peil = x.nu ? ecbNieuwste(N, reeksen) : m;
  if (!peil) return null;
  const v = reeksen.map((r) => ecbOp(N, r, peil)).filter(Boolean);
  if (v.length !== reeksen.length) return null;
  const nz = [];
  const ecbMaand = v.map((y) => y.maand).sort()[0];
  if (x.nu && x.vandaag && maandVerschil(ecbMaand, x.vandaag.slice(0, 7)) > ECB_OUD_MND) nz.push(`ECB-cijfers van ${maandTekst(ecbMaand)}: nieuwere komen niet binnen`);
  if (!x.nu && maandVerschil(ecbMaand, m) > 3) nz.push(`geen ECB-cijfers van ${maandTekst(m)}; de dichtstbijzijnde eerdere is ${maandTekst(ecbMaand)}`);
  const mg = normOp(N, bs === 'woning' ? 'marge:woning' : bs === 'bv_bv' ? 'marge:bv_bv' : 'marge:bv_prive', x.nu && x.vandaag ? x.vandaag.slice(0, 7) : m);
  const w = (r) => v.find((y) => y.reeks === r).waarde;
  let onder, boven;
  if (bs === 'woning') { onder = Math.min(...v.map((y) => y.waarde)); boven = Math.max(...v.map((y) => y.waarde)) + mg.waarde; }
  else if (bs === 'bv_bv') { onder = Math.min(w('A2A.A.2'), w('A2A.A.0')); boven = w('A2A.A.2') + mg.waarde; }
  else { onder = Math.min(w('A2D.A.A'), w('A2Z.A.A')); boven = w('A2D.A.A') + mg.waarde; }
  if (bs === 'woning' && rvMnd == null) nz.push('rentevaste periode onbekend: vergeleken met alle vier de hypotheekreeksen');
  nz.push(`de marge (+ ${String(mg.waarde).replace('.', ',')} punt) is een voorstel, geen wet`);
  // afgerond op 0,1 punt naar buiten (plan: "4,5% tot ± 6,5%"): 4,50% heet niet "onder" een onderkant van 4,52%
  return { soort: bs, naam: BAND_NAAM[bs], maand: ecbMaand, onder: Math.floor(onder * 10 + 1e-9) / 10, boven: Math.ceil(boven * 10 - 1e-9) / 10,
    vergelijk: v.map((y) => ({ naam: y.naam, waarde: y.waarde, maand: y.maand })), marge: mg.waarde, zeker: false, niet_zeker: nz,
    bron: ECB_BRON + 'M.NL.B.' + reeksen[0] };
}
function oordeelVan(r, band) {
  if (r == null || !band) return null;
  return r < band.onder - 1e-9 ? 'onder' : r > band.boven + 1e-9 ? 'boven' : 'binnen';
}
const OORDEEL_TEKST = { binnen: 'binnen de band', onder: 'onder de band', boven: 'boven de band', vrij: 'geen rente nodig' };
function rvMndVan(v) {   // rentevaste periode in maanden; anders de looptijd; anders onbekend
  if (!v) return null;
  if (isoGoed(v.rentevast_tot || '') && isoGoed(v.vanaf || '')) return Math.max(1, maandVerschil(v.vanaf.slice(0, 7), v.rentevast_tot.slice(0, 7)));
  if (isoGoed(v.einde || '') && isoGoed(v.vanaf || '')) return Math.max(1, maandVerschil(v.vanaf.slice(0, 7), v.einde.slice(0, 7)));
  if (v.termijnen) return v.termijnen * (v.periode_mnd || 1);
  return null;
}
function isVast(L, v, dag) {   // vaste rente (geldt bij het afspreken) of variabel / direct opeisbaar (band van nu)
  return ['annuitair', 'lineair', 'aflossingsvrij', 'ineens'].includes(v.vorm) && !['rekening-courant', 'kortlopend'].includes(L.soort) && !(isoGoed(v.rentevast_tot || '') && v.rentevast_tot < dag);
}
// De rente van één lening naast de band. momenten: Map(lening|vanaf → bewaarde band van het moment van afspreken).
function renteVan(L, partijen, N, dag, momenten) {
  const gp = partijen.get(L.gever), np = partijen.get(L.nemer);
  if (L.valuta !== 'EUR') return { band: null, oordeel: null, tekst: 'alleen voor leningen in euro' };
  const b = bandSoort(L.soort, gp, np);
  if (!b.soort) return { band: null, oordeel: null, tekst: b.reden };
  if (L.in_lening) return { band: null, oordeel: null, tekst: 'zit in een rekening-courant: de rente daarvan telt' };
  const d0 = delenVan(L, dag)[0];
  const v = d0 ? d0.v : L.voorwaarden[0];
  if (!v) return { band: null, oordeel: null, tekst: 'geen voorwaarden' };
  const r = v.rente == null || v.rente === '' ? null : renteGetal(v.rente);
  const rv = b.soort === 'woning' ? rvMndVan(v) : null;
  const nu = bandVoor(b.soort, rv, N, null, { nu: true, vandaag: dag });
  const u = { soort: b.soort, naam: BAND_NAAM[b.soort], rente: r, band: nu, oordeel: null, vast: false, toen: null, tekst: null, ijkpunten: [] };
  if (L.soort === 'rekening-courant' && b.soort === 'bv_prive' && (r === null || r === 0)) {
    const g = normOp(N, 'vast:rc_grens', dag.slice(0, 7)), h = hoogsteStand(L, dag.slice(0, 4), dag);
    if (!h || h.bedrag_c <= g.waarde) {
      u.oordeel = 'vrij';
      u.tekst = `Geen rente nodig zolang de stand het hele jaar niet boven ${geldTekst(g.waarde)} komt (Besluit ROW)${h ? `; hoogste stand ${dag.slice(0, 4)}: ${geldTekst(h.bedrag_c)}` : ''}.${g.zeker ? '' : ` Niet zeker: ${g.reden}.`}`;
      return u;
    }
  }
  if (r === null) { u.tekst = 'rente onbekend: niet te beoordelen'; return u; }
  u.vast = isVast(L, v, dag);
  if (u.vast && isoGoed(v.vanaf || '')) {
    const m = v.vanaf.slice(0, 7), k = `${L.id}|${v.vanaf}|${String(r)}`;
    const bewaard = momenten && momenten.get(k);
    const band = bewaard || bandVoor(b.soort, rv, N, m, {});
    u.toen = band ? { maand: m, band, oordeel: oordeelVan(r, band), bewaard: !!bewaard } : { maand: m, band: null, oordeel: null, bewaard: false };
  }
  u.oordeel = u.vast && u.toen && u.toen.band ? u.toen.oordeel : oordeelVan(r, nu);
  if (!nu && !(u.toen && u.toen.band)) u.tekst = 'nog geen ECB-cijfers: niet te beoordelen';
  return u;
}
// Eigen ijkpunten: wat een derde (bedrijf) deze nemer werkelijk rekent (Riveter 8%)
function ijkpuntenVoor(nemerId, leningen, partijen, dag) {
  const uit = [];
  for (const y of leningen.values()) {
    const g = partijen.get(y.gever);
    if (y.nemer !== nemerId || !LOPEND.has(y.status) || !g || g.soort !== 'bedrijf') continue;
    const v = (delenVan(y, dag)[0] || {}).v;
    const r = v && v.rente != null ? renteGetal(v.rente) : null;
    if (r != null) uit.push({ naam: y.naam, rente: r });
  }
  return uit;
}
function renteVoorInvoer(inv, gp, np, N, dag) {   // de band naast het rentevak (nieuwe lening)
  const b = bandSoort(inv.soort, gp, np);
  if (!b.soort) return { soort: null, band: null, oordeel: null, tekst: b.reden };
  const v = nieuwVoorwaarden(inv);
  const rv = b.soort === 'woning' ? rvMndVan(v) : null;
  const nu = bandVoor(b.soort, rv, N, null, { nu: true, vandaag: dag });
  const r = inv.rente == null || inv.rente === '' ? null : Number(inv.rente);
  const u = { soort: b.soort, naam: BAND_NAAM[b.soort], rente: r, band: nu, oordeel: oordeelVan(r, nu), tekst: nu ? null : 'nog geen ECB-cijfers: niet te beoordelen' };
  if (inv.soort === 'rekening-courant' && b.soort === 'bv_prive' && (r === null || r === 0)) {
    const g = normOp(N, 'vast:rc_grens', dag.slice(0, 7));
    Object.assign(u, { oordeel: 'vrij', tekst: `Geen rente nodig zolang de stand het hele jaar niet boven ${geldTekst(g.waarde)} komt (Besluit ROW).` });
  }
  if (b.soort === 'prive_persoon' && r === 0) u.tekst = 'Renteloos aan familie of vrienden mag; wat het betekent voor schenking en box 3 staat hieronder.';
  return u;
}
// De seinen (ontwerp § Seinen). Alleen leningen binnen de kring (beide kanten eigen), bevestigd en lopend. → [{ sleutel, lening, tekst }]
function renteSeinen(partijen, leningen, N, dag) {
  const uit = [], m0 = dag.slice(0, 7), jaar = dag.slice(0, 4);
  const eigen = (id) => { const p = partijen.get(id); return !!(p && p.soort === 'eigen'); };
  let schuld = 0, onbekend = 0;
  for (const L of leningen.values()) {
    if (!LOPEND.has(L.status) || L.valuta !== 'EUR') continue;
    const gp = partijen.get(L.gever), np = partijen.get(L.nemer);
    if (gp && np && BV_POS.has(gp.positie) && PRIVE_POS.has(np.positie) && !L.in_lening) {
      const s = leningSaldo(L, dag).bedrag_c;
      if (s == null) onbekend++; else if (s > 0) schuld += s;
    }
    if (!eigen(L.gever) || !eigen(L.nemer)) continue;
    const delen = delenVan(L, dag);
    if (L.soort !== 'hypotheek') for (const d of delen) {
      const rv = d.v.rentevast_tot;
      if (isoGoed(rv || '') && rv > dag && rv <= maandPlus(dag, SEIN_RV_MND))
        uit.push({ sleutel: `rentevast:${L.id}:${rv}`, lening: L.id, tekst: `${L.naam}: de rentevaste periode loopt af op ${nlDag(rv)}; spreek een nieuwe rente af (Rente herzien).` });
    }
    const b = bandSoort(L.soort, gp, np);
    const v = (delen[0] || {}).v;
    const rv = b.soort === 'woning' && v ? rvMndVan(v) : null;
    if (b.soort && v && !L.in_lening && !isVast(L, v, dag)) {
      const reeksen = bandReeksen(b.soort, rv);
      const M = ecbNieuwste(N, reeksen);
      if (M) {
        const kanten = [];
        for (let i = 0; i < SEIN_BAND_MND; i++) {
          const m = maandMin(M, i), eind = maandEinde(m);
          if (!L.voorwaarden.some((y) => y.vanaf <= eind)) break;
          const vm = (delenVan(L, eind)[0] || {}).v;
          const r = vm && vm.rente != null && vm.rente !== '' ? renteGetal(vm.rente) : null;
          if (r === null) break;
          if (L.soort === 'rekening-courant' && b.soort === 'bv_prive' && r === 0) {
            const h = hoogsteStand(L, eind.slice(0, 4), eind), g = normOp(N, 'vast:rc_grens', m);
            if (!h || h.bedrag_c <= g.waarde) break;
          }
          const o = oordeelVan(r, bandVoor(b.soort, rv, N, m, {}));
          if (o !== 'onder' && o !== 'boven') break;
          kanten.push({ o, r });
        }
        if (kanten.length === SEIN_BAND_MND && kanten.every((k) => k.o === kanten[0].o)) {
          const band = bandVoor(b.soort, rv, N, M, {});
          uit.push({ sleutel: `band:${L.id}:${kanten[0].r}:${kanten[0].o}`, lening: L.id,
            tekst: `${L.naam}: ${pctTekst(kanten[0].r)} ligt al ${SEIN_BAND_MND} maanden ${kanten[0].o === 'onder' ? 'onder' : 'boven'} de zakelijke band (${maandTekst(M)}: ${pctTekst(band.onder)} – ${pctTekst(band.boven)}).` });
        }
      }
    }
    if (L.soort === 'rekening-courant' && b.soort === 'bv_prive') {
      const g = normOp(N, 'vast:rc_grens', m0), h = hoogsteStand(L, jaar, dag);
      if (h && h.bedrag_c > g.waarde - SEIN_RC_VOOR_C)
        uit.push({ sleutel: `rc:${L.id}:${jaar}`, lening: L.id, tekst: h.bedrag_c > g.waarde
          ? `${L.naam} kwam in ${jaar} boven ${geldTekst(g.waarde)} (${geldTekst(h.bedrag_c)} op ${nlDag(h.op)}): over ${jaar} is rente verschuldigd.`
          : `${L.naam} stond in ${jaar} op ${geldTekst(h.bedrag_c)} (${nlDag(h.op)}): nog ${geldTekst(g.waarde - h.bedrag_c)} tot de grens van ${geldTekst(g.waarde)} waarboven het hele jaar rente nodig is.` });
    }
  }
  const ge = normOp(N, 'vast:excessief', m0);
  if (schuld > ge.waarde * SEIN_EXC_PCT / 100) {
    const dec = dag.slice(5, 7) === '12';
    uit.push({ sleutel: `excessief${dec ? '-dec' : ''}:${jaar}`, lening: null,
      tekst: `Je schulden aan je eigen bv's staan op ${geldTekst(schuld)}${onbekend ? ` (plus ${onbekend} met onbekend saldo)` : ''}: meer dan ${SEIN_EXC_PCT}% van de grens van ${geldTekst(ge.waarde)} op 31-12 (excessief lenen).`
        + (dec ? (schuld > ge.waarde ? ` Vóór 31-12 af te lossen om onder de grens te blijven: ${geldTekst(schuld - ge.waarde)}.` : ' Je zit er nu nog onder.') : '') });
  }
  for (const r of (N && N.voorstel) || []) {
    const def = NORM_DEF[r.soort];
    if (def) uit.push({ sleutel: `norm:${r.id}`, lening: null, tekst: `Voorstel: ${def.naam.toLowerCase()} ${normTekst(def, r.waarde)} vanaf ${maandTekst(r.maand)} (bron: ${r.bron}). Klopt dit? Ja of Nee in de app.` });
  }
  return uit;
}
function renteKaart(nieuw) {
  if (!nieuw.length) return null;
  const alleenNorm = nieuw.every((x) => x.sleutel.startsWith('norm:'));
  const waarom = (nieuw.map((x) => x.tekst).join(' ') + ' De app wijzigt zelf geen rente en geen norm.').slice(0, 400);
  return {
    sleutel: 'holdinglener-rente-' + fnv(nieuw.map((x) => x.sleutel).sort().join('|')).slice(0, 12),
    soort: 'doen', waar: 'overal', duur_min: 5,
    titel: alleenNorm ? 'HoldingLener — nieuw bedrag voor een rentenorm: klopt het?' : 'HoldingLener — rente: iets om naar te kijken',
    waarom,
    stappen: alleenNorm
      ? ['Open Apps › HoldingLener en kijk bij Rentenormen: daar staan het oude en het nieuwe bedrag, de bron en het stuk tekst eruit.', 'Klopt het? Tik op Ja; dan geldt het vanaf de genoemde maand. Klopt het niet? Tik op Nee.']
      : ['Open Apps › HoldingLener en tik op de lening; bij Rente zie je de zakelijke band met bron en maand.', 'Wil je iets aanpassen, gebruik dan Rente herzien bij de lening. Doe je niets, dan blijft alles zoals het is.',
        'Deze kaart gaat vanzelf dicht als het punt niet meer speelt.'],
    herkomst: { module: 'holdinglener', werk: true, doel: { scherm: 'holdinglener' } },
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
      // wv4445: de startnormen (plan v2 § 4, 2026) alleen voor een soort die nog niets heeft; de databank weigert een tweede "geldig" zonder Ja
      const heeft = db.prepare('SELECT 1 FROM rentenorm WHERE soort = ? LIMIT 1');
      const insN = db.prepare('INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const tijd0 = nu().toISOString();
      for (const r of normStart(tijd0)) if (!heeft.get(r.soort)) insN.run(r.soort, r.maand, r.waarde, r.bron, '2026-11-30', r.staat, r.door);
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
  // wv4443: een bestaande databank (schema 3) krijgt de nieuwe tabellen pas bij een schrijvende opening; een route die alleen leest (het
  // formulier rekent mee) zag dan "no such table" (gemeten op een kopie van het echte register). Eén keer per proces schrijvend openen.
  let schemaBij = false;
  function zorgSchema() {
    if (schemaBij) return;
    const db = open(true);
    const v = db ? Number((db.prepare("SELECT waarde FROM meta WHERE sleutel = 'schema'").get() || {}).waarde) : 0;
    if (db) db.close();
    if (v < SCHEMA_VERSIE) metDb(() => null, true);
    schemaBij = true;
  }
  function bijwerken() {
    zorgSchema();
    let t;
    try { t = fs.readFileSync(startPad, 'utf8'); } catch (e) { return { gelezen: false, reden: 'geen startvulling' }; }
    const vinger = fnv(t);
    const nuVinger = metDb((db) => (db ? ((db.prepare("SELECT waarde FROM meta WHERE sleutel = 'start'").get() || {}).waarde || null) : null), false);
    if (nuVinger === vinger) return { gelezen: false, reden: 'ongewijzigd' };
    let j;
    try { j = JSON.parse(t); } catch (e) { throw new Fout(500, 'startvulling is geen geldige json'); }
    return Object.assign({ gelezen: true }, vul(j, vinger));
  }
  function laad(concepten) { return metDb((db) => (db ? laadIn(db, concepten) : { partijen: new Map(), leningen: new Map(), logboek: [], gebeurtenissen: [], nieuw: [] }), false); }
  // wv4443: concepten = ook de nieuwe leningen die nog niet getekend zijn (concept, ter tekening, ingetrokken); anders alleen getekende
  function laadIn(db, concepten) {
    {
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
      const nieuw = nieuwLees(db);
      // review Codex MOET 1: de nieuwe partijen uit álle rijen (ook concept/ingetrokken), zodat een getekende lening nooit wegvalt
      for (const r of nieuw) for (const k of ['gever', 'nemer']) {
        const id = r.invoer[k], np = r.invoer.nieuwe_partij && r.invoer.nieuwe_partij[k];
        if (np && /^np-[0-9a-f]{10}$/.test(id || '') && !partijen.has(id)) partijen.set(id, { id, naam: String(np.naam).slice(0, 200), soort: np.soort === 'bedrijf' ? 'bedrijf' : 'persoon',
          positie: null, groep: null, kvk: np.kvk || null, toelichting: np.bron ? `uit ${np.bron} (nieuwe lening ${r.nummer})` : null, volgorde: 900, rekeningen: [], bank_tekst: [], bankgroep: null, nieuw: true });
      }
      for (const r of nieuw) {
        // wv4448: een contract bij een bestaande lening wordt nooit een tweede lening; getekend = die lening is getekend, met het kenmerk
        if (r.invoer.bij) {
          const B = leningen.get(r.invoer.bij);
          if (!B) continue;
          (B.contracten = B.contracten || []).push({ id: r.id, nummer: r.nummer, staat: r.staat, kenmerk: r.kenmerk, taal: r.invoer.taal || 'nl' });
          if (r.staat === 'getekend') {
            B.teken = 'getekend';
            if (!B.kenmerk) B.kenmerk = r.kenmerk;
            if (r.stuk) B.stukken.push({ naam: r.stuk.split('/').pop(), pad: r.stuk, datum: String(r.staat_op || '').slice(0, 10) || null, getekend: 1 });
          }
          continue;
        }
        if (r.staat !== 'getekend' && !concepten) continue;
        const L = nieuwLeningUit(r, partijen);
        if (L) leningen.set(L.id, L);
      }
      return { partijen, leningen, logboek, gebeurtenissen: gebLees(db), nieuw };
    }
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
    const sleutel = dag + '|' + fnv(JSON.stringify(Array.from(leningen.values()).map((L) => [L.id, L.status, L.gezet, L.standen.length, L.voorwaarden.length, (L.deltas || []).map((x) => x.op + x.c)])));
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
      for (const m of x.rc.mutaties) L.standen.push({ deel: '', op: m.op, bedrag_c: m.stand_c, soort: 'bank', bron: `afgeleid uit de bank: stand ${nlDag(x.rc.vanaf.op)} plus de overboekingen daarna`, zeker: 0, basis_op: x.rc.vanaf.op });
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
    const w = wereld(false);
    const { partijen, leningen } = w;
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
    // wv4442: open proeven (tellen nergens mee) en gebeurtenissen die niet (meer) passen (nooit stil)
    const naam = (id) => ((leningen.get(id) || {}).naam || id);
    const proef = w.gebeurtenissen.filter((g) => g.staat === 'proef').map((g) => ({ id: g.id, soort: g.soort, naam: GEB_NAAM[g.soort], op: g.op, lening: { id: g.lening, naam: naam(g.lening) },
      tekst: samenvatting(g, w), betrokken: betrokken(g, w.gebeurtenissen) }));
    const fouten = w.toepassing.fouten.map((f) => ({ id: f.id, soort: f.soort, naam: GEB_NAAM[f.soort], lening: { id: f.lening, naam: naam(f.lening) }, tekst: f.tekst }));
    // wv4443: nieuwe leningen die nog niet getekend zijn (tellen nergens mee) en getekende zonder vervaldata in Calendar
    const nw = laad(true);
    const voorbereiding = (nw.nieuw || []).filter((r) => r.staat === 'concept' || r.staat === 'ter_tekening').map((r) => Object.assign(nieuwSamen(r, nw),
      { posities: positiesVan([r.invoer.gever, r.invoer.nemer], nw.partijen) }));
    return { ok: true, vandaag: dag, posities, eigen, aantal: leningen.size, startvulling: bij.gelezen ? 'net ingelezen' : 'bijgewerkt',
      hypotheek_bank: bank && bank.ok ? { op: bank.op, delen: bank.delen } : null, leeg: leningen.size === 0, bank: bankBlok(kop, partijen, leningen), proef, fouten,
      in_voorbereiding: voorbereiding, nieuw_kan: !!contractMaker, rapporten: rapportSoorten(), rente: (() => { try { return renteOverzicht(metDb((db) => normenLees(db), false), dag); } catch (e) { return null; } })() };
  }
  function leningDetail(id) {
    bijwerken();
    const echt = wereld(false);
    // wv4442: een open proef op deze lening (of een lening die alleen in een proef bestaat): de wereld met proef ernaast
    const raakt = echt.gebeurtenissen.filter((g) => g.staat === 'proef' && betrokken(g, echt.gebeurtenissen).includes(id));
    const alleenProef = !echt.leningen.has(id);
    const pw = raakt.length || alleenProef ? wereld(true) : null;
    const W = alleenProef ? pw : echt;
    if (!W || !W.leningen.has(id)) throw new Fout(404, 'deze lening staat niet in het register');
    const { partijen, leningen } = W;
    metBankstand(leningen);
    const L = leningen.get(id);
    const dag = vandaagVan();
    let proef = null;
    if (pw && !alleenProef) {
      const peil = raakt.map((g) => g.op).concat([dag]).sort().pop();
      const P = pw.leningen.get(id), mz = leningSaldo(L, peil), mp = P ? leningSaldo(P, peil) : null;
      proef = { gebeurtenissen: raakt.map((g) => g.id), op: peil, zonder_c: mz.bedrag_c, met_c: mp ? mp.bedrag_c : null, status: P ? P.status : null,
        volgende: P ? eerstvolgende(P, peil) : null, afgeboekt_c: P ? P.afgeboekt_c || 0 : 0, overgesloten_naar: P ? P.overgesloten_naar : null };
    }
    let kop = null;
    if (!alleenProef) { try { kop = koppeling(partijen, leningen, dag); } catch (e) { kop = null; } }
    rcStanden(kop, leningen);
    if (proef && proef.zonder_c != null && proef.met_c != null) { const nuS = leningSaldo(L, proef.op).bedrag_c; if (nuS != null) proef.met_c = nuS + (proef.met_c - proef.zonder_c); proef.zonder_c = nuS != null ? nuS : proef.zonder_c; }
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
      // wv4442: levenscyclus
      leven: levenVan(L, W, echt, pw, alleenProef, proef, dag, sal),
      // wv4443: een nieuwe lening uit de app: nummer, kenmerk, tekenstatus, wat er voor het contract nog ontbreekt, Calendar
      nieuw: L.nieuw ? nieuwVoorScherm(L, W, dag) : null,
      // wv4448: contract bij deze (bestaande) lening: kan het, en wat er al in voorbereiding of getekend is
      contract: L.nieuw ? null : { kan: bijKan(L, partijen) === true, reden: bijKan(L, partijen) === true ? null : bijKan(L, partijen), lopend: (L.contracten || []).filter((c) => c.staat !== 'ingetrokken'),
        voorstel: bijKan(L, partijen) === true ? bijVoorstel(L, partijen) : null,
        details: (L.contracten || []).filter((c) => c.staat !== 'ingetrokken').map((c) => { const r = (laad(true).nieuw || []).find((y) => y.id === c.id); return r ? contractScherm(r, W, dag) : null; }).filter(Boolean) },
      wat_als: watAlsKan(L, partijen),
      // wv4445: de rente naast de zakelijke band (nu, en bij een vaste rente ook het moment van afspreken)
      rente: renteBlok(L, partijen, leningen, dag),
    };
  }
  function renteBlok(L, partijen, leningen, dag) {
    try {
      const { N, momenten } = metDb((db) => ({ N: normenLees(db), momenten: momentenLees(db) }), false);
      const u = renteVan(L, partijen, N, dag, momenten);
      if (u.soort === 'bv_bv') u.ijkpunten = ijkpuntenVoor(L.nemer, leningen, partijen, dag);
      return u;
    } catch (e) { return { band: null, oordeel: null, tekst: 'de rentewachter kon dit nu niet berekenen' }; }   // het scherm van de lening blijft werken
  }
  function nieuwVoorScherm(L, W, dag) {
    const r = (W.nieuw || []).find((y) => y.id === L.nieuw.id) || (laad(true).nieuw || []).find((y) => y.id === L.nieuw.id);
    if (!r) return null;
    return contractScherm(r, W, dag);
  }
  // wv4448: ook de rekening-courant heeft nu een contract (rcContract)
  function contractScherm(r, W, dag) {
    const c = contractMaker ? contractMaker.contract(contractInvoer(r, r.invoer, schemaVan(r.invoer), dag)) : null;
    return Object.assign(nieuwSamen(r, W), { ontbreekt: c ? c.ontbreekt : [], contract_kan: !!(c && !c.ontbreekt.length), rc: r.invoer.vorm === 'rekening-courant',
      gegevens: r.invoer.gegevens, toestemming: r.invoer.toestemming || null });
  }
  function levenVan(L, W, echt, pw, alleenProef, proef, dag, sal) {
    const { partijen, leningen } = W;
    const naam = (lid) => ((leningen.get(lid) || (pw && pw.leningen.get(lid)) || {}).naam || lid);
    const alle = W.gebeurtenissen;
    const fouten = (echt.toepassing.fouten || []).concat(pw ? pw.toepassing.fouten.filter((f) => f.staat === 'proef') : []);
    const mijn = alle.filter((g) => betrokken(g, alle).includes(L.id)).sort((a, b) => b.id - a.id).map((g) => gebVoorScherm(g, alle, fouten, naam));
    const logboek = metDb((db) => (db ? db.prepare('SELECT op, soort, tekst, wie FROM logboek WHERE lening = ? ORDER BY id DESC LIMIT 100').all(L.id) : []), false);
    let acties = alleenProef ? null : actiesVan(L, partijen);
    if (acties && L.proef_open) for (const k of Object.keys(acties)) acties[k] = 'er staat een proef open op deze lening; bevestig of draai die eerst terug';
    const kanKiezen = (y) => y.id !== L.id && LOPEND.has(y.status) && !y.proef_open && y.gever === L.gever && actiesVan(y, partijen).oversluiten === true;
    const hh = huishouden(partijen.get(L.nemer));
    const oversluitMet = acties && acties.oversluiten === true ? Array.from(leningen.values()).filter((y) => kanKiezen(y) && y.soort !== 'rekening-courant' && huishouden(partijen.get(y.nemer)) === hh)
      .map((y) => ({ id: y.id, naam: y.naam, saldo_c: leningSaldo(y, dag).bedrag_c, zelfde_nemer: y.nemer === L.nemer, in_lening: y.in_lening || null, rente: (delenVan(y, dag)[0] || { v: {} }).v.rente || null })) : [];
    const rcDoelen = acties && acties.oversluiten === true ? Array.from(leningen.values()).filter((y) => kanKiezen(y) && y.soort === 'rekening-courant' && huishouden(partijen.get(y.nemer)) === hh)
      .map((y) => ({ id: y.id, naam: y.naam, saldo_c: leningSaldo(y, dag).bedrag_c })) : [];
    const hoofd = (delenVan(L, dag)[0] || { v: {} }).v;
    return { alleen_proef: alleenProef, proef, gebeurtenissen: mijn, logboek, acties, oversluit_met: oversluitMet, rc_doelen: rcDoelen,
      routes: acties && acties.oninbaar === true ? routesOninbaar(L, partijen, leningen, dagPlus(dag, 1)) : null,
      afgeboekt_c: L.afgeboekt_c || 0, juridisch_c: sal.bedrag_c != null ? sal.bedrag_c + (L.afgeboekt_c || 0) : null, dubieus: L.dubieus || null,
      overgesloten_naar: L.overgesloten_naar || null, ontstaan_uit: L.ontstaan_uit || null, rente_nu: hoofd.rente != null ? String(hoofd.rente) : null, vorm_nu: hoofd.vorm || null,
      vault: !!vaultPad(), bank_kan: !bankTeltAl(L, leningen), in_rc: L.in_lening ? { id: L.in_lening, naam: naam(L.in_lening) } : null };
  }
  // ── fase 3 (wv4442): gebeurtenissen lezen, de wereld met en zonder proef, en de handelingen ──
  function heeftTabel(db, t) { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t); }
  function gebLees(db) {
    if (!heeftTabel(db, 'gebeurtenis')) return [];
    const js = (x, d) => { try { return JSON.parse(x); } catch (e) { return d; } };
    return db.prepare('SELECT * FROM gebeurtenis ORDER BY id').all().map((g) => Object.assign({}, g, { gegevens: js(g.gegevens || '{}', {}), betekenis: js(g.betekenis || '[]', []) }));
  }
  function betrokken(g, alle) {
    if (g.soort === 'herstel') { const r = alle.find((y) => y.id === Number((g.gegevens || {}).verwijst)); return r ? betrokken(r, alle) : [g.lening]; }
    const x = g.gegevens || {};
    return Array.from(new Set([g.lening].concat(Array.isArray(x.oud) ? x.oud.map(String) : [], x.doel ? [String(x.doel)] : [], x.nieuw_id ? [String(x.nieuw_id)] : []).filter(Boolean)));
  }
  function wereldVan(w, proef) {
    const t = pasToe(w.leningen, w.partijen, w.gebeurtenissen, { proef });
    for (const g of w.gebeurtenissen) if (g.staat === 'proef') for (const id of betrokken(g, w.gebeurtenissen)) { const L = w.leningen.get(id); if (L && !L.proef_open) L.proef_open = { id: g.id, soort: g.soort }; }
    return Object.assign(w, { toepassing: t });
  }
  function wereld(proef) { return wereldVan(laad(proef), proef); }
  const vaultPad = () => (o.vault ? path.resolve(String(o.vault)) : null);
  function stukPad(x) {
    const p = String(x || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!p) return null;
    if (p.length > 300 || /[\0\r\n]/.test(p) || p.split('/').some((s) => s === '..' || s === '.' || s === '')) throw new Fout(400, 'het stuk: geef het pad in de vault, bijvoorbeeld 10_Zakelijk/Holding/contract.pdf');
    const v = vaultPad();
    if (v) {
      let echt, basis;
      try { basis = fs.realpathSync(v); echt = fs.realpathSync(path.join(v, p)); } catch (e) { throw new Fout(400, 'dat stuk staat niet in de vault'); }
      if (!echt.startsWith(basis + path.sep) || !fs.statSync(echt).isFile()) throw new Fout(400, 'dat stuk staat niet in de vault');
    }
    return p;
  }
  function invoer(x, dag) {
    const soort = String(x.soort || '');
    if (!GEB_SOORTEN.has(soort)) throw new Fout(400, 'onbekende handeling');
    const op = String(x.op || dag);
    if (!isoGoed(op) || op < '2015-01-01' || op > maandPlus(dag, 12)) throw new Fout(400, 'kies een datum (hooguit een jaar vooruit)');
    const reden = String(x.reden || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    const geheel = !!x.geheel && (soort === 'oninbaar' || soort === 'kwijtschelding');
    const geld = (v) => (v === undefined || v === null || v === '' ? null : centen(String(v).trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')));
    let bedrag_c = null;
    if (soort === 'aflossing' || ((soort === 'oninbaar' || soort === 'kwijtschelding') && !geheel)) {
      bedrag_c = geld(x.bedrag);
      if (!(bedrag_c > 0)) throw new Fout(400, 'zet een bedrag (meer dan nul), of kies geheel');
    }
    const datum = (v, wat) => { if (v == null || v === '') return null; if (!isoGoed(String(v))) throw new Fout(400, `${wat}: ongeldige datum`); return String(v); };
    const geg = {};
    let lening = String(x.lening || '');
    if (soort === 'aflossing') geg.bank = !!x.bank;
    if (soort === 'rente') { const r = renteGetal(x.rente); if (r === null) throw new Fout(400, 'zet de nieuwe rente (bijvoorbeeld 4,5)'); geg.rente = String(r); }
    if (soort === 'addendum') {
      if (x.rente != null && x.rente !== '') { const r = renteGetal(x.rente); if (r === null) throw new Fout(400, 'rente: ongeldig'); geg.rente = String(r); }
      if (x.vorm) { if (!['annuitair', 'lineair', 'aflossingsvrij', 'ineens', 'geen'].includes(String(x.vorm))) throw new Fout(400, 'vorm: onbekend'); geg.vorm = String(x.vorm); }
      if (x.termijnen != null && x.termijnen !== '') { const n = Number(x.termijnen); if (!Number.isInteger(n) || n < 1 || n > 600) throw new Fout(400, 'termijnen: 1 tot 600'); geg.termijnen = n; }
      const e = datum(x.einde, 'einde'); if (e) geg.einde = e;
      const f = datum(x.eerste, 'eerste termijn'); if (f) geg.eerste = f;
      const rv = datum(x.rentevast_tot, 'rentevast tot'); if (rv) geg.rentevast_tot = rv;
      for (const [k, kk] of [['aflossing', 'aflossing_c'], ['grens', 'grens_c'], ['maximum', 'maximum_c']]) if (x[k] != null && x[k] !== '') { const c = geld(x[k]); if (c === null || c < 0) throw new Fout(400, `${k}: ongeldig bedrag`); geg[kk] = c; }
    }
    if (soort === 'oversluiten') {
      const oud = (Array.isArray(x.oud) ? x.oud : []).map(String).filter((y) => /^[a-z0-9-]{1,60}$/.test(y)).slice(0, 6);
      if (!oud.length) throw new Fout(400, 'kies de leningen');
      geg.oud = oud; lening = oud[0];
      geg.uitkomst = x.uitkomst === 'rc' ? 'rc' : 'nieuw';
      if (geg.uitkomst === 'rc') geg.doel = String(x.doel || '');
      geg.rente_mee = !!x.rente_mee;
      if (geg.rente_mee) { const r = renteGetal(x.rente_pct); if (r === null) throw new Fout(400, 'zet de rente voor de opgelopen rente'); geg.rente_pct = String(r); }
      if (geg.uitkomst === 'nieuw') {
        const v = x.voorwaarden && typeof x.voorwaarden === 'object' ? x.voorwaarden : {};
        const vorm = ['annuitair', 'lineair', 'ineens', 'geen'].includes(String(v.vorm)) ? String(v.vorm) : 'geen';
        const w = { vorm };
        if (v.rente != null && v.rente !== '') { const r = renteGetal(v.rente); if (r === null) throw new Fout(400, 'rente nieuwe lening: ongeldig'); w.rente = String(r); }
        if (v.termijnen != null && v.termijnen !== '') { const n = Number(v.termijnen); if (!Number.isInteger(n) || n < 1 || n > 600) throw new Fout(400, 'termijnen: 1 tot 600'); w.termijnen = n; }
        const e = datum(v.einde, 'einde'); if (e) w.einde = e;
        const f = datum(v.eerste, 'eerste termijn'); if (f) w.eerste = f;
        if (v.aflossing != null && v.aflossing !== '') { const c = geld(v.aflossing); if (!(c > 0)) throw new Fout(400, 'aflossing: ongeldig bedrag'); w.aflossing_c = c; }
        if ((vorm === 'annuitair' || vorm === 'lineair') && w.rente == null) throw new Fout(400, 'zet de rente van de nieuwe lening (0 mag)');
        geg.voorwaarden = w;
        geg.naam = String(x.naam || '').replace(/\s+/g, ' ').trim().slice(0, 120) || `Lening ${op.slice(0, 4)} (oversluiting)`;
      }
    }
    if (soort === 'herstel') { const v = Number(x.verwijst); if (!Number.isInteger(v) || v <= 0) throw new Fout(400, 'welke gebeurtenis herstel je?'); geg.verwijst = v; }
    if (!/^[a-z0-9-]{1,60}$/.test(lening)) throw new Fout(400, 'welke lening?');
    return { soort, op, lening, reden, stuk: x.stuk ? stukPad(x.stuk) : null, geheel: geheel ? 1 : 0, bedrag_c, gegevens: geg };
  }
  // Toets een nieuwe gebeurtenis op de bevestigde wereld (plus de open proeven, die geen tweede proef op dezelfde lening toestaan) en reken
  // het effect uit. Met bank: de rekening-courant rekent met de stand uit de bank (zelfde als het scherm). Schrijft niets.
  function toets(db, inv, tijd) {
    const w = laadIn(db);
    const open = w.gebeurtenissen.filter((g) => g.staat === 'proef');
    if (inv.soort === 'herstel') {
      const r = w.gebeurtenissen.find((g) => g.id === inv.gegevens.verwijst);
      if (!r || r.staat !== 'bevestigd' || r.soort === 'herstel') throw new Fout(400, 'alleen een bevestigde gebeurtenis kun je herstellen');
      if (w.gebeurtenissen.some((g) => g.soort === 'herstel' && g.staat !== 'teruggedraaid' && Number(g.gegevens.verwijst) === r.id)) throw new Fout(400, 'die staat al op herstel');
      const nid = r.gegevens && r.gegevens.nieuw_id;
      if (nid && w.gebeurtenissen.some((g) => g.staat !== 'teruggedraaid' && g.id !== r.id && g.soort !== 'herstel' && betrokken(g, w.gebeurtenissen).includes(nid))) throw new Fout(400, 'op de nieuwe lening staan al andere gebeurtenissen; herstel die eerst');
      inv.lening = r.lening;
    }
    if (inv.soort === 'oversluiten' && inv.gegevens.uitkomst === 'nieuw') inv.gegevens.nieuw_id = 'ov-' + (((db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'gebeurtenis'").get() || {}).seq || 0) + 1);
    const kand = Object.assign({ id: 2e9, staat: 'bevestigd', gemaakt_op: tijd, gemaakt_door: 'david', betekenis: [] }, inv);
    const bezet = betrokken(kand, w.gebeurtenissen.concat([kand])).filter((id) => open.some((g) => betrokken(g, w.gebeurtenissen).includes(id)));
    if (bezet.length) throw new Fout(400, `er staat al een proef open op ${bezet.map((id) => (w.leningen.get(id) || { naam: id }).naam).join(', ')}; bevestig of draai die eerst terug`);
    const basis = pasToe(w.leningen, w.partijen, w.gebeurtenissen, { proef: false });
    const w2 = laadIn(db);
    const t = pasToe(w2.leningen, w2.partijen, w2.gebeurtenissen.concat([kand]), { proef: false });
    const f = t.fouten.find((y) => y.id === kand.id);
    if (f) throw new Fout(400, f.tekst);
    const nieuwFout = t.fouten.filter((y) => !basis.fouten.some((b) => b.id === y.id));
    if (nieuwFout.length) throw new Fout(400, `dit botst met een eerdere gebeurtenis (${GEB_NAAM[nieuwFout[0].soort] || nieuwFout[0].soort} op ${nlDag((w.gebeurtenissen.find((g) => g.id === nieuwFout[0].id) || {}).op)}): ${nieuwFout[0].tekst}`);
    const eff = kand.soort === 'herstel' ? { per: [] } : t.effect.get(kand.id);
    // de rekening-courant met de stand uit de bank, zoals op het scherm
    const dag = vandaagVan();
    let kop = null;
    metBankstand(w2.leningen);
    try { kop = koppeling(w2.partijen, w2.leningen, dag); } catch (e) { kop = null; }
    rcStanden(kop, w2.leningen);
    for (const p of eff.per || []) {
      const R = w2.leningen.get(p.lening);
      if (R && R.soort === 'rekening-courant' && LOPEND.has(R.status)) { const a = leningSaldo(R, dagPlus(kand.op, -1)).bedrag_c, b = leningSaldo(R, kand.op).bedrag_c; if (a != null && b != null) { p.voor_c = a; p.na_c = b; } }
    }
    const L = w2.leningen.get(kand.lening) || w.leningen.get(kand.lening);
    const betekenis = kand.soort === 'herstel' ? [{ tekst: `Maakt ${GEB_NAAM[(w.gebeurtenissen.find((g) => g.id === kand.gegevens.verwijst) || {}).soort] || 'de gebeurtenis'} ongedaan; die blijft in het logboek staan, met deze herstelregel erbij.`, zeker: true, bron: null }]
      : betekenisVan(kand, L, w2.partijen, w2.leningen, eff);
    const routes = kand.soort === 'oninbaar' ? routesOninbaar(L, w2.partijen, w2.leningen, kand.op) : null;
    const naam = (id) => ((w2.leningen.get(id) || w.leningen.get(id) || {}).naam || id);
    return { kand, eff: Object.assign({}, eff, { per: (eff.per || []).map((p) => Object.assign({ naam: naam(p.lening) }, p)) }), betekenis, routes, w };
  }
  function samenvatting(g, w) {
    const naam = (id) => ((w.leningen.get(id) || {}).naam || id);
    const x = g.gegevens || {};
    const bedrag = g.geheel ? 'geheel' : g.bedrag_c != null ? geldTekst(g.bedrag_c) : '';
    if (g.soort === 'oversluiten') return `${x.oud.map(naam).join(' + ')} → ${x.uitkomst === 'rc' ? naam(x.doel) : (x.naam || 'nieuwe lening')} per ${nlDag(g.op)}`;
    if (g.soort === 'rente') return `${naam(g.lening)}: rente ${String(x.rente).replace('.', ',')}% vanaf ${nlDag(g.op)}`;
    if (g.soort === 'herstel') return `${naam(g.lening)}: gebeurtenis ${x.verwijst} ongedaan`;
    return `${naam(g.lening)}${bedrag ? ': ' + bedrag : ''} per ${nlDag(g.op)}`;
  }
  function logRegels(db, g, w, tekst, wie, tijd) {
    const ins = db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)');
    for (const id of betrokken(g, w.gebeurtenissen.concat([g]))) ins.run(tijd, id, 'gebeurtenis', tekst.slice(0, 900), wie);
  }
  function gebeurtenis(b) {
    const x = b && typeof b === 'object' ? b : {};
    const actie = String(x.actie || '');
    bijwerken();
    const tijd = nu().toISOString(), dag = vandaagVan();
    const wie = x.wie === 'machinekamer' ? 'machinekamer' : 'david';
    if (actie === 'voorstel') {
      const inv = invoer(x, dag);
      const u = metDb((db) => { const t = toets(db, inv, tijd); return { ok: true, voorstel: { soort: inv.soort, op: inv.op, effect: t.eff, betekenis: t.betekenis, routes: t.routes } }; }, true);
      return u;
    }
    if (actie === 'proef') {
      const inv = invoer(x, dag);
      if (inv.reden.length < 3) throw new Fout(400, 'zet er kort bij waarom (de reden komt in het logboek)');
      const u = metDb((db) => {
        const t = toets(db, inv, tijd);
        const k = t.kand;
        const r = db.prepare(`INSERT INTO gebeurtenis (lening, soort, op, bedrag_c, geheel, reden, stuk, gegevens, betekenis, staat, gemaakt_op, gemaakt_door)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proef', ?, ?)`).run(k.lening, k.soort, k.op, k.bedrag_c, k.geheel, k.reden, k.stuk, JSON.stringify(k.gegevens), JSON.stringify(t.betekenis), tijd, wie);
        const id = Number(r.lastInsertRowid);
        if (k.gegevens.nieuw_id && k.gegevens.nieuw_id !== 'ov-' + id) throw new Fout(409, 'probeer het opnieuw');
        const g = Object.assign({}, k, { id, staat: 'proef' });
        logRegels(db, g, t.w, `proef ${GEB_NAAM[k.soort]}: ${samenvatting(g, t.w)}. Reden: ${k.reden}${k.stuk ? '. Stuk: ' + k.stuk : ''}`, wie, tijd);
        return { ok: true, id, voorstel: { soort: k.soort, op: k.op, effect: t.eff, betekenis: t.betekenis, routes: t.routes } };
      }, true);
      kopBewaard = null;
      return u;
    }
    if (actie === 'bevestig' || actie === 'terug') {
      const id = Number(x.id);
      if (!Number.isInteger(id) || id <= 0) throw new Fout(400, 'welke gebeurtenis?');
      const u = metDb((db) => {
        if (!heeftTabel(db, 'gebeurtenis')) throw new Fout(404, 'deze gebeurtenis bestaat niet');
        const r = db.prepare('SELECT * FROM gebeurtenis WHERE id = ?').get(id);
        if (!r) throw new Fout(404, 'deze gebeurtenis bestaat niet');
        if (r.staat !== 'proef') return { ok: true, al: true, staat: r.staat };
        const w = laadIn(db);
        const g = w.gebeurtenissen.find((y) => y.id === id);
        if (actie === 'bevestig') {
          // past hij nog op wat al bevestigd is, en breekt hij niets dat al bevestigd is?
          const basis = pasToe(w.leningen, w.partijen, w.gebeurtenissen, { proef: false });
          const w2 = laadIn(db);
          const t = pasToe(w2.leningen, w2.partijen, w2.gebeurtenissen.map((y) => (y.id === id ? Object.assign({}, y, { staat: 'bevestigd' }) : y)), { proef: false });
          const f = t.fouten.find((y) => y.id === id) || t.fouten.find((y) => !basis.fouten.some((z) => z.id === y.id));
          if (f) throw new Fout(400, f.id === id ? `past niet meer: ${f.tekst}` : `dit botst met een eerdere gebeurtenis: ${f.tekst}`);
        }
        const naar = actie === 'bevestig' ? 'bevestigd' : 'teruggedraaid';
        db.prepare('UPDATE gebeurtenis SET staat = ?, staat_op = ? WHERE id = ?').run(naar, tijd, id);
        logRegels(db, g, w, `${actie === 'bevestig' ? 'bevestigd' : 'proef teruggedraaid'}: ${GEB_NAAM[g.soort]} ${samenvatting(g, w)}`, wie, tijd);
        return { ok: true, staat: naar };
      }, true);
      kopBewaard = null;
      return u;
    }
    throw new Fout(400, 'onbekende handeling');
  }
  // De notitie bij een gebeurtenis (markdown; server.js maakt er met de bestaande omzetter een pdf van in Bestanden). Voor de boekhouder en
  // voor David; de app verstuurt niets.
  function notitie(idIn) {
    const id = Number(idIn);
    if (!Number.isInteger(id) || id <= 0) throw new Fout(400, 'welke gebeurtenis?');
    bijwerken();
    const w = wereld(true);
    const g = w.gebeurtenissen.find((y) => y.id === id);
    if (!g) throw new Fout(404, 'deze gebeurtenis bestaat niet');
    const echt = g.staat === 'bevestigd' ? wereld(false) : null;
    const L = w.leningen.get(g.lening) || (echt && echt.leningen.get(g.lening));
    const naam = (lid) => ((w.leningen.get(lid) || (echt && echt.leningen.get(lid)) || {}).naam || lid);
    const gp = L && w.partijen.get(L.gever), np = L && w.partijen.get(L.nemer);
    const eff = (g.staat === 'bevestigd' ? echt.toepassing.effect : w.toepassing.effect).get(g.id) || null;
    const titel = { oninbaar: 'Afboekingsnotitie', dubieus: 'Notitie dubieuze lening', kwijtschelding: 'Kwijtschelding', oversluiten: 'Oversluitnotitie', addendum: 'Addendum', rente: 'Renteherziening', aflossing: 'Aflossing', herstel: 'Herstel' }[g.soort];
    const r = [];
    r.push(`# ${titel} — ${naam(g.lening)}`, '');
    r.push(g.staat === 'proef' ? '**PROEF — nog niet bevestigd.** Deze notitie hoort bij een proef in HoldingLener; zolang hij niet bevestigd is, telt hij nergens mee.'
      : g.staat === 'teruggedraaid' ? `**Teruggedraaid op ${nlDag(String(g.staat_op).slice(0, 10))}.** Deze gebeurtenis telt niet mee.` : `Bevestigd op ${nlDag(String(g.staat_op).slice(0, 10))}.`, '');
    r.push('| | |', '|---|---|');
    if (L) r.push(`| Lening | ${naam(g.lening)} (${gp ? gp.naam : '?'} → ${np ? np.naam : '?'}) |`);
    r.push(`| Datum | ${nlDag(g.op)} |`);
    if (g.bedrag_c != null || g.geheel) r.push(`| Bedrag | ${g.geheel ? 'geheel' + (eff && (eff.afgeboekt_c || eff.kwijt_c) ? ' (' + geldTekst(eff.afgeboekt_c || eff.kwijt_c) + ')' : '') : geldTekst(g.bedrag_c)} |`);
    r.push(`| Reden | ${String(g.reden).replace(/\|/g, '/')} |`);
    if (g.stuk) r.push(`| Stuk | ${g.stuk} |`);
    r.push(`| Vastgelegd | ${nlDag(String(g.gemaakt_op).slice(0, 10))} door ${g.gemaakt_door === 'david' ? 'David' : g.gemaakt_door} |`, '');
    if (eff && eff.per && eff.per.length) {
      r.push('## Wat er verandert', '');
      for (const p of eff.per) r.push(`- ${naam(p.lening)}: ${p.voor_c != null ? geldTekst(p.voor_c) : 'onbekend'} → ${p.na_c != null ? geldTekst(p.na_c) : 'onbekend'}`);
      if (eff.nieuw) r.push(`- Nieuw: ${eff.nieuw.naam}, ${geldTekst(eff.totaal_c)}`);
      for (const y of eff.rente || []) if (y.rente_c) r.push(`- Opgelopen rente ${naam(y.lening)}: ${geldTekst(y.rente_c)} (${y.dagen} dagen vanaf ${nlDag(y.vanaf)})`);
      r.push('');
    }
    r.push('## Wat betekent dit voor de boekhouding en de belasting', '');
    for (const y of g.betekenis || []) r.push(`- ${y.zeker ? '' : '**Niet zeker:** '}${y.tekst}${y.bron ? ` (bron: ${y.bron})` : ''}`);
    r.push('');
    if (g.soort === 'kwijtschelding' && L) {
      r.push('## Kwijtingsverklaring (concept)', '');
      r.push(`Ondergetekende, ${gp ? gp.naam : '…'}, verklaart hierbij de vordering op ${np ? np.naam : '…'} uit hoofde van "${L.naam}" ${g.geheel ? 'geheel' : `voor een bedrag van ${geldTekst(g.bedrag_c)}`} kwijt te schelden met ingang van ${nlDag(g.op)}. ${g.geheel ? 'Daarmee is de lening geëindigd; partijen hebben over en weer niets meer van elkaar te vorderen uit deze lening.' : 'Voor het overige blijft de lening ongewijzigd.'}`, '');
      r.push('Plaats en datum: ______________________', '', `${gp ? gp.naam : 'Gever'}: ______________________`, '', `Voor gezien, ${np ? np.naam : 'nemer'}: ______________________`, '');
    }
    if (g.soort === 'oversluiten' && eff && eff.nieuw) {
      r.push('## Zin voor het nieuwe contract (concept)', '');
      r.push(`Deze overeenkomst vervangt met ingang van ${nlDag(g.op)} ${(g.gegevens.oud || []).map((y) => `"${naam(y)}"`).join(' en ')}. De hoofdsom van ${geldTekst(eff.totaal_c)} is het saldo van die leningen${(eff.rente || []).some((y) => y.rente_c) ? ' vermeerderd met de opgelopen rente' : ''} op die datum; daarmee zijn de vervangen leningen afgelost zonder betaling.`, '');
    }
    if (g.soort === 'oninbaar') {
      r.push('## Wat is geprobeerd', '', String(g.reden), '');
    }
    r.push('---', `Gemaakt door HoldingLener (Socev) op ${nlDag(vandaagVan())}. Dit is een notitie: de app heeft niets geboekt, betaald of verstuurd. Tekenen en de boekhouder: David.`);
    const bestand = `${titel} ${naam(g.lening)} ${nlDag(g.op)}${g.staat === 'proef' ? ' (proef)' : ''}`.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
    return { md: r.join('\n'), naam: bestand };
  }
  // per lening: de gebeurtenissen (alle staten) en het logboek, voor het scherm
  function gebVoorScherm(g, alle, fouten, naam) {
    const x = g.gegevens || {};
    const herst = alle.find((y) => y.soort === 'herstel' && y.staat !== 'teruggedraaid' && Number((y.gegevens || {}).verwijst) === g.id);
    const f = fouten.find((y) => y.id === g.id);
    return { id: g.id, soort: g.soort, naam: GEB_NAAM[g.soort], op: g.op, bedrag_c: g.bedrag_c, geheel: !!g.geheel, reden: g.reden, stuk: g.stuk, staat: g.staat,
      gemaakt_op: g.gemaakt_op, staat_op: g.staat_op, door: g.gemaakt_door, betekenis: g.betekenis,
      oud: Array.isArray(x.oud) ? x.oud.map((id) => ({ id, naam: naam(id) })) : null, nieuw: x.nieuw_id ? { id: x.nieuw_id, naam: x.naam || x.nieuw_id } : null,
      doel: x.doel ? { id: x.doel, naam: naam(x.doel) } : null, rente: x.rente || null, bank: x.bank === undefined ? null : !!x.bank, verwijst: x.verwijst || null,
      hersteld: herst ? { id: herst.id, staat: herst.staat } : null, fout: f ? f.tekst : null };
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
      if (lening && !db.prepare('SELECT 1 FROM lening WHERE id = ?').get(lening) && !(/^nl-\d+$/.test(lening) && heeftTabel(db, 'nieuw') && db.prepare("SELECT 1 FROM nieuw WHERE id = ? AND staat = 'getekend'").get(Number(lening.slice(3)))))
        throw new Fout(404, 'deze lening staat niet in het register');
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
    const { partijen, leningen } = wereld(false);   // wv4442: alleen bevestigde gebeurtenissen; een proef raakt de bank en Voor jou niet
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
  // ── fase 5 (wv4445): rentewachter ──
  function normenLees(db) { return normenVan(db && heeftTabel(db, 'rentenorm') ? db.prepare('SELECT * FROM rentenorm ORDER BY id').all() : []); }
  function momentenLees(db) {
    const m = new Map();
    if (db && heeftTabel(db, 'rente_moment')) for (const r of db.prepare('SELECT lening, vanaf, rente, band FROM rente_moment').all()) { try { m.set(`${r.lening}|${r.vanaf}|${r.rente}`, JSON.parse(r.band)); } catch (e) { /* overslaan */ } }
    return m;
  }
  function normen() { bijwerken(); return metDb((db) => ({ N: normenLees(db), momenten: momentenLees(db) }), false); }
  function metaLees(db, k) { const r = db ? db.prepare('SELECT waarde FROM meta WHERE sleutel = ?').get(k) : null; return r ? r.waarde : null; }
  const metaZet = (db, k, v) => (v === null ? db.prepare('DELETE FROM meta WHERE sleutel = ?').run(k) : db.prepare('INSERT INTO meta (sleutel, waarde) VALUES (?, ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde').run(k, String(v)));
  // De ophaalstand van de ECB (meta) → moet er vandaag opgehaald worden, en zo ja de eerste keer (met historie)?
  function ecbStand() {
    bijwerken();
    return metDb((db) => {
      const g = (k) => metaLees(db, k);
      const n = db && heeftTabel(db, 'rentenorm') ? db.prepare("SELECT COUNT(*) AS n, MAX(maand) AS m FROM rentenorm WHERE staat = 'meting'").get() : { n: 0, m: null };
      return { metingen: n.n, nieuwste: n.m, ok_op: g('ecb_ok'), poging_op: g('ecb_poging'), mislukt: Number(g('ecb_mislukt') || 0), mislukt_sinds: g('ecb_mislukt_sinds'), fout: g('ecb_fout'), box: g('rente_box') };
    }, false);
  }
  function ecbNodig() {
    const s = ecbStand(), dag = vandaagVan();
    if (s.poging_op === dag) return { nodig: false };
    if (!s.metingen) return { nodig: true, eerste: true, urls: ecbVerzoeken(true) };
    if (s.mislukt > 0) return { nodig: true, eerste: false, urls: ecbVerzoeken(false) };
    const okDag = s.ok_op ? s.ok_op.slice(0, 10) : null;
    const nodig = Number(dag.slice(8, 10)) >= 8 && (!okDag || dagenTussen(okDag, dag) >= 20);
    return nodig ? { nodig: true, eerste: false, urls: ecbVerzoeken(false) } : { nodig: false };
  }
  // De antwoorden van één poging (alle verzoeken) verwerken. antwoorden: [json | null]. Alles of niets: ontbreekt een reeks, dan telt het als mislukt.
  function ecbBij(antwoorden) {
    bijwerken();
    const tijd = nu().toISOString(), dag = vandaagVan();
    const rijen = [];
    let overgeslagen = 0, leesbaar = true;
    for (const j of antwoorden || []) { const r = ecbLees(j); if (!r.leesbaar) leesbaar = false; rijen.push(...r.rijen); overgeslagen += r.overgeslagen; }
    const reeksen = new Set(rijen.map((r) => r.reeks));
    const mist = Object.keys(ECB_REEKS).filter((r) => !reeksen.has(r));
    if (!leesbaar || !(antwoorden || []).length || mist.length) return ecbMislukt(!leesbaar ? 'onleesbaar antwoord' : `reeks ontbreekt (${mist.length})`);
    return metDb((db) => {
      const oud = new Map(db.prepare("SELECT soort, maand, waarde FROM rentenorm WHERE staat = 'meting'").all().map((x) => [`${x.soort}|${x.maand}`, x.waarde]));
      const ins = db.prepare(`INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, door) VALUES (?, ?, ?, ?, ?, 'meting', 'ecb')
        ON CONFLICT(soort, maand) WHERE staat = 'meting' DO UPDATE SET waarde = excluded.waarde, opgehaald_op = excluded.opgehaald_op`);
      let nieuw = 0, herzien = 0;
      for (const r of rijen) {
        const k = `ecb:${r.reeks}|${r.maand}`, was = oud.get(k);
        if (was === r.waarde) continue;
        if (was === undefined) nieuw++; else herzien++;
        ins.run('ecb:' + r.reeks, r.maand, r.waarde, ECB_BRON + 'M.NL.B.' + r.reeks, tijd);
      }
      metaZet(db, 'ecb_ok', tijd); metaZet(db, 'ecb_poging', dag); metaZet(db, 'ecb_mislukt', 0); metaZet(db, 'ecb_mislukt_sinds', null); metaZet(db, 'ecb_fout', null);
      if (nieuw || herzien) db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, NULL, ?, ?, ?)').run(tijd, 'rente', `ECB-rentecijfers opgehaald: ${nieuw} nieuw, ${herzien} herzien`, 'pod');
      return { ok: true, nieuw, herzien, overgeslagen };
    }, true);
  }
  function ecbMislukt(reden) {
    bijwerken();
    const dag = vandaagVan();
    return metDb((db) => {
      if (metaLees(db, 'ecb_poging') !== dag || !Number(metaLees(db, 'ecb_mislukt') || 0)) metaZet(db, 'ecb_mislukt', Number(metaLees(db, 'ecb_mislukt') || 0) + 1);
      if (!metaLees(db, 'ecb_mislukt_sinds')) metaZet(db, 'ecb_mislukt_sinds', dag);
      metaZet(db, 'ecb_poging', dag); metaZet(db, 'ecb_fout', String(reden || 'mislukt').replace(/[^\p{L}\p{N} ()._-]/gu, ' ').slice(0, 60));
      return { ok: false, reden: String(reden || 'mislukt').slice(0, 60) };
    }, true);
  }
  // Techniek voor de machinekamer (nooit een kaart aan David): ECB 3 dagen mislukt of een reeks verouderd → één box-rij per toestand.
  function renteBox(N, dag) {
    const s = ecbStand();
    const oud = Object.keys(ECB_REEKS).filter((r) => { const l = N.ecb.get('ecb:' + r) || []; return l.length && maandVerschil(l[l.length - 1].maand, dag.slice(0, 7)) > ECB_OUD_MND; });
    const problemen = [];
    if (s.mislukt >= ECB_MISLUKT_DAGEN) problemen.push(`ophalen bij de ECB mislukt al ${s.mislukt} dagen (sinds ${s.mislukt_sinds}; laatste fout: ${s.fout || '?'})`);
    if (oud.length) problemen.push(`verouderde reeks(en): ${oud.join(', ')} (nieuwste maand meer dan ${ECB_OUD_MND} maanden oud; stopt de ECB een reeks?)`);
    if (!problemen.length) return { box: null, wis: !!s.box };
    const sleutel = 'rente-' + fnv(problemen.map((p) => p.replace(/\d+ dagen \(sinds [^)]*\)/, '')).join('|')).slice(0, 10);
    if (s.box === sleutel) return { box: null, wis: false };
    return { box: { sleutel, problemen }, wis: false };
  }
  function boxGemeld(sleutel) { return metDb((db) => { metaZet(db, 'rente_box', sleutel ? String(sleutel).slice(0, 40) : null); return { ok: true }; }, true); }
  // De ronde (pod-tik, op het vaste moment): bewaart de band van het moment van afspreken (één keer), bepaalt de seinen en de kaart.
  // Schrijft geen lening en geen norm. De pod zet de kaart en roept daarna renteGemeld() (pas na een geslaagde zet).
  function renteRonde() {
    bijwerken();
    const { partijen, leningen } = wereld(false);
    const dag = vandaagVan(), tijd = nu().toISOString();
    const { N } = normen();
    let kop = null;
    try { kop = koppeling(partijen, leningen, dag); } catch (e) { kop = null; }
    rcStanden(kop, leningen);   // dezelfde rekening-courantstand als het scherm (bank erbij)
    // het moment van afspreken vastleggen (alleen aanvullen; ook leningen buiten de kring, zodat het scherm het bewijs heeft)
    const momenten = metDb((db) => {
      const ins = db.prepare('INSERT INTO rente_moment (lening, vanaf, rente, band, op) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING');
      let n = 0;
      for (const L of leningen.values()) {
        if (!LOPEND.has(L.status)) continue;
        const x = renteVan(L, partijen, N, dag, null);
        if (x.vast && x.toen && x.toen.band && x.rente != null) { const v = (delenVan(L, dag)[0] || {}).v; if (ins.run(L.id, v.vanaf, String(x.rente), JSON.stringify(x.toen.band), tijd).changes) n++; }
      }
      return n;
    }, true);
    const seinen = renteSeinen(partijen, leningen, N, dag);
    const meld = metDb((db) => (db && heeftTabel(db, 'rente_melding') ? db.prepare('SELECT sleutel, sein, dicht_op FROM rente_melding').all() : []), false);
    const gemeld = new Set(meld.map((x) => x.sein));
    const nieuw = seinen.filter((x) => !gemeld.has(x.sleutel));
    const kaart = renteKaart(nieuw);
    const nuSet = new Set(seinen.map((x) => x.sleutel));
    const perKaart = new Map();
    for (const x of meld) if (!x.dicht_op) { const l = perKaart.get(x.sleutel) || []; l.push(x.sein); perKaart.set(x.sleutel, l); }
    const sluit = [];
    for (const [sl, s] of perKaart) if (s.every((y) => !nuSet.has(y))) sluit.push({ sleutel: sl, bewijs: 'Gezien: wat op deze kaart stond, speelt niet meer (rente aangepast, rentevast verlengd of de norm beslist).' });
    const b = renteBox(N, dag);
    return { ok: true, dag, kaart, nieuw: nieuw.map((x) => x.sleutel), sluit, seinen: seinen.length, momenten, box: b.box, box_wis: b.wis };
  }
  function renteGemeld(sleutel, seinen) {
    if (!/^holdinglener-rente-[0-9a-f]{12}$/.test(String(sleutel)) || !Array.isArray(seinen)) throw new Fout(400, 'gemeld: ongeldig');
    const tijd = nu().toISOString();
    return metDb((db) => {
      const ins = db.prepare('INSERT INTO rente_melding (sleutel, sein, op) VALUES (?, ?, ?) ON CONFLICT(sleutel, sein) DO NOTHING');
      for (const p of seinen) if (/^[a-z-]{2,20}:[a-z0-9:.-]{1,120}$/.test(String(p))) ins.run(sleutel, String(p), tijd);
      return { ok: true };
    }, true);
  }
  function renteGesloten(sleutel) {
    const tijd = nu().toISOString();
    return metDb((db) => { db.prepare('UPDATE rente_melding SET dicht_op = ? WHERE sleutel = ? AND dicht_op IS NULL').run(tijd, String(sleutel)); return { ok: true }; }, true);
  }
  // Een normvoorstel (machinekamer via /smal/holdinglener): getoetst tegen NORM_DEF (review MOET 1); nooit meteen geldig.
  function normVoorstel(b) {
    const x = b && typeof b === 'object' ? b : {};
    bijwerken();
    const soort = String(x.soort || ''), def = NORM_DEF[soort];
    if (!def) throw new Fout(400, 'onbekende norm; kies uit: ' + Object.keys(NORM_DEF).join(', '));
    const maand = String(x.maand || '');
    if (!MAAND_RE.test(maand)) throw new Fout(400, 'maand = de ingangsmaand JJJJ-MM');
    let waarde;
    if (def.eenheid === 'eur') { const c = centen(String(x.waarde == null ? '' : x.waarde).replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); if (c === null) throw new Fout(400, 'waarde: een bedrag in euro'); waarde = c; }
    else { const r = renteGetal(x.waarde); if (r === null) throw new Fout(400, 'waarde: een percentage'); waarde = r; }
    const grens = [def.min, def.max];
    if (!(waarde >= grens[0] && waarde <= grens[1])) throw new Fout(400, `waarde buiten het bereik van deze norm (${normTekst(def, grens[0])} – ${normTekst(def, grens[1])})`);
    const bron = String(x.bron || '').trim();
    const citaat = String(x.citaat || '').replace(/\s+/g, ' ').trim();
    const toel = String(x.toelichting || '').replace(/\s+/g, ' ').trim();
    if (soort.startsWith('vast:')) {
      if (!NORM_DOMEIN.test(bron) || bron.length > 400) throw new Fout(400, 'bron: een https-adres van de Belastingdienst, overheid.nl, rijksoverheid.nl, officielebekendmakingen.nl of de Kamer');
      if (citaat.length < 20) throw new Fout(400, 'citaat: het letterlijke stuk tekst uit de bron waarin het getal staat (minstens 20 tekens)');
      const plat = citaat.replace(/(\d)\.(?=\d{3}\b)/g, '$1').replace(/(\d),(\d)/g, '$1.$2');
      const zoek = def.eenheid === 'eur' ? String(waarde / 100) : String(waarde);
      if (!new RegExp(`(^|[^\\d.])${zoek.replace('.', '\\.')}(?![\\d])`).test(plat)) throw new Fout(400, 'het citaat noemt dit getal niet');
    } else if (toel.length < 20) throw new Fout(400, 'toelichting: waarom deze marge (minstens 20 tekens)');
    const tijd = nu().toISOString();
    return metDb((db) => {
      const N = normenLees(db);
      const nuG = (N.geldig.get(soort) || []);
      const laatste = nuG[nuG.length - 1];
      if (laatste && maand < laatste.maand) throw new Fout(400, `er geldt al een norm vanaf ${maandTekst(laatste.maand)}; een voorstel kan niet eerder ingaan`);
      if (laatste && laatste.maand === maand) throw new Fout(400, 'voor deze maand geldt al een norm');
      if (N.voorstel.some((r) => r.soort === soort && r.maand === maand)) throw new Fout(409, 'er staat al een voorstel voor deze norm en maand');
      const t = (soort.startsWith('vast:') ? 'citaat: ' + citaat.slice(0, 600) : '') + (toel ? (soort.startsWith('vast:') ? ' · ' : '') + toel.slice(0, 600) : '');
      const r = db.prepare("INSERT INTO rentenorm (soort, maand, waarde, bron, opgehaald_op, staat, toelichting, door) VALUES (?, ?, ?, ?, ?, 'voorstel', ?, ?)")
        .run(soort, maand, String(waarde), bron.slice(0, 400) || MARGE_BRON, tijd, t || null, String(x.door || 'machinekamer').replace(/[^a-z0-9 -]/gi, '').slice(0, 30) || 'machinekamer');
      db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, NULL, ?, ?, ?)').run(tijd, 'rente', `normvoorstel ${soort} vanaf ${maand}`, 'machinekamer');
      return { ok: true, id: Number(r.lastInsertRowid), soort, maand, waarde: String(waarde), oud: laatste ? laatste.waarde : null };
    }, true);
  }
  // Davids Ja of Nee (app-route; alleen hij): voorstel → geldig (vanaf zijn ingangsmaand) of afgewezen.
  function normBesluit(b) {
    const x = b && typeof b === 'object' ? b : {};
    bijwerken();
    const actie = String(x.actie || ''), id = Number(x.id);
    if (!['ja', 'nee'].includes(actie) || !Number.isInteger(id)) throw new Fout(400, 'actie ja of nee, met id');
    const tijd = nu().toISOString();
    return metDb((db) => {
      const r = db.prepare('SELECT * FROM rentenorm WHERE id = ?').get(id);
      if (!r || r.staat !== 'voorstel') throw new Fout(404, 'dit voorstel staat niet (meer) open');
      if (actie === 'ja' && db.prepare("SELECT 1 FROM rentenorm WHERE soort = ? AND maand = ? AND staat = 'geldig'").get(r.soort, r.maand)) throw new Fout(409, 'voor die maand geldt al een norm');
      db.prepare('UPDATE rentenorm SET staat = ?, besloten_op = ? WHERE id = ?').run(actie === 'ja' ? 'geldig' : 'afgewezen', tijd, id);
      db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, NULL, ?, ?, ?)').run(tijd, 'rente', `normvoorstel ${r.soort} vanaf ${r.maand}: ${actie === 'ja' ? 'Ja (geldig)' : 'Nee (afgewezen)'}`, 'david');
      return { ok: true, id, staat: actie === 'ja' ? 'geldig' : 'afgewezen' };
    }, true);
  }
  // Het blok Rentenormen in het overzicht
  function renteOverzicht(N, dag) {
    const m = dag.slice(0, 7), s = ecbStand();
    const ecb = Object.keys(ECB_REEKS).map((r) => { const l = N.ecb.get('ecb:' + r) || []; const y = l[l.length - 1]; return { reeks: r, naam: ECB_REEKS[r], waarde: y ? Number(y.waarde) : null, maand: y ? y.maand : null }; });
    const nieuwste = ecb.map((y) => y.maand).filter(Boolean).sort()[0] || null;
    const nz = [];
    if (!nieuwste) nz.push('nog geen ECB-cijfers opgehaald');
    else if (maandVerschil(nieuwste, m) > ECB_OUD_MND) nz.push(`ECB-cijfers van ${maandTekst(nieuwste)}: nieuwere komen niet binnen`);
    if (s.mislukt) nz.push(`ophalen lukt niet sinds ${nlDag(s.mislukt_sinds)}`);
    const vast = Object.keys(NORM_DEF).map((k) => { const n = normOp(N, k, m), def = NORM_DEF[k]; return { soort: k, naam: def.naam, eenheid: def.eenheid, waarde: String(n.waarde), tekst: normTekst(def, n.waarde), maand: n.maand, bron: n.bron, zeker: n.zeker && !k.startsWith('marge:'), reden: k.startsWith('marge:') ? 'voorstel, geen wet' : n.reden }; });
    const voorstellen = N.voorstel.map((r) => { const def = NORM_DEF[r.soort] || { naam: r.soort, eenheid: 'pct' }; const o = normOp(N, r.soort, r.maand);
      return { id: r.id, soort: r.soort, naam: def.naam, nieuw: normTekst(def, r.waarde), oud: normTekst(def, o.waarde), maand: r.maand, bron: r.bron, toelichting: r.toelichting, door: r.door, op: r.opgehaald_op }; });
    return { ecb: { reeksen: ecb, maand: nieuwste, opgehaald: s.ok_op, zeker: !nz.length, niet_zeker: nz, bron: 'https://data.ecb.europa.eu/data/datasets/MIR' }, normen: vast, voorstellen };
  }
  // ── fase 4 (wv4443): nieuwe lening ──
  const contractMaker = (() => { try { return require(path.join(__dirname, 'holdinglener-contract.js')); } catch (e) { return null; } })();
  const entiteit = typeof o.entiteit === 'function' ? o.entiteit : () => null;   // (partij-id) → { naam, adres, plaats, kvk, iban, bron } uit de factuurgenerator
  function nieuwLees(db) {
    if (!heeftTabel(db, 'nieuw')) return [];
    return db.prepare('SELECT * FROM nieuw ORDER BY id').all().map((r) => { let inv = {}; try { inv = JSON.parse(r.invoer); } catch (e) { inv = {}; } let ag = null; try { ag = r.agenda ? JSON.parse(r.agenda) : null; } catch (e) { ag = null; } return Object.assign({}, r, { invoer: inv, agenda: ag }); });
  }
  const NUMMER_RE = /(?:^|[^0-9])(20\d{2})-(\d{1,3})(?![0-9])/g;
  // het volgende nummer JJJJ-n voor deze gever: hoger dan elk nummer van die gever in het register (id, naam, kenmerk) en in nieuw (ook ingetrokken)
  function volgendNummer(db, w, gever, jaar) {
    let max = 0;
    const kijk = (t) => { for (const m of String(t || '').matchAll(NUMMER_RE)) if (m[1] === jaar) max = Math.max(max, Number(m[2])); };
    for (const L of w.leningen.values()) if (L.gever === gever && L.herkomst !== 'app') { kijk(L.id); kijk(L.naam); kijk(L.kenmerk); }
    for (const r of db.prepare('SELECT nummer FROM nieuw WHERE gever = ?').all(gever)) kijk(r.nummer);
    return `${jaar}-${max + 1}`;
  }
  // review Codex MOET 4: numeriek vergelijken (2026-01 = 2026-1), ook tegen de nummers in het register
  function nummerBezet(db, w, gever, nummer, eigenId) {
    const [jj, nn] = nummer.split('-'), zelfde = (t) => { for (const m of String(t || '').matchAll(NUMMER_RE)) if (m[1] === jj && Number(m[2]) === Number(nn)) return true; return false; };
    for (const r of db.prepare('SELECT id, nummer FROM nieuw WHERE gever = ?').all(gever)) if (r.id !== eigenId && zelfde(r.nummer)) return true;
    for (const L of w.leningen.values()) if (L.gever === gever && L.herkomst !== 'app' && (zelfde(L.id) || zelfde(L.naam) || zelfde(L.kenmerk))) return true;
    return false;
  }
  const tekstIn = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const geldIn = (v) => (v === undefined || v === null || v === '' ? null : centen(String(v).trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')));
  // De invoer van het formulier → nette invoer, fouten (ongeldig) en de partijen. Gooit niet: het formulier rekent mee terwijl David typt.
  function nieuwInvoer(x, partijen, dag, leningen) {
    const fouten = [];
    const inv = { versie: 1 };
    inv.soort = NIEUW_SOORTEN.has(x.soort) ? x.soort : 'lening';
    inv.vorm = NIEUW_VORMEN.has(x.vorm) ? x.vorm : null;
    if (inv.soort === 'rekening-courant') inv.vorm = 'rekening-courant';
    if (inv.vorm === 'rekening-courant') inv.soort = 'rekening-courant';
    if (!inv.vorm) fouten.push('kies hoe er wordt afgelost');
    inv.valuta = x.valuta === 'GMD' ? 'GMD' : 'EUR';
    inv.nieuwe_partij = {};
    for (const k of ['gever', 'nemer']) {
      const nw = x[k + '_nieuw'] && typeof x[k + '_nieuw'] === 'object' ? x[k + '_nieuw'] : null;
      if (nw) {
        const naam = tekstIn(nw.naam, 120), soort = nw.soort === 'bedrijf' ? 'bedrijf' : 'persoon';
        if (naam.length < 2) { fouten.push(`${k}: de naam`); continue; }
        const kvk0 = String(nw.kvk || '').replace(/\D/g, ''), kvk = /^\d{8}$/.test(kvk0) ? kvk0 : null;
        // dezelfde partij als in het register alleen bij dezelfde naam én soort, en (bij een bedrijf met KvK) hetzelfde KvK-nummer; anders nieuw
        const regSoort = (p) => (p.soort === 'bedrijf' || p.soort === 'bank' ? 'bedrijf' : p.soort === 'persoon' ? 'persoon' : null);
        const bestaand = Array.from(partijen.values()).find((p) => !p.nieuw && regSoort(p) === soort && p.naam.toLowerCase() === naam.toLowerCase() && (!kvk || !p.kvk || p.kvk === kvk));
        if (bestaand) { inv[k] = bestaand.id; continue; }
        inv[k] = nieuwePartijId(soort, naam, kvk, nw.adres);
        inv.nieuwe_partij[k] = { naam, soort, kvk, bron: tekstIn(nw.bron, 40) || null };
        if (!partijen.has(inv[k])) partijen.set(inv[k], { id: inv[k], naam, soort, positie: null, kvk: inv.nieuwe_partij[k].kvk, nieuw: true, rekeningen: [], bank_tekst: [] });
      } else {
        const id = String(x[k] || '');
        if (id && partijen.has(id)) {
          inv[k] = id;
          const p = partijen.get(id);   // review Codex MOET 1: een nieuwe partij uit een andere lening krijgt haar eigen momentopname mee
          if (p.nieuw) inv.nieuwe_partij[k] = { naam: p.naam, soort: p.soort === 'bedrijf' ? 'bedrijf' : 'persoon', kvk: p.kvk || null, bron: null };
        } else if (id) fouten.push(`${k}: onbekende partij`);
      }
    }
    if (inv.gever && inv.gever === inv.nemer) fouten.push('gever en nemer zijn dezelfde');
    let gp = partijen.get(inv.gever), np = partijen.get(inv.nemer);
    if (gp && np && gp.soort !== 'eigen' && np.soort !== 'eigen') fouten.push('één van de twee is jij of een van je eigen partijen');
    inv.naam = tekstIn(x.naam, 120) || null;
    inv.bedrag_c = geldIn(x.bedrag);
    if (x.bedrag != null && x.bedrag !== '' && !(inv.bedrag_c > 0 && inv.bedrag_c < 1e11)) { fouten.push('het bedrag (meer dan nul)'); inv.bedrag_c = null; }
    const r = x.rente === '' || x.rente == null ? null : renteGetal(x.rente);
    if (x.rente != null && x.rente !== '' && (r === null || r > 25)) fouten.push('de rente (0 tot 25%)');
    inv.rente = r === null || r > 25 ? null : String(r);
    const datum = (v, wat) => { if (v == null || v === '') return null; if (!isoGoed(String(v)) || String(v) < '2015-01-01' || String(v) > maandPlus(dag, 12 * 41)) { fouten.push(`${wat}: ongeldige datum`); return null; } return String(v); };
    inv.ingang = datum(x.ingang, 'ingang');
    inv.eerste = datum(x.eerste, 'eerste termijn');
    inv.einde = datum(x.einde, 'einddatum');
    inv.rentevast_tot = datum(x.rentevast_tot, 'rentevast tot');
    if (inv.ingang && inv.eerste && inv.eerste <= inv.ingang) fouten.push('de eerste termijn ligt na de ingang');
    if (inv.ingang && inv.einde && inv.einde <= inv.ingang) fouten.push('de einddatum ligt na de ingang');
    const n = x.termijnen === '' || x.termijnen == null ? null : Number(x.termijnen);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 600)) fouten.push('termijnen: 1 tot 600');
    inv.termijnen = n !== null && Number.isInteger(n) && n >= 1 && n <= 600 ? n : null;
    inv.periode_mnd = [1, 3, 6, 12].includes(Number(x.periode_mnd)) ? Number(x.periode_mnd) : 1;
    const av = Number(x.aflossingsvrij_mnd || 0);
    inv.aflossingsvrij_mnd = Number.isInteger(av) && av >= 0 && av <= 36 ? av : 0;
    if (inv.soort === 'woninglening' && inv.vorm && inv.vorm !== 'annuitair' && inv.vorm !== 'lineair') fouten.push('een woninglening is annuïtair of lineair');
    inv.doel = tekstIn(x.doel, 200) || null;
    inv.zekerheden = tekstIn(x.zekerheden, 600) || null;
    inv.bijzonderheden = tekstIn(x.bijzonderheden, 1200) || null;
    inv.vervroegd = x.vervroegd !== false;
    inv.toestemming = tekstIn(x.toestemming, 120) || null;
    inv.woning = inv.soort === 'woninglening' ? tekstIn(x.woning, 160) || null : null;   // review Codex ronde 2 MOET 2: het adres van de woning apart
    // wv4448 (fase 7): de taal van het contract (Engels voor Gambia; een woninglening blijft Nederlands)
    inv.taal = x.taal === 'en' ? 'en' : 'nl';
    if (inv.taal === 'en' && inv.soort === 'woninglening') fouten.push('een woninglening alleen in het Nederlands');
    // wv4448: rekening-courant: jaarlijkse aflossing en rentevrij-grens (beide alleen als David ze invult)
    if (inv.vorm === 'rekening-courant') {
      for (const [k, kk, wat] of [['rc_aflossing', 'rc_aflossing_c', 'de jaarlijkse aflossing'], ['rc_vrij', 'rc_vrij_c', 'het bedrag waaronder geen rente']]) {
        const c = geldIn(x[k]);
        if (x[k] != null && x[k] !== '' && !(c > 0 && c < 1e11)) fouten.push(wat);
        inv[kk] = c > 0 && c < 1e11 ? c : null;
      }
    }
    // wv4448: een contract voor een lening die al in het register staat zonder getekend contract (taxi-lening, Momodou): gever, nemer en valuta
    // komen van die lening; de uitbetalingen staan als "al verstrekt" in het contract. Wordt nooit een tweede lening (laadIn).
    inv.bij = null;
    if (x.bij != null && x.bij !== '') {
      const B = leningen ? leningen.get(String(x.bij)) : null;
      const kan = B ? bijKan(B, partijen) : 'deze lening staat niet in het register';
      if (kan !== true) fouten.push(`contract bij een bestaande lening: ${kan}`);
      else {
        inv.bij = B.id; inv.gever = B.gever; inv.nemer = B.nemer; inv.valuta = B.valuta === 'GMD' ? 'GMD' : 'EUR'; gp = partijen.get(B.gever); np = partijen.get(B.nemer);
        if (B.soort === 'rekening-courant') { inv.soort = 'rekening-courant'; inv.vorm = 'rekening-courant'; }
        else if (inv.soort === 'rekening-courant' || inv.soort === 'woninglening') inv.soort = B.soort === 'kortlopend' ? 'kortlopend' : 'lening';
        if (inv.vorm === 'rekening-courant' && B.soort !== 'rekening-courant') { inv.vorm = null; fouten.push('kies hoe er wordt afgelost'); }
        const uitb = B.verloop.filter((y) => y.soort === 'uitbetaling' && y.bedrag_c > 0 && isoGoed(y.op || '')).map((y) => ({ op: y.op, bedrag_c: y.bedrag_c })).sort((a, b) => (a.op < b.op ? -1 : 1));
        inv.al_verstrekt = inv.vorm === 'rekening-courant' ? null : uitb.length ? uitb : null;
        const som = uitb.reduce((a, y) => a + y.bedrag_c, 0);
        if (inv.al_verstrekt && inv.bedrag_c != null && inv.bedrag_c !== som) fouten.push(`het bedrag is wat er al is uitbetaald (${geldTekst(som)}); een ander bedrag gaat met een nieuwe lening of een addendum`);
        if (inv.al_verstrekt && inv.ingang && inv.ingang < uitb[0].op) fouten.push(`de ingang ligt op of na de eerste uitbetaling (${nlDag(uitb[0].op)})`);
      }
    }
    // de gegevens voor het contract per kant (worden bevroren in de lening; ook onthouden per partij)
    inv.gegevens = {};
    for (const k of ['gever', 'nemer']) {
      const g = x.gegevens && x.gegevens[k] && typeof x.gegevens[k] === 'object' ? x.gegevens[k] : {};
      const p = partijen.get(inv[k]);
      const iban = tekstIn(g.iban, 40);
      const kvk = String(g.kvk || '').replace(/\D/g, '');
      if (iban && !ibanNorm(iban)) fouten.push(`${k}: het rekeningnummer (IBAN) klopt niet`);
      if (g.kvk && kvk.length !== 8) fouten.push(`${k}: het KvK-nummer heeft 8 cijfers`);
      inv.gegevens[k] = { vorm: PARTIJ_VORMEN.has(g.vorm) ? g.vorm : partijVorm(p), naam: tekstIn(g.naam, 120), naam2: tekstIn(g.naam2, 120) || null, adres: tekstIn(g.adres, 160),
        plaats: tekstIn(g.plaats, 60), kvk: kvk.length === 8 ? kvk : null, vertegenwoordiger: tekstIn(g.vertegenwoordiger, 160) || null, iban: iban && ibanNorm(iban) ? ibanNorm(iban).replace(/(.{4})(?=.)/g, '$1 ') : null };
    }
    return { inv, fouten, gp, np };
  }
  function schemaVan(inv) {
    if (!(inv.vorm === 'annuitair' || inv.vorm === 'lineair') || !(inv.bedrag_c > 0) || inv.rente == null || !inv.termijnen || !inv.eerste || !inv.ingang) return null;
    const s = schemaDeel(nieuwVoorwaarden(inv));
    return s.regels.length ? s : null;
  }
  function contractInvoer(rij, inv, sch, dag) {
    return Object.assign({}, inv, { nummer: rij.nummer, kenmerk: rij.kenmerk, staat: rij.staat, schema: sch ? sch.regels : null, vandaag: dag, gever: inv.gegevens.gever, nemer: inv.gegevens.nemer });
  }
  function nieuwSamen(r, w) {
    const inv = r.invoer, gp = w.partijen.get(inv.gever), np = w.partijen.get(inv.nemer);
    return { id: r.id, lening: inv.bij || 'nl-' + r.id, nummer: r.nummer, kenmerk: r.kenmerk, staat: r.staat, staat_naam: NIEUW_STAAT_NAAM[r.staat], naam: inv.naam || `Lening ${r.nummer}`,
      gever: partijKort(gp), nemer: partijKort(np), bedrag_c: inv.bedrag_c, valuta: inv.valuta, soort: inv.soort, vorm: inv.vorm, rente: inv.rente, ingang: inv.ingang,
      gewijzigd_op: r.gewijzigd_op, staat_op: r.staat_op, stuk: r.stuk, agenda: r.agenda, taal: inv.taal || 'nl',
      bij: inv.bij ? { id: inv.bij, naam: (w.leningen.get(inv.bij) || {}).naam || inv.bij } : null };
  }
  // Per partij de contractgegevens: wat David er eerder invulde (partij_gegevens), anders uit de factuurgenerator (eigen bv's), anders leeg
  function gegevensVan(db, p) {
    if (!p) return null;
    const rij = heeftTabel(db, 'partij_gegevens') ? db.prepare('SELECT gegevens, op FROM partij_gegevens WHERE partij = ?').get(p.id) : null;
    if (rij) { try { return Object.assign(JSON.parse(rij.gegevens), { bron: `zoals je het op ${nlDag(rij.op.slice(0, 10))} invulde` }); } catch (e) { /* opnieuw */ } }
    let e = null;
    try { e = entiteit(p.id); } catch (x) { e = null; }
    const vorm = partijVorm(p);
    const naam = vorm === 'echtpaar' || p.soort === 'eigen' && PRIVE_POS.has(p.positie) ? '' : p.naam;
    return { vorm, naam: e && e.naam || naam, naam2: null, adres: e && e.adres || '', plaats: e && e.plaats || '', kvk: e && e.kvk || p.kvk || null, vertegenwoordiger: null,
      iban: e && e.iban || (p.rekeningen && p.rekeningen[0]) || null,   // anders de eerste eigen rekening uit de startvulling (bank-stip)
      bron: [e && e.bron, !(e && e.iban) && p.rekeningen && p.rekeningen[0] ? 'rekening uit je bankgegevens' : null].filter(Boolean).join('; ') || null };
  }
  function nieuw(b) {
    const x = b && typeof b === 'object' ? b : {};
    const actie = String(x.actie || '');
    bijwerken();
    const tijd = nu().toISOString(), dag = vandaagVan();
    if (actie === 'partij') {   // de contractgegevens van één partij (om het formulier te vullen)
      const w = laad(true);
      const p = w.partijen.get(String(x.partij || ''));
      if (!p) throw new Fout(404, 'onbekende partij');
      return { ok: true, partij: partijKort(p), gegevens: metDb((db) => (db ? gegevensVan(db, p) : null), false) };
    }
    if (actie === 'voorstel') {
      return metDb((db) => {
        if (!db) throw new Fout(503, 'het register is er nog niet');
        const w = laadIn(db, true);
        const { inv, fouten, gp, np } = nieuwInvoer(x, w.partijen, dag, w.leningen);
        const sch = schemaVan(inv);
        const rij = x.id ? db.prepare('SELECT * FROM nieuw WHERE id = ?').get(Number(x.id)) : null;
        const jaar = (inv.ingang || dag).slice(0, 4);
        const nummer = rij && rij.gever === inv.gever ? rij.nummer : inv.gever ? volgendNummer(db, w, inv.gever, jaar) : null;
        const kenmerk = nummer ? kenmerkVoor(inv.gever, nummer) : null;
        const c = contractMaker ? contractMaker.contract(contractInvoer({ nummer, kenmerk, staat: 'concept' }, inv, sch, dag)) : { ontbreekt: ['de contractmaker zit niet in deze versie'] };
        const t = sch ? sch.regels.filter((y) => y.soort !== 'bijgeschreven') : [];
        return { ok: true, fouten, ontbreekt: c.ontbreekt, nummer, kenmerk, betekenis: gp && np ? nieuwBetekenis(inv, gp, np, sch) : [],
          rente: gp && np ? renteVoorInvoer(inv, gp, np, normenLees(db), dag) : null,   // wv4445
          gever: partijKort(gp), nemer: partijKort(np),
          schema: sch ? { regels: sch.regels.slice(0, 600), termijn_c: t.length ? t[0].termijn : null, aflossing_c: t.length ? t[0].aflossing : null, totaal_c: t.reduce((a, y) => a + y.termijn, 0),
            rente_c: t.reduce((a, y) => a + y.termijn, 0) - inv.bedrag_c, laatste: t.length ? t[t.length - 1].op : null, aantal: t.length } : null };   // rente = totaal − bedrag (geen afrondingscenten)
      }, false);
    }
    if (actie === 'bewaar') {
      const u = metDb((db) => {
        const w = laadIn(db, true);
        const { inv, fouten } = nieuwInvoer(x, w.partijen, dag, w.leningen);
        if (fouten.length) throw new Fout(400, fouten[0]);
        if (!inv.gever || !inv.nemer) throw new Fout(400, 'kies wie leent en wie ontvangt');
        if (!(inv.bedrag_c > 0)) throw new Fout(400, 'zet het bedrag');
        if (!inv.ingang) throw new Fout(400, 'zet de ingangsdatum');
        const oud = x.id ? db.prepare('SELECT * FROM nieuw WHERE id = ?').get(Number(x.id)) : null;
        if (x.id && !oud) throw new Fout(404, 'deze nieuwe lening bestaat niet');
        if (oud && oud.staat !== 'concept') throw new Fout(400, `deze lening staat op ${NIEUW_STAAT_NAAM[oud.staat]}; zet hem eerst terug naar concept`);
        const jaar = inv.ingang.slice(0, 4);
        let nummer = oud && oud.gever === inv.gever ? oud.nummer : volgendNummer(db, w, inv.gever, jaar);
        if (x.nummer != null && x.nummer !== '' && x.nummer !== nummer) {
          const m = /^(20\d{2})-(\d{1,3})$/.exec(String(x.nummer).trim());
          if (!m || Number(m[2]) < 1) throw new Fout(400, 'het nummer is JJJJ-n, bijvoorbeeld 2026-1');
          const nn = `${m[1]}-${Number(m[2])}`;
          if (nummerBezet(db, w, inv.gever, nn, oud ? oud.id : null)) throw new Fout(400, `nummer ${nn} is bij deze gever al gebruikt`);
          nummer = nn;
        }
        const kenmerk = kenmerkVoor(inv.gever, nummer);
        if (db.prepare('SELECT 1 FROM nieuw WHERE kenmerk = ? AND id IS NOT ?').get(kenmerk, oud ? oud.id : null)) throw new Fout(409, 'dit kenmerk bestaat al; kies een ander nummer');
        // wv4448: hooguit één contract tegelijk bij dezelfde lening (een ingetrokken telt niet)
        if (inv.bij && nieuwLees(db).some((y) => y.invoer.bij === inv.bij && y.staat !== 'ingetrokken' && (!oud || y.id !== oud.id))) throw new Fout(409, 'bij deze lening staat al een contract in voorbereiding of getekend');
        if (oud && (oud.invoer ? JSON.parse(oud.invoer).bij || null : null) !== inv.bij) throw new Fout(400, 'een concept hoort bij één lening; begin een nieuw concept');
        let id;
        if (oud) {
          db.prepare('UPDATE nieuw SET nummer = ?, gever = ?, kenmerk = ?, invoer = ?, gewijzigd_op = ? WHERE id = ?').run(nummer, inv.gever, kenmerk, JSON.stringify(inv), tijd, oud.id);
          id = oud.id;
        } else {
          id = Number(db.prepare('INSERT INTO nieuw (nummer, gever, kenmerk, staat, invoer, gemaakt_op, gewijzigd_op) VALUES (?, ?, ?, \'concept\', ?, ?, ?)').run(nummer, inv.gever, kenmerk, JSON.stringify(inv), tijd, tijd).lastInsertRowid);
        }
        // de contractgegevens per partij onthouden (adres, KvK, wie tekent, rekening): de volgende keer staan ze al ingevuld
        const zet = db.prepare('INSERT INTO partij_gegevens (partij, gegevens, op) VALUES (?, ?, ?) ON CONFLICT(partij) DO UPDATE SET gegevens = excluded.gegevens, op = excluded.op');
        for (const k of ['gever', 'nemer']) { const g = inv.gegevens[k]; if (g && (g.adres || g.naam || g.vertegenwoordiger)) zet.run(inv[k], JSON.stringify(g), tijd); }
        const gp = w.partijen.get(inv.gever), np = w.partijen.get(inv.nemer);
        db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, 'nl-' + id, 'nieuw',
          `${oud ? 'concept aangepast' : 'nieuwe lening als concept'}: ${nummer} ${gp ? gp.naam : '?'} → ${np ? np.naam : '?'}, ${inv.valuta === 'EUR' ? geldTekst(inv.bedrag_c) : (inv.bedrag_c / 100).toFixed(2) + ' ' + inv.valuta}`.slice(0, 900), 'david');
        return { ok: true, id, lening: 'nl-' + id, nummer, kenmerk };
      }, true);
      kopBewaard = null;
      return u;
    }
    if (actie === 'staat') {
      const id = Number(x.id), naar = String(x.naar || '');
      if (!Number.isInteger(id) || id <= 0) throw new Fout(400, 'welke nieuwe lening?');
      if (!['concept', 'ter_tekening', 'getekend', 'ingetrokken'].includes(naar)) throw new Fout(400, 'onbekende stap');
      const stuk = x.stuk ? stukPad(x.stuk) : null;
      const u = metDb((db) => {
        const r = (nieuwLees(db).find((y) => y.id === id));
        if (!r) throw new Fout(404, 'deze nieuwe lening bestaat niet');
        if (r.staat === naar) return { ok: true, al: true, staat: naar };
        const mag = { concept: ['ter_tekening', 'ingetrokken'], ter_tekening: ['concept', 'getekend', 'ingetrokken'], getekend: [], ingetrokken: [] }[r.staat];
        if (!mag.includes(naar)) throw new Fout(400, r.staat === 'getekend' ? 'een getekende lening ligt vast; wijzigen gaat met een addendum of een andere handeling bij de lening' : r.staat === 'ingetrokken' ? 'deze lening is ingetrokken' : naar === 'getekend' ? 'zet hem eerst op ter tekening' : 'die stap kan niet');
        if (naar === 'ter_tekening') {   // wv4448: ook een rekening-courant (die heeft nu een contracttekst)
          const c = contractMaker ? contractMaker.contract(contractInvoer(r, r.invoer, schemaVan(r.invoer), dag)) : { ontbreekt: ['de contractmaker zit niet in deze versie'] };
          if (c.ontbreekt.length) throw new Fout(400, 'het contract is nog niet compleet: ' + c.ontbreekt.slice(0, 4).join(', '));
        }
        db.prepare('UPDATE nieuw SET staat = ?, staat_op = ?, stuk = COALESCE(?, stuk) WHERE id = ?').run(naar, tijd, naar === 'getekend' ? stuk : null, id);
        const tekst = { ter_tekening: 'ter tekening gezet (het contract is klaar om te printen en te tekenen)', concept: 'terug naar concept (om aan te passen)', getekend: `getekend${stuk ? ' — stuk: ' + stuk : ' (stuk volgt)'}`, ingetrokken: 'ingetrokken (gaat niet door; het nummer blijft bezet)' }[naar];
        db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, 'nl-' + id, 'nieuw', `${r.nummer}: ${tekst}`, 'david');
        return { ok: true, staat: naar };
      }, true);
      kopBewaard = null;
      return u;
    }
    if (actie === 'stuk') {   // het getekende stuk achteraf erbij (één keer; daarna ligt het vast)
      const id = Number(x.id);
      const stuk = stukPad(x.stuk);
      if (!stuk) throw new Fout(400, 'geef het pad van het getekende stuk in de vault');
      return metDb((db) => {
        const r = db.prepare('SELECT staat, stuk, nummer FROM nieuw WHERE id = ?').get(id);
        if (!r) throw new Fout(404, 'deze nieuwe lening bestaat niet');
        if (r.staat !== 'getekend') throw new Fout(400, 'een stuk zet je erbij als de lening getekend is');
        if (r.stuk) throw new Fout(400, 'er staat al een stuk bij deze lening');
        db.prepare('UPDATE nieuw SET stuk = ? WHERE id = ?').run(stuk, id);
        db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, 'nl-' + id, 'nieuw', `${r.nummer}: getekend stuk erbij — ${stuk}`, 'david');
        return { ok: true };
      }, true);
    }
    if (actie === 'lees') {
      const id = Number(x.id);
      const w = laad(true);
      const r = (w.nieuw || []).find((y) => y.id === id);
      if (!r) throw new Fout(404, 'deze nieuwe lening bestaat niet');
      return { ok: true, nieuw: nieuwSamen(r, w), invoer: r.invoer, nieuwe_partij: r.invoer.nieuwe_partij || {} };
    }
    throw new Fout(400, 'onbekende handeling');
  }
  // Het contract (markdown) voor server.js; die maakt er met de bestaande omzetter een pdf en een Word-bestand van in Bestanden.
  function contractVan(idIn) {
    const id = Number(idIn);
    if (!Number.isInteger(id) || id <= 0) throw new Fout(400, 'welke nieuwe lening?');
    if (!contractMaker) throw new Fout(404, 'de contractmaker zit niet in deze versie van de pod');
    bijwerken();
    const r = (laad(true).nieuw || []).find((y) => y.id === id);
    if (!r) throw new Fout(404, 'deze nieuwe lening bestaat niet');
    if (r.staat === 'ingetrokken') throw new Fout(400, 'deze lening is ingetrokken');
    const c = contractMaker.contract(contractInvoer(r, r.invoer, schemaVan(r.invoer), vandaagVan()));
    if (c.lek) metDb((db) => db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(nu().toISOString(), 'nl-' + id, 'fout', 'contract tegengehouden: lege plek in de tekst', 'pod'), true);
    if (c.ontbreekt.length) throw new Fout(400, 'het contract is nog niet compleet: ' + c.ontbreekt.slice(0, 4).join(', '));
    return { md: c.md, naam: c.titel.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 110) };
  }
  // De vervaldata van een getekende nieuwe lening voor het deadline-register (OVIS Calendar): einde, einde rentevast, jaarlijkse termijnen.
  // Geen bedragen (plan § 6: maandtermijnen niet, die bewaakt de bank-stip). server.js schrijft ze en meldt agendaGezet.
  function agendaRijen(idIn) {
    const id = Number(idIn);
    bijwerken();
    const w = laad(true);
    const r = (w.nieuw || []).find((y) => y.id === id);
    if (!r) throw new Fout(404, 'deze nieuwe lening bestaat niet');
    if (r.staat !== 'getekend') throw new Fout(400, 'de vervaldata gaan pas naar Calendar als de lening getekend is');
    const inv = r.invoer, gp = w.partijen.get(inv.gever), np = w.partijen.get(inv.nemer);
    const ent = Array.from(new Set([gp, np].filter((p) => p && p.soort === 'eigen').map((p) => (POSITIES.find((y) => y.id === p.positie) || { naam: p.naam }).naam))).join(' / ') || 'Privé';
    const wie = `${gp ? gp.naam : '?'} → ${np ? np.naam : '?'}`;
    const sch = schemaVan(inv), uit = [];
    const merk = `(HoldingLener, kenmerk ${r.kenmerk})`;
    const einde = sch ? sch.regels[sch.regels.length - 1].op : inv.einde;
    if (einde) uit.push({ datum: einde, entiteit: ent, wat: `**Lening ${r.nummer} loopt af: ${sch ? 'laatste termijn' : 'alles terug'}** (${wie}) ${merk}`, actie: '[jij] David: nagaan of alles terug is; daarna de lening in HoldingLener afsluiten', signaleer: 30 });
    if (inv.rentevast_tot) uit.push({ datum: inv.rentevast_tot, entiteit: ent, wat: `**Lening ${r.nummer}: einde rentevaste periode** (${wie}) ${merk}`, actie: '[jij] David: nieuwe rente afspreken (HoldingLener › Rente herzien)', signaleer: 30 });
    // review Codex ronde 4: alle jaarlijkse termijnen (hooguit 50: 600 maanden)
    if (sch && inv.periode_mnd === 12) for (const t of sch.regels.filter((y) => y.soort !== 'bijgeschreven' && y.op !== einde)) uit.push({ datum: t.op, entiteit: ent, wat: `**Lening ${r.nummer}: jaarlijkse termijn** (${wie}) ${merk}`, actie: '[jij] termijn betalen; de bank-stip kijkt mee', signaleer: 14 });
    return { ok: true, id, nummer: r.nummer, kenmerk: r.kenmerk, rijen: uit, al: r.agenda || null };
  }
  function agendaGezet(idIn, n) {
    const id = Number(idIn), tijd = nu().toISOString();
    return metDb((db) => {
      db.prepare('UPDATE nieuw SET agenda = ? WHERE id = ?').run(JSON.stringify({ op: tijd, aantal: Number(n) || 0 }), id);
      db.prepare('INSERT INTO logboek (op, lening, soort, tekst, wie) VALUES (?, ?, ?, ?, ?)').run(tijd, 'nl-' + id, 'nieuw', `${Number(n) || 0} vervaldata in het deadline-register (OVIS Calendar), zonder bedragen`, 'pod');
      return { ok: true };
    }, true);
  }
  // Het adresboek in het register zelf (de pod vult aan met Contacten, het register van personen en organisaties, leveranciers en KvK)
  function adresLokaal(qIn) {
    const q = String(qIn || '').toLowerCase().trim();
    bijwerken();
    const w = laad(true);
    return Array.from(w.partijen.values()).filter((p) => p.soort !== 'groep' || p.id === 'mamadi-bakary').filter((p) => !q || p.naam.toLowerCase().includes(q) || p.id.includes(q))
      .slice(0, 40).map((p) => ({ bron: 'register', id: p.id, naam: p.naam, soort: p.soort, positie: p.positie || null, kvk: p.kvk || null }));
  }
  function app(v) {
    const pad = String(v && v.pad || ''), post = v && v.methode === 'POST';
    try {
      if (!post && pad === '/app/holdinglener') return { status: 200, body: overzicht(), reden: 'holdinglener overzicht' };
      const m = !post && /^\/app\/holdinglener\/lening\/([a-z0-9-]{1,60})$/.exec(pad);
      if (m) return { status: 200, body: leningDetail(m[1]), reden: 'holdinglener lening' };
      if (post && pad === '/app/holdinglener/gezien') return { status: 200, body: handmatig(v.body), reden: 'holdinglener handmatig gezien' };
      if (post && pad === '/app/holdinglener/nieuw') { const b = v.body && typeof v.body === 'object' ? v.body : {}; return { status: 200, body: nieuw(b), reden: 'holdinglener nieuw ' + String(b.actie || '').slice(0, 12) }; }   // wv4443
      if (post && pad === '/app/holdinglener/peil') return { status: 200, body: peil(v.body), reden: 'holdinglener peil' };   // wv4449
      if (post && pad === '/app/holdinglener/wat-als') return { status: 200, body: watAls(v.body), reden: 'holdinglener wat-als ' + String((v.body || {}).soort || '').slice(0, 10) };   // wv4448
      if (post && pad === '/app/holdinglener/norm') return { status: 200, body: normBesluit(v.body), reden: 'holdinglener norm ' + String((v.body || {}).actie || '').slice(0, 4) };   // wv4445: Davids Ja/Nee
      if (post && pad === '/app/holdinglener/gebeurtenis') { const b = v.body && typeof v.body === 'object' ? Object.assign({}, v.body, { wie: 'david' }) : {}; return { status: 200, body: gebeurtenis(b), reden: 'holdinglener gebeurtenis ' + String(b.actie || '').slice(0, 12) }; }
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
          komend: d.schema.regels.filter((r) => r.op > dag).slice(0, 12), standen: d.standen.slice(0, 8), onzeker: d.onzeker, rente: d.rente,
          gebeurtenissen: d.leven ? d.leven.gebeurtenissen.slice(0, 20).map((g) => ({ soort: g.soort, op: g.op, staat: g.staat, bedrag_c: g.bedrag_c, geheel: g.geheel, reden: g.reden })) : [],
          let_op: 'een gebeurtenis met staat proef telt nog niet mee', link: link(`l=${id}`) } };
      }
      if (opdracht === 'wat-als') {   // wv4448: alleen uitrekenen (extra aflossen, dividend); telt nergens mee
        const r = watAls({ soort: x.soort, lening: x.lening, bedrag: x.bedrag, op: x.op });
        return { status: 200, body: Object.assign(r, { opdracht, let_op: 'alleen uitgerekend, telt nergens mee; bedragen in eurocenten; zeker: false = niet zeker, met de bron', link: link(r.lening ? `l=${r.lening.id}` : '') }) };
      }
      return { status: 200, body: { ok: true, opdracht: null, uitleg: 'opdracht = kern | positie (+ positie) | lening (+ lening) | wat-als (+ soort aflossing|dividend, bedrag, lening?, op?)', posities: POSITIES.map((y) => y.id) } };
    } catch (e) {
      if (e instanceof Fout) return { status: e.status, body: { ok: false, fout: e.message } };
      return { status: 500, body: { ok: false, fout: 'HoldingLener kon dit niet verwerken' } };
    }
  }
  // ── wv4448 (fase 7, plan v2 § 8): wat-als, alleen uitrekenen. Extra aflossen: dezelfde rekenweg als de Aflossing van fase 3 (een kandidaat-
  // gebeurtenis in het geheugen, nooit in de databank); dividend: de Holding keert uit en verrekent met de rekening-courant. Telt nergens mee.
  // b: { soort: 'aflossing' | 'dividend', lening?, bedrag, op? }
  function watAls(b) {
    const x = b && typeof b === 'object' ? b : {};
    const soort = x.soort === 'dividend' ? 'dividend' : x.soort === 'aflossing' ? 'aflossing' : null;
    if (!soort) throw new Fout(400, 'soort is aflossing of dividend');
    bijwerken();
    const dag = vandaagVan(), tijd = nu().toISOString();
    const bedrag_c = centen(String(x.bedrag == null ? '' : x.bedrag).trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!(bedrag_c > 0 && bedrag_c < 1e11)) throw new Fout(400, 'zet een bedrag (meer dan nul)');
    const op = x.op == null || x.op === '' ? dag : String(x.op);
    if (!isoGoed(op) || op < dag || op > maandPlus(dag, 24)) throw new Fout(400, 'kies een datum vanaf vandaag (hooguit twee jaar vooruit)');
    return metDb((db) => {
      if (!db) throw new Fout(503, 'het register is er nog niet');
      const N = normenLees(db);
      const wereldMet = (extra) => {
        const w = laadIn(db);
        const t = pasToe(w.leningen, w.partijen, w.gebeurtenissen.concat(extra || []), { proef: false });
        metBankstand(w.leningen);
        let kop = null; try { kop = koppeling(w.partijen, w.leningen, dag); } catch (e) { kop = null; }
        rcStanden(kop, w.leningen);
        return Object.assign(w, { toepassing: t });
      };
      const u = [], z = (tekst, bron) => u.push({ tekst, zeker: true, bron: bron || null }), nz = (tekst, bron) => u.push({ tekst, zeker: false, bron: bron || BRON.eigen });
      const excessief = (w, peil) => { let sch = 0; for (const L of w.leningen.values()) { if (!LOPEND.has(L.status) || L.valuta !== 'EUR' || L.in_lening) continue; const gp = w.partijen.get(L.gever), np = w.partijen.get(L.nemer); if (gp && np && BV_POS.has(gp.positie) && PRIVE_POS.has(np.positie)) { const v = leningSaldo(L, peil).bedrag_c; if (v > 0) sch += v; } } return sch; };
      if (soort === 'aflossing') {
        const id = String(x.lening || '');
        if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Fout(400, 'welke lening?');
        const w0 = wereldMet([]);
        const A = w0.leningen.get(id);
        if (!A) throw new Fout(404, 'deze lening staat niet in het register');
        const kan = watAlsKan(A, w0.partijen).aflossing;
        if (kan !== true) throw new Fout(400, kan);
        const kand = { id: 2e9, staat: 'bevestigd', soort: 'aflossing', op, lening: id, bedrag_c, geheel: 0, gegevens: { bank: false }, reden: 'wat-als', gemaakt_op: tijd, gemaakt_door: 'david', betekenis: [] };
        const w1 = wereldMet([kand]);
        const f = w1.toepassing.fouten.find((y) => y.id === kand.id);
        if (f) throw new Fout(400, f.tekst);
        const B = w1.leningen.get(id);
        const voor = leningSaldo(A, op).bedrag_c, na = leningSaldo(B, op).bedrag_c;
        const rest = (L) => { const r = schemaSamen(L, dag).filter((y) => y.op > op); const t = r.filter((y) => y.termijn > 0); return { rente_c: r.reduce((a, y) => a + y.rente, 0), termijn_c: t.length ? t[0].termijn : null, laatste: t.length ? t[t.length - 1].op : null, termijnen: t.length }; };
        const rA = rest(A), rB = rest(B);
        const ren = (() => { const v = delenVan(B, op).map((d) => d.v).pop(); return v ? renteGetal(v.rente) : null; })();
        const g = { voor_c: voor, na_c: na, schema: rA.termijnen ? { voor: rA, na: rB, rente_minder_c: rA.rente_c - rB.rente_c } : null, zelfde_termijn: null, rente_per_jaar_minder_c: null };
        z(`${A.naam}: het saldo gaat op ${nlDag(op)} van ${geldTekst(voor)} naar ${geldTekst(na)}. Dit is alleen uitgerekend: er verandert niets in je register.`);
        if (rA.termijnen && rB.termijn_c != null) {
          z(`Zo rekent de app een extra aflossing (zoals bij Aflossing in de lening): de looptijd blijft, de termijn gaat van ${geldTekst(rA.termijn_c)} naar ${geldTekst(rB.termijn_c)} per termijn.${rA.rente_c > 0 ? ` Nog te betalen rente tot ${nlDag(rB.laatste)}: ${geldTekst(rB.rente_c)} in plaats van ${geldTekst(rA.rente_c)} — ${geldTekst(rA.rente_c - rB.rente_c)} minder.` : ''}`);
          const v = delenVan(B, op).map((d) => d.v).pop();
          if (ren != null && ren > 0 && v && v.vorm === 'annuitair' && rA.termijn_c) {
            const zt = zelfdeTermijn(na, rA.termijn_c, ren, v.periode_mnd || 1);
            if (zt) { g.zelfde_termijn = Object.assign({ termijn_c: rA.termijn_c }, zt); z(`Houd je de termijn gelijk (${geldTekst(rA.termijn_c)}), dan ben je ${rA.termijnen - zt.termijnen} termijnen eerder klaar en betaal je nog ${geldTekst(zt.rente_c)} rente: ${geldTekst(rA.rente_c - zt.rente_c)} minder. Dat spreek je af met een addendum.`, 'berekening HoldingLener (annuïteit, rente per termijn op de cent)'); }
          }
        } else if (ren != null && ren > 0) {
          g.rente_per_jaar_minder_c = rond(bedrag_c * ren / 100);
          nz(`Zonder vast schema scheelt het ± ${geldTekst(g.rente_per_jaar_minder_c)} rente per jaar (${String(ren).replace('.', ',')}% over ${geldTekst(bedrag_c)})${A.soort === 'rekening-courant' ? '; bij je rekening-courant hangt de rente af van de rekenregel in de overeenkomst (gemiddelde stand of per dag)' : ''}.`, 'berekening HoldingLener');
        }
        if (A.soort === 'rekening-courant') {
          const gr = normOp(N, 'vast:rc_grens', op.slice(0, 7)), h = hoogsteStand(A, op.slice(0, 4), dag);
          if (h && h.bedrag_c > gr.waarde) z(`De grens van ${geldTekst(gr.waarde)} gaat over de hoogste stand van het jaar: die was ${geldTekst(h.bedrag_c)} (${nlDag(h.op)}), dus over ${op.slice(0, 4)} blijft rente verschuldigd. ${na <= gr.waarde ? `Met dit saldo kan de rekening-courant in ${Number(op.slice(0, 4)) + 1} onder de grens blijven, als hij het hele jaar niet hoger komt.` : `Ook na deze aflossing staat hij nog ${geldTekst(na - gr.waarde)} boven de grens.`}`, gr.bron);
          else z(na <= gr.waarde ? `Na deze aflossing staat hij ${geldTekst(gr.waarde - na)} onder de grens van ${geldTekst(gr.waarde)}.` : `Na deze aflossing staat hij nog ${geldTekst(na - gr.waarde)} boven de grens van ${geldTekst(gr.waarde)}.`, gr.bron);
        }
        const gp = w0.partijen.get(A.gever), np = w0.partijen.get(A.nemer);
        if (gp && np && BV_POS.has(gp.positie) && PRIVE_POS.has(np.positie)) {
          const ge = normOp(N, 'vast:excessief', op.slice(0, 7)), e0 = excessief(w0, op), e1 = excessief(w1, op);
          z(`Je schulden aan je eigen bv's gaan van ${geldTekst(e0)} naar ${geldTekst(e1)} (grens excessief lenen op 31-12: ${geldTekst(ge.waarde)}).`, ge.bron);
        }
        if (A.soort === 'woninglening') nz('Je eigenwoningschuld wordt lager, en daarmee ook de rente die je in je aangifte aftrekt; hoeveel dat netto scheelt, hangt af van je hele aangifte.', BRON.woning);
        z('Boekhouding: een aflossing raakt alleen de balans, niet de winst. Doe je het echt, leg het dan vast met Aflossing in de lening.');
        return { ok: true, soort, op, bedrag_c, lening: { id: A.id, naam: A.naam }, getallen: g, regels: u, telt: false };
      }
      // dividend
      const w0 = wereldMet([]);
      // review Codex ZOU 1: een opgegeven lening die niet bestaat = 404 (nooit stil een andere kiezen)
      let R = null;
      if (x.lening != null && x.lening !== '') { R = w0.leningen.get(String(x.lening)) || null; if (!R) throw new Fout(404, 'deze lening staat niet in het register'); }
      else R = Array.from(w0.leningen.values()).find((L) => watAlsKan(L, w0.partijen).dividend === true) || null;
      if (!R) throw new Fout(404, 'geen lopende rekening-courant van de Holding met jou in het register');
      const kanD = watAlsKan(R, w0.partijen).dividend;
      if (kanD !== true) throw new Fout(400, kanD);
      const stand = leningSaldo(R, op).bedrag_c;
      if (stand == null) throw new Fout(400, 'de stand van de rekening-courant is niet bekend; dan valt er niets uit te rekenen');
      const DIV = divVoor(op.slice(0, 4));   // wv4862: de tarieven van het jaar van uitkeren
      const dbel = rond(bedrag_c * DIV.dbel_pct / 100), netto = bedrag_c - dbel;
      const verrekend = Math.min(netto, Math.max(stand, 0)), uit = netto - verrekend, na = stand - verrekend;
      const box2 = rond(Math.min(bedrag_c, DIV.box2_grens_c) * DIV.box2_laag_pct / 100 + Math.max(0, bedrag_c - DIV.box2_grens_c) * DIV.box2_hoog_pct / 100);
      const v = delenVan(R, op).map((d) => d.v).pop(), ren = v ? renteGetal(v.rente) : null;
      const gr = normOp(N, 'vast:rc_grens', op.slice(0, 7)), h = hoogsteStand(R, op.slice(0, 4), dag);
      const kand = { id: 2e9, staat: 'bevestigd', soort: 'aflossing', op, lening: R.id, bedrag_c: verrekend, geheel: 0, gegevens: { bank: false }, reden: 'wat-als dividend', gemaakt_op: tijd, gemaakt_door: 'david', betekenis: [] };
      const w1 = verrekend > 0 ? wereldMet([kand]) : w0;
      const ge = normOp(N, 'vast:excessief', op.slice(0, 7)), e0 = excessief(w0, op), e1 = excessief(w1, op);
      // review Codex MOET 1: de tarieven zijn van ${DIV.jaar}; een ander jaar = niet zeker (nog niet nagelezen)
      const ditJaar = DIV.zeker, jaarNz = ditJaar ? '' : ` (tarieven van ${DIV.jaar}; voor ${op.slice(0, 4)} nog niet nagelezen)`;
      (ditJaar ? z : nz)(`De Holding keert ${geldTekst(bedrag_c)} dividend uit op ${nlDag(op)}. Ze houdt ${DIV.dbel_pct}% dividendbelasting in (${geldTekst(dbel)}) en draagt die binnen een maand af; er blijft ${geldTekst(netto)} voor jou${jaarNz}.`, DIV.bron_db);
      z(verrekend > 0 ? `Verrekend met ${R.naam}: de stand gaat van ${geldTekst(stand)} naar ${geldTekst(na)}${uit > 0 ? `; de rest, ${geldTekst(uit)}, krijg je uitbetaald` : ''}. Er gaat geen geld over de bank voor het verrekende deel.`
        : `${R.naam} staat niet in jouw nadeel (${geldTekst(stand)}): er valt niets te verrekenen; je krijgt ${geldTekst(netto)} uitbetaald.`);
      // review Codex MOET 2: het bedrag hangt af van ander box 2-inkomen en de partnerverdeling → altijd niet zeker, met de aanname erbij
      nz(`Box 2${ditJaar ? ` (${DIV.jaar})` : jaarNz}: ${DIV.box2_laag_pct.toString().replace('.', ',')}% tot ${geldTekst(DIV.box2_grens_c)}, daarboven ${DIV.box2_hoog_pct}%. Als dit dividend je enige box 2-inkomen in ${op.slice(0, 4)} is: ${geldTekst(box2)}; de ingehouden ${geldTekst(dbel)} verreken je als voorheffing, dus in je aangifte komt er ± ${geldTekst(box2 - dbel)} bij. Heb je dat jaar ander box 2-inkomen, dan kan meer onder de ${DIV.box2_hoog_pct}% vallen.`, DIV.bron_ab);
      nz('Met Cynthia als fiscale partner mag je het box 2-inkomen verdelen; of dat hier voordeel geeft, hangt af van jullie andere box 2-inkomen.', DIV.bron_ab);
      if (ren != null && ren > 0 && verrekend > 0) nz(`Rente op de rekening-courant: ${String(ren).replace('.', ',')}% over ${geldTekst(verrekend)} minder is ± ${geldTekst(rond(verrekend * ren / 100))} per jaar. Rekent je overeenkomst over de gemiddelde stand van 1 januari en 31 december, dan scheelt het over ${op.slice(0, 4)} de helft daarvan.`, 'berekening HoldingLener');
      if (h && h.bedrag_c > gr.waarde) z(`De grens van ${geldTekst(gr.waarde)} gaat over de hoogste stand van het jaar (${geldTekst(h.bedrag_c)} op ${nlDag(h.op)}): over ${op.slice(0, 4)} blijft rente verschuldigd. ${na <= gr.waarde ? `Na de verrekening kan hij in ${Number(op.slice(0, 4)) + 1} onder de grens blijven, als hij het hele jaar niet hoger komt.` : `Ook daarna staat hij nog ${geldTekst(na - gr.waarde)} boven de grens.`}`, gr.bron);
      else z(na <= gr.waarde ? `Daarna staat hij ${geldTekst(gr.waarde - na)} onder de grens van ${geldTekst(gr.waarde)}.` : `Daarna staat hij nog ${geldTekst(na - gr.waarde)} boven de grens van ${geldTekst(gr.waarde)}.`, gr.bron);
      z(`Je schulden aan je eigen bv's gaan van ${geldTekst(e0)} naar ${geldTekst(e1)} (grens excessief lenen op 31-12: ${geldTekst(ge.waarde)}).`, ge.bron);
      z('Uitkeren mag alleen uit het vrije eigen vermogen, en het bestuur keurt de uitkering pas goed als de Holding daarna haar opeisbare schulden kan blijven betalen (uitkeringstoets). Jij besluit als aandeelhouder en als bestuurder; leg beide besluiten op papier.', DIV.bron_bw);
      z('Boekhouding: het dividend gaat uit het eigen vermogen van de Holding, niet uit de winst; de vordering op jou wordt kleiner met het verrekende deel.');
      return { ok: true, soort, op, bedrag_c, lening: { id: R.id, naam: R.naam }, getallen: { bruto_c: bedrag_c, dividendbelasting_c: dbel, netto_c: netto, stand_voor_c: stand, verrekend_c: verrekend, uitbetaald_c: uit, stand_na_c: na,
        box2_c: box2, box2_bij_c: box2 - dbel, box2_aanname: 'enige box 2-inkomen dat jaar, geen partnerverdeling', tarief_jaar: DIV.jaar, tarief_zeker: ditJaar, excessief_voor_c: e0, excessief_na_c: e1, grens_c: gr.waarde, hoogste: h }, regels: u, telt: false };
    }, false);
  }
  // wv4448: de kwijtingsverklaring bij een kwijtschelding als eigen stuk (pdf en Word in Bestanden), Nederlands of Engels; beide tekenen
  function kwijtingVan(idIn, taalIn) {
    const id = Number(idIn), taal = taalIn === 'en' ? 'en' : 'nl';
    if (!Number.isInteger(id) || id <= 0) throw new Fout(400, 'welke kwijtschelding?');
    if (!contractMaker || typeof contractMaker.kwijting !== 'function') throw new Fout(404, 'de kwijtingsverklaring zit niet in deze versie van de pod');
    bijwerken();
    const w = wereld(true);
    const g = w.gebeurtenissen.find((y) => y.id === id);
    if (!g || g.soort !== 'kwijtschelding') throw new Fout(404, 'deze kwijtschelding bestaat niet');
    if (g.staat === 'teruggedraaid') throw new Fout(400, 'deze kwijtschelding is teruggedraaid');
    const W = g.staat === 'bevestigd' ? wereld(false) : w;
    const L = W.leningen.get(g.lening) || w.leningen.get(g.lening);
    if (!L) throw new Fout(404, 'de lening staat niet (meer) in het register');
    const eff = W.toepassing.effect.get(g.id) || {};
    const per = (eff.per || [])[0] || {};
    const kant = (pid) => {
      const p = W.partijen.get(pid);
      const gg = metDb((db) => (db ? gegevensVan(db, p) : null), false) || {};
      const vorm = gg.vorm || partijVorm(p);
      const naam = String(gg.naam || '').trim() || (p ? p.naam : '');
      const naam2 = gg.naam2 || null;
      return { naam, naam2, vorm: (vorm === 'echtpaar' || vorm === 'personen') && !naam2 ? 'persoon' : vorm, vertegenwoordiger: gg.vertegenwoordiger || (vorm === 'bv' || vorm === 'bedrijf' || vorm === 'maatschap' ? (taal === 'en' ? 'its director' : 'de bestuurder') : null) };
    };
    const c = contractMaker.kwijting({ taal, gever: kant(L.gever), nemer: kant(L.nemer), lening: L.naam, nummer: (L.nieuw && L.nieuw.nummer) || null, geheel: !!g.geheel,
      bedrag_c: g.geheel ? (eff.kwijt_c || per.voor_c) : g.bedrag_c, valuta: L.valuta, op: g.op, openstaand_c: per.voor_c != null ? per.voor_c + (L.afgeboekt_c || 0) : null, vandaag: vandaagVan(), proef: g.staat === 'proef' });
    if (c.ontbreekt.length) throw new Fout(400, 'de verklaring is nog niet compleet: ' + c.ontbreekt.join(', '));
    return { md: c.md, naam: c.titel.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 110) };
  }
  // wv4448: de stand van de woninglening voor Vastgoed (één bron): zelfde rekenweg als het scherm, in euro's zoals woning-bron.holdingLening
  function woningStand(dagIn) {
    bijwerken();
    const dag = isoGoed(String(dagIn || '')) ? String(dagIn) : vandaagVan();
    const w = wereld(false);
    const L = w.leningen.get('woninglening') || Array.from(w.leningen.values()).find((y) => y.soort === 'woninglening' && LOPEND.has(y.status));
    if (!L) return null;
    // review Codex MOET 3: een beëindigde woninglening (afgelost, kwijtgescholden …) is stand 0, geen ontbrekende bron (anders de oude vault-stand)
    // review ronde 2: vóór het einde rekent hij alsof hij nog loopt (zoals de rapporten), pas vanaf het einde stand 0
    let s;
    if (!LOPEND.has(L.status)) {
      const eind = L.verloop.map((x) => x.op).filter(isoGoed).sort().pop() || null, v0 = L.voorwaarden[0] || {};   // het einde = de laatste beweging
      if (!eind || dag >= eind) return { hoofdsom: v0.hoofdsom_c != null ? v0.hoofdsom_c / 100 : null, ingang: v0.vanaf || null, rente_pct: renteGetal(v0.rente), stand: 0, stand_op: eind, stand_bron: L.status, bron: 'HoldingLener', lening: L.id };
      s = leningSaldo(Object.assign({}, L, { status: 'lopend' }), dag);
    } else s = leningSaldo(L, dag);
    if (s.bedrag_c == null) return null;
    const v = L.voorwaarden.filter((y) => y.vanaf <= dag).sort((a, b) => (a.vanaf < b.vanaf ? -1 : 1));
    const eerste = v[0] || L.voorwaarden[0] || {}, nu0 = v[v.length - 1] || eerste;
    const bron = String(s.bron || s.soort || '');
    return { hoofdsom: eerste.hoofdsom_c != null ? eerste.hoofdsom_c / 100 : null, ingang: eerste.vanaf || null, rente_pct: renteGetal(nu0.rente), stand: s.bedrag_c / 100, stand_op: s.op || null,
      stand_bron: (/jaarrekening (\d{4})/.exec(bron) || [])[0] || (s.soort === 'schema' ? 'schema' : bron.slice(0, 60)) || null, bron: 'HoldingLener', lening: L.id };
  }
  // ── wv4446 (fase 6, plan v2 § 5): rapporten voor de boekhouder. holdinglener-rapport.js rekent met de functies van het scherm op dezelfde
  // wereld (register + bevestigde gebeurtenissen + bank); hier alleen de invoer toetsen en de wereld klaarzetten. Alleen lezen.
  // b: { soort, positie, jaar, lening?, jr? (jaarrekeningposten uit de financiële databank, door de pod opgehaald), jr_fout? }
  const rapportMaker = (() => { try { return require(path.join(__dirname, 'holdinglener-rapport.js')); } catch (e) { return null; } })();
  function rapportInvoer(b) {
    const x = b && typeof b === 'object' ? b : {};
    const soort = String(x.soort || '');
    if (!rapportMaker || !rapportMaker.RAPPORTEN[soort]) throw new Fout(400, 'soort is een van: ' + Object.keys(rapportMaker ? rapportMaker.RAPPORTEN : {}).join(', '));
    const dag = vandaagVan(), nuJaar = Number(dag.slice(0, 4));
    const jaar = x.jaar === undefined || x.jaar === null || x.jaar === '' ? (soort === 'stand' ? nuJaar : nuJaar - 1) : Number(x.jaar);
    if (!Number.isInteger(jaar) || jaar < 2015 || jaar > nuJaar) throw new Fout(400, `jaar tussen 2015 en ${nuJaar}`);
    let positie = String(x.positie || (soort === 'aangifte' ? 'prive' : ''));
    if (!POSITIE_IDS.has(positie)) throw new Fout(400, 'positie is een van: ' + POSITIES.map((p) => p.id).join(', '));
    const lening = x.lening === undefined || x.lening === null || x.lening === '' ? null : String(x.lening);
    if (lening !== null && !/^[a-z0-9-]{1,60}$/.test(lening)) throw new Fout(400, 'lening (id) ongeldig');
    // wv4449: de leningenstand op één peildatum (standaard vandaag in dit jaar, anders 31-12 van het jaar)
    const op = soort === 'stand' ? peilDag(x.op, jaar === nuJaar ? dag : `${jaar}-12-31`) : null;
    return { soort, jaar: op ? Number(op.slice(0, 4)) : jaar, positie, lening, dag, op, fin: rapportMaker.FIN_ENT[positie] || null };
  }
  // wv4449: een peildatum uit de app; tussen 1-1-2015 en tien jaar vooruit (een saldo in de toekomst volgt het schema)
  function peilDag(x, standaard) {
    if (x === undefined || x === null || x === '') return standaard;
    const op = String(x), nuJaar = Number(vandaagVan().slice(0, 4));
    if (!isoGoed(op) || op < '2015-01-01' || Number(op.slice(0, 4)) > nuJaar + 10) throw new Fout(400, `peildatum als jjjj-mm-dd tussen 2015 en ${nuJaar + 10}`);
    return op;
  }
  // wv4449: het saldo van elke lening en de totalen per positie op één peildatum, met de rekenweg van de rapporten (een afgesloten lening telt
  // vóór haar einde mee, een lening die nog niet liep niet). Alleen lezen.
  function peil(b) {
    if (!rapportMaker) throw new Fout(404, 'de peildatum zit niet in deze versie van de pod');
    const dag = vandaagVan(), op = peilDag(b && b.op, dag);
    return Object.assign({ ok: true, vandaag: dag }, rapport({ soort: '_peil', positie: 'groep', jaar: Number(op.slice(0, 4)), op }, true));
  }
  function rapport(b, intern) {
    const inv = intern ? Object.assign({ dag: vandaagVan(), lening: null }, b) : rapportInvoer(b);
    bijwerken();
    const W0 = wereld(false), Wb = wereld(false);
    const bank = metBankstand(Wb.leningen);
    if (inv.lening && !W0.leningen.has(inv.lening)) throw new Fout(404, 'deze lening staat niet in het register');
    let kop = null;
    try { kop = koppeling(Wb.partijen, Wb.leningen, inv.dag); } catch (e) { kop = null; }   // de bank is een aanvulling
    rcStanden(kop, Wb.leningen); rcStanden(kop, W0.leningen);
    const N = metDb((db) => normenLees(db), false);
    const jr = Array.isArray(b && b.jr) ? b.jr : null;
    return rapportMaker.maak(Object.assign({}, inv, { W0, Wb: bank && bank.ok ? Wb : null, bankOp: bank && bank.ok ? bank.op : null, kop, N, jr,
      jrFout: b && b.jr_fout ? String(b.jr_fout).slice(0, 120) : null, H: { leningSaldo, schemaSamen, delenVan, hoogsteStand, kantVan, LOPEND, POSITIES, normOp, regelVan } }));
  }
  const rapportSoorten = () => (rapportMaker ? Object.entries(rapportMaker.RAPPORTEN).map(([id, naam]) => ({ id, naam })) : []);
  function info() {   // alleen aantallen, nooit een naam of bedrag (voor /health)
    try {
      return metDb((db) => {
        if (!db) return { aan: true, leningen: 0, startvulling: fs.existsSync(startPad) };
        return { aan: true, leningen: db.prepare('SELECT COUNT(*) AS n FROM lening').get().n, partijen: db.prepare('SELECT COUNT(*) AS n FROM partij').get().n,
          logboek: db.prepare('SELECT COUNT(*) AS n FROM logboek').get().n, startvulling: fs.existsSync(startPad),
          bank: { handmatig: db.prepare('SELECT COUNT(*) AS n FROM bank_handmatig WHERE weg_op IS NULL').get().n, gemeld: db.prepare('SELECT COUNT(*) AS n FROM bank_melding').get().n },
          gebeurtenissen: heeftTabel(db, 'gebeurtenis') ? Object.fromEntries(db.prepare('SELECT staat, COUNT(*) AS n FROM gebeurtenis GROUP BY staat').all().map((x) => [x.staat, x.n])) : {},
          nieuw: heeftTabel(db, 'nieuw') ? Object.fromEntries(db.prepare('SELECT staat, COUNT(*) AS n FROM nieuw GROUP BY staat').all().map((x) => [x.staat, x.n])) : {},
          rente: heeftTabel(db, 'rentenorm') ? Object.assign(Object.fromEntries(db.prepare('SELECT staat, COUNT(*) AS n FROM rentenorm GROUP BY staat').all().map((x) => [x.staat, x.n])),
            { ecb_maand: (db.prepare("SELECT MAX(maand) AS m FROM rentenorm WHERE staat = 'meting'").get() || {}).m || null, ecb_ok: metaLees(db, 'ecb_ok'), ecb_mislukt: Number(metaLees(db, 'ecb_mislukt') || 0) }) : null };
      }, false);
    } catch (e) { return { aan: true, fout: true }; }
  }
  return { app, gesprek, info, vul, bijwerken, overzicht, leningDetail, peil, ronde, gemeld, gesloten, handmatig, gebeurtenis, notitie, nieuw, contractVan, agendaRijen, agendaGezet, adresLokaal, watAls, kwijtingVan, woningStand,
    ecbNodig, ecbBij, ecbMislukt, ecbStand, renteRonde, renteGemeld, renteGesloten, boxGemeld, normVoorstel, normBesluit, normen, rapport, rapportInvoer, rapportSoorten };
}

module.exports = { maak, schemaDeel, schemaSaldo, annuiteit, leningSaldo, eerstvolgende, hoogsteStand, schemaSamen, schemaVoorScherm, positieOverzicht, kantVan,
  controleer, centen, maandPlus, dagenTussen, fnv, Fout, POSITIES, KRING, SCHEMA_VERSIE,
  ecbLees, ecbVerzoeken, ECB_REEKS, NORM_DEF, normenVan, normOp, bandSoort, bandVoor, oordeelVan, renteVan, renteSeinen, renteKaart, renteVoorInvoer,
  koppel, stipVan, postenVan, roodKaart, werkdagPlus, ibanNorm, maskeer, bankPools,
  pasToe, schemaKeten, actiesVan, betekenisVan, routesOninbaar, GEB_SOORTEN, delenVan, LOPEND, bijKan, bijVoorstel, watAlsKan, zelfdeTermijn, DIV, DIV_JAAR, divVoor };
