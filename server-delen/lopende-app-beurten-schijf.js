'use strict';
// server-delen/lopende-app-beurten-schijf.js — uit server.js geknipt (regels 8186–8237 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BEURTEN_PER_UUR, APP_DATA, APP_KNOP_RIJ_MAX, APP_RIJ_GETYPT_MAX, appGetyptInRij, appKnopInRij, appLeesStreng, appLopend, appRolOk, appSchrijfJson, appTeller, appTellerWacht, appWeiger, fs, logError, path } = S;
// ── wv716: lopende app-beurten op schijf (ontwerp wv703 C, Fable-review C1–C11) ─────────────────────────────────────────
// WAAROM. 21-10 stond server.js 84 minuten stil; de bewaker (wv701) herstart hem nu, maar een app-beurt die op dat moment liep,
// verdween stil: jobs staan alleen in het geheugen en het app-log krijgt de beurt pas na afloop (Davids vraag stond er niet eens
// in). De CLI draait detached in een eigen procesgroep en schrijft na een SIGKILL van server.js zijn transcript gewoon af (wv211).
// beurt-lopend.json onthoudt per gestarte app-beurt kanaal en vraag (bij de start) en pid, pid_start en transcript (bij de spawn);
// appVerlorenRonde zet na een herstart het antwoord alsnog in de app, of een regel dat het verloren ging. Weg in de finally van
// appNaBeurt (C2). Kapot bestand: opzij als .kapot (zoals rij.json), nooit een crash.
const APP_BEURT_LOPEND = path.join(APP_DATA, 'beurt-lopend.json');   // job -> {kanaal, chat_id, beurt_id, soort, apparaat, tekst, getypt, gestart, pid, pid_start, transcript, runtime, knop}
function appLopendLees() {
  try { return appLeesStreng(APP_BEURT_LOPEND, {}); }
  catch (e) { logError('app-beurt-lopend', e); try { fs.renameSync(APP_BEURT_LOPEND, APP_BEURT_LOPEND + '.kapot'); } catch (e2) {} return {}; }
}
// f(rij of null) -> nieuwe rij of null (= weg). Synchroon lezen-wijzigen-schrijven: geen await ertussen, dus geen verloren wijziging.
function appLopendZet(jobId, f) {
  try {
    const r = appLopendLees();
    const x = f(r[jobId] || null);
    if (!x && !r[jobId]) return true;
    if (x) r[jobId] = x; else delete r[jobId];
    if (Object.keys(r).length) appSchrijfJson(APP_BEURT_LOPEND, r);
    else { try { fs.unlinkSync(APP_BEURT_LOPEND); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; } }
    return true;
  } catch (e) { logError('app-beurt-lopend', e); return false; }
}
function appLopendWeg(jobId) { return appLopendZet(jobId, function () { return null; }); }
// Starttijd en toestand uit /proc/<pid>/stat (veld 22; wereldleesbaar, ook als de CLI straks als socev draait: Fable C5).
function appProcStat(pid) {
  if (!(Number(pid) > 1)) return null;
  try {
    const s = fs.readFileSync('/proc/' + Number(pid) + '/stat', 'utf8');
    const na = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { state: na[0], start: na[19] };
  } catch (e) { return null; }
}
// Bij de spawn (runOpts.opSpawn in processJob): pid, starttijd en transcript erbij. Een fallback-spawn overschrijft ze.
function appLopendSpawn(jobId, i) {
  const st = appProcStat(i && i.pid);
  appLopendZet(jobId, function (x) {
    if (!x) return null;
    return Object.assign(x, { pid: i.pid, pid_start: st ? st.start : null, transcript: i.transcript || null, loper_id: i.loper_id || null,
      runtime: i.transcript ? 'claude' : (x.runtime === 'gemini' ? 'gemini' : 'codex') });
  });
}

async function appMagBeurt(res, kanaal, rij) {
  if (!(await appRolOk())) { appWeiger(res, 409, 'Socev draait nu op de andere kant; probeer het zo opnieuw', 'rol passief'); return false; }
  if (!rij && appLopend(kanaal)) { appWeiger(res, 409, 'Socev is in dit kanaal nog bezig; wacht op het antwoord', 'kanaal bezig'); return false; }
  if (rij === 'getypt' && appGetyptInRij(kanaal) >= APP_RIJ_GETYPT_MAX) { appWeiger(res, 429, 'er staan al ' + APP_RIJ_GETYPT_MAX + ' berichten in de rij; wacht tot Socev er een heeft opgepakt', 'getypt rij vol'); return false; }   // wv628
  if (rij === true && appKnopInRij(kanaal) >= APP_KNOP_RIJ_MAX) { appWeiger(res, 429, 'er staan al ' + APP_KNOP_RIJ_MAX + ' knopdrukken in de rij; wacht tot Socev die heeft afgehandeld', 'knop rij vol'); return false; }
  if (!appTeller('beurt', APP_BEURTEN_PER_UUR, 3600000)) { appWeiger(res, 429, 'te veel berichten dit uur (max ' + APP_BEURTEN_PER_UUR + '); probeer het over ' + Math.ceil(appTellerWacht('beurt', 3600000) / 60) + ' min opnieuw', 'grens beurt'); return false; }
  return true;
}
  return { APP_BEURT_LOPEND, appLopendLees, appLopendSpawn, appLopendWeg, appLopendZet, appMagBeurt, appProcStat };
};
