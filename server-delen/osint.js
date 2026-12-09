'use strict';
// server-delen/osint.js — uit server.js geknipt (regels 29483–29666 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_JOB_RE, appBestandPad, appBewaardVan, appStuur, appTeller, appWeiger, facturenOpen, facturenRoutes, fs, logError, mailApp, path, rolPrimair } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): tibberMgmt
// ── OVIS OSINT (wv2694, 7-11-2026; ontwerp "OVIS OSINT - openbare bronnen over personen, adressen, bedrijven en nummers" § 4–5; David Ja 7-11 21:32) ──
// osint.py (bronnenlaag, centrale poort vóór elke externe aanroep, osint.sqlite met cache 30 d en logboek 1 jaar) draait als los Python-proces
// met de uv-venv /opt/data/venvs/osint (phonenumbers; OSINT_PYTHON overschrijft). Ontbreekt die, dan python3: de telefooningang meldt dan
// dat de offline duiding ontbreekt. App-routes achter de app-sessie: GET /app/osint (logboek + doelen), POST /app/osint/zoek
// {ingang, term, doel, doel_tekst, vers} met wie = david (60/uur). Socev: POST /smal/osint (skill osint; wie = socev met de Socev-sleutel,
// anders machinekamer; herkomst bepaalt in osint.py of iets naar buiten mag; geen kaartbeelden). De zoekterm komt nooit in api.log.
// Het kind krijgt alleen de omgevingsnamen die de eigen bronnen nodig hebben. Alleen op de primaire kant (daar staat osint.sqlite).
const OSINT_SCRIPT = path.join(__dirname, 'osint.py');
const OSINT_ENV = ['PATH', 'HOME', 'LANG', 'PORT', 'API_SECRET', 'SUPABASE_RPC_CONTACTEN', 'N8N_WEBHOOK_AGENDA_API', 'VAULT_DIR', 'OSINT_DB', 'EP_ONLINE_SLEUTEL'];   // wv2698: EP-online pas met Davids gratis RVO-sleutel (wv2712: liever uit de kluis via stdin, zie osintSleutels)
function osintPython() {
  const v = process.env.OSINT_PYTHON || '/opt/data/venvs/osint/bin/python';
  try { fs.accessSync(v, fs.constants.X_OK); return v; } catch (e) { return 'python3'; }
}
function osintInfo() { return { aan: fs.existsSync(OSINT_SCRIPT), python: osintPython() === 'python3' ? 'systeem' : 'venv' }; }
function osintRun(args, invoer) {
  return new Promise(function (ok) {
    const env = {};
    OSINT_ENV.forEach(function (k) { if (process.env[k] !== undefined) env[k] = process.env[k]; });
    let p;
    try {
      p = require('child_process').execFile(osintPython(), ['-I', OSINT_SCRIPT].concat(args), { timeout: 120000, maxBuffer: 16 * 1024 * 1024, env: env }, function (e, out) {
        if (e) { logError('osint', new Error('osint.py ' + args[0] + ': ' + String(e.code || e.signal || 'fout'))); return ok({ ok: false, fout: 'OSINT gaf geen antwoord' }); }
        try { ok(JSON.parse(out)); } catch (x) { ok({ ok: false, fout: 'OSINT gaf onleesbare uitvoer' }); }
      });
    } catch (e) { logError('osint', e); return ok({ ok: false, fout: 'OSINT kon niet starten' }); }
    p.stdin.on('error', function () {});
    p.stdin.end(invoer === undefined ? '' : JSON.stringify(invoer));
  });
}
function osintInvoer(d, wie) {
  const t = function (x, n) { const v = String(x == null ? '' : x).slice(0, n).trim(); return v || null; };
  const v = { ingang: t(d.ingang, 12) || 'auto', term: t(d.term, 200) || '', doel: t(d.doel, 20), doel_tekst: t(d.doel_tekst, 120),
    herkomst: wie === 'david' ? 'david' : t(d.herkomst, 40), wie: wie, vers: d.vers === true, beelden: wie === 'david' };
  // wv2698: mailkop (ingang mail, ≤ 60.000 tekens; alleen de kop wordt gelezen) en bestand (alleen App, base64 ≤ 10 MB; ExifTool lokaal)
  if (typeof d.kop === 'string' && d.kop.trim()) v.kop = d.kop.slice(0, 60000);
  if (wie === 'david' && typeof d.bestand === 'string' && d.bestand.length <= 14 * 1024 * 1024) { v.bestand = d.bestand; v.naam = t(d.naam, 120); }
  return v;
}
// wv2712: sleutels voor OSINT (EP-online, Mapillary; wv2723 Google Street View) uit de kluis, alleen deze drie namen, 10 minuten in het geheugen (ook 'geen').
// Ze gaan via stdin naar osint.py (nooit in de omgeving, api.log of de uitkomst); de kluis niet bereikbaar = zonder sleutels verder.
let osintSleutelCache = { t: 0, w: null };
async function osintSleutels() {
  if (osintSleutelCache.w && Date.now() - osintSleutelCache.t < 600000) return osintSleutelCache.w;
  const w = {};
  try {
    if (typeof S.tibberMgmt !== 'function') return w;
    const r = await S.tibberMgmt("select name, decrypted_secret as w from vault.decrypted_secrets where name in ('ep_online_sleutel', 'mapillary_token', 'google_streetview_sleutel')");
    r.forEach(function (x) {
      const v = x && typeof x.w === 'string' ? x.w.trim() : '';
      if (v && x.name === 'ep_online_sleutel') w.ep_online = v;
      if (v && x.name === 'mapillary_token') w.mapillary = v;
      if (v && x.name === 'google_streetview_sleutel') w.google_streetview = v;   // wv2723: Davids eigen Google-project (kost geld boven 10.000/maand; dagplafond 300)
    });
  } catch (e) { osintSleutelCache = { t: Date.now() - 480000, w: w }; return w; }   // review-ZOU 6: kluis traag/weg = 2 min zonder sleutels, niet elke zoekvraag 20 s wachten
  osintSleutelCache = { t: Date.now(), w: w };
  return w;
}
async function osintZoekMetSleutels(v) {
  if (v.ingang === 'auto' || v.ingang === 'adres') v.sleutels = await osintSleutels();
  return osintRun(['zoek'], v);
}
async function appOsint(req, res, a, route, d) {
  if (!fs.existsSync(OSINT_SCRIPT)) return appWeiger(res, 404, 'OSINT zit niet in deze versie van de pod', 'osint ontbreekt');
  if (!rolPrimair()) return appWeiger(res, 409, 'OSINT werkt alleen op de hoofdpod', 'osint niet primair');
  if (route === 'GET /app/osint') {
    if (!appTeller('osint_lijst', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens osint lijst');
    const r = await osintRun(['logboek', '60']);
    if (r.ok) res._app.stil = true; else res._app.reden = 'osint logboek fout';
    return appStuur(res, r.ok ? 200 : 503, r);
  }
  if (route === 'GET /app/osint/instelling' || route === 'POST /app/osint/instelling') {
    // wv2698: Davids eigen gebruikersnamen, mailadressen en domeinen (Mijn voetafdruk, Lijkende domeinen); alleen via de App
    if (!appTeller('osint_inst', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens osint instelling');
    const lijst = function (x) { return Array.isArray(x) ? x.slice(0, 20).map(function (y) { return String(y == null ? '' : y).slice(0, 80); }) : undefined; };
    const zet = route === 'POST /app/osint/instelling' ? { gebruikersnamen: lijst((d || {}).gebruikersnamen), adressen: lijst((d || {}).adressen), domeinen: lijst((d || {}).domeinen) } : null;
    const r = await osintRun(['instelling'], zet ? { zet: zet } : {});
    res._app.reden = 'osint instelling ' + (zet ? 'zet' : 'lees');
    return appStuur(res, r.ok ? 200 : 503, r);
  }
  if (route.indexOf('GET /app/osint/bewaard/') === 0) {
    // wv4156 (2C94 c): tik in het logboek = het bewaarde antwoord, zonder nieuwe zoekvraag en zonder aanroep naar buiten
    if (!appTeller('osint_lijst', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens osint lijst');
    const id = route.slice('GET /app/osint/bewaard/'.length);
    const r = await osintRun(['bewaard', id], { sleutels: await osintSleutels() });
    res._app.reden = 'osint bewaard ' + (r.ok ? 'ja' : String(r.fout || 'fout').slice(0, 20));
    return appStuur(res, r.ok ? 200 : (r.fout === 'niet bewaard' || r.fout === 'onbekende zoekvraag' ? 404 : 503), r);
  }
  if (route === 'GET /app/osint/grafiek') {
    if (!appTeller('osint_lijst', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens osint lijst');
    const r = await osintRun(['grafiek', '60']);
    if (r.ok) res._app.stil = true; else res._app.reden = 'osint grafiek fout';
    return appStuur(res, r.ok ? 200 : 503, r);
  }
  if (!appTeller('osint', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens osint');
  const ing = String((d || {}).ingang || '');
  if ((ing === 'voetafdruk' || ing === 'lijkend' || route === 'POST /app/osint/bestand') && !appTeller('osint_zwaar', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 20 zware rondes)', 'grens osint zwaar');
  if (route === 'POST /app/osint/bestand' && ing !== 'bestand') return appWeiger(res, 400, 'alleen voor een bestand', 'osint bestand ingang');
  if (route === 'POST /app/osint/bestand' && typeof (d || {}).bestand === 'string' && d.bestand.length > 14 * 1024 * 1024) return appWeiger(res, 413, 'bestand te groot (hooguit 10 MB)', 'osint bestand groot');
  if (route === 'POST /app/osint/zoek' && ing === 'bestand') return appWeiger(res, 400, 'een bestand gaat via /app/osint/bestand', 'osint bestand route');
  if (route === 'POST /app/osint/bestand' && d && d.bron != null) {
    // wv4156 (2C94 e): een bestand dat al op de pod staat (Bestanden), zonder upload. Alleen lezen; de pod geeft osint.py een kopie in het geheugen.
    const g = await osintBronLees(d.bron, a);   // wv4288: ook een mailbijlage of een factuur
    if (!g.ok) return appWeiger(res, g.status, g.fout, 'osint bestand bron ' + String((d.bron && d.bron.soort) || '?').replace(/[^a-z]/g, '').slice(0, 8));
    d = { ingang: 'bestand', bestand: g.inhoud.toString('base64'), naam: g.naam };
  }
  const r = await osintZoekMetSleutels(osintInvoer(d || {}, 'david'));
  res._app.reden = 'osint zoek ' + String(r.ingang || '?').slice(0, 10) + ' ' + String((r.poort && r.poort.niveau) || 'fout').slice(0, 8) + ' extern ' + (Number(r.extern) || 0) + (r.cache ? ' cache' : '');
  return appStuur(res, r.ok ? 200 : (r.fout === 'lege zoekterm' || r.fout === 'onbekende ingang' ? 400 : 503), r);
}
// wv4156 (2C94 e): bron {soort: 'bestand', job, n} = een bestand uit Bestanden (app-bestanden; een verwijzing naar een agentbestand volgt
// appBestandPad). Hooguit 10 MB, geen koppelingen volgen. wv4288: ook {soort: 'mail', draad, bericht, naam} en {soort: 'factuur', id}
// (osintBronMail / osintBronFactuur hieronder).
const OSINT_BRON_MAX = 10 * 1024 * 1024;
function osintBestandUitBron(bron) {
  const b = bron && typeof bron === 'object' ? bron : {};
  if (b.soort !== 'bestand') return { ok: false, status: 400, fout: 'onbekende bron' };
  if (!APP_JOB_RE.test(String(b.job || '')) || !Number.isInteger(b.n) || b.n < 0 || b.n > 999) return { ok: false, status: 400, fout: 'onbekend bestand' };
  const m = appBewaardVan(String(b.job));
  const x = m && Array.isArray(m.bestanden) ? m.bestanden.find(function (y) { return y && y.n === b.n; }) : null;
  const abs = x ? appBestandPad(m, x) : null;
  if (!abs) return { ok: false, status: 404, fout: 'dit bestand staat niet (meer) in Bestanden' };
  let fd = null;
  try {
    fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, status: 404, fout: 'dit bestand staat niet (meer) in Bestanden' };
    if (st.size > OSINT_BRON_MAX) return { ok: false, status: 413, fout: 'bestand te groot (hooguit 10 MB)' };
    if (st.size === 0) return { ok: false, status: 400, fout: 'leeg bestand' };
    const inhoud = Buffer.alloc(st.size);
    let gelezen = 0;
    while (gelezen < st.size) { const n = fs.readSync(fd, inhoud, gelezen, st.size - gelezen, gelezen); if (!n) break; gelezen += n; }
    return { ok: true, inhoud: inhoud.subarray(0, gelezen), naam: String(x.naam || 'bestand').slice(0, 120) };
  } catch (e) { return { ok: false, status: 404, fout: 'dit bestand staat niet (meer) in Bestanden' }; }
  finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* al dicht */ } }
}
// wv4288 (2C94 e, restant): een mailbijlage of een factuur als bron, zonder upload. Beide alleen lezen en via de bestaande routes:
// mail = mail-app.js bijlage() (leest het gesprek opnieuw, de bijlage moet bij dat bericht horen; het lees-luik mail_bijlage, er wordt niets
// gelabeld of gearchiveerd); factuur = facturen.js GET document/<id> (rolcontrole, uurteller en auditrij van Facturen; niets in Facturen
// zelf gebouwd, David Nee op 2C35). De patiëntpoort op de inhoud zit in osint.py (zoek_bestand), zoals bij een eigen upload.
function osintBronBytes(inhoud, naam) {
  const buf = Buffer.from(typeof inhoud === 'string' ? inhoud : '', 'base64');
  if (buf.length > OSINT_BRON_MAX) return { ok: false, status: 413, fout: 'bestand te groot (hooguit 10 MB)' };
  if (!buf.length) return { ok: false, status: 400, fout: 'leeg bestand' };
  return { ok: true, inhoud: buf, naam: String(naam || 'bestand').slice(0, 120) };
}
async function osintBronMail(b, mail) {
  if (!mail || typeof mail.bijlage !== 'function') return { ok: false, status: 404, fout: 'De Mail-App zit niet in deze versie van de pod' };
  const re = /^[0-9a-f]{10,24}$/;
  if (!re.test(String(b.draad || '')) || !re.test(String(b.bericht || '')) || typeof b.naam !== 'string' || !b.naam || b.naam.length > 1000) return { ok: false, status: 400, fout: 'onbekende bijlage' };
  let r;
  try { r = await mail.bijlage({ draad: String(b.draad), bericht: String(b.bericht), naam: b.naam }); } catch (e) { r = null; }
  if (!r || r.status !== 200 || !r.j || !r.j.ok) return { ok: false, status: r && r.status >= 400 ? r.status : 502, fout: String((r && r.j && r.j.fout) || 'Gmail gaf de bijlage nu niet').slice(0, 160) };
  return osintBronBytes(r.j.inhoud, b.naam);
}
function osintBronFactuur(b, f) {
  const id = String(b.id || '');
  if (!/^[0-9a-f]{16}$/.test(id)) return { ok: false, status: 400, fout: 'onbekende factuur' };
  if (!f || !f.routes || typeof f.routes.app !== 'function') return { ok: false, status: 404, fout: 'Facturen zit niet in deze versie van de pod' };
  const fdb = f.open();
  if (!fdb) return { ok: false, status: 503, fout: 'Facturen is nu niet te openen' };
  let doc = null;
  try { doc = fdb.db.prepare('SELECT document FROM factuur WHERE id = ?').get(id); } catch (e) { doc = null; }
  if (!doc || !doc.document) return { ok: false, status: 404, fout: 'deze factuur staat niet (meer) in Facturen' };
  // de rolcontrole (magFactuur), de uurteller en de auditrij doet facturen.js zelf, net als bij Bekijk in Facturen
  const r = f.routes.app(fdb, { methode: 'GET', pad: '/app/facturen/document/' + doc.document, d: {}, rol: f.rol(fdb), primair: f.primair() });
  if (!r || r.status !== 200 || !r.j) return { ok: false, status: r && r.status >= 400 ? r.status : 500, fout: String((r && r.j && r.j.fout) || 'Facturen gaf het stuk niet').slice(0, 160) };
  return osintBronBytes(r.j.inhoud, r.j.naam);
}
async function osintBronLees(bron, a) {
  const b = bron && typeof bron === 'object' ? bron : {};
  if (b.soort === 'mail') return osintBronMail(b, typeof mailApp !== 'undefined' ? mailApp : null);
  if (b.soort === 'factuur') {
    return osintBronFactuur(b, { routes: typeof facturenRoutes !== 'undefined' ? facturenRoutes : null, open: facturenOpen, primair: function () { return rolPrimair(); },
      rol: function (fdb) { return facturenRoutes.rolVoor(fdb, { ingang: 'app', wie: 'david (' + String((a && (a.naam || a.id)) || 'app').slice(0, 60) + ') via OSINT' }); } });
  }
  return osintBestandUitBron(b);
}
async function smalOsint(d, socev) {
  if (!fs.existsSync(OSINT_SCRIPT)) return { status: 404, j: { ok: false, fout: 'OSINT zit niet in deze versie van de pod' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'OSINT werkt alleen op de hoofdpod' } };
  const r = await osintZoekMetSleutels(osintInvoer(d || {}, socev ? 'socev' : 'machinekamer'));
  return { status: r.ok ? 200 : (r.fout === 'lege zoekterm' || r.fout === 'onbekende ingang' ? 400 : 503), j: r };
}
// ── einde OVIS OSINT ──
  return { OSINT_SCRIPT, appOsint, osintInfo, osintRun, osintSleutels, smalOsint };
};
