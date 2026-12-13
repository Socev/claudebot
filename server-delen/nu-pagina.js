'use strict';
// server-delen/nu-pagina.js — wv4792 (bouwstap 2 van wv4790 "Voor jou op tijd en plek"; David 13-12-2026 19:35/19:41, "Ja, en bouw door" 20:21).
// GET /app/nu: alles wat op David wacht als één takenlijst, ingedeeld op het blok van nu (werk / rit / thuis / weekend; nu-blok.js).
// Bronnen zijn dezelfde als die van /app/vandaag (het actielijstje, alle groepen behalve bewust wachtend: wacht op iemand en Socev doet)
// en /app/voor-jou (open kaarten, zoals appVjZichtbaar; Socev zelf telt niet mee, zoals in de lijst). Alleen lezen: de knoppen in de app
// gaan langs de bestaande routes (POST /app/vandaag/actie en de Voor jou-routes), hier komt niets nieuws bij. Geen maximum, geen slice.
// Blok van nu: Onderweg-rit (telRitNu) > weekend > praktijkdag uit het artsenrooster (sb_kalender_tijdlijn, DS-dienst, zoals het
// weerbericht: weer-ochtend.js dagBeeld) met terugval locatie_nu = werk (≤ 30 min). De locatie geeft alleen de naam ("op Tolgaarde").
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStaat, appStuur, logError } = S;
  // via S.<naam> (bestaat pas later in server.js): appActiesNu, appSbRpc, appVandaag, appVjGroepVelden, appVjIsSocev, appVjKort, appVjPunten, appVjSplitsing, appVjTerugMs, appVjVerplaatst, appVjZichtbaar, appWeiger, appYmd, telRitNu
let NU_BLOK_MOD = null, NU_DAGBEELD = null;
const nuBlok = function () { return NU_BLOK_MOD || (NU_BLOK_MOD = require('./nu-blok.js')); };
const nuDagBeeld = function () { if (!NU_DAGBEELD) NU_DAGBEELD = require('./weer-ochtend.js')._intern.dagBeeld; return NU_DAGBEELD; };
const APP_NU_MOMENT_MS = 5 * 60 * 1000;
const APP_NU_NIET_HIER = ['wacht', 'socev'];   // actielijstje: bewust wachtend (wacht op iemand, Socev doet het)

function appNuKlok(nu) {
  const d = new Date(nu);
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = function (t) { const x = f.find(function (y) { return y.type === t; }); return x ? x.value : ''; };
  return { dag: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), min: Number(g('hour')) * 60 + Number(g('minute')) };
}
const appNuPraktijk = function (p) { p = String(p || ''); return /groenhouten/i.test(p) ? 'Groenhouten' : /tolgaarde/i.test(p) ? 'Tolgaarde' : null; };

// Praktijkdag en plek; 5 min bewaard (het rooster wijzigt zelden, de locatie elke ± 10 min)
async function appNuMoment(vandaag) {
  const c = appStaat.nuMoment;
  if (c && c.vandaag === vandaag && Date.now() - c.op < APP_NU_MOMENT_MS) return c.data;
  let rooster = null, roosterFout = false, loc = null;
  await Promise.all([
    S.appSbRpc('sb_kalender_tijdlijn', { p_van: vandaag, p_tot: vandaag }, 8000).then(function (r) { rooster = r; }, function (e) { logError('app-nu', e); roosterFout = true; }),
    S.appSbRpc('sb_app_locatie', {}, 8000).then(function (r) { loc = r; }, function (e) { logError('app-nu', e); }),
  ]);
  const opWerk = loc && loc.klasse === 'werk' && !loc.toekomst && loc.leeftijd_s !== null && Number.isFinite(Number(loc.leeftijd_s)) && Number(loc.leeftijd_s) <= 1800
    ? (appNuPraktijk(loc.plek) || 'de praktijk') : null;
  let dienst = null;
  if (!roosterFout) {
    try {
      const b = nuDagBeeld()(Array.isArray(rooster) ? rooster : [], vandaag, {});
      if (b.werk_bron === 'rooster') dienst = b.praktijk;
    } catch (e) { logError('app-nu', e); roosterFout = true; }
  }
  const data = { praktijkdag: !!dienst || !!opWerk, praktijk: opWerk || dienst || null, bron: dienst ? 'rooster' : opWerk ? 'locatie' : roosterFout ? 'onbekend' : 'geen', opWerk: !!opWerk };
  appStaat.nuMoment = { vandaag: vandaag, op: Date.now(), data: data };
  return data;
}

// Het actielijstje (daglijst + weekstapel) als punten
function appNuActies(acties) {
  const uit = [], gezien = new Set();
  if (!acties) return uit;
  const lijsten = [{ datum: acties.datum, items: acties.items || [] }];
  if (acties.stapel) lijsten.push({ datum: acties.stapel.datum, items: acties.stapel.items || [] });
  lijsten.forEach(function (l) {
    l.items.forEach(function (x) {
      if (!x || APP_NU_NIET_HIER.indexOf(x.groep) >= 0) return;
      // dezelfde taak in daglijst én weekstapel = één punt; ontdubbeld op de hele regel (met entiteit en termijn, Codex MOET 1), de
      // daglijst eerst. Ook een afgehandelde daglijstregel telt mee, zodat zijn tweeling in de stapel niet als open terugkomt.
      const dubbel = String(x.regel || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (gezien.has(dubbel)) return;
      gezien.add(dubbel);
      const af = !x.knoppen;
      if (af && !(x.terug_ms > 0)) return;   // al afgehandeld of later gekozen: niet in de lijst (net gekozen: met Terug)
      const r = nuBlok().uitRegel(x.regel);
      uit.push({ sleutel: 'a:' + l.datum + ':' + x.positie, bron: 'actie', titel: r.titel, entiteit: r.entiteit, onder: r.onder,
        groep: null, waar: null, deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(x.hard || '')) ? x.hard : null,
        vraag: !!x.vraag, simpel: !x.vraag, af: af, datum: l.datum, actie: x });
    });
  });
  return uit;
}

