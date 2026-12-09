#!/usr/bin/env bash
# Toetst tokenteller.js (wv1742, App TokenCounter; vervolg wv1247) en de koppeling in server.js. Toetst: per soort (gesorteerd, aandeel,
# "Agents van Socev" als niet gemeten, nooit als 0; sinds wv1803 niet meer met socev_gemeten), per dag in vaste groepen (overig vangt de rest, oplopend op datum), top 10, signalen
# in vaste volgorde met uitleg, per routine (wv2335: duurste eerst, 7 dagen, geen kluslabel als naam, seintjes), geen titel of sessie-id in het antwoord, vaste plek zonder kluslabels en gespreksonderdelen, dag met
# klussen (duurste eerst, optelling per soort, kapotte regel geteld, ongeldige datum = null, ontbrekende dag = leeg), symlink en te
# groot bestand niet gelezen, tankUit; in server.js: dispatch, 404 zonder module, teller, stil bij 200, /health, RELEASE_OPTIONEEL, CI.
# Alle toetsdata is verzonnen. Raakt niets buiten een wegwerpmap. Gebruik: bash test/tokenteller.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os');
const T = require('./tokenteller.js');
const VV = require('./vault-veilig.js');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }

const V = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-')));
const M = path.join(V, '00_Systeem', 'Tokens');
fs.mkdirSync(path.join(M, 'klussen'), { recursive: true });
const sam = {
  gegenereerd_op: '2030-01-03T05:20:00.000Z', periode: { van: '2030-01-01', tot: '2030-01-02', dagen: 2 }, dollars_per_euro: 1.25,
  totaal: { calls: 100, totaal_invoer: 1000000, uitvoer: 5000, usd: 125, eur: 100 },
  per_soort: [
    { soort: 'routine', naam: 'Routines (n8n)', calls: 10, tokens: 100, usd: 25, eur: 20 },
    { soort: 'werkvoorraad-agent', naam: 'Agents (machinekamer)', calls: 50, tokens: 800, usd: 75, eur: 60 },
    { soort: 'proef', naam: 'Proefsessies', calls: 1, tokens: 1, usd: 1.25, eur: 1 },
    { soort: 'oud (vóór wv1247)', naam: 'oud (vóór wv1247)', calls: 1, tokens: 1, usd: 1.25, eur: 1 },
  ],
  per_dag_soort: [
    { datum: '2030-01-02', soorten: { 'werkvoorraad-agent': 30, routine: 10, proef: 1, 'cijfer-meester': 0.5 } },
    { datum: '2030-01-01', soorten: { 'werkvoorraad-agent': 30, routine: 10, 'gesprek-hoofd': 2 } },
    { datum: 'kapot', soorten: { routine: 1 } },
  ],
  duurste_klussen: Array.from({ length: 12 }, function (_, i) {
    return { datum: '2030-01-02', soort: i === 0 ? 'gesprek-hoofd' : 'werkvoorraad-agent', onderdeel: i === 0 ? 'interactief (Voorbeeld)' : 'werkvoorraad-agent',
      wv: i === 0 ? null : 'wv' + (900 + i), klus_label: i === 0 ? 'geheim gesprek' : 'machinekamer:wv' + (900 + i) + ' proefklus-' + i, titel: 'OPDRACHTTEKST',
      sessie: 'aaaaaaaa-0000-0000-0000-000000000000', model: 'claude-opus-5-5', account: 1, calls: 10, duur_min: 30 + i,
      startcontext: 50000, eindcontext: 350000, usd: 30 - i, eur: (30 - i) / 1.25, signalen: ['eindcontext > 300k', 'verzonnen signaal'] };
  }),
  signalen: { 'nacontrole los op Opus': { klussen: 2, eur: 3 }, 'eindcontext > 300k': { klussen: 5, eur: 50 } },
};
fs.writeFileSync(path.join(M, 'samenvatting.json'), JSON.stringify(sam));
const k = function (o) { return JSON.stringify(Object.assign({ datum: '2030-01-02', sessie: 'bbbbbbbb-1111', titel: 'OPDRACHTTEKST', model: 'claude-opus-5-5', account: 2,
  begin: '2030-01-02T08:00:00.000Z', duur_min: 10, calls: 5, startcontext: 1000, eindcontext: 2000, totaal_invoer: 900, uitvoer: 100, afgebroken: false, signalen: [] }, o)); };
