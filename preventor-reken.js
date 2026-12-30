'use strict';
/**
 * preventor-reken.js — OVIS Preventor stap 2: het rekenen achter het scherm en het gesprek (wv5316; ontwerp in de vault, zie preventor.js).
 * WAAROM. David wil zien hoe het met zijn balans gaat, zonder dat toeval een patroon wordt. Daarom vaste code zonder model: de afgelopen zeven dagen
 * tegen zijn eigen acht weken ervoor, en tien (met zijn dagscores veertien) vooraf vastgelegde vragen met drempels: 60 volledige dagen, 15 dagen per groep en een marge van 99,7 %
 * (99 % gaf met zeven vragen te vaak toeval: 8 % van 4000 ronden, wv5327; met tien vragen is 99,5 % te krap, wv5333).
 * Vergeleken wordt altijd binnen één apparaat en binnen dezelfde soort dag (werkdag met werkdag). Nooit "komt door", altijd "gaat samen met".
 * De twee vroegere lenzen van de skill health-pod (rooster en agenda naast het lijf, sinds 2025) staan hier ook, zodat er één antwoord is.
 * Zuiver rekenen: geen bestand, geen netwerk, geen klok. dagen = rijen van tabel dag, toon = rijen van tabel toon (preventor.js).
 * Stap 3 (wv5327): toon naar anderen (kanaal 'ander:…') staat overal apart van de toon naar Socev, met één zevende vraag: vallen ze op dezelfde dag?
 * Foto's (wv5333): eten en middelen als regel, strookrij en drie vragen (laat eten → slaap, laat eten → hrv, korte nacht → meer eten), vastgelegd op 29-12-2026
 * vóór de eerste foto. Alleen hele dagen tellen (preventor-voeding.js); een dag zonder of met te weinig foto's is onbekend, geen dag met weinig eten. Eiwit tegen
 * gewicht is bewust geen vraag: hij weegt zich te weinig, en gewicht van dag tot dag hangt aan zichzelf. Zolang er geen foto is, staat er niets van op het scherm.
 * Hoe was je dag (wv5421): zijn eigen vier tikken op de rit naar huis (preventor-gevoel.js, 1 tot en met 4) als regel, vier strookrijen en vier vragen, vastgelegd op 30-12-2026 vóór
 * de eerste tik: lange dag → moe, korte nacht → moe, spanning → slaap, spanning → hrv. Marge daar 99,8 %, zodat de veertien samen niet vaker toeval tonen. Zonder tikken staat er niets van.
 */
const gevoelM = require('./preventor-gevoel.js');
const SPORT_VANAF = '2026-10-21';   // pas vanaf hier zijn sport en stappen onderling te vergelijken
const LANG_VANAF = '2025-01-01';
const WEKEN = 8, MIN_DAGEN = 60, MIN_GROEP = 15, MIN_VAK = 5, LANGE_DAG = 12, Z995 = 2.807034, Z997 = 2.967738, Z998 = 3.090232, Z_ADVIES = 3.5;   // Z997: tien vragen tegelijk; Z995: tien vergelijkingen over langere tijd
// LANGE_DAG was 10 uur aanwezigheid; van huis tot huis is 12 uur ongeveer dezelfde groep dagen (14 tegen 12 van de 45, wv5353)
const DOOR_SOCEV = ['fout_socev', 'weigering', 'herhaling'];
const MND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

const plus = (dag, n) => new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const weekend = (dag) => [0, 6].includes(new Date(dag + 'T12:00:00Z').getUTCDay());
const datum = (d, jaar) => Number(d.slice(8)) + ' ' + MND[Number(d.slice(5, 7)) - 1] + (jaar ? ' ' + d.slice(0, 4) : '');
const som = (x) => x.reduce((a, b) => a + b, 0), gem = (x) => som(x) / x.length;
const variantie = (x) => { const m = gem(x); return som(x.map((v) => (v - m) ** 2)) / (x.length - 1); };
const mediaan = (x) => { const s = x.slice().sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const nl = (n, dec) => n.toLocaleString('nl-NL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const meervoud = (n, een, meer) => n + ' ' + (n === 1 ? een : meer);

// ── vergelijken ──
/* kwantiel van de t-verdeling bij normale grens z (Cornish-Fisher) */
const tq = (z, df) => z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2) + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3);
/* punten [{ groep: true|false, vak, w }] → verschil (true min false) binnen elk vak (Welch), gewogen samengenomen. De marge neemt de t-grens van het
   kleinste vak (voorzichtig). Een vak met minder dan 5 dagen in een van beide groepen telt niet mee. */
function vergelijk(punten, z) {
  const vak = new Map();
  punten.forEach((p) => { if (!vak.has(p.vak)) vak.set(p.vak, [[], []]); vak.get(p.vak)[p.groep ? 0 : 1].push(p.w); });
  const delen = [];
  let a = 0, b = 0;
  vak.forEach(([x, y]) => {
    if (x.length < MIN_VAK || y.length < MIN_VAK) return;
    const vx = variantie(x) / x.length, vy = variantie(y) / y.length, v = vx + vy;
    if (!(v > 0)) return;
    delen.push({ d: gem(x) - gem(y), v, df: v ** 2 / (vx ** 2 / (x.length - 1) + vy ** 2 / (y.length - 1)) }); a += x.length; b += y.length;
  });
  if (!delen.length) return { a, b, verschil: null, marge: null, duidelijk: false };
  const w = som(delen.map((d) => 1 / d.v)), verschil = som(delen.map((d) => d.d / d.v)) / w, marge = tq(z, Math.min(...delen.map((d) => d.df))) * Math.sqrt(1 / w);
  return { a, b, verschil, marge, duidelijk: Math.abs(verschil) > marge };
}

