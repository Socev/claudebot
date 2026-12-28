'use strict';
// server-delen/v2-push-agentrapport-n8n.js — uit server.js geknipt (regels 3345–3426 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AGENT_WEBHOOK_SECRET, AGENT_WEBHOOK_URL, HOME, crypto, fs, http, https, path, saveAgents, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_KANALEN, agentsReg, appLogLees, berichtBestandIntern, berichtIntern, logError, rolPrimair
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
// ── wv5301 (28-12-2026): een agentrapport raakt niet meer kwijt ──
// 27-12 20:30 gaf de webhook drie keer 500 binnen anderhalve minuut; daarna gaf de pod het op en moest David de bestanden zelf vinden. Nu staat een
// rapport tot het bezorgd is op schijf (HOME/agent-rapport-wacht/<job>.json, 0600, zonder het geheim) en volgen er pogingen na 30 s, 1 min, 10 min en
// 1 uur; lukt ook dat niet, dan zet de pod het zelf in de app (dezelfde weg, tekst en plek als n8n; 23-07 pas om 07:00). Een herstart
// maakt niets meer kapot: rapportRonde (vanuit weesRonde, elke 30 s, alleen primair) pakt een bestand zonder lopende timer weer op.
// Nooit dubbel: vóór elke herkansing kijkt rapportAlBezorgd of het rapport er toch al is (een time-out kan een geslaagde aflevering zijn), en
// /bericht herkent hetzelfde rapport van dezelfde klus aan de inhoud (berichtRapportSleutel), ook als n8n het pas later brengt.
const RAPPORT_WACHT_DIR = path.join(HOME, 'agent-rapport-wacht');
const RAPPORT_PAUZES_MS = [30 * 1000, 60 * 1000, 10 * 60 * 1000, 60 * 60 * 1000];   // na poging 1, 2, 3 en 4; na poging 5 zelf in de app
const RAPPORT_ZELF_PAUZE_MS = 60 * 60 * 1000, RAPPORT_ZELF_MAX = 24;
const RAPPORT_BESTANDEN_MAX = 40 * 1000 * 1000;   // tekens base64 op schijf; daarboven alleen de tekst (de bestanden staan bij de klus in Werkbestanden)
const rapportBezig = {};   // sleutel -> true zolang er in dit proces een timer of poging voor loopt
function rapportSleutel(p) { return p.job_id + (p.tussenstand ? '-tussenstand' : ''); }
function rapportPad(sl) { return path.join(RAPPORT_WACHT_DIR, sl + '.json'); }
function rapportStand(p, stand) {
  const e = S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, p.job_id) ? S.agentsReg[p.job_id] : null;
  if (e) { e.rapport = stand; saveAgents(); }
}
function rapportLog(p, uitkomst, extra) {
  schrijfLog(JSON.stringify(Object.assign({ t: new Date().toISOString(), soort: 'agent-rapport', job_id: p.job_id, uitkomst: uitkomst }, extra || {})));
}
function rapportWeg(w) { try { fs.rmSync(rapportPad(rapportSleutel(w.payload)), { force: true }); } catch (e) { S.logError('agent-rapport', e); } }
function rapportBewaar(w) {
  const pad = rapportPad(rapportSleutel(w.payload)), tmp = pad + '.nieuw';
  try {
    const som = (w.payload.files || []).reduce(function (t, f) { return t + String((f && f.content_base64) || '').length; }, 0);
    if (som > RAPPORT_BESTANDEN_MAX) w.payload.files = [];
    fs.mkdirSync(RAPPORT_WACHT_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify(w), { mode: 0o600 });
    fs.renameSync(tmp, pad);
  } catch (e) { S.logError('agent-rapport', e); }   // niet op schijf: de timer in dit proces loopt gewoon door
}
// Wie het krijgt en hoe het heet: gelijk aan n8n AI - Agent-rapport (Valideer, Bouw bericht)
function rapportBericht(p) {
  let label = String(p.label || 'agent').slice(0, 120), route = 'socev';
  const m = label.match(/^\s*(socev|david|machinekamer)\s*:\s*(.*)$/i);
  if (m) { route = m[1].toLowerCase(); label = (m[2] || '').trim() || label; }
  if (route === 'machinekamer' && p.omgeving === 'smal') label = (label + ' (smal)').slice(0, 130);
  let raw = String(p.output || '').trim();
  if (!p.ok && p.error) raw = 'Fout: ' + p.error + (raw ? '\n\n' + raw : '');
  if (!raw) raw = '(geen tekstuele output)';
  return { route: route, kanaal: route === 'machinekamer' ? 'machinekamer' : 'hoofd',
    agent_job: p.job_id, tekst: ((p.ok ? '🤖 Agentrapport — ' : '⚠️ Agent mislukt — ') + label + '\n\n' + raw).slice(0, 60000) };
}
// Socev krijgt een rapport van n8n te wegen via POST /run met agent_job; de tekst staat na deze kop (n8n AI - Agent-rapport, Prompt voor Socev).
const RAPPORT_SOCEV_KOP = '--- RAPPORT VAN DE AGENT ---\n';
function rapportHash(t) { return crypto.createHash('sha256').update(String(t).replace(/\r\n?/g, '\n').trim()).digest('hex').slice(0, 16); }
function rapportGewogen(jobId, prompt) {
  const e = S.agentsReg && Object.prototype.hasOwnProperty.call(S.agentsReg, jobId) ? S.agentsReg[jobId] : null, i = String(prompt || '').indexOf(RAPPORT_SOCEV_KOP);
  if (!e || i < 0) return;
  e.gewogen = (Array.isArray(e.gewogen) ? e.gewogen : []).concat([rapportHash(String(prompt).slice(i + RAPPORT_SOCEV_KOP.length))]).slice(-4);
  saveAgents();
}
function rapportVoorSocev(p) {
  let t = String(p.output || '').trim();
  if (!p.ok && p.error) t = 'FOUT: ' + p.error + (t ? '\n\n' + t : '');
  if (!t) t = '(geen tekstuele output)';
  return t.length > 60000 ? t.slice(0, 60000) + '\n[...afgekapt door n8n]' : t;
}
// Is precies dit rapport er toch al? socev: Socev kreeg het te wegen (gewogen); machinekamer en david: het staat in het app-log (bij een
// app-klus in het gesprek van die app). Niet te lezen of net anders = nog niet bezorgd; dan vangt /bericht een dubbele.
async function rapportAlBezorgd(w) {
  const p = w.payload, b = rapportBericht(p), e = S.agentsReg && S.agentsReg[p.job_id];
  if (e && Array.isArray(e.gewogen) && e.gewogen.indexOf(rapportHash(rapportVoorSocev(p))) >= 0) return true;
  const kanalen = b.kanaal === 'machinekamer' ? Object.keys(S.APP_KANALEN || {}).filter(function (k) { return k === 'machinekamer' || k.indexOf('code-') === 0; }) : ['hoofd'];
  for (const k of kanalen) {
    let regels = [];
    try { regels = await S.appLogLees(k); } catch (err) { continue; }
    if (regels.some(function (x) { return x && x.agent_job === p.job_id && String(x.antwoord || '') === b.tekst; })) return true;
  }
  return false;
}
// Milliseconden tot 07:00 Nederlandse tijd als het nu stille uren zijn (23-07), anders 0
function rapportStilMs(t) {
  const d = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t)).split(':').map(Number);
  if (d[0] >= 7 && d[0] < 23) return 0;
  return (((7 - d[0] + 24) % 24) * 60 - d[1]) * 60 * 1000;
}
function rapportPlan(w, ms) {
  const sl = rapportSleutel(w.payload);
  rapportBezig[sl] = true;
  setTimeout(function () {
    if (!S.rolPrimair()) { delete rapportBezig[sl]; return; }   // passief: het bestand blijft staan, de ronde pakt het als primair op
    rapportHerkans(w).catch(function (e) { S.logError('agent-rapport', e); delete rapportBezig[sl]; });
  }, Math.max(0, ms)).unref();
}
function rapportMis(w, err, pauze) {
  w.fout = String((err && err.message) || err).slice(0, 200);
  w.volgende = Date.now() + pauze;
  rapportStand(w.payload, 'herkansing-' + w.poging);
  rapportBewaar(w);
  rapportLog(w.payload, 'mislukt', { poging: w.poging, fout: w.fout, volgende: new Date(w.volgende).toISOString() });
  rapportPlan(w, pauze);
}
function rapportKlaar(w, hoe) {
  rapportStand(w.payload, 'verzonden');
  rapportWeg(w);
  delete rapportBezig[rapportSleutel(w.payload)];
  if (w.poging > 1 || hoe !== 'webhook') rapportLog(w.payload, 'bezorgd', { poging: w.poging, hoe: hoe });
}
function rapportStuur(w) {
  postJson(AGENT_WEBHOOK_URL, Object.assign({ secret: AGENT_WEBHOOK_SECRET }, w.payload), function (err) {
    if (!err) return rapportKlaar(w, 'webhook');
    rapportMis(w, err, RAPPORT_PAUZES_MS[Math.min(w.poging, RAPPORT_PAUZES_MS.length) - 1]);
  });
}
async function rapportHerkans(w) {
  if (!w.bericht && await rapportAlBezorgd(w)) return rapportKlaar(w, 'was er al');
  w.poging++;
  if (!w.bericht && w.poging <= RAPPORT_PAUZES_MS.length + 1) return rapportStuur(w);
  const b = rapportBericht(w.payload);
  if (b.route === 'socev' && AGENT_STIL_RE.test(String(w.payload.output || '').trim())) return rapportKlaar(w, 'niets te melden');
  const stil = rapportStilMs(Date.now());
  if (stil) { w.poging--; w.volgende = Date.now() + stil; rapportBewaar(w); return rapportPlan(w, stil); }
  let mis = '';
  if (!w.bericht) {
    const r = await S.berichtIntern({ kanaal: b.kanaal === 'machinekamer' ? 'machinekamer' : 'hoofd', bron: b.kanaal === 'machinekamer' ? 'agentrapport' : 'agentrapport-david', klasse: 'normaal', tekst: b.tekst, agent_job: b.agent_job });
    if (r && r.status === 200 && r.j && r.j.ok) { w.bericht = r.j.id; rapportBewaar(w); } else mis = 'zelf in de app zetten gaf ' + (r ? r.status : '?');
  }
  if (w.bericht) {
    // De bestanden erbij; een bestand dat er al hangt herkent /bericht/bestand aan zijn inhoud. Geweigerd (te groot, geen ruimte) = klaar: het staat
    // nog bij de klus in Werkbestanden. Een storing = straks alleen de rest.
    const rest = [];
    for (const f of w.payload.files || []) {
      if (!f || !f.name || !f.content_base64) continue;
      const q = await S.berichtBestandIntern({ id: w.bericht, naam: f.name, base64: f.content_base64 });
      if (q && q.status === 200) continue;
      if (q && ((q.status >= 400 && q.status < 500) || q.status === 507)) rapportLog(w.payload, 'bestand geweigerd', { status: q.status });
      else rest.push(f);
    }
    if (!rest.length) return rapportKlaar(w, 'zelf in de app');
    w.payload.files = rest; mis = rest.length + ' bestand(en) nog niet bij het bericht';
  }
  if (w.poging >= RAPPORT_PAUZES_MS.length + 1 + RAPPORT_ZELF_MAX) {
    rapportStand(w.payload, 'mislukt: ' + String(w.fout || 'onbekend').slice(0, 200));
    rapportWeg(w); delete rapportBezig[rapportSleutel(w.payload)];
    return rapportLog(w.payload, 'opgegeven', { poging: w.poging });
  }
  rapportMis(w, new Error(mis), RAPPORT_ZELF_PAUZE_MS);
}
function rapportRonde() {
  let namen = [];
  try { namen = fs.readdirSync(RAPPORT_WACHT_DIR); } catch (e) { return 0; }
  let n = 0;
  namen.forEach(function (f) {
    const m = /^([a-f0-9]{16}(?:-tussenstand)?)\.json$/.exec(f);
    if (!m || rapportBezig[m[1]]) return;
    let w = null;
    try { w = JSON.parse(fs.readFileSync(path.join(RAPPORT_WACHT_DIR, f), 'utf8')); } catch (e) { S.logError('agent-rapport', e); }
    if (!w || !w.payload || rapportSleutel(w.payload) !== m[1] || !(w.poging >= 1)) { try { fs.renameSync(path.join(RAPPORT_WACHT_DIR, f), path.join(RAPPORT_WACHT_DIR, f + '.kapot')); } catch (e) {} return; }
    rapportPlan(w, (Number(w.volgende) || 0) - Date.now()); n++;
  });
  return n;
}
function sendReport(entry, result) {
  if (!AGENT_WEBHOOK_URL) {
    entry.rapport = 'geen-webhook-geconfigureerd';
    return saveAgents();
  }
  const w = { poging: 1, sinds: Date.now(), payload: {
    job_id: entry.job_id,
    label: entry.label,
    chat_id: entry.chat_id || '',
    ok: !!result.ok,
    output: result.output || '',
    error: result.error || '',
    files: result.files || [],
    tussenstand: !!result.tussenstand,
    omgeving: entry.omgeving || ''   // wv424b (Fable wv424 #9): mk | smal | auto; AI - Agent-rapport zet "(smal)" bij een smalle machinekamer:-agent
  } };
  rapportBezig[rapportSleutel(w.payload)] = true;
  rapportBewaar(w);   // vóór de eerste poging: ook een herstart midden in die poging verliest het rapport niet
  rapportStuur(w);
}
  return { agentStil, agentStilAf, postJson, rapportGewogen, rapportRonde, sendReport };
};
