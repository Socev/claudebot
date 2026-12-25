'use strict';
// server-delen/app-routes.js — uit server.js geknipt (regels 6613–6734 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CODE_INTERVAL_MS, APP_CODE_MS, APP_CODE_PER_DAG, APP_CODE_POGINGEN, APP_DATA, APP_STAAT, appApparaat, appBeschrijf, appBindingCheck, appBindingModus, appBindingTekst, appGelijk, appKopieSleutel, appKoppelOpen, appLeesStreng, appSchrijfJson, appSessie, appSha, appStaat, appStuur, appTelegram, appWebauthn, appWeiger, crypto, logError, ovisBoxRij, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): HERINNERINGEN_DIR, appAanvraagMogelijk, appAanvraagUit, appAanvraagVan, appHerstelActief
// ── routes ──
// wv2306 (MemoryLane R3, § 13.2): toonmodus per apparaat (blijft aan na herladen, slot of herstart van app en pod). Op schijf alleen
// apparaat-id → tijd van aanzetten; geen inhoud. Geen bestand = niemand in de toonmodus.
// A04 (Fable-review 19-11, memorylane § 12): een onleesbaar of kapot bestand = DICHT: dan staat elk apparaat in de toonmodus (alleen de
// toonroutes, geen seintjes), want een meekijker mag nooit de volle app zien. Bewust: ook David zelf zit er dan in tot het bestand hersteld is
// (repareren of weghalen; de pod leest het elke minuut opnieuw). Zetten weigert dan (anders overschrijft één apparaat de lijst van de rest).
// Eén logregel per poging en één box-rij per proces.
// Pad naast de herinneringen (0700); HERINNERINGEN_DIR staat verderop in dit bestand, dus pas bij gebruik opgezocht (in een vm-knipsel zonder
// dat deel: de app-data van de toets).
function mlToonPad() { let d = null; try { d = S.HERINNERINGEN_DIR; } catch (e) { d = null; } return path.join(d || APP_DATA, 'toonmodus.json'); }
const ML_TOON_ROUTES = [/^GET \/app\/memorylane\/(lijst|toon)$/, /^POST \/app\/memorylane\/toon$/, /^GET \/app\/memorylane\/h\/h[0-9a-f]{16}(\/fotos|\/audio\/[1-9][0-9]?)?$/,
  /^GET \/app\/memorylane\/v\/[0-9a-f-]{36}(\/[1-9][0-9]{0,2})?$/,   // wv2938: video (stand, stukken)
  /^GET \/app\/memorylane\/f\/[0-9a-f-]{36}\/(k|g)$/, /^GET \/app\/memorylane\/h\/h[0-9a-f]{16}\/gevel\/k$/, /^POST \/app\/aanwezig$/];   // wv2314: gevel
