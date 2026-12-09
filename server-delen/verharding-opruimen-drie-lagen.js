'use strict';
// server-delen/verharding-opruimen-drie-lagen.js — uit server.js geknipt (regels 29043–29104 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { DONE_TTL_MS, JOBOUT_DIR, JOBS_MAX, JOB_MAX_AGE_MS, dropJob, fs, isTerminal, jobLog, jobs, logError, path } = S;
// ── verharding: opruimen in drie lagen ──────────────────────────────────────
// v2 ruimde alleen status 'done' op, en /result wiste een job bij het ophalen.
// Die combinatie liet twee lekken open: een job met een andere eindstatus bleef
// eeuwig staan, en een job die vastliep in 'running' (kindproces verdwenen,
// watchdog niet aangeslagen) ook. Nu:
//   1. elke EINDSTATUS verdwijnt DONE_TTL_MS na afronding;
//   2. ALLES ouder dan JOB_MAX_AGE_MS verdwijnt, ongeacht status — een
//      vastgelopen 'running' is geen reden voor een permanent lek;
//   3. boven JOBS_MAX blijven alleen de nieuwste afgeronde jobs staan.
// Uitvoerbestanden op schijf gaan met de job mee (dropJob).
function opruimJobs() {
  const nuMs = Date.now();
  const ttlGrens = nuMs - DONE_TTL_MS;
  const maxGrens = nuMs - JOB_MAX_AGE_MS;

  for (const id in jobs) {
    const j = jobs[id];
    // 1. afgerond en lang genoeg opgehaald kunnen zijn
    if (isTerminal(j.status) && (j.done_at || 0) < ttlGrens) { dropJob(id); continue; }
    // 2. absolute bovengrens — ook running/pending
    if ((j.created || j.started || 0) < maxGrens) {
      jobLog({ job_id: id, workspace: j.workspace, status: j.status, reden: 'verlopen-24u' });
      dropJob(id);
    }
  }

  // 3. aantalsgrens op het TOTAAL, niet op het aantal afgeronde jobs. De eerste
  // opzet begrensde alleen de afgeronde: bij 210 jobs waarvan 15 lopend telde
  // hij 195 afgeronde, bleef onder JOBS_MAX en ruimde dus niets op terwijl het
  // totaal er wel overheen was. Nu wordt het overschot berekend op het totaal en
  // van OUDSTE afgeronde naar nieuwste weggewerkt. Lopende jobs blijven altijd
  // staan; zijn er zoveel lopende dat het totaal er niet onder komt, dan is dat
  // zo - een lopende job weggooien is erger dan even boven de grens zitten.
  const ids = Object.keys(jobs);
  let over = ids.length - JOBS_MAX;
  if (over > 0) {
    const afgerond = ids
      .filter(function (id) { return isTerminal(jobs[id].status); })
      .sort(function (a, b) { return (jobs[a].done_at || 0) - (jobs[b].done_at || 0); });  // oudste eerst
    for (let i = 0; i < afgerond.length && over > 0; i++) { dropJob(afgerond[i]); over--; }
  }

  // Wezen: uitvoerbestanden zonder job (bv. na een containerherstart).
  try {
    const levend = {};
    for (const id in jobs) {
      if (jobs[id].result && jobs[id].result.output_file) levend[jobs[id].result.output_file] = 1;
    }
    const bestanden = fs.existsSync(JOBOUT_DIR) ? fs.readdirSync(JOBOUT_DIR) : [];
    for (let i = 0; i < bestanden.length; i++) {
      const p = path.join(JOBOUT_DIR, bestanden[i]);
      if (levend[p]) continue;
      let st = null;
      try { st = fs.statSync(p); } catch (e) { continue; }
      if (st.mtimeMs < maxGrens) { try { fs.unlinkSync(p); } catch (e) {} }
    }
  } catch (e) { logError('opruimen-joboutput', e); }
}

// Als benoemde functie i.p.v. een anonieme callback: zo is de opruiming los
// aanroepbaar in een test, zonder vijf minuten te wachten of de klok te zetten.
setInterval(opruimJobs, 5 * 60 * 1000);
  return {  };
};
