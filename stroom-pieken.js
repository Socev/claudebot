'use strict';
// wv5475 (David 1-1-2027 15:26: "Doordat je nu meer apparaten kent, kun je ook beter proberen te achterhalen wat stroompieken zijn waar je
// GEEN meting op hebt"). Rekenwerk zonder netwerk; alleen profielBewaar schrijft (homey/stroom-profielen.json): uit het minutenverloop van de hoofdmeter (meting/<dag>.json, per minuut de
// hoogste 5-s-waarde per fase) alle keren aan/uit van apparaten halen, en per keer zeggen of hij gemeten, herkend of onbekend is.
//   1. randen: sprong tussen twee minuten per fase (≥ RAND W op één fase; kleinere sprongen op de andere fasen in dezelfde minuut tellen mee);
//   2. paren: elke sprong omlaag zoekt de laatste open sprong omhoog met dezelfde fasen en hoogte → één keer {van, minuten, w per fase};
//   3. gemeten: een meetstekker had in dezelfde vijf minuten hetzelfde verbruik. Uit die keren volgt het profiel van de stekker (fase, W, duur),
//      waarmee ook de dagen zonder stekkermeting te herkennen zijn;
//   4. herkend: past op een vast patroon uit homey/stroom-patronen.json (warmtepomp, Quooker …; nieuw patroon = één regel, geen uitrol);
//   5. onbekend: de rest, gegroepeerd op fase, hoogte en duur.
// Grens: één waarde per minuut. Duurt iets korter dan een minuut, dan is het verbruik een bovengrens (kwh_hooguit). Twee apparaten die in
// dezelfde minuut schakelen lijken er één; overdag verstoren de zonnepanelen vooral fase 1.
const fs = require('fs');
const RAND = 300, MEE = 150, MAX_OPEN_MIN = 24 * 60;

// NL-kloktijd van een minuut → ms. Het dubbele uur bij de wintertijdwissel komt op het eerste uur uit (daar is het minutenbestand ook niet eenduidig).
function msVan(x) {
  const u = Date.parse(x.dag + 'T00:00:00Z') + x.min * 60000;
  for (const h of [2, 1]) {
    const t = u - h * 3600000, s = new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour12: false });
    if (s.slice(0, 10) === x.dag && Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) === x.min) return t;
  }
  return u - 3600000;
}
function getal(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
function mediaan(a) { if (!a.length) return null; const b = a.slice().sort(function (x, y) { return x - y; }), h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; }
function kwantiel(a, q) { if (!a.length) return null; const b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.floor(b.length * q))]; }

