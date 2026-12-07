'use strict';
/*
 * Facturen-app — opslag op de pod (wv824, F1c, 22-10-2026; bouwplan vault "01_Ontwikkeling/Facturen-app - bouwplan (App, 22-10-2026).md"
 * § 4.1, § 4.2 en § 7; datamodel uit ontwerp v2 § 4.4 in /opt/data/mk-scripts/facturen/overdracht-2210/bouwplan.md).
 *
 * SQLite (node:sqlite) in /opt/data/facturen/facturen.sqlite (600, WAL; map 700), stukken in stukken/<sha256[0:2]>/<sha256> (map 700,
 * bestand 600), back-ups in backup/ (VACUUM INTO, 14 dagen). Het schema staat in genummerde migraties; een migratie verandert nooit meer
 * nadat hij is uitgerold (een wijziging wordt een nieuwe migratie).
 *
 * De database dwingt zelf af wat nooit mag, ook als de code een fout maakt:
 * - Privé gaat nooit naar de boekhouder: entiteit prive heeft geen boekhoud- of afschriftadres (CHECK); een opdracht voor prive kan niet
 *   bestaan (CHECK); een factuur onderweg naar de boekhouder heeft een entiteit die niet prive is (CHECK); een triggerpaar houdt
 *   opdracht.entiteit gelijk aan de entiteit van de factuur of het afschrift (insert én update, ook van de factuur of de rekening).
 * - Het doeladres van een opdracht is het adres uit de entiteitentabel, nooit iets anders (trigger).
 * - Een opdracht is na het aanmaken onveranderlijk in wat er verstuurd wordt (doel, bijlagen, vingerafdruk, sleutel); hooguit één levende
 *   opdracht per factuur of afschrift, en een verstuurde factuur krijgt nooit een tweede.
 * - Een document is hooguit één factuur (splitsen bestaat niet); een factuur heeft precies één entiteit (één kolom).
 * - Regels van een rekening met controle 0 (Privé) worden nooit als regel opgeslagen; POT-regels houden alleen_eigenaar (trigger), en een
 *   alleen-eigenaar-regel (POT, historie; personeel sinds wv945 niet meer) wordt dat nooit meer af (wv944). Het ruwe bankbestand bewaren we sinds wv944 wél als
 *   bron in bankbron/ (Davids keuze 23-10-2026), nooit via een route te zien.
 * - Een praktijkmanager kan niet aan Privé gekoppeld worden (trigger). Het auditlog is alleen-toevoegen (trigger).
 * - Geen kolom voor factuurtekst of mailtekst: alleen velden, besluitrijen en audit.
 *
 * Geen netwerk- of procesmodule (CI-poort in .github/workflows/build.yml): versturen doet de koerier (F4), routes doet facturen.js (F2).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const K = require('./facturen-kern.js');

const BESTAND = 'facturen.sqlite';
const MAX_STUK = 20 * 1024 * 1024;
const BACKUP_DAGEN = 14;
const SHA_RE = /^[0-9a-f]{64}$/;
const ID_RE = /^[0-9a-f]{16}$/;
const WACHT = new Int32Array(new SharedArrayBuffer(4));   // voor een korte synchrone pauze (Atomics.wait)

class DbFout extends Error {
  constructor(code, uitleg) { super(uitleg || code); this.code = code; this.uitleg = uitleg || code; }
}

// ───────────────────────────── schema (genummerde migraties) ─────────────────────────────
// De lijsten staan hier bevroren (een migratie verandert nooit); de toets vergelijkt ze met facturen-kern.js en facturen-bank.js.
// formaat: M1 maakte de tabellen met FORMAAT_V1; migratie 5 (wv1299) verruimt die CHECKs met triodos_csv. L.formaat is de huidige lijst.
const FORMAAT_V1 = ['ing_csv', 'abn_tab', 'abn_mt940', 'bankluis'];
// signaal: M1 maakte de tabel met SIGNAAL_V1; migratie 10 (wv1415) verruimt die CHECK met teruggeboekt (SIGNAAL_V10), migratie 11 (wv1326)
// met afwijkend_bedrag. L.signaal is de huidige lijst.
const SIGNAAL_V1 = ['geen_factuur', 'dubbel_betaald', 'dubbele_factuur', 'verzending_mislukt', 'incasso_niet_gezien', 'te_betalen_niet_betaald',
  'ingevoerd_niet_gezien', 'onbekend_iban', 'mogelijk_dubbel_geupload'];
const SIGNAAL_V10 = SIGNAAL_V1.concat(['teruggeboekt']);
const SIGNAAL_V11 = SIGNAAL_V10.concat(['afwijkend_bedrag']);
// wv2293: DocPlan § 8.1 vaste controle rooster ↔ betaling (docplan-controle.js), migratie 17
const SIGNAAL_V17 = SIGNAAL_V11.concat(['dienst_zonder_betaling', 'betaling_zonder_dienst', 'roosternaam_zonder_koppeling']);
// wv2297: DocPlan § 4.2 factuurtoets (werkdagen op een waarnemersfactuur ↔ rooster; docplan-controle.js), migratie 18
const SIGNAAL_V18 = SIGNAAL_V17.concat(['factuur_dagen_afwijkend']);
const SIGNAAL_V30 = SIGNAAL_V18.concat(['rekening_onbekend']);   // wv3898: DocPlan, bekende waarnemer op een onbekende rekening
// wv2244: categorie 'winstvoorschot' erbij (M16); M1 houdt de oorspronkelijke lijst, M16 verruimt de CHECK
const CATEGORIE_V1 = ['loon', 'loonheffing', 'btw', 'belasting', 'declaraties', 'rekening_courant', 'eigen_overboeking', 'bankkosten', 'creditcard',
  'prive_opname', 'abonnement_zonder_factuur', 'subsidie', 'rente', 'overig'];
const CATEGORIE_V16 = CATEGORIE_V1.concat(['winstvoorschot']);
// factuur.status: M1 maakte de tabel met STATUS_V1; migratie 25 (wv3074) verruimt die CHECK met concept_verwijderd. L.status is de huidige lijst.
const STATUS_V1 = ['te_beoordelen', 'geen_factuur', 'dubbel', 'in_wachtrij', 'prive_archief', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'verzending_mislukt'];
const STATUS_V25 = STATUS_V1.concat(['concept_verwijderd']);
const STATUS_V34 = STATUS_V25.concat(['met_de_hand']);   // wv4490: migratie 34
const BRON_V34 = "soort IN ('verzamelpostvak','upload','bankluis','intake','bonjacht','met_de_hand')";   // wv4490: migratie 34 (bron van Davids eigen verzonden mail)
const L = {
  status: STATUS_V34,
  onderweg: ['in_wachtrij', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'verzending_mislukt'],
  betaalspoor: ['te_betalen', 'ingevoerd', 'incasso_verwacht', 'betaald_vooraf', 'betaald_gezien'],
  betaalwijze: ['zelf', 'incasso', 'betaald', 'onbekend'],
  opdrachtStatus: ['wacht', 'opgehaald', 'gelukt', 'mislukt', 'geweigerd', 'teruggedraaid'],
  besluitBron: ['anker', 'leverancier', 'regel', 'bank', 'model', 'mens'],
  formaat: ['ing_csv', 'abn_tab', 'abn_mt940', 'triodos_csv', 'bankluis'],
  categorie: CATEGORIE_V16,
  signaal: SIGNAAL_V30,
};
const IN = (l) => '(' + l.map((x) => "'" + x + "'").join(',') + ')';
const ID = (k) => 'CHECK (length(' + k + ') = 16 AND ' + k + " NOT GLOB '*[^0-9a-f]*')";
const SHA = (k) => 'CHECK (length(' + k + ') = 64 AND ' + k + " NOT GLOB '*[^0-9a-f]*')";
const BOOL = (k) => 'CHECK (' + k + ' IN (0,1))';
const JSONL = (k) => 'CHECK (json_valid(' + k + ") AND json_type(" + k + ") = 'array')";
const JSONO = (k) => 'CHECK (' + k + ' IS NULL OR json_valid(' + k + '))';
const DATUM = (k) => 'CHECK (' + k + ' IS NULL OR ' + k + " GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')";
const ADRES = (k) => 'CHECK (' + k + ' IS NULL OR (length(' + k + ') BETWEEN 3 AND 254 AND ' + k + " LIKE '%_@_%' AND " + k + " NOT GLOB '*[ ,;<>]*'))";
const IBAN = (k) => 'CHECK (' + k + ' IS NULL OR (length(' + k + ') BETWEEN 15 AND 34 AND ' + k + " NOT GLOB '*[^A-Z0-9]*'))";
// Een opdracht "leeft" zolang hij nog verstuurd kan worden of verstuurd is (mislukt met poging < 3 komt nog een keer mee).
const LEVEND = "(status IN ('wacht','opgehaald','gelukt') OR (status = 'mislukt' AND poging < 3))";

const M1 = `
CREATE TABLE meta (sleutel TEXT PRIMARY KEY, waarde TEXT);

CREATE TABLE entiteit (
  sleutel TEXT PRIMARY KEY CHECK (length(sleutel) BETWEEN 2 AND 32 AND sleutel NOT GLOB '*[^a-z_]*'),
  naam TEXT NOT NULL, naam_kort TEXT, aliassen TEXT NOT NULL DEFAULT '[]' ${JSONL('aliassen')},
  fin_code TEXT, kvk TEXT, btw TEXT,
  actief INTEGER NOT NULL DEFAULT 1 ${BOOL('actief')},
  boekhoud_doel TEXT ${ADRES('boekhoud_doel')},
  boekhoud_route TEXT CHECK (boekhoud_route IS NULL OR boekhoud_route IN ('exact','mail')),
  afschrift_doel TEXT ${ADRES('afschrift_doel')},
  -- Privé gaat nooit naar de boekhouder: geen adres, geen route
  CHECK (sleutel <> 'prive' OR (boekhoud_doel IS NULL AND afschrift_doel IS NULL AND boekhoud_route IS NULL))
);

CREATE TABLE rekening (
  id TEXT PRIMARY KEY ${ID('id')},
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel),
  iban TEXT NOT NULL UNIQUE ${IBAN('iban')},
  bank TEXT CHECK (bank IS NULL OR bank IN ('ABN','ING')),
  bank_formaat TEXT NOT NULL CHECK (bank_formaat IN ${IN(FORMAAT_V1)}),
  bankluis_rek TEXT,
  afschrift_doorsturen INTEGER NOT NULL DEFAULT 0 ${BOOL('afschrift_doorsturen')},
  controle INTEGER NOT NULL ${BOOL('controle')},
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  waarschuw_na_dagen INTEGER NOT NULL DEFAULT 5 CHECK (waarschuw_na_dagen > 0),
  rood_na_dagen INTEGER NOT NULL DEFAULT 10 CHECK (rood_na_dagen >= waarschuw_na_dagen),
  laatste_invoer_op TEXT,
  CHECK ((bank_formaat = 'bankluis') = (bankluis_rek IS NOT NULL))
);

CREATE TABLE gebruiker (
  id TEXT PRIMARY KEY ${ID('id')},
  email TEXT UNIQUE, naam TEXT,
  ingang TEXT NOT NULL CHECK (ingang IN ('app','fac')),
  rol TEXT NOT NULL CHECK (rol IN ('eigenaar','praktijkmanager')),
  mag_bevestigen INTEGER NOT NULL DEFAULT 1 ${BOOL('mag_bevestigen')},
  actief INTEGER NOT NULL DEFAULT 1 ${BOOL('actief')}
);
CREATE TABLE gebruiker_entiteit (
  gebruiker TEXT NOT NULL REFERENCES gebruiker(id) ON DELETE CASCADE,
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel),
  PRIMARY KEY (gebruiker, entiteit)
);

CREATE TABLE bron (
  id TEXT PRIMARY KEY ${ID('id')},
  soort TEXT NOT NULL CHECK (soort IN ('verzamelpostvak','upload','bankluis')),
  naam TEXT NOT NULL UNIQUE,
  actief INTEGER NOT NULL DEFAULT 0 ${BOOL('actief')}
);
CREATE TABLE bron_ronde (
  id INTEGER PRIMARY KEY,
  bron TEXT NOT NULL REFERENCES bron(id),
  start TEXT NOT NULL, eind TEXT,
  ok INTEGER CHECK (ok IS NULL OR ok IN (0,1)),
  aantallen TEXT ${JSONO('aantallen')}, fouten TEXT ${JSONO('fouten')}, niet_gelezen TEXT ${JSONO('niet_gelezen')}
);

CREATE TABLE bericht (
  id TEXT PRIMARY KEY ${ID('id')},
  bron TEXT NOT NULL REFERENCES bron(id),
  message_id TEXT NOT NULL, draad_id TEXT,
  afzender TEXT CHECK (afzender IS NULL OR length(afzender) <= 320),
  onderwerp TEXT CHECK (onderwerp IS NULL OR length(onderwerp) <= 300),
  datum_lokaal TEXT, bron_link TEXT CHECK (bron_link IS NULL OR length(bron_link) <= 500),
  ontvangen_op TEXT NOT NULL,
  UNIQUE (bron, message_id)
);

CREATE TABLE document (
  id TEXT PRIMARY KEY ${ID('id')},
  sha256 TEXT NOT NULL UNIQUE ${SHA('sha256')},
  bericht TEXT REFERENCES bericht(id),
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 255),
  mime TEXT CHECK (mime IS NULL OR length(mime) <= 100),
  bytes INTEGER CHECK (bytes IS NULL OR bytes BETWEEN 0 AND ${MAX_STUK}),
  soort TEXT NOT NULL CHECK (soort IN ('pdf','ubl','afbeelding','mt940','overig')),
  tekstlaag INTEGER CHECK (tekstlaag IS NULL OR tekstlaag IN (0,1)),
  patientkenmerk INTEGER NOT NULL DEFAULT 0 ${BOOL('patientkenmerk')},
  te_lezen INTEGER NOT NULL DEFAULT 0 ${BOOL('te_lezen')},
  geupload_door TEXT,
  aangemaakt_op TEXT NOT NULL
);

CREATE TABLE leverancier (
  id TEXT PRIMARY KEY ${ID('id')},
  naam TEXT NOT NULL CHECK (length(naam) BETWEEN 1 AND 200),
  genormaliseerd TEXT NOT NULL,
  domeinen TEXT NOT NULL DEFAULT '[]' ${JSONL('domeinen')},
  kvk TEXT, btw TEXT,
  standaard_entiteit TEXT REFERENCES entiteit(sleutel),
  standaard_betaalwijze TEXT CHECK (standaard_betaalwijze IS NULL OR standaard_betaalwijze IN ('zelf','incasso','betaald')),
  mediaan TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(mediaan) AND json_type(mediaan) = 'object'),
  alleen_portaal INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_portaal')},
  incassant_ids TEXT NOT NULL DEFAULT '[]' ${JSONL('incassant_ids')},
  incasso_tolerantie_pct REAL CHECK (incasso_tolerantie_pct IS NULL OR incasso_tolerantie_pct BETWEEN 0 AND 100),
  aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT
);
-- bekende IBAN's, alleen na een menselijk oordeel (Nagebeld): wie en wanneer zijn verplicht
CREATE TABLE leverancier_iban (
  leverancier TEXT NOT NULL REFERENCES leverancier(id),
  iban TEXT NOT NULL ${IBAN('iban')},
  toegevoegd_door TEXT NOT NULL, toegevoegd_op TEXT NOT NULL,
  PRIMARY KEY (leverancier, iban)
);

CREATE TABLE tekstanker (
  id INTEGER PRIMARY KEY,
  tekst TEXT NOT NULL UNIQUE CHECK (length(tekst) BETWEEN 3 AND 200),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel),
  actief INTEGER NOT NULL DEFAULT 1 ${BOOL('actief')},
  aangemaakt_door TEXT, aangemaakt_op TEXT
);
CREATE TABLE geen_factuur (
  id INTEGER PRIMARY KEY,
  patroon TEXT NOT NULL CHECK (length(patroon) BETWEEN 2 AND 200),
  leverancier TEXT REFERENCES leverancier(id),
  toelichting TEXT,
  actief INTEGER NOT NULL DEFAULT 1 ${BOOL('actief')},
  aangemaakt_door TEXT, aangemaakt_op TEXT,
  UNIQUE (patroon, leverancier)
);

CREATE TABLE factuur (
  id TEXT PRIMARY KEY ${ID('id')},
  document TEXT NOT NULL UNIQUE REFERENCES document(id),
  ubl_document TEXT UNIQUE REFERENCES document(id),
  bericht TEXT REFERENCES bericht(id),
  soort TEXT NOT NULL DEFAULT 'factuur' CHECK (soort IN ('factuur','creditnota')),
  leverancier TEXT REFERENCES leverancier(id),
  leverancier_naam TEXT CHECK (leverancier_naam IS NULL OR length(leverancier_naam) <= 200), leverancier_kvk TEXT,
  nummer TEXT CHECK (nummer IS NULL OR length(nummer) <= 100),
  factuurdatum TEXT ${DATUM('factuurdatum')}, vervaldatum TEXT ${DATUM('vervaldatum')},
  excl INTEGER, btw INTEGER, incl INTEGER,
  valuta TEXT NOT NULL DEFAULT 'EUR' CHECK (length(valuta) = 3 AND valuta NOT GLOB '*[^A-Z]*'),
  incl_eur INTEGER,
  iban TEXT ${IBAN('iban')},
  ibans_betaal TEXT NOT NULL DEFAULT '[]' ${JSONL('ibans_betaal')},
  iban_nieuw INTEGER NOT NULL DEFAULT 0 ${BOOL('iban_nieuw')},
  ibans_onbekend TEXT NOT NULL DEFAULT '[]' ${JSONL('ibans_onbekend')},
  nagebeld_door TEXT, nagebeld_op TEXT,
  nagebeld_ibans TEXT NOT NULL DEFAULT '[]' ${JSONL('nagebeld_ibans')},
  kenmerk TEXT CHECK (kenmerk IS NULL OR length(kenmerk) <= 100),
  betaalwijze TEXT NOT NULL DEFAULT 'onbekend' CHECK (betaalwijze IN ${IN(L.betaalwijze)}),
  entiteit TEXT REFERENCES entiteit(sleutel),
  intern INTEGER NOT NULL DEFAULT 0 ${BOOL('intern')},
  status TEXT NOT NULL CHECK (status IN ${IN(STATUS_V1)}),
  redenen TEXT NOT NULL DEFAULT '[]' ${JSONL('redenen')},
  controles TEXT NOT NULL DEFAULT '[]' ${JSONL('controles')},
  patientkenmerk INTEGER NOT NULL DEFAULT 0 ${BOOL('patientkenmerk')},
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  dubbel_van TEXT REFERENCES factuur(id),
  bevestigd_door TEXT, bevestigd_op TEXT,
  betaalspoor TEXT CHECK (betaalspoor IS NULL OR betaalspoor IN ${IN(L.betaalspoor)}),
  ingevoerd_door TEXT, ingevoerd_op TEXT, betaald_gezien_op TEXT,
  aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT NOT NULL,
  versie INTEGER NOT NULL DEFAULT 1,
  -- Privé gaat nooit naar de boekhouder: wat onderweg is naar de boekhouder heeft een entiteit, en die is niet prive
  CHECK (status NOT IN ${IN(L.onderweg)} OR (entiteit IS NOT NULL AND entiteit <> 'prive')),
  CHECK (status <> 'prive_archief' OR entiteit = 'prive'),
  -- bevestigd = betaalwijze bekend + betaalspoor + wie/wanneer
  CHECK (status NOT IN ${IN(L.onderweg.concat(['prive_archief']))} OR (betaalwijze <> 'onbekend' AND betaalspoor IS NOT NULL AND bevestigd_op IS NOT NULL AND bevestigd_door IS NOT NULL)),
  CHECK (ubl_document IS NULL OR ubl_document <> document),
  CHECK (dubbel_van IS NULL OR dubbel_van <> id)
);

CREATE TABLE besluit (
  id INTEGER PRIMARY KEY,
  factuur TEXT NOT NULL REFERENCES factuur(id),
  stap TEXT NOT NULL, veld TEXT,
  waarde TEXT CHECK (waarde IS NULL OR length(waarde) <= 500),
  bron TEXT NOT NULL CHECK (bron IN ${IN(L.besluitBron)}),
  toelichting TEXT CHECK (toelichting IS NULL OR length(toelichting) <= 500),
  wie TEXT, wanneer TEXT NOT NULL
);

CREATE TABLE pot_afschrift (
  id TEXT PRIMARY KEY ${ID('id')},
  rekening TEXT NOT NULL REFERENCES rekening(id),
  periode TEXT NOT NULL CHECK (periode GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' OR periode GLOB '[0-9][0-9][0-9][0-9]-W[0-5][0-9]'),
  mt940_document TEXT REFERENCES document(id),
  pdf_document TEXT REFERENCES document(id),
  status TEXT NOT NULL DEFAULT 'onvolledig' CHECK (status IN ('onvolledig','klaar','in_wachtrij','verstuurd')),
  aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT NOT NULL,
  UNIQUE (rekening, periode),
  CHECK (status = 'onvolledig' OR (mt940_document IS NOT NULL AND pdf_document IS NOT NULL))
);

CREATE TABLE opdracht (
  id TEXT PRIMARY KEY ${ID('id')},
  soort TEXT NOT NULL CHECK (soort IN ('boekhouder_factuur','boekhouder_afschrift')),
  factuur TEXT REFERENCES factuur(id),
  afschrift TEXT REFERENCES pot_afschrift(id),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  doeladres TEXT NOT NULL ${ADRES('doeladres')},
  bijlagen TEXT NOT NULL CHECK (json_valid(bijlagen) AND json_type(bijlagen) = 'array' AND json_array_length(bijlagen) >= 1),
  vingerafdruk TEXT NOT NULL ${SHA('vingerafdruk')},
  vingerafdruk_koerier TEXT CHECK (vingerafdruk_koerier IS NULL OR (length(vingerafdruk_koerier) = 64 AND vingerafdruk_koerier NOT GLOB '*[^0-9a-f]*')),
  verstuur_na TEXT NOT NULL CHECK (verstuur_na GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]*'),
  idempotentiesleutel TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'wacht' CHECK (status IN ${IN(L.opdrachtStatus)}),
  opgehaald_op TEXT,
  poging INTEGER NOT NULL DEFAULT 0 CHECK (poging BETWEEN 0 AND 3),
  verzend_reservering TEXT, verzend_reservering_op TEXT,
  modus TEXT CHECK (modus IS NULL OR modus IN ('concept','versturen')),
  extern_id TEXT, fout TEXT CHECK (fout IS NULL OR length(fout) <= 500),
  aangemaakt_door TEXT NOT NULL, aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT NOT NULL,
  CHECK ((soort = 'boekhouder_factuur' AND factuur IS NOT NULL AND afschrift IS NULL) OR (soort = 'boekhouder_afschrift' AND afschrift IS NOT NULL AND factuur IS NULL)),
  CHECK (status <> 'opgehaald' OR opgehaald_op IS NOT NULL),
  CHECK ((verzend_reservering IS NULL) = (verzend_reservering_op IS NULL))
);

CREATE TABLE bank_bestand (
  id TEXT PRIMARY KEY ${ID('id')},
  sha256 TEXT NOT NULL UNIQUE ${SHA('sha256')},
  formaat TEXT NOT NULL CHECK (formaat IN ('ing_csv','abn_tab','abn_mt940')),
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 255),
  aantal INTEGER NOT NULL DEFAULT 0, prive_weggegooid INTEGER NOT NULL DEFAULT 0,
  per_rekening TEXT ${JSONO('per_rekening')},
  geupload_door TEXT NOT NULL, geupload_op TEXT NOT NULL
);

CREATE TABLE uitzondering (
  id TEXT PRIMARY KEY ${ID('id')},
  richting TEXT NOT NULL DEFAULT 'af' CHECK (richting IN ('af','bij','beide')),
  rekening TEXT ${IBAN('rekening')},
  tegenpartij TEXT, omschrijving TEXT, transactietype TEXT,
  bedrag_centen INTEGER, tolerantie_centen INTEGER, tolerantie_pct REAL,
  categorie TEXT NOT NULL CHECK (categorie IN ${IN(CATEGORIE_V1)}),
  toelichting TEXT,
  actief INTEGER NOT NULL DEFAULT 1 ${BOOL('actief')},
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  aangemaakt_door TEXT NOT NULL, aangemaakt_op TEXT NOT NULL,
  -- een uitzondering zonder patroon zou alles slikken
  CHECK (tegenpartij IS NOT NULL OR omschrijving IS NOT NULL OR transactietype IS NOT NULL)
);

CREATE TABLE bank_transactie (
  id TEXT PRIMARY KEY ${ID('id')},
  bestand TEXT REFERENCES bank_bestand(id),
  rekening TEXT NOT NULL REFERENCES rekening(id),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  eigen_iban TEXT NOT NULL ${IBAN('eigen_iban')},
  boekdatum TEXT NOT NULL ${DATUM('boekdatum')},
  bedrag_centen INTEGER NOT NULL,
  valuta TEXT NOT NULL DEFAULT 'EUR',
  tegenpartij_naam TEXT CHECK (tegenpartij_naam IS NULL OR length(tegenpartij_naam) <= 200),
  tegenpartij_iban TEXT,
  omschrijving TEXT CHECK (omschrijving IS NULL OR length(omschrijving) <= 200),
  kenmerk TEXT CHECK (kenmerk IS NULL OR length(kenmerk) <= 200),
  transactietype TEXT CHECK (transactietype IS NULL OR length(transactietype) <= 60),
  is_incasso INTEGER NOT NULL DEFAULT 0 ${BOOL('is_incasso')},
  incassant_id TEXT, machtiging TEXT,
  entry_ref TEXT NOT NULL UNIQUE,
  formaat TEXT NOT NULL CHECK (formaat IN ${IN(FORMAAT_V1)}),
  bankluis_sleutel TEXT,
  bestand_op TEXT,
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  categorie TEXT CHECK (categorie IS NULL OR categorie IN ${IN(CATEGORIE_V1)}),
  uitzondering TEXT REFERENCES uitzondering(id),
  verwijderd_op TEXT, verwijderd_door TEXT,
  aangemaakt_op TEXT NOT NULL,
  CHECK ((formaat = 'bankluis') = (bestand IS NULL)),
  CHECK ((formaat = 'bankluis') = (bankluis_sleutel IS NOT NULL))
);

CREATE TABLE koppeling (
  id INTEGER PRIMARY KEY,
  transactie TEXT NOT NULL REFERENCES bank_transactie(id),
  factuur TEXT NOT NULL REFERENCES factuur(id),
  bron TEXT NOT NULL CHECK (bron IN ('auto','mens')),
  methode TEXT, zekerheid REAL CHECK (zekerheid IS NULL OR zekerheid BETWEEN 0 AND 1),
  volledig INTEGER CHECK (volledig IS NULL OR volledig IN (0,1)),
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  wie TEXT, wanneer TEXT NOT NULL,
  UNIQUE (transactie, factuur),
  CHECK (bron = 'auto' OR wie IS NOT NULL)
);

CREATE TABLE voorstel (
  id INTEGER PRIMARY KEY,
  sleutel TEXT NOT NULL UNIQUE,
  transactie TEXT NOT NULL REFERENCES bank_transactie(id),
  facturen TEXT NOT NULL ${JSONL('facturen')},
  methode TEXT, zekerheid REAL, details TEXT ${JSONO('details')},
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','bevestigd','afgewezen')),
  aangemaakt_op TEXT NOT NULL, afgehandeld_door TEXT, afgehandeld_op TEXT,
  CHECK (status = 'open' OR (afgehandeld_door IS NOT NULL AND afgehandeld_op IS NOT NULL))
);

CREATE TABLE signaal (
  id TEXT PRIMARY KEY ${ID('id')},
  sleutel TEXT NOT NULL UNIQUE,
  soort TEXT NOT NULL CHECK (soort IN ${IN(SIGNAAL_V1)}),
  titel TEXT NOT NULL,
  entiteit TEXT REFERENCES entiteit(sleutel),
  leverancier TEXT REFERENCES leverancier(id),
  transacties TEXT NOT NULL DEFAULT '[]' ${JSONL('transacties')},
  facturen TEXT NOT NULL DEFAULT '[]' ${JSONL('facturen')},
  bedrag_centen INTEGER, details TEXT ${JSONO('details')},
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','afgehandeld')),
  afhandeling TEXT, les TEXT CHECK (les IS NULL OR length(les) <= 300),
  wie TEXT, wanneer TEXT, sluimer_tot TEXT ${DATUM('sluimer_tot')},
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  aangemaakt_op TEXT NOT NULL,
  CHECK (status = 'open' OR (afhandeling IS NOT NULL AND wie IS NOT NULL AND wanneer IS NOT NULL))
);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  wie TEXT NOT NULL, wat TEXT NOT NULL,
  object_soort TEXT NOT NULL, object_id TEXT, entiteit TEXT,
  voor TEXT ${JSONO('voor')}, na TEXT ${JSONO('na')},
  wanneer TEXT NOT NULL
);

-- ── triggers: wat nooit mag, ook niet bij een fout in de code ──

CREATE TRIGGER rekening_prive_ins BEFORE INSERT ON rekening
WHEN NEW.entiteit = 'prive' AND (NEW.controle <> 0 OR NEW.alleen_eigenaar <> 1 OR NEW.afschrift_doorsturen <> 0)
BEGIN SELECT RAISE(ABORT, 'rekening_prive: een privérekening heeft controle 0, alleen_eigenaar 1 en geen afschrift'); END;
CREATE TRIGGER rekening_prive_upd BEFORE UPDATE ON rekening
WHEN NEW.entiteit = 'prive' AND (NEW.controle <> 0 OR NEW.alleen_eigenaar <> 1 OR NEW.afschrift_doorsturen <> 0)
BEGIN SELECT RAISE(ABORT, 'rekening_prive: een privérekening heeft controle 0, alleen_eigenaar 1 en geen afschrift'); END;

CREATE TRIGGER gebruiker_entiteit_prive BEFORE INSERT ON gebruiker_entiteit
WHEN NEW.entiteit = 'prive' AND (SELECT rol FROM gebruiker WHERE id = NEW.gebruiker) IS NOT 'eigenaar'
BEGIN SELECT RAISE(ABORT, 'gebruiker_prive: alleen de eigenaar ziet Privé'); END;
CREATE TRIGGER gebruiker_entiteit_prive_upd BEFORE UPDATE ON gebruiker_entiteit
WHEN NEW.entiteit = 'prive' AND (SELECT rol FROM gebruiker WHERE id = NEW.gebruiker) IS NOT 'eigenaar'
BEGIN SELECT RAISE(ABORT, 'gebruiker_prive: alleen de eigenaar ziet Privé'); END;
CREATE TRIGGER gebruiker_rol_prive BEFORE UPDATE OF rol ON gebruiker
WHEN NEW.rol <> 'eigenaar' AND EXISTS (SELECT 1 FROM gebruiker_entiteit WHERE gebruiker = NEW.id AND entiteit = 'prive')
BEGIN SELECT RAISE(ABORT, 'gebruiker_prive: alleen de eigenaar ziet Privé'); END;

-- opdracht.entiteit = entiteit van de factuur of het afschrift; doeladres = adres uit de entiteitentabel
CREATE TRIGGER opdracht_ins BEFORE INSERT ON opdracht
BEGIN
  SELECT RAISE(ABORT, 'opdracht_prive: privé gaat nooit naar de boekhouder') WHERE NEW.entiteit = 'prive';
  SELECT RAISE(ABORT, 'opdracht_entiteit: wijkt af van de entiteit van de factuur')
    WHERE NEW.soort = 'boekhouder_factuur' AND NEW.entiteit IS NOT (SELECT entiteit FROM factuur WHERE id = NEW.factuur);
  SELECT RAISE(ABORT, 'opdracht_entiteit: wijkt af van de entiteit van het afschrift')
    WHERE NEW.soort = 'boekhouder_afschrift' AND NEW.entiteit IS NOT (SELECT r.entiteit FROM pot_afschrift a JOIN rekening r ON r.id = a.rekening WHERE a.id = NEW.afschrift);
  SELECT RAISE(ABORT, 'opdracht_doeladres: niet het boekhoudadres van de entiteit')
    WHERE NEW.soort = 'boekhouder_factuur' AND NEW.doeladres IS NOT (SELECT boekhoud_doel FROM entiteit WHERE sleutel = NEW.entiteit);
  SELECT RAISE(ABORT, 'opdracht_doeladres: niet het afschriftadres van de entiteit')
    WHERE NEW.soort = 'boekhouder_afschrift' AND NEW.doeladres IS NOT (SELECT afschrift_doel FROM entiteit WHERE sleutel = NEW.entiteit);
END;
-- wat er verstuurd wordt, verandert na het aanmaken niet meer (anders klopt de vingerafdruk van het akkoord niet); een nieuwe opdracht maken
CREATE TRIGGER opdracht_onveranderlijk BEFORE UPDATE ON opdracht
WHEN NEW.id IS NOT OLD.id OR NEW.soort IS NOT OLD.soort OR NEW.factuur IS NOT OLD.factuur OR NEW.afschrift IS NOT OLD.afschrift
  OR NEW.entiteit IS NOT OLD.entiteit OR NEW.doeladres IS NOT OLD.doeladres OR NEW.bijlagen IS NOT OLD.bijlagen
  OR NEW.vingerafdruk IS NOT OLD.vingerafdruk OR NEW.idempotentiesleutel IS NOT OLD.idempotentiesleutel OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
BEGIN SELECT RAISE(ABORT, 'opdracht_onveranderlijk: entiteit, doel, bijlagen en vingerafdruk liggen vast; maak een nieuwe opdracht'); END;
-- levensloop: wat dood is (teruggedraaid, geweigerd, gelukt, drie keer mislukt) leeft niet meer op; poging gaat nooit omlaag; terug naar
-- wacht bestaat niet. Gaat een opdracht naar wacht of opgehaald (de enige weg naar de koerier), dan opnieuw toetsen tegen de verse factuur
-- of het verse afschrift: zelfde entiteit, niet prive, nog onderweg, en het doeladres is nog het adres uit de entiteitentabel. Een resultaat
-- vastleggen (mislukt, geweigerd, gelukt) kan altijd; een nieuwe poging loopt weer via opgehaald (natoets wv824).
-- (Diffreview wv824 #1: een oude opdracht mocht niet "herleven" nadat de factuur Privé werd.)
CREATE TRIGGER opdracht_levensloop BEFORE UPDATE OF status, poging ON opdracht
WHEN NEW.status IS NOT OLD.status OR NEW.poging IS NOT OLD.poging
BEGIN
  SELECT RAISE(ABORT, 'opdracht_dood: een teruggedraaide, geweigerde, gelukte of drie keer mislukte opdracht leeft niet meer op')
    WHERE OLD.status IN ('teruggedraaid','geweigerd','gelukt') OR (OLD.status = 'mislukt' AND OLD.poging >= 3);
  SELECT RAISE(ABORT, 'opdracht_poging: poging gaat nooit omlaag') WHERE NEW.poging < OLD.poging;
  SELECT RAISE(ABORT, 'opdracht_terug: alleen een wachtende opdracht kan terug') WHERE NEW.status = 'teruggedraaid' AND OLD.status <> 'wacht';
  SELECT RAISE(ABORT, 'opdracht_wacht: een opdracht gaat nooit terug naar wacht') WHERE NEW.status = 'wacht' AND OLD.status <> 'wacht';
  SELECT RAISE(ABORT, 'opdracht_prive: privé gaat nooit naar de boekhouder')
    WHERE NEW.status IN ('wacht','opgehaald')
      AND (NEW.entiteit = 'prive' OR (NEW.soort = 'boekhouder_factuur' AND (SELECT entiteit FROM factuur WHERE id = NEW.factuur) IS 'prive'));
  SELECT RAISE(ABORT, 'opdracht_entiteit: de factuur is niet meer van deze entiteit of staat niet meer onderweg')
    WHERE NEW.status IN ('wacht','opgehaald') AND NEW.soort = 'boekhouder_factuur'
      AND NOT EXISTS (SELECT 1 FROM factuur f WHERE f.id = NEW.factuur AND f.entiteit IS NEW.entiteit AND f.status IN ('in_wachtrij','wordt_verstuurd'));
  SELECT RAISE(ABORT, 'opdracht_entiteit: het afschrift is niet meer van deze entiteit of staat niet meer in de wachtrij')
    WHERE NEW.status IN ('wacht','opgehaald') AND NEW.soort = 'boekhouder_afschrift'
      AND NOT EXISTS (SELECT 1 FROM pot_afschrift a JOIN rekening r ON r.id = a.rekening WHERE a.id = NEW.afschrift AND r.entiteit IS NEW.entiteit AND a.status = 'in_wachtrij');
  SELECT RAISE(ABORT, 'opdracht_doeladres: het adres van de entiteit is gewijzigd')
    WHERE NEW.status IN ('wacht','opgehaald')
      AND NEW.doeladres IS NOT (SELECT CASE NEW.soort WHEN 'boekhouder_factuur' THEN boekhoud_doel ELSE afschrift_doel END FROM entiteit WHERE sleutel = NEW.entiteit);
END;
-- INSERT OR REPLACE verwijdert en voegt opnieuw toe zonder UPDATE-trigger; met recursive_triggers (open() zet hem aan) vangen deze hem
CREATE TRIGGER factuur_weg_opdracht BEFORE DELETE ON factuur WHEN EXISTS (SELECT 1 FROM opdracht WHERE factuur = OLD.id)
BEGIN SELECT RAISE(ABORT, 'factuur_weg: er hoort een opdracht bij deze factuur'); END;
CREATE TRIGGER afschrift_weg_opdracht BEFORE DELETE ON pot_afschrift WHEN EXISTS (SELECT 1 FROM opdracht WHERE afschrift = OLD.id)
BEGIN SELECT RAISE(ABORT, 'afschrift_weg: er hoort een opdracht bij dit afschrift'); END;
CREATE TRIGGER rekening_weg BEFORE DELETE ON rekening
WHEN EXISTS (SELECT 1 FROM bank_transactie WHERE rekening = OLD.id) OR EXISTS (SELECT 1 FROM pot_afschrift WHERE rekening = OLD.id)
BEGIN SELECT RAISE(ABORT, 'rekening_weg: er horen bankregels of afschriften bij deze rekening'); END;
-- de andere kant: een factuur met een levende opdracht wisselt niet van entiteit (eerst terugdraaien)
CREATE TRIGGER factuur_entiteit_opdracht BEFORE UPDATE OF entiteit ON factuur
WHEN NEW.entiteit IS NOT OLD.entiteit AND EXISTS (SELECT 1 FROM opdracht WHERE factuur = NEW.id AND ${LEVEND})
BEGIN SELECT RAISE(ABORT, 'factuur_entiteit: er loopt een opdracht voor deze factuur; eerst terugdraaien'); END;
CREATE TRIGGER rekening_entiteit_opdracht BEFORE UPDATE OF entiteit ON rekening
WHEN NEW.entiteit IS NOT OLD.entiteit AND EXISTS (SELECT 1 FROM opdracht o JOIN pot_afschrift a ON a.id = o.afschrift WHERE a.rekening = NEW.id AND ${LEVEND.replace(/status|poging/g, (x) => 'o.' + x)})
BEGIN SELECT RAISE(ABORT, 'rekening_entiteit: er loopt een afschriftopdracht voor deze rekening'); END;
CREATE TRIGGER afschrift_rekening_opdracht BEFORE UPDATE OF rekening ON pot_afschrift
WHEN NEW.rekening IS NOT OLD.rekening AND EXISTS (SELECT 1 FROM opdracht WHERE afschrift = NEW.id AND ${LEVEND})
BEGIN SELECT RAISE(ABORT, 'afschrift_rekening: er loopt een opdracht voor dit afschrift'); END;
CREATE TRIGGER afschrift_prive_ins BEFORE INSERT ON pot_afschrift
WHEN (SELECT entiteit FROM rekening WHERE id = NEW.rekening) = 'prive'
BEGIN SELECT RAISE(ABORT, 'afschrift_prive: privé gaat nooit naar de boekhouder'); END;
CREATE TRIGGER afschrift_prive_upd BEFORE UPDATE OF rekening ON pot_afschrift
WHEN (SELECT entiteit FROM rekening WHERE id = NEW.rekening) = 'prive'
BEGIN SELECT RAISE(ABORT, 'afschrift_prive: privé gaat nooit naar de boekhouder'); END;

-- bankregels: Privé (controle 0) nooit opslaan; entiteit en eigenaar-only volgen de rekening
CREATE TRIGGER transactie_ins BEFORE INSERT ON bank_transactie
BEGIN
  SELECT RAISE(ABORT, 'transactie_prive: regels van een rekening zonder controle worden niet opgeslagen')
    WHERE (SELECT controle FROM rekening WHERE id = NEW.rekening) IS NOT 1;
  SELECT RAISE(ABORT, 'transactie_entiteit: wijkt af van de rekening')
    WHERE NEW.entiteit IS NOT (SELECT entiteit FROM rekening WHERE id = NEW.rekening);
  SELECT RAISE(ABORT, 'transactie_eigenaar: deze rekening is alleen voor de eigenaar')
    WHERE NEW.alleen_eigenaar < (SELECT alleen_eigenaar FROM rekening WHERE id = NEW.rekening);
END;
CREATE TRIGGER transactie_upd BEFORE UPDATE OF rekening, entiteit, alleen_eigenaar ON bank_transactie
BEGIN
  SELECT RAISE(ABORT, 'transactie_entiteit: wijkt af van de rekening')
    WHERE NEW.entiteit IS NOT (SELECT entiteit FROM rekening WHERE id = NEW.rekening);
  SELECT RAISE(ABORT, 'transactie_eigenaar: deze rekening is alleen voor de eigenaar')
    WHERE NEW.alleen_eigenaar < (SELECT alleen_eigenaar FROM rekening WHERE id = NEW.rekening);
END;

-- een rekening met opgeslagen regels wordt niet Privé, wisselt niet van entiteit en wordt niet "strenger" dan zijn regels (diffreview #3)
CREATE TRIGGER rekening_regels_upd BEFORE UPDATE OF entiteit, controle, alleen_eigenaar ON rekening
WHEN EXISTS (SELECT 1 FROM bank_transactie t WHERE t.rekening = NEW.id AND (NEW.controle IS NOT 1 OR t.entiteit IS NOT NEW.entiteit OR t.alleen_eigenaar < NEW.alleen_eigenaar))
BEGIN SELECT RAISE(ABORT, 'rekening_regels: er staan bankregels die daarna niet meer kloppen; eerst opruimen'); END;

-- het auditlog is alleen-toevoegen
CREATE TRIGGER audit_geen_wijziging BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit: alleen toevoegen'); END;
CREATE TRIGGER audit_geen_verwijdering BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit: alleen toevoegen'); END;
`;

const M2 = `
-- hooguit één levende opdracht per factuur of afschrift; een verstuurde (gelukt) krijgt er nooit een tweede
CREATE UNIQUE INDEX opdracht_levend_factuur ON opdracht (factuur) WHERE factuur IS NOT NULL AND ${LEVEND};
CREATE UNIQUE INDEX opdracht_levend_afschrift ON opdracht (afschrift) WHERE afschrift IS NOT NULL AND ${LEVEND};
CREATE INDEX opdracht_status ON opdracht (status, verstuur_na);
CREATE INDEX factuur_status ON factuur (status, entiteit);
CREATE INDEX factuur_lev_nummer ON factuur (leverancier, nummer);
CREATE INDEX factuur_betaalspoor ON factuur (betaalspoor);
CREATE INDEX besluit_factuur ON besluit (factuur);
CREATE INDEX leverancier_norm ON leverancier (genormaliseerd);
CREATE INDEX leverancier_iban_iban ON leverancier_iban (iban);
CREATE INDEX bron_ronde_bron ON bron_ronde (bron, start);
CREATE INDEX transactie_rek_datum ON bank_transactie (rekening, boekdatum);
CREATE INDEX transactie_tegen ON bank_transactie (tegenpartij_iban);
CREATE INDEX koppeling_factuur ON koppeling (factuur);
CREATE INDEX signaal_status ON signaal (status, soort);
CREATE INDEX audit_object ON audit (object_soort, object_id);
CREATE INDEX audit_wanneer ON audit (wanneer);
-- instellingen (modus concept tot Davids Ja na de schaduwweek, F5; verzenden op het volgende hele uur)
CREATE TRIGGER meta_modus_ins BEFORE INSERT ON meta WHEN NEW.sleutel = 'verzendmodus' AND NEW.waarde NOT IN ('concept','versturen')
BEGIN SELECT RAISE(ABORT, 'verzendmodus: concept of versturen'); END;
CREATE TRIGGER meta_modus_upd BEFORE UPDATE ON meta WHEN NEW.sleutel = 'verzendmodus' AND NEW.waarde NOT IN ('concept','versturen')
BEGIN SELECT RAISE(ABORT, 'verzendmodus: concept of versturen'); END;
INSERT INTO meta (sleutel, waarde) VALUES ('verzendmodus', 'concept');
INSERT INTO meta (sleutel, waarde) VALUES ('verstuur_instelling', '{"soort":"uur"}');
`;

// wv856 (F6, Fable #1): via de smalle ingang ('fac', geen passkey) nooit eigenaar — in de database, niet alleen in facturen.js; en het
// e-mailadres van een fac-gebruiker staat er altijd in kleine letters zonder witruimte (zo vindt rolVoor hem, en nooit een tweede rij).
// LET OP terugrol: na deze migratie opent een release van vóór wv856 de database niet meer (schema_nieuwer); terugrollen = ook de
// database terugzetten (backup/ van vóór de uitrol) of vooruit herstellen. Gemeld in uitrol.sh (diffreview wv856 #6).
const M3 = `
UPDATE gebruiker SET email = lower(trim(email)) WHERE ingang = 'fac' AND email IS NOT NULL AND email <> lower(trim(email));
UPDATE gebruiker SET rol = 'praktijkmanager' WHERE ingang = 'fac' AND rol <> 'praktijkmanager';
CREATE TRIGGER gebruiker_fac_rol BEFORE INSERT ON gebruiker
WHEN NEW.ingang = 'fac' AND (NEW.rol <> 'praktijkmanager' OR NEW.email IS NULL OR NEW.email <> lower(trim(NEW.email)))
BEGIN SELECT RAISE(ABORT, 'gebruiker_fac: via de smalle ingang alleen praktijkmanager, met een e-mailadres in kleine letters'); END;
CREATE TRIGGER gebruiker_fac_rol_upd BEFORE UPDATE OF ingang, rol, email ON gebruiker
WHEN NEW.ingang = 'fac' AND (NEW.rol <> 'praktijkmanager' OR NEW.email IS NULL OR NEW.email <> lower(trim(NEW.email)))
BEGIN SELECT RAISE(ABORT, 'gebruiker_fac: via de smalle ingang alleen praktijkmanager, met een e-mailadres in kleine letters'); END;
`;

// wv944 (bankhistorie definitief + validatie, David 23-10-2026): bank_bestand krijgt herkomst (upload, historisch, archief_fv2), bank,
// periode, saldocontrole en of het ruwe bestand bewaard is; een bankregel die alleen-eigenaar is (POT, historie; personeel sinds wv945 niet meer) wordt dat nooit
// meer af (Fable wv944 #6); factuur_archief bewaart de FV2-facturen als velden (geen stuk, geen tekst) voor de validatie; meta.startdatum
// (eerste dag dat Facturen echt draait) moet een datum zijn. LET OP terugrol: een release van vóór wv944 opent deze database niet meer
// (schema_nieuwer); terugrollen = ook de database terugzetten (backup/ van vóór de uitrol) of vooruit herstellen.
const M4 = `
ALTER TABLE bank_bestand ADD COLUMN modus TEXT NOT NULL DEFAULT 'upload' CHECK (modus IN ('upload','historisch','archief_fv2'));
ALTER TABLE bank_bestand ADD COLUMN bank TEXT CHECK (bank IS NULL OR bank IN ('ABN','ING'));
ALTER TABLE bank_bestand ADD COLUMN periode_van TEXT ${DATUM('periode_van')};
ALTER TABLE bank_bestand ADD COLUMN periode_tot TEXT ${DATUM('periode_tot')};
ALTER TABLE bank_bestand ADD COLUMN saldo TEXT ${JSONO('saldo')};
ALTER TABLE bank_bestand ADD COLUMN bron_bewaard INTEGER NOT NULL DEFAULT 0 ${BOOL('bron_bewaard')};
ALTER TABLE bank_bestand ADD COLUMN herkomst TEXT CHECK (herkomst IS NULL OR length(herkomst) <= 300);
CREATE TRIGGER transactie_eigenaar_blijft BEFORE UPDATE OF alleen_eigenaar ON bank_transactie
WHEN NEW.alleen_eigenaar < OLD.alleen_eigenaar
BEGIN SELECT RAISE(ABORT, 'transactie_eigenaar: een regel die alleen voor de eigenaar is, blijft dat'); END;
CREATE INDEX transactie_datum ON bank_transactie (boekdatum);
CREATE INDEX transactie_incassant ON bank_transactie (incassant_id);
CREATE TABLE factuur_archief (
  id TEXT PRIMARY KEY ${ID('id')},
  herkomst TEXT NOT NULL CHECK (herkomst IN ('fv2')),
  extern_id TEXT NOT NULL CHECK (length(extern_id) BETWEEN 1 AND 64),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  leverancier_naam TEXT CHECK (leverancier_naam IS NULL OR length(leverancier_naam) <= 200),
  nummer TEXT CHECK (nummer IS NULL OR length(nummer) <= 100),
  factuurdatum TEXT ${DATUM('factuurdatum')},
  vervaldatum TEXT ${DATUM('vervaldatum')},
  incl INTEGER,
  valuta TEXT NOT NULL DEFAULT 'EUR' CHECK (length(valuta) = 3),
  iban TEXT ${IBAN('iban')},
  kenmerk TEXT CHECK (kenmerk IS NULL OR length(kenmerk) <= 100),
  betaalwijze TEXT CHECK (betaalwijze IS NULL OR length(betaalwijze) <= 30),
  status TEXT CHECK (status IS NULL OR length(status) <= 40),
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  aangemaakt_op TEXT NOT NULL,
  UNIQUE (herkomst, extern_id)
);
CREATE INDEX factuur_archief_ent ON factuur_archief (entiteit, factuurdatum);
CREATE TRIGGER meta_startdatum_ins BEFORE INSERT ON meta WHEN NEW.sleutel = 'startdatum' AND (NEW.waarde IS NULL OR NEW.waarde NOT GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
BEGIN SELECT RAISE(ABORT, 'startdatum: JJJJ-MM-DD'); END;
CREATE TRIGGER meta_startdatum_upd BEFORE UPDATE ON meta WHEN NEW.sleutel = 'startdatum' AND (NEW.waarde IS NULL OR NEW.waarde NOT GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
BEGIN SELECT RAISE(ABORT, 'startdatum: JJJJ-MM-DD'); END;
`;

/*
 * wv1299 (Triodos, David 26-10-2026: "alle banken erin"; GHAWA en SEL bankieren bij Triodos): de CHECK-lijsten van bank en formaat in
 * rekening, bank_bestand en bank_transactie krijgen 'TRIODOS' en 'triodos_csv' erbij. SQLite kan een CHECK niet wijzigen met ALTER; een
 * herbouw van drie tabellen met triggers en verwijzingen is groter dan de wijziging. Een CHECK verruimen verandert niets aan de opgeslagen
 * rijen (alle bestaande waarden blijven geldig), dus volgens de SQLite-documentatie (ALTER TABLE § "making other kinds of table schema
 * changes") mag het via writable_schema: de tekst in sqlite_master vervangen, schema_version ophogen, controleren. Binnen de BEGIN IMMEDIATE
 * van migreer: mislukt iets, dan rolt alles terug. Elke vervanging moet precies één keer passen; staat de nieuwe tekst er al precies
 * één keer en de oude niet (CHECK al verruimd, alleen de rij in schema_migratie ontbrak), dan overslaan; anders weigeren, niets half.
 * Na afloop integrity_check en een nieuwe lezing van de tabellen. writable_schema vraagt dat SQLite niet in defensive mode staat (Node 22:
 * niet; zou een latere Node het standaard aanzetten, dan faalt M5 veilig met een terugrol en blijft Facturen dicht tot dit is aangepast).
 * LET OP terugrol: een release van vóór wv1299 opent deze database niet meer (schema_nieuwer). De verruimde CHECKs hinderen een oudere
 * release niet: lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 5` (opnieuw uitrollen past M5 dan zonder wijziging toe),
 * anders de database terugzetten (backup/ van vóór de uitrol) of vooruit herstellen.
 */
