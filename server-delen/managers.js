'use strict';
// server-delen/managers.js — uit server.js geknipt (regels 30459–30625 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { DEFAULT_WS, RUNTIMES_LIJST, VAULT, account1Vangnet, appAntwoord, appAudit, appKnopVraagTekst, appRolOk, appSbRpc, appStuur, appTeller, appVragen, appWeiger, berichtIntern, crypto, enqueue, fs, jobs, logError, onderhoud, ovisLoopt, ovisStartScript, path, processJob, resolveKeuze, rolPrimair, saveSessions, schrijfLog, serverPad, serverProefDeel, sessieResetOp, sessieSleutel, sessionKey, uitrolWacht, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): chatSessions, nu
// ── Managers op afroep (wv895, 23-10-2026; ontwerp + Fable-review: mk-scripts/wv895/ontwerp.md) ──
// App "Managers": per manager (Data, Design, CISO) wat hij bewaakt, laatste en volgende ronde, open bevindingen en Nu draaien. Logica in
// managers.js; hier de koppeling: routes /app/managers(*) na de app-poort (sinds wv4128 alleen lezen: stand en rapporten), POST /smal/manager-ronde (wv4128: alleen de machinekamer; vroeger Socev met Davids verse Ja-knop
// op een vraag die de manager noemt; de machinekamer met API_SECRET direct), de run op de eigen sessie van de manager (zoals n8n: sessie
// wissen, dan dezelfde processJob; dus dezelfde omgeving via runIsMk/SOCEV_ENV_EXTRA), het rapport naar de machinekamer (bron manager) en
// /health.managers. Ontbreekt managers.js in de release (terugrol), dan 404 op de routes en managers.aan=false in /health.
const MANAGERS_DIR = serverPad('managers', process.env.MANAGERS_DIR, '/opt/data/managers', serverProefDeel('managers'));
function managersStartRun(o) {
  const ws = DEFAULT_WS, key = sessionKey(ws, o.sessie);
  if (key) { RUNTIMES_LIJST.forEach(function (rt) { delete S.chatSessions[sessieSleutel(key, rt)]; }); saveSessions(); sessieResetOp[key] = Date.now(); }
  const keuze = resolveKeuze(o.model ? { model: o.model } : {});
  if (keuze.fout) throw new Error('model: ' + (keuze.fout.melding || keuze.fout.error));
  const jobId = crypto.randomBytes(8).toString('hex');
  jobs[jobId] = { status: 'pending', created: Date.now(), workspace: ws, chat_id: o.sessie, runtime: keuze.runtime, manager: true };
  schrijfLog(S.nu() + ' manager-ronde ' + velden({ job: jobId, sessie: o.sessie, runtime: keuze.runtime, model: keuze.model || '(default)' }));
  const klaar = new Promise(function (resolve) {
    enqueue(key, function () {
      // Fable diffreview #5: kwam er intussen een weekronde vóór in de rij, dan nooit verder in díe sessie: hier opnieuw wissen
      if (key) { RUNTIMES_LIJST.forEach(function (rt) { delete S.chatSessions[sessieSleutel(key, rt)]; }); saveSessions(); sessieResetOp[key] = Date.now(); }
      return processJob(jobId, o.prompt, undefined, undefined, o.sessie, ws, keuze, undefined).then(function () {
        const j = jobs[jobId];
        if (!j) return resolve({ ok: false, error: 'job verdwenen' });
        j.opgehaald = Date.now();   // niemand haalt hem via /result op; anders wacht een uitrol er 10 min op
        const r = Object.assign({}, j.result || {});
        if (r.output_file) { try { r.output = fs.readFileSync(r.output_file, 'utf8'); } catch (e) { r.output = ''; } }
        resolve(r);
      }, function (e) { resolve({ ok: false, error: String(e && e.message || e).slice(0, 200) }); });
    });
  });
  return { job_id: jobId, klaar: klaar };
}
function managersJobs(sessie) {
  return Object.keys(jobs).filter(function (id) { const j = jobs[id]; return j && !j.agent && j.chat_id === sessie && j.workspace === DEFAULT_WS; })
    .map(function (id) { return { id: id, status: jobs[id].status, created: jobs[id].created }; });
}
// Davids Ja (app-knop) op een vraag in het hoofdkanaal, op vraag-id (de 8 tekens die in de [KNOP]-beurt staan; een hash van de vraagzin,
// dus dezelfde zin op een andere dag heeft hetzelfde id): de nieuwste Ja die nog niet gebruikt is. Leest het vragenregister van de pod
// in /opt/data/socev-app-data. Kanttekening (Fable diffreview wv895 #1): zolang het hoofdkanaal als dezelfde uid draait, kan een
// gemanipuleerde Socev-sessie dat bestand schrijven; pas met de loper voor het hoofdkanaal is dit een grens (zie managers.js).
async function managersKnopJa(hash, gebruikt) {
  let v;
  try { v = appVragen(); } catch (e) { return { ok: false, fout: 'vragenregister onleesbaar' }; }
  const rijen = Object.keys(v).filter(function (x) { return x.slice(-9) === ':' + hash && v[x] && v[x].kanaal === 'hoofd'; });
  if (!rijen.length) return { ok: false, fout: 'die vraag ken ik niet (alleen een vraag in het hoofdkanaal met Davids app-knop telt)' };
  const ja = rijen.map(function (x) { return { k: x, an: appAntwoord(v[x]) }; })
    .filter(function (r) { return r.an && r.an.keuze === 'ja' && (gebruikt || []).indexOf(r.k) < 0; })
    .sort(function (a, b) { return Date.parse(b.an.t) - Date.parse(a.an.t); })[0];
  if (!ja) return { ok: false, fout: rijen.some(function (x) { const an = appAntwoord(v[x]); return an && an.keuze === 'ja'; }) ? 'die Ja is al gebruikt voor een ronde' : 'David drukte geen Ja op die vraag' };
  const k = ja.k, an = ja.an;
  const vt = await appKnopVraagTekst(k.split(':')[0], 'hoofd', hash);
  if (!vt) return { ok: false, fout: 'de vraagzin is niet meer leesbaar' };
  return { ok: true, tekst: String(vt.tekst || ''), t: Date.parse(an.t), sleutel: k };
}
const MANAGERS_MOD = (function () { const p = path.join(__dirname, 'managers.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('managers', e); return null; } })();
const managers = (function () {
  if (!MANAGERS_MOD) return null;
  try {
    return MANAGERS_MOD.maak({ dir: MANAGERS_DIR, fout: logError, jobsOpSessie: managersJobs, startRun: managersStartRun,
      startScript: ovisStartScript,   // wv979: Bibliothecaris (soort script)
      scriptLoopt: function (id) { return id === 'bibliothecaris' && ovisLoopt.nu === 'bibliothecaris' ? { job_id: 'tijdklok', created: ovisLoopt.sinds } : null; },   // diffreview #11
      rolPrimair: rolPrimair, uitrolWacht: function () { return !!uitrolWacht().wacht || onderhoud.stand().aan; }, vangnet: account1Vangnet,   // wv1271: ook onderhoudsstand
      bericht: function (b) {
        return berichtIntern({ kanaal: 'machinekamer', bron: 'manager', klasse: 'normaal', soort: b.soort, tekst: b.tekst, sleutel: b.sleutel }).then(function (r) {
          if (r.status !== 200) logError('manager-bericht', new Error('bericht gaf ' + r.status + ' ' + JSON.stringify(r.j || {}).slice(0, 160)));
          return r;
        });
      } });
  } catch (e) { logError('managers', e); return null; }
})();
// na een herstart: een afgebroken ronde op afroep krijgt één regel (na 60 s: app en rol zijn dan klaar)
if (managers) setTimeout(function () { try { managers.opstart(); } catch (e) { logError('managers-opstart', e); } }, 60000).unref();
function managersInfo() { if (!managers) return { aan: false }; try { return managers.health(); } catch (e) { return { aan: true, fout: true }; } }
// wv4128 (3C136): box en de archiefmaanden (Meldingen/Archief/machinekamer-JJJJ-MM.md) van de laatste drie maanden; ontbreekt er één, dan
// gewoon zonder. Cache op mtime, zodat 30 s-verversen niet elke keer megabytes leest.
const managersBoxCache = {};
async function managersBoxTeksten() {
  const map = path.join(VAULT, '00_Systeem', 'Meldingen');
  const paden = [path.join(map, 'machinekamer.md')];
  const t = new Date();
  for (let i = 0; i < 3; i++) {
    const x = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1));
    paden.push(path.join(map, 'Archief', 'machinekamer-' + x.getUTCFullYear() + '-' + String(x.getUTCMonth() + 1).padStart(2, '0') + '.md'));
  }
  const uit = [];
  for (const p of paden) {
    let st;
    try { st = await fs.promises.stat(p); } catch (e) { continue; }
    const c = managersBoxCache[p];
    if (c && c.mtime === st.mtimeMs && c.size === st.size) { uit.push(c.tekst); continue; }
    const tekst = await fs.promises.readFile(p, 'utf8');
    managersBoxCache[p] = { mtime: st.mtimeMs, size: st.size, tekst: tekst };
    uit.push(tekst);
  }
  return uit;
}
// wv4135: register (alleen lezen) en de meldregels van staande afspraken; een onleesbaar bestand = geen afspraken tonen
const MANAGERS_REGISTER = serverPad('managers_register', process.env.MANAGERS_REGISTER, '/opt/data/mk-scripts/toestemmingen.json', serverProefDeel('toestemmingen.json'));
const MANAGERS_AFSPRAKEN_LOG = serverPad('managers_afspraken_log', process.env.MANAGERS_AFSPRAKEN_LOG, '/opt/data/managers/afspraken-log.jsonl', serverProefDeel('afspraken-log.jsonl'));
const MANAGERS_TOESTEMMING_PY = serverPad('managers_toestemming', process.env.MANAGERS_TOESTEMMING_PY, '/opt/data/mk-scripts/toestemming.py', serverProefDeel('toestemming.py'));
function managersRegister() { try { return JSON.parse(fs.readFileSync(MANAGERS_REGISTER, 'utf8')); } catch (e) { if (!(e && e.code === 'ENOENT')) logError('managers-register', e); return null; } }
function managersAfsprakenLog() { try { return fs.readFileSync(MANAGERS_AFSPRAKEN_LOG, 'utf8').split('\n').filter(Boolean).slice(-500); } catch (e) { return []; } }
async function appManagers(req, res, a, d, route) {
  if (!managers) return appWeiger(res, 404, 'Managers zit niet in deze versie van de pod', 'managers ontbreekt');
  if (route === 'GET /app/managers') {
    res._app.stil = true;   // de App ververst elke 30 s zolang er een ronde loopt
    let sb = null, fout = null;
    // wv4204 (3C176): de week ("Deze week van je managers") naast de stand; faalt hij (of kent de databank hem nog niet), dan zonder week
    const weekP = typeof MANAGERS_MOD.weekRegels === 'function'
      ? appSbRpc('mk_managers_week', { p_managers: MANAGERS_MOD.rpcInvoer(), p_dagen: MANAGERS_MOD.WEEK_DAGEN }).catch(function (e) { logError('app-managers-week', e); return null; })
      : Promise.resolve(null);
    try { sb = await appSbRpc('mk_managers_stand', { p_managers: MANAGERS_MOD.rpcInvoer() }); }
    catch (e) { logError('app-managers', e); fout = 'bevindingen en hartslag zijn nu niet leesbaar'; }
    const kaarten = managers.stand(sb);
    const wk = await weekP;
    if (wk && sb) { const t = Date.now(); kaarten.forEach(function (k) { k.week = MANAGERS_MOD.weekRegels(k, wk, t); }); }
    if (typeof MANAGERS_MOD.afspraken === 'function') {   // wv4135 (3C73): Dit mag ik zelf (registerrijen afspraak-<m>-*, status aan)
      const reg = managersRegister(), log = managersAfsprakenLog();
      kaarten.forEach(function (k) { k.afspraken = MANAGERS_MOD.afspraken(reg, log, k.id); });
    }
    return appStuur(res, 200, { ok: true, managers: kaarten, fout: fout });
  }
  // wv4135 (3C124): Jouw besluiten van één manager (beantwoorde kaarten + effectregel), pas bij de tik geladen
  const bm = /^GET \/app\/managers\/besluiten\/([a-z]{2,20})$/.exec(route);
  if (bm) {
    const ids = typeof MANAGERS_MOD.besluitIds === 'function' ? MANAGERS_MOD.besluitIds(bm[1]) : [];
    if (!ids.length) return appWeiger(res, 404, 'onbekende manager', 'managers besluiten');
    let r;
    try { r = await appSbRpc('mk_managers_besluiten', { p_managers: ids, p_max: 50 }); }
    catch (e) { logError('app-managers', e); return appWeiger(res, 503, 'je besluiten zijn nu niet leesbaar', 'managers besluiten'); }
    return appStuur(res, 200, Object.assign({ ok: true, manager: bm[1] }, MANAGERS_MOD.besluitVorm(r)));
  }
  // wv4135 (3C73): Intrekken van een staande afspraak = registerrij op uit (krapper kan altijd op Davids woord; geen vingerafdruk).
  // Via toestemming.py status (log + leeskopie), nooit zelf in het register schrijven. Daarna vraagt de manager het weer.
  if (route === 'POST /app/managers/afspraak/intrekken') {
    const id = d && typeof d.id === 'string' ? d.id : '';
    const mm = MANAGERS_MOD.AFSPRAAK_RE && MANAGERS_MOD.AFSPRAAK_RE.exec(id);
    if (!mm) return appWeiger(res, 400, 'ongeldige afspraak', 'managers intrekken id');
    if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
    if (!appTeller('managers-intrekken', 10, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens managers intrekken');
    const reg = managersRegister();
    const rij = reg && Array.isArray(reg.rijen) ? reg.rijen.find(function (r) { return r && r.id === id; }) : null;
    if (!rij || rij.manager !== mm[1]) return appWeiger(res, 404, 'deze afspraak bestaat niet', 'managers intrekken onbekend');
    if (rij.status !== 'aan') return appStuur(res, 200, { ok: true, id: id, status: rij.status, al: true });
    const tijd = new Date().toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    const uit = await new Promise(function (klaar) {
      require('child_process').execFile('python3', ['-I', MANAGERS_TOESTEMMING_PY, 'status', id, 'uit', '--gemeten', 'David tikte Intrekken in Apps › Managers (' + tijd + ')',
        '--reden', 'David: Intrekken (app, ' + tijd + ')'], { timeout: 30000, maxBuffer: 1024 * 1024 }, function (e, so, se) {
        klaar({ ok: !e, tekst: String(so || '') + String(se || '') });
      });
    });
    if (!uit.ok) { logError('app-managers-intrekken', new Error(uit.tekst.slice(0, 300))); return appWeiger(res, 502, 'intrekken lukte nu niet; probeer het zo nog eens', 'managers intrekken'); }
    appAudit({ route: 'managers-intrekken', m: 'tik', status: 200, apparaat: null, reden: 'afspraak ' + id + ' ingetrokken (registerrij uit)' });
    return appStuur(res, 200, { ok: true, id: id, status: 'uit' });
  }
  // wv4128 (3C136): de vijf nieuwste rapporten van één manager (box-rijen van zijn rondes; box + archief van de laatste drie maanden)
  const rm = /^GET \/app\/managers\/rapporten\/([a-z]{2,20})$/.exec(route);
  if (rm) {
    const m = MANAGERS_MOD.MANAGERS.find(function (x) { return x.id === rm[1]; });
    if (!m) return appWeiger(res, 404, 'onbekende manager', 'managers rapporten');
    let lijst = [];
    try { lijst = MANAGERS_MOD.rapporten(await managersBoxTeksten(), m, 5); }
    catch (e) { logError('app-managers', e); return appWeiger(res, 503, 'de rapporten zijn nu niet leesbaar', 'managers rapporten'); }
    return appStuur(res, 200, { ok: true, manager: m.id, naam: m.naam, rapporten: lijst });
  }
  return appWeiger(res, 404, 'onbekend', 'managers route');
}
// ── einde managers ──
  return { MANAGERS_MOD, appManagers, managers, managersInfo, managersKnopJa };
};
