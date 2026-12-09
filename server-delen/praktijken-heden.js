'use strict';
// server-delen/praktijken-heden.js — uit server.js geknipt (regels 16543–16705 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PRAKTIJKEN, appBronTekst, appDagMaand, appIsGetal, appKort, appRondEuro, logError } = S;
// ── heden en toekomst (wv3098; PMA-plan § 7) ──
// David 14-11-2026 18:53: "Verleden, heden én toekomst in de app." Alleen wat er al is; elk getal draagt `soort`: werkelijk, berekend of model.
// Heden: per praktijk het lopende jaar uit PMA (Promedico-exports via pma.jaarBedragen: alleen bedragen, alleen de gedekte dagen) naast de
// laatste VIP-export van dat jaar (fin `declaratie`, toegezegd) en de omzet van het vorige jaar (jaarrekening). Gemeten 15-11-2026 (TG, t/m
// 12-8): inschrijfgeld + modules PMA en VIP gelijk op (+0,2 %), verrichtingen PMA 4 % hoger (VIP telt alleen wat al gedeclareerd en toegezegd
// is). Daarom naast elkaar, met het verschil over dezelfde dagen, en nooit opgeteld.
// Toekomst: alleen de praktijk met een model in de datahub (GH: gh_maatschap, laatste model_run); Tolgaarde heeft er geen. POT: de
// subsidieprognose per jaar (D1 `pot`, tabel subsidie, soort prognose) als totaal; bewust NIET het inschrijftarief 2026/2027 (bekende afwijking).
const APP_HEDEN_CODES = ['TG', 'GH'];
const APP_VIP_INSCHRIJF = ['ion', 'module'];   // VIP-categorieën die in PMA in de tabel inschrijf staan (inschrijving + modules)
const APP_PROGNOSE = { GH: 'gh_maatschap' };   // praktijk → model in fin (`model_run.model`); TG heeft geen model
const APP_PROGNOSE_LIJNEN = [{ r: 'omzet_totaal', titel: 'Omzet', eenheid: '€' }, { r: 'resultaat', titel: 'Resultaat (vóór verdeling over de maten)', eenheid: '€' },
  { r: 'patienten_gem', titel: 'Patiënten (gemiddeld per kwartaal)', eenheid: '' }];
