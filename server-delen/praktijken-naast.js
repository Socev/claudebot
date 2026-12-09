'use strict';
// server-delen/praktijken-naast.js — uit server.js geknipt (regels 16707–16793 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_HEDEN_CODES, appIsGetal, appKort, appPct } = S;
// ── Naast elkaar (wv4155, besluitenpagina nr 146 = 2C46, David Ja 25-11-2026 22:14) ──
// Tolgaarde naast Groenhouten per 1000 ingeschreven patiënten, per jaar (de laatste drie jaren met een VIP-export, gezocht in vier), uit de aantallen van de
// VIP-export (fin `declaratie`, verzekeraar 'totaal', alleen de laatste export per entiteit en jaar). Noemer = gemiddeld aantal ingeschreven
// patiënten per kwartaal uit dezelfde export (fin `patienten`, declaratie_kwartaalgemiddelde; intake.py telt 11115–11118 / kwartalen).
// VIP geeft per jaar één stand: een jaar dat niet op 31-12 eindigt is lopend ("t/m <datum>") en krijgt geen verschil met het jaar ervoor
// (zou als daling gelezen worden). Een PMA-export komt hier later naast, nooit opgeteld. Alleen tellingen per praktijk; geen patiënten.
const APP_NAAST_GROEPEN = [
  { titel: 'Consulten huisarts (regulier)', rijen: [{ label: 'korter dan 5 min', codes: ['12010'] }, { label: '5 tot 20 min', codes: ['12011'] },
    { label: '20 min en langer', codes: ['12001'] }, { label: 'samen', codes: ['12010', '12011', '12001'], som: true }] },
  { titel: 'Visites huisarts (regulier)', rijen: [{ label: 'korter dan 20 min', codes: ['12002'] }, { label: '20 min en langer', codes: ['12003'] },
    { label: 'samen', codes: ['12002', '12003'], som: true }] },
  { titel: 'POH-GGZ', rijen: [{ label: 'consult korter dan 5 min', codes: ['12117'] }, { label: 'consult 5 tot 20 min', codes: ['12118'] },
    { label: 'consult 20 min en langer', codes: ['12111'] }, { label: 'visite', codes: ['12113'] }, { label: 'groepsconsult', codes: ['12116'] },
    { label: 'samen', codes: ['12117', '12118', '12111', '12113', '12116'], som: true }] },
  { titel: 'M&I per soort', mi: true },   // elke code met categorie mi die in een van de jaren voorkomt, op code
];
const APP_NAAST_LEEFTIJD = [{ g: '<65', label: 'jonger dan 65' }, { g: '65-75', label: '65 tot 75' }, { g: '75-85', label: '75 tot 85' }, { g: '85+', label: '85 en ouder' }];
const APP_NAAST_KLEIN = 30;
const appNaastPer1000 = function (n, pat) { return pat > 0 && appIsGetal(n) ? Math.round(n / pat * 10000) / 10 : null; };
function appNaastLabel(oms, code) {
  const t = String(oms || '').replace(/\s+/g, ' ').trim();
  const k = t.indexOf(' (') > 3 ? t.slice(0, t.indexOf(' (')) : t;
  return appKort(k || code, 60);
}
// codeRijen: { entiteit, jaar, tot, code, oms, cat, aantal }; patRijen: { entiteit, peildatum, leeftijdsgroep, aantal } (alle exports)
function appNaast(codeRijen, patRijen, jaarNu) {
  const codes = APP_HEDEN_CODES, n = {}, tot = {}, info = {};
  (codeRijen || []).forEach(function (x) {
    const jr = Number(x.jaar);
    if (codes.indexOf(x.entiteit) < 0 || !appIsGetal(jr) || jr < jaarNu - 3 || jr > jaarNu || !/^\d{5}$/.test(String(x.code))) return;
    const k = x.entiteit + ':' + jr;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(x.tot))) tot[k] = String(x.tot);
    n[k + ':' + x.code] = (n[k + ':' + x.code] || 0) + (appIsGetal(x.aantal) ? x.aantal : 0);
    if (!info[x.code]) info[x.code] = { oms: x.oms, cat: String(x.cat || '') };
  });
  const pat = {}, lft = {};
  (patRijen || []).forEach(function (p) {
    const jr = Number(String(p.peildatum || '').slice(0, 4)), k = p.entiteit + ':' + jr;
    if (codes.indexOf(p.entiteit) < 0 || !appIsGetal(p.aantal) || String(p.peildatum).slice(4) !== '-01-01') return;
    if (p.leeftijdsgroep == null) pat[k] = p.aantal; else (lft[k] = lft[k] || {})[String(p.leeftijdsgroep)] = p.aantal;
  });
  // de laatste drie jaren MET een export (Codex ZOU 1: rond de jaarwisseling, vóór de eerste export van het nieuwe jaar, blijft het oudste jaar staan)
  let jaren = [];
  for (let jr = jaarNu - 3; jr <= jaarNu; jr++) if (codes.some(function (c) { return tot[c + ':' + jr]; })) jaren.push(jr);
  jaren = jaren.slice(-3);
  if (!jaren.length) return null;
  const kolommen = [];
  jaren.forEach(function (jr) { codes.forEach(function (c) {
    const k = c + ':' + jr, t = tot[k] || null;
    kolommen.push({ code: c, jaar: jr, tot: t, heel: !!t && t.slice(5) === '12-31', patienten: t && appIsGetal(pat[k]) ? Math.round(pat[k]) : null });
  }); });
  // waarde per kolom; verschil (procent per 1000) alleen als dit jaar en het jaar ervoor allebei heel zijn
  const cellen = function (som) {
    return kolommen.map(function (kol) {
      const k = kol.code + ':' + kol.jaar;
      if (!kol.tot) return null;
      const a = som(k), p = pat[k];
      const uit = { aantal: a, per1000: appNaastPer1000(a, p) };
      const vk = kol.code + ':' + (kol.jaar - 1), vt = tot[vk];
      // kleine aantallen (< 30 in een van beide jaren) geven toevalsprocenten: dan geen verschil (zelfde grens als KLEIN_AANTAL in PMA)
      if (kol.heel && vt && vt.slice(5) === '12-31' && a >= APP_NAAST_KLEIN && som(vk) >= APP_NAAST_KLEIN) { const v = appNaastPer1000(som(vk), pat[vk]); if (v && uit.per1000 != null) uit.verschil = appPct(uit.per1000, v); }
      return uit;
    });
  };
  const somCodes = function (lijst) { return function (k) { return lijst.reduce(function (s, c) { return s + (n[k + ':' + c] || 0); }, 0); }; };
  const komtVoor = function (lijst) { return lijst.some(function (c) { return kolommen.some(function (kol) { return n[kol.code + ':' + kol.jaar + ':' + c]; }); }); };
  const groepen = APP_NAAST_GROEPEN.map(function (g) {
    let rijen = g.rijen;
    if (g.mi) {
      const mi = Object.keys(info).filter(function (c) { return info[c].cat === 'mi'; }).sort();
      rijen = mi.map(function (c) { return { label: appNaastLabel(info[c].oms, c), codes: [c] }; });
      if (rijen.length > 1) rijen = rijen.concat([{ label: 'samen', codes: mi, som: true }]);
    }
    const uit = rijen.filter(function (r) { return komtVoor(r.codes); }).map(function (r) {
      return { label: r.label, codes: r.som ? [] : r.codes, som: !!r.som, cellen: cellen(somCodes(r.codes)) };
    });
    return uit.length ? { titel: g.titel, rijen: uit } : null;
  }).filter(Boolean);
  // leeftijdsopbouw: aandeel per 1000 ingeschreven patiënten (zelfde export)
  const lrijen = APP_NAAST_LEEFTIJD.filter(function (l) { return kolommen.some(function (kol) { return lft[kol.code + ':' + kol.jaar] && appIsGetal(lft[kol.code + ':' + kol.jaar][l.g]); }); })
    .map(function (l) { return { label: l.label, codes: [], som: false, cellen: cellen(function (k) { return lft[k] ? lft[k][l.g] : null; }) }; });
  if (lrijen.length) groepen.push({ titel: 'Leeftijdsopbouw', rijen: lrijen, aandeel: true });
  return { jaren: jaren, kolommen: kolommen, groepen: groepen, label: 'VIP (toegezegd)', soort: 'berekend',
    bron: 'fin-datahub: aantallen uit de VIP-export Overzicht gedeclareerde prestaties (laatste export per jaar), gedeeld door het gemiddeld aantal ingeschreven patiënten per kwartaal uit dezelfde export, × 1000',
    uitleg: 'Per 1000 ingeschreven patiënten (gemiddeld per kwartaal) uit de VIP-export. Een jaar dat niet tot 31 december loopt is nog niet af: dat cijfer is lager omdat het jaar korter is, niet omdat er minder gebeurt, en krijgt geen verschil met het jaar ervoor. Alleen reguliere consulten en visites (geen passanten). Een PMA-export komt hier later naast, nooit opgeteld.' };
}
// ── einde Naast elkaar ──
  return { appNaast, appNaastLabel };
};
