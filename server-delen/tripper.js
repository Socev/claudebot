'use strict';
// server-delen/tripper.js — uit server.js geknipt (regels 32050–32125 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appAgendaApi, appStaat, appStuur, appTeller, appWeiger, fs, logError, memorylaneDelen, path } = S;
// ── OVIS Tripper (wv2136, 1-11-2026; idee 24, ontwerp vault "01_Ontwikkeling/OVIS Tripper - reizen in beeld, samen met MemoryLane
// (ontwerp 31-10-2026).md" § 4.2) ──
// Je reizen als lijst met filter in de Socev-app. Geen eigen opslag: reizen.js leest bij elke vraag de reispagina's in 20_Prive/Reizen,
// met dezelfde functie als MemoryLane (§ 2 afspraak 1). Hier alleen de twee leesroutes achter de app-sessie:
//   GET /app/tripper/lijst      alle reizen (komend eerst), per reis titel, periode, dagen, soort, namen, beschrijving, MemoryLane-koppeling
//                               sinds wv2453 ook uit_fotos: de reizen uit je foto's (MemoryLane-fotoalbums met categorie Reizen, zonder reispagina)
//   GET /app/tripper/reis/<id>  één reis met de paginatekst; id = 12 hex van sha256(vaultpad), reizen.js zoekt het pad zelf op (nooit een pad uit de vraag)
//                               sinds T2 (wv2152) ook vervoer (ook in de lijst), verblijf, plekken en kosten (alleen met bron) uit de vaste kop
//                               sinds T3 (wv2163) ook kaart {punten, lijn, verblijf_zonder_plek} (verblijf op plaatsnaam aan een plek, geen geocoder);
//                               de lijst heeft per reis punt {lat, lon} voor de overzichtskaart. Foto's: de app gebruikt /app/memorylane/h/<hid>/fotos.
// De koppeling met MemoryLane (hid, aantal opgenomen stukken, album als status/aantal) komt uit memorylane-delen.js; Tripper maakt geen
// herinnering of album. Alleen lezen; niets naar buiten of naar een taalmodel. Audit: de lijst stil, een reis als "tripper reis <id> <status>"
// (geen titel of pad). /health.tripper: alleen aantallen van de laatste lijst. Ontbreekt reizen.js in de release: 404 en aan=false.
const tripper = (function () {
  const p = path.join(__dirname, 'reizen.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ vault: VAULT, vv: VV(),
      koppel: function (rel) { return memorylaneDelen && typeof memorylaneDelen.reisKoppeling === 'function' ? memorylaneDelen.reisKoppeling(rel) : null; },
      // wv2453: de reizen uit je foto's (Google-fotoalbums met categorie Reizen in MemoryLane), alleen lezen
      fotoreizen: function () { return memorylaneDelen && typeof memorylaneDelen.fotoReizen === 'function' ? memorylaneDelen.fotoReizen() : []; } });
  } catch (e) { logError('tripper', e); return null; }
})();
function tripperInfo() { if (!tripper) return { aan: false }; try { return tripper.info(); } catch (e) { return { aan: true, fout: true }; } }
// ── wv4334 (besluitenpagina nr 197 = 2C97, David Ja 25-11-2026 22:27): een boekingsbevestiging in Davids Gmail komt vanzelf als verwijzing bij
// de komende reis. Logica, waarom en grenzen in reis-boekingen.js (ontwerp + Codex-review mk-scripts/wv4334). Nachtketenstap tripper-boekingen
// 04:30: lees-luik (mail_zoeken/mail_lezen, alleen lezen), schrijft alleen het eigen blok "## Boekingen (Socev)" van een komende reispagina.
// Schakelaar scripts-staat/tripper-boekingen/aan.json: weg = niets, {"schrijven": false} = droge run, {"schrijven": true} = schrijven.
// Geen melding, geen kaart (Tripper toont het blok); de keten meldt pas na drie nachten op rij met een fout.
const TRIPPER_BOEKINGEN_DIR = '/opt/data/scripts-staat/tripper-boekingen';
const tripperBoekingen = (function () {
  const p = path.join(__dirname, 'reis-boekingen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ vault: VAULT, vv: VV(), staatDir: TRIPPER_BOEKINGEN_DIR, luik: function (body) { return appAgendaApi(body, { timeoutMs: 60000 }); } }); }
  catch (e) { logError('tripper-boekingen', e); return null; }
})();
async function tripperBoekingenStap() {
  if (!tripperBoekingen) return { ok: true, al_gedaan: true, detail: { niet_aanwezig: true } };
  if (!tripperBoekingen.aan()) return { ok: true, al_gedaan: true, detail: { uit: true } };
  let r;
  try { r = await tripperBoekingen.ronde({}); } catch (e) { return { ok: false, reden: String((e && e.message) || e).slice(0, 120) }; }
  const gezet = Object.values(r.per_reis || {}).reduce((n, x) => n + (Number(x.nieuw) || 0), 0);
  const d = { droog: r.droog, reizen: r.reizen, luikvragen: r.luikvragen, kandidaten: r.kandidaten, gezet: gezet, al: r.al, geen: r.geen, twijfel: r.twijfel, uitgesteld: r.uitgesteld, fouten: (r.fouten || []).length };
  if ((r.fout_nachten || 0) >= 3) return { ok: false, reden: 'drie nachten op rij een fout: ' + String((r.fouten || [])[0] || '').slice(0, 80), detail: d };
  return { ok: true, detail: d };
}
appStaat.tellers.tripper = [];
async function appTripper(req, res, a, route) {
  if (!tripper) return appWeiger(res, 404, 'Tripper zit niet in deze versie van de pod', 'tripper ontbreekt');
  if (!appTeller('tripper', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens tripper');
  let u, m = null;
  try {
    if (route === 'GET /app/tripper/lijst') u = tripper.lijst();
    else if ((m = /^GET \/app\/tripper\/reis\/([^/]*)$/.exec(route))) u = tripper.reis(m[1]);   // reizen.js toetst de id zelf (12 hex, anders 400)
    else u = { status: 404, body: { ok: false, fout: 'onbekend' } };
  } catch (e) { logError('tripper', e); return appWeiger(res, 503, 'Tripper kon de reizen nu niet lezen; probeer het zo opnieuw', 'tripper fout'); }
  if (route === 'GET /app/tripper/lijst' && u.status === 200) res._app.stil = true;
  else res._app.reden = 'tripper ' + (m ? 'reis ' + (/^[0-9a-f]{12}$/.test(m[1]) ? m[1] : 'ongeldig') : 'onbekend') + ' ' + u.status;
  return appStuur(res, u.status, u.body);
}
// wv4174 (besluitenpagina nr 200 = 2C100 e, David Ja met vingerafdruk 25-11-2026 22:27; ontwerp mk-scripts/wv4174/ontwerp.md, Codex GO-MET-WIJZIGINGEN):
// Tripper schrijft voor het eerst, en alleen in het blok Nog te regelen van een komende reis. POST /app/tripper/regelen
// { reis, actie: 'vink', nr, regel, klaar, versie } of { reis, actie: 'erbij', tekst }; reizen.js regelen doet het (vault-veilig wijzig onder de
// mapgrendel, versie van het blok, alles buiten die ene regel byte-gelijk). Hooguit 120 per uur. Audit: alleen id, handeling en status (geen tekst).
appStaat.tellers['tripper-regelen'] = [];
async function appTripperRegelen(req, res, a, d) {
  if (!tripper || typeof tripper.regelen !== 'function') return appWeiger(res, 404, 'Tripper zit niet in deze versie van de pod', 'tripper ontbreekt');
  const id = /^[0-9a-f]{12}$/.test(String(d.reis || '')) ? String(d.reis) : 'ongeldig';
  const actie = d.actie === 'vink' || d.actie === 'erbij' ? d.actie : 'onbekend';
  if (!appTeller('tripper-regelen', 120, 3600000)) return appWeiger(res, 429, 'te vaak gewijzigd dit uur', 'grens tripper-regelen');
  let u;
  try { u = tripper.regelen(String(d.reis || ''), d); } catch (e) { logError('tripper-regelen', new Error((e && e.code) || 'schrijven faalde')); return appWeiger(res, 503, 'Tripper kon de reispagina nu niet bijwerken; probeer het zo opnieuw', 'tripper regelen fout'); }
  res._app.reden = 'tripper regelen ' + id + ' ' + actie + ' ' + u.status + (u.body && u.body.geschreven ? ' geschreven' : '');
  return appStuur(res, u.status, u.body);
}
// ── einde OVIS Tripper ──
  return { appTripper, appTripperRegelen, tripper, tripperBoekingenStap, tripperInfo };
};
