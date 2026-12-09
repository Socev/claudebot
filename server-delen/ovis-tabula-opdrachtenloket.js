'use strict';
// server-delen/ovis-tabula-opdrachtenloket.js — uit server.js geknipt (regels 28391–28500 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_ACTIE_STATE_TABEL, SERVER_ECHT, VAULT, appBsnMasker, appN8nRijen, appSbRpc, appSleutelMasker, fs, intake, intakeLiveBron, intakeRouterHaal, logError, path, pdfSdk, pdfSleutel, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel, vaultzoek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── OVIS Tabula-opdrachtenloket (wv3299, 18-11-2026; Davids Ja 18-11 15:02, vraag-id 7687f5a0) ──
// tabula-loket.js haalt opdrachten van Davids kladblok op bij het loket tabula.socev.dev (open lijn + vangnet-GET, alleen uitgaand) en legt het
// antwoord terug. Hier alleen de koppeling: podcode (kluis tabula_pod_code; alleen de SHA-256 staat in D1 ovis-tabula), de Anthropic-sleutel
// van de pdf-lezer (pdfSleutel, nooit in env of bij een kind), de SDK, de Steekwoordenlijst en 'brain' via OVIS Intake (tabula@1, app:tabula,
// alleen met intake/router.json live › app:tabula). Schakelaar TABULA_DIR/tabula.json {"aan": true}; alleen op de primaire kant.
// Bouwinstructie: vault "01_Ontwikkeling/OVIS Tabula - opdrachtenloket, podkant (bouwinstructie voor de machinekamer, 18-11-2026).md".
const TABULA_DIR = serverPad('tabula', process.env.TABULA_DIR, '/opt/data/tabula', serverProefDeel('tabula'));
const TABULA_CODE_NAAM = 'tabula_pod_code';
let tabulaCodeCache = null;   // { w, tot }; alleen in het geheugen
async function tabulaCode() {
  if (process.env.TABULA_TOETS_CODE && !SERVER_ECHT) return process.env.TABULA_TOETS_CODE;   // alleen de toets (nep-loket op 127.0.0.1)
  if (tabulaCodeCache && Date.now() < tabulaCodeCache.tot) return tabulaCodeCache.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + TABULA_CODE_NAAM + "'", { ua: 'socev-tabula/1', ms: 20000 });
  if (!r || !r.ok) { if (r) await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + (r ? r.status : 'geen antwoord')); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  tabulaCodeCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return tabulaCodeCache.w;
}
function tabulaWacht(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
// wv4237 (besluit L55, David Ja 25-11): '?? vraag' in Tabula. Zoeken op betekenis in de eigen index (vaultzoek, alleen lezen); hooguit 16
// brokken, een pagina die er niet meer is valt weg (lstat, geen symlink), elke tekst door de vaste maskers (sleutels + BSN) vóór het model.
// Kiezen, omhullen, de modelvraag en de bronregel staan in tabula-loket.js (kiesBronnen/metBronnen). Geen inhoud in log of /health.
async function tabulaZoek(vraag) {
  if (typeof vaultzoek === 'undefined' || !vaultzoek) return null;
  const r = await vaultzoek.rauw(vraag, 16);
  const uit = [];
  for (const x of (r && Array.isArray(r.rijen) ? r.rijen : [])) {
    const pad = String(x.pad || '');
    if (!pad || pad.startsWith('/') || pad.split('/').indexOf('..') >= 0) continue;
    try { if (!fs.lstatSync(path.join(VAULT, pad)).isFile()) continue; } catch (e) { continue; }
    uit.push({ pad: pad, kop: appSleutelMasker(appBsnMasker(String(x.kop || ''))), tekst: appSleutelMasker(appBsnMasker(String(x.tekst || ''))),
      score: Number(x.score) || 0, via: x.via });
  }
  return uit;
}
// brain: aanleveren bij OVIS Intake en de router meteen laten kijken; daarna een eerlijke zin over de plek (± 50 s wachten, nooit een verzonnen pad)
async function tabulaBrain(x) {
  const T = require(path.join(__dirname, 'tabula-loket.js'));
  if (!intake || typeof intake.leverIntern !== 'function' || !intakeLiveBron('app:tabula')) return { ok: false, output: 'Stuur naar de Second Brain staat nu uit in OVIS Intake; er is niets opgeslagen.' };
  const geheimen = require(path.join(__dirname, 'brain-web.js')).K.geheimen;
  const pk = T.plekLees(x.plek);   // wv4169: plek uit Tabula ('' = oude Tabula; 'TG!' = plekknop na twijfel)
  const e = T.brainEnvelop(Object.assign({}, x, { plek: pk.plek }), geheimen, Date.now());
  if (e.fout) return { ok: false, output: e.fout };
  let r = null;
  try { r = await intake.leverIntern('tabula', e.env, {}); } catch (err) { logError('tabula-intake', err); r = null; }
  if (!r) return { ok: false, output: 'OVIS Intake nam het blad nu niet aan; probeer het zo nog eens.' };
  if (!r.ok) return { ok: false, output: 'OVIS Intake weigerde het blad (' + String(r.reden || 'onbekend').slice(0, 60) + ').' };
  const id = r.stuk_id, dubbel = r.uitkomst === 'dubbel';
  const ir = intakeRouterHaal();
  let p = ir && id ? ir.plekVan(id) : null, gekozen = false;
  // wv4169: een plekknop (Davids uitdrukkelijke keuze) op een blad dat al in Intake stond zonder plek: dezelfde keuze als Socev › Intake.
  // Een gewone herhaling (keuzelijst, geen knop) laat de twijfel staan (Codex ontwerpreview MOET 1).
  if (dubbel && pk.knop && pk.plek && ir && typeof ir.appKeuze === 'function' && T.dubbelKies(p)) {
    let k = null;
    try { k = await ir.appKeuze({ stuk_id: id, versie: p.versie, keuze: 'bestemming', lens: 'kennis', entiteit: pk.plek }, 'app:tabula'); } catch (err) { logError('tabula-keuze', err); k = null; }
    if (!k || k.status >= 300) return { ok: false, output: 'OVIS Intake nam de plek nu niet aan' + (k && k.j && k.j.fout ? ' (' + String(k.j.fout).slice(0, 120) + ')' : '') + '; probeer het zo nog eens.' };
    gekozen = true; p = ir.plekVan(id);
  }
  const klaar = function (q) { return !!(q && (q.paden.length || ['vastgehouden', 'twijfel', 'bewaard', 'weg'].indexOf(q.staat) >= 0)); };
  const t0 = Date.now();
  while (ir && id && !klaar(p) && Date.now() - t0 < 50000) {
    let u = null;
    try { u = await ir.ronde(); } catch (err) { logError('tabula-router', err); }
    p = ir.plekVan(id);
    if (!klaar(p)) await tabulaWacht(u && u.bezig ? 2000 : 4000);
  }
  return { ok: true, output: T.plekZin(p, dubbel, { knoppen: pk.nieuw, gekozen }) };
}
const tabulaLoket = (function () {
  const p = path.join(__dirname, 'tabula-loket.js');
  if (!fs.existsSync(p)) return null;
  try {
    fs.mkdirSync(TABULA_DIR, { recursive: true, mode: 0o700 });
    return require(p).maak({ dir: TABULA_DIR, basis: SERVER_ECHT ? null : process.env.TABULA_TOETS_BASIS, apiBasis: SERVER_ECHT ? null : process.env.TABULA_TOETS_API,
      fetch: function (u, opt) { return fetch(u, opt); }, WebSocket: globalThis.WebSocket, code: tabulaCode,
      sleutel: SERVER_ECHT || !process.env.TABULA_TOETS_SLEUTEL ? pdfSleutel : function () { return Promise.resolve(process.env.TABULA_TOETS_SLEUTEL); }, sdk: pdfSdk,
      steekPad: path.join(VAULT, '00_Systeem', 'Steekwoordenlijst.md'), brain: tabulaBrain, zoek: tabulaZoek, primair: rolPrimair,
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: function (waar, e) { if (e) logError(waar, e); } });
  } catch (e) { logError('tabula-loket', e); return null; }
})();
function tabulaInfo() {
  if (!tabulaLoket) return { aan: false, module: false };
  let h;
  try { h = tabulaLoket.health(); } catch (e) { h = { fout: true }; }
  try { if (tabulaOverleg) h.overlegblad = tabulaOverleg.health(); } catch (e) { h.overlegblad = { fout: true }; }   // wv4240: alleen tellingen
  return h;
}
if (tabulaLoket && (SERVER_ECHT || process.env.TABULA_TOETS_BASIS)) setTimeout(function () { try { tabulaLoket.start(); } catch (e) { logError('tabula-start', e); } }, SERVER_ECHT ? 20000 : 500).unref();

// wv4240 (besluitenpagina nr 957 = L57, David Ja 25-11-2026 22:25): het overlegblad ligt al klaar. Elke 30 min (primaire kant): begint er
// binnen 24 u een overleg in de agenda (spiegel, alleen lezen), dan zet de pod in Tabula een NIEUW blad met titel, agenda en open
// actiepunten (actie_state, alleen lezen). Worker POST /blad (rol pod) neemt alleen een nieuw blad-id overleg-<dag>-<hash> aan; tweede
// ronde = 409, geen tweede blad. Schakelaar tabula.json "overlegblad": false. Register <TABULA_DIR>/overlegbladen.json (alleen metadata).
const tabulaOverleg = (function () {
  const p = path.join(__dirname, 'tabula-overlegblad.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: TABULA_DIR, vault: VAULT, basis: SERVER_ECHT ? null : process.env.TABULA_TOETS_BASIS,
      fetch: function (u, opt) { return fetch(u, opt); }, code: tabulaCode, primair: rolPrimair,
      tijdlijn: function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }, 20000); },
      acties: function () { return appN8nRijen(APP_ACTIE_STATE_TABEL, { type: 'or', filters: [{ columnName: 'status', condition: 'eq', value: 'open' }, { columnName: 'status', condition: 'eq', value: 'gemeld' }] }, 500); },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: function (waar, e) { if (e) logError(waar, e); } });
  } catch (e) { logError('tabula-overlegblad', e); return null; }
})();
if (tabulaOverleg && SERVER_ECHT) {
  setTimeout(function () { tabulaOverleg.ronde().catch(function (e) { logError('tabula-overlegblad', e); }); }, 90000).unref();
  setInterval(function () { tabulaOverleg.ronde().catch(function (e) { logError('tabula-overlegblad', e); }); }, 30 * 60000).unref();
}
  return { TABULA_DIR, tabulaInfo };
};