fs.writeFileSync(path.join(M, 'klussen', '2030-01-02-pod.jsonl'), [
  k({ soort: 'routine', onderdeel: 'voorbeeldwachter', usd: 2.5 }),
  k({ soort: 'werkvoorraad-agent', onderdeel: 'werkvoorraad-agent', wv: 'wv901', klus_label: 'machinekamer:wv901 iets-bouwen', usd: 12.5, afgebroken: true, signalen: ['afgebroken op de bovengrens'] }),
  '{kapot',
  k({ soort: 'gesprek-hoofd', onderdeel: 'interactief (Voorbeeld)', klus_label: 'nooit tonen', usd: 1.25 }),
  '',
].join('\n'));
fs.writeFileSync(path.join(M, 'klussen', '2030-01-01-pod.jsonl'), '');
fs.writeFileSync(path.join(M, 'klussen', 'LEESMIJ.md'), 'x');

const tt = T.maak({ vault: V, vv: VV });
const s = tt.stand({ vast: false, tank: { account1: { vijf_uur: 0.5 }, account2: null } });
const json = JSON.stringify(s);
// 1 per soort
toets('1a ok en bron', s.ok === true && s.bron === 'tokenboekhouding' && s.gemeten_op === '2030-01-03T05:20:00.000Z', s);
toets('1b soorten duurste eerst', s.soorten[0].soort === 'werkvoorraad-agent' && s.soorten[1].soort === 'routine', s.soorten);
toets('1c aandeel', s.soorten[0].aandeel === 0.6, s.soorten[0]);
toets('1d oud blijft zijn eigen soort (geen onbekend)', s.soorten.some(function (r) { return r.soort === 'oud (vóór wv1247)' && r.groep === 'overig'; }), s.soorten);
const sa = s.soorten.find(function (r) { return r.soort === 'socev-agent'; });
toets('1e Agents van Socev: niet gemeten, geen 0', sa && sa.niet_gemeten === true && sa.eur === null, sa);
toets('1f totaal eur en tokens', s.totaal.eur === 100 && s.totaal.tokens === 1005000, s.totaal);
toets('1g zonder socev_gemeten: bronregel niet gemeten noemt Socev', /Socev zelf/.test((s.niet_gemeten || [])[0] || ''), s.niet_gemeten);
// wv1803: met socev_gemeten geen "niet gemeten" meer; zonder rij is het dan echt 0 (geen rij), met rij gewoon de soort
sam.socev_gemeten = true;
fs.writeFileSync(path.join(M, 'samenvatting.json'), JSON.stringify(sam));
const sG = T.maak({ vault: V, vv: VV }).stand({ vast: false });
toets('1h socev_gemeten zonder rij: geen niet-gemeten-rij, geen Socev in niet_gemeten', !sG.soorten.some(function (r) { return r.niet_gemeten; }) && !/Socev/.test(JSON.stringify(sG.niet_gemeten)) && sG.niet_gemeten.length === 1, { so: sG.soorten, ng: sG.niet_gemeten });
sam.per_soort.push({ soort: 'socev-agent', naam: 'Agents van Socev', calls: 3, tokens: 30, usd: 2.5, eur: 2 });
fs.writeFileSync(path.join(M, 'samenvatting.json'), JSON.stringify(sam));
const sR = T.maak({ vault: V, vv: VV }).stand({ vast: false }).soorten.filter(function (r) { return r.soort === 'socev-agent'; });
toets('1i socev_gemeten met rij: één rij met bedrag', sR.length === 1 && sR[0].eur === 2 && !sR[0].niet_gemeten, sR);
sam.per_soort.pop(); delete sam.socev_gemeten;
fs.writeFileSync(path.join(M, 'samenvatting.json'), JSON.stringify(sam));
// 2 per dag
toets('2a per dag oplopend, kapotte datum weg', s.per_dag.length === 2 && s.per_dag[0].datum === '2030-01-01', s.per_dag);
toets('2b vaste groepen, rest in overig', s.per_dag[1].delen.agents === 30 && s.per_dag[1].delen.routines === 10 && s.per_dag[1].delen.overig === 1.5 && s.per_dag[1].eur === 41.5, s.per_dag[1]);
toets('2c elke groep in elke dag (0 waar niets)', s.per_dag[0].delen.managers === 0 && Object.keys(s.per_dag[0].delen).length === T.GROEPEN.length, s.per_dag[0]);
toets('2d groepen in vaste volgorde', s.groepen.map(function (g) { return g.id; }).join() === 'agents,routines,gesprek-mk,gesprek-hoofd,managers,overig', s.groepen);
// 3 duurste klussen
toets('3a top 10', s.duurste.length === 10, s.duurste.length);
toets('3b label zonder machinekamer:', s.duurste[1].label === 'wv901 proefklus-1', s.duurste[1]);
toets('3c gesprek zonder label', s.duurste[0].label === null && s.duurste[0].soort === 'gesprek-hoofd', s.duurste[0]);
toets('3d onbekend signaal weg', s.duurste[1].signalen.join() === 'eindcontext > 300k', s.duurste[1].signalen);
toets('3e geen titel en geen sessie in het antwoord', json.indexOf('OPDRACHTTEKST') < 0 && json.indexOf('aaaaaaaa') < 0 && json.indexOf('geheim gesprek') < 0);
// 4 signalen
toets('4a vaste volgorde en alle vier', s.signalen.map(function (x) { return x.naam; }).join('|') === 'eindcontext > 300k|duur > 120 min|afgebroken op de bovengrens|nacontrole los op Opus', s.signalen);
toets('4b ontbrekend signaal = 0, met uitleg', s.signalen[1].klussen === 0 && s.signalen[1].eur === 0 && /twee uur/.test(s.signalen[1].uitleg), s.signalen[1]);
toets('4c aandeel signaal', s.signalen[0].aandeel === 0.5, s.signalen[0]);
// 5 dagen en tank
toets('5a dagen met klussen, nieuwste eerst, alleen *-pod.jsonl', s.dagen.join() === '2030-01-02,2030-01-01', s.dagen);
toets('5b tank doorgegeven', s.tank && s.tank.account1.vijf_uur === 0.5, s.tank);
// 6 vaste plek
const sv = tt.stand({ vast: true });
toets('6a wv3446: ook met de oude vaste-plekvlag dezelfde duurste klussen (labels zoals overal)', sv.vaste_plek === false && JSON.stringify(sv.duurste) === JSON.stringify(tt.stand({}).duurste), sv.duurste[1]);
toets('6b wv3446: onderdeel ook bij gesprekken', sv.duurste[1].onderdeel === 'werkvoorraad-agent' && sv.duurste.some(function (x) { return /^gesprek-/.test(x.soort) && x.onderdeel; }), sv.duurste.slice(0, 2));
toets('6c vaste plek: wv en bedragen wel', sv.duurste[1].wv === 'wv901' && sv.duurste[1].eur === 23.2, sv.duurste[1]);
// 7 dag
const d = tt.dag('2030-01-02', {});
const dj = JSON.stringify(d);
toets('7a dag: drie klussen, kapotte regel geteld', d.aantal === 3 && d.kapot === 1, d);
toets('7b duurste eerst', d.klussen[0].wv === 'wv901' && d.klussen[0].afgebroken === true && d.klussen[0].signalen[0] === 'afgebroken op de bovengrens', d.klussen[0]);
toets('7c eur uit de koers als het veld ontbreekt', d.klussen[0].eur === 10 && d.eur === 13, d.klussen[0]);
toets('7d optelling per soort', d.soorten[0].soort === 'werkvoorraad-agent' && d.soorten[0].klussen === 1 && d.soorten.length === 3, d.soorten);
toets('7e geen titel, sessie of gesprekslabel', dj.indexOf('OPDRACHTTEKST') < 0 && dj.indexOf('bbbbbbbb') < 0 && dj.indexOf('nooit tonen') < 0);
toets('7f tokens uit invoer + uitvoer', d.klussen[0].tokens === 1000, d.klussen[0]);
toets('7g account 2 en begin', d.klussen[0].account === 2 && d.klussen[0].begin === '2030-01-02T08:00:00.000Z', d.klussen[0]);
toets('7h ongeldige datum = null', tt.dag('../../x', {}) === null && tt.dag('2030-1-2', {}) === null);
toets('7i dag zonder bestand = leeg', tt.dag('2030-02-01', {}).leeg === true);
toets('7j lege dag = 0 klussen', tt.dag('2030-01-01', {}).aantal === 0);
toets('7k wv3446: dag met de oude vaste-plekvlag = zonder', JSON.stringify(tt.dag('2030-01-02', { vast: true }).klussen) === JSON.stringify(tt.dag('2030-01-02', {}).klussen));
// 8 symlink en grootte
const W = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-l-')));
fs.mkdirSync(path.join(W, '00_Systeem', 'Tokens', 'klussen'), { recursive: true });
fs.symlinkSync(path.join(M, 'samenvatting.json'), path.join(W, '00_Systeem', 'Tokens', 'samenvatting.json'));
fs.symlinkSync(path.join(M, 'klussen', '2030-01-02-pod.jsonl'), path.join(W, '00_Systeem', 'Tokens', 'klussen', '2030-01-02-pod.jsonl'));
const tl = T.maak({ vault: W, vv: VV });
const sl = tl.stand({});
toets('8a samenvatting als symlink: niet gelezen', sl.leeg === true && !!sl.fout && !sl.soorten, sl);
const dl = tl.dag('2030-01-02', {});
toets('8b klussendag als symlink: niet gelezen', !!dl.fout && dl.aantal === 0, dl);
const X = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-m-')));
fs.mkdirSync(path.join(X, '00_Systeem'), { recursive: true });
fs.symlinkSync(M, path.join(X, '00_Systeem', 'Tokens'));
toets('8c Tokens-map als symlink: niet gelezen', T.maak({ vault: X, vv: VV }).stand({}).leeg === true);
const G = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-g-')));
fs.mkdirSync(path.join(G, '00_Systeem', 'Tokens'), { recursive: true });
fs.writeFileSync(path.join(G, '00_Systeem', 'Tokens', 'samenvatting.json'), Buffer.alloc(5 * 1024 * 1024, 32));
toets('8d te groot bestand: niet ingelezen', T.maak({ vault: G, vv: VV }).stand({}).fout === 'De tokenboekhouding is nu niet te lezen.');
toets('8e geen boekhouding = leeg met uitleg', T.maak({ vault: os.tmpdir() + '/bestaat-niet-' + Date.now(), vv: VV }).stand({}).fout === 'Er is nog geen tokenboekhouding.');
// 9 tankUit
const tk = T.tankUit({ laatste: { gemeten_op: '2030-01-02T10:00:00Z', vijf_uur: '0.25', zeven_dagen: 0.5, status: 'ok', geheim: 'x' }, account2: null });
toets('9a tankUit: getallen, tijd, geen vreemde velden', tk.account1.vijf_uur === 0.25 && tk.account1.gemeten_op === '2030-01-02T10:00:00.000Z' && tk.account2 === null && JSON.stringify(tk).indexOf('geheim') < 0, tk);
toets('9b tankUit(null) = null', T.tankUit(null) === null);

