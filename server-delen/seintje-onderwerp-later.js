'use strict';
// server-delen/seintje-onderwerp-later.js — uit server.js geknipt (regels 17205–17362 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PUSH_TTL_S, APP_SEINTJE_EXTRA_DOEL, APP_UIT, SS, VAULT, VV, appApparaat, appAudit, appGevoelig, appPushEndpointOk, appPushLees, appPushWijzig, appRegister, appRolOk, appSeintjeSoortNoteer, appSeintjeSoortTerug, appSha, appStaat, appStuur, appTeller, appVapid, appVapidJwt, appVraagHandeling, appWeiger, crypto, fs, logError, mlToonAan, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appLaatsteInvoer, appPushVerlopenMeld, appSeintjeItemStand, appSeintjeRust, berichtGezienDoorDavid, berichtTot7
// ── wv4740 (systeemreview K4, David Ja 9-12-2026): onderwerp en Later-knop bij een seintje uit zichzelf (seintje-onderwerp.js). ──
// Terug zonder uitrol: bestand /opt/data/seintje-onderwerp-uit = geen onderwerp en geen Later (het seintje zoals voor K4).
let SEINTJE_ONDERWERP_MOD;
const SEINTJE_ONDERWERP_UIT = '/opt/data/seintje-onderwerp-uit';
const APP_SEINTJE_LATER_MS = 60 * 60 * 1000;        // Later = over een uur nog eens (in 23–07: 07:00)
const APP_SEINTJE_LATER_GELDIG_MS = 6 * 3600 * 1000; // = APP_PUSH_TTL_S: zolang kan het seintje op het scherm staan
const APP_SEINTJE_LATER_PER_UUR = 6;
function SOW() {
  if (fs.existsSync(SEINTJE_ONDERWERP_UIT)) return null;
  if (SEINTJE_ONDERWERP_MOD === undefined) { try { SEINTJE_ONDERWERP_MOD = require(path.join(__dirname, 'seintje-onderwerp.js')); } catch (e) { logError('seintje-onderwerp', e); SEINTJE_ONDERWERP_MOD = null; } }
  return SEINTJE_ONDERWERP_MOD;
}
// Namenlijst (contacten + medewerkers, zelfde bron als docs-delen.js) alleen voor een expliciet onderwerp-veld; onleesbaar = null (fail-closed).
function seintjeNamen() {
  const O = SOW();
  if (!O) return null;
  return O.namenUitCache(function () {
    return O.bouwNamen(VAULT, function (x) { return VV().lees(x, 'utf8'); }, require(path.join(__dirname, 'docs-delen.js')).bouwNamen);
  });
}
// Bij aankomst van een bericht: onderwerp (≤ 40) en of Later mag. Later mag niet bij storing/dringend, en niet als het bericht een vraag of
// knoppen heeft met een gevoelige handeling (zelfde klasse als de vingerafdruk, wv4738). Fout = geen onderwerp, geen Later.
function seintjeOnderwerpBij(bron, klasse, soort, tekst, veld, knoppen) {
  const O = SOW();
  if (!O) return null;
  try {
    const o = O.onderwerp({ bron: bron, tekst: tekst, onderwerp: typeof veld === 'string' ? veld.slice(0, 200) : undefined }, typeof veld === 'string' && veld.trim() ? seintjeNamen() : null);
    const handeling = soort === 'vraag' || !!knoppen;
    const later = O.laterMag({ bron: bron, klasse: klasse, tekst: tekst }, function (t) { return handeling ? (appVraagHandeling(t) || appGevoelig(t)) : null; });
    return { ow: o.tekst, via: o.via, later: later };
  } catch (e) { logError('seintje-onderwerp', e); return null; }
}
// Eén eenmalig Later-token per seintje per apparaat (alleen in het geheugen; herstart = Later vervalt, het bericht staat in de app).
function appSeintjeLaterToken(apparaat, info) {
  const st = appStaat.seintjeLater || (appStaat.seintjeLater = {});
  const nu = Date.now();
  Object.keys(st).forEach(function (k) { if (nu - st[k].op > APP_SEINTJE_LATER_GELDIG_MS) delete st[k]; });
  const t = crypto.randomBytes(16).toString('hex');
  st[t] = { apparaat: apparaat, op: nu, kanaal: info.kanaal || null, soort: info.soort, ow: info.ow, doel: info.doel || undefined, items: info.items || undefined };
  return t;
}
function appSeintjeLaterTijd(nu) {
  const t = nu + APP_SEINTJE_LATER_MS;
  const u = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t)));
  if (u >= 23 || u < 7) return nu + S.berichtTot7(nu);
  return t;
}
// POST /app/seintje-later (alleen apparaatcookie, zoals de stand: de service worker heeft geen sessie). Verandert niets aan een kaart of
// bericht: plant één herhaalseintje (zelfde onderwerp) dat alleen komt als David intussen niets in de app deed en het kanaal niet zag.
function appSeintjeLater(req, res, reg, d) {
  res._app.stil = true;
  const a = appApparaat(req, reg);
  if (!a) return appWeiger(res, 401, 'onbekend apparaat', 'seintje-later apparaat');
  res._app.apparaat = a.id;
  const tl = 'seintje-later:' + a.id;
  if (!appStaat.tellers[tl]) appStaat.tellers[tl] = [];
  if (!appTeller(tl, APP_SEINTJE_LATER_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens seintje-later');
  const tok = String((d && d.t) || '');
  const st = appStaat.seintjeLater || {};
  const x = /^[a-f0-9]{32}$/.test(tok) && Object.hasOwn(st, tok) ? st[tok] : null;
  if (!x || x.apparaat !== a.id || Date.now() - x.op > APP_SEINTJE_LATER_GELDIG_MS) return appWeiger(res, 404, 'dit seintje kan niet meer op later', 'seintje-later token');
  delete st[tok];   // eenmalig
  const nu = Date.now(), om = appSeintjeLaterTijd(nu);
  const tm = setTimeout(function () {
    if (fs.existsSync(APP_UIT)) return;
    let gezien = S.appLaatsteInvoer() > nu;
    if (!gezien && x.kanaal) { try { gezien = S.berichtGezienDoorDavid(x.kanaal, nu); } catch (e) {} }
    if (!gezien && x.items) { try { gezien = !x.items.some(function (it) { return S.appSeintjeItemStand(a.id, x.soort, Object.assign({ op: x.op }, it), true) === 'leeft'; }); } catch (e) { logError('seintje-soort', e); } }   // wv5086: intussen beantwoord of gezien
    if (gezien) { appAudit({ route: 'push-stil', m: 'POST', status: 0, apparaat: a.id, reden: 'later gezien' }); return; }
    appPushStuur(a.id, 'later ' + String(x.kanaal || x.soort || '').slice(0, 30), null, { soort: x.soort, onderwerp: x.ow, later: { kanaal: x.kanaal }, doel: x.doel, items: x.items })
      .catch(function (e) { logError('app-push', e); });
  }, Math.max(1000, om - nu));
  if (tm && tm.unref) tm.unref();
  appAudit({ route: 'seintje-later', m: 'POST', status: 200, apparaat: a.id, reden: 'later ' + new Date(om).toISOString().slice(11, 16) + 'Z' });
  return appStuur(res, 200, { ok: true, om: new Date(om).toISOString() });
}
// Eén seintje naar één apparaat. Alleen naar een actief apparaat uit het register, nooit tijdens een noodstop.
// wv804 (ontwerp § 5): poets = {voor: iso}: een lege push (TTL 600, Urgency low, Topic socev) die een nog niet bezorgd echt seintje
// bij de pushdienst vervangt; de SW vraagt de stand en vervangt de melding. Schrijft laatst/laatst_per niet, wel s.poets.
// wv5086: een poets haalt nu ook één soort weg terwijl er nog iets anders openstaat. Hij kan dus een echt seintje vervangen dat nog niet
// bezorgd is (poets.onbezorgd): daarom dezelfde TTL als een echt seintje, en dan ook dezelfde urgentie.
// wv3680: extra = { doel } (alleen een vaste naam uit APP_SEINTJE_EXTRA_DOEL): waar een tik op dit seintje landt, naast het kanaal in reden.
// wv4121: extra.soort (vraag|antwoord|machinekamer|storing): wat het vergrendelscherm noemt; de push zelf blijft leeg.
async function appPushStuur(id, reden, poets, extra) {
  if (fs.existsSync(APP_UIT)) return { ok: false, reden: 'app staat uit' };
  let a = null;
  try { a = appRegister().apparaten.find(function (x) { return x.id === id; }); } catch (e) { return { ok: false, reden: 'register onleesbaar' }; }
  let sub;
  try { sub = appPushLees().apparaten[id]; } catch (e) { logError('app-push', e); return { ok: false, reden: 'push.json onleesbaar' }; }
  if (!sub) return { ok: false, reden: 'geen abonnement' };
  // wv2306: in de toonmodus geen seintjes naar dit apparaat (een seintje kan een titel tonen); ze staan daarna gewoon in de app
  if (reden !== 'poets' && mlToonAan(id)) return { ok: false, reden: 'toonmodus' };
  if (!a || !a.actief) {
    try { appPushWijzig(function (p) { delete p.apparaten[id]; }); } catch (e) { logError('app-push', e); }
    return { ok: false, reden: 'apparaat niet (meer) actief' };
  }
  if (sub.verlopen || !sub.endpoint) return { ok: false, reden: 'geen abonnement' };   // wv414: verlopen, wacht op de app
  if (!appPushEndpointOk(sub.endpoint)) return { ok: false, reden: 'onbekende pushdienst' };
  const v = await appVapid();
  if (!v) return { ok: false, reden: 'geen pushsleutel' };
  // Abonnement hoort bij een andere VAPID-sleutel (vervangen via het sleutelportaal): de pushdienst zou 403 geven.
  // Niet versturen; de app vraagt om seintjes opnieuw aan te zetten (Fable-review wv100 B6).
  if (sub.sleutel && sub.sleutel !== appSha(v.publiek).slice(0, 16)) return { ok: false, reden: 'sleutel vervangen; zet seintjes opnieuw aan' };
  let status = 0;
  // wv804 (ontwerp § 4, K5): onderweg vóór de fetch (de SW kan de stand vragen voordat de pod het antwoord van de pushdienst
  // verwerkt); overleeft geen herstart (restrisico, gedocumenteerd). Een poets telt niet als onderweg.
  const po = appStaat.pushOnderweg || (appStaat.pushOnderweg = {});
  if (!poets) po[id] = (po[id] || 0) + 1;
  const soort = !poets && extra && SS() && SS().geldig(extra.soort) ? extra.soort : undefined;   // wv4121
  // wv4740 (K4): onderwerp en Later-token alleen bij een seintje uit zichzelf (extra.onderwerp); een antwoord op Davids vraag noteert zonder
  let genoteerd = 0;
  if (reden === 'proef') { try { appPushWijzig(function (p) { const x = p.apparaten[id]; if (x) x.proef = Date.now(); }); } catch (e) { logError('app-push', e); } }   // wv5086: het proefseintje zegt dat het een proef is
  // wv5086: waar het over gaat (job of bericht, vraag, reden, doel): zo kan precies dit seintje weer weg, en weet een tik waar hij heen moet
  const items = (extra && Array.isArray(extra.items) && extra.items.length ? extra.items : [{}]).map(function (x) { return { id: x.id, v: x.v, r: String(reden || '').slice(0, 60), d: extra && extra.doel || undefined }; });
  if (soort) {
    const ow = SOW() && extra && typeof extra.onderwerp === 'string' && extra.onderwerp ? extra.onderwerp.slice(0, 41) : null;
    genoteerd = appSeintjeSoortNoteer(id, soort, ow ? { ow: ow, later: extra.later ? appSeintjeLaterToken(id, { kanaal: extra.later.kanaal, soort: soort, ow: ow, doel: extra.doel, items: extra.items }) : undefined, items: items } : { items: items });
  }
  try {
    // meldingen: kort houdbaar en niet dringend, zodat een telefoon die offline was niet na 22:00 alsnog zoemt (K6)
    const meld = reden === 'meldingen';
    const r = await fetch(sub.endpoint, { method: 'POST', body: '', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { TTL: String(meld ? 3600 : APP_PUSH_TTL_S), Urgency: poets && !poets.onbezorgd ? 'normal' : meld ? 'normal' : 'high', Topic: 'socev', Authorization: 'vapid t=' + appVapidJwt(v, new URL(sub.endpoint).origin) + ', k=' + v.publiek } });
    status = r.status;
    try { await r.text(); } catch (e) {}
  } catch (e) { logError('app-push', { name: e && e.name, code: e && e.cause && e.cause.code }); }
  const ok = status >= 200 && status < 300;
  if (genoteerd && status >= 400) appSeintjeSoortTerug(id, soort, genoteerd);   // wv5086
  const kanaalVan = /^antwoord ([a-z-]+)$/.exec(String(reden || ''));
  // 404/410: het abonnement bestaat niet meer bij de pushdienst (browser opnieuw ingesteld, rechten ingetrokken, of de
  // pushdienst liet het verlopen: Pixel 9-10, wv282). wv414: niet meer spoorloos weghalen maar als verlopen bewaren (zonder
  // endpoint); de app ziet dat na de volgende ontgrendeling en abonneert dan vanzelf opnieuw. Plus één kaart in Meldingen.
  const weg = status === 404 || status === 410;
  // 401/403: de pushdienst kent onze sleutel niet (vervangen via het sleutelportaal?) -> hooguit eens per 10 min opnieuw uit de kluis
  if ((status === 401 || status === 403) && Date.now() - (v.op || 0) > 10 * 60000) appStaat.vapid = null;
  try {
    appPushWijzig(function (p) {
      const s = p.apparaten[id];
      if (!s || s.endpoint !== sub.endpoint) return;
      const nu = new Date().toISOString();
      if (poets) s.poets = { op: nu, voor: poets.voor, status: status };   // wv804 (ontwerp § 5)
      else s.laatst = { op: nu, status: status, reden: String(reden || '').slice(0, 30), doel: extra && Object.hasOwn(APP_SEINTJE_EXTRA_DOEL, String(extra.doel)) ? extra.doel : undefined, soort: soort };   // wv3680; wv4121 soort   // 30: 'antwoord machinekamer' is 21 (seintje -> tab, wv137)
      // wv804 Fable B1/M2: per kanaal het laatste bezorgde (2xx) seintje; een mislukte push overschrijft niets
      if (!poets && ok && kanaalVan) (s.laatst_per = s.laatst_per || {})[kanaalVan[1]] = { op: nu };
      if (weg) { s.endpoint = null; s.verlopen = nu; S.appPushVerlopenMeld(p, id, a.naam, nu, status); }
    });
  } catch (e) { logError('app-push', e); }
  if (!poets) { if (--po[id] <= 0) delete po[id]; }
  appAudit({ route: 'push', m: 'POST', status: status, apparaat: id, reden: (poets ? 'poets' : String(reden || '').slice(0, 40)) + (weg ? ' (abonnement verlopen, bewaard)' : ''), soort: poets ? poets.soorten : soort });   // wv4121: soort = verzendlog per soort
  return { ok: ok, status: status, reden: ok ? 'verstuurd' : weg ? 'abonnement verlopen' : status ? 'pushdienst gaf ' + status : 'pushdienst niet bereikbaar' };
}
async function appPushAlle(soort, reden, filter, extra) {
  if (!(await appRolOk())) return [];   // alleen de actieve kant (uitwijk) geeft seintjes (Fable-review wv100 B7)
  let p;
  try { p = appPushLees(); } catch (e) { logError('app-push', e); return []; }
  const ids = Object.keys(p.apparaten).filter(function (id) { return !p.apparaten[id].verlopen && (p.apparaten[id].soorten || []).indexOf(soort) >= 0 && (!filter || filter(id)); });
  const uit = [];
  let rust = 0;
  for (const id of ids) {
    // wv4702 (A4): rust — het vorige seintje ligt nog onbeantwoord op dit scherm; niet nog eens zoemen (het staat gewoon in de app)
    if (S.appSeintjeRust(p.apparaten[id], extra)) { rust++; appAudit({ route: 'push-stil', m: 'POST', status: 0, apparaat: id, reden: 'rust ' + String(reden || '').slice(0, 34), soort: extra && extra.soort }); continue; }
    uit.push(await appPushStuur(id, reden, null, extra));
  }
  if (rust) uit.rust = rust;
  return uit;
}
  return { SOW, appPushAlle, appPushStuur, appSeintjeLater, seintjeOnderwerpBij };
};