// dagen: [{dag:'JJJJ-MM-DD', m:{'UU:MM':[a1,a2,a3,w1,w2,w3,w,ev]}}] op volgorde → één rij minuten met per minuut [w1,w2,w3] of null
function reeks(dagen) {
  const r = [];
  dagen.forEach(function (d) {
    for (let i = 0; i < 1440; i++) {
      const k = String(Math.floor(i / 60)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0'), v = d.m && d.m[k];
      const w = Array.isArray(v) ? [getal(v[3]), getal(v[4]), getal(v[5])] : null;
      r.push({ dag: d.dag, min: i, w: w && w.every(function (x) { return x != null; }) ? w : null, ev: Array.isArray(v) ? getal(v[7]) || 0 : 0 });
    }
  });
  return r;
}
function randen(r) {
  const uit = [];
  for (let i = 1; i < r.length; i++) {
    if (!r[i].w || !r[i - 1].w) continue;
    const d = [0, 1, 2].map(function (p) { return r[i].w[p] - r[i - 1].w[p]; });
    const top = d.reduce(function (a, b) { return Math.abs(b) > Math.abs(a) ? b : a; }, 0);
    if (Math.abs(top) < RAND) continue;
    // de minuut erna loopt soms nog door (uitloop van de pomp, aanloop van een motor): zelfde richting telt mee
    if (i + 1 < r.length && r[i + 1].w) for (let p = 0; p < 3; p++) { const e = r[i + 1].w[p] - r[i].w[p]; if (Math.abs(d[p]) >= MEE && Math.sign(e) === Math.sign(d[p]) && Math.abs(e) >= 30 && Math.abs(e) < RAND) d[p] += e; }
    // op- en neergaande fasen in dezelfde minuut zijn twee apparaten
    [1, -1].forEach(function (s) {
      const v = d.map(function (x) { return Math.sign(x) === s && Math.abs(x) >= MEE ? x : 0; });
      if (Math.max.apply(null, v.map(Math.abs)) >= RAND) uit.push({ i: i, s: s, v: v.map(Math.abs) });
    });
  }
  return uit;
}
function past(a, b) {   // zelfde fasen en hoogte
  return [0, 1, 2].every(function (p) { const g = Math.max(a[p], b[p]); return Math.abs(a[p] - b[p]) <= Math.max(150, g * 0.2); });
}
function afstand(a, b) { return [0, 1, 2].reduce(function (s, p) { return s + Math.abs(a[p] - b[p]); }, 0); }
function keren(r) {
  let open = [];
  const uit = [];
  // staat de sprong omhoog er nog? Het niveau moet sindsdien op de sterkste fase (daar stoort de rest het minst) minstens halverwege de sprong zijn gebleven; anders is het paar toeval
  function staat(o, tot) {
    for (let k = Math.max(o.tot || o.i, o.i); k < tot; k++) {
      if (!r[k].w) { if (++o.gat > 5) return false; continue; }
      if (r[k].w[o.top] < o.voor[o.top] + o.v[o.top] * 0.5) return false;
    }
    o.tot = tot;
    return true;
  }
  randen(r).forEach(function (e) {
    open = open.filter(function (o) { return e.i - o.i <= MAX_OPEN_MIN && staat(o, e.i); });
    if (e.s > 0) { e.voor = r[e.i - 1].w; e.gat = 0; e.top = e.v.indexOf(Math.max.apply(null, e.v)); open.push(e); return; }
    if (paar(e)) return;
    // Twee apparaten schakelden in dezelfde minuut: probeer de grote delen (≥ 1.000 W) per fase apart, aan beide kanten.
    for (let p = 0; p < 3; p++) if (e.v[p] >= 1000) paar({ i: e.i, v: [0, 1, 2].map(function (q) { return q === p ? e.v[q] : 0; }) }, p);
  });
  function paar(e, fase) {
    let best = -1, bs = Infinity;
    for (let k = open.length - 1; k >= 0; k--) {
      let o = open[k].v;
      if (fase != null) o = o.map(function (x, q) { return q === fase ? x : 0; });
      else if (!past(o, e.v)) { const een = e.v.filter(function (x) { return x; }).length === 1 ? e.v.findIndex(function (x) { return x; }) : -1; if (een >= 0 && e.v[een] >= 1000 && o[een] >= 1000) o = o.map(function (x, q) { return q === een ? x : 0; }); }
      if (!past(o, e.v)) continue;
      const s = afstand(o, e.v) + (open.length - 1 - k) * 60;   // de laatst aangegane gaat voor bij gelijke hoogte
      if (s < bs) { bs = s; best = k; }
    }
    if (best < 0) return false;
    const o = open[best], ov = o.v.map(function (x, q) { return e.v[q] ? x : 0; }), over = o.v.map(function (x, q) { return e.v[q] ? 0 : x; });
    if (Math.max.apply(null, over) >= RAND) { o.v = over; o.top = over.indexOf(Math.max.apply(null, over)); o.tot = e.i; } else open.splice(best, 1);   // het andere apparaat loopt nog
    // alleen de laadpaal zelf valt weg (zijn vermogen sprong op hetzelfde moment mee); een boiler die tijdens het laden loopt blijft meetellen
    const evOp = function (i) { return [i, i + 1].some(function (q) { return q > 0 && q < r.length && Math.abs(r[q].ev - r[q - 1].ev) >= 1000; }); };
    const laadt = evOp(o.i) || evOp(e.i);
    const w = [0, 1, 2].map(function (p) { return Math.round((ov[p] + e.v[p]) / 2); });
    uit.push({ i: o.i, dag: r[o.i].dag, min: r[o.i].min, duur: e.i - o.i, w: w, som: w[0] + w[1] + w[2], laadt: laadt });
    return true;
  }
  return uit.sort(function (a, b) { return a.i - b.i; });
}
function kwh(k) { return k.som * k.duur / 60000; }
function inPatroon(k, p) {
  const m = p.fase_w;
  if (!Array.isArray(m) || m.length !== 3) return false;
  const marge = getal(p.marge) || 0.15;
  if (k.duur < (getal(p.min_minuten) || 1) || k.duur > (getal(p.max_minuten) || MAX_OPEN_MIN)) return false;
  return m.every(function (x, i) { return x ? Math.abs(k.w[i] - x) <= Math.max(60, x * marge) : k.w[i] < 250; });
}
// Lang lopend driefasig apparaat (warmtepomp): begin of einde heeft het patroon op alle drie de fasen, daartussen blijft de sterkste fase hoog.
// Zo telt een run ook mee als begin en einde niet als paar te herkennen zijn (er schakelde iets tegelijk). → per minuut aan (true) of niet.
function volg(r, p) {
  const aan = new Uint8Array(r.length), top = p.fase_w.indexOf(Math.max.apply(null, p.fase_w)), h = p.fase_w[top] * 0.6, marge = (getal(p.marge) || 0.15);
  randen(r).forEach(function (e) {
    if (!p.fase_w.every(function (x, i) { return !x || (e.v[i] > 0 && Math.abs(e.v[i] - x) <= Math.max(100, x * marge)); })) return;
    const stap = e.s, laag = e.s > 0 ? r[e.i - 1].w[top] : (r[e.i + 2] && r[e.i + 2].w ? r[e.i + 2].w[top] : r[e.i].w[top]);
    let onder = 0;
    for (let k = e.s > 0 ? e.i : e.i - 1, n = 0; k >= 0 && k < r.length && n < MAX_OPEN_MIN; k += stap, n++) {
      if (!r[k].w || r[k].w[top] < laag + h) { if (++onder >= 3) break; continue; }
      for (let q = k - stap * onder; q !== k; q += stap) aan[q] = 1;   // een gat van 1-2 minuten hoort bij de run
      onder = 0; aan[k] = 1;
    }
  });
  return aan;
}
function patroonNaam(k, lijst) { const p = lijst.find(function (x) { return !x.volg && inPatroon(k, x); }); return p || null; }

// o: {dagen, patronen, profielen, stekkers:[{naam, blokken:[[ms, W]]}], msVan(rij) → ms van die minuut, blokMs}
function overzicht(o) {
  const r = reeks(o.dagen);
  // venster [ms, ms] van de eerste tot de laatste meterstand: daarbuiten telt niets mee, anders klopt de rest niet tegen de meter
  if (o.venster) [0, r.length - 1].forEach(function (b) { const st = b ? -1 : 1; for (let i = b; i >= 0 && i < r.length; i += st) { const t = o.msVan(r[i]); if (t >= o.venster[0] && t < o.venster[1]) break; r[i].w = null; r[i].ev = 0; } });
  const n = r.filter(function (x) { return x.w; }).length, blokMs = o.blokMs || 300000;
  const patronen = (o.patronen || []).filter(function (p) { return p && p.naam && Array.isArray(p.fase_w) && p.fase_w.length === 3 && p.fase_w.every(function (x) { return getal(x) != null && x >= 0; }) && Math.max.apply(null, p.fase_w) > 0; });
  const alle = keren(r).filter(function (k) { return !k.laadt; });
  const vast = {};
  patronen.filter(function (p) { return p.volg; }).forEach(function (p) { const a = volg(r, p); let m = 0, runs = 0; for (let i = 0; i < a.length; i++) { m += a[i]; if (a[i] && !a[i - 1]) runs++; } vast[p.naam] = { p: p, aan: a, min: m, runs: runs }; });
  const volgNamen = Object.keys(vast);

  // 1. gemeten: had een stekker in dezelfde vijf minuten hetzelfde verbruik?
  const stekkers = (o.stekkers || []).map(function (s) { const m = new Map(); (s.blokken || []).forEach(function (b) { if (getal(b[1]) != null) m.set(b[0] - (b[0] % blokMs), b[1]); }); return { naam: s.naam, m: m, raak: [], op: new Map() }; });
  const vroegst = Math.min.apply(null, stekkers.map(function (s) { return Math.min.apply(null, Array.from(s.m.keys()).concat(Infinity)); }).concat(Infinity));
  const eerste = Number.isFinite(vroegst) ? r.findIndex(function (x, i) { return i % 1440 === 0 && o.msVan(x) + 86400000 > vroegst; }) : Infinity;
  alle.forEach(function (k) {
    if (!stekkers.length || eerste < 0) return;
    if (k.i < eerste) return;   // vóór de eerste stekkerblokken: niets te vergelijken
    const t0 = o.msVan(r[k.i]), t1 = t0 + k.duur * 60000, b0 = t0 - (t0 % blokMs), eis = kwh(k) * 1000;
    let beste = null;
    stekkers.forEach(function (s) {
      const voor = s.m.get(b0 - blokMs);
      let wh = 0, heel = voor != null;
      // een blok is maar één keer te vergeven: wat een eerdere keer al opeiste telt hier niet meer
      for (let b = b0; b < t1; b += blokMs) { const w = s.m.get(b); if (w == null) { heel = false; break; } wh += Math.max(0, (w - voor) * blokMs / 3600000 - (s.op.get(b) || 0)); }
      if (!heel) return;
      if (wh < 0.1 * eis) (k.niet = k.niet || []).push(s.naam);   // de stekker mat, en dit was hij niet
      const deel = wh / eis, na = s.m.get(t1 - (t1 % blokMs) + blokMs);
      // korter dan een minuut: de hoogte is een piek, dus een klein deel is genoeg, mits de stekker daarna weer terug is op zijn oude stand
      const kort = k.duur <= 1 && deel >= 0.12 && na != null && (na - voor) * blokMs / 3600000 <= 0.3 * wh;
      if ((kort || (k.duur > 1 && deel >= 0.5)) && deel <= 1.5 && (!beste || Math.abs(deel - 1) < Math.abs(beste.deel - 1))) beste = { s: s, deel: deel };
    });
    if (!beste) return;
    k.stekker = beste.s.naam; beste.s.raak.push(k);
    let nog = eis;
    for (let b = b0; b < t1 && nog > 0; b += blokMs) { const vrij = Math.max(0, beste.s.m.get(b) * blokMs / 3600000 - (beste.s.op.get(b) || 0)), neem = Math.min(vrij, nog); beste.s.op.set(b, (beste.s.op.get(b) || 0) + neem); nog -= neem; }
  });
  // profiel per stekker uit de gemeten keren (minstens 3 op dezelfde fase); een ouder profiel blijft gelden zolang er geen nieuw is
  const profielen = Object.assign({}, o.profielen || {});
  stekkers.forEach(function (s) {
    const fasen = {};
    s.raak.forEach(function (k) { const f = k.w.map(function (x) { return x ? 1 : 0; }).join(''); (fasen[f] = fasen[f] || []).push(k); });
    const g = Object.keys(fasen).map(function (f) { return fasen[f]; }).sort(function (a, b) { return b.length - a.length; })[0];
    if (!g || g.length < 3 || g.length < s.raak.length * 0.6) return;
    const d = g.map(function (k) { return k.duur; });
    profielen[s.naam] = { fase_w: [0, 1, 2].map(function (p) { return Math.round(mediaan(g.map(function (k) { return k.w[p]; }))); }), marge: 0.08, min_minuten: Math.max(1, Math.floor(kwantiel(d, 0.1) / 2)), keren: g.length };   // geen bovengrens: na een bad loopt een boiler uren
  });
  const profielLijst = (o.stekkerNamen || Object.keys(profielen)).filter(function (x) { return profielen[x]; }).map(function (x) { return Object.assign({ naam: x }, profielen[x]); });

  // 2-3. herkend of onbekend
  const bekend = {}, onbekend = {};
  function tel(naam, hoe, k, wh) {
    const b = bekend[naam] || (bekend[naam] = { apparaat: naam, hoe: {}, keren: 0, kwh: 0 });
    b.hoe[hoe] = (b.hoe[hoe] || 0) + 1; b.keren++; b.kwh += wh == null ? kwh(k) : wh / 1000;
  }
  alle.forEach(function (k) {
    // hoort hij bij een lang lopend apparaat dat volg() op die minuten ook echt telde, dan niet nog eens tellen
    if (volgNamen.some(function (x) { const v = vast[x]; if (!inPatroon(k, v.p) && !past(k.w, v.p.fase_w)) return false; let m = 0; for (let i = k.i; i < k.i + k.duur; i++) m += v.aan[i]; return m >= k.duur * 0.5; })) return;
    if (k.stekker) return tel(k.stekker, 'gemeten', k);
    const pr = patroonNaam(k, profielLijst.filter(function (x) { return !(k.niet || []).includes(x.naam); })); if (pr) return tel(pr.naam, 'profiel van de stekker', k);
    const pa = patroonNaam(k, patronen); if (pa) return tel(pa.naam, 'patroon', k, k.duur <= 1 ? getal(pa.kort_wh) : null);
    // de groep: fasen, hoogte in stappen van 300 W, duurklasse
    const dk = k.duur <= 1 ? 0 : k.duur <= 5 ? 1 : k.duur <= 15 ? 2 : k.duur <= 60 ? 3 : 4;
    const s = k.w.map(function (x) { return x ? Math.max(1, Math.round(x / 300)) : 0; }).join('/') + '|' + dk;
    (onbekend[s] = onbekend[s] || []).push(k);
  });

  // 4. wat altijd aan staat: laagste 10 % van de minuten zonder de warmtepomp, zonder laden, 's nachts (geen zon)
  const nacht = r.filter(function (x, i) { return x.w && x.min < 360 && x.ev < 100 && !volgNamen.some(function (v) { return vast[v].aan[i]; }); });
  const basis = nacht.length >= 60 ? [0, 1, 2].map(function (p) { return Math.round(kwantiel(nacht.map(function (x) { return x.w[p]; }), 0.1)); }) : null;
  // een run waarvan begin én einde verstopt zaten: het niveau past er wel op (11 minuten lang op de twee sterkste fasen), maar zeker is het niet
  volgNamen.forEach(function (x) {
    const v = vast[x], kwhUur = v.p.fase_w.reduce(function (a, b) { return a + b; }, 0) / 1000;
    const f = [0, 1, 2].sort(function (a, b) { return v.p.fase_w[b] - v.p.fase_w[a]; }).slice(0, 2);
    let extra = 0, reeksje = 0;
    if (basis) for (let i = 0; i < r.length; i++) {
      const past2 = !v.aan[i] && r[i].w && r[i].ev < 100 && f.every(function (p) { return r[i].w[p] >= basis[p] + v.p.fase_w[p] * 0.65; });
      if (past2) { reeksje++; if (reeksje === 11) extra += 11; else if (reeksje > 11) extra++; } else reeksje = 0;
    }
    bekend[x] = { apparaat: x, hoe: { patroon: v.runs }, keren: v.runs, uren: Math.round(v.min / 6) / 10, kwh: v.min / 60 * kwhUur, uren_mogelijk_extra: Math.round(extra / 6) / 10, kwh_mogelijk_extra: Math.round(extra / 6 * kwhUur) / 10 };
  });
  const ev = r.reduce(function (s, x) { return s + x.ev; }, 0) / 60000;
  const DUUR = ['korter dan een minuut', '1-5 min', '6-15 min', '16-60 min', 'langer dan een uur'];
  // buren samenvoegen: zelfde fasen en duurklasse, hoogte binnen 10 % (de stap van 300 W knipt anders één apparaat in tweeën)
  const mid = function (g) { return [0, 1, 2].map(function (p) { return mediaan(g.map(function (k) { return k.w[p]; })); }); };
  const sleutels = Object.keys(onbekend).sort(function (a, b) { return onbekend[b].length - onbekend[a].length; });
  sleutels.forEach(function (s, i) {
    if (!onbekend[s]) return;
    sleutels.slice(i + 1).forEach(function (t) {
      if (!onbekend[t] || t.split('|')[1] !== s.split('|')[1]) return;
      const a = mid(onbekend[s]), b = mid(onbekend[t]);
      if (a.every(function (x, p) { return (x > 0) === (b[p] > 0) && Math.abs(x - b[p]) <= Math.max(x, b[p]) * 0.1; })) { onbekend[s] = onbekend[s].concat(onbekend[t]); delete onbekend[t]; }
    });
    onbekend[s].sort(function (a, b) { return a.i - b.i; });
  });
  const groepen = Object.keys(onbekend).map(function (s) {
    const g = onbekend[s], uur = new Array(8).fill(0);
    g.forEach(function (k) { uur[Math.floor(k.min / 180)]++; });
    const top = uur.indexOf(Math.max.apply(null, uur)), l = g[g.length - 1], dagen = new Set(g.map(function (k) { return k.dag; })).size;
    return { fase_w: [0, 1, 2].map(function (p) { return Math.round(mediaan(g.map(function (k) { return k.w[p]; }))); }), duur: DUUR[Number(s.split('|')[1])], duur_mediaan_min: mediaan(g.map(function (k) { return k.duur; })),
      keren: g.length, op_dagen: dagen, kwh_hooguit: Math.round(g.reduce(function (a, k) { return a + kwh(k); }, 0) * 100) / 100,
      vooral: String(top * 3).padStart(2, '0') + '-' + String(top * 3 + 3).padStart(2, '0') + ' uur (' + uur[top] + 'x)', laatst: l.dag + ' ' + String(Math.floor(l.min / 60)).padStart(2, '0') + ':' + String(l.min % 60).padStart(2, '0') };
  }).sort(function (a, b) { return b.kwh_hooguit - a.kwh_hooguit; });
  return { minuten_gemeten: n, basis_w: basis, laadpaal_kwh: Math.round(ev * 10) / 10,
    bekend: Object.keys(bekend).map(function (x) { const b = bekend[x], pt = patronen.find(function (p) { return p.naam === x; }); if (pt && pt.zekerheid) b.zekerheid = String(pt.zekerheid).slice(0, 300); b.kwh = Math.round(b.kwh * 10) / 10; return b; }).sort(function (a, b) { return b.kwh - a.kwh; }),
    onbekend: groepen, profielen: profielen };
}
// Geleerde stekkerprofielen bewaren, zodat ook oudere dagen herkend worden als een apparaat een paar dagen niet liep. Alleen bij een wijziging.
function profielBewaar(pad, j) {
  let oud = null;
  try { oud = fs.readFileSync(pad, 'utf8'); } catch (e) {}
  const t = JSON.stringify(j, null, 1);
  if (oud === t) return false;
  const tmp = pad + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, t, { mode: 0o600 });
  fs.renameSync(tmp, pad);
  return true;
}
module.exports = { overzicht, profielBewaar, msVan, reeks, randen, keren, volg, RAND };
