'use strict';
// server-delen/gezondheid.js — uit server.js geknipt (regels 16383–16456 van 731f72b) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AN, APP_DATA, appLeesStreng, appSchrijfJson, appStuur, appWeiger, fs, logError, loketMeld, ovisAms, path } = S;
// ── App Gezondheid (wv937; ontwerp + Fable-review mk-scripts/wv937): Davids eigen gezondheid, alleen lezen ──
// WAAROM. David 23-10-2026: "We moeten de health pod ook nog toegankelijk maken via een App hier in OVIS." De pod-pagina zit achter de
// Olares-login; de App toont hetzelfde in Socev-blauw. gezondheid-app.js haalt het bij de health-pod (leessleutel, vaste host, alleen GET)
// en de knie-app (Socev-servicetoken, alleen /api/samenvatting) en bouwt het antwoord veld voor veld op. Hier alleen: niet op een vaste
// plek (gezondheid niet op de spreekkamer-pc; zoals Financiën), een auditregel per keer openen (route, apparaat, status; geen inhoud),
// 60 s in het geheugen tegen Ververs-spam en hooguit 30 min als terugval als de health-pod even weg is (de App zegt dan "van HH:MM").
// Een half antwoord (een blok faalde) wordt niet bewaard. Niets op schijf. Opgaven: niet hier — de App vult het gesprek met Davids
// eigen zin en Socev gebruikt de bestaande opgaveroute (skill health-pod; Fable wv937 #11: geen tweede schrijfweg).
// Lui geladen (pas bij het eerste verzoek of /health): het app-blok draait in de poort- en UI-toets in een vm zonder __dirname.
let appGezMod;   // undefined = nog niet geprobeerd, null = niet in deze release
function gezondheidMod() {
  if (appGezMod !== undefined) return appGezMod;
  appGezMod = null;
  try {
    const p = path.join(__dirname, 'gezondheid-app.js');
    if (fs.existsSync(p)) appGezMod = require(p).maak({ env: process.env, fout: logError });
  } catch (e) { logError('gezondheid', e); }
  return appGezMod;
}
function gezondheidInfo() {
  const g = gezondheidMod();
  if (!g) return { aan: false };
  try { return g.health(); } catch (e) { return { aan: true, fout: true }; }
}
const APP_GEZ_CACHE_MS = 60000, APP_GEZ_TERUGVAL_MS = 30 * 60000;
const appGezCache = {};   // route -> { op, j }
async function appGezondheid(req, res, a, route) {
  res._app.reden = route === 'GET /app/gezondheid' ? 'gezondheid' : 'gezondheid genoom';
  const gezondheid = gezondheidMod();
  if (!gezondheid) return appWeiger(res, 404, 'Gezondheid zit niet in deze versie van de pod', 'gezondheid ontbreekt');
  const nu = Date.now(), c = appGezCache[route];
  if (c && nu - c.op < APP_GEZ_CACHE_MS) return appStuur(res, 200, Object.assign({}, c.j, { vaste_plek: false, bijgewerkt: new Date(c.op).toISOString() }));
  let r;
  try { r = await (route === 'GET /app/gezondheid' ? gezondheid.overzicht() : gezondheid.genoom()); }
  catch (e) { logError('app-gezondheid', new Error('onverwacht')); r = { status: 503, j: { ok: false, fout: 'Gezondheid is nu niet te lezen; probeer het zo opnieuw.' } }; }
  if (r.status !== 200) {
    if (c && nu - c.op < APP_GEZ_TERUGVAL_MS) return appStuur(res, 200, Object.assign({}, c.j, { vaste_plek: false, bijgewerkt: new Date(c.op).toISOString(), oud: true }));
    res._app.reden += ' weg';
    return appStuur(res, r.status, r.j);
  }
  // half antwoord: niet bewaren, maar de laatste volle stand blijft als terugval staan (Fable wv937 diff #3)
  if (r.j.fouten && r.j.fouten.length) res._app.reden += ' half (' + r.j.fouten.map(function (f) { return f.blok; }).join(',') + ')';
  else appGezCache[route] = { op: nu, j: r.j };
  if (route === 'GET /app/gezondheid') gezondheidTellerNul();
  return appStuur(res, 200, Object.assign({}, r.j, { vaste_plek: false, bijgewerkt: new Date(nu).toISOString() }));
}
// wv5130 (David 25-12-2026: "een 3D-render van mij, waaraan idd zaken gekoppeld zijn"): zijn 3D-figuur. De bestanden (stilstaand beeld, model,
// plekken) maakt de videokaart eenmalig; ze staan alleen op de pod (/opt/data/david-3d/uit, 0700) en gaan alleen langs deze route naar zijn
// ingelogde app: nooit in een repo of in de uitgave van de app. Vaste bestandsnamen, geen pad of naam uit het verzoek. Als JSON met base64,
// omdat de Pages Function alleen JSON van de pod doorlaat. Geen figuur = versie null: de app toont dan de neutrale figuur.
const GEZ_FIGUUR_MAX = 8 * 1024 * 1024;
let gezFiguurKlaar = null;   // { sleutel, versie, plekken, beeld, model } zolang de bestanden niet veranderen
function gezFiguurLees(naam, max) {
  const map = process.env.GEZ_FIGUUR_MAP || '/opt/data/david-3d/uit';
  const fd = fs.openSync(path.join(map, naam), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size < 1 || st.size > max) throw new Error('figuur ' + naam);
    return { sleutel: naam + ':' + st.size + ':' + st.mtimeMs, inhoud: function () { return fs.readFileSync(fd); }, dicht: function () { fs.closeSync(fd); } };
  } catch (e) { fs.closeSync(fd); throw e; }
}
function appGezondheidFiguur(req, res, a, route) {
  const model = route === 'GET /app/gezondheid/figuur/model';
  res._app.reden = 'gezondheid figuur' + (model ? ' model' : '');
  const open = [];
  try {
    for (const b of [['figuur.json', 65536], ['beeld.webp', 262144], ['model.bin', GEZ_FIGUUR_MAX]]) open.push(gezFiguurLees(b[0], b[1]));
    const sleutel = open.map(function (o) { return o.sleutel; }).join('|');
    if (!gezFiguurKlaar || gezFiguurKlaar.sleutel !== sleutel) {
      const j = JSON.parse(open[0].inhoud().toString('utf8'));
      if (!j || typeof j.versie !== 'string' || !/^[a-z0-9]{6,20}$/.test(j.versie) || !j.plekken || typeof j.plekken !== 'object') throw new Error('figuur.json');
      const plekken = {};
      for (const k of Object.keys(j.plekken)) { const p = j.plekken[k]; if (/^[a-z]{2,16}$/.test(k) && Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) plekken[k] = [p[0], p[1]]; }
      gezFiguurKlaar = { sleutel: sleutel, versie: j.versie, plekken: plekken, beeld: 'data:image/webp;base64,' + open[1].inhoud().toString('base64'), model: open[2].inhoud().toString('base64') };
    }
    const f = gezFiguurKlaar;
    return appStuur(res, 200, model ? { ok: true, versie: f.versie, model: f.model } : { ok: true, versie: f.versie, plekken: f.plekken, beeld: f.beeld });
  } catch (e) {
    if (!e || e.code !== 'ENOENT') { logError('gezondheid-figuur', new Error('niet te lezen')); res._app.reden += ' weg'; }
    return appStuur(res, 200, { ok: true, versie: null });
  } finally { for (const o of open) o.dicht(); }
}
// wv3936 (besluitenpagina nr 164 = 2C64, David Ja 22-11): Gezondheid "Deze week". Nachtketenstap gezondheid-week (06:30, primaire kant,
// vóór apps-editie van 06:50): de pod rekent (gezondheid.week(), geen taalmodel) en meldt alleen bij een NIEUWE afwijking (een soort die
// in de 7 dagen ervoor niet gemeld is) één editie-regel in het loket (app gezondheid → "Uit je Apps" in het ochtendbericht) en een teller
// op de tegel. Een gewone dag: niets. Na 06:50 (keten liep achter) geen editie meer, wel de teller. Opent David Gezondheid, dan gaat de
// teller op nul. Wat gemeld is staat in APP_DATA/gezondheid-week.json (soort → dag, plus de laatste stand zonder meetwaarden).
function gezWeekBestand() { return path.join(APP_DATA, 'gezondheid-week.json'); }   // lui: de UI-/poorttoets knipt dit blok zonder APP_DATA
function gezondheidTellerNul() {
  if (typeof AN === 'undefined' || !AN || typeof loketMeld !== 'function') return;   // UI-/poorttoets laden dit blok zonder het loket
  loketMeld({ app: 'gezondheid', onderwerp: 'deze-week', laan: 'teller', aantal: 0 }).catch(function (e) { logError('gezondheid-teller', e); });
}
async function gezondheidWeekStap(ctx, opt) {
  const o = opt || {};
  const g = o.mod || gezondheidMod();
  if (!g || typeof g.week !== 'function' || typeof AN === 'undefined' || !AN) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const t = o.ams || ovisAms(), dag = ctx && ctx.datum ? ctx.datum : t.datum;
  const st = appLeesStreng(o.bestand || gezWeekBestand(), {});
  if (st.dag === dag) return { ok: true, al_gedaan: true };
  const dw = await g.week();   // gooit als de metingen niet te lezen zijn: de keten meldt het (box-rij), geen regel en geen teller
  const k = g.weekNieuw(dw, st.gemeld, dag);
  const laat = dag === t.datum && t.uur * 60 + t.min >= 6 * 60 + 50;
  if (k.nieuw.length) {
    const regel = g.weekRegel(dw, k.nieuw);
    if (regel && !laat) await loketMeld({ app: 'gezondheid', onderwerp: 'deze-week', laan: 'editie', editie: 'ochtend', datum: dag, tekst: regel, doel: { scherm: 'gezondheid' } });
    await loketMeld({ app: 'gezondheid', onderwerp: 'deze-week', laan: 'teller', aantal: k.nieuw.length, vervalt: AN.eindeDagErna(dag), doel: { scherm: 'gezondheid' } });
  }
  appSchrijfJson(o.bestand || gezWeekBestand(), { dag: dag, op: new Date().toISOString(), gemeld: k.gemeld, afwijkingen: dw.afwijkingen, nieuw: k.nieuw, editie: k.nieuw.length > 0 && !laat });
  return { ok: true, detail: { afwijkingen: dw.afwijkingen.length, nieuw: k.nieuw.length, te_laat: laat || undefined } };
}
  return { appGezondheid, appGezondheidFiguur, gezondheidInfo, gezondheidWeekStap };
};
