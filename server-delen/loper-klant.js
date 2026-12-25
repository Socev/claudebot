'use strict';
// server-delen/loper-klant.js — uit server.js geknipt (regels 1333–1932 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { EventEmitter, FG_MAX_MS, INACT_MS, KILL_GRACE_MS, LOPER_DAVID_NA_MS, LOPER_HERKANS_MS, LOPER_SOCK, LOPER_STAND_PAD, LOPER_UID, MK_TEKST, SERVER_ECHT, SOCEV_PROJECTS_DIR, SOCEV_THUIS, WATCH_INTERVAL_MS, basisOmgeving, claudeBasisArgs, claudeVerbruik, crypto, fs, kiesAccount, logError, metOomEerst, mkTekstArgs, mkTekstStand, newestMtimeIn, ovisBoxRij, path, projectDirFor, schrijfLog, spawn, transcriptMeterBewezen, weesSpawnMeld } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): EIND_MARKER, SOCEV_ENV_EXTRA, account2, eindProcInfo, laatsteModelfout, net
// ── wv715: de loper-klant (zie de constanten bovenin, LOPER_SOCK) ────────────────────────────────────────────────────────────
// Stand: welke smalle beurten via de loper gaan. Bestand alleen herlezen als het veranderde.
let loperStandCache = { mtime: -1, stand: null };
const LOPER_STAND_UIT = { bron: 'geen', alles: false, agents: false, sessies: [] };
function loperStand() {
  const e = String(process.env.SOCEV_LOPER || '').trim().toLowerCase();
  if (e === 'uit') return { bron: 'env', alles: false, agents: false, sessies: [] };
  if (e === 'aan') return { bron: 'env', alles: true, agents: true, sessies: [] };
  let st; try { st = fs.statSync(LOPER_STAND_PAD); } catch (err) { return LOPER_STAND_UIT; }
  if (st.mtimeMs !== loperStandCache.mtime) {
    let s;
    try {
      const j = JSON.parse(fs.readFileSync(LOPER_STAND_PAD, 'utf8'));
      s = { bron: 'bestand', alles: j.alles === true, agents: j.agents === true,
        sessies: (Array.isArray(j.sessies) ? j.sessies : []).filter(function (x) { return typeof x === 'string' && /^[A-Za-z0-9_:-]{1,60}$/.test(x); }) };
    } catch (err) { s = { bron: 'bestand-ongeldig', alles: false, agents: false, sessies: [] }; logError('loper-stand', err); }
    loperStandCache = { mtime: st.mtimeMs, stand: s };
  }
  return loperStandCache.stand;
}
function loperNooit(chatId) { return Object.prototype.hasOwnProperty.call(S.SOCEV_ENV_EXTRA, String(chatId || '')); }
// /run: alleen smal (de aanroeper toetst dat). Ook buiten de vault-werkruimte: de loper weigert dan de cwd (dicht), nooit stil
// als 1001 (Fable wv715 #7).
const LOPER_ZOALS = { 'ovis-nza-check': 'ovis-nza', 'ovis-nza-rechter': 'ovis-nza', 'ovis-nza-rechter-nza': 'ovis-nza', 'ovis-nza-rechter-eiser': 'ovis-nza' };   // wv4376: Rechter (drie stemmen) idem   // wv3157: Dubbelcheck van OVIS NZa draait precies zo afgeschermd als OVIS NZa zelf
function loperVoorRun(chatId) {
  if (loperNooit(chatId)) return false;
  const s = loperStand();
  const c = Object.prototype.hasOwnProperty.call(LOPER_ZOALS, String(chatId || '')) ? LOPER_ZOALS[String(chatId)] : String(chatId || '');
  return s.alles || s.sessies.indexOf(c) >= 0;
}
// Fable wv715 #2: een agent die een Socev-sessie startte (agent-sleutel, j.smal) gaat via de loper zodra de stand íets aanzet;
// anders was één /agent-aanroep vanuit een 1002-sessie genoeg om als 1001 te draaien.
function loperVoorAgent(smal) { const s = loperStand(); return s.alles || s.agents || (!!smal && s.sessies.length > 0); }
function socevPad(p) { return typeof p === 'string' && (p === SOCEV_THUIS || p.indexOf(SOCEV_THUIS + '/') === 0); }
function socevProjectDirFor(cwd) { return path.join(SOCEV_PROJECTS_DIR, cwd.replace(/[^a-zA-Z0-9]/g, '-')); }

// Eén verzoek op een eigen verbinding (ping, stop, leeft, stat, map, lees). Belooft het antwoord {ok, ...}; verbindfout = reject.
function loperOp(verzoek, timeoutMs) {
  return new Promise(function (klaar, mis) {
    const s = S.net.connect(LOPER_SOCK);
    let rest = '', af = false;
    const t = setTimeout(function () { eind(null, Object.assign(new Error('loper time-out'), { code: 'ETIMEDOUT' })); }, timeoutMs || 10000);
    function eind(r, e) { if (af) return; af = true; clearTimeout(t); s.destroy(); if (e) mis(e); else klaar(r); }
    s.on('connect', function () { s.write(JSON.stringify(Object.assign({}, verzoek, { nr: 1 })) + '\n'); });
    s.setEncoding('utf8');
    s.on('data', function (d) {
      rest += d;
      let i;
      while ((i = rest.indexOf('\n')) >= 0) {
        let r; try { r = JSON.parse(rest.slice(0, i)); } catch (e) { r = null; }
        rest = rest.slice(i + 1);
        if (r && r.nr === 1) return eind(r);
      }
    });
    s.on('error', function (e) { eind(null, e); });
    s.on('close', function () { eind(null, Object.assign(new Error('loper sloot de verbinding'), { code: 'ECONNRESET' })); });
  });
}
// Synchroon (voor de bestaande synchrone transcriptlezers: eindOpenTaken, weesEindtekst): een kort node-proces doet het verzoek.
// Alleen voor zeldzame paden (eindcontrole, wees na een herstart); geen sleutel in argv of stdin.
const LOPER_SYNC_JS = "const n=require('net');let i='';process.stdin.on('data',d=>i+=d).on('end',()=>{const s=n.connect(process.argv[1]);" +
  "let r='';s.on('connect',()=>s.write(i.trim()+'\\n'));s.setEncoding('utf8');s.on('data',d=>{r+=d;const k=r.indexOf('\\n');" +
  "if(k>=0){process.stdout.write(r.slice(0,k));s.destroy();}});s.on('error',e=>process.stdout.write(JSON.stringify({ok:false,fout:'verbind-'+(e.code||'')})));});";
