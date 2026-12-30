'use strict';
// server-delen/achtergrondagent.js — uit server.js geknipt (regels 3746–3946 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { denkstand, AGENT_EINDREGEL, CODEX_HOME, CODEX_MK, CODEX_MK_BEWAAR, CODEX_MK_HOME, CODEX_MK_VERBRUIK, DEFAULT_WS, EIND_MARKER, HOME, INACT_MS, IO, MK_GEHEUGEN, MK_TEKST, PORT, VROEG_LEVEN_MS, WERKVOORRAAD_PY, WORKSPACES, account2Klaar, account2Token, accountStand, agentFoutcode, agentStil, agentStilAf, autoNaAfloop, collectFiles, crypto, eindVoorlopigPad, eindcontrole, fs, jobEindLog, jobs, lessenBlok, logError, loperJobmap, loperVoorAgent, nu, path, runBrein, runMetFallback, saveAgents, schrijfLog, sendReport, spillIfLarge, terraSleutels, wachtOpStartbeurt } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_OPEN_LEEG, AUTO_AGENT_ENV_MAG, AUTO_AGENT_VERBODEN, agentIsMk, agentsReg, appBewaarAgent, appBestandLinks, appBewaarNoot, appN8nBasis, appOpenKnip, socevSmalOpts, vakpodcastAfloop, wkVoorwerkAfloop, zoekUitAfloop
// ── v2: achtergrondagent — niet geserialiseerd, eigen limieten, push aan het eind
// wv2081: lopende Terra-bundels in het register (eigen plek naast MAX_AGENTS).
function terraLopend() {
  let n = 0;
  for (const id in S.agentsReg) { const a = S.agentsReg[id]; if (a && a.terra && (a.status === 'running' || a.status === 'pending')) n++; }
  return n;
}
// wv2081: één Terra-bundel via codex-mk.js. De codex-run zelf gaat langs runBrein (uitzondering op mk-alleen-claude, alleen met een
// groene vóórtoets); werkvoorraad.py draait daarna als claude met de volle omgeving (terra-toepas / terra-staat), zonder model.
async function terraBundel(jobId, wv, prompt, base, outdir, maxMs, progress, entry) {
  const sleutel = crypto.randomBytes(24).toString('hex');
  terraSleutels[sleutel] = jobId;
  try {
    const geh = MK_TEKST ? MK_TEKST.geheugenToets(MK_GEHEUGEN) : { ok: false };
    const envPy = Object.assign({}, process.env, { SOCEV_AGENT_RUN: jobId, TERRA_POORT_JS: path.join(__dirname, 'codex-mk.js') });
    delete envPy.CLAUDE_OAUTH_TOKEN_2;
    return await CODEX_MK.bundel({ wvId: wv, jobId: jobId, prompt: prompt, base: base, outdir: outdir, home: CODEX_MK_HOME, echteHome: HOME,
      authDoel: path.join(CODEX_HOME, 'auth.json'), instructies: CODEX_MK.instructies(MK_TEKST, MK_GEHEUGEN, geh.ok),
      leesUrl: 'http://127.0.0.1:' + PORT + '/mk/n8n-lees', sleutel: sleutel, verbruikPad: CODEX_MK_VERBRUIK, bewaarMap: CODEX_MK_BEWAAR,
      maxMs: Math.min(maxMs || 30 * 60 * 1000, 30 * 60 * 1000), progress: progress, path: process.env.PATH,
      opSpawn: function (i) { if (entry) { entry.pid = i.pid; entry.transcript = null; entry.gebruiker = 'claude'; saveAgents(); } },
      draai: function (ro) {
        return runBrein('codex', ro.prompt, '', outdir, ro.cwd, CODEX_MK.MODEL, { tekst: 'mk', terra: { voortoets: ro.voortoets, home: ro.home, wv: wv, run: ro } });
      },
      py: CODEX_MK.pyRunner(WERKVOORRAAD_PY, envPy) });
  } catch (e) {
    logError('terra-bundel', e);
    return { ok: false, error: 'terra-fout', output: 'De Terra-bundel faalde in de pod: ' + String(e && e.message || e).slice(0, 200) +
      '. De tikker zet de leden bij het afsluiten terug naar de Sonnet-bundel.' };
  } finally { delete terraSleutels[sleutel]; }
}
// wv2081: GET /mk/n8n-lees/… voor de Terra-run (jobsleutel in x-mk-sleutel): runlijst, één run met per knoop items en status,
// workflowmetadata. Geen itemdata, geen schrijfacties; andere methode = 405, ander pad = 404.
async function mkN8nLeesGet(pad) {
  const b = S.appN8nBasis(), k = process.env.N8N_API_KEY;
  if (!b || !k) throw new Error('n8n-API niet ingesteld');
  const r = await fetch(b + '/api/v1' + pad, { headers: { 'X-N8N-API-KEY': k, accept: 'application/json' }, signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (!r.ok) { const e = new Error('n8n http ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
function mkN8nLeesRoute(req, res) {
  function stuur(code, o) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }
  if (!CODEX_MK) return stuur(404, { ok: false, error: 'niet-gevonden' });
  const r = CODEX_MK.n8nLeesPad(req.method, req.url);
  if (r.fout === 405) { res.setHeader('Allow', 'GET'); return stuur(405, { ok: false, error: 'alleen-get' }); }
  const sl = String(req.headers['x-mk-sleutel'] || '');
  const jid = sl && Object.prototype.hasOwnProperty.call(terraSleutels, sl) ? terraSleutels[sl] : null;
  if (!jid || !(S.agentsReg[jid] && S.agentsReg[jid].terra && S.agentsReg[jid].status === 'running')) return stuur(401, { ok: false, error: 'sleutel' });
  if (r.fout) return stuur(r.fout, { ok: false, error: r.fout === 400 ? 'ongeldige-parameter' : 'niet-gevonden' });
  CODEX_MK.n8nLees(r, mkN8nLeesGet).then(function (o) { stuur(200, Object.assign({ ok: true }, o)); },
    function (e) { stuur(e && e.status === 404 ? 404 : 502, { ok: false, error: e && e.status === 404 ? 'niet-gevonden' : 'n8n-onbereikbaar' }); });
}

async function processAgent(jobId, prompt, explicitSession, ws, keuze, maxMs) {
  const base = path.join(IO, jobId);
  const indir = path.join(base, 'in');
  const outdir = path.join(base, 'out');
  const space = WORKSPACES[ws];
  const j = jobs[jobId];
  const entry = S.agentsReg[jobId];
  // Zelfde guard als in processJob. Extra hier: het agentregister overleeft een
  // containerherstart, dus een agent die nooit begint zou anders eeuwig op 'pending'
  // blijven staan - onzichtbaar afgebroken, maar wel een bezet slot van
  // MAX_AGENTS en een lopende agent in /agents.
  if (!j) {
    logError('job-verdwenen', { name: 'JobWeg', code: 'processAgent' });
    if (entry) {
      entry.status = 'done';
      entry.ok = false;
      entry.ended = Date.now();
      entry.rapport = 'niet gestart: job was al opgeruimd';
      saveAgents();
    }
    return;
  }
  // Stoppen terwijl hij nog op zijn startbeurt wacht (pending, tot 20 s per agent ervoor): de start vervalt
  // (5-10-2026, review wachtrij spraakkastje; daarvoor gaf stop 'loopt-niet' en liep de agent gewoon).
  let stopVoorStart = false;
  j.progress = { stoppen: function () { stopVoorStart = true; } };
  let appRapport = null;   // Socev-app (wv98): eindrapport voor de tab Agents (alleen routes machinekamer: en david:)
  try {
    fs.mkdirSync(indir, { recursive: true });
    fs.mkdirSync(outdir, { recursive: true });
    if (j.terra) {   // wv2081: Terra-nacontrolebundel; geen lessenblok, geen eindcontrole (codex-mk.js + terra-toepas)
      await wachtOpStartbeurt();
      j.status = 'running'; j.started = Date.now(); j.progress = {}; j.runtime = 'codex';
      entry.status = 'running'; entry.runtime = 'codex'; saveAgents();
      const r = stopVoorStart ? { ok: false, error: 'afgebroken-gestopt', output: 'De Terra-bundel is gestopt voordat hij begon; er is niets gedaan.' }
        : await terraBundel(jobId, j.terra, prompt, base, outdir, maxMs, j.progress, entry);
      r.files = []; r.workspace = ws;   // uitkomst.json staat bewaard in scripts-staat/codex-mk-uitkomst; geen bijlage in het rapport
      const volledig = typeof r.output === 'string' ? r.output : '';
      appRapport = volledig || (r.error ? 'Mislukt: ' + String(r.error) : '');
      j.status = 'done'; j.done_at = Date.now(); j.result = spillIfLarge(jobId, r);
      jobEindLog(jobId, j, ws);
      entry.status = 'done'; entry.ok = !!r.ok; entry.error = agentFoutcode(r.error); entry.ended = Date.now(); saveAgents();
      sendReport(entry, Object.assign({}, r, { output: volledig }));
      return;
    }
    const lesblok = await lessenBlok(prompt, (entry && entry.chat_id) || '', (entry && entry.label) || '');
    const fullPrompt = lesblok + prompt + '\n\n' + space.hint(indir, outdir) + '\n' + AGENT_EINDREGEL;
    await wachtOpStartbeurt();
    j.status = 'running'; j.started = Date.now(); j.progress = {}; j.runtime = keuze.runtime;
    entry.status = 'running'; entry.runtime = keuze.runtime; saveAgents();
    let t0 = Date.now();
    const runOpts = { progress: j.progress, maxMs: maxMs, inactMs: INACT_MS, lastFile: path.join(base, 'codex-last.md'), env: {} };
    runOpts.env[EIND_MARKER] = jobId;
    runOpts.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '0';   // wv2749: CLI wacht op achtergrond-subagents; INACT_MS en maxMs begrenzen
    runOpts.account = 2;   // wv781: achtergrondagents op het tweede abonnement (kiesAccount valt terug op 1 als het niet mag)
    if (accountStand().agents === 2 && !account2Klaar()) { try { await account2Token(); } catch (e) {} }   // Fable wv781 #3: ook vlak na een podstart
    const opSpawnWv781 = function () { entry.account = j.progress && j.progress.account; };
    // wv211: groepsleider en transcript in het register, zodat een herstart van server.js een doorlevende agent herkent.
    // Elke (her)start overschrijft ze, ook de codex-terugval (dan transcript null; Fable K2).
    runOpts.opSpawn = function (i) {
      entry.pid = i.pid; entry.sessie = i.sessie; entry.transcript = i.transcript;
      entry.loper_id = i.loper_id || null; entry.pid_start = i.pid_start || null; entry.gebruiker = i.loper_id ? 'socev' : 'claude';   // wv715
      opSpawnWv781(); saveAgents();
    };
    if (keuze.advisor) runOpts.advisor = keuze.advisor;   // wv479: gaat mee in de hervattingen van de eindcontrole (runOpts)
    if (j.effort) runOpts.effort = j.effort;   // wv2111: idem
    if (j.beperkt === 'auto') { runOpts.disallowedTools = S.AUTO_AGENT_VERBODEN; runOpts.envMag = S.AUTO_AGENT_ENV_MAG; }
    // wv424: alleen een machinekamer:-agent met API_SECRET krijgt de volledige omgeving; Socevs eigen agents (SOCEV_AGENT_SLEUTEL)
    // en alle andere labels draaien smal, ook in de hervatting van de eindcontrole (runOpts gaat mee).
    // Geen SOCEV_ENV_EXTRA voor agents: chat_id is daar vrij invulbaar (Fable wv424 #1: chat_id 'cijfer-meester' gaf anders de Supabase-MCP).
    else if (!S.agentIsMk(entry.label, j.smal, j.beperkt)) S.socevSmalOpts(runOpts, '');
    if (ws === DEFAULT_WS) runOpts.tekst = S.agentIsMk(entry.label, j.smal, j.beperkt) ? 'mk' : 'smal';   // wv1001 (ook in de hervattingen)
    // wv715: smalle agents (ook beperkt=auto) als socev via de loper als de stand 'agents' of 'alles' zegt; jobmap open, anders dicht
    if (runOpts.envMag && loperVoorAgent(j.smal)) { runOpts.loper = true; loperJobmap(base); }
    // Vroege levenscontrole (alleen de eerste run; hervattingen in de eindcontrole niet): geen
    // teken van leven binnen VROEG_LEVEN_MS -> procesgroep weg en precies één nieuwe start, weer
    // via de startspreiding. Komt ook die niet op gang, dan een duidelijke foutmelding.
    let r = stopVoorStart ? { ok: false, error: 'afgebroken-gestopt', output: 'De opdracht is gestopt voordat hij begon; er is niets gedaan.' }
      : await runMetFallback(keuze, fullPrompt, explicitSession || '', outdir, space.dir, Object.assign({}, runOpts, { vroegMs: VROEG_LEVEN_MS }));
    let herstartRegel = '';
    if (r && r.error === 'afgebroken-geen-levensteken') {
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'agent-geen-levensteken', job_id: jobId, poging: 1 }));
      entry.herstart = 'geen levensteken, opnieuw gestart'; entry.status = 'pending'; saveAgents();
      // De stop-ingang wees nog naar de gedode eerste run; stoppen tijdens het wachten schrapt de herstart.
      let gestopt = false;
      j.progress.stoppen = function () { gestopt = true; };
      await wachtOpStartbeurt();
      entry.status = 'running'; saveAgents();
      if (gestopt) {
        entry.herstart = 'geen levensteken, herstart geschrapt (gestopt)';
        r = { ok: false, error: 'afgebroken-gestopt', output: 'De opdracht kwam niet op gang en is daarna gestopt; er is niet opnieuw gestart.' };
      } else {
        t0 = Date.now();
        const restMs = Math.max(maxMs - (t0 - j.started), 5 * 60 * 1000);
        herstartRegel = '[Pod: de eerste start kwam niet op gang (binnen ' + Math.round(VROEG_LEVEN_MS / 60000) +
          ' min geen teken van leven) en is om ' + nu().slice(11, 16) + ' automatisch opnieuw gestart.]';
        r = await runMetFallback(keuze, fullPrompt, explicitSession || '', outdir, space.dir, Object.assign({}, runOpts, { maxMs: restMs, vroegMs: VROEG_LEVEN_MS }));
        if (r && r.error === 'afgebroken-geen-levensteken') {
          schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'agent-geen-levensteken', job_id: jobId, poging: 2 }));
          entry.herstart = 'geen levensteken, ook niet na herstart';
          herstartRegel = '';
          r.output = 'De agent kwam niet op gang: twee starts na elkaar gaven binnen ' + Math.round(VROEG_LEVEN_MS / 60000) +
            ' minuten geen enkel teken van leven (geen transcript, geen uitvoer, geen bestand). Voor zover meetbaar is er niets gedaan. ' +
            'Start de opdracht opnieuw; gebeurt dit vaker, dan is het iets voor de machinekamer.';
        } else entry.herstart = 'geen levensteken, herstart liep';
        maxMs = restMs;
      }
      saveAgents();
    }
    // Eindcontrole (4-10-2026): pas als klaar melden als het echt klaar is.
    r = await eindcontrole(jobId, keuze, r, outdir, space.dir, runOpts, t0, maxMs, entry);
    // Achteraan, zodat een eventuele "LET OP: tussenstand"-kop van de eindcontrole bovenaan blijft.
    if (herstartRegel && r) r.output = String(r.output || '').replace(/\s+$/, '') + '\n\n' + herstartRegel;
    if (r && typeof r.output === 'string' && typeof S.appOpenKnip === 'function') r.output = S.appOpenKnip(r.output, S.APP_OPEN_LEEG);   // wv1712: een agentrapport stuurt nooit de weergave
    r.files = collectFiles(outdir);
    // wv5228: groot bestand = alleen in Werkbestanden, en wat niet bewaard wordt: dat staat in het rapport zelf
    const noot = entry && !entry.intern_stil && typeof S.appBewaarNoot === 'function' ? S.appBewaarNoot(outdir, true).tekst : '';
    if (noot && r.ok !== false && typeof r.output === 'string') r.output = (r.output.replace(/\s+$/, '') + '\n\n' + noot).trim();
    if (typeof r.output === 'string' && typeof S.appBestandLinks === 'function') r.output = S.appBestandLinks(r.output, jobId, outdir).tekst;   // wv5358
    r.workspace = ws;
    // Let op de volgorde: spillIfLarge leegt r.output als die naar schijf gaat,
    // dus het webhookrapport krijgt de volledige uitvoer apart mee. Anders zou
    // juist bij een grote agentrun een leeg rapport naar Telegram gaan.
    // wv3821: een zoektocht van Zoek snel ("Zoek het uit") rondt altijd stil af; de pod leest zijn bestand en zet zelf de kaart
    const zoekUit = !!(entry && entry.intern_stil === 'zoek-snel-uitzoek');
    if (zoekUit) { S.zoekUitAfloop(jobId, entry, r, base); r.files = []; }
    const wkVoorwerk = !!(entry && entry.intern_stil === 'wachter-voorwerk');   // wv4189: stil, de pod zet de uitkomst op de wachterkaart
    if (wkVoorwerk) { S.wkVoorwerkAfloop(jobId, entry, r, base); r.files = []; }
    const podcast = !!(entry && entry.intern_stil === 'vakpodcast');   // wv5386: stil, de pod spreekt de tekst in
    if (podcast) { S.vakpodcastAfloop(jobId, entry, r, base); r.files = []; }
    const volledigeUitvoer = (typeof r.output === 'string') ? r.output : '';
    const stil = zoekUit || wkVoorwerk || podcast || agentStil(entry.label, r, r.files) || !!(entry && entry.intern_stil === 'gmail-stop');   // wv3248: geslaagde machinekamer:-agent met exact NIETS en geen bestanden
    appRapport = stil ? null : (volledigeUitvoer || (r.error ? 'Mislukt: ' + String(r.error) : ''));
    if (runOpts.effort && r && r.session_id) denkstand.onthoud(r.session_id, runOpts.effort);   // wv5265: een vervolg houdt deze stand
    j.status = 'done'; j.done_at = Date.now(); j.result = spillIfLarge(jobId, r);
    jobEindLog(jobId, j, ws);
    entry.status = 'done'; entry.ok = !!r.ok; entry.error = agentFoutcode(r.error); entry.ended = Date.now(); saveAgents();
    if (stil) agentStilAf(entry, jobId);
    else sendReport(entry, Object.assign({}, r, { output: volledigeUitvoer }));
    autoNaAfloop(jobId, { ok: !!r.ok, output: volledigeUitvoer }, entry && entry.label);   // spraakkastje: terugkomen in de auto
  } catch (e) {
    logError('processAgent', e);
    const r = { ok: false, error: String(e), output: '', files: [] };
    appRapport = 'Mislukt: ' + String(e);
    j.status = 'done'; j.done_at = Date.now(); j.result = r;
    jobEindLog(jobId, j, ws);
    entry.status = 'done'; entry.ok = false; entry.error = agentFoutcode(r.error); entry.ended = Date.now(); saveAgents();
    sendReport(entry, r);
  } finally {
    S.appBewaarAgent(jobId, entry, outdir, appRapport, entry ? entry.ok : null, false);
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(eindVoorlopigPad(jobId), { force: true }); } catch (e) {}
    if (entry && entry.voorlopig) { entry.voorlopig = false; saveAgents(); }
  }
}
  return { mkN8nLeesRoute, processAgent, terraLopend };
};
