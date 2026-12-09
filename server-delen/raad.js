'use strict';
// server-delen/raad.js — uit server.js geknipt (regels 27019–27054 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { RAAD_DIR, SERVER_ECHT, fs, harvesterClaude, logError, openaiHulp, path, raadForum, rolPrimair, schrijfLog, vaultzoek, vaultzoekRonde } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── einde wv4201 forum-teller ──
const raad = (function () {
  const p = path.join(__dirname, 'raad.js');
  if (!fs.existsSync(p) || process.env.RAAD_UIT === '1') return null;
  try {
    return require(p).maak({ staatPad: path.join(RAAD_DIR, 'staat.json'), fout: logError, log: function (t) { schrijfLog(S.nu() + ' ' + t); },
      claude: harvesterClaude,
      openai: function (v) { return openaiHulp ? openaiHulp.vraag(v) : Promise.resolve({ ok: false, status: 'openai-hulp ontbreekt' }); },
      vault: function (q) { return vaultzoek ? vaultzoek.zoekBrain(q) : Promise.resolve([]); },
      forum: {
        draden: function (forum) { return raadForum('GET', 'draden?forum=' + encodeURIComponent(forum)); },
        draad: function (id) { return raadForum('GET', 'draad/' + encodeURIComponent(id) + '?stil=1'); },
        post: function (id, b) { return raadForum('POST', 'draad/' + encodeURIComponent(id) + '/bericht', b); },
        nieuw: function (b) { return raadForum('POST', 'draad', b); },
      } });
  } catch (e) { logError('raad', e); return null; }
})();
async function raadTik() {
  if (!raad || !SERVER_ECHT || !rolPrimair()) return;
  try { await raad.tik(); } catch (e) { logError('raad-tik', e); }
}
if (raad && SERVER_ECHT) { setTimeout(function () { raadTik(); }, 90000).unref(); setInterval(function () { raadTik(); }, 2 * 60000).unref(); }
function raadInfo() {
  if (!raad) return { aan: false };
  try { return raad.health(); } catch (e) { return { aan: true, fout: true }; }
}
function vaultzoekInfo() {
  if (!vaultzoek) return { aan: false };
  const uit = { aan: true, ronde: vaultzoekRonde ? vaultzoekRonde.info() : { aan: false } };
  try {
    const st = JSON.parse(fs.readFileSync('/opt/data/scripts-staat/vaultzoek/stand.json', 'utf8'));
    uit.stand = { eind: st.eind, ingebed: st.ingebed, zonder_vector: st.zonder_vector, brokken: st.db_brokken, bestanden: st.db_bestanden,
      neurons_vandaag_utc: st.neurons_vandaag_utc, stop: st.stop, met_mail: st.met_mail };
  } catch (e) { uit.stand = null; }
  return uit;
}
  return { raad, raadInfo, vaultzoekInfo };
};
