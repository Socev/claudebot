'use strict';
// server-delen/tweede-brein-codex.js — uit server.js geknipt (regels 1933–2100 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODEX_HOME, CODEX_SESSIONS_DIR, FG_MAX_MS, INACT_MS, KILL_GRACE_MS, WATCH_INTERVAL_MS, basisOmgeving, fs, metOomEerst, newestMtimeIn, path, spawn, weesSpawnMeld } = S;
// ── Tweede brein: Codex CLI als tweede runtime ──────────────────────────────
// Zelfde contract als runClaude: resolvet met { ok, output, session_id, ... }.
// Aanroep (geverifieerd tegen codex-cli 0.153.4, 5-9-2026):
//   codex exec [resume <thread_id>] --json --skip-git-repo-check
//     --dangerously-bypass-approvals-and-sandbox -C <cwd> -o <lastfile> [-m <model>] "<prompt>"
// - --json geeft JSONL op stdout; de eerste regel is {"type":"thread.started","thread_id":...}
//   en het einde is turn.completed (met usage) of turn.failed (met error.message).
// - -o schrijft de laatste agenttekst naar een bestand; dat is robuuster dan de
//   JSONL zelf uitpluizen. Het bestand staat BUITEN outdir, anders reist het als
//   resultaatbestand mee naar n8n.
// - De container is de sandbox; daarom de bypass-vlag, precies zoals bij
//   claude --permission-mode bypassPermissions.
// - stdin op 'ignore': codex exec leest anders "additional input from stdin"
//   en zou op een open pipe kunnen wachten.
// - Hartslag: het rollout-bestand $CODEX_HOME/sessions/JJJJ/MM/DD/rollout-<ts>-<thread_id>.jsonl
//   wordt live bijgeschreven; zodra thread.started binnen is pinnen we dat
//   bestand, tot die tijd het jongste bestand onder sessions/ (fail-open).
function codexRolloutFor(threadId) {
  if (!threadId) return null;
  const stack = [CODEX_SESSIONS_DIR];
  let seen = 0;
  try {
    while (stack.length && seen < 400) {
      const cur = stack.pop();
      let names = [];
      try { names = fs.readdirSync(cur); } catch (e) { continue; }
      for (let i = 0; i < names.length && seen < 400; i++) {
        const fp = path.join(cur, names[i]);
        let st; try { st = fs.statSync(fp); } catch (e) { continue; }
        seen++;
        if (st.isDirectory()) stack.push(fp);
        else if (names[i].indexOf(threadId) !== -1 && names[i].slice(-6) === '.jsonl') return fp;
      }
    }
  } catch (e) {}
  return null;
}

function isLimietFout(tekst) {
  // wv781: ook de tekst van de huidige CLI ("You've hit your limit · resets 7pm")
  return /usage limit|rate limit|rate_limit|too many requests|\b429\b|quota|limit reached|weekly limit|resets? (at|in)|hit your (usage )?limit|limit · resets/i.test(String(tekst || ''));
}

