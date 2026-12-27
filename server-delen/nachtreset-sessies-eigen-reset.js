'use strict';
// server-delen/nachtreset-sessies-eigen-reset.js — uit server.js geknipt (regels 2955–3001 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODE_APPS, CODE_IDS, DEFAULT_WS, RUNTIMES_LIJST, enqueue, logError, nu, saveSessions, schrijfLog, sessieSleutel, sessionKey, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): chatSessions
// ── wv363: nachtreset van sessies zonder eigen reset (Fable-review wv200 K4) ─────────────────────────────────────────
// WAAROM. Elke n8n-workflow met een eigen sessie wist die zelf via POST /reset (nachtconsolidatie 40687, de wachters,
// werkkamer, ciso ...). 'cijfer-meester' (kanaal van de Socev-app, wv200) en 'cijfermeester' (@cijfermeester_bot) hadden
// geen reset: de context groeide onbeperkt en elke vraag aan de Cijfer-Meester werd duurder en trager (10-10-2026:
// transcripts van 0,4 en 11,6 MB). Geen n8n-workflow is eigenaar van de app-sessie, dus de reset staat hier.
// HOE. Elke 10 min: in het uur 04:00-04:59 Europe/Amsterdam (ná de nachtconsolidatie van 03:00), eenmaal per dag per
// sessie, gaat de wis-actie IN de wachtrij van die sessie (enqueue), niet ernaast: een lopende beurt schrijft na afloop
// zijn session_id terug (processJob) en zou een reset ernaast ongedaan maken. Wist alle breinen, net als POST /reset.
// Alleen de koppeling sessie -> transcript verdwijnt: de app toont zijn gesprekken uit het app-log, niet uit de sessie,
// en het transcriptbestand blijft staan (pariteit met POST /reset). De dag staat alleen in het geheugen; een herstart in
// dat uur kan een tweede reset geven, dat is onschadelijk; daarom tikt hij ook 5 s na de start (Fable wv363 #2), anders
// sloeg een herstart om 04:50-04:59 de nacht over. Een pod die het hele uur plat ligt, slaat die nacht over.
// Nieuw app-kanaal met een eigen sessie (APP_KANALEN)? Zet hem ook in NACHTRESET_SESSIES.
// NOODREM: NACHTRESET=0 in de omgeving.
const NACHTRESET_AAN = process.env.NACHTRESET !== '0';
const NACHTRESET_SESSIES = ['cijfer-meester', 'ovis-nza', 'cijfermeester', 'telegram-debug', 'mcp-check'];   // telegram-debug (machinekamer, ook app-kanaal machinekamer): 12-10-2026, David — de sessie stond op ± 880.000 tokens per stap; mcp-check: wv424, de MCP-gezondheidscheck kreeg een eigen sessie (machinekamer-klasse)
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { NACHTRESET_SESSIES.push(CODE_APPS.SESSIE_VOOR + id); });   // wv3227: elk OVIS Code-gesprek begint elke nacht vers (STAND blijft)
NACHTRESET_SESSIES.push('heartbeat');   // wv4101: eigen heartbeat-sessie (sessie-proef.js), elke nacht vers; eerste tik 07:05
NACHTRESET_SESSIES.push('nacht-raw-input', 'nacht-whatsapp');   // wv4600: eigen sessie voor de nachtklussen van 05:00 en 05:45 (sessie-proef.js), elke nacht vers
NACHTRESET_SESSIES.push('auto');   // wv5246: het gesprek in de auto (eigen sessie en rij)
const NACHTRESET_UUR = 4;
const nachtresetGedaan = {};   // sessiesleutel -> JJJJ-MM-DD (Amsterdam)
function nachtresetTik(tijd) {
  if (!NACHTRESET_AAN) return [];
  const t = new Date(tijd || Date.now());
  const uur = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(t));
  if (uur !== NACHTRESET_UUR) return [];
  const dag = t.toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
  const gezet = [];
  NACHTRESET_SESSIES.forEach(function (chatId) {
    const key = sessionKey(DEFAULT_WS, chatId);
    if (!key || nachtresetGedaan[key] === dag) return;
    nachtresetGedaan[key] = dag;
    gezet.push(key);
    enqueue(key, function () {
      let had = false;
      RUNTIMES_LIJST.forEach(function (rt) {
        const s = sessieSleutel(key, rt);
        if (S.chatSessions[s]) { had = true; delete S.chatSessions[s]; }
      });
      if (had) saveSessions();
      schrijfLog(nu() + ' nachtreset ' + velden({ sessie: key, gewist: had ? 'ja' : 'leeg' }));
    });
  });
  return gezet;
}
setInterval(function () { try { nachtresetTik(); } catch (e) { logError('nachtreset', e); } }, 10 * 60 * 1000).unref();
setTimeout(function () { try { nachtresetTik(); } catch (e) { logError('nachtreset', e); } }, 5000).unref();
  return { NACHTRESET_SESSIES };
};
