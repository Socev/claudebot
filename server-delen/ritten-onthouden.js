'use strict';
// server-delen/ritten-onthouden.js — uit server.js geknipt (regels 20406–20572 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, appBestandPad, appBewaardVan, appBriefingAudio, appBriefingLaad, appKort, appLeesEcht, appLeesStreng, appLogLees, appRolOk, appSchrijfJson, appStaat, appStuur, appTeller, appYmd, jobs, logError, path, telRij, telSessieOk, telSoort, telStaat, telStuur, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, telOchtendLos
// ── wv3779 (besluitenpagina nr 324 = 3C24, David Ja 21-11; Onderweg fase 2a): ritten onthouden ──────────────────────────────────
// Een rit = een Onderweg-sleutel meldt in GET /tel/uit plek=Auto (Onderweg doet dat zolang zijn ritdienst BubbleService loopt, ± elke
// 50 s) tot er > 3 min geen Auto meer kwam; eind = de laatste Auto-melding. Ook dicht als de telefoon helemaal stilvalt (telOpruim,
// elke minuut, en elke lezer). Een Tasker-sleutel telt niet (die meldt geen ritdienst). Opslag tel-ritten.json (0600, appSchrijfJson):
// per rit alleen begin, eind en apparaatsoort; geen inhoud, geen plaats, geen apparaat-id. 90 dagen, hooguit 500. Overleeft een
// herstart (telStaat.plek niet). Lezers: telRitNu() {rijdt, sinds} (/health tel.onderweg, skill waar-is-david) en telRitten(n).
// GET /app/ritten (nr 426 = 3C126, scherm "Uit je rit"): de laatste ritten met de /tel-beurten uit het hoofdkanaal-log.
// Toets: test/tel-poort.sh § 8r.
const TEL_RITTEN = path.join(APP_DATA, 'tel-ritten.json');
const TEL_RIT_STIL_MS = 3 * 60 * 1000;
const TEL_RIT_BEWAAR_MS = 90 * 86400000;
const TEL_RIT_MAX = 500;
telStaat.ritten = null;   // {open: {begin, laatst, soort} | null, ritten: [{begin, eind, soort}]} (ms), oudste eerst
function telRitLaad() {
  if (telStaat.ritten) return telStaat.ritten;
  let j = null;
  try { j = appLeesStreng(TEL_RITTEN, { versie: 1, open: null, ritten: [] }); } catch (e) { logError('tel-rit', e); j = { versie: 1, open: null, ritten: [] }; }
  const ms = function (v) { const n = Date.parse(v); return Number.isFinite(n) ? n : null; };
  const ritten = (Array.isArray(j.ritten) ? j.ritten : []).map(function (r) { return r && { begin: ms(r.begin), eind: ms(r.eind), soort: 'onderweg' }; })
    .filter(function (r) { return r && r.begin && r.eind && r.eind >= r.begin; }).sort(function (a, b) { return a.begin - b.begin; });
  const o = j.open && ms(j.open.begin) && ms(j.open.laatst) ? { begin: ms(j.open.begin), laatst: ms(j.open.laatst), soort: 'onderweg' } : null;
  telStaat.ritten = { open: o, ritten: ritten };
  return telStaat.ritten;
}
function telRitBewaar() {
  const r = telStaat.ritten, iso = function (t) { return new Date(t).toISOString(); };
  try {
    appSchrijfJson(TEL_RITTEN, { versie: 1, open: r.open ? { begin: iso(r.open.begin), laatst: iso(r.open.laatst), soort: r.open.soort } : null,
      ritten: r.ritten.map(function (x) { return { begin: iso(x.begin), eind: iso(x.eind), soort: x.soort }; }) });
  } catch (e) { logError('tel-rit-schrijf', e); }
}
// Sluit een open rit die > 3 min geen Auto meer kreeg en ruimt op (90 dagen, 500). true = er veranderde iets (dan bewaard).
function telRitSluit(nu) {
  const r = telRitLaad();
  let om = false;
  if (r.open && nu - r.open.laatst > TEL_RIT_STIL_MS) { r.ritten.push({ begin: r.open.begin, eind: r.open.laatst, soort: r.open.soort }); r.open = null; om = true; }
  const voor = r.ritten.length;
  r.ritten = r.ritten.filter(function (x) { return nu - x.eind <= TEL_RIT_BEWAAR_MS; }).slice(-TEL_RIT_MAX);
  if (om || r.ritten.length !== voor) { telRitBewaar(); return true; }
  return false;
}
// Een melding van een Onderweg-sleutel met plek=Auto: rit openen of verlengen.
function telRitAuto(t) {
  if (telSoort(t) !== 'onderweg') return;
  const nu = Date.now();
  telRitSluit(nu);
  const r = telRitLaad();
  if (r.open) r.open.laatst = Math.max(r.open.laatst, nu);
  else r.open = { begin: nu, laatst: nu, soort: 'onderweg' };
  telRitBewaar();
}
// wv5310: Onderweg 7.0 meldt zelf dat de rit klaar is (uit de auto, Sluiten, weggeveegd). gesloten = toen, eind = het moment waarop de auto wegviel. Een late
// melding (de telefoon had geen bereik) raakt een rit die daarna begon niet.
function telRitStop(t, gesloten, eind) {
  if (telSoort(t) !== 'onderweg') return false;
  const r = telRitLaad();
  if (!r.open || r.open.begin > gesloten) return false;
  r.ritten.push({ begin: r.open.begin, eind: Math.max(r.open.begin, eind), soort: r.open.soort });
  r.open = null;
  telRitBewaar();
  return true;
}
function telRitNu() {
  try {
    const nu = Date.now();
    telRitSluit(nu);
    const o = telRitLaad().open;
    return o ? { rijdt: true, sinds: new Date(o.begin).toISOString() } : { rijdt: false, sinds: null };
  } catch (e) { logError('tel-rit', e); return { rijdt: null, sinds: null }; }
}
// De laatste n ritten, nieuwste eerst; een lopende rit vooraan met eind null.
function telRitten(n) {
  const nu = Date.now();
  telRitSluit(nu);
  const r = telRitLaad();
  const l = r.ritten.slice(-n).reverse().map(function (x) { return { begin: x.begin, eind: x.eind, loopt: false }; });
  if (r.open) l.unshift({ begin: r.open.begin, eind: null, laatst: r.open.laatst, loopt: true });
  return l.slice(0, n);
}

