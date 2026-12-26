'use strict';
// server-delen/personeelsscherm.js — uit server.js geknipt (regels 34237–34366 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VRAGEN, SERVER_ECHT, VAULT, appSbRpc, appStuur, appTeller, appVersOk, appWeiger, berichtFout, berichtIntern, fs, logError, mkBlokVoor, path, rolPrimair, smalCf, weerSleutel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): SMAL_CF_ACCOUNT, SMAL_CF_BASIS, verlofTeam
// ── OVIS Personeelsscherm (wv2991, 13-11-2026; plan vault "01_Ontwikkeling/OVIS Personeelsscherm - plan (Fable 5.2, 13-11-2026)", ontwerp fase 0
// met Codex-review in mk-scripts/personeelsscherm/ontwerp-fase0.md) ──
// Een Raspberry Pi aan de tv in de personeelskamer haalt elke 2 minuten een door de pod getekend scherm op van personeel.socev.dev (Worker
// socev-personeel, D1 `personeel`, Access: David + het ene kastje-token met IP-eis). Logica en waarom in personeelsscherm.js; hier alleen
// D1 en de Cloudflare-API met het pod-token, de tik (elke 5 min, alleen primair), de routes en berichten aan de machinekamer.
//   GET  /app/personeelsscherm                stand + voorbeeld
//   POST /app/personeelsscherm/open           koppelvenster 15 min (geen vingerafdruk: het geeft niets prijs)
//   POST /app/personeelsscherm/koppel {code}  verse vingerafdruk (verbruikt vóór de eerste await), telefoon/meereizend (APP_BEHEER_ROUTES)
//   POST /app/personeelsscherm/intrek         idem
//   POST /app/personeelsscherm/leeg {aan}     noodknop (geen vingerafdruk: maakt alleen leeg of weer gewoon)
//   POST /app/personeelsscherm/info {id, aan} wv3020: infoscherm uit (geen vingerafdruk: haalt alleen weg) of weer aan (verse vingerafdruk;
//                                             de module laat alleen een goedgekeurd scherm binnen zijn looptijd weer toe)
//   POST /app/personeelsscherm/aanvraag {tekst} wv3020: "Nieuwe pagina over …" → één werkvoorraadrij (herkomst david), grondwet-blok ervoor
//   POST /app/personeelsscherm/medisch {id, vast} wv3154: bericht op Belangrijk vasthouden/loslaten (geen vingerafdruk: geen nieuwe tekst)
// Nooit de code, het token, een IP of html in een log, audit of fout.
const PERSONEELSSCHERM_DIR = process.env.PERSONEELSSCHERM_DIR || '/opt/data/personeelsscherm';
const PERSONEELSSCHERM_D1 = process.env.PERSONEELSSCHERM_D1_ID || '35687849-4860-47e3-b94c-2a8b37619e3a';
const personeelsscherm = (function () {
  const p = path.join(__dirname, 'personeelsscherm.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: PERSONEELSSCHERM_DIR, vault: VAULT, fout: logError,
      // wv3005 fase 1: agenda/rooster uit de tijdlijn (service_role, zoals de kalender-app), weer voor Leusden (OpenWeatherMap, sleutel uit
      // de kluis zoals weer-ochtend; de module haalt hooguit elke 2 uur), register = toestemmingenregister (alleen lezen)
      tijdlijn: function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }, 20000); },
      weer: async function () {
        const sl = await weerSleutel();
        if (!sl) throw new Error('geen weersleutel');
        const r = await fetch('https://api.openweathermap.org/data/3.0/onecall?lat=52.1&lon=5.4&units=metric&lang=nl&exclude=minutely,hourly,alerts&appid=' + encodeURIComponent(sl),
          { headers: { 'User-Agent': 'socev-personeelsscherm/1', accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (r.status !== 200) throw new Error('weer gaf HTTP ' + r.status);   // nooit de URL (sleutel) in een fout
        return r.json();
      },
      // wv3023: NOS-feed (openbaar, zonder sleutel); de module vraagt hooguit elk kwartier en alleen met de registerzin, neemt alleen kop + tijd.
      // Geen doorsturing, hooguit 2 MB, 15 s; een fout noemt alleen de status.
      nieuws: async function () {
        const r = await fetch('https://feeds.nos.nl/nosnieuwsalgemeen', { redirect: 'error', headers: { 'User-Agent': 'socev-personeelsscherm/1', accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(15000) });
        if (r.status !== 200) throw new Error('nieuws gaf HTTP ' + r.status);
        if (Number(r.headers.get('content-length') || 0) > 2 * 1024 * 1024) throw new Error('nieuws te groot');
        const delen = []; let n = 0;
        for await (const d of r.body) { n += d.length; if (n > 2 * 1024 * 1024) throw new Error('nieuws te groot'); delen.push(Buffer.from(d)); }
        return Buffer.concat(delen).toString('utf8');
      },
      // wv3154: medisch nieuws (openbare RSS van NHG, LHV en RIVM, zonder sleutel; wv4210: ook NVDA, NVvPO en Thuisarts, gemeten 27-11: 200 + rss); vaste adressen hier, de module vraagt hooguit elk uur
      // en neemt alleen kop, één à twee zinnen samenvatting en datum. Geen doorsturing, hooguit 2 MB, 15 s; een fout noemt alleen de status.
      medisch: async function (bron) {
        const url = { nhg: 'https://www.nhg.org/feed/?post_type=news', lhv: 'https://www.lhv.nl/feed/?post_type=news', rivm: 'https://www.rivm.nl/nieuws/rss.xml', nvda: 'https://www.nvda.nl/feed/', nvvpo: 'https://nvvpo.nl/feed/', thuisarts: 'https://www.thuisarts.nl/rss.xml' }[bron];
        if (!url) throw new Error('onbekende bron');
        const r = await fetch(url, { redirect: 'error', headers: { 'User-Agent': 'socev-personeelsscherm/1', accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(15000) });
        if (r.status !== 200) throw new Error('medisch gaf HTTP ' + r.status);
        if (Number(r.headers.get('content-length') || 0) > 2 * 1024 * 1024) throw new Error('medisch te groot');
        const delen = []; let n = 0;
        for await (const d of r.body) { n += d.length; if (n > 2 * 1024 * 1024) throw new Error('medisch te groot'); delen.push(Buffer.from(d)); }
        return Buffer.concat(delen).toString('utf8');
      },
      // wv5169: wie werkt er (wie-werkt.js via verlofTeam, wv5170); de module vraagt dit alleen met de eigen registerrij personeelsscherm-werk en toetst de vorm zelf
      team: function (datum) { const r = typeof S.verlofTeam === 'function' ? S.verlofTeam(datum, 1) : null; return r && Array.isArray(r.dagen) ? r.dagen[0] || null : null; },
      registerPad: '/opt/data/mk-scripts/toestemmingen.json',
      vragenPad: APP_VRAGEN,   // wv3015: infoschermen alleen met Davids Ja (kaart_hash) in de app-antwoorden; alleen lezen
      d1: async function (batch) {
        const r = await smalCf(S.SMAL_CF_BASIS + '/client/v4/accounts/' + S.SMAL_CF_ACCOUNT + '/d1/database/' + PERSONEELSSCHERM_D1 + '/query', { batch: batch });
        const ok = r.status === 200 && r.j && r.j.success === true && Array.isArray(r.j.result) && r.j.result.length === batch.length && r.j.result.every(function (x) { return x && x.success !== false; });
        if (!ok) throw new Error('D1 gaf HTTP ' + r.status);   // nooit sql of waarden in de fout
        return r.j.result.map(function (x) { return { results: Array.isArray(x.results) ? x.results : [], meta: x.meta || {} }; });
      },
      cf: async function (methode, pad, body) {
        const r = await fetch(S.SMAL_CF_BASIS + '/client/v4' + pad, { method: methode, headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
        let j = null; try { j = await r.json(); } catch (e) {}
        return { status: r.status, j: j };
      },
      // wv3020: Davids aanvraag voor een extra pagina = één werkvoorraadrij (zoals GHAWA/DocPlan), herkomst david
      werkvoorraad: async function (o) {
        const z = await appSbRpc('mk_werkvoorraad_zet', { p_label: o.label, p_prompt: mkBlokVoor(o.prompt), p_status: 'open', p_samenvatting: o.samenvatting, p_notitie: o.notitie }, 20000);
        if (!z || !z.ok || !z.id) throw new Error('werkvoorraad gaf geen rij terug');
        try { await appSbRpc('mk_werkvoorraad_herkomst', { p_id: z.id, p_herkomst: 'david' }, 20000); } catch (e) { logError('personeelsscherm-aanvraag', new Error('herkomst niet gezet')); }
        return { id: z.id, bestond: !!z.bestond };
      },
      melding: async function (sleutel, tekst) {
        const r = await berichtIntern({ kanaal: 'machinekamer', bron: 'personeelsscherm', klasse: 'normaal', tekst: tekst, sleutel: sleutel });
        if (!r || r.status !== 200) { const e = berichtFout(r); logError('personeelsscherm-melding', e); throw e; }   // wv3238
      } });
  } catch (e) { logError('personeelsscherm', new Error('laden faalde')); return null; }
})();
let personeelsschermLoopt = false;
async function personeelsschermTik() {
  if (!personeelsscherm || personeelsschermLoopt || !rolPrimair()) return;
  personeelsschermLoopt = true;
  try { await personeelsscherm.tik(); } catch (e) { logError('personeelsscherm-tik', new Error(String(e && e.message).slice(0, 80))); } finally { personeelsschermLoopt = false; }
}
if (personeelsscherm && typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setTimeout(function () { personeelsschermTik(); }, 170000).unref(); setInterval(function () { personeelsschermTik(); }, 5 * 60000).unref(); }
async function appPersoneelsscherm(req, res, a, route, d, s) {
  if (!personeelsscherm) return appWeiger(res, 404, 'Het personeelsscherm zit niet in deze versie van de pod', 'personeelsscherm ontbreekt');
  if (!appTeller('personeelsscherm', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens personeelsscherm');
  const post = route.indexOf('POST ') === 0;
  const wat = route.replace(/^(GET|POST) \/app\/personeelsscherm\/?/, '') || 'stand';
  if (post && !rolPrimair()) return appWeiger(res, 409, 'deze kant van Socev is nu passief; probeer het zo opnieuw', 'niet primair');
  if (wat === 'koppel' || wat === 'intrek') {
    if (!appTeller('personeelsscherm-sleutel', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens personeelsscherm-sleutel');
    if (!appVersOk(a, s)) { res._app.reden = 'personeelsscherm ' + wat + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;   // verbruikt vóór de eerste await (zoals Sleutelbos)
  }
  // wv4209: een mededeling op het scherm zetten (eigen tekst of een voorstel van Socev overnemen) en een bron op 'mag vanzelf' zetten = Davids knop:
  // verse vingerafdruk. Weghalen, een voorstel laten liggen en 'mag vanzelf' uitzetten niet (haalt alleen weg).
  if ((wat === 'mededeling' && !(d && (d.weg != null || (d.voorstel != null && d.laat === true)))) || (wat === 'vanzelf' && d && d.aan === true)) {   // Codex MOET 1: laat alleen mét voorstel
    if (!appTeller('personeelsscherm-sleutel', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens personeelsscherm-sleutel');
    if (!appVersOk(a, s)) { res._app.reden = 'personeelsscherm ' + wat + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
  }
  // wv4210: een eigen zin bij een bericht op Belangrijk = Davids tekst op de tv: verse vingerafdruk. Weghalen ('' of null) en 'voor wie' kiezen niet.
  if (wat === 'medisch' && d && typeof d.zin === 'string' && d.zin.trim() !== '') {   // wv4210 vingerafdruk
    if (!appTeller('personeelsscherm-sleutel', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens personeelsscherm-sleutel');
    if (!appVersOk(a, s)) { res._app.reden = 'personeelsscherm ' + wat + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
  }
  if (wat === 'info' && d && d.aan === true) {   // wv3020: weer aan = opnieuw tonen wat David goedkeurde, met verse vingerafdruk
    if (!appTeller('personeelsscherm-sleutel', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens personeelsscherm-sleutel');
    if (!appVersOk(a, s)) { res._app.reden = 'personeelsscherm ' + wat + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
  }
  if (wat === 'aanvraag' && !appTeller('personeelsscherm-aanvraag', 10, 86400000)) return appWeiger(res, 429, 'te vaak vandaag', 'grens personeelsscherm-aanvraag');
  let u;
  try { u = await personeelsscherm.app({ pad: route.replace(/^(GET|POST) /, ''), methode: post ? 'POST' : 'GET', body: post ? (d || {}) : undefined }); }
  catch (e) { logError('personeelsscherm', new Error('route ' + wat + ' faalde')); return appWeiger(res, 503, 'Het personeelsscherm is nu niet te bereiken; probeer het zo opnieuw', 'personeelsscherm fout'); }
  if (u.status === 200 && !post) res._app.stil = true; else res._app.reden = ('personeelsscherm ' + wat + ' (' + u.status + ')').slice(0, 80);   // nooit de code
  return appStuur(res, u.status, u.body);
}
function personeelsschermInfo() {
  if (!personeelsscherm) return { aan: false };
  try { return personeelsscherm.info(); } catch (e) { return { aan: true, fout: true }; }
}
// ── einde OVIS Personeelsscherm ──
  return { appPersoneelsscherm, personeelsscherm, personeelsschermInfo };
};
