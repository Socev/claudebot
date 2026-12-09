'use strict';
// server-delen/imagine.js — uit server.js geknipt (regels 24623–24747 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { IMAGINE_DIR, SERVER_ECHT, appPushAlle, appPushMag, appSbRpc, appStaat, appStudioCtx, appStuur, appTeller, appWeiger, appYmd, fs, logError, path, rolPrimair, schrijfLog, studio } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): HERINNERINGEN_MOD, immichMl, intake, nu
// ── OVIS Imagine (wv2984, 13-11-2026; plan vault "01_Ontwikkeling/OVIS Imagine - plan (Fable 5.2, 12-11-2026)" fase 1) ──
// Eigen scherm /imagine in de Socev-app. Alle logica in imagine.js bovenop de motor van studio.js (maakGeheugen). Routes achter de app-sessie
// (zelfde poort als de Studio: sessie + handtekening; een stand op proef vraagt per keer een verse vingerafdruk):
//   GET  /app/imagine, /app/imagine/bron/<id>, /app/imagine/v/<id>/(toon|deel/<n>)
//   POST /app/imagine/(laad|bewerk|nieuw|vergelijk), /stop/<taak>, /bron/<id>/(fav|titel|weg), /v/<id>/(weg|immich|snij), /vergelijk/<groep>/kies (wv3021)
//   wv4104: POST /app/imagine/keten (Oude foto tot leven: versie, stappen, model, beweging, beurt_id); /laad met hergebruik: true (MemoryLane)
//   GET  /app/imagine/incognito, /app/imagine/incognito/b/<id>/(toon|deel/<n>)
//   POST /app/imagine/incognito/(laad|bewerk|nieuw|wis), /incognito/stop/<taak>, /incognito/b/<id>/(weg|export)
//   wv3044: GET /app/imagine/(incognito/)uitbreiden/<id>, POST /app/imagine/(incognito/)uitbreiden en …/uitbreiden/<id>/weg (opdracht uitbreiden;
//   de tekst alleen in het procesgeheugen van imagine.js, nooit in de log)
//   wv4637: GET /app/imagine/(incognito/)svg/<id>, POST /app/imagine/svg (versie, soort tekening|foto) en /incognito/svg (beeld, soort), …/svg/<id>/weg
//   (Naar SVG; de geschoonde SVG alleen in het procesgeheugen van imagine.js, nooit in de log)
// Incognito: alleen geheugen van dit proces, per apparaat (a.id); in api.log alleen de vaste redentekst, nooit inhoud; geen logError met tekst.
const imagineApp = (function () {
  const p = path.join(__dirname, 'imagine.js');
  if (!studio || !fs.existsSync(p) || typeof studio.maakGeheugen !== 'function') return null;
  try {
    return require(p).maak({ dir: IMAGINE_DIR, studio: studio, primair: function () { return rolPrimair(); },
      immich: function () { try { return S.immichMl; } catch (e) { return null; } },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: function (w) { logError(w, new Error('imagine')); },
      // wv4092 (L17): één seintje als de filmstapel leeg is — de gewone push zonder inhoud ("Socev heeft iets voor je"), alleen naar de
      // apparaten die seintjes aan hebben; stille uren regelt imagine.js (dan alleen de regel bovenaan in Imagine). Nooit Telegram.
      seintje: function () { return appPushAlle('antwoord', 'imagine', function (id) { return appPushMag(id); }, { soort: 'antwoord', rust: false }); } });   // wv4121
  } catch (e) { logError('imagine', new Error('laden faalde')); return null; }
})();
async function appImagine(req, res, a, s, route, d) {
  if (!imagineApp) return appWeiger(res, 404, 'Imagine zit niet in deze versie van de pod', 'imagine ontbreekt');
  if (!appTeller('imagine', 3000, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens imagine');
  const post = route.indexOf('POST ') === 0;
  if (post && !appTeller('imagine-schrijf', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens imagine-schrijf');
  let u;
  try { u = await imagineApp.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined, apparaat: a.id, ctx: appStudioCtx(a, s) }); }
  catch (e) { logError('imagine', new Error('route faalde')); return appWeiger(res, 503, 'Imagine is nu niet bereikbaar; probeer het zo opnieuw', 'imagine fout'); }   // geen inhoud in de log
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = String(u.reden || 'imagine').slice(0, 80);
  return appStuur(res, u.status, Object.assign({}, u.body, u.status === 403 && u.body && u.body.vers_nodig ? { vers_nodig: true } : {}));
}
function imagineInfo() {
  if (!imagineApp) return { aan: false };
  try { return imagineApp.info(); } catch (e) { return { aan: true, fout: true }; }
}
// ── wv4109 (besluitenpagina nr 918 = L18): levende herinneringen 's nachts (werking in imagine.js bij LEVENDE HERINNERINGEN) ──
// Kandidaten: foto's (geen video's, niet in de prullenbak) uit de Immich-albums van actieve MemoryLane-herinneringen met een niet-gevoelige
// categorie (geen opname, geen samengevoegde, geen gevoelig-vink), alleen tijdvakken vóór NACHT.voor_jaar (gemeten 27-11: 582 stuks, scans).
// Alleen lezen in Immich. Schakelaar /opt/data/imagine/nacht.json { "aan": true|false, "aantal": 1..3 } (ontbreekt = aan, 3).
function imagineNachtSchakelaar() {
  let j = null;
  try { j = JSON.parse(fs.readFileSync(path.join(IMAGINE_DIR, 'nacht.json'), 'utf8')); } catch (e) { j = null; }
  const aantal = j && Number.isInteger(j.aantal) ? Math.max(0, Math.min(3, j.aantal)) : 3;
  return { aan: !(j && j.aan === false), aantal: aantal };
}
async function imagineNachtKandidaten(voorJaar) {
  if (!S.immichMl || !S.intake || !S.HERINNERINGEN_MOD) return [];
  const cat = S.HERINNERINGEN_MOD.CATEGORIEEN || {};
  const albums = S.intake._db.prepare("SELECT a.album_id, h.categorie FROM ml_album a JOIN ml_herinnering h ON h.hid = a.hid WHERE a.album_id IS NOT NULL AND h.status = 'actief' AND h.soort != 'opname' AND COALESCE(h.gevoelig, 0) = 0").all()
    .filter(function (a) { return a.categorie && cat[a.categorie] && !cat[a.categorie].gevoelig; });
  const uit = [];
  for (const a of albums) {
    let bakken;
    try { bakken = await S.immichMl.verzoek('GET', '/api/timeline/buckets', { albumId: a.album_id, order: 'asc' }); } catch (e) { continue; }
    for (const b of Array.isArray(bakken) ? bakken : []) {
      const tb = b && typeof b.timeBucket === 'string' ? b.timeBucket : '';
      if (!/^\d{4}-/.test(tb) || Number(tb.slice(0, 4)) >= voorJaar) continue;
      let r;
      try { r = await S.immichMl.verzoek('GET', '/api/timeline/bucket', { albumId: a.album_id, timeBucket: tb, order: 'asc' }); } catch (e) { continue; }
      const ids = r && Array.isArray(r.id) ? r.id : [], fc = r && Array.isArray(r.fileCreatedAt) ? r.fileCreatedAt : [];
      const img = r && Array.isArray(r.isImage) ? r.isImage : [], tr = r && Array.isArray(r.isTrashed) ? r.isTrashed : [];
      ids.forEach(function (id, i) {
        if (img[i] !== true || tr[i] === true || typeof fc[i] !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(fc[i])) return;
        uit.push({ immich: String(id), jaar: Number(fc[i].slice(0, 4)), md: fc[i].slice(5, 10) });
      });
    }
  }
  return uit;
}
async function imagineNachtStap(ctx) {
  if (!imagineApp || typeof imagineApp.nachtStart !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const sch = imagineNachtSchakelaar();
  if (!sch.aan || !sch.aantal) return { ok: true, al_gedaan: true, detail: { uit: true } };
  const dag = String(ctx && ctx.datum || appYmd(Date.now()));
  let k;
  try { k = await imagineNachtKandidaten(require(path.join(__dirname, 'imagine.js')).NACHT.voor_jaar); } catch (e) { logError('imagine-nacht', new Error('kandidaten niet te lezen')); return { ok: false, reden: 'MemoryLane-albums niet te lezen' }; }
  const r = await imagineApp.nachtStart(k, { dag: dag, aantal: sch.aantal, md: dag.slice(5, 10) });
  return { ok: r.status === 200, reden: r.status === 200 ? undefined : r.reden, detail: { gekozen: r.gekozen || 0, kandidaten: r.kandidaten || 0, reden: r.reden || null } };
}
// 06:40: wat nog loopt stoppen, even wachten tot het gestopt is (review Codex MOET 1), dan hooguit één kaart. Sleutel per nacht: nooit twee.
const IMAGINE_NACHT_JAAR = { 2: 'Twee', 3: 'Drie' };
function imagineNachtKaart(dag, s) {
  const klaar = s.stukken.filter(function (x) { return x.stand === 'open'; });
  // geen jaartal in de titel: scans dragen vaak de datum van de scanbatch (gemeten 27-11: 582 foto's, 5 verschillende dag-maanden)
  const titel = klaar.length === 1 ? 'Een oude foto beweegt — kijk' : (IMAGINE_NACHT_JAAR[klaar.length] || String(klaar.length)) + " oude foto's bewegen — kijk";
  return {
    sleutel: 'imagine-nacht-' + dag, soort: 'doen', titel: titel.slice(0, 90), waar: 'overal',
    waarom: "Vannacht liet de server " + (klaar.length === 1 ? 'een oude foto' : klaar.length + " oude foto's") + ' uit je MemoryLane-albums bewegen. Er is niets in Immich veranderd.',
    stappen: ['Tik op deze kaart: Imagine opent. Bovenaan staan de beelden met de titel Vannacht.',
      'Houden: open het filmpje en tik Zet in Immich. Het komt in hetzelfde album als de foto en speelt dan in de diashow van MemoryLane.',
      'Niet mooi: tik Gooi weg. De foto zelf blijft gewoon in Immich.'],
    herkomst: { module: 'imagine', handmatig: 'imagine-nacht', nacht: dag, doel: { scherm: 'imagine' } }, volgorde: 40,   // tik op de kaart = Imagine
  };
}
async function imagineNachtKaartStap(ctx) {
  if (!imagineApp || typeof imagineApp.nachtOchtend !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const dag = String(ctx && ctx.datum || appYmd(Date.now()));
  let s = imagineApp.nachtOchtend(dag);
  for (let i = 0; i < 12 && s.wacht > 0; i++) { await new Promise(function (r) { setTimeout(r, 5000); }); s = imagineApp.nachtOchtend(dag); }
  if (!s.open) return { ok: true, detail: { open: 0, mislukt: s.mislukt, wacht: s.wacht } };
  try { await appSbRpc('mk_voor_jou_zet', { p: imagineNachtKaart(dag, s) }); appStaat.vjCache = null; }
  catch (e) { logError('imagine-nacht-kaart', new Error('kaart zetten mislukt')); return { ok: false, reden: 'kaart zetten mislukt' }; }
  schrijfLog(S.nu() + ' imagine nacht kaart dag=' + dag + ' open=' + s.open);
  return { ok: true, detail: { open: s.open, mislukt: s.mislukt } };
}
// Kaart dicht zodra alle stukken van die nacht besloten zijn (Zet in Immich of Gooi weg); elke 10 min, alleen met een open nachtkaart.
async function imagineNachtSluit() {
  if (!imagineApp || typeof imagineApp.nachtStand !== 'function' || !rolPrimair()) return;
  let punten;
  try { const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: false }); punten = (j && j.punten) || []; } catch (e) { return; }
  for (const p of punten) {
    if (!p || !/^imagine-nacht-\d{4}-\d{2}-\d{2}$/.test(String(p.sleutel)) || (p.status !== 'open' && p.status !== 'later')) continue;
    const s = imagineApp.nachtStand(String(p.sleutel).slice(14));
    if (!s.besloten) continue;
    try { await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'agent', p_bewijs: 'Gehouden: ' + s.houd + ', weggegooid: ' + s.weg + '.' }); appStaat.vjCache = null; }
    catch (e) { logError('imagine-nacht-sluit', new Error('kaart sluiten mislukt')); }
  }
}
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { imagineNachtSluit().catch(function () {}); }, 10 * 60000).unref(); }
// ── einde OVIS Imagine ──
  return { appImagine, imagineInfo, imagineNachtKaartStap, imagineNachtStap };
};
