'use strict';
// server-delen/beleggen-strateeg.js — uit server.js geknipt (regels 29195–29327 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PROCES_START, BELEGGEN_KOERS_UA, BELEGGEN_UA, SERVER_ECHT, appSbRpc, beleggenApp, fs, harvesterClaude, logError, ovisBoxRij, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv3993: OVIS Beleggen › Strateeg — een maand droog oefenen met € 1.000 FICTIEF geld (David, app 23-11-2026 09:04; ontwerp en review
// Fable 5.2, mk-scripts/wv3993/ontwerp.md). Eigen databank /opt/data/strateeg/strateeg.sqlite (700/600), los van beleggen.sqlite; nooit een
// echte order, geen broker. Rekenwerk (backtest, scores) in een kindproces (strateeg-kind.js). Koersen: Lang & Schwarz (ls-tc.de, browser-UA,
// persoonlijk gebruik), aandacht: Wikipedia-pageviews, cijferdata: SEC (data.sec.gov) en de Nasdaq-kalender; alles GET via veiligHaal.
// Eigen klok elke minuut (alleen echte pod met rol primair); de module beslist zelf: opzet, dagronde 07:00, kwartier 09:01–22:01, avond 22:05.
// Log: alleen aantallen. Geen berichten aan David (stilte is de default); hartslag 'strateeg-dag' na de avondronde.
//   GET  /app/beleggen/strateeg            alles voor de tab Strateeg
//   GET  /app/beleggen/strateeg/backtest   volledige uitkomst van de laatste backtest
//   POST /app/beleggen/strateeg/stand      { stand: 'pauze' | 'aan' }
const STRATEEG_DB = process.env.STRATEEG_DB || '/opt/data/strateeg/strateeg.sqlite';
const strateegApp = (function () {
  const p = path.join(__dirname, 'strateeg.js');
  if (!fs.existsSync(p)) return null;
  try {
    const H = require(path.join(__dirname, 'harvester.js'));
    const STR = require(p);
    return STR.maak({ dbPad: STRATEEG_DB, kind: STR.forkKind(path.dirname(STRATEEG_DB)),
      haal: async function (url, soort) { const r = await H.veiligHaal(url, { ua: soort === 'ls' ? BELEGGEN_KOERS_UA : BELEGGEN_UA, koppen: H.NASDAQ_KOPPEN }, 'application/json, text/plain;q=0.9, */*;q=0.5'); return r.body; },
      boxRij: function (t) { return ovisBoxRij(strateegBoxTekst(t)); },   // wv4357: strateeg.js geeft een kale zin; zonder kop belandde die midden in de box
      hartslag: function (n, b) { return appSbRpc('mk_hartslag_stempel', { p_component: 'strateeg-dag', p_gemeten_rijen: n, p_bevindingen: b }); },
      log: function (o) { schrijfLog(S.nu() + ' strateeg ' + velden(o)); } });
  } catch (e) { logError('strateeg', new Error('laden faalde')); return null; }
})();
// wv4002 (David app 23-11 14:52 "Probeer dan op basis van marktsegment keuzes te maken"): vijfde boek Segment (fictief, drie van tien
// sector-ETF's), eigen module en regelbestand (strateeg-segment.js/.json); deelt de databank maar raakt de vier boeken niet. Loopt in dezelfde
// minuuttik ná de Strateeg en alleen als die niets deed (ontwerp mk-scripts/wv4002/ontwerp-fable.md § 6).
const segmentApp = (function () {
  const p = path.join(__dirname, 'strateeg-segment.js');
  if (!strateegApp || !fs.existsSync(p) || typeof strateegApp._db !== 'function') return null;
  try {
    const H = require(path.join(__dirname, 'harvester.js'));
    const STR = require(path.join(__dirname, 'strateeg.js'));
    return require(p).maak({ db: strateegApp._db, universumIsins: STR.UNIVERSUM.instrumenten.map((i) => i.isin).concat([STR.UNIVERSUM.index.isin]), wereldIsin: STR.UNIVERSUM.index.isin,
      strateegStand: function () { return strateegApp._M.get('stand'); },
      haal: async function (url) { const r = await H.veiligHaal(url, { ua: BELEGGEN_KOERS_UA }, 'application/json, text/plain;q=0.9, */*;q=0.5'); return r.body; },
      log: function (o) { schrijfLog(S.nu() + ' strateeg ' + velden(o)); } });
  } catch (e) { logError('strateeg-segment', new Error('laden faalde')); return null; }
})();
// wv4012 (David app 23-11 22:57 "Het leek mij juist dat je zou gaan voorspellen op basis van nieuws en ideeën"): zesde boek Ideeën (fictief) —
// handelt op stellingen (gebeurtenis, uiterste datum, eigen kans tegen wat de markt inprijst), niet op koerspatronen. Eigen module en regels
// (strateeg-ideeen.js/.json, ontwerp Fable 5.2 mk-scripts/wv4012/ontwerp.md); eigen tabellen idee_*, raakt de vijf andere boeken niet.
// Denkwerk via harvesterClaude (abonnement, geen tools) los van de minuuttik, met een harde grens per dag en maand in de module.
const ideeenApp = (function () {
  const p = path.join(__dirname, 'strateeg-ideeen.js');
  if (!strateegApp || !fs.existsSync(p) || typeof strateegApp._db !== 'function') return null;
  try {
    const H = require(path.join(__dirname, 'harvester.js'));
    const STR = require(path.join(__dirname, 'strateeg.js'));
    return require(p).maak({ db: strateegApp._db, wereldIsin: STR.UNIVERSUM.index.isin, tarieven: STR.REGELS.tarieven, beurzen: STR.REGELS.beurzen, leesFeed: H.leesFeed,
      bekendeIsins: STR.UNIVERSUM.instrumenten.map((i) => i.isin),
      strateegStand: function () { return strateegApp._M.get('stand'); },
      einddag: function () { return strateegApp._M.get('einddag'); },   // wv5056: na de proef alleen nog toetsen
      claude: function (systeem, prompt, schema, opt) { return harvesterClaude(systeem, prompt, schema, opt); },
      haal: async function (url, soort) {
        const ua = soort === 'sec' ? BELEGGEN_UA : BELEGGEN_KOERS_UA;
        const r = await H.veiligHaal(url, { ua: ua, koppen: H.NASDAQ_KOPPEN }, soort === 'rss' ? undefined : 'application/json, text/plain;q=0.9, */*;q=0.5'); return r.body; },
      log: function (o) { schrijfLog(S.nu() + ' strateeg ' + velden(o)); } });
  } catch (e) { logError('strateeg-ideeen', new Error('laden faalde')); return null; }
})();
let strateegBezig = false, strateegBezigSinds = 0;
// wv4357: waarschuwing bij een stille Strateeg-klok. 26-11 lag de klok 11:01–17:26 stil: de hele pod was weg (Olares-uitval, SIGTERM 11:20:36,
// start 17:25:15); niets in de Strateeg zelf. Toch moet zo'n stilte zichtbaar worden: op een beursdag tussen 09:15 en 22:00 met stand aan of
// pauze, geen kwartier afgerond in 45 min (gerekend vanaf 09:00) of de bezig-vlag langer dan 10 min vast → één logregel en één box-rij per dag
// (meta-sleutel klokwacht_dag in strateeg.sqlite; overleeft een herstart). Geen bericht aan David, geen herstel: alleen zichtbaar maken.
const STRATEEG_STIL_MS = 45 * 60000, STRATEEG_VAST_MS = 10 * 60000;
let strateegKlokLogDag = '';   // logregel hooguit eens per dag per proces, ook als de box-rij steeds faalt
function strateegBoxTekst(t) {   // kale zin → box-rij met kop; een tekst die al met een kop begint blijft gelijk
  t = String(t || '');
  if (/^\n?## \[/.test(t)) return t.charAt(0) === '\n' ? t : '\n' + t;
  return '\n## [direct] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — ' + t.split('\n')[0].slice(0, 300) +
    '\n- status: open\n- van: pod strateeg.js (automatisch)\n';
}
function strateegKlokOordeel(i) {   // puur. i = { nuMs, min (minuut van de dag, NL), beursdag, stand, laatsteTik (ms|null), bezigSinds (ms|0) }
  if (!i.beursdag || i.min < 9 * 60 + 15 || i.min >= 22 * 60) return null;
  if (i.stand !== 'aan' && i.stand !== 'pauze') return null;   // wacht/klaar: er hoort geen kwartier te lopen
  if (i.bezigSinds && i.nuMs - i.bezigSinds > STRATEEG_VAST_MS) return { soort: 'vast', minuten: Math.round((i.nuMs - i.bezigSinds) / 60000) };
  const ref = Math.max(i.laatsteTik || 0, i.nuMs - (i.min - 9 * 60) * 60000);   // laatste kwartier, maar nooit vóór 09:00 vandaag
  if (i.nuMs - ref > STRATEEG_STIL_MS) return { soort: 'stil', minuten: Math.round((i.nuMs - ref) / 60000), sinds: ref };
  return null;
}
function strateegKlokWacht() {
  if (!strateegApp || !SERVER_ECHT || !rolPrimair()) return null;
  try {
    const nuMs = Date.now(), k = new Date(nuMs).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }), dag = k.slice(0, 10);
    const STR = require(path.join(__dirname, 'strateeg.js')), wd = new Date(dag + 'T12:00:00Z').getUTCDay();
    const beursdag = wd !== 0 && wd !== 6 && Object.values(STR.REGELS.beurzen).some(function (b) { return !(b.gesloten || []).includes(dag); });   // zelfde regel als strateeg.js beursdag()
    const inf = strateegApp.info();
    if (!inf || inf.fout) return null;
    const o = strateegKlokOordeel({ nuMs: nuMs, min: Number(k.slice(11, 13)) * 60 + Number(k.slice(14, 16)), beursdag: beursdag, stand: inf.stand,
      laatsteTik: inf.laatste_tik || null, bezigSinds: strateegBezig ? strateegBezigSinds : 0 });
    if (!o || strateegApp._M.get('klokwacht_dag') === dag) return o;
    const hhmm = function (ms) { return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(11, 16); };
    const herstart = inf.laatste_tik && inf.laatste_tik < APP_PROCES_START;
    if (strateegKlokLogDag !== dag) { strateegKlokLogDag = dag; schrijfLog(S.nu() + ' strateeg ' + velden({ stap: 'klokwacht', soort: o.soort, minuten: o.minuten, herstart: herstart ? 1 : 0 })); }
    const wat = o.soort === 'vast'
      ? 'Strateeg-klok hangt: de minuuttik is al ' + o.minuten + ' min bezig (normaal hooguit ± 2 min)'
      : 'Strateeg-klok stil: geen kwartier afgerond sinds ' + hhmm(o.sinds) + ' (' + o.minuten + ' min)';
    const gezet = ovisBoxRij('\n## [direct] ' + k.slice(0, 16) + ' — ' + wat + ' #beleggen-strateeg\n- status: open\n- van: pod server.js (wv4357; hooguit 1×/dag)\n' +
      '- gemeten: stand ' + inf.stand + ', tikken vandaag ' + inf.tikken_vandaag + ', podproces sinds ' + hhmm(APP_PROCES_START) +
      (herstart ? ' (de pod herstartte ná de laatste tik: eerst kijken of de pod of Olares weg was, bin/api.log supervisor-regels)' : '') + '\n' +
      '- gevolg als er niets gebeurt: de proefboeken (fictief geld) slaan kwartierbeslissingen en Ideeën-rondes over; de proefmaand meet dan minder.\n' +
      '- voorstel: tabel tik in strateeg.sqlite en api.log (strateeg-regels, rol, supervisor) rond de laatste tik nakijken; niets herstarten zonder oorzaak.\n');
    if (gezet === true) strateegApp._M.zet('klokwacht_dag', dag);   // Codex MOET 1: pas markeren als de rij er echt staat; anders volgende minuut opnieuw
    return o;
  } catch (e) { logError('strateeg-klokwacht', new Error('controle faalde')); return null; }
}
async function strateegTik() {
  if (!strateegApp || !SERVER_ECHT || !rolPrimair() || strateegBezig) return;
  strateegBezig = true; strateegBezigSinds = Date.now();
  let uit = null;
  try { uit = await strateegApp.tik(); }
  catch (e) { logError('strateeg', new Error('tik faalde')); }   // geen inhoud in de log
  let segUit = null;
  try { if (segmentApp && uit) segUit = await segmentApp.tik(uit); }
  catch (e) { logError('strateeg-segment', new Error('tik faalde')); }
  try { if (ideeenApp) await ideeenApp.tik(uit, segUit); }   // wv4012: start zelf zijn denkwerk los; voert alleen uit als de andere twee niets deden
  catch (e) { logError('strateeg-ideeen', new Error('tik faalde')); }
  finally { strateegBezig = false; }
}
if (strateegApp && SERVER_ECHT) { setInterval(function () { strateegKlokWacht(); strateegTik(); }, 60000).unref(); }   // wv4357: eerst de klokwacht (ziet ook een vastzittende vlag)
// wv3756 (besluitenpagina nr 908 = L08, David Ja 21-11 13:18): Socev kan erbij in het gewone gesprek (skill beleggen). Zelfde databank en
// berekening als het scherm; alleen lezen en een dagboekregel (vaultpagina Dagboek via vault-veilig, zoals de app). Socev draait als gebruiker
// socev zonder kluis: deze route vraagt alleen de agent-sleutel, geen nieuwe sleutel. Alleen de bekende velden gaan door (de secret niet).
//   POST /smal/beleggen {secret, opdracht: stand | dagboek-open | dagboek, naam?, datum?, richting?, transactie?, waarom?, blijven?, verkoop_wanneer?}
function beleggenSmal(d) {
  if (!beleggenApp) return { status: 404, j: { ok: false, fout: 'Beleggen zit niet in deze versie van de pod' } };
  const b = {};
  ['opdracht', 'naam', 'datum', 'richting', 'transactie', 'waarom', 'blijven', 'verkoop_wanneer'].forEach(function (k) { if (d[k] != null) b[k] = d[k]; });
  let u;
  try { u = beleggenApp.gesprek(b); }
  catch (e) { logError('beleggen', new Error('gesprek faalde')); return { status: 503, j: { ok: false, fout: 'Beleggen is nu niet te lezen; probeer het zo opnieuw' } }; }   // geen inhoud in de log
  return { status: u.status, j: u.body };
}
// ── einde OVIS Beleggen ──
  return { beleggenSmal, ideeenApp, segmentApp, strateegApp };
};
