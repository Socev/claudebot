'use strict';
// server-delen/zoeken-betekenis-eigen-databank.js — uit server.js geknipt (regels 26952–26981 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, SERVER_ECHT, fs, lessenVector, logError, ovisAms, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Zoeken op betekenis in de eigen databank (wv3295; ontwerp vault 01_Ontwikkeling/Zoeken op betekenis in eigen databank (ontwerp 19-11-2026).md) ──
// WAAROM. Cloudflare AI Search (instantie vault) gaat 1-12-2026 factureren (schatting $225,83/mnd, vrijwel alles herinlezen, 0 zoekvragen in
// 2 weken); David JA 18-11 09:55 (548baeb0): naar onze eigen databank. vaultzoek.js zoekt (alleen lezen, schema vaultzoek: pgvector + tekst);
// vaultzoek-index.py vult de index elke nacht 02:10–04:49 via socev-run (hartslag vaultzoek, 36 u), met alleen nieuwe brokken in een
// dagbudget aan Workers AI-neurons (gratis tegoed). Vraag inbedden = lessenVector (zelfde model bge-m3 als de index).
const vaultzoek = (function () {
  const p = path.join(__dirname, 'vaultzoek.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ vector: lessenVector, fout: logError }); } catch (e) { logError('vaultzoek', e); return null; }
})();
const vaultzoekRonde = (function () {
  const p = path.join(__dirname, 'sb2-nacht.js'), script = path.join(__dirname, 'vaultzoek-index.py');
  if (!fs.existsSync(p) || !fs.existsSync(script)) return null;
  try {
    const m = require(p);
    return typeof m.maakDagRonde === 'function' ? m.maakDagRonde({ naam: 'vaultzoek', hartslag: 'vaultzoek', staatBestand: path.join(KLOKKEN_DIR, 'vaultzoek.json'),
      maxMin: 45, pogingen: 2, venster: { van: [2, 10], tot: [4, 50] }, socevRun: '/opt/data/scripts/huidig/bin/socev-run', env: process.env,
      // wv3363 (25-11-2026): ook het mailarchief (30_Conversaties/Mail); kan sinds vaultzoek zonder rijen in de nachtdump zit
      // (pgdump-offsite.sh --exclude-table-data, rijhash-v2). Vult binnen het dagbudget; mail komt in de volgorde als laatste.
      argv: ['python3', '-I', script, 'ronde', '--max-min', '40', '--met-mail'] }) : null;
  } catch (e) { logError('vaultzoek-ronde', e); return null; }
})();
async function vaultzoekTik() {
  if (!vaultzoekRonde || !SERVER_ECHT || !rolPrimair()) return;
  try {
    const u = await vaultzoekRonde.tik({ ams: ovisAms() });
    if (u) schrijfLog(S.nu() + ' vaultzoek ' + velden({ exit: u.exit, ms: u.ms }));
  } catch (e) { logError('vaultzoek-tik', e); }
}
if (vaultzoekRonde && SERVER_ECHT) { setInterval(function () { vaultzoekTik(); }, 5 * 60000).unref(); }
  return { vaultzoek, vaultzoekRonde };
};
