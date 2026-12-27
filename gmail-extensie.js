'use strict';
/*
 * gmail-extensie.js — Socev in Gmail zelf: de pod-kant van de privé-extensie "Socev in Gmail" (wv4900; ontwerp + Codex-review GO-MET-WIJZIGINGEN:
 * vault "01_Ontwikkeling/Socev in Gmail - extensie - ontwerp (18-12-2026).md" § 4.4, § 5; David 19-12 00:33 "Ja, en bouw door tot ik het kan proberen").
 *
 * WAAROM. David werkt in Gmail zelf, niet in de Mail-app (6× geopend sinds 23-11, nooit een gesprek) en de Socev-labels (0× gebruikt). Nu komt
 * Socev naar Gmail: een eigen extensie op laptop en werk-pc toont naast een geopende mail een Socev-paneel (wat MailMan ervan vond, concept klaar),
 * vijf knoppen (Antwoord in mijn stem · Zoek uit · Todo · Naar Facturen · Naar Brain), Vraag Socev, en het merkje "concept klaar" in de lijst.
 *
 * VEILIG. De extensie is een eigen APPARAAT: hij maakt zelf een niet-exporteerbare P-256-sleutel en tekent elk verzoek zoals de app
 * (X-App-Binding v1, zelfde basis: methode, pad, tijd, nonce, sha256 van de body; appBindingCheck). Koppelen: de extensie vraagt een code aan
 * (getekend met de sleutel die hij aanmeldt), David bevestigt die code in de Socev-app met een verse vingerafdruk (appVersOk). Ontkoppelen in de
 * app = de sleutel telt niet meer. Verzoeken komen alleen binnen via app.socev.dev (Cloudflare Access met Davids inlog) en het poortgeheim van de
 * Function. De extensie stuurt alleen id's, het mailadres van de open mailbox, de knop en (bij Vraag Socev) Davids vraag; nooit mailinhoud. De pod
 * leest de draad zelf (de agent via het lees-luik). Er is geen route die verwijdert; labelen en archiveren alleen in Doktersmaten (gmail-ronde.js, vaste labels): Naar Facturen/Brain gaan via
 * MailMans bestaande keuze-tak (mailNaar), de rest via de bestaande opdrachtregistratie van gmail-opdracht.js (één opdracht per draad en knop).
 * POSTVAKKEN (wv4942, 0.2): een vaste lijst, Davids privé-Gmail en het gedeelde Doktersmaten; elk ander adres krijgt een nette melding. Het adres
 * zit in het getekende verzoek; elke stand, knop en opdracht hoort bij (postvak + draad), nooit bij het draad-id alleen. In Doktersmaten geen
 * Naar Facturen (dat gaat daar naar Exact) en wel de Doktersmaten-ronde (gmail-ronde.js): lijst, overslaan, en versturen/terug. Versturen
 * naar Exact is de enige route die iets naar buiten kan zetten en staat uit tot de registerrij doktersmaten-ronde aan is (gmail-ronde.js stand).
 * wv4947 (0.3): dezelfde route 'stuur' kan ook Davids vaste factuurlabels zetten en archiveren (handeling, alleen_label), onder dezelfde rij met "labels" in ruim.
 * VOORSTEL (wv4963, 0.4): 'draad' geeft bij een mail ook het voorstel van Socev (mail-voorstel.js) mee: één zin, stappen, id. Op Davids druk stuurt de extensie alleen dat id en zijn
 * aanvulling; de pod zoekt het voorstel zelf op, tekent zo nodig het stuk (pdf-teken.js) en start de agent. 'beeld' = de getekende bladzijde; 'post' en 'postterug' = het concept met
 * het getekende stuk versturen na 10 minuten (mail-post.js, uit tot Davids Ja op registerrij gmail-getekend-versturen).
 * BIJWERKEN + MEETSTAND (wv5050, 0.5): de extensie werkt zichzelf bij en meldt bij 'stand' zijn versie; bijgewerkt() is de controle voor de ene kaart waarop David hem met de hand herlaadt.
 * 'meting' = waar het lint boven de lijst in echte Gmail past en of aangevinkte rijen een gesprek-id geven: alleen woorden uit vaste lijsten en getallen (lint-meting.json), nooit inhoud.
 * LINT (wv5065, 0.6): 'lijst' geeft de regel boven de inbox (gmail-lijst.js); 'doe' brain werkt in beide postvakken en met terug: true draait hij Naar Brain/Naar Facturen terug zolang het label
 * er nog niet staat (mailman.js mailNaarTerug). 'draad' zegt in naar waar de mail al is of heen gaat.
 * SOCEV DEED (wv5071, 0.7): 'deed' geeft wat Socev met deze mail en vandaag deed (gmail-deed.js), per regel met wat er nog terug kan; 'draad' en 'lijst' geven alleen het getal mee. Terugdraaien
 * loopt over de routes die er al waren (terug, doe met terug, postterug): hier komt geen nieuwe schrijfweg bij.
 * OPEN VAK (wv5076, 0.8): 'doe' vraag gaat eerst door de poort gmail-vak.js (ziet alleen Davids zin): uitzoeken en klaarzetten start de bestaande vraag, de rest krijgt in 'vak' één zin en zo
 * mogelijk de knop waar hij zelf op drukt. 'draad' geeft bij een abonnement ook opzeggen (gmail-abonnement.js) en bij een beantwoorde vraag antwoord en kort.
 * VOORSTELLEN + NAAR BOEKHOUDER (wv5078, 0.9): 'draad' geeft voorstellen (hooguit twee, met korte knoptekst en zwak = geen kleur) en tip = de vaste knop die Socev verwacht (brain, facturen of
 * boekhouder), want wat al een knop heeft komt er niet nog eens naast; voorstel blijft het eerste, voor een extensie van voor 0.9. 'doe' boekhouder zet in Doktersmaten de bijlage als concept klaar
 * voor het vaste adres uit de instellingen (gmail-boekhouder.js); de extensie stuurt en krijgt geen adres.
 * OPEN VRAAG (wv5083, 0.10): wacht een concept op Davids ene antwoord, dan heeft de opdracht in 'draad' concept { vraag, keuzes, tekst, bronnen }. Zijn druk op een antwoord is 'doe' keuze (nr, keuze
 * = 0..2 of 'zo'); typt hij in het vak, dan kijkt de pod eerst of dat het antwoord is, en anders is het een gewone zin voor het vak.
 * CONCEPT WEG (wv5087, 0.12): 'doe' conceptweg haalt het eigen, niet aangeraakte concept van Socev weg (terug: true zet het binnen een dag terug; concept-weg.js); 'draad' heeft daarvoor concept_weg
 * { kan | her: concept-id }. Een id van de extensie telt alleen als het een concept van Socev is.
 * SNEL ANTWOORD (wv5107): bij 'draad' legt de pod het gesprek klaar (gmail-snel.js); een vraag uit het vak begint tegelijk met de poort. Stuurt de extensie stroom: true mee (bij 'doe' en 'draad'), dan
 * komt de stand meteen terug, met per lopende vraag fase, bezig en tussen, en volg_ms = over hoeveel tijd hij opnieuw mag vragen. Zonder stroom wacht de pod zelf even, zodat het antwoord er in één keer is.
 * SELECTIE + HET VAK DOET IETS (wv5109, 0.16): 'selectie' { doe: kijk | zet | keuze | stop | terug | gezien } is één druk op meer aangevinkte mails (gmail-rij.js: wachtrij, hooguit 25 mails, 2 agents tegelijk);
 * 'lijst' geeft in klussen hoe het ermee staat. Stuurt de extensie bij een vraag doen: true mee en staat vak-doen.json aan, dan voert code uit wat Davids woorden dekken (gmail-vak.js plan, gmail-doe.js); heeft
 * Socev een vraag, dan staan de knoppen op de pod en komt alleen het nummer terug ('doe' vakkeuze). 'doe' stop breekt een lopende opdracht af.
 * VOORTAAN (wv5190, 0.18): 'doe' voortaan { naar } of een zin met "voortaan" (de extensie stuurt dan afspraak: true mee) geeft de afspraak uitgeschreven terug met Zet aan en Nee (vakkeuze); 'doe' afspraakstop
 * { nr } stopt er een, ook vanuit de lijst. 'deed' geeft in afspraken wat er loopt.
 * Niets wordt naar David toe gefilterd: het paneel toont wat MailMan weet, ook bij mogelijk medische mail.
 *
 * PUUR waar het kan: socevRegel, codeMaak, codeSchoon, schoonAccount. Alles naar buiten via io (server-delen/gmail-extensie.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const VAK = require('./gmail-vak.js'), ABO_VRAAG = require('./gmail-abonnement.js').VRAAG;   // wv5076

const ID_RE = /^[0-9a-f]{12,24}$/;
const EXT_RE = /^[a-f0-9]{16}$/;
const CODE_TEKENS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', CODE_LEN = 6;
const AANVRAAG_MS = 10 * 60000, CODE_POGINGEN = 5, MAX_EXT = 4, MERKJES_MAX = 100, LAATST_SCHRIJF_MS = 10 * 60000;
const DOKTERSMATEN = 'doktersmaten@hapleusden.nl';
const POSTVAK_KNOPPEN = { prive: ['antwoord', 'zoekuit', 'todo', 'facturen', 'brain', 'vraag', 'voorstel'], doktersmaten: ['antwoord', 'zoekuit', 'todo', 'brain', 'vraag', 'voorstel', 'boekhouder'] };
const KLUS_KNOP = { antwoord: 'antwoord', brain: 'brain', facturen: 'facturen', vraag: 'vraag' };   // wv5109: wat er met meer mails tegelijk kan
const RONDE_SOORTEN = ['ronde', 'overslaan', 'stuur', 'terug'];
const VERSIE_RE = /^\d{1,5}(\.\d{1,5}){1,3}$/, ZELF_VANAF = [0, 5, 0];   // vanaf 0.5.0 werkt de extensie zichzelf bij
const BIJ_STAND = ['gelijk', 'half', 'stuk', 'vast', 'onderweg', 'bezig', 'slaapt'];   // lib/bijwerken.js in de extensie
const MEET_SOORT = ['inbox', 'label', 'zoeken', 'tabblad', 'overig'], MEET_PLEK = ['boven-main', 'in-main', 'boven-lijst', 'na-balk'];
const MEET_WEG = ['gescrold', 'opgegeven', 'onzichtbaar', 'weggehaald'];   // wv5071: waarom het lint na een minuut niet meer stond
const MEET_REDEN = ['ok', 'onzichtbaar', 'hoogte', 'smal', 'buiten-beeld', 'over-de-balk', 'te-laag', 'balk-schuift', 'bedekt', 'lijst-smaller', 'lijst-schuift-anders', 'duwt-onderaan', 'fout', 'komt-niet-terug'];
const KNOPPEN = { antwoord: 'antwoord', zoekuit: 'zoek_uit', todo: 'todo', vraag: 'vraag', facturen: 'facturen', brain: 'brain', voorstel: 'voorstel', boekhouder: 'boekhouder' };
// 'zoek dieper' na een snel antwoord: dezelfde vraag nog eens, nu door de volledige agent (een minuut of twee)
const DIEPER = /^\s*(?:(?:zoek|kijk|ga|graag|even|nog|iets|dit)\s+)*(?:verder|dieper|grondiger|beter)(?:\s+(?:zoeken|kijken|uitzoeken))?\s*[.!?]*\s*$/i;
const WACHT_DOE = 12000, WACHT_DRAAD = 6000, VOLG_MS = 700, VERDER_MS = 2500;   // wv5107
const ZEKER_MIN = 60;   // wv5078: daaronder krijgt een voorstel geen kleur

// Wat MailMan van een draad vond (mailman.mailLaag), in één regel voor het paneel. Geen inhoud: alleen laag, reden en detail.
const REDEN_TEKST = {
  'jij actie_mogelijk': 'voor jou: hier kun je iets mee',
  'jij vraagt_actie': 'voor jou: vraagt iets van je',
  'jij socev_weet_het_niet': 'voor jou: Socev weet het niet zeker',
  'jij persoonlijk': 'voor jou: persoonlijk',
  'jij slotje': 'voor jou (mogelijk medisch)',
  'socev facturen': 'gaat naar Facturen',
  'socev second_brain': 'staat in de Brain',
  'weg nieuwsbrief': 'kan weg: nieuwsbrief',
  'weg geen_actie': 'kan weg: geen actie nodig',
  'weg systeemmelding': 'kan weg: systeemmelding',
  'weg regel': 'kan weg: vaste regel',
  'weg vaste_regel': 'kan weg: vaste regel',
  'weg jouw_keuze': 'kan weg: jouw keuze'
};
const LAAG_TEKST = { jij: 'voor jou', socev: 'doet Socev', weg: 'kan weg' };
function socevRegel(l) {
  if (!l || typeof l !== 'object') return null;
  let t = REDEN_TEKST[String(l.laag) + ' ' + String(l.reden)] || LAAG_TEKST[l.laag] || 'gezien';
  if (l.laag === 'socev' && l.reden === 'facturen' && l.detail === 'is_betaald') t = 'staat in Facturen: betaald';
  if (l.app_wacht) t = l.app_wacht === 'facturen' ? 'onderweg naar Facturen' : 'onderweg naar de Brain';
  if (l.afgehandeld && l.laag === 'jij') t += ' · afgehandeld';
  if (l.bezig) t += ' · MailMan is er nog mee bezig';
  return { tekst: t, laag: l.laag || null, reden: l.reden || null, slot: !!l.slot, inbox: l.inbox == null ? null : !!l.inbox };
}
function codeMaak(rnd) {
  const b = rnd(CODE_LEN);
  let c = '';
  for (let i = 0; i < CODE_LEN; i++) c += CODE_TEKENS[b[i] % CODE_TEKENS.length];
  return c;
}
function codeSchoon(c) { return String(c == null ? '' : c).toUpperCase().replace(/[\s-]+/g, '').slice(0, 20); }
function schoonAccount(a) { const s = String(a == null ? '' : a).trim().toLowerCase(); return /^[^@\s]{1,64}@[^@\s]{1,190}$/.test(s) ? s : ''; }
function kort(s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

function zelfBij(v) {   // werkt deze versie zichzelf bij?
  if (!VERSIE_RE.test(String(v || ''))) return false;
  const x = String(v).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== ZELF_VANAF[i]) return (x[i] || 0) > ZELF_VANAF[i];
  return true;
}
// De uitslag van een meting (plek.js in de extensie) → alleen bekende woorden en begrensde getallen, of null. Alles wat we niet kennen valt weg.
function meetSchoon(m) {
  if (!isObj(m)) return null;
  const getal = function (x) { return Number.isInteger(x) && Math.abs(x) < 20000 ? x : null; };
  if (m.wat === 'klik') return typeof m.goed === 'boolean' ? { wat: 'klik', goed: m.goed } : null;
  if (m.wat === 'tijd') {   // wv5106: hoe snel staat het er in zijn eigen Gmail (ms; mediaan en traagste van tien mails), en schoof de balk onder Gmails knoppenbalk (onder, px)
    const uit = { wat: 'tijd', kopie: m.kopie === true };
    for (const k of ['n', 'teken', 'teken_max', 'pod', 'pod_max', 'eerst', 'onder']) uit[k] = getal(m[k]);
    return uit.n === null || uit.teken === null ? null : uit;
  }
  if (m.wat === 'selectie') {
    const uit = { wat: 'selectie' };
    for (const k of ['rijen', 'met_id', 'vinkjes', 'gekozen', 'gekozen_id', 'uniek']) { uit[k] = getal(m[k]); if (uit[k] === null) return null; }
    return uit;
  }
  if (m.wat !== 'plek' || !MEET_SOORT.includes(m.soort) || !Array.isArray(m.uit) || !m.uit.length || m.uit.length > MEET_PLEK.length) return null;
  const l = [];
  for (const x of m.uit) {
    if (!isObj(x) || !MEET_PLEK.includes(x.plek) || !MEET_REDEN.includes(x.reden)) return null;
    l.push({ plek: x.plek, reden: x.reden, breed: getal(x.breed), schuift: getal(x.schuift), onderbalk: getal(x.onderbalk) });
  }
  return { wat: 'plek', soort: m.soort, leeg: m.leeg === true, balk: m.balk === true, dicht: getal(m.dicht), hoog: getal(m.hoog), breed: getal(m.breed), blijft: typeof m.blijft === 'boolean' ? m.blijft : null, weg: MEET_WEG.includes(m.weg) ? m.weg : null, uit: l };
}

/*
 * o = { dir, ronde (gmail-ronde.js maak(), of null), prive (adres van Davids privé-Gmail), nu(), rnd(n) → bytes, io: {
 *   sleutel(jwk) → {x, y}|null, check(req, sessieAchtig, lichaam) → {u, r}, gelijk(a, b), beschrijf(req) → 'Chrome op Windows',
 *   laag(draad) → mailLaag-regel|null, laatste(draad) → gmail_id|null, conceptOpen(draden) → Set, naar / naarTerug({draad, naar, postvak, bericht}) → {status, j},
 *   naarStand({draad, postvak}) → { brain, facturen, terug, factuur, kent }, lijst (gmail-lijst.js: stand, vergeet) of niets, deed (gmail-deed.js: toon, tel) of niets, wacht (gmail-lintwacht.js: tel) of niets,
 *   voorstel (mail-voorstel.js: toon, vind) of null, rij(postvak, draad, nr) → voorstelrij|null, beeld(nr) → Buffer|null, post (mail-post.js) of null,
 *   daad (gmail-doe.js) en wachtrij (gmail-rij.js) of niets, stop(pv, draad, nr), leestNiet(pv, draad) → bool (wv5109),
 *   snel (gmail-snel.js: legStraks, vooruit, wacht) of niets, concept (gmail-concept.js: kies, typ) of niets, conceptWeg (concept-weg.js: stand, weg, terug) of niets, boekhouder (gmail-boekhouder.js: stand, druk, adres) of niets, vak (gmail-vak.js: weeg) of niets, abonnement (gmail-abonnement.js: toon) of niets, knop(x) → Promise<{status, j}>, stand(draad) → [...] , fout(soort, e) } }
 */