function runCodex(prompt, threadId, outdir, cwd, model, opts) {
  // wv715 (voorwaarde d): codex niet als socev — de login-kopie in socev-thuis/.codex kan bij een refresh de 1001-login ongeldig
  // maken. Een beurt die via de loper moet, draait dus niet op codex (dicht, nooit als 1001).
  if (opts && opts.loper) return Promise.resolve({ ok: false, error: 'codex-smal-uit', runtime: 'codex',
    output: 'Het codex-brein draait niet voor afgeschermde Socev-gesprekken (wv715); kies claude.' });
  const inactMs = (opts && opts.inactMs) || INACT_MS;
  const maxMs = (opts && opts.maxMs) || FG_MAX_MS;
  const progress = (opts && opts.progress) || {};
  const lastFile = (opts && opts.lastFile) || path.join(path.dirname(outdir), 'codex-last.md');
  return new Promise(function (resolve) {
    // Review-fix A1 (geverifieerd tegen 0.153.4): de opties horen VÓÓR het
    // subcommando `resume` (clap accepteert ze er niet achter), en `--` vóór de
    // prompt, anders wordt een prompt die met '-' begint als vlag gelezen.
    const args = ['exec', '-C', cwd, '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-o', lastFile];
    if (model) args.push('-m', model);
    if (threadId) args.push('resume', threadId);
    args.push('--', prompt);
    const env = Object.assign({}, basisOmgeving(opts), { OUTDIR: outdir, CODEX_HOME: CODEX_HOME }, (opts && opts.env) || {});
    delete env.CLAUDE_OAUTH_TOKEN_2;   // wv781
    const child = metOomEerst(function () { return spawn('codex', args, { cwd: cwd, env: env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); });
    weesSpawnMeld(opts, child, null, null);
    const t0 = Date.now();
    let out = '', err = '', rest = '', lastStdout = t0, killedReason = null;
    let gezienThread = threadId || '', faalTekst = '', usage = null, pinned = null;
    let turnGefaald = false, geenRollout = false;

    // Review-fix A2: een 'error'-event is bij Codex een niet-fatale melding
    // ("Reconnecting..."); fataal is alleen turn.failed (of een exitcode <> 0).
    // De error-tekst bewaren we als detail, meer niet.
    function verwerkRegel(regel) {
      let ev; try { ev = JSON.parse(regel); } catch (e) { return false; }
      if (!ev || typeof ev !== 'object') return false;
      if (ev.type === 'thread.started' && ev.thread_id) gezienThread = ev.thread_id;
      else if (ev.type === 'turn.completed' && ev.usage) usage = ev.usage;
      else if (ev.type === 'turn.failed') { turnGefaald = true; faalTekst = (ev.error && ev.error.message) || 'turn.failed'; }
      else if (ev.type === 'error' && ev.message) { if (!faalTekst) faalTekst = ev.message; return false; }
      return true;   // echte voortgang
    }

    function transcriptMtime() {
      try {
        if (!pinned && gezienThread) pinned = codexRolloutFor(gezienThread);
        if (pinned) { try { return fs.statSync(pinned).mtimeMs; } catch (e) { return 0; } }
        return newestMtimeIn(CODEX_SESSIONS_DIR, 200);
      } catch (e) { return 0; }
    }

    function killGroup(reason) {
      if (killedReason) return;
      killedReason = reason;
      try { process.kill(-child.pid, 'SIGTERM'); } catch (e) { try { child.kill('SIGTERM'); } catch (e2) {} }
      setTimeout(function () {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) {} }
      }, KILL_GRACE_MS);
    }
    // Stop-ingang (fase 2 spraakkastje): de smalle poort mag een opdracht die zij zelf startte afbreken.
    progress.stoppen = function () { killGroup('gestopt'); };

    let transcriptSeen = false;
    const watchdog = setInterval(function () {
      const now = Date.now();
      const tm = transcriptMtime();
      if (tm > t0) transcriptSeen = true;
      const act = Math.max(lastStdout, tm, newestMtimeIn(outdir, 50));
      progress.running_ms = now - t0;
      progress.last_activity_ms = now - act;
      if (now - t0 > maxMs) return killGroup('bovengrens');
      if (transcriptSeen && (now - act > inactMs)) return killGroup('inactief');
    }, WATCH_INTERVAL_MS);

    let resolved = false;
    let laatsteCode = null;
    function finish(r) {
      if (resolved) return;
      resolved = true;
      clearInterval(watchdog);
      if (r && r.exit_code === undefined) r.exit_code = laatsteCode;
      r.runtime = 'codex';
      resolve(r);
    }
    function finalize(code) {
      laatsteCode = code;
      if (resolved) return;
      if (rest) { verwerkRegel(rest); rest = ''; }
      let tekst = '';
      try { tekst = fs.readFileSync(lastFile, 'utf8'); } catch (e) {}
      try { fs.unlinkSync(lastFile); } catch (e) {}
      if (code === 0 && !turnGefaald) {
        const r = { ok: true, output: tekst, session_id: gezienThread };
        if (usage) r.usage = usage;
        if (killedReason) r.opmerking = 'resultaat was compleet; procesgroep is daarna opgeruimd (' + killedReason + ')';
        return finish(r);
      }
      if (killedReason) {
        const minuten = Math.round((Date.now() - t0) / 60000);
        const stil = Math.round((progress.last_activity_ms || 0) / 60000);
        const uitleg = killedReason === 'bovengrens'
          ? 'De opdracht is afgebroken op de absolute bovengrens: hij liep ' + minuten + ' minuten.'
          : 'De opdracht is afgebroken wegens inactiviteit: hij liep ' + minuten + ' minuten en de laatste activiteit was ' + stil + ' minuten geleden.';
        return finish({ ok: false, error: 'afgebroken-' + killedReason, output: uitleg, session_id: gezienThread, running_ms: Date.now() - t0 });
      }
      const fout = faalTekst || err.slice(-1000) || ('codex eindigde met code ' + code);
      // Review-fix A4: een thread die Codex niet meer kent (opgeruimde sessies,
      // of een Claude-id dat per ongeluk als thread werd meegegeven) mag de chat
      // niet vastzetten; de aanroeper wist de sleutel en probeert één keer vers.
      if (threadId && /no rollout found|not found|unknown (thread|session)/i.test(fout + ' ' + err)) geenRollout = true;
      finish({ ok: false, error: geenRollout ? 'sessie-onbekend' : (isLimietFout(fout) ? 'limiet' : 'codex-fout'),
               output: tekst || fout, session_id: geenRollout ? '' : gezienThread, detail: fout.slice(0, 1000) });
    }

    child.stdout.on('data', function (d) {
      rest += d;
      let i, voortgang = false;
      while ((i = rest.indexOf('\n')) !== -1) { const regel = rest.slice(0, i).trim(); rest = rest.slice(i + 1); if (regel && verwerkRegel(regel)) voortgang = true; }
      // Alleen echte voortgang telt als hartslag; een reeks "Reconnecting..."
      // mag een beurt niet tot de bovengrens in leven houden (review-fix A2).
      if (voortgang) lastStdout = Date.now();
      if (out.length < 64 * 1024) out += d;   // alleen voor diagnose; niet het resultaat
    });
    child.stderr.on('data', function (d) { err += d; });
    child.on('close', function (code) { finalize(code); });
    child.on('exit', function (code) { setTimeout(function () { finalize(code); }, 10000); });
    child.on('error', function (e) { finish({ ok: false, error: String(e) }); });
  });
}
  return { isLimietFout, runCodex };
};