const M5_VERVANG = [
  ['rekening', "bank IN ('ABN','ING')", "bank IN ('ABN','ING','TRIODOS')"],
  ['rekening', 'bank_formaat IN ' + IN(FORMAAT_V1), 'bank_formaat IN ' + IN(L.formaat)],
  ['bank_bestand', "formaat IN ('ing_csv','abn_tab','abn_mt940')", "formaat IN ('ing_csv','abn_tab','abn_mt940','triodos_csv')"],
  ['bank_bestand', "bank IN ('ABN','ING')", "bank IN ('ABN','ING','TRIODOS')"],
  ['bank_transactie', 'formaat IN ' + IN(FORMAAT_V1), 'formaat IN ' + IN(L.formaat)],
];
// Een vervanging mag een vierde element hebben: teksten van latere migraties die er al mogen staan (de CHECK is al verder verruimd, alleen
// de rij van deze migratie ontbrak; wv1326 diffreview ZOU 2: M10 ligt vast op V1 → V10, en na M11 staat er V11).
function M5(db, vervang, code) {
  code = code || 'migratie_5';
  const tel = (hooi, naald) => hooi.split(naald).length - 1;
  const nieuw = new Map(), gewijzigd = new Set();
  for (const [tabel, oud, wordt, verder] of vervang || M5_VERVANG) {
    if (!nieuw.has(tabel)) {
      const r = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabel);
      if (!r || !r.sql) throw new DbFout(code, 'tabel ' + tabel + ' niet gevonden');
      nieuw.set(tabel, r.sql);
    }
    const sql = nieuw.get(tabel);
    if (tel(sql, oud) === 0 && (tel(sql, wordt) === 1 || (verder || []).some((v) => tel(sql, v) === 1))) continue;   // al verruimd
    if (tel(sql, oud) !== 1) throw new DbFout(code, tabel + ': CHECK-tekst ' + oud.slice(0, 40) + ' staat er ' + tel(sql, oud) + ' keer');
    nieuw.set(tabel, sql.replace(oud, wordt));
    gewijzigd.add(tabel);
  }
  for (const tabel of [...nieuw.keys()]) if (!gewijzigd.has(tabel)) nieuw.delete(tabel);
  if (!nieuw.size) return;
  const versie = Number(db.prepare('PRAGMA schema_version').get().schema_version);
  db.exec('PRAGMA writable_schema = ON');
  try {
    const zet = db.prepare("UPDATE sqlite_master SET sql = ? WHERE type = 'table' AND name = ?");
    for (const [tabel, sql] of nieuw) if (zet.run(sql, tabel).changes !== 1) throw new DbFout(code, tabel + ': schema niet bijgewerkt');
    db.exec('PRAGMA schema_version = ' + (versie + 1));
  } finally { db.exec('PRAGMA writable_schema = OFF'); }
  const ic = db.prepare('PRAGMA integrity_check').all().map((x) => x.integrity_check);
  if (ic.length !== 1 || ic[0] !== 'ok') throw new DbFout(code, 'integrity_check: ' + ic.slice(0, 3).join('; '));
  for (const tabel of nieuw.keys()) {
    db.prepare('SELECT * FROM ' + tabel + ' LIMIT 1').all();
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabel).sql;
    if (sql !== nieuw.get(tabel)) throw new DbFout(code, tabel + ': schema na het bijwerken niet zoals bedoeld');
  }
}

