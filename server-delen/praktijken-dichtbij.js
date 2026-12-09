'use strict';
// server-delen/praktijken-dichtbij.js — uit server.js geknipt (regels 16477–16541 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PRAKTIJKEN, appKort, appSbRpc, logError } = S;
// ── dichtbij (wv3081): de gemeente van de praktijk naast haar regio en Nederland ──
// David 14-11-2026 22:16: "CijferMeester moet niet Leusden-specifiek zijn, maar dat soort detailniveau voor elke gemeente kunnen leveren.
// Wel kan dergelijk Leusden-specifieke toesplitsing handig zijn bij OVIS PMA, waar CijferMeester dan misschien weer de data kan
// aanleveren." De Cijfer-Meester levert per willekeurige gemeente via RPC zd_gemeente (zorgdata: gemeentesleutel CBS + Vektis,
// regio = CBS-indeling, BEREKEND uit de gemeenten, niet opgeslagen); hier alleen de vaste vraag voor de gemeente van de praktijk
// (`gemeente` in APP_PRAKTIJKEN). Geen taalmodel, geen invoer van de app, openbare sectorcijfers. Lukt het niet: geen blok, één regel.
const APP_DICHTBIJ_INDELING = 'jeugdregio';   // CBS: voor Leusden 'Eemland' (Amersfoort, Baarn, Bunschoten, Eemnes, Leusden, Soest, Woudenberg)
const APP_DICHTBIJ_TEGELS = ['kosten_hz_pv', 'aandeel_65plus', 'aandeel_80plus', 'afstand_huisarts_km', 'afstand_hap_km'];
const APP_DICHTBIJ_STAND = ['bron heeft nieuwer', 'niet recent gekeken', 'bron gestopt', 'niet te meten', 'bij'];   // slechtste eerst
function appDichtbijRond(v, d) { return typeof v === 'number' && isFinite(v) ? Math.round(v * Math.pow(10, d)) / Math.pow(10, d) : null; }
// Eén tegel per reeks: het laatste jaar met een gemeentecijfer, met regio en Nederland uit hetzelfde jaar.
function appDichtbijTegel(r, regioNaam, nLeden) {
  const jaren = (Array.isArray(r.jaren) ? r.jaren : []).filter(function (j) { return j && typeof j.gemeente === 'number' && isFinite(j.gemeente); });
  if (!jaren.length) return null;
  const j = jaren[jaren.length - 1], d = Number(r.decimalen) || 0;
  const vers = Array.isArray(r.versheid) ? r.versheid : [];
  const stand = APP_DICHTBIJ_STAND.find(function (s) { return vers.some(function (v) { return v && v.stand === s; }); }) || 'niet te meten';
  const ververst = vers.map(function (v) { return v && String(v.ververst_op || '').slice(0, 10); }).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); }).sort().pop() || null;
  const bronnen = (Array.isArray(r.bronnen) ? r.bronnen : []).map(function (b) { return appKort(b, 120); });
  const vektis = bronnen.some(function (b) { return /vektis/i.test(b); });
  return { code: r.code, label: appKort(r.naam, 80), eenheid: appKort(r.eenheid, 40), decimalen: d, jaar: j.jaar, voorlopig: !!j.voorlopig,
    gemeente: appDichtbijRond(j.gemeente, d), regio: appDichtbijRond(j.regio, d), nl: appDichtbijRond(j.nl, d),
    regio_n: typeof j.regio_n === 'number' ? j.regio_n : null, regio_leden: nLeden,
    bron: (vektis ? 'bron: Vektis — ' : '') + (bronnen.join('; ') || 'Cijfer-Meester') + (typeof j.regio === 'number' ? '; ' + regioNaam + ' berekend uit de ' + nLeden + ' gemeenten' : ''),
    ververst: ververst, stand: stand, kanttekening: r.kanttekening ? appKort(r.kanttekening, 400) : null };
}
// Lijn over de jaren voor de kosten per verzekerde (gemeente, regio, Nederland), vanaf 2015.
function appDichtbijLijn(r, gem, regioNaam) {
  const jaren = (Array.isArray(r && r.jaren) ? r.jaren : []).filter(function (j) { return j && j.jaar >= 2015 && typeof j.gemeente === 'number'; });
  if (jaren.length < 2 || jaren.length > 60) return null;
  const rond = function (v) { return appDichtbijRond(v, Number(r.decimalen) || 0); };
  return { soort: 'lijn', titel: appKort(r.naam, 80) + ' — ' + gem + ', ' + regioNaam + ' en Nederland', eenheid: '€', x: jaren.map(function (j) { return String(j.jaar); }),
    reeksen: [{ naam: gem, waarden: jaren.map(function (j) { return rond(j.gemeente); }) }, { naam: regioNaam, waarden: jaren.map(function (j) { return rond(j.regio); }) },
      { naam: 'Nederland', waarden: jaren.map(function (j) { return rond(j.nl); }) }],
    bron: 'Vektis — ' + ((r.bronnen || []).map(function (b) { return appKort(b, 120); }).join('; ') || 'Vektis open data') + '; ' + regioNaam + ' berekend (gewogen naar verzekerdejaren)' };
}
function appDichtbijBlok(p, praktijken) {
  if (!p || p.ok !== true || !p.gemeente || !p.regio || !Array.isArray(p.reeksen)) return null;
  const gem = appKort(p.gemeente.naam, 60), regioNaam = appKort(p.regio.naam, 60);
  const leden = Array.isArray(p.regio.gemeenten) ? p.regio.gemeenten.map(function (g) { return appKort(g, 60); }) : [];
  const per = {};
  p.reeksen.forEach(function (r) { if (r && r.code) per[r.code] = r; });
  const tegels = APP_DICHTBIJ_TEGELS.map(function (c) { return per[c] ? appDichtbijTegel(per[c], regioNaam, leden.length) : null; }).filter(Boolean);
  if (!tegels.length) return null;
  const inw = per.inwoners ? appDichtbijTegel(per.inwoners, regioNaam, leden.length) : null;
  const lijn = appDichtbijLijn(per.kosten_hz_pv, gem, regioNaam);
  return { gemeente: { code: appKort(p.gemeente.code, 10), naam: gem, inwoners: inw ? inw.gemeente : null },
    regio: { naam: regioNaam, indeling: 'CBS-regio-indeling ' + appKort(p.regio.indeling, 30) + ', ' + leden.length + ' gemeenten', gemeenten: leden, inwoners: inw ? inw.regio : null },
    nl: { inwoners: inw ? inw.nl : null }, peiljaar_inwoners: inw ? inw.jaar : null, praktijken: praktijken, tegels: tegels, grafieken: lijn ? [lijn] : [],
    vraag: 'Vergelijk de huisartsenzorgkosten in ' + gem + ' met ' + regioNaam + ' en Nederland sinds 2015' };
}
async function appDichtbij() {
  const per = {};
  APP_PRAKTIJKEN.forEach(function (d) { if (d.gemeente) (per[d.gemeente] = per[d.gemeente] || []).push(d.code); });
  const uit = [];
  let fout = false;
  await Promise.all(Object.keys(per).map(function (gm) {
    return appSbRpc('zd_gemeente', { p_gemeente: gm, p_indeling: APP_DICHTBIJ_INDELING, p_van: 2015 }, 10000).then(function (p) {
      const b = appDichtbijBlok(p, per[gm]);
      if (b) uit.push(b); else fout = true;
    }, function (e) { logError('app-praktijken', e); fout = true; });
  }));
  return { blokken: uit, fout: fout };
}
// ── einde dichtbij ──
  return { appDichtbij };
};