// 11 grenzen en vreemde invoer (Opus-review wv1742)
const R = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-r-')));
const RM = path.join(R, '00_Systeem', 'Tokens'); fs.mkdirSync(path.join(RM, 'klussen'), { recursive: true });
fs.writeFileSync(path.join(RM, 'klussen', '2030-03-01-pod.jsonl'), [
  JSON.stringify({ soort: 'constructor', usd: 1 }), JSON.stringify({ soort: 'routine', usd: 2, signalen: [['duur > 120 min'], 'toString', 'duur > 120 min'], onderdeel: 'Bel nu 0612345678!! klik hier', model: '<b>x</b>' }),
  '[1,2]', 'null'].join('\n'));
const tr = T.maak({ vault: R, vv: VV });
const dr = tr.dag('2030-03-01', {});
toets('11a soort "constructor" raakt het prototype niet en telt mee', dr.soorten.some(function (x) { return x.soort === 'constructor' && x.klussen === 1; }) && typeof Object.klussen === 'undefined', dr.soorten);
toets('11b geneste of prototype-signalen weg', JSON.stringify(dr.klussen.find(function (k) { return k.soort === 'routine'; }).signalen) === '["duur > 120 min"]', dr.klussen);
toets('11c vrije tekst in onderdeel en model weg', dr.klussen.every(function (k) { return k.onderdeel === null && k.model === null; }), dr.klussen);
toets('11d array en null tellen als kapot', dr.kapot === 2, dr);
toets('11e zonder koers geen euro verzonnen (null, wel dollars)', dr.eur === null && dr.klussen[0].eur === null && dr.klussen[0].usd === 2 && dr.soorten[0].eur === null, dr);
fs.writeFileSync(path.join(RM, 'klussen', '2030-03-02-pod.jsonl'), Array.from({ length: 2100 }, function (_, i) { return JSON.stringify({ soort: 'routine', usd: 0.01 }); }).join('\n'));
const dv = tr.dag('2030-03-02', {});
toets('11f hooguit 2000 regels gelezen, rest geteld', dv.te_veel_regels === 100 && dv.klussen.length === 300 && dv.aantal === 2100, { a: dv.aantal, t: dv.te_veel_regels, k: dv.klussen.length });
fs.writeFileSync(path.join(RM, 'klussen', '2030-03-03-pod.jsonl'), Buffer.alloc(1024 * 1024 + 1, 32));
toets('11g klussendag boven 1 MB niet ingelezen', !!tr.dag('2030-03-03', {}).fout);
let vvFout = null; try { VV.lees(path.join(RM, 'klussen', '2030-03-03-pod.jsonl'), 'utf8', { max: 10 }); } catch (e) { vvFout = e.code; }
toets('11h vault-veilig: max op de descriptor geeft ETOOBIG', vvFout === 'ETOOBIG', vvFout);
toets('11i vault-veilig: zonder max leest hij gewoon', VV.lees(path.join(RM, 'klussen', '2030-03-01-pod.jsonl')).length > 10);
fs.writeFileSync(path.join(RM, 'samenvatting.json'), JSON.stringify({ per_soort: [{ soort: 'toString', naam: 'Vrije tekst die niet mag', eur: 1 }], per_dag_soort: [{ datum: '2030-03-01', soorten: { constructor: 2, routine: 1 } }], signalen: { toString: 1 } }));
const sr = T.maak({ vault: R, vv: VV }).stand({});
toets('11j onbekende soort: geen vrije naam uit het bestand', sr.soorten[0].naam === 'toString' && JSON.stringify(sr).indexOf('Vrije tekst') < 0, sr.soorten[0]);
toets('11k dag met soort "constructor" telt in overig', sr.per_dag[0].delen.overig === 2 && sr.per_dag[0].eur === 3, sr.per_dag[0]);
toets('11l signalen zonder eigen sleutel = 0', sr.signalen.every(function (x) { return x.klussen === 0; }), sr.signalen);
fs.rmSync(R, { recursive: true, force: true });

