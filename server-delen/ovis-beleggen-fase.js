'use strict';
// server-delen/ovis-beleggen-fase.js — uit server.js geknipt (regels 27776–27873 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appStuur, appTeller, appWeiger, fs, logError, ovisAms, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): beleggenMail, beleggenNieuws, ideeenApp, nu, segmentApp, strateegApp
// ── OVIS Beleggen (wv2982, 12-11-2026; plan vault "01_Ontwikkeling/OVIS Beleggen - plan (Fable 5.2, 12-11-2026)" fase 1) ──
// Eigen scherm /beleggen in de Socev-app: Davids plan (veertien vragen → regels), stand uit zijn eigen DEGIRO-export of met de hand, dagboek,
// volglijst en signalen die alleen rekenen. Eigen databank /opt/data/beleggen/beleggen.sqlite (700/600); beleggen.js doet geen uitgaand verzoek
// en kent geen DEGIRO-inlog. Routes achter de app-sessie (zelfde poort als Financiën: sessie + handtekening, op een vaste plek het invoerslot
// voor elke POST; geen verse vingerafdruk per handeling):
//   GET  /app/beleggen                       alles in één antwoord
//   POST /app/beleggen/(plan|soort|positie|transactie|bestand|dagboek|volglijst|signaal)
//   GET  /app/beleggen/week                  wv2993: weekberichten (laatste 12), keuzes, herinneringen, gezakte bronnen
//   GET  /app/beleggen/teller                wv3727: getal op de tegel (open signalen + nieuwe weekkaarten), alleen aantallen
//   POST /app/beleggen/(bedrijf|week/keuze)  wv2993: kaartje "Nieuws over dit bedrijf"; keuze per weekkaart (niets/dagboek/herinner/ruis/nuttig)
//   POST /app/beleggen/past                  wv3755: "Past dit?" {naam, bedrag, soort?} → verdeling en lampjes erna, koop ik niet, afkoeltijd, eigen woorden (bewaart niets)
// Bestand: JSON {naam, tekst, datum?, bewaar} tot 3 MB (doorgeefluik én pod); bewaar:false = proef zonder schrijven. Audit: alleen route + aantallen.
// Vaultpagina's 20_Prive/Financien/Beleggen/Beleggingsplan.md en Dagboek.md via vault-veilig (de databank is de bron).
const BELEGGEN_DB = process.env.BELEGGEN_DB || '/opt/data/beleggen/beleggen.sqlite';
const beleggenApp = (function () {
  const p = path.join(__dirname, 'beleggen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ dbPad: BELEGGEN_DB, vaultSchrijf: function (rel, tekst) { VV().schrijf(path.join(VAULT, rel), tekst); }, bankStortingen: beleggenBankStortingen }); }
  catch (e) { logError('beleggen', new Error('laden faalde')); return null; }
})();
// wv3758 (besluitenpagina nr 912 = L12): stortingen naar en opnames van DEGIRO uit de bank-lezer, alleen lezen (zelfde poort als vastgoed.js,
// wv3102): geboekte EUR-posten met tegenpartij flatex/degiro op eigen rekeningen (niet POT, niet extern). Storting = negatieve post. Fout = null.
function beleggenBankStortingen() {
  const pad = path.join(process.env.BANK_DIR || '/opt/data/bank', 'transacties.sqlite');
  if (!fs.existsSync(pad)) return null;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(pad, { readOnly: true });
    return db.prepare(`SELECT t.datum AS datum, t.bedrag AS bedrag FROM transacties t JOIN rekeningen r ON r.rek = t.rek WHERE t.status = 'booked' AND t.vervangen_door IS NULL
      AND coalesce(r.eigenaar, '') NOT IN ('POT', 'extern') AND coalesce(t.valuta, 'EUR') = 'EUR' AND t.datum IS NOT NULL
      AND (lower(coalesce(t.tegenpartij, '')) LIKE '%flatex%' OR lower(coalesce(t.tegenpartij, '')) LIKE '%degiro%') ORDER BY t.datum LIMIT 2000`).all()
      .map(function (r) { return { datum: String(r.datum).slice(0, 10), cent: Math.round(Number(r.bedrag) * 100) }; }).filter(function (r) { return Number.isInteger(r.cent) && r.cent !== 0; });
  } catch (e) { return null; }
  finally { try { if (db) db.close(); } catch (e) { /* al dicht */ } }
}
async function appBeleggen(req, res, a, route, d) {
  if (!beleggenApp) return appWeiger(res, 404, 'Beleggen zit niet in deze versie van de pod', 'beleggen ontbreekt');
  if (!appTeller('beleggen', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens beleggen');
  const post = route.indexOf('POST ') === 0;
  const leest = route === 'POST /app/beleggen/past';   // wv3755: "Past dit?" rekent alleen (bewaart niets): telt niet als schrijven
  if (post && !leest && !appTeller('beleggen-schrijf', 200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens beleggen-schrijf');
  let u;
  try { u = beleggenApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('beleggen', new Error('route faalde')); return appWeiger(res, 503, 'Beleggen is nu niet te lezen; probeer het zo opnieuw', 'beleggen fout'); }   // geen inhoud in de log
  if (u.status === 200 && (!post || leest)) res._app.stil = true; else res._app.reden = String(u.reden || 'beleggen').slice(0, 80);
  return appStuur(res, u.status, u.body);
}
// wv3993: Strateeg (fictief geld) — zelfde poort en tellers als Beleggen; GET stil, POST stand telt als schrijven
async function appStrateeg(req, res, a, route, d) {
  if (!S.strateegApp) return appWeiger(res, 404, 'de Strateeg zit niet in deze versie van de pod', 'strateeg ontbreekt');
  if (!appTeller('beleggen', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens beleggen');
  const post = req.method === 'POST';
  if (post && !appTeller('beleggen-schrijf', 200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens beleggen-schrijf');
  let u;
  if (route === 'POST /app/beleggen/strateeg/idee') {   // wv4012: Davids idee voor het Ideeënboek (alleen opslaan; het uitzoeken loopt los)
    if (!S.ideeenApp) return appWeiger(res, 404, 'het Ideeënboek zit niet in deze versie van de pod', 'ideeen ontbreekt');
    if (!appTeller('strateeg-idee', 10, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens strateeg-idee');
    try { u = S.ideeenApp.idee(d || {}); } catch (e) { logError('strateeg-ideeen', new Error('idee faalde')); return appWeiger(res, 503, 'het idee kon nu niet worden opgeslagen; probeer het zo opnieuw', 'ideeen fout'); }
    res._app.reden = String(u.reden || 'idee').slice(0, 80);
    return appStuur(res, u.status, u.body);
  }
  try { u = S.strateegApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('strateeg', new Error('route faalde')); return appWeiger(res, 503, 'de Strateeg is nu niet te lezen; probeer het zo opnieuw', 'strateeg fout'); }
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'strateeg').slice(0, 80);
  if (u.status === 200 && !post && route === 'GET /app/beleggen/strateeg' && u.body && typeof u.body === 'object') {   // wv4002: vijfde boek Segment erbij
    try { u.body.segment = S.segmentApp ? S.segmentApp.overzicht() : null; } catch (e) { u.body.segment = null; logError('strateeg-segment', new Error('overzicht faalde')); }
    try { u.body.ideeen = S.ideeenApp ? S.ideeenApp.overzicht() : null; } catch (e) { u.body.ideeen = null; logError('strateeg-ideeen', new Error('overzicht faalde')); }   // wv4012
  }
  return appStuur(res, u.status, u.body);
}
// wv3757 (besluit nr 910 / L10, David Ja 21-11 13:19 met vingerafdruk): Beleggen voor Financiën › Vermogen (beleggen.js voorFinancien: waarde van
// vandaag, per maandeinde en de peilwaarden; alleen lezen). Gaat via stdin naar de bank-lezer (financien-overzicht vermogenPunt, financien-vermogen
// verloop). Geen databank of een fout = zonder Beleggen (Financiën werkt gewoon door). Geen bedragen in de log.
function beleggenVoorFin() {
  if (!beleggenApp || typeof beleggenApp.voorFinancien !== 'function') return null;
  try { return beleggenApp.voorFinancien({}); } catch (e) { logError('beleggen-fin', new Error('lezen faalde')); return null; }
}
function beleggenFinInvoer() { const b = beleggenVoorFin(); return b ? { beleggen: b } : {}; }   // zonder Beleggen: dezelfde lege invoer als vóór wv3757
// wv3757: de peilwaarde op 1 januari. Na de ochtendronde (06:40, koersen van de laatste beursdag) van 1 t/m 15 januari zolang hij er niet is;
// één keer vastgelegd, nooit overschreven (beleggen.js peilTik). Log: alleen datum, volledig en het aantal markeringen.
function beleggenPeilTik() {
  if (!beleggenApp || typeof beleggenApp.peilTik !== 'function') return;
  try {
    const k = ovisAms();
    if (k.uur * 60 + k.min < 6 * 60 + 40) return;
    const p = beleggenApp.peilTik(k.datum);
    if (p && p.nieuw) schrijfLog(S.nu() + ' beleggen-peil ' + velden({ peildatum: p.peil.peildatum, volledig: p.peil.volledig, markeringen: p.peil.markering.length }));
  } catch (e) { logError('beleggen-peil', new Error('peil faalde')); }
}
function beleggenInfo() {
  if (!beleggenApp) return { aan: false };
  let i;
  try { i = beleggenApp.info(); } catch (e) { return { aan: true, fout: true }; }
  if (S.beleggenNieuws) { try { i.weekbericht = S.beleggenNieuws.info(); } catch (e) { i.weekbericht = { aan: true, fout: true }; } }
  if (S.beleggenMail) { try { i.mail = S.beleggenMail.info(); } catch (e) { i.mail = { aan: true, fout: true }; } }
  return i;
}
  return { appBeleggen, appStrateeg, beleggenApp, beleggenFinInvoer, beleggenInfo, beleggenPeilTik };
};
