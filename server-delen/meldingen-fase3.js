'use strict';
// server-delen/meldingen-fase3.js — uit server.js geknipt (regels 17619–17923 van 731f72b) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_MELD_DAGEN, APP_PUSH_MELD_MS, APP_PUSH_MELD_TIK_MS, APP_PUSH_PER_UUR, APP_PUSH_PROEF_PER_UUR, APP_UIT, appApparaat, appDagKlok, appGoedkeurder, appLeesStreng, appMeldKaartenOpen, appMeldingen, appNoodApparaat, appPushEndpointOk, appPushLees, appPushStuur, appPushWijzig, appRegister, appRolOk, appSchrijfJson, appSeintjeSoortHaal, appSha, appSlot, appStaat, appStuur, appTeller, appVapid, appWeiger, fs, logError, path, vjGroep } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_VRAAG_GELDIG_MS, SS, appAgendaKnoppen, appAntwoord, appGezien, appVragen, berichtGezienDoorDavid, berichtNieuwLaatst, jobs
// ── wv804: één meldingenkanaal fase 3 (bouwplan § 4.2–4.4, ontwerp § 2–5, Fable-review § 11) ──
// Alleen-Pixel (ontwerp § 3): een antwoord-seintje gaat naar de goedkeurder, of naar een apparaat met soort zoem in push.json.
function appPushMag(id, reg, s) {
  try { const r = reg || appRegister(), g = appGoedkeurder(r); if (g && g.id === id) return true; if (appNoodApparaat(r, { id: id })) return true; } catch (e) {}   // wv2554: het noodapparaat ook
  try { if (s === undefined) s = appPushLees().apparaten[id]; } catch (e) { return false; }
  return !!s && (s.soorten || []).indexOf('zoem') >= 0;
}
// gezien-david.json (ontwerp § 2): {versie, tabs: {tab: iso}, punten: {id: iso}, bron: {tab: apparaat}}; geen inhoud. Kapot: null +
// logError (niet stil); dan wordt er ook niet geschreven (geen overschrijven).
const APP_GEZIEN_DAVID = path.join(APP_DATA, 'gezien-david.json');
const APP_GEZIEN_DAVID_PUNTEN_MAX = 1000;   // wv2245: Te lezen (t:<job>) erbij, ± 17 per dag × 14 dagen
const APP_GEZIEN_DAVID_PUNT_MS = 14 * 86400000;
const APP_GEZIEN_PUNT_RE = /^[a-z0-9:_-]{1,80}$/;
const APP_DAVID_AANWEZIG_MS = 130 * 1000;   // wv804 Fable M6: door_david van een ander apparaat alleen met aanwezig < 130 s
const APP_GEZIEN_WACHT_MS = 10 * 1000;      // ... anders 10 s in de wacht op een aanwezig, daarna vervalt het
const APP_SEINTJE_STAND_PER_UUR = 60;
const APP_POETS_MS = 2 * 60 * 1000;
function appGezienDavid() {
  try {
    const g = appLeesStreng(APP_GEZIEN_DAVID, {});
    return { versie: 1, tabs: g.tabs && typeof g.tabs === 'object' ? g.tabs : {}, punten: g.punten && typeof g.punten === 'object' ? g.punten : {}, bron: g.bron && typeof g.bron === 'object' ? g.bron : {},
      laatst: typeof g.laatst === 'string' && Number.isFinite(Date.parse(g.laatst)) ? g.laatst : undefined };   // wv4702: laatst = wanneer David voor het laatst iets nieuws in Voor jou zag
  } catch (e) { logError('gezien-david', e); return null; }
}
function appGezienDavidZet(a, tab, t, punten) {
  const g = appGezienDavid();
  if (!g) return false;
  const iso = new Date(t).toISOString();
  if (tab === 'vandaag') (punten || []).forEach(function (p) { g.punten[p] = iso; });
  if (tab === 'vandaag' && (punten || []).length && !(Date.parse(g.laatst || '') >= t)) g.laatst = iso;   // wv4702 (A4): "niets nieuws sinds …" (blijft na het opruimen van punten)
  else if (!g.tabs[tab] || Date.parse(g.tabs[tab]) < t) g.tabs[tab] = iso;   // nooit terug
  g.bron[tab] = a.id;
  const grens = Date.now() - APP_GEZIEN_DAVID_PUNT_MS;
  // wv946 (Fable #3): een k:-sleutel (kaart) vervalt niet na 14 dagen: een kaart die langer open staat, zou anders weer als nieuw
  // tellen; appMoetGezienOpruim haalt hem weg zodra de kaart niet meer wacht. Moet iets (v:/a:/d:, < 72 u) vervalt wel.
  const pk = Object.keys(g.punten).filter(function (k) { return /^k:/.test(k) || Date.parse(g.punten[k]) >= grens; })
    .sort(function (x, y) { return Date.parse(g.punten[y]) - Date.parse(g.punten[x]); }).slice(0, APP_GEZIEN_DAVID_PUNTEN_MAX);
  const punt = {}; pk.forEach(function (k) { punt[k] = g.punten[k]; }); g.punten = punt;
  try { appSchrijfJson(APP_GEZIEN_DAVID, g); } catch (e) { logError('gezien-david', e); return false; }
  // poets-push (ontwerp § 5): alleen na een door_david-gezien vanaf een ander apparaat dan de Pixel
  // wv5086: ook Voor jou en Te lezen (tab vandaag): anders bleef "Nieuw in Voor jou" op de telefoon staan
  { try { const px = appGoedkeurder(appRegister()); if (px && px.id !== a.id) appPoetsPlan(); } catch (e) {} }
  return true;
}
// Fable M6: door_david server-side. Goedkeurder altijd; ander apparaat alleen met aanwezig < 130 s (vaste plek: alleen met open slot,
// appAanwezig telt daar alleen met open slot). Anders 10 s in de wacht: komt er binnen die tijd een aanwezig, dan alsnog.
function appDoorDavidMag(a) {
  let g = null;
  try { g = appGoedkeurder(appRegister()); } catch (e) {}
  if (g && g.id === a.id) return Promise.resolve(true);
  const aw = (appStaat.aanwezig || {})[a.id] || 0;
  if (!(Date.now() - aw < APP_DAVID_AANWEZIG_MS)) return Promise.resolve(false);
  if (a.soort !== 'vast') return Promise.resolve(true);
  return appSlot(a).then(function (sl) { return !!sl.open; }, function () { return false; });
}
function appGezienWachtAf(a) {
  const w = appStaat.gezienWacht && appStaat.gezienWacht[a.id];
  if (!w) return;
  delete appStaat.gezienWacht[a.id];
  if (Date.now() - w.op < APP_GEZIEN_WACHT_MS) w.lijst.forEach(function (x) { appGezienDavidZet(a, x.tab, x.t, x.punten); });
}
// wv5086 (David 24-12-2026: "er staat 'er is een vraag voor je', maar er is nergens een vraag te vinden"): elk seintje op de telefoon hoort bij
// een of meer stukken (seintje-soort.js, veld seintje in push.json). Van elk stuk weet de pod of het nog openstaat; staat er van een soort
// niets meer open, dan gaat precies die melding van de telefoon, ook als er elders nog iets ongelezen is (tot wv5086 was het alles of niets).
// Is een vraag nog te beantwoorden? 'dicht' = beantwoord (of ouder dan 72 u: geen knoppen meer), 'open', of 'onbekend' (geen register).
function appSeintjeVraagStand(id, hash) {
  if (hash) {
    const r = S.appVragen()[id + ':' + hash];
    if (!r) return 'onbekend';
    if (S.appAntwoord(r)) return 'dicht';
    return Date.now() - Date.parse(r.t || 0) < S.APP_VRAAG_GELDIG_MS ? 'open' : 'dicht';
  }
  const e = S.appAgendaKnoppen()[id], k = e && e.knoppen ? Object.keys(e.knoppen).map(function (n) { return e.knoppen[n]; }).filter(Boolean) : [];
  if (!k.length) return 'onbekend';
  return k.every(function (x) { return x.stand === 'klaar' || (Number(x.verloopt) > 0 && Date.now() > Number(x.verloopt)); }) ? 'dicht' : 'open';
}
const APP_SEINTJE_POLL_MS = 30 * 1000;   // de app op de telefoon ruimt bij elke telling (1 min, alleen zichtbaar) zijn meldingen op; marge voor een seintje dat onderweg was
// 'leeft' = er ligt nog iets, 'klaar' = beantwoord of door David gezien (waar dan ook), 'weg' = de app op dit apparaat ruimde de melding zelf al op.
// Bij twijfel (bron niet te lezen, onbekend soort) 'leeft': nooit een seintje weghalen over iets dat hij nog niet zag.
function appSeintjeItemStand(apparaat, soort, it, zonderPoll) {
  try {
    if (!it || !(it.op > 0)) return 'leeft';
    if (!zonderPoll && (S.berichtNieuwLaatst()[apparaat] || 0) > it.op + APP_SEINTJE_POLL_MS) return 'weg';
    if (soort === 'vraag' && it.id && appSeintjeVraagStand(it.id, it.v) === 'dicht') return 'klaar';
    if (Date.now() - it.op > 72 * 3600 * 1000) return 'klaar';
    const gd = appGezienDavid();
    if (soort === 'voorjou') {
      if (gd && Date.parse(gd.laatst || '') >= it.op) return 'klaar';
      const v = S.appVragen();   // een knop op een kaart na het seintje = hij was in Voor jou
      return Object.keys(v).some(function (k) { const x = v[k]; return x && x.soort === 'voorjou' && x.antwoord && Date.parse(x.antwoord.t) >= it.op; }) ? 'klaar' : 'leeft';
    }
    if (it.r === 'meldingen') { const g = S.appGezien(); return Object.keys(g).some(function (id) { return Date.parse(g[id]) >= it.op; }) ? 'klaar' : 'leeft'; }
    if (it.id && gd && gd.punten['t:' + it.id]) return 'klaar';   // Te lezen
    const m = /^(?:antwoord|later) ([a-z0-9-]+)$/.exec(String(it.r || '')), k = m ? m[1] : null;
    if (!k) return 'leeft';   // Studio, Imagine: pas weg als de app op de telefoon opengaat
    if (S.berichtGezienDoorDavid(k, it.op)) return 'klaar';
    // hij typte daarna zelf in dat gesprek; OVIS Code heeft geen gezien-tijd per gesprek, daar telt ook dat de app het antwoord in beeld ophaalde
    const jobs = S.jobs, code = /^code-/.test(k);
    if (code && it.id && jobs[it.id] && jobs[it.id].app && Object.keys(jobs[it.id].app.gezien || {}).length) return 'klaar';
    return Object.keys(jobs).some(function (id) { const j = jobs[id]; return j && j.app && j.app.kanaal === k && j.app.soort === 'bericht' && Number(j.created) > it.op; }) ? 'klaar' : 'leeft';
  } catch (e) { logError('seintje-soort', e); return 'leeft'; }
}
function appSeintjeToestand(id, zonderPoll) { return function (soort, it) { return appSeintjeItemStand(id, soort, it, zonderPoll); }; }
// wv4793: de zin met punten (vj-tabel appVjSeintPuntenZin): letters, cijfers, leestekens en spaties, geen stuurtekens of < >, hooguit 240
const APP_VJ_PUNTEN_RE = /^[^\u0000-\u001f\u007f<>]{1,240}$/u;
// GET /app/seintje-stand (proef 3a, ontwerp § 4): alleen het apparaatcookie (de SW heeft geen sessie). Noodstop: 503 in handleApp (Fable K1);
// passieve kant 409 (Fable M4: de SW toont dan gewoon). Stil in audit; eigen teller.
// wv5086: de service worker van nu stuurt de kop X-App-Seintje "2.<16 hex>" (het nummer van deze push) en krijgt leven: welke soorten mogen
// blijven staan; de rest haalt hij weg. Vraagt hij hetzelfde nummer nog eens (antwoord onderweg kwijt), dan krijgt hij hetzelfde antwoord.
// Zonder kop = een oudere service worker: toon false haalt alles weg, dus alleen als er niets meer openstaat.
const APP_SEINTJE_KOP_RE = /^2\.([a-f0-9]{16})$/;
function appSeintjeStand(req, res, reg) {
  res._app.stil = true;
  const a = appApparaat(req, reg);
  // diffreview #2: zonder (geldig) apparaatcookie tonen: het pushabonnement leeft los van het cookie; een ingetrokken apparaat krijgt
  // geen pushes meer (appPushStuur haalt zijn abonnement weg), dus tonen kost niets en lekt niets
  if (!a) return appStuur(res, 200, { ok: true, toon: true });
  res._app.apparaat = a.id;
  const tl = 'seintje-stand:' + a.id;
  if (!appStaat.tellers[tl]) appStaat.tellers[tl] = [];   // Fable K6: lazy init
  if (!appTeller(tl, APP_SEINTJE_STAND_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens seintje-stand');
  const kop = APP_SEINTJE_KOP_RE.exec(String((req.headers || {})['x-app-seintje'] || '')), nr = kop ? kop[1] : null;
  return appRolOk().then(function (actief) {
    if (!actief) return appWeiger(res, 409, 'passief', 'seintje-stand passief');
    const vorig = (appStaat.seintjeStandVorig || (appStaat.seintjeStandVorig = {}))[a.id];
    if (nr && vorig && vorig.nr === nr && Date.now() - vorig.op < 5 * 60000) return appStuur(res, 200, vorig.uit);
    let h = null, proef = false;
    try {
      const s = appPushLees().apparaten[a.id] || null;
      // Fable M3: dit apparaat draait een SW die de stand vraagt; pas dan mag er een poets-push heen. sw_v 2: hij kan één soort weghalen
      if (s && (!s.sw_vraagt || (nr && s.sw_v !== 2) || s.proef)) appPushWijzig(function (p) {
        const x = p.apparaten[a.id];
        if (!x) return;
        if (!x.sw_vraagt) x.sw_vraagt = new Date().toISOString();
        if (nr) x.sw_v = 2;
        if (x.proef) { proef = Date.now() - x.proef < 10 * 60000; delete x.proef; }
      });
      h = appSeintjeSoortHaal(a.id, appSeintjeToestand(a.id));
    } catch (e) { logError('seintje-soort', e); return appStuur(res, 200, { ok: true, toon: true }); }
    const uit = { ok: true, toon: true };
    if (h) {
      // nieuw = echt iets nieuws; een herhaling (niets nieuws, er staat nog wel iets open) gaat alleen naar een oude service worker mee
      uit.soorten = nr && h.herhaal ? [] : h.soorten;
      if (h.herhaal && !nr) uit.herhaal = true;
      uit.toon = proef || uit.soorten.length > 0;
      if (nr) uit.leven = h.leven;
      if (h.onderwerpen) uit.onderwerpen = h.onderwerpen;
      if (h.later) uit.later = h.later;
    }
    if (proef) { uit.proef = true; if (nr && !uit.leven) { uit.leven = []; uit.soorten = []; } }
    // wv4471: de zin van het Voor jou-seintje (alleen groepsnamen en aantallen; vj-groep.ZIN_RE), hooguit 6 uur oud
    const vj = uit.soorten && (uit.soorten.indexOf('voorjou') >= 0 || (uit.leven || []).indexOf('voorjou') >= 0);
    const vz = appStaat.vjSeintZin;
    if (vj && vz && Date.now() - vz.op < 6 * 3600 * 1000 && vjGroep && vjGroep.ZIN_RE.test(vz.zin)) uit.vj_zin = vz.zin;
    // wv4793: het blok met de eerste drie punten (Davids eigen taken op zijn eigen scherm); een tik opent /nu
    else if (vj && vz && vz.punten === true && Date.now() - vz.op < 6 * 3600 * 1000 && APP_VJ_PUNTEN_RE.test(vz.zin)) { uit.vj_zin = vz.zin; uit.vj_doel = 'nu'; }
    // wv5004: "Keur nu goed in bunq" met bedrag en winkel, of (klaar) de afloop; ouder dan 25 min = niet meer noemen
    if (uit.soorten && uit.soorten.indexOf('betalen') >= 0) {
      const bs = appStaat.betaalSein;
      if (bs && Date.now() - bs.op < 25 * 60000 && APP_VJ_PUNTEN_RE.test(bs.zin)) { uit.betaal_zin = bs.zin; if (bs.klaar) uit.betaal_klaar = true; }
      else { uit.soorten = uit.soorten.filter(function (x) { return x !== 'betalen'; }); if (nr) uit.toon = proef || uit.soorten.length > 0; }
    }
    if (nr) appStaat.seintjeStandVorig[a.id] = { nr: nr, op: Date.now(), uit: uit };
    appStuur(res, 200, uit);
  }, function () { appWeiger(res, 409, 'passief', 'seintje-stand rol'); });
}
// Poets-push (ontwerp § 5 + Fable B1/M3): een stille push naar de Pixel die de service worker de stand laat ophalen en zo weghaalt wat niet
// meer openstaat. Sinds wv5086 per soort (seintje-soort.opruim): één per seintje, hooguit één per 2 min (daarbinnen één timer die opnieuw
// beslist). Aanleiding: iets gezien op een ander apparaat, een vraag beantwoord (appVragenSchrijf) en als vangnet elke 5 min.
// Een oudere service worker kan alleen alles tegelijk weghalen: die krijgt hem pas als er niets meer openstaat.
// Niet tijdens een noodstop, alleen op de actieve kant.
function appPoetsPlan() {
  const ps = appStaat.poets || (appStaat.poets = { laatst: 0, timer: null });
  if (ps.timer) return;
  const wacht = ps.laatst + APP_POETS_MS - Date.now();
  if (wacht > 0) { ps.timer = setTimeout(function () { ps.timer = null; appPoetsPlan(); }, wacht); if (ps.timer.unref) ps.timer.unref(); return; }
  appRolOk().then(function (actief) { if (actief) return appPoetsBeslis(); }).catch(function (e) { logError('app-push', e); });
}
async function appPoetsBeslis() {
  if (fs.existsSync(APP_UIT)) return;
  const ps = appStaat.poets, m = S.SS();
  const px = appGoedkeurder(appRegister());
  if (!px || !m || (appStaat.pushOnderweg || {})[px.id]) return;   // er gaat net een echt seintje heen: de volgende aanleiding of het vangnet
  const s = appPushLees().apparaten[px.id];
  if (!s || s.verlopen || !s.endpoint || !s.sw_vraagt || !s.seintje) return;
  const o = m.opruim(s.seintje, appSeintjeToestand(px.id));
  if (!o.dood.length || (s.sw_v !== 2 && o.levend.length)) return;
  if (Date.now() - ps.laatst < APP_POETS_MS) return;
  ps.laatst = Date.now();
  const r = await appPushStuur(px.id, 'poets', { voor: new Date().toISOString(), soorten: o.dood.join(','), onbezorgd: o.onbezorgd });
  if (r.ok) appPushWijzig(function (p) { const x = p.apparaten[px.id]; if (x && x.seintje) m.opgeruimd(x.seintje, o.nrs); });
}
// wv5086: waar een tik op elk soort landt (GET /app/nieuw → seintjes): het jongste stuk dat nog openstaat
function appSeintjeRaak(id) {
  const uit = {};
  try {
    const m = S.SS(), s = m && appPushLees().apparaten[id], st = s && s.seintje;
    if (!st || !st.per) return uit;
    m.SOORTEN.forEach(function (soort) { const it = m.raak(st, soort, appSeintjeToestand(id, true)); if (it) uit[soort] = it; });
  } catch (e) { logError('seintje-soort', e); }
  return uit;
}
// Elke 5 min: nieuwe storing of stilgevallen aanvoer -> seintje, alleen voor apparaten die dat aanzetten, 07-22 u, ≤ 1/uur.
// Seintje alleen bij een NIEUWE kaart (een storing die nog misgaat of een stroom die stilviel), niet elk uur opnieuw voor
// dezelfde chronische storing (Fable-review wv100 K2). meld_kaarten = de kaarten die dit apparaat al kreeg; null = nulpunt
// bij de eerstvolgende geslaagde lezing (nooit op een mislukte lezing, B5).
// Fable wv414 #3: een verlopen apparaat dat intussen is ingetrokken of opnieuw gekoppeld (nieuw id) zou eeuwig blijven staan
// (de oude opruiming in appPushStuur bereikt het niet meer): elke tik weghalen, kaart op 'ingetrokken'.
function appPushVeegVerlopen() {
  let p, act;
  try { p = appPushLees(); act = new Set(appRegister().apparaten.filter(function (x) { return x.actief; }).map(function (x) { return x.id; })); } catch (e) { return; }
  const weg = Object.keys(p.apparaten).filter(function (id) { return p.apparaten[id].verlopen && !act.has(id); });
  if (!weg.length) return;
  try { appPushWijzig(function (q) { weg.forEach(function (id) { delete q.apparaten[id]; appPushVerlopenAf(q, id, 'ingetrokken'); }); }); } catch (e) { logError('app-push', e); }
}
async function appPushMeldTik() {
  appPushVeegVerlopen();
  let p;
  try { p = appPushLees(); } catch (e) { return; }
  const ids = Object.keys(p.apparaten).filter(function (id) { return !p.apparaten[id].verlopen && (p.apparaten[id].soorten || []).indexOf('meldingen') >= 0; });
  if (!ids.length || fs.existsSync(APP_UIT)) return;
  const uur = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
  if (!(uur >= 7 && uur < 22)) return;
  if (!(await appRolOk())) return;
  let m;
  try { m = await appMeldingen(); } catch (e) { return; }
  if (!m.gelezen || m.fouten.length) return;   // niet alles gelezen: niets beslissen
  const open = appMeldKaartenOpen(m);   // wv446: afgehandelde kaarten geven geen seintje
  for (const id of ids) {
    const s = appPushLees().apparaten[id];
    if (!s || s.verlopen) continue;
    if (!Array.isArray(s.meld_kaarten)) { appPushWijzig(function (q) { if (q.apparaten[id]) q.apparaten[id].meld_kaarten = open.slice(0, 200); }); continue; }
    // opgeloste kaarten vergeten: gaat dezelfde storing later opnieuw mis, dan is dat weer nieuw
    const bekend = s.meld_kaarten.filter(function (k) { return open.indexOf(k) >= 0; });
    const nieuw = open.filter(function (k) { return bekend.indexOf(k) < 0; });
    if (!nieuw.length || (s.meld_laatst && Date.now() - s.meld_laatst < APP_PUSH_MELD_MS)) {
      if (bekend.length !== s.meld_kaarten.length) appPushWijzig(function (q) { if (q.apparaten[id]) q.apparaten[id].meld_kaarten = bekend; });
      continue;
    }
    const r = await appPushStuur(id, 'meldingen', null, { soort: 'storing' });   // wv4121
    if (r.ok) appPushWijzig(function (q) { const x = q.apparaten[id]; if (x) { x.meld_kaarten = open.slice(0, 200); x.meld_laatst = Date.now(); } });
  }
}
setInterval(function () { appPushMeldTik().catch(function (e) { logError('app-push', e); }); appPoetsPlan(); }, APP_PUSH_MELD_TIK_MS).unref();   // wv5086: + het vangnet van het opruimen

// wv414: kaart in Meldingen bij een verlopen abonnement, hooguit één per apparaat per dag (Amsterdamse dag), 14 dagen bewaard.
// Staat in push.json (verlopen_meld), dus binnen dezelfde schrijfstap als het abonnement zelf; geen endpoint, alleen id + naam.
function appPushAmsDag(iso) { return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }); }
function appPushVerlopenMeld(p, id, naam, iso, status) {
  const grens = Date.now() - APP_MELD_DAGEN * 86400000;
  const l = (Array.isArray(p.verlopen_meld) ? p.verlopen_meld : []).filter(function (x) { return x && Date.parse(x.op) >= grens; });
  const zelfdeDag = l.find(function (x) { return x.apparaat === id && appPushAmsDag(x.op) === appPushAmsDag(iso); });
  if (zelfdeDag) { zelfdeDag.af = null; zelfdeDag.af_op = null; zelfdeDag.aantal = (zelfdeDag.aantal || 1) + 1; zelfdeDag.status = status; }   // weer open, geen tweede kaart
  else l.push({ apparaat: id, naam: String(naam || 'een apparaat').slice(0, 40), op: iso, status: status, aantal: 1, af: null, af_op: null });
  p.verlopen_meld = l.slice(-50);
}
function appPushVerlopenAf(p, id, hoe) {
  if (!Array.isArray(p.verlopen_meld)) return;
  const nu = new Date().toISOString();
  p.verlopen_meld.forEach(function (x) { if (x && x.apparaat === id && !x.af) { x.af = hoe; x.af_op = nu; } });
}
function appPushMeldItems() {
  let l = [];
  try { l = appPushLees().verlopen_meld || []; } catch (e) { return []; }
  const grens = Date.now() - APP_MELD_DAGEN * 86400000;
  return (Array.isArray(l) ? l : []).filter(function (x) { return x && Date.parse(x.op) >= grens; }).map(function (x) {
    const herstel = x.af === 'hersteld' ? { stand: 'weer-goed', op: x.af_op, tekst: 'Vanzelf weer aangezet (' + appDagKlok(x.af_op) + ').' }
      : x.af === 'uitgezet' ? { stand: 'weer-goed', op: x.af_op, tekst: 'Seintjes op dat apparaat daarna zelf uitgezet (' + appDagKlok(x.af_op) + ').' }
        : x.af === 'ingetrokken' ? { stand: 'weer-goed', op: x.af_op, tekst: 'Dat apparaat is intussen ontkoppeld; daar komen geen seintjes meer (' + appDagKlok(x.af_op) + ').' }
        : { stand: 'nog-fout', op: null, tekst: 'Nog niet weer aan; dat gebeurt bij de volgende opening van de app op dat apparaat.' };
    return { id: 'p' + appSha(x.apparaat + '|' + x.op).slice(0, 10), rij: 0, kaart: null, soort: 'storing', titel: 'Seintjes op ' + x.naam + ' verlopen',
      uitleg: 'De pushdienst van de browser liet het abonnement voor seintjes vallen. De app zet ze bij de volgende opening op dat apparaat vanzelf weer aan.',
      wanneer: x.op, eerste: x.op, aantal: x.aantal || 1, herstel: herstel, techniek: 'pushdienst gaf ' + (x.status || '?') + ' · apparaat ' + String(x.apparaat).slice(0, 6) };
  });
}
function appMeldMetSeintjes(items) {
  const eigen = appPushMeldItems();
  if (!eigen.length) return items;
  return items.concat(eigen).sort(function (a, b) { return Date.parse(b.wanneer) - Date.parse(a.wanneer); });
}
async function appPushStand(req, res, a) {
  res._app.stil = true;
  const v = await appVapid();
  let sub = null;
  try { sub = appPushLees().apparaten[a.id] || null; } catch (e) { logError('app-push', e); }
  const oud = !!(sub && v && sub.sleutel && sub.sleutel !== appSha(v.publiek).slice(0, 16));
  // wv414: verlopen = de pushdienst liet het abonnement vallen; de app abonneert dan na de ontgrendeling vanzelf opnieuw
  const verlopen = sub && sub.verlopen ? sub.verlopen : null;
  appStuur(res, 200, { ok: true, sleutel: v ? v.publiek : null, uit_reden: v ? null : 'seintjes zijn op de pod nog niet ingericht',
    aan: !!sub && !oud && !verlopen, sleutel_oud: oud, verlopen: verlopen,
    endpoint_hash: sub && sub.endpoint ? appSha(sub.endpoint).slice(0, 16) : null,   // Fable wv414 #4: de app ziet zo of de browser intussen een ander adres heeft
    soorten: sub ? sub.soorten || [] : [], laatst: sub ? sub.laatst || null : null,
    antwoord_seintje: !oud && appAntwoordSeintjeKomt(a.id, sub) });   // wv4166 (3C28): de wachtregel zegt alleen hier "je krijgt een seintje"
}
// wv4166 (besluitenpagina nr 328 = 3C28): krijgt dit apparaat een antwoord-seintje als het een antwoord niet binnen 20 s ophaalt?
// Zelfde regels als appPushNaBeurt/appPushAlle: abonnement met adres, niet verlopen, soort antwoord, en appPushMag (de Pixel =
// goedkeurder, het noodapparaat, of zoem aan). Een telefoonbeurt die luistert krijgt geen seintje; dat ziet de app zelf niet.
function appAntwoordSeintjeKomt(id, sub) {
  if (!sub || !sub.endpoint || sub.verlopen || (sub.soorten || []).indexOf('antwoord') < 0) return false;
  return appPushMag(id, undefined, sub);
}
async function appPushAbonneer(req, res, a, d) {
  if (!appTeller('push', APP_PUSH_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens push');
  if (!appPushEndpointOk(String(d.endpoint || ''))) return appWeiger(res, 400, 'dit adres voor seintjes ken ik niet', 'push endpoint');
  const ep = new URL(String(d.endpoint)).href;   // genormaliseerd opslaan (Fable-review wv100 K9)
  const v = await appVapid();
  if (!v) return appWeiger(res, 503, 'seintjes zijn op de pod nog niet ingericht', 'geen pushsleutel');
  if (String(d.sleutel || '') !== v.publiek) return appWeiger(res, 409, 'verouderde sleutel; zet seintjes opnieuw aan', 'push sleutel');
  let soorten;
  try {
    soorten = appPushWijzig(function (p) {
      // één apparaat per endpoint (zelfde browser opnieuw gekoppeld: alleen het nieuwe apparaat)
      Object.keys(p.apparaten).forEach(function (id) { if (id !== a.id && p.apparaten[id].endpoint === ep) delete p.apparaten[id]; });
      const oud = p.apparaten[a.id] || {};
      p.apparaten[a.id] = { endpoint: ep, sinds: new Date().toISOString(), soorten: Array.isArray(oud.soorten) && oud.soorten.length ? oud.soorten : ['antwoord'],
        meld_kaarten: Array.isArray(oud.meld_kaarten) ? oud.meld_kaarten : null, meld_laatst: oud.meld_laatst || 0, laatst: null, sleutel: appSha(v.publiek).slice(0, 16),
        seintje: oud.seintje, sw_v: oud.sw_v };   // wv5086: zelfde telefoon, dezelfde meldingen
      appPushVerlopenAf(p, a.id, 'hersteld');   // wv414: kaart in Meldingen op opgelost
      return p.apparaten[a.id].soorten;
    });
  } catch (e) { logError('app-push', e); return appWeiger(res, 500, 'opslaan lukte niet', 'push.json schrijven'); }
  res._app.reden = 'seintjes ' + (d.vanzelf === true ? 'vanzelf weer ' : '') + 'aan (' + new URL(ep).hostname + ')';
  appStuur(res, 200, { ok: true, aan: true, soorten: soorten });
}
function appPushOpzeggen(req, res, a) {
  try { appPushWijzig(function (p) { delete p.apparaten[a.id]; appPushVerlopenAf(p, a.id, 'uitgezet'); }); }
  catch (e) { logError('app-push', e); return appWeiger(res, 500, 'opslaan lukte niet', 'push.json schrijven'); }
  res._app.reden = 'seintjes uit';
  appStuur(res, 200, { ok: true, aan: false });
}
function appPushSoorten(req, res, a, d) {
  if (!appTeller('push', APP_PUSH_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens push');
  // wv804 Fable K4: meldingen en/of zoem, elk optioneel boolean, minstens één
  const gm = d.meldingen !== undefined, gz = d.zoem !== undefined;
  if ((!gm && !gz) || (gm && typeof d.meldingen !== 'boolean') || (gz && typeof d.zoem !== 'boolean')) return appWeiger(res, 400, 'ongeldig verzoek', 'push soorten');
  let uit;
  try {
    uit = appPushWijzig(function (p) {
      const s = p.apparaten[a.id];
      if (!s || s.verlopen) return null;   // wv414 (Fable #6)
      const oud = s.soorten || [];
      const meld = gm ? d.meldingen : oud.indexOf('meldingen') >= 0, zoem = gz ? d.zoem : oud.indexOf('zoem') >= 0;
      s.soorten = ['antwoord'].concat(meld ? ['meldingen'] : [], zoem ? ['zoem'] : []);
      // aanzetten = vanaf nu: wat er al lag, geeft geen seintje (nulpunt bij de eerstvolgende tik)
      if (d.meldingen === true) {
        const md = appStaat.meld && appStaat.meld.data;
        s.meld_kaarten = md && md.gelezen && !md.fouten.length ? md.kaarten.slice(0, 200) : null;   // anders nulpunt bij de volgende tik (B5)
        s.meld_laatst = 0;
      }
      return s.soorten;
    });
  } catch (e) { logError('app-push', e); return appWeiger(res, 500, 'opslaan lukte niet', 'push.json schrijven'); }
  if (!uit) return appWeiger(res, 409, 'zet eerst seintjes aan op dit apparaat', 'push niet aan');
  res._app.reden = [gm ? 'seintjes meldingen ' + (d.meldingen ? 'aan' : 'uit') : null, gz ? 'zoem ' + (d.zoem ? 'aan' : 'uit') : null].filter(Boolean).join(', ');
  appStuur(res, 200, { ok: true, soorten: uit });
}
async function appPushProef(req, res, a) {
  if (!appTeller('pushproef', APP_PUSH_PROEF_PER_UUR, 3600000)) return appWeiger(res, 429, 'hooguit ' + APP_PUSH_PROEF_PER_UUR + ' proefseintjes per uur', 'grens pushproef');
  const r = await appPushStuur(a.id, 'proef');
  if (!r.ok && r.reden === 'geen abonnement') return appWeiger(res, 409, 'zet eerst seintjes aan op dit apparaat', 'push niet aan');
  appStuur(res, 200, { ok: true, verstuurd: r.ok, status: r.status || 0, reden: r.reden });
}
function appPushInfo() {
  let n = 0, meld = 0, verlopen = 0, laatst = null;
  try {
    const p = appPushLees();
    Object.keys(p.apparaten).forEach(function (id) {
      const s = p.apparaten[id];
      if (s.verlopen) { verlopen++; return; }   // wv414
      n++;
      if ((s.soorten || []).indexOf('meldingen') >= 0) meld++;
      if (s.laatst && (!laatst || s.laatst.op > laatst.op)) laatst = { op: s.laatst.op, status: s.laatst.status, reden: s.laatst.reden };
    });
  } catch (e) { return { push_json: 'kapot' }; }
  const v = appStaat.vapid;
  return { abonnementen: n, met_meldingen: meld, verlopen: verlopen, sleutel: v && v.key ? 'geladen' : v && v.fout ? 'fout: ' + v.fout : 'nog niet gelezen', laatst: laatst };
}
  return { APP_GEZIEN_DAVID, APP_GEZIEN_PUNT_RE, APP_GEZIEN_WACHT_MS, appDoorDavidMag, appGezienDavid, appGezienDavidZet, appGezienWachtAf, appMeldMetSeintjes, appPushAbonneer, appPushInfo, appPushMag, appPushOpzeggen, appPushProef, appPushSoorten, appPushStand, appPushVerlopenMeld, appPoetsPlan, appSeintjeItemStand, appSeintjeRaak, appSeintjeStand, appSeintjeVraagStand };
};
