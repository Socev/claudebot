'use strict';
// server-delen/ovis-nza-fase-wachter.js — uit server.js geknipt (regels 28055–28089 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, SERVER_ECHT, fs, logError, onderhoud, ovisAms, ovisLoopt, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── OVIS NZa fase 2: de wachter (wv3113, 15-11-2026; plan § 2 "Versheid" en § 4 fase 2; Davids Ja 15-11 09:44) ──
// Eén ronde per dag zonder taalmodel: mk-scripts/ovis-nza/wachter.py ronde (PUC-sectorlijst huisartsenzorg, CBb-uitspraken, nza.nl-nieuws,
// VPH/InEen, Tweede Kamer). Nieuwe openbare stukken van NZa en CBb komen in de bibliotheek en de index; nieuws en Kamerstukken alleen als
// titel + link (wacht/scherm.json → Nieuw op het scherm). Melding aan David alleen bij een nieuwe tariefbeschikking/beleidsregel
// huisartsenzorg, een beslissing op bezwaar of een uitspraak van het CBb (één bericht per dag, nooit twee keer; dat doet het script).
// Klok: elke 5 min (echte pod, rol primair); werk alleen 07:50–09:49 en eenmaal per datum (2 pogingen bij exit ≠ 0); niet tijdens de
// onderhoudsstand of een OVIS-ronde (het script schrijft in de vault). Via socev-run met hartslag ovis-nza-wachter (drempel 36 u): een
// mislukte ronde geeft box-rij + bericht van het vangnet; een falende bron (exit 3) meldt het script zelf één keer in de box.
const nzaWachter = (function () {
  const p = path.join(__dirname, 'sb2-nacht.js');
  const script = '/opt/data/mk-scripts/ovis-nza/wachter.py';
  if (!fs.existsSync(p) || !fs.existsSync(script)) return null;
  try {
    const m = require(p);
    return typeof m.maakDagRonde === 'function' ? m.maakDagRonde({ naam: 'ovis-nza-wachter', hartslag: 'ovis-nza-wachter',
      staatBestand: path.join(KLOKKEN_DIR, 'ovis-nza-wachter.json'), maxMin: 25, pogingen: 2,
      venster: { van: [7, 50], tot: [9, 50] }, socevRun: '/opt/data/scripts/huidig/bin/socev-run', env: process.env,
      argv: ['python3', '-I', script, 'ronde'] }) : null;
  } catch (e) { logError('nza-wachter', new Error('laden faalde')); return null; }
})();
// wv3473/wv3483 (Fable-review NZa H1, 20-11-2026): de wachter week voor ELKE OVIS-tik (ovisLoopt.nu niet leeg). ovisTik en deze tik zijn
// allebei setInterval 5 min vanaf dezelfde start en Node vuurt gelijke timers in volgorde van zetten: de OVIS-tik zette ovisLoopt.nu dus
// telkens net vóór deze tik (0 van 20 door in de nabootsing; sinds 15-11 geen enkele klokronde). Nu, zoals de andere dagrondes
// (sb2ZoekKlokTik): alleen wijken voor de onderhoudsstand, de OVIS-nachtronde en de Bibliothecaris. De dagcompilatie (ovisLoopt.nu 'dag'/
// 'kaarten'/'tik') leest de vault alleen en schrijft naar de databank; wachter.py schrijft nieuwe bestanden atomair (vault_veilig.schrijf,
// tmp + rename) en de box met één append: samenlopen geeft geen half bestand. Toets: test/nza-wachter-klok.sh.
function nzaWachterMag(stand, loopt) { return !stand.aan && loopt !== 'nacht' && loopt !== 'bibliothecaris'; }
async function nzaWachterTik() {
  if (!nzaWachter || !SERVER_ECHT || !rolPrimair()) return;
  try {
    const u = await nzaWachter.tik({ ams: ovisAms(), mag: function () { return nzaWachterMag(onderhoud.stand(), typeof ovisLoopt !== 'undefined' ? ovisLoopt.nu : null); } });
    if (u) schrijfLog(S.nu() + ' nza-wachter ' + velden({ exit: u.exit, ms: u.ms }));
  } catch (e) { logError('nza-wachter-tik', new Error('tik faalde')); }
}
if (nzaWachter && SERVER_ECHT) { setInterval(function () { nzaWachterTik(); }, 5 * 60000).unref(); }
  return { nzaWachter };
};
