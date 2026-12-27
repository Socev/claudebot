'use strict';
/*
 * gmail-ronde.js — de Doktersmaten-ronde en de feiten in het Socev-paneel in Gmail (wv4942; David 21-12-2026 22:20: "Kijk waar we
 * productiviteitswinst kunnen halen, ook voor de Doktersmaten mail box"). Ontwerp + Codex-review: mk-scripts/wv4942/ontwerp.md en vault
 * "01_Ontwikkeling/Socev in Gmail - extensie - ontwerp (18-12-2026)" § Herziening 21-12-2026.
 *
 * WAAROM. David stuurt ± 48 facturen per maand één voor één uit het gedeelde Gmail-postvak Doktersmaten door naar twee vaste Exact-adressen
 * (gemeten: 190 in 120 dagen, op 53 dagen; 21-12: 14 mails in 12 minuten). Hier staat wat nog niet doorgestuurd is op één lijst, met voorstel.
 *
 * BRON. Het MailMan-logboek van Doktersmaten (elk kwartier; ook verzonden mail), nooit extra Gmail-zoekvragen. De stukken zelf: per mail één keer
 * via het lees-luik, hooguit LEES_PER_TIK mails per tik, lokaal gelezen (pdftotext/OCR). Bewaard in ronde.sqlite (0600): id's, afzender,
 * onderwerp, bestandsnaam, sha256, factuurnummer, bedrag; geen mailtekst en geen stuktekst.
 *
 * VOORSTEL (nooit gokken): afzender van buiten = inkoop (89 van 90 in de meting); eigen praktijkadres = wat pdf en onderwerp zeggen, en zeggen
 * die niets of iets verschillends dan 'kies zelf' (doel null). Waarschuwingen zetten het vinkje uit; David mag het altijd aanzetten.
 *
 * VERSTUREN. Gebouwd, UIT tot Davids Ja met vingerafdruk: alleen als registerrij REGISTER_RIJ op 'aan' staat (io.register, live) én ronde.json een
 * workflow noemt. De extensie geeft alleen id's en doel; de adressen staan hier en hard in de n8n-workflow. Per mail één rij (UNIQUE), bedenktijd
 * BEDENK_MS met Terugdraaien, plafond per dag, claim vóór de aanroep, en een onduidelijk antwoord = 'onzeker' en nooit vanzelf opnieuw.
 * HANDELINGEN (wv4947; David 22-12-2026 06:35, zijn vaste factuurafwerking): nog_betalen = FACTUREN eraf, Maatschap + NOG BETALEN erop, blijft in de inbox;
 * betaald = Maatschap + BETAALD & VERWERKT erop en uit de inbox. De labels gaan er meteen op, het versturen na de bedenktijd en alleen als de labels staan.
 * Tabel handeling bewaart eerst hoe het was (voor) en pas dan gaat de wijziging naar Gmail, dus terugzetten kan altijd; terugdraaien, mislukt, onzeker of
 * verlopen zet alles terug en de mail in de inbox. Alleen met 'labels' in het veld ruim van de registerrij. Hier gaan alleen sleutels rond; de labelnamen en
 * hun id's kent alleen de n8n-workflow. Er wordt nooit een label gemaakt en nooit iets verwijderd. Ontwerp + review: mk-scripts/wv4947.
 *
 * WAT ER ECHT WEGGING (wv4944). Van elke doorsturing naar inkoop (hooguit DOOR_MS oud) leest de tik één keer de eigen pdf's (door.stukken): de mail waar hij bij
 * hoort zegt dat niet zeker (21-12: de leverancier stuurde alleen Word, David hing zelf een pdf aan). handNaarExact() beantwoordt daarmee voor Facturen: ging deze
 * factuur al uit Doktersmaten naar Exact? Alleen bij hetzelfde bestand (sha256) of hetzelfde nummer én bedrag; alleen tonen, het verandert niets.
 *
 * PUUR: nummersIn, nummerInOnderwerp, stukKenmerken, doelVoor, koppelDoor, verwijstNaarBijlage, bedragenInTekst, betaaldUit.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kern = require('./facturen-kern.js');
const HER = fs.existsSync(path.join(__dirname, 'gmail-herinnering.js')) ? require('./gmail-herinnering.js') : null;

const POSTVAK = 'gmail:groenhouten', ACCOUNT = 'doktersmaten', REGISTER_RIJ = 'doktersmaten-ronde';
const DOEL = { inkoop: '61j3j624@inkoop.exactonline.nl', verkoop: '61j3j624@verkoop.exactonline.nl' };
const EIGEN = ['hapleusden.nl', 'hpgroenhouten.nl'];
const DAVID = ['d.schaap@gmail.com', 'dokterschaap@gmail.com'];
const ONZE = ['doktersmaten@hapleusden.nl', 'doktersmaten@hpgroenhouten.nl', 'noreply@hapleusden.nl'];
const ID_RE = /^[0-9a-f]{12,24}$/, HEX64 = /^[0-9a-f]{64}$/;
const DAG = 86400000;
const OOGST_MS = 13 * DAG, BEWAAR_MS = 400 * DAG, OUDER_MS = 14 * DAG, DOOR_MS = 14 * DAG, LIJST_MS = 60 * DAG, DISPUUT_MS = 120 * DAG;
const LEES_PER_TIK = 2, LEES_POGINGEN = 8, LEES_WACHT_MS = 60 * 60000, STUK_MAX = 8, STUK_BYTES = 8 * 1024 * 1024;
const BEDENK_MS = 10 * 60000, DAG_MAX = 40, KLIK_MAX = 20, BEZIG_KWIJT_MS = 10 * 60000, STUUR_TOTAAL = 20 * 1024 * 1024;
const LABEL_POGINGEN = 5, LABEL_WACHT_MS = 60000, LABEL_LAAT_MS = 15 * 60000, LABEL_TERUG_MS = 3 * DAG, LABEL_VERS_MS = 60000, LETOP_MS = 7 * DAG, HANDEL_DAG_MAX = 100;
const SLEUTELS = ['maatschap', 'facturen', 'nog_betalen', 'betaald', 'inbox'];
const HANDELING = { nog_betalen: { erbij: ['maatschap', 'nog_betalen'], eraf: ['facturen', 'betaald'] }, betaald: { erbij: ['maatschap', 'betaald'], eraf: ['facturen', 'nog_betalen', 'inbox'] } };
const FACTUREN_STATUS = { in_wachtrij: 'staat klaar om te versturen in Facturen', wordt_verstuurd: 'gaat nu via Facturen', concept_klaar: 'staat als concept klaar in Facturen', verstuurd: 'is al via Facturen verstuurd' };

function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function kort(s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function sha(x) { return crypto.createHash('sha256').update(x).digest('hex'); }
function domein(a) { const i = String(a || '').lastIndexOf('@'); return i > 0 ? String(a).slice(i + 1).toLowerCase() : ''; }
function isEigen(a) { return EIGEN.includes(domein(a)) || DAVID.includes(String(a || '').toLowerCase()); }
function isZorgmail(a) { return /(^|\.)zorgmail\.nl$/.test(domein(a)); }
function dagKort(iso) { try { return new Date(iso).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'long' }); } catch (e) { return String(iso || '').slice(0, 10); } }
function kaalOnderwerp(o) { return String(o || '').replace(/^(\s*(re|fw|fwd|antw|aw|doorgestuurd)\s*:\s*)+/i, '').trim(); }

// ── puur: lezen ──
// Een factuurnummer telt als bewijs vanaf 5 tekens met minstens 4 cijfers, en niet als het een datum of jaartal is.
function bewijsNummer(x) {
  const n = kern.normNummer(x);
  if (!n || n.length < 5 || n.length > 30 || (n.match(/\d/g) || []).length < 4) return null;
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])$/.test(n) || /^([0-2]\d|3[01])(0[1-9]|1[0-2])(19|20)\d{2}$/.test(n)) return null;
  return n;
}
const NR_WOORD = /(?:factuur(?:\s*(?:nummer|nr\.?))?|invoice(?:\s*(?:number|no\.?|nr\.?))?|nota(?:\s*(?:nummer|nr\.?))?|order|voldaan)\s*[:#]?\s*([A-Z]{0,5}[-]?\d[A-Z0-9.\-\/]{3,29})/gi;
function nummerInOnderwerp(o) {
  const uit = [];
  for (const m of kaalOnderwerp(o).matchAll(NR_WOORD)) { const n = bewijsNummer(m[1].replace(/[.\-\/]+$/, '')); if (n && !uit.includes(n)) uit.push(n); }
  const vrij = /\b([A-Z]{2,4}\d?-\d{6,})\b/i.exec(String(o || ''));
  if (vrij) { const n = bewijsNummer(vrij[1]); if (n && !uit.includes(n)) uit.push(n); }
  return uit;
}
const FACTUUR_WOORD = /\b(factuur|facturen|factuurnummer|factuurnr|nota|prolongatienota|invoice|creditnota|declaratie)\b/i;
const GEEN_FACTUUR = /\b(pakbon|offerte|orderbevestiging|bevestiging van (uw|je) bestelling|consultverslag|spreekuur|verrekeningspecificatie|schadenota)\b/i;
/*
 * Kenmerken van één gelezen stuk. eigen = { kvks, ibans, btws } (Sets, van de maatschap). kant: 'eigen' = de praktijk gaf hem uit (eigen KvK of
 * rekening, of de vaste vorm VACSHING-<n>, en geen spoor van een ander), 'vreemd' = een KvK, btw-nummer of geldige rekening van een ander.
 * Staat het factuurnummer uit het onderwerp in het stuk (Mediq zet zijn nummer in een tabel die de lezer niet ziet), dan is dat het nummer.
 */
function stukKenmerken(tekst, eigen, onderwerp) {
  const t = String(tekst || '');
  if (t.replace(/\s/g, '').length < 40) return { factuur: false, nummer: null, incl: null, kant: null, leeg: true };
  let v; try { v = kern.leesPdfTekst(t); } catch (e) { v = { nummer: null, incl: null, ibans: [], kvks: [], btwnrs: [] }; }
  const e = eigen || { kvks: new Set(), ibans: new Set(), btws: new Set() };
  const vac = /VACSH[I1L|]NG\s?-\s?(\d{1,8})/i.exec(t);
  const iban = (v.ibans || []).filter(function (i) { return i.geldig && !i.klant; }).map(function (i) { return i.iban; });
  const vreemd = iban.some(function (i) { return !e.ibans.has(i); }) || (v.kvks || []).some(function (k) { return !e.kvks.has(k); }) || (v.btwnrs || []).some(function (b) { return !e.btws.has(b); });
  const zelf = !!vac || iban.some(function (i) { return e.ibans.has(i); }) || (v.kvks || []).some(function (k) { return e.kvks.has(k); });
  const plat = kern.normNummer(t) || '', uitOnderwerp = nummerInOnderwerp(onderwerp).find(function (n) { return n.length >= 6 && plat.indexOf(n) >= 0; }) || null;
  const nummer = vac ? 'VACSHING-' + vac[1] : uitOnderwerp || v.nummer || null;
  const incl = Number.isSafeInteger(v.incl) ? v.incl : null;
  const factuur = !!vac || (FACTUUR_WOORD.test(t) && (nummer != null || incl != null || (zelf && !vreemd && bedragenInTekst(t).length > 0)) && !(GEEN_FACTUUR.test(kaalOnderwerp(onderwerp) + ' ' + t.slice(0, 1500)) && nummer == null));
  const uit = { factuur, nummer: nummer ? String(nummer).slice(0, 40) : null, incl, kant: vreemd ? 'vreemd' : zelf ? 'eigen' : null, leeg: false };
  // een bon of nota zonder factuurvorm: de bedragen op de totaalregels (voor "Betaald op", dat daarnaast altijd een naam eist)
  if (incl == null) { const b = bedragenInTekst(t.split('\n').filter(function (x) { return /totaal|te betalen|betaald|\bpin\b|bankpas|maestro|bedrag/i.test(x); }).join('\n')).slice(0, 8); if (b.length) uit.bedragen = b; }
  return uit;
}
const VERKOOP_ONDERWERP = /gordelroos|shingrix|passant|\bgv\b|ad\s?-?hoc|pneumokok|keuring|eigen (kosten|verzoek)|vaccin|griepcampagne/i;
const INKOOP_ONDERWERP = /^(?!.*specificatie)(?=.*\b(factuur|invoice|abonnement|bestelling)\b).*(\bvan\b.*\b(b\.?v\.?|n\.?v\.?|eemland)\b|reeds voldaan|abonnement|invoice|\d{5,})/i;   // 'Specificatie factuur RB2-…' is van de praktijk zelf: het stuk beslist
const BON_ONDERWERP = /pinbetaling|\bbon(nen|netje|netjes)?\b|kassabon/i;
/*
 * Waar hoort dit stuk? m = { afzender, onderwerp, stukken: [{ factuur, kant }] } → { doel: 'inkoop'|'verkoop'|null, waarom, handwerk }.
 * null = kies zelf. Van buiten = inkoop, behalve als elk factuurstuk van de eigen praktijk is. Eigen adres: het stuk en het onderwerp stemmen af.
 */
