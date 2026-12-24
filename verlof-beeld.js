'use strict';
// ── verlof.tolgaarde.nl, het beeld (wv5067, David 24-12-2026: "Aurore is dus leidend, de pagina hoeft alleen wéér te geven") ──
// WAAROM. De site heeft geen ingang naar de pod: de pod zet één kant-en-klaar beeld klaar en de Worker geeft het door. Alles wat de site toont komt hier vandaan.
// HOE. beeld() leest het grootboek (verlof.sqlite) en bouwt het object veld voor veld op volgens de afspraak beeld.md; mag() gooit bij elk veld dat daar niet in staat, dus
// salaris, BSN, geboortedatum, reden of een Nmbrs-id kan er niet per ongeluk in komen. openLijst() is de ene bron voor "niet teruggezien in Aurore": site, /smal/verlof en A4.
// Zuiver: geen netwerk, geen klok, geen log. Datums 'jjjj-mm-dd', uren in honderdsten, index i = dagen na 1 januari van dit jaar (bij een open regel van net vóór de jaarwisseling onder nul).
const crypto = require('crypto');
const V = require('./verlof.js');
const { plus, weekdag, jaarVan, feest } = V;
let R = null;   // ruilingen van werkdagen; ontbreekt de module, dan staan er alleen verlofverzoeken
try { R = require('./verlof-ruil.js'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }

const wieIs = (wie, personen, config) => require('./verlof-berichten.js').wieIs(wie, personen, config);
const TERUG = 60, SPELING = 100;   // dagen terug; Cynthia rekent soms 8 waar het rooster 8,5 zegt: tot 1 uur verschil telt als gedekt
const BRON = { whatsapp: 'WhatsApp', teams: 'Teams', mail: 'mail', rooster: 'artsenrooster' };
const bronSleutel = (b) => { const k = String(b || '').toLowerCase(); return k === 'artsenrooster' ? 'rooster' : k; };
const GROEPEN = [['assistent', 'Assistenten'], ['poh', 'POH'], ['pa', 'PA i.o.'], ['huisarts', 'Huisartsen'], ['praktijkmanager', 'Praktijkmanager']].map(([id, naam]) => ({ id, naam }));
const SOORT = { wettelijk: 'vakantie', bovenwettelijk: 'vakantie', overuren: 'overuren', plb: 'PLB', ouderschap: 'ouderschapsverlof', zwangerschap: 'zwangerschapsverlof', overig: 'overig verlof' };
const dagenVan = (van, tot) => { const l = []; for (let d = van, i = 0; d <= tot && i < 800; d = plus(d, 1), i++) l.push(d); return l; };
const kort = (naam) => String(naam).split(' ')[0];
const bord = (naam) => { const [voor, ...rest] = String(naam).split(' '); return [voor, rest.join(' ').split('-')[0].trim()].filter(Boolean).join(' '); };   // "Irene Kamphorst-van der Meyde" → "Irene Kamphorst"
const kenmerk = (...l) => crypto.createHash('sha256').update(l.join('|')).digest('hex').slice(0, 16);

// ── twijfel: vaste, korte zinnen; nooit een naam of een stuk uit een bericht ──
const TWIJFEL = [[/een voorkeur/, 'een voorkeur, nog niet vast'], [/niet duidelijk of dit een verzoek/, 'niet duidelijk of dit een verzoek is'], [/genoemd door/, 'genoemd door een collega'], [/"tot" of "tot en met"/, 'de laatste dag is niet duidelijk'],
  [/datums (?:staan|zijn)|reeks is niet/, 'de datums zijn niet zeker'], [/lag al in het verleden/, 'achteraf gemeld'], [/halve of een hele|halve dagen|aantal uren/, 'het aantal uren is niet duidelijk'], [/mogelijk goedgekeurd/, 'misschien al goedgekeurd'],
  [/mogelijk afgewezen/, 'misschien afgewezen'], [/mogelijk geruild/, 'misschien geruild'], [/overlapt met/, 'er is nog een verzoek in die dagen'], [/niet doorgaat/, 'gaat misschien niet door'], [/staat niet in het artsenrooster/, 'staat niet in het artsenrooster, geen verzoek gevonden']];
function twijfelZin(tekst) {
  const t = String(tekst || ''), zonder = t.replace(/genoemd door [^;]*/g, 'genoemd door'), uit = TWIJFEL.filter(([re]) => re.test(zonder)).map((x) => x[1]).slice(0, 3);
  return uit.join(', ') || 'niet zeker';
}

// ── artsenrooster: een titel ("AL", "MU 9-17u", "SvH tot 13u", "Charlotte Verbeek VANAF 9u") → { code | naam, deel, half } of null (geen arts) ──
function titelLees(titel) {
  const t = String(titel || '').replace(/\s+/g, ' ').trim();
  if (!t || /^(?:co-?assistent|PG)\b/i.test(t)) return null;
  const m = /^(.*?)\s*(?:\b(vanaf|tot|halve dag)\b.*|\d{1,2}(?:[:.]\d{2})?\s*[-–].*)?$/i.exec(t), wie = (m && m[1] || t).trim(), staart = t.slice(wie.length);
  const van = /vanaf\s*(\d{1,2})/i.exec(staart), tot = /tot\s*(\d{1,2})/i.exec(staart), reeks = /(\d{1,2})(?:[:.]\d{2})?\s*[-–]\s*(\d{1,2})/.exec(staart);
  const a = Number((reeks || van || [])[1]) || 0, b = Number(reeks ? reeks[2] : tot ? tot[1] : 24), half = /halve dag/i.test(staart), deel = half ? 'dag' : a >= 12 ? 'middag' : b <= 13 ? 'ochtend' : 'dag';
  return Object.assign(/^(?:[A-Z]{2,4}|[A-Z][a-z]{1,2}[A-Z])$/.test(wie) ? { code: wie } : { naam: wie.slice(0, 60) }, { deel, half: half || deel !== 'dag' });
}

// ── niet teruggezien in Aurore ──
const leeft = (r) => r.wat === 'opname' && !r.tegen && !r.terug_id && ['goedgekeurd', 'gevraagd', 'twijfel'].includes(r.status);
// Dichtgezet omdat Aurore die dagen had: hier opnieuw gerekend, want de dekking gaat in uren en Aurore kan het later weer schrappen.
const doorAurore = (r) => r.wat === 'opname' && !r.tegen && /^(?:dubbel met|deels in) (?:Nmbrs|Aurore)/.test(r.terug_zin || (r.status === 'dubbel' && r.status_zin) || '');
const auroreDagen = (r, p) => (r.uren ? V.verdeel(p, r.van, r.tot, -r.uren) : verzoekDagen(r, p));   // verlof zonder uren (zwangerschap): de werkdagen volgens het rooster
function aurorePerDag(rs, p) {   // dag → uren verlof in Aurore (goedgekeurd of aangevraagd)
  const m = new Map();
  rs.filter((r) => r.bron === 'nmbrs' && leeft(r)).forEach((r) => auroreDagen(r, p).forEach(([d, u]) => m.set(d, (m.get(d) || 0) + u)));
  return m;
}
function verzoekDagen(r, p) {   // uren per dag van een verzoek; een hele periode volgt het rooster precies, een deel wordt verdeeld
  const per = (q) => dagenVan(r.van, r.tot).filter((d) => V.inDienst(p, d)).map((d) => [d, Math.round(V.dagUren(q, d)[0] * 100)]).filter((x) => x[1] > 0), som = (l) => l.reduce((n, x) => n + x[1], 0);
  const vol = per(p), u = Math.abs(r.uren);
  if (vol.length && (!u || u >= som(vol) - 1 || (p.week1 && Math.abs(u - som(per(Object.assign({}, p, { week1: null })))) <= 1))) return vol;   // ook als er ooit met het gemiddelde van een om-de-weekrooster is gerekend
  return V.verdeel(p, r.van, r.tot, -u).map(([d, x]) => [d, -x]);
}
const ZEKER = { goedgekeurd: 0, gevraagd: 1, twijfel: 2, dubbel: 1 };
// d = { vandaag, fout? } → [{ id, soort, wie, van, tot, dagen: [[dag, uren]], erbij, met, deels, voorbij, bronnen: [{ bron, op }], twijfel, zelf: meldde de medewerker het zelf, aurore: staat die in Aurore, zinnen, genegeerd }]
function openLijst(db, d) {
  const stand = V.metaLees(db, 'stand', null), uit = [];
  if (!stand) return uit;
  const vanaf = plus(d.vandaag, -TERUG), opId = new Map(stand.personen.map((p) => [p.sleutel, p])), alle = V.regels(db), ar = V.metaLees(db, 'artsenrooster', null);
  const door = new Map(db.prepare("select regel from status where zin like '%genoemd door%'").all().map((x) => [x.regel, true]));   // door een ander gemeld, ook als de status daarna veranderde
  let ruil = [];
  try { ruil = R ? R.open(db, { personen: stand.personen, config: Object.assign({ personen: stand.personen }, stand.instel || {}), vandaag: d.vandaag, rooster: ar ? ar.dagen : null }) : []; } catch (e) { if (d.fout) d.fout(e); }
  ruil.filter((x) => opId.has(x.wie)).forEach((x) => uit.push({ id: x.id, soort: 'ruil', wie: x.wie, van: x.van, tot: x.tot, dagen: x.dagen, erbij: x.erbij || [], met: opId.has(x.met) ? x.met : null, deels: false, voorbij: x.tot < d.vandaag,
    bronnen: x.bronnen.map((b) => ({ bron: bronSleutel(b.bron), op: b.op })), twijfel: x.twijfel || null, zelf: (x.zinnen || []).some((z) => wieIs(z.wie, stand.personen, stand.instel) === x.wie), zinnen: x.zinnen || [] }));
  stand.personen.forEach((p) => {
    const rs = alle.filter((r) => r.persoon === p.sleutel), heeft = aurorePerDag(rs, p), geruild = new Set([].concat(...uit.filter((x) => x.wie === p.sleutel).map((x) => x.dagen.map((y) => y[0])))), mijn = [];
    const kan = rs.filter((r) => BRON[r.bron] && (leeft(r) || doorAurore(r)) && !rs.some((o) => o.id < r.id && o.ref === r.ref && o.bron === r.bron && doorAurore(o) && o.van <= r.van && o.tot >= r.tot));   // de rest van een oude splitsing hoort bij het hele verzoek
    kan.sort((a, b) => (a.bron === 'rooster') - (b.bron === 'rooster') || ZEKER[a.status] - ZEKER[b.status] || b.id - a.id).forEach((r) => {
      const dagen = verzoekDagen(r, p), rest = dagen.map(([dag, u]) => [dag, u - Math.max(0, heeft.get(dag) || 0)]).filter((x) => x[1] > SPELING && !geruild.has(x[0]));
      const bron = { bron: r.bron, op: r.bron_op || r.gemaakt_op.slice(0, 10) }, deels = dagen.some((x) => heeft.get(x[0]) > 0);
      const zelf = r.bron !== 'rooster' && !door.get(r.id), zin = r.zin && r.bron !== 'rooster' ? [Object.assign({ zin: r.zin, wie: (/genoemd door (.+?), niet door/.exec(r.status_zin || '') || [])[1] || p.naam }, bron)] : [];
      const over = rest.filter(([dag]) => { const al = mijn.find((x) => x.dagen.some((y) => y[0] === dag)); if (al && !al.bronnen.some((b) => b.bron === bron.bron && b.op === bron.op)) { al.bronnen.push(bron); al.zinnen.push(...zin); al.zelf = al.zelf || zelf; } return !al; });   // zelfde dagen: één regel, de zekerste
      if (!over.length || over[over.length - 1][0] < vanaf) return;
      const heel = over.length === dagen.length;
      mijn.push({ id: kenmerk('verlof', p.sleutel, r.van, r.tot), soort: 'verlof', wie: p.sleutel, van: heel ? r.van : over[0][0], tot: heel ? r.tot : over[over.length - 1][0], dagen: over, erbij: [], met: null, deels, voorbij: (heel ? r.tot : over[over.length - 1][0]) < d.vandaag,
        bronnen: [bron], twijfel: r.status === 'twijfel' ? twijfelZin(r.status_zin) : null, zelf, zinnen: zin, potje: r.soort });
    });
    uit.push(...mijn);
  });
  const neg = new Map(db.prepare('select id, aan from negeer order by nr').all().map((x) => [x.id, x.aan === 1]));
  uit.forEach((x) => { const p = opId.get(x.wie); x.genegeerd = neg.get(x.id) === true; x.aurore = !!p.nmbrs_id && !p.niet_in_nmbrs; });
  return uit.sort((a, b) => (a.van < b.van ? -1 : a.van > b.van ? 1 : a.wie < b.wie ? -1 : 1));
}

// ── per medewerker ──
function weekRooster(p, van, tot) {   // de vaste roosters in de periode, nieuwste laatst
  const uit = [], rij = (w) => [0, 1, 2, 3, 4, 5, 6].map((i) => Math.round((Number((w || [])[i]) || 0) * 100));
  let vorig = '';
  dagenVan(van, tot).forEach((d) => {
    if (!V.inDienst(p, d)) return;
    const r = V.roosterOp(p, d); if (!r) return;
    const a = rij(r.w1), b = rij(r.w2 || r.w1), weken = a.join() === b.join() ? [a] : [a, b], k = JSON.stringify(weken);
    if (k === vorig) return;
    if (uit.length) uit[uit.length - 1].tot = plus(d, -1);
    uit.push(Object.assign({ van: d, tot: null, weken }, weken.length > 1 && p.week1 ? { anker: p.week1 } : {})); vorig = k;
  });
  return uit;
}
function jaarBeeld(rs, p, jaar, vandaag) {
  const nul = { erbij: 0, op: 0, over: 0 };
  if (!dienstIn(p, jaar)) return { recht: 0, opgenomen: 0, gepland: 0, over: 0, plb: null, overuren: nul, uitleg: 'Niet in dienst in ' + jaar + '.' };
  const st = V.jaarStand(rs, p, jaar, vandaag), v = V.rijVan(p, st), rec = V.rechtBereken(p, jaar), o = st.overuren, plb = p.cao === 'hidha' ? null : st.plb;
  const recht = v.recht || (rec ? rec.wettelijk + rec.bovenwettelijk : null), extra = recht === null ? 0 : recht - v.recht, over = recht === null ? null : v.over + extra;   // vóór 2027 en ver vooruit staat het recht niet in het grootboek: hier berekend
  const plbRecht = plb && rec ? plb.recht || rec.plb : 0;
  return { recht, opgenomen: v.opgenomen, gepland: v.gepland, over, plb: plb && rec ? { recht: plbRecht, over: plb.over + plbRecht - plb.recht } : null, overuren: { erbij: o.erbij + o.begin + o.correctie, op: o.opgenomen + o.gepland, over: o.over },
    uitleg: recht === null ? 'De cao is nog niet bekend; er is geen recht berekend.' : 'Berekend uit cao en rooster, ' + (v.begin ? 'met de' : 'zonder') + ' rest uit ' + (jaar - 1) + '; Aurore houdt geen saldo bij.' };
}
const dienstIn = (p, j) => p.dienst.some((x) => x.van <= j + '-12-31' && (!x.tot || x.tot >= j + '-01-01'));

// ── het beeld. d = { vandaag, nu: ISO, fout? } → { beeld, zinnen } ──
function beeld(db, d) {
  const stand = V.metaLees(db, 'stand', null);
  if (!stand) throw new V.Fout(409, 'er is nog geen stand uit Aurore');
  const inst = stand.instel || {}, j = jaarVan(d.vandaag), van = j + '-01-01', tot = (j + 1) + '-12-31', dagen = dagenVan(van, tot), n = dagen.length, ix = new Map(dagen.map((x, i) => [x, i]));
  const ar = V.metaLees(db, 'artsenrooster', null) || { op: null, dagen: {}, zoekt: {} }, gevuld = Object.keys(ar.dagen).filter((x) => ar.dagen[x].length && ix.has(x)).sort(), alle = V.regels(db);
  const lijst = openLijst(db, d), geruild = new Set([].concat(...lijst.filter((x) => x.soort === 'ruil').map((x) => x.dagen.map((y) => x.wie + '|' + y[0])))), perCode = new Map(Object.entries(inst.initialen || {}).map(([s, c]) => [c, s])), opId = new Map(stand.personen.map((p) => [p.sleutel, p]));
  // artsenrooster: wie in loondienst is volgt zijn eigen regel, de rest komt bij `buiten`
  const er = new Map(), vast = inst.buiten_vast || {}, buiten = new Map(Object.values(vast).map((x) => [x, {}]));
  gevuld.filter((dag) => !feest(dag)).forEach((dag) => ar.dagen[dag].forEach((t) => {
    const x = titelLees(t); if (!x) return;
    const p = opId.get(perCode.get(x.code));
    if (p && V.inDienst(p, dag)) { er.set(p.sleutel + '|' + dag, x); return; }
    const naam = p ? p.naam : x.naam || vast[x.code] || x.code, y = buiten.get(naam) || {};
    y[dag] = y[dag] && y[dag] !== x.deel ? 'dag' : x.deel; buiten.set(naam, y);
  }));
  const mensen = stand.personen.concat(stand.eruit || []).filter((p) => dienstIn(p, j) || dienstIn(p, j + 1)).map((p) => {   // eruit = dit jaar uit dienst: niet in het grootboek, wel op het bord
    const nietin = [], rs = p.regels || alle.filter((r) => r.persoon === p.sleutel), heeft = aurorePerDag(rs, p), arts = !!(inst.initialen || {})[p.sleutel], gewoon = daglengte(p, d.vandaag);
    const werk = dagen.map((dag, i) => {
      if (!V.inDienst(p, dag) || feest(dag)) return 0;
      const vastU = Math.round(V.dagUren(p, dag)[0] * 100);
      if (!arts || !(ar.dagen[dag] || []).length) return vastU;
      const x = er.get(p.sleutel + '|' + dag), u = vastU || gewoon;
      if (!x) {   // niet in het artsenrooster: een ruil = 0; anders blijven de vaste uren staan en zegt nietin dat zij er niet in staat (tenzij Aurore verlof heeft)
        if (geruild.has(p.sleutel + '|' + dag)) return 0;
        if (vastU && !(heeft.get(dag) > 0)) nietin.push(i);
        return vastU;
      }
      return x.half && !(heeft.get(dag) > 0) ? Math.round(u / 2) : u;
    });
    const elders = {};
    (p.elders || []).forEach((e) => dagen.forEach((dag, i) => { if (werk[i] && dag >= e.van && (!e.tot || dag <= e.tot) && e.weekdagen.includes(weekdag(dag))) elders[i] = e.wat; }));
    const verlof = new Map(), erbij = [];
    rs.filter((r) => r.bron === 'nmbrs' && leeft(r) && r.tot >= van && r.van <= tot).forEach((r) => {
      const st = r.status === 'goedgekeurd' ? 'goedgekeurd' : 'aangevraagd', k = [r.van, r.tot, st, SOORT[r.soort]].join('|'), y = verlof.get(k) || { van: r.van, tot: r.tot, uren: 0, soort: SOORT[r.soort], per: new Map(), stand: st, ingevoerd: null };
      auroreDagen(r, p).forEach(([dag, u]) => { if (ix.has(dag)) y.per.set(ix.get(dag), (y.per.get(ix.get(dag)) || 0) + u); });
      y.uren -= r.uren; if (r.bron_op && (!y.ingevoerd || r.bron_op > y.ingevoerd)) y.ingevoerd = r.bron_op;
      verlof.set(k, y);
    });
    rs.filter((r) => r.wat === 'opbouw' && r.soort === 'overuren' && !r.tegen && !r.terug_id && V.telt(r) && r.tot >= van && r.tot <= tot).forEach((r) => erbij.push({ dag: r.tot, uren: r.uren, wat: 'overuren' }));
    const inPeriode = p.dienst.filter((x) => x.van <= tot && (!x.tot || x.tot >= van));
    return { id: p.sleutel, naam: p.naam, kort: kort(p.naam), bord: bord(p.naam), groep: GROEPEN.some((g) => g.id === p.groep) ? p.groep : p.cao === 'hidha' ? 'huisarts' : 'assistent', functie: p.functie || '',
      van: inPeriode[0].van > van ? inPeriode[0].van : null, tot: inPeriode[inPeriode.length - 1].tot || null, in_aurore: !!p.nmbrs_id && !p.niet_in_nmbrs, week: weekRooster(p, van, tot), werk, nietin, elders,
      verlof: [...verlof.values()].map((y) => ({ van: y.van, tot: y.tot, uren: y.uren, soort: y.soort, dagen: [...y.per].filter((x) => x[1]), stand: y.stand, ingevoerd: y.ingevoerd })).sort((a, b) => (a.van < b.van ? -1 : a.van > b.van ? 1 : 0)),
      erbij: erbij.sort((a, b) => (a.dag < b.dag ? -1 : 1)), jaren: { [j]: jaarBeeld(rs, p, j, d.vandaag), [j + 1]: jaarBeeld(rs, p, j + 1, d.vandaag) } };
  });
  const rang = (m) => GROEPEN.findIndex((g) => g.id === m.groep);
  mensen.sort((a, b) => rang(a) - rang(b) || a.kort.localeCompare(b.kort, 'nl'));
  const vastNamen = new Set(Object.values(vast)), op = (l) => l.map(([dag, u]) => [Math.round((Date.parse(dag) - Date.parse(van)) / 86400000), u]), feestO = {}, zinnen = {}, zoekt = {};
  [j, j + 1].forEach((y) => V.feestdagen(y).forEach((naam, dag) => { feestO[dag] = naam; }));
  Object.entries(ar.zoekt || {}).forEach(([dag, x]) => { if (ix.has(dag) && x > 0) zoekt[dag] = x; });
  lijst.forEach((x) => { if (x.zinnen.length) zinnen[x.id] = x.zinnen.map((z) => ({ zin: z.zin, wie: z.wie, bron: BRON[bronSleutel(z.bron)] || String(z.bron), op: z.op })); });
  const B = { v: 1, gemaakt_op: d.nu, aurore_op: stand.op, artsenrooster_op: ar.op || null, berichten_op: V.metaLees(db, 'bericht_op', null), vandaag: d.vandaag, van, tot, n, artsenrooster_tot: gevuld[gevuld.length - 1] || null, feest: feestO,
    vakanties: (inst.schoolvakanties || []).filter((x) => x.tot >= van && x.van <= tot).map((x) => ({ naam: x.naam, van: x.van, tot: x.tot })), groepen: GROEPEN, mensen,
    buiten: [...buiten].filter((x) => Object.keys(x[1]).length).sort((a, b) => vastNamen.has(b[0]) - vastNamen.has(a[0]) || a[0].localeCompare(b[0], 'nl')).map(([naam, dg]) => ({ naam, kort: kort(naam), dagen: dg })), zoekt,
    open: lijst.map((x) => Object.assign({ id: x.id, soort: x.soort, wie: x.wie, van: x.van, tot: x.tot, dagen: op(x.dagen), erbij: op(x.erbij), met: x.met, deels: x.deels, voorbij: x.voorbij, bronnen: x.bronnen.map((b) => ({ bron: BRON[b.bron] || 'artsenrooster', op: b.op })), twijfel: x.twijfel }, x.zelf ? { zelf: true } : {}, x.aurore ? {} : { aurore: false })) };
  mag(B);
  return { beeld: B, zinnen };
}
function daglengte(p, vandaag) {   // de meest voorkomende werkdag in het vaste rooster
  const r = V.roosterOp(p, vandaag > (p.dienst[0] || {}).van ? vandaag : (p.dienst[0] || {}).van) || {}, t = new Map();
  (r.w1 || []).concat(r.w2 || []).forEach((x) => { if (x > 0) t.set(x, (t.get(x) || 0) + 1); });
  return Math.round(((([...t].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]) || [8])[0]) * 100);
}