// ── gegevens op een rij ──
const telt = (t) => (t.oordeel_david === 'geen' ? 0 : t.oordeel_david === 'irritatie' ? Math.max(2, t.score || 0) : t.score || 0);   // Davids oordeel gaat boven de lezing
const doorSocev = (t) => DOOR_SOCEV.includes(t.aanleiding) && t.gericht === 'socev';
const isAnder = (x) => String(x.kanaal || '').startsWith('ander:');
function klaarzetten(dagen, alles, heel, voeding, gevoel) {
  const toon = alles.filter((x) => !isAnder(x)), a = new Map();
  const d = new Map();
  dagen.forEach((r) => {
    const lijf = JSON.parse(r.lijf || '{}'), sport = JSON.parse(r.sport || '{}');
    d.set(r.datum, { datum: r.datum, volledig: r.volledig === 1, werkdag: r.werkdag === 1, uren: r.uit_uren == null ? r.werk_uren : r.uit_uren, uit: r.uit_uren == null ? null : [r.uit_van, r.uit_tot], van: r.werk_van, tot: r.werk_tot, weg: JSON.parse(r.weg || '[]'), rooster: r.rooster, afspraken: r.afspraken,
      slaap: lijf.slaapduur || {}, hrv: lijf.hrv || {}, hart: lijf.rusthartslag || {}, gewicht: Object.values(lijf.gewicht || {})[0], stappen: sport.stappen == null ? null : sport.stappen, zone: sport.zoneminuten == null ? null : sport.zoneminuten,
      wat: sport.trainingsduur ? sport.trainingsduur.wat : '', sport: sport.trainingsduur ? sport.trainingsduur.min : sport.stappen == null ? null : 0 });   // stappen maar geen training = niet gesport; geen van beide = niet bekend
  });
  // één meting per dag, van het apparaat met de meeste dagen: twee horloges op één dag zijn geen twee dagen
  ['slaap', 'hrv', 'hart'].forEach((s) => { const n = {}; d.forEach((x) => Object.keys(x[s]).forEach((k) => { n[k] = (n[k] || 0) + 1; })); d.forEach((x) => { const k = Object.keys(x[s]).sort((a, b) => n[b] - n[a] || (a < b ? -1 : 1))[0]; x.een = x.een || {}; x.een[s] = k ? [[k, x[s][k]]] : []; }); });
  const t = new Map(), begin = toon.filter((x) => (x.kanaal || 'hoofd') === 'hoofd').reduce((m, x) => (!m || x.datum < m ? x.datum : m), null);
  toon.forEach((x) => { if (!t.has(x.datum)) t.set(x.datum, []); t.get(x.datum).push(x); });
  alles.filter(isAnder).forEach((x) => { if (!a.has(x.datum)) a.set(x.datum, []); a.get(x.datum).push(x); });
  return { d, t, begin, a, heel, gevoel: gevoel || new Map(), eten: (voeding && voeding.eten) || new Map(), middel: (voeding && voeding.middel) || new Map(), middelen: (voeding && voeding.middelen) || [] };   // begin = vanaf hier is het hele gesprek bewaard; losse oudere berichten zeggen niets over een dag
}
/* irritatie op een dag: null = niet bekend (geen berichten, of nog niet alles gelezen) */
function toonDag(g, dag) {
  const l = g.t.get(dag);
  if (!l || !g.begin || dag < g.begin || l.some((x) => x.stand !== 'gelezen' && !x.oordeel_david)) return null;
  const m = l.filter((x) => telt(x) >= 2);
  return { berichten: l.length, momenten: m.length, zonderSocev: m.filter((x) => !doorSocev(x)).length, licht: l.filter((x) => telt(x) === 1).length };
}
/* hetzelfde naar anderen; null = geen berichten, nog niet alles gelezen, of mail of WhatsApp van die dag is nog niet binnen (heel = de dagen met beide) */
function anderDag(g, dag) {
  const l = g.a.get(dag);
  if (!l || (g.heel && !g.heel.has(dag)) || l.some((x) => x.stand !== 'gelezen' && !x.oordeel_david)) return null;
  return { berichten: l.length, momenten: l.filter((x) => telt(x) >= 2).length, licht: l.filter((x) => telt(x) === 1).length };
}
const heleDag = (g, dag) => { const e = g.eten.get(dag); return e && e.heel ? e : null; };   // null = niet bekend
const klok = (min) => { const m = Math.round(min) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const kcalRond = (v) => (Math.abs(v) < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 50) * 50);   // zoals rondKcal in preventor-lees.js
/* het apparaat met de meeste metingen in de periode: een week vergelijken over twee apparaten heen zegt niets */
function hoofdapparaat(g, soort, van, tot) {
  const n = {};
  for (let d = van; d <= tot; d = plus(d, 1)) Object.keys((g.d.get(d) || {})[soort] || {}).forEach((k) => { n[k] = (n[k] || 0) + 1; });
  return Object.keys(n).sort((a, b) => n[b] - n[a] || (a < b ? -1 : 1))[0] || null;
}