function doelVoor(m) {
  const st = (m.stukken || []).filter(function (s) { return s && s.factuur; });
  const kanten = new Set(st.map(function (s) { return s.kant; }).filter(Boolean));
  if (isZorgmail(m.afzender)) return { doel: 'verkoop', waarom: 'komt via ZorgMail', handwerk: true };
  if (!isEigen(m.afzender)) {
    if (kanten.size === 1 && kanten.has('eigen')) return { doel: null, waarom: 'van buiten, maar het stuk is van de praktijk zelf' };
    return { doel: 'inkoop', waarom: 'factuur van een ander' };
  }
  const o = kaalOnderwerp(m.onderwerp), stem = new Set();
  if (kanten.has('eigen')) stem.add('verkoop');
  if (kanten.has('vreemd')) stem.add('inkoop');
  if (VERKOOP_ONDERWERP.test(o)) stem.add('verkoop');
  else if (INKOOP_ONDERWERP.test(o)) stem.add('inkoop');
  if (BON_ONDERWERP.test(o)) return { doel: null, waarom: 'een bon, geen factuur' };
  if (stem.size === 1) { const d = Array.from(stem)[0]; return { doel: d, waarom: d === 'verkoop' ? 'nota van de praktijk zelf' : 'factuur van een ander, doorgestuurd door de praktijk' }; }
  return { doel: null, waarom: stem.size ? 'het stuk en het onderwerp zeggen iets anders' : 'niet te zien of dit inkoop of verkoop is' };
}
/*
 * Welke mail is al doorgestuurd? stukken en door = lijsten van één draad ({ gmail_id, ontvangen } en { gmail_id, tijd, voor }). Een doorsturing met
 * 'voor' (uit de ronde) hoort bij precies die mail; een andere bij de nieuwste mail die er toen was. → Map gmail_id → [doorsturingen].
 */
function koppelDoor(stukken, door) {
  const uit = new Map(), st = stukken.slice().sort(function (a, b) { return Date.parse(a.ontvangen) - Date.parse(b.ontvangen); });
  for (const d of door) {
    let bij = null;
    if (d.voor) bij = d.voor;
    else for (const s of st) if (Date.parse(s.ontvangen) <= Date.parse(d.tijd)) bij = s.gmail_id;
    if (bij) { if (!uit.has(bij)) uit.set(bij, []); uit.get(bij).push(d); }
  }
  return uit;
}
// Het deel boven de geciteerde of doorgestuurde tekst (wat de afzender zelf schreef).
function eigenDeel(t) {
  const r = String(t || '').split('\n'), uit = [];
  for (const x of r) {
    if (/^\s*>/.test(x) || /^-{3,}\s*(forwarded|doorgestuurd|original|oorspronkelijk)/i.test(x) || /^\s*\*?(van|from|verzonden|sent)\s*:\*?\s*\S/i.test(x) || /^\s*(op|on)\b.{5,120}\b(schreef|wrote)\b/i.test(x)) break;
    uit.push(x);
  }
  return uit.join('\n').trim();
}
const BIJLAGE_WOORD = /\b(zie\s+(de\s+)?bijlagen?|bijlagen?|bijgevoegde?|bijgaande?|toegevoegd als|attached|attachment|enclosed)\b/i;
const GEEN_BIJLAGE = /\b(geen|zonder|no|without)\s+(\w+\s+)?(bijlagen?|attachments?)\b|bijlage\s+(ontbreekt|ontbrak|vergeten)|andere mail/i;
const STUK_WOORD = /\b(factuur|nota|rapport|specificatie|offerte|contract|overeenkomst|bon|declaratie|formulier|verslag)\b/i;
// Verwijst deze mail (zonder bijlagen) naar een document dat er niet bij zit?
function verwijstNaarBijlage(onderwerp, tekst) {
  const e = eigenDeel(tekst);
  if (GEEN_BIJLAGE.test(e)) return false;
  if (BIJLAGE_WOORD.test(e)) return true;
  const fw = /^\s*(\[[^\]]*\]\s*)*(fw|fwd|doorst|doorgestuurd)\s*:/i.test(String(onderwerp || ''));
  return fw && STUK_WOORD.test(kaalOnderwerp(onderwerp)) && e.replace(/\s/g, '').length < 60 && BIJLAGE_WOORD.test(String(tekst || ''));
}
function bedragenInTekst(t) {
  const uit = [];
  for (const m of String(t || '').matchAll(/(?:€|EUR|euro)\s*(\d{1,3}(?:[. ]\d{3})*|\d+)(?:[.,](\d{2}|-))?(?![\d])|(?<![\d.,])(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})(?!\d)/gi)) {
    const h = (m[1] || m[3] || '').replace(/[. ]/g, ''), c = (m[2] && m[2] !== '-' ? m[2] : m[4]) || '00', n = Number(h) * 100 + Number(c);
    if (n >= 100 && n <= 100000000 && !uit.includes(n)) uit.push(n);
  }
  return uit.slice(0, 40);
}
const GEWOON = new Set(('factuur facturen nota invoice betaling betaald kenmerk notprovided praktijk huisartsen huisartsenpraktijk huisarts leusden groenhouten tolgaarde maatschap asschatterweg ' +
  'datum nummer bedrag totaal klant klantnummer omschrijving rekening iban bank nederland groep zorg services service online december november oktober september augustus juli juni april maart ' +
  'februari januari info administratie doktersmaten david schaap dokters maten mail bijlage graag groet groeten vriendelijke bedankt alvast deze voor naar hebben worden incl excl euro stichting ' +
  'order bestelling debiteur debiteuren noreply bonnetje declaratie salaris batch sepa incasso overboeking').split(/\s+/));
function woorden(x) { return Array.from(new Set((String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]{4,}/g) || []).filter(function (w) { return !GEWOON.has(w); }))); }
/*
 * Is dit betaald? Alleen bij hard bewijs, anders null (nooit "niet betaald"). d = { nummers: [genormaliseerd], bedragen: [centen], namen: [woorden van
 * de afzender of leverancier], los: [woorden uit bestandsnaam, onderwerp en eigen mailtekst], tijd: ISO van de mail }, tx = uitgaande bankregels rond
 * die tijd. (a) factuurnummer als los stuk in omschrijving of kenmerk, én het bedrag of de naam klopt; (b) exact bedrag én een naam of los woord.
 * Precies één kandidaat. Woorden uit de pdf zelf tellen nooit (Codex diffronde MOET 5).
 */
function betaaldUit(d, tx) {
  const t0 = Date.parse(d.tijd);
  if (!Number.isFinite(t0)) return null;
  const kand = (tx || []).filter(function (x) { const b = Date.parse(x.boekdatum + 'T12:00:00Z'); return x.bedrag_centen < 0 && b >= t0 - 4 * DAG && b <= t0 + 120 * DAG; })
    .map(function (x) {
      const tekst = [x.omschrijving, x.kenmerk].filter(Boolean).join(' ');
      const stuk = new Set(tekst.replace(/(IBAN|Kenmerk|Referentie|Omschrijving)\s*:/g, ' $& ').split(/[\s,;:/()]+/).map(kern.normNummer).filter(Boolean));
      const w = new Set(woorden((x.tegenpartij_naam || '') + ' ' + tekst));
      return { x, nr: d.nummers.some(function (n) { return stuk.has(n); }), bedrag: d.bedragen.includes(-x.bedrag_centen), dagen: (Date.parse(x.boekdatum + 'T23:00:00Z') - t0) / DAG, naam: d.namen.some(function (n) { return w.has(n); }), los: (d.los || []).some(function (n) { return w.has(n); }) };
    });
  for (const f of [function (k) { return k.nr && (k.bedrag || k.naam); }, function (k) { return k.bedrag && (k.naam || k.los) && k.dagen >= 0 && k.dagen <= 45; }]) {   // zonder nummer nooit een betaling van vóór de mail: dat is bij een vast maandbedrag de vorige
    const l = kand.filter(f);
    if (l.length === 1) return { datum: l[0].x.boekdatum, centen: -l[0].x.bedrag_centen, aan: kort(l[0].x.tegenpartij_naam, 80) || null, via: l[0].nr ? 'nummer' : 'bedrag' };
    if (l.length > 1) return null;
  }
  return null;
}
/*
 * Zegt het stuk zelf dat er niets meer betaald hoeft te worden? 'incasso' | 'voldaan' | ''. Per zin, want "u kunt ook per incasso betalen" en "heeft u al
 * betaald, dan kunt u deze herinnering negeren" zeggen het tegendeel. Bepaalt alleen welke knop vooraan staat.
 */
