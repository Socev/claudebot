'use strict';
// ── OVIS Verlof fase 1 (wv5027, David 23-12-2026: "Jij houdt automatisch alle verlofuren bij! … Dit hoeft alleen voor Tolgaarde.") — kern ──
// WAAROM. Verlof van Tolgaarde wordt gevraagd en goedgekeurd in Nmbrs, mail en gesprekken en stond nergens als één kloppende stand.
// wv5067 (David 24-12-2026: "Aurore is dus leidend"): alleen verlof uit Aurore (= de salarisadministratie, pakket Nmbrs; in teksten altijd Aurore) telt als opgenomen, gepland
// of overuren erbij. Verlof uit een bericht, het artsenrooster of met de hand telt nooit; wat Aurore mist staat er als "niet teruggezien in Aurore" (verlof-beeld.js).
// HOE. Een grootboek in verlof.sqlite: tabel regel en tabel status zijn alleen-toevoegen (triggers weigeren UPDATE en DELETE). Saldo van een jaar =
// begin + de som van de regels van dat jaar die tellen (telt()). Een regel die telt gaat er alleen af met een tegenregel
// (zelfde datums en soort, tegengestelde uren, kolom tegen); een regel die niet telt krijgt een nieuwe status. Uren staan in honderdsten (geheel getal).
// Recht komt uit het rooster (Nmbrs) en de cao, per kalendermaand; de ronde boekt alleen het verschil met wat er al staat. Nmbrs is de eerste bron:
// elke wijziging van een aanvraag is een nieuwe revisie, vergeleken met de laatst verwerkte stand. Ziekte en redenen: niet gelezen, niet bewaard.
// Geen netwerk, geen proces, geen log in deze module; server-delen/verlof.js geeft de Nmbrs-antwoorden mee.
// Ontwerp + review: vault 01_Ontwikkeling/OVIS Verlof - bouwplan (23-12-2026).md.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const START = 2027;                       // eerste jaar met een saldo; eerdere regels zijn alleen ter informatie (Davids keuze: iedereen 0 op 1-1-2027)
const SALDO = ['wettelijk', 'bovenwettelijk', 'plb', 'overuren'];
const VAKANTIE = ['wettelijk', 'bovenwettelijk'];
const UIT_BERICHT = ['mail', 'whatsapp', 'teams', 'rooster', 'agenda'];   // fase 2 (wv5034, verlof-berichten.js); telt nooit, zie verlof-beeld.js
const BRON_NAAM = { nmbrs: 'Aurore', hand: 'met de hand', mail: 'mail', whatsapp: 'WhatsApp', teams: 'Teams', rooster: 'artsenrooster', agenda: 'agenda' };
const VRIJ = ['ouderschap', 'zwangerschap', 'overig'];   // verlof dat geen uren kost
const SOORTEN = SALDO.concat(VRIJ);
const SOORT_NAAM = { wettelijk: 'wettelijk', bovenwettelijk: 'bovenwettelijk', plb: 'PLB', overuren: 'overuren', ouderschap: 'ouderschapsverlof', zwangerschap: 'zwangerschapsverlof', overig: 'overig verlof' };
const STATUSSEN = ['gevraagd', 'twijfel', 'goedgekeurd', 'afgewezen', 'ingetrokken', 'vervangen', 'dubbel'];
// Cao-factoren per weekuur per jaar. hz = cao Huisartsenzorg 8.1 (152 + 38 u bij 38 u) en 8.10 (PLB 25 u bij 38 u vanaf 2026); hidha = cao Hidha 7.2 (160 + 73 u bij 40 u).
const CAO = {
  hz: { naam: 'cao Huisartsenzorg', wettelijk: 4, bovenwettelijk: 1, plb: 25 / 38 },
  hidha: { naam: 'cao Hidha', wettelijk: 4, bovenwettelijk: 73 / 40, plb: 0 },
};
const MAX_WEG = 5, MAX_WEG_DEEL = 0.2;    // meer dan dit in één ronde verdwenen: niets afboeken, open punt

class Fout extends Error { constructor(status, tekst) { super(tekst); this.status = status; } }

// ── datums (altijd 'jjjj-mm-dd') ──
const DAG_RE = /^\d{4}-\d{2}-\d{2}$/;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const isoDag = (t) => new Date(t).toISOString().slice(0, 10);
const plus = (d, n) => isoDag(ms(d) + n * 86400000);
const goed = (d) => typeof d === 'string' && DAG_RE.test(d) && !isNaN(ms(d)) && isoDag(ms(d)) === d;
const weekdag = (d) => (new Date(ms(d)).getUTCDay() + 6) % 7;   // 0 = maandag
const jaarVan = (d) => Number(d.slice(0, 4));
const maandDagen = (j, m) => new Date(Date.UTC(j, m, 0)).getUTCDate();
const p2 = (n) => String(n).padStart(2, '0');
const nlDag = (d) => Number(d.slice(8, 10)) + '-' + Number(d.slice(5, 7)) + '-' + d.slice(0, 4);
const aurore = (s) => String(s).replace(/\bNmbrs\b/g, 'Aurore');   // oude zinnen in het grootboek (vast) noemen het pakket
const uur = (h) => { const n = Math.abs(h) / 100; return (h < 0 ? '−' : '') + n.toFixed(2).replace(/\.?0+$/, '').replace('.', ','); };   // 1525 → "15,25"
const FEEST = new Map();
function feestdagen(j) {   // de algemeen erkende feestdagen van beide cao's (art. 1.1): 5 mei alleen in lustrumjaren
  if (FEEST.has(j)) return FEEST.get(j);
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mnd = Math.floor((h + l - 7 * m + 114) / 31), dag = (h + l - 7 * m + 114) % 31 + 1;
  const pasen = j + '-' + p2(mnd) + '-' + p2(dag), konings = weekdag(j + '-04-27') === 6 ? j + '-04-26' : j + '-04-27';
  const r = new Map([[j + '-01-01', 'Nieuwjaarsdag'], [pasen, 'Eerste Paasdag'], [plus(pasen, 1), 'Tweede Paasdag'], [konings, 'Koningsdag'], [plus(pasen, 39), 'Hemelvaartsdag'],
    [plus(pasen, 49), 'Eerste Pinksterdag'], [plus(pasen, 50), 'Tweede Pinksterdag'], [j + '-12-25', 'Eerste Kerstdag'], [j + '-12-26', 'Tweede Kerstdag']]);
  if (j % 5 === 0) r.set(j + '-05-05', 'Bevrijdingsdag');
  FEEST.set(j, r);
  return r;
}
const feest = (d) => feestdagen(jaarVan(d)).get(d) || null;

// ── persoon: { sleutel, naam, cao, dienst: [{van, tot|null}], rooster: [{van, uren, w1:[7], w2:[7], gemaakt}], contract: {weekuren, vakantie}|null, … } ──
const inDienst = (p, d) => (p.dienst || []).some((x) => x.van <= d && (!x.tot || d <= x.tot));
function roosterOp(p, d) {   // het laatst ingegane rooster; bij gelijke ingang het laatst ingevoerde
  let r = null;
  for (const x of p.rooster || []) if (x.van <= d && (!r || x.van > r.van || (x.van === r.van && String(x.gemaakt || '') >= String(r.gemaakt || '')))) r = x;
  return r;
}
function dagUren(p, d) {   // [gemiddeld, hoogste] uren volgens het rooster op die dag (om-de-week zonder week1: gemiddelde van beide weken), 0 op een feestdag
  const r = roosterOp(p, d);
  if (!r || feest(d)) return [0, 0];
  const a = Number((r.w1 || [])[weekdag(d)]) || 0, b = Number((r.w2 || r.w1 || [])[weekdag(d)]) || 0;
  if (a !== b && goed(p.week1)) { const u = Math.floor((ms(d) - ms(p.week1)) / 604800000) % 2 ? b : a; return [u, u]; }   // week1 (personen.json) = maandag van een week 1: om-de-week exact
  return [(a + b) / 2, Math.max(a, b)];
}
// Gemiddeld aantal weekuren over het jaar (0 buiten dienst), per kalendermaand 1/12 (cao 8.1e). tot = alleen t/m die dag (opgebouwd). null = uren onbekend.
function gemWeekuren(p, jaar, tot) {
  let som = 0;
  for (let m = 1; m <= 12; m++) {
    const n = maandDagen(jaar, m);
    let s = 0;
    for (let d = 1; d <= n; d++) {
      const dag = jaar + '-' + p2(m) + '-' + p2(d);
      if (tot && dag > tot) break;
      if (!inDienst(p, dag)) continue;
      const r = roosterOp(p, dag), u = r ? Number(r.uren) : NaN;
      if (!(u > 0 && u <= 60)) return null;
      s += u;
    }
    som += s / n / 12;
  }
  return som;
}
// Recht (honderdsten) per soort; hoogste van cao en contract, het meerdere van het contract telt als bovenwettelijk. null = niet te rekenen.
function rechtBereken(p, jaar, tot) {
  const c = CAO[p.cao];
  if (!c) return null;
  const g = gemWeekuren(p, jaar, tot);
  if (g === null) return null;
  const k = p.contract && p.contract.weekuren > 0 && p.contract.vakantie > 0 ? p.contract.vakantie / p.contract.weekuren : 0;
  const extra = Math.max(0, k - (c.wettelijk + c.bovenwettelijk));
  const h = (f) => Math.round(g * f * 100 + 1e-6);
  return { wettelijk: h(c.wettelijk), bovenwettelijk: h(c.bovenwettelijk + (extra > 0.02 ? extra : 0)), plb: h(c.plb), gem: g };
}
// De uren van een opname over de werkdagen van die persoon (zonder feestdagen); geen werkdag in de reeks (geruilde dag): over de doordeweekse dagen, anders de eerste dag.
function verdeel(p, van, tot, uren) {
  const dagen = [];
  for (let d = van, i = 0; d <= tot && i < 400; d = plus(d, 1), i++) dagen.push(d);
  let w = dagen.map((d) => dagUren(p, d)[0]);
  if (!w.some((x) => x > 0)) w = dagen.map((d) => (weekdag(d) < 5 && !feest(d) ? 1 : 0));
  if (!w.some((x) => x > 0)) w = dagen.map((d, i) => (i === 0 ? 1 : 0));
  const tw = w.reduce((s, x) => s + x, 0), uit = [];
  let cum = 0, gegeven = 0;
  dagen.forEach((d, i) => { if (!w[i]) return; cum += w[i]; const doel = Math.round(uren * cum / tw); uit.push([d, doel - gegeven]); gegeven = doel; });
  return uit;
}

