'use strict';
// server-delen/seintjes-direct-gebundeld.js — uit server.js geknipt (regels 18817–18995 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_GEZIEN, APP_SEINTJE_EXTRA_DOEL, APP_UIT, BERICHT_BEZIG_MAX, BERICHT_BUNDEL_MS, BERICHT_HERPLAN_MS, BERICHT_INVOER_MS, BERICHT_KANALEN, BERICHT_KIJKT_MARGE_MS, BERICHT_KIJKT_MS, SOW, SS, appGezienDavid, appGoedkeurder, appLeesStreng, appPushAlle, appPushMag, appRegister, appStaat, berichtIndex, berichtIndexBewaar, berichtNieuwLaatst, berichtPushGewenst, fs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appSeintjeVraagStand
// ── seintjes: direct, gebundeld (1 per kanaal per 10 min) of om 07:00 (machinekamer 23–07) ──
function berichtUur() { return Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' })); }
function berichtStilleUren(kanaal) { if (kanaal !== 'machinekamer') return false; const u = berichtUur(); return u >= 23 || u < 7; }
function berichtTot7(nu) {
  const d = new Date(nu);
  const delen = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).forEach(function (p) { delen[p.type] = Number(p.value); });
  const uren = (7 - delen.hour + 24) % 24 || 24;
  return Math.max(60000, uren * 3600000 - delen.minute * 60000 - delen.second * 1000);
}
function berichtPushStaat(kanaal) {
  const s = appStaat.berichtPush || (appStaat.berichtPush = {});
  return s[kanaal] || (s[kanaal] = { laatst: 0, timer: null, tot: 0, wachtend: [] });
}
function berichtPushZet(ids, uit) {
  const idx = berichtIndex();
  ids.forEach(function (id) { if (idx[id]) idx[id].push = Object.assign({ op: new Date().toISOString() }, uit); });
  berichtIndexBewaar();
}
// wv3680 (3C02): ging elk bericht in dit seintje over één doel (nu: alleen het actielijstje), dan dat doel; anders null (gewoon het kanaal).
function berichtPushDoel(kanaal, ids) {
  let idx;
  try { idx = berichtIndex(); } catch (e) { return null; }
  const rijen = (ids || []).map(function (id) { return idx[id]; });
  if (!rijen.length || rijen.some(function (r) { return !r; })) return null;
  const namen = Object.keys(APP_SEINTJE_EXTRA_DOEL);
  for (const n of namen) {
    const ex = APP_SEINTJE_EXTRA_DOEL[n];
    if (ex.kanaal === kanaal && rijen.every(function (r) { return ex.bronnen.indexOf(r.bron) >= 0; })) return n;
  }
  return null;
}
async function berichtPushNu(kanaal, ids) {
  // wv292 (Fable wv263 #10): noodstop tussen aankomst en seintje: geen seintje naar een app die uit staat
  if (fs.existsSync(APP_UIT)) return berichtPushZet(ids, { klaar: true, verstuurd: 0, noodstop: true });
  // wv5086: een vraag die intussen beantwoord is, nooit meer melden; blijft er niets over, dan geen seintje
  const open = (ids || []).filter(function (id) { try { const r = berichtIndex()[id]; return !(r && r.soort === 'vraag' && S.appSeintjeVraagStand(id, r.vraag_hash) === 'dicht'); } catch (e) { logError('seintje-soort', e); return true; } });
  if (ids && ids.length && !open.length) return berichtPushZet(ids, { klaar: true, verstuurd: 0, overbodig: true, reden: 'beantwoord' });
  const alleIds = ids;
  ids = open;
  let uit = [];
  let gooide = false;
  const doel = berichtPushDoel(kanaal, ids);   // wv3680
  let soort;   // wv4121: vraag gaat voor; dringend zonder vraag = storing (zie seintje-soort.js)
  try { const ss = SS(), idx = berichtIndex(); soort = ss ? ss.soortVanBerichten(kanaal, (ids || []).map(function (id) { return idx[id]; })) : undefined; } catch (e) { logError('seintje-soort', e); }
  let items;
  try { const idx = berichtIndex(); items = (ids || []).filter(function (id) { return soort !== 'vraag' || (idx[id] || {}).soort === 'vraag'; }).map(function (id) { return { id: id, v: (idx[id] || {}).vraag_hash }; }); } catch (e) {}
  const extra = doel || soort ? { doel: doel || undefined, soort: soort, items: items } : undefined;
  // wv4740 (K4): onderwerp (vast sjabloon per bron, ≤ 40) en Later alleen als elk bericht in de bundel Later toestaat
  try {
    const O = SOW(), idx = berichtIndex(), rijen = (ids || []).map(function (id) { return idx[id]; }).filter(Boolean);
    if (O && extra && rijen.length) {
      const ow = O.bundel(rijen);
      if (ow) { extra.onderwerp = ow; if (rijen.every(function (r) { return r.ow_later === true; })) extra.later = { kanaal: kanaal }; }
    }
  } catch (e) { logError('seintje-onderwerp', e); }
  try { uit = await appPushAlle('antwoord', 'antwoord ' + kanaal, function (id) { return appPushMag(id); }, extra); } catch (e) { logError('bericht-push', e); gooide = true; }   // wv804: alleen-Pixel
  const verstuurd = uit.filter(function (r) { return r && r.ok; }).length;
  // wv292 (Fable wv263 #7): faalden alle pushdiensten, dan het volgende bericht niet bundelen (n8n ziet het dan na 1 min)
  berichtPushStaat(kanaal).mislukt = verstuurd === 0 && (uit.length > 0 || (gooide && berichtPushGewenst() > 0));   // Fable wv292 #6
  berichtPushZet(alleIds, Object.assign({ klaar: true, verstuurd: verstuurd, pogingen: uit.length }, uit.rust ? { rust: uit.rust } : {}));   // wv4702: rust = niet gezoemd (vorig seintje lag er nog)
}
function berichtPlanTimer(kanaal, tot) {
  const k = berichtPushStaat(kanaal);
  if (k.timer && k.tot <= tot) return k.tot;
  if (k.timer) clearTimeout(k.timer);
  k.tot = tot;
  k.timer = setTimeout(function () { berichtBundelAf(kanaal); }, Math.max(50, tot - Date.now()));
  if (k.timer.unref) k.timer.unref();
  return tot;
}
// Einde van een bundel of 07:00: één seintje, maar alleen als de Pixel (de goedkeurder) de tab niet al zag na het jongste bericht.
function berichtBundelAf(kanaal) {
  const k = berichtPushStaat(kanaal);
  k.timer = null; k.tot = 0;
  const idx = berichtIndex();
  const ids = k.wachtend.filter(function (id) { return idx[id]; });
  k.wachtend = [];
  if (!ids.length) return;
  if (fs.existsSync(APP_UIT)) return berichtPushZet(ids, { klaar: true, verstuurd: 0, noodstop: true });   // wv292 (Fable wv263 #10)
  if (berichtStilleUren(kanaal)) { k.wachtend = ids; berichtWachtZet(ids, berichtPlanTimer(kanaal, Date.now() + berichtTot7(Date.now()))); return; }
  const jongste = Math.max.apply(null, ids.map(function (id) { return Date.parse(idx[id].t); }));
  if (berichtGezienDoorDavid(kanaal, jongste)) { k.uitstel = 0; return berichtPushZet(ids, { klaar: true, verstuurd: 0, overbodig: true }); }
  // wv804 Fable M1: David nog bezig = uitstellen (± 70 s, controle_na schuift mee), hooguit 3×; daarna alleen op gezien beslissen
  if (berichtDavidBezig(Date.now()) && (k.uitstel || 0) < BERICHT_BEZIG_MAX) {
    k.uitstel = (k.uitstel || 0) + 1;
    k.wachtend = ids;
    berichtWachtZet(ids, berichtPlanTimer(kanaal, Date.now() + BERICHT_KIJKT_MS + BERICHT_KIJKT_MARGE_MS));
    return;
  }
  k.uitstel = 0;
  k.laatst = Date.now();
  berichtPushNu(kanaal, ids).catch(function (e) { logError('bericht-push', e); });
}
function berichtWachtZet(ids, tot) {
  const idx = berichtIndex();
  ids.forEach(function (id) { if (idx[id]) idx[id].push = { klaar: false, uitgesteld_tot: new Date(tot).toISOString() }; });
  berichtIndexBewaar();
}
// Beslist bij aankomst; het seintje zelf gaat pas na het antwoord aan n8n (Fable § 8 #3).
function berichtPushPlan(id, kanaal, klasse, seintje) {
  if (klasse === 'stil') { berichtPushZet([id], { klaar: true, verstuurd: 0, overbodig: true, reden: 'stil' }); return { direct: false, uitgesteld: null }; }
  // wv804 (ontwerp § 1): soort zonder seintje (archief, machinekamervraag): klaar, geen bundeltimer
  if (seintje === false) { berichtPushZet([id], { klaar: true, verstuurd: 0, overbodig: true, reden: 'soort' }); return { direct: false, uitgesteld: null }; }
  const k = berichtPushStaat(kanaal), nu = Date.now();
  if (klasse === 'dringend') { berichtWachtZet([id], nu); return { direct: true, uitgesteld: null }; }   // storingsalarmen: direct, ook 23–07 (Fable § 8 #5)
  let tot = 0;
  if (berichtStilleUren(kanaal)) tot = nu + berichtTot7(nu);
  else if (k.mislukt) tot = 0;   // wv292 (Fable wv263 #7): na een mislukt seintje niet bundelen; direct, zodat n8n het na 1 min ziet
  else if (nu - k.laatst < BERICHT_BUNDEL_MS) tot = k.laatst + BERICHT_BUNDEL_MS;
  else {
    // wv292 (Fable wv263 #13): de Pixel heeft de app open (poll < 1 min geleden): wachten tot na zijn volgende poll; zag hij de
    // tab dan, dan geen seintje (overbodig), anders alsnog (hooguit ± 70 s later). Dringend gaat hierboven al direct.
    // wv804: berichtDavidBezig (Pixel pollt, of echte invoer elders < 2 min) vervangt berichtPixelKijkt
    const kijkt = berichtDavidBezig(nu);
    if (kijkt) tot = kijkt + BERICHT_KIJKT_MS + BERICHT_KIJKT_MARGE_MS;
  }
  if (!tot) {
    // Fable-review wv292 #3: wacht er nog een uitgesteld seintje (Pixel keek, of na een mislukking), dan één seintje voor alles, nu
    if (k.timer && k.wachtend.length) { clearTimeout(k.timer); k.timer = null; k.tot = 0; k.wachtend.push(id); berichtWachtZet([id], nu); return { direct: true, gebundeld: true, uitgesteld: null }; }
    k.laatst = nu; berichtWachtZet([id], nu); return { direct: true, uitgesteld: null };
  }   // klaar:false vóór het seintje: een herstart ertussen plant het opnieuw (Fable wv263 #3)
  k.wachtend.push(id);
  tot = berichtPlanTimer(kanaal, tot);
  berichtWachtZet([id], tot);
  return { direct: false, uitgesteld: new Date(tot).toISOString() };
}
// Na een herstart: wat nog op een gebundeld seintje wachtte, opnieuw plannen (anders blijft het stil en ziet n8n nooit "klaar").
function berichtHerplan() {
  try {
    const idx = berichtIndex(), nu = Date.now();
    Object.keys(idx).forEach(function (id) {
      const b = idx[id];
      if (!b.push || b.push.klaar !== false || !BERICHT_KANALEN[b.kanaal]) return;   // push null kan niet meer: berichtPushPlan zet klaar:false vóór het antwoord
      // meer dan een uur over tijd (pod lang weg): geen seintje achteraf meer; n8n is allang voorbij zijn controles
      if (Date.parse(b.push.uitgesteld_tot) < nu - 3600000) { b.push = { klaar: true, verstuurd: 0, verlopen: true }; berichtIndexBewaar(); return; }
      const k = berichtPushStaat(b.kanaal);
      if (k.wachtend.indexOf(id) < 0) k.wachtend.push(id);
      const tot = berichtPlanTimer(b.kanaal, Math.max(nu + BERICHT_HERPLAN_MS, Date.parse(b.push.uitgesteld_tot) || 0));
      berichtWachtZet([id], tot);   // Fable-review wv292 #2: uitgesteld_tot (en dus controle_na) volgt de nieuwe planning
    });
  } catch (e) { logError('bericht-herplan', e); }
}
setTimeout(berichtHerplan, BERICHT_HERPLAN_MS).unref();

