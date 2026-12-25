#!/usr/bin/env bash
# Toets wv3704 (21-11-2026, besluit nr 361 = 3C61): agenda-narekenen.js, puur met verzonnen bronnen (geen echte agenda, geen Promedico).
#   Vijf proefmomenten: vrij, botsing, spreekuur open, op reis, Promedico niet gezien; plus reistijd krap, bron kapot = nooit "vrij",
#   eigen afspraak telt niet (event_id), hele dag, invoerfouten, zomertijd.
# Kruisproef: AN_MOD=<kopie die altijd kern 'vrij' geeft> bash test/agenda-narekenen.sh moet rood zijn.
set -u
HIER="$(cd "$(dirname "$0")/.." && pwd)"
node - "$HIER" <<'EINDE'
'use strict';
const path = require('path');
const M = require(process.env.AN_MOD || path.join(process.argv[2], 'agenda-narekenen.js'));
const B = require(path.join(process.argv[2], 'promedico-betekenis.js'));
let ok = 0, fout = 0;
function toets(naam, waar, x) { if (waar) { ok++; console.log('ok   ' + naam); } else { fout++; console.log('FOUT ' + naam + ' ' + JSON.stringify(x)); } }
const NU = Date.UTC(2026, 10, 23, 7, 0);   // ma 23-11-2026 08:00 lokaal
const DAG = '2026-11-24';                  // di
const iso = (u) => DAG + 'T' + u + ':00+01:00';
const ev = (kal, titel, van, tot, loc, id) => ({ kalender: kal, event_id: id || titel, titel, start: iso(van), einde: iso(tot), hele_dag: false, status: 'confirmed', locatie: loc || '' });
const rooster = (ini) => ({ soort: 'dienst', feed: 'rooster-tg-artsen', titel: ini, begin_datum: DAG, eind_datum: DAG, hele_dag: true });
// Promedico-dag (verzonnen): gezien gisteren in de werkweek, consult-sjabloon 08:00–12:00, patiënt 09:00–09:15, blok "vergadering" 13:00–14:00
const gezien = NU - 3600000;
const pm = { gezien_ms: gezien, weergave: 'werkweek', dag: { blokken: [{ van: '09:00', tot: '09:15', soort: 'consult', patient: true, kleur: null }],
  sjabloon: [{ van: '08:00', tot: '12:00', soort: 'consult', kleur: null }] } };
