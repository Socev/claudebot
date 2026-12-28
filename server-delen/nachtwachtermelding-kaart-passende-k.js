'use strict';
// server-delen/nachtwachtermelding-kaart-passende-k.js — uit server.js geknipt (regels 14282–14442 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PORTIE_TABEL, PORT, SECRET, SERVER_ECHT, VAULT, appAgendaApi, appN8nRijen, appN8nZend, appSbRpc, appSleutelMasker, appStaat, appYmd, autoGrondwet, crypto, fs, http, logError, path, rolPrimair, schrijfLog, uitrolWacht, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, gmailOpdrachtConceptNa, nu, smalDollar, smalSbQuery
// ── wv4124 (besluitenpagina nr 370 = 3C70, David Ja 25-11-2026 22:05): elke nachtwachtermelding een kaart met 2–3 passende knoppen ──
// Logica, catalogus en grenzen in wachter-kaarten.js (ontwerp + Codex r1/r2: /opt/data/mk-scripts/wv4124/ontwerp.md). Hier alleen de io:
// staat in /opt/data/wachter-kaarten/staat.json (700/600), wachtertabellen n8n (actie, correspondentie, agenda; zelfde route als kkSluitActie)
// en secondbrain.personeel_state (via personeel_state_zet). Kaart 06:52 (na open-eindjes), ronde elke 10 min. Niets wordt verstuurd.
const WK_MOD = (function () { try { return require(path.join(__dirname, 'wachter-kaarten.js')); } catch (e) { logError('wachter-kaarten', e); return null; } })();
const WK_DIR = process.env.WK_DIR || '/opt/data/wachter-kaarten';
// wv4189: voorwerk aan/uit zonder uitrol: WK_DIR/voorwerk-stand.json {"aan": false} = uit (ontbreekt = aan); model vast Sonnet
const WK_VOORWERK_AAN = true;
const WK_VOORWERK_MODEL = process.env.WK_VOORWERK_MODEL || 'claude-sonnet-5-6';
// wv4711: voorwerk-stand.json {"naloop": false} zet alleen de naloop (B4) uit; ontbreekt het veld of het bestand = aan
function wkNaloopAan() { try { const j = JSON.parse(fs.readFileSync(path.join(WK_DIR, 'voorwerk-stand.json'), 'utf8')); return !(j && (j.aan === false || j.naloop === false)); } catch (e) { return !(e && e.code !== 'ENOENT'); } }
// wv4711: een voorwerkconcept telt ook als voorwerk.py (script, na de webhook met concept-id) het in deze draad op klaar zette na de start.
// 8-12 zette de agent het concept wél, maar schreef geen registerregel: de kaart kwam zonder stap ("niets doorstond de toets").
function wkVoorwerkLogKlaar(draad, sinds) {
  try {
    const f = path.join(VAULT, '01_Ontwikkeling', 'Voorwerk', 'voorwerk-ochtend.jsonl');
    const st = fs.statSync(f), len = Math.min(st.size, 262144), buf = Buffer.alloc(len), fd = fs.openSync(f, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    const grens = Date.parse(sinds) - 60000, res = {};
    buf.toString('utf8').split('\n').forEach(function (r) {
      let j = null; try { j = JSON.parse(r); } catch (e) { return; }
      if (!j || !j.reservering) return;
      if (j.status === 'gereserveerd' && j.draad === draad && Date.parse(j.tijd) >= grens) res[j.reservering] = 1;
      else if (j.status === 'klaar' && res[j.reservering] === 1 && /^r-?\d{6,}$/.test(String(j.concept_id || ''))) res[j.reservering] = 2;
    });
    return Object.keys(res).some(function (k) { return res[k] === 2; });
  } catch (e) { return false; }
}
function wkVoorwerkAan() { try { const j = JSON.parse(fs.readFileSync(path.join(WK_DIR, 'voorwerk-stand.json'), 'utf8')); return !(j && j.aan === false); } catch (e) { return !(e && e.code !== 'ENOENT'); } }
const WK_SESSIE = { 'actie-bewaker': 'actie', 'correspondentie-wachter': 'correspondentie', 'agenda-wachter': 'agenda', 'personeels-wachter': 'personeel' };
const WK_TABEL = { actie: { n8n: process.env.WK_ACTIE_TABEL || 'vNAY2dVRpSx1l3Ri', sleutel: 'actie_id' },
  correspondentie: { n8n: process.env.WK_CORR_TABEL || 'pnX6vvg2iv256HAB', sleutel: 'thread_id' },
  agenda: { n8n: process.env.WK_AGENDA_TABEL || 'C93pbYXResajCypA', sleutel: 'event_id' },
  personeel: { pg: process.env.WK_PERSONEEL_TABEL || 'secondbrain.personeel_state', fn: process.env.WK_PERSONEEL_FN || 'secondbrain.personeel_state_zet', sleutel: 'item_id' } };
const WK_PORTIE_BRON = { actie: 'actie_state', correspondentie: 'correspondentie_state' };
function wkSql(q) { return S.smalSbQuery(q).then(function (r) { if (r.status !== 200) throw new Error('databank: ' + String(r.fout || r.status).slice(0, 120)); return r.rijen; }); }
const wachterKaarten = WK_MOD ? WK_MOD.maak({
  nu: function () { return Date.now(); },
  datum: function () { return appYmd(Date.now()); },
  klok: function () { return new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); },
  lees: function () { try { return JSON.parse(fs.readFileSync(path.join(WK_DIR, 'staat.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') logError('wachter-kaarten', e); return null; } },
  schrijf: function (s) {
    fs.mkdirSync(WK_DIR, { recursive: true, mode: 0o700 });
    const f = path.join(WK_DIR, 'staat.json'), tmp = f + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, f);
  },
  rij: async function (w, sleutel) {
    const T = WK_TABEL[w];
    if (T.pg) {
      const r = await wkSql('select row_to_json(t) as r from ' + T.pg + ' t where t.' + T.sleutel + ' = ' + S.smalDollar(String(sleutel)) + ' limit 1');
      return r[0] ? r[0].r : null;
    }
    const rijen = await appN8nRijen(T.n8n, { type: 'and', filters: [{ columnName: T.sleutel, condition: 'eq', value: sleutel }] }, 5);
    return rijen.find(function (x) { return x && x[T.sleutel] === sleutel; }) || null;
  },
  // optimistisch: alleen als status en bevinding nog zijn zoals gelezen (zoals kkSluitActie en Plan state)
  werk: async function (w, sleutel, gelezen, data) {
    const T = WK_TABEL[w];
    if (T.pg) {
      const rij = Object.assign({ item_id: sleutel }, data);
      const r = await wkSql('select ' + T.fn + '(' + S.smalDollar(JSON.stringify(rij)) + "::jsonb) as uit where exists (select 1 from " + T.pg + ' t where t.item_id = ' + S.smalDollar(String(sleutel)) +
        ' and t.status = ' + S.smalDollar(String(gelezen.status || '')) + " and md5(coalesce(t.bevinding, '')) = " + S.smalDollar(crypto.createHash('md5').update(String(gelezen.bevinding || '')).digest('hex')) + ')');
      return { n: r.length && r[0].uit && r[0].uit.ok !== false ? 1 : 0 };
    }
    const f = [{ columnName: T.sleutel, condition: 'eq', value: sleutel }, { columnName: 'status', condition: 'eq', value: gelezen.status }];
    if (typeof gelezen.bevinding === 'string' && gelezen.bevinding !== '') f.push({ columnName: 'bevinding', condition: 'eq', value: gelezen.bevinding });
    const j = await appN8nZend('PATCH', '/data-tables/' + T.n8n + '/rows/update', { filter: { type: 'and', filters: f }, data: data, returnData: true });
    return { n: Array.isArray(j) ? j.length : (Array.isArray(j && j.data) ? j.data.length : 0) };
  },
  inLijstje: async function (w, sleutel, datum) {
    const bron = WK_PORTIE_BRON[w];
    if (!bron) return false;
    const rijen = await appN8nRijen(APP_PORTIE_TABEL, { type: 'and', filters: [{ columnName: 'sleutel', condition: 'eq', value: sleutel }, { columnName: 'datum', condition: 'eq', value: datum }] }, 5);
    return rijen.some(function (r) { return r && r.bron === bron; });
  },
  rpc: function (naam, args) { return appSbRpc(naam, args).then(function (j) { appStaat.vjCache = null; return j; }); },
  log: function (o) { schrijfLog(S.nu() + ' wachter-kaarten ' + JSON.stringify(o).slice(0, 400)); },
  // wv4189 (3C160): voorwerk — stille agent (vast label, Sonnet, intern_stil), en de vaste controles van zijn uitvoer (wachter-voorwerk.js)
  startAgent: WK_VOORWERK_AAN ? function (prompt, ref) {
    return new Promise(function (klaar) {
      if (!SECRET) return klaar({ ok: false, status: 0 });
      try { if (uitrolWacht().wacht) return klaar({ ok: false, status: 503 }); } catch (e) { return klaar({ ok: false, status: 503 }); }
      const body = JSON.stringify({ secret: SECRET, prompt: prompt, label: 'socev: Wachter voorwerk', model: WK_VOORWERK_MODEL, effort: 'medium', max_minuten: 30,
        intern_stil: 'wachter-voorwerk', intern_ref: ref });
      const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/agent', timeout: 15000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (res) {
        let t = '';
        res.on('data', function (x) { if (t.length < 4096) t += x; });
        res.on('end', function () { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } klaar(res.statusCode === 200 && j && j.ok ? { ok: true, job_id: j.job_id } : { ok: false, status: res.statusCode }); });
      });
      r.on('timeout', function () { r.destroy(new Error('timeout')); });
      r.on('error', function () { klaar({ ok: false, status: 0 }); });
      r.end(body);
    });
  } : null,
  agentStand: function (job) {
    const a = typeof S.agentsReg === 'object' && S.agentsReg ? S.agentsReg[job] : null;
    if (!a) return null;
    if (a.status === 'pending' || a.status === 'running') return 'loopt';
    return a.ok === true ? 'klaar' : a.ok === false ? 'mislukt' : (a.ended ? 'klaar' : 'loopt');
  },
  grondwet: function () { return typeof autoGrondwet === 'function' ? autoGrondwet() : null; },
  winkel: function (url) {   // winkel-lezen.py (één GET, alleen lezen), kale omgeving zoals Shopper; null bij een fout
    return new Promise(function (klaar) {
      require('child_process').execFile('python3', ['-I', path.join(__dirname, 'winkel-lezen.py'), url], { timeout: 45000, maxBuffer: 256 * 1024,
        env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: '/tmp' } }, function (e, uit) {
        try { klaar(JSON.parse(String(uit || '').trim().split('\n')[0])); } catch (x) { klaar(null); }
      });
    });
  },
  agenda: async function (van, tot) {   // gooit bij een onleesbare agenda: dan geen momenten op de kaart
    const j = await appAgendaApi({ actie: 'agenda', start: van, end: tot });
    if (!j || !Array.isArray(j.events)) throw new Error('agenda zonder events');
    if (j.fouten && (Array.isArray(j.fouten) ? j.fouten.length : true)) throw new Error('niet alle agenda\'s te lezen');
    return j.events.filter(function (e) { return e && e.status !== 'cancelled'; }).map(function (e) { return { start: e.start, einde: e.einde }; });
  },
  conceptNa: function (draad, sinds, postvak) {
    // wv5304: bij Doktersmaten telt alleen de registerregel die de pod zelf schreef toen het concept er stond
    if (postvak === 'doktersmaten') return typeof S.gmailOpdrachtConceptNa === 'function' && S.gmailOpdrachtConceptNa(draad, sinds, postvak);
    return (typeof S.gmailOpdrachtConceptNa === 'function' && S.gmailOpdrachtConceptNa(draad, sinds)) || wkVoorwerkLogKlaar(draad, sinds);
  },
  masker: function (t) { return typeof appSleutelMasker === 'function' ? appSleutelMasker(String(t)) : String(t); },
  // wv4711 (B4 naloop): alle open rijen van een wachter, en wat er op een dag in zijn lijstje stond (bron|sleutel)
  lijst: async function (w) {
    const T = WK_TABEL[w], open = WK_MOD.OPEN[w];
    if (T.pg) {
      const r = await wkSql('select row_to_json(t) as r from ' + T.pg + ' t where t.status in (' + open.map(function (x) { return S.smalDollar(x); }).join(',') + ') limit 500');
      return r.map(function (x) { return x.r; });
    }
    return appN8nRijen(T.n8n, { type: 'or', filters: open.map(function (x) { return { columnName: 'status', condition: 'eq', value: x }; }) }, 500);
  },
  lijstje: async function (datum) {
    const rijen = await appN8nRijen(APP_PORTIE_TABEL, { type: 'and', filters: [{ columnName: 'datum', condition: 'eq', value: datum }] }, 300);
    return rijen.filter(function (r) { return r && r.bron && r.sleutel; }).map(function (r) { return r.bron + '|' + r.sleutel; });
  },
  naloopAan: function () { return wkNaloopAan(); }
}) : null;
// wv4189: afloop van een voorwerk-agent (processAgent en de wees-afloop), vóór de jobmap wordt opgeruimd. Leest voorwerk.json (jobmap of
// OUTDIR, ≤ 20 kB), leegt OUTDIR (niets naar app-bestanden) en geeft de inhoud aan wachter-kaarten.js. Gooit nooit; nooit n8n of chat.
function wkVoorwerkAfloop(jobId, entry, r, base) {
  let inhoud = null;
  for (const f of [path.join(base, 'out', 'voorwerk.json'), path.join(base, 'voorwerk.json')]) {
    try { const st = fs.lstatSync(f); if (st.isFile() && st.size <= 20000) { inhoud = fs.readFileSync(f, 'utf8'); break; } } catch (e) {}
  }
  try { fs.rmSync(path.join(base, 'out'), { recursive: true, force: true }); fs.mkdirSync(path.join(base, 'out'), { recursive: true }); } catch (e) {}
  let m = null;
  try { m = wachterKaarten; } catch (e) { m = null; }   // vroeg in het laden (wees-ronde) kan de const nog niet bestaan
  if (!m || typeof m.voorwerkAfloop !== 'function') { logError('wachter-voorwerk', new Error('afloop zonder module (job ' + jobId + ')')); return; }
  m.voorwerkAfloop(entry && entry.intern_ref, { ok: !!(r && r.ok), inhoud: inhoud }).then(function (u) {
    schrijfLog(S.nu() + ' wachter-voorwerk afloop ' + velden({ job: jobId, status: u.status || u.reden, regels: u.regels }));
  }, function (e) { logError('wachter-voorwerk', e); });
}
function wachterKaartenInfo() { try { return wachterKaarten ? wachterKaarten.info() : { aan: false }; } catch (e) { return { aan: false, fout: true }; } }
let wkBezig = false, wkRondeOp = 0;
async function wachterKaartenTik() {
  if (!wachterKaarten || wkBezig || !rolPrimair()) return;
  wkBezig = true;
  try {
    if (wkVoorwerkAan() && typeof wachterKaarten.naloopStap === 'function') { try { await wachterKaarten.naloopStap(); } catch (e) { logError('wachter-naloop', e); } }   // wv4711
    if (wkVoorwerkAan()) { try { await wachterKaarten.voorwerkStap(); } catch (e) { logError('wachter-voorwerk', e); } }   // wv4189
    try { await wachterKaarten.kaartStap(); } catch (e) { logError('wachter-kaarten-kaart', e); }
    if (Date.now() - wkRondeOp >= WK_MOD.RONDE_MS) { wkRondeOp = Date.now(); try { await wachterKaarten.ronde(); } catch (e) { logError('wachter-kaarten-ronde', e); } }
  } finally { wkBezig = false; }
}
if (wachterKaarten && typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { wachterKaartenTik(); }, 60000).unref(); }
  return { WK_MOD, WK_SESSIE, WK_TABEL, wachterKaarten, wachterKaartenInfo, wkSql, wkVoorwerkAfloop };
};