// Open Voor jou-kaarten als punten (zoals de lijst van /app/voor-jou/kanaal, zonder de 40-grens)
function appNuKaarten(punten, vandaag, nu, apparaat) {
  const split = S.appVjSplitsing(), verplaatst = S.appVjVerplaatst();
  const uit = [];
  (punten || []).forEach(function (p, i) {
    if (!p || (split && S.appVjIsSocev(p))) return;
    const zicht = S.appVjZichtbaar(p, vandaag, nu);
    const terug = S.appVjTerugMs(p.id, nu, apparaat);
    if (!zicht && !(terug > 0)) return;
    const k = S.appVjKort(p, vandaag), g = S.appVjGroepVelden(p, verplaatst, vandaag) || {};
    if (g.voorbij) return;   // een afspraak die alleen informeerde en voorbij is (Afgehandeld en voorbij)
    uit.push({ sleutel: 'k:' + p.id, bron: 'kaart', id: p.id, titel: k.titel, entiteit: null, onder: g.bij || null, groep: g.groep || null,
      waar: typeof p.waar === 'string' ? p.waar : null, deadline: k.deadline || null, vraag: k.soort === 'besluit', simpel: !!g.simpel && k.soort === 'doen',
      af: !zicht, status: p.status, soort: k.soort, terug_ms: terug > 0 ? terug : 0, volg: i });
  });
  return uit;
}

async function appNuRoute(req, res, a) {
  res._app.stil = true;   // de app leest bij openen en op Ververs
  const nu = Date.now(), vandaag = S.appYmd(nu);
  const fouten = [];
  let acties = null, kaarten = [], moment = { praktijkdag: false, praktijk: null, bron: 'onbekend', opWerk: false }, rit = { rijdt: null };
  await Promise.all([
    S.appVandaag().then(function (d) { acties = S.appActiesNu(d.acties); if (!d.acties) fouten.push('het actielijstje is nu niet te lezen'); },
      function (e) { logError('app-nu', e); fouten.push('het actielijstje is nu niet te lezen'); }),
    S.appVjPunten().then(function (l) { kaarten = l; }, function (e) { logError('app-nu', e); kaarten = null; fouten.push('Voor jou is nu niet te lezen'); }),
    appNuMoment(vandaag).then(function (m) { moment = m; }, function (e) { logError('app-nu', e); }),
  ]);
  try { rit = S.telRitNu() || rit; } catch (e) { logError('app-nu', e); }
  const k = appNuKlok(nu);
  const blok = nuBlok().blokNu({ dag: k.dag, min: k.min, praktijkdag: moment.praktijkdag, rijdt: rit.rijdt === true });
  const alle = appNuActies(acties).map(function (p, i) { return Object.assign(p, { volg: 1000 + i }); })
    .concat(kaarten ? appNuKaarten(kaarten, vandaag, nu, a && a.id) : []);
  let r;
  try { r = nuBlok().indeel(alle, { vandaag: vandaag, blok: blok }); } catch (e) { logError('app-nu', e); return S.appWeiger(res, 503, 'je lijst is nu niet in te delen', 'nu indeel'); }
  const vorm = function (p) {
    const x = { sleutel: p.sleutel, bron: p.bron, titel: p.titel, bij: p.onder ? (p.entiteit ? p.entiteit + ' · ' + p.onder : p.onder) : p.entiteit || null,
      kopje: p.kopje, blok: p.thuisblok, deadline: p.deadline, verlopen: p.verlopen, mee: p.mee, vraag: p.vraag, simpel: p.simpel, af: !!p.af };
    if (p.bron === 'actie') { x.datum = p.datum; x.actie = p.actie; }
    else { x.id = p.id; x.status = p.status; x.soort = p.soort; x.terug_ms = p.terug_ms; }
    return x;
  };
  appStuur(res, 200, { ok: true, blok: r.blok, naam: nuBlok().blokNaam(r.blok, { min: k.min, praktijkdag: moment.praktijkdag, praktijk: moment.praktijk }),
    vandaag: vandaag, praktijkdag: moment.praktijkdag, praktijkdag_bron: moment.bron, rijdt: rit.rijdt === true,
    kopjes: nuBlok().KOPJES, volgorde: nuBlok().KOPJE_VOLGORDE, punten: r.punten.map(vorm), overig: r.overig.map(vorm), ook: r.ook,
    open: r.punten.filter(function (p) { return !p.af; }).length, fouten: fouten, bijgewerkt: new Date(nu).toISOString() });
}
  return { appNuMoment, appNuRoute };
};
