'use strict';
// server-delen/managerronde-taalmodel.js — uit server.js geknipt (regels 29624–29649 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, smalKind } = S;
// ── wv2671: managerronde zonder taalmodel (ontwerp + Codex-review: /opt/data/mk-scripts/wv2671/ontwerp.md, optie C) ──
// WAAROM. Design Manager, UI Manager en MrLean draaiden als taalmodelsessie met de Supabase-PAT en de service role, dus als claude
// (1001, leest /proc/<server.js>/environ) terwijl ze tekst lezen die socev schrijft (box, Open vragen). Gemeten 27-10 t/m 7-11: het
// model deed vooral wat de scripts al bepalen; de duiding (naslag, kaart) doet de afwerkrij (wv1345, machinekamer) daarna nog eens.
// HOE. Een /run op zo'n sessie (n8n-weekronde of op afroep via managers.js; eerst de managers-poort) start geen claude maar
// mk-scripts/managers-pod/pod-ronde.py als kind van de pod, met alleen de namen van POD_RONDE_ENV. De laatste regel stdout is de
// slotregel (zelfde formaat; n8n en managers.js ongewijzigd). DATUM uit de prompt; '- OP AFROEP]' in de kop = --afroep.
// DEKT NIET: het script draait mk-scripts-code met PAT en service role (mk-scripts is 0700 claude; spoor in de managers-poort, het
// script ook onder spoor); de afwerkrij leest socev-tekst met de volle machinekamer-omgeving (zoals elke machinekamer-beurt).
const MANAGER_POD_RONDE = { 'design-manager': 'design', 'ui-manager': 'ui', 'mrlean': 'mrlean', 'model-manager': 'model-manager' };   // wv4641: Model-manager (meet.py, openbare catalogi)
const POD_RONDE_SCRIPT = (!SERVER_ECHT && process.env.POD_RONDE_SCRIPT) || '/opt/data/mk-scripts/managers-pod/pod-ronde.py';
const POD_RONDE_ENV = ['PATH', 'HOME', 'TZ', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH', 'RELEASE_SHA', 'PORT', 'SUPABASE_URL', 'SB_SQL_LOKAAL', 'SUPABASE_SERVICE_ROLE'];   // wv3896: zonder beheertoken, wel de schakelaar (Codex MOET 1)
const POD_RONDE_MAX_MS = 25 * 60 * 1000;
function podRondeArgs(manager, prompt) {
  const m = /DATUM = (\d{4}-\d{2}-\d{2})\b/.exec(String(prompt || ''));
  const datum = m ? m[1] : new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  const afroep = /^\s*\[MACHINEKAMER - [^\]\n]{1,60} - OP AFROEP\]/.test(String(prompt || ''));
  return [POD_RONDE_SCRIPT, '--manager', manager, '--datum', datum].concat(afroep ? ['--afroep'] : []);
}
async function podRondeDraai(manager, prompt) {
  const env = {};
  POD_RONDE_ENV.forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; });
  const r = await smalKind('python3', podRondeArgs(manager, prompt), '', POD_RONDE_MAX_MS, env);
  const uit = String(r.stdout || '').trim();
  return { ok: r.code === 0, exit_code: r.code, output: uit.slice(-6000), error: r.code === 0 ? undefined : 'pod-ronde exit ' + r.code + (r.signaal ? ' (' + r.signaal + ')' : '') + ': ' + String(r.stderr || '').trim().slice(-300), files: [], runtime: 'pod-ronde' };
}
  return { MANAGER_POD_RONDE, podRondeDraai };
};
