'use strict';
// server-delen/mailman.js — uit server.js geknipt (regels 24057–24292 van 731f72b) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { INTAKE_DIR, berichtGeheimOk, facturenOpen, fs, intakeProces, intakeRouterHaal, intakeRouterStand, logError, path, reqPath, rolPrimair, sbBeheerQuery, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): gmailOpdracht, mailVoorwerk, mailAppPasToets
// ── OVIS MailMan: de mailrouter vóór OVIS Intake, in de schaduw (wv1856, 28-10-2026; bouwplan vault "01_Ontwikkeling/OVIS MailMan -
// mailrouter vóór OVIS Intake (bouwplan 27-10-2026).md" § O.2–O.10) ──
// mailman.js beslist per binnengekomen Gmail-mail (Altijd in → Filter Weg → Filter In → Jev) naar welke stroom hij gaat en welke labels
// hij zou krijgen; n8n "AI - MailMan" leest Gmail en roept Jev aan. In stand schaduw zet niemand iets in Gmail; in stand live (B5, wv1973:
// alleen na Davids knop met verse vingerafdruk en live_toegestaan in config.json) zet n8n de labels die /mailman/labels geeft, na zijn
// eigen grens op label-ID, en meldt ze via /mailman/gezet. Hier alleen de koppeling: /mailman/{start,nieuw,stap1,stap2,labelstaat,labels,gezet,gedaan} (n8n: Bearer uit MAILMAN_DIR/sleutels.json of het pod-geheim in de body; alleen de primaire
// kant), GET /app/mailman en POST /app/mailman/* na de app-poort, /health.mailman, en één keer per dag opruimen (namen na 14 dagen weg)
// met hooguit één box-rij als er iets mis is. Intake-draden: alleen-lezen op intake.sqlite (bron + meta.thread_id).
// Ontbreekt mailman.js in de release (terugrol), dan 404 en mailman.aan=false in /health.
// B7-V (wv1997): /mailman/verkoop/{toets,acties,gedaan} voor de verkoopfacturen in doktersmaten. De toets krijgt de pdf's zelf (≤ 3 × 8 MB als
// base64; eigen bodygrens MAILMAN_TOETS_MAX) en leest ze lokaal via intakeProces (pdftotext, pdftoppm, tesseract) in /dev/shm; mailman.js
// bewaart alleen ankers ja/nee, bron, sha256 en grootte. Geen tekst in log of schijf (patiëntnaam + vaccinatie, grondwet 3).
const MAILMAN_DIR = serverPad('mailman', process.env.MAILMAN_DIR, '/opt/data/mailman', serverProefDeel('mailman'));
const MAILMAN_BODY_MAX = 8 * 1024 * 1024;
const MAILMAN_TOETS_MAX = 36 * 1024 * 1024;   // wv1997: 3 pdf's van ≤ 8 MB als base64 + json
let mailmanIntakeDb = null;
function mailmanIntakeOpen() {
  if (!mailmanIntakeDb) {
    const f = path.join(INTAKE_DIR, 'intake.sqlite');
    if (!fs.existsSync(f)) return null;
    const { DatabaseSync } = require('node:sqlite');
    mailmanIntakeDb = new DatabaseSync(f, { readOnly: true });
    mailmanIntakeDb.exec('PRAGMA busy_timeout = 3000;');
  }
  return mailmanIntakeDb;
}
function mailmanIntakeDraden(postvak, draden) {
  const uit = new Set();
  if (!draden.length) return uit;
  const idb = mailmanIntakeOpen();
  if (!idb) return uit;
  const q = idb.prepare("SELECT 1 FROM stuk WHERE bron = ? AND json_extract(meta, '$.thread_id') = ? LIMIT 1");
  for (const t of draden.slice(0, 500)) if (q.get(String(postvak), String(t))) uit.add(t);
  return uit;
}
// wv4326 (Intake-poort, verband V2): kreeg een stuk van dit afzenderadres in de laatste 180 dagen een plek (kennis, facturen of systeem),
// en koos David voor dit adres nooit "Niet bewaren"? Alle bronnen (ook Outlook en doktersmaten tellen als bekend). Alleen lezen.
// → true | false; null zonder intake.sqlite (MailMan telt dat als verband: het oude gedrag).
const MAILMAN_POORT_DAGEN = 180;
function mailmanIntakeAfzender(postvak, adres) {
  const a = String(adres || '').trim().toLowerCase();
  if (!a || a.indexOf('@') < 1) return false;
  const idb = mailmanIntakeOpen();
  if (!idb) return null;
  const geen = idb.prepare("SELECT 1 FROM stuk s JOIN live_stuk l ON l.stuk_id = s.stuk_id WHERE lower(json_extract(s.meta, '$.van')) = ? AND l.keuze LIKE 'geen%' AND l.keuze_door LIKE 'app:%' LIMIT 1").get(a);
  if (geen) return false;
  const van = new Date(Date.now() - MAILMAN_POORT_DAGEN * 86400000).toISOString();
  return !!idb.prepare("SELECT 1 FROM stuk s WHERE lower(json_extract(s.meta, '$.van')) = ? AND s.aangemaakt >= ? AND EXISTS (SELECT 1 FROM uitvoering u WHERE u.stuk_id = s.stuk_id AND u.lens IN ('kennis', 'facturen', 'systeem')) LIMIT 1").get(a, van);
}
/* mailmanContact:begin — test/mailman-contact-start.test.js knipt dit blok */
// wv4326 (Intake-poort, verband V3): mailadressen uit Davids contacten (secondbrain.contacten.emails_plat), elk uur ververst op de
// achtergrond; tot de eerste lezing null (MailMan telt dat als verband). Alleen adressen, in het geheugen, nooit op schijf of in een log.
const MAILMAN_CONTACT_MS = 60 * 60 * 1000;
const mailmanContact = { set: null, op: 0, bezig: false, fout: null };
function mailmanContactVers() {
  if (mailmanContact.bezig || Date.now() - mailmanContact.op < (mailmanContact.set && !mailmanContact.fout ? MAILMAN_CONTACT_MS : 5 * 60 * 1000)) return;
  mailmanContact.bezig = true; mailmanContact.op = Date.now();
  Promise.resolve().then(async function () {
    const r = await sbBeheerQuery("select distinct lower(trim(e)) as e from secondbrain.contacten c, unnest(c.emails_plat) e where e like '%@%'", { ua: 'socev-mailman-poort/1', ms: 30000 });
    if (!r) throw new Error('geen databanktoegang');
    const t = await r.text();
    if (!r.ok) throw new Error('databank ' + r.status);
    const j = t ? JSON.parse(t) : [];
    if (!Array.isArray(j) || !j.length) throw new Error('contacten leeg');
    mailmanContact.set = new Set(j.map(function (x) { return String((x && x.e) || ''); }).filter(Boolean));
    mailmanContact.fout = null;
  }).catch(function (e) { mailmanContact.fout = String((e && e.message) || e).slice(0, 120); logError('mailman-poort-contacten', e); })
    .finally(function () { mailmanContact.bezig = false; });
}
// review Codex MOET 1: na een mislukte verversing null (= verband, oude gedrag) tot een volgende lukt (elke 5 min een poging)
function mailmanContactAdressen() { mailmanContactVers(); return mailmanContact.fout ? null : mailmanContact.set; }
// wv4565: de verversing begon pas bij de eerste poortaanroep, die dan nog null kreeg → na elke herstart één besluit 'fout' (fail-open;
// weekmeting wv4379: 22 van 22). Nu meteen bij het opstarten lezen en elke 5 min nakijken of het tijd is (elk uur vers, na een fout elke
// 5 min opnieuw; de drempels staan in mailmanContactVers). Mislukt het, dan blijft het null = het oude gedrag.
function mailmanContactStart() {
  mailmanContactVers();
  const t = setInterval(mailmanContactVers, 5 * 60 * 1000);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}
