'use strict';
/*
 * facturen.js — de App-kant van de Facturen-app: routes /app/facturen/* (wv833, fase F2, 22-10-2026). Bouwplan: vault
 * "01_Ontwikkeling/Facturen-app - bouwplan (App, 22-10-2026).md" § 4.1–4.4 en § 7; ontwerp v2 (mk-scripts/facturen/overdracht-2210/
 * bouwplan.md) § 3 (schermen), § 4.4 (status en betaalspoor), § 4.6 (bankcontrole en signalen).
 *
 * WAAROM. De App praat met de pod; hier zitten de rechten (eigenaar = Davids app-sessie, praktijkmanager in het model voor F6), de
 * één-klik-Bevestigen met terugdraaien, Nagebeld, de uploads en de bankcontrole. De beslissingen zelf staan in facturen-kern.js en
 * facturen-bank.js (puur); de database dwingt in facturen-db.js af wat nooit mag. Dit bestand verbindt ze, in één transactie per handeling.
 *
 * VORM. Geen HTTP: server.js geeft per verzoek { methode, pad, d, rol, primair, versOk, versVerbruik, uploadNeem, nu } en krijgt
 * { status, j, reden } terug (patroon bandjes.js). Zo toetst test/facturen-routes.sh alles op een wegwerpdatabase zonder server.
 *
 * NIET ONDERHANDELBAAR (bouwplan § 1). Niets hier betaalt of verstuurt: Bevestigen zet een opdracht klaar die de koerier (F4) pas na
 * verstuur_na oppakt en die tot dan terug kan. Privé krijgt nooit een opdracht (kern + database). Nieuw IBAN blokkeert Bevestigen tot
 * Nagebeld (verse vingerafdruk). Regels van Privé-rekeningen worden niet opgeslagen; een onbekende rekening weigert het hele bestand.
 * Geen factuurtekst: een PDF-upload wacht op de koerier (te_lezen), een UBL wordt direct verwerkt; behalve het stuk zelf (de bijlage voor
 * de boekhouder) blijven alleen velden en besluitrijen over.
 * Elke query filtert op rol en entiteit; schrijven kan alleen op de primaire kant (anders 409). Foutmeldingen noemen nooit een bedrag,
 * naam, IBAN of omschrijving uit een stuk of bankbestand.
 *
 * Geen netwerk- of procesmodule (CI-poort in .github/workflows/build.yml): versturen doet de koerier (F4).
 */
const fs = require('fs');
const K = require('./facturen-kern.js');
const B = require('./facturen-bank.js');
const V = require('./facturen-validatie.js');
const D = require('./facturen-db.js');
const S = require('./facturen-sepa.js');
const SP = require('./facturen-specificatie.js');
const FA = require('./facturen-aanhef.js');   // wv4103: aanhef en slot aan André uit de mailstem-bron (lezer zet server.js)
// wv2043: creditcard (ICS) als bron; ontbreekt het bestand in een release, dan alleen geen opdracht creditcard (de rest van Facturen blijft)
let CC = null;
try { CC = require('./facturen-creditcard.js'); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND' && /facturen-creditcard/.test(e.message))) throw e; CC = null; }
// wv2056: PayPal zakelijk als bron; ontbreekt het bestand in een release, dan alleen geen opdracht paypal
let FP = null;
try { FP = require('./facturen-paypal.js'); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND' && /facturen-paypal/.test(e.message))) throw e; FP = null; }
// wv2060: maandspecificatie PayPal en creditcard; ontbreekt het bestand in een release, dan alleen geen maandspecificatie
let MS = null;
try { MS = require('./facturen-maandspec.js'); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND' && /facturen-maandspec/.test(e.message))) throw e; MS = null; }

const ID_RE = /^[0-9a-f]{16}$/;
const BEURT_RE = /^[a-z0-9-]{8,64}$/;
const PREFIX = '/app/facturen';
const DOC_PER_UUR = 120;            // eigen teller documentinzage (precedent APP_BESTAND_PER_UUR), los van de gedeelde app-teller
const LIJST_MAX = 500;
const BANK_DAGEN = 400;             // bankcontrole en bankluis kijken zo ver terug
// wv2260 (David 2-11-2026 14:0x: "Afschrijvingen zonder factuur geheel niet zien … de boekhouder doet dat stuk al"): het signaal
// "Afschrijving zonder factuur" (geen_factuur) wordt niet meer gemaakt, open exemplaren gaan dicht (afhandeling uitgezet), en de App
// toont geen tellers, lessen, oranje "te bekijken" of Historie-blok "Incasso zonder factuur". Terug aan: aan: true (code blijft).
const ZONDER_FACTUUR = { aan: false };
const ZONDER_FACTUUR_LES = 'Uitgezet op verzoek van David (2-11-2026): afschrijvingen zonder factuur controleert de boekhouder; de app meldt ze niet meer.';
const zfFilter = (a) => (ZONDER_FACTUUR.aan ? '' : ' AND ' + a + ".soort <> 'geen_factuur'");
// wv3074: concept_verwijderd (Gmail-concept door David weggegooid) telt voor betalen en SEPA mee zoals concept_klaar; alleen het versturen stopt
// wv4490: met_de_hand (David stuurde hem zelf naar de boekhouder) telt ook mee; zonder Bevestigen heeft hij geen betaalspoor en valt hij daar vanzelf buiten
const ONDERWEG = ['in_wachtrij', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'verzending_mislukt', 'concept_verwijderd', 'met_de_hand'];
const BETAAL_STATUS = ONDERWEG.concat(['prive_archief']);
const STAPPEN = { beoordelen: ['te_beoordelen'], wachtrij: ['in_wachtrij', 'wordt_verstuurd'], prive: ['prive_archief'], geen: ['geen_factuur'],
  dubbel: ['dubbel'], mislukt: ['verzending_mislukt'], verstuurd: ['concept_klaar', 'verstuurd', 'concept_verwijderd', 'met_de_hand'] };   // wv4490: met_de_hand = David stuurde hem zelf
// Alle routes (de toets controleert ze tegen APP_ROUTE_RE van server.js en de doorgeef-Function: [a-z0-9/-]{1,64}).
const ROUTES = {
  GET: ['', 'lijst/<stap>', 'factuur/<id>', 'document/<id>', 'kandidaten/<id>', 'betalen', 'bank', 'bank/oranje/<week>', 'uploads', 'leveranciers', 'instellingen', 'validatie', 'regels',
    'afzender-voorstellen', 'maand-specificatie', 'bonjacht'],
  POST: ['bevestig', 'terugdraaien', 'nagebeld', 'geen-factuur', 'toch-factuur', 'wijzig', 'ingevoerd', 'ingevoerd-ongedaan', 'opnieuw',
    'terug-naar-beoordelen', 'signaal', 'voorstel', 'feit', 'koppel', 'upload', 'leverancier', 'bankluis', 'validatie',
    'instellingen/adres', 'instellingen/modus', 'instellingen/verzendmoment', 'instellingen/rekening', 'instellingen/uitzondering',
    'betaaldatum', 'sepa-batch', 'sepa-bestand', 'sepa-specificatie', 'regel', 'regel-weg', 'afzender-voorstel', 'maand-specificatie', 'bank-keuze',
    'leverancier/verzendwijze', 'bevestig-groep', 'koppel-zeker', 'naar-cynthia', 'ontkoppel', 'herlees', 'kaart-toch-betalen', 'zoek', 'bonjacht-concept'],
};
// Routes die server.js in APP_BEHEER_ROUTES zet (sinds wv2547 ook vanaf een vaste plek, onder het invoerslot) én die hier een verse vingerafdruk vragen.
const BEHEER = ['POST /app/facturen/instellingen/adres', 'POST /app/facturen/instellingen/modus', 'POST /app/facturen/leverancier/verzendwijze'];

class RouteFout extends Error {
  constructor(status, fout, extra) { super(fout); this.status = status; this.fout = fout; this.extra = extra || null; }
}
const weiger = (status, fout, extra) => { throw new RouteFout(status, fout, extra); };

// ───────────────────────────── tijd en kleine hulpjes ─────────────────────────────

function nuIso(nu) { return new Date(nu).toISOString(); }
function dagAmsterdam(nu) { return new Date(nu).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function eind4(iban) { return iban ? '…' + String(iban).slice(-4) : null; }
function json(v, standaard) { if (typeof v !== 'string') return v == null ? standaard : v; try { return JSON.parse(v); } catch (e) { return standaard; } }
function int(v) { return Number.isSafeInteger(v) ? v : null; }
function kort(s, n) { return s == null ? null : String(s).slice(0, n); }
function vraagId(d, k) { const v = String(d && d[k] || ''); if (!ID_RE.test(v)) weiger(400, k + ' ontbreekt of is ongeldig'); return v; }

// ───────────────────────────── rollen en entiteitfilter ─────────────────────────────

/*
 * Rol bij een ingang. 'app' = Davids app-sessie (bestaande app-poort: Access + apparaat + vingerafdruk) = eigenaar, alle entiteiten.
 * 'fac' = de smalle ingang van F6 (bouwplan § 4.3; facturen-ingang.js): de gebruiker uit de tabel (actief), entiteiten uit
 * gebruiker_entiteit. Via 'fac' altijd praktijkmanager (wv856: die ingang kent geen passkey; de database weigert sinds migratie 3 ook een
 * fac-rij met een andere rol) en nooit Privé, ook als de tabel iets anders zou zeggen. Onbekend → null (403).
 */
function rolVoor(fdb, o) {
  o = o || {};
  if (o.ingang === 'app') return { soort: 'eigenaar', wie: kort(o.wie || 'david', 100), entiteiten: null, ingang: 'app' };
  if (o.ingang !== 'fac' || !o.email) return null;
  const g = fdb.db.prepare("SELECT id, rol, actief, mag_bevestigen FROM gebruiker WHERE email = ? AND ingang = 'fac'").get(String(o.email).trim().toLowerCase());
  if (!g || g.actief !== 1) return null;
  const ents = fdb.db.prepare('SELECT entiteit FROM gebruiker_entiteit WHERE gebruiker = ?').all(g.id).map((r) => r.entiteit);
  return { soort: 'praktijkmanager', wie: kort(String(o.email).trim().toLowerCase(), 100), id: g.id, entiteiten: ents.filter((e) => e !== 'prive'), ingang: 'fac',
    mag_bevestigen: g.mag_bevestigen === 1 };
}
const isEig = (r) => r.soort === 'eigenaar';
function eisEigenaar(r) { if (!isEig(r)) weiger(403, 'alleen de eigenaar'); }
// SQL-filter op entiteit: [fragment, params]. Eigenaar alles; praktijkmanager alleen zijn entiteiten en nooit Privé.
function entIn(r, kol) {
  if (isEig(r)) return ['1=1', []];
  const ents = (r.entiteiten || []).filter((e) => e !== 'prive');
  if (!ents.length) return ['0=1', []];
  return [kol + " IN (" + ents.map(() => '?').join(',') + ") AND " + kol + " <> 'prive'", ents];
}
// Facturen: praktijkmanager ziet geen Privé, geen patiëntkenmerk, niets alleen-eigenaar en niets zonder entiteit (kan Privé zijn).
function factuurFilter(r, a) {
  if (isEig(r)) return ['1=1', []];
  const [s, p] = entIn(r, a + '.entiteit');
  return [s + ' AND ' + a + '.patientkenmerk = 0 AND ' + a + '.alleen_eigenaar = 0', p];
}
// Bankregels, signalen, voorstellen, koppelingen: alles met alleen_eigenaar (POT-rekening, patiëntkenmerk) alleen voor de eigenaar.
function eigenaarFilter(r, a, entKol) {
  if (isEig(r)) return ['1=1', []];
  const [s, p] = entIn(r, entKol || a + '.entiteit');
  return [s + ' AND ' + a + '.alleen_eigenaar = 0', p];
}
function magFactuur(r, f) {
  if (!f) return false;
  if (isEig(r)) return true;
  return K.zichtbaarVoor('praktijkmanager', { entiteit: f.entiteit, patientkenmerk: !!f.patientkenmerk, alleen_eigenaar: !!f.alleen_eigenaar }) &&
    (r.entiteiten || []).includes(f.entiteit);
}
function magEntiteit(r, e) { return isEig(r) || (e && e !== 'prive' && (r.entiteiten || []).includes(e)); }
// Leverancier: een praktijkmanager alleen als de standaard-entiteit een van de zijne is (niet leeg, niet Privé). Anders zou hij via een
// leverancier Davids Privé-stroom kunnen omleiden (leren, wijzigen) of zien (diffreview wv833 #2).
function magLeverancier(r, l) { return !!l && (isEig(r) || (!!l.standaard_entiteit && magEntiteit(r, l.standaard_entiteit))); }
function magTransactie(r, t) { return !!t && (isEig(r) || (!t.alleen_eigenaar && magEntiteit(r, t.entiteit))); }
function magSignaal(r, s) { return !!s && (isEig(r) || (!s.alleen_eigenaar && !!s.entiteit && magEntiteit(r, s.entiteit))); }

// ───────────────────────────── gegevens in de vorm van de kern ─────────────────────────────

function entiteitenRijen(fdb) { return fdb.db.prepare('SELECT * FROM entiteit ORDER BY sleutel').all().map(D.leesJson); }
function kernCtx(fdb, nu) {
  const ibans = {};
  for (const r of fdb.db.prepare('SELECT entiteit, iban FROM rekening').all()) (ibans[r.entiteit] = ibans[r.entiteit] || []).push(r.iban);
  const drempel = Number(D.metaLees(fdb, 'drempel_centen'));
  return {
    vandaag: dagAmsterdam(nu),
    entiteiten: entiteitenRijen(fdb).map((e) => ({ sleutel: e.sleutel, naam: e.naam, naam_kort: e.naam_kort, aliassen: e.aliassen || [], kvk: e.kvk,
      actief: e.actief === 1, boekhoud_doel: e.boekhoud_doel, btw: e.btw || null, ibans: ibans[e.sleutel] || [] })),
    drempelCenten: Number.isSafeInteger(drempel) && drempel > 0 ? drempel : undefined,
    eerdereBetalingen: (q) => eerdereBetalingen(fdb, q),   // wv2143: de € 2.500-waarschuwing zwijgt bij een gebruikelijk bedrag (kern)
    ibanHistorie: (iban) => ibanHistorie(fdb, iban),        // wv2356: IBAN bekend uit eigen betalingen of het archief (kern ibanPoort)
    betaalHistorie: fs.existsSync(BETAALHISTORIE_UIT) ? undefined : (ibans) => betaalHistorie(fdb, ibans),   // wv4712 (B5): kern stapBetaalwijze
  };
}
/*
 * wv4712 (systeemreview B5, "betaalwijze uit de bankhistorie"): hoe betaalden de eigen rekeningen eerder aan deze rekeningen? Telt
 * afschrijvingen (niet verwijderd) als incasso, overboeking (zelf) of anders (iDEAL, betaalpas, betaalautomaat: al betaald bij de bestelling;
 * die telt alleen mee in het totaal, de kern stelt nooit "betaald" voor uit historie). Alleen aantallen, geen namen of bedragen.
 * Terugtoets 23-10..8-12 (mk-scripts/systeemreview-0812/bouw/b5/sim_betaalwijze.py): 6 van 24 "onbekend" goed ingevuld, 0 fout.
 * Uit: bestand /opt/data/facturen/betaalhistorie-uit (dan geeft kernCtx geen betaalHistorie en blijft het voorstel zoals voorheen).
 */
const BETAALHISTORIE_UIT = '/opt/data/facturen/betaalhistorie-uit';
const BETAAL_ANDERS_RE = /ideal|betaalpas|\bbea\b|betaalautomaat/i;
function betaalHistorie(fdb, ibans) {
  const lijst = Array.from(new Set((Array.isArray(ibans) ? ibans : []).map((i) => K.ibanNorm(i)).filter(Boolean))).slice(0, 20);
  const uit = { incasso: 0, zelf: 0, anders: 0 };
  if (!lijst.length) return uit;
  const q = fdb.db.prepare('SELECT is_incasso, transactietype, count(*) AS n FROM bank_transactie WHERE verwijderd_op IS NULL AND bedrag_centen < 0 ' +
    'AND tegenpartij_iban IN (' + lijst.map(() => '?').join(',') + ') GROUP BY is_incasso, transactietype');
  for (const r of q.all(...lijst)) {
    const n = Number(r.n) || 0;
    if (r.is_incasso) uit.incasso += n; else if (BETAAL_ANDERS_RE.test(String(r.transactietype || ''))) uit.anders += n; else uit.zelf += n;
  }
  return uit;
}
/*
 * wv2356: onder welke namen betaalde een eigen rekening al eens aan dit IBAN (afschrijvingen, niet verwijderd), en onder welke
 * leveranciersnaam staat het in een beslist archiefstuk (fv2)? Alleen namen, aantallen en de laatste datum; de kern toetst de naam.
 * Ook regels die alleen de eigenaar ziet tellen mee (zoals eerdereBetalingen); de kern noemt geen bedragen.
 */
function ibanHistorie(fdb, iban) {
  const i = K.ibanNorm(iban);
  if (!i) return [];
  const bank = fdb.db.prepare("SELECT tegenpartij_naam AS naam, count(*) AS aantal, max(boekdatum) AS laatste FROM bank_transactie WHERE tegenpartij_iban = ? " +
    "AND verwijderd_op IS NULL AND bedrag_centen < 0 AND tegenpartij_naam IS NOT NULL AND trim(tegenpartij_naam) <> '' GROUP BY tegenpartij_naam ORDER BY aantal DESC LIMIT 20").all(i);
  const archief = fdb.db.prepare("SELECT leverancier_naam AS naam, count(*) AS aantal, max(factuurdatum) AS laatste FROM factuur_archief WHERE status = 'beslist' " +
    "AND upper(replace(iban, ' ', '')) = ? AND leverancier_naam IS NOT NULL GROUP BY leverancier_naam ORDER BY aantal DESC LIMIT 20").all(i);
  return bank.map((r) => ({ bron: 'bankhistorie', naam: r.naam, aantal: Number(r.aantal), laatste: r.laatste }))
    .concat(archief.map((r) => ({ bron: 'archief', naam: r.naam, aantal: Number(r.aantal), laatste: r.laatste })));
}
/*
 * wv2356: facturen die nog op "nieuw IBAN: eerst nabellen" staan opnieuw langs de IBAN-poort (elke koerier-ronde): is het IBAN intussen
 * bekend (een nagebelde rekening, een bevestigd feit, eerdere eigen betalingen of het archief), dan vervalt iban_nieuw met een besluitrij
 * en één auditrij. Alleen die richting (1 → 0): Bevestigen rekent de poort toch altijd vers uit (bevestigBlokkades), dus een IBAN dat weer
 * onbekend wordt, houdt Bevestigen alsnog tegen. Versie in de WHERE (een gelijktijdige wijziging wint).
 */
function ibanHerbereken(fdb, nu) {
  const ctx = kernCtx(fdb, nu), wanneer = nuIso(nu), ids = [];
  const rijen = fdb.db.prepare("SELECT id FROM factuur WHERE status = 'te_beoordelen' AND iban_nieuw = 1 AND nagebeld_op IS NULL ORDER BY aangemaakt_op LIMIT 500").all();
  D.transactie(fdb, function () {
    for (const { id } of rijen) {
      const f = D.factuurVoorKern(fdb, id);
      if (!f) continue;
      const ip = K.ibanPoort(f, leverancierKern(fdb, f.leverancier_id), ctx);
      if (ip.iban_nieuw) continue;
      const redenen = (Array.isArray(f.redenen) ? f.redenen : []).filter((x) => !/eerst nabellen/.test(String(x)));
      const u = fdb.db.prepare("UPDATE factuur SET iban_nieuw = 0, ibans_onbekend = '[]', redenen = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ? AND status = 'te_beoordelen' AND iban_nieuw = 1")
        .run(JSON.stringify(redenen), wanneer, f.id, f.versie);
      if (u.changes !== 1) continue;
      besluitRij(fdb, f.id, K.besluit('validatie', 'iban_nieuw', 0, 'regel', ip.reden), null, wanneer);
      ids.push(f.id);
    }
    if (ids.length) D.audit(fdb, { wie: 'bankcontrole', wat: 'iban_bekend', object_soort: 'factuur', object_id: ids.length === 1 ? ids[0] : 'meer',
      na: { facturen: ids.slice(0, 50), aantal: ids.length }, wanneer });
  });
  return { bekeken: rijen.length, bekend: ids.length };
}
/*
 * wv2143: afschrijvingen aan een tegenpartij (IBAN's of incassant-id's) van `van` tot vóór `tot`, zonder de betalingen die al aan deze factuur
 * gekoppeld zijn. Ook regels die alleen de eigenaar ziet (de oudere bankhistorie, POT) tellen mee, met hun vlag: de kern zet dan geen
 * bedragen in de controletekst (die ziet een praktijkmanager wel).
 */
function eerdereBetalingen(fdb, q) {
  const ibans = (q && q.ibans || []).filter((i) => typeof i === 'string' && i).slice(0, 50);
  const inc = (q && q.incassant_ids || []).filter((i) => typeof i === 'string' && i).slice(0, 50);
  if ((!ibans.length && !inc.length) || !K.isIsoDatum(q.van) || !K.isIsoDatum(q.tot)) return [];
  const wie = [ibans.length ? 'tegenpartij_iban IN (' + ibans.map(() => '?').join(',') + ')' : null,
    inc.length ? 'upper(trim(incassant_id)) IN (' + inc.map(() => '?').join(',') + ')' : null].filter(Boolean).join(' OR ');
  return fdb.db.prepare('SELECT id, boekdatum, bedrag_centen, alleen_eigenaar FROM bank_transactie WHERE verwijderd_op IS NULL AND bedrag_centen < 0 AND boekdatum >= ? AND boekdatum < ? ' +
    'AND (' + wie + ') AND id NOT IN (SELECT transactie FROM koppeling WHERE factuur = ?)')
    .all(q.van, q.tot, ...ibans, ...inc, q.factuur || '').map((t) => Object.assign({}, t, { alleen_eigenaar: t.alleen_eigenaar === 1 }));
}
function leverancierLijst(fdb) {
  const ibans = {}, namen = {}, naamtoets = {};
  for (const r of fdb.db.prepare('SELECT leverancier, iban, bron FROM leverancier_iban').all()) {
    (ibans[r.leverancier] = ibans[r.leverancier] || []).push(r.iban);
    if (r.bron === 'bankhistorie') (naamtoets[r.leverancier] = naamtoets[r.leverancier] || []).push(r.iban);
  }
  // wv1360: de namen waaronder we een rekening van deze leverancier betaalden (uit het feit), voor de naamtoets bij herkennen op IBAN
  for (const f of fdb.db.prepare("SELECT leverancier, naam, bewijs FROM feit WHERE status = 'bevestigd' AND leverancier IS NOT NULL").all()) {
    const n = namen[f.leverancier] = namen[f.leverancier] || [];
    if (f.naam) n.push(f.naam);
    const b = json(f.bewijs, {}) || {};
    for (const x of Array.isArray(b.namen) ? b.namen : []) { const t = typeof x === 'string' ? x : x && x.naam; if (t) n.push(String(t)); }
  }
  return fdb.db.prepare('SELECT * FROM leverancier').all().map((r) => {
    const l = D.leesJson(r);
    l.ibans = ibans[l.id] || [];
    l.namen = Array.from(new Set(namen[l.id] || [])).slice(0, 12);
    l.ibans_naamtoets = naamtoets[l.id] || [];
    return l;
  });
}
function leverancierKern(fdb, id) {
  if (!id) return null;
  const r = fdb.db.prepare('SELECT * FROM leverancier WHERE id = ?').get(id);
  if (!r) return null;
  const l = D.leesJson(r);
  l.ibans = fdb.db.prepare('SELECT iban FROM leverancier_iban WHERE leverancier = ?').all(id).map((x) => x.iban);
  return l;
}
function factuurOf404(fdb, r, id) {
  const f = D.factuurVoorKern(fdb, id);
  if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
  return f;
}
function poortVoor(fdb, f, ctx) { return { leverancier: leverancierKern(fdb, f.leverancier_id), ctx }; }
function verstuurInstelling(fdb) { return json(D.metaLees(fdb, 'verstuur_instelling'), { soort: 'uur' }) || { soort: 'uur' }; }
function bestemming(e) {
  if (e.sleutel === 'prive') return 'Privé — nooit naar de boekhouder';
  if (!e.boekhoud_doel) return 'geen boekhoudadres (eerst instellen)';
  return '→ Acta (' + (e.boekhoud_route === 'mail' ? 'mail' : 'Exact') + ')';
}
function besluitRij(fdb, factuurId, b, wie, wanneer) {
  fdb.db.prepare('INSERT INTO besluit (factuur, stap, veld, waarde, bron, toelichting, wie, wanneer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(factuurId, kort(b.stap, 60), b.veld == null ? null : kort(b.veld, 60), b.waarde == null ? null : kort(typeof b.waarde === 'string' ? b.waarde : JSON.stringify(b.waarde), 500),
      b.bron, b.toelichting == null ? null : kort(b.toelichting, 500), wie || null, wanneer);
}

// ───────────────────────────── weergave (wat de App ziet) ─────────────────────────────

function factuurKort(f, levNaam) {
  const controles = json(f.controles, []) || [];
  return { id: f.id, status: f.status, soort: f.soort, leverancier: f.leverancier, leverancier_naam: levNaam || f.leverancier_naam, nummer: f.nummer,
    factuurdatum: f.factuurdatum, vervaldatum: f.vervaldatum, incl: f.incl, valuta: f.valuta, entiteit: f.entiteit, betaalwijze: f.betaalwijze,
    betaalspoor: f.betaalspoor, iban_nieuw: !!f.iban_nieuw, nagebeld: !!f.nagebeld_op, patientkenmerk: !!f.patientkenmerk, intern: !!f.intern,
    waarschuwingen: controles.filter((c) => c && !c.ok && c.ernst !== 'info').length, versie: f.versie };
}
function txKort(t) {
  return { id: t.id, boekdatum: t.boekdatum, bedrag_centen: t.bedrag_centen, valuta: t.valuta, tegenpartij_naam: t.tegenpartij_naam, tegenpartij_iban: t.tegenpartij_iban,
    omschrijving: t.omschrijving, kenmerk: t.kenmerk, entiteit: t.entiteit, rekening: eind4(t.eigen_iban), is_incasso: !!t.is_incasso, categorie: t.categorie,
    formaat: t.formaat };
}
// wv2992: alleen de knoppen die bij dit signaal horen (afschrift of factuur); Opnieuw proberen bij een afschrift alleen als er voor dat
// afschrift geen gelukte of lopende opdracht is (anders dubbel naar de boekhouder).
function signaalKort(s, fdb) {
  const d = json(s.details, {}) || {};
  const vorm = { soort: s.soort, facturen: json(s.facturen, []) || [], details: d };
  const knoppen = B.SIGNALEN[s.soort] ? B.knoppenVan(vorm).filter((k) => !(fdb && s.status === 'open' && k === 'opnieuw_proberen' && B.isAfschriftSignaal(vorm) && afschriftBezet(fdb, d.afschrift)))
    .map((k) => { const v = B.SIGNALEN[s.soort].knoppen[k]; return { knop: k, label: v.label, vereist: v.vereist }; }) : [];
  return { id: s.id, soort: s.soort, titel: s.titel, entiteit: s.entiteit, leverancier: s.leverancier, naam: d.naam || null, transacties: json(s.transacties, []),
    facturen: json(s.facturen, []), bedrag_centen: s.bedrag_centen, status: s.status, afhandeling: s.afhandeling, les: s.les, wie: s.wie, wanneer: s.wanneer,
    sluimer_tot: s.sluimer_tot, aangemaakt_op: s.aangemaakt_op, knoppen,
    uitleg: B.signaalUitleg({ soort: s.soort, bedrag_centen: s.bedrag_centen, details: d }) || undefined };   // wv1326: de band in gewone taal
}

// ───────────────────────────── GET-routes ─────────────────────────────

function overzicht(fdb, r, nu, nogBetalen) {
  const [ff, fp] = factuurFilter(r, 'f');
  const tel = (where, p) => Number(fdb.db.prepare('SELECT count(*) AS n FROM factuur f WHERE ' + where + ' AND ' + ff).get(...p, ...fp).n);
  const vandaag = dagAmsterdam(nu);
  const [sf, sp] = eigenaarFilter(r, 's');
  const signalen = Number(fdb.db.prepare("SELECT count(*) AS n FROM signaal s WHERE s.status = 'open' AND (s.sluimer_tot IS NULL OR s.sluimer_tot <= ?)" + zfFilter('s') + ' AND ' + sf).get(vandaag, ...sp).n);
  const [vf, vp] = eigenaarFilter(r, 'v', 't.entiteit');
  const voorstellen = Number(fdb.db.prepare("SELECT count(*) AS n FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie WHERE v.status = 'open' AND t.verwijderd_op IS NULL AND " + vf).get(...vp).n);
  const feiten = feitKaarten(fdb, r, nu).length;
  return {
    rol: r.soort, verzendmodus: D.metaLees(fdb, 'verzendmodus'), verstuur_instelling: verstuurInstelling(fdb),
    // wv2480: direct verzenden per leverancier (banner in de app)
    direct: { vrijgegeven: D.metaLees(fdb, 'versturen_vrijgegeven') === '1', leveranciers: Number(fdb.db.prepare("SELECT count(*) AS n FROM leverancier WHERE verzendwijze = 'direct'").get().n) },
    tellers: {
      beoordelen: tel("f.status = 'te_beoordelen'", []),
      wachtrij: tel("f.status IN ('in_wachtrij','wordt_verstuurd')", []),
      betalen: tel("f.betaalspoor = 'te_betalen' AND f.status IN (" + BETAAL_STATUS.map(() => '?').join(',') + ')', BETAAL_STATUS),
      bankcontrole: signalen + voorstellen + feiten, signalen, voorstellen, feiten,
      mislukt: tel("f.status = 'verzending_mislukt'", []),
      // concept in Gmail dat na 3 dagen nog niet verstuurd is (David gooide het weg of vergat het; Fable F4 #4): zichtbaar, geen signaal
      concept_oud: tel("f.status = 'concept_klaar' AND f.bijgewerkt_op < ?", [nuIso(nu - 3 * 86400000)]),
      // wv3915 (2C95 f): staat de betaalmail aan (David in zijn app), dan telt stap 2 "Bij Cynthia" alleen wat op David wacht
      bij_david: isEig(r) && r.ingang === 'app' && nogBetalen === 'auto' ? bijDavid(fdb, r, nu, nogBetalen) : undefined,
    },
    nogbetalen_aan: isEig(r) && r.ingang === 'app' ? nogBetalen === 'auto' : undefined,   // wv3915: de app noemt stap 2 dan "Bij Cynthia"
    stand: standVan(fdb, r, nu),   // wv3915 (2C95 d): wat de lege lijst Beoordelen laat zien
    gezondheid: gezondheid(fdb, r, nu),
    // wv856 (Fable #9b): de namen van de eigen entiteiten, want Instellingen (waar de eigenaar ze vandaan haalt) is alleen voor de eigenaar
    entiteiten: isEig(r) ? undefined : entiteitenRijen(fdb).filter((e) => e.actief === 1 && magEntiteit(r, e.sleutel))
      .map((e) => ({ sleutel: e.sleutel, naam: e.naam, naam_kort: e.naam_kort || null })),
  };
}
/*
 * wv3915 (besluitenpagina nr 195 = 2C95 d, David Ja 22-11-2026): de lege lijst Beoordelen zegt wat er verder ligt in plaats van alleen
 * "Alles beoordeeld": concepten die in Gmail op versturen wachten (met de oudste), open betalingen (waarvan over de vervaldatum) en verwachte
 * incasso's. Zelfde rolfilter als de tellers; alleen tellen, geen namen of bedragen.
 */
function standVan(fdb, r, nu) {
  const [ff, fp] = factuurFilter(r, 'f');
  const vandaag = dagAmsterdam(nu);
  const st = BETAAL_STATUS.map(() => '?').join(',');
  const c = fdb.db.prepare("SELECT count(*) AS n, min(f.bijgewerkt_op) AS oudste FROM factuur f WHERE f.status = 'concept_klaar' AND " + ff).get(...fp);
  const b = fdb.db.prepare("SELECT count(*) AS n, sum(CASE WHEN f.vervaldatum IS NOT NULL AND f.vervaldatum < ? THEN 1 ELSE 0 END) AS te_laat FROM factuur f " +
    "WHERE f.betaalspoor = 'te_betalen' AND f.soort <> 'creditnota' AND f.status IN (" + st + ') AND ' + ff).get(vandaag, ...BETAAL_STATUS, ...fp);
  const i = fdb.db.prepare("SELECT count(*) AS n FROM factuur f WHERE f.betaalspoor = 'incasso_verwacht' AND f.status IN (" + st + ') AND ' + ff).get(...BETAAL_STATUS, ...fp);
  const oudste = c.oudste ? Math.max(0, Math.floor((nu - Date.parse(c.oudste)) / 86400000)) : null;
  return { concepten: Number(c.n), concept_oudste_dagen: oudste, betalen_open: Number(b.n), betalen_te_laat: Number(b.te_laat || 0), incasso_verwacht: Number(i.n) };
}
/*
 * wv3915 (2C95 f, Fable-review "Een 9 - facturen" idee 8): met de betaalmail aan ligt een te betalen factuur gewoon bij Cynthia; het getal op
 * stap 2 telt dan alleen wat op David wacht: een nog niet nagebeld rekeningnummer, een betaalverzoek dat niet (zeker) verstuurd is of niet kon
 * (Privé, alleen-eigenaar, …), en een factuur die na de herinnering nog niet betaald is. Wat wacht, verstuurd wordt of verstuurd is: niet.
 */
const BIJ_CYNTHIA = ['wacht', 'verzenden', 'verstuurd'];
function bijDavid(fdb, r, nu, nogBetalen) {
  const [ff, fp] = factuurFilter(r, 'f');
  const ctx = kernCtx(fdb, nu);
  const st = BETAAL_STATUS.map(() => '?').join(',');
  const ids = fdb.db.prepare("SELECT f.id FROM factuur f WHERE f.betaalspoor = 'te_betalen' AND f.status IN (" + st + ') AND ' + ff + ' LIMIT ' + LIJST_MAX).all(...BETAAL_STATUS, ...fp);
  let te_laat = null;
  let n = 0;
  for (const { id } of ids) {
    const f = D.factuurVoorKern(fdb, id);
    if (K.isCreditnota(f)) continue;
    const lev = leverancierKern(fdb, f.leverancier_id);
    if (K.magBevestigen(Object.assign({}, f, { status: 'te_beoordelen' }), { leverancier: lev, ctx }).redenen.some((x) => /IBAN/.test(x))) { n++; continue; }
    const s = nbStand(fdb, f, nogBetalen);
    if (!BIJ_CYNTHIA.includes(s.status)) { n++; continue; }
    if (s.status === 'verstuurd') {
      if (!te_laat) { te_laat = new Set(); try { for (const x of nhStanden(fdb, nu)) if (x.stand === 'te_laat') te_laat.add(x.factuur); } catch (e) { /* geen herinneringstand: niet meetellen */ } }
      if (te_laat.has(f.id)) n++;
    }
  }
  return n;
}
// Bovenbalk rechts: bron zonder ronde in > 26 u = rood; per rekening dagen sinds de laatste upload of bankluis-ronde (oranje/rood).
function gezondheid(fdb, r, nu) {
  const bronnen = fdb.db.prepare('SELECT b.id, b.soort, b.naam, b.actief, (SELECT max(start) FROM bron_ronde WHERE bron = b.id) AS laatst, ' +
    '(SELECT ok FROM bron_ronde WHERE bron = b.id ORDER BY start DESC LIMIT 1) AS ok FROM bron b ORDER BY b.soort').all().map((b) => {
    const uur = b.laatst ? (nu - Date.parse(b.laatst)) / 3600000 : null;
    return { soort: b.soort, naam: b.naam, actief: b.actief === 1, laatste_ronde: b.laatst, ok: b.ok == null ? null : b.ok === 1,
      kleur: !b.actief ? 'grijs' : uur == null || uur > 26 || b.ok === 0 ? 'rood' : 'groen' };
  });
  const [rf, rp] = eigenaarFilter(r, 'k');
  const rekeningen = fdb.db.prepare('SELECT k.* FROM rekening k WHERE k.controle = 1 AND ' + rf + ' ORDER BY k.entiteit').all(...rp).map((k) => {
    const dagen = k.laatste_invoer_op ? Math.floor((nu - Date.parse(k.laatste_invoer_op)) / 86400000) : null;
    return { id: k.id, entiteit: k.entiteit, iban: eind4(k.iban), bank_formaat: k.bank_formaat, laatste_invoer_op: k.laatste_invoer_op, dagen,
      kleur: dagen == null || dagen >= k.rood_na_dagen ? 'rood' : dagen >= k.waarschuw_na_dagen ? 'oranje' : 'groen' };
  });
  // de koerier (F4): laatste ronde; geen ronde in > 3 uur of de laatste mislukt = rood (storingen zichtbaar)
  const kr = json(D.metaLees(fdb, 'koerier_ronde'), null);
  const kUur = kr && kr.op ? (nu - Date.parse(kr.op)) / 3600000 : null;
  const koerier = { laatste_ronde: kr ? kr.op : null, ok: kr ? !!kr.ok : null, fout: kr && kr.fout ? kort(kr.fout, 80) : null,
    kleur: kUur == null || kUur > 3 || (kr && !kr.ok) ? 'rood' : 'groen' };
  return { bronnen, rekeningen, koerier };
}
function lijst(fdb, r, stap, nu) {
  const st = STAPPEN[stap];
  if (!st) weiger(404, 'onbekende stap');
  if (stap === 'prive') eisEigenaar(r);
  const [ff, fp] = factuurFilter(r, 'f');
  const volgorde = stap === 'beoordelen' ? 'f.aangemaakt_op, f.id' : 'f.bijgewerkt_op DESC, f.id';
  const rijen = fdb.db.prepare('SELECT f.*, l.naam AS lev_naam FROM factuur f LEFT JOIN leverancier l ON l.id = f.leverancier WHERE f.status IN (' +
    st.map(() => '?').join(',') + ') AND ' + ff + ' ORDER BY ' + volgorde + ' LIMIT ' + LIJST_MAX).all(...st, ...fp);
  const op = fdb.db.prepare('SELECT id, status, verstuur_na, poging, fout, modus FROM opdracht WHERE factuur = ? ORDER BY aangemaakt_op DESC LIMIT 1');
  const ctx = stap === 'beoordelen' && isEig(r) ? kernCtx(fdb, Number.isFinite(nu) ? nu : Date.now()) : null;   // wv2661: mag hij mee met Bevestig N zonder twijfel?
  return { stap, facturen: rijen.map((f) => Object.assign(factuurKort(f, f.lev_naam), stap === 'beoordelen' ? (ctx ? { zeker: zekerVeld(fdb, r, f, ctx) } : {}) : { opdracht: op.get(f.id) || null })) };
}
// wv2610: de reden van de IBAN-poort staat bij de intake opgeslagen ("Nieuwe leverancier met een nog niet nagebeld IBAN"); toon de verse uitleg
// (bv. "Al 93× betaald aan …"). Alleen weergave: de db blijft zoals hij is, en zonder nabellen valt de oude regel weg (zoals ibanHerbereken).
// alleen de redenen die K.ibanPoort maakt (review ZOU 1: een andere reden met "eerst nabellen" blijft staan)
const IBAN_REDEN_RE = /^(Nieuw IBAN voor een bekende leverancier|Nieuwe leverancier met een nog niet nagebeld IBAN|Al \d+× betaald aan |Let op: aan dit rekeningnummer is eerder alleen betaald)[^]*eerst nabellen/;
function redenenVers(redenen, ip) {
  const l = Array.isArray(redenen) ? redenen : [];
  let gezet = false;
  return l.flatMap((x) => {
    if (!IBAN_REDEN_RE.test(String(x))) return [x];
    if (!ip.iban_nieuw || gezet) return [];
    gezet = true;
    return [ip.reden];
  });
}
/*
 * wv4944: stuurde David deze factuur zelf al uit Doktersmaten naar Exact-inkoop (Groenhouten)? De koerier leest alleen Davids privé-Gmail (stap 0c), dus een
 * concept uit Facturen kon dan dubbel gaan (gemeten 22-12-2026: één keer). naarExact komt van gmail-ronde.js: zelfde bestand of zelfde nummer én bedrag.
 * Alleen tonen: geen status, geen opdracht, geen melding. → { op, via, tekst } | null
 */
const HAND_EXACT = ['te_beoordelen', 'in_wachtrij', 'wordt_verstuurd', 'concept_klaar', 'verstuurd'];
function handExact(fdb, f, naarExact) {
  if (typeof naarExact !== 'function' || !HAND_EXACT.includes(f.status) || (f.entiteit && f.entiteit !== 'groenhouten')) return null;
  const shas = [f.document_id, f.ubl_document_id].filter(Boolean).map((d) => (fdb.db.prepare('SELECT sha256 FROM document WHERE id = ?').get(d) || {}).sha256).filter(Boolean);
  const x = naarExact({ shas, nummer: f.nummer, incl: f.incl });
  if (!x || !x.tijd) return null;
  const dag = new Date(x.tijd).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'long' });
  const zelfde = x.via === 'stuk' ? 'hetzelfde bestand' : 'zelfde nummer en bedrag';
  const wat = f.status === 'verstuurd' ? 'Hij ging ook via Facturen en staat dus waarschijnlijk dubbel in Exact.'
    : f.status === 'concept_klaar' ? 'Verstuur het concept in Gmail niet meer; gooi het weg.' : 'Stuur hem niet nog eens, anders staat hij dubbel in Exact.';
  return { op: x.tijd, via: x.via, tekst: 'Op ' + dag + ' al uit Doktersmaten naar Exact gestuurd (' + zelfde + '). ' + wat };
}
function detail(fdb, r, id, nu, nogBetalen, naarExact) {
  const f = factuurOf404(fdb, r, id);
  const ctx = kernCtx(fdb, nu);
  const poort = poortVoor(fdb, f, ctx);
  const ip = K.ibanPoort(f, poort.leverancier, ctx);
  const doc = (did) => {
    if (!did) return null;
    const d = fdb.db.prepare('SELECT id, naam, mime, bytes, soort, tekstlaag FROM document WHERE id = ?').get(did);
    // wv3701: scan = PDF zonder tekstlaag (de app toont dan de knop Opnieuw lezen)
    return d ? { id: d.id, naam: d.naam, mime: d.mime, bytes: d.bytes, soort: d.soort, scan: d.soort === 'pdf' && d.tekstlaag === 0 } : null;
  };
  const lev = magLeverancier(r, poort.leverancier) ? poort.leverancier : null;
  const ents = entiteitenRijen(fdb).filter((e) => e.actief === 1 && magEntiteit(r, e.sleutel))
    .map((e) => ({ sleutel: e.sleutel, naam: e.naam_kort || e.naam, bestemming: bestemming(e), zelf_betalen: e.zelf_betalen === 1 || undefined }));   // wv4660
  const [kf0, kp] = eigenaarFilter(r, 'k', 't.entiteit');
  const kf = isEig(r) ? kf0 : kf0 + ' AND t.alleen_eigenaar = 0';
  return {
    factuur: Object.assign(factuurKort(Object.assign({}, f, { controles: f.controles }), lev ? lev.naam : null), {
      excl: f.excl, btw: f.btw, incl_eur: f.incl_eur, iban: f.iban, ibans_betaal: f.ibans_betaal, ibans_onbekend: ip.onbekend, kenmerk: f.kenmerk,
      redenen: redenenVers(f.redenen, ip), controles: f.controles, bevestigd_door: f.bevestigd_door, bevestigd_op: f.bevestigd_op, ingevoerd_door: f.ingevoerd_door,
      ingevoerd_op: f.ingevoerd_op, betaald_gezien_op: f.betaald_gezien_op, nagebeld_door: f.nagebeld_door, nagebeld_op: f.nagebeld_op,
      nagebeld_ibans: f.nagebeld_ibans, dubbel_van: f.dubbel_van, aangemaakt_op: f.aangemaakt_op }),
    iban_poort: { iban_nieuw: ip.iban_nieuw, reden: ip.reden, eerder_betaald: ip.eerder ? ip.eerder.totaal : 0 },   // wv2610: > 0 = geen "nieuw IBAN" in de kop
    bevestigen: metExact(fdb, f, K.magBevestigen(f, poort)),
    leverancier: lev ? { id: lev.id, naam: lev.naam, standaard_entiteit: lev.standaard_entiteit, standaard_betaalwijze: lev.standaard_betaalwijze,
      ibans: lev.ibans, alleen_portaal: !!lev.alleen_portaal, mediaan: lev.mediaan, verzendwijze: lev.verzendwijze || 'concept' } : null,
    verzending: verzendingVoorbeeld(fdb, f, nu),   // wv2480: wordt om HH:00 direct verstuurd / wordt een concept (reden)
    documenten: { document: doc(f.document_id), ubl: doc(f.ubl_document_id) },
    besluiten: fdb.db.prepare('SELECT stap, veld, waarde, bron, toelichting, wie, wanneer FROM besluit WHERE factuur = ? ORDER BY id').all(f.id),
    opdrachten: fdb.db.prepare('SELECT id, status, verstuur_na, poging, fout, modus, aangemaakt_op, opgehaald_op FROM opdracht WHERE factuur = ? ORDER BY aangemaakt_op DESC').all(f.id),
    koppelingen: fdb.db.prepare('SELECT k.bron, k.methode, k.zekerheid, k.volledig, k.wanneer, t.* FROM koppeling k JOIN bank_transactie t ON t.id = k.transactie WHERE k.factuur = ? AND ' + kf)
      .all(f.id, ...kp).map((k) => Object.assign(txKort(k), { koppeling: { bron: k.bron, methode: k.methode, zekerheid: k.zekerheid, volledig: k.volledig } })),
    // wv3913 (C57): { betaald_centen, rest_centen } als er een betaling hangt die de factuur niet dekt; alleen de eigenaar (de som telt ook
    // afgeschermde bankposten mee; diffreview ronde 3)
    deels: isEig(r) ? deelsVan(fdb, f) : undefined,
    entiteiten: ents,
    verzendmodus: D.metaLees(fdb, 'verzendmodus'),
    bedragpatroon: bedragpatroonVoor(fdb, r, f, ctx.vandaag),
    vorige: f.status === 'te_beoordelen' ? vorigBedrag(fdb, r, f) : undefined,   // wv3915 (2C95 c): "vorige keer € x" of "eerste keer"
    // wv3899 (2C23): roosteroordeel van de factuurtoets (tabel roosteroordeel, gevuld na de bankronde); alleen de eigenaar in zijn app, nooit via /fac
    rooster: isEig(r) && r.ingang === 'app' ? roosterOordeel(fdb, f.id) : undefined,
    hand_exact: isEig(r) && r.ingang === 'app' ? handExact(fdb, f, naarExact) : undefined,   // wv4944
    afzender: isEig(r) ? afzenderVan(fdb, f) : undefined,   // wv1917: voor "Onthoud voor deze afzender"
    // wv1323: een feitkaart voor een rekening op deze factuur (alleen de eigenaar; de factuur moet nagebeld worden)
    feiten: ip.iban_nieuw && f.status === 'te_beoordelen' ? feitKaarten(fdb, r, nu).filter((k) => k.facturen.some((x) => x.id === f.id)) : [],
    // wv3372: staat "naar Cynthia" aan (keuze "Laat Cynthia kiezen" in Beoordelen) en waar staat het betaalverzoek van deze factuur
    nogbetalen: isEig(r) && r.ingang === 'app' ? { aan: nogBetalen === 'auto', stand: nbStand(fdb, f, nogBetalen) } : undefined,
    // wv3914 (nr 195 = 2C95): de knop "Bevestig en verstuur" (alleen David in zijn app, schakelaar aan) en het bewijs voor "al betaald"
    knop_verstuur: isEig(r) && r.ingang === 'app' && f.status === 'te_beoordelen' ? { aan: knopVerstuurAan(fdb) } : undefined,
    al_betaald: isEig(r) && f.status === 'te_beoordelen' ? alBetaaldBewijs(fdb, f) : undefined,
  };
}
// wv3899: { oordeel, tekst, wanneer } of null (niet getoetst: geen factuur uit het rooster, nog geen ronde, of een database van vóór migratie 31)
function roosterOordeel(fdb, id) {
  try {
    const x = fdb.db.prepare('SELECT oordeel, regel, wanneer FROM roosteroordeel WHERE factuur = ?').get(id);
    return x ? { oordeel: x.oordeel, tekst: x.regel, wanneer: x.wanneer } : null;
  } catch (e) { return null; }
}
// wv3914: schakelaar "Bevestig en verstuur" (meta versturen_per_factuur = '1', aan pas na de registerrij inkoop-direct-knop) en de algemene
// vrijgave van direct verzenden; directBesluit leest beide opnieuw op het verzendmoment.
function knopVerstuurAan(fdb) {
  return D.metaLees(fdb, 'versturen_per_factuur') === '1' && D.metaLees(fdb, 'versturen_vrijgegeven') === '1';
}
/*
 * wv3915 (besluitenpagina nr 195 = 2C95 c): "is dit normaal?" bij het bedrag. Het vorige bedrag bij deze partij: de jongste eerdere factuur van
 * dezelfde leverancier (geen creditnota, geen dubbel, niet "geen factuur") of de jongste afschrijving aan het IBAN van deze factuur, vanuit
 * welke entiteit ook (hele bankhistorie, zonder regels die al aan deze factuur hangen), wat het laatst was; entiteit erbij. Niets van beide terwijl er een leverancier of
 * IBAN is: eerste keer. Zonder leverancier én zonder IBAN: null (niet vast te stellen). Rolfilter zoals overal.
 */
function vorigBedrag(fdb, r, f) {
  const iban = K.ibanNorm(f.iban);
  if (!f.leverancier && !iban) return null;
  const [ff, fp] = factuurFilter(r, 'g');
  const fv = f.leverancier ? fdb.db.prepare("SELECT g.incl, g.valuta, g.entiteit, coalesce(g.factuurdatum, substr(g.aangemaakt_op, 1, 10)) AS datum FROM factuur g WHERE g.leverancier = ? AND g.id <> ? " +
    "AND g.soort <> 'creditnota' AND g.status NOT IN ('geen_factuur','te_beoordelen') AND g.dubbel_van IS NULL AND g.incl > 0 AND " + ff + ' ORDER BY datum DESC, g.aangemaakt_op DESC LIMIT 1').get(f.leverancier, f.id, ...fp) : null;
  let bv = null;
  if (iban) {
    // alle entiteiten: een partij die al vaak vanuit een andere praktijk betaald is, is geen "eerste keer" (gemeten op de echte stand 22-11)
    const [tf, tp] = eigenaarFilter(r, 't');
    bv = fdb.db.prepare('SELECT -t.bedrag_centen AS incl, t.boekdatum AS datum, t.entiteit FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND t.bedrag_centen < 0 ' +
      'AND t.tegenpartij_iban = ? AND NOT EXISTS (SELECT 1 FROM koppeling k WHERE k.transactie = t.id AND k.factuur = ?) AND ' + tf +
      ' ORDER BY t.boekdatum DESC, (t.entiteit = ?) DESC LIMIT 1').get(iban, f.id, ...tp, f.entiteit || '');
  }
  const kies = fv && (!bv || fv.datum >= bv.datum) ? { centen: fv.incl, valuta: fv.valuta || 'EUR', datum: fv.datum, bron: 'factuur', entiteit: fv.entiteit || null }
    : bv ? { centen: bv.incl, valuta: 'EUR', datum: bv.datum, bron: 'bank', entiteit: bv.entiteit || null } : null;
  if (!kies) return { eerste: true };
  return Object.assign({ eerste: false }, kies);
}
// wv1317: gebruikelijke bandbreedte van de betalingen aan het IBAN van deze factuur (laatste 12 maanden, eigen entiteit), met het oordeel
// over het factuurbedrag. Alleen over bankregels die deze rol mag zien; zonder IBAN of met < 3 betalingen: null.
function bedragpatroonVoor(fdb, r, f, vandaag) {
  const iban = K.ibanNorm(f.iban);
  if (!iban || !f.entiteit || !Number.isSafeInteger(f.incl) || f.incl <= 0) return null;
  const [tf, tp] = eigenaarFilter(r, 't');
  const lijst = fdb.db.prepare('SELECT id, boekdatum, bedrag_centen FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND t.bedrag_centen < 0 AND t.entiteit = ? AND t.tegenpartij_iban = ? ' +
    'AND t.boekdatum >= ? AND ' + tf).all(f.entiteit, iban, K.plusDagen(vandaag, -365), ...tp);
  const p = V.bedragPatroon(lijst, vandaag, f.incl);
  return p ? Object.assign({ rekening: eind4(iban) }, p) : null;
}
/*
 * wv3915 (besluitenpagina nr 195 = 2C95 e): één zoekveld over alle facturen, die van de app en (alleen de eigenaar) het oude FV2-archief.
 * tekst = leverancier, factuurnummer, kenmerk of bedrag ("123,45", "€ 1.234,56", "123" = € 123,00 – € 123,99). 2–60 tekens; hooguit 50
 * treffers, jongste factuurdatum eerst; aantal = alle treffers. Alleen lezen: de zoektekst komt niet in de log of de audit.
 */
const ZOEK_MAX = 50;
function zoekBedrag(t) {
  const s = String(t).replace(/[€\s]/g, '');
  if (!/^-?\d{1,3}(\.\d{3})*(,\d{1,2})?$|^-?\d+([.,]\d{1,2})?$/.test(s)) return null;
  const nl = /,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(',', '.');
  const x = Math.abs(Number(nl));
  if (!Number.isFinite(x)) return null;
  const heel = !/[.,]\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s);
  const c = Math.round(x * 100);
  return heel ? [c, c + 99] : [c, c];
}
// wv3944 (besluitenpagina nr 390 = 3C90, David Ja 22-11-2026 18:18): "Open Facturen" bij een partij in Brain › Entiteiten geeft de id's van haar
// facturen mee ({ ids, archief_ids }: de pod rekende ze uit, zelfde set als de telling op de kaart). Dezelfde rolfilters en dezelfde regels als zoeken;
// het archief alleen voor de eigenaar. Hooguit 1000 id's per soort, alleen 16 hex; de hele lijst terug (geen afkapping op 50).
const ZOEK_IDS_MAX = 1000;
function zoekOpIds(fdb, r, d) {
  const lijst = function (x) {
    if (x === undefined || x === null) return [];
    if (!Array.isArray(x) || x.length > ZOEK_IDS_MAX || x.some((i) => typeof i !== 'string' || !/^[0-9a-f]{16}$/.test(i))) weiger(400, 'ids: hooguit ' + ZOEK_IDS_MAX + ' id\'s van 16 hex');
    return Array.from(new Set(x));
  };
  const ids = lijst(d.ids), aids = lijst(d.archief_ids);
  const [ff, fp] = factuurFilter(r, 'f');
  const app = ids.length ? fdb.db.prepare('SELECT f.*, l.naam AS lev_naam, (SELECT max(o.opgehaald_op) FROM opdracht o WHERE o.factuur = f.id AND o.status IN (\'opgehaald\',\'gelukt\')) AS naar_boekhouding_op ' +
    'FROM factuur f LEFT JOIN leverancier l ON l.id = f.leverancier WHERE f.id IN (SELECT value FROM json_each(?)) AND ' + ff).all(JSON.stringify(ids), ...fp)
    .map((f) => Object.assign(factuurKort(f, f.lev_naam), { herkomst: 'app', binnen_op: f.aangemaakt_op, bevestigd_op: f.bevestigd_op || null,
      naar_boekhouding_op: f.naar_boekhouding_op || null, betaald_gezien_op: f.betaald_gezien_op || null })) : [];
  const archief = isEig(r) && aids.length ? fdb.db.prepare('SELECT a.id, a.entiteit, a.leverancier_naam, a.nummer, a.factuurdatum, a.vervaldatum, a.incl, a.valuta, a.betaalwijze, a.status FROM factuur_archief a WHERE a.id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(aids)).map((a) => ({ id: a.id, herkomst: 'archief', status: a.status || null, leverancier_naam: a.leverancier_naam, nummer: a.nummer,
      factuurdatum: a.factuurdatum, vervaldatum: a.vervaldatum, incl: a.incl, valuta: a.valuta || 'EUR', entiteit: a.entiteit, betaalwijze: a.betaalwijze || null })) : [];
  const alle = app.concat(archief).sort((a, b) => String(b.factuurdatum || '').localeCompare(String(a.factuurdatum || '')) || String(a.id).localeCompare(String(b.id)));
  return { aantal: alle.length, facturen: alle, afgekapt: false, gevraagd: ids.length + (isEig(r) ? aids.length : 0) };
}
function zoekFacturen(fdb, r, d) {
  if (d && (d.ids !== undefined || d.archief_ids !== undefined)) return zoekOpIds(fdb, r, d);
  const tekst = String(d && d.tekst || '').replace(/\s+/g, ' ').trim();
  if (tekst.length < 2 || tekst.length > 60) weiger(400, 'zoektekst van 2 tot 60 tekens');
  const bedrag = zoekBedrag(tekst);
  const like = '%' + tekst.toLowerCase().replace(/[\\%_]/g, (x) => '\\' + x) + '%';
  const [ff, fp] = factuurFilter(r, 'f');
  const tw = "(lower(coalesce(l.naam, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(f.leverancier_naam, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(f.nummer, '')) LIKE ? ESCAPE '\\' " +
    "OR lower(coalesce(f.kenmerk, '')) LIKE ? ESCAPE '\\'" + (bedrag ? ' OR abs(f.incl) BETWEEN ? AND ?' : '') + ')';
  const tp = [like, like, like, like].concat(bedrag || []);
  const app = fdb.db.prepare('SELECT f.*, l.naam AS lev_naam, (SELECT max(o.opgehaald_op) FROM opdracht o WHERE o.factuur = f.id AND o.status IN (\'opgehaald\',\'gelukt\')) AS naar_boekhouding_op ' +
    'FROM factuur f LEFT JOIN leverancier l ON l.id = f.leverancier WHERE ' + tw + ' AND ' + ff).all(...tp, ...fp)
    .map((f) => Object.assign(factuurKort(f, f.lev_naam), { herkomst: 'app', binnen_op: f.aangemaakt_op, bevestigd_op: f.bevestigd_op || null,
      naar_boekhouding_op: f.naar_boekhouding_op || null, betaald_gezien_op: f.betaald_gezien_op || null }));
  const aw = "(lower(coalesce(a.leverancier_naam, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(a.nummer, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(a.kenmerk, '')) LIKE ? ESCAPE '\\'" +
    (bedrag ? ' OR abs(a.incl) BETWEEN ? AND ?' : '') + ')';
  const archief = isEig(r) ? fdb.db.prepare('SELECT a.id, a.entiteit, a.leverancier_naam, a.nummer, a.factuurdatum, a.vervaldatum, a.incl, a.valuta, a.betaalwijze, a.status FROM factuur_archief a WHERE ' + aw)
    .all(like, like, like, ...(bedrag || [])).map((a) => ({ id: a.id, herkomst: 'archief', status: a.status || null, leverancier_naam: a.leverancier_naam, nummer: a.nummer,
      factuurdatum: a.factuurdatum, vervaldatum: a.vervaldatum, incl: a.incl, valuta: a.valuta || 'EUR', entiteit: a.entiteit, betaalwijze: a.betaalwijze || null })) : [];
  const alle = app.concat(archief).sort((a, b) => String(b.factuurdatum || '').localeCompare(String(a.factuurdatum || '')) || String(a.id).localeCompare(String(b.id)));
  return { aantal: alle.length, facturen: alle.slice(0, ZOEK_MAX), afgekapt: alle.length > ZOEK_MAX };
}
// Documentinzage: JSON met base64 (de App tekent met pdf.js); rolcontrole via de factuur of het POT-afschrift; elke inzage een auditrij.
function document(fdb, r, id, o) {
  const d = fdb.db.prepare('SELECT * FROM document WHERE id = ?').get(id);
  if (!d) weiger(404, 'document niet gevonden');
  const f = fdb.db.prepare('SELECT id, entiteit, patientkenmerk, alleen_eigenaar FROM factuur WHERE document = ? OR ubl_document = ?').get(id, id);
  let entiteit = null;
  if (f) { if (!magFactuur(r, f)) weiger(404, 'document niet gevonden'); entiteit = f.entiteit; }
  else if (fdb.db.prepare('SELECT 1 FROM pot_afschrift WHERE mt940_document = ? OR pdf_document = ?').get(id, id)) { if (!isEig(r)) weiger(404, 'document niet gevonden'); entiteit = 'pot'; }
  else if (!isEig(r) && d.geupload_door !== r.wie) weiger(404, 'document niet gevonden');   // nog te lezen upload: eigenaar of wie hem uploadde
  if (!o.teller()) weiger(429, 'te veel stukken bekeken dit uur (max ' + o.docPerUur + ')');
  const inhoud = D.stukLees(fdb, d.sha256);
  D.audit(fdb, { wie: r.wie, wat: 'document_inzage', object_soort: 'document', object_id: d.id, entiteit, na: { factuur: f ? f.id : null, bytes: inhoud.length }, wanneer: nuIso(o.nu) });
  return { naam: d.naam, type: d.mime || (d.soort === 'pdf' ? 'application/pdf' : 'application/octet-stream'), soort: d.soort, grootte: inhoud.length, sha256: d.sha256,
    inhoud: inhoud.toString('base64') };
}
/*
 * Kandidaat-bankposten voor een signaal waarvan een knop een transactie vraagt (te_betalen_niet_betaald › Is al betaald,
 * ingevoerd_niet_gezien › Koppelen; overdracht F3 #2): afschrijvingen van de entiteit van het signaal in de laatste 60 dagen met een
 * bedrag binnen ± 5 % van het signaal, rol- en POT-filter (eigenaarFilter), hooguit 20, dichtstbijzijnde bedrag eerst.
 */
const KANDIDAAT_SOORTEN = ['te_betalen_niet_betaald', 'ingevoerd_niet_gezien'];
function kandidaten(fdb, r, id, nu) {
  const s = fdb.db.prepare('SELECT * FROM signaal WHERE id = ?').get(id);
  if (!magSignaal(r, s)) weiger(404, 'signaal niet gevonden');
  if (!KANDIDAAT_SOORTEN.includes(s.soort)) weiger(409, 'bij dit signaal hoort geen bankpost om te kiezen');
  if (!s.entiteit || !Number.isSafeInteger(s.bedrag_centen) || s.bedrag_centen <= 0) return { signaal: s.id, kandidaten: [] };
  const doel = s.bedrag_centen, marge = Math.max(1, Math.round(doel * 0.05));
  const [tf, tp] = eigenaarFilter(r, 't');
  const rijen = fdb.db.prepare('SELECT t.*, (SELECT count(*) FROM koppeling k WHERE k.transactie = t.id) AS kop FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND t.entiteit = ? ' +
    'AND t.bedrag_centen < 0 AND -t.bedrag_centen BETWEEN ? AND ? AND t.boekdatum >= ? AND ' + tf + ' ORDER BY abs(-t.bedrag_centen - ?), t.boekdatum DESC LIMIT 20')
    .all(s.entiteit, doel - marge, doel + marge, K.plusDagen(dagAmsterdam(nu), -60), ...tp, doel);
  return { signaal: s.id, kandidaten: rijen.map((t) => Object.assign(txKort(t), { gekoppeld: t.kop > 0 })) };
}
function betalen(fdb, r, nu, nogBetalen) {
  const [ff, fp] = factuurFilter(r, 'f');
  const ctx = kernCtx(fdb, nu), vandaag = ctx.vandaag;
  const st = BETAAL_STATUS.map(() => '?').join(',');
  const rijen = fdb.db.prepare("SELECT f.id FROM factuur f WHERE f.betaalspoor IN ('te_betalen','ingevoerd') AND f.status IN (" + st + ') AND ' + ff +
    ' ORDER BY f.vervaldatum IS NULL, f.vervaldatum, f.id LIMIT ' + LIJST_MAX).all(...BETAAL_STATUS, ...fp);
  const teBetalen = [], ingevoerd = [], geblokkeerd = [];
  let verw = null;   // wv2057: bankdekking en batches, alleen als er iets ingevoerd is
  for (const { id } of rijen) {
    const f = D.factuurVoorKern(fdb, id);
    const lev = leverancierKern(fdb, f.leverancier_id);
    const rij = { id: f.id, entiteit: f.entiteit, leverancier_naam: lev ? lev.naam : f.leverancier_naam, iban: f.iban, vervaldatum: f.vervaldatum,
      dringend: !!(f.vervaldatum && K.dagenTussen(vandaag, f.vervaldatum) <= 3), omschrijving: [f.nummer, f.kenmerk].filter(Boolean).join(' ') || null,
      incl: f.incl, valuta: f.valuta, ingevoerd_door: f.ingevoerd_door, ingevoerd_op: f.ingevoerd_op, zegt_betaald: zegtBetaald(fdb, f.id) };
    // wv1405: uitvoerdatum en of hij in een SEPA-batch kan (alleen de eigenaar maakt batches; de praktijkmanager ziet de lijst zoals voorheen)
    if (isEig(r)) Object.assign(rij, sepaBetaalInfo(fdb, f, lev, ctx, vandaag), f.betaalspoor === 'ingevoerd' ? { uitvoer_op: f.uitvoer_op || null } : {});
    if (f.betaalspoor === 'ingevoerd') rij.in_batch = !!f.uitvoer_op;   // ook de praktijkmanager: geen Ongedaan op een batchregel (MOET 2)
    // wv3372: per factuur "bij Cynthia sinds d-m" of "niet verstuurd: reden" (alleen status en datum) en of de knop Naar Cynthia kan
    if (isEig(r) && r.ingang === 'app' && f.betaalspoor === 'te_betalen') rij.cynthia = nbStand(fdb, f, nogBetalen);
    // wv2057: wanneer had hij op de bank moeten staan, en is de bank van die rekening al zo ver? (stand wacht / niet_gezien / bank_achter)
    if (f.betaalspoor === 'ingevoerd') {
      if (!verw) verw = { dekking: bankDekking(fdb), actief: bankActief(fdb, vandaag), sepa: sepaVoorControle(fdb, nuIso(Date.parse(K.plusDagen(vandaag, -BANK_DAGEN) + 'T00:00:00Z'))),
        rekeningen: fdb.db.prepare('SELECT iban, entiteit, controle FROM rekening').all(), vandaag };
      // alleen voor een entiteit waarvan de app een bank ziet (Privé en POT zonder bankluis: geen stand, dan zou "upload een export" misleiden)
      const v = verw.rekeningen.some((k) => k.entiteit === f.entiteit && k.controle === 1) ? B.betaalVerwachting(f, verw) : null;
      if (v) rij.bank = { verwacht: v.verwacht, termijn_tot: v.termijn_tot, bijgewerkt_tot: v.dekking, stand: v.stand };
      // diffreview KAN 8: staat er een betaling met ons kenmerk maar een ander bedrag (open voorstel), dan zegt de lijst dat, niet "niet gezien"
      if (rij.bank && fdb.db.prepare("SELECT 1 FROM voorstel v WHERE v.status = 'open' AND json_extract(v.details, '$.reden') IN ('bedrag wijkt af','kenmerk klopt, bedrag niet') " +
        'AND EXISTS (SELECT 1 FROM json_each(v.facturen) j WHERE j.value = ?)').get(f.id)) rij.bank.stand = 'afwijkend';
    }
    // een factuur met een openstaande IBAN-blokkade staat er niet op (ontwerp v2 § 3), met een verwijzing naar Beoordelen
    if (K.isCreditnota(f)) continue;   // een creditnota hoort nooit op de betaallijst (wv855; staat er een oude op te_betalen, dan niet tonen)
    if (K.magBevestigen(Object.assign({}, f, { status: 'te_beoordelen' }), { leverancier: lev, ctx }).redenen.some((x) => /IBAN/.test(x))) { geblokkeerd.push({ id: f.id, reden: 'IBAN nog niet nagebeld' }); continue; }
    (f.betaalspoor === 'ingevoerd' ? ingevoerd : teBetalen).push(rij);
  }
  return Object.assign({ te_betalen: teBetalen, ingevoerd_niet_gezien: ingevoerd, geblokkeerd }, isEig(r) ? { sepa: sepaOverzicht(fdb, nu) } : {},
    isEig(r) && r.ingang === 'app' ? { nogbetalen: { aan: nogBetalen === 'auto' } } : {});
}
// wv3452: hoe een koppeling ontstond, in gewone taal (Bankcontrole › Gekoppeld)
function KOPPEL_HOE(k) {
  if (k.bron === 'mens') return 'door jou gekoppeld';
  return { iban_bedrag: 'automatisch: bekende rekening en hetzelfde bedrag', kenmerk: 'automatisch: factuurnummer of kenmerk', sepa_batch: 'automatisch: eigen batch',
    sepa_e2e: 'automatisch: eigen betaling uit een batch', incasso: 'automatisch: incasso', valuta: 'automatisch: betaling in vreemde valuta' }[k.methode] || 'automatisch';
}
function bank(fdb, r, nu) {
  const vandaag = dagAmsterdam(nu), maand = vandaag.slice(0, 7);
  const [sf, sp] = eigenaarFilter(r, 's');
  const open = fdb.db.prepare("SELECT s.* FROM signaal s WHERE s.status = 'open' AND (s.sluimer_tot IS NULL OR s.sluimer_tot <= ?)" + zfFilter('s') + ' AND ' + sf + ' ORDER BY s.aangemaakt_op DESC LIMIT ' + LIJST_MAX).all(vandaag, ...sp);
  const geleerd = fdb.db.prepare("SELECT s.* FROM signaal s WHERE s.status = 'afgehandeld' AND substr(s.wanneer, 1, 7) = ?" + zfFilter('s') + ' AND ' + sf + ' ORDER BY s.wanneer DESC LIMIT 200').all(maand, ...sp);
  const [vf, vp] = eigenaarFilter(r, 'v', 't.entiteit');
  const tx = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ?');
  const [ff, fp] = factuurFilter(r, 'f');
  const fq = fdb.db.prepare('SELECT f.* FROM factuur f WHERE f.id = ? AND ' + ff);
  const [tf0, tp0] = eigenaarFilter(r, 't');
  const zelfde = fdb.db.prepare('SELECT id, boekdatum, bedrag_centen FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND t.bedrag_centen < 0 AND t.entiteit = ? AND t.tegenpartij_iban = ? ' +
    'AND t.boekdatum >= ? AND ' + tf0);
  const levNaam = fdb.db.prepare('SELECT naam FROM leverancier WHERE id = ?');
  const kortMetNaam = (f) => { const l = f.leverancier ? levNaam.get(f.leverancier) : null; return factuurKort(f, l ? l.naam : null); };
  const voorstellen = fdb.db.prepare("SELECT v.* FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie WHERE v.status = 'open' AND t.verwijderd_op IS NULL AND " + vf + ' ORDER BY v.id LIMIT ' + LIJST_MAX)
    .all(...vp).map((v) => {
      const t = tx.get(v.transactie), det = json(v.details, {}) || {};
      const fs = (json(v.facturen, []) || []).map((id) => fq.get(id, ...fp)).filter(Boolean);
      const alt = (det.alternatieven || []).map((id) => fq.get(id, ...fp)).filter(Boolean);
      // wv1317: bandbreedte van de betalingen aan deze rekening (laatste 12 maanden, zonder deze regel), alleen over regels die deze rol mag zien
      const patroon = t.tegenpartij_iban && t.bedrag_centen < 0
        ? V.bedragPatroon(zelfde.all(t.entiteit, t.tegenpartij_iban, K.plusDagen(vandaag, -365), ...tp0), vandaag, -t.bedrag_centen, { zonder: t.id }) : null;
      const uitleg = B.voorstelUitleg({ methode: v.methode, zekerheid: v.zekerheid, tegenpartij_geborgd: !!det.tegenpartij_geborgd, verschil_centen: det.verschil_centen,
        creditnota: det.creditnota, reden: det.reden }, t, fs.map((f) => Object.assign(kortMetNaam(f), { iban: f.iban })), alt.map(kortMetNaam), patroon);
      // wv2661: mag hij mee met "Koppel N zekere" (alleen de eigenaar; de groepsroute toetst het opnieuw)
      let zeker;
      if (isEig(r)) { try { const z = voorstelZeker(fdb, v); zeker = { ok: !z, reden: z || null }; } catch (e) { zeker = { ok: false, reden: 'niet te toetsen' }; } }
      return { id: v.id, methode: v.methode, zekerheid: v.zekerheid, transactie: txKort(t), facturen: fs.map(kortMetNaam), alternatieven: alt.map(kortMetNaam), uitleg, patroon, zeker };
    });
  // balk per week (laatste 8 weken, afschrijvingen): bij een factuur / bekende uitzondering / te bekijken
  const [tf, tp] = eigenaarFilter(r, 't');
  const start = startdatumVan(fdb), van56 = K.plusDagen(vandaag, -56);
  const van = start && start > van56 ? start : van56;   // wv944: historie telt niet als 'te bekijken' (Fable #5)
  const weken = {};
  for (const t of fdb.db.prepare('SELECT t.id, t.boekdatum, t.categorie, (SELECT count(*) FROM koppeling k WHERE k.transactie = t.id) AS k FROM bank_transactie t ' +
    'WHERE t.verwijderd_op IS NULL AND t.bedrag_centen < 0 AND t.boekdatum >= ? AND ' + tf).all(van, ...tp)) {
    const w = isoWeek(t.boekdatum);
    const x = weken[w] = weken[w] || { week: w, factuur: 0, uitzondering: 0, te_bekijken: 0 };
    if (t.k > 0) x.factuur++; else if (t.categorie) x.uitzondering++; else if (ZONDER_FACTUUR.aan) x.te_bekijken++;   // wv2260: uit = niet tellen
  }
  // wv1317: "wat we deze maand leerden" gegroepeerd en in gewone taal (ook de koppelvoorstellen die vervielen), nooit een interne code
  // per entiteit, zodat de App op een vaste plek (spreekkamer) Privé en POT kan weglaten zoals bij de signalen
  const groepen = fdb.db.prepare("SELECT s.entiteit, s.soort, s.titel, s.afhandeling, s.les, count(*) AS aantal, max(s.wanneer) AS laatst FROM signaal s WHERE s.status = 'afgehandeld' AND " +
    'substr(s.wanneer, 1, 7) = ?' + zfFilter('s') + ' AND ' + sf + ' GROUP BY s.entiteit, s.soort, s.titel, s.afhandeling, s.les ORDER BY laatst DESC LIMIT 100').all(maand, ...sp);
  const geleerd_regels = groepen.map((g) => ({ tekst: B.leerRegel(g), aantal: g.aantal, soort: g.soort, entiteit: g.entiteit || null }));
  const verval = new Map();
  for (const v of fdb.db.prepare("SELECT v.details, t.entiteit FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie WHERE v.status = 'vervallen' AND substr(v.afgehandeld_op, 1, 7) = ? AND " + vf)
    .all(maand, ...vp)) { const k = t2(v.entiteit, (json(v.details, {}) || {}).vervallen_reden || 'geen_match'); verval.set(k, (verval.get(k) || 0) + 1); }
  for (const [k, n] of verval) { const [ent, rd] = JSON.parse(k); geleerd_regels.push({ tekst: B.vervalRegel(rd, n), aantal: n, soort: 'voorstel_vervallen', entiteit: ent }); }
  for (const g of fdb.db.prepare("SELECT t.entiteit, v.status, count(*) AS n FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie WHERE v.status IN ('bevestigd','afgewezen') AND " +
    'substr(v.afgehandeld_op, 1, 7) = ? AND ' + vf + ' GROUP BY t.entiteit, v.status').all(maand, ...vp)) {
    geleerd_regels.push({ tekst: g.status === 'bevestigd' ? g.n + (g.n === 1 ? ' koppeling' : ' koppelingen') + ' bevestigd.' :
      g.n + (g.n === 1 ? ' koppelvoorstel' : ' koppelvoorstellen') + ' afgewezen; dezelfde koppeling wordt niet opnieuw voorgesteld.', aantal: g.n, soort: 'voorstel_' + g.status, entiteit: g.entiteit || null });
  }
  // wv2061: regels uit "te bekijken" (bank-keuze), per categorie; zonder signaal verschenen ze anders nergens
  if (isEig(r) && ZONDER_FACTUUR.aan) for (const g of fdb.db.prepare("SELECT categorie, count(DISTINCT coalesce(tegenpartij, '') || '|' || coalesce(omschrijving, '')) AS n FROM uitzondering " +
    "WHERE toelichting = 'uit de bankcontrole (te bekijken)' AND actief = 1 AND substr(aangemaakt_op, 1, 7) = ? GROUP BY categorie").all(maand)) {
    geleerd_regels.push({ tekst: g.n + (g.n === 1 ? ' tegenpartij' : ' tegenpartijen') + ' voortaan als ' + g.categorie.replace(/_/g, ' ') + ' (geen factuur nodig); komt niet meer bij te bekijken.',
      aantal: g.n, soort: 'uitzondering_regel', entiteit: null });
  }
  // wv1323: feiten die David bevestigde of afwees, in gewone taal (zonder rekeningnummer)
  const feitGroep = fdb.db.prepare("SELECT status, count(*) AS n FROM feit WHERE substr(wanneer, 1, 7) = ? GROUP BY status").all(maand);
  if (isEig(r)) for (const g of feitGroep) geleerd_regels.push({ tekst: g.status === 'bevestigd' ? g.n + (g.n === 1 ? ' rekening' : ' rekeningen') + ' vastgelegd als rekening van een leverancier (uit de bankhistorie).'
    : g.n + (g.n === 1 ? ' rekeningkaart' : ' rekeningkaarten') + ' afgewezen; nabellen blijft nodig en de kaart komt niet terug.', aantal: g.n, soort: 'feit_' + g.status, entiteit: null });
  // wv3452 (Fable-review M3): wat de bankcontrole of David de laatste 60 dagen koppelde, om een verkeerde koppeling los te maken (alleen de eigenaar;
  // terugboekingen niet: die horen bij hun signaal). Hooguit 50, nieuwste eerst.
  const gekoppeld = !isEig(r) ? [] : fdb.db.prepare("SELECT k.transactie, k.factuur, k.bron, k.methode, k.wanneer FROM koppeling k JOIN bank_transactie t ON t.id = k.transactie " +
    "WHERE coalesce(k.methode, '') <> 'sepa_terug' AND t.verwijderd_op IS NULL AND (k.wanneer >= ? OR t.boekdatum >= ?) ORDER BY k.wanneer DESC, k.id DESC LIMIT 50")
    .all(K.plusDagen(vandaag, -60), K.plusDagen(vandaag, -60)).map((k) => {
      const f = fq.get(k.factuur, ...fp);
      return f ? { transactie: txKort(tx.get(k.transactie)), factuur: kortMetNaam(f), bron: k.bron, methode: k.methode, wanneer: k.wanneer, hoe: KOPPEL_HOE(k) } : null;
    }).filter(Boolean);
  return { signalen: open.map((x) => signaalKort(x, fdb)), geleerd: geleerd.slice(0, 50).map((x) => signaalKort(x)), geleerd_regels, voorstellen, feiten: feitKaarten(fdb, r, nu), gekoppeld,
    weken: Object.values(weken).sort((a, b) => (a.week < b.week ? -1 : 1)), zonder_factuur: ZONDER_FACTUUR.aan };
}
function t2(a, b) { return JSON.stringify([a || null, b]); }
/*
 * wv2061 (David 30-10-2026 22:50): het oranje deel van een week ("te bekijken") op klik, per tegenpartij gegroepeerd, met per groep een
 * voorstel: een bekende uitzondering met categorie (facturen-bank.categorieVoorstel; Davids eerdere keuze op hetzelfde patroon gaat voor)
 * of een open factuur van dezelfde entiteit als kandidaat (IBAN van de factuur eerst, dan het bedrag dat het dichtst bij ligt). Te bekijken
 * = zoals de weekbalk van bank(): afschrijving vanaf de startdatum (hooguit 56 dagen terug), geen categorie, geen koppeling.
 * Review wv2061: een regel maakt alleen de eigenaar (ZOU 8); niet bij een open fraudesignaal (ZOU 9); kwamen er van die rekening eerder
 * facturen binnen (app of FV2-archief), dan een waarschuwing en alleen met een uitdrukkelijk "toch" (MOET 1: anders koppelt een later
 * geüploade factuur nooit en ziet niemand een dubbele betaling).
 */
const ORANJE_GROEPEN_MAX = 60, ORANJE_KANDIDATEN = 5, ORANJE_REGEL_TEKST = 'uit de bankcontrole (te bekijken)';
const OPEN_FACTUUR_SQL = "f.soort = 'factuur' AND f.status NOT IN ('geen_factuur','dubbel') AND coalesce(f.incl, 0) > 0 " +
  "AND (f.betaalspoor IS NULL OR f.betaalspoor IN ('te_betalen','ingevoerd','incasso_verwacht'))";
function oranjeTx(fdb, r, nu) {
  const vandaag = dagAmsterdam(nu), start = startdatumVan(fdb), van56 = K.plusDagen(vandaag, -56);
  const van = start && start > van56 ? start : van56;
  const [tf, tp] = eigenaarFilter(r, 't');
  return fdb.db.prepare('SELECT t.* FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND t.bedrag_centen < 0 AND t.boekdatum >= ? AND t.categorie IS NULL ' +
    'AND NOT EXISTS (SELECT 1 FROM koppeling k WHERE k.transactie = t.id) AND ' + tf + ' ORDER BY t.boekdatum, t.id').all(van, ...tp);
}
function eerdereKeuze(fdb, r, p) {
  if (!p) return null;
  const x = p.patroon;
  const u = fdb.db.prepare('SELECT categorie FROM uitzondering WHERE actief = 1 AND coalesce(tegenpartij, \'\') = ? AND coalesce(omschrijving, \'\') = ? AND coalesce(transactietype, \'\') = ? ' +
    (isEig(r) ? '' : 'AND alleen_eigenaar = 0 ') + 'ORDER BY aangemaakt_op DESC LIMIT 1').get(x.tegenpartij || '', x.omschrijving || '', x.transactietype || '');
  return u ? u.categorie : null;
}
// facturen (app en FV2-archief) op het IBAN van de tegenpartij
function facturenEerder(fdb, iban) {
  if (!iban) return 0;
  return Number(fdb.db.prepare("SELECT (SELECT count(*) FROM factuur WHERE iban = ?1 AND status <> 'geen_factuur') + (SELECT count(*) FROM factuur_archief WHERE iban = ?1) AS n").get(iban).n);
}
const fraudeOpen = (fdb, txId) => !!fdb.db.prepare("SELECT 1 FROM signaal s WHERE s.status = 'open' AND s.soort = 'onbekend_iban' AND EXISTS (SELECT 1 FROM json_each(s.transacties) j WHERE j.value = ?)").get(txId);
function bankOranje(fdb, r, week, nu) {
  const [ff, fp] = factuurFilter(r, 'f');
  const open = fdb.db.prepare('SELECT f.* FROM factuur f WHERE f.entiteit = ? AND ' + OPEN_FACTUUR_SQL + ' AND ' + ff + ' ORDER BY f.factuurdatum DESC LIMIT 300');
  const netto = fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j');
  const levNaam = fdb.db.prepare('SELECT naam FROM leverancier WHERE id = ?');
  const vOpen = fdb.db.prepare("SELECT 1 FROM voorstel WHERE transactie = ? AND status = 'open'");
  const perEnt = new Map();
  const openVan = (ent) => {
    if (!perEnt.has(ent)) perEnt.set(ent, open.all(ent, ...fp).filter((f) => netto.get(f.id).j !== 1));
    return perEnt.get(ent);
  };
  const groepen = new Map();
  for (const t of oranjeTx(fdb, r, nu)) {
    if (isoWeek(t.boekdatum) !== week) continue;
    const p = B.oranjePatroon(t), sl = p ? p.sleutel : 'los:' + t.id;
    let g = groepen.get(sl);
    if (!g) {
      const eerder = eerdereKeuze(fdb, r, p);
      g = { sleutel: sl, soort: p ? p.soort : 'los', naam: p ? p.naam : (t.tegenpartij_naam || kort(t.omschrijving, 60) || 'Onbekende tegenpartij'), regel_kan: !!p && isEig(r),
        geen_regel: !p ? 'Bij deze afschrijving is geen rekeningnummer of vaste omschrijving om een regel op te maken.' : !isEig(r) ? 'Een regel maakt alleen David.' : null,
        facturen_eerder: p && p.patroon.tegenpartij ? facturenEerder(fdb, p.patroon.tegenpartij) : 0,
        voorstel: B.categorieVoorstel(t, p, eerder), aantal: 0, totaal_centen: 0, entiteiten: [], transacties: [] };
      groepen.set(sl, g);
    }
    const kand = openVan(t.entiteit).map((f) => ({ f, iban: !!t.tegenpartij_iban && K.ibanNorm(f.iban) === K.ibanNorm(t.tegenpartij_iban), d: Math.abs(f.incl + t.bedrag_centen) }))
      .sort((a, b) => (a.iban !== b.iban ? (a.iban ? -1 : 1) : a.d - b.d)).slice(0, ORANJE_KANDIDATEN)
      .map((k) => { const l = k.f.leverancier ? levNaam.get(k.f.leverancier) : null; return Object.assign(factuurKort(k.f, l ? l.naam : null), { zelfde_iban: k.iban, verschil_centen: k.d }); });
    const fraude = fraudeOpen(fdb, t.id);
    if (fraude && g.regel_kan) { g.regel_kan = false; g.geen_regel = 'Er staat een fraudesignaal open (betaald aan een rekeningnummer dat niet bij de leverancier hoort); zoek dat eerst uit bij Signalen.'; }
    g.aantal++; g.totaal_centen += t.bedrag_centen;
    if (!g.entiteiten.includes(t.entiteit)) g.entiteiten.push(t.entiteit);
    g.transacties.push(Object.assign(txKort(t), { kandidaten: kand, voorstel_open: !!vOpen.get(t.id), fraude }));
  }
  const lijst = [...groepen.values()].sort((a, b) => b.aantal - a.aantal || a.totaal_centen - b.totaal_centen);
  return { week, aantal: lijst.reduce((s, g) => s + g.aantal, 0), afgekapt: lijst.length > ORANJE_GROEPEN_MAX, groepen: lijst.slice(0, ORANJE_GROEPEN_MAX) };
}
// Davids keuze op een groep wordt een regel: { keuze: 'uitzondering', transacties, categorie [, toch] } maakt per eigen rekening één uitzondering
// op het patroon van die tegenpartij (de pod leidt het patroon zelf af, nooit uit de vraag), zet elke nog te bekijken afschrijving op die rekening
// die erop past meteen op die categorie (de volgende bankcontrole doet hetzelfde, ook over de historie van 400 dagen), sluit hun open signaal
// "afschrijving zonder factuur" en hun open koppelvoorstel. { keuze: 'ongedaan', regels } zet zo'n regel uit en de afschrijvingen terug.
// { keuze: 'factuur', transactie, factuur [, volledig] } koppelt (koppelIntern) en sluit dat signaal. Alles of niets in één transactie.
const ORANJE_KEUZE_MAX = 100;
function bankKeuze(fdb, r, d, nu) {
  const keuze = d.keuze;
  if (keuze === 'factuur') {
    const txId = vraagId(d, 'transactie'), fId = vraagId(d, 'factuur');
    return D.transactie(fdb, function () {
      const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(txId);
      if (!magTransactie(r, t)) weiger(404, 'bankregel niet gevonden');
      if (!(t.bedrag_centen < 0)) weiger(400, 'alleen een afschrijving');
      if (t.categorie) weiger(409, 'deze afschrijving staat al als uitzondering; ververs de lijst');
      // review wv2061 MOET 3: niet naast een koppeling die intussen ontstond, en alleen een factuur die nog open is
      if (fdb.db.prepare('SELECT 1 FROM koppeling WHERE transactie = ?').get(t.id)) weiger(409, 'deze afschrijving is intussen al gekoppeld; ververs de lijst');
      const [ff, fp] = factuurFilter(r, 'f');
      const f = fdb.db.prepare('SELECT f.id, f.nummer FROM factuur f WHERE f.id = ? AND ' + OPEN_FACTUUR_SQL + ' AND ' + ff).get(fId, ...fp);
      if (!f) weiger(409, 'die factuur staat niet meer open; ververs de lijst');
      if (fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j === 1) weiger(409, 'die factuur is intussen al betaald gezien; ververs de lijst');
      const k = koppelIntern(fdb, r, txId, fId, d.volledig !== false, nu);
      const les = 'Afschrijving aan ' + String(t.tegenpartij_naam || 'de tegenpartij').slice(0, 80) + ' hoort bij factuur ' + String(f.nummer || '').slice(0, 40) + '; met de hand gekoppeld.';
      const dicht = oranjeSignalenDicht(fdb, r, [t.id], 'factuur_gekoppeld', les, nuIso(nu));
      return Object.assign({ les, signalen_dicht: dicht }, k);
    });
  }
  if (keuze === 'ongedaan') return oranjeOngedaan(fdb, r, d, nu);
  if (keuze !== 'uitzondering') weiger(400, 'keuze is uitzondering, ongedaan of factuur');
  eisEigenaar(r);
  if (!B.CATEGORIEEN.includes(d.categorie)) weiger(400, 'onbekende categorie');
  const ids = Array.isArray(d.transacties) ? [...new Set(d.transacties.map(String))] : [];
  if (!ids.length || ids.length > ORANJE_KEUZE_MAX || !ids.every((x) => ID_RE.test(x))) weiger(400, 'transacties: 1 tot ' + ORANJE_KEUZE_MAX + ' id\'s');
  return D.transactie(fdb, function () {
    const wanneer = nuIso(nu), vandaag = dagAmsterdam(nu);
    const tx = ids.map((id) => fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(id));
    if (!tx.every((t) => magTransactie(r, t))) weiger(404, 'bankregel niet gevonden');
    const gekoppeld = fdb.db.prepare('SELECT 1 FROM koppeling WHERE transactie = ?');
    if (tx.some((t) => !(t.bedrag_centen < 0) || t.categorie || gekoppeld.get(t.id))) weiger(409, 'een van deze afschrijvingen is intussen al bekeken; ververs de lijst');
    const p = B.oranjePatroon(tx[0]);
    if (!p) weiger(409, 'bij deze afschrijving staat geen rekeningnummer of vaste omschrijving om een regel op te maken; kies een factuur of upload hem');
    if (tx.some((t) => { const q = B.oranjePatroon(t); return !q || q.sleutel !== p.sleutel; })) weiger(400, 'deze afschrijvingen horen niet bij dezelfde tegenpartij');
    if (tx.some((t) => fraudeOpen(fdb, t.id))) weiger(409, 'er staat een fraudesignaal open bij deze afschrijving; zoek dat eerst uit');
    const eerder = p.patroon.tegenpartij ? facturenEerder(fdb, p.patroon.tegenpartij) : 0;
    if (eerder && d.toch !== true) weiger(409, 'van deze rekening kwamen eerder facturen binnen; kies de factuur, of kies uitdrukkelijk "toch een uitzondering"');
    const perRek = new Map();
    for (const t of tx) perRek.set(t.eigen_iban, (perRek.get(t.eigen_iban) || false) || !!t.alleen_eigenaar);
    const regels = [];
    let gezet = 0;
    const kandidaten = fdb.db.prepare('SELECT t.* FROM bank_transactie t WHERE t.eigen_iban = ? AND t.verwijderd_op IS NULL AND t.categorie IS NULL AND t.bedrag_centen < 0 AND t.boekdatum >= ? ' +
      'AND NOT EXISTS (SELECT 1 FROM koppeling k WHERE k.transactie = t.id)');
    const zet = fdb.db.prepare('UPDATE bank_transactie SET categorie = ?, uitzondering = ? WHERE id = ? AND categorie IS NULL');
    const geraakt = new Set();
    for (const [rek, alleenEig] of perRek) {
      const id = D.nieuwId();
      const u = { id, richting: 'af', rekening: rek, tegenpartij: p.patroon.tegenpartij || null, omschrijving: p.patroon.omschrijving || null,
        transactietype: p.patroon.transactietype || null, bedrag_centen: p.patroon.bedrag_centen === undefined ? null : p.patroon.bedrag_centen,
        tolerantie_centen: p.patroon.tolerantie_centen === undefined ? null : p.patroon.tolerantie_centen, categorie: d.categorie, toelichting: ORANJE_REGEL_TEKST,
        alleen_eigenaar: alleenEig ? 1 : 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer };
      D.voegToe(fdb, 'uitzondering', u);
      for (const t of kandidaten.all(rek, K.plusDagen(vandaag, -BANK_DAGEN))) if (B.uitzonderingPast(u, t) && !fraudeOpen(fdb, t.id)) { gezet += zet.run(d.categorie, id, t.id).changes; geraakt.add(t.id); }
      D.audit(fdb, { wie: r.wie, wat: 'uitzondering_maken', object_soort: 'uitzondering', object_id: id, entiteit: tx.find((t) => t.eigen_iban === rek).entiteit,
        na: { categorie: d.categorie, bron: 'bankcontrole_te_bekijken', soort: p.soort, toch: eerder ? true : undefined }, wanneer });
      regels.push(id);
    }
    // review wv2061 KAN 13: een regel die niet eens op de gekozen afschrijvingen past, is fout → alles terug
    if (tx.some((t) => !geraakt.has(t.id))) weiger(409, 'de regel past niet op deze afschrijvingen; er is niets vastgelegd');
    // review wv2061 ZOU 9: open koppelvoorstellen van deze afschrijvingen dicht (anders kreeg een afschrijving straks categorie én koppeling)
    const vDicht = fdb.db.prepare("UPDATE voorstel SET status = 'afgewezen', afgehandeld_door = ?, afgehandeld_op = ? WHERE status = 'open' AND transactie = ?");
    let voorstellen = 0;
    for (const id of geraakt) voorstellen += vDicht.run(r.wie, wanneer, id).changes;
    const les = B.SIGNALEN.geen_factuur.knoppen.is_uitzondering.les({ naam: p.naam }, { categorie: d.categorie });
    const dicht = oranjeSignalenDicht(fdb, r, [...geraakt], 'is_uitzondering', les, wanneer);
    return { les, regels: regels.length, regel_ids: regels, afschrijvingen: gezet, signalen_dicht: dicht, voorstellen_dicht: voorstellen };
  });
}
// review wv2061 ZOU 5: een regel uit "te bekijken" terugdraaien = regel uit en zijn afschrijvingen weer zonder categorie (komen terug bij te
// bekijken). Gesloten signalen en afgewezen voorstellen blijven dicht. Alleen regels die deze route maakte; alleen de eigenaar.
function oranjeOngedaan(fdb, r, d, nu) {
  eisEigenaar(r);
  const ids = Array.isArray(d.regels) ? [...new Set(d.regels.map(String))] : [];
  if (!ids.length || ids.length > 20 || !ids.every((x) => ID_RE.test(x))) weiger(400, 'regels: 1 tot 20 id\'s');
  return D.transactie(fdb, function () {
    const wanneer = nuIso(nu);
    let terug = 0;
    for (const id of ids) {
      const u = fdb.db.prepare('SELECT * FROM uitzondering WHERE id = ?').get(id);
      if (!u || u.toelichting !== ORANJE_REGEL_TEKST) weiger(404, 'regel niet gevonden');
      if (!u.actief) weiger(409, 'deze regel staat al uit');
      fdb.db.prepare('UPDATE uitzondering SET actief = 0 WHERE id = ?').run(id);
      const n = fdb.db.prepare('UPDATE bank_transactie SET categorie = NULL, uitzondering = NULL WHERE uitzondering = ?').run(id).changes;
      terug += n;
      D.audit(fdb, { wie: r.wie, wat: 'uitzondering_ongedaan', object_soort: 'uitzondering', object_id: id, na: { afschrijvingen: n }, wanneer });
    }
    return { les: 'Ongedaan: de regel staat uit en ' + terug + (terug === 1 ? ' afschrijving staat' : ' afschrijvingen staan') + ' weer bij te bekijken.', afschrijvingen: terug };
  });
}
// Open signaal "afschrijving zonder factuur" van deze bankregels dicht (zoals de knop in de signalenlijst), met les en auditrij.
function oranjeSignalenDicht(fdb, r, txIds, afhandeling, les, wanneer) {
  let n = 0;
  const q = fdb.db.prepare("SELECT s.* FROM signaal s WHERE s.status = 'open' AND s.soort = 'geen_factuur' AND EXISTS (SELECT 1 FROM json_each(s.transacties) j WHERE j.value = ?)");
  const up = fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = ?, les = ?, wie = ?, wanneer = ?, sluimer_tot = NULL WHERE id = ? AND status = 'open'");
  for (const id of txIds) for (const s of q.all(id)) {
    if (!up.run(afhandeling, kort(les, 300), r.wie, wanneer, s.id).changes) continue;
    n++;
    D.audit(fdb, { wie: r.wie, wat: 'signaal_afgehandeld', object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit, voor: { status: 'open' }, na: { status: 'afgehandeld', knop: afhandeling }, wanneer });
  }
  return n;
}
/*
 * wv2244: een open "afschrijving zonder factuur" waarvan elke bankregel nu onder een ingebouwde regel valt die er nooit een factuur bij
 * verwacht (salaris op de omschrijving, winstvoorschot aan de maten; B.INGEBOUWD_GEEN_SIGNAAL), gaat dicht zoals de knop "Is een
 * uitzondering" (afhandeling is_uitzondering, les in "wat we leerden", auditrij), door de bankcontrole. De les noemt geen naam (salarissen =
 * personeelsgegevens). Alleen geen_factuur; uitzonderingen = uit.uitzonderingen van deze ronde (elke ronde opnieuw berekend, dus herhaalbaar).
 */
const INGEBOUWD_LES = {
  salaris_omschrijving: 'Salaris (omschrijving begint met "Salaris") is een stroom zonder factuur (loon); de bankcontrole herkent het voortaan zelf.',
  winstvoorschot: 'Voorschot op of deling van de winst aan de maten is een stroom zonder factuur (winstvoorschot); de bankcontrole herkent het voortaan zelf.',
};
function ingebouwdSignalenDicht(fdb, uitzonderingen, wanneer) {
  const per = new Map();
  for (const u of uitzonderingen || []) if (B.INGEBOUWD_GEEN_SIGNAAL.includes(u.ingebouwd)) per.set(u.transactie, u.ingebouwd);
  if (!per.size) return 0;
  let n = 0;
  const up = fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = 'is_uitzondering', les = ?, wie = 'bankcontrole', wanneer = ?, sluimer_tot = NULL WHERE id = ? AND status = 'open'");
  for (const s of fdb.db.prepare("SELECT id, entiteit, transacties FROM signaal WHERE status = 'open' AND soort = 'geen_factuur'").all()) {
    const tx = json(s.transacties, []) || [];
    if (!tx.length || !tx.every((id) => per.has(id))) continue;
    const soort = per.get(tx[0]);
    if (!up.run(INGEBOUWD_LES[soort], wanneer, s.id).changes) continue;
    n++;
    D.audit(fdb, { wie: 'bankcontrole', wat: 'signaal_afgehandeld', object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit, voor: { status: 'open' },
      na: { status: 'afgehandeld', knop: 'is_uitzondering', ingebouwd: soort }, wanneer });
  }
  return n;
}
// wv2260: elk open "afschrijving zonder factuur" dicht zolang ZONDER_FACTUUR uit staat (afhandeling uitgezet, les, auditrij; herhaalbaar)
function zonderFactuurDicht(fdb, wanneer) {
  let n = 0;
  const up = fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = 'uitgezet', les = ?, wie = 'bankcontrole', wanneer = ?, sluimer_tot = NULL WHERE id = ? AND status = 'open'");
  for (const s of fdb.db.prepare("SELECT id, entiteit FROM signaal WHERE status = 'open' AND soort = 'geen_factuur'").all()) {
    if (!up.run(ZONDER_FACTUUR_LES, wanneer, s.id).changes) continue;
    n++;
    D.audit(fdb, { wie: 'bankcontrole', wat: 'signaal_afgehandeld', object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit, voor: { status: 'open' },
      na: { status: 'afgehandeld', knop: 'uitgezet', reden: 'zonder_factuur_uit' }, wanneer });
  }
  return n;
}
function isoWeek(d) {
  const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)));
  const dag = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dag + 3);
  const jaar = t.getUTCFullYear(), eerste = new Date(Date.UTC(jaar, 0, 4));
  return jaar + '-W' + String(1 + Math.round(((t - eerste) / 86400000 - 3 + ((eerste.getUTCDay() + 6) % 7)) / 7)).padStart(2, '0');
}
function uploads(fdb, r, nu) {
  const bestanden = fdb.db.prepare('SELECT id, formaat, naam, aantal, prive_weggegooid, per_rekening, geupload_door, geupload_op FROM bank_bestand ' +
    (isEig(r) ? '' : 'WHERE geupload_door = ? ') + 'ORDER BY geupload_op DESC LIMIT 30').all(...(isEig(r) ? [] : [r.wie])).map((b) => ({
    id: b.id, formaat: b.formaat, naam: b.naam, aantal: b.aantal, prive_weggegooid: b.prive_weggegooid, geupload_door: b.geupload_door, geupload_op: b.geupload_op,
    rekeningen: Object.entries(json(b.per_rekening, {}) || {}).map(([iban, n]) => ({ rekening: eind4(iban), aantal: n })) }));
  const docs = fdb.db.prepare('SELECT d.id, d.naam, d.soort, d.te_lezen, d.geupload_door, d.aangemaakt_op, f.id AS factuur, f.status, f.entiteit, f.patientkenmerk, f.alleen_eigenaar ' +
    'FROM document d LEFT JOIN factuur f ON f.document = d.id OR f.ubl_document = d.id WHERE d.geupload_door IS NOT NULL ORDER BY d.aangemaakt_op DESC LIMIT 60').all()
    .filter((d) => (d.factuur ? magFactuur(r, d) : isEig(r) || d.geupload_door === r.wie))
    .slice(0, 30).map((d) => ({ id: d.id, naam: d.naam, soort: d.soort, te_lezen: !!d.te_lezen, factuur: d.factuur, status: d.status, geupload_op: d.aangemaakt_op }));
  // wv959: met de stand van de laatste opdracht (wacht · opgehaald · gelukt · mislukt · geweigerd), zodat stap 4 laat zien waar het afschrift is
  const pot = isEig(r) ? fdb.db.prepare('SELECT a.id, a.periode, a.status, a.bijgewerkt_op, o.status AS opdracht_status, o.modus AS opdracht_modus, o.verstuur_na ' +
    'FROM pot_afschrift a LEFT JOIN opdracht o ON o.id = (SELECT id FROM opdracht WHERE afschrift = a.id ORDER BY aangemaakt_op DESC, rowid DESC LIMIT 1) ORDER BY a.periode DESC LIMIT 6').all() : undefined;
  return { bankbestanden: bestanden, stukken: docs, rekeningen: gezondheid(fdb, r, nu).rekeningen, pot };
}
/*
 * wv3973 (besluit 2C57): GET bonjacht — het blok "Lijst van <datum> (<entiteit>)" in Facturen: per lijst van de boekhouder wat gevonden is
 * (staat in Beoordelen) en per post wat niet, met de reden en een portaallink als de leverancier die heeft. Alleen de eigenaar (de lijsten
 * komen uit Davids eigen mail). Geen mailtekst: alleen datum, afzender en onderwerp van een treffer.
 */
function bonjacht(fdb, r, nu) {
  eisEigenaar(r);
  let lijsten;
  try {
    lijsten = fdb.db.prepare("SELECT l.*, e.naam_kort, e.naam AS e_naam FROM bonjacht_lijst l LEFT JOIN entiteit e ON e.sleutel = l.entiteit " +
      "WHERE l.status IN ('bezig','klaar','onleesbaar') AND l.aangemaakt_op >= ? ORDER BY l.aangemaakt_op DESC LIMIT 8").all(nuIso(nu - 60 * 86400000));
  } catch (e) { return { lijsten: [] }; }
  const levs = new Map();
  for (const l of fdb.db.prepare('SELECT naam, genormaliseerd, portaal_url FROM leverancier WHERE portaal_url IS NOT NULL').all()) levs.set(l.genormaliseerd || K.normNaam(l.naam), l.portaal_url);
  const link = (t) => t && t.account === 'prive' && /^[0-9a-f]{10,20}$/.test(String(t.id || '')) ? 'https://mail.google.com/mail/u/0/#all/' + t.id : null;
  return { lijsten: lijsten.map((l) => ({
    id: l.id, ontvangen: l.ontvangen, datum_lijst: l.datum_lijst, entiteit: l.entiteit, entiteit_naam: l.naam_kort || l.e_naam || l.entiteit, status: l.status,
    reden: l.status === 'onleesbaar' ? 'deze lijst kon ik niet lezen (' + ({ geen_exact_kop: 'andere vorm dan de Exact-export', onleesbaar: 'bestand kapot', te_groot: 'bestand te groot', te_veel_regels: 'te veel regels' }[l.reden] || 'onbekende vorm') + ')' : null,
    lijst_link: link({ account: l.account, id: l.message_id }),
    concept: bjConceptKort(fdb, l.id, nu),   // wv4027: knop "Maak concept aan pa"
    regels: fdb.db.prepare("SELECT r.*, f.status AS f_status FROM bonjacht_regel r LEFT JOIN factuur f ON f.id = r.factuur WHERE r.lijst = ? ORDER BY r.nr").all(l.id).map((x) => {
      const tr = (json(x.treffers, []) || []).slice(0, 5);
      return { nr: x.nr, datum: x.datum, bedrag_centen: x.bedrag_centen, partij: x.partij, status: x.status, zekerheid: x.zekerheid, reden: x.reden,
        factuur: x.factuur, factuur_status: x.f_status || null, portaal_url: x.partij ? levs.get(K.normNaam(x.partij)) || null : null,
        treffers: x.status === 'gevonden' || x.status === 'kandidaten' ? tr.map((t) => ({ dag: t.dag, van: kort(t.van, 120), onderwerp: kort(t.onderwerp, 160), link: link(t) })) : [] };
    }),
  })) };
}
/*
 * wv4027 (besluitenpagina nr 157 = 2C57; ontwerp mk-scripts/wv3916/ontwerp.md punt 6): knop "Maak concept aan pa" bij een lijst van de
 * boekhouder. Eén Gmail-concept IN DE DRAAD van de lijst, aan de boekhouder, met per bevestigde bon één regel (datum, bedrag, partij) en de
 * bon als bijlage. Alleen posten met status gevonden waarvan David de factuur bevestigde; ontbrekende posten staan er NOOIT in (Davids les
 * 12-11). Hier geen netwerk: server.js leest de kop van de lijstmail (afzender, onderwerp) via het lees-luik, zet het concept via het
 * mailluik en geeft de uitkomst terug. Het spoor staat in de audit (object_soort bonjacht_concept, object_id = lijst; zoals de
 * maandspecificatie, geen schemawijziging: een oudere release opent de database gewoon). Geen mailtekst in de database: alleen aan, aantallen,
 * factuur-id's en het concept-id. Een tweede klik maakt geen tweede concept: staat er al een (klaar), dan 409 "staat al in Gmail"; komen er
 * later nieuwe bevestigde bonnen bij, dan gaat alleen dat nieuwe deel in een volgend concept (het mailluik weigert een tweede concept in
 * dezelfde draad zolang het eerste er staat).
 */
const BJ_AFZENDERS = ['a.schaap@actasynergia.nl'];   // gelijk aan facturen-bonjacht-ronde.js AFZENDERS; meta bonjacht_afzenders wint (zelfde regel)
const BJ_BEVESTIGD = ['in_wachtrij', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'verzending_mislukt', 'concept_verwijderd', 'prive_archief'];
const BJ_MAX_BIJLAGEN = 10, BJ_MAX_BYTES = 20 * 1024 * 1024, BJ_MAX_REGELS = 30;   // 30 regels × ≤ 140 tekens blijft ruim onder de 6000 van het mailluik
const BJ_WAT = ['bonjacht_concept_aangevraagd', 'bonjacht_concept_klaar', 'bonjacht_concept_mislukt'];
const BJ_MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
function bjAfzenders(fdb) {
  const m = json(D.metaLees(fdb, 'bonjacht_afzenders'), null);
  const l = (Array.isArray(m) ? m : BJ_AFZENDERS).map((x) => String(x || '').trim().toLowerCase()).filter((x) => /^[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(x));
  return l.length ? l.slice(0, 10) : BJ_AFZENDERS;
}
function bjEur(c) {
  const n = Math.abs(Number(c) || 0);
  return (Number(c) < 0 ? '-' : '') + '€ ' + String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(n % 100).padStart(2, '0');
}
function bjDag(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : ''; }
function bjDagLang(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Number(m[3]) + ' ' + BJ_MAANDEN[Number(m[2]) - 1] : ''; }
// De stand van het concept van één lijst: geen | bezig | klaar | onbekend | mislukt, en welke facturen al in een klaargezet concept zaten.
function bjConceptStand(fdb, lijst, nu) {
  const rijen = fdb.db.prepare("SELECT wat, na, wanneer FROM audit WHERE object_soort = 'bonjacht_concept' AND object_id = ? AND wat IN ('" + BJ_WAT.join("', '") + "') ORDER BY id").all(lijst);
  const gehad = new Set();
  let aanv = null, laatste = null;
  for (const a of rijen) {
    const na = json(a.na, {}) || {};
    if (a.wat === 'bonjacht_concept_aangevraagd') aanv = na;
    if (a.wat === 'bonjacht_concept_klaar') for (const id of (aanv && Array.isArray(aanv.facturen) ? aanv.facturen : [])) gehad.add(id);
    laatste = { wat: a.wat, na, wanneer: a.wanneer };
  }
  if (!laatste) return { status: 'geen', gehad };
  if (laatste.wat === 'bonjacht_concept_klaar') return { status: 'klaar', op: laatste.wanneer, los: !!laatste.na.los, gehad };
  if (laatste.wat === 'bonjacht_concept_mislukt') return { status: laatste.na.onzeker ? 'onbekend' : 'mislukt', op: laatste.wanneer, reden: laatste.na.reden || null, al_in_gmail: !!laatste.na.al_in_gmail, gehad };
  return { status: nu - Date.parse(laatste.wanneer) < SPEC_BEZIG_MS ? 'bezig' : 'onbekend', op: laatste.wanneer, gehad };
}
// Bevestigde bonnen van een lijst (status gevonden, factuur niet meer te beoordelen), oudste post eerst.
function bjBevestigd(fdb, lijst) {
  return fdb.db.prepare("SELECT r.nr, r.datum, r.bedrag_centen, r.partij, r.factuur, f.status AS f_status, f.entiteit AS f_entiteit, f.leverancier_naam, f.document, f.ubl_document " +
    "FROM bonjacht_regel r JOIN factuur f ON f.id = r.factuur WHERE r.lijst = ? AND r.status = 'gevonden' AND f.status IN ('" + BJ_BEVESTIGD.join("', '") + "') ORDER BY r.datum, r.nr").all(lijst);
}
// Voor het blok in de app (bonjacht()): mag de knop er staan, en wat zegt hij.
function bjConceptKort(fdb, lijst, nu) {
  const st = bjConceptStand(fdb, lijst, nu);
  const bev = bjBevestigd(fdb, lijst);
  return { status: st.status, op: st.op || null, reden: st.reden || null, los: !!st.los, al_in_gmail: !!st.al_in_gmail, bevestigd: bev.length, nieuw: bev.filter((x) => !st.gehad.has(x.factuur)).length };
}
// Voor server.js vóór het lees-luik: mag dit, en welke mail is de lijst. → { message_id, account }
function bonjachtConceptVoor(fdb, r, lijstId) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'het concept aan de boekhouder maakt David in zijn eigen app');
  const l = typeof lijstId === 'string' && /^[0-9a-f]{16}$/.test(lijstId) ? fdb.db.prepare("SELECT * FROM bonjacht_lijst WHERE id = ? AND status IN ('bezig','klaar')").get(lijstId) : null;
  if (!l) weiger(404, 'lijst niet gevonden');
  bjConceptMag(fdb, l.id, Date.now(), false, true);   // vooraf (zonder lees-luik) dezelfde weigeringen als bonjachtConcept; nogmaals telt daar
  return { lijst: l.id, message_id: l.message_id, account: l.account };
}
// De weigeringen vóór een concept (bezig, misschien al, al klaar, nog geen bon). → { st, stukken }
function bjConceptMag(fdb, lijst, nu, nogmaals, vooraf) {
  const st = bjConceptStand(fdb, lijst, nu);
  if (st.status === 'bezig') weiger(409, 'het concept wordt al klaargezet; kijk zo in Gmail bij Concepten', { code: 'bezig' });
  if (st.status === 'onbekend' && !nogmaals && !vooraf) weiger(409, 'er is al een concept aangevraagd, maar de bevestiging kwam niet terug; kijk eerst in Gmail bij Concepten', { code: 'misschien_al', op: st.op });
  const stukken = bjBevestigd(fdb, lijst).filter((x) => !st.gehad.has(x.factuur));
  if (!stukken.length) {
    if (st.gehad.size) weiger(409, 'het concept met deze bonnen staat al in Gmail (bij Concepten, of al verstuurd)', { code: 'al_klaar', op: st.op });
    weiger(409, 'nog geen bevestigde bon bij deze lijst; bevestig eerst een bon in Beoordelen', { code: 'geen_bon' });
  }
  return { st, stukken };
}
/*
 * Voor server.js: het concept voorbereiden. o = { nu, kop: { van, onderwerp } (uit het lees-luik), nogmaals (na "onbekend") }.
 * → { klaar: false, reden } of { lijst, aan, onderwerp, bericht, thread_id, bijlagen, facturen, account } (alleen voor de pod, niet bewaard).
 */
function bonjachtConcept(fdb, r, lijstId, o) {
  const v = bonjachtConceptVoor(fdb, r, lijstId);
  const nu = o.nu, wanneer = nuIso(nu);
  return D.transactie(fdb, function () {
    const l = fdb.db.prepare('SELECT l.*, e.naam_kort, e.naam AS e_naam FROM bonjacht_lijst l LEFT JOIN entiteit e ON e.sleutel = l.entiteit WHERE l.id = ?').get(v.lijst);
    const { stukken } = bjConceptMag(fdb, l.id, nu, !!o.nogmaals, false);
    const mislukt = (reden) => {
      D.audit(fdb, { wie: r.wie, wat: 'bonjacht_concept_mislukt', object_soort: 'bonjacht_concept', object_id: l.id, entiteit: l.entiteit, na: { reden }, wanneer });
      return { klaar: false, reden };
    };
    // aan = het adres van de boekhouder in de afzender van de lijstmail (nooit een ander adres uit een mail)
    const van = String(o.kop && o.kop.van || '').toLowerCase();
    const aan = bjAfzenders(fdb).find((a) => van.includes(a));
    if (!aan) return mislukt('de lijst kwam niet van het adres van de boekhouder');
    const onderwerpLijst = kort(String(o.kop && o.kop.onderwerp || '').replace(/^\s*((re|antw|fw|fwd)\s*:\s*)+/i, ''), 140);
    const onderwerp = onderwerpLijst ? 'Re: ' + onderwerpLijst : 'Bonnen bij je lijst van ' + bjDagLang(l.ontvangen);
    // bijlagen: het stuk van elke bevestigde bon (pdf, anders UBL), hooguit 10 en 20 MB samen; de naam zegt welke post het is. Review MOET 1:
    // een bon die door die grens niet meer past, gaat NIET mee en telt niet als gehad (hij komt in een volgend concept); een bon zonder
    // bestand gaat wel mee als regel "(geen bestand)", want een bestand komt er niet meer bij.
    const bijlagen = [], namen = new Set(), mee_ids = [];
    let bytes = 0;
    const regels = [];
    for (const x of stukken) {
      if (regels.length >= BJ_MAX_REGELS) break;   // review r2 MOET 1: de rest volgt in het volgende concept (nooit afgekapt en toch geteld)
      const doc = x.document || x.ubl_document ? fdb.db.prepare('SELECT * FROM document WHERE id = ?').get(x.document || x.ubl_document) : null;
      const heeft = !!doc && D.stukBestaat(fdb, doc.sha256);
      let mee = false, waarom = 'geen bestand';
      if (heeft) {
        if (bijlagen.length >= BJ_MAX_BIJLAGEN) continue;
        const inhoud = D.stukLees(fdb, doc.sha256);
        if (inhoud.length > BJ_MAX_BYTES) waarom = 'te groot voor de mail';   // past nooit: regel zonder bijlage
        else if (bytes + inhoud.length > BJ_MAX_BYTES) continue;              // past nu niet meer: volgend concept
        else {
          const ext = (/\.([a-z0-9]{2,5})$/i.exec(String(doc.naam || '')) || [])[1] || (doc.soort === 'ubl' ? 'xml' : 'pdf');
          let naam = kort([x.datum, kort(x.partij || x.leverancier_naam || 'bon', 50), bjEur(-x.bedrag_centen).replace('€ ', 'EUR ')].join(' ').replace(/[\\/:*?"<>|]+/g, ' '), 120) + '.' + ext.toLowerCase();
          for (let i = 2; namen.has(naam); i++) naam = naam.replace(/( \(\d+\))?\.([a-z0-9]+)$/, ' (' + i + ').$2');
          namen.add(naam);
          bijlagen.push({ naam, mime: doc.mime || (ext.toLowerCase() === 'xml' ? 'application/xml' : 'application/pdf'), inhoud_base64: inhoud.toString('base64') });
          bytes += inhoud.length; mee = true;
        }
      }
      mee_ids.push(x.factuur);
      regels.push('- ' + bjDag(x.datum) + ' · ' + bjEur(-x.bedrag_centen) + ' · ' + (kort(x.partij || x.leverancier_naam, 80) || 'onbekend') +
        (x.f_status === 'prive_archief' ? ' (privé)' : '') + (mee ? '' : ' (bon niet in de bijlage: ' + waarom + ')'));
    }
    // review r2 MOET 2: ook zonder bijlage (alleen bonnen zonder of met een te groot bestand) een concept met de regels
    const ent = l.naam_kort || l.e_naam;
    const gr = FA.groet('André', { aanhef: 'Ha pa,', slot: ['Groet,', 'David'] });
    const bericht = [gr.aanhef, '', 'Van je lijst van ' + (bjDagLang(l.ontvangen) || 'laatst') + (ent ? ' (' + ent + ')' : '') + ' heb ik ' + (mee_ids.length === 1 ? 'deze bon' : 'deze bonnen') +
      ' gevonden' + (!bijlagen.length ? ' (de bon zelf kan niet mee in deze mail):' : '; ' + (bijlagen.length === 1 ? 'hij zit' : 'ze zitten') + ' in de bijlage:'), ''].concat(regels, ['', ...gr.slot]).join('\n');
    const thread_id = l.account === 'prive' && l.draad_id ? l.draad_id : null;
    D.audit(fdb, { wie: r.wie, wat: 'bonjacht_concept_aangevraagd', object_soort: 'bonjacht_concept', object_id: l.id, entiteit: l.entiteit,
      na: { aanleiding: o.aanleiding || 'knop', aan, draad: !!thread_id, facturen: mee_ids, bijlagen: bijlagen.length, bytes, later: stukken.length - mee_ids.length, nogmaals: !!o.nogmaals }, wanneer });
    return { lijst: l.id, aan, onderwerp, bericht, thread_id, bijlagen, facturen: mee_ids, later: stukken.length - mee_ids.length, account: l.account };
  });
}
// Voor server.js: de uitkomst van het mailluik → het spoor + de stand. u = { ok, concept_id, los } of { ok: false, reden, onzeker, al_in_gmail }
function bonjachtConceptUitkomst(fdb, r, lijstId, u, nu) {
  const l = typeof lijstId === 'string' ? fdb.db.prepare('SELECT id, entiteit FROM bonjacht_lijst WHERE id = ?').get(lijstId) : null;
  if (!l) weiger(404, 'lijst niet gevonden');
  return D.transactie(fdb, function () {
    D.audit(fdb, { wie: r.wie, wat: u.ok ? 'bonjacht_concept_klaar' : 'bonjacht_concept_mislukt', object_soort: 'bonjacht_concept', object_id: l.id, entiteit: l.entiteit,
      na: u.ok ? Object.assign({ concept_id: kort(u.concept_id, 60) }, u.los ? { los: true } : {})
        : Object.assign({ reden: kort(u.reden || 'het mailluik nam het concept niet aan', 160) }, u.onzeker ? { onzeker: true } : {}, u.al_in_gmail ? { al_in_gmail: true } : {}), wanneer: nuIso(nu) });
    return { concept: bjConceptKort(fdb, l.id, nu) };
  });
}
function leveranciers(fdb, r) {
  const lijst = leverancierLijst(fdb).filter((l) => magLeverancier(r, l));
  return { leveranciers: lijst.sort((a, b) => a.naam.localeCompare(b.naam, 'nl')).slice(0, 2000).map((l) => ({ id: l.id, naam: l.naam, kvk: l.kvk,
    standaard_entiteit: l.standaard_entiteit, standaard_betaalwijze: l.standaard_betaalwijze, ibans: l.ibans, mediaan: l.mediaan, alleen_portaal: !!l.alleen_portaal,
    incasso_tolerantie_pct: l.incasso_tolerantie_pct, verzendwijze: l.verzendwijze || 'concept', portaal_url: l.portaal_url || null })) };
}
function instellingen(fdb, r) {
  eisEigenaar(r);
  const ge = {};
  for (const x of fdb.db.prepare('SELECT gebruiker, entiteit FROM gebruiker_entiteit').all()) (ge[x.gebruiker] = ge[x.gebruiker] || []).push(x.entiteit);
  return {
    entiteiten: entiteitenRijen(fdb).map((e) => Object.assign(e, { bestemming: bestemming(e) })),
    rekeningen: fdb.db.prepare('SELECT * FROM rekening ORDER BY entiteit, iban').all(),
    gebruikers: fdb.db.prepare('SELECT id, email, naam, ingang, rol, mag_bevestigen, actief FROM gebruiker ORDER BY rol, email').all().map((g) => Object.assign(g, { entiteiten: ge[g.id] || [] })),
    uitzonderingen: fdb.db.prepare('SELECT * FROM uitzondering ORDER BY categorie, aangemaakt_op').all(),
    verzendmodus: D.metaLees(fdb, 'verzendmodus'), versturen_vrijgegeven: D.metaLees(fdb, 'versturen_vrijgegeven') === '1',
    verstuur_instelling: verstuurInstelling(fdb), drempel_centen: kernCtx(fdb, Date.now()).drempelCenten || 250000,
  };
}

// ───────────────────────────── Bevestigen, terugdraaien, nagebeld, wijzigen ─────────────────────────────

/*
 * Bevestigen in één BEGIN IMMEDIATE (bouwplan § 4.4): factuur bijwerken (entiteit, betaalwijze, status, betaalspoor, wie/wanneer),
 * leveranciersstandaard bijwerken bij een wijziging (kern leerUitBevestiging), opdracht met verstuur_na + vingerafdruk (kern maakOpdracht,
 * met de verse IBAN-poort) — Privé → privé-archief zonder opdracht. versie (optioneel) = de versie die de App toonde: is de factuur intussen
 * veranderd, dan 409 en niets gebeurt.
 */
function bevestig(fdb, r, d, nu, o) {
  const id = vraagId(d, 'id');
  if (r.mag_bevestigen === false) weiger(403, 'bevestigen staat voor jou uit; vraag het David');   // wv856: gebruiker.mag_bevestigen
  // wv3914 (nr 195 = 2C95): "Bevestig en verstuur" — deze ene factuur gaat na de bedenktijd zelf naar de boekhouding, ook als de leverancier op
  // concept staat. Alleen David in zijn eigen app, met een verse vingerafdruk, alleen met de schakelaar versturen_per_factuur aan (registerrij
  // inkoop-direct-knop) en alleen zonder twijfel (dezelfde poort als direct per leverancier, hieronder in dezelfde transactie).
  if (d.verstuur !== undefined && typeof d.verstuur !== 'boolean') weiger(400, 'verstuur is ja of nee');
  const verstuur = d.verstuur === true;
  if (verstuur) {
    if (o && o.zeker) weiger(400, 'de groep verstuurt niet zelf');
    if (!isEig(r) || r.ingang !== 'app') weiger(403, '"Bevestig en verstuur" kiest David in zijn eigen app');
    if (!knopVerstuurAan(fdb)) weiger(409, '"Bevestig en verstuur" staat nog uit; kies Bevestigen', { code: 'knop_uit' });
    if (!o || typeof o.versOk !== 'function' || !o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  }
  return D.transactie(fdb, function () {
    let f = factuurOf404(fdb, r, id);
    if (d.versie !== undefined && d.versie !== f.versie) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw', { versie: f.versie });
    if (f.status !== 'te_beoordelen') weiger(409, 'status is ' + f.status);
    // wv2661: in de groep "Bevestig N zonder twijfel" de poort opnieuw, in dezelfde transactie, op de rij in de database (niet op de app);
    // entiteit en betaalwijze zijn dan die van de factuur zelf (de groep kiest niets anders)
    if (o && o.zeker) {
      if (d.entiteit !== undefined || d.betaalwijze !== undefined) weiger(400, 'de groep kiest geen andere entiteit of betaalwijze');
      const z = zekerReden(fdb, f, kernCtx(fdb, nu));
      if (z) weiger(409, 'niet zonder twijfel: ' + z, { code: 'twijfel' });
    }
    const entiteit = d.entiteit === undefined ? f.entiteit : d.entiteit;
    const betaalwijze = d.betaalwijze === undefined ? f.betaalwijze : d.betaalwijze;
    const e = entiteit ? fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(String(entiteit)) : null;
    if (!e) weiger(400, 'kies een entiteit');
    if (!magEntiteit(r, e.sleutel)) weiger(403, 'deze entiteit mag je niet kiezen');
    if (e.actief !== 1) weiger(409, 'entiteit staat niet actief');
    if (!['zelf', 'incasso', 'betaald'].includes(betaalwijze)) weiger(400, 'kies een betaalwijze');
    if (verstuur && e.sleutel === 'prive') weiger(400, 'Privé gaat nooit naar de boekhouding');
    // wv3914 (b): het bewijs voor "al betaald" (kaart- of PayPal-regel) vóór de wijziging, voor het besluitspoor
    const alBetaald = betaalwijze === 'betaald' && isEig(r) ? alBetaaldBewijs(fdb, f) : null;
    // wv3372 (ontwerp § 1): bij betaalwijze onbekend de keuze "Laat Cynthia kiezen" = zelf + LET OP "is misschien via incasso"; de leverancier
    // leert dan géén standaard betaalwijze (anders verdwijnt de twijfel bij de volgende factuur). Alleen David, alleen met de schakelaar aan.
    const cynthiaKiest = d.cynthia_kiest === true;
    if (d.cynthia_kiest !== undefined && typeof d.cynthia_kiest !== 'boolean') weiger(400, 'cynthia_kiest is ja of nee');
    if (cynthiaKiest) {
      if (o && o.zeker) weiger(400, 'de groep kiest niet "Laat Cynthia kiezen"');
      if (!isEig(r) || r.ingang !== 'app') weiger(403, '"Laat Cynthia kiezen" kiest David in zijn eigen app');
      if (!o || o.nogBetalen !== 'auto') weiger(409, 'naar Cynthia (nogbetalen@) staat nog uit; kies zelf een betaalwijze');
      if (betaalwijze !== 'zelf') weiger(400, '"Laat Cynthia kiezen" gaat altijd als zelf betalen');
      if (['zelf', 'incasso', 'betaald'].includes(f.betaalwijze)) weiger(409, '"Laat Cynthia kiezen" kan alleen als de betaalwijze onbekend is');
    }
    const ctx = kernCtx(fdb, nu);
    const poort = poortVoor(fdb, f, ctx);
    const nieuw = Object.assign({}, f, { entiteit: e.sleutel, betaalwijze });
    const va = K.valideer(nieuw, ctx, { leverancier: poort.leverancier });
    const ip = K.ibanPoort(nieuw, poort.leverancier, ctx);
    Object.assign(nieuw, { controles: va.controles, intern: !!va.intern, iban_nieuw: ip.iban_nieuw, ibans_onbekend: ip.onbekend });
    const ov = K.statusOvergang('te_beoordelen', 'bevestigen', Object.assign({}, nieuw, { poort }));
    if (!ov.ok) weiger(409, 'bevestigen kan niet: ' + ov.reden, { redenen: K.magBevestigen(nieuw, poort).redenen });
    if (ov.naar === 'in_wachtrij' && !Number.isSafeInteger(nieuw.incl)) weiger(409, 'vul eerst het totaalbedrag in');
    const xb = ov.naar === 'in_wachtrij' ? exactBezwaar(fdb, f, e.sleutel) : null;   // wv2969
    if (xb) weiger(409, 'niet naar Exact: ' + xb, { code: 'exact', redenen: ['niet naar Exact: ' + xb] });
    const wanneer = nuIso(nu);
    // wv2590: een factuur zonder gekoppelde leverancier krijgt er bij Bevestigen een op naam (zoals Velden verbeteren), zodat het leren hieronder
    // iets heeft om te onthouden; alleen de eigenaar (leverancierOpNaam). Pas NA de controles hierboven: die rekenden zonder leverancier, dus
    // koppelen versoepelt niets (geen IBAN uit de bankhistorie zonder de feitkaart van wv1323, geen keuze direct; toets wv1323).
    const koppel = !f.leverancier_id && isEig(r) && K.normNaam(f.leverancier_naam || '') ? leverancierBijBevestigen(fdb, f, r, wanneer) : null;
    if (koppel) f = Object.assign({}, f, { leverancier_id: koppel.id, leverancier_naam: koppel.naam });
    // een eerder "ingevoerd in bank" of "betaald gezien" blijft staan na terugdraaien en opnieuw bevestigen (facturen-db terugdraaien)
    let spoor = K.betaalspoorBegin(betaalwijze, nieuw);   // creditnota → betaald_vooraf (niets te betalen; wv855)
    if (f.betaalspoor === 'betaald_gezien' || (f.betaalspoor === 'ingevoerd' && betaalwijze === 'zelf' && !K.isCreditnota(nieuw))) spoor = f.betaalspoor;
    const u = fdb.db.prepare('UPDATE factuur SET entiteit = ?, betaalwijze = ?, status = ?, betaalspoor = ?, bevestigd_door = ?, bevestigd_op = ?, controles = ?, intern = ?, ' +
      'iban_nieuw = ?, ibans_onbekend = ?, leverancier = ?, leverancier_naam = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = ? AND versie = ?')
      .run(e.sleutel, betaalwijze, ov.naar, spoor, r.wie, wanneer, JSON.stringify(va.controles), va.intern ? 1 : 0, ip.iban_nieuw ? 1 : 0, JSON.stringify(ip.onbekend),
        f.leverancier_id || null, kort(f.leverancier_naam, 200) || null, wanneer, f.id, 'te_beoordelen', f.versie);
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw');
    // leren: wijzigt een mens de entiteit of betaalwijze, dan wordt dat de standaard van de leverancier
    // leren alleen als de bevestiger de leverancier mag beheren (een praktijkmanager nooit voor een Privé-leverancier; diffreview wv833 #2)
    const leerLev = koppel ? leverancierKern(fdb, koppel.id) : poort.leverancier;   // wv2590
    const leer = K.leerUitBevestiging({ entiteit: f.entiteit, betaalwijze: f.betaalwijze }, { entiteit: e.sleutel, betaalwijze }, magLeverancier(r, leerLev) ? leerLev : null);
    // wv2590: een interne factuur (eigen entiteit als leverancier, bijv. de Holding) factureert aan meer entiteiten: geen vaste entiteit onthouden
    if (koppel && va.intern) { leer.wijzigingen = leer.wijzigingen.filter((w) => w.veld !== 'standaard_entiteit'); leer.besluiten = leer.besluiten.filter((b) => b.veld !== 'standaard_entiteit'); }
    // wv3372: "Laat Cynthia kiezen" leert geen betaalwijze (de entiteit wel)
    if (cynthiaKiest) {
      leer.wijzigingen = leer.wijzigingen.filter((w) => w.veld !== 'standaard_betaalwijze'); leer.besluiten = leer.besluiten.filter((b) => b.veld !== 'standaard_betaalwijze');
      if (!leer.wijzigingen.some((w) => w.reden === 'aangepast bij bevestigen')) leer.melding = null;
    }
    for (const w of leer.wijzigingen) {
      fdb.db.prepare('UPDATE leverancier SET ' + (w.veld === 'standaard_entiteit' ? 'standaard_entiteit' : 'standaard_betaalwijze') + ' = ?, bijgewerkt_op = ? WHERE id = ?').run(w.naar, wanneer, leerLev.id);
      D.audit(fdb, { wie: r.wie, wat: 'leverancier_geleerd', object_soort: 'leverancier', object_id: leerLev.id, entiteit: e.sleutel, voor: { [w.veld]: w.van }, na: { [w.veld]: w.naar }, wanneer });
    }
    for (const b of leer.besluiten) besluitRij(fdb, f.id, b, r.wie, wanneer);
    let opdracht = null;
    if (ov.naar === 'in_wachtrij') {
      const bijlagen = bijlagenVan(fdb, f);
      const op = K.maakOpdracht(Object.assign({}, nieuw, { status: 'te_beoordelen' }), e, { id: D.nieuwId(), bijlagen, verstuur_na: K.verstuurNa(nu, verstuurInstelling(fdb)), poort });
      // wv2480 (review MOET 3+5): de keuze concept/direct van de leverancier + haar versie, vast op de opdracht (zonder leverancier: NULL = concept)
      // wv2590: een leverancier die pas bij dit Bevestigen gekoppeld werd, verstuurt deze keer als concept (de keuze direct geldt vanaf het volgende stuk)
      const lv = f.leverancier_id && !koppel ? fdb.db.prepare('SELECT verzendwijze, verzendwijze_versie FROM leverancier WHERE id = ?').get(f.leverancier_id) : null;
      D.voegToe(fdb, 'opdracht', { id: op.id, soort: op.soort, factuur: f.id, entiteit: op.entiteit, doeladres: op.doeladres, bijlagen: op.bijlagen, vingerafdruk: op.vingerafdruk,
        verstuur_na: op.verstuur_na, idempotentiesleutel: op.idempotentiesleutel, status: 'wacht', poging: 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer, bijgewerkt_op: wanneer,
        verzendwijze_bij_bevestigen: lv ? lv.verzendwijze : null, verzendwijze_versie: lv ? lv.verzendwijze_versie : null, direct_knop: verstuur ? 1 : null });
      opdracht = { id: op.id, verstuur_na: op.verstuur_na, verzendwijze: verstuur ? 'direct' : lv ? lv.verzendwijze : null, direct_knop: verstuur || undefined };
      // wv3914: dezelfde poort als op het verzendmoment (directBesluit op de verse rijen); twijfel = niets bevestigd, David kiest dan Bevestigen
      if (verstuur) {
        let k = D.directBesluit(fdb, fdb.db.prepare('SELECT * FROM opdracht WHERE id = ?').get(op.id), { voorbeeld: true });
        if (k.direct && D.directVandaag(fdb, nu) >= D.DIRECT_PER_DAG) k = { direct: false, reden: 'dagplafond van ' + D.DIRECT_PER_DAG + ' directe verzendingen bereikt' };
        if (!k.direct) weiger(409, 'niet zelf te versturen: ' + k.reden + '. Kies Bevestigen; dan wordt het een concept in Gmail', { code: 'direct', redenen: [k.reden] });
      }
    } else if (verstuur) weiger(409, 'deze factuur gaat niet naar de boekhouding');
    // wv3369: zelf te betalen → in dezelfde transactie een betaalverzoek naar Cynthia (nogbetalen@), op het tijdstip van de opdracht
    // wv3372: "Laat Cynthia kiezen" legt de twijfel vast in een besluit (nbFeiten leest hem als LET OP "is misschien via incasso"), vóór de rij
    if (cynthiaKiest) besluitRij(fdb, f.id, K.besluit('betaalwijze', 'betaalwijze', 'zelf', 'mens', 'Laat Cynthia kiezen: is misschien via incasso'), r.wie, wanneer);
    if (alBetaald) besluitRij(fdb, f.id, K.besluit('betaalwijze', 'betaalwijze', 'betaald', 'mens', kort('al betaald, bewijs: ' + alBetaald.regel + (alBetaald.gekoppeld ? '' : ' (nog niet gekoppeld)'), 300)), r.wie, wanneer);
    // wv3973 (besluit 2C57): een bon uit de bonjacht koppelt bij Bevestigen (al betaald, zelfde entiteit) aan de bankregel van de lijst; Davids
    // klik is de bevestiging. Lukt de koppeling niet (andere entiteit, bijschrijving), dan blijft de factuur gewoon bevestigd (koppelIntern weigert vóór hij schrijft).
    if (alBetaald && alBetaald.bron === 'bank' && alBetaald.transactie && betaalwijze === 'betaald' && alBetaald.entiteit === e.sleutel) {
      try { const k = koppelIntern(fdb, r, alBetaald.transactie, f.id, true, nu); if (k && k.betaalspoor) spoor = k.betaalspoor; }
      catch (x) { if (!(x instanceof RouteFout)) throw x; }
    }
    const nogbetalen = opdracht && spoor === 'te_betalen' && o && o.nogBetalen === 'auto' ? nbReserveer(fdb, r, f.id, 'bevestigen', opdracht.verstuur_na, nu, wanneer) : null;
    if (cynthiaKiest && (!nogbetalen || nogbetalen.niet)) weiger(409, '"Laat Cynthia kiezen" kan hier niet' + (nogbetalen && nogbetalen.niet ? ': ' + nogbetalen.niet : spoor !== 'te_betalen' ? ': staat al ' + spoor : '') + '; kies zelf een betaalwijze');
    besluitRij(fdb, f.id, K.besluit('bevestigen', 'status', ov.naar, 'mens', (f.entiteit !== e.sleutel ? 'entiteit ' + (f.entiteit || '—') + ' → ' + e.sleutel + '; ' : '') +
      (f.betaalwijze !== betaalwijze ? 'betaalwijze ' + f.betaalwijze + ' → ' + betaalwijze : 'voorstel overgenomen') + (verstuur ? '; Bevestig en verstuur' : '')), r.wie, wanneer);
    D.audit(fdb, { wie: r.wie, wat: 'bevestigen', object_soort: 'factuur', object_id: f.id, entiteit: e.sleutel,
      voor: { status: f.status, entiteit: f.entiteit, betaalwijze: f.betaalwijze }, na: { status: ov.naar, entiteit: e.sleutel, betaalwijze, betaalspoor: spoor, opdracht: opdracht && opdracht.id, direct_knop: verstuur || undefined }, wanneer });
    if (verstuur) o.versVerbruik();
    const zussen = koppel ? zussenKoppelen(fdb, f, koppel, r.wie, wanneer) : 0;
    const kmelding = !koppel ? null : (koppel.nieuw ? 'Nieuwe leverancier ' + koppel.naam + ' onthouden: volgende facturen krijgen deze entiteit' + (cynthiaKiest ? '' : ' en betaalwijze') +
      (koppel.ibans ? ' en het nagebelde rekeningnummer' : '') + '.' : 'Gekoppeld aan leverancier ' + koppel.naam + '.') +
      (zussen ? ' Ook ' + zussen + (zussen === 1 ? ' andere open factuur' : ' andere open facturen') + ' van ' + koppel.naam + ' gekoppeld.' : '');
    return { status: ov.naar, betaalspoor: spoor, opdracht, nogbetalen: nogbetalen || undefined, melding: [leer.melding, kmelding].filter(Boolean).join(' ') || null, leverancier: koppel ? { id: koppel.id, naam: koppel.naam, nieuw: koppel.nieuw } : undefined };
  });
}
/*
 * wv2661 (David 7-11-2026 16:04, Ja op "Facturen op de pc — werktafel met tabel en groepsknoppen?"): mag deze factuur mee met "Bevestig N
 * zonder twijfel"? Dezelfde poort als direct verzenden (D.factuurTwijfel: geen nieuw of nagebeld IBAN, niet dubbel, geen patiëntkenmerk en niets
 * alleen-eigenaar, geen open signaal, geen twijfelcontrole, elk stuk volledig leesbaar, vastgelegd 'geen kenmerk' door de patiëntregel, geen veld
 * dat alleen Claude las, Intake alleen met 'niet mogelijk medisch', nooit eerder klaargezet), plus wat de groep zelf eist: een gekoppelde
 * leverancier, entiteit (geen Privé, actief, met boekhoudadres) en betaalwijze bekend, euro, geen creditnota, een totaal, en de verse IBAN-poort,
 * controles (ook de drempel: boven € 2.500 alleen bij een gebruikelijk bedrag) en blokkades zoals Bevestigen ze zo meteen rekent. f = factuurVoorKern. → null (zeker) of de reden; altijd op de rij in de database.
 */
function zekerReden(fdb, f, ctx) {
  const rij = fdb.db.prepare('SELECT * FROM factuur WHERE id = ?').get(f.id);
  if (!rij) return 'factuur ontbreekt';
  if (rij.status !== 'te_beoordelen') return 'status is ' + rij.status;
  if (!rij.leverancier || !f.leverancier_id) return 'leverancier nog niet bekend';
  if (!rij.entiteit) return 'geen entiteit';
  if (rij.entiteit === 'prive') return 'Privé beoordeel je los';
  const e = fdb.db.prepare('SELECT actief, boekhoud_doel FROM entiteit WHERE sleutel = ?').get(rij.entiteit);
  if (!e || e.actief !== 1) return 'entiteit staat niet actief';
  if (!e.boekhoud_doel) return 'entiteit heeft geen boekhoudadres';
  if (!['zelf', 'incasso', 'betaald'].includes(rij.betaalwijze)) return 'betaalwijze onbekend';
  if (rij.valuta !== 'EUR') return 'andere valuta dan euro';
  if (K.isCreditnota(rij)) return 'creditnota beoordeel je los';
  if (!Number.isSafeInteger(rij.incl) || rij.incl <= 0) return 'geen totaalbedrag';
  const xb = exactBezwaar(fdb, rij, rij.entiteit);   // wv2969
  if (xb) return 'niet naar Exact: ' + xb;
  const tw = D.factuurTwijfel(fdb, rij, null);
  if (tw) return tw;
  const poort = poortVoor(fdb, f, ctx);
  const va = K.valideer(f, ctx, { leverancier: poort.leverancier });
  const ip = K.ibanPoort(f, poort.leverancier, ctx);
  if (ip.iban_nieuw || (ip.onbekend || []).length) return 'nieuw IBAN: eerst nabellen';
  const twijfel = (va.controles || []).find((c) => !c || typeof c !== 'object' || (c.ok === false && (c.ernst === 'fout' || D.DIRECT_TWIJFEL.includes(c.naam))));
  if (twijfel) return 'controle ' + String((twijfel && twijfel.naam) || '?').slice(0, 30) + ' twijfelt';
  const mb = K.magBevestigen(Object.assign({}, f, { controles: va.controles, intern: !!va.intern, iban_nieuw: ip.iban_nieuw, ibans_onbekend: ip.onbekend }), poort);
  if (!mb.ok) return mb.redenen[0] || 'bevestigen kan niet';
  return null;
}
function zekerVeld(fdb, r, f, ctx) {
  if (!isEig(r)) return undefined;
  try { const kern = D.factuurVoorKern(fdb, f.id); const z = kern ? zekerReden(fdb, kern, ctx) : 'factuur ontbreekt'; return { ok: !z, reden: z || null }; }
  catch (e) { return { ok: false, reden: 'niet te toetsen' }; }
}
/*
 * wv2661: "Bevestig N zonder twijfel" — hooguit 25 facturen, één verse vingerafdruk voor de groep (alleen Davids eigen app). Per factuur de
 * gewone bevestig-route (eigen transactie: wachttijd, opdracht, betaallijst, terugdraaien per factuur blijft) met de poort opnieuw op de pod;
 * wat niet zeker is gaat niet mee, ook niet als de app hem meestuurt. versie = wat de app toonde (intussen gewijzigd = niet mee).
 */
const GROEP_MAX = 25;
function groepLijst(d, sleutel, leesEen) {
  const lijst = d && Array.isArray(d[sleutel]) ? d[sleutel] : null;
  if (!lijst || !lijst.length) weiger(400, sleutel + ' ontbreken');
  if (lijst.length > GROEP_MAX) weiger(400, 'hooguit ' + GROEP_MAX + ' per keer');
  const uit = lijst.map(leesEen);
  if (new Set(uit.map((x) => String(x.id))).size !== uit.length) weiger(400, 'er staat er een dubbel in');
  return uit;
}
function bevestigGroep(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'een groep bevestigt David in zijn eigen app');
  const rijen = groepLijst(d, 'facturen', (x) => {
    const id = vraagId(x, 'id');
    if (!Number.isSafeInteger(x.versie)) weiger(400, 'versie ontbreekt');
    return { id, versie: x.versie };
  });
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  const bevestigd = [], geweigerd = [];
  for (const x of rijen) {
    try {
      const u = bevestig(fdb, r, { id: x.id, versie: x.versie }, nu, { zeker: true, nogBetalen: o && o.nogBetalen });
      bevestigd.push({ id: x.id, status: u.status, betaalspoor: u.betaalspoor, verstuur_na: u.opdracht ? u.opdracht.verstuur_na : null });
    } catch (e) {
      geweigerd.push({ id: x.id, reden: e instanceof RouteFout ? kort(e.fout, 200) : 'onverwachte fout' });
    }
  }
  D.audit(fdb, { wie: r.wie, wat: 'bevestigen_groep', object_soort: 'factuur', object_id: 'groep', na: { bevestigd: bevestigd.map((x) => x.id), geweigerd: geweigerd.map((x) => x.id) }, wanneer: nuIso(nu) });
  return { bevestigd, geweigerd };
}
/*
 * wv2590 (12 van de 35 bevestigde facturen hadden geen leverancier, gemeten 6-11-2026): bij Bevestigen zonder gekoppelde leverancier de
 * bestaande leverancier met dezelfde genormaliseerde naam, anders een nieuwe (leverancierOpNaam, zoals Velden verbeteren). De koerier koppelt
 * op precies die naam (herkenLeverancier via 'naam'), dus dit is niet ruimer dan wat een volgende factuur toch al kreeg. Was het IBAN van deze
 * factuur nagebeld en is de leverancier NIEUW, dan wordt het bekend bij die leverancier (regel van wv1917); nooit bij een bestaande. bevestig
 * roept dit pas aan nadat de IBAN-poort en de statusovergang ZONDER leverancier zijn gerekend: dit Bevestigen wordt er niet ruimer door.
 */
function leverancierBijBevestigen(fdb, f, r, wanneer) {
  const lev = leverancierOpNaam(fdb, f.leverancier_naam, r, wanneer);
  let ibans = 0;
  if (lev.nieuw && f.nagebeld_op && f.nagebeld_door) {
    for (const iban of (Array.isArray(f.nagebeld_ibans) ? f.nagebeld_ibans : json(f.nagebeld_ibans, []) || [])) {
      if (fdb.db.prepare('INSERT INTO leverancier_iban (leverancier, iban, toegevoegd_door, toegevoegd_op) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .run(lev.id, iban, f.nagebeld_door, f.nagebeld_op).changes) ibans++;
    }
    if (ibans) D.audit(fdb, { wie: r.wie, wat: 'nagebeld_meegenomen', object_soort: 'leverancier', object_id: lev.id, entiteit: f.entiteit,
      na: { factuur: f.id, aantal: ibans, nagebeld_door: f.nagebeld_door }, wanneer });
  }
  besluitRij(fdb, f.id, K.besluit('leverancier', 'leverancier', lev.id, 'mens', (lev.nieuw ? 'nieuwe leverancier' : 'bestaande leverancier') + ' op naam bij bevestigen'), r.wie, wanneer);
  D.audit(fdb, { wie: r.wie, wat: 'leverancier_gekoppeld', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, na: { leverancier: lev.id, nieuw: lev.nieuw }, wanneer });
  return Object.assign({}, lev, { ibans });
}
// wv2590: andere open facturen (te_beoordelen, zonder leverancier) met dezelfde genormaliseerde naam krijgen dezelfde leverancier; de koerier-ronde
// (ibanHerbereken) laat daarna een nagebeld rekeningnummer vervallen als "eerst nabellen". Versie in de WHERE (een gelijktijdige wijziging wint).
function zussenKoppelen(fdb, f, lev, wie, wanneer) {
  const norm = K.normNaam(lev.naam);
  const up = fdb.db.prepare("UPDATE factuur SET leverancier = ?, leverancier_naam = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ? AND status = 'te_beoordelen' AND leverancier IS NULL");
  let n = 0;
  for (const z of fdb.db.prepare("SELECT id, leverancier_naam, versie, entiteit FROM factuur WHERE status = 'te_beoordelen' AND leverancier IS NULL AND id <> ? AND leverancier_naam IS NOT NULL LIMIT 500").all(f.id)) {
    if (K.normNaam(z.leverancier_naam) !== norm) continue;
    if (!up.run(lev.id, kort(lev.naam, 200), wanneer, z.id, z.versie).changes) continue;
    besluitRij(fdb, z.id, K.besluit('leverancier', 'leverancier', lev.id, 'regel', 'zelfde naam als een bevestigde factuur'), wie, wanneer);
    D.audit(fdb, { wie, wat: 'leverancier_gekoppeld', object_soort: 'factuur', object_id: z.id, entiteit: z.entiteit, na: { leverancier: lev.id, via: f.id }, wanneer });
    n++;
  }
  return n;
}
/*
 * wv2969 (David 12-11-2026, eisen van de Exact-Scanservice): mag deze factuur naar een entiteit met route exact? null = ja (of geen route exact),
 * anders de reden in gewone taal. Vooraf bij Bevestigen en Opnieuw proberen (en zichtbaar in het detail), zodat David het ziet vóór er een
 * opdracht is: alleen een UBL-bestand zonder PDF, een stuk boven 15 MB, of een stuk dat de lezer als herinnering, aanmaning of offerte
 * herkende (besluit soort_stuk, facturen-kern stapSoortStuk). Het paginatal (≤ 150) en de bestandsnaam regelt de koerier bij verzenden.
 */
const EXACT_BYTES = 15 * 1024 * 1024;
function exactBezwaar(fdb, f, entiteit) {
  const e = fdb.db.prepare('SELECT boekhoud_route FROM entiteit WHERE sleutel = ?').get(String(entiteit || ''));
  if (!e || e.boekhoud_route !== 'exact') return null;
  const d = fdb.db.prepare('SELECT d.soort, d.mime, d.bytes FROM factuur f JOIN document d ON d.id = f.document WHERE f.id = ?').get(f.id);
  if (!d) return 'het stuk ontbreekt';
  if (d.soort === 'ubl' || /xml/i.test(String(d.mime || ''))) return 'alleen een UBL-bestand (XML), geen PDF: Exact neemt alleen een PDF aan. Vraag de leverancier om de factuur als PDF';
  if (Number(d.bytes) > EXACT_BYTES) return 'te groot voor Exact (' + (Math.round(Number(d.bytes) / 104857.6) / 10).toLocaleString('nl-NL') + ' MB, Exact neemt tot 15 MB): verklein of splits de PDF, of boek hem zelf in';
  const h = fdb.db.prepare("SELECT waarde FROM besluit WHERE factuur = ? AND stap = 'soort_stuk' ORDER BY id DESC LIMIT 1").get(f.id);
  if (h && ['herinnering', 'aanmaning', 'offerte'].includes(h.waarde)) return 'lijkt een ' + (h.waarde === 'herinnering' ? 'betalingsherinnering' : h.waarde) +
    ': Exact keurt die af. Staat de factuur zelf er al in, kies dan Geen factuur; anders vraag je de leverancier om de factuur';
  return null;
}
// detail en lijst: de Exact-reden erbij, zodat de knop Bevestigen zegt waarom het niet kan
function metExact(fdb, f, mb) {
  const x = f && f.status === 'te_beoordelen' && f.entiteit ? exactBezwaar(fdb, f, f.entiteit) : null;
  return x ? { ok: false, redenen: mb.redenen.concat(['niet naar Exact: ' + x]) } : mb;
}
function bijlagenVan(fdb, f) {
  const docs = [f.document_id, f.ubl_document_id].filter(Boolean).map((id) => fdb.db.prepare('SELECT naam, mime, sha256 FROM document WHERE id = ?').get(id));
  return docs.map((x) => ({ naam: x.naam || 'factuur', mime: x.mime || null, sha256: x.sha256 }));
}
function terugdraaien(fdb, r, d, nu) {
  const id = vraagId(d, 'id');
  const f = factuurOf404(fdb, r, id);
  if (f.status === 'prive_archief') eisEigenaar(r);
  if (['wordt_verstuurd', 'concept_klaar', 'verstuurd', 'concept_verwijderd'].includes(f.status)) weiger(409, 'de koerier heeft de opdracht al opgehaald; terugdraaien kan niet meer', { code: 'al_opgehaald' });
  const u = D.terugdraaien(fdb, id, { wie: r.wie, wanneer: nuIso(nu) });
  if (!u.ok) weiger(409, u.fout === 'al_opgehaald' ? u.reden : 'terugdraaien kan niet: ' + (u.reden || u.fout), { code: u.fout });
  return { status: 'te_beoordelen', opdracht: u.opdracht };
}
// Nagebeld: verse vingerafdruk (bouwplan § 3), één vingerafdruk = één handeling; het IBAN gaat naar leverancier_iban (kern nagebeld).
function nagebeld(fdb, r, d, nu, o) {
  const id = vraagId(d, 'id');
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    if (f.status !== 'te_beoordelen') weiger(409, 'status is ' + f.status);
    const ctx = kernCtx(fdb, nu);
    const poort = poortVoor(fdb, f, ctx);
    const ip = K.ibanPoort(f, poort.leverancier, ctx);
    if (!ip.iban_nieuw) weiger(409, 'deze factuur heeft geen nieuw IBAN');
    // wv856: de fraudepoort vraagt een verse vingerafdruk; de smalle ingang heeft die niet, dus nabellen bevestigt David in zijn app
    if (r.ingang === 'fac') weiger(403, 'een nieuw rekeningnummer zet David na het nabellen vrij, in zijn eigen app', { alleen_david: true });
    if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
    o.versVerbruik();
    const wanneer = nuIso(nu);
    const n = K.nagebeld(Object.assign({}, f, { iban_nieuw: true, ibans_onbekend: ip.onbekend }), r.wie, wanneer);
    const u = fdb.db.prepare('UPDATE factuur SET iban_nieuw = 1, ibans_onbekend = ?, nagebeld_door = ?, nagebeld_op = ?, nagebeld_ibans = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ?')
      .run(JSON.stringify(ip.onbekend), n.factuur.nagebeld_door, n.factuur.nagebeld_op, JSON.stringify(n.factuur.nagebeld_ibans), wanneer, f.id, f.versie);
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw');
    let bekend = 0;
    // bekend maken bij de leverancier alleen als de beller die leverancier mag beheren (natoets wv833: praktijkmanager en Privé-leverancier)
    if (poort.leverancier && magLeverancier(r, poort.leverancier)) for (const li of n.leverancier_iban) {
      bekend += fdb.db.prepare('INSERT INTO leverancier_iban (leverancier, iban, toegevoegd_door, toegevoegd_op) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .run(poort.leverancier.id, li.iban, li.toegevoegd_door, li.toegevoegd_op).changes;
    }
    besluitRij(fdb, f.id, n.besluit, r.wie, wanneer);
    D.audit(fdb, { wie: r.wie, wat: 'nagebeld', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit,
      na: { ibans: n.factuur.nagebeld_ibans.map(eind4), leverancier: poort.leverancier ? poort.leverancier.id : null, bekend_gemaakt: bekend }, wanneer });
    const na = D.factuurVoorKern(fdb, f.id);
    return { nagebeld: true, leverancier_bekend: bekend, bevestigen: K.magBevestigen(na, poortVoor(fdb, na, ctx)) };
  });
}
// Velden wijzigen in Beoordelen (alleen te_beoordelen). Na elke wijziging opnieuw valideren en de IBAN-poort opnieuw uitrekenen (kern).
const WIJZIG = {
  entiteit: (v, fdb, r) => { if (v === null) return null; const e = fdb.db.prepare('SELECT sleutel FROM entiteit WHERE sleutel = ?').get(String(v)); if (!e) weiger(400, 'onbekende entiteit'); if (!magEntiteit(r, e.sleutel)) weiger(403, 'deze entiteit mag je niet kiezen'); return e.sleutel; },
  betaalwijze: (v) => { if (!['zelf', 'incasso', 'betaald', 'onbekend'].includes(v)) weiger(400, 'onbekende betaalwijze'); return v; },
  iban: (v) => { if (v === null || v === '') return null; const i = K.ibanNorm(v); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i)) weiger(400, 'IBAN heeft niet de goede vorm'); return i; },
  nummer: (v) => (v === null || v === '' ? null : kort(String(v).trim(), 100)),
  kenmerk: (v) => (v === null || v === '' ? null : kort(String(v).trim(), 100)),
  factuurdatum: (v) => { if (v === null) return null; if (!K.isIsoDatum(v)) weiger(400, 'datum als JJJJ-MM-DD'); return v; },
  vervaldatum: (v) => { if (v === null) return null; if (!K.isIsoDatum(v)) weiger(400, 'datum als JJJJ-MM-DD'); return v; },
  excl: (v) => { if (v === null) return null; if (int(v) === null) weiger(400, 'bedrag in centen (geheel getal)'); return v; },
  btw: (v) => { if (v === null) return null; if (int(v) === null) weiger(400, 'bedrag in centen (geheel getal)'); return v; },
  incl: (v) => { if (v === null) return null; if (int(v) === null) weiger(400, 'bedrag in centen (geheel getal)'); return v; },
  soort: (v) => { if (!['factuur', 'creditnota'].includes(v)) weiger(400, 'soort is factuur of creditnota'); return v; },
  leverancier: (v, fdb, r) => {
    if (v === null) return null;
    const l = ID_RE.test(String(v)) ? fdb.db.prepare('SELECT id, standaard_entiteit FROM leverancier WHERE id = ?').get(v) : null;
    if (!l || !magLeverancier(r, l)) weiger(400, 'onbekende leverancier');
    return v;
  },
};
function wijzig(fdb, r, d, nu) {
  const id = vraagId(d, 'id');
  const velden = d.velden;
  if (!velden || typeof velden !== 'object' || Array.isArray(velden) || !Object.keys(velden).length) weiger(400, 'velden ontbreken');
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    if (d.versie !== undefined && d.versie !== f.versie) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw', { versie: f.versie });
    if (f.status !== 'te_beoordelen') weiger(409, 'alleen in Beoordelen te wijzigen (status ' + f.status + ')');
    const nieuw = Object.assign({}, f), voor = {}, na = {};
    const wanneer0 = nuIso(nu);
    // wv1917: de leveranciersnaam met de hand. De eigenaar koppelt zo een leverancier (bestaand op naam, anders nieuw); een praktijkmanager
    // zet alleen de naam op de factuur. Een nieuw IBAN blijft nabellen, tenzij precies dat IBAN op deze factuur al nagebeld is.
    let levNieuw = null;
    if (Object.hasOwn(velden, 'leverancier_naam')) {
      const naam = String(velden.leverancier_naam == null ? '' : velden.leverancier_naam).replace(/\s+/g, ' ').trim();
      if (naam.length < 2 || naam.length > 200) weiger(400, 'leveranciersnaam: 2 tot 200 tekens');
      if (Object.hasOwn(velden, 'leverancier')) weiger(400, 'leverancier en leveranciersnaam niet tegelijk');
      if (naam !== (f.leverancier_naam || '')) { voor.leverancier_naam = f.leverancier_naam || null; na.leverancier_naam = naam; nieuw.leverancier_naam = naam; }
      if (isEig(r)) {
        levNieuw = leverancierOpNaam(fdb, naam, r, wanneer0);
        if (levNieuw.id !== f.leverancier_id) { voor.leverancier = f.leverancier_id; na.leverancier = levNieuw.id; nieuw.leverancier_id = levNieuw.id; nieuw.leverancier_naam = levNieuw.naam; }
      }
    }
    for (const k of Object.keys(velden)) {
      if (k === 'leverancier_naam') continue;
      if (!WIJZIG[k]) weiger(400, 'veld ' + kort(k, 30) + ' is niet te wijzigen');
      const v = WIJZIG[k](velden[k], fdb, r);
      const huidig = k === 'leverancier' ? f.leverancier_id : f[k];
      if (v === huidig) continue;
      voor[k] = huidig; na[k] = v;
      if (k === 'leverancier') nieuw.leverancier_id = v; else nieuw[k] = v;
    }
    if (!Object.keys(na).length) return { gewijzigd: false };
    const ctx = kernCtx(fdb, nu);
    // wv1917: was het IBAN van deze factuur al nagebeld toen hij nog geen leverancier had, dan wordt het bekend bij de leverancier die nu met
    // die naam NIEUW ontstaat (zoals Nagebeld had gedaan als de leverancier bekend was). Nooit bij een bestaande leverancier en nooit bij een
    // wissel van leverancier (diffreview MOET 1): daar loopt een nieuw IBAN gewoon weer langs "Nagebeld" met de vingerafdruk.
    let bekend = [];
    if (levNieuw && levNieuw.nieuw && na.leverancier && !f.leverancier_id && f.nagebeld_op && f.nagebeld_door) {
      for (const iban of (Array.isArray(f.nagebeld_ibans) ? f.nagebeld_ibans : json(f.nagebeld_ibans, []) || [])) {
        if (fdb.db.prepare('INSERT INTO leverancier_iban (leverancier, iban, toegevoegd_door, toegevoegd_op) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
          .run(levNieuw.id, iban, f.nagebeld_door, f.nagebeld_op).changes) bekend.push(iban);
      }
      if (bekend.length) D.audit(fdb, { wie: r.wie, wat: 'nagebeld_meegenomen', object_soort: 'leverancier', object_id: levNieuw.id, entiteit: f.entiteit,
        na: { factuur: f.id, ibans: bekend.map(eind4), nagebeld_door: f.nagebeld_door }, wanneer: wanneer0 });
    }
    const lev = leverancierKern(fdb, nieuw.leverancier_id);
    const va = K.valideer(nieuw, ctx, { leverancier: lev });
    const ip = K.ibanPoort(nieuw, lev, ctx);
    const wanneer = nuIso(nu);
    const u = fdb.db.prepare('UPDATE factuur SET entiteit = ?, betaalwijze = ?, iban = ?, nummer = ?, kenmerk = ?, factuurdatum = ?, vervaldatum = ?, excl = ?, btw = ?, incl = ?, ' +
      'soort = ?, leverancier = ?, leverancier_naam = ?, controles = ?, intern = ?, iban_nieuw = ?, ibans_onbekend = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ? AND status = ?')
      .run(nieuw.entiteit || null, nieuw.betaalwijze, nieuw.iban || null, nieuw.nummer || null, nieuw.kenmerk || null, nieuw.factuurdatum || null, nieuw.vervaldatum || null,
        nieuw.excl, nieuw.btw, nieuw.incl, nieuw.soort, nieuw.leverancier_id || null, kort(nieuw.leverancier_naam, 200) || null, JSON.stringify(va.controles), va.intern ? 1 : 0, ip.iban_nieuw ? 1 : 0,
        JSON.stringify(ip.onbekend), wanneer, f.id, f.versie, 'te_beoordelen');
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw');
    for (const k of Object.keys(na)) besluitRij(fdb, f.id, K.besluit('wijzigen', k, na[k] == null ? null : (k === 'iban' ? eind4(na[k]) : na[k]), 'mens', 'met de hand gewijzigd'), r.wie, wanneer);
    // alleen de namen van de velden: bedrag, nummer of kenmerk uit een stuk horen niet in de audit (de waarden staan in de besluitrijen; diffreview wv833 #1)
    D.audit(fdb, { wie: r.wie, wat: 'factuur_wijzigen', object_soort: 'factuur', object_id: f.id, entiteit: nieuw.entiteit || f.entiteit,
      na: { velden: Object.keys(na) }, wanneer });
    const nu2 = D.factuurVoorKern(fdb, f.id);
    return { gewijzigd: true, iban_poort: { iban_nieuw: ip.iban_nieuw, reden: ip.reden }, bevestigen: K.magBevestigen(nu2, { leverancier: lev, ctx }), versie: nu2.versie,
      leverancier_bekend: bekend.length };
  });
}
/*
 * wv3701 (David 21-11-2026 13:26: "Waarom staan er bij Facturen ook pdf's die 'geen text bevatten'? … zou wel moeten (zijn scans)"):
 * knop Opnieuw lezen bij een scan in Beoordelen. server.js leest het stuk eerst met de lokale OCR (pdftoppm + tesseract op de pod, geen
 * taalmodel, niets naar buiten) en geeft de tekst als vo.ocrTekst mee (nooit uit het verzoek zelf). Daarna hetzelfde besliskader als bij
 * binnenkomst (K.beslisBericht, scan met ocr_tekst → velden uit lokale OCR als voorstel). Alleen de eigenaar, alleen te_beoordelen, alleen
 * een PDF zonder tekstlaag. Wat al ingevuld is blijft staan (ook wat David met de hand zette): alleen lege velden worden gevuld. Het
 * patiëntkenmerk en alleen-eigenaar gaan hooguit omhoog. De status blijft Beoordelen; zegt de kern nu "geen factuur" of "dubbel", dan staat
 * dat bovenaan bij Kijk na en beslist David zelf.
 * wv3738 (David 21-11-2026 13:44: scans mogen naar Anthropic als die beter extraheert): server.js vraagt eerst de PDF-lezer (Claude, zelfde
 * route als bij binnenkomst: io.pdfLive / liveFacturen). wv3762 (David 21-11-2026 14:00): ook bij een patiëntkenmerk of alleen-eigenaar
 * (claude_mag is altijd true; geen patiëntrem vóór het model). Geeft die een kandidaat, dan komt die als vo.modelKandidaat mee met de lokale tekst van de lezer als
 * vo.ocrTekst (de controle): reden "Scan: velden gelezen door Claude, de lokale OCR is de controle". Anders de lokale OCR zoals hierboven.
 */
function herleesBron(k, v, w) {
  const bs = k.besluiten || [];
  if (v === 'entiteit') {
    const st = bs.filter((b) => b.stap === 'entiteit' && b.veld === 'entiteit' && b.waarde === w);
    return st.length && st.every((b) => b.bron === 'model') ? 'model' : 'regel';
  }
  const kb = bs.find((b) => b.stap === 'velden' && b.veld === v);
  return kb && kb.bron === 'model' ? 'model' : 'regel';
}
const HERLEES_VELDEN = ['leverancier_naam', 'leverancier_kvk', 'nummer', 'factuurdatum', 'vervaldatum', 'excl', 'btw', 'incl', 'iban', 'kenmerk', 'entiteit'];
function herleesScan(fdb, r, d) {
  eisEigenaar(r);
  const id = vraagId(d, 'id');
  const f = factuurOf404(fdb, r, id);
  if (d.versie !== undefined && d.versie !== f.versie) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw', { versie: f.versie });
  if (f.status !== 'te_beoordelen') weiger(409, 'opnieuw lezen kan alleen in Beoordelen (status ' + f.status + ')');
  if (f.ubl_document_id) weiger(409, 'deze factuur heeft een e-factuur (UBL); opnieuw lezen is alleen voor een scan');
  const doc = fdb.db.prepare('SELECT id, sha256, naam, mime, soort, tekstlaag FROM document WHERE id = ?').get(f.document_id);
  if (!doc || doc.soort !== 'pdf' || doc.tekstlaag !== 0) weiger(409, 'opnieuw lezen is alleen voor een scan (PDF zonder tekstlaag)');
  return { f, doc };
}
// Voor server.js: mag dit stuk opnieuw gelezen worden, en zo ja de bytes (dan pas de OCR). → { ok, bytes } of de route-fout.
function herleesStuk(fdb, r, d) {
  const { f, doc } = herleesScan(fdb, r, d || {});
  const b = f.bericht ? fdb.db.prepare('SELECT afzender, onderwerp FROM bericht WHERE id = ?').get(f.bericht) : null;
  // wv3762 (David 21-11-2026 14:00): Claude mag altijd lezen, ook bij een patiëntkenmerk of alleen-eigenaar (dat blijft een vlag voor David).
  return { ok: true, bytes: D.stukLees(fdb, doc.sha256), sha256: doc.sha256, naam: doc.naam, bericht: b ? { afzender: b.afzender, onderwerp: b.onderwerp } : null, claude_mag: true };
}
function herlees(fdb, r, d, nu, vo) {
  // wv3738: een kandidaat van de PDF-lezer telt alleen als hij live is (niet uit het verzoek: server.js zet hem, nooit de body)
  const mk = vo.modelKandidaat && typeof vo.modelKandidaat === 'object' && vo.modelKandidaat.live === true ? vo.modelKandidaat : null;
  if (typeof vo.ocrTekst !== 'string') weiger(503, 'de lokale tekstherkenning (OCR) is hier niet beschikbaar of liep niet; probeer het later opnieuw');
  // wv3762: met een kandidaat van Claude mag de lokale OCR leeg zijn (Claude leest het beeld zelf; de OCR is alleen de controle)
  if (!mk && vo.ocrTekst.replace(/\s/g, '').length < 40) weiger(422, 'de tekstherkenning las te weinig tekst van dit stuk; vul de velden zelf in');
  return D.transactie(fdb, function () {
    const { f, doc } = herleesScan(fdb, r, d);
    const wanneer = nuIso(nu);
    const ctx = Object.assign(kernCtx(fdb, nu), {
      leveranciers: leverancierLijst(fdb),
      tekstankers: fdb.db.prepare('SELECT tekst, entiteit FROM tekstanker WHERE actief = 1').all(),
      afzenderRegels: afzenderRegels(fdb),
      geenFactuur: fdb.db.prepare('SELECT patroon, leverancier AS leverancier_id FROM geen_factuur WHERE actief = 1').all(),
      bekendeSha256: [],
      bestaandeFacturen: fdb.db.prepare("SELECT id, leverancier AS leverancier_id, leverancier_kvk, leverancier_naam, nummer, incl FROM factuur WHERE status <> 'geen_factuur' AND id <> ?").all(f.id),
    });
    const b = f.bericht ? fdb.db.prepare('SELECT message_id, afzender, onderwerp FROM bericht WHERE id = ?').get(f.bericht) : null;
    const uit = K.beslisBericht({ bericht: b ? { message_id: b.message_id, afzender: b.afzender, onderwerp: b.onderwerp } : null,
      documenten: [{ sha256: doc.sha256, naam: doc.naam, mime: 'application/pdf', tekst: '', tekstlaag: false, ocr_tekst: vo.ocrTekst, model_kandidaat: mk }] }, ctx);
    const k = uit.facturen[0];
    if (!k) weiger(422, 'de tekstherkenning gaf geen bruikbaar voorstel; vul de velden zelf in');
    const claudeGebruikt = !!(mk && (k.redenen || []).some((x) => /gelezen door Claude/.test(String(x))));
    // wat David met de hand zette (besluit bron mens) blijft altijd staan, ook als het veld nu leeg is
    const hand = new Set(fdb.db.prepare("SELECT veld FROM besluit WHERE factuur = ? AND bron = 'mens'").all(f.id).map((x) => x.veld));
    const nieuw = Object.assign({}, f), gevuld = [];
    const leeg = (v) => v == null || v === '';
    // review ZOU 2: staat er al een (andere) leverancier, dan niets wat bij de herkende leverancier hoort (KvK, entiteit, betaalwijze)
    const ander = !!(f.leverancier_id && k.leverancier_id && k.leverancier_id !== f.leverancier_id);
    const levHand = hand.has('leverancier') || hand.has('leverancier_naam');
    if (leeg(f.leverancier_id) && k.leverancier_id && !levHand) {
      nieuw.leverancier_id = k.leverancier_id; gevuld.push('leverancier');
      if (!leeg(k.leverancier_naam) && k.leverancier_naam !== f.leverancier_naam) { nieuw.leverancier_naam = k.leverancier_naam; gevuld.push('leverancier_naam'); }   // review ZOU 3
    }
    const vanLev = ['leverancier_kvk', 'entiteit'];
    for (const v of HERLEES_VELDEN) {
      if (gevuld.includes(v) || !leeg(f[v]) || leeg(k[v]) || hand.has(v)) continue;
      if (v === 'leverancier_naam' && (nieuw.leverancier_id || levHand)) continue;
      if (ander && vanLev.includes(v)) continue;
      nieuw[v] = k[v]; gevuld.push(v);
    }
    if (!ander && f.betaalwijze === 'onbekend' && k.betaalwijze && k.betaalwijze !== 'onbekend' && !hand.has('betaalwijze')) { nieuw.betaalwijze = k.betaalwijze; gevuld.push('betaalwijze'); }
    if ((!Array.isArray(f.ibans_betaal) || !f.ibans_betaal.length) && Array.isArray(k.ibans_betaal) && k.ibans_betaal.length) nieuw.ibans_betaal = k.ibans_betaal;
    if (gevuld.includes('incl') && !leeg(k.valuta) && !hand.has('valuta')) nieuw.valuta = k.valuta;
    if (gevuld.includes('incl') && k.soort && k.soort !== f.soort && !hand.has('soort')) { nieuw.soort = k.soort; gevuld.push('soort'); }   // review KAN 7: creditnota
    const pk = !!(f.patientkenmerk || k.patientkenmerk), ae = !!(f.alleen_eigenaar || k.alleen_eigenaar || pk);
    // review KAN 8: niets nieuws (geen veld, geen kenmerk, zelfde uitkomst) → niets schrijven
    // (wv3738: wél schrijven als Claude het stuk nu voor het eerst las, zodat de reden dat zegt)
    const claudeNieuw = claudeGebruikt && !(Array.isArray(f.redenen) ? f.redenen : []).some((x) => /gelezen door Claude/.test(String(x)));
    if (!gevuld.length && !claudeNieuw && pk === !!f.patientkenmerk && ae === !!f.alleen_eigenaar && k.status === 'te_beoordelen' && !(k.besluiten || []).some((b) => b.stap === 'soort_stuk' && b.waarde))
      return { herlezen: true, velden: [], uitkomst_kern: k.status, versie: f.versie, bevestigen: K.magBevestigen(f, poortVoor(fdb, f, ctx)), door: claudeGebruikt ? 'claude' : 'ocr' };
    const lev = leverancierKern(fdb, nieuw.leverancier_id);
    const va = K.valideer(nieuw, ctx, { leverancier: lev });
    const ip = K.ibanPoort(nieuw, lev, ctx);
    // redenen: die van het nieuwe voorstel; een andere uitkomst van de kern (geen factuur, dubbel) bovenaan, de status blijft Beoordelen.
    // Bij een andere leverancier alleen de redenen over het stuk zelf. Oude redenen die de kern nu niet kan afleiden (een eerdere lezing door
    // Claude) blijven staan (review ZOU 4).
    const OVER_LEV = /^(Leverancier factureert eerder aan |Betaalwijze |Interne factuur|Regel voor afzender |Dit IBAN werd eerder betaald door )/;
    const redenen = (k.redenen || []).filter((x) => !(ander && OVER_LEV.test(String(x))));
    for (const x of (Array.isArray(f.redenen) ? f.redenen : [])) if (/Claude/.test(String(x)) && !redenen.includes(x)) redenen.push(x);
    // review wv3738 KAN 6: blijft een eerdere Claude-lezing staan, dan niet ook nog de scanreden van de lokale OCR ernaast
    if (redenen.some((x) => /^Scan: velden gelezen door Claude/.test(String(x)))) for (let i = redenen.length - 1; i >= 0; i--) if (/^Scan zonder tekstlaag:/.test(String(redenen[i]))) redenen.splice(i, 1);
    if (ander) redenen.unshift('De tekstherkenning ziet een andere leverancier (' + kort(k.leverancier_naam || 'onbekend', 80) + ') dan hier gekozen: kijk na');
    if (k.status === 'dubbel') redenen.unshift('Na opnieuw lezen: lijkt dubbel met een bestaande factuur; kijk het na');
    if (k.status === 'geen_factuur') redenen.unshift('Na opnieuw lezen: lijkt geen inkoopfactuur; kies zelf Geen factuur als dat klopt');
    const u = fdb.db.prepare('UPDATE factuur SET soort = ?, leverancier = ?, leverancier_naam = ?, leverancier_kvk = ?, nummer = ?, factuurdatum = ?, vervaldatum = ?, excl = ?, btw = ?, incl = ?, ' +
      'valuta = ?, incl_eur = ?, iban = ?, ibans_betaal = ?, kenmerk = ?, entiteit = ?, betaalwijze = ?, redenen = ?, controles = ?, intern = ?, iban_nieuw = ?, ibans_onbekend = ?, ' +
      'patientkenmerk = ?, alleen_eigenaar = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ? AND status = ?')
      .run(nieuw.soort || 'factuur', nieuw.leverancier_id || null, kort(nieuw.leverancier_naam, 200) || null, nieuw.leverancier_kvk || null, kort(nieuw.nummer, 100) || null, nieuw.factuurdatum || null,
        nieuw.vervaldatum || null, int(nieuw.excl), int(nieuw.btw), int(nieuw.incl), nieuw.valuta || 'EUR', (nieuw.valuta || 'EUR') === 'EUR' ? int(nieuw.incl) : (f.incl_eur == null ? null : f.incl_eur),
        nieuw.iban || null, JSON.stringify(nieuw.ibans_betaal || []), kort(nieuw.kenmerk, 100) || null, nieuw.entiteit || null, nieuw.betaalwijze || 'onbekend',
        JSON.stringify(redenen.map((x) => kort(x, 300))), JSON.stringify(va.controles), va.intern ? 1 : 0, ip.iban_nieuw ? 1 : 0, JSON.stringify(ip.onbekend),
        pk ? 1 : 0, ae ? 1 : 0, wanneer, f.id, f.versie, 'te_beoordelen');
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd; laad hem opnieuw');
    // review MOET 1: het besluitspoor van de kern zoals bij binnenkomst (soort_stuk voor de Exact-poort, betaalwijze, patiëntkenmerk, …);
    // de veldwaarden zelf alleen voor wat echt gevuld is (rijen 'herlezen' hieronder); bij een andere leverancier niets over die leverancier
    for (const b of k.besluiten || []) {
      if (b.stap === 'velden' || (ander && ['leverancier', 'entiteit', 'betaalwijze'].includes(b.stap))) continue;
      besluitRij(fdb, f.id, b, null, wanneer);
    }
    for (const v of gevuld) {
      const w = v === 'leverancier' ? nieuw.leverancier_id : nieuw[v];
      // wv3738: de bron per veld zoals de kern hem gaf: model = de waarde komt van Claude (bedrag/IBAN alleen met lokale steun), regel = uit de
      // lokale tekst of een regel. Entiteit: model als alleen Claude's stem op de gekozen entiteit viel (review ZOU 4).
      const bron = herleesBron(k, v, w);
      besluitRij(fdb, f.id, K.besluit('herlezen', v, w == null ? null : (v === 'iban' ? eind4(w) : w), bron,
        bron === 'model' ? 'opnieuw gelezen door Claude, de lokale OCR is de controle (voorstel)' : claudeGebruikt ? 'opnieuw gelezen uit de lokale tekst of een regel; Claude las mee (voorstel)'
          : 'opnieuw gelezen met de lokale OCR (voorstel)'), r.wie, wanneer);
    }
    if (pk && !f.patientkenmerk) {
      besluitRij(fdb, f.id, K.besluit('herlezen', 'patientkenmerk', 1, 'regel', 'kenmerk van patiëntgegevens in de lokale OCR: alleen de eigenaar'), r.wie, wanneer);
      fdb.db.prepare('UPDATE document SET patientkenmerk = 1 WHERE id = ?').run(doc.id);
    }
    // alleen de namen van de velden (waarden staan in de besluitrijen; zie wijzig)
    D.audit(fdb, { wie: r.wie, wat: 'factuur_herlezen', object_soort: 'factuur', object_id: f.id, entiteit: nieuw.entiteit || f.entiteit,
      na: { velden: gevuld, uitkomst_kern: k.status, patientkenmerk: pk, bron: claudeGebruikt ? 'Claude + lokale OCR' : 'lokale OCR' }, wanneer });
    const na = D.factuurVoorKern(fdb, f.id);
    return { herlezen: true, velden: gevuld, uitkomst_kern: k.status, versie: na.versie, bevestigen: K.magBevestigen(na, { leverancier: lev, ctx }), door: claudeGebruikt ? 'claude' : 'ocr' };
  });
}

// ───────────────────────────── wv1917: leverancier op naam, regels per afzender ─────────────────────────────

// Bestaande leverancier met dezelfde genormaliseerde naam (de oudste), anders een nieuwe. Alleen de eigenaar (wijzig controleert dat).
function leverancierOpNaam(fdb, naam, r, wanneer) {
  const norm = K.normNaam(naam);
  if (!norm) weiger(400, 'leveranciersnaam zonder letters of cijfers');
  const b = fdb.db.prepare('SELECT id, naam FROM leverancier WHERE genormaliseerd = ? ORDER BY aangemaakt_op, id LIMIT 1').get(norm);
  if (b) return { id: b.id, naam: b.naam, nieuw: false };
  const id = D.nieuwId();
  D.voegToe(fdb, 'leverancier', { id, naam, genormaliseerd: norm, aangemaakt_op: wanneer });
  D.audit(fdb, { wie: r.wie, wat: 'leverancier_nieuw', object_soort: 'leverancier', object_id: id, na: { naam }, wanneer });
  return { id, naam, nieuw: true };
}
function afzenderRegels(fdb) {
  return fdb.db.prepare('SELECT soort, patroon, leverancier AS leverancier_id, entiteit, betaalwijze FROM afzender_regel').all();
}
// Algemene mailaanbieders: daar is een domeinregel nooit goed (iedereen mailt vanaf gmail.com); een regel op het precieze adres mag wel.
const ALGEMEEN_DOMEIN = /^(?:gmail\.com|googlemail\.com|hotmail\.[a-z.]+|outlook\.[a-z.]+|live\.[a-z.]+|msn\.com|icloud\.com|me\.com|mac\.com|yahoo\.[a-z.]+|ziggo\.nl|kpnmail\.nl|kpnplanet\.nl|planet\.nl|xs4all\.nl|home\.nl|hetnet\.nl|chello\.nl|caiway\.nl|proton\.me|protonmail\.com|gmx\.[a-z.]+)$/;
function afzenderVan(fdb, f) {
  const b = f.bericht;
  const rij = b ? fdb.db.prepare('SELECT afzender FROM bericht WHERE id = ?').get(b) : null;
  const adres = rij ? K.adresVanAfzender(rij.afzender) : null;
  if (!adres) return null;
  const domein = adres.slice(adres.indexOf('@') + 1);
  const regel = K.regelVoorAfzender({ afzender: adres }, { afzenderRegels: fdb.db.prepare('SELECT id, soort, patroon, leverancier AS leverancier_id, entiteit, betaalwijze FROM afzender_regel').all() });
  return { adres, domein, domein_mag: !ALGEMEEN_DOMEIN.test(domein), regel: regel ? { id: regel.id, soort: regel.soort, patroon: regel.patroon, entiteit: regel.entiteit, betaalwijze: regel.betaalwijze } : null };
}
function regelsLijst(fdb, r) {
  eisEigenaar(r);
  return { regels: fdb.db.prepare('SELECT a.id, a.soort, a.patroon, a.leverancier, l.naam AS leverancier_naam, a.entiteit, a.betaalwijze, a.aangemaakt_door, a.aangemaakt_op ' +
    'FROM afzender_regel a JOIN leverancier l ON l.id = a.leverancier ORDER BY a.patroon').all() };
}
// "Onthoud voor deze afzender": afzender van de factuur (adres of heel het domein) → leverancier van de factuur + entiteit + betaalwijze.
// Een bestaande regel op hetzelfde patroon wordt bijgewerkt. Alleen de eigenaar; de leverancier moet op de factuur staan (eerst de naam).
function regelRoute(fdb, r, d, nu) {
  eisEigenaar(r);
  const id = vraagId(d, 'factuur');
  if (!['adres', 'domein'].includes(d.soort)) weiger(400, 'kies adres of domein');
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    if (!f.leverancier_id) weiger(409, 'vul eerst de leveranciersnaam in (Velden verbeteren)');
    const af = afzenderVan(fdb, f);
    if (!af) weiger(409, 'deze factuur kwam niet per mail binnen: er is geen afzender om te onthouden');
    if (d.soort === 'domein' && !af.domein_mag) weiger(400, af.domein + ' is een algemene mailaanbieder; onthoud alleen dit adres');
    const entiteit = d.entiteit == null || d.entiteit === '' ? null : String(d.entiteit);
    if (entiteit) { const e = fdb.db.prepare('SELECT sleutel, actief FROM entiteit WHERE sleutel = ?').get(entiteit); if (!e) weiger(400, 'onbekende entiteit'); if (e.actief !== 1) weiger(409, 'entiteit staat niet actief'); }
    const betaalwijze = d.betaalwijze == null || d.betaalwijze === '' ? null : d.betaalwijze;
    if (betaalwijze !== null && !['zelf', 'incasso', 'betaald'].includes(betaalwijze)) weiger(400, 'onbekende betaalwijze');
    const patroon = d.soort === 'adres' ? af.adres : af.domein;
    const wanneer = nuIso(nu);
    const oud = fdb.db.prepare('SELECT * FROM afzender_regel WHERE patroon = ?').get(patroon);
    if (oud) fdb.db.prepare('UPDATE afzender_regel SET soort = ?, leverancier = ?, entiteit = ?, betaalwijze = ?, aangemaakt_door = ?, aangemaakt_op = ? WHERE id = ?')
      .run(d.soort, f.leverancier_id, entiteit, betaalwijze, r.wie, wanneer, oud.id);
    else fdb.db.prepare('INSERT INTO afzender_regel (soort, patroon, leverancier, entiteit, betaalwijze, aangemaakt_door, aangemaakt_op) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(d.soort, patroon, f.leverancier_id, entiteit, betaalwijze, r.wie, wanneer);
    const rij = fdb.db.prepare('SELECT id FROM afzender_regel WHERE patroon = ?').get(patroon);
    D.audit(fdb, { wie: r.wie, wat: oud ? 'regel_bijwerken' : 'regel_nieuw', object_soort: 'afzender_regel', object_id: String(rij.id), entiteit,
      voor: oud ? { leverancier: oud.leverancier, entiteit: oud.entiteit, betaalwijze: oud.betaalwijze } : null,
      na: { soort: d.soort, patroon, leverancier: f.leverancier_id, entiteit, betaalwijze, factuur: f.id }, wanneer });
    besluitRij(fdb, f.id, K.besluit('regel', 'afzender', patroon, 'mens', 'onthouden voor volgende stukken: ' + [entiteit, betaalwijze].filter(Boolean).join(', ')), r.wie, wanneer);
    return { regel: { id: rij.id, soort: d.soort, patroon, entiteit, betaalwijze }, bijgewerkt: !!oud };
  });
}
function regelWeg(fdb, r, d, nu) {
  eisEigenaar(r);
  const id = Number(d.id);
  if (!Number.isSafeInteger(id) || id < 1) weiger(400, 'id ontbreekt');
  return D.transactie(fdb, function () {
    const oud = fdb.db.prepare('SELECT * FROM afzender_regel WHERE id = ?').get(id);
    if (!oud) weiger(404, 'regel niet gevonden');
    fdb.db.prepare('DELETE FROM afzender_regel WHERE id = ?').run(id);
    D.audit(fdb, { wie: r.wie, wat: 'regel_weg', object_soort: 'afzender_regel', object_id: String(id), entiteit: oud.entiteit,
      voor: { soort: oud.soort, patroon: oud.patroon, leverancier: oud.leverancier, entiteit: oud.entiteit, betaalwijze: oud.betaalwijze }, wanneer: nuIso(nu) });
    return { weg: id };
  });
}

/*
 * wv2006 (David 29-10-2026 22:47: "Ik mail álle facturen in Gmail naar het juiste inkoopadres, en mail degenen die voor betaling door moeten
 * naar 'nogbetalen@…'"): voorstellen voor regels per afzender, afgeleid door de machinekamer uit Davids eigen doorsturingen (12 maanden).
 * Ze staan als JSON in meta 'afzender_voorstellen' { gemeten, venster, items: [{ patroon, soort, naam, aantal, entiteit, entiteiten,
 * nogbetalen, betaalwijze, voorbeeld, laatst, status }] } en doen NIETS met de stroom tot David er een bevestigt: pas dan wordt het een
 * gewone afzender_regel (leverancier op naam, zoals Velden verbeteren). Afwijzen = status afgewezen, geen regel. Alleen de eigenaar.
 */
const VOORSTEL_SLEUTEL = 'afzender_voorstellen';
function voorstellenLees(fdb) {
  let v = null;
  try { v = JSON.parse(D.metaLees(fdb, VOORSTEL_SLEUTEL) || 'null'); } catch (e) { v = null; }
  return v && Array.isArray(v.items) ? v : { gemeten: null, venster: null, items: [] };
}
function afzenderVoorstellen(fdb, r) {
  eisEigenaar(r);
  const v = voorstellenLees(fdb);
  const bestaand = new Map(fdb.db.prepare('SELECT a.patroon, a.entiteit, a.betaalwijze, l.naam AS leverancier_naam FROM afzender_regel a JOIN leverancier l ON l.id = a.leverancier').all()
    .map((x) => [x.patroon, x]));
  return { gemeten: v.gemeten || null, venster: v.venster || null,
    voorstellen: v.items.map((x) => Object.assign({}, x, { regel: bestaand.get(x.patroon) || null })) };
}
function afzenderVoorstel(fdb, r, d, nu) {
  eisEigenaar(r);
  const patroon = String(d.patroon || '').toLowerCase();
  if (!['bevestig', 'afwijs', 'terug'].includes(d.keuze)) weiger(400, 'kies bevestig, afwijs of terug');
  return D.transactie(fdb, function () {
    const v = voorstellenLees(fdb);
    const x = v.items.find((i) => i.patroon === patroon);
    if (!x) weiger(404, 'voorstel niet gevonden');
    const wanneer = nuIso(nu);
    if (d.keuze === 'terug') {
      if (x.status !== 'afgewezen') weiger(409, 'alleen een afgewezen voorstel kan terug');
      x.status = 'voorstel'; x.besloten_door = null; x.besloten_op = null;
    } else if (d.keuze === 'afwijs') {
      if (x.status !== 'voorstel') weiger(409, 'dit voorstel is al ' + x.status);
      x.status = 'afgewezen'; x.besloten_door = r.wie; x.besloten_op = wanneer;
    } else {
      if (x.status !== 'voorstel') weiger(409, 'dit voorstel is al ' + x.status);
      if (!['adres', 'domein'].includes(x.soort)) weiger(409, 'voorstel zonder soort');
      if (x.soort === 'domein' && ALGEMEEN_DOMEIN.test(patroon)) weiger(400, patroon + ' is een algemene mailaanbieder; alleen een adres kan');
      // David kan entiteit en betaalwijze op de kaart nog aanpassen; leeg = geen
      const entiteit = d.entiteit !== undefined ? (d.entiteit == null || d.entiteit === '' ? null : String(d.entiteit)) : (x.entiteit || null);
      if (entiteit) { const e = fdb.db.prepare('SELECT actief FROM entiteit WHERE sleutel = ?').get(entiteit); if (!e) weiger(400, 'onbekende entiteit'); if (e.actief !== 1) weiger(409, 'entiteit staat niet actief'); }
      const betaalwijze = d.betaalwijze !== undefined ? (d.betaalwijze == null || d.betaalwijze === '' ? null : d.betaalwijze) : (x.betaalwijze || null);
      if (betaalwijze !== null && !['zelf', 'incasso', 'betaald'].includes(betaalwijze)) weiger(400, 'onbekende betaalwijze');
      const naam = kort(String(d.naam || x.naam || patroon), 200).trim();
      const lev = leverancierOpNaam(fdb, naam, r, wanneer);
      const oud = fdb.db.prepare('SELECT * FROM afzender_regel WHERE patroon = ?').get(patroon);
      if (oud) fdb.db.prepare('UPDATE afzender_regel SET soort = ?, leverancier = ?, entiteit = ?, betaalwijze = ?, aangemaakt_door = ?, aangemaakt_op = ? WHERE id = ?')
        .run(x.soort, lev.id, entiteit, betaalwijze, r.wie, wanneer, oud.id);
      else fdb.db.prepare('INSERT INTO afzender_regel (soort, patroon, leverancier, entiteit, betaalwijze, aangemaakt_door, aangemaakt_op) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(x.soort, patroon, lev.id, entiteit, betaalwijze, r.wie, wanneer);
      const rij = fdb.db.prepare('SELECT id FROM afzender_regel WHERE patroon = ?').get(patroon);
      D.audit(fdb, { wie: r.wie, wat: oud ? 'regel_bijwerken' : 'regel_nieuw', object_soort: 'afzender_regel', object_id: String(rij.id), entiteit,
        voor: oud ? { leverancier: oud.leverancier, entiteit: oud.entiteit, betaalwijze: oud.betaalwijze } : null,
        na: { soort: x.soort, patroon, leverancier: lev.id, entiteit, betaalwijze, bron: 'voorstel uit verzonden mail' }, wanneer });
      x.status = 'bevestigd'; x.besloten_door = r.wie; x.besloten_op = wanneer; x.regel_id = rij.id;
    }
    D.metaZet(fdb, VOORSTEL_SLEUTEL, JSON.stringify(v));
    return { patroon, status: x.status, regel_id: x.regel_id || null };
  });
}

// Statusgebeurtenis zonder opdracht of met een nieuwe opdracht (Opnieuw proberen). Gedeeld door de routes en de signaalknoppen.
function factuurGebeurtenis(fdb, r, f, gebeurtenis, nu) {
  const wanneer = nuIso(nu);
  if (gebeurtenis === 'opnieuw_proberen') {
    const ctx = kernCtx(fdb, nu);
    const poort = poortVoor(fdb, f, ctx);
    const ov = K.statusOvergang(f.status, 'opnieuw_proberen', { entiteit: f.entiteit });
    if (!ov.ok) weiger(409, 'opnieuw proberen kan niet: ' + ov.reden);
    const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(f.entiteit);
    const xb = exactBezwaar(fdb, f, f.entiteit);   // wv2969
    if (xb) weiger(409, 'niet naar Exact: ' + xb, { code: 'exact' });
    const op = K.maakOpdracht(f, e, { id: D.nieuwId(), bijlagen: bijlagenVan(fdb, f), verstuur_na: K.verstuurNa(nu, verstuurInstelling(fdb)), poort });
    const u = fdb.db.prepare("UPDATE factuur SET status = 'in_wachtrij', bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = 'verzending_mislukt'").run(wanneer, f.id);
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd');
    D.voegToe(fdb, 'opdracht', { id: op.id, soort: op.soort, factuur: f.id, entiteit: op.entiteit, doeladres: op.doeladres, bijlagen: op.bijlagen, vingerafdruk: op.vingerafdruk,
      verstuur_na: op.verstuur_na, idempotentiesleutel: op.idempotentiesleutel, status: 'wacht', poging: 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer, bijgewerkt_op: wanneer });
    D.audit(fdb, { wie: r.wie, wat: 'opnieuw_proberen', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { status: f.status }, na: { status: 'in_wachtrij', opdracht: op.id }, wanneer });
    return { status: 'in_wachtrij', opdracht: { id: op.id, verstuur_na: op.verstuur_na } };
  }
  const ov = K.statusOvergang(f.status, gebeurtenis, { entiteit: f.entiteit });
  if (!ov.ok) weiger(409, 'kan niet: ' + ov.reden);
  const wis = ov.naar === 'te_beoordelen' ? ', bevestigd_door = NULL, bevestigd_op = NULL' + (gebeurtenis === 'toch_factuur' ? ', dubbel_van = NULL' : '') : '';
  const u = fdb.db.prepare('UPDATE factuur SET status = ?' + wis + ', bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND status = ?').run(ov.naar, wanneer, f.id, f.status);
  if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd');
  besluitRij(fdb, f.id, K.besluit('status', 'status', ov.naar, 'mens', gebeurtenis.replace(/_/g, ' ')), r.wie, wanneer);
  D.audit(fdb, { wie: r.wie, wat: gebeurtenis, object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { status: f.status }, na: { status: ov.naar }, wanneer });
  return { status: ov.naar };
}
// Route-variant: sluit ook een open signaal dat precies hierover gaat (dubbele factuur, verzending mislukt), met zijn les.
function gebeurtenisRoute(fdb, r, d, gebeurtenis, nu) {
  const id = vraagId(d, 'id');
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    const soort = { toch_factuur: 'dubbele_factuur', opnieuw_proberen: 'verzending_mislukt', terug_naar_beoordelen: 'verzending_mislukt' }[gebeurtenis];
    const s = soort ? fdb.db.prepare("SELECT s.* FROM signaal s WHERE s.status = 'open' AND s.soort = ? AND EXISTS (SELECT 1 FROM json_each(s.facturen) j WHERE j.value = ?) " +
      'ORDER BY s.aangemaakt_op DESC LIMIT 1').get(soort, f.id) : null;
    if (s && magSignaal(r, s)) {
      const knop = gebeurtenis;
      if (B.SIGNALEN[s.soort].knoppen[knop] && (soort !== 'dubbele_factuur' || json(s.facturen, [])[0] === f.id)) return signaalAfhandelen(fdb, r, s, knop, {}, nu).factuur || {};
    }
    return factuurGebeurtenis(fdb, r, f, gebeurtenis, nu);
  });
}
function ingevoerd(fdb, r, d, nu, ongedaan) {
  const id = vraagId(d, 'id');
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    if (!BETAAL_STATUS.includes(f.status)) weiger(409, 'de factuur is nog niet bevestigd');
    // wv1405 (diffreview MOET 2): een betaling in een SEPA-batch terugzetten kan alleen David in zijn app, en pas als hij zegt dat hij hem
    // uit de batch in de bank haalde (of dat de batch niet is geüpload); anders voert de bank hem later toch uit en wordt hij dubbel betaald
    if (ongedaan && f.betaalspoor === 'ingevoerd' && f.uitvoer_op) {
      const eerder = sepaEerder(fdb, f.id);
      if (!isEig(r) || r.ingang !== 'app') weiger(403, 'deze betaling staat in een SEPA-batch van David; alleen hij kan hem terugzetten', { code: 'in_batch' });
      if (d.uit_bank !== true) weiger(409, 'deze betaling staat in een SEPA-batch: haal hem eerst uit de batch in de bank (of kijk na dat die batch niet is geüpload) en bevestig dan',
        { code: 'in_batch', in_batch: eerder ? { msg_id: eerder.msg_id, wanneer: eerder.wanneer, uitvoerdatum: eerder.uitvoerdatum } : null });
    }
    const ov = K.betaalspoorOvergang(f.betaalspoor, ongedaan ? 'ongedaan' : 'ingevoerd_in_bank');
    if (!ov.ok) weiger(409, 'kan niet: ' + ov.reden);
    const wanneer = nuIso(nu);
    // wv1405: Ongedaan wist ook de uitvoerdatum van de batch (de bankcontrole telt dan weer vanaf de vervaldatum); de batch zelf blijft staan
    const u = fdb.db.prepare('UPDATE factuur SET betaalspoor = ?, ingevoerd_door = ?, ingevoerd_op = ?, uitvoer_op = CASE WHEN ? THEN NULL ELSE uitvoer_op END, bijgewerkt_op = ?, ' +
      'versie = versie + 1 WHERE id = ? AND betaalspoor = ?')
      .run(ov.naar, ongedaan ? null : r.wie, ongedaan ? null : wanneer, ongedaan ? 1 : 0, wanneer, f.id, f.betaalspoor);
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd');
    D.audit(fdb, { wie: r.wie, wat: ongedaan ? 'ingevoerd_ongedaan' : 'ingevoerd_in_bank', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit,
      voor: { betaalspoor: f.betaalspoor }, na: { betaalspoor: ov.naar }, wanneer });
    const eerder = ongedaan ? sepaEerder(fdb, f.id) : null;
    return Object.assign({ betaalspoor: ov.naar }, eerder ? { in_batch: { msg_id: eerder.msg_id, wanneer: eerder.wanneer, uitvoerdatum: eerder.uitvoerdatum,
      let_op: 'deze betaling zat in een batch; haal hem ook uit de bank (of controleer dat de batch niet is uitgevoerd)' } } : {});
  });
}

// ───────────────────────────── SEPA-batch (wv1405) ─────────────────────────────

/*
 * SEPA-batch uit de betaallijst (wv1405, David 27-10-2026; bouwplan "Facturen-app - SEPA-batch (bouwplan 27-10-2026)"). Per eigen rekening één
 * pain.001.001.09-bestand (facturen-sepa.js) dat David in de bank uploadt en daar zelf ondertekent: hier betaalt niets. Alleen de eigenaar via
 * zijn app. Eerst een voorbeeld (geen vingerafdruk) met een vingerafdruk van de inhoud (sleutel); de download vraagt een verse vingerafdruk en
 * dezelfde sleutel (anders 409: er veranderde iets), en doet in één BEGIN IMMEDIATE: alles opnieuw toetsen, sepa_batch + sepa_regel,
 * facturen op 'ingevoerd' (WHERE betaalspoor = 'te_betalen', elk precies één rij) en de audit. Alles of niets. Het bestand gaat alleen naar
 * de browser; uit sepa_batch/sepa_regel is hetzelfde bestand opnieuw te maken (zelfde MsgId: de bank herkent een dubbele upload).
 * Nooit in een batch: Privé (de POT wel sinds wv2842: invoer per betaling met de extensie POT-invoer), creditnota, geen euro, bedrag ≤ 0, geen of fout IBAN, IBAN buiten de EER, IBAN nog niet nagebeld, geen
 * begunstigde, al een bankbetaling of open koppelvoorstel, uitvoerdatum te ver. Alleen met een uitdrukkelijke keuze (`bewust`): al eerder
 * in een batch, mogelijk al betaald (afschrijving naar dat IBAN met dat bedrag sinds de factuurdatum), kenmerk van 16 cijfers dat de
 * elfproef niet haalt. Redenen noemen nooit een bedrag of naam.
 */
const SEPA_OPNIEUW_DAGEN = 30;
// wv1415: een factuur heeft "netto" een bankbetaling als er meer betalingen dan terugboekingen (methode sepa_terug) aan gekoppeld zijn; zo
// facturen-bank.js (netto): elke terugboeking heft één betaling op.
const NETTO_GEKOPPELD = "(SELECT count(*) FROM koppeling k WHERE k.factuur = ?1 AND coalesce(k.methode, '') <> 'sepa_terug') > " +
  "(SELECT count(*) FROM koppeling k WHERE k.factuur = ?1 AND k.methode = 'sepa_terug')";
// Een regel "loopt" nog in zijn batch: de factuur staat op ingevoerd met de uitvoerdatum van deze regel, en dit is zijn laatste batch
// (diffreview wv1405 MOET 1: na Ongedaan of een nieuwe batch is het oude bestand niet meer opnieuw te geven).
const SEPA_LOPEND = "f.betaalspoor = 'ingevoerd' AND f.uitvoer_op = r.uitvoerdatum AND r.id = (SELECT max(r2.id) FROM sepa_regel r2 WHERE r2.factuur = r.factuur)";
const ONDERWEG_BETAAL = ONDERWEG;   // Privé (prive_archief) staat op de betaallijst maar kan nooit in een batch
const SEPA_WAARSCHUWING = {
  eerder_in_batch: 'zat al in een batch; alleen opnieuw als je zeker weet dat die batch niet is uitgevoerd',
  mogelijk_betaald: 'er staat al een afschrijving naar dit rekeningnummer met dit bedrag; misschien al betaald',
  zegt_betaald: 'het stuk zegt dat hij al betaald is (niet gevonden in de bank); alleen betalen als je zeker weet dat het niet al gebeurd is',
  kenmerk_fout: 'het betalingskenmerk (16 cijfers) klopt niet volgens de controle; gaat als vrije tekst mee',
  // wv3372 (ontwerp Facturen naar Cynthia § 5): het betaalverzoek ging (of gaat zo) al naar Cynthia; bewust aanvinken, anders dubbel betaald
  bij_cynthia: 'ligt al bij Cynthia (betaalverzoek naar nogbetalen@); alleen in de batch als je zeker weet dat zij hem niet betaalt',
};
// wv2445: ook een zakelijke bankluis-rekening (Enable Banking, sinds 4-11 alle zakelijke betaalrekeningen); Privé nooit (op entiteit).
// wv2842 (David 9-11-2026: "Mag wel ook batch voor gemaakt, we hebben tegenwoordig de Batch-extensie die batches invoert"): de POT wel.
// ABN neemt op de POT-rekening (particulier) geen batchbestand aan; David zet het bestand met de Chrome-extensie POT-invoer als losse
// overboekingen in de ABN-takenlijst. Een POT-batch gaat nooit vanzelf ergens heen (sepaDoorReserveer: alleen Tolgaarde; M21-CHECK).
const SEPA_LOS = Object.freeze(['pot']);   // batch wordt per betaling ingevoerd (extensie), niet als bestand geüpload
function sepaRekeningen(fdb) {
  return fdb.db.prepare("SELECT k.* FROM rekening k JOIN entiteit e ON e.sleutel = k.entiteit WHERE k.controle = 1 AND k.entiteit <> 'prive' " +
    "AND k.bank IN ('ABN','ING','TRIODOS') AND e.actief = 1 ORDER BY k.entiteit, k.iban").all().filter((k) => K.ibanMod97(k.iban));
}
function lokaalTijd(nu) { return new Date(nu).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23' }).replace(' ', 'T').slice(0, 19); }
// De naam waaronder dit IBAN eerder betaald is (bankhistorie, de naam die de bank bij de rekening kent: minder "naam komt niet overeen" bij de
// naam-nummercheck; review wv1405 #7), anders de leveranciersnaam van de factuur.
function sepaNaam(fdb, iban, levNaam) {
  const b = iban ? fdb.db.prepare("SELECT tegenpartij_naam AS n FROM bank_transactie WHERE tegenpartij_iban = ? AND bedrag_centen < 0 AND verwijderd_op IS NULL AND " +
    "tegenpartij_naam IS NOT NULL AND trim(tegenpartij_naam) <> '' ORDER BY boekdatum DESC, id LIMIT 1").get(iban) : null;
  const n = S.tekst(b ? b.n : levNaam, 70);
  return n || S.tekst(levNaam, 70) || null;
}
function sepaEerder(fdb, id) {
  return fdb.db.prepare('SELECT b.id, b.msg_id, b.wanneer, r.uitvoerdatum, r.pmtinf_id FROM sepa_regel r JOIN sepa_batch b ON b.id = r.batch WHERE r.factuur = ? ORDER BY b.wanneer DESC, r.id DESC LIMIT 1').get(id) || null;
}
/*
 * Beoordeel één factuur voor een batch. → { reden (null = kan mee), waarschuwingen: [code], regel?: { factuur, datum, centen, iban, naam, rmt },
 * uitvoer, eerder }. rek = de gekozen rekening (of null: dan alleen de factuur zelf beoordelen, voor de betaallijst).
 */
function sepaBeoordeel(fdb, f, lev, ctx, vandaag, rek) {
  const uitvoer = S.uitvoerVoor(Object.assign({}, f, { lev_naam: lev ? lev.naam : null }), vandaag);   // lev_naam: Belastingdienst herkennen
  const eerder = sepaEerder(fdb, f.id);
  const uit = { reden: null, waarschuwingen: [], uitvoer, eerder };
  const nee = (r) => { uit.reden = r; return uit; };
  if (K.isCreditnota(f)) return nee('creditnota: niets te betalen');
  if (f.entiteit === 'prive') return nee('Privé kan geen batch (met de hand)');
  if (!ONDERWEG_BETAAL.includes(f.status)) return nee('nog niet bevestigd');
  if (f.betaalspoor !== 'te_betalen') return nee(f.betaalspoor === 'ingevoerd' ? 'al ingevoerd in de bank' : 'staat niet op te betalen');
  if (rek && f.entiteit !== rek.entiteit) return nee('hoort bij een andere entiteit dan deze rekening');
  if (f.valuta !== 'EUR') return nee('andere valuta dan euro: met de hand');
  if (!Number.isSafeInteger(f.incl) || f.incl <= 0) return nee('bedrag ontbreekt of is niet positief');
  const iban = K.ibanNorm(f.iban);
  if (!iban || !K.ibanMod97(iban)) return nee('rekeningnummer ontbreekt of klopt niet');
  if (!S.isEer(iban)) return nee('rekening buiten de EER: met de hand (adres en BIC nodig)');
  if (K.magBevestigen(Object.assign({}, f, { status: 'te_beoordelen' }), { leverancier: lev, ctx }).redenen.some((x) => /IBAN/.test(x))) return nee('rekeningnummer nog niet nagebeld');
  if (fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j) return nee('er is al een bankbetaling aan gekoppeld');
  if (heeftKwijt(fdb, f.id)) return nee(KWIJT_REDEN);   // wv3913 (C57)
  const kp = kaartPaypalBetaald(fdb, f.id);   // wv3911 (C08, Fable-review facturen-bank M1)
  if (kp) return nee(kp.reden);
  if (fdb.db.prepare("SELECT 1 FROM voorstel v WHERE v.status = 'open' AND EXISTS (SELECT 1 FROM json_each(v.facturen) j WHERE j.value = ?) LIMIT 1").get(f.id))
    return nee('er staat een koppelvoorstel open (Bankcontrole)');
  if (uitvoer.te_ver) return nee('uitvoerdatum ligt meer dan 364 dagen vooruit; kies een datum');
  const naam = sepaNaam(fdb, iban, lev ? lev.naam : f.leverancier_naam);
  if (!naam) return nee('begunstigde ontbreekt');
  const rmt = S.omschrijving(f);
  if (eerder) uit.waarschuwingen.push('eerder_in_batch');
  if (nbBijCynthia(fdb, f.id)) uit.waarschuwingen.push('bij_cynthia');   // wv3372
  if (zegtBetaald(fdb, f.id)) uit.waarschuwingen.push('zegt_betaald');   // wv1917 (diffreview MOET 2)
  if (rmt.waarschuwing) uit.waarschuwingen.push(rmt.waarschuwing);
  if (fdb.db.prepare('SELECT 1 FROM bank_transactie t WHERE t.tegenpartij_iban = ? AND t.bedrag_centen = ? AND t.verwijderd_op IS NULL AND t.boekdatum >= ? ' +
    'AND NOT EXISTS (SELECT 1 FROM koppeling k WHERE k.transactie = t.id) LIMIT 1').get(iban, -f.incl, f.factuurdatum && K.isIsoDatum(f.factuurdatum) ? f.factuurdatum : K.plusDagen(vandaag, -60)))
    uit.waarschuwingen.push('mogelijk_betaald');
  uit.regel = { factuur: f.id, datum: uitvoer.datum, centen: f.incl, iban, naam, rmt: rmt.strd ? { strd: rmt.strd } : rmt.ustrd ? { ustrd: rmt.ustrd } : null };
  return uit;
}
// wv1917: zei het stuk "al betaald" zonder dat de bank het liet zien (kern ZEGT_BETAALD/ZEGT_BETAALD_UBL in de besluitrij van de betaalwijze)?
function zegtBetaald(fdb, id) {
  return !!fdb.db.prepare("SELECT 1 FROM besluit WHERE factuur = ? AND stap = 'betaalwijze' AND toelichting LIKE '%al betaald, niet gevonden in de bank' LIMIT 1").get(id);
}
function sepaBetaalInfo(fdb, f, lev, ctx, vandaag) {
  const b = sepaBeoordeel(fdb, f, lev, ctx, vandaag, null);
  return { betaal_op: f.betaal_op || null, uitvoer: b.uitvoer.datum, uitvoer_bron: b.uitvoer.bron, batch_reden: b.reden,
    waarschuwingen: b.waarschuwingen.map((c) => ({ code: c, tekst: SEPA_WAARSCHUWING[c] })), sepa_naam: b.regel ? b.regel.naam : null,
    sepa_omschrijving: b.regel && b.regel.rmt ? (b.regel.rmt.strd ? b.regel.rmt.strd.ref : b.regel.rmt.ustrd) : null,
    eerder_in_batch: b.eerder ? { msg_id: b.eerder.msg_id, wanneer: b.eerder.wanneer, uitvoerdatum: b.eerder.uitvoerdatum } : null };
}
function sepaOverzicht(fdb, nu) {
  const g = S.grenzen(dagAmsterdam(nu));
  const rek = sepaRekeningen(fdb).map((k) => ({ id: k.id, entiteit: k.entiteit, rekening: eind4(k.iban), bank: k.bank }));
  const batches = fdb.db.prepare('SELECT b.*, (SELECT count(*) FROM sepa_regel r JOIN factuur f ON f.id = r.factuur WHERE r.batch = b.id AND ' + SEPA_LOPEND + ') AS nog, ' +
    '(SELECT min(uitvoerdatum) FROM sepa_regel r WHERE r.batch = b.id) AS van, (SELECT max(uitvoerdatum) FROM sepa_regel r WHERE r.batch = b.id) AS tot FROM sepa_batch b ' +
    'WHERE b.wanneer >= ? ORDER BY b.wanneer DESC LIMIT 10').all(nuIso(nu - 60 * 86400000)).map((b) => ({ id: b.id, msg_id: b.msg_id, entiteit: b.entiteit, rekening: eind4(b.dbtr_iban),
    aantal: b.aantal, totaal_centen: b.totaal_centen, wanneer: b.wanneer, van: b.van, tot: b.tot, nog_ingevoerd: b.nog,
    opnieuw_kan: nu - Date.parse(b.wanneer) <= SEPA_OPNIEUW_DAGEN * 86400000 && b.nog === b.aantal, specificatie: specStand(fdb, b.id, nu),
    doorsturen: sepaDoorStand(fdb, b.id) || undefined }));
  return { formaat: S.FORMAAT, vroegst: g.vroegst, uiterst: g.uiterst, rekeningen: rek, batches };
}
// POST betaaldatum { id, datum | null }: de uitvoerdatum voor de batch (null = terug naar de standaard). Alleen de eigenaar (review wv1405 #11).
function betaaldatum(fdb, r, d, nu) {
  eisEigenaar(r);
  const id = vraagId(d, 'id');
  const datum = d.datum === null || d.datum === '' || d.datum === undefined ? null : String(d.datum);
  const vandaag = dagAmsterdam(nu);
  if (datum) { const fout = S.datumFout(datum, vandaag); if (fout) weiger(400, fout); }
  return D.transactie(fdb, function () {
    const f = factuurOf404(fdb, r, id);
    if (!BETAAL_STATUS.includes(f.status) || f.betaalspoor !== 'te_betalen') weiger(409, 'alleen voor een factuur die nog betaald moet worden');
    const lev = leverancierKern(fdb, f.leverancier_id), fl = Object.assign({}, f, { lev_naam: lev ? lev.naam : null });
    if ((f.betaal_op || null) === datum) return { betaal_op: datum, uitvoer: S.uitvoerVoor(fl, vandaag) };
    const wanneer = nuIso(nu);
    const u = fdb.db.prepare("UPDATE factuur SET betaal_op = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND betaalspoor = 'te_betalen'").run(datum, wanneer, f.id);
    if (u.changes !== 1) weiger(409, 'de factuur is intussen gewijzigd');
    D.audit(fdb, { wie: r.wie, wat: 'betaaldatum', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { betaal_op: f.betaal_op || null }, na: { betaal_op: datum }, wanneer });
    return { betaal_op: datum, uitvoer: S.uitvoerVoor(Object.assign(fl, { betaal_op: datum }), vandaag) };
  });
}
function sepaSamenstellen(fdb, r, d, nu) {
  const rekId = vraagId(d, 'rekening');
  const rek = sepaRekeningen(fdb).find((k) => k.id === rekId);
  if (!rek) weiger(409, 'met deze rekening kan geen batch (Privé of geen controle)');
  const lijst = Array.isArray(d.facturen) ? d.facturen.map(String) : null;
  if (!lijst || !lijst.length) weiger(400, 'kies minstens één factuur');
  if (lijst.length > S.MAX_REGELS) weiger(400, 'hooguit ' + S.MAX_REGELS + ' facturen per batch');
  if (lijst.some((x) => !ID_RE.test(x))) weiger(400, 'factuur-id ongeldig');
  if (new Set(lijst).size !== lijst.length) weiger(400, 'een factuur staat er twee keer in');
  // bewust per factuur én waarschuwing ("<id>:<code>"; diffreview ZOU 3): een akkoord op het ene dekt geen ander dat er later bij kwam
  const bewust = new Set(Array.isArray(d.bewust) ? d.bewust.map(String).filter((x) => /^[0-9a-f]{16}:[a-z_]{3,30}$/.test(x)) : []);
  const vandaag = dagAmsterdam(nu), ctx = kernCtx(fdb, nu);
  const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(rek.entiteit);
  const regels = [], geweigerd = [];
  for (const id of lijst) {
    const f = D.factuurVoorKern(fdb, id);
    if (!f || !magFactuur(r, f)) { geweigerd.push({ id, reden: 'factuur niet gevonden' }); continue; }
    const b = sepaBeoordeel(fdb, f, leverancierKern(fdb, f.leverancier_id), ctx, vandaag, rek);
    if (b.reden) { geweigerd.push({ id, reden: b.reden }); continue; }
    const open = b.waarschuwingen.filter((c) => !bewust.has(id + ':' + c));
    if (open.length) { geweigerd.push({ id, reden: 'vraagt een uitdrukkelijke keuze: ' + open.map((c) => SEPA_WAARSCHUWING[c]).join('; '), bewust_nodig: open }); continue; }
    regels.push(Object.assign({ waarschuwingen: b.waarschuwingen.slice().sort() }, b.regel));
  }
  regels.sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0) || a.naam.localeCompare(b.naam, 'nl') || a.factuur.localeCompare(b.factuur));
  const naam = S.tekst(e.naam, 70) || S.tekst(e.naam_kort, 70) || e.sleutel;
  const kop = { initg_naam: naam, dbtr_naam: naam, dbtr_iban: K.ibanNorm(rek.iban), dbtr_bic: S.bicVoor(rek.iban) };
  const kaal = regels.map((x) => ({ factuur: x.factuur, datum: x.datum, centen: x.centen, iban: x.iban, naam: x.naam, rmt: x.rmt }));
  const per = new Map();
  for (const x of kaal) { const p = per.get(x.datum) || { datum: x.datum, aantal: 0, totaal_centen: 0 }; p.aantal++; p.totaal_centen += x.centen; per.set(x.datum, p); }
  const sleutel = regels.length ? S.sha256(S.inhoudSleutel(kop, kaal) + '|' + JSON.stringify(regels.map((x) => [x.factuur, x.waarschuwingen]))) : null;
  return { rek, e, kop, regels: kaal, geweigerd, sleutel,
    overzicht: { rekening: eind4(rek.iban), bank: rek.bank, entiteit: rek.entiteit, aantal: kaal.length, totaal_centen: kaal.reduce((s, x) => s + x.centen, 0),
      vroegste: kaal.length ? kaal[0].datum : null, laatste: kaal.length ? kaal[kaal.length - 1].datum : null, per_datum: [...per.values()],
      regels: regels.map((x) => ({ id: x.factuur, naam: x.naam, rekening: eind4(x.iban), centen: x.centen, datum: x.datum,
        omschrijving: x.rmt ? (x.rmt.strd ? x.rmt.strd.ref + ' (betalingskenmerk)' : x.rmt.ustrd) : null, waarschuwingen: x.waarschuwingen })) } };
}
function sepaBestandNaam(e, vandaag, msgId) { return 'SEPA ' + (S.tekst(e.naam_kort || e.sleutel, 30) || 'batch') + ' ' + vandaag + ' ' + msgId.slice(-8) + '.xml'; }
function sepaBatch(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'een batch maakt David in zijn eigen app');
  if (d.voorbeeld === true) {
    const s = sepaSamenstellen(fdb, r, d, nu);
    return Object.assign({ voorbeeld: true, sleutel: s.sleutel, geweigerd: s.geweigerd }, s.overzicht);
  }
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  return D.transactie(fdb, function () {
    const s = sepaSamenstellen(fdb, r, d, nu);
    if (s.geweigerd.length) weiger(409, 'niet alles kan mee; maak het voorbeeld opnieuw', { geweigerd: s.geweigerd });
    if (!s.sleutel || String(d.sleutel || '') !== s.sleutel) weiger(409, 'de batch is intussen veranderd; maak het voorbeeld opnieuw', { code: 'veranderd' });
    const vandaag = dagAmsterdam(nu), wanneer = nuIso(nu);
    let msgId;
    for (let i = 0; i < 5 && (!msgId || fdb.db.prepare('SELECT 1 FROM sepa_batch WHERE msg_id = ?').get(msgId)); i++) msgId = S.nieuwMsgId(vandaag, D.nieuwId().slice(0, 8));
    const kop = Object.assign({ msg_id: msgId, cre_dt_tm: lokaalTijd(nu) }, s.kop);
    const x = S.xml(kop, s.regels);
    const sha = S.sha256(x.tekst);
    const batchId = D.nieuwId();
    D.voegToe(fdb, 'sepa_batch', { id: batchId, rekening: s.rek.id, entiteit: s.rek.entiteit, formaat: S.FORMAAT, msg_id: msgId, cre_dt_tm: kop.cre_dt_tm,
      initg_naam: kop.initg_naam, dbtr_naam: kop.dbtr_naam, dbtr_iban: kop.dbtr_iban, dbtr_bic: kop.dbtr_bic, aantal: s.regels.length,
      totaal_centen: s.overzicht.totaal_centen, sha256: sha, wie: r.wie, wanneer });
    let positie = 0;
    for (const b of x.blokken) for (const t of b.regels) {
      positie++;
      D.voegToe(fdb, 'sepa_regel', { batch: batchId, factuur: t.factuur, pmtinf_id: b.pmtinf_id, volgnr: b.volgnr, positie, uitvoerdatum: t.datum, centen: t.centen,
        iban: t.iban, naam: S.tekst(t.naam, 70), rmt: t.rmt });
      const u = fdb.db.prepare("UPDATE factuur SET betaalspoor = 'ingevoerd', ingevoerd_door = ?, ingevoerd_op = ?, uitvoer_op = ?, bijgewerkt_op = ?, versie = versie + 1 " +
        "WHERE id = ? AND betaalspoor = 'te_betalen'").run(r.wie, wanneer, t.datum, wanneer, t.factuur);
      if (u.changes !== 1) weiger(409, 'een factuur is intussen gewijzigd; maak het voorbeeld opnieuw', { code: 'veranderd' });
      D.audit(fdb, { wie: r.wie, wat: 'sepa_batch_regel', object_soort: 'factuur', object_id: t.factuur, entiteit: s.rek.entiteit,
        voor: { betaalspoor: 'te_betalen' }, na: { betaalspoor: 'ingevoerd', batch: batchId, uitvoerdatum: t.datum }, wanneer });
    }
    D.audit(fdb, { wie: r.wie, wat: 'sepa_batch', object_soort: 'sepa_batch', object_id: batchId, entiteit: s.rek.entiteit,
      na: { msg_id: msgId, rekening: s.rek.id, rekening_eind: eind4(s.rek.iban), formaat: S.FORMAAT, aantal: s.regels.length,
        per_datum: s.overzicht.per_datum.map((p) => [p.datum, p.aantal]), facturen: s.regels.map((t) => t.factuur), sha256: sha, bewust: Array.isArray(d.bewust) ? d.bewust.length : 0 }, wanneer });
    // wv2465: een batch van Tolgaarde die David hier zelf maakte, krijgt in dezelfde transactie zijn verzendrij (zie sepaDoorReserveer)
    const door = sepaDoorReserveer(fdb, r, { id: batchId, msg_id: msgId, entiteit: s.rek.entiteit }, o.sepaDoor, wanneer);
    return Object.assign({ batch: batchId, msg_id: msgId, bestand: { naam: sepaBestandNaam(s.e, vandaag, msgId), type: 'application/xml', inhoud: x.tekst, sha256: sha }, overzicht: s.overzicht },
      door ? { doorsturen: door } : {}, SEPA_LOS.includes(s.rek.entiteit) ? { los_invoer: true } : {});   // wv2842: server.js zet dan geen specificatie-concept klaar
  });
}
// POST sepa-bestand { batch }: hetzelfde bestand opnieuw (zelfde MsgId en inhoud, byte voor byte; anders 409), binnen 30 dagen. Voor een
// download die misging: upload het niet als de bank hem al heeft (de bank weigert dezelfde MsgId of herkent het bestand). Review wv1405 #2.
function sepaBestand(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'een batch maakt David in zijn eigen app');
  const id = vraagId(d, 'batch');
  const b = fdb.db.prepare('SELECT * FROM sepa_batch WHERE id = ?').get(id);
  if (!b) weiger(404, 'batch niet gevonden');
  if (nu - Date.parse(b.wanneer) > SEPA_OPNIEUW_DAGEN * 86400000) weiger(409, 'deze batch is ouder dan ' + SEPA_OPNIEUW_DAGEN + ' dagen');
  const lopend = Number(fdb.db.prepare('SELECT count(*) AS n FROM sepa_regel r JOIN factuur f ON f.id = r.factuur WHERE r.batch = ? AND ' + SEPA_LOPEND).get(b.id).n);
  if (lopend !== b.aantal) weiger(409, 'niet meer hetzelfde: een betaling uit deze batch is intussen ongedaan gemaakt, in een nieuwe batch gezet of al op de bank gezien; ' +
    'kijk in de bank wat er met deze batch is gebeurd', { code: 'veranderd' });
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  const regels = fdb.db.prepare('SELECT * FROM sepa_regel WHERE batch = ? ORDER BY positie').all(b.id)
    .map((x) => ({ factuur: x.factuur, datum: x.uitvoerdatum, centen: x.centen, iban: x.iban, naam: x.naam, rmt: json(x.rmt, null) }));
  const x = S.xml({ msg_id: b.msg_id, cre_dt_tm: b.cre_dt_tm, initg_naam: b.initg_naam, dbtr_naam: b.dbtr_naam, dbtr_iban: b.dbtr_iban, dbtr_bic: b.dbtr_bic }, regels);
  const sha = S.sha256(x.tekst);
  if (sha !== b.sha256) weiger(409, 'het bestand is niet exact opnieuw te maken; maak geen nieuwe batch voordat je in de bank hebt gekeken');
  const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(b.entiteit) || { sleutel: b.entiteit };
  return D.transactie(fdb, function () {
    D.audit(fdb, { wie: r.wie, wat: 'sepa_bestand_opnieuw', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit, na: { msg_id: b.msg_id, sha256: sha }, wanneer: nuIso(nu) });
    return { batch: b.id, msg_id: b.msg_id, bestand: { naam: sepaBestandNaam(e, b.wanneer.slice(0, 10), b.msg_id), type: 'application/xml', inhoud: x.tekst, sha256: sha } };
  });
}
// ─────────────────────── specificatie per batch voor de boekhouder (wv2025) ───────────────────────

/*
 * wv2025 (David 30-10-2026: "Als we een batch-betaling doen, ziet hij dit als 1 bedrag in Exact Online ... graag een mail met omschrijving
 * welke facturen er in die batch zitten"). Per batch een PDF-specificatie (facturen-specificatie.js: per uitvoerdatum = per afschrijving
 * leverancier, factuurnummer, bedrag en subtotaal; geen btw, geen IBAN van een leverancier) en een Gmail-concept aan de boekhouder. Alleen
 * lezen uit sepa_batch/sepa_regel/factuur (sepa_batch is onveranderlijk); het spoor (aangevraagd, klaar, mislukt, download) staat in de audit
 * (object_soort sepa_batch). Hier geen netwerk: server.js zet het concept klaar via het mailluik en meldt de uitkomst terug. Ontvanger: het
 * afschriftadres van de entiteit, anders het ene afschriftadres dat Facturen kent (de boekhouder); geen of meer dan één = geen concept.
 */
const SPEC_BEZIG_MS = 3 * 60000;   // aangevraagd zonder uitkomst: zo lang "wordt klaargezet", daarna "onbekend: kijk in Gmail"
const SPEC_WAT = ['sepa_specificatie_aangevraagd', 'sepa_specificatie_klaar', 'sepa_specificatie_mislukt'];
function specStand(fdb, id, nu) {
  const a = fdb.db.prepare("SELECT wat, na, wanneer FROM audit WHERE object_soort = 'sepa_batch' AND object_id = ? AND wat IN ('" + SPEC_WAT.join("', '") + "') ORDER BY id DESC LIMIT 1").get(id);
  if (!a) return { status: 'geen' };
  if (a.wat === 'sepa_specificatie_klaar') return { status: 'klaar', op: a.wanneer };
  const na = json(a.na, {}) || {};
  // onzeker = het luik gaf geen bevestiging (time-out, verbroken): misschien staat het concept er toch, dus als "onbekend"
  if (a.wat === 'sepa_specificatie_mislukt') return { status: na.onzeker ? 'onbekend' : 'mislukt', op: a.wanneer, reden: na.reden || null };
  return { status: nu - Date.parse(a.wanneer) < SPEC_BEZIG_MS ? 'bezig' : 'onbekend', op: a.wanneer };
}
function specAan(fdb, entiteit) {
  const e = fdb.db.prepare('SELECT afschrift_doel FROM entiteit WHERE sleutel = ?').get(entiteit);
  if (e && e.afschrift_doel) return e.afschrift_doel;
  const alle = fdb.db.prepare("SELECT DISTINCT afschrift_doel AS a FROM entiteit WHERE afschrift_doel IS NOT NULL AND actief = 1 AND sleutel <> 'prive'").all();
  return alle.length === 1 ? alle[0].a : null;
}
// → { b (sepa_batch + entiteitnaam), s (facturen-specificatie.js maak: g, pdf, sha256, naam, mail) }
function specMaak(fdb, id, nu, stijlVoor) {
  const b = fdb.db.prepare('SELECT b.*, e.naam AS e_naam, e.naam_kort AS e_kort FROM sepa_batch b JOIN entiteit e ON e.sleutel = b.entiteit WHERE b.id = ?').get(id);
  if (!b) weiger(404, 'batch niet gevonden');
  const regels = fdb.db.prepare('SELECT r.positie, r.uitvoerdatum, r.centen, r.naam AS sepa_naam, f.nummer, f.leverancier_naam, l.naam AS lev_naam FROM sepa_regel r ' +
    'JOIN factuur f ON f.id = r.factuur LEFT JOIN leverancier l ON l.id = f.leverancier WHERE r.batch = ? ORDER BY r.positie').all(b.id)
    .map((x) => ({ positie: x.positie, uitvoerdatum: x.uitvoerdatum, centen: x.centen, nummer: x.nummer, leverancier: x.lev_naam || x.leverancier_naam || x.sepa_naam }));
  let stijl = null;
  try { stijl = typeof stijlVoor === 'function' ? stijlVoor(b.entiteit) || null : null; } catch (e) { stijl = null; }   // geen huisstijl = sober
  try {
    return { b, s: SP.maak({ id: b.id, msg_id: b.msg_id, wanneer: b.wanneer, dag: dagAmsterdam(Date.parse(b.wanneer)), entiteit: b.entiteit, entiteit_naam: b.e_naam,
      entiteit_kort: b.e_kort || b.e_naam, rekening_eind: String(b.dbtr_iban).slice(-4), aantal: b.aantal, totaal_centen: b.totaal_centen }, regels,
    { stijl, gemaakt: nuIso(nu), gemaakt_dag: dagAmsterdam(nu) }) };
  } catch (e) { if (e instanceof SP.SpecFout) weiger(409, 'de specificatie klopt niet met de batch (' + e.message + ')', { code: 'spec_klopt_niet' }); throw e; }
}
// POST sepa-specificatie { batch }: de PDF als download (ook voor oudere batches; base64). Het concept zet server.js klaar (specificatieConcept).
function sepaSpecificatie(fdb, r, d, nu, stijlVoor) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'een batch maakt David in zijn eigen app');
  const id = vraagId(d, 'batch');
  const { b, s } = specMaak(fdb, id, nu, stijlVoor);
  return D.transactie(fdb, function () {
    D.audit(fdb, { wie: r.wie, wat: 'sepa_specificatie_download', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit, na: { sha256: s.sha256 }, wanneer: nuIso(nu) });
    return { batch: b.id, bestand: { naam: s.naam, type: 'application/pdf', codering: 'base64', inhoud: s.pdf.toString('base64'), sha256: s.sha256 }, specificatie: specStand(fdb, b.id, nu) };
  });
}
/*
 * Voor server.js: het concept voorbereiden. o = { nu, nogmaals, aanleiding: 'batch' | 'knop' }. Niet twee keer tegelijk (bezig), niet nog eens
 * als er al een staat of misschien al staat, tenzij nogmaals. Geen ontvanger: spoor "mislukt" en { klaar: false, reden }. Anders spoor
 * "aangevraagd" en { aan, onderwerp, bericht, bijlage: { naam, mime, inhoud_base64, sha256 } } (alleen voor de pod, nooit naar de app).
 */
function specificatieConcept(fdb, r, id, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'een batch maakt David in zijn eigen app');
  id = vraagId({ batch: id }, 'batch');
  const nu = o.nu;
  let m;
  try { m = specMaak(fdb, id, nu, o.stijlVoor); }
  catch (e) {
    // review wv2025 ZOU 1: een specificatie die niet klopt met de batch wordt een zichtbaar "niet klaargezet", geen stille weigering
    if (!(e instanceof RouteFout) || !e.extra || e.extra.code !== 'spec_klopt_niet') throw e;
    const bb = fdb.db.prepare('SELECT id, entiteit FROM sepa_batch WHERE id = ?').get(id);
    D.transactie(fdb, () => D.audit(fdb, { wie: r.wie, wat: 'sepa_specificatie_mislukt', object_soort: 'sepa_batch', object_id: bb.id, entiteit: bb.entiteit,
      na: { aanleiding: o.aanleiding || null, reden: 'de specificatie klopt niet met de batch' }, wanneer: nuIso(nu) }));
    return { klaar: false, reden: 'de specificatie klopt niet met de batch' };
  }
  const { b, s } = m;
  const aan = specAan(fdb, b.entiteit);
  return D.transactie(fdb, function () {
    const st = specStand(fdb, b.id, nu);
    if (st.status === 'bezig') weiger(409, 'de specificatie wordt al klaargezet; kijk zo in Gmail bij Concepten', { code: 'bezig' });
    if (!o.nogmaals && st.status === 'klaar') weiger(409, 'er staat al een concept met de specificatie in Gmail', { code: 'al_klaar', op: st.op });
    if (!o.nogmaals && st.status === 'onbekend') weiger(409, 'er is al een concept aangevraagd, maar de bevestiging kwam niet terug; kijk eerst in Gmail bij Concepten', { code: 'misschien_al', op: st.op });
    const wanneer = nuIso(nu);
    if (!aan) {
      D.audit(fdb, { wie: r.wie, wat: 'sepa_specificatie_mislukt', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit,
        na: { aanleiding: o.aanleiding || null, reden: 'geen adres van de boekhouder in Facturen' }, wanneer });
      return { klaar: false, reden: 'geen adres van de boekhouder in Facturen' };
    }
    D.audit(fdb, { wie: r.wie, wat: 'sepa_specificatie_aangevraagd', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit,
      na: { aanleiding: o.aanleiding || null, sha256: s.sha256, nogmaals: !!o.nogmaals }, wanneer });
    return { batch: b.id, aan, onderwerp: s.mail.onderwerp, bericht: s.mail.bericht, bijlage: { naam: s.naam, mime: 'application/pdf', inhoud_base64: s.pdf.toString('base64'), sha256: s.sha256 } };
  });
}
// Voor server.js: de uitkomst van het mailluik. u = { ok, concept_id?, reden? } → het spoor + de stand.
function specificatieUitkomst(fdb, r, id, u, nu) {
  id = vraagId({ batch: id }, 'batch');
  const b = fdb.db.prepare('SELECT id, entiteit FROM sepa_batch WHERE id = ?').get(id);
  if (!b) weiger(404, 'batch niet gevonden');
  return D.transactie(fdb, function () {
    D.audit(fdb, { wie: r.wie, wat: u.ok ? 'sepa_specificatie_klaar' : 'sepa_specificatie_mislukt', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit,
      na: u.ok ? { concept_id: kort(u.concept_id, 60) } : Object.assign({ reden: kort(u.reden || 'het mailluik nam het concept niet aan', 160) }, u.onzeker ? { onzeker: true } : {}), wanneer: nuIso(nu) });
    return { specificatie: specStand(fdb, b.id, nu) };
  });
}
// ─────────────────────── SEPA-batch van Tolgaarde zelf naar nogbetalen@ (wv2465) ───────────────────────

/*
 * wv2465 (David 5-11-2026 ± 12:00: "SEPA batches van Tolgaarde, mogen zodra ik ze aangemaakt heb, automatisch naar
 * nogbetalen@huisartsentolgaarde.nl. Niet als concept, gewoon door."; Ja met verse vingerafdruk 12:21 op de aanvulling van grondwet 1).
 * Cynthia voert de betalingen van Tolgaarde uit vanuit dat postvak. Alleen een batch met database-entiteit tolgaarde die David zelf in zijn
 * app maakte (sepaBatch: eigenaar, app, verse vingerafdruk) krijgt in dezelfde transactie een rij in sepa_verzending ('wacht'); hetzelfde
 * bestand opnieuw downloaden (sepaBestand) maakt er nooit een. server.js verstuurt via AI - Facturen-verzender (bron sepa, het eigen
 * verzendgeheim): één mail aan alleen SEPA_DOOR.aan met het batchbestand (byte-gelijk aan de download: sha256 = sepa_batch.sha256) en de
 * specificatie. De rij gaat vóór de aanroep naar 'verzenden' en nooit terug; geen antwoord = 'onzeker' (nooit opnieuw). Twijfel (batch
 * veranderd, bestand niet exact opnieuw te maken, te lang gewacht, verzender afwijkend, schakelaar op concept) = een Gmail-concept.
 */
const SEPA_DOOR = Object.freeze({ entiteit: 'tolgaarde', aan: 'nogbetalen@huisartsentolgaarde.nl' });
const SEPA_DOOR_MAX_UUR = 36;   // langer gewacht (pod uit, buiten het venster en daarna storing): niet meer "meteen" → concept
const SEPA_DOOR_ZET = ['status', 'reden', 'verzonden_op', 'message_id', 'xml_sha256', 'pdf_sha256'];
const SEPA_DOOR_STATUS = ['wacht', 'verzenden', 'verstuurd', 'onzeker', 'concept_bezig', 'concept', 'concept_mislukt', 'concept_onzeker'];
function sepaDoorAanOk(aan) { return String(aan || '').trim().toLowerCase() === SEPA_DOOR.aan; }
// In de transactie van sepaBatch. modus = 'auto' | 'concept' (server.js); anders, of een andere entiteit: geen rij.
function sepaDoorReserveer(fdb, r, b, modus, wanneer) {
  if (b.entiteit !== SEPA_DOOR.entiteit || (modus !== 'auto' && modus !== 'concept')) return null;
  if (!isEig(r) || r.ingang !== 'app') return null;   // sepaBatch eist dit al; dubbel, want alleen een batch van David zelf
  D.voegToe(fdb, 'sepa_verzending', { batch: b.id, msg_id: b.msg_id, entiteit: b.entiteit, modus, status: 'wacht', aan: SEPA_DOOR.aan, aangemaakt_op: wanneer, bijgewerkt_op: wanneer });
  D.audit(fdb, { wie: r.wie, wat: 'sepa_door_wacht', object_soort: 'sepa_batch', object_id: b.id, entiteit: b.entiteit, na: { modus, aan: SEPA_DOOR.aan }, wanneer });
  return { status: 'wacht', modus, aan: SEPA_DOOR.aan };
}
// Voor de app: { status, op, aan, reden } of null (geen rij: andere entiteit of van vóór wv2465)
function sepaDoorStand(fdb, id) {
  const v = fdb.db.prepare('SELECT status, modus, verzonden_op, bijgewerkt_op, reden FROM sepa_verzending WHERE batch = ?').get(id);
  return v ? { status: v.status, modus: v.modus, op: v.verzonden_op || v.bijgewerkt_op, aan: SEPA_DOOR.aan, reden: v.status === 'verstuurd' ? null : v.reden || null } : null;
}
function sepaDoorOpen(fdb) {
  return fdb.db.prepare("SELECT batch, modus, aangemaakt_op FROM sepa_verzending WHERE status = 'wacht' ORDER BY aangemaakt_op LIMIT 10").all();
}
// review wv2465 MOET 1: een rij die bleef staan op 'verzenden' of 'concept_bezig' (pod gestopt midden in de aanroep) → onzeker, nooit opnieuw
const SEPA_DOOR_HANGT_MIN = 15;
function sepaDoorHangend(fdb, nu) {
  const grens = nuIso(nu - SEPA_DOOR_HANGT_MIN * 60000);
  return fdb.db.prepare("SELECT batch, msg_id, status FROM sepa_verzending WHERE status IN ('verzenden','concept_bezig') AND bijgewerkt_op < ? ORDER BY aangemaakt_op LIMIT 10").all(grens);
}
function sepaDoorMail(b, spec, metXml, metPdf) {
  const van = b.van, tot = b.tot;
  const onderwerp = 'SEPA-batch Tolgaarde ' + b.msg_id + ' — ' + b.aantal + ' betaling' + (b.aantal === 1 ? '' : 'en') + ', ' + SP.eur(b.totaal_centen);
  const bijl = metXml && metPdf ? 'het batchbestand (SEPA-XML, pain.001) en de specificatie per factuur (PDF)' : metXml ? 'het batchbestand (SEPA-XML, pain.001)' : 'de specificatie per factuur (PDF)';
  const bericht = 'Hallo,\n\nHierbij een nieuwe SEPA-batch van Huisartsenpraktijk Tolgaarde om in de bank te uploaden:\n' +
    '- ' + b.aantal + ' betaling' + (b.aantal === 1 ? '' : 'en') + ', samen ' + SP.eur(b.totaal_centen) + '\n' +
    '- van de rekening eindigend op ' + String(b.dbtr_iban).slice(-4) + '\n' +
    '- uitvoer ' + SP.datumNl(van) + (tot && tot !== van ? ' t/m ' + SP.datumNl(tot) : '') + '\n' +
    '- kenmerk ' + b.msg_id + '\n\n' +
    'In de bijlage ' + bijl + '. Controleer in de bank aantal en totaal voordat je ondertekent, en upload dit bestand maar één keer.\n\n' +
    'Deze mail is automatisch verstuurd vanuit de Facturen-app, meteen nadat David de batch maakte.\n\nGroet,\nDavid';
  return { onderwerp, bericht };
}
/*
 * Voor server.js: de rij van 'wacht' naar 'verzenden' (actie versturen) of 'concept_bezig' (concept), in één transactie met alle toetsen.
 * o = { nu, actie: 'versturen' | 'concept', reden?, stijlVoor }. Een toets die faalt maakt van versturen een concept (met reden).
 * → { batch, actie, aan, ref, onderwerp, bericht, bijlagen: [{ naam, mime, bytes, sha256 }], reden } of null (rij niet meer op 'wacht').
 */
function sepaDoorVoorbereid(fdb, id, o) {
  id = vraagId({ batch: id }, 'batch');
  const nu = o.nu;
  return D.transactie(fdb, function () {
    const v = fdb.db.prepare('SELECT * FROM sepa_verzending WHERE batch = ?').get(id);
    if (!v || v.status !== 'wacht') return null;
    const b = fdb.db.prepare('SELECT b.*, (SELECT min(uitvoerdatum) FROM sepa_regel r WHERE r.batch = b.id) AS van, (SELECT max(uitvoerdatum) FROM sepa_regel r WHERE r.batch = b.id) AS tot ' +
      'FROM sepa_batch b WHERE b.id = ?').get(id);
    let actie = o.actie === 'versturen' && v.modus === 'auto' ? 'versturen' : 'concept';
    let reden = o.actie === 'versturen' && v.modus !== 'auto' ? 'de pod staat op concept' : o.reden || null;
    const twijfel = (t) => { if (actie === 'versturen') { actie = 'concept'; reden = t; } else if (!reden) reden = t; };
    if (!b || b.entiteit !== SEPA_DOOR.entiteit || b.msg_id !== v.msg_id || v.entiteit !== SEPA_DOOR.entiteit) twijfel('de batch hoort niet bij Tolgaarde of past niet bij de rij');
    if (!sepaDoorAanOk(v.aan)) twijfel('ander adres dan nogbetalen@');
    if (nu - Date.parse(v.aangemaakt_op) > SEPA_DOOR_MAX_UUR * 3600000) twijfel('de batch wachtte langer dan ' + SEPA_DOOR_MAX_UUR + ' uur');
    const bijlagen = [];
    let xmlSha = null, pdfSha = null;
    if (b) {
      const lopend = Number(fdb.db.prepare('SELECT count(*) AS n FROM sepa_regel r JOIN factuur f ON f.id = r.factuur WHERE r.batch = ? AND ' + SEPA_LOPEND).get(b.id).n);
      if (lopend !== b.aantal) twijfel('een betaling uit de batch is intussen veranderd');
      const regels = fdb.db.prepare('SELECT * FROM sepa_regel WHERE batch = ? ORDER BY positie').all(b.id)
        .map((x) => ({ factuur: x.factuur, datum: x.uitvoerdatum, centen: x.centen, iban: x.iban, naam: x.naam, rmt: json(x.rmt, null) }));
      let x = null;
      try { x = S.xml({ msg_id: b.msg_id, cre_dt_tm: b.cre_dt_tm, initg_naam: b.initg_naam, dbtr_naam: b.dbtr_naam, dbtr_iban: b.dbtr_iban, dbtr_bic: b.dbtr_bic }, regels); } catch (e) { x = null; }
      if (x && S.sha256(x.tekst) === b.sha256) {
        const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(b.entiteit) || { sleutel: b.entiteit };
        xmlSha = b.sha256;
        bijlagen.push({ naam: sepaBestandNaam(e, b.wanneer.slice(0, 10), b.msg_id), mime: 'application/xml', bytes: Buffer.from(x.tekst, 'utf8'), sha256: xmlSha });
      } else twijfel('het batchbestand is niet exact opnieuw te maken; stuur het gedownloade bestand zelf mee');
      try {
        const m = specMaak(fdb, b.id, nu, o.stijlVoor);
        pdfSha = m.s.sha256;
        bijlagen.push({ naam: m.s.naam, mime: 'application/pdf', bytes: m.s.pdf, sha256: pdfSha });
      } catch (e) { if (!(e instanceof RouteFout)) throw e; twijfel('de specificatie klopt niet met de batch'); }
    }
    if (actie === 'versturen' && bijlagen.length !== 2) twijfel('niet allebei de bijlagen');
    const naar = actie === 'versturen' ? 'verzenden' : 'concept_bezig', wanneer = nuIso(nu);
    const u = fdb.db.prepare('UPDATE sepa_verzending SET status = ?, reden = ?, xml_sha256 = ?, pdf_sha256 = ?, bijgewerkt_op = ? WHERE batch = ? AND status = ?')
      .run(naar, reden ? kort(reden, 300) : null, xmlSha, pdfSha, wanneer, id, 'wacht');
    if (Number(u.changes) !== 1) return null;
    D.audit(fdb, { wie: 'pod (sepa-doorsturen)', wat: 'sepa_door_' + naar, object_soort: 'sepa_batch', object_id: id, entiteit: v.entiteit,
      voor: { status: 'wacht' }, na: { aan: v.aan, xml_sha256: xmlSha, pdf_sha256: pdfSha, reden: reden || null }, wanneer });
    if (!b) return { batch: id, actie, aan: v.aan, ref: v.msg_id, onderwerp: 'SEPA-batch Tolgaarde ' + v.msg_id, bericht: 'Batch niet gevonden.', bijlagen: [], reden };
    const m = sepaDoorMail(b, null, !!xmlSha, !!pdfSha);
    return { batch: id, actie, aan: v.aan, ref: v.msg_id, onderwerp: m.onderwerp, bericht: m.bericht, bijlagen, reden };
  });
}
// Voor server.js: de stap na de aanroep. van → naar met velden (status-overgangen bewaakt de trigger). → true als de rij zo stond.
function sepaDoorUitkomst(fdb, id, van, naar, velden, nu) {
  id = vraagId({ batch: id }, 'batch');
  if (!SEPA_DOOR_STATUS.includes(naar)) weiger(400, 'status ongeldig');
  const z = Object.assign({}, velden || {}, { status: naar });
  const k = Object.keys(z).filter((x) => SEPA_DOOR_ZET.includes(x));
  return D.transactie(fdb, function () {
    const u = fdb.db.prepare('UPDATE sepa_verzending SET ' + k.map((x) => x + ' = ?').join(', ') + ', bijgewerkt_op = ? WHERE batch = ? AND status = ?')
      .run(...k.map((x) => (z[x] == null ? null : x === 'reden' ? kort(z[x], 300) : String(z[x]).slice(0, 80))), nuIso(nu), id, van);
    if (Number(u.changes) !== 1) return false;
    const v = fdb.db.prepare('SELECT entiteit, aan FROM sepa_verzending WHERE batch = ?').get(id);
    D.audit(fdb, { wie: 'pod (sepa-doorsturen)', wat: 'sepa_door_' + naar, object_soort: 'sepa_batch', object_id: id, entiteit: v.entiteit,
      voor: { status: van }, na: { aan: v.aan, message_id: z.message_id || null, reden: z.reden ? kort(z.reden, 160) : null }, wanneer: nuIso(nu) });
    return true;
  });
}
// ─────────────────────── betaalverzoek naar Cynthia (nogbetalen@, wv3369) ───────────────────────

/*
 * wv3369 (David 19-11-2026 12:17: "Wij zetten geen betalingen meer klaar. Alles wat normaal klaargezet zou worden als betaling, zetten we nu
 * als verzenden naar Cynthia (nogbetalen@huisartsentolgaarde.nl) ... DIRECT naar haar (dus niet als concept!) ... zonder aanhef, kort en
 * krachtig: 'NOG BETALEN - Groenhouten'"; Ja met verse vingerafdruk 12:58, vraag-id 44356c0a; registerrij nogbetalen-cynthia). Ontwerp:
 * 01_Ontwikkeling/Facturen naar Cynthia - nogbetalen (ontwerp 19-11-2026). Fase 1: na Bevestigen met betaalwijze zelf (betaalspoor te_betalen)
 * van een zakelijke entiteit, niet alleen-eigenaar, geen creditnota, komt er in dezelfde transactie een rij in betaal_verzending ('wacht',
 * verstuur_na = die van de boekhouder-opdracht: tot dan kan David terugdraaien en vervalt de rij). server.js verstuurt via AI - Facturen-
 * verzender bron nogbetalen (eigen verzendgeheim): één mail aan alleen NOGBETALEN.aan, met de factuur als bijlage (vers van schijf, op sha256),
 * twijfel als LET OP-regel (K.letOp). De rij gaat vóór de aanroep naar 'verzenden' en nooit terug; geen antwoord = 'onzeker' (nooit opnieuw);
 * zeker niet verstuurd = 'mislukt' (geen automatische herkansing, Fable-review facturen-kern M1). Geen Gmail-concept als terugval.
 * Kenmerk van patiëntgegevens (grondwet 3): geen bijlage en geen omschrijving. Al betaald (bankkoppeling, creditcard, PayPal): geen mail.
 */
const NOGBETALEN = Object.freeze({ aan: 'nogbetalen@huisartsentolgaarde.nl', per_dag: 25, max_uur: 36, hangt_min: 15, iban_dagen: 45, iban_min: 2 });
const NB_STATUS = ['wacht', 'verzenden', 'verstuurd', 'onzeker', 'mislukt', 'vervallen'];
const NB_ZET = ['status', 'reden', 'verzonden_op', 'message_id'];
function nbAanOk(aan) { return String(aan || '').trim().toLowerCase() === NOGBETALEN.aan; }
// Hoort deze factuur (D.factuurVoorKern) nu (nog) bij Cynthia? → null of de reden waarom niet (zonder inhoud).
/*
 * wv3911 (besluitenpagina nr 23 = C08, David Ja 22-11 18:20; Fable-review facturen-bank M1): hangt deze factuur aan een creditcard- of
 * PayPal-betaling, dan is hij al betaald: niet in een SEPA-batch en niet naar Cynthia (nogbetalen@). → null | { bron, reden }. De reden noemt
 * de regel (bron, datum, bij wie, bedrag), zodat David een verkeerde koppeling herkent. Uitweg: "Toch betalen" (kaartTochBetalen) legt een
 * besluit vast; daarna houdt deze toets hem niet meer tegen (de koppeling zelf blijft staan). Codex-review MOET 1: het besluit geldt alleen
 * voor de koppelingen die er toen lagen; een kaart- of PayPal-regel die later (koppeling_op nieuwer) aan de factuur hangt, houdt hem weer tegen.
 * Zelfde regel in het vangnet onbetaald (facturen-kaart.js).
 */
function kaartPaypalBetaald(fdb, factuurId) {
  const toch = fdb.db.prepare("SELECT max(wanneer) AS w FROM besluit WHERE factuur = ? AND stap = 'kaart_paypal' AND veld = 'toch_betalen' AND waarde = '1'").get(factuurId).w;
  if (toch) {
    const laatst = fdb.db.prepare('SELECT max(t) AS t FROM (SELECT coalesce(koppeling_op, aangemaakt_op) AS t FROM kaart_regel WHERE factuur = ? ' +
      'UNION ALL SELECT coalesce(koppeling_op, aangemaakt_op) FROM paypal_regel WHERE factuur = ?)').get(factuurId, factuurId).t;
    if (!laatst || String(toch) > String(laatst)) return null;
  }
  const k = fdb.db.prepare("SELECT transactiedatum AS datum, coalesce(nullif(trim(handelaar), ''), omschrijving) AS wie, bedrag_centen AS c FROM kaart_regel WHERE factuur = ? ORDER BY transactiedatum, id LIMIT 1").get(factuurId);
  const p = k ? null : fdb.db.prepare('SELECT datum, tegenpartij AS wie, -bedrag_centen AS c, valuta FROM paypal_regel WHERE factuur = ? ORDER BY datum, id LIMIT 1').get(factuurId);
  const x = k || p;
  if (!x) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x.datum || ''));
  const n = Math.abs(Number(x.c) || 0);
  const bedrag = (p && p.valuta && p.valuta !== 'EUR' ? p.valuta + ' ' : '€ ') + String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(n % 100).padStart(2, '0');
  const delen = [k ? 'creditcard' : 'PayPal', m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : null, kort(String(x.wie || '').replace(/\s+/g, ' ').trim(), 40) || null, bedrag].filter(Boolean);
  return { bron: k ? 'kaart' : 'paypal', reden: 'al betaald via kaart/PayPal (' + delen.join(', ') + ')' };
}
/*
 * wv3914 (nr 195 = 2C95 b): bewijs voor "al betaald" bij Beoordelen. 1) een gekoppelde kaart- of PayPal-regel (kaartPaypalBetaald); 2) een nog
 * losse regel (de koppeling loopt pas bij het volgende kaartoverzicht of de PayPal-ronde) met hetzelfde bedrag rond de factuurdatum, die met
 * de koppelregel van de kaart (CC.zoekFactuur: zelfde bedrag, -5..+10 dagen, leverancier of naam, precies één factuur) precies déze factuur
 * vindt — en er moet precies één zo'n regel zijn. Twee gelijke bedragen (twee facturen of twee regels) = geen voorstel. Alleen lezen.
 * → { bron: 'kaart'|'paypal', regel, gekoppeld } of null.
 */
/*
 * wv3973 (besluit 2C57): een bon die de bonjacht vond bij een post van de lijst van de boekhouder. Het bewijs is de bankregel van die post
 * (zelfde entiteit, bedrag op de cent). Zit er een betaaldienst tussen (PayPal), dan koppelt de PayPal-ronde zelf; dan alleen de regel.
 * → { bron: 'bank', regel, gekoppeld: false, transactie?, entiteit } of null.
 */
function bonjachtBewijs(fdb, f) {
  let x;
  try {
    x = fdb.db.prepare("SELECT r.transactie, r.invoer, r.datum, t.boekdatum, t.bedrag_centen, t.entiteit, e.naam_kort, e.naam FROM bonjacht_regel r " +
      "JOIN bank_transactie t ON t.id = r.transactie AND t.verwijderd_op IS NULL LEFT JOIN entiteit e ON e.sleutel = t.entiteit " +
      "WHERE r.factuur = ? AND r.status = 'gevonden' ORDER BY r.id DESC LIMIT 1").get(f.id);
  } catch (e) { return null; }
  if (!x) return null;
  // review MOET 1: alleen als het bedrag op de factuur (nu) op de cent de bankbetaling is, in euro, bij dezelfde entiteit
  if (!Number.isSafeInteger(f.incl) || f.incl !== -Number(x.bedrag_centen) || (f.valuta || 'EUR') !== 'EUR' || (f.entiteit && f.entiteit !== x.entiteit)) return null;
  const inv = json(x.invoer, {}) || {};
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x.boekdatum || ''));
  const n = Math.abs(Number(x.bedrag_centen) || 0);
  const bedrag = '€ ' + String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(n % 100).padStart(2, '0');
  const via = inv.achter ? 'via PayPal' + (inv.achter.partij ? ' (' + kort(inv.achter.partij, 40) + ')' : '') : null;
  const regel = ['bank ' + (m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : ''), kort(x.naam_kort || x.naam || x.entiteit, 40), via, bedrag, 'post op de lijst van de boekhouder'].filter(Boolean).join(', ');
  return { bron: 'bank', regel, gekoppeld: false, transactie: inv.achter ? null : x.transactie, entiteit: x.entiteit };
}
function alBetaaldBewijs(fdb, f) {
  if (!f || !f.id || K.isCreditnota(f) || !Number.isSafeInteger(f.incl) || f.incl <= 0) return null;
  const kp = kaartPaypalBetaald(fdb, f.id);
  if (kp) return { bron: kp.bron, regel: kp.reden.replace(/^al betaald via kaart\/PayPal \((.*)\)$/, '$1'), gekoppeld: true };
  const bj = bonjachtBewijs(fdb, f);   // wv3973
  if (bj) return bj;
  const fd = /^\d{4}-\d{2}-\d{2}$/.test(String(f.factuurdatum || '')) ? f.factuurdatum : null;
  if (!CC || !fd) return null;
  const van = K.plusDagen(fd, -6), tot = K.plusDagen(fd, 11);
  const kaart = fdb.db.prepare("SELECT * FROM kaart_regel WHERE soort = 'transactie' AND factuur IS NULL AND factuur_archief IS NULL AND (bedrag_centen = ? OR bedrag_orig_centen = ?) " +
    'AND substr(transactiedatum, 1, 10) BETWEEN ? AND ?').all(f.incl, f.incl, van, tot).map((x) => ({ bron: 'kaart', r: x, wie: x.handelaar || x.omschrijving, datum: x.transactiedatum, c: x.bedrag_orig_centen && x.valuta_orig && x.valuta_orig !== 'EUR' ? x.bedrag_orig_centen : x.bedrag_centen, valuta: x.valuta_orig && x.valuta_orig !== 'EUR' ? x.valuta_orig : 'EUR' }));
  const pp = fdb.db.prepare("SELECT * FROM paypal_regel WHERE status = 'S' AND bedrag_centen = ? AND valuta = 'EUR' AND factuur IS NULL AND factuur_archief IS NULL AND substr(datum, 1, 10) BETWEEN ? AND ?")
    .all(-f.incl, van, tot).filter((x) => /^T00\d\d$/.test(String(x.event_code || '')))
    .map((x) => ({ bron: 'paypal', r: { soort: 'transactie', omschrijving: x.tegenpartij || '', handelaar: x.tegenpartij || '', land: null, transactiedatum: String(x.datum).slice(0, 10),
      bedrag_centen: -x.bedrag_centen, valuta_orig: null, bedrag_orig_centen: -x.bedrag_centen, leverancier: x.leverancier }, wie: x.tegenpartij, datum: x.datum, c: -x.bedrag_centen, valuta: 'EUR' }));
  const regels = kaart.concat(pp);
  if (!regels.length) return null;
  const levs = fdb.db.prepare('SELECT id, naam FROM leverancier').all();
  const bezet = new Set(fdb.db.prepare('SELECT factuur AS f FROM kaart_regel WHERE factuur IS NOT NULL UNION SELECT factuur_archief FROM kaart_regel WHERE factuur_archief IS NOT NULL ' +
    'UNION SELECT factuur FROM paypal_regel WHERE factuur IS NOT NULL UNION SELECT factuur_archief FROM paypal_regel WHERE factuur_archief IS NOT NULL').all().map((x) => x.f));
  const treffers = [];
  for (const x of regels) {
    const bedragen = [x.r.bedrag_centen, x.r.bedrag_orig_centen].filter((b) => Number.isSafeInteger(b));
    const ph = bedragen.map(() => '?').join(', ');
    const kand = fdb.db.prepare("SELECT id, 'factuur' AS bron, leverancier, leverancier_naam, factuurdatum, incl, valuta FROM factuur WHERE soort = 'factuur' AND incl IN (" + ph + ')').all(...bedragen)
      .concat(fdb.db.prepare("SELECT id, 'archief' AS bron, NULL AS leverancier, leverancier_naam, factuurdatum, incl, valuta FROM factuur_archief WHERE incl IN (" + ph + ')').all(...bedragen))
      .filter((k) => !bezet.has(k.id));
    let lev = x.r.leverancier || null;
    if (!lev) { const z = CC.zoekLeverancier(x.r, levs); if (z.leverancier) lev = z.leverancier.id; }
    const hit = CC.zoekFactuur(x.r, lev, kand);
    if (hit && hit.bron === 'factuur' && hit.id === f.id) treffers.push(x);
  }
  if (treffers.length !== 1) return null;
  const x = treffers[0];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x.datum || ''));
  const n = Math.abs(Number(x.c) || 0);
  const bedrag = (x.valuta !== 'EUR' ? x.valuta + ' ' : '€ ') + String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(n % 100).padStart(2, '0');
  const regel = [x.bron === 'kaart' ? 'creditcard' : 'PayPal', m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : null, kort(String(x.wie || '').replace(/\s+/g, ' ').trim(), 40) || null, bedrag].filter(Boolean).join(', ');
  return { bron: x.bron, regel, gekoppeld: false };
}
/*
 * wv3911: POST kaart-toch-betalen { id, versie? }: de kaart- of PayPal-koppeling klopt niet, de factuur moet toch betaald worden. Alleen David in
 * zijn eigen app; alleen voor een bevestigde factuur op te_betalen die door kaartPaypalBetaald wordt tegengehouden. Legt een besluit (mens) en een
 * auditrij vast; verstuurt niets: daarna verschijnt de gewone knop Naar Cynthia (met verse vingerafdruk) of kan hij in een batch.
 */
function kaartTochBetalen(fdb, r, d, nu) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'toch betalen kiest David in zijn eigen app');
  const id = vraagId(d, 'id');
  return D.transactie(fdb, function () {
    const f = D.factuurVoorKern(fdb, factuurOf404(fdb, r, id).id);
    if (d.versie !== undefined && d.versie !== f.versie) weiger(409, 'de factuur is intussen gewijzigd; laad de lijst opnieuw', { versie: f.versie });
    if (!ONDERWEG.includes(f.status) || f.betaalspoor !== 'te_betalen') weiger(409, 'alleen voor een bevestigde factuur die nog betaald moet worden');
    const kp = kaartPaypalBetaald(fdb, f.id);
    if (!kp) weiger(409, 'deze factuur hangt niet (meer) aan een kaart- of PayPal-betaling');
    const wanneer = nuIso(nu);
    besluitRij(fdb, f.id, K.besluit('kaart_paypal', 'toch_betalen', '1', 'mens', kort('koppeling klopt niet, toch betalen: ' + kp.reden, 480)), r.wie, wanneer);
    D.audit(fdb, { wie: r.wie, wat: 'kaart_paypal_toch_betalen', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { tegengehouden: kp.reden }, na: { toch_betalen: true }, wanneer });
    return { factuur: f.id, toch_betalen: true };
  });
}
function nbNiet(fdb, f) {
  if (!f) return 'factuur ontbreekt';
  if (!f.entiteit) return 'nog geen administratie gekozen';   // wv4769: leeg is geen privé
  if (f.entiteit === 'prive') return 'Privé, die betaal je zelf';   // wv4769 (David 12-12-2026)
  // wv4660 (David 7-12-2026 13:39): een administratie die David zelf betaalt (entiteit.zelf_betalen, SEL) gaat nooit naar Cynthia; ook geen herinnering
  const ez = fdb.db.prepare('SELECT naam, naam_kort, zelf_betalen FROM entiteit WHERE sleutel = ?').get(f.entiteit);
  if (!ez) return 'administratie onbekend';
  if (ez.zelf_betalen !== 0) return (ez.naam_kort || ez.naam) + ' betaal je zelf';
  if (f.alleen_eigenaar) return 'alleen voor de eigenaar';
  if (K.isCreditnota(f)) return 'creditnota: niets te betalen';
  if (!ONDERWEG.includes(f.status) || !f.bevestigd_op) return 'niet (meer) bevestigd';
  if (f.betaalspoor !== 'te_betalen') return f.betaalspoor === 'betaald_gezien' ? 'al betaald gezien op de bank' : 'staat niet meer op te betalen (' + f.betaalspoor + ')';
  const kp = kaartPaypalBetaald(fdb, f.id);   // wv3911 (C08): met de regel erbij, en "Toch betalen" als uitweg
  if (kp) return kp.reden;
  if (fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j) return 'er is al een bankbetaling aan gekoppeld';
  if (heeftKwijt(fdb, f.id)) return KWIJT_REDEN;   // wv3913 (C57)
  return null;
}
// Kenmerk van patiëntgegevens (zelfde eisen als D.factuurTwijfel): op de factuur of een stuk, of de patiëntregel legde niet positief 'geen
// kenmerk' vast, of een Intake-stuk zonder vastgelegd 'niet mogelijk medisch'. Dan geen bijlage en geen omschrijving.
function nbPatient(fdb, f) {
  if (f.patientkenmerk) return true;
  const docs = fdb.db.prepare('SELECT patientkenmerk FROM document WHERE id IN (?, ?)').all(f.document_id, f.ubl_document_id || f.document_id);
  if (!docs.length || docs.some((d) => d.patientkenmerk)) return true;
  const pk = fdb.db.prepare("SELECT waarde FROM besluit WHERE factuur = ? AND stap = 'patientkenmerk' AND veld = 'patientkenmerk'").all(f.id).map((b) => String(b.waarde));
  if (!pk.length || pk.some((w) => w !== '0')) return true;
  const bron = f.bericht ? fdb.db.prepare('SELECT b.soort FROM bericht be JOIN bron b ON b.id = be.bron WHERE be.id = ?').get(f.bericht) : null;
  if (bron && bron.soort === 'intake') {
    const mm = fdb.db.prepare("SELECT waarde FROM besluit WHERE factuur = ? AND stap = 'herkomst' AND veld = 'mogelijk_medisch'").all(f.id).map((b) => String(b.waarde));
    if (!mm.length || mm.some((w) => w !== '0')) return true;
  }
  return false;
}
/*
 * De feiten voor K.letOp, op de rij in de database. iban_zwak (Fable-review facturen-bank H3): het IBAN is alleen uit de bankhistorie bekend
 * (niet nagebeld, niet bij de leverancier vastgelegd, niet uit het archief) met minder dan 2 afschrijvingen of korter dan 45 dagen, of er staat
 * een open onbekend_iban-signaal op de leverancier. De poort zelf verandert hier niet (box #fable-review-1911). Open signalen op de factuur
 * gaan mee, behalve dubbel_betaald: daar staan nu valse signalen open (facturen-bank H1); eerst herijken.
 */
function nbFeiten(fdb, f, nu, rijId) {
  const ctx = kernCtx(fdb, nu), vandaag = dagAmsterdam(nu);
  const lev = leverancierKern(fdb, f.leverancier_id);
  const b = sepaBeoordeel(fdb, f, lev, ctx, vandaag, null);
  const zonder = nbPatient(fdb, f);
  const iban = K.ibanNorm(f.iban);
  let zwak = null;
  if (iban && !f.nagebeld_op && !(lev && (lev.ibans || []).map(K.ibanNorm).includes(iban)) && !ctx.entiteiten.some((e) => e.ibans.map(K.ibanNorm).includes(iban))) {
    const hk = K.ibanHistorieBekend(iban, lev, ctx);
    if (hk && !hk.archief) {
      const h = fdb.db.prepare('SELECT count(*) AS n, min(boekdatum) AS eerst FROM bank_transactie WHERE tegenpartij_iban = ? AND bedrag_centen < 0 AND verwijderd_op IS NULL').get(iban);
      if (Number(h.n) < NOGBETALEN.iban_min || !h.eerst || K.dagenTussen(String(h.eerst).slice(0, 10), vandaag) < NOGBETALEN.iban_dagen) zwak = { sinds: h.eerst || null };
    }
  }
  if (!zwak && f.leverancier_id && fdb.db.prepare("SELECT 1 FROM signaal WHERE status = 'open' AND soort = 'onbekend_iban' AND leverancier = ? LIMIT 1").get(f.leverancier_id)) zwak = { sinds: null };
  const bw = fdb.db.prepare("SELECT waarde, toelichting FROM besluit WHERE factuur = ? AND stap = 'betaalwijze' AND veld = 'betaalwijze'").all(f.id);
  const incasso = bw.some((x) => String(x.waarde) === 'incasso' || /tegenstrijdig|het stuk zegt|noemt incasso|Cynthia kiezen/.test(String(x.toelichting || ''))) ||
    !!(lev && lev.standaard_betaalwijze === 'incasso');
  const controles = Array.isArray(f.controles) ? f.controles : [];
  const docs = fdb.db.prepare('SELECT soort, tekstlaag FROM document WHERE id IN (?, ?)').all(f.document_id, f.ubl_document_id || f.document_id);
  const signalen = fdb.db.prepare("SELECT DISTINCT soort FROM signaal WHERE status = 'open' AND soort <> 'dubbel_betaald' AND EXISTS (SELECT 1 FROM json_each(signaal.facturen) j WHERE j.value = ?)").all(f.id).map((x) => x.soort);
  const let_op = K.letOp({ zonder_bijlage: zonder, iban_zwak: zwak, nagebeld_op: f.nagebeld_op || null, incasso, waarschuwingen: b.waarschuwingen,
    dubbel: !!f.dubbel_van, drempel: controles.some((c) => c && c.ok === false && (c.naam === 'drempel' || c.naam === 'drempel_vast')),
    valuta: f.valuta, scan: !docs.length || docs.some((d) => !(d.soort === 'ubl' || (d.soort === 'pdf' && d.tekstlaag === 1))), signalen,
    toch: nbToch(fdb, f), eerder_cynthia: nbEerder(fdb, f.id, rijId) });
  return { let_op, zonder_bijlage: zonder };
}
/*
 * wv3372: "toch zelf betalen" na een verwachte incasso, of een teruggeboekte betaling, ná het laatste Bevestigen (audit van de signaalknop of de
 * bankronde) → 'incasso' | 'teruggeboekt' | null. De laatste telt.
 */
function nbTochGebeurtenis(fdb, f) {
  return fdb.db.prepare("SELECT wat, wanneer FROM audit WHERE object_soort = 'factuur' AND object_id = ? AND wat IN ('betaalspoor_toch_zelf_betalen','betaalspoor_teruggeboekt') " +
    'AND wanneer >= ? ORDER BY wanneer DESC, id DESC LIMIT 1').get(f.id, String(f.bevestigd_op || '')) || null;
}
function nbToch(fdb, f) {
  const a = nbTochGebeurtenis(fdb, f);
  return !a ? null : a.wat === 'betaalspoor_teruggeboekt' ? 'teruggeboekt' : 'incasso';
}
// Ging deze factuur eerder (een andere rij) al naar Cynthia? → { op, zeker } | null (verstuurd = zeker, onzeker = misschien)
function nbEerder(fdb, factuurId, rijId) {
  const e = fdb.db.prepare("SELECT status, coalesce(verzonden_op, bijgewerkt_op) AS op FROM betaal_verzending WHERE factuur = ? AND id <> ? AND status IN ('verstuurd','onzeker') " +
    "ORDER BY status = 'verstuurd' DESC, aangemaakt_op DESC LIMIT 1").get(factuurId, String(rijId || ''));
  return e ? { op: e.op, zeker: e.status === 'verstuurd' } : null;
}
// Ligt hij bij Cynthia (of gaat hij zo naar haar)? Voor de SEPA-waarschuwing bij_cynthia.
function nbBijCynthia(fdb, factuurId) {
  return !!fdb.db.prepare("SELECT 1 FROM betaal_verzending WHERE factuur = ? AND status IN ('wacht','verzenden','verstuurd','onzeker') LIMIT 1").get(factuurId);
}
/*
 * wv3372: de stand voor de betaallijst en Beoordelen, alleen status en datum (geen mailtekst). De laatste rij telt. knop: 'naar' (nog niet bij
 * Cynthia, of vervallen) | 'opnieuw' (zeker niet verstuurd) | null. Nooit na 'onzeker' (registerrij nogbetalen-cynthia: "nooit opnieuw na een
 * onzekere verzending"), niet als er een rij wacht of verzendt, niet als hij al verstuurd is, en alleen als de schakelaar op auto staat.
 */
function nbStand(fdb, f, nogBetalen) {
  const l = fdb.db.prepare('SELECT status, verstuur_na, verzonden_op, bijgewerkt_op, reden FROM betaal_verzending WHERE factuur = ? ORDER BY aangemaakt_op DESC, volgnummer DESC LIMIT 1').get(f.id);
  const st = l ? l.status : 'geen';
  const op = !l ? null : st === 'wacht' ? l.verstuur_na : st === 'verstuurd' ? (l.verzonden_op || l.bijgewerkt_op) : l.bijgewerkt_op;
  const niet = nbNiet(fdb, f);
  const knop = nogBetalen === 'auto' && !niet && (st === 'geen' || st === 'vervallen' || st === 'mislukt') ? (st === 'mislukt' ? 'opnieuw' : 'naar') : null;
  // wv3911: tegengehouden door een kaart-/PayPal-koppeling → knop Toch betalen (uitweg bij een verkeerde koppeling)
  const toch = !knop && (st === 'geen' || st === 'vervallen' || st === 'mislukt') && f.betaalspoor === 'te_betalen' && ONDERWEG.includes(f.status) && !!kaartPaypalBetaald(fdb, f.id);
  const uit = { status: st, op: op || null, reden: st === 'mislukt' || st === 'vervallen' ? kort(l.reden, 160) : null, knop, niet: knop || st !== 'geen' ? null : niet };
  if (toch) uit.toch_betalen = true;
  return uit;
}
// In de transactie van bevestig. → { status, verstuur_na, let_op } of { niet: reden } (geen rij).
function nbReserveer(fdb, r, factuurId, aanleiding, verstuurNa, nu, wanneer) {
  const f = D.factuurVoorKern(fdb, factuurId);
  const niet = nbNiet(fdb, f);
  if (niet) return { niet };
  const x = nbFeiten(fdb, f, nu);
  const vol = Number(fdb.db.prepare('SELECT coalesce(max(volgnummer), 0) AS n FROM betaal_verzending WHERE factuur = ? AND aanleiding = ?').get(f.id, aanleiding).n) + 1;
  if (vol > 9) return { niet: 'al 9 keer geprobeerd; stuur de factuur zelf door' };   // wv3372: CHECK volgnummer 1–9
  const id = D.nieuwId();
  D.voegToe(fdb, 'betaal_verzending', { id, factuur: f.id, aanleiding, volgnummer: vol, entiteit: f.entiteit, aan: NOGBETALEN.aan, status: 'wacht', verstuur_na: verstuurNa,
    let_op: JSON.stringify(x.let_op), zonder_bijlage: x.zonder_bijlage ? 1 : 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer, bijgewerkt_op: wanneer });
  D.audit(fdb, { wie: r.wie, wat: 'nogbetalen_wacht', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit,
    na: { rij: id, aan: NOGBETALEN.aan, verstuur_na: verstuurNa, let_op: x.let_op.length, zonder_bijlage: x.zonder_bijlage }, wanneer });
  return { status: 'wacht', verstuur_na: verstuurNa, let_op: x.let_op };
}
/*
 * wv3372 (fase 2, ontwerp § 5): knop "Naar Cynthia" (een te_betalen-factuur zonder betaalverzoek, o.a. de drie van vóór 19-11, of na
 * 'vervallen') en "Stuur opnieuw" (na 'mislukt' = zeker niet verstuurd). Alleen David in zijn eigen app, met een verse vingerafdruk, alleen als
 * de schakelaar op auto staat. Nooit na 'onzeker' (registerrij: nooit opnieuw na een onzekere verzending), nooit als er al een rij wacht of
 * verzendt of al verstuurd is. Nieuwe rij aanleiding 'knop' met het volgende volgnummer en verstuur_na = nu (geen bedenktijd: David drukte
 * zelf); de serverronde verstuurt binnen enkele minuten (07–23 uur). Dezelfde poorten als na Bevestigen (nbNiet, trigger, dagplafond).
 */
function naarCynthia(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'naar Cynthia stuurt David in zijn eigen app');
  if (!o || o.nogBetalen !== 'auto') weiger(409, 'naar Cynthia (nogbetalen@) staat nog uit');
  const id = vraagId(d, 'id');
  const vooraf = factuurOf404(fdb, r, id);
  if (d.versie !== undefined && d.versie !== vooraf.versie) weiger(409, 'de factuur is intussen gewijzigd; laad de lijst opnieuw', { versie: vooraf.versie });
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  return D.transactie(fdb, function () {
    const f = D.factuurVoorKern(fdb, factuurOf404(fdb, r, id).id);
    const niet = nbNiet(fdb, f);
    if (niet) weiger(409, 'niet naar Cynthia: ' + niet);
    const l = fdb.db.prepare('SELECT status FROM betaal_verzending WHERE factuur = ? ORDER BY aangemaakt_op DESC, volgnummer DESC LIMIT 1').get(f.id);
    if (fdb.db.prepare("SELECT 1 FROM betaal_verzending WHERE factuur = ? AND status IN ('wacht','verzenden') LIMIT 1").get(f.id)) weiger(409, 'het betaalverzoek is al onderweg naar Cynthia');
    if (l && l.status === 'verstuurd') weiger(409, 'deze factuur ligt al bij Cynthia');
    if (l && l.status === 'onzeker') weiger(409, 'niet zeker of het vorige betaalverzoek aankwam; kijk in Gmail bij Verzonden. Opnieuw sturen doet de pod niet.');
    const wanneer = nuIso(nu);
    const x = nbReserveer(fdb, r, f.id, 'knop', wanneer, nu, wanneer);
    if (x.niet) weiger(409, 'niet naar Cynthia: ' + x.niet);
    return { factuur: f.id, nogbetalen: x, cynthia: nbStand(fdb, D.factuurVoorKern(fdb, f.id), o.nogBetalen), opnieuw: !!(l && l.status === 'mislukt') };
  });
}
/*
 * wv3372: na "Toch zelf betalen" (signaal incasso niet gezien) en na "Opnieuw betalen" bij een terugboeking: de factuur staat weer op te_betalen,
 * dus een betaalverzoek met aanleiding 'toch_zelf' (LET OP via nbToch). In de transactie van de signaalknop (David). Stil overslaan als de
 * schakelaar uit staat, er al een rij wacht/verzendt, de laatste rij onzeker is, of de factuur niet (meer) bij Cynthia hoort: de betaallijst laat
 * dan de stand zien en zo nodig de knop.
 */
function nbTochZelf(fdb, r, factuurId, nu, o) {
  if (!o || o.nogBetalen !== 'auto' || !isEig(r)) return null;
  const f = D.factuurVoorKern(fdb, factuurId);
  if (!f || f.betaalspoor !== 'te_betalen' || nbNiet(fdb, f)) return null;
  if (fdb.db.prepare("SELECT 1 FROM betaal_verzending WHERE factuur = ? AND status IN ('wacht','verzenden') LIMIT 1").get(f.id)) return null;
  const l = fdb.db.prepare('SELECT status, aangemaakt_op FROM betaal_verzending WHERE factuur = ? ORDER BY aangemaakt_op DESC, volgnummer DESC LIMIT 1').get(f.id);
  if (l && l.status === 'onzeker') return null;
  // Codex-review MOET 1: hooguit één betaalverzoek per terugboeking of keuze "toch zelf". Er moet een spoorwissel (audit) zijn die nieuwer is dan
  // de laatste rij; een tweede signaal over dezelfde terugboeking (spoor stond al op te_betalen, geen nieuwe audit) maakt dus geen tweede mail.
  const g = nbTochGebeurtenis(fdb, f);
  if (!g || (l && String(l.aangemaakt_op) >= String(g.wanneer))) return null;
  const wanneer = nuIso(nu);
  const x = nbReserveer(fdb, r, f.id, 'toch_zelf', wanneer, nu, wanneer);
  return x.niet ? null : x;
}
function nbOpen(fdb, nu) {
  return fdb.db.prepare("SELECT id, factuur, aangemaakt_op FROM betaal_verzending WHERE status = 'wacht' AND verstuur_na <= ? ORDER BY verstuur_na, aangemaakt_op LIMIT 30").all(nuIso(nu));
}
function nbHangend(fdb, nu) {
  return fdb.db.prepare("SELECT id, factuur FROM betaal_verzending WHERE status = 'verzenden' AND bijgewerkt_op < ? ORDER BY aangemaakt_op LIMIT 10").all(nuIso(nu - NOGBETALEN.hangt_min * 60000));
}
function nbBijlage(fdb, f) {
  const docs = [f.document_id, f.ubl_document_id].filter(Boolean).map((id) => fdb.db.prepare('SELECT naam, mime, sha256, soort FROM document WHERE id = ?').get(id)).filter(Boolean);
  const d = docs.find((x) => x.soort === 'pdf') || docs.find((x) => x.soort === 'ubl');
  if (!d) return { fout: 'geen PDF of UBL om mee te sturen' };
  let bytes;
  try { bytes = D.stukLees(fdb, d.sha256); } catch (e) { return { fout: 'stuk ontbreekt of is beschadigd' }; }
  if (!bytes || D.sha256(bytes) !== d.sha256) return { fout: 'stuk komt niet overeen met zijn sha256' };
  const ext = d.soort === 'pdf' ? '.pdf' : '.xml';
  if (ext === '.pdf' && bytes.slice(0, 4).toString('latin1') !== '%PDF') return { fout: 'de PDF begint niet met %PDF' };
  const stam = String(d.naam || 'factuur').replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[\u0000-\u001f\u007f<>:"\/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'factuur';
  return { naam: stam + ext, mime: ext === '.pdf' ? 'application/pdf' : 'application/xml', bytes, sha256: d.sha256 };
}
/*
 * Voor server.js: de rij van 'wacht' naar 'verzenden', in één transactie met alle toetsen en het dagplafond. o = { nu, proef? }.
 * → null (rij niet meer op 'wacht') | { id, actie: 'plafond' } (blijft wacht) | { id, actie: 'niet', status, reden } (vervallen of mislukt, zonder
 * mail) | { id, actie: 'versturen', aan, ref, onderwerp, bericht, bijlagen: [{ naam, mime, bytes }], factuur, entiteit, let_op }.
 */
function nbVoorbereid(fdb, id, o) {
  if (!ID_RE.test(String(id || ''))) weiger(400, 'id ongeldig');
  const nu = o.nu;
  return D.transactie(fdb, function () {
    const v = fdb.db.prepare('SELECT * FROM betaal_verzending WHERE id = ?').get(id);
    if (!v || v.status !== 'wacht') return null;
    const wanneer = nuIso(nu);
    const stop = (naar, reden) => {
      const u = fdb.db.prepare('UPDATE betaal_verzending SET status = ?, reden = ?, bijgewerkt_op = ? WHERE id = ? AND status = ?').run(naar, kort(reden, 300), wanneer, id, 'wacht');
      if (Number(u.changes) !== 1) return null;
      D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_' + naar, object_soort: 'factuur', object_id: v.factuur, entiteit: v.entiteit, voor: { status: 'wacht' }, na: { rij: id, reden: kort(reden, 160) }, wanneer });
      return { id, actie: 'niet', status: naar, reden, factuur: v.factuur, entiteit: v.entiteit };
    };
    const f = D.factuurVoorKern(fdb, v.factuur);
    const niet = nbNiet(fdb, f);
    if (niet) return stop('vervallen', niet);
    if (f.entiteit !== v.entiteit) return stop('vervallen', 'entiteit gewijzigd na Bevestigen');
    if (!nbAanOk(v.aan)) return stop('mislukt', 'ander adres dan nogbetalen@');
    if (nu - Date.parse(v.aangemaakt_op) > NOGBETALEN.max_uur * 3600000) return stop('mislukt', 'wachtte langer dan ' + NOGBETALEN.max_uur + ' uur');
    const vandaag = dagAmsterdam(nu);
    if (Number(fdb.db.prepare('SELECT count(*) AS n FROM betaal_verzending WHERE claim_dag = ?').get(vandaag).n) >= NOGBETALEN.per_dag) return { id, actie: 'plafond', factuur: v.factuur };
    const x = nbFeiten(fdb, f, nu, id);
    let bijlage = null;
    if (!x.zonder_bijlage) {
      bijlage = nbBijlage(fdb, f);
      if (bijlage.fout) return stop('mislukt', bijlage.fout);
    }
    const e = fdb.db.prepare('SELECT naam, naam_kort FROM entiteit WHERE sleutel = ?').get(f.entiteit) || {};
    const reks = sepaRekeningen(fdb).filter((k) => k.entiteit === f.entiteit);
    const rmt = S.omschrijving(f);
    let m;
    try {
      m = K.nogBetalenMail({ id: f.id, entiteit: e.naam_kort || e.naam || f.entiteit, leverancier: f.leverancier_naam, centen: f.incl, valuta: f.valuta, iban: f.iban,
        omschrijving: rmt.strd ? rmt.strd.ref : rmt.ustrd, nummer: f.nummer, vervaldatum: f.vervaldatum, van_rekening: reks.length === 1 ? String(reks[0].iban).slice(-4) : null,
        let_op: x.let_op, zonder_bijlage: x.zonder_bijlage, proef: !!o.proef });
    } catch (e2) { return stop('mislukt', 'mailtekst niet op te bouwen'); }
    const u = fdb.db.prepare("UPDATE betaal_verzending SET status = 'verzenden', claim_dag = ?, let_op = ?, zonder_bijlage = ?, bijlage_sha256 = ?, reden = NULL, bijgewerkt_op = ? WHERE id = ? AND status = 'wacht'")
      .run(vandaag, JSON.stringify(x.let_op), x.zonder_bijlage ? 1 : 0, bijlage ? bijlage.sha256 : null, wanneer, id);
    if (Number(u.changes) !== 1) return null;
    D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_verzenden', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { status: 'wacht' },
      na: { rij: id, aan: v.aan, bijlage_sha256: bijlage ? bijlage.sha256 : null, let_op: x.let_op.length, zonder_bijlage: x.zonder_bijlage }, wanneer });
    return { id, actie: 'versturen', aan: v.aan, ref: m.ref, onderwerp: m.onderwerp, bericht: m.bericht, bijlagen: bijlage ? [{ naam: bijlage.naam, mime: bijlage.mime, bytes: bijlage.bytes }] : [],
      factuur: f.id, entiteit: f.entiteit, let_op: x.let_op };
  });
}
// Voor server.js: de stap na de aanroep. van → naar met velden (status-overgangen bewaakt de trigger). → true als de rij zo stond.
function nbUitkomst(fdb, id, van, naar, velden, nu) {
  if (!ID_RE.test(String(id || ''))) weiger(400, 'id ongeldig');
  if (!NB_STATUS.includes(naar)) weiger(400, 'status ongeldig');
  const z = Object.assign({}, velden || {}, { status: naar });
  const k = Object.keys(z).filter((x) => NB_ZET.includes(x));
  return D.transactie(fdb, function () {
    const u = fdb.db.prepare('UPDATE betaal_verzending SET ' + k.map((x) => x + ' = ?').join(', ') + ', bijgewerkt_op = ? WHERE id = ? AND status = ?')
      .run(...k.map((x) => (z[x] == null ? null : x === 'reden' ? kort(z[x], 300) : String(z[x]).slice(0, 80))), nuIso(nu), id, van);
    if (Number(u.changes) !== 1) return false;
    const v = fdb.db.prepare('SELECT factuur, entiteit, aan FROM betaal_verzending WHERE id = ?').get(id);
    D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_' + naar, object_soort: 'factuur', object_id: v.factuur, entiteit: v.entiteit,
      voor: { status: van }, na: { rij: id, aan: v.aan, message_id: z.message_id || null, reden: z.reden ? kort(z.reden, 160) : null }, wanneer: nuIso(nu) });
    return true;
  });
}
// Voor /health: aantallen, geen inhoud
function nbInfo(fdb, nu) {
  const n = (sql, ...a) => Number(fdb.db.prepare(sql).get(...a).n);
  const l = fdb.db.prepare('SELECT status, verzonden_op, bijgewerkt_op FROM betaal_verzending ORDER BY aangemaakt_op DESC LIMIT 1').get() || null;
  return { wacht: n("SELECT count(*) AS n FROM betaal_verzending WHERE status = 'wacht'"), vandaag: n('SELECT count(*) AS n FROM betaal_verzending WHERE claim_dag = ?', dagAmsterdam(nu)),
    per_dag: NOGBETALEN.per_dag, onzeker: n("SELECT count(*) AS n FROM betaal_verzending WHERE status = 'onzeker'"), mislukt: n("SELECT count(*) AS n FROM betaal_verzending WHERE status = 'mislukt'"),
    verstuurd: n("SELECT count(*) AS n FROM betaal_verzending WHERE status = 'verstuurd'"), laatste: l };
}
// ─────────────────────── herinnering aan Cynthia (nogbetalen@, wv3455, fase 3) ───────────────────────

/*
 * wv3455 (ontwerp "Facturen naar Cynthia - nogbetalen" § 4; Davids Ja 19-11-2026 22:46 met verse vingerafdruk, vraag-id f88d6554, registerrij
 * nogbetalen-herinnering): "Herinnering 'NOG NIET BETAALD GEZIEN - <praktijk>' alleen naar nogbetalen@huisartsentolgaarde.nl, direct: hooguit
 * één per factuur die als betaalverzoek daarheen ging, alleen als de bank van die praktijk is bijgewerkt tot na de termijn en de betaling er
 * niet staat. Per praktijk per dag gebundeld, werkdagen 08–17 uur, hooguit 5 per dag, geen cc."
 * Kandidaat: factuur op te_betalen (nbNiet null: niet betaald gezien, niet via kaart/PayPal, geen netto koppeling) met een VERSTUURD betaalverzoek
 * (de laatste telt voor de dag). Termijn en bankstand: B.herinneringTermijn / B.herinneringStand (alle actieve rekeningen van de entiteit
 * bijgewerkt tot ná de termijn). Open koppelvoorstel of open signaal op de factuur (behalve te_betalen_niet_betaald, dat is dit zelf) → geen
 * herinnering maar één regel aan David (betaal_herinnering soort david). nhClaim zet in één transactie de mailrij op 'verzenden' en per factuur
 * herinnerd_op, vóór de aanroep van de verzender (server.js); de rij gaat nooit terug, dus nooit opnieuw na een onzekere verzending, en ook
 * geen herkansing na een zekere weigering (registerrij: hooguit één per factuur). 7 dagen na een verstuurde herinnering nog niet betaald gezien →
 * één regel aan David (gemeld_op, één keer), daarna stilte. Schakelaar, noodstop, venster en verzender: server.js.
 */
const NB_HERINNER = Object.freeze({ per_dag: 5, uur_van: 8, uur_tot: 17, na_dagen: 7, hangt_min: 15 });
const NH_STATUS = ['verzenden', 'verstuurd', 'onzeker', 'mislukt'];
// Werkdag in Nederland: ma–vr, geen feestdag (zelfde lijst als de verzender en pot-verzend.js: ook Goede Vrijdag, Koningsdag, 5 mei)
function nhWerkdag(ymd) {
  if (!K.isIsoDatum(ymd)) return false;
  const w = new Date(ymd + 'T12:00:00Z').getUTCDay();
  if (w === 0 || w === 6) return false;
  const j = Number(ymd.slice(0, 4)), md = ymd.slice(5), p = S.pasen(j);
  const kd = new Date(Date.UTC(j, 3, 27)).getUTCDay() === 0 ? '04-26' : '04-27';
  return !(['01-01', kd, '05-05', '12-25', '12-26'].includes(md) || [-2, 0, 1, 39, 49, 50].some((x) => K.plusDagen(p, x) === ymd));
}
function nhVenster(nu) {
  const uur = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(new Date(nu)));
  return nhWerkdag(dagAmsterdam(nu)) && uur >= NB_HERINNER.uur_van && uur < NB_HERINNER.uur_tot;
}
// Open koppelvoorstel of open signaal op de factuur → korte reden (zonder inhoud), anders null
function nhOpenVraag(fdb, factuurId) {
  if (fdb.db.prepare("SELECT 1 FROM voorstel WHERE status = 'open' AND EXISTS (SELECT 1 FROM json_each(voorstel.facturen) j WHERE j.value = ?) LIMIT 1").get(factuurId))
    return 'er staat een koppelvoorstel open (bankregel bij deze factuur)';
  const s = fdb.db.prepare("SELECT soort FROM signaal WHERE status = 'open' AND soort <> 'te_betalen_niet_betaald' AND EXISTS (SELECT 1 FROM json_each(signaal.facturen) j WHERE j.value = ?) ORDER BY soort LIMIT 1").get(factuurId);
  return s ? 'er staat een signaal open (' + s.soort + ')' : null;
}
function nhVerw(fdb, vandaag) {
  return { dekking: bankDekking(fdb), actief: bankActief(fdb, vandaag), rekeningen: fdb.db.prepare('SELECT iban, entiteit, controle FROM rekening').all(), vandaag };
}
/*
 * Per open factuur met een verstuurd betaalverzoek: { factuur, verzending, entiteit, verzoek_dag, termijn, stand, dekking, open (reden|null) }.
 * Alleen lezen (ook voor de toets en /health).
 */
function nhStanden(fdb, nu, verw) {
  const vandaag = dagAmsterdam(nu);
  verw = verw || nhVerw(fdb, vandaag);
  const laatste = new Map();
  for (const v of fdb.db.prepare("SELECT v.id, v.factuur, v.entiteit, coalesce(v.verzonden_op, v.bijgewerkt_op) AS op FROM betaal_verzending v JOIN factuur f ON f.id = v.factuur " +
    "WHERE v.status = 'verstuurd' AND f.betaalspoor = 'te_betalen' ORDER BY v.factuur, op, v.aangemaakt_op").all()) laatste.set(v.factuur, v);
  const uit = [];
  for (const v of laatste.values()) {
    const f = D.factuurVoorKern(fdb, v.factuur);
    if (nbNiet(fdb, f) || f.entiteit !== v.entiteit) continue;
    const verzoek_dag = dagAmsterdam(Date.parse(v.op));
    const termijn = B.herinneringTermijn(f.vervaldatum, verzoek_dag);
    if (!termijn) continue;
    const st = B.herinneringStand({ entiteit: f.entiteit, termijn }, verw);
    uit.push({ factuur: f.id, verzending: v.id, entiteit: f.entiteit, verzoek_dag, termijn, stand: st.stand, dekking: st.dekking,
      open: st.stand === 'te_laat' ? nhOpenVraag(fdb, f.id) : null, f });
  }
  return uit;
}
/*
 * Voor server.js, alleen binnen het venster, met de schakelaar aan en de verzender in orde. Eén transactie: regels aan David vastleggen (soort
 * david), per entiteit hooguit één mailrij per dag op 'verzenden' (plafond per_dag over alle entiteiten), per factuur herinnerd_op.
 * → { mails: [{ id, aan, ref, onderwerp, bericht, entiteit, aantal }], david: [{ factuur, entiteit, leverancier, bedrag, reden }], plafond }
 */
function nhClaim(fdb, nu, o) {
  o = o || {};
  const vandaag = dagAmsterdam(nu), wanneer = nuIso(nu);
  return D.transactie(fdb, function () {
    const perEnt = new Map(), david = [];
    for (const x of nhStanden(fdb, nu)) {
      if (x.stand !== 'te_laat') continue;
      if (x.open) {
        if (fdb.db.prepare("SELECT 1 FROM betaal_herinnering WHERE factuur = ? AND soort = 'david'").get(x.factuur)) continue;
        D.voegToe(fdb, 'betaal_herinnering', { factuur: x.factuur, soort: 'david', verzending: x.verzending, entiteit: x.entiteit, termijn: x.termijn, reden: kort(x.open, 200),
          gemeld_op: wanneer, aangemaakt_op: wanneer });
        D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_herinnering_david', object_soort: 'factuur', object_id: x.factuur, entiteit: x.entiteit,
          na: { termijn: x.termijn, reden: kort(x.open, 120) }, wanneer });
        david.push({ factuur: x.factuur, entiteit: x.entiteit, leverancier: x.f.leverancier_naam || null, centen: x.f.incl, valuta: x.f.valuta, reden: x.open });
        continue;
      }
      if (fdb.db.prepare("SELECT 1 FROM betaal_herinnering WHERE factuur = ? AND soort = 'herinnering'").get(x.factuur)) continue;
      if (!perEnt.has(x.entiteit)) perEnt.set(x.entiteit, []);
      perEnt.get(x.entiteit).push(x);
    }
    let al = Number(fdb.db.prepare('SELECT count(*) AS n FROM herinnering_mail WHERE dag = ?').get(vandaag).n);
    const mails = [];
    let plafond = false;
    for (const ent of [...perEnt.keys()].sort()) {
      if (fdb.db.prepare('SELECT 1 FROM herinnering_mail WHERE entiteit = ? AND dag = ?').get(ent, vandaag)) continue;   // al één vandaag: morgen
      if (al >= NB_HERINNER.per_dag) { plafond = true; break; }
      // Codex-review MOET 2: hooguit zoveel facturen als de mail echt toont (K.HERINNERING_MAX_REGELS en het tekstbudget); de rest blijft
      // ongeclaimd en gaat in de mail van de volgende werkdag. Zo krijgt elke geclaimde factuur zijn eigen regel bij Cynthia.
      let lijst = perEnt.get(ent).sort((a, b) => (a.termijn < b.termijn ? -1 : a.termijn > b.termijn ? 1 : String(a.factuur).localeCompare(String(b.factuur))))
        .slice(0, K.HERINNERING_MAX_REGELS);
      const e = fdb.db.prepare('SELECT naam, naam_kort FROM entiteit WHERE sleutel = ?').get(ent) || {};
      const id = D.nieuwId();
      const bouw = (l) => K.herinneringMail({ id, entiteit: e.naam_kort || e.naam || ent, bank_tot: l.map((x) => x.dekking).filter(Boolean).sort()[0] || null, proef: !!o.proef,
        facturen: l.map((x) => ({ id: x.factuur, leverancier: x.f.leverancier_naam, centen: x.f.incl, valuta: x.f.valuta, vervaldatum: x.f.vervaldatum, verzoek_dag: x.verzoek_dag })) });
      let m = bouw(lijst);
      if (m.getoond < lijst.length) { lijst = lijst.slice(0, Math.max(1, m.getoond)); m = bouw(lijst); }
      D.voegToe(fdb, 'herinnering_mail', { id, entiteit: ent, dag: vandaag, aan: NOGBETALEN.aan, status: 'verzenden', aantal: lijst.length, aangemaakt_op: wanneer, bijgewerkt_op: wanneer });
      for (const x of lijst) {
        D.voegToe(fdb, 'betaal_herinnering', { factuur: x.factuur, soort: 'herinnering', verzending: x.verzending, entiteit: ent, termijn: x.termijn, mail: id,
          herinnerd_op: wanneer, aangemaakt_op: wanneer });
        D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_herinnering', object_soort: 'factuur', object_id: x.factuur, entiteit: ent,
          na: { mail: id, aan: NOGBETALEN.aan, termijn: x.termijn, bank_tot: x.dekking }, wanneer });
      }
      al++;
      mails.push({ id, aan: NOGBETALEN.aan, ref: m.ref, onderwerp: m.onderwerp, bericht: m.bericht, entiteit: ent, aantal: lijst.length });
    }
    return { mails, david, plafond };
  });
}
// Na de aanroep: verzenden → verstuurd | onzeker | mislukt; onzeker → verstuurd. → true als de rij zo stond.
function nhUitkomst(fdb, id, van, naar, velden, nu) {
  if (!ID_RE.test(String(id || ''))) weiger(400, 'id ongeldig');
  if (!NH_STATUS.includes(naar)) weiger(400, 'status ongeldig');
  const z = Object.assign({}, velden || {});
  return D.transactie(fdb, function () {
    const u = fdb.db.prepare('UPDATE herinnering_mail SET status = ?, message_id = coalesce(?, message_id), reden = ?, verzonden_op = coalesce(?, verzonden_op), bijgewerkt_op = ? WHERE id = ? AND status = ?')
      .run(naar, z.message_id ? String(z.message_id).slice(0, 80) : null, z.reden ? kort(z.reden, 300) : null, z.verzonden_op || null, nuIso(nu), id, van);
    if (Number(u.changes) !== 1) return false;
    const m = fdb.db.prepare('SELECT entiteit, aantal FROM herinnering_mail WHERE id = ?').get(id);
    D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_herinnering_' + naar, object_soort: 'herinnering_mail', object_id: id, entiteit: m.entiteit,
      voor: { status: van }, na: { aantal: m.aantal, message_id: z.message_id || null, reden: z.reden ? kort(z.reden, 160) : null }, wanneer: nuIso(nu) });
    return true;
  });
}
function nhHangend(fdb, nu) {
  return fdb.db.prepare("SELECT id, entiteit, aantal FROM herinnering_mail WHERE status = 'verzenden' AND bijgewerkt_op < ? ORDER BY aangemaakt_op LIMIT 10").all(nuIso(nu - NB_HERINNER.hangt_min * 60000));
}
/*
 * 7 dagen na een verstuurde herinnering nog niet betaald gezien → één regel aan David. gemeld_op gaat in dezelfde transactie van NULL naar nu
 * (vóór het bericht; de trigger laat hem daarna niet meer wijzigen). Is de factuur intussen betaald of weg, dan nooit een regel.
 * → [{ factuur, entiteit, leverancier, centen, valuta, herinnerd_op }]
 */
function nhNaWeek(fdb, nu) {
  const wanneer = nuIso(nu), grens = nuIso(nu - NB_HERINNER.na_dagen * 86400000);
  return D.transactie(fdb, function () {
    const uit = [];
    // Codex-review MOET 1: geen LIMIT vóór het overslaan van betaalde facturen (die blijven gemeld_op NULL en zouden latere verdringen); het
    // aantal rijen is klein (hooguit één per factuur die ooit een herinnering kreeg), de uitvoer wel begrensd.
    for (const h of fdb.db.prepare("SELECT h.id, h.factuur, h.entiteit, h.herinnerd_op FROM betaal_herinnering h JOIN herinnering_mail m ON m.id = h.mail " +
      "JOIN factuur f ON f.id = h.factuur WHERE h.soort = 'herinnering' AND h.gemeld_op IS NULL AND m.status = 'verstuurd' AND h.herinnerd_op <= ? AND f.betaalspoor = 'te_betalen' " +
      'ORDER BY h.herinnerd_op, h.id').all(grens)) {
      if (uit.length >= 50) break;
      const f = D.factuurVoorKern(fdb, h.factuur);
      if (nbNiet(fdb, f)) continue;
      const u = fdb.db.prepare('UPDATE betaal_herinnering SET gemeld_op = ? WHERE id = ? AND gemeld_op IS NULL').run(wanneer, h.id);
      if (Number(u.changes) !== 1) continue;
      D.audit(fdb, { wie: 'pod (nogbetalen)', wat: 'nogbetalen_herinnering_week', object_soort: 'factuur', object_id: h.factuur, entiteit: h.entiteit, na: { herinnerd_op: h.herinnerd_op }, wanneer });
      uit.push({ factuur: h.factuur, entiteit: h.entiteit, leverancier: f.leverancier_naam || null, centen: f.incl, valuta: f.valuta, herinnerd_op: h.herinnerd_op });
    }
    return uit;
  });
}
// Voor /health: aantallen, geen inhoud
function nhInfo(fdb, nu) {
  const n = (sql, ...a) => Number(fdb.db.prepare(sql).get(...a).n);
  let wacht = 0, te_laat = 0, bank_achter = 0;
  try { for (const x of nhStanden(fdb, nu)) { if (x.stand === 'wacht') wacht++; else if (x.stand === 'te_laat') te_laat++; else bank_achter++; } } catch (e) { /* alleen info */ }
  return { per_dag: NB_HERINNER.per_dag, vandaag: n('SELECT count(*) AS n FROM herinnering_mail WHERE dag = ?', dagAmsterdam(nu)),
    verstuurd: n("SELECT count(*) AS n FROM herinnering_mail WHERE status = 'verstuurd'"), onzeker: n("SELECT count(*) AS n FROM herinnering_mail WHERE status = 'onzeker'"),
    mislukt: n("SELECT count(*) AS n FROM herinnering_mail WHERE status = 'mislukt'"), herinnerd: n("SELECT count(*) AS n FROM betaal_herinnering WHERE soort = 'herinnering'"),
    david: n("SELECT count(*) AS n FROM betaal_herinnering WHERE soort = 'david'"), open: { wacht, te_laat, bank_achter } };
}
// ─────────────────────── maandspecificatie PayPal en creditcard voor de boekhouder (wv2060) ───────────────────────

/*
 * wv2060 (David 30-10-2026 ± 23:15: "de zakelijke paypalbetalingen gespecificeerd op 1 PDF ... elke maand, en hij wilt ook de creditcard
 * afschrijvingen. Fijn als jij me herinnert die uploads te doen naar jou"). Per maand één PDF (facturen-maandspec.js): de PayPal-posten op de
 * bank met de betaling erachter, en per kaart het ICS-rekeningoverzicht van die maand. Alleen lezen uit paypal_regel, kaart_regel,
 * kaart_incasso, bank_transactie en factuur(_archief); het spoor (aangevraagd, klaar, mislukt, download) staat in de audit (object_soort
 * maandspec, object_id JJJJ-MM). Hier geen netwerk: server.js zet het concept klaar via het mailluik (zoals de SEPA-specificatie), houdt de
 * maandronde en de Voor jou-kaart "ICS — transacties uploaden" bij. Een ICS-overzicht kan David in de app uploaden (Uploads; zie upload()).
 */
const MS_WAT = ['maandspec_aangevraagd', 'maandspec_klaar', 'maandspec_mislukt'];
const MS_KAART_NA_DAGEN = 3;   // de herinnering om te uploaden: zoveel dagen na de ICS-incasso van het overzicht
function msMaandOk(m) { if (!MS || !MS.MAAND_RE.test(String(m || ''))) weiger(400, 'maand ontbreekt of is ongeldig (JJJJ-MM)'); return String(m); }
function msStand(fdb, maand, nu) {
  const a = fdb.db.prepare("SELECT wat, na, wanneer FROM audit WHERE object_soort = 'maandspec' AND object_id = ? AND wat IN ('" + MS_WAT.join("', '") + "') ORDER BY id DESC LIMIT 1").get(maand);
  if (!a) return { status: 'geen' };
  const na = json(a.na, {}) || {};
  if (a.wat === 'maandspec_klaar') return { status: 'klaar', op: a.wanneer, ics_ontbrak: !!na.ics_ontbrak, nagekomen: !!na.nagekomen };
  if (a.wat === 'maandspec_mislukt') {
    const v = fdb.db.prepare("SELECT na FROM audit WHERE object_soort = 'maandspec' AND object_id = ? AND wat = 'maandspec_aangevraagd' ORDER BY id DESC LIMIT 1").get(maand);
    return { status: na.onzeker ? 'onbekend' : 'mislukt', op: a.wanneer, reden: na.reden || null, was_nagekomen: !!(v && (json(v.na, {}) || {}).nagekomen) };
  }
  return { status: nu - Date.parse(a.wanneer) < SPEC_BEZIG_MS ? 'bezig' : 'onbekend', op: a.wanneer };
}
function msFactuurNummer(fdb) {
  const f = fdb.db.prepare('SELECT nummer FROM factuur WHERE id = ?'), a = fdb.db.prepare('SELECT nummer FROM factuur_archief WHERE id = ?');
  // id = factuur, arch = factuur_archief (PayPal geeft één id dat in een van beide staat: beide gelijk)
  return (id, arch) => { const x = (id && f.get(id)) || (arch && a.get(arch)) || null; return x && x.nummer ? x.nummer : (id || arch ? 'gekoppeld' : ''); };
}
/*
 * Het ICS-rekeningoverzicht `maand` van een kaart. → { regels, bank: [{ id, datum, bedrag_centen }], incasso_eerste, ingelezen_tot, binnen,
 * status }. bank = de incassoregels op de rekening van de kaart voor dit overzicht (kaart_incasso, plus wat de omschrijving zelf zegt, zodat
 * een nieuwe bankpost ook zonder koppelronde meetelt). binnen = het overzicht staat compleet in Facturen: er zijn al regels van een later
 * overzicht (ICS sloot dit overzicht), of de transacties zijn gelijk aan de incasso op de cent.
 */
function icsMaand(fdb, kaart, maand) {
  const regels = fdb.db.prepare("SELECT transactiedatum, omschrijving, handelaar, valuta_orig, bedrag_orig_centen, bedrag_centen, factuur, factuur_archief FROM kaart_regel WHERE kaart = ? AND soort = 'transactie' AND overzicht = ? ORDER BY transactiedatum, id").all(kaart.id, maand);
  const bank = new Map();
  for (const t of fdb.db.prepare('SELECT t.id, t.boekdatum, t.bedrag_centen FROM kaart_incasso k JOIN bank_transactie t ON t.id = k.transactie WHERE k.kaart = ? AND k.overzicht = ? AND t.verwijderd_op IS NULL').all(kaart.id, maand)) bank.set(t.id, t);
  for (const t of fdb.db.prepare('SELECT id, boekdatum, bedrag_centen, omschrijving FROM bank_transactie WHERE rekening = ? AND verwijderd_op IS NULL AND instr(omschrijving, ?) > 0 AND boekdatum >= ?')
    .all(kaart.rekening, 'ICS-klantnummer ' + kaart.klantnummer, MS.vorigeMaand(maand) + '-01')) {
    if (!bank.has(t.id) && !fdb.db.prepare('SELECT 1 FROM kaart_incasso WHERE transactie = ?').get(t.id) && CC.incassoOverzicht(t.omschrijving, kaart.klantnummer) === maand) bank.set(t.id, t);
  }
  const b = [...bank.values()].map((t) => ({ id: t.id, datum: t.boekdatum, bedrag_centen: t.bedrag_centen })).sort((x, y) => (x.datum < y.datum ? -1 : x.datum > y.datum ? 1 : 0));
  const later = !!fdb.db.prepare("SELECT 1 FROM kaart_regel WHERE kaart = ? AND soort <> 'autorisatie' AND overzicht > ? LIMIT 1").get(kaart.id, maand);
  const tot = fdb.db.prepare('SELECT max(periode_tot) AS t FROM kaart_bestand WHERE kaart = ?').get(kaart.id).t || null;
  const som = regels.reduce((s, r) => s + r.bedrag_centen, 0), bankNetto = -b.reduce((s, x) => s + x.bedrag_centen, 0);
  const binnen = later || (regels.length > 0 && b.length > 0 && som === bankNetto);
  // geen regels en geen incasso: ICS boekte dit overzicht niets af (review wv2060 ZOU 2), ook als er (nog) geen later overzicht is
  const status = regels.length ? (binnen ? 'sluit' : b.length ? 'niet_aangeleverd' : 'nog_niet_geincasseerd') : !b.length ? 'geen' : 'niet_aangeleverd';
  return { regels, bank: b, incasso_eerste: b.length ? b[0].datum : null, ingelezen_tot: tot, binnen, status };
}
// De invoer voor facturen-maandspec.js opbouw (alleen lezen).
function msGegevens(fdb, maand) {
  const nummer = msFactuurNummer(fdb);
  const entNaam = new Map(fdb.db.prepare('SELECT sleutel, naam FROM entiteit').all().map((e) => [e.sleutel, e.naam]));
  let paypal = null;
  if (FP && fdb.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paypal_regel'").get()) {
    let laatste = null;
    try { laatste = JSON.parse(D.metaLees(fdb, 'paypal_laatste') || 'null'); } catch (e) { laatste = null; }
    const bijgewerkt = laatste ? String(laatste.ververst || laatste.op || '') : '';
    const posten = FP.aansluiting(fdb, { maand }).posten;
    const rek = fdb.db.prepare('SELECT t.rekening, r.iban FROM bank_transactie t JOIN rekening r ON r.id = t.rekening WHERE t.id = ?');
    const per = new Map();
    for (const p of posten) {
      const rk = rek.get(p.bank) || {};
      const k = p.entiteit + '|' + (rk.rekening || '');
      if (!per.has(k)) per.set(k, { entiteit: p.entiteit, entiteit_naam: entNaam.get(p.entiteit) || p.entiteit, rekening_eind: String(rk.iban || '').slice(-4), posten: [] });
      const w = p.betaling || null;
      const fac = w && w.factuur ? nummer(w.factuur, w.factuur) : '';
      per.get(k).posten.push({ datum: p.boekdatum, bank_centen: p.bank_centen, status: p.status, tegenpartij: w ? w.tegenpartij || w.leverancier : null, onderwerp: w ? w.onderwerp : null,
        valuta: w ? w.valuta : null, bedrag_centen: w ? w.bedrag_centen : null, factuur: fac });
    }
    paypal = { bijgewerkt: /^\d{4}-\d{2}-\d{2}T/.test(bijgewerkt) ? dagAmsterdam(Date.parse(bijgewerkt)) : null, rekeningen: [...per.values()] };
  }
  const kaarten = [];
  const ics = {};
  if (CC && fdb.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kaart'").get()) {
    for (const k of fdb.db.prepare('SELECT k.*, r.iban FROM kaart k JOIN rekening r ON r.id = k.rekening ORDER BY k.laatste4').all()) {
      const m = icsMaand(fdb, k, maand);
      ics[k.laatste4] = m;
      kaarten.push({ laatste4: k.laatste4, entiteit: k.entiteit, entiteit_naam: entNaam.get(k.entiteit) || k.entiteit, rekening_eind: String(k.iban).slice(-4), status: m.status,
        ingelezen_tot: m.ingelezen_tot, bank: m.bank, regels: m.status === 'niet_aangeleverd' ? [] : m.regels.map((r) => ({ datum: r.transactiedatum, omschrijving: r.omschrijving,
          valuta: r.valuta_orig, bedrag_orig_centen: r.bedrag_orig_centen, bedrag_centen: r.bedrag_centen, factuur: nummer(r.factuur, r.factuur_archief) })) });
    }
  }
  return { x: { maand, paypal, kaarten }, ics };
}
function msMaak(fdb, maand, nu, stijlVoor, o) {
  const { x, ics } = msGegevens(fdb, maand);
  let g0;
  try { g0 = MS.opbouw(x); } catch (e) { if (e instanceof MS.MaandFout) weiger(409, 'de specificatie is niet te maken (' + e.message + ')', { code: 'spec_klopt_niet' }); throw e; }
  let stijl = null;
  try { stijl = g0.entiteiten.length === 1 && typeof stijlVoor === 'function' ? stijlVoor(g0.entiteiten[0]) || null : null; } catch (e) { stijl = null; }
  const s = MS.maak(x, { stijl, gemaakt: nuIso(nu), gemaakt_dag: dagAmsterdam(nu), nagekomen: !!(o && o.nagekomen) });
  return { s, ics };
}
// GET maand-specificatie: de laatste zes maanden met de stand (spoor, PayPal-posten, creditcard binnen of niet).
function maandSpecOverzicht(fdb, r, nu) {
  eisEigenaar(r);
  if (!MS) weiger(404, 'de maandspecificatie zit niet in deze versie van de pod');
  let m = MS.vorigeMaand(dagAmsterdam(nu).slice(0, 7));
  const maanden = [];
  for (let i = 0; i < 6; i++, m = MS.vorigeMaand(m)) {
    const { x } = msGegevens(fdb, m);
    maanden.push({ maand: m, naam: MS.maandNaam(m), specificatie: msStand(fdb, m, nu),
      paypal_posten: x.paypal ? x.paypal.rekeningen.reduce((s, k) => s + k.posten.length, 0) : null,
      creditcard: x.kaarten.map((k) => ({ kaart: '…' + k.laatste4, status: k.status, transacties: k.regels.length })) });
  }
  return { maanden, aan: specAan(fdb, 'tolgaarde') ? true : false };
}
// POST maand-specificatie { maand }: de PDF als download (base64). Het concept zet server.js klaar (maandspec.concept, d.concept = true).
function maandSpecificatie(fdb, r, d, nu, stijlVoor) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'de maandspecificatie maakt David in zijn eigen app');
  if (!MS) weiger(404, 'de maandspecificatie zit niet in deze versie van de pod');
  const maand = msMaandOk(d.maand);
  const { s } = msMaak(fdb, maand, nu, stijlVoor);
  return D.transactie(fdb, function () {
    D.audit(fdb, { wie: r.wie, wat: 'maandspec_download', object_soort: 'maandspec', object_id: maand, entiteit: s.g.entiteiten.length === 1 ? s.g.entiteiten[0] : null, na: { sha256: s.sha256 }, wanneer: nuIso(nu) });
    return { maand, bestand: { naam: s.naam, type: 'application/pdf', codering: 'base64', inhoud: s.pdf.toString('base64'), sha256: s.sha256 }, specificatie: msStand(fdb, maand, nu) };
  });
}
/*
 * Voor server.js: het concept voorbereiden. o = { nu, nogmaals, nagekomen, aanleiding: 'ronde' | 'knop' | 'machinekamer' }. Zelfde regels
 * als de SEPA-specificatie: niet twee keer tegelijk, niet nog eens als er al een (misschien) staat, tenzij nogmaals of nagekomen (de
 * creditcard kwam na het eerste concept binnen). → { klaar: false, reden } of { maand, aan, onderwerp, bericht, bijlage } (alleen voor de pod).
 */
function maandSpecConcept(fdb, r, maand, o) {
  eisEigenaar(r);
  if (!MS) weiger(404, 'de maandspecificatie zit niet in deze versie van de pod');
  maand = msMaandOk(maand);
  const nu = o.nu;
  let m;
  try { m = msMaak(fdb, maand, nu, o.stijlVoor, { nagekomen: o.nagekomen }); }
  catch (e) {
    if (!(e instanceof RouteFout) || !e.extra || e.extra.code !== 'spec_klopt_niet') throw e;
    D.transactie(fdb, () => D.audit(fdb, { wie: r.wie, wat: 'maandspec_mislukt', object_soort: 'maandspec', object_id: maand, na: { aanleiding: o.aanleiding || null, reden: e.fout }, wanneer: nuIso(nu) }));
    return { klaar: false, reden: e.fout };
  }
  const { s } = m;
  if (o.nagekomen && s.g.ics_ontbreekt) weiger(409, 'geen aanvulling: de creditcard is nog niet compleet binnen', { code: 'geen_aanvulling' });
  const aan = specAan(fdb, s.g.entiteiten.length === 1 ? s.g.entiteiten[0] : 'tolgaarde');
  return D.transactie(fdb, function () {
    const st = msStand(fdb, maand, nu);
    if (st.status === 'bezig') weiger(409, 'de specificatie wordt al klaargezet; kijk zo in Gmail bij Concepten', { code: 'bezig' });
    // review wv2060 ZOU 1: de ronde beslist op een stand van even ervoor; is die intussen veranderd (David drukte net), dan niets
    if (o.verwacht && st.status !== o.verwacht) weiger(409, 'de stand van de maandspecificatie veranderde net', { code: 'stand_veranderd' });
    if (o.nagekomen && !(st.status === 'klaar' && st.ics_ontbrak && !st.nagekomen)) weiger(409, 'geen aanvulling nodig (er ging geen concept zonder creditcard, of de aanvulling staat er al)', { code: 'geen_aanvulling' });
    if (!o.nogmaals && !o.nagekomen && st.status === 'klaar') weiger(409, 'er staat al een concept met de maandspecificatie in Gmail', { code: 'al_klaar', op: st.op });
    if (!o.nogmaals && st.status === 'onbekend') weiger(409, 'er is al een concept aangevraagd, maar de bevestiging kwam niet terug; kijk eerst in Gmail bij Concepten', { code: 'misschien_al', op: st.op });
    const wanneer = nuIso(nu);
    if (!aan) {
      D.audit(fdb, { wie: r.wie, wat: 'maandspec_mislukt', object_soort: 'maandspec', object_id: maand, na: { aanleiding: o.aanleiding || null, reden: 'geen adres van de boekhouder in Facturen' }, wanneer });
      return { klaar: false, reden: 'geen adres van de boekhouder in Facturen' };
    }
    D.audit(fdb, { wie: r.wie, wat: 'maandspec_aangevraagd', object_soort: 'maandspec', object_id: maand, entiteit: s.g.entiteiten.length === 1 ? s.g.entiteiten[0] : null,
      na: { aanleiding: o.aanleiding || null, aan, sha256: s.sha256, nogmaals: !!o.nogmaals, nagekomen: !!o.nagekomen, ics_ontbrak: s.g.ics_ontbreekt,
        paypal_posten: s.g.paypal ? s.g.paypal.aantal : null, kaartregels: s.g.kaarten.reduce((t, k) => t + k.aantal, 0) }, wanneer });
    return { maand, aan, onderwerp: s.mail.onderwerp, bericht: s.mail.bericht, ics_ontbrak: s.g.ics_ontbreekt,
      bijlage: { naam: s.naam, mime: 'application/pdf', inhoud_base64: s.pdf.toString('base64'), sha256: s.sha256 } };
  });
}
// Voor server.js: de uitkomst van het mailluik → het spoor (bij klaar: of de creditcard ontbrak, uit de aanvraag) + de stand.
function maandSpecUitkomst(fdb, r, maand, u, nu) {
  maand = msMaandOk(maand);
  return D.transactie(fdb, function () {
    const a = fdb.db.prepare("SELECT na FROM audit WHERE object_soort = 'maandspec' AND object_id = ? AND wat = 'maandspec_aangevraagd' ORDER BY id DESC LIMIT 1").get(maand);
    const aanv = a ? json(a.na, {}) || {} : {};
    D.audit(fdb, { wie: r.wie, wat: u.ok ? 'maandspec_klaar' : 'maandspec_mislukt', object_soort: 'maandspec', object_id: maand,
      na: u.ok ? { concept_id: kort(u.concept_id, 60), ics_ontbrak: !!aanv.ics_ontbrak, nagekomen: !!aanv.nagekomen }
        : Object.assign({ reden: kort(u.reden || 'het mailluik nam het concept niet aan', 160) }, u.onzeker ? { onzeker: true } : {}), wanneer: nuIso(nu) });
    return { specificatie: msStand(fdb, maand, nu) };
  });
}
/*
 * Voor de maandronde van server.js (alleen lezen). vanaf = de eerste maand die de ronde zelf maakt. → { vorige: { maand, stand, binnen
 * (creditcard van die maand compleet), nagekomen_kan }, kaarten: [{ sleutel, laatste4, maand, incasso_eerste, binnen, open_vanaf }] }.
 * De herinnering hoort bij het overzicht van deze maand (incasso in deze maand) en bij de vorige maand zolang die nog niet binnen is.
 */
function maandSpecPlan(fdb, nu, vanaf) {
  if (!MS) return null;
  const vandaag = dagAmsterdam(nu), deze = vandaag.slice(0, 7), vorige = MS.vorigeMaand(deze), twee = MS.vorigeMaand(vorige), drie = MS.vorigeMaand(twee);
  const kaarten = [];
  const lijst = CC && fdb.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kaart'").get() ? fdb.db.prepare('SELECT * FROM kaart ORDER BY laatste4').all() : [];
  const binnen = {};   // maand → alle kaarten compleet (of geen kaartgebruik)
  // review wv2060 ZOU 3: drie maanden terug, zodat een late upload de kaart nog sluit en een aanvulling nog kan
  for (const m of [drie, twee, vorige, deze]) {
    if (vanaf && m < vanaf) continue;
    binnen[m] = true;
    for (const k of lijst) {
      const x = icsMaand(fdb, k, m);
      const ok = x.binnen || x.status === 'geen';
      if (!ok) binnen[m] = false;
      kaarten.push({ sleutel: 'ics-upload-' + k.laatste4 + '-' + m, laatste4: k.laatste4, maand: m, incasso_eerste: x.incasso_eerste, binnen: ok,
        open_vanaf: x.incasso_eerste ? K.plusDagen(x.incasso_eerste, MS_KAART_NA_DAGEN) : null });
    }
  }
  // PayPal ingelezen tot in deze maand (dus de vorige maand compleet)? Zonder PayPal-tabel of -module: niets om op te wachten.
  let paypalKlaar = true;
  if (FP && fdb.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paypal_regel'").get()) {
    let l = null;
    try { l = JSON.parse(D.metaLees(fdb, 'paypal_laatste') || 'null'); } catch (e) { l = null; }
    const t = l ? Date.parse(String(l.ververst || l.op || '')) : NaN;
    paypalKlaar = Number.isFinite(t) && dagAmsterdam(t) >= deze + '-01';
  }
  const st = msStand(fdb, vorige, nu);
  const nagekomen = [vorige, twee, drie].filter((m) => (!vanaf || m >= vanaf) && binnen[m]).filter((m) => { const s = msStand(fdb, m, nu); return s.status === 'klaar' && s.ics_ontbrak && !s.nagekomen; });
  return { vandaag, vorige: { maand: vorige, stand: st, binnen: binnen[vorige] !== false, paypal_klaar: paypalKlaar, nagekomen_kan: nagekomen.includes(vorige) }, nagekomen, kaarten };
}
// Voor de bankcontrole: per PmtInf de eigen rekening, uitvoerdatum, totaal en regels (batches van de laatste 400 dagen).
function sepaVoorControle(fdb, van) {
  const per = new Map();
  for (const x of fdb.db.prepare('SELECT r.pmtinf_id, r.factuur, r.centen, r.iban, r.uitvoerdatum, b.dbtr_iban, b.entiteit FROM sepa_regel r JOIN sepa_batch b ON b.id = r.batch ' +
    'WHERE b.wanneer >= ? ORDER BY r.batch, r.positie').all(van)) {
    const p = per.get(x.pmtinf_id) || { pmtinf_id: x.pmtinf_id, eigen_iban: x.dbtr_iban, entiteit: x.entiteit, datum: x.uitvoerdatum, centen: 0, regels: [] };
    p.centen += x.centen; p.regels.push({ factuur: x.factuur, centen: x.centen, iban: x.iban }); per.set(x.pmtinf_id, p);
  }
  return [...per.values()];
}

// ───────────────────────────── signalen, voorstellen, koppelen ─────────────────────────────

// Signaal in de vorm van facturen-bank.js (naam, IBAN's, datum uit details of de eerste bankregel; leveranciersnaam als die er is).
function signaalVoorKern(fdb, s) {
  const d = json(s.details, {}) || {};
  const tx = (json(s.transacties, []) || []).map((id) => fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ?').get(id)).filter(Boolean);
  const lev = s.leverancier ? fdb.db.prepare('SELECT naam FROM leverancier WHERE id = ?').get(s.leverancier) : null;
  const t0 = tx[0] || {};
  return { soort: s.soort, status: s.status, sleutel: s.sleutel, transacties: json(s.transacties, []), facturen: json(s.facturen, []), entiteit: s.entiteit,
    leverancier: s.leverancier, bedrag_centen: s.bedrag_centen, details: d, naam: d.naam || (lev && lev.naam) || t0.tegenpartij_naam || null,
    eigen_iban: d.eigen_iban || t0.eigen_iban || null, tegenpartij_iban: d.tegenpartij_iban || t0.tegenpartij_iban || null, datum: d.datum || t0.boekdatum || null,
    alleen_eigenaar: !!s.alleen_eigenaar };
}
/*
 * Een signaal afhandelen met één van zijn knoppen (ontwerp v2 § 4.6): de kern (afhandelSignaal) geeft het afgehandelde signaal met les en
 * de gevolgen; die voeren we hier uit in dezelfde transactie als het afsluiten. Elk gevolg toetst zelf de rechten.
 */
function signaalAfhandelen(fdb, r, s, knop, opties, nu, o) {
  const wanneer = nuIso(nu);
  const kern = signaalVoorKern(fdb, s);
  if (opties.leverancier !== undefined && !(ID_RE.test(String(opties.leverancier)) && fdb.db.prepare('SELECT 1 FROM leverancier WHERE id = ?').get(opties.leverancier))) weiger(400, 'onbekende leverancier');
  const uitkomst = B.afhandelSignaal(kern, knop, Object.assign({}, opties, { wie: r.wie, nu: wanneer }));
  if (!uitkomst.ok) weiger(uitkomst.fout === 'niet_open' ? 409 : 400, 'signaal: ' + uitkomst.fout + (uitkomst.reden ? ' (' + kort(uitkomst.reden, 200) + ')' : ''));
  const uit = { gevolgen: [] };
  for (const g of uitkomst.gevolgen) uit.gevolgen.push(voerGevolgUit(fdb, r, s, g, nu, uit, o));
  const af = uitkomst.signaal;
  const u = fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = ?, les = ?, wie = ?, wanneer = ?, sluimer_tot = ? WHERE id = ? AND status = 'open'")
    .run(knop, kort(af.les, 300), r.wie, wanneer, af.sluimer_tot || null, s.id);
  if (u.changes !== 1) weiger(409, 'het signaal is intussen al afgehandeld');
  D.audit(fdb, { wie: r.wie, wat: 'signaal_afgehandeld', object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit, voor: { status: 'open' },
    na: { status: 'afgehandeld', knop, gevolgen: uitkomst.gevolgen.map((g) => g.actie) }, wanneer });
  uit.les = af.les; uit.sluimer_tot = af.sluimer_tot || null;
  return uit;
}
// wv1415: teruggeboekt → weer te betalen; wie/wanneer ingevoerd, betaald gezien en de uitvoerdatum van de batch gaan weg (zoals Ongedaan; de
// batch zelf blijft staan, dus "al eerder in een batch" blijft een uitdrukkelijke keuze). → aantal gewijzigde rijen (0 of 1).
function terugZet(fdb, f, wanneer) {
  return fdb.db.prepare("UPDATE factuur SET betaalspoor = 'te_betalen', betaald_gezien_op = NULL, ingevoerd_door = NULL, ingevoerd_op = NULL, uitvoer_op = NULL, bijgewerkt_op = ?, " +
    "versie = versie + 1 WHERE id = ? AND betaalspoor = ? AND betaalspoor IN ('betaald_gezien','ingevoerd')").run(wanneer, f.id, f.betaalspoor).changes;
}
function voerGevolgUit(fdb, r, s, g, nu, uit, o) {
  const wanneer = nuIso(nu);
  switch (g.actie) {
    case 'upload_openen': return { actie: g.actie, transactie: g.transactie };
    case 'tekst_tonen': uit.tekst = g.tekst; return { actie: g.actie };
    case 'uitzondering_maken': {
      const u = g.uitzondering, id = D.nieuwId();
      if (!u.tegenpartij) weiger(409, 'deze afschrijving heeft geen tegenpartij om een uitzondering op te maken');
      D.voegToe(fdb, 'uitzondering', { id, richting: u.richting || 'af', rekening: u.rekening || null, tegenpartij: kort(u.tegenpartij, 200), categorie: u.categorie,
        toelichting: 'uit signaal ' + s.soort, alleen_eigenaar: s.alleen_eigenaar ? 1 : 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer });
      for (const t of json(s.transacties, []) || []) fdb.db.prepare('UPDATE bank_transactie SET categorie = ?, uitzondering = ? WHERE id = ? AND uitzondering IS NULL').run(u.categorie, id, t);
      D.audit(fdb, { wie: r.wie, wat: 'uitzondering_maken', object_soort: 'uitzondering', object_id: id, entiteit: s.entiteit, na: { categorie: u.categorie }, wanneer });
      return { actie: g.actie, uitzondering: id };
    }
    case 'leverancier_bijwerken': {
      if (!['alleen_portaal', 'standaard_betaalwijze'].includes(g.veld)) weiger(400, 'dit veld van de leverancier is niet te wijzigen');
      const l = g.leverancier ? fdb.db.prepare('SELECT id, standaard_entiteit, ' + g.veld + ' AS oud FROM leverancier WHERE id = ?').get(g.leverancier) : null;
      if (!l) weiger(409, 'bij dit signaal hoort geen bekende leverancier');
      if (!magLeverancier(r, l)) weiger(403, 'deze leverancier mag je niet wijzigen');
      fdb.db.prepare('UPDATE leverancier SET ' + g.veld + ' = ?, bijgewerkt_op = ? WHERE id = ?').run(g.waarde, wanneer, l.id);
      D.audit(fdb, { wie: r.wie, wat: 'leverancier_bijwerken', object_soort: 'leverancier', object_id: l.id, voor: { [g.veld]: l.oud }, na: { [g.veld]: g.waarde }, wanneer });
      return { actie: g.actie, leverancier: l.id };
    }
    case 'factuur_status': {
      const f = D.factuurVoorKern(fdb, g.factuur);
      if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
      uit.factuur = factuurGebeurtenis(fdb, r, f, g.gebeurtenis, nu);
      return { actie: g.actie, factuur: f.id, status: uit.factuur.status };
    }
    case 'betaalspoor': {
      const f = D.factuurVoorKern(fdb, g.factuur);
      if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
      if (f.betaalspoor === 'betaald_gezien' && g.gebeurtenis === 'bankmatch') return { actie: g.actie, factuur: f.id, betaalspoor: f.betaalspoor };
      // wv3913 (C57): "Is al betaald (koppelen)" met een post die de factuur niet dekt → deels betaald, het spoor blijft (de bankcontrole geeft een restsignaal)
      if (g.gebeurtenis === 'bankmatch' && fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j === 1 && !dekking(fdb, f).dekt)
        return { actie: g.actie, factuur: f.id, betaalspoor: f.betaalspoor, deels: true };
      // wv1415 (diffreview MOET 2/3): de knop bij een terugboeking verandert het spoor alleen als de factuur netto niet gedekt is (geen
      // nieuwe, geziene betaling) en nog op de teruggeboekte batch staat; anders laat hij het spoor zoals het is.
      // wv3913 (C57, diffreview ronde 5): gedekt = netto een betaling én die dekt het bedrag (40 + 60 betaald, 60 terug → niet gedekt)
      const gedekt = () => fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j === 1 && dekking(fdb, f).dekt;
      if (g.gebeurtenis === 'teruggeboekt') {
        const nogDeze = f.betaalspoor === 'ingevoerd' && g.batch && (() => { const e = sepaEerder(fdb, f.id); return !!e && e.pmtinf_id === g.batch && f.uitvoer_op === e.uitvoerdatum; })();
        if (gedekt() || !(f.betaalspoor === 'betaald_gezien' || nogDeze)) return { actie: g.actie, factuur: f.id, betaalspoor: f.betaalspoor };
      }
      if (g.gebeurtenis === 'toch_incasso') {
        if (f.betaalspoor === 'ingevoerd') weiger(409, 'deze betaling staat alweer ingevoerd (of in een nieuwe batch); zet die eerst terug');
        if (gedekt() || f.betaalspoor === 'incasso_verwacht') return { actie: g.actie, factuur: f.id, betaalspoor: f.betaalspoor };
      }
      const ov = K.betaalspoorOvergang(f.betaalspoor, g.gebeurtenis);
      if (!ov.ok) weiger(409, 'betaalspoor: ' + ov.reden);
      if (g.gebeurtenis === 'teruggeboekt') terugZet(fdb, f, wanneer);
      else fdb.db.prepare('UPDATE factuur SET betaalspoor = ?, betaald_gezien_op = CASE WHEN ? = \'betaald_gezien\' THEN ? ELSE betaald_gezien_op END, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND betaalspoor = ?')
        .run(ov.naar, ov.naar, dagAmsterdam(nu), wanneer, f.id, f.betaalspoor);
      D.audit(fdb, { wie: r.wie, wat: 'betaalspoor_' + g.gebeurtenis, object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit, voor: { betaalspoor: f.betaalspoor }, na: { betaalspoor: ov.naar }, wanneer });
      // wv3372: incasso kwam niet, David koos "Toch zelf betalen" → betaalverzoek naar Cynthia met LET OP
      if (g.gebeurtenis === 'toch_zelf_betalen') { const nb = nbTochZelf(fdb, r, f.id, nu, o); if (nb) uit.nogbetalen = nb; }
      return { actie: g.actie, factuur: f.id, betaalspoor: ov.naar };
    }
    case 'afschrift_opnieuw': {
      // wv2992: hetzelfde POT-afschrift (de laatst gemaakte bestanden) opnieuw in de wachtrij, alleen de eigenaar
      eisEigenaar(r);
      const bezet = afschriftBezet(fdb, g.afschrift);
      if (bezet) weiger(409, 'opnieuw proberen kan niet: ' + bezet);
      uit.afschrift = afschriftOpnieuw(fdb, r, g.afschrift, nu);
      return { actie: g.actie, afschrift: g.afschrift, opdracht: uit.afschrift.opdracht.id };
    }
    case 'betaallijst': {
      // wv3372: "Opnieuw betalen (betaallijst)" bij een terugboeking → weer naar Cynthia, met LET OP (de factuur staat dan op te_betalen)
      if (s && s.soort === 'teruggeboekt') { const nb = nbTochZelf(fdb, r, g.factuur, nu, o); if (nb) uit.nogbetalen = nb; }
      return { actie: g.actie, factuur: g.factuur };
    }
    case 'koppelen': return Object.assign({ actie: g.actie }, koppelIntern(fdb, r, String(g.transactie || ''), g.factuur, true, nu));
    case 'rest_vervalt': {
      // wv3913 (C57): David zegt bij "deels betaald" dat het zo klopt (korting, afgesproken minder): de rest vervalt als besluit (niet als vlag
      // op de koppelingen; diffreview ronde 4), zodat een latere terugboeking van een termijn de factuur weer open zet
      eisEigenaar(r);
      const f = D.factuurVoorKern(fdb, g.factuur);
      if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
      if (fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j !== 1) weiger(409, 'er hangt geen betaling meer aan deze factuur; ververs de lijst');
      const dk = dekking(fdb, f);
      if (dk.dekt || !(dk.rest_centen > 0)) weiger(409, 'de factuur is intussen al gedekt; ververs de lijst');
      besluitRij(fdb, f.id, { stap: 'betaling', veld: 'rest_vervalt', waarde: String(dk.rest_centen), bron: 'mens', toelichting: g.toelichting || null }, r.wie, wanneer);
      D.audit(fdb, { wie: r.wie, wat: 'rest_vervalt', object_soort: 'factuur', object_id: f.id, entiteit: f.entiteit,
        voor: { betaald_centen: dk.betaald_centen, rest_centen: dk.rest_centen }, na: { vervallen_centen: dk.rest_centen }, wanneer });
      return { actie: g.actie, factuur: f.id, vervallen_centen: dk.rest_centen };
    }
    case 'terug_koppelen': {
      // wv1415: de bijschrijving van een terugboeking aan zijn factuur (heft één betaling op); bestaat hij al (automatisch), dan niets
      const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(String(g.transactie || ''));
      if (!magTransactie(r, t)) weiger(404, 'bankregel niet gevonden');
      const f = D.factuurVoorKern(fdb, g.factuur);
      if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
      if (f.entiteit !== t.entiteit || !(t.bedrag_centen > 0)) weiger(409, 'deze bankregel is geen terugboeking van deze factuur');
      if (fdb.db.prepare('SELECT 1 FROM koppeling WHERE transactie = ? AND factuur <> ?').get(t.id, f.id)) weiger(409, 'deze bankregel is al aan iets anders gekoppeld');
      const n = fdb.db.prepare("INSERT INTO koppeling (transactie, factuur, bron, methode, zekerheid, volledig, alleen_eigenaar, wie, wanneer) VALUES (?, ?, 'mens', 'sepa_terug', 1, 0, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(t.id, f.id, t.alleen_eigenaar || f.alleen_eigenaar || f.patientkenmerk ? 1 : 0, r.wie, wanneer).changes;
      if (n) D.audit(fdb, { wie: r.wie, wat: 'terug_koppelen', object_soort: 'koppeling', object_id: t.id + ':' + f.id, entiteit: f.entiteit, wanneer });
      return { actie: g.actie, nieuw: n === 1 };
    }
    case 'transactie_verwijderen': return Object.assign({ actie: g.actie }, transactieWeg(fdb, r, g.transactie, nu));
    default: weiger(500, 'onbekend gevolg');
  }
}
function koppelIntern(fdb, r, txId, fId, volledig, nu) {
  if (!ID_RE.test(txId) || !ID_RE.test(String(fId || ''))) weiger(400, 'transactie en factuur nodig');
  const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(txId);
  if (!magTransactie(r, t)) weiger(404, 'bankregel niet gevonden');
  const f = D.factuurVoorKern(fdb, fId);
  if (!f || !magFactuur(r, f)) weiger(404, 'factuur niet gevonden');
  if (f.entiteit !== t.entiteit) weiger(409, 'bankregel en factuur horen bij een andere entiteit');
  // wv3452 (Fable-review M3): een bijschrijving is geen betaling van een factuur, behalve bij een creditnota (geld terug). Een terugboeking van een
  // eigen batch hoort bij het signaal Teruggeboekt (terug_koppelen), niet hier.
  if (Number(t.bedrag_centen) > 0 && !K.isCreditnota(f)) weiger(409, 'dit is een bijschrijving; die telt niet als betaling van deze factuur');
  const wanneer = nuIso(nu);
  // wv3913 (C57, Fable-review facturen-bank M5): "volledig" is een wens; betaald gezien alleen als de gekoppelde betalingen (deze erbij) de
  // factuur ook dekken. Een deelbetaling (40 % met het nummer erin, "Ja, koppel") laat de factuur dus open: deels betaald. De vlag volledig = 1
  // krijgt de koppeling alleen als de dekking niet uit de som volgt (andere valuta, geen geldig bedrag): de som wordt elke keer opnieuw
  // geteld, zodat een latere terugboeking van een termijn de factuur weer open zet (diffreview MOET 1).
  const n = fdb.db.prepare("INSERT INTO koppeling (transactie, factuur, bron, methode, zekerheid, volledig, alleen_eigenaar, wie, wanneer) VALUES (?, ?, 'mens', 'handmatig', 1, 0, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(t.id, f.id, t.alleen_eigenaar || f.alleen_eigenaar || f.patientkenmerk ? 1 : 0, r.wie, wanneer).changes;
  const dk = dekking(fdb, f);
  const vol = !!volledig && dk.dekt;
  if (n && vol && !dk.uit_som) fdb.db.prepare("UPDATE koppeling SET volledig = 1 WHERE transactie = ? AND factuur = ? AND bron = 'mens' AND methode = 'handmatig'").run(t.id, f.id);
  let spoor = f.betaalspoor;
  // wv1415 (diffreview MOET 4): niet als een terugboeking deze betaling opheft (bv. "Ja, koppel" op een batchvoorstel na een terugboeking)
  if (vol && f.betaalspoor && f.betaalspoor !== 'betaald_gezien' && fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j === 1) {
    const ov = K.betaalspoorOvergang(f.betaalspoor, 'bankmatch');
    if (ov.ok) { fdb.db.prepare('UPDATE factuur SET betaalspoor = ?, betaald_gezien_op = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND betaalspoor = ?').run(ov.naar, t.boekdatum, wanneer, f.id, f.betaalspoor); spoor = ov.naar; }
  }
  const deels = !dk.dekt && dk.betaald_centen !== 0 ? { betaald_centen: dk.betaald_centen, rest_centen: dk.rest_centen } : undefined;
  if (n) D.audit(fdb, { wie: r.wie, wat: 'koppelen', object_soort: 'koppeling', object_id: t.id + ':' + f.id, entiteit: f.entiteit, na: { volledig: vol, betaalspoor: spoor, deels: !!deels }, wanneer });
  return { nieuw: n === 1, betaalspoor: spoor, volledig: vol, deels };
}
/*
 * wv3913 (C57, Fable-review facturen-bank M5): dekken de gekoppelde betalingen deze factuur? Dezelfde regel als voldaan() in de bankcontrole
 * (facturen-bank.js): eerst heft elke terugboeking (methode sepa_terug) één betaling op (bij voorkeur een SEPA-koppeling); van wat overblijft
 * dekt een koppeling met volledig = 1, een incasso- of valutakoppeling, een verzamelbetaling (één post aan meer facturen) of een post in een
 * andere valuta dan de factuur (niet op te tellen); anders de som van de posten (afschrijving positief) tegen het factuurbedrag (creditnota: de
 * bijschrijving moet het tegoed dekken), plus wat David liet vervallen (Klopt zo). → { dekt, betaald_centen, rest_centen }; zonder netto betaling dekt hij niet (betaald_centen 0).
 */
// wv3913 (C57, diffreview ronde 4): "Klopt zo (rest vervalt)" = besluit stap betaling, veld rest_vervalt, waarde = het vervallen bedrag in centen.
// Apart van de koppelingen: een latere terugboeking van een termijn zet de factuur dan weer open (netto betaald + vervallen < factuurbedrag).
const KWIJT_WAAR = "stap = 'betaling' AND veld = 'rest_vervalt'";
const KWIJT_SOM = "coalesce(sum(CAST(waarde AS INTEGER)), 0)";
// diffreview ronde 6: een factuur waarvan een deel vervallen is, gaat nooit met het volle bedrag in een batch of naar Cynthia (ook niet als de
// betaling daarna helemaal terugkwam): de rest betaalt David met de hand
const KWIJT_REDEN = 'een deel liet je vervallen (Klopt zo): het bedrag klopt niet meer, betaal de rest met de hand';
function heeftKwijt(fdb, fid) { return !!fdb.db.prepare('SELECT 1 FROM besluit WHERE factuur = ? AND ' + KWIJT_WAAR + ' LIMIT 1').get(fid); }
function dekking(fdb, f) {
  const incl = Number(f.incl);
  const kwijt = Number(fdb.db.prepare('SELECT ' + KWIJT_SOM + ' AS c FROM besluit WHERE factuur = ? AND ' + KWIJT_WAAR).get(f.id).c) || 0;
  const ks = fdb.db.prepare('SELECT k.methode, k.volledig, t.bedrag_centen, t.valuta, (SELECT count(*) FROM koppeling k2 WHERE k2.transactie = k.transactie) AS n ' +
    'FROM koppeling k JOIN bank_transactie t ON t.id = k.transactie WHERE k.factuur = ? ORDER BY k.id').all(f.id);
  // elke terugboeking heft bij voorkeur de betaling met precies zijn bedrag op (diffreview ronde 2), dan een SEPA-koppeling, dan de eerste
  const af = ks.filter((k) => k.methode !== 'sepa_terug' && Number(k.bedrag_centen) < 0);
  const weg = new Set();
  for (const tb of ks.filter((k) => k.methode === 'sepa_terug')) {
    const vrij = af.filter((k) => !weg.has(k)), gelijk = (k) => -Number(k.bedrag_centen) === Number(tb.bedrag_centen), sepa = (k) => /^sepa_/.test(String(k.methode || ''));
    const k = vrij.find((x) => gelijk(x) && sepa(x)) || vrij.find(gelijk) || vrij.find(sepa) || vrij[0];
    if (k) weg.add(k);
  }
  const netto = ks.filter((k) => k.methode !== 'sepa_terug' && !weg.has(k));
  if (!netto.length) return { dekt: false, betaald_centen: 0, rest_centen: Number.isSafeInteger(incl) ? incl - (incl > 0 ? kwijt : 0) : 0 };
  const som = netto.reduce((x, k) => x - Number(k.bedrag_centen), 0);
  const zeker = !Number.isSafeInteger(incl) || netto.some((k) => k.volledig === 1 || k.methode === 'incasso' || k.methode === 'valuta' || Number(k.n) > 1 ||
    (f.valuta && k.valuta && String(f.valuta).toUpperCase() !== String(k.valuta).toUpperCase()));
  const uitSom = incl > 0 ? som + kwijt >= incl : som <= incl;
  const dekt = zeker || uitSom;
  return { dekt, uit_som: !zeker && uitSom, betaald_centen: som, rest_centen: dekt ? 0 : incl - som - (incl > 0 ? kwijt : 0) };
}
// wv3913 (C57): deels betaald = er hangt netto een betaling aan, die dekt de factuur niet en het spoor staat niet op betaald gezien
function deelsVan(fdb, f) {
  if (!f || f.betaalspoor === 'betaald_gezien' || fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j !== 1) return null;
  const dk = dekking(fdb, f);
  return dk.dekt ? null : { betaald_centen: dk.betaald_centen, rest_centen: dk.rest_centen };
}
/*
 * wv3452 (Fable-review facturen-kern M3 / facturen-bank M2; voorwaarde voor fase 3 van "naar Cynthia", ontwerp 19-11 § 4): een koppeling
 * bankregel ↔ factuur losmaken. Alleen David in zijn eigen app, met een verse vingerafdruk. De koppeling gaat weg (naast de bankluis-vervanging
 * de enige DELETE op koppeling), met een rij in ontkoppeling (blijft; tegelijk de afwijsrij: de bankcontrole legt dit paar niet opnieuw) en een
 * auditrij. Hangt er daarna netto geen betaling meer aan de factuur en stond hij op betaald_gezien, dan gaat het betaalspoor terug zoals het
 * stond (kern betaalspoorNaOntkoppel). Een terugboeking (methode sepa_terug) maak je hier niet los: die heft een betaling op en hoort bij het
 * signaal Teruggeboekt. Daarna in dezelfde transactie de bankcontrole: het factuursignaal (nieuwe sleutel na_los) en zo nodig de juiste betaling.
 */
function laatsteSpoorwissel(fdb, factuurId) {
  const a = fdb.db.prepare("SELECT na FROM audit WHERE object_soort = 'factuur' AND object_id = ? AND wat IN ('betaalspoor_toch_incasso','betaalspoor_toch_zelf_betalen','betaalspoor_teruggeboekt') " +
    'ORDER BY wanneer DESC, id DESC LIMIT 1').get(factuurId);
  const na = a ? json(a.na, {}) || {} : {};
  return typeof na.betaalspoor === 'string' ? na.betaalspoor : null;
}
function ontkoppel(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'losmaken doet David in zijn eigen app');
  const txId = String(d.transactie || ''), fId = String(d.factuur || '');
  if (!ID_RE.test(txId) || !ID_RE.test(fId)) weiger(400, 'transactie en factuur nodig');
  const vooraf = fdb.db.prepare('SELECT methode FROM koppeling WHERE transactie = ? AND factuur = ?').get(txId, fId);   // weigeren zonder de vingerafdruk te verbruiken
  if (!vooraf) weiger(404, 'deze koppeling bestaat niet (meer); ververs de lijst');
  if (vooraf.methode === 'sepa_terug') weiger(409, 'dit is een terugboeking; die maak je hier niet los (zie het signaal Teruggeboekt)');
  if (!o || !o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  return D.transactie(fdb, function () {
    const k = fdb.db.prepare('SELECT * FROM koppeling WHERE transactie = ? AND factuur = ?').get(txId, fId);
    const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ?').get(txId);
    const f = D.factuurVoorKern(fdb, fId);
    if (!k || !t || !f) weiger(404, 'deze koppeling bestaat niet (meer); ververs de lijst');
    if (k.methode === 'sepa_terug') weiger(409, 'dit is een terugboeking; die maak je hier niet los (zie het signaal Teruggeboekt)');
    const wanneer = nuIso(nu);
    fdb.db.prepare('DELETE FROM koppeling WHERE id = ?').run(k.id);
    let na = f.betaalspoor;
    if (f.betaalspoor === 'betaald_gezien' && fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(f.id).j !== 1) {
      na = K.betaalspoorNaOntkoppel(f, laatsteSpoorwissel(fdb, f.id));
      if (fdb.db.prepare("UPDATE factuur SET betaalspoor = ?, betaald_gezien_op = NULL, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND betaalspoor = 'betaald_gezien'")
        .run(na, wanneer, f.id).changes !== 1) weiger(409, 'de factuur is intussen gewijzigd; ververs de lijst');
    }
    fdb.db.prepare('INSERT INTO ontkoppeling (transactie, factuur, bron, methode, betaalspoor_voor, betaalspoor_na, alleen_eigenaar, wie, wanneer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(t.id, f.id, k.bron, k.methode == null ? null : kort(k.methode, 40), f.betaalspoor == null ? null : f.betaalspoor, na == null ? null : na,
        k.alleen_eigenaar || t.alleen_eigenaar || f.alleen_eigenaar || f.patientkenmerk ? 1 : 0, r.wie, wanneer);
    D.audit(fdb, { wie: r.wie, wat: 'ontkoppelen', object_soort: 'koppeling', object_id: t.id + ':' + f.id, entiteit: f.entiteit,
      voor: { bron: k.bron, methode: k.methode, betaalspoor: f.betaalspoor }, na: { betaalspoor: na }, wanneer });
    const c = bankcontroleToepassen(fdb, nu);
    const nf = D.factuurVoorKern(fdb, f.id);
    return { transactie: t.id, factuur: f.id, betaalspoor_voor: f.betaalspoor, betaalspoor: nf.betaalspoor,
      controle: { koppelingen: c.koppelingen, signalen: c.signalen, betaald_gezien: c.betaald_gezien } };
  });
}
// Bankregel weghalen (Is hetzelfde bij mogelijk dubbel geüpload): nooit een gekoppelde; sluit ook de open signalen en voorstellen van die post.
function transactieWeg(fdb, r, txId, nu) {
  const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(String(txId || ''));
  if (!magTransactie(r, t)) weiger(404, 'bankregel niet gevonden');
  if (fdb.db.prepare('SELECT 1 FROM koppeling WHERE transactie = ?').get(t.id)) weiger(409, 'deze bankregel is gekoppeld; ontkoppel hem eerst');
  const wanneer = nuIso(nu);
  fdb.db.prepare('UPDATE bank_transactie SET verwijderd_op = ?, verwijderd_door = ? WHERE id = ? AND verwijderd_op IS NULL').run(wanneer, r.wie, t.id);
  sluitVanTransactie(fdb, t.id, r.wie, wanneer);
  D.audit(fdb, { wie: r.wie, wat: 'transactie_verwijderen', object_soort: 'bank_transactie', object_id: t.id, entiteit: t.entiteit, wanneer });
  return { transactie: t.id };
}
function sluitVanTransactie(fdb, txId, wie, wanneer) {
  fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = 'transactie_verwijderd', wie = ?, wanneer = ? WHERE status = 'open' AND soort <> 'mogelijk_dubbel_geupload' " +
    'AND EXISTS (SELECT 1 FROM json_each(signaal.transacties) j WHERE j.value = ?)').run(wie, wanneer, txId);
  fdb.db.prepare("UPDATE voorstel SET status = 'afgewezen', afgehandeld_door = ?, afgehandeld_op = ? WHERE status = 'open' AND transactie = ?").run(wie, wanneer, txId);
}
function signaalRoute(fdb, r, d, nu, o) {
  const id = vraagId(d, 'id');
  const knop = String(d.knop || '');
  return D.transactie(fdb, function () {
    const s = fdb.db.prepare('SELECT * FROM signaal WHERE id = ?').get(id);
    if (!magSignaal(r, s)) weiger(404, 'signaal niet gevonden');
    const opties = {};
    for (const k of ['categorie', 'leverancier', 'transactie', 'toelichting']) if (d[k] !== undefined && d[k] !== null && d[k] !== '') opties[k] = typeof d[k] === 'string' ? kort(d[k], 300) : d[k];
    return signaalAfhandelen(fdb, r, s, knop, opties, nu, o);
  });
}
function voorstelRoute(fdb, r, d, nu) {
  const id = Number(d.id);
  if (!Number.isSafeInteger(id) || id <= 0) weiger(400, 'id ontbreekt of is ongeldig');
  const keuze = d.keuze;
  if (!['bevestig', 'afwijs'].includes(keuze)) weiger(400, 'keuze is bevestig of afwijs');
  return voorstelAfhandelen(fdb, r, id, keuze, nu, null);
}
function voorstelAfhandelen(fdb, r, id, keuze, nu, o) {
  return D.transactie(fdb, function () {
    const v = fdb.db.prepare('SELECT v.*, t.entiteit FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie WHERE v.id = ?').get(id);
    if (!v || (!isEig(r) && (v.alleen_eigenaar || !magEntiteit(r, v.entiteit)))) weiger(404, 'voorstel niet gevonden');
    if (v.status === 'vervallen') weiger(409, 'dit voorstel verviel: ' + (B.VERVAL_TEKST[(json(v.details, {}) || {}).vervallen_reden] || B.VERVAL_TEKST.geen_match) + '; ververs de lijst');
    if (v.status !== 'open') weiger(409, 'het voorstel is al afgehandeld');
    // wv2661: in de groep "Koppel N zekere" de zekerheid opnieuw, in dezelfde transactie, op de rijen in de database
    if (o && o.zeker) { const z = voorstelZeker(fdb, v); if (z) weiger(409, 'niet zeker: ' + z, { code: 'niet_zeker' }); }
    const wanneer = nuIso(nu);
    const uit = { koppelingen: [] };
    if (keuze === 'bevestig') for (const fid of json(v.facturen, []) || []) uit.koppelingen.push(koppelIntern(fdb, r, v.transactie, fid, true, nu));
    fdb.db.prepare("UPDATE voorstel SET status = ?, afgehandeld_door = ?, afgehandeld_op = ? WHERE id = ? AND status = 'open'").run(keuze === 'bevestig' ? 'bevestigd' : 'afgewezen', r.wie, wanneer, v.id);
    D.audit(fdb, { wie: r.wie, wat: 'voorstel_' + keuze, object_soort: 'voorstel', object_id: String(v.id), entiteit: v.entiteit, wanneer, na: o && o.zeker ? { groep: true } : undefined });
    return uit;
  });
}
/*
 * wv2661: is dit koppelvoorstel zeker genoeg voor "Koppel N zekere"? Alleen een afschrijving in euro naar een tegenrekening, waarbij de facturen
 * (één leverancier, dezelfde entiteit, euro, geen creditnota) samen precies het bedrag zijn, geen andere open factuur met hetzelfde bedrag
 * (alternatieven), geen reden in het voorstel (bv. bedrag wijkt af), geen batch zonder kenmerk (sepa_bedrag), geen open signaal op de post of een
 * factuur, en de tegenrekening hoorde al eerder bij die leverancier: in leverancier_iban (een mens kende hem: nagebeld of de feitkaart van wv1323)
 * of via een eerdere afschrijving met dezelfde rekening die de bankcontrole of David aan een factuur van die leverancier koppelde (geen
 * terugboeking, geen handmatige koppeling van een praktijkmanager). Alleen voor een factuur die al beoordeeld is en nog geen betaling heeft, op
 * een afschrijving die nog nergens aan hangt. De rest blijft de losse Ja met de akkoordzin (wv1317). v = voorstelrij. → null (zeker) of de reden.
 */
function voorstelZeker(fdb, v) {
  if (v.status !== 'open') return 'het voorstel is al afgehandeld';
  if (v.methode === 'sepa_bedrag') return 'de bank noemt het batchkenmerk niet';
  const t = fdb.db.prepare('SELECT * FROM bank_transactie WHERE id = ? AND verwijderd_op IS NULL').get(v.transactie);
  if (!t) return 'bankregel ontbreekt';
  if (!(Number.isSafeInteger(t.bedrag_centen) && t.bedrag_centen < 0)) return 'geen afschrijving';
  if (t.valuta !== 'EUR') return 'andere valuta dan euro';
  const tegen = K.ibanNorm(t.tegenpartij_iban);
  if (!tegen) return 'geen tegenrekening';
  const det = json(v.details, {}) || {};
  if (Array.isArray(det.alternatieven) && det.alternatieven.length) return 'er staat nog een factuur met hetzelfde bedrag open';
  if (det.reden) return String(det.reden).slice(0, 60);
  const ids = json(v.facturen, []) || [];
  if (!Array.isArray(ids) || !ids.length) return 'geen factuur';
  const fs = ids.map((fid) => fdb.db.prepare('SELECT * FROM factuur WHERE id = ?').get(String(fid)));
  if (fs.some((f) => !f)) return 'factuur ontbreekt';
  if (fs.some((f) => f.entiteit !== t.entiteit)) return 'andere entiteit';
  if (fs.some((f) => f.valuta !== 'EUR' || !Number.isSafeInteger(f.incl))) return 'factuurbedrag niet in euro';
  if (fs.some((f) => K.isCreditnota(f) || f.incl <= 0)) return 'creditnota';
  // review wv2661 ZOU 2: alleen een factuur die David al beoordeelde, en niets dat al gekoppeld is (de bankcontrole van vannacht kan achterlopen)
  if (fs.some((f) => ['te_beoordelen', 'geen_factuur', 'dubbel'].includes(f.status))) return 'factuur nog niet beoordeeld';
  if (fdb.db.prepare('SELECT 1 FROM koppeling WHERE transactie = ? LIMIT 1').get(t.id)) return 'afschrijving is al gekoppeld';
  if (fdb.db.prepare('SELECT 1 FROM koppeling WHERE factuur IN (' + ids.map(() => '?').join(',') + ') LIMIT 1').get(...ids.map(String))) return 'factuur heeft al een betaling';
  const lev = fs[0].leverancier;
  if (!lev || fs.some((f) => f.leverancier !== lev)) return 'leverancier niet eenduidig';
  if (fs.reduce((n, f) => n + f.incl, 0) !== -t.bedrag_centen) return 'bedrag niet precies gelijk';
  const bekend = fdb.db.prepare('SELECT iban FROM leverancier_iban WHERE leverancier = ?').all(lev).some((x) => K.ibanNorm(x.iban) === tegen) ||
    fdb.db.prepare('SELECT DISTINCT t2.tegenpartij_iban AS i FROM koppeling k JOIN bank_transactie t2 ON t2.id = k.transactie JOIN factuur f2 ON f2.id = k.factuur ' +
      'WHERE f2.leverancier = ? AND t2.id <> ? AND t2.verwijderd_op IS NULL AND t2.tegenpartij_iban IS NOT NULL AND t2.bedrag_centen < 0 ' +
      // review wv2661 ZOU 1: alleen een geborgde koppeling (de bankcontrole zelf, of David), geen handmatige van een praktijkmanager of een terugboeking
      "AND coalesce(k.methode, '') <> 'sepa_terug' AND (k.bron = 'auto' OR k.wie LIKE 'david%')").all(lev, t.id).some((x) => K.ibanNorm(x.i) === tegen);
  if (!bekend) return 'tegenrekening hoorde nog niet eerder bij deze leverancier';
  const sig = fdb.db.prepare("SELECT 1 FROM signaal s WHERE s.status = 'open' AND (EXISTS (SELECT 1 FROM json_each(s.transacties) j WHERE j.value = ?) OR " +
    'EXISTS (SELECT 1 FROM json_each(s.facturen) j WHERE j.value IN (' + ids.map(() => '?').join(',') + '))) LIMIT 1').get(t.id, ...ids.map(String));
  if (sig) return 'open signaal';
  return null;
}
// wv2661: "Koppel N zekere" — hooguit 25 voorstellen, één verse vingerafdruk (alleen Davids eigen app); per voorstel de gewone Ja met de
// zekerheid opnieuw op de pod. Wat niet zeker is gaat niet mee (ook niet als de app het meestuurt) en blijft voor de losse Ja.
function koppelZeker(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang !== 'app') weiger(403, 'koppelen in een groep doet David in zijn eigen app');
  const ids = groepLijst(d, 'voorstellen', (x) => { const id = Number(x); if (!Number.isSafeInteger(id) || id <= 0) weiger(400, 'voorstel ongeldig'); return { id }; });
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  const gekoppeld = [], geweigerd = [];
  for (const x of ids) {
    try { const u = voorstelAfhandelen(fdb, r, x.id, 'bevestig', nu, { zeker: true }); gekoppeld.push({ id: x.id, koppelingen: u.koppelingen.length }); }
    catch (e) { geweigerd.push({ id: x.id, reden: e instanceof RouteFout ? kort(e.fout, 200) : 'onverwachte fout' }); }
  }
  D.audit(fdb, { wie: r.wie, wat: 'koppelen_groep', object_soort: 'voorstel', object_id: 'groep', na: { gekoppeld: gekoppeld.map((x) => x.id), geweigerd: geweigerd.map((x) => x.id) }, wanneer: nuIso(nu) });
  return { gekoppeld, geweigerd };
}

// ───────────────────────────── feitkaarten (wv1323) ─────────────────────────────

/*
 * David 26-10-2026 11:39: "Als ik ja geef op een koppeling, moet heel duidelijk zijn wat ik akkordeer … 'Dit IBAN is van bedrijf Z' (wat een
 * 100% koppeling oplevert qua entiteit, want uniek)"; 12:31 Ja (verse vingerafdruk) op "mag een vaak betaald rekeningnummer na jouw Ja het
 * nabellen vervangen?". Een kaart "Rekening …1234 is van <naam>" staat er alleen als:
 *   - een factuur in Beoordelen dat IBAN noemt en het nu nagebeld moet worden (verse IBAN-poort), het geen eigen rekening is en het IBAN nog
 *     bij geen enkele leverancier hoort (dan beslist de leverancier, niet een kaart);
 *   - de bankhistorie het draagt (facturen-validatie.ibanHistorie: ≥ 3 betalingen over ≥ 60 dagen, steeds dezelfde naam; sinds wv2610 ook
 *     als ≥ 90 % onder die naam staat en die alleen al ≥ 3 betalingen over ≥ 60 dagen telt: de afwijkende naam en datum staan dan op de kaart);
 *   - de naam op elke factuur met dat IBAN (of zijn leverancier) bij die banknaam past; noemt één factuur een andere naam ("Team Salaris"
 *     met de rekening van de Belastingdienst), dan geen kaart: nabellen (gemeten 26-10 op het FV2-archief: 33 van de 70 vreemde factuur-IBAN's
 *     krijgen een kaart, 6 vallen af op de naam);
 *   - David er nog niet over besliste (feit.sleutel; een afgewezen kaart komt niet terug).
 * De kaart wordt elke keer vers berekend; alleen Davids besluit wordt vastgelegd. Alleen de eigenaar ziet en beslist (de IBAN-poort is van hem).
 */
const FEIT_FACTUREN_MAX = 200;
function feitKaarten(fdb, r, nu) {
  if (!isEig(r)) return [];
  const ctx = kernCtx(fdb, nu);
  const eigen = new Set();
  for (const e of ctx.entiteiten) for (const i of e.ibans) eigen.add(K.ibanNorm(i));
  const entNamen = new Map(ctx.entiteiten.map((e) => [e.sleutel, e.naam_kort || e.naam]));
  const besloten = fdb.db.prepare('SELECT 1 FROM feit WHERE sleutel = ?');
  const bekend = fdb.db.prepare('SELECT 1 FROM leverancier_iban WHERE iban = ? LIMIT 1');
  // alleen historie die niet uit een upload van de smalle ingang komt: de bankluis, of een bestand van David of de machinekamer (diffreview
  // wv1323 MOET 1: anders kon een praktijkmanager met een verzonnen export zelf de historie maken en zo het nabellen omzeilen)
  const hist = fdb.db.prepare('SELECT t.boekdatum, t.bedrag_centen, t.tegenpartij_naam, t.entiteit FROM bank_transactie t LEFT JOIN bank_bestand b ON b.id = t.bestand ' +
    "WHERE t.tegenpartij_iban = ? AND t.bedrag_centen < 0 AND t.verwijderd_op IS NULL AND (t.bestand IS NULL OR (b.geupload_door NOT LIKE '%@%' " +
    "AND NOT EXISTS (SELECT 1 FROM gebruiker g WHERE g.ingang = 'fac' AND g.email = b.geupload_door)))");
  const levOpNaam = fdb.db.prepare('SELECT id, naam FROM leverancier WHERE genormaliseerd = ? ORDER BY aangemaakt_op, id LIMIT 2');
  const perIban = new Map();
  for (const x of fdb.db.prepare("SELECT id FROM factuur WHERE status = 'te_beoordelen' ORDER BY aangemaakt_op, id LIMIT " + FEIT_FACTUREN_MAX).all()) {
    const f = D.factuurVoorKern(fdb, x.id);
    if (!f) continue;
    const lev = leverancierKern(fdb, f.leverancier_id);
    // alleen als nabellen Bevestigen nu echt tegenhoudt (een al nagebelde factuur zonder leverancier niet; diffreview KAN 8)
    if (!K.magBevestigen(Object.assign({}, f, { status: 'te_beoordelen' }), { leverancier: lev, ctx }).redenen.some((x) => /nabellen/.test(x))) continue;
    const onbekend = K.ibanPoort(f, lev, ctx).onbekend;
    for (const iban of onbekend) {
      if (eigen.has(iban)) continue;
      if (!perIban.has(iban)) {
        let k = null;
        if (!besloten.get('iban:' + iban) && !bekend.get(iban)) {
          const h = V.ibanHistorie(hist.all(iban));
          if (h.ok) k = { iban, h, facturen: [], levs: new Map(), botsing: false };
        }
        perIban.set(iban, k);
      }
      const k = perIban.get(iban);
      if (!k) continue;
      const naam = lev ? lev.naam : f.leverancier_naam;
      // geen naam op de factuur en geen leverancier: niets in de gegevens verbindt de afzender met de rekeninghouder (diffreview ZOU 3). Wel
      // een kaart (Davids eigen voorbeeld, de huurfactuur, heeft geen herkende naam; geld naar een rekening met deze historie levert een
      // vervalser niets op), maar de kaart zegt het hardop: kijk op het stuk, Ja maakt deze naam de leverancier van deze factuur.
      if (!naam) k.zonderNaam = true;
      else if (!V.naamVerwant(naam, k.h.naam)) k.botsing = true;
      if (lev) k.levs.set(lev.id, lev.naam);
      k.facturen.push(f);
      if (onbekend.length > 1) k.meer = true;
    }
  }
  const uit = [];
  for (const k of perIban.values()) {
    // twee verschillende leveranciers voor één rekening, of een factuur met een andere naam: geen kaart, nabellen
    if (!k || k.botsing || k.levs.size > 1 || !k.facturen.length) continue;
    let leverancier = k.levs.size ? { id: [...k.levs.keys()][0], naam: [...k.levs.values()][0] } : null;
    const naam = leverancier ? leverancier.naam : kort(V.vollereNaam((k.facturen.find((f) => f.leverancier_naam) || {}).leverancier_naam, k.h.naam), 200);
    if (!leverancier) {
      const l = levOpNaam.all(K.normNaam(naam));
      if (l.length > 1) continue;   // twee leveranciers met dezelfde naam: niet raden
      if (l.length === 1) leverancier = { id: l[0].id, naam: l[0].naam };
    }
    const facturen = k.facturen.map((f) => ({ id: f.id, nummer: f.nummer, leverancier_naam: f.leverancier_naam, incl: f.incl, valuta: f.valuta, entiteit: f.entiteit }));
    const kaart = { iban: k.iban, naam: leverancier ? leverancier.naam : naam, bank_naam: k.h.naam, namen: k.h.namen, aantal: k.h.aantal, eerste: k.h.eerste,
      laatste: k.h.laatste, entiteiten: k.h.entiteiten.map((e) => entNamen.get(e) || e), facturen, leverancier_bestaat: !!leverancier, nog_onbekend: !!k.meer, zonder_naam: !!k.zonderNaam,
      afwijkend: k.h.afwijkend || [], aantal_passend: k.h.aantal_passend, aantal_afwijkend: k.h.aantal_afwijkend || 0 };
    // wat David akkordeert, vast: naam, leverancier en de facturen die vrijkomen; Ja geldt alleen voor precies deze kaart (diffreview MOET 2)
    // wv2610: ook de afwijkende namen (een nieuwe uitschieter maakt een nieuwe kaart; een Ja geldt niet voor een uitschieter die David niet zag)
    // (review MOET 2: de hele lijst, die ibanHistorie niet afkapt, plus het totaal afwijkende betalingen)
    const af = (k.h.afwijkend || []).map((a) => [a.naam, a.aantal, a.laatste]);
    const versie = D.sha256(Buffer.from(JSON.stringify([k.iban, kaart.naam, leverancier ? leverancier.id : null, k.h.naam, facturen.map((f) => f.id).sort()]
      .concat(af.length ? [af, k.h.aantal_afwijkend] : [])), 'utf8')).slice(0, 16);
    uit.push({ sleutel: 'iban:' + k.iban, versie, soort: 'iban', rekening: eind4(k.iban), naam: kaart.naam, bank_naam: kaart.bank_naam, aantal: k.h.aantal, eerste: k.h.eerste,
      laatste: k.h.laatste, dagen: k.h.dagen, namen: k.h.namen, afwijkend: kaart.afwijkend, entiteiten: k.h.entiteiten, facturen, leverancier, uitleg: B.feitUitleg(kaart) });
  }
  return uit;
}
// Ja / Nee op een feitkaart. Ja vraagt een verse vingerafdruk (zelfde gewicht als Nagebeld: het vervangt het nabellen); Nee niet (dan blijft
// het nabellen, het veilige pad). Beide alleen als de kaart er nu nog precies zo staat (vers berekend in deze transactie).
function feitRoute(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (r.ingang === 'fac') weiger(403, 'een rekeningnummer zet David vrij, in zijn eigen app', { alleen_david: true });
  const sleutel = String(d.sleutel || '');
  if (!/^iban:[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(sleutel)) weiger(400, 'sleutel ontbreekt of is ongeldig');
  const keuze = d.keuze;
  if (!['bevestig', 'afwijs'].includes(keuze)) weiger(400, 'keuze is bevestig of afwijs');
  if (!/^[0-9a-f]{16}$/.test(String(d.versie || ''))) weiger(400, 'versie van de kaart ontbreekt');
  return D.transactie(fdb, function () {
    const k = feitKaarten(fdb, r, nu).find((x) => x.sleutel === sleutel);
    if (!k) {
      const b = fdb.db.prepare('SELECT status FROM feit WHERE sleutel = ?').get(sleutel);
      weiger(409, b ? 'over deze rekening besliste je al (' + (b.status === 'bevestigd' ? 'ja' : 'nee') + ')' : 'deze kaart geldt niet meer; ververs de lijst');
    }
    if (k.versie !== d.versie) weiger(409, 'de kaart is intussen veranderd (naam of facturen); bekijk hem opnieuw', { kaart_veranderd: true });
    if (keuze === 'bevestig') {
      if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
      o.versVerbruik();
    }
    const wanneer = nuIso(nu), iban = sleutel.slice('iban:'.length);
    const bewijs = { aantal: k.aantal, eerste: k.eerste, laatste: k.laatste, dagen: k.dagen, namen: k.namen, entiteiten: k.entiteiten, facturen: k.facturen.map((f) => f.id) };
    if (k.afwijkend && k.afwijkend.length) bewijs.afwijkend = k.afwijkend;   // wv2610: de uitschieter die David zag
    if (keuze === 'afwijs') {
      const id = D.voegToe(fdb, 'feit', { soort: 'iban', sleutel, iban: iban, factuur: k.facturen[0].id, naam: k.naam, bewijs, status: 'afgewezen', wie: r.wie, wanneer });
      D.audit(fdb, { wie: r.wie, wat: 'feit_afgewezen', object_soort: 'feit', object_id: String(id), na: { rekening: k.rekening, naam: k.naam }, wanneer });
      return { feit: 'afgewezen' };
    }
    let lev = k.leverancier, nieuw = false;
    if (!lev) {
      lev = { id: D.nieuwId(), naam: k.naam };
      D.voegToe(fdb, 'leverancier', { id: lev.id, naam: lev.naam, genormaliseerd: K.normNaam(lev.naam), aangemaakt_op: wanneer });
      nieuw = true;
    }
    const feitId = D.voegToe(fdb, 'feit', { soort: 'iban', sleutel, iban: iban, leverancier: lev.id, factuur: k.facturen[0].id, naam: k.naam, bewijs, status: 'bevestigd', wie: r.wie, wanneer });
    fdb.db.prepare("INSERT INTO leverancier_iban (leverancier, iban, toegevoegd_door, toegevoegd_op, bron, feit) VALUES (?, ?, ?, ?, 'bankhistorie', ?)").run(lev.id, iban, r.wie, wanneer, feitId);
    // de facturen die het nabellen tegenhield: leverancier zetten (als die nog leeg is), IBAN-poort opnieuw, besluitrij
    const ctx = kernCtx(fdb, nu), levKern = leverancierKern(fdb, lev.id);
    const facturen = [];
    for (const fk of k.facturen) {
      const f = D.factuurVoorKern(fdb, fk.id);
      if (!f || f.status !== 'te_beoordelen') continue;
      const levId = f.leverancier_id || lev.id;
      const lk = levId === lev.id ? levKern : leverancierKern(fdb, levId);
      const nieuwF = Object.assign({}, f, { leverancier_id: levId });
      // controles opnieuw zoals bij wijzig (een bestaande leverancier brengt bv. zijn mediaan mee; diffreview ZOU 7)
      const va = K.valideer(nieuwF, ctx, { leverancier: lk });
      const ip = K.ibanPoort(nieuwF, lk, ctx);
      const u = fdb.db.prepare('UPDATE factuur SET leverancier = ?, controles = ?, intern = ?, iban_nieuw = ?, ibans_onbekend = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND versie = ? AND status = \'te_beoordelen\'')
        .run(levId, JSON.stringify(va.controles), va.intern ? 1 : 0, ip.iban_nieuw ? 1 : 0, JSON.stringify(ip.onbekend), wanneer, f.id, f.versie);
      if (u.changes !== 1) weiger(409, 'een factuur is intussen gewijzigd; ververs de lijst');
      besluitRij(fdb, f.id, K.besluit('iban', 'bankhistorie', iban, 'mens', 'rekening ' + eind4(iban) + ' is van ' + lev.naam + ' (' + k.aantal + ' betalingen sinds ' + k.eerste +
        '); bevestigd in Bankcontrole' + (f.leverancier_id ? '' : '; leverancier gezet')), r.wie, wanneer);
      const na = D.factuurVoorKern(fdb, f.id);
      facturen.push({ id: f.id, bevestigen: K.magBevestigen(na, poortVoor(fdb, na, ctx)) });
    }
    D.audit(fdb, { wie: r.wie, wat: 'feit_bevestigd', object_soort: 'feit', object_id: String(feitId), na: { rekening: k.rekening, leverancier: lev.id, nieuwe_leverancier: nieuw,
      facturen: facturen.map((f) => f.id), aantal: k.aantal, eerste: k.eerste }, wanneer });
    return { feit: 'bevestigd', leverancier: { id: lev.id, naam: lev.naam, nieuw }, facturen };
  });
}

// ───────────────────────────── bankcontrole toepassen ─────────────────────────────

// wv1360 (diffreview MOET 2): rekeningen van betaaldiensten en derdengelden, alleen op naam ("X via Mollie", PayPal, Amazon Payments …): per
// rekening het aantal afschrijvingen met zo'n naam. De bankcontrole telt de post zelf niet mee, zodat één getypte naam een rekening niet
// tot verzamelrekening maakt. Niet op "verschillende namen": dat is juist het fraudepatroon (bekende naam op andermans rekening).
const VERZAMEL_EXTRA = /\b(amazon payments|alipay|unzer|ppro|nuvei|paysera|riverty|afterpay|worldpay|globalcollect|global collect|gc re|pay-nxt|unifiedpost|cm\.com|betaalverzoek|ticketingpayments)\b/i;
function verzamelNaam(n) { const t = String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); return V.VERZAMEL_RE.test(t) || VERZAMEL_EXTRA.test(t); }
function verzamelTellingen(fdb) {
  const uit = {};
  for (const r of fdb.db.prepare('SELECT tegenpartij_iban AS iban, tegenpartij_naam AS naam, count(*) AS n FROM bank_transactie WHERE verwijderd_op IS NULL AND bedrag_centen < 0 ' +
    "AND tegenpartij_iban IS NOT NULL AND tegenpartij_naam IS NOT NULL AND tegenpartij_naam <> '' GROUP BY tegenpartij_iban, tegenpartij_naam").all()) {
    if (verzamelNaam(r.naam)) uit[r.iban] = (uit[r.iban] || 0) + r.n;
  }
  return uit;
}
/*
 * De bankcontrole (facturen-bank.js, puur) over de stand van de laatste 400 dagen, en de uitkomst toepassen in de lopende transactie:
 * automatische koppelingen, voorstellen, uitzonderingen, betaalspoor, nieuwe signalen en heropende gesluimerde signalen. Nooit twee keer
 * hetzelfde signaal (sleutel uniek).
 */
function bankcontroleToepassen(fdb, nu) {
  const vandaag = dagAmsterdam(nu), van = K.plusDagen(vandaag, -BANK_DAGEN), wanneer = nuIso(nu);
  const transacties = fdb.db.prepare('SELECT * FROM bank_transactie WHERE verwijderd_op IS NULL AND boekdatum >= ?').all(van).map((t) => Object.assign({}, t, {
    alleen_eigenaar: !!t.alleen_eigenaar, is_incasso: !!t.is_incasso }));
  const facturen = fdb.db.prepare("SELECT * FROM factuur WHERE status NOT IN ('geen_factuur') AND (factuurdatum IS NULL OR factuurdatum >= ? OR betaalspoor IN ('te_betalen','ingevoerd','incasso_verwacht'))")
    .all(K.plusDagen(van, -60)).map((f) => Object.assign({}, f, { patientkenmerk: !!f.patientkenmerk, alleen_eigenaar: !!f.alleen_eigenaar }));
  // wv3913 (C57): wat David bij "deels betaald" liet vervallen (Klopt zo) telt bij de bankcontrole mee als gedekt
  const kwijt = new Map(fdb.db.prepare("SELECT factuur, " + KWIJT_SOM + " AS c FROM besluit WHERE " + KWIJT_WAAR + " GROUP BY factuur").all().map((x) => [x.factuur, Number(x.c) || 0]));
  for (const f of facturen) if (kwijt.has(f.id)) f.kwijt_centen = kwijt.get(f.id);
  const ibans = {};
  for (const k of fdb.db.prepare('SELECT entiteit, iban FROM rekening').all()) (ibans[k.entiteit] = ibans[k.entiteit] || []).push(k.iban);
  const leveranciers = leverancierLijst(fdb);
  // wv2244 (review MOET 1): het archief kent geen leverancier-id, alleen de naam; een leverancier met dezelfde naam telt als "met facturen"
  const archiefNamen = new Set(fdb.db.prepare('SELECT DISTINCT leverancier_naam AS n FROM factuur_archief WHERE leverancier_naam IS NOT NULL').all().map((r) => K.normNaam(r.n)).filter(Boolean));
  const inv = {
    vandaag, transacties, facturen, leveranciers,
    uitzonderingen: fdb.db.prepare('SELECT * FROM uitzondering WHERE actief = 1').all(),
    entiteiten: entiteitenRijen(fdb).map((e) => ({ sleutel: e.sleutel, ibans: ibans[e.sleutel] || [] })),
    rekeningen: fdb.db.prepare('SELECT iban, entiteit, controle, bank_formaat, alleen_eigenaar FROM rekening').all(),
    koppelingen: fdb.db.prepare('SELECT transactie, factuur, bron, methode, volledig FROM koppeling').all().map((k) => ({ transactie: k.transactie, factuur: k.factuur, bron: k.bron,
      methode: k.methode, volledig: k.volledig === 1 ? true : k.volledig === 0 ? false : undefined })),
    opdrachten: fdb.db.prepare('SELECT id, factuur, entiteit, status, poging FROM opdracht WHERE factuur IS NOT NULL').all(),
    bestaandeSignalen: fdb.db.prepare('SELECT sleutel, status, sluimer_tot FROM signaal').all(),
    afgewezenVoorstellen: fdb.db.prepare("SELECT sleutel FROM voorstel WHERE status = 'afgewezen'").all().map((v) => v.sleutel),
    ontkoppeld: fdb.db.prepare('SELECT id, transactie, factuur, wanneer FROM ontkoppeling').all(),   // wv3452: door David losgemaakt → niet opnieuw
    verzamelTel: verzamelTellingen(fdb), verzamelNaam, geen_factuur_signaal: ZONDER_FACTUUR.aan,   // wv2260
    sepa: sepaVoorControle(fdb, nuIso(Date.parse(van + 'T00:00:00Z'))),   // wv1405: eigen batches (PmtInfId + totaal)
    afwijkend: afwijkendVoorControle(fdb, vandaag),   // wv1326: incasso's ruim boven hun gebruikelijke band (alleen na de startdatum)
    // wv2244: tegenpartijen met facturen (de ingebouwde regels salaris/winstvoorschot gelden daar niet)
    metFacturen: {
      ibans: fdb.db.prepare("SELECT iban FROM factuur WHERE iban IS NOT NULL AND status <> 'geen_factuur' UNION SELECT iban FROM factuur_archief WHERE iban IS NOT NULL").all().map((r) => r.iban),
      leveranciers: fdb.db.prepare("SELECT DISTINCT leverancier FROM factuur WHERE leverancier IS NOT NULL AND status <> 'geen_factuur'").all().map((r) => r.leverancier)
        .concat(leveranciers.filter((l) => archiefNamen.has(K.normNaam(l.naam))).map((l) => l.id)),
    },
  };
  const uit = B.bankcontrole(inv);
  const tel = { koppelingen: 0, voorstellen: 0, uitzonderingen: 0, betaald_gezien: 0, signalen: 0, heropend: 0 };
  const txMap = new Map(transacties.map((t) => [t.id, t]));
  for (const k of uit.koppelingen) tel.koppelingen += fdb.db.prepare('INSERT INTO koppeling (transactie, factuur, bron, methode, zekerheid, alleen_eigenaar, wanneer) VALUES (?, ?, \'auto\', ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(k.transactie, k.factuur, k.methode || null, k.zekerheid == null ? null : Math.min(1, Math.max(0, k.zekerheid)), k.alleen_eigenaar ? 1 : 0, wanneer).changes;
  for (const v of uit.voorstellen) {
    const n = fdb.db.prepare('INSERT INTO voorstel (sleutel, transactie, facturen, methode, zekerheid, details, alleen_eigenaar, aangemaakt_op) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sleutel) DO NOTHING')
      .run(v.sleutel, v.transactie, JSON.stringify(v.facturen), v.methode || null, v.zekerheid == null ? null : v.zekerheid,
        JSON.stringify({ alternatieven: v.alternatieven || [], tegenpartij_geborgd: !!v.tegenpartij_geborgd, verschil_centen: v.verschil_centen, creditnota: v.creditnota, reden: v.reden }),
        v.alleen_eigenaar ? 1 : 0, wanneer).changes;
    tel.voorstellen += n;
    // wv1317: een open voorstel krijgt de verse methode, zekerheid en details (alternatieven kunnen wegvallen); een vervallen voorstel dat de
    // controle weer precies zo voorstelt, gaat weer open (de stand veranderde terug), zonder de oude vervalreden (diffreview MOET 2)
    if (!n) {
      const vers = JSON.stringify({ alternatieven: v.alternatieven || [], tegenpartij_geborgd: !!v.tegenpartij_geborgd, verschil_centen: v.verschil_centen, creditnota: v.creditnota, reden: v.reden });
      fdb.db.prepare("UPDATE voorstel SET methode = ?, zekerheid = ?, details = ? WHERE sleutel = ? AND status = 'open'").run(v.methode || null, v.zekerheid == null ? null : v.zekerheid, vers, v.sleutel);
      const oud = fdb.db.prepare("SELECT id FROM voorstel WHERE sleutel = ? AND status = 'vervallen'").get(v.sleutel);
      if (oud && fdb.db.prepare("UPDATE voorstel SET status = 'open', afgehandeld_door = NULL, afgehandeld_op = NULL, methode = ?, zekerheid = ?, details = ? WHERE id = ? AND status = 'vervallen'")
        .run(v.methode || null, v.zekerheid == null ? null : v.zekerheid, vers, oud.id).changes) {
        tel.voorstellen_heropend = (tel.voorstellen_heropend || 0) + 1;
        D.audit(fdb, { wie: 'bankcontrole', wat: 'voorstel_heropend', object_soort: 'voorstel', object_id: String(oud.id), voor: { status: 'vervallen' }, na: { status: 'open' }, wanneer });
      }
    }
  }
  tel.voorstellen_vervallen = voorstellenHerbeoordelen(fdb, uit, txMap, facturen, wanneer);
  for (const u of uit.uitzonderingen) tel.uitzonderingen += fdb.db.prepare('UPDATE bank_transactie SET categorie = ?, uitzondering = ? WHERE id = ? AND categorie IS NULL')
    .run(u.categorie, u.uitzondering || null, u.transactie).changes;
  // wv2260 (review MOET 1): uit → elk open exemplaar dicht met de eigen afhandeling (ook die een ingebouwde regel zou sluiten); aan → wv2244
  if (!ZONDER_FACTUUR.aan) tel.zonder_factuur_dicht = zonderFactuurDicht(fdb, wanneer);
  tel.ingebouwd_dicht = ingebouwdSignalenDicht(fdb, uit.uitzonderingen, wanneer);
  for (const b of uit.betaalspoor) {
    if (b.gebeurtenis === 'teruggeboekt') {
      const n = terugZet(fdb, { id: b.factuur, betaalspoor: b.van }, wanneer);
      if (n) D.audit(fdb, { wie: 'bankcontrole', wat: 'betaalspoor_teruggeboekt', object_soort: 'factuur', object_id: b.factuur, voor: { betaalspoor: b.van }, na: { betaalspoor: 'te_betalen' }, wanneer });
      tel.teruggeboekt = (tel.teruggeboekt || 0) + n;
      continue;
    }
    // de laatst geboekte afschrijving onder de nieuwe koppelingen (niet een terugboeking; diffreview wv1415 KLEIN 1)
    const tx = uit.koppelingen.filter((k) => k.factuur === b.factuur && k.methode !== 'sepa_terug').map((k) => txMap.get(k.transactie)).filter((t) => t && t.bedrag_centen < 0)
      .sort((x, y) => (x.boekdatum < y.boekdatum ? 1 : x.boekdatum > y.boekdatum ? -1 : 0))[0];
    tel.betaald_gezien += fdb.db.prepare('UPDATE factuur SET betaalspoor = ?, betaald_gezien_op = ?, bijgewerkt_op = ?, versie = versie + 1 WHERE id = ? AND betaalspoor = ?')
      .run(b.naar, tx ? tx.boekdatum : vandaag, wanneer, b.factuur, b.van).changes;
  }
  // wv944: geen signaal over historie. Een signaal mét bankregels die allemaal vóór de startdatum liggen valt weg (archief, wel doorzoekbaar);
  // signalen zonder bankregels (factuursignalen) blijven altijd (Fable wv944 #1). Zonder startdatum: ongewijzigd.
  const start = startdatumVan(fdb);
  const historie = (s) => !!start && Array.isArray(s.transacties) && s.transacties.length > 0 &&
    s.transacties.every((id) => { const t = txMap.get(id); return !!t && t.boekdatum < start; });
  for (const s of uit.signalen) { if (historie(s)) { tel.historie_stil = (tel.historie_stil || 0) + 1; continue; } tel.signalen += signaalInvoegen(fdb, s, wanneer); }
  for (const h of uit.heropenen) tel.heropend += fdb.db.prepare("UPDATE signaal SET status = 'open', sluimer_tot = NULL WHERE sleutel = ? AND status = 'afgehandeld'").run(h.sleutel).changes;
  // wv2057: een factuursignaal (niet gezien / niet betaald / incasso niet gezien) waarvan de betaling alsnog binnenkwam en gekoppeld is, gaat
  // vanzelf dicht (afhandeling vanzelf_gezien, auditrij); anders bleef "ingevoerd, niet gezien" open staan naast een betaalde factuur.
  const netto = fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j');
  // Ook: "ingevoerd, niet gezien" van een factuur die niet meer op ingevoerd staat (Ongedaan, teruggeboekt) vervalt (afhandeling
  // niet_meer_ingevoerd); opnieuw invoeren is dan een nieuwe gebeurtenis met een eigen signaal (diffreview ZOU 4).
  const spoor = fdb.db.prepare('SELECT * FROM factuur WHERE id = ?');
  let verw = null;
  // natoets ZOU 1: Ongedaan en opnieuw ingevoerd tussen twee controles: de factuur staat weer op ingevoerd, maar met een andere verwachte datum
  const andereDatum = (s, fids) => {
    if (s.soort !== 'ingevoerd_niet_gezien' || fids.length !== 1) return false;
    const f = spoor.get(fids[0]), d = json(s.details, {}) || {};
    if (!f || f.betaalspoor !== 'ingevoerd' || !d.verwacht) return false;
    if (!verw) verw = { dekking: bankDekking(fdb), actief: bankActief(fdb, vandaag), sepa: inv.sepa, rekeningen: inv.rekeningen, vandaag };
    const v = B.betaalVerwachting(f, verw);
    return !!v && v.verwacht !== d.verwacht;
  };
  // wv3913 (C57): per factuur telt alleen het jongste open restsignaal (nieuwe set deelbetalingen = nieuwe sleutel); oudere gaan dicht als 'bijgewerkt'
  const nieuwsteDeels = new Map();
  for (const x of fdb.db.prepare("SELECT id, facturen FROM signaal WHERE status = 'open' AND soort = 'te_betalen_niet_betaald' AND json_extract(details, '$.deels') IS NOT NULL ORDER BY aangemaakt_op, rowid").all())
    for (const fid of json(x.facturen, []) || []) nieuwsteDeels.set(fid, x.id);
  // wv3912 (C54): ook "Betaling teruggeboekt" na een teruggeboekte incasso (details.storno) gaat dicht als de leverancier opnieuw incasseerde
  for (const s of fdb.db.prepare("SELECT id, facturen, entiteit, soort, details FROM signaal WHERE status = 'open' AND soort IN ('ingevoerd_niet_gezien','te_betalen_niet_betaald','incasso_niet_gezien','teruggeboekt')").all()) {
    const fids = json(s.facturen, []) || [];
    if (!fids.length) continue;
    if (s.soort === 'teruggeboekt' && !((json(s.details, {}) || {}).storno)) continue;
    // wv3913 (C57): een restsignaal (details.deels) gaat pas dicht als de rest betaald is, of 'bijgewerkt' als er intussen een andere deelbetaling hangt
    const dd = s.soort === 'te_betalen_niet_betaald' ? ((json(s.details, {}) || {}).deels || null) : null;
    if (dd) {
      const f = spoor.get(fids[0]);
      const dk = f ? dekking(fdb, f) : { dekt: true };
      const afd = dk.dekt || !f || f.betaalspoor === 'betaald_gezien' ? 'vanzelf_gezien'
        : nieuwsteDeels.get(fids[0]) !== s.id || netto.get(fids[0]).j !== 1 ? 'bijgewerkt' : null;   // nieuwere set, of losgemaakt (dan het gewone signaal)
      if (!afd) continue;
      if (!fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = ?, wie = 'bankcontrole', wanneer = ? WHERE id = ? AND status = 'open'").run(afd, wanneer, s.id).changes) continue;
      tel[afd] = (tel[afd] || 0) + 1;
      D.audit(fdb, { wie: 'bankcontrole', wat: 'signaal_' + afd, object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit || null, voor: { status: 'open' },
        na: { status: 'afgehandeld', soort: s.soort }, wanneer });
      continue;
    }
    // wv3981: "incasso niet gezien" wordt niet meer gemaakt (David 23-11-2026); een nog open signaal van die soort gaat vanzelf dicht
    const af = fids.every((id) => netto.get(id).j === 1) ? 'vanzelf_gezien'
      : s.soort === 'incasso_niet_gezien' ? 'niet_meer_gemeld'
      : s.soort === 'ingevoerd_niet_gezien' && (fids.every((id) => { const x = spoor.get(id); return !x || (x.betaalspoor !== 'ingevoerd' && x.betaalspoor !== 'betaald_gezien'); }) ||
        andereDatum(s, fids)) ? 'niet_meer_ingevoerd' : null;
    if (!af) continue;
    if (!fdb.db.prepare("UPDATE signaal SET status = 'afgehandeld', afhandeling = ?, wie = 'bankcontrole', wanneer = ? WHERE id = ? AND status = 'open'").run(af, wanneer, s.id).changes) continue;
    tel[af] = (tel[af] || 0) + 1;
    D.audit(fdb, { wie: 'bankcontrole', wat: 'signaal_' + af, object_soort: 'signaal', object_id: s.id, entiteit: s.entiteit || null, voor: { status: 'open' },
      na: { status: 'afgehandeld', soort: s.soort }, wanneer });
  }
  return tel;
}

/*
 * wv2057 (David 30-10-2026: "Zo ben jij de failsafe: heb ik de SEPA wel goed ingeladen? Heb ik een foutje gemaakt?"). Per eigen rekening de
 * laatste boekdatum die binnen is (facturen-bank.betaalVerwachting meet daarmee of de bank al voorbij de termijn is).
 */
function bankActief(fdb, vandaag) {
  return new Set(fdb.db.prepare('SELECT DISTINCT eigen_iban FROM bank_transactie WHERE verwijderd_op IS NULL AND bedrag_centen < 0 AND boekdatum >= ?')
    .all(K.plusDagen(vandaag, -BANK_DAGEN)).map((r) => K.ibanNorm(r.eigen_iban)).filter(Boolean));
}
function bankDekking(fdb) {
  const m = new Map();
  for (const r of fdb.db.prepare('SELECT eigen_iban, max(boekdatum) AS tot FROM bank_transactie WHERE verwijderd_op IS NULL GROUP BY eigen_iban').all()) {
    const i = K.ibanNorm(r.eigen_iban);
    if (i && r.tot && (!m.has(i) || r.tot > m.get(i))) m.set(i, r.tot);
  }
  return m;
}
/*
 * wv2057: het bericht aan David (de pod stuurt het in de app; server.js facturenBetaalMelding, alleen 07:00–23:00). Twee soorten, elk
 * één keer (grondwet 10; gemeld staat in meta BETAALMELDING_SLEUTEL, sleutel = signaal- of voorstelsleutel):
 *  - open signaal "ingevoerd, niet gezien" (de bank is voorbij de termijn en de betaling staat er niet), alleen als de factuur nog op
 *    ingevoerd staat; een hele SEPA-batch die ontbreekt wordt één regel;
 *  - open koppelvoorstel waarbij de bank het kenmerk of factuurnummer noemt maar het bedrag afwijkt (reden 'bedrag wijkt af' of 'kenmerk
 *    klopt, bedrag niet'), voor een factuur die David zelf betaalt (ingevoerd of te betalen).
 * Alleen wat de afgelopen BETAALMELDING_DAGEN speelde (geen oude historie bij de eerste ronde). Puur lezen; gemeld zetten doet
 * betaalMeldingGemeld nadat het bericht bezorgd is. → null of { tekst, sleutels, sleutel (alle sleutels samen; server.js hasht hem voor de dubbelcontrole van /bericht), aantal }.
 */
const BETAALMELDING_SLEUTEL = 'betaalmelding_gemeld', BETAALMELDING_DAGEN = 45, BETAALMELDING_BEWAAR = 400, BETAAL_ACHTER_WERKDAGEN = 5;
function betaalMeldingGemeldLees(fdb) { const g = json(D.metaLees(fdb, BETAALMELDING_SLEUTEL), {}); return g && typeof g === 'object' && !Array.isArray(g) ? g : {}; }
function betaalMeldingen(fdb, nu) {
  const vandaag = dagAmsterdam(nu), van = K.plusDagen(vandaag, -BETAALMELDING_DAGEN);
  const gemeld = betaalMeldingGemeldLees(fdb);
  const entNaam = new Map(entiteitenRijen(fdb).map((e) => [e.sleutel, e.naam_kort || e.naam || e.sleutel]));
  const levNaam = (f) => { const l = f.leverancier ? fdb.db.prepare('SELECT naam FROM leverancier WHERE id = ?').get(f.leverancier) : null; return (l && l.naam) || f.leverancier_naam || null; };
  const fq = fdb.db.prepare('SELECT * FROM factuur WHERE id = ?');
  const items = [];
  for (const s of fdb.db.prepare("SELECT * FROM signaal WHERE status = 'open' AND soort = 'ingevoerd_niet_gezien' ORDER BY aangemaakt_op").all()) {
    if (gemeld['sig:' + s.sleutel]) continue;
    const d = json(s.details, {}) || {}, fid = (json(s.facturen, []) || [])[0], f = fid ? fq.get(fid) : null;
    if (!f || f.betaalspoor !== 'ingevoerd' || !K.isIsoDatum(d.verwacht) || d.verwacht < van) continue;
    items.push({ sleutel: 'sig:' + s.sleutel, soort: 'niet_gezien', factuur: f.id, verwacht: d.verwacht, dekking: d.dekking || null, batch: d.batch || null,
      batch_regels: Number(d.batch_regels) || 0, centen: f.incl, leverancier: levNaam(f), entiteit: entNaam.get(f.entiteit) || f.entiteit, nummer: f.nummer || null });
  }
  const levIban = fdb.db.prepare('SELECT 1 FROM leverancier_iban WHERE leverancier = ? AND iban = ?');
  for (const v of fdb.db.prepare("SELECT v.*, t.boekdatum, t.bedrag_centen, t.tegenpartij_naam, t.tegenpartij_iban FROM voorstel v JOIN bank_transactie t ON t.id = v.transactie " +
    "WHERE v.status = 'open' AND t.verwijderd_op IS NULL AND t.bedrag_centen < 0 AND t.boekdatum >= ? ORDER BY v.id").all(van)) {
    const det = json(v.details, {}) || {};
    if (gemeld['vs:' + v.sleutel] || !['bedrag wijkt af', 'kenmerk klopt, bedrag niet'].includes(det.reden)) continue;
    const fs = (json(v.facturen, []) || []).map((id) => fq.get(id)).filter(Boolean);
    if (!fs.length || !fs.some((f) => ['ingevoerd', 'te_betalen'].includes(f.betaalspoor))) continue;
    // diffreview ZOU 6: een factuurnummer alleen bewijst niet dat het geld naar deze leverancier ging (nummers komen bij meer leveranciers
    // voor); 'kenmerk klopt, bedrag niet' alleen melden als de rekening van de post die van de factuur is of bij de leverancier hoort
    const tegen = K.ibanNorm(v.tegenpartij_iban);
    if (det.reden !== 'bedrag wijkt af' && !(tegen && fs.some((f) => K.ibanNorm(f.iban) === tegen || (f.leverancier && levIban.get(f.leverancier, tegen))))) continue;
    const som = fs.reduce((x, f) => x + (Number(f.incl) || 0), 0);
    if (som === -v.bedrag_centen) continue;
    items.push({ sleutel: 'vs:' + v.sleutel, soort: 'afwijkend', facturen: fs.map((f) => f.id), boekdatum: v.boekdatum, betaald: -v.bedrag_centen, centen: som,
      tegenpartij: v.tegenpartij_naam ? String(v.tegenpartij_naam).slice(0, 80) : null,
      leverancier: levNaam(fs[0]), entiteit: entNaam.get(fs[0].entiteit) || fs[0].entiteit, nummer: fs.length === 1 ? fs[0].nummer || null : null, aantal: fs.length });
  }
  // diffreview ZOU 7: loopt de bank van een rekening een week na de termijn nog achter, dan kan de failsafe niets zien. Eén keer per betaling
  // melden dat hij niet te controleren is (per entiteit samengevoegd), met de vraag een nieuwe export te uploaden.
  const st = BETAAL_STATUS.map(() => '?').join(',');
  const inv = fdb.db.prepare("SELECT * FROM factuur WHERE betaalspoor = 'ingevoerd' AND entiteit <> 'prive' AND status IN (" + st + ')').all(...BETAAL_STATUS);
  if (inv.length) {
    const verw = { dekking: bankDekking(fdb), actief: bankActief(fdb, vandaag), sepa: sepaVoorControle(fdb, nuIso(Date.parse(K.plusDagen(vandaag, -BANK_DAGEN) + 'T00:00:00Z'))),
      rekeningen: fdb.db.prepare('SELECT iban, entiteit, controle FROM rekening').all(), vandaag };
    const zichtbaar = new Set(verw.rekeningen.filter((r) => r.controle === 1).map((r) => r.entiteit));
    for (const f of inv) {
      if (!zichtbaar.has(f.entiteit)) continue;
      const v = B.betaalVerwachting(f, verw);
      if (!v || v.stand !== 'bank_achter' || v.verwacht < van || B.werkdagenTussen(v.termijn_tot, vandaag) < BETAAL_ACHTER_WERKDAGEN) continue;
      const k = 'achter:' + f.id + '|' + v.verwacht;
      if (gemeld[k]) continue;
      items.push({ sleutel: k, soort: 'achter', factuur: f.id, verwacht: v.verwacht, dekking: v.dekking, centen: f.incl, entiteit: entNaam.get(f.entiteit) || f.entiteit });
    }
  }
  if (!items.length) return null;
  const tekst = B.betaalMeldingTekst(items, vandaag);
  const sleutels = items.map((x) => x.sleutel);
  return { tekst, sleutels, aantal: items.length, sleutel: sleutels.slice().sort().join('|') };   // server.js maakt er een hash van (geen crypto hier: CI-poort)
}
// Vóór het versturen: de sleutels als gemeld vastleggen (diffreview ZOU 5: liever één keer gemist dan twee keer gemeld; server.js zet ze
// terug met betaalMeldingTerug als de pod het bericht duidelijk weigerde). Wat ouder is dan BETAALMELDING_BEWAAR dagen gaat eruit.
function betaalMeldingGemeld(fdb, m, nu) {
  if (!m || !Array.isArray(m.sleutels) || !m.sleutels.length) return 0;
  const vandaag = dagAmsterdam(nu), grens = K.plusDagen(vandaag, -BETAALMELDING_BEWAAR);
  return D.transactie(fdb, function () {
    const g = betaalMeldingGemeldLees(fdb);
    for (const k of Object.keys(g)) if (!(typeof g[k] === 'string' && g[k] >= grens)) delete g[k];
    for (const k of m.sleutels) g[k] = vandaag;
    D.metaZet(fdb, BETAALMELDING_SLEUTEL, JSON.stringify(g));
    D.audit(fdb, { wie: 'bankcontrole', wat: 'betaalmelding', object_soort: 'meta', object_id: BETAALMELDING_SLEUTEL, na: { aantal: m.sleutels.length }, wanneer: nuIso(nu) });
    return m.sleutels.length;
  });
}
/*
 * wv2560 (David 6-11-2026 08:58: "Inmiddels is die factuur wel teruggezien, maar de melding blijft"). Het bericht staat in Voor jou onder
 * Uit het gesprek; het gaat weg zodra alles wat erin staat niet meer speelt. Na het bezorgen onthoudt server.js welke sleutels in welk
 * bericht stonden (meta BETAALMELDING_JOB, 14 dagen); een bericht van vóór wv2560 valt terug op de sleutels die die dag gemeld zijn.
 * Een sleutel speelt niet meer als: sig: het signaal is niet meer open (afgehandeld door David of de bankcontrole) of de factuur staat
 * niet meer op ingevoerd of is gekoppeld; vs: het voorstel is niet meer open of geen factuur staat nog op ingevoerd/te betalen; achter:
 * de factuur staat niet meer op ingevoerd of is gekoppeld. Een onbekende sleutel speelt nog (liever te lang staan dan te vroeg weg).
 */
const BETAALMELDING_JOB = 'betaalmelding_job', BETAALMELDING_JOB_DAGEN = 14, BETAALMELDING_JOB_MAX = 200;
function betaalMeldingJobLees(fdb) { const g = json(D.metaLees(fdb, BETAALMELDING_JOB), {}); return g && typeof g === 'object' && !Array.isArray(g) ? g : {}; }
function betaalMeldingJob(fdb, job, m, nu) {
  if (!/^[0-9a-f]{16}$/.test(String(job || '')) || !m || !Array.isArray(m.sleutels) || !m.sleutels.length) return 0;
  const grens = K.plusDagen(dagAmsterdam(nu), -BETAALMELDING_JOB_DAGEN);
  return D.transactie(fdb, function () {
    const g = betaalMeldingJobLees(fdb);
    for (const k of Object.keys(g)) if (!(g[k] && typeof g[k].d === 'string' && g[k].d >= grens && Array.isArray(g[k].s))) delete g[k];
    g[job] = { d: dagAmsterdam(nu), s: m.sleutels.map(String) };
    const ks = Object.keys(g);
    if (ks.length > BETAALMELDING_JOB_MAX) ks.sort((x, y) => g[x].d.localeCompare(g[y].d)).slice(0, ks.length - BETAALMELDING_JOB_MAX).forEach((k) => { delete g[k]; });
    D.metaZet(fdb, BETAALMELDING_JOB, JSON.stringify(g));
    return m.sleutels.length;
  });
}
function betaalSleutelSpeelt(fdb, k) {
  const fq = fdb.db.prepare('SELECT id, betaalspoor FROM factuur WHERE id = ?');
  const gekoppeld = (id) => !!fdb.db.prepare('SELECT 1 FROM koppeling WHERE factuur = ? LIMIT 1').get(id);
  const nogIngevoerd = (id) => { const f = id ? fq.get(id) : null; return !!f && f.betaalspoor === 'ingevoerd' && !gekoppeld(f.id); };
  if (k.startsWith('sig:')) {
    const s = fdb.db.prepare('SELECT status, facturen FROM signaal WHERE sleutel = ?').get(k.slice(4));
    if (!s || s.status !== 'open') return false;
    return nogIngevoerd((json(s.facturen, []) || [])[0]);
  }
  if (k.startsWith('vs:')) {
    const v = fdb.db.prepare('SELECT status, facturen FROM voorstel WHERE sleutel = ?').get(k.slice(3));
    if (!v || v.status !== 'open') return false;
    return (json(v.facturen, []) || []).some((id) => { const f = fq.get(id); return !!f && ['ingevoerd', 'te_betalen'].includes(f.betaalspoor) && !gekoppeld(f.id); });
  }
  const a = /^achter:([^|]+)\|/.exec(k);
  if (a) return nogIngevoerd(a[1]);
  return true;
}
// meldingen: [{ job_id, dag }] (dag = Amsterdamse dag van het bericht) → de job_ids waarvan niets meer speelt. Alleen lezen.
function betaalMeldingKlaar(fdb, meldingen) {
  const jobs = betaalMeldingJobLees(fdb), gemeld = betaalMeldingGemeldLees(fdb), uit = [];
  for (const x of meldingen || []) {
    if (!x || !x.job_id) continue;
    const e = jobs[x.job_id];
    const sl = e && Array.isArray(e.s) ? e.s : Object.keys(gemeld).filter((k) => gemeld[k] === x.dag);
    if (sl.length && sl.every((k) => !betaalSleutelSpeelt(fdb, String(k)))) uit.push(x.job_id);
  }
  return uit;
}
function betaalMeldingTerug(fdb, m) {
  if (!m || !Array.isArray(m.sleutels) || !m.sleutels.length) return 0;
  return D.transactie(fdb, function () {
    const g = betaalMeldingGemeldLees(fdb);
    let n = 0;
    for (const k of m.sleutels) if (g[k]) { delete g[k]; n++; }
    D.metaZet(fdb, BETAALMELDING_SLEUTEL, JSON.stringify(g));
    return n;
  });
}
/*
 * wv1326: kandidaten voor het signaal afwijkend_bedrag (facturen-validatie.afwijkendeIncassos). Eigen lezing, los van het venster van 400
 * dagen: de incasso's vanaf een jaar vóór de startdatum (een incasso ná de start krijgt zo altijd zijn hele jaar als band, ook bij een late
 * upload). Zonder startdatum niets (historie geeft nooit een signaal). Eigen rekeningen = alle rekeningen in Facturen; eigen namen = de
 * entiteiten met hun korte naam en aliassen (ook Privé). Bedragen waarvan David bij "Uitzoeken" zei dat ze niet klopten, tellen niet mee.
 */
function afwijkendVoorControle(fdb, vandaag) {
  const start = startdatumVan(fdb);
  if (!start) return [];
  // beoordeeld worden de incasso's van het venster van de bankcontrole (400 dagen), nooit van vóór de start (diffreview wv1326 KLEIN 6)
  const van = K.plusDagen(vandaag, -BANK_DAGEN), vanaf = start > van ? start : van;
  const txs = fdb.db.prepare('SELECT * FROM bank_transactie WHERE verwijderd_op IS NULL AND is_incasso = 1 AND bedrag_centen < 0 AND boekdatum >= ?')
    .all(K.plusDagen(vanaf, -366)).map((t) => Object.assign({}, t, { alleen_eigenaar: !!t.alleen_eigenaar, is_incasso: !!t.is_incasso }));
  const eigenNamen = [];
  for (const e of fdb.db.prepare('SELECT naam, naam_kort, aliassen FROM entiteit').all())
    eigenNamen.push(e.naam, e.naam_kort, ...((json(e.aliassen, []) || []).map((a) => (typeof a === 'string' ? a : a && a.tekst))));
  // al gemeld (elke status): die bankregel nooit opnieuw, ook niet als zijn groep later verandert (aanvullen van de incassant; diffreview KLEIN 7)
  const nietMeetellen = [], gemeld = new Set();
  for (const s of fdb.db.prepare("SELECT transacties, status, afhandeling FROM signaal WHERE soort = 'afwijkend_bedrag'").all()) {
    const ids = json(s.transacties, []) || [];
    ids.forEach((id) => gemeld.add(id));
    if (s.status === 'afgehandeld' && s.afhandeling === 'uitzoeken') nietMeetellen.push(...ids);
  }
  return V.afwijkendeIncassos(txs, { vanaf, vandaag, eigenIbans: fdb.db.prepare('SELECT iban FROM rekening').all().map((r) => r.iban),
    eigenNamen: eigenNamen.filter(Boolean), nietMeetellen }).filter((a) => !gemeld.has(a.tx.id));
}
/*
 * wv1317 (David 26-10-2026): elk open voorstel dat de controle nu niet meer zo voorstelt, gaat op 'vervallen' met de reden in details en een
 * auditrij — nooit stil weg, nooit 'afgewezen' (dat zei David niet). Alleen open voorstellen waar nog niemand op drukte; de UPDATE eist
 * status = 'open', dus een gelijktijdige klik van David wint of verliest netjes (409 "al afgehandeld").
 */
function voorstellenHerbeoordelen(fdb, uit, txMap, facturen, wanneer) {
  const nu = new Set(uit.voorstellen.map((v) => v.sleutel));
  const fMap = new Map(facturen.map((f) => [f.id, f]));
  const elders = new Set();
  for (const v of uit.voorstellen) for (const fid of v.facturen) elders.add(fid);
  const gekoppeld = { get: (id) => fdb.db.prepare('SELECT ' + NETTO_GEKOPPELD + ' AS j').get(id).j === 1 };   // wv1415: netto
  let n = 0;
  for (const v of fdb.db.prepare("SELECT v.*, t.entiteit FROM voorstel v LEFT JOIN bank_transactie t ON t.id = v.transactie WHERE v.status = 'open'").all()) {
    if (nu.has(v.sleutel)) continue;
    const tx = txMap.get(v.transactie);
    const fids = json(v.facturen, []) || [];
    const fs = fids.map((id) => fMap.get(id) || D.factuurVoorKern(fdb, id)).filter(Boolean);
    const redenen = [];
    if (!tx || fs.length !== fids.length) {
      const t = tx ? null : fdb.db.prepare('SELECT verwijderd_op FROM bank_transactie WHERE id = ?').get(v.transactie);
      // bankregel bestaat nog maar valt buiten het venster van de controle (400 dagen): niets over te zeggen, voorstel blijft open (ZOU 3)
      if (!tx && t && !t.verwijderd_op && fs.length === fids.length) continue;
      redenen.push('weg');
    }
    else {
      const ref = B.referentieStukken(tx);
      if (fs.some((f) => B.vooruitBetaald(tx, f))) redenen.push('vooruit');
      if (fs.some((f) => B.andereFactuurGenoemd(tx, f, ref))) redenen.push('ander_nummer');
      if (fids.some((id) => gekoppeld.get(id))) redenen.push('al_betaald');
      if (fids.some((id) => elders.has(id))) redenen.push('andere_betaling');
    }
    if (!redenen.length) redenen.push('geen_match');
    const details = Object.assign({}, json(v.details, {}) || {}, { vervallen_reden: redenen[0], vervallen_redenen: redenen });
    const u = fdb.db.prepare("UPDATE voorstel SET status = 'vervallen', afgehandeld_door = 'bankcontrole', afgehandeld_op = ?, details = ? WHERE id = ? AND status = 'open'")
      .run(wanneer, JSON.stringify(details), v.id);
    if (!u.changes) continue;
    n++;
    D.audit(fdb, { wie: 'bankcontrole', wat: 'voorstel_vervallen', object_soort: 'voorstel', object_id: String(v.id), entiteit: v.entiteit || null,
      voor: { status: 'open' }, na: { status: 'vervallen', redenen }, wanneer });
  }
  return n;
}
function signaalInvoegen(fdb, s, wanneer) {
  const lev = s.leverancier && fdb.db.prepare('SELECT 1 FROM leverancier WHERE id = ?').get(s.leverancier) ? s.leverancier : null;
  const details = Object.assign({}, s.details || {});
  for (const k of ['naam', 'eigen_iban', 'tegenpartij_iban', 'datum']) if (s[k] != null && details[k] === undefined) details[k] = k === 'naam' ? kort(s[k], 200) : s[k];
  return fdb.db.prepare('INSERT INTO signaal (id, sleutel, soort, titel, entiteit, leverancier, transacties, facturen, bedrag_centen, details, alleen_eigenaar, aangemaakt_op) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sleutel) DO NOTHING')
    .run(D.nieuwId(), s.sleutel, s.soort, s.titel, s.entiteit || null, lev, JSON.stringify(s.transacties || []), JSON.stringify(s.facturen || []),
      s.bedrag_centen == null ? null : s.bedrag_centen, JSON.stringify(details), s.alleen_eigenaar ? 1 : 0, wanneer).changes;
}
const TX_KOLOMMEN = ['id', 'bestand', 'rekening', 'entiteit', 'eigen_iban', 'boekdatum', 'bedrag_centen', 'valuta', 'tegenpartij_naam', 'tegenpartij_iban', 'omschrijving', 'kenmerk',
  'transactietype', 'is_incasso', 'incassant_id', 'machtiging', 'entry_ref', 'formaat', 'bankluis_sleutel', 'bestand_op', 'alleen_eigenaar', 'aangemaakt_op'];
function transactieInvoegen(fdb, t) {
  return fdb.db.prepare('INSERT INTO bank_transactie (' + TX_KOLOMMEN.join(', ') + ') VALUES (' + TX_KOLOMMEN.map(() => '?').join(', ') + ') ON CONFLICT (entry_ref) DO NOTHING')
    .run(...TX_KOLOMMEN.map((k) => (t[k] === undefined ? null : t[k] === true ? 1 : t[k] === false ? 0 : t[k]))).changes;
}

// ───────────────────────────── uploads ─────────────────────────────

/*
 * Bankbestand: herkennen en lezen (facturen-bank.js), Privé-regels weg zonder opslag, onbekende rekening of verkeerd formaat → het hele
 * bestand geweigerd (422, niets opgeslagen). Hetzelfde bestand nog eens (sha256) of dezelfde regels in een ander bestand (entry_ref uniek)
 * stapelen niets. Daarna de bankcontrole.
 *
 * wv944 (David 23-10-2026: bankexports "definitief" erin, voor validatie). Sinds deze stap:
 * - het ruwe bestand wordt bewaard als bron (bankbron/, alleen na een geslaagde lezing; ook bij een herhaalde upload), nooit via een route;
 * - een regel vóór meta.startdatum is archief: alleen-eigenaar, geen signaal (bankcontroleToepassen), wel doorzoekbaar en in de validatie;
 * - salaris- en personeelsregels op een zakelijke rekening zijn gewone regels, zichtbaar zoals elke boeking (David 23-10-2026 16:37, wv945:
 *   "Salarisbetalingen mogen gewoon ingezien, Cynthia boekt ze notabene in"); de POT-rekening en Privé blijven alleen-eigenaar via de rekening;
 * - een regel die er al is (FV2-archief, eerdere upload) krijgt alleen lege velden aangevuld (incassant, machtiging), nooit overschreven;
 * - saldocontrole en periode per bestand in bank_bestand; modus 'historisch' (machinekamer, tools/facturen-historie.js) eist een startdatum;
 * - droogloop tegen dubbel inlezen (Fable wv944 #2/#3): regels vóór de start die "mogelijk al binnen" zijn onder een andere entry_ref
 *   (zelfde rekening, dag, bedrag, tegenpartij) en entry_ref-bases met een ander aantal -n dan in de database. Boven de drempel geweigerd
 *   (409) tot de machinekamer het nagerekend heeft (opties.forceer). Na de start doet het signaal mogelijk_dubbel_geupload dat werk al.
 * opties: { modus: 'upload'|'historisch', herkomst, forceer, droog, koppel (wv951: zie historieKoppeling) }.
 */
function startdatumVan(fdb) { const v = D.metaLees(fdb, 'startdatum'); return v && K.isIsoDatum(v) ? v : null; }
const DUBBEL_DREMPEL = (n) => Math.max(2, Math.ceil(n * 0.02));
// zelfde tegenpartij: IBAN als beide er een hebben, anders de naam (wv951: een ABN-incasso heeft in de TAB-export geen IBAN, in FV2 wel)
function zelfdeTegenpartij(x, t) {
  const a = K.ibanNorm(x.tegenpartij_iban), b = K.ibanNorm(t.tegenpartij_iban);
  if (a && b) return a === b;
  const na = K.normNaam(x.tegenpartij_naam), nb = K.normNaam(t.tegenpartij_naam);
  return na ? na === nb : !a && !b && !nb;
}
/*
 * wv2387 (David 4-11-2026): dezelfde transactie uit een andere export van dezelfde rekening heeft een andere entry_ref (de omschrijving en
 * bij TAB het saldo zitten in de hash): ABN TAB ↔ ABN MT940, ING Nederlands ↔ ING Engels. Vóór het invoegen: een regel van dit bestand die
 * nog niet bestaat, wordt niet ingevoegd als er al een regel staat met dezelfde rekening, boekdatum, bedrag en tegenpartij, uit de ANDERE
 * variant, waarvan de sleutel niet in dit bestand staat en waarvan de omschrijving past (ABN: zonder hoofdletters en leestekens gelijk, MT940
 * schrijft hoofdletters; ING: kenmerk, tijdstip, machtiging en kaarttransactie gelijk waar beide ze noemen). Eén-op-één; bij meer kandidaten
 * eerst op kenmerk. Niets aan bestaande regels of sleutels verandert. Twijfel (taal van een oude regel onbekend, omschrijving wijkt af) → niet
 * gedekt: dan liever een signaal "mogelijk dubbel" dan een gemiste transactie (geen stil gat). → Map(entry_ref uit het bestand → bestaande)
 */
function exportVariant(formaat, oms, taal) {
  if (formaat === 'ing_csv') { const t = taal || B.ingTaalTekst(oms); return t ? 'ing:' + t : null; }
  return formaat === 'abn_tab' || formaat === 'abn_mt940' ? formaat : null;
}
function omsAlnum(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ''); }
function ingSporen(s) {
  const t = String(s || ''), uit = {};
  const m1 = t.match(/(?:Kenmerk|Reference): (\S+)/), m2 = t.match(/(?:Machtiging ID|Mandate ID): (\S+)/);
  const m3 = t.match(/(?:Datum\/Tijd|Date\/time): (\d{2})[-/](\d{2})[-/](\d{4}) (\d{2}:\d{2}(?::\d{2})?)/);
  const m4 = t.match(/(?:Transactie|Transaction): (\S+)/), m5 = t.match(/(?:^| )(?:Datum|Date): (\d{2})[-/](\d{2})[-/](\d{4}) (?:Tijd|Time): (\d{2}:\d{2})/);
  if (m1) uit.kenmerk = m1[1];
  if (m2) uit.machtiging = m2[1];
  if (m3) uit.tijd = m3[3] + m3[2] + m3[1] + m3[4];
  if (m4) uit.transactie = m4[1];
  if (m5) uit.kaarttijd = m5[3] + m5[2] + m5[1] + m5[4];
  const m6 = t.match(/(?:Omschrijving|Description): (.*?)(?= (?:IBAN|Kenmerk|Reference|Machtiging ID|Mandate ID|Incassant ID|Creditor ID|Datum\/Tijd|Date\/time|Valutadatum|Value date):|$)/);
  if (m6 && m6[1].trim().length >= 3) uit.omschrijving = m6[1].trim();
  return uit;
}
// een opgeslagen omschrijving is na 200 tekens afgekapt: een spoor dat daar half staat, telt als passend als het ene het begin van het andere is
function spoorPast(a, b) { return a === b || (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))); }
function omschrijvingPast(formaat, x, t) {
  if (formaat === 'ing_csv') {
    // minstens één gemeenschappelijk spoor dat klopt, en geen dat botst; zonder gemeenschappelijk spoor niet dekken (review wv2387 MOET 2)
    const a = ingSporen(x.omschrijving), b = ingSporen(t.omschrijving);
    const samen = Object.keys(a).filter((k) => k in b);
    return samen.length > 0 && samen.every((k) => spoorPast(a[k], b[k]));
  }
  const a = omsAlnum(x.omschrijving), b = omsAlnum(t.omschrijving);
  if (a === b) return true;
  const k = Math.min(a.length, b.length);
  return k >= 16 && a.slice(0, k) === b.slice(0, k);
}
function kruisDekking(fdb, transacties, formaat, taal) {
  const uit = new Map();
  const eigen = exportVariant(formaat, null, taal);
  if (!eigen) return uit;
  const inBestand = new Set(transacties.map((t) => t.entry_ref));
  const bestaat = fdb.db.prepare('SELECT 1 FROM bank_transactie WHERE entry_ref = ?');
  const zelfde = fdb.db.prepare('SELECT entry_ref, formaat, omschrijving, tegenpartij_iban, tegenpartij_naam, kenmerk FROM bank_transactie WHERE eigen_iban = ? AND boekdatum = ? AND bedrag_centen = ? AND verwijderd_op IS NULL ORDER BY entry_ref');
  const gebruikt = new Set();
  for (const t of transacties) {
    if (bestaat.get(t.entry_ref)) continue;
    const k = zelfde.all(t.eigen_iban, t.boekdatum, t.bedrag_centen).filter((x) => !inBestand.has(x.entry_ref) && !gebruikt.has(x.entry_ref) && zelfdeTegenpartij(x, t)
      && exportVariant(x.formaat, x.omschrijving) !== null && exportVariant(x.formaat, x.omschrijving) !== eigen && omschrijvingPast(formaat, x, t));
    if (!k.length) continue;
    const x = (t.kenmerk && k.find((y) => y.kenmerk === t.kenmerk)) || k[0];
    gebruikt.add(x.entry_ref);
    uit.set(t.entry_ref, x.entry_ref);
  }
  return uit;
}
function historieCheck(fdb, transacties, start) {
  const bestaat = fdb.db.prepare('SELECT 1 FROM bank_transactie WHERE entry_ref = ?');
  const perBasis = new Map();
  let al = 0;
  const nieuw = [];
  for (const t of transacties) {
    perBasis.set(t.ref_basis, (perBasis.get(t.ref_basis) || 0) + 1);
    if (bestaat.get(t.entry_ref)) al++; else nieuw.push(t);
  }
  const telBasis = fdb.db.prepare("SELECT count(*) AS n FROM bank_transactie WHERE entry_ref = ? OR entry_ref GLOB ?");
  let suffix = 0;
  for (const [b, n] of perBasis) { const d = Number(telBasis.get(b, b + '-*').n); if (d > 0 && d !== n) suffix++; }
  const zelfde = fdb.db.prepare('SELECT entry_ref, tegenpartij_iban, tegenpartij_naam FROM bank_transactie WHERE eigen_iban = ? AND boekdatum = ? AND bedrag_centen = ? AND verwijderd_op IS NULL');
  let dubbel = 0;
  for (const t of nieuw) {
    // alleen historie (vóór de start): na de start doet het signaal mogelijk_dubbel_geupload dit werk, en zonder startdatum blijft het
    // gedrag van vóór wv944 (Fable diffreview wv944 #2)
    if (!start || t.boekdatum >= start) continue;
    if (zelfde.all(t.eigen_iban, t.boekdatum, t.bedrag_centen).some((x) => x.entry_ref !== t.entry_ref && zelfdeTegenpartij(x, t))) dubbel++;
  }
  return { regels: transacties.length, al_bekend: al, nieuw: nieuw.length, mogelijk_dubbel: dubbel, suffix_verschil: suffix,
    drempel: DUBBEL_DREMPEL(nieuw.length), boven_drempel: dubbel > DUBBEL_DREMPEL(nieuw.length) };
}
// wv951: een historieregel die al binnen is onder een andere entry_ref (FV2 las de ABN-rekeningen vanaf april 2026 uit een ander formaat)
// één-op-één koppelen aan een bestaande regel met dezelfde rekening, boekdatum, bedrag en tegenpartij, waarvan de eigen sleutel niet in dit
// bestand staat (anders is die regel al door een andere regel van dit bestand gedekt). Alleen vóór de start. Een gekoppelde regel wordt niet
// ingevoegd: de bestaande regel krijgt de sleutel van het bestand (dan is een latere export van dezelfde periode gewoon "al bekend") en
// hooguit incassant-id en machtiging erbij. Meer dan één kandidaat: eerst op gelijk kenmerk; blijft het onbeslist, dan wel koppelen
// (anders dubbel) maar niet aanvullen (review wv951: geen kruislingse machtiging). → Map(entry_ref uit het bestand → { ref, aanvul })
function historieKoppeling(fdb, transacties, start) {
  const uit = new Map();
  if (!start) return uit;
  const inBestand = new Set(transacties.map((t) => t.entry_ref));
  const bestaat = fdb.db.prepare('SELECT 1 FROM bank_transactie WHERE entry_ref = ?');
  const zelfde = fdb.db.prepare('SELECT entry_ref, tegenpartij_iban, tegenpartij_naam, kenmerk FROM bank_transactie WHERE eigen_iban = ? AND boekdatum = ? AND bedrag_centen = ? AND verwijderd_op IS NULL ORDER BY entry_ref');
  const gebruikt = new Set();
  for (const t of transacties) {
    if (t.boekdatum >= start || bestaat.get(t.entry_ref)) continue;
    const alle = zelfde.all(t.eigen_iban, t.boekdatum, t.bedrag_centen)
      .filter((y) => y.entry_ref !== t.entry_ref && !inBestand.has(y.entry_ref) && zelfdeTegenpartij(y, t));
    const vrij = alle.filter((y) => !gebruikt.has(y.entry_ref));
    if (!vrij.length) continue;
    let x = vrij[0], aanvul = alle.length === 1;
    if (!aanvul && t.kenmerk) {
      const km = vrij.filter((y) => y.kenmerk === t.kenmerk);
      if (km.length === 1 && alle.filter((y) => y.kenmerk === t.kenmerk).length === 1) { x = km[0]; aanvul = true; }
    }
    gebruikt.add(x.entry_ref);
    uit.set(t.entry_ref, { ref: x.entry_ref, aanvul });
  }
  return uit;
}
/*
 * wv1329: de ABN-historie (overzetting van de PDF-afschriften, modus historisch) overlapt met regels die al binnen zijn onder een andere
 * sleutel (ABN-TAB vanaf april 2025, FV2-archief vanaf januari 2025). Die regels blijven zoals ze zijn, met hun eigen sleutel: een latere
 * TAB-export van dezelfde dagen moet "al bekend" blijven (koppelen à la wv951 zou de TAB-sleutel vervangen en de volgende upload laten
 * stapelen). Afdekken = één-op-één op rekening, boekdatum en bedrag; eerst met dezelfde tegenpartij, dan zonder (de tegenpartij staat in
 * de TAB soms niet als IBAN of naam, bij een betaalautomaat). Gemeten 26-10-2026: per rekening vallen alle bestaande regels in het venster
 * van het bestand samen met evenveel regels van het bestand. Wat overblijft wordt nagekeken: een bestaande regel binnen de periode van het
 * bestand zonder tegenhanger, of een nieuwe regel op of na de eerste bestaande dag van die rekening, betekent dat bestand en database niet
 * hetzelfde zeggen → weigeren (behalve met --forceer). → { dek: Map(entry_ref bestand → bestaande entry_ref), in_venster, bestaand_rest }
 */
function historieDekking(fdb, transacties) {
  const dek = new Map();
  const perRek = new Map();
  for (const t of transacties) { if (!perRek.has(t.eigen_iban)) perRek.set(t.eigen_iban, []); perRek.get(t.eigen_iban).push(t); }
  let in_venster = 0, bestaand_rest = 0;
  const bestaat = fdb.db.prepare('SELECT 1 FROM bank_transactie WHERE entry_ref = ?');
  for (const [iban, lijst] of perRek) {
    const nieuw = lijst.filter((t) => !bestaat.get(t.entry_ref));
    const datums = lijst.map((t) => t.boekdatum).sort();
    const van = datums[0], tot = datums[datums.length - 1];
    const eigen = new Set(lijst.map((t) => t.entry_ref));
    const best = fdb.db.prepare('SELECT entry_ref, boekdatum, bedrag_centen, tegenpartij_iban, tegenpartij_naam FROM bank_transactie WHERE eigen_iban = ? AND boekdatum >= ? AND boekdatum <= ? AND verwijderd_op IS NULL ORDER BY boekdatum, entry_ref')
      .all(iban, van, tot).filter((x) => !eigen.has(x.entry_ref));
    const vrij = new Map();
    for (const x of best) { const k = x.boekdatum + '|' + x.bedrag_centen; if (!vrij.has(k)) vrij.set(k, []); vrij.get(k).push(x); }
    for (const strikt of [true, false]) {
      for (const t of nieuw) {
        if (dek.has(t.entry_ref)) continue;
        const k = t.boekdatum + '|' + t.bedrag_centen, l = vrij.get(k);
        if (!l || !l.length) continue;
        const i = strikt ? l.findIndex((x) => zelfdeTegenpartij(x, t)) : 0;
        if (i < 0) continue;
        dek.set(t.entry_ref, l[i].entry_ref);
        l.splice(i, 1);
      }
    }
    for (const l of vrij.values()) bestaand_rest += l.length;
    const eerste = fdb.db.prepare('SELECT min(boekdatum) AS d FROM bank_transactie WHERE eigen_iban = ? AND verwijderd_op IS NULL').get(iban).d;
    if (eerste) in_venster += nieuw.filter((t) => !dek.has(t.entry_ref) && t.boekdatum >= eerste).length;
  }
  return { dek, in_venster, bestaand_rest };
}
function bankVan(formaat) { return formaat === 'ing_csv' ? 'ING' : formaat === 'triodos_csv' ? 'TRIODOS' : 'ABN'; }
function saldoKort(saldo) {
  const uit = {};
  for (const [iban, x] of Object.entries(saldo || {})) uit[eind4(iban)] = x;
  return uit;
}
function verwerkBankbestand(fdb, r, bytes, naam, nu, opties) {
  opties = opties || {};
  const modus = opties.modus === 'historisch' ? 'historisch' : 'upload';
  const start = startdatumVan(fdb);
  if (modus === 'historisch' && !start) weiger(409, 'zet eerst de startdatum van Facturen (historie zonder startdatum zou duizenden signalen geven)');
  if (modus === 'historisch') eisEigenaar(r);
  const sha = D.sha256(bytes);
  const rekeningen = fdb.db.prepare('SELECT id, iban, entiteit, bank_formaat, controle, alleen_eigenaar FROM rekening').all();
  const lees = B.leesBankbestand(new Uint8Array(bytes), { rekeningen });
  if (!lees.ok) {
    // wv2387: een weigering laat een spoor na (code, reden in vorm, herkend formaat, grootte); nooit inhoud of bestandsnaam (daar staat een IBAN in)
    if (!opties.droog) {
      try {
        D.audit(fdb, { wie: r.wie || 'onbekend', wat: 'bankbestand_geweigerd', object_soort: 'bank_bestand', object_id: null,
          na: { code: lees.fout, reden: kort(lees.uitleg, 300), formaat: B.herkenFormaat(new Uint8Array(bytes)) || null, bytes: bytes.length, modus,
            extensie: (String(naam || '').match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || null }, wanneer: nuIso(nu) });
      } catch (e) { /* een audit die faalt mag de weigering zelf niet verbergen */ }
    }
    weiger(422, lees.uitleg, { code: lees.fout });
  }
  // wv1329: de ABN-historie is geen bankexport maar een overzetting van afschriften; alleen de machinekamer leest hem in
  if (B.HISTORIE_FORMATEN[lees.formaat] && modus !== 'historisch') weiger(422, 'dit historiebestand leest alleen de machinekamer in', { code: 'alleen_historisch' });
  if (!isEig(r) && lees.transacties.some((t) => t.alleen_eigenaar || !magEntiteit(r, t.entiteit))) weiger(403, 'dit bestand bevat een rekening die alleen de eigenaar mag inlezen');
  // het ruwe bestand als bron (idempotent; ook als het bestand al bekend is: dan ontbrak de bron misschien nog). Alleen voor de eigenaar:
  // een upload via de smalle ingang (F6) houdt de belofte van F2 dat het ruwe bestand niet bewaard wordt (Fable diffreview wv944 #13).
  const bron = opties.droog || !isEig(r) ? null : D.bronSchrijf(fdb, Buffer.from(bytes));
  try { return verwerkBankbestandTx(fdb, r, lees, sha, bron, naam, nu, opties, modus, start, rekeningen); }
  catch (e) {
    // geweigerd of mislukt: een net geschreven bron zonder bank_bestand weer weg (geen wees offsite; diffreview #3)
    if (bron && bron.nieuw && !fdb.db.prepare('SELECT 1 FROM bank_bestand WHERE sha256 = ?').get(sha)) { try { fs.unlinkSync(D.bronPad(fdb, sha)); } catch (e2) {} }
    throw e;
  }
}
function verwerkBankbestandTx(fdb, r, lees, sha, bron, naam, nu, opties, modus, start, rekeningen) {
  return D.transactie(fdb, function () {
    const bekend = fdb.db.prepare('SELECT id FROM bank_bestand WHERE sha256 = ?').get(sha);
    if (bekend) {
      if (bron) fdb.db.prepare('UPDATE bank_bestand SET bron_bewaard = 1 WHERE id = ? AND bron_bewaard = 0').run(bekend.id);
      return { soort: 'bank', al_bekend: true, nieuw: 0, bestand: bekend.id };
    }
    // wv2387: al binnen onder de andere export van dezelfde rekening (TAB ↔ MT940, ING NL ↔ EN): niet invoegen, telt als al bekend
    const hist0 = !!B.HISTORIE_FORMATEN[lees.formaat];
    const kruis = hist0 ? new Map() : kruisDekking(fdb, lees.transacties, lees.formaat, lees.taal);
    const eigenRegels = kruis.size ? lees.transacties.filter((t) => !kruis.has(t.entry_ref)) : lees.transacties;
    const check = historieCheck(fdb, eigenRegels, start);
    check.andere_export = kruis.size;
    // --koppel (wv951, alleen historisch): gekoppelde regels tellen niet meer als mogelijk dubbel; de rest moet onder de drempel blijven
    // wv1329: de ABN-historie dekt af in plaats van te koppelen (bestaande sleutels blijven); --koppel doet daar niets extra
    const hist = !!B.HISTORIE_FORMATEN[lees.formaat];
    const dekking = hist ? historieDekking(fdb, lees.transacties) : null;
    const koppel = !hist && opties.koppel && modus === 'historisch' ? historieKoppeling(fdb, eigenRegels, start) : null;
    if (dekking) {
      check.te_dekken = dekking.dek.size;
      check.in_venster = dekking.in_venster;
      check.bestaand_rest = dekking.bestaand_rest;
      check.drempel = 0;
      check.boven_drempel = dekking.in_venster + dekking.bestaand_rest > 0;
    }
    if (koppel) {
      check.te_koppelen = koppel.size;
      check.onbeslist = [...koppel.values()].filter((x) => !x.aanvul).length;
      check.drempel = DUBBEL_DREMPEL(check.nieuw - koppel.size);
      check.boven_drempel = check.mogelijk_dubbel - koppel.size > check.drempel;
    }
    const kort_ = { soort: 'bank', formaat: lees.formaat, modus, periode: lees.periode, saldo: saldoKort(lees.saldo), check,
      rekeningen: Object.entries(lees.per_rekening).map(([iban, n]) => ({ rekening: eind4(iban), aantal: n })), prive_weggegooid: lees.prive_weggegooid };
    if (opties.droog) return Object.assign({ droog: true }, kort_);
    // wv1329 (review #3): bij een overzetting uit PDF's is de saldoketen de bewaking tegen een verkeerd gelezen bedrag; breekt hij, niet inlezen
    if (hist && !opties.forceer && Object.values(lees.saldo || {}).some((x) => !x.gecontroleerd || !x.sluit)) {
      weiger(409, 'de saldoketen van dit historiebestand sluit niet; de machinekamer rekent het na', { code: 'saldo_sluit_niet', saldo: saldoKort(lees.saldo) });
    }
    if (check.boven_drempel && !opties.forceer) {
      // review wv1329 #6: regels na de laatste bestaande dag horen niet geforceerd binnen (een latere TAB zou ze opnieuw geven): bestand inkorten
      if (dekking) weiger(409, 'bestand en database sluiten niet op elkaar aan (' + dekking.in_venster + ' nieuwe regels binnen de bestaande periode, ' + dekking.bestaand_rest + ' bestaande regels zonder tegenhanger); de machinekamer rekent het na (regels na de laatste bestaande dag: bestand daar inkorten, niet forceren)', { code: 'dekking_sluit_niet', check });
      weiger(409, 'dit bestand lijkt voor een deel al binnen te zijn onder een andere sleutel (' + check.mogelijk_dubbel + ' regels); de machinekamer rekent het na',
        { code: 'mogelijk_dubbel', check });
    }
    const wanneer = nuIso(nu), bid = D.nieuwId();
    const perId = new Map(rekeningen.map((k) => [K.ibanNorm(k.iban), k]));
    D.voegToe(fdb, 'bank_bestand', { id: bid, sha256: sha, formaat: lees.opslag_formaat || lees.formaat, naam: kort(naam, 255), aantal: lees.transacties.length, prive_weggegooid: lees.prive_weggegooid,
      per_rekening: lees.per_rekening, geupload_door: r.wie, geupload_op: wanneer, modus, bank: bankVan(lees.formaat),
      periode_van: lees.periode ? lees.periode.van : null, periode_tot: lees.periode ? lees.periode.tot : null, saldo: lees.saldo || null,
      bron_bewaard: bron ? 1 : 0, herkomst: kort(opties.herkomst || (modus === 'historisch' ? 'machinekamer' : 'app-upload'), 300) });
    const aanvul = fdb.db.prepare('UPDATE bank_transactie SET incassant_id = coalesce(incassant_id, ?), machtiging = coalesce(machtiging, ?) WHERE entry_ref = ? AND (incassant_id IS NULL OR machtiging IS NULL)');
    const herkey = fdb.db.prepare('UPDATE bank_transactie SET entry_ref = ? WHERE entry_ref = ?');
    const sleutels = [];
    let nieuw = 0, aangevuld = 0, archief = 0, gekoppeld = 0, gedekt = 0, andere_export = 0;
    for (const t of lees.transacties) {
      if (kruis.has(t.entry_ref)) { andere_export++; continue; }   // al binnen uit de andere export: bestaande regel en sleutel ongemoeid
      if (dekking && dekking.dek.has(t.entry_ref)) { gedekt++; continue; }   // al binnen onder een andere sleutel: niets aan veranderen
      if (koppel && koppel.has(t.entry_ref)) {
        const x = koppel.get(t.entry_ref);
        if (herkey.run(t.entry_ref, x.ref).changes !== 1) throw new Error('koppelen: bestaande regel niet gevonden');
        sleutels.push([x.ref, t.entry_ref]);
        gekoppeld++;
        if (x.aanvul && (t.incassant_id || t.machtiging)) aangevuld += aanvul.run(t.incassant_id || null, t.machtiging || null, t.entry_ref).changes;
        continue;
      }
      const k = perId.get(t.eigen_iban);
      const hist = !!start && t.boekdatum < start;
      const rij = Object.assign({}, t, { id: D.nieuwId(), bestand: bid, rekening: k.id, bankluis_sleutel: null, bestand_op: wanneer, aangemaakt_op: wanneer,
        alleen_eigenaar: !!(t.alleen_eigenaar || hist) });
      const n = transactieInvoegen(fdb, rij);
      nieuw += n;
      if (n) { if (hist) archief++; }
      else if (t.incassant_id || t.machtiging) aangevuld += aanvul.run(t.incassant_id || null, t.machtiging || null, t.entry_ref).changes;
    }
    for (const iban of Object.keys(lees.per_rekening)) fdb.db.prepare('UPDATE rekening SET laatste_invoer_op = ? WHERE iban = ?').run(wanneer, iban);
    const controle = bankcontroleToepassen(fdb, nu);
    D.audit(fdb, { wie: r.wie, wat: modus === 'historisch' ? 'bankbestand_historisch' : 'bankbestand_upload', object_soort: 'bank_bestand', object_id: bid,
      na: { formaat: lees.formaat, aantal: lees.transacties.length, nieuw, archief, aangevuld, prive_weggegooid: lees.prive_weggegooid,
        mogelijk_dubbel: check.mogelijk_dubbel, suffix_verschil: check.suffix_verschil, andere_export: andere_export || undefined, geforceerd: !!(check.boven_drempel && opties.forceer), gekoppeld, gedekt: dekking ? gedekt : undefined,
        sleutels: sleutels.length ? sleutels : undefined }, wanneer });
    return Object.assign(kort_, { bestand: bid, aantal: lees.transacties.length, nieuw, al_bekend_regels: lees.transacties.length - nieuw - gekoppeld - gedekt, gekoppeld, gedekt, andere_export, aangevuld, archief,
      bron_bewaard: !!bron, controle });
  });
}

/*
 * FV2-archief (wv944): de zakelijke bankregels en facturen uit Supabase facturen.* (FV2, juli–augustus 2026, bankregels vanaf januari 2025)
 * als archief in Facturen. Eén bank_bestand per entiteit (modus archief_fv2, sha256 over de canonieke regels, formaat van de rekening,
 * bestand_op = het FV2-moment, zodat bij "Is hetzelfde" een latere upload weggaat en de archiefrij blijft; Fable #11). entry_ref van FV2
 * blijft (zelfde algoritme als de parsers). Alles alleen-eigenaar en vóór de startdatum: geen signalen. Privé en de POT (bankluis) nooit.
 * inv = { entiteit, regels: [{ entry_ref, boekdatum, bedrag (euro), tegenpartij_iban, tegenpartij_naam, omschrijving, betalingskenmerk,
 * transactietype, is_incasso }], facturen: [{ extern_id, leverancier_naam, factuurnummer, factuurdatum, vervaldatum, bedrag_incl (euro), valuta,
 * iban_begunstigde, betalingskenmerk, betaalwijze, status }], herkomst, bestand_op }
 */
function archiefInvoeren(fdb, r, inv, nu) {
  eisEigenaar(r);
  const start = startdatumVan(fdb);
  if (!start) weiger(409, 'zet eerst de startdatum van Facturen');
  const ent = String(inv && inv.entiteit || '');
  if (!ent || ent === 'prive') weiger(400, 'archief alleen voor zakelijke entiteiten');
  if (!fdb.db.prepare('SELECT 1 FROM entiteit WHERE sleutel = ?').get(ent)) weiger(400, 'onbekende entiteit');
  // bankregels alleen voor een rekening met bankexport; de POT (bankluis) krijgt alleen zijn facturen (de bankluis is daar de bron)
  const metRegels = (inv.regels || []).length > 0;
  const rk = fdb.db.prepare("SELECT * FROM rekening WHERE entiteit = ? AND controle = 1 AND bank_formaat <> 'bankluis'").all(ent);
  if (metRegels && rk.length !== 1) weiger(400, 'archiefregels alleen voor een entiteit met precies één rekening met bankexport (niet de bankkoppeling)');
  const k = rk[0] || null, wanneer = nuIso(nu);
  const ct = (e) => { const v = Number(e); if (!Number.isFinite(v)) return null; const c = Math.round(v * 100); return Object.is(c, -0) ? 0 : c; };
  const regels = (inv.regels || []).map((x) => ({
    entry_ref: String(x.entry_ref || ''), boekdatum: String(x.boekdatum || '').slice(0, 10), bedrag_centen: ct(x.bedrag),
    tegenpartij_iban: K.ibanNorm(x.tegenpartij_iban) || null, tegenpartij_naam: kort(x.tegenpartij_naam, 200) || null, omschrijving: kort(x.omschrijving, 200) || null,
    kenmerk: kort(x.betalingskenmerk, 200) || null, transactietype: kort(x.transactietype, 60) || null, is_incasso: !!x.is_incasso,
  })).filter((x) => /^[0-9a-f]{20}(-\d+)?$/.test(x.entry_ref) && K.isIsoDatum(x.boekdatum) && x.bedrag_centen !== null)
    .sort((a, b) => (a.entry_ref < b.entry_ref ? -1 : 1));
  const weg = (inv.regels || []).length - regels.length;
  const facturen = (inv.facturen || []).filter((f) => f && f.extern_id);
  const sha = D.sha256(Buffer.from(JSON.stringify({ entiteit: ent, regels, facturen: facturen.map((f) => f.extern_id).sort() })));
  return D.transactie(fdb, function () {
    if (metRegels && fdb.db.prepare('SELECT 1 FROM bank_bestand WHERE sha256 = ?').get(sha)) return { entiteit: ent, al_bekend: true, nieuw: 0 };
    let bid = null, nieuw = 0, na_start = 0, check = null;
    if (metRegels) {
    const datums = regels.map((x) => x.boekdatum).sort();
    bid = D.nieuwId();
    check = historieCheck(fdb, regels.map((x) => Object.assign({ eigen_iban: K.ibanNorm(k.iban), ref_basis: B.refBasis(x.entry_ref) }, x)), start);
    D.voegToe(fdb, 'bank_bestand', { id: bid, sha256: sha, formaat: k.bank_formaat, naam: kort('FV2-archief ' + ent, 255), aantal: regels.length, prive_weggegooid: 0,
      per_rekening: { [K.ibanNorm(k.iban)]: regels.length }, geupload_door: r.wie, geupload_op: wanneer, modus: 'archief_fv2', bank: k.bank || bankVan(k.bank_formaat),
      periode_van: datums[0] || null, periode_tot: datums[datums.length - 1] || null, saldo: null, bron_bewaard: 0,
      herkomst: kort(inv.herkomst || 'FV2 Supabase facturen.bank_transactions', 300) });
    const op = inv.bestand_op && /^\d{4}-\d\d-\d\dT/.test(inv.bestand_op) ? inv.bestand_op : wanneer;
    for (const x of regels) {
      if (x.boekdatum >= start) na_start++;
      nieuw += transactieInvoegen(fdb, Object.assign({}, x, { id: D.nieuwId(), bestand: bid, rekening: k.id, entiteit: ent, eigen_iban: K.ibanNorm(k.iban), valuta: 'EUR',
        incassant_id: null, machtiging: null, formaat: k.bank_formaat, bankluis_sleutel: null, bestand_op: op, alleen_eigenaar: true, aangemaakt_op: wanneer }));
    }
    }
    let fnieuw = 0;
    const fins = fdb.db.prepare('INSERT INTO factuur_archief (id, herkomst, extern_id, entiteit, leverancier_naam, nummer, factuurdatum, vervaldatum, incl, valuta, iban, kenmerk, betaalwijze, status, alleen_eigenaar, aangemaakt_op) ' +
      "VALUES (?, 'fv2', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT (herkomst, extern_id) DO NOTHING");
    for (const f of facturen) {
      const iban = K.ibanNorm(f.iban_begunstigde);
      fnieuw += fins.run(D.nieuwId(), kort(f.extern_id, 64), ent, kort(f.leverancier_naam, 200), kort(f.factuurnummer, 100), K.isIsoDatum(f.factuurdatum) ? f.factuurdatum : null,
        K.isIsoDatum(f.vervaldatum) ? f.vervaldatum : null, ct(f.bedrag_incl), /^[A-Z]{3}$/.test(f.valuta || '') ? f.valuta : 'EUR',
        iban && /^[A-Z0-9]{15,34}$/.test(iban) ? iban : null, kort(f.betalingskenmerk, 100), kort(f.betaalwijze, 30), kort(f.status, 40), wanneer).changes;
    }
    const controle = bankcontroleToepassen(fdb, nu);
    D.audit(fdb, { wie: r.wie, wat: 'archief_fv2', object_soort: bid ? 'bank_bestand' : 'factuur_archief', object_id: bid || ent, entiteit: ent,
      na: { regels: regels.length, nieuw, overgeslagen: weg, facturen: fnieuw, na_start, mogelijk_dubbel: check ? check.mogelijk_dubbel : 0 }, wanneer });
    return { entiteit: ent, bestand: bid, regels: regels.length, nieuw, overgeslagen: weg, na_start, facturen: fnieuw, check, controle };
  });
}

// ───────────────────────────── validatie en zoeken (wv944) ─────────────────────────────

/*
 * Factuurvalidatie op de bankhistorie (facturen-validatie.js, puur), op aanvraag. Rol en entiteitfilter zoals overal: een praktijkmanager
 * ziet geen alleen-eigenaar-regels (POT, historie) en geen archieffacturen. Salarisregels op een zakelijke rekening zijn gewone regels (wv945).
 */
function validatieInvoer(fdb, r) {
  const [tf, tp] = eigenaarFilter(r, 't');
  let txs = fdb.db.prepare('SELECT t.id, t.entiteit, t.eigen_iban, t.boekdatum, t.bedrag_centen, t.tegenpartij_naam, t.tegenpartij_iban, t.omschrijving, t.kenmerk, t.transactietype, ' +
    't.is_incasso, t.incassant_id, t.machtiging, t.categorie, t.alleen_eigenaar, t.bestand, t.formaat FROM bank_transactie t WHERE t.verwijderd_op IS NULL AND ' + tf).all(...tp)
    .map((t) => Object.assign(t, { is_incasso: t.is_incasso === 1, alleen_eigenaar: t.alleen_eigenaar === 1 }));
  const [ff, fp] = factuurFilter(r, 'f');
  const lev = new Map(fdb.db.prepare('SELECT id, incassant_ids FROM leverancier').all().map((l) => [l.id, json(l.incassant_ids, []) || []]));
  const kop = new Map(), uitgesloten = new Map();
  const bedragVan = new Map(fdb.db.prepare('SELECT id, bedrag_centen FROM bank_transactie').all().map((t) => [t.id, t.bedrag_centen]));
  for (const k of fdb.db.prepare('SELECT factuur, transactie, methode FROM koppeling ORDER BY id').all()) { if (!kop.has(k.factuur)) kop.set(k.factuur, []); kop.get(k.factuur).push(k); }
  // wv1415 (diffreview ZOU 4): netto — een terugboeking (sepa_terug) heft één afschrijving op (bij voorkeur een SEPA-koppeling); beide
  // tellen dan niet als betaling, ook niet via de factuurnummer-herkenning
  for (const [fid, ks] of kop) {
    let n = ks.filter((k) => k.methode === 'sepa_terug').length;
    const weg = new Set(ks.filter((k) => k.methode === 'sepa_terug').map((k) => k.transactie));
    const af = ks.filter((k) => k.methode !== 'sepa_terug' && bedragVan.get(k.transactie) < 0);
    for (const k of af.filter((x) => /^sepa_/.test(String(x.methode || ''))).concat(af)) { if (!n) break; if (!weg.has(k.transactie)) { weg.add(k.transactie); n--; } }
    kop.set(fid, ks.map((k) => k.transactie).filter((id) => !weg.has(id)));
    if (weg.size) uitgesloten.set(fid, [...weg]);
  }
  // wv2356: per afschrijving de facturen waaraan hij gekoppeld is (netto, zonder terugboekingen): telt niet als betaling van een andere factuur
  const gekoppeldAan = new Map();
  for (const [fid, ids] of kop) for (const id of ids) { if (!gekoppeldAan.has(id)) gekoppeldAan.set(id, new Set()); gekoppeldAan.get(id).add(fid); }
  const facturen = fdb.db.prepare("SELECT f.id, f.entiteit, f.leverancier, f.leverancier_naam, f.nummer, f.kenmerk, f.incl, f.iban, f.factuurdatum, f.vervaldatum, f.betaalspoor, f.status, f.alleen_eigenaar " +
    "FROM factuur f WHERE f.entiteit IS NOT NULL AND f.entiteit <> 'prive' AND " + ff).all(...fp)
    .map((f) => Object.assign(f, { herkomst: 'facturen', incassant_ids: lev.get(f.leverancier) || [], koppelingen: kop.get(f.id) || [], uitgesloten: uitgesloten.get(f.id) || [] }));
  const archief = isEig(r) ? fdb.db.prepare('SELECT id, entiteit, leverancier_naam, nummer, kenmerk, incl, iban, factuurdatum, vervaldatum, status, alleen_eigenaar FROM factuur_archief').all()
    .map((f) => Object.assign(f, { herkomst: 'fv2', incassant_ids: [], koppelingen: [] })) : [];
  return { txs, facturen: facturen.concat(archief), start: startdatumVan(fdb), gekoppeldAan };
}
function txUit(t) {
  return { id: t.id, entiteit: t.entiteit, datum: t.boekdatum, bedrag_centen: t.bedrag_centen, naam: t.tegenpartij_naam, iban: t.tegenpartij_iban,
    omschrijving: t.omschrijving, kenmerk: t.kenmerk, betaalwijze: V.betaalwijzeVan(t), incassant_id: t.incassant_id, alleen_eigenaar: !!t.alleen_eigenaar };
}
function profielUit(p) {
  return Object.assign({}, p, { ibans: p.ibans.slice(0, 5), incassant_ids: p.incassant_ids.slice(0, 5) });
}
function validatie(fdb, r, d, nu) {
  const vandaag = dagAmsterdam(nu);
  const soort = String(d && d.soort || 'overzicht');
  const inv = validatieInvoer(fdb, r);
  const tekst = kort(String(d && d.tekst || '').trim(), 100);
  const datum = (x) => (x && K.isIsoDatum(String(x)) ? String(x) : null);
  if (soort === 'zoek') {
    const z = V.zoek(inv.txs, { tekst, sinds: datum(d.sinds), tot: datum(d.tot), entiteit: d.entiteit ? String(d.entiteit) : null, richting: d.richting, max: d.max });
    return { soort, tekst, aantal: z.aantal, afgekapt: z.afgekapt, totaal_af_centen: z.totaal_af_centen, totaal_bij_centen: z.totaal_bij_centen, per_jaar: z.per_jaar,
      regels: z.regels.map(txUit) };
  }
  if (soort === 'tegenpartij' || soort === 'hoe') {
    if (tekst.length < 2) weiger(400, 'zoektekst ontbreekt');
    const z = V.zoek(inv.txs, { tekst, richting: 'af', max: 500, entiteit: d.entiteit ? String(d.entiteit) : null });
    const alle = inv.txs.filter((t) => t.bedrag_centen < 0);
    const sleutels = new Set(z.regels.map(V.tegenpartijSleutel).filter(Boolean));
    const ps = Array.from(V.profielen(alle.filter((t) => sleutels.has(V.tegenpartijSleutel(t)))).values()).sort((a, b) => b.totaal_centen - a.totaal_centen).slice(0, 10);
    return { soort: 'tegenpartij', tekst, profielen: ps.map(profielUit) };
  }
  if (soort === 'factuur') {
    const id = String(d && d.id || '');
    const f = inv.facturen.find((x) => x.id === id);
    if (!f) weiger(404, 'factuur niet gevonden');
    const b = V.betalingVan(f, inv.txs, { koppelingen: f.koppelingen, uitgesloten: f.uitgesloten, gekoppeldAan: inv.gekoppeldAan });
    return { soort, factuur: { id: f.id, herkomst: f.herkomst, entiteit: f.entiteit, leverancier: f.leverancier_naam, nummer: f.nummer, incl_centen: f.incl,
      factuurdatum: f.factuurdatum, vervaldatum: f.vervaldatum }, betaling: Object.assign({}, b, { regels: inv.txs.filter((t) => b.transacties.includes(t.id)).map(txUit) }) };
  }
  if (soort !== 'overzicht') weiger(400, 'soort is overzicht, zoek, tegenpartij of factuur');
  const perEnt = new Map();   // betalingVan kijkt alleen binnen de entiteit: één keer groeperen (diffreview wv944 #1)
  for (const t of inv.txs) { if (!perEnt.has(t.entiteit)) perEnt.set(t.entiteit, []); perEnt.get(t.entiteit).push(t); }
  for (const f of inv.facturen) f.betaling = V.betalingVan(f, perEnt.get(f.entiteit) || [], { koppelingen: f.koppelingen, uitgesloten: f.uitgesloten, gekoppeldAan: inv.gekoppeldAan });
  const dekking = inv.start ? [{ van: inv.start, tot: null }] : [];
  if (d && d.dekking_fv2 === true) {
    const fv = inv.facturen.filter((f) => f.herkomst === 'fv2' && f.factuurdatum).map((f) => f.factuurdatum).sort();
    if (fv.length) dekking.push({ van: fv[0], tot: fv[fv.length - 1] });
  }
  const c = V.controles({ vandaag, transacties: inv.txs, facturen: inv.facturen, dekking, venster_dagen: Number(d && d.venster_dagen) > 0 ? Math.min(730, Number(d.venster_dagen)) : 120 });
  const jaar = K.plusDagen(vandaag, -365);
  const top = Array.from(V.profielen(inv.txs.filter((t) => t.boekdatum >= jaar)).values()).sort((a, b) => b.totaal_centen - a.totaal_centen).slice(0, 25).map(profielUit);
  const datums = inv.txs.map((t) => t.boekdatum).sort();
  const betaald = inv.facturen.filter((f) => f.betaling && f.betaling.betaald).length;
  return { soort, vandaag, startdatum: inv.start, dekking, bank: { regels: inv.txs.length, van: datums[0] || null, tot: datums[datums.length - 1] || null },
    facturen: { totaal: inv.facturen.length, betaald_gevonden: betaald, archief: inv.facturen.filter((f) => f.herkomst === 'fv2').length },
    controles: { incasso_zonder_factuur: c.incasso_zonder_factuur.slice(0, 50), facturen_zonder_betaling: c.facturen_zonder_betaling.slice(0, 100),
      dubbele_betalingen: c.dubbele_betalingen.slice(0, 50), afwijkend_bedrag: c.afwijkend_bedrag.slice(0, 50), nieuwe_iban: isEig(r) ? c.nieuwe_iban.slice(0, 50) : [] },
    tellingen: { incasso_zonder_factuur: c.incasso_zonder_factuur.length, facturen_zonder_betaling: c.facturen_zonder_betaling.length,
      dubbele_betalingen: c.dubbele_betalingen.length, afwijkend_bedrag: c.afwijkend_bedrag.length, nieuwe_iban: isEig(r) ? c.nieuwe_iban.length : 0 },
    top_tegenpartijen: top, zonder_factuur: ZONDER_FACTUUR.aan };   // wv2260: de App toont "Incasso zonder factuur" alleen bij true
}
// Socev-leesroute (/smal/facturen in server.js): alleen lezen, rol eigenaar met wie 'socev'; salarisregels gewoon mee (wv945).
const LEES_OPDRACHTEN = { zoek: 'zoek', hoe: 'tegenpartij', tegenpartij: 'tegenpartij', factuur: 'factuur', controles: 'overzicht', overzicht: 'overzicht' };
function lees(fdb, d, opties) {
  opties = opties || {};
  try {
    if (!fdb) weiger(409, 'Facturen draait alleen op de primaire kant');
    if (String(d && d.opdracht || '') === 'creditcard') {
      // wv2043: creditcardregels (ICS) en de aansluiting per rekeningoverzicht op de incasso; alleen lezen
      if (!CC) weiger(404, 'creditcard zit niet in deze versie van de pod');
      try { return { status: 200, j: Object.assign({ ok: true }, CC.lees(fdb, d)) }; } catch (e) { if (e instanceof CC.KaartFout) weiger(400, e.uitleg); throw e; }
    }
    if (String(d && d.opdracht || '') === 'paypal') {
      // wv2056: betalingen van de zakelijke PayPal-rekening en de aansluiting op de "PayPal Europe"-posten; alleen lezen
      if (!FP) weiger(404, 'paypal zit niet in deze versie van de pod');
      try { return { status: 200, j: Object.assign({ ok: true }, FP.lees(fdb, d)) }; } catch (e) { if (e instanceof FP.PaypalFout) weiger(400, e.uitleg); throw e; }
    }
    const op = LEES_OPDRACHTEN[String(d && d.opdracht || '')];
    if (!op) weiger(400, 'opdracht is zoek, hoe, factuur, controles, creditcard of paypal');
    const r = { soort: 'eigenaar', wie: kort(opties.wie || 'socev', 40), entiteiten: null, ingang: 'smal' };
    const nu = Number.isFinite(opties.nu) ? opties.nu : Date.now();
    const uit = validatie(fdb, r, Object.assign({}, d, { soort: op, max: Math.min(Number(d && d.max) || 50, 200) }), nu);
    return { status: 200, j: Object.assign({ ok: true }, uit) };
  } catch (e) { return alsFout(e, opties.fout); }
}

function soortVan(bytes, naam) {
  const kop = bytes.subarray(0, 8);
  if (kop.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if ((kop[0] === 0xff && kop[1] === 0xd8) || kop.subarray(0, 4).toString('latin1') === '\x89PNG') return 'afbeelding';
  const begin = bytes.subarray(0, 4096).toString('utf8').replace(/^﻿/, '').trimStart();
  if (begin.charAt(0) === '<' && /<(?:\w+:)?(Invoice|CreditNote)\b/.test(begin) && !/<BkToCstmrStmt\b/.test(begin)) return 'ubl';
  // alleen een echte PDF (kop iets verderop) telt via de naam; een bankexport met de naam .pdf wordt nooit als stuk bewaard (diffreview wv833 #3)
  if (/\.(pdf)$/i.test(naam) && bytes.subarray(0, 1024).toString('latin1').indexOf('%PDF-') >= 0) return 'pdf';
  return 'bank';
}
/*
 * Een document (PDF, UBL, afbeelding) opnemen. PDF: alleen opslaan met te_lezen (de koerier leest de tekst vluchtig in F4). UBL en
 * afbeelding: direct door het besliskader (verwerkBericht). Zelfde bestand al bekend → al_bekend, niets dubbel.
 */
function verwerkDocument(fdb, r, bytes, naam, soort, nu) {
  const st = D.stukSchrijf(fdb, bytes);
  const wanneer = nuIso(nu);
  return D.transactie(fdb, function () {
    const bestaand = fdb.db.prepare('SELECT id FROM document WHERE sha256 = ?').get(st.sha256);
    if (bestaand) return { soort, al_bekend: true, document: isEig(r) ? bestaand.id : undefined };
    const mime = soort === 'pdf' ? 'application/pdf' : soort === 'ubl' ? 'application/xml' : /\.png$/i.test(naam) ? 'image/png' : 'image/jpeg';
    if (soort === 'pdf') {
      const id = D.nieuwId();
      D.voegToe(fdb, 'document', { id, sha256: st.sha256, naam: kort(naam, 255), mime, bytes: st.bytes, soort: 'pdf', te_lezen: 1, geupload_door: r.wie, aangemaakt_op: wanneer });
      D.audit(fdb, { wie: r.wie, wat: 'document_upload', object_soort: 'document', object_id: id, na: { soort: 'pdf', te_lezen: true }, wanneer });
      return { soort, document: id, te_lezen: true };
    }
    const v = verwerkBericht(fdb, { bericht: null, documenten: [{ sha256: st.sha256, naam: kort(naam, 255), mime, bytes: st.bytes,
      ubl_xml: soort === 'ubl' ? bytes.toString('utf8') : undefined, tekstlaag: soort === 'ubl' ? undefined : false }] }, { wie: r.wie, nu, geupload_door: r.wie });
    return { soort, documenten: v.documenten.map((d) => ({ uitkomst: d.uitkomst })), facturen: v.facturen.filter((f) => isEig(r) || magFactuur(r, f)).map((f) => ({ id: f.id, status: f.status })) };
  });
}
/*
 * Eén bericht (of losse upload) door het besliskader en opslaan: documenten, facturen met besluitrijen, signaal bij een dubbele factuur.
 * Gedeeld met de koerier (F4): die geeft per document `tekst` (pdftotext, vluchtig) mee; die tekst wordt nergens opgeslagen.
 * invoer = { bericht: { id } | null, documenten: [{ sha256, naam, mime, bytes, tekst?, tekstlaag?, ubl_xml?, patientkenmerk_koerier? }] }.
 * Bestaat een document al als te_lezen zonder factuur, dan wordt het nu gelezen (te_lezen → 0); een al verwerkt document → dubbel.
 */
function verwerkBericht(fdb, invoer, o) {
  const nu = o.nu, wanneer = nuIso(nu), wie = o.wie || 'koerier';
  return D.transactie(fdb, function () {
    const ctx = Object.assign(kernCtx(fdb, nu), {
      leveranciers: leverancierLijst(fdb),
      tekstankers: fdb.db.prepare('SELECT tekst, entiteit FROM tekstanker WHERE actief = 1').all(),
      afzenderRegels: afzenderRegels(fdb),   // wv1917: gaat vóór tekstankers (kern beslisBericht)
      geenFactuur: fdb.db.prepare('SELECT patroon, leverancier AS leverancier_id FROM geen_factuur WHERE actief = 1').all(),
      bekendeSha256: [],
      bestaandeFacturen: fdb.db.prepare("SELECT id, leverancier AS leverancier_id, leverancier_kvk, leverancier_naam, nummer, incl FROM factuur WHERE status <> 'geen_factuur'").all(),
    });
    const docId = {};
    for (const d of invoer.documenten || []) {
      const b = fdb.db.prepare('SELECT d.id, d.te_lezen, (SELECT count(*) FROM factuur f WHERE f.document = d.id OR f.ubl_document = d.id) AS n FROM document d WHERE d.sha256 = ?').get(d.sha256);
      if (b && (b.n > 0 || !b.te_lezen)) ctx.bekendeSha256.push(d.sha256);
      else if (b) docId[d.sha256] = b.id;
    }
    const uit = K.beslisBericht({ bericht: invoer.bericht ? { message_id: invoer.bericht.message_id, afzender: invoer.bericht.afzender, onderwerp: invoer.bericht.onderwerp } : null,
      documenten: invoer.documenten }, ctx);
    const meta = new Map((invoer.documenten || []).map((d) => [d.sha256, d]));
    for (const d of uit.documenten) {
      if (d.uitkomst === 'dubbel' && d.reden === 'zelfde bestand al bekend') continue;
      const m = meta.get(d.sha256) || {};
      const soortDoc = m.ubl_xml != null ? 'ubl' : /pdf/.test(String(m.mime || '')) ? 'pdf' : /^image\//.test(String(m.mime || '')) ? 'afbeelding' : 'overig';
      if (docId[d.sha256]) fdb.db.prepare('UPDATE document SET te_lezen = 0, tekstlaag = ? WHERE id = ?').run(soortDoc === 'pdf' ? (m.tekstlaag === false ? 0 : 1) : null, docId[d.sha256]);
      else {
        docId[d.sha256] = D.nieuwId();
        D.voegToe(fdb, 'document', { id: docId[d.sha256], sha256: d.sha256, bericht: invoer.bericht && invoer.bericht.id || null, naam: kort(m.naam, 255), mime: kort(m.mime, 100),
          bytes: Number.isSafeInteger(m.bytes) ? m.bytes : null, soort: soortDoc, tekstlaag: soortDoc === 'pdf' ? (m.tekstlaag === false ? 0 : 1) : null,
          patientkenmerk: 0, te_lezen: 0, geupload_door: o.geupload_door || null, aangemaakt_op: wanneer });
      }
    }
    const facturen = [];
    for (const f of uit.facturen) {
      const id = D.nieuwId();
      const dubbel = uit.signalen.find((s) => s.soort === 'dubbele_factuur' && s.factuur_document === f.document);
      D.voegToe(fdb, 'factuur', { id, document: docId[f.document], ubl_document: f.ubl_document ? docId[f.ubl_document] : null, bericht: invoer.bericht && invoer.bericht.id || null,
        soort: f.soort || 'factuur', leverancier: f.leverancier_id || null, leverancier_naam: kort(f.leverancier_naam, 200), leverancier_kvk: f.leverancier_kvk || null,
        nummer: kort(f.nummer, 100), factuurdatum: f.factuurdatum || null, vervaldatum: f.vervaldatum || null, excl: f.excl, btw: f.btw, incl: f.incl, valuta: f.valuta || 'EUR',
        incl_eur: f.valuta === 'EUR' ? f.incl : null, iban: f.iban || null, ibans_betaal: f.ibans_betaal || [], iban_nieuw: f.iban_nieuw ? 1 : 0, ibans_onbekend: f.ibans_onbekend || [],
        kenmerk: kort(f.kenmerk, 100), betaalwijze: f.betaalwijze || 'onbekend', entiteit: f.entiteit || null, intern: f.intern ? 1 : 0, status: f.status,
        redenen: (f.redenen || []).map((x) => kort(x, 300)), controles: f.controles || [], patientkenmerk: f.patientkenmerk ? 1 : 0, alleen_eigenaar: f.alleen_eigenaar ? 1 : 0,
        dubbel_van: dubbel && dubbel.van ? dubbel.van : null, aangemaakt_op: wanneer, bijgewerkt_op: wanneer });
      for (const b of f.besluiten || []) besluitRij(fdb, id, b, null, wanneer);
      // wv2480: OVIS Intake legt vast of het stuk het label mogelijk medisch had (grondwet 3); direct verzenden eist hier positief 'nee'
      if (typeof o.mogelijk_medisch === 'boolean') besluitRij(fdb, id, K.besluit('herkomst', 'mogelijk_medisch', o.mogelijk_medisch ? 1 : 0, 'regel',
        o.mogelijk_medisch ? 'OVIS Intake: label mogelijk medisch' : 'OVIS Intake: geen label mogelijk medisch'), null, wanneer);
      if (f.patientkenmerk) fdb.db.prepare('UPDATE document SET patientkenmerk = 1 WHERE id IN (?, ?)').run(docId[f.document], f.ubl_document ? docId[f.ubl_document] : docId[f.document]);
      if (f.status === 'dubbel' && dubbel && dubbel.van) {
        const van = fdb.db.prepare('SELECT alleen_eigenaar, patientkenmerk, entiteit FROM factuur WHERE id = ?').get(dubbel.van) || {};
        signaalInvoegen(fdb, B.maakSignaal('dubbele_factuur', { facturen: [id, dubbel.van], entiteit: f.entiteit || null, leverancier: f.leverancier_id || null, naam: f.leverancier_naam || null,
          bedrag_centen: f.incl, alleen_eigenaar: !!(f.alleen_eigenaar || f.patientkenmerk || f.entiteit === 'prive' || van.alleen_eigenaar || van.patientkenmerk || van.entiteit === 'prive') }), wanneer);
      }
      D.audit(fdb, { wie, wat: 'document_verwerkt', object_soort: 'factuur', object_id: id, entiteit: f.entiteit || null, na: { status: f.status }, wanneer });
      facturen.push({ id, status: f.status, entiteit: f.entiteit || null, patientkenmerk: !!f.patientkenmerk, alleen_eigenaar: !!f.alleen_eigenaar });
    }
    return { documenten: uit.documenten.map((d) => ({ sha256: d.sha256, uitkomst: d.uitkomst })), facturen };
  });
}
// wv2060: een ICS-transactieoverzicht (CSV) herkennen aan de eerste drie kolomkoppen (de lezer toetst daarna de hele kop).
function isIcsCsv(bytes) {
  const eerste = bytes.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
  return eerste.replace(/"/g, '').split(';').slice(0, 3).join(';') === CC.ICS_KOPPEN.slice(0, 3).join(';');
}
// Inlezen voor de kaart (facturen-creditcard.js: hele bestand of niets, idempotent op regel, kaartnummer geweigerd); alleen de eigenaar.
// wv2958: pdfTekst gezet = het ICS-rekeningoverzicht als PDF (de tekst van pdftotext); dan sluit het op de cent op de totalen of het wordt geweigerd.
function verwerkIcs(fdb, r, bytes, naam, nu, pdfTekst) {
  eisEigenaar(r);
  let x, l4 = null;
  const pdf = pdfTekst != null;
  try {
    // de kaart uit het bestand zelf (laatste 4 van de eerste regel met een kaart; review wv2060 KAN 5: bij een tweede kaart niet weigeren)
    l4 = ((pdf ? CC.leesIcsPdfTekst(pdfTekst) : CC.leesIcsCsv(bytes)).regels.find((g) => g.laatste4) || {}).laatste4 || null;
    x = CC.inlezen(fdb, l4, bytes, { wie: r.wie, herkomst: 'app-upload: ' + kort(naam || (pdf ? 'ics.pdf' : 'ics.csv'), 200), naam: naam || null, nu, pdfTekst: pdf ? pdfTekst : undefined });
  } catch (e) { if (e instanceof CC.KaartFout) weiger(e.code === 'kaartnummer' ? 422 : 415, 'ICS-overzicht geweigerd: ' + kort(e.uitleg, 160), { code: 'creditcard_' + e.code }); throw e; }
  const k = l4 ? { laatste4: l4 } : fdb.db.prepare('SELECT laatste4 FROM kaart LIMIT 1').get();
  return { soort: 'creditcard', formaat: pdf ? 'pdf' : 'csv', al_bekend: !!x.al_bekend, kaart: k ? '…' + k.laatste4 : null, periode: x.periode, overzicht: x.overzicht || undefined,
    regels: x.regels, nieuw: x.nieuw, al_bekend_regels: x.al_bekend_regels };
}
/*
 * wv2958: is deze upload het ICS-rekeningoverzicht als PDF? Alleen voor de eigenaar en alleen als de beller een pdftotext geeft (o.pdfTekst,
 * server.js). Eerst een goedkope voorselectie op de bytes ("International Card Services" in de documentinformatie, of een ICS-bestandsnaam
 * als _202611.pdf), dan de tekst en alle kenmerken (CC.isIcsPdfTekst). Niet zeker → null: de oude weg (de stukken, de koerier).
 */
function icsPdfTekst(r, bytes, naam, o) {
  if (!CC || !isEig(r) || typeof o.pdfTekst !== 'function') return null;
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  if (bytes.indexOf('International Card Services', 0, 'latin1') < 0 && !/^_?\d{6}\.pdf$/i.test(String(naam || ''))) return null;
  let t;
  try { t = o.pdfTekst(bytes); } catch (e) { t = null; }
  return t && t.ok && CC.isIcsPdfTekst(t.tekst) ? String(t.tekst) : null;
}
function upload(fdb, r, d, nu, o) {
  const beurt = String(d.beurt || ''), n = Number(d.n), soort = d.soort === undefined ? 'auto' : d.soort;
  if (!BEURT_RE.test(beurt) || !Number.isInteger(n) || n < 1 || n > 10) weiger(400, 'beurt en n ontbreken of zijn ongeldig');
  if (typeof o.uploadNeem !== 'function') weiger(503, 'uploads zijn hier niet ingericht');
  const st = o.uploadNeem(beurt, n);
  if (!st) weiger(404, 'het bestand staat niet (meer) klaar; upload het opnieuw');
  try {
    if (!['auto', 'bank', 'factuur'].includes(soort)) weiger(400, 'soort is auto, bank of factuur');
    const bytes = Buffer.isBuffer(st.bytes) ? st.bytes : Buffer.from(st.bytes);
    if (!bytes.length) weiger(400, 'leeg bestand');
    if (bytes.length > D.MAX_STUK) weiger(413, 'bestand groter dan 20 MB');
    if (CC && isIcsCsv(bytes)) {   // wv2060: het ICS-overzicht van de creditcard (CSV) hoort bij de kaart, niet bij de bank of de stukken
      if (soort === 'factuur') weiger(415, 'geen PDF, UBL of afbeelding');
      return verwerkIcs(fdb, r, bytes, st.naam, nu);
    }
    if (soort !== 'bank') {   // wv2958: het ICS-overzicht als PDF hoort ook bij de kaart, niet bij de stukken
      const icsTekst = icsPdfTekst(r, bytes, st.naam, o);
      if (icsTekst != null) return verwerkIcs(fdb, r, bytes, st.naam, nu, icsTekst);
    }
    const herkend = soortVan(bytes, st.naam || '');
    if (soort === 'bank' && herkend !== 'bank') weiger(415, 'dit is geen bankexport (MT940, TAB of CSV)');
    if (soort === 'factuur' && herkend === 'bank') weiger(415, 'geen PDF, UBL of afbeelding');
    return herkend === 'bank' ? verwerkBankbestand(fdb, r, bytes, st.naam, nu) : verwerkDocument(fdb, r, bytes, st.naam, herkend, nu);
  } finally { if (typeof st.weg === 'function') st.weg(); }   // ook een geweigerd bestand blijft niet klaarstaan (er kan Privé in staan)
}

// ───────────────────────────── bankluis (read-only) ─────────────────────────────

/*
 * Rekeningen die al via Enable Banking binnenkomen (bank_formaat bankluis) direct uit /opt/data/bank/transacties.sqlite lezen: een APARTE
 * read-only verbinding (readOnly + query_only), alleen status 'booked' en niet vervangen (normaliseerBankluis). Elke ronde: is een al
 * ingelezen post intussen vervangen of niet meer geboekt, dan weg (verwijderd_op) en de koppeling naar de opvolger; zonder opvolger blijft
 * hij gekoppeld en staat het in de ronde (storingen zichtbaar). Hartslag in bron_ronde. Daarna de bankcontrole.
 */
/*
 * wv2392 (zakelijke rekeningen via Enable Banking, ontwerp vault 01_Ontwikkeling/Zakelijke rekeningen via Enable Banking naar Facturen
 * (ontwerp 4-11-2026)): de posten van een business-koppeling staan in een eigen database (o.padZakelijk, zakelijk.sqlite), niet in de
 * privé-database (o.pad). Een rekening wordt gelezen uit de database waarin zijn bankluis_rek staat; staat hij in beide, dan niets (fout).
 * NAAD. Een rekening die eerder via uploads binnenkwam (L = laatste rentedatum van een niet-bankluisregel; vast, want uploads worden voor
 * een bankluis-rekening geweigerd): ouder dan L−NAAD_VOOR blijven de uploads de bron (bankpost niet ingelezen); van L−NAAD_VOOR tot en met
 * L+NAAD_NA alleen een bankpost zonder upload-tegenhanger (zelfde bedrag, rentedatum 0–NAAD_MARGE dagen vóór de bankdatum, één op één,
 * eerst zelfde tegenrekening, kleinste afstand eerst); daarna alles. Gemeten 4-11-2026: Enable Banking boekt 0–2 dagen ná de rentedatum
 * van ABN, nooit ervóór (privé 742/25/13, POT 458/22/32). Het leesvenster loopt voor zo'n rekening minstens tot L−NAAD_VOOR terug.
 * wv2404 (ING en Triodos): het venster hangt af van het formaat van de uploads (naadVenster). ABN blijft 0..+NAAD_MARGE (gemeten). Voor
 * ING en Triodos is de datum van Enable Banking nog niet gemeten (geen koppeling); gemeten is alleen de upload: in 810 ING-regels sinds
 * 2024 is Datum gelijk aan de Valutadatum uit de mededelingen, Triodos heeft één datum zonder valutadatum. Daarom daar −NAAD_MARGE..+NAAD_MARGE
 * (één op één, kleinste afstand eerst): een bankpost die een dag vóór de upload geboekt staat wordt dan niet dubbel ingelezen.
 * Gemeten wv2405 (4-11-2026, na de koppeling): Enable Banking-datum (= booking_date) − upload-boekdatum is 0 dagen in 300/300 (ING …7624),
 * 79/79 (ING …1012), 16/16 en 92/92 (Triodos), 0 zonder paar; ING geeft geen value_date. Het venster blijft −3..+3 (marge, geen afwijking gezien).
 */
const NAAD_VOOR = 7, NAAD_NA = 5, NAAD_MARGE = 3;
function naadVenster(formaat) { return formaat === 'ing_csv' || formaat === 'triodos_csv' ? [-NAAD_MARGE, NAAD_MARGE] : [0, NAAD_MARGE]; }   // onbekend → het gemeten ABN-venster (review wv2404)
function naadAfdekken(kandidaten, uploads, venster) {
  // kandidaten: [{ sleutel, datum, bedrag_centen, tegen }] gesorteerd; uploads: [{ id, boekdatum, bedrag_centen, tegen }] → Set afgedekte sleutels
  const [onder, boven] = venster || [0, NAAD_MARGE];
  const vrij = new Set(uploads.map((u) => u.id)), af = new Set();
  for (const c of kandidaten) {
    let best = null;
    for (const u of uploads) {
      if (!vrij.has(u.id) || u.bedrag_centen !== c.bedrag_centen) continue;
      const d = K.dagenTussen(u.boekdatum, c.datum);
      if (d < onder || d > boven) continue;
      const zelfde = !!(c.tegen && u.tegen && c.tegen === u.tegen) ? 0 : 1;
      const sc = [zelfde, Math.abs(d), u.id];
      if (!best || sc[0] < best.sc[0] || (sc[0] === best.sc[0] && (sc[1] < best.sc[1] || (sc[1] === best.sc[1] && sc[2] < best.sc[2])))) best = { u, sc };
    }
    if (best) { vrij.delete(best.u.id); af.add(c.sleutel); }
  }
  return af;
}
function bankluisRonde(fdb, o) {
  const nu = o.nu, wanneer = nuIso(nu), vandaag = dagAmsterdam(nu), van = K.plusDagen(vandaag, -BANK_DAGEN);
  const rekeningen = fdb.db.prepare("SELECT * FROM rekening WHERE bank_formaat = 'bankluis' AND controle = 1").all();
  if (!rekeningen.length) return { ok: true, rekeningen: 0, nieuw: 0, reden: 'geen bankluis-rekening' };
  const posten = {}, fouten = [];
  // wv2392: laatste uploaddatum per rekening (naad) en het leesvenster per rekening
  const laatsteUpload = fdb.db.prepare("SELECT boekdatum AS l, formaat FROM bank_transactie WHERE rekening = ? AND formaat <> 'bankluis' AND verwijderd_op IS NULL ORDER BY boekdatum DESC, id DESC LIMIT 1");
  const naad = {}, vanVoor = {}, venster = {};
  for (const k of rekeningen) {
    const lu = laatsteUpload.get(k.id), l = lu && lu.l || null;
    naad[k.id] = l;
    venster[k.id] = naadVenster(lu && lu.formaat);
    vanVoor[k.id] = l && K.plusDagen(l, -NAAD_VOOR) < van ? K.plusDagen(l, -NAAD_VOOR) : van;
  }
  // zonder o.padZakelijk: zakelijk.sqlite naast de privé-database (beide in BANK_DIR; ook voor de route 'bankluis')
  const padZak = o.padZakelijk !== undefined ? o.padZakelijk : (o.pad ? String(o.pad).replace(/[^/]*$/, '') + 'zakelijk.sqlite' : null);
  const bronnen = [{ pad: o.pad, soort: 'prive' }].concat(padZak ? [{ pad: padZak, soort: 'zakelijk' }] : []);
  if (!o.pad || !fs.existsSync(o.pad)) fouten.push({ wat: 'bankluis', melding: 'transactiedatabase niet gevonden' });
  else {
    const { DatabaseSync } = require('node:sqlite');
    const dbs = [];
    try {
      for (const b of bronnen) {
        if (b.soort === 'zakelijk' && !fs.existsSync(b.pad)) continue;   // nog geen zakelijke koppeling: geen fout
        const db = new DatabaseSync(b.pad, { readOnly: true });
        dbs.push(db);
        db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;');
        b.q = db.prepare('SELECT nr, rek, sleutel, status, datum, bedrag, valuta, tegenpartij, tegen_iban, omschrijving, ruwe_json, vervangen_door FROM transacties WHERE rek = ? AND datum >= ?');
        b.opNr = db.prepare('SELECT nr, rek, sleutel, status, datum, bedrag, valuta, tegenpartij, tegen_iban, omschrijving, ruwe_json, vervangen_door FROM transacties WHERE nr = ?');
        b.heeft = db.prepare('SELECT 1 AS j FROM transacties WHERE rek = ? LIMIT 1');
      }
      for (const k of rekeningen) {
        const in_ = bronnen.filter((b) => b.q && b.heeft.get(k.bankluis_rek));
        if (in_.length > 1) { fouten.push({ wat: 'bankluis', melding: 'rekening ' + eind4(k.iban) + ' staat in de privé- én de zakelijke database; niets ingelezen' }); continue; }
        const b = in_[0] || bronnen[0];
        if (!b.q) continue;
        const lijst = b.q.all(k.bankluis_rek, vanVoor[k.id]);
        const perNr = new Map(lijst.map((p) => [p.nr, p]));
        // een opvolger kan buiten het venster vallen: los ophalen
        for (const p of lijst) if (p.vervangen_door != null && !perNr.has(p.vervangen_door)) { const x = b.opNr.get(p.vervangen_door); if (x && x.rek === k.bankluis_rek) perNr.set(x.nr, x); }
        posten[k.id] = { lijst, perNr, bron: b.soort };
      }
    } catch (e) { fouten.push({ wat: 'bankluis', melding: 'lezen mislukt (' + kort(e && e.code || e && e.name || 'fout', 40) + ')' }); }
    finally { for (const db of dbs) try { db.close(); } catch (e) {} }
  }
  const uit = D.transactie(fdb, function () {
    let bron = fdb.db.prepare("SELECT id FROM bron WHERE soort = 'bankluis' ORDER BY id LIMIT 1").get();
    if (!bron) { bron = { id: D.nieuwId() }; D.voegToe(fdb, 'bron', { id: bron.id, soort: 'bankluis', naam: 'bankluis', actief: 1 }); }
    const tel = { rekeningen: 0, gelezen: 0, nieuw: 0, vervangen: 0, verplaatst: 0 };
    for (const k of rekeningen) {
      const p = posten[k.id];
      if (!p) continue;
      tel.rekeningen++;
      const rk = { rek: k.bankluis_rek, iban: k.iban, entiteit: k.entiteit, bank_formaat: 'bankluis', controle: k.controle, alleen_eigenaar: k.alleen_eigenaar };
      const viaRef = (post) => 'bankluis:' + k.bankluis_rek + '|' + post.sleutel;
      // wv2392: naad met de uploads (zie boven). overslaan = sleutels die niet ingelezen worden (vóór de naad of afgedekt door een upload).
      const L = naad[k.id], overslaan = new Set();
      if (L) {
        const begin = K.plusDagen(L, -NAAD_VOOR), eind = K.plusDagen(L, NAAD_NA), kand = [];
        for (const post of p.perNr.values()) {
          const n = B.normaliseerBankluis(post, rk);
          if (!n.ok) continue;
          if (post.datum < begin) { overslaan.add(post.sleutel); tel.voor_naad = (tel.voor_naad || 0) + 1; }
          else if (post.datum <= eind) kand.push({ sleutel: post.sleutel, datum: post.datum, bedrag_centen: n.transactie.bedrag_centen, tegen: n.transactie.tegenpartij_iban || null });
        }
        kand.sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.sleutel < b.sleutel ? -1 : a.sleutel > b.sleutel ? 1 : 0));
        const ups = fdb.db.prepare("SELECT id, boekdatum, bedrag_centen, tegenpartij_iban AS tegen FROM bank_transactie WHERE rekening = ? AND formaat <> 'bankluis' AND verwijderd_op IS NULL AND boekdatum >= ?")
          .all(k.id, K.plusDagen(begin, -NAAD_MARGE));
        for (const sl of naadAfdekken(kand, ups, venster[k.id])) { overslaan.add(sl); tel.afgedekt = (tel.afgedekt || 0) + 1; }
      }
      for (const post of p.perNr.values()) {
        if (overslaan.has(post.sleutel)) continue;
        const n = B.normaliseerBankluis(post, rk);
        if (!n.ok) continue;
        tel.gelezen++;
        const nw = transactieInvoegen(fdb, Object.assign({}, n.transactie, { id: D.nieuwId(), bestand: null, rekening: k.id, bankluis_sleutel: post.sleutel, aangemaakt_op: wanneer }));
        tel.nieuw += nw;
        // een post die de bankluis-ronde eerder weghaalde en die weer geboekt staat: terugzetten (diffreview wv833 #4)
        if (!nw) tel.terug = (tel.terug || 0) + fdb.db.prepare("UPDATE bank_transactie SET verwijderd_op = NULL, verwijderd_door = NULL WHERE entry_ref = ? AND verwijderd_door = 'bankluis'").run(n.transactie.entry_ref).changes;
      }
      // geen enkele post in het venster terwijl er wel regels zijn: verkeerde koppeling of een lege/herbouwde bankluis — niets weghalen, wel melden
      const binnen = Number(fdb.db.prepare("SELECT count(*) AS n FROM bank_transactie WHERE rekening = ? AND formaat = 'bankluis' AND verwijderd_op IS NULL AND boekdatum >= ?").get(k.id, vanVoor[k.id]).n);
      if (!p.lijst.length && binnen > 0) { fouten.push({ wat: 'bankluis', melding: 'geen posten voor rekening ' + eind4(k.iban) + ' in de bankluis; niets weggehaald' }); continue; }
      // vervangen_door-controle over wat al binnen is (alleen binnen het venster: oudere posten worden niet opnieuw gelezen)
      const perSleutel = new Map([...p.perNr.values()].map((x) => [x.sleutel, x]));
      for (const t of fdb.db.prepare("SELECT id, bankluis_sleutel FROM bank_transactie WHERE rekening = ? AND formaat = 'bankluis' AND verwijderd_op IS NULL AND boekdatum >= ?").all(k.id, vanVoor[k.id])) {
        const post = perSleutel.get(t.bankluis_sleutel);
        if (post && post.status === 'booked' && post.vervangen_door == null && !overslaan.has(post.sleutel)) continue;   // wv2392: afgedekt = weg
        fdb.db.prepare("UPDATE bank_transactie SET verwijderd_op = ?, verwijderd_door = 'bankluis' WHERE id = ?").run(wanneer, t.id);
        tel.vervangen++;
        const opv = post && post.vervangen_door != null ? p.perNr.get(post.vervangen_door) : null;
        const nieuw = opv ? fdb.db.prepare('SELECT id FROM bank_transactie WHERE entry_ref = ? AND verwijderd_op IS NULL').get(viaRef(opv)) : null;
        const kop = fdb.db.prepare('SELECT factuur FROM koppeling WHERE transactie = ?').all(t.id);
        if (nieuw) {
          for (const x of kop) {
            fdb.db.prepare('INSERT INTO koppeling (transactie, factuur, bron, methode, zekerheid, volledig, alleen_eigenaar, wie, wanneer) SELECT ?, factuur, bron, methode, zekerheid, volledig, alleen_eigenaar, wie, ? FROM koppeling WHERE transactie = ? AND factuur = ? ON CONFLICT DO NOTHING')
              .run(nieuw.id, wanneer, t.id, x.factuur);
            fdb.db.prepare('DELETE FROM koppeling WHERE transactie = ? AND factuur = ?').run(t.id, x.factuur);
            tel.verplaatst++;
          }
          // wv3452: een losgemaakt paar blijft los, ook als de bank de post vervangt (kopie van de afwijsrij met hetzelfde tijdstip: geen nieuw signaal)
          fdb.db.prepare('INSERT INTO ontkoppeling (transactie, factuur, bron, methode, betaalspoor_voor, betaalspoor_na, alleen_eigenaar, wie, wanneer) ' +
            'SELECT ?, o.factuur, o.bron, o.methode, o.betaalspoor_voor, o.betaalspoor_na, o.alleen_eigenaar, o.wie, o.wanneer FROM ontkoppeling o WHERE o.transactie = ? ' +
            'AND NOT EXISTS (SELECT 1 FROM ontkoppeling x WHERE x.transactie = ? AND x.factuur = o.factuur AND x.wanneer = o.wanneer)').run(nieuw.id, t.id, nieuw.id);
        } else if (kop.length) fouten.push({ wat: 'vervangen', melding: 'een gekoppelde post is vervangen zonder opvolger; koppeling blijft staan' });
        sluitVanTransactie(fdb, t.id, 'bankluis', wanneer);
      }
      fdb.db.prepare('UPDATE rekening SET laatste_invoer_op = ? WHERE id = ?').run(wanneer, k.id);
    }
    const controle = tel.rekeningen ? bankcontroleToepassen(fdb, nu) : null;
    D.voegToe(fdb, 'bron_ronde', { bron: bron.id, start: wanneer, eind: nuIso(Date.now() > nu ? Date.now() : nu), ok: fouten.length ? 0 : 1, aantallen: Object.assign({}, tel, controle ? { controle } : {}), fouten });
    return Object.assign({ ok: !fouten.length, fouten }, tel, { controle });
  });
  return uit;
}

// ───────────────────────────── instellingen ─────────────────────────────

function adres(fdb, r, d, nu, o) {
  eisEigenaar(r);
  const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(String(d.entiteit || ''));
  if (!e) weiger(400, 'onbekende entiteit');
  if (e.sleutel === 'prive') weiger(409, 'Privé heeft nooit een boekhoudadres');
  const nieuw = {};
  for (const k of ['boekhoud_doel', 'afschrift_doel']) if (d[k] !== undefined) {
    const v = d[k] === null || d[k] === '' ? null : String(d[k]).trim().toLowerCase();
    if (v !== null && !/^[^\s@,;<>]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) weiger(400, k + ' is geen geldig mailadres');
    nieuw[k] = v;
  }
  if (d.boekhoud_route !== undefined) { if (![null, 'exact', 'mail'].includes(d.boekhoud_route)) weiger(400, 'route is exact of mail'); nieuw.boekhoud_route = d.boekhoud_route; }
  if (!Object.keys(nieuw).length) weiger(400, 'niets te wijzigen');
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  return D.transactie(fdb, function () {
    const wanneer = nuIso(nu);
    const zet = Object.keys(nieuw);
    fdb.db.prepare('UPDATE entiteit SET ' + zet.map((k) => k + ' = ?').join(', ') + ' WHERE sleutel = ?').run(...zet.map((k) => nieuw[k]), e.sleutel);
    // wachtende opdrachten met het oude adres worden bij het claimen geweigerd (signaal); dat zeggen we er meteen bij
    const wachtend = Number(fdb.db.prepare("SELECT count(*) AS n FROM opdracht WHERE entiteit = ? AND status IN ('wacht','opgehaald','mislukt') AND doeladres IS NOT (CASE soort WHEN 'boekhouder_factuur' THEN ? ELSE ? END)")
      .get(e.sleutel, nieuw.boekhoud_doel !== undefined ? nieuw.boekhoud_doel : e.boekhoud_doel, nieuw.afschrift_doel !== undefined ? nieuw.afschrift_doel : e.afschrift_doel).n);
    D.audit(fdb, { wie: r.wie, wat: 'adres_wijzigen', object_soort: 'entiteit', object_id: e.sleutel, entiteit: e.sleutel,
      voor: Object.fromEntries(zet.map((k) => [k, e[k]])), na: nieuw, wanneer });
    return { entiteit: e.sleutel, wachtende_opdrachten_met_oud_adres: wachtend };
  });
}
function modus(fdb, r, d, nu, o) {
  eisEigenaar(r);
  if (!['concept', 'versturen'].includes(d.modus)) weiger(400, 'modus is concept of versturen');
  // wv2480: alles-of-niets zelf versturen bestaat niet meer; direct verzenden kies je per leverancier (grondwet 1, aanvulling 5-11-2026)
  if (d.modus === 'versturen') weiger(409, 'direct verzenden kies je per leverancier ("Klaarzetten als concept of direct verzenden?"), niet voor alles tegelijk');
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  o.versVerbruik();
  return D.transactie(fdb, function () {
    const oud = D.metaLees(fdb, 'verzendmodus');
    D.metaZet(fdb, 'verzendmodus', d.modus);
    D.audit(fdb, { wie: r.wie, wat: 'verzendmodus', object_soort: 'instelling', object_id: 'verzendmodus', voor: { modus: oud }, na: { modus: d.modus }, wanneer: nuIso(nu) });
    return { verzendmodus: d.modus };
  });
}
function verzendmoment(fdb, r, d, nu) {
  eisEigenaar(r);
  const ins = d.soort === 'dagelijks' ? { soort: 'dagelijks', uur: d.uur } : d.soort === 'uur' ? { soort: 'uur' } : null;
  if (!ins) weiger(400, 'soort is uur of dagelijks');
  try { K.verstuurNa(nu, ins); } catch (e) { weiger(400, 'uur is 0–23'); }
  return D.transactie(fdb, function () {
    const oud = verstuurInstelling(fdb);
    D.metaZet(fdb, 'verstuur_instelling', JSON.stringify(ins));
    D.audit(fdb, { wie: r.wie, wat: 'verzendmoment', object_soort: 'instelling', object_id: 'verstuur_instelling', voor: oud, na: ins, wanneer: nuIso(nu) });
    return { verstuur_instelling: ins, voorbeeld: K.verstuurNa(nu, ins) };
  });
}
const REK_VELDEN = ['entiteit', 'bank', 'bank_formaat', 'bankluis_rek', 'controle', 'alleen_eigenaar', 'afschrift_doorsturen', 'waarschuw_na_dagen', 'rood_na_dagen'];
function rekening(fdb, r, d, nu) {
  eisEigenaar(r);
  return D.transactie(fdb, function () {
    const wanneer = nuIso(nu);
    const velden = {};
    for (const k of REK_VELDEN) if (d[k] !== undefined) velden[k] = d[k] === true ? 1 : d[k] === false ? 0 : d[k];
    // de POT-rekening is altijd alleen voor de eigenaar (salarisregels = personeelsgegevens; bouwplan § 4.2; diffreview wv833 #5)
    const potEis = (ent, eig) => { if (ent === 'pot' && Number(eig) !== 1) weiger(409, 'de POT-rekening is altijd alleen voor de eigenaar'); };
    if (d.id !== undefined) {
      const id = vraagId(d, 'id');
      const oud = fdb.db.prepare('SELECT * FROM rekening WHERE id = ?').get(id);
      if (!oud) weiger(404, 'rekening niet gevonden');
      potEis(velden.entiteit !== undefined ? velden.entiteit : oud.entiteit, velden.alleen_eigenaar !== undefined ? velden.alleen_eigenaar : oud.alleen_eigenaar);
      const zet = Object.keys(velden);
      if (!zet.length) weiger(400, 'niets te wijzigen');
      fdb.db.prepare('UPDATE rekening SET ' + zet.map((k) => k + ' = ?').join(', ') + ' WHERE id = ?').run(...zet.map((k) => velden[k]), id);
      D.audit(fdb, { wie: r.wie, wat: 'rekening_wijzigen', object_soort: 'rekening', object_id: id, entiteit: velden.entiteit || oud.entiteit,
        voor: Object.fromEntries(zet.map((k) => [k, oud[k]])), na: velden, wanneer });
      return { id };
    }
    const iban = K.ibanNorm(d.iban);
    if (!iban || !K.ibanMod97(iban)) weiger(400, 'geen geldig IBAN');
    if (!velden.entiteit || !velden.bank_formaat || velden.controle === undefined) weiger(400, 'entiteit, bank_formaat en controle zijn nodig');
    if (velden.entiteit === 'pot' && velden.alleen_eigenaar === undefined) velden.alleen_eigenaar = 1;
    potEis(velden.entiteit, velden.alleen_eigenaar === undefined ? 0 : velden.alleen_eigenaar);
    const id = D.nieuwId();
    D.voegToe(fdb, 'rekening', Object.assign({ id, iban }, velden));
    D.audit(fdb, { wie: r.wie, wat: 'rekening_toevoegen', object_soort: 'rekening', object_id: id, entiteit: velden.entiteit, na: Object.assign({ iban: eind4(iban) }, velden), wanneer });
    return { id };
  });
}
function uitzondering(fdb, r, d, nu) {
  eisEigenaar(r);
  return D.transactie(fdb, function () {
    const wanneer = nuIso(nu);
    if (d.id !== undefined) {
      const id = vraagId(d, 'id');
      if (d.actief !== 0 && d.actief !== 1 && d.actief !== true && d.actief !== false) weiger(400, 'actief is 0 of 1');
      const u = fdb.db.prepare('UPDATE uitzondering SET actief = ? WHERE id = ?').run(d.actief ? 1 : 0, id);
      if (u.changes !== 1) weiger(404, 'uitzondering niet gevonden');
      D.audit(fdb, { wie: r.wie, wat: 'uitzondering_' + (d.actief ? 'aan' : 'uit'), object_soort: 'uitzondering', object_id: id, wanneer });
      return { id };
    }
    if (!B.CATEGORIEEN.includes(d.categorie)) weiger(400, 'onbekende categorie');
    const id = D.nieuwId();
    D.voegToe(fdb, 'uitzondering', { id, richting: ['af', 'bij', 'beide'].includes(d.richting) ? d.richting : 'af', rekening: d.rekening ? K.ibanNorm(d.rekening) : null,
      tegenpartij: kort(d.tegenpartij || null, 200), omschrijving: kort(d.omschrijving || null, 200), transactietype: kort(d.transactietype || null, 60),
      bedrag_centen: int(d.bedrag_centen), tolerantie_centen: int(d.tolerantie_centen), categorie: d.categorie, toelichting: kort(d.toelichting || null, 300),
      alleen_eigenaar: d.alleen_eigenaar ? 1 : 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer });
    D.audit(fdb, { wie: r.wie, wat: 'uitzondering_maken', object_soort: 'uitzondering', object_id: id, na: { categorie: d.categorie }, wanneer });
    return { id };
  });
}
function leverancierRoute(fdb, r, d, nu) {
  const id = vraagId(d, 'id');
  return D.transactie(fdb, function () {
    const l = fdb.db.prepare('SELECT * FROM leverancier WHERE id = ?').get(id);
    if (!magLeverancier(r, l)) weiger(404, 'leverancier niet gevonden');
    const zet = {};
    if (d.standaard_entiteit !== undefined) {
      if (d.standaard_entiteit !== null && !fdb.db.prepare('SELECT 1 FROM entiteit WHERE sleutel = ?').get(String(d.standaard_entiteit))) weiger(400, 'onbekende entiteit');
      if (d.standaard_entiteit !== null && !magEntiteit(r, d.standaard_entiteit)) weiger(403, 'deze entiteit mag je niet kiezen');
      zet.standaard_entiteit = d.standaard_entiteit;
    }
    if (d.standaard_betaalwijze !== undefined) { if (![null, 'zelf', 'incasso', 'betaald'].includes(d.standaard_betaalwijze)) weiger(400, 'onbekende betaalwijze'); zet.standaard_betaalwijze = d.standaard_betaalwijze; }
    if (d.alleen_portaal !== undefined) zet.alleen_portaal = d.alleen_portaal ? 1 : 0;
    if (d.portaal_url !== undefined) {   // wv3973: de link naar het portaal van de leverancier (alleen https), voor het bonjachtblok
      const u = d.portaal_url === null || d.portaal_url === '' ? null : String(d.portaal_url).trim();
      if (u !== null && (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s<>"']*)?$/i.test(u) || u.length > 500)) weiger(400, 'portaallink moet beginnen met https://');
      zet.portaal_url = u;
    }
    if (d.incasso_tolerantie_pct !== undefined) { const p = d.incasso_tolerantie_pct; if (p !== null && !(Number.isFinite(p) && p >= 0 && p <= 100)) weiger(400, 'tolerantie 0–100'); zet.incasso_tolerantie_pct = p; }
    const k = Object.keys(zet);
    if (!k.length) weiger(400, 'niets te wijzigen');
    const wanneer = nuIso(nu);
    fdb.db.prepare('UPDATE leverancier SET ' + k.map((x) => x + ' = ?').join(', ') + ', bijgewerkt_op = ? WHERE id = ?').run(...k.map((x) => zet[x]), wanneer, id);
    D.audit(fdb, { wie: r.wie, wat: 'leverancier_bijwerken', object_soort: 'leverancier', object_id: id, voor: Object.fromEntries(k.map((x) => [x, l[x]])), na: zet, wanneer });
    return { id };
  });
}

/*
 * wv2480 (David 5-11-2026, grondwet 1 aanvulling): per leverancier "Klaarzetten als concept of direct verzenden?". Alleen de eigenaar, met een
 * verse vingerafdruk (nooit vanaf een vaste plek: BEHEER). De versie gaat bij elke wijziging omhoog (trigger M22): een opdracht die eerder
 * bevestigd is, gaat daarna alleen nog als concept (snapshot ≠ versie). Audit leverancier_verzendwijze.
 */
function verzendwijzeRoute(fdb, r, d, nu, o) {
  eisEigenaar(r);
  const id = vraagId(d, 'id');
  if (!['concept', 'direct'].includes(d.verzendwijze)) weiger(400, 'verzendwijze is concept of direct');
  if (!o.versOk()) weiger(403, 'bevestig met je vingerafdruk', { vers_nodig: true });
  return D.transactie(fdb, function () {
    const l = fdb.db.prepare('SELECT id, naam, verzendwijze, verzendwijze_versie FROM leverancier WHERE id = ?').get(id);
    if (!l || !magLeverancier(r, l)) weiger(404, 'leverancier niet gevonden');
    if (l.verzendwijze === d.verzendwijze) return { id, verzendwijze: l.verzendwijze, versie: l.verzendwijze_versie, gewijzigd: false };
    o.versVerbruik();
    const wanneer = nuIso(nu), versie = l.verzendwijze_versie + 1;
    const u = fdb.db.prepare('UPDATE leverancier SET verzendwijze = ?, verzendwijze_versie = ?, bijgewerkt_op = ? WHERE id = ? AND verzendwijze_versie = ?').run(d.verzendwijze, versie, wanneer, id, l.verzendwijze_versie);
    if (u.changes !== 1) weiger(409, 'de leverancier is intussen gewijzigd; laad opnieuw');
    D.audit(fdb, { wie: r.wie, wat: 'leverancier_verzendwijze', object_soort: 'leverancier', object_id: id, voor: { verzendwijze: l.verzendwijze, versie: l.verzendwijze_versie },
      na: { verzendwijze: d.verzendwijze, versie }, wanneer });
    return { id, verzendwijze: d.verzendwijze, versie, gewijzigd: true, vrijgegeven: D.metaLees(fdb, 'versturen_vrijgegeven') === '1' };
  });
}
// wv2480: wat gebeurt er met deze factuur richting de boekhouding? Voor de app (geen inhoud). null zonder opdracht.
function verzendingVoorbeeld(fdb, f, nu) {
  const op = fdb.db.prepare('SELECT * FROM opdracht WHERE factuur = ? ORDER BY aangemaakt_op DESC, rowid DESC LIMIT 1').get(f.id);
  if (!op) return null;
  const laatste = fdb.db.prepare("SELECT waarde, toelichting FROM besluit WHERE factuur = ? AND stap = 'verzendwijze' ORDER BY id DESC LIMIT 1").get(f.id);
  if (['wacht', 'opgehaald', 'mislukt'].includes(op.status) && ['in_wachtrij', 'wordt_verstuurd'].includes(f.status)) {
    let k = D.directBesluit(fdb, op, { voorbeeld: true });
    if (k.direct && D.directVandaag(fdb, nu) >= D.DIRECT_PER_DAG) k = { direct: false, reden: 'dagplafond van ' + D.DIRECT_PER_DAG + ' directe verzendingen bereikt' };
    if (op.verzend_reservering && laatste) k = { direct: laatste.waarde === 'direct', reden: laatste.toelichting };
    return { wijze: k.direct ? 'direct' : 'concept', om: op.verstuur_na, reden: k.direct ? null : k.reden, keuze: op.verzendwijze_bij_bevestigen || null };
  }
  if (op.status === 'gelukt') return { wijze: op.modus === 'versturen' ? 'direct' : 'concept', klaar: true, reden: op.modus === 'versturen' ? null : laatste ? laatste.toelichting : null,
    keuze: op.verzendwijze_bij_bevestigen || null };
  return { wijze: 'concept', klaar: false, reden: laatste ? laatste.toelichting : null, keuze: op.verzendwijze_bij_bevestigen || null, status: op.status };
}

// ───────────────────────────── ronde (n8n-tik) ─────────────────────────────

// Back-up nodig? De eerste ronde na 02:00 (Nederlandse tijd) op een dag zonder back-up (F4: de tik loopt elk uur; wv855).
function backupNodig(fdb, nu) {
  const uur = Number(new Date(nu).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
  if (!(uur >= 2)) return false;
  const lb = json(D.metaLees(fdb, 'laatste_backup'), null);
  return !lb || lb.dag !== dagAmsterdam(nu);
}
/*
 * POT-afschrift in de verzendwachtrij (bouwplan § 4.4 en § 5; F4): de twee gemaakte bestanden van de afschriftmaker (wv787, MT940 + PDF)
 * als stukken opslaan (nooit als bankbestand inlezen), pot_afschrift → in_wachtrij en een opdracht boekhouder_afschrift naar het
 * afschriftadres van de entiteit van de rekening (de database dwingt adres en entiteit af). Alleen de eigenaar; wie = Davids klik.
 * Sinds wv959 (F5) roept de knop van de POT-App (server.js appPotConcept) dit aan via maak().afschrift; het mailconcept-pad is daar de terugval.
 * invoer = { rekening (id), periode (JJJJ-MM), mt940: { naam, bytes }, pdf: { naam, bytes } }.
 */
function afschriftKlaarzetten(fdb, r, invoer, o) {
  eisEigenaar(r);
  const nu = o.nu, wanneer = nuIso(nu);
  const rek = fdb.db.prepare('SELECT * FROM rekening WHERE id = ?').get(String(invoer.rekening || ''));
  if (!rek) weiger(404, 'rekening niet gevonden');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(invoer.periode || ''))) weiger(400, 'periode als JJJJ-MM');
  for (const [x, soort] of [[invoer.mt940, 'mt940'], [invoer.pdf, 'pdf']]) if (!x || !x.bytes || !x.bytes.length) weiger(400, soort + ' ontbreekt');
  if (Buffer.from(invoer.pdf.bytes).subarray(0, 5).toString('latin1') !== '%PDF-') weiger(400, 'de PDF is geen PDF');
  const stuk = (x, soort) => {
    const st = D.stukSchrijf(fdb, Buffer.isBuffer(x.bytes) ? x.bytes : Buffer.from(x.bytes));
    return { st, naam: kort(x.naam || (soort === 'mt940' ? 'afschrift.940' : 'afschrift.pdf'), 120), soort };
  };
  const e0 = fdb.db.prepare('SELECT afschrift_doel FROM entiteit WHERE sleutel = ?').get(rek.entiteit);
  if (!e0 || !e0.afschrift_doel) weiger(409, 'deze entiteit heeft geen afschriftadres (eerst instellen)');   // vóór het wegschrijven: geen losse stukken
  const delen = [stuk(invoer.mt940, 'mt940'), stuk(invoer.pdf, 'pdf')];
  return D.transactie(fdb, function () {
    const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(rek.entiteit);
    if (!e || !e.afschrift_doel) weiger(409, 'deze entiteit heeft geen afschriftadres (eerst instellen)');
    const ids = delen.map((d) => {
      const b = fdb.db.prepare('SELECT id FROM document WHERE sha256 = ?').get(d.st.sha256);
      if (b) return { id: b.id, sha256: d.st.sha256, naam: d.naam, soort: d.soort };
      const id = D.nieuwId();
      D.voegToe(fdb, 'document', { id, sha256: d.st.sha256, naam: d.naam, mime: d.soort === 'pdf' ? 'application/pdf' : 'application/octet-stream', bytes: d.st.bytes,
        soort: d.soort, te_lezen: 0, geupload_door: r.wie, aangemaakt_op: wanneer });
      return { id, sha256: d.st.sha256, naam: d.naam, soort: d.soort };
    });
    let a = fdb.db.prepare('SELECT * FROM pot_afschrift WHERE rekening = ? AND periode = ?').get(rek.id, invoer.periode);
    // een verstuurd afschrift krijgt nooit een tweede opdracht (de database houdt één levende opdracht per afschrift)
    if (a && ['in_wachtrij', 'verstuurd'].includes(a.status)) weiger(409, 'dit afschrift staat al in de wachtrij of is verstuurd');
    if (!a) { a = { id: D.nieuwId() }; D.voegToe(fdb, 'pot_afschrift', { id: a.id, rekening: rek.id, periode: invoer.periode, mt940_document: ids[0].id, pdf_document: ids[1].id, status: 'in_wachtrij', aangemaakt_op: wanneer, bijgewerkt_op: wanneer }); }
    else fdb.db.prepare("UPDATE pot_afschrift SET mt940_document = ?, pdf_document = ?, status = 'in_wachtrij', bijgewerkt_op = ? WHERE id = ?").run(ids[0].id, ids[1].id, wanneer, a.id);
    // wv4144 (2C76 e): de posten met een vraagteken als toelichting in de mail (meta per afschrift; geen deel van de vingerafdruk, die dekt
    // adres en bijlagen). Alleen printbare tekst, hooguit 1500 tekens; zonder toelichting weg (een oude mag niet bij een nieuw afschrift blijven).
    const tl = typeof invoer.toelichting === 'string' ? invoer.toelichting.replace(/[^\S\n]+/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, 1500) : '';
    if (tl) D.metaZet(fdb, 'afschrift_toelichting:' + a.id, tl); else fdb.db.prepare('DELETE FROM meta WHERE sleutel = ?').run('afschrift_toelichting:' + a.id);
    // wv4144 (2C76 f): Davids knop "Verstuur aan André" = direct_knop op deze ene opdracht, alleen met de schakelaar afschrift_versturen_knop
    // aan (registerrij pot-afschrift-knop, Davids Ja). Uit = weigeren vóór er iets in de wachtrij staat (de pod valt dan niet stil terug).
    if (invoer.verstuur === true && D.metaLees(fdb, 'afschrift_versturen_knop') !== '1') weiger(409, 'Verstuur aan André staat (nog) uit');
    return afschriftOpdracht(fdb, r, a.id, e, ids.map((x) => x.id), invoer.periode, nu, 'afschrift_klaarzetten', { direct_knop: invoer.verstuur === true });
  });
}
// De opdracht boekhouder_afschrift bij een afschrift dat net op in_wachtrij ging (gedeeld door klaarzetten en Opnieuw proberen, wv2992).
function afschriftOpdracht(fdb, r, afschriftId, e, docIds, periode, nu, wat, extra) {
  const wanneer = nuIso(nu);
  const opId = D.nieuwId();
  // naam en mime uit de documentrij (bij een hergebruikt stuk de oude naam), zoals de consistentiecontrole ze opnieuw opbouwt (diffreview wv855 #5)
  const bijlagen = docIds.map((id) => { const d = fdb.db.prepare('SELECT naam, mime, sha256 FROM document WHERE id = ?').get(id); return { naam: d.naam, mime: d.mime, sha256: d.sha256 }; });
  const op = { id: opId, soort: 'boekhouder_afschrift', doeladres: e.afschrift_doel,
    regel: { afschrift_id: afschriftId, entiteit: e.sleutel, periode, doeladres: e.afschrift_doel }, bijlagen };
  const vingerafdruk = K.vingerafdruk(op);
  const verstuurNa = K.verstuurNa(nu, verstuurInstelling(fdb));
  D.voegToe(fdb, 'opdracht', { id: opId, soort: op.soort, afschrift: afschriftId, entiteit: e.sleutel, doeladres: e.afschrift_doel, bijlagen, vingerafdruk,
    verstuur_na: verstuurNa, idempotentiesleutel: 'afschrift:' + afschriftId + ':' + opId, status: 'wacht', poging: 0, aangemaakt_door: r.wie, aangemaakt_op: wanneer, bijgewerkt_op: wanneer,
    direct_knop: extra && extra.direct_knop ? 1 : null });
  D.audit(fdb, { wie: r.wie, wat, object_soort: 'pot_afschrift', object_id: afschriftId, entiteit: e.sleutel, na: { periode, opdracht: opId, direct_knop: extra && extra.direct_knop ? true : undefined }, wanneer });
  return { afschrift: afschriftId, opdracht: { id: opId, verstuur_na: verstuurNa, direct_knop: extra && extra.direct_knop ? true : undefined } };
}
/*
 * wv2992: waarom een afschrift nu geen nieuwe opdracht mag krijgen (null = mag wel): het staat al in de wachtrij of is verstuurd, of er is een
 * levende opdracht (wacht, opgehaald, gelukt, of mislukt met nog een poging; dezelfde regel als de unieke index opdracht_levend_afschrift).
 */
function afschriftBezet(fdb, afschriftId) {
  const a = fdb.db.prepare('SELECT status FROM pot_afschrift WHERE id = ?').get(String(afschriftId || ''));
  if (!a) return 'afschrift niet gevonden';
  const o = fdb.db.prepare('SELECT status FROM opdracht WHERE afschrift = ? AND ' + D.LEVEND + ' ORDER BY aangemaakt_op DESC LIMIT 1').get(afschriftId);
  if (o) return o.status === 'gelukt' ? 'een latere verzending van dit afschrift is al gelukt' : 'er loopt al een verzending van dit afschrift';
  if (a.status === 'verstuurd') return 'dit afschrift is al verstuurd';
  if (a.status !== 'klaar') return 'dit afschrift staat al in de wachtrij';
  return null;
}
// Opnieuw proberen bij een afschriftsignaal: dezelfde (laatst gemaakte) bestanden opnieuw naar het afschriftadres. Binnen de transactie van
// het signaal; afschriftBezet is dan al getoetst.
function afschriftOpnieuw(fdb, r, afschriftId, nu) {
  const a = fdb.db.prepare('SELECT a.*, k.entiteit FROM pot_afschrift a JOIN rekening k ON k.id = a.rekening WHERE a.id = ?').get(afschriftId);
  if (!a) weiger(404, 'afschrift niet gevonden');
  if (!a.mt940_document || !a.pdf_document) weiger(409, 'bij dit afschrift ontbreken de bestanden; maak het opnieuw in de POT-app');
  const e = fdb.db.prepare('SELECT * FROM entiteit WHERE sleutel = ?').get(a.entiteit);
  if (!e || !e.afschrift_doel) weiger(409, 'deze entiteit heeft geen afschriftadres (eerst instellen)');
  const u = fdb.db.prepare("UPDATE pot_afschrift SET status = 'in_wachtrij', bijgewerkt_op = ? WHERE id = ? AND status = 'klaar'").run(nuIso(nu), a.id);
  if (u.changes !== 1) weiger(409, 'het afschrift is intussen gewijzigd');
  return afschriftOpdracht(fdb, r, a.id, e, [a.mt940_document, a.pdf_document], a.periode, nu, 'afschrift_opnieuw');
}
// POST /facturen-ronde: de back-up (VACUUM INTO, 14 dagen); de koerier (facturen-koerier.js) roept dit aan als backupNodig.
// Na een wijziging in de koppelregels (facturen-bank.js) beoordeelt de eerstvolgende back-upronde (de eerste tik na 02:00) de stand één
// keer opnieuw, ná de back-up: zo vervallen voorstellen die onder de oude regels ontstonden, ook zonder nieuwe bankupload (elke upload en
// bankluis-ronde doet hetzelfde al via bankcontroleToepassen). Mislukt het: ok = false (de koerier meldt 'herbeoordeling') en de volgende
// back-upronde probeert het opnieuw; de meta-sleutel wordt pas gezet na een geslaagde transactie (wv1317).
const BANK_REGELS = 'wv2260';   // wv2260: herbeoordeling sluit de open "afschrijving zonder factuur" ook zonder nieuwe bankregels (was wv1317)
function ronde(fdb, o) {
  const nu = o.nu || Date.now();
  const uit = { ok: true };
  try { const b = D.backup(fdb, { nu }); uit.backup = { ok: true, dag: b.dag, bytes: b.bytes, verwijderd: b.verwijderd.length }; }
  catch (e) { uit.ok = false; uit.backup = { ok: false, fout: kort(e && e.code || 'fout', 60) }; }
  if (uit.backup.ok && D.metaLees(fdb, 'bank_regels') !== BANK_REGELS) {
    try {
      uit.herbeoordeling = D.transactie(fdb, function () {
        const c = bankcontroleToepassen(fdb, nu);
        D.metaZet(fdb, 'bank_regels', BANK_REGELS);
        D.audit(fdb, { wie: 'bankcontrole', wat: 'herbeoordeling', object_soort: 'meta', object_id: 'bank_regels', na: Object.assign({ regels: BANK_REGELS }, c), wanneer: nuIso(nu) });
        return Object.assign({ ok: true, regels: BANK_REGELS }, c);
      });
    } catch (e) { uit.ok = false; uit.herbeoordeling = { ok: false, fout: kort(e && (e.code || e.message) || 'fout', 80) }; }
  }
  return uit;
}

// ───────────────────────────── de router ─────────────────────────────

/*
 * maak({ docPerUur, fout }) → { app(fdb, verzoek), ronde, bankluisRonde, verwerkBericht, rolVoor, ROUTES, BEHEER }.
 * verzoek = { methode, pad, d, rol, primair, versOk(), versVerbruik(), uploadNeem(beurt, n) → { naam, bytes, weg() } | null, nu, bankluisPad }.
 * → { status, j, reden }. Elke fout wordt een nette status; een onverwachte fout 500 zonder inhoud (de melding gaat naar `fout`).
 */
function maak(opties) {
  opties = opties || {};
  const docPerUur = Number.isInteger(opties.docPerUur) && opties.docPerUur > 0 ? opties.docPerUur : DOC_PER_UUR;
  const docTeller = [];
  const stijlVoor = typeof opties.huisstijl === 'function' ? opties.huisstijl : null;   // wv2025: briefhoofd van de entiteit (server.js, omzet-huisstijl.js)
  const teller = () => { const n = Date.now(); while (docTeller.length && n - docTeller[0] >= 3600000) docTeller.shift(); if (docTeller.length >= docPerUur) return false; docTeller.push(n); return true; };
  function app(fdb, v) {
    const nu = Number.isFinite(v.nu) ? v.nu : Date.now();
    const r = v.rol;
    try {
      if (!r || !r.soort) weiger(403, 'geen rol');
      if (!fdb) weiger(v.primair === false ? 409 : 503, v.primair === false ? 'Facturen draait alleen op de primaire kant' : 'de facturendatabase is nu niet te openen');
      if (v.pad !== PREFIX && v.pad.indexOf(PREFIX + '/') !== 0) weiger(404, 'onbekend');
      const rest = v.pad.slice(PREFIX.length + 1);
      const d = v.d && typeof v.d === 'object' ? v.d : {};
      if (v.methode === 'GET') {
        if (rest === '') return ok(overzicht(fdb, r, nu, v.nogBetalen));
        let m;
        if ((m = /^lijst\/([a-z]{3,12})$/.exec(rest))) return ok(lijst(fdb, r, m[1], nu));
        if ((m = /^factuur\/([0-9a-f]{16})$/.exec(rest))) return ok(detail(fdb, r, m[1], nu, v.nogBetalen, v.handNaarExact));
        if ((m = /^document\/([0-9a-f]{16})$/.exec(rest))) {
          if (v.primair === false) weiger(409, 'Facturen draait alleen op de primaire kant');   // inzage schrijft een auditrij
          return ok(document(fdb, r, m[1], { nu, teller, docPerUur }), 'document ' + m[1]);
        }
        if ((m = /^kandidaten\/([0-9a-f]{16})$/.exec(rest))) return ok(kandidaten(fdb, r, m[1], nu));
        if (rest === 'betalen') return ok(betalen(fdb, r, nu, v.nogBetalen));
        if (rest === 'bank') return ok(bank(fdb, r, nu));
        if ((m = /^bank\/oranje\/(\d{4})-w(\d{2})$/.exec(rest))) return ok(bankOranje(fdb, r, m[1] + '-W' + m[2], nu));
        if (rest === 'uploads') return ok(uploads(fdb, r, nu));
        if (rest === 'leveranciers') return ok(leveranciers(fdb, r));
        if (rest === 'bonjacht') return ok(bonjacht(fdb, r, nu));   // wv3973
        if (rest === 'instellingen') return ok(instellingen(fdb, r));
        if (rest === 'validatie') return ok(validatie(fdb, r, { soort: 'overzicht' }, nu));
        if (rest === 'regels') return ok(regelsLijst(fdb, r));
        if (rest === 'afzender-voorstellen') return ok(afzenderVoorstellen(fdb, r));
        if (rest === 'maand-specificatie') return ok(maandSpecOverzicht(fdb, r, nu));   // wv2060
        weiger(404, 'onbekend');
      }
      if (v.methode !== 'POST') weiger(404, 'onbekend');
      if (!ROUTES.POST.includes(rest)) weiger(404, 'onbekend');
      // schrijven alleen op de primaire kant (bouwplan § 8: netheid, de borging is dat de VPS geen database heeft)
      if (v.primair !== true) weiger(409, 'Facturen draait alleen op de primaire kant');
      const vo = { versOk: typeof v.versOk === 'function' ? v.versOk : () => false, versVerbruik: typeof v.versVerbruik === 'function' ? v.versVerbruik : () => {}, uploadNeem: v.uploadNeem,
        sepaDoor: v.sepaDoor,   // wv2465: 'auto' | 'concept' | anders niets (server.js FACTUREN_SEPA_DOOR)
        nogBetalen: v.nogBetalen,   // wv3369: 'auto' | anders niets (server.js FACTUREN_NOGBETALEN)
        pdfTekst: typeof v.pdfTekst === 'function' ? v.pdfTekst : undefined,   // wv2958: ICS-overzicht als PDF herkennen (server.js facturenPdfTekst)
        ocrTekst: typeof v.ocrTekst === 'string' ? v.ocrTekst : undefined,   // wv3701: lokale OCR van server.js (knop Opnieuw lezen), nooit uit het verzoek
        modelKandidaat: v.modelKandidaat && typeof v.modelKandidaat === 'object' ? v.modelKandidaat : undefined };   // wv3738: kandidaat van de PDF-lezer (server.js), nooit uit het verzoek
      switch (rest) {
        case 'bevestig': return ok(bevestig(fdb, r, d, nu, { nogBetalen: vo.nogBetalen, versOk: vo.versOk, versVerbruik: vo.versVerbruik }), 'bevestig ' + kort(d.id, 16) + (d.verstuur === true ? ' verstuur' : ''));
        case 'bevestig-groep': { const j = bevestigGroep(fdb, r, d, nu, vo); return ok(j, 'bevestig-groep ' + j.bevestigd.length + '/' + (j.bevestigd.length + j.geweigerd.length)); }   // wv2661
        case 'koppel-zeker': { const j = koppelZeker(fdb, r, d, nu, vo); return ok(j, 'koppel-zeker ' + j.gekoppeld.length + '/' + (j.gekoppeld.length + j.geweigerd.length)); }   // wv2661
        case 'terugdraaien': return ok(terugdraaien(fdb, r, d, nu), 'terugdraaien ' + kort(d.id, 16));
        case 'naar-cynthia': { const j = naarCynthia(fdb, r, d, nu, vo); return ok(j, 'naar-cynthia ' + kort(d.id, 16) + (j.opnieuw ? ' opnieuw' : '')); }   // wv3372
        case 'kaart-toch-betalen': return ok(kaartTochBetalen(fdb, r, d, nu), 'kaart-toch-betalen ' + kort(d.id, 16));   // wv3911 (C08)
        case 'zoek': { const j = zoekFacturen(fdb, r, d); return ok(j, 'zoek ' + j.aantal); }   // wv3915 (2C95 e): alleen lezen, de zoektekst niet in de log
        case 'ontkoppel': { const j = ontkoppel(fdb, r, d, nu, vo); return ok(j, 'ontkoppel ' + kort(d.factuur, 16) + ' ' + j.betaalspoor_voor + '>' + j.betaalspoor); }   // wv3452
        case 'nagebeld': return ok(nagebeld(fdb, r, d, nu, vo), 'nagebeld ' + kort(d.id, 16));
        case 'geen-factuur': return ok(gebeurtenisRoute(fdb, r, d, 'geen_factuur', nu));
        case 'toch-factuur': return ok(gebeurtenisRoute(fdb, r, d, 'toch_factuur', nu));
        case 'opnieuw': return ok(gebeurtenisRoute(fdb, r, d, 'opnieuw_proberen', nu));
        case 'terug-naar-beoordelen': return ok(gebeurtenisRoute(fdb, r, d, 'terug_naar_beoordelen', nu));
        case 'wijzig': return ok(wijzig(fdb, r, d, nu));
        case 'herlees': { const j = herlees(fdb, r, d, nu, vo); return ok(j, 'herlees ' + kort(d.id, 16) + ' ' + j.velden.length + ' velden'); }   // wv3701
        case 'ingevoerd': return ok(ingevoerd(fdb, r, d, nu, false));
        case 'ingevoerd-ongedaan': return ok(ingevoerd(fdb, r, d, nu, true));
        case 'betaaldatum': return ok(betaaldatum(fdb, r, d, nu));
        case 'sepa-batch': { const j = sepaBatch(fdb, r, d, nu, vo); return ok(j, 'sepa-batch ' + (j.voorbeeld ? 'voorbeeld ' : '') + (j.aantal != null ? j.aantal : j.overzicht ? j.overzicht.aantal : '')); }
        case 'sepa-bestand': return ok(sepaBestand(fdb, r, d, nu, vo), 'sepa-bestand opnieuw');
        case 'sepa-specificatie': return ok(sepaSpecificatie(fdb, r, d, nu, stijlVoor), 'sepa-specificatie');
        case 'maand-specificatie': return ok(maandSpecificatie(fdb, r, d, nu, stijlVoor), 'maand-specificatie ' + kort(d.maand, 7));   // wv2060
        case 'bonjacht-concept': eisEigenaar(r); weiger(503, 'het concept aan de boekhouder zet de pod klaar; probeer het zo opnieuw');   // wv4027: server.js vangt deze route vooraf af
        case 'signaal': return ok(signaalRoute(fdb, r, d, nu, vo), 'signaal ' + kort(d.knop, 30));
        case 'voorstel': return ok(voorstelRoute(fdb, r, d, nu));
        case 'feit': return ok(feitRoute(fdb, r, d, nu, vo), 'feit ' + kort(d.keuze, 10));
        case 'koppel': return ok(D.transactie(fdb, () => koppelIntern(fdb, r, String(d.transactie || ''), d.factuur, d.volledig !== false, nu)));
        case 'bank-keuze': return ok(bankKeuze(fdb, r, d, nu), 'bank-keuze ' + kort(d.keuze, 12));
        case 'upload': return ok(upload(fdb, r, d, nu, vo), 'upload');
        case 'leverancier': return ok(leverancierRoute(fdb, r, d, nu));
        case 'leverancier/verzendwijze': return ok(verzendwijzeRoute(fdb, r, d, nu, vo), 'verzendwijze ' + kort(d.verzendwijze, 10));
        case 'regel': return ok(regelRoute(fdb, r, d, nu), 'regel ' + kort(d.soort, 6));
        case 'regel-weg': return ok(regelWeg(fdb, r, d, nu), 'regel weg');
        case 'afzender-voorstel': return ok(afzenderVoorstel(fdb, r, d, nu), 'afzender-voorstel ' + kort(d.keuze, 10));
        case 'bankluis': eisEigenaar(r); return ok(bankluisRonde(fdb, { nu, pad: v.bankluisPad }), 'bankluis');
        case 'validatie': return ok(validatie(fdb, r, d, nu), 'validatie ' + kort(d.soort, 20));
        case 'instellingen/adres': return ok(adres(fdb, r, d, nu, vo), 'adres ' + kort(d.entiteit, 20));
        case 'instellingen/modus': return ok(modus(fdb, r, d, nu, vo), 'modus ' + kort(d.modus, 10));
        case 'instellingen/verzendmoment': return ok(verzendmoment(fdb, r, d, nu));
        case 'instellingen/rekening': return ok(rekening(fdb, r, d, nu));
        case 'instellingen/uitzondering': return ok(uitzondering(fdb, r, d, nu));
      }
      weiger(404, 'onbekend');
    } catch (e) { return alsFout(e, opties.fout); }
  }
  // wv959: het POT-afschrift in de wachtrij (afschriftKlaarzetten) met dezelfde foutvertaling als de routes; + de verzendmodus voor de melding
  const afschrift = (fdb, r, invoer, o) => {
    try { return ok(Object.assign(afschriftKlaarzetten(fdb, r, invoer, o || {}), { verzendmodus: D.metaLees(fdb, 'verzendmodus') }), 'afschrift ' + kort(invoer && invoer.periode, 7)); }
    catch (e) { return alsFout(e, opties.fout); }
  };
  // wv2025: het concept met de specificatie (server.js doet het mailluik); alleen op de primaire kant, met dezelfde foutvertaling als de routes
  const specificatie = {
    concept: (fdb, r, id, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(specificatieConcept(fdb, r, id, Object.assign({ stijlVoor }, o)), 'specificatie concept'); }
      catch (e) { return alsFout(e, opties.fout); }
    },
    uitkomst: (fdb, r, id, u, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(specificatieUitkomst(fdb, r, id, u || {}, o.nu), 'specificatie ' + (u && u.ok ? 'klaar' : 'mislukt')); }
      catch (e) { return alsFout(e, opties.fout); }
    },
  };
  // wv4027 (besluit 2C57): het concept aan de boekhouder bij een bonjachtlijst (server.js doet lees-luik en mailluik)
  const bonjachtConceptR = {
    voor: (fdb, r, lijst, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(bonjachtConceptVoor(fdb, r, lijst), 'bonjacht-concept voor'); }
      catch (e) { return alsFout(e, opties.fout); }
    },
    concept: (fdb, r, lijst, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(bonjachtConcept(fdb, r, lijst, o), 'bonjacht-concept'); }
      catch (e) { return alsFout(e, opties.fout); }
    },
    uitkomst: (fdb, r, lijst, u, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(bonjachtConceptUitkomst(fdb, r, lijst, u || {}, o.nu), 'bonjacht-concept ' + (u && u.ok ? 'klaar' : 'mislukt')); }
      catch (e) { return alsFout(e, opties.fout); }
    },
  };
  // wv2060: de maandspecificatie PayPal en creditcard (server.js doet het mailluik, de maandronde en de Voor jou-kaart)
  const maandspec = {
    concept: (fdb, r, maand, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(maandSpecConcept(fdb, r, maand, Object.assign({ stijlVoor }, o)), 'maandspec concept ' + kort(maand, 7)); }
      catch (e) { return alsFout(e, opties.fout); }
    },
    uitkomst: (fdb, r, maand, u, o) => {
      try { if (!fdb || (o && o.primair) !== true) weiger(409, 'Facturen draait alleen op de primaire kant'); return ok(maandSpecUitkomst(fdb, r, maand, u || {}, o.nu), 'maandspec ' + (u && u.ok ? 'klaar' : 'mislukt')); }
      catch (e) { return alsFout(e, opties.fout); }
    },
    plan: (fdb, nu, vanaf) => { try { return fdb ? maandSpecPlan(fdb, nu, vanaf) : null; } catch (e) { if (typeof opties.fout === 'function') opties.fout('facturen-maandspec', e); return null; } },
    naam: (m) => (MS ? MS.maandNaam(m) : String(m)),
    kaart: (x) => MS.kaartIcs(x),
    aan: !!MS,
  };
  // wv2465: SEPA-batch van Tolgaarde zelf naar nogbetalen@ (server.js doet de verzender, het mailluik en de berichten)
  const sepaDoor = {
    open: (fdb) => sepaDoorOpen(fdb),
    hangend: (fdb, nu) => sepaDoorHangend(fdb, nu),
    voorbereid: (fdb, id, o) => sepaDoorVoorbereid(fdb, id, Object.assign({ stijlVoor }, o)),
    uitkomst: (fdb, id, van, naar, velden, nu) => sepaDoorUitkomst(fdb, id, van, naar, velden, nu),
    stand: (fdb, id) => sepaDoorStand(fdb, id),
    aanOk: sepaDoorAanOk,
    AAN: SEPA_DOOR.aan, ENTITEIT: SEPA_DOOR.entiteit, MAX_UUR: SEPA_DOOR_MAX_UUR,
  };
  // wv3369: betaalverzoek naar Cynthia (nogbetalen@); server.js doet de verzender en de berichten
  const nogBetalen = {
    open: (fdb, nu) => nbOpen(fdb, nu),
    hangend: (fdb, nu) => nbHangend(fdb, nu),
    voorbereid: (fdb, id, o) => nbVoorbereid(fdb, id, o),
    uitkomst: (fdb, id, van, naar, velden, nu) => nbUitkomst(fdb, id, van, naar, velden, nu),
    info: (fdb, nu) => nbInfo(fdb, nu),
    aanOk: nbAanOk,
    AAN: NOGBETALEN.aan, PER_DAG: NOGBETALEN.per_dag, MAX_UUR: NOGBETALEN.max_uur,
    // wv3455: herinnering (fase 3)
    herinnering: {
      venster: (nu) => nhVenster(nu),
      claim: (fdb, nu, o) => nhClaim(fdb, nu, o),
      uitkomst: (fdb, id, van, naar, velden, nu) => nhUitkomst(fdb, id, van, naar, velden, nu),
      hangend: (fdb, nu) => nhHangend(fdb, nu),
      naWeek: (fdb, nu) => nhNaWeek(fdb, nu),
      standen: (fdb, nu) => nhStanden(fdb, nu).map((x) => ({ factuur: x.factuur, entiteit: x.entiteit, verzoek_dag: x.verzoek_dag, termijn: x.termijn, stand: x.stand, dekking: x.dekking, open: x.open })),
      info: (fdb, nu) => nhInfo(fdb, nu),
      PER_DAG: NB_HERINNER.per_dag,
    },
  };
  // wv3701: server.js vraagt eerst de bytes van een scan (zelfde poort als de route), leest ze lokaal (OCR) en roept dan POST herlees aan
  const herleesBytes = (fdb, r, d) => { try { if (!fdb) weiger(503, 'de facturendatabase is nu niet te openen'); return herleesStuk(fdb, r, d); } catch (e) { return alsFout(e, opties.fout); } };
  return { app, ronde, bankluisRonde, verwerkBericht, rolVoor, afschrift, specificatie, herleesBytes, maandspec, bonjachtConcept: bonjachtConceptR, sepaDoor, nogBetalen, betaalMeldingen, betaalMeldingGemeld, betaalMeldingTerug, betaalMeldingJob, betaalMeldingKlaar, ROUTES, BEHEER, lees: (fdb, d, o) => lees(fdb, d, Object.assign({ fout: opties.fout }, o || {})) };
}
function ok(j, reden) { return { status: 200, j: Object.assign({ ok: true }, j), reden: reden || null }; }
// Fouten naar een status. Triggers van facturen-db.js geven vaste teksten ("opdracht_prive: …"): die mogen door. Een CHECK of UNIQUE noemt
// alleen de regel, nooit een waarde. Iets anders: 500 zonder melding naar buiten.
function alsFout(e, log) {
  if (e instanceof RouteFout) return { status: e.status, j: Object.assign({ ok: false, fout: e.fout }, e.extra || {}), reden: kort(e.fout, 80) };
  if (e instanceof K.KernFout) return { status: 409, j: { ok: false, fout: kort(e.message, 200), code: e.code }, reden: 'kern ' + e.code };
  if (e instanceof D.DbFout) return { status: 409, j: { ok: false, fout: kort(e.uitleg, 200), code: e.code }, reden: 'db ' + e.code };
  const m = String(e && e.message || '');
  const t = /^([a-z_]{3,40}): ([^\n]{1,200})$/.exec(m);
  if (t) return { status: 409, j: { ok: false, fout: m.slice(0, 240), code: t[1] }, reden: 'trigger ' + t[1] };
  if (/CHECK constraint failed/.test(m)) return { status: 400, j: { ok: false, fout: 'ongeldige waarde (de database weigert hem)' }, reden: 'check' };
  if (/UNIQUE constraint failed/.test(m)) return { status: 409, j: { ok: false, fout: 'bestaat al' }, reden: 'uniek' };
  if (/FOREIGN KEY constraint failed/.test(m)) return { status: 400, j: { ok: false, fout: 'verwijzing naar iets dat niet bestaat' }, reden: 'fk' };
  if (/database is locked|SQLITE_BUSY/i.test(m)) return { status: 503, j: { ok: false, fout: 'de database is even bezet; probeer het zo opnieuw' }, reden: 'bezet' };
  if (typeof log === 'function') { try { log('facturen', e); } catch (e2) {} }
  return { status: 500, j: { ok: false, fout: 'fout op de pod' }, reden: 'uitzondering' };
}

/*
 * wv2036 (statuslabels, Davids Ja 30-10-2026 16:30): de factuurstap per Gmail-bericht uit het verzamelpostvak (Davids privé-Gmail), voor
 * MailMan, die het label doorschuift FACTUUR → FACTUUR/In_SEPA → FACTUUR/Is_betaald. Per bericht telt de laagste stap van zijn facturen;
 * geen_factuur, dubbel en creditnota's tellen niet mee (review wv2036 ZOU 6: een creditnota is 'niets te betalen' en zou de mail anders
 * tegenhouden). Een factuur telt pas als hij bevestigd is (status in_wachtrij, wordt_verstuurd, concept_klaar, verstuurd of prive_archief,
 * zoals MailMans archiefregel; review MOET 1: anders kan de stap FACTUUR weghalen vóór het archiveren). Dan: betaald_gezien (bankmatch, ook een
 * gezien incasso) = is_betaald; ingevoerd (SEPA-batch of 'ingevoerd in bank') of betaald_vooraf (bevestigd als al betaald) = in_sepa; al het
 * andere (te betalen, incasso verwacht) = nog geen stap. Alleen berichten met een stap. UNION ALL over factuur.bericht en document.bericht
 * (review ZOU 4: geen gecorreleerde subquery per factuur). Alleen lezen. wv1919: een bericht dat de koerier uit OVIS Intake las (bron
 * intake:gmail:david, message_id = de Gmail-id) telt net zo. → [{ gmail_id, stap }]
 */
const STAP_STATUS = "('in_wachtrij','wordt_verstuurd','concept_klaar','verstuurd','prive_archief','concept_verwijderd')";   // wv3074: ook concept_verwijderd (bevestigd)
function mailStappen(fdb, max) {
  const RANG = `CASE WHEN f.status NOT IN ${STAP_STATUS} THEN 0 WHEN f.betaalspoor = 'betaald_gezien' THEN 2 WHEN f.betaalspoor IN ('ingevoerd','betaald_vooraf') THEN 1 ELSE 0 END`;
  const ECHT = "f.status NOT IN ('geen_factuur','dubbel') AND f.soort = 'factuur' AND COALESCE(f.incl, 0) >= 0";
  return fdb.db.prepare(`SELECT b.message_id AS gmail_id, min(x.rang) AS rang FROM (
      SELECT f.bericht AS ber, ${RANG} AS rang FROM factuur f WHERE f.bericht IS NOT NULL AND ${ECHT}
      UNION ALL
      SELECT d.bericht AS ber, ${RANG} AS rang FROM factuur f JOIN document d ON d.id = f.document WHERE d.bericht IS NOT NULL AND ${ECHT}
    ) x JOIN bericht b ON b.id = x.ber JOIN bron r ON r.id = b.bron
    WHERE (r.soort = 'verzamelpostvak' OR (r.soort = 'intake' AND r.naam = 'intake:gmail:david')) GROUP BY b.id HAVING min(x.rang) >= 1 ORDER BY b.ontvangen_op DESC LIMIT ?`).all(max || 2000)
    .filter((x) => /^[0-9a-f]{12,24}$/.test(String(x.gmail_id)))
    .map((x) => ({ gmail_id: String(x.gmail_id), stap: Number(x.rang) >= 2 ? 'is_betaald' : 'in_sepa' }));
}

module.exports = { naadVenster, eerdereBetalingen, ibanHistorie, betaalHistorie, ibanHerbereken, betaalMeldingen, betaalMeldingGemeld, betaalMeldingTerug, betaalMeldingJob, betaalMeldingKlaar, bankDekking, mailStappen, maak, rolVoor, verwerkBericht, bankluisRonde, bankcontroleToepassen, verwerkBankbestand, archiefInvoeren, validatie, lees, startdatumVan, ronde, backupNodig, afschriftKlaarzetten, bijlagenVan, exactBezwaar, ROUTES, BEHEER, PREFIX, STAPPEN, RouteFout, soortVan, isoWeek, ZONDER_FACTUUR };
