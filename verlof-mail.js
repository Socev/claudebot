'use strict';
/*
 * verlof-mail.js — wv5035 (OVIS Verlof, fase 3): elke 1e van de maand gaat het verlofoverzicht van Tolgaarde op één A4 vanzelf naar Cynthia.
 * David 23-12-2026 22:10 (app): "Stuur elke 1e van de maand een overzicht van deze uren naar Cynthia, op 1 A4"; Ja met verse vingerafdruk
 * 24-12-2026 11:10, vraag-id 664c3f40, registerrij verlof-a4-cynthia. Patroon: facturen-huur.js (wv4466).
 *
 * Puur: geen netwerk, geen klok, geen databank; server-delen/verlof.js geeft alles mee (io) en draait de klok.
 *
 * Versturen alleen als ALLES klopt: het is de 1e (09:00–23:00), vanaf 1-1-2027; de registerrij staat op 'aan'; geen noodstop of schakelbestand; de
 * gegevens uit Nmbrs zijn hooguit drie dagen oud; het overzicht is precies één blad; er staat nog geen mail met dit onderwerp bij Verzonden of
 * Concepten; de verzender is de versie die de pod kent. Past het niet op één blad of zijn de gegevens te oud: concept in Gmail en één regel aan
 * David. Hapert er iets (Gmail, verzender), dan elke tik opnieuw; lukt het op de 1e niet vóór 18:00, of is de 1e gemist: ook concept.
 *
 * Eén keer per maand: de reservering per maand staat vast vóór de aanroep en gaat nooit terug naar "nog niets", ook niet na een herstart of met
 * twee pods. Geen antwoord van de verzender = 'onzeker': nooit opnieuw, één regel aan David.
 *
 * Het adres staat hier vast en nog eens in de verzender zelf (tools/n8n/facturen-verzender-toetsen.js, bron verlof). Geen cc, geen bcc.
 */
const MAIL = { registerrij: 'verlof-a4-cynthia', aan: 'praktijkmanager@huisartsentolgaarde.nl', van: '"David Schaap" <dokterschaap@gmail.com>', eerste: '2027-01', bron: 'verlof' };
const VAN_UUR = 9, TOT_UUR = 23, CONCEPT_UUR = 18, BOX_UUR = 12, MAX_DAGEN_OUD = 3, HANG_MIN = 15;
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

function amsterdam(t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { ymd: p.year + '-' + p.month + '-' + p.day, maand: p.year + '-' + p.month, dag: Number(p.day), uur: Number(p.hour) };
}
const maandNaam = (m) => MAANDEN[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4);
const dagenOud = (van, tot) => Math.round((Date.parse(tot + 'T00:00:00Z') - Date.parse(van + 'T00:00:00Z')) / 86400000);
const vastOnderwerp = (maand) => 'Verlofoverzicht Tolgaarde per 1 ' + maandNaam(maand);
// Vaste tekst in Davids stem aan Cynthia ("Hoi lief," en "-x-", zijn correctie van 6-11-2026). restant = het punt over 2026 staat op het blad.
function mail(maand, restant) {
  const vorig = MAANDEN[(Number(maand.slice(5, 7)) + 10) % 12];
  return { onderwerp: vastOnderwerp(maand), bericht: ['Hoi lief,', '', 'Hierbij het verlofoverzicht van Tolgaarde per 1 ' + maandNaam(maand) + ', op één A4: de stand per persoon, wat er in ' + vorig + ' bij of af ging en wat er al gepland staat.',
    'Onderaan staat wat nog open of onduidelijk is.' + (restant ? ' Daar staat ook wat er volgens Nmbrs van 2026 over is; iedereen begint nu op 0, dus laat me weten wat daarvan mee moet.' : '') + ' Klopt er iets niet, geef het me dan even door.', '', '-x-'].join('\n') };
}

/*
 * io = {
 *   staat: { lees(maand) → rij | null, hangend() → [rijen op verzenden of concept_bezig], reserveer(maand, velden) → bool (false = bestond al), zet(maand, van, velden) → bool }
 *   register() → 'aan' | 'uit' | null (niet te lezen) · stop() → bool (noodstop of schakelbestand)
 *   a4(dag) → { buf, vellen, nmbrs_op, restant, naam }     gooit als er geen pdf is
 *   gevonden(onderwerp) → bool                             staat hij al bij Verzonden of Concepten; gooit als Gmail niet te lezen is
 *   verzenderOk() → bool · verstuur({..}) → { status, j }, gooit met zekerNietVerstuurd vóór de aanroep · concept({..}) gooit (e.zeker = zeker geen concept)
 *   bericht(tekst) → één regel in de app · box(reden, tekst) → rij in de machinekamerbox (hooguit één per reden per dag)
 * }
 * o = { nu: ms, droog?: true, echt?: jjjj-mm-dd }   droog: alles behalve reserveren, versturen, concept, bericht en box (dan is echt de dag van nu)
 * → { maand, stap, reden?, … }
 */