const APP_SCENARIO_VOLGORDE = ['basis', 'laag', 'hoog'];
const APP_HEDEN_UITLEG = 'PMA is wat in Promedico is vastgelegd (tarief × verrichting, op de dag van de verrichting). VIP is wat de verzekeraars op de exportdag hadden toegezegd; verrichtingen van de laatste weken daarvoor zijn vaak nog niet gedeclareerd. Daarom staan ze naast elkaar en worden ze nooit opgeteld. De omzet van vorig jaar komt uit de jaarrekening en bevat meer dan declaraties.';
const appEuro = function (cent) { return Math.round(Number(cent) / 100); };
const appPct = function (a, b) { return b ? Math.round((a / b - 1) * 1000) / 10 : null; };
function appJaarNu() { return Number(new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 4)); }
// VIP per entiteit en jaar (laatste export): totaal, inschrijfgeld + modules, de rest (verrichtingen)
function appVipPer(rijen) {
  const per = {};
  (rijen || []).forEach(function (x) {
    if (!appIsGetal(x.toegezegd) || !appIsGetal(Number(x.jaar))) return;
    const k = x.entiteit + ':' + Number(x.jaar);
    const v = per[k] || (per[k] = { tot: String(x.tot || ''), toegezegd: 0, inschrijf: 0, verricht: 0 });
    v.toegezegd += x.toegezegd;
    if (APP_VIP_INSCHRIJF.indexOf(String(x.cat)) >= 0) v.inschrijf += x.toegezegd; else v.verricht += x.toegezegd;
  });
  return per;
}
// wv4217 (besluitenpagina nr 929 = L29, David Ja 25-11-2026): zelfde dagen per groep verrichtingen — PMA (aantal regels en bedrag t/m de dag van
// de VIP-export) naast VIP (aantal en toegezegd in die export), met het verschil. Groep = de indeling van PMA (Codes indelen), ook voor de
// VIP-codes (zelfde code = zelfde groep); een code die PMA niet kent krijgt de groep uit de VIP-categorie. Bedragen in centen opgeteld, pas
// in de weergave gerond: het totaal is dus precies de som van de oude zin. Alleen code, naam en tellingen per praktijk.
const APP_VIP_CAT_GROEP = { ion: 'inschrijving', module: 'module', consult: 'consult', mi: 'mi', materiaal: 'materiaal' };
function appHedenGroepen(knipCodes, vipCodes, indeling) {
  if (!Array.isArray(knipCodes) || !indeling || !indeling.codes || !Array.isArray(indeling.groepen)) return null;
  const per = {};
  const rij = function (code, naam, groep) {
    return per[code] || (per[code] = { code: code, naam: naam, groep: groep, pma_n: 0, pma_c: 0, vip_n: 0, vip_c: 0, in_pma: false, in_vip: false });
  };
  knipCodes.forEach(function (x) {
    if (!x || !appIsGetal(x.n) || !appIsGetal(x.cent)) return;
    const r = rij(String(x.code), String(x.naam || x.code || 'zonder code'), String(x.groep || 'nog-in-te-delen'));
    r.pma_n += x.n; r.pma_c += x.cent; r.in_pma = true;
  });
  (vipCodes || []).forEach(function (x) {
    if (!appIsGetal(x.toegezegd)) return;
    const n = appIsGetal(Number(x.aantal)) ? Number(x.aantal) : 0;
    if (!n && !x.toegezegd) return;   // regel zonder aantal en zonder bedrag: niets te tonen
    const code = String(x.code == null ? '' : x.code), i = indeling.codes[code];
    const r = rij(code, i ? i.naam : appKort(String(x.oms || code || 'zonder code'), 60), i ? i.groep : (APP_VIP_CAT_GROEP[String(x.cat)] || 'overig'));
    r.vip_n += n; r.vip_c += Math.round(x.toegezegd * 100); r.in_vip = true;
  });
  const alleen = function (r) { return r.in_pma && r.in_vip ? null : r.in_pma ? 'pma' : 'vip'; };
  const uitRij = function (r) {
    return { pma_n: r.in_pma ? r.pma_n : null, pma: r.in_pma ? appEuro(r.pma_c) : null, vip_n: r.in_vip ? r.vip_n : null, vip: r.in_vip ? appEuro(r.vip_c) : null,
      verschil_n: r.in_pma && r.in_vip ? r.pma_n - r.vip_n : null, verschil: r.in_pma && r.in_vip ? appEuro(r.pma_c - r.vip_c) : null, alleen: alleen(r) };
  };
  const volgorde = indeling.groepen.map(function (g) { return g.id; });
  const namen = {}; indeling.groepen.forEach(function (g) { namen[g.id] = g.naam; });
  const groepen = {};
  Object.keys(per).forEach(function (c) {
    const r = per[c], g = groepen[r.groep] || (groepen[r.groep] = { groep: r.groep, pma_n: 0, pma_c: 0, vip_n: 0, vip_c: 0, in_pma: false, in_vip: false, codes: [] });
    g.pma_n += r.pma_n; g.pma_c += r.pma_c; g.vip_n += r.vip_n; g.vip_c += r.vip_c; g.in_pma = g.in_pma || r.in_pma; g.in_vip = g.in_vip || r.in_vip;
    g.codes.push(Object.assign({ code: r.code, naam: r.naam }, uitRij(r)));
  });
  const plek = function (g) { const i = volgorde.indexOf(g); return i < 0 ? volgorde.length : i; };
  const lijst = Object.keys(groepen).sort(function (a, b) { return plek(a) - plek(b) || (a < b ? -1 : 1); }).map(function (k) {
    const g = groepen[k];
    g.codes.sort(function (a, b) { return a.code < b.code ? -1 : a.code > b.code ? 1 : 0; });
    return Object.assign({ groep: k, naam: namen[k] || k }, uitRij(g), { codes: g.codes });
  });
  const t = lijst.reduce(function (s, k) { const g = groepen[k.groep]; s.pc += g.pma_c; s.vc += g.vip_c; return s; }, { pc: 0, vc: 0 });
  return { groepen: lijst, totaal: { pma: appEuro(t.pc), vip: appEuro(t.vc), verschil: appEuro(t.pc - t.vc) } };
}
function appHeden(jaar, vipRijen, pmaRijen, reeksPer, bronnen, indeling) {
  const vip = appVipPer(vipRijen), pma = {};
  (pmaRijen || []).forEach(function (r) { if (r && r.code) pma[r.code] = r; });
  const praktijken = APP_HEDEN_CODES.map(function (code) {
    const def = APP_PRAKTIJKEN.find(function (d) { return d.code === code; });
    const v = vip[code + ':' + jaar] || null, p = pmaRijen ? pma[code] || null : null;
    const uit = { code: code, naam: def.naam, pma: null, vip: null, vergelijk: null, vorig: null };
    if (!pmaRijen) uit.pma = { stand: 'uit' };
    else if (!p || p.stand === 'geen-export') uit.pma = { stand: 'geen-export' };
    else if (p.stand === 'begint-later') uit.pma = { stand: 'begint-later', van: p.van };
    else uit.pma = { stand: p.stand, van: p.van, tot: p.tot, inschrijf: appEuro(p.inschrijf_cent), verricht: appEuro(p.verricht_cent),
      kwartalen: (p.kwartalen || []).length, maanden: (p.maanden || []).map(function (m) { return { maand: m.maand, inschrijf: appEuro(m.inschrijf_cent), verricht: appEuro(m.verricht_cent) }; }),
      soort: 'werkelijk', bron: 'OVIS PMA: Promedico-exports, ' + appDagMaand(p.van) + ' t/m ' + appDagMaand(p.tot) + '-' + jaar + ' (alle dagen gedekt)' };
    if (v) uit.vip = { tot: v.tot, toegezegd: appRondEuro(v.toegezegd), inschrijf: appRondEuro(v.inschrijf), verricht: appRondEuro(v.verricht), soort: 'werkelijk',
      bron: 'fin-datahub: VIP-export Overzicht gedeclareerde prestaties ' + jaar + ' t/m ' + appDagMaand(v.tot) + ', toegezegd door verzekeraars' };
    if (v && p && p.knip && p.knip.tot === v.tot) {
      const pi = appEuro(p.knip.inschrijf_cent), pv = appEuro(p.knip.verricht_cent);
      uit.vergelijk = { tot: v.tot, soort: 'berekend', pma_inschrijf: pi, vip_inschrijf: appRondEuro(v.inschrijf), pct_inschrijf: appPct(pi, v.inschrijf),
        pma_verricht: pv, vip_verricht: appRondEuro(v.verricht), pct_verricht: appPct(pv, v.verricht),
        bron: 'berekend: PMA 1-1 t/m ' + appDagMaand(v.tot) + ' naast de VIP-export t/m dezelfde dag (inschrijfgeld + modules = VIP-categorieën inschrijving en module)' };
      // wv4217: per groep verrichtingen (mislukt = alleen de zin)
      try {
        const pg = appHedenGroepen(p.knip.codes, (vipRijen || []).filter(function (x) { return x.entiteit === code && Number(x.jaar) === jaar && String(x.tot) === v.tot; }), indeling);
        if (pg && pg.groepen.length) { uit.vergelijk.groepen = pg.groepen; uit.vergelijk.totaal = pg.totaal; }
      } catch (e) { logError('app-praktijken', new Error('heden per groep faalde')); }
    }
    const o = reeksPer[code] && reeksPer[code].omzet_totaal && reeksPer[code].omzet_totaal[jaar - 1];
    if (o) uit.vorig = { jaar: jaar - 1, omzet: appRondEuro(o.w), soort: 'werkelijk', bron: appBronTekst(o.bron, bronnen) };
    return uit;
  });
  return { jaar: jaar, praktijken: praktijken, uitleg: APP_HEDEN_UITLEG };
}
// Prognose per praktijk: werkelijk (jaarrekening; patiënten = hele jaren uit de VIP-export) → de drie scenario's van de laatste modelrun.
function appToekomst(runs, modelRijen, reeksPer, patPer) {
  return APP_HEDEN_CODES.map(function (code) {
    const def = APP_PRAKTIJKEN.find(function (d) { return d.code === code; });
    const model = APP_PROGNOSE[code];
    if (!model) return { code: code, naam: def.naam, geen: 'geen prognose (geen model)' };
    const run = (runs || []).filter(function (r) { return r && r.model === model && /^model-[0-9.]+-\*$/.test(String(r.reeks_versie || '')); })
      .sort(function (a, b) { return String(b.gedraaid_op).localeCompare(String(a.gedraaid_op)) || (Number(b.id) || 0) - (Number(a.id) || 0); })[0];
    if (!run) return { code: code, naam: def.naam, geen: 'geen prognose (geen modelrun in de datahub)' };
    const voor = String(run.reeks_versie).slice(0, -1);   // 'model-1.4-'
    const scen = {};
    (modelRijen || []).forEach(function (x) {
      if (x.entiteit !== code || String(x.versie).indexOf(voor) !== 0 || !appIsGetal(x.bedrag) || !appIsGetal(x.jaar)) return;
      const s = String(x.versie).slice(voor.length);
      ((scen[s] = scen[s] || {})[x.rubriek] = scen[s][x.rubriek] || {})[x.jaar] = x.bedrag;
    });
    const scenarios = APP_SCENARIO_VOLGORDE.filter(function (s) { return scen[s]; });
    const naam = 'model ' + voor.slice(6, -1);
    if (!scenarios.length) return { code: code, naam: def.naam, geen: 'geen prognose (' + naam + ' heeft geen uitkomsten in de datahub)' };
    const werkelijk = { omzet_totaal: {}, resultaat: {}, patienten_gem: {} };
    ['omzet_totaal', 'resultaat'].forEach(function (k) { const r = reeksPer[code] && reeksPer[code][k]; Object.keys(r || {}).forEach(function (j) { werkelijk[k][j] = r[j].w; }); });
    ((patPer || {})[code] || []).forEach(function (p) { if (!p.lopend) werkelijk.patienten_gem[p.jaar] = p.aantal; });
    const datum = /^\d{4}-\d{2}-\d{2}/.test(String(run.gedraaid_op)) ? String(run.gedraaid_op).slice(0, 10) : null;
    const grafieken = APP_PROGNOSE_LIJNEN.map(function (l) {
      const jaren = [];
      Object.keys(werkelijk[l.r]).forEach(function (j) { jaren.push(Number(j)); });
      scenarios.forEach(function (s) { Object.keys(scen[s][l.r] || {}).forEach(function (j) { jaren.push(Number(j)); }); });
      if (!jaren.length) return null;
      const lo = Math.min.apply(null, jaren), hi = Math.max.apply(null, jaren);
      if (hi - lo < 1 || hi - lo > 59) return null;
      const x = []; for (let j = lo; j <= hi; j++) x.push(String(j));
      const rond = function (v) { return v == null ? null : (l.eenheid === '€' ? appRondEuro(v) : Math.round(v)); };
      const reeksen = [{ naam: 'Werkelijk', waarden: x.map(function (j) { return rond(werkelijk[l.r][j]); }) }]
        .concat(scenarios.map(function (s) { return { naam: 'Model ' + s, stippel: true, waarden: x.map(function (j) { return rond((scen[s][l.r] || {})[j]); }) }; }))
        .filter(function (r) { return r.waarden.some(function (w) { return w !== null; }); });
      if (!reeksen.some(function (r) { return r.stippel; })) return null;
      return { soort: 'lijn', titel: l.titel + ': werkelijk → prognose (' + naam + ')', eenheid: l.eenheid, x: x, reeksen: reeksen,
        bron: appKort('werkelijk: ' + (l.r === 'patienten_gem' ? 'VIP-export (hele jaren)' : 'jaarrekeningen') + '; model: fin-datahub ' + voor + '{' + scenarios.join(',') + '}' + (datum ? ', doorgerekend ' + appDagMaand(datum) + '-' + datum.slice(0, 4) : ''), 200) };
    }).filter(Boolean);
    return { code: code, naam: def.naam, model: { naam: naam, gedraaid_op: datum, werkelijk_tm: appIsGetal(Number(run.werkelijk_tm)) ? Number(run.werkelijk_tm) : null, scenarios: scenarios },
      grafieken: grafieken, soort: 'model' };
  });
}
// POT: subsidieprognose (soort prognose) als totaal per jaar
function appPotPrognose(rijen) {
  const r = (rijen || []).filter(function (x) { return appIsGetal(Number(x.jaar)) && appIsGetal(x.totaal); }).sort(function (a, b) { return a.jaar - b.jaar; });
  if (!r.length) return null;
  const kortBron = function (b) { return appKort(String(b || '').split(/, tabel /)[0], 120); };
  return { titel: 'Gemeentesubsidie POH Jeugd-GGZ: prognose uit de stukken', soort: 'prognose',
    grafiek: { soort: 'staaf', titel: 'Gemeentesubsidie POH Jeugd-GGZ, prognose (totaal van de praktijken)', eenheid: '€',
      items: r.map(function (x) { return { label: String(x.jaar), waarde: appRondEuro(x.totaal) }; }), bron: 'OVIS POT: subsidie, soort prognose (' + r.length + ' jaren)' },
    bronnen: r.map(function (x) { return { jaar: Number(x.jaar), praktijken: Number(x.n) || null, bron: kortBron(x.bron) + (x.bron2 && x.bron2 !== x.bron ? ' (en meer stukken)' : '') }; }),
    noot: 'Prognose zoals in het subsidievoorstel of de begroting van dat jaar, opgeteld over de praktijken; geen vastgestelde subsidie.' };
}
// ── einde heden en toekomst ──
  return { APP_HEDEN_CODES, APP_PROGNOSE, APP_PROGNOSE_LIJNEN, appHeden, appJaarNu, appPct, appPotPrognose, appToekomst };
};