function betaalwijs(tekst) {
  let v = '';
  for (const z of String(tekst || '').replace(/[ \t]+/g, ' ').split(/[.!?;](?:\s|$)|\n\s*\n/)) {
    const x = z.replace(/\s+/g, ' ');
    if (/\b(geen|niet|nooit|indien|als|mocht|wanneer|tenzij|kunt|kun|liever|voortaan|aanvragen|heeft u|hebt u|heb je|mislukt\w*|gestorneerd|storn\w*)\b/i.test(x)) continue;
    if (/\bautomatische? (incasso|afschrijving)\b|\b(via|per|middels|met) (sepa[- ]?)?incasso\b|\bsepa[- ]?incasso\b|\bincassodatum\b|\bdirect debit\b|\b(wordt|worden|zal|zullen)\b.{0,120}\b(afgeschreven|ge[iï]ncasseerd)\b|\b(schrijven (wij|we)|(wij|we) schrijven)\b.{0,120}\baf\b|\b(incasseren (wij|we)|(wij|we) incasseren|te incasseren)\b|\bautomatisch van uw (bank)?rekening\b/i.test(x)) return 'incasso';
    if (/\b(reeds|al|inmiddels) (voldaan|betaald)\b|\b(factuur|nota|bedrag|bestelling) is (volledig )?(voldaan|betaald)\b|\bbetaald (met|via|per) (ideal|pin|creditcard|paypal|klarna|bancontact)\b|\bpaid (with|by|on)\b/i.test(x)) v = 'voldaan';
  }
  return v;
}
// Wat er per bericht moet veranderen: alleen wat er nog niet op of af is. berichten = [{ id, heeft: [sleutels] }]; mag = berichten die zeker bij deze factuur horen.
function wijzigVan(soort, berichten, mag) {
  const h = HANDELING[soort], uit = [];
  for (const b of berichten) {
    if (mag && !mag.has(b.id)) continue;
    const erbij = h.erbij.filter(function (k) { return !b.heeft.includes(k); }), eraf = h.eraf.filter(function (k) { return b.heeft.includes(k); });
    if (erbij.length || eraf.length) uit.push({ id: b.id, erbij, eraf });
  }
  return uit;
}
// Het omgekeerde: alleen wat wij deden. inboxId = die mail hoort hoe dan ook weer in de inbox (niet of misschien niet verstuurd).
function omkeer(wijzig, inboxId) {
  const uit = wijzig.map(function (w) { return { id: w.id, erbij: w.eraf.slice(), eraf: w.erbij.slice() }; });
  if (inboxId) {
    let w = uit.find(function (x) { return x.id === inboxId; });
    if (!w) uit.push(w = { id: inboxId, erbij: [], eraf: [] });
    if (!w.erbij.includes('inbox')) w.erbij.push('inbox');
  }
  return uit;
}
function euro(c) { return '€ ' + (c / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

/*
 * o = { dir, nu(), io: { log(sinds) → [bericht], draadLog(mailmanPostvak, draad) → [bericht], bijlage(body) → { json } | { bytes }, mail(id, account)
 *   → { tekst, onderwerp }, tekst(bytes) → { tekst, ocr } | null, facturen() → DatabaseSync | null, register() → registerrij | null,
 *   stuur(workflow, body) → { status, j }, primair(), fout(soort, e), log_regel(tekst) } }
 */
function maak(o) {
  o = o || {};
  const io = o.io || {};
  const nu = typeof o.nu === 'function' ? o.nu : Date.now;
  const fout = typeof io.fout === 'function' ? io.fout : function () {};
  const regelLog = typeof io.regel === 'function' ? io.regel : function () {};
  const iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); };
  let db = null, bezig = false, stuurBezig = false, oogstTijd = 0, labelBezig = false, labelNog = false;
  const staat = { tik: null, fout: null, luik: null, label: null };
  const labelNu = new Map();   // draad → { t, heeft: { gmail_id: [sleutels] } } of { t, bezig }: hoe de labels er nu op staan (alleen voor de knoppen)
  function open() {
    if (db) return db;
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const f = path.join(o.dir, 'ronde.sqlite');
    const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(f);
    try { fs.chmodSync(f, 0o600); } catch (e) { /* al goed */ }
    d.exec(`CREATE TABLE IF NOT EXISTS bericht (gmail_id TEXT PRIMARY KEY, draad TEXT NOT NULL, ontvangen TEXT NOT NULL, afzender TEXT, naam TEXT, onderwerp TEXT,
        bijlagen TEXT NOT NULL DEFAULT '[]', stroom TEXT, stukken TEXT, gelezen_tijd TEXT, lees_pogingen INTEGER NOT NULL DEFAULT 0, lees_fout TEXT, weg TEXT);
      CREATE INDEX IF NOT EXISTS bericht_draad ON bericht (draad);
      CREATE TABLE IF NOT EXISTS door (gmail_id TEXT PRIMARY KEY, draad TEXT NOT NULL, tijd TEXT NOT NULL, doel TEXT NOT NULL, onderwerp TEXT, afzender TEXT, voor TEXT, bron TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS door_draad ON door (draad);
      CREATE TABLE IF NOT EXISTS dispuut (domein TEXT PRIMARY KEY, tijd TEXT NOT NULL, onderwerp TEXT);
      CREATE TABLE IF NOT EXISTS verzending (id INTEGER PRIMARY KEY, gmail_id TEXT NOT NULL, draad TEXT NOT NULL, doel TEXT NOT NULL CHECK (doel IN ('inkoop','verkoop')),
        stukken TEXT NOT NULL, gezien TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL CHECK (status IN ('wacht','bezig','verstuurd','al_doorgestuurd','mislukt','onzeker','teruggedraaid')),
        gemaakt TEXT NOT NULL, stuur_na TEXT NOT NULL, claim_tijd TEXT, klaar TEXT, verstuurd_id TEXT, fout TEXT, ext TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS verzending_een ON verzending (gmail_id) WHERE status NOT IN ('mislukt','teruggedraaid');
      CREATE TABLE IF NOT EXISTS mailfeit (postvak TEXT NOT NULL, gmail_id TEXT NOT NULL, geen_document INTEGER NOT NULL, bedragen TEXT NOT NULL, namen TEXT NOT NULL, tijd TEXT NOT NULL,
        PRIMARY KEY (postvak, gmail_id));
      CREATE TABLE IF NOT EXISTS handeling (id INTEGER PRIMARY KEY, gmail_id TEXT NOT NULL, draad TEXT NOT NULL, soort TEXT NOT NULL CHECK (soort IN ('nog_betalen','betaald')), verzending INTEGER,
        status TEXT NOT NULL CHECK (status IN ('zetten','gezet','terug_zetten','terug','mislukt')), voor TEXT, wijzig TEXT, inbox_terug INTEGER NOT NULL DEFAULT 0, gemaakt TEXT NOT NULL,
        pogingen INTEGER NOT NULL DEFAULT 0, volgende TEXT, terug_sinds TEXT, klaar TEXT, fout TEXT, gemeld TEXT, ext TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS handeling_een ON handeling (gmail_id) WHERE status IN ('zetten','terug_zetten');
      CREATE INDEX IF NOT EXISTS handeling_verz ON handeling (verzending);`);
    if (!d.prepare('PRAGMA table_info(verzending)').all().some(function (k) { return k.name === 'gemeld'; })) d.exec('ALTER TABLE verzending ADD COLUMN gemeld TEXT');   // David zag dat deze niet (zeker) wegging
    const dk = d.prepare('PRAGMA table_info(door)').all().map(function (k) { return k.name; });   // wv4944: de eigen stukken van een doorsturing
    if (!dk.includes('stukken')) d.exec('ALTER TABLE door ADD COLUMN stukken TEXT');
    if (!dk.includes('gelezen_tijd')) d.exec('ALTER TABLE door ADD COLUMN gelezen_tijd TEXT');
    if (!dk.includes('lees_pogingen')) d.exec('ALTER TABLE door ADD COLUMN lees_pogingen INTEGER NOT NULL DEFAULT 0');
    if (!d.prepare('PRAGMA table_info(mailfeit)').all().some(function (k) { return k.name === 'herinnering'; })) d.exec('ALTER TABLE mailfeit ADD COLUMN herinnering TEXT');   // wv5184: JSON { nummers } bij een betalingsherinnering, '' = geen, NULL = van vóór deze versie (wordt opnieuw gelezen)
    db = d;
    return db;
  }
  const lijst = function (x) { try { const l = JSON.parse(x || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
  function doelVanAdres(aan) { const l = (aan || []).map(String); return l.some(function (a) { return a.includes(DOEL.inkoop); }) ? 'inkoop' : l.some(function (a) { return a.includes(DOEL.verkoop); }) ? 'verkoop' : null; }
  function heeftStuk(b) { return b.bijlagen.some(function (m) { return /pdf|xml|onbekend|octet-stream/i.test(m) && !/openxml/i.test(m); }) || (b.stroom === 'factuur' && b.bijlagen.some(function (m) { return /^image\//i.test(m); })); }

  // ── overnemen uit het MailMan-logboek (namen blijven daar 14 dagen; hier zolang de lijst ze nodig heeft) ──
  function oogst() {
    const d = open(), l = io.log(iso(nu() - OOGST_MS)) || [];
    const ib = d.prepare('INSERT OR IGNORE INTO bericht (gmail_id, draad, ontvangen, afzender, naam, onderwerp, bijlagen, stroom) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const us = d.prepare('UPDATE bericht SET stroom = ? WHERE gmail_id = ? AND stroom IS NOT ?');
    const dd = d.prepare('INSERT OR IGNORE INTO door (gmail_id, draad, tijd, doel, onderwerp, bron) VALUES (?, ?, ?, ?, ?, \'log\')');
    const di = d.prepare('INSERT INTO dispuut (domein, tijd, onderwerp) VALUES (?, ?, ?) ON CONFLICT (domein) DO UPDATE SET tijd = excluded.tijd, onderwerp = excluded.onderwerp WHERE excluded.tijd > dispuut.tijd');
    d.exec('BEGIN');
    try {
      for (const b of l) {
        if (!ID_RE.test(String(b.gmail_id)) || !ID_RE.test(String(b.draad)) || !b.ontvangen || b.concept) continue;
        const ander = b.uit ? (b.aan || []).find(function (a) { return !isEigen(a) && !doelVanAdres([a]); }) : b.afzender;
        if (/dispu|betwist/i.test(String(b.onderwerp || '')) && ander && !isEigen(ander)) di.run(hoofdDomein(ander), b.ontvangen, kort(b.onderwerp, 200));
        if (b.uit) { const doel = doelVanAdres(b.aan); if (doel) dd.run(b.gmail_id, b.draad, b.ontvangen, doel, kort(b.onderwerp, 300)); continue; }
        if (b.labels.some(function (x) { return x === 'SPAM' || x === 'TRASH'; }) || ONZE.includes(b.afzender) || !b.afzender) continue;
        if (!heeftStuk(b) && !(isZorgmail(b.afzender) && b.stroom === 'factuur' && !/toegangscode/i.test(String(b.onderwerp || '')))) continue;
        ib.run(b.gmail_id, b.draad, b.ontvangen, b.afzender, kort(b.naam, 120) || null, kort(b.onderwerp, 300), JSON.stringify(b.bijlagen), b.stroom);
        us.run(b.stroom, b.gmail_id, b.stroom);
      }
      d.prepare('DELETE FROM bericht WHERE ontvangen < ?').run(iso(nu() - BEWAAR_MS));
      d.prepare('DELETE FROM door WHERE tijd < ?').run(iso(nu() - BEWAAR_MS));
      d.prepare('DELETE FROM mailfeit WHERE tijd < ?').run(iso(nu() - 120 * DAG));
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    oogstTijd = nu();
  }
  function hoofdDomein(a) { return domein(a).split('.').slice(-2).join('.'); }

  // ── stukken lezen (hooguit LEES_PER_TIK mails, één tegelijk) ──
  function eigenKenmerken() {
    const uit = { kvks: new Set(), ibans: new Set(), btws: new Set() };
    try {
      const f = io.facturen();
      if (f) {
        for (const r of f.prepare("SELECT kvk, btw FROM entiteit WHERE sleutel = 'groenhouten'").all()) { if (r.kvk) uit.kvks.add(String(r.kvk)); if (r.btw) uit.btws.add(String(r.btw).replace(/[\s.]/g, '').toUpperCase()); }
        for (const r of f.prepare("SELECT iban FROM rekening WHERE entiteit = 'groenhouten' AND iban IS NOT NULL").all()) uit.ibans.add(kern.ibanNorm(r.iban));
      }
    } catch (e) { fout('gmail-ronde', e); }
    return uit;
  }
  // De stukken van één mail uit Doktersmaten: lijst, dan elk stuk ophalen en lokaal lezen. Een fout van het luik gooit; een fout in één stuk staat bij dat stuk.
  async function haalStukken(gmailId, onderwerp) {
    const eigen = eigenKenmerken();
    const l = await io.bijlage({ actie: 'mail_bijlage', id: gmailId, account: ACCOUNT });
    if (!l || !l.json || !Array.isArray(l.json.bijlagen)) throw new Error('geen bijlagelijst');
    const alle = l.json.bijlagen, uit = [], namen = new Set();
    for (let i = 0; i < alle.length; i++) {
      const naam = String(alle[i].naam || ''), mime = String(alle[i].mime || '').toLowerCase();
      const soort = /\.pdf$/i.test(naam) || mime === 'application/pdf' ? 'pdf' : /\.xml$/i.test(naam) || /^(application|text)\/xml$/.test(mime) ? 'xml' : null;
      if (!soort) continue;
      const s = { naam: naam.slice(0, 200), mime: mime.slice(0, 80), soort };
      uit.push(s);
      // het luik kiest op naam: een tweede bijlage met dezelfde naam is zo niet te lezen en gaat dus nooit vanzelf mee
      if (namen.has(naam) || uit.length > STUK_MAX) { s.fout = 'niet te lezen (dubbele naam of te veel stukken)'; continue; }
      namen.add(naam);
      const b = await io.bijlage({ actie: 'mail_bijlage', id: gmailId, account: ACCOUNT, naam });
      if (!b || !b.bytes || !b.bytes.length) { s.fout = kort(b && b.json && b.json.fout || 'niet opgehaald', 80); continue; }
      s.grootte = b.bytes.length; s.sha = sha(b.bytes); s.sha_b64 = sha(Buffer.from(b.bytes).toString('base64'));
      if (b.bytes.length > STUK_BYTES) { s.fout = 'te groot'; continue; }
      if (soort === 'xml') { try { const u = kern.leesUbl(b.bytes.toString('utf8')); if (u && (u.nummer || u.incl != null)) { s.factuur = true; s.nummer = u.nummer ? String(u.nummer).slice(0, 40) : null; s.incl = Number.isSafeInteger(u.incl) ? u.incl : null; } } catch (e) { /* geen e-factuur */ } continue; }
      if (b.bytes.subarray(0, 1024).indexOf('%PDF-') < 0) { s.fout = 'geen pdf'; continue; }
      const t = await io.tekst(b.bytes);
      if (!t || typeof t.tekst !== 'string') { s.fout = 'tekst niet te lezen'; continue; }
      Object.assign(s, stukKenmerken(t.tekst, eigen, onderwerp), t.ocr ? { ocr: true } : {}, { bw: betaalwijs(t.tekst) });
    }
    return uit;
  }
  async function leesBericht(r) {
    const d = open();
    d.prepare('UPDATE bericht SET lees_pogingen = lees_pogingen + 1 WHERE gmail_id = ?').run(r.gmail_id);
    try {
      const uit = await haalStukken(r.gmail_id, r.onderwerp);
      d.prepare('UPDATE bericht SET stukken = ?, gelezen_tijd = ?, lees_fout = NULL WHERE gmail_id = ?').run(JSON.stringify(uit), iso(), r.gmail_id);
      staat.luik = 'ok';
      return true;
    } catch (e) {
      const t = kort(e && e.message || e, 120);
      staat.luik = t; staat.fout = iso();
      d.prepare('UPDATE bericht SET lees_fout = ?, gelezen_tijd = ? WHERE gmail_id = ?').run(t, iso(), r.gmail_id);   // stukken blijft leeg: over een uur opnieuw
      return false;
    }
  }
  // wv4944: wat er in een doorsturing naar inkoop echt meeging
  function teLezenDoor() {
    return open().prepare("SELECT * FROM door WHERE doel = 'inkoop' AND stukken IS NULL AND lees_pogingen < ? AND tijd >= ? AND (gelezen_tijd IS NULL OR gelezen_tijd < ?) ORDER BY tijd DESC")
      .all(LEES_POGINGEN, iso(nu() - DOOR_MS), iso(nu() - LEES_WACHT_MS));
  }
  async function leesDoor(x) {
    const d = open();
    d.prepare('UPDATE door SET lees_pogingen = lees_pogingen + 1, gelezen_tijd = ? WHERE gmail_id = ?').run(iso(), x.gmail_id);
    try {
      const uit = await haalStukken(x.gmail_id, x.onderwerp);
      // een stuk dat niet op te halen of te lezen was: over een uur opnieuw, pas bij de laatste poging bewaren wat er wel is (Codex MOET 1)
      if (x.lees_pogingen + 1 < LEES_POGINGEN && uit.some(function (s) { return s.fout && (s.fout === 'tekst niet te lezen' || (!s.sha && !/dubbele naam/.test(s.fout))); })) return true;
      d.prepare('UPDATE door SET stukken = ?, gelezen_tijd = ? WHERE gmail_id = ?').run(JSON.stringify(uit), iso(), x.gmail_id);
      staat.luik = 'ok';
      return true;
    } catch (e) { staat.luik = kort(e && e.message || e, 120); staat.fout = iso(); return false; }   // over een uur opnieuw
  }
  /*
   * wv4944: ging deze factuur al uit Doktersmaten naar Exact-inkoop? v = { shas: [sha256], nummer, incl (centen) } → { tijd, via: 'stuk'|'nummer' } (de
   * laatste keer) of null. Zelfde bestand, of zelfde nummer én zelfde bedrag; alleen het nummer of alleen het bedrag telt nooit.
   */
  function handNaarExact(v) {
    const shas = new Set((v && v.shas || []).filter(function (x) { return HEX64.test(String(x)); })), nr = kern.normNummer(v && v.nummer), incl = v && Number.isSafeInteger(v.incl) ? v.incl : null;
    let uit = null;
    for (const x of open().prepare("SELECT tijd, stukken FROM door WHERE doel = 'inkoop' AND stukken IS NOT NULL ORDER BY tijd DESC").all()) for (const s of lijst(x.stukken)) {
      if (s.sha && shas.has(s.sha)) return { tijd: x.tijd, via: 'stuk' };
      if (!uit && nr && nr.length >= 3 && incl != null && s.factuur && s.incl === incl && kern.normNummer(s.nummer) === nr) uit = { tijd: x.tijd, via: 'nummer' };
    }
    return uit;
  }
  function teLezen() {
    return open().prepare(`SELECT * FROM bericht WHERE stukken IS NULL AND lees_pogingen < ? AND ontvangen >= ? AND (gelezen_tijd IS NULL OR gelezen_tijd < ?)
      AND afzender NOT LIKE '%zorgmail.nl' ORDER BY ontvangen DESC`).all(LEES_POGINGEN, iso(nu() - LIJST_MS), iso(nu() - LEES_WACHT_MS));
  }

  // Stukken van vóór wv4947 kennen 'bw' (incasso of al voldaan) nog niet: open facturen één keer opnieuw lezen, pas als er niets anders te lezen is.
  function herLezen() {
    return open().prepare(`SELECT * FROM bericht WHERE stukken LIKE '%"factuur":true%' AND stukken NOT LIKE '%"bw":%' AND stukken NOT LIKE '%"soort":"xml"%' AND lees_pogingen < ? AND ontvangen >= ? AND gelezen_tijd < ?
      AND NOT EXISTS (SELECT 1 FROM door WHERE door.draad = bericht.draad) ORDER BY ontvangen DESC`).all(LEES_POGINGEN, iso(nu() - 30 * DAG), iso(nu() - LEES_WACHT_MS));
  }
  // David heeft deze mail nu open: niet wachten op de volgende tik.
  const leesLoopt = new Set();
  function leesNu(r) {
    if (r.stukken || r.lees_pogingen >= LEES_POGINGEN || leesLoopt.size >= 2) return leesLoopt.has(r.gmail_id);
    if (leesLoopt.has(r.gmail_id)) return true;
    if (r.gelezen_tijd && Date.parse(r.gelezen_tijd) > nu() - 5 * 60000) return false;
    leesLoopt.add(r.gmail_id);
    leesBericht(r).catch(function (e) { fout('gmail-ronde', e); }).finally(function () { leesLoopt.delete(r.gmail_id); });
    return true;
  }

  // ── de lijst ──
  function eerderVan(d, r) {
    const uit = { inkoop: 0, verkoop: 0 };
    if (!r.afzender || isEigen(r.afzender) || isZorgmail(r.afzender)) return uit;
    for (const x of d.prepare("SELECT d.doel, count(*) n FROM door d LEFT JOIN bericht b ON b.gmail_id = d.voor WHERE lower(COALESCE(d.afzender, b.afzender)) = ? GROUP BY 1").all(r.afzender)) uit[x.doel] = Number(x.n);
    return uit;
  }
  function nummersVan(r, stukken) {
    const n = new Set(nummerInOnderwerp(r.onderwerp));
    for (const s of stukken) if (s.nummer) { const x = bewijsNummer(s.nummer); if (x) n.add(x); }
    return n;
  }
  function facturenRijen() {
    const uit = { sha: new Map(), nr: new Map(), paar: new Map() };
    try {
      const f = io.facturen();
      if (!f) return uit;
      for (const r of f.prepare(`SELECT f.nummer, f.incl, f.status, f.leverancier_naam, f.bijgewerkt_op, d.sha256 FROM factuur f JOIN document d ON d.id = f.document
          WHERE f.status IN ('in_wachtrij','wordt_verstuurd','concept_klaar','verstuurd') AND f.entiteit = 'groenhouten'`).all()) {
        uit.sha.set(r.sha256, r);
        const n = bewijsNummer(r.nummer);
        if (n) uit.nr.set(n, r);
        const ruw = kern.normNummer(r.nummer);   // ook een nummer dat op een datum lijkt (20261225), maar dan alleen samen met hetzelfde bedrag
        if (ruw && ruw.length >= 3 && r.incl != null) uit.paar.set(ruw + ' ' + r.incl, r);
      }
    } catch (e) { fout('gmail-ronde', e); }
    return uit;
  }
  // alle open en recente mails met hun oordeel; één berekening per aanroep
  function beeld() {
    const d = open(), sinds = iso(nu() - LIJST_MS);
    const alle = d.prepare('SELECT * FROM bericht ORDER BY ontvangen, gmail_id').all().map(function (r) { return Object.assign({}, r, { st: lijst(r.stukken), bl: lijst(r.bijlagen) }); });
    const doorAlle = d.prepare('SELECT * FROM door ORDER BY tijd').all();
    const perDraad = new Map(), doorDraad = new Map();
    for (const r of alle) { if (!perDraad.has(r.draad)) perDraad.set(r.draad, []); perDraad.get(r.draad).push(r); }
    for (const x of doorAlle) { if (!doorDraad.has(x.draad)) doorDraad.set(x.draad, []); doorDraad.get(x.draad).push(x); }
    const bij = new Map();
    // ZorgMail: David opent het bericht met de code en hangt de pdf aan de mail met de toegangscode (gemeten: 7 keer in 120 dagen). Zo'n doorsturing
    // hoort bij de oudste ZorgMail-melding van daarvoor die nog open stond.
    const zm = alle.filter(function (r) { return isZorgmail(r.afzender); });
    for (const x of doorAlle) if (!x.voor && /zorgmail/i.test(String(x.onderwerp || ''))) {
      const r = zm.find(function (y) { return !bij.has(y.gmail_id) && Date.parse(y.ontvangen) <= Date.parse(x.tijd); });
      if (r) bij.set(r.gmail_id, [x]);
    }
    for (const [t, l] of doorDraad) for (const [id, x] of koppelDoor(perDraad.get(t) || [], l)) bij.set(id, x);
    // wat al naar Exact ging: nummers en sha's van de mails waar een doorsturing bij hoort, en nummers uit de onderwerpen van de doorsturingen
    const wegNr = new Map(), wegSha = new Map(), perId = new Map(alle.map(function (r) { return [r.gmail_id, r]; }));
    const doorBij = new Map(); for (const [id, x] of bij) for (const y of x) doorBij.set(y.gmail_id, id);
    for (const x of doorAlle) {
      const id = doorBij.get(x.gmail_id) || x.voor || null, r = id ? perId.get(id) : null;
      for (const n of nummersVan({ onderwerp: x.onderwerp }, r ? r.st.filter(function (s) { return s.factuur; }) : [])) if (!wegNr.has(n)) wegNr.set(n, { id, x });
      if (r) for (const s of r.st) if (s.sha && !wegSha.has(s.sha)) wegSha.set(s.sha, { id, x });
    }
    const verz = new Map();
    for (const v of d.prepare("SELECT * FROM verzending WHERE status NOT IN ('mislukt','teruggedraaid') ORDER BY id").all()) verz.set(v.gmail_id, v);
    const fac = facturenRijen(), disp = new Map(d.prepare('SELECT * FROM dispuut WHERE tijd >= ?').all(iso(nu() - DISPUUT_MS)).map(function (x) { return [x.domein, x]; }));
    const open_ = [], inLijst = new Map();
    for (const r of alle) {
      if (r.ontvangen < sinds) continue;
      const door = bij.get(r.gmail_id) || [], v = verz.get(r.gmail_id) || null;
      const fst = r.st.filter(function (s) { return s.factuur; });
      const v0 = doelVoor({ afzender: r.afzender, onderwerp: r.onderwerp, stukken: r.st });
      const gelezen = !!r.stukken, factuur = r.stroom === 'factuur' || r.stroom === 'verkoop' || fst.length > 0 || !!v0.handwerk;
      const waar = [], zeg = function (code, tekst) { waar.push({ code, tekst }); };
      const nrs = nummersVan(r, fst);
      if (v0.handwerk) zeg('zorgmail', 'Staat achter een toegangscode van ZorgMail. Socev kan er niet bij; open hem zelf en stuur hem met de hand.');
      else {
        let al = null;
        for (const s of r.st) if (s.sha && wegSha.has(s.sha) && wegSha.get(s.sha).id !== r.gmail_id) al = al || wegSha.get(s.sha);
        for (const n of nrs) if (wegNr.has(n) && wegNr.get(n).id !== r.gmail_id) al = al || wegNr.get(n);
        // zelfde lange onderwerp van dezelfde afzender, kort geleden doorgestuurd (het stuk zelf kan net anders zijn: dan zegt het nummer niets)
        const ko = kaalOnderwerp(r.onderwerp).toLowerCase();
        if (!al && ko.length >= 25) { const y = doorAlle.find(function (x) { return doorBij.get(x.gmail_id) !== r.gmail_id && kaalOnderwerp(x.onderwerp).toLowerCase() === ko && Math.abs(Date.parse(r.ontvangen) - Date.parse(x.tijd)) < 14 * DAG; }); if (y) zeg('zelfde_onderwerp', 'Een mail met hetzelfde onderwerp ging op ' + dagKort(y.tijd) + ' al naar ' + y.doel + '.'); }
        if (al) zeg('al_door', 'Dezelfde factuur ging op ' + dagKort(al.x.tijd) + ' al naar ' + al.x.doel + '.');
        let f = null;
        for (const s of r.st) if (s.sha && fac.sha.has(s.sha)) f = fac.sha.get(s.sha);
        if (!f) for (const n of nrs) { const y = fac.nr.get(n); if (y && (n.length >= 8 || fst.some(function (s) { return s.incl != null && s.incl === y.incl; }))) f = y; }
        if (!f) for (const s of fst) if (s.nummer && s.incl != null) f = f || fac.paar.get(kern.normNummer(s.nummer) + ' ' + s.incl) || null;
        if (f) zeg('facturen', 'Deze factuur ' + (FACTUREN_STATUS[f.status] || 'staat al in Facturen') + '.');
        const dp = isEigen(r.afzender) ? null : disp.get(hoofdDomein(r.afzender));
        if (dp) zeg('dispuut', 'Er loopt een geschil met deze leverancier (mail van ' + dagKort(dp.tijd) + ').');
        const ander = (doorDraad.get(r.draad) || []).filter(function (x) { return doorBij.get(x.gmail_id) !== r.gmail_id; });
        if (ander.length && !door.length && !al) zeg('draad', 'Uit dit gesprek ging op ' + dagKort(ander[ander.length - 1].tijd) + ' al iets naar Exact.');
        if (gelezen && !fst.length) zeg('geen_factuur', r.st.some(function (s) { return s.fout; }) ? 'Socev kon het stuk niet lezen.' : r.st.length ? 'Socev herkent dit stuk niet als factuur.' : 'Er zit geen pdf bij.');
      }
      const x = { r, door, v, v0, gelezen, factuur, waar, nrs, fst, eerder: eerderVan(d, r) };
      open_.push(x);
      if (!door.length && !v && !r.weg && factuur && !v0.handwerk) for (const n of [...nrs, ...r.st.map(function (s) { return s.sha; }).filter(Boolean)]) {
        if (inLijst.has(n)) { const e = inLijst.get(n); if (e !== x && !waar.some(function (w) { return w.code === 'dubbel' || w.code === 'al_door'; })) zeg('dubbel', 'Dezelfde factuur staat al in deze lijst (mail van ' + dagKort(e.r.ontvangen) + ').'); }
        else inLijst.set(n, x);
      }
    }
    return open_;
  }
  // Nog te betalen of al betaald? Alleen de volgorde van de twee knoppen; verkoop krijgt bij David altijd BETAALD & VERWERKT (gemeten 22-12: 23 van 27).
  function voorstelVan(x) {
    const bw = x.fst.map(function (s) { return s.bw; });
    if (bw.includes('incasso')) return { inkoop: 'betaald', waarom: 'incasso volgens het stuk' };
    if (bw.includes('voldaan')) return { inkoop: 'betaald', waarom: 'al voldaan volgens het stuk' };
    let b = null;
    if (x.fst.length && !isEigen(x.r.afzender)) try { const f = feiten(ACCOUNT, x.r.draad, true); if (f.betaald && f.basis === x.r.gmail_id) b = f.betaald; else if (f.herinnering && f.herinnering.stand === 'betaald' && f.herinnering.mail === x.r.gmail_id && f.herinnering.datum) b = f.herinnering; } catch (e) { fout('gmail-ronde', e); }
    return b ? { inkoop: 'betaald', waarom: 'betaald op ' + dagKort(b.datum + 'T12:00:00Z') } : { inkoop: 'nog_betalen', waarom: null };
  }
  function naarBuiten(x) {
    const r = x.r;
    const kan = !x.v0.handwerk && x.gelezen && x.r.st.some(function (s) { return s.sha && !s.fout; });
    return { id: r.gmail_id, draad: r.draad, onderwerp: r.onderwerp || '(geen onderwerp)', van: r.naam || r.afzender || '', afzender: r.afzender || '', datum: r.ontvangen,
      doel: x.v0.doel, waarom: x.v0.waarom, handwerk: !!x.v0.handwerk, gelezen: x.gelezen || !!x.v0.handwerk, lees_fout: !x.gelezen && r.lees_pogingen >= LEES_POGINGEN,
      kan, aan: kan && !!x.v0.doel && !x.waar.length && x.fst.length > 0 && Date.parse(r.ontvangen) >= nu() - OUDER_MS,
      voorstel: voorstelVan(x), waar: x.waar, eerder: x.eerder, ouder: Date.parse(r.ontvangen) < nu() - OUDER_MS,
      stukken: r.st.map(function (s, i) { return { i, naam: s.naam, soort: s.soort, factuur: !!s.factuur, kies: !!s.factuur && !s.fout, kan: !!s.sha && !s.fout, nummer: s.nummer && String(s.nummer).length >= 4 ? s.nummer : null, bedrag: s.incl != null ? euro(s.incl) : null, fout: s.fout || null }; }) };
  }
  function verzendUit(v, r) {
    const h = handelingVan(v.id);
    return { id: v.gmail_id, draad: v.draad, onderwerp: r ? r.onderwerp : null, doel: v.doel, status: v.status, stuur_na: v.stuur_na, klaar: v.klaar || null, terug: v.status === 'wacht', fout: v.fout || null, handeling: h ? h.soort : null };
  }
  function handelingVan(vid) { return open().prepare('SELECT * FROM handeling WHERE verzending = ? ORDER BY id DESC LIMIT 1').get(vid) || null; }
  function laatsteHandeling(gid) { return open().prepare('SELECT * FROM handeling WHERE gmail_id = ? ORDER BY id DESC LIMIT 1').get(gid) || null; }
  /*
   * Wat niet goed ging en waar David nog niets van zei: onzeker (tot hij Gezien drukt, of tot het logboek de doorsturing toont), niet verstuurd (7 dagen, tot hij
   * hem opnieuw stuurt) en labels die niet te zetten of niet terug te zetten waren. Zo ligt er nooit stil iets in het archief.
   */
  function letOp(b) {
    const d = open(), perId = new Map(b.map(function (x) { return [x.r.gmail_id, x]; })), uit = [], sinds = iso(nu() - LETOP_MS);
    for (const v of d.prepare("SELECT * FROM verzending WHERE gemeld IS NULL AND (status = 'onzeker' OR (status IN ('mislukt','teruggedraaid') AND fout IS NOT NULL AND klaar >= ?)) ORDER BY id DESC").all(sinds)) {
      const x = perId.get(v.gmail_id);
      if (x && (x.door.length || (x.v && x.v.id !== v.id)) || uit.some(function (y) { return y.id === v.gmail_id; })) continue;
      uit.push({ id: v.gmail_id, draad: v.draad, onderwerp: x ? x.r.onderwerp : null, onzeker: v.status === 'onzeker', tekst: v.status === 'onzeker' ? 'Onzeker of deze wegging. Kijk in Verzonden; Socev stuurt hem niet opnieuw.' : kort('Niet verstuurd: ' + String(v.fout).replace(/^niet verstuurd:\s*/i, ''), 200) });
    }
    for (const h of d.prepare("SELECT * FROM handeling WHERE gemeld IS NULL AND ((status = 'mislukt' AND klaar >= ?) OR (status = 'terug_zetten' AND pogingen >= 3)) ORDER BY id DESC").all(sinds)) {
      if (uit.some(function (y) { return y.id === h.gmail_id; }) || laatsteHandeling(h.gmail_id).id !== h.id) continue;
      const x = perId.get(h.gmail_id);
      uit.push({ id: h.gmail_id, draad: h.draad, onderwerp: x ? x.r.onderwerp : null, onzeker: false, tekst: kort(h.terug_sinds ? 'De labels konden nog niet worden teruggezet; kijk zelf of de mail in de inbox staat.' : 'De labels zijn niet gezet: ' + (h.fout || 'onbekende fout') + '.', 200) });
    }
    return uit;
  }
  function gezien(id) {
    if (!ID_RE.test(String(id))) return { status: 400, j: { ok: false, fout: 'geen mail' } };
    const d = open(), t = iso();
    d.prepare("UPDATE verzending SET gemeld = ? WHERE gmail_id = ? AND gemeld IS NULL AND status IN ('onzeker','mislukt','teruggedraaid')").run(t, String(id));
    d.prepare("UPDATE handeling SET gemeld = ? WHERE gmail_id = ? AND gemeld IS NULL AND status IN ('mislukt','terug_zetten')").run(t, String(id));
    return { status: 200, j: { ok: true } };
  }
  function vers() { if (nu() - oogstTijd > 60000) { try { oogst(); } catch (e) { fout('gmail-ronde', e); staat.fout = iso(); } } }
  function ronde() {
    vers();
    const b = beeld(), d = open(), perId = new Map(b.map(function (x) { return [x.r.gmail_id, x.r]; }));
    const nog = b.filter(function (x) { return !x.door.length && !x.v; }).reverse();
    const s = stand();
    return { ok: true, bekend: true, versturen: { aan: s.aan, tekst: s.aan ? null : 'Versturen staat nog niet aan.' , minuten: BEDENK_MS / 60000, labels: s.labels },
      let_op: letOp(b),
      lijst: nog.filter(function (x) { return !x.r.weg && x.factuur; }).map(naarBuiten),
      overig: nog.filter(function (x) { return !x.r.weg && !x.factuur; }).map(naarBuiten),
      weg: nog.filter(function (x) { return !!x.r.weg; }).map(naarBuiten),
      verzonden: d.prepare("SELECT * FROM verzending WHERE gemaakt >= ? OR status IN ('wacht','bezig') ORDER BY id DESC LIMIT 60").all(iso(nu() - DAG)).map(function (v) { return verzendUit(v, perId.get(v.gmail_id)); }) };
  }
  function telOpen(b) { return b.filter(function (x) { return !x.door.length && !x.v && !x.r.weg && x.factuur && Date.parse(x.r.ontvangen) >= nu() - OUDER_MS; }).length + letOp(b).filter(function (y) { return y.onzeker; }).length; }
  function aantal() { vers(); return telOpen(beeld()); }
  // Naast een geopende mail in Doktersmaten: één regel per stuk in dit gesprek (al naar Exact, of nog niet) en het aantal van de ronde.
  function draadRegel(draad) {
    vers();
    const alles = beeld(), l = alles.filter(function (x) { return x.r.draad === draad && x.factuur; }), uit = [];
    for (const x of l.slice(-3)) {
      if (x.v && x.v.status !== 'verstuurd') uit.push({ wacht: x.v.status === 'wacht', tekst: x.v.status === 'wacht' || x.v.status === 'bezig' ? 'Gaat zo naar Exact (' + x.v.doel + ').' : x.v.status === 'al_doorgestuurd' ? 'Was al naar Exact gestuurd.' : 'Onzeker of deze naar Exact ging: kijk in Verzonden.' });
      else if (x.door.length) { const e = x.door[x.door.length - 1]; uit.push({ klaar: true, tekst: 'Naar Exact gestuurd op ' + dagKort(e.tijd) + ' (' + e.doel + ').' }); }
      else if (!x.r.weg) uit.push({ tekst: x.v0.handwerk ? 'Nota via ZorgMail: open hem met de code en stuur hem zelf door.' : 'Nog niet naar Exact' + (x.v0.doel ? '; voorstel ' + x.v0.doel : '') + '.' });
    }
    let bekend = true; try { bekend = (io.draadLog(POSTVAK, draad) || []).length > 0; } catch (e) { fout('gmail-ronde', e); }
    return { aantal: telOpen(alles), regels: uit, hoofd: hoofdVan(draad, l, alles), bekend };   // bekend = MailMan zag dit gesprek al (hij kijkt elk kwartier)
  }
  const isWeg = function (x) { return x.door.length > 0 || (!!x.v && ['verstuurd', 'al_doorgestuurd'].includes(x.v.status)); };
  // wv4947: alles voor de balk in de mail: het nieuwste open stuk van dit gesprek (anders het nieuwste dat al weg is), met zijn stand en wat er nog kan.
  function hoofdVan(draad, l, alles) {
    const open_ = l.filter(function (x) { return !isWeg(x) && !x.v && !x.r.weg; }), loopt = l.filter(function (x) { return x.v && ['wacht', 'bezig', 'onzeker'].includes(x.v.status); });
    // twijfel = er zit een leesbaar stuk bij dat Socev niet als factuur herkent: alleen in het paneel, niet als knop of toets
    const x = loopt[loopt.length - 1] || open_[open_.length - 1] || l.filter(isWeg).pop() || alles.filter(function (y) { return y.r.draad === draad && !y.factuur && !y.r.weg && !y.v0.handwerk && y.r.st.some(function (z) { return z.sha && !z.fout; }); }).pop();
    if (!x) return null;
    const s = stand(), h = laatsteHandeling(x.r.gmail_id), u = naarBuiten(x), vers_ = h && !h.verzending && Date.parse(h.gemaakt) > nu() - BEDENK_MS;
    u.stand = x.v && ['wacht', 'bezig', 'onzeker'].includes(x.v.status) && !x.door.length ? x.v.status : isWeg(x) ? 'weg' : 'open';
    u.twijfel = !x.factuur;
    u.andere = open_.filter(function (y) { return y !== x; }).length;
    u.versturen = { aan: s.aan, labels: s.labels, minuten: BEDENK_MS / 60000 };
    if (x.v) { u.doel = x.v.doel; u.stuur_na = x.v.stuur_na; }
    if (u.stand === 'weg') { const e = x.door[x.door.length - 1]; u.doel = e ? e.doel : x.v.doel; u.weg_op = e ? e.tijd : x.v.klaar; }
    u.handeling = h ? { soort: h.soort, status: h.status, fout: h.fout || null, terug: h.status === 'terug_zetten' || h.status === 'terug' } : null;
    u.terug = u.stand === 'wacht' || !!(vers_ && ['zetten', 'gezet'].includes(h.status));
    if (u.stand === 'open' && !u.gelezen) u.leest = leesNu(x.r);
    u.labels = u.stand === 'weg' ? labelsNu(x.r) : null;
    u.let_op = (letOp(alles).find(function (y) { return y.id === x.r.gmail_id; }) || {}).tekst || null;
    return u;
  }
  // Hoe staan de labels er nu op? Eén leesvraag aan de workflow, hooguit eens per minuut per gesprek; { bezig } zolang het antwoord er niet is, null = niet te weten.
  function labelsNu(r) {
    const s = stand(), c = labelNu.get(r.draad);
    if (!s.labels) return null;
    if (c && (c.bezig || nu() - c.t < LABEL_VERS_MS)) return c.bezig ? { bezig: true } : c.heeft && c.heeft[r.gmail_id] ? { nog_betalen: c.heeft[r.gmail_id].includes('nog_betalen'), betaald: c.heeft[r.gmail_id].includes('betaald'), inbox: c.heeft[r.gmail_id].includes('inbox') } : null;
    if (labelNu.size > 200) labelNu.clear();
    const m = { t: nu(), bezig: true }; labelNu.set(r.draad, m);
    roep(s.wf, { opdracht: 'label_stand', gmail_id: r.gmail_id, thread_id: r.draad }).then(function (u) {
      if (labelNu.get(r.draad) !== m) return;   // intussen iets gewijzigd: dit antwoord is oud
      labelNu.set(r.draad, { t: nu(), heeft: u.berichten ? Object.fromEntries(u.berichten.map(function (b) { return [b.id, b.heeft]; })) : null });
    }).catch(function (e) { fout('gmail-ronde', e); labelNu.delete(r.draad); });
    return { bezig: true };
  }
  function overslaan(id, weg) {
    if (!ID_RE.test(String(id))) return { status: 400, j: { ok: false, fout: 'geen mail' } };
    const n = Number(open().prepare('UPDATE bericht SET weg = ? WHERE gmail_id = ?').run(weg ? iso() : null, String(id)).changes);
    return n ? { status: 200, j: { ok: true } } : { status: 404, j: { ok: false, fout: 'deze mail staat niet in de ronde' } };
  }

  // ── versturen (UIT zonder registerrij) ──
  function stand() {
    let rij = null, wf = '';
    try { rij = typeof io.register === 'function' ? io.register() : null; } catch (e) { rij = null; }
    try { wf = String(JSON.parse(fs.readFileSync(path.join(o.dir, 'ronde.json'), 'utf8')).workflow || ''); } catch (e) { wf = ''; }
    if (!/^[A-Za-z0-9]{8,40}$/.test(wf)) wf = '';
    const aan = !!(isObj(rij) && rij.id === REGISTER_RIJ && rij.status === 'aan' && wf);
    return { aan, wf, labels: aan && Array.isArray(rij.ruim) && rij.ruim.includes('labels') };
  }
  function vandaag() { return Number(open().prepare("SELECT count(*) n FROM verzending WHERE status NOT IN ('teruggedraaid','mislukt') AND gemaakt >= ?").get(iso(nu() - DAG)).n); }
  /*
   * David drukt Verstuur: stukken = [{ id, doel, kies: [index], gezien: [waarschuwingscodes die hij zag], handeling: null|nog_betalen|betaald, alleen_label }]. Alles of niets: klopt één rij niet meer
   * (nieuwe waarschuwing, intussen doorgestuurd, stuk niet gelezen), dan gaat er niets weg en krijgt het paneel de verse lijst. alleen_label = David zag dat
   * de mail al bij Exact is ("Nu betaald"): dan nooit versturen; andersom wordt een verstuurknop nooit stil een labelknop.
   */
  function stuur(l, ext) {
    const s = stand();
    if (!s.aan) return { status: 409, j: { ok: false, uit: true, fout: 'Versturen staat nog niet aan. Er is niets verstuurd.' } };
    if (!Array.isArray(l) || !l.length || l.length > KLIK_MAX) return { status: 400, j: { ok: false, fout: 'kies 1 tot ' + KLIK_MAX + ' mails' } };
    oogst();   // gooit bij een onleesbaar logboek: dan niets versturen
    const b = new Map(beeld().map(function (x) { return [x.r.gmail_id, x]; })), d = open(), klaar = [], etiket = [], gezien = new Set(), al = [];
    for (const y of l) {
      const id = String(y && y.id || ''), doel = String(y && y.doel || ''), x = b.get(id), soort = y && y.handeling != null ? String(y.handeling) : null, alleen = !!(y && y.alleen_label === true);
      if ((soort !== null && !Object.prototype.hasOwnProperty.call(HANDELING, soort)) || (alleen && !soort)) return { status: 400, j: { ok: false, fout: 'onbekende handeling' } };
      if (soort && !s.labels) return { status: 409, j: { ok: false, uit: true, fout: 'Labels zetten staat nog niet aan. Er is niets veranderd.' } };
      if (alleen) {
        if (!ID_RE.test(id) || !x || gezien.has(id)) return { status: 400, j: { ok: false, fout: 'onbekende mail; vernieuw de lijst' } };
        gezien.add(id);
        if (!isWeg(x)) return { status: 409, j: { ok: false, ververs: true, fout: 'Deze mail is nog niet bij Exact. Er is niets veranderd.' } };
        const h = laatsteHandeling(id);
        if (h && h.status === 'zetten') { al.push(id); continue; }
        if (h && h.status === 'terug_zetten') return { status: 409, j: { ok: false, fout: 'Socev zet de labels van deze mail nog terug. Probeer het zo nog eens.' } };
        etiket.push({ id, draad: x.r.draad, soort });
        continue;
      }
      if (!ID_RE.test(id) || !x || gezien.has(id) || !Object.prototype.hasOwnProperty.call(DOEL, doel)) return { status: 400, j: { ok: false, fout: 'onbekende mail of bestemming; vernieuw de lijst' } };
      gezien.add(id);
      if (x.v) { al.push(id); continue; }   // dubbel klikken of tweede pc: er staat al een rij, geen tweede
      const naam = kort(x.r.onderwerp, 60) || 'een mail';
      if (x.door.length) return { status: 409, j: { ok: false, ververs: true, fout: '"' + naam + '" is intussen al doorgestuurd. Er is niets verstuurd.' } };
      const codes = (Array.isArray(y.gezien) ? y.gezien : []).map(String);
      if (x.waar.some(function (w) { return !codes.includes(w.code); })) return { status: 409, j: { ok: false, ververs: true, fout: 'Bij "' + naam + '" staat een nieuwe waarschuwing. Er is niets verstuurd.' } };
      const kies = Array.from(new Set((Array.isArray(y.kies) ? y.kies : []).map(Number))).map(function (i) { return x.r.st[i]; });
      if (!kies.length || kies.some(function (st) { return !st || st.fout || !HEX64.test(String(st.sha_b64 || '')); }) || x.v0.handwerk) return { status: 409, j: { ok: false, ververs: true, fout: 'Bij "' + naam + '" is geen leesbaar stuk gekozen. Er is niets verstuurd.' } };
      if (kies.reduce(function (n, st) { return n + st.grootte; }, 0) > STUUR_TOTAAL) return { status: 409, j: { ok: false, fout: '"' + naam + '" is te groot om door te sturen. Er is niets verstuurd.' } };
      const h = laatsteHandeling(id);
      if (soort && h && ['zetten', 'terug_zetten'].includes(h.status)) return { status: 409, j: { ok: false, fout: 'Socev zet de labels van "' + naam + '" nog terug. Er is niets verstuurd; probeer het zo nog eens.' } };
      klaar.push({ id, draad: x.r.draad, doel, codes, soort, kies: kies.map(function (st) { return { naam: st.naam, sha: st.sha, sha_b64: st.sha_b64, nummer: st.nummer || null }; }) });
    }
    if (vandaag() + klaar.length > DAG_MAX) return { status: 429, j: { ok: false, fout: 'Hooguit ' + DAG_MAX + ' per dag; er is niets verstuurd.' } };
    const metLabel = klaar.filter(function (k) { return k.soort; }).concat(etiket);
    for (const k of metLabel) if (botst(k, metLabel.filter(function (y) { return y !== k && y.draad === k.draad; }).map(function (y) { return y.id; }))) return { status: 409, j: { ok: false, fout: 'In dit gesprek loopt al een handeling voor dezelfde factuur. Wacht tot die weg is of draai hem terug; er is niets verstuurd.' } };
    if (Number(d.prepare('SELECT count(*) n FROM handeling WHERE gemaakt >= ?').get(iso(nu() - DAG)).n) + etiket.length > HANDEL_DAG_MAX) return { status: 429, j: { ok: false, fout: 'Hooguit ' + HANDEL_DAG_MAX + ' labelhandelingen per dag; er is niets veranderd.' } };
    const hin = d.prepare("INSERT INTO handeling (gmail_id, draad, soort, verzending, status, gemaakt, ext) VALUES (?, ?, ?, ?, 'zetten', ?, ?)"), e_ = String(ext || '').slice(0, 16);
    const na = iso(nu() + BEDENK_MS), ins = d.prepare("INSERT OR IGNORE INTO verzending (gmail_id, draad, doel, stukken, gezien, status, gemaakt, stuur_na, ext) VALUES (?, ?, ?, ?, ?, 'wacht', ?, ?, ?)");
    let n = 0;
    d.exec('BEGIN IMMEDIATE');
    try {
      for (const k of klaar) {
        const r = ins.run(k.id, k.draad, k.doel, JSON.stringify(k.kies), JSON.stringify(k.codes), iso(), na, e_);
        if (Number(r.changes) !== 1) continue;
        n++;
        if (k.soort) hin.run(k.id, k.draad, k.soort, Number(r.lastInsertRowid), iso(), e_);   // samen of niet: anders ging hij weg zonder labels
      }
      for (const k of etiket) hin.run(k.id, k.draad, k.soort, null, iso(), e_);
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    regelLog('gmail-ronde klaargezet ' + n + (etiket.length ? ', alleen labels ' + etiket.length : ''));
    labelTik().catch(function (e) { fout('gmail-ronde', e); });
    return { status: 200, j: { ok: true, gezet: n, gelabeld: etiket.length, al: al.length, stuur_na: na } };
  }
  function terug(ids) {
    const l = (Array.isArray(ids) ? ids : []).map(String).filter(function (x) { return ID_RE.test(x); }).slice(0, 100), d = open();
    let n = 0;
    for (const id of l) {
      const k = Number(d.prepare("UPDATE verzending SET status = 'teruggedraaid', klaar = ? WHERE gmail_id = ? AND status = 'wacht'").run(iso(), id).changes), h = laatsteHandeling(id);
      if (k) n++;
      else if (h && !h.verzending && ['zetten', 'gezet'].includes(h.status) && Date.parse(h.gemaakt) > nu() - BEDENK_MS) { startTerug(h, null, false); n++; }
    }
    veeg();
    if (n) { regelLog('gmail-ronde teruggedraaid ' + n); labelTik().catch(function (e) { fout('gmail-ronde', e); }); }
    return { status: 200, j: { ok: true, terug: n, te_laat: l.length - n } };
  }
  function zet(id, status, velden) {
    const k = Object.keys(velden || {}), d = open();
    return Number(d.prepare('UPDATE verzending SET status = ?, klaar = ?' + k.map(function (x) { return ', ' + x + ' = ?'; }).join('') + " WHERE id = ? AND status = 'bezig'").run(status, iso(), ...k.map(function (x) { return velden[x]; }), id).changes);
  }
  // ── labels (wv4947) ──
  async function roep(wf, body) {   // → { berichten } | { gezet: true } | { mislukt: 'reden' } | {} (onduidelijk: later opnieuw, de labelstap mag herhaald)
    let r = null;
    try { r = await io.stuur(wf, body); } catch (e) { fout('gmail-ronde', e); }
    const j = r && r.status === 200 && isObj(r.j) ? r.j : {};
    if (j.uitkomst === 'stand' && Array.isArray(j.berichten)) {
      const l = j.berichten.filter(function (b) { return isObj(b) && ID_RE.test(String(b.id)) && Array.isArray(b.heeft); }).map(function (b) { return { id: String(b.id), heeft: b.heeft.map(String).filter(function (k) { return SLEUTELS.includes(k); }) }; });
      return l.length === j.berichten.length ? { berichten: l } : {};
    }
    if (j.uitkomst === 'gezet') return { gezet: true, over: Array.isArray(j.overgeslagen) ? j.overgeslagen.map(String) : [] };
    if (j.uitkomst === 'mislukt') return { mislukt: kort(j.fout || 'Gmail weigerde', 140) };
    return {};
  }
  // Terug naar hoe het was. Nog niets gewijzigd (geen wijzig) = meteen klaar; anders doet labelStap het omgekeerde.
  function startTerug(h, reden, inbox) {
    labelNu.delete(h.draad);
    return Number(open().prepare(`UPDATE handeling SET status = CASE WHEN wijzig IS NULL THEN ? ELSE 'terug_zetten' END, pogingen = 0, volgende = NULL, terug_sinds = CASE WHEN wijzig IS NULL THEN NULL ELSE ? END,
      klaar = CASE WHEN wijzig IS NULL THEN ? ELSE NULL END, fout = ?, inbox_terug = ? WHERE id = ? AND status IN ('zetten','gezet')`).run(reden ? 'mislukt' : 'terug', iso(), iso(), reden || null, inbox ? 1 : 0, h.id).changes) === 1;
  }
  // Een verzending die niet (zeker) wegging: haar labels en archief gaan terug. Ook na een herstart: dit kijkt alleen naar de twee tabellen.
  function veeg() {
    const l = open().prepare("SELECT h.*, v.status vs, v.fout vf FROM handeling h JOIN verzending v ON v.id = h.verzending WHERE h.status IN ('zetten','gezet') AND v.status IN ('mislukt','onzeker','teruggedraaid')").all();
    for (const h of l) startTerug(h, h.vf || null, h.vs !== 'teruggedraaid' || !!h.vf);
    return l.length;
  }
  function labelMis(h, reden) {
    if (startTerug(h, reden, !!h.verzending) && h.verzending) open().prepare("UPDATE verzending SET status = 'teruggedraaid', klaar = ?, fout = ? WHERE id = ? AND status = 'wacht'").run(iso(), kort('niet verstuurd: labels niet gezet (' + reden + ')', 200), h.verzending);
    regelLog('gmail-ronde labels ' + h.soort + ' mislukt');
  }
  async function labelStap(id) {
    const d = open(), s = stand();
    let h = d.prepare('SELECT * FROM handeling WHERE id = ?').get(id);
    if (!h || !s.wf || (h.status === 'zetten' && !s.labels) || !['zetten', 'terug_zetten'].includes(h.status)) return;   // uitgezet: terugzetten mag nog, zetten niet
    const terug_ = h.status === 'terug_zetten', p = h.pogingen + 1;
    d.prepare('UPDATE handeling SET pogingen = ?, volgende = ? WHERE id = ?').run(p, iso(nu() + LABEL_WACHT_MS * (terug_ ? Math.min(p, 30) : 1)), id);
    const zet_ = function (status, reden) { labelNu.delete(h.draad); return Number(d.prepare('UPDATE handeling SET status = ?, klaar = ?, fout = COALESCE(?, fout) WHERE id = ? AND status = ?').run(status, iso(), reden || null, id, h.status).changes); };
    if (terug_) {
      const w = omkeer(lijst(h.wijzig), h.inbox_terug ? h.gmail_id : null), u = w.length ? await roep(s.wf, { opdracht: 'label_zet', gmail_id: h.gmail_id, thread_id: h.draad, wijzig: w }) : { gezet: true };
      if (u.gezet) { zet_('terug'); staat.label = 'ok'; }
      else if (Date.parse(h.terug_sinds) < nu() - LABEL_TERUG_MS) zet_('mislukt', u.mislukt || 'geen antwoord');
      else staat.label = u.mislukt || 'geen antwoord';
      return;
    }
    if (!h.wijzig) {
      const u = await roep(s.wf, { opdracht: 'label_stand', gmail_id: h.gmail_id, thread_id: h.draad });
      if (u.mislukt) return labelMis(h, u.mislukt);
      if (!u.berichten) { if (p >= LABEL_POGINGEN) labelMis(h, 'geen antwoord van Gmail'); return; }
      if (!u.berichten.some(function (b) { return b.id === h.gmail_id; })) return labelMis(h, 'de mail staat niet meer in Doktersmaten');
      const w = wijzigVan(h.soort, u.berichten, hoortBij(h));
      if (Number(d.prepare("UPDATE handeling SET voor = ?, wijzig = ? WHERE id = ? AND status = 'zetten' AND wijzig IS NULL").run(JSON.stringify(u.berichten), JSON.stringify(w), id).changes) !== 1) return;   // intussen teruggedraaid
      h = d.prepare('SELECT * FROM handeling WHERE id = ?').get(id);
    }
    const w = lijst(h.wijzig);
    const u = w.length ? await roep(s.wf, { opdracht: 'label_zet', gmail_id: h.gmail_id, thread_id: h.draad, wijzig: w }) : { gezet: true };
    if (u.gezet && u.over && u.over.includes(h.gmail_id)) labelMis(h, 'de mail staat niet meer in Doktersmaten');
    else if (u.gezet) { zet_('gezet'); staat.label = 'ok'; }   // teruggedraaid tijdens deze stap: zet_ doet niets en de volgende ronde keert om
    else if (u.mislukt || p >= LABEL_POGINGEN) { staat.label = u.mislukt || 'geen antwoord'; labelMis(h, u.mislukt || 'geen antwoord van Gmail'); }
  }
  /*
   * Welke berichten van dit gesprek horen zeker bij deze factuur? De mail zelf en dezelfde factuur nog eens (herinnering); en alleen als er geen andere factuur
   * in het gesprek zit ook de rest dat MailMan al zag (antwoorden, doorsturingen). Een bericht dat Socev nog niet kent of een stuk dat nog niet gelezen is
   * blijft dus altijd zoals het is, in de inbox (Codex diffronde MOET 1). Zo delen twee verschillende facturen ook nooit een bericht.
   */
  function gesprekStukken(draad) {
    return open().prepare('SELECT * FROM bericht WHERE draad = ?').all(draad).map(function (r) {
      const st = lijst(r.stukken).filter(function (s) { return s.factuur; });
      return { id: r.gmail_id, kan: !r.stukken || st.length > 0 || r.stroom === 'factuur' || r.stroom === 'verkoop', st, merk: new Set([...nummersVan(r, st), ...st.map(function (s) { return s.sha; }).filter(Boolean)]) };
    });
  }
  const zelfdeFactuur = function (a, b) { return !!a && !!b && Array.from(a.merk).some(function (m) { return b.merk.has(m); }); };
  // Elk factuurstuk van x is ook een stuk van ik: een mail met twee facturen hoort dus bij geen van beide (Codex ronde 2 MOET 2).
  const helemaalZelfde = function (x, ik) { return !!ik && x.st.length > 0 && x.st.every(function (s) { const n = s.nummer && bewijsNummer(s.nummer); return (s.sha && ik.merk.has(s.sha)) || (n && ik.merk.has(n)); }); };
  function hoortBij(h) {
    const l = gesprekStukken(h.draad), ik = l.find(function (x) { return x.id === h.gmail_id; }), uit = new Set([h.gmail_id]);
    let ander = false;
    for (const x of l) { if (x === ik || !x.kan) continue; if (helemaalZelfde(x, ik)) uit.add(x.id); else ander = true; }
    if (!ander) try { for (const b of io.draadLog(POSTVAK, h.draad) || []) if (!b.concept && (!heeftStuk(b) || l.some(function (x) { return x.id === b.gmail_id && !x.kan; }))) uit.add(b.gmail_id); } catch (e) { fout('gmail-ronde', e); }   // met een stuk alleen als dat gelezen is en geen factuur bleek
    return uit;
  }
  // Loopt er in dit gesprek nog een handeling (terug te draaien of onderweg) voor dezelfde factuur in een andere mail? Dan zouden ze elkaars labels raken.
  function botst(k, mee) {
    const l = open().prepare(`SELECT h.gmail_id id FROM handeling h LEFT JOIN verzending v ON v.id = h.verzending WHERE h.draad = ? AND h.gmail_id <> ? AND (h.status IN ('zetten','terug_zetten')
      OR (h.status = 'gezet' AND (v.status IN ('wacht','bezig') OR (h.verzending IS NULL AND h.gemaakt > ?))))`).all(k.draad, k.id, iso(nu() - BEDENK_MS)).map(function (x) { return x.id; }).concat(mee);
    if (!l.length) return false;
    const g = gesprekStukken(k.draad), ik = g.find(function (x) { return x.id === k.id; });
    return l.some(function (id) { const x = g.find(function (y) { return y.id === id; }); return !x || !ik || zelfdeFactuur(x, ik); });
  }
  async function labelTik() {   // één tegelijk: terugdraaien loopt nooit door een lopende zetstap heen
    if (labelBezig) { labelNog = true; return 0; }
    labelBezig = true;
    let n = 0;
    try {
      do {
        labelNog = false;
        veeg();
        for (const h of open().prepare("SELECT id FROM handeling WHERE status IN ('zetten','terug_zetten') AND (volgende IS NULL OR volgende <= ?) ORDER BY id LIMIT 40").all(iso())) { await labelStap(h.id); n++; }
        if (veeg()) labelNog = true;
      } while (labelNog);
    } finally { labelBezig = false; }
    return n;
  }
  // Eén voor één; de claim (wacht → bezig) is synchroon en gaat vóór de aanroep. Een rij die op bezig bleef staan (herstart) wordt onzeker.
  async function verzendTik() {
    if (stuurBezig) return 0;
    stuurBezig = true;
    let n = 0;
    try {
      const d = open();
      d.prepare("UPDATE verzending SET status = 'onzeker', klaar = ?, fout = 'afgebroken tijdens het versturen; kijk in Verzonden' WHERE status = 'bezig' AND claim_tijd < ?").run(iso(), iso(nu() - BEZIG_KWIJT_MS));
      // stond versturen een dag uit, dan is Davids klik te oud om alsnog uit te voeren
      d.prepare("UPDATE verzending SET status = 'teruggedraaid', klaar = ?, fout = 'verlopen: versturen stond uit' WHERE status = 'wacht' AND stuur_na < ?").run(iso(), iso(nu() - DAG));
      if (!d.prepare("SELECT 1 FROM verzending WHERE status = 'wacht' AND stuur_na <= ? LIMIT 1").get(iso())) return 0;
      if (!stand().aan) return 0;   // uitgezet: rijen blijven wachten, David kan ze terugdraaien
      oogst();
      for (const v of d.prepare("SELECT * FROM verzending WHERE status = 'wacht' AND stuur_na <= ? ORDER BY id LIMIT 10").all(iso())) {
        const s = stand();
        if (!s.aan) break;
        const h = handelingVan(v.id);
        if (h && h.status !== 'gezet') {   // eerst de labels, dan pas weg; lukt dat niet op tijd, dan gaat er niets weg en komt alles terug
          if (h.status === 'zetten' && Date.parse(v.stuur_na) > nu() - LABEL_LAAT_MS) continue;
          d.prepare("UPDATE verzending SET status = 'teruggedraaid', klaar = ?, fout = 'niet verstuurd: de labels konden niet op tijd gezet worden' WHERE id = ? AND status = 'wacht'").run(iso(), v.id);
          continue;
        }
        const alle = d.prepare('SELECT gmail_id, ontvangen FROM bericht WHERE draad = ?').all(v.draad), door = d.prepare('SELECT * FROM door WHERE draad = ? ORDER BY tijd').all(v.draad);
        const mijn = (koppelDoor(alle, door).get(v.gmail_id) || []).length > 0;
        if (Number(d.prepare("UPDATE verzending SET status = 'bezig', claim_tijd = ? WHERE id = ? AND status = 'wacht'").run(iso(), v.id).changes) !== 1) continue;
        if (mijn) { zet(v.id, 'al_doorgestuurd', { fout: null }); continue; }
        const st = lijst(v.stukken);
        // kwam er in de bedenktijd iets bij (via Facturen verstuurd, zelfde nummer uit een ander gesprek), dan terug naar de lijst in plaats van weg (MOET 6)
        const nuBeeld = beeld().find(function (x) { return x.r.gmail_id === v.gmail_id; }), zag = lijst(v.gezien).map(String);
        const erbij = nuBeeld ? nuBeeld.waar.find(function (w) { return !zag.includes(w.code); }) : { tekst: 'De mail staat niet meer in de ronde.' };
        if (erbij) { zet(v.id, 'teruggedraaid', { fout: kort('niet verstuurd: ' + erbij.tekst, 160) }); regelLog('gmail-ronde ' + v.doel + ' tegengehouden'); continue; }
        let r = null;
        // bekend = doorsturingen die aantoonbaar bij een ander stuk horen (uit de ronde) of die er al waren toen David op Verstuur drukte (hij zag de
        // waarschuwing). Elke andere in dit gesprek kan dit stuk zijn: dan houdt de workflow het tegen (al_doorgestuurd, nooit dubbel).
        const bekend = door.filter(function (x) { return (x.voor && x.voor !== v.gmail_id) || (!x.voor && x.tijd < v.gemaakt); });
        try { r = await io.stuur(s.wf, { opdracht: 'door', gmail_id: v.gmail_id, thread_id: v.draad, doel: v.doel, sha256_b64: st.map(function (x) { return x.sha_b64; }), bekend: bekend.map(function (x) { return x.gmail_id; }) }); }
        catch (e) { fout('gmail-ronde', e); r = null; }
        const j = r && isObj(r.j) ? r.j : {}, u = String(j.uitkomst || '');
        if (r && r.status === 200 && u === 'verstuurd' && ID_RE.test(String(j.verstuurd_id || ''))) {
          zet(v.id, 'verstuurd', { verstuurd_id: String(j.verstuurd_id), fout: null });
          d.prepare("INSERT INTO door (gmail_id, draad, tijd, doel, onderwerp, voor, bron) VALUES (?, ?, ?, ?, (SELECT onderwerp FROM bericht WHERE gmail_id = ?), ?, 'ronde') ON CONFLICT (gmail_id) DO UPDATE SET voor = excluded.voor, bron = 'ronde'")
            .run(String(j.verstuurd_id), v.draad, iso(), v.doel, v.gmail_id, v.gmail_id);
          n++;
        } else if (r && r.status === 200 && u === 'al_doorgestuurd') zet(v.id, 'al_doorgestuurd', { fout: null });
        else if (r && ((r.status === 200 && u === 'mislukt') || [400, 401, 404].includes(r.status))) zet(v.id, 'mislukt', { fout: kort(j.fout || 'HTTP ' + r.status, 160) });
        else zet(v.id, 'onzeker', { fout: 'geen duidelijk antwoord van Gmail; kijk in Verzonden of hij weg is' });
        regelLog('gmail-ronde ' + v.doel + ' uitkomst=' + (d.prepare('SELECT status FROM verzending WHERE id = ?').get(v.id) || {}).status);
      }
    } finally { try { veeg(); } catch (e) { fout('gmail-ronde', e); } stuurBezig = false; }
    return n;
  }

  // ── feiten naast een geopende mail: betaald, en "er zit geen document bij" ──
  let feitBezig = 0;
  const feitLoopt = new Set();
  function feiten(postvak, draad, stil) {   // stil = voor de lijst: geen extra mail lezen, alleen wat er al is
    const uit = { betaald: null, geen_document: false, bezig: false, basis: null, herinnering: null };
    const mm = postvak === ACCOUNT ? POSTVAK : 'gmail:david';
    let log = [];
    try { log = (io.draadLog(mm, draad) || []).filter(function (b) { return !b.concept; }); } catch (e) { fout('gmail-ronde', e); return uit; }
    const inn = log.filter(function (b) { return !b.uit && !ONZE.includes(b.afzender); }), laatste = inn[inn.length - 1];
    if (!laatste) return uit;
    const d = open(), nummers = new Set(), bedragen = new Set(), namen = new Set();
    const mf = d.prepare('SELECT * FROM mailfeit WHERE postvak = ? AND gmail_id = ?').get(postvak, laatste.gmail_id);
    let her = null;
    if (mf && (stil || !HER || mf.herinnering != null)) {
      if (HER && mf.herinnering && (!stil || postvak === ACCOUNT)) her = JSON.parse(mf.herinnering);
      uit.geen_document = !!mf.geen_document;
      for (const x of lijst(mf.bedragen)) bedragen.add(x);
      for (const x of lijst(mf.namen)) namen.add(x);
    } else if (!stil) {
      const k = postvak + ' ' + laatste.gmail_id;
      uit.bezig = feitLoopt.has(k) || feitBezig < 3;
      if (!feitLoopt.has(k) && feitBezig < 3) { feitLoopt.add(k); feitBezig++; leesFeit(postvak, laatste).catch(function (e) { fout('gmail-ronde', e); }).finally(function () { feitBezig--; setTimeout(function () { feitLoopt.delete(k); }, 60000).unref(); }); }
    }
    // Eén bericht is de basis: het nieuwste met een stuk of factuurnummer (Codex diffronde MOET 4: in een lange draad hoort elke factuur bij zijn eigen
    // mail). tijd = de eerste mail in dit gesprek met datzelfde stuk of nummer (een herinnering stuurt de factuur vaak nog eens mee).
    const stukVan = function (g) { if (postvak !== ACCOUNT) return []; const r = d.prepare('SELECT stukken FROM bericht WHERE gmail_id = ? AND draad = ?').get(g, draad); return r ? lijst(r.stukken) : []; };
    const sleutels = function (b) { return nummerInOnderwerp(b.onderwerp).concat(stukVan(b.gmail_id).flatMap(function (x) { return [x.sha, x.nummer && bewijsNummer(x.nummer)]; })).filter(Boolean); };
    const basis = inn.slice().reverse().find(function (b) { return b.bijlagen.length || nummerInOnderwerp(b.onderwerp).length; }) || laatste, bs = new Set(sleutels(basis));
    uit.basis = basis.gmail_id;
    const eerst = inn.find(function (b) { return b === basis || sleutels(b).some(function (x) { return bs.has(x); }); });
    const los = new Set(woorden(kaalOnderwerp(basis.onderwerp)));
    if (basis === laatste) for (const w of namen) los.add(w); else bedragen.clear();   // bedragen en woorden uit een latere vraag horen niet zeker bij dit stuk
    namen.clear();
    for (const n of nummerInOnderwerp(basis.onderwerp)) nummers.add(n);
    if (!isEigen(basis.afzender)) for (const w of woorden((basis.naam || '') + ' ' + domein(basis.afzender).split('.').slice(-2, -1).join(' '))) namen.add(w);
    for (const x of stukVan(basis.gmail_id)) {
      const n = x.nummer && bewijsNummer(x.nummer); if (n) nummers.add(n);
      if (Number.isSafeInteger(x.incl) && x.incl > 0) bedragen.add(x.incl);
      for (const c of x.bedragen || []) bedragen.add(c);
      for (const w of woorden(String(x.naam || '').replace(/[_.\d]+/g, ' '))) los.add(w);
    }
    try {
      const f = io.facturen();
      if (f) {
        const bronnen = postvak === ACCOUNT ? ['intake:gmail:groenhouten'] : ['verzamelpostvak', 'intake:gmail:david'];   // alleen wat Facturen uit dit postvak kreeg (MOET 3)
        for (const r of f.prepare(`SELECT f.nummer, f.incl, f.leverancier_naam FROM factuur f JOIN bericht b ON b.id = f.bericht JOIN bron r ON r.id = b.bron
            WHERE f.status <> 'geen_factuur' AND b.message_id = ? AND r.naam IN (${bronnen.map(function () { return '?'; }).join(',')})`).all(basis.gmail_id, ...bronnen)) {
          const n = r.nummer && bewijsNummer(r.nummer); if (n) nummers.add(n);
          if (Number.isSafeInteger(r.incl) && r.incl > 0) bedragen.add(r.incl);
          for (const w of woorden(r.leverancier_naam)) namen.add(w);
        }
        if (nummers.size || bedragen.size) {
          const t0 = Date.parse(eerst.ontvangen), dag = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
          const tx = f.prepare('SELECT boekdatum, bedrag_centen, tegenpartij_naam, omschrijving, kenmerk FROM bank_transactie WHERE verwijderd_op IS NULL AND bedrag_centen < 0 AND boekdatum BETWEEN ? AND ?').all(dag(t0 - 4 * DAG), dag(t0 + 120 * DAG));
          const b = betaaldUit({ nummers: Array.from(nummers), bedragen: Array.from(bedragen), namen: Array.from(namen), los: Array.from(los), tijd: eerst.ontvangen }, tx);
          if (b) uit.betaald = { tekst: 'Betaald op ' + dagKort(b.datum + 'T12:00:00Z') + ': ' + euro(b.centen) + (b.aan ? ', aan ' + b.aan : ''), datum: b.datum, bedrag: euro(b.centen) };
        }
        if (her) uit.herinnering = herStand(f, postvak, laatste, her, basis === laatste ? stukVan(laatste.gmail_id) : [], basis === laatste ? Array.from(bedragen) : [], basis === laatste ? Array.from(nummers) : [], namen, uit);
      }
    } catch (e) { fout('gmail-ronde', e); }
    return uit;
  }
  // De bankposten op Davids eigen rekeningen bij deze herinnering: op factuurnummer en op de naam van de afzender. Tien minuten bewaard in het geheugen; → { regels | null, loopt }
  const eigenKas = new Map();
  function eigenPosten(mail, nrs, van) {
    let c = eigenKas.get(mail.gmail_id);
    if (c && (c.loopt || nu() - c.t < 600000)) return c;
    const oud = c && c.regels || null, wie = woorden(mail.naam).concat(woorden(domein(mail.afzender).split('.').slice(-2, -1).join(' ')))[0], q = nrs.slice(0, 3).map(function (x) { return x.t; }).concat(wie || []);
    c = { t: nu(), regels: oud, loopt: true }; eigenKas.set(mail.gmail_id, c); if (eigenKas.size > 200) eigenKas.delete(eigenKas.keys().next().value);
    if (!q.length) { c.loopt = false; return c; }
    Promise.all(q.map(function (t) { return io.eigenBank(t, van); })).then(function (l) {
      if (l.some(function (x) { return !Array.isArray(x); })) throw new Error('bankposten niet te lezen');
      const zag = new Set();
      c.regels = l.flat().filter(function (p) { const k = p.nr != null ? String(p.nr) : JSON.stringify(p); return zag.has(k) ? false : zag.add(k); })
        .map(function (p) { return { boekdatum: String(p.datum || '').slice(0, 10), bedrag_centen: Math.round(Number(p.bedrag) * 100), tegenpartij_naam: p.tegenpartij || null, tegenpartij_iban: null, omschrijving: p.omschrijving || null, kenmerk: null }; })
        .filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x.boekdatum) && Number.isSafeInteger(x.bedrag_centen) && x.bedrag_centen !== 0; });
    }).catch(function (e) { c.regels = null; fout('gmail-ronde', e); }).finally(function () { c.loopt = false; c.t = nu(); });   // niet te lezen = niet na te gaan; oude posten tellen dan niet meer (Codex MOET: een storno van daarna zou onzichtbaar zijn)
    return c;
  }
  // wv5184: een leverancier herinnert; is die factuur betaald (gmail-herinnering.js)? Ook van vóór deze mail, maar dan alleen op factuurnummer. → { stand, tekst } | null
  function herStand(f, postvak, mail, her, stukken, bedragen, nummers0, namen0, uit) {
    const nr = new Map(), zet = function (n, t) { if (n && !nr.has(n)) nr.set(n, { n, t: String(t).slice(0, 30) }); }, bed = new Set(bedragen.concat(her.bedragen || [])), namen = new Set([...namen0, ...(her.woorden || []), ...woorden(mail.naam)]);
    for (const n of nummerInOnderwerp(mail.onderwerp)) zet(n, n);
    for (const x of her.nummers || []) zet(x.n, x.t);
    for (const n of nummers0) if (!nr.size) zet(n, n);
    for (const x of stukken) { zet(x.nummer && bewijsNummer(x.nummer), x.nummer); if (Number.isSafeInteger(x.incl) && x.incl > 0) bed.add(x.incl); }
    if (!isEigen(mail.afzender)) for (const w of woorden(domein(mail.afzender).split('.').slice(-2, -1).join(' '))) namen.add(w);
    const dag = function (ms) { return new Date(ms).toISOString().slice(0, 10); }, t0 = Date.parse(mail.ontvangen);
    const tx = f.prepare('SELECT boekdatum, bedrag_centen, tegenpartij_naam, tegenpartij_iban, omschrijving, kenmerk FROM bank_transactie WHERE verwijderd_op IS NULL AND boekdatum >= ?').all(dag(t0 - 400 * DAG));
    const fs_ = f.prepare("SELECT nummer, incl, leverancier_naam, betaalspoor, betaald_gezien_op, ingevoerd_op FROM factuur WHERE nummer IS NOT NULL AND status NOT IN ('geen_factuur','dubbel')").all();
    const b = f.prepare("SELECT min(laatste_invoer_op) op FROM rekening WHERE controle = 1 AND bank_formaat = 'bankluis'").get();
    let prive = null;   // in zijn eigen postvak ook de eigen rekeningen (bankluis, zoeken in wat er al is): 'ook' of, als dat nu niet lukt, 'niet'
    if (postvak !== ACCOUNT) {
      const e = io.eigenBank ? eigenPosten(mail, Array.from(nr.values()), dag(t0 - 400 * DAG)) : { regels: null };
      if (e.loopt && !e.regels) { uit.bezig = true; return null; }
      if (e.regels) tx.push(...e.regels); prive = e.regels ? 'ook' : 'niet';
    }
    const u = HER.zoek({ nummers: Array.from(nr.values()), bedragen: Array.from(bed), namen: Array.from(namen), tijd: mail.ontvangen }, tx, fs_, woorden);
    return u ? { stand: u.stand, mail: mail.gmail_id, datum: u.per.map(function (p) { return p.datum; }).filter(Boolean).sort().pop() || null, tekst: HER.zin(u, { dagKort, euro, bank: b && b.op || null, prive }) } : null;
  }
  // Een herinnering in de ronde: vooraf lezen, zodat de facturenlijst hetzelfde zegt als de mail zelf. Hooguit twee per tik.
  async function leesHerinneringen() {
    if (!HER) return;
    const l = open().prepare("SELECT b.gmail_id, b.draad, b.onderwerp, b.afzender, b.bijlagen FROM bericht b LEFT JOIN mailfeit m ON m.postvak = ? AND m.gmail_id = b.gmail_id WHERE b.weg IS NULL AND b.ontvangen >= ? AND m.herinnering IS NULL ORDER BY b.ontvangen DESC").all(ACCOUNT, iso(nu() - OUDER_MS))
      .filter(function (b) { return /herinner|aanmaning|reminder|sommatie|openstaand/i.test(b.onderwerp || ''); }).slice(0, 2);
    for (const b of l) try { await leesFeit(ACCOUNT, Object.assign({}, b, { bijlagen: lijst(b.bijlagen) })); } catch (e) { fout('gmail-ronde', e); return; }
  }
  async function leesFeit(postvak, b) {
    const m = await io.mail(b.gmail_id, postvak === ACCOUNT ? ACCOUNT : null);
    if (!m || typeof m !== 'object' || m.fout || String(m.id || '') !== b.gmail_id) throw new Error('mail niet te lezen');
    const t = String(m.tekst || '');
    const geen = !b.bijlagen.length && verwijstNaarBijlage(b.onderwerp, t);
    // Een herinnering wordt vaak doorgestuurd: dan staan nummer, bedrag en naam onder de kop van de doorsturing. Daarom de hele tekst, met de nummers uit het eigen deel voorop.
    let her = ''; if (HER && HER.isHerinnering(b.onderwerp, t)) { const n = HER.nummersIn(b.onderwerp + '\n' + eigenDeel(t), bewijsNummer); her = JSON.stringify({ nummers: n.length ? n : HER.nummersIn(t, bewijsNummer), bedragen: bedragenInTekst(t), woorden: woorden(t).slice(0, 200) }); }
    open().prepare('INSERT OR REPLACE INTO mailfeit (postvak, gmail_id, herinnering, geen_document, bedragen, namen, tijd) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(postvak, b.gmail_id, her, geen ? 1 : 0, JSON.stringify(bedragenInTekst(eigenDeel(t))), JSON.stringify(woorden(kaalOnderwerp(b.onderwerp) + ' ' + eigenDeel(t)).slice(0, 60)), iso());
  }

  // ── tik: overnemen, een paar stukken lezen, wat klaarstaat versturen (alleen als het aan staat) ──
  async function tik() {
    if (bezig) return { ok: true, stand: 'bezig' };
    bezig = true;
    try {
      staat.tik = iso();
      oogst();
      let n = 0;
      await leesHerinneringen();
      const te = teLezen();
      const door = te.length ? [] : teLezenDoor();   // eerst de lijst voor David, dan wat er al wegging, dan pas opnieuw lezen
      if (door.length) for (const x of door.slice(0, LEES_PER_TIK)) { if (!(await leesDoor(x))) break; n++; }
      else for (const r of (te.length ? te : herLezen()).slice(0, LEES_PER_TIK)) { if (!(await leesBericht(r))) break; n++; }
      return { ok: true, gelezen: n };
    } catch (e) { staat.fout = iso(); fout('gmail-ronde', e); return { ok: false }; }
    finally { bezig = false; }
  }
  function health() {
    try {
      const d = open(), t = {};
      for (const r of d.prepare('SELECT status, count(*) n FROM verzending GROUP BY 1').all()) t[r.status] = Number(r.n);
      const h = {}; for (const r of d.prepare('SELECT status, count(*) n FROM handeling GROUP BY 1').all()) h[r.status] = Number(r.n);
      return { versturen: stand().aan, labels: stand().labels, handeling: h, label_laatst: staat.label, open: aantal(), te_lezen: teLezen().length, te_lezen_door: teLezenDoor().length, verzending: t, laatste_tik: staat.tik, laatste_fout: staat.fout, luik: staat.luik };
    } catch (e) { return { fout: true }; }
  }
  return { handNaarExact, tik, oogst, ronde, aantal, draadRegel, overslaan, gezien, stuur, terug, verzendTik, labelTik, feiten, stand, health, _db: open, _leesBericht: leesBericht, _leesFeit: leesFeit };
}

module.exports = { maak, POSTVAK, ACCOUNT, REGISTER_RIJ, DOEL, BEDENK_MS, DAG_MAX, KLIK_MAX, bewijsNummer, nummerInOnderwerp, stukKenmerken, doelVoor, koppelDoor, eigenDeel, verwijstNaarBijlage, bedragenInTekst, woorden, betaaldUit, betaalwijs, wijzigVan, omkeer, HANDELING, SLEUTELS };
