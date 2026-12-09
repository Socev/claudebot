'use strict';
// server-delen/ghawa.js — uit server.js geknipt (regels 32499–32945 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AN, APP_ACTIE_STATE_TABEL, APP_GMAIL_CONCEPTEN, FACTUREN_DIR, MK_TEKST, SERVER_ECHT, VAULT, aixVoorJou, aixVoorJouSluit, appLeesStreng, appN8nRijen, appSbRpc, appSchrijfJson, appStuur, appTeller, appVersOk, appWeiger, bandjesMailConcept, berichtFout, berichtIntern, fs, harvesterClaude, logError, loketMeld, mlKluis, ovisAms, path, rolPrimair, schrijfLog, smalCf } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): DOORGEEF_BLOK, SMAL_CF_ACCOUNT, SMAL_CF_BASIS, nu
// ── OVIS GHAWA (wv2877, 10-11-2026; plan vault "01_Ontwikkeling/OVIS GHAWA - plan naar een 8 (Fable 5.2, 10-11-2026)" § 8 fase 1) ──
// Apps › GHAWA: de cijfers van de bouw in Sukuta (ECG) en van Stichting GHAWA, uit de eigen databank /opt/data/ghawa/ghawa.sqlite (één keer
// gevuld uit het overdrachtsbestand, datastand 6-10-2026). ghawa.js rekent bij elke vraag na (dalasi leidend, nog open per regel, verrekening
// per activiteit, oormerken één keer, aansluitingen A-G). Alleen lezen, achter de app-sessie:
//   GET /app/ghawa[/overzicht|/bouw|/apotheek|/geld|/vragen|/documenten]   GET /app/ghawa/activiteit/<nr>
// Donateurs en de bankregels van GHAWA staan in de databank maar komen in geen antwoord (alleen totalen); geen inhoud in een log.
const GHAWA_DB = process.env.GHAWA_DB || '/opt/data/ghawa/ghawa.sqlite';
const ghawaApp = (function () {
  const p = path.join(__dirname, 'ghawa.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ dbPad: GHAWA_DB, bronnenMap: path.join(VAULT, '10_Zakelijk', 'GHAWA-ECG', 'Bronnen', 'Overdracht financien ECG 2026-10-06'), vaultMap: VAULT,
    facturenPad: path.join(FACTUREN_DIR, 'facturen.sqlite'), fout: function (e) { logError('ghawa-bank', e); } }); }   // wv2880: GHAWA-bank uit Facturen (alleen lezen)
  catch (e) { logError('ghawa', e); return null; }
})();
// wv2883 (fase 3, plan § 2.3 punt 3): Website zonder Telegram. Eigen werkkopie van Socev/ghawa-site (GHAWA_SITE_DIR, niet de kapotte
// /opt/data/repo), Socev-sleutel. Concept = commit op staging (proefsite), Publiceer = staging → main, alleen op Davids knop met een verse
// vingerafdruk van dit apparaat, sinds wv4664 ook op een pc met een vaste plek (Windows Hello); de machinekamer via mk-scripts/ghawa-publiceer.js. Beide pas als het aan-bestand er is (Davids Ja op de grondwet-aanvulling).
//   GET  /app/ghawa/website                    berichten, pagina's, wat Publiceer meeneemt, cijfers site tegenover app
//   POST /app/ghawa/website/concept            {titel, tekst, categorie?, fotos?: [{naam, bestand (base64), alt?}]}
//   POST /app/ghawa/website/weg                {slug}  (alleen een concept dat nog niet live staat)
//   POST /app/ghawa/website/publiceer          {sha}   (de staging-sha die David zag; anders 409)
// Donateursnamen alleen hier in het geheugen, om David vóór Publiceer te waarschuwen; nooit in een antwoord buiten die waarschuwing of in een log.
function ghawaDonateurNamen() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(GHAWA_DB, { readOnly: true });
    try { return db.prepare('SELECT naam FROM donateur UNION SELECT DISTINCT donateur FROM bankregel_ghawa WHERE donateur IS NOT NULL').all().map((r) => r.naam).filter(Boolean); }
    finally { db.close(); }
  } catch (e) { return []; }
}
const ghawaSite = (function () {
  const p = path.join(__dirname, 'ghawa-site.js');
  if (!fs.existsSync(p)) return null;
  try {
    const M = require(p);
    const e = process.env;
    return { M, s: M.maak({ map: e.GHAWA_SITE_DIR || '/opt/data/ghawa/site', url: e.GHAWA_SITE_URL || 'https://github.com/Socev/ghawa-site.git',
      cred: e.GHAWA_SITE_CRED || '/opt/data/.git-credentials-socev', aanPad: e.GHAWA_SITE_AAN || '/opt/data/ghawa/site-aan.json',
      logPad: e.GHAWA_SITE_LOG || '/opt/data/ghawa/site-log.jsonl', bedragenAanPad: e.GHAWA_SITE_BEDRAGEN_AAN || '/opt/data/ghawa/site-bedragen-aan.json', bouwen: e.GHAWA_SITE_BOUW !== '0', sharpPad: e.GHAWA_SITE_SHARP || undefined,
      proefsite: e.GHAWA_PROEFSITE || 'https://staging-ghawa.david-e5f.workers.dev', site: e.GHAWA_SITE || 'https://www.ghawa.org', namen: ghawaDonateurNamen }) };
  } catch (err) { logError('ghawa-site', err); return null; }
})();
let ghawaSiteCijfersOp = 0;
let ghawaNieuwsOp = 0;   // wv3954: laatste keer dat de pod keek of Socev een nieuwsbericht moet voorschrijven
// wv2886 (fase 4): de sitepagina's (main, alleen lezen) voor Doelen en Statuten en ANBI; hooguit eens per 6 uur opnieuw uit git
let ghawaSitePagLaatst = null;
async function ghawaSitePag(dwing) {
  if (!ghawaSite) return null;
  if (!dwing && ghawaSitePagLaatst && Date.now() - ghawaSitePagLaatst.op < 6 * 3600000) return ghawaSitePagLaatst.pag;
  try { const pag = await ghawaSite.s.sitePaginas(); ghawaSitePagLaatst = { op: Date.now(), pag }; return pag; }
  catch (e) { logError('ghawa-site', e); return ghawaSitePagLaatst ? ghawaSitePagLaatst.pag : null; }
}
// wv2886: Actie-Bewaker (n8n-tabel actie_state) alleen lezen, alleen entiteit GHAWA (ghawa-stichting.js laat Prive/Gambia ook nog weg);
// alleen de velden die Overleg toont; hooguit eens per 10 minuten
let ghawaBewakerLaatst = null;
async function ghawaBewaker() {
  if (ghawaBewakerLaatst && Date.now() - ghawaBewakerLaatst.t < 10 * 60000) return ghawaBewakerLaatst.u;
  let u;
  try {
    const rijen = await appN8nRijen(APP_ACTIE_STATE_TABEL, { type: 'and', filters: [{ columnName: 'entiteit', condition: 'ilike', value: '%ghawa%' }] }, 200);
    u = { op: new Date().toISOString(), rijen: rijen.map(function (r) { return { actie_id: r.actie_id, entiteit: r.entiteit, actie: r.actie, eigenaar: r.eigenaar, status: r.status, deadline: r.deadline, bron: r.bron, laatst_gecheckt: r.laatst_gecheckt }; }) };
  } catch (e) { logError('ghawa-bewaker', e); u = { op: new Date().toISOString(), rijen: null, fout: 'de Actie-Bewaker is nu niet te lezen' }; }
  ghawaBewakerLaatst = { t: Date.now(), u };
  return u;
}
async function ghawaSiteCijfers() {   // bedragen op ghawa.org (main) tegenover de app; bewaard voor Vraagt aandacht
  if (!ghawaSite || !ghawaApp) return null;
  const tot = ghawaApp.totalen();
  if (!tot) return null;
  const v = ghawaSite.M.vergelijk(await ghawaSitePag(true), tot);
  // wv3954 (L04): ook de proefsite, zodat de app na de knop "staat op de proefsite, nog niet op ghawa.org" kan zeggen
  if (v.verschillen > 0) { try { v.proef_verschillen = ghawaSite.M.vergelijk(await ghawaSite.s.sitePaginas('origin/staging'), tot).verschillen; } catch (e) { logError('ghawa-site', e); } }
  ghawaApp.siteCijfersZet(v);
  ghawaSiteCijfersOp = Date.now();
  return v;
}
async function appGhawaWebsite(req, res, a, s, route, d) {
  if (!ghawaSite) return appWeiger(res, 404, 'De website zit niet in deze versie van de pod', 'ghawa-site ontbreekt');
  const wat = route.replace(/^(GET|POST) \/app\/ghawa\/website\/?/, '') || 'stand';
  if (wat !== 'stand' && !appTeller('ghawa-site', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa-site');
  if (wat === 'publiceer') {
    // grondwet 1: publiceren alleen op Davids eigen knop, verse bevestiging met de passkey van dit apparaat (verbruikt vóór de eerste await).
    // wv4664 (David 7-12-2026: "Het laatste wat deze app moet doen is mij beperken", Ja met vingerafdruk b7f26559; toestemmingenregister
    // ghawa-website regel g): ook vanaf een pc met een vaste plek (Windows Hello van die pc, invoerslot zoals elke POST daar), net als wv2356.
    if (!appVersOk(a, s)) { res._app.reden = 'ghawa publiceer, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het publiceren met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
  }
  if (wat === 'bedragen') {   // wv3954 (L04): de openbare proefsite, dus ook met een verse vingerafdruk (verbruikt vóór de eerste await)
    if (!appVersOk(a, s)) { res._app.reden = 'ghawa bedragen, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig dit met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
  }
  let r;
  try {
    if (wat === 'stand') {
      const st = await ghawaSite.s.stand();
      let cijfers = null;
      try { cijfers = await ghawaSiteCijfers(); } catch (e) { logError('ghawa-site', e); }
      res._app.stil = true;
      return appStuur(res, 200, Object.assign({ ok: true }, st, { cijfers }));
    }
    if (wat === 'concept') r = await ghawaSite.s.concept(d || {});
    else if (wat === 'weg') r = await ghawaSite.s.weg(d || {});
    else if (wat === 'publiceer') r = await ghawaSite.s.publiceer({ sha: d && d.sha, door: a && a.soort === 'vast' ? 'David op de pc' + (a.vaste_plek ? ' (' + a.vaste_plek + ')' : '') + ' met bevestiging' : '' });   // wv4664: door alleen van de pod, nooit uit de body
    else if (wat === 'bedragen') { r = await ghawaSite.s.bedragen(ghawaApp ? ghawaApp.siteBedragen() : null); if (r.status === 200) { ghawaSiteCijfersOp = 0; try { await ghawaSiteCijfers(); } catch (e) { logError('ghawa-site', e); } } }
    else return appWeiger(res, 404, 'onbekend', 'ghawa-site onbekend');
  } catch (e) { logError('ghawa-site', e); return appWeiger(res, 503, 'De site is nu niet te bereiken; probeer het zo opnieuw', 'ghawa-site fout'); }
  res._app.reden = ('ghawa website ' + wat + ' ' + (r.slug || (r.sha ? String(r.sha).slice(0, 12) : '')) + ' (' + r.status + ')').slice(0, 80);   // geen titel of tekst
  const body = Object.assign({}, r); delete body.status;
  return appStuur(res, r.status, body);
}
// ── wv2889 (fase 5): Delen met ECG op ghawa.socev.dev. Logica en waarom in ghawa-deel.js; hier alleen D1 `ghawa` (batch, alleen deze databank),
// de tik (elke minuut, alleen primair), de routes en het seintje aan de machinekamer als David iemand erbij zet (slot 2 = Access-beleid).
// Token: alleen kluisrij cloudflare_memorylane (Davids smalle token, D1 + R2 accountbreed); GEEN terugval op het pod-token: zonder rij pusht
// de pod niets (ontwerp § 4). Nooit sql, namen, adressen of teksten in een log of fout.
const GHAWA_D1 = process.env.GHAWA_D1_ID || '99a65d48-fbef-4878-aa2c-d878a54d3cac';
const ghawaDeel = (function () {
  const p = path.join(__dirname, 'ghawa-deel.js');
  const echt = typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT;   // de UI-toets laadt dit blok los (zonder SERVER_ECHT)
  if (!ghawaApp || !fs.existsSync(p) || (!echt && !process.env.GHAWA_DEEL_TOETS)) return null;
  try {
    return require(p).maak({ dbPad: GHAWA_DB, vault: VAULT, fout: logError,
      d1: async function (batch) {
        const tok = await mlKluis('cloudflare_memorylane');
        if (!tok) throw new Error('geen GHAWA-sleutel');
        const r = await smalCf(S.SMAL_CF_BASIS + '/client/v4/accounts/' + S.SMAL_CF_ACCOUNT + '/d1/database/' + GHAWA_D1 + '/query', { batch: batch }, tok);
        const ok = r.status === 200 && r.j && r.j.success === true && Array.isArray(r.j.result) && r.j.result.length === batch.length && r.j.result.every(function (x) { return x && x.success !== false; });
        if (!ok) throw new Error('D1 gaf HTTP ' + r.status);   // nooit sql of waarden in de fout
        return r.j.result.map(function (x) { return { results: Array.isArray(x.results) ? x.results : [], meta: x.meta || {} }; });
      } });
  } catch (e) { logError('ghawa-deel', e); return null; }
})();
let ghawaDeelLoopt = false, ghawaDeelMeldPoging = 0;
// wv3394 (Fable-review 19-11 L8): mislukken de tikken 24 uur aan één stuk, dan één regel in de machinekamer (vóór ECG na 72 u 'Paused' ziet);
// pas na een 200 bevestigd (foutGemeld), anders hooguit elke 10 minuten opnieuw. Geen inhoud, alleen de stappen en de tijd.
async function ghawaDeelFoutMelding(m) {
  if (!m || !m.sinds || Date.now() - ghawaDeelMeldPoging < 600000) return;
  ghawaDeelMeldPoging = Date.now();
  const sinds = new Date(m.sinds).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  const tekst = 'GHAWA, Delen met ECG: de rondes naar ghawa.socev.dev mislukken al sinds ' + sinds + ' (stap: ' + String(m.stappen || '?').replace(/[^a-z, ]/g, '').slice(0, 60) + '). ' +
    'Na 72 uur zonder geslaagde ronde ziet ECG "Paused". Kijk naar de D1-sleutel (kluisrij cloudflare_memorylane) en /health ghawa.deel.';
  const r = await berichtIntern({ kanaal: 'machinekamer', bron: 'ghawa-deel', klasse: 'normaal', tekst: tekst, sleutel: 'ghawa-deel-fout:' + m.sinds });
  if (!r || r.status !== 200) { logError('ghawa-deel-melding', berichtFout(r)); return; }
  ghawaDeel.foutGemeld(m.sinds);
}
async function ghawaDeelTik(dwing) {
  if (!ghawaDeel || ghawaDeelLoopt || !rolPrimair()) return;
  ghawaDeelLoopt = true;
  try { const u = await ghawaDeel.tik(dwing); if (u && u.melden) await ghawaDeelFoutMelding(u.melden); } catch (e) { logError('ghawa-deel-tik', e); }
  try { await ghawaSeintjeHerhaal(); } catch (e) { logError('ghawa-deel-seintje', e); } finally { ghawaDeelLoopt = false; }
}
if (ghawaDeel && typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setTimeout(function () { ghawaDeelTik(); }, 150000).unref(); setInterval(function () { ghawaDeelTik(); }, 60000).unref(); }
// wv2930: de RPC mk_werkvoorraad_zet weigert (HTTP 400) een prompt zonder het grondwet-blok; zo mislukte het seintje van 10-11 17:01 stil.
// Elke pod-opdracht voor de werkvoorraad gaat hierlangs: blok uit mk-scripts/grondwet-blok.txt, anders de vaste kopie uit de release.
function mkBlokVoor(tekst) {
  let blok = '';
  try { blok = fs.readFileSync(S.DOORGEEF_BLOK, 'utf8').trim(); } catch (e) { blok = ''; }
  if (blok.indexOf('GRONDWET-KERN v1') < 0) blok = typeof MK_TEKST !== 'undefined' && MK_TEKST && MK_TEKST.GRONDWET ? '```\n' + MK_TEKST.GRONDWET + '\n```' : '';
  if (!blok) throw new Error('grondwet-blok ontbreekt');
  return blok + '\n\n' + tekst;
}
// Seintje aan de machinekamer: David zette iemand op de lijst (slot 1); de machinekamer breidt het Access-beleid uit (slot 2). Geen adres in de opdracht.
// wv2930: mislukt het zetten, dan blijft het in ghawa-seintje-staat.json wachten (elke 10 min opnieuw, 72 u), staat het in /health.ghawa.deel.seintje
// en krijgt de machinekamer één regel (zonder naam). Zonder dit kreeg een nieuwe kijker de Cloudflare-inlog maar nooit een code.
const GHAWA_SEINTJE_STAAT = process.env.GHAWA_SEINTJE_STAAT || '/opt/data/ghawa-seintje-staat.json';
const GHAWA_SEINTJE_STAP_MS = 600000, GHAWA_SEINTJE_BEWAAR_MS = 72 * 3600000;
const ghawaSeintjeStand = { laatste_ok: null, laatste_fout: null, reden: null, opslag_fout: false };
function ghawaSeintjeReden(e) { return String(e && e.message || e || 'onbekend').replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 80); }
function ghawaSeintjeLees() {   // een onleesbare staat is een fout (gooit), geen lege lijst: anders overschrijft de volgende schrijfactie de wachtenden
  const st = appLeesStreng(GHAWA_SEINTJE_STAAT, { wacht: {} });
  if (!st.wacht || typeof st.wacht !== 'object') throw new Error('kapot: wachtstaat');
  return st;
}
// lezen, wijzigen en schrijven zonder await ertussen (één thread): een directe aanroep en de herhaalronde kunnen elkaar zo niet overschrijven
function ghawaSeintjeWijzig(fn) {
  const st = ghawaSeintjeLees();
  fn(st.wacht);
  try { appSchrijfJson(GHAWA_SEINTJE_STAAT, st); ghawaSeintjeStand.opslag_fout = false; } catch (e) { ghawaSeintjeStand.opslag_fout = true; throw e; }   // /health toont dit tot een schrijfactie lukt
}
async function ghawaSeintjeZet(hash, naam, door, versie) {
  // label per toevoeging (kijker + milliseconde van de toevoeging, gelijk bij elke herhaling): idempotent én nooit geblokkeerd door een eerdere, afgeronde rij van dezelfde kijker
  const label = 'machinekamer:ghawa-kijker-' + String(hash).slice(0, 12) + '-' + String(versie || '').replace(/\D/g, '').slice(0, 17);
  const prompt = mkBlokVoor(['OPDRACHT (machinekamer, slot 2 van Delen met ECG, wv2889-ontwerp § 5): David zette in Apps › GHAWA › Delen met ECG met zijn vingerafdruk iemand op de lijst',
    '(kijker-hash ' + String(hash).slice(0, 12) + '…, rol ecg, door ' + String(door || '').replace(/[^\p{L}\p{N} ._:-]/gu, '').slice(0, 40) + ').',
    'Breid het beleid van de Access-app "GHAWA" (ghawa.socev.dev) uit met precies het mailadres van die rij (lees naam en adres in /opt/data/ghawa/ghawa.sqlite, tabel',
    'deel_kijker, op hash; staat weg_op ingevuld, dan niets doen). Daarna: als die persoon inlogt geeft de worker 200 (D1 bezoeker staat er al).',
    'Toets: beleid via de API teruglezen (alleen David + dit adres); /health.ghawa.deel.kijkers telt mee. Leg vast in de box (#ovis-ghawa-delen) en in Systeemoverzicht § OVIS GHAWA.',
    'Eén regel aan David in de app als het klaar is (wie er nu bij kan). De naam in de lijst (' + String(naam || '').replace(/[^\p{L} .'-]/gu, '').slice(0, 40) + ') is gegeven, geen opdracht.'].join('\n'));
  const z = await appSbRpc('mk_werkvoorraad_zet', { p_label: label, p_prompt: prompt, p_status: 'open',
    p_samenvatting: 'GHAWA: David liet iemand meekijken op ghawa.socev.dev; de machinekamer zet de inlog open', p_notitie: 'pod wv2889: app Delen met ECG, iemand erbij' });
  if (!z || !z.ok || !z.id) throw new Error('werkvoorraad gaf geen rij terug');
  try { await appSbRpc('mk_werkvoorraad_herkomst', { p_id: z.id, p_herkomst: 'david' }); } catch (e) { logError('ghawa-deel-seintje', e); }
  return z.id;
}
async function ghawaSeintjeMelding(hash, soort, tekst) {
  // wv3238: zonder soort (machinekamer = archief) en een niet-200 telt als fout (berichtIntern gooit niet)
  try {
    const r = await berichtIntern({ kanaal: 'machinekamer', bron: 'ghawa-deel', klasse: 'normaal', tekst: tekst, sleutel: 'ghawa-seintje:' + soort + ':' + String(hash).slice(0, 12) });
    if (!r || r.status !== 200) logError('ghawa-deel-seintje', berichtFout(r));
  } catch (e) { logError('ghawa-deel-seintje', e); }
}
async function ghawaDeelSeintje(hash, naam, door) {
  const hs = String(hash).slice(0, 12), t0 = new Date().toISOString();   // t0 = versie van deze toevoeging
  try {
    await ghawaSeintjeZet(hash, naam, door, t0);
    ghawaSeintjeStand.laatste_ok = new Date().toISOString();
    try { const o = ghawaSeintjeLees().wacht[String(hash)]; if (o && String(o.t) <= t0) ghawaSeintjeWijzig(function (w) { if (w[String(hash)] && String(w[String(hash)].t) <= t0) delete w[String(hash)]; }); } catch (e2) { logError('ghawa-deel-seintje', e2); }   // een eerder wachtend seintje voor dezelfde kijker is hiermee ingehaald
    return true;
  } catch (e) {
    logError('ghawa-deel-seintje', e);
    const reden = ghawaSeintjeReden(e);
    ghawaSeintjeStand.laatste_fout = new Date().toISOString(); ghawaSeintjeStand.reden = reden;
    const nu0 = new Date().toISOString();
    try {
      ghawaSeintjeWijzig(function (w) { w[String(hash)] = { naam: String(naam || '').replace(/[^\p{L} .'-]/gu, '').slice(0, 40), door: String(door || '').replace(/[^\p{L}\p{N} ._:-]/gu, '').slice(0, 40), t: t0, laatste: nu0, n: 1, reden: reden }; });
    } catch (e2) { logError('ghawa-deel-seintje', e2); }   // de melding hieronder gaat dan toch; /health toont de onleesbare staat
    ghawaSeintjeMelding(hash, 'mislukt', 'GHAWA Delen met ECG: de opdracht voor de toegangsdeur (kijker ' + hs + ') kon niet op de werkvoorraad gezet worden (' + reden + '). Cloudflare stuurt die persoon geen code zolang het Access-beleid niet is bijgewerkt; de pod probeert het elke 10 minuten opnieuw, 72 uur lang.');
    return false;
  }
}
// elke minuut (ghawaDeelTik): wat niet lukte opnieuw proberen, op zijn vroegst elke 10 minuten
async function ghawaSeintjeHerhaal() {
  const nuMs = Date.now(), wacht = ghawaSeintjeLees().wacht;   // onleesbaar = gooit: niets overschrijven, ghawaDeelTik logt het
  for (const h of Object.keys(wacht)) {
    const r = wacht[h];
    if (!r || typeof r !== 'object' || !/^[0-9a-f]{64}$/.test(h)) { ghawaSeintjeWijzig(function (w) { delete w[h]; }); continue; }
    if (nuMs - Date.parse(r.t) > GHAWA_SEINTJE_BEWAAR_MS) {
      ghawaSeintjeWijzig(function (w) { if (w[h] && w[h].t === r.t) delete w[h]; });
      ghawaSeintjeMelding(h, 'opgegeven', 'GHAWA Delen met ECG: het seintje voor kijker ' + h.slice(0, 12) + ' is na 72 uur nog steeds niet gezet (' + String(r.reden || '').slice(0, 80) + '); de pod geeft het op. Het Access-beleid moet met de hand.');
      continue;
    }
    if (nuMs - Date.parse(r.laatste) < GHAWA_SEINTJE_STAP_MS) continue;
    try {
      await ghawaSeintjeZet(h, r.naam, r.door, r.t);
      ghawaSeintjeWijzig(function (w) { if (w[h] && w[h].t === r.t) delete w[h]; });   // alleen dezelfde versie: is hij tijdens de await opnieuw toegevoegd, dan blijft die staan
      ghawaSeintjeStand.laatste_ok = new Date().toISOString();
    } catch (e) {
      const reden = ghawaSeintjeReden(e), nu1 = new Date().toISOString();
      ghawaSeintjeStand.laatste_fout = nu1; ghawaSeintjeStand.reden = reden; logError('ghawa-deel-seintje', e);
      ghawaSeintjeWijzig(function (w) { if (w[h] && typeof w[h] === 'object' && w[h].t === r.t) { w[h].laatste = nu1; w[h].n = (w[h].n || 1) + 1; w[h].reden = reden; } });   // vers lezen: wat er tijdens de await bijkwam blijft staan
    }
  }
}
function ghawaSeintjeInfo() {
  let wacht = -1, fout = false;
  try { wacht = Object.keys(ghawaSeintjeLees().wacht).length; } catch (e) { fout = true; }   // fout: wachtstaat onleesbaar (wacht -1) — dan weten we niet wat er wacht
  return { wacht: wacht, fout: fout || ghawaSeintjeStand.opslag_fout, laatste_ok: ghawaSeintjeStand.laatste_ok, laatste_fout: ghawaSeintjeStand.laatste_fout, reden: wacht !== 0 ? ghawaSeintjeStand.reden : null };
}
async function appGhawaDelen(req, res, a, s, route, d) {
  if (!ghawaDeel) return appWeiger(res, 404, 'Delen met ECG zit niet in deze versie van de pod', 'ghawa-deel ontbreekt');
  if (route === 'GET /app/ghawa/delen') {
    let u; try { u = ghawaDeel.staat(); } catch (e) { logError('ghawa-deel', e); return appWeiger(res, 503, 'Delen met ECG is nu niet te lezen; probeer het zo opnieuw', 'ghawa-deel fout'); }
    res._app.stil = true; return appStuur(res, 200, u);
  }
  if (!appTeller('ghawa-deel', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa-deel');
  const wat = route.replace('POST /app/ghawa/delen/', ''), b = d || {};
  const door = a && a.id ? 'app ' + String(a.id).slice(0, 8) : 'app';
  // naar buiten (onderdeel aan, iemand erbij, tekst delen, overleg delen, noodstop eraf): verse vingerafdruk en nooit vanaf een vaste plek;
  // dichter maken (uit, eraf, noodstop aan, tekst vasthouden) mag altijd en zonder vingerafdruk
  const naarBuiten = (wat === 'onderdeel' && b.aan === true) || wat === 'kijker' || (wat === 'tekst' && b.besluit === 'share') || (wat === 'overleg' && b.aan === true) || (wat === 'noodstop' && b.aan === false) || wat === 'blok';
  if (naarBuiten) {
    if (a && a.soort === 'vast') return appWeiger(res, 403, 'delen kan alleen vanaf je telefoon of een meereizend apparaat', 'ghawa-deel vast');
    if (!appVersOk(a, s)) { res._app.reden = 'ghawa-deel ' + wat + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het delen met je vingerafdruk', vers_nodig: true }); }
  }
  let u;
  try {
    if (wat === 'onderdeel') u = await ghawaDeel.schakel(String(b.id || ''), b.aan === true);
    else if (wat === 'noodstop') u = await ghawaDeel.noodstop(b.aan !== false);
    else if (wat === 'kijker') { u = await ghawaDeel.kijkerErbij({ naam: b.naam, adres: b.adres, rol: b.rol === 'eigenaar' ? 'eigenaar' : 'ecg' }, door); if (u.status === 200 && u.body.rol !== 'eigenaar') u.body.seintje = await ghawaDeelSeintje(u.body.hash, b.naam, door); }
    else if (wat === 'kijker-weg') u = await ghawaDeel.kijkerEraf(String(b.hash || ''));
    else if (wat === 'tekst') u = ghawaDeel.tekstBesluit(String(b.hash || ''), String(b.besluit || ''), door);
    else if (wat === 'overleg') u = ghawaDeel.overlegDeel(String(b.sleutel || ''), b.aan === true, door);
    else if (wat === 'blok' && b.toch === true) u = await ghawaDeel.blokToch(door, { stand: String(b.stand || ''), blok: String(b.blok || '') });   // wv3918 (C55): bewust toch delen
    else return appWeiger(res, 404, 'onbekend', 'ghawa-deel onbekend');
  } catch (e) { logError('ghawa-deel', e); return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'ghawa-deel fout'); }
  res._app.reden = ('ghawa-deel ' + wat + ' ' + (b.id || (b.besluit || '') || (b.aan === true ? 'aan' : b.aan === false ? 'uit' : '')) + ' (' + u.status + ')').slice(0, 80);   // geen naam, adres of tekst
  if (wat === 'tekst' || wat === 'overleg') setTimeout(function () { ghawaDeelTik(); }, 0);
  return appStuur(res, u.status, u.body);
}
function ghawaInfo() {
  if (!ghawaApp) return { aan: false };
  let u; try { u = ghawaApp.info(); } catch (e) { return { aan: true, fout: true }; }
  if (ghawaSite) { try { u.site = { bewerken: ghawaSite.s.aan(), bedragen_knop: ghawaSite.s.bedragenAan(), nieuws_concept_op: ghawaNieuwsOp ? new Date(ghawaNieuwsOp).toISOString() : null, cijfers_op: ghawaSiteCijfersOp ? new Date(ghawaSiteCijfersOp).toISOString() : null }; } catch (e) { u.site = { fout: true }; } }
  try { u.deel = ghawaDeel ? ghawaDeel.health() : { aan: false }; } catch (e) { u.deel = { fout: true }; }
  if (ghawaDeel && u.deel && !u.deel.fout) { try { u.deel.seintje = ghawaSeintjeInfo(); } catch (e) { u.deel.seintje = { fout: true }; } }   // wv2930: mislukt seintje naar de machinekamer is zichtbaar   // wv2889: laatste push, aantallen; geen inhoud
  return u;
}
async function appGhawa(req, res, a, route, d, s) {
  if (!ghawaApp) return appWeiger(res, 404, 'GHAWA zit niet in deze versie van de pod', 'ghawa ontbreekt');
  if (!appTeller('ghawa', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa');
  if (/^(GET|POST) \/app\/ghawa\/website/.test(route)) return appGhawaWebsite(req, res, a, s, route, d);   // wv2883
  if (/^(GET|POST) \/app\/ghawa\/delen/.test(route)) return appGhawaDelen(req, res, a, s, route, d);   // wv2889
  const post = route.indexOf('POST ') === 0;
  if (post && !appTeller('ghawa-schrijf', 200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa-schrijf');
  if (route === 'POST /app/ghawa/gmail') return appGhawaGmail(res, a, d || {});   // wv3919 (2C63 b, c)
  if (route === 'POST /app/ghawa/voorstel') { const vr = await appGhawaVoorstel(res, a, s, d || {}); if (vr !== undefined) return vr; }   // wv3920: Ja/Nee op een voorstel uit WhatsApp
  // wv3953 (L01): een betaling aan een begrotingsregel hangen of dat terugdraaien verandert de geldadministratie: alleen met een verse
  // vingerafdruk (Davids besluit "gevoelig, Ja met verse vingerafdruk: geld en data"). Een bon erbij zetten mag zonder.
  if ((route === 'POST /app/ghawa/boek' || route === 'POST /app/ghawa/terug') && !appVersOk(a, s)) { res._app.reden = 'ghawa ' + route.slice(16) + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het boeken met je vingerafdruk', vers_nodig: true }); }
  let u;
  // wv2886: Doelen en Statuten lezen de site (git, alleen lezen), Overleg de Actie-Bewaker; beide met een eigen cache, een fout = scherm zonder dat deel
  const extra = {};
  if (route === 'GET /app/ghawa/doelen' || route === 'GET /app/ghawa/stichting') extra.site = await ghawaSitePag(false);
  if (route === 'GET /app/ghawa/overleg') extra.bewaker = await ghawaBewaker();
  try { u = ghawaApp.app(Object.assign({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined, door: a && a.id ? 'app ' + String(a.id).slice(0, 8) : 'app' }, extra)); }
  catch (e) { logError('ghawa', e); return appWeiger(res, 503, 'De GHAWA-cijfers zijn nu niet te lezen; probeer het zo opnieuw', 'ghawa fout'); }
  // wv2880: schrijfacties altijd in de auditregel (id's en aantallen, geen namen of bedragen); lezen stil
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'ghawa').slice(0, 80);
  if (post && u.status === 200 && ghawaDeel) ghawaDeel.markeerVuil();   // wv2889: het gedeelde deel bij de volgende ronde (≥ 15 min) bij
  return appStuur(res, u.status, u.body);
}
// wv3920 (besluitenpagina nr 137 = 2C37): Ja/Nee/Terugdraaien op een voorstel uit WhatsApp. Geld (bon boeken of terugdraaien) en de openbare
// proefsite (nieuws) vragen een verse vingerafdruk; een antwoord of mijlpaal niet. Nieuws gaat via de bestaande conceptroute van de website
// (proefsite = staging; publiceren blijft de eigen knop met vingerafdruk). Al het andere doet ghawa.js (ghawa-voorstel.js). → undefined = verder
// in appGhawa (bon, antwoord, mijlpaal, nee), anders het antwoord.
async function appGhawaVoorstel(res, a, s, d) {
  let v; try { v = ghawaApp.voorstelVan(String(d.id || '')); } catch (e) { logError('ghawa-voorstel', e); return appWeiger(res, 503, 'De voorstellen zijn nu niet te lezen; probeer het zo opnieuw', 'ghawa voorstel fout'); }
  if (!v) return appWeiger(res, 404, 'dat voorstel bestaat niet', 'ghawa voorstel onbekend');
  const actie = String(d.actie || ''), door = a && a.id ? 'app ' + String(a.id).slice(0, 8) : 'app';
  const VS = require(path.join(__dirname, 'ghawa-voorstel.js'));
  if (VS.versNodig(v, actie) && !appVersOk(a, s)) { res._app.reden = 'ghawa voorstel ' + v.id + ' ' + actie + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig dit met je vingerafdruk', vers_nodig: true }); }
  if (v.soort !== 'nieuws' || actie === 'nee') return undefined;
  if (d.bevestigd !== true) return appWeiger(res, 400, 'bevestig je keuze', 'ghawa voorstel niet bevestigd');
  if (!ghawaSite) return appWeiger(res, 404, 'De website zit niet in deze versie van de pod', 'ghawa-site ontbreekt');
  if (!appTeller('ghawa-site', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa-site');
  let r;
  try {
    if (actie === 'ja') {
      if (v.staat !== 'open') return appWeiger(res, 409, 'dit voorstel is al afgehandeld', 'ghawa voorstel al af');
      // wv3954 (L03): David past de titel en tekst aan, laat een foto weg (zonder) of voegt eigen foto's toe; concept() keurt alles opnieuw
      const titel = typeof d.titel === 'string' ? d.titel : v.gegevens.titel, tekst = typeof d.tekst === 'string' ? d.tekst : v.gegevens.tekst;
      const zonder = Array.isArray(d.zonder) ? d.zonder.map(String) : [];
      const fotos = ghawaApp.voorstelFotos(v).filter(function (f) { return zonder.indexOf(f.naam) < 0; }).map(function (f) { return { naam: f.naam, bestand: f.bytes.toString('base64'), alt: 'Foto bij: ' + String(titel || '').slice(0, 150) }; })
        .concat((Array.isArray(d.fotos) ? d.fotos : []).filter(function (f) { return f && typeof f.bestand === 'string'; }).map(function (f, i) { return { naam: 'eigen-' + (i + 1), bestand: f.bestand, alt: typeof f.alt === 'string' ? f.alt : '' }; }));
      r = await ghawaSite.s.concept({ titel: titel, tekst: tekst, categorie: d.categorie || 'bouw', fotos: fotos });
      if (r.status === 200 && r.slug) { const k = ghawaApp.voorstelNieuws(v.id, r.slug, door, false); if (!k.ok) logError('ghawa-voorstel', new Error('concept staat, voorstel niet bijgewerkt ' + v.id)); }
    } else if (actie === 'terug') {
      if (v.staat !== 'ja' || !v.effect || !v.effect.slug) return appWeiger(res, 409, 'alleen een goedgekeurd voorstel draai je terug', 'ghawa voorstel niet ja');
      r = await ghawaSite.s.weg({ slug: v.effect.slug });
      if (r.status === 200) ghawaApp.voorstelNieuws(v.id, null, door, true);
    } else return appWeiger(res, 400, 'kies ja, nee of terug', 'ghawa voorstel onbekend');
  } catch (e) { logError('ghawa-voorstel', e); return appWeiger(res, 503, 'De site is nu niet te bereiken; probeer het zo opnieuw', 'ghawa voorstel site fout'); }
  res._app.reden = ('ghawa voorstel ' + v.id + ' nieuws ' + actie + ' (' + r.status + ')').slice(0, 80);
  const body = Object.assign({}, r); delete body.status;
  return appStuur(res, r.status, Object.assign({ ok: r.status === 200 }, body));
}
// wv3919 (2C63 b, c): de vragen aan ECG (portie van hooguit 4) of de opvolgmail aan een fonds als CONCEPT in Davids Gmail, via het mailluik
// (n8n AI - Mailconcept naar Gmail, zelfde weg als Bandjes en het POT-afschrift). Nooit versturen. Eén tegelijk (dubbel tikken = één concept);
// pas na de bevestiging van het luik legt de pod vast dat de vragen in een concept staan (de volgende portie slaat ze dan 14 dagen over).
let ghawaGmailBezig = false;
async function appGhawaGmail(res, a, d) {
  if (!appTeller('ghawa-gmail', 12, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ghawa-gmail');
  if (ghawaGmailBezig) return appWeiger(res, 409, 'er wordt al een concept gemaakt; even geduld', 'ghawa gmail bezig');
  const cv = ghawaApp.conceptVoor({ wat: String(d.wat || ''), id: d.id, aan: d.aan });
  if (!cv.ok) return appWeiger(res, cv.status || 400, cv.fout, 'ghawa gmail ' + String(d.wat || '').slice(0, 8) + ' geweigerd');
  ghawaGmailBezig = true;
  let r;
  try { r = typeof bandjesMailConcept === 'function' ? await bandjesMailConcept({ aan: cv.aan, onderwerp: cv.onderwerp, bericht: cv.bericht }) : { ok: false, zeker: true, reden: 'het mailluik zit niet in deze versie van de pod' }; }
  finally { ghawaGmailBezig = false; }
  if (!r.ok) { res._app.reden = 'ghawa gmail ' + cv.wat + ' mislukt'; return appStuur(res, 502, { ok: false, fout: (r.zeker ? 'Er staat geen concept in Gmail: ' : 'Niet zeker of het concept in Gmail staat (kijk even bij Concepten): ') + r.reden }); }
  try { ghawaApp.conceptGezet(cv, a && a.id ? 'app ' + String(a.id).slice(0, 8) : 'app'); } catch (e) { logError('ghawa-gmail', e); }
  res._app.reden = ('ghawa gmail ' + cv.wat + ' ' + cv.ids.join(',')).slice(0, 80);   // id's, geen adres of tekst
  if (ghawaDeel) ghawaDeel.markeerVuil();
  return appStuur(res, 200, { ok: true, wat: cv.wat, ids: cv.ids, gmail: typeof APP_GMAIL_CONCEPTEN === 'string' ? APP_GMAIL_CONCEPTEN : 'https://mail.google.com/mail/u/0/#drafts',
    melding: 'Het concept staat in Gmail (Concepten). Nakijken en versturen doe je zelf.' });
}
// wv3919 (2C63 b): toezeggingen met een verlopen verwachte datum = één Voor jou-kaart per fonds en datum; ontvangen/ingetrokken/nieuwe datum = dicht
async function ghawaFondsKaarten() {
  const u = ghawaApp.fondsKaarten();
  for (const k of u.zet) { await aixVoorJou(k); ghawaApp.kaartGezet(k.sleutel); }
  for (const sl of u.dicht) { try { await aixVoorJouSluit(sl, 'GHAWA: de toezegging is ontvangen, ingetrokken of heeft een nieuwe datum'); } catch (e) { logError('ghawa-fondskaart', e); continue; } ghawaApp.kaartDicht(sl); }
  return u.zet.length;
}
// wv3954 (besluitenpagina nr 903 = L03, David Ja 22-11 18:25): bij een gehaalde mijlpaal of na acht weken zonder nieuw bericht op www.ghawa.org
// schrijft Socev (Claude Sonnet zonder tools, zelfde aanroep als de Harvester) een nieuwsbericht voor. Het komt als nieuws-voorstel in
// Apps › GHAWA › Voorstellen; David leest, past aan en tikt "Zet op de proefsite" (verse vingerafdruk); www blijft zijn Publiceer.
// Het taalmodel krijgt alleen mijlpalen, totalen en de titels van de laatste berichten: geen donateurs, bankregels, rekeningnummers of notities.
const GHAWA_NIEUWS_SYSTEEM = 'Je schrijft voor Stichting GHAWA (een kleine Nederlandse stichting die de bouw van een gezondheidscentrum in Sukuta, Gambia steunt) een kort '
  + 'nieuwsbericht voor de website ghawa.org, voor donateurs. Nederlands, warm maar zakelijk, in de wij-vorm van het bestuur, zoals de eerdere berichten. '
  + 'Gebruik ALLEEN de feiten uit de invoer; verzin geen data, getallen, namen, citaten of gebeurtenissen. Noem geen donateurs, geen bankgegevens, geen '
  + 'gezondheid van personen en geen persoonsnamen. Schrijf GEEN cijfers, bedragen, procenten, data of maandnamen (ook niet uitgeschreven): de pod zet de mijlpaal met datum en de stand van de bouw er zelf onder. 80 tot 200 woorden, korte alinea\'s, '
  + 'geen opsommingstekens, geen kopjes, geen emoji. De eerste zin vat het nieuws samen (die wordt de samenvatting). Sluit af met één zin die uitnodigt om te '
  + 'blijven steunen, zonder te drammen. Titel hooguit 70 tekens. David leest en past het aan vóór het online komt.';
const GHAWA_NIEUWS_SCHEMA = { type: 'object', additionalProperties: false, required: ['titel', 'tekst'],
  properties: { titel: { type: 'string', minLength: 3, maxLength: 90 }, tekst: { type: 'string', minLength: 80, maxLength: 2500 } } };
async function ghawaNieuwsConcept() {
  if (!ghawaSite || !ghawaApp || !ghawaSite.s.aan() || typeof harvesterClaude !== 'function') return null;
  const st = await ghawaSite.s.stand();
  const live = st.berichten.filter(function (b) { return b.waar === 'live' && /^\d{4}-\d{2}-\d{2}$/.test(b.datum); }).sort(function (x, y) { return x.datum < y.datum ? 1 : -1; });
  const a = ghawaApp.nieuwsAanleiding({ laatste: live.length ? live[0].datum : null, op_proef: st.berichten.some(function (b) { return b.waar === 'proef' || b.waar === 'gewijzigd'; }) });
  if (!a) return null;
  // Codex r2 MOET 2: geen mijlpaaltekst met een naam uit de donateurslijst naar het model (de stichtingsregel: donateurs intern)
  const donateurs = ghawaDonateurNamen();
  const f0 = ghawaApp.nieuwsFeiten(a);
  for (const k of ['mijlpalen_gehaald', 'mijlpalen_bezig', 'mijlpalen_gepland']) f0[k] = f0[k].filter(function (m) { return !ghawaSite.M.namenIn(m.tekst, donateurs).length; });
  if (f0.mijlpaal && ghawaSite.M.namenIn(f0.mijlpaal.tekst, donateurs).length) return null;
  const feiten = Object.assign(f0, { vandaag: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }),
    laatste_berichten: live.slice(0, 3).map(function (b) { return { datum: b.datum, titel: b.titel, samenvatting: b.samenvatting }; }) });
  const r = await harvesterClaude(GHAWA_NIEUWS_SYSTEEM, 'Feiten (JSON):\n' + JSON.stringify(feiten, null, 1) + '\n\nSchrijf het bericht. Antwoord alleen met JSON {titel, tekst}.', GHAWA_NIEUWS_SCHEMA, { effort: 'low', timeoutMs: 240000 });
  if (!r.ok) { logError('ghawa-nieuws', new Error('concept schrijven mislukt: ' + String(r.fout || '').slice(0, 120))); return null; }
  // Codex r1: geen donateursnaam in het concept (het taalmodel kreeg ze niet, maar een mijlpaaltekst kan een naam dragen); getallen alleen uit de feiten (ghawa.js)
  const nm = ghawaSite.M.namenIn(String(r.data.titel || '') + '\n' + String(r.data.tekst || ''), donateurs);
  if (nm.length) { logError('ghawa-nieuws', new Error('concept noemt een donateur; niet vastgelegd')); return null; }
  const u = ghawaApp.nieuwsZet(a, r.data, feiten);
  if (!u.ok) { logError('ghawa-nieuws', new Error('concept niet vastgelegd (' + u.status + (u.gevonden ? ', bevat ' + u.gevonden : '') + ')')); return null; }
  schrijfLog(S.nu() + ' ghawa-nieuws: concept ' + (u.id || '') + ' (' + a.soort + ')');
  return u.id || null;
}
// wv3955 (besluitenpagina nr 902 = L02, David Ja 22-11 18:25): nachtketenstap ghawa-ochtend (06:30, primaire kant, vóór apps-editie van
// 06:50). ghawa.js legt elke ochtend een opname van de stand vast (fondsen, giften, geld bij ECG, afschriften, vragen, mijlpalen, open
// voorstellen uit WhatsApp; geen bankregels of donateursnamen) en vergelijkt met die van de vorige ochtend. Iets veranderd: één editie-regel
// "GHAWA: …" in het loket (→ "Uit je Apps" in het ochtendbericht, met een Open naar het scherm); niets veranderd: niets. Te laat (na 06:50)
// of een fout bij het melden: de opname blijft de oude, zodat morgen alsnog meldt. De eerste ochtend legt alleen vast.
async function ghawaOchtendStap(ctx, opt) {
  const o = opt || {}, g = o.app || ghawaApp;
  if (!g || typeof g.ochtend !== 'function' || typeof AN === 'undefined' || !AN) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const t = o.ams || ovisAms(), dag = ctx && ctx.datum ? ctx.datum : t.datum;
  const u = g.ochtend(dag);
  if (u.geen_databank) return { ok: true, al_gedaan: true, detail: { geen_databank: true } };
  if (u.al_gedaan) return { ok: true, al_gedaan: true };
  const laat = dag === t.datum && t.uur * 60 + t.min >= 6 * 60 + 50;
  if (u.regel && laat) return { ok: true, detail: { veranderingen: u.items.length, te_laat: true } };
  if (u.regel) await (o.meld || loketMeld)({ app: 'ghawa', onderwerp: 'sinds-gisteren', laan: 'editie', editie: 'ochtend', datum: dag, tekst: u.regel.tekst, link: u.regel.link, doel: { scherm: 'ghawa', focus: u.regel.scherm } });
  u.bewaar();
  return { ok: true, detail: { veranderingen: u.items.length, eerste: u.eerste || undefined } };
}
// wv2880: elk uur tussen 9 en 21 uur de GHAWA-bank bij (ook als niemand kijkt) en de maandronde: ECG-cijfers ouder dan 35 dagen = één kaart per maand.
const GHAWA_TIKKEN = !!(ghawaApp && ((typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) || process.env.GHAWA_RONDE === '1'));
async function ghawaRondeTik() {
  ghawaApp.bankBij(false);
  if (ghawaSite && Date.now() - ghawaSiteCijfersOp > 6 * 3600000) { try { await ghawaSiteCijfers(); } catch (e) { logError('ghawa-site', e); ghawaSiteCijfersOp = Date.now(); } }   // wv2883
  try { await ghawaFondsKaarten(); } catch (e) { logError('ghawa-fondskaart', e); }   // wv3919
  if (ghawaSite && Date.now() - ghawaNieuwsOp > 6 * 3600000) { ghawaNieuwsOp = Date.now(); try { await ghawaNieuwsConcept(); } catch (e) { logError('ghawa-nieuws', e); } }   // wv3954
  const k = ghawaApp.maandKaart();
  if (!k) return null;
  await aixVoorJou(k);
  ghawaApp.kaartGezet(k.sleutel);
  return k.sleutel;
}
if (GHAWA_TIKKEN) {
  setInterval(function () {
    if (!rolPrimair()) return;
    const u = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Amsterdam' })).getHours();
    if (u < 9 || u >= 21) return;
    ghawaRondeTik().catch(function (e) { logError('ghawa-ronde', e); });
  }, 60 * 60000).unref();
}
// ── einde OVIS GHAWA ──
  return { appGhawa, ghawaApp, ghawaInfo, ghawaOchtendStap, mkBlokVoor };
};
