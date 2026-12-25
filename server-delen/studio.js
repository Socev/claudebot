'use strict';
// server-delen/studio.js — uit server.js geknipt (regels 24427–24622 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appSbRpc, APP_BESTANDEN_DIR, APP_DAG_RE, APP_UPLOAD_BESTAND_MAX, APP_UPLOAD_MAX_N, appBewaar, appBewaardVan, appPushAlle, appPushMag, appStaat, appStuur, appTeller, appUploadLijst, appUploadMap, appVersOk, appWeiger, bandjesKaartStraks, fs, logError, path, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bandjes, immichMl, nu, werkerBoxRij
// ── Studio (wv707, fase 1, 21-10-2026; bouwplan "Studio - ComfyUI in de Socev-app (bouwplan 21-10-2026)") ──
// Tab Studio in de app: flows kiezen en maken (beeld via FlowStudio/Router, proefbandje via Piper; ComfyUI rechtstreeks als
// terugval). Alle logica staat in studio.js; hier alleen de koppeling: routes /app/studio/* (na de app-poort: Access, apparaat,
// sessie, slot), de bewaarfunctie van Bestanden (appBewaar) en de Router-sleutel uit de kluis. Die laatste leest de pod op het
// moment van de aanroep via de Management-API (zelfde route als bankSleutels), 10 min in het geheugen, nooit in een log of antwoord.
// Ontbreekt studio.js in de release (terugrol), dan 404 op de routes en studio.aan=false in /health.
const STUDIO_DIR = serverPad('studio', process.env.STUDIO_DIR, '/opt/data/studio', serverProefDeel('studio'));
const STUDIO_SLEUTEL_NAAM = 'router_studio_key';
// wv2751: één credit-teller voor alles wat ElevenLabs aanroept (Studio/Bandjes en de MemoryLane-verteller): Davids vooruitbetaalde
// bundel, rem bij 5 % over. Uitleg en meting in elevenlabs-credits.js; instelling (optioneel) in <STUDIO_DIR>/elevenlabs-bundel.json.
const elevenCredits = (function () {
  try { return require(path.join(__dirname, 'elevenlabs-credits.js')).maak({ bestand: path.join(STUDIO_DIR, 'elevenlabs-bundel.json'), fout: function (l, e) { logError(l, e); } }); }
  catch (e) { logError('eleven-credits', e); return null; }
})();
function elevenCreditsInfo() {
  if (!elevenCredits) return { aan: false };
  try { const s = elevenCredits.stand(); return Object.assign({ aan: true, tekst: elevenCredits.tekst(s) }, s); } catch (e) { return { aan: true, fout: true }; }
}
let studioSleutelCache = null;   // { w, tot }
async function studioSleutel() {
  if (process.env.ROUTER_STUDIO_KEY) return process.env.ROUTER_STUDIO_KEY;
  if (studioSleutelCache && Date.now() < studioSleutelCache.tot) return studioSleutelCache.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + STUDIO_SLEUTEL_NAAM + "'", { ua: 'socev-studio/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  // gevonden: 10 min; ontbreekt hij (David maakt hem nog), dan na 2 min opnieuw kijken
  studioSleutelCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return studioSleutelCache.w;
}
// wv4651 (Model-manager fase 2): Comfy-tegoed voor de vier betaalde partnerknopen in Studio. Zelfde route als de Router-sleutel; alleen studio.js
// gebruikt hem (in /prompt extra_data en de saldokop naar cloud.comfy.org), nooit in een log of antwoord.
let comfySleutelCache = null;   // { w, tot }
async function comfySleutel() {
  if (comfySleutelCache && Date.now() < comfySleutelCache.tot) return comfySleutelCache.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = 'comfy_org_api_key'", { ua: 'socev-studio/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  comfySleutelCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return comfySleutelCache.w;
}
const IMAGINE_DIR = serverPad('imagine', process.env.IMAGINE_DIR, '/opt/data/imagine', serverProefDeel('imagine'));   // wv2984
const studio = (function () {
  const p = path.join(__dirname, 'studio.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: STUDIO_DIR, bewaar: appBewaar, primair: function () { return rolPrimair(); }, sleutel: studioSleutel, credits: elevenCredits || undefined,
      comfySleutel: comfySleutel,   // wv4651
      hartslag: SERVER_ECHT === true ? function () { return appSbRpc('mk_hartslag_stempel', { p_component: 'comfyui', p_gemeten_rijen: 1, p_bevindingen: 0 }); } : null,   // wv5167
      routerUrl: process.env.STUDIO_ROUTER_URL, comfyUrl: process.env.STUDIO_COMFY_URL, flowstudioUrl: process.env.STUDIO_FLOWSTUDIO_URL,   // wv736: geheugencontrole
      piper: process.env.STUDIO_PIPER_BIN ? { bin: process.env.STUDIO_PIPER_BIN, model: process.env.STUDIO_PIPER_MODEL, data: process.env.STUDIO_PIPER_DATA } : null,
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: logError,
      // wv2614: Immich als bron en bestemming. Getter: immichMl staat verderop in dit bestand (pas bij een verzoek opgehaald, geen TDZ bij laden)
      immich: function () { try { return S.immichMl; } catch (e) { return null; } }, leesBewaard: appStudioLeesBewaard,
      naKlaar: function (t) { const u = S.bandjes ? S.bandjes.naKlaar(t) : null; if (t && t.bron && t.bron.soort === 'bandje' && typeof bandjesKaartStraks === 'function') bandjesKaartStraks(); return u; },   // wv3723: kaart kort na Maak   // wv743: register bijwerken na een bandje
      // wv3272: Foto's → 3D — box-rij bij een netwerkafwijking of een 3D-app die niet stopt; het voorbeeld in Bestanden wissen met de scène
      box: function (kop, regels) { return S.werkerBoxRij(kop, regels); }, wisBewaard: appStudioWisBewaard,
      // wv4173 (2C84 a): seintje na een lange Studio-taak — de gewone lege push naar de apparaten die seintjes aan hebben; reden 'studio <taak>'
      // laat een tik in Studio bij dat resultaat landen (appSeintjeTab). Stille uren en één keer per taak regelt studio.js. Nooit Telegram.
      seintje: function (taakId) { return /^[a-f0-9]{16}$/.test(String(taakId)) ? appPushAlle('antwoord', 'studio ' + taakId, function (id) { return appPushMag(id); }, { soort: 'antwoord', rust: false }) : null; },
      merk: path.join(IMAGINE_DIR, 'incognito-merk.json') });   // wv2984: OVIS Imagine incognito (alleen prompt-id's; herstart-opruiming)
  } catch (e) { logError('studio', e); return null; }
})();
function studioInfo() { return studio ? Object.assign({ aan: true }, studio.health()) : { aan: false }; }
// Zelfde ctx voor Studio en Bandjes (wv743): vingerafdruk van dít apparaat uit de sessie; bandjes.js bouwt er nooit zelf een.
// wv2482: neemUpload = foto als invoer (veldsoort beeld). Eén regel houden: test/bandjes.sh knipt deze functie als regel.
function appStudioCtx(a, s) { return { versOk: function () { return appVersOk(a, s); }, versVerbruik: function () { s.vers_tot = 0; }, apparaat: a.naam, neemUpload: function (beurt, n) { return appStudioUpload(a, beurt, n); } }; }
// wv2482: een via /app/upload/<beurt>/<n> klaargezet bestand van DIT apparaat overnemen voor Studio (zelfde vorm als facturenUploadNeem:
// { naam, bytes, weg }); weg() pas als de taak in de rij staat. Hooguit 20 MB (de uploadgrens); geen koppelingen volgen.
function appStudioUpload(a, beurt, n) {
  if (!/^[a-z0-9-]{8,64}$/.test(String(beurt)) || !Number.isInteger(n) || n < 1 || n > APP_UPLOAD_MAX_N) return null;
  const dir = appUploadMap(a, beurt);
  let x;
  try { x = appUploadLijst(dir).find(function (b) { return b.n === n; }); } catch (e) { return null; }
  if (!x) return null;
  const p = path.join(dir, String(n));
  let bytes;
  try { const st = fs.lstatSync(p); if (!st.isFile() || st.size > APP_UPLOAD_BESTAND_MAX) return null; bytes = fs.readFileSync(p); } catch (e) { return null; }
  return { naam: x.naam, bytes: bytes, weg: function () {
    try { fs.rmSync(p, { force: true }); fs.rmSync(p + '.json', { force: true }); if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch (e) { logError('studio-upload', e); }
  } };
}
// wv2614: een bewaard Studio-resultaat (Bestanden, b/<n>) teruglezen voor "Zet in Immich". Alleen echte bestanden, ≤ 25 MB, geen koppelingen.
function appStudioLeesBewaard(jobId, n) {
  const m = appBewaardVan(jobId);
  if (!m || m.soort !== 'studio' || !Array.isArray(m.bestanden) || !m.bestanden.some(function (b) { return b.n === n; })) return null;
  const p = path.join(APP_BESTANDEN_DIR, String(m.op).slice(0, 10), jobId, 'b', String(n));
  try { const st = fs.lstatSync(p); if (!st.isFile() || st.size > 25 * 1024 * 1024) return null; return fs.readFileSync(p); } catch (e) { return null; }
}
appStaat.tellers['studio-immich'] = [];
appStaat.tellers['studio-splat'] = [];   // wv3272
// wv3272: het voorbeeldplaatje van een 3D-taak uit Bestanden wissen (Verwijder scène). Alleen een Studio-bewaring van motor splat, echte map.
function appStudioWisBewaard(jobId) {
  const m = appBewaardVan(jobId);
  if (!m || m.soort !== 'studio' || !m.studio || m.studio.motor !== 'splat' || !APP_DAG_RE.test(String(m.dag))) return false;
  const dir = path.join(APP_BESTANDEN_DIR, m.dag, jobId);
  try { const st = fs.lstatSync(dir); if (!st.isDirectory() || st.isSymbolicLink()) return false; } catch (e) { return false; }
  const totaal = (m.bestanden || []).reduce(function (t, b) { return t + (b && !b.van ? Number(b.grootte) || 0 : 0); }, 0);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { logError('studio-splat-bestanden', e); return false; }
  appStaat.bestandenIndex = null;
  appStaat.bestandenTotaal = Math.max(0, (appStaat.bestandenTotaal || 0) - totaal);
  return true;
}
appStaat.tellers['studio-immich-foto'] = [];
// Routes (bouwplan § 5.5). Maak op een flow op proef en Activeer eisen een verse vingerafdruk van dít apparaat (§ 4.4d),
// gecontroleerd en verbruikt in studio.js zonder await ertussen. Schrijven alleen op de primaire kant (studio.js).
async function appStudio(req, res, a, s, d, route) {
  if (!studio) return appWeiger(res, 404, 'Studio zit niet in deze versie van de pod', 'studio ontbreekt');
  const ctx = appStudioCtx(a, s);
  const stuur = function (r, extra) {
    if (r.status !== 200) { res._app.reden = 'studio: ' + String(r.fout || '').slice(0, 60); return appStuur(res, r.status, { ok: false, fout: r.fout, vers_nodig: r.vers_nodig === true, plafond: r.plafond === true }); }
    appStuur(res, 200, Object.assign({ ok: true }, extra || r));
  };
  if (route === 'GET /app/studio/flows') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, await studio.flows())); }
  if (route === 'GET /app/studio/taken') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, studio.taken())); }
  if (route === 'GET /app/studio/lopend') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, studio.lopend())); }   // licht, tijdens een taak
  if (route === 'GET /app/studio/teller') { res._app.stil = true; return appStuur(res, 200, { ok: true, stand: studio.teller() }); }
  let m = /^GET \/app\/studio\/taak\/([a-f0-9]{16})$/.exec(route);
  if (m) { res._app.stil = true; const t = studio.taak(m[1]); return t ? appStuur(res, 200, { ok: true, taak: t }) : appWeiger(res, 404, 'deze taak bestaat niet', 'studio taak'); }
  if (route === 'POST /app/studio/maak') {
    const r = await studio.maak(d, ctx);
    if (r.status === 200) res._app.reden = 'studio maak ' + String(d.flow || '').slice(0, 40) + (r.al ? ' (al)' : '');
    return stuur(r, { taak: r.taak, al: r.al === true });
  }
  m = /^POST \/app\/studio\/stop\/([a-f0-9]{16})$/.exec(route);
  if (m) { const r = studio.stop(m[1]); return stuur(r, { taak: r.taak }); }
  m = /^POST \/app\/studio\/flow\/([a-z0-9][a-z0-9-]{1,48})\/activeer$/.exec(route);
  if (m) { const r = studio.activeer(m[1], ctx); if (r.status === 200) res._app.reden = 'studio activeer ' + m[1]; return stuur(r, { flow: r.flow }); }
  // wv2614: Immich als bron (albums, foto's, miniaturen) en bestemming (Zet in Immich). Miniaturen eigen teller (een album = veel foto's).
  const UU = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
  if ((m = new RegExp('^GET /app/studio/immich/f/' + UU + '/k$').exec(route))) {
    res._app.stil = true;
    if (!appTeller('studio-immich-foto', 3000, 3600000)) return appWeiger(res, 429, 'te veel foto\'s dit uur', 'grens studio-immich-foto');
    const r = await studio.immichMini(m[1]); return stuur(r, { mime: r.mime, data: r.data });
  }
  if (route === 'GET /app/studio/immich/albums' || /^GET \/app\/studio\/immich\/album\//.test(route) || /^POST \/app\/studio\/taak\/[a-f0-9]{16}\/immich$/.test(route)) {
    if (!appTeller('studio-immich', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens studio-immich');
  }
  if (route === 'GET /app/studio/immich/albums') { res._app.stil = true; const r = await studio.immichAlbums(); return stuur(r, { albums: r.albums }); }
  // wv4173 (2C84 b/c): nieuwste foto's (eigen tijdlijn) en de 3D-hint bij een heel album; zelfde uurteller als de albums
  if (route === 'GET /app/studio/immich/nieuwste') {   // (de geschikt-route telt al mee via het voorvoegsel album/ hierboven)
    if (typeof studio.immichNieuwste !== 'function') return appWeiger(res, 404, 'dit zit niet in deze versie van de pod', 'studio immich ontbreekt');
    if (!appTeller('studio-immich', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens studio-immich');
  }
  if (route === 'GET /app/studio/immich/nieuwste') { res._app.stil = true; const r = await studio.immichNieuwste(); return stuur(r, { fotos: r.fotos }); }
  // wv4185 (2C74, Film → 3D): de kiezer "Kies een filmpje" — nieuwste filmpjes van de eigen tijdlijn en de filmpjes in een album (zelfde uurteller)
  if (route === 'GET /app/studio/immich/filmpjes' || new RegExp('^GET /app/studio/immich/album/' + UU + '/filmpjes$').test(route)) {
    if (typeof studio.immichFilmpjes !== 'function') return appWeiger(res, 404, 'dit zit niet in deze versie van de pod', 'studio filmpjes ontbreekt');
    if (route === 'GET /app/studio/immich/filmpjes' && !appTeller('studio-immich', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens studio-immich');
    res._app.stil = true;
    const am = new RegExp('^GET /app/studio/immich/album/' + UU + '/filmpjes$').exec(route);
    const r = am ? await studio.immichAlbumFilmpjes(am[1]) : await studio.immichFilmpjes();
    return stuur(r, { fotos: r.fotos });
  }
  if ((m = new RegExp('^GET /app/studio/immich/album/' + UU + '/geschikt$').exec(route))) { res._app.stil = true; const r = await studio.immichGeschikt(m[1]); return stuur(r, { oordeel: r.oordeel, regel: r.regel, n: r.n }); }
  if ((m = new RegExp('^GET /app/studio/immich/album/' + UU + '$').exec(route))) { res._app.stil = true; const r = await studio.immichFotos(m[1]); return stuur(r, { fotos: r.fotos }); }
  m = /^POST \/app\/studio\/taak\/([a-f0-9]{16})\/immich$/.exec(route);
  if (m) { const r = await studio.zetInImmich(m[1], d || {}); if (r.status === 200) res._app.reden = 'studio immich ' + m[1] + (r.al ? ' (al)' : ''); return stuur(r, { taak: r.taak, al: r.al === true }); }
  // wv3272: Foto's → 3D — de scène voor de kijker in de app (stroom met lengte; alleen eigen sessie), het kaartje, en verwijderen
  if (/^(GET|POST) \/app\/studio\/splat\//.test(route) && typeof studio.splatBestand !== 'function') return appWeiger(res, 404, '3D zit niet in deze versie van de pod', 'studio splat ontbreekt');
  if ((m = /^GET \/app\/studio\/splat\/([a-f0-9]{16})\/(licht|vol)\.sog$/.exec(route))) {
    res._app.stil = true;
    if (!appTeller('studio-splat', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens studio-splat');
    const r = studio.splatBestand(m[1], m[2]);
    if (r.status !== 200) return stuur(r);
    res._app.status = 200;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(r.grootte), 'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff', 'X-App-Pod': '1' });
    const rs = fs.createReadStream('', { fd: r.fd, autoClose: true });
    rs.on('error', function (e) { logError('studio-splat-stroom', e); try { res.destroy(); } catch (x) {} });
    res.on('close', function () { rs.destroy(); });
    return rs.pipe(res);
  }
  // wv4173 (2C84 d): vaste lijst "Mijn 3D-scènes" uit de scènemap (los van de taaklijst) en het voorbeeldplaatje uit die map
  if (route === 'GET /app/studio/splat/lijst') {
    res._app.stil = true;
    if (typeof studio.splatLijst !== 'function') return appWeiger(res, 404, 'dit zit niet in deze versie van de pod', 'studio splat lijst ontbreekt');
    const r = studio.splatLijst(); return stuur(r, { scenes: r.scenes });
  }
  if ((m = /^GET \/app\/studio\/splat\/([a-f0-9]{16})\/voorbeeld$/.exec(route))) {
    res._app.stil = true;
    if (typeof studio.splatVoorbeeld !== 'function') return appWeiger(res, 404, 'dit zit niet in deze versie van de pod', 'studio splat voorbeeld ontbreekt');
    if (!appTeller('studio-splat', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens studio-splat');
    const r = studio.splatVoorbeeld(m[1]); return stuur(r, { mime: r.mime, data: r.data });
  }
  if ((m = /^GET \/app\/studio\/splat\/([a-f0-9]{16})\/kaart$/.exec(route))) { res._app.stil = true; const r = studio.splatKaart(m[1]); return stuur(r, { kaart: r.kaart }); }
  if ((m = /^POST \/app\/studio\/splat\/([a-f0-9]{16})\/verwijder$/.exec(route))) {
    const r = studio.splatWis(m[1]);
    if (r.status === 200) res._app.reden = 'studio splat verwijder ' + m[1];
    return stuur(r, { gewist: true, bestanden: r.bestanden === true });
  }
  return appWeiger(res, 404, 'onbekend', 'studio route');
}
// ── einde studio ──
  return { IMAGINE_DIR, appStudio, appStudioCtx, elevenCredits, elevenCreditsInfo, studio, studioInfo, studioSleutel };
};
