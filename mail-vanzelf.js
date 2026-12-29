'use strict';
/**
 * mail-vanzelf.js — wv5044 (David 24-12-2026 07:53: "De OVIS Mail interface mag komen te vervallen … ben bang dat het toch nog dingen doet waar
 * ik dan geen weet van heb"): de lijst "Wat Socev met je mail doet" (⚙ in de app). GET /app/mail/vanzelf, alleen lezen.
 *
 * WAT. Per regel: wat er gebeurt, in welk postvak, hoe vaak in de laatste 14 dagen (nu geteld in de eigen databanken van MailMan, Facturen,
 * gmail-opdracht, conceptregister, databank), sinds wanneer David dat goedkeurde (uit het toestemmingenregister, live gelezen) en waar het uit
 * kan. Een regel zonder registerrij krijgt register: false met wat wél bekend is. Eén regel die niet te tellen is, geeft n: null met "niet te
 * tellen"; de rest blijft staan.
 *
 * VANGNET. SCHRIJFT = welke n8n-knopen op 24-12-2026 iets in Gmail konden veranderen (nagelopen, alle actieve workflows). vreemd() legt dat naast
 * de nachtelijke kopie van n8n (n8n-backup-repo): een knoop die schrijft en hier niet staat, komt bovenaan de lijst en één keer in de box
 * (server-delen/mail-vanzelf.js). Zo kan er niets bij komen zonder dat het zichtbaar wordt. Bouw je zo'n knoop, zet hem dan hier én als regel in
 * REGELS. De pod zelf heeft geen Gmail-sleutel; alles loopt via n8n.
 *
 * GRENZEN. Verandert niets, geen mailtekst, geen onderwerp of afzender. Alle I/O komt van server-delen/mail-vanzelf.js (io).
 */
const DAGEN = 14;
const DM = 'gmail:groenhouten', PRIVE = 'gmail:david';

