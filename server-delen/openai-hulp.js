'use strict';
// server-delen/openai-hulp.js — uit server.js geknipt (regels 24147–24237 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SECRET, SERVER_ECHT, berichtBody, berichtGeheimOk, berichtStuur, fs, logError, path, reqPath, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── OpenAI-hulp (wv2055, 30-10-2026; Davids Ja 30-10 22:09, vraag-id afd66b6a; box-rij #openai-tegoed) ──
// openai-hulp.js: één gedeelde OpenAI-aanroep met patiëntpoort + geheimenfilter, kostenteller per aanroep (OPENAI_DIR/openai.sqlite, tabel
// aanroep en batch; nooit tekst) en een eigen zachte grens (OPENAI_DIR/openai.json: aan, tegoed_usd, cyclus_eind [, cyclus_start]; wv2078:
// jaarcyclus met maandtempo; inst() herleest per minuut). Ontbreekt openai.json of staat aan niet op true: elke aanroep geweigerd (status uit).
// SLEUTEL: kluisnaam openai_api_key, NIET op de witte lijst (een OPENAI_API_KEY in de omgeving zou de Codex-CLI naar het API-tegoed zetten);
// gelezen via de Management-API zoals pdfSleutel, 10 min in het geheugen (ontbreekt hij: 2 min), alleen als Authorization-kop in de module.
// Routes (alleen API_SECRET = machinekamer; body {secret, ...}, alleen op de primaire kant):
//   POST /openai/vraag        {afnemer, model?, instructies?, invoer, max_uit?, effort?, schema?} → {ok, tekst, json?, model, usd, onvolledig}
//   POST /openai/boek         {afnemer, usd, ref, geschat?, dag?} → {ok, usd, al?}: kosten van een proef buiten de pod om (wv5303); geen aanroep
//   POST /openai/zoek         {afnemer, vraag, domeinen?, model?, max_zoek?, max_uit?, effort?, context?} → {ok, kandidaten, bronnen, zoekacties, usd} (wv2266)
//   POST /openai/batch        {afnemer, model?, instructies?, max_uit?, effort?, verzoeken:[{id, invoer}]} → {ok, id, aantal, geweigerd}
//   POST /openai/batch/stand  {id} → stand, en de antwoorden zodra hij klaar is
// /health.openai, de regel "OpenAI deze maand" in GET /app/tokens (veld openai) en GET /app/tokens/openai (wv2078: Verbruikspagina,
// uitsplitsing per model, afnemer, standaard/batch en tokensoort) tonen alleen bedragen, aantallen en tijden.
const OPENAI_DIR = serverPad('openai', process.env.OPENAI_DIR, '/opt/data/openai', serverProefDeel('openai'));
const OPENAI_SLEUTEL_NAAM = 'openai_api_key';
let openaiSleutelCache = null;   // { w, tot }; alleen in het geheugen
async function openaiSleutel() {
  if (process.env.OPENAI_TOETS_SLEUTEL && !SERVER_ECHT) return process.env.OPENAI_TOETS_SLEUTEL;   // alleen de toets (nep-API op 127.0.0.1)
  if (openaiSleutelCache && Date.now() < openaiSleutelCache.tot) return openaiSleutelCache.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + OPENAI_SLEUTEL_NAAM + "'", { ua: 'socev-openai-hulp/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  openaiSleutelCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return openaiSleutelCache.w;
}
// Exacte waarden van de pod-geheimen in de omgeving (plus de OpenAI-sleutel zelf als hij in het geheugen staat): een tekst die er één bevat
// gaat niet naar OpenAI, of wordt gemaskeerd (review wv2055 KAN 4). Alleen namen die naar een geheim klinken, waarden ≥ 16 tekens.
const OPENAI_GEHEIM_NAAM = /(SECRET|TOKEN|(^|_)KEY($|_)|API_KEY|PASSWORD|WACHTWOORD|SLEUTEL|SERVICE_ROLE|(^|_)PAT($|_)|COOKIE)/i;   // niet PATH
function openaiPodGeheimen() {
  const uit = [];
  for (const k of Object.keys(process.env)) if (OPENAI_GEHEIM_NAAM.test(k) && typeof process.env[k] === 'string' && process.env[k].length >= 16) uit.push(process.env[k]);
  if (openaiSleutelCache && openaiSleutelCache.w) uit.push(openaiSleutelCache.w);
  if (SECRET && SECRET.length >= 16) uit.push(SECRET);
  return uit;
}
let openaiPoortMod;
function openaiPoort(teksten) {
  if (openaiPoortMod === undefined) openaiPoortMod = require(path.join(__dirname, 'intake', 'patientpoort.js'));
  return openaiPoortMod.beoordeel({ teksten: teksten }, { eigen: openaiPoortMod.maakEigen(null, {}) });
}
const openaiHulp = (function () {
  const p = path.join(__dirname, 'openai-hulp.js');
  if (!fs.existsSync(p)) return null;
  try {
    fs.mkdirSync(OPENAI_DIR, { recursive: true, mode: 0o700 });
    return require(p).maak({ dir: OPENAI_DIR, sleutel: openaiSleutel, poort: openaiPoort, api: SERVER_ECHT ? null : process.env.OPENAI_TOETS_API,
      geheimen: openaiPodGeheimen,
      log: function (r) { schrijfLog(S.nu() + ' openai ' + r); }, fout: logError });
  } catch (e) { logError('openai-hulp', e); return null; }
})();
function openaiInfo() { if (!openaiHulp) return { aan: false, module: false }; try { return openaiHulp.health(); } catch (e) { return { fout: true }; } }
function openaiAppRegel() {
  if (!openaiHulp) return null;
  try { const s = openaiHulp.stand(); return { maand_usd: s.maand_usd, open_batch_usd: s.open_batch_usd, tegoed_usd: s.tegoed_usd, grens_usd: s.grens_usd, periode_start: s.periode_start, aan: s.aan,
    cyclus: s.cyclus, maand: s.maand }; }
  catch (e) { logError('openai-app', e); return null; }
}
function openaiVerbruik() {
  if (!openaiHulp || typeof openaiHulp.verbruik !== 'function') return null;
  try { return openaiHulp.verbruik(); } catch (e) { logError('openai-verbruik', e); return null; }
}
function openaiIsPad(req) { const p = reqPath(req); return p === '/openai/vraag' || p === '/openai/zoek' || p === '/openai/batch' || p === '/openai/batch/stand' || p === '/openai/boek'; }
function openaiRoute(req, res) {
  const p = reqPath(req);
  if (req.method !== 'POST') { req.resume(); return berichtStuur(res, 405, { ok: false, fout: 'alleen POST' }); }
  berichtBody(req, p === '/openai/batch' ? 16 * 1024 * 1024 : 4 * 1024 * 1024, function (fout, d) {   // 16 MB: de poort draait synchroon (± 156 ms/MB; review KAN 3)
    if (fout === 'afgebroken') return;
    if (fout === 'te-groot') return berichtStuur(res, 413, { ok: false, fout: 'verzoek te groot' });
    if (fout || !d) return berichtStuur(res, 400, { ok: false, fout: 'ongeldige json' });
    if (!berichtGeheimOk(d)) return berichtStuur(res, 401, { ok: false, fout: 'niet toegestaan' });
    if (!openaiHulp) return berichtStuur(res, 404, { ok: false, fout: 'openai-hulp zit niet in deze versie van de pod' });
    if (!rolPrimair()) return berichtStuur(res, 409, { ok: false, fout: 'passief' });
    delete d.secret;
    (async function () {
      if (p === '/openai/vraag') { const r = await openaiHulp.vraag(d); return berichtStuur(res, 200, r); }
      if (p === '/openai/zoek') { if (typeof openaiHulp.zoek !== 'function') return berichtStuur(res, 404, { ok: false, fout: 'zoeken zit niet in deze versie' }); const r = await openaiHulp.zoek(d); return berichtStuur(res, 200, r); }   // wv2266: web_search (NL)
      if (p === '/openai/batch') { const r = await openaiHulp.batchIndienen(d); return berichtStuur(res, 200, r); }
      if (p === '/openai/boek') return berichtStuur(res, 200, typeof openaiHulp.boek === 'function' ? openaiHulp.boek(d) : { ok: false, status: 'niet in deze versie' });   // wv5303
      const s = openaiHulp.batchStand(d.id);
      return berichtStuur(res, s ? 200 : 404, s ? Object.assign({ ok: true }, s) : { ok: false, fout: 'onbekende batch' });
    })().catch(function (e) { logError('openai-route', e); berichtStuur(res, 500, { ok: false, fout: 'fout op de pod' }); });
  });
}
let openaiBatchOp = 0;
async function openaiBatchTik() {
  if (!openaiHulp || !rolPrimair() || Date.now() - openaiBatchOp < 9 * 60000) return;
  openaiBatchOp = Date.now();
  try { await openaiHulp.batchTik(); } catch (e) { logError('openai-batch', e); }
}
if (openaiHulp && SERVER_ECHT) setInterval(function () { openaiBatchTik(); }, 10 * 60000).unref();
  return { openaiAppRegel, openaiHulp, openaiInfo, openaiIsPad, openaiPodGeheimen, openaiRoute, openaiVerbruik };
};
