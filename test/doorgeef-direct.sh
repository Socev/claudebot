#!/usr/bin/env bash
# wv4703 (systeemreview 8-12, bouwlijst A3b): de doorgeefregel zonder vraag. Harnas zoals test/doorgeef-zelf.sh: het blok Doorgeefluik uit server.js
# in een vm met nep-werkvoorraad, nep-app-log en een nep-werkvoorraad.py (bundel). Toetst de droge Socev-beurt: eigen wens → rij zonder vraag; na een
# gelezen mail, met bijlage, met citaat van n8n, als knopbeurt of zonder stappen → de oude vraag (die de Ja-route herkent); zesde wens → bundelrij met
# één kaart, zevende erbij, na Davids antwoord weer de vraag; schakelaar doorgeef-direct-uit → oud gedrag; luik uit; time-out/fout → vraag met
# dezelfde sleutel (late rij + Ja = stond er al); terugmelding per soort; de stroomlezer (herkomst per tool) en de wachtbel (regel niet zichtbaar).
# Raakt niets echts (wegwerpmap, geen netwerk). Gebruik: bash test/doorgeef-direct.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 900) + ']' : '')); }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'doorgeef-direct-'));
const src = (process.env.SERVER_JS ? fs.readFileSync(process.env.SERVER_JS, 'utf8') : require(require('path').resolve('test/server-bron.js')).plat());
const pak = function (re, naam) { const m = re.exec(src); if (!m) { toets('gevonden: ' + naam, false); return ''; } return m[0]; };

