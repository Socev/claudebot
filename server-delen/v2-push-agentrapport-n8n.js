'use strict';
// server-delen/v2-push-agentrapport-n8n.js — uit server.js geknipt (regels 3345–3426 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AGENT_WEBHOOK_SECRET, AGENT_WEBHOOK_URL, http, https, saveAgents, schrijfLog } = S;
// ── v2: push van een agentrapport naar de n8n-webhook (met herkansing) ──────
function postJson(urlStr, payload, cb) {
  // Review-fix 16-8 (#4): once-guard — een non-2xx-antwoord gevolgd door een
  // socketfout zou cb anders twee keer aanroepen en dubbele herkansingsketens
  // (en dus dubbele Telegram-rapporten) starten.
  let klaar = false;
  function once(err) { if (klaar) return; klaar = true; cb(err); }
  let u;
  try { u = new URL(urlStr); } catch (e) { return once(new Error('ongeldige webhook-url')); }
  const mod = u.protocol === 'https:' ? https : http;
  const body = JSON.stringify(payload);
  const req = mod.request({
    hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search, method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    timeout: 30000
  }, function (res) {
    res.resume();
    if (res.statusCode >= 200 && res.statusCode < 300) once(null);
    else once(new Error('webhook gaf status ' + res.statusCode));
  });
  req.on('error', once);
  req.on('timeout', function () { req.destroy(new Error('webhook-timeout')); });
  req.end(body);
}

/* agentStil:begin */
// wv3248 (David 17-11-2026, op het FTO-rapport "stand gelijk, geen wijziging": "Dit hoef ik niet dagelijks als melding te zien;
// Ik wil het alleen weten als het afwijkt / mis gaat"). Een machinekamer:-agent die geslaagd is, als eindrapport exact NIETS
// geeft en geen bestanden in OUTDIR achterlaat, rondt STIL af: geen n8n-rapport (AI - Agent-rapport, route machinekamer ->
// bericht in de app) en geen rapport.md in app-bestanden. Register rapport = 'stil', log soort agent-stil. Nooit stil: mislukt
// (ok false of een fout), tussenstand, een eindtekst met een herstart- of eindcontroleregel (dan is het niet meer exact NIETS),
// bestanden, of een andere route (socev: weegt NIETS zelf in n8n; david: is ongefilterd op verzoek).
const AGENT_STIL_RE = /^NIETS\.?$/i;
function agentStil(label, r, files) {
  // wv5109: uit een selectie van meer mails: de stand per mail staat in Gmail zelf, ook als er een mislukt; vijf klussen zijn geen vijf berichten. Alleen met een bestand komt hij wel.
  if (r && !r.tussenstand && /^\s*socev: Selectie uit Gmail\s*$/.test(String(label || ''))) return !(Array.isArray(files) && files.length);
  if (!r || r.ok !== true || r.error || r.tussenstand) return false;
  // wv4963 (less is more): het resultaat van een voorstel uit Gmail staat naast de mail zelf (Meer) en het concept in het gesprek; niet ook nog als bericht in de app. Mislukt of met
  // bestanden: gewoon melden.
  if (/^\s*socev: Voorstel uit Gmail\s*$/.test(String(label || ''))) return !(Array.isArray(files) && files.length) && typeof r.output === 'string' && r.output.trim() !== '';
  if (!/^\s*machinekamer\s*:/i.test(String(label || ''))) return false;
  if (Array.isArray(files) && files.length) return false;
  return typeof r.output === 'string' && AGENT_STIL_RE.test(r.output.trim());
}
function agentStilAf(entry, jobId) {
  entry.rapport = 'stil';
  saveAgents();
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'agent-stil', job_id: jobId, label: String(entry.label || '').slice(0, 120) }));
}
/* agentStil:einde */
function sendReport(entry, result, attempt) {
  attempt = attempt || 1;
  if (!AGENT_WEBHOOK_URL) {
    entry.rapport = 'geen-webhook-geconfigureerd';
    return saveAgents();
  }
  const payload = {
    secret: AGENT_WEBHOOK_SECRET,
    job_id: entry.job_id,
    label: entry.label,
    chat_id: entry.chat_id || '',
    ok: !!result.ok,
    output: result.output || '',
    error: result.error || '',
    files: result.files || [],
    tussenstand: !!result.tussenstand,
    omgeving: entry.omgeving || ''   // wv424b (Fable wv424 #9): mk | smal | auto; AI - Agent-rapport zet "(smal)" bij een smalle machinekamer:-agent
  };
  postJson(AGENT_WEBHOOK_URL, payload, function (err) {
    if (!err) {
      entry.rapport = 'verzonden';
      return saveAgents();
    }
    if (attempt < 3) {
      entry.rapport = 'herkansing-' + attempt;
      saveAgents();
      setTimeout(function () { sendReport(entry, result, attempt + 1); }, 30000 * attempt);
    } else {
      // Niet stil laten verdwijnen: het register houdt vast dat het rapport
      // niet is afgeleverd; /agents en de heartbeat kunnen dit zien, en het
      // resultaat blijft 2 uur via /result ophaalbaar.
      entry.rapport = 'mislukt: ' + String(err.message || err).slice(0, 200);
      saveAgents();
    }
  });
}
  return { agentStil, agentStilAf, postJson, sendReport };
};
