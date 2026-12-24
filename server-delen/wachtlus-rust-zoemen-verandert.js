'use strict';
// server-delen/wachtlus-rust-zoemen-verandert.js — uit server.js geknipt (regels 17362–17443 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PUSH_WACHT_MS, SS, appAudit, appGoedkeurder, appPushAlle, appRegister, appStaat, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appPushMag, appSeintjeVraagStand, appUitvoer, berichtDavidBezig, berichtGezienDoorDavid, berichtNieuwLaatst
// ── wv4702 (systeemreview 8-12, bouwlijst A4): wachtlus en rust (seintje-rust.js). Alleen het zoemen verandert; alles staat in de app. ──
let SEINTJE_RUST_MOD;
const SEINTJE_RUST_UIT = '/opt/data/seintje-rust-uit';   // terug zonder uitrol: dit bestand = oud gedrag (geen wachtlus, geen rust)
function SRUST() {
  if (fs.existsSync(SEINTJE_RUST_UIT)) return null;
  if (SEINTJE_RUST_MOD === undefined) { try { SEINTJE_RUST_MOD = require(path.join(__dirname, 'seintje-rust.js')); } catch (e) { logError('seintje-rust', e); SEINTJE_RUST_MOD = null; } }
  return SEINTJE_RUST_MOD;
}
const APP_PUSH_POD_START = Date.now();   // rust alleen voor seintjes van deze pod (aanwezig staat alleen in het geheugen)
// Het laatste teken van David: echte invoer op een apparaat (POST /app/aanwezig; vaste plek alleen met open slot) of een zichtbare app
// op de telefoon (de goedkeurder pollt /app/nieuw alleen zichtbaar). 0 = niets bekend.
function appLaatsteInvoer() {
  let t = 0;
  const aw = appStaat.aanwezig || {};
  Object.keys(aw).forEach(function (id) { if (aw[id] > t) t = aw[id]; });
  try { const g = appGoedkeurder(appRegister()), k = g ? S.berichtNieuwLaatst()[g.id] || 0 : 0; if (k > t) t = k; } catch (e) {}
  return t;
}
function appSeintjeRust(s, extra) {
  const SR = SRUST();
  if (!SR) return false;
  try {
    return SR.rustOverslaan({ soort: extra && extra.soort, rust: extra && extra.rust, laatst: s && s.laatst, podStart: APP_PUSH_POD_START, nu: Date.now(),
      actiefSinds: function (op) { return appLaatsteInvoer() > op; } });
  } catch (e) { logError('seintje-rust', e); return false; }
}
// Wachtlus na een beurt waarin David bezig was: elke 30 s; gezien = stil, weg (2 min, vaste plek 15 min) of 30 min = stuur().
// Alleen in het geheugen: een herstart ertussen = geen seintje (het antwoord staat in de app; restrisico, ontwerp A4).
function appPushWachtlus(jobId, start, vragerVast, stuur) {
  const SR = SRUST();
  const tik = function () {
    const k = jobs[jobId];
    if (!k || !k.app || k.app.noodstop) return;
    const nu = Date.now(), gz = k.app.gezien || {};
    let gezien = Object.keys(gz).length > 0;
    if (!gezien) try { gezien = S.berichtGezienDoorDavid(k.app.kanaal, Number(k.done_at) || start); } catch (e) {}
    if (!gezien) gezien = appVraagDicht(jobId, k.app.vraag);   // wv5086: een vraag die hij intussen beantwoordde
    let b;
    try { b = SR.wachtBeslis({ start: start, nu: nu, gezien: gezien, laatsteInvoer: appLaatsteInvoer(), vragerVast: vragerVast, bezigNu: !!S.berichtDavidBezig(nu) }); }
    catch (e) { logError('seintje-rust', e); b = 'stuur'; }
    if (b === 'stil') { appAudit({ route: 'push-stil', m: 'POST', status: 0, reden: 'gezien antwoord ' + String(k.app.kanaal || '').slice(0, 24) }); return; }
    if (b === 'stuur') return stuur();
    const t = setTimeout(tik, SR.WACHT_TIK_MS);
    if (t && t.unref) t.unref();
  };
  const t = setTimeout(tik, SR.WACHT_TIK_MS);
  if (t && t.unref) t.unref();
}
// wv1243: de app haalde op, maar het gesprek is niet in beeld (paneel rechts ingeklapt, of David typt elders): niet als gezien tellen
function appNietGezien(req) { return !!(req && req.headers && req.headers['x-app-niet-gezien'] === '1'); }
// Na een app-beurt: haalt de app het antwoord niet binnen 20 s op, dan is hij dicht of op de achtergrond -> seintje.
function appGezienDoor(jobId, apparaatId) {
  const j = jobs[jobId];
  if (!j || !j.app) return;
  (j.app.gezien = j.app.gezien || {})[apparaatId] = Date.now();
}
// wv5086: is de vraag in dit antwoord al beantwoord (of niet meer te beantwoorden), dan nooit meer als vraag melden.
function appVraagDicht(jobId, vraag) {
  if (!vraag || !vraag.hash) return false;
  try { return S.appSeintjeVraagStand(jobId, vraag.hash) === 'dicht'; } catch (e) { logError('seintje-soort', e); return false; }
}
// Keek niemand: alle apparaten. Keek een ander apparaat (laptop thuis open) maar de vrager niet: alleen de vrager.
// Keek de vrager zelf: niemand (Fable-review wv100 B1).
function appPushNaBeurt(jobId) {
  const j = jobs[jobId];
  if (!j || !j.app || j.app.noodstop) return;
  const t = setTimeout(function () {
    const k = jobs[jobId];
    if (!k || !k.app || k.app.noodstop) return;
    const gz = k.app.gezien || {}, iemand = Object.keys(gz).length > 0, vrager = k.app.apparaat;
    if (iemand && gz[vrager]) return;
    // wv804 (ontwerp § 3): alleen wie mag (de Pixel, of zoem aan); een pc-vrager zonder zoem krijgt niets (de Pixel zag het = David zag het)
    const ss = SS(), soort = ss ? ss.soortVanBeurt(k.app.kanaal, !!k.app.vraag) : undefined;   // wv4121
    // wv5086 (David 24-12): een antwoord op een knopdruk van David zelf zoemt niet, tenzij er een nieuwe vraag in staat of er iets misging
    if (ss && ss.knopStil({ soort: k.app.soort, vraag: k.app.vraag, ok: (k.result || {}).ok, uitvoer: S.appUitvoer(k) })) {
      appAudit({ route: 'push-stil', m: 'POST', status: 0, reden: 'knop antwoord ' + String(k.app.kanaal || '').slice(0, 24) });
      return;
    }
    // wv4702 (A4, Codex MOET 1): een antwoord op Davids eigen vraag valt nooit onder de rust (rust: false)
    const stuur = function () {
      if (appVraagDicht(jobId, k.app.vraag)) { appAudit({ route: 'push-stil', m: 'POST', status: 0, reden: 'vraag al beantwoord ' + String(k.app.kanaal || '').slice(0, 24) }); return; }   // wv5086
      const items = [{ id: jobId, v: k.app.vraag && k.app.vraag.hash || undefined }];
      const k2 = jobs[jobId] || k, gz2 = k2.app.gezien || {}, iemand2 = Object.keys(gz2).length > 0;
      appPushAlle('antwoord', 'antwoord ' + k2.app.kanaal, function (id) { return (!iemand2 || id === vrager) && S.appPushMag(id); }, soort ? { soort: soort, rust: false, items: items } : { rust: false }).catch(function (e) { logError('app-push', e); });
    };
    // wv4702 (A4): David bezig (telefoon-app zichtbaar, of invoer elders < 2 min) = niet meteen zoemen maar de wachtlus
    let bezig = 0;
    try { bezig = SRUST() ? S.berichtDavidBezig(Date.now()) : 0; } catch (e) { bezig = 0; }
    if (!bezig) return stuur();
    let vast = false;
    try { const va = appRegister().apparaten.find(function (x) { return x.id === vrager; }); vast = !!va && va.soort === 'vast'; } catch (e) {}
    appPushWachtlus(jobId, Date.now(), vast, stuur);
  }, APP_PUSH_WACHT_MS);
  if (t && t.unref) t.unref();
}
  return { appGezienDoor, appLaatsteInvoer, appNietGezien, appPushNaBeurt, appSeintjeRust };
};
