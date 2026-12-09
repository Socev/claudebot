'use strict';
// server-delen/uitwijk-stap-3b.js — uit server.js geknipt (regels 28911–28957 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { ROL_KANT, fs, rol, rolPrimair, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Uitwijk stap 3b (wv498, 15-10-2026; JA David app-knop 06:03) ──
// Komt Olares tijdens een uitwijk vanzelf terug, dan start de Olares-n8n zijn workflows en trekt hij met setWebhook de
// Telegram-bots weg van de R230, terwijl deze pod passief is (Fable-review stap 8 #2). Is deze kant olares en zegt een
// verse lezing 'vps', dan laat de rolwachter /opt/data/bin/uitwijk-3b de n8n-app op Olares stoppen (via olares-eigen, dat
// de stand zelf nog eens vers leest). Dat herhaalt zich zolang de stand vps is: na een tweede Olares-herstart kan de app
// weer draaien (Fable-review 3b #4). Aanzetten gebeurt nooit vanzelf. Weer primair en een geslaagde bisync daarna: de
// klaargezette box-rij gaat de vault in (eerder schrijven gaf een bisync-conflict met de R230-versie).
// Een proefkopie van server.js krijgt een niet-bestaand pad: test/rolwachter.sh zet de nep-stand op vps.
// Bouwplan uitwijk §6.3 en §10 rij 3b.
const U3B_BIN = serverPad('uitwijk3b', process.env.UITWIJK_3B_BIN, '/opt/data/bin/uitwijk-3b', serverProefDeel('uitwijk-3b-bestaat-niet'));
const U3B_WACHT = serverPad('uitwijk3b_box', process.env.UITWIJK_3B_BOX_WACHT, '/opt/data/uitwijk-3b-box.jsonl', serverProefDeel('uitwijk-3b-box.jsonl'));
const U3B_GRENS_MS = 20 * 60 * 1000;   // achtervang; het script stopt olares-eigen zelf na 12 min (Fable-review 3b #6)
const u3b = { bezig: false, volgende: 0, box_volgende: 0, laatste_iso: null, laatste_uitkomst: null, aanroepen: 0, ontbreekt_gemeld: false };

function uitwijk3bRonde() {
  if (ROL_KANT !== 'olares' || u3b.bezig) return;
  const t = Date.now();
  let args;
  if (rol.actieve_kant === 'vps' && rol.gelezen && t - rol.gelezen < 30000) {
    if (t < u3b.volgende) return;
    args = ['stil'].concat(rol.stand_sinds ? ['--stand-sinds', String(rol.stand_sinds)] : []);
  } else if (rolPrimair() && t >= u3b.box_volgende && fs.existsSync(U3B_WACHT)) {
    u3b.box_volgende = t + 10 * 60 * 1000;
    args = ['box', '--primair-sinds', String(Math.floor(rol.sinds_rol / 1000))];
  } else return;
  if (!fs.existsSync(U3B_BIN)) {   // één logregel, daarna stil (Fable-review 3b #9)
    if (!u3b.ontbreekt_gemeld) { u3b.ontbreekt_gemeld = true; schrijfLog(S.nu() + ' uitwijk3b ' + velden({ fout: 'script ontbreekt', pad: U3B_BIN })); }
    u3b.volgende = t + 10 * 60 * 1000;
    return;
  }
  u3b.bezig = true; u3b.aanroepen++;
  require('child_process').execFile(U3B_BIN, args, { timeout: U3B_GRENS_MS, killSignal: 'SIGKILL',
    env: Object.assign({}, process.env, { SOCEV_KANT: ROL_KANT }) }, function (err, stdout) {
    u3b.bezig = false;
    let j = {};
    try { j = JSON.parse(String(stdout || '').trim().split('\n').pop() || '{}'); } catch (e) { j = {}; }
    u3b.laatste_iso = new Date().toISOString();
    u3b.laatste_uitkomst = j.uitkomst || (err ? 'fout' : '?');
    if (args[0] === 'stil') {
      const s = Number(j.volgende_s);
      u3b.volgende = Date.now() + 1000 * (s >= 60 && s <= 3600 ? s : 300);
    }
    if (err || ['gestopt', 'mislukt', 'opgegeven', 'box_gezet'].indexOf(j.uitkomst) >= 0) {
      schrijfLog(S.nu() + ' uitwijk3b ' + velden({ wat: args[0], uitkomst: u3b.laatste_uitkomst, fout: err ? String(err.message || err).slice(0, 120) : null }));
    }
  });
}
  return { U3B_WACHT, u3b, uitwijk3bRonde };
};
