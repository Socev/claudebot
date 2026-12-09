'use strict';
// server-delen/databank-terug-uitwijk.js — uit server.js geknipt (regels 28958–28987 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { ROL_KANT, fs, rol, rolRonde, rolSchrijfBestand, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Databank terug na een uitwijk (wv3241; ontwerp databank § 5a) ──
// `uitwijk naar-olares` op de R230 zet een koude kopie van de uitwijkdatabank klaar en wacht. De R230 kan deze pod niet bereiken;
// de pod de R230 wel (ssh). Daarom kijkt de pod zelf: is deze kant olares en zegt een verse lezing 'vps', dan eens per ronde
// /app/db/db-terug.js (haalt de kopie, laat db-wacht.sh hem inzetten, meldt de uitkomst op de R230). Alleen met een eigen databank
// (socket). Zonder aanvraag op de R230 is het één ssh-aanroep per minuut, alleen tijdens een uitwijk.
const DB_TERUG_BIN = serverPad('dbterug', process.env.DB_TERUG_BIN, '/app/db/db-terug.js', serverProefDeel('db-terug-bestaat-niet.js'));
const dbTerug = { bezig: false, laatste_iso: null, uitkomst: null, id: null, fout: null, aanroepen: 0 };
function dbTerugRonde() {
  if (ROL_KANT !== 'olares' || dbTerug.bezig) return;
  if (!(rol.actieve_kant === 'vps' && rol.gelezen && Date.now() - rol.gelezen < 30000)) return;
  if (!fs.existsSync(DB_TERUG_BIN)) return;
  try { if (!fs.statSync('/run/pg/.s.PGSQL.5432').isSocket()) return; } catch (e) { return; }
  dbTerug.bezig = true; dbTerug.aanroepen++;
  require('child_process').execFile(process.execPath, [DB_TERUG_BIN, 'ronde'], { timeout: 20 * 60 * 1000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
    env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || '/opt/data', TZ: 'UTC' } }, function (err, stdout) {
    dbTerug.bezig = false;
    let j = {};
    try { j = JSON.parse(String(stdout || '').trim().split('\n').pop() || '{}'); } catch (e) { j = {}; }
    const vorig = dbTerug.uitkomst;
    dbTerug.laatste_iso = new Date().toISOString();
    dbTerug.uitkomst = j.uitkomst || (err ? 'fout' : '?');
    dbTerug.id = j.id || null;
    dbTerug.fout = j.fout ? String(j.fout).slice(0, 160) : (err ? String(err.message || err).slice(0, 120) : null);
    if (dbTerug.uitkomst !== 'geen' || vorig !== 'geen') schrijfLog(S.nu() + ' dbterug ' + velden({ uitkomst: dbTerug.uitkomst, id: dbTerug.id, fout: dbTerug.fout }));
  });
}

// Direct bij de processtart: het bestand van het vorige proces telt niet meer (review stap 3, #7).
rolSchrijfBestand();
rolRonde();
  return { dbTerug, dbTerugRonde };
};
