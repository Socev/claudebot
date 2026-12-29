'use strict';
/**
 * preventor-voeding.js — OVIS Preventor (wv5333): van foto's naar dagen. Zuiver rekenen: geen bestand, netwerk of klok.
 * WAAROM. David 28-12-2026: foto's van eten "die jij dan mooi meerekent in een calorietelling ... Alles voor meer inzicht". Een dag met één foto is geen dag waarop
 * hij weinig at. Daarom telt een dag alleen mee als hij compleet is ('heel'); al het andere is onbekend, nooit nul en nooit een tekort.
 *   heel = David tikte "Dit was alles vandaag", of vanzelf: minstens drie eetmomenten, het eerste vóór 12:00 en het laatste vanaf 17:00.
 *   Nooit heel: een foto die nog gelezen moet worden, een onderdeel zonder voedingswaarde, of David zei dat er nog iets mist.
 *   Van een foto zonder eigen tijd (doorgestuurd, bewerkt) weten we alleen de dag: die dag wordt niet vanzelf heel en doet niet mee bij "laat eten".
 * Een dag loopt tot 04:00: wat hij om half een 's nachts eet hoort bij de avond ervoor (preventor-foto.js legt de datum zo vast).
 * Een vast middel telt elke dag vanaf de eerste foto tot hij stopt, tenzij hij die dag een afwijking meldde.
 */
const L = require('./preventor-lees.js');
const plus = (dag, n) => new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const NACHT_UUR = 4, MOMENT_KCAL = 50, MOMENT_LOS = 60, MOMENTEN = 3, EERSTE_VOOR = 12 * 60, LAATSTE_VANAF = 17 * 60;

/* l = de maaltijden van één dag [{ min (minuten na middernacht; na de nachtgrens door tot 28:00), zeker (tijd bekend), delen, factor }], alles = Davids eigen woord
   (1 = dit was alles, 0 = er mist nog iets, null = niets gezegd), wacht = foto's die nog gelezen worden → null als er niets te eten op foto's staat */
function eetdag(l, alles, wacht) {
  if (!l.length) return null;
  const r = l.map((x) => Object.assign({ min: x.min, zeker: x.zeker }, L.reken(x.delen, x.factor))).sort((a, b) => a.min - b.min), som = (k) => r.reduce((a, x) => a + x[k], 0), kcal = som('kcal');
  // de fouten van losse maaltijden heffen elkaar deels op (kwadratisch), maar nooit helemaal: een vaste scheefheid blijft, dus minstens 15 %
  const marge = (k) => Math.max(kcal * 0.15, Math.sqrt(r.reduce((a, x) => a + (x[k] - x.kcal) ** 2, 0))), momenten = [];
  r.forEach((x) => { const v = momenten[momenten.length - 1]; if (v && x.min - v.tot < MOMENT_LOS) { v.tot = x.min; v.kcal += x.kcal; } else momenten.push({ van: x.min, tot: x.min, kcal: x.kcal }); });
  const echt = momenten.filter((m) => m.kcal >= MOMENT_KCAL), onvolledig = r.some((x) => x.onbekend.length), tijd = r.every((x) => x.zeker), n = echt.length;
  const vanzelf = tijd && n >= MOMENTEN && echt[0].van < EERSTE_VOOR && echt[n - 1].tot >= LAATSTE_VANAF, mist = wacht > 0 ? 'lezen' : onvolledig ? 'waarde' : alles === 0 ? 'jij' : alles === 1 || vanzelf ? null : 'momenten';
  return { maaltijden: l.length, momenten: n, kcal, laag: kcal - marge('laag'), hoog: kcal + marge('hoog'), eiwit: som('eiwit'), kh: som('kh'), vet: som('vet'), vezel: som('vezel'), onvolledig,
    heel: mist === null, door: mist === null ? (alles === 1 ? 'jij' : 'vanzelf') : null, mist, laatste: mist === null && tijd && n ? echt[n - 1].tot : null };
}
/* middelen = rijen van tabel middel, afwijkingen = rijen van middel_dag; → { gepland, genomen, lijst: [{ naam, wat: 'ja' | 'niet' | 'los' }] } of null als er die dag nog niets op zijn lijst stond */
function middeldag(datum, middelen, afwijkingen) {
  const wat = new Map(afwijkingen.filter((a) => a.datum === datum).map((a) => [a.middel, a.wat])), lijst = [];
  middelen.forEach((m) => {
    const w = wat.get(m.id);
    if (m.gebruik === 'vast' && m.sinds <= datum && (!m.tot || datum < m.tot)) lijst.push({ id: m.id, naam: m.naam, wat: w === 'niet' ? 'niet' : 'ja' });
    else if (w === 'wel') lijst.push({ id: m.id, naam: m.naam, wat: 'los' });
  });
  const gepland = lijst.filter((x) => x.wat !== 'los').length;
  return lijst.length || middelen.some((m) => m.gebruik !== 'eenmalig' && m.sinds <= datum) ? { gepland, genomen: lijst.filter((x) => x.wat !== 'niet').length, lijst } : null;
}
module.exports = { eetdag, middeldag, plus, NACHT_UUR, MOMENTEN };
