'use strict';
// server-delen/socev-stuurt-weergave-logica.js — uit server.js geknipt (regels 21694–21753 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_JOB_RE, appStaat, fs, logError, path, schrijfLog } = S;
// ── wv1712 (OVIS M6-pod, ontwerplijnen § 3.6): Socev stuurt de weergave. De logica staat in app-open.js; hier knippen, registreren
// wat de pod in een beurt maakte en uitleveren. Socev zet als laatste regel [OPEN scherm=… focus=…]; die regel gaat uit ALLE uitvoer
// (processJob: app, Telegram, heartbeat; processAgent; /bericht; antwoorden na een herstart). Alleen een getypte app-beurt in het
// hoofdgesprek krijgt hem als veld (job.app.open, ook in het app-log), en alleen het apparaat van die beurt krijgt het veld terug
// (/app/uitslag en /app/geschiedenis). Een wissel (vorm 3) alleen bij focus leeg of iets wat de pod in deze beurt maakte, en alleen
// in het verse antwoord (APP_OPEN_VERS_MS); al het andere is een kaartlink (vorm 1). Ontbreekt app-open.js (terugrol): de tekst
// blijft zoals hij was en er komt geen veld (de app van vóór M6 kent het veld niet).
const APP_OPEN_VERS_MS = 2 * 60 * 1000, APP_OPEN_LEEG = 'Klaar.';
const APP_OPEN_GEMAAKT_MS = 2 * 60 * 60 * 1000, APP_OPEN_GEMAAKT_MAX = 50;
let appOpenMod = null, appOpenGezocht = false;
function appOpenModule() {
  if (appOpenMod || appOpenGezocht) return appOpenMod;
  appOpenGezocht = true;
  try { const p = path.join(__dirname, 'app-open.js'); if (fs.existsSync(p)) appOpenMod = require(p); } catch (e) { logError('app-open', e); }
  return appOpenMod;
}
// leeg: wat er staat als er na het knippen niets overblijft (agentrapport, herstel: 'Klaar.'; /bericht: '' en dan 400)
function appOpenKnip(tekst, leeg) {
  const L = appOpenModule();
  if (!L || typeof tekst !== 'string') return tekst;
  try { const u = L.uit(tekst); return u.weg && !u.tekst.trim() && leeg !== undefined ? leeg : u.tekst; } catch (e) { logError('app-open', e); return tekst; }
}
// Wat de pod zelf maakte (nu: een bandjesvoorstel via /smal/bandjes/voorstel), met de beurt die het vroeg (SOCEV_BEURT; zonder telt het niet).
function appOpenGemaaktZet(focus, beurt) {
  const l = (appStaat.openGemaakt = (appStaat.openGemaakt || []).filter(function (x) { return Date.now() - x.t < APP_OPEN_GEMAAKT_MS; }));
  l.push({ focus: String(focus), t: Date.now(), beurt: APP_JOB_RE.test(String(beurt || '')) ? String(beurt) : null });
  if (l.length > APP_OPEN_GEMAAKT_MAX) l.splice(0, l.length - APP_OPEN_GEMAAKT_MAX);
}
// Fable diff #1: alleen met de beurt erbij (SOCEV_BEURT via de skill); geen tijdvenster, anders telde een voorstel van een parallelle
// agent of andere sessie (die geen SOCEV_BEURT van een app-beurt hebben) voor de lopende hoofd-beurt.
function appOpenGemaaktVan(jobId) {
  return (appStaat.openGemaakt || []).filter(function (x) { return x.beurt === jobId; }).map(function (x) { return x.focus; });
}
// Na runMetFallback in processJob (vóór spillIfLarge): knippen, en bij een eigen beurt het veld zetten.
function appOpenNaRun(jobId, j, r) {
  const L = appOpenModule();
  if (!L || !r || typeof r.output !== 'string') return;
  let u;
  try { u = L.uit(r.output); } catch (e) { logError('app-open', e); return; }
  if (!u.weg) return;
  r.output = u.tekst;
  const app = j && j.app;
  const t = L.toets(u.regel, { kanaal: app && app.kanaal, soort: app && app.soort, job: jobId, bestanden: Array.isArray(r.files) ? r.files.length : 0,
    gemaakt: app ? appOpenGemaaktVan(jobId) : [] });
  if (app && t.open && r.ok !== false) app.open = t.open;   // Fable diff #5: een mislukte beurt stuurt niets
  if (!r.output.trim()) r.output = APP_OPEN_LEEG;   // Fable diff #4: bestond het antwoord alleen uit de regel, dan geen lege tekst (Telegram weigert die)
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-open', job: jobId, kanaal: app ? app.kanaal : null, weg: u.weg,
    scherm: u.regel ? u.regel.scherm : null, vorm: t.open ? t.open.vorm : null, reden: t.reden }));
}
function appOpenVoor(open, beurtApparaat, a, vers) {
  const L = appOpenModule();
  if (!L || !open) return undefined;
  try { return L.voorApparaat(open, beurtApparaat, a, vers) || undefined; } catch (e) { logError('app-open', e); return undefined; }   // wv3446: geen privé-lijst meer
}
// /app/uitslag: een wissel gaat één keer naar het typende apparaat (Fable diff #7: herladen binnen de 2 min is geen tweede wissel)
function appOpenUitslag(j, a) {
  const o = appOpenVoor(j.app.open, j.app.apparaat, a, !j.app.openGeleverd && Date.now() - (j.done_at || 0) <= APP_OPEN_VERS_MS);
  if (o && o.vorm === 'wissel') j.app.openGeleverd = true;
  return o;
}
  return { APP_OPEN_LEEG, appOpenGemaaktZet, appOpenKnip, appOpenNaRun, appOpenUitslag, appOpenVoor };
};
