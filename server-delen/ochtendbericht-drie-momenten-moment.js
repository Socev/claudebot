'use strict';
// server-delen/ochtendbericht-drie-momenten-moment.js — uit server.js geknipt (regels 25226–25260 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { BRIEFING_VROEG_RE, KLOKKEN_DIR, SERVER_ECHT, appBriefingLaad, appSbRpc, berichtIntern, fs, logError, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv4207 (besluitenpagina nr 499 = 3C199, David Ja 25-11-2026 22:09): ochtendbericht in drie momenten, moment 3 'ter plekke' ──
// Bij aankomst op Tolgaarde of Groenhouten (ma–vr 07:00–11:59) één kaart in het hoofdgesprek met wat op déze praktijk vandaag speelt
// (rubriek + praktijkpunten uit de briefing van vandaag) en wie er werkt (artsenrooster). Logica en waarom in aankomst-kaart.js;
// ontwerp + Codex-ontwerpreview mk-scripts/wv4207/ontwerp.md. Eigen klok elke 2 min (echte pod, rol primair). Uit zonder uitrol:
// {"uit": true} in klokken/aankomst-kaart.json. Bezorgen via berichtIntern (bron aankomst, soort dag = met seintje, sleutel per dag).
const aankomstKaart = (function () {
  const p = path.join(__dirname, 'aankomst-kaart.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ staatPad: path.join(KLOKKEN_DIR, 'aankomst-kaart.json'),
      locatie: function () { return appSbRpc('sb_app_locatie', {}); },
      rooster: function (d) { return appSbRpc('sb_kalender_tijdlijn', { p_van: d, p_tot: d }, 20000); },
      // de briefing van vandaag zoals de app hem toont (vroege versie + aanvulling samen); compleet = het 07:00-deel staat er
      briefing: async function () {
        const b = await appBriefingLaad();
        if (!b || !b.tekst) return null;
        return { dag: b.dag, tekst: b.tekst, compleet: (b.delen || 1) > 1 || !BRIEFING_VROEG_RE.test(b.tekst) };
      },
      melden: async function (tekst, sl) {
        const r = await berichtIntern({ kanaal: 'hoofd', bron: 'aankomst', klasse: 'normaal', soort: 'dag', tekst: tekst, sleutel: sl });
        if (!r || r.status !== 200) throw new Error('bericht niet bezorgd (' + (r && r.status) + ')');
      },
      log: function (o) { schrijfLog(S.nu() + ' aankomst ' + velden(o)); } });
  } catch (e) { logError('aankomst-kaart', e); return null; }
})();
function aankomstInfo() { if (!aankomstKaart) return { aan: false }; try { return aankomstKaart.info(); } catch (e) { return { aan: true, fout: true }; } }
let aankomstBezig = false;
async function aankomstTik() {
  if (!aankomstKaart || !SERVER_ECHT || !rolPrimair() || aankomstBezig) return;
  aankomstBezig = true;
  try { await aankomstKaart.tik(); }
  catch (e) { logError('aankomst-kaart', e); }
  finally { aankomstBezig = false; }
}
if (aankomstKaart && SERVER_ECHT) { setInterval(function () { aankomstTik(); }, 2 * 60000).unref(); }
  return { aankomstInfo };
};
