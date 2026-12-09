#!/usr/bin/env bash
# wv4598 (besluitenpagina nr 444 = 3C144 deel 3): de werklijst-Ja zonder Socev-beurt. Zelfde harnas als test/doorgeefluik.sh: het echte appKnop en
# het blok Doorgeefluik (met de zelf-route) uit server.js in een vm, nep-werkvoorraad, nep-chat_log, nep-app-log. Toetst: wel zelf (rij, vaste zin,
# klare job, chat_log, app-log met fasen.zelf, terugmelding op schijf), niet zelf (Nee, gevoelig, Onderweg, machinekamer, schakelaar, luik uit),
# terugval bij fout, time-out en onschrijfbare terugmelding (altijd de gewone [KNOP]-beurt, één rij), en de terugmelding: precies één keer mee in
# een goed afgelopen hoofdbeurt, opnieuw na een mislukte beurt of herstart, ook in een verse context (nachtreset); geen inhoud in de logregels.
# Raakt niets echts (wegwerpmap, geen netwerk). Gebruik: bash test/doorgeef-zelf.sh   (kruisproef: SERVER_JS=<ander server.js> bash test/doorgeef-zelf.sh)
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 900) + ']' : '')); }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'doorgeef-zelf-'));
const src = (process.env.SERVER_JS ? fs.readFileSync(process.env.SERVER_JS, 'utf8') : require(require('path').resolve('test/server-bron.js')).plat());
const pak = function (re, naam) { const m = re.exec(src); if (!m) { toets('gevonden: ' + naam, false); return ''; } return m[0]; };

