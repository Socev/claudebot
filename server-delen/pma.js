'use strict';
// server-delen/pma.js — uit server.js geknipt (regels 33246–33426 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, appSbRpc, appStuur, appTeller, appWeiger, fs, logError, loketMeld, ovisAms, path, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): finD1, nmbrsData, nmbrsKind
// ── OVIS PMA (wv3037, 14-11-2026; plan vault "01_Ontwikkeling/OVIS PMA - plan (Fable 5.2, 14-11-2026)" fase 1) ──
// Declaratie-inzicht uit Davids eigen Promedico-exports (ZIP, gegevensset PMA). Logica in pma.js (alleen fs, path, crypto, zlib, node:sqlite;
// geen netwerk). Opslag /opt/data/pma (700): pma.sqlite (600), bron/<sha256>.zip (600), sleutel (HMAC voor het patiëntpseudoniem, 600).
// Routes achter de app-sessie (zelfde poort als Beleggen: sessie + handtekening, invoerslot op een vaste plek):
//   GET  /app/pma                                    overzicht (alleen aantallen; patiënten onder de vijf als "< 5")
//   POST /app/pma/controleer {naam, zip(base64)}     ZIP in wacht/, tellen zonder schrijven (≤ 12 MB body)
//   POST /app/pma/inlees {sha}                       opnieuw tellen, schrijven, nacontrole, ZIP naar bron/
//   POST /app/pma/intrek {id}                        export intrekken; de praktijk opnieuw opbouwen uit bron/
//   POST /app/pma/code {code, groep, subgroep?}      een code indelen
// wv3047 (fase 2: medewerkers, rollen en uren; alleen op Davids scherm, nooit namen met cijfers in log of audit):
//   GET  /app/pma/personeel                          namen → voorstel/koppeling, personen, rollen, handroosters, werkdagen per persoon
//   POST /app/pma/koppel {praktijk, naam, persoon | nieuw, rollen?, los?}   naam bevestigen (David), eventueel met rollen
//   POST /app/pma/rol {persoon, praktijk, rol, van, tot? | id, weg}        rol in de tijd
//   POST /app/pma/rooster {persoon, praktijk, ingang, uren[7] | weg}        handrooster (voor wie niet in Nmbrs staat)
//   POST /app/pma/persoon {id, naam?, dienst?, dossier?, nmbrs?, groep?}   medewerker bijwerken
// Het personeel komt als gegeven uit Nmbrs (nmbrs-data.js 'pma': namen, functies, dienstverband, roosters; geen bedragen) en uit de namen van
// de dossierbestanden in de vault (alleen de bestandsnaam, niet de inhoud); hooguit eens per 10 minuten ververst, mislukt = zonder.
// De controle tegen fin-datahub (patiënten per jaar, kwartaalgemiddelde) leest server.js hier met één SELECT op D1 `fin` (hooguit eens per
// 6 uur; mislukt = geen controle) en geeft hem als getallen aan pma.js. Er gaat niets van PMA naar buiten. Audit/log: alleen route + reden.
const PMA_DIR = serverPad('pma', process.env.PMA_DIR, '/opt/data/pma', serverProefDeel('pma'));
const pmaFin = { waarden: null, op: 0, bezig: null };
const pmaPersoneel = { waarden: null, op: 0, bezig: null };   // wv3047
const pmaRooster = { waarden: null, op: 0, bezig: null };   // wv4218: DocPlan-rooster per persoon per dag (waarnemers uit de verzamelnaam)
const pmaApp = (function () {
  const p = path.join(__dirname, 'pma.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ map: PMA_DIR, finPatienten: function () { return pmaFin.waarden; }, personeel: function () { return pmaPersoneel.waarden; }, rooster: function () { return pmaRooster.waarden; } }); }
  catch (e) { logError('pma', new Error('laden faalde')); return null; }
})();
function pmaFinVers() {
  if (!SERVER_ECHT || !process.env.CLOUDFLARE_API_TOKEN) return Promise.resolve();
  if (pmaFin.bezig) return pmaFin.bezig;
  if (Date.now() - pmaFin.op < 6 * 3600000) return Promise.resolve();
  pmaFin.bezig = S.finD1([{ sql: "SELECT entiteit, substr(peildatum, 1, 4) AS jaar, aantal FROM patienten WHERE soort = 'declaratie_kwartaalgemiddelde' AND leeftijdsgroep IS NULL AND entiteit IN ('TG', 'GH')", params: [] }], 10000)
    .then(function (r) {
      const w = {};
      (r[0].results || []).forEach(function (x) { if (/^\d{4}$/.test(String(x.jaar)) && Number(x.aantal) > 0) { (w[x.entiteit] = w[x.entiteit] || {})[x.jaar] = Number(x.aantal); } });
      pmaFin.waarden = w; pmaFin.op = Date.now();
    })
    .catch(function () { pmaFin.op = Date.now() - 5 * 3600000; logError('pma', new Error('fin-datahub niet te lezen')); })   // over een uur opnieuw
    .then(function () { pmaFin.bezig = null; });
  return pmaFin.bezig;
}
// wv3047: dossiernamen (bestandsnamen "Voornaam Achternaam - rol.md") en het personeel uit Nmbrs
function pmaDossiers() {
  const uit = [];
  ['Tolgaarde', 'Groenhouten', 'POT_POH_GGZ'].forEach(function (m) {
    const rel = '10_Zakelijk/' + m + '/Medewerkers';
    let namen = [];
    try { namen = fs.readdirSync(path.join(VAULT, rel)).filter(function (f) { return /\.md$/.test(f) && !/^[.]/.test(f); }).slice(0, 300); } catch (e) { return; }
    namen.forEach(function (f) {
      const b = f.slice(0, -3), i = b.indexOf(' - ');
      uit.push({ pad: rel + '/' + f, naam: (i > 0 ? b.slice(0, i) : b).trim().slice(0, 120), rol: i > 0 ? b.slice(i + 3).trim().slice(0, 120) : '' });
    });
  });
  return uit;
}
function pmaPersoneelVers(nu) {
  if (pmaPersoneel.bezig) return pmaPersoneel.bezig;
  if (!nu && Date.now() - pmaPersoneel.op < 10 * 60000) return Promise.resolve();
  pmaPersoneel.bezig = (typeof S.nmbrsKind === 'function' && S.nmbrsData ? S.nmbrsKind('pma', {}) : Promise.resolve(null))
    .then(function (r) { const j = r && r.j && r.j.ok ? r.j : null; return { peil: j ? j.peil : null, medewerkers: j && Array.isArray(j.medewerkers) ? j.medewerkers : [] }; },
      function () { logError('pma', new Error('nmbrs niet te lezen')); return { peil: null, medewerkers: [] }; })
    .then(function (n) { n.dossiers = pmaDossiers(); pmaPersoneel.waarden = n; pmaPersoneel.op = Date.now(); })
    .catch(function () { pmaPersoneel.op = Date.now(); logError('pma', new Error('personeel niet te lezen')); })
    .then(function () { pmaPersoneel.bezig = null; });
  return pmaPersoneel.bezig;
}
// wv4218 (besluitenpagina nr 930 = L30): het DocPlan-rooster voor PMA › Artsen. Alleen lezen, twee bestaande databankfuncties:
// sb_dienst_dagen (per praktijk per persoon per dag, vanaf 1-1 van twee jaar terug) en sb_dienst_alias_lijst (personen met hun rol per praktijk).
// Review Codex MOET 1 (rollen per jaar) gemeten 27-11-2026: personen in sb_dienst_alias_lijst hangen niet van p_jaar af (alle personen met een rol
// of alias), en entity_role heeft bij TG/GH geen geldigheidsdata (0 van 86) en niemand met naast waarnemer een andere rol; komen er data, filter dan hier.
// Hooguit eens per 10 minuten; mislukt = de vorige stand (of null: dan blijft alles bij de verzamelnaam). Geen inhoud in de log.
function pmaRoosterVers() {
  if (pmaRooster.bezig) return pmaRooster.bezig;
  if (Date.now() - pmaRooster.op < 10 * 60000) return Promise.resolve();
  const jaar = new Date().getFullYear();
  pmaRooster.bezig = Promise.all([appSbRpc('sb_dienst_dagen', { p_van: (jaar - 2) + '-01-01' }, 20000), appSbRpc('sb_dienst_alias_lijst', { p_jaar: jaar }, 20000)])
    .then(function (r) {
      const dagen = Array.isArray(r[0]) ? r[0] : null, personen = r[1] && Array.isArray(r[1].personen) ? r[1].personen : null;
      if (!dagen || !personen) throw new Error('vorm');
      pmaRooster.waarden = { dagen: dagen, personen: personen }; pmaRooster.op = Date.now();
    })
    .catch(function () { pmaRooster.op = Date.now() - 5 * 60000; logError('pma', new Error('docplan-rooster niet te lezen')); })   // over vijf minuten opnieuw
    .then(function () { pmaRooster.bezig = null; });
  return pmaRooster.bezig;
}
async function appPma(req, res, a, route, d) {
  if (!pmaApp) return appWeiger(res, 404, 'PMA zit niet in deze versie van de pod', 'pma ontbreekt');
  if (!appTeller('pma', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens pma');
  const post = route.indexOf('POST ') === 0;
  if (post && !appTeller('pma-schrijf', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens pma-schrijf');
  if (route === 'GET /app/pma' || route === 'POST /app/pma/controleer') await pmaFinVers();
  if (route === 'GET /app/pma/personeel' || route === 'POST /app/pma/koppel' || route === 'POST /app/pma/persoon') await pmaPersoneelVers(false);   // wv3047
  if (route === 'GET /app/pma/personeel') await pmaRoosterVers();   // wv4218
  let u;
  try { u = pmaApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('pma', new Error('route faalde')); return appWeiger(res, 503, 'PMA is nu niet te lezen; probeer het zo opnieuw', 'pma fout'); }   // geen inhoud in de log
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'pma').slice(0, 80);
  if (route === 'POST /app/pma/inlees' && u.status === 200 && u.body && u.body.brief) pmaBriefMeld(u.body.brief).catch(function () { logError('pma-brief', new Error('loket mislukt')); });   // wv4220
  return appStuur(res, u.status, u.body);
}
// wv4220 (besluitenpagina nr 932 = L32, David Ja 25-11-2026): de brief na een inlezing (pma.js brief: vijf regels op praktijkniveau, zonder
// taalmodel) als één regel in het redactie-loket: eerstvolgende ochtend- of avondbericht op de telefoon en Nieuw in je Apps, met een link die
// PMA › Overzicht op die praktijk en dat kwartaal opent. Eén regel per praktijk (onderwerp brief-<tg|gh>): een nieuwe inlezing werkt hem bij.
// Bewust geen Voor jou-kaart (Voor jou = wat op David wacht; kort houden, David 22-11). Ontwerp + Codex-ontwerpreview: mk-scripts/wv4220/ontwerp.md.
function pmaBriefTekst(b) {
  return 'Na het inlezen van ' + b.naam + (b.data_tot ? ' (cijfers t/m ' + pmaDatumNl(b.data_tot) + ')' : '') + ': ' + b.regels.map(function (r) { return r.tekst; }).join(' ');
}
async function pmaBriefMeld(b, opt) {
  const o = opt || {};
  if (!b || !/^[A-Z]{2}$/.test(String(b.praktijk)) || !Array.isArray(b.regels) || !b.regels.length) return null;
  return (o.meld || loketMeld)({ app: 'pma', onderwerp: 'brief-' + b.praktijk.toLowerCase(), laan: 'editie', editie: 'eerstvolgende', datum: (o.ams || ovisAms()).datum,
    tekst: pmaBriefTekst(b), link: 'https://app.socev.dev' + b.link, doel: { scherm: 'pma' } });
}
// wv4354 (besluitenpagina nr 932 = L32 stap 2, David Ja 25-11-2026 22:15): Socev beantwoordt PMA-vragen in de chat (skill pma-lezen).
// Zelfde overzicht als GET /app/pma en dezelfde telling als PMA › Overzicht (pma.js chatVraag, puur). Alleen lezen; praktijk en rolgroep.
// Per medewerker alleen als Davids schakelaar aan staat: PMA_DIR/chat.json {"per_medewerker": true} (map 700 van claude: Socev kan hem niet
// zetten; de machinekamer zet hem na Davids Ja op de Voor jou-kaart). Elke vraag leest het bestand opnieuw; onleesbaar = uit. Opent met de
// agent-sleutel of API_SECRET (geen nieuwe sleutel); alleen de bekende velden gaan door. Log zonder inhoud. Ontwerp: mk-scripts/wv4354/ontwerp.md.
//   POST /smal/pma {secret, praktijk?, periode?, wat?, vorig_jaar?, per?, wie?}
function pmaChatSchakelaar() {
  try { const j = JSON.parse(fs.readFileSync(path.join(PMA_DIR, 'chat.json'), 'utf8')); return !!(j && j.per_medewerker === true); } catch (e) { return false; }
}
function pmaSmal(d) {
  if (!pmaApp) return { status: 404, j: { ok: false, fout: 'PMA zit niet in deze versie van de pod' } };
  let P;
  try { P = require(path.join(__dirname, 'pma.js')); } catch (e) { P = null; }
  if (!P || typeof P.chatVraag !== 'function') return { status: 404, j: { ok: false, fout: 'PMA-vragen zitten niet in deze versie van de pod' } };
  const b = {};
  ['praktijk', 'periode', 'wat', 'vorig_jaar', 'per', 'wie'].forEach(function (k) { if (d[k] != null) b[k] = Array.isArray(d[k]) ? d[k].slice(0, 12).map(function (x) { return String(x).slice(0, 60); }) : String(d[k]).slice(0, 200); });
  let u;
  try {
    const ov = pmaApp.app({ pad: '/app/pma', methode: 'GET' });
    if (ov.status !== 200) return { status: 503, j: { ok: false, fout: 'PMA is nu niet te lezen; probeer het zo opnieuw' } };
    u = P.chatVraag(ov.body, b, { perMedewerker: pmaChatSchakelaar() });
  } catch (e) { logError('pma', new Error('chatvraag faalde')); return { status: 503, j: { ok: false, fout: 'PMA is nu niet te lezen; probeer het zo opnieuw' } }; }   // geen inhoud in de log
  const j = u.body || {};
  const vol = function (l) { return l && l.charAt(0) === '/' ? 'https://app.socev.dev' + l : l; };
  (j.praktijken || []).forEach(function (x) { x.link = vol(x.link); if (x.link_medewerkers) x.link_medewerkers = vol(x.link_medewerkers); });
  (j.links || []).forEach(function (x) { x.link = vol(x.link); });
  return { status: u.status, j: j };
}
function pmaInfo() {
  if (!pmaApp) return { aan: false };
  try { const i = pmaApp.info(); i.fin_controle = pmaFin.waarden ? 'ja' : 'nog niet gelezen'; return i; } catch (e) { return { aan: true, fout: true }; }
}
// wv4212 (besluitenpagina nr 926 = L26): een PMA-export die David in het gesprek aan Socev geeft. De pod controleert elke *.zip (≤ 8 MB)
// meteen met dezelfde Controle als PMA › Inlezen (pma.js chatControleer; de ZIP wacht een dag in pma/wacht) en geeft Socev één systeemregel met
// een kant-en-klaar blok: praktijk, periode, aantallen en een link naar PMA › Inlezen, waar het klaargezette blok met de knop Inlezen staat.
// Inlezen gebeurt alleen na Davids tik daar (bestaande route /app/pma/inlees, achter zijn slot). Geen PMA-ZIP = geen regel; een fout in de
// controle zelf = ook geen regel (de beurt gaat gewoon door). De ZIP blijft ook in Socevs invoermap, zoals elke bijlage (niet filteren, wv3762).
// Synchroon zoals de controleer-route (een jaar Tolgaarde ± 1–2 s).
const PMA_CHAT_LINK = '/pma#inlezen';
function pmaDatumNl(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : '?'; }
function pmaChatIn(upload) {
  if (!pmaApp || typeof pmaApp.chatControleer !== 'function' || !upload || !Array.isArray(upload.lijst)) return '';
  const regels = [];
  upload.lijst.forEach(function (x) {
    if (!/\.zip$/i.test(String(x.doel || '')) || !(x.grootte > 0) || x.grootte > 8 * 1024 * 1024) return;
    let u;
    try { u = pmaApp.chatControleer(fs.readFileSync(path.join(upload.dir, String(x.n))), x.doel); }
    catch (e) { logError('pma-chat', new Error('controle faalde')); return; }   // geen inhoud in de log
    if (!u || u.soort === 'geen') return;
    if (u.soort === 'fout') { regels.push('- ' + x.doel + ': dit lijkt een PMA-export uit Promedico, maar de controle weigerde hem: ' + String(u.fout || '').slice(0, 300) + '. Exporteer opnieuw (gegevensset PMA, per praktijk, per kalenderjaar) en stuur de nieuwe ZIP.'); return; }
    if (u.al) { regels.push('- ' + x.doel + ': deze PMA-export is al ingelezen op ' + pmaDatumNl(u.op) + '; er verandert niets.'); return; }
    const d = u.dagen || {}, dl = [];
    if (d.nieuw) dl.push(d.nieuw + ' nieuwe dagen'); if (d.wijzigt) dl.push(d.wijzigt + ' dagen wijzigen'); if (d.gelijk) dl.push(d.gelijk + ' dagen stonden er al en zijn gelijk'); if (d.ouder) dl.push(d.ouder + ' dagen staan al in een nieuwere export');
    regels.push('- ' + x.doel + ': PMA-export ' + (u.praktijk || '?') + ', periode ' + pmaDatumNl(u.begin) + ' t/m ' + pmaDatumNl(u.eind) + ' (export van ' + pmaDatumNl(u.exportdatum) + '): ' +
      Number(u.verrichtingen || 0).toLocaleString('nl-NL') + ' verrichtingen' + (dl.length ? '; ' + dl.join(', ') : '') + '.' +
      (u.eerder_ingetrokken ? ' Deze export was eerder ingetrokken; Inlezen zet hem terug.' : '') +
      (u.nog_in_te_delen ? ' ' + u.nog_in_te_delen + ' nieuwe code(s) moeten daarna nog ingedeeld worden.' : '') +
      (u.buiten_periode && u.buiten_periode.n ? ' ' + u.buiten_periode.n + (u.buiten_periode.n === 1 ? ' regel valt' : ' regels vallen') + ' met de boekingsdatum buiten de gekozen periode (' +
        (u.buiten_periode.dagen || []).slice(0, 3).map(function (b) { return pmaDatumNl(b.dag) + ', ' + b.soort; }).join('; ') + ((u.buiten_periode.dagen || []).length > 3 ? '; …' : '') + ') en ' + (u.buiten_periode.n === 1 ? 'wordt' : 'worden') + ' niet ingelezen; de rest gaat gewoon mee.' : '') +   // wv4515
      ' Nog niets ingelezen: [Inlezen in PMA](' + PMA_CHAT_LINK + ') (tik daar op Inlezen, binnen een dag).');
  });
  if (!regels.length) return '';
  return '\n\n[Systeem (pod, wv4212): de pod herkende een PMA-export uit Promedico en controleerde hem al; de standaardopdracht voor bijlagen (omzetten naar markdown) geldt niet voor deze ZIP. ' +
    'Je hoeft hem niet zelf te openen of in te lezen: inlezen doet David met één tik in PMA. Neem in je antwoord dit blok over, met de link precies zo:\n' + regels.join('\n') + '\n]';
}
// ── einde OVIS PMA ──
  return { PMA_DIR, appPma, pmaApp, pmaChatIn, pmaInfo, pmaSmal };
};
