'use strict';
// server-delen/nza-rechter.js — uit server.js geknipt (regels 34063–34200 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_UIT, DEFAULT_WS, NZA_SCHERM, RUNTIMES_LIJST, SERVER_ECHT, appStuur, appTeller, appWeiger, crypto, enqueue, fs, jobs, logError, loperVoorRun, nzaCitaatToets, nzaLeesPlek, path, processJob, resolveKeuze, saveSessions, schrijfLog, serverPad, serverProefDeel, sessieResetOp, sessieSleutel, sessionKey, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): chatSessions, nu
// ── OVIS NZa Rechter (wv4376, 27-11-2026; David 23:07 "een druk op de knop, waarna er een evenwichtig oordeel geveld wordt, en opties als oplossingsrichting") ──
// Bouwplan vault 01_Ontwikkeling/OVIS NZa - Rechter (bouwplan wv4376, 27-11-2026).md. Tab Rechter in Apps › NZa: de zaak naspelen als OEFENING.
// Drie stemmen (nza-rechter.js): advocaat van de NZa en advocaat van eiser (Opus 5.6, na elkaar, elk een eigen sessie) schrijven een pleitnota uit
// het dossier; de pod controleert hun citaten met nza.py citaat; de rechter (Fable 5.2, eigen sessie) leest beide als DATA en oordeelt per geschilpunt
// (gegrond/ongegrond/onzeker) met toetsingskader, dictum, sterk/zwak en oplossingsrichtingen. Alle drie via de loper als socev zoals OVIS NZa zelf
// (LOPER_ZOALS; zonder loper start er niets, nooit als claude), geen lessen, sessie vóór elke ronde gewist, alleen-lezen (geen nza.py log/gat/bewaar).
// Geen dossierinhoud naar een andere aanbieder. Eén run tegelijk, hooguit NZA_RECHTER_PER_DAG per dag. Elke run (ook een mislukte) wordt bewaard in
// /opt/data/ovis-nza/rechter (0700/0600, alleen de pod) met datum en dossierstand. Routes achter de app-sessie (alleen David):
//   GET  /app/nza/rechter              runs (nieuwste boven, kort: stand, telling, oordeel per geschilpunt) + lopende run
//   POST /app/nza/rechter              start een run (Davids knop "Speel de zaak na")
//   POST /app/nza/rechter/run {id}     één run met de markdown (vaste kop: oefening, geen voorspelling of juridisch advies)
// Log: alleen run-id, stap, status en tellingen; nooit tekst uit het dossier, een pleitnota of het oordeel.
const NZA_RECHTER = (function () {
  const p = path.join(__dirname, 'nza-rechter.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('nza-rechter', new Error('laden faalde')); return null; }
})();
const NZA_RECHTER_SESSIES = { 'advocaat-nza': 'ovis-nza-rechter-nza', 'advocaat-eiser': 'ovis-nza-rechter-eiser', rechter: 'ovis-nza-rechter' };
const NZA_RECHTER_MODEL = { advocaat: (!SERVER_ECHT && process.env.NZA_RECHTER_MODEL_ADV) || 'claude-opus-5-6', rechter: (!SERVER_ECHT && process.env.NZA_RECHTER_MODEL) || 'claude-fable-5-2' };
const NZA_RECHTER_MS = { advocaat: 25 * 60 * 1000, rechter: 30 * 60 * 1000 };
const NZA_RECHTER_PER_DAG = 3;
const NZA_RECHTER_OPSLAG = NZA_RECHTER ? NZA_RECHTER.maakOpslag(serverPad('nza-rechter', process.env.NZA_RECHTER, '/opt/data/ovis-nza/rechter', serverProefDeel('nza/rechter'))) : null;
let nzaRechterLopend = null;   // {id, start, stap, job}
const nzaRechterTel = { gestart: 0, klaar: 0, mislukt: 0, laatste: null };
function nzaRechterModelNaam(m) { const s = String(m || ''); return /fable-5-2/.test(s) ? 'Fable 5.2' : /opus-5-6/.test(s) ? 'Opus 5.6' : /opus-5-5/.test(s) ? 'Opus 5.5' : (s || 'onbekend model'); }
function nzaRechterInfo() {
  let loper = null;
  try { loper = loperVoorRun(NZA_RECHTER_SESSIES.rechter); } catch (e) { loper = null; }
  return { aan: !!(NZA_RECHTER && NZA_RECHTER_OPSLAG), model: NZA_RECHTER_MODEL, loper: loper, lopend: nzaRechterLopend ? { id: nzaRechterLopend.id, stap: nzaRechterLopend.stap } : null,
    gestart: nzaRechterTel.gestart, klaar: nzaRechterTel.klaar, mislukt: nzaRechterTel.mislukt, laatste: nzaRechterTel.laatste };
}
// een run die op schijf "bezig" staat maar niet meer loopt, is afgebroken (herstart van de pod)
function nzaRechterStand(r) {
  if (r && r.status === 'bezig' && !(nzaRechterLopend && nzaRechterLopend.id === r.id)) return Object.assign({}, r, { status: 'fout', fout: 'afgebroken (de pod startte opnieuw); probeer het opnieuw' });
  return r;
}
async function appNzaRechter(req, res, a, route, d) {
  if (!NZA_RECHTER || !NZA_RECHTER_OPSLAG || !NZA_SCHERM) return appWeiger(res, 404, 'de Rechter zit niet in deze versie van de pod', 'nza-rechter ontbreekt');
  if (!appTeller('nza', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens nza');
  try {
    if (route === 'GET /app/nza/rechter') {
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, runs: NZA_RECHTER_OPSLAG.lijst(30).map(nzaRechterStand), lopend: nzaRechterLopend ? { id: nzaRechterLopend.id, start: nzaRechterLopend.start, stap: nzaRechterLopend.stap } : null,
        per_dag: NZA_RECHTER_PER_DAG, kop: NZA_RECHTER.KOP_OEFENING });
    }
    if (route === 'POST /app/nza/rechter/run') {
      const id = String((d && d.id) || '');
      if (!NZA_RECHTER.RUN_RE.test(id)) return appWeiger(res, 400, 'onbekende run', 'nza-rechter id');
      const r = NZA_RECHTER_OPSLAG.lees(id);
      if (!r) return appWeiger(res, 404, 'deze run staat er niet (meer)', 'nza-rechter weg');
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, run: Object.assign(NZA_RECHTER_OPSLAG.kortVan(nzaRechterStand(r)), { md: r.md || null }) });
    }
    return await nzaRechterStart(res);
  } catch (e) { logError('nza-rechter', new Error('route faalde')); return appWeiger(res, 503, 'de Rechter is nu niet te lezen; probeer het zo opnieuw', 'nza-rechter fout'); }   // geen inhoud in de log
}
async function nzaRechterStart(res) {
  if (nzaRechterLopend) { res._app.stil = true; return appStuur(res, 200, { ok: true, al: true, lopend: { id: nzaRechterLopend.id, start: nzaRechterLopend.start, stap: nzaRechterLopend.stap } }); }
  if (fs.existsSync(APP_UIT)) return appWeiger(res, 503, 'de app staat op de noodstop', 'nza-rechter noodstop');
  if (Object.keys(NZA_RECHTER_SESSIES).some(function (k) { return !loperVoorRun(NZA_RECHTER_SESSIES[k]); })) return appWeiger(res, 503, 'de Rechter kan nu niet afgeschermd draaien; de machinekamer kijkt ernaar', 'nza-rechter geen loper');   // nooit als claude
  const kAdv = resolveKeuze({ model: NZA_RECHTER_MODEL.advocaat }), kRe = resolveKeuze({ model: NZA_RECHTER_MODEL.rechter });
  if (kAdv.fout || kRe.fout) return appWeiger(res, 503, 'het model voor de Rechter is nu niet beschikbaar', 'nza-rechter model');
  // Codex MOET 2: de plek reserveren vóór het eerste await; een tweede druk in die tijd krijgt "al bezig", een fout geeft de plek vrij
  const job = crypto.randomBytes(8).toString('hex');
  const run = { id: NZA_RECHTER.nieuwId(Date.now(), job), start: new Date().toISOString(), status: 'bezig', stap: 'advocaat-nza' };
  const plek = { id: run.id, start: run.start, stap: 'voorbereiden', job: null };
  nzaRechterLopend = plek;
  const vrij = function () { if (nzaRechterLopend === plek) nzaRechterLopend = null; };
  let ctx;
  try {
    const ov = await NZA_SCHERM.app({ pad: '/app/nza', methode: 'GET' });
    const pu = await NZA_SCHERM.app({ pad: '/app/nza/punten', methode: 'GET' });
    if (ov.status !== 200 || pu.status !== 200) { vrij(); return appWeiger(res, 503, 'het NZa-dossier is nu niet te lezen; probeer het zo opnieuw', 'nza-rechter dossier'); }
    ctx = NZA_RECHTER.ctxUit(ov.body, pu.body);
    if (!ctx.geschilpunten.length) { vrij(); return appWeiger(res, 409, 'het verweerpuntenregister is leeg; zonder geschilpunten valt er niets na te spelen', 'nza-rechter leeg'); }
    if (!appTeller('nza-rechter', NZA_RECHTER_PER_DAG, 24 * 3600000)) { vrij(); return appWeiger(res, 429, 'vandaag al ' + NZA_RECHTER_PER_DAG + ' keer nagespeeld; morgen weer', 'grens nza-rechter'); }
    run.stand = ctx.stand;
    NZA_RECHTER_OPSLAG.schrijf(run);
  } catch (e) { vrij(); throw e; }
  plek.stap = run.stap;
  nzaRechterTel.gestart++;
  schrijfLog(S.nu() + ' nza-rechter ' + velden({ run: run.id, stukken: ctx.stand.stukken, geschilpunten: ctx.geschilpunten.length }));
  nzaRechterSpeel(run, ctx, { advocaat: kAdv, rechter: kRe });
  res._app.reden = 'nza-rechter ' + run.id;
  return appStuur(res, 200, { ok: true, run: NZA_RECHTER_OPSLAG.kortVan(run), lopend: { id: run.id, start: run.start, stap: run.stap } });
}
function nzaRechterDraai(rol, prompt, keuzes) {
  const sessie = NZA_RECHTER_SESSIES[rol], keuze = rol === 'rechter' ? keuzes.rechter : keuzes.advocaat;
  const ws = DEFAULT_WS, key = sessionKey(ws, sessie);
  const runJob = crypto.randomBytes(8).toString('hex');
  jobs[runJob] = { status: 'pending', created: Date.now(), workspace: ws, chat_id: sessie, runtime: keuze.runtime, max_ms: rol === 'rechter' ? NZA_RECHTER_MS.rechter : NZA_RECHTER_MS.advocaat, nza_rechter: true };
  if (nzaRechterLopend) nzaRechterLopend.job = runJob;
  schrijfLog(S.nu() + ' nza-rechter-stap ' + velden({ job: runJob, rol: rol, model: keuze.model || '(default)' }));
  return new Promise(function (klaar) {
    enqueue(key, function () {
      if (key) { RUNTIMES_LIJST.forEach(function (rt) { delete S.chatSessions[sessieSleutel(key, rt)]; }); saveSessions(); sessieResetOp[key] = Date.now(); }   // elke ronde vers
      return processJob(runJob, prompt, undefined, undefined, sessie, ws, keuze, undefined).then(function () {
        const j = jobs[runJob];
        if (j) j.opgehaald = Date.now();   // niemand haalt hem via /result op; anders wacht een uitrol er 10 min op
        const r = Object.assign({}, (j && j.result) || {});
        if (r.output_file) { try { r.output = fs.readFileSync(r.output_file, 'utf8'); } catch (e) { r.output = ''; } }
        klaar({ ok: r.ok !== false, output: String(r.output || ''), model: r.model || keuze.model, error: r.ok === false ? (/bovengrens/.test(String(r.error || '')) ? 'tijd op' : 'mislukt') : '' });
      }).catch(function () { klaar({ ok: false, output: '', error: 'mislukt' }); });
    });
  });
}
function nzaRechterSpeel(run, ctx, keuzes) {
  const t0 = Date.now();
  const bewaar = function () { try { NZA_RECHTER_OPSLAG.schrijf(run); } catch (e) { logError('nza-rechter', new Error('bewaren faalde')); } };
  NZA_RECHTER.speel(ctx, {
    draai: function (rol, prompt) { return nzaRechterDraai(rol, prompt, keuzes); },
    citaatToets: nzaCitaatToets,
    leesPlek: nzaLeesPlek,   // Codex MOET 1: bedragen/percentages naast hun plek
    stap: function (s) { run.stap = s; if (nzaRechterLopend && nzaRechterLopend.id === run.id) nzaRechterLopend.stap = s; bewaar(); },
  }).then(function (u) {
    run.klaar = new Date().toISOString(); run.duur_s = Math.round((Date.now() - t0) / 1000); delete run.stap;
    if (u.fout) {
      run.status = 'fout'; run.fout = u.fout + '; probeer het opnieuw';
      if (u.pleit) run.pleit = u.pleit;
      nzaRechterTel.mislukt++; nzaRechterTel.laatste = { t: run.klaar, ok: false };
      schrijfLog(S.nu() + ' nza-rechter-mislukt ' + velden({ run: run.id, duur_s: run.duur_s }));
    } else {
      run.status = 'klaar'; run.oordeel = u.oordeel; run.pleit = u.pleit; run.citaten = u.citaten;
      run.modellen = { advocaten: nzaRechterModelNaam(u.modellen.advocaten), rechter: nzaRechterModelNaam(u.modellen.rechter) };
      run.md = NZA_RECHTER.markdown(run);
      const n = NZA_RECHTER.telling(u.oordeel.geschilpunten);
      nzaRechterTel.klaar++; nzaRechterTel.laatste = { t: run.klaar, ok: true, gegrond: n.gegrond, ongegrond: n.ongegrond, onzeker: n.onzeker };
      schrijfLog(S.nu() + ' nza-rechter-klaar ' + velden({ run: run.id, duur_s: run.duur_s, gegrond: n.gegrond, ongegrond: n.ongegrond, onzeker: n.onzeker, citaten_ok: u.citaten.ok, citaten: u.citaten.totaal }));
    }
    bewaar();
  }).catch(function () {
    run.status = 'fout'; run.fout = 'de run liep niet af; probeer het opnieuw'; run.klaar = new Date().toISOString(); delete run.stap;
    nzaRechterTel.mislukt++; nzaRechterTel.laatste = { t: run.klaar, ok: false };
    logError('nza-rechter', new Error('run faalde'));
    bewaar();
  }).finally(function () { if (nzaRechterLopend && nzaRechterLopend.id === run.id) nzaRechterLopend = null; });
}
// ── einde OVIS NZa Rechter ──
  return { appNzaRechter, nzaRechterInfo };
};
