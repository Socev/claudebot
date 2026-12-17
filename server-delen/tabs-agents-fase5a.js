'use strict';
// server-delen/tabs-agents-fase5a.js — uit server.js geknipt (regels 10296–10595 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODE_APPS, CODE_IDS, IO, appLeesJson, appSbRpc, appStaat, appStandaard, crypto, fs, logError, path, saveAgents, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, teLezenMod
// ── fase 5a: tabs Agents en Bestanden (wv98, 8-10-2026; bouwplan § 4.7 en § 4.9) ──
// Bestanden: wat Socev in out/ zet bij een beurt in het hoofdkanaal of de machinekamer (Telegram of app) of bij een
// achtergrondagent, verhuist vóór het wissen van io/<job> naar APP_BESTANDEN_DIR/<datum>/<job>/ (rename, zelfde schijf),
// 30 dagen. Inhoud als b/<n> (de naam staat alleen in meta.json: geen paden uit de agent in het bestandssysteem).
// Agentrapporten: alleen van de routes machinekamer: en david: (die krijgt David toch al ongefilterd); route socev (de
// default) is bronmateriaal dat Socev eerst weegt (skill achtergrondagent § 3b), dus geen rapport in de app.
// Alles fail-open: een schrijffout raakt nooit de beurt, de agent of zijn rapport aan n8n.
const APP_BESTANDEN_DIR = process.env.APP_BESTANDEN_DIR || appStandaard('/opt/data/app-bestanden', 'app-bestanden');
const APP_BESTANDEN_MS = 30 * 24 * 3600 * 1000;
const APP_BESTANDEN_JOB_MAX = 25;                          // bestanden per beurt of agent
const APP_BESTANDEN_JOB_BYTES = 100 * 1024 * 1024;
const APP_BESTANDEN_TOTAAL_BYTES = 2 * 1024 * 1024 * 1024; // daarboven bewaart de pod niets nieuws (rapporten wel)
const APP_BESTAND_MAX = 20 * 1024 * 1024;                  // gelijk aan MAX_FILE; base64 door het doorgeefluik
const APP_RAPPORT_MAX = 200 * 1024;
const APP_BESTAND_PER_UUR = 120;
const APP_KANAAL_VAN_CHAT = { '40687': 'hoofd', 'telegram-debug': 'machinekamer', 'cijfer-meester': 'cijfer-meester', 'ovis-nza': 'ovis-nza' };   // wv200: alleen de app gebruikt die sessie
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { APP_KANAAL_VAN_CHAT[CODE_APPS.SESSIE_VOOR + id] = CODE_APPS.KANAAL_VOOR + id; });   // wv3227
const APP_JOB_RE = /^[a-f0-9]{16}$/;
const APP_DAG_RE = /^\d{4}-\d{2}-\d{2}$/;