// ── de afgelopen zeven dagen tegen de acht weken ervoor ──
function week(g, tot) {
  const start = plus(tot, -7 * (WEKEN + 1) + 1), app = {};
  ['slaap', 'hrv', 'hart'].forEach((s) => { app[s] = hoofdapparaat(g, s, plus(tot, -6), tot) || hoofdapparaat(g, s, start, tot); });   // het apparaat van nu; na een wissel is er dan een paar weken geen gewoon
  const blok = (k) => Array.from({ length: 7 }, (_, i) => plus(tot, -7 * k - 6 + i));
  const reeks = (f, minimaal, van) => Array.from({ length: WEKEN + 1 }, (_, k) => {
    const b = blok(WEKEN - k);   // oudste eerst, de laatste is de week van nu
    if (van && b[0] < van) return null;
    const w = b.map((x) => f(g.d.get(x), x)).filter((x) => x != null);
    return w.length >= minimaal ? w : null;
  });
  const weeg = (weken, vloer) => {
    const nu = weken[WEKEN], oud = weken.slice(0, WEKEN).filter((x) => x != null);
    if (nu == null || oud.length < 4) return { nu, gewoon: null, stand: null, weken };
    const m = mediaan(oud), grens = Math.max(vloer, 1.4826 * mediaan(oud.map((x) => Math.abs(x - m))));   // de middelste week, en zijn gewone schommeling daaromheen: één uitschieter telt niet door
    return { nu, gewoon: m, stand: nu - m > grens ? 'meer' : m - nu > grens ? 'minder' : 'gewoon', weken };
  };
  const kaal = (r, f) => r.map((x) => (x ? f(x) : null));
  const uit = {}, dezeWeek = blok(0).map((x) => g.d.get(x)).filter(Boolean);
  uit.werk = weeg(kaal(reeks((d) => (d ? d.uren : null), 7), som), 3);
  uit.lang = weeg(kaal(reeks((d) => (d ? d.uren : null), 7), (x) => x.filter((u) => u >= LANGE_DAG).length), 1);
  uit.sport = weeg(kaal(reeks((d) => (d ? d.sport : null), 7, SPORT_VANAF), som), 20);
  uit.sportdagen = weeg(kaal(reeks((d) => (d ? d.sport : null), 7, SPORT_VANAF), (x) => x.filter((m) => m > 0).length), 1);
  uit.stappen = weeg(kaal(reeks((d) => (d ? d.stappen : null), 5, SPORT_VANAF), gem), 500);
  uit.slaap = weeg(kaal(reeks((d) => (d ? d.slaap[app.slaap] : null), 4), gem), 0.25);
  uit.hrv = weeg(kaal(reeks((d) => (d ? d.hrv[app.hrv] : null), 4), gem), 2);
  uit.hart = weeg(kaal(reeks((d) => (d ? d.hart[app.hart] : null), 4), gem), 1);
  uit.toon = weeg(kaal(reeks((d, x) => (g.begin && x >= g.begin ? (g.t.has(x) ? toonDag(g, x) : { momenten: 0 }) : null), 7), (x) => som(x.map((t) => t.momenten))), 1);
  // een som over minder dan zeven bekende dagen is geen week: hij staat er als deel, zonder oordeel
  [['werk', 'uren'], ['sport', 'sport']].forEach(([m, veld]) => { const x = dezeWeek.map((d) => d[veld]).filter((v) => v != null); if (uit[m].nu == null && x.length) uit[m].deel = { som: som(x), dagen: x.length }; });
  const t = blok(0).map((x) => toonDag(g, x)).filter(Boolean);
  uit.berichten = som(t.map((x) => x.berichten)); uit.momenten = som(t.map((x) => x.momenten)); uit.zonderSocev = som(t.map((x) => x.zonderSocev));
  uit.ongelezen = blok(0).filter((x) => g.t.has(x) && !toonDag(g, x) && g.begin && x >= g.begin).length;
  const an = blok(0).map((x) => anderDag(g, x)).filter(Boolean);
  uit.ander = an.length ? { dagen: an.length, berichten: som(an.map((x) => x.berichten)), momenten: som(an.map((x) => x.momenten)) } : null;
  uit.langste = dezeWeek.filter((d) => d.uren).sort((a, b) => b.uren - a.uren)[0] || null;
  uit.vrij = dezeWeek.filter((d) => d.volledig && !d.werkdag).length;
  uit.kort = { werk: dezeWeek.filter((d) => d.uren != null).length, onvolledig: dezeWeek.filter((d) => !d.volledig).length };
  uit.app = app;
  uit.eten = weeg(kaal(reeks((d, x) => (heleDag(g, x) || {}).kcal, 4), gem), 150);
  uit.eiwit = weeg(kaal(reeks((d, x) => (heleDag(g, x) || {}).eiwit, 4), gem), 10);
  uit.hele = blok(0).map((x) => heleDag(g, x)).filter(Boolean); uit.fotodagen = blok(0).filter((x) => g.eten.has(x)).length;
  uit.trouw = weeg(kaal(reeks((d, x) => { const m = g.middel.get(x); return m && m.gepland ? 100 * m.lijst.filter((y) => y.wat === 'ja').length / m.gepland : null; }, 1), gem), 1);
  uit.middel = blok(0).map((x) => g.middel.get(x)).filter(Boolean);
  uit.gewicht = Array.from(g.d.values()).filter((d) => d.gewicht != null && d.datum <= tot).sort((a, b) => (a.datum < b.datum ? 1 : -1))[0] || null;
  return uit;
}

/* eten en middelen: twee regels die er pas staan als er iets op een foto stond. Een gemiddelde gaat alleen over hele dagen, en hoeveel dat er zijn staat er altijd bij. */
function fotoRegels(w, g) {
  const uit = [], tien = (x) => (x == null ? null : Math.round(x * 100) / 100), n = w.hele.length, r = (id, naam, waarde, bij, m, details) => uit.push({ id, naam, waarde, stand: m.stand, bij, weken: m.weken.map(tien), gewoon: tien(m.gewoon), details });
  const gem1 = (k) => gem(w.hele.map((e) => e[k])), laatste = w.hele.map((e) => e.laatste).filter((x) => x != null), gewoon = (m, tekst) => (m.stand ? ' (gewoon ' + tekst + ')' : '');
  if (g.eten.size) r('voeding', 'Eten', n ? nl(kcalRond(gem1('kcal')), 0) + ' kcal' : 'niet bekend', n ? 'per dag, over ' + meervoud(n, 'hele dag', 'hele dagen') + (w.eten.stand ? ', ' + (w.eten.stand === 'gewoon' ? 'zoals gewoonlijk' : w.eten.stand + ' dan gewoon (' + nl(kcalRond(w.eten.gewoon), 0) + ')') : '') : w.fotodagen ? "foto's van " + meervoud(w.fotodagen, 'dag', 'dagen') + ', nog geen hele dag' : "geen foto's deze week", w.eten, [
    ...(n ? [['Ligt tussen', nl(kcalRond(gem1('laag')), 0) + ' en ' + nl(kcalRond(gem1('hoog')), 0) + ' kcal'], ['Eiwit per dag', nl(gem1('eiwit'), 0) + ' g' + gewoon(w.eiwit, w.eiwit.gewoon == null ? '' : nl(w.eiwit.gewoon, 0))]] : []),
    ...(laatste.length ? [['Laatste eten', 'gemiddeld ' + klok(gem(laatste))]] : []), ['Hele dagen', n + ' van de 7'], ...(w.gewicht ? [['Laatste gewicht', nl(w.gewicht.gewicht, 1) + ' kg, ' + datum(w.gewicht.datum, true)]] : [])]);
  if (g.middel.size && w.middel.length) {
    const per = new Map();
    w.middel.forEach((d) => d.lijst.forEach((m) => { const x = per.get(m.id) || { naam: m.naam, ja: 0, niet: 0, los: 0 }; x[m.wat]++; per.set(m.id, x); }));
    const l = Array.from(per.values()), vast = l.filter((x) => x.ja + x.niet), niet = som(l.map((x) => x.niet)), los = som(l.map((x) => x.los));
    r('middel', 'Middelen', vast.length ? (niet ? niet + ' keer niet' : 'elke dag') : los ? los + ' keer' : 'niets', vast.length ? meervoud(vast.length, 'vast middel', 'vaste middelen') : 'alleen als je het nodig hebt', w.trouw,
      l.length ? l.map((x) => { const dagen = x.ja + x.niet; return [x.naam, dagen ? (x.niet ? x.ja + ' van de ' + dagen + ' dagen' : dagen === 7 ? 'elke dag' : 'elke dag, sinds ' + meervoud(dagen, 'dag', 'dagen')) : meervoud(x.los, 'keer', 'keer')]; }) : [['Genomen', 'niets gemeld']]);
  }
  return uit;
}