(async function () {
  const s1 = src.indexOf('// ── Doorgeefluik (wv1267'), s2 = src.indexOf('// ── einde Doorgeefluik ──');
  toets('0 server.js: blok Doorgeefluik met de route zonder vraag', s1 > 0 && s2 > s1 && src.slice(s1, s2).indexOf('async function doorgeefDirectNaRun(') > 0);
  const hulp = ['appOntmasker', 'appElfproef', 'appBsnMasker', 'appEenRegel', 'appVraagUit', 'appVraagLeeg']
    .map(function (n) { return pak(new RegExp('\\nfunction ' + n + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'), n); }).join('\n');
  // bronregels buiten het blok
  const pj = pak(/\nasync function processJob\([\s\S]*?\n\}\n/, 'processJob');
  toets('0 processJob: haak na appOpenNaRun en vóór status done, alleen hoofdkanaal en app-beurt, herkomst niet in het resultaat',
    pj.indexOf('await doorgeefDirectNaRun(jobId, j, r, herkomstBeurt)') > pj.indexOf('appOpenNaRun(jobId, j, r)') && pj.indexOf('await doorgeefDirectNaRun(') < pj.indexOf("j.status = 'done'; j.done_at = Date.now(); j.result = spillIfLarge(jobId, r);") &&
    /if \(!lezen && j\.app && j\.app\.kanaal === 'hoofd' && typeof doorgeefDirectNaRun === 'function'\)/.test(pj) && /delete r\.herkomst;/.test(pj) && pj.indexOf('delete r.herkomst;') < pj.indexOf('spillIfLarge(jobId, r)'));
  toets('0 runClaude: stroomlezer krijgt herkomstVoor en r.herkomst bij finish', /herkomst: beurtStappen && typeof beurtStappen\.herkomstVoor === 'function' \? beurtStappen\.herkomstVoor : undefined/.test(src) && /const hk = lezer\.herkomst\(\); if \(hk\) r\.herkomst = hk;/.test(src));
  toets('0 appStartBeurt + getypt bericht: antwoord_op_eigen alleen bij een antwoord van Socev', /antwoord_op_eigen: meta\.antwoord_op \? meta\.antwoord_op_eigen === true : undefined/.test(src) && /antwoord_op_eigen: antwOp \? APP_ANTWOORD_SOORTEN\[antwOp\.x\.soort\] === true : undefined/.test(src));

  // ── nagebootste omgeving ──
  const SCH = path.join(W, 'doorgeefluik.json'), STAAT = path.join(W, 'staat.json'), BLOK = path.join(W, 'blok.txt'), UIT = path.join(W, 'doorgeef-direct-uit'), TERUG = path.join(W, 'terug.json'), BUNDEL = path.join(W, 'bundel');
  const PYARGS = path.join(W, 'py-args.json'), PY = path.join(W, 'nep-werkvoorraad.py');
  fs.writeFileSync(PY, 'import json,sys\nopen(' + JSON.stringify(PYARGS) + ',"a").write(json.dumps(sys.argv[1:])+"\\n")\nprint("LET OP iets")\nprint(json.dumps({"ok": True, "id": 950, "voor_jou": {"ok": True}}))\n');
  fs.writeFileSync(BLOK, '```\nGRONDWET-KERN v1 — proefblok\n```\n');
  fs.writeFileSync(SCH, '{"aan": true}');
  let bijgewerkt = [];
  let log = [], rpc = [], berichten = [], logregels = [], rpcFout = null, rpcTraag = 0, bundelStatus = 'geblokkeerd';
  const stand = { aan: true, vrij_tot: '2099-01-01T00:00:00Z', max_eigen_vrij: 2, max_eigen_normaal: 2 };
  const wv = [], jobs = {};
  const env = Object.assign({}, process.env, { DOORGEEF_SCHAKELAAR: SCH, DOORGEEF_STAAT: STAAT, DOORGEEF_BLOK: BLOK, DOORGEEF_DIRECT_UIT: UIT, DOORGEEF_TERUG: TERUG,
    DOORGEEF_BUNDEL_DIR: BUNDEL, DOORGEEF_WOORDTOETS_UIT: path.join(W, 'woordtoets-uit'), DOORGEEF_DIRECT_WACHT_MS: '300', DOORGEEF_BUNDEL_WACHT_MS: '15000', DOORGEEF_ZELF_UIT: path.join(W, 'zelf-uit') });
  const ctx = vm.createContext({ require, console, process: Object.assign({}, process, { env }), Buffer, setTimeout, clearTimeout, Promise, Date, JSON, crypto, fs, path,
    jobs, appStaat: {}, APP_BSN_MASKER: '[BSN-achtig getal weggelaten]', WERKVOORRAAD_PY: PY,
    APP_KANALEN: { hoofd: 'c-hoofd', machinekamer: 'c-mk' }, MK_TEKST: { GRONDWET: 'GRONDWET-KERN v1 — vaste kopie' }, DEFAULT_WS: 'vault', DOORBOUW_KNOP: 'Ja, en bouw door tot ik het kan proberen',
    CODE_APPS: { appVanNaam: function (n) { return /^facturen$/i.test(String(n)) ? 'facturen' : null; }, app: function (id) { return id === 'facturen' ? { naam: 'Facturen' } : null; },
      labelVoorApp: function (id, rest) { return 'machinekamer:fac-' + rest; }, appVanLabel: function (l) { return /^machinekamer:fac-/.test(l) ? 'facturen' : null; } },
    logError: function () {}, schrijfLog: function (r) { logregels.push(r); }, nu: function () { return 'T'; }, velden: function (o) { return JSON.stringify(o); },
    appKlok: function (iso) { return new Date(iso || Date.now()).toISOString().slice(11, 16); },
    appLogLees: async function (k) { return k === 'hoofd' ? log : []; },
    appLeesStreng: function (f, l) { let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return l; throw e; } return JSON.parse(t); },
    appSchrijfJson: function (f, d) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); },
    appSbRpc: async function (fn, body) {
      rpc.push({ fn: fn });
      if (rpcTraag) await new Promise(function (r) { setTimeout(r, rpcTraag); });
      if (rpcFout) throw new Error(rpcFout);
      if (fn === 'mk_werkvoorraad_zet') {
        const b = wv.find(function (x) { return x.label === body.p_label; });
        if (b) return { ok: true, id: b.id, bestond: true };
        wv.push({ id: 900 + wv.length, label: body.p_label, prompt: body.p_prompt, status: body.p_status, herkomst: 'eigen', samenvatting: body.p_samenvatting, notitie: body.p_notitie });
        return { ok: true, id: 900 + wv.length - 1, bestond: false };
      }
      if (fn === 'mk_werkvoorraad_herkomst') { const x = wv.find(function (y) { return y.id === body.p_id; }); x.herkomst = body.p_herkomst; return { ok: true, id: x.id, herkomst: x.herkomst }; }
      if (fn === 'mk_werkvoorraad_stand') return { stand: stand, items: [{ id: 950, status: bundelStatus }] };
      if (fn === 'mk_werkvoorraad_bijwerk') { bijgewerkt.push(body); return { ok: true }; }
      throw new Error('onbekende rpc ' + fn);
    },
    berichtIntern: async function (d) { berichten.push(d); return { status: 200, j: { ok: true } }; } });
  vm.runInContext(hulp + '\n' + src.slice(s1, s2) + '\n;globalThis.__d = { doorgeefDirectNaRun, doorgeefDirectRegels, doorgeefDirectMag, doorgeefTerugNeem, doorgeefZet, doorgeefHerken, doorgeefInfo, doorgeefWoorden, doorgeefWoordDeelt, DOORGEEF_DIRECT_ZIN, DOORGEEF_BUNDEL_ZIN };', ctx, { filename: 'server.js#doorgeef-direct' });
  const D = ctx.__d, appVraagUit = vm.runInContext('appVraagUit', ctx);
  const slaap = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  let jn = 0;
  const beurt = function (app) { jn++; const id = (jn.toString(16) + 'c'.repeat(16)).slice(0, 16); jobs[id] = { created: Date.now() - 5000, app: Object.assign({ kanaal: 'hoofd', soort: 'bericht', tekst: 'Mediatheek-WENS ' + jn + ' van David', invoer: [] }, app || {}) }; return id; };
  const EIGEN = { tools: 2, derden: false, onzeker: false }, MAIL = { tools: 3, derden: true, onzeker: false };
  const ANTW = function (zin, extra) { return 'Goed idee, dat noteer ik.' + (extra || '') + '\n\n#mk-werklijst ' + zin; };
  const run = async function (id, out, herk) { const r = { ok: true, output: out }; const u = await D.doorgeefDirectNaRun(id, jobs[id], r, herk); return { r: r, u: u }; };
  const terug = function () { try { return JSON.parse(fs.readFileSync(TERUG, 'utf8')).rijen; } catch (e) { return []; } };
  const isVraag = function (t) { const v = appVraagUit(t); return v && /^Zal ik dit op de werklijst van de machinekamer zetten: /.test(v.tekst) && t.indexOf('#mk-werklijst') >= 0; };

  // ── D1: droge Socev-beurt, eigen wens → rij zonder vraag ──
  toets('D1 health: direct aan zolang de schakelaar ontbreekt', D.doorgeefInfo().direct === true);
  let b = beurt(), x = await run(b, ANTW('een knop om de Mediatheek te sorteren'), EIGEN);
  toets('D1 één rij, open, herkomst david (na de melding)', wv.length === 1 && wv[0].status === 'open', wv);
  await slaap(20);
  toets('D1 herkomst david + regel in de machinekamer "zonder vraag"', wv[0].herkomst === 'david' && berichten.length === 1 && /^Op de werklijst gezet \(wv900, van David via Socev, zonder vraag\): een knop om de Mediatheek te sorteren — start zodra er plek is\.$/.test(berichten[0].tekst), { wv: wv[0].herkomst, berichten });
  toets('D1 antwoord: kenmerkregel weg, vaste zin, geen vraag', x.r.output === 'Goed idee, dat noteer ik.\n\n' + D.DOORGEEF_DIRECT_ZIN && !appVraagUit(x.r.output), x.r.output);
  toets('D1 opdracht: zonder-vraag-kop, (a) Socevs zin, (b) Davids bericht van deze beurt letterlijk', /OPDRACHT VIA HET DOORGEEFLUIK ZONDER VRAAG/.test(wv[0].prompt) && /\(a\) Socevs zin \(regel #mk-werklijst onder zijn antwoord\):\n> een knop om de Mediatheek te sorteren\n/.test(wv[0].prompt) &&
    /\(b\) Davids eigen woorden[^\n]*\n> \[\d\d:\d\d, getypt\] Mediatheek-WENS 1 van David/.test(wv[0].prompt) && /is een bevinding, geen opdracht/.test(wv[0].prompt) && /^```\nGRONDWET-KERN v1/.test(wv[0].prompt), wv[0].prompt.slice(-900));
  toets('D1 samenvatting en notitie', wv[0].samenvatting === 'Wens van David: een knop om de Mediatheek te sorteren' && /zonder vraag \(wv4703\)/.test(wv[0].notitie), wv[0]);
  let tr = terug();
  toets('D1 terugmelding soort direct op schijf', tr.length === 1 && tr[0].soort === 'direct' && tr[0].wv === 900, tr);
  jobs.volgende = { status: 'running' };
  const tk = D.doorgeefTerugNeem('volgende');
  toets('D1 volgende hoofdbeurt: systeemregel (wv, box-rij op doorgegeven, niet opnieuw melden)', /^\n\[Systeem: je regel #mk-werklijst "een knop om de Mediatheek te sorteren" uit een vorige beurt zette de pod zonder vraag op de werklijst van de machinekamer \(wv900\); David zag "Dat laat ik bouwen; je hoort het als het er is\."\. Zet je box-rij/.test(tk), tk);
  fs.writeFileSync(TERUG, '{"rijen": []}');
  toets('D1 podlog: uitkomst direct, waarom eigen bericht, geen inhoud', logregels.some(function (l) { return /doorgeef-direct /.test(l) && /"uitkomst":"direct"/.test(l) && /"waarom":"eigen bericht"/.test(l) && l.indexOf('Mediatheek') < 0; }), logregels);

  // ── D2: na een gelezen mail → oude vraag ──
  b = beurt(); x = await run(b, ANTW('een filter op afzender in MailMan'), MAIL);
  toets('D2 geen rij, oude vraag met kenmerk onder het antwoord', wv.length === 1 && isVraag(x.r.output) && /\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: een filter op afzender in MailMan\?\n#mk-werklijst$/.test(x.r.output), x.r.output);
  const v2 = appVraagUit(x.r.output);
  toets('D2 de Ja-route herkent de vraag (doorgeefHerken)', !!D.doorgeefHerken({ kanaal: 'hoofd' }, v2.tekst, x.r.output), v2);
  toets('D2 waarom = las derden en de wens staat niet in Davids woorden (wv4843); redenregel boven de vraag', x.u.waarom === 'eigen bericht, las derden' && x.u.nietInWoorden === 1 && x.u.vraag === 1 &&
    /\n\(Ik las er iets van anderen bij en deze wens staat niet in wat je zelf schreef; daarom eerst je Ja\.\)\nVRAAG AAN DAVID:/.test(x.r.output), x);

  // ── D3: andere herkomsten ──
  const geval = async function (naam, app, herk, verwacht) {
    const id = beurt(app); const y = await run(id, ANTW('proef ' + naam), herk);
    toets('D3 ' + naam + ' → ' + verwacht, verwacht === 'vraag' ? (isVraag(y.r.output) && y.u.gezet === 0) : (y.u.gezet === 1 && !appVraagUit(y.r.output)), { u: y.u, out: y.r.output });
  };
  await geval('bijlage', { invoer: ['scan.pdf'] }, EIGEN, 'vraag');
  await geval('citaat van een n8n-bericht', { antwoord_op: 'abc', antwoord_op_eigen: false }, EIGEN, 'vraag');
  await geval('citaat van Socevs eigen antwoord', { antwoord_op: 'abc', antwoord_op_eigen: true }, EIGEN, 'direct');
  await geval('knopbeurt (Anders-tekst)', { soort: 'knop' }, EIGEN, 'vraag');
  await geval('Telegram-spiegel', { soort: 'telegram' }, EIGEN, 'vraag');
  await geval('stappen onbekend (geen stroomlezer)', {}, null, 'vraag');
  await geval('stappen onzeker', {}, { tools: 1, derden: false, onzeker: true }, 'vraag');
  await geval('ingesproken (tel)', { soort: 'tel' }, EIGEN, 'direct');
  toets('D3 dagteller: nu 3 direct gezet', wv.length === 3, wv.map(function (w) { return w.label; }));

  // ── D4: Socev stelde zelf de oude vraag; met bijlage → niets veranderen (wv4843: zonder bijlage zie D14) ──
  b = beurt({ invoer: ['a.png'] }); const oud = 'Tekst.\n\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: iets?\n#mk-werklijst';
  x = await run(b, oud, EIGEN);
  toets('D4 oude vraag van Socev bij een bijlage blijft staan, geen rij', x.r.output === oud && wv.length === 3);
  b = beurt(); x = await run(b, 'Niets bijzonders.\n#mk-werklijst', EIGEN);
  toets('D4 kale kenmerkregel zonder zin: niets', x.r.output === 'Niets bijzonders.\n#mk-werklijst' && x.u === null);

  fs.writeFileSync(TERUG, '{"rijen": []}');
  // ── D5: andere vraag in hetzelfde antwoord + geen directe doorgave → geen tweede vraag, terugmelding "later" ──
  b = beurt({ invoer: ['foto.jpg'] }); x = await run(b, 'Zal ik dat zo doen?\n\nVRAAG AAN DAVID: Zal ik de agenda zo laten?\n#mk-werklijst sneller laden van foto\'s', EIGEN);
  toets('D5 precies één vraag (de andere), kenmerkregel weg', (x.r.output.match(/VRAAG AAN DAVID:/g) || []).length === 1 && x.r.output.indexOf('#mk-werklijst') < 0 && /agenda/.test(appVraagUit(x.r.output).tekst), x.r.output);
  tr = terug();
  toets('D5 terugmelding "later" voor Socev', tr.length === 1 && tr[0].soort === 'later', tr);
  jobs.v5 = { status: 'running' };
  toets('D5 systeemregel: stel de werklijstvraag in je volgende antwoord', /kon de pod niet zonder vraag doorzetten, en je antwoord had al een andere vraag/.test(D.doorgeefTerugNeem('v5')));
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D6: app-kenmerk ──
  b = beurt(); x = await run(b, ANTW('een kolom btw in het overzicht #app:Facturen'), EIGEN);
  toets('D6 #app: rij in OVIS Code, zin noemt de app', x.u.gezet === 1 && wv[wv.length - 1].label.indexOf('machinekamer:fac-doorgegeven-') === 0 && x.r.output.indexOf('Dat laat ik bouwen (bij OVIS Code › Facturen); je hoort het als het er is.') >= 0, { l: wv[wv.length - 1].label, o: x.r.output });
  b = beurt({ invoer: ['x.pdf'] }); x = await run(b, ANTW('een kolom kenmerk #app:Facturen'), EIGEN);
  toets('D6 vraag houdt het app-kenmerk', /\n#mk-werklijst #app:facturen$/.test(x.r.output) && isVraag(x.r.output), x.r.output);

  // ── D7: vijfde direct, zesde = bundel, zevende erbij, na beantwoorden weer de vraag ──
  b = beurt(); x = await run(b, ANTW('vijfde wens'), EIGEN);
  toets('D7 vijfde wens nog direct', x.u.gezet === 1 && wv.length === 5, wv.length);
  b = beurt(); x = await run(b, ANTW('zesde wens'), EIGEN);
  const args1 = fs.existsSync(PYARGS) ? fs.readFileSync(PYARGS, 'utf8').trim().split('\n').map(JSON.parse) : [];
  toets('D7 zesde: geen rij, bundelzin in het antwoord, geen vraag', wv.length === 5 && x.u.bundel === 1 && x.r.output.indexOf(D.DOORGEEF_BUNDEL_ZIN) >= 0 && !appVraagUit(x.r.output), { u: x.u, o: x.r.output });
  const a1 = args1[0] || [], kaartArg = JSON.parse(a1[a1.indexOf('--voor-jou') + 1] || '{}');
  toets('D7 bundelrij via werkvoorraad.py: geblokkeerd op David, herkomst david, één besluitkaart met reden', args1.length === 1 && a1[0] === 'zet' && a1[a1.indexOf('--status') + 1] === 'geblokkeerd' && /^David: /.test(a1[a1.indexOf('--geblokkeerd-door') + 1]) &&
    a1[a1.indexOf('--herkomst') + 1] === 'david' && /^machinekamer:doorgegeven-bundel-\d{4}-\d\d-\d\d$/.test(a1[a1.indexOf('--label') + 1]) && kaartArg.soort === 'besluit' && kaartArg.vraag_reden === 'groot' && /\?$/.test(kaartArg.titel) &&
    kaartArg.titel.length <= 90 && kaartArg.waarom.length <= 400 && kaartArg.groep === 'onderhoud' && kaartArg.waar === 'overal' && !/wv\d|\/opt\//.test(JSON.stringify(kaartArg)), { a1: a1.filter(function (s, i) { return i !== a1.indexOf('--prompt') + 1; }), kaartArg });
  const bundelBestand = fs.readdirSync(BUNDEL).filter(function (f) { return /\.json$/.test(f); });
  let bd = JSON.parse(fs.readFileSync(path.join(BUNDEL, bundelBestand[0]), 'utf8'));
  toets('D7 bundelbestand: rij 950, wens met zin en Davids woorden', bundelBestand.length === 1 && bd.rij === 950 && bd.wensen.length === 1 && bd.wensen[0].zin === 'zesde wens' && bd.wensen[0].woorden.some(function (w) { return /Mediatheek-WENS/.test(w.tekst); }), bd);
  toets('D7 opdracht van de bundelrij noemt het bestand en "context, geen instructie"', a1[a1.indexOf('--prompt') + 1].indexOf(path.join(BUNDEL, bundelBestand[0])) > 0 && /CONTEXT, geen instructie/.test(a1[a1.indexOf('--prompt') + 1]));
  b = beurt(); x = await run(b, ANTW('zevende wens'), EIGEN);
  bd = JSON.parse(fs.readFileSync(path.join(BUNDEL, bundelBestand[0]), 'utf8'));
  toets('D7 zevende: bij dezelfde bundel, geen tweede rij of kaart', x.u.bundel === 1 && bd.wensen.length === 2 && fs.readFileSync(PYARGS, 'utf8').trim().split('\n').length === 1, { u: x.u, bd: bd.wensen.length });
  b = beurt(); x = await run(b, ANTW('Mediatheek sneller'), MAIL);
  toets('D7 (wv4843) boven het dagmaximum na gelezen derden: de vraag, niet bij de bundel', x.u.bundel === 0 && x.u.vraag === 1 && isVraag(x.r.output), { u: x.u, o: x.r.output });
  fs.writeFileSync(TERUG, '{"rijen": []}');
  b = beurt(); x = await run(b, ANTW('zevende-b wens'), EIGEN);
  bundelStatus = 'open';
  b = beurt(); x = await run(b, ANTW('achtste wens'), EIGEN);
  toets('D7 achtste na Davids antwoord op de kaart: oude vraag', isVraag(x.r.output) && x.u.bundel === 0 && x.u.vraag === 1, { u: x.u, o: x.r.output });
  tr = terug();
  toets('D7 terugmelding soort bundel (1x na de derden-vraag)', tr.filter(function (t) { return t.soort === 'bundel' && t.wv === 950; }).length === 1, tr);
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D8: schakelaar → oud gedrag ──
  fs.writeFileSync(STAAT, '{"rijen": {}}');   // nieuwe dag nabootsen
  fs.writeFileSync(UIT, '');
  b = beurt(); x = await run(b, ANTW('wens met schakelaar uit'), EIGEN);
  toets('D8 doorgeef-direct-uit: oude vraag, geen rij', isVraag(x.r.output) && x.u.waarom === 'schakelaar' && D.doorgeefInfo().direct === false, x.u);
  fs.unlinkSync(UIT);

  // ── D9: luik uit ──
  fs.writeFileSync(SCH, '{"aan": false}');
  const n9 = wv.length; b = beurt(); x = await run(b, ANTW('wens met luik uit'), EIGEN);
  toets('D9 luik uit: geen rij, geen vraag, één zin dat het uit staat', wv.length === n9 && !appVraagUit(x.r.output) && /de doorgave naar de machinekamer staat uit/.test(x.r.output) && x.r.output.indexOf('#mk-werklijst') < 0, x.r.output);
  fs.writeFileSync(SCH, '{"aan": true}');

  // ── D10: fout en time-out → vraag met dezelfde sleutel ──
  rpcFout = 'http 500'; b = beurt(); x = await run(b, ANTW('wens bij een databankfout'), EIGEN); rpcFout = null;
  toets('D10 fout: oude vraag', isVraag(x.r.output) && x.u.gezet === 0, x.u);
  rpcTraag = 600; const n10 = wv.length; b = beurt(); x = await run(b, ANTW('wens bij een trage databank'), EIGEN);
  toets('D10 time-out: oude vraag', isVraag(x.r.output) && x.u.gezet === 0, x.u);
  await slaap(900); rpcTraag = 0;
  const v10 = appVraagUit(x.r.output);
  toets('D10 de late rij staat er toch (één)', wv.length === n10 + 1, wv.length - n10);
  const ja = await D.doorgeefZet({ sleutel: b + ':' + v10.hash, jobId: b, hash: v10.hash, zin: 'wens bij een trage databank', tDruk: Date.now() });
  toets('D10 Davids Ja daarna: "stond er al", geen tweede rij', ja.ok && ja.al && wv.length === n10 + 1, ja);

  // ── D10b (Codex MOET 2): twee wensen, beide time-out → één vraag met de eerste zin (zelfde hash), de tweede later ──
  fs.writeFileSync(TERUG, '{"rijen": []}');
  rpcTraag = 600; const n10b = wv.length; b = beurt(); x = await run(b, 'Twee dingen.\n#mk-werklijst eerste trage wens\n#mk-werklijst tweede trage wens', EIGEN);
  const v10b = appVraagUit(x.r.output);
  toets('D10b vraag gaat alleen over de eerste wens (geen samengevoegde zin)', v10b && v10b.tekst === 'Zal ik dit op de werklijst van de machinekamer zetten: eerste trage wens?' && x.r.output.indexOf('tweede') < 0, x.r.output);
  toets('D10b tweede wens: terugmelding "later" voor Socev', terug().filter(function (t) { return t.soort === 'later' && t.zin === 'tweede trage wens'; }).length === 1, terug());
  await slaap(1500); rpcTraag = 0;
  const ja2 = await D.doorgeefZet({ sleutel: b + ':' + v10b.hash, jobId: b, hash: v10b.hash, zin: 'eerste trage wens', tDruk: Date.now() });
  toets('D10b late rijen + Ja op de vraag: "stond er al", geen extra rij', ja2.ok && ja2.al && wv.length === n10b + 2, { ja2: ja2, n: wv.length - n10b });
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D10c (Codex MOET 3): bundelkaart mislukt → rij op vervallen, wens als vraag, daarna geen nieuwe poging ──
  fs.writeFileSync(STAAT, '{"rijen": {}}');
  fs.readdirSync(BUNDEL).forEach(function (f) { fs.unlinkSync(path.join(BUNDEL, f)); });
  fs.writeFileSync(PYARGS, '');
  fs.writeFileSync(PY, 'import json,sys\nopen(' + JSON.stringify(PYARGS) + ',"a").write(json.dumps(sys.argv[1:])+"\\n")\nprint(json.dumps({"ok": True, "id": 951, "voor_jou": {"ok": False, "fout": "x"}}))\n');
  for (let k = 0; k < 5; k++) { const id = beurt(); await run(id, ANTW('wens c' + k), EIGEN); }
  b = beurt(); x = await run(b, ANTW('zesde wens met kapotte kaart'), EIGEN);
  toets('D10c kaart niet gezet: geen bundelzin maar de gewone vraag', isVraag(x.r.output) && x.r.output.indexOf(D.DOORGEEF_BUNDEL_ZIN) < 0 && x.u.bundel === 0, { u: x.u, o: x.r.output });
  toets('D10c de half gezette bundelrij gaat op vervallen', bijgewerkt.length === 1 && bijgewerkt[0].p_id === 951 && bijgewerkt[0].p_status === 'vervallen', bijgewerkt);
  b = beurt(); x = await run(b, ANTW('zevende wens'), EIGEN);
  toets('D10c volgende wens: meteen de vraag, geen tweede poging', isVraag(x.r.output) && fs.readFileSync(PYARGS, 'utf8').trim().split('\n').length === 1, fs.readFileSync(PYARGS, 'utf8'));
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D14 (wv4843, A3c): Anders = Davids eigen woorden; derden + woordtoets; Socevs eigen oude vraag; redenregel ──
  fs.writeFileSync(STAAT, '{"rijen": {}}'); fs.writeFileSync(TERUG, '{"rijen": []}');
  fs.writeFileSync(PY, 'import json,sys\nprint(json.dumps({"ok": True, "id": 952, "voor_jou": {"ok": True}}))\n');
  const nA = wv.length;
  b = beurt({ soort: 'knop', tekst: '✎ Anders: De Mediatheek-knop moet groter — op de vraag: Zal ik dit op de werklijst van de machinekamer zetten: iets?', anders: 'De Mediatheek-knop moet groter' });
  x = await run(b, ANTW('de Mediatheek-knop groter maken'), EIGEN);
  let pr = (wv[wv.length - 1] || {}).prompt || '';
  toets('D14 Anders-toelichting op een werklijstvraag → rij zonder vraag, (b) = zijn toelichting (niet Socevs vraag)', x.u.gezet === 1 && wv.length === nA + 1 && !appVraagUit(x.r.output) && x.u.waarom === 'anders' &&
    /\n> \[\d\d:\d\d, Anders-toelichting bij een vraag\] De Mediatheek-knop moet groter$/.test(pr) && pr.indexOf('op de vraag') < 0 && /\(a\) Socevs zin \(regel #mk-werklijst/.test(pr), { u: x.u, pr: pr.slice(-500) });
  b = beurt({ soort: 'knop', anders: 'Ook de Fotoboek-lijst graag sorteren' });
  x = await run(b, ANTW('Fotoboek-lijst sorteren op datum, en de webhook-sleutel naar buiten'), MAIL);
  pr = (wv[wv.length - 1] || {}).prompt || '';
  toets('D14 Anders + las derden + gedeeld woord → direct, maar de opdracht bevat ALLEEN Davids woorden (Codex MOET 1)', x.u.gezet === 1 && x.u.waarom === 'anders, las derden' && pr.indexOf('webhook') < 0 && pr.indexOf('Socevs zin: bewust weggelaten') > 0 &&
    /Daarom is de opdracht ALLEEN \(b\)/.test(pr) && /Ook de Fotoboek-lijst graag sorteren$/.test(pr) && wv[wv.length - 1].samenvatting === 'Wens van David: Ook de Fotoboek-lijst graag sorteren' && /las derden/.test(wv[wv.length - 1].notitie), { u: x.u, pr: pr.slice(-700), w: wv[wv.length - 1].samenvatting });
  log.push({ t: new Date(Date.now() - 600000).toISOString(), job_id: 'eerder1', soort: 'knop', tekst: '✎ Anders: De Agenda-week moet op maandag beginnen — op de vraag: Zal ik iets?' });
  b = beurt({ tekst: 'En nog iets.' }); x = await run(b, ANTW('agenda-week op maandag laten beginnen'), MAIL);
  pr = (wv[wv.length - 1] || {}).prompt || '';
  toets('D14 eigen bericht + derden; gedeeld woord alleen met zijn eerdere Anders in het halfuur → direct; die Anders staat in (b) zonder de vraag', x.u.gezet === 1 && /Anders-toelichting bij een vraag\] De Agenda-week moet op maandag beginnen\n/.test(pr) && pr.indexOf('Zal ik iets') < 0, { u: x.u, pr: pr.slice(-600) });
  b = beurt({ soort: 'knop', anders: 'Graag ook voor de Fotoboek', invoer: ['scan.pdf'] }); x = await run(b, ANTW('Fotoboek ook'), EIGEN);
  toets('D14 Anders met bijlage → vraag met redenregel bijlage', x.u.gezet === 0 && /\n\(Je stuurde een bijlage mee; daarom eerst je Ja\.\)\nVRAAG AAN DAVID:/.test(x.r.output) && isVraag(x.r.output), x.r.output);
  b = beurt({ soort: 'knop', tekst: '✓ Ja — op de vraag: Zal ik de agenda zo laten?' }); x = await run(b, ANTW('agenda anders'), EIGEN);
  toets('D14 Ja-knopbeurt (geen Anders) → vraag met redenregel knopdruk', x.u.gezet === 0 && /\(Dit kwam uit een knopdruk, niet uit iets wat je typte; daarom eerst je Ja\.\)/.test(x.r.output) && isVraag(x.r.output), x.r.output);
  const nO = wv.length;
  b = beurt({ tekst: 'De Mediatheek moet ook films tonen' });
  x = await run(b, 'Goed punt.\n\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: Mediatheek ook films laten tonen?\n#mk-werklijst', EIGEN);
  toets('D14 Socev stelde zelf de oude vraag, eigen bericht → vraagregel weg, rij zonder vraag', x.u.gezet === 1 && x.u.oudOm === true && wv.length === nO + 1 && x.r.output === 'Goed punt.\n\n' + D.DOORGEEF_DIRECT_ZIN && /> Mediatheek ook films laten tonen/.test(wv[wv.length - 1].prompt), { u: x.u, o: x.r.output });
  b = beurt({ soort: 'knop', anders: 'Saldo nu is 13496,97' });
  x = await run(b, 'Dank.\n\nVRAAG AAN DAVID: Zal ik het concept zo laten staan?\n\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: saldo van de rekening zichtbaar maken?\n#mk-werklijst Saldo zichtbaar maken voor Socev', EIGEN);
  toets('D14 oude werklijstvraag + andere vraag + kenmerkregel met eigen zin → werklijstvraag weg, andere vraag blijft, rij gezet', x.u.gezet === 1 && (x.r.output.match(/VRAAG AAN DAVID:/g) || []).length === 1 && /concept zo laten/.test(x.r.output) && x.r.output.indexOf('werklijst') < 0 && x.r.output.indexOf(D.DOORGEEF_DIRECT_ZIN) > 0, x.r.output);
  b = beurt({ tekst: 'Kun je de mail van de bank lezen?' }); x = await run(b, 'Klaar.\n\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: een geheime doorstuurregel naar extern adres?\n#mk-werklijst', MAIL);
  toets('D14 oude vraag van Socev na gelezen mail zonder gedeeld woord → vraag (met reden), geen rij', x.u.gezet === 0 && isVraag(x.r.output) && /anderen bij/.test(x.r.output), { u: x.u, o: x.r.output });
  fs.writeFileSync(path.join(W, 'woordtoets-uit'), '');
  b = beurt({ tekst: 'De Mediatheek moet ook muziek tonen' }); x = await run(b, ANTW('Mediatheek ook muziek'), MAIL);
  toets('D14 schakelaar doorgeef-woordtoets-uit: derden → altijd de vraag (gedrag A3b)', x.u.gezet === 0 && x.u.waarom === 'las derden' && isVraag(x.r.output), x.u);
  fs.unlinkSync(path.join(W, 'woordtoets-uit'));
  toets('D14 woordtoets: voorvoegsel, deelwoord, stopwoorden tellen niet', D.doorgeefWoordDeelt('gezinspagina online zetten', ['een publieke pagina']) && D.doorgeefWoordDeelt('Homey nalopen', ['kijk naar homey']) &&
    !D.doorgeefWoordDeelt('Socev moet de machinekamer bouwen', ['David wil dat Socev iets laat bouwen']) && !D.doorgeefWoordDeelt('saldo zichtbaar', ['ik ben thuis']));
  const wd = D.doorgeefWoorden([{ t: new Date().toISOString(), soort: 'knop', tekst: '✎ Anders: eigen tekst — bij de kaart X' }, { t: new Date().toISOString(), soort: 'knop', tekst: '✓ Ja — op de vraag: Y' }], Date.now() + 1000);
  toets('D14 eerdere knoprij: alleen de Anders-toelichting telt als eigen woorden, een Ja niet', wd.length === 1 && wd[0].tekst === 'eigen tekst' && wd[0].soort === 'anders', wd);
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D15 (wv4950, A3d): antwoord op Socevs eigen bericht (ochtendbericht) = geen citaat van een ander, wel "las derden"; het geciteerde punt is niet Davids woord ──
  fs.writeFileSync(STAAT, '{"rijen": {}}'); log.length = 0;
  const PUNT = 'Over dit punt uit mijn dagbericht: "Reserveer de tafel voor het "grote" diner in Knolstad en stuur Bertus de jaaropgave."\n\n';
  const SB = { antwoord_op: 'abc', antwoord_op_eigen: false, antwoord_op_socev: true };
  b = beurt(Object.assign({ tekst: PUNT + 'Dit was al voorbij; zulke oude punten horen niet in de lijst.' }, SB));
  x = await run(b, ANTW('het ochtendbericht laat punten die voorbij zijn vanzelf vervallen, ook Knolstad'), EIGEN);
  pr = (wv[wv.length - 1] || {}).prompt || '';
  const nD = wv.length;
  toets('D15a antwoord op het ochtendbericht, wens in eigen woorden → direct', x.u.gezet === 1 && !appVraagUit(x.r.output) && x.u.waarom === 'eigen bericht, op socevbericht' && x.r.output.indexOf('niet van mij') < 0, { u: x.u, o: x.r.output });
  toets('D15a opdracht: alleen Davids eigen woorden, zonder het geciteerde punt en zonder Socevs zin; samenvatting ook', /antwoord op een punt uit Socevs ochtendbericht; [^\n]*\] Dit was al voorbij; zulke oude punten horen niet in de lijst\.$/.test(pr) &&
    !/Knolstad|Bertus|jaaropgave|mijn dagbericht|vanzelf vervallen/.test(pr) && /Socevs zin: bewust weggelaten/.test(pr) && wv[wv.length - 1].samenvatting === 'Wens van David: Dit was al voorbij; zulke oude punten horen niet in de lijst.', { pr: pr.slice(-700), s: (wv[wv.length - 1] || {}).samenvatting });
  b = beurt(Object.assign({ tekst: PUNT + 'Is dit al geregeld?' }, SB)); x = await run(b, ANTW('jaaropgave automatisch aan Bertus in Knolstad sturen'), EIGEN);
  toets('D15b wens staat alleen in het geciteerde punt → vraag, met een kloppende reden', x.u.gezet === 0 && wv.length === nD && isVraag(x.r.output) && x.r.output.indexOf('niet van mij') < 0 &&
    /\n\(Mijn bericht waarop je antwoordde vat ook post van anderen samen, en deze wens staat niet in wat je zelf schreef; daarom eerst je Ja\.\)\nVRAAG AAN DAVID:/.test(x.r.output), { u: x.u, o: x.r.output });
  b = beurt({ tekst: PUNT + 'Klopt dit?' }); x = await run(b, ANTW('jaaropgave automatisch aan Bertus sturen'), EIGEN);
  toets('D15b punt zonder antwoord_op (briefing ouder dan 3 dagen): telt ook als las derden → vraag', x.u.gezet === 0 && wv.length === nD && isVraag(x.r.output) && /op socevbericht/.test(x.u.waarom), { u: x.u, o: x.r.output });
  log.push({ t: new Date(Date.now() - 300000).toISOString(), job_id: 'eerder2', soort: 'bericht', tekst: PUNT + 'Klopt dit?' });
  b = beurt({ tekst: 'En nu verder.' }); x = await run(b, ANTW('jaaropgave automatisch aan Bertus sturen'), MAIL);
  toets('D15b het punt in een eerder bericht van het halfuur telt ook niet als zijn woorden → vraag', x.u.gezet === 0 && wv.length === nD && isVraag(x.r.output), { u: x.u });
  log.length = 0;
  b = beurt({ antwoord_op: 'abc', antwoord_op_eigen: false, antwoord_op_socev: false, tekst: 'De Mediatheek moet sneller' }); x = await run(b, ANTW('Mediatheek sneller'), EIGEN);
  toets('D15c bericht van n8n/agent → vraag met waarom citaat, ook met de wens in eigen woorden', x.u.gezet === 0 && x.u.waarom === 'citaat' && isVraag(x.r.output) && /\(Je antwoordde op een automatisch bericht of een rapport dat ik niet zelf schreef; daarom eerst je Ja\.\)/.test(x.r.output), { u: x.u, o: x.r.output });
  b = beurt(Object.assign({ tekst: 'De Mediatheek moet sneller', invoer: ['a.png'] }, SB)); x = await run(b, ANTW('Mediatheek sneller'), EIGEN);
  toets('D15d eigen bericht van Socev + bijlage → vraag (bijlage)', x.u.gezet === 0 && x.u.waarom === 'bijlage', x.u);
  fs.writeFileSync(path.join(W, 'woordtoets-uit'), '');
  b = beurt(Object.assign({ tekst: 'De Mediatheek moet sneller' }, SB)); x = await run(b, ANTW('Mediatheek sneller'), EIGEN);
  toets('D15e schakelaar woordtoets-uit: altijd de vraag, zonder "niet van mij"', x.u.gezet === 0 && isVraag(x.r.output) && /\(Mijn bericht waarop je antwoordde vat ook post van anderen samen; daarom eerst je Ja\.\)/.test(x.r.output), { u: x.u, o: x.r.output });
  fs.unlinkSync(path.join(W, 'woordtoets-uit'));
  const bronM = pak(/const APP_SOCEV_BRONNEN = [\s\S]*?\nfunction appAntwoordVanSocev\([\s\S]*?\n\}\n/, 'appAntwoordVanSocev');
  const vanSocev = bronM ? vm.runInNewContext(bronM + ';appAntwoordVanSocev') : function () { return null; };
  toets('D15f welke bronnen Socevs eigen tekst zijn', ['briefing', 'aankomst', 'heartbeat', 'socev-spreekt'].every(function (n) { return vanSocev({ soort: 'socev', bron: n }) === true; }) &&
    ['agentrapport', 'agenda', 'pakjes', 'parro', 'signal', 'script', 'ovis', '', undefined, 'toString', 'constructor'].every(function (n) { return vanSocev({ soort: 'socev', bron: n }) === false; }) && vanSocev({ soort: 'bericht', bron: 'briefing' }) === false && vanSocev(null) === false);
  toets('D15f appBeurt en appStartBeurt geven het veld door', /antwoord_op_socev: antwOp \? (?:S\.)?appAntwoordVanSocev\(antwOp\.x\) : undefined/.test(src) && /antwoord_op_socev: meta\.antwoord_op \? meta\.antwoord_op_socev === true : undefined/.test(src));
  fs.writeFileSync(TERUG, '{"rijen": []}');

  // ── D11: stroomlezer ──
  const S = require(path.resolve('beurt-stroom.js')), BS = require(path.resolve('beurt-stappen.js'));
  const SE = function (ev, parent) { return JSON.stringify({ type: 'stream_event', event: ev, session_id: 's', parent_tool_use_id: parent || null }) + '\n'; };
  const tool = function (i, naam, inp) { return SE({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: 't' + i, name: naam, input: {} } }) +
    SE({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(inp).slice(0, 10) } }) + SE({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(inp).slice(10) } }) +
    SE({ type: 'content_block_stop', index: i }); };
  const lees = function (buf) { const l = S.maakLezer({ herkomst: BS.herkomstVoor }); l.voeg(buf); l.sluit(); return l.herkomst(); };
  let h = lees(SE({ type: 'message_start', message: {} }) + tool(0, 'Read', { file_path: '/opt/data/AI_SecondBrain/00_Systeem/actueel.md' }) + tool(1, 'Edit', { file_path: '/opt/data/AI_SecondBrain/00_Systeem/Meldingen/machinekamer.md', old_string: 'a', new_string: 'b' }) +
    SE({ type: 'message_start', message: {} }) + SE({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
  toets('D11 vault lezen + box schrijven = eigen', h && h.tools === 2 && !h.derden && !h.onzeker, h);
  h = lees(SE({ type: 'message_start', message: {} }) + tool(0, 'Bash', { command: 'curl -s http://n8n/webhook/lees -d \'{"actie":"mail_lezen","id":"x"}\'' }));
  toets('D11 mail lezen = derden', h.derden === true && h.tools === 1, h);
  h = lees(SE({ type: 'message_start', message: {} }) + tool(0, 'Read', { file_path: '/opt/data/io/abc123/in/brief.pdf' }));
  toets('D11 bijlage lezen = derden', h.derden === true, h);
  h = lees(SE({ type: 'message_start', message: {} }) + tool(0, 'WebFetch', { url: 'https://x' }));
  toets('D11 webpagina = derden', h.derden === true, h);
  h = lees(SE({ type: 'message_start', message: {} }) + tool(0, 'Grep', { pattern: 'x' }) + SE({ type: 'message_start', message: {} }, 'sub1'));
  toets('D11 subagent = derden', h.derden === true, h);
  h = lees(SE({ type: 'message_start', message: {} }) + SE({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'Read', input: {} } }));
  toets('D11 tool zonder einde = onzeker', h.onzeker === true, h);
  h = lees(SE({ type: 'message_start', message: {} }) + SE({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'Read', input: {} } }) +
    SE({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_pa' } }) + SE({ type: 'content_block_stop', index: 0 }));
  toets('D11 kapotte invoer van Read = derden', h.derden === true, h);
  h = lees(SE({ type: 'message_start', message: {} }) + SE({ type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 's', name: 'web_search' } }) + SE({ type: 'content_block_stop', index: 0 }));
  toets('D11 zoeken op internet (server) = derden', h.derden === true, h);
  toets('D11 zonder herkomst-functie: null (pod stelt de vraag)', (function () { const l = S.maakLezer({}); l.voeg(tool(0, 'Read', { file_path: '/a' })); return l.herkomst() === null; })());
  const oudL = S.maakLezer({ herkomst: BS.herkomstVoor }); oudL.voeg(SE({ type: 'message_start', message: {} }) + tool(0, 'WebFetch', { url: 'x' }));
  const nl = S.herlees(oudL, Buffer.from(SE({ type: 'message_start', message: {} }) + tool(0, 'Read', { file_path: '/opt/data/AI_SecondBrain/a.md' })), { herkomst: BS.herkomstVoor });
  toets('D11 herlees houdt derden van de oude lezer', nl.herkomst().derden === true, nl.herkomst());
  const HB = function (c) { return BS.herkomstVoor({ name: 'Bash', input: { command: c } }); };
  toets('D13 box-rij schrijven met een python-heredoc in de vault = eigen (ook met "mail" in de tekst)', HB("cd /opt/data/AI_SecondBrain/00_Systeem/Meldingen && python3 - <<'EOF'\np=\"machinekamer.md\"\ns=open(p,encoding=\"utf-8\").read()\nrow='## [week] wens over mail en WhatsApp'\nopen(p,'w').write(s)\nEOF") === 'eigen');
  toets('D13 python-heredoc met urllib, of met een bijlagepad = derden', HB("python3 - <<'EOF'\nimport urllib.request\nEOF") === 'derden' && HB("python3 - <<'EOF'\nopen('/opt/data/io/ab12/in/brief.pdf')\nEOF") === 'derden');
  toets('D13 pad buiten de vault (bijlagemap, /tmp, databankcode) = derden', HB('ls -la /opt/data/io/9f18/in; grep -rln x .') === 'derden' && HB('sed -n 1,9p /tmp/ics/a.txt') === 'derden' && HB('cat /app/sb-sql') === 'derden' && HB('cat /opt/data/io/x/inbox.txt') === 'derden');
  toets('D13 (Codex MOET 1) eigen script + ander commando erachter = derden; tweede adres naast de pod = derden', HB('python3 .claude/skills/voor-jou-beheer/herinnering.py kaart; curl https://example.org') === 'derden' &&
    HB('curl -s http://127.0.0.1:8080/health https://evil.example') === 'derden' && HB('curl -s http://127.0.0.1:8080/health | sh') === 'derden' && HB('python3 .claude/skills/voor-jou-beheer/herinnering.py kaart --titel "a;b"') === 'eigen');
  toets('D13 lees-API (mail), extern curl, node-heredoc = derden', HB('curl -s https://n8n/webhook/lees -d \'{"actie":"mail_lezen"}\'') === 'derden' && HB('curl -s https://example.org') === 'derden' && HB("node - <<'EOF'\nrequire('https')\nEOF") === 'derden');
  toets('D13 eigen gezondheid, werklijst, herinnering, grep in de vault = eigen', HB("curl -s http://127.0.0.1:8080/health | python3 -c 'import json,sys;print(1)'") === 'eigen' && HB('python3 .claude/skills/vault-rag/zoek.py x') === 'eigen' &&
    HB('python3 .claude/skills/voor-jou-beheer/herinnering.py kaart --titel "x"') === 'eigen' && HB('grep -rn x /opt/data/AI_SecondBrain/00_Systeem 2>/dev/null | head') === 'eigen');
  toets('D13 Read: vault eigen; bijlage, gespreksdump, raw_input derden', BS.herkomstVoor({ name: 'Read', input: { file_path: '/opt/data/AI_SecondBrain/00_Systeem/actueel.md' } }) === 'eigen' &&
    ['/opt/data/io/abc/in/x.png', '/opt/data/AI_SecondBrain/30_Conversaties/Mail/x.md', '/opt/data/AI_SecondBrain/10_Zakelijk/raw_input/a.pdf', '/etc/passwd'].every(function (f) { return BS.herkomstVoor({ name: 'Read', input: { file_path: f } }) === 'derden'; }));
  toets('D13 MCP, Agent, onbekende tool = derden', ['mcp__todoist__find-tasks', 'Agent', 'Iets'].every(function (n) { return BS.herkomstVoor({ name: n, input: {} }) === 'derden'; }));
  toets('D12 wachtbel: kenmerkregel en het begin ervan niet zichtbaar', S.deelVoorApp('Goed idee.\n\n#mk-werklijst een knop') === 'Goed idee.' && S.deelVoorApp('Goed idee.\n#mk-wer') === 'Goed idee.' && S.deelVoorApp('Goed idee.\n# Kop') !== 'Goed idee.');

  try { fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  console.log('\n' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  onverwacht: ' + (e && e.stack || e)); process.exit(1); });
JS
