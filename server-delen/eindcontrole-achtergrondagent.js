'use strict';
// server-delen/eindcontrole-achtergrondagent.js — uit server.js geknipt (regels 3428–3728 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { INACT_MS, IO, JOBOUT_DIR, collectFiles, eindLevendeLoper, fs, logError, path, projectDirFor, rolPrimair, runBrein, saveAgents, schrijfLog, sendReport, socevProjectDirFor, transcriptLees } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appBestandLinks, agentsReg, appBewaarAgent, appOpenKnip, rolEerste
// ── Eindcontrole achtergrondagent (4-10-2026, akkoord David: "2. Ja") ────────
// WAAROM. Op 3-10 22:10 kreeg David van agent bea9ff33b533f9e8 als eindrapport alleen
// "Waiting for the F5 round to finish." Gemeten in het transcript: de CLI blokkeerde
// `sleep 100`, de agent zette zijn wachtlus met run_in_background op de achtergrond en
// eindigde zijn beurt met een wachtzin; `claude -p` stopte (exit 0) en doodde die lus
// (uitvoerbestand: "[killed]"). Het werk zelf liep door; het rapport was een tussenzin.
// Gemeten gedrag van claude -p 2.1.288 (proeven 4-10): op achtergrond-SUBAGENTS en
// MONITORS wacht de CLI zelf; Bash-taken met run_in_background worden bij het einde
// van de beurt gedood; `nohup … &` overleeft in een eigen sessie (dus NIET in onze
// procesgroep), maar erft wel de omgeving - daarom de marker SOCEV_AGENT_RUN=<job>.
// Hermeten met claude -p 2.1.318 (wv2749, 8-11-2026, proeven A-G): de CLI wacht nu ook op
// achtergrond-Bash, tot diens eigen timeout (standaard 10 min, max 2 uur), en geeft het model
// daarna het resultaat; op achtergrond-subagents en monitors wacht hij hooguit
// CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS na de laatste beurt (standaard 10 min, daarna gestopt en
// is de eindtekst een tussenstand). Achtergrondagents krijgen die grens op 0 (onbeperkt): de
// pod begrenst zelf met INACT_MS (subagent-transcripts tellen als leven) en de bovengrens.
// WAT DIT DOET. Na het einde van de agentrun drie toetsen: (1) achtergrondtaken die
// volgens het transcript nog open stonden, (2) nog levende processen met onze marker,
// (3) een korte eindtekst die eruitziet als een wachtzin. Is er iets: eerst wachten op
// de levende processen (hooguit INACT_MS en nooit voorbij de bovengrens van de agent),
// dan dezelfde sessie hervatten met "rond af en geef je eindrapport" (hooguit
// EIND_RONDES_MAX keer). Lukt dat niet, dan begint het rapport met EIND_LET_OP.
// Status blijft 'running' tijdens wachten en hervatten: een containerherstart markeert
// de agent dan gewoon als afgebroken, en het slot telt eerlijk mee.
const EIND_MARKER = 'SOCEV_AGENT_RUN';
const EIND_RONDES_MAX = 2;
const EIND_POLL_MS = 15 * 1000;
const EIND_HERVAT_MIN_MS = 3 * 60 * 1000;
const EIND_WACHTZIN_MAX = 400;
const EIND_BEZINK_MS = 5 * 1000;   // MCP-servers e.d. sluiten vlak na de CLI af: pas na deze pauze telt een proces
const EIND_LET_OP = 'LET OP: tussenstand — de agent stopte terwijl er nog werk liep.';
const EIND_LET_OP_HERSTART = 'LET OP: tussenstand — de agent stopte terwijl er nog werk liep, en de pod herstartte tijdens het afwachten daarvan.';
// Gaat achter elke agentprompt, zodat het ook geldt als de opdrachtgever het vergat.
const AGENT_EINDREGEL = '[Systeem, eindregel: eindig je beurt nooit met een wachtzin; je laatste antwoord is je eindrapport. ' +
  'Moet je wachten, wacht dan binnen je beurt met een Bash-commando in de VOORGROND: een begrensde lus ' +
  '(bv. for i in $(seq 1 35); do <controle> && break; sleep 15; done) met een expliciete timeout tot 600000 ms, zo nodig herhaald. ' +
  'Achtergrondwerk (run_in_background) mag voor parallel werk: aan het eind wacht de CLI erop (Bash tot zijn eigen timeout, ' +
  'standaard 10 min, max 2 uur) en je krijgt het resultaat; verwerk dat in je eindrapport. Na 20 min zonder enig teken van leven stopt de pod de hele run. ' +
  // wv3732 (besluitenpagina nr 374 = 3C74): de app toont per afgeronde klus deze ene zin (Agents › Wat is er af, Wat ik vroeg, OVIS Code)
  'Begin je eindrapport met één regel "Uitkomst: …": één zin in gewone taal over wat er nu af of anders is, of wat je vond; lukte het niet, zeg dat in die zin. ' +
  // wv5055 (David 24-12-2026: OVIS Code moet zeggen "wat de wijzigingen zijn"): de regel die hij in OVIS Code onder Veranderd leest (code-nu.js)
  'Merkt David er iets van in een app of op een scherm, zet dan op de regel eronder "Merkbaar: …": hooguit 90 tekens over wat hij nu anders ziet of kan, zonder klusnummer, versienummer of vakwoord. ' +
  'Een bestand voor David (ook een APK) zet je in de uitvoermap en noem je bij naam; nooit een GitHub-link, die opent niet op zijn telefoon. ' +   // wv5358
  // wv4175 (besluitenpagina nr 375 = 3C75): de app maakt van deze slotregel een merkje in Te lezen (te-lezen.js slotregel); Mislukt en Probeer het staan bovenaan
  'Eindig je eindrapport met één regel "Voor David: …" met precies één van: "Niets doen", "Probeer het: <App › plek, met de link als die er is>", "Wacht: <waarop, bv. uitrol of zijn kaart>" of "Mislukt: <wat>".]';