/* zijn eigen tikken: hoe vaak wat, en hoe lang de dagen waren die hij lang vond (over de acht weken en deze) */
function gevoelRegel(g, tot) {
  if (!g.gevoel.size) return [];
  const van = (n) => Array.from({ length: n }, (_, i) => plus(tot, i - n + 1)), week7 = van(7).map((x) => g.gevoel.get(x)).filter(Boolean);
  const details = gevoelM.VRAGEN.map((q) => [q.kort, q.keuzes.map((k, i) => [k.toLowerCase(), week7.filter((w) => w[q.id] === i + 1).length]).filter(([, n]) => n).map(([k, n]) => n + ' keer ' + k).join(', ') || 'niet ingevuld']);
  const uren = (f) => van((WEKEN + 1) * 7).map((x) => [g.gevoel.get(x), g.d.get(x)]).filter(([w, d]) => w && w.lengte && f(w.lengte) && d && d.volledig && d.werkdag && d.uren != null).map(([, d]) => d.uren);
  [['Dagen die je lang of te lang vond', uren((l) => l >= 3)], ['Dagen die je kort of precies goed vond', uren((l) => l <= 2)]].forEach(([n, u]) => { if (u.length >= 3) details.push([n, 'gemiddeld ' + nl(gem(u), 1) + ' uur van huis (' + u.length + ' dagen)']); });
  return [{ id: 'gevoel', naam: 'Hoe je dag was', waarde: week7.length ? meervoud(week7.length, 'dag', 'dagen') : 'niets', stand: null, bij: 'zelf ingevuld op de rit naar huis', weken: Array(WEKEN + 1).fill(null), gewoon: null, details }];
}

const TEGEN = { meer: 'meer dan gewoon', minder: 'minder dan gewoon', gewoon: 'zoals gewoonlijk' };
function regelsVan(w) {
  const naast = (m, dec, eenheid) => (m.nu == null ? 'niet bekend' : nl(m.nu, dec) + eenheid + (m.gewoon == null ? '' : ' (gewoon ' + nl(m.gewoon, dec) + ')'));
  const r = (id, naam, m, waarde, stand, details) => ({ id, naam, waarde, stand: m.stand, bij: stand, weken: m.weken.map((x) => (x == null ? null : Math.round(x * 100) / 100)), gewoon: m.gewoon == null ? null : Math.round(m.gewoon * 100) / 100, details });
  const tegen = (m, dec, woorden) => (m.deel ? 'gemeten op ' + m.deel.dagen + ' van de 7 dagen' : m.nu == null ? 'nog te weinig gemeten' : m.gewoon == null ? 'nog geen acht weken om mee te vergelijken' : m.stand === 'gewoon' ? 'zoals gewoonlijk' : (woorden || TEGEN)[m.stand] + ' (' + nl(m.gewoon, dec) + ')');
  const tel = (m, e) => (m.deel ? nl(m.deel.som, 0) + e : m.nu == null ? 'niet bekend' : nl(m.nu, 0) + e);
  return [
    r('werk', 'Van huis voor werk', w.werk, tel(w.werk, ' uur'), tegen(w.werk, 0), [
      ['Langste dag', w.langste ? nl(w.langste.uren, 1) + ' uur, ' + datum(w.langste.datum) : 'geen'], ['Dagen van ' + LANGE_DAG + ' uur of meer', naast(w.lang, 0, '')], ['Vrije dagen', String(w.vrij)],
      ...(w.kort.onvolledig ? [['Niet helemaal gemeten', meervoud(w.kort.onvolledig, 'dag', 'dagen')]] : [])]),
    r('sport', 'Sport', w.sport, tel(w.sport, ' min'), tegen(w.sport, 0), [['Dagen met training', naast(w.sportdagen, 0, '')], ['Stappen per dag', naast(w.stappen, 0, '')]]),
    r('slaap', 'Slaap', w.slaap, w.slaap.nu == null ? 'niet bekend' : nl(w.slaap.nu, 1) + ' uur', tegen(w.slaap, 1, { meer: 'langer dan gewoon', minder: 'korter dan gewoon' }), [['Herstel in de nacht (hrv)', naast(w.hrv, 0, ' ms')], ['Rusthartslag', naast(w.hart, 0, '')], ['Gemeten met', w.app.slaap || 'niets']]),
    r('toon', 'Irritatie', w.toon, w.toon.nu == null && !w.momenten ? 'niet bekend' : meervoud(w.momenten, 'keer', 'keer'), w.ongelezen ? 'nog niet alles gelezen' : w.toon.gewoon == null && w.toon.nu != null ? 'in ' + meervoud(w.berichten, 'bericht', 'berichten') : tegen(w.toon, 0), [
      ['Berichten aan Socev', String(w.berichten)], ...(w.momenten ? [['Na iets van Socev', w.momenten - w.zonderSocev + ' van de ' + w.momenten]] : []), ...(w.ander ? [['Naar anderen', meervoud(w.ander.momenten, 'keer', 'keer') + ' in ' + meervoud(w.ander.berichten, 'bericht', 'berichten')]] : []), ...(w.ongelezen ? [['Nog niet gelezen', meervoud(w.ongelezen, 'dag', 'dagen')]] : [])]),
  ];
}
/* de week in één zin: eerst wat afwijkt van zijn eigen gewoon; wijkt er niets af, dan zegt hij dat */
function zinVan(w) {
  const l = [];
  if (w.werk.stand === 'meer' || w.werk.stand === 'minder') l.push('was je ' + (w.werk.stand === 'meer' ? 'langer' : 'korter') + ' van huis voor je werk dan gewoon (' + nl(w.werk.nu, 0) + ' tegen ' + nl(w.werk.gewoon, 0) + ' uur)');
  if (w.slaap.stand === 'meer' || w.slaap.stand === 'minder') l.push('sliep je ' + (w.slaap.stand === 'meer' ? 'langer' : 'korter') + ' (' + nl(w.slaap.nu, 1) + ' tegen ' + nl(w.slaap.gewoon, 1) + ' uur)');
  if (w.sport.stand === 'meer' || w.sport.stand === 'minder') l.push('sportte je ' + w.sport.stand + ' (' + nl(w.sport.nu, 0) + ' tegen ' + nl(w.sport.gewoon, 0) + ' minuten)');
  if (w.toon.nu != null && w.momenten) l.push('klonk er ' + meervoud(w.momenten, 'keer', 'keer') + ' irritatie door');
  const en = (x) => (x.length > 1 ? x.slice(0, -1).join(', ') + ' en ' + x[x.length - 1] : x[0]);
  const heel = w.werk.nu != null && w.slaap.nu != null;
  const afwijkt = [w.werk, w.slaap, w.sport].some((m) => m.stand === 'meer' || m.stand === 'minder');
  if (!afwijkt && heel) return (w.werk.stand && w.slaap.stand ? 'Een gewone week: ' : 'De afgelopen zeven dagen: ') + nl(w.werk.nu, 0) + ' uur van huis voor je werk en ' + nl(w.slaap.nu, 1) + ' uur slaap per nacht' + (w.momenten ? ', met ' + meervoud(w.momenten, 'keer', 'keer') + ' irritatie.' : '.');
  return l.length ? 'De afgelopen zeven dagen ' + en(l) + '.' : 'Er is nog te weinig gemeten om iets over deze week te zeggen.';
}