let mlToon = null, mlToonKapotTot = 0, mlToonGemeld = false;
function mlToonLees() {
  if (mlToon) return mlToon;
  if (Date.now() < mlToonKapotTot) return null;
  try {
    const j = appLeesStreng(mlToonPad(), null);
    if (j === null) mlToon = { apparaten: {} };
    else if (j.apparaten && typeof j.apparaten === 'object' && !Array.isArray(j.apparaten)) mlToon = j;
    else throw new Error('kapot: toonmodus.json zonder lijst apparaten');
  } catch (e) {
    mlToonKapotTot = Date.now() + 60000;
    const waarom = e && e.name === 'SyntaxError' ? 'geen geldige JSON' : String(e && e.message || e).slice(0, 80);   // nooit een stuk van de inhoud
    logError('ml-toon', new Error('toonmodus.json onleesbaar, toonmodus overal aan: ' + waarom));
    if (!mlToonGemeld) { mlToonGemeld = true; try {
      ovisBoxRij('\n## [direct] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — MemoryLane-toonmodus overal aan: toonmodus.json onleesbaar (automatisch, A04)\n' +
        '- status: open\n- van: pod server.js (mlToonLees, hooguit 1× per proces)\n- gemeten: ' + waarom.replace(/[\r\n`]/g, ' ') + '\n' +
        '- gevolg als er niets gebeurt: elk apparaat (ook Davids eigen app) ziet alleen MemoryLane en krijgt geen seintjes.\n' +
        '- voorstel: toonmodus.json naast de herinneringen herstellen of weghalen (weg = niemand in de toonmodus); de pod leest het binnen een minuut opnieuw.\n');
    } catch (e2) { /* alleen een seintje */ } }
    return null;
  }
  return mlToon;
}
function mlToonAan(id) { const t = mlToonLees(); return !!id && (t === null || Object.prototype.hasOwnProperty.call(t.apparaten, id)); }
function mlToonZet(id, aan) {
  const t = mlToonLees();
  if (t === null) return false;   // A04: kapot bestand = niet overschrijven (de route geeft 503)
  const oud = Object.assign({}, t.apparaten);
  if (aan) t.apparaten[id] = new Date().toISOString(); else delete t.apparaten[id];
  try { appSchrijfJson(mlToonPad(), t); return true; } catch (e) { logError('ml-toon', e); t.apparaten = oud; return false; }
}
async function appStatus(req, res, reg, lichaam) {
  const a = appApparaat(req, reg);
  let s = a ? appSessie(req, a, false) : null;
  // wv316: met een sessie ook de apparaatsleutel. In 'afdwingen' telt een sessie zonder geldige handtekening als geen sessie
  // (de app vraagt dan meteen de vingerafdruk); bij klok/herhaling tekent de app eerst één keer opnieuw (veld binding).
  let bu = null;
  if (s) {
    res._app.apparaat = a.id;
    bu = appBindingCheck(req, s, lichaam || '-');
    res._app.binding = appBindingTekst(bu); res._app.bindingTel = true; res._app.bindingExtra = bu;
    if (bu.u !== 'ok' && appBindingModus().modus === 'afdwingen') s = null;
  }
  const k = a ? null : S.appAanvraagVan(req);
  appStuur(res, 200, { ok: true, koppelen_open: appKoppelOpen(reg), aanvraag_mogelijk: S.appAanvraagMogelijk(reg),
    aanvraag: k ? S.appAanvraagUit(k) : null, apparaat: a ? { id: a.id, naam: a.naam, soort: a.soort, vaste_plek: a.vaste_plek || null, goedkeurder: a.goedkeurder === true } : null,
    herstelcode_nodig: appKoppelOpen(reg) && S.appHerstelActief(reg),   // wv135: veld naast de koppelcode (alleen telefoon)
    sessie: !!s, sessie_tot: s ? new Date(s.tot).toISOString() : null, passkey_klaar: !!appWebauthn(),
    kopie: s ? appKopieSleutel(req.headers['x-app-sessie']) : null,   // wv5100
    sessie_rest_s: s ? Math.max(0, Math.floor((s.tot - Date.now()) / 1000)) : null,   // wv205: resttijd, los van de klok van het apparaat
    binding: bu && bu.u !== 'ok' ? (bu.u === 'fout' ? bu.r : 'ontbreekt') : null,
    toon: !!(a && mlToonAan(a.id)) });   // wv2306: MemoryLane-toonmodus op dit apparaat (de app opent dan alleen MemoryLane)
}

// Let op (wv316): dit is de binding van het KOPPELCOOKIE aan een koppelpoging. De apparaatsleutel van een sessie heet
// s.binding / appBindingCheck / auditveld 'binding' (§ 4.4f); in verzoeken d.apparaatsleutel.
function appBindingOk(req, k) {
  const b = String(req.headers['x-app-koppel'] || '');
  return !!k && /^[a-f0-9]{64}$/.test(b) && appGelijk(appSha(b), k.binding);
}
function appNaam(d, req) { return String(d.naam || '').replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim().slice(0, 40) || appBeschrijf(req); }
// Dag- en minuutgrens voor alles wat een Telegram-bericht kost (codes, aanvragen); op schijf, kapot = dicht.
function appTijdslot(res, veld, perDag) {
  const nu = Date.now();
  const st = appLeesStreng(APP_STAAT, {});
  const tijden = (Array.isArray(st[veld]) ? st[veld] : []).filter(function (t) { return nu - t < 86400000; });
  const laatste = tijden[tijden.length - 1] || 0;
  if (nu - laatste < APP_CODE_INTERVAL_MS) { appWeiger(res, 429, 'er is net een bericht verstuurd; wacht een minuut', 'binnen de minuut'); return false; }
  if (tijden.length >= perDag) { appWeiger(res, 429, 'te veel pogingen vandaag; vraag de machinekamer', 'dagGrens'); return false; }
  tijden.push(nu);
  st[veld] = tijden;
  try { appSchrijfJson(APP_STAAT, st); } catch (e) { logError('app-staat', e); appWeiger(res, 500, 'opslag', 'staat niet schrijfbaar'); return false; }
  return true;
}

async function appKoppelCode(req, res, reg) {
  if (!appKoppelOpen(reg)) return appWeiger(res, 403, 'koppelen dicht', 'route dicht');
  // Zolang een code nog geldig is, krijgt alleen dezelfde browser een nieuwe: een ander kan Davids poging niet
  // overschrijven (Fable-review 7-10 #6).
  const lopend = appStaat.koppel;
  if (lopend && Date.now() < lopend.tot && !appBindingOk(req, lopend))
    return appWeiger(res, 409, 'er loopt al een koppeling vanuit een andere browser; wacht ' + Math.ceil((lopend.tot - Date.now()) / 60000) + ' min', 'koppeling loopt');
  if (!appTijdslot(res, 'code_tijden', APP_CODE_PER_DAG)) return;   // kapotte staat gooit hier (fail-closed)
  const nu = Date.now();
  const code = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
  const binding = crypto.randomBytes(32).toString('hex');
  const zout = crypto.randomBytes(16).toString('hex');
  appStaat.koppel = { binding: appSha(binding), code: appSha(zout + code), zout: zout, tot: nu + APP_CODE_MS, pogingen: 0, geverifieerd: false };
  const wat = appBeschrijf(req);
  const ok = await appTelegram('Socev-app: koppelcode ' + code + ' voor je EERSTE apparaat (10 min geldig, alleen in de browser die hem vroeg: ' + wat + '). Niet zelf aangevraagd? Niet invullen en meld het de machinekamer.');
  if (!ok) { appStaat.koppel = null; return appWeiger(res, 502, 'de code kon niet via Telegram worden verstuurd; probeer het over een minuut opnieuw', 'telegram'); }
  res._app.reden = 'verstuurd (' + wat + ')';
  appStuur(res, 200, { ok: true, verstuurd: true, geldig_min: APP_CODE_MS / 60000 }, { koppel: { w: binding, s: APP_CODE_MS / 1000 } });
}

// Gebonden aan de browser (koppelcookie), max 5 pogingen. Alleen een fout van de JUISTE browser telt: een vreemde browser
// kan de code toch niet gebruiken en mag Davids poging dus ook niet opmaken (Fable-review 7-10 #6).
function appKoppelCheck(req, res, metCode, d) {
  const k = appStaat.koppel;
  if (!k || Date.now() > k.tot) { appStaat.koppel = null; appWeiger(res, 403, 'geen geldige code; vraag een nieuwe aan', 'geen code'); return null; }
  if (!appBindingOk(req, k)) { appWeiger(res, 403, 'deze code hoort bij een andere browser', 'andere browser'); return null; }
  const codeOk = !metCode || (/^[0-9]{8}$/.test(String(d.code || '')) && appGelijk(appSha(k.zout + String(d.code)), k.code));
  if (codeOk && (metCode || k.geverifieerd)) return k;
  k.pogingen++;
  const over = APP_CODE_POGINGEN - k.pogingen;
  if (over <= 0) appStaat.koppel = null;
  appWeiger(res, 403, over > 0 ? 'code klopt niet; nog ' + over + ' poging(en)' : 'code ongeldig gemaakt na te veel pogingen; vraag een nieuwe aan',
    metCode ? 'code fout' : 'niet geverifieerd');
  return null;
}
  return { ML_TOON_ROUTES, appBindingOk, appKoppelCheck, appKoppelCode, appNaam, appStatus, appTijdslot, mlToonAan, mlToonZet };
};
