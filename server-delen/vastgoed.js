'use strict';
// server-delen/vastgoed.js — uit server.js geknipt (regels 33479–33806 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AN, SERVER_ECHT, VAULT, VV, WK_TABEL, appBewaar, appN8nRijen, appStuur, appTeller, appWeiger, appYmd, bandjesMailConcept, berichtFout, berichtIntern, crypto, dlRegister, fs, immichMl, logError, loketMeld, path, rolPrimair, serverPad, serverProefDeel, serverZelfdePlek, spawn } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): OSINT_SCRIPT, holdinglenerApp, omzetter, osintRun, osintSleutels
// ── OVIS Vastgoed (wv3085, 14-11-2026; advies vault "01_Ontwikkeling/Overheids-API's - wat kunnen we ermee (Fable 5.2, 14-11-2026)" § 4) ──
// Eén privé-scherm met alles over Davids woning en zijn twee garageboxen. Logica in vastgoed.js (alleen fs, path, node:sqlite; geen netwerk);
// opslag /opt/data/vastgoed (700): vastgoed.sqlite (600). Het dossier komt uit de vault (20_Prive/Huis, bestandsnamen 20_Prive/Bronnen/Huis;
// alleen lezen). Openbare gegevens via de gedeelde bronnenlaag van OSINT (osint.py vastgoed: BAG, 3D-BAG, kadastrale kaart, AHN, luchtfoto
// per jaar, plangebied, funderingskaart, BRO, Bodemloket, CBS, Leefbaarometer, bekendmakingen, EP-online met de kluissleutel): naar buiten
// gaan alleen nummers en een kaartvak, elke aanroep staat in de tabel aanroep van vastgoed.sqlite (niet in osint.sqlite, niet in api.log).
// Routes achter de app-sessie (alleen David; Socev heeft hier geen ingang):
//   GET  /app/vastgoed                       alle objecten met feiten, reeksen, stukken, tijdlijn, dossierstand en waarde-indicatie (zonder beelden)
//   POST /app/vastgoed/dossier               het dossier opnieuw uit de vault lezen
//   POST /app/vastgoed/ververs {id}          openbare gegevens voor één object ophalen (≤ 1× per 10 min per object; alleen de hoofdpod)
//   POST /app/vastgoed/beelden {id}          de kaartbeelden van één object (luchtfoto + perceel, tijdmachine, hoogte, plangebied)
//   POST /app/vastgoed/aanroepen             de laatste 200 aanroepen naar buiten (wat ging waarheen)
// Fase 2 (wv3102, 15-11-2026): hypotheek, verbouwkosten, servicekosten (privébank, alleen lezen) en stroom (Tibber, alleen lezen) komen mee in
// GET /app/vastgoed; vastgoed.js leest ze bij "dossier opnieuw lezen" en vanzelf als de laatste lezing ouder is dan een dag. Plus de WOZ-knop:
//   POST /app/vastgoed/woz-lees {id, naam, bestand}   pdf/jpg/png (≤ 10 MB, base64) → tekst via pdftotext of tesseract (lokaal, niets naar buiten)
//                                                      → voorstel {jaar, waarde, peildatum} + token (15 min, alleen dit apparaat, in het geheugen)
//   POST /app/vastgoed/woz-bewaar {token, id, jaar, waarde, peildatum}   wat David bevestigde: het stuk via vault-veilig in 20_Prive/Bronnen/Huis
//                                                      ("Prive - <jaar> - WOZ-beschikking <jaar> <object>.<ext>", nooit overschrijven), dan
//                                                      woz_eigen in vastgoed.sqlite en het dossier opnieuw lezen. Een proefserver schrijft nooit
//                                                      in de echte vault. WOZ automatisch opvragen is niet gebouwd (voorwaarden niet vastgesteld).
// wv4229 (besluitenpagina nr 941 = L41, David Ja 25-11-2026 22:27): het WOZ-moment in februari. Gemeten 27-11: de beschikking komt NIET per mail
// (MijnOverheid/het belastingloket; 2025 en 2026 geen seintje in Gmail), dus geen mailherkenning maar:
//   - woz-lees geeft ook dagtekening, maten en vergelijk (nieuwe WOZ naast vorig jaar, buurtgemiddelde, indicatie, maten naast BAG,
//     bezwaar_tot = dagtekening + 42 dagen); het controlescherm in de app is de "kaart" met Klopt, bewaren;
//   - woz-bewaar zet in 00_Systeem/Deadlines.md (onder ## Actueel, idempotent op een sleutel in de kolom Bron) de bezwaartermijn en, bij de
//     woning, het seintje voor volgend jaar (31-3, signaleer 35): die komen als [jij]-regel in het actielijstje / Voor jou;
//   POST /app/vastgoed/woz-bezwaar {id, jaar, opnieuw?}  Gmail-CONCEPT via het mailluik (bandjesMailConcept; nooit versturen). De tekst is
//     vast (vastgoed.js wozBezwaarTekst) uit de bevestigde rij in woz_eigen: geen taalmodel, geen vrije getallen (review Codex MOET 1).
//     Het adres van het WOZ-loket komt uit het dossier in de vault. Tweede keer = 409 tenzij opnieuw.
// Audit/log: alleen route + reden; nooit een adres, nummer of bedrag.
const VASTGOED_DIR = serverPad('vastgoed', process.env.VASTGOED_DIR, '/opt/data/vastgoed', serverProefDeel('vastgoed'));
const VASTGOED_BANK = serverPad('vastgoed_bank', process.env.BANK_DIR ? path.join(process.env.BANK_DIR, 'transacties.sqlite') : '', '/opt/data/bank/transacties.sqlite', serverProefDeel('bank/transacties.sqlite'));   // wv3102: alleen lezen
const VASTGOED_TIBBER = serverPad('vastgoed_tibber', process.env.TIBBER_DIR ? path.join(process.env.TIBBER_DIR, 'tibber.sqlite') : '', '/opt/data/tibber/tibber.sqlite', serverProefDeel('tibber/tibber.sqlite'));   // wv3102: alleen lezen
const vastgoedApp = (function () {
  const p = path.join(__dirname, 'vastgoed.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ map: VASTGOED_DIR, vault: VAULT, bank: VASTGOED_BANK, tibber: VASTGOED_TIBBER,
      // wv4448 (HoldingLener fase 7): de stand van de woninglening uit HoldingLener (één bron); lukt dat niet, dan de vault-json zoals vóór fase 7
      holdingLening: function (dag) { try { return typeof S.holdinglenerApp !== 'undefined' && S.holdinglenerApp && typeof S.holdinglenerApp.woningStand === 'function' ? S.holdinglenerApp.woningStand(dag) : null; } catch (e) { return null; } },
      bronnen: async function (invoer) {
        if (typeof S.osintRun !== 'function' || !fs.existsSync(S.OSINT_SCRIPT)) return { ok: false };
        invoer.sleutels = await S.osintSleutels();   // EP-online uit de kluis, via stdin (nooit in env, log of uitkomst)
        return S.osintRun(['vastgoed'], invoer);
      },
      // wv4231 (L43): open rijen van de Correspondentie-Wachter (alleen lezen; status wacht of gemeld) voor de wachtpunten op de projectkaart
      wachter: async function () {
        if (typeof appN8nRijen !== 'function' || typeof WK_TABEL === 'undefined') return { rijen: null };
        const rijen = await appN8nRijen(WK_TABEL.correspondentie.n8n, { type: 'or', filters: [{ columnName: 'status', condition: 'eq', value: 'wacht' }, { columnName: 'status', condition: 'eq', value: 'gemeld' }] }, 400);
        return { rijen: rijen, volledig: rijen.length < 400 };
      },
      // wv4353 (L43 stap 2): bouwfoto's uit één Immich-album per project (alleen lezen, miniaturen; de witte lijst in immich.js is de grens)
      fotos: typeof immichMl !== 'undefined' && immichMl ? { albums: function () { return immichMl.albums(); }, albumFotos: function (id, max) { return immichMl.albumFotos(id, max); },
        beeld: function (id) { return immichMl.beeld(id, 'klein'); } } : null });
  } catch (e) { logError('vastgoed', new Error('laden faalde')); return null; }
})();
// wv3102: WOZ-beschikking. Klaarstaande bestanden alleen in het geheugen (token → bestand), 15 min, hooguit 4, per apparaat.
const VASTGOED_WOZ = new Map();
const VASTGOED_WOZ_MS = 15 * 60 * 1000;
function vastgoedWozSoort(buf) {
  if (buf.length > 5 && buf.slice(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}
// Tekst uit het stuk, lokaal: pdftotext (eerste 4 pagina's) of tesseract (nld). Faalt het: lege tekst (David vult dan zelf in). Geen log van inhoud.
function vastgoedWozTekst(buf, soort) {
  return new Promise(function (klaar) {
    const pr = soort === 'pdf' ? spawn('/usr/bin/pdftotext', ['-q', '-l', '4', '-enc', 'UTF-8', '-', '-'], { stdio: ['pipe', 'pipe', 'ignore'] })
      : spawn('tesseract', ['stdin', 'stdout', '-l', 'nld', '--psm', '3'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const delen = []; let n = 0, af = false;
    const eind = function (t) { if (af) return; af = true; clearTimeout(tm); klaar(t); };
    const tm = setTimeout(function () { try { pr.kill('SIGKILL'); } catch (e) {} eind(''); }, 60000);
    pr.stdout.on('data', function (c) { n += c.length; if (n <= 2 * 1024 * 1024) delen.push(c); });
    pr.on('error', function () { eind(''); });
    pr.on('close', function (code) { eind(code === 0 ? Buffer.concat(delen).toString('utf8') : ''); });
    pr.stdin.on('error', function () {});
    pr.stdin.end(buf);
  });
}
async function appVastgoedWoz(res, a, route, d) {
  d = d || {};
  for (const [k, v] of VASTGOED_WOZ) if (v.tot < Date.now()) VASTGOED_WOZ.delete(k);
  if (route === 'POST /app/vastgoed/woz-lees') {
    if (!appTeller('vastgoed-woz', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed-woz');
    const id = Number(d.id);
    if (!Number.isInteger(id) || id < 1) return appWeiger(res, 400, 'id ontbreekt', 'vastgoed woz id');
    if (typeof d.bestand !== 'string' || !d.bestand || d.bestand.length > 14 * 1024 * 1024) return appWeiger(res, 413, 'bestand ontbreekt of is te groot (hooguit 10 MB)', 'vastgoed woz groot');
    const buf = Buffer.from(d.bestand, 'base64');
    const soort = vastgoedWozSoort(buf);
    if (!soort) return appWeiger(res, 415, 'alleen een pdf of een foto (jpg of png)', 'vastgoed woz soort');
    const tekst = await vastgoedWozTekst(buf, soort);
    const voorstel = vastgoedApp.wozHerken(tekst);
    const token = crypto.randomBytes(16).toString('hex');
    while (VASTGOED_WOZ.size >= 4) VASTGOED_WOZ.delete(VASTGOED_WOZ.keys().next().value);
    VASTGOED_WOZ.set(token, { buf: buf, soort: soort, id: id, apparaat: a && a.id, tot: Date.now() + VASTGOED_WOZ_MS, maten: voorstel && voorstel.maten || {} });
    let vergelijk = null;   // wv4229: alleen als jaar en waarde gelezen zijn; anders rekent de app na het invullen niets (bewaren geeft hem wel)
    if (voorstel && voorstel.jaar && voorstel.waarde) { try { vergelijk = vastgoedApp.wozVergelijk(Object.assign({ id: id }, voorstel)); } catch (e) { vergelijk = null; } }
    res._app.reden = 'vastgoed woz gelezen' + (tekst ? '' : ' zonder tekst');
    return appStuur(res, 200, { ok: true, token: token, soort: soort, tekst: !!tekst.trim(), voorstel: voorstel, vergelijk: vergelijk });
  }
  // woz-bewaar: alleen met het token van dit apparaat en voor hetzelfde object
  const k = VASTGOED_WOZ.get(String(d.token || ''));
  if (!k || k.apparaat !== (a && a.id) || k.id !== Number(d.id)) return appWeiger(res, 410, 'het bestand staat niet meer klaar; voeg het opnieuw toe', 'vastgoed woz verlopen');
  let c;
  try { c = vastgoedApp.wozControle(d); } catch (e) { return appWeiger(res, e && e.status || 400, e && e.status ? e.message : 'ongeldig', 'vastgoed woz ' + (e && e.status || 400)); }
  if (!SERVER_ECHT && serverZelfdePlek(VAULT, '/opt/data/AI_SecondBrain')) return appWeiger(res, 409, 'proefserver: niet in de echte vault', 'vastgoed woz proef');
  const map = '20_Prive/Bronnen/Huis';
  let rel = null;
  try {
    for (let i = 1; i <= 9 && !rel; i++) {
      const naam = 'Prive - ' + c.jaar + ' - ' + c.stam + (i > 1 ? ' (' + i + ')' : '') + '.' + k.soort;
      if (VV().schrijf(path.join(VAULT, map, naam), k.buf, { modus: 0o660, alsGelijk: function (st) { return !st; } })) rel = map + '/' + naam;
    }
  } catch (e) { logError('vastgoed-woz', new Error('stuk bewaren faalde')); return appWeiger(res, 503, 'het stuk kon niet in het dossier; probeer het zo opnieuw', 'vastgoed woz schrijven'); }
  if (!rel) return appWeiger(res, 409, 'er staan al te veel stukken met deze naam', 'vastgoed woz naam');
  VASTGOED_WOZ.delete(String(d.token));
  let vl;
  try { vl = vastgoedApp.wozVastleggen(d, { pad: rel, sha: crypto.createHash('sha256').update(k.buf).digest('hex'), maten: k.maten }); }
  catch (e) { logError('vastgoed-woz', new Error('vastleggen faalde')); return appWeiger(res, 503, 'het stuk staat in het dossier, maar de waarde kon niet worden bewaard; voeg het opnieuw toe', 'vastgoed woz vastleggen'); }
  const deadline = vastgoedWozDeadline(vl && vl.vergelijk);
  res._app.reden = 'vastgoed woz bewaard' + (deadline.ok ? '' : ' (register: ' + deadline.reden + ')');
  return appStuur(res, 200, { ok: true, pad: rel, vergelijk: (vl && vl.vergelijk) || null, deadline: deadline });
}
// wv4229: de bezwaartermijn en het seintje voor volgend jaar in het deadline-register. Faalt dit, dan blijft het bewaren gelukt.
function vastgoedWozDeadline(v) {
  if (!v) return { ok: false, reden: 'geen vergelijking' };
  try {
    const V = require(path.join(__dirname, 'vastgoed.js'));
    const regels = V.wozDeadlineRegels(v, appYmd(Date.now()));
    if (!regels.length) return { ok: true, regels: 0 };
    let tabel = true;
    const gezet = VV().wijzig(dlRegister(), function (t) { const n = V.deadlineErbij(t, regels); if (n === null && regels.some(function (r) { return String(t).indexOf('(' + r.sleutel + ')') < 0; })) tabel = false; return n; }, { grendel: 5 });
    if (!tabel) return { ok: false, reden: 'tabel Actueel niet gevonden' };
    // bezwaar_tot alleen als de termijnregel erbij hoorde (termijn nog niet voorbij); de app zegt dan "staat in je deadlines"
    return { ok: true, regels: gezet ? regels.length : 0, bezwaar_tot: regels.some(function (r) { return r.sleutel.indexOf('vastgoed-woz-bezwaar-') === 0; }) ? v.bezwaar_tot : null };
  } catch (e) { logError('vastgoed-woz-deadline', new Error('register niet bijgewerkt')); return { ok: false, reden: 'register niet bij te werken' }; }
}
// wv4229: concept-bezwaar als Gmail-concept (David verstuurt zelf; nooit versturen)
const VASTGOED_BEZWAAR_BEZIG = new Set();
async function appVastgoedWozBezwaar(res, d) {
  if (!appTeller('vastgoed-woz-bezwaar', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed-woz-bezwaar');
  if (!SERVER_ECHT) return appWeiger(res, 409, 'proefserver: geen concept in Gmail', 'vastgoed bezwaar proef');
  let c;
  try { c = vastgoedApp.wozBezwaar(d || {}); } catch (e) { return appWeiger(res, e && e.status || 400, e && e.status ? e.message : 'ongeldig', 'vastgoed bezwaar ' + (e && e.status || 400)); }
  // review Codex ZOU 1: één concept tegelijk per object en jaar (twee tikken vlak na elkaar maken geen twee concepten)
  const slot = Number(d.id) + '-' + Number(d.jaar);
  if (VASTGOED_BEZWAAR_BEZIG.has(slot)) return appWeiger(res, 409, 'het concept wordt al gemaakt', 'vastgoed bezwaar bezig');
  VASTGOED_BEZWAAR_BEZIG.add(slot);
  let r;
  try { r = await bandjesMailConcept(c); } finally { VASTGOED_BEZWAAR_BEZIG.delete(slot); }
  if (!r.ok) {
    res._app.reden = 'vastgoed bezwaar mislukt';
    return appStuur(res, r.zeker ? 502 : 504, { ok: false, onzeker: !r.zeker, fout: r.zeker ? 'Het concept kon niet in Gmail: ' + r.reden + '.' : 'Geen bevestiging van het mailluik. Kijk in Gmail bij Concepten of het er toch staat voor je het opnieuw probeert.' });
  }
  vastgoedApp.wozConceptGezet(Number(d.id), Number(d.jaar));
  res._app.reden = 'vastgoed bezwaar concept';
  return appStuur(res, 200, { ok: true, concept: true });
}
// wv4231 (besluitenpagina nr 943 = L43): een wachtpunt op de projectkaart als Gmail-CONCEPT (vaste tekst uit vastgoed.js projectConceptTekst; nooit
// versturen). De app stuurt alleen de sleutel; wachtpunt en adres zoekt de module opnieuw op. Eén tegelijk per sleutel; tweede keer 409 tenzij opnieuw.
const VASTGOED_PROJECT_BEZIG = new Set();
async function appVastgoedProjectConcept(res, d) {
  if (!appTeller('vastgoed-project-concept', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed-project-concept');
  if (!SERVER_ECHT) return appWeiger(res, 409, 'proefserver: geen concept in Gmail', 'vastgoed project-concept proef');
  let c;
  try { c = await vastgoedApp.projectConcept(d || {}); } catch (e) { return appWeiger(res, e && e.status || 400, e && e.status ? e.message : 'ongeldig', 'vastgoed project-concept ' + (e && e.status || 400)); }
  const slot = String(d.sleutel);
  if (VASTGOED_PROJECT_BEZIG.has(slot)) return appWeiger(res, 409, 'het concept wordt al gemaakt', 'vastgoed project-concept bezig');
  VASTGOED_PROJECT_BEZIG.add(slot);
  let r;
  try { r = await bandjesMailConcept(c); } finally { VASTGOED_PROJECT_BEZIG.delete(slot); }
  if (!r.ok) {
    res._app.reden = 'vastgoed project-concept mislukt';
    return appStuur(res, r.zeker ? 502 : 504, { ok: false, onzeker: !r.zeker, fout: r.zeker ? 'Het concept kon niet in Gmail: ' + r.reden + '.' : 'Geen bevestiging van het mailluik. Kijk in Gmail bij Concepten of het er toch staat voor je het opnieuw probeert.' });
  }
  vastgoedApp.projectConceptGezet(slot);
  res._app.reden = 'vastgoed project-concept';
  return appStuur(res, 200, { ok: true, concept: true });
}
async function appVastgoed(req, res, a, route, d) {
  if (!vastgoedApp) return appWeiger(res, 404, 'Vastgoed zit niet in deze versie van de pod', 'vastgoed ontbreekt');
  // wv4353: een miniatuur van een bouwfoto (eigen teller: één opening = tientallen miniaturen); de module geeft alleen ids die nu op een kaart staan
  if (/^GET \/app\/vastgoed\/foto\//.test(route)) {
    if (!appTeller('vastgoed-foto', 1500, 3600000)) return appWeiger(res, 429, 'te veel foto\'s dit uur', 'grens vastgoed-foto');
    let f;
    try { f = await vastgoedApp.app({ pad: route.replace(/^GET /, ''), methode: 'GET' }); }
    catch (e) { logError('vastgoed-foto', new Error('foto faalde')); return appWeiger(res, 503, 'de foto kon nu niet geladen worden', 'vastgoed foto fout'); }
    res._app.stil = f.status === 200; if (f.status !== 200) res._app.reden = String(f.reden || 'vastgoed foto').slice(0, 80);
    return appStuur(res, f.status, f.body);
  }
  if (!appTeller('vastgoed', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed');
  if (route === 'POST /app/vastgoed/project-concept') {
    try { return await appVastgoedProjectConcept(res, d); }
    catch (e) { logError('vastgoed-project-concept', new Error('route faalde')); return appWeiger(res, 503, 'het concept lukte nu niet; probeer het zo opnieuw', 'vastgoed project-concept fout'); }
  }
  if (route === 'POST /app/vastgoed/woz-bezwaar') {
    try { return await appVastgoedWozBezwaar(res, d); }
    catch (e) { logError('vastgoed-woz-bezwaar', new Error('route faalde')); return appWeiger(res, 503, 'het concept lukte nu niet; probeer het zo opnieuw', 'vastgoed bezwaar fout'); }
  }
  if (route === 'POST /app/vastgoed/woz-lees' || route === 'POST /app/vastgoed/woz-bewaar') {
    try { return await appVastgoedWoz(res, a, route, d); }
    catch (e) { logError('vastgoed-woz', new Error('route faalde')); return appWeiger(res, 503, 'Vastgoed is nu niet te lezen; probeer het zo opnieuw', 'vastgoed woz fout'); }
  }
  const post = route.indexOf('POST ') === 0;
  if (route === 'POST /app/vastgoed/kelder-pdf') {   // wv4182: het kelderdossier als pdf in Bestanden (David stuurt hem zelf door)
    if (!appTeller('vastgoed-kelder-pdf', 10, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed-kelder-pdf');
    const r = await vastgoedKelderPdf();
    res._app.reden = 'vastgoed kelder-pdf ' + (r.ok ? 'gezet' : r.reden);
    return r.ok ? appStuur(res, 200, { ok: true, naam: r.naam }) : appWeiger(res, r.status || 503, r.fout || 'de pdf lukte nu niet', 'vastgoed kelder-pdf');
  }
  if (route === 'POST /app/vastgoed/ververs') {
    if (!rolPrimair()) return appWeiger(res, 409, 'openbare gegevens ophalen kan alleen op de hoofdpod', 'vastgoed niet primair');
    if (!appTeller('vastgoed-ververs', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens vastgoed-ververs');
  }
  let u;
  try { u = await vastgoedApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('vastgoed', new Error('route faalde')); return appWeiger(res, 503, 'Vastgoed is nu niet te lezen; probeer het zo opnieuw', 'vastgoed fout'); }   // geen inhoud in de log
  if (u.status === 200 && route === 'POST /app/vastgoed/gezien' && AN) loketMeld({ app: 'vastgoed', onderwerp: 'nieuw', laan: 'teller', aantal: 0 }).catch(function () {});   // wv4228: de tegel meteen op nul
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'vastgoed').slice(0, 80);
  return appStuur(res, u.status, u.body);
}
// wv4227 (besluitenpagina nr 939 = L39, David Ja 25-11-2026 22:27): Socev kan Vastgoed lezen in het gewone gesprek (skill vastgoed).
// Zelfde overzicht en berekening als het scherm; alleen lezen (kern, tab, zoek), met een link naar het tabblad. Opent met de agent-sleutel
// (Socev, zonder kluis) of API_SECRET; geen nieuwe sleutel. Alleen de bekende velden gaan door (de secret niet). Log zonder inhoud.
//   POST /smal/vastgoed {secret, opdracht: kern | tab | zoek, object?, tab?, woorden?}
async function vastgoedSmal(d) {
  if (!vastgoedApp || typeof vastgoedApp.gesprek !== 'function') return { status: 404, j: { ok: false, fout: 'Vastgoed zit niet in deze versie van de pod' } };
  const b = {};
  ['opdracht', 'object', 'tab', 'woorden'].forEach(function (k) { if (d[k] != null) b[k] = String(d[k]).slice(0, 200); });
  let u;
  try { u = await vastgoedApp.gesprek(b); }
  catch (e) { logError('vastgoed', new Error('gesprek faalde')); return { status: 503, j: { ok: false, fout: 'Vastgoed is nu niet te lezen; probeer het zo opnieuw' } }; }   // geen inhoud in de log
  return { status: u.status, j: u.body };
}
function vastgoedInfo() {
  if (!vastgoedApp) return { aan: false };
  try { return Object.assign(vastgoedApp.info(), { tik: vastgoedTikStand }); } catch (e) { return { aan: true, fout: true }; }
}
// ── wv4182 (besluitenpagina nr 149 = 2C49, David Ja 25-11-2026 22:27): kelderdossier als pdf en de dagelijkse ronde ──
// Pdf: vastgoed.js maakt de markdown (zelfde inhoud als het scherm Kelder), omzet.js maakt er in zijn eigen kindproces een pdf van
// (Chromium, JS uit, netwerk dicht) en appBewaar zet hem in Bestanden (30 dagen, label "Kelderdossier"). Niets naar buiten.
// Ronde: elke 15 min een tik; op de hoofdpod (SERVER_ECHT, rolPrimair) tussen 07:00 en 21:59 Amsterdam eens per dag vastgoed.ronde()
// (dossier lezen; openbare gegevens alleen als ze ouder zijn dan 30 dagen; vergelijken met de vorige momentopname). Een gevonden
// wijziging ligt als melding_open in vastgoed.sqlite (samen met de wijzigingen in één transactie, review Codex MOET 2); de tik verstuurt
// hem (bron vastgoed, soort dag, vaste sleutel) en wist hem pas na een 200. Mislukt het, dan de volgende tik opnieuw met dezelfde sleutel.
// Geen wijziging = geen bericht. /health vastgoed.tik: laatste ronde, fout (zonder inhoud).
const vastgoedTikStand = { laatst: null, fout: null, verstuurd: 0, pdf: null };
let vastgoedTikBezig = false;
async function vastgoedKelderPdf() {
  if (!vastgoedApp || typeof vastgoedApp.kelder !== 'function') return { ok: false, status: 404, reden: 'geen module', fout: 'Vastgoed zit niet in deze versie van de pod' };
  if (!S.omzetter) return { ok: false, status: 503, reden: 'geen omzetter', fout: 'de pdf-maker zit niet in deze versie van de pod' };
  let d;
  try { d = vastgoedApp.kelder(); } catch (e) { return { ok: false, status: e && e.status || 503, reden: 'dossier', fout: e && e.status ? e.message : 'het kelderdossier is nu niet te lezen' }; }
  const dag = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date());
  const naam = 'Kelderdossier ' + dag.replace(/\//g, '-');
  let r;
  try { r = await S.omzetter.omzet({ naam: naam + '.md', soort: 'md', tekst: d.md, formaat: 'pdf' }); }
  catch (e) { logError('vastgoed-kelder-pdf', new Error('omzetten faalde')); return { ok: false, status: 503, reden: 'omzet', fout: 'de pdf lukte nu niet' }; }
  if (!r || r.status !== 200 || !r.j || !r.j.inhoud) return { ok: false, status: 503, reden: 'omzet ' + (r && r.status), fout: 'de pdf lukte nu niet' };
  const id = crypto.randomBytes(8).toString('hex');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vg-kelder-'));
  try {
    fs.writeFileSync(path.join(dir, naam + '.pdf'), Buffer.from(r.j.inhoud, 'base64'), { mode: 0o600 });
    const m = appBewaar(id, dir, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'Kelderdossier (Vastgoed)', ok: true });
    if (!m || !m.bestanden || !m.bestanden.length) return { ok: false, status: 507, reden: 'bestanden vol', fout: 'Bestanden is vol; ruim eerst iets op' };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* tijdelijk */ } }
  vastgoedTikStand.pdf = new Date().toISOString();
  return { ok: true, naam: naam + '.pdf' };
}
// wv4228 (besluitenpagina nr 940 = L40): de data uit Binnenkort (ALV, energielabel, rentevast, WOZ-seintje, toekomstige data van de woning) ook
// in het deadline-register (00_Systeem/Deadlines.md, ## Actueel) en zo in OVIS Calendar. Idempotent op een sleutel in de kolom Bron; een regel die
// er al met de hand staat (zelfde datum en hetzelfde woord) komt er niet bij. Geen bedragen. Eens per dag vanuit de tik.
let vastgoedRegisterDag = null;
async function vastgoedBinnenkortRegister(dag) {
  try {
    const V = require(path.join(__dirname, 'vastgoed.js'));
    const u = await vastgoedApp.app({ pad: '/app/vastgoed', methode: 'GET' });
    const nb = u && u.status === 200 && u.body && u.body.nu_binnenkort;
    if (!nb) return { ok: false, reden: 'overzicht niet te lezen' };
    const regels = V.binnenkortRegels(nb.binnenkort);
    if (!regels.length) return { ok: true, gezet: 0 };
    let gezet = 0, tabel = true;
    VV().wijzig(dlRegister(), function (t) {
      const nodig = V.binnenkortNodig(t, regels);
      const n = nodig.length ? V.binnenkortErbij(t, nodig) : null;   // review Codex MOET 2: een verschoven datum vervangt de oude regel
      if (n === null && nodig.some(function (r) { return String(t).indexOf('(' + r.sleutel + ')') < 0; })) tabel = false;
      gezet = n === null ? 0 : nodig.filter(function (r) { return String(t).indexOf('(' + r.sleutel + ')') < 0; }).length;
      return n;
    }, { grendel: 5 });
    return tabel ? { ok: true, gezet: gezet } : { ok: false, reden: 'tabel Actueel niet gevonden' };
  } catch (e) { logError('vastgoed-register', new Error('register niet bijgewerkt')); return { ok: false, reden: 'register niet bij te werken' }; }
}
async function vastgoedTik(o) {
  const x = o || {};
  if (!vastgoedApp || typeof vastgoedApp.ronde !== 'function' || vastgoedTikBezig) return { ok: false };
  if (!x.nu && (!SERVER_ECHT || !rolPrimair())) return { ok: false, reden: 'niet primair' };
  const nuMs = x.nu || Date.now();
  const uur = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(new Date(nuMs)));
  if (uur < 7 || uur > 21) return { ok: true, buiten_uren: true };
  const dag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nuMs));
  vastgoedTikBezig = true;
  try {
    let r = null;
    if (vastgoedApp.rondeDag() !== dag) {
      r = await vastgoedApp.ronde({ dag: dag });
      vastgoedTikStand.laatst = new Date().toISOString();
      vastgoedTikStand.ronde = { nulpunt: !!r.nulpunt, wijzigingen: r.wijzigingen, opgehaald: r.opgehaald };   // alleen aantallen (geen log: test/vastgoed.sh)
      if (r.pdf_nodig) { const p = await vastgoedKelderPdf(); if (p.ok) vastgoedApp.kelderPdfGezet(r.kelder_hash); }
    }
    if (vastgoedRegisterDag !== dag) { const rg = await vastgoedBinnenkortRegister(dag); if (rg.ok) vastgoedRegisterDag = dag; vastgoedTikStand.register = { dag: dag, ok: !!rg.ok, gezet: rg.gezet || 0, reden: rg.reden || null }; }   // wv4228
    const m = vastgoedApp.meldingOpen();
    if (m && m.tekst && m.sleutel) {
      const b = await (x.bericht || berichtIntern)({ kanaal: 'hoofd', bron: 'vastgoed', klasse: 'normaal', soort: 'dag', tekst: m.tekst, sleutel: 'vastgoed-' + m.sleutel });
      if (!b || b.status !== 200) throw berichtFout(b);
      vastgoedApp.meldingVerstuurd(m.sleutel);
      vastgoedTikStand.verstuurd++;
    }
    vastgoedTikStand.fout = null;
    return { ok: true, ronde: r };
  } catch (e) {
    vastgoedTikStand.fout = { op: new Date().toISOString(), reden: String(e && (e.code || e.message) || e).replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 80) };
    logError('vastgoed-tik', new Error('ronde of bericht faalde'));
    return { ok: false };
  } finally { vastgoedTikBezig = false; }
}
if (vastgoedApp && SERVER_ECHT) { setTimeout(function () { vastgoedTik().catch(function () {}); }, 120000).unref(); setInterval(function () { vastgoedTik().catch(function () {}); }, 15 * 60000).unref(); }
// ── einde OVIS Vastgoed ──
  return { VASTGOED_BANK, appVastgoed, vastgoedApp, vastgoedInfo, vastgoedSmal };
};