// ── de dagstrook ──
function strook(g, tot) {
  const dagen = Array.from({ length: WEKEN * 7 }, (_, i) => plus(tot, i - WEKEN * 7 + 1)), w = (f) => dagen.map((x) => { const d = g.d.get(x), v = d ? f(d) : null; return v == null ? null : v; });
  const t = dagen.map((x) => toonDag(g, x)), an = dagen.map((x) => anderDag(g, x));
  return { dagen, rijen: [
    { id: 'werk', naam: 'Van huis voor werk', eenheid: 'uur', dec: 1, vorm: 'staaf', waarden: w((d) => d.uren) },
    { id: 'slaap', naam: 'Slaap', eenheid: 'uur', dec: 1, vorm: 'staaf', waarden: w((d) => (d.een.slaap[0] || [])[1]) },
    { id: 'hrv', naam: 'Herstel (hrv)', eenheid: 'ms', dec: 0, vorm: 'lijn', waarden: w((d) => (d.een.hrv[0] || [])[1]) },
    { id: 'sport', naam: 'Sport', eenheid: 'min', dec: 0, vorm: 'staaf', waarden: w((d) => d.sport) },
    { id: 'toon', naam: 'Irritatie', eenheid: 'keer', dec: 0, vorm: 'stip', waarden: t.map((x) => (x ? x.momenten : null)), licht: t.map((x) => (x ? x.licht : null)), vanaf: g.begin },
    { id: 'ander', naam: 'Naar anderen', eenheid: 'keer', dec: 0, vorm: 'stip', waarden: an.map((x) => (x ? x.momenten : null)), licht: an.map((x) => (x ? x.licht : null)) },
    // licht = er zijn foto's, maar geen hele dag: dan staat er geen getal
    ...(g.eten.size ? [{ id: 'voeding', naam: 'Eten', eenheid: 'kcal', dec: 0, vorm: 'staaf', waarden: dagen.map((x) => { const e = heleDag(g, x); return e ? kcalRond(e.kcal) : null; }), licht: dagen.map((x) => (g.eten.has(x) && !heleDag(g, x) ? 1 : null)) }] : []),
    ...(g.middel.size ? [{ id: 'middel', naam: 'Middelen', eenheid: 'genomen', dec: 0, vorm: 'staaf', waarden: dagen.map((x) => (g.middel.has(x) ? g.middel.get(x).genomen : null)) }] : []),
    ...(g.gevoel.size ? gevoelM.VRAGEN.map((q) => ({ id: q.id, naam: q.naam, eenheid: 'van 4', dec: 0, vorm: 'staaf', waarden: dagen.map((x) => (g.gevoel.get(x) || {})[q.id] || null) })) : []),
  ] };
}

