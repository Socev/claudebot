'use strict';
// server-delen/ochtendbericht-aangeboden-zodra-gaat.js — uit server.js geknipt (regels 20573–20682 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, TEL_DAGBERICHT_MAX, appLeesEcht, appLeesStreng, appSchrijfJson, appYmd, appYmdPlus, crypto, logError, path, telAudio, telAudit, telDagberichtBestand, telOpruim, telRegister, telRij, telRijBewaar, telSoort, telStaat, telUit, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): TEL_PLEK_MAX_MS
// ── wv4152 (besluitenpagina nr 445 = 3C145, David Ja 25-11-2026 22:09): het ochtendbericht aangeboden zodra je gaat rijden (proef 2 weken) ──
// Meldt de telefoon in de /tel-lus plek Auto (Onderweg: zolang de autostand aanstaat; Tasker: %plek) op een werkdag tussen 05:00 en
// 10:00, en staat de ingesproken briefing van vandaag klaar, dan krijgt dat apparaat één item 'zelf': belletje + vaste zin, tik = de
// bewaarde mp3 van de briefing (geen stemaanroep, geen tel-delen). Aanbieden, nooit vanzelf afspelen; één keer per dag (geen herhaling
// na 4 min), daarna 30 min te tikken. Niet als Onderweg het dagbericht vandaag al ophaalde (Dagbericht-knop). Onderweg gaat voor:
// Tasker krijgt het alleen als er geen Onderweg-sleutel actief is. Teller per dag in tel-ochtendaanbod.json (0600, 60 dagen):
// aangeboden, getikt (deel 1 gevraagd), gespeeld (tot het eind of gestopt), los (Dagbericht-knop). Uit zonder uitrol: {"uit": true}.
const TEL_OCHTEND = path.join(APP_DATA, 'tel-ochtendaanbod.json');
const TEL_OCHTEND_AANKONDIGING = 'Je ochtendbericht staat klaar. Tik op de knop om te luisteren.';
const TEL_OCHTEND_TTL_MS = 30 * 60 * 1000;
const TEL_OCHTEND_VAN = 5, TEL_OCHTEND_TOT = 10;   // uur (Nederlandse tijd), tot = niet meer
const TEL_OCHTEND_DAGEN = 60;
const TEL_OCHTEND_ELKE_MS = 30 * 1000;   // per apparaat hooguit eens per 30 s afwegen (de lus vraagt ± elke minuut)
function telOchtendKlok() {
  const nu = Date.now();
  const uur = Number(new Date(nu).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
  const dag = new Date(nu).toLocaleDateString('en-GB', { timeZone: 'Europe/Amsterdam', weekday: 'short' });
  return { ymd: appYmd(nu), uur: uur, werkdag: ['Sat', 'Sun'].indexOf(dag) < 0 };
}
function telOchtendLees() {
  let j;
  try { j = appLeesStreng(TEL_OCHTEND, { versie: 1, dagen: {} }); } catch (e) { logError('tel-ochtend', e); return null; }   // onleesbaar = niets aanbieden (fail-closed)
  if (!j || typeof j !== 'object' || !j.dagen || typeof j.dagen !== 'object') return null;
  return j;
}
function telOchtendSchrijf(j) {
  const grens = appYmdPlus(appYmd(Date.now()), -TEL_OCHTEND_DAGEN);
  Object.keys(j.dagen).forEach(function (d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < grens) delete j.dagen[d]; });
  appSchrijfJson(TEL_OCHTEND, j);
}
// één veld per dag één keer zetten (de eerste tijd telt)
function telOchtendTel(ymd, veld, extra) {
  try {
    const j = telOchtendLees();
    if (!j) return false;
    const d = j.dagen[ymd] = j.dagen[ymd] && typeof j.dagen[ymd] === 'object' ? j.dagen[ymd] : {};
    if (d[veld]) return false;
    d[veld] = new Date().toISOString();
    if (extra) Object.assign(d, extra);
    telOchtendSchrijf(j);
    telAudit({ route: 'ochtend', m: '-', status: 200, apparaat: null, reden: 'ochtendaanbod ' + veld });
    return true;
  } catch (e) { logError('tel-ochtend', e); return false; }
}
async function telOchtendAanbod(t) {
  const nu = Date.now();
  if (telUit() || telStaat.gestopt || telStaat.ochtendLoopt) return null;
  const vorig = (telStaat.ochtendAfweging = telStaat.ochtendAfweging || {})[t.id] || 0;
  if (nu - vorig < TEL_OCHTEND_ELKE_MS) return null;
  telStaat.ochtendAfweging[t.id] = nu;
  const k = telOchtendKlok();
  if (!k.werkdag || !(k.uur >= TEL_OCHTEND_VAN && k.uur < TEL_OCHTEND_TOT)) return null;
  const j = telOchtendLees();
  if (!j || j.uit === true) return null;
  const vd = j.dagen[k.ymd] || {};
  if (vd.aangeboden || vd.los) return null;
  if (!(Date.parse(t.verloopt) > nu)) return null;
  if (telSoort(t) !== 'onderweg') {   // Onderweg gaat voor; Tasker alleen zonder actieve Onderweg-sleutel
    let ow = true;
    try { ow = telRegister().apparaten.some(function (x) { return x && x.actief && telSoort(x) === 'onderweg' && Date.parse(x.verloopt) > nu; }); } catch (e) { return null; }
    if (ow) return null;
  }
  telStaat.ochtendLoopt = true;
  try {
    const d = await telDagberichtBestand();
    if (!d || d.dag !== k.ymd) return null;   // nog geen ingesproken briefing van vandaag: de volgende melding weegt opnieuw
    if (telUit() || telStaat.gestopt) return null;
    const j2 = telOchtendLees();   // vers: tussen de await door kan de Dagbericht-knop of een ander apparaat geweest zijn
    if (!j2 || j2.uit === true) return null;
    const vd2 = j2.dagen[k.ymd] = j2.dagen[k.ymd] && typeof j2.dagen[k.ymd] === 'object' ? j2.dagen[k.ymd] : {};
    if (vd2.aangeboden || vd2.los) return null;
    const p = telStaat.plek[t.id];
    if (!p || !p.auto || Date.now() - p.t > S.TEL_PLEK_MAX_MS) return null;
    const t2 = Date.now();
    vd2.aangeboden = new Date(t2).toISOString(); vd2.soort = telSoort(t);
    telOchtendSchrijf(j2);   // eerst vastleggen, dan pas in de rij: na een herstart nooit een tweede aanbod
    const x = { id: crypto.randomBytes(8).toString('hex'), apparaat: t.id, soort: 'zelf', ochtend: k.ymd, spreek: 'Je ochtendbericht van vandaag.', rest: false,
      aankondiging: TEL_OCHTEND_AANKONDIGING, t_start: t2, t_klaar: t2, tot: t2 + TEL_OCHTEND_TTL_MS, k_gelogd: 'nvt' };
    telRij().push(x);
    telRijBewaar();
    telAudit({ route: 'ochtend', m: '-', status: 200, apparaat: t.id, reden: 'ochtendaanbod aangeboden' });
    telWek(t.id);
    const a = telAudio(x, 0); if (a) a.catch(function () {});   // aankondiging alvast maken
    return x;
  } finally { telStaat.ochtendLoopt = false; }
}
// De Dagbericht-knop in Onderweg haalde de mp3: telt als gehoord; een open aanbod van vandaag vervalt (geen tweede stem)
function telOchtendLos(t, ymd) {
  if (!ymd) return;
  telOchtendTel(ymd, 'los');
  let om = false;
  telRij().forEach(function (x) { if (x.ochtend && !x.gespeeld && !x.ochtend_tik && x.tot > Date.now()) { x.tot = Date.now(); om = true; } });   // Codex MOET 1: alleen een niet-getikt aanbod
  if (om) { telRijBewaar(); telOpruim(); }
}
async function telOchtendMp3(x) {
  const d = await telDagberichtBestand();
  if (!d || d.dag !== x.ochtend) throw new Error('geen dagbericht van ' + x.ochtend);
  const buf = await appLeesEcht(d.pad);
  if (buf.length > TEL_DAGBERICHT_MAX || buf.length < 4) throw new Error('dagbericht grootte');
  return buf;
}
// /health: vandaag en de laatste 14 dagen (alleen tijden en tellingen)
function telOchtendStand() {
  const j = telOchtendLees();
  if (!j) return { leesbaar: false };
  const vandaag = appYmd(Date.now()), grens = appYmdPlus(vandaag, -14);
  const n = { aangeboden: 0, getikt: 0, gespeeld: 0, los: 0 };
  Object.keys(j.dagen).forEach(function (d) { if (d > grens) Object.keys(n).forEach(function (v) { if (j.dagen[d] && j.dagen[d][v]) n[v]++; }); });
  return { uit: j.uit === true, vandaag: j.dagen[vandaag] || null, dagen_14: n };
}
  return { telOchtendAanbod, telOchtendLos, telOchtendMp3, telOchtendStand, telOchtendTel };
};
