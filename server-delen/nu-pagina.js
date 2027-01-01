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
  // via S.<naam> (bestaat pas later in server.js): appActiesNu, appSbRpc, appVandaag, appVandaagLaatst, appVjGroepVelden, appVjIsSocev, appVjKort, appVjPunten, appVjSplitsing, appVjTerugMs, appVjVerplaatst, appVjZichtbaar, appWeiger, appYmd, appBriefingActiePunten, telRitNu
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
  // wv4793: rooster apart (ja | nee | onbekend): het dagschema van de seintjes kijkt alleen naar het rooster (ontwerp § 5), de locatie geeft de naam
  const data = { praktijkdag: !!dienst || !!opWerk, praktijk: opWerk || dienst || null, bron: dienst ? 'rooster' : opWerk ? 'locatie' : roosterFout ? 'onbekend' : 'geen', opWerk: !!opWerk,
    rooster: dienst ? 'ja' : roosterFout ? 'onbekend' : 'nee', dienst: dienst || null };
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

// wv4793: alles wat op David wacht (actielijstje + open kaarten), met het moment en de rit; gedeeld door GET /app/nu, het Voor jou-seintje
// (11:30/16:30, de eerste drie punten) en de rit-ronde. Een bron die niet te lezen is, staat in fouten (kaarten null = niet te lezen).
// snel (wv5104): het actielijstje zoals de pod het vandaag het laatst las en het laatst bekende moment, zonder nieuwe aanroep naar buiten; de kaarten komen zoals altijd
// uit appVjPunten (databank met eigen geheugen, 36 ms); null = er is nog niets van vandaag
async function appNuVerzamel(nu, apparaat, snel) {
  const vandaag = S.appYmd(nu);
  const fouten = [];
  let acties = null, kaarten = [], moment = { praktijkdag: false, praktijk: null, bron: 'onbekend', opWerk: false, rooster: 'onbekend', dienst: null }, rit = { rijdt: null };
  const laatst = snel ? S.appVandaagLaatst(nu) : null;
  if (snel && !(laatst && laatst.acties && appStaat.nuMoment && appStaat.nuMoment.vandaag === vandaag)) return null;
  await Promise.all([
    (snel ? Promise.resolve(laatst) : S.appVandaag()).then(function (d) { acties = S.appActiesNu(d.acties); if (!d.acties) fouten.push('het actielijstje is nu niet te lezen'); },
      function (e) { logError('app-nu', e); fouten.push('het actielijstje is nu niet te lezen'); }),
    S.appVjPunten().then(function (l) { kaarten = l; }, function (e) { logError('app-nu', e); kaarten = null; fouten.push('Voor jou is nu niet te lezen'); }),
    (snel ? Promise.resolve(appStaat.nuMoment.data) : appNuMoment(vandaag)).then(function (m) { moment = m; }, function (e) { logError('app-nu', e); }),
  ]);
  // wv5330: de actiepunten uit het ochtendbericht staan in de app ook onder Vandaag. Apart van alle: het blok, de seintjes en de rit-ronde tellen ze niet mee.
  let briefing = [];
  if (!snel && typeof S.appBriefingActiePunten === 'function') {
    try { briefing = (await S.appBriefingActiePunten()).punten.filter(function (p) { return !p.stand; }).map(function (p) { return { sleutel: p.id, bron: 'briefing', titel: p.titel, entiteit: null, onder: p.rubriek, deadline: null, vraag: false, af: false }; }); }
    catch (e) { logError('app-nu', e); fouten.push('de punten uit je briefing zijn nu niet te lezen'); }
  }
  try { rit = S.telRitNu() || rit; } catch (e) { logError('app-nu', e); }
  const alle = appNuActies(acties).map(function (p, i) { return Object.assign(p, { volg: 1000 + i }); })
    .concat(kaarten ? appNuKaarten(kaarten, vandaag, nu, apparaat) : []);
  return { vandaag: vandaag, alle: alle, briefing: briefing, kaarten: kaarten, moment: moment, rit: rit, fouten: fouten, klok: appNuKlok(nu), gelezen: laatst ? laatst.op : nu };
}
// Het blok van een tijdstip (klok k) en de indeling erin
function appNuBlok(v, k, rijdt) {
  k = k || v.klok;
  const blok = nuBlok().blokNu({ dag: k.dag, min: k.min, praktijkdag: v.moment.praktijkdag, rijdt: rijdt === undefined ? v.rit.rijdt === true : rijdt === true });
  const r = nuBlok().indeel(v.alle, { vandaag: v.vandaag, blok: blok });
  r.naam = nuBlok().blokNaam(r.blok, { min: k.min, praktijkdag: v.moment.praktijkdag, praktijk: v.moment.praktijk });
  return r;
}

