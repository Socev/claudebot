'use strict';
// server-delen/shopper.js — uit server.js geknipt (regels 34367–34654 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_DIR, KLOKKEN_DIR, PORT, SECRET, VAULT, VV, appStaat, appStuur, appTeller, appWeiger, autoGrondwet, facturenMagOpenen, fs, http, logError, openaiHulp, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, bankKind, pakjes
// ── OVIS Shopper (wv2264, 2-11-2026; idee 23 S3, ontwerp vault "01_Ontwikkeling/OVIS Shopper - wat er al bestaat en ontwerp (2-11-2026).md"
// § 3.3–3.4) ──
// Apps › Shopper in de Socev-app: de zoektochten van de skill ovis-shopper. Geen eigen opslag: shopper.js leest bij elke vraag de pagina's
// (type: shopper-zoektocht) direct in de vaste Shopper-mappen per entiteit, via vault-veilig. Routes achter de app-sessie:
//   GET  /app/shopper                 alle zoektochten (open bovenaan, per entiteit): wens, entiteit, status, gezocht, advies-totaal, aantal opties
//   GET  /app/shopper/<id>            één zoektocht: opties (koop-link alleen als https, anders url null), advies, eisen, aannames, niet te lezen
//   POST /app/shopper/<id>/status     {status: "vervallen"} = Niet meer nodig; {status: "open"} = Toch niet gekocht (alleen van gekocht, wv2275)
//   POST /app/shopper/<id>/gekocht    {optie | winkel, bedrag_eur?, datum?, opmerking?} = Davids tik op Gekocht (wv2275, bouwplan "OVIS Shopper -
//                                     knop Gekocht (ontwerp 2-11-2026)"). Review 2-11 MOET 5 blijft: zijn tik in de eigen ingelogde app ís zijn
//                                     woord; geen automatisme zet gekocht, het bedrag komt nooit uit de optie, de winkel bij een optie van de pagina.
//                                     Beide schrijfroutes delen de teller shopper_status (30/uur); audit alleen soort + id + status.
//   POST /app/shopper/<id>/nalezen    wv2454: de opties van een open zoektocht opnieuw lezen (winkel-lezen.py, alleen GET op de links van de
//                                     pagina); uitkomst in klokken/shopper-nalezen.json, niet op de pagina; 20/uur, eens per 10 min opnieuw
//   GET  /app/shopper/<id>/taak       wv2454: stand van de Todoist-taak (open, afgevinkt, weg), alleen lezen; 120/uur
//   POST /app/shopper/<id>/eisen      wv2561: {wens, eisen: [..]} van een open zoektocht (alleen die regels + aangepast; deelt shopper_status 30/uur)
//   POST /app/shopper/<id>/opnieuw    wv2561: start een achtergrondagent "socev: Shopper opnieuw" (skill ovis-shopper) op dezelfde pagina; 6/uur,
//                                     één ronde tegelijk per zoektocht; stand in klokken/shopper-opnieuw.json (job + tijd, geen wens)
//   POST /app/shopper/<id>/antwoord   wv4171 (2C96 h): {antwoord} op wacht_op_jou: eis erbij, wacht_op_jou weg, dan Opnieuw zoeken (6/uur)
//   POST /app/shopper/<id>/bestelling wv4183 (2C70): {pakje, antwoord: ja|nee} op "was dit hem?" (bestelling uit Pakjes bij een optie-winkel)
//   GET  /app/shopper/aankopen        wv4329 (2C70 stap 2): "Ook gekocht, buiten Shopper" — berekend uit Pakjes, Facturen en de privébank (alleen lezen)
//   POST /app/shopper/winkels/aan     wv4280 (2C96 e): {domein, aan} = schakelaar in Winkels; alleen het veld aan van die winkelregel (statusteller)
//   POST /app/shopper/winkels/erbij   wv4280 (2C96 e): {domein, naam, categorie[]} = Zet in mijn winkels; één regel erbij (statusteller)
//   (POST …/gekocht kent sinds wv4280 ook link bij ergens anders gekocht: dan ook de sectie "## Waarom niet gevonden" op de zoektocht)
//   POST /app/shopper/<id>/bedrag     wv4171 (2C96 g): {factuur} bij gekocht zonder bedrag: het bedrag van die passende factuur uit Facturen
//   POST /app/shopper/vergelijk       wv2934: {wens, aantal?, eisen[]?, refurbished?} = Snel vergelijken (pod-zoekhulp + winkel-lezen.py, ± 20 s,
//                                     plafond 20/dag in de module en 10/uur); GET …/vergelijk/<id> = de stand (opties zodra gelezen, 24 u bewaard);
//                                     POST …/vergelijk/<id>/bewaar {entiteit} = zoektochtpagina (bron: snel, status open, geen advies). Nieuw kreeg
//                                     het veld vergelijk (id): de grondige agent krijgt de kandidaten van de pod mee (Fable b13).
//   POST /app/shopper/aanwijs         wv2946 stap A: één tik op "Zoek met Shopper" bij een actie; alleen een teller per maand in klokken/
//                                     shopper-aanwijzen.json (geen tekst), /health.shopper.aanwijzen_maand; 60/uur. GET …/<id> geeft sinds wv2946 ook
//                                     prijshistorie (één zin van Kieskeurig bij het advies, of {stand:'leest'}; zie shopper.js)
//   POST /app/shopper/nieuw           wv2850: {wens, aantal?, entiteit?, eisen[]} = Nieuwe zoektocht in de app zelf (geen zin meer in het gesprek):
//                                     privacypoort (patiëntpoort, fail-closed; ook op eisen en opnieuw) → agent "socev: Shopper nieuw" met een
//                                     start_id die op de nieuwe pagina komt; 6/uur en 12/dag; stand in klokken/shopper-nieuw.json (2 dagen).
//                                     GET /app/shopper geeft daarbij lopend[] en per zoektocht de uitkomst van de advies-controle; GET …/<id>
//                                     geeft advies_controle (totalen nagerekend, per optie voldoet/eis/afwijking, niets goedkopers stil weg).
// wv2276 S5: bij een gekochte zoektocht geeft GET /app/shopper/<id> ook facturen (hooguit 3 passende facturen uit de Facturen-app: id,
// leverancier, datum, bedrag, zekerheid; berekend, niets geschreven) en de lijst factuur_gevonden (aantal). De app-sessie is in Facturen de
// eigenaar (rolVoor ingang app), dus Shopper toont niets dat de Facturen-app David niet ook toont.
// id = 12 hex van sha256(vaultpad); shopper.js zoekt het pad zelf op (nooit een pad uit de vraag). Audit zonder wens of pad. /health.shopper:
// aantallen en het tijdstip van de laatste lijst (geen wens, pad of bedrag). Ontbreekt shopper.js in de release: 404 en aan=false.
let shopperBrowserInfo = function () { return { aan: false }; };   // wv2949: gevuld in het Shopper-blok hieronder
// wv4329 (2C70 stap 2): de privé-uitgaven van de laatste weken voor Shopper › Gekocht ("Ook gekocht, buiten Shopper"). bank-lezer zoek leest
// alleen het lokale archief (geen kluis, geen bankopvraag) en toont alleen privérekeningen; hier blijven alleen tegenpartij, dag en bedrag
// van uitgaven over. 5 minuten in het geheugen (nooit op schijf); fout = null (de app zegt dan dat de bank nu niet te lezen is).
let shopperBankCache = null;   // { van, tot, l }
async function shopperBankUitgaven(van) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(van))) return null;
  if (shopperBankCache && shopperBankCache.van === van && Date.now() < shopperBankCache.tot) return shopperBankCache.l;
  if (typeof S.bankKind !== 'function') return null;
  const r = await S.bankKind(['zoek', '--van', String(van), '--max', '1000'], null, 30000);
  if (!r || r.code !== 0 || !r.j || r.j.ok !== true || !Array.isArray(r.j.posten)) return null;
  const l = r.j.posten.filter(function (x) { return x && typeof x.bedrag === 'number' && x.bedrag < 0 && x.type === 'uitgave' && !x.intern_met; })
    .map(function (x) { return { naam: String(x.tegenpartij || '').slice(0, 120), dag: String(x.datum || '').slice(0, 10), eur: Math.round(-x.bedrag * 100) / 100 }; })
    .filter(function (x) { return x.naam; });
  shopperBankCache = { van: van, tot: Date.now() + 5 * 60000, l: l };
  return l;
}
const shopper = (function () {
  const p = path.join(__dirname, 'shopper.js');
  if (!fs.existsSync(p)) return null;
  // wv2276 S5: het pad van facturen.sqlite (alleen op de primaire Olares-kant, anders null = geen koppeling); shopper.js opent hem zelf
  // alleen-lezen (readOnly + query_only) per vraag, nooit via de gedeelde Facturen-handle (review MOET 2)
  const facturenPad = function () {
    return typeof facturenMagOpenen === 'function' && typeof FACTUREN_DIR === 'string' && facturenMagOpenen() ? path.join(FACTUREN_DIR, 'facturen.sqlite') : null;
  };
  // wv2454 Nu nalezen: winkel-lezen.py uit de release, één proces per link (parallel), alleen GET op een https-productpagina van een openbare
  // hostnaam (het script weigert ip-adressen, interne namen, andere poorten, zoek-, winkelwagen- en accountpaden). Een kale omgeving: geen
  // sleutel van de pod gaat mee naar een proces dat webpagina's leest. De link komt van de zoektochtpagina, nooit uit de vraag.
  const lezerScript = path.join(__dirname, 'winkel-lezen.py');
  let lezer = fs.existsSync(lezerScript) ? function (url) {
    return new Promise(function (klaar) {
      require('child_process').execFile('python3', ['-I', lezerScript, url], { timeout: 45000, maxBuffer: 256 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: '/tmp' } }, function (e, uit) {
        try { klaar(JSON.parse(String(uit || '').trim().split('\n')[0])); } catch (x) { klaar(null); }
      });
    });
  } : null;
  // wv2454: alleen-lezend de stand van de Todoist-taak van een zoektocht (open, afgevinkt, weg); dezelfde sleutel als Shopper vanzelf
  const todoistTaak = async function (tid) {
    if (!process.env.TODOIST_MCP_TOKEN || !/^[A-Za-z0-9]{6,40}$/.test(String(tid))) return null;
    const r = await fetch('https://api.todoist.com/api/v1/tasks/' + tid, { headers: { Authorization: 'Bearer ' + process.env.TODOIST_MCP_TOKEN }, signal: AbortSignal.timeout(8000) });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, taak: r.status === 200 ? j : null };
  };
  // wv2561 Opnieuw zoeken: een achtergrondagent (route socev, zoals Shopper vanzelf) via POST /agent op deze pod; de opdracht maakt shopper.js
  // (vaste tekst + het grondwet-blok uit de release + pad en eisen van de pagina). agentStand leest alleen het register (loopt / klaar / mislukt).
  // wv2850: ook Nieuwe zoektocht (label 'socev: Shopper nieuw'); alleen deze twee vaste labels
  const agentStart = (typeof http !== 'undefined' && typeof PORT !== 'undefined') ? function (prompt, label) {
    return new Promise(function (klaar) {
      const body = JSON.stringify({ secret: SECRET, prompt: prompt, label: label === 'socev: Shopper nieuw' ? 'socev: Shopper nieuw' : 'socev: Shopper opnieuw', chat_id: '40687', max_minuten: 40 });
      const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/agent', timeout: 15000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (res) {
        let t = '';
        res.on('data', function (x) { if (t.length < 4096) t += x; });
        res.on('end', function () { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } klaar(res.statusCode === 200 && j && j.ok ? { ok: true, job_id: j.job_id } : { ok: false, status: res.statusCode }); });
      });
      r.on('timeout', function () { r.destroy(new Error('timeout')); });
      r.on('error', function () { klaar({ ok: false, status: 0 }); });
      r.end(body);
    });
  } : null;
  const agentStand = function (job) {
    const a = typeof S.agentsReg === 'object' && S.agentsReg ? S.agentsReg[job] : null;
    if (!a) return null;
    if (a.status === 'pending' || a.status === 'running') return 'loopt';
    return a.ok === true ? 'klaar' : a.ok === false ? 'mislukt' : (a.ended ? 'klaar' : 'loopt');
  };
  const grondwet = function () { return typeof autoGrondwet === 'function' ? autoGrondwet() : null; };
  // wv2850 (plan § 3, review MOET 2): de privacypoort voor wens en eisen = de patiëntpoort van Intake (zelfde aanroep als de OpenAI-hulp);
  // shopper.js beslist (fail-closed: alleen vrij bij tegenhouden false en geen persoonskenmerk)
  let poortMod;
  const poort = function (teksten) {
    if (poortMod === undefined) poortMod = require(path.join(__dirname, 'intake', 'patientpoort.js'));
    return poortMod.beoordeel({ teksten: teksten }, { eigen: poortMod.maakEigen(null, {}) });
  };
  // wv2934 Snel vergelijken (shopper-vergelijk.js): zoekhulp van de pod (openai-hulp zoek) + winkel-lezen.py, zonder taalmodel dat eisen naleest;
  // uitkomst 24 u in de klokken-map (shopper-vergelijk.json), nooit de wens in een log. Ontbreekt de module of de zoekhulp: geen route (404).
  // wv2949: browserroute (winkel-browser.js: gewone headless Chromium, één tegelijk, kale omgeving, cache 6 u) alleen voor de winkels die
  // het leesscript niet kan lezen (Gamma, Karwei, Medische Vakhandel, Daxtrio) en alleen als David ze op de winkelpagina aan heeft staan
  // (aan: true, lezen: browser). De rest blijft de snelle route; staat de winkel uit, dan zegt het leesscript zelf dat hij alleen in een browser kan.
  let winkelBrowser = null;
  try { winkelBrowser = require(path.join(__dirname, 'winkel-browser.js')).maak({ cachePad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-browser.json') : null }); }
  catch (e) { logError('winkel-browser', e); winkelBrowser = null; }
  const browserMag = function (url) {
    try {
      const W = require(path.join(__dirname, 'shopper-winkels.js'));
      const w = W.winkelBij(url, W.winkelsVan(VV().lees(path.join(VAULT, '00_Systeem/Shopper - favoriete winkels.md'), 'utf8', { max: 256 * 1024 })));
      return !!(w && w.aan && w.lezen === 'browser');
    } catch (e) { return false; }
  };
  const lezerScriptAlleen = lezer;
  if (lezer && winkelBrowser && winkelBrowser.info().aan) lezer = async function (url) {
    if (!browserMag(url)) return lezerScriptAlleen(url);
    const r = await winkelBrowser.lees(url);
    // geen browserwinkel (bv. Tweakers, lezen: browser maar een vergelijker): het leesscript geeft zijn eigen uitleg
    return r && r.blokkade && /^browserroute alleen voor /.test(r.blokkade) ? lezerScriptAlleen(url) : r;
  };
  shopperBrowserInfo = function () { return winkelBrowser ? winkelBrowser.info() : { aan: false }; };
  let vergelijk = null;
  const vp = path.join(__dirname, 'shopper-vergelijk.js');
  if (lezer && fs.existsSync(vp) && typeof openaiHulp === 'object' && openaiHulp && typeof openaiHulp.zoek === 'function') {
    try { vergelijk = require(vp).maak({ vault: VAULT, vv: VV(), lezer: lezer, poort: poort, metBrowser: lezer !== lezerScriptAlleen, zoek: function (z) { return openaiHulp.zoek(z); },
      staatPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-vergelijk.json') : null }); } catch (e) { logError('shopper-vergelijk', e); vergelijk = null; }
  }
  // wv2935 fase 3: de winkelscore (winkel-score.py uit de release: alleen GET op Kieskeurig, Kiyoh en Thuiswinkel, kale omgeving, ≤ 3 min);
  // shopper-winkels.js start hem alleen als iemand de tab Winkels opent en de scores ouder zijn dan 30 dagen. Uitkomst in KLOKKEN_DIR (0600).
  const scoreScript = path.join(__dirname, 'winkel-score.py');
  const scoreLezer = fs.existsSync(scoreScript) ? function (invoer) {
    return new Promise(function (klaar) {
      const k = require('child_process').execFile('python3', ['-I', scoreScript], { timeout: 180000, maxBuffer: 512 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: '/tmp' } }, function (e, uit) {
        try { klaar(JSON.parse(String(uit || '').trim().split('\n')[0])); } catch (x) { klaar(null); }
      });
      try { k.stdin.end(JSON.stringify(invoer)); } catch (e) { klaar(null); }
    });
  } : null;
  // wv2946 fase 4: de prijshistorie bij het advies (prijshistorie.py uit de release: alleen GET op www.kieskeurig.nl, doorsturen alleen binnen
  // die host, kale omgeving, ≤ 90 s). De productnaam gaat via stdin (niet in argv of een log); uitkomst in KLOKKEN_DIR (0600).
  const prijsScript = path.join(__dirname, 'prijshistorie.py');
  const prijsLezer = fs.existsSync(prijsScript) ? function (invoer) {
    return new Promise(function (klaar) {
      const k = require('child_process').execFile('python3', ['-I', prijsScript], { timeout: 90000, maxBuffer: 64 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: '/tmp' } }, function (e, uit) {
        try { klaar(JSON.parse(String(uit || '').trim().split('\n')[0])); } catch (x) { klaar(null); }
      });
      try { k.stdin.end(JSON.stringify(invoer)); } catch (e) { klaar(null); }
    });
  } : null;
  try { return require(p).maak({ vault: VAULT, vv: VV(), facturenPad: facturenPad, lezer: lezer, todoistTaak: todoistTaak, poort: poort, vergelijk: vergelijk,
    prijsLezer: prijsLezer, prijsPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-prijshistorie.json') : null,
    aanwijsPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-aanwijzen.json') : null,
    scoreLezer: scoreLezer, scorePad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-winkelscore.json') : null,
    nieuwPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-nieuw.json') : null,
    nalezenPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-nalezen.json') : null,
    agentStart: agentStart, agentStand: agentStand, grondwet: grondwet,
    // wv4183 (2C70 stap 1): "Was dit hem?" — de bestellingen uit OVIS Pakjes (alleen lezen; pakjes staat verderop in dit bestand en bestaat
    // pas bij een vraag) en Davids antwoorden in de klokken-map (0600)
    bestellingen: function (sinds) { return typeof S.pakjes !== 'undefined' && S.pakjes && typeof S.pakjes.bestellingen === 'function' ? S.pakjes.bestellingen(sinds) : []; },
    bestellingPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-bestelling.json') : null,
    bankUitgaven: shopperBankUitgaven,   // wv4329 (2C70 stap 2): privébank voor "Ook gekocht, buiten Shopper" (lokaal archief, alleen lezen)
    opnieuwPad: typeof KLOKKEN_DIR === 'string' ? path.join(KLOKKEN_DIR, 'shopper-opnieuw.json') : null }); } catch (e) { logError('shopper', e); return null; }
})();
function shopperInfo() {
  if (!shopper) return { aan: false };
  try { return Object.assign({}, shopper.info(), { browser: shopperBrowserInfo() }); } catch (e) { return { aan: true, fout: true }; }
}
appStaat.tellers.shopper = [];
appStaat.tellers.shopper_status = [];
appStaat.tellers.shopper_nalezen = [];
appStaat.tellers.shopper_taak = [];
appStaat.tellers.shopper_opnieuw = [];
appStaat.tellers.shopper_nieuw = [];
appStaat.tellers.shopper_nieuw_dag = [];
appStaat.tellers.shopper_vergelijk = [];
appStaat.tellers.shopper_aanwijs = [];
async function appShopper(req, res, a, route, d) {
  if (!shopper) return appWeiger(res, 404, 'Shopper zit niet in deze versie van de pod', 'shopper ontbreekt');
  if (!appTeller('shopper', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens shopper');
  let u, m = null, soort = 'onbekend';
  try {
    if (route === 'GET /app/shopper') { soort = 'lijst'; u = shopper.lijst(); }
    else if (route === 'POST /app/shopper/nieuw') {   // wv2850: Nieuwe zoektocht vanuit de app (agent, geen gesprek met Socev); 6/uur en 12/dag
      soort = 'nieuw';
      if (!appTeller('shopper_nieuw', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 6)', 'grens shopper nieuw');
      if (!appTeller('shopper_nieuw_dag', 12, 86400000)) return appWeiger(res, 429, 'vandaag al 12 zoektochten gestart; morgen weer', 'grens shopper nieuw dag');
      u = typeof shopper.nieuw === 'function' ? await shopper.nieuw(d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if (route === 'POST /app/shopper/vergelijk') {   // wv2934: Snel vergelijken (zoekhulp + winkelpagina's lezen, ± 20 s); 10/uur, de module 20/dag
      soort = 'vergelijk';
      if (!shopper.vergelijk) u = { status: 404, body: { ok: false, fout: 'snel vergelijken zit niet in deze versie van de pod' } };
      else if (!appTeller('shopper_vergelijk', 10, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 10)', 'grens shopper vergelijk');
      else u = shopper.vergelijk.start(d);
    }
    else if ((m = /^GET \/app\/shopper\/vergelijk\/([^/]*)$/.exec(route))) { soort = 'vergelijk-stand'; u = shopper.vergelijk ? shopper.vergelijk.stand(m[1]) : { status: 404, body: { ok: false, fout: 'onbekend' } }; }
    else if ((m = /^POST \/app\/shopper\/vergelijk\/([^/]*)\/bewaar$/.exec(route))) {
      soort = 'vergelijk-bewaar';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = shopper.vergelijk ? shopper.vergelijk.bewaar(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if (route === 'POST /app/shopper/aanwijs') {   // wv2946 stap A: één tik op "Zoek met Shopper" bij een actie (alleen een teller per maand, geen tekst)
      soort = 'aanwijs';
      if (!appTeller('shopper_aanwijs', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens shopper aanwijs');
      u = typeof shopper.aanwijs === 'function' ? shopper.aanwijs() : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if (route === 'POST /app/shopper/winkels/aan' || route === 'POST /app/shopper/winkels/erbij') {   // wv4280 (2C96 e): winkel aan/uit of erbij (alleen de winkelpagina, één regel)
      soort = route.slice(route.lastIndexOf('/') + 1) === 'aan' ? 'winkel-aan' : 'winkel-erbij';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      const fn = soort === 'winkel-aan' ? shopper.winkelAan : shopper.winkelErbij;
      u = typeof fn === 'function' ? fn(d) : { status: 404, body: { ok: false, fout: 'Winkels zit niet in deze versie van de pod' } };
    }
    else if (route === 'GET /app/shopper/aankopen') { soort = 'aankopen'; u = typeof shopper.aankopen === 'function' ? await shopper.aankopen() : { status: 404, body: { ok: false, fout: 'Gekocht buiten Shopper zit niet in deze versie van de pod' } }; }   // wv4329 (de 600/uur van shopper geldt)
    else if (route === 'GET /app/shopper/winkels') { soort = 'winkels'; u = shopper.winkels ? shopper.winkels() : { status: 404, body: { ok: false, fout: 'Winkels zit niet in deze versie van de pod' } }; }   // wv2935: tab Winkels (de 600/uur van shopper geldt)
    else if ((m = /^GET \/app\/shopper\/([^/]*)$/.exec(route))) { soort = 'zoektocht'; u = shopper.zoektocht(m[1]); }   // shopper.js toetst de id zelf (12 hex, anders 400)
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/status$/.exec(route))) {
      soort = 'status';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = shopper.status(m[1], d);
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/gekocht$/.exec(route))) {
      soort = 'gekocht';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = typeof shopper.gekocht === 'function' ? shopper.gekocht(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/nalezen$/.exec(route))) {   // wv2454: prijs en voorraad nu (de opties opnieuw lezen)
      soort = 'nalezen';
      if (!appTeller('shopper_nalezen', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 20)', 'grens shopper nalezen');
      u = typeof shopper.nalezen === 'function' ? await shopper.nalezen(m[1]) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^GET \/app\/shopper\/([^/]*)\/taak$/.exec(route))) {   // wv2454: stand van de Todoist-taak (alleen lezen)
      soort = 'taak';
      if (!appTeller('shopper_taak', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 120)', 'grens shopper taak');
      u = typeof shopper.taak === 'function' ? await shopper.taak(m[1]) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/eisen$/.exec(route))) {   // wv2561: wens en eisen van een open zoektocht aanpassen
      soort = 'eisen';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = typeof shopper.eisen === 'function' ? shopper.eisen(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/opnieuw$/.exec(route))) {   // wv2561: opnieuw zoeken met de eisen van de pagina (achtergrondagent)
      soort = 'opnieuw';
      if (!appTeller('shopper_opnieuw', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 6)', 'grens shopper opnieuw');
      u = typeof shopper.opnieuw === 'function' ? await shopper.opnieuw(m[1]) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/antwoord$/.exec(route))) {   // wv4171 (2C96 h): antwoord op "Wacht op jou" = eis erbij + opnieuw zoeken
      soort = 'antwoord';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      if (!appTeller('shopper_opnieuw', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 6)', 'grens shopper opnieuw');
      u = typeof shopper.antwoord === 'function' ? await shopper.antwoord(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/bestelling$/.exec(route))) {   // wv4183 (2C70): antwoord op "was dit hem?" (Ja = gekocht, Nee = niet meer vragen)
      soort = 'bestelling';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = typeof shopper.bestelling === 'function' ? shopper.bestelling(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else if ((m = /^POST \/app\/shopper\/([^/]*)\/bedrag$/.exec(route))) {   // wv4171 (2C96 g): bedrag uit de factuur (Facturen alleen lezen)
      soort = 'bedrag';
      if (!appTeller('shopper_status', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 30)', 'grens shopper status');
      u = typeof shopper.bedrag === 'function' ? shopper.bedrag(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else u = { status: 404, body: { ok: false, fout: 'onbekend' } };
  } catch (e) { logError('shopper', e); return appWeiger(res, 503, 'Shopper kon de zoektochten nu niet lezen; probeer het zo opnieuw', 'shopper fout'); }
  if ((soort === 'lijst' || soort === 'vergelijk-stand' || soort === 'winkels' || soort === 'aankopen') && u.status === 200) res._app.stil = true;
  else res._app.reden = 'shopper ' + soort + (m ? ' ' + (/^[0-9a-f]{12}$/.test(m[1]) ? m[1] : 'ongeldig') : '') + ' ' + u.status;
  return appStuur(res, u.status, u.body);
}
// ── einde OVIS Shopper ──
  return { appShopper, shopper, shopperInfo };
};
