'use strict';
// wv5318: de route van een rit (server-delen/locatie-route.js), de woorden (route-woorden.js) en de opdracht route van /smal/locatie. Nep-databank, openbare weg (A2 bij Utrecht)
// en verzonnen plekken; geen netwerk. Gebruik: node test/locatie-route.test.js
const path = require('path'), R = require('../route-woorden.js'), LL = require('../locatie-lezen.js');
let goed = 0, mis = 0; const t = (n, ok, x) => { ok ? goed++ : mis++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (ok || x === undefined ? '' : '  [' + JSON.stringify(x).slice(0, 500) + ']')); };
const A2 = [[5.074774, 52.089408], [5.069827, 52.096261], [5.064295, 52.102555], [5.057511, 52.107598], [5.048853, 52.111937], [5.039055, 52.115883], [5.029468, 52.11989], [5.020971, 52.124989], [5.013753, 52.129485], [5.008667, 52.135498], [5.003976, 52.142292], [4.998111, 52.150782], [4.993684, 52.157184], [4.989412, 52.163298]];
const NU = Date.now(), MIN = 60000, begin = NU - 14 * 40000, koers = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
const punt = (i, t) => ({ k: 'p', r: begin, t: t, lat: A2[i][1], lon: A2[i][0], acc: 6, spd: 27.5, koers: koers(A2[Math.max(0, i - 1)], A2[Math.max(1, i)]), laadt: true });
const rit = A2.map((x, i) => punt(i, begin + (i + 1) * 40000 - 5000));
const plekken = [{ naam: 'Startplek', lat: A2[0][1], lon: A2[0][0], straal: 150 }, { naam: 'Verderop', lat: 52.25, lon: 4.93, straal: 150 }];
const COORD = /\b\d{1,2}\.\d{3,}/;   // nooit een coördinaat in wat naar een model gaat

// ── woorden ──
let n = R.nu({ punten: rit, loopt: true, plekken, los: null, nav: { t: begin, naam: 'Werk' }, afspraak: { om: '19:00', titel: 'Proefoverleg', locatie: 'Zaal 3' } }, NU);
t('weg, plaats, snelheid, richting en rit in woorden', /^op de A2, bij \S+/.test(n.zin) && /rijdt 99 km per uur naar het noord/.test(n.zin) && /net gemeten/.test(n.zin) && /vertrokken om \d\d:\d\d van Startplek/.test(n.zin) && /via de A2/.test(n.zin), n);
t('dichter bij een vaste plek, zonder te zeggen dat hij erheen gaat', /dichter bij Verderop \(nog \d+ km hemelsbreed\); of hij daarheen gaat is niet zeker/.test(n.zin), n.zin);
t('navigatiekeuze en afspraak erbij', /navigatie naar "Werk"/.test(n.zin) && /19:00 Proefoverleg \(Zaal 3\)/.test(n.zin), n.zin);
t('geen coördinaten in de zin', !COORD.test(n.zin), n.zin);
n = R.nu({ punten: rit, loopt: true, plekken, nav: { t: begin, naam: '52.0907, 5.1214' } }, NU); t('een kaartpunt als naam wordt geen getal', /naar "een punt op de kaart"/.test(n.zin) && !COORD.test(n.zin), n.zin);
n = R.nu({ punten: rit, loopt: true, plekken }, NU + 6 * MIN); t('oude meting: tijd erbij en dat hij elders kan zijn', /laatst gemeten om \d\d:\d\d, 6 minuten geleden; hij kan nu ergens anders zijn/.test(n.zin) && /reed 99/.test(n.zin), n.zin);
n = R.nu({ punten: [], los: Object.assign({}, rit[5], { koers: null, spd: null, acc: 900 }), plekken: [] }, NU); t('grove losse meting: geen weg genoemd', !/A2/.test(n.zin) && /^bij /.test(n.zin), n);
n = R.nu({ punten: [], los: { t: NU, lat: 48.8566, lon: 2.3522, acc: 5, spd: 0 }, plekken: [] }, NU); t('buitenland: plaats onbekend, geen gok', /plaats onbekend/.test(n.zin), n);
n = R.nu({ punten: [], los: { t: NU, lat: A2[0][1], lon: A2[0][0], acc: 5, spd: 0 }, plekken }, NU); t('stil op een vaste plek', /^bij Startplek, staat stil/.test(n.zin), n);
t('niets of te oud: niets', R.nu({ punten: [], los: null }, NU) === null && R.nu({ punten: rit, plekken }, NU + 5 * 3600000) === null);
// dwars op de weg: een viaduct over de A2 is niet de A2
const dwars = [-60, -30, 0, 30, 60].map((d, i) => ({ t: NU + i * 1000, lat: A2[7][1] + d * 0.8 / 110540, lon: A2[7][0] + d * 0.9 / 68000, acc: 5, spd: 13, koers: 45 }));
const op = R.wegen().op(dwars, 4, false); t('dwars eroverheen telt niet als de A2', !op || op.naam !== 'A2', op);
t('stille straat zonder zekerheid: onbekend', R.wegen().op([{ t: NU, lat: 52.0, lon: 3.0, acc: 5, spd: 10, koers: 0 }], 0, false) === null);
const st = { punten: rit, loopt: true, plekken };
t('waar ben ik', /^Je rijdt op de A2, bij /.test(R.antwoord('Hé Socev, waar ben ik nu?', st, NU)), R.antwoord('waar ben ik', st, NU));
t('op welke weg rijd ik', /^Je rijdt op de A2/.test(R.antwoord('Op welke weg rijd ik?', st, NU)));
t('hoe laat reed ik weg', /^Je reed om \d\d:\d\d weg van Startplek\.$/.test(R.antwoord('Hoe laat reed ik weg?', st, NU)), R.antwoord('Hoe laat reed ik weg?', st, NU));
t('hoe lang rijd ik al', /^Je rijdt nu 9 minuten, sinds/.test(R.antwoord('hoe lang rijd ik al', st, NU)), R.antwoord('hoe lang rijd ik al', st, NU));
t('oude meting, een andere vraag of een lange zin: de gewone weg', R.antwoord('waar ben ik', st, NU + 3 * MIN) === null && R.antwoord('waar ben ik morgen om tien uur', st, NU) === null && R.antwoord('hoe laat reed ik gisteren weg', st, NU) === null && R.antwoord('waar ben ik', { punten: [] }, NU) === null);
t('over de plek', R.overPlek('Is hier een tankstation in de buurt?') && R.overPlek('Hoe laat ben ik thuis?') && !R.overPlek('Wat staat er morgen op de agenda?'));

