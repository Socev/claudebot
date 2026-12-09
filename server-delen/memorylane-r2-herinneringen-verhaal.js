'use strict';
// server-delen/memorylane-r2-herinneringen-verhaal.js — uit server.js geknipt (regels 24276–24339 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HERINNERINGEN_DIR, HERINNERINGEN_MOD, SERVER_ECHT, VAULT, VV, fs, herinneringen, intake, logError, onderhoud, ovisAms, ovisBoxRij, path, pdfSdk, pdfSleutel, rolPrimair, scansnap, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): memorylaneDelen, nu
// ── MemoryLane R2 (wv2118, 31-10-2026; Davids Ja 31-10 20:05): herinneringen-verhaal.js — per opname met een notitie één aanroep van de
// Claude-API zonder tools (vast schema), citaattoets in code, verhaalpagina's in 20_Prive/Herinneringen/Verhalen, voorstellen voor personen
// en voorval in <HERINNERINGEN_DIR>/register.sqlite (nooit vanzelf gekoppeld), index.md. Sleutel: die van de PDF-lezer (anthropic_api_key_pdf,
// niet op de witte lijst, via pdfSleutel; geen nieuwe credential). Davids geboortedatum (als gegeven, voor "toen ik tien was") uit de
// frontmatter van zijn stamboompagina. Uit: bestand <HERINNERINGEN_DIR>/verhaal-uit. Ontbreekt de module (terugrol): ramble.verhaal.module=false.
const HERINNERING_GEBOREN_PAD = '20_Prive/Familie/Stamboom/David Schaap (1984).md';
let herinneringGeborenCache = null;
function herinneringGeboren() {
  if (herinneringGeborenCache && Date.now() - herinneringGeborenCache.op < 3600000) return herinneringGeborenCache.w;
  let w = null;
  try { const t = VV().lees(path.join(VAULT, HERINNERING_GEBOREN_PAD), 'utf8'); const m = /^---\n[\s\S]*?^geboren:\s*"?(\d{4}-\d{2}-\d{2})"?\s*$[\s\S]*?^---$/m.exec(t); w = m ? m[1] : null; } catch (e) { w = null; }
  herinneringGeborenCache = { op: Date.now(), w: w };
  return w;
}
const herinneringenVerhaal = (function () {
  const p = path.join(__dirname, 'herinneringen-verhaal.js');
  if (!herinneringen || !HERINNERINGEN_MOD || !fs.existsSync(p)) return null;
  try {
    return require(p).maak({ db: intake._db, dir: HERINNERINGEN_DIR, vault: VAULT, vv: VV(), sleutel: pdfSleutel, sdk: pdfSdk, geboren: herinneringGeboren,
      categorieen: HERINNERINGEN_MOD.CATEGORIEEN, metCatRegels: HERINNERINGEN_MOD._metCatRegels,
      onderhoudAan: function () { return onderhoud.stand().aan === true; }, nachtgrendel: function () { return ovisAms().uur === 1; },
      primair: function () { return rolPrimair(); }, box: function (t) { ovisBoxRij(t); }, fout: logError,
      // wv2180: Davids eigen aanvullingen en correcties (memorylane-delen.js; pas na het laden bereikbaar, tot dan "niet bekend")
      davidStukken: function (rid) { try { return S.memorylaneDelen ? S.memorylaneDelen.davidStukken(rid) : null; } catch (e) { return null; } } });
  } catch (e) { logError('herinneringen-verhaal', e); return null; }
})();
function herinneringenVerhaalInfo() { if (!herinneringenVerhaal) return { module: false }; try { return Object.assign({ module: true }, herinneringenVerhaal.info()); } catch (e) { return { fout: true }; } }
let herinneringenVerhaalLoopt = false;
async function herinneringenVerhaalTik() {
  if (!herinneringenVerhaal || herinneringenVerhaalLoopt) return;
  herinneringenVerhaalLoopt = true;
  try {
    const u = await herinneringenVerhaal.tik();
    if (u && (u.verhalen || u.twijfel || u.geen || u.antwoord_fout || u.categorie || u.fout || u.dienst || u.plafond))
      schrijfLog(S.nu() + ' ramble-verhaal ' + velden({ verhalen: u.verhalen || 0, twijfel: u.twijfel || 0, geen: u.geen || 0, voorstellen: u.voorstellen || 0,
        antwoord_fout: u.antwoord_fout || 0, categorie: u.categorie || 0, dienst: u.dienst || '', plafond: u.plafond || '', fout: u.fout || 0 }));
  } catch (e) { logError('herinneringen-verhaal-tik', e); }
  finally { herinneringenVerhaalLoopt = false; }
}
if (herinneringenVerhaal && SERVER_ECHT) { setTimeout(function () { herinneringenVerhaalTik(); }, 150000).unref(); setInterval(function () { herinneringenVerhaalTik(); }, 60000).unref(); }
let herinneringenFoutLog = 0;
async function herinneringenTik() {
  if (!herinneringen) return;
  try {
    const u = await herinneringen.tik();
    if (!u) return;
    const f = (u.fout || 0) + (u.whisper_fout || 0) + (u.intake_fout || 0) + (u.notitie_fout || 0);
    const iets = u.uitgeschreven || u.intake || u.notities || u.kaarten || u.onvolledig || u.offsite;
    // alleen fouten: hooguit één logregel per uur (een vastgelopen opname schreef anders elke minuut; Opus-review KAN 10)
    if (iets || (f && Date.now() - herinneringenFoutLog > 3600000)) {
      if (!iets) herinneringenFoutLog = Date.now();
      schrijfLog(S.nu() + ' ramble ' + velden({ uitgeschreven: u.uitgeschreven || 0, intake: u.intake || 0, notities: u.notities || 0, kaarten: u.kaarten || 0, onvolledig: u.onvolledig || 0, offsite: u.offsite || 0, fout: f }));
    }
  }
  catch (e) { logError('herinneringen-tik', e); }
}
if (herinneringen && SERVER_ECHT) { setTimeout(function () { herinneringenTik(); }, 90000).unref(); setInterval(function () { herinneringenTik(); }, 60000).unref(); }
function scansnapInfo() { if (!scansnap) return { aan: false, module: false }; try { return scansnap.info(); } catch (e) { return { fout: true }; } }
async function scansnapTik() {
  if (!scansnap || !rolPrimair()) return;
  try { const u = await scansnap.tik(); if (u && (u.opgehaald || u.kaarten || u.fout)) schrijfLog(S.nu() + ' scansnap ' + velden({ opgehaald: u.opgehaald || 0, verplaatst: u.verplaatst || 0, kaarten: u.kaarten || 0, model: u.model || 0, fout: u.fout || 0 })); }
  catch (e) { logError('scansnap-tik', e); }
}
if (scansnap && SERVER_ECHT) { setTimeout(function () { scansnapTik(); }, 180000).unref(); setInterval(function () { scansnapTik(); }, 15 * 60000).unref(); }
  return { herinneringenVerhaal, herinneringenVerhaalInfo, scansnapInfo };
};