async function ronde(io, o) {
  const A = amsterdam(o.nu), maand = A.maand, uit = { maand, stap: 'niets' }, iso = new Date(o.nu).toISOString();
  const wacht = async (reden) => { uit.stap = 'wacht'; uit.reden = reden; if (!o.droog && (A.dag > 1 || A.uur >= BOX_UUR)) await io.box('wacht', maandNaam(maand) + ': ' + reden); return uit; };
  if (!o.droog) for (const h of io.staat.hangend()) await herstel(io, h, o.nu);
  if (maand < MAIL.eerste || A.uur < VAN_UUR || A.uur >= TOT_UUR) return uit;
  const st = io.staat.lees(maand);
  if (st) { uit.stap = 'al'; uit.status = st.status; return uit; }
  const reg = io.register();
  if (io.stop() || reg === 'uit') { uit.stap = 'uit'; uit.reden = reg === 'uit' ? 'registerrij staat uit' : 'noodstop of schakelaar'; return uit; }
  if (reg !== 'aan') return wacht('het toestemmingenregister is niet te lezen');

  const laat = A.dag > 1 || A.uur >= CONCEPT_UUR;   // dan wordt wachten een concept
  let al;
  try { al = await io.gevonden(vastOnderwerp(maand)); } catch (e) { return wacht('Gmail was niet te lezen'); }
  if (al) {
    uit.stap = 'door_david'; if (!o.droog) io.staat.reserveer(maand, { status: 'door_david', op: iso });
    return uit;
  }
  let ok = false;
  try { ok = await io.verzenderOk() === true; } catch (e) { ok = false; }
  uit.verzender = ok;
  if (!ok && !laat && !o.droog) return wacht('de verzender is niet in orde');

  let p;
  try { p = await io.a4(maand + '-01'); } catch (e) { return wacht('het overzicht kon niet gemaakt worden'); }
  const redenen = [], oud = dagenOud(p.nmbrs_op, o.echt || A.ymd);
  if (A.dag > 1) redenen.push('de 1e van de maand is gemist');
  if (p.vellen !== 1) redenen.push('het past niet op één A4');
  if (!(oud >= 0 && oud <= MAX_DAGEN_OUD)) redenen.push('de gegevens uit Nmbrs zijn ' + oud + ' dagen oud');
  if (!ok) redenen.push('de verzender is niet in orde');
  const m = mail(maand, p.restant), sha = p.sha256;
  if (o.droog) return Object.assign(uit, { stap: redenen.length ? 'concept' : 'versturen', redenen, aan: MAIL.aan, onderwerp: m.onderwerp, bericht: m.bericht, vellen: p.vellen, nmbrs_op: p.nmbrs_op });

  // het maken duurde even: nog één keer kijken of het mag, dan reserveren (de grens tegen dubbel)
  if (io.stop() || io.register() !== 'aan') { uit.stap = 'uit'; return uit; }
  if (redenen.length) {
    if (!io.staat.reserveer(maand, { status: 'concept_bezig', op: iso, reden: redenen.join('; '), sha256: sha })) { uit.stap = 'al'; return uit; }
    return concept(io, uit, m, p, redenen);
  }
  if (!io.staat.reserveer(maand, { status: 'verzenden', op: iso, sha256: sha })) { uit.stap = 'al'; return uit; }
  let r;
  try { r = await io.verstuur({ bron: MAIL.bron, modus: 'versturen', ref: 'VERLOF' + maand.replace('-', ''), aan: MAIL.aan, onderwerp: m.onderwerp, bericht: m.bericht, van: MAIL.van, bijlage: { naam: p.naam, bytes: p.buf } }); }
  catch (e) { r = e && e.zekerNietVerstuurd ? { status: -1, j: { ok: false } } : null; }
  const j = r && r.j;
  if (r && r.status === 200 && j && j.ok === true && typeof j.message_id === 'string' && j.message_id) {
    io.staat.zet(maand, 'verzenden', { status: 'verstuurd', verzonden_op: iso, message_id: j.message_id.slice(0, 80) });
    uit.stap = 'verstuurd';
    return uit;
  }
  // zeker niet verstuurd: vóór de aanroep, geweigerd door de verzender (4xx) of Gmail nam het concept niet aan
  if (r && j && j.ok === false && (r.status === -1 || (r.status >= 400 && r.status < 500) || (r.status === 502 && j.code === 'gmail_concept'))) {
    const reden = 'de verzender verstuurde niet (' + (r.status === -1 ? 'niet bereikt' : r.status + (j.code ? ' ' + String(j.code).slice(0, 30) : '')) + ')';
    if (!io.staat.zet(maand, 'verzenden', { status: 'concept_bezig', reden })) { uit.stap = 'al'; return uit; }
    return concept(io, uit, m, p, [reden]);
  }
  io.staat.zet(maand, 'verzenden', { status: 'onzeker', reden: 'geen bevestiging van de verzender' });
  uit.stap = 'onzeker';
  await io.box('onzeker', maandNaam(maand) + ': geen bevestiging van de verzender');
  await io.bericht(onzekerTekst(maand));
  return uit;
}
const onzekerTekst = (maand) => 'Niet zeker of het verlofoverzicht per 1 ' + maandNaam(maand) + ' naar Cynthia ging. Kijk in Gmail bij Verzonden; ik stuur het niet nog eens.';
async function concept(io, uit, m, p, redenen) {
  const maand = uit.maand, kop = 'Het verlofoverzicht per 1 ' + maandNaam(maand) + ' ging niet vanzelf naar Cynthia: ' + redenen.join(' en ') + '. ';
  uit.redenen = redenen;
  try {
    await io.concept({ aan: MAIL.aan, onderwerp: m.onderwerp, bericht: m.bericht, bijlage: { naam: p.naam, mime: 'application/pdf', inhoud_base64: p.buf.toString('base64') } });
  } catch (e) {
    uit.stap = e && e.zeker ? 'concept_mislukt' : 'concept_onzeker';
    io.staat.zet(maand, 'concept_bezig', { status: uit.stap });
    await io.box(uit.stap, maandNaam(maand) + ': ' + redenen.join('; '));
    await io.bericht(kop + (uit.stap === 'concept_mislukt' ? 'Ook het concept lukte niet; het staat bij de machinekamer.' : 'Of het concept in Gmail staat is niet zeker; kijk bij Concepten.'));
    return uit;
  }
  uit.stap = 'concept';
  io.staat.zet(maand, 'concept_bezig', { status: 'concept' });
  await io.bericht(kop + 'Het staat als concept in Gmail; nakijken en versturen doe jij: https://mail.google.com/mail/?authuser=d.schaap@gmail.com#drafts');
  return uit;
}
// Halverwege blijven hangen (herstart tijdens de aanroep): nooit opnieuw versturen.
async function herstel(io, h, nu) {
  if (!(nu - Date.parse(h.bijgewerkt || h.op) > HANG_MIN * 60000)) return;
  const naar = h.status === 'verzenden' ? 'onzeker' : 'concept_onzeker';
  if (!io.staat.zet(h.maand, h.status, { status: naar, reden: 'de pod stopte halverwege' })) return;
  await io.box(naar, maandNaam(h.maand) + ': de pod stopte halverwege');
  await io.bericht(naar === 'onzeker' ? onzekerTekst(h.maand) : 'Het verlofoverzicht per 1 ' + maandNaam(h.maand) + ' ging niet vanzelf naar Cynthia. Of het concept in Gmail staat is niet zeker; kijk bij Concepten.');
}

