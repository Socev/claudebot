'use strict';
// server-delen/nieuws-uit-je-apps.js — uit server.js geknipt (regels 10060–10294 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, SERVER_ECHT, appLeesStreng, appSchrijfJson, appStaat, appStuur, appTeller, appWeiger, facturenOpen, fs, logError, nu, ovisAms, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): AGENTS_AF, APP_MELD_TABEL, appN8nZend, beleggenApp, berichtIntern, facturenRoutes, pakjes, pakjesGekocht, pakjesOnderwerpen, vastgoedApp
// ── wv3689 (besluitenpagina nr 159 = 2C59, David Ja 21-11 12:40): redactie-loket "nieuws uit je Apps", fase 1 ──
// Ontwerp mk-scripts/wv3689/ontwerp-redactie-loket.md (Codex GO-MET-WIJZIGINGEN, MOET 1+2 verwerkt); logica in app-nieuws.js (puur).
// Een App meldt per onderwerp één regel (loketMeld); bijwerken i.p.v. herhalen, vanzelf weg; lanen editie/teller/kaart. Staat in
// APP_DATA/app-nieuws.json (600), alle schrijvers in één keten. Sinds fase 2f (wv3881, 30-11, na een schaduwweek 23–29-11 zonder
// onverklaard verschil) is er één weg naar ochtend_buffer: ochtendBufferZet (eerst de bufferrij, daarna dezelfde regel in het loket; een
// fout bij het loket raakt de bufferrij nooit). De tegeltellers (Facturen, Pakjes, Beleggen, Vastgoed, Gezondheid) leest de app alleen nog
// uit GET /app/nieuws/tellers; de schaduwroute is weg. Het loket laat nooit zelf iets weg op inhoud (nooit filteren).
// Routes: GET /app/nieuws[?alles=1], GET /app/nieuws/tellers, POST /app/nieuws/gezien; POST /nieuws/meld (geheim).
const AN = (function () { try { return require(path.join(__dirname, 'app-nieuws.js')); } catch (e) { console.error('app-nieuws.js:', e.message); return null; } })();
const APP_NIEUWS = path.join(APP_DATA, 'app-nieuws.json');
// wv3881: geen tijdrem meer (was 60 s): de schaduw zag op 29-11 twee keer een tegel die tot een minuut achterliep na een nieuwe factuur
// (facturen-ronde). De telling kost ms (sqlite + pakjesbestand + beleggen); een aanroep die binnenkomt terwijl er al een loopt, wacht op die.
let appNieuwsTellersBezig = null;
let appNieuwsKeten = Promise.resolve();
const appNieuwsStand = { tellersFout: null, loketFout: 0 };
function appNieuwsLees() { return AN.normaal(appLeesStreng(APP_NIEUWS, AN.leeg())); }
// fn(staat, nu) → { staat, ... }; schrijft alleen als de staat veranderde; altijd binnen de keten (één schrijver)
function appNieuwsWijzig(fn) {
  const deze = appNieuwsKeten.then(function () {
    if (!AN) throw new Error('app-nieuws.js ontbreekt');
    const nu = Date.now();
    const voor = appNieuwsLees(), voorTekst = JSON.stringify(voor);
    const u = fn(voor, nu);
    const s = AN.opruim(u.staat, nu).staat;
    if (JSON.stringify(s) !== voorTekst) { appSchrijfJson(APP_NIEUWS, s); try { fs.chmodSync(APP_NIEUWS, 0o600); } catch (e) {} }
    return u;
  });
  appNieuwsKeten = deze.catch(function () {});
  return deze;
}
// De ene functie waarmee een App nieuws aanmeldt (ook vanuit n8n via POST /nieuws/meld). Gooit bij ongeldige invoer.
function loketMeld(m) { return appNieuwsWijzig(function (s, nu) { return AN.meld(s, m, nu); }); }
// wv3882 (fase 3): een App die een eigen bericht stuurde meldt eerst hier. { overgezet: true } = de regel stond al eens in een editie (of David zag
// hem in het paneel) en de editieschuif staat aan: het oude bericht hoeft niet. Elke fout = { overgezet: false } (oude weg blijft, nooit een gat).
async function loketOvergang(m) {
  if (!AN || typeof AN.overgezet !== 'function') return { overgezet: false };
  try {
    const u = await loketMeld(m);
    await appNieuwsKeten.catch(function () {});
    return { overgezet: AN.overgezet(appNieuwsLees(), u.sleutel), uitkomst: u.uitkomst };
  } catch (e) { logError('app-nieuws-overgang', e); return { overgezet: false, fout: true }; }
}
// wv3882 (fase 3): Pakjes meldt vlak vóór elke editie wat vandaag komt en wat klaarligt (AN.pakjesAanmeldingen; ochtend: vandaag + afhaal, avond:
// afhaal). Een fout raakt de editie nooit (logError, editie gaat door zonder pakjes). Log: alleen aantallen.
async function loketPakjesMeld(moment, dag) {
  if (!AN || typeof AN.pakjesAanmeldingen !== 'function' || typeof S.pakjes === 'undefined' || !S.pakjes) return 0;
  let n = 0;
  try {
    const u = S.pakjes.lijst(S.pakjesGekocht(), S.pakjesOnderwerpen);
    if (!u || !u.body || !Array.isArray(u.body.lopend)) throw new Error('pakjeslijst niet te lezen');
    await appNieuwsKeten.catch(function () {});
    const ms = AN.pakjesAanmeldingen(appNieuwsLees(), u.body, moment, dag, Date.now());
    for (const m of ms) { await loketMeld(m); n++; }
  } catch (e) { logError('app-nieuws-pakjes', e); }
  return n;
}
// wv4200 (besluitenpagina nr 464 = 3C164): een klaar bouwrapport over een App (OVIS Code-gesprek) → één regel app/gebouwd in de laan bezoek
// (app-nieuws.js bezoekAanmelding; de uitkomstzin uit het rapport, agents-af.js). Mislukt (merk of klus) = niets. Nooit gooien, nooit wachten:
// het rapport staat al in het gesprek; een fout hier kost alleen de stip. Log: alleen app en uitkomst van het loket.
function loketBezoek(app, tekst, slot) {
  if (!AN || typeof AN.bezoekAanmelding !== 'function' || !S.AGENTS_AF) return;
  if (slot && slot.merk === 'mislukt') return;
  let u = null;
  try { u = S.AGENTS_AF.uitkomstUitRapport(String(tekst || '')); } catch (e) { u = null; }
  if (!u || !u.zin) return;
  appNieuwsWijzig(function (s, nu) { return AN.meld(s, AN.bezoekAanmelding(s, app, u.zin, nu), nu); })
    .then(function (r) { schrijfLog(nu() + ' app-nieuws bezoek ' + velden({ app: app, uitkomst: r && r.uitkomst })); })
    .catch(function (e) { logError('app-nieuws-bezoek', e); });
}
// wv3881 (fase 2f): de ene schrijver naar n8n-tabel ochtend_buffer voor mail, weer, contactringen, promedico, geld en briefing_correctie
// (vervangt de zes kopieën mailSluitOchtend/weerRijZet/crRijZet/promedicoRijZet/geldRijZet/appBriefingCorrectieRij; zelfde HTTP-aanroepen,
// bewezen in test/app-nieuws.test.js). Eerst de bufferrij (upsert, na 2 s nog één keer, teruglezen; gooit zoals de oude kopieën), pas daarna
// dezelfde regel in het loket. Die loketregel wordt nooit ge-await en gooit nooit: een fout daar raakt het ochtendbericht niet.
async function ochtendBufferZet(bron, datum, tekst) {
  if (!AN) throw new Error('app-nieuws.js ontbreekt');
  if (!Object.hasOwn(AN.BUFFER_BRONNEN, bron)) throw new Error('onbekende bufferbron');   // vóór het schrijven: geen rij voor een bron die n8n niet kent
  await AN.bufferZet(S.appN8nZend, S.APP_MELD_TABEL, bron, datum, tekst);
  let m;
  try { m = AN.bufferAanmelding(bron, datum, tekst); } catch (e) { appNieuwsStand.loketFout++; logError('app-nieuws-buffer', e); return; }
  loketMeld(m).catch(function (e) { appNieuwsStand.loketFout++; logError('app-nieuws-buffer', e); });
}
// Tellers voor de tegels (Facturen: overzicht.tellers.beoordelen + signalen met de rol van de app; Pakjes: vandaagTeller; Beleggen; Vastgoed).
// Een bron die nu niet te lezen is laat zijn oude regel staan en staat in fout; nooit een verzonnen 0.
function loketTellersVerversen(a) {
  if (!AN) return Promise.resolve();
  if (appNieuwsTellersBezig) return appNieuwsTellersBezig;
  appNieuwsTellersBezig = loketTellersReken().finally(function () { appNieuwsTellersBezig = null; });
  return appNieuwsTellersBezig;
}
async function loketTellersReken() {
  const fouten = [], zet = [];
  try {
    if (!S.facturenRoutes) fouten.push('facturen');
    else {
      const fdb = facturenOpen();
      // wv3881 (review Codex MOET 1, weerlegd en toch dichtgezet): ingang 'app' = altijd de eigenaar met alle entiteiten (facturen.js rolVoor);
      // de telling hangt daardoor niet af van wie de gedeelde telling startte. Praktijkmanagers (ingang fac) komen nooit bij het loket.
      const rol = S.facturenRoutes.rolVoor(fdb, { ingang: 'app', wie: 'david (loket)' });
      const x = S.facturenRoutes.app(fdb, { methode: 'GET', pad: '/app/facturen', d: {}, rol: rol, primair: rolPrimair() });
      const t = x && x.status === 200 && x.j && x.j.tellers;
      if (t && Number.isInteger(t.beoordelen) && Number.isInteger(t.signalen)) zet.push({ app: 'facturen', onderwerp: 'te-doen', laan: 'teller', aantal: t.beoordelen + t.signalen, doel: { scherm: 'facturen' } });
      else fouten.push('facturen');
    }
  } catch (e) { fouten.push('facturen'); logError('app-nieuws-teller', e); }
  try {
    if (!S.pakjes) fouten.push('pakjes');
    else {
      const u = S.pakjes.lijst(S.pakjesGekocht(), S.pakjesOnderwerpen);
      if (u && u.body && Array.isArray(u.body.lopend)) zet.push({ app: 'pakjes', onderwerp: 'vandaag', laan: 'teller', aantal: AN.pakjesVandaag(u.body), doel: { scherm: 'pakjes' } });
      else fouten.push('pakjes');
    }
  } catch (e) { fouten.push('pakjes'); logError('app-nieuws-teller', e); }
  // wv3815 (fase 2, punt d): Beleggen erbij, zelfde getal als GET /app/beleggen/teller (open signalen + nieuwe weekkaarten)
  try {
    if (!S.beleggenApp) fouten.push('beleggen');
    else {
      const u = S.beleggenApp.app({ pad: '/app/beleggen/teller', methode: 'GET' });
      if (u && u.status === 200 && u.body && Number.isInteger(u.body.totaal)) zet.push({ app: 'beleggen', onderwerp: 'open', laan: 'teller', aantal: u.body.totaal, doel: { scherm: 'beleggen' } });
      else fouten.push('beleggen');
    }
  } catch (e) { fouten.push('beleggen'); logError('app-nieuws-teller', new Error('beleggen-teller faalde')); }
  // wv4228 (L40): Vastgoed telt wat nieuw is sinds Davids vorige bezoek (dezelfde wijzigingen als het blok Nieuw); na een bezoek 0
  try {
    if (typeof S.vastgoedApp !== 'undefined' && S.vastgoedApp && typeof S.vastgoedApp.nieuwAantal === 'function') zet.push({ app: 'vastgoed', onderwerp: 'nieuw', laan: 'teller', aantal: S.vastgoedApp.nieuwAantal(), doel: { scherm: 'vastgoed' } });
  } catch (e) { fouten.push('vastgoed'); logError('app-nieuws-teller', new Error('vastgoed-teller faalde')); }
  appNieuwsStand.tellersFout = fouten.length ? fouten : null;
  for (const m of zet) { try { await loketMeld(m); } catch (e) { logError('app-nieuws-teller', e); } }
}
function appNieuwsAan(res) { if (!AN) { appWeiger(res, 404, 'het loket zit niet in deze versie van de pod', 'app-nieuws ontbreekt'); return false; } return true; }
appStaat.tellers.nieuws = [];
appStaat.tellers.nieuws_gezien = [];
async function appNieuwsRoute(req, res, a) {
  if (!appNieuwsAan(res)) return;
  res._app.stil = true;
  if (!appTeller('nieuws', 1200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens nieuws');
  let q; try { q = new URL(req.url, 'http://x').searchParams; } catch (e) { q = new URLSearchParams(); }
  let s;
  try { await appNieuwsKeten; s = appNieuwsLees(); } catch (e) { logError('app-nieuws', e); return appWeiger(res, 503, 'het loket is nu niet te lezen', 'app-nieuws.json'); }
  const nu = Date.now();
  appStuur(res, 200, { ok: true, nu: new Date(nu).toISOString(), regels: AN.lijst(s, { ongezien: q.get('alles') !== '1' }, nu), tellers: AN.tellers(s, nu), instel: s.instel });
}
async function appNieuwsTellersRoute(req, res, a) {
  if (!appNieuwsAan(res)) return;
  res._app.stil = true;
  if (!appTeller('nieuws', 1200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens nieuws');
  try { await loketTellersVerversen(a); } catch (e) { logError('app-nieuws-teller', e); }
  let s;
  try { await appNieuwsKeten; s = appNieuwsLees(); } catch (e) { logError('app-nieuws', e); return appWeiger(res, 503, 'het loket is nu niet te lezen', 'app-nieuws.json'); }
  appStuur(res, 200, { ok: true, tellers: AN.tellers(s, Date.now()), fout: appNieuwsStand.tellersFout });
}
async function appNieuwsGezienRoute(req, res, a, d) {
  if (!appNieuwsAan(res)) return;
  if (!appTeller('nieuws_gezien', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens nieuws gezien');
  let u;
  try { u = await appNieuwsWijzig(function (s, nu) { return AN.gezien(s, d && d.sleutels, nu); }); }
  catch (e) { if (e && e.loket) return appWeiger(res, 400, 'ongeldig verzoek', 'nieuws gezien velden'); logError('app-nieuws', e); return appWeiger(res, 500, 'opslaan lukte niet', 'app-nieuws.json schrijven'); }
  res._app.reden = 'nieuws gezien ' + u.gezet;
  appStuur(res, 200, { ok: true, gezet: u.gezet });
}
// wv3815 (fase 2, punt g): schuif per App onder ⚙ — { app, editie?, teller?, bundel? } (aan/uit); alleen Davids eigen instelling.
appStaat.tellers.nieuws_instel = [];
async function appNieuwsInstelRoute(req, res, a, d) {
  if (!appNieuwsAan(res)) return;
  if (typeof AN.instelZet !== 'function') return appWeiger(res, 404, 'de schuif zit niet in deze versie van de pod', 'app-nieuws instel ontbreekt');
  if (!appTeller('nieuws_instel', 200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens nieuws instel');
  const w = d && typeof d === 'object' ? { editie: d.editie, teller: d.teller, bundel: d.bundel } : null;
  let u;
  try { u = await appNieuwsWijzig(function (s) { return AN.instelZet(s, d && d.app, w); }); }
  catch (e) { if (e && e.loket) return appWeiger(res, 400, 'ongeldig verzoek', 'nieuws instel velden'); logError('app-nieuws', e); return appWeiger(res, 500, 'opslaan lukte niet', 'app-nieuws.json schrijven'); }
  res._app.reden = 'nieuws schuif ' + String(d.app).slice(0, 30);
  appStuur(res, 200, { ok: true, app: String(d.app), instel: u.instel });
}
// wv3815 (fase 2, punt a): ochtendeditie. Nachtketenstap apps-editie (06:50, primaire kant, vóór de briefing van 07:00): de levende,
// ongeziene editie-regels zonder eigen bufferbron (AN.editieRegels) als één rij bron 'apps' in ochtend_buffer (AN.bufferZet, teruggelezen).
// De n8n-knoop Opmaak zet die rij letterlijk als blok "Uit je Apps" (nooit via het taalmodel; Bouw prompt slaat bron apps over).
// Geen regels = geen rij (Opmaak toont alleen een rij met de datum van vandaag). Pas na een gelukte rij markeert het loket welke versies erin stonden.
async function loketOchtendEditie(ctx) {
  if (!AN || typeof AN.editieRegels !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const t = ovisAms(), dag = ctx && ctx.datum ? ctx.datum : t.datum;
  // na 07:00 (keten liep achter) geen rij meer: de briefing is dan al gemaakt; de regels blijven voor de avond of morgen (niet gemarkeerd)
  if (dag === t.datum && t.uur * 60 + t.min >= 7 * 60) return { ok: true, al_gedaan: true, detail: { te_laat: true } };
  await loketPakjesMeld('ochtend', dag);   // wv3882: Pakjes meldt vlak vóór de editie
  await appNieuwsKeten.catch(function () {});
  const regels = AN.editieRegels(appNieuwsLees(), 'ochtend', dag, Date.now());
  if (!regels.length) {
    await appNieuwsWijzig(function (s, nu) { return AN.editieMarkeer(s, 'ochtend', dag, [], nu); });
    return { ok: true, detail: { regels: 0 } };
  }
  const e = AN.editieTekst(regels);
  await AN.bufferZet(S.appN8nZend, S.APP_MELD_TABEL, 'apps', dag, e.tekst);
  await appNieuwsWijzig(function (s, nu) { return AN.editieMarkeer(s, 'ochtend', dag, e.mee, nu); });
  return { ok: true, detail: { regels: e.mee.length, over: e.over } };
}
// wv3815 (fase 2, punt b): avondeditie. Elke 5 min (echte pod, primaire kant); werk alleen 20:30–22:29 en één keer per avond
// (AN.avondMoment; nooit in de stille uren). Deterministisch, geen taalmodel: alleen als er ongeziene editie-regels zijn die nog in geen
// editie stonden; een dag zonder nieuws = geen bericht. Via de gewone app-meldweg (berichtIntern, hoofdkanaal, soort dag, één sleutel per avond).
let loketAvondBezig = false;
async function loketAvondTik(opt) {
  const o = opt || {};
  if (!AN || typeof AN.avondMoment !== 'function' || loketAvondBezig) return null;
  if (!o.proef && (typeof SERVER_ECHT === 'undefined' || !SERVER_ECHT || !rolPrimair())) return null;
  const t = o.ams || ovisAms();
  const klok = String(t.uur).padStart(2, '0') + ':' + String(t.min).padStart(2, '0');
  loketAvondBezig = true;
  try {
    await appNieuwsKeten.catch(function () {});
    if (!AN.avondMoment(klok, t.datum, appNieuwsLees())) return null;
    await (o.pakjes || loketPakjesMeld)('avond', t.datum);   // wv3882: Pakjes meldt vlak vóór de editie
    await appNieuwsKeten.catch(function () {});
    const regels = AN.editieRegels(appNieuwsLees(), 'avond', t.datum, o.nu || Date.now());
    if (!regels.length) {
      await appNieuwsWijzig(function (s, nu) { return AN.editieMarkeer(s, 'avond', t.datum, [], nu); });
      schrijfLog(nu() + ' app-nieuws avond=' + t.datum + ' regels=0 bericht=nee');
      return { regels: 0, bericht: false };
    }
    const e = AN.editieTekst(regels);
    const r = await (o.stuur || S.berichtIntern)({ kanaal: 'hoofd', bron: 'apps-avond', klasse: 'normaal', soort: 'dag', tekst: '📬 Uit je Apps (avond)\n\n' + e.tekst, sleutel: 'apps-avond:' + t.datum });
    if (!r || r.status !== 200) throw new Error('bericht niet bezorgd (' + (r && r.status) + ')');
    await appNieuwsWijzig(function (s, nu) { return AN.editieMarkeer(s, 'avond', t.datum, e.mee, nu); });
    schrijfLog(nu() + ' app-nieuws avond=' + t.datum + ' regels=' + e.mee.length + ' over=' + e.over + ' bericht=ja');
    return { regels: e.mee.length, bericht: true };
  } catch (e) { logError('app-nieuws-avond', e); return { fout: true }; }
  finally { loketAvondBezig = false; }
}
if (AN && typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { loketAvondTik(); }, 5 * 60000).unref(); }   // poortblok-toetsen laden dit zonder SERVER_ECHT
function appNieuwsInfo() {
  if (!AN) return { aan: false };
  try {
    const s = appNieuwsLees(), nu = Date.now(), l = AN.lijst(s, {}, nu);
    const per = {}; l.forEach(function (r) { per[r.laan] = (per[r.laan] || 0) + 1; });
    const ed = s.edities || {};
    return { aan: true, regels: per, ongezien: l.filter(function (r) { return !r.gezien_op; }).length, loket_fout: appNieuwsStand.loketFout, teller_fout: appNieuwsStand.tellersFout,
      ochtend: ed.ochtend || null, avond: ed.avond || null };   // wv3815: laatste editie (dag, op, aantal; geen tekst)
  } catch (e) { return { aan: true, fout: true }; }
}
  return { AN, appNieuwsGezienRoute, appNieuwsInfo, appNieuwsInstelRoute, appNieuwsLees, appNieuwsRoute, appNieuwsTellersRoute, loketBezoek, loketMeld, loketOchtendEditie, loketOvergang, ochtendBufferZet };
};
