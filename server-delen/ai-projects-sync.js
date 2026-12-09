'use strict';
// server-delen/ai-projects-sync.js — uit server.js geknipt (regels 28687–28732 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, fs, logError, path, rolPrimair, spawn } = S;
// ── ai-projects-sync (wv4517; ontwerp + Codex-review: /opt/data/mk-scripts/ai-projects/ontwerp.md) ──
// David 2-12-2026: C:\AI_Projects ook op de pod (Syncthing-map ai-projects, /opt/data/ai-projects, 0700 claude) en elke projectmap gelijk
// met zijn GitHub-repo. Elke 10 min (rol primair) start de pod mk-scripts/ai-projects/sync.py als kaal kind: harde grens via coreutils
// timeout in een eigen procesgroep (ook na een podherstart begrensd), uitvoer naar een bestand (geen pipe: wees na herstart = EPIPE).
// Het script beslist alles zelf (Syncthing-rust, gevallen, poorten, slot tegen overlap) en meldt via één werkvoorraadrij; de pod start
// alleen en leest de staat voor /health. Werkmap of script weg = niets.
const AIP_SCRIPT = '/opt/data/mk-scripts/ai-projects/sync.py';
const AIP_STAAT = '/opt/data/scripts-staat/ai-projects/staat.json';
const AIP_UIT = '/opt/data/scripts-staat/ai-projects/laatste.txt';
const AIP_MAX_S = 300, AIP_TIK_MS = 10 * 60 * 1000;
let aipLoopt = false, aipLaatst = null;
function aipRonde() {
  if (aipLoopt || !rolPrimair() || !fs.existsSync(AIP_SCRIPT) || !fs.existsSync('/opt/data/ai-projects')) return;
  let k, fd = null;
  try {
    fs.mkdirSync(path.dirname(AIP_UIT), { recursive: true, mode: 0o700 });
    fd = fs.openSync(AIP_UIT, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0), 0o600);
    k = spawn('timeout', ['-k', '15', String(AIP_MAX_S), 'python3', '-I', AIP_SCRIPT], { cwd: '/tmp', env: process.env, stdio: ['ignore', fd, fd], detached: true });
  } catch (e) { logError('ai-projects', e); return; }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) {} } }
  aipLoopt = true;
  const t0 = Date.now();
  const vangnet = setTimeout(function () { try { process.kill(-k.pid, 'SIGKILL'); } catch (e) {} }, (AIP_MAX_S + 45) * 1000);
  vangnet.unref();
  const af = function (code) { if (!aipLoopt) return; aipLoopt = false; clearTimeout(vangnet); aipLaatst = { t: new Date().toISOString(), exit: code, ms: Date.now() - t0 }; };
  k.on('error', function () { af(127); });
  k.on('close', function (code, sig) { af(code === null ? 128 + (sig === 'SIGKILL' ? 9 : 15) : code); });
}
function aipInfo() {
  let s = null; try { s = JSON.parse(fs.readFileSync(AIP_STAAT, 'utf8')); } catch (e) {}
  const aanwezig = fs.existsSync('/opt/data/ai-projects');
  if (!s) return { aan: aanwezig, staat: false, laatste_kind: aipLaatst };
  const tel = {}, problemen = [];
  const PROBLEEM = { conflict: 1, 'eerste-verschil': 1, geheim: 1, 'grote-verwijdering': 1, 'te-groot': 1, 'map-weg': 1, 'niet-ondersteund': 1, 'publiek-wacht': 1, 'windows-namen': 1, 'push-fout': 1, fout: 1, 'syncthing-conflict': 1 };
  Object.keys(s.mappen || {}).forEach(function (m) {
    const st = String((s.mappen[m] || {}).status || '?');
    tel[st] = (tel[st] || 0) + 1;
    if (PROBLEEM[st] && problemen.length < 20) problemen.push({ map: m.slice(0, 60), status: st });
  });
  return { aan: aanwezig && !s._uit, laatste_ronde: s.laatste_ronde || null, syncthing: s.syncthing || null, type: s.type || null,
    mappen: Object.keys(s.mappen || {}).length, per_status: tel, problemen: problemen, repofout: s.repofout || null, laatste_kind: aipLaatst };
}
if (SERVER_ECHT) {
  setTimeout(aipRonde, 6 * 60 * 1000).unref();
  setInterval(aipRonde, AIP_TIK_MS).unref();
}
  return { aipInfo };
};