/* mailmanContact:end */
// wv2033 (MailMan B8): welke van deze Gmail-id's staan in Intake (stuk.bron_id = Gmail-id)? = het bewijs dat een route verwerkt is.
// Alleen lezen; zonder intake.sqlite een lege Set (dan blijft een route open).
function mailmanIntakeBerichten(postvak, ids) {
  const uit = new Set();
  if (!Array.isArray(ids) || !ids.length) return uit;
  const idb = mailmanIntakeOpen();
  if (!idb) return uit;
  const q = idb.prepare('SELECT 1 FROM stuk WHERE bron = ? AND bron_id = ? LIMIT 1');
  for (const id of ids.slice(0, 500)) if (q.get(String(postvak), String(id))) uit.add(String(id));
  return uit;
}
// wv2344 (plan "OVIS Intake - ideale flow" stap 3, Mail-knop "Waar hoort dit?"): per Gmail-draad uit Davids privé-Gmail het Intake-stuk
// (stuk.bron 'gmail:david', meta.thread_id = de draad), alleen als het live wacht (twijfel, vastgehouden) of een plek kreeg (automatisch,
// klaar); een wachtend stuk gaat voor, anders het nieuwste. Niet bij bewaard (buiten de Brain) of weg. Alleen lezen, alleen het id, geen
// inhoud. Geeft Map draad → stk_…; zonder intake.sqlite een lege Map (dan toont de app de knop niet).
function mailIntakeStukken(idb, draden) {
  const uit = new Map();
  if (!idb || !Array.isArray(draden) || !draden.length) return uit;
  const q = idb.prepare("SELECT s.stuk_id FROM stuk s JOIN live_stuk l ON l.stuk_id = s.stuk_id WHERE s.bron = 'gmail:david' AND json_extract(s.meta, '$.thread_id') = ?"
    + " AND l.staat IN ('twijfel', 'vastgehouden', 'automatisch', 'klaar') ORDER BY CASE WHEN l.staat IN ('twijfel', 'vastgehouden') THEN 0 ELSE 1 END, l.sinds DESC, s.stuk_id DESC LIMIT 1");
  for (const t of draden.slice(0, 500)) {
    const d = String(t == null ? '' : t);
    if (!/^[0-9a-f]{12,24}$/.test(d) || uit.has(d)) continue;
    const r = q.get(d);
    if (r && /^stk_[0-9]{8}_[0-9a-f]{8}$/.test(String(r.stuk_id))) uit.set(d, String(r.stuk_id));
  }
  return uit;
}
// wv1988 (MailMan B6+): welke van deze Gmail-id's zijn in de Facturen-app helemaal verwerkt? = het bericht uit het verzamelpostvak heeft
// minstens één factuur en ELKE factuur ervan staat op een status die Davids bevestiging vraagt (in_wachtrij, wordt_verstuurd, concept_klaar,
// verstuurd, prive_archief; CHECK in facturen-db.js: bevestigd_op + bevestigd_door, door David of wie in de Facturen-app mag bevestigen).
// te_beoordelen, geen_factuur, dubbel en verzending_mislukt houden de mail in de inbox. Geeft Map gmail_id → aantal documenten van het
// bericht (mailman.js vergelijkt dat met de pdf/xml-bijlagen). Alleen lezen; zonder Facturen-databank een lege Map (dan archiveert MailMan niets).
const MAILMAN_VERWERKT = ['in_wachtrij', 'wordt_verstuurd', 'concept_klaar', 'verstuurd', 'prive_archief', 'concept_verwijderd'];   // wv3074: bevestigd, concept bewust weggegooid
// wv2259 (opt.inFacturen, MailMan inbox_uit.facturen): al zodra de mail in de Facturen-app staat — geen stuk meer te lezen (document.te_lezen)
// en minstens één factuur die niet op Geen factuur staat — in plaats van pas als elke factuur verwerkt is. Zelfde telling documenten.
const MAILMAN_BRON = "(r.soort = 'verzamelpostvak' OR (r.soort = 'intake' AND r.naam = 'intake:gmail:david'))";
const MAILMAN_FACTUUR_VAN = '(f.bericht = b.id OR f.document IN (SELECT d.id FROM document d WHERE d.bericht = b.id))';
// wv4769 (David 12-12-2026 10:42 "Privéfacturen gaan helemaal niet door ons facturensysteem heen", Ja dd2f0f5c): privé-factuurmail nooit uit
// de inbox. Archiveren alleen als elke factuur van het bericht die geen Geen factuur is een zakelijke administratie heeft (niet leeg, niet
// privé, geen prive_archief); zolang de keus privé/zakelijk nog open is of privé is, blijft de mail in de inbox.
const MAILMAN_NIET_PRIVE = " AND NOT EXISTS (SELECT 1 FROM factuur f WHERE " + MAILMAN_FACTUUR_VAN + " AND f.status <> 'geen_factuur'"
  + " AND (f.status = 'prive_archief' OR f.entiteit IS NULL OR f.entiteit = '' OR f.entiteit = 'prive'))";