/*
 * wv1317 (David 26-10-2026, koppelvoorstellen): een voorstel dat bij herbeoordeling niet meer klopt (betaling vóór de factuurdatum, ander
 * factuurnummer, factuur al betaald) gaat niet stil weg en ook niet op 'afgewezen' (dat zei David niet), maar op 'vervallen' met de reden in
 * details en een auditrij. Zelfde weg als M5 (writable_schema, één vervanging, al verruimd = overslaan). LET OP terugrol: een release van
 * vóór wv1317 opent deze database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 6`: de
 * verruimde CHECK hindert de oude code niet, en rijen op 'vervallen' ook niet (die leest alleen 'open' en 'afgewezen'; diffreview ZOU 8).
 */
const M6_VERVANG = [
  ['voorstel', "status IN ('open','bevestigd','afgewezen')", "status IN ('open','bevestigd','afgewezen','vervallen')"],
];
function M6(db, vervang) { return M5(db, vervang || M6_VERVANG, 'migratie_6'); }

/*
 * wv1415 (vervolg SEPA-batch, Opus-diffreview wv1405 ZOU 6): signaal 'teruggeboekt' — de bank boekte een betaling uit een eigen batch terug
 * (bijschrijving met de factuur-id als kenmerk); de factuur gaat weer op te betalen. Zelfde weg als M5/M6 (writable_schema, één vervanging,
 * al verruimd = overslaan). LET OP terugrol: een release van vóór wv1415 opent deze database niet meer (schema_nieuwer); lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 10`: de verruimde CHECK hindert de oude code niet; een signaalrij 'teruggeboekt' toont de oude
 * code zonder knoppen (SIGNALEN kent hem niet) en een koppeling met methode 'sepa_terug' telt hij als gewone betaling.
 */
const M10_VERVANG = [
  ['signaal', 'soort IN ' + IN(SIGNAAL_V1), 'soort IN ' + IN(SIGNAAL_V10), ['soort IN ' + IN(SIGNAAL_V11), 'soort IN ' + IN(SIGNAAL_V17), 'soort IN ' + IN(SIGNAAL_V18), 'soort IN ' + IN(SIGNAAL_V30)]],
];
function M10(db, vervang) { return M5(db, vervang || M10_VERVANG, 'migratie_10'); }

/*
 * wv1326 (David 26-10-2026 11:39: "Wat is de gebruikelijke range, en waarbuiten is het afwijkend?"): signaal 'afwijkend_bedrag' — een
 * regelmatige incasso ná de startdatum ligt ruim boven zijn gebruikelijke band. Zelfde weg als M5/M6/M10 (writable_schema, één vervanging, al
 * verruimd = overslaan). M10 ligt vast op V1 → V10 (en accepteert V11 als al verder), M11 doet V10 → V11. LET OP terugrol: een release van vóór
 * wv1326 opent deze database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 11`: de verruimde
 * CHECK hindert de oude code niet; een signaalrij 'afwijkend_bedrag' toont de oude code zonder knoppen (SIGNALEN kent hem niet).
 */
const M11_VERVANG = [
  ['signaal', 'soort IN ' + IN(SIGNAAL_V10), 'soort IN ' + IN(SIGNAAL_V11), ['soort IN ' + IN(SIGNAAL_V17), 'soort IN ' + IN(SIGNAAL_V18), 'soort IN ' + IN(SIGNAAL_V30)]],   // wv2293/wv2297: al verder = ook overslaan
];
function M11(db, vervang) { return M5(db, vervang || M11_VERVANG, 'migratie_11'); }

/*
 * wv1323 (David 26-10-2026 11:39: "Dit IBAN is van bedrijf Z (wat een 100% koppeling oplevert qua entiteit, want uniek)"; 12:31 Ja op "mag een
 * vaak betaald rekeningnummer na jouw Ja het nabellen vervangen?"): feitkaarten. Een kaart "rekening …1234 is van <naam>" volgt uit de
 * bankhistorie (≥ 3 betalingen over ≥ 60 dagen, steeds dezelfde naam) en een factuur met dat IBAN; de kaart zelf wordt steeds vers berekend,
 * alleen Davids besluit wordt hier vastgelegd (bevestigd of afgewezen, één keer per IBAN: een afgewezen kaart komt niet terug). Een besluit
 * verandert niet meer (opnieuw beslissen = de rij met de hand weghalen; een bevestigde rij zit vast aan zijn leverancier_iban).
 * leverancier_iban krijgt de bron erbij: 'nagebeld' (de bestaande weg, standaard) of 'bankhistorie' (alleen met een bevestigd feit).
 * LET OP terugrol: een release van vóór wv1323 opent deze database niet meer (schema_nieuwer). Lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 7`: de oude code noemt bij leverancier_iban de kolommen bij naam en hindert de nieuwe tabel en
 * kolommen niet (de nieuwe kolom bron krijgt dan gewoon 'nagebeld'). Weer vooruit: M7 maakt alleen wat ontbreekt.
 */
const M7_FEIT = `
CREATE TABLE feit (
  id INTEGER PRIMARY KEY,
  soort TEXT NOT NULL CHECK (soort IN ('iban')),
  sleutel TEXT NOT NULL UNIQUE CHECK (length(sleutel) BETWEEN 3 AND 80),
  iban TEXT ${IBAN('iban')},
  leverancier TEXT REFERENCES leverancier(id),
  factuur TEXT REFERENCES factuur(id),
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 200),
  bewijs TEXT ${JSONO('bewijs')},
  status TEXT NOT NULL CHECK (status IN ('bevestigd','afgewezen')),
  wie TEXT NOT NULL, wanneer TEXT NOT NULL,
  CHECK (soort <> 'iban' OR (iban IS NOT NULL AND sleutel = 'iban:' || iban)),
  CHECK (status <> 'bevestigd' OR leverancier IS NOT NULL)
);`;
const M7_KOLOMMEN = {
  bron: "ALTER TABLE leverancier_iban ADD COLUMN bron TEXT NOT NULL DEFAULT 'nagebeld' CHECK (bron IN ('nagebeld','bankhistorie'))",
  feit: 'ALTER TABLE leverancier_iban ADD COLUMN feit INTEGER REFERENCES feit(id)',
};
const M7_REST = `
CREATE TRIGGER IF NOT EXISTS feit_vast BEFORE UPDATE ON feit BEGIN SELECT RAISE(ABORT, 'feit_vast: een besluit over een feit verandert niet meer'); END;
-- een rekening uit de bankhistorie alleen met een bevestigd feit over precies die rekening en die leverancier
CREATE TRIGGER IF NOT EXISTS leverancier_iban_bankhistorie BEFORE INSERT ON leverancier_iban
WHEN NEW.bron = 'bankhistorie' AND NOT EXISTS (SELECT 1 FROM feit WHERE id = NEW.feit AND status = 'bevestigd' AND iban = NEW.iban AND leverancier = NEW.leverancier)
BEGIN SELECT RAISE(ABORT, 'leverancier_iban_bron: een rekening uit de bankhistorie vraagt een bevestigd feit'); END;
CREATE TRIGGER IF NOT EXISTS leverancier_iban_bron_upd BEFORE UPDATE OF bron, feit, iban, leverancier ON leverancier_iban
WHEN NEW.bron = 'bankhistorie' AND NOT EXISTS (SELECT 1 FROM feit WHERE id = NEW.feit AND status = 'bevestigd' AND iban = NEW.iban AND leverancier = NEW.leverancier)
BEGIN SELECT RAISE(ABORT, 'leverancier_iban_bron: een rekening uit de bankhistorie vraagt een bevestigd feit'); END;
CREATE INDEX IF NOT EXISTS feit_iban ON feit (iban);
`;
// herhaalbaar (diffreview wv1323 ZOU 6): na een lichte terugrol (rij 7 weg) maakt opnieuw uitrollen alleen wat ontbreekt
function M7(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'feit'").get()) db.exec(M7_FEIT);
  const kol = new Set(db.prepare('PRAGMA table_info(leverancier_iban)').all().map((x) => x.name));
  for (const [k, sql] of Object.entries(M7_KOLOMMEN)) if (!kol.has(k)) db.exec(sql);
  db.exec(M7_REST);
}

/*
 * wv1919 (OVIS Intake stap 3d, bouwplan vault "01_Ontwikkeling/OVIS Intake - één ingang en router (bouwplan 24-10-2026).md" § 12.4.4): de
 * koerier leest facturen ook uit OVIS Intake, als bericht van een eigen bron per Intake-bron (naam 'intake:<bron>', bv. 'intake:gmail:david';
 * message_id = de id in die bron, dus voor Gmail de Gmail-id, zodat MailMan hem net zo vindt als een bericht uit het verzamelpostvak).
 * bron.soort krijgt 'intake' erbij. Zelfde weg als M5/M6/M10/M11 (writable_schema, één vervanging, al verruimd = overslaan). LET OP terugrol:
 * een release van vóór wv1919 opent deze database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 15`:
 * de verruimde CHECK hindert de oude code niet; bronrijen 'intake' leest de oude koerier niet (die kiest op soort verzamelpostvak/upload) en
 * hun berichten en facturen blijven gewoon in de app staan.
 */
const M15_VERVANG = [
  ['bron', "soort IN ('verzamelpostvak','upload','bankluis')", "soort IN ('verzamelpostvak','upload','bankluis','intake')",
    ["soort IN ('verzamelpostvak','upload','bankluis','intake','bonjacht')", BRON_V34]],   // wv3973: M32 verruimde verder = ook al verruimd; wv4490: M34
];
function M15(db, vervang) { return M5(db, vervang || M15_VERVANG, 'migratie_15'); }

/*
 * wv2244 (David 2-11-2026 10:03, Ja op "salarissen en winstvoorschotten aan de maten nooit meer als afschrijving zonder factuur"):
 * categorie 'winstvoorschot' in de CHECKs van uitzondering en bank_transactie. Zelfde weg als M5/M6/M10/M11/M15 (writable_schema, één
 * vervanging per tabel, al verruimd = overslaan). LET OP terugrol: een release van vóór wv2244 opent deze database niet meer (schema_nieuwer);
 * lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 16`: de verruimde CHECK hindert de oude code niet; een bankregel met
 * categorie 'winstvoorschot' toont de oude code als tekst (de oude bankcontrole slaat een regel met categorie over).
 */
const M16_VERVANG = [
  ['uitzondering', 'categorie IN ' + IN(CATEGORIE_V1), 'categorie IN ' + IN(CATEGORIE_V16)],
  ['bank_transactie', 'categorie IN ' + IN(CATEGORIE_V1), 'categorie IN ' + IN(CATEGORIE_V16)],
];
function M16(db, vervang) { return M5(db, vervang || M16_VERVANG, 'migratie_16'); }

/*
 * wv2293 (DocPlan meetpunt 4, ontwerp § 8.1; David 31-10-2026 ± 22:55: "Alle vermeldingen in de planningsagenda's van Groenhouten en Tolgaarde
 * moeten koppelbaar zijn uiteindelijk aan een factuur, meteen mooie check."): drie signaalsoorten uit docplan-controle.js — dienst zonder
 * betaling, betaling zonder dienst, roosternaam zonder koppeling. Zelfde weg als M11 (writable_schema, één vervanging, al verruimd = overslaan).
 * LET OP terugrol: een release van vóór wv2293 opent deze database niet meer (schema_nieuwer); lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 17`: de verruimde CHECK hindert de oude code niet; zo'n signaalrij toont de oude code zonder knoppen.
 */
const M17_VERVANG = [
  ['signaal', 'soort IN ' + IN(SIGNAAL_V11), 'soort IN ' + IN(SIGNAAL_V17), ['soort IN ' + IN(SIGNAAL_V18), 'soort IN ' + IN(SIGNAAL_V30)]],   // wv2297/wv3898: al verder = ook overslaan
];
function M17(db, vervang) { return M5(db, vervang || M17_VERVANG, 'migratie_17'); }

/*
 * wv2297 (DocPlan meetpunt 5, ontwerp § 4.2 factuurtoets): signaalsoort factuur_dagen_afwijkend uit docplan-controle.js — een waarnemersfactuur
 * met werkdagen die niet in het rooster van die persoon bij die praktijk staan. Zelfde weg als M17. Terugrol: `DELETE FROM schema_migratie WHERE
 * versie = 18` (de verruimde CHECK hindert de oude code niet; zo'n signaalrij toont de oude code zonder knoppen).
 */
const M18_VERVANG = [
  ['signaal', 'soort IN ' + IN(SIGNAAL_V17), 'soort IN ' + IN(SIGNAAL_V18), ['soort IN ' + IN(SIGNAAL_V30)]],   // wv3898: al verder = ook overslaan
];
function M18(db, vervang) { return M5(db, vervang || M18_VERVANG, 'migratie_18'); }

/*
 * wv3898 (besluit 2C26, DocPlan › Rekeningen): signaalsoort rekening_onbekend uit docplan-controle.js — een bekende waarnemer betaald op (of
 * factureert met) een rekening die docplan.sqlite niet kent. Zelfde weg als M17/M18. Terugrol: `DELETE FROM schema_migratie WHERE versie = 30`
 * (de verruimde CHECK hindert de oude code niet; zo'n signaalrij toont de oude code zonder knoppen).
 */
const M30_VERVANG = [
  ['signaal', 'soort IN ' + IN(SIGNAAL_V18), 'soort IN ' + IN(SIGNAAL_V30)],
];
function M30(db, vervang) { return M5(db, vervang || M30_VERVANG, 'migratie_30'); }

/*
 * wv980 (OVIS Intake stap 2, bouwplan § 3.3/§ 9 #2): leverancier krijgt knoop_id, de id van de organisatie in het OVIS-register
 * (secondbrain.knoop/entity, bv. 'org:voorbeeld'). Leeg tot de facturen-lens in stap 3 hem vult; de router leest hem niet in de schaduw.
 * Alleen een vorm-CHECK, geen verwijzing (het register staat in Supabase). LET OP terugrol: een release van vóór wv980 opent deze
 * database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 8` (de oude code noemt de
 * kolommen bij naam en hindert de lege kolom niet). Herhaalbaar: na zo'n terugrol voegt M8 alleen toe wat ontbreekt.
 */
function M8(db) {
  const kol = new Set(db.prepare('PRAGMA table_info(leverancier)').all().map((x) => x.name));
  if (!kol.has('knoop_id')) db.exec("ALTER TABLE leverancier ADD COLUMN knoop_id TEXT CHECK (knoop_id IS NULL OR (length(knoop_id) BETWEEN 2 AND 120 AND knoop_id NOT GLOB '*[^A-Za-z0-9:._-]*'))");
  db.exec('CREATE INDEX IF NOT EXISTS leverancier_knoop ON leverancier (knoop_id)');
}

/*
 * wv1405 (SEPA-batch, David 27-10-2026: "Met keuze voor aanpasbare betaaldatum voor elke betaling"): factuur.betaal_op (de zelf gekozen
 * uitvoerdatum; leeg = standaard, de vervaldatum) en factuur.uitvoer_op (de uitvoerdatum in de laatste batch; leeg na Ongedaan; de
 * bankcontrole telt "ingevoerd, niet gezien" pas vanaf die dag). sepa_batch + sepa_regel leggen vast wat er in elk bestand stond, zodat
 * (1) "al eerder in een batch" voor altijd te zien is, (2) hetzelfde bestand byte voor byte opnieuw te maken is (zelfde MsgId: de bank ziet
 * een dubbele upload) en (3) de bankcontrole de batchafschrijving (PmtInfId + totaal) aan de facturen koppelt. Alleen toevoegen (triggers),
 * zoals de audit; het bestand zelf wordt niet bewaard. De database dwingt af: nooit POT of Privé, de rekening hoort bij de entiteit en is een
 * gewone rekening met controle (geen bankluis; sinds M20/wv2445 mag bankluis wel), de factuur hoort bij die entiteit. LET OP terugrol: een release van vóór wv1405 opent deze
 * database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 9` (de oude code noemt de kolommen
 * bij naam en kent de twee tabellen niet). Herhaalbaar: na zo'n terugrol voegt M9 alleen toe wat ontbreekt.
 */
const M9_KOLOMMEN = {
  betaal_op: 'ALTER TABLE factuur ADD COLUMN betaal_op TEXT ' + DATUM('betaal_op'),
  uitvoer_op: 'ALTER TABLE factuur ADD COLUMN uitvoer_op TEXT ' + DATUM('uitvoer_op'),
};
const M9_REST = `
CREATE TABLE IF NOT EXISTS sepa_batch (
  id TEXT PRIMARY KEY ${ID('id')},
  rekening TEXT NOT NULL REFERENCES rekening(id),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit NOT IN ('prive','pot')),
  formaat TEXT NOT NULL CHECK (formaat IN ('pain.001.001.09')),
  msg_id TEXT NOT NULL UNIQUE CHECK (length(msg_id) BETWEEN 1 AND 35),
  cre_dt_tm TEXT NOT NULL CHECK (length(cre_dt_tm) = 19),
  initg_naam TEXT NOT NULL CHECK (length(initg_naam) BETWEEN 1 AND 70),
  dbtr_naam TEXT NOT NULL CHECK (length(dbtr_naam) BETWEEN 1 AND 70),
  dbtr_iban TEXT NOT NULL ${IBAN('dbtr_iban')},
  dbtr_bic TEXT CHECK (dbtr_bic IS NULL OR length(dbtr_bic) IN (8, 11)),
  aantal INTEGER NOT NULL CHECK (aantal BETWEEN 1 AND 500),
  totaal_centen INTEGER NOT NULL CHECK (totaal_centen > 0),
  sha256 TEXT NOT NULL ${SHA('sha256')},
  wie TEXT NOT NULL, wanneer TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sepa_regel (
  id INTEGER PRIMARY KEY,
  batch TEXT NOT NULL REFERENCES sepa_batch(id),
  factuur TEXT NOT NULL REFERENCES factuur(id),
  pmtinf_id TEXT NOT NULL CHECK (length(pmtinf_id) BETWEEN 1 AND 35),
  volgnr INTEGER NOT NULL CHECK (volgnr >= 1),
  positie INTEGER NOT NULL CHECK (positie >= 1),
  uitvoerdatum TEXT NOT NULL ${DATUM('uitvoerdatum')},
  centen INTEGER NOT NULL CHECK (centen > 0),
  iban TEXT NOT NULL ${IBAN('iban')},
  naam TEXT NOT NULL CHECK (length(naam) BETWEEN 1 AND 70),
  rmt TEXT ${JSONO('rmt')},
  UNIQUE (batch, factuur), UNIQUE (batch, positie)
);
CREATE INDEX IF NOT EXISTS sepa_regel_factuur ON sepa_regel (factuur);
CREATE INDEX IF NOT EXISTS sepa_regel_pmtinf ON sepa_regel (pmtinf_id);
CREATE TRIGGER IF NOT EXISTS sepa_batch_vast BEFORE UPDATE ON sepa_batch BEGIN SELECT RAISE(ABORT, 'sepa_vast: een batch verandert niet meer'); END;
CREATE TRIGGER IF NOT EXISTS sepa_batch_weg BEFORE DELETE ON sepa_batch BEGIN SELECT RAISE(ABORT, 'sepa_vast: een batch verandert niet meer'); END;
CREATE TRIGGER IF NOT EXISTS sepa_regel_vast BEFORE UPDATE ON sepa_regel BEGIN SELECT RAISE(ABORT, 'sepa_vast: een batch verandert niet meer'); END;
CREATE TRIGGER IF NOT EXISTS sepa_regel_weg BEFORE DELETE ON sepa_regel BEGIN SELECT RAISE(ABORT, 'sepa_vast: een batch verandert niet meer'); END;
CREATE TRIGGER IF NOT EXISTS sepa_batch_rekening BEFORE INSERT ON sepa_batch
WHEN NOT EXISTS (SELECT 1 FROM rekening r WHERE r.id = NEW.rekening AND r.entiteit = NEW.entiteit AND r.controle = 1 AND r.bank_formaat <> 'bankluis'
  AND r.iban = NEW.dbtr_iban AND r.entiteit NOT IN ('prive','pot'))
BEGIN SELECT RAISE(ABORT, 'sepa_rekening: de rekening hoort niet bij deze entiteit of kan geen batch'); END;
CREATE TRIGGER IF NOT EXISTS sepa_regel_factuur_ent BEFORE INSERT ON sepa_regel
WHEN NOT EXISTS (SELECT 1 FROM factuur f JOIN sepa_batch b ON b.id = NEW.batch WHERE f.id = NEW.factuur AND f.entiteit = b.entiteit AND f.soort = 'factuur'
  AND f.betaalspoor = 'te_betalen' AND f.valuta = 'EUR' AND f.incl = NEW.centen AND f.iban = NEW.iban)
BEGIN SELECT RAISE(ABORT, 'sepa_regel: de factuur hoort niet bij de batch (entiteit, te betalen, euro, bedrag en rekeningnummer moeten kloppen)'); END;
`;
function M9(db) {
  const kol = new Set(db.prepare('PRAGMA table_info(factuur)').all().map((x) => x.name));
  for (const [k, sql] of Object.entries(M9_KOLOMMEN)) if (!kol.has(k)) db.exec(sql);
  db.exec(M9_REST);
}

/*
 * wv1917 (David 28-10-2026 20:41: "Dit is er typisch eentje waar ik regels aan moet kunnen koppelen, bijvoorbeeld obv afzenderadres, en de
 * optie om handmatig aan te kunnen passen"): regels per afzender. Een regel koppelt een afzenderadres (of een heel domein) aan een
 * leverancier en zo nodig een entiteit en betaalwijze; hij gaat vóór tekstankers en tekst (facturen-kern beslisBericht). Alleen de eigenaar
 * maakt of verwijdert een regel (facturen.js, met een auditrij); een regel omzeilt nooit de IBAN-poort (een nieuw IBAN blijft nabellen).
 * LET OP terugrol: een release van vóór wv1917 opent deze database niet meer (schema_nieuwer); terugrollen = ook de database terugzetten
 * (backup/ van vóór de uitrol) of vooruit herstellen.
 */
const M12 = `
CREATE TABLE IF NOT EXISTS afzender_regel (
  id INTEGER PRIMARY KEY,
  soort TEXT NOT NULL CHECK (soort IN ('adres','domein')),
  patroon TEXT NOT NULL UNIQUE CHECK (length(patroon) BETWEEN 3 AND 254 AND patroon = lower(patroon) AND patroon NOT GLOB '*[ ,;<>"]*'
    AND ((soort = 'adres' AND patroon LIKE '%_@_%._%') OR (soort = 'domein' AND patroon NOT LIKE '%@%' AND patroon LIKE '%_._%'))),
  leverancier TEXT NOT NULL REFERENCES leverancier(id),
  entiteit TEXT REFERENCES entiteit(sleutel),
  betaalwijze TEXT CHECK (betaalwijze IS NULL OR betaalwijze IN ('zelf','incasso','betaald')),
  aangemaakt_door TEXT NOT NULL, aangemaakt_op TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS afzender_regel_leverancier ON afzender_regel (leverancier);
`;