// ── de vaste lijst velden (beeld.md). 't' tekst · 'g' geheel getal · 'b' ja/nee · 'd' dag · '?' erachter = mag leeg, '~' = mag ontbreken; '*d' en '*g' = sleutel is een dag of een index ──
const DAGL = [['g', 'g?']], J = { recht: 'g?', opgenomen: 'g', gepland: 'g', over: 'g?', plb: { '?': 1, recht: 'g', over: 'g' }, overuren: { erbij: 'g', op: 'g', over: 'g' }, uitleg: 't' };
const VORM = { v: 'g', gemaakt_op: 't', aurore_op: 't', artsenrooster_op: 't?', berichten_op: 't?', vandaag: 'd', van: 'd', tot: 'd', n: 'g', artsenrooster_tot: 'd?', feest: { '*d': 't' }, vakanties: [{ naam: 't', van: 'd', tot: 'd' }], groepen: [{ id: 't', naam: 't' }],
  mensen: [{ id: 't', naam: 't', kort: 't', bord: 't', groep: 't', functie: 't', van: 'd?', tot: 'd?', in_aurore: 'b', week: [{ van: 'd', tot: 'd?', weken: [['g']], anker: 'd~' }], werk: ['g'], nietin: ['g'], elders: { '*g': 'elders' },
    verlof: [{ van: 'd', tot: 'd', uren: 'g', soort: 'soort', dagen: DAGL, stand: 'stand', ingevoerd: 'd?' }], erbij: [{ dag: 'd', uren: 'g', wat: 't' }], jaren: { '*g': J } }],
  buiten: [{ naam: 't', kort: 't', dagen: { '*d': 'deel' } }], zoekt: { '*d': 'g' },
  open: [{ id: 'id', soort: 'opensoort', wie: 't', van: 'd', tot: 'd', dagen: DAGL, erbij: DAGL, met: 't?', deels: 'b', voorbij: 'b', bronnen: [{ bron: 'bron', op: 'd' }], twijfel: 't?', zelf: 'b~', aurore: 'b~' }] };
