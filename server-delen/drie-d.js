'use strict';
// server-delen/drie-d.js — wv5296: OVIS 3D (Apps › 3D). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_IO, appStaat, appStuur, appTeller, appUploadLijst, appUploadMap, appWeiger, fs, logError, path } = S;
// ── wv5296 (David 28-12-2026: "Nog een idee trouwens: OVIS 3D - waar jij 3D-modellen bijhoudt"): catalogus van al zijn 3D-modellen ──────
// De kern (drie-d.js) bewaart per model een map in DRIE_D_DIR; dit deel geeft de routes. Alleen een app-sessie (David).
//   GET  /app/drie-d                        → { modellen, weg, kapot }
//   GET  /app/drie-d/plaatje/<id>           → { mime, data }
//   GET  /app/drie-d/bestand/<id>/<b>       → het bestand zelf als ruwe stroom (kijker en Download); de Function laat alleen dit pad zo door
//   POST /app/drie-d/toevoeg  { beurt, n: [..], naam, soort, project, bij?, noot? }   bestanden via /app/upload/<beurt>/<n>
//   POST /app/drie-d/bewaar   { id, naam?, soort?, project?, stand?, maat?, site?, claude?, notitie? }
//   POST /app/drie-d/meting   { id, v, meting?, plaatje? }   wat de app mat en tekende
//   POST /app/drie-d/weg | terug { id }     verbergen en terugzetten; er wordt nooit iets gewist
let DD = null;
try { DD = require('./drie-d.js'); } catch (e) { logError('drie-d-laden', e); }
const DRIE_D_DIR = process.env.DRIE_D_DIR || '/opt/data/ovis-drie-d';
const DD_LINK = 'https://app.socev.dev/?app=drie-d';
appStaat.tellers['drie-d'] = [];
appStaat.tellers['drie-d-bestand'] = [];
function ddMap() { fs.mkdirSync(DRIE_D_DIR, { recursive: true, mode: 0o700 }); return DRIE_D_DIR; }
function ddDicht(bronnen) { bronnen.forEach(function (x) { try { fs.closeSync(x.fd); } catch (e) { /* al dicht */ } }); }
function appDrieD(req, res, a, route, d) {
  if (!DD) return appWeiger(res, 404, '3D zit niet in deze versie van de pod', 'drie-d ontbreekt');
  const teller = route.indexOf('GET /app/drie-d/bestand/') === 0 ? 'drie-d-bestand' : 'drie-d';
  if (!appTeller(teller, teller === 'drie-d' ? 1500 : 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ' + teller);
  const nu = new Date().toISOString();
  try {
    let m;
    if (route === 'GET /app/drie-d') {
      const r = DD.alle(DRIE_D_DIR), app = function (x) { return DD.voorApp(DRIE_D_DIR, x); };
      if (r.kapot.length) logError('drie-d', new Error('model.json onleesbaar: ' + r.kapot.join(', ')));
      res._app.stil = true;
      return appStuur(res, 200, { ok: true, modellen: r.modellen.filter(function (x) { return !x.weg; }).map(app), weg: r.modellen.filter(function (x) { return x.weg; }).map(app), kapot: r.kapot.length });
    }
    if ((m = /^GET \/app\/drie-d\/plaatje\/([a-f0-9]{10})$/.exec(route))) {
      const b = DD.plaatje(DRIE_D_DIR, m[1]);
      res._app.stil = true;
      return b ? appStuur(res, 200, { ok: true, mime: 'image/webp', data: b.toString('base64') }) : appWeiger(res, 404, 'nog geen plaatje', 'drie-d plaatje');
    }
    if ((m = /^GET \/app\/drie-d\/bestand\/([a-f0-9]{10})\/([a-f0-9]{16})$/.exec(route))) {
      const b = DD.bestand(DRIE_D_DIR, m[1], m[2]);
      if (!b) return appWeiger(res, 404, 'dit bestand is er niet (meer)', 'drie-d bestand');
      res._app.stil = true;
      res._app.status = 200;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(b.grootte), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-App-Pod': '1' });
      const rs = fs.createReadStream('', { fd: b.fd, autoClose: true });
      rs.on('error', function (e) { logError('drie-d-stroom', e); try { res.destroy(); } catch (x) { /* al dicht */ } });
      res.on('close', function () { rs.destroy(); });
      return rs.pipe(res);
    }
    const klaar = function (r, wat) {
      if (!r.ok) return appWeiger(res, r.status || 400, r.fout || 'dat lukte niet', 'drie-d ' + wat);
      res._app.reden = 'drie-d ' + wat + ' ' + r.model.id;
      return appStuur(res, 200, { ok: true, al: r.al === true, model: DD.voorApp(DRIE_D_DIR, r.model) });
    };
    if (route === 'POST /app/drie-d/bewaar') return klaar(DD.bewaar(DRIE_D_DIR, d || {}, nu), 'bewaar');
    if (route === 'POST /app/drie-d/weg') return klaar(DD.zetWeg(DRIE_D_DIR, d && d.id, true), 'weg');
    if (route === 'POST /app/drie-d/terug') return klaar(DD.zetWeg(DRIE_D_DIR, d && d.id, false), 'terug');
    if (route === 'POST /app/drie-d/meting') { res._app.stil = true; return klaar(DD.meting(DRIE_D_DIR, d || {}), 'meting'); }
    if (route === 'POST /app/drie-d/toevoeg') {
      const beurt = String(d && d.beurt || ''), ns = Array.isArray(d && d.n) ? d.n : [];
      if (!/^[a-z0-9-]{8,64}$/.test(beurt) || !ns.length || ns.length > DD.PER_KEER || ns.some(function (n) { return !Number.isInteger(n) || n < 1; })) return appWeiger(res, 400, 'geen bestand gekozen', 'drie-d toevoeg');
      const kenmerk = a.id + '|' + beurt, al = DD.vanBeurt(ddMap(), kenmerk);
      if (al) return klaar({ ok: true, al: true, model: al }, 'toevoeg');
      const dir = appUploadMap(a, beurt), lijst = appUploadLijst(dir), bronnen = [];
      try {
        for (const n of ns) {
          const x = lijst.find(function (b) { return b.n === n; });
          if (!x) return appWeiger(res, 409, 'het bestand kwam niet helemaal binnen; kies het opnieuw', 'drie-d toevoeg upload');
          bronnen.push({ fd: fs.openSync(path.join(dir, String(n)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), naam: x.naam, n: n });
        }
        const r = DD.toevoeg(DRIE_D_DIR, bronnen, d, nu, kenmerk);
        if (r.ok) {   // pas nu het in de catalogus staat, mag de upload weg
          try { ns.forEach(function (n) { fs.rmSync(path.join(dir, String(n)), { force: true }); fs.rmSync(path.join(dir, n + '.json'), { force: true }); }); if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch (e) { logError('drie-d-upload', e); }
        }
        return klaar(r, 'toevoeg');
      } finally { ddDicht(bronnen); }
    }
    return appWeiger(res, 404, 'onbekend', 'drie-d');
  } catch (e) {
    logError('drie-d', e);
    return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'drie-d fout');
  }
}
// POST /smal/drie-d — Socev leest mee ("welke modellen heb ik voor de Carbagerun-auto?") en zet een bestand dat David in het gesprek stuurde in
// de catalogus. Wijzigen, verbergen of wissen kan hier niet: dat doet David in de app.
function drieDSmal(d) {
  if (!DD) return { status: 404, j: { ok: false, fout: 'drie-d.js zit niet in deze release' } };
  const opdracht = String(d && d.opdracht || 'lijst');
  const fout = function (status, f) { return { status: status, j: { ok: false, fout: f, link: DD_LINK } }; };
  if (opdracht === 'lijst') {
    const zichtbaar = DD.alle(DRIE_D_DIR).modellen.filter(function (m) { return !m.weg; }), z = String(d.zoek == null ? '' : d.zoek).slice(0, 120);
    const l = DD.zoek(zichtbaar, z);
    return { status: 200, j: { ok: true, opdracht: opdracht, zoek: z || undefined, aantal: l.length, totaal: zichtbaar.length, projecten: Array.from(new Set(zichtbaar.map(function (m) { return m.project; }).filter(Boolean))).sort(), modellen: l.map(DD.kort), link: DD_LINK } };
  }
  if (opdracht === 'model') {
    const m = DD.leesModel(DRIE_D_DIR, String(d.id || ''));
    if (!m || m.weg) return fout(404, 'geen model met dit id (vraag eerst de lijst)');
    return { status: 200, j: { ok: true, opdracht: opdracht, model: Object.assign(DD.kort(m), { alle_versies: m.versies.map(function (v) { return { versie: v.v, op: v.op, noot: v.noot || undefined, bestanden: v.bestanden.map(function (b) { return b.naam; }) }; }) }), link: DD_LINK } };
  }
  if (opdracht !== 'toevoeg') return fout(400, 'onbekende opdracht (lijst, model, toevoeg)');
  const o = DD.openUitBeurt(APP_IO, String(d.job || ''), String(d.map || 'in'), d.bestand);
  if (o.fout) return fout(400, o.fout);
  try {
    const r = DD.toevoeg(ddMap(), [{ fd: o.fd, naam: o.naam }], { naam: d.naam, soort: d.soort || 'print', project: d.project, noot: d.noot, bij: d.bij || undefined }, new Date().toISOString(), '');
    return r.ok ? { status: 200, j: { ok: true, opdracht: opdracht, al: r.al === true, model: DD.kort(r.model), link: DD_LINK } } : fout(r.status || 400, r.fout);
  } finally { try { fs.closeSync(o.fd); } catch (e) { /* al dicht */ } }
}
// ── einde OVIS 3D ──
  return { appDrieD, drieDSmal };
};