/*
 * wv2043 (David 30-10-2026: "Hier is de transactielijst van ICS, vanaf 01-01-2026"): de creditcard als bron naast de bank. Op de zakelijke
 * rekening staat per maand alleen één ICS-incasso; welke betalingen erin zitten, staat hier. kaart = één creditcard (uitgever, klantnummer,
 * laatste 4 cijfers, entiteit, de rekening waar de maandincasso van afgaat); kaart_bestand = één ingelezen overzicht (ruwe bestand in
 * bankbron/, offsite zoals de bankexports); kaart_regel = één regel van ICS, idempotent op `sleutel` (sha256 van kaart + velden +
 * volgnummer onder gelijke regels). soort: transactie (telt in het maandoverzicht), betaling (de incasso op het volgende overzicht) of
 * autorisatie (nog niet geboekt, telt nooit). bedrag_centen in euro zoals ICS het geeft (+ = uitgave op de kaart, - = tegoed of betaling);
 * vreemde valuta met het oorspronkelijke bedrag (honderdsten). De ruwe velden veranderen nooit (trigger); alleen de koppelvelden (handelaar,
 * leverancier, factuur, factuur_archief) worden bijgewerkt. kaart_incasso koppelt een regel op de bank (maandincasso of correctieboeking) aan
 * het overzicht dat hij betaalt, zodat de aansluiting per overzicht één som is (de bank boekt soms incasso + storno + herincasso).
 * Nooit een volledig kaartnummer: alleen de laatste 4 (CHECK); de lezer weigert een bestand met een lange cijferreeks.
 * LET OP terugrol: een release van vóór wv2043 opent deze database niet meer (schema_nieuwer); lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 13` (de oude code kent de vier tabellen niet en hindert ze niet). Herhaalbaar (IF NOT EXISTS).
 * LET OP bij een latere migratie: kaart_regel en kaart_incasso verwijzen naar leverancier, factuur, factuur_archief en bank_transactie; een
 * herbouw van zo'n tabel (DROP + CREATE) met foreign_keys aan loopt hierop vast (diffreview wv2043 KAN 11).
 */
const M13 = `
CREATE TABLE IF NOT EXISTS kaart (
  id TEXT PRIMARY KEY ${ID('id')},
  uitgever TEXT NOT NULL CHECK (uitgever IN ('ICS')),
  klantnummer TEXT NOT NULL UNIQUE CHECK (length(klantnummer) BETWEEN 4 AND 12 AND klantnummer NOT GLOB '*[^0-9]*'),
  laatste4 TEXT NOT NULL CHECK (length(laatste4) = 4 AND laatste4 NOT GLOB '*[^0-9]*'),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  rekening TEXT NOT NULL REFERENCES rekening(id),
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 100),
  aangemaakt_door TEXT NOT NULL, aangemaakt_op TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kaart_bestand (
  id TEXT PRIMARY KEY ${ID('id')},
  kaart TEXT NOT NULL REFERENCES kaart(id),
  sha256 TEXT NOT NULL UNIQUE ${SHA('sha256')},
  formaat TEXT NOT NULL CHECK (formaat IN ('ics_csv')),
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 255),
  periode_van TEXT ${DATUM('periode_van')}, periode_tot TEXT ${DATUM('periode_tot')},
  aantal INTEGER NOT NULL CHECK (aantal >= 0), nieuw INTEGER NOT NULL CHECK (nieuw >= 0),
  bron_bewaard INTEGER NOT NULL DEFAULT 0 ${BOOL('bron_bewaard')},
  herkomst TEXT CHECK (herkomst IS NULL OR length(herkomst) <= 300),
  geupload_door TEXT NOT NULL, geupload_op TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kaart_regel (
  id TEXT PRIMARY KEY ${ID('id')},
  kaart TEXT NOT NULL REFERENCES kaart(id),
  bestand TEXT NOT NULL REFERENCES kaart_bestand(id),
  sleutel TEXT NOT NULL UNIQUE ${SHA('sleutel')},
  soort TEXT NOT NULL CHECK (soort IN ('transactie','betaling','autorisatie')),
  transactiedatum TEXT NOT NULL ${DATUM('transactiedatum')}, boekdatum TEXT ${DATUM('boekdatum')},
  omschrijving TEXT NOT NULL CHECK (length(omschrijving) BETWEEN 1 AND 200),
  bedrag_centen INTEGER NOT NULL,
  valuta_orig TEXT CHECK (valuta_orig IS NULL OR (length(valuta_orig) = 3 AND valuta_orig NOT GLOB '*[^A-Z]*')),
  bedrag_orig_centen INTEGER,
  merchant_categorie TEXT CHECK (merchant_categorie IS NULL OR length(merchant_categorie) <= 100),
  mcc TEXT CHECK (mcc IS NULL OR (length(mcc) = 4 AND mcc NOT GLOB '*[^0-9]*')),
  land TEXT CHECK (land IS NULL OR (length(land) BETWEEN 2 AND 3 AND land NOT GLOB '*[^A-Z]*')),
  overzicht TEXT CHECK (overzicht IS NULL OR overzicht GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  laatste4 TEXT CHECK (laatste4 IS NULL OR (length(laatste4) = 4 AND laatste4 NOT GLOB '*[^0-9]*')),
  handelaar TEXT CHECK (handelaar IS NULL OR length(handelaar) <= 100),
  leverancier TEXT REFERENCES leverancier(id),
  factuur TEXT REFERENCES factuur(id),
  factuur_archief TEXT REFERENCES factuur_archief(id),
  koppeling_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  CHECK (soort = 'autorisatie' OR overzicht IS NOT NULL),
  CHECK (soort = 'transactie' OR (factuur IS NULL AND factuur_archief IS NULL AND leverancier IS NULL))
);
CREATE INDEX IF NOT EXISTS kaart_regel_overzicht ON kaart_regel (kaart, overzicht);
CREATE INDEX IF NOT EXISTS kaart_regel_datum ON kaart_regel (transactiedatum);
CREATE INDEX IF NOT EXISTS kaart_regel_leverancier ON kaart_regel (leverancier);
CREATE UNIQUE INDEX IF NOT EXISTS kaart_regel_factuur ON kaart_regel (factuur) WHERE factuur IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS kaart_regel_archief ON kaart_regel (factuur_archief) WHERE factuur_archief IS NOT NULL;
CREATE TABLE IF NOT EXISTS kaart_incasso (
  transactie TEXT PRIMARY KEY REFERENCES bank_transactie(id),
  kaart TEXT NOT NULL REFERENCES kaart(id),
  overzicht TEXT NOT NULL CHECK (overzicht GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  methode TEXT NOT NULL CHECK (methode IN ('omschrijving','datum')),
  wie TEXT NOT NULL, wanneer TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kaart_incasso_overzicht ON kaart_incasso (kaart, overzicht);
CREATE TRIGGER IF NOT EXISTS kaart_regel_vast BEFORE UPDATE OF kaart, bestand, sleutel, soort, transactiedatum, boekdatum, omschrijving, bedrag_centen,
  valuta_orig, bedrag_orig_centen, merchant_categorie, mcc, land, overzicht, laatste4, aangemaakt_op ON kaart_regel
BEGIN SELECT RAISE(ABORT, 'kaart_regel_vast: een regel van de kaartuitgever verandert niet'); END;
CREATE TRIGGER IF NOT EXISTS kaart_regel_laatste4 BEFORE INSERT ON kaart_regel
WHEN NEW.laatste4 IS NOT NULL AND NEW.laatste4 IS NOT (SELECT laatste4 FROM kaart WHERE id = NEW.kaart)
BEGIN SELECT RAISE(ABORT, 'kaart_regel_laatste4: de regel hoort bij een andere kaart'); END;
CREATE TRIGGER IF NOT EXISTS kaart_bestand_kaart BEFORE INSERT ON kaart_regel
WHEN NOT EXISTS (SELECT 1 FROM kaart_bestand WHERE id = NEW.bestand AND kaart = NEW.kaart)
BEGIN SELECT RAISE(ABORT, 'kaart_regel_bestand: het bestand hoort bij een andere kaart'); END;
-- een incasso hoort bij de rekening van de kaart
CREATE TRIGGER IF NOT EXISTS kaart_incasso_rekening BEFORE INSERT ON kaart_incasso
WHEN NOT EXISTS (SELECT 1 FROM bank_transactie t JOIN kaart k ON k.id = NEW.kaart WHERE t.id = NEW.transactie AND t.rekening = k.rekening)
BEGIN SELECT RAISE(ABORT, 'kaart_incasso_rekening: de bankregel staat niet op de rekening van de kaart'); END;
CREATE TRIGGER IF NOT EXISTS kaart_incasso_vast BEFORE UPDATE ON kaart_incasso
BEGIN SELECT RAISE(ABORT, 'kaart_incasso_vast: weghalen en opnieuw koppelen, niet wijzigen'); END;
`;

/*
 * wv2056 (David 30-10-2026, Ja op "PayPal zakelijk — lezen met een sleutel die technisch ook kan terugbetalen?"): de zakelijke PayPal-rekening
 * als bron naast de bank. Op de zakelijke rekening staan alleen losse "PayPal Europe"-posten ("<bankreferentie>/PAYPAL"); welke betaling
 * erachter zit, staat hier. paypal_regel = één transactie uit PayPal Transaction Search (GET /v1/reporting/transactions), sleutel = het
 * transaction_id van PayPal. bedrag_centen met het teken van PayPal (- = van het PayPal-saldo af, + = erbij), in de valuta van de regel.
 * event_code is de PayPal-code (T0003/T0006 betaling, T0200 omwisseling, T0300 opwaardering van de bank, T0403 terugstorting naar de bank,
 * T0700 opwaardering van een kaart, T1107 terugbetaling ontvangen). ref = paypal_reference_id (de betaling waar een omwisseling, opwaardering
 * of terugbetaling bij hoort); bank_ref = het nummer dat de bank in de omschrijving zet (T03/T04). PayPal kan de status nog wijzigen
 * (P → S, V): de ruwe velden worden dan bijgewerkt (auditrij), het id nooit. tegenpartij, onderwerp en factuurnummer zijn tekst van derden
 * (gegeven, begrensd en geschoond, zonder mailadressen); geen mailadres, telefoon of adres van derden. bank_transactie koppelt een
 * opwaardering of terugstorting aan precies één post op de bank (zelfde bedrag op de cent); leverancier/factuur alleen op een betaling.
 * LET OP terugrol: een release van vóór wv2056 opent deze database niet meer (schema_nieuwer); lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 14` (de oude code kent de tabel niet en hindert hem niet). Herhaalbaar (IF NOT EXISTS).
 */
const M14 = `
CREATE TABLE IF NOT EXISTS paypal_regel (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 8 AND 30 AND id NOT GLOB '*[^A-Z0-9]*'),
  account TEXT NOT NULL CHECK (length(account) BETWEEN 5 AND 30 AND account NOT GLOB '*[^A-Z0-9]*'),
  event_code TEXT NOT NULL CHECK (event_code GLOB 'T[0-9][0-9][0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('S','P','V','F','D')),
  tijdstip TEXT NOT NULL CHECK (tijdstip GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  datum TEXT NOT NULL ${DATUM('datum')},
  bedrag_centen INTEGER NOT NULL,
  valuta TEXT NOT NULL CHECK (length(valuta) = 3 AND valuta NOT GLOB '*[^A-Z]*'),
  kosten_centen INTEGER,
  saldo_na_centen INTEGER,
  ref TEXT CHECK (ref IS NULL OR (length(ref) BETWEEN 4 AND 40 AND ref NOT GLOB '*[^A-Z0-9-]*')),
  ref_soort TEXT CHECK (ref_soort IS NULL OR ref_soort IN ('ODR','TXN','SUB','PAP')),
  bank_ref TEXT CHECK (bank_ref IS NULL OR (length(bank_ref) BETWEEN 4 AND 30 AND bank_ref NOT GLOB '*[^A-Z0-9]*')),
  tegenpartij TEXT CHECK (tegenpartij IS NULL OR length(tegenpartij) <= 100),
  land TEXT CHECK (land IS NULL OR (length(land) = 2 AND land NOT GLOB '*[^A-Z]*')),
  onderwerp TEXT CHECK (onderwerp IS NULL OR length(onderwerp) <= 200),
  factuurnummer TEXT CHECK (factuurnummer IS NULL OR length(factuurnummer) <= 64),
  bijgewerkt_paypal TEXT,
  bank_transactie TEXT REFERENCES bank_transactie(id),
  leverancier TEXT REFERENCES leverancier(id),
  factuur TEXT REFERENCES factuur(id),
  factuur_archief TEXT REFERENCES factuur_archief(id),
  koppeling_op TEXT,
  aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT,
  CHECK (bank_transactie IS NULL OR bank_ref IS NOT NULL),
  CHECK ((leverancier IS NULL AND factuur IS NULL AND factuur_archief IS NULL) OR (event_code GLOB 'T00[0-9][0-9]' AND bedrag_centen < 0))
);
CREATE INDEX IF NOT EXISTS paypal_regel_datum ON paypal_regel (datum);
CREATE INDEX IF NOT EXISTS paypal_regel_ref ON paypal_regel (ref);
CREATE INDEX IF NOT EXISTS paypal_regel_leverancier ON paypal_regel (leverancier);
CREATE UNIQUE INDEX IF NOT EXISTS paypal_regel_bank ON paypal_regel (bank_transactie) WHERE bank_transactie IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS paypal_regel_factuur ON paypal_regel (factuur) WHERE factuur IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS paypal_regel_archief ON paypal_regel (factuur_archief) WHERE factuur_archief IS NOT NULL;
-- een PayPal-post op de bank is nooit privé, en het bedrag moet op de cent kloppen (opwaardering + = afschrijving -, terugstorting - = bijschrijving +)
CREATE TRIGGER IF NOT EXISTS paypal_regel_bank_ins BEFORE INSERT ON paypal_regel
WHEN NEW.bank_transactie IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bank_transactie t WHERE t.id = NEW.bank_transactie AND t.entiteit <> 'prive' AND t.bedrag_centen = -NEW.bedrag_centen AND NEW.valuta = 'EUR')
BEGIN SELECT RAISE(ABORT, 'paypal_regel_bank: bankpost past niet (bedrag, valuta of privé)'); END;
CREATE TRIGGER IF NOT EXISTS paypal_regel_bank_upd BEFORE UPDATE OF bank_transactie, bedrag_centen, valuta ON paypal_regel
WHEN NEW.bank_transactie IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bank_transactie t WHERE t.id = NEW.bank_transactie AND t.entiteit <> 'prive' AND t.bedrag_centen = -NEW.bedrag_centen AND NEW.valuta = 'EUR')
BEGIN SELECT RAISE(ABORT, 'paypal_regel_bank: bankpost past niet (bedrag, valuta of privé)'); END;
CREATE TRIGGER IF NOT EXISTS paypal_regel_id_vast BEFORE UPDATE OF id, account, aangemaakt_op ON paypal_regel
BEGIN SELECT RAISE(ABORT, 'paypal_regel_vast: id, account en aanmaakmoment veranderen niet'); END;
`;

// wv2316: het maandelijkse boekstuk Google Home Premium Advanced naar André (facturen-boekstuk.js; ontwerp vault 01_Ontwikkeling/Boekstuk Google
// Home - maandelijks zelf naar André (ontwerp 3-11-2026).md). Eén rij per abonnement en termijn = de grens tegen dubbel versturen (de rij
// 'verzenden' staat vóór de aanroep van de verzender). Rijen gaan nooit weg en alleen vooruit (trigger); een bestelnummer gaat hooguit één
// keer de deur uit (unieke index). De eenmalige vrijgave (Ja met verse vingerafdruk) in boekstuk_vrijgave. Geen mailtekst of PDF erin.
const M19 = `
CREATE TABLE IF NOT EXISTS boekstuk_verzending (
  abonnement TEXT NOT NULL CHECK (abonnement IN ('google-home')),
  termijn TEXT NOT NULL CHECK (termijn GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('verzenden','verstuurd','onzeker','onzeker_gemeld','concept_bezig','concept','concept_mislukt','concept_onzeker','door_david','niet_gemaakt')),
  n INTEGER CHECK (n IS NULL OR n BETWEEN 1 AND 9999),
  aan TEXT CHECK (aan IS NULL OR length(aan) BETWEEN 3 AND 200),
  pdf_sha256 TEXT CHECK (pdf_sha256 IS NULL OR (length(pdf_sha256) = 64 AND pdf_sha256 NOT GLOB '*[^0-9a-f]*')),
  play_id TEXT CHECK (play_id IS NULL OR length(play_id) <= 40),
  paypal_id TEXT CHECK (paypal_id IS NULL OR length(paypal_id) <= 40),
  message_id TEXT CHECK (message_id IS NULL OR length(message_id) <= 80),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  verzonden_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  bijgewerkt_op TEXT NOT NULL,
  PRIMARY KEY (abonnement, termijn)
);
CREATE UNIQUE INDEX IF NOT EXISTS boekstuk_verzending_n ON boekstuk_verzending (abonnement, n)
  WHERE n IS NOT NULL AND status IN ('verzenden','verstuurd','onzeker','onzeker_gemeld');
CREATE TRIGGER IF NOT EXISTS boekstuk_verzending_blijft BEFORE DELETE ON boekstuk_verzending BEGIN SELECT RAISE(ABORT, 'boekstuk_verzending: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS boekstuk_verzending_vooruit BEFORE UPDATE ON boekstuk_verzending
  WHEN NEW.abonnement IS NOT OLD.abonnement OR NEW.termijn IS NOT OLD.termijn OR NEW.n IS NOT OLD.n OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'verzenden' AND NEW.status IN ('verstuurd','onzeker','concept_bezig')) OR
      (OLD.status = 'onzeker' AND NEW.status IN ('verstuurd','onzeker_gemeld')) OR
      (OLD.status = 'concept_bezig' AND NEW.status IN ('concept','concept_mislukt','concept_onzeker'))))
  BEGIN SELECT RAISE(ABORT, 'boekstuk_verzending: alleen vooruit'); END;
CREATE TABLE IF NOT EXISTS boekstuk_vrijgave (
  id INTEGER PRIMARY KEY,
  abonnement TEXT NOT NULL CHECK (abonnement IN ('google-home')),
  aan TEXT NOT NULL CHECK (length(aan) BETWEEN 3 AND 200),
  abo_hash TEXT NOT NULL CHECK (length(abo_hash) = 64),
  kaart_sleutel TEXT UNIQUE CHECK (kaart_sleutel IS NULL OR kaart_sleutel GLOB 'boekstuk-vrijgave-[0-9]*'),
  kaart_tekst_hash TEXT CHECK (kaart_tekst_hash IS NULL OR length(kaart_tekst_hash) = 64),
  vraag_id TEXT CHECK (vraag_id IS NULL OR length(vraag_id) <= 40),
  bevestiging TEXT CHECK (bevestiging IS NULL OR length(bevestiging) <= 40),
  bevestigd_op TEXT,
  ingetrokken_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  CHECK (vraag_id IS NULL OR (bevestiging IS NOT NULL AND bevestigd_op IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS boekstuk_vrijgave_blijft BEFORE DELETE ON boekstuk_vrijgave BEGIN SELECT RAISE(ABORT, 'boekstuk_vrijgave: rijen blijven'); END;
`;

/*
 * wv2445 (David 5-11-2026 08:49: "Waarom heb ik plots geen batchfunctie meer voor Tolgaarde en Kostenmaatschap in de Facturen app?"): sinds
 * 4-11 (wv2409/wv2414) komen ook de zakelijke betaalrekeningen via de bankluis (Enable Banking) binnen. M9 sloot bankluis uit omdat dat toen
 * alleen de POT was; daardoor kon geen enkele zakelijke rekening meer een batch. Nu: de rekening hoort bij de entiteit, heeft controle en de
 * entiteit is geen POT of Privé (de POT blijft uitgesloten op entiteit, niet meer op het bankformaat). LET OP terugrol: een release van vóór
 * wv2445 opent deze database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 20` (de oude code
 * kiest zelf geen bankluis-rekening meer; de ruimere trigger hindert haar niet). Herhaalbaar: M20 vervangt de trigger altijd.
 */
const M20 = `
DROP TRIGGER IF EXISTS sepa_batch_rekening;
CREATE TRIGGER sepa_batch_rekening BEFORE INSERT ON sepa_batch
WHEN NOT EXISTS (SELECT 1 FROM rekening r WHERE r.id = NEW.rekening AND r.entiteit = NEW.entiteit AND r.controle = 1
  AND r.iban = NEW.dbtr_iban AND r.entiteit NOT IN ('prive','pot'))
BEGIN SELECT RAISE(ABORT, 'sepa_rekening: de rekening hoort niet bij deze entiteit of kan geen batch'); END;
`;

/*
 * wv2465 (David 5-11-2026 ± 12:00: "SEPA batches van Tolgaarde, mogen zodra ik ze aangemaakt heb, automatisch naar
 * nogbetalen@huisartsentolgaarde.nl. Niet als concept, gewoon door."; Ja met verse vingerafdruk 12:21, grondwet 1 aanvulling 5-11-2026).
 * Eén rij per batch = de grens tegen dubbel versturen: de rij ontstaat in dezelfde transactie als de batch (alleen een batch die David zelf in
 * zijn app maakte), 'verzenden' staat vóór de aanroep van de verzender, en een rij gaat nooit weg en alleen vooruit (trigger). Hetzelfde
 * bestand opnieuw downloaden maakt geen rij. Geen mailtekst of bijlage erin, alleen de sha256 van wat er ging.
 */
const M21 = `
CREATE TABLE IF NOT EXISTS sepa_verzending (
  batch TEXT PRIMARY KEY REFERENCES sepa_batch(id),
  msg_id TEXT NOT NULL UNIQUE,
  entiteit TEXT NOT NULL CHECK (entiteit IN ('tolgaarde')),
  modus TEXT NOT NULL CHECK (modus IN ('auto','concept')),
  status TEXT NOT NULL CHECK (status IN ('wacht','verzenden','verstuurd','onzeker','concept_bezig','concept','concept_mislukt','concept_onzeker')),
  aan TEXT NOT NULL CHECK (aan = 'nogbetalen@huisartsentolgaarde.nl'),
  xml_sha256 TEXT CHECK (xml_sha256 IS NULL OR (length(xml_sha256) = 64 AND xml_sha256 NOT GLOB '*[^0-9a-f]*')),
  pdf_sha256 TEXT CHECK (pdf_sha256 IS NULL OR (length(pdf_sha256) = 64 AND pdf_sha256 NOT GLOB '*[^0-9a-f]*')),
  message_id TEXT CHECK (message_id IS NULL OR length(message_id) <= 80),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  verzonden_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  bijgewerkt_op TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS sepa_verzending_blijft BEFORE DELETE ON sepa_verzending BEGIN SELECT RAISE(ABORT, 'sepa_verzending: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS sepa_verzending_vooruit BEFORE UPDATE ON sepa_verzending
  WHEN NEW.batch IS NOT OLD.batch OR NEW.msg_id IS NOT OLD.msg_id OR NEW.entiteit IS NOT OLD.entiteit OR NEW.modus IS NOT OLD.modus
    OR NEW.aan IS NOT OLD.aan OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'wacht' AND NEW.status IN ('verzenden','concept_bezig')) OR
      (OLD.status = 'verzenden' AND NEW.status IN ('verstuurd','onzeker','concept_bezig')) OR
      (OLD.status = 'onzeker' AND NEW.status = 'verstuurd') OR
      (OLD.status = 'concept_bezig' AND NEW.status IN ('concept','concept_mislukt','concept_onzeker'))))
  BEGIN SELECT RAISE(ABORT, 'sepa_verzending: alleen vooruit'); END;
`;

/*
 * wv2480 (David 5-11-2026 ± 12:50: "Laten we dit per debiteur doen; Keuze 'Klaarzetten als concept of direct verzenden?' die bij debiteuren
 * onthouden wordt"; Ja met verse vingerafdruk 14:31, grondwet 1 aanvulling 5-11-2026). Per leverancier de keuze concept of direct, met een
 * versie die bij elke wijziging omhoog moet (trigger). Bevestigen legt op de opdracht een snapshot vast (keuze + versie); die ligt daarna vast.
 * Direct alleen als snapshot en leverancier bij het reserveren nog gelijk zijn (directBesluit). Zonder leverancier: snapshot NULL = concept.
 * Terugrol: een release van vóór wv2480 opent deze database niet (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE
 * versie = 22` (de oude code kijkt niet naar de nieuwe kolommen) en meta versturen_vrijgegeven weghalen.
 */
// Herhaalbaar (een lichte terugrol haalt alleen de rij uit schema_migratie): een kolom die er al is, wordt niet opnieuw toegevoegd.
const M22_KOLOMMEN = [
  ['leverancier', 'verzendwijze', "TEXT NOT NULL DEFAULT 'concept' CHECK (verzendwijze IN ('concept','direct'))"],
  ['leverancier', 'verzendwijze_versie', 'INTEGER NOT NULL DEFAULT 0 CHECK (verzendwijze_versie >= 0)'],
  ['opdracht', 'verzendwijze_bij_bevestigen', "TEXT CHECK (verzendwijze_bij_bevestigen IS NULL OR verzendwijze_bij_bevestigen IN ('concept','direct'))"],
  ['opdracht', 'verzendwijze_versie', 'INTEGER CHECK (verzendwijze_versie IS NULL OR verzendwijze_versie >= 0)'],
];
function M22(db) {
  for (const [t, k, def] of M22_KOLOMMEN) {
    if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(t, k)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + k + ' ' + def);
  }
  db.exec(M22_TRIGGERS);
}
const M22_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS leverancier_verzendwijze_versie BEFORE UPDATE ON leverancier
  WHEN NEW.verzendwijze_versie < OLD.verzendwijze_versie OR (NEW.verzendwijze IS NOT OLD.verzendwijze AND NEW.verzendwijze_versie <= OLD.verzendwijze_versie)
  BEGIN SELECT RAISE(ABORT, 'leverancier_verzendwijze: bij een andere keuze gaat de versie omhoog, nooit omlaag'); END;
CREATE TRIGGER IF NOT EXISTS opdracht_verzendwijze_vast BEFORE UPDATE ON opdracht
  WHEN NEW.verzendwijze_bij_bevestigen IS NOT OLD.verzendwijze_bij_bevestigen OR NEW.verzendwijze_versie IS NOT OLD.verzendwijze_versie
  BEGIN SELECT RAISE(ABORT, 'opdracht: de verzendwijze van Bevestigen ligt vast'); END;
