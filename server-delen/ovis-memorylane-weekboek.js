'use strict';
// server-delen/ovis-memorylane-weekboek.js — uit server.js geknipt (regels 27561–27599 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HERINNERINGEN_DIR, SERVER_ECHT, appSbRpc, fs, harvesterClaude, immichMl, intake, logError, loketMeld, memorylaneDelen, memorylaneDelenTik, ovisBoxRij, path, rolPrimair, schrijfLog, tripper, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── OVIS MemoryLane Weekboek ── wv4131 (besluitenpagina nr 190 = 2C90, David Ja 25-11-2026): het Weekboek van MemoryLane. Logica en waarom in memorylane-weekboek.js;
// hier de io. Zondag nachtketenstap ml-weekboek (vóór apps-editie); GET/POST /app/memorylane/weekboek(/antwoord); koppel() elke 5 min.
// Afleveringen in HERINNERINGEN_DIR/weekboek (700/600). Geen stemaanroep bij het maken; log alleen weeknummer en aantallen.
const mlWeekboek = (function () {
  const p = path.join(__dirname, 'memorylane-weekboek.js');
  if (!fs.existsSync(p) || !memorylaneDelen) return null;
  try {
    return require(p).maak({ dir: path.join(HERINNERINGEN_DIR, 'weekboek'),
      lijst: async function () { const u = memorylaneDelen.lijst({ toon: false }); if (!u || u.status !== 200) throw new Error('lijst ' + (u && u.status)); return u.body.herinneringen; },
      verhaal: async function (hid) { const u = memorylaneDelen.detail(hid, { toon: false }); return u && u.status === 200 && u.body.herinnering.verhaal ? String(u.body.herinnering.verhaal.tekst || '') : null; },
      agenda: function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }, 20000); },
      reizen: async function () { if (!tripper) return []; const u = tripper.lijst(); return u && u.status === 200 ? u.body.reizen : []; },
      // foto's per dag (lokale dag) uit Immich; alleen aantallen
      fotos: async function (van, tot) {
        if (!immichMl) return {};
        const uit = {}, maanden = Array.from(new Set([van.slice(0, 7), tot.slice(0, 7)]));
        for (const mnd of maanden) {
          const r = await immichMl.verzoek('GET', '/api/timeline/bucket', { timeBucket: mnd + '-01', order: 'desc', visibility: 'timeline' });
          const t = r && Array.isArray(r.fileCreatedAt) ? r.fileCreatedAt : [], off = r && Array.isArray(r.localOffsetHours) ? r.localOffsetHours : [];
          t.forEach(function (x, i) { const ms = Date.parse(x); if (!Number.isFinite(ms)) return; const d = new Date(ms + (Number(off[i]) || 0) * 3600000).toISOString().slice(0, 10); if (d >= van && d <= tot) uit[d] = (uit[d] || 0) + 1; });
        }
        return uit;
      },
      claude: harvesterClaude,
      opnameHid: function (rid) { try { const r = intake._db.prepare("select hid from ml_herinnering where soort = 'opname' and ref = ? and status = 'actief'").get(rid); return r ? r.hid : null; } catch (e) { return null; } },
      wanneer: function (hid, d) { return memorylaneDelen.wanneer(hid, d); },
      naamgeving: function (hid, t) { return memorylaneDelen.naamgeving(hid, t); },
      loket: function (m) { return loketMeld(m); },
      box: function (t) { ovisBoxRij(t); },
      log: function (o) { schrijfLog(S.nu() + ' ml-weekboek ' + velden(o)); } });
  } catch (e) { logError('ml-weekboek', e); return null; }
})();
function mlWeekboekInfo() { if (!mlWeekboek) return { aan: false }; try { return Object.assign({ aan: true }, mlWeekboek.info()); } catch (e) { return { aan: true, fout: true }; } }
if (mlWeekboek && SERVER_ECHT) {
  setInterval(function () {
    if (!rolPrimair()) return;
    try { if (mlWeekboek.koppel()) memorylaneDelenTik(); } catch (e) { logError('ml-weekboek-koppel', e); }
  }, 5 * 60000).unref();
}
  return { mlWeekboek, mlWeekboekInfo };
};