// ── de vaste vragen ──
const soort = (d) => (d.werkdag ? 'werkdag' : 'vrij');
function vraagPunten(g, id, zonderSocev) {
  const uit = [];   // elke rij: een dag waarvan alles bekend is wat deze vraag nodig heeft; groep null = telt als dag, maar valt buiten de vergelijking
  const irr = (dag) => { const t = toonDag(g, dag); if (!t) return null; if (!zonderSocev) return t.momenten > 0; return t.momenten > 0 && !t.zonderSocev ? null : t.zonderSocev > 0; };
  const dagen = Array.from(g.d.values()).filter((d) => d.volledig).sort((a, b) => (a.datum < b.datum ? -1 : 1));
  if (id === 'werk-slaap' || id === 'werk-hrv') {
    const grens = mediaan(dagen.filter((d) => d.werkdag).map((d) => d.uren).concat(dagen.some((d) => d.werkdag) ? [] : [0]));   // zijn eigen helft: langere tegen kortere werkdagen
    dagen.forEach((d) => { const m = g.d.get(plus(d.datum, 1)); if (!m || !m.volledig) return; m.een[id === 'werk-slaap' ? 'slaap' : 'hrv'].forEach(([app, w]) => uit.push({ dag: d.datum, groep: d.werkdag ? d.uren >= grens : null, vak: app + '|' + soort(m), w })); });
    return { punten: uit, grens };
  }
  if (id === 'laat-slaap' || id === 'laat-hrv') {   // zijn eigen helft: later of eerder klaar met eten; alleen hele dagen met een bekende tijd
    const met = dagen.map((d) => [d, heleDag(g, d.datum)]).filter(([, e]) => e && e.laatste != null), grens = met.length ? mediaan(met.map(([, e]) => e.laatste)) : 0;
    met.forEach(([d, e]) => { const m = g.d.get(plus(d.datum, 1)); if (!m || !m.volledig) return; m.een[id === 'laat-slaap' ? 'slaap' : 'hrv'].forEach(([app, w]) => uit.push({ dag: d.datum, groep: e.laatste >= grens, vak: app + '|' + soort(m), w })); });
    return { punten: uit, grens };
  }
  if (id === 'slaap-eten') {   // kort = onder zijn eigen middelste nacht, per apparaat
    const met = dagen.flatMap((d) => { const e = heleDag(g, d.datum); return e ? d.een.slaap.map(([app, w]) => ({ d, app, slaap: w, kcal: e.kcal })) : []; }), grens = {};
    met.forEach((x) => { grens[x.app] = grens[x.app] || mediaan(met.filter((y) => y.app === x.app).map((y) => y.slaap)); uit.push({ dag: x.d.datum, groep: x.slaap < grens[x.app], vak: x.app + '|' + soort(x.d), w: x.kcal }); });
    return { punten: uit };
  }
  if (id === 'werk-moe') {
    const met = dagen.filter((d) => d.werkdag && (g.gevoel.get(d.datum) || {}).moe), grens = met.length ? mediaan(met.map((d) => d.uren)) : 0;
    met.forEach((d) => uit.push({ dag: d.datum, groep: d.uren >= grens, vak: 'werkdag', w: g.gevoel.get(d.datum).moe }));
    return { punten: uit, grens };
  }
  if (id === 'slaap-moe') {   // kort = onder zijn eigen middelste nacht, per apparaat
    const met = dagen.flatMap((d) => { const v = (g.gevoel.get(d.datum) || {}).moe; return v ? d.een.slaap.map(([app, w]) => ({ d, app, slaap: w, moe: v })) : []; }), grens = {};
    met.forEach((x) => { grens[x.app] = grens[x.app] || mediaan(met.filter((y) => y.app === x.app).map((y) => y.slaap)); uit.push({ dag: x.d.datum, groep: x.slaap < grens[x.app], vak: x.app + '|' + soort(x.d), w: x.moe }); });
    return { punten: uit };
  }
  if (id === 'stress-slaap' || id === 'stress-hrv') {
    dagen.forEach((d) => { const v = (g.gevoel.get(d.datum) || {}).spanning, m = g.d.get(plus(d.datum, 1)); if (!v || !m || !m.volledig) return; m.een[id === 'stress-slaap' ? 'slaap' : 'hrv'].forEach(([app, w]) => uit.push({ dag: d.datum, groep: v >= 3, vak: app + '|' + soort(m), w })); });
    return { punten: uit };
  }
  dagen.forEach((d) => {
    if (id === 'sport-slaap') { const m = g.d.get(plus(d.datum, 1)); if (d.datum < SPORT_VANAF || d.sport == null || !m || !m.volledig) return; m.een.slaap.forEach(([app, w]) => uit.push({ dag: d.datum, groep: d.sport > 0, vak: app + '|' + soort(d) + '|' + soort(m), w })); return; }
    const i = irr(d.datum);
    if (i == null) return;
    if (id === 'socev-ander') { const x = anderDag(g, d.datum); if (x) uit.push({ dag: d.datum, groep: i, vak: soort(d), w: x.momenten > 0 ? 100 : 0 }); }
    if (id === 'werk-irritatie') uit.push({ dag: d.datum, groep: d.werkdag ? i : null, vak: 'werkdag', w: d.uren });
    if (id === 'slaap-irritatie') d.een.slaap.forEach(([app, w]) => uit.push({ dag: d.datum, groep: i, vak: app + '|' + soort(d), w }));
    if (id === 'sport-irritatie') { const v = g.d.get(plus(d.datum, -1)); if (v && v.volledig && v.sport != null && v.datum >= SPORT_VANAF) uit.push({ dag: d.datum, groep: i, vak: soort(d) + '|' + soort(v), w: v.sport }); }
  });
  return { punten: uit };
}
const VRAGEN = [
  { id: 'werk-slaap', vraag: 'Slaap je anders na een lange werkdag?', eenheid: 'uur', dec: 1, zeg: (v, x) => 'Na je langere werkdagen (' + nl(x.grens, 1) + ' uur of meer) slaap je gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan na je kortere' },
  { id: 'werk-hrv', vraag: 'Is je herstel in de nacht anders na een lange werkdag?', eenheid: 'ms', dec: 0, zeg: (v, x) => 'Na je langere werkdagen (' + nl(x.grens, 1) + ' uur of meer) is je hrv gemiddeld ' + v + (x.op ? ' hoger' : ' lager') + ' dan na je kortere' },
  { id: 'werk-irritatie', vraag: 'Zijn dagen met irritatie langere werkdagen?', eenheid: 'uur', dec: 1, irritatie: true, zeg: (v, x) => 'Werkdagen met irritatie duurden gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan werkdagen zonder' },
  { id: 'slaap-irritatie', vraag: 'Sliep je korter voor een dag met irritatie?', eenheid: 'uur', dec: 1, irritatie: true, zeg: (v, x) => 'Voor een dag met irritatie sliep je gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan voor een dag zonder' },
  { id: 'sport-slaap', vraag: 'Slaap je anders na een dag met sport?', eenheid: 'uur', dec: 1, zeg: (v, x) => 'Na een dag met sport slaap je gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan na een dag zonder' },
  { id: 'sport-irritatie', vraag: 'Is er minder irritatie de dag na sport?', eenheid: 'minuten', dec: 0, irritatie: true, zeg: (v, x) => 'De dag voor een dag met irritatie sportte je gemiddeld ' + v + (x.op ? ' meer' : ' minder') + ' dan voor een dag zonder' },
  { id: 'socev-ander', vraag: 'Gaat irritatie naar Socev samen met irritatie naar anderen, op dezelfde dag?', eenheid: 'procentpunt', dec: 0, irritatie: true, aandeel: true, zeg: (v, x) => 'Op dagen met irritatie naar Socev is er ' + (x.op ? 'vaker' : 'minder vaak') + ' ook irritatie naar anderen: ' + v + ' verschil met dagen zonder' },
  { id: 'laat-slaap', vraag: 'Slaap je anders als je laat eet?', eenheid: 'uur', dec: 1, eten: true, zeg: (v, x) => 'Als je laatste eten om ' + klok(x.grens) + ' of later was, slaap je gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan als je eerder klaar was' },
  { id: 'laat-hrv', vraag: 'Is je herstel in de nacht anders als je laat eet?', eenheid: 'ms', dec: 0, eten: true, zeg: (v, x) => 'Als je laatste eten om ' + klok(x.grens) + ' of later was, is je hrv gemiddeld ' + v + (x.op ? ' hoger' : ' lager') + ' dan als je eerder klaar was' },
  { id: 'slaap-eten', vraag: 'Eet je meer na een korte nacht?', eenheid: 'kcal', dec: 0, eten: true, zeg: (v, x) => 'Na een korte nacht eet je gemiddeld ' + v + (x.op ? ' meer' : ' minder') + ' dan na een langere' },
  { id: 'werk-moe', vraag: 'Ben je moeër na een lange werkdag?', eenheid: 'punt', dec: 1, gevoel: true, zeg: (v, x) => 'Op je langere werkdagen (' + nl(x.grens, 1) + ' uur of meer) geef je op de rit naar huis gemiddeld ' + v + (x.op ? ' meer' : ' minder') + ' moeheid aan, op een schaal van 1 tot 4' },
  { id: 'slaap-moe', vraag: 'Ben je na het werk moeër als je kort sliep?', eenheid: 'punt', dec: 1, gevoel: true, zeg: (v, x) => 'Na een korte nacht geef je op de rit naar huis gemiddeld ' + v + (x.op ? ' meer' : ' minder') + ' moeheid aan, op een schaal van 1 tot 4' },
  { id: 'stress-slaap', vraag: 'Slaap je anders na een dag met stress?', eenheid: 'uur', dec: 1, gevoel: true, zeg: (v, x) => 'Na een dag met stress slaap je gemiddeld ' + v + (x.op ? ' langer' : ' korter') + ' dan na een dag zonder' },
  { id: 'stress-hrv', vraag: 'Is je herstel in de nacht anders na een dag met stress?', eenheid: 'ms', dec: 0, gevoel: true, zeg: (v, x) => 'Na een dag met stress is je hrv gemiddeld ' + v + (x.op ? ' hoger' : ' lager') + ' dan na een dag zonder' },
];
const af = (v, q) => (q.id === 'stappen' ? nl(Math.round(v / 100) * 100, 0) : q.eenheid === 'kcal' ? nl(kcalRond(v), 0) : nl(v, q.dec)) + ' ' + q.eenheid;   // stappen op honderdtallen: nauwkeuriger is het niet
const verschilTekst = (v, q) => af(Math.abs(v), q), margeTekst = (r, q) => 'marge ' + af(r.marge, q);
function vraag(g, q, tot) {
  const p = vraagPunten(g, q.id), mee = p.punten.filter((x) => x.groep != null), n = new Set(p.punten.map((x) => x.dag)).size, r = vergelijk(mee, q.gevoel ? Z998 : Z997);
  // aandeel: de uitkomst is zelf ja of nee; dan moeten er ook van allebei genoeg zijn, anders beslissen een paar dagen
  const ja = q.aandeel ? mee.filter((x) => x.w > 0).length : 0, kant = q.aandeel ? [ja, mee.length - ja] : [];
  const klein = Math.min(r.a, r.b, ...kant), uit = { id: q.id, vraag: q.vraag, dagen: n, groepen: [r.a, r.b] };
  if (n < MIN_DAGEN || klein < MIN_GROEP || r.verschil == null) {
    // wanneer het wel kan, op het tempo van nu; een schatting, want hoeveel dagen in een groep vallen weet niemand vooraf
    const eerste = p.punten.length ? p.punten[0].dag : null, duur = eerste ? Math.max(1, Math.round((Date.parse(tot) - Date.parse(eerste)) / 86400000) + 1) : 0;
    const ruw = Math.min(mee.filter((x) => x.groep).length, mee.filter((x) => !x.groep).length, ...kant), nodig = duur ? Math.max((MIN_DAGEN - n) / (n / duur), ruw ? (MIN_GROEP - klein) / (ruw / duur) : Infinity) : Infinity;
    const vanaf = Number.isFinite(nodig) && nodig < 730 ? plus(tot, Math.max(1, Math.ceil(nodig))) : null;
    return Object.assign(uit, { stand: 'te vroeg', vanaf, tekst: 'Nog te vroeg: ' + (n < MIN_DAGEN ? n + ' van de ' + MIN_DAGEN + (q.eten ? ' hele' : q.gevoel ? ' ingevulde' : '') + ' dagen' : 'de kleinste groep heeft ' + klein + ' van de ' + MIN_GROEP + ' dagen') + (vanaf ? '. Op dit tempo kan het rond ' + datum(vanaf, true) : '') + '.' });
  }
  const x = { grens: p.grens, op: r.verschil > 0 };
  Object.assign(uit, { verschil: r.verschil, marge: r.marge, grens: p.grens, sterk: vergelijk(mee, Z_ADVIES).duidelijk });   // sterk = ook goed genoeg voor een advies (preventor-advies.js, wv5334)
  if (!r.duidelijk) return Object.assign(uit, { stand: 'niets', tekst: 'Geen duidelijk verschil in ' + n + ' dagen: ' + verschilTekst(r.verschil, q) + ', ' + margeTekst(r, q) + '.' });
  let na = '';
  if (q.irritatie) {   // de controle uit het ontwerp: blijft het staan zonder de momenten die door Socev kwamen?
    const z = vergelijk(vraagPunten(g, q.id, true).punten.filter((y) => y.groep != null), Z997);
    na = Math.min(z.a, z.b) < MIN_GROEP ? ' Zonder de irritatie die door Socev kwam, zijn er te weinig dagen om dit te zeggen.' : z.duidelijk && z.verschil > 0 === x.op ? ' Dat blijft zo zonder de irritatie die door Socev kwam.' : ' Zonder de irritatie die door Socev kwam, is het verschil er niet.';
  }
  return Object.assign(uit, { stand: 'verband', tekst: q.zeg(verschilTekst(r.verschil, q), x) + ' (' + margeTekst(r, q) + ', ' + n + ' dagen).' + na });
}