// ── de podkant ──
const rpc = [], fouten = [], q = []; let stuk = false, dbP = [], dbR = [];
const maak = () => { const S = { require: require('module').createRequire(path.join(__dirname, '../server.js')), podMap: path.join(__dirname, '..'), appStaat: { tellers: {} }, appTeller: () => true, appSbRpc: async (f, b) => { if (stuk) throw new Error('db'); rpc.push([f, b]); return { nieuw: b.p.regels.length }; },
  eindjesSql: async (s) => { q.push(s); return /locatie_punt/.test(s) ? dbP : /locatie_rit/.test(s) ? dbR : /locatie_plekken/.test(s) ? plekken.map((x) => Object.assign({ straal_m: x.straal }, x)) : []; },
  appVandaag: async () => ({ agenda: { vandaag: [{ titel: 'Proefoverleg', start: new Date(NU + 60 * MIN).toISOString(), van: '19:00', locatie: 'Zaal 3' }, { titel: 'Zonder plek', start: new Date(NU + 10 * MIN).toISOString(), van: '18:10' }] } }), telRitNu: () => ({ rijdt: true, sinds: new Date(begin).toISOString() }),
  logError: (w, e) => fouten.push(w + ':' + (e && e.message)), telStuur: (r, s, o) => { r.status = s; r.o = o; }, telWeiger: (r, s, f) => { r.status = s; r.o = { ok: false, fout: f }; } }; return require('../server-delen/locatie-route.js')(S); };