function loperSync(verzoek, timeoutMs) {
  const uit = require('child_process').execFileSync(process.execPath, ['-e', LOPER_SYNC_JS, LOPER_SOCK],
    { input: JSON.stringify(Object.assign({}, verzoek, { nr: 1 })), timeout: timeoutMs || 20000, maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH || '/usr/bin:/bin' } });
  return JSON.parse(uit.toString('utf8'));
}
// Transcript lezen: van socev (0600, onleesbaar voor 1001) via de loper, anders gewoon. Gooit bij een fout (zoals readFileSync).
// Synchroon alleen de STAART (Fable wv715 #6): de synchrone lezers (eindOpenTaken, weesEindtekst zonder anker) kijken naar de
// laatste beurt, en een groot transcript zou de event-loop seconden stilzetten. Een eerste halve regel faalt bij JSON.parse en
// wordt door beide lezers overgeslagen; een taak die vóór die staart begon, telt niet mee (fail-open, zoals een onleesbaar transcript).
const LOPER_LEES_STUK = 6 * 1024 * 1024;
const LOPER_SYNC_STAART = 6 * 1024 * 1024;
function transcriptLees(pad) {
  if (!socevPad(pad)) return fs.readFileSync(pad, 'utf8');
  const kop = loperSync({ op: 'stat', pad: pad });
  if (!kop.ok) throw Object.assign(new Error('loper stat: ' + kop.fout), { code: kop.code || kop.fout || 'loper' });
  const delen = []; let vanaf = Math.max(0, Number(kop.grootte || 0) - LOPER_SYNC_STAART);
  for (let n = 0; n < 64; n++) {
    const r = loperSync({ op: 'lees', pad: pad, vanaf: vanaf, max: LOPER_LEES_STUK });
    if (!r.ok) throw Object.assign(new Error('loper lees: ' + r.fout), { code: r.code || r.fout || 'loper' });
    const b = Buffer.from(r.b64 || '', 'base64');
    delen.push(b); vanaf += b.length;
    if (!b.length || vanaf >= r.grootte) break;
  }
  return Buffer.concat(delen).toString('utf8');
}
async function transcriptLeesAsync(pad) {
  if (!socevPad(pad)) return fs.promises.readFile(pad, 'utf8');
  const delen = []; let vanaf = 0;
  for (let n = 0; n < 64; n++) {
    const r = await loperOp({ op: 'lees', pad: pad, vanaf: vanaf, max: LOPER_LEES_STUK }, 30000);
    if (!r.ok) throw Object.assign(new Error('loper lees: ' + r.fout), { code: r.code || r.fout || 'loper' });
    const b = Buffer.from(r.b64 || '', 'base64');
    delen.push(b); vanaf += b.length;
    if (!b.length || vanaf >= r.grootte) break;
  }
  return Buffer.concat(delen).toString('utf8');
}
// Jongste mtime in een map van socev (subagent-transcripts <id>/): via map/stat van de loper, begrensd.
async function loperNieuwsteMtime(dir, max) {
  let nieuwst = 0, gezien = 0;
  const stapel = [dir];
  while (stapel.length && gezien < (max || 300)) {
    const cur = stapel.pop();
    let r; try { r = await loperOp({ op: 'map', pad: cur }, 5000); } catch (e) { break; }
    if (!r.ok || !Array.isArray(r.namen)) continue;
    for (let i = 0; i < r.namen.length && gezien < (max || 300); i++) {
      const fp = path.join(cur, r.namen[i].naam);
      gezien++;
      if (r.namen[i].map) { stapel.push(fp); continue; }
      let st; try { st = await loperOp({ op: 'stat', pad: fp }, 5000); } catch (e) { continue; }
      if (st.ok && st.mtime_ms > nieuwst) nieuwst = st.mtime_ms;
    }
  }
  return nieuwst;
}
// Procesgroep signaleren: eigen groep direct; een groep van socev mag 1001 niet signaleren (EPERM), dan via de loper.
function groepSignaal(pid, sig, loperId) {
  if (!(Number(pid) > 1)) return false;   // nooit kill(-0/-1)
  try { process.kill(-pid, sig); return true; } catch (e) {
    if (loperId && e && e.code === 'EPERM') {
      loperOp({ op: 'stop', id: loperId, signaal: sig }, 5000).then(function (r) {
        if (!r.ok && r.fout !== 'onbekende-job') logError('loper-stop', { name: 'LoperStop', code: r.fout });
      }).catch(function (err) { logError('loper-stop', err); });
      return true;
    }
    return false;
  }
}
// Levende processen van een agent onder socev (vervangt het environ-lezen van eindLevendeProcessen voor 1002; Fable § 5 #3).
async function eindLevendeLoper(jobId) {
  let r; try { r = await loperOp({ op: 'leeft', naam: S.EIND_MARKER, waarde: String(jobId) }, 5000); } catch (e) { return []; }
  if (!r.ok || !Array.isArray(r.pids)) return [];
  const merk = {}; r.pids.forEach(function (x) { merk[x.pid] = x.ppid; });
  const uit = [];
  r.pids.forEach(function (x) {
    const info = S.eindProcInfo(x.pid);
    if (!info || !info.cmd || info.zombie || /mcp/i.test(info.cmd)) return;
    let q = x.pid, n = 0, uitrol = false;
    while (merk[q] !== undefined && n++ < 30) {
      const qi = q === x.pid ? info : S.eindProcInfo(q);
      if (qi && /uitrol/.test(qi.cmd)) { uitrol = true; break; }
      q = merk[q];
    }
    if (!uitrol) uit.push({ pid: Number(x.pid), cmd: info.cmd.slice(0, 80) });
  });
  return uit;
}
// Jobmap open voor socev (Fable § 5 #4): bestaande inhoud (uploads 0600 → masker), en een standaard-ACL zodat wat socev
// in out/ zet voor 1001 leesbaar en wisbaar blijft. Machinekamer-jobmappen blijven dicht (umask 077).
function loperJobmap(base) {
  const cp = require('child_process');
  const ik = typeof process.getuid === 'function' ? process.getuid() : 1001;
  fs.mkdirSync(path.join(base, 'out'), { recursive: true });
  cp.execFileSync('setfacl', ['-R', '-m', 'u:' + LOPER_UID + ':rwX,m::rwX', base], { timeout: 15000, stdio: 'ignore' });
  cp.execFileSync('setfacl', ['-R', '-d', '-m', 'u:' + LOPER_UID + ':rwX,u:' + ik + ':rwX,m::rwX', base], { timeout: 15000, stdio: 'ignore' });
}

