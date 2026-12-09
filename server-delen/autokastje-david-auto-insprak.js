'use strict';
// server-delen/autokastje-david-auto-insprak.js — uit server.js geknipt (regels 12080–12151 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_LOG_MS, appLogLees, appLogSchrijf, appStaat, appStuur, appWeiger, autoOnderwerp, jobs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): autoWachtrij
// ── Autokastje (wv137, bouwplan § 4.9b): wat David in de auto insprak, met het antwoord; alleen lezen ──
// Bron: de smalle poort naar socev-auto (blok auto-relay) meldt hier start, antwoord, terugweg en niet-gestart. Het kastje
// zelf schrijft niets naar schijf; de pod bewaart NIET wat David letterlijk zei (dat is het veld opdracht van het kastje),
// alleen het onderwerp (hooguit 3 woorden, door het keuzemodel) en het rapport van Socev. De kaartkop is de eerste regel van
// dat rapport ("Opdracht uit de auto, 14:02: <één zin>"): Socevs eigen samenvatting. Het rapport zelf kan Davids woorden
// citeren (dat gaat ook naar Telegram). In het app-log (/opt/data/app-log/autokastje.jsonl, 30 dagen, buiten de vault),
// asynchroon en fail-open: een schrijffout raakt nooit de rit of Telegram (Fable-review wv137 #1).
const APP_AUTO_ANTWOORD_MAX = 20000;
const APP_AUTO_STIL_MS = 30 * 60 * 1000;   // start zonder antwoord en geen lopende job: na zo lang "geen antwoord bewaard"
function appAutoNoteer(o) {
  try {
    const r = Object.assign({ t: new Date().toISOString() }, o);
    if (typeof r.antwoord === 'string') r.antwoord = r.antwoord.slice(0, APP_AUTO_ANTWOORD_MAX);
    appStaat.autoCache = null;
    appLogSchrijf('autokastje', r).catch(function () {});
  } catch (e) { logError('app-auto', e); }
}
const APP_AUTO_TERUG = { voorgelezen: 'voorgelezen in de auto', 'naar-kastje': 'aangeboden in de auto', machinekamer: 'naar de machinekamer',
  'niet-in-auto': 'in Telegram (je zat niet meer in de auto)', 'plek-onbekend': 'in Telegram (plek onbekend)', niet_in_auto: 'in Telegram (je zat niet meer in de auto)',
  telegram_niet_gehoord: 'in Telegram (niet gehoord in de auto)', telegram_weg: 'in Telegram (kastje was weg)', telegram_later: 'in Telegram',
  telegram_fout: 'in Telegram', verlopen: 'in Telegram (te laat voor de rit)', 'geen-rapport': 'geen antwoord', 'na-herstart': 'alleen in Telegram (pod herstart)',
  'niet-aangenomen': 'in Telegram (kastje nam het niet aan)' };
// Kopregel van het rapport ("Opdracht uit de auto, 14:02: <zin>.") = Socevs samenvatting -> kaartkop; de rest = het antwoord.
const APP_AUTO_KOP_RE = /^\s*(?:\*\*)?(?:Opdracht|Melding) uit de auto(?:,\s*[0-9:.]+)?(?:\s*[:,-]\s*|\s+)([^\n]*)\n*/i;
function appAutoKern(t) { return String(t || '').replace(APP_AUTO_KOP_RE, '').trim(); }
function appAutoKop(t) { const m = APP_AUTO_KOP_RE.exec(String(t || '')); return m ? m[1].replace(/\*\*/g, '').replace(/\.\s*$/, '').trim().slice(0, 300) : ''; }
async function appAutoItems() {
  const c = appStaat.autoCache;
  if (c && Date.now() - c.op < 15000) return c.items;
  let regels = [];
  try { regels = await appLogLees('autokastje'); } catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
  const per = {}, volgorde = [];
  regels.forEach(function (r) {
    const id = String(r.job_id || r.id || '');
    if (!/^[a-f0-9]{16}$/.test(id)) return;
    let x = per[id];
    if (!x) { x = per[id] = { id: id, t: r.sinds || r.t, opdracht: '', onderwerp: '', route: 'socev', status: 'bezig', klaar_op: null, antwoord: null, terug: null, reden: null, telegram: null }; volgorde.push(id); }
    if (r.soort === 'start' || r.soort === 'niet-gestart') {
      x.onderwerp = String(r.onderwerp || '').slice(0, 80);
      x.route = r.route === 'machinekamer' ? 'machinekamer' : 'socev'; x.t = r.sinds || r.t;
      if (r.soort === 'niet-gestart') { x.status = 'niet-gestart'; x.reden = String(r.reden || '').slice(0, 200); x.klaar_op = r.t; x.telegram = r.telegram !== false; }
    } else if (r.soort === 'klaar') {
      x.status = r.ok ? 'klaar' : 'mislukt'; x.klaar_op = r.t; x.opdracht = appAutoKop(r.antwoord); x.antwoord = appAutoKern(r.antwoord);
    } else if (r.soort === 'terug') {
      x.terug = APP_AUTO_TERUG[r.uitkomst] || null;
    }
  });
  const nu = Date.now();
  const items = volgorde.map(function (id) {
    const x = per[id];
    if (x.status === 'bezig') {
      const j = jobs[id];
      const loopt = j && (j.status === 'pending' || j.status === 'running');
      if (!loopt && nu - Date.parse(x.t) > APP_AUTO_STIL_MS) x.status = 'onbekend';
    }
    return x;
  }).filter(function (x) { return x.onderwerp || x.opdracht || x.antwoord; });
  // nog in de wachtrij van de poort (alle werkplekken bezet): alleen in het geheugen
  if (typeof S.autoWachtrij !== 'undefined' && Array.isArray(S.autoWachtrij)) S.autoWachtrij.forEach(function (w) {
    items.push({ id: String(w.wacht_id), t: new Date(w.sinds).toISOString(), opdracht: '', onderwerp: typeof autoOnderwerp === 'function' ? autoOnderwerp(w.onderwerp_kort) : '',
      route: w.mk ? 'machinekamer' : 'socev', status: 'wacht', klaar_op: null, antwoord: null, terug: null, reden: null, telegram: null });
  });
  items.sort(function (a, b) { return String(b.t).localeCompare(String(a.t)); });
  appStaat.autoCache = { op: nu, items: items.slice(0, 100) };
  return appStaat.autoCache.items;
}
async function appAutokastje(req, res) {
  res._app.stil = true;   // ververst elke 30 s zolang de tab open is
  let items;
  try { items = await appAutoItems(); } catch (e) { logError('app-auto', e); return appWeiger(res, 503, 'de gesprekken uit de auto zijn nu niet leesbaar', 'autokastje lezen'); }
  appStuur(res, 200, { ok: true, items: items, bewaar_dagen: Math.round(APP_LOG_MS / 86400000) });
}
  return { appAutoItems, appAutoNoteer, appAutokastje };
};
