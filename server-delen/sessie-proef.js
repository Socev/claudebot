'use strict';
// server-delen/sessie-proef.js — uit server.js geknipt (regels 3002–3040 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { DEFAULT_WS, HOME, nu, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appEenRegel, appGeschiedenisRuw
// ── einde nachtreset ─────────────────────────────────────────────────────────────────────────────────────────────────
// wv4101 (proefweek C62): sessie-proef.js — heartbeat in een eigen sessie + overdrachten. Instelling per beurt uit SESSIE_PROEF_PAD
// ({"aan": false} = terug, zonder uitrol). Module ontbreekt of faalt = oud gedrag (alles in 40687, geen overdracht).
const SESSIE_PROEF_PAD = process.env.SESSIE_PROEF_PAD || path.join(HOME, 'sessie-proef.json');
function sessieProefMod() { try { return require('./sessie-proef.js'); } catch (e) { return null; } }
const sessieProefTijd = { heartbeat: 0, hoofd: 0, auto: 0 };   // laatste start heartbeat-tik / hoofdbeurt (geheugen; na herstart: vandaag 04:00)
async function sessieProefOverdracht(jobId, j, chatId, ws, sessionId) {
  const SP = sessieProefMod();
  if (!SP || ws !== DEFAULT_WS) return '';
  const tNu = Date.now();
  let u = null, soort = '';
  if (j.sessie_eigen === SP.HEARTBEAT_SESSIE) {
    soort = 'heartbeat';
    const van = Math.max(sessieProefTijd.heartbeat || 0, SP.dagGrens(tNu));
    const g = await S.appGeschiedenisRuw('hoofd');
    if (g.fout) throw g.fout;   // Codex wv4101 MOET 1: markering pas na een gelukte lezing (anders sloeg de volgende tik deze berichten over)
    u = SP.heartbeatBlok(g.items, van, tNu, S.appEenRegel);
    sessieProefTijd.heartbeat = j.created || tNu;
  } else if (j.sessie_eigen === SP.AUTO_SESSIE) {   // wv5246: verse sessie = de laatste beurten; anders alleen wat er sinds de vorige autobeurt bij kwam
    soort = 'auto';
    const g = await S.appGeschiedenisRuw('hoofd');
    if (g.fout) throw g.fout;
    u = SP.autoBlok(g.items, sessionId ? sessieProefTijd.auto || SP.dagGrens(tNu) : 0, tNu, S.appEenRegel, jobId);
    sessieProefTijd.auto = tNu;
  } else if (j.sessie_eigen) {
    return '';   // wv4600: nachtklus in eigen sessie — geen overdracht en de hoofd-markering blijft voor Davids eerstvolgende hoofdbeurt
  } else if (chatId === SP.HOOFD_CHAT) {
    const van = Math.max(sessieProefTijd.hoofd || 0, SP.dagGrens(tNu));
    if (!SP.stand(SESSIE_PROEF_PAD).heartbeat) { sessieProefTijd.hoofd = j.created || tNu; return ''; }
    soort = 'hoofd';
    const g = await S.appGeschiedenisRuw('hoofd');
    if (g.fout) throw g.fout;   // idem MOET 1
    u = SP.hoofdBlok(g.items, van, tNu, S.appEenRegel);
    sessieProefTijd.hoofd = j.created || tNu;
  } else if (chatId === SP.MK_CHAT && !sessionId) {
    if (!SP.stand(SESSIE_PROEF_PAD).mk) return '';
    soort = 'machinekamer';
    const g = await S.appGeschiedenisRuw('machinekamer');
    if (g.fout) throw g.fout;   // onleesbaar log: geen overdracht, liever dan een vals 'eerste beurt'
    u = SP.mkBlok(g.items, tNu, S.appEenRegel, jobId);
  }
  if (!u) return '';
  if (u.n || soort === 'machinekamer') schrijfLog(nu() + ' sessie-proef ' + velden({ soort: soort, job: jobId, n: u.n, reden: u.reden || '' }));
  return u.blok || '';
}
  return { SESSIE_PROEF_PAD, sessieProefMod, sessieProefOverdracht };
};