const EEN_VAN = { elders: ['school', 'les', 'stage'], soort: [...new Set(Object.values(SOORT))], stand: ['goedgekeurd', 'aangevraagd'], deel: ['dag', 'ochtend', 'middag'], opensoort: ['verlof', 'ruil'], bron: Object.values(BRON) };
const PROEF = { t: (x) => typeof x === 'string' && x.length <= 200, g: Number.isInteger, b: (x) => typeof x === 'boolean', d: (x) => V.goed(x), id: (x) => /^[0-9a-f]{16}$/.test(x) };
function mag(x, vorm = VORM, pad = 'beeld') {
  const mis = (wat) => { throw new Error('verlof-beeld: ' + pad + ' ' + wat); };   // alleen de plek, nooit de waarde
  if (typeof vorm === 'string') {
    const k = vorm.replace(/[?~]$/, '');
    if (x === null && vorm.endsWith('?')) return x;
    if (!(EEN_VAN[k] ? EEN_VAN[k].includes(x) : PROEF[k](x))) mis('klopt niet');
  } else if (Array.isArray(vorm)) {
    if (!Array.isArray(x)) mis('is geen lijst');
    if (vorm.length > 1 && x.length !== vorm.length) mis('heeft een andere lengte');
    x.forEach((y, i) => mag(y, vorm.length > 1 ? vorm[i] : vorm[0], pad + '[]'));
  } else {
    if (x === null && vorm['?']) return x;
    if (!x || typeof x !== 'object' || Array.isArray(x)) mis('is geen object');
    Object.keys(x).forEach((k) => { const v = k !== '?' && k[0] !== '*' && Object.hasOwn(vorm, k) ? vorm[k] : vorm['*d'] && V.goed(k) ? vorm['*d'] : vorm['*g'] && /^\d{1,4}$/.test(k) ? vorm['*g'] : null; if (!v) mis('heeft een veld dat er niet in hoort: ' + k.slice(0, 30)); mag(x[k], v, pad + '.' + (k in vorm ? k : '*')); });
    Object.keys(vorm).forEach((k) => { if (k !== '?' && k[0] !== '*' && !(k in x) && !String(vorm[k]).endsWith('~')) mis('mist ' + k); });
  }
  return x;
}

module.exports = { beeld, mag, openLijst, titelLees, twijfelZin, kenmerk, BRON, GROEPEN };
