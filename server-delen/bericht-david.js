'use strict';
// server-delen/bericht-david.js — uit server.js geknipt (regels 18628–18816 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, SECRET, appGoedkeurder, appLeesStreng, appPushLees, appPushMag, appRegister, appSchrijfJson, appStaat, crypto, logError, path, reqPath } = S;
// ── Bericht aan David (wv263, 9-10-2026; bouwplan "Socev-app als hoofdkanaal" § 4.2–4.5) ──────────────────
// n8n "AI - Bericht aan David" zet wat Socev uit zichzelf naar David stuurt (eerst de machinekamer-agentrapporten) in de app
// in plaats van in Telegram. Intern, zoals /run: alleen via het Olares-adres en het cluster (de tunnel laat alleen
// /health/publiek, de kastjepaden en ^/app/ door), API_SECRET in de body, alleen op de actieve kant (passief -> 409).
//   POST /bericht              {kanaal, bron, klasse, tekst, knoppen, sleutel, agent_job} -> {ok, id, push, uitgesteld, app_actief}
//   POST /bericht/bestand      {id, naam, base64} per bestand (≤ 20 MB); 413 voor alleen dat bestand
//   POST /bericht/stand        {id} -> {verstuurd, push_klaar, gezien_pixel, getikt, beantwoord, ...}
//   POST /bericht/naar-telegram {id} -> sinds wv3931 altijd 409 {weg: true}: de vraag blijft in de app
// Het bericht is één regel in het app-log met een gewoon id van 16 hex (soort "socev"; "bericht" is al Davids getypte beurt), zodat /app/knop en /app/bestand
// er zonder uitzondering mee werken (Fable § 8 #1). NIET fail-open: lukt het schrijven niet, dan 500 en n8n stuurt het naar
// Telegram. De pod antwoordt direct; het seintje (bestaande soort "antwoord", reden "antwoord <kanaal>", Fable § 8 #2) gaat
// daarna, hooguit één per kanaal per 10 min (gebundeld), in de machinekamer 23–07 pas om 07:00, behalve klasse dringend.
// berichten.json: per id alleen tijden, bron, klasse en de pushuitslag (geen inhoud), 48 u. nieuw-laatst.json: per apparaat
// de laatste GET /app/nieuw (de dode-mansknop van § 4.3-3: niemand keek 12 u -> n8n stuurt ook naar Telegram).
const BERICHT_INDEX = path.join(APP_DATA, 'berichten.json');
const BERICHT_NIEUW_LAATST = path.join(APP_DATA, 'nieuw-laatst.json');
const BERICHT_KANALEN = { hoofd: true, machinekamer: true };
const BERICHT_KLASSEN = { stil: true, normaal: true, dringend: true };
// Vaste lijst (bouwplan § 3, fasen 1–5); een nieuwe bron vraagt een regel hier, net als een rij in bericht_route.
const BERICHT_BRONNEN = new Set(['agentrapport', 'pot-verzend', 'ovis', 'proef', 'droomronde', 'ideeenmotor', 'ciso', 'research-scout', 'quotumalarm', 'voorwerk',
  'stiltewachter', 'meelezer', 'nachtwerk', 'werkkamer-toegang', 'foutmelder', 'script', 'socev-spreekt', 'heartbeat', 'vergaderbriefing',
  'parro', 'signal', 'teams', 'gambia', 'raw-input', 'files-portaal', 'voorlezen', 'briefing', 'actielijst', 'agenda', 'sms', 'homey', 'actie-bewaker',
  'agenda-wachter', 'correspondentie-wachter', 'dienstwaarschuwer', 'waarnemingzoeker',
  'storing',              // wv4948: het ene bericht van de storingsdienst als een storing zijn dag raakt en niet vanzelf overging; machinekamer, soort dag
  'agentrapport-david', 'stiltewachter-david',   // wv300: eigen bron per kanaal (agentrapport en stiltewachter dienen ook de machinekamer)
  'droomronde-wachter',   // wv390: Wachter melden van de droomronde (wv299). Bewust NIET 'echt-alarm' (Werkvoorraad-tikker, wv358): dat alarm
                          // meldt juist een pod in een wegwerpmap, waar /bericht 200 geeft in lege data; het blijft op Telegram (§ 4.6).
  'nmbrs',                // wv2797: nieuwe Nmbrs-signalen (S1–S6, zonder bedragen), gebundeld na de dagronde; machinekamer
  'bank-ronde',           // wv685: één regel in het hoofdkanaal als een banktoestemming verlopen is (AI - Bank-ronde)
  'facturen-bank',        // wv2057: failsafe na het inschieten (betaling niet op de bank, bedrag wijkt af); hoofdkanaal, soort dag
  'doorgeefluik',         // wv1267: regel in de machinekamer als David een opdracht via Socev op de werklijst zette
  'manager',              // wv895: rapport van een manager-ronde op afroep (machinekamer; soort antwoord als David of Socev hem startte)
  'facturen-boekstuk',    // wv2316: boekstuk Google Home naar André (verstuurd = archief; concept of vraag = dag)
  'facturen-huur',        // wv4466: huurfactuur RondOm 2027 (gestuurd = archief; concept of vraag = dag)
  'verlof-a4',            // wv5035: verlofoverzicht naar Cynthia ging niet vanzelf (concept of onzeker); hoofdkanaal, soort dag
  'aankomst',             // wv4207 (3C199): kaart bij aankomst op de praktijk (wat daar vandaag speelt, wie er werkt); hoofdkanaal, soort dag
  'weer-avond',           // wv2605: avondseintje bij vroeg vertrek (gladheid/storm/onweer/KNMI 05:00–08:00 morgen); hoofdkanaal, soort dag
  'nieuwsbrief',          // wv2190: wekelijkse bloemlezing uit de nieuwsbrieven (za 09:15, AI - Nieuwsbrief-bloemlezing); hoofdkanaal, soort dag
  'vakpodcast',           // wv5386: de wekelijkse vakpodcast staat klaar (vrijdag); hoofdkanaal, soort dag
  'beleggen-week',        // wv2993: OVIS Beleggen weekbericht (zondag 09:00; alleen aantallen, geen namen of bedragen); hoofdkanaal, soort dag
  'beleggen-waarom',      // wv3758: OVIS Beleggen ochtendvraag na een aankoop uit de DEGIRO-mail (08–21, één per dag; productnaam, geen bedragen); hoofdkanaal, soort dag
  'dagsamenvatting',      // wv589: dagsamenvatting "Gebeurd" 07:15 (idee 13 § 4.6): machinekamer, geen MELD_SOORT-regel = archief, geen seintje
  // wv3238: deze bronnen riepen berichtIntern al aan maar stonden hier niet (400 'onbekende bron', stil weggevallen; gemeten 16-11).
  // test/bericht-bronnen.sh toetst elke letterlijke bron/soort in een berichtIntern-aanroep tegen deze lijst en MELD_SOORTEN.
  'pot-loonrun',          // wv3208: POT-salarissen staan klaar (periode, aantal, totaal; geen namen); hoofdkanaal, soort dag (David wil het seintje)
  'pot-nmbrs',            // wv2800: nieuwe verschillen personeel OVIS POT ↔ Nmbrs; machinekamer, archief
  'ghawa-deel',           // wv2889: Delen met ECG, slot 2 (iemand erbij/eraf); machinekamer, archief
  'personeelsscherm',     // wv3020: aanvraag extra pagina / publicatie Personeelsscherm; machinekamer, archief
  'onderhoud',            // wv1271: onderhoudsstand vault > 2 uur, één alarm; machinekamer, archief
  'facturen-sepa-door',   // wv2465: SEPA-batch Tolgaarde zelf naar nogbetalen@; hoofdkanaal, soort dag (zet de aanroep zelf)
  'facturen-nogbetalen',  // wv3369: betaalverzoek naar Cynthia (nogbetalen@) niet of onzeker verstuurd, dagplafond; hoofdkanaal, soort dag
  'apps-avond',           // wv3815: avondeditie "Uit je Apps" van het redactie-loket (20:30–22:29, alleen bij nieuws); hoofdkanaal, soort dag
  'pot-antwoord',          // wv3677/wv3765: herstelbericht na een mislukte Ja op de POT-aantalkaart; hoofdkanaal, soort dag (mislukte handeling op Davids knop)
  'herinnering-david',    // wv3906: Davids eigen herinnering uit Zet erbij (Vandaag te doen), op zijn tijdstip; hoofdkanaal, soort dag
  'harvester-ronde',      // wv4629: regel van de pod-klok harvester-ronde (wv4601; n8n Em9VynFMj1RpmZMJ gaf dezelfde bron); machinekamer, archief
  'vastgoed',             // wv4182 (2C49): één regel als de dagelijkse Vastgoed-ronde iets veranderd vond (openbare gegevens, stukken, kelderdossier); hoofdkanaal, soort dag
  'betaalkaart',          // wv4877: de regel vlak vóór Socev afrekent (bedrag, winkel) en een regel bij een afwijkende afschrijving; hoofdkanaal, soort dag
  'klusdag',              // wv4698: dagregel van de klusrapporten in het archief (07:10, machinekamer, archief = geen seintje)
  'pc-klus',              // wv5018: uitslag van een klus op Davids werk-pc die hij in het gesprek vroeg (één per klus); hoofdkanaal, soort antwoord
  'pakjes']);             // wv4154 (2C58): seintje per pakje (tijdvak bekend, aangekomen), 07–22 u, hooguit twee per pakje; hoofdkanaal, soort dag