// ── databank ── (negeer = kopie van de knop Negeer op verlof.tolgaarde.nl, verlof-site.js; nr komt van D1, de laatste rij per id wint)
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (sleutel TEXT PRIMARY KEY, waarde TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS regel (id INTEGER PRIMARY KEY AUTOINCREMENT, persoon TEXT NOT NULL, van TEXT NOT NULL, tot TEXT NOT NULL, uren INTEGER NOT NULL,
  soort TEXT NOT NULL, wat TEXT NOT NULL CHECK (wat IN ('begin','recht','opname','opbouw','correctie')), bron TEXT NOT NULL CHECK (bron IN ('nmbrs','cao','hand','mail','whatsapp','teams','rooster','agenda')),
  ref TEXT, kern TEXT, zin TEXT, bron_op TEXT, akkoord_door TEXT, tegen INTEGER UNIQUE REFERENCES regel(id), gemaakt_op TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS regel_persoon ON regel (persoon, van);
CREATE INDEX IF NOT EXISTS regel_ref ON regel (bron, ref);
CREATE TABLE IF NOT EXISTS status (id INTEGER PRIMARY KEY AUTOINCREMENT, regel INTEGER NOT NULL REFERENCES regel(id), status TEXT NOT NULL, op TEXT NOT NULL, door TEXT NOT NULL, zin TEXT);
CREATE INDEX IF NOT EXISTS status_regel ON status (regel);
CREATE TRIGGER IF NOT EXISTS regel_vast_u BEFORE UPDATE ON regel BEGIN SELECT RAISE(ABORT, 'grootboek: een regel verandert nooit'); END;
CREATE TRIGGER IF NOT EXISTS regel_vast_d BEFORE DELETE ON regel BEGIN SELECT RAISE(ABORT, 'grootboek: een regel verdwijnt nooit'); END;
CREATE TRIGGER IF NOT EXISTS status_vast_u BEFORE UPDATE ON status BEGIN SELECT RAISE(ABORT, 'grootboek: een status verandert nooit'); END;
CREATE TRIGGER IF NOT EXISTS status_vast_d BEFORE DELETE ON status BEGIN SELECT RAISE(ABORT, 'grootboek: een status verdwijnt nooit'); END;
CREATE TABLE IF NOT EXISTS negeer (nr INTEGER PRIMARY KEY, id TEXT NOT NULL, aan INTEGER NOT NULL, door TEXT NOT NULL, op TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS negeer_vast_u BEFORE UPDATE ON negeer BEGIN SELECT RAISE(ABORT, 'negeer: alleen toevoegen'); END;
CREATE TRIGGER IF NOT EXISTS negeer_vast_d BEFORE DELETE ON negeer BEGIN SELECT RAISE(ABORT, 'negeer: alleen toevoegen'); END;
`;
function open(map) {
  const { DatabaseSync } = require('node:sqlite');
  if (map !== ':memory:') { fs.mkdirSync(map, { recursive: true, mode: 0o700 }); }
  const pad = map === ':memory:' ? map : path.join(map, 'verlof.sqlite');
  const db = new DatabaseSync(pad);
  if (pad !== ':memory:') fs.chmodSync(pad, 0o600);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}
const metaLees = (db, k, anders) => { const r = db.prepare('select waarde from meta where sleutel = ?').get(k); return r ? JSON.parse(r.waarde) : anders; };
const metaZet = (db, k, v) => db.prepare('insert into meta (sleutel, waarde) values (?, ?) on conflict (sleutel) do update set waarde = excluded.waarde').run(k, JSON.stringify(v));
function samen(db, fn) { db.exec('begin immediate'); try { const r = fn(); db.exec('commit'); return r; } catch (e) { db.exec('rollback'); throw e; } }
function regels(db, persoon) {   // met laatste status en, als hij is teruggedraaid, het nummer en de bron van de tegenregel
  const sql = 'select r.*, s.status, s.door as status_door, s.op as status_op, s.zin as status_zin, t.id as terug_id, t.bron as terug_bron, t.zin as terug_zin, o.bron as doel_bron from regel r ' +
    'left join status s on s.id = (select max(id) from status where regel = r.id) left join regel t on t.tegen = r.id left join regel o on o.id = r.tegen';
  return persoon ? db.prepare(sql + ' where r.persoon = ? order by r.van, r.id').all(persoon) : db.prepare(sql + ' order by r.persoon, r.van, r.id').all();
}
// Telt mee in de stand: goedgekeurd, en bij opname of opbouw alleen uit Aurore (wv5067); een tegenregel telt als zijn doel telt. Recht (cao), begin en correctie blijven.
const telt = (r) => r.status === 'goedgekeurd' && (!(r.wat === 'opname' || r.wat === 'opbouw') || (r.tegen ? r.doel_bron : r.bron) === 'nmbrs');
function erbij(db, r, status, door, nu) {
  if (!SOORTEN.includes(r.soort) || !STATUSSEN.includes(status) || !goed(r.van) || !goed(r.tot) || r.tot < r.van || !Number.isInteger(r.uren)) throw new Fout(400, 'regel ongeldig');
  const x = db.prepare('insert into regel (persoon, van, tot, uren, soort, wat, bron, ref, kern, zin, bron_op, akkoord_door, tegen, gemaakt_op) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(r.persoon, r.van, r.tot, r.uren, r.soort, r.wat, r.bron, r.ref || null, r.kern || null, r.zin || null, r.bron_op || null, r.akkoord_door || null, r.tegen || null, nu);
  const id = Number(x.lastInsertRowid);
  zetStatus(db, id, status, door, nu, r.status_zin || null);
  return id;
}
const zetStatus = (db, id, status, door, nu, zin) => db.prepare('insert into status (regel, status, op, door, zin) values (?,?,?,?,?)').run(id, status, nu, door, zin || null);
// Een regel buiten werking: telt hij, dan een tegenregel; anders een nieuwe status. Al teruggedraaid of al dicht = niets.
function eraf(db, r, bron, status, zin, door, nu) {
  if (r.terug_id || r.tegen) return null;
  if (telt(r)) return erbij(db, { persoon: r.persoon, van: r.van, tot: r.tot, uren: -r.uren || 0, soort: r.soort, wat: r.wat, bron: bron, ref: r.ref, zin: zin, akkoord_door: door, tegen: r.id }, 'goedgekeurd', door, nu);
  if (['gevraagd', 'twijfel', 'goedgekeurd'].includes(r.status)) zetStatus(db, r.id, status, door, nu, zin);   // ook een goedgekeurde regel die niet telt
  return null;
}

// ── personen: instelling (personen.json) + Nmbrs ──
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const dag10 = (s) => (typeof s === 'string' && goed(s.slice(0, 10)) ? s.slice(0, 10) : null);
const WEEK = ['hoursMonday', 'hoursTuesday', 'hoursWednesday', 'hoursThursday', 'hoursFriday', 'hoursSaturday', 'hoursSunday'];
const week = (w) => (w ? WEEK.map((k) => { const n = Number(w[k]); return n >= 0 && n <= 24 ? n : 0; }) : null);
function perMedewerker(data, veld) {   // Nmbrs geeft bij meer pagina's dezelfde persoon meer dan eens: samenvoegen
  const m = new Map();
  (Array.isArray(data) ? data : []).forEach((x) => { if (!x || typeof x.employeeId !== 'string') return; m.set(x.employeeId, (m.get(x.employeeId) || []).concat(Array.isArray(x[veld]) ? x[veld] : [])); });
  return m;
}
function sleutelVan(naam, bezet) {
  const b = norm(naam).replace(/ /g, '-').slice(0, 40) || 'medewerker';
  let s = b;
  for (let i = 2; bezet.has(s); i++) s = b + '-' + i;
  return s;
}
const extraVan = (c) => { const o = {}; ['groep', 'functie', 'week1', 'elders'].forEach((k) => { if (c && c[k]) o[k] = c[k]; }); return o; };   // wv5067: voor het beeld van de site
// n = { employments, schedules, personalinfo } (de data-lijsten uit Nmbrs); koppel = { nmbrs_id: sleutel } uit eerdere rondes; vanaf = wie daarna nog in dienst was. Geeft { personen, koppel }.
function personenBouw(config, n, koppel, vanaf = START + '-01-01') {
  const dienst = perMedewerker(n.employments, 'employments'), rooster = perMedewerker(n.schedules, 'schedules'), info = perMedewerker(n.personalinfo, 'info');
  const uit = [], nieuwKoppel = Object.assign({}, koppel), gebruikt = new Set();
  const cfg = (config.personen || []);
  const opSleutel = new Map(cfg.map((c) => [c.sleutel, c]));
  const bezet = new Set(cfg.map((c) => c.sleutel).concat(Object.values(nieuwKoppel)));
  for (const [id, ds] of dienst) {
    if ((config.niet || []).includes(id)) continue;
    const d = ds.map((x) => ({ van: dag10(x.startDate), tot: dag10(x.endDate) })).filter((x) => x.van).sort((a, b) => (a.van < b.van ? -1 : 1));
    if (!d.some((x) => !x.tot || x.tot >= vanaf)) continue;
    const pi = (info.get(id) || []).slice(-1)[0] || {}, bi = pi.basicInfo || {};
    const nmNaam = [bi.firstName, bi.prefix, bi.lastName].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(), geb = dag10((pi.birthInfo || {}).birthDate);
    let c = cfg.find((x) => x.nmbrs_id === id) || opSleutel.get(nieuwKoppel[id]);
    if (!c && geb) {   // iemand uit personen.json die Nmbrs nog niet kende: zelfde geboortedatum én een gelijk woord in de naam
      const w = new Set(norm(nmNaam).split(' ').filter((x) => x.length > 2));
      const k = cfg.filter((x) => !x.nmbrs_id && x.geboren === geb && norm(x.naam).split(' ').some((y) => y.length > 2 && w.has(y)));
      if (k.length === 1) c = k[0];
    }
    let sleutel = c ? c.sleutel : nieuwKoppel[id];
    if (!sleutel) { sleutel = sleutelVan(nmNaam, bezet); bezet.add(sleutel); }
    if (gebruikt.has(sleutel)) sleutel = sleutelVan(sleutel, bezet);
    gebruikt.add(sleutel); nieuwKoppel[id] = sleutel;
    const rs = (rooster.get(id) || []).map((x) => ({ van: dag10(x.startDate), uren: Number(x.hoursPerWeek) || 0, w1: week(x.week1), w2: week(x.week2), gemaakt: String(x.createdAt || '') })).filter((x) => x.van);
    uit.push({ sleutel, naam: c ? c.naam : nmNaam || sleutel, nmbrs_id: id, cao: c ? c.cao : null, contract: (c && c.contract) || null, dienst: d, rooster: rs, bron: 'Nmbrs', let_op: (c && c.let_op) || [], ...extraVan(c) });
  }
  cfg.forEach((c) => {
    if (gebruikt.has(c.sleutel) || !Array.isArray(c.dienst) || !Array.isArray(c.rooster)) return;
    uit.push({ sleutel: c.sleutel, naam: c.naam, nmbrs_id: null, cao: c.cao, contract: c.contract || null, dienst: c.dienst, rooster: c.rooster, bron: 'contract', let_op: c.let_op || [], ...extraVan(c) });
  });
  uit.sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
  return { personen: uit, koppel: nieuwKoppel };
}

// ── Nmbrs-aanvragen → grootboek ──
const NM_STATUS = { approved: 'goedgekeurd', requested: 'gevraagd', pending: 'gevraagd', open: 'gevraagd', submitted: 'gevraagd', new: 'gevraagd', rejected: 'afgewezen', declined: 'afgewezen', denied: 'afgewezen', cancelled: 'ingetrokken', canceled: 'ingetrokken', withdrawn: 'ingetrokken' };
const NM_GROEP = { 1: 'wettelijk', 2: 'bovenwettelijk', 3: 'plb', 4: 'overuren' };
function nmbrsRegel(persoon, r, groepen) {
  const van = dag10(r.startDate), tot = dag10(r.endDate) || van, uren = Number(r.hours);
  if (typeof r.leaveRequestsId !== 'string' || !r.leaveRequestsId || !van || tot < van || !(uren > 0 && uren <= 2000) || (ms(tot) - ms(van)) / 86400000 > 370) return null;
  const g = groepen[r.leaveGroupId], soort = NM_GROEP[g] || 'overig';
  const op = r.type === 'takeUp', bij = r.type === 'buildUp';
  let status = NM_STATUS[String(r.status || '').toLowerCase()] || 'twijfel', twijfel = status === 'twijfel' ? 'onbekende status in Aurore (' + String(r.status || 'leeg').slice(0, 30) + ')' : null;
  if (!NM_GROEP[g]) { twijfel = 'onbekende verlofgroep in Aurore'; } else if (!op && !bij) twijfel = 'onbekend soort aanvraag in Aurore';
  else if (bij && soort !== 'overuren') twijfel = 'Aurore boekt opbouw bij ' + SOORT_NAAM[soort] + '; het recht komt al uit de cao, dus dit telt niet mee';
  if (twijfel && status !== 'afgewezen' && status !== 'ingetrokken') status = 'twijfel';
  const u = Math.round(uren * 100) * (op ? -1 : 1), wat = op ? 'opname' : 'opbouw';
  const kern = [van, tot, u, soort, wat, status].join('|');
  return { persoon, van, tot, uren: u, soort, wat, bron: 'nmbrs', ref: r.leaveRequestsId, kern, status, zin: twijfel, bron_op: dag10(r.changedAt) || dag10(r.createdAt), akkoord_door: status === 'goedgekeurd' ? 'goedgekeurd in Aurore' : null };
}
// a = { jaren: { 2026: data, … } }, elk een compleet antwoord. Geeft tellingen en meldt bijzonderheden in meta 'nmbrs_punten'.
function nmbrsVerwerk(db, personen, a, groepen, vandaag, nu) {
  const opId = new Map(personen.filter((p) => p.nmbrs_id).map((p) => [p.nmbrs_id, p.sleutel]));
  const t = { gelezen: 0, nieuw: 0, gewijzigd: 0, weg: 0, dubbel: 0, overgeslagen: 0, geweigerd: 0 }, punten = [];
  const nieuw = new Map();
  Object.keys(a.jaren).forEach((j) => perMedewerker(a.jaren[j], 'EmployeeLeaveRequests').forEach((l, id) => {
    if (!opId.has(id)) return;
    l.forEach((r) => {
      const x = nmbrsRegel(opId.get(id), r || {}, groepen);
      if (!x) { t.overgeslagen++; punten.push({ persoon: opId.get(id), tekst: 'een regel in Aurore is niet te lezen (uren of datum ontbreekt)' }); return; }
      nieuw.set(x.ref, x);
    });
  }));
  t.gelezen = nieuw.size;
  const laatste = new Map();
  regels(db).forEach((r) => { if (r.bron === 'nmbrs' && r.ref && !r.tegen) laatste.set(r.ref, r); });   // hoogste id = laatste revisie
  const actief = (r) => !r.terug_id && ['goedgekeurd', 'gevraagd', 'twijfel'].includes(r.status);
  // verdwenen aanvragen: pas eraf als ze op twee verschillende dagen ontbraken, en nooit een grote groep tegelijk
  const jaren = new Set(Object.keys(a.jaren).map(Number)), was = metaLees(db, 'nmbrs_weg', {}), wordt = {};
  const levend = [...laatste.values()].filter((r) => actief(r) && jaren.has(jaarVan(r.van))), kwijt = levend.filter((r) => !nieuw.has(r.ref));
  const teVeel = kwijt.length > MAX_WEG && kwijt.length > levend.length * MAX_WEG_DEEL;
  if (teVeel) { t.geweigerd = kwijt.length; punten.push({ persoon: null, tekst: 'Aurore geeft ' + kwijt.length + ' verlofregels ineens niet meer; ze zijn blijven staan' }); }
  kwijt.forEach((r) => {
    const sinds = was[r.ref] || vandaag;
    if (!teVeel && sinds < vandaag) { eraf(db, r, 'nmbrs', 'ingetrokken', 'staat niet meer in Aurore', 'Nmbrs', nu); t.weg++; } else wordt[r.ref] = sinds;
  });
  metaZet(db, 'nmbrs_weg', wordt);
  nieuw.forEach((x) => {
    const L = laatste.get(x.ref);
    if (L && L.persoon === x.persoon && L.kern === x.kern && !L.terug_id && L.status === x.status) return;   // staat er al precies zo. Teruggedraaid, dubbel of met de hand beantwoord: Aurore is leidend (wv5067), dus opnieuw boeken; de oude revisie telt dan al niet meer of gaat er nu af
    if (!L && (x.status === 'afgewezen' || x.status === 'ingetrokken')) { erbij(db, x, x.status, 'Nmbrs', nu); t.nieuw++; return; }
    if (L) { eraf(db, L, 'nmbrs', 'vervangen', 'gewijzigd in Aurore', 'Nmbrs', nu); t.gewijzigd++; } else t.nieuw++;
    if (L && L.terug_id && L.terug_bron !== 'nmbrs') punten.push({ persoon: x.persoon, tekst: 'verlof van ' + nlDag(x.van) + ' was met de hand verbeterd; Aurore is leidend en telt weer' });
    erbij(db, x, x.status, 'Nmbrs', nu);
  });
  // dezelfde vrije dag ook met de hand of uit een bericht: Aurore wint, de andere regel blijft als bewijs staan. Per persoon + datums, want Nmbrs splitst wettelijk en bovenwettelijk.
  const alle = regels(db), nm = new Map();
  alle.forEach((r) => { if (r.bron === 'nmbrs' && r.wat === 'opname' && !r.tegen && !r.terug_id && telt(r)) { const k = r.persoon + '|' + r.van + '|' + r.tot; const y = nm.get(k) || { uren: 0, id: r.id }; y.uren += r.uren; nm.set(k, y); } });
  const los = new Map();
  alle.forEach((r) => { if (r.bron !== 'nmbrs' && r.wat === 'opname' && !r.tegen && !r.terug_id && SALDO.includes(r.soort) && ['goedgekeurd', 'gevraagd', 'twijfel'].includes(r.status)) { const k = r.persoon + '|' + r.van + '|' + r.tot; los.set(k, (los.get(k) || []).concat(r)); } });
  los.forEach((l, k) => { const y = nm.get(k); if (!y || Math.abs(l.reduce((s, r) => s + r.uren, 0) - y.uren) > 50) return; l.forEach((r) => { eraf(db, r, 'hand', 'dubbel', 'dubbel met Aurore (regel ' + y.id + ')', 'Socev', nu); t.dubbel++; }); });
  metaZet(db, 'nmbrs_punten', punten.slice(0, 40));
  return t;
}
// Recht: som van de rechtregels gelijkmaken aan de berekening; alleen het verschil boeken, met uitleg.
function rechtVerwerk(db, personen, jaren, nu) {
  const t = { geboekt: 0, onbekend: [] };
  const alle = regels(db);
  personen.forEach((p) => jaren.forEach((j) => {
    if (j < START) return;
    const r = rechtBereken(p, j);
    if (!r) { t.onbekend.push({ persoon: p.sleutel, jaar: j }); return; }
    ['wettelijk', 'bovenwettelijk', 'plb'].forEach((s) => {
      const ref = 'recht:' + j + ':' + s, eerder = alle.filter((x) => x.persoon === p.sleutel && x.bron === 'cao' && x.ref === ref && telt(x));
      const staat = eerder.reduce((n, x) => n + x.uren, 0), verschil = r[s] - staat;
      if (!verschil) return;
      const g = uur(Math.round(r.gem * 100)) + ' u per week';
      const zin = eerder.length ? 'recht aangepast naar ' + g + ' gemiddeld over ' + j + ': ' + uur(staat) + ' wordt ' + uur(r[s]) + ' u' : 'recht ' + j + ' bij ' + g + ' (' + CAO[p.cao].naam + ')';
      erbij(db, { persoon: p.sleutel, van: j + '-01-01', tot: j + '-12-31', uren: verschil, soort: s, wat: 'recht', bron: 'cao', ref, zin, akkoord_door: CAO[p.cao].naam }, 'goedgekeurd', 'Socev', nu);
      t.geboekt++;
    });
  }));
  return t;
}
function beginVerwerk(db, personen, nu) {   // één beginregel van 0 per soort op 1-1-2027 (David 23-12-2026)
  const alle = regels(db);
  personen.forEach((p) => {
    const eerste = p.dienst.map((x) => x.van).sort()[0] || START + '-01-01', dag = eerste > START + '-01-01' ? eerste : START + '-01-01';
    if (jaarVan(dag) !== START) return;
    SALDO.forEach((s) => {
      if (alle.some((x) => x.persoon === p.sleutel && x.ref === 'begin:' + s)) return;
      erbij(db, { persoon: p.sleutel, van: dag, tot: dag, uren: 0, soort: s, wat: 'begin', bron: 'hand', ref: 'begin:' + s, zin: 'begin op 0 (David, 23-12-2026)', bron_op: '2026-12-23', akkoord_door: 'David' }, 'goedgekeurd', 'Socev', nu);
    });
  });
}
const rechtJaren = (vandaag) => { const j = Math.max(START, jaarVan(vandaag)); return vandaag >= j + '-10-01' ? [j, j + 1] : [j]; };
// Wie dit jaar uit dienst ging of gaat en dus niet in het grootboek staat (dat begint bij START): alleen voor het beeld van de site, met de eigen Aurore-regels erbij. Geen saldo, niet op het A4.
function eruitBouw(d, b, groepen) {
  const mee = new Set(b.personen.map((p) => p.nmbrs_id)), l = personenBouw(d.config, d, b.koppel, jaarVan(d.vandaag) + '-01-01').personen.filter((p) => p.nmbrs_id && !mee.has(p.nmbrs_id));
  return l.map((p) => { const rs = new Map(); Object.values(d.jaren).forEach((x) => (perMedewerker(x, 'EmployeeLeaveRequests').get(p.nmbrs_id) || []).forEach((r) => { const y = nmbrsRegel(p.sleutel, r || {}, groepen); if (y) rs.set(y.ref, { van: y.van, tot: y.tot, uren: y.uren, soort: y.soort, wat: y.wat, bron: 'nmbrs', status: y.status, bron_op: y.bron_op }); })); return Object.assign(p, { let_op: [], regels: [...rs.values()] }); });
}
const INSTEL = ['initialen', 'buiten_vast', 'schoolvakanties', 'goedkeurders', 'ook'];   // uit personen.json, voor verlof-beeld.js
const instelVan = (c) => Object.fromEntries(INSTEL.filter((k) => c[k]).map((k) => [k, c[k]]));
// De hele ronde in één transactie. d = { config, jaren: {jaar: data}, groepen: [..], employments, schedules, personalinfo, vandaag, nu }
function ronde(db, d) {
  return samen(db, () => {
    const caos = metaLees(db, 'cao', {});
    const b = personenBouw(d.config, d, metaLees(db, 'koppel', {}));
    if (!b.personen.some((p) => p.nmbrs_id)) throw new Fout(502, 'Aurore gaf geen enkele medewerker; niets veranderd');
    b.personen.forEach((p) => { if (!p.cao && caos[p.sleutel]) p.cao = caos[p.sleutel]; });
    const oud = metaLees(db, 'stand', null);   // wie nu ontbreekt maar eerder in de stand stond, blijft met zijn laatste gegevens
    (oud ? oud.personen : []).forEach((p) => { if (!b.personen.some((x) => x.sleutel === p.sleutel) && !(d.config.niet || []).includes(p.nmbrs_id)) b.personen.push(Object.assign({}, p, { niet_in_nmbrs: true })); });
    const groepen = {}; (d.groepen || []).forEach((g) => { groepen[g.leaveGroupId] = String(g.group); });
    if (!Object.values(groepen).includes('1')) throw new Fout(502, 'Aurore gaf de verlofgroepen niet; niets veranderd');
    metaZet(db, 'koppel', b.koppel);
    beginVerwerk(db, b.personen, d.nu);
    const n = nmbrsVerwerk(db, b.personen, { jaren: d.jaren }, groepen, d.vandaag, d.nu);
    const r = rechtVerwerk(db, b.personen, rechtJaren(d.vandaag), d.nu);
    metaZet(db, 'stand', { op: d.nu, personen: b.personen, punten: Array.isArray(d.config.punten) ? d.config.punten : [], instel: instelVan(d.config), eruit: eruitBouw(d, b, groepen) });
    return { personen: b.personen.length, nmbrs: n, recht: r.geboekt, recht_onbekend: r.onbekend.length };
  });
}

// ── stand ──
function jaarStand(rs, p, jaar, vandaag) {   // rs = regels van deze persoon; honderdsten per soort
  const uit = {}, vorig = jaar > START ? jaarStand(rs, p, jaar - 1, (jaar - 1) + '-12-31') : null;
  SALDO.forEach((s) => { uit[s] = { begin: vorig ? vorig[s].over : 0, recht: 0, opgebouwd: 0, opgenomen: 0, gepland: 0, erbij: 0, correctie: 0, verval: 0, over: 0 }; });
  let voorJuli = 0;
  rs.forEach((r) => {
    if (!telt(r) || !uit[r.soort]) return;
    const x = uit[r.soort];
    if (r.wat === 'opname') {
      if (jaarVan(r.van) > jaar || jaarVan(r.tot) < jaar) return;
      verdeel(p, r.van, r.tot, r.uren).forEach(([d, u]) => {
        if (jaarVan(d) !== jaar) return;
        if (d <= vandaag) x.opgenomen -= u; else x.gepland -= u;
        if (r.soort === 'wettelijk' && d < jaar + '-07-01') voorJuli -= u;
      });
    } else if (jaarVan(r.tot) === jaar) {
      if (r.wat === 'begin') x.begin += r.uren; else if (r.wat === 'recht') x.recht += r.uren; else if (r.wat === 'opbouw') x.erbij += r.uren; else x.correctie += r.uren;
    }
  });
  const op = vandaag >= jaar + '-12-31' ? null : rechtBereken(p, jaar, vandaag < jaar + '-01-01' ? (jaar - 1) + '-12-31' : vandaag);
  SALDO.forEach((s) => {
    const x = uit[s];
    x.opgebouwd = s === 'overuren' ? x.erbij : op ? Math.min(op[s], x.recht) : x.recht;
    // wettelijke uren uit een vorig jaar vervallen op 1 juli (cao 8.1a, Hidha 7.2.1); wat vóór juli is opgenomen gaat er eerst af
    if (s === 'wettelijk') { x.oud = Math.max(0, x.begin - voorJuli); if (vandaag >= jaar + '-07-01') x.verval = x.oud; }
    x.over = x.begin + x.recht + x.erbij + x.correctie - x.opgenomen - x.gepland - x.verval;
  });
  return uit;
}
function rijVan(p, st) {
  const v = (k) => VAKANTIE.reduce((n, s) => n + st[s][k], 0);
  return { begin: v('begin'), recht: v('recht'), opgebouwd: v('opgebouwd'), opgenomen: v('opgenomen'), gepland: v('gepland'), correctie: v('correctie') + v('erbij') - v('verval'), over: v('over'), plb: st.plb.over, overuren: st.overuren.over };
}
// Vrije periodes: opnames met dezelfde datums samen (Nmbrs splitst wettelijk/bovenwettelijk). dagen = alleen dagen d met test(d).
function periodes(rs, p, statussen, test) {
  const m = new Map();
  rs.forEach((r) => {
    if (r.wat !== 'opname' || r.tegen || r.terug_id || !statussen.includes(r.status) || (r.status === 'goedgekeurd' && !telt(r))) return;
    const u = r.uren ? verdeel(p, r.van, r.tot, r.uren).reduce((n, [d, x]) => (test(d) ? n - x : n), 0) : 0;
    if (r.uren ? !u : !(test(r.van) || test(r.tot))) return;
    const k = r.van + '|' + r.tot + '|' + (r.status === 'goedgekeurd' ? '' : r.status), y = m.get(k) || { van: r.van, tot: r.tot, uren: 0, soorten: [], status: r.status, bron_op: r.bron_op, gemaakt_op: r.gemaakt_op };
    y.uren += u; if (!y.soorten.includes(r.soort)) y.soorten.push(r.soort);
    m.set(k, y);
  });
  return [...m.values()].sort((a, b) => (a.van < b.van ? -1 : a.van > b.van ? 1 : 0));
}
// Open punten: alles wat iemand moet nakijken. Nooit een correctie.
function puntenVan(rs, p, jaar, st, vandaag) {
  const uit = [];
  const zeg = (soort, tekst) => uit.push({ persoon: p.sleutel, naam: p.naam, soort, tekst });
  (p.let_op || []).forEach((x) => { if (!x.tot || vandaag <= x.tot) zeg('let-op', aurore(x.tekst)); });
  if (!p.cao) zeg('cao', 'nieuw in Aurore; welke cao geldt is nog niet bekend, tot dan is er geen recht geboekt');
  else if (gemWeekuren(p, jaar) === null) zeg('uren', 'het aantal uren per week ontbreekt in Aurore; het recht is niet bijgewerkt');
  if (p.bron === 'contract' && p.dienst[0] && vandaag > plus(p.dienst[0].van, 31)) zeg('nmbrs', 'staat nog niet in Aurore; de uren komen uit het contract');
  if (p.niet_in_nmbrs) zeg('nmbrs', 'staat niet meer in Aurore; de laatst bekende gegevens gelden');
  rs.forEach((r) => { if (r.status === 'twijfel' && !UIT_BERICHT.includes(r.bron) && !r.terug_id && jaarVan(r.tot) >= Math.max(jaar, START)) zeg('twijfel', nlDag(r.van) + (r.tot !== r.van ? ' t/m ' + nlDag(r.tot) : '') + ', ' + uur(Math.abs(r.uren)) + ' u: ' + aurore(r.zin || 'onduidelijk of dit is goedgekeurd')); });
  // meer uren dan het rooster in die dagen, of een vrije dag op een feestdag
  const perDag = new Map();
  rs.forEach((r) => { if (r.wat === 'opname' && telt(r) && SALDO.includes(r.soort) && jaarVan(r.tot) >= jaar && jaarVan(r.van) <= jaar && r.uren) verdeel(p, r.van, r.tot, r.uren).forEach(([d, u]) => perDag.set(d, (perDag.get(d) || 0) - u)); });
  // per week vergeleken (bij een om-de-weekrooster is de verdeling per dag een gemiddelde); een geruilde dag zonder vast rooster mag tot 10 uur
  const weken = new Map();
  [...perDag.entries()].filter(([d, u]) => jaarVan(d) === jaar && u > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1)).forEach(([d, u]) => {
    const r = roosterOp(p, d), kaal = r ? Math.max(Number((r.w1 || [])[weekdag(d)]) || 0, Number((r.w2 || [])[weekdag(d)]) || 0) : 0, vrij = feest(d) && kaal > 0;
    const k = plus(d, -weekdag(d)), w = weken.get(k) || { van: d, tot: d, uren: 0, mag: 0, buiten: false, feest: null };
    w.tot = d; w.uren += u; w.mag += vrij ? 0 : kaal > 0 ? kaal * 100 : 1000; if (!inDienst(p, d)) w.buiten = true; if (vrij) w.feest = feest(d);
    weken.set(k, w);
  });
  weken.forEach((w) => {
    if (!w.buiten && w.uren <= w.mag + 25) return;
    const wanneer = nlDag(w.van) + (w.van === w.tot ? '' : ' t/m ' + nlDag(w.tot));
    zeg('rooster', w.buiten ? 'verlof op ' + wanneer + ', buiten het dienstverband' : w.feest && w.van === w.tot ? 'verlof op ' + wanneer + ' (' + w.feest + '): een feestdag kost geen uren' : 'verlof ' + wanneer + ': ' + uur(w.uren) + ' u, het rooster geeft in die dagen ' + uur(w.mag) + ' u');
  });
  if (st.wettelijk.oud > 0) zeg('verval', vandaag >= jaar + '-07-01' ? uur(st.wettelijk.oud) + ' wettelijke uren uit ' + (jaar - 1) + ' tellen sinds 1 juli niet meer mee (kan anders zijn bij ziekte of zonder waarschuwing vooraf)' : uur(st.wettelijk.oud) + ' wettelijke uren uit ' + (jaar - 1) + ' vervallen op 1 juli ' + jaar);
  const v = rijVan(p, st);
  if (v.over < 0 && v.recht) zeg('tekort', 'meer vakantie opgenomen of gepland dan er is: ' + uur(v.over) + ' u');
  return uit;
}
function zichtbaar(p, jaar) { return p.dienst.some((x) => x.van <= jaar + '-12-31' && (!x.tot || x.tot >= jaar + '-01-01')); }
const AANGEVRAAGD = 'aangevraagd in Aurore, nog niet goedgekeurd', NIET_TERUG = 'niet teruggezien in Aurore';
function scherm(db, jaar, vandaag, echt) {   // echt = de dag van nu, als vandaag een andere standdatum is (A4)
  const stand = metaLees(db, 'stand', null);
  if (!stand) return { leeg: true, jaar, personen: [], verzoeken: [], punten: [], nmbrs_op: null };
  const alle = regels(db), per = new Map();
  alle.forEach((r) => { if (!per.has(r.persoon)) per.set(r.persoon, []); per.get(r.persoon).push(r); });
  const personen = [], verzoeken = [];
  let punten = [];
  stand.personen.filter((p) => zichtbaar(p, jaar)).forEach((p) => {
    const rs = per.get(p.sleutel) || [], st = jaarStand(rs, p, jaar, vandaag), po = puntenVan(rs, p, jaar, st, vandaag), r = roosterOp(p, vandaag < jaar + '-01-01' ? jaar + '-01-01' : vandaag > jaar + '-12-31' ? jaar + '-12-31' : vandaag);
    personen.push(Object.assign({ sleutel: p.sleutel, naam: p.naam, cao: p.cao, weekuren: r ? Math.round(r.uren * 100) : null, uit: (p.dienst.slice(-1)[0] || {}).tot || null, punten: po.length }, rijVan(p, st)));
    punten = punten.concat(po);
    periodes(rs.filter((r2) => r2.bron === 'nmbrs'), p, ['gevraagd'], () => true).forEach((x) => verzoeken.push(Object.assign({ persoon: p.sleutel, naam: p.naam, ids: [], bron: 'nmbrs', zin: null, waarom: AANGEVRAAGD }, x)));
  });
  // wat Aurore mist: dezelfde lijst als op de site (verlof-beeld.js); genegeerd telt apart
  const lijst = require('./verlof-beeld.js').openLijst(db, { vandaag: echt || vandaag }), wie = new Map(personen.map((x) => [x.sleutel, x.naam]));
  let genegeerd = 0;
  lijst.forEach((o) => { if (!wie.has(o.wie)) return; if (o.genegeerd) { genegeerd++; return; }
    verzoeken.push({ persoon: o.wie, naam: wie.get(o.wie), ids: [], id: o.id, wat: o.soort, van: o.van, tot: o.tot, uren: o.dagen.reduce((n, x) => n + (x[1] || 0), 0), soorten: [o.potje || 'wettelijk'], status: 'niet_in_aurore', bron: o.bronnen[0] ? o.bronnen[0].bron : null, bron_op: o.bronnen[0] ? o.bronnen[0].op : null,
      bronnen: o.bronnen, zin: o.zinnen[0] ? o.zinnen[0].zin : null, waarom: NIET_TERUG + (o.deels ? ' (een deel wel)' : '') + (o.twijfel ? '; ' + o.twijfel : ''), dagen: o.dagen, erbij: o.erbij }); });
  metaLees(db, 'nmbrs_punten', []).forEach((x) => punten.push({ persoon: x.persoon, naam: (stand.personen.find((p) => p.sleutel === x.persoon) || {}).naam || 'Aurore', soort: 'nmbrs', tekst: aurore(x.tekst) }));
  metaLees(db, 'bericht_punten', []).forEach((x) => punten.push({ persoon: x.persoon, naam: (stand.personen.find((p) => p.sleutel === x.persoon) || {}).naam || 'Bericht', soort: 'bericht', tekst: aurore(x.tekst) }));
  Object.entries(metaLees(db, 'bericht_bronnen', {})).forEach(([b, dag]) => { if (ms(echt || vandaag) - ms(dag) > 3 * 86400000) punten.push({ persoon: null, naam: BRON_NAAM[b] || b, soort: 'oud', tekst: 'voor het laatst nagekeken op verlof op ' + nlDag(dag) }); });
  (stand.punten || []).forEach((x) => { if (!x.tot || vandaag <= x.tot) punten.push({ persoon: null, naam: x.naam || 'Iedereen', soort: 'let-op', tekst: aurore(x.tekst) }); });   // algemeen punt uit personen.json, met einddatum
  if (ms(echt || vandaag) - ms(stand.op.slice(0, 10)) > 3 * 86400000) punten.unshift({ persoon: null, naam: 'Aurore', soort: 'oud', tekst: 'Aurore is voor het laatst gelezen op ' + nlDag(stand.op.slice(0, 10)) });
  const totaal = {};
  ['begin', 'recht', 'opgebouwd', 'opgenomen', 'gepland', 'correctie', 'over', 'plb', 'overuren'].forEach((k) => { totaal[k] = personen.reduce((n, x) => n + x[k], 0); });
  return { jaar, start: START, vandaag, nmbrs_op: stand.op, personen, totaal, verzoeken, genegeerd, punten };
}
const persoonVan = (db, sleutel) => { const s = metaLees(db, 'stand', null); return s ? s.personen.find((p) => p.sleutel === sleutel) || null : null; };
function detail(db, sleutel, jaar, vandaag) {
  const p = persoonVan(db, sleutel);
  if (!p) throw new Fout(404, 'onbekende medewerker');
  const rs = regels(db, sleutel), st = jaarStand(rs, p, jaar, vandaag), rec = rechtBereken(p, jaar);
  return { jaar, vandaag, persoon: { sleutel: p.sleutel, naam: p.naam, cao: p.cao, cao_naam: p.cao ? CAO[p.cao].naam : null, gem_weekuren: rec ? Math.round(rec.gem * 100) : null, dienst: p.dienst.slice(-1)[0] || null, bron: p.bron },
    contract: p.contract, soorten: st, rij: rijVan(p, st), punten: puntenVan(rs, p, jaar, st, vandaag),
    regels: rs.filter((r) => !UIT_BERICHT.includes(r.bron) && jaarVan(r.tot) >= jaar && jaarVan(r.van) <= jaar && !(r.wat === 'begin' && !r.uren && r.soort !== 'wettelijk')).sort((a, b) => (a.van < b.van ? 1 : a.van > b.van ? -1 : b.id - a.id))
      .map((r) => ({ id: r.id, van: r.van, tot: r.tot, uren: r.uren, soort: r.soort, wat: r.wat, bron: r.bron, bron_op: r.bron_op, zin: r.zin && aurore(r.zin), status: r.status, telt: telt(r), status_door: r.status_door && aurore(r.status_door), akkoord_door: r.akkoord_door && aurore(r.akkoord_door), tegen: r.tegen, terug: r.terug_id, gemaakt_op: r.gemaakt_op })) };
}

// ── met de hand: er is geen route meer (wv5067); alleen voor een correctie door de machinekamer. Een opname met de hand telt niet, een correctie of beginstand wel. ──
const tekst = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
function handRegel(db, d, vandaag, nu) {   // d: { persoon, wat, soort, van, tot, uren (getal), status?, zin?, vervangt? }
  const p = persoonVan(db, String(d.persoon || ''));
  if (!p) throw new Fout(404, 'onbekende medewerker');
  if (!SOORTEN.includes(d.soort)) throw new Fout(400, 'kies een soort verlof');
  if (!['opname', 'opbouw', 'correctie', 'begin'].includes(d.wat)) throw new Fout(400, 'kies wat het is');
  const van = String(d.van || ''), tot = String(d.tot || '') || van;
  if (!goed(van) || !goed(tot) || tot < van || ms(tot) - ms(van) > 370 * 86400000) throw new Fout(400, 'de datums kloppen niet');
  const u = Math.round(Number(String(d.uren == null || d.uren === '' ? 0 : d.uren).replace(',', '.')) * 100);
  if (!Number.isFinite(u) || Math.abs(u) > 200000 || (d.wat !== 'correctie' && d.wat !== 'begin' && u < 0)) throw new Fout(400, 'de uren kloppen niet');
  if (!u && SALDO.includes(d.soort)) throw new Fout(400, 'vul het aantal uren in');
  if ((d.wat === 'begin' || d.wat === 'correctie') && !SALDO.includes(d.soort)) throw new Fout(400, 'dit kan alleen bij vakantie, PLB of overuren');
  if (d.wat === 'begin' && van !== START + '-01-01') throw new Fout(400, 'een beginstand geldt op 1-1-' + START);
  const status = d.status === 'gevraagd' ? 'gevraagd' : 'goedgekeurd';
  return samen(db, () => {
    if (d.vervangt != null) {
      const oud = regels(db, p.sleutel).find((r) => r.id === Number(d.vervangt));
      if (!oud) throw new Fout(404, 'die regel bestaat niet');
      if (oud.terug_id || oud.tegen || oud.bron === 'cao' || !['goedgekeurd', 'gevraagd', 'twijfel'].includes(oud.status)) throw new Fout(409, 'die regel is al verbeterd of niet te verbeteren');
      eraf(db, oud, 'hand', 'vervangen', 'verbeterd door David', 'David', nu);
    }
    const id = erbij(db, { persoon: p.sleutel, van, tot, uren: d.wat === 'opname' ? (-u || 0) : u, soort: d.soort, wat: d.wat, bron: 'hand', zin: tekst(d.zin, 300) || null, bron_op: vandaag, akkoord_door: status === 'goedgekeurd' ? 'David' : null }, status, 'David', nu);
    return { id };
  });
}
function handStatus(db, d, nu) {   // d: { ids: [..], status: goedgekeurd | afgewezen | ingetrokken }
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(Number).filter(Number.isInteger).slice(0, 20);
  if (!ids.length || !['goedgekeurd', 'afgewezen', 'ingetrokken'].includes(d.status)) throw new Fout(400, 'regel of status ontbreekt');
  return samen(db, () => {
    const alle = regels(db);
    let n = 0;
    ids.forEach((id) => {
      const r = alle.find((x) => x.id === id);
      if (!r) throw new Fout(404, 'die regel bestaat niet');
      if (r.terug_id || r.tegen || r.bron === 'cao') throw new Fout(409, 'die regel is al verbeterd of niet te verbeteren');
      if (d.status === 'ingetrokken') { if (!['goedgekeurd', 'gevraagd', 'twijfel'].includes(r.status)) throw new Fout(409, 'die regel telt al niet mee'); eraf(db, r, 'hand', 'ingetrokken', 'weggehaald door David', 'David', nu); } else {
        if (r.status !== 'gevraagd' && r.status !== 'twijfel') throw new Fout(409, 'dit verzoek is al beantwoord');
        zetStatus(db, id, d.status, 'David', nu, null);
      }
      n++;
    });
    return { n };
  });
}
function handCao(db, d, nu) {
  const p = persoonVan(db, String(d.persoon || ''));
  if (!p) throw new Fout(404, 'onbekende medewerker');
  if (!CAO[d.cao]) throw new Fout(400, 'kies een cao');
  if (p.cao) throw new Fout(409, 'de cao staat al vast');
  return samen(db, () => {
    const c = metaLees(db, 'cao', {}); c[p.sleutel] = d.cao; metaZet(db, 'cao', c);
    const s = metaLees(db, 'stand', null); s.personen.forEach((x) => { if (x.sleutel === p.sleutel) x.cao = d.cao; }); metaZet(db, 'stand', s);
    return rechtVerwerk(db, s.personen.filter((x) => x.sleutel === p.sleutel), rechtJaren(nu.slice(0, 10)), nu);
  });
}

// ── A4 ──
const MAAND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const TERUG_ZIN = /^(?:gewijzigd in (?:Nmbrs|Aurore)|staat niet meer in (?:Nmbrs|Aurore)|verbeterd door David|weggehaald door David)$/;   // wv5035: het blad gaat vanzelf naar Cynthia, dus alleen vaste redenen; Davids eigen A4 (knop) houdt de volledige toelichting
function a4Data(db, dag, vandaag, vanzelf) {   // stand per dag (de 1e van de maand); mutaties van de maand ervoor
  const jaar = jaarVan(dag), s = scherm(db, jaar, dag, vandaag), stand = metaLees(db, 'stand', null);
  if (s.leeg) throw new Fout(409, 'er is nog geen stand uit Aurore');
  const vm = plus(dag.slice(0, 8) + '01', -1).slice(0, 7), inM = (d) => d.slice(0, 7) === vm, mut = [], komend = [];
  stand.personen.filter((p) => zichtbaar(p, jaar)).forEach((p) => {
    const rs = regels(db, p.sleutel), kort = (l) => l.map((x) => SOORT_NAAM[x]).join(' + ');
    periodes(rs, p, ['goedgekeurd'], inM).forEach((x) => mut.push({ naam: p.naam, van: x.van, tot: x.tot, uren: -x.uren, tekst: VRIJ.includes(x.soorten[0]) ? kort(x.soorten) : 'opgenomen' + (x.soorten.some((q) => !VAKANTIE.includes(q)) ? ' (' + kort(x.soorten) + ')' : '') }));
    // nagekomen: pas in deze maand in Aurore gezet of gewijzigd, over een eerdere maand
    periodes(rs, p, ['goedgekeurd'], () => true).filter((x) => x.tot.slice(0, 7) < vm && x.bron_op && inM(x.bron_op)).forEach((x) => mut.push({ naam: p.naam, van: x.van, tot: x.tot, uren: -x.uren, tekst: 'nagekomen: opgenomen' }));
    rs.forEach((r) => {
      if (!telt(r) || r.tegen || r.terug_id) return;
      if (r.wat === 'opbouw' && (inM(r.tot) || (r.tot.slice(0, 7) < vm && r.bron_op && inM(r.bron_op)))) mut.push({ naam: p.naam, van: r.van, tot: r.tot, uren: r.uren, tekst: SOORT_NAAM[r.soort] + ' erbij' });
      if ((r.wat === 'correctie' || (r.wat === 'begin' && r.uren)) && inM(r.gemaakt_op)) mut.push({ naam: p.naam, van: r.van, tot: r.tot, uren: r.uren, tekst: r.wat === 'begin' ? 'beginstand ' + SOORT_NAAM[r.soort] : 'correctie ' + SOORT_NAAM[r.soort] });
      if (r.wat === 'recht' && inM(r.gemaakt_op) && /^recht aangepast/.test(r.zin || '')) mut.push({ naam: p.naam, van: r.gemaakt_op.slice(0, 10), tot: r.gemaakt_op.slice(0, 10), uren: r.uren, tekst: 'recht ' + SOORT_NAAM[r.soort] + ' aangepast' });
    });
    // tegenregels van iets dat vóór deze maand al in het grootboek stond
    rs.forEach((r) => { if (!r.tegen || !telt(r) || !inM(r.gemaakt_op)) return; const o = rs.find((x) => x.id === r.tegen); if (o && o.gemaakt_op.slice(0, 7) < vm) mut.push({ naam: p.naam, van: r.van, tot: r.tot, uren: r.uren, tekst: 'teruggedraaid (' + (vanzelf && !TERUG_ZIN.test(r.zin || '') ? 'verbeterd' : aurore(r.zin || 'verbeterd')) + ')' }); });
    periodes(rs, p, ['goedgekeurd'], (d) => d >= dag).forEach((x) => komend.push({ naam: p.naam, van: x.van, tot: x.tot, uren: x.uren, tekst: (VRIJ.includes(x.soorten[0]) || !VAKANTIE.includes(x.soorten[0]) ? kort(x.soorten) : '') }));
  });
  mut.sort((a, b) => a.naam.localeCompare(b.naam, 'nl') || (a.van < b.van ? -1 : 1));
  komend.sort((a, b) => (a.van < b.van ? -1 : a.van > b.van ? 1 : a.naam.localeCompare(b.naam, 'nl')));
  // onder aan het A4 (wv5034, wv5067): wat in Aurore nog niet is goedgekeurd en wat daar niet is teruggezien; nooit de zin uit het gesprek, want dit blad gaat naar Cynthia
  const stuk = (x) => nlDag(x.van) + (x.tot === x.van ? '' : ' t/m ' + nlDag(x.tot)), opEen = (l) => l.map((x) => nlDag(x[0])).join(' en '), gezien = (l) => l.map((b) => BRON_NAAM[b.bron] + (b.op ? ' ' + nlDag(b.op) : '')).join(', ');
  const vraag = s.verzoeken.map((x) => ({ naam: x.naam, tekst: x.wat === 'ruil' ? (x.erbij.length ? 'werkt ' + opEen(x.erbij) + ' in plaats van ' : 'geruild: niet op ') + opEen(x.dagen) + ' (' + gezien(x.bronnen) + '): ' + x.waarom
    : 'vrij ' + stuk(x) + (x.uren ? ', ' + uur(x.uren) + ' u' : '') + (x.soorten[0] && !VAKANTIE.includes(x.soorten[0]) ? ' ' + SOORT_NAAM[x.soorten[0]] : '') + ' (' + gezien(x.bronnen || [{ bron: 'nmbrs', op: x.bron_op }]) + '): ' + x.waarom }));
  const punten = vraag.concat(s.punten.map((x) => ({ naam: x.naam, tekst: x.tekst })));
  return { dag, jaar, maand: MAAND[Number(vm.slice(5)) - 1] + ' ' + vm.slice(0, 4), maand_jaar: Number(vm.slice(0, 4)), vorig_jaar: Number(vm.slice(0, 4)) < jaar, gemaakt: vandaag, nmbrs_op: s.nmbrs_op.slice(0, 10), personen: s.personen, totaal: s.totaal, mutaties: mut, komend, punten };
}
const NIVEAUS = [{ pt: 9, rij: 2.6 }, { pt: 8.4, rij: 2 }, { pt: 7.8, rij: 1.5 }, { pt: 7.2, rij: 1.1 }, { pt: 7.2, rij: 1.1, kort: true }, { pt: 6.8, rij: 0.8, kort: true, max: 12 }];
function a4Html(g, niveau) {
  const n = NIVEAUS[niveau], esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const u2 = (h) => (h < 0 ? '−' : '') + (Math.abs(h) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.'), plusU = (h) => (h > 0 ? '+' : '') + u2(h);
  const kd = (d) => Number(d.slice(8, 10)) + '-' + Number(d.slice(5, 7)), per = (x, j) => (jaarVan(x.van) !== j || jaarVan(x.tot) !== j ? (x.van === x.tot ? nlDag(x.van) : kd(x.van) + ' t/m ' + nlDag(x.tot)) : x.van === x.tot ? kd(x.van) : kd(x.van) + ' t/m ' + kd(x.tot));
  const totaalPer = (l) => { const m = new Map(); l.forEach((x) => { const y = m.get(x.naam) || { naam: x.naam, n: 0, uren: 0, van: x.van, tot: x.tot }; y.n++; y.uren += x.uren; if (x.van < y.van) y.van = x.van; if (x.tot > y.tot) y.tot = x.tot; m.set(x.naam, y); }); return [...m.values()]; };
  const knip = (l, wat) => (n.max && l.length > n.max ? l.slice(0, n.max).concat('<tr><td colspan="4" class="z">en nog ' + (l.length - n.max) + ' ' + wat + '</td></tr>') : l);
  const lijst = (l, teken) => (n.kort ? totaalPer(l).map((x) => '<tr><td>' + esc(x.naam) + '</td><td>' + esc(per(x, teken ? g.maand_jaar : g.jaar)) + '</td><td>' + x.n + (x.n === 1 ? ' regel' : ' regels') + '</td><td class="g">' + (teken ? plusU(x.uren) : u2(x.uren)) + '</td></tr>')
    : l.map((x) => '<tr><td>' + esc(x.naam) + '</td><td>' + esc(per(x, teken ? g.maand_jaar : g.jaar)) + '</td><td>' + esc(x.tekst) + '</td><td class="g">' + (x.uren ? (teken ? plusU(x.uren) : u2(x.uren)) : '') + '</td></tr>'));
  const rij = (x, t) => '<td class="g">' + u2(x.begin) + '</td><td class="g">' + u2(x.recht) + '</td><td class="g">' + u2(x.opgenomen) + '</td><td class="g">' + u2(x.gepland) + '</td>' + (corr ? '<td class="g">' + (x.correctie ? plusU(x.correctie) : '') + '</td>' : '') + '<td class="g ' + (t ? '' : 'o') + '">' + u2(x.over) + '</td><td class="g">' + (x.cao === 'hidha' ? '' : u2(x.plb)) + '</td><td class="g">' + u2(x.overuren) + '</td>';
  const corr = g.personen.some((x) => x.correctie);
  const punten = g.punten.map((x) => '<li><b>' + esc(x.naam) + '</b>: ' + esc(x.tekst) + '</li>');
  const pk = n.max && punten.length > n.max ? punten.slice(0, n.max).concat('<li>en nog ' + (punten.length - n.max) + ' punten</li>') : punten;
  return '<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Verlofoverzicht Tolgaarde ' + esc(nlDag(g.dag)) + '</title><style>' +
    'body{font-family:"Liberation Sans",Arial,Helvetica,sans-serif;font-size:' + n.pt + 'pt;color:#5B5C60;margin:0;line-height:1.3}' +
    'h1{font-size:' + (n.pt + 6) + 'pt;margin:0 0 1mm;color:#5B5C60}h2{font-size:' + (n.pt + 1.6) + 'pt;margin:' + (n.rij + 2) + 'mm 0 1mm;color:#5B5C60}p{margin:0 0 1.5mm}' +
    'table{border-collapse:collapse;width:100%}td,th{padding:' + (n.rij / 2.4).toFixed(2) + 'mm 1.2mm;text-align:left;vertical-align:top;border-bottom:.3pt solid #d5d6d8}th{border-bottom:1pt solid #88898C;font-weight:bold}' +
    '.g{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.o{font-weight:bold}tfoot td{border-top:1pt solid #88898C;border-bottom:0;font-weight:bold}.z{color:#88898C}' +
    '.n td:first-child,.n td:nth-child(2){white-space:nowrap}.twee{width:100%;border-spacing:0}.twee>tbody>tr>td{border:0;padding:0;width:56%}.twee>tbody>tr>td+td{padding-left:6mm;width:44%}ul{margin:0;padding-left:4mm}li{margin:0 0 .5mm}.r{border-top:1.6pt solid #ED1C24;width:18mm;margin:0 0 2mm}</style></head><body>' +
    '<h1>Verlofoverzicht per ' + Number(g.dag.slice(8)) + ' ' + MAAND[Number(g.dag.slice(5, 7)) - 1] + ' ' + g.jaar + '</h1><div class="r"></div>' +
    '<p class="z">In uren. Over = begin + recht − opgenomen − gepland' + (corr ? ' + bij/af' : '') + '. Gegevens uit Aurore van ' + esc(nlDag(g.nmbrs_op)) + ', gemaakt op ' + esc(nlDag(g.gemaakt)) + '.</p>' +
    '<table><thead><tr><th>Naam</th><th class="g">Uren/week</th><th class="g">Begin</th><th class="g">Recht ' + g.jaar + '</th><th class="g">Opgenomen</th><th class="g">Gepland</th>' + (corr ? '<th class="g">Bij/af</th>' : '') + '<th class="g">Over</th><th class="g">PLB over</th><th class="g">Overuren</th></tr></thead><tbody>' +
    g.personen.map((x) => '<tr><td>' + esc(x.naam) + (x.uit && x.uit <= g.jaar + '-12-31' ? ' <span class="z">(t/m ' + esc(kd(x.uit)) + ')</span>' : '') + '</td><td class="g">' + (x.weekuren == null ? '?' : u2(x.weekuren)) + '</td>' + rij(x) + '</tr>').join('') +
    '</tbody><tfoot><tr><td>Totaal</td><td class="g">' + u2(g.personen.reduce((a, x) => a + (x.weekuren || 0), 0)) + '</td>' + rij(g.totaal, true) + '</tr></tfoot></table>' +
    '<table class="twee"><tbody><tr><td><h2>Mutaties in ' + esc(g.maand) + '</h2>' + (g.vorig_jaar ? '<p class="z">Hoort bij ' + (g.jaar - 1) + ', telt niet mee in de stand hierboven.</p>' : '') +
    (g.mutaties.length ? '<table class="n"><tbody>' + knip(lijst(g.mutaties, true), 'regels').join('') + '</tbody></table>' : '<p>Geen.</p>') + '</td><td><h2>Komend verlof</h2>' +
    (g.komend.length ? '<table class="n"><tbody>' + knip(lijst(g.komend, false), 'regels').join('') + '</tbody></table>' : '<p>Nog niets bekend.</p>') + '</td></tr></tbody></table>' +
    '<h2>Nog open of onduidelijk</h2>' + (pk.length ? '<ul>' + pk.join('') + '</ul>' : '<p>Niets.</p>') + '</body></html>';
}
// Aantal bladzijden in een pdf van Chromium (Skia schrijft de paginaobjecten leesbaar); 0 = niet te tellen, dan geldt het als fout.
const pdfPaginas = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
// maakPdf(html) → Buffer. Kleiner en daarna samenvatten tot het één blad is.
async function a4(g, maakPdf) {
  let laatste = null;
  for (let i = 0; i < NIVEAUS.length; i++) {
    const buf = await maakPdf(a4Html(g, i));
    const n = pdfPaginas(buf);
    if (n === 1) return { buf, niveau: i };
    if (!n) throw new Fout(500, 'de pdf is niet te lezen');
    laatste = { buf, vellen: n };
  }
  throw Object.assign(new Fout(500, 'het overzicht past niet op één A4'), laatste);   // wv5035: buf en vellen mee, voor het concept aan Cynthia
}

module.exports = { START, SALDO, VAKANTIE, VRIJ, SOORTEN, SOORT_NAAM, CAO, Fout, open, ronde, scherm, detail, handRegel, handStatus, handCao, a4Data, a4Html, a4, pdfPaginas, NIVEAUS,
  UIT_BERICHT, BRON_NAAM, regels, metaLees, metaZet, samen, erbij, eraf, zetStatus, roosterOp, dagUren, feest, weekdag, jaarVan, norm, jaarStand, telt, inDienst, periodes, rechtBereken, verdeel, feestdagen, personenBouw, nmbrsRegel, uur, nlDag, plus, goed, rijVan };
