'use strict';
// server-delen/preventor.js — wv5316: OVIS Preventor (Apps › Preventor). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStaat, appStuur, appTeller, appWeiger, logError, preventor } = S;
// ── wv5316 (David 28-12-2026: "OVIS Preventor ... waar je inzichten geeft in hoe ik het doe"): zijn week, de dagen en wat samenhangt ──────
// De kern (preventor.js, preventor-reken.js) heeft de databank en rekent; dit deel geeft de routes. Alleen een app-sessie (David).
//   GET  /app/preventor               → de week, de dagstrook van 8 weken en de zes vragen
//   GET  /app/preventor/dag/<datum>   → de cijfers en alle berichten van die dag
//   POST /app/preventor/oordeel       { id, oordeel: 'geen' | 'irritatie' | null }   David verbetert de lezing van één bericht
const PV_LINK = 'https://app.socev.dev/?app=preventor';
appStaat.tellers.preventor = [];
function appPreventor(req, res, a, route, d) {
  if (!preventor) return appWeiger(res, 404, 'Preventor zit niet in deze versie van de pod', 'preventor ontbreekt');
  if (!appTeller('preventor', 1500, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens preventor');
  try {
    if (route === 'GET /app/preventor') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, preventor.stand())); }
    const m = /^GET \/app\/preventor\/dag\/(\d{4}-\d{2}-\d{2})$/.exec(route);
    if (m) {
      const u = preventor.dag(m[1]);
      res._app.stil = true;
      return u ? appStuur(res, 200, Object.assign({ ok: true }, u)) : appWeiger(res, 404, 'van deze dag is niets bewaard', 'preventor dag');
    }
    if (route === 'POST /app/preventor/oordeel') {
      const wat = d && d.oordeel === null ? null : String(d && d.oordeel || '-');
      if (!preventor.oordeel(d && d.id, wat)) return appWeiger(res, 400, 'dat bericht of oordeel ken ik niet', 'preventor oordeel');
      res._app.reden = 'preventor oordeel ' + (wat || 'terug');
      return appStuur(res, 200, { ok: true });
    }
    return appWeiger(res, 404, 'onbekend', 'preventor');
  } catch (e) {
    logError('preventor', e);
    return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'preventor fout');
  }
}
// POST /smal/preventor — Socev beantwoordt "hoe is mijn balans?" met dezelfde cijfers als het scherm. Alleen lezen.
function preventorSmal(d) {
  const fout = function (status, f) { return { status: status, j: { ok: false, fout: f, link: PV_LINK } }; };
  if (!preventor) return fout(404, 'preventor.js zit niet in deze release');
  const opdracht = String(d && d.opdracht || 'stand');
  if (opdracht === 'dag') { const u = preventor.dag(d.datum); return u ? { status: 200, j: Object.assign({ ok: true, opdracht: opdracht }, u, { link: PV_LINK }) } : fout(404, 'van deze dag is niets bewaard (datum als jjjj-mm-dd)'); }
  if (opdracht !== 'stand') return fout(400, 'onbekende opdracht (stand, dag)');
  const u = preventor.stand();
  if (u.leeg) return fout(404, 'er is nog niets verzameld');
  const regels = u.regels.map(function (r) { return { naam: r.naam, waarde: r.waarde, tegen_zijn_acht_weken: r.bij, details: r.details.map(function (x) { return x.join(': '); }) }; });
  return { status: 200, j: { ok: true, opdracht: opdracht, van: u.van, tot: u.tot, loopt_achter: u.achter || undefined, uitgezet: u.uit || undefined, zin: u.zin, regels: regels,
    hangt_samen: { volledige_dagen: u.samen.dagen, gevonden: u.samen.gevonden, vragen: u.samen.vragen.map(function (v) { return { vraag: v.vraag, antwoord: v.tekst }; }) },
    over_langere_tijd: { vanaf: u.samen.lang.vanaf, dagen: u.samen.lang.dagen, roosterdagen: u.samen.lang.werkdagen, uitkomsten: u.samen.lang.lijst.map(function (l) { return l.tekst; }) },
    toonlezing: u.toon,
    let_op: 'Op de praktijk = aanwezigheid volgens zijn telefoon, thuiswerk telt niet mee. Irritatie = een lezing door een model die David zelf kan verbeteren. Gaat samen met, nooit: komt door. Een vraag die nog te vroeg is: zeg dat, geef geen voorlopig cijfer. Rooster is een planning voor Tolgaarde.', link: PV_LINK } };
}
// ── einde OVIS Preventor ──
  return { appPreventor, preventorSmal };
};
