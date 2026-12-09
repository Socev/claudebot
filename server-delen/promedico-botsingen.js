'use strict';
// server-delen/promedico-botsingen.js — uit server.js geknipt (regels 27746–27771 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { NACHTKETEN_DIR, VAULT, VV, appSbRpc, fs, logError, ochtendBufferZet, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Promedico-botsingen (wv3145) ──
// wv3145 (15-11-2026, fase 2 "Agenda-Wachter", bouwplan "Promedico-agenda meelezen" § F2.1): nachtketenstap promedico-botsingen. Rekent
// met promedico-betekenis.js de Promedico-stand (staat.json, alleen-lezend) tegen de Google-spiegel van vannacht (David + Gezin, vandaag
// t/m + 13), schrijft drie pagina's "<week> - botsingen" (alleen labels, tijden, zekerheid; nooit HIS- of Google-tekst) en zet zekere
// botsingen (a patiënt geboekt / b spreekuur open) zelf in één rij ochtend_buffer bron promedico (briefing 07:00: "Overige bron").
// Register nooit-twee-keer: PROMEDICO_AGENDA_DIR/gemeld.json (eerst buffer, dan register). /health.promedico_agenda.botsingen = aantallen.
// wv3881 (fase 2f): de bufferrij bron promedico via de ene schrijver ochtendBufferZet (redactie-loket)
const promedicoBotsingen = (function () {
  const p = path.join(__dirname, 'promedico-botsingen.js');
  if (!fs.existsSync(p)) return null;
  try {
    const dir = process.env.PROMEDICO_AGENDA_DIR || '/opt/data/promedico-agenda';
    return require(p).maak({ vault: VAULT, registerPad: path.join(dir, 'gemeld.json'),
      leesStaat: function () { try { return fs.readFileSync(path.join(dir, 'staat.json'), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
      tijdlijn: function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }, 20000); },
      spiegelStempel: function (datum) {
        try { const s = JSON.parse(fs.readFileSync(path.join(NACHTKETEN_DIR, datum + '.json'), 'utf8')); return s && s.stappen && s.stappen['ovis-agenda'] || null; } catch (e) { return null; }
      },
      bufferZet: function (datum, tekst) { return ochtendBufferZet('promedico', datum, tekst); },
      vv: { lees: function (q) { return VV().lees(q, 'utf8', { max: 400000 }); }, schrijf: function (q, inhoud) { return VV().schrijf(q, inhoud); },
        wegAlsGelijk: function (q, sha) { return VV().wegAlsGelijk(q, sha); } },
      lijst: function (m) { return fs.readdirSync(m); },
      log: function (x) { schrijfLog(S.nu() + ' promedico-botsingen ' + velden(x)); } });
  } catch (e) { logError('promedico-botsingen', e); return null; }
})();
function promedicoBotsingenInfo() { if (!promedicoBotsingen) return { aan: false }; try { return promedicoBotsingen.info(); } catch (e) { return { aan: true, fout: true }; } }
  return { promedicoBotsingen, promedicoBotsingenInfo };
};