function r(start, eind, bron, extra) {
  const v = M.leesVerzoek(Object.assign({ start, eind }, extra || {}));
  if (v.fout) return { fout: v.fout };
  return M.reken(v, Object.assign({ events: [], diensten: [], tijdlijn: [rooster('DS'), rooster('AL')], promedico: { x: pm }, nuMs: NU, B }, bron || {}));
}
let x;
// 1 vrij: middag, geen overlap, Promedico gezien en buiten spreekuur
x = r(DAG + 'T15:00', DAG + 'T16:00'); toets('vrij: 15:00 werkdag, buiten spreekuur', x.kern === 'vrij' && /werkdag Tolgaarde/.test(x.regel) && /buiten spreekuur/.test(x.regel), x);
// 2 botsing
x = r(DAG + 'T15:00', DAG + 'T16:00', { events: [ev('David', 'Tandarts', '15:30', '16:00')] }); toets('botsing met eigen afspraak', /^botsing met "Tandarts" \(je agenda 15:30–16:00\)/.test(x.kern), x);
x = r(DAG + 'T19:00', DAG + 'T20:00', { events: [ev('HAGRO', 'ALV', '19:30', '21:00')] }); toets('botsing HAGRO met kanttekening', /HAGRO-agenda, gaat David erheen/.test(x.kern), x);
x = r(DAG + 'T15:00', DAG + 'T16:00', { events: [ev('David', 'Tandarts', '15:00', '16:00', '', 'abc123')] }, { event_id: 'abc123' }); toets('verplaatsen: eigen afspraak telt niet', x.kern === 'vrij', x);
// 3 spreekuur open / patiënt
x = r(DAG + 'T10:00', DAG + 'T10:30'); toets('spreekuur open 10:00', /^werkdag-spreekuur: spreekuur open 10:00–10:30/.test(x.kern), x);
x = r(DAG + 'T09:00', DAG + 'T09:30'); toets('patiënt geboekt 09:00', /patiënt geboekt/.test(x.kern), x);
// 4 op reis
x = r(DAG + 'T15:00', DAG + 'T16:00', { tijdlijn: [{ soort: 'reis', titel: 'Proefreis Noorwegen', begin_datum: '2026-11-22', eind_datum: '2026-11-26' }] }); toets('op reis', /^op reis: Proefreis Noorwegen/.test(x.kern), x);
// 5 Promedico niet gezien op een werkdag
x = r(DAG + 'T10:00', DAG + 'T10:30', { promedico: { x: null } }); toets('Promedico niet gezien → nooit vrij', /Promedico niet gezien/.test(x.kern) && !/^vrij/.test(x.kern), x);
x = r(DAG + 'T10:00', DAG + 'T10:30', { promedico: { x: Object.assign({}, pm, { gezien_ms: NU - 5 * 86400000 }) } }); toets('Promedico oud → niet recent gezien, niet vrij', /niet recent gezien/.test(x.regel) && x.kern !== 'vrij', x);
x = r('2026-11-28T10:00', '2026-11-28T11:00', { promedico: { x: null }, tijdlijn: [] }); toets('zaterdag zonder Promedico → vrij met "niet gezien" erbij', x.kern === 'vrij' && /Promedico niet gezien/.test(x.regel) && /weekend/.test(x.regel), x);
// reistijd
x = r(DAG + 'T15:00', DAG + 'T16:00', { events: [ev('David', 'Overleg', '14:00', '14:50', 'Stationsplein 1, Utrecht')] }, { locatie: 'Huisartsenpraktijk Tolgaarde' });
toets('reistijd krap Utrecht → Leusden', /^krap: reistijd ± \d+ min, er zit 10 min tussen/.test(x.kern) && /vanaf Utrecht/.test(x.regel), x);
x = r(DAG + 'T15:00', DAG + 'T16:00', { events: [ev('David', 'Overleg', '13:00', '14:00', 'Leusden')] }, { locatie: 'Amersfoort' }); toets('reistijd ruim → vrij met reistijdregel', x.kern === 'vrij' && /reistijd ± \d+ min vanaf Leusden/.test(x.regel), x);
// bron kapot
x = r(DAG + 'T15:00', DAG + 'T16:00', { events: null }); toets('agenda niet te lezen → niet zeker', /^niet zeker: agenda's/.test(x.kern), x);
x = r(DAG + 'T15:00', DAG + 'T16:00', { promedico: { fout: 'staat' } }); toets('Promedico kapot → niet zeker', /^niet zeker: Promedico/.test(x.kern), x);
// diensten op de huisartsenpost (wv5163): nacht van vr 8-1-2027 22:45 tot za 9-1 08:00
const D = require(path.join(process.argv[2], 'diensten.js'));
const dienst = (a, b, o) => Object.assign({ kalender: 'Diensten', event_id: 'd' + a, titel: 'NCV1 22:45 - 08:00', omschrijving: 'Huisartsenpost Proef', start: a, einde: b, hele_dag: false, status: 'confirmed' }, o || {});
const NACHT = dienst('2027-01-08T22:45:00+01:00', '2027-01-09T08:00:00+01:00');
const post = (l) => D.splits({ events: l }).diensten;
const n = (s, e, extra) => r(s, e, Object.assign({ tijdlijn: [], promedico: { x: null }, diensten: post([NACHT]) }, extra || {}));
x = n('2027-01-09T09:00', '2027-01-09T10:00'); toets('za 09:00 na de nacht: regel, niet vrij', x.kern === 'je hebt nachtdienst tot 08:00' && /^Past het\? je hebt nachtdienst tot 08:00/.test(x.regel) && !/vrij/.test(x.regel), x);
x = n('2027-01-09T16:00', '2027-01-09T17:00'); toets('za 16:00: geen regel', x.kern === 'vrij' && !/dienst/.test(x.regel), x);
x = n('2027-01-09T13:59', '2027-01-09T15:00'); toets('za 13:59: nog wel', /nachtdienst/.test(x.kern), x);
x = n('2027-01-09T14:00', '2027-01-09T15:00'); toets('za 14:00: niet meer', x.kern === 'vrij' && !/dienst/.test(x.regel), x);
x = n('2027-01-09T07:00', '2027-01-09T07:30'); toets('za 07:00 tijdens de dienst', x.kern === 'je hebt nachtdienst tot 08:00', x);
x = n('2027-01-08T22:00', '2027-01-08T23:30'); toets('vr 22:00–23:30 raakt de dienst', x.kern === 'je hebt nachtdienst vanaf 22:45', x);
x = n('2027-01-08T20:00', '2027-01-08T22:15'); toets('vr tot 22:15: krap', x.kern === 'krap: om 22:45 begint je nachtdienst', x);
x = n('2027-01-08T19:00', '2027-01-08T20:30'); toets('vr 19:00: dienst erbij, geen kern', !/dienst/.test(x.kern) && /· daarna nachtdienst vanaf 22:45/.test(x.regel), x);
x = n('2027-01-08T09:00', '2027-01-08T10:00'); toets('vr 09:00: geen regel', !/dienst/.test(x.regel), x);
x = n('2027-01-12T22:00', '2027-01-12T23:30', { diensten: post([dienst('2027-01-13T00:15:00+01:00', '2027-01-13T08:00:00+01:00')]), events: [Object.assign(ev('David', 'Morgen', '09:00', '10:00'), { start: '2027-01-13T09:00:00+01:00', einde: '2027-01-13T10:00:00+01:00' })] }); toets('dienst net na middernacht telt; de afspraak van morgen niet', /^krap: om 00:15/.test(x.kern) && !/Morgen/.test(x.regel), x);
x = n('2027-01-09', ''); toets('hele zaterdag', x.kern === 'je hebt nachtdienst tot 08:00', x);
x = n('2027-01-10T09:00', '2027-01-10T10:00'); toets('zondag: geen regel', !/dienst/.test(x.regel), x);
x = n('2027-01-09T09:00', '2027-01-09T10:00', { events: [Object.assign(ev('David', 'Kapper', '09:00', '10:00'), { start: '2027-01-09T09:00:00+01:00', einde: '2027-01-09T10:00:00+01:00' })] }); toets('botsing én nacht: allebei', /^botsing met "Kapper"/.test(x.kern) && /je hebt nachtdienst tot 08:00/.test(x.regel), x);
x = n('2027-01-09T16:00', '2027-01-09T17:00', { diensten: null }); toets('diensten niet te lezen → niet zeker, nooit vrij', /^niet zeker: je diensten op de huisartsenpost niet te lezen/.test(x.kern) && !/vrij/.test(x.regel), x);
x = n('2027-01-09T09:00', '2027-01-09T10:00', { diensten: null, tijdlijn: [{ soort: 'reis', titel: 'Proefreis', begin_datum: '2027-01-09', eind_datum: '2027-01-09' }] }); toets('op reis en diensten blind: staat er toch bij', /^op reis/.test(x.kern) && /je diensten op de huisartsenpost niet te lezen/.test(x.regel), x);
x = n('2027-01-16T19:00', '2027-01-16T20:00', { diensten: post([dienst('2027-01-16T17:00:00+01:00', '2027-01-16T23:00:00+01:00')]) }); toets('avonddienst', x.kern === 'je hebt dienst op de huisartsenpost van 17:00 tot 23:00', x);
x = n('2027-01-17T09:00', '2027-01-17T10:00', { diensten: post([dienst('2027-01-16T17:00:00+01:00', '2027-01-16T23:00:00+01:00')]) }); toets('ochtend na een avonddienst: geen regel', !/dienst/.test(x.regel), x);
x = n('2027-03-28T09:00', '2027-03-28T10:00', { diensten: post([dienst('2027-03-27T22:45:00+01:00', '2027-03-28T08:00:00+02:00')]) }); toets('nacht van de zomertijd', x.kern === 'je hebt nachtdienst tot 08:00', x);
let q = D.splits({ events: [NACHT, ev('David', 'x', '10:00', '11:00')], fouten: ['Agenda Diensten: Not Found'], fout: 'agenda niet volledig' }); toets('splits: alleen diensten blind', q.diensten === null && q.events.length === 1, q);
q = D.splits({ events: [NACHT], fouten: ['Agenda Gezin: 403'], fout: 'x' }); toets('splits: Gezin blind, diensten niet', q.events === null && q.diensten.length === 1, q);
q = D.splits({ events: [], fout: 'x' }); toets('splits: fout zonder lijst = alles blind', q.events === null && q.diensten === null, q);
q = D.splits({ events: [dienst('2027-01-08', '2027-01-09', { hele_dag: true })] }); toets('splits: dienst zonder tijden = niet te lezen', q.diensten === null, q);
// rooster
x = r(DAG + 'T15:00', DAG + 'T16:00', { tijdlijn: [rooster('AL')] }); toets('geen DS → geen werkdag', /geen werkdag volgens het rooster/.test(x.regel), x);
x = r(DAG + 'T15:00', DAG + 'T16:00', { tijdlijn: [] }); toets('geen rooster → nog niet bekend', /rooster voor die dag nog niet bekend/.test(x.regel), x);
// hele dag
x = r(DAG, '', { events: [ev('Werk', 'Congres', '10:00', '12:00')] }); toets('hele dag met afspraak', /^botsing met "Congres" \(Werk 10:00–12:00\)/.test(x.kern) && /patiënt geboekt/.test(x.regel), x);
x = r(DAG, '', { promedico: { x: null }, tijdlijn: [] }); toets('hele doordeweekse dag, rooster onbekend, Promedico niet gezien → niet vrij', x.kern !== 'vrij' && /Promedico niet gezien/.test(x.kern), x);
// invoer
toets('fout: onzin', !!r('morgen', '').fout); toets('fout: eind voor start', !!r(DAG + 'T15:00', DAG + 'T14:00').fout);
toets('fout: over middernacht', !!r(DAG + 'T23:00', '2026-11-25T01:00').fout); toets('fout: agenda', !!M.leesVerzoek({ start: DAG + 'T10:00', agenda: 'schapies' }).fout);
toets('zomertijd: 2026-07-01T10:00 = 08:00Z', M.lokaalMs('2026-07-01T10:00') === Date.UTC(2026, 6, 1, 8, 0));
toets('wintertijd: 2026-12-01T10:00 = 09:00Z', M.lokaalMs('2026-12-01T10:00') === Date.UTC(2026, 11, 1, 9, 0));
toets('niet-bestaande tijd 2027-03-28T02:30', !Number.isFinite(M.lokaalMs('2027-03-28T02:30')));
toets('plaats: laatste plaatsnaam telt', M.plaatsVan('Amersfoortseweg 10, Leusden') === 'leusden');
// de hele weg (wv5163): aanroep naar het luik en de Calendar-route
(async () => {
let gevraagd = null;
const luik = (antwoord) => async (b) => { gevraagd = b; if (antwoord instanceof Error) throw antwoord; return antwoord; };
let N = M.maak({ agenda: luik({ events: [NACHT] }), rpc: async () => [], leesPromedico: () => null, B });
let y = await N.narekenen({ start: '2027-01-09T09:00' }, NU); toets('maak: vraagt de avond ervoor en de diensten', gevraagd.start === '2027-01-08' && gevraagd.end === '2027-01-10' && gevraagd.met_diensten === true && y.kern === 'je hebt nachtdienst tot 08:00', [gevraagd, y]);
N = M.maak({ agenda: luik(new Error('weg')), rpc: async () => [], leesPromedico: () => null, B });
y = await N.narekenen({ start: '2027-01-09T16:00' }, NU); toets('maak: luik weg → niet zeker', /^niet zeker: agenda's, je diensten op de huisartsenpost niet te lezen/.test(y.kern), y);
let A = D.maakApp({ agenda: luik({ events: [NACHT, ev('David', 'x', '10:00', '11:00')] }) });
y = await A.app({ methode: 'GET', pad: '/app/diensten/2027-01-01/2027-01-31' }); const g = y.body.regels || [];
toets('route: één dienst in Calendar-vorm', y.status === 200 && g.length === 1 && g[0].van === '2027-01-08' && g[0].tot === '2027-01-09' && g[0].begin === '22:45' && g[0].eind === '08:00' && g[0].eind_dag === '2027-01-09' && g[0].nacht === true && g[0].id < -4e9 && /NCV1/.test(g[0].bron.tekst), y);
for (const [naam, pad, st] of [['te lang venster', '/app/diensten/2027-01-01/2027-03-05', 400], ['onzindatum', '/app/diensten/2027-02-31/2027-03-05', 400], ['omgekeerd', '/app/diensten/2027-02-05/2027-02-01', 400], ['ander pad', '/app/diensten', 404]]) { y = await A.app({ methode: 'GET', pad }); toets('route: ' + naam + ' ' + st, y.status === st, y); }
A = D.maakApp({ agenda: luik({ events: [], fouten: ['Agenda Diensten: Not Found'], fout: 'x' }) }); y = await A.app({ methode: 'GET', pad: '/app/diensten/2027-01-01/2027-01-31' }); toets('route: niet te lezen = 503, geen lege lijst', y.status === 503 && !y.body.regels, y);
console.log(ok + ' goed, ' + fout + ' fout');
process.exit(fout ? 1 : 0);
})();
EINDE
