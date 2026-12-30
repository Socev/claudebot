'use strict';
// server-delen/brain-entiteiten.js — uit server.js geknipt (regels 31047–31145 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_APPS_GEOPEND, APP_DATA, FACTUREN_DIR, HARVESTER_MODEL, INTAKE_DIR, VAULT, VV, appAgendaApi, appAppsTelling, appAppsVandaag, appLeesStreng, appProjecten, appSbRpc, appSchrijfJson, appSleutelMasker, appStaat, appStuur, appTeller, appVastModule, appVjPunten, appWeiger, appYmd, fs, harvesterClaude, intakeRouterStand, logError, path, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): secondbrain
// ── Brain › Entiteiten & Personen (wv1734, OVIS M5; ontwerplijnen § 7) ──
// GET /app/brain/entiteiten: lijst uit het OVIS-register (RPC ovis_register_lees) plus de privépersonen uit 20_Prive (wv1930);
// GET /app/brain/entiteiten/zoek/<woorden>: de stamboom op naam (wv1930); GET /app/brain/entiteit/<sleutel, 12 hex uit de lijst>: de hele
// pagina (zonder frontmatter, met het sleutelmasker), Wat OVIS weet (kenmerken, facturen, deadlines) en bij een persoon het Dossier. Alleen
// lezen. wv1930: geen afscherming naar David (bouwplan 29-10-2026; vaste-plektak weg in wv3446). Ontbreekt brain-entiteiten.js in de release (terugrol), dan 404 en toont de app
// "komt eraan".
const BRAIN_ENT_MOD = (function () { const p = path.join(__dirname, 'brain-entiteiten.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('brain-entiteiten', e); return null; } })();
let brainEnt = null;
const SB_MASKER = (function () { try { return require(path.join(__dirname, 'secondbrain.js')).masker; } catch (e) { return null; } })();
function brainEntMaak() {
  if (brainEnt || !BRAIN_ENT_MOD) return brainEnt;
  try {
    brainEnt = BRAIN_ENT_MOD.maak({ vault: process.env.APP_VAULT_DIR || VAULT, lees: function (p) { return VV().lees(p, 'utf8'); },
      facturenPad: path.join(FACTUREN_DIR, 'facturen.sqlite'), deadlines: function () { return appProjecten().deadlines; },
      bankPad: path.join(process.env.BANK_DIR || '/opt/data/bank', 'transacties.sqlite'),   // wv3298: blok Bank (alleen lezen)
      entNu: function (code) { const m = entiteitNuMaak(); return m ? m.vanCode(code) : null; },   // wv3715: "Nu" van vannacht bij een eigen entiteit
      masker: function (t) { return appSleutelMasker(SB_MASKER ? SB_MASKER(t, false) : t); },   // wv1930: het sleutelmasker blijft op alle tekst (ook de naamregels van Second Brain; review ZOU 2)
      kaart: function () { const k = S.secondbrain && S.secondbrain.vers(false); return k && Array.isArray(k.bestanden) ? k.bestanden : null; },   // wv1930: privépersonen en Dossier
      intakePad: path.join(INTAKE_DIR, 'intake.sqlite'),   // wv3938 (3C22): nieuwste stukken per partij (alleen lezen)
      bekeken: appEntBekekenLees,   // wv3938 (3C45): laatst geopende partijen
      luik: function (body) { return appAgendaApi(Object.assign({ voorrang: true }, body), { timeoutMs: 14000 }); },   // wv4009 (3C196): mail per partij na de jongste mailkaart (alleen mail_zoeken)
      eigenAdressen: function () { const j = intakeRouterStand(); return j && Array.isArray(j.eigen_adressen) ? j.eigen_adressen : []; },   // wv4009: Davids adressen tellen nooit als partij
      tijdlijn: (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE) ? function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }); } : null,   // wv4236 (L52): Loopt nu — afspraken uit OVIS Calendar
      voorJou: function () { return appVjPunten(); },   // wv4236 (L52): open kaarten met herkomst.knoop/entiteit (zelfde cache als Voor jou)
      rpc: (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE) ? appSbRpc : null });
  } catch (e) { logError('brain-entiteiten', e); }
  return brainEnt;
}
// wv3715 (3C165): "Nu" per eigen entiteit (entiteit-nu.js); nachtketenstap 'entiteit-nu', staat in scripts-staat/entiteit-nu, pagina
// 10_Zakelijk/<map>/Nu - <CODE>.md. Ontbreekt de module (terugrol), dan geen stap (al_gedaan) en geen blok/tegels.
const ENTITEIT_NU_DIR = serverPad('entiteit-nu', process.env.ENTITEIT_NU_DIR, '/opt/data/scripts-staat/entiteit-nu', serverProefDeel('entiteit-nu'));
let entiteitNu = null;
function entiteitNuMaak() {
  if (entiteitNu) return entiteitNu;
  const p = path.join(__dirname, 'entiteit-nu.js');
  if (!fs.existsSync(p)) return null;
  try {
    const v = process.env.APP_VAULT_DIR || VAULT;
    entiteitNu = require(p).maak({ vault: v, lees: function (x) { return VV().lees(x, 'utf8'); }, projecten: appProjecten, claude: harvesterClaude,
      modelNaam: HARVESTER_MODEL, staatMap: ENTITEIT_NU_DIR, vandaag: function () { return appYmd(Date.now()); },
      schrijfVault: function (rel, t) { if (!/^10_Zakelijk\/[A-Za-z_-]+\/Nu - [A-Z]{2,6}\.md$/.test(rel)) throw new Error('pad buiten Nu'); VV().schrijf(path.join(v, rel), t); },
      fout: logError });
  } catch (e) { logError('entiteit-nu', e); entiteitNu = null; }
  return entiteitNu;
}
// wv5402 (Broedstoof idee 57): besluitenlijst per overleg (besluitenlijst.js); nachtketenstap 'besluitenlijst' vult aan, Zoek snel zoekt erin.
// Staat (welk verslag is gedaan) in scripts-staat/besluitenlijst. Ontbreekt de module (terugrol): geen stap, en de bron staat op "uit".
const BESLUITENLIJST_DIR = serverPad('besluitenlijst', process.env.BESLUITENLIJST_DIR, '/opt/data/scripts-staat/besluitenlijst', serverProefDeel('besluitenlijst'));
let besluitenlijst = null;
function besluitenlijstMaak() {
  if (besluitenlijst) return besluitenlijst;
  const p = path.join(__dirname, 'besluitenlijst.js');
  if (!fs.existsSync(p)) return null;
  try {
    const v = process.env.APP_VAULT_DIR || VAULT;
    besluitenlijst = require(p).maak({ vault: v, lees: function (x) { return VV().lees(x, 'utf8'); }, claude: harvesterClaude, staatMap: BESLUITENLIJST_DIR,
      vandaag: function () { return appYmd(Date.now()); },
      schrijfVault: function (rel, t) { if (!/^10_Zakelijk\/[A-Za-z_-]+\/Notulen\/Besluitenlijst [A-Za-z0-9 -]+\.md$/.test(rel)) throw new Error('pad buiten de besluitenlijsten'); VV().schrijf(path.join(v, rel), t); },
      fout: logError });
  } catch (e) { logError('besluitenlijst', e); besluitenlijst = null; }
  return besluitenlijst;
}
// wv3938 (3C45): laatst geopende partijen (alleen sleutels en tijd, hooguit 20) en de opening in de teller van het app-gebruik
// (apps-geopend.json, id entiteit-kaart; dezelfde partij binnen een minuut telt één keer).
const APP_ENT_BEKEKEN = path.join(APP_DATA, 'entiteiten-bekeken.json');
var appEntBekekenLaatst = null;   // sleutel → ms; var: zie server-js-tdz
function appEntBekekenLees() {
  try { const j = appLeesStreng(APP_ENT_BEKEKEN, null); return j && Array.isArray(j.laatst) ? j.laatst : []; } catch (e) { return []; }
}
function appEntBekeken(sleutel) {
  if (!BRAIN_ENT_MOD || typeof BRAIN_ENT_MOD.bekekenBij !== 'function') return;
  if (!appEntBekekenLaatst) appEntBekekenLaatst = new Map();
  const nuMs = Date.now(), v = appEntBekekenLaatst.get(sleutel);
  try { appSchrijfJson(APP_ENT_BEKEKEN, { versie: 1, laatst: BRAIN_ENT_MOD.bekekenBij(appEntBekekenLees(), sleutel, new Date(nuMs).toISOString()) }); }   // altijd (review ZOU 1: A → B → A)
  catch (e) { logError('entiteiten-bekeken.json', e); }
  if (typeof v === 'number' && nuMs - v >= 0 && nuMs - v < 60000) return;   // alleen de teller ontdubbelt binnen een minuut
  appEntBekekenLaatst.set(sleutel, nuMs);
  try {
    const L = appVastModule();
    if (L && typeof L.telOpen === 'function') {
      const u = L.telOpen(appAppsTelling(L), 'entiteit-kaart', appAppsVandaag(), nuMs, new Map());
      if (u.ok && u.geteld) appSchrijfJson(APP_APPS_GEOPEND, u.t);
    }
  } catch (e) { logError('apps-geopend entiteit-kaart', e); }
}
async function appBrainEntiteiten(req, res, a, route) {
  const B = brainEntMaak();
  if (!B) return appWeiger(res, 404, 'Entiteiten & Personen zit niet in deze versie van de pod', 'brain-entiteiten ontbreekt');
  appStaat.tellers['brain-entiteiten'] = appStaat.tellers['brain-entiteiten'] || [];
  if (!appTeller('brain-entiteiten', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens brain-entiteiten');
  try {
    if (route === 'GET /app/brain/entiteiten') { const uit = await B.lijst(); res._app.stil = true; return appStuur(res, 200, uit); }
    if (route === 'GET /app/brain/entiteiten/nu') {   // wv3715: tegels op het Overzicht (per eigen entiteit de eerste regel "Nu")
      if (typeof B.nuTegels !== 'function') return appWeiger(res, 404, 'Nu zit niet in deze versie van de pod', 'entiteit-nu ontbreekt');
      const uit = await B.nuTegels(); res._app.stil = true; return appStuur(res, 200, uit);
    }
    if (route.indexOf('GET /app/brain/entiteiten/zoek/') === 0) {   // wv1930: stamboom alleen via zoeken
      const q = route.slice('GET /app/brain/entiteiten/zoek/'.length);
      if (!/^[a-z0-9-]{2,40}$/.test(q) || typeof B.zoek !== 'function') return appWeiger(res, 400, 'geen geldige zoekterm', 'brain-entiteiten zoek');
      const uit = await B.zoek(q); res._app.stil = true; return appStuur(res, 200, uit);
    }
    const id = route.slice('GET /app/brain/entiteit/'.length);   // sleutel uit de lijst (12 hex; APP_ROUTE_RE laat geen knoop-id door)
    const mm = /^([0-9a-f]{12})\/mail$/.exec(id);   // wv4009 (3C196): mail per partij — apart, want het lees-luik kan seconden duren
    if (mm) {
      if (typeof B.mail !== 'function') return appWeiger(res, 404, 'Mail per partij zit niet in deze versie van de pod', 'brain-entiteit mail ontbreekt');
      const r = await B.mail(mm[1]);
      if (r.status === 200) res._app.stil = true; else res._app.reden = 'brain-entiteit mail ' + r.status;
      return appStuur(res, r.status, r.j);
    }
    if (!/^[0-9a-f]{12}$/.test(id)) return appWeiger(res, 400, 'geen geldige sleutel', 'brain-entiteit sleutel');
    const r = await B.detail(id);
    if (r.status === 200) { res._app.stil = true; appEntBekeken(id); } else res._app.reden = 'brain-entiteit ' + r.status;
    return appStuur(res, r.status, r.j);
  } catch (e) { logError('app-brain-entiteiten', e); return appWeiger(res, 503, 'het register is nu niet te lezen', 'brain-entiteiten fout'); }
}
// ── einde Brain › Entiteiten & Personen ──
  return { appBrainEntiteiten, besluitenlijstMaak, brainEntMaak, entiteitNuMaak };
};
