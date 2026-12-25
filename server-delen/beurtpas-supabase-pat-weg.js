'use strict';
// server-delen/beurtpas-supabase-pat-weg.js — uit server.js geknipt (regels 29649–29722 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODE_APPS, CODE_WERK, DEFAULT_WS, MK_SESSIES, SECRET, SOCEV_ENV_EXTRA, SOCEV_ENV_MAG, SOCEV_ENV_VOORVOEGSELS, crypto, jobs } = S;
// ── wv1030: beurtpas — de Supabase-PAT weg bij vier smalle sessies (ontwerp + Fable vooraf: /opt/data/mk-scripts/wv1030/ontwerp.md) ──
// WAAROM. personeels-wachter, vault-concierge en de Cijfer-Meester (app en bot) hadden de Supabase-PAT (SQL als postgres) in hun
// omgeving en draaiden daarom nooit via de loper, dus als 1001 (die /proc/<server.js>/environ kan lezen). Ze lezen data die socev kan
// schrijven. Gemeten (31 dagen): ze lezen en schrijven alleen hun eigen state-tabel, lezen zorgdata en loggen een cijfervraag.
// HOE. Een /run-beurt van zo'n sessie krijgt in zijn jobmap het bestand 'beurtpas' (HMAC over job-id en sessie, 0600 + ACL voor de
// loper). Die pas opent alleen de routes van SESSIE_ROUTES (/smal/state, /smal/sync-fouten, /smal/zorgdata) en alleen zolang die
// beurt loopt (jobs[beurt].status running, geen agent). Geen omgevingsnaam: de loper weigert terecht elke sleutelachtige naam (Fable
// wv1030 #1). SOCEV_AGENT_SLEUTEL (elk smal gesprek) opent deze routes niet; API_SECRET (machinekamer) wel, allemaal.
// DEKT NIET: een ander proces met dezelfde uid kan het bestand lezen zolang de beurt loopt (zie MK_SESSIES, Fable wv689 #9).
const SESSIE_ROUTES = {
  'personeels-wachter': ['state:personeel', 'wachter-kaart', 'wachter-correcties'],   // wv4153 (3C47): Davids correcties uit het ochtendbericht lezen
  'correspondentie-wachter': ['eindjes', 'eindjes/oordeel', 'wachter-kaart', 'wachter-correcties'],   // wv4007: Open Eindjes-wachter (kandidaten halen, oordeel terug)
  'actie-bewaker': ['wachter-kaart', 'wachter-correcties', 'briefing-acties'],   // wv4124 (3C70): knoppen per melding (wachter-kaarten.js); wv4506: actiepunten van het ochtendbericht
  'agenda-wachter': ['wachter-kaart', 'wachter-correcties'],
  'vault-concierge': ['state:concierge', 'sync-fouten'],
  'cijfer-meester': ['zorgdata', 'zorgdata-eigen'],   // app-kanaal; wv5032: ook de vertrouwelijke contracttarieven (alleen Davids eigen gesprekken)
  // 'cijfermeester' (@cijfermeester_bot, gedeeld met collega's) staat hier bewust niet: die beurt heeft sinds wv5147 geen pas en geen shell, alleen cijfermeester-bot-luik.js
  '40687': ['zorgdata', 'zorgdata-eigen']             // wv4857: hoofdkanaal (Socev in gesprek met David) leest de Cijfer-Meester-databank (alleen zd_lezer)
};
const BEURTPAS_BESTAND = 'beurtpas';                  // in de jobmap, naast in/ en out/ (wachter-state.py en zd.py: dirname(OUTDIR))
function beurtpasVoor(jobId, chatId) { return SECRET ? crypto.createHmac('sha256', SECRET).update('wv1030-beurtpas|' + jobId + '|' + chatId).digest('hex') : ''; }
// {sessie, routes} als de pas klopt bij een lopende /run-beurt van een sessie uit SESSIE_ROUTES; anders null.
function beurtpasRoutes(pas, beurt) {
  if (typeof pas !== 'string' || typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return null;
  const j = jobs[beurt];
  if (!j || j.agent || j.status !== 'running') return null;
  const chat = String(j.chat_id || '');
  if (!Object.hasOwn(SESSIE_ROUTES, chat)) return null;
  const a = Buffer.from(pas), b = Buffer.from(beurtpasVoor(beurt, chat));
  if (!b.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { sessie: chat, routes: SESSIE_ROUTES[chat] };
}
const SOCEV_AGENT_SLEUTEL = SECRET ? crypto.createHmac('sha256', SECRET).update('wv424-socev-agent').digest('hex') : '';
// Buffers vergelijken, niet stringlengtes: een niet-ASCII-teken gaf anders een RangeError (Fable wv424 #7).
function socevAgentSleutelOk(s) {
  if (!SOCEV_AGENT_SLEUTEL || typeof s !== 'string') return false;
  const a = Buffer.from(s), b = Buffer.from(SOCEV_AGENT_SLEUTEL);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function socevEnvMag(chatId) {
  const namen = SOCEV_ENV_MAG.concat(SOCEV_ENV_EXTRA[chatId] || []);
  Object.keys(process.env).forEach(function (k) {
    if (SOCEV_ENV_VOORVOEGSELS.some(function (v) { return k.indexOf(v) === 0; }) && namen.indexOf(k) < 0) namen.push(k);
  });
  return namen;
}
// /run: volledige omgeving alleen voor een machinekamer-sessie in de vault-werkruimte.
function runIsMk(chatId, ws, j) {
  if (ws !== DEFAULT_WS) return false;
  const c = String(chatId || '');
  return MK_SESSIES.has(c) || codeSessieMk(c, j);
}
// wv3227 (OVIS Code, bouwplan § 5f.1-2): sessie ovis-code-<id> is ALLEEN machinekamer-klasse voor een app-beurt (j.app, gestart via
// /app/beurt of /app/knop met apparaat en vingerafdruk) op precies kanaal code-<id>, met <id> uit het register in deze release. Geen
// patroon op vrije tekst: een verzonnen id, een hoofdletter, "ovis-code-" zonder id, een /agent (j.agent) of een /run (geen j.app;
// /run weigert de naam ook al) = geen machinekamer-klasse.
// wv3243 (fase 2, § 5f.1): een DRAAD-sessie ovis-code-<id>-d<8 hex> alleen als <id> in het register staat, de vorm exact klopt, de
// app-beurt op precies kanaal code-<id>-d<8 hex> loopt én de draad in de pod-staat bestaat (CODE_WERK.draadBestaat: echte eigen mappen,
// draad.json zonder link). Verzonnen draad, draad van een andere app, hoofdletter of gesymlinkte draadmap = geen machinekamer-klasse.
function codeSessieMk(c, j) {
  if (typeof CODE_APPS === 'undefined' || !CODE_APPS || !j || j.agent || !j.app || typeof j.app.kanaal !== 'string' || j.chat_id !== c || j.workspace !== DEFAULT_WS) return false;
  const id = CODE_APPS.idVanSessie(c);
  if (id) return j.app.kanaal === CODE_APPS.KANAAL_VOOR + id;
  const dr = CODE_APPS.draadVanSessie ? CODE_APPS.draadVanSessie(c) : null;
  if (!dr || j.app.kanaal !== CODE_APPS.draadKanaal(dr.id, dr.d)) return false;
  return typeof CODE_WERK !== 'undefined' && !!CODE_WERK && CODE_WERK.draadBestaat(dr.id, dr.d) === true;
}
// /agent: volledige omgeving alleen met API_SECRET, label machinekamer: en niet beperkt.
function agentIsMk(label, smal, beperkt) { return !smal && !beperkt && /^\s*machinekamer:/i.test(String(label || '')); }
// Opties voor een smalle beurt: allowlist plus de agent-sleutel van Socev (achtergrondagent).
function socevSmalOpts(runOpts, chatId) {
  runOpts.envMag = socevEnvMag(chatId);
  runOpts.env = Object.assign({}, runOpts.env || {}, SOCEV_AGENT_SLEUTEL ? { SOCEV_AGENT_SLEUTEL: SOCEV_AGENT_SLEUTEL } : {});
  return runOpts;
}
  return { BEURTPAS_BESTAND, SESSIE_ROUTES, agentIsMk, beurtpasRoutes, beurtpasVoor, runIsMk, socevAgentSleutelOk, socevSmalOpts };
};
