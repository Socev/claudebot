'use strict';
// server-delen/adviseur.js — uit server.js geknipt (regels 727–785 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HOME, fs, logError, ontleedModel, path, schrijfLog } = S;
// ── wv479: adviseur (claude --advisor <model>, 16-10-2026) ──────────────────
// WAAROM. Proef (JA David 12-10, vraag-id 5579fe2e): machinekamer-klussen op Sonnet 5.5 als werkmodel met Opus 5.5 als
// adviseur op beslismomenten, tegen minder weekquotum. Het werkmodel kiest zelf wanneer het de adviseur raadpleegt; elke
// raadpleging leest het hele transcript ongecachet in tegen Opus-tarief. Gemeten 16-10 met claude 2.1.293 in deze pod:
// `ANTHROPIC_MODEL=claude-sonnet-5-5 claude -p --advisor opus --output-format json` geeft in usage.iterations een
// advisor_message (model claude-opus-5-5) en modelUsage per model; in het transcript staat per raadpleging een
// advisor_tool_result. Alleen runtime claude; vaste lijst, een onbekende waarde wordt geweigerd (net als een onbekend model).
const ADVISEURS = { opus: 'opus', 'claude-opus-5-6': 'claude-opus-5-6', 'claude-opus-5-5': 'claude-opus-5-5' };
function ontleedAdviseur(v) {
  const k = (v == null ? '' : String(v)).trim().toLowerCase();
  if (!k) return '';
  return Object.prototype.hasOwnProperty.call(ADVISEURS, k) ? ADVISEURS[k] : null;
}
// Proefteller (wv479). HOE. Bestand advisor-proef.json op het volume:
//   { "aan": true, "model": "claude-sonnet-5-5", "advisor": "opus", "max": 10, "uitsluiten": "<regex>", "jobs": [], "overgeslagen": [] }
// Een POST /agent van de werkvoorraad-tikker (label machinekamer:wv<id> … én de tikkerregel "[Werkvoorraad, item wv<id>]" in de
// prompt), zonder eigen model/runtime/advisor, niet smal of beperkt, krijgt zolang jobs < max het proefmodel + de adviseur en
// komt in jobs (job_id, wv, label, tijd). Uitgesloten (overgeslagen, met het raakwoord) is een rij waarvan label of eigen opdracht
// (de prompt zonder het vaste grondwetblok vooraan en de tikker-slotregel achteraan) de uitsluitregel raakt: CISO, beveiliging,
// bijvullen, sleutels/credentials, Fable-review, uitrol/server.js/n8n publiceren, uitwijk/Olares. Een knipfout valt altijd de
// veilige kant op (meer tekst = eerder overgeslagen; Fable wv479 #4). Kleinste ingreep: geen databank-, n8n- of tikkerwijziging; de tikker
// stuurt al alleen prompt, label, chat_id en max_minuten. Geen bestand, aan:false of een ongeldige waarde = alles zoals voorheen.
// Wordt de claim niet weggeschreven, dan draait de agent gewoon op de standaard (een proefjob zonder spoor telt niet).
// NOODREM: aan op false zetten (of het bestand weghalen). Meetscript: /opt/data/mk-scripts/wv-advisor/meet.py.
const ADVISOR_PROEF_FILE = process.env.ADVISOR_PROEF_FILE || path.join(HOME, 'advisor-proef.json');
// Fable-review wv479 #2: ook bouwrijen die niet letterlijk "Fable-review" zeggen (uitrol, server.js, n8n publiceren) en
// infrastructuurproeven (uitwijk, Olares) blijven erbuiten; de proef meet dus vooral lezend werk en lichte klussen.
const ADVISOR_PROEF_UIT_STD = '(\\bciso\\b|beveilig|bijvul|secret|credential|kluis|sleutelportaal|fable[- ]?(diff)?review|review door fable|langs fable|' +
  'fable-subagent|uitrol|server\\.js|claudebot-src|publish_workflow|update_workflow|n8n-workflow|workflow publiceren|uitwijk|olares|advisor-proef)';
function advisorProefKern(prompt) {
  let k = String(prompt || '');
  if (k.indexOf('GRONDWET-KERN v1') >= 0) { const i = k.indexOf('\n---\n'); if (i >= 0) k = k.slice(i + 5); }
  const j = k.indexOf('[Werkvoorraad, item wv');
  return j >= 0 ? k.slice(0, j) : k;
}
function advisorProefClaim(jobId, label, prompt) {
  let p;
  try { p = JSON.parse(fs.readFileSync(ADVISOR_PROEF_FILE, 'utf8')); } catch (e) { if (e && e.code !== 'ENOENT') logError('advisor-proef-lezen', e); return null; }
  if (!p || typeof p !== 'object' || p.aan !== true) return null;
  const jobs = Array.isArray(p.jobs) ? p.jobs : [];
  if (jobs.length >= (Number(p.max) || 0)) return null;
  const m = /^\s*machinekamer:wv(\d+)\s/i.exec(String(label || ''));
  if (!m || String(prompt || '').indexOf('[Werkvoorraad, item wv' + m[1] + ']') < 0) return null;
  const ont = ontleedModel(p.model), adv = ontleedAdviseur(p.advisor);
  let re = null; try { re = new RegExp(p.uitsluiten || ADVISOR_PROEF_UIT_STD, 'i'); } catch (e) {}
  if (!ont || ont.runtime !== 'claude' || !ont.model || !adv || !re) { logError('advisor-proef-ongeldig', { name: 'AdvisorProef', code: 'model/advisor/uitsluiten' }); return null; }
  const t = new Date().toISOString();
  const raak = re.exec(label + ' ' + advisorProefKern(prompt));
  if (raak) p.overgeslagen = (Array.isArray(p.overgeslagen) ? p.overgeslagen : []).concat({ wv: Number(m[1]), job_id: jobId, t: t, raak: String(raak[0]).slice(0, 40) }).slice(-50);
  else p.jobs = jobs.concat({ wv: Number(m[1]), job_id: jobId, label: String(label).slice(0, 120), t: t, model: ont.model, advisor: adv });
  try {
    const tmp = ADVISOR_PROEF_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
    fs.renameSync(tmp, ADVISOR_PROEF_FILE);
  } catch (e) { logError('advisor-proef-schrijf', e); return null; }
  if (raak) return null;
  schrijfLog(JSON.stringify({ t: t, soort: 'advisor-proef', job_id: jobId, wv: Number(m[1]), nr: p.jobs.length, model: ont.model, advisor: adv }));
  return { model: ont.model, advisor: adv };
}
  return { ADVISEURS, advisorProefClaim, ontleedAdviseur };
};