// 12 per routine (wv2335, idee 17c)
const P = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-p-')));
const PM = path.join(P, '00_Systeem', 'Tokens'); fs.mkdirSync(PM, { recursive: true });
// gesloten register (review MOET 2): domeinen + onderdelen uit onderdelen.json + skillmappen
fs.writeFileSync(path.join(PM, 'onderdelen.json'), JSON.stringify({ domeinen: { overig: 'Overig', volgorde: [{ naam: 'Voorbeelddomein', trefwoorden: ['x'] }] },
  skill_labels: { a: { onderdeel: 'heartbeat', post: 'runtime' } }, patronen: Array.from({ length: 45 }, function (_, i) { return { onderdeel: 'klein' + i }; }) }));
fs.mkdirSync(path.join(P, '.claude', 'skills', 'proefskill'), { recursive: true });
const samP = JSON.parse(JSON.stringify(sam));
samP.per_routine = {
  venster_30d: { van: '2030-01-01', tot: '2030-01-30', dagen: 30, begin_kluslabels: '2029-12-25', totaal_usd: 125, totaal_eur: 100, routines: [
    { routine: 'Routine: heartbeat', soort: 'routine', klussen: 30, usd: 12.5, eur: 10 },
    { routine: 'Agents: Voorbeelddomein', soort: 'werkvoorraad-agent', klussen: 5, usd: 62.5, eur: 50 },
    { routine: 'machinekamer:wv901 geheime-klus', soort: 'werkvoorraad-agent', klussen: 1, usd: 1.25, eur: 1 },
    { routine: 'Gesprekken machinekamer', soort: 'gesprek-machinekamer', klussen: 3, usd: 25, eur: 20 },
    { routine: 'Bel nu 0612345678!! <b>', soort: 'routine', klussen: 1, usd: 1.25, eur: 1 },
    { routine: 'Routine: Jan Voorbeeld 0687654321', soort: 'routine', klussen: 1, usd: 1.25, eur: 1 },
    { routine: 'Routine: proefskill', soort: 'routine', klussen: 1, usd: 2.5, eur: 2 },
  ].concat(Array.from({ length: 45 }, function (_, i) { return { routine: 'Routine: klein' + i, soort: 'routine', klussen: 1, usd: 0.125, eur: 0.1 }; })) },
  venster_7d: { van: '2030-01-24', totaal_usd: 25, totaal_eur: 20, routines: [{ routine: 'Agents: Voorbeelddomein', soort: 'werkvoorraad-agent', klussen: 1, usd: 12.5, eur: 10 }] },
};
samP.routine_seintjes = { week: { van: '2030-01-21', tot: '2030-01-27' }, lijst: [{ routine: 'Routine: heartbeat', week_usd: 10, mediaan_usd: 2.5, factor: 4 }, { routine: 'machinekamer:wv9 x', week_usd: 1, mediaan_usd: 0.1, factor: 10 }] };
fs.writeFileSync(path.join(PM, 'samenvatting.json'), JSON.stringify(samP));
const sp = T.maak({ vault: P, vv: VV }).stand({ vast: true });
const rl = sp.routines && sp.routines.lijst || [];
toets('12a routines duurste eerst', rl[0] && rl[0].naam === 'Agents: Voorbeelddomein' && rl[1].naam === 'Gesprekken machinekamer' && rl[2].naam === 'Routine: heartbeat', rl.slice(0, 3));
toets('12b aandeel en 7 dagen', rl[0].aandeel === 0.5 && rl[0].eur_7d === 10 && rl[0].aandeel_7d === 0.5 && rl[2].eur_7d === 0, rl.slice(0, 3));
toets('12c geen kluslabel of vrije tekst als naam, ook op de vaste plek', JSON.stringify(sp.routines).indexOf('geheime-klus') < 0 && JSON.stringify(sp.routines).indexOf('0612345678') < 0 && JSON.stringify(sp.routines).indexOf('wv9') < 0, sp.routines);
const onb12 = rl.find(function (x) { return x.onbekend; });
toets('12h naam buiten het register (ook in Routine:-vorm) niet getoond, wel geteld in één post', JSON.stringify(sp.routines).indexOf('Jan Voorbeeld') < 0 && onb12 && onb12.eur === 3 && onb12.klussen === 3 && onb12.naam === 'Overige posten (naam niet getoond)', onb12);
toets('12i skillmap telt als bekende routine', rl.some(function (x) { return x.naam === 'Routine: proefskill' && x.eur === 2; }), rl.slice(0, 6));
toets('12d hooguit 40 plus een restregel', rl.length === 41 && rl[40].rest === true && /^\d+ kleinere routines$/.test(rl[40].naam), { n: rl.length, laatste: rl[40] });
toets('12e venster en begin', sp.routines.van === '2030-01-01' && sp.routines.van_7d === '2030-01-24' && sp.routines.begin_kluslabels === '2029-12-25' && sp.routines.totaal_eur === 100, sp.routines);
toets('12f seintje in euro, kluslabel eruit', sp.routines.seintjes.length === 1 && sp.routines.seintjes[0].week_eur === 8 && sp.routines.seintje_week.van === '2030-01-21', sp.routines.seintjes);
toets('12g zonder per_routine: routines null', s.routines === null, s.routines);
fs.rmSync(P, { recursive: true, force: true });