// wv5489: functie die van een kaart zegt op welke plek hij pas kan (null = nu); zelfde moment en blok als de pagina Nu
async function appNuPlek(nu) {
  const vandaag = S.appYmd(nu), m = await appNuMoment(vandaag), k = appNuKlok(nu);
  let rijdt = false;
  try { rijdt = (S.telRitNu() || {}).rijdt === true; } catch (e) { logError('app-nu', e); }
  const ctx = { vandaag: vandaag, blok: nuBlok().blokNu({ dag: k.dag, min: k.min, praktijkdag: m.praktijkdag, rijdt: rijdt }), praktijkdag: m.praktijkdag, opWerk: m.opWerk };
  return function (p) { return nuBlok().plekNodig(p, ctx); };
}

async function appNuRoute(req, res, a, snel) {
  res._app.stil = true;   // de app leest bij openen en op Ververs
  const nu = Date.now();
  const v = await appNuVerzamel(nu, a && a.id, snel);
  if (!v) return appStuur(res, 200, { ok: true, leeg: true });   // wv5104: GET /app/nu/snel, nog niets van vandaag
  const k = v.klok, moment = v.moment, vandaag = v.vandaag;
  let r;
  try { r = appNuBlok(v, k); } catch (e) { logError('app-nu', e); return S.appWeiger(res, 503, 'je lijst is nu niet in te delen', 'nu indeel'); }
  const vorm = function (p) {
    const x = { sleutel: p.sleutel, bron: p.bron, titel: p.titel, bij: p.onder ? (p.entiteit ? p.entiteit + ' · ' + p.onder : p.onder) : p.entiteit || null,
      kopje: p.kopje, blok: p.thuisblok, deadline: p.deadline, verlopen: p.verlopen, mee: p.mee, vraag: p.vraag, simpel: p.simpel, af: !!p.af };
    if (p.bron === 'actie') { x.datum = p.datum; x.actie = p.actie; }
    else { x.id = p.id; x.status = p.status; x.soort = p.soort; x.terug_ms = p.terug_ms; }
    return x;
  };
  appStuur(res, 200, { ok: true, blok: r.blok, naam: r.naam,
    vandaag: vandaag, praktijkdag: moment.praktijkdag, praktijkdag_bron: moment.bron, rijdt: v.rit.rijdt === true,
    kopjes: nuBlok().KOPJES, volgorde: nuBlok().KOPJE_VOLGORDE, punten: r.punten.map(vorm), overig: r.overig.map(vorm), ook: r.ook,
    open: r.punten.filter(function (p) { return !p.af; }).length, fouten: v.fouten, bijgewerkt: new Date(snel ? v.gelezen : nu).toISOString(), ...(snel ? { oud: true } : {}) });
}
// wv4793 (ontwerp § 4 Onderweg): de route- en belpunten uit het actielijstje voor de rit-ronde (nu-blok: thuisblok rit), open en niet
// afgehandeld. Elk punt krijgt een vast getal-id (Onderweg 6.8 neemt alleen een positief getal) en een tekst_id over de hele regel;
// gedaan gaat via de bestaande knop van het actielijstje (POST /app/actie, keuze gedaan). null = het lijstje is niet te lezen.
const APP_NU_RIT_ID_VAN = 900000000;   // kaart-id's in de databank blijven ver hieronder; /tel lijst=woord neemt tot 999999999
function appNuRitId(datum, positie) {
  let h = 0x811c9dc5;
  const s = String(datum) + ':' + String(positie);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return APP_NU_RIT_ID_VAN + (h % 99999999) + 1;
}
async function appNuRitActies() {
  const d = await S.appVandaag();
  if (!d || !d.acties) return null;
  const vandaag = S.appYmd(Date.now());
  const punten = appNuActies(S.appActiesNu(d.acties)).filter(function (p) { return !p.af && p.actie && p.actie.knoppen; });
  const uit = [];
  punten.forEach(function (p) {
    const x = nuBlok().indeling(p);
    if (x.blok !== 'rit') return;
    uit.push({ id: appNuRitId(p.datum, p.actie.positie), datum: p.datum, positie: p.actie.positie, titel: p.titel, entiteit: p.entiteit, kopje: x.kopje,
      deadline: p.deadline, regel: String(p.actie.regel || ''), verlopen: !!p.deadline && p.deadline < vandaag });
  });
  // eerst wat verlopen is of het eerst moet, dan de volgorde van het lijstje
  return uit.sort(function (a, b) { return (a.deadline || '9999') < (b.deadline || '9999') ? -1 : (a.deadline || '9999') > (b.deadline || '9999') ? 1 : 0; });
}
// wv4833 (David 15-12-2026 16:58 in de auto, "Ja, en bouw door" 17:28): Socev kon in een [AUTO]-beurt niet zien wat er in het blok Nu
// staat. POST /smal/nu {blok?} geeft dezelfde indeling als GET /app/nu, maar als tekst: alleen open punten (niets afgehandeld), zonder
// knoppen, actie-object of kaartstatus. blok: 'nu' (zoals de app: rit als Onderweg een rit meldt), of vast 'rit' | 'thuis' | 'werk' |
// 'weekend' | 'alles' (in de auto vraagt Socev rit, ook als Onderweg nog geen rit meldt). Alleen lezen; hier komt geen knop bij.
const APP_NU_SMAL_BLOK = ['nu', 'rit', 'thuis', 'werk', 'weekend', 'alles'];
async function appNuSmal(d) {
  d = d || {};
  const vraag = d.blok == null || d.blok === '' ? 'nu' : String(d.blok);
  if (APP_NU_SMAL_BLOK.indexOf(vraag) < 0) return { status: 400, j: { ok: false, fout: 'blok is een van: ' + APP_NU_SMAL_BLOK.join(', ') } };
  const nu = Date.now();
  const v = await appNuVerzamel(nu, null);
  const k = v.klok;
  let r;
  try {
    if (vraag === 'nu') r = appNuBlok(v, k);
    else {
      r = nuBlok().indeel(v.alle, { vandaag: v.vandaag, blok: vraag });
      r.naam = nuBlok().blokNaam(r.blok, { min: k.min, praktijkdag: v.moment.praktijkdag, praktijk: v.moment.praktijk });
    }
  } catch (e) { logError('smal-nu', e); return { status: 503, j: { ok: false, fout: 'je lijst is nu niet in te delen' } }; }
  const vorm = function (p) {
    const x = { sleutel: p.sleutel, titel: p.titel, bij: p.onder ? (p.entiteit ? p.entiteit + ' · ' + p.onder : p.onder) : p.entiteit || null,
      kopje: nuBlok().KOPJES[p.kopje] || p.kopje || null, blok: p.thuisblok || null, deadline: p.deadline || null,
      verlopen: !!p.verlopen, vandaag_of_morgen: !!p.mee, vraag: !!p.vraag, bron: p.bron === 'kaart' ? 'Voor jou' : 'lijstje' };
    return x;
  };
  const open = function (p) { return !p.af; };
  const punten = r.punten.filter(open).map(vorm);
  const overig = r.overig.filter(open);
  const ook = { werk: 0, rit: 0, thuis: 0 };
  overig.forEach(function (p) { if (ook[p.thuisblok] !== undefined) ook[p.thuisblok]++; });
  return { status: 200, j: { ok: true, blok: r.blok, naam: r.naam, gevraagd: vraag, rijdt: v.rit.rijdt === true, vandaag: v.vandaag,
    praktijkdag: v.moment.praktijkdag, open: punten.length, punten: punten, ook: ook,
    briefing: vraag === 'alles' ? (v.briefing || []).map(function (p) { return { sleutel: p.sleutel, titel: p.titel, kopje: p.onder }; }) : undefined,
    fouten: v.fouten, bijgewerkt: new Date(nu).toISOString() } };
}
  return { appNuPlek, appNuMoment, appNuRoute, appNuVerzamel, appNuBlok, appNuRitActies, appNuRitId, appNuSmal };
};