function eindSlaap(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// Open achtergrondtaken aan het eind van de LAATSTE beurt in het transcript. Een nieuwe
// gewone prompt (ook onze hervatprompt) begint een nieuwe beurt: taken van een vorige
// `claude -p` zijn bij diens einde al gedood of afgewacht. Fail-open: geen of onleesbaar
// transcript = niets gevonden (de andere twee toetsen blijven staan).
function eindOpenTaken(cwd, sessionId, viaLoper) {
  if (!sessionId || !/^[A-Za-z0-9-]+$/.test(String(sessionId))) return [];
  let tekst;
  try { tekst = transcriptLees(path.join(viaLoper ? socevProjectDirFor(cwd) : projectDirFor(cwd), sessionId + '.jsonl')); } catch (e) { return []; }
  let open = {};
  const regels = tekst.split('\n');
  for (let i = 0; i < regels.length; i++) {
    if (!regels[i]) continue;
    let r; try { r = JSON.parse(regels[i]); } catch (e) { continue; }
    if (!r || r.isSidechain) continue;
    // Een taakmelding kan op drie plekken staan (gemeten): als user-bericht, als
    // queue-operation (enqueue) en als attachment 'queued_command' - die laatste zonder
    // user-bericht als de melding binnenkwam terwijl de agent nog bezig was.
    if (r.type === 'queue-operation' || r.type === 'attachment') {
      const q = (r.type === 'queue-operation') ? r.content : (r.attachment && r.attachment.prompt);
      if (typeof q === 'string') eindSluitTaken(open, q);
      continue;
    }
    if (r.type !== 'user') continue;
    const c = r.message && r.message.content;
    const tu = r.toolUseResult;
    let platte = null;
    if (typeof c === 'string') platte = c;
    else if (Array.isArray(c) && !c.some(function (x) { return x && x.type === 'tool_result'; })) {
      platte = c.map(function (x) { return (x && x.type === 'text') ? x.text : ''; }).join('\n');
    }
    if (platte !== null) {
      if (/^\s*<task-notification>/.test(platte)) eindSluitTaken(open, platte);
      // Nieuwe beurt - maar niet bij een compactsamenvatting midden in een lange beurt (review 4-10).
      else if (!r.isMeta && !r.isCompactSummary && !r.isVisibleInTranscriptOnly) open = {};
      continue;
    }
    if (tu && typeof tu === 'object') {
      if (tu.backgroundTaskId) open[String(tu.backgroundTaskId)] = 'opdracht';
      if (tu.isAsync && tu.agentId) open[String(tu.agentId)] = 'subagent';
      if (tu.resumedAgentId) open[String(tu.resumedAgentId)] = 'subagent';
      if (tu.taskId && tu.timeoutMs !== undefined) open[String(tu.taskId)] = 'monitor';
    }
    // TaskStop: de taak is bewust gestopt (ook als er geen melding meer volgt).
    if (tu && typeof tu === 'object' && (tu.task_id || tu.shell_id) && !tu.backgroundTaskId) delete open[String(tu.task_id || tu.shell_id)];
  }
  return Object.keys(open).map(function (id) { return { id: id, soort: open[id] }; });
}

// Een taakmelding sluit de taak - behalve een tussentijds Monitor-event.
function eindSluitTaken(open, tekst) {
  if (tekst.indexOf('<task-notification>') === -1) return;
  const re = /<task-notification>([\s\S]*?)<\/task-notification>/g;
  let m;
  while ((m = re.exec(tekst))) {
    const id = (/<task-id>([^<]+)<\/task-id>/.exec(m[1]) || [])[1];
    if (!id || !open[id]) continue;
    if (open[id] === 'monitor' && !/<status>/.test(m[1]) && !/expired|ended|stopped|exited/i.test(m[1])) continue;
    delete open[id];
  }
}

// Nog levende processen die van deze agentrun afstammen (ze erven de marker). Telt niet mee:
// een gedetacheerde uitrol en alles daaronder (sleep, curl, git: review 4-10, die erven de
// marker ook maar hebben zelf geen 'uitrol' in hun cmdline) - die wacht zelf tot er geen
// agent meer loopt, dus erop wachten is een impasse; en MCP-servers van de CLI.
function eindProcInfo(p) {
  let cmd = ''; try { cmd = fs.readFileSync('/proc/' + p + '/cmdline').toString().replace(/\0/g, ' ').trim(); } catch (e) { return null; }
  let ppid = 0, zombie = false;
  try {
    const st = fs.readFileSync('/proc/' + p + '/status', 'utf8');
    ppid = Number((/^PPid:\s+(\d+)/m.exec(st) || [])[1] || 0);
    zombie = /^State:\s+Z/m.test(st);
  } catch (e) { return null; }
  return { cmd: cmd, ppid: ppid, zombie: zombie };
}
function eindLevendeProcessen(jobId) {
  const zoek = Buffer.from(EIND_MARKER + '=' + jobId + '\0');
  const uit = [];
  let namen = [];
  try { namen = fs.readdirSync('/proc'); } catch (e) { return uit; }
  for (let i = 0; i < namen.length; i++) {
    const p = namen[i];
    if (!/^\d+$/.test(p) || Number(p) === process.pid) continue;
    let env; try { env = fs.readFileSync('/proc/' + p + '/environ'); } catch (e) { continue; }
    if (env.indexOf(zoek) === -1) continue;
    const info = eindProcInfo(p);
    if (!info || !info.cmd || info.zombie || /mcp/i.test(info.cmd)) continue;
    // Alleen voorouders die zelf ook de marker dragen (dus van deze run zijn): de cmdline van
    // een vreemde voorouder (bv. een andere claude met 'uitrol' in zijn prompt) zegt niets.
    let uitrol = false, q = info, n = 0;
    while (q && n++ < 30) {
      if (/uitrol/.test(q.cmd)) { uitrol = true; break; }
      if (q.ppid <= 1) break;
      let penv; try { penv = fs.readFileSync('/proc/' + q.ppid + '/environ'); } catch (e) { break; }
      if (penv.indexOf(zoek) === -1) break;
      q = eindProcInfo(q.ppid);
    }
    if (uitrol) continue;
    uit.push({ pid: Number(p), cmd: info.cmd.slice(0, 80) });
  }
  return uit;
}

// Kort, en de laatste zin is een eerste-persoons wachtzin ("Waiting for …", "ik wacht tot …",
// "zodra … meld ik me"). Bewust smal (review 4-10): korte eindrapporten zijn hier de norm, en
// "de build loopt nog" of "hij wacht op de akte" is een feit in een rapport, geen wachtzin.
function eindIsWachtzin(tekst) {
  const heel = String(tekst || '').trim();
  if (!heel || heel.length > EIND_WACHTZIN_MAX) return false;
  // Geciteerde tekst telt niet mee (proef 4-10: ik heb de zin "Waiting …" niet gebruikt).
  const zinnen = heel.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, '').split(/(?<=[.!?…])\s+|\n+/)
    .map(function (z) { return z.trim(); }).filter(Boolean);
  const z = zinnen.length ? zinnen[zinnen.length - 1] : '';
  if (!z) return false;
  if (/\b(niet|geen|niets|not|nothing|no longer|don'?t|hoef|hoeft)\b/i.test(z)) return false;
  if (/\b(akkoord|goedkeuring|bevestiging|besluit|beslissing|knop|approval|David)\b/i.test(z)) return false;
  return /^(still |now )?waiting\b/i.test(z) ||
    /\b(i'?ll|i will|i am|i'?m|let me|we'?ll|we are|we'?re|ik|we|wij)\b[^.!?]{0,40}\b(wait|waiting|wacht|wachten)\b/i.test(z) ||
    /\bzodra\b[^.!?]*\b(meld|rapporteer|laat ik|kom ik|ga ik|lever ik)\b/i.test(z) ||
    /\b(once|when)\b[^.!?]*\b(i'?ll|i will)\b[^.!?]*\b(report|check|continue|follow up|get back)\b/i.test(z) ||
    /\b(i'?ll|i will)\b[^.!?]*\b(report|check|continue|follow up|get back)\b[^.!?]*\b(once|when)\b/i.test(z);
}

function eindBevindingen(taken, procs, wachtzin) {
  const regels = [];
  taken.forEach(function (t) {
    regels.push('- ' + (t.soort === 'opdracht' ? 'achtergrondopdracht ' + t.id + ': gestopt bij het einde van de beurt'
      : (t.soort === 'subagent' ? 'subagent ' + t.id + ': liep nog' : 'monitor ' + t.id + ': liep nog')));
  });
  procs.forEach(function (p) { regels.push('- proces ' + p.pid + ' liep nog' + (p.klaar ? ' bij het einde van je beurt (inmiddels klaar)' : '') + ': ' + p.cmd); });
  if (wachtzin) regels.push('- de eindtekst is een wachtzin, geen eindrapport');
  return regels;
}

function eindHervatPrompt(taken, procs, wachtzin, gewachtMs) {
  return '[Systeem, eindcontrole van de pod: je beurt eindigde terwijl er nog werk liep, dus je laatste tekst is geen eindrapport.\n' +
    eindBevindingen(taken, procs, wachtzin).join('\n') + '\n' +
    (gewachtMs > 0 ? 'De pod heeft ' + Math.round(gewachtMs / 1000) + ' s gewacht op de nog lopende processen.\n' : '') +
    (taken.some(function (t) { return t.soort === 'opdracht'; }) ? 'Achtergrondopdrachten van je vorige beurt zijn gestopt; hun uitvoer is onvolledig. ' : '') +
    'Controleer zelf de werkelijke stand ' +
    '(synchroon, in de voorgrond, geen run_in_background), maak af wat nog nodig is en geef daarna je eindrapport ' +
    'in het eindformaat van de opdracht. Rond af en geef je eindrapport. Eindig niet met een wachtzin.]';
}

// wv5358 (David 29-12-2026: "nooit een GitHub-link"): de fout die de klus terugkrijgt als het bestand achter zo'n link ontbreekt
function eindBestandPrompt(namen, outdir, jobId) {
  return '[Systeem, eindcontrole van de pod: FOUT in je eindrapport. Je geeft David een GitHub-link naar ' + namen.join(', ') + ', maar dat bestand staat niet in je uitvoermap. ' +
    'De repo is privé en de link opent niet op zijn telefoon.\nZet het bestand zelf, onder precies die naam, in ' + outdir + ' en geef daarna je volledige eindrapport opnieuw, in hetzelfde formaat. ' +
    'De pod maakt van de link dan het bestand in de app. Is het bestand niet voor David bedoeld, laat de link dan weg. Zette je zo\'n link ook op een kaart, gebruik daar ' +
    'https://app.socev.dev/?app=bestanden&bestand=' + jobId + '/<n> (n = volgnummer in de uitvoermap, een enkel bestand = 1). Doe verder niets opnieuw.]';
}

// Voorlopig resultaat op schijf zolang de eindcontrole loopt: herstart de container intussen,
// dan stuurt de pod het bij het opstarten alsnog (met LET OP) in plaats van het weg te gooien.
function eindVoorlopigPad(jobId) { return path.join(JOBOUT_DIR, jobId + '.voorlopig.txt'); }
function eindBewaarVoorlopig(jobId, tekst, entry) {
  try {
    fs.mkdirSync(JOBOUT_DIR, { recursive: true });
    fs.writeFileSync(eindVoorlopigPad(jobId), String(tekst || ''), { mode: 0o600 });
    entry.voorlopig = true; saveAgents();
  } catch (e) { logError('eindcontrole-voorlopig', e); }
}

// Toetst het resultaat van een agentrun en hervat of markeert zo nodig. Muteert niets
// buiten r; gooit nooit (fail-open: bij een interne fout het oorspronkelijke resultaat).
// Slechtste geval (review 4-10): samen hooguit één INACT_MS wachten over alle rondes, en
// alles binnen t0 + maxMs; daarna heeft runClaude zijn eigen watchdog (+~50 s).
async function eindcontrole(jobId, keuze, r, outdir, cwd, runOpts, t0, maxMs, entry) {
  const origineel = r;
  const progress = runOpts.progress || {};
  // Processen die de agent al in een hervatprompt kreeg voorgelegd: liepen die na zijn
  // eindrapport bewust door (bv. een daemon), dan niet nóg eens afwachten.
  const bekend = {};
  // wv715: processen onder socev ziet eindLevendeProcessen niet (environ dicht): die komen via de loper ('leeft').
  async function nieuwe() {
    const l = eindLevendeProcessen(jobId).concat(runOpts.loper ? await eindLevendeLoper(jobId) : []);
    return l.filter(function (p) { return !bekend[p.pid]; });
  }
  let wachtBudget = INACT_MS, linkGevraagd = false;
  try {
    for (let ronde = 0; ; ronde++) {
      if (!r || !r.ok) return r;   // fouten en afbrekingen houden hun eigen melding
      const taken = (r.runtime === 'claude') ? eindOpenTaken(cwd, r.session_id, runOpts.loper) : [];
      const wachtzin = eindIsWachtzin(r.output);
      let procs = await nieuwe();
      if (procs.length) { await eindSlaap(EIND_BEZINK_MS); procs = await nieuwe(); }
      if (!taken.length && !procs.length && !wachtzin) {
        // wv5358: het rapport wijst naar een bestand op GitHub dat niet in de uitvoer zit → één keer terug naar de klus
        const mist = !linkGevraagd && !entry.intern_stil && typeof S.appBestandLinks === 'function' ? S.appBestandLinks(r.output, jobId, outdir).ontbreekt : [];
        if (mist.length && ronde < EIND_RONDES_MAX && r.session_id && !r.fallback_van && t0 + maxMs - Date.now() >= EIND_HERVAT_MIN_MS) {
          linkGevraagd = true;
          schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'eindcontrole', job_id: jobId, ronde: ronde, bestand_ontbreekt: mist.length }));
          eindBewaarVoorlopig(jobId, r.output, entry);
          entry.eindcontrole = 'hervat (bestand ontbreekt)'; saveAgents();
          const r3 = await runBrein(keuze.runtime, eindBestandPrompt(mist, outdir, jobId), r.session_id, outdir, cwd, keuze.model, Object.assign({}, runOpts, { maxMs: t0 + maxMs - Date.now() }));
          if (!r3 || !r3.ok || !String(r3.output || '').trim()) return r;
          r3.eindcontrole_rondes = ronde + 1;
          r = r3;
          continue;
        }
        if (ronde > 0) { entry.eindcontrole = 'hervat ' + ronde + 'x, afgerond'; saveAgents(); }
        return r;
      }
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'eindcontrole', job_id: jobId, ronde: ronde,
        open_taken: taken.length, processen: procs.length, wachtzin: wachtzin ? 1 : 0 }));
      eindBewaarVoorlopig(jobId, r.output, entry);
      // Alleen nog een wachtzin, zonder meetbaar lopend werk, na een hervatting: niet nog eens.
      const alleenWachtzin = !taken.length && !procs.length;
      const magHervatten = ronde < EIND_RONDES_MAX && !(alleenWachtzin && ronde > 0) && r.session_id && !r.fallback_van;
      // Wachten heeft alleen zin als er daarna nog hervat kan worden.
      if (!magHervatten || t0 + maxMs - Date.now() < EIND_HERVAT_MIN_MS) return eindMarkeer(r, taken, procs, wachtzin, entry, null);
      const procsBijEinde = procs.slice();
      let gewachtMs = 0;
      if (procs.length && wachtBudget > 0) {
        const start = Date.now();
        const grens = Math.min(t0 + maxMs - EIND_HERVAT_MIN_MS, start + wachtBudget);
        entry.eindcontrole = 'wacht op ' + procs.length + ' proces(sen)'; saveAgents();
        while (procs.length && Date.now() + EIND_POLL_MS <= grens) {
          await eindSlaap(EIND_POLL_MS);
          procs = await nieuwe();
          progress.running_ms = Date.now() - t0; progress.last_activity_ms = 0;
        }
        gewachtMs = Date.now() - start;
        wachtBudget -= gewachtMs;
      }
      const rest = t0 + maxMs - Date.now();
      if (rest < EIND_HERVAT_MIN_MS) return eindMarkeer(r, taken, procs, wachtzin, entry, null);
      const nogLevend = {};
      procs.forEach(function (p) { nogLevend[p.pid] = true; });
      const procsVoorPrompt = procsBijEinde.map(function (p) { return Object.assign({}, p, { klaar: !nogLevend[p.pid] }); });
      procsBijEinde.forEach(function (p) { bekend[p.pid] = true; });
      entry.eindcontrole = 'hervat (ronde ' + (ronde + 1) + ')'; saveAgents();
      const r2 = await runBrein(keuze.runtime, eindHervatPrompt(taken, procsVoorPrompt, wachtzin, gewachtMs), r.session_id,
        outdir, cwd, keuze.model, Object.assign({}, runOpts, { maxMs: rest }));
      if (!r2 || !r2.ok || !String(r2.output || '').trim()) return eindMarkeer(r, taken, procs, wachtzin, entry, r2);
      r2.eindcontrole_rondes = ronde + 1;
      r = r2;
    }
  } catch (e) {
    logError('eindcontrole', e);
    return origineel;
  }
}

