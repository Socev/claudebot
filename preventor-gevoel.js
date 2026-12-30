'use strict';
/**
 * preventor-gevoel.js — OVIS Preventor: hoe was je dag, gevraagd op de rit naar huis (wv5421; ontwerp: vault 01_Ontwikkeling/OVIS Preventor - dagscore op de rit naar huis).
 * WAAROM. David 30-12-2026, in de auto: "als ik op de A1 rijd, even een pingeltje geef dat ik kort een paar scores geef over mijn dag ... drie of vier dingetjes onder elkaar ...
 * vier keuzes of zo, dus niet een tien punten scoren ... opslaat en ook kan correleren aan diverse zaken, zoals hoe lang mijn werkdag was, wat je aan meetwaardes ziet".
 * HOE. Onderweg (8.5) vraagt tijdens een rit na elke lange vraag aan de pod of het moment er is (GET /tel/uit?lijst=dagscore). De pod kijkt naar het laatste punt van de route: minstens
 * 5 km van beide praktijken, 3 km dichter bij huis dan de praktijk, rijdend, na 12 uur, en vandaag 3 uur of langer op de praktijk. Op zijn vaste route is dat op de A1. Eén keer per dag.
 * De woorden komen van de pod, dus een ander woord vraagt geen nieuwe Onderweg. Waarden 1 tot en met 4, van weinig naar veel. Zuiver: geen bestand, geen netwerk, geen klok.
 */
const VRAGEN = [
  { id: 'lengte', naam: 'Lengte van je dag', kort: 'Lengte', keuzes: ['Kort', 'Precies goed', 'Lang', 'Te lang'] },
  { id: 'drukte', naam: 'Drukte', kort: 'Drukte', keuzes: ['Rustig', 'Normaal', 'Druk', 'Te druk'] },
  { id: 'spanning', naam: 'Spanning', kort: 'Spanning', keuzes: ['Relaxed', 'Normaal', 'Beetje stress', 'Veel stress'] },
  { id: 'moe', naam: 'Moeheid', kort: 'Moeheid', keuzes: ['Fit', 'Normaal', 'Moe', 'Erg moe'] },
];
const IDS = VRAGEN.map((v) => v.id);
const VERS_MS = 4 * 60000, WEG_M = 5000, DICHTER_M = 3000, RIJDT_MS = 14, VAN_UUR = 12, WERK_MS = 3 * 3600000, WERK_OUD_MS = 75 * 60000, OPEN_MS = 90 * 60000;

const meter = (a, b) => Math.hypot((b.lon - a.lon) * 111320 * Math.cos(a.lat * Math.PI / 180), (b.lat - a.lat) * 110540);
const goed = (v) => Number.isInteger(v) && v >= 1 && v <= 4;
const compleet = (r) => !!r && IDS.every((id) => goed(r[id]));

/* rijdt hij nu naar huis? p = laatste punt { t, lat, lon, spd (m/s of null), acc }, plekken = [{ klasse, lat, lon }] */
function naarHuis(p, plekken, nu) {
  const werk = (plekken || []).filter((x) => x.klasse === 'werk'), huis = (plekken || []).find((x) => x.klasse === 'thuis');
  if (!p || !huis || !werk.length || nu - p.t > VERS_MS || p.t - nu > 60000 || p.acc > 200 || !(p.spd >= RIJDT_MS)) return false;
  const van = werk.map((w) => ({ w, m: meter(p, w) })).sort((a, b) => a.m - b.m)[0];
  return van.m >= WEG_M && meter(van.w, huis) - meter(p, huis) >= DICHTER_M;
}
/* was het een werkdag, en komt hij er net vandaan? eerste, laatste = ms van zijn eerste en laatste meting op de praktijk vandaag */
const werkdag = (eerste, laatste, nu) => eerste > 0 && laatste - eerste >= WERK_MS && nu - laatste <= WERK_OUD_MS && nu >= laatste;
/* rij = wat er van vandaag al is; true = nog tonen, false = klaar, null = nog niet gevraagd */
const open = (rij, nu) => (!rij || !rij.gevraagd_op ? (compleet(rij) || (rij && rij.weg_op) ? false : null) : !compleet(rij) && !rij.weg_op && nu - Date.parse(rij.gevraagd_op) <= OPEN_MS);

const waarden = (r) => Object.fromEntries(IDS.filter((id) => r && goed(r[id])).map((id) => [id, r[id]]));
const woord = (id, v) => { const q = VRAGEN.find((x) => x.id === id); return q && goed(v) ? q.keuzes[v - 1] : null; };
const zin = (r) => VRAGEN.filter((q) => r && goed(r[q.id])).map((q) => q.kort.toLowerCase() + ': ' + woord(q.id, r[q.id]).toLowerCase()).join(', ');
const scherm = (datum, rij) => ({ datum, kop: 'Hoe was je dag?', vragen: VRAGEN.map((q) => ({ id: q.id, naam: q.naam, keuzes: q.keuzes })), al: waarden(rij) });
module.exports = { VRAGEN, IDS, VAN_UUR, naarHuis, werkdag, open, compleet, goed, waarden, woord, zin, scherm };
