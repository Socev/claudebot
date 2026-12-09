'use strict';
// server-delen/informatie-wachters.js — uit server.js geknipt (regels 2481–2559 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { BISYNC_SCHAKELAAR, SYNC_LOG, VAULT, fs, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): chatSessions
// ── Informatie voor de wachters (GET /health) ───────────────────────────────
// Stand van het schakelbestand zoals run.sh hem leest (wv1308): aan | uit | ontbreekt | ongeldig. Alleen 'aan' geeft rondes.
function bisyncSchakelaar() {
  let st;
  try { st = fs.lstatSync(BISYNC_SCHAKELAAR); } catch (e) { return e.code === 'ENOENT' ? 'ontbreekt' : 'ongeldig'; }
  if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return 'ongeldig';
  try {
    const m = JSON.parse(fs.readFileSync(BISYNC_SCHAKELAAR, 'utf8'));
    if (m && typeof m === 'object' && !Array.isArray(m) && typeof m.aan === 'boolean') return m.aan ? 'aan' : 'uit';
  } catch (e) {}
  return 'ongeldig';
}
function syncInfo() {
  // uit: true = run.sh draait geen bisync-rondes (schakelbestand uit, ontbrekend of ongeldig); de vaultsync zelf staat in
  // /health.syncthing. De onderhoudsstand (ook geen rondes) staat apart in /health.onderhoud.
  const schakelaar = bisyncSchakelaar();
  const info = { log_mtime: null, minuten_stil: null, sync_id: null, laatste_ronde_ok: null, uit: schakelaar !== 'aan', schakelaar: schakelaar };
  try {
    const st = fs.statSync(SYNC_LOG);
    info.log_mtime = st.mtimeMs;
    info.minuten_stil = Math.round((Date.now() - st.mtimeMs) / 60000);
    const fd = fs.openSync(SYNC_LOG, 'r');
    const size = st.size;
    const len = Math.min(4096, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const staart = buf.toString('utf8');
    info.laatste_ronde_ok = staart.lastIndexOf('RONDE OK') > staart.lastIndexOf('ronde mislukt');
  } catch (e) {}
  try { info.sync_id = fs.readFileSync(path.join(VAULT, '.sync-id'), 'utf8').trim(); } catch (e) {}
  try {
    const zh = fs.statSync('/opt/data/bin/laatste-zelfherstel');
    info.zelfherstel_uren_geleden = Math.round((Date.now() - zh.mtimeMs) / 3600000);
  } catch (e) { info.zelfherstel_uren_geleden = null; }
  return info;
}

function inboxInfo() {
  const info = { telling: 0, oudste_uren: null };
  let oudste = null;
  try {
    const stack = [{ dir: VAULT, diepte: 0 }];
    while (stack.length) {
      const cur = stack.pop();
      let names = [];
      try { names = fs.readdirSync(cur.dir); } catch (e) { continue; }
      for (let i = 0; i < names.length; i++) {
        const naam = names[i];
        if (naam === '.claude' || naam.indexOf('.') === 0) continue;
        const fp = path.join(cur.dir, naam);
        let st;
        try { st = fs.statSync(fp); } catch (e) { continue; }
        if (st.isDirectory()) {
          if (naam === 'raw_input' || naam === '_INBOX') {
            let inboxNames = [];
            try { inboxNames = fs.readdirSync(fp); } catch (e) {}
            for (let j = 0; j < inboxNames.length; j++) {
              if (inboxNames[j].indexOf('_') === 0) continue;
              let fst;
              try { fst = fs.statSync(path.join(fp, inboxNames[j])); } catch (e) { continue; }
              if (!fst.isFile()) continue;
              info.telling++;
              if (oudste === null || fst.mtimeMs < oudste) oudste = fst.mtimeMs;
            }
          } else if (cur.diepte < 3) {
            stack.push({ dir: fp, diepte: cur.diepte + 1 });
          }
        }
      }
    }
  } catch (e) {}
  if (oudste !== null) info.oudste_uren = Math.round((Date.now() - oudste) / 3600000);
  return info;
}

function sessieInfo() {
  return { chats: Object.keys(S.chatSessions).length };
}
  return { inboxInfo, sessieInfo, syncInfo };
};
