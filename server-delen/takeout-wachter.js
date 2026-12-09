'use strict';
// server-delen/takeout-wachter.js — uit server.js geknipt (regels 25608–25651 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs, path, spawn } = S;
// ── Takeout-wachter (wv3304, fase 3 van vault "01_Ontwikkeling/Takeout naar de NAS - plan (Fable 5.2, 14-11-2026).md" § 3) ──
// Nachtketen-stap: één keer per nacht mk-scripts/takeout-nas/wachter.py (geen taalmodel; waarom en regels in het script): klaar-mail van
// Google Takeout (leesluik, alleen lezen) + Drive-lijst (rclone lsjson --hash) → opdracht-<export>.json in het brugmapje naar de NAS;
// stand.json van de NAS lezen; Drive-ruimte meten (rclone about). Box-regels in rij #takeout-nas en Voor jou-kaarten (herkomst.module
// takeout-nas) zet het script zelf, één keer per gebeurtenis. Droog: nooit iets in Drive schrijven of opruimen. 04:40: vóór de NAS-run
// van 05:30, zodat een nieuwe controlelijst dezelfde nacht klaarligt. Zelfde vorm als avgSpiegelRonde: harde grens in het kind (coreutils
// timeout doodt de hele groep), uitvoer naar een bestand; een fout meldt de keten (meldtZelf false). Script weg = al_gedaan.
const TAKEOUT_WACHTER_SCRIPT = '/opt/data/mk-scripts/takeout-nas/wachter.py';
const TAKEOUT_WACHTER_UIT = '/opt/data/scripts-staat/takeout-wachter/laatste.jsonl';
const TAKEOUT_WACHTER_MAX_S = 300;
function takeoutWachterRonde(ctx) {
  return new Promise(function (resolve) {
    if (!fs.existsSync(TAKEOUT_WACHTER_SCRIPT)) return resolve({ ok: true, al_gedaan: true, detail: { niet_aanwezig: true } });
    const t0 = Date.now();
    let klaar = false, k, fd = null, vangnet = null;
    const groep = function (sig) { try { process.kill(-k.pid, sig); } catch (e) { try { k.kill(sig); } catch (e2) {} } };
    try {
      fs.mkdirSync(path.dirname(TAKEOUT_WACHTER_UIT), { recursive: true, mode: 0o700 });
      try { fs.unlinkSync(TAKEOUT_WACHTER_UIT); } catch (e) {}
      fd = fs.openSync(TAKEOUT_WACHTER_UIT, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
      k = spawn('timeout', ['-k', '15', String(TAKEOUT_WACHTER_MAX_S), 'python3', '-I', TAKEOUT_WACHTER_SCRIPT], { cwd: '/tmp', env: process.env, stdio: ['ignore', fd, 'ignore'], detached: true });
    } catch (e) { return resolve({ ok: false, reden: 'start: ' + String(e && e.message || e).slice(0, 80) }); }
    finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) {} } }
    if (k.pid && ctx && typeof ctx.opSpawn === 'function') { try { ctx.opSpawn(k.pid); } catch (e) {} }
    vangnet = setTimeout(function () { groep('SIGKILL'); }, (TAKEOUT_WACHTER_MAX_S + 45) * 1000);
    const af = function (code, fout) {
      if (klaar) return; klaar = true; clearTimeout(vangnet);
      let j = null;
      try { const r = fs.readFileSync(TAKEOUT_WACHTER_UIT, 'utf8').slice(-20000).trim().split('\n').pop(); j = JSON.parse(r); } catch (e) {}
      const d = { ms: Date.now() - t0 };
      if (j && typeof j === 'object') {
        d.nieuw = Array.isArray(j.opdracht_nieuw) ? j.opdracht_nieuw.length : undefined;
        d.box = typeof j.box === 'number' ? j.box : undefined;
        d.kaarten = Array.isArray(j.kaarten) ? j.kaarten.length : undefined;
        d.vrij_gb = typeof j.vrij_bytes === 'number' ? Math.round(j.vrij_bytes / 1e9) : undefined;
        if (j.fout || (Array.isArray(j.fouten) && j.fouten.length)) d.fout = String(j.fout || j.fouten.join('; ')).slice(0, 160);
      }
      if (code === 0) return resolve({ ok: true, detail: d });
      resolve({ ok: false, reden: fout ? 'start: ' + fout : (code === 124 || code === 137) ? 'tijdslimiet ' + TAKEOUT_WACHTER_MAX_S + ' s' : 'exit ' + code + (d.fout ? ' (' + d.fout.slice(0, 80) + ')' : ''), detail: d });
    };
    k.on('error', function (e) { af(127, String(e && e.message || e).slice(0, 80)); });
    k.on('close', function (code, sig) { af(code === null ? 128 + (sig === 'SIGKILL' ? 9 : 15) : code); });
  });
}
  return { takeoutWachterRonde };
};
