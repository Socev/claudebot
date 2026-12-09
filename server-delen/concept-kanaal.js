'use strict';
// server-delen/concept-kanaal.js — uit server.js geknipt (regels 11991–12079 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_KANALEN, APP_TEKST_MAX, appLeesStreng, appRegister, appSchrijfJson, appStuur, appTeller, appWeiger, crypto, fs, logError, path } = S;
// ── Concept per kanaal (wv159, bouwplan § 4.11; David 8-10: "ik had hier wat getikt, ging even weg … en mijn getikte tekst
// was weg. Kunnen we zorgen dat dat blijft staan?") ──
// Naar de achtergrond = inhoud leeg (§ 4.11), dus de app kan het concept niet zelf vasthouden en de browser mag het niet
// bewaren. Het ongestuurde concept staat daarom hier, per apparaat en per kanaal, versleuteld (AES-256-GCM) met een sleutel
// die alleen uit het apparaatcookie te maken is (HMAC van het geheim; het register kent alleen sha256 van dat geheim): op schijf
// en in een back-up is concepten.json zonder dat apparaat onleesbaar. Dat beschermt alleen de opslag: het geheim reist met elk
// verzoek mee en de pod ziet de tekst bij bewaren en lezen in zijn geheugen (Fable-review wv159 M2). Hooguit 24 u; weg bij versturen (POST /app/beurt), intrekken,
// noodstop en voor elk apparaat dat niet meer actief is. Geen inhoud in het auditlog; bewaren en lezen zijn stil (bij elke
// typpauze een verzoek). Alleen tekst: bijlagen blijven niet staan (een File kan de pod niet terugzetten).
const APP_CONCEPTEN = path.join(APP_DATA, 'concepten.json');
const APP_CONCEPT_MS = 24 * 3600 * 1000;
const APP_CONCEPT_PER_UUR = 600;   // de app bewaart hooguit eens per 2-10 s terwijl David typt
function appConceptSleutel(req, a) {
  const m = /^([a-f0-9]{16})\.([a-f0-9]{64})$/.exec(String(req.headers['x-app-apparaat'] || ''));
  if (!m || m[1] !== a.id) return null;
  return crypto.createHmac('sha256', Buffer.from(m[2], 'hex')).update('socev-concept-v1').digest();
}
// Eén apparaat (en eventueel één kanaal) weghalen; stil bij een fout (het concept is dan nog hooguit 24 u onleesbaar aanwezig).
function appConceptWeg(id, kanaal) {
  try {
    const alle = appLeesStreng(APP_CONCEPTEN, {});
    if (!alle[id] || (kanaal && !alle[id][kanaal])) return;
    if (kanaal) delete alle[id][kanaal]; else delete alle[id];
    if (alle[id] && !Object.keys(alle[id]).length) delete alle[id];
    appSchrijfJson(APP_CONCEPTEN, alle);
  } catch (e) { logError('app-concept', e); }
}
function appConceptOpruim() {
  try {
    if (!fs.existsSync(APP_CONCEPTEN)) return;
    let alle;
    try { alle = appLeesStreng(APP_CONCEPTEN, {}); } catch (e) { fs.unlinkSync(APP_CONCEPTEN); logError('app-concept', e); return; }   // kapot = weg (alleen concepten)
    const act = new Set(appRegister().apparaten.filter(function (x) { return x.actief; }).map(function (x) { return x.id; }));
    const nu = Date.now();
    let anders = false;
    Object.keys(alle).forEach(function (id) {
      const per = alle[id];
      if (!act.has(id) || !per || typeof per !== 'object') { delete alle[id]; anders = true; return; }
      Object.keys(per).forEach(function (k) { if (!APP_KANALEN[k] || !(nu - Date.parse(per[k] && per[k].op) < APP_CONCEPT_MS)) { delete per[k]; anders = true; } });
      if (!Object.keys(per).length) { delete alle[id]; anders = true; }
    });
    if (anders) appSchrijfJson(APP_CONCEPTEN, alle);
  } catch (e) { logError('app-concept', e); }
}
function appConceptRoute(req, res, a, kanaal) {
  res._app.stil = true;
  if (!APP_KANALEN[kanaal]) return appWeiger(res, 404, 'onbekend kanaal', 'concept kanaal');
  let alle;
  try { alle = appLeesStreng(APP_CONCEPTEN, {}); } catch (e) { logError('app-concept', e); return appStuur(res, 200, { ok: true, concept: null, fout: 'concepten onleesbaar' }); }
  const c = alle[a.id] && alle[a.id][kanaal];
  if (!c) return appStuur(res, 200, { ok: true, concept: null });
  const k = appConceptSleutel(req, a);
  let tekst = null;
  if (k && Date.now() - Date.parse(c.op) < APP_CONCEPT_MS) {
    try {
      const dc = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(String(c.iv), 'base64'));
      dc.setAAD(Buffer.from(a.id + '|' + kanaal));
      dc.setAuthTag(Buffer.from(String(c.tag), 'base64'));
      tekst = Buffer.concat([dc.update(Buffer.from(String(c.ct), 'base64')), dc.final()]).toString('utf8');
    } catch (e) { tekst = null; }
  }
  if (tekst === null) { appConceptWeg(a.id, kanaal); return appStuur(res, 200, { ok: true, concept: null }); }   // verlopen of niet te ontsleutelen
  appStuur(res, 200, { ok: true, concept: { tekst: tekst, op: c.op } });
}
function appConceptZet(req, res, a, d) {
  res._app.stil = true;
  const kanaal = String(d.kanaal || '');
  if (!APP_KANALEN[kanaal]) return appWeiger(res, 400, 'onbekend kanaal', 'concept kanaal');
  if (typeof d.tekst !== 'string') return appWeiger(res, 400, 'tekst ontbreekt', 'concept tekst');
  if (d.tekst.length > APP_TEKST_MAX) return appWeiger(res, 413, 'concept te lang (max ' + APP_TEKST_MAX + ' tekens)', 'concept te lang');
  if (!d.tekst.trim()) { appConceptWeg(a.id, kanaal); return appStuur(res, 200, { ok: true, bewaard: false }); }
  if (!appTeller('concept', APP_CONCEPT_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak bewaard dit uur', 'grens concept');
  const k = appConceptSleutel(req, a);
  if (!k) return appWeiger(res, 400, 'apparaatcookie ontbreekt', 'concept sleutel');
  try {
    let alle;
    // kapot bestand (alleen concepten): opnieuw beginnen in plaats van tot de opruimronde te weigeren (Fable-review wv159 K1)
    try { alle = appLeesStreng(APP_CONCEPTEN, {}); } catch (e) { logError('app-concept', e); alle = {}; }
    const iv = crypto.randomBytes(12);
    const ci = crypto.createCipheriv('aes-256-gcm', k, iv);
    ci.setAAD(Buffer.from(a.id + '|' + kanaal));
    const ct = Buffer.concat([ci.update(d.tekst, 'utf8'), ci.final()]);
    const op = new Date().toISOString();
    alle[a.id] = Object.assign({}, alle[a.id] || {});
    alle[a.id][kanaal] = { iv: iv.toString('base64'), tag: ci.getAuthTag().toString('base64'), ct: ct.toString('base64'), op: op };
    appSchrijfJson(APP_CONCEPTEN, alle);
    appStuur(res, 200, { ok: true, bewaard: true, op: op });
  } catch (e) { logError('app-concept', e); appWeiger(res, 500, 'bewaren lukte niet', 'concept schrijven'); }
}
  return { APP_CONCEPTEN, appConceptOpruim, appConceptRoute, appConceptWeg, appConceptZet };
};