`;

/*
 * wv3914 (besluitenpagina nr 195 = 2C95, David Ja 22-11-2026 18:19): "Bevestig en verstuur" per factuur. De opdracht draagt direct_knop = 1 als
 * David zelf op die knop drukte (in zijn app, verse vingerafdruk); dat ligt vast vanaf het aanmaken (trigger). directBesluit laat zo'n opdracht
 * direct gaan zonder de keuze van de leverancier, alleen zolang meta versturen_per_factuur = '1' (schakelaar; aan pas na de registerrij
 * inkoop-direct-knop) en verder met precies dezelfde eisen. Terugrol: `DELETE FROM schema_migratie WHERE versie = 29` (oude code kijkt niet
 * naar de kolom) en meta versturen_per_factuur weghalen. Herhaalbaar.
 */
function M29(db) {
  if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get('opdracht', 'direct_knop')) {
    db.exec('ALTER TABLE opdracht ADD COLUMN direct_knop INTEGER CHECK (direct_knop IS NULL OR direct_knop = 1)');
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS opdracht_direct_knop_vast BEFORE UPDATE ON opdracht
  WHEN NEW.direct_knop IS NOT OLD.direct_knop
  BEGIN SELECT RAISE(ABORT, 'opdracht: Bevestig en verstuur ligt vast vanaf het aanmaken'); END;`);
}

/*
 * wv2842 (David 9-11-2026 15:32: "Mag wel ook batch voor gemaakt, we hebben tegenwoordig de Batch-extensie die batches invoert voor ons"):
 * de POT mag een SEPA-batch. ABN neemt op de POT-rekening (particulier) geen batchbestand aan; David zet het bestand met de Chrome-extensie
 * POT-invoer als losse overboekingen in de ABN-takenlijst en ondertekent daar zelf. Privé blijft uitgesloten. Twee stappen in één transactie:
 * (1) de CHECK op sepa_batch.entiteit verruimen van NOT IN ('prive','pot') naar <> 'prive' (zelfde weg als M5: writable_schema, één vervanging,
 * al verruimd = overslaan; een CHECK verruimen verandert niets aan de opgeslagen rijen) en (2) de trigger sepa_batch_rekening vervangen
 * (rekening hoort bij de entiteit, controle, zelfde IBAN, entiteit niet prive). sepa_verzending (M21) blijft vast op Tolgaarde (CHECK); de
 * nieuwe trigger sepa_verzending_batch_entiteit eist bovendien dat de rij dezelfde entiteit en MsgId heeft als zijn batch. Een POT-batch kan
 * daar dus nooit een rij krijgen (ook niet onder de naam tolgaarde) en wordt nooit vanzelf gemaild (grondwet 1). LET OP terugrol: een release van vóór wv2842 opent deze database niet meer
 * (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 23` (de oude code kiest zelf nooit een POT-rekening;
 * de ruimere CHECK en trigger hinderen haar niet; een bestaande POT-batch toont zij gewoon in de lijst). Herhaalbaar.
 */
const M23_VERVANG = [
  ['sepa_batch', "CHECK (entiteit NOT IN ('prive','pot'))", "CHECK (entiteit <> 'prive')"],
];
const M23_TRIGGER = `
DROP TRIGGER IF EXISTS sepa_batch_rekening;
CREATE TRIGGER sepa_batch_rekening BEFORE INSERT ON sepa_batch
WHEN NOT EXISTS (SELECT 1 FROM rekening r WHERE r.id = NEW.rekening AND r.entiteit = NEW.entiteit AND r.controle = 1
  AND r.iban = NEW.dbtr_iban AND r.entiteit <> 'prive')
BEGIN SELECT RAISE(ABORT, 'sepa_rekening: de rekening hoort niet bij deze entiteit of kan geen batch'); END;
CREATE TRIGGER IF NOT EXISTS sepa_verzending_batch_entiteit BEFORE INSERT ON sepa_verzending
WHEN NOT EXISTS (SELECT 1 FROM sepa_batch b WHERE b.id = NEW.batch AND b.entiteit = NEW.entiteit AND b.msg_id = NEW.msg_id)
BEGIN SELECT RAISE(ABORT, 'sepa_verzending: de rij hoort bij een batch van dezelfde entiteit en MsgId'); END;
`;
function M23(db, vervang) { M5(db, vervang || M23_VERVANG, 'migratie_23'); db.exec(M23_TRIGGER); }

/*
 * wv2958 (David 12-11-2026, Ja op "Zal ik Facturen het ICS-overzicht ook als PDF laten inlezen"): het maandelijkse rekeningoverzicht van ICS
 * als PDF naast de CSV-export. De CHECK op kaart_bestand.formaat verruimen naar ('ics_csv','ics_pdf') (zelfde weg als M5: writable_schema,
 * één vervanging, al verruimd = overslaan; een CHECK verruimen verandert niets aan de opgeslagen rijen) en de kolom kaart_bestand.overzicht
 * erbij (alleen bij een PDF gevuld; review Codex wv2958 ronde 2; ALTER TABLE ADD COLUMN, overgeslagen als hij er al is). LET OP terugrol: een
 * release van vóór wv2958 opent deze database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 24`
 * (de oude code leest kaart_bestand.formaat en .overzicht niet; een PDF-bestand en zijn regels hinderen haar niet). Herhaalbaar.
 */
const M24_VERVANG = [
  ['kaart_bestand', "formaat TEXT NOT NULL CHECK (formaat IN ('ics_csv'))", "formaat TEXT NOT NULL CHECK (formaat IN ('ics_csv','ics_pdf'))"],
];
/*
 * wv3074 (David 14-11-2026 19:37, Anders op "Twee facturen voor de boekhouder — opnieuw als concept klaarzetten?": "Soms komt er iets foutief
 * terecht. Bijvoorbeeld een dubbele factuur, of iets wat ik zelf al eens had doorgestuurd. Dan delete ik het concept bewust"): factuurstatus
 * 'concept_verwijderd' — het Gmail-concept staat niet meer in Concepten en niet in Verzonden. Zelfde weg als M5 (writable_schema, één
 * vervanging, al verruimd = overslaan; een CHECK verruimen verandert niets aan de opgeslagen rijen). LET OP terugrol: een release van vóór
 * wv3074 opent deze database niet meer (schema_nieuwer); lichtste terugrol is eerst de rijen terug op concept_klaar
 * (`UPDATE factuur SET status = 'concept_klaar' WHERE status = 'concept_verwijderd'`) en dan `DELETE FROM schema_migratie WHERE versie = 25`
 * (de verruimde CHECK hindert de oude code niet). Herhaalbaar.
 */
const M25_VERVANG = [
  ['factuur', 'status TEXT NOT NULL CHECK (status IN ' + IN(STATUS_V1) + ')', 'status TEXT NOT NULL CHECK (status IN ' + IN(STATUS_V25) + ')',
    ['status TEXT NOT NULL CHECK (status IN ' + IN(STATUS_V34) + ')']],   // wv4490: M34 verruimde verder = ook al verruimd
];
function M25(db, vervang) { return M5(db, vervang || M25_VERVANG, 'migratie_25'); }

function M24(db, vervang) {
  M5(db, vervang || M24_VERVANG, 'migratie_24');
  // het overzicht (JJJJ-MM) waar een PDF-bestand het hele rekeningoverzicht van is; een latere CSV slaat regels van dat overzicht over
  if (!db.prepare('PRAGMA table_info(kaart_bestand)').all().some((k) => k.name === 'overzicht')) {
    db.exec("ALTER TABLE kaart_bestand ADD COLUMN overzicht TEXT CHECK (overzicht IS NULL OR overzicht GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]')");
  }
}

/*
 * wv3369 (David 19-11-2026 12:17: "Wij zetten geen betalingen meer klaar. Alles wat normaal klaargezet zou worden als betaling, zetten we
 * nu als verzenden naar Cynthia (nogbetalen@huisartsentolgaarde.nl) ... DIRECT naar haar"; Ja met verse vingerafdruk 12:58, vraag-id
 * 44356c0a, registerrij nogbetalen-cynthia). Eén rij per factuur per aanleiding (en volgnummer, voor "stuur opnieuw" in fase 2) = de grens
 * tegen dubbel versturen, naar het patroon van sepa_verzending (M21): de rij ontstaat in dezelfde transactie als Bevestigen, 'verzenden'
 * staat vóór de aanroep van de verzender, een rij gaat nooit weg en alleen vooruit (trigger). Drie lagen tegen een verkeerd adres: vaste
 * constante in facturen.js, de CHECK hieronder, de witte lijst van de verzender. Privé nooit (CHECK + trigger), alleen-eigenaar en
 * creditnota nooit (trigger op de factuur). claim_dag = de Amsterdamse dag waarop de rij naar 'verzenden' ging (dagplafond, in dezelfde
 * transactie geteld). Geen mailtekst of bijlage erin, alleen de LET OP-regels (de app toont ze) en de sha256 van de bijlage.
 * Terugrol: een release van vóór wv3369 opent deze database niet (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE
 * versie = 26` (de oude code kijkt niet naar de tabel; de trigger op terugdraaien zit in deze code, niet in de database). Herhaalbaar.
 */
const NOGBETALEN_AAN = 'nogbetalen@huisartsentolgaarde.nl';
const M26 = `
CREATE TABLE IF NOT EXISTS betaal_verzending (
  id TEXT PRIMARY KEY ${ID('id')},
  factuur TEXT NOT NULL REFERENCES factuur(id),
  aanleiding TEXT NOT NULL CHECK (aanleiding IN ('bevestigen','knop','toch_zelf')),
  volgnummer INTEGER NOT NULL DEFAULT 1 CHECK (volgnummer BETWEEN 1 AND 9),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  aan TEXT NOT NULL CHECK (aan = '${NOGBETALEN_AAN}'),
  status TEXT NOT NULL CHECK (status IN ('wacht','verzenden','verstuurd','onzeker','mislukt','vervallen')),
  verstuur_na TEXT NOT NULL,
  let_op TEXT NOT NULL DEFAULT '[]' ${JSONL('let_op')},
  zonder_bijlage INTEGER NOT NULL DEFAULT 0 ${BOOL('zonder_bijlage')},
  bijlage_sha256 TEXT CHECK (bijlage_sha256 IS NULL OR (length(bijlage_sha256) = 64 AND bijlage_sha256 NOT GLOB '*[^0-9a-f]*')),
  claim_dag TEXT ${DATUM('claim_dag')},
  message_id TEXT CHECK (message_id IS NULL OR length(message_id) <= 80),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  verzonden_op TEXT,
  aangemaakt_door TEXT NOT NULL,
  aangemaakt_op TEXT NOT NULL,
  bijgewerkt_op TEXT NOT NULL,
  UNIQUE (factuur, aanleiding, volgnummer)
);
CREATE INDEX IF NOT EXISTS betaal_verzending_status ON betaal_verzending (status, verstuur_na);
CREATE INDEX IF NOT EXISTS betaal_verzending_dag ON betaal_verzending (claim_dag);
CREATE TRIGGER IF NOT EXISTS betaal_verzending_blijft BEFORE DELETE ON betaal_verzending BEGIN SELECT RAISE(ABORT, 'betaal_verzending: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS betaal_verzending_nieuw BEFORE INSERT ON betaal_verzending
WHEN NEW.status <> 'wacht' OR NOT EXISTS (SELECT 1 FROM factuur f WHERE f.id = NEW.factuur AND f.entiteit = NEW.entiteit AND f.entiteit <> 'prive'
  AND f.alleen_eigenaar = 0 AND f.soort = 'factuur' AND f.betaalspoor = 'te_betalen' AND f.bevestigd_op IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'betaal_verzending: alleen een bevestigde, zelf te betalen factuur van een zakelijke entiteit'); END;
CREATE TRIGGER IF NOT EXISTS betaal_verzending_vooruit BEFORE UPDATE ON betaal_verzending
  WHEN NEW.id IS NOT OLD.id OR NEW.factuur IS NOT OLD.factuur OR NEW.aanleiding IS NOT OLD.aanleiding OR NEW.volgnummer IS NOT OLD.volgnummer
    OR NEW.entiteit IS NOT OLD.entiteit OR NEW.aan IS NOT OLD.aan OR NEW.verstuur_na IS NOT OLD.verstuur_na
    OR NEW.aangemaakt_door IS NOT OLD.aangemaakt_door OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (OLD.claim_dag IS NOT NULL AND NEW.claim_dag IS NOT OLD.claim_dag)
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'wacht' AND NEW.status IN ('verzenden','vervallen','mislukt')) OR
      (OLD.status = 'verzenden' AND NEW.status IN ('verstuurd','onzeker','mislukt')) OR
      (OLD.status = 'onzeker' AND NEW.status = 'verstuurd')))
    OR (NEW.status = 'verzenden' AND OLD.status = 'wacht' AND NEW.claim_dag IS NULL)
  BEGIN SELECT RAISE(ABORT, 'betaal_verzending: alleen vooruit'); END;
`;

/*
 * wv3452 (Fable-review facturen-kern M3 / facturen-bank M2): een koppeling bankregel ↔ factuur los kunnen maken. Elke ontkoppeling krijgt een
 * rij die blijft (geen DELETE, geen UPDATE): het spoor van wat er los ging (bron/methode van de koppeling, betaalspoor voor en na) en meteen de
 * afwijsrij voor de bankcontrole, die dit paar daarna niet opnieuw automatisch koppelt of voorstelt. Koppelt David het paar later zelf weer,
 * dan staat de koppeling er gewoon (koppelIntern kijkt hier niet naar).
 */
const M27 = `
CREATE TABLE IF NOT EXISTS ontkoppeling (
  id INTEGER PRIMARY KEY,
  transactie TEXT NOT NULL REFERENCES bank_transactie(id),
  factuur TEXT NOT NULL REFERENCES factuur(id),
  bron TEXT NOT NULL CHECK (bron IN ('auto','mens')),
  methode TEXT CHECK (methode IS NULL OR length(methode) <= 40),
  betaalspoor_voor TEXT, betaalspoor_na TEXT,
  alleen_eigenaar INTEGER NOT NULL DEFAULT 0 ${BOOL('alleen_eigenaar')},
  wie TEXT NOT NULL, wanneer TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ontkoppeling_paar ON ontkoppeling (transactie, factuur);
CREATE TRIGGER IF NOT EXISTS ontkoppeling_blijft BEFORE DELETE ON ontkoppeling BEGIN SELECT RAISE(ABORT, 'ontkoppeling: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS ontkoppeling_vast BEFORE UPDATE ON ontkoppeling BEGIN SELECT RAISE(ABORT, 'ontkoppeling: rijen blijven'); END;
`;

/*
 * wv3455 (fase 3 nogbetalen, ontwerp § 4; Davids Ja 19-11-2026 22:46 met verse vingerafdruk, vraag-id f88d6554, registerrij
 * nogbetalen-herinnering): herinnering aan Cynthia als een betaalverzoek na de termijn niet betaald op de bank staat.
 * herinnering_mail: één rij per verstuurde (of geprobeerde) mail; UNIQUE (entiteit, dag) = hooguit één mail per entiteit per Amsterdamse dag.
 *   De rij ontstaat direct op 'verzenden' (in dezelfde transactie als de claim, vóór de aanroep van de verzender) en gaat alleen vooruit.
 * betaal_herinnering: één rij per factuur per soort (UNIQUE): 'herinnering' (zit in een mail; herinnerd_op gezet bij de claim, dus vóór het
 *   versturen) of 'david' (open koppelvoorstel of open signaal: één regel aan David i.p.v. een herinnering; gemeld_op meteen gezet).
 *   gemeld_op van een herinnering: de ene regel aan David als de factuur 7 dagen later nog niet betaald gezien is; alleen van NULL naar een
 *   waarde. Rijen blijven (geen DELETE), de rest staat vast. Alleen nogbetalen@, nooit Privé, alleen een factuur waarvan het betaalverzoek
 *   verstuurd is en die nog op te_betalen staat (trigger).
 * Terugrol: `DELETE FROM schema_migratie WHERE versie = 28` (de oude code kijkt niet naar deze tabellen). Herhaalbaar.
 */
const M28 = `
CREATE TABLE IF NOT EXISTS herinnering_mail (
  id TEXT PRIMARY KEY ${ID('id')},
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  dag TEXT NOT NULL ${DATUM('dag')},
  aan TEXT NOT NULL CHECK (aan = '${NOGBETALEN_AAN}'),
  status TEXT NOT NULL CHECK (status IN ('verzenden','verstuurd','onzeker','mislukt')),
  aantal INTEGER NOT NULL CHECK (aantal BETWEEN 1 AND 200),
  message_id TEXT CHECK (message_id IS NULL OR length(message_id) <= 80),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  verzonden_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  bijgewerkt_op TEXT NOT NULL,
  UNIQUE (entiteit, dag)
);
CREATE INDEX IF NOT EXISTS herinnering_mail_dag ON herinnering_mail (dag);
CREATE INDEX IF NOT EXISTS herinnering_mail_status ON herinnering_mail (status, bijgewerkt_op);
CREATE TRIGGER IF NOT EXISTS herinnering_mail_blijft BEFORE DELETE ON herinnering_mail BEGIN SELECT RAISE(ABORT, 'herinnering_mail: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS herinnering_mail_nieuw BEFORE INSERT ON herinnering_mail WHEN NEW.status <> 'verzenden'
BEGIN SELECT RAISE(ABORT, 'herinnering_mail: begint op verzenden'); END;
CREATE TRIGGER IF NOT EXISTS herinnering_mail_vooruit BEFORE UPDATE ON herinnering_mail
  WHEN NEW.id IS NOT OLD.id OR NEW.entiteit IS NOT OLD.entiteit OR NEW.dag IS NOT OLD.dag OR NEW.aan IS NOT OLD.aan OR NEW.aantal IS NOT OLD.aantal
    OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'verzenden' AND NEW.status IN ('verstuurd','onzeker','mislukt')) OR
      (OLD.status = 'onzeker' AND NEW.status = 'verstuurd')))
  BEGIN SELECT RAISE(ABORT, 'herinnering_mail: alleen vooruit'); END;
CREATE TABLE IF NOT EXISTS betaal_herinnering (
  id INTEGER PRIMARY KEY,
  factuur TEXT NOT NULL REFERENCES factuur(id),
  soort TEXT NOT NULL CHECK (soort IN ('herinnering','david')),
  verzending TEXT NOT NULL REFERENCES betaal_verzending(id),
  entiteit TEXT NOT NULL REFERENCES entiteit(sleutel) CHECK (entiteit <> 'prive'),
  termijn TEXT NOT NULL ${DATUM('termijn')},
  mail TEXT REFERENCES herinnering_mail(id),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 200),
  herinnerd_op TEXT,
  gemeld_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  CHECK ((soort = 'herinnering' AND mail IS NOT NULL AND herinnerd_op IS NOT NULL) OR (soort = 'david' AND mail IS NULL AND herinnerd_op IS NULL AND gemeld_op IS NOT NULL)),
  UNIQUE (factuur, soort)
);
CREATE INDEX IF NOT EXISTS betaal_herinnering_mail ON betaal_herinnering (mail);
CREATE TRIGGER IF NOT EXISTS betaal_herinnering_blijft BEFORE DELETE ON betaal_herinnering BEGIN SELECT RAISE(ABORT, 'betaal_herinnering: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS betaal_herinnering_nieuw BEFORE INSERT ON betaal_herinnering
WHEN NOT EXISTS (SELECT 1 FROM factuur f JOIN betaal_verzending v ON v.factuur = f.id WHERE f.id = NEW.factuur AND v.id = NEW.verzending
    AND v.status = 'verstuurd' AND f.entiteit = NEW.entiteit AND v.entiteit = NEW.entiteit AND f.entiteit <> 'prive' AND f.alleen_eigenaar = 0
    AND f.soort = 'factuur' AND f.betaalspoor = 'te_betalen')
  OR (NEW.mail IS NOT NULL AND NOT EXISTS (SELECT 1 FROM herinnering_mail m WHERE m.id = NEW.mail AND m.entiteit = NEW.entiteit AND m.status = 'verzenden'))
BEGIN SELECT RAISE(ABORT, 'betaal_herinnering: alleen een verstuurd betaalverzoek van een open, zakelijke factuur'); END;
CREATE TRIGGER IF NOT EXISTS betaal_herinnering_vast BEFORE UPDATE ON betaal_herinnering
  WHEN NEW.id IS NOT OLD.id OR NEW.factuur IS NOT OLD.factuur OR NEW.soort IS NOT OLD.soort OR NEW.verzending IS NOT OLD.verzending
    OR NEW.entiteit IS NOT OLD.entiteit OR NEW.termijn IS NOT OLD.termijn OR NEW.mail IS NOT OLD.mail OR NEW.reden IS NOT OLD.reden
    OR NEW.herinnerd_op IS NOT OLD.herinnerd_op OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (OLD.gemeld_op IS NOT NULL AND NEW.gemeld_op IS NOT OLD.gemeld_op)
  BEGIN SELECT RAISE(ABORT, 'betaal_herinnering: rijen blijven (alleen gemeld_op één keer)'); END;
`;

/*
 * wv3899 (besluitenpagina nr 123 = 2C23): het roosteroordeel van de DocPlan-factuurtoets per factuur (docplan-controle.js regel f), zodat
 * Facturen bij elke getoetste waarnemersfactuur een regel kan tonen ("4 dagen, alle 4 gevonden", "Wijkt af: …", "Niet te beoordelen: …"),
 * niet alleen bij "afwijkend" (dat blijft daarnaast een signaal). Eén rij per factuur, de jongste toets telt; geen IBAN of bedrag.
 * Geen verwijzing naar factuur(id): de controle ruimt zelf op. LET OP terugrol: een release van vóór wv3899 opent deze database niet meer
 * (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 31` (de oude code kent de tabel niet en hindert hem niet).
 */
const M31 = `
CREATE TABLE IF NOT EXISTS roosteroordeel (
  factuur TEXT PRIMARY KEY ${ID('factuur')},
  oordeel TEXT NOT NULL CHECK (oordeel IN ('klopt','afwijkend','onbekend')),
  regel TEXT NOT NULL CHECK (length(regel) BETWEEN 1 AND 600),
  details TEXT CHECK (details IS NULL OR length(details) <= 4000),
  wanneer TEXT NOT NULL
);
`;
/*
 * wv3973 (besluitenpagina nr 157 = 2C57, David 22-11-2026 "Alleen voor de lijsten die mijn vader stuurt"; ontwerp + review vooraf
 * mk-scripts/wv3916/ontwerp.md): bonjacht stap B. (1) bron.soort ook 'bonjacht' (zelfde weg als M15: writable_schema, één vervanging, al
 * verruimd = overslaan), zodat een gevonden bon als bericht van zijn eigen bron in Beoordelen landt; (2) bonjacht_lijst: één rij per gelezen
 * lijst (uniek op Gmail-id + sha256; een bericht zonder lijst krijgt één rij met sha256 '' en status geen_lijst, zodat de ronde hem niet opnieuw
 * ophaalt); (3) bonjacht_regel: één rij per post van de lijst, met de uitkomst van de zoektocht (treffers zonder mailtekst: Gmail-id, account,
 * datum, afzender, onderwerp, bijlagenamen); (4) leverancier.portaal_url (alleen https), voor de regel "factuur staat in het portaal".
 * LET OP terugrol: een release van vóór wv3973 opent deze database niet meer (schema_nieuwer); lichtste terugrol is
 * `DELETE FROM schema_migratie WHERE versie = 32` (de oude code kent de tabellen en de kolom niet en hindert ze niet; een bron 'bonjacht'
 * zonder bijbehorende code doet niets). Herhaalbaar.
 */
const M32_VERVANG = [
  ['bron', "soort IN ('verzamelpostvak','upload','bankluis','intake')", "soort IN ('verzamelpostvak','upload','bankluis','intake','bonjacht')", [BRON_V34]],   // wv4490: M34
];
const M32_TABELLEN = `
CREATE TABLE IF NOT EXISTS bonjacht_lijst (
  id TEXT PRIMARY KEY ${ID('id')},
  message_id TEXT NOT NULL CHECK (length(message_id) BETWEEN 1 AND 200),
  draad_id TEXT CHECK (draad_id IS NULL OR length(draad_id) <= 200),
  account TEXT NOT NULL CHECK (account IN ('prive','dm')),
  ontvangen TEXT,
  naam TEXT CHECK (naam IS NULL OR length(naam) <= 255),
  sha256 TEXT NOT NULL CHECK (sha256 = '' OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
  entiteit TEXT REFERENCES entiteit(sleutel),
  datum_lijst TEXT CHECK (datum_lijst IS NULL OR length(datum_lijst) <= 80),
  status TEXT NOT NULL CHECK (status IN ('bezig','klaar','onleesbaar','geen_lijst')),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 200),
  aantallen TEXT ${JSONO('aantallen')},
  aangemaakt_op TEXT NOT NULL, bijgewerkt_op TEXT NOT NULL,
  UNIQUE (message_id, sha256)
);
CREATE INDEX IF NOT EXISTS bonjacht_lijst_sha ON bonjacht_lijst (sha256);
CREATE TABLE IF NOT EXISTS bonjacht_regel (
  id INTEGER PRIMARY KEY,
  lijst TEXT NOT NULL REFERENCES bonjacht_lijst(id),
  nr INTEGER NOT NULL CHECK (nr BETWEEN 1 AND 5000),
  datum TEXT NOT NULL CHECK (length(datum) = 10),
  bedrag_centen INTEGER NOT NULL,
  entiteit TEXT REFERENCES entiteit(sleutel),
  transactie TEXT REFERENCES bank_transactie(id),
  partij TEXT CHECK (partij IS NULL OR length(partij) <= 200),
  invoer TEXT NOT NULL ${JSONO('invoer')},
  status TEXT NOT NULL CHECK (status IN ('open','gevonden','kandidaten','niet_gevonden','al_in_facturen','fout')),
  zekerheid TEXT CHECK (zekerheid IS NULL OR zekerheid IN ('hoog','middel')),
  treffers TEXT ${JSONO('treffers')},
  factuur TEXT REFERENCES factuur(id),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  pogingen INTEGER NOT NULL DEFAULT 0,
  bijgewerkt_op TEXT NOT NULL,
  UNIQUE (lijst, nr)
);
CREATE INDEX IF NOT EXISTS bonjacht_regel_status ON bonjacht_regel (status);
CREATE INDEX IF NOT EXISTS bonjacht_regel_factuur ON bonjacht_regel (factuur);
`;
function M32(db, vervang) {
  M5(db, vervang || M32_VERVANG, 'migratie_32');
  db.exec(M32_TABELLEN);
  if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get('leverancier', 'portaal_url')) {
    db.exec("ALTER TABLE leverancier ADD COLUMN portaal_url TEXT CHECK (portaal_url IS NULL OR (length(portaal_url) BETWEEN 9 AND 500 AND portaal_url LIKE 'https://%'))");
  }
}
/*
 * wv4466 (David 1-12-2026 07:54/07:58, Ja met verse vingerafdruk 10:29, vraag-id d7e31d39): de huurfactuur van Tolgaarde aan RondOm, in 2027
 * elke maand zelf versturen (facturen-huur.js; ontwerp vault 01_Ontwikkeling/Huurfactuur RondOm 2027 - elke maand zelf versturen (ontwerp
 * 1-12-2026).md). Eén rij per reeks en termijn = de grens tegen dubbel versturen (de rij 'verzenden' staat vóór de aanroep van de verzender);
 * rijen gaan nooit weg en alleen vooruit (trigger, zelfde overgangen als boekstuk_verzending). De eenmalige vrijgave (Ja met verse
 * vingerafdruk op de pod-kaart) in huur_vrijgave. Geen mailtekst of PDF erin. LET OP terugrol: een release van vóór wv4466 opent deze
 * database niet meer (schema_nieuwer); lichtste terugrol is `DELETE FROM schema_migratie WHERE versie = 33` (de oude code kent de tabellen
 * niet en hindert ze niet). Herhaalbaar (IF NOT EXISTS).
 */
