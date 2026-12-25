'use strict';
/*
 * diensten.js — Davids eigen diensten op de huisartsenpost meetellen (wv5163, 25-12-2026).
 *
 * WAAROM. Zijn nacht-, avond- en weekenddiensten staan alleen in de geabonneerde Google-agenda "WaarneemApp | Diensten David Schaap". Sinds
 * wv5160 geeft het lees-luik ze met `met_diensten: true`; "Past het?" (agenda-narekenen.js) en Apps › Calendar kenden ze niet, zodat een
 * afspraak rond een nachtdienst vrij leek.
 *
 * WAT (puur rekenen, alleen lezen, geen taalmodel):
 *   splits(antwoord lees-luik) → { events, diensten }: null = die bron is niet (helemaal) te lezen; nooit een lege lijst bij een fout.
 *   raakt(v, diensten)         → { kern, info } voor een afspraak v {dag, heel, ms0, ms1}: overlap met een dienst, de ochtend na een
 *                                nachtdienst (begin vóór 14:00) of minder dan een uur vóór een dienst = kern; begint er binnen 4 uur na de
 *                                afspraak een dienst, dan alleen info.
 *   maakApp({agenda}).app      → GET /app/diensten/<van>/<tot> (hooguit 62 dagen): regels in de vorm van kalender-app.js regel(). Niet te
 *                                lezen = 503, nooit een lege lijst.
 * Nachtdienst = over middernacht en klaar tussen 04:00 en 12:00. De Agenda-Wachter rekent met dezelfde grenzen (skill agenda-wachter,
 * diensten.py); verander je er hier een, dan daar ook.
 */
const TZ = 'Europe/Amsterdam';
const NAAM = 'Diensten';            // kalendernaam in het antwoord van het lees-luik (knoop "Agenda Diensten")
const TOT_UUR = 14;                 // de ochtend na een nachtdienst loopt tot 14:00 (David 25-12-2026)
const KRAP_MS = 3600000, STRAKS_MS = 4 * 3600000;
const MAX_DAGEN = 62;
const PAD_RE = /^\/app\/diensten\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/;