// GET /app/ritten (wv3779, nr 426): de laatste ritten (10) met per rit de /tel-beurten uit het hoofdkanaal-log (soort 'tel'), gevraagd
// binnen [begin − 1 min, eind + 15 min]: de vraag zonder [AUTO], wat werd voorgelezen en wat niet (knip bij "Verder in de app:", zoals
// telSpreektekst en socev-app src/autoBericht.ts), plus wat nog loopt (telRij, soort bezig). Een beurt hoort bij één rit (de jongste
// waarvan het begin ervoor ligt). Alleen lezen; stil (de app leest hem met het Overzicht).
const APP_RITTEN_N = 10;
const APP_RIT_VOOR_MS = 60 * 1000;
const APP_RIT_NA_MS = 15 * 60 * 1000;
const APP_RIT_TEKST_MAX = 6000;
const TEL_VERDER_RE = /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:[*_]*[^\S\n]*\n?/im;
function appRitKnip(antwoord) {
  const t = String(antwoord || '').replace(/\r\n?/g, '\n');
  const m = TEL_VERDER_RE.exec(t);
  const snij = function (s) { s = s.trim(); return s.length > APP_RIT_TEKST_MAX ? s.slice(0, APP_RIT_TEKST_MAX - 1) + '…' : s; };
  if (!m) return { voorgelezen: snij(t), rest: '' };
  return { voorgelezen: snij(t.slice(0, m.index)), rest: snij(t.slice(m.index + m[0].length)) };
}
function rittenGemist(id) { const s = typeof S.telGehoord !== 'undefined' && S.telGehoord ? S.telGehoord.stand(id) : null; return s && S.telGehoord.GEMIST.indexOf(s.stand) >= 0 ? s.zin : null; }   // wv5395
async function appRittenRoute(req, res, a) {
  res._app.stil = true;
  let ritten;
  try { ritten = telRitten(APP_RITTEN_N); } catch (e) { logError('app-ritten', e); return appStuur(res, 200, { ok: true, rijdt: null, ritten: [], fout: 'je ritten zijn nu niet te lezen' }); }
  const nu = Date.now();
  let log = [], fout = null;
  if (ritten.length) {
    try { log = await appLogLees('hoofd'); } catch (e) { if (!(e && e.code === 'ENOENT')) { logError('app-ritten', e); fout = 'het gesprek is nu niet te lezen'; } }
  }
  const vak = ritten.map(function (r) { return { r: r, van: r.begin - APP_RIT_VOOR_MS, tot: (r.eind == null ? nu : r.eind) + APP_RIT_NA_MS, beurten: [] }; });
  const bij = function (t) {   // de jongste rit waarvan het venster t bevat (vak is nieuwste eerst)
    return vak.find(function (v) { return t >= v.van && t <= v.tot; }) || null;
  };
  const gezien = {};
  log.forEach(function (x) {
    if (!x || x.soort !== 'tel' || !APP_JOB_RE.test(String(x.job_id || ''))) return;
    const t = Date.parse(x.getypt || x.t);
    const v = Number.isFinite(t) ? bij(t) : null;
    if (!v) return;
    gezien[x.job_id] = true;
    const k = appRitKnip(x.antwoord);
    v.beurten.push({ job_id: x.job_id, t: new Date(t).toISOString(), vraag: appKort(String(x.tekst || '').replace(/^\s*\[AUTO\]\s*/, ''), 600),
      voorgelezen: k.voorgelezen, rest: k.rest, ok: x.ok !== false, bezig: false, gemist: rittenGemist(x.job_id) });
  });
  try {
    telRij().forEach(function (x) {
      if (x.soort !== 'bezig' || x.snel || gezien[x.id]) return;   // wv3826: een snelle vraag is geen Socev-beurt
      const v = bij(Number(x.t_start) || 0);
      if (!v) return;
      const j = typeof jobs !== 'undefined' ? jobs[x.id] : null;
      const tekst = j && j.app && typeof j.app.tekst === 'string' ? j.app.tekst : '';
      v.beurten.push({ job_id: x.id, t: new Date(x.t_start).toISOString(), vraag: appKort(tekst.replace(/^\s*\[AUTO\]\s*/, ''), 600), voorgelezen: '', rest: '', ok: true, bezig: true });
    });
  } catch (e) { logError('app-ritten', e); }
  const uit = vak.map(function (v) {
    v.beurten.sort(function (p, q) { return Date.parse(p.t) - Date.parse(q.t); });
    return { id: new Date(v.r.begin).toISOString(), begin: new Date(v.r.begin).toISOString(), eind: v.r.eind == null ? null : new Date(v.r.eind).toISOString(), loopt: v.r.loopt, beurten: v.beurten };
  }).filter(function (r) { return r.loopt || r.beurten.length || Date.parse(r.eind) - Date.parse(r.begin) >= APP_RIT_VOOR_MS; });   // een losse Auto-tik zonder vraag is geen rit om te tonen
  const n = telRitNu();
  appStuur(res, 200, { ok: true, rijdt: n.rijdt, sinds: n.sinds, ritten: uit, fout: fout });
}