/*
 * wv4490 (Facturen na F5; wv961: "alles wat David met de hand aan de boekhoudadressen stuurde, staat ook in de App" bleef rood: 13 van de 20
 * met de hand naar het Exact-inkoopadres gestuurde stukken van 23-10 t/m 1-12 stonden niet in de app, 10 daarvan kwamen nooit langs de
 * facturenlens). De koerier leest Davids eigen verzonden mail aan het inkoopadres van een entiteit (bron 'met_de_hand') en zet de factuur op
 * 'met_de_hand': hij staat in de app, maar gaat nooit (nog eens) naar de boekhouder. Zelfde weg als M25/M32 (writable_schema, één vervanging
 * per tabel, al verruimd = overslaan). LET OP terugrol: een release van vóór wv4490 opent deze database niet meer (schema_nieuwer); lichtste
 * terugrol is eerst `UPDATE bron SET actief = 0 WHERE soort = 'met_de_hand'`, dan de rijen terug (`UPDATE factuur SET status = 'te_beoordelen'
 * WHERE status = 'met_de_hand'` — LET OP: Bevestigen stuurt ze dan alsnog; liever 'geen_factuur') en dan `DELETE FROM schema_migratie WHERE
 * versie = 34` (de verruimde CHECKs hinderen de oude code niet; de oude koerier kiest bronnen op soort en kent 'met_de_hand' niet). Herhaalbaar.
 */
const M34_VERVANG = [
  ['factuur', 'status TEXT NOT NULL CHECK (status IN ' + IN(STATUS_V25) + ')', 'status TEXT NOT NULL CHECK (status IN ' + IN(STATUS_V34) + ')'],
  ['bron', "soort IN ('verzamelpostvak','upload','bankluis','intake','bonjacht')", BRON_V34],
];
function M34(db, vervang) { return M5(db, vervang || M34_VERVANG, 'migratie_34'); }
/*
 * wv4660 (David 7-12-2026 13:39, app machinekamer: "Er staat een factuur voor de SEL in de app; Dat zijn facturen die niet naar Cynthia moeten,
 * die betaal ik zelf"): instelling per administratie entiteit.zelf_betalen. Aan = nooit een betaalverzoek of herinnering naar nogbetalen@
 * (Cynthia); de factuur blijft op Davids eigen betaallijst en gaat gewoon naar de boekhouding volgens boekhoud_route. SEL staat aan.
 * De trigger op betaal_verzending (M26) weigert dan ook in de database. Herhaalbaar: kolom via pragma_table_info, trigger opnieuw gemaakt; de
 * UPDATE zet SEL alleen aan bij het toevoegen van de kolom (een latere keuze in de database blijft staan).
 */
function M35(db) {
  if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get('entiteit', 'zelf_betalen')) {
    db.exec('ALTER TABLE entiteit ADD COLUMN zelf_betalen INTEGER NOT NULL DEFAULT 0 CHECK (zelf_betalen IN (0,1))');
    db.exec("UPDATE entiteit SET zelf_betalen = 1 WHERE sleutel = 'sel'");
  }
  db.exec(`DROP TRIGGER IF EXISTS betaal_verzending_nieuw;
CREATE TRIGGER betaal_verzending_nieuw BEFORE INSERT ON betaal_verzending
WHEN NEW.status <> 'wacht' OR NOT EXISTS (SELECT 1 FROM factuur f JOIN entiteit e ON e.sleutel = f.entiteit WHERE f.id = NEW.factuur AND f.entiteit = NEW.entiteit
  AND f.entiteit <> 'prive' AND e.zelf_betalen = 0
  AND f.alleen_eigenaar = 0 AND f.soort = 'factuur' AND f.betaalspoor = 'te_betalen' AND f.bevestigd_op IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'betaal_verzending: alleen een bevestigde, zelf te betalen factuur van een zakelijke entiteit (niet Privé, niet een administratie die David zelf betaalt)'); END;`);
}
const M33 = `
CREATE TABLE IF NOT EXISTS huur_verzending (
  reeks TEXT NOT NULL CHECK (reeks IN ('rondom-2027')),
  termijn TEXT NOT NULL CHECK (termijn GLOB '2027-[0-1][0-9]' AND substr(termijn, 6, 2) BETWEEN '01' AND '12'),
  nummer TEXT NOT NULL CHECK (nummer GLOB 'HUUR2027[0-9][0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('verzenden','verstuurd','onzeker','onzeker_gemeld','concept_bezig','concept','concept_mislukt','concept_onzeker','door_david','niet_gemaakt')),
  aan TEXT CHECK (aan IS NULL OR length(aan) BETWEEN 3 AND 200),
  cc TEXT CHECK (cc IS NULL OR length(cc) BETWEEN 3 AND 200),
  pdf_sha256 TEXT CHECK (pdf_sha256 IS NULL OR (length(pdf_sha256) = 64 AND pdf_sha256 NOT GLOB '*[^0-9a-f]*')),
  message_id TEXT CHECK (message_id IS NULL OR length(message_id) <= 80),
  reden TEXT CHECK (reden IS NULL OR length(reden) <= 300),
  verzonden_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  bijgewerkt_op TEXT NOT NULL,
  PRIMARY KEY (reeks, termijn)
);
CREATE UNIQUE INDEX IF NOT EXISTS huur_verzending_nummer ON huur_verzending (nummer);
CREATE TRIGGER IF NOT EXISTS huur_verzending_blijft BEFORE DELETE ON huur_verzending BEGIN SELECT RAISE(ABORT, 'huur_verzending: rijen blijven'); END;
CREATE TRIGGER IF NOT EXISTS huur_verzending_vooruit BEFORE UPDATE ON huur_verzending
  WHEN NEW.reeks IS NOT OLD.reeks OR NEW.termijn IS NOT OLD.termijn OR NEW.nummer IS NOT OLD.nummer OR NEW.aangemaakt_op IS NOT OLD.aangemaakt_op
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'verzenden' AND NEW.status IN ('verstuurd','onzeker','concept_bezig')) OR
      (OLD.status = 'onzeker' AND NEW.status IN ('verstuurd','onzeker_gemeld')) OR
      (OLD.status = 'concept_bezig' AND NEW.status IN ('concept','concept_mislukt','concept_onzeker'))))
  BEGIN SELECT RAISE(ABORT, 'huur_verzending: alleen vooruit'); END;
CREATE TABLE IF NOT EXISTS huur_vrijgave (
  id INTEGER PRIMARY KEY,
  reeks TEXT NOT NULL CHECK (reeks IN ('rondom-2027')),
  reeks_hash TEXT NOT NULL CHECK (length(reeks_hash) = 64),
  kaart_sleutel TEXT UNIQUE CHECK (kaart_sleutel IS NULL OR kaart_sleutel GLOB 'huur-vrijgave-[0-9]*'),
  kaart_tekst_hash TEXT CHECK (kaart_tekst_hash IS NULL OR length(kaart_tekst_hash) = 64),
  vraag_id TEXT CHECK (vraag_id IS NULL OR length(vraag_id) <= 40),
  bevestiging TEXT CHECK (bevestiging IS NULL OR length(bevestiging) <= 40),
  bevestigd_op TEXT,
  ingetrokken_op TEXT,
  aangemaakt_op TEXT NOT NULL,
  CHECK (vraag_id IS NULL OR (bevestiging IS NOT NULL AND bevestigd_op IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS huur_vrijgave_blijft BEFORE DELETE ON huur_vrijgave BEGIN SELECT RAISE(ABORT, 'huur_vrijgave: rijen blijven'); END;
`;
const MIGRATIES = [
  { versie: 1, naam: 'tabellen, CHECKs en triggers (ontwerp v2 § 4.4 + App-bouwplan § 4.2)', sql: M1 },
  { versie: 2, naam: 'indexen, één levende opdracht per factuur, instellingen', sql: M2 },
  { versie: 3, naam: 'smalle ingang: fac-gebruiker alleen praktijkmanager (wv856)', sql: M3 },
  { versie: 4, naam: 'bankhistorie definitief, factuurarchief, startdatum (wv944)', sql: M4 },
  { versie: 5, naam: 'Triodos: bank TRIODOS en formaat triodos_csv in de CHECKs (wv1299)', fn: (db) => M5(db) },
  { versie: 6, naam: "voorstel: status 'vervallen' bij herbeoordeling (wv1317)", fn: (db) => M6(db) },
  { versie: 7, naam: 'feiten: rekening is van leverancier, uit de bankhistorie (wv1323)', fn: (db) => M7(db) },
  { versie: 8, naam: 'leverancier.knoop_id: koppeling met het OVIS-register (wv980)', fn: (db) => M8(db) },  { versie: 9, naam: 'SEPA-batch: betaal_op/uitvoer_op op de factuur, sepa_batch en sepa_regel (wv1405)', fn: (db) => M9(db) },
  { versie: 10, naam: "signaal: soort 'teruggeboekt' (wv1415)", fn: (db) => M10(db) },
  { versie: 11, naam: "signaal: soort 'afwijkend_bedrag' (wv1326)", fn: (db) => M11(db) },
  { versie: 12, naam: 'regels per afzender: afzender_regel (wv1917)', sql: M12 },
  { versie: 13, naam: 'creditcard (ICS) als bron: kaart, kaart_bestand, kaart_regel, kaart_incasso (wv2043)', sql: M13 },
  { versie: 14, naam: 'PayPal zakelijk als bron: paypal_regel (wv2056)', sql: M14 },
  { versie: 15, naam: "bron: soort 'intake' (OVIS Intake stap 3d, wv1919)", fn: (db) => M15(db) },
  { versie: 16, naam: "categorie 'winstvoorschot' in uitzondering en bank_transactie (wv2244)", fn: (db) => M16(db) },
  { versie: 17, naam: 'signaal: DocPlan-controle rooster ↔ betaling, drie soorten (wv2293)', fn: (db) => M17(db) },
  { versie: 18, naam: 'signaal: DocPlan-factuurtoets, factuur_dagen_afwijkend (wv2297)', fn: (db) => M18(db) },
  { versie: 19, naam: 'boekstuk Google Home naar de boekhouder: boekstuk_verzending, boekstuk_vrijgave (wv2316)', sql: M19 },
  { versie: 20, naam: 'SEPA-batch: ook vanaf een zakelijke bankluis-rekening; POT en Privé blijven uitgesloten (wv2445)', sql: M20 },
  { versie: 21, naam: 'SEPA-batch van Tolgaarde zelf naar nogbetalen@: sepa_verzending (wv2465)', sql: M21 },
  { versie: 22, naam: 'per leverancier concept of direct: leverancier.verzendwijze(+versie), snapshot op opdracht (wv2480)', fn: (db) => M22(db) },
  { versie: 23, naam: 'SEPA-batch: ook de POT (invoer per betaling met de extensie POT-invoer); Privé blijft uitgesloten (wv2842)', fn: (db) => M23(db) },
  { versie: 24, naam: "creditcard: kaart_bestand.formaat ook 'ics_pdf' (rekeningoverzicht als PDF, wv2958)", fn: (db) => M24(db) },
  { versie: 25, naam: "factuur: status 'concept_verwijderd' (Gmail-concept door David weggegooid, wv3074)", fn: (db) => M25(db) },
  { versie: 26, naam: 'betaalverzoek naar Cynthia (nogbetalen@): betaal_verzending (wv3369)', sql: M26 },
  { versie: 27, naam: 'koppeling bankregel ↔ factuur los maken: ontkoppeling (spoor + afwijsrij voor de bankcontrole, wv3452)', sql: M27 },
  { versie: 28, naam: 'herinnering aan Cynthia bij een niet betaald gezien betaalverzoek: herinnering_mail, betaal_herinnering (wv3455)', sql: M28 },
  { versie: 29, naam: 'Bevestig en verstuur per factuur: opdracht.direct_knop, vast na het aanmaken (wv3914)', fn: (db) => M29(db) },
  { versie: 30, naam: 'signaal: DocPlan, bekende waarnemer op een onbekende rekening, rekening_onbekend (wv3898)', fn: (db) => M30(db) },
  { versie: 31, naam: 'DocPlan-factuurtoets: roosteroordeel per factuur voor de regel in Facturen (wv3899)', sql: M31 },
  { versie: 32, naam: "bonjacht op de lijsten van de boekhouder: bron 'bonjacht', bonjacht_lijst, bonjacht_regel, leverancier.portaal_url (wv3973)", fn: (db) => M32(db) },
  { versie: 33, naam: 'huurfactuur RondOm 2027 zelf versturen: huur_verzending, huur_vrijgave (wv4466)', sql: M33 },
  { versie: 34, naam: "met de hand naar de boekhouder: factuur.status 'met_de_hand', bron.soort 'met_de_hand' (wv4490)", fn: (db) => M34(db) },
  { versie: 35, naam: 'administratie die David zelf betaalt: entiteit.zelf_betalen, SEL aan; nooit naar nogbetalen@ (wv4660)', fn: (db) => M35(db) },
];
const SCHEMA_VERSIE = MIGRATIES[MIGRATIES.length - 1].versie;
const TABELLEN = ['meta', 'entiteit', 'rekening', 'gebruiker', 'gebruiker_entiteit', 'bron', 'bron_ronde', 'bericht', 'document', 'leverancier',
  'leverancier_iban', 'tekstanker', 'geen_factuur', 'factuur', 'besluit', 'pot_afschrift', 'opdracht', 'bank_bestand', 'uitzondering',
  'bank_transactie', 'koppeling', 'voorstel', 'signaal', 'audit', 'factuur_archief', 'feit', 'sepa_batch', 'sepa_regel', 'afzender_regel',
  'kaart', 'kaart_bestand', 'kaart_regel', 'kaart_incasso', 'paypal_regel', 'boekstuk_verzending', 'boekstuk_vrijgave', 'sepa_verzending',
  'betaal_verzending', 'ontkoppeling', 'herinnering_mail', 'betaal_herinnering', 'roosteroordeel', 'bonjacht_lijst', 'bonjacht_regel', 'huur_verzending', 'huur_vrijgave'];

// ───────────────────────────── openen, migreren, transacties ─────────────────────────────

function nuIso(nu) { return new Date(nu === undefined ? Date.now() : nu).toISOString(); }
function nieuwId() { return crypto.randomBytes(8).toString('hex'); }
function maakMap(p) { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); fs.chmodSync(p, 0o700); }

// Past ontbrekende migraties toe, elk in één BEGIN IMMEDIATE met hercontrole (twee processen die tegelijk openen botsen niet).
// Een database met een nieuwer schema dan deze code kent (terugrollen): weigeren, niet schrijven met oude code.
function migreer(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migratie (versie INTEGER PRIMARY KEY, naam TEXT NOT NULL, toegepast_op TEXT NOT NULL)');
  const hoogste = () => Number((db.prepare('SELECT max(versie) AS v FROM schema_migratie').get() || {}).v || 0);
  if (hoogste() > SCHEMA_VERSIE) throw new DbFout('schema_nieuwer', 'de database heeft schema ' + hoogste() + ', deze code kent ' + SCHEMA_VERSIE);
  const toegepast = [];
  for (const m of MIGRATIES) {
    if (db.prepare('SELECT 1 FROM schema_migratie WHERE versie = ?').get(m.versie)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('SELECT 1 FROM schema_migratie WHERE versie = ?').get(m.versie)) {
        if (m.fn) m.fn(db); else db.exec(m.sql);
        db.prepare('INSERT INTO schema_migratie (versie, naam, toegepast_op) VALUES (?, ?, ?)').run(m.versie, m.naam, nuIso());
        toegepast.push(m.versie);
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) {} throw e; }
  }
  return { schema: hoogste(), toegepast };
}

/*
 * Opent (en maakt zo nodig) de database in `dir`: map 700, bestand 600 (ook -wal/-shm), WAL, foreign keys aan, migraties bijwerken.
 * → fdb = { db, pad, dir, stukken, backup, schema, toegepast }. opties.alleenLezen: geen migraties, query_only.
 */
function open(dir, opties) {
  opties = opties || {};
  if (!dir || typeof dir !== 'string') throw new DbFout('dir', 'open(dir): map ontbreekt');
  maakMap(dir);
  const pad = path.join(dir, BESTAND);
  if (!fs.existsSync(pad)) fs.closeSync(fs.openSync(pad, 'a', 0o600));
  fs.chmodSync(pad, 0o600);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(pad);
  try {
    // busy_timeout vóór journal_mode: de omschakeling naar WAL wil een slot, en twee processen die tegelijk een lege database openen
    // gaven anders 'database is locked' (toets "acht processen tegelijk"). De omschakeling roept de busy-handler niet altijd aan
    // (SQLite geeft dan meteen BUSY): kort opnieuw proberen, hooguit ± 5 s.
    db.exec('PRAGMA busy_timeout = 15000;');
    for (let i = 0; ; i++) {
      try { db.exec('PRAGMA journal_mode = WAL;'); break; }
      catch (e) { if (i >= 250 || !/locked|busy/i.test(String(e.message))) throw e; Atomics.wait(WACHT, 0, 0, 20); }
    }
    // recursive_triggers: dan vuren de DELETE-triggers ook bij INSERT OR REPLACE (anders omzeilt REPLACE de UPDATE-triggers; diffreview #1)
    db.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA synchronous = NORMAL;');
    ['-wal', '-shm'].forEach(function (s) { try { fs.chmodSync(pad + s, 0o600); } catch (e) {} });
    const fdb = { db, pad, dir, stukken: path.join(dir, 'stukken'), backup: path.join(dir, 'backup'), _inTx: false };
    if (opties.alleenLezen) {
      db.exec('PRAGMA query_only = ON');
      const r = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migratie'").get();
      fdb.schema = r ? Number(db.prepare('SELECT max(versie) AS v FROM schema_migratie').get().v || 0) : 0;
      fdb.toegepast = [];
    } else {
      const m = migreer(db);
      fdb.schema = m.schema; fdb.toegepast = m.toegepast;
      maakMap(fdb.stukken); maakMap(fdb.backup);
    }
    return fdb;
  } catch (e) { try { db.close(); } catch (e2) {} throw e; }
}
function sluit(fdb) { if (fdb && fdb.db) { try { fdb.db.close(); } catch (e) {} } }

// Re-entrant: binnen een lopende transactie gewoon doorlopen. Altijd BEGIN IMMEDIATE (schrijfslot vooraf): lezen-toetsen-schrijven
// kan niet door een ander proces onderbroken worden.
function transactie(fdb, fn) {
  if (fdb._inTx) return fn();
  fdb.db.exec('BEGIN IMMEDIATE');
  fdb._inTx = true;
  try { const r = fn(); fdb.db.exec('COMMIT'); return r; }
  catch (e) { try { fdb.db.exec('ROLLBACK'); } catch (e2) {} throw e; }
  finally { fdb._inTx = false; }
}

// ───────────────────────────── rijen ─────────────────────────────

const kolomCache = new WeakMap();
function kolommen(fdb, tabel) {
  if (!TABELLEN.includes(tabel)) throw new DbFout('tabel', 'onbekende tabel ' + tabel);
  let m = kolomCache.get(fdb.db);
  if (!m) { m = {}; kolomCache.set(fdb.db, m); }
  if (!m[tabel]) m[tabel] = new Set(fdb.db.prepare('PRAGMA table_info(' + tabel + ')').all().map((k) => k.name));
  return m[tabel];
}
function sqlWaarde(v) {
  if (v === undefined) return null;
  if (v === true) return 1;
  if (v === false) return 0;
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) return JSON.stringify(v);
  return v;
}
// Eén rij toevoegen; kolomnamen gaan langs de lijst van de tabel (nooit tekst van buiten in de SQL). Lijsten en objecten → JSON.
function voegToe(fdb, tabel, rij) {
  const k = kolommen(fdb, tabel);
  const namen = Object.keys(rij).filter((n) => rij[n] !== undefined);
  for (const n of namen) if (!k.has(n)) throw new DbFout('kolom', tabel + ' kent geen kolom ' + n);
  const r = fdb.db.prepare('INSERT INTO ' + tabel + ' (' + namen.join(', ') + ') VALUES (' + namen.map(() => '?').join(', ') + ')')
    .run(...namen.map((n) => sqlWaarde(rij[n])));
  return rij.id !== undefined ? rij.id : Number(r.lastInsertRowid);
}
function audit(fdb, a) {
  if (!a || !a.wie || !a.wat || !a.object_soort) throw new DbFout('audit', 'audit vraagt wie, wat en object_soort');
  return voegToe(fdb, 'audit', { wie: String(a.wie).slice(0, 100), wat: String(a.wat).slice(0, 100), object_soort: a.object_soort,
    object_id: a.object_id || null, entiteit: a.entiteit || null, voor: a.voor === undefined ? null : a.voor, na: a.na === undefined ? null : a.na,
    wanneer: a.wanneer || nuIso() });
}
function metaLees(fdb, k) { const r = fdb.db.prepare('SELECT waarde FROM meta WHERE sleutel = ?').get(k); return r ? r.waarde : null; }
function metaZet(fdb, k, v) { fdb.db.prepare('INSERT INTO meta (sleutel, waarde) VALUES (?, ?) ON CONFLICT (sleutel) DO UPDATE SET waarde = excluded.waarde').run(k, v == null ? null : String(v)); }

const JSON_KOLOMMEN = ['aliassen', 'domeinen', 'mediaan', 'incassant_ids', 'ibans_betaal', 'ibans_onbekend', 'nagebeld_ibans', 'redenen', 'controles',
  'bijlagen', 'aantallen', 'fouten', 'niet_gelezen', 'per_rekening', 'facturen', 'transacties', 'details', 'voor', 'na'];
function leesJson(rij) {
  if (!rij) return rij;
  const uit = Object.assign({}, rij);
  for (const k of JSON_KOLOMMEN) if (typeof uit[k] === 'string') { try { uit[k] = JSON.parse(uit[k]); } catch (e) { /* laat staan */ } }
  return uit;
}

// Factuur in de vorm die facturen-kern.js verwacht: document/ubl_document = sha256 (zoals in de bijlagen van een opdracht), lijsten als
// lijsten, vlaggen als booleans, leverancier_id naast leverancier. document_id/ubl_document_id blijven voor de routes.
function factuurVoorKern(fdb, id) {
  const r = fdb.db.prepare('SELECT f.*, d.sha256 AS doc_sha, u.sha256 AS ubl_sha FROM factuur f JOIN document d ON d.id = f.document ' +
    'LEFT JOIN document u ON u.id = f.ubl_document WHERE f.id = ?').get(id);
  if (!r) return null;
  const f = leesJson(r);
  f.document_id = r.document; f.ubl_document_id = r.ubl_document;
  f.document = r.doc_sha; f.ubl_document = r.ubl_sha || null;
  delete f.doc_sha; delete f.ubl_sha;
  f.leverancier_id = f.leverancier;
  for (const k of ['iban_nieuw', 'intern', 'patientkenmerk', 'alleen_eigenaar']) f[k] = !!f[k];
  return f;
}

// ───────────────────────────── opdrachten: claimen en terugdraaien ─────────────────────────────