const datumVan = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: TZ });
const klokVan = (ms) => new Date(ms).toLocaleTimeString('nl-NL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const minVan = (ms) => { const t = klokVan(ms).split(':'); return +t[0] * 60 + +t[1]; };
const eenRegel = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
function geldigeDag(s) { const d = new Date(s + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }
const dagenTussen = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);

/* lees(events) → [{ a, b, nacht, titel, plek, id }] op tijd, of null als er een dienst in staat zonder leesbare tijden (dan is het beeld niet heel). */
function lees(events) {
  const uit = [];
  for (const e of events) {
    if (!e || e.kalender !== NAAM || e.status === 'cancelled') continue;
    const a = Date.parse(e.start), b = Date.parse(e.einde);
    if (e.hele_dag || !Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
    const m = minVan(b);
    uit.push({ a, b, nacht: datumVan(a) !== datumVan(b) && m >= 240 && m <= 720, titel: eenRegel(e.titel, 80), plek: eenRegel(e.omschrijving, 120) || eenRegel(e.locatie, 120), id: String(e.event_id || '') });
  }
  return uit.sort((x, y) => x.a - y.a);
}
/* splits(r) → { events: afspraken zonder diensten | null, diensten: [...] | null }. Een fout in alleen de dienstenagenda maakt de rest niet blind, en andersom. */
function splits(r) {
  if (!r || !Array.isArray(r.events)) return { events: null, diensten: null };
  const f = (Array.isArray(r.fouten) ? r.fouten : []).map(String);
  if (r.fout && !f.length) return { events: null, diensten: null };
  const isD = (x) => x.indexOf('Agenda ' + NAAM + ':') === 0;
  return { events: f.some((x) => !isD(x)) ? null : r.events.filter((e) => e && e.kalender !== NAAM), diensten: f.some(isD) ? null : lees(r.events) };
}
const woord = (d) => (d.nacht ? 'nachtdienst' : 'dienst op de huisartsenpost');
/* raakt(v, diensten) → { kern: tekst|null, info: tekst|null } */
function raakt(v, diensten) {
  let kern = null, info = null;
  for (const d of diensten) {
    const begin = datumVan(d.a), eind = datumVan(d.b);
    if (d.a < v.ms1 && d.b > v.ms0) {   // overlap; op de dag zelf noemen we het deel dat die dag telt
      kern = kern || 'je hebt ' + woord(d) + (begin === eind ? ' van ' + klokVan(d.a) + ' tot ' + klokVan(d.b) : v.dag === eind ? ' tot ' + klokVan(d.b) : ' vanaf ' + klokVan(d.a));
    } else if (!v.heel && d.nacht && v.dag === eind && v.ms0 >= d.b && minVan(v.ms0) < TOT_UUR * 60) kern = kern || 'je hebt nachtdienst tot ' + klokVan(d.b);
    else if (!v.heel && d.a >= v.ms1 && d.a - v.ms1 < KRAP_MS) kern = kern || 'krap: om ' + klokVan(d.a) + ' begint je ' + woord(d);
    else if (!v.heel && d.a >= v.ms1 && d.a - v.ms1 <= STRAKS_MS) info = info || 'daarna ' + woord(d) + ' vanaf ' + klokVan(d.a);
  }
  return { kern, info };
}

/* regel(d) → KalRegel (vorm van kalender-app.js). id onder -4e9: nooit gelijk aan een event_id of een GHAWA-id (tot -2^31). */
function regel(d) {
  const van = datumVan(d.a), tot = datumVan(d.b);
  return { id: -(4e9 + Math.round(d.a / 60000)), van, tot, hele_dag: false, begin: klokVan(d.a), eind: klokVan(d.b), eind_dag: tot !== van ? tot : null,
    titel: (d.nacht ? 'Nachtdienst' : 'Dienst') + (d.plek ? ' · ' + d.plek : ' op de huisartsenpost'), soort: 'dienst', voor_wie: 'david', zekerheid: 'hoog', nacht: d.nacht,
    bron: { soort: 'waarneemapp', feed: null, agenda: null, tekst: 'WaarneemApp' + (d.titel ? ' (' + d.titel + ')' : '') }, sync: { stand: 'gespiegeld', tekst: 'staat in Google Agenda' }, entiteiten: [] };
}
/* maakApp({ agenda(body) → antwoord lees-luik }) → { app({methode, pad, nu}) → { status, body, reden }, info() } */
function maakApp(o) {
  const st = { laatste: null };
  async function app(v) {
    const m = PAD_RE.exec(String(v.pad || ''));
    if (!m || v.methode !== 'GET') return { status: 404, body: { ok: false, fout: 'onbekend' }, reden: 'diensten onbekend' };
    const van = m[1], tot = m[2];
    if (!geldigeDag(van) || !geldigeDag(tot) || tot < van || dagenTussen(van, tot) > MAX_DAGEN) return { status: 400, body: { ok: false, fout: 'ongeldig venster (hooguit ' + MAX_DAGEN + ' dagen)' }, reden: 'diensten venster' };
    const nu = Number.isFinite(v.nu) ? v.nu : Date.now(), t0 = Date.now();
    let l = null;
    try { l = splits(await o.agenda({ actie: 'agenda', start: van, end: tot, met_diensten: true })).diensten; } catch (e) { l = null; }
    st.laatste = { op: new Date(nu).toISOString(), ms: Date.now() - t0, gelezen: !!l, aantal: l ? l.length : null };
    if (!l) return { status: 503, body: { ok: false, fout: 'je diensten op de huisartsenpost zijn nu niet te lezen' }, reden: 'diensten niet te lezen' };
    return { status: 200, body: { ok: true, van, tot, regels: l.map(regel) }, reden: 'diensten ' + van + '/' + tot + ' ' + l.length };
  }
  function info() { return Object.assign({ aan: true }, st.laatste ? { laatste: st.laatste } : {}); }
  return { app, info };
}
module.exports = { splits, lees, raakt, regel, maakApp, PAD_RE, MAX_DAGEN };