// wv3700: de open Ja/Nee-kaarten voor Onderweg, zoals de app ze toont (zelfde vraagtekst en voorstel; al beantwoord of elders = weg).
// Alleen lezen: een keuze in Onderweg gaat als gewone autobeurt naar Socev en is nooit een knopdruk. Alleen voor een Onderweg-sleutel,
// met dezelfde app-sessie-eis als /tel/beurt.
const TEL_VOORJOU_PER_UUR = 60;
const TEL_VOORJOU_MAX = 10;
appStaat.tellers['tel-voorjou'] = [];
// wv3770 (fase 2a, Fable-ZOU uit de planreview): het dagbericht zonder ± 20 s wachten. De pod bewaart elke ochtend de ingesproken
// briefing als mp3 (Werkbestanden, bron briefing, stille 🔊-regel). Alleen een Onderweg-sleutel, met dezelfde app-sessie-eis als
// /tel/beurt en Voor jou. Zonder audio=1: {dagbericht: {dag, grootte} | null}; met audio=1 de mp3 zelf. Alleen van vandaag.
const TEL_DAGBERICHT_PER_UUR = 30;
const TEL_DAGBERICHT_MAX = 15 * 1024 * 1024;
async function telDagberichtBestand() {
  const b = await appBriefingLaad();
  if (!b || b.dag !== appYmd(Date.now())) return null;
  const a = appBriefingAudio(b.stem);
  if (!a || !/\.mp3$/i.test(String(a.naam || ''))) return null;
  const m = appBewaardVan(a.job_id);
  const bb = m && Array.isArray(m.bestanden) ? m.bestanden.find(function (f) { return f && f.n === a.n; }) : null;
  const p = appBestandPad(m, bb);
  if (!p) return null;
  return { dag: b.dag, pad: p, grootte: Number(bb.grootte) || 0 };
}
async function telDagbericht(req, res, t, audio) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'dagbericht: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (dagbericht)');
  if (!appTeller('tel-dagbericht', TEL_DAGBERICHT_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens dagbericht');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (dagbericht)');
  let d = null;
  try { d = await telDagberichtBestand(); } catch (e) { logError('tel-dagbericht', e); return telWeiger(res, 503, 'het dagbericht is nu niet te lezen', 'dagbericht lezen'); }
  if (!audio) { res._tel.reden = 'dagbericht ' + (d ? 'ja' : 'nee'); return telStuur(res, 200, { ok: true, dagbericht: d ? { dag: d.dag, grootte: d.grootte } : null }); }
  if (!d) return telWeiger(res, 404, 'nog geen dagbericht van vandaag', 'dagbericht: geen');
  let buf;
  try { buf = await appLeesEcht(d.pad); } catch (e) { logError('tel-dagbericht', e); return telWeiger(res, 503, 'het dagbericht is nu niet te lezen', 'dagbericht lezen'); }
  if (buf.length > TEL_DAGBERICHT_MAX || buf.length < 4) return telWeiger(res, 503, 'het dagbericht is nu niet te lezen', 'dagbericht grootte');
  res._tel.reden = 'dagbericht audio'; res._tel.s = null;
  try { S.telOchtendLos(t, d.dag); } catch (e) { logError('tel-ochtend', e); }   // wv4152
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}
  return { TEL_DAGBERICHT_MAX, TEL_VOORJOU_MAX, TEL_VOORJOU_PER_UUR, appRittenRoute, telDagbericht, telDagberichtBestand, telRitAuto, telRitLaad, telRitNu, telRitSluit, telRitStop };
};
