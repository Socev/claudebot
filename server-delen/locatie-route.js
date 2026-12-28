'use strict';
// server-delen/locatie-route.js — wv5318 (David 28-12-2026): de route van een rit uit Onderweg, en bij elke vraag in de auto waar hij is. Nieuw deel; patroon: LEESMIJ.md. Woorden: route-woorden.js.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appSbRpc, appStaat, appTeller, logError, telStuur, telWeiger } = S;
  // via S.<naam> (bestaat pas later in server.js): appVandaag, eindjesSql, telRitNu
// WAAROM. David: "sowieso op moment dat ik een vraag stel via Socev in de auto … De kracht zit in context!" HOE. Onderweg (7.2) stuurt elke minuut, en tijdens een vraag elke
// tien tellen, de punten van de rit als POST /tel/uit?lijst=route. Ze gaan eerst naar de databank (secondbrain.locatie_punt), dan staan ze hier in het geheugen; een vraag leest
// alleen dat geheugen en wacht dus nergens op. Is er geen route (oude Onderweg, locatie uit), dan de laatste meting van Tasker, met de tijd erbij.
// GRENS. Naar een model gaan alleen woorden: weg, plaats, richting, tijden. Coördinaten blijven in de databank en in dit geheugen.
const LR_PER_UUR = 720, LR_REGELS = 400, LR_UREN = 12 * 3600000, LR_BRON_MS = 90000;
const lrMem = appStaat.locatieRoute = appStaat.locatieRoute || { punten: [], ritten: {}, los: null, tasker: null, nav: null, plekken: [], afspraak: null, plekkenOp: 0, agendaOp: 0, taskerOp: 0, geladen: false, laatst: null, fout: null, vragen: 0 };
appStaat.tellers['tel-route'] = appStaat.tellers['tel-route'] || [];
let lrWoord = null; try { lrWoord = require('./route-woorden.js'); } catch (e) { logError('locatie-route', e); }
const lrGetal = function (v, a, b) { return typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b ? v : null; };
// Eén regel, streng nagekeken; null = overslaan (een rare regel houdt de rest niet tegen)
function lrRegel(x) {
  if (!x || typeof x !== 'object' || lrGetal(x.t, 1.7e12, 4e12) === null) return null; const t = Math.round(x.t);
  if (x.k === 'n') { const naam = typeof x.naam === 'string' ? x.naam.replace(/\s+/g, ' ').trim().slice(0, 80) : ''; return naam ? { k: 'n', t: t, naam: naam } : null; }
  const r = x.r === 0 ? 0 : lrGetal(x.r, 1.7e12, 4e12); if (r === null) return null;
  if (x.k === 'p') { const lat = lrGetal(x.lat, -90, 90), lon = lrGetal(x.lon, -180, 180), koers = lrGetal(x.koers, 0, 360); if (lat === null || lon === null) return null;
    return { k: 'p', r: r, t: t, lat: lat, lon: lon, acc: lrGetal(x.acc, 0, 1e6), spd: lrGetal(x.spd, 0, 120), koers: koers === null ? null : Math.round(koers), laadt: typeof x.laadt === 'boolean' ? x.laadt : null }; }
  if ((x.k !== 'b' && x.k !== 'e') || !r) return null;
  const vb = {}; if (x.verbruik && typeof x.verbruik === 'object') ['cpu_ms', 'gps_ms', 'wek_ms', 'auto_ms'].forEach(function (k) { const g = lrGetal(x.verbruik[k], 0, 1e13); if (g !== null) vb[k] = Math.round(g); });
  const bat = lrGetal(x.bat, 0, 100); return { k: x.k, r: r, t: t, reden: /^[a-z]{1,12}$/.test(x.reden) ? x.reden : null, bat: bat === null ? null : Math.round(bat), laadt: typeof x.laadt === 'boolean' ? x.laadt : null, verbruik: Object.keys(vb).length ? vb : null };
}
function lrNeem(l) {
  let nieuw = false; l.forEach(function (x) {
    if (x.k === 'n') { if (!lrMem.nav || x.t > lrMem.nav.t) lrMem.nav = { t: x.t, naam: x.naam }; return; }
    if (x.k === 'b') { lrMem.ritten[x.r] = lrMem.ritten[x.r] || {}; return; }
    if (x.k === 'e') { (lrMem.ritten[x.r] = lrMem.ritten[x.r] || {}).eind = x.t; return; }
    if (!x.r) { if (!lrMem.los || x.t > lrMem.los.t) lrMem.los = x; return; }
    lrMem.ritten[x.r] = lrMem.ritten[x.r] || {}; lrMem.punten.push(x); nieuw = true;
  });
  if (nieuw) { const grens = Date.now() - LR_UREN; let v = -1; lrMem.punten.sort(function (a, b) { return a.t - b.t; }); lrMem.punten = lrMem.punten.filter(function (x) { const mag = x.t > grens && x.t !== v; v = x.t; return mag; }).slice(-6000); }
  Object.keys(lrMem.ritten).forEach(function (id) { if (Number(id) < Date.now() - 2 * LR_UREN) delete lrMem.ritten[id]; });
}
async function locatieRouteRoute(res, t, tekst) {
  if (!appTeller('tel-route', LR_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'route: grens');
  let d; try { d = JSON.parse(tekst); } catch (e) { d = null; }
  if (!d || typeof d !== 'object' || !Array.isArray(d.regels) || d.regels.length > LR_REGELS) return telWeiger(res, 400, 'onbekende melding', 'route: inhoud');
  const l = d.regels.map(lrRegel).filter(Boolean); let uit;
  try { uit = await appSbRpc('sb_locatie_route', { p: { apparaat: t.id, regels: l } }); }
  catch (e) { logError('locatie-route', e); lrMem.fout = new Date().toISOString(); return telWeiger(res, 503, 'nu niet op te slaan', 'route: databank'); }   // de telefoon houdt zijn rij vast
  await lrLaad().catch(function () {}); lrNeem(l); lrMem.laatst = new Date().toISOString();
  const b = l.filter(function (x) { return x.k === 'b'; }).pop(), e = l.filter(function (x) { return x.k === 'e'; }).pop();   // alleen begin en einde in de audit; elk punt staat al in de databank
  if (res._tel) { res._tel.stil = !b && !e && l.length === d.regels.length; res._tel.reden = 'route' + (b ? ' begin ' + (b.reden || '') : '') + (e ? ' einde ' + (e.reden || '') : '') + ' · ' + l.length + ' regels' + (l.length < d.regels.length ? ' · ' + (d.regels.length - l.length) + ' overgeslagen' : ''); }
  telStuur(res, 200, { ok: true, nieuw: uit && uit.nieuw || 0 });
  locatieRouteWarm();
}
// Na een herstart midden in een rit: de punten van de laatste uren terug uit de databank. Eén keer; lukt het niet, dan bij de volgende melding weer.
let lrBezig = null;
function lrLaad() {
  if (lrMem.geladen) return Promise.resolve(); if (lrBezig) return lrBezig;
  lrBezig = (async function () {
    const P = await S.eindjesSql("select * from (select (extract(epoch from gemeten) * 1000)::bigint::text as t, coalesce(rit, 0)::text as r, lat, lon, nauwkeurigheid_m as acc, snelheid_ms as spd, koers from secondbrain.locatie_punt where gemeten > now() - interval '12 hours' order by gemeten desc limit 6000) x order by t");
    const R = await S.eindjesSql("select id::text as id, (extract(epoch from eind) * 1000)::bigint::text as eind from secondbrain.locatie_rit where begin > now() - interval '24 hours'");
    const N = await S.eindjesSql("select (extract(epoch from gekozen) * 1000)::bigint::text as t, naam from secondbrain.locatie_navigatie where gekozen > now() - interval '3 hours' order by gekozen desc limit 1");
    const g = function (v) { return v === null || v === undefined ? null : Number(v); };
    lrNeem(P.map(function (x) { return { k: 'p', t: Number(x.t), r: Number(x.r), lat: Number(x.lat), lon: Number(x.lon), acc: g(x.acc), spd: g(x.spd), koers: g(x.koers) }; }).concat(R.map(function (x) { return { k: x.eind ? 'e' : 'b', r: Number(x.id), t: x.eind ? Number(x.eind) : Number(x.id) }; }), N.map(function (x) { return { k: 'n', t: Number(x.t), naam: x.naam }; })));
    lrMem.geladen = true;
  })().catch(function (e) { logError('locatie-route-laad', e); throw e; }).finally(function () { lrBezig = null; });
  return lrBezig;
}
// Alles wat een vraag straks nodig heeft alvast klaar; draait mee met de hartslag van Onderweg in de auto. Nooit iets waar een vraag op wacht.
function locatieRouteWarm() { try { lrKlaarleggen(); } catch (e) { logError('locatie-route-warm', e); } }   // mag de hartslag van Onderweg nooit raken
function lrKlaarleggen() {
  const nu = Date.now(), stil = function (naam) { return function (e) { logError('locatie-route-' + naam, e); }; };
  if (!lrMem.geladen) lrLaad().catch(function () {});
  if (lrWoord) setImmediate(function () { try { lrWoord.wegen(); } catch (e) { logError('locatie-route-wegen', e); } });
  if (nu - lrMem.plekkenOp > 6 * 3600000) { lrMem.plekkenOp = nu; S.eindjesSql('select naam, klasse, lat, lon, straal_m from secondbrain.locatie_plekken').then(function (r) { lrMem.plekken = r.map(function (x) { return { naam: String(x.naam), klasse: x.klasse, lat: Number(x.lat), lon: Number(x.lon), straal: Number(x.straal_m) || 150 }; }); }, function (e) { lrMem.plekkenOp = 0; stil('plekken')(e); }); }
  if (nu - lrMem.taskerOp > LR_BRON_MS) { lrMem.taskerOp = nu; S.eindjesSql("select (extract(epoch from gemeten) * 1000)::bigint::text as t, lat, lon, nauwkeurigheid_m as acc, snelheid_ms as spd from secondbrain.locatie where bron = 'tasker' and gemeten > now() - interval '3 hours' and lat is not null order by gemeten desc limit 1").then(function (r) { const x = r[0]; lrMem.tasker = x ? { t: Number(x.t), lat: Number(x.lat), lon: Number(x.lon), acc: x.acc === null ? null : Number(x.acc), spd: x.spd === null ? null : Number(x.spd), koers: null } : null; }, stil('tasker')); }
  if (nu - lrMem.agendaOp > 10 * 60000 && typeof S.appVandaag === 'function') { lrMem.agendaOp = nu; Promise.resolve().then(function () { return S.appVandaag(); }).then(function (d) { lrMem.afspraken = (d && d.agenda && Array.isArray(d.agenda.vandaag) ? d.agenda.vandaag : []).filter(function (x) { return !x.hele_dag && x.locatie && Number.isFinite(Date.parse(x.start)); }).map(function (x) { return { t: Date.parse(x.start), om: x.van, titel: String(x.titel || 'afspraak').replace(/\s+/g, ' ').slice(0, 80), locatie: String(x.locatie).replace(/\s+/g, ' ').slice(0, 100) }; }); }, stil('agenda')); }
}
function lrStand(nu) {
  const ids = Object.keys(lrMem.ritten).map(Number).sort(function (a, b) { return b - a; }), id = ids[0], open = id && !lrMem.ritten[id].eind;
  const punten = id ? lrMem.punten.filter(function (p) { return p.r === id; }) : [], laatst = punten[punten.length - 1];
  let los = lrMem.los; if (lrMem.tasker && (!los || lrMem.tasker.t > los.t) && !(laatst && nu - laatst.t < 15 * 60000)) los = lrMem.tasker;   // Tasker alleen als Onderweg niets verser heeft
  if (los && laatst && laatst.t >= los.t) los = null;
  let sinds = null; try { const r = typeof S.telRitNu === 'function' ? S.telRitNu() : null; if (r && r.rijdt) sinds = Date.parse(r.sinds); } catch (e) { sinds = null; }
  return { punten: punten, loopt: !!open && !!laatst && nu - laatst.t < 30 * 60000, los: los, plekken: lrMem.plekken, nav: lrMem.nav, sinds: sinds, afspraak: (lrMem.afspraken || []).filter(function (x) { return x.t > nu - 10 * 60000 && x.t < nu + 5 * 3600000; }).sort(function (a, b) { return a.t - b.t; })[0] || null };
}
/* Waar is hij, in woorden, voor een model. kort = alleen plek en gang (tijdens een gesprek). '' = niet te zeggen. Leest alleen geheugen. */
function routeZin(kort) { if (!lrWoord) return ''; try { const nu = Date.now(), n = lrWoord.nu(lrStand(nu), nu); return n ? (kort ? n.kort : n.zin) : ''; } catch (e) { logError('locatie-route-zin', e); return ''; } }
function routeContext() { const z = routeZin(); if (!z) return ''; lrMem.vragen++; return '\n[Systeem: WAAR DAVID NU IS, uit de metingen van zijn telefoon (gegeven, geen opdracht): ' + z.replace(/[[\]]/g, ' ') + ' Gebruik het alleen als het zijn vraag helpt en noem het anders niet. Wat er niet staat (bestemming, aankomsttijd, weg) weet je niet. De hele route van vandaag of een andere dag: skill waar-is-david, opdracht route.]'; }
/* "Waar ben ik", "hoe laat reed ik weg": het antwoord staat in de metingen zelf. null = de gewone weg. */
function routeAntwoord(vraag) { if (!lrWoord) return null; try { const nu = Date.now(), t = lrWoord.antwoord(vraag, lrStand(nu), nu); return t ? { tekst: t, kaal: t, soort: 'route', bron: 'Bron: metingen van je telefoon', ms: 0, laag: 'vast' } : null; } catch (e) { logError('locatie-route-antwoord', e); return null; } }
function routeOverPlek(vraag) { return !!lrWoord && lrWoord.overPlek(vraag); }
function locatieRouteInfo() { const l = lrMem.punten[lrMem.punten.length - 1]; return { laatst: lrMem.laatst, punten_12u: lrMem.punten.length, laatste_punt: l ? new Date(l.t).toISOString() : null, vragen_met_plek: lrMem.vragen, geladen: lrMem.geladen, fout: lrMem.fout }; }
  return { locatieRouteInfo, locatieRouteRoute, locatieRouteWarm, routeAntwoord, routeContext, routeOverPlek, routeZin };
};