// wv804 (ontwerp § 2, vervangt berichtPixelKijkt): is David bezig? De Pixel pollde < 60 s geleden (de app pollt alleen zichtbaar):
// dan die poll; anders meldde een ander apparaat < 2 min geleden echte invoer (POST /app/aanwezig; vaste plek alleen met open slot):
// dan nu (de wachttijd loopt vanaf nu). Niet bezig: 0.
function berichtDavidBezig(nu) {
  try {
    const p = appGoedkeurder(appRegister());
    const keek = p ? berichtNieuwLaatst()[p.id] || 0 : 0;
    if (p && nu - keek < BERICHT_KIJKT_MS) return keek;
    const aw = appStaat.aanwezig || {};
    return Object.keys(aw).some(function (id) { return (!p || id !== p.id) && nu - aw[id] < BERICHT_INVOER_MS; }) ? nu : 0;
  } catch (e) { return 0; }
}
// wv804 (ontwerp § 2, vervangt berichtGezienPixel): David zag het kanaal ná t: gezien-david.json, of (overgang: een oude app stuurt nog
// geen door_david) de goedkeurder zette de tab per apparaat op gezien. Een ander apparaat zonder door_david telt niet (Fable § 8 #6).
function berichtGezienDoorDavid(kanaal, t) {
  const gd = appGezienDavid();
  const g = gd && gd.tabs[kanaal];
  if (g && Date.parse(g) >= t) return true;
  try {
    const p = appGoedkeurder(appRegister());
    if (!p) return false;
    const gp = (appLeesStreng(APP_GEZIEN, {})[p.id] || {})[kanaal];
    return !!gp && Date.parse(gp) >= t;
  } catch (e) { return false; }
}
// wv804: een (willekeurig) apparaat zette de tab per apparaat op gezien ná t (alleen informatief in /bericht/stand)
function berichtGezienErgens(kanaal, t) {
  try {
    const alle = appLeesStreng(APP_GEZIEN, {});
    return Object.keys(alle).some(function (id) { const g = (alle[id] || {})[kanaal]; return !!g && Date.parse(g) >= t; });
  } catch (e) { return false; }
}

const BERICHT_SLOT = {};   // per id een keten: bestanden van één bericht na elkaar (meta.json lezen-schrijven)
function berichtNaElkaar(id, fn) {
  const vorig = BERICHT_SLOT[id] || Promise.resolve();
  const p = vorig.then(fn, fn);
  BERICHT_SLOT[id] = p.catch(function () {}).then(function () { if (BERICHT_SLOT[id] === p) delete BERICHT_SLOT[id]; });
  return p;
}
  return { berichtBundelAf, berichtDavidBezig, berichtGezienDoorDavid, berichtGezienErgens, berichtNaElkaar, berichtPushNu, berichtPushPlan, berichtPushStaat, berichtTot7, berichtUur };
};