// groep: opruimen (labels, gelezen, archief) · concept (klaarzetten, David verstuurt) · versturen (vaste adressen) · knop (alleen na zijn druk)
// pas: true = pas in de lijst als de registerrij er is (tot dan staat hij bij 'gebouwd maar uit')
// uit: mailman = de schakelaars van MailMan staan op dezelfde plek in de app; facturen = per leverancier in Facturen; vraag = vraag Socev
const REGELS = [
  { id: 'label-prive', groep: 'opruimen', wat: 'Elke nieuwe mail krijgt een label, zoals INTAKE, FACTUUR, NIEUWSBRIEF of TODO', postvak: 'Privé', rij: 'mailman-prive-labels', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'besluit'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'label-dm', groep: 'opruimen', wat: 'Elke nieuwe mail krijgt een label', postvak: 'Doktersmaten', rij: 'doktersmaten-labels', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(DM, "soort = 'besluit'"); }, aan: function (t) { return t.live(DM); } },
  { id: 'afspraken', groep: 'opruimen', wat: 'Vaste afspraken die jij in Gmail aanzette: elke mail van dat adres naar Brain, naar Facturen of met een label (stoppen: onderaan Socev deed in Gmail)', postvak: 'Beide', rij: 'mailman-prive-labels', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.afspraken(); }, aan: function (t) { return t.afsprakenAan(); } },   // wv5190
  { id: 'brain-prive', groep: 'opruimen', wat: 'Mail die naar je Second Brain ging, krijgt het label _AI_/Verwerkt', postvak: 'Privé', rij: 'factuurstap-labels', uit: 'vraag', eenheid: 'gesprek', tel: function (t) { return t.verwerkt('david'); } },
  { id: 'brain-dm', groep: 'opruimen', wat: 'Mail die naar je Second Brain ging, krijgt een verwerkt-label', postvak: 'Doktersmaten', rij: null, sinds: '2026-10-26', akkoord: 'afspraak met jou op 26 oktober over het label _AI_; het verwerkt-label zelf bestond al', uit: 'vraag', eenheid: 'gesprek', tel: function (t) { return t.verwerkt('groenhouten'); } },
  { id: 'todo-weg', groep: 'opruimen', wat: 'TODO of ACTIE_DS gaat eraf als jij de mail opruimde', postvak: 'Privé', rij: 'mailman-prive-weghalen', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'afgedaan'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'factuurstap', groep: 'opruimen', wat: 'Factuurmail krijgt het label In_SEPA of Is_betaald', postvak: 'Privé', rij: 'factuurstap-labels', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'factuurstap'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'factuur-gelezen', groep: 'opruimen', wat: 'Factuurmail wordt op gelezen gezet', postvak: 'Privé', rij: 'mailman-prive-gelezen-archief-factuur', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'besluit' AND eraf LIKE '%UNREAD%'"); }, aan: async function (t) { return await t.live(PRIVE) && await t.stroom('factuur', 'gelezen'); } },
  { id: 'factuur-archief', groep: 'opruimen', wat: 'Factuurmail gaat uit je inbox zodra hij in Facturen staat (nooit een privéfactuur)', postvak: 'Privé', rij: 'mailman-prive-gelezen-archief-factuur', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'archief'"); }, aan: async function (t) { return await t.live(PRIVE) && await t.stroom('factuur', 'archief'); } },
  { id: 'factuur-terug', groep: 'opruimen', wat: 'Factuurmail komt terug in je inbox als hij privé en onbetaald is, of geen factuur', postvak: 'Privé', rij: 'mailman-prive-gelezen-archief-factuur', uit: 'mailman', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'terug'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'ecobank', groep: 'opruimen', wat: 'Transactiemeldingen van Ecobank worden gelezen gezet en gaan uit je inbox', postvak: 'Privé', rij: 'ecobank-archief', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'ecobank'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'concept-klaar', groep: 'opruimen', wat: 'Het label CONCEPT_KLAAR op een gesprek waarin een concept klaarstaat', postvak: 'Privé', rij: 'concept-klaar', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.aanbod(PRIVE, "soort = 'concept'"); }, aan: function (t) { return t.live(PRIVE); } },
  { id: 'socev-label', groep: 'opruimen', pas: true, wat: 'Het grijze label Socev op een mail waar Socev iets mee deed (concept, Brain, Facturen, Exact, boekhouder)', postvak: 'Beide', rij: 'gmail-label-socev', uit: 'vraag', eenheid: 'gesprek', tel: function (t) { return t.socevlabel(); } },
  { id: 'volgt', groep: 'opruimen', wat: 'Het verborgen label Socev-volgt op een gesprek waarin Socev op antwoord wacht', postvak: 'Privé', rij: null, sinds: '2026-10-26', akkoord: 'op jouw verzoek van 26 oktober', uit: 'vraag', eenheid: 'gesprek', nuTekst: 'nu gevolgd', tel: function (t) { return t.volgt(); } },

  { id: 'kring', groep: 'concept', wat: 'Mail van een vaste kring (je vader, de boekhouder, Aurore, de praktijkmanager, de maten): Socev zet een antwoord klaar', postvak: 'Privé', rij: 'mail-vaste-kring', sinds: '2026-12-09', akkoord: 'gebouwd op 9 december; je hebt hier nooit apart Ja op gezegd', nooit: true, uit: 'vraag', eenheid: 'concept', tel: function (t) { return t.kring(); }, aan: function (t) { return t.kringAan(); } },
  { id: 'herinnering', groep: 'concept', wat: 'Een herinnering als iemand jou niet antwoordde', postvak: 'Privé', rij: null, sinds: '2026-10-05', akkoord: 'jouw Ja van 5 oktober', uit: 'vraag', eenheid: 'concept', tel: function (t) { return t.conceptregister('herinnering-auto'); } },
  { id: 'ochtend', groep: 'concept', wat: 'Een routinemail bij een punt uit je ochtendbericht of van de nachtwachter', postvak: 'Privé', rij: null, sinds: '2026-11-25', akkoord: 'jouw Ja van 25 november', uit: 'vraag', eenheid: 'concept', tel: function (t) { return t.ochtend(); } },
  { id: 'facturen-concept', groep: 'concept', wat: 'Een factuur voor de boekhouding die niet vanzelf mag', postvak: 'Privé', rij: 'inkoop-direct', uit: 'facturen', eenheid: 'concept', tel: function (t) { return t.fac("SELECT count(*) n FROM opdracht WHERE status = 'gelukt' AND modus = 'concept' AND bijgewerkt_op >= ?"); } },
  { id: 'concept-vervang', groep: 'concept', wat: 'Een eigen concept wordt vervangen door een betere versie, als jij het niet aanraakte', postvak: 'Privé', rij: 'mailconcept-vervang', uit: 'vraag', eenheid: 'keer', tel: function (t) { return t.vervang(); } },

  { id: 'inkoop-direct', groep: 'versturen', wat: 'Inkoopfactuur naar Exact of Acta, voor leveranciers die jij op direct zette', postvak: 'Privé', rij: 'inkoop-direct', uit: 'facturen', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM opdracht WHERE status = 'gelukt' AND modus = 'versturen' AND coalesce(direct_knop, 0) = 0 AND bijgewerkt_op >= ?"); } },
  { id: 'nogbetalen', groep: 'versturen', wat: 'NOG BETALEN naar nogbetalen@ (Cynthia), na jouw bevestiging in Facturen', postvak: 'Privé', rij: 'nogbetalen-cynthia', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM betaal_verzending WHERE status = 'verstuurd' AND verzonden_op >= ?"); } },
  { id: 'nogbetalen-herinnering', groep: 'versturen', wat: 'NOG NIET BETAALD GEZIEN naar nogbetalen@', postvak: 'Privé', rij: 'nogbetalen-herinnering', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM herinnering_mail WHERE status = 'verstuurd' AND verzonden_op >= ?"); } },
  { id: 'sepa', groep: 'versturen', wat: 'De SEPA-batch van Tolgaarde die jij maakt, naar nogbetalen@', postvak: 'Privé', rij: 'sepa-tolgaarde', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM sepa_verzending WHERE status = 'verstuurd' AND verzonden_op >= ?"); } },
  { id: 'boekstuk', groep: 'versturen', wat: 'Het maandelijkse boekstuk van Google Home naar je vader', postvak: 'Privé', rij: 'boekstuk-google-home', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM boekstuk_verzending WHERE status = 'verstuurd' AND verzonden_op >= ?"); } },
  { id: 'pot-sloel', groep: 'versturen', wat: 'SLOEL-nota\'s op de datum die jij koos', postvak: 'Privé', rij: 'pot-sloel-notas', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.pot(); } },
  { id: 'huur', groep: 'versturen', wat: 'De maandelijkse huurfactuur aan RondOm, vanaf januari 2027', postvak: 'Privé', rij: 'huurfactuur-rondom-2027', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM huur_verzending WHERE status = 'verstuurd' AND verzonden_op >= ?"); } },

  { id: 'verlof-a4', groep: 'versturen', wat: 'Het verlofoverzicht van Tolgaarde op één A4 naar Cynthia, elke 1e van de maand vanaf januari 2027', postvak: 'Privé', rij: 'verlof-a4-cynthia', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.verlof(); } },

  { id: 'dm-exact', groep: 'knop', wat: 'Naar Exact: de factuur gaat na 10 minuten naar de boekhouding van de maatschap', postvak: 'Doktersmaten', rij: 'doktersmaten-ronde', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.ronde("SELECT count(*) n FROM verzending WHERE status = 'verstuurd' AND klaar >= ?"); } },
  { id: 'dm-labels', groep: 'knop', wat: 'Factuurlabels omzetten, en betaalde mail uit de inbox', postvak: 'Doktersmaten', rij: 'doktersmaten-ronde', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.ronde("SELECT count(*) n FROM handeling WHERE status = 'gezet' AND gemaakt >= ?"); } },
  { id: 'concept-weg', groep: 'knop', pas: true, wat: 'Terugdraaien of Terugzetten: een eigen concept van Socev weg, of binnen een dag terug', postvak: 'Beide', rij: 'mailconcept-weghalen', uit: 'vraag', eenheid: 'keer', tel: function (t) { return t.conceptweg(); } },
  { id: 'inkoop-knop', groep: 'knop', wat: 'Bevestig en verstuur in Facturen', postvak: 'Privé', rij: 'inkoop-direct-knop', uit: 'vraag', eenheid: 'mail', tel: function (t) { return t.fac("SELECT count(*) n FROM opdracht WHERE status = 'gelukt' AND modus = 'versturen' AND direct_knop = 1 AND bijgewerkt_op >= ?"); } },
];
// Gebouwd maar uit: alleen de naam, met de stand uit het register
const UIT_RIJEN = [
  { rij: 'nieuwsbrieven-wegzetten', wat: 'nieuwsbrieven vanzelf uit je inbox' },
  { rij: 'doktersmaten-verkoop', wat: 'verkoopfacturen van Doktersmaten vanzelf naar Exact' },
  { rij: 'gmail-getekend-versturen', wat: 'een getekend stuk terugmailen op jouw knop' },
  { rij: 'gmail-label-socev', wat: 'een label Socev op mail waar Socev iets mee deed' },
  { rij: 'mailconcept-weghalen', wat: 'een eigen concept van Socev weghalen op jouw druk' },
  { rij: 'mail-app-prive-op-tik', wat: 'de knoppen van het oude Mail-scherm' },
];

// n8n: workflow-id → knopen die in Gmail iets kunnen veranderen (gemeten 24-12-2026, alle actieve workflows)
const SCHRIJFT = {
  a2uQmFJuV38kcwMJ: ['D labels zetten', 'GH labels zetten', 'GH archiveren', 'GH versturen'],                                       // AI - MailMan
  BIDXbs6nAN3vWLcJ: ['Label: +Processed', 'Label: -Unprocessed', 'GH: Label +Processed', 'GH: Label -Unprocessed', 'Opruimen: -Unprocessed (david)', 'Opruimen: -Unprocessed (GH)'],   // Mail Processor
  '9tOfRu1yQeycCwrk': ['Label aanmaken', 'Label wijzigen', 'Label zetten (volg)', 'Label weg (stop)'],                                // AI - Mail volgen
  ruUxLjRmYxgM8jzp: ['Gmail concept aanmaken', 'Gmail concept met bijlagen'],                                                        // Mailconcept naar Gmail
  '4k8ImfVcA6FC96EF': ['Gmail concept aanmaken', 'Gmail concept met bijlagen', 'Proef verwijderen'],                                 // Mailconcept doktersmaten
  gpBkDT6SAl9TCXxM: ['Concept op zijn plek', 'Oud concept terugzetten', 'Proefconcept weg'],                                         // Mailconcept vervangen
  MiWuPjabqip7dCNo: ['Gmail concept met bijlagen', 'Gmail concept (pot)', 'Gmail concept (pot, zonder bijlage)', 'Verstuur concept'],   // Facturen-verzender
  TZlV4BnfGZTe3ZlZ: ['Labels zetten', 'Versturen'],                                                                                  // Doktersmaten naar Exact
  nswuHzGv7uV50iQo: ['Concept weghalen', 'Concept terugzetten', 'Label maken', 'Label zetten'],                                             // Socev-lint in Gmail (privé), wv5087
  dAsuhO7DTzGWDcnC: ['Concept weghalen', 'Concept terugzetten', 'Label maken', 'Label zetten'],                                             // Socev-lint in Gmail (Doktersmaten), wv5087
  JD0yNxPq79jXk25J: ['Wijzig gesprek'],                                                                                              // lees-luik: mail_wijzig, alleen met een pas van de pod (route dicht sinds wv5044)
  vIam5PuZGIBw4NB2: ['Versturen'],                                                                                                    // Mail versturen op Davids knop (privé), registerrij mail-versturen-knop (wv5324)
  nrYeTkSHiGqN160t: ['Versturen'],                                                                                                    // Mail versturen op Davids knop (Doktersmaten), zelfde rij
};
const GMAIL_STANDAARD = { message: 'send', draft: 'create', thread: 'getAll', label: 'getAll' };
const GMAIL_LEEST = new Set(['get', 'getAll']);
function schrijftKnoop(n) {
  if (!n || n.disabled || typeof n.type !== 'string') return false;
  const p = n.parameters || {}, t = n.type.split('.').pop();
  if (t === 'gmail' || t === 'gmailTool') { const r = p.resource || 'message'; return !GMAIL_LEEST.has(p.operation || GMAIL_STANDAARD[r] || 'send'); }
  if (t === 'emailSend' || t === 'emailSendTool') return true;
  if (/^microsoftOutlook/.test(t) && !/Trigger$/.test(t)) return !GMAIL_LEEST.has(p.operation || 'send');
  if (/^httpRequest/.test(t)) { const s = JSON.stringify(p); return /gmail\.googleapis\.com|googleapis\.com\/(upload\/)?gmail/.test(s) && String(p.method || 'GET').toUpperCase() !== 'GET'; }
  return false;
}
// lijst = [{ id, name, active, nodes }] → [{ id, naam, knoop }] die niet in SCHRIJFT staan
function vreemd(lijst) {
  const uit = [];
  for (const w of Array.isArray(lijst) ? lijst : []) {
    if (!w || w.active !== true || w.isArchived) continue;
    const bekend = Object.prototype.hasOwnProperty.call(SCHRIJFT, w.id) ? SCHRIJFT[w.id] : [];
    for (const n of Array.isArray(w.nodes) ? w.nodes : []) if (schrijftKnoop(n) && !bekend.includes(n.name)) uit.push({ id: String(w.id), naam: String(w.name || '').slice(0, 80), knoop: String(n.name || '').slice(0, 80) });
  }
  return uit;
}

// de eerste datum in de bronregels van een registerrij (jjjj-mm-dd of dd-mm-jjjj)
function eersteDatum(rij) {
  const uit = [];
  for (const b of rij && Array.isArray(rij.bron) ? rij.bron : []) {
    const s = String(b && b.datum || '');
    for (const m of s.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) uit.push(m[0]);
    for (const m of s.matchAll(/(?<!\d)(\d{1,2})-(\d{1,2})-(\d{4})/g)) uit.push(m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'));
  }
  return uit.sort()[0] || null;
}

function maak(io) {
  const nu = io.nu || Date.now, fout = io.fout || function () {};
  async function overzicht() {
    const sinds = new Date(nu() - DAGEN * 86400000).toISOString();
    let register = null;
    try { register = await io.register(); } catch (e) { fout('mail-vanzelf-register', e); }
    const rijVan = function (id) { return id && Array.isArray(register) ? register.find(function (r) { return r && r.id === id; }) || null : null; };
    const een = function (r) { return Array.isArray(r) && r[0] ? Number(r[0].n) : NaN; };
    const t = {
      aanbod: async function (pv, waar) { return een(await io.mailman('SELECT count(DISTINCT gmail_id) n FROM aanbod WHERE postvak = ? AND uitkomst = \'ok\' AND tijd >= ? AND ' + waar, [pv, sinds])); },
      afspraken: async function () { return een(await io.mailman("SELECT count(*) n FROM besluit WHERE inhaal = 0 AND aangemaakt >= ? AND regel_id IN (SELECT id FROM regel WHERE bron = 'gmail')", [sinds])); },
      afsprakenAan: async function () { return een(await io.mailman("SELECT count(*) n FROM regel WHERE bron = 'gmail' AND actief = 1 AND weg = 0", [])) > 0; },
      live: async function (pv) { const r = await io.mailman('SELECT stand FROM postvak WHERE id = ?', [pv]); return !!(r[0] && r[0].stand === 'live'); },
      stroom: async function (id, veld) { const r = await io.mailman('SELECT gelezen, archief FROM stroom WHERE id = ?', [id]); return !!(r[0] && r[0][veld]); },
      fac: async function (sql) { return een(await io.facturen(sql, [sinds])); },
      ronde: async function (sql) { return een(await io.ronde(sql, [sinds])); },
      kring: async function () { return een(await io.opdracht("SELECT count(*) n FROM opdracht WHERE soort = 'kring' AND status = 'concept' AND coalesce(klaar, gezien) >= ?", [sinds])); },
      kringAan: async function () { const k = await io.kring(); return !!(k && k.aan); },
      vervang: async function () { return een(await io.concepten("SELECT count(*) n FROM vervang WHERE status LIKE 'vervangen%' AND auto = 1 AND coalesce(klaar_op, gezet) >= ?", [sinds])); },
      socevlabel: async function () { return een(await io.socevlabel("SELECT count(*) n FROM label WHERE uitkomst = 'gezet' AND op >= ?", [sinds])); },
      conceptweg: async function () { return een(await io.conceptweg("SELECT count(*) n FROM weg WHERE weg_op >= ?", [sinds])); },
      conceptregister: async function (soort) { return (await io.conceptregister()).filter(function (r) { return r && r.soort === soort && String(r.aangemaakt || '') >= sinds; }).length; },
      ochtend: async function () { return (await io.ochtendlog()).filter(function (r) { return r && r.status === 'klaar' && r.concept_id && Date.parse(r.tijd) >= Date.parse(sinds); }).length; },
      verwerkt: async function (account) { return een(await io.databank("select count(distinct thread_id) as n from secondbrain.mail_verwerkt where account = '" + (account === 'david' ? 'david' : 'groenhouten') + "' and verwerkt_op > now() - interval '" + DAGEN + " days'")); },
      verlof: async function () { return een(await io.verlof("SELECT count(*) n FROM meta WHERE sleutel LIKE 'a4-mail:%' AND json_extract(waarde, '$.status') = 'verstuurd' AND json_extract(waarde, '$.verzonden_op') >= ?", [sinds])); },
      pot: async function () { return een(await io.pot("select count(*) as n from nota_verzending where status = 'auto_verstuurd' and verzonden_op >= ?", [sinds])); },
      volgt: async function () { const j = await io.volgt(); return j && j.ok === true && Array.isArray(j.draden) ? j.draden.length : NaN; },
    };
    // de regels los van elkaar: eentje die hapert laat de rest staan
    const regels = await Promise.all(REGELS.filter(function (r) { return !r.pas || !!rijVan(r.rij); }).map(async function (r) {
      const rij = rijVan(r.rij);
      let n = null, aan = rij ? rij.status === 'aan' : true;
      try { const x = await r.tel(t); n = Number.isFinite(x) ? x : null; } catch (e) { fout('mail-vanzelf-' + r.id, e); }
      if (r.aan) { try { aan = (!rij || rij.status === 'aan') && await r.aan(t); } catch (e) { fout('mail-vanzelf-' + r.id, e); aan = null; } }
      const inRegister = register === null && r.rij ? null : !!rij;
      return { id: r.id, groep: r.groep, wat: r.wat, postvak: r.postvak, n, eenheid: r.eenheid, nu_tekst: r.nuTekst || null, aan, register: inRegister,
        sinds: rij ? eersteDatum(rij) : r.sinds || null, akkoord: rij ? null : r.akkoord || null, nooit: !rij && r.nooit === true && register !== null, uit: r.uit };
    }));
    const uitstaand = UIT_RIJEN.filter(function (u) { const x = rijVan(u.rij); return register !== null && (!x || x.status !== 'aan'); }).map(function (u) { return u.wat; });
    let filters = null, controle = null;
    try { const s = await io.sluit(); const dagen = Object.keys(s && s.dagen || {}).filter(function (d) { return d >= sinds.slice(0, 10); }); filters = dagen.length ? dagen.reduce(function (som, d) { return som + (Number(s.dagen[d] && s.dagen[d].tel && s.dagen[d].tel.prullenbak_filter) || 0); }, 0) : null; }
    catch (e) { fout('mail-vanzelf-filters', e); }
    try { const w = await io.workflows(); controle = { op: w.op || null, onderdelen: Object.keys(SCHRIJFT).length, vreemd: vreemd(w.lijst) }; } catch (e) { fout('mail-vanzelf-controle', e); }
    return { ok: true, dagen: DAGEN, gemeten: new Date(nu()).toISOString(), regels, uitstaand, filters, controle };
  }
  return { overzicht };
}
module.exports = { maak, vreemd, schrijftKnoop, eersteDatum, REGELS, UIT_RIJEN, SCHRIJFT, DAGEN };