// wv804 (één meldingenkanaal § 4.1, ontwerp § 1): soort per bericht. Bron -> standaardsoort; elke andere bron (ook een nieuwe
// zonder regel) is archief. Alleen vraag (hoofd), antwoord en dag geven een seintje; archief staat in de app, zonder zoem.
const MELD_SOORTEN = { vraag: true, antwoord: true, dag: true, archief: true };
// wv3680 (3C02, David Ja 21-11 12:40): actielijst = dag. Het lijstje van 07:05 kwam sinds wv804 als archief binnen (geen seintje);
// in Telegram tikte David 17 van 18 regels aan (mediaan 7 min), in de app 28 van 80 (mediaan 289 min).
// wv3719 (3C04, David Ja 21-11 13:22): heartbeat = dag. 11 van de 19 heartbeat-berichten (afval, "morgen laatste dag") kwamen
// als archief binnen, zonder seintje. Een stille ronde (NIETS) komt hier nooit: de n8n-Heartbeat stuurt dan niets.
const MELD_SOORT = { 'agentrapport-david': 'antwoord', briefing: 'dag', actielijst: 'dag', heartbeat: 'dag', dienstwaarschuwer: 'dag', 'stiltewachter-david': 'dag', storing: 'dag', 'facturen-bank': 'dag', 'weer-avond': 'dag', aankomst: 'dag', nieuwsbrief: 'dag', vakpodcast: 'dag', 'beleggen-week': 'dag', 'beleggen-waarom': 'dag', 'pot-antwoord': 'dag', 'apps-avond': 'dag', 'herinnering-david': 'dag', pakjes: 'dag', 'pot-loonrun': 'dag' };   // wv4154: pakjes (vóór pot-loonrun: bericht-bronnen.sh K zoekt die regel)
// Volgorde: stil blijft stil; een geregistreerde vraag of agendaknop is een vraag; dan het veld soort van de bron; dan de
// tussenregel hoofd + dringend -> dag (tot Foutmelder/Agenda-Wachter/Stiltewachter het veld zetten); dan de tabel.
// wv804 Fable M5 (deels): dringend in de machinekamer blijft archief (geen seintje); n8n/bericht.py houden de 15-min-kopie.
// wv4175 (besluitenpagina nr 308 = 3C08, David Ja 25-11-2026 22:26): de uitkomst van een achtergrondklus die Socev in het gesprek startte
// (bron socev-spreekt mét agent_job, uit "AI - Agent-rapport") = antwoord: seintje "Antwoord van Socev klaar" (wv4121). Zonder klusnummer
// (o.a. "AI - Mail volgen") blijft socev-spreekt archief.
function meldSoort(kanaal, bron, klasse, vraag, agenda, gegeven, agentJob) {
  if (klasse === 'stil') return 'archief';
  if (vraag || agenda) return 'vraag';
  if (gegeven) return gegeven;
  if (kanaal === 'hoofd' && bron === 'socev-spreekt' && /^[a-f0-9]{16}$/.test(String(agentJob || ''))) return 'antwoord';
  if (kanaal === 'hoofd' && klasse === 'dringend') return 'dag';
  return Object.prototype.hasOwnProperty.call(MELD_SOORT, bron) ? MELD_SOORT[bron] : 'archief';
}
// Een vraag zoemt alleen in hoofd (machinekamervragen nooit, bouwplan § 7-3); antwoord en dag altijd; archief nooit.
function meldSeintje(kanaal, soort) { return soort === 'vraag' ? kanaal === 'hoofd' : soort === 'antwoord' || soort === 'dag'; }

