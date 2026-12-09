'use strict';
// server-delen/noodstop.js — uit server.js geknipt (regels 17787–17878 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CONCEPTEN, APP_HEROPEND, APP_REGISTER, APP_SESSIES, APP_UIT, appAudit, appBindingModus, appBindingTelBewaar, appConceptOpruim, appHerstelVervaltTik, appHerstelVervaltWeg, appIoOpruim, appKoppelOpen, appRegister, appRijOpstart, appSchrijfJson, appSessiesBewaar, appSessiesLaad, appStaat, appUploadOpruim, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): POT_VZ_DIR, telIntrekken
// ── noodstop (David 7-10: "via Telegram de apps allemaal kunnen ontkoppelen, in nood") ──
// Aangeroepen door POST /app-noodstop (API_SECRET; n8n "Claude Debug via Telegram", commando /app-noodstop, zonder
// LLM-beurt). Volgorde: eerst app-uit (dan is alles 503, ook als de rest hieronder faalt), dan het geheugen (kan niet
// falen), dan het register. Lopende app-beurten lopen af, maar hun uitslag is zonder sessie niet meer op te halen.
function appNoodstop(bron) {
  const uit = { ok: true, app_uit: false, ingetrokken: [], al_uit: 0, sessies: 0, aanvraag: false, koppelcode: false, heropend_weg: false,
    beurten_vervallen: 0, beurten_lopend: 0, fouten: [] };
  const nu = new Date().toISOString();
  try {
    fs.writeFileSync(APP_UIT, 'noodstop ' + nu + ' via ' + String(bron || 'onbekend').slice(0, 40) + '\n', { mode: 0o600 });
    uit.app_uit = true;
  } catch (e) { uit.fouten.push('app-uit: ' + (e && e.code || e)); }
  uit.sessies = Object.keys(appStaat.sessies).length;
  appStaat.sessies = {}; appStaat.uitdagingen = {}; appStaat.sessiesVuil = false;
  try { fs.unlinkSync(APP_SESSIES); } catch (e) { if (!e || e.code !== 'ENOENT') uit.fouten.push('sessies: ' + (e && e.code || e)); }   // wv231
  // App-beurten: wachtend = vervalt (zie appStartBeurt); al lopend = loopt af (een kindproces halverwege stoppen kan
  // half werk achterlaten), maar de uitslag is zonder sessie niet meer op te halen. Het Telegram-antwoord noemt het aantal.
  Object.keys(jobs).forEach(function (id) {
    const j = jobs[id];
    if (!j.app) return;
    if (j.status === 'pending') { j.app.noodstop = true; uit.beurten_vervallen++; }
    else if (j.status === 'running') uit.beurten_lopend++;
  });
  try { appUploadOpruim(true); } catch (e) { uit.fouten.push('upload: ' + (e && e.code || e)); }   // klaarstaande bestanden (wv99)
  try { fs.unlinkSync(APP_CONCEPTEN); } catch (e) { if (!e || e.code !== 'ENOENT') uit.fouten.push('concepten: ' + (e && e.code || e)); }   // wv159
  uit.aanvraag = !!appStaat.aanvraag; appStaat.aanvraag = null;
  uit.koppelcode = !!appStaat.koppel; appStaat.koppel = null;
  // wv921: automatisch versturen van POT-nota's uit (rijen vallen terug op concept; aanzetten alleen door de machinekamer)
  try { fs.unlinkSync(path.join(S.POT_VZ_DIR, 'auto-aan')); uit.pot_auto_uit = true; } catch (e) { if (!e || e.code !== 'ENOENT') uit.fouten.push('pot-auto: ' + (e && e.code || e)); }
  try { fs.unlinkSync(path.join(S.POT_VZ_DIR, 'auto-proef')); } catch (e) { if (!e || e.code !== 'ENOENT') uit.fouten.push('pot-proef: ' + (e && e.code || e)); }
  try { fs.unlinkSync(APP_HEROPEND); uit.heropend_weg = true; } catch (e) { if (!e || e.code !== 'ENOENT') uit.fouten.push('koppel-heropend: ' + (e && e.code || e)); }
  // wv135: een lopend verzoek om de herstelcode te laten vervallen is afgebroken; de herstelcode zelf blijft (bewijs om opnieuw op te bouwen)
  uit.herstel_vervalt_weg = appHerstelVervaltWeg();
  try {
    const reg = appRegister();
    reg.apparaten.forEach(function (x) {
      if (!x.actief) { uit.al_uit++; return; }
      x.actief = false; x.cookie_hash = null; x.ingetrokken_op = nu; x.ingetrokken_door = 'noodstop';
      uit.ingetrokken.push({ id: x.id, naam: x.naam, systeem: x.systeem });
    });
    uit.nood_weg = !!reg.nood;   // wv2554: een lopende noodstand vervalt mee (het noodwachtwoord blijft, zoals de herstelcode)
    if (reg.nood) reg.nood = null;
    if (uit.ingetrokken.length || uit.nood_weg) appSchrijfJson(APP_REGISTER, reg);
  } catch (e) { uit.ingetrokken = []; uit.fouten.push('register: ' + String(e && e.message || e).slice(0, 80)); }
  // wv264: ook de telefoon (Tasker) ontkoppelen; opnieuw koppelen in de app na /app-aan
  try { const tu = S.telIntrekken('noodstop'); uit.tel_ingetrokken = tu.ingetrokken; if (tu.fout) uit.fouten.push('tel: ' + tu.fout); } catch (e) { uit.fouten.push('tel: ' + String(e && e.message || e).slice(0, 80)); }
  uit.ok = uit.app_uit && uit.fouten.length === 0;
  appAudit({ route: 'noodstop', m: 'POST', status: uit.ok ? 200 : 500, apparaat: null,
    reden: 'noodstop via ' + String(bron || '').slice(0, 40) + ': ' + uit.ingetrokken.length + ' ingetrokken, ' + uit.sessies + ' sessies' + (uit.fouten.length ? ', fout ' + uit.fouten.join('; ') : '') });
  return uit;
}
// Alleen app-uit weghalen; apparaten blijven ingetrokken (opnieuw koppelen: machinekamer heropent de coderoute).
function appAan(bron) {
  const uit = { ok: true, was_uit: fs.existsSync(APP_UIT), actieve_apparaten: null, koppelen_open: null, fouten: [] };
  try { fs.unlinkSync(APP_UIT); } catch (e) { if (!e || e.code !== 'ENOENT') { uit.ok = false; uit.fouten.push('app-uit: ' + (e && e.code || e)); } }
  try { const reg = appRegister(); uit.actieve_apparaten = reg.apparaten.filter(function (a) { return a.actief; }).length; uit.koppelen_open = appKoppelOpen(reg); }
  catch (e) { uit.fouten.push('register: ' + String(e && e.message || e).slice(0, 80)); }
  appAudit({ route: 'aan', m: 'POST', status: uit.ok ? 200 : 500, apparaat: null, reden: 'app-aan via ' + String(bron || '').slice(0, 40) + (uit.was_uit ? '' : ' (stond al aan)') });
  return uit;
}