// Terugdraaien kan alleen zolang de opdracht wacht: UPDATE … WHERE status = 'wacht' en changes() == 1. Wint een claim (koerier), dan
// verandert er niets en komt { ok:false, fout:'al_opgehaald' } terug. Privé-archief draait terug zonder opdracht.
function terugdraaien(fdb, factuurId, o) {
  o = o || {};
  if (!o.wie) throw new DbFout('wie', 'terugdraaien vraagt wie');
  if (!ID_RE.test(String(factuurId || ''))) return { ok: false, fout: 'onbekend' };
  const wanneer = o.wanneer || nuIso();
  return transactie(fdb, function () {
    const f = fdb.db.prepare('SELECT id, status, entiteit FROM factuur WHERE id = ?').get(factuurId);
    if (!f) return { ok: false, fout: 'onbekend' };
    if (f.status === 'prive_archief') {
      const ov = K.statusOvergang('prive_archief', 'terugdraaien', {});
      if (!ov.ok) return { ok: false, fout: ov.fout, reden: ov.reden };
      const r = fdb.db.prepare("UPDATE factuur SET status = 'te_beoordelen', bevestigd_door = NULL, bevestigd_op = NULL, bijgewerkt_op = ?, versie = versie + 1 " +
        "WHERE id = ? AND status = 'prive_archief'").run(wanneer, f.id);
      if (r.changes !== 1) throw new DbFout('race', 'factuur veranderde tijdens terugdraaien');
      audit(fdb, { wie: o.wie, wat: 'terugdraaien', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { status: f.status }, na: { status: 'te_beoordelen' }, wanneer });
      return { ok: true, factuur: f.id, opdracht: null };
    }
    if (f.status !== 'in_wachtrij') return { ok: false, fout: 'ongeldige_overgang', reden: f.status + ' → terugdraaien' };
    // wv3369: is het betaalverzoek al onderweg of verstuurd naar Cynthia (nogbetalen@), dan niet meer terug (zoals bij de koerier); wacht
    // het nog, dan vervalt het in dezelfde transactie
    if (fdb.db.prepare("SELECT 1 FROM betaal_verzending WHERE factuur = ? AND status IN ('verzenden','verstuurd','onzeker') LIMIT 1").get(f.id))
      return { ok: false, fout: 'al_bij_cynthia', reden: 'het betaalverzoek is al naar Cynthia (nogbetalen@) gegaan; terugdraaien kan niet meer' };
    const op = fdb.db.prepare("SELECT id FROM opdracht WHERE factuur = ? AND status = 'wacht'").get(f.id);
    const r = fdb.db.prepare("UPDATE opdracht SET status = 'teruggedraaid', bijgewerkt_op = ? WHERE factuur = ? AND status = 'wacht'").run(wanneer, f.id);
    if (r.changes !== 1) return { ok: false, fout: 'al_opgehaald', reden: 'de koerier heeft de opdracht al opgehaald; terugdraaien kan niet meer' };
    const nbWeg = Number(fdb.db.prepare("UPDATE betaal_verzending SET status = 'vervallen', reden = 'Bevestigen teruggedraaid', bijgewerkt_op = ? WHERE factuur = ? AND status = 'wacht'").run(wanneer, f.id).changes);
    const ov = K.statusOvergang('in_wachtrij', 'terugdraaien', { opdracht_status: 'wacht' });
    if (!ov.ok) throw new DbFout(ov.fout, ov.reden);
    const r2 = fdb.db.prepare("UPDATE factuur SET status = 'te_beoordelen', bevestigd_door = NULL, bevestigd_op = NULL, bijgewerkt_op = ?, versie = versie + 1 " +
      "WHERE id = ? AND status = 'in_wachtrij'").run(wanneer, f.id);
    if (r2.changes !== 1) throw new DbFout('race', 'factuur veranderde tijdens terugdraaien');
    audit(fdb, { wie: o.wie, wat: 'terugdraaien', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit,
      voor: { status: 'in_wachtrij', opdracht: op && op.id, opdracht_status: 'wacht' }, na: Object.assign({ status: 'te_beoordelen', opdracht_status: 'teruggedraaid' }, nbWeg ? { betaalverzoek: 'vervallen' } : {}), wanneer });
    return { ok: true, factuur: f.id, opdracht: op && op.id };
  });
}

/*
 * Claimen voor de koerier (bouwplan § 4.4): in één BEGIN IMMEDIATE alles wat `wacht` met verstuur_na ≤ nu, `opgehaald` > 30 min zonder
 * resultaat, of `mislukt` met poging < 3 → `opgehaald` (opgehaald_op = nu, poging + 1). Vanaf dan geen terugdraaien meer. Drie keer
 * opgehaald zonder resultaat → definitief mislukt: factuur naar verzending_mislukt (afschrift terug naar klaar) en signaal
 * "verzending mislukt" in dezelfde transactie (storingen zichtbaar). Elke statuswijziging is voorwaardelijk (WHERE status = oud).
 * Vóór elke claim: klopt de opdracht nog met de verse factuur of het verse afschift (entiteit, niet prive, onderweg, doeladres)? Zo niet →
 * `geweigerd` + signaal, geen nieuwe poging (zelfde regel als de consistentiecontrole van de koerier). Elke opdracht in een eigen
 * SAVEPOINT: één kapotte rij houdt de rest niet tegen (diffreview #4).
 * nu in ms. → { opdrachten: [rij met bijlagen als lijst], definitief: [id], geweigerd: [{ id, reden }], fouten: [{ id, fout }] }
 */
function claimOpdrachten(fdb, nu, o) {
  o = o || {};
  if (!Number.isFinite(nu)) throw new DbFout('nu', 'claimOpdrachten vraagt nu (ms)');
  const wie = o.wie || 'koerier', max = Number.isInteger(o.max) && o.max > 0 ? o.max : 50;
  const tijd = nuIso(nu);
  return transactie(fdb, function () {
    const kand = fdb.db.prepare("SELECT * FROM opdracht WHERE status IN ('wacht','opgehaald','mislukt') ORDER BY verstuur_na, id").all();
    const uit = { opdrachten: [], definitief: [], geweigerd: [], fouten: [] };
    for (const op of kand) {
      if (uit.opdrachten.length >= max) break;
      fdb.db.exec('SAVEPOINT claim');
      try {
        claimEen(fdb, op, nu, tijd, wie, uit);
        fdb.db.exec('RELEASE claim');
      } catch (e) {
        fdb.db.exec('ROLLBACK TO claim'); fdb.db.exec('RELEASE claim');
        uit.fouten.push({ id: op.id, fout: String(e && e.message || e).slice(0, 200) });
        // alleen een fout in de gegevens van deze rij weigert de opdracht; een fout in de code laat hem staan voor de volgende ronde
        if (e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError) continue;
        fdb.db.exec('SAVEPOINT weiger');
        try {
          if (weigerOpdracht(fdb, op, 'fout bij claimen: ' + String(e && e.message || e).slice(0, 200), tijd, wie)) uit.geweigerd.push({ id: op.id, reden: 'fout' });
          fdb.db.exec('RELEASE weiger');
        } catch (e2) { fdb.db.exec('ROLLBACK TO weiger'); fdb.db.exec('RELEASE weiger'); }
      }
    }
    return uit;
  });
}
function claimEen(fdb, op, nu, tijd, wie, uit) {
  const ov = K.opdrachtOvergang(op, 'claim', nu);
  if (!ov.ok) return;
  if (ov.naar === 'opgehaald') {
    const klopt = opdrachtKlopt(fdb, op);
    if (klopt) { if (weigerOpdracht(fdb, op, klopt, tijd, wie)) uit.geweigerd.push({ id: op.id, reden: klopt }); return; }
    const r = fdb.db.prepare("UPDATE opdracht SET status = 'opgehaald', opgehaald_op = ?, poging = ?, bijgewerkt_op = ? WHERE id = ? AND status = ? AND poging = ?")
      .run(ov.opgehaald_op, ov.poging, tijd, op.id, op.status, op.poging);
    if (r.changes !== 1) return;
    if (ov.factuur === 'koerier_haalt_op' && op.factuur) {
      const r2 = fdb.db.prepare("UPDATE factuur SET status = 'wordt_verstuurd', bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = 'in_wachtrij'").run(tijd, op.factuur);
      if (r2.changes !== 1) throw new DbFout('race', 'factuur ' + op.factuur + ' staat niet in de wachtrij');
    }
    uit.opdrachten.push(leesJson(Object.assign({}, op, { status: 'opgehaald', opgehaald_op: ov.opgehaald_op, poging: ov.poging })));
    audit(fdb, { wie, wat: 'opdracht_opgehaald', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit, voor: { status: op.status, poging: op.poging }, na: { status: 'opgehaald', poging: ov.poging }, wanneer: tijd });
  } else if (ov.naar === 'mislukt' && ov.definitief) {
    const r = fdb.db.prepare("UPDATE opdracht SET status = 'mislukt', fout = ?, bijgewerkt_op = ? WHERE id = ? AND status = 'opgehaald' AND poging = ?")
      .run(String(ov.reden || 'drie pogingen zonder resultaat').slice(0, 500), tijd, op.id, op.poging);
    if (r.changes !== 1) return;
    verzendingMislukt(fdb, op, ov.reden, tijd, wie, 'mislukt_definitief');
    uit.definitief.push(op.id);
  }
}
// Klopt de opdracht nog met de verse rijen? null = ja, anders de reden (zonder inhoud).
function opdrachtKlopt(fdb, op) {
  if (op.entiteit === 'prive') return 'opdracht voor privé';
  const doelKol = op.soort === 'boekhouder_factuur' ? 'boekhoud_doel' : 'afschrift_doel';
  const e = fdb.db.prepare('SELECT ' + doelKol + ' AS doel FROM entiteit WHERE sleutel = ?').get(op.entiteit);
  if (!e || e.doel !== op.doeladres) return 'doeladres wijkt af van de entiteitentabel';
  if (op.soort === 'boekhouder_factuur') {
    const f = fdb.db.prepare('SELECT entiteit, status FROM factuur WHERE id = ?').get(op.factuur);
    if (!f) return 'factuur ontbreekt';
    if (f.entiteit === 'prive') return 'factuur is privé';
    if (f.entiteit !== op.entiteit) return 'entiteit van de factuur wijkt af';
    if (!['in_wachtrij', 'wordt_verstuurd'].includes(f.status)) return 'factuur staat niet meer onderweg (' + f.status + ')';
  } else {
    const a = fdb.db.prepare('SELECT a.status, r.entiteit FROM pot_afschrift a JOIN rekening r ON r.id = a.rekening WHERE a.id = ?').get(op.afschrift);
    if (!a) return 'afschrift ontbreekt';
    if (a.entiteit !== op.entiteit) return 'entiteit van het afschrift wijkt af';
    if (a.status !== 'in_wachtrij') return 'afschrift staat niet meer in de wachtrij (' + a.status + ')';
  }
  return null;
}
// Geweigerd: opdracht dood, factuur naar verzending_mislukt (alleen als hij onderweg was), afschrift terug naar klaar, signaal.
function weigerOpdracht(fdb, op, reden, tijd, wie) {
  const r = fdb.db.prepare("UPDATE opdracht SET status = 'geweigerd', fout = ?, bijgewerkt_op = ? WHERE id = ? AND status = ?").run(String(reden).slice(0, 500), tijd, op.id, op.status);
  if (r.changes !== 1) return false;
  verzendingMislukt(fdb, op, reden, tijd, wie, 'geweigerd');
  return true;
}
// Factuur naar verzending_mislukt (of afschrift terug naar klaar) + signaal, met dezelfde sleutel als facturen-bank.js (geen tweede melding).
// De factuur gaat alleen mee als hij onderweg was (in_wachtrij → wordt_verstuurd → verzending_mislukt, langs de kern); een factuur die
// intussen elders staat (bv. een oude opdracht na terugdraaien), blijft staan.
function verzendingMislukt(fdb, op, reden, tijd, wie, gebeurtenis) {
  const B = require('./facturen-bank.js');
  let f = null, eigenaar = false, periode = null;
  if (op.factuur) {
    f = fdb.db.prepare('SELECT id, status, entiteit, leverancier, incl, alleen_eigenaar, patientkenmerk FROM factuur WHERE id = ?').get(op.factuur);
    if (f && ['in_wachtrij', 'wordt_verstuurd'].includes(f.status)) {
      let st = f.status;
      if (st === 'in_wachtrij') { const o1 = K.statusOvergang(st, 'koerier_haalt_op', {}); if (!o1.ok) throw new DbFout(o1.fout, o1.reden); st = o1.naar; }
      const ov = K.statusOvergang(st, gebeurtenis, {});
      if (!ov.ok) throw new DbFout(ov.fout, ov.reden);
      const r = fdb.db.prepare('UPDATE factuur SET status = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = ?').run(ov.naar, tijd, f.id, f.status);
      if (r.changes !== 1) throw new DbFout('race', 'factuur veranderde');
    }
    eigenaar = !!(f && (f.alleen_eigenaar || f.patientkenmerk || f.entiteit === 'prive'));
  } else {
    fdb.db.prepare("UPDATE pot_afschrift SET status = 'klaar', bijgewerkt_op = ? WHERE id = ? AND status = 'in_wachtrij'").run(tijd, op.afschrift);
    const pa = fdb.db.prepare('SELECT periode FROM pot_afschrift WHERE id = ?').get(op.afschrift);
    periode = pa ? pa.periode : null;   // wv2992: voor de les op de knop ("het bankafschrift van oktober 2026")
    eigenaar = true;   // POT-afschriften en alles wat ervan afgeleid is: alleen de eigenaar (App-bouwplan § 4.2; diffreview #6)
  }
  const s = B.maakSignaal('verzending_mislukt', { entiteit: op.entiteit, leverancier: f ? f.leverancier : null, facturen: f ? [f.id] : [],
    bedrag_centen: f ? f.incl : null, details: { opdracht: op.id, status: gebeurtenis === 'geweigerd' ? 'geweigerd' : 'mislukt', afschrift: op.afschrift || undefined, periode: periode || undefined, reden: String(reden || '').slice(0, 200) },
    sleutel_extra: 'op=' + op.id, alleen_eigenaar: eigenaar });
  fdb.db.prepare('INSERT INTO signaal (id, sleutel, soort, titel, entiteit, leverancier, transacties, facturen, bedrag_centen, details, alleen_eigenaar, aangemaakt_op) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sleutel) DO NOTHING')
    .run(nieuwId(), s.sleutel, s.soort, s.titel, s.entiteit || null, s.leverancier || null, JSON.stringify(s.transacties), JSON.stringify(s.facturen),
      s.bedrag_centen == null ? null : s.bedrag_centen, JSON.stringify(s.details), s.alleen_eigenaar ? 1 : 0, tijd);
  audit(fdb, { wie, wat: gebeurtenis === 'geweigerd' ? 'opdracht_geweigerd' : 'verzending_mislukt', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit,
    na: { status: gebeurtenis === 'geweigerd' ? 'geweigerd' : 'mislukt', definitief: true, reden: String(reden || '').slice(0, 200) }, wanneer: tijd });
}

// ───────────────────────────── opdrachten: uitkomst van de koerier (F4, wv855) ─────────────────────────────

function opdrachtOf(fdb, opId) {
  const op = fdb.db.prepare('SELECT * FROM opdracht WHERE id = ?').get(String(opId || ''));
  if (!op) throw new DbFout('onbekend', 'opdracht niet gevonden');
  return op;
}
/*
 * Reservering vóór de aanroep van de verzender (bouwplan § 4.4, Fable F4): sleutel (het token in het onderwerp) + tijd + modus, in een
 * eigen transactie die gecommit is vóór de aanroep. Alleen een opgehaalde opdracht (de koerier heeft hem). Een tweede poging laat de
 * sleutel staan en zet alleen de tijd opnieuw. → { ok, eerder: bool }
 */
function reserveer(fdb, opId, o) {
  o = o || {};
  if (!o.sleutel || !/^F[VA][0-9a-f]{16}$/.test(o.sleutel)) throw new DbFout('sleutel', 'reserveer vraagt een sleutel FV/FA + 16 hex');
  if (!['concept', 'versturen'].includes(o.modus)) throw new DbFout('modus', 'reserveer vraagt modus concept of versturen');
  const tijd = nuIso(o.nu);
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    if (op.status !== 'opgehaald') throw new DbFout('status', 'alleen een opgehaalde opdracht wordt gereserveerd (' + op.status + ')');
    if (op.verzend_reservering && op.verzend_reservering !== o.sleutel) throw new DbFout('sleutel', 'de opdracht heeft al een andere reservering');
    fdb.db.prepare('UPDATE opdracht SET verzend_reservering = ?, verzend_reservering_op = ?, modus = ?, bijgewerkt_op = ? WHERE id = ? AND status = \'opgehaald\'')
      .run(o.sleutel, tijd, o.modus, tijd, op.id);
    audit(fdb, { wie: o.wie || 'koerier', wat: 'verzend_reservering', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit,
      na: { modus: o.modus, poging: op.poging, eerder: !!op.verzend_reservering }, wanneer: tijd });
    return { ok: true, eerder: !!op.verzend_reservering };
  });
}
/*
 * wv2480: mag deze opdracht DIRECT naar de boekhouding (grondwet 1, aanvulling 5-11-2026)? Alleen lezen. → { direct, reden } (reden zonder
 * inhoud, in gewone taal; bij direct: 'alle eisen kloppen'). o.voorbeeld = de app vraagt het vooraf (factuur nog in_wachtrij, geen eerdere
 * reservering van deze opdracht toegestaan). Wat hier NIET in zit, omdat het pas bij het reserveren kan: het dagplafond, het verse lezen
 * van de bijlagen (koerier) en of de verzender direct kent; die doet reserveerKies. Valt één eis weg: concept.
 */
const DIRECT_PER_DAG = 15;
// Mislukte controles die twijfel over het bedrag betekenen (valideer in facturen-kern.js); een controle met ernst 'fout' altijd.
const DIRECT_TWIJFEL = ['bedrag_volgorde', 'teken', 'drempel', 'drempel_vast', 'valuta'];
function directBesluit(fdb, op, o) {
  o = o || {};
  const nee = (reden) => ({ direct: false, reden });
  if (metaLees(fdb, 'versturen_vrijgegeven') !== '1') return nee('direct verzenden is (nog) niet vrijgegeven');
  if (op && op.soort === 'boekhouder_afschrift') return afschriftDirect(fdb, op, o);
  if (!op || op.soort !== 'boekhouder_factuur' || !op.factuur) return nee('geen inkoopfactuur');
  // wv3914: Davids eigen knop "Bevestig en verstuur" op deze factuur vervangt de keuze van de leverancier, zolang de schakelaar aan staat
  const knop = op.direct_knop === 1;
  if (knop) {
    if (metaLees(fdb, 'versturen_per_factuur') !== '1') return nee('Bevestig en verstuur staat (nu) uit');
  } else if (op.verzendwijze_bij_bevestigen !== 'direct') return nee(op.verzendwijze_bij_bevestigen === 'concept' ? 'leverancier stond bij Bevestigen op concept' : 'geen gekoppelde leverancier met direct');
  const f = fdb.db.prepare('SELECT * FROM factuur WHERE id = ?').get(op.factuur);
  if (!f) return nee('factuur ontbreekt');
  if (!knop) {
    const l = f.leverancier ? fdb.db.prepare('SELECT verzendwijze, verzendwijze_versie FROM leverancier WHERE id = ?').get(f.leverancier) : null;
    if (!l || l.verzendwijze !== 'direct' || l.verzendwijze_versie !== op.verzendwijze_versie) return nee('keuze bij de leverancier gewijzigd na Bevestigen');
  }
  if (!(o.voorbeeld ? ['in_wachtrij', 'wordt_verstuurd'] : ['wordt_verstuurd']).includes(f.status)) return nee('factuur staat niet onderweg (' + f.status + ')');
  if (!f.entiteit || f.entiteit === 'prive' || f.entiteit !== op.entiteit) return nee('entiteit klopt niet');
  const e = fdb.db.prepare('SELECT boekhoud_doel FROM entiteit WHERE sleutel = ?').get(f.entiteit);
  if (!e || !e.boekhoud_doel || e.boekhoud_doel !== op.doeladres) return nee('doeladres wijkt af van het boekhoudadres');
  if (!f.bevestigd_door || !f.bevestigd_op) return nee('niet bevestigd door een mens');
  const tw = factuurTwijfel(fdb, f, op.id);
  if (tw) return nee(tw);
  return { direct: true, reden: 'alle eisen kloppen' };
}
/*
 * wv4144 (besluit 2C76 f): een POT-afschrift gaat alleen DIRECT als David zelf op "Verstuur aan André" drukte (direct_knop = 1 op déze
 * opdracht, vast na het aanmaken, M29) én de schakelaar afschrift_versturen_knop aan staat (registerrij pot-afschrift-knop, Davids Ja).
 * Verder: het afschrift staat onderweg, entiteit = de entiteit van de rekening (niet privé), doeladres = het afschriftadres, en er was nooit
 * eerder een verzendpoging voor dit afschrift (onzeker = nooit opnieuw direct). Anders concept, zoals nu.
 */
function afschriftDirect(fdb, op, o) {
  const nee = (reden) => ({ direct: false, reden });
  if (op.direct_knop !== 1) return nee('geen knop Verstuur aan André');
  if (metaLees(fdb, 'afschrift_versturen_knop') !== '1') return nee('Verstuur aan André staat (nu) uit');
  const a = fdb.db.prepare('SELECT a.id, a.status, r.entiteit FROM pot_afschrift a JOIN rekening r ON r.id = a.rekening WHERE a.id = ?').get(op.afschrift);
  if (!a) return nee('afschrift ontbreekt');
  if (a.status !== 'in_wachtrij') return nee('afschrift staat niet onderweg (' + a.status + ')');
  if (!a.entiteit || a.entiteit === 'prive' || a.entiteit !== op.entiteit) return nee('entiteit klopt niet');
  const e = fdb.db.prepare('SELECT afschrift_doel FROM entiteit WHERE sleutel = ?').get(a.entiteit);
  if (!e || !e.afschrift_doel || e.afschrift_doel !== op.doeladres) return nee('doeladres wijkt af van het afschriftadres');
  if (fdb.db.prepare('SELECT 1 FROM opdracht WHERE afschrift = ? AND id <> ? AND verzend_reservering IS NOT NULL LIMIT 1').get(a.id, op.id)) return nee('er was al een verzendpoging voor dit afschrift');
  if (!(o && o.voorbeeld) && op.verzend_reservering && op.modus !== 'versturen') return nee('deze opdracht is al als concept gereserveerd');
  return { direct: true, reden: 'Davids knop, alle eisen kloppen' };
}
/*
 * wv2661: de eisen van directBesluit die over de factuur zelf gaan (niet over de opdracht of de keuze van de leverancier), los zodat Bevestig N
 * zonder twijfel (facturen.js bevestigGroep) precies dezelfde poort toetst. → null (geen twijfel) of de reden in gewone taal. f = de rij uit
 * factuur (SELECT *). opId = de opdracht waarvoor directBesluit rekent; zonder (de groep, vóór Bevestigen) telt elke eerdere opdracht als twijfel.
 */
function factuurTwijfel(fdb, f, opId) {
  if (f.iban_nieuw || f.nagebeld_op || String(f.ibans_onbekend || '[]') !== '[]') return 'nieuw of nagebeld IBAN';
  if (f.dubbel_van || f.status === 'dubbel') return 'mogelijk dubbel';
  if (f.patientkenmerk || f.alleen_eigenaar) return 'kenmerk van patiëntgegevens of alleen voor de eigenaar';
  const open = fdb.db.prepare("SELECT soort FROM signaal WHERE status = 'open' AND EXISTS (SELECT 1 FROM json_each(signaal.facturen) j WHERE j.value = ?) LIMIT 1").get(f.id);
  if (open) return 'open signaal op de factuur (' + open.soort + ')';
  let controles = [];
  try { controles = JSON.parse(f.controles || '[]'); } catch (x) { return 'controles onleesbaar'; }
  if (!Array.isArray(controles) || controles.some((c) => !c || typeof c !== 'object')) return 'controles onleesbaar';   // review wv2480 MOET 1
  const twijfel = controles.find((c) => c && c.ok === false && (c.ernst === 'fout' || DIRECT_TWIJFEL.includes(c.naam)));
  if (twijfel) return 'controle ' + String(twijfel.naam).slice(0, 30) + ' twijfelt';
  const docs = fdb.db.prepare('SELECT soort, tekstlaag, patientkenmerk FROM document WHERE id IN (?, ?)').all(f.document, f.ubl_document || f.document);
  if (!docs.length || docs.some((d) => d.patientkenmerk)) return 'kenmerk van patiëntgegevens op een stuk';
  if (docs.some((d) => !(d.soort === 'ubl' || (d.soort === 'pdf' && d.tekstlaag === 1)))) return 'stuk niet volledig leesbaar (scan of ander soort)';
  // patiëntregel: positief bewijs (de regel legde 'geen kenmerk' vast), niet de afwezigheid van een kenmerk
  const pk = fdb.db.prepare("SELECT waarde FROM besluit WHERE factuur = ? AND stap = 'patientkenmerk' AND veld = 'patientkenmerk'").all(f.id).map((b) => String(b.waarde));
  if (!pk.length || pk.some((w) => w !== '0')) return 'geen vastgelegde patiëntcontrole met uitkomst geen kenmerk';
  if (fdb.db.prepare("SELECT 1 FROM besluit WHERE factuur = ? AND bron = 'model' AND toelichting LIKE '%niet in de lokale tekst%' LIMIT 1").get(f.id) ||
    /Alleen door Claude gelezen/.test(String(f.redenen || ''))) return 'een veld is alleen door Claude gelezen';
  // OVIS Intake: alleen met een vastgelegd 'niet mogelijk medisch' (grondwet 3, label mogelijk medisch)
  const bron = f.bericht ? fdb.db.prepare('SELECT b.soort FROM bericht be JOIN bron b ON b.id = be.bron WHERE be.id = ?').get(f.bericht) : null;
  if (bron && bron.soort === 'intake') {
    const mm = fdb.db.prepare("SELECT waarde FROM besluit WHERE factuur = ? AND stap = 'herkomst' AND veld = 'mogelijk_medisch'").all(f.id).map((b) => String(b.waarde));
    if (!mm.length || mm.some((w) => w !== '0')) return 'Intake: label mogelijk medisch of niet vastgelegd';
  }
  // eerder een verzendpoging voor deze factuur (ook een andere opdracht): nooit opnieuw direct (onzeker = nooit opnieuw versturen)
  if (fdb.db.prepare('SELECT 1 FROM opdracht WHERE factuur = ? AND verzend_reservering IS NOT NULL LIMIT 1').get(f.id)) return 'er was al een verzendpoging voor deze factuur';
  // review wv2480 MOET 2: een eerdere opdracht voor deze factuur (teruggedraaid, geweigerd, opnieuw bevestigd) = niet "zonder twijfel"
  if (fdb.db.prepare('SELECT 1 FROM opdracht WHERE factuur = ? AND id <> ? LIMIT 1').get(f.id, opId || '')) return 'eerder teruggedraaid of opnieuw klaargezet';
  return null;
}
// Directe reserveringen (modus versturen) op de Amsterdamse dag van `nu`.
function directVandaag(fdb, nu) {
  const dag = dagAmsterdam(nu);
  return fdb.db.prepare("SELECT verzend_reservering_op AS t FROM opdracht WHERE modus = 'versturen' AND verzend_reservering_op >= ?").all(nuIso(nu - 2 * 86400000))
    .filter((r) => dagAmsterdam(Date.parse(r.t)) === dag).length;
}
/*
 * Reservering mét de keuze concept of direct, in één BEGIN IMMEDIATE (review MOET 2: tellen en reserveren in dezelfde transactie). Dit is ook
 * de hercontrole vlak vóór de verzendaanroep: opdracht nog opgehaald, factuur onderweg, snapshot en versie gelijk (directBesluit op de verse
 * rijen). o = { sleutel, nu, wie, bewijs: { ok, reden } (vers lezen door de koerier), verzender: bool (de verzender kent direct) }.
 * Legt de keuze met reden vast in het besluitspoor van de factuur. → { ok, modus, reden, eerder }
 */