function appRoute(label) {
  const m = /^\s*(machinekamer|david|socev)\s*:/i.exec(String(label || ''));
  return m ? m[1].toLowerCase() : 'socev';
}
// Label zonder prefix, werkvoorraadnummer en streepjes: "machinekamer:wv92 app-layout" -> "app layout".
function appLabelGewoon(l) {
  return String(l || '').replace(/^\s*(machinekamer|socev|david)\s*:\s*/i, '').replace(/^wv\d+[\s:-]+/i, '').replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 120) || 'naamloze klus';
}
function appVeiligeNaam(n, gehad) {
  let naam = path.basename(String(n || '')).replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 120) || 'bestand';
  if (naam === '.' || naam === '..') naam = 'bestand';
  const punt = naam.lastIndexOf('.');
  const stam = punt > 0 ? naam.slice(0, punt) : naam, ext = punt > 0 ? naam.slice(punt) : '';
  let kand = naam, i = 2;
  while (gehad.has(kand.toLowerCase())) kand = stam + ' (' + (i++) + ')' + ext;
  gehad.add(kand.toLowerCase());
  return kand;
}
function appBewaarKandidaten(outdir) {
  const uit = [], stapel = [outdir];
  while (stapel.length && uit.length < 500) {
    const cur = stapel.pop();
    let namen;
    try { namen = fs.readdirSync(cur); } catch (e) { continue; }
    namen.sort();
    for (const n of namen) {
      const fp = path.join(cur, n);
      let st;
      try { st = fs.lstatSync(fp); } catch (e) { continue; }
      if (st.isSymbolicLink()) continue;   // nooit een koppeling volgen (zou een bestand buiten out/ kunnen zijn)
      if (st.isDirectory()) stapel.push(fp);
      else if (st.isFile()) uit.push({ pad: fp, naam: n, grootte: st.size });
    }
  }
  return uit;
}
// wv3061 (Werkbestanden, "Van wie"): herkomst van een bewaarde klus. machinekamer = agent met label machinekamer… of kanaal machinekamer
// (beurt of bericht van de machinekamer); studio = soort studio; de rest (hoofdkanaal, Cijfer-Meester, david:-agents) socev.
function appBestandBron(m) {
  if (!m) return 'socev';
  if (m.soort === 'studio') return 'studio';
  if (m.kanaal === 'machinekamer') return 'machinekamer';
  if (m.soort === 'agent' && /^\s*machinekamer/i.test(String(m.label || ''))) return 'machinekamer';
  return 'socev';
}
// wv3061: titel van een beurt in Werkbestanden = het begin van Davids eigen bericht: eerste regel met tekst, zonder markeringen van het
// systeem ([AUTO], [APP], [Systeem: …] e.d.) en zonder opmaaktekens, hooguit 80 tekens platte tekst; niets bruikbaars = null.
const APP_BEURT_LABEL_MAX = 80;
function appBeurtLabel(t) {
  if (typeof t !== 'string' || !t.trim()) return null;
  const merk = /^\s*\((?:getypt|knop)\)\s*|^\s*\[(?:KNOP|APP|AUTO|REPLY OP VRAAG|ANTWOORD\s*OP|FILES-PORTAAL|MACHINEKAMER|Systeem|WERKVOORRAAD|HEARTBEAT|OPEN)\b[^\]\n]*\]?\s*/i;
  const regels = String(t).replace(/\p{Cf}/gu, '').normalize('NFKC').split(/\r?\n/);
  for (let r of regels) {
    for (let i = 0; i < 5 && merk.test(r); i++) r = r.replace(merk, '');
    r = r.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, ' ').replace(/[*_`#>~|]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!r || /^[-–—=.…\s]+$/.test(r)) continue;
    const tekens = Array.from(r);
    if (tekens.length <= APP_BEURT_LABEL_MAX) return r;
    const kort = tekens.slice(0, APP_BEURT_LABEL_MAX - 1).join(''), heel = kort.replace(/\s+\S*$/, '');   // liefst op een woordgrens
    return (Array.from(heel).length >= 40 ? heel : kort).trim() + '…';
  }
  return null;
}
// Aangeroepen in de finally van processJob/processAgent, vóór io/<job> wordt gewist. Synchroon (rename is direct).
function appBewaar(jobId, outdir, meta) {
  try {
    if (!APP_JOB_RE.test(String(jobId))) return null;
    const rapport = (typeof meta.rapport === 'string' && meta.rapport.trim()) ? meta.rapport : null;
    // out/ en zijn ouder moeten echte mappen zijn, geen koppeling: rename zou anders bestanden van elders VERPLAATSEN
    // (collectFiles kopieerde alleen; Fable-review wv98 B1).
    let echteMap = false;
    try { echteMap = fs.lstatSync(outdir).isDirectory() && fs.lstatSync(path.dirname(outdir)).isDirectory(); } catch (e) {}
    if (!appStaat.bestandenGemeten) appBestandenOpruim();   // totaal pas bekend na de eerste telling (review K5)
    let kand = echteMap ? appBewaarKandidaten(outdir) : [];
    let overgeslagen = 0, vol = false;
    if (kand.length && appStaat.bestandenTotaal > APP_BESTANDEN_TOTAAL_BYTES) { overgeslagen = kand.length; kand = []; vol = true; }
    if (!kand.length && !rapport) return null;
    // wv364: een gesneuvelde agent krijgt zijn eigen eindtijd (map, sortering én de 30 dagen tellen vanaf dan, niet vanaf nu)
    const op = (meta.op > 0 && meta.op <= Date.now()) ? new Date(meta.op) : new Date();
    const dir = path.join(APP_BESTANDEN_DIR, op.toISOString().slice(0, 10), jobId);
    fs.mkdirSync(path.join(dir, 'b'), { recursive: true, mode: 0o700 });
    const lijst = [], gehad = new Set();
    let totaal = 0;
    for (const k of kand) {
      if (k.grootte > APP_BESTAND_MAX || lijst.length >= APP_BESTANDEN_JOB_MAX || totaal + k.grootte > APP_BESTANDEN_JOB_BYTES) { overgeslagen++; continue; }
      const n = lijst.length + 1, doel = path.join(dir, 'b', String(n));
      try { fs.renameSync(k.pad, doel); }
      catch (e) { if (e && e.code === 'EXDEV') fs.copyFileSync(k.pad, doel); else { overgeslagen++; logError('app-bewaar', e); continue; } }
      try { fs.chmodSync(doel, 0o600); } catch (e) {}
      lijst.push({ n: n, naam: appVeiligeNaam(k.naam, gehad), grootte: k.grootte });
      totaal += k.grootte;
    }
    if (rapport) fs.writeFileSync(path.join(dir, 'rapport.md'), rapport.slice(0, APP_RAPPORT_MAX), { mode: 0o600 });
    // wv707: soort studio = resultaat uit de tab Studio (studio.js), met flow/motor/kosten/duur in m.studio (geen prompttekst)
    const m = { job_id: jobId, soort: meta.soort === 'agent' ? 'agent' : meta.soort === 'studio' ? 'studio' : 'beurt', kanaal: meta.kanaal || null, app: !!meta.app,
      label: meta.label ? String(meta.label).slice(0, 160) : null, ok: meta.ok === undefined ? null : !!meta.ok, op: op.toISOString(),
      bestanden: lijst, overgeslagen: overgeslagen, vol: vol, rapport: !!rapport };
    if (meta.na_herstart) m.na_herstart = true;
    if (m.soort === 'studio' && meta.studio && typeof meta.studio === 'object') m.studio = { flow: String(meta.studio.flow || '').slice(0, 60),
      motor: String(meta.studio.motor || '').slice(0, 20), kosten: Number(meta.studio.kosten) || 0, duur_s: Number(meta.studio.duur_s) || 0 };
    const tmp = path.join(dir, 'meta.json.nieuw');
    fs.writeFileSync(tmp, JSON.stringify(m), { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, 'meta.json'));
    appStaat.bestandenTotaal = (appStaat.bestandenTotaal || 0) + totaal;
    appStaat.bestandenIndex = null;
    return m;
  } catch (e) { logError('app-bewaar', e); return null; }
}
// wv364: één ingang voor de bewaring van een AGENT: de finally van processAgent, de wees-aflevering, de tussenstand na een
// herstart (naHerstartTussenstand) en gesneuvelde agents (appGesneuveldRonde). Rapport alleen bij route machinekamer:/david:
// (§ 4.7). Idempotent per job via de registervlag app_bewaard: een tweede aanroep doet niets (en zou anders de meta van
// dezelfde dag overschrijven met een lege lijst). naHerstart: meta.json krijgt na_herstart, eindtijd = entry.ended.
function appBewaarAgent(jobId, entry, outdir, rapport, ok, naHerstart) {
  if (entry && entry.app_bewaard) return null;
  const route = appRoute(entry && entry.label);
  // wv4175 (3C75): alleen het merkje van de slotregel (woord + plek, geen rapporttekst) in het register, ook voor route socev (waarvan de
  // tekst bewust niet bewaard wordt); Te lezen leest het via slotVan. try: het herstartpad kan vóór het laden van te-lezen.js lopen.
  if (entry) { try { entry.slot = ok === false ? { merk: 'mislukt', plek: null } : (S.teLezenMod && typeof rapport === 'string' ? S.teLezenMod.slotregel(rapport) : null) || undefined; } catch (e) { /* geen merkje */ } }
  const m = appBewaar(jobId, outdir, { soort: 'agent', label: entry && entry.label, ok: ok,
    rapport: (route === 'machinekamer' || route === 'david') ? rapport : null,
    na_herstart: !!naHerstart, op: naHerstart && entry ? entry.ended : null });
  if (entry) { entry.app_bewaard = new Date().toISOString(); try { saveAgents(); } catch (e) { logError('app-bewaar', e); } }
  return m;
}
// wv364 (K4 uit wv98): een agent die bij een containerherstart sneuvelde zonder tussenstand (status afgebroken-containerherstart,
// geen voorlopig: dat doet naHerstartTussenstand) liet zijn out/ liggen tot niemand. Elke wees-ronde (30 s, alleen als
// primair) verhuist die alsnog met appBewaar, zonder rapport (er is geen eindtekst). Rust-eis: de jongste wijziging in out/
// is minstens APP_GESNEUVELD_RUST_MS oud, zodat een agent die toch nog leeft (weesLeeft is fail-closed) niet halverwege wordt
// leeggehaald. Alleen eindtijden binnen de bewaartermijn; de jobmap zelf blijft staan (zoals voorheen; in/ is van niemand).
const APP_GESNEUVELD_RUST_MS = 10 * 60 * 1000;
function appGesneuveldRonde(nu) {
  nu = nu || Date.now();
  for (const id in S.agentsReg) {
    const a = S.agentsReg[id];
    if (!a || a.status !== 'afgebroken-containerherstart' || a.voorlopig || a.app_bewaard || !APP_JOB_RE.test(id)) continue;
    if (!(a.ended > 0) || nu - a.ended > APP_BESTANDEN_MS) continue;
    const outdir = path.join(IO, id, 'out');
    let kand = [];
    try { if (fs.lstatSync(outdir).isDirectory()) kand = appBewaarKandidaten(outdir); } catch (e) {}
    if (kand.length) {
      // jongste wijziging: bestanden én hun mappen (aanmaken/hernoemen raakt de map ook bij een bestand met oude mtime; Fable K7)
      let jongst = 0;
      const paden = new Set([outdir]);
      kand.forEach(function (k) { paden.add(k.pad); paden.add(path.dirname(k.pad)); });
      paden.forEach(function (p) { try { jongst = Math.max(jongst, fs.lstatSync(p).mtimeMs); } catch (e) {} });
      if (nu - jongst < APP_GESNEUVELD_RUST_MS) continue;
      // Opslag boven de grens: geen vlag, dus na het uurlijkse opruimen opnieuw (Fable M1 wv364)
      if (appStaat.bestandenGemeten && appStaat.bestandenTotaal > APP_BESTANDEN_TOTAAL_BYTES) continue;
    }
    const m = appBewaarAgent(id, a, outdir, null, false, true);
    if (m || kand.length) schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-gesneuveld', job_id: id,
      bestanden: m ? m.bestanden.length : 0, overgeslagen: m ? m.overgeslagen : kand.length, fout: m ? null : 'niet bewaard (zie fouten)' }));
  }
}
// Index van wat er bewaard is (jongste eerst); 20 s in het geheugen, leeggemaakt bij elke nieuwe bewaring of opruiming.
function appBestandenIndex() {
  const nu = Date.now();
  if (appStaat.bestandenIndex && nu - appStaat.bestandenIndex.op < 20000) return appStaat.bestandenIndex.items;
  const items = [];
  let dagen = [];
  try { dagen = fs.readdirSync(APP_BESTANDEN_DIR).filter(function (d) { return APP_DAG_RE.test(d); }).sort().reverse(); }
  catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
  for (const d of dagen) {
    let jobsIn = [];
    try { jobsIn = fs.readdirSync(path.join(APP_BESTANDEN_DIR, d)).filter(function (j) { return APP_JOB_RE.test(j); }); } catch (e) { continue; }
    for (const j of jobsIn) {
      const m = appLeesJson(path.join(APP_BESTANDEN_DIR, d, j, 'meta.json'), null);
      if (!m || m.job_id !== j || nu - Date.parse(m.op) > APP_BESTANDEN_MS) continue;
      m.dag = d;
      items.push(m);
    }
  }
  items.sort(function (a, b) { return String(b.op).localeCompare(String(a.op)); });
  appStaat.bestandenIndex = { op: nu, items: items };
  return items;
}
// Lezen zonder een koppeling te volgen (defence-in-depth; review K1).
async function appLeesEcht(p, enc) {
  const fh = await fs.promises.open(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return await fh.readFile(enc ? { encoding: enc } : undefined); } finally { await fh.close(); }
}
function appBewaardVan(jobId) {
  if (!APP_JOB_RE.test(String(jobId))) return null;
  return appBestandenIndex().find(function (m) { return m.job_id === jobId; }) || null;
}
// wv2663 (David 7-11: "In Werkbestanden verschijnen véél bestanden dubbel"): het bericht van een agentrapport (POST /bericht met agent_job,
// daarna /bericht/bestand per bestand) bewaart een bestand dat byte voor byte al bij die agent staat niet opnieuw. In meta.json van het
// bericht staat dan {n, naam, grootte, sha, van: {job_id, n}} zonder b/<n>; de berichtkaart (GET /app/bestand/<bericht>/<n>) leest via
// appBestandPad het bestand van de agent. Werkbestanden toont alleen eigen bestanden (appBestandenZichtbaar). Is de agent-bewaring er
// niet (vol, mislukt), dan gewoon een eigen kopie zoals voorheen.
const APP_DUBBEL_MS = 10 * 60 * 1000;
const APP_DUBBEL_VOOR_MS = 12 * 3600 * 1000;
function appBestandPad(m, b) {
  if (!m || !b || !Number.isInteger(b.n)) return null;
  if (!b.van) return path.join(APP_BESTANDEN_DIR, m.dag, m.job_id, 'b', String(b.n));
  const v = b.van;
  if (!v || !APP_JOB_RE.test(String(v.job_id)) || v.job_id === m.job_id || !Number.isInteger(v.n)) return null;
  const bron = appBewaardVan(v.job_id);
  const bb = bron && Array.isArray(bron.bestanden) ? bron.bestanden.find(function (x) { return x && x.n === v.n && !x.van; }) : null;
  return bb ? path.join(APP_BESTANDEN_DIR, bron.dag, bron.job_id, 'b', String(bb.n)) : null;
}
// Het bestand van agent agentJob met precies deze inhoud (eerst op grootte, dan byte voor byte); null als er geen is.
function appZelfdeBijAgent(agentJob, inhoud) {
  if (!APP_JOB_RE.test(String(agentJob || ''))) return null;
  const bron = appBewaardVan(agentJob);
  if (!bron || bron.soort !== 'agent' || !Array.isArray(bron.bestanden)) return null;
  for (const x of bron.bestanden) {
    if (!x || x.van || !Number.isInteger(x.n) || x.grootte !== inhoud.length) continue;
    try {
      const p = path.join(APP_BESTANDEN_DIR, bron.dag, bron.job_id, 'b', String(x.n));
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size !== inhoud.length) continue;
      if (fs.readFileSync(p).equals(inhoud)) return { job_id: bron.job_id, n: x.n };
    } catch (e) { continue; }
  }
  return null;
}
// wv4892 (review Werkbestanden 17-12-2026, idee 2): inhoudshash per bewaard bestand voor de lijst, zodat de app een identieke kopie
// "zelfde als 06:01" noemt in plaats van een versienummer. sha256 van de bytes (de app krijgt de eerste 16 hextekens). Niet bij het bewaren:
// appBewaar loopt synchroon in de finally van een beurt of agent (tot 100 MB per klus). De lijst rekent wat ontbreekt één keer uit,
// asynchroon en na elkaar, en houdt het in het geheugen op pad + grootte (b/<n> wordt nooit overschreven; een opgeruimde klus valt bij de
// volgende lijst uit de cache). Zo krijgen ook klussen van vóór wv4892 een sha. Onleesbaar = geen sha (de app valt dan terug op de naam).
const appShaCache = new Map();
let appShaBezig = null;
async function appBestandShasVul(items) {
  while (appShaBezig) { try { await appShaBezig; } catch (e) { /* volgende ronde */ } }
  const ronde = (async function () {
    const nu = new Map();
    for (const m of items || []) for (const b of (m && Array.isArray(m.bestanden) ? m.bestanden : [])) {
      if (!b || b.van || !(b.grootte <= APP_BESTAND_MAX)) continue;
      const p = appBestandPad(m, b);
      if (!p) continue;
      const sleutel = p + '|' + b.grootte;
      let h = appShaCache.get(sleutel) || null;
      if (!h) { try { h = crypto.createHash('sha256').update(await appLeesEcht(p)).digest('hex'); } catch (e) { h = null; } }
      if (h) nu.set(sleutel, h);
    }
    appShaCache.clear();
    nu.forEach(function (v, k) { appShaCache.set(k, v); });
  })();
  appShaBezig = ronde;
  try { await ronde; } finally { if (appShaBezig === ronde) appShaBezig = null; }
}
function appBestandSha(m, b) {
  const p = b && !b.van ? appBestandPad(m, b) : null;
  const h = p ? appShaCache.get(p + '|' + b.grootte) : null;
  return h ? h.slice(0, 16) : null;
}
// Wat Werkbestanden (en de teller Nieuw) toont: geen verwijzingen, en bij een bericht van vóór wv2663 (eigen kopie) niet het bestand dat
// ook bij een agent staat met dezelfde naam en grootte, van hooguit 10 min na tot 12 u vóór het bericht (een rapport uit de stille uren komt
// pas om 07:00 in de app; gemeten 7-11). De bewaring zelf blijft (de berichtkaart leest zijn eigen kopie).
function appBestandenZichtbaar(items) {
  const agentOp = {};
  items.forEach(function (m) {
    if (m.soort !== 'agent' || !Array.isArray(m.bestanden)) return;
    m.bestanden.forEach(function (b) { if (b && !b.van) (agentOp[b.naam + '|' + b.grootte] = agentOp[b.naam + '|' + b.grootte] || []).push(Date.parse(m.op)); });
  });
  return items.map(function (m) {
    if (!Array.isArray(m.bestanden)) return m;
    const t = Date.parse(m.op);
    const eigen = m.bestanden.filter(function (b) {
      if (!b || b.van) return false;
      if (m.soort !== 'socev') return true;
      return !(agentOp[b.naam + '|' + b.grootte] || []).some(function (x) { return x - t <= APP_DUBBEL_MS && t - x <= APP_DUBBEL_VOOR_MS; });
    });
    return eigen.length === m.bestanden.length ? m : Object.assign({}, m, { bestanden: eigen });
  });
}
// Ouder dan 30 dagen weg; telt meteen de totale omvang (voor de bovengrens). Elk uur en kort na de start.
function appBestandenOpruim(nu) {
  nu = nu || Date.now();
  let totaal = 0, weg = 0, dagen = [];
  try { dagen = fs.readdirSync(APP_BESTANDEN_DIR).filter(function (d) { return APP_DAG_RE.test(d); }); }
  catch (e) { if (e && e.code === 'ENOENT') { appStaat.bestandenTotaal = 0; appStaat.bestandenGemeten = true; return { totaal: 0, weg: 0 }; } logError('app-opruim', e); return null; }
  for (const d of dagen) {
    const dagDir = path.join(APP_BESTANDEN_DIR, d);
    let jobsIn = [];
    try { jobsIn = fs.readdirSync(dagDir); } catch (e) { continue; }
    for (const j of jobsIn) {
      const jd = path.join(dagDir, j);
      const m = appLeesJson(path.join(jd, 'meta.json'), null);
      // zonder leesbare meta: naar de map-datum (einde van die dag)
      const op = m && m.op ? Date.parse(m.op) : Date.parse(d + 'T23:59:59Z');
      if (!(op > 0) || nu - op > APP_BESTANDEN_MS) {
        try { fs.rmSync(jd, { recursive: true, force: true }); weg++; } catch (e) { logError('app-opruim', e); }
        continue;
      }
      if (m && Array.isArray(m.bestanden)) m.bestanden.forEach(function (b) { if (b && !b.van) totaal += Number(b.grootte) || 0; });   // wv2663: verwijzing = geen ruimte
    }
    try { if (!fs.readdirSync(dagDir).length) fs.rmdirSync(dagDir); } catch (e) {}
  }
  appStaat.bestandenTotaal = totaal;
  appStaat.bestandenGemeten = true;
  appStaat.bestandenIndex = null;
  return { totaal: totaal, weg: weg };
}
setTimeout(function () { appBestandenOpruim(); }, 60 * 1000).unref();
setInterval(function () { appBestandenOpruim(); }, 60 * 60 * 1000).unref();

// Werkvoorraad uit mk_werkvoorraad_stand, 20 s in het geheugen. De RPC geeft ook bron en notitie (voor werkvoorraad.py); geen
// enkele app-route geeft die door (Agents, Broedstoof, Draden kiezen hun velden zelf).
async function appWerkvoorraad() {
  const c = appStaat.wvCache;
  if (c && Date.now() - c.op < 20000) return c.d;
  const d = await appSbRpc('mk_werkvoorraad_stand', {});
  appStaat.wvCache = { op: Date.now(), d: d };
  return d;
}
const APP_AGENTS_RECENT_MS = 48 * 3600 * 1000, APP_AGENTS_RECENT_MIN = 30, APP_AGENTS_RECENT_MAX = 300;   // wv3607
  return { APP_AGENTS_RECENT_MAX, APP_AGENTS_RECENT_MIN, APP_AGENTS_RECENT_MS, APP_BESTANDEN_DIR, APP_BESTANDEN_JOB_BYTES, APP_BESTANDEN_JOB_MAX, APP_BESTANDEN_MS, APP_BESTANDEN_TOTAAL_BYTES, APP_BESTAND_MAX, APP_BESTAND_PER_UUR, APP_BEURT_LABEL_MAX, APP_DAG_RE, APP_JOB_RE, APP_KANAAL_VAN_CHAT, appBestandBron, appBestandPad, appBestandSha, appBestandShasVul, appBestandenIndex, appBestandenOpruim, appBestandenZichtbaar, appBeurtLabel, appBewaar, appBewaarAgent, appBewaardVan, appGesneuveldRonde, appLabelGewoon, appLeesEcht, appRoute, appVeiligeNaam, appWerkvoorraad, appZelfdeBijAgent };
};