// 10 koppeling in server.js
const src = require(require('path').resolve('test/server-bron.js')).plat();
toets('10a dispatch GET /app/tokens en /dag/', /route === 'GET \/app\/tokens' \|\| \/\^GET \\\/app\\\/tokens\\\/dag\\\/\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(route\)\) return typeof appTokens === 'function'/.test(src));
const b = src.slice(src.indexOf('// ── TokenCounter (wv1742'), src.indexOf('// ── einde tokenteller ──'));
toets('10b zonder module 404', /if \(!tokenteller\) return appWeiger\(res, 404/.test(b));
toets('10c teller tokens', /appTeller\('tokens', 600, 3600000\)/.test(b));
toets('10d stil bij 200', /res\._app\.stil = true;\s*return appStuur\(res, 200, uit\)/.test(b));
toets('10e wv3446: geen vaste-plekvlag meer', !/appAfscherm|vast: vast/.test(b) && /tokenteller\.stand\(\{ tank:/.test(b) && /dag\(m\[1\], \{\}\)/.test(b));
toets('10f vault-veilig doorgegeven', /vv: VV\(\)/.test(b));
toets('10m wv3545: tank krijgt de agents-schakelaar (kopie, niet de buffer)', /Object\.assign\(\{\}, tank, \{ agents_op: accountStand\(\)\.agents \}\)/.test(b));
toets('10l tank: één lopende lezing gedeeld', /if \(tokentellerTankBezig\) return tokentellerTankBezig;/.test(b));
toets('10g /health.tokenteller', /tokenteller: typeof tokenteller !== 'undefined' && !!tokenteller/.test(src));
toets('10h tokenteller.js in RELEASE_OPTIONEEL', /^RELEASE_OPTIONEEL="[^"]*\btokenteller\.js\b/m.test(fs.readFileSync('uitrol.sh', 'utf8')));
toets('10i GET /app/tokens is geen invoerroute', !/app\/tokens/.test(src.slice(src.indexOf('function appInvoerRoute'), src.indexOf('function appInvoerRoute') + 1500)));
toets('10j CI-stap', /bash test\/tokenteller\.sh/.test(fs.readFileSync('.github/workflows/build.yml', 'utf8')));
toets('10k module: geen netwerk', !/require\('(https?|net|child_process)'\)/.test(fs.readFileSync('tokenteller.js', 'utf8')));

[V, W, X, G].forEach(function (p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {} });
// ── wv4177 (2C45/2C73): deze abonnementsweek, per model, staaf van vandaag "tot hh:mm" (verzonnen getallen) ──
const WK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-week-')));
fs.mkdirSync(path.join(WK, '00_Systeem', 'Tokens', 'klussen'), { recursive: true });
const samW = {
  gegenereerd_op: '2030-01-10T05:21:00.000Z', periode: { van: '2030-01-01', tot: '2030-01-10', dagen: 10 }, dollars_per_euro: 1.25,
  totaal: { usd: 125, eur: 100 }, per_soort: [],
  per_dag: [{ datum: '2030-01-10', tankpunten: 3 }, { datum: '2030-01-09', tankpunten: 12.34 }],
  per_dag_soort: [{ datum: '2030-01-10', soorten: { routine: 5 } }, { datum: '2030-01-09', soorten: { 'werkvoorraad-agent': 50 } }],
  per_model: [{ model: 'Opus', tankpunten: 40, eur: 800 }, { model: 'Fable', tankpunten: 8, eur: 80 }, { model: 'Sonnet', tankpunten: 1, eur: 20 }, { model: 'OpenAI (Codex)', tankpunten: 0, eur: 5 }],
  tank_per_dag: [
    { datum: '2030-01-10', delen: [{ a: 1, soort: 'routine', model: 'Sonnet', tp: 1, eur: 20 }, { a: 1, soort: 'gesprek-hoofd', model: 'Opus', tp: 2, eur: 30 }], meter: { a1: 3, a2: 0, heel: false } },
    { datum: '2030-01-09', delen: [{ a: 1, soort: 'werkvoorraad-agent', model: 'Opus', tp: 10, eur: 200 }, { a: 1, soort: 'manager', model: 'Fable', tp: 2, eur: 10 },
      { a: 2, soort: 'werkvoorraad-agent', model: 'Opus', tp: 4, eur: 80 }, { a: 1, soort: 'cijfer-meester', model: 'Opus', tp: 0.5, eur: 9 }, { a: 3, soort: 'routine', model: 'Opus', tp: 99, eur: 99 }], meter: { a1: 13, a2: 4, heel: true } },
    { datum: '2030-01-04', delen: [{ a: 1, soort: 'werkvoorraad-agent', model: 'Opus', tp: 50, eur: 900 }], meter: { a1: 50, a2: 0, heel: true } },
  ],
};
fs.writeFileSync(path.join(WK, '00_Systeem', 'Tokens', 'samenvatting.json'), JSON.stringify(samW));
const NU = Date.parse('2030-01-10T12:00:00Z');
// reset abonnement 1 za 12-1 22:00 NL (21:00Z) → week vanaf 6-1 (de dag na de start 5-1 22:00); abonnement 2 reset 13-1 13:00 NL → vanaf 7-1
const tankW = { account1: { gemeten_op: '2030-01-10T11:50:00Z', zeven_dagen: 0.31, zeven_dagen_reset: '2030-01-12T21:00:00.000Z' },
  account2: { gemeten_op: '2030-01-10T11:50:00Z', zeven_dagen: 0.05, zeven_dagen_reset: '2030-01-13T12:00:00.000Z' }, agents_op: 2 };
const tw = T.maak({ vault: WK, vv: VV });
const sw = tw.stand({ tank: tankW, nu: NU });
const a1 = sw.week && sw.week.abonnementen[0], a2 = sw.week && sw.week.abonnementen[1];
toets('12a week: twee abonnementen, afgeleid', !!sw.week && sw.week.afgeleid === true && sw.week.abonnementen.length === 2 && a1.account === 1 && a2.account === 2, sw.week);
toets('12b week van abonnement 1 begint de dag na een start na 12:00 (5-1 22:00 → 6-1); 4-1 telt niet', a1.van === '2030-01-06' && a1.telling === 15.5, a1);
toets('12c verdeling: agents / vaste routines (routine + manager) / jouw gesprekken / overig tellen op tot de telling',
  JSON.stringify(a1.delen.map(function (x) { return [x.id, x.punten]; })) === JSON.stringify([['agents', 10], ['routines', 3], ['gesprekken', 2], ['overig', 0.5]])
  && Math.abs(a1.delen.reduce(function (s, x) { return s + x.punten; }, 0) - a1.telling) < 0.05, a1.delen);
toets('12d euro\'s als tweede getal per deel en totaal', a1.eur === 269 && a1.delen[0].eur === 200, a1);
toets('12e meter nu = echte weekmeter in procent; meter over dezelfde dagen = som tank-dag', a1.meter_nu === 31 && a1.meter_zelfde_dagen === 16, a1);
toets('12f abonnement 2: eigen week (start 6-1 13:00 NL, na 12:00 → 7-1), alleen zijn eigen punten; account 3 telt nergens', a2.van === '2030-01-07' && a2.telling === 4 && a2.meter_zelfde_dagen === 4, a2);
const sw1 = tw.stand({ tank: Object.assign({}, tankW, { agents_op: 1, account2: Object.assign({}, tankW.account2) }), nu: NU });
toets('12g agents op 1 maar wel punten op abonnement 2 deze week: blijft zichtbaar', sw1.week.abonnementen.length === 2);
const samW0 = JSON.parse(JSON.stringify(samW)); samW0.tank_per_dag.forEach(function (d) { d.delen = d.delen.filter(function (x) { return x.a !== 2; }); });
fs.writeFileSync(path.join(WK, '00_Systeem', 'Tokens', 'samenvatting.json'), JSON.stringify(samW0));
const tw0 = T.maak({ vault: WK, vv: VV });
toets('12h agents op 1 en niets op abonnement 2: alleen abonnement 1', tw0.stand({ tank: Object.assign({}, tankW, { agents_op: 1 }), nu: NU }).week.abonnementen.length === 1);
toets('12i reset voorbij (oude meting): geen week voor dat abonnement', tw0.stand({ tank: tankW, nu: Date.parse('2030-01-14T00:00:00Z') }).week === null);
const samJ = JSON.parse(JSON.stringify(samW)); delete samJ.tank_per_dag; fs.writeFileSync(path.join(WK, '00_Systeem', 'Tokens', 'samenvatting.json'), JSON.stringify(samJ));
const sj = T.maak({ vault: WK, vv: VV }).stand({ tank: tankW, nu: NU });
toets('12j zonder tank_per_dag (oud rapport): week null, geen fout; per model blijft (30 dagen)', sj.ok === true && sj.week === null && sj.modellen && sj.modellen.van_week === null && sj.modellen.regels[0].punten_30 === 40, sj.week);
fs.writeFileSync(path.join(WK, '00_Systeem', 'Tokens', 'samenvatting.json'), JSON.stringify(samW));
const md = T.maak({ vault: WK, vv: VV }).stand({ tank: tankW, nu: NU }).modellen;
toets('12k per model: vier vaste regels, 30 dagen = per_model van het rapport', md && JSON.stringify(md.regels.map(function (r) { return [r.model, r.punten_30, r.eur_30]; }))
  === JSON.stringify([['Opus', 40, 800], ['Fable', 8, 80], ['Sonnet', 1, 20], ['Haiku', null, null]]), md);
toets('12l per model deze week: week van abonnement 1, beide abonnementen samen (Opus 2+10+4+0,5)', md.van_week === '2030-01-06'
  && md.regels[0].punten_week === 16.5 && md.regels[1].punten_week === 2 && md.regels[2].punten_week === 1 && md.regels[3].punten_week === 0, md.regels);
toets('12m staaf van vandaag: meting_tot = Nederlandse dag en tijd van de meting', JSON.stringify(sw.meting_tot) === JSON.stringify({ datum: '2030-01-10', tijd: '06:21' }), sw.meting_tot);
toets('12n per dag: tankpunten erbij (venstertje)', sw.per_dag.length === 2 && sw.per_dag[1].punten === 3 && sw.per_dag[0].punten === 12.3, sw.per_dag);
toets('12o rare invoer in tank_per_dag (geen object, rare soort) faalt niet', (function () {
  const k = JSON.parse(JSON.stringify(samW)); k.tank_per_dag.push(null, 5, { datum: '2030-01-09', delen: [null, 'x', { a: 1, soort: '<script>', model: 'Opus', tp: 'x', eur: null }] });
  fs.writeFileSync(path.join(WK, '00_Systeem', 'Tokens', 'samenvatting.json'), JSON.stringify(k));
  try { const r = T.maak({ vault: WK, vv: VV }).stand({ tank: tankW, nu: NU }); return r.week.abonnementen[0].telling === 15.5; } catch (e) { return false; }
})());

console.log('\n' + goed + ' groen, ' + fouten + ' rood');
process.exit(fouten ? 1 : 0);
JS