const BERICHT_TEKST_MAX = 60000;
const BERICHT_BODY_MAX = 256 * 1024;
const BERICHT_BESTAND_BODY_MAX = 28 * 1024 * 1024;   // base64 van 20 MB (27,96e6) + JSON; daarboven 413, nooit midden in een verzoek afbreken (Fable § 8 #4)
const BERICHT_AFBREEK = 64 * 1024 * 1024;            // wie veel meer stuurt, krijgt geen antwoord meer (verbinding dicht)
const BERICHT_INDEX_MS = 48 * 3600 * 1000;
const BERICHT_SLEUTEL_MS = 24 * 3600 * 1000;
const BERICHT_BUNDEL_MS = 10 * 60 * 1000;
const BERICHT_DODE_MANS_MS = 12 * 3600 * 1000;
const BERICHT_SEINTJE_ONBEANTWOORD_MS = 2 * 3600 * 1000;   // Fable-review wv263 #1
const BERICHT_NIEUW_SCHRIJF_MS = 10 * 60 * 1000;
const BERICHT_GETIKT_MAX = 50;
const BERICHT_HERPLAN_MS = 30 * 1000;
const BERICHT_KIJKT_MS = 60 * 1000;          // wv292 (Fable wv263 #13): de app pollt /app/nieuw elke minuut, alleen zichtbaar
const BERICHT_KIJKT_MARGE_MS = 8 * 1000;     // na de volgende poll heeft de app de tab als gezien gezet (POST /app/gezien)
const BERICHT_INVOER_MS = 2 * 60 * 1000;     // wv804 (ontwerp § 2): echte invoer op een ander apparaat < 2 min = David is bezig
const BERICHT_BEZIG_MAX = 3;                 // wv804 Fable M1: bezig aan het eind van een bundel = hooguit 3× opnieuw plannen
const BERICHT_CONTROLE_MARGE_MS = 90 * 1000; // wv292 (Fable wv263 #7): n8n kijkt na een uitgesteld seintje opnieuw (controle_na)
const BERICHT_RE = /^\/bericht(\/(bestand|stand|naar-telegram|sms-pas|mail-pas|sms-ingang|voor-jou-knoplink))?$/;   // wv4192: voor-jou-knoplink = kaartscript geeft de link van een knopstap af   // wv3664: sms-pas = n8n toetst de pas van Davids sms-tik terug; wv3668: sms-ingang = handtekening van een binnenkomende sms