// Na een containerherstart: agents die midden in hun eindcontrole zaten, krijgen alsnog hun
// rapport (voorlopige tekst + bestanden uit hun outdir), gemarkeerd als tussenstand. Uitgesteld,
// zodat alle constanten en functies van dit bestand bestaan. Passief (uitwijk stap 3): laten liggen; status en
// 'voorlopig' blijven staan, dus een volgende start als primair levert ze alsnog.
setTimeout(function () {
  S.rolEerste.then(function () { if (rolPrimair()) naHerstartTussenstand(); });
}, 5000).unref();
function naHerstartTussenstand() {
  for (const id in S.agentsReg) {
    const a = S.agentsReg[id];
    if (!a || !a.voorlopig || a.status !== 'afgebroken-containerherstart') continue;
    a.voorlopig = false;
    let tekst = ''; try { tekst = fs.readFileSync(eindVoorlopigPad(id), 'utf8'); } catch (e) {}
    let files = []; try { files = collectFiles(path.join(IO, id, 'out')); } catch (e) {}
    try { fs.rmSync(eindVoorlopigPad(id), { force: true }); } catch (e) {}
    a.eindcontrole = 'tussenstand gemeld na herstart';
    saveAgents();
    if (typeof S.appOpenKnip === 'function') tekst = S.appOpenKnip(tekst, '');   // wv1712 (Fable diff #3): ook de tussenstand zonder [OPEN …]
    if (typeof S.appBestandLinks === 'function') tekst = S.appBestandLinks(tekst, id, path.join(IO, id, 'out')).tekst;   // wv5358
    const output = EIND_LET_OP_HERSTART + '\n\nWat de agent als laatste schreef:\n' + (tekst.trim() || '(geen tekst)');
    sendReport(a, { ok: true, tussenstand: true, files: files, output: output });
    // wv364: dezelfde bestanden ook in de tab Bestanden (na collectFiles: appBewaar verplaatst ze), dan pas de jobmap weg.
    try { S.appBewaarAgent(id, a, path.join(IO, id, 'out'), output, true, true); } catch (e) { logError('herstart-appbewaar', e); }
    try { fs.rmSync(path.join(IO, id), { recursive: true, force: true }); } catch (e) {}
  }
}

function eindMarkeer(r, taken, procs, wachtzin, entry, mislukt) {
  const kop = EIND_LET_OP + '\n' + eindBevindingen(taken, procs, wachtzin).join('\n') +
    (mislukt ? '\n- afronden in dezelfde sessie lukte niet' + (mislukt.error ? ' (' + String(mislukt.error).slice(0, 120) + ')' : '') : '') +
    '\n\nWat de agent als laatste schreef:\n';
  entry.eindcontrole = 'tussenstand gemeld'; saveAgents();
  return Object.assign({}, r, { output: kop + (String(r.output || '').trim() || '(geen tekst)'), tussenstand: true });
}
  return { AGENT_EINDREGEL, EIND_MARKER, eindIsWachtzin, eindProcInfo, eindVoorlopigPad, eindcontrole };
};
