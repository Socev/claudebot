'use strict';
// ── OVIS HoldingLener fase 6 (wv4446, David 30-11-2026 11:13 "Bouwen maar!"; plan v2 § 5 en § 8): rapporten voor de boekhouder ──
// Zes rapporten als markdown met tabellen; de pod maakt er met de bestaande omzetter (omzet.js) een pdf, Word en Excel van (elke tabel een blad).
// Puur: geen fs, geen netwerk, geen databank. holdinglener.js geeft de wereld (dezelfde leningen, partijen en gebeurtenissen als het scherm),
// de bankkoppeling en de rekenfuncties van het scherm mee (H), zodat de rapporten nooit een eigen rekenweg hebben.
//   overzicht   leningenoverzicht per positie en jaar: stand 1-1, verstrekt, afgelost, afgeboekt of kwijtgescholden, oversluiten, stand 31-12,
//               wat er niet verklaard is; rente (berekend, bijgeschreven, betaald volgens de bank) en het deel dat binnen een jaar vervalt
//   rc          rekening-courantstaat: standen, hoogste stand met datum, gemiddelde stand, rente volgens contract, toets op de grens
//   dossier     per lening: contract en tekenstatus, schema naast de werkelijke betalingen met de bankregel, achterstand
//   aansluiting het saldo en de rente uit de app naast de posten in de jaarrekening (financiële databank), met een verschillenlijst
//   aangifte    blad voor de aangifte (privé): eigenwoningschuld 31-12 met rente, box 3 per 1-1, schuld aan de eigen bv naast de grens
//   saldo       saldobevestiging voor leningen tussen eigen partijen: één blad per lening waarop beide kanten tekenen
//   stand       wv4449: de tabel van het scherm (Apps › HoldingLener) op één peildatum, per richting met een totaalregel ("Naar Excel")
// Daarnaast soort '_peil' (geen rapport): het saldo van elke lening en de totalen per positie op één peildatum, voor de peildatum op het scherm.
// Alles is een concept voor de boekhouder; fiscaal onzeker staat er als "niet zeker" met de bron. Er gaat niets naar buiten.

const RAPPORTEN = {
  stand: 'Leningenstand', overzicht: 'Leningenoverzicht', rc: 'Rekening-courantstaat', dossier: 'Dossier per lening',
  aansluiting: 'Aansluiting met de jaarrekening', aangifte: 'Blad voor de aangifte (privé)', saldo: 'Saldobevestiging',
};
const FIN_ENT = { holding: 'HOLD', tolgaarde: 'TG', praktijkhouders: 'PHBV', groenhouten: 'GH' };
const PRIVE = new Set(['prive', 'prive_cynthia']);
const BV = new Set(['holding', 'tolgaarde', 'praktijkhouders']);
const WONING = new Set(['woninglening', 'hypotheek']);
const BRON_EW = 'https://www.belastingdienst.nl/wps/wcm/connect/nl/koopwoning/content/renteaftrek-hypotheek-lening-eigen-woning-familie-bv-buitenlandse-bank';
const BRON_BOX3 = 'https://www.belastingdienst.nl/wps/wcm/connect/fisin/fisin2026/bezittingen_en_schulden_box_3_';