function mailmanFactuurVerwerkt(ids, opt) {
  const uit = new Map();
  const fdb = facturenOpen();
  if (!fdb || !fdb.db || !Array.isArray(ids) || !ids.length) return uit;
  if (opt && opt.inFacturen === true) {
    const qi = fdb.db.prepare('SELECT (SELECT count(*) FROM document d WHERE d.bericht = b.id) n FROM bericht b JOIN bron r ON r.id = b.bron WHERE ' + MAILMAN_BRON + ' AND b.message_id = ?'
      + " AND EXISTS (SELECT 1 FROM factuur f WHERE " + MAILMAN_FACTUUR_VAN + " AND f.status <> 'geen_factuur')"
      + ' AND NOT EXISTS (SELECT 1 FROM document d WHERE d.bericht = b.id AND d.te_lezen = 1)' + MAILMAN_NIET_PRIVE + ' LIMIT 1');
    for (const id of ids.slice(0, 200)) { if (!/^[0-9a-f]{12,24}$/.test(String(id))) continue; const r = qi.get(String(id)); if (r) uit.set(String(id), Number(r.n) || 0); }
    return uit;
  }
  // wv1919: een bericht dat de koerier uit OVIS Intake las (bron intake:gmail:david, message_id = de Gmail-id) telt net zo
  const q = fdb.db.prepare("SELECT (SELECT count(*) FROM document d WHERE d.bericht = b.id) n FROM bericht b JOIN bron r ON r.id = b.bron WHERE (r.soort = 'verzamelpostvak' OR (r.soort = 'intake' AND r.naam = 'intake:gmail:david')) AND b.message_id = ?"
    + ' AND EXISTS (SELECT 1 FROM factuur f WHERE f.bericht = b.id OR f.document IN (SELECT d.id FROM document d WHERE d.bericht = b.id))'
    + ' AND NOT EXISTS (SELECT 1 FROM factuur f WHERE (f.bericht = b.id OR f.document IN (SELECT d.id FROM document d WHERE d.bericht = b.id))'
    + ' AND f.status NOT IN (' + MAILMAN_VERWERKT.map(function (x) { return "'" + x + "'"; }).join(',') + '))' + MAILMAN_NIET_PRIVE + ' LIMIT 1');
  for (const id of ids.slice(0, 200)) { if (!/^[0-9a-f]{12,24}$/.test(String(id))) continue; const r = q.get(String(id)); if (r) uit.set(String(id), Number(r.n) || 0); }
  return uit;
}
// wv4847 (Intake-poort, verband V4): stuurde dit exacte afzenderadres al eens een bericht dat in Facturen een echte factuur werd (niet alleen
// Geen factuur)? Alle bronnen tellen (ook met de hand doorgestuurd: afzender blijft de leverancier). Alleen lezen.
// → true | false; null zonder facturen.sqlite (MailMan telt dat niet als verband: V2/V3 beslissen dan zoals vóór V4).
function mailmanFactuurAfzender(adres) {
  const a = String(adres || '').trim().toLowerCase();
  if (!a || a.indexOf('@') < 1 || a.length > 200) return false;
  const fdb = facturenOpen();
  if (!fdb || !fdb.db) return null;
  return !!fdb.db.prepare("SELECT 1 FROM bericht b WHERE (lower(trim(b.afzender)) = ? OR instr(lower(b.afzender), '<' || ? || '>') > 0)"
    + " AND EXISTS (SELECT 1 FROM factuur f WHERE (f.bericht = b.id OR f.document IN (SELECT d.id FROM document d WHERE d.bericht = b.id)) AND f.status <> 'geen_factuur') LIMIT 1").get(a, a);
}
// wv2259: welke van deze Gmail-berichten heeft David in Facturen helemaal op Geen factuur gezet (minstens één keer zijn knop Geen factuur,
// audit wat = 'geen_factuur', en geen factuur meer die iets anders is)? → Set. Alleen lezen; MailMan zet zo'n mail terug in de inbox.
function mailmanFactuurGeen(ids) {
  const uit = new Set();
  const fdb = facturenOpen();
  if (!fdb || !fdb.db || !Array.isArray(ids) || !ids.length) return uit;
  const q = fdb.db.prepare('SELECT 1 FROM bericht b JOIN bron r ON r.id = b.bron WHERE ' + MAILMAN_BRON + ' AND b.message_id = ?'
    + " AND EXISTS (SELECT 1 FROM factuur f JOIN audit a ON a.object_soort = 'factuur' AND a.object_id = f.id AND a.wat = 'geen_factuur' WHERE " + MAILMAN_FACTUUR_VAN + " AND f.status = 'geen_factuur')"
    + " AND NOT EXISTS (SELECT 1 FROM factuur f WHERE " + MAILMAN_FACTUUR_VAN + " AND f.status <> 'geen_factuur') LIMIT 1");
  for (const id of ids.slice(0, 200)) { if (!/^[0-9a-f]{12,24}$/.test(String(id))) continue; if (q.get(String(id))) uit.add(String(id)); }
  return uit;
}
// wv4769 (David 12-12-2026: "Onbetaalde facturen moeten inderdaad terug in mijn inbox. Betaalde niet."): welke van deze Gmail-berichten
// hebben een privéfactuur (prive_archief) die nog op te_betalen staat en niet betaald gezien is (geen incasso, niet vooraf, niet op de bank)?
// → Set. Alleen lezen; MailMan zet zo'n mail die hij zelf archiveerde terug in de inbox (zelfde terugactie als bij Geen factuur).
function mailmanFactuurPriveOpen(ids) {
  const uit = new Set();
  const fdb = facturenOpen();
  if (!fdb || !fdb.db || !Array.isArray(ids) || !ids.length) return uit;
  const q = fdb.db.prepare('SELECT 1 FROM bericht b JOIN bron r ON r.id = b.bron WHERE ' + MAILMAN_BRON + ' AND b.message_id = ?'
    + " AND EXISTS (SELECT 1 FROM factuur f WHERE " + MAILMAN_FACTUUR_VAN + " AND f.status = 'prive_archief' AND f.betaalspoor = 'te_betalen' AND f.betaald_gezien_op IS NULL) LIMIT 1");
  for (const id of ids.slice(0, 200)) { if (!/^[0-9a-f]{12,24}$/.test(String(id))) continue; if (q.get(String(id))) uit.add(String(id)); }
  return uit;
}
// wv2036 (statuslabels, Davids Ja 30-10-2026 16:30): de factuurstap per Gmail-bericht uit het verzamelpostvak (Davids privé-Gmail), voor
// het doorschuiven van FACTUUR → FACTUUR/In_SEPA → FACTUUR/Is_betaald (facturen.js mailStappen, alleen lezen). Alleen gmail:david; zonder
// Facturen-databank een lege lijst (dan schuift MailMan niets).
function mailmanFactuurStap(postvak) {
  if (postvak !== 'gmail:david') return [];
  const fdb = facturenOpen();
  if (!fdb || !fdb.db) return [];
  return require(path.join(__dirname, 'facturen.js')).mailStappen(fdb);
}
const mailman = (function () {
  const p = path.join(__dirname, 'mailman.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: MAILMAN_DIR, fout: logError, marker: require(path.join(__dirname, 'intake', 'patientpoort.js')),
      eigenAdressen: function () { const j = intakeRouterStand(); return j && Array.isArray(j.eigen_adressen) ? j.eigen_adressen : []; },
      intakeDraden: mailmanIntakeDraden, intakeBerichten: mailmanIntakeBerichten, intakeAfzender: mailmanIntakeAfzender, contactAdressen: mailmanContactAdressen, factuurAfzender: mailmanFactuurAfzender,   // wv4326, wv4847
      primair: function () { return rolPrimair(); }, geheimOk: berichtGeheimOk, factuurVerwerkt: mailmanFactuurVerwerkt, factuurStap: mailmanFactuurStap, factuurGeen: mailmanFactuurGeen, factuurPriveOpen: mailmanFactuurPriveOpen,   // wv4769
      // wv3092: concepten van Socev in Gmail (mailvoorwerk.js) voor CONCEPT_KLAAR; pas bij een ronde aangeroepen (mailVoorwerk staat verderop)
      // wv4105: ook de concepten die Socev op een Gmail-label (Socev/Antwoord) in de draad zette; gmailOpdracht staat verderop (TDZ bij een vroege ronde: try)
      conceptKlaar: function (pv) {
        if (pv !== 'gmail:david') return [];
        const v = S.mailVoorwerk && typeof S.mailVoorwerk.conceptKlaar === 'function' ? S.mailVoorwerk.conceptKlaar() : [];
        let g = [];
        try { g = S.gmailOpdracht && typeof S.gmailOpdracht.conceptKlaar === 'function' ? S.gmailOpdracht.conceptKlaar() : []; } catch (e) { g = []; }
        return v.concat(g);
      },
      // wv4283: Socev-labels eraf na afloop (gmail-opdracht.js labelWeg / labelWegUitkomst); gmailOpdracht staat verderop (TDZ: try)
      opdrachtWeg: function (pv) {
        if (pv !== 'gmail:david') return [];
        try { return S.gmailOpdracht && typeof S.gmailOpdracht.labelWeg === 'function' ? S.gmailOpdracht.labelWeg() : []; } catch (e) { return []; }
      },
      opdrachtWegUitkomst: function (x) {
        try { return S.gmailOpdracht && typeof S.gmailOpdracht.labelWegUitkomst === 'function' ? S.gmailOpdracht.labelWegUitkomst(x) : 0; } catch (e) { return 0; }
      },
      proces: intakeProces, verkoopTmp: '/dev/shm' });
  } catch (e) { logError('mailman', e); return null; }
})();
if (mailman) mailmanContactStart();   // wv4565: contactencache vullen vóór de eerste MailMan-ronde
// wv4133 (3C137): eenmalig per start Davids eerdere Intake-keuzes naar MailMan naspelen (herhaalveilig: UNIQUE per mail en richting)
setTimeout(function () {
  try {
    const ir = intakeRouterStand() ? intakeRouterHaal() : null;
    if (!ir || typeof ir.mailKeuzes !== 'function' || !mailman || typeof mailman.intakeKeuze !== 'function' || !rolPrimair()) return;
    let n = 0;
    for (const x of ir.mailKeuzes()) { const u = mailman.intakeKeuze({ postvak: x.bron, gmail_id: x.bron_id, lens: x.lens, tijd: x.tijd }); if (u && u.geteld) n++; }
    if (n) console.log('[mailman] wv4133: ' + n + ' Intake-keuze(s) als correctie nagespeeld');
  } catch (e) { logError('intake-mailman-naspel', e); }
}, 90000).unref();
function mailmanIsPad(req) { const p = reqPath(req); return p === '/mailman' || p.indexOf('/mailman/') === 0; }
function mailmanStuur(res, status, obj) {
  try { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(obj)); } catch (e) { logError('mailman-stuur', e); }
}
function mailmanRoute(req, res) {
  if (!mailman) { req.resume(); return mailmanStuur(res, 404, { ok: false, fout: 'onbekend' }); }
  if (req.method !== 'POST') { req.resume(); return mailmanStuur(res, 404, { ok: false, fout: 'onbekend' }); }
  if (!rolPrimair()) { req.resume(); return mailmanStuur(res, 503, { ok: false, fout: 'niet de actieve kant' }); }
  // Een Bearer-kop wordt getoetst vóór er één byte van de body gelezen is; zonder kop volgt het pod-geheim in de body (review B1 #11)
  const kop = String(req.headers.authorization || '');
  const bearer = kop ? mailman.sleutelOk(req, null) : false;
  if (kop && !bearer) { req.resume(); return mailmanStuur(res, 401, { ok: false, fout: 'sleutel' }); }
  const toets = reqPath(req) === '/mailman/verkoop/toets', max = toets ? MAILMAN_TOETS_MAX : MAILMAN_BODY_MAX;
  // review wv1997 #3: loopt er al een pdf-toets, dan een tweede groot lichaam niet eerst inlezen (geheugen; één toets tegelijk)
  if (toets && typeof mailman.verkoopBezig === 'function' && mailman.verkoopBezig()) { req.resume(); return mailmanStuur(res, 429, { ok: false, fout: 'bezig' }); }
  const delen = []; let n = 0, te = false;
  req.on('data', function (c) { if (te) return; n += c.length; if (n > max) { te = true; delen.length = 0; return; } delen.push(c); });
  req.on('error', function () {});
  req.on('end', async function () {
    if (te) return mailmanStuur(res, 413, { ok: false, fout: 'te groot' });
    let d = null;
    try { d = JSON.parse(Buffer.concat(delen).toString('utf8') || '{}'); } catch (e) { d = null; }
    if (!d || typeof d !== 'object') return mailmanStuur(res, 400, { ok: false, fout: 'geen json' });
    if (!bearer && !berichtGeheimOk(d)) return mailmanStuur(res, 401, { ok: false, fout: 'sleutel' });
    delete d.secret;
    // wv3090: de pas van een tik in de Mail-App terugtoetsen; alleen met het pod-geheim (n8n), nooit met een MailMan-sleutel
    if (reqPath(req) === '/mailman/mail-wijzig-pas') {
      if (bearer || typeof S.mailAppPasToets !== 'function') return mailmanStuur(res, 401, { ok: false, fout: 'sleutel' });
      const pr = S.mailAppPasToets(d);
      res._log = Object.assign(res._log || {}, { mailman: 'mail-wijzig-pas ' + (pr.j.ok ? 'ja' : 'nee') });
      return mailmanStuur(res, pr.status, pr.j);
    }
    let r;
    try { r = toets ? await mailman.verkoopToets(d) : mailman.n8n('POST ' + reqPath(req), d); } catch (e) { logError('mailman', e); return mailmanStuur(res, 500, { ok: false, fout: 'intern' }); }
    res._log = Object.assign(res._log || {}, { mailman: reqPath(req).slice(9) });
    mailmanStuur(res, r.status, r.j);
  });
}
  return { MAILMAN_DIR, mailIntakeStukken, mailman, mailmanIntakeOpen, mailmanIsPad, mailmanRoute };
};