// ── over langere tijd: rooster (planning) en agenda naast het lijf, sinds 2025 ──
const MATEN = [
  { id: 'slaap', naam: 'slaap', eenheid: 'uur', dec: 1, nacht: true, woord: ['slaap je', 'langer', 'korter'] }, { id: 'hrv', naam: 'hrv', eenheid: 'ms', dec: 0, nacht: true, woord: ['is je hrv', 'hoger', 'lager'] },
  { id: 'hart', naam: 'rusthartslag', eenheid: 'slagen', dec: 1, woord: ['is je rusthartslag', 'hoger', 'lager'] }, { id: 'stappen', naam: 'stappen (tot ' + datum(plus(SPORT_VANAF, -1), true) + ')', eenheid: 'stappen', dec: 0, woord: ['zet je', 'meer', 'minder'] },
];
const metingen = (d, id) => (id === 'stappen' ? (d.stappen == null || d.datum >= SPORT_VANAF ? [] : [['samengevoegd', d.stappen]]) : d.een[id]);   // stappen: alleen de lange reeks van vóór SPORT_VANAF
function overLang(g, tot) {
  const dagen = Array.from(g.d.values()).filter((d) => d.datum >= LANG_VANAF && d.datum <= tot), uit = [];
  const doe = (id, m, wanneer, punten, tekst) => {
    const r = vergelijk(punten, Z995), stand = Math.min(r.a, r.b) < MIN_GROEP || r.verschil == null ? 'te vroeg' : r.duidelijk ? 'verband' : 'niets';
    uit.push({ id, stand, groepen: [r.a, r.b], verschil: r.verschil, marge: r.marge, sterk: stand === 'verband' && vergelijk(punten, Z_ADVIES).duidelijk, tekst: stand === 'te vroeg' ? 'Te weinig dagen: ' + m.naam + ' ' + wanneer + '.'
      : stand === 'niets' ? 'Geen duidelijk verschil in ' + m.naam + ' ' + wanneer + ' (' + verschilTekst(r.verschil, m) + ', ' + margeTekst(r, m) + ').' : tekst(verschilTekst(r.verschil, m), r.verschil > 0 ? m.woord[1] : m.woord[2]) + ' (' + margeTekst(r, m) + ').' });
  };
  MATEN.forEach((m) => {
    const p = [];
    dagen.forEach((d) => { if (d.rooster == null || (!m.nacht && weekend(d.datum))) return; metingen(d, m.id).forEach(([app, w]) => p.push({ groep: d.rooster === 1, vak: app, w })); });
    const zin = (v, r) => (m.nacht ? 'In de nacht voor een werkdag ' : 'Op een werkdag ') + m.woord[0] + ' ' + v + ' ' + r + ' dan ' + (m.nacht ? 'voor een vrije dag' : 'op een vrije doordeweekse dag');
    doe('rooster-' + m.id, m, m.nacht ? 'in de nacht voor een werkdag' : 'op een werkdag', p, zin);
  });
  MATEN.forEach((m) => (m.nacht ? [0, 1] : [0]).forEach((na) => {
    const p = [];
    dagen.forEach((d) => { if (d.afspraken == null) return; const n = na ? g.d.get(plus(d.datum, 1)) : d; if (!n || n.datum > tot) return; metingen(n, m.id).forEach(([app, w]) => p.push({ groep: d.afspraken > 0, vak: app + (weekend(d.datum) ? '|weekend' : '|week'), w })); });
    const w = m.nacht ? 'in de nacht ' + (na ? 'na' : 'voor') + ' een dag met afspraken' : 'op een dag met afspraken';
    doe('agenda-' + m.id + (na ? '-na' : ''), m, w, p, (v, r) => w[0].toUpperCase() + w.slice(1) + ' ' + m.woord[0] + ' ' + v + ' ' + r + ' dan ' + (m.nacht ? (na ? 'na' : 'voor') : 'op') + ' een dag zonder');
  }));
  const r = dagen.filter((d) => d.rooster === 1).length, a = dagen.filter((d) => d.afspraken != null);
  return { vanaf: dagen.length ? dagen[0].datum : null, dagen: dagen.length, werkdagen: r, agendadagen: a.length, lijst: uit };
}

