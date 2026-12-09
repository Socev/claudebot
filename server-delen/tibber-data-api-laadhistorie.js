'use strict';
// server-delen/tibber-data-api-laadhistorie.js — uit server.js geknipt (regels 30162–30201 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, logError, path, sbBeheerKan, sbBeheerQuery, serverPad, serverProefDeel, tibberUurLees } = S;
// ── wv2625: Tibber Data API — laadhistorie per auto UIT sinds 22-11-2026 (wv3930); hier blijft het Tibber-blok ─────────────────────
// WAAROM UIT. De Data API-koppeling (wv2625, 7-11-2026) leverde sinds de start 0 datapunten (beide auto's bieden geen historie), terwijl
// elke ochtend een eenmalig refresh token werd gewisseld. David 22-11-2026 18:18 (besluitenpagina nr 119 = 2C19): Ja, uit. tibber-data.js,
// de terugkeer /tibber/terug, de ochtendronde en de opdrachten link|ronde|apparaten|stand zijn weg. Opnieuw nodig: git-historie vóór wv3930.
// WAT BLIJFT. TIBBER_DIR (tibber.sqlite: woning, verbruik, prijs), tibberMgmt (kluis via de Management-API; ook Homey, AH, Vastgoed),
// tibberBoxRij en de uurronde (wv2707, tibber-uur.js, sleutel tibber_lezen) met POST /smal/tibber {opdracht: uur}.
const TIBBER_DIR = typeof serverPad === 'function' ? serverPad('tibber_dir', process.env.TIBBER_DIR, '/opt/data/tibber', serverProefDeel('tibber')) : (process.env.TIBBER_DIR || '/opt/data/tibber');   // proef: wegwerpmap
async function tibberMgmt(query) {
  if (!sbBeheerKan()) throw new Error('kluistoegang ontbreekt op de pod');
  const r = await sbBeheerQuery(query, { ua: 'socev-tibber/1', ms: 20000 });
  // het antwoord van een fout kan de query (met het token) citeren: alleen de status
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('kluis gaf geen rijen');
  return j;
}
function tibberInfo() {
  const u = tibberUurLees();
  return { laadhistorie: 'uit sinds 22-11-2026 (wv3930)',
    uur: u ? { tijd: u.eind || null, ok: u.ok === true, reden: u.reden || undefined, laatste_uur: u.laatste_uur || null, laatste_ok: u.laatste_ok || null } : null };   // wv2707
}
// Eén box-rij per reden per dag (stilte is de default). Tekst van de pod zelf; geen token, code of state.
function tibberBoxRij(reden, tekst) {
  try {
    const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const t = VV().lees(pad);
    const kenmerk = 'tibber-' + reden + '-' + dag;
    if (t.indexOf(kenmerk) >= 0) return;
    const eerste = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/.exec(t);
    if (!eerste) return;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const voorstel = reden === 'uur' ? 'kluisregel `tibber_lezen` nagaan (bestaat, niet ingetrokken op developer.tibber.com), api.log `tibber-uur` en `/opt/data/tibber/uur.json` lezen; daarna `POST /smal/tibber {opdracht: uur}` (API_SECRET).'
      : 'api.log `tibber-uur` nalopen.';
    const rij = '\n## [direct] ' + tijd + ' — Tibber-uurdata: ' + String(tekst || reden).replace(/[\r\n]+/g, ' ').slice(0, 90) + ' (pod, automatisch)\n' +
      '- status: open\n- van: pod tibber-uur (server.js, wv2707; hooguit 1× per dag per reden; kenmerk ' + kenmerk + ')\n' +
      '- gevolg als er niets gebeurt: ' + 'het uurverbruik en de lopende maand (Financiën › Stroom) blijven op de oude stand' + '; de data tot nu blijft lokaal staan.\n- voorstel: ' + voorstel + '\n';
    VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index));
  } catch (e) { logError('tibber-box', e); }
}
  return { TIBBER_DIR, tibberBoxRij, tibberInfo, tibberMgmt };
};