function berichtIsPad(req) { return BERICHT_RE.test(reqPath(req)); }
function berichtStuur(res, status, obj) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
// Eigen lezer met grens: readBody breekt bij 60e6 tekens de verbinding af zonder antwoord; hier eerst leeglezen en dan 413.
function berichtBody(req, max, cb) {
  const delen = [];
  let n = 0, te = false, klaar = false;
  const eind = function (fout, d) { if (klaar) return; klaar = true; cb(fout, d); };
  req.on('data', function (c) {
    n += c.length;
    if (n > BERICHT_AFBREEK) { eind('afgebroken'); return req.destroy(); }
    if (n > max) { te = true; delen.length = 0; return; }
    if (!te) delen.push(c);
  });
  req.on('end', function () {
    if (te) return eind('te-groot');
    let d;
    try { d = JSON.parse(Buffer.concat(delen).toString('utf8') || '{}'); } catch (e) { return eind('json'); }
    eind(d && typeof d === 'object' && !Array.isArray(d) ? null : 'json', d);
  });
  req.on('error', function () { eind('afgebroken'); });
}
function berichtGeheimOk(d) {
  const a = Buffer.from(String((d && d.secret) || '')), b = Buffer.from(String(SECRET || ''));
  return !!SECRET && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Index: in het geheugen, op schijf na elke wijziging (klein: ± 40 per dag). Kapot bestand: verder met leeg (ontdubbelen en
// stand werken dan pas voor nieuwe berichten), maar niet stil.
function berichtIndex() {
  if (!appStaat.berichten) {
    try { appStaat.berichten = appLeesStreng(BERICHT_INDEX, {}); } catch (e) { logError('bericht-index', e); appStaat.berichten = {}; }
  }
  const m = appStaat.berichten, grens = Date.now() - BERICHT_INDEX_MS;
  Object.keys(m).forEach(function (k) { if (!m[k] || !(Date.parse(m[k].t) >= grens)) delete m[k]; });
  return m;
}
function berichtIndexBewaar() {
  try { appSchrijfJson(BERICHT_INDEX, appStaat.berichten || {}); return true; } catch (e) { logError('bericht-index', e); return false; }
}

// Dode-mansknop: de laatste GET /app/nieuw per apparaat (de app pollt elke minuut zolang hij open is). Op schijf hooguit elke
// 10 min per apparaat, zodat een herstart de knop niet 12 u laat afgaan.
function berichtNieuwLaatst() {
  if (!appStaat.nieuwLaatst) {
    try { appStaat.nieuwLaatst = appLeesStreng(BERICHT_NIEUW_LAATST, {}); } catch (e) { logError('bericht-nieuw', e); appStaat.nieuwLaatst = {}; }
    appStaat.nieuwLaatstBewaard = Object.assign({}, appStaat.nieuwLaatst);
  }
  return appStaat.nieuwLaatst;
}
function berichtNieuwGezien(apparaatId) {
  try {
    const m = berichtNieuwLaatst(), nu = Date.now();
    m[apparaatId] = nu;
    const b = appStaat.nieuwLaatstBewaard || (appStaat.nieuwLaatstBewaard = {});
    if (!(nu - (b[apparaatId] || 0) < BERICHT_NIEUW_SCHRIJF_MS)) { appSchrijfJson(BERICHT_NIEUW_LAATST, m); b[apparaatId] = nu; }
  } catch (e) { logError('bericht-nieuw', e); }
}
// Dode-mansknop (§ 4.3-3, Fable-review wv263 #1/#2). Een stille nacht is geen dode app: pas als geen enkel actief apparaat 12 u
// keek ÉN een seintje van overdag (07–23 u) aan de Pixel (de goedkeurder) na 2 u nog onbeantwoord is (geen GET /app/nieuw erna),
// dan false. Register onleesbaar: false.
// wv4041 (David 24-11 "waarom krijg ik agentrapporten in Telegram?"): vroeger telde alleen de Pixel; met de telefoon 12 u dicht en de
// app open op de Spreekkamer-pc gaf dit false en ging alles als kopie naar Telegram. Nu telt elk actief apparaat (ook de pc's). Sinds
// wv4041 stuurt niemand meer een kopie op false (n8n "Bericht aan David" en bericht.py); het veld blijft in /bericht, stand en /health.
function berichtAppActief() {
  let reg, p;
  try { reg = appRegister(); p = appGoedkeurder(reg); } catch (e) { return false; }
  const laatst = berichtNieuwLaatst(), nu = Date.now();
  let keek = 0;
  (reg.apparaten || []).forEach(function (a) { const t = a && a.actief ? Number(laatst[a.id]) || 0 : 0; if (t > keek) keek = t; });
  if (nu - keek < BERICHT_DODE_MANS_MS) return true;
  if (!p) return false;
  let l = null;
  try { const s = appPushLees().apparaten[p.id]; l = s && s.laatst; } catch (e) { return true; }
  const op = l ? Date.parse(l.op) : 0;
  if (!(l && l.status >= 200 && l.status < 300 && op > keek && nu - op > BERICHT_SEINTJE_ONBEANTWOORD_MS)) return true;
  const uur = Number(new Date(op).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
  return !(uur >= 7 && uur < 23);
}
function berichtPushGewenst() {
  try {
    const p = appPushLees(), reg = appRegister();
    const act = new Set(reg.apparaten.filter(function (x) { return x.actief; }).map(function (x) { return x.id; }));
    // wv804 (ontwerp § 3): alleen wie een antwoord-seintje mag krijgen (de Pixel, of zoem aan)
    return Object.keys(p.apparaten).filter(function (id) { return act.has(id) && !p.apparaten[id].verlopen && (p.apparaten[id].soorten || []).indexOf('antwoord') >= 0 && appPushMag(id, reg, p.apparaten[id]); }).length;
  } catch (e) { logError('bericht-push', e); return 0; }
}
  return { BERICHT_BESTAND_BODY_MAX, BERICHT_BEZIG_MAX, BERICHT_BODY_MAX, BERICHT_BRONNEN, BERICHT_BUNDEL_MS, BERICHT_CONTROLE_MARGE_MS, BERICHT_GETIKT_MAX, BERICHT_HERPLAN_MS, BERICHT_INVOER_MS, BERICHT_KANALEN, BERICHT_KIJKT_MARGE_MS, BERICHT_KIJKT_MS, BERICHT_KLASSEN, BERICHT_SLEUTEL_MS, BERICHT_TEKST_MAX, MELD_SOORTEN, berichtAppActief, berichtBody, berichtGeheimOk, berichtIndex, berichtIndexBewaar, berichtIsPad, berichtNieuwGezien, berichtNieuwLaatst, berichtPushGewenst, berichtStuur, meldSeintje, meldSoort };
};
