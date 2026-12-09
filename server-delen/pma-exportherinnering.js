'use strict';
// server-delen/pma-exportherinnering.js — uit server.js geknipt (regels 27949–27999 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appLeesStreng, appSbRpc, appSchrijfJson, appStaat, logError, loketMeld, ovisAms, path, pmaApp, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── PMA-exportherinnering (buiten het PMA-blok: alleen datums en sleutels in de log) ──
// wv4219 (besluitenpagina nr 931 = L31, David Ja 25-11-2026): exportherinnering. Nachtketenstap pma-export (06:30, primaire kant, vóór
// apps-editie van 06:50). Regels en waarom in pma.js exportHerinnering (puur); ontwerp + Codex-ontwerpreview mk-scripts/wv4219/ontwerp.md.
// Eerste week van een kwartaal en de data mist dag 1 (inschrijfgeld) → één Voor jou-kaart pma-kwartaal-<jaar>-q<n> (niet als een andere
// PMA-exportkaart open staat, zoals L26); data bij → die kaart dicht met bewijs; > 45 dagen achter → één regel "Uit je Apps" in het
// ochtendbericht, één keer per stand. Data bij: niets. Staat in APP_DATA/pma-export.json (alleen datums en sleutels). Een fout = ok:false,
// de keten zet één box-rij; de staat blijft dan staan zodat de volgende poging of de volgende dag het opnieuw doet (de kaart is een upsert).
function pmaExportBestand() { return path.join(APP_DATA, 'pma-export.json'); }   // lui: toetsen knippen dit blok zonder APP_DATA
async function pmaExportStap(ctx, opt) {
  const o = opt || {};
  const m = o.mod || pmaApp;
  let P = o.P;
  if (!P) { try { P = require(path.join(__dirname, 'pma.js')); } catch (e) { P = null; } }
  if (!m || typeof m.dataTot !== 'function' || !P || typeof P.exportHerinnering !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const t = o.ams || ovisAms(), dag = ctx && ctx.datum ? ctx.datum : t.datum;
  const bestand = o.bestand || pmaExportBestand();
  const st = appLeesStreng(bestand, {});
  if (st.dag === dag) return { ok: true, al_gedaan: true };
  let pr;
  try { pr = m.dataTot(); } catch (e) { logError('pma-export', new Error('PMA niet te lezen')); return { ok: false, reden: 'PMA niet te lezen' }; }
  if (!pr.length) { appSchrijfJson(bestand, Object.assign({}, st, { dag: dag })); return { ok: true, detail: { praktijken: 0 } }; }
  let open;
  try {
    const j = await (o.lijst || function () { return appSbRpc('mk_voor_jou_lijst', { p_alles: false }); })();
    open = ((j && j.punten) || []).filter(function (x) { return x && /^PMA\b/i.test(String(x.titel || '')) || /^pma-/.test(String(x && x.sleutel)); })
      .map(function (x) { return { sleutel: String(x.sleutel), titel: String(x.titel || ''), status: x.status }; });
  } catch (e) { logError('pma-export', new Error('Voor jou niet te lezen')); return { ok: false, reden: 'Voor jou niet te lezen' }; }
  const u = P.exportHerinnering({ vandaag: dag, praktijken: pr, staat: st, open: open });
  if (u.kaart) {
    try { await (o.zet || function (k) { return appSbRpc('mk_voor_jou_zet', { p: k }); })(u.kaart); if (typeof appStaat !== 'undefined') appStaat.vjCache = null; }
    catch (e) { logError('pma-export', new Error('kaart zetten mislukt')); return { ok: false, reden: 'kaart zetten mislukt' }; }
  }
  let dicht = 0;
  for (const x of u.sluit) {
    try { await (o.status || function (y) { return appSbRpc('mk_voor_jou_status', { p_sleutel: y.sleutel, p_van: y.van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: y.bewijs }); })(x); dicht++; }
    catch (e) { logError('pma-export', new Error('kaart sluiten mislukt')); }   // morgen opnieuw: de regel blijft gelden
  }
  if (dicht && typeof appStaat !== 'undefined') appStaat.vjCache = null;
  const laat = dag === t.datum && t.uur * 60 + t.min >= 6 * 60 + 50;
  let regel = false;
  if (u.regel && !laat) {
    try {
      await (o.meld || loketMeld)({ app: 'pma', onderwerp: 'achterstand', laan: 'editie', editie: 'ochtend', datum: dag, tekst: u.regel, link: 'https://app.socev.dev/?app=pma', doel: { scherm: 'pma' } });
      (u.regel_voor || []).forEach(function (r) { u.staat.gemeld[r.code] = r.data_tot; });
      regel = true;
    } catch (e) { logError('pma-export', new Error('loketregel mislukt')); return { ok: false, reden: 'regel voor het ochtendbericht mislukt' }; }
  }
  appSchrijfJson(bestand, u.staat);
  schrijfLog(S.nu() + ' pma-export ' + velden({ dag: dag, kaart: u.kaart ? u.kaart.sleutel : '-', dicht: dicht, regel: regel ? 'ja' : (u.regel ? 'te laat' : 'nee'), reden: u.reden.join(',') || '-' }));
  return { ok: true, detail: { kaart: u.kaart ? u.kaart.sleutel : null, dicht: dicht, regel: regel, te_laat: (u.regel && laat) || undefined, reden: u.reden } };
}
  return { pmaExportStap };
};
