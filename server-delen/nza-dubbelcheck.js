'use strict';
// server-delen/nza-dubbelcheck.js — uit server.js geknipt (regels 33946–34062 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_UIT, DEFAULT_WS, NZA_VRAGEN, RUNTIMES_LIJST, SERVER_ECHT, VAULT, appStuur, appTeller, appWeiger, crypto, enqueue, fs, jobs, logError, loperVoorRun, path, processJob, resolveKeuze, saveSessions, schrijfLog, serverPad, serverProefDeel, sessieResetOp, sessieSleutel, sessionKey, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): chatSessions, nu
// ── OVIS NZa Dubbelcheck (wv3157, fase 3b, David 15-11-2026 17:45 "heel kritisch" nalopen; Ja 21:07): Dubbelcheck bij een antwoord in de tab Vragen ──
// POST /app/nza/dubbelcheck {id: draad, job_id: antwoord} start één kritische tweede ronde (nza-dubbelcheck.js: andere instructie, model
// Fable 5.2) in de eigen sessie 'ovis-nza-check', via de loper als socev zoals OVIS NZa zelf (LOPER_ZOALS; staat de loper niet aan, dan
// start er niets: nooit als claude), geen lessen, sessie vóór elke ronde gewist. Eén ronde tegelijk, hooguit NZA_CHECK_PER_DAG per dag,
// 20 minuten. Stand in de draad (wisseling.dubbelcheck: bezig/fout); de uitkomst wordt een aanhangsel (soort dubbelcheck) en gaat zo mee
// in de download. De pod controleert elk citaat zelf met nza.py citaat (vinkje-poort). Geen tekst uit dossier of antwoord in de log.
const NZA_CHECK = (function () {
  const p = path.join(__dirname, 'nza-dubbelcheck.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('nza-check', new Error('laden faalde')); return null; }
})();
const NZA_CHECK_SESSIE = 'ovis-nza-check';
const NZA_CHECK_MODEL = (!SERVER_ECHT && process.env.NZA_CHECK_MODEL) || 'claude-fable-5-2';
const NZA_CHECK_MS = 20 * 60 * 1000;
const NZA_CHECK_PER_DAG = 20;
const nzaCheckLopend = {};   // draad|job -> {job, start}
const nzaCheckTel = { gestart: 0, klaar: 0, mislukt: 0, laatste: null };
function nzaCheckInfo() {
  let loper = null;
  try { loper = loperVoorRun(NZA_CHECK_SESSIE); } catch (e) { loper = null; }
  return { aan: !!NZA_CHECK, model: NZA_CHECK_MODEL, loper: loper, lopend: Object.keys(nzaCheckLopend).length, gestart: nzaCheckTel.gestart,
    klaar: nzaCheckTel.klaar, mislukt: nzaCheckTel.mislukt, laatste: nzaCheckTel.laatste };
}
function nzaCheckModelNaam(m) { return /fable-5-2/.test(String(m || '')) ? 'Fable 5.2 (' + m + ')' : String(m || 'onbekend model'); }
// nza.py citaat als claude (zelfde script en index als het NZa-scherm); exit 0 = woordelijk op die plek
function nzaCitaatToets(stuk, plek, tekst) {
  return new Promise(function (resolve) {
    const script = (!SERVER_ECHT && process.env.NZA_SCRIPT) || path.join(VAULT, '.claude/skills/ovis-nza/nza.py');
    const db = serverPad('nza-db', process.env.NZA_DB, '/opt/data/ovis-nza/nza.db', serverProefDeel('nza/nza.db'));
    require('child_process').execFile('python3', ['-I', script, 'citaat', stuk, plek, tekst], { timeout: 30000, maxBuffer: 1024 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', NZA_DB: db, HOME: process.env.HOME || '/tmp', LANG: 'C.UTF-8' } },
      function (err, stdout) {
        let o = null;
        try { o = JSON.parse(String(stdout || '')); } catch (e) { o = null; }
        resolve({ ok: !err && !!(o && o.ok === true), reden: o && o.reden ? String(o.reden).slice(0, 120) : undefined });
      });
  });
}
// nza.py lees als claude (Codex wv3157 MOET 1: een "klopt" zonder citaat vraagt een plek die de pod kan openen; bedragen moeten erop staan)
function nzaLeesPlek(stuk, plek) {
  return new Promise(function (resolve) {
    const script = (!SERVER_ECHT && process.env.NZA_SCRIPT) || path.join(VAULT, '.claude/skills/ovis-nza/nza.py');
    const db = serverPad('nza-db', process.env.NZA_DB, '/opt/data/ovis-nza/nza.db', serverProefDeel('nza/nza.db'));
    require('child_process').execFile('python3', ['-I', script, 'lees', stuk, plek], { timeout: 30000, maxBuffer: 4 * 1024 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', NZA_DB: db, HOME: process.env.HOME || '/tmp', LANG: 'C.UTF-8' } },
      function (err, stdout) { resolve({ ok: !err, tekst: err ? '' : String(stdout || '') }); });
  });
}
// Na een herstart is een "bezig" zonder lopende ronde afgebroken (alleen in het antwoord, niet op schijf)
function nzaCheckStand(draad) {
  (draad.wisselingen || []).forEach(function (w) {
    const c = w.dubbelcheck;
    if (c && c.status === 'bezig' && !nzaCheckLopend[draad.id + '|' + w.job_id]) w.dubbelcheck = { status: 'fout', start: c.start, model: c.model, fout: 'afgebroken (de pod startte opnieuw); probeer het opnieuw' };
  });
}
async function nzaCheckRoute(res, id, d) {
  if (!NZA_CHECK) return appWeiger(res, 404, 'de Dubbelcheck zit niet in deze versie van de pod', 'nza-check ontbreekt');
  const job = String((d && d.job_id) || '');
  if (!/^[a-f0-9]{16}$/.test(job)) return appWeiger(res, 400, 'onbekend antwoord', 'nza-check job');
  const w = NZA_VRAGEN.wisseling(id, job);
  if (!w) return appWeiger(res, 404, 'dit antwoord staat er niet (meer)', 'nza-check weg');
  if (!w.ok || !w.antwoord) return appWeiger(res, 409, 'bij deze vraag staat geen antwoord om na te lopen', 'nza-check leeg');
  const sleutel = id + '|' + job;
  if (nzaCheckLopend[sleutel]) { res._app.stil = true; return appStuur(res, 200, { ok: true, al: true, dubbelcheck: w.dubbelcheck || null }); }
  if (Object.keys(nzaCheckLopend).length) return appWeiger(res, 409, 'er loopt al een Dubbelcheck bij een ander antwoord; probeer het als die klaar is', 'nza-check bezet');
  if (fs.existsSync(APP_UIT)) return appWeiger(res, 503, 'de app staat op de noodstop', 'nza-check noodstop');
  if (!loperVoorRun(NZA_CHECK_SESSIE)) return appWeiger(res, 503, 'de Dubbelcheck kan nu niet afgeschermd draaien; de machinekamer kijkt ernaar', 'nza-check geen loper');   // nooit als claude
  if (!appTeller('nza-check', NZA_CHECK_PER_DAG, 24 * 3600000)) return appWeiger(res, 429, 'vandaag al ' + NZA_CHECK_PER_DAG + ' keer een Dubbelcheck; morgen weer', 'grens nza-check');
  const keuze = resolveKeuze({ model: NZA_CHECK_MODEL });
  if (keuze.fout) return appWeiger(res, 503, 'het controlemodel is nu niet beschikbaar', 'nza-check model');
  const start = new Date().toISOString();
  const runJob = crypto.randomBytes(8).toString('hex');
  nzaCheckLopend[sleutel] = { job: runJob, start: start };
  try { await NZA_VRAGEN.zetCheck(id, job, { status: 'bezig', start: start, model: nzaCheckModelNaam(keuze.model), job: runJob }); }
  catch (e) { delete nzaCheckLopend[sleutel]; throw e; }
  nzaCheckTel.gestart++;
  nzaCheckRun(id, job, w, runJob, keuze, start);
  res._app.reden = 'nza-check ' + runJob;
  return appStuur(res, 200, { ok: true, dubbelcheck: { status: 'bezig', start: start, model: nzaCheckModelNaam(keuze.model) } });
}
function nzaCheckRun(id, job, w, runJob, keuze, start) {
  const ws = DEFAULT_WS, key = sessionKey(ws, NZA_CHECK_SESSIE), sleutel = id + '|' + job;
  const wis = function () { if (key) { RUNTIMES_LIJST.forEach(function (rt) { delete S.chatSessions[sessieSleutel(key, rt)]; }); saveSessions(); sessieResetOp[key] = Date.now(); } };
  jobs[runJob] = { status: 'pending', created: Date.now(), workspace: ws, chat_id: NZA_CHECK_SESSIE, runtime: keuze.runtime, max_ms: NZA_CHECK_MS, nza_check: true };
  schrijfLog(S.nu() + ' nza-dubbelcheck ' + velden({ job: runJob, draad: id, antwoord: job, model: keuze.model || '(default)' }));
  enqueue(key, function () {
    wis();   // elke ronde vers: nooit verder in een eerdere controle
    const t0 = Date.now();
    return processJob(runJob, NZA_CHECK.prompt(w), undefined, undefined, NZA_CHECK_SESSIE, ws, keuze, undefined).then(async function () {
      const j = jobs[runJob];
      if (j) j.opgehaald = Date.now();   // niemand haalt hem via /result op; anders wacht een uitrol er 10 min op
      const r = Object.assign({}, (j && j.result) || {});
      if (r.output_file) { try { r.output = fs.readFileSync(r.output_file, 'utf8'); } catch (e) { r.output = ''; } }
      const model = r.model || keuze.model;
      const o = r.ok !== false ? NZA_CHECK.leesUitvoer(r.output) : null;
      const u = o ? await NZA_CHECK.verwerk(o, nzaCitaatToets, { antwoord: w.antwoord, leesPlek: nzaLeesPlek }) : null;
      if (!u) {
        nzaCheckTel.mislukt++; nzaCheckTel.laatste = { t: new Date().toISOString(), ok: false };
        const fout = r.ok === false ? (/bovengrens/.test(String(r.error || '')) ? 'gestopt na 20 minuten' : 'de controle liep niet af') : 'de controle gaf geen bruikbare uitkomst';
        schrijfLog(S.nu() + ' nza-dubbelcheck-mislukt ' + velden({ job: runJob, reden: fout }));
        await NZA_VRAGEN.zetCheck(id, job, { status: 'fout', start: start, model: nzaCheckModelNaam(model), fout: fout + '; probeer het opnieuw' });
        return;
      }
      const md = NZA_CHECK.markdown(u, { model: nzaCheckModelNaam(model), duur_s: (Date.now() - t0) / 1000, afgekapt: String(w.antwoord || '').length > NZA_CHECK.MAX_ANTWOORD });
      const gezet = await NZA_VRAGEN.zetAanhangsel(id, job, { soort: 'dubbelcheck', titel: 'Dubbelcheck', model: nzaCheckModelNaam(model), md: md });
      await NZA_VRAGEN.zetCheck(id, job, null);
      const n = NZA_CHECK.telling(u.rijen);
      nzaCheckTel.klaar++; nzaCheckTel.laatste = { t: new Date().toISOString(), ok: !!gezet, beweringen: u.rijen.length, klopt: n.klopt, deels: n['klopt deels'], niet: n['niet te vinden'], onjuist: n.onjuist };
      schrijfLog(S.nu() + ' nza-dubbelcheck-klaar ' + velden({ job: runJob, beweringen: u.rijen.length, onjuist: n.onjuist, niet: n['niet te vinden'], gezet: !!gezet }));
    }).catch(function (e) {
      nzaCheckTel.mislukt++; nzaCheckTel.laatste = { t: new Date().toISOString(), ok: false };
      logError('nza-check', new Error('ronde faalde'));
      return NZA_VRAGEN.zetCheck(id, job, { status: 'fout', start: start, fout: 'de controle liep niet af; probeer het opnieuw' }).catch(function () {});
    }).finally(function () { delete nzaCheckLopend[sleutel]; });
  });
}
// ── einde OVIS NZa Dubbelcheck ──
  return { nzaCheckInfo, nzaCheckRoute, nzaCheckStand, nzaCitaatToets, nzaLeesPlek };
};
