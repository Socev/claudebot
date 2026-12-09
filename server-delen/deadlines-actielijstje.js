'use strict';
// server-delen/deadlines-actielijstje.js — uit server.js geknipt (regels 12581–12647 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PORTIE_TABEL, SERVER_ECHT, VV, appN8nRijen, appRolOk, appYmd, logError, path, reqPath, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): KK_MOD, appProjVault, berichtBody, berichtGeheimOk, berichtStuur, kkVerwerkStil, nu
// ── Deadlines in het actielijstje (wv3707, nr 371 = 3C71; waarom en werking in deadline-lijstje.js) ──
// POST /voorwerk/deadlines (n8n AI - Voorwerk, Lees deadlines, pod-geheim in de body): eerst de openstaande tikken in het register
// verwerken, dan de rijpe [jij]-deadlines terug. Na een tik op een deadline-regel (app) en elke 10 min (echte pod, primair) verwerkt de pod
// de tikken zelf: Gedaan/Hoeft niet = regel naar Afgehandeld, Later = verzet-merkteken, getoond = GESEIND-merkteken (heartbeat zwijgt).
const DL_LIJSTJE = (function () { try { return require(path.join(__dirname, 'deadline-lijstje.js')); } catch (e) { logError('deadline-lijstje', e); return null; } })();
const DL_KALENDER_PY = process.env.DL_KALENDER_PY || '/opt/data/scripts/huidig/packages/sb2/src/socev_sb2/kalender_deadlines.py';
function dlRegister() { return path.join(S.appProjVault(), '00_Systeem', 'Deadlines.md'); }
function dlDroog() {
  return new Promise(function (ok, nee) {
    require('child_process').execFile('python3', ['-I', DL_KALENDER_PY, '--droog', '--vault', S.appProjVault()], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 }, function (e, uit) {
      if (e) return nee(new Error('kalender_deadlines --droog: ' + String(e.message || e).slice(0, 200)));
      let j; try { j = JSON.parse(String(uit)); } catch (x) { return nee(new Error('kalender_deadlines --droog: geen json')); }
      if (!j || !Array.isArray(j.items)) return nee(new Error('kalender_deadlines --droog: geen items'));
      ok(j);
    });
  });
}
const dlLijstje = DL_LIJSTJE && DL_LIJSTJE.maak({
  mag: function () { return rolPrimair(); },
  droog: dlDroog,
  lees: function () { return VV().lees(dlRegister(), 'utf8'); },
  wijzig: function (f) { return VV().wijzig(dlRegister(), f); },
  rijen: function () { return appN8nRijen(APP_PORTIE_TABEL, null, 200); },   // wv4503: stapel elke werkdag, ± 40 rijen per dag
  vandaag: function () { return appYmd(Date.now()); },
  log: function (s) { schrijfLog(S.nu() + ' ' + s); },
  nakijk: dlNakijk,   // wv4741: de Nakijker vóór het actielijstje (zie deadline-lijstje.js, nakijkLijst)
});
// wv4741: nakijk.py --alleen-vault (lokaal, alleen lezen, geen netwerk); punten op stdin, één JSON-regel terug
function dlNakijk(punten) {
  const v = S.appProjVault(), py = path.join(v, '.claude', 'skills', '_ochtend-nakijken', 'nakijk.py');
  return new Promise(function (ok, nee) {
    const k = require('child_process').execFile('python3', ['-I', py, '--alleen-vault'], { cwd: v, timeout: 30000, maxBuffer: 2 * 1024 * 1024,
      env: Object.assign({}, process.env, { NAKIJK_VAULT: v }) }, function (e, uit) {
      if (e) return nee(new Error('nakijk.py: ' + String(e.message || e).slice(0, 200)));
      let j; try { j = JSON.parse(String(uit)); } catch (x) { return nee(new Error('nakijk.py: geen json')); }
      ok(j);
    });
    k.stdin.on('error', function () {});
    k.stdin.end(JSON.stringify(punten));
  });
}
// wv4717: nachtketen-stap deadline-verlopen (zie daar). Geeft { ok, al_gedaan?, detail: { verplaatst } }.
function deadlineVerlopenStap(ctx) {
  if (!DL_LIJSTJE || typeof DL_LIJSTJE.sluitVerlopen !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  if (!rolPrimair()) return { ok: true, al_gedaan: true, detail: { rol: 'passief' } };
  const vandaag = ctx && /^\d{4}-\d{2}-\d{2}$/.test(String(ctx.datum || '')) ? ctx.datum : appYmd(Date.now());
  let u = null;
  VV().wijzig(dlRegister(), function (t) { if (!rolPrimair()) { u = { niets: 'rol' }; return null; } u = DL_LIJSTJE.sluitVerlopen(t, vandaag); return u.tekst || null; });
  const verplaatst = u && u.tekst ? u.verplaatst : 0;
  if (verplaatst) schrijfLog(S.nu() + ' deadline-verlopen verplaatst=' + verplaatst);
  return { ok: true, al_gedaan: verplaatst ? undefined : true, detail: { verplaatst: verplaatst, niets: u && u.niets ? u.niets : undefined } };
}
function dlVerwerkStil(waar) { if (!dlLijstje || !rolPrimair()) return Promise.resolve(null); return dlLijstje.verwerk().catch(function (e) { logError('deadline-lijstje ' + waar, e); return null; }); }
function voorwerkDeadlinesIsPad(req) { return reqPath(req) === '/voorwerk/deadlines'; }
function voorwerkDeadlinesRoute(req, res) {
  if (req.method !== 'POST') { req.resume(); return S.berichtStuur(res, 405, { ok: false, fout: 'alleen POST' }); }
  S.berichtBody(req, 64 * 1024, function (fout, d) {
    if (fout === 'afgebroken') return;
    if (fout || !d) return S.berichtStuur(res, 400, { ok: false, fout: 'ongeldige json' });
    if (!S.berichtGeheimOk(d)) return S.berichtStuur(res, 401, { ok: false, fout: 'niet toegestaan' });
    if (!dlLijstje) return S.berichtStuur(res, 503, { ok: false, fout: 'deadline-lijstje.js ontbreekt' });
    appRolOk().then(async function (primair) {
      if (!primair) return S.berichtStuur(res, 409, { ok: false, fout: 'passief' });
      const verwerkt = await dlVerwerkStil('route');
      const lijst = await dlLijstje.deadlines();
      S.kkVerwerkStil('route');
      // wv4038 (3C63): alle gezette koppelingen uit ## Actueel (ook van regels die nog niet rijp zijn); Kies portie maakt er groepen van
      let koppels = null;
      // Codex wv4038 MOET 1: regelnummers van --droog gelden alleen voor de tekst die het las: lees vóór en na, alleen bij gelijk (anders null)
      if (S.KK_MOD) {
        try {
          const voor = VV().lees(dlRegister(), 'utf8'), items = (await dlDroog()).items, na = VV().lees(dlRegister(), 'utf8');
          koppels = voor === na ? S.KK_MOD.registerKoppels(items, voor, DL_LIJSTJE.cellen) : null;
          if (koppels === null) logError('koppel-klus koppels', new Error('register veranderde tijdens het lezen; deze ronde zonder koppels'));
        } catch (e) { logError('koppel-klus koppels', e); koppels = null; }
      }
      res._log.reden = 'deadlines ' + lijst.length + (koppels ? ' koppels ' + koppels.length : '');
      S.berichtStuur(res, 200, { ok: true, vandaag: appYmd(Date.now()), verwerkt: verwerkt, deadlines: lijst, koppels: koppels });
    }).catch(function (e) { logError('voorwerk-deadlines', e); S.berichtStuur(res, 500, { ok: false, fout: 'register niet te lezen' }); });
  });
}
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { if (rolPrimair()) dlVerwerkStil('ronde'); }, 10 * 60000).unref(); }   // wv3955: poort- en UI-toets laden dit blok zonder SERVER_ECHT
  return { DL_LIJSTJE, deadlineVerlopenStap, dlDroog, dlLijstje, dlRegister, dlVerwerkStil, voorwerkDeadlinesIsPad, voorwerkDeadlinesRoute };
};