// wv5142: Davids invoer staat in app-bestanden/<dag>/<job>/in. Socev mag door de drie mappen erboven (alleen --x: niets opsommen, rapporten
// en uitvoer van anderen blijven 0600/0700) en die ene map lezen, niet schrijven. Faalt dat, dan faalt de beurt, net als bij loperJobmap.
function loperInvoermap(map) {
  const cp = require('child_process');
  const job = path.dirname(map), dag = path.dirname(job);
  cp.execFileSync('setfacl', ['-m', 'u:' + LOPER_UID + ':--x', path.dirname(dag), dag, job], { timeout: 15000, stdio: 'ignore' });
  cp.execFileSync('setfacl', ['-R', '-m', 'u:' + LOPER_UID + ':rX', map], { timeout: 15000, stdio: 'ignore' });
}

// Storing (dicht bij uitval): box-rij 1×/dag, na LOPER_DAVID_NA_MS één regel aan David per storing.
const loperStaat = { bereikbaar: null, uid: null, versie: null, lopend: null, ping_t: null, storing_sinds: null, david_gemeld: false,
  box_dag: null, gestart: 0, geweigerd: 0, fouten: 0, laatste_fout: null };
function loperStoring(code) {
  const nuMs = Date.now();
  loperStaat.fouten++; loperStaat.laatste_fout = { t: new Date(nuMs).toISOString(), code: String(code || '').slice(0, 40) };
  if (!/^loper-(onbereikbaar|verbinding-weg)$/.test(String(code))) return;
  if (!loperStaat.storing_sinds) loperStaat.storing_sinds = nuMs;
  const dag = new Date(nuMs).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  if (loperStaat.box_dag !== dag && SERVER_ECHT) { loperStaat.box_dag = dag; loperBoxRij(code); }
  if (!loperStaat.david_gemeld && nuMs - loperStaat.storing_sinds > LOPER_DAVID_NA_MS && SERVER_ECHT) {
    loperStaat.david_gemeld = true;
    const sinds = new Date(loperStaat.storing_sinds).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
    try {
      const k = spawn('python3', ['/opt/data/mk-scripts/bericht.py', '--klasse', 'dringend',
        'Socev kan zijn gewone gesprekken sinds ' + sinds + ' niet starten (de afgeschermde gebruiker reageert niet). De machinekamer kijkt ernaar; terugzetten kan met SOCEV_LOPER=uit.'],
        { detached: true, stdio: 'ignore', env: process.env });
      k.on('error', function (e) { logError('loper-david', e); });
      k.unref();
    } catch (e) { logError('loper-david', e); }
  }
}
function loperHersteld() { loperStaat.storing_sinds = null; loperStaat.david_gemeld = false; }
function loperBoxRij(code) {
  try {
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [direct] ' + tijd + ' — socev-loper onbereikbaar: smalle beurten falen dicht (' + code + ', automatisch)\n' +
      '- status: open\n- van: pod server.js (wv715, loper-klant; hooguit 1×/dag)\n' +
      '- gemeten: ' + LOPER_SOCK + ' gaf ' + LOPER_HERKANS_MS / 1000 + ' s geen verbinding of de verbinding viel weg midden in een beurt; /health.loper toont de stand.\n' +
      '- gevolg als er niets gebeurt: elke beurt in de stand (' + JSON.stringify(loperStand()).slice(0, 160) + ') faalt; na 10 min krijgt David één regel.\n' +
      '- voorstel: `ls -l /run/socev-loper/`, loper-ping met `node /opt/data/claudebot-src/test/loper-klant.js /run/socev-loper/loper.sock \'{"op":"ping"}\'`; ' +
      'komt hij niet terug: stand terugzetten (`/opt/data/bin/socev-loper.json` → {"sessies":[]}) of SOCEV_LOPER=uit + uitrol, en de herstartlus in het image nagaan (bouwplan sleutelscheiding § 7).\n';
    ovisBoxRij(rij);   // wv1944 R3: via ovisBoxRij (mapgrendel + hercontrole), zoals de andere box-schrijvers
  } catch (e) { logError('loper-box', e); }
}
function loperPing() {
  return loperOp({ op: 'ping' }, 5000).then(function (r) {
    loperStaat.ping_t = new Date().toISOString();
    loperStaat.bereikbaar = !!r.ok; loperStaat.uid = r.uid; loperStaat.versie = r.versie || null; loperStaat.lopend = r.lopend;
    if (r.ok && r.uid === LOPER_UID) loperHersteld();
    return r;
  }).catch(function (e) {
    loperStaat.ping_t = new Date().toISOString(); loperStaat.bereikbaar = false;
    const s = loperStand();
    if (s.alles || s.agents || s.sessies.length) loperStoring('loper-onbereikbaar');   // alleen ruis als de loper in gebruik is
    return null;
  });
}
function loperInfo() {
  const s = loperStand();
  return { stand: s, bereikbaar: loperStaat.bereikbaar, uid: loperStaat.uid, versie: loperStaat.versie, lopend: loperStaat.lopend,
    ping_t: loperStaat.ping_t, storing_sinds: loperStaat.storing_sinds ? new Date(loperStaat.storing_sinds).toISOString() : null,
    gestart: loperStaat.gestart, geweigerd: loperStaat.geweigerd, fouten: loperStaat.fouten, laatste_fout: loperStaat.laatste_fout,
    nooit: Object.keys(S.SOCEV_ENV_EXTRA) };
}

