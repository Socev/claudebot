'use strict';
// server-delen/zoeken-gesprekken.js — uit server.js geknipt (regels 9321–9459 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_KANALEN, APP_LOG_MS, appGeschiedenisRuw, appLogPad, appStaat, appStuur, appTeller, appWeiger, fs, logError } = S;
// ── Zoeken in gesprekken (wv350, bouwplan § 4.15) ──
// POST /app/zoek {kanaal, term}: de term reist in de body, nooit in een pad (api.log, Access- en Cloudflare-log zien alleen het
// pad). In APP_SLOT_VRIJ (lezen, zoals de geschiedenis) en in APP_GLIJD_ROUTES (zoeken gebeurt alleen als David typt; op een
// vaste plek viel hij anders na 5 min uit zijn zoektocht, Fable #5). Audit: alleen kanaal, lengte, aantal en duur — nooit de
// term of een fragment. Bron = die van de geschiedenis (log + geheugen), alleen de laatste APP_LOG_MS (30 dagen).
const APP_ZOEK_PER_UUR = 120;
const APP_ZOEK_MAX = 50;
const APP_ZOEK_TERM_MIN = 2, APP_ZOEK_TERM_MAX = 100;
const APP_ZOEK_LEES_MAX = 8 * 1024 * 1024;   // hooguit de staart van het log lezen (Fable #13: echt begrensd, niet readFile)
const APP_ZOEK_VOOR = 60, APP_ZOEK_NA = 100;
appStaat.tellers.zoek = [];
// Gevouwen tekst (per UTF-16-eenheid van het origineel: NFD, accenten weg, kleine letters) met per gevouwen eenheid de index
// in het origineel, zodat het fragment rond de treffer uit de echte tekst komt (Fable #7b).
function appVouw(t) {
  t = String(t || '');
  let v = '';
  const idx = [];
  for (let i = 0; i < t.length; i++) {
    let c = t[i];
    const h = t.charCodeAt(i);
    if (h >= 0xd800 && h <= 0xdbff && i + 1 < t.length) { c = t.slice(i, i + 2); }
    // witruimte (spatie, regelovergang, tab, opeenvolgend) telt als één spatie, net als in de term (Fable-diffreview #5)
    const f = /\s/.test(c) ? (v[v.length - 1] === ' ' ? '' : ' ') : c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let k = 0; k < f.length; k++) { v += f[k]; idx.push(i); }
    if (c.length === 2) i++;
  }
  idx.push(t.length);
  return { v: v, idx: idx };
}
// Grens nooit midden in een surrogaatpaar (Fable #7a).
function appZoekGrens(t, i) {
  if (i > 0 && i < t.length) { const h = t.charCodeAt(i - 1); if (h >= 0xd800 && h <= 0xdbff) i--; }
  return Math.max(0, Math.min(t.length, i));
}
function appZoekSchoon(t) { return String(t).replace(/\*\*|__|`+|\|/g, ' ').replace(/\s+/g, ' '); }
// Eén bel doorzoeken: null of {fragment, aantal}. De treffer wordt nooit gesneden; markdown licht weg alleen in voor/na.
function appZoekBel(tekst, termV) {
  const g = appVouw(tekst);
  let p = g.v.indexOf(termV);
  if (p < 0) return null;
  let aantal = 0;
  for (let q = p; q >= 0; q = g.v.indexOf(termV, q + termV.length)) aantal++;
  const t = String(tekst), b = g.idx[p], e = g.idx[p + termV.length];
  const vb = appZoekGrens(t, b - APP_ZOEK_VOOR), ne = appZoekGrens(t, e + APP_ZOEK_NA);
  let voor = appZoekSchoon(t.slice(vb, b)), na = appZoekSchoon(t.slice(e, ne));
  if (vb > 0) voor = '…' + voor.replace(/^\S*\s/, '');   // geen half woord vooraan
  if (ne < t.length) na = na.replace(/\s\S*$/, '') + '…';
  return { fragment: { voor: voor, treffer: t.slice(b, e).replace(/\s+/g, ' '), na: na }, aantal: aantal };
}
// Label zoals de app het toont (geen inhoud).
function appZoekLabel(x, bel) {
  if (x.soort === 'socev') return x.bron || 'bericht van Socev';
  if (x.soort === 'telegram') return 'via Telegram';
  if (x.soort === 'tel') return bel === 'david' ? 'ingesproken' : 'antwoord op ingesproken';
  if (x.soort === 'knop') return bel === 'david' ? 'knop' : null;
  if (x.soort === 'zoek') return 'Zoek snel';   // wv1252
  return null;
}
// Staart van het log (≤ APP_ZOEK_LEES_MAX), vanaf de eerste hele regel; afgekapt als er meer was.
async function appZoekLogLees(kanaal) {
  let fh;
  try { fh = await fs.promises.open(appLogPad(kanaal), 'r'); } catch (e) { if (e && e.code === 'ENOENT') return { items: [], afgekapt: false }; throw e; }
  try {
    const st = await fh.stat();
    const n = Math.min(st.size, APP_ZOEK_LEES_MAX), van = st.size - n;
    const buf = Buffer.alloc(n);
    let gelezen = 0;
    while (gelezen < n) { const r = await fh.read(buf, gelezen, n - gelezen, van + gelezen); if (!r.bytesRead) break; gelezen += r.bytesRead; }
    let t = buf.slice(0, gelezen).toString('utf8');
    if (van > 0) { const nl = t.indexOf('\n'); t = nl >= 0 ? t.slice(nl + 1) : ''; }
    const items = t.split('\n').filter(Boolean).map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    return { items: items, afgekapt: van > 0 };
  } finally { await fh.close().catch(function () {}); }
}
// Eén kanaal doorzoeken: {fout} of {treffers (nieuwste eerst, hooguit APP_ZOEK_MAX), totaal, sinds, afgekapt}.
async function appZoekKanaal(kanaal, termV) {
  let staart = null;
  const ruw = await appGeschiedenisRuw(kanaal, async function (k) { staart = await appZoekLogLees(k); return staart.items; });
  if (ruw.fout) return { fout: ruw.fout };
  let items = ruw.items;
  const afgekapt = !!(staart && staart.afgekapt);
  const grens = Date.now() - APP_LOG_MS;
  items = items.filter(function (x) { return Date.parse(x.t) >= grens; });
  const treffers = [];
  let totaal = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i];
    // Socevs bel na Davids bel: in de lijst (nieuwste eerst) staat het antwoord boven de vraag.
    const bellen = [['socev', [x.antwoord].concat(Array.isArray(x.bestanden) ? x.bestanden : []).filter(Boolean).join('\n')],
      ['david', x.soort === 'socev' ? '' : [x.tekst].concat(Array.isArray(x.invoer) ? x.invoer : []).filter(Boolean).join('\n')]];
    for (const [bel, tekst] of bellen) {
      if (!tekst) continue;
      const z = appZoekBel(tekst, termV);
      if (!z) continue;
      totaal++;
      if (treffers.length < APP_ZOEK_MAX) treffers.push({ t: x.t, job_id: x.job_id, bel: bel, soort: x.soort, label: appZoekLabel(x, bel), fragment: z.fragment, aantal: z.aantal });
    }
  }
  return { treffers: treffers, totaal: totaal, sinds: items.length ? items[0].t : null, afgekapt: afgekapt };
}
// wv3744 (besluitenpagina nr 467 = 3C167): {alle: true} = zoeken in alle gesprekken die als tab in Davids app staan (Socev,
// Machinekamer, Cijfer-Meester, OVIS NZa); geen OVIS Code-, agent- of systeemkanalen. Elke treffer krijgt zijn kanaal; samen
// nieuwste eerst, hooguit APP_ZOEK_MAX. Een kanaal dat niet te lezen is valt weg (onleesbaar), alleen allemaal stuk = 503.
const APP_ZOEK_ALLE = ['hoofd', 'machinekamer', 'cijfer-meester', 'ovis-nza'];
async function appZoek(req, res, a, d) {
  const t0 = Date.now();
  const kanaal = typeof d.kanaal === 'string' ? d.kanaal : '';
  if (!Object.prototype.hasOwnProperty.call(APP_KANALEN, kanaal)) return appWeiger(res, 404, 'onbekend kanaal', 'zoek kanaal');
  if (typeof d.term !== 'string') return appWeiger(res, 400, 'typ een zoekterm', 'zoek geen term');
  const termV = appVouw(d.term.replace(/\s+/g, ' ').trim()).v;   // lengte op de gevouwen tekst (Fable #7c)
  if (termV.length < APP_ZOEK_TERM_MIN) return appWeiger(res, 400, 'typ minstens 2 tekens', 'zoek term kort');
  if (termV.length > APP_ZOEK_TERM_MAX) return appWeiger(res, 400, 'zoekterm te lang (hooguit 100 tekens)', 'zoek term lang');
  if (!appTeller('zoek', APP_ZOEK_PER_UUR, 3600000)) return appWeiger(res, 429, 'even wachten: te veel zoekvragen dit uur', 'grens zoek');
  if (d.alle !== true) {
    const z = await appZoekKanaal(kanaal, termV);
    if (z.fout) { logError('app-zoek', z.fout); return appWeiger(res, 503, 'geschiedenis nu niet leesbaar', 'app-log'); }
    const ms = Date.now() - t0;
    res._app.reden = 'zoek ' + kanaal + ' lengte ' + termV.length + ' treffers ' + z.totaal + ' ' + ms + ' ms' + (z.afgekapt ? ' afgekapt' : '');
    return appStuur(res, 200, { ok: true, kanaal: kanaal, treffers: z.treffers, totaal: z.totaal, meer: z.totaal > z.treffers.length, sinds: z.sinds, afgekapt: z.afgekapt });
  }
  const ks = APP_ZOEK_ALLE.filter(function (k) { return Object.prototype.hasOwnProperty.call(APP_KANALEN, k); });
  const uit = await Promise.all(ks.map(function (k) { return appZoekKanaal(k, termV).catch(function (e) { return { fout: e }; }); }));
  const onleesbaar = [];
  let samen = [], totaal = 0, sinds = null, afgekapt = false;
  uit.forEach(function (z, i) {
    if (z.fout) { onleesbaar.push(ks[i]); logError('app-zoek ' + ks[i], z.fout); return; }
    totaal += z.totaal;
    afgekapt = afgekapt || z.afgekapt;
    if (z.sinds && (!sinds || Date.parse(z.sinds) < Date.parse(sinds))) sinds = z.sinds;
    samen = samen.concat(z.treffers.map(function (t) { return Object.assign({ kanaal: ks[i] }, t); }));
  });
  if (onleesbaar.length === ks.length) return appWeiger(res, 503, 'geschiedenis nu niet leesbaar', 'app-log');
  // stabiel: binnen één bericht blijft Socevs antwoord boven Davids vraag
  samen.sort(function (x, y) { return (Date.parse(y.t) || 0) - (Date.parse(x.t) || 0); });
  const treffers = samen.slice(0, APP_ZOEK_MAX);
  const ms = Date.now() - t0;
  res._app.reden = 'zoek alle(' + ks.length + ') lengte ' + termV.length + ' treffers ' + totaal + ' ' + ms + ' ms' + (afgekapt ? ' afgekapt' : '') + (onleesbaar.length ? ' onleesbaar ' + onleesbaar.join(',') : '');
  appStuur(res, 200, { ok: true, kanaal: kanaal, alle: true, kanalen: ks, treffers: treffers, totaal: totaal, meer: totaal > treffers.length, sinds: sinds, afgekapt: afgekapt, onleesbaar: onleesbaar });
}
  return { APP_ZOEK_ALLE, APP_ZOEK_TERM_MAX, APP_ZOEK_TERM_MIN, appVouw, appZoek, appZoekKanaal };
};