function reserveerKies(fdb, opId, o) {
  o = o || {};
  const tijd = nuIso(o.nu);
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    let k = op.soort === 'boekhouder_factuur' || op.soort === 'boekhouder_afschrift' ? directBesluit(fdb, op, {}) : { direct: false, reden: 'onbekende soort' };   // wv4144: ook het afschrift (alleen met Davids knop)
    if (k.direct && o.verzender !== true) k = { direct: false, reden: 'de verzender kent direct verzenden nog niet' };
    if (k.direct && !(o.bewijs && o.bewijs.ok === true)) k = { direct: false, reden: (o.bewijs && o.bewijs.reden) || 'bijlagen niet vers gelezen' };
    if (k.direct && directVandaag(fdb, o.nu) >= DIRECT_PER_DAG) k = { direct: false, reden: 'dagplafond van ' + DIRECT_PER_DAG + ' directe verzendingen bereikt' };
    const modus = k.direct ? 'versturen' : 'concept';
    const r = reserveer(fdb, opId, { sleutel: o.sleutel, modus, nu: o.nu, wie: o.wie });
    if (op.factuur && (op.verzendwijze_bij_bevestigen === 'direct' || op.direct_knop === 1 || k.direct)) {
      fdb.db.prepare('INSERT INTO besluit (factuur, stap, veld, waarde, bron, toelichting, wie, wanneer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(op.factuur, 'verzendwijze', 'modus', k.direct ? 'direct' : 'concept', 'regel', String(k.reden).slice(0, 500), o.wie || 'koerier', tijd);
    }
    return { ok: true, modus, reden: k.reden, eerder: r.eerder };
  });
}
// wv2480: de verzender weigerde DIRECT vóór Gmail (zeker niets gemaakt): dezelfde reservering wordt concept, met de reden in het spoor.
function terugNaarConcept(fdb, opId, o) {
  o = o || {};
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    if (op.modus !== 'versturen') throw new DbFout('modus', 'alleen een directe reservering gaat terug naar concept');
    reserveer(fdb, opId, { sleutel: o.sleutel, modus: 'concept', nu: o.nu, wie: o.wie });
    verzendNotitie(fdb, op, o.reden || 'verzender weigerde direct: concept', o, 'concept');
    return { ok: true };
  });
}
// wv2480: één regel in het besluitspoor van de factuur over de verzending (zonder inhoud).
function verzendNotitie(fdb, op, reden, o, waarde) {
  if (!op || !op.factuur) return;
  fdb.db.prepare('INSERT INTO besluit (factuur, stap, veld, waarde, bron, toelichting, wie, wanneer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(op.factuur, 'verzendwijze', 'modus', waarde || 'onzeker', 'regel', String(reden).slice(0, 500), (o && o.wie) || 'koerier', nuIso(o && o.nu));
}
/*
 * Uitkomst van een verzendpoging (contract koerier-api.md "POST /api/koerier/opdracht/:id"), in één transactie:
 * - gelukt: opdracht → gelukt (extern_id, modus, vingerafdruk_koerier); factuur wordt_verstuurd → concept_klaar (concept) of verstuurd
 *   (versturen); afschrift → verstuurd bij versturen (bij concept pas na de verzend-detectie). Een tweede gelukt verandert niets.
 * - mislukt: opdracht → mislukt (de volgende ronde probeert opnieuw, max 3); de derde → definitief + factuur verzending_mislukt + signaal.
 * - geweigerd: opdracht → geweigerd + factuur verzending_mislukt + signaal, geen nieuwe poging.
 * → { ok, gewijzigd } of { ok:false, fout }
 */
function opdrachtResultaat(fdb, opId, r, o) {
  o = o || {};
  const tijd = nuIso(o.nu), wie = o.wie || 'koerier';
  r = r || {};
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    if (r.status === 'gelukt') {
      if (!['concept', 'versturen'].includes(r.modus)) throw new DbFout('modus', 'gelukt vraagt de modus');
      const ov = K.opdrachtOvergang(op, 'gelukt');
      if (!ov.ok) return { ok: false, fout: ov.fout, reden: ov.reden };
      if (!ov.gewijzigd) return { ok: true, gewijzigd: false };
      const u = fdb.db.prepare("UPDATE opdracht SET status = 'gelukt', extern_id = ?, modus = ?, vingerafdruk_koerier = ?, fout = NULL, bijgewerkt_op = ? WHERE id = ? AND status = 'opgehaald'")
        .run(String(r.extern_id || '').slice(0, 200) || null, r.modus, r.vingerafdruk_koerier || null, tijd, op.id);
      if (u.changes !== 1) throw new DbFout('race', 'opdracht veranderde');
      let naar = null;
      if (op.factuur) {
        const f = fdb.db.prepare('SELECT id, status FROM factuur WHERE id = ?').get(op.factuur);
        if (f && f.status === 'wordt_verstuurd') {
          const fo = K.statusOvergang('wordt_verstuurd', 'gelukt', { modus: r.modus });
          if (!fo.ok) throw new DbFout(fo.fout, fo.reden);
          const u2 = fdb.db.prepare('UPDATE factuur SET status = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = \'wordt_verstuurd\'').run(fo.naar, tijd, f.id);
          if (u2.changes !== 1) throw new DbFout('race', 'factuur veranderde');
          naar = fo.naar;
        }
      } else if (r.modus === 'versturen') {
        fdb.db.prepare("UPDATE pot_afschrift SET status = 'verstuurd', bijgewerkt_op = ? WHERE id = ? AND status = 'in_wachtrij'").run(tijd, op.afschrift);
        naar = 'verstuurd';
      }
      audit(fdb, { wie, wat: 'opdracht_gelukt', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit,
        na: { modus: r.modus, factuur_status: naar, overgenomen: !!r.overgenomen }, wanneer: tijd });
      const vervallen = mislukteSignalenVervallen(fdb, op, tijd);
      return { ok: true, gewijzigd: true, factuur_status: naar, signalen_vervallen: vervallen };
    }
    if (r.status === 'mislukt') {
      const ov = K.opdrachtOvergang(op, 'mislukt');
      if (!ov.ok) return { ok: false, fout: ov.fout, reden: ov.reden };
      const fout = String(r.fout || 'mislukt').slice(0, 500);
      const u = fdb.db.prepare("UPDATE opdracht SET status = 'mislukt', fout = ?, bijgewerkt_op = ? WHERE id = ? AND status = 'opgehaald'").run(fout, tijd, op.id);
      if (u.changes !== 1) throw new DbFout('race', 'opdracht veranderde');
      if (ov.definitief) verzendingMislukt(fdb, op, fout, tijd, wie, 'mislukt_definitief');
      else audit(fdb, { wie, wat: 'opdracht_mislukt', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit, na: { poging: op.poging, fout: fout.slice(0, 200) }, wanneer: tijd });
      return { ok: true, gewijzigd: true, definitief: !!ov.definitief };
    }
    if (r.status === 'geweigerd') {
      if (op.status !== 'opgehaald') return { ok: false, fout: 'ongeldige_overgang', reden: op.status + ' → geweigerd' };
      return { ok: weigerOpdracht(fdb, op, String(r.fout || 'geweigerd'), tijd, wie), gewijzigd: true };
    }
    throw new DbFout('status', 'onbekende uitkomst');
  });
}
/*
 * wv2992 (David 13-11-2026: "Er blijven 2 signalen staan van de mislukte verzending van de POT"): lukt een opdracht, dan gaan de open
 * signalen "verzending mislukt" over dezelfde factuur of hetzelfde afschrift (eerdere, geweigerde of definitief mislukte opdrachten) dicht:
 * afhandeling 'vervallen', les met het opdracht-id, audit-rij (wie pod). Alleen open signalen; een afgehandeld signaal blijft zoals het is.
 * In dezelfde transactie als de uitkomst. → aantal gesloten signalen.
 */
function mislukteSignalenVervallen(fdb, op, tijd) {
  const open = op.factuur
    ? fdb.db.prepare("SELECT id, entiteit FROM signaal WHERE status = 'open' AND soort = 'verzending_mislukt' AND EXISTS (SELECT 1 FROM json_each(signaal.facturen) j WHERE j.value = ?)").all(op.factuur)
    : fdb.db.prepare("SELECT id, entiteit FROM signaal WHERE status = 'open' AND soort = 'verzending_mislukt' AND json_extract(details, '$.afschrift') = ?").all(op.afschrift);
  const les = 'Een latere verzending (opdracht ' + op.id + ') is gelukt; dit signaal verviel vanzelf.';
  let n = 0;
  for (const x of open) {
    const u = fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = 'vervallen', les = ?, wie = 'pod', wanneer = ?, sluimer_tot = NULL WHERE id = ? AND status = 'open'")
      .run(les, tijd, x.id);
    if (u.changes !== 1) continue;
    n++;
    audit(fdb, { wie: 'pod', wat: 'signaal_vervallen', object_soort: 'signaal', object_id: x.id, entiteit: x.entiteit, voor: { status: 'open' },
      na: { status: 'afgehandeld', afhandeling: 'vervallen', opdracht: op.id }, wanneer: tijd });
  }
  return n;
}
/*
 * Verzend-detectie (modus concept): de mail met het token staat in Verzonden → factuur concept_klaar → verstuurd (kern verzonden_gezien),
 * afschrift in_wachtrij → verstuurd. Alleen een gelukte conceptopdracht. → { ok, gewijzigd }
 */
function verzondenGezien(fdb, opId, o) {
  o = o || {};
  const tijd = nuIso(o.nu), wie = o.wie || 'koerier';
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    if (op.status !== 'gelukt' || op.modus !== 'concept') return { ok: false, fout: 'geen gelukte conceptopdracht' };
    let gewijzigd = 0;
    if (op.factuur) {
      // wv3074: ook vanuit concept_verwijderd (het concept leek weg, maar staat toch in Verzonden)
      const f = fdb.db.prepare('SELECT status FROM factuur WHERE id = ?').get(op.factuur);
      const van = f && (f.status === 'concept_klaar' || f.status === 'concept_verwijderd') ? f.status : null;
      if (van) {
        const ov = K.statusOvergang(van, 'verzonden_gezien', {});
        if (!ov.ok) throw new DbFout(ov.fout, ov.reden);
        gewijzigd = fdb.db.prepare('UPDATE factuur SET status = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = ?').run(ov.naar, tijd, op.factuur, van).changes;
      }
    } else gewijzigd = fdb.db.prepare("UPDATE pot_afschrift SET status = 'verstuurd', bijgewerkt_op = ? WHERE id = ? AND status = 'in_wachtrij'").run(tijd, op.afschrift).changes;
    if (gewijzigd) audit(fdb, { wie, wat: 'verzonden_gezien', object_soort: 'opdracht', object_id: op.id, entiteit: op.entiteit,
      na: { message_id: o.message_id ? String(o.message_id).slice(0, 100) : null }, wanneer: tijd });
    return { ok: true, gewijzigd: gewijzigd === 1 };
  });
}

/*
 * wv3074: het Gmail-concept van een gelukte conceptopdracht staat niet meer in Concepten en niet in Verzonden (David gooide het bewust weg) →
 * factuur concept_klaar → concept_verwijderd (kern concept_verdwenen). Stil: geen signaal, geen vraag; de factuur blijft in de databank en het
 * betaalspoor loopt gewoon door. Auditrij op de factuur met de reden; met o.vraag_id (Davids knop) ook een besluitrij (bron mens).
 * o = { nu, wie, reden, vraag_id? } → { ok, gewijzigd }
 */
function conceptVerdwenen(fdb, opId, o) {
  o = o || {};
  const tijd = nuIso(o.nu), wie = o.wie || 'koerier';
  const reden = String(o.reden || 'concept niet meer in Gmail (niet in Concepten, niet in Verzonden)').slice(0, 300);
  const vraag = o.vraag_id ? String(o.vraag_id).slice(0, 40) : null;
  return transactie(fdb, function () {
    const op = opdrachtOf(fdb, opId);
    if (op.status !== 'gelukt' || op.modus !== 'concept' || !op.factuur) return { ok: false, fout: 'geen gelukte conceptopdracht van een factuur' };
    const ov = K.statusOvergang('concept_klaar', 'concept_verdwenen', {});
    if (!ov.ok) throw new DbFout(ov.fout, ov.reden);
    const n = fdb.db.prepare("UPDATE factuur SET status = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = 'concept_klaar'").run(ov.naar, tijd, op.factuur).changes;
    if (n) {
      audit(fdb, { wie, wat: 'concept_verdwenen', object_soort: 'factuur', object_id: op.factuur, entiteit: op.entiteit, voor: { status: 'concept_klaar' },
        na: { status: ov.naar, opdracht: op.id, extern_id: op.extern_id ? String(op.extern_id).slice(0, 100) : null, reden, vraag_id: vraag }, wanneer: tijd });
      if (vraag) voegToe(fdb, 'besluit', { factuur: op.factuur, stap: 'verzending', veld: 'status', waarde: ov.naar, bron: 'mens',
        toelichting: (reden + ' (vraag ' + vraag + ')').slice(0, 500), wie, wanneer: tijd });
    }
    return { ok: true, gewijzigd: n === 1 };
  });
}

/*
 * wv4490: David stuurde deze stukken (sha256) zelf naar het Exact-inkoopadres van een entiteit (zijn eigen verzonden mail; de koerier las hem
 * als bericht van de bron 'met_de_hand'). Elke factuur op dat document die nog op te_beoordelen staat → met_de_hand (kern met_de_hand_gezien),
 * met de entiteit van het adres (David koos hem door dat adres te gebruiken) en een audit- en besluitrij. Staat hij bevestigd in_wachtrij met
 * een wachtende opdracht: die opdracht vervalt en de factuur wordt met_de_hand (entiteit en betaalspoor blijven). Een factuur die al verder is
 * (opgehaald, verstuurd, geen factuur, dubbel) blijft zoals hij is. Nooit een opdracht, nooit een verzending.
 * o = { nu, wie, entiteit|null, message_id } → { gezet: [factuur-id], al: n (factuur stond er al, niet op te_beoordelen), zonder: n (geen factuur) }
 */
function metDeHand(fdb, shas, o) {
  o = o || {};
  const tijd = nuIso(o.nu), wie = o.wie || 'koerier';
  const ent = o.entiteit && fdb.db.prepare("SELECT sleutel FROM entiteit WHERE sleutel = ? AND sleutel <> 'prive'").get(o.entiteit) ? o.entiteit : null;
  const mail = o.message_id ? String(o.message_id).slice(0, 100) : null;
  return transactie(fdb, function () {
    const uit = { gezet: [], al: 0, zonder: 0 };
    const gezien = new Set();
    for (const sha of [...new Set(shas || [])]) {
      const d = fdb.db.prepare('SELECT id FROM document WHERE sha256 = ?').get(sha);
      const fs2 = d ? fdb.db.prepare('SELECT id, status, entiteit FROM factuur WHERE document = ? OR ubl_document = ?').all(d.id, d.id) : [];
      if (!fs2.length) { uit.zonder++; continue; }
      for (const f of fs2) {
        if (gezien.has(f.id)) continue;
        gezien.add(f.id);
        if (f.status !== 'te_beoordelen' && f.status !== 'in_wachtrij') { uit.al++; continue; }
        let opWeg = null, naar = ent || f.entiteit || null;
        if (f.status === 'in_wachtrij') {
          // review wv4490 MOET 1: bevestigd, opdracht wacht nog (bedenktijd): de opdracht vervalt in deze transactie, anders stuurt de koerier
          // hem straks een tweede keer. Al opgehaald = te laat (blijft zoals hij is). De entiteit blijft die van Bevestigen (betaalspoor).
          const op = fdb.db.prepare("SELECT id FROM opdracht WHERE factuur = ? AND status = 'wacht'").get(f.id);
          if (!op) { uit.al++; continue; }
          if (fdb.db.prepare("UPDATE opdracht SET status = 'teruggedraaid', bijgewerkt_op = ? WHERE id = ? AND status = 'wacht'").run(tijd, op.id).changes !== 1) { uit.al++; continue; }
          opWeg = op.id; naar = f.entiteit;
        }
        const ov = K.statusOvergang(f.status, 'met_de_hand_gezien', { opdracht_status: opWeg ? 'wacht' : null });
        if (!ov.ok) throw new DbFout(ov.fout, ov.reden);
        const n = fdb.db.prepare('UPDATE factuur SET status = ?, entiteit = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = ?').run(ov.naar, naar, tijd, f.id, f.status).changes;
        if (n !== 1) throw new DbFout('race', 'factuur veranderde tijdens met_de_hand');
        audit(fdb, { wie, wat: 'met_de_hand_gezien', object_soort: 'factuur', object_id: f.id, entiteit: naar, voor: { status: f.status, entiteit: f.entiteit || null },
          na: { status: ov.naar, entiteit: naar, message_id: mail, opdracht_vervallen: opWeg }, wanneer: tijd });
        voegToe(fdb, 'besluit', { factuur: f.id, stap: 'verzending', veld: 'status', waarde: ov.naar, bron: 'mens',
          toelichting: 'David stuurde dit stuk zelf naar het inkoopadres' + (ent ? ' van ' + ent : '') + ' (zijn verzonden mail); niet nog eens versturen', wie, wanneer: tijd });
        if (ent && ent !== f.entiteit) voegToe(fdb, 'besluit', { factuur: f.id, stap: 'entiteit', veld: 'entiteit', waarde: ent, bron: 'mens',
          toelichting: 'het inkoopadres waar David hem zelf heen stuurde' + (f.entiteit ? ' (was ' + f.entiteit + ')' : ''), wie, wanneer: tijd });
        uit.gezet.push(f.id);
      }
    }
    return uit;
  });
}

// ───────────────────────────── stukken (bestanden) ─────────────────────────────

function sha256(buf) { return crypto.createHash('sha256').update(alsBuffer(buf)).digest('hex'); }
function stukPad(fdb, sha) {
  if (!SHA_RE.test(String(sha || ''))) throw new DbFout('sha256', 'stuk: sha256 is 64 hex kleine letters');
  return path.join(fdb.stukken, sha.slice(0, 2), sha);
}
function alsBuffer(b) {
  if (Buffer.isBuffer(b)) return b;
  if (b instanceof Uint8Array) return Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  throw new DbFout('bytes', 'stuk: bytes als Buffer of Uint8Array');
}
// Schrijft atomair: tijdelijk bestand in dezelfde map (600, wx), fsync, rename. Bestaat het stuk al met de goede inhoud, dan niets.
// Een beschadigd bestaand stuk (andere sha) wordt vervangen. → { sha256, bytes, nieuw }
function stukSchrijf(fdb, bytes) {
  const buf = alsBuffer(bytes);
  if (buf.length > MAX_STUK) throw new DbFout('te_groot', 'stuk groter dan 20 MB');
  const sha = sha256(buf), p = stukPad(fdb, sha);
  maakMap(fdb.stukken);
  return schrijfAtomair(p, sha, buf);
}
/*
 * wv944: het ruwe bankbestand als bron bewaren (David 23-10-2026: "definitief"), ook als er Privé-regels in staan. bankbron/<sha256>
 * (map 700, bestand 600), atomair, nooit overschreven met andere inhoud. Geen route serveert deze map; offsite gaat hij versleuteld mee
 * met de nachtelijke podstaat-ronde (bin/podstaat-offsite.sh → vaultcrypt:facturen-bankbron/). → { sha256, bytes, nieuw }
 */
function bronPad(fdb, sha) {
  if (!SHA_RE.test(String(sha || ''))) throw new DbFout('sha256', 'bron: sha256 is 64 hex kleine letters');
  return path.join(fdb.dir, 'bankbron', sha);
}
function bronSchrijf(fdb, bytes) {
  const buf = alsBuffer(bytes);
  if (buf.length > MAX_STUK) throw new DbFout('te_groot', 'bankbestand groter dan 20 MB');
  const sha = sha256(buf), p = bronPad(fdb, sha);
  return schrijfAtomair(p, sha, buf);
}
function bronBestaat(fdb, sha) { try { return fs.statSync(bronPad(fdb, sha)).isFile(); } catch (e) { return false; } }
function schrijfAtomair(p, sha, buf) {
  const map = path.dirname(p);
  maakMap(map);
  try {
    if (sha256(fs.readFileSync(p)) === sha) { fs.chmodSync(p, 0o600); return { sha256: sha, bytes: buf.length, nieuw: false }; }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const tmp = path.join(map, '.tmp-' + nieuwId());
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeSync(fd, buf, 0, buf.length, 0);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = null;
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, p);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e2) {} }
    try { fs.unlinkSync(tmp); } catch (e2) {}
    throw e;
  }
  try { const d = fs.openSync(map, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch (e) { /* niet elk bestandssysteem kent fsync op een map */ }
  return { sha256: sha, bytes: buf.length, nieuw: true };
}
// Leest een stuk en controleert de sha256 (een beschadigd stuk gaat nooit de deur uit).
function stukLees(fdb, sha) {
  const buf = fs.readFileSync(stukPad(fdb, sha));
  if (sha256(buf) !== sha) throw new DbFout('beschadigd', 'stuk komt niet overeen met zijn sha256');
  return buf;
}
function stukBestaat(fdb, sha) { try { return fs.statSync(stukPad(fdb, sha)).isFile(); } catch (e) { return false; } }

// ───────────────────────────── back-up ─────────────────────────────

function dagAmsterdam(nu) { return new Date(nu).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
const BACKUP_RE = /^facturen-(\d{4}-\d{2}-\d{2})\.sqlite$/;
/*
 * VACUUM INTO backup/facturen-<dag>.sqlite (600; dezelfde dag overschrijft via een tijdelijk bestand), daarna quick_check op de kopie en
 * rotatie: kopieën van 14 dagen of ouder weg, achtergebleven tijdelijke bestanden ook. Gestart door de 02:00-tik (F2: POST /facturen-ronde).
 * → { ok, pad, bytes, dag, controle, verwijderd: [namen] }
 */
function backup(fdb, o) {
  o = o || {};
  const nu = Number.isFinite(o.nu) ? o.nu : Date.now();
  const dagen = Number.isInteger(o.dagen) && o.dagen > 0 ? o.dagen : BACKUP_DAGEN;
  maakMap(fdb.backup);
  const dag = dagAmsterdam(nu);
  const doel = path.join(fdb.backup, 'facturen-' + dag + '.sqlite');
  const tmp = path.join(fdb.backup, '.tmp-' + nieuwId() + '.sqlite');
  try {
    fdb.db.prepare('VACUUM INTO ?').run(tmp);
    fs.chmodSync(tmp, 0o600);
    const { DatabaseSync } = require('node:sqlite');
    const k = new DatabaseSync(tmp, { readOnly: true });
    let controle;
    try { controle = k.prepare('PRAGMA quick_check').get(); } finally { k.close(); }
    const ok = controle && Object.values(controle)[0] === 'ok';
    if (!ok) throw new DbFout('backup_controle', 'kopie haalt quick_check niet');
    fs.renameSync(tmp, doel);
  } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) {} throw e; }
  const verwijderd = [];
  for (const n of fs.readdirSync(fdb.backup)) {
    const m = BACKUP_RE.exec(n);
    if (m) { if (K.dagenTussen(m[1], dag) >= dagen) { fs.unlinkSync(path.join(fdb.backup, n)); verwijderd.push(n); } continue; }
    if (/^\.tmp-/.test(n)) {
      try { if (nu - fs.statSync(path.join(fdb.backup, n)).mtimeMs > 24 * 3600 * 1000) { fs.unlinkSync(path.join(fdb.backup, n)); verwijderd.push(n); } } catch (e) {}
    }
  }
  const bytes = fs.statSync(doel).size;
  metaZet(fdb, 'laatste_backup', JSON.stringify({ dag, op: nuIso(nu), bytes }));
  return { ok: true, pad: doel, bytes, dag, controle: 'ok', verwijderd };
}
// Terugzetten (handwerk na een verlies): kopie naar een map zonder database; weigert te overschrijven. Opent en migreert daarna.
function herstel(backupPad, dir) {
  maakMap(dir);
  const pad = path.join(dir, BESTAND);
  if (fs.existsSync(pad)) throw new DbFout('bestaat', 'in deze map staat al een database; eerst zelf wegzetten');
  // een achtergebleven -wal zou SQLite over de back-up heen afspelen (diffreview #5)
  for (const s of ['-wal', '-shm', '-journal']) if (fs.existsSync(pad + s)) throw new DbFout('bestaat', 'in deze map staat nog ' + BESTAND + s + '; eerst zelf wegzetten');
  fs.copyFileSync(backupPad, pad, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(pad, 0o600);
  return open(dir);
}

// ───────────────────────────── stand ─────────────────────────────

function tellingen(fdb) {
  const uit = {};
  for (const t of TABELLEN) uit[t] = Number(fdb.db.prepare('SELECT count(*) AS n FROM ' + t).get().n);
  return uit;
}
// Voor /health (open route): geen inhoud, alleen of het werkt en welk schema.
function health(fdb) {
  if (!fdb) return { aan: true, schema: null, schema_code: SCHEMA_VERSIE };
  let lb = null;
  try { lb = JSON.parse(metaLees(fdb, 'laatste_backup') || 'null'); } catch (e) { lb = null; }
  return { aan: true, schema: fdb.schema, schema_code: SCHEMA_VERSIE, laatste_backup: lb ? lb.dag : null };
}

module.exports = {
  DbFout, SCHEMA_VERSIE, MIGRATIES, TABELLEN, LIJSTEN: L, BESTAND, MAX_STUK, BACKUP_DAGEN, M5_VERVANG, _M5: M5, M15_VERVANG, _M15: M15, M16_VERVANG, _M16: M16, M17_VERVANG, _M17: M17, M18_VERVANG, _M18: M18, M24_VERVANG, _M24: M24, M25_VERVANG, _M25: M25, M34_VERVANG, _M34: M34, M6_VERVANG, _M6: M6, M10_VERVANG, _M10: M10, M11_VERVANG, _M11: M11, _M7: M7,
  open, sluit, migreer, transactie, nieuwId, voegToe, audit, metaLees, metaZet, leesJson, factuurVoorKern,
  terugdraaien, LEVEND, mislukteSignalenVervallen, claimOpdrachten, weigerOpdracht, reserveer, reserveerKies, directBesluit, factuurTwijfel, DIRECT_TWIJFEL, directVandaag, DIRECT_PER_DAG, terugNaarConcept, verzendNotitie, opdrachtResultaat, verzondenGezien, conceptVerdwenen, metDeHand,
  stukPad, stukSchrijf, stukLees, stukBestaat, sha256, bronPad, bronSchrijf, bronBestaat,
  backup, herstel, tellingen, health,
};