const stuur = async (L, o) => { const r = { _tel: {} }; await L.locatieRouteRoute(r, { id: 'ab12' }, typeof o === 'string' ? o : JSON.stringify(o)); await new Promise((k) => setTimeout(k, 20)); return r; };
(async function () {
  let L = maak(); t('zonder metingen: geen context', L.routeContext() === '' && L.routeAntwoord('waar ben ik') === null);
  for (const x of ['geen json', '[]', '{}', '{"regels":3}', JSON.stringify({ regels: Array(401).fill({}) })]) t('rommel geweigerd: ' + x.slice(0, 20), (await stuur(L, x)).status === 400);
  let r = await stuur(L, { regels: [{ k: 'n', t: begin, naam: ' Werk \n thuis ' }, { k: 'b', r: begin, t: begin, reden: 'auto', bat: 80, laadt: true, verbruik: { cpu_ms: 5, rommel: 'x' } }, ...rit.slice(0, 7), { k: 'p', r: begin, t: NU, lat: 95, lon: 4 }, { k: 'x', t: NU }, null] });
  const g = rpc[0][1].p.regels;
  t('goede regels door, rommel eruit', r.status === 200 && g.length === 9 && g[0].naam === 'Werk thuis' && !('rommel' in g[1].verbruik), g.slice(0, 2));
  t('auditregel: begin, zonder plek', r._tel.stil === false && /route begin auto · 9 regels · 3 overgeslagen/.test(r._tel.reden), r._tel);
  r = await stuur(L, { regels: rit.slice(5) }); t('gewone punten: stil', r._tel.stil === true && L.locatieRouteInfo().punten_12u === 14, L.locatieRouteInfo());
  const c = L.routeContext(); t('context voor een beurt: weg, vertrek, navigatie, afspraak met plek', /op de A2/.test(c) && /van Startplek/.test(c) && /"Werk thuis"/.test(c) && /19:00 Proefoverleg/.test(c) && !/Zonder plek/.test(c) && !COORD.test(c), c);
  t('kort voor tijdens een gesprek', !/Deze rit/.test(L.routeZin(true)) && /A2/.test(L.routeZin(true)), L.routeZin(true));
  const h = process.hrtime.bigint(); for (let i = 0; i < 50; i++) L.routeContext(); const ms = Number(process.hrtime.bigint() - h) / 5e7; t('kost een vraag hooguit 20 ms (' + ms.toFixed(1) + ')', ms < 20, ms);
  t('meteen antwoord', /^Je rijdt op de A2/.test((L.routeAntwoord('waar ben ik') || {}).tekst), L.routeAntwoord('waar ben ik'));
  stuk = true; r = await stuur(L, { regels: [rit[13]] }); t('databank weg: 503, de telefoon houdt zijn punten', r.status === 503); stuk = false;
  r = await stuur(L, { regels: [{ k: 'e', r: begin, t: NU, reden: 'klaar', bat: 81 }] }); t('na het einde: geen rit meer in de zin, wel de laatste plek', /einde klaar/.test(r._tel.reden) && !/Deze rit/.test(L.routeZin()) && /A2/.test(L.routeZin()), L.routeZin());
  // een oude rit die nu pas binnenkomt (geen bereik) is niet de rit van nu
  const b2 = NU - 5 * 3600000; await stuur(L, { regels: [{ k: 'b', r: b2, t: b2 }, Object.assign({}, rit[0], { r: b2, t: b2 + 1000 })] }); t('nagekomen oude rit verdringt de nieuwste plek niet', /net gemeten/.test(L.routeZin()), L.routeZin());
  // herstart midden in een rit
  dbP = rit.map((x) => Object.assign({}, x, { t: String(x.t), r: String(x.r) })); dbR = [{ id: String(begin), eind: null }]; L = maak(); L.locatieRouteWarm(); await new Promise((k) => setTimeout(k, 50));
  t('na een herstart staat de rit er weer', /Deze rit: vertrokken/.test(L.routeZin()) && L.locatieRouteInfo().geladen, L.routeZin());
  t('alleen lezen uit de databank', q.length > 3 && q.every((s) => /^select /.test(s)), q);

  // ── /smal/locatie route ──
  const M = LL.maak({ nuMs: () => NU, rit: () => null, routeZin: () => 'op de A2', sql: async (s) => { q.push(s); return /locatie_nu/.test(s) ? [{ klasse: 'overig', gemeten: new Date(NU).toISOString(), minuten_geleden: 1, lat: 52.1, lon: 5 }] : /locatie_rit/.test(s) ? [{ id: String(begin), apparaat: 'ab12', eind: String(NU) }, { id: '1; drop', apparaat: 'x' }] : /locatie_punt/.test(s) ? dbP : /locatie_plekken/.test(s) ? plekken.map((x) => Object.assign({ straal_m: 150 }, x)) : /navigatie/.test(s) ? [{ t: String(begin), naam: 'Werk' }] : []; } });
  let u = await M.actie({ opdracht: 'route' });
  t('route van de dag: vertrek, weg, km, navigatie; zonder coördinaten', u.ok && u.ritten.length === 1 && u.ritten[0].van === 'Startplek' && u.ritten[0].wegen[0].weg === 'de A2' && u.ritten[0].km > 9 && u.ritten[0].km < 13 && /Werk$/.test(u.ritten[0].navigatie_gekozen[0]) && !COORD.test(JSON.stringify(u)), u);
  t('nu: de verse plek uit Onderweg erbij', (await M.actie({})).nu_onderweg === 'op de A2');
  const dag = (d) => new Date(NU - d * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  t('dag: 90 terug mag, 92 niet, rommel niet', (await M.actie({ opdracht: 'route', dag: dag(90) })).ok && !(await M.actie({ opdracht: 'route', dag: dag(92) })).ok && !(await M.actie({ opdracht: 'route', dag: "2026-12-28' or 1=1" })).ok);
  t('verloop houdt zijn zeven dagen', !(await M.actie({ opdracht: 'verloop', dag: dag(9) })).ok);
  t('alleen de verwachte foutregel', fouten.join() === 'locatie-route:db', fouten);
  console.log('locatie-route: ' + goed + ' groen, ' + mis + ' rood'); process.exit(mis ? 1 : 0);
})();