// Bedragen: "€ 1.234,56" en "€ -1.234,56" (een gewoon minteken: dan maakt de Excel-schrijver er een getal in euro van). Onbekend = "?".
function eur(c) {
  if (c === null || c === undefined || !isFinite(c)) return '?';
  const v = Math.abs(Math.round(c)) / 100, [h, d] = v.toFixed(2).split('.');
  return `€\u00a0${Math.round(c) < 0 ? '-' : ''}${h.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;   // vaste spatie: het bedrag breekt niet af in de pdf
}
const eur0 = (c) => (c === 0 ? '' : eur(c));   // een beweging van nul blijft leeg (rustiger voor de boekhouder)
const dagNl = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || '') ? `${Number(x.slice(8, 10))}-${Number(x.slice(5, 7))}-${x.slice(0, 4)}` : '');
const pct = (x) => (x === null || x === undefined || x === '' || !isFinite(Number(String(x).replace(',', '.'))) ? '?' : `${String(Number(String(x).replace(',', '.'))).replace('.', ',')}%`);
const cel = (x) => String(x === null || x === undefined ? '' : x).replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').trim();
function tabel(kop, rijen) {
  if (!rijen.length) return '';
  return [`| ${kop.map(cel).join(' | ')} |`, `|${kop.map((k, i) => (i === 0 ? ' --- ' : ' ---: ')).join('|')}|`]
    .concat(rijen.map((r) => `| ${r.map(cel).join(' | ')} |`)).join('\n') + '\n';
}
const som = (a) => (a.some((x) => x === null || x === undefined) ? null : a.reduce((s, x) => s + x, 0));
function dagPlus(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function dagen(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }
const pctGetal = (x) => { const n = Number(String(x === null || x === undefined ? '' : x).replace(',', '.')); return String(x === null || x === undefined ? '' : x).trim() === '' || !isFinite(n) ? null : n; };

// ctx: { soort, positie, jaar, lening, dag, W0 (wereld zonder bankstand), Wb (wereld met de bankstand van de hypotheek, of null), bankOp, kop,
//        N (normen), jr (jaarrekeningposten of null), jrFout, entiteit(id), H: { leningSaldo, schemaSamen, delenVan, hoogsteStand, kantVan,
//        LOPEND, POSITIES, normOp } }
function maak(ctx) {
  const H = ctx.H, J = Number(ctx.jaar), B = `${J}-01-01`, E = `${J}-12-31`, V0 = `${J - 1}-12-31`, dag = ctx.dag;
  const W0 = ctx.W0, partijen = W0.partijen;
  const posNaam = (p) => ((H.POSITIES.find((x) => x.id === p) || {}).naam || p);
  // De hypotheek (bankdeel) rekent vanaf de bankstand met de bank; daarvóór met de voorwaarden uit het register. Een rapport over een eerder
  // jaar heeft zo nog het hele schema, en de stand van vandaag is die van het scherm.
  const bankDeel = (L) => !!(ctx.Wb && ctx.bankOp && L.voorwaarden.some((v) => v.bankdeel) && ctx.Wb.leningen.get(L.id));
  const versie = (L, d) => (bankDeel(L) && d >= ctx.bankOp ? ctx.Wb.leningen.get(L.id) : L);
  const eindVan = (L) => (H.LOPEND.has(L.status) ? null : (L.verloop.map((x) => x.op).filter(Boolean).sort().pop() || null));
  const startVan = (L) => [].concat(L.voorwaarden.map((v) => v.vanaf), L.standen.map((x) => x.op), L.verloop.filter((x) => x.soort === 'uitbetaling').map((x) => x.op)).filter(Boolean).sort()[0] || null;
  // Een deel dat in het register midden in een lineair schema begint (de hypotheek vanaf de bankstand): vóór die stand terugrekenen met de vaste
  // aflossing per termijn (niet zeker; de jaaropgaaf van de bank is leidend). Een ander deel dat zo begint: vóór de stand onbekend.
  const midDelen = (L) => L.voorwaarden.filter((v) => v.start_c != null && v.start_op);
  const termijnDag = (v, t) => `${t.slice(0, 8)}${String(Math.min(Number(v.eerste.slice(8, 10)), new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).getUTCDate())).padStart(2, '0')}`;
  function termijnenTussen(v, a, b) {   // termijndata t met a < t ≤ b (maandelijks, dag van de eerste termijn)
    const uit = [];
    if (!v.eerste) return uit;
    let y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
    for (let i = 0; i < 1300; i++) {
      const t = termijnDag(v, `${y}-${String(m).padStart(2, '0')}-01`);
      if (t > b) break;
      if (t > a && t >= v.vanaf) uit.push(t);
      m++; if (m > 12) { m = 1; y++; }
    }
    return uit;
  }
  function terugDeel(v, d) {   // saldo van een middeldeel op dag d < start_op; null = niet terug te rekenen
    if (d < v.vanaf) return 0;
    if (v.vorm !== 'lineair' || !(v.aflossing_c > 0) || !v.eerste) return null;
    const c = v.start_c + v.aflossing_c * termijnenTussen(v, d, v.start_op).length;
    return v.hoofdsom_c != null ? Math.min(c, v.hoofdsom_c) : c;
  }
  function terugSaldo(L, d) {   // alleen als d vóór de stand van elk middeldeel ligt
    const md = midDelen(L);
    if (!md.length || md.length !== L.voorwaarden.length || !md.every((v) => d < v.start_op)) return null;
    const delen = md.map((v) => terugDeel(v, d));
    const op = md.map((v) => v.start_op).sort()[0];
    return { bedrag_c: delen.some((x) => x === null) ? null : delen.reduce((a, x) => a + x, 0), soort: 'teruggerekend', zeker: false,
      bron: `teruggerekend vanaf de bankstand van ${dagNl(op)} met de vaste aflossing per termijn (de jaaropgaaf van de bank is leidend)` };
  }
  function terugRegels(L, van, tot) {   // termijnen in [van, tot] vóór de stand: rente over het saldo vóór de termijn, vaste aflossing
    const per = new Map();
    for (const v of midDelen(L)) {
      const r = (Number(String(v.rente || '').replace(',', '.')) || 0) / 100 / 12;
      for (const t of termijnenTussen(v, dagPlus(van, -1), tot < v.start_op ? tot : v.start_op)) {
        const voor = terugDeel(v, dagPlus(t, -1));
        if (voor === null) return null;
        const afl = Math.min(v.aflossing_c, voor), x = per.get(t) || { op: t, termijn: 0, rente: 0, aflossing: 0, saldo: null };
        x.rente += Math.round(voor * r); x.aflossing += afl; x.termijn = x.rente + x.aflossing;
        per.set(t, x);
      }
    }
    return Array.from(per.values()).sort((a, b) => (a.op < b.op ? -1 : 1));
  }
  const naamVan = (id) => ((partijen.get(id) || {}).naam || id || '?');
  // Het saldo op een dag (einde van de dag), met dezelfde functie als het scherm. Een afgesloten lening rekent vóór haar einde alsof ze liep;
  // vóór haar begin bestond ze niet (0). Lukt dat niet, dan uit het verloop (uitbetaald min afgelost), niet zeker.
  function saldoOp(L0, d) {
    const L = versie(L0, d), eind = eindVan(L), st = startVan(L);
    if (st && d < st) return { bedrag_c: 0, soort: 'nog niet', zeker: true, bron: null };
    const terug = terugSaldo(L, d);
    if (terug) return terug;
    if (H.LOPEND.has(L.status) || !eind || d >= eind) return H.leningSaldo(L, d);
    const s = H.leningSaldo(Object.assign({}, L, { status: 'lopend' }), d);
    if (s.bedrag_c !== null && s.bedrag_c !== undefined) return s;
    let c = 0, n = 0;
    const v0 = L.voorwaarden.slice().sort((a, b) => (a.vanaf < b.vanaf ? -1 : 1))[0];
    if (!L.verloop.some((x) => x.soort === 'uitbetaling') && v0 && v0.hoofdsom_c != null && v0.vanaf <= d) { c = v0.hoofdsom_c; n++; }
    for (const x of L.verloop.slice().sort((a, b) => (a.op < b.op ? -1 : 1))) {
      if (x.op > d) continue;
      if (x.soort === 'uitbetaling' && x.bedrag_c != null) { c += x.bedrag_c; n++; } else if (x.soort === 'aflossing') { c = x.bedrag_c == null ? 0 : c - x.bedrag_c; n++; }
    }
    return n ? { bedrag_c: Math.max(0, c), soort: 'verloop', zeker: false, bron: v0 && !L.verloop.some((x) => x.soort === 'uitbetaling') ? 'hoofdsom min afgelost volgens het verloop' : 'uitbetaald min afgelost volgens het verloop' } : s;
  }
  const valutaNietP = (L) => L.valuta && L.valuta !== 'EUR';
  const bestondIn = (L) => { const st = startVan(L), eind = eindVan(L); return (!st || st <= E) && (!eind || eind >= B); };
  // Schemaregels in [van, tot] (tot een afgesloten lening sluit; een slotaflossing op de einddag vervangt de termijn van die dag)
  function schemaIn(L0, van, tot) {
    const stukken = bankDeel(L0) ? [{ L: L0, van, tot: tot < ctx.bankOp ? tot : dagPlus(ctx.bankOp, -1) }, { L: ctx.Wb.leningen.get(L0.id), van: van > ctx.bankOp ? van : ctx.bankOp, tot }]
      : [{ L: L0, van, tot }];
    const uit = [];
    const md = midDelen(L0);
    if (md.length && md.length === L0.voorwaarden.length && van < md.map((v) => v.start_op).sort()[0]) {   // vóór de bankstand: teruggerekend
      const t = terugRegels(L0, van, tot);
      if (t) uit.push(...t);
    }
    for (const st of stukken) {
      if (st.van > st.tot) continue;
      const eind = eindVan(st.L), slot = eind && st.L.verloop.some((x) => x.op === eind && x.soort === 'aflossing');
      for (const r of H.schemaSamen(st.L, st.tot)) {
        if (r.op < st.van || r.op > st.tot || r.soort === 'wijziging') continue;
        if (eind && (slot ? r.op >= eind : r.op > eind)) continue;
        uit.push(r);
      }
    }
    return uit;
  }
  const heeftSchema = (L) => H.delenVan(versie(L, E), E).some((d) => d.sch.regels.length);
  // Rente per dag over de dagstanden (enkelvoudig, dagen/365, zoals de rest van de app) tussen van en tot; ook de gemiddelde stand
  function dagRente(L, van, tot) {
    const punten = new Set([van]);
    for (const x of [].concat(L.standen, L.verloop, L.deltas || [])) if (x.op > van && x.op <= tot) punten.add(x.op);
    for (const v of L.voorwaarden) if (v.vanaf > van && v.vanaf <= tot) punten.add(v.vanaf);   // een nieuwe rente geldt vanaf haar ingang (review MOET 1)
    const lijst = Array.from(punten).sort();
    let rente = 0, gewogen = 0, n = 0, onbekend = false, zonderStand = false, pcts = new Set();
    for (let i = 0; i < lijst.length; i++) {
      const a = lijst[i], b = i + 1 < lijst.length ? lijst[i + 1] : dagPlus(tot, 1), d = dagen(a, b);
      const s = saldoOp(L, a).bedrag_c;
      const v = (H.delenVan(versie(L, a), a)[0] || { v: {} }).v, p = pctGetal(v.rente);
      if (s === null || s === undefined) { onbekend = true; zonderStand = true; continue; }
      gewogen += s * d; n += d;
      if (p === null) { if (s) onbekend = true; continue; }
      pcts.add(p);
      rente += s * p / 100 * d / 365;
    }
    return { rente_c: onbekend ? null : Math.round(rente), gemiddeld_c: n && !zonderStand ? Math.round(gewogen / n) : null, pcts: Array.from(pcts) };
  }
  // De beweging van één lening in het jaar
  function beweging(L) {
    const s0 = saldoOp(L, V0), s1 = saldoOp(L, E);
    const vl = L.verloop.filter((x) => x.op >= B && x.op <= E);
    const sch = heeftSchema(L) ? schemaIn(L, B, E) : [];
    const vSom = (f) => vl.filter(f).reduce((a, x) => a + (x.bedrag_c || 0), 0);
    const verstrekt = vSom((x) => x.soort === 'uitbetaling');
    let afgelost = sch.reduce((a, r) => a + (r.aflossing || 0), 0) + vSom((x) => x.soort === 'aflossing') + (sch.length ? 0 : vSom((x) => x.soort === 'termijn'));
    for (const x of vl) if (x.soort === 'aflossing' && x.bedrag_c == null) { const voor = saldoOp(L, dagPlus(x.op, -1)).bedrag_c; if (voor != null) afgelost += voor; }   // aflossing zonder bedrag = het restant
    const afgeboekt = vSom((x) => x.soort === 'afboeking');
    let kwijt = 0, overig = 0;
    for (const x of vl) {
      if (x.soort === 'kwijtschelding') { const voor = saldoOp(L, dagPlus(x.op, -1)).bedrag_c; kwijt += voor == null ? x.bedrag_c || 0 : Math.min(x.bedrag_c || 0, voor); }
      if (x.soort === 'oversluiting' || x.soort === 'gebeurtenis' || x.soort === 'omgezet' || x.soort === 'vervallen') {
        if (x.bedrag_c != null) overig += x.bedrag_c;
        else { const voor = saldoOp(L, dagPlus(x.op, -1)).bedrag_c; if (voor != null) overig -= voor; }
      }
    }
    // een omzetting of verval zonder bedrag in het verloop: het saldo ervóór gaat eruit
    const bijgeschreven = sch.filter((r) => r.soort === 'bijgeschreven').reduce((a, r) => a + r.rente, 0);
    let renteBer = null, gemiddeld = null;
    if (sch.length || (heeftSchema(L) && L.soort !== 'rekening-courant')) renteBer = sch.reduce((a, r) => a + (r.rente || 0), 0);
    if (!sch.length || L.soort === 'rekening-courant') { const dr = dagRente(L, B, E); if (renteBer === null) renteBer = dr.rente_c; gemiddeld = dr.gemiddeld_c; }
    // rente betaald volgens de bank: de rente van elke termijn in het jaar die de bank zag (aan minstens één kant)
    let betaald = null, betaaldNiet = null;
    const kb = ctx.kop && ctx.kop.per ? ctx.kop.per.get(L.id) : null;
    if (kb && kb.posten.length && sch.length) {
      const tp = kb.posten.filter((p) => p.soort === 'termijn' && p.op >= B && p.op <= E);
      // alleen een termijn die met het juiste bedrag binnenkwam (gezien of te laat) of die David handmatig zag; een afwijkend bedrag is niet
      // toe te rekenen aan rente en aflossing: dan is het betaalde deel onbekend (review MOET 4)
      if (tp.length) {
        betaald = 0;
        for (const p of tp) {
          const st = (p.kanten || []).map((k) => k.status);
          if (!p.handmatig && st.includes('afwijkend') && !st.some((x) => x === 'gezien' || x === 'laat')) { betaald = null; betaaldNiet = 'afwijkend bedrag'; break; }
          if (p.handmatig || st.some((x) => x === 'gezien' || x === 'laat')) betaald += sch.filter((r) => r.op === p.op).reduce((a, r) => a + r.rente, 0);
        }
      }
    }
    const verwacht = s0.bedrag_c == null ? null : s0.bedrag_c + verstrekt + bijgeschreven + overig - afgelost - afgeboekt - kwijt;
    const verschil = verwacht == null || s1.bedrag_c == null ? null : s1.bedrag_c - verwacht;
    // het deel dat binnen een jaar vervalt (kortlopend): aflossingen volgens schema in het volgende jaar; een rekening-courant, kortlopende
    // lening of een einddatum binnen een jaar: alles; verder onbekend
    let binnen = null;
    if (s1.bedrag_c != null) {
      const eindV = (H.delenVan(versie(L, E), E)[0] || { v: {} }).v.einde;
      if (!s1.bedrag_c) binnen = 0;
      else if (heeftSchema(L)) binnen = Math.min(s1.bedrag_c, schemaIn(L, `${J + 1}-01-01`, `${J + 1}-12-31`).reduce((a, r) => a + (r.aflossing || 0), 0));
      else if (L.soort === 'rekening-courant' || L.soort === 'kortlopend' || (eindV && eindV <= `${J + 1}-12-31`)) binnen = s1.bedrag_c;
    }
    return { s0, s1, verstrekt, afgelost, afgeboekt, kwijt, overig, bijgeschreven, rente_c: renteBer, betaald_c: betaald, betaald_niet: betaaldNiet, gemiddeld_c: gemiddeld, verschil_c: verschil, binnen_c: binnen,
      rente_pct: (H.delenVan(versie(L, E), E)[0] || { v: {} }).v.rente };
  }
  // ── wv4449: één peildatum (scherm en "Naar Excel") ──
  // mee = de lening liep op die dag (niet "nog niet", niet afgesloten met saldo 0). Totalen zoals het scherm: alleen euro's, niet wat in de
  // rekening-courant zit, een onbekend saldo telt niet mee (en wordt geteld).
  const OP = ctx.op || dag;
  const opSaldo = (L) => { const s = saldoOp(L, OP); return { s, mee: !(s.bedrag_c === 0 && (s.soort === 'nog niet' || s.soort === 'afgesloten')) }; };
  const grensVan = (L, sc) => {   // de rentegrens van een rekening-courant: de hoogste stand van het jaar tot de peildatum telt (zoals Aandacht)
    const g = H.delenVan(versie(L, OP), OP).map((d) => d.v).find((v) => v.grens_c != null);   // de grens die op de peildatum geldt (review Codex MOET 2)
    if (!g) return null;
    const h = H.hoogsteStand(L, OP.slice(0, 4), OP);
    return { grens_c: g.grens_c, boven: (sc != null && sc > g.grens_c) || !!(h && h.bedrag_c > g.grens_c), hoogste: h || null };
  };
  if (ctx.soort === '_peil') {
    const tv = new Map();
    const posities = H.POSITIES.map((P) => {
      const rijen = {};
      let v = 0, sch = 0, onb = 0;
      const andere = new Map();
      for (const L of W0.leningen.values()) {
        const k = H.kantVan(L, P.id, partijen);
        if (!k) continue;
        const { s, mee } = opSaldo(L);
        const gr = grensVan(L, s.bedrag_c);
        const R = mee ? (tv.get(L.id) || tv.set(L.id, H.regelVan(versie(L, OP), partijen, OP, k)).get(L.id)) : null;   // termijn op de peildatum (review Codex MOET 3)
        rijen[L.id] = { mee, bedrag_c: s.bedrag_c === undefined ? null : s.bedrag_c, soort: s.soort || null, op: s.op || null, zeker: s.zeker !== false, bron: s.bron || null,
          grens: gr ? { grens_c: gr.grens_c, boven: gr.boven, hoogste: gr.hoogste } : null, termijn_c: R ? R.termijn_c : null, termijn_op: R ? R.termijn_op : null };
        if (!mee || k === 'binnen' || L.in_lening) continue;
        if (s.bedrag_c === null || s.bedrag_c === undefined) { onb++; continue; }
        if (valutaNietP(L)) { const a = andere.get(L.valuta) || { valuta: L.valuta, te_vorderen_c: 0, schuldig_c: 0 }; a[k === 'vordering' ? 'te_vorderen_c' : 'schuldig_c'] += s.bedrag_c; andere.set(L.valuta, a); continue; }
        if (k === 'vordering') v += s.bedrag_c; else sch += s.bedrag_c;
      }
      return { positie: P.id, te_vorderen_c: v, schuldig_c: sch, netto_c: v - sch, onbekend: onb, andere_valuta: Array.from(andere.values()), rijen };
    });
    return { op: OP, posities };
  }
  // ── per rapport ──
  const pos = ctx.positie, eigenNaam = posNaam(pos);
  const leningen = Array.from(W0.leningen.values()).sort((a, b) => (a.volgorde - b.volgorde) || (a.naam < b.naam ? -1 : 1));
  const kantIn = (L) => H.kantVan(L, pos, partijen);
  const niet = [];   // "niet zeker" met de bron
  const kop = (titel) => `# ${titel}\n\n*Vertrouwelijk. Gemaakt op ${dagNl(dag)} door Socev uit OVIS HoldingLener, met dezelfde rekenweg als het scherm. Concept voor de boekhouder: wat niet zeker is, staat er met de bron bij.*\n\n`;
  const valutaNiet = (L) => L.valuta && L.valuta !== 'EUR';
  const samenvatting = {};
  let titel = '', md = '';

  if (ctx.soort === 'stand') {
    titel = `Leningenstand ${eigenNaam} per ${dagNl(OP)}`;
    md += kop(titel);
    const STATUS = { afgelost: 'afgelost', omgezet: 'omgezet', vervallen: 'vervallen', overgesloten: 'overgesloten', opgeeist: 'opgeëist', kwijtgescholden: 'kwijtgescholden' };
    const TEKEN = { getekend: 'getekend', niet_getekend: 'niet getekend', contract_volgt: 'contract volgt', geen_contract: 'geen contract' };
    const rijen = leningen.map((L) => ({ L, kant: kantIn(L), ...opSaldo(L) })).filter((r) => r.kant && r.mee).map((r) => {
      const R = H.regelVan(versie(r.L, OP), partijen, OP, r.kant), gr = grensVan(r.L, r.s.bedrag_c);
      const geld = (c) => (valutaNietP(r.L) ? `${r.L.valuta} ${eur(c).replace('€\u00a0', '')}` : eur(c));   // elke geldkolom in de munt van de lening (review Codex MOET 1)
      const status = [r.L.dubieus ? 'dubieus' : r.L.afgeboekt_c ? 'afgeboekt' : r.L.in_lening ? 'in rekening-courant' : TEKEN[r.L.teken] || (STATUS[r.L.status] && !H.LOPEND.has(r.L.status) && r.s.bedrag_c === 0 ? STATUS[r.L.status] : '')]
        .concat(gr && gr.boven ? ['boven rentegrens'] : []).concat(r.s.zeker === false ? ['saldo niet zeker'] : []).filter(Boolean).join(', ');
      const per = R.periode_mnd === 12 ? ' per jaar' : R.periode_mnd === 3 ? ' per kwartaal' : '';
      return { ...r, R, cel: [R.kenmerk || '', r.L.naam, r.kant === 'schuld' ? naamVan(r.L.gever) : r.kant === 'vordering' ? naamVan(r.L.nemer) : `${naamVan(r.L.gever)} → ${naamVan(r.L.nemer)}`,
        r.L.soort, R.hoofdsom_c != null ? geld(R.hoofdsom_c) : '', pct(R.rente) === '?' ? '' : pct(R.rente), dagNl(R.ingang), dagNl(R.einde),
        R.termijn_c != null ? geld(R.termijn_c) + per : '', geld(r.s.bedrag_c),
        R.volgende ? dagNl(R.volgende.op) : '', status] };
    });
    const KOP = ['Kenmerk', 'Lening', 'Tegenpartij', 'Soort', 'Hoofdsom', 'Rente', 'Ingang', 'Einde', 'Termijn', `Saldo ${dagNl(OP)}`, 'Volgende', 'Status'];
    // zoals het scherm: een onbekend saldo telt niet mee en wordt genoemd; rc-delen en een andere munt tellen niet mee
    const telt = (r) => !r.L.in_lening && !valutaNietP(r.L);
    const somVan = (l) => l.filter((r) => telt(r) && r.s.bedrag_c != null).reduce((a, r) => a + r.s.bedrag_c, 0);
    const onbVan = (l) => l.filter((r) => telt(r) && r.s.bedrag_c == null).length;
    const totaal = (l) => ['', 'Totaal', '', '', '', '', '', '', '', eur(somVan(l)), '', [onbVan(l) ? `zonder ${onbVan(l)} onbekend` : '', l.some((r) => !telt(r)) ? 'zonder rc-delen en andere munt' : ''].filter(Boolean).join('; ')];
    md += `Positie: **${eigenNaam}** · peildatum **${dagNl(OP)}** · elke lening op deze dag (een stand uit de boekhouding of de bank van eerder staat erbij als "saldo niet zeker" als de bron het niet zeker zegt).\n\n`;
    const v = rijen.filter((r) => r.kant === 'vordering'), sc = rijen.filter((r) => r.kant === 'schuld'), bi = rijen.filter((r) => r.kant === 'binnen');
    for (const [naam, l] of [['Te vorderen', v], ['Schuldig', sc], ['Binnen de groep (valt weg)', bi]]) {
      if (!l.length) continue;
      md += `## ${naam}\n\n` + tabel(KOP, l.map((r) => r.cel).concat(naam.startsWith('Binnen') ? [] : [totaal(l)])) + '\n';
    }
    const tv = somVan(v), ts = somVan(sc);
    md += `## Samen\n\n` + tabel(['Positie', 'Te vorderen', 'Schuldig', 'Netto'], [[eigenNaam, eur(tv), eur(ts), eur(tv - ts)]]);
    if (onbVan(v) + onbVan(sc)) md += `\nNiet in de totalen, want het saldo op ${dagNl(OP)} is onbekend: ${v.concat(sc).filter((r) => telt(r) && r.s.bedrag_c == null).map((r) => r.L.naam).join(', ')}.\n`;
    if (!rijen.length) md += `\nGeen lopende lening op ${dagNl(OP)}.\n`;
    samenvatting.op = OP; samenvatting.leningen = rijen.length; samenvatting.te_vorderen_c = tv; samenvatting.schuldig_c = ts; samenvatting.onbekend = onbVan(v) + onbVan(sc);
  } else if (ctx.soort === 'overzicht') {
    titel = `Leningenoverzicht ${eigenNaam} ${J}`;
    const rijen = leningen.filter((L) => kantIn(L) && bestondIn(L));
    const regels = rijen.map((L) => ({ L, kant: kantIn(L), b: beweging(L), tegen: kantIn(L) === 'schuld' ? naamVan(L.gever) : kantIn(L) === 'vordering' ? naamVan(L.nemer) : `${naamVan(L.gever)} → ${naamVan(L.nemer)}` }));
    const telt = (r) => !r.L.in_lening && !valutaNiet(r.L) && r.kant !== 'binnen';
    const kantTekst = (r) => (r.kant === 'vordering' ? 'te vorderen' : r.kant === 'schuld' ? 'schuldig' : 'binnen de groep') + (r.L.in_lening ? ', zit in de rc' : '') + (valutaNiet(r.L) ? ` (${r.L.valuta}, niet opgeteld)` : '');
    md += kop(titel);
    md += `Positie: **${eigenNaam}** · jaar **${J}** · ${regels.length} ${regels.length === 1 ? 'lening' : 'leningen'} die in ${J} liepen.\n\n`;
    md += `## Beweging ${J}\n\n` + tabel(['Lening', 'Tegenpartij', 'Kant', 'Stand 1-1', 'Verstrekt', 'Afgelost', 'Afgeboekt of kwijtgescholden', 'Oversluiten en overig', 'Stand 31-12', 'Niet verklaard'],
      regels.map((r) => [r.L.naam, r.tegen, kantTekst(r), eur(r.b.s0.bedrag_c), eur0(r.b.verstrekt), eur0(r.b.afgelost), eur0(r.b.afgeboekt + r.b.kwijt), eur0(r.b.overig), eur(r.b.s1.bedrag_c), r.b.verschil_c ? eur(r.b.verschil_c) : (r.b.verschil_c === 0 ? '' : '?')]));
    md += `\n## Rente en looptijd ${J}\n\n` + tabel(['Lening', 'Kant', 'Rente', 'Rente berekend', 'Waarvan bijgeschreven', 'Rente betaald (bank)', 'Binnen een jaar', 'Na een jaar'],
      regels.map((r) => r.L.in_lening ? [r.L.naam, kantTekst(r), '', '', '', '', '', ''] : [r.L.naam, kantTekst(r), pct(r.b.rente_pct), eur(r.b.rente_c), r.b.bijgeschreven ? eur(r.b.bijgeschreven) : '', r.b.betaald_c === null ? (r.b.betaald_niet ? `? (${r.b.betaald_niet})` : 'geen bankgegevens') : eur(r.b.betaald_c),
        eur(r.b.binnen_c), r.b.binnen_c === null || r.b.s1.bedrag_c === null ? '?' : eur(r.b.s1.bedrag_c - r.b.binnen_c)]));
    const onb = new Set();
    const t = (k, f, wat) => regels.filter((r) => telt(r) && r.kant === k).reduce((a, r) => { const x = f(r); if (x === null || x === undefined) { onb.add(`${r.L.naam} (${wat})`); return a; } return a + x; }, 0);
    const tot = { v0: t('vordering', (r) => r.b.s0.bedrag_c, 'stand 1-1'), v1: t('vordering', (r) => r.b.s1.bedrag_c, 'stand 31-12'), s0: t('schuld', (r) => r.b.s0.bedrag_c, 'stand 1-1'), s1: t('schuld', (r) => r.b.s1.bedrag_c, 'stand 31-12'),
      baten: t('vordering', (r) => r.b.rente_c, 'rente'), lasten: t('schuld', (r) => r.b.rente_c, 'rente'), kort_v: t('vordering', (r) => r.b.binnen_c, 'binnen een jaar'), kort_s: t('schuld', (r) => r.b.binnen_c, 'binnen een jaar') };
    md += `\n## Totalen ${J} (euro; zonder leningen die in de rekening-courant zitten)\n\n` + tabel(['Post', '1-1', '31-12'], [
      ['Te vorderen', eur(tot.v0), eur(tot.v1)], ['Schuldig', eur(tot.s0), eur(tot.s1)],
      ['Netto', tot.v0 == null || tot.s0 == null ? '?' : eur(tot.v0 - tot.s0), tot.v1 == null || tot.s1 == null ? '?' : eur(tot.v1 - tot.s1)],
      ['Waarvan binnen een jaar te ontvangen', '', eur(tot.kort_v)], ['Waarvan binnen een jaar te betalen', '', eur(tot.kort_s)],
      ['Rentebaten (berekend)', '', eur(tot.baten)], ['Rentelasten (berekend)', '', eur(tot.lasten)]]);
    if (onb.size) md += `\nNiet in de totalen, want onbekend: ${Array.from(onb).join(', ')}.\n`;
    for (const r of regels) {
      if (r.b.verschil_c) niet.push(`${r.L.naam}: ${eur(r.b.verschil_c)} niet verklaard door de bekende bewegingen (de stand 31-12 komt uit: ${r.b.s1.bron || r.b.s1.soort}).`);
      if (r.b.s1.bedrag_c === null) niet.push(`${r.L.naam}: stand 31-12 onbekend (geen stand of schema).`);
      else if (!r.b.s1.zeker) niet.push(`${r.L.naam}: stand 31-12 niet zeker (${r.b.s1.bron || r.b.s1.soort}).`);
      for (const o of r.L.onzeker || []) niet.push(`${r.L.naam}: ${o.tekst}${o.bron ? ` (bron: ${o.bron})` : ''}`);
    }
    samenvatting.te_vorderen = { begin_c: tot.v0, eind_c: tot.v1 }; samenvatting.schuldig = { begin_c: tot.s0, eind_c: tot.s1 };
    samenvatting.rentebaten_c = tot.baten; samenvatting.rentelasten_c = tot.lasten; samenvatting.leningen = regels.length; samenvatting.onbekend = Array.from(onb);
    samenvatting.niet_verklaard = regels.filter((r) => r.b.verschil_c).map((r) => ({ lening: r.L.id, naam: r.L.naam, verschil_c: r.b.verschil_c }));
    md += `\n## Zo is gerekend\n\n- Stand 1-1 en 31-12: zoals het scherm (de stand van de boekhouder of de bank waar die er is, anders het schema). Een lening die nog niet bestond telt als 0.\n- Afgelost: de aflossingen volgens het schema plus de aflossingen in het verloop (ook extra aflossingen uit het logboek).\n- Niet verklaard: stand 31-12 min (stand 1-1 + verstrekt + bijgeschreven rente + oversluiten − afgelost − afgeboekt − kwijtgescholden). Dat is meestal een gemiste of te late termijn, of een boeking die de app niet kent.\n- Rente berekend: volgens het schema; zonder schema (rekening-courant, opeisbaar) per dag over de stand, dagen/365.\n- Rente betaald (bank): de rente van de termijnen in ${J} die de bank zag.\n`;
  } else if (ctx.soort === 'rc') {
    titel = `Rekening-courantstaat ${eigenNaam} ${J}`;
    md += kop(titel);
    const rcs = leningen.filter((L) => L.soort === 'rekening-courant' && kantIn(L) && bestondIn(L));
    if (!rcs.length) md += `Geen rekening-courant van ${eigenNaam} in ${J}.\n`;
    samenvatting.rc = [];
    for (const L of rcs) {
      const v = (H.delenVan(versie(L, E), E)[0] || { v: {} }).v;
      const grensNorm = H.normOp(ctx.N, 'vast:rc_grens', `${J}-12`);
      const metPrive = PRIVE.has((partijen.get(L.nemer) || {}).positie) || PRIVE.has((partijen.get(L.gever) || {}).positie);
      const grens = v.grens_c != null ? v.grens_c : grensNorm && metPrive ? Number(grensNorm.waarde) : null;
      const h = H.hoogsteStand(L, String(J));
      const dr = dagRente(L, B, E), b = beweging(L);
      md += `## ${L.naam}\n\n${naamVan(L.gever)} → ${naamVan(L.nemer)} · ${kantIn(L) === 'vordering' ? 'te vorderen' : kantIn(L) === 'schuld' ? 'schuldig' : 'binnen de groep'} voor ${eigenNaam}\n\n`;
      const st = L.standen.filter((x) => !x.deel && x.op >= `${J - 1}-12-31` && x.op <= E).sort((a, b2) => (a.op < b2.op ? -1 : 1));
      md += tabel(['Datum', 'Stand', 'Soort', 'Bron'], st.map((x) => [dagNl(x.op), eur(x.bedrag_c), x.soort === 'bank' ? 'afgeleid uit de bank' : x.soort, x.bron || '']));
      const mut = ctx.kop && ctx.kop.per.get(L.id) && ctx.kop.per.get(L.id).rc ? ctx.kop.per.get(L.id).rc.mutaties.filter((m) => m.op >= B && m.op <= E) : [];
      if (mut.length) md += `\n### Overboekingen ${J} (bank)\n\n` + tabel(['Datum', 'Bedrag', 'Omschrijving', 'Stand na'], mut.map((m) => [dagNl(m.op), eur(m.c), m.tekst || m.tegen || '', eur(m.stand_c)]));
      const boven = h && grens != null ? h.bedrag_c > grens : null;
      md += `\n` + tabel(['Post', 'Waarde'], [
        ['Stand 1-1', eur(b.s0.bedrag_c)], ['Stand 31-12', eur(b.s1.bedrag_c)],
        ['Hoogste stand', h ? `${eur(h.bedrag_c)} op ${dagNl(h.op)}` : '?'],
        ['Gemiddelde stand (per dag)', eur(dr.gemiddeld_c)],
        ['Rente volgens contract', `${pct(v.rente)}: ${eur(dr.rente_c)}`],
        ['Grens', grens != null ? eur(grens) + (v.grens_c != null ? ' (contract)' : ' (norm in de app)') : metPrive ? '?' : 'geen (rekening-courant tussen bv\'s)'],
        ['Toets', !metPrive && v.grens_c == null ? 'geen grens; de rente volgt het contract' : boven === null ? 'niet vast te stellen' : boven ? 'boven de grens: dit jaar rentedragend' : 'niet boven de grens: zonder rente mag'],
      ]);
      md += '\n';
      niet.push(`${L.naam}: de dagstanden komen uit de standen van de boekhouder en, daarna, de bank; overboekingen die de app niet als rekening-courant herkent tellen niet mee (niet zeker). Grens en rente: bron ${grensNorm && grensNorm.bron ? grensNorm.bron : 'contract'}.`);
      samenvatting.rc.push({ lening: L.id, naam: L.naam, hoogste: h, gemiddeld_c: dr.gemiddeld_c, rente_c: dr.rente_c, grens_c: grens, boven });
    }
  } else if (ctx.soort === 'dossier') {
    const lijst = ctx.lening ? leningen.filter((L) => L.id === ctx.lening) : leningen.filter((L) => kantIn(L) && kantIn(L) !== 'binnen' && bestondIn(L));
    const een = ctx.lening && lijst[0];
    titel = een ? `Dossier ${een.naam} ${J}` : `Dossiers ${eigenNaam} ${J}`;
    md += kop(titel);
    const TEKEN = { getekend: 'getekend', niet_getekend: 'niet getekend', contract_volgt: 'contract volgt', geen_contract: 'geen contract', onbekend: 'onbekend', nvt: 'n.v.t.' };
    const STIP = { groen: 'gezien', grijs: 'nog niet vervallen', oranje: 'afwijkend', rood: 'niet gezien', geen: 'geen bankgegevens' };
    samenvatting.dossiers = [];
    for (const L of lijst) {
      const b = beweging(L), kb = ctx.kop && ctx.kop.per ? ctx.kop.per.get(L.id) : null;
      const v = (H.delenVan(versie(L, E), E)[0] || { v: {} }).v;
      md += `## ${L.naam}\n\n` + tabel(['Gegeven', 'Waarde'], [
        ['Gever', naamVan(L.gever)], ['Nemer', naamVan(L.nemer)], ['Soort', L.soort], ['Status', L.status], ['Contract', TEKEN[L.teken] || L.teken || '?'],
        ['Kenmerk', L.kenmerk || ''], ['Voorwaarden', [v.vorm, v.rente != null ? pct(v.rente) : '', v.hoofdsom_c != null ? 'hoofdsom ' + eur(v.hoofdsom_c) : '', v.termijn_c != null ? 'termijn ' + eur(v.termijn_c) : '', v.einde ? 'tot ' + dagNl(v.einde) : ''].filter(Boolean).join(' · ')],
        ['Stand 1-1', eur(b.s0.bedrag_c)], ['Stand 31-12', eur(b.s1.bedrag_c)]]);
      const stukken = L.stukken || [];
      md += '\n**Stukken**: ' + (stukken.length ? stukken.map((s) => `${s.naam}${s.datum ? ` (${dagNl(s.datum)})` : ''}${s.getekend === 1 || s.getekend === true ? ', getekend' : s.getekend === 0 || s.getekend === false ? ', niet getekend' : ''}`).join('; ') : 'geen stuk in het register') + '.\n\n';
      const sch = heeftSchema(L) ? schemaIn(L, B, E) : [];
      const posten = kb ? kb.posten.filter((p) => p.op >= B && p.op <= E) : [];
      const regels = [];
      for (const r of sch) {
        const p = posten.find((x) => x.soort === 'termijn' && x.op === r.op);
        const k = p ? (p.kanten || []).find((y) => y.regel) : null;
        regels.push([dagNl(r.op), r.soort === 'bijgeschreven' ? 'rente bijgeschreven' : 'termijn', eur(r.termijn), eur(r.rente), eur(r.aflossing), eur(r.saldo),
          p ? (p.handmatig ? 'handmatig gezien' : STIP[p.stip] || p.stip) + (p.reden === 'laat' ? ' (te laat)' : '') : (kb ? 'geen bankpost' : 'geen bankgegevens'),
          k && k.regel ? `${dagNl(k.regel.op)} ${eur(Math.abs(k.regel.c))} ${k.regel.tekst || k.regel.tegen || ''}` : '']);
      }
      for (const x of L.verloop.filter((y) => y.op >= B && y.op <= E && y.soort !== 'termijn')) {
        const p = posten.find((y) => y.soort !== 'termijn' && y.op === x.op && y.c === x.bedrag_c);
        const k = p ? (p.kanten || []).find((y) => y.regel) : null;
        regels.push([dagNl(x.op), x.soort, x.bedrag_c != null ? eur(x.bedrag_c) : '', '', '', '', p ? STIP[p.stip] || p.stip : (x.bank === 0 ? 'niet via de bank' : ''), k && k.regel ? `${dagNl(k.regel.op)} ${eur(Math.abs(k.regel.c))} ${k.regel.tekst || ''}` : x.tekst || '']);
      }
      regels.sort((a, b2) => { const d = (s) => s.split('-').reverse().map((y) => y.padStart(2, '0')).join(''); return d(a[0]) < d(b2[0]) ? -1 : d(a[0]) > d(b2[0]) ? 1 : 0; });
      md += regels.length ? `### Schema en betalingen ${J}\n\n` + tabel(['Datum', 'Wat', 'Termijn of bedrag', 'Rente', 'Aflossing', 'Saldo (schema)', 'Bank', 'Bankregel'], regels) : `Geen termijnen of betalingen in ${J}.\n`;
      const open = posten.filter((p) => p.stip === 'rood' && p.reden === 'open' && p.op <= dag);
      const achter = open.reduce((a, p) => a + (p.c || 0), 0);
      md += `\n**Achterstand** (vervallen in ${J}, niet op de bank gezien): ${open.length ? `${open.length} ${open.length === 1 ? 'post' : 'posten'}, samen ${eur(achter)}` : kb ? 'geen' : 'niet vast te stellen (geen bankgegevens)'}.\n\n`;
      if (b.verschil_c) niet.push(`${L.naam}: ${eur(b.verschil_c)} niet verklaard tussen stand 1-1 en 31-12.`);
      samenvatting.dossiers.push({ lening: L.id, naam: L.naam, achterstand: open.length, achterstand_c: achter, bank: !!kb });
    }
    if (!lijst.length) md += 'Geen lening gevonden.\n';
  } else if (ctx.soort === 'aansluiting') {
    titel = `Aansluiting jaarrekening ${eigenNaam} ${J}`;
    md += kop(titel);
    const alle = leningen.filter((L) => kantIn(L) && kantIn(L) !== 'binnen' && bestondIn(L) && !valutaNiet(L));
    const inRc = alle.filter((L) => L.in_lening);
    const regels = alle.filter((L) => !L.in_lening).map((L) => ({ L, kant: kantIn(L), b: beweging(L), sch: (() => { const s = saldoOp(L, E); return s.schema_c != null ? s.schema_c : null; })() }));
    if (!FIN_ENT[pos]) md += `Voor ${eigenNaam} is er geen jaarrekening in de financiële databank; de aansluiting kan alleen voor een bv.\n\n`;
    else if (!ctx.jr) md += `De jaarrekening ${J} is nu niet te lezen uit de financiële databank${ctx.jrFout ? ` (${ctx.jrFout})` : ''}; hieronder alleen de cijfers uit de app.\n\n`;
    const posten = (ctx.jr || []).filter((p) => Number(p.jaar) === J && Number(p.boekjaar) === J && isFinite(Number(p.bedrag)) && Math.abs(Number(p.bedrag)) >= 10
      && !/^\(subtotaal\)$|aangegaan|looptijd|bedraagt/i.test(String(p.post || '')));
    const BEWEGING = /aflossing|opname|^rente\b|uitbetaald|betaalde rente via|^rente \d/i;
    const balans = posten.filter((p) => /balans/.test(p.sectie) && /lening|courant|vordering|schuld|hypothe/i.test(p.post) && !BEWEGING.test(p.post));
    const rente = posten.filter((p) => p.sectie === 'toel_wv' && /rente/i.test(p.post));
    const STOP = new Set(['holding', 'huisartsenpraktijk', 'lening', 'leningen', 'rekening', 'courant', 'heer', 'drs', 'mevrouw', 'stichting', 'maatschap', 'eigen', 'woning',
      'prive', 'samen', 'gezamenlijk', 'ontvangen', 'betaalde', 'rente', 'hypothecaire', 'vorderingen', 'schulden', 'overige', 'kortlopend', 'kortlopende', 'bank']);
    const woorden = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
    const soortRe = (L) => (L.soort === 'rekening-courant' ? /courant/i : WONING.has(L.soort) ? /hypothe|woning/i : /lening|vordering|schuld/i);
    const tegenVan = (L) => (kantIn(L) === 'schuld' ? partijen.get(L.gever) : partijen.get(L.nemer)) || {};
    const eigenW = new Set(woorden(eigenNaam).concat(...Array.from(partijen.values()).filter((p) => p.positie === pos).map((p) => woorden(p.naam))));
    // woorden van andere bedrijven en eigen partijen dan de tegenpartij: een post die zo'n naam noemt, hoort niet bij deze lening (personen niet:
    // familieleden delen een achternaam)
    const andersW = (tegen) => { const eigen = new Set(woorden(tegen.naam)); const u = new Set(); for (const p of partijen.values()) if (p.id !== tegen.id && p.soort !== 'persoon') for (const w of woorden(p.naam)) if (!eigen.has(w) && !eigenW.has(w)) u.add(w); return u; };
    const gebruikt = new Set();
    function zoek(L, lijst, bedragC, isRente, namenExtra) {
      // alleen onderscheidende woorden: een woord dat ook in de naam van een ander bedrijf of een eigen partij staat (bv. "Proef"), telt niet
      const tegen = tegenVan(L), gedeeld = new Set(), anders = andersW(tegen);
      for (const p of partijen.values()) if (p.id !== tegen.id && p.soort !== 'persoon') for (const w of woorden(p.naam)) gedeeld.add(w);
      const namen = woorden(tegen.naam).concat(woorden(L.naam), namenExtra || []).filter((w) => !gedeeld.has(w));
      let best = null;
      for (const p of lijst) {
        if (gebruikt.has(p)) continue;
        const pw = woorden(p.post), pws = new Set(pw);
        if (pw.some((w) => anders.has(w) && !namen.includes(w))) continue;
        if (isRente && !(kantIn(L) === 'schuld' ? /betaald|last/i : /ontvang|bate/i).test(p.post)) continue;
        const naam = namen.some((w) => pws.has(w)), srt = soortRe(L).test(p.post), bedrag = bedragC != null && bedragC !== 0 && Math.abs(Math.round(Number(p.bedrag) * 100) - bedragC) <= 100;
        if (!(naam || bedrag || (srt && L.soort !== 'lening' && L.soort !== 'kortlopend'))) continue;   // woning/rc: de soort zelf is specifiek genoeg (dan staat een verschil er gewoon)
        if (!isRente && !srt && !bedrag) continue;
        const score = (naam ? 2 : 0) + (srt ? 1 : 0) + (bedrag ? 2 : 0) + (/toel_/.test(p.sectie) ? 0.5 : 0);
        if (!best || score > best.score) best = { p, score, op: [naam ? 'naam' : '', bedrag ? 'bedrag' : '', srt ? 'soort' : ''].filter(Boolean).join(' + ') };
      }
      // dezelfde post nog eens in een ander onderdeel (balans ↔ toelichting): alleen onderdrukken als hij geen ander bedrijf noemt én dezelfde
      // soort post is als deze lening (review MOET 3 en ronde 2); bij twijfel blijft hij staan als losse post
      if (best) { gebruikt.add(best.p); for (const q of lijst) if (q !== best.p && Math.abs(Number(q.bedrag) - Number(best.p.bedrag)) < 0.5 && q.sectie !== best.p.sectie && soortRe(L).test(q.post) && !woorden(q.post).some((w) => anders.has(w) && !namen.includes(w))) gebruikt.add(q); }
      return best;
    }
    const verschillen = [];
    const t1 = [];
    for (const r of regels) {
      const m = ctx.jr ? zoek(r.L, balans, r.b.s1.bedrag_c) : null;
      const jrC = m ? Math.round(Number(m.p.bedrag) * 100) : null;
      const vs = jrC != null && r.b.s1.bedrag_c != null ? r.b.s1.bedrag_c - jrC : null;
      if (ctx.jr && (m ? vs === null || Math.abs(vs) > 100 : r.b.s1.bedrag_c !== 0)) verschillen.push({ naam: r.L.naam, wat: 'saldo 31-12', app_c: r.b.s1.bedrag_c, jaarrekening_c: jrC, verschil_c: vs });
      if (r.sch != null && r.b.s1.bedrag_c != null && Math.abs(r.sch - r.b.s1.bedrag_c) > 100) verschillen.push({ naam: r.L.naam, wat: 'stand naast het schema', app_c: r.b.s1.bedrag_c, schema_c: r.sch, verschil_c: r.b.s1.bedrag_c - r.sch });
      t1.push([r.L.naam, r.kant === 'vordering' ? 'te vorderen' : 'schuldig', eur(r.b.s1.bedrag_c), r.b.s1.soort === 'schema' ? 'schema' : (r.b.s1.bron || r.b.s1.soort || ''), r.sch != null ? eur(r.sch) : '',
        m ? `${m.p.post} (p. ${m.p.pagina || '?'})` : (ctx.jr ? (r.b.s1.bedrag_c === 0 ? 'geen post (afgelost)' : 'geen post gevonden') : ''), jrC != null ? eur(jrC) : '', vs === null ? '' : eur(vs), m ? m.op : '']);
    }
    md += `## Saldo per 31-12-${J}\n\n` + tabel(['Lening', 'Kant', 'App', 'Waar de app het vandaan heeft', 'Volgens schema', 'Post in de jaarrekening', 'Jaarrekening', 'Verschil (app − jaarrekening)', 'Gekoppeld op'], t1);
    if (inRc.length) md += `\nIn de rekening-courant (niet apart in de jaarrekening): ${inRc.map((L) => L.naam).join(', ')}.\n`;
    // rente: leningen met dezelfde tegenpartij en kant die samen één post hebben (bv. alle leningen aan één bv) eerst als groep
    const t2 = [], metRente = regels.filter((r) => r.b.rente_c !== 0 || r.b.betaald_c);   // onbekende rente ook: dan staat de post van de jaarrekening ernaast
    const groepen = new Map();
    for (const r of metRente) { const k = (tegenVan(r.L).id || '?') + '|' + r.kant + '|' + (r.L.soort === 'rekening-courant' || WONING.has(r.L.soort) ? r.L.id : 'lening'); if (!groepen.has(k)) groepen.set(k, []); groepen.get(k).push(r); }
    const renteRij = (naam, app, betaald, m) => {
      const jrC = m ? Math.round(Math.abs(Number(m.p.bedrag)) * 100) : null, vs = jrC != null && app != null ? app - jrC : null;
      if (ctx.jr && (vs === null || Math.abs(vs) > 100)) verschillen.push({ naam, wat: `rente ${J}`, app_c: app, jaarrekening_c: jrC, verschil_c: vs });
      t2.push([naam, eur(app), betaald === null ? '' : eur(betaald), m ? m.p.post : (ctx.jr ? 'geen post gevonden' : ''), jrC != null ? eur(jrC) : '', vs === null ? '' : eur(vs)]);
    };
    for (const g of groepen.values()) {
      if (g.length > 1 && ctx.jr) {
        const m = zoek(g[0].L, rente, null, true, woorden(tegenVan(g[0].L).naam));
        if (m) { renteRij(`${g.map((r) => r.L.naam).join(', ')} (samen)`, som(g.map((r) => r.b.rente_c)), null, m); continue; }
      }
      for (const r of g) renteRij(r.L.naam, r.b.rente_c, r.b.betaald_c, ctx.jr ? zoek(r.L, rente, null, true) : null);
    }
    if (t2.length) md += `\n## Rente ${J}\n\n` + tabel(['Lening', 'App (berekend)', 'App (betaald volgens bank)', 'Post in de jaarrekening', 'Jaarrekening', 'Verschil'], t2);
    if (ctx.jr) {
      const zien = new Set();
      const los = balans.concat(rente).filter((p) => /^toel_/.test(p.sectie) && !gebruikt.has(p) && !zien.has(p.post + '|' + p.bedrag) && zien.add(p.post + '|' + p.bedrag));
      if (los.length) md += `\n## Posten in de jaarrekening zonder lening in de app\n\n` + tabel(['Post', 'Onderdeel', 'Pagina', 'Bedrag'], los.map((p) => [p.post, p.sectie, p.pagina || '', eur(Math.round(Number(p.bedrag) * 100))]));
      samenvatting.los = los.map((p) => ({ post: p.post, bedrag_c: Math.round(Number(p.bedrag) * 100) }));
    }
    md += `\n## Verschillenlijst\n\n` + (verschillen.length ? tabel(['Lening', 'Wat', 'App', 'Jaarrekening of schema', 'Verschil'], verschillen.map((x) => [x.naam, x.wat, eur(x.app_c), x.schema_c != null ? eur(x.schema_c) + ' (schema)' : x.jaarrekening_c != null ? eur(x.jaarrekening_c) : 'geen post', x.verschil_c === null ? '?' : eur(x.verschil_c)]))
      : (ctx.jr ? 'Geen verschillen groter dan € 1.\n' : 'Niet vast te stellen zonder de jaarrekening.\n'));
    md += `\nKoppeling met de jaarrekening: op de naam van de tegenpartij, de soort post en het bedrag (afgerond op hele euro's, zoals de jaarrekening); een post die een andere partij noemt, telt niet. Een verkeerde of ontbrekende koppeling staat hierboven; niets is weggepoetst.\n`;
    samenvatting.verschillen = verschillen; samenvatting.jaarrekening = !!ctx.jr;
  } else if (ctx.soort === 'aangifte') {
    titel = `Blad voor de aangifte privé ${J}`;
    md += kop(titel);
    const privé = (id) => PRIVE.has((partijen.get(id) || {}).positie);
    const ew = leningen.filter((L) => WONING.has(L.soort) && privé(L.nemer) && bestondIn(L) && !valutaNiet(L));
    md += `## Eigenwoningschuld per 31-12-${J}\n\n` + tabel(['Lening', 'Verstrekker', 'KvK', 'Schuld 31-12', 'Rente berekend', 'Rente betaald (bank)'], ew.map((L) => {
      const b = beweging(L), g = partijen.get(L.gever) || {};
      return [L.naam, g.naam || '?', g.kvk || '', eur(b.s1.bedrag_c), eur(b.rente_c), b.betaald_c === null ? (b.betaald_niet ? `? (${b.betaald_niet})` : 'geen bankgegevens') : eur(b.betaald_c)];
    }));
    niet.push(`Eigenwoningschuld: of een lening van je eigen bv als eigenwoningschuld telt (aflossingseis, renteaftrek) beslist de boekhouder (niet zeker; bron: ${BRON_EW}).`);
    const peil = V0;
    const b3 = leningen.filter((L) => !WONING.has(L.soort) && (privé(L.gever) || privé(L.nemer)) && !(privé(L.gever) && privé(L.nemer)) && !L.in_lening);
    const b3r = b3.map((L) => ({ L, s: saldoOp(L, peil), kant: privé(L.gever) ? 'vordering' : 'schuld' })).filter((r) => r.s.bedrag_c !== 0);
    md += `\n## Box 3 per 1-1-${J} (stand 31-12-${J - 1})\n\n` + tabel(['Lening', 'Tegenpartij', 'Soort', 'Bedrag', 'Valuta'], b3r.map((r) => [r.L.naam, naamVan(r.kant === 'vordering' ? r.L.nemer : r.L.gever),
      r.kant === 'vordering' ? 'vordering (bezitting)' : 'schuld', eur(r.s.bedrag_c), r.L.valuta || 'EUR']));
    const onb = [];
    const bekend = (rijen, f) => rijen.reduce((a, r) => { const x = f(r); if (x === null || x === undefined) { onb.push(r.L.naam); return a; } return a + x; }, 0);
    const sv = bekend(b3r.filter((r) => r.kant === 'vordering' && !valutaNiet(r.L)), (r) => r.s.bedrag_c), ss = bekend(b3r.filter((r) => r.kant === 'schuld' && !valutaNiet(r.L)), (r) => r.s.bedrag_c);
    md += '\n' + tabel(['Totaal box 3 (euro)', 'Bedrag'], [['Vorderingen', eur(sv)], ['Schulden', eur(ss)]]);
    if (onb.length) md += `\nNiet in de totalen, want de stand per 1-1-${J} is onbekend: ${Array.from(new Set(onb)).join(', ')}.\n`;
    onb.length = 0;
    niet.push(`Box 3: de vorderingen en schulden staan hier op de stand van de app per 1-1-${J}; de schuldendrempel en wat er precies in box 3 hoort beslist de boekhouder (niet zeker; bron: ${BRON_BOX3}).`);
    const bvSchuld = leningen.filter((L) => privé(L.nemer) && BV.has((partijen.get(L.gever) || {}).positie) && !valutaNiet(L) && bestondIn(L) && !L.in_lening);
    const ex = bvSchuld.map((L) => ({ L, s: saldoOp(L, E) }));
    const exZonder = bekend(ex.filter((r) => !WONING.has(r.L.soort)), (r) => r.s.bedrag_c), exMet = exZonder + bekend(ex.filter((r) => WONING.has(r.L.soort)), (r) => r.s.bedrag_c);
    const exOnb = Array.from(new Set(onb));
    const norm = H.normOp(ctx.N, 'vast:excessief', `${J}-12`) || H.normOp(ctx.N, 'vast:excessief', `${Math.max(J, Number(dag.slice(0, 4)))}-12`);
    const normJaar = norm && norm.maand ? Number(String(norm.maand).slice(0, 4)) : null;
    md += `\n## Schuld aan je eigen bv per 31-12-${J}\n\n` + tabel(['Lening', 'Bv', 'Soort', 'Schuld 31-12'], ex.map((r) => [r.L.naam, naamVan(r.L.gever), r.L.soort, eur(r.s.bedrag_c)]));
    md += '\n' + tabel(['Toets excessief lenen', 'Bedrag'], [['Totaal zonder eigenwoningschuld', eur(exZonder)], ['Totaal met eigenwoningschuld', eur(exMet)],
      ['Grens', norm && isFinite(Number(norm.waarde)) ? eur(Number(norm.waarde)) + (normJaar && normJaar > J ? ` (de app kent de grens vanaf ${normJaar}; voor ${J} niet zeker)` : '') : '?'],
      ['Uitkomst', !norm || !isFinite(Number(norm.waarde)) ? 'niet vast te stellen (geen grens)' : exZonder > Number(norm.waarde) ? 'boven de grens' : exOnb.length ? 'onder de grens, zonder de onbekende' : 'onder de grens']]);
    if (exOnb.length) md += `\nNiet in de totalen, want de stand per 31-12-${J} is onbekend: ${exOnb.join(', ')}.\n`;
    niet.push(`Excessief lenen: eigenwoningschulden tellen onder voorwaarden niet mee; de grens geldt per bv-aandeelhouder samen met je partner (niet zeker; bron: ${norm && norm.bron ? norm.bron : 'norm in de app'}).`);
    samenvatting.eigenwoningschuld_c = som(ew.map((L) => beweging(L).s1.bedrag_c)); samenvatting.onbekend = exOnb; samenvatting.box3 = { vorderingen_c: sv, schulden_c: ss };
    samenvatting.excessief = { zonder_ew_c: exZonder, met_ew_c: exMet, grens_c: norm && isFinite(Number(norm.waarde)) ? Number(norm.waarde) : null };
  } else if (ctx.soort === 'saldo') {
    const eigen = (id) => (partijen.get(id) || {}).soort === 'eigen';
    const lijst = (ctx.lening ? leningen.filter((L) => L.id === ctx.lening) : leningen.filter((L) => kantIn(L) && bestondIn(L) && !L.in_lening && saldoOp(L, E).bedrag_c !== 0)).filter((L) => eigen(L.gever) && eigen(L.nemer));
    titel = ctx.lening && lijst[0] ? `Saldobevestiging ${lijst[0].naam} ${J}` : `Saldobevestigingen ${eigenNaam} ${J}`;
    md += kop(titel);
    if (!lijst.length) md += `Geen lening tussen twee eigen partijen${ctx.lening ? '' : ` voor ${eigenNaam}`} in ${J}.\n`;
    const overzicht = [];
    lijst.forEach((L, i) => {
      const s = saldoOp(L, E), g = partijen.get(L.gever) || {}, n = partijen.get(L.nemer) || {};
      overzicht.push([L.naam, g.naam, n.naam, eur(s.bedrag_c)]);
      md += `${i ? '\n---\n\n' : ''}## Saldobevestiging ${L.naam}${L.kenmerk ? ` (${L.kenmerk})` : ''}\n\n`;
      if (s.bedrag_c === null) { md += `Het saldo per 31-12-${J} is in de app onbekend; deze lening kan nog niet ter bevestiging.\n`; return; }
      md += `De ondergetekenden verklaren dat per **31-12-${J}** de ${L.soort === 'rekening-courant' ? 'rekening-courant' : 'lening'} van **${g.naam}** (gever${g.kvk ? `, KvK ${g.kvk}` : ''}) aan **${n.naam}** (nemer${n.kvk ? `, KvK ${n.kvk}` : ''}) een saldo heeft van **${eur(s.bedrag_c)}**, ten gunste van ${g.naam}.\n\n`;
      md += `Herkomst van dit saldo in de app: ${s.soort === 'schema' ? 'volgens het aflossingsschema' : s.bron || s.soort}${s.zeker === false ? ' (niet zeker)' : ''}. Rente over ${J} die nog niet is betaald, zit er niet in.\n\n`;
      md += tabel(['Namens', 'Naam', 'Datum', 'Handtekening'], [[`gever: ${g.naam}`, '', '', ''], [`nemer: ${n.naam}`, '', '', '']]);
    });
    if (overzicht.length > 1) md += `\n---\n\n## Samen\n\n` + tabel(['Lening', 'Gever', 'Nemer', 'Saldo 31-12'], overzicht);
    samenvatting.bevestigingen = lijst.length;
  }
  if (niet.length) md += `\n## Niet zeker\n\n` + Array.from(new Set(niet)).map((x) => `- ${x}`).join('\n') + '\n';
  return { titel, naam: `HoldingLener - ${titel}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120), md, samenvatting };
}

module.exports = { maak, RAPPORTEN, FIN_ENT, eur };