// Loper-job-id: de agentmarker of het /run-job-id plus een volgnummer (een herstart of hervatting is een nieuwe job bij de loper).
function loperJobId(opts) {
  const basis = String((opts && opts.env && (opts.env[S.EIND_MARKER] || opts.env.SOCEV_LOPER_JOB)) || 'run').replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || 'run';
  return basis + '-' + crypto.randomBytes(4).toString('hex');
}
// ChildProcess-achtig object (pid, stdout, stderr, kill, events spawn/exit/close/error) over één socketverbinding per job.
// Verbinden: tot LOPER_HERKANS_MS opnieuw proberen, dan fout loper-onbereikbaar (nooit terugvallen op 1001, Fable § 5 #10).
// Valt de verbinding midden in de job weg: opnieuw verbinden en 'volg' vanaf de ontvangen offset; lukt dat niet binnen
// LOPER_HERKANS_MS of kent de loper de job niet meer, dan eindigt de job zonder code (de beurt faalt zoals bij een gedood proces).
function loperSpawn(brein, args, o) {
  const k = new EventEmitter();
  const { PassThrough } = require('stream');
  k.loper = true; k.loperId = o.id; k.pid = null;
  k.stdout = new PassThrough(); k.stderr = new PassThrough();
  let sock = null, klaar = false, gestart = false, uitB = 0, foutB = 0, stopNaStart = null, rest = '';
  // Fable wv715 #4: de loper (wv699-2) kan bij 'volg' een brok missen (momentopname en aanmelden in twee ticks). Na een
  // herverbinding daarom bij het einde nog één 'volg' vanaf onze offset: de job is dan klaar, er komt niets meer bij.
  // Natoets Fable: uitB telt ontvangen bytes, geen offset; mist er een brok in het midden, dan klopt 'vanaf uitB' niet. De slot-volg
  // vraagt daarom alles vanaf 0 en vervangt bij een verschil de hele stdout (event 'vervang-uit'; claude -p json schrijft toch alleen
  // het eindresultaat).
  let herverbonden = false, slotEinde = null; const slotUit = [];
  let wachtAntwoord = null, volgOk = false;
  const t0 = Date.now();
  function einde(code, sig) {
    if (klaar) return; klaar = true;
    if (wachtAntwoord) clearTimeout(wachtAntwoord);
    if (sock) { try { sock.destroy(); } catch (e) {} }
    k.emit('exit', code, sig);
    k.stdout.end(); k.stderr.end();
    setImmediate(function () { k.emit('close', code, sig); });
  }
  function fout(code, uitleg) {
    if (klaar) return; klaar = true;
    if (wachtAntwoord) clearTimeout(wachtAntwoord);
    if (sock) { try { sock.destroy(); } catch (e) {} }
    loperStoring(code);
    const e = new Error(uitleg); e.code = code; e.loperFout = code;
    k.emit('error', e);
  }
  function stuur(v) { try { sock.write(JSON.stringify(v) + '\n'); } catch (e) {} }
  k.kill = function (sig) {
    const s = sig || 'SIGTERM';
    if (klaar) return false;
    if (!gestart) { stopNaStart = s; return true; }
    loperOp({ op: 'stop', id: o.id, signaal: s }, 5000).catch(function (e) { logError('loper-stop', e); });
    return true;
  };
  function regel(r) {
    if (r.nr === 1) {   // antwoord op start
      if (!r.ok) {
        if (r.fout === 'env-geweigerd') loperStaat.geweigerd++;
        return fout('loper-' + String(r.fout || 'fout').slice(0, 30), 'De afgeschermde Socev-gebruiker weigerde de start (' + r.fout + (r.namen ? ': ' + r.namen.join(',') : '') + ').');
      }
      gestart = true; k.pid = r.pid; loperStaat.gestart++; loperHersteld();
      k.emit('spawn');
      if (stopNaStart) k.kill(stopNaStart);
      return;
    }
    if (r.nr === 2) {   // antwoord op volg na een herverbinding
      volgOk = !!r.ok;
      if (!r.ok) return slotEinde ? einde(slotEinde.code, slotEinde.signaal) : einde(null, 'SIGKILL');
      return;
    }
    if (r.id !== o.id) return;
    if (r.ev === 'uit') {
      const b = Buffer.from(r.b64 || '', 'base64');
      if (slotEinde) { slotUit.push(b); return; }
      uitB += b.length; k.stdout.write(b);
    }
    else if (r.ev === 'fout') { const b = Buffer.from(r.b64 || '', 'base64'); foutB += b.length; k.stderr.write(b); }
    else if (r.ev === 'einde') {
      if (r.fout) return fout('loper-spawn', 'De afgeschermde Socev-gebruiker kon ' + brein + ' niet starten (' + r.fout + ').');
      if (herverbonden && !slotEinde) {   // slot-volg: alles opnieuw ophalen, daarna pas het einde
        slotEinde = { code: r.code, signaal: r.signaal };
        if (sock) { try { sock.destroy(); } catch (e) {} }   // close → verbind(false) → volg vanaf 0 → einde opnieuw
        return;
      }
      if (slotEinde) {
        const heel = Buffer.concat(slotUit);
        if (heel.length > uitB) k.emit('vervang-uit', heel);   // er ontbrak iets: de volledige uitvoer van de loper geldt
      }
      einde(r.code, r.signaal);
    }
  }
  function verbind(eerste) {
    const grens = Date.now() + LOPER_HERKANS_MS;
    (function poging() {
      if (klaar) return;
      rest = ''; volgOk = false;
      if (wachtAntwoord) { clearTimeout(wachtAntwoord); wachtAntwoord = null; }
      const s = S.net.connect(LOPER_SOCK);
      let verbonden = false;
      s.on('connect', function () {
        verbonden = true; sock = s;
        if (eerste) stuur({ op: 'start', nr: 1, id: o.id, brein: brein, args: args, cwd: o.cwd, env: o.env, invoer: '' });
        else stuur({ op: 'volg', nr: 2, id: o.id, vanaf_uit: slotEinde ? 0 : uitB, vanaf_fout: foutB });
        // Root houdt de socket vast: ook als de loper (her)start of stilstaat (SIGSTOP door een socev-sessie) lukt verbinden,
        // maar komt er geen antwoord. Zonder grens zou de beurt eeuwig wachten (kill vóór de start doet dan niets).
        wachtAntwoord = setTimeout(function () {
          if (klaar || (eerste ? gestart : volgOk)) return;
          loperOp({ op: 'stop', id: o.id, signaal: 'SIGKILL' }, 5000).catch(function () {});
          if (eerste) fout('loper-onbereikbaar', 'De afgeschermde Socev-gebruiker antwoordde niet binnen ' + Math.round(LOPER_HERKANS_MS / 1000) + ' s; de beurt is niet gestart.');
          else if (slotEinde) einde(slotEinde.code, slotEinde.signaal);
          else { loperStoring('loper-verbinding-weg'); einde(null, 'SIGKILL'); }
        }, LOPER_HERKANS_MS);
        if (wachtAntwoord.unref) wachtAntwoord.unref();
      });
      s.setEncoding('utf8');
      s.on('data', function (d) {
        rest += d;
        let i;
        while ((i = rest.indexOf('\n')) >= 0) {
          let r; try { r = JSON.parse(rest.slice(0, i)); } catch (e) { r = null; }
          rest = rest.slice(i + 1);
          if (r) regel(r);
        }
      });
      s.on('error', function () { /* close volgt */ });
      s.on('close', function () {
        if (klaar) return;
        if (!verbonden) {
          if (Date.now() < grens) return setTimeout(poging, 2000).unref();
          return eerste && !gestart ? fout('loper-onbereikbaar', 'De afgeschermde Socev-gebruiker is niet bereikbaar (' + Math.round((Date.now() - t0) / 1000) + ' s geprobeerd); de beurt is niet gestart.')
            : slotEinde ? einde(slotEinde.code, slotEinde.signaal) : (loperStoring('loper-verbinding-weg'), einde(null, 'SIGKILL'));
        }
        sock = null;
        // Verbinding viel weg. Vóór de startbevestiging weten we niet of hij liep: stoppen voor de zekerheid, dan fout.
        if (!gestart) {
          loperOp({ op: 'stop', id: o.id, signaal: 'SIGKILL' }, 5000).catch(function () {});
          return fout('loper-verbinding-weg', 'De verbinding met de afgeschermde Socev-gebruiker viel weg tijdens de start.');
        }
        herverbonden = true;
        setTimeout(function () { verbind(false); }, slotEinde ? 0 : 1000).unref();
      });
    })();
  }
  verbind(true);
  return k;
}
// wv3693 (besluitenpagina nr 452 = 3C152): stappen van een app-beurt ("zoekt in je mail …") uit het sessielogboek; vaste
// vertaaltabel, nooit inhoud (beurt-stappen.js). Optioneel bestand: ontbreekt het, dan geen stappen (zoals vóór wv3693).
const beurtStappen = (function () {
  const p = path.join(__dirname, 'beurt-stappen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('beurt-stappen', e); return null; }
})();
// wv3824 (nr 452 stap 2): stream-json-lezer voor app-beurten (beurt-stroom.js); optioneel bestand, ontbreekt het dan json zoals vroeger.
const beurtStroom = (function () {
  const p = path.join(__dirname, 'beurt-stroom.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('beurt-stroom', e); return null; }
})();
// Lezer voor een logboek van socev (0600, via de loper) in het formaat van beurtStappen.volg: {buf, grootte}; fout = gooien met code.
async function loperStappenLees(pad, vanaf, max) {
  const r = await loperOp({ op: 'lees', pad: pad, vanaf: vanaf, max: Math.max(1, max) }, 10000);
  if (!r || !r.ok) throw Object.assign(new Error('loper lees: ' + (r && r.fout)), { code: (r && (r.code || r.fout)) || 'loper' });
  return { buf: max > 0 ? Buffer.from(r.b64 || '', 'base64') : Buffer.alloc(0), grootte: Number(r.grootte) || 0 };
}
function runClaude(prompt, sessionId, outdir, cwd, model, opts) {
  // opts: { inactMs, maxMs, progress, vroegMs }  — progress wordt live bijgewerkt zodat
  // /result running_ms en last_activity_ms kan teruggeven. vroegMs (alleen achtergrondagents):
  // geen enkel teken van leven binnen die tijd -> procesgroep stoppen, error 'afgebroken-geen-levensteken'.
  const inactMs = (opts && opts.inactMs) || INACT_MS;
  const maxMs = (opts && opts.maxMs) || FG_MAX_MS;
  const vroegMs = (opts && opts.vroegMs) || 0;
  const progress = (opts && opts.progress) || {};
  const tAanroep = Date.now();   // wv4180: fasen van een app-beurt (zie beurtFasenVan)
  return new Promise(function (resolve) {
    // Review-fix A1 (5-9-2026): `--` vóór de prompt, anders wordt een bericht dat
    // met '-' begint (Telegram-bullet) als vlag gelezen. Getest met claude -p.
    const args = claudeBasisArgs(opts);
    // Exact pinnen (4-10-2026). Een nieuwe sessie krijgt hier zelf haar id mee; gemeten met
    // claude 2.1.288: --session-id <uuid> schrijft <uuid>.jsonl en --resume <id> schrijft in
    // datzelfde <id>.jsonl door. Daarmee weet de watchdog precies welk transcript van ons is.
    // wv715: via de loper (socev, 1002) liggen de transcripts in socev-thuis; een hervatting waarvan het transcript alleen bij de
    // andere gebruiker ligt (omschakeling of terugdraaien buiten de 03:00-reset) begint vers in plaats van te falen (Fable § 5 #7).
    const viaLoper = !!(opts && opts.loper);
    if (sessionId && /^[A-Za-z0-9-]+$/.test(String(sessionId))) {
      const hier = path.join(viaLoper ? socevProjectDirFor(cwd) : projectDirFor(cwd), sessionId + '.jsonl');
      const daar = path.join(viaLoper ? projectDirFor(cwd) : socevProjectDirFor(cwd), sessionId + '.jsonl');
      if (!fs.existsSync(hier) && fs.existsSync(daar)) {
        schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'sessie-overgezet', naar: viaLoper ? 'socev' : 'claude' }));
        sessionId = '';
      } else if (!fs.existsSync(hier) && !fs.existsSync(daar)) {
        // wv3873 (rapport Olares-uitval fout 7): na een wissel naar de andere kant bestaat het transcript niet (gespreksverslagen gaan
        // bewust niet mee); --resume gaf dan "No conversation found with session ID" en de beurt faalde. Nu begint het gesprek vers.
        schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'sessie-onbekend', via: viaLoper ? 'socev' : 'claude' }));
        sessionId = '';
      }
    }
    const eigenId = sessionId || crypto.randomUUID();
    if (sessionId) args.push('--resume', sessionId);
    else args.push('--session-id', eigenId);
    // Beperkte agent (spraakkastje, 4-10-2026): verboden tools gelden ook onder bypassPermissions (gemeten 4-10).
    if (opts && opts.disallowedTools) args.push('--disallowedTools', opts.disallowedTools);
    if (opts && opts.advisor) args.push('--advisor', opts.advisor);   // wv479: alleen achtergrondagents, waarde al getoetst (ontleedAdviseur)
    args.push.apply(args, mkTekstArgs(opts));   // wv1001: welke instructiebestanden en welk geheugen (opts.tekst mk | smal)
    // wv4715: grondwet en Davids lijnen staan in de vaste mk-tekst; het letterlijk gelijke blok vooraan in een rij-opdracht hoeft niet nog eens
    if (opts && opts.tekst === 'mk' && MK_TEKST && typeof MK_TEKST.ontdubbel === 'function') {
      try { const o = MK_TEKST.ontdubbel(prompt); if (o.weg.length) { prompt = o.prompt; mkTekstStand.ontdubbeld++; } } catch (e) { logError('mk-ontdubbel', e); }
    }
    args.push('--', prompt);
    const extra = { OUTDIR: outdir };
    if (model) extra.ANTHROPIC_MODEL = model;
    // opts.env: o.a. de agentmarker SOCEV_AGENT_RUN (eindcontrole, 4-10-2026).
    // Allowlist (gereedschap 'lezen' en beperkt=auto): alleen de genoemde namen uit de podomgeving; extra en opts.env
    // (OUTDIR, ANTHROPIC_MODEL, de agentmarker) komen er daarna bij.
    const env = Object.assign({}, basisOmgeving(opts), extra, (opts && opts.env) || {});
    // wv781: account 2 (tweede abonnement) alleen voor agents en alleen als het mag; anders blijft het token van account 1 staan.
    const account = kiesAccount(opts);
    if (account === 2) env.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_OAUTH_TOKEN_2 || S.account2.waarde;
    // wv5152: sinds CLI 2.1.341 stopt claude -p bij --resume van een sessie die op een ander abonnement begon ("This session was started
    // with …"). Hervatten over de abonnementen heen is hier de bedoeling (terugval in runBrein, eindcontrole na een accountwissel). Als
    // omgevingsnaam en niet als vlag --allow-account-switch: een oudere CLI (terugrol van het image) kent de vlag niet en zou niet starten.
    if (sessionId) env.CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG = '1';
    delete env.CLAUDE_OAUTH_TOKEN_2;   // Fable wv781 #7: het tweede token nooit als losse naam in een kindomgeving
    progress.account = account;
    // detached: eigen procesgroep, zodat een kill ook MCP-servers en
    // bash-kinderen raakt en er geen wezen achterblijven.
    // stdin op 'ignore' (wv216, 8-10-2026): met een open stdin-pipe die nooit schrijft wachtte claude 2.1.291 bij ELKE
    // run 3 s en schreef dan "no stdin data received in 3s" op stderr (gemeten). Niemand schrijft naar child.stdin.
    // stdout/stderr blijven pipes: gemeten dat de CLI een dode pipe overleeft (wees na een herstart van server.js, exit 0,
    // transcript compleet); test/cli-dode-pipe.sh herhaalt die meting bij een nieuwe CLI-versie.
    // wv715: smal + stand → als socev via de loper (zelfde contract als een ChildProcess; kill gaat via de loper).
    const projDir = viaLoper ? socevProjectDirFor(cwd) : projectDirFor(cwd);
    // wv3693: alleen app-beurten (opts.stappen) volgen hun sessielogboek voor de stappen in de wachtbel; stopt in finish(). Vóór de spawn
    // (Codex ZOU 1): de eerste meting (leespositie = grootte) valt dan vóór de eerste regel van deze beurt.
    const stappenStop = (opts && opts.stappen && beurtStappen) ? beurtStappen.volg({ pad: path.join(projDir, eigenId + '.jsonl'), progress: progress,
      vanafMs: Date.now() - 2000, lees: viaLoper ? loperStappenLees : beurtStappen.fsLezer(fs) }) : null;
    const child = viaLoper ? loperSpawn('claude', args, { cwd: cwd, env: env, id: loperJobId(opts) })
      : metOomEerst(function () { return spawn('claude', args, { cwd: cwd, env: env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); });
    if (viaLoper) child.once('spawn', function () { weesSpawnMeld(opts, child, eigenId, path.join(projDir, eigenId + '.jsonl')); });
    else weesSpawnMeld(opts, child, eigenId, path.join(projDir, eigenId + '.jsonl'));
    let tSpawn = null;   // wv4180: proces draait (loper: start bevestigd)
    child.once('spawn', function () { if (tSpawn == null) tSpawn = Date.now(); });
    const t0 = Date.now();
    let out = '', err = '', lastStdout = t0, killedReason = null;
    // wv3824: in stroommodus (args bevatten stream-json) leest beurtStroom stdout regel voor regel; out wordt pas in finalize de result-regel.
    // progress.deel = tekst van het lopende tekstblok; leeg bij de start (ook de tweede run van de account-2-terugval), kill en finish.
    const stroom = args.indexOf('stream-json') >= 0;
    const stroomOpts = { opDeel: function (d) { if (!killedReason && !resolved) progress.deel = d; }, opLeven: function () { lastStdout = Date.now(); },
      herkomst: beurtStappen && typeof beurtStappen.herkomstVoor === 'function' ? beurtStappen.herkomstVoor : undefined };   // wv4703: las de beurt iets van derden?
    let lezer = stroom ? beurtStroom.maakLezer(stroomOpts) : null;
    progress.deel = '';

    // Incident 4-10 21:39 (cde3fa2108aef3c2, 1e1e03989a58b11f): de oude heuristiek pinde "het
    // eerste nieuwe .jsonl" en nam zo het transcript van een buurman die in dezelfde tik van 30 s
    // begon (3502da3f…, een korte sessie die na 10 s stilviel). Beide agents werkten gewoon, maar
    // werden 20 min later als 'inactief' gedood. Nu: alleen ons eigen <id>.jsonl, plus de submap
    // <id>/ (transcripts van subagents), zodat een lange synchrone subagent ook als leven telt.
    const pinned = path.join(projDir, eigenId + '.jsonl');
    const pinnedDir = path.join(projDir, eigenId);

    // wv715: de submap <id>/ van een socev-sessie is voor 1001 gewoon doorloopbaar (standaard-ACL u:claude:r-x in socev-thuis;
    // gemeten 22-10 met een echte subagent als 1002). Alleen als dat ooit EACCES geeft, meet de loper (map/stat), asynchroon;
    // de watchdog gebruikt dan de laatst gemeten waarde.
    let loperSubM = 0, loperSubBezig = false;
    function subDicht() {
      try { fs.accessSync(pinnedDir, fs.constants.R_OK | fs.constants.X_OK); return false; } catch (e) { return !!e && e.code === 'EACCES'; }
    }
    function transcriptMtime() {
      let m = 0;
      try { m = fs.statSync(pinned).mtimeMs; } catch (e) {}
      if (m > t0) transcriptMeterBewezen[projDir] = true;
      if (viaLoper && !loperSubBezig && subDicht()) {
        loperSubBezig = true;
        loperNieuwsteMtime(pinnedDir, 300).then(function (x) { if (x > loperSubM) loperSubM = x; }).catch(function () {})
          .then(function () { loperSubBezig = false; });
      }
      // Ruime grens: tool-results/ telt mee in dezelfde loop en mag subagents/ niet wegdrukken.
      return Math.max(m, newestMtimeIn(pinnedDir, 2000), loperSubM);
    }

    // Fable wv715 #3: zonder pid (loper nog niet bevestigd) nooit process.kill(-pid): -null = 0 = de eigen procesgroep van server.js.
    function sein(sig) {
      if (!(Number(child.pid) > 1)) { try { child.kill(sig); } catch (e2) {} return; }
      try { process.kill(-child.pid, sig); } catch (e) { try { child.kill(sig); } catch (e2) {} }
    }
    function killGroup(reason) {
      if (killedReason) return;
      killedReason = reason;
      progress.deel = '';   // wv3824: een gestopte beurt laat geen half antwoord staan
      sein('SIGTERM');
      setTimeout(function () { sein('SIGKILL'); }, KILL_GRACE_MS);
    }
    // Stop-ingang (fase 2 spraakkastje): de smalle poort mag een opdracht die zij zelf startte afbreken.
    progress.stoppen = function () { killGroup('gestopt'); };

    let transcriptSeen = false, levenGezien = false, vroegGemeld = false;
    const watchdog = setInterval(function () {
      const now = Date.now();
      const tm = transcriptMtime();
      if (tm > t0) transcriptSeen = true;
      const act = Math.max(lastStdout, tm, newestMtimeIn(outdir, 50));
      progress.running_ms = now - t0;
      progress.last_activity_ms = now - act;
      if (act > t0) levenGezien = true;
      if (now - t0 > maxMs) return killGroup('bovengrens');
      // Vroege levenscontrole: teken van leven = ons transcript (of de submap) groeide, er kwam
      // stdout, of er verscheen een bestand in OUTDIR. De CLI schrijft zijn transcript binnen
      // seconden (gemeten 4-10: eerste regel 4 s na de start), dus 3 min zonder iets is geen
      // trage agent maar een die niet op gang kwam. Alleen doden als de meting bewezen werkt.
      if (vroegMs && !levenGezien && now - t0 > vroegMs) {
        if (transcriptMeterBewezen[projDir]) return killGroup('geen-levensteken');
        if (!vroegGemeld) {
          vroegGemeld = true;
          schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'vroege-levenscontrole-overgeslagen', reden: 'transcriptmeting nog niet bewezen' }));
        }
      }
      // Fail-open: zolang er nooit transcript-activiteit ná de spawn is gezien,
      // alleen de absolute bovengrens hanteren — een kapotte hartslagmeter mag
      // geen werk doden.
      if (transcriptSeen && (now - act > inactMs)) return killGroup('inactief');
    }, WATCH_INTERVAL_MS);

    // Review-fix 16-8 (blokkerend #2): de oude code resolvede uitsluitend op
    // 'close', maar 'close' vuurt pas als álle houders van de stdio-pipes weg
    // zijn. Een (klein)kindproces dat de pipe erft en blijft leven zou de job
    // dan eeuwig 'running' laten — met een permanent geblokkeerde chat-keten of
    // een bezet agent-slot als gevolg. Daarom: resolve-guard, afronden op
    // 'exit' met een korte naloop voor de laatste stdout, en bij een kill éérst
    // proberen of er tóch een compleet resultaat op stdout staat.
    let resolved = false;
    let laatsteCode = null;   // verharding: exitcode bewaren voor de joblog
    function finish(r) {
      if (resolved) return;
      resolved = true;
      clearInterval(watchdog);
      if (stappenStop) stappenStop();
      progress.deel = '';   // wv3824: na het einde telt alleen het echte antwoord (of de fout)
      if (r && r.exit_code === undefined) r.exit_code = laatsteCode;
      if (r) { r.account = account; if (fs.existsSync(pinned)) r.eigen_sessie = eigenId; }   // wv781: account + sessie voor de terugval
      if (r && lezer && lezer.fasen) { try { r.fasen = Object.assign({ aanroep: tAanroep, spawn: tSpawn, eind: Date.now() }, lezer.fasen()); } catch (e) {} }   // wv4180
      if (r && lezer && typeof lezer.herkomst === 'function') { try { const hk = lezer.herkomst(); if (hk) r.herkomst = hk; } catch (e) {} }   // wv4703 (alleen oordeel, geen inhoud)
      resolve(r);
    }
    function finalize(code) {
      laatsteCode = code;
      if (resolved) return;
      if (lezer) { lezer.sluit(); out = lezer.slot(); }   // wv3824: de result-regel (zelfde object als --output-format json) of de niet-JSON-tekst
      try {
        const j = JSON.parse(out);
        const r = { ok: code === 0 && !j.is_error, output: (j.result != null ? j.result : ''), session_id: j.session_id };
        if (j.usage) r.verbruik = claudeVerbruik(j);
        if (j.is_error) {
          // Een foutklasse, zodat een aanroeper niet in de fouttekst hoeft te zoeken (review 23-9).
          const tekst = String(j.result || '');
          if (/does not support this model|unrecognized_model|model.*not (found|available)/i.test(tekst)) {
            r.error = 'model-niet-ondersteund-door-cli';
            S.laatsteModelfout = { tijd: new Date().toISOString(), model: model || '(standaard)', melding: tekst.slice(0, 200) };
          } else r.error = 'cli-fout';
        }
        if (killedReason) r.opmerking = 'resultaat was compleet; procesgroep is daarna opgeruimd (' + killedReason + ')';
        return finish(r);
      } catch (e) {}
      if (killedReason) {
        const minuten = Math.round((Date.now() - t0) / 60000);
        const stil = Math.round((progress.last_activity_ms || 0) / 60000);
        const uitleg = killedReason === 'bovengrens'
          ? 'De opdracht is afgebroken op de absolute bovengrens: hij liep ' + minuten + ' minuten.'
          : killedReason === 'geen-levensteken'
            ? 'De opdracht kwam niet op gang: binnen ' + Math.round(vroegMs / 60000) + ' minuten geen transcript, geen uitvoer en geen bestand.'
            : 'De opdracht is afgebroken wegens inactiviteit: hij liep ' + minuten + ' minuten en de laatste activiteit was ' + stil + ' minuten geleden.';
        return finish({ ok: false, error: 'afgebroken-' + killedReason, output: uitleg, running_ms: Date.now() - t0 });
      }
      finish({ ok: code === 0, output: out.trim(), error: err.slice(-1000) });
    }

    if (lezer) child.stdout.on('data', function (d) { if (!resolved) lezer.voeg(d); });   // wv3824: lastStdout via opLeven (niet bij ping)
    else child.stdout.on('data', function (d) { out += d; lastStdout = Date.now(); });
    child.stderr.on('data', function (d) { err += d; });
    if (viaLoper) child.on('vervang-uit', function (b) {   // wv715 slot-volg
      if (lezer) lezer = beurtStroom.herlees(lezer, b, stroomOpts); else out = b.toString('utf8');
      lastStdout = Date.now();
    });
    // 'close' is de nette route (alle streams leeg); 'exit' + 10 s is de
    // failsafe voor het geval een ontsnapt kindproces de pipes openhoudt.
    child.on('close', function (code) { finalize(code); });
    child.on('exit', function (code) {
      setTimeout(function () { finalize(code); }, 10000);
    });
    child.on('error', function (e) {
      // wv715: een loperfout (onbereikbaar, geweigerd) met een eigen code en een zin voor de storingsmelding
      if (e && e.loperFout) return finish({ ok: false, error: e.loperFout, output: String(e.message || ''), running_ms: Date.now() - t0 });
      finish({ ok: false, error: String(e) });
    });
  });
}
  return { beurtStappen, beurtStroom, eindLevendeLoper, groepSignaal, loperInfo, loperInvoermap, loperJobmap, loperPing, loperSync, loperVoorAgent, loperVoorRun, runClaude, socevPad, socevProjectDirFor, transcriptLees, transcriptLeesAsync };
};