(async function () {
  const s1 = src.indexOf('// ── Doorgeefluik (wv1267'), s2 = src.indexOf('// ── einde Doorgeefluik ──');
  toets('0 server.js: blok Doorgeefluik met de zelf-route (wv4598)', s1 > 0 && s2 > s1 && src.slice(s1, s2).indexOf('async function doorgeefZelf(') > 0);
  const knopSrc = pak(/\nasync function appKnop\(req, res, reg, a, s, d, kaart\) \{[\s\S]*?\n\}\n/, 'appKnop');
  const hulp = ['appOntmasker', 'appElfproef', 'appBsnMasker', 'appEenRegel', 'appVraagUit', 'appVraagLeeg', 'appKnopBevestiging', 'appVraagKnoppenVeld', 'appKnopRijZet']
    .map(function (n) { return pak(new RegExp('\\nfunction ' + n + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'), n); }).join('\n') + '\n' + src.match(/^const APP_VAST_JA_DICHT = (?:true|false);$/m)[0] + '\n' + pak(/\nfunction appVastJaDicht\(a\) \{[^\n]*\}\n/, 'appVastJaDicht');
  // bronregels buiten het blok
  const startSrc = pak(/\nfunction appStartBeurt\(a, kanaal, promptTekst, meta\) \{[\s\S]*?\n\}\n/, 'appStartBeurt');
  toets('0 appStartBeurt: terugmelding alleen in het hoofdkanaal mee, weg na de beurt (ook bij een fout)', /const terugTk = kanaal === 'hoofd' && typeof doorgeefTerugNeem === 'function' \? doorgeefTerugNeem\(jobId\) : '';/.test(startSrc) &&
    /processJob\(jobId, prompt \+ \(staart \|\| ''\) \+ terugTk,/.test(startSrc) && (startSrc.match(/if \(terugTk\) doorgeefTerugKlaar\(jobId\);/g) || []).length === 2);
  toets('0 terugmelding pas ná de voorpost-tak (die start geen sessie)', startSrc.indexOf('doorgeefTerugNeem(jobId)') > startSrc.indexOf('if (j.app.voorpostParkeer)'));
  toets('0 appNaBeurt: geen tweede chat_log-rij bij de zelf-route', /if \(r\.ok !== false && out && !j\.app\.zelf\) appChatLog\(/.test(src));
  toets('0 tussendoor: de vaste zin telt niet als antwoord van Socev', /APP_ANTWOORD_SOORTEN\[x\.soort\] && !\(x\.fasen && x\.fasen\.zelf\)/.test(src));
  toets('0 appKnop: zelf-route vóór de beurt, alleen Ja op het luik, niet gevoelig, niet voorpost/Onderweg', /if \(luik && !gevoeligJa && !rij\.voorpost && !\(s && s\.onderweg\) && typeof doorgeefZelfKan === 'function' && doorgeefZelfKan\(rij\)\) \{/.test(knopSrc) &&
    knopSrc.indexOf('doorgeefZelf(res, a,') < knopSrc.indexOf('appStartBeurt('));

  // ── nagebootste omgeving ──
  const SCH = path.join(W, 'doorgeefluik.json'), STAAT = path.join(W, 'staat.json'), BLOK = path.join(W, 'blok.txt'), UIT = path.join(W, 'doorgeef-zelf-uit'), TERUG = path.join(W, 'terug.json');
  fs.writeFileSync(BLOK, '```\nGRONDWET-KERN v1 — proefblok\n```\n');
  fs.writeFileSync(SCH, '{"aan": true}');
  let vragen = {}, log = [], rpc = [], berichten = [], prompts = [], chatlog = [], naBeurt = [], logregels = [], gesloten = [], rpcFout = null, rpcTraag = 0;
  const stand = { aan: true, vrij_tot: '2020-01-01T00:00:00Z', max_eigen_normaal: 2 };
  const wv = [];
  const jobs = {};
  const env = Object.assign({}, process.env, { DOORGEEF_SCHAKELAAR: SCH, DOORGEEF_STAAT: STAAT, DOORGEEF_BLOK: BLOK, DOORGEEF_ZELF_UIT: UIT, DOORGEEF_TERUG: TERUG, DOORGEEF_ZELF_WACHT_MS: '150' });
  const maakCtx = function () {
    const ctx = vm.createContext({ require, console, process: Object.assign({}, process, { env }), Buffer, setTimeout, clearTimeout, Promise, Date, JSON, crypto, fs, path,
      jobs, appStaat: {}, APP_VRAAG_GELDIG_MS: 72 * 3600000, APP_KNOP_RIJ_MAX: 3, APP_KNOP_WACHT_MELD_MS: 30000, APP_CHATLOG_NIET: '', APP_BSN_MASKER: '[BSN-achtig getal weggelaten]',
      APP_KANALEN: { hoofd: 'c-hoofd', machinekamer: 'c-mk' }, MK_TEKST: { GRONDWET: 'GRONDWET-KERN v1 — vaste kopie' }, DEFAULT_WS: 'vault', DOORBOUW_KNOP: 'Ja, en bouw door tot ik het kan proberen',
      logError: function () {}, schrijfLog: function (r) { logregels.push(r); }, nu: function () { return 'T'; }, velden: function (o) { return JSON.stringify(o); },
      appVragen: function () { return JSON.parse(JSON.stringify(vragen)); }, appVragenSchrijf: function (v) { vragen = JSON.parse(JSON.stringify(v)); },
      appAntwoord: function (r) { return r && r.antwoord ? r.antwoord : null; }, appVersOk: function () { return true; },
      appWeiger: function (res, status, fout) { res.status = status; res.j = { ok: false, fout: fout }; }, appStuur: function (res, status, j) { res.status = status; res.j = j; },
      appMagBeurt: async function () { return true; }, appKnopInRij: function () { return 0; }, appKlok: function (iso) { return new Date(iso || Date.now()).toISOString().slice(11, 16); },
      appVjSluitGekoppeld: function (sl, k) { gesloten.push(sl + ' ' + k); }, appChatLogVoor: async function () { return true; }, appStartFout: function (res) { res.status = 503; },
      appChatLog: function (k, rijen) { rijen.forEach(function (x) { chatlog.push(Object.assign({ kanaal: k }, x)); }); return Promise.resolve(true); },
      appNaBeurt: async function (id) { naBeurt.push(id); },
      appLogLees: async function (k) { return k === 'hoofd' ? log : []; },
      appLeesStreng: function (f, l) { let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return l; throw e; } return JSON.parse(t); },
      appSchrijfJson: function (f, d) { fs.writeFileSync(f, JSON.stringify(d)); },
      appKnopVraagTekst: async function (jobId, kanaal, hash) {
        const l = log.filter(function (x) { return x.job_id === jobId; }).pop();
        const v = l ? ctx.appVraagUit(l.antwoord) : null;
        return v && v.hash === hash ? { tekst: v.tekst, bericht: l.antwoord } : null;
      },
      appSbRpc: async function (fn, body) {
        rpc.push({ fn: fn });
        if (rpcTraag) await new Promise(function (r) { setTimeout(r, rpcTraag); });
        if (rpcFout) throw new Error(rpcFout);
        if (fn === 'mk_werkvoorraad_zet') {
          const b = wv.find(function (x) { return x.label === body.p_label; });
          if (b) return { ok: true, id: b.id, bestond: true };
          wv.push({ id: 900 + wv.length, label: body.p_label, prompt: body.p_prompt, status: body.p_status, herkomst: 'eigen' });
          return { ok: true, id: 900 + wv.length - 1, bestond: false };
        }
        if (fn === 'mk_werkvoorraad_herkomst') { const x = wv.find(function (y) { return y.id === body.p_id; }); x.herkomst = body.p_herkomst; return { ok: true, id: x.id, herkomst: x.herkomst }; }
        if (fn === 'mk_werkvoorraad_stand') return { stand: stand, items: [] };
        throw new Error('onbekende rpc ' + fn);
      },
      berichtIntern: async function (d) { berichten.push(d); return { status: 200, j: { ok: true } }; },
      appStartBeurt: function (a, kanaal, tekst, meta) {
        const id = meta.job_id; jobs[id] = { status: 'pending' };
        setTimeout(function () { Promise.resolve().then(meta.bijStart).then(function (staart) { prompts.push({ id: id, kanaal: kanaal, prompt: tekst + (staart || '') }); }); }, 5);
        return { job_id: id };
      } });
    vm.runInContext(hulp + '\n' + src.slice(s1, s2) + '\n' + knopSrc + '\n;globalThis.__d = { appKnop, doorgeefZelfTekst, doorgeefTerugNeem, doorgeefTerugKlaar, doorgeefInfo };', ctx, { filename: 'server.js#doorgeef-zelf' });
    ctx.appVraagUit = vm.runInContext('appVraagUit', ctx);
    return ctx;
  };
  let ctx = maakCtx(), D = ctx.__d;
  const A = { id: 'pixel', soort: 'mee' };
  const slaap = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const wachtPrompt = async function (n) { for (let i = 0; i < 200 && prompts.length < n; i++) await slaap(10); };
  let jn = 0;
  const nieuweJob = function () { jn++; return (jn.toString(16) + 'b'.repeat(16)).slice(0, 16); };
  const vraag = function (k, antwoord, extra) {
    const job = nieuweJob(), v = ctx.appVraagUit(antwoord), t = new Date().toISOString();
    log.push({ t: t, getypt: t, job_id: job, soort: 'bericht', tekst: 'Mediatheek-WOORDEN van David', antwoord: antwoord, vraag_hash: v && v.hash });
    vragen[job + ':' + v.hash] = Object.assign({ kanaal: k, t: t, antwoord: null, gevoelig: false }, (extra && extra.rij) || {});
    return { job: job, hash: v.hash, sl: job + ':' + v.hash };
  };
  const druk = async function (q, keuze, s, extra) { const res = { _app: {} }; await D.appKnop({}, res, {}, A, s || {}, Object.assign({ job_id: q.job, vraag_hash: q.hash, keuze: keuze || 'ja', toelichting: keuze === 'anders' ? 'liever anders' : undefined }, extra || {})); return res; };
  const VR = function (n) { return 'Wat David zegt.\n\nVRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: een Mediatheek-app ' + n + '?\n#mk-werklijst'; };
  const terug = function () { try { return JSON.parse(fs.readFileSync(TERUG, 'utf8')).rijen; } catch (e) { return null; } };
  const VAST = 'Staat op de werklijst van de machinekamer; die begint met een ontwerp of meting.';

  // ── Z1: wel zelf ──
  toets('Z1 health: zelf aan zolang de schakelaar ontbreekt', D.doorgeefInfo().zelf === true && D.doorgeefInfo().aan === true);
  const q1 = vraag('hoofd', VR(1));
  const t1 = Date.now();
  let res = await druk(q1, 'ja');
  const ms1 = Date.now() - t1;
  const j1 = res.j && res.j.job_id && jobs[res.j.job_id];
  toets('Z1 200 met job_id en beantwoord (zelf), geen beurt gestart', res.status === 200 && res.j.ok && /^[a-f0-9]{16}$/.test(res.j.job_id) && res.j.in_rij === false && res.j.beantwoord.keuze === 'ja' && res.j.beantwoord.zelf === true, res);
  await slaap(60);
  toets('Z1 geen [KNOP]-beurt (appStartBeurt niet aangeroepen)', prompts.length === 0, prompts);
  toets('Z1 klare job met de vaste zin, soort knop, kanaal hoofd, zelf', j1 && j1.status === 'done' && j1.result.ok === true && j1.result.output === VAST && j1.app.soort === 'knop' && j1.app.kanaal === 'hoofd' && j1.app.zelf === true && j1.app.gestart === true &&
    j1.chat_id === 'c-hoofd' && /^✓ Ja — op de vraag: Zal ik dit op de werklijst van de machinekamer zetten: een Mediatheek-app 1\?$/.test(j1.app.tekst), j1);
  toets('Z1 fasen: alleen tijden, eind gezet, zelf: true, 0 modelstappen', j1 && j1.fasen && j1.fasen.zelf === true && typeof j1.fasen.eind === 'number' && j1.fasen.eind >= 0 && j1.fasen.stappen === 0 && j1.fasen.rij === 0, j1 && j1.fasen);
  toets('Z1 appNaBeurt precies één keer voor die job (app-log, seintje)', naBeurt.length === 1 && naBeurt[0] === res.j.job_id, naBeurt);
  toets('Z1 vragen.json: antwoord aan die job, gestart, zelf', vragen[q1.sl].antwoord && vragen[q1.sl].antwoord.job === res.j.job_id && vragen[q1.sl].antwoord.gestart === true && vragen[q1.sl].antwoord.zelf === true, vragen[q1.sl]);
  toets('Z1 één werkvoorraadrij, herkomst david, één regel in de machinekamer', wv.length === 1 && wv[0].status === 'open' && wv[0].herkomst === 'david' && berichten.length === 1 && /^Op de werklijst gezet \(wv900, /.test(berichten[0].tekst), { wv, berichten });
  toets('Z1 chat_log: Socevs vraagbericht, Davids Ja (knop-ja), de vaste zin; oplopend', chatlog.length === 3 && chatlog[0].rol === 'socev' && chatlog[0].tekst === VR(1) && chatlog[1].rol === 'david' && chatlog[1].bevestiging === 'knop-ja' &&
    /^Ja \(knop in de app\) op de vraag: "Zal ik dit/.test(chatlog[1].tekst) && /\(vraag-id [0-9a-f]{8}\)$/.test(chatlog[1].tekst) && chatlog[2].rol === 'socev' && chatlog[2].tekst === VAST && chatlog[0].ts < chatlog[1].ts && chatlog[1].ts < chatlog[2].ts && chatlog.every(function (x) { return x.kanaal === 'hoofd'; }), chatlog);
  toets('Z1 gekoppelde kaart gesloten zoals bij bijStart', gesloten.length === 1 && gesloten[0] === q1.sl + ' ja', gesloten);
  const r1 = terug();
  toets('Z1 terugmelding op schijf: vraag-id, wv, korte zin, nog niet meegegeven', r1 && r1.length === 1 && r1[0].hash === q1.hash && r1[0].wv === 900 && r1[0].sleutel === q1.sl && !r1[0].aan && r1[0].zin === 'een Mediatheek-app 1', r1);
  toets('Z1 res._app.reden zegt doorgeefluik zelf', /doorgeefluik zelf \(wv900, geen beurt\)/.test(res._app.reden || ''), res._app);
  toets('Z1 snel (< 2 s, hier zonder netwerk)', ms1 < 2000, ms1);

  // ── Z2: dubbele tik ──
  res = await druk(q1, 'ja');
  toets('Z2 dubbele tik: 409 al beantwoord, geen tweede rij of job', res.status === 409 && wv.length === 1 && naBeurt.length === 1, res);

  // ── Z3: terugmelding gaat precies één keer mee ──
  jobs.beurtA = { status: 'running' };
  const tkA = D.doorgeefTerugNeem('beurtA');
  toets('Z3 volgende hoofdbeurt krijgt de systeemregel (wv, vraag-id, box-rij op doorgegeven, niet zelf werken)', /^\n\[Systeem: na je vorige beurt drukte David Ja op je werklijst-vraag "een Mediatheek-app 1" \(vraag-id [0-9a-f]{8}, \d{4}-\d\d-\d\d \d\d:\d\d\)\. De pod zette het zelf op de werklijst van de machinekamer \(wv900\) en zei dat David al in de app\. Zet je box-rij met #mk-werklijst over dit onderwerp op doorgegeven \(wv900\)/.test(tkA) &&
    /Werk er zelf niet aan en meld het David niet opnieuw\.\]$/.test(tkA) && (tkA.match(/\[Systeem:/g) || []).length === 1, tkA);
  jobs.beurtB = { status: 'running' };
  toets('Z3 een tweede beurt terwijl A loopt: niets (hangt aan A)', D.doorgeefTerugNeem('beurtB') === '' && terug()[0].aan === 'beurtA');
  jobs.beurtA = { status: 'done', result: { ok: false, error: 'proces weg' } };
  D.doorgeefTerugKlaar('beurtA');
  toets('Z3 beurt A mislukt: terugmelding blijft, weer open', terug().length === 1 && !terug()[0].aan, terug());
  jobs.beurtC = { status: 'running' };
  const tkC = D.doorgeefTerugNeem('beurtC');
  toets('Z3 volgende beurt C krijgt hem opnieuw', /\(wv900\)/.test(tkC) && terug()[0].aan === 'beurtC');
  // herstart: de job C bestaat niet meer (jobs leeg), aan blijft op schijf hangen
  delete jobs.beurtC;
  // nachtreset/herstart: verse context, zelfde bestand
  ctx = maakCtx(); D = ctx.__d;
  jobs.beurtD = { status: 'running' };
  const tkD = D.doorgeefTerugNeem('beurtD');
  toets('Z3 na herstart (aan wees naar een verdwenen beurt) en in een verse context (nachtreset): weer mee', /\(wv900\)/.test(tkD) && terug()[0].aan === 'beurtD', terug());
  jobs.beurtD = { status: 'done', result: { ok: true } };
  D.doorgeefTerugKlaar('beurtD');
  jobs.beurtE = { status: 'running' };
  toets('Z3 goed afgelopen: weg, de volgende beurt krijgt niets meer (precies één keer)', terug().length === 0 && D.doorgeefTerugNeem('beurtE') === '', terug());
  D.doorgeefTerugKlaar('beurtE');
  toets('Z3 klaar zonder meegegeven terugmelding schrijft niets', terug().length === 0);

  // ── Z3b: Codex MOET 1 — een oude, nog niet afgeleverde terugmelding blijft staan als er een nieuwe Ja bijkomt ──
  fs.writeFileSync(TERUG, JSON.stringify({ rijen: [{ sleutel: 'oudoudoudoudoudo:0ld0ld00', hash: '0ld0ld00', wv: 777, t: new Date(Date.now() - 20 * 86400000).toISOString(), zin: 'oude vraag' }] }));
  const q3b = vraag('hoofd', VR('3b'));
  await druk(q3b, 'ja');
  jobs.beurtG = { status: 'running' };
  const tkG = D.doorgeefTerugNeem('beurtG');
  toets('Z3b terugmelding van 20 dagen oud blijft bij een nieuwe Ja en gaat samen met de nieuwe mee', terug().length === 2 && /\(wv777\)/.test(tkG) && /\(wv90\d\)/.test(tkG) && (tkG.match(/\[Systeem:/g) || []).length === 2, { t: terug(), tkG });
  jobs.beurtG = { status: 'done', result: { ok: true } };
  D.doorgeefTerugKlaar('beurtG');
  toets('Z3b na de geslaagde beurt allebei weg', terug().length === 0);

  // ── Z4: terugval bij een RPC-fout ──
  rpcFout = 'rpc mk_werkvoorraad_zet http 500';
  const q4 = vraag('hoofd', VR(4));
  const nPr4 = prompts.length, nNa4 = naBeurt.length;
  res = await druk(q4, 'ja');
  await wachtPrompt(nPr4 + 1);
  toets('Z4 fout: gewone [KNOP]-beurt met systeemregel NIET gezet, geen zelf-job', res.status === 200 && prompts.length === nPr4 + 1 && /^\[KNOP\] David drukte JA/.test(prompts[nPr4].prompt) &&
    /\[Systeem: NIET op de werklijst gezet: de werkvoorraad is nu niet bereikbaar/.test(prompts[nPr4].prompt) && naBeurt.length === nNa4 && vragen[q4.sl].antwoord.job === res.j.job_id && !vragen[q4.sl].antwoord.zelf, { res: res.j, p: prompts[nPr4] });
  toets('Z4 fout: geen terugmelding', terug().length === 0);
  toets('Z4 logregel doorgeef-zelf beurt met reden', logregels.some(function (l) { return /doorgeef-zelf \{"vraag":"[0-9a-f]{8}","uitkomst":"beurt","waarom":"niet gezet"\}/.test(l); }), logregels);
  rpcFout = null;

  // ── Z5: time-out → gewone route, één rij ──
  rpcTraag = 400;
  const q5 = vraag('hoofd', VR(5));
  const nWv5 = wv.length, nBer5 = berichten.length, nPr5 = prompts.length;
  res = await druk(q5, 'ja');
  await wachtPrompt(nPr5 + 1);
  for (let i = 0; i < 300 && berichten.length < nBer5 + 1; i++) await slaap(10);   // regel komt na herkomst + stand (elk 400 ms traag)
  await slaap(100);
  toets('Z5 time-out: gewone beurt, die zegt "stond er al" (de eerste zet liep door), precies één rij en één regel', res.status === 200 && res.j.job_id && !jobs[res.j.job_id].app && prompts.length === nPr5 + 1 &&
    /\[Systeem: door de pod op de werklijst van de machinekamer gezet \(stond er al\)/.test(prompts[nPr5].prompt) && wv.length === nWv5 + 1 && berichten.length === nBer5 + 1 && terug().length === 0, { res: res.j, p: prompts[nPr5] && prompts[nPr5].prompt.slice(-300), wv: wv.length - nWv5, b: berichten.length - nBer5 });
  rpcTraag = 0;

  // ── Z6: luik uit ──
  fs.writeFileSync(SCH, '{"aan": false}');
  const q6 = vraag('hoofd', VR(6));
  const nPr6 = prompts.length, nRpc6 = rpc.length;
  await druk(q6, 'ja');
  await wachtPrompt(nPr6 + 1);
  toets('Z6 luik uit: gewone beurt met "staat uit", geen RPC', prompts.length === nPr6 + 1 && /het doorgeefluik naar de machinekamer staat uit/.test(prompts[nPr6].prompt) && rpc.length === nRpc6);
  fs.writeFileSync(SCH, '{"aan": true}');

  // ── Z7: schakelaar doorgeef-zelf-uit ──
  fs.writeFileSync(UIT, '');
  toets('Z7 health: zelf uit', D.doorgeefInfo().zelf === false);
  const q7 = vraag('hoofd', VR(7));
  const nPr7 = prompts.length, nNa7 = naBeurt.length;
  await druk(q7, 'ja');
  await wachtPrompt(nPr7 + 1);
  toets('Z7 schakelaar: oude route (beurt met systeemregel gezet), geen zelf-job', prompts.length === nPr7 + 1 && /\[Systeem: door de pod op de werklijst van de machinekamer gezet\. /.test(prompts[nPr7].prompt) && naBeurt.length === nNa7);
  fs.unlinkSync(UIT);

  // ── Z8: niet zelf ──
  const nNa8 = naBeurt.length;
  const q8a = vraag('hoofd', VR('8a')); await druk(q8a, 'nee');
  const q8b = vraag('hoofd', VR('8b'), { rij: { gevoelig: true } }); await druk(q8b, 'ja');
  const q8c = vraag('hoofd', VR('8c')); await druk(q8c, 'ja', { onderweg: 'tel1' });
  const q8d = vraag('machinekamer', VR('8d')); await druk(q8d, 'ja');
  const q8e = vraag('hoofd', VR('8e'), { rij: { voorpost: { bericht: 'x', getypt: '10:00' } } }); await druk(q8e, 'ja');
  const q8f = vraag('hoofd', 'VRAAG AAN DAVID: Zal ik de tandarts bellen?\n#mk-werklijst'); await druk(q8f, 'ja');
  await slaap(80);
  toets('Z8 Nee, gevoelig, Onderweg, machinekamer, voorpost, andere vraag: nooit zelf', naBeurt.length === nNa8 && ['8a', '8b', '8c', '8d', '8e'].every(function (n, i) { const q = [q8a, q8b, q8c, q8d, q8e][i]; return !(vragen[q.sl].antwoord && vragen[q.sl].antwoord.zelf); }), naBeurt.slice(nNa8));

  // ── Z9: terugmelding niet schrijfbaar → gewone route ──
  fs.writeFileSync(TERUG, '{kapot');
  const q9 = vraag('hoofd', VR(9));
  const nPr9 = prompts.length, nNa9 = naBeurt.length, nWv9 = wv.length;
  res = await druk(q9, 'ja');
  await wachtPrompt(nPr9 + 1);
  toets('Z9 terugmelding onleesbaar: gewone beurt ("stond er al"), één rij, geen zelf-job', prompts.length === nPr9 + 1 && /gezet \(stond er al\)/.test(prompts[nPr9].prompt) && naBeurt.length === nNa9 && wv.length === nWv9 + 1, prompts[nPr9]);
  fs.unlinkSync(TERUG);

  // ── Z10: teksten ──
  toets('Z10 stond er al / app / bouw door', D.doorgeefZelfTekst({ ok: true, al: true }, false) === 'Stond al op de werklijst van de machinekamer; die begint met een ontwerp of meting.' &&
    / Je koos "Ja, en bouw door": geen "zo bouwen\?"-vraag meer, wel een mededeling met Stop\.$/.test(D.doorgeefZelfTekst({ ok: true, doorbouw: { ok: true } }, true)) &&
    /maar dat kon ik niet vastleggen/.test(D.doorgeefZelfTekst({ ok: true, doorbouw: { ok: false, reden: 'x' } }, true)) && !/VRAAG AAN DAVID/.test(D.doorgeefZelfTekst({ ok: true }, true)));
  ctx.CODE_APPS = require('./code-apps.js');
  toets('Z10 met app: OVIS Code › naam', /^Staat op de werklijst van de machinekamer \(bij OVIS Code › OVIS Texere; het rapport komt daar\); /.test(D.doorgeefZelfTekst({ ok: true, app: 'texere' }, false)), D.doorgeefZelfTekst({ ok: true, app: 'texere' }, false));
  const q10 = vraag('hoofd', 'VRAAG AAN DAVID: Zal ik dit op de werklijst van de machinekamer zetten: zinnen in Texere sneller?\n#mk-werklijst #app:texere');
  res = await druk(q10, 'ja');
  const j10 = res.j && jobs[res.j.job_id];
  toets('Z10 #app:texere: zelf, rij bij Texere, zin noemt OVIS Code, terugmelding met app', j10 && j10.app && j10.app.zelf && /OVIS Code › OVIS Texere/.test(j10.result.output) && /^machinekamer:texere-doorgegeven-/.test(wv[wv.length - 1].label) && terug() && terug()[0].app === 'texere', { r: res.j, t: terug() });
  jobs.beurtF = { status: 'running' };
  toets('Z10 terugmelding noemt de app', /, bij OVIS Code › OVIS Texere en zei/.test(D.doorgeefTerugNeem('beurtF')));
  delete ctx.CODE_APPS;

  // ── Z11: geen inhoud in de logregels ──
  toets('Z11 logregels zonder vraagzin of Davids woorden', logregels.length > 0 && !logregels.some(function (l) { return /Mediatheek|Texere sneller|WOORDEN/.test(l); }), logregels.filter(function (l) { return /Mediatheek|Texere|WOORDEN/.test(l); }));

  fs.rmSync(W, { recursive: true, force: true });
  console.log('\n' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  uitzondering: ' + (e && e.stack || e)); process.exit(1); });
JS