// Verlopen sessies en uitdagingen opruimen (geheugen); het register zelf blijft.
setInterval(function () {
  const nu = Date.now();
  let weg = 0;
  Object.keys(appStaat.sessies).forEach(function (h) { if (nu > appStaat.sessies[h].tot) { delete appStaat.sessies[h]; weg++; } });
  if (weg || appStaat.sessiesVuil) appSessiesBewaar();   // wv231
  Object.keys(appStaat.uitdagingen).forEach(function (h) { if (nu > appStaat.uitdagingen[h].tot) delete appStaat.uitdagingen[h]; });
  if (appStaat.koppel && nu > appStaat.koppel.tot) appStaat.koppel = null;
  if (appStaat.aanvraag && nu > appStaat.aanvraag.tot) appStaat.aanvraag = null;
  if (new Date(nu).getMinutes() % 10 === 0) { appUploadOpruim(false); appIoOpruim(); appConceptOpruim(); }   // klaarstaand > 1 u en weesmappen (wv99); concepten > 24 u (wv159)
  appHerstelVervaltTik();   // wv135: herstel-vervalt melden of na 48 u opruimen
  // wv316: nonces opruimen, telling wegschrijven, modus nalezen (een wissel komt zo ook zonder verkeer in audit en debug-bot)
  appStaat.bindingNonces.forEach(function (t, k) { if (t <= nu) appStaat.bindingNonces.delete(k); });
  appBindingTelBewaar();
  try { appBindingModus(); } catch (e) { logError('app-binding-modus', e); }
}, 60 * 1000).unref();
setTimeout(function () { appIoOpruim(); }, 30 * 1000).unref();   // na een herstart bestaat geen app-beurt meer: weesmappen weg
appRijOpstart().catch(function (e) { logError('app-rij', e); });   // wv628: berichten die in de rij stonden: "niet verwerkt" + terug in het invoerveld
// wv231: sessies van vóór de herstart terug (alleen wat nog loopt, van een actief apparaat); in de audit één regel
(function () {
  let r;
  try { r = appSessiesLaad(); }
  catch (e) {   // nooit de hele server laten vallen om een sessiebestand (Fable wv231)
    appStaat.sessies = {}; logError('app-sessies-laad', e);
    try { fs.unlinkSync(APP_SESSIES); } catch (e2) {}
    r = { hersteld: 0, vervallen: 0, fout: String(e && e.message || e).slice(0, 80) };
  }
  if (r.hersteld || r.vervallen || r.fout) appAudit({ route: 'sessies-herstart', m: 'START', status: r.fout ? 500 : 200, apparaat: null,
    reden: r.hersteld + ' sessies hersteld, ' + r.vervallen + ' vervallen' + (r.fout ? ', ' + r.fout : '') });
  try { appBindingModus(); } catch (e) { logError('app-binding-modus', e); }   // wv316: niet-standaard modus bij de start in de audit
})();
  return { appAan, appNoodstop };
};