// De staat per maand in verlof.sqlite (meta 'a4-mail:<jjjj-mm>'). V = verlof.js, metDb(fn) opent en sluit de databank, wanneer() = ISO-tijd.
const SL = 'a4-mail:';
function staat(V, metDb, wanneer) {
  return {
    lees: (maand) => metDb((db) => V.metaLees(db, SL + maand, null)),
    hangend: () => metDb((db) => db.prepare("select sleutel, waarde from meta where sleutel like 'a4-mail:%' order by sleutel").all().map((r) => Object.assign({ maand: r.sleutel.slice(SL.length) }, JSON.parse(r.waarde))).filter((x) => x.status === 'verzenden' || x.status === 'concept_bezig')),
    reserveer: (maand, velden) => metDb((db) => V.samen(db, () => { if (V.metaLees(db, SL + maand, null)) return false; V.metaZet(db, SL + maand, Object.assign({}, velden, { bijgewerkt: wanneer() })); return true; })),
    zet: (maand, van, velden) => metDb((db) => V.samen(db, () => { const r = V.metaLees(db, SL + maand, null); if (!r || r.status !== van) return false; V.metaZet(db, SL + maand, Object.assign({}, r, velden, { bijgewerkt: wanneer() })); return true; })),
    alle: () => metDb((db) => db.prepare("select sleutel, waarde from meta where sleutel like 'a4-mail:%' order by sleutel desc limit 6").all().map((r) => { const x = JSON.parse(r.waarde); return { maand: r.sleutel.slice(SL.length), status: x.status, op: x.verzonden_op || x.op }; })),
  };
}

module.exports = { MAIL, amsterdam, mail, vastOnderwerp, ronde, staat, dagenOud };
