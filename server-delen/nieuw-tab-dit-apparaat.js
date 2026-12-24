'use strict';
// server-delen/nieuw-tab-dit-apparaat.js — uit server.js geknipt (regels 11781–11989 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_KANAAL_VAN_CHAT, APP_KNOP_KANALEN, APP_NIEUW_MAX_MS, APP_UIT, DEFAULT_WS, appBestandenIndex, appBestandenZichtbaar, appBusLees, appGezien, appLeesStreng, appLogLees, appLogPad, appMeldAfLees, appMeldGrens, appMeldNieuw, appMeldTelt, appMeldingen, appRegister, appSchrijfJson, appStaat, appStuur, appVraagLeeg, appWeiger, codeIdVanKanaal, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_GEZIEN_PUNT_RE, APP_GEZIEN_WACHT_MS, appAutoItems, appDoorDavidMag, appGezienDavid, appGezienDavidZet, appMeldMetSeintjes, appPushLees, appSeintjeRaak, appVjTelling, berichtNieuwGezien, intakeRouterHaal, klusArchiefAan
// ── Nieuw per tab (wv137, bouwplan § 4.9a): wat er op DIT apparaat nog niet gezien is ──
// gezien.json: per apparaat per tab een tijdstip (broedstoof: het hoogste ideenummer); alleen tijden en getallen, geen
// inhoud. Een tab die een apparaat nog nooit zag, begint op "nu" (geen stapel oude dingen als nieuw). Meldingen houdt zijn
// eigen meldingen-gezien.json (fase 5c). De app vraagt GET /app/nieuw elke minuut en zet met POST /app/gezien de tab die
// open is. Het seintje zelf blijft zonder inhoud: de app hoort hier voor welke tab het laatste seintje van dit apparaat was.
const APP_GEZIEN = path.join(APP_DATA, 'gezien.json');
const APP_NIEUW_TABS = ['hoofd', 'machinekamer', 'cijfer-meester', 'ovis-nza', 'agents', 'bestanden', 'autokastje', 'broedstoof'];
const APP_SEINTJE_TAB_MS = 24 * 3600 * 1000;
const APP_NIEUW_MELD_MS = 5 * 60 * 1000;   // meldingen voor de teller hooguit zo oud (de n8n-API niet elke minuut per apparaat)
function appBusMaxNr() { try { return appBusLees().ideeen.reduce(function (m, i) { return Math.max(m, Number(i.nr) || 0); }, 0); } catch (e) { return null; } }
// Alleen de tijden uit het app-log, bewaard op mtime + grootte: niet elke minuut per apparaat 30 dagen tekst parsen (review #5).
// wv277: Telegram-beurten (soort telegram) apart: David zag ze al in Telegram, dus geen teller of app-badge; alleen het jongste
// tijdstip, zodat een open gesprek herlaadt (Fable wv277 #2). telegram=true geeft die tijden.
// wv894: een agentrapport zonder vraag dat de app in de machinekamer ingeklapt toont (zelfde regel als socev-app src/inklap.ts:
// bron agentrapport, geen geregistreerde vraag en geen vraagregel, kop "🤖 Agentrapport — "; een mislukte agent blijft open).
function appInklapRapport(kanaal, x) {
  if (kanaal !== 'machinekamer' || x.soort !== 'socev' || x.bron !== 'agentrapport' || x.vraag_hash) return false;
  const a = String(x.antwoord || '');
  // wv1035: een regel "VRAAG AAN DAVID: geen." telt niet als vraagregel
  const vr = /^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.*)$/gm;
  for (let m; (m = vr.exec(a));) if (!appVraagLeeg(m[1])) return false;
  return /^\s*🤖 Agentrapport — /.test(a);
}
// soort: true = Telegram-beurten, 'zacht' = ingeklapte rapporten (wv894; zitten ook in de gewone lijst), anders de rest
async function appLogTijden(kanaal, telegram) {
  const st = await fs.promises.stat(appLogPad(kanaal));
  const c = (appStaat.logTijden = appStaat.logTijden || {})[kanaal];
  const kies = function (c) { return telegram === 'zacht' ? c.z : telegram ? c.tg : c.t; };
  const kaAan = S.klusArchiefAan();   // wv4698: archiefrijen zijn geen "nieuw" (de schakelaar zit in de cachesleutel)
  if (c && c.mtime === st.mtimeMs && c.size === st.size && c.ka === kaAan) return kies(c);
  const t = [], tg = [], z = [];
  (await appLogLees(kanaal)).forEach(function (x) {
    if (x.soort === 'zoek') return;   // wv1252 (Fable #7): een zoekvraag deed David zelf; geen "nieuw" op zijn andere apparaten
    if (kaAan && x.archief === true) return;
    (x.soort === 'telegram' ? tg : t).push(Date.parse(x.t)); if (appInklapRapport(kanaal, x)) z.push(Date.parse(x.t));
  });
  appStaat.logTijden[kanaal] = { mtime: st.mtimeMs, size: st.size, t: t, tg: tg, z: z, ka: kaAan };
  return kies(appStaat.logTijden[kanaal]);
}
// Tijdstippen waarop er per tab iets nieuws kwam (jongste eerst niet nodig); null = bron nu niet leesbaar.
async function appNieuwBronnen() {
  const uit = {};
  for (const k of ['hoofd', 'machinekamer', 'cijfer-meester', 'ovis-nza']) {
    let tijden = [];
    try { tijden = await appLogTijden(k); } catch (e) { if (!(e && e.code === 'ENOENT')) { uit[k] = null; continue; } }
    const t = tijden.slice();
    // afgerond maar (nog) niet in het log: uit het geheugen
    Object.keys(jobs).forEach(function (id) { const j = jobs[id]; if (j.app && j.app.kanaal === k && j.status === 'done' && j.app.gelogd !== true && !j.app.teruggehaald && !j.app.rijVerloren) t.push(j.done_at || j.created); });   // wv628 (review #9)
    uit[k] = t;
  }
  let idx = null;
  try { idx = appBestandenIndex(); } catch (e) { idx = null; }
  uit.agents = idx ? idx.filter(function (m) { return m.soort === 'agent' && m.rapport; }).map(function (m) { return Date.parse(m.op); }) : null;
  uit.bestanden = idx ? appBestandenZichtbaar(idx).filter(function (m) { return m.bestanden && m.bestanden.length; }).map(function (m) { return Date.parse(m.op); }) : null;   // wv2663
  let auto = null;
  try { auto = await S.appAutoItems(); } catch (e) { auto = null; }
  uit.autokastje = auto ? auto.filter(function (x) { return x.klaar_op; }).map(function (x) { return Date.parse(x.klaar_op); }) : null;
  return uit;
}
// OVIS M2c (wv1393, ontwerplijnen § 3.5): naast de oude tab-naam het doel { scherm, focus? }; scherm = een schermnaam van de app
// (src/modules.ts SCHERMEN: plekken, 'hoofd', modules met een eigen scherm). Een app van vóór M2c leest alleen tab; een nieuwe app leest
// doel en valt op tab terug. Nu is doel bij alle vier gelijk aan tab; de tabel is de plek voor een later afwijkend doel. Focus geeft de
// pod (nog) niet: een seintje zegt alleen welk gesprek of welke lijst, nooit een stuk (geen id in de push-weg).
const APP_SEINTJE_DOEL = { hoofd: 'hoofd', machinekamer: 'machinekamer', 'cijfer-meester': 'cijfer-meester', 'ovis-nza': 'ovis-nza', meldingen: 'meldingen' };
// wv3680 (3C02): een seintje dat alleen over het actielijstje ging, opent het paneel Vandaag te doen (doel.scherm 'tedoen'; tab blijft
// het kanaal, dus een app van vóór wv3680 opent zoals vroeger het hoofdgesprek). Alleen namen uit deze tabel komen in s.laatst.doel.
const APP_SEINTJE_EXTRA_DOEL = { tedoen: { kanaal: 'hoofd', bronnen: ['actielijst'] } };
// wv5086: per soort (de service worker zegt op welke melding David tikte) en met bericht = het bericht in dat gesprek, zodat de app daarheen
// springt. Het id gaat alleen in dit antwoord mee (na de vingerafdruk), nooit in de push of de stand.
function appSeintjeTabs(id) {
  const uit = {}, r = S.appSeintjeRaak(id);
  Object.keys(r).forEach(function (soort) {
    const it = r[soort];
    if (soort === 'voorjou') { uit.voorjou = { tab: 'vandaag', doel: { scherm: 'vandaag' }, op: new Date(it.op).toISOString() }; return; }
    const t = appSeintjeDoelVan(String(it.r || '').replace(/^later /, 'antwoord '), it.d, new Date(it.op).toISOString());
    if (!t) return;
    if (/^[a-f0-9]{16}$/.test(String(it.id || '')) && APP_NIEUW_TABS.indexOf(t.tab) >= 0) t.bericht = it.id;
    uit[soort] = t;
  });
  return uit;
}
function appSeintjeTab(id) {
  let s = null;
  try { s = S.appPushLees().apparaten[id] || null; } catch (e) { return null; }
  const l = s && s.laatst;
  if (!l || !(l.status >= 200 && l.status < 300) || !(Date.now() - Date.parse(l.op) < APP_SEINTJE_TAB_MS)) return null;
  return appSeintjeDoelVan(l.reden, l.doel, l.op);
}
function appSeintjeDoelVan(reden, doel, op) {
  const l = { reden: reden, doel: doel, op: op };
  const m = /^antwoord (hoofd|machinekamer|cijfer-meester|ovis-nza|code-[a-z0-9-]{2,30}(?:-d[0-9a-f]{8})?)$/.exec(String(l.reden || ''));   // wv3243: ook een draad
  const tab = m ? m[1] : l.reden === 'meldingen' ? 'meldingen' : null;
  const cid = tab ? codeIdVanKanaal(tab) : null;   // wv3227: OVIS Code → plek code met de app als focus; onbekend id = geen doel
  if (tab && !cid && tab.indexOf('code-') === 0) return null;
  const st4173 = /^studio ([a-f0-9]{16})$/.exec(String(l.reden || ''));   // wv4173 (2C84 a): seintje na een lange Studio-taak → Studio, bij dat resultaat
  if (st4173) return { tab: 'studio', doel: { scherm: 'studio', focus: st4173[1] }, op: l.op };
  const ex = l.doel && Object.hasOwn(APP_SEINTJE_EXTRA_DOEL, String(l.doel)) ? APP_SEINTJE_EXTRA_DOEL[l.doel] : null;   // wv3680
  if (tab && ex && ex.kanaal === tab) return { tab: tab, doel: { scherm: l.doel }, op: l.op };
  return tab ? { tab: cid ? 'code' : tab, doel: cid ? { scherm: 'code', focus: cid } : { scherm: APP_SEINTJE_DOEL[tab] }, op: l.op } : null;
}
async function appNieuwRoute(req, res, a) {
  res._app.stil = true;   // elke minuut per apparaat: geen auditregel bij 200
  S.berichtNieuwGezien(a.id);   // wv263: dode-mansknop (§ 4.3-3)
  const nu = Date.now();
  let alle, nieuwPunt = false;
  try { alle = appLeesStreng(APP_GEZIEN, {}); } catch (e) { logError('app-nieuw', e); alle = null; }
  // ingetrokken of verdwenen apparaten eruit (Fable-review wv137 #9)
  if (alle) { try { const act = new Set(appRegister().apparaten.filter(function (x) { return x.actief; }).map(function (x) { return x.id; }));
    Object.keys(alle).forEach(function (id) { if (id !== a.id && !act.has(id)) { delete alle[id]; nieuwPunt = true; } }); } catch (e) {} }
  const g = Object.assign({}, (alle && alle[a.id]) || {});
  APP_NIEUW_TABS.forEach(function (t) {
    if (t === 'broedstoof') { if (typeof g.broedstoof_nr !== 'number') { const n = appBusMaxNr(); if (n !== null) { g.broedstoof_nr = n; nieuwPunt = true; } } }
    else if (!g[t]) { g[t] = new Date(nu).toISOString(); nieuwPunt = true; }
  });
  // nulpunt alleen opslaan als het bestand leesbaar was (een kapot bestand niet overschrijven)
  if (nieuwPunt && alle) { try { alle[a.id] = g; appSchrijfJson(APP_GEZIEN, alle); } catch (e) { logError('app-nieuw', e); } }
  const bronnen = await appNieuwBronnen();
  const tabs = {}, laatst = {}, fouten = alle ? [] : ['gezien'];   // kapot gezien.json: zichtbaar in fouten (review #4)
  const grenzen = {};
  Object.keys(bronnen).forEach(function (t) {
    if (!bronnen[t]) { tabs[t] = 0; fouten.push(t); return; }
    const grens = grenzen[t] = Math.max(Date.parse(g[t] || 0) || nu, nu - APP_NIEUW_MAX_MS);   // wv144: ouder dan 7 dagen telt niet
    const nieuw = bronnen[t].filter(function (x) { return x > grens; });
    tabs[t] = nieuw.length;
    if (nieuw.length) laatst[t] = new Date(Math.max.apply(null, nieuw)).toISOString();
  });
  // wv894: hoeveel van de nieuwe in de machinekamer ingeklapte agentrapporten zijn (de app telt ze zacht, niet op het pictogram);
  // zelfde grens; uit hetzelfde gelezen log (de cache hierboven), dus nooit meer dan tabs.machinekamer
  const zacht = {};
  if (tabs.machinekamer > 0 && grenzen.machinekamer) {
    try { zacht.machinekamer = Math.min(tabs.machinekamer, (await appLogTijden('machinekamer', 'zacht')).filter(function (x) { return x > grenzen.machinekamer; }).length); } catch (e) {}
  }
  const maxNr = appBusMaxNr();
  if (maxNr === null) { tabs.broedstoof = 0; fouten.push('broedstoof'); }
  else tabs.broedstoof = Math.max(0, maxNr - (typeof g.broedstoof_nr === 'number' ? g.broedstoof_nr : maxNr));
  // meldingen: zelfde telling als de tab (fase 5c), uit de gedeelde verversing; niet ouder dan 5 min
  let m = appStaat.meld && appStaat.meld.data;
  if (!m || nu - m.op > APP_NIEUW_MELD_MS) { try { m = await appMeldingen(); } catch (e) { m = null; } }
  if (m) {
    const afM = appMeldAfLees();   // wv446: afgehandeld en geweigerde verzoeken tellen niet
    const nieuw = appMeldNieuw(S.appMeldMetSeintjes(m.items).filter(function (x) { return appMeldTelt(x, afM); }), appMeldGrens(a, appGezien()[a.id], nu));
    tabs.meldingen = nieuw.length;
    if (nieuw.length) laatst.meldingen = nieuw[0].wanneer;
  } else { tabs.meldingen = 0; fouten.push('meldingen'); }
  // wv335 (Voor jou § 2): Vandaag telt alleen punten met een deadline binnen 48 u (geen 'gezien': het getal staat zolang het punt open is)
  try { tabs.vandaag = (await S.appVjTelling(a)).dichtbij; } catch (e) { tabs.vandaag = 0; fouten.push('vandaag'); }
  const gezien = {};
  APP_NIEUW_TABS.forEach(function (t) { if (t !== 'broedstoof' && g[t]) gezien[t] = g[t]; });
  // wv277: jongste Telegram-beurt per gesprek (telt niet in tabs; de app herlaadt het gesprek als dit verandert)
  const telegram = {};
  for (const k of ['hoofd', 'machinekamer']) {
    try { const x = await appLogTijden(k, true); if (x.length) telegram[k] = new Date(Math.max.apply(null, x)).toISOString(); } catch (e) {}
  }
  const gd = S.appGezienDavid();   // wv804 (ontwerp § 2): door David gezien, voor fase 4 (nu informatief)
  appStuur(res, 200, { ok: true, nu: new Date(nu).toISOString(), tabs: tabs, laatst: laatst, gezien: gezien, seintje: appSeintjeTab(a.id), seintjes: appSeintjeTabs(a.id), fouten: fouten, telegram: telegram,
    telegram_bezig: appTelegramBezig(), david: gd ? { tabs: gd.tabs, punten_n: Object.keys(gd.punten).length } : null, zacht: zacht, intake_wacht: appIntakeWacht() });
}
// wv4205 (besluitenpagina nr 498 / 3C198, David Ja 25-11 21:55): wacht er in Intake iets op David (twijfel of vastgehouden)? Alleen ja/nee
// voor een stil puntje op de Intake-knop, geen getal en geen inhoud. Router uit of niet te lezen = null (de app toont dan niets).
function appIntakeWacht() {
  try { const r = S.intakeRouterHaal(); if (!r || typeof r.wachtOpDavid !== 'function') return null; const w = r.wachtOpDavid(); return w.twijfel.length + w.vastgehouden.length > 0; }
  catch (e) { return null; }
}
// wv292 (Fable wv277 spiegel #6): loopt er een Telegram-beurt (bron telegram, zoals appTelegramSpiegel) in hoofd of machinekamer?
// Alleen of en sinds wanneer, nooit inhoud: wat David in Telegram typte, komt pas na afloop via de spiegel in het app-log.
const APP_TELEGRAM_BEZIG_MAX_MS = 60 * 60 * 1000;
function appTelegramBezig() {
  const uit = { hoofd: null, machinekamer: null };
  if (fs.existsSync(APP_UIT)) return uit;
  Object.keys(jobs).forEach(function (id) {
    const j = jobs[id];
    if (!j || j.bron !== 'telegram' || j.app || j.gereedschap || j.workspace !== DEFAULT_WS) return;
    if (j.status !== 'pending' && j.status !== 'running') return;
    if (!(Date.now() - (j.created || 0) < APP_TELEGRAM_BEZIG_MAX_MS)) return;   // Fable-review wv292 #4: een hangende job laat de app niet eeuwig pollen
    const k = APP_KANAAL_VAN_CHAT[j.chat_id];
    if (APP_KNOP_KANALEN[k] !== true) return;
    const sinds = new Date(j.created || Date.now()).toISOString();
    if (!uit[k]) uit[k] = { sinds: sinds, n: 0 };
    uit[k].n++;
    if (sinds < uit[k].sinds) uit[k].sinds = sinds;
  });
  return uit;
}
// GET /app/telegram-bezig: eigen stille route, alleen gepold zolang /app/nieuw een lopende Telegram-beurt noemde (elke 10 s).
function appTelegramBezigRoute(req, res) {
  res._app.stil = true;
  appStuur(res, 200, { ok: true, bezig: appTelegramBezig() });
}
// De tab die open is (of net verlaten werd) als gezien zetten: tot nu, of tot een meegegeven tijdstip (nooit terug).
// wv804 (ontwerp § 2, Fable M6): door_david: true zet ook gezien-david.json (als de pod het aanvaardt; antwoord door_david);
// tab vandaag alleen met door_david en punten (≤ 100 ids), zonder tabtijd.
function appNieuwGezien(req, res, a, d) {
  res._app.stil = true;
  const tab = String(d.tab || '');
  const dd = d.door_david === true;
  let punten = null;
  if (tab === 'vandaag') {
    if (!dd || !Array.isArray(d.punten) || !d.punten.length || d.punten.length > 100 || !d.punten.every(function (x) { return typeof x === 'string' && S.APP_GEZIEN_PUNT_RE.test(x); }))
      return appWeiger(res, 400, 'ongeldig verzoek', 'gezien vandaag');
    punten = d.punten.slice();
  } else if (d.punten !== undefined) return appWeiger(res, 400, 'punten alleen bij vandaag', 'gezien punten');
  if (tab !== 'vandaag' && APP_NIEUW_TABS.indexOf(tab) < 0) return appWeiger(res, 400, 'onbekende tab', 'gezien tab');
  // zonder tot: nu (de tab die je net bekeek of verlaat; Fable-review wv137 #3), anders begrensd
  let t = Date.now();
  if (tab !== 'broedstoof' && d.tot !== undefined) {
    t = Date.parse(String(d.tot || ''));
    if (!isFinite(t) || t > Date.now() + 60000 || t < Date.now() - 365 * 86400000) return appWeiger(res, 400, 'ongeldig tijdstip', 'gezien tot');
  }
  try {
    if (tab !== 'vandaag') {
      const alle = appLeesStreng(APP_GEZIEN, {});
      const g = alle[a.id] = alle[a.id] || {};
      if (tab === 'broedstoof') { const n = appBusMaxNr(); if (n !== null) g.broedstoof_nr = n; }
      else if (!g[tab] || Date.parse(g[tab]) < t) g[tab] = new Date(t).toISOString();
      appSchrijfJson(APP_GEZIEN, alle);
    }
  } catch (e) { logError('app-nieuw', e); return appWeiger(res, 500, 'opslaan lukte niet', 'gezien schrijven'); }
  if (!dd || tab === 'broedstoof') return appStuur(res, 200, { ok: true, door_david: false });
  return S.appDoorDavidMag(a).then(function (mag) {
    if (mag) return appStuur(res, 200, { ok: true, door_david: S.appGezienDavidZet(a, tab, t, punten) });
    // Fable M6: 10 s in de wacht op een aanwezig van dit apparaat, daarna vervalt het
    const gw = appStaat.gezienWacht || (appStaat.gezienWacht = {});
    const w = gw[a.id] && Date.now() - gw[a.id].op < S.APP_GEZIEN_WACHT_MS ? gw[a.id] : (gw[a.id] = { op: Date.now(), lijst: [] });
    if (w.lijst.length < 20) w.lijst.push({ tab: tab, t: t, punten: punten });
    appStuur(res, 200, { ok: true, door_david: false });
  }).catch(function (e) { logError('app-nieuw', e); appStuur(res, 200, { ok: true, door_david: false }); });   // diffreview #4: ook een fout in de verwerking
}
  return { APP_GEZIEN, APP_SEINTJE_EXTRA_DOEL, APP_SEINTJE_TAB_MS, appNieuwGezien, appNieuwRoute, appTelegramBezigRoute };
};
