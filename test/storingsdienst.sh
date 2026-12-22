#!/usr/bin/env bash
# Toets wv3712 (21-11-2026): storingsdienst.js (onderzoek per alarm van Foutmelder/Stiltewachter), puur met neps.
#   eerste tik zet het watermerk (geen inhaal); onderzoek pas na 15 min (06-07 u meteen); geen vrije fouttekst naar het model (MOET 1);
#   opgelost alleen met bewijs (ingehaald / ZELFHERSTEL-workflow met latere geslaagde run), anders open (MOET 2); afloop door de pod,
#   niet door het model (MOET 3); ruisregel 24 u: geen tweede onderzoek of bericht, kaart verwijst; bundel = één modelbeurt; nog kapot
#   met handeling → Voor jou, zonder → box; model faalt → opnieuw, na 2× box; plafond 12/dag; stiltemelding weer gezond → opgelost.
# Kruisproef: STORINGSDIENST_MOD=<kopie zonder ruisregel> bash test/storingsdienst.sh moet rood zijn.
# wv3760 (stap 2, § 11–14): retry alleen bij een mislukte leesknoop van de vaste lijst; kruisproef = kopie zonder knoopcontrole → 11e rood.
set -u
HIER="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
cat > "$T/toets.js" <<'EINDE'
'use strict';
const path = require('path');
const HIER = process.argv[2], MOD = process.env.STORINGSDIENST_MOD || path.join(HIER, 'storingsdienst.js');
const S = require(MOD);
let ok = 0, fout = 0;
function toets(naam, waar) { if (waar) { ok++; console.log('ok   ' + naam); } else { fout++; console.log('FOUT ' + naam); } }
const MIN = 60000;
function fmTekst(wf, wid, knoop, f, ex) { return ['Workflow mislukt', '', wf + ' - knoop: ' + knoop, f, '2026-11-21 10:00:00 - executie ' + ex, 'https://n8n.x/workflow/' + wid + '/executions/' + ex].join('\n'); }
function lees(tekst) {   // vereenvoudigde appFoutmelderLees
  const r = tekst.split('\n'); const m = /^(.*) - knoop: (.*)$/.exec(r[2]); const w = /\/workflow\/([A-Za-z0-9]+)\/executions\/(\d+)/.exec(r[5]);
  return { workflow: m[1], knoop: m[2], fout: r[3], executie: w[2], workflow_id: w[1] };
}
function wereld(o) {
  o = o || {};
  const w = { t: o.t || Date.parse('2026-11-21T09:00:00Z'), staat: {}, rijen: [], claude: [], bericht: [], box: [], vj: [], af: [], runs: o.runs || {}, inhaal: o.inhaal || {}, stilte: o.stilte || {},
    antwoord: o.antwoord || function (n) { const a = []; for (let i = 1; i <= n; i++) a.push({ nr: i, oorzaak: 'De dienst gaf even geen antwoord (executie 77).', gevolg: 'Niets dat je merkt.', mist_david: false, handeling_david: '' }); return { ok: true, data: { alarmen: a }, verbruik: { in: 5000, uit: 300 } }; } };
  w.io = { nu: function () { return w.t; }, leesStaat: function () { return JSON.parse(JSON.stringify(w.staat)); }, schrijfStaat: function (s) { w.staat = JSON.parse(JSON.stringify(s)); },
    bufferRijen: async function () { return w.rijen; }, leesFout: lees, foutSoort: function (f) { return /unavailable/i.test(f) ? 'pod' : 'anders'; },
    leesStil: function (t) { const m = /^(.+?) is stil sinds/.exec(t.split('\n')[2] || ''); return m ? [{ naam: m[1], sinds: '21-11 08:00', uren: '3', drempel: '2' }] : []; },
    kaartStoring: function (s) { return 'k-' + s; }, kaartStil: function (n, r) { return 's-' + n + '-' + r; }, hash: function (s) { return require('crypto').createHash('sha256').update(s).digest('hex'); },
    afloop: async function (a) { return a.soort === 'stil' ? { stilte: w.stilte[a.naam] || null } : { runs: w.runs[a.workflow_id] || [], inhaal: w.inhaal[a.executie] || null }; },
    rondom: async function () { return []; }, podFeiten: function () { return 'pod draait'; },
    claude: async function (sys, prompt, schema) { w.claude.push(prompt); const n = (prompt.match(/^## Alarm /mg) || []).length; return w.antwoord(n, prompt); },
    meldAf: async function (k) { if (w.af.indexOf(k) < 0) w.af.push(k); return true; }, voorJou: async function (k) { w.vj.push(k); return { sleutel: k.sleutel }; },
    box: function (t) { w.box.push(t); return true; }, bericht: async function (t, s) { w.bericht.push({ t: t, s: s }); return true; }, log: function () {} };
  // wv4948: ochtend_buffer bijschrijven en de hartslag
  w.zelf = []; w.hs = 0; w.bufferFout = false;
  w.io.bufferZet = async function (bron, tekst) { if (w.bufferFout) throw new Error('n8n http 503'); const id = 1000 + w.zelf.length; w.zelf.push({ bron: bron, tekst: tekst }); w.rijen.push({ id: id, createdAt: new Date(w.t).toISOString(), bron: bron, tekst: tekst }); };
  w.io.hartslag = async function () { w.hs++; };
  w.u = function (ref) { return w.staat.uitkomsten[ref] || {}; };
  w.dienst = function () { return S.maak(w.io); };
  return w;
}
function rij(id, t, tekst, bron) { return { id: id, createdAt: new Date(t).toISOString(), bron: bron || 'foutmelder', tekst: tekst }; }
(async function () {
  // 1 watermerk + wachten + MOET 1
  let w = wereld({ runs: { BIDXbs6nAN3vWLcJ: [{ id: 101, status: 'success', startedAt: '2026-11-21T09:20:00Z' }, { id: 100, status: 'error', startedAt: '2026-11-21T09:00:00Z' }] } });
  w.rijen = [rij(5, w.t - 3600000, fmTekst('AI - Oud', 'AAAAAAAA1', 'X', 'Service unavailable - try again later', 1))];
  let d = w.dienst();
  await d.tik();
  toets('1a eerste tik: watermerk, geen onderzoek', w.staat.watermerk === 5 && w.claude.length === 0);
  w.rijen.push(rij(6, w.t, fmTekst('AI - Second Brain - Mail Processor', 'BIDXbs6nAN3vWLcJ', 'Label: +Processed', 'Kan mail van Jan Jansen <jan@voorbeeld.nl> niet labelen', 100)));
  w.t += 5 * MIN; await d.tik();
  toets('1b na 5 min nog geen onderzoek', w.claude.length === 0 && w.staat.wacht.length === 1);
  w.t += 11 * MIN; await d.tik();
  toets('1c na 16 min één onderzoek', w.claude.length === 1);
  toets('1d MOET 1: vrije fouttekst niet naar het model', !/Jansen|jan@/.test(w.claude[0]) && /vrije fouttekst weggelaten/.test(w.claude[0]));
  toets('2a ZELFHERSTEL + latere geslaagde run + niets gemist → opgelost en kaart af', w.af.length === 1 && w.af[0] === 'k-BIDXbs6nAN3vWLcJ|Label: +Processed|anders');
  toets('2b wv4948: geen bericht; de uitkomst staat op de kaart', w.bericht.length === 0 && /executie 77/.test(w.u('6').oorzaak) && /Nieuwe mail komt later/.test(w.u('6').gevolg_vast) && w.u('6').ingehaald.stand === 'ja' && /weer goed en die run nam/.test(w.u('6').afloop));
  toets('2d opvolging dicht: hersteld', Object.keys(w.staat.volg).length === 0);
  let o = d.voorKaart('k-BIDXbs6nAN3vWLcJ|Label: +Processed|anders', 6);
  toets('2c kaart krijgt het onderzoek', o && o.oorzaak && o.afloop && o.uitkomst === 'opgelost');
  // 3 ruisregel: dezelfde storing 3 u later
  w.rijen.push(rij(7, w.t + 3 * 3600000, fmTekst('AI - Second Brain - Mail Processor', 'BIDXbs6nAN3vWLcJ', 'Label: +Processed', 'iets anders', 102)));
  w.t += 3 * 3600000 + 20 * MIN; await d.tik(); w.t += 20 * MIN; await d.tik();
  toets('3a zelfde storing < 24 u: geen tweede onderzoek of bericht', w.claude.length === 1 && w.bericht.length === 0);
  o = d.voorKaart('k-BIDXbs6nAN3vWLcJ|Label: +Processed|anders', 7);
  toets('3b kaart verwijst naar het eerdere onderzoek', o && o.zelfde_als && o.oorzaak);
  // herstart: staat door JSON, nieuwe dienst meldt niets opnieuw
  d = w.dienst(); w.t += 10 * MIN; await d.tik();
  toets('3c herstart: niets opnieuw', w.claude.length === 1 && w.bericht.length === 0);

  // 4 MOET 2/3: geen ZELFHERSTEL, latere geslaagde run → open, afloop deterministisch
  w = wereld({ runs: { WFX0000001: [{ id: 201, status: 'success', startedAt: '2026-11-21T09:10:00Z' }] }, antwoord: function () { return { ok: true, data: { alarmen: [{ nr: 1, oorzaak: 'x', gevolg: 'y', mist_david: false, handeling_david: '' }] } }; } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - Agenda-Wachter', 'WFX0000001', 'Start run', 'Your request is invalid or could not be processed by the service', 200))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('4a geen bewijs: niet afgehandeld', w.af.length === 0 && w.vj.length === 0);
  toets('4b afloop zegt niet vast te stellen', /niet vast te stellen/.test(w.u('1').afloop) && w.u('1').uitkomst === 'open');
  toets('4c standaardmelding wél naar het model', /Your request is invalid/.test(w.claude[0]));
  // 5 ingehaald → opgelost
  w = wereld({ inhaal: { 300: { status: 'ingehaald', op: '2026-11-21T09:12:00Z' } } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - Personeels-Wachter', 'WFY0000001', 'Start run', 'Service unavailable - try again later', 300))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('5 ingehaald → opgelost', w.af.length === 1 && /Ingehaald/.test(w.u('1').afloop) && w.u('1').uitkomst === 'opgelost');
  // 6 nog kapot met handeling → Voor jou; zonder → box
  w = wereld({ runs: { WFZ1: [{ id: 401, status: 'error', startedAt: '2026-11-21T09:10:00Z' }], WFZ2: [{ id: 402, status: 'error', startedAt: '2026-11-21T09:11:00Z' }] },
    antwoord: function () { return { ok: true, data: { alarmen: [{ nr: 1, oorzaak: 'Inlog verlopen.', gevolg: 'Geen mail verwerkt.', mist_david: true, handeling_david: 'Log opnieuw in bij Google in de app.' }, { nr: 2, oorzaak: 'Programmeerfout.', gevolg: 'Niets.', mist_david: false, handeling_david: '' }] } }; } });
  w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, fmTekst('AI - A', 'WFZ1', 'k1', 'Forbidden - perhaps check your credentials?', 400)), rij(2, w.t + MIN, fmTekst('AI - B', 'WFZ2', 'k2', 'zomaar iets', 400))];
  d = w.dienst(); await d.tik(); w.t += 17 * MIN; await d.tik();
  toets('6a bundel: twee alarmen, één modelbeurt, geen bericht', w.claude.length === 1 && w.bericht.length === 0 && w.u('1').oorzaak && w.u('2').oorzaak);
  toets('6b kapot + handeling → Voor jou-kaart binnen de grenzen', w.vj.length === 1 && w.vj[0].titel.length <= 90 && w.vj[0].waarom.length <= 400 && w.vj[0].soort === 'doen' && /opnieuw in/.test(w.vj[0].stappen[0]));
  if (process.env.DBG) console.log(JSON.stringify(w.box), JSON.stringify(w.vj.map(k => k.titel)));
  toets('6c nog kapot zonder handeling: niet meteen de box in', w.box.filter(function (b) { return /nog niet hersteld/.test(b); }).length === 0);
  toets('6c2 wv4120: niet in de gevolgtabel → box, één keer per automatisering', w.box.filter(function (b) { return /gevolgtabel/.test(b) && /WFZ1/.test(b); }).length === 1 && w.box.filter(function (b) { return /gevolgtabel/.test(b) && /WFZ2/.test(b); }).length === 1);
  w.t += 6 * 3600000; await d.tik(); w.t += 15 * MIN; await d.tik();
  let kb = w.box.filter(function (b) { return /nog niet hersteld/.test(b) && /AI - B/.test(b); });
  toets('6c3 raakt zijn dag niet en na 6 u nog kapot → één box-rij, geen bericht', kb.length === 1 && /niets gestuurd/.test(kb[0]) && /Programmeerfout/.test(kb[0]) && w.bericht.length === 0);
  // 6e n8n-id's lopen niet gelijk met de tijd: een oudere run met een hoger id telt niet als 'erna'
  w = wereld({ runs: { H1: [{ id: 999, status: 'success', startedAt: '2026-11-20T09:10:00Z' }] } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - H', 'H1', 'k', 'Timeout', 500))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('6e oudere run met hoger id telt niet als herstel', /nog niet opnieuw gedraaid/.test(w.u('1').afloop));
  // 7 model faalt → opnieuw, na 2× box
  w = wereld({ antwoord: function () { return { ok: false, fout: 'geen ruimte' }; } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - C', 'WFC1', 'k', 'Timeout', 500))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('7a mislukt: terug in de wacht', w.claude.length === 1 && w.staat.wacht.length === 1 && w.bericht.length === 0);
  w.t += 5 * MIN; await d.tik(); w.t += 5 * MIN; await d.tik();
  toets('7b na 2 pogingen: box, geen bericht', w.claude.length === 2 && w.box.filter(function (b) { return /niet onderzocht/.test(b); }).length === 1 && w.bericht.length === 0);
  // 8 06:xx meteen
  w = wereld({ t: Date.parse('2026-11-21T05:30:00Z') });   // 06:30 Amsterdam
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - D', 'WFD1', 'k', 'Timeout', 600))];
  d = w.dienst(); await d.tik();
  toets('8 alarm tussen 06 en 07 u: meteen onderzocht', w.claude.length === 1);
  // 9 plafond
  w = wereld();
  w.staat = { watermerk: 0, dag: { datum: '2026-11-21', n: S.PER_DAG } }; w.rijen = [rij(1, w.t, fmTekst('AI - E', 'WFE1', 'k', 'Timeout', 700))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('9 plafond: geen onderzoek, één box-regel', w.claude.length === 0 && w.box.filter(function (b) { return /plafond/.test(b); }).length === 1);
  // 10 stiltemelding weer gezond → opgelost
  w = wereld({ stilte: { 'AI - Outlook': { status: 'gezond', laatste_executie: '2026-11-21T09:10:00Z' } } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, 'Aanvoer stil\n\nAI - Outlook is stil sinds 2026-11-21 08:00 - 3 effectieve uren, drempel 2', 'stiltewachter')];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('10 stil en weer gezond → opgelost', w.af.length === 1 && w.af[0] === 's-AI - Outlook-1' && /Levert weer aan/.test(w.u('1-0').afloop) && w.bericht.length === 0);

  // 11 wv3760 stap 2: zelf opnieuw proberen, alleen bij een mislukte LEESknoop op de vaste lijst
  function opWereld(o) {
    o = o || {};
    const wid = o.wid || 'DVUqVkEIt8rKPR7L', ex = o.ex || 800;
    const w = wereld({ runs: { [wid]: o.runs || [{ id: ex, status: 'error', startedAt: '2026-11-21T08:58:00Z' }] } });
    w.opnieuw = []; w.staatBijRetry = null;
    w.io.run = async function (x) { return Object.assign({ id: String(x), mode: 'trigger', status: 'error', startedAt: '2026-11-21T08:58:00Z', retryOf: null, retrySuccessId: null }, o.run || {}); };
    w.io.opnieuw = async function (x) { w.opnieuw.push(String(x)); w.staatBijRetry = JSON.parse(JSON.stringify(w.staat)); if (o.retryFout) throw new Error(o.retryFout); return { id: 900, status: o.retryStatus || 'success' }; };
    if (o.uit) w.io.opnieuwUit = function () { return true; };
    if (o.knop) w.io.knopGeclaimd = function (x) { return o.knop === 'na-run' ? w.knopNaRun === true : String(x) === String(ex); };
    if (o.knop === 'na-run') { const r0 = w.io.run; w.io.run = async function (x) { const r = await r0(x); w.knopNaRun = true; return r; }; }   // David tikt tijdens de await
    w.staat = Object.assign({ watermerk: 0 }, o.staat || {});
    w.rijen = [rij(1, w.t, fmTekst(o.naam || 'AI - WhatsApp Nachtextractie', wid, o.knoop || 'Volglijst lezen (Intake)', o.fout || 'Service unavailable - try again later or consider setting this node to retry automatically', ex))];
    return w;
  }
  async function draai(w) { const d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik(); return d; }
  w = opWereld(); d = await draai(w);
  toets('11a leesknoop + 503 → precies één retry', w.opnieuw.length === 1 && w.opnieuw[0] === '800');
  toets('11b poging vóór de aanroep in de staat vastgelegd', w.staatBijRetry && w.staatBijRetry.opnieuw && w.staatBijRetry.opnieuw['800']);
  toets('11c retry gelukt → bewezen, kaart dicht, afloop zegt het', w.af.length === 1 && /zelf opnieuw geprobeerd vanaf de mislukte stap; dat lukte/.test(w.u('1').afloop));
  w.staat.wacht = [Object.assign({}, w.staat.uitkomsten['1'], { niet_voor: 0, pogingen: 0, workflow_id: 'DVUqVkEIt8rKPR7L', knoop: 'Volglijst lezen (Intake)', standaard: 'Service unavailable - try again later', executie: '800', soort: 'storing' })];
  d = w.dienst(); w.t += 5 * MIN; await d.tik();
  toets('11d herstart/nieuw onderzoek van dezelfde executie: geen tweede retry', w.opnieuw.length === 1);
  w = opWereld({ knoop: 'Schrijf naar raw_input' }); await draai(w);
  toets('11e schrijfknoop → geen retry', w.opnieuw.length === 0 && w.claude.length === 1);
  w = opWereld({ wid: 'WFBUITEN01', naam: 'AI - Buiten de lijst' }); await draai(w);
  toets('11f workflow buiten de lijst → geen retry', w.opnieuw.length === 0);
  w = opWereld({ fout: 'Your request is invalid or could not be processed by the service' }); await draai(w);
  toets('11g 400 op een leesknoop → geen retry', w.opnieuw.length === 0);
  w = opWereld({ runs: [{ id: 805, status: 'running', startedAt: '2026-11-21T09:05:00Z' }, { id: 800, status: 'error', startedAt: '2026-11-21T08:58:00Z' }] }); await draai(w);
  toets('11h latere (lopende) run → geen retry', w.opnieuw.length === 0);
  w = opWereld({ run: { mode: 'retry', retryOf: '700' } }); await draai(w);
  toets('11i run is zelf een retry → geen retry', w.opnieuw.length === 0);
  w = opWereld({ run: { retrySuccessId: '801' } }); await draai(w);
  toets('11j al eerder met succes herhaald → geen retry', w.opnieuw.length === 0);
  w = opWereld({ retryStatus: 'error' }); await draai(w);
  toets('11k retry faalt → nog kapot, geen kaart dicht', w.opnieuw.length === 1 && w.af.length === 0 && /ook dat mislukte/.test(w.u('1').afloop));
  w = opWereld({ retryFout: 'n8n retry http 500' }); await draai(w);
  toets('11l retry-aanroep faalt → afloop onbekend, niet opgelost', w.opnieuw.length === 1 && w.af.length === 0 && /of dat liep, is nog niet bekend/.test(w.u('1').afloop));
  w = opWereld({ staat: { dag: { datum: '2026-11-21', n: 0, opnieuw: S.OPNIEUW_PER_DAG } } }); await draai(w);
  toets('11m plafond per dag → geen retry', w.opnieuw.length === 0 && w.claude.length === 1);
  w = opWereld({ uit: true }); await draai(w);
  toets('11n noodrem → geen retry', w.opnieuw.length === 0);
  // wv4202: gedeelde claim met de knop Opnieuw proberen (Codex MOET 2)
  w = opWereld({ knop: true }); await draai(w);
  toets('11o David tikte al op Opnieuw proberen → geen retry', w.opnieuw.length === 0 && w.claude.length === 1);
  w = opWereld({ knop: 'na-run' }); await draai(w);
  toets('11p David tikt tijdens het lezen van de run → geen retry (claim na de await opnieuw getoetst)', w.opnieuw.length === 0);
  d = opWereld().dienst();
  toets('11q opnieuwGeclaimd: onbekende executie = nee', d.opnieuwGeclaimd('12345') === false);
  // (max. uren per workflow is een extra rem: een onderzoek start toch al uiterlijk 60 min na het alarm)
  // 12 latere retry (bv. van de inhaalslag) met retryOf = de foute run → bewezen
  w = wereld({ runs: { R1: [{ id: 51, status: 'success', startedAt: '2026-11-21T09:10:00Z', retryOf: '50' }, { id: 50, status: 'error', startedAt: '2026-11-21T08:59:00Z' }] } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - R', 'R1', 'k', 'Timeout', 50))];
  await draai(w);
  toets('12 latere retry van precies die run gelukt → opgelost', w.af.length === 1 && /opnieuw gedraaid vanaf de mislukte stap; dat lukte/.test(w.u('1').afloop));
  // 13 verbruik telt de cache mee; /health onthoudt het laatste onderzoek na een herstart
  w = wereld({ antwoord: function () { return { ok: true, data: { alarmen: [{ nr: 1, oorzaak: 'x', gevolg: 'y', mist_david: false, handeling_david: '' }] }, verbruik: { in: 2, cache_lees: 3000, cache_schrijf: 1000, uit: 200, ms: 2000, kosten: 0.01 } }; } });
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - V', 'V1', 'k', 'Timeout', 60))];
  await draai(w);
  toets('13a verbruik: invoer = nieuw + cache', w.staat.dag.verbruik.slice(-1)[0].in === 4002 && w.staat.dag.verbruik.slice(-1)[0].cache === 4000);
  d = w.dienst(); const hh = d.health();
  toets('13b health na herstart: laatst en vandaag uit de staat', hh.laatst && hh.laatst.verbruik && hh.laatst.verbruik.in === 4002 && hh.onderzoeken_vandaag === 1 && hh.opnieuw_vandaag === 0);
  // 14 Codex MOET 1: een tweede tik terwijl de eerste nog loopt doet niets
  w = wereld(); let los; w.io.claude = function () { w.claude.push('x'); return new Promise(function (r) { los = r; }); };
  w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, fmTekst('AI - L', 'L1', 'k', 'Timeout', 70))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; const p1 = d.tik(); await new Promise(function (r) { setTimeout(r, 10); });
  w.t += 11 * MIN; const r2 = await d.tik();
  toets('14 tik terwijl een onderzoek loopt: geen tweede', r2 && r2.stil === 'loopt' && w.claude.length === 1);
  los({ ok: true, data: { alarmen: [{ nr: 1, oorzaak: 'x', gevolg: 'y', mist_david: false, handeling_david: '' }] } }); await p1;

  // ── wv4120 (3C107/3C108) ──
  const GV = require(path.join(path.dirname(MOD), 'storing-gevolg.js'));
  // 15 let op alleen bij een automatisering die Davids dag raakt
  const mistAlles = function (n) { const a = []; for (let i = 1; i <= n; i++) a.push({ nr: i, oorzaak: 'Dienst weg.', gevolg: 'Je mist iets.', mist_david: true, handeling_david: '' }); return { ok: true, data: { alarmen: a, voorval_oorzaak: '' } }; };
  w = wereld({ antwoord: mistAlles }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, fmTekst('AI - Onbekend', 'ONBEKEND1', 'k', 'Timeout', 600))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('15a onbekende automatisering: geen kaart, geen bericht, wel een box-rij om de tabel aan te vullen', w.vj.length === 0 && w.bericht.length === 0 && w.u('1').gevolg === 'Je mist iets.' && w.box.length === 1);
  w = wereld({ antwoord: mistAlles }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, fmTekst('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'Start run', 'Timeout', 601))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('15b nachtwachter (raakt dag) niet ingehaald: na het onderzoek nog niets naar David', w.vj.length === 0 && w.bericht.length === 0);
  toets('15c gevolg uit de tabel, niet van het model', /^De nachtcontrole van je agenda/.test(w.u('1').gevolg_vast) && w.u('1').ingehaald.stand === 'nee');
  w.t += 4 * 3600000; await d.tik(); await d.tik();
  toets('15d na zijn geduld (4 u) niet ingehaald → één bericht in gewone taal, ook al zegt het model "niets"', w.bericht.length === 1 && /De nachtcontrole van je agenda/.test(w.bericht[0].t) && /Dat is zo sinds 10:00\./.test(w.bericht[0].t) && /Je hoeft niets te doen/.test(w.bericht[0].t) && !/Workflow|knoop|executie|AI - /.test(w.bericht[0].t));
  toets('15e met één box-rij voor de machinekamer', w.box.length === 1 && /nog niet hersteld: AI - Agenda-Wachter/.test(w.box[0]) && /kreeg hierover .* één bericht/.test(w.box[0]));
  w.t += 5 * 3600000; await d.tik(); w.t += 26 * 3600000; await d.tik();
  toets('15f daarna nooit meer, ook niet na een dag', w.bericht.length === 1 && w.box.length === 1);
  w.runs['2sGqWO46keLSzNQw'] = [{ id: 640, status: 'success', startedAt: new Date(w.t - 5 * MIN).toISOString() }]; w.t += 15 * MIN; await d.tik();
  toets('15g weer goed → stil dicht, geen "is terug"', Object.keys(w.staat.volg).length === 0 && w.bericht.length === 1);
  // 16 Ingehaald (puur) en Codex MOET 1: stroom weer gezond bewijst niet dat de gemiste aanvoer binnen is
  const kl = function (iso) { return iso.slice(11, 16); };
  let ih = GV.ingehaald({ soort: 'stil', r: GV.regel('am4hmDfEmCGOwCHD'), onderzoek: { stand: 'bewezen', afloop: 'Levert weer aan.', afloop_op: '2026-11-21T10:00:00Z' }, herstel: null });
  toets('16a stil + nodig + weer gezond → niet vast te stellen', ih.stand === 'onbekend' && /niet te zien/.test(ih.toelichting));
  ih = GV.ingehaald({ soort: 'stil', r: GV.regel('8swfS8Km2fhuJSdT'), onderzoek: null, herstel: { stand: 'weer-goed', op: '2026-11-21T10:00:00Z', tekst: 'Loopt weer.' } });
  toets('16b stil + vanzelf + weer gezond → ja met tijd', ih.stand === 'ja' && GV.ingehaaldTekst(ih, kl) === 'Ja, 10:00 — Loopt weer.');
  ih = GV.ingehaald({ soort: 'storing', r: GV.regel('2sGqWO46keLSzNQw'), onderzoek: null, herstel: { stand: 'weer-goed', op: 'x', tekst: 'Sindsdien weer goed gelopen.' } });
  toets('16c storing + nodig + latere run goed → niet vast te stellen (geen gok)', ih.stand === 'onbekend');
  ih = GV.ingehaald({ soort: 'storing', r: GV.regel('2sGqWO46keLSzNQw'), onderzoek: { stand: 'bewezen', afloop: 'Ingehaald.', afloop_op: '2026-11-21T09:30:00Z' }, herstel: null });
  toets('16d inhaalslag bewezen → ja', ih.stand === 'ja' && ih.op === '2026-11-21T09:30:00Z');
  ih = GV.ingehaald({ soort: 'storing', r: null, onderzoek: null, herstel: { stand: 'nog-fout', op: null, tekst: 'De laatste run liep ook mis.' } });
  toets('16e nog fout → nee', ih.stand === 'nee');
  // 17 voorvallen (puur)
  const A = function (ref, min, sl, fs) { return { ref: String(ref), t: Date.parse('2026-11-16T02:00:00Z') + min * MIN, sleutel: sl, foutsoort: fs || 'pod' }; };
  let vs = S.voorvallen([A(1, 0, 'a'), A(2, 10, 'b'), A(3, 20, 'c')]);
  toets('17a drie verschillende binnen een uur → één voorval', vs.length === 1 && vs[0].aantal === 3 && vs[0].id === 'v1');
  toets('17b twee storingen → geen voorval', S.voorvallen([A(1, 0, 'a'), A(2, 10, 'b')]).length === 0);
  toets('17c drie keer dezelfde storing → geen voorval', S.voorvallen([A(1, 0, 'a'), A(2, 10, 'a'), A(3, 20, 'a')]).length === 0);
  toets('17d drie verspreid over > 60 min → geen voorval', S.voorvallen([A(1, 0, 'a'), A(2, 40, 'b'), A(3, 61, 'c')]).length === 0);
  vs = S.voorvallen([A(1, 0, 'a'), A(2, 50, 'b'), A(3, 70, 'c'), A(4, 80, 'd')]);
  toets('17e venster schuift op: 50-70-80 vormt een voorval', vs.length === 1 && vs[0].id === 'v2' && vs[0].aantal === 3);
  toets('17f geweigerde verzoeken tellen niet', S.voorvallen([A(1, 0, 'a'), A(2, 10, 'b'), A(3, 20, 'c', 'sleutel')]).length === 0);
  vs = S.voorvallen([A(1, 0, 'a'), A(2, 5, 'b'), A(3, 10, 'c'), A(4, 70, 'd'), A(5, 75, 'e'), A(6, 80, 'f')]);
  toets('17g lange golf → twee voorvallen, elk alarm in één', vs.length === 2 && vs[0].refs.join() === '1,2,3' && vs[1].refs.join() === '4,5,6');
  // 18 voorval in de dienst: drie storingen tegelijk → één onderzoek met de voorvalvraag, oorzaak op de kop, één bericht met kop
  const metVoorval = function (n, prompt) { const a = []; for (let i = 1; i <= n; i++) a.push({ nr: i, oorzaak: 'Pod herstartte.', gevolg: 'g', mist_david: false, handeling_david: '' });
    return { ok: true, data: { alarmen: a, voorval_oorzaak: /## Voorval/.test(prompt) ? 'De pod herstartte om 03:10 voor een uitrol. Daardoor liepen drie nachtwachters vast.' : '' } }; };
  w = wereld({ antwoord: metVoorval }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, fmTekst('AI - A', 'VA1', 'k', 'Service unavailable - try again later', 801)), rij(2, w.t + 2 * MIN, fmTekst('AI - B', 'VB1', 'k', 'Service unavailable - try again later', 802)),
    rij(3, w.t + 4 * MIN, fmTekst('AI - C', 'VC1', 'k', 'Service unavailable - try again later', 803))];
  d = w.dienst(); await d.tik(); w.t += 20 * MIN; await d.tik();
  toets('18a één onderzoek met het voorvalblok', w.claude.length === 1 && /## Voorval: 3 storingen/.test(w.claude[0]));
  const kop = d.voorKop(['1', '2', '3']);
  toets('18b oorzaak op de kop', kop && kop.stand === 'klaar' && /pod herstartte/i.test(kop.oorzaak));
  toets('18c geen bericht', w.bericht.length === 0);
  w.t += 30 * MIN; await d.tik(); w.t += 30 * MIN; await d.tik();
  toets('18d geen tweede voorvalvraag', w.claude.length === 1);
  // 19 voorval ontstaat pas bij het derde alarm, dat ruis is (zelfde sleutel als eerder?) → nee: twee al uitgezocht, het derde is nieuw maar
  //    vervalt (te laat) → één los voorval-onderzoek met de al uitgezochte oorzaken als context
  w = wereld({ antwoord: metVoorval }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, fmTekst('AI - A', 'VA1', 'k', 'Timeout', 901)), rij(2, w.t + MIN, fmTekst('AI - B', 'VB1', 'k', 'Timeout', 902))];
  d = w.dienst(); await d.tik(); w.t += 16 * MIN; await d.tik();
  toets('19a twee storingen: onderzoek zonder voorvalblok', w.claude.length === 1 && !/## Voorval/.test(w.claude[0]));
  w.rijen.push(rij(3, w.t + 10 * MIN, fmTekst('AI - A', 'VA1', 'k', 'Timeout', 903)));   // zelfde sleutel als 1 → ruis, telt niet als derde storing
  w.t += 30 * MIN; await d.tik();
  toets('19b derde alarm met dezelfde sleutel: geen voorval', w.claude.length === 1 && Object.keys(w.staat.voorvallen || {}).length === 0);
  w.rijen.push(rij(4, w.t - 10 * MIN, fmTekst('AI - D', 'VD1', 'k', 'Timeout', 904)));
  w.staat.per_sleutel['VD1|k|anders'] = { ref: 'oud', op: w.t };   // de vierde is ruis (zelfde storing < 24 u): geen eigen onderzoek
  d = w.dienst(); await d.tik();
  toets('19c voorval ontstaat; alles al uitgezocht of ruis → nog niet meteen (15 min na het jongste)', Object.keys(w.staat.voorvallen).length === 1 && w.claude.length === 1);
  w.t += 10 * MIN; await d.tik();
  toets('19d los voorval-onderzoek: alleen het voorvalblok, met de al uitgezochte oorzaken', w.claude.length === 2 && /## Voorval/.test(w.claude[1]) && !/^## Alarm /m.test(w.claude[1]) && /al uitgezocht: Pod herstartte/.test(w.claude[1]));
  toets('19e kop krijgt de oorzaak; geen bericht', /pod herstartte/i.test((d.voorKop(['1', '2', '4']) || {}).oorzaak) && w.bericht.length === 0);

  // ── wv4948: opvang en opvolging ──
  const FM = function (wf, wid, kn, ex, f) { return fmTekst(wf, wid, kn, f || 'Timeout', ex); };
  const uur6 = function (iso) { return Date.parse(iso); };
  async function loop(w, d, minuten) { for (let i = 0; i < minuten; i += 5) { w.t += 5 * MIN; await d.tik(); } }
  // 20 opvang
  toets('20a wat wel en niet opgevangen wordt', S.opvangSoort('foutmelder', 'dringend') && S.opvangSoort('stiltewachter', 'dringend') && S.opvangSoort('stiltewachter-david', 'dringend') && S.opvangSoort('meelezer', 'dringend', 'Signal-lezer: 500') &&
    !S.opvangSoort('meelezer', 'normaal', 'Outlook is uitgelogd') && !S.opvangSoort('meelezer', 'dringend', '⚠️ Outlook-meelezen — [outlook/login] log in (seintje naar de app mislukt: x)') && !S.opvangSoort('quotumalarm', 'dringend') && !S.opvangSoort('script', 'dringend') && !S.opvangSoort('storing', 'normaal'));
  w = wereld(); w.staat = { watermerk: 0 }; d = w.dienst(); await d.tik();
  let op = d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Second Brain - Mail Processor', 'BIDXbs6nAN3vWLcJ', 'k', 950), sleutel: '11:Foutmelder:0', id: 'a1' });
  toets('20b opgevangen en meteen op schijf', op && op.id === 'a1' && !op.dubbel && w.staat.opvang.length === 1);
  op = d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'zelfde', sleutel: '11:Foutmelder:0', id: 'a2' });
  toets('20c zelfde sleutel nog eens (herhaling van n8n) = dubbel, zelfde id', op && op.dubbel && op.id === 'a1' && w.staat.opvang.length === 1);
  w.rijen.push(rij(20, w.t, FM('AI - Second Brain - Mail Processor', 'BIDXbs6nAN3vWLcJ', 'k', 950)));
  await loop(w, d, 5);
  toets('20d de rij van n8n staat er al → niets bijgeschreven, opvang leeg', w.zelf.length === 0 && w.staat.opvang.length === 0 && Object.keys(w.staat.volg).length === 1);
  d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Personeels-Wachter', 'ExKOlDQ012gyJRuB', 'k', 951), sleutel: '12:F:0', id: 'a3' });
  await loop(w, d, 10);
  toets('20e insert van n8n mislukt → de pod schrijft de rij bij en volgt hem', w.zelf.length === 1 && /executie 951/.test(w.zelf[0].tekst) && !!w.staat.volg['w:ExKOlDQ012gyJRuB']);
  const stilT = 'Aanvoer stil\n\nAI - Outlook is stil sinds 2026-11-21 08:00 - 3 effectieve uren, drempel 2';
  w.io.leesStil = function (t) { return String(t).split('\n').map(function (l) { return /^(.+?) is stil sinds (\S+ \S+)/.exec(l.trim()); }).filter(Boolean).map(function (m) { return { naam: m[1], sinds: m[2], uren: '3', drempel: '2' }; }); };
  w.stilte['AI - Outlook'] = { status: 'stil', laatste_executie: '2026-11-21T07:00:00Z', pijplijn_id: 'am4hmDfEmCGOwCHD', raakt_david: 'ja' };
  d.opvang({ bron: 'stiltewachter', klasse: 'dringend', tekst: stilT + '\nAI - X is terug, na 3 uur stilte (stil sinds do 1-1 01:00).', sleutel: '13:a:0', id: 'a4' });
  d.opvang({ bron: 'stiltewachter-david', klasse: 'dringend', tekst: stilT, sleutel: '13:b:0', id: 'a5' });
  await loop(w, d, 10);
  toets('20f stilte via twee berichten → één rij, "is terug" telt niet, geen box', w.zelf.length === 2 && w.zelf[1].bron === 'stiltewachter' && w.staat.opvang.length === 0 && w.box.length === 0);
  toets('20g stilte en mislukte run van dezelfde automatisering = één item op workflow-id', !!w.staat.volg['w:am4hmDfEmCGOwCHD'] && w.staat.volg['w:am4hmDfEmCGOwCHD'].raakt === true && !w.staat.volg['s:AI - Outlook']);
  d.opvang({ bron: 'stiltewachter', klasse: 'dringend', tekst: 'Niet vast te stellen: AI - Y. Geen alarm gegeven.', sleutel: '14:a:0', id: 'a6' });
  await loop(w, d, 5);
  toets('20h tekst die geen storing is → box, niet weg', w.box.length === 1 && /Niet vast te stellen: AI - Y/.test(w.box[0]) && w.staat.opvang.length === 0);
  d.opvang({ bron: 'meelezer', klasse: 'dringend', tekst: 'Signal-lezer: 500 - {"error":"x"} — is de container er?', sleutel: '15:Alarm:0', id: 'a7' });
  await loop(w, d, 10);
  toets('20i alarm van een meelezer → rij in het foutmelder-formaat', w.zelf.length === 3 && /^AI - Signal meelezen - knoop: melding van de lezer$/m.test(w.zelf[2].tekst) && /executie 15$/m.test(w.zelf[2].tekst) && !!w.staat.volg['w:8swfS8Km2fhuJSdT']);
  w.io.schrijfStaat = function () { throw new Error('schijf vol'); };
  toets('20j niet op schijf te zetten → niet opgevangen (bericht gaat door)', d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'x', sleutel: '16:a:0', id: 'a8' }) === null);
  w = wereld(); w.staat = { watermerk: 0, tik_ok: w.t - 31 * MIN }; d = w.dienst(); w.t += 21 * MIN;
  toets('20k dienst > 30 min zonder geslaagde ronde → niet opgevangen', d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'x', sleutel: '17:a:0', id: 'a9' }) === null);
  w.io.opvangUit = function () { return true; }; w.staat.tik_ok = w.t;
  toets('20l noodrem', w.dienst().opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'x', sleutel: '18:a:0', id: 'b1' }) === null);
  w = wereld(); w.staat = { watermerk: 0 }; d = w.dienst(); await d.tik(); w.bufferFout = true;
  d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Actie-Bewaker', 'mYPR5ObQheQOcnyd', 'k', 960), sleutel: '19:a:0', id: 'b2' });
  await loop(w, d, 60);
  toets('20m bufferrij lukt nooit → na 45 min toch de opvolging in', w.staat.opvang.length === 0 && !!w.staat.volg['w:mYPR5ObQheQOcnyd']);
  await loop(w, d, 4 * 60);
  toets('20n en David krijgt zijn ene bericht', w.bericht.length === 1 && /open actiepunten/.test(w.bericht[0].t));
  w = wereld(); w.staat = { watermerk: 0 }; d = w.dienst(); await d.tik(); w.io.bufferRijen = async function () { throw new Error('n8n weg'); };
  d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Actie-Bewaker', 'mYPR5ObQheQOcnyd', 'k', 961), sleutel: '19:b:0', id: 'b3' });
  w.io.afloop = async function () { return { leesfout: true }; };
  await loop(w, d, 5 * 60);
  toets('20o n8n helemaal niet te lezen: nog wachten', w.bericht.length === 0 && !!w.staat.volg['w:mYPR5ObQheQOcnyd']);
  await loop(w, d, 3 * 60);
  toets('20p na 3 u extra toch het bericht, eerlijk dat het niet na te gaan is', w.bericht.length === 1 && /kon ik niet nagaan/.test(w.bericht[0].t));
  toets('20q en intussen neemt de dienst geen nieuwe meldingen meer aan', d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'x', sleutel: '19:c:0', id: 'b4' }) === null);
  w = wereld(); w.rijen = [rij(1, w.t, FM('AI - Oud', 'AAAAAAAA1', 'k', 1))]; d = w.dienst();
  toets('20r nog nooit een ronde gedaan → niet opgevangen (Codex MOET 1)', d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: 'x', sleutel: '21:a:0', id: 'c1' }) === null);
  w = wereld({ t: Date.parse('2026-11-21T22:30:00Z') }); w.staat = { watermerk: 0 }; w.io.box = function () { return false; }; d = w.dienst(); await d.tik();
  d.opvang({ bron: 'stiltewachter', klasse: 'dringend', tekst: 'Niet vast te stellen: AI - Z.', sleutel: '22:a:0', id: 'c2' });
  await loop(w, d, 7 * 60);
  toets('20s box dicht en nacht: het losse bericht wacht (Codex MOET 3)', w.bericht.length === 0 && w.staat.opvang.length === 1);
  await loop(w, d, 60);
  toets('20t na 07:00 alsnog', w.bericht.length === 1 && w.staat.opvang.length === 0);
  w = wereld(); w.staat = { watermerk: 0 }; d = w.dienst(); await d.tik(); w.io.bufferRijen = async function () { throw new Error('n8n weg'); }; w.io.foutSoort = function () { return 'sleutel'; };
  d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Actie-Bewaker', 'mYPR5ObQheQOcnyd', 'k', 962), sleutel: '23:a:0', id: 'c3' });
  await loop(w, d, 60);
  toets('20u geweigerde sleutel terwijl n8n weg is → toch gevolgd (Codex ronde 2)', !!w.staat.volg['w:mYPR5ObQheQOcnyd']);
  w = wereld(); w.staat = { watermerk: 0 }; d = w.dienst(); await d.tik();
  const z1 = d.opvang({ bron: 'meelezer', klasse: 'dringend', tekst: 'Parro-meelezen: x', id: 'd1' }), z2 = d.opvang({ bron: 'meelezer', klasse: 'dringend', tekst: 'Parro-meelezen: x', id: 'd2' });
  toets('20v zonder sleutel nooit als dubbel weggezet (Codex ronde 4)', z1 && z2 && !z2.dubbel && w.staat.opvang.length === 2);
  w = wereld({ runs: { '2sGqWO46keLSzNQw': [{ id: 995, status: 'error', startedAt: '2026-11-21T08:59:50Z' }, { id: 994, status: 'success', startedAt: '2026-11-21T08:59:30Z' }] } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'k', 995))]; d = w.dienst(); await d.tik(); await loop(w, d, 30);
  toets('20w een goede run vlak vóór de mislukte telt niet als herstel (Codex ronde 4)', Object.keys(w.staat.volg).length === 1);
  // 21 opvolging
  w = wereld({ antwoord: function () { return { ok: false, fout: 'model weg' }; } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'Start run', 970))];
  d = w.dienst(); await d.tik(); await loop(w, d, 4 * 60 + 5);
  toets('21a model uit en onderzoek vervallen: het bericht komt toch', w.bericht.length === 1 && /niet-onderzocht/.test(w.u('1').uitkomst));
  w = wereld({ t: uur6('2026-11-21T00:30:00Z') }); w.staat = { watermerk: 0 };   // 01:30
  w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'Start run', 971))];
  d = w.dienst(); await d.tik(); await loop(w, d, 5 * 60 + 25);   // tot 06:55
  toets('21b stille uren: niets vóór 07:00', w.bericht.length === 0 && Object.keys(w.staat.volg).length === 1);
  await loop(w, d, 10);
  toets('21c om 07:00 nog kapot → bericht', w.bericht.length === 1);
  w = wereld({ t: uur6('2026-11-21T00:30:00Z') }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'Start run', 972))];
  d = w.dienst(); await d.tik(); await loop(w, d, 5 * 60); w.inhaal[972] = { status: 'ingehaald', op: new Date(w.t).toISOString() }; await loop(w, d, 60);
  toets('21d vóór 07:00 ingehaald → niets, kaart dicht', w.bericht.length === 0 && w.af.length === 1 && Object.keys(w.staat.volg).length === 0);
  w = wereld({ t: uur6('2026-11-21T02:16:00Z') }); w.staat = { watermerk: 0 };   // golf 16-11: drie nachtwachters
  w.rijen = [rij(1, w.t, FM('AI - Correspondentie-Wachter', 's671dCP1OdjwzBGU', 'k', 973)), rij(2, w.t + 20 * MIN, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'k', 974)), rij(3, w.t + 35 * MIN, FM('AI - Personeels-Wachter', 'ExKOlDQ012gyJRuB', 'k', 975))];
  const alle3 = w.rijen; w.rijen = []; d = w.dienst(); w.staat = { watermerk: 0 };
  for (let i = 0; i < 8 * 60; i += 5) { w.rijen = alle3.filter(function (x) { return Date.parse(x.createdAt) <= w.t; }); await d.tik(); w.t += 5 * MIN; }
  toets('21e golf: één bericht met drie punten', w.bericht.length === 1 && (w.bericht[0].t.match(/^• /gm) || []).length === 3 && /^Er gingen 3 dingen mis/.test(w.bericht[0].t));
  w = wereld({ runs: { ruUxLjRmYxgM8jzp: [{ id: 981, status: 'success', startedAt: '2026-11-21T09:10:00Z' }] } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - Mailconcept naar Gmail', 'ruUxLjRmYxgM8jzp', 'k', 980))];
  d = w.dienst(); await d.tik(); await loop(w, d, 70);
  toets('21f los werk (mailconcept): een latere goede run bewijst niets → bericht met wat hij kan doen', w.bericht.length === 1 && /mailconcept/.test(w.bericht[0].t) && /Dat ging mis om 10:00/.test(w.bericht[0].t) && /vraag het dan hier opnieuw/.test(w.bericht[0].t) && !/Je hoeft niets/.test(w.bericht[0].t));
  toets('21f2 los werk is na het bericht klaar', Object.keys(w.staat.volg).length === 0);
  w.rijen.push(rij(2, w.t, FM('AI - Mailconcept naar Gmail', 'ruUxLjRmYxgM8jzp', 'k', 990))); await loop(w, d, 70);
  { const w2 = wereld(); w2.staat = { watermerk: 0 }; w2.io.box = function () { return false; }; w2.rijen = [rij(1, w2.t, FM('AI - Mailconcept naar Gmail', 'ruUxLjRmYxgM8jzp', 'k', 1980))];
    const d2 = w2.dienst(); await d2.tik(); await loop(w2, d2, 70); w2.rijen.push(rij(2, w2.t, FM('AI - Mailconcept naar Gmail', 'ruUxLjRmYxgM8jzp', 'k', 1990))); await loop(w2, d2, 70);
    toets('21f5 ook als de box dicht is krijgt een volgend verloren concept zijn bericht (Codex ronde 5)', w2.bericht.length === 2); }
  toets('21f3 een volgend verloren concept dezelfde dag: eigen bericht', w.bericht.length === 2);
  w = wereld(); w.staat = { watermerk: 0 }; for (let i = 1; i <= 14; i++) { w.rijen.push(rij(i, w.t, FM('AI - Mailconcept naar Gmail', 'ruUxLjRmYxgM8jzp', 'k', 700 + i))); if (i > 2) w.inhaal[700 + i] = { status: 'ingehaald', op: new Date(w.t).toISOString() }; }
  d = w.dienst(); await d.tik(); await loop(w, d, 70);
  toets('21f4 meer dan 12 verloren runs, de laatste 12 ingehaald → toch bericht (Codex MOET 2)', w.bericht.length === 1);
  w = wereld({ antwoord: function () { return { ok: true, data: { alarmen: [{ nr: 1, oorzaak: 'Inlog weg.', gevolg: 'x', mist_david: true, handeling_david: 'Log opnieuw in.' }] } }; } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'k', 982))];
  d = w.dienst(); await d.tik(); await loop(w, d, 5 * 60);
  toets('21g er staat al een kaart in Voor jou → geen bericht ernaast', w.vj.length === 1 && w.bericht.length === 0 && /kaart in Voor jou/.test(w.box.join()));
  w = wereld(); w.staat = { watermerk: 0 }; let hsOp = null; w.io.afloop = async function () { return { runs: [{ id: 999, status: 'success', startedAt: new Date(w.t - MIN).toISOString() }], hartslag: hsOp }; };
  w.rijen = [rij(1, w.t, FM('AI - Signal meelezen', '8swfS8Km2fhuJSdT', S.LEZER_KNOOP, 983))];
  d = w.dienst(); await d.tik(); await loop(w, d, 60);
  toets('21h meelezer: geslaagde runs zijn geen bewijs', Object.keys(w.staat.volg).length === 1);
  hsOp = new Date(w.t).toISOString(); await loop(w, d, 20);
  toets('21i verse hartslag wel → dicht, geen bericht', Object.keys(w.staat.volg).length === 0 && w.af.length === 1 && w.bericht.length === 0);
  w = wereld({ stilte: { 'AI - Q': { status: 'stil', laatste_executie: '2026-11-21T06:00:00Z', pijplijn_id: 'hartslag-locatie', raakt_david: 'nee' } } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, 'Aanvoer stil\n\nAI - Q is stil sinds 2026-11-21 08:00 - 3 effectieve uren, drempel 2', 'stiltewachter')];
  d = w.dienst(); await d.tik(); await loop(w, d, 7 * 60);
  toets('21j stilte die zijn dag niet raakt → na 6 u box, nooit een bericht', w.bericht.length === 0 && w.box.filter(function (b) { return /nog niet hersteld/.test(b); }).length === 1);
  w = wereld(); w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, FM('AI - Voorwerk (acties in porties)', '1e5YVrDUV5aOAJaf', 'Hartslag stempel (07:05)', 984))];
  d = w.dienst(); await d.tik(); await loop(w, d, 5 * 60);
  toets('21k alleen de hartslagknoop faalde: het werk was gedaan, geen bericht', w.bericht.length === 0);
  w = wereld(); w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, FM('AI - Personeels-Wachter', 'ExKOlDQ012gyJRuB', 'Hartslag stempel', 991))];
  w.runs.ExKOlDQ012gyJRuB = [{ id: 992, status: 'error', startedAt: new Date(w.t + 10 * MIN).toISOString() }];
  d = w.dienst(); await d.tik(); await loop(w, d, 7 * 60);
  const boxVoor = w.box.length; w.rijen.push(rij(2, w.t, FM('AI - Personeels-Wachter', 'ExKOlDQ012gyJRuB', 'Start run', 993))); await loop(w, d, 20);
  toets('21k2 stond al in de box (alleen de hartslag), daarna een echte fout → alsnog een bericht (Codex ronde 2)', boxVoor === 1 && w.bericht.length === 1);
  w = wereld(); w.staat = { watermerk: 0 }; w.rijen = [rij(1, w.t, FM('AI - Agenda-Wachter', '2sGqWO46keLSzNQw', 'k', 985))];
  let faal = true; const b0 = w.io.bericht; w.io.bericht = async function (t, s) { if (faal) return false; return b0(t, s); };
  d = w.dienst(); await d.tik(); await loop(w, d, 5 * 60 + 15);
  toets('21l bericht komt niet weg → na een uur in de box, en blijft proberen', w.box.filter(function (b) { return /bericht kwam niet weg/.test(b); }).length === 1 && !w.staat.volg['w:2sGqWO46keLSzNQw'].gemeld);
  faal = false; await loop(w, d, 5);
  toets('21m lukt het weer, dan alsnog één bericht', w.bericht.length === 1 && w.box.filter(function (b) { return /nog niet hersteld/.test(b); }).length === 1);
  toets('21n hartslag na een geslaagde ronde, hooguit elk kwartier', w.hs > 10 && w.hs < 30);
  w = wereld({ inhaal: { 997: { status: 'ingehaald', op: '2026-11-21T09:30:00Z' } } }); w.staat = { watermerk: 0 };
  w.rijen = [rij(1, w.t, FM('AI - WhatsApp Nachtextractie', 'DVUqVkEIt8rKPR7L', 'knoop A', 996)), rij(2, w.t + MIN, FM('AI - WhatsApp Nachtextractie', 'DVUqVkEIt8rKPR7L', 'knoop B', 997))];
  d = w.dienst(); await d.tik(); await loop(w, d, 45);
  toets('21q ingehaald bewijst alleen die ene run: alleen zijn kaart dicht (Codex ronde 5)', w.af.length === 1 && /knoop B/.test(w.af[0]));
  // MailMan bewaart alleen mislukte runs: elk uur een alarm → na zijn geduld één bericht; hield het op, dan niets (Codex ronde 3)
  for (const stopt of [false, true]) {
    w = wereld(); w.staat = { watermerk: 0 }; const fouten = []; const w1 = w;
    w.io.afloop = async function () { return { alleen_fouten: true, runs: fouten.filter(function (r) { return Date.parse(r.startedAt) <= w1.t; }).slice(-10) }; };
    d = w.dienst();
    for (let i = 0; i < 6 * 60; i += 5) {
      if (i % 15 === 0 && !(stopt && i > 60)) fouten.push({ id: 5000 + i, status: 'error', startedAt: new Date(w.t).toISOString() });
      if (i % 65 === 0 && !(stopt && i > 60)) w.rijen.push(rij(50 + i, w.t, FM('AI - MailMan', 'a2uQmFJuV38kcwMJ', 'k', 5000 + i)));
      await d.tik(); w.t += 5 * MIN;
    }
    toets('21p MailMan ' + (stopt ? 'hield op met falen → niets' : 'faalt uren door → één bericht'), stopt ? w.bericht.length === 0 && Object.keys(w.staat.volg).length === 0 : w.bericht.length === 1);
  }
  w = wereld(); w.staat = { watermerk: 0 }; w.bufferFout = true; d = w.dienst(); await d.tik();
  d.opvang({ bron: 'foutmelder', klasse: 'dringend', tekst: FM('AI - Research-scout', 'OcLEvP7xgEd9khA3', 'k', 986), sleutel: '20:a:0', id: 'b9' });
  await loop(w, d, 50 * 60);
  toets('21o Codex MOET 1: zonder kaart en zonder bewijs na 48 u → box, niet stil weg', w.box.filter(function (b) { return /nog niet hersteld: AI - Research-scout/.test(b); }).length === 1);
  console.log(ok + ' goed, ' + fout + ' fout');
  process.exit(fout ? 1 : 0);
})();
EINDE
node "$T/toets.js" "$HIER"