function maak(o) {
  o = o || {};
  const io = o.io || {};
  const nu = typeof o.nu === 'function' ? o.nu : Date.now;
  const rnd = typeof o.rnd === 'function' ? o.rnd : function (n) { return crypto.randomBytes(n); };
  const fout = typeof io.fout === 'function' ? io.fout : function () {};
  const prive = schoonAccount(o.prive) || 'd.schaap@gmail.com';
  const postvakken = { [prive]: 'prive', [DOKTERSMATEN]: 'doktersmaten' };
  const ronde = o.ronde || null;
  const bestand = path.join(o.dir, 'extensies.json');
  let reg = null;
  const laatstDraad = new Map();   // wv5107: extensie → { draad, t }: alleen bij herhaald kijken naar dezelfde mail even op het antwoord wachten, nooit bij het openen
  const sessies = new Map();   // id → { binding: {x, y} } (appBindingCheck bewaart er zijn KeyObject op, niet opsombaar)

  function lees() {
    if (reg) return reg;
    let j = null;
    try { j = JSON.parse(fs.readFileSync(bestand, 'utf8')); } catch (e) { if (!e || e.code !== 'ENOENT') throw new Error('extensies.json onleesbaar'); }
    reg = isObj(j) && j.versie === 1 && Array.isArray(j.extensies) ? j : { versie: 1, extensies: [], aanvraag: null };
    if (!('aanvraag' in reg)) reg.aanvraag = null;
    return reg;
  }
  function bewaar() {
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const tmp = bestand + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(reg, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, bestand);
  }
  function aanvraag() {
    const r = lees(), a = r.aanvraag;
    if (a && !(Date.parse(a.tot) > nu())) { r.aanvraag = null; bewaar(); return null; }
    return a;
  }
  function sessie(id, k) {
    let s = sessies.get(id);
    if (!s || s.binding.x !== k.x || s.binding.y !== k.y) { s = { binding: { x: k.x, y: k.y } }; sessies.set(id, s); }
    return s;
  }
  /*
   * wv5050: welke versie draait er? Elke stand noemt hem; paneel = de versie waarmee de knoppen in een Gmail-tabblad zelf draaien (na Opnieuw laden staat daar nog de oude tot David ververst). Op schijf bij een andere versie of eens per tien minuten: gezien_op is ook het bewijs voor de kaart (bijgewerkt).
   */
  function versieZet(e, d) {
    if (!VERSIE_RE.test(String(d.versie || ''))) return;
    const bij = BIJ_STAND.includes(d.bijwerken) ? d.bijwerken : null, t = new Date(nu()).toISOString();
    if (e.versie === d.versie && e.bij === bij && (d.paneel !== true || e.paneel === d.versie) && nu() - Date.parse(e.versie_op || 0) < LAATST_SCHRIJF_MS) return;
    e.versie = String(d.versie); e.versie_op = t; e.bij = bij; if (d.paneel === true) e.paneel = e.versie;
    try { bewaar(); } catch (x) { fout('gmail-ext', x); }
  }
  // Voor de kaart "één keer opnieuw laden" (vj-controle.js, koppeling gmail-extensie): pas goed als elke gekoppelde extensie een versie meldt die zichzelf bijwerkt. t = de oudste daarvan.
  function bijgewerkt() {
    const l = lees().extensies, goed = l.filter(function (e) { return zelfBij(e.versie) && e.paneel === e.versie && Date.parse(e.versie_op) > 0; });
    if (!l.length) return { laatste_meting: null };
    if (goed.length < l.length) return { laatste_meting: { t: new Date(nu()).toISOString(), uitkomst: 'mist ' + (l.length - goed.length) + ' van ' + l.length } };
    return { laatste_meting: { t: goed.map(function (e) { return e.versie_op; }).sort()[0], uitkomst: 'goed' } };
  }
  const meetBestand = path.join(o.dir, 'lint-meting.json');
  function meting(d, id, pv) {
    const m = meetSchoon(d.meting);
    if (!m) return weiger(400, 'onbekende meting', 'gmail-ext meting vorm');
    let j = null;
    try { j = JSON.parse(fs.readFileSync(meetBestand, 'utf8')); } catch (e) { j = null; }
    if (!isObj(j) || !Array.isArray(j.metingen)) j = { versie: 1, metingen: [] };
    const e = lees().extensies.find(function (x) { return x.id === id; }), v = VERSIE_RE.test(String(d.versie || '')) ? String(d.versie) : e && e.versie || null;
    const r = Object.assign({ postvak: pv, ext: id.slice(0, 6), versie: v, op: new Date(nu()).toISOString() }, m);
    const sleutel = function (x) { return [x.ext, x.postvak, x.wat, x.soort, x.leeg, x.goed, x.wat === 'selectie' ? x.gekozen > 1 : ''].join('|'); };
    j.metingen = j.metingen.filter(function (x) { return isObj(x) && sleutel(x) !== sleutel(r); }).concat(r).slice(-120);   // de nieuwste per soort lijst
    const tmp = meetBestand + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(j, null, 1), { mode: 0o600 }); fs.renameSync(tmp, meetBestand);
    return { status: 200, j: { ok: true }, stil: true, apparaat: id };
  }
  function extUit(e) { return { id: e.id, naam: e.naam, systeem: e.systeem, sinds: e.sinds, laatst: e.laatst || null }; }
  function weiger(status, tekst, reden, extra) { return { status, j: Object.assign({ ok: false, fout: tekst }, extra || {}), reden }; }
  function bindingWeiger(b) { return weiger(401, 'de extensie tekende het verzoek niet goed; herlaad Gmail', 'gmail-ext binding ' + (b.u === 'fout' ? b.r : b.u), { binding: b.u === 'fout' ? b.r : 'ontbreekt' }); }

  // ── Extensie-kant (geen app-sessie; de eigen sleutel is het bewijs) ──
  async function ext(req, soort, d, lichaam) {
    d = isObj(d) ? d : {};
    if (soort === 'koppel') return koppelAanvraag(req, d, lichaam);
    const id = String(d.ext || '');
    if (!EXT_RE.test(id)) return weiger(400, 'onbekende extensie', 'gmail-ext id');
    const r = lees();
    const e = r.extensies.find(function (x) { return x.id === id; });
    const a = e ? null : aanvraag();
    const open = a && io.gelijk(a.id, id) ? a : null;
    if (!e && !open) return weiger(403, 'deze extensie is niet (meer) gekoppeld; koppel opnieuw', 'gmail-ext niet gekoppeld', { koppel: true });
    const b = io.check(req, sessie(id, e || open), lichaam);
    if (b.u !== 'ok') return bindingWeiger(b);
    if (soort === 'stand') {
      if (e) versieZet(e, d);
      if (e) return { status: 200, j: { ok: true, gekoppeld: true, naam: e.naam, prive: prive, postvakken: Object.keys(postvakken) }, stil: true, apparaat: id };
      return { status: 200, j: { ok: true, gekoppeld: false, wacht: true, code: open.code, tot: open.tot }, stil: true, apparaat: id };
    }
    if (!e) return weiger(403, 'bevestig eerst de code in de Socev-app', 'gmail-ext wacht op koppelen', { koppel: true, code: open.code });
    if (!e.laatst || nu() - Date.parse(e.laatst) > LAATST_SCHRIJF_MS) { e.laatst = new Date(nu()).toISOString(); try { bewaar(); } catch (x) { fout('gmail-ext', x); } }
    const account = schoonAccount(d.account);
    const pv = account && Object.prototype.hasOwnProperty.call(postvakken, account) ? postvakken[account] : null;
    if (!pv) return { status: 200, j: { ok: true, bekend: false, melding: account ? 'Deze mailbox kent Socev (nog) niet; het Socev-paneel werkt in ' + Object.keys(postvakken).join(' en ') + '.' : 'Socev kan niet zien welke mailbox dit is; herlaad Gmail.' }, stil: soort !== 'doe', apparaat: id, reden: 'gmail-ext ' + soort + ' andere mailbox' };
    const tel = function (ms) { if (io.wacht) try { io.wacht.tel(id.slice(0, 6), pv, soort, e.versie || null, ms); } catch (x) { fout('gmail-lintwacht', x); } };   // wv5075: alleen aantallen, voor de vraag of het lint er nog staat
    if (soort === 'merkjes') { tel(); return merkjes(d, id, pv); }
    if (soort === 'lijst') { const t0 = Date.now(), u = await lijst(id, pv); tel(Date.now() - t0); return u; }
    if (soort === 'meting') { try { return meting(d, id, pv); } catch (x) { fout('gmail-ext', x); return weiger(500, 'fout op de pod', 'gmail-ext meting fout'); } }
    if (RONDE_SOORTEN.includes(soort)) return rondeRoute(soort, d, id, pv);
    if (soort === 'deed') return deed(d, id, pv);
    if (soort === 'selectie') return selectie(d, id, pv);
    if (soort === 'doe' && d.knop === 'afspraakstop') return afspraakStop(d, id, pv);   // wv5190: ook vanuit de lijst, dus zonder gesprek
    const draad = String(d.draad || '');
    if (!ID_RE.test(draad)) return weiger(400, 'geen gesprek', 'gmail-ext draad');
    const ber = ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null;
    if (soort === 'draad') tel();
    if (soort === 'draad' && io.snel) try { const vorig = laatstDraad.get(id); laatstDraad.set(id, { draad, t: nu() }); io.snel.legStraks(id, pv, draad, ber); if (d.stroom !== true && vorig && vorig.draad === draad && nu() - vorig.t < 60000) await io.snel.wacht(snelBezig(draad, pv), WACHT_DRAAD); } catch (x) { fout('gmail-snel', x); }
    if (soort === 'draad') return { status: 200, j: draadStand(draad, pv, ber), apparaat: id, reden: 'gmail-ext draad' };
    if (soort === 'beeld') return beeld(d, draad, id, pv);
    if (soort === 'post' || soort === 'postterug') return post(soort, d, draad, id, pv, ber);
    if (soort === 'doe') return doe(d, draad, id, pv);
    return weiger(404, 'onbekend', 'gmail-ext soort');
  }
  function koppelAanvraag(req, d, lichaam) {
    const k = io.sleutel(d.sleutel);
    if (!k) return weiger(400, 'ongeldige sleutel', 'gmail-ext koppel sleutel');
    const r = lees();
    const al = r.extensies.find(function (x) { return x.x === k.x && x.y === k.y; });
    const a = aanvraag();
    const id = al ? al.id : a && a.x === k.x && a.y === k.y ? a.id : crypto.randomBytes(8).toString('hex');
    const b = io.check(req, sessie(id, k), lichaam);   // bewijs dat de aanvrager de geheime helft heeft
    if (b.u !== 'ok') return bindingWeiger(b);
    if (al) return { status: 200, j: { ok: true, ext: al.id, gekoppeld: true }, reden: 'gmail-ext koppel al' };
    if (a && a.id === id) return { status: 200, j: { ok: true, ext: id, gekoppeld: false, code: a.code, tot: a.tot }, reden: 'gmail-ext koppel loopt' };
    if (r.extensies.length >= MAX_EXT) return weiger(409, 'er zijn al ' + MAX_EXT + ' Gmail-extensies gekoppeld; ontkoppel er een in de Socev-app (Instellingen › Apparaten)', 'gmail-ext vol');
    const n = { id, x: k.x, y: k.y, code: codeMaak(rnd), naam: kort(d.naam, 60) || 'Gmail-extensie', systeem: kort(io.beschrijf(req), 60),
      sinds: new Date(nu()).toISOString(), tot: new Date(nu() + AANVRAAG_MS).toISOString(), pogingen: 0 };
    r.aanvraag = n;   // één open aanvraag tegelijk; een nieuwe vervangt de vorige (alleen David komt door Access)
    bewaar();
    return { status: 200, j: { ok: true, ext: id, gekoppeld: false, code: n.code, tot: n.tot }, reden: 'gmail-ext koppel nieuw (' + n.systeem + ')', apparaat: id };
  }
  // wv4942: de Doktersmaten-ronde; alleen in dat postvak. Alleen id's, bestemming en waarschuwingscodes komen binnen, nooit een adres of tekst.
  function rondeRoute(soort, d, id, pv) {
    if (pv !== 'doktersmaten') return weiger(400, 'de ronde is er alleen in Doktersmaten', 'gmail-ext ronde postvak');
    if (!ronde) return weiger(404, 'de Doktersmaten-ronde zit niet in deze versie van de pod', 'gmail-ext ronde ontbreekt');
    let u;
    try {
      if (soort === 'ronde') return { status: 200, j: ronde.ronde(), apparaat: id, reden: 'gmail-ext ronde' };
      if (soort === 'overslaan' && d.gezien === true) u = ronde.gezien(String(d.id || ''));   // wv4947: "Gezien" bij een mail die niet (zeker) wegging
      else if (soort === 'overslaan') u = ronde.overslaan(String(d.id || ''), d.weg !== false);
      else if (soort === 'stuur') u = ronde.stuur(d.stukken, id);
      else u = ronde.terug(d.ids);
    } catch (e) { fout('gmail-ext', e); return weiger(500, 'fout op de pod; er is niets verstuurd', 'gmail-ext ' + soort + ' fout'); }
    let na = null;
    try { na = ronde.ronde(); } catch (e) { fout('gmail-ext', e); }
    return { status: u.status, j: Object.assign({}, u.j, na ? { ronde: na } : {}, ID_RE.test(String(d.draad || '')) ? { draad: draadStand(String(d.draad), pv, null) } : {}), apparaat: id, reden: 'gmail-ext ' + soort + (u.status >= 300 ? ' ' + u.status : '') + (u.j.gezet != null ? ' ' + u.j.gezet : '') + (u.j.gelabeld ? ' labels ' + u.j.gelabeld : '') };
  }
  function isWeg(pv, draad) { if (!io.conceptWeg) return false; try { return io.conceptWeg.isWeg(pv, draad); } catch (e) { fout('concept-weg', e); return false; } }   // wv5087: MailMan merkt pas na een kwartier dat het concept weg is
  function conceptIn(draad, pv) { return pv === 'prive' ? io.conceptOpen([draad]).has(draad) && !isWeg(pv, draad) : false; }
  function naarStand(draad, pv) { if (typeof io.naarStand !== 'function') return null; try { return io.naarStand({ draad, postvak: pv }); } catch (e) { fout('gmail-ext', e); return null; } }
  // wv5065: de regel boven de inbox (gmail-lijst.js): per postvak de lijstjes met hun mails; alleen lezen
  async function lijst(id, pv) {
    if (!io.lijst) return weiger(404, 'de lijstjes zitten niet in deze versie van de pod', 'gmail-ext lijst ontbreekt');
    let u;
    try { u = await io.lijst.stand(pv); } catch (e) { fout('gmail-ext', e); return weiger(500, 'Socev kon de lijstjes niet ophalen', 'gmail-ext lijst fout'); }
    return { status: 200, j: Object.assign({ ok: true, bekend: true, postvak: pv, deed: deedTel(pv, null) }, u, io.wachtrij ? { selectie: true, klussen: klussen(pv) } : {}), stil: true, apparaat: id };
  }
  // wv5071: wat Socev deed; draad = de open mail (leeg = de lijst). Alleen lezen.
  function deed(d, id, pv) {
    if (!io.deed) return weiger(404, 'Socev deed zit niet in deze versie van de pod', 'gmail-ext deed ontbreekt');
    const draad = d.draad == null ? null : String(d.draad);
    if (draad !== null && !ID_RE.test(draad)) return weiger(400, 'geen gesprek', 'gmail-ext draad');
    try { return { status: 200, j: Object.assign({ ok: true, bekend: true, postvak: pv, draad: draad, afspraken: afspraken(pv) }, io.deed.toon(pv, draad)), stil: true, apparaat: id }; }
    catch (e) { fout('gmail-ext', e); return weiger(500, 'Socev kon zijn logboeken niet lezen', 'gmail-ext deed fout'); }
  }
  // ── wv5190: voortaan altijd bij deze afzender (mailman.js AFSPRAAK, gmail-doe.js voortaan) ──
  function voortaanKan(pv) { return io.afspraken && kanDoen() ? pv === 'prive' ? ['brain', 'facturen', 'nieuwsbrief', 'overig'] : ['brain', 'nieuwsbrief', 'overig'] : []; }
  function afspraken(pv) { if (!io.afspraken) return []; try { return io.afspraken.lijst(pv); } catch (e) { fout('gmail-doe', e); return null; } }   // null = niet te lezen: dan zegt het lint dat
  function afspraakStop(d, id, pv) {
    if (!io.afspraken) return weiger(404, 'dit zit niet in deze versie van de pod', 'gmail-ext afspraak ontbreekt');
    let u; try { u = io.afspraken.stop({ postvak: pv, id: d.nr }, 'gmail ' + id); } catch (e) { fout('gmail-doe', e); return weiger(500, 'fout op de pod; de afspraak loopt nog', 'gmail-ext afspraakstop fout'); }
    return { status: u.status, j: Object.assign({}, u.j, { afspraken: afspraken(pv) }), apparaat: id, reden: 'gmail-ext doe afspraakstop' + (u.status >= 300 ? ' ' + u.status : '') };
  }
  // ── wv5109: meer aangevinkte mails tegelijk ──
  function klussen(pv) { try { return io.wachtrij.stand(pv); } catch (e) { fout('gmail-rij', e); return []; } }
  const kanDoen = function () { try { return !!(io.daad && io.daad.aan()); } catch (e) { fout('gmail-doe', e); return false; } };
  let exacten = { t: 0, m: new Map() };   // gesprek → mail in de ronde, vijf tellen bewaard: bij 25 mails anders 25 keer hetzelfde uitrekenen
  function exactIds() { if (nu() - exacten.t > 5000) { const m = new Map(); if (ronde) try { for (const x of ronde.ronde().lijst) if (x.kan) m.set(x.draad, x.id); } catch (e) { fout('gmail-ronde', e); } exacten = { t: nu(), m }; } return exacten.m; }
  // Kan deze mail mee met de knop? true, of in één zin waarom niet
  function kijkDraad(pv, draad) {
    const st = io.stand(draad, pv) || [], n = naarStand(draad, pv) || {}, ex = pv === 'doktersmaten' ? exactIds().get(draad) || null : null, waar = function (v, naam) { return v === 'in' ? 'staat al in ' + naam : v ? 'gaat al naar ' + naam : true; };
    const bezig = st.some(function (y) { return ['antwoord', 'voorstel'].includes(y.soort) && ['wacht', 'loopt', 'vraag'].includes(y.status); }), heeft = conceptIn(draad, pv) || st.some(function (y) { return ['antwoord', 'voorstel'].includes(y.soort) && y.status === 'concept'; });
    let niet = false; try { niet = !!(io.leestNiet && io.leestNiet(pv, draad)); } catch (e) { fout('gmail-ext', e); }
    return { concept: heeft ? 'er staat al een concept' : bezig ? 'Socev is er al mee bezig' : ex ? 'factuur voor Exact' : niet ? 'afzender leest geen antwoord' : true, brain: waar(n.brain, 'Brain'), facturen: waar(n.facturen, 'Facturen'), factuur: !!n.factuur, exact: ex };
  }
  // Eén mail uit de wachtrij: precies de weg van een druk in de open mail. o = { act } | { antwoord, aanvulling } | { vraag, weging, meer }
  async function rijDoe(pv, draad, ber, o) {
    if (o.act) { const a = o.act, u = ['brain', 'facturen'].includes(a.k) && io.daad ? (a.k === 'facturen' && pv !== 'prive' ? { ok: false, zeg: 'niet vanuit dit postvak' } : io.daad.naar(pv, draad, ber, a.k)) : await io.daad.voer(pv, draad, ber, a, { zin: o.zin }); return { ok: u.ok === true, zeg: u.zeg, fout: u.zeg, over: u.al === true }; }
    let u;
    if (o.antwoord) u = await doe({ knop: 'antwoord', bericht: ber, aanvulling: o.aanvulling || '' }, draad, null, pv, { klus: o.klus });
    else { let gid = null; try { gid = io.laatste(draad, pv); } catch (e) { gid = null; } u = await io.knop({ postvak: pv, soort: 'vraag', draad, gmail_id: gid || ber || draad, bericht: gid || null, ziet: ber, vraag: o.vraag, concept_al: conceptIn(draad, pv), weging: o.weging, meer: o.meer, klus: o.klus }); }
    if (u.status === 429) return { ok: false, vol: true, fout: u.j.fout };
    if (u.status >= 300 || !u.j || !u.j.ok) return { ok: false, fout: u.j && u.j.fout || 'niet gelukt' };
    if (u.j.al === 'concept') return { ok: true, over: true, zeg: 'er staat al een concept' };
    return { ok: true, opdracht: u.j.opdracht && u.j.opdracht.rij || null, zeg: null };
  }
  const klusSleutel = function (s, x) { return crypto.createHash('sha256').update(String(s) + '\n' + x).digest('hex').slice(0, 32); };
  // Zet één of meer klussen klaar en begin meteen; → antwoord voor het lint
  function klusZet(pv, d, l, sleutel) {
    const uit = []; let r = null;
    for (const x of l) { r = io.wachtrij.zet({ pv, stukken: x.stukken || d.stukken, soort: x.soort, opdracht: x.opdracht, zin: x.zin || null, sleutel: klusSleutel(sleutel, x.soort + JSON.stringify(x.opdracht)), zeker: d.zeker === true }); if (!r.j.ok) break; uit.push(r); }
    io.wachtrij.pomp();
    return { r: r, goed: uit };
  }
  async function selectie(d, id, pv) {
    if (!io.wachtrij) return weiger(404, 'meer mails tegelijk zit niet in deze versie van de pod', 'gmail-ext selectie ontbreekt');
    const wat = String(d.doe || ''), klaar = function (u, extra) { if (io.lijst) io.lijst.vergeet(pv); return { status: u.status, j: Object.assign({}, u.j, extra || {}, { klussen: klussen(pv) }), apparaat: id, reden: 'gmail-ext selectie ' + wat.replace(/[^a-z]/g, '').slice(0, 10) + (u.status >= 300 ? ' ' + u.status : '') }; };
    try {
      if (wat === 'kijk') return { status: 200, j: Object.assign({ ok: true, bekend: true, postvak: pv, vak: kanDoen() }, io.wachtrij.kijk(pv, d.stukken)), stil: true, apparaat: id };
      if (wat === 'stop') return klaar(io.wachtrij.stop(pv, d.klus));
      if (wat === 'terug') return klaar(io.wachtrij.terug(pv, d.klus));
      if (wat === 'gezien') return klaar(io.wachtrij.gezien(pv, d.klus));
      if (!/^[0-9a-f]{16,64}$/.test(String(d.sleutel || '')) && wat !== 'keuze') return weiger(400, 'onbekende druk', 'gmail-ext selectie sleutel');
      if (wat === 'keuze') {
        const zelfde = io.daad ? io.daad.vraagStukken(pv, 'selectie', d.nr) : null, ids = function (l) { return (Array.isArray(l) ? l : []).map(function (x) { return String(x && x.draad || ''); }).sort().join(); };
        if (zelfde && ids(zelfde) !== ids(d.stukken)) return klaar({ status: 409, j: { ok: false, fout: 'je vinkte intussen andere mails aan; typ het nog eens' } });   // Codex MOET: de vraag hoort bij precies deze mails
        const k = io.daad ? io.daad.vraagKies(pv, 'selectie', d.nr, d.keuze) : { fout: 'dit kan hier niet' };
        if (k.fout) return klaar({ status: k.al ? 200 : 409, j: { ok: !!k.al, al: !!k.al, fout: k.fout } });
        if (!k.keuze.acts.length) return klaar({ status: 200, j: { ok: true, vak: { zeg: 'Goed, er gebeurt niets', knop: null, goed: true } } });
        let st = k.stukken || []; if (k.keuze.deel === 'facturen') { const f = new Set(io.wachtrij.kijk(pv, st).facturen.draden); st = st.filter(function (x) { return f.has(x.draad); }); }
        const z = klusZet(pv, { stukken: st, zeker: true }, k.keuze.acts.map(function (a) { return { soort: a.k, opdracht: { act: a }, zin: k.zin }; }), 'keuze ' + d.nr);
        return klaar(z.goed.length ? z.goed[0] : z.r);
      }
      if (wat !== 'zet') return weiger(400, 'onbekend', 'gmail-ext selectie soort');
      const knop = KLUS_KNOP[String(d.knop || '')], n = Array.isArray(d.stukken) ? d.stukken.length : 0;
      if (!knop || !n) return weiger(400, !n ? 'vink eerst mails aan' : 'onbekende knop', 'gmail-ext selectie knop');
      if (knop === 'facturen' && pv !== 'prive') return weiger(400, 'vanuit dit postvak gaat er niets naar Facturen', 'gmail-ext selectie facturen');
      if (knop !== 'vraag') return klaar(klusZet(pv, d, [{ soort: knop, opdracht: knop === 'antwoord' ? { antwoord: true } : { act: { k: knop } } }], d.sleutel).r);
      return await selectieVraag(d, pv, n, klaar);
    } catch (e) { fout('gmail-rij', e); return weiger(500, 'fout op de pod; kijk in het lint wat er al begon', 'gmail-ext selectie fout'); }
  }
  // Wat hij in het vak boven de lijst typte: dezelfde poort als in de open mail, over alle aangevinkte mails
  async function selectieVraag(d, pv, n, klaar) {
    const zin = String(d.vraag || '').trim().slice(0, 1000), R = require('./gmail-rij.js');
    if (!zin) return klaar({ status: 400, j: { ok: false, fout: 'typ eerst wat er moet gebeuren' } });
    if (!kanDoen() || !io.vak) return klaar({ status: 409, j: { ok: false, fout: 'het vak voor meer mails staat nog uit' } });
    if (n > R.MAX) return klaar({ status: 400, j: { ok: false, fout: 'hooguit ' + R.MAX + ' mails tegelijk; vink er minder aan' } });
    if (n > R.VRAAG_BOVEN && d.zeker !== true) return klaar({ status: 409, j: { ok: false, bevestig: true, n: n, fout: 'dat zijn ' + n + ' mails' } });
    const st = d.stukken.map(function (x) { return { draad: String(x && x.draad || ''), bericht: x && x.bericht || null }; }).filter(function (x) { return ID_RE.test(x.draad); });
    const k = await io.vak.weeg2(zin, n), p = VAK.plan(zin, k, { postvak: pv, n: n, facturen: /factu/i.test(zin) ? io.wachtrij.kijk(pv, st).facturen.n : 0, nu: nu() }), zegt = [], l = [];
    let knop = null, vraag = null;
    for (const a of p.acts.concat(p.vraag ? p.vraag.keuzes.flatMap(function (x) { return x.acts; }) : [])) if (a.k === 'ronde') { zegt.push('Naar Exact gaat met de lijst: kijk ze na en druk op Stuur'); knop = 'ronde'; break; } else if (a.k === 'terugdraaien') { zegt.push('Terugdraaien staat bij Socev deed'); knop = 'deed'; break; }
    if (!knop) { for (const a of p.acts) l.push({ soort: a.k, opdracht: { act: a }, zin: zin }); if (p.vraag) vraag = io.daad.vraagZet(pv, 'selectie', p.vraag, zin, st); }
    const w = { postvak: pv, knoppen: POSTVAK_KNOPPEN[pv], factuur: false, n: n, voortaan: d.afspraak === true && voortaanKan(pv).length > 0 }, weging = { doen: p.doen, zelf: p.zelf, zin: p.zin, door: k.door, gedaan: p.acts.map(function (a) { return a.k === 'ronde' ? 'exact' : a.k; }) };
    if (p.doen.length === 1 && p.doen[0] === 'concept') l.push({ soort: 'antwoord', opdracht: { antwoord: true, aanvulling: zin }, zin: zin });   // dezelfde weg als Zoek en maak concept, met zijn zin erbij
    else if (p.doen.length && p.samen && st.length > 1) l.push({ soort: 'vraag', stukken: st.slice(0, 1), opdracht: { vraag: zin, weging: weging, meer: st.slice(1).map(function (x) { return x.draad; }) }, zin: zin });
    else if (p.doen.length) l.push({ soort: 'vraag', opdracht: { vraag: zin, weging: weging }, zin: zin });
    for (const x of p.zelf.slice(0, 2)) { const y = VAK.antwoord(x, w); if (y) zegt.push(y.zeg); }
    if (!l.length && !vraag && !zegt.length) zegt.push(VAK.antwoord(null, w).zeg);
    const z = l.length ? klusZet(pv, Object.assign({}, d, { stukken: st, zeker: true }), l, d.sleutel) : null, mis = z && !z.r.j.ok ? z.r : null;
    if (vraag) zegt.push(vraag.zeg); if (z && z.goed[0] && z.goed[0].j.zeg) zegt.push(z.goed[0].j.zeg);
    const vak = zegt.length || vraag ? { zeg: zegt.join('. '), knop: knop, nr: vraag ? vraag.nr : null, keuzes: vraag ? vraag.keuzes : null } : null;
    if (mis) return klaar(mis, vak && { vak: vak });
    return klaar({ status: 200, j: Object.assign({ ok: true, klus: z && z.goed[0] ? z.goed[0].j.klus || null : null }, vak ? { vak: vak } : {}) });
  }
  function deedTel(pv, draad) { if (!io.deed) return null; try { return io.deed.tel(pv, draad); } catch (e) { fout('gmail-ext', e); return null; } }
  function factuurKnop(draad, pv) { if (!ronde || pv !== 'doktersmaten') return false; try { const x = ronde.draadRegel(draad); return !!(x && x.hoofd && !x.hoofd.twijfel); } catch (e) { fout('gmail-ext', e); return false; } }
  // wv5076: gaat de mail over een doorlopend abonnement (gmail-abonnement.js)? Dan biedt het lint aan uit te zoeken hoe hij het opzegt; niet als die vraag hier al gesteld is. null = wordt gelezen.
  function abo(draad, pv, ber, st) {
    if (!io.abonnement || st.some(function (y) { return y.soort === 'vraag' && y.vraag === ABO_VRAAG && y.status !== 'mislukt' && y.status !== 'opgegeven'; })) return false;
    try { return io.abonnement.toon(pv, draad, ber); } catch (e) { fout('gmail-ext', e); return false; }
  }
  function snelBezig(draad, pv) { return (io.stand(draad, pv) || []).filter(function (y) { return y.soort === 'vraag' && y.fase && y.fase !== 'verder'; }).map(function (y) { return y.nr; }); }   // wv5107
  function draadStand(draad, pv, ber) {
    let l = null, c = false, st = [], f = null;
    if (pv === 'prive') try { l = io.laag(draad); } catch (e) { fout('gmail-ext', e); }
    try { c = conceptIn(draad, pv); } catch (e) { fout('gmail-ext', e); }
    try { st = io.stand(draad, pv) || []; } catch (e) { fout('gmail-ext', e); }
    if (ronde) try { f = ronde.feiten(pv, draad); } catch (e) { fout('gmail-ext', e); }
    let x = null;
    if (ronde && pv === 'doktersmaten') try { x = ronde.draadRegel(draad); } catch (e) { fout('gmail-ext', e); }
    if (st.some(function (x) { return x.soort === 'antwoord' && x.status === 'concept'; })) c = true;
    const n = naarStand(draad, pv); let v = { voorstellen: [], tip: null, antwoord: null, bezig: false }, ps = null, bh = null;
    if (pv === 'doktersmaten' && io.boekhouder) try { bh = io.boekhouder.stand(draad); } catch (e) { fout('gmail-boekhouder', e); }
    try { v = voorstelVoor(draad, pv, ber, x, st, c, n, bh); } catch (e) { fout('gmail-ext', e); }
    // wv5132: raadt het lijstje "Maak concept" aan en is er geen eigen voorstel, dan krijgt de vaste knop dezelfde kleur (zin = waarom de mail op hem wacht)
    if (!v.antwoord && !v.bezig && !v.tip && !v.voorstellen.length && !c && !st.some(function (y) { return y.status === 'wacht' || y.status === 'loopt' || y.status === 'vraag'; }) && !(x && x.hoofd && !x.hoofd.twijfel) && io.lijst && io.lijst.advies)
      try { const a = io.lijst.advies(pv, draad); if (a && a.doe === 'antwoord' && a.zin && (!ber || !a.bericht || a.bericht === ber)) v.antwoord = { zin: a.zin, hoofd: true, waarom: null, los: true }; } catch (e) { fout('gmail-lijst', e); }
    const vr = st.find(function (y) { return y.soort === 'voorstel' && y.stuk; });
    if (vr && io.post) try { ps = io.post.stand(pv, io.rij(pv, draad, vr.nr)); } catch (e) { fout('gmail-ext', e); }
    if (st.some(function (y) { return y.soort === 'voorstel' && y.status === 'concept'; })) c = true;
    const ab = abo(draad, pv, ber, st); let cw = null;
    if (io.conceptWeg) try { const s = io.conceptWeg.stand(pv, draad); cw = s && s.kan && (c || (bh && bh.stand === 'concept')) && !(io.lijst && io.lijst.conceptNog && io.lijst.conceptNog(pv, draad, s.gemaakt) === false) ? Object.assign({ kan: s.kan }, s.onzeker ? { onzeker: s.onzeker } : {}) : s && s.her ? { her: s.her, op: s.weg } : null; } catch (e) { fout('concept-weg', e); }
    return { ok: true, bekend: true, postvak: pv, volg_ms: st.some(function (y) { return y.soort === 'vraag' && y.fase && y.fase !== 'verder'; }) ? VOLG_MS : st.some(function (y) { return y.fase === 'verder'; }) ? VERDER_MS : null, knoppen: POSTVAK_KNOPPEN[pv], voortaan: voortaanKan(pv), draad, opzeggen: ab === true ? { zin: 'Uitzoeken hoe ik dit opzeg', vraag: ABO_VRAAG } : null, socev: socevRegel(l), concept: c, concept_weg: cw, opdrachten: st, voorstel: v.bezig ? { bezig: true } : v.voorstellen[0] || null, voorstellen: v.voorstellen, tip: v.tip, antwoord: v.antwoord, boekhouder: bh && !bh.leest ? bh : null, post: ps,
      naar: n, deed: deedTel(pv, draad), betaald: f && f.betaald || null, herinnering: f && f.herinnering || null, geen_document: !!(f && f.geen_document), feiten_bezig: !!(f && f.bezig) || ab === null || !!(bh && bh.leest), exact: x };
  }
  /*
   * wv4963/wv5078: de voorstellen bij deze mail → { voorstellen: [hooguit 2], tip: { knop, zin, waarom } | null, bezig }. Niet bij een factuur in Doktersmaten (daar blijft de afwerking voorop),
   * niet als dit voorstel al uitgevoerd wordt of is, en niet als er al een concept staat of een antwoord loopt en het voorstel ook maar een antwoord is. Bij tekenen blijft het staan, met
   * concept_al (dan past er geen tweede concept bij). Staat er in het lint al een vaste knop voor, dan wordt het een tip: die knop krijgt kleur, er komt geen tweede knop.
   * wv5132: ook een antwoord. Twee knoppen die allebei een concept maken gaven verschillende uitkomsten; nu is er alleen Zoek en maak concept, en die neemt het voorstel mee (doe). antwoord = { zin, hoofd, waarom }.
   */
  function voorstelVoor(draad, pv, ber, exact, st, concept, n, bh) {
    const uit = { voorstellen: [], tip: null, antwoord: null, bezig: false };
    if (!io.voorstel || (exact && exact.hoofd && !exact.hoofd.twijfel)) return uit;
    const r = io.voorstel.toon(pv, draad, ber); if (!r) return uit;
    if (r.bezig) return Object.assign(uit, { bezig: true });
    const loopt = function (y) { return y.status === 'wacht' || y.status === 'loopt' || y.status === 'vraag'; }, goed = function (y) { return y.status !== 'mislukt' && y.status !== 'opgegeven'; };
    r.lijst.forEach(function (v, i) {
      const zwak = !(v.zeker >= ZEKER_MIN), tip = function (knop) { if (i === 0 && !zwak) uit.tip = { knop, zin: v.zin, waarom: r.gewoonte || null }; };   // alleen het waarschijnlijkste krijgt kleur
      if (st.some(function (y) { return y.soort === 'voorstel' && y.voorstel === v.id && goed(y); })) return;
      if (v.soort === 'brain') { if (!n || !n.brain) tip('brain'); return; }
      if (v.soort === 'facturen') { if (pv === 'prive' && (!n || !n.facturen)) tip('facturen'); return; }
      if (v.soort === 'boekhouder' && pv === 'doktersmaten') { if (bh && bh.stand === 'kan') tip('boekhouder'); return; }
      if (v.soort === 'boekhouder' && !(io.boekhouder && io.boekhouder.adres(true))) return;
      if (v.soort === 'antwoord') { if (!concept && !st.some(function (y) { return y.soort === 'antwoord' && loopt(y); })) uit.antwoord = { zin: v.zin, hoofd: i === 0 && !zwak, waarom: r.gewoonte || null }; return; }
      if ((v.soort === 'taak' || v.soort === 'herinner') && st.some(function (y) { return y.soort === 'todo' && y.status !== 'mislukt'; })) return;
      if (v.soort === 'uitzoeken' && st.some(function (y) { return y.soort === 'zoek_uit' && y.status !== 'mislukt'; })) return;
      uit.voorstellen.push(Object.assign({}, v, { concept_al: concept, zwak: zwak || i > 0, waarom: r.gewoonte || null }));
    });
    return uit;
  }
  // Het voorstel "antwoord" bij deze mail, of een kaal antwoord als David alleen iets bijtypte; null = de gewone knop (ook als er al een concept of een antwoord loopt: die weg zegt dat zelf)
  async function antwoordMet(draad, pv, ber, aanvulling) {
    const kaal = aanvulling ? { id: crypto.createHash('sha256').update(pv + '\n' + draad + '\n' + (ber || '')).digest('hex').slice(0, 16), soort: 'antwoord', zin: 'Zoek en maak concept', stappen: [], bijlage: null, gmail_id: ber } : null;   // wat hij typte gaat altijd mee, ook als het voorstel niet te lezen is (Codex MOET)
    try {
      const st = io.stand(draad, pv) || [];
      if (conceptIn(draad, pv) || st.some(function (y) { return ['antwoord', 'voorstel'].includes(y.soort) && y.status === 'concept'; }) || st.some(function (y) { return y.soort === 'antwoord' && ['wacht', 'loopt', 'vraag'].includes(y.status); })) return null;
      const r = io.voorstel ? io.voorstel.toon(pv, draad, ber) : null, l = r && !r.bezig && (r.lijst || []).find(function (y) { return y.soort === 'antwoord'; }), v = l ? io.voorstel.vind(pv, draad, l.id, ber) : null;
      if (v && (await io.voorstel.vers(pv, draad, v)).ok) return v;   // kwam er intussen een nieuwer bericht, dan geldt de zin niet meer en leest Socev gewoon het hele gesprek
      return kaal;
    } catch (e) { fout('gmail-ext', e); return kaal; }
  }
  async function beeld(d, draad, id, pv) {   // de getekende bladzijde, alleen van een rij uit dit gesprek; met voorstel (wv5184) de bladzijde vóór het tekenen, met de plek van de handtekening
    if (d.voorstel) {
      const v = io.voorstel && io.voorstel.vind(pv, draad, String(d.voorstel), ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null);
      let k = null; if (v && v.soort === 'teken' && v.bijlage_sha && io.voorbeeld) try { k = await io.voorbeeld(pv, v.bijlage_mail, v.bijlage, v.bijlage_sha); } catch (e) { fout('pdf-teken', e); }
      return k ? { status: 200, j: { ok: true, voorstel: v.id, pagina: k.pagina, paginas: k.paginas, kaders: k.kaders, png: k.png.toString('base64') }, apparaat: id, reden: 'gmail-ext voorbeeld' } : weiger(404, 'de bladzijde is nu niet te tonen', 'gmail-ext voorbeeld weg');
    }
    const r = io.rij ? io.rij(pv, draad, d.nr) : null, b = r && r.stuk ? io.beeld(r.nr) : null;
    if (!b) return weiger(404, 'het beeld is er niet (meer)', 'gmail-ext beeld weg');
    return { status: 200, j: { ok: true, nr: r.nr, naam: r.stuk.naam, pagina: r.stuk.pagina, png: b.toString('base64') }, apparaat: id, reden: 'gmail-ext beeld' };
  }
  async function post(soort, d, draad, id, pv, ber) {
    if (!io.post) return weiger(404, 'versturen zit niet in deze versie van de pod', 'gmail-ext post ontbreekt');
    let u;
    try { u = soort === 'post' ? await io.post.druk(pv, draad, d.nr) : io.post.terug(draad, d.id); } catch (e) { fout('gmail-ext', e); return weiger(500, 'fout op de pod; er is niets verstuurd', 'gmail-ext post fout'); }
    return { status: u.status, j: Object.assign({}, u.j, { draad: draadStand(draad, pv, ber) }), apparaat: id, reden: 'gmail-ext ' + soort + (u.status >= 300 ? ' ' + u.status : '') };
  }
  // Een terugvraag of uitkomst van het vak, zoals het lint hem toont (wv5109)
  function vakUit(pv, draad, u, zin) { const v = u.vraag ? io.daad.vraagZet(pv, draad, u.vraag, zin) : null; return { zeg: [u.zeg, v && v.zeg].filter(Boolean).join('. '), knop: v ? null : u.knop || null, goed: !v && !!u.goed, nr: v ? v.nr : null, keuzes: v ? v.keuzes : null, afspraak: v ? v.afspraak || null : null }; }
  async function doe(d, draad, id, pv, x_) {
    if (d.knop === 'stop' || d.knop === 'vakkeuze' || d.knop === 'vakterug' || d.knop === 'voortaan') {   // wv5109
      const ber = ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null; let u;
      try {
        if (d.knop === 'stop') u = io.stop ? io.stop(pv, draad, d.nr) : { status: 404, j: { ok: false, fout: 'stoppen zit niet in deze versie van de pod' } };
        else if (!io.daad) return weiger(404, 'dit zit niet in deze versie van de pod', 'gmail-ext vak ontbreekt');
        else if (d.knop === 'voortaan') { const a = await io.daad.alles(pv, draad, ber, [{ k: 'voortaan', naar: String(d.naar || '') }], { ext: id }); u = { status: 200, j: { ok: true, vak: vakUit(pv, draad, a, null) } }; }   // wv5190: achter de drie puntjes; er gaat nog niets aan
        else if (d.knop === 'vakterug') u = await io.daad.taakTerug(pv, draad, d.nr);
        else {
          const k = io.daad.vraagKies(pv, draad, d.nr, d.keuze);
          if (k.fout) u = { status: k.al ? 200 : 409, j: { ok: !!k.al, al: !!k.al, fout: k.fout } };
          else if (!k.keuze.acts.length) u = { status: 200, j: { ok: true, vak: { zeg: 'Goed, er gebeurt niets', knop: null, goed: true } } };
          else { const a = await io.daad.alles(pv, draad, ber, k.keuze.acts, { zin: k.zin, keuze: true, ext: id }); u = { status: 200, j: { ok: true, vak: vakUit(pv, draad, a, k.zin) } }; }
        }
      } catch (e) { fout('gmail-doe', e); return weiger(500, 'fout op de pod; kijk bij Socev deed wat er gebeurde', 'gmail-ext ' + d.knop + ' fout'); }
      if (io.lijst) io.lijst.vergeet(pv);
      return { status: u.status, j: Object.assign({}, u.j, { draad: draadStand(draad, pv, ber) }), apparaat: id, reden: 'gmail-ext doe ' + d.knop + (u.status >= 300 ? ' ' + u.status : '') };
    }
    if (d.knop === 'keuze') {   // wv5083
      let k; try { k = io.concept ? io.concept.kies(pv, draad, d.nr, d.keuze, ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null) : { status: 404, j: { ok: false, fout: 'dit zit niet in deze versie van de pod' } }; } catch (e) { fout('gmail-concept', e); return weiger(500, 'fout op de pod; er staat niets klaar', 'gmail-ext keuze fout'); }
      if (io.lijst) io.lijst.vergeet(pv);
      return { status: k.status, j: Object.assign({}, k.j, { draad: draadStand(draad, pv, ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null) }), apparaat: id, reden: 'gmail-ext doe keuze' + (k.status >= 300 ? ' ' + k.status : '') };
    }
    if (d.knop === 'hoeftniet') {   // wv5089: het kruisje in Wacht op jou; alleen de regel, nooit de mail
      let h; try { h = io.lijst && io.lijst.hoeftNiet ? io.lijst.hoeftNiet(pv, draad, String(d.bericht || ''), d.terug === true) : { ok: false }; } catch (e) { fout('gmail-lijst', e); return weiger(500, 'fout op de pod; de regel staat er nog', 'gmail-ext hoeftniet fout'); }
      return h && h.ok ? { status: 200, j: { ok: true, al: !!h.al }, apparaat: id, reden: 'gmail-ext doe hoeftniet' + (d.terug === true ? ' terug' : '') } : weiger(400, 'die regel kan niet weg', 'gmail-ext hoeftniet');
    }
    if (d.knop === 'conceptweg') {   // wv5087: Terugdraaien of Terugzetten bij een concept van Socev; de pod zoekt het concept zelf op, in het postvak waar het staat
      const cid = String(d.concept || ''), ber = ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null; let w;
      try {
        if (!io.conceptWeg) return weiger(404, 'dit zit niet in deze versie van de pod', 'gmail-ext conceptweg ontbreekt');
        const waar = d.postvak === 'prive' || d.postvak === 'doktersmaten' ? d.postvak : pv;   // een concept aan de boekhouder kan in het andere postvak staan
        w = d.terug === true ? await io.conceptWeg.terug(waar, cid) : await io.conceptWeg.weg(waar, cid);
        if (io.lijst) { io.lijst.vergeet(pv); if (waar !== pv) io.lijst.vergeet(waar); }
      } catch (e) { fout('concept-weg', e); return weiger(500, 'fout op de pod; kijk onder de mail of het concept er staat', 'gmail-ext conceptweg fout'); }
      return { status: w.status, j: Object.assign({}, w.j, { draad: draadStand(draad, pv, ber) }), apparaat: id, reden: 'gmail-ext doe conceptweg' + (d.terug === true ? ' terug' : '') + (w.status >= 300 ? ' ' + (w.j.reden || w.status) : '') };
    }
    let knop = KNOPPEN[String(d.knop || '')];
    if (!knop) return weiger(400, 'onbekende knop', 'gmail-ext knop');
    if (!POSTVAK_KNOPPEN[pv].includes(String(d.knop))) return weiger(400, 'die knop is er niet in deze mailbox', 'gmail-ext knop postvak');
    let r;
    const ber = ID_RE.test(String(d.bericht || '')) ? String(d.bericht) : null;
    let v = null;
    if (knop === 'voorstel') {
      v = io.voorstel ? io.voorstel.vind(pv, draad, String(d.voorstel || ''), ber) : null;
      if (!v) return { status: 409, j: { ok: false, fout: 'er kwam iets nieuws binnen; kijk even naar het nieuwe voorstel', draad: draadStand(draad, pv, ber) }, apparaat: id, reden: 'gmail-ext voorstel verouderd' };
    }
    // wv5132: Zoek en maak concept is de enige knop voor een antwoord. Las Socev al wat er te antwoorden valt, of typte David er iets bij, dan gaat dat mee (zelfde weg als het voorstel); anders blijft het de kale knop.
    let av = null;
    if (knop === 'antwoord') {
      av = await antwoordMet(draad, pv, ber, String(d.aanvulling || '').trim());
      if (av) knop = 'voorstel';
    }
    if (v) {   // rechtstreeks in Gmail: is dit nog het nieuwste bericht?
      const nu_ = await io.voorstel.vers(pv, draad, v);
      if (v.soort === 'boekhouder') { v.adres = io.boekhouder ? io.boekhouder.adres(pv === 'prive') : null; if (!v.adres) return { status: 409, j: { ok: false, fout: 'er staat geen vast adres van de boekhouder in Facturen', draad: draadStand(draad, pv, ber) }, apparaat: id, reden: 'gmail-ext voorstel geen adres' }; }   // uit de instellingen, nooit uit de mail
      if (!nu_.ok) return { status: 409, j: { ok: false, fout: nu_.fout, draad: draadStand(draad, pv, ber) }, apparaat: id, reden: 'gmail-ext voorstel ' + (nu_.verouderd ? 'verouderd' : 'niet te lezen') };
    }
    if (v && v.soort === 'facturen') {   // de bestaande weg naar Facturen; een agent alleen als David er iets bij typte
      try { r = io.naar({ draad, naar: 'facturen', postvak: pv, bericht: ber }); } catch (e) { fout('gmail-ext', e); return weiger(500, 'fout op de pod', 'gmail-ext naar fout'); }
      if (!String(d.aanvulling || '').trim() || r.status >= 300) return { status: r.status, j: Object.assign({}, r.j, { draad: draadStand(draad, pv, ber), naar_facturen: r.status < 300 }), apparaat: id, reden: 'gmail-ext voorstel facturen' };
    }
    let weging = null, vakZegt = null, vs = null; const t0 = Date.now();
    if (knop === 'vraag' && io.concept && String(d.vraag || '').trim()) {   // wv5083: staat er een vraag open, dan is wat hij typt daar meestal het antwoord op
      let a = { past: false }; try { a = await io.concept.typ(pv, draad, d.vraag, ber); } catch (e) { fout('gmail-concept', e); }
      if (a.past !== false) { if (io.lijst) io.lijst.vergeet(pv); return { status: a.status, j: Object.assign({}, a.j, { draad: draadStand(draad, pv, ber) }), apparaat: id, reden: 'gmail-ext doe antwoord op vraag' + (a.status >= 300 ? ' ' + a.status : '') }; }
    }
    if (knop === 'vraag' && io.snel && DIEPER.test(String(d.vraag || ''))) {   // wv5107
      const l = (io.stand(draad, pv) || []).find(function (y) { return y.soort === 'vraag' && y.antwoord && y.vraag; });
      if (l) { d = Object.assign({}, d, { vraag: /\(zoek dieper\)$/.test(l.vraag) ? l.vraag : String(l.vraag).slice(0, 980) + ' (zoek dieper)' }); weging = { doen: ['uitzoeken'], zelf: [], zin: 'dieper zoeken naar het antwoord', door: 'regel' }; }
    }
    if (knop === 'vraag' && !weging && io.vak && String(d.vraag || '').trim()) {   // wv5076: het open vak. Alleen uitzoeken en klaarzetten gaat door; de rest doet David zelf, en dat zegt het vak
      if (io.snel) try { vs = io.snel.vooruit({ pv, draad, ber, vraag: String(d.vraag).slice(0, 1000) }); } catch (e) { fout('gmail-snel', e); }   // wv5107: de lezer kan alleen lezen, dus hij mag vast beginnen
      const doet = d.doen === true && kanDoen(), zin = String(d.vraag).slice(0, 1000); let u = null;   // wv5109: mag het vak ook iets veranderen?
      try {
        if (!doet) weging = await io.vak.weeg(zin);
        else {
          const k = await io.vak.weeg2(zin, 1), p = VAK.plan(zin, k, { postvak: pv, n: 1, voortaan: d.afspraak === true && voortaanKan(pv).length > 0, nu: nu() });
          if (p.acts.length) u = await io.daad.alles(pv, draad, ber, p.acts, { zin });
          if (p.vraag) u = u ? Object.assign(u, { vraag: u.vraag || p.vraag }) : { zeg: '', knop: null, goed: true, vraag: p.vraag };
          weging = { doen: p.doen, zelf: p.zelf, zin: p.zin, door: k.door, gedaan: p.acts.concat(p.vraag ? p.vraag.keuzes.flatMap(function (y) { return y.acts; }) : []).map(function (a) { return a.k === 'ronde' ? 'exact' : a.k; }).filter(function (y, i, l) { return l.indexOf(y) === i; }) };
        }
      } catch (e) { if (vs) vs.stop(); throw e; }
      if (vs && !(weging.doen.length === 1 && weging.doen[0] === 'uitzoeken')) { vs.stop(); vs = null; }   // een concept, bestand of afspraak maakt de agent
      const w = { postvak: pv, knoppen: POSTVAK_KNOPPEN[pv], factuur: factuurKnop(draad, pv), voortaan: d.afspraak === true && voortaanKan(pv).length > 0 }, over = weging.zelf.slice(0, 2).map(function (k) { return VAK.antwoord(k, w); }).filter(Boolean);
      if (u) { const y = vakUit(pv, draad, u, zin); vakZegt = Object.assign(y, { zeg: [y.zeg].concat(over.map(function (o_) { return o_.zeg; })).filter(Boolean).join('. '), goed: y.goed && !over.length, knop: y.knop || (y.keuzes ? null : (over.find(function (o_) { return o_.knop; }) || {}).knop || null) }); }
      else vakZegt = over.length ? { zeg: over.map(function (x) { return x.zeg; }).join('. '), knop: (over.find(function (x) { return x.knop; }) || {}).knop || null } : weging.doen.length ? null : VAK.antwoord(null, w);
      if (!weging.doen.length) return { status: 200, j: { ok: true, vak: vakZegt, wacht: vakZegt.zeg + '.', draad: draadStand(draad, pv, ber) }, apparaat: id, reden: 'gmail-ext vak ' + (u ? 'doet ' + (weging.gedaan.join('+') || 'niets') + (vakZegt.keuzes ? ' vraagt' : '') : 'zelf ' + (weging.zelf.join('+') || 'niets')) };   // wacht: voor een extensie van voor 0.8
    }
    if (knop === 'boekhouder') {   // wv5078: de pod haalt het stuk op en zet het concept klaar; het antwoord komt meteen, de stand volgt
      try { r = io.boekhouder ? io.boekhouder.druk(draad, ber) : { status: 404, j: { ok: false, fout: 'Naar boekhouder zit niet in deze versie van de pod' } }; } catch (e) { fout('gmail-boekhouder', e); return weiger(500, 'fout op de pod; er staat niets klaar', 'gmail-ext boekhouder fout'); }
    } else if (knop === 'facturen' || knop === 'brain') {   // wv5065: beide postvakken, en terug tot het label staat
      try { r = (d.terug === true ? io.naarTerug : io.naar)({ draad, naar: knop, postvak: pv, bericht: ber }); } catch (e) { fout('gmail-ext', e); return weiger(500, 'fout op de pod', 'gmail-ext naar fout'); }
    } else {
      let gid = null, c = false;
      try { gid = io.laatste(draad, pv); } catch (e) { gid = null; }
      try { c = conceptIn(draad, pv); } catch (e) { c = false; }
      if (av) { v = av; if (!v.gmail_id) v.gmail_id = gid || ber || draad; }
      try { r = await io.knop({ postvak: pv, soort: knop, draad, gmail_id: v ? v.gmail_id : gid || ber || draad, bericht: v ? v.gmail_id : gid || null, ziet: ber, vraag: v ? d.aanvulling : d.vraag, concept_al: c, voorstel: v || undefined, weging: weging || undefined, snel: vs || undefined, stroom: d.stroom === true, tekenen: d.tekenen === true, zeker: d.zeker === true, klus: x_ && x_.klus || undefined }); }
      catch (e) { if (vs) vs.stop(); fout('gmail-ext', e); return weiger(500, 'fout op de pod', 'gmail-ext knop fout'); }
      if (vs && !vs.gekoppeld) vs.stop();   // deze vraag was hier al beantwoord
      else if (vs && d.stroom !== true) try { await io.snel.wacht([r.j.opdracht.nr], Math.max(0, WACHT_DOE - (Date.now() - t0))); } catch (e) { fout('gmail-snel', e); }
    }
    if (io.lijst) io.lijst.vergeet(pv);
    const j = Object.assign({}, r.j, vakZegt ? { vak: vakZegt } : {}, av && String(d.aanvulling || '').trim() && r.status < 300 && r.j.ok ? { mee: true } : {}, { draad: draadStand(draad, pv, ber) });
    return { status: r.status, j, apparaat: id, reden: 'gmail-ext doe ' + String(d.knop) + (d.terug === true ? ' terug' : '') + (r.j && r.j.al ? ' al' : '') + (r.status >= 300 ? ' ' + r.status : '') };
  }
  function merkjes(d, id, pv) {
    const l = Array.isArray(d.draden) ? d.draden.slice(0, MERKJES_MAX).map(String).filter(function (x) { return ID_RE.test(x); }) : [];
    let s = new Set();
    if (pv === 'prive') try { s = io.conceptOpen(l); } catch (e) { fout('gmail-ext', e); }
    const m = {};
    for (const t of s) if (!isWeg(pv, t)) m[t] = ['concept'];
    let n = null;
    if (pv === 'doktersmaten' && ronde) try { n = ronde.aantal(); } catch (e) { fout('gmail-ext', e); }
    return { status: 200, j: Object.assign({ ok: true, bekend: true, postvak: pv, merkjes: m }, n == null ? {} : { ronde: n }), stil: true, apparaat: id };
  }

  // ── App-kant (Davids app-sessie): koppelen bevestigen met verse vingerafdruk, lijst, afwijzen, ontkoppelen ──
  function beheer(soort, d, versOk) {
    d = isObj(d) ? d : {};
    const r = lees();
    if (soort === 'lijst') {
      const a = aanvraag();
      return { status: 200, j: { ok: true, aanvraag: a ? { code: a.code, naam: a.naam, systeem: a.systeem, tot: a.tot } : null, extensies: r.extensies.map(extUit), prive }, stil: true };
    }
    if (soort === 'koppel') {
      const a = aanvraag();
      if (!a) return weiger(409, 'er wacht geen Gmail-extensie op koppelen (de code geldt 10 minuten); vraag in de extensie een nieuwe code', 'gmail-koppel geen aanvraag');
      if (!versOk) return weiger(403, 'bevestig met je vingerafdruk', 'gmail-koppel niet vers', { vers_nodig: true });
      const c = codeSchoon(d.code);
      if (c.length !== CODE_LEN || !io.gelijk(c, a.code)) {
        a.pogingen = (a.pogingen || 0) + 1;
        if (a.pogingen >= CODE_POGINGEN) r.aanvraag = null;
        bewaar();
        return weiger(400, a.pogingen >= CODE_POGINGEN ? 'te vaak een verkeerde code; vraag in de extensie een nieuwe' : 'de code klopt niet met wat de extensie toont', 'gmail-koppel code fout');
      }
      if (r.extensies.length >= MAX_EXT) return weiger(409, 'er zijn al ' + MAX_EXT + ' Gmail-extensies gekoppeld; ontkoppel er eerst een', 'gmail-koppel vol');
      const e = { id: a.id, x: a.x, y: a.y, naam: a.naam, systeem: a.systeem, sinds: new Date(nu()).toISOString(), laatst: null };
      r.extensies.push(e);
      r.aanvraag = null;
      bewaar();
      return { status: 200, j: { ok: true, extensie: extUit(e) }, reden: 'gmail-koppel gekoppeld ' + e.id.slice(0, 6) + ' (' + e.systeem + ')' };
    }
    if (soort === 'afwijs') {
      if (r.aanvraag) { r.aanvraag = null; bewaar(); }
      return { status: 200, j: { ok: true }, reden: 'gmail-koppel afgewezen' };
    }
    if (soort === 'ontkoppel') {
      const id = String(d.id || '');
      const i = r.extensies.findIndex(function (x) { return x.id === id; });
      if (i < 0) return weiger(404, 'deze extensie is al ontkoppeld', 'gmail-ontkoppel onbekend');
      r.extensies.splice(i, 1);
      sessies.delete(id);
      bewaar();
      return { status: 200, j: { ok: true }, reden: 'gmail-ontkoppel ' + id.slice(0, 6) };
    }
    return weiger(404, 'onbekend', 'gmail-beheer soort');
  }
  function info() {
    try { const r = lees(); return { gekoppeld: r.extensies.length, aanvraag: !!aanvraag(), laatst: r.extensies.map(function (e) { return e.laatst; }).filter(Boolean).sort().pop() || null,
      versies: r.extensies.map(function (e) { return { ext: e.id.slice(0, 6), versie: e.versie || null, op: e.versie_op || null, bij: e.bij || null, paneel: e.paneel || null }; }) }; }
    catch (e) { return { fout: true }; }
  }
  return { ext, beheer, info, bijgewerkt, kijkDraad, rijDoe, _lees: lees };
}

module.exports = { maak, zelfBij, meetSchoon, MEET_REDEN, MEET_PLEK, MEET_SOORT, DOKTERSMATEN, POSTVAK_KNOPPEN, RONDE_SOORTEN, socevRegel, codeMaak, codeSchoon, schoonAccount, KNOPPEN, CODE_LEN, MAX_EXT, AANVRAAG_MS };
