'use strict';
// server-delen/cijfer-meester-rapporten.js — uit server.js geknipt (regels 15661–15715 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appSbRpc, appStuur, appWeiger, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appProjVault
// ── Cijfer-Meester › Rapporten (wv3729, besluitenpagina nr 153 = 2C53, David Ja 21-11) ──
// De rapporten en rekenbladen die de Cijfer-Meester maakte (zorgdata.producten, alleen 90_Cijfermeester/20_Producten/) als regel
// "Rapporten (N)" bovenin zijn gesprek; een tik opent het bestand in de lezer van de app (html opgeschoond in een shadow root, md,
// xlsx/pdf via Download). Vaste SELECT zonder invoer (public.zd_sql_lees, alleen-lezen), 10 min in het geheugen. Een bestand alleen op
// id uit die lijst, en alleen als het pad één bestandsnaam direct in die map is (geen submap, geen .., na realpath nog steeds in de map),
// een gewoon bestand van hooguit 20 MB met een bekende extensie. Openbare sectoranalyses, geen persoonsgegevens: ook op een vaste plek.
const APP_CM_RAPPORT_DIR = '90_Cijfermeester/20_Producten/';
const APP_CM_RAPPORT_SQL = "select product_id, naam, bestandspad, soort, gemaakt_op from producten where bestandspad like '90\\_Cijfermeester/20\\_Producten/%' order by gemaakt_op desc, product_id desc";
const APP_CM_RAPPORT_MIME = { html: 'text/html', md: 'text/markdown', csv: 'text/csv', pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const APP_CM_RAPPORT_MAX = 20 * 1024 * 1024, APP_CM_RAPPORT_MS = 10 * 60000;
let appCmRapportCache = null;   // { op, lijst }
function appCmRapportBestand(rel) {
  rel = String(rel || '');
  if (rel.indexOf(APP_CM_RAPPORT_DIR) !== 0) return null;
  const naam = rel.slice(APP_CM_RAPPORT_DIR.length);
  if (!naam || naam.length > 240 || /[\/\\\0]/.test(naam) || naam.charAt(0) === '.') return null;
  const ext = ((/\.([a-z0-9]{1,5})$/i.exec(naam) || [])[1] || '').toLowerCase();
  if (!APP_CM_RAPPORT_MIME[ext]) return null;
  try {
    const map = fs.realpathSync(path.join(S.appProjVault(), APP_CM_RAPPORT_DIR));
    const abs = fs.realpathSync(path.join(map, naam));
    if (path.dirname(abs) !== map) return null;
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > APP_CM_RAPPORT_MAX) return null;
    return { abs: abs, naam: naam, ext: ext, grootte: st.size };
  } catch (e) { return null; }
}
async function appCmRapporten() {
  if (appCmRapportCache && Date.now() - appCmRapportCache.op < APP_CM_RAPPORT_MS) return appCmRapportCache.lijst;
  const rijen = await appSbRpc('zd_sql_lees', { p_sql: APP_CM_RAPPORT_SQL }, 8000);
  const lijst = (Array.isArray(rijen) ? rijen : []).map(function (r) {
    const b = r && appCmRapportBestand(r.bestandspad);
    if (!b || !Number.isInteger(Number(r.product_id))) return null;
    return { id: Number(r.product_id), naam: String(r.naam || b.naam).replace(/\s+/g, ' ').trim().slice(0, 160), ext: b.ext,
      soort: b.ext === 'xlsx' || b.ext === 'csv' ? 'rekenblad' : 'rapport', datum: /^\d{4}-\d{2}-\d{2}/.test(String(r.gemaakt_op || '')) ? String(r.gemaakt_op).slice(0, 10) : null,
      grootte: b.grootte, pad: r.bestandspad };
  }).filter(Boolean);
  appCmRapportCache = { op: Date.now(), lijst: lijst };
  return lijst;
}
async function appCmRapportRoute(req, res, a, route, d) {
  res._app.stil = true;   // de app leest bij het openen van het gesprek
  let lijst;
  try { lijst = await appCmRapporten(); } catch (e) { logError('app-cm-rapporten', e); return appWeiger(res, 503, 'de rapportenlijst is nu niet te lezen', 'cm-rapporten fout'); }
  if (route === 'GET /app/cijfer-meester/rapporten')
    return appStuur(res, 200, { ok: true, rapporten: lijst.map(function (x) { return { id: x.id, naam: x.naam, ext: x.ext, soort: x.soort, datum: x.datum, grootte: x.grootte }; }) });
  const id = Number(d && d.id);
  const r = Number.isInteger(id) ? lijst.find(function (x) { return x.id === id; }) : null;
  const b = r ? appCmRapportBestand(r.pad) : null;
  if (!b) return appWeiger(res, 404, 'dit rapport is er niet (meer)', 'cm-rapport onbekend');
  let buf;
  try { buf = fs.readFileSync(b.abs); } catch (e) { return appWeiger(res, 404, 'dit rapport is niet te lezen', 'cm-rapport lezen'); }
  appStuur(res, 200, { ok: true, naam: b.naam, type: APP_CM_RAPPORT_MIME[b.ext], grootte: buf.length, inhoud: buf.toString('base64') });
}
  return { appCmRapportRoute };
};