/* alles voor het scherm en het gesprek; tot = de laatste volle dag */
function overzicht(dagen, toon, tot, heel, voeding, gevoel) {
  const tm = (m) => new Map(Array.from(m || []).filter(([d]) => d <= tot));
  const g = klaarzetten(dagen.filter((d) => d.datum <= tot), toon.filter((t) => t.datum <= tot), heel, voeding && { eten: tm(voeding.eten), middel: tm(voeding.middel), middelen: voeding.middelen }, tm(gevoel)), w = week(g, tot), vragen = VRAGEN.filter((q) => (!q.eten || g.eten.size) && (!q.gevoel || g.gevoel.size)).map((q) => vraag(g, q, tot));
  const volledig = Array.from(g.d.values()).filter((d) => d.volledig).length, lang = overLang(g, tot);
  return { van: plus(tot, -6), tot, zin: zinVan(w), regels: regelsVan(w).concat(gevoelRegel(g, tot), fotoRegels(w, g)), strook: strook(g, tot),
    samen: { dagen: volledig, gevonden: vragen.filter((v) => v.stand === 'verband').map((v) => v.tekst), vragen, lang: Object.assign(lang, { gevonden: lang.lijst.filter((l) => l.stand === 'verband').map((l) => l.tekst) }) },
    toon: { vanaf: g.begin, ander_vanaf: Array.from(g.a.keys()).filter((x) => anderDag(g, x)).sort()[0] || null, gelezen: toon.filter((t) => !isAnder(t) && t.stand === 'gelezen').length, verbeterd: toon.filter((t) => !isAnder(t) && t.oordeel_david).length },
    voeding: g.eten.size ? { vanaf: Array.from(g.eten.keys()).sort()[0], foto_dagen: g.eten.size, hele_dagen: Array.from(g.eten.values()).filter((e) => e.heel).length } : null };
}
/* één dag: de cijfers als regels; de berichten zet preventor.js erbij */
const MIST = { lezen: 'nee, nog niet alles is gelezen', waarde: 'nee, van een deel is geen waarde bekend', jij: 'nee, er mist nog iets', momenten: 'nee, te weinig eetmomenten op foto' };
function fotoCijfers(eten, middel) {
  const uit = [];
  if (eten) uit.push(["Eten op je foto's", 'ongeveer ' + nl(kcalRond(eten.kcal), 0) + ' kcal (' + nl(kcalRond(eten.laag), 0) + ' tot ' + nl(kcalRond(eten.hoog), 0) + '), ' + nl(eten.eiwit, 0) + ' g eiwit'], ['Hele dag', eten.heel ? 'ja, telt mee' : MIST[eten.mist]]);
  if (middel && middel.lijst.length) uit.push(['Middelen', middel.lijst.map((m) => m.naam + (m.wat === 'niet' ? ' (niet genomen)' : '')).join(', ')]);
  return uit;
}
function dagCijfers(rij, eten, middel) {
  if (!rij) return fotoCijfers(eten, middel);
  const d = klaarzetten([rij], []).d.get(rij.datum), app = (o, dec, e) => Object.entries(o).map(([k, v]) => nl(v, dec) + e + (Object.keys(o).length > 1 ? ' (' + k + ')' : '')).join(', ');
  const uit = [];
  if (d.uren == null) uit.push(['Van huis voor werk', 'niet gemeten']);
  else if (!d.van) uit.push(['Van huis voor werk', 'niet op de praktijk geweest']);
  else {
    const [a, b] = d.uit || [d.van, d.tot];
    uit.push(['Van huis voor werk', nl(d.uren, 1) + ' uur, ' + a + ' tot ' + b]);
    if (a !== d.van || b !== d.tot) uit.push(['Op de praktijk', d.van + ' tot ' + d.tot]);
  }
  if (d.weg.length) uit.push(['Tussendoor weg', d.weg.map((x) => x.van + ' tot ' + x.tot).join(', ')]);
  uit.push(['Slaap ervoor', app(d.slaap, 1, ' uur') || 'niet gemeten'], ['Herstel (hrv)', app(d.hrv, 0, ' ms') || 'niet gemeten'], ['Rusthartslag', app(d.hart, 0, '') || 'niet gemeten']);
  uit.push(['Sport', d.sport == null ? 'niet gemeten' : d.sport ? nl(d.sport, 0) + ' min' : 'geen']);
  if (d.stappen != null) uit.push(['Stappen', nl(d.stappen, 0)]);
  if (d.gewicht != null) uit.push(['Gewicht', nl(d.gewicht, 1) + ' kg']);
  uit.push(...fotoCijfers(eten, middel));
  if (!d.volledig && d.uren != null) uit.push(['Let op', 'de telefoon was deze dag een tijd niet te volgen']);
  return uit;
}
module.exports = { isAnder, overzicht, dagCijfers, vergelijk, vraag, klaarzetten, overLang, telt, tq, VRAGEN, SPORT_VANAF, Z995, Z997, plus, datum, nl, klok };
