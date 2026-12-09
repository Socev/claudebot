'use strict';
// server-delen/holdinglener.js — uit server.js geknipt (regels 33807–34217 van b264bfd) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VASTGOED_BANK, VAULT, VV, appBewaar, appSbRpc, appStaat, appStuur, appTeller, appWeiger, crypto, dlRegister, facturenMagOpenen, fs, logError, ovisBoxRij, path, rolPrimair, sbBeheerQuery, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): finD1, OSINT_SCRIPT, omzetter, osintRun
// ── OVIS HoldingLener fase 1 (wv4440, David 30-11-2026 11:13 "Bouwen maar!"; plan vault "01_Ontwikkeling/OVIS HoldingLener - herbouwplan v2
// (Fable 5.2, 30-11-2026)" § 7–8) ──
// Eén register van Davids leningen (privé, privé met Cynthia, Holding, Tolgaarde, Groenhouten, Praktijkhouders BV, de mensen om hem heen en
// de banken), te bekijken vanuit elke positie en als Groep. Logica en rekenkern in holdinglener.js (alleen fs, path, node:sqlite; geen
// netwerk); opslag /opt/data/holdinglener (700): holdinglener.sqlite (600) en de startvulling startvulling.json (600, Davids echte leningen;
// nooit in git). De hypotheek neemt de bankstand over uit dezelfde vault-json als Vastgoed (woning-bron.js, alleen lezen).
// Fase 1 is alleen lezen: geen route schrijft een lening, er gaat niets naar buiten.
//   GET  /app/holdinglener                    alle posities met te vorderen, schuldig, netto, Aandacht, lopende leningen, vervaldata, archief
//   GET  /app/holdinglener/lening/<id>        één lening: beide kanten, delen, schema, standen, verloop, niet zeker, stukken; wv4442: leven (gebeurtenissen, logboek, acties)
//   POST /app/holdinglener/gebeurtenis        wv4442 (fase 3): {actie: voorstel | proef | bevestig | terug, …} oninbaar, dubieus, kwijtschelding, oversluiten,
//                                             addendum, rente, aflossing, herstel. Voorstel schrijft niets; een proef telt nergens mee tot David bevestigt.
//   POST /app/holdinglener/notitie-pdf {id}   wv4442: de notitie bij een gebeurtenis als pdf in Bestanden
//   POST /smal/holdinglener {secret, opdracht: kern | positie | lening, positie?, lening?}   Socev in het gewone gesprek (alleen lezen)
// Audit/log: alleen route + vaste reden; nooit een naam of bedrag.
const HOLDINGLENER_DIR = serverPad('holdinglener', process.env.HOLDINGLENER_DIR, '/opt/data/holdinglener', serverProefDeel('holdinglener'));
// wv4441 (fase 2): de bank alleen lezen — zakelijk uit Facturen (alleen waar Facturen open mag: de primaire Olares-kant), privé uit de bank-lezer
const HOLDINGLENER_BANK_ZAK = serverPad('holdinglener_bank_zakelijk', process.env.FACTUREN_DIR ? path.join(process.env.FACTUREN_DIR, 'facturen.sqlite') : '', '/opt/data/facturen/facturen.sqlite', serverProefDeel('facturen/facturen.sqlite'));
const holdinglenerApp = (function () {
  const p = path.join(__dirname, 'holdinglener.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ map: HOLDINGLENER_DIR,
      bankstand: function () { return require(path.join(__dirname, 'woning-bron.js')).bankstand(VAULT); },
      bank: { get facturen() { return SERVER_ECHT && !facturenMagOpenen() ? null : HOLDINGLENER_BANK_ZAK; }, prive: VASTGOED_BANK },
      get vault() { return VAULT; },   // wv4442: een stuk bij een gebeurtenis moet als bestand in de vault staan (alleen bestaan toetsen)
      entiteit: function (id) { return holdinglenerEntiteit(id); } });   // wv4443: adres, KvK en rekening van de eigen partijen uit de factuurgenerator
  } catch (e) { logError('holdinglener', new Error('laden faalde')); return null; }
})();
async function appHoldinglener(req, res, a, route, d) {
  if (!holdinglenerApp) return appWeiger(res, 404, 'HoldingLener zit niet in deze versie van de pod', 'holdinglener ontbreekt');
  if (!appTeller('holdinglener', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener');
  const post = route.indexOf('POST ') === 0;
  if (route === 'POST /app/holdinglener/gezien' && !appTeller('holdinglener-gezien', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener gezien');
  if (route === 'POST /app/holdinglener/gebeurtenis' && !appTeller('holdinglener-gebeurtenis', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener gebeurtenis');
  if (route === 'POST /app/holdinglener/norm' && !appTeller('holdinglener-norm', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener norm');   // wv4445: Davids Ja/Nee op een normvoorstel
  if (route === 'POST /app/holdinglener/notitie-pdf') {   // wv4442: de notitie bij een gebeurtenis als pdf in Bestanden (David geeft hem zelf door)
    if (!appTeller('holdinglener-pdf', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener-pdf');
    const r = await holdinglenerNotitiePdf(d && d.id);
    res._app.reden = 'holdinglener notitie-pdf ' + (r.ok ? 'gezet' : r.reden);
    return r.ok ? appStuur(res, 200, { ok: true, naam: r.naam }) : appWeiger(res, r.status || 503, r.fout || 'de pdf lukte nu niet', 'holdinglener notitie-pdf');
  }
  // wv4443 (fase 4): nieuwe lening
  if (route === 'POST /app/holdinglener/nieuw' && !appTeller('holdinglener-nieuw', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener nieuw');   // het formulier rekent mee
  if (route === 'POST /app/holdinglener/adresboek') {
    if (!appTeller('holdinglener-adres', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener adresboek');
    const q = String(d && d.q || '');
    if (d && d.kvk) { const k = await holdinglenerKvk(d.kvk); res._app.reden = 'holdinglener kvk ' + (k.ok ? 'gevonden' : k.status); return k.ok ? appStuur(res, 200, k) : appWeiger(res, k.status, k.fout, 'holdinglener kvk'); }
    let r;
    try { r = await holdinglenerAdresboek(q); } catch (e) { logError('holdinglener', new Error('adresboek faalde')); return appWeiger(res, 503, 'het adresboek is nu niet te lezen', 'holdinglener adresboek'); }
    res._app.stil = true;
    return appStuur(res, 200, r);
  }
  if (route === 'POST /app/holdinglener/contract') {
    if (!appTeller('holdinglener-pdf', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener-pdf');
    const r = await holdinglenerContract(d && d.id);
    res._app.reden = 'holdinglener contract ' + (r.ok ? 'gezet' : r.reden);
    return r.ok ? appStuur(res, 200, { ok: true, naam: r.naam, namen: r.namen }) : appWeiger(res, r.status || 503, r.fout || 'het contract lukte nu niet', 'holdinglener contract');
  }
  if (route === 'POST /app/holdinglener/kwijting') {   // wv4448 (fase 7): de kwijtingsverklaring als pdf en Word in Bestanden (NL of Engels)
    if (!appTeller('holdinglener-pdf', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener-pdf');
    const r = await holdinglenerKwijting(d && d.id, d && d.taal);
    res._app.reden = 'holdinglener kwijting ' + (r.ok ? 'gezet' : r.reden);
    return r.ok ? appStuur(res, 200, { ok: true, naam: r.naam, namen: r.namen }) : appWeiger(res, r.status || 503, r.fout || 'de verklaring lukte nu niet', 'holdinglener kwijting');
  }
  if (route === 'POST /app/holdinglener/wat-als' && !appTeller('holdinglener-watals', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener wat-als');
  if (route === 'POST /app/holdinglener/rapport') {   // wv4446 (fase 6): een rapport voor de boekhouder als pdf, Word en Excel in Bestanden
    if (!appTeller('holdinglener-rapport', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener rapport');
    const r = await holdinglenerRapport(d || {}, true);
    res._app.reden = 'holdinglener rapport ' + (r.ok ? String((d || {}).soort || '').slice(0, 12) + ' gezet' : r.reden);
    return r.ok ? appStuur(res, 200, { ok: true, titel: r.titel, naam: r.naam, namen: r.namen, samenvatting: r.samenvatting, jaarrekening: r.jaarrekening })
      : appWeiger(res, r.status || 503, r.fout || 'het rapport lukte nu niet', 'holdinglener rapport');
  }
  if (route === 'POST /app/holdinglener/agenda') {
    if (!appTeller('holdinglener-agenda', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens holdinglener agenda');
    const r = holdinglenerAgenda(d && d.id);
    res._app.reden = 'holdinglener agenda ' + (r.ok ? r.gezet + '/' + r.al : r.status);
    return r.ok ? appStuur(res, 200, r) : appWeiger(res, r.status || 503, r.fout, 'holdinglener agenda');
  }
  let u;
  try { u = holdinglenerApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('holdinglener', new Error('route faalde')); return appWeiger(res, 503, 'HoldingLener is nu niet te lezen; probeer het zo opnieuw', 'holdinglener fout'); }   // geen inhoud in de log
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'holdinglener').slice(0, 80);
  if (post && u.status === 200 && typeof appStaat !== 'undefined') appStaat.vjCache = null;
  // wv4443: getekend → de vervaldata meteen in het deadline-register (lukt dat niet, dan staat er een knop bij de lening)
  if (route === 'POST /app/holdinglener/nieuw' && u.status === 200 && d && d.actie === 'staat' && d.naar === 'getekend' && !u.body.al) {
    try { u.body.agenda = holdinglenerAgenda(d.id); } catch (e) { u.body.agenda = { ok: false, fout: 'het deadline-register is nu niet bij te werken' }; }
  }
  return appStuur(res, u.status, u.body);
}
// wv4442 (fase 3): de notitie bij een gebeurtenis (afboekingsnotitie, kwijtingsverklaring als concept, oversluitnotitie, addendum) als pdf:
// holdinglener.js maakt de markdown, omzet.js de pdf (eigen kindproces, JS uit, netwerk dicht), appBewaar zet hem in Bestanden. Niets naar buiten.
async function holdinglenerNotitiePdf(id) {
  if (!holdinglenerApp || typeof holdinglenerApp.notitie !== 'function') return { ok: false, status: 404, reden: 'geen module', fout: 'HoldingLener zit niet in deze versie van de pod' };
  let n;
  try { n = holdinglenerApp.notitie(id); } catch (e) { return { ok: false, status: e && e.status || 503, reden: 'notitie', fout: e && e.status ? e.message : 'de notitie is nu niet te maken' }; }
  return holdinglenerBestanden(n, ['pdf'], 'notitie');
}
// wv4443: één weg voor de notitie (pdf) en het contract (pdf + Word): omzet.js maakt ze (eigen kindproces, JS uit, netwerk dicht), appBewaar zet
// ze samen in Bestanden. Niets naar buiten.
async function holdinglenerBestanden(n, formaten, soort) {
  if (!S.omzetter) return { ok: false, status: 503, reden: 'geen omzetter', fout: 'de pdf-maker zit niet in deze versie van de pod' };
  const bufs = [];
  for (const f of formaten) {
    let r;
    try { r = await S.omzetter.omzet({ naam: n.naam + '.md', soort: 'md', tekst: n.md, formaat: f }); }
    catch (e) { logError('holdinglener-' + soort, new Error('omzetten faalde')); return { ok: false, status: 503, reden: 'omzet', fout: (f === 'docx' ? 'het Word-bestand' : 'de pdf') + ' lukte nu niet' }; }
    if (!r || r.status !== 200 || !r.j || !r.j.inhoud) return { ok: false, status: 503, reden: 'omzet ' + (r && r.status), fout: (f === 'docx' ? 'het Word-bestand' : 'de pdf') + ' lukte nu niet' };
    bufs.push([n.naam + '.' + f, Buffer.from(r.j.inhoud, 'base64')]);
  }
  const bid = crypto.randomBytes(8).toString('hex');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hl-' + soort + '-'));
  try {
    for (const [naam, buf] of bufs) fs.writeFileSync(path.join(dir, naam), buf, { mode: 0o600 });
    const m = appBewaar(bid, dir, { soort: 'beurt', kanaal: 'hoofd', app: true, label: soort === 'contract' ? 'Contract (HoldingLener)' : soort === 'rapport' ? 'Rapport (HoldingLener)' : 'Notitie (HoldingLener)', ok: true });
    if (!m || !m.bestanden || !m.bestanden.length) return { ok: false, status: 507, reden: 'bestanden vol', fout: 'Bestanden is vol; ruim eerst iets op' };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* tijdelijk */ } }
  return { ok: true, naam: bufs[0][0], namen: bufs.map((x) => x[0]) };
}
// ── wv4443 (OVIS HoldingLener fase 4, plan v2 § 6): nieuwe lening — adresboek, KvK, contract als pdf en Word, vervaldata naar Calendar ──
// Alles leest alleen (Contacten, het register van personen en organisaties, leveranciers in Facturen, de factuurgenerator, KvK via de gratis
// OSINT-route); het contract is een concept in Bestanden dat David zelf tekent en verstuurt (grondwet 1). De vervaldata gaan zonder bedragen
// als regel in het deadline-register (00_Systeem/Deadlines.md › ## Actueel), en zo naar OVIS Calendar; maandtermijnen niet (die bewaakt de bank-stip).
const HL_ENTITEIT = { holding: 'holding', tolgaarde: 'tolgaarde', praktijkhouders: 'praktijkhouders_bv', groenhouten: 'groenhouten' };
function holdinglenerEntiteit(id) {
  const prive = id === 'prive' || id === 'prive-cynthia';
  const key = prive ? 'holding' : HL_ENTITEIT[id];
  if (!key) return null;
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(VAULT, '.claude', 'skills', 'factuurgenerator', 'entiteiten', key + '.json'), 'utf8')); } catch (e) { return null; }
  const a = j && j.adres && typeof j.adres === 'object' ? j.adres : {};
  const adres = [a.straat, [a.postcode, a.plaats].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  // privé: het woonadres is het adres van de Holding (gemeten 30-11-2026: KvK-vestigingsadres = de woning van de woninglening); David controleert
  if (prive) return adres ? { adres: adres, plaats: a.plaats || '', bron: 'zelfde adres als de Holding (factuurgenerator); controleer' } : null;
  return { naam: j.naam || null, adres: adres, plaats: a.plaats || '', kvk: j.kvk || null, iban: j.iban || null, bron: 'factuurgenerator' };
}
async function holdinglenerSql(sql) {
  try { const r = await sbBeheerQuery(sql, { ua: 'socev-holdinglener/1', ms: 8000 }); if (!r || !r.ok) return null; const j = await r.json(); return Array.isArray(j) ? j : null; }
  catch (e) { return null; }
}
const hlAdres = (a) => (a && typeof a === 'object' ? { adres: String(a.volledig || [a.straat, [a.postcode, a.plaats].filter(Boolean).join(' ')].filter(Boolean).join(', ')).replace(/\s*\n\s*/g, ', ').slice(0, 160), plaats: String(a.plaats || '').slice(0, 60) } : null);
// Het adresboek: register van HoldingLener, Contacten, het register van personen en organisaties, leveranciers (Facturen) en een KvK-nummer
async function holdinglenerAdresboek(qIn) {
  const q = String(qIn || '').normalize('NFC').replace(/[^\p{L}\p{N} .&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);   // geen aanhalingstekens of $: veilig in SQL
  const uit = { ok: true, register: holdinglenerApp.adresLokaal(q), contacten: [], organisaties: [], leveranciers: [], kvk: null, bronnen: {} };
  if (q.length < 2) return uit;
  const like = "$hl$%" + q.toLowerCase().replace(/[%_]/g, '') + "%$hl$";
  const [c, k] = await Promise.all([
    holdinglenerSql("select weergavenaam as naam, organisatie, adressen from secondbrain.contacten where lower(coalesce(zoektekst, weergavenaam, '')) like " + like + " order by weergavenaam limit 8"),
    holdinglenerSql("select naam, soort, kvk from secondbrain.knoop where soort in ('persoon','organisatie') and coalesce(actief, true) and (lower(naam) like " + like + " or exists (select 1 from unnest(aliassen) x where lower(x) like " + like + ")) order by naam limit 8"),
  ]);
  uit.bronnen.contacten = c !== null; uit.bronnen.register = k !== null;
  uit.contacten = (c || []).map(function (r) { const a = hlAdres(Array.isArray(r.adressen) ? r.adressen[0] : null); return { bron: 'Contacten', naam: String(r.naam || '').slice(0, 120), organisatie: r.organisatie ? String(r.organisatie).slice(0, 120) : null, adres: a ? a.adres : null, plaats: a ? a.plaats : null, soort: 'persoon' }; }).filter(function (r) { return r.naam; });
  uit.organisaties = (k || []).map(function (r) { return { bron: 'register', naam: String(r.naam || '').slice(0, 120), soort: r.soort === 'organisatie' ? 'bedrijf' : 'persoon', kvk: /^\d{8}$/.test(String(r.kvk || '')) ? String(r.kvk) : null }; });
  try {
    const f = require('node:sqlite');
    if (fs.existsSync(HOLDINGLENER_BANK_ZAK) && !(SERVER_ECHT && typeof facturenMagOpenen === 'function' && !facturenMagOpenen())) {
      const db = new f.DatabaseSync(HOLDINGLENER_BANK_ZAK, { readOnly: true });
      try { db.exec('PRAGMA query_only = ON'); uit.leveranciers = db.prepare('SELECT naam, kvk FROM leverancier WHERE lower(naam) LIKE ? ORDER BY naam LIMIT 8').all('%' + q.toLowerCase() + '%').map(function (r) { return { bron: 'leveranciers', naam: String(r.naam).slice(0, 120), soort: 'bedrijf', kvk: /^\d{8}$/.test(String(r.kvk || '')) ? String(r.kvk) : null }; }); uit.bronnen.leveranciers = true; }
      finally { db.close(); }
    }
  } catch (e) { uit.bronnen.leveranciers = false; }
  return uit;
}
// Een KvK-nummer opzoeken langs de gratis route (OSINT: openbare pagina's, geen sleutel); alleen naam, rechtsvorm en vestigingsadres terug
async function holdinglenerKvk(kvkIn) {
  const kvk = String(kvkIn || '').replace(/[\s.]/g, '');
  if (!/^\d{8}$/.test(kvk)) return { ok: false, status: 400, fout: 'een KvK-nummer heeft 8 cijfers' };
  if (!fs.existsSync(S.OSINT_SCRIPT)) return { ok: false, status: 404, fout: 'de KvK-opzoeker zit niet in deze versie van de pod' };
  if (!rolPrimair()) return { ok: false, status: 409, fout: 'KvK opzoeken werkt alleen op de hoofdpod' };
  const r = await S.osintRun(['zoek'], { ingang: 'bedrijf', term: kvk, herkomst: 'kvk', wie: 'david', vers: false });
  if (!r || !r.ok) return { ok: false, status: 502, fout: 'de KvK-gegevens zijn nu niet op te halen; vul ze zelf in' };
  const kern = r.kern || {};
  const kaart = (r.kaarten || []).find(function (x) { return x && x.titel === 'Handelsregister'; });
  const veld = function (n) { const v = kaart && (kaart.velden || []).find(function (y) { return y && y[0] === n; }); return v && v[1] && v[1] !== '-' ? String(v[1]) : null; };
  const vest = veld('Vestigingsadres');   // "Straat 1, Plaats, 1234AB"
  let adres = null, plaats = null;
  if (vest) { const d = vest.split(',').map(function (s) { return s.trim(); }); if (d.length >= 3) { plaats = d[1]; adres = d[0] + ', ' + d[2].replace(/^(\d{4})\s?([A-Z]{2})$/, '$1 $2') + ' ' + d[1]; } else adres = vest; }
  if (!kern.naam && !adres) return { ok: false, status: 404, fout: 'niets gevonden bij dit KvK-nummer' };
  return { ok: true, kvk: kvk, naam: kern.naam || null, rechtsvorm: kern.rechtsvorm || veld('Rechtsvorm'), status: veld('Status'), adres: adres, plaats: plaats,
    bron: 'KvK-nummer via openbare pagina\'s (OpenCorporates, Liza), zonder sleutel' };
}
// Het contract als pdf én Word in Bestanden (zelfde weg als de notitie; één appBewaar-plek)
async function holdinglenerContract(id) {
  if (!holdinglenerApp || typeof holdinglenerApp.contractVan !== 'function') return { ok: false, status: 404, reden: 'geen module', fout: 'HoldingLener zit niet in deze versie van de pod' };
  let n;
  try { n = holdinglenerApp.contractVan(id); } catch (e) { return { ok: false, status: e && e.status || 503, reden: 'contract', fout: e && e.status ? e.message : 'het contract is nu niet te maken' }; }
  return holdinglenerBestanden(n, ['pdf', 'docx'], 'contract');
}
// wv4448: de kwijtingsverklaring bij een kwijtschelding (concept; beide partijen tekenen, David geeft hem zelf)
async function holdinglenerKwijting(id, taal) {
  if (!holdinglenerApp || typeof holdinglenerApp.kwijtingVan !== 'function') return { ok: false, status: 404, reden: 'geen module', fout: 'de kwijtingsverklaring zit niet in deze versie van de pod' };
  let n;
  try { n = holdinglenerApp.kwijtingVan(id, taal === 'en' ? 'en' : 'nl'); } catch (e) { return { ok: false, status: e && e.status || 503, reden: 'kwijting', fout: e && e.status ? e.message : 'de verklaring is nu niet te maken' }; }
  return holdinglenerBestanden(n, ['pdf', 'docx'], 'contract');
}
// De vervaldata van een getekende nieuwe lening in het deadline-register; een regel met hetzelfde kenmerk en dezelfde datum staat er hooguit één keer
function holdinglenerAgenda(id) {
  if (!holdinglenerApp || typeof holdinglenerApp.agendaRijen !== 'function') return { ok: false, status: 404, fout: 'HoldingLener zit niet in deze versie van de pod' };
  if (!rolPrimair()) return { ok: false, status: 409, fout: 'alleen de hoofdpod schrijft in het deadline-register' };
  let a;
  try { a = holdinglenerApp.agendaRijen(id); } catch (e) { return { ok: false, status: e && e.status || 503, fout: e && e.status ? e.message : 'de vervaldata zijn nu niet te lezen' }; }
  if (!a.rijen.length) { holdinglenerApp.agendaGezet(a.id, 0); return { ok: true, gezet: 0, al: 0 }; }
  const cel = function (t) { return String(t).replace(/\|/g, '/').replace(/[\r\n]+/g, ' '); };
  let gezet = 0, al = 0;
  try {
    const ok = VV().wijzig(dlRegister(), function (tekst) {
      const i = tekst.search(/^## Actueel\s*$/m);
      if (i < 0) return null;
      const rest = tekst.slice(i);
      const j = rest.slice(1).search(/^## /m);
      const eind = j < 0 ? tekst.length : i + 1 + j;
      const sectie = tekst.slice(i, eind);
      const nieuw = [];
      gezet = 0; al = 0;
      for (const r of a.rijen) {
        const merk = 'kenmerk ' + a.kenmerk + ')';
        const bestaat = sectie.split('\n').concat(tekst.slice(eind).split('\n')).some(function (l) { return l.indexOf('| ' + r.datum + ' |') === 0 && l.indexOf(merk) >= 0 && l.indexOf(cel(r.wat).slice(0, 40)) >= 0; });
        if (bestaat) { al++; continue; }
        nieuw.push('| ' + r.datum + ' | ' + cel(r.entiteit) + ' | ' + cel(r.wat) + ' | ' + cel(r.actie) + ' | ' + r.signaleer + ' | Apps › HoldingLener |');
        gezet++;
      }
      if (!nieuw.length) return null;
      const regels = sectie.replace(/\s+$/, '').split('\n');
      let laatste = -1;
      regels.forEach(function (l, k) { if (/^\|/.test(l)) laatste = k; });
      if (laatste < 0) return null;
      regels.splice(laatste + 1, 0, ...nieuw);
      return tekst.slice(0, i) + regels.join('\n') + '\n\n' + tekst.slice(eind).replace(/^\s+/, '');
    });
    // review Codex MOET 3: alleen geslaagd als er echt geschreven is, of als alles er al stond (dan schrijft wijzig niets)
    if (!ok && !(gezet === 0 && al > 0)) return { ok: false, status: 503, fout: 'het deadline-register is nu niet bij te werken' };
  } catch (e) { logError('holdinglener-agenda', new Error('register schrijven faalde')); return { ok: false, status: 503, fout: 'het deadline-register is nu niet bij te werken' }; }
  holdinglenerApp.agendaGezet(a.id, gezet + al);
  return { ok: true, gezet: gezet, al: al };
}
// wv4446 (fase 6, plan v2 § 5): rapporten voor de boekhouder. holdinglener.js (holdinglener-rapport.js) maakt de markdown met de rekenweg van
// het scherm; voor de aansluiting haalt de pod eerst de posten van de jaarrekening uit de financiële databank (D1 fin, alleen SELECT, alleen
// dat jaar en die bv). Met bestanden: pdf, Word en Excel via holdinglenerBestanden in Bestanden. Alleen lezen; er gaat niets naar buiten.
const HL_RAPPORT_FORMATEN = ['pdf', 'docx', 'xlsx'];
async function holdinglenerRapport(d, bestanden) {
  if (!holdinglenerApp || typeof holdinglenerApp.rapport !== 'function') return { ok: false, status: 404, reden: 'geen module', fout: 'de rapporten zitten niet in deze versie van de pod' };
  let inv;
  try { inv = holdinglenerApp.rapportInvoer(d); } catch (e) { return { ok: false, status: e && e.status || 400, reden: 'invoer', fout: e && e.status ? e.message : 'ongeldige invoer' }; }
  let jr = null, jrFout = null;
  if (inv.soort === 'aansluiting' && inv.fin) {
    try {
      const r = await S.finD1([{ sql: 'SELECT entiteit, boekjaar, jaar, sectie, pagina, post, bedrag FROM jaarrekening_post WHERE entiteit = ? AND boekjaar = ? AND jaar = ?', params: [inv.fin, inv.jaar, inv.jaar] }], 15000);
      jr = (r && r[0] && r[0].results) || [];
      if (!jr.length) { jr = null; jrFout = 'de jaarrekening ' + inv.jaar + ' staat niet in de financiële databank'; }
    } catch (e) { jr = null; jrFout = 'de financiële databank antwoordt nu niet'; logError('holdinglener-rapport', new Error('fin niet te lezen')); }
  }
  let r;
  try { r = holdinglenerApp.rapport(Object.assign({}, inv, { jr: jr, jr_fout: jrFout })); }
  catch (e) { if (e && e.status) return { ok: false, status: e.status, reden: 'rapport', fout: e.message }; logError('holdinglener-rapport', new Error('rapport faalde')); return { ok: false, status: 503, reden: 'rapport', fout: 'het rapport lukte nu niet' }; }
  const uit = { ok: true, titel: r.titel, naam: r.naam, samenvatting: r.samenvatting, md: r.md, jaarrekening: inv.soort === 'aansluiting' ? (jr ? true : jrFout || false) : null, namen: [] };
  if (!bestanden) return uit;
  let formaten = Array.isArray(d.formaten) ? HL_RAPPORT_FORMATEN.filter(function (f) { return d.formaten.indexOf(f) >= 0; }) : HL_RAPPORT_FORMATEN.slice();
  if (!/^\| --- /m.test(r.md)) formaten = formaten.filter(function (f) { return f !== 'xlsx'; });   // Excel alleen met een tabel
  if (!formaten.length) formaten = ['pdf'];
  const b = await holdinglenerBestanden({ naam: r.naam, md: r.md }, formaten, 'rapport');
  if (!b.ok) return b;
  uit.naam = b.naam; uit.namen = b.namen;
  return uit;
}
async function holdinglenerSmal(d, wie) {
  if (!holdinglenerApp) return { status: 404, j: { ok: false, fout: 'HoldingLener zit niet in deze versie van de pod' } };
  // wv4446 (fase 6): Socev vraagt een rapport; standaard als pdf, Word en Excel in Bestanden (bestanden: false = alleen de samenvatting)
  if (String(d.opdracht || '') === 'rapport') {
    if (!appTeller('holdinglener-rapport', 20, 3600000)) return { status: 429, j: { ok: false, fout: 'te vaak dit uur (hooguit 20 rapporten)' } };
    const b = {};
    ['soort', 'positie', 'jaar', 'lening'].forEach(function (k) { if (d[k] != null) b[k] = String(d[k]).slice(0, 80); });
    if (Array.isArray(d.formaten)) b.formaten = d.formaten.slice(0, 3).map(function (x) { return String(x).slice(0, 8); });
    const r = await holdinglenerRapport(b, d.bestanden !== false);
    if (!r.ok) return { status: r.status || 503, j: { ok: false, fout: r.fout } };
    return { status: 200, j: { ok: true, opdracht: 'rapport', titel: r.titel, bestanden: r.namen, waar: r.namen.length ? 'Bestanden in de app (https://app.socev.dev/?app=bestanden)' : null,
      samenvatting: r.samenvatting, jaarrekening: r.jaarrekening, md: d.md === true ? r.md : undefined, let_op: 'bedragen in eurocenten; een concept voor de boekhouder; niet zeker staat in het rapport zelf' } };
  }
  // wv4445 (fase 5): een normvoorstel (vast bedrag of marge) van de machinekamer; wordt pas geldig na Davids Ja in de app (POST /app/holdinglener/norm)
  if (String(d.opdracht || '') === 'norm-voorstel') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'een normvoorstel alleen vanuit de machinekamer (API_SECRET)' } };
    if (typeof holdinglenerApp.normVoorstel !== 'function') return { status: 404, j: { ok: false, fout: 'de rentewachter zit niet in deze versie van de pod' } };
    try { return { status: 200, j: holdinglenerApp.normVoorstel({ soort: d.soort, maand: d.maand, waarde: d.waarde, bron: d.bron, citaat: d.citaat, toelichting: d.toelichting, door: 'machinekamer' }) }; }
    catch (e) { if (e && e.status) return { status: e.status, j: { ok: false, fout: e.message } }; logError('holdinglener', new Error('normvoorstel faalde')); return { status: 503, j: { ok: false, fout: 'het voorstel lukte nu niet' } }; }
  }
  const b = {};
  ['opdracht', 'positie', 'lening', 'soort', 'bedrag', 'op'].forEach(function (k) { if (d[k] != null) b[k] = String(d[k]).slice(0, 80); });   // wv4448: wat-als (soort, bedrag, op)
  let u;
  try { u = holdinglenerApp.gesprek(b); }
  catch (e) { logError('holdinglener', new Error('gesprek faalde')); return { status: 503, j: { ok: false, fout: 'HoldingLener is nu niet te lezen; probeer het zo opnieuw' } }; }
  return { status: u.status, j: u.body };
}
// wv4441 (fase 2): na elke bankronde (07:00 en 18:00) één ronde: rood en open en nog niet gemeld → één Voor jou-kaart (bron holdinglener,
// vaste momenten van Voor jou; geen spoed); een gemelde kaart waarvan niets meer open is → dicht met bewijs. Niets rood = niets (stilte).
// Elke 15 min een tik; op de hoofdpod (SERVER_ECHT, rolPrimair) tussen 07:00 en 21:59 Amsterdam een ronde na 07:30 en na 18:30 (één per vak).
// De kaart is een upsert op een vaste sleutel; gemeld() pas na een geslaagde zet, dus een mislukte zet komt de volgende tik terug.
const holdinglenerTikStand = { laatst: null, vak: null, fout: null, kaarten: 0, dicht: 0, open: 0, rente: { vak: null, ecb: null, kaarten: 0, dicht: 0, box: 0, fout: null } };
let holdinglenerTikBezig = false;
// wv4445 (fase 5, rentewachter; ontwerp mk-scripts/wv4445/ontwerp.md, review Codex): ECB-rentecijfers (dataset MIR, Nederland, openbaar, zonder
// sleutel) eens per dag als holdinglener.js zegt dat het nodig is (eerste keer met historie vanaf 2015; daarna vanaf de 8e als de laatste geslaagde
// ophaal ≥ 20 dagen oud is; na een mislukte dag de volgende dag opnieuw). Alleen lezen, drie GET-verzoeken, 15 s elk, generieke User-Agent.
// Alles of niets: één mislukt verzoek = de hele poging mislukt (niets overschreven, teller per dag).
async function holdinglenerEcb(x) {
  const n = holdinglenerApp.ecbNodig();
  if (!n.nodig) return { ok: true, niets: true };
  const haal = x.haal || async function (url) {
    const r = await fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'socev-rentewachter/1' }, signal: AbortSignal.timeout(15000) });
    if (r.status !== 200) throw Object.assign(new Error('http'), { code: 'HTTP ' + r.status });
    return r.json();
  };
  const antwoorden = [];
  for (const u of n.urls) {
    try { antwoorden.push(await haal(u)); }
    catch (e) { const reden = String(e && (e.code || e.name) || 'netwerk').slice(0, 30); holdinglenerTikStand.rente.ecb = { op: new Date().toISOString(), ok: false, reden: reden }; return holdinglenerApp.ecbMislukt(reden); }
  }
  const r = holdinglenerApp.ecbBij(antwoorden);
  holdinglenerTikStand.rente.ecb = { op: new Date().toISOString(), ok: !!r.ok, nieuw: r.nieuw || 0, herzien: r.herzien || 0, reden: r.ok ? null : r.reden };
  return r;
}
// De rente-ronde op het vaste moment (zelfde vak als de bankronde): seinen → één Voor jou-kaart (bron holdinglener, geen spoed), registreren pas na
// een geslaagde zet; een kaart waarvan niets meer speelt → dicht met bewijs. Techniek (ECB 3 dagen stuk, gestopte reeks) → één box-rij, geen kaart.
async function holdinglenerRente(x, vak) {
  const st = holdinglenerTikStand.rente;
  if (typeof holdinglenerApp.renteRonde !== 'function' || st.vak === vak) return { ok: true, niets: true };
  const r = holdinglenerApp.renteRonde();
  let open = [];
  if (r.kaart || (r.sluit && r.sluit.length)) {
    const j = await (x.lijst || function () { return appSbRpc('mk_voor_jou_lijst', { p_alles: false }); })();
    open = ((j && j.punten) || []).filter(function (k) { return k && /^holdinglener-rente-/.test(String(k.sleutel || '')); });
  }
  if (r.kaart) {
    await (x.zet || function (k) { return appSbRpc('mk_voor_jou_zet', { p: k }); })(r.kaart);
    holdinglenerApp.renteGemeld(r.kaart.sleutel, r.nieuw);
    st.kaarten++;
    if (typeof appStaat !== 'undefined') appStaat.vjCache = null;
  }
  for (const s of r.sluit || []) {
    const k = open.find(function (y) { return String(y.sleutel) === s.sleutel; });
    if (k && (k.status === 'open' || k.status === 'later')) await (x.status || function (y) { return appSbRpc('mk_voor_jou_status', { p_sleutel: y.sleutel, p_van: y.van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: y.bewijs }); })({ sleutel: s.sleutel, van: k.status, bewijs: s.bewijs });
    holdinglenerApp.renteGesloten(s.sleutel);
    st.dicht++;
  }
  if (r.box) {
    const klok = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [log] ' + klok + ' — HoldingLener rentewachter: ECB-cijfers niet zeker #holdinglener-rente\n- status: open\n- van: pod server.js holdinglenerRente (wv4445)\n' +
      '- wat ik zag: ' + r.box.problemen.join('; ').replace(/\n/g, ' ').slice(0, 400) + '\n' +
      '- gevolg: de app toont de band met "niet zeker" en de laatste maand die er wel is; er is niets overschreven\n' +
      '- voorstel: ophalen met de hand proberen (curl data-api.ecb.europa.eu/service/data/MIR/…); stopt de ECB een reeks, dan de opvolger zoeken en ECB_REEKS/ECB_SLEUTELS in holdinglener.js bijwerken\n';
    if ((x.box || ovisBoxRij)(rij) === true) { holdinglenerApp.boxGemeld(r.box.sleutel); st.box++; }
  } else if (r.box_wis) holdinglenerApp.boxGemeld(null);
  st.vak = vak; st.fout = null;
  return { ok: true, kaart: r.kaart ? r.kaart.sleutel : null, dicht: (r.sluit || []).length, seinen: r.seinen, box: !!r.box };
}
async function holdinglenerTik(o) {
  const x = o || {};
  if (!holdinglenerApp || typeof holdinglenerApp.ronde !== 'function' || holdinglenerTikBezig) return { ok: false };
  if (!x.nu && (!SERVER_ECHT || !rolPrimair())) return { ok: false, reden: 'niet primair' };
  const nuD = new Date(x.nu || Date.now());
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(nuD).split(':').map(Number);
  const min = t[0] * 60 + t[1];
  const dag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(nuD);
  const vak = min >= 18 * 60 + 30 && min < 22 * 60 ? dag + '-avond' : min >= 7 * 60 + 30 && min < 22 * 60 ? dag + '-ochtend' : null;
  // wv4445: de ECB eens per dag (07:00–21:59), los van de bankronde; een fout hier raakt de bankronde niet
  if (min >= 7 * 60 && min < 22 * 60 && typeof holdinglenerApp.ecbNodig === 'function') {
    holdinglenerTikBezig = true;
    try { await holdinglenerEcb(x); }
    catch (e) { holdinglenerTikStand.rente.fout = { op: new Date().toISOString(), reden: 'ecb' }; logError('holdinglener-rente', new Error('ecb ophalen faalde')); }
    finally { holdinglenerTikBezig = false; }
  }
  if (!vak) return { ok: true, niets: true };
  if (holdinglenerTikStand.vak === vak) {   // bankronde van dit vak al gedaan; wv4445: een mislukte rente-ronde komt de volgende tik terug
    if (holdinglenerTikStand.rente.vak === vak || typeof holdinglenerApp.renteRonde !== 'function') return { ok: true, niets: true };
    holdinglenerTikBezig = true;
    try { return { ok: true, rente: await holdinglenerRente(x, vak) }; }
    catch (e) { holdinglenerTikStand.rente.fout = { op: new Date().toISOString(), reden: String(e && (e.code || e.status) || 'fout').replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 40) }; logError('holdinglener-rente', new Error('rente-ronde of kaart faalde')); return { ok: false }; }
    finally { holdinglenerTikBezig = false; }
  }
  holdinglenerTikBezig = true;
  try {
    const r = holdinglenerApp.ronde();
    holdinglenerTikStand.open = r.open || 0;
    let open = [];
    if (r.kaart || (r.sluit && r.sluit.length)) {
      const j = await (x.lijst || function () { return appSbRpc('mk_voor_jou_lijst', { p_alles: false }); })();
      open = ((j && j.punten) || []).filter(function (k) { return k && /^holdinglener-rood-/.test(String(k.sleutel || '')); });
    }
    if (r.kaart) {
      await (x.zet || function (k) { return appSbRpc('mk_voor_jou_zet', { p: k }); })(r.kaart);
      holdinglenerApp.gemeld(r.kaart.sleutel, r.nieuw);
      holdinglenerTikStand.kaarten++;
      if (typeof appStaat !== 'undefined') appStaat.vjCache = null;
    }
    for (const s of r.sluit || []) {
      const k = open.find(function (y) { return String(y.sleutel) === s.sleutel; });
      if (k && (k.status === 'open' || k.status === 'later')) await (x.status || function (y) { return appSbRpc('mk_voor_jou_status', { p_sleutel: y.sleutel, p_van: y.van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: y.bewijs }); })({ sleutel: s.sleutel, van: k.status, bewijs: s.bewijs });
      holdinglenerApp.gesloten(s.sleutel);   // ook als David hem zelf al sloot: dan hoeft hij niet meer
      holdinglenerTikStand.dicht++;
    }
    holdinglenerTikStand.vak = vak; holdinglenerTikStand.laatst = new Date().toISOString(); holdinglenerTikStand.fout = null;
    // wv4445: daarna de rente-ronde (eigen fout, eigen vak: mislukt hij, dan de volgende tik opnieuw zonder de bankronde te herhalen)
    let rente = null;
    try { rente = await holdinglenerRente(x, vak); }
    catch (e) { holdinglenerTikStand.rente.fout = { op: new Date().toISOString(), reden: String(e && (e.code || e.status) || 'fout').replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 40) }; logError('holdinglener-rente', new Error('rente-ronde of kaart faalde')); }
    return { ok: true, kaart: r.kaart ? r.kaart.sleutel : null, dicht: (r.sluit || []).length, open: r.open, rente };
  } catch (e) {
    holdinglenerTikStand.fout = { op: new Date().toISOString(), reden: String(e && (e.code || e.status) || 'fout').replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 40) };
    logError('holdinglener-tik', new Error('ronde of kaart faalde'));   // nooit inhoud
    return { ok: false };
  } finally { holdinglenerTikBezig = false; }
}
if (holdinglenerApp && SERVER_ECHT) { setTimeout(function () { holdinglenerTik().catch(function () {}); }, 150000).unref(); setInterval(function () { holdinglenerTik().catch(function () {}); }, 15 * 60000).unref(); }
// ── einde OVIS HoldingLener ── (wv4393: blok stond binnen het Vastgoed-knipsel; verplaatst, code ongewijzigd)
  return { appHoldinglener, holdinglenerApp, holdinglenerSmal, holdinglenerTikStand };
};
