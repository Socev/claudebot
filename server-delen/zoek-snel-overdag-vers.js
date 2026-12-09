'use strict';
// server-delen/zoek-snel-overdag-vers.js — uit server.js geknipt (regels 24891–25157 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_DIR, KLOKKEN_DIR, OVIS_LOCK, SB2_FEITEN_ARGV, SB2_INDEX_ARGV, SB2_SRC, SERVER_ECHT, VAULT, appN8n, appSbRpc, fs, intake, intakeRouterStand, logError, nachtketenActief, onderhoud, ovisAms, ovisBoxRij, ovisLoopt, path, rolPrimair, sb2Feitenlijst, sb2ZoekKlok, sb2Zoekindex, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): ROL_KANT, nachtketenInfo, nu, stCfg, stGet
// ── wv3734 (David Ja 21-11 13:19, besluitenpagina nr 383 = 3C83): Zoek snel ook overdag vers ──
// WAAROM: in 8 van de 17 gemeten vragen (Fable-review "Een 9 - brain-zoeken", idee 6) sloeg Zoek snel de snelle laag over omdat een
// trefferpagina sinds de nachtbouw gewijzigd was: ± 8 s wachten i.p.v. 0,2 s. NU: 07:00–22:59 elk uur feitenlijst + tekstindex opnieuw
// (zelfde commando's als de nachtklokken; gemeten 21-11: index 3,4 s, feitenlijst < 1 s) en meteen als een vraag op een gewijzigde pagina
// stuit (zoek-snel.js opt.verouderd), hooguit eens per 5 min. Zonder socev-run: een mislukte overdagronde geeft geen box-rij of bericht
// (de nachtklok blijft het alarm, en Zoek snel zoekt dan live zoals vóór wv3734); alleen het podlog en /health zoek_snel.overdag. Niet tijdens
// de onderhoudsstand, de OVIS-nachtronde of een lopende nachtketen-stap (wv3891). Schakelaar ZOEK_OVERDAG=uit.
const ZOEK_OVERDAG_VAN = 7, ZOEK_OVERDAG_TOT = 23, ZOEK_OVERDAG_UUR_MS = 55 * 60000, ZOEK_OVERDAG_VRAAG_MS = 5 * 60000;
const ZOEK_OVERDAG_STAAT = path.join(KLOKKEN_DIR, 'sb2-zoek-overdag.json');
const zoekOverdag = { loopt: false, laatste: null, aan: process.env.ZOEK_OVERDAG !== 'uit' };
try { zoekOverdag.laatste = JSON.parse(fs.readFileSync(ZOEK_OVERDAG_STAAT, 'utf8')).laatste || null; } catch (e) { /* nog geen ronde */ }
function zoekOverdagStap(argv, maxMs) {
  return new Promise(function (klaar) {
    const t0 = Date.now();
    try {
      require('child_process').execFile(argv[0], argv.slice(1), { timeout: maxMs, maxBuffer: 4 * 1024 * 1024, env: Object.assign({}, process.env, { VAULT_DIR: VAULT }) },
        function (e) { klaar({ exit: e ? (typeof e.code === 'number' ? e.code : 1) : 0, ms: Date.now() - t0 }); });
    } catch (e) { klaar({ exit: 127, ms: Date.now() - t0 }); }
  });
}
// wv3891: "de keten loopt NU" (een stap actief, /health.nachtketen.lopend), niet nachtketenActief() — die is waar zolang de vlag aan staat,
// ook overdag, waardoor de overdagronde sinds wv3734 nooit liep. Fout of keten nog niet geladen (TDZ): loopt niet.
function zoekOverdagKetenLoopt() {
  try { return S.nachtketenInfo().lopend > 0; } catch (e) { return false; }
}
function zoekOverdagMag() {
  if (!zoekOverdag.aan || !SERVER_ECHT || !rolPrimair() || zoekOverdag.loopt || zoekOverdagKetenLoopt()) return false;
  try { if (onderhoud.stand().aan) return false; } catch (e) { return false; }
  if (ovisLoopt.nu === 'nacht') return false;
  const a = ovisAms();
  return a.uur >= ZOEK_OVERDAG_VAN && a.uur < ZOEK_OVERDAG_TOT;
}
async function zoekOverdagRonde(reden) {
  if (!zoekOverdagMag()) return null;
  zoekOverdag.loopt = true;
  const t = new Date().toISOString();
  try {
    const f = await zoekOverdagStap(SB2_FEITEN_ARGV, 5 * 60000);
    const i = await zoekOverdagStap(SB2_INDEX_ARGV, 10 * 60000);
    zoekOverdag.laatste = { t: t, reden: reden, feitenlijst: f, tekstindex: i };
    try { const tmp = ZOEK_OVERDAG_STAAT + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ laatste: zoekOverdag.laatste }), { mode: 0o600 }); fs.renameSync(tmp, ZOEK_OVERDAG_STAAT); }
    catch (e) { logError('zoek-overdag-staat', e); }
    schrijfLog(S.nu() + ' zoek-overdag ' + velden({ reden: reden, feiten_exit: f.exit, feiten_ms: f.ms, index_exit: i.exit, index_ms: i.ms }));
    return zoekOverdag.laatste;
  } catch (e) { logError('zoek-overdag', e); return null; }
  finally { zoekOverdag.loopt = false; }
}
function zoekOverdagSinds() { const l = zoekOverdag.laatste; const t = l ? Date.parse(l.t) : NaN; return isFinite(t) ? Date.now() - t : Infinity; }
// zoek-snel.js: een vraag stuitte op een pagina die nieuwer is dan feitenlijst of index (laag = 'feitenlijst' | 'tekstindex')
function zoekOverdagVraag(laag) {
  if (zoekOverdagSinds() < ZOEK_OVERDAG_VRAAG_MS) return;
  setImmediate(function () { zoekOverdagRonde('vraag-' + (laag === 'tekstindex' ? 'index' : 'feiten')).catch(function () {}); });
}
if (SERVER_ECHT) setInterval(function () { if (zoekOverdagSinds() >= ZOEK_OVERDAG_UUR_MS) zoekOverdagRonde('uur').catch(function () {}); }, 5 * 60000).unref();
// wv1789: zelflerende nachtronde v1 (zoekleer.py): deelt de gemiste Zoek snel-vragen in en schrijft één keer per ISO-week één box-rij (alleen als er
// vragen zijn), daarna query_run.geleerd. 06:00–06:59, ná feitenlijst en tekstindex (de woordkandidaten lezen de index van vannacht). Schrijft in de
// vault (box): zelf onder de vault-grendel (gedeeld) en niet in de onderhoudsstand (exit 3 = onvolledig, nog één poging). Schakelaar SB2_ZOEKLEER=uit.
const sb2Zoekleer = process.env.SB2_ZOEKLEER === 'uit' ? null : sb2ZoekKlok('sb2-zoekleer', { van: [6, 0], tot: [7, 0] }, 5,
  ['python3', '-I', SB2_SRC + '/zoekleer.py', '--vault', VAULT, '--index', '/opt/data/scripts-staat/sb2-zoekindex/index.sqlite', '--grendel', OVIS_LOCK]);
// wv2839 (SB2 datumdetector § 2.8, fase a = meetstand): datumcontrole.py — afspraken en deadlines uit de kennisbestanden van OVIS Intake die
// niet in de agenda (tijdlijn), Deadlines of Todoist staan; elke treffer als kandidaat op de tijdlijn, één regel per nacht in
// 00_Systeem/Meldingen/datumcontrole-meetstand.md (alleen bronpad/offset/datum/regel-id, nooit de zin). Waarom en hoe in het script.
// In de nachtketen ná sb2-feitenlijst (= ná de n8n-schrijvers raw_input/Teams/WhatsApp) en ná ovis-deadlines (Google-spiegel + register
// van vannacht); zonder keten 05:30–06:59. Exit 0 ook bij onvolledig (staat in de regel), dus een herhaling betekent een echte fout.
const sb2Datumcontrole = sb2ZoekKlok('sb2-datumcontrole', { van: [5, 30], tot: [7, 0] }, 5,
  ['python3', '-I', SB2_SRC + '/datumcontrole.py', '--vault', VAULT]);
// wv1430: nachtronde steekwoorden (socev-scripts sw.py nacht; vault "01_Ontwikkeling/Second Brain 2.0 - steekwoordenlijst en vaste links
// (bouwplan 27-10-2026).md" § 6–7). Intakestap: elk nieuw of gewijzigd stuk (aan zijn inhoud, wie het ook schreef) laat Sonnet op steekwoorden
// lezen; daarna lijst, telling → linkronde → telling onder de vault-grendel (exclusief; het script neemt hem zelf, niet tijdens de
// onderhoudsstand: exit 3 = onvolledig, de keten probeert het na 10 min nog één keer), query_run en alleen bij ≠ 0 één box-rij.
// Alleen als keten-stap (geen eigen klok; het venster 00:00–00:00 doet niets) en alleen met de schakelaar
// scripts-staat/sb2-steekwoorden/nacht-aan.json {"aan": true} (van claude, gewoon bestand); zonder schakelaar slaat de keten hem stil over.
// Geen hartslag: de keten-stempel en de query_run per nacht zijn het spoor; een mislukte ronde meldt socev-run zelf.
const SB2_SW_SCHAKELAAR = '/opt/data/scripts-staat/sb2-steekwoorden/nacht-aan.json';
function sb2SteekwoordenAan() {
  try {
    const st = fs.lstatSync(SB2_SW_SCHAKELAAR);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return false;
    return JSON.parse(fs.readFileSync(SB2_SW_SCHAKELAAR, 'utf8')).aan === true;
  } catch (e) { return false; }
}
const sb2Steekwoorden = (function () {
  const p = path.join(__dirname, 'sb2-nacht.js');
  if (!fs.existsSync(p)) return null;
  try {
    const m = require(p);
    return typeof m.maakDagRonde === 'function' ? m.maakDagRonde({ naam: 'sb2-steekwoorden', maxMin: 25, venster: { van: [0, 0], tot: [0, 0] },
      staatBestand: path.join(KLOKKEN_DIR, 'sb2-steekwoorden.json'), socevRun: '/opt/data/scripts/huidig/bin/socev-run',
      env: Object.assign({}, process.env, { VAULT_DIR: VAULT }),
      argv: ['python3', '-I', SB2_SRC + '/sw.py', 'nacht', '--vault', VAULT, '--grendel', OVIS_LOCK], pogingen: 2 }) : null;
  } catch (e) { logError('sb2-steekwoorden', e); return null; }
})();
// wv1963 (SB2 fase 6c): proefloper — de twaalf acceptatieproeven uit de blauwdruk elke nacht opnieuw (L1 CI van main lezen, L2 uit de
// laatste herstelproef, L3 live invarianten alleen lezend; waarom en lagen in socev-scripts proefloper.py). Alleen als keten-stap ná
// intake-publicatie en alleen met de schakelaar scripts-staat/sb2-proefloper/aan.json {"aan": true} (van claude, gewoon bestand); zonder
// schakelaar slaat de keten hem stil over. Het script stempelt zelf de hartslag sb2_proefloper en schrijft rood als box-rij per (proef,
// oorzaak); laatste.json → /health.sb2_proeven (alleen statussen per proef, geen inhoud).
const SB2_PL_DIR = '/opt/data/scripts-staat/sb2-proefloper';
function sb2ProefloperAan() {
  try {
    const p = path.join(SB2_PL_DIR, 'aan.json');
    const st = fs.lstatSync(p);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return false;
    return JSON.parse(fs.readFileSync(p, 'utf8')).aan === true;
  } catch (e) { return false; }
}
const sb2Proefloper = (function () {
  const p = path.join(__dirname, 'sb2-nacht.js');
  if (!fs.existsSync(p)) return null;
  try {
    const m = require(p);
    return typeof m.maakDagRonde === 'function' ? m.maakDagRonde({ naam: 'sb2-proefloper', maxMin: 5, venster: { van: [0, 0], tot: [0, 0] },
      staatBestand: path.join(KLOKKEN_DIR, 'sb2-proefloper.json'), socevRun: '/opt/data/scripts/huidig/bin/socev-run',
      env: Object.assign({}, process.env, { VAULT_DIR: VAULT }),
      argv: ['python3', '-I', SB2_SRC + '/proefloper.py', 'ronde'], pogingen: 2 }) : null;
  } catch (e) { logError('sb2-proefloper', e); return null; }
})();
// wv2022 (SB2 fase 6f): synapsen — de verbindingen tussen entiteiten (alleen entity-id's, tellingen, tijden en één toegangscode; nooit
// tekst) elke nacht opnieuw uit de bron: vermeldingen/ontvangsten, afspraken, roosterdiensten, rollen en claims (één definitie in
// socev-scripts 0024 synapse_bron). Keten-stap ná intake-voorstel en vóór sb2-proefloper (die toetst synapse = bron, extra rij SYN),
// alleen met de schakelaar scripts-staat/sb2-synapsen/aan.json {"aan": true} (van claude, gewoon bestand); zonder schakelaar slaat de
// keten hem stil over. Eerst herberekenen (alleen verschillen schrijven), dan een droge tweede ronde met dezelfde tot: die moet 0 geven.
const SB2_SYN_DIR = '/opt/data/scripts-staat/sb2-synapsen';
function sb2SynapsenAan() {
  try {
    const p = path.join(SB2_SYN_DIR, 'aan.json');
    const st = fs.lstatSync(p);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return false;
    return JSON.parse(fs.readFileSync(p, 'utf8')).aan === true;
  } catch (e) { return false; }
}
async function sb2SynapsenRonde() {
  const r = await appSbRpc('sb2_synapse_herbereken', { p: {} }, 65000);
  if (!r || typeof r !== 'object' || r.run_id == null || !r.tot) return { ok: false, reden: 'synapsen: geen run' };
  const detail = { synapsen: r.synapsen, nieuw: r.nieuw, gewijzigd: r.gewijzigd, weg: r.weg, ms: r.ms };
  const d = await appSbRpc('sb2_synapse_herbereken', { p: { tot: r.tot, droog: true } }, 65000);
  const tweede = d && typeof d === 'object' ? Number(d.nieuw) + Number(d.gewijzigd) + Number(d.weg) : NaN;
  if (tweede !== 0) return { ok: false, reden: 'synapsen: tweede ronde gaf ' + tweede + ' verschillen', detail: detail };
  return { ok: true, detail: detail };
}
// wv2383 (SB2 fase 6 § 6.2): berichtverbindingen — afzender/ontvangers/cc van de gespiegelde mailstukken opgelost tegen het register
// (identifier email/zorgmail/domein) als verwijzing in secondbrain.mention (rolcode + kop + positie + entity-id; sinds wv4159 ook het opgeloste
// adres, kolom adres) en target_org_id uit de routerbestemming; logica en waarom in sb2-berichten.js, databankkant socev-scripts 0025 + 0033. Keten-stap ná
// intake-voorstel en vóór sb2-synapsen, alleen met de schakelaar scripts-staat/sb2-berichten/aan.json {"aan": true, "routes": ["gmail.david"]}
// (van claude, gewoon bestand); zonder schakelaar slaat de keten hem stil over. Zet-gelijk, daarna een droge tweede ronde (moet 0 geven).
const SB2_BER_DIR = '/opt/data/scripts-staat/sb2-berichten';
function sb2BerichtenStand() {
  try {
    const p = path.join(SB2_BER_DIR, 'aan.json');
    const st = fs.lstatSync(p);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return null;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch (e) { return null; }
}
function sb2BerichtenAan() { const s = sb2BerichtenStand(); return !!(s && s.aan === true); }
let sb2Berichten = null, sb2BerichtenFout = false;
function sb2BerichtenMaak() {
  if (sb2Berichten || sb2BerichtenFout) return sb2Berichten;
  const p = path.join(__dirname, 'sb2-berichten.js');
  if (!intake || !intake._db || !fs.existsSync(p)) return null;
  try {
    sb2Berichten = require(p).maak({ db: intake._db, schakelaar: sb2BerichtenStand,
      rpc: function (fn, body) { return appSbRpc(fn, body, 35000); },
      eigenAdressen: function () { const j = intakeRouterStand(); return j && Array.isArray(j.eigen_adressen) ? j.eigen_adressen : []; },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); } });
    return sb2Berichten;
  } catch (e) { sb2BerichtenFout = true; logError('sb2-berichten', e); return null; }
}
async function sb2BerichtenRonde() {
  const m = sb2BerichtenMaak();
  if (!m) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const r = await m.ronde();
  if (r.uit) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
  if (r.wacht) return { wacht: r.wacht };
  const detail = {};
  for (const k of Object.keys(r.routes || {})) {
    const x = r.routes[k];
    detail[k] = { verstuurd: x.verstuurd, in_scope: x.in_scope, vermeldingen: x.vermeldingen, met_target: x.met_target,
      nieuw: x.eerste && x.eerste.nieuw, weg: x.eerste && x.eerste.weg, geweigerd: x.geweigerd || {}, tweede: x.tweede };
  }
  return r.ok ? { ok: true, detail } : { ok: false, reden: 'berichten: ' + String(r.reden || '').slice(0, 80), detail };
}
function sb2BerichtenInfo() {
  const uit = { aan: sb2BerichtenAan() };
  try { const l = sb2Berichten ? sb2Berichten.laatste() : null; if (l) uit.laatste = { op: l.op, ok: l.ok, ms: l.ms }; } catch (e) { /* geen stand */ }
  return uit;
}
function sb2ProevenInfo() {
  const uit = { aan: sb2ProefloperAan(), module: !!sb2Proefloper };
  try { if (sb2Proefloper) uit.laatste_ronde = sb2Proefloper.info().laatste; } catch (e) { /* geen stand */ }
  try {
    const j = JSON.parse(fs.readFileSync(path.join(SB2_PL_DIR, 'laatste.json'), 'utf8'));
    const per = {};
    for (const k of Object.keys(j.per_proef || {})) per[k] = String((j.per_proef[k] || {}).status || '?');
    Object.assign(uit, { dag: j.dag || null, per_proef: per, extra: j.extra || {}, rood: Array.isArray(j.rood) ? j.rood : [],
      groen: j.groen, wacht: j.wacht, alle_twaalf_groen: j.alle_twaalf_groen === true, l2_dag: j.l2_dag || null, l3_ok: j.l3_ok === true });
  } catch (e) { uit.dag = null; }
  return uit;
}
function sb2ZoekKlokInfo() {
  const een = function (k) { if (!k) return { aan: false }; try { return k.info(); } catch (e) { return { fout: true }; } };
  return { feitenlijst: een(sb2Feitenlijst), zoekindex: een(sb2Zoekindex), zoekleer: een(sb2Zoekleer), datumcontrole: een(sb2Datumcontrole) };
}
async function sb2ZoekKlokTik() {
  if (!SERVER_ECHT || !rolPrimair()) return;
  if (nachtketenActief()) return;   // wv1868: de nachtketen doet dit
  const ctx = { ams: ovisAms(), mag: function () { return !onderhoud.stand().aan && ovisLoopt.nu !== 'nacht'; } };
  for (const [naam, k] of [['sb2-feitenlijst', sb2Feitenlijst], ['sb2-zoekindex', sb2Zoekindex], ['sb2-zoekleer', sb2Zoekleer], ['sb2-datumcontrole', sb2Datumcontrole]]) {
    if (!k) continue;
    try {
      const u = await k.tik(ctx);
      if (u) schrijfLog(S.nu() + ' ' + naam + ' ' + velden({ exit: u.exit, ms: u.ms }));
    } catch (e) { logError(naam + '-tik', e); }
  }
}
if ((sb2Feitenlijst || sb2Zoekindex || sb2Zoekleer || sb2Datumcontrole) && SERVER_ECHT) { setInterval(function () { sb2ZoekKlokTik(); }, 5 * 60000).unref(); }
// wv1962 (SB2 fase 6a): referentie voor de herstelproef — droge finance.reconcile op de facturendump uit de podstaat-bundel van vannacht
// (logica en waarom in herstelreferentie.js). Uitvoer alleen hashes/codes in scripts-staat/sb2-herstelproef/referentie/.
// finCli = fin-reconcile.js zelf (eigen CLI): tools/ zit niet in de release (uitrol.sh), nacht 30-10 faalde de stap daarop (wv1970).
const SB2_HERSTELREF_DIR = serverPad('sb2_herstelref', process.env.SB2_HERSTELREF_DIR, '/opt/data/scripts-staat/sb2-herstelproef/referentie', serverProefDeel('sb2-herstelref'));
const herstelReferentie = (function () {
  const p = path.join(__dirname, 'herstelreferentie.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ refMap: SB2_HERSTELREF_DIR, remote: 'vaultcrypt', rclone: 'rclone', node: process.execPath,
      finCli: path.join(__dirname, 'fin-reconcile.js'), bankbron: function () { return path.join(FACTUREN_DIR, 'bankbron'); }, tmpRoot: '/dev/shm',   // lui: pas bij de ronde (toetsen laden dit blok zonder FACTUREN_DIR)
      regelsVersie: function () { return process.env.RELEASE_SHA || process.env.IMAGE_SHA || null; } });
  } catch (e) { logError('herstelreferentie', e); return null; }
})();
// wv2041: n8n-credentials elke nacht versleuteld naar de R230 (logica en waarom in uitwijk-cred.js). Alleen de Olares-kant; uitvoer alleen
// aantallen en sha12. Staat (één ronde per datum, één box-rij per soort per dag) in KLOKKEN_DIR/uitwijk-cred.json.
const uitwijkCred = (function () {
  const p = path.join(__dirname, 'uitwijk-cred.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ olaresEigen: '/opt/data/bin/olares-eigen', staatBestand: path.join(KLOKKEN_DIR, 'uitwijk-cred.json'),
      kant: function () { try { return S.ROL_KANT; } catch (e) { return 'onbekend'; } },
      apiIds: async function () {
        const ids = []; let cursor = null;
        for (let i = 0; i < 20; i++) {
          const j = await appN8n('/credentials?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
          for (const c of (j && j.data) || []) ids.push(c.id);
          cursor = j && j.nextCursor; if (!cursor) return ids;
        }
        throw new Error('meer dan 20 pagina\'s');
      },
      boxRij: function (t) { return ovisBoxRij(t); },
      hartslag: function (h) { return appSbRpc('mk_hartslag_stempel', { p_component: 'uitwijk_cred', p_gemeten_rijen: h.n, p_bevindingen: h.bevindingen }); },
      klok: function () { return ovisAms().klok; } });
  } catch (e) { logError('uitwijk-cred', e); return null; }
})();
// wv3893 (besluitenpagina nr 2 = C03): de al versleutelde uitwijksleutels (bundel, identiteit, herstelsleutel health-pod, n8n-export) van de
// R230 ook naar Drive en de NAS thuis (logica en waarom in uitwijk-sleutelkopie.js). Alleen de Olares-kant; staat in KLOKKEN_DIR.
const uitwijkSleutelkopie = (function () {
  const p = path.join(__dirname, 'uitwijk-sleutelkopie.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ hpBron: '/opt/data/.health-pod/backup-herstel.agekey', staatBestand: path.join(KLOKKEN_DIR, 'uitwijk-sleutelkopie.json'),
      kant: function () { try { return S.ROL_KANT; } catch (e) { return 'onbekend'; } },
      nasApparaat: function () { const n = S.stCfg().namen; return Object.keys(n).find(function (id) { return n[id] === 'ds920-thuis'; }) || null; },
      stGet: function (pad) { return S.stGet(S.stCfg(), pad); },
      boxRij: function (t) { return ovisBoxRij(t); },
      hartslag: function (h) { return appSbRpc('mk_hartslag_stempel', { p_component: 'uitwijk_sleutelkopie', p_gemeten_rijen: h.n, p_bevindingen: h.bevindingen }); },
      klok: function () { return ovisAms().klok; } });
  } catch (e) { logError('uitwijk-sleutelkopie', e); return null; }
})();
  return { herstelReferentie, sb2BerichtenAan, sb2BerichtenInfo, sb2BerichtenRonde, sb2Datumcontrole, sb2Proefloper, sb2ProefloperAan, sb2ProevenInfo, sb2Steekwoorden, sb2SteekwoordenAan, sb2SynapsenAan, sb2SynapsenRonde, sb2ZoekKlokInfo, sb2Zoekleer, uitwijkCred, uitwijkSleutelkopie, zoekOverdag, zoekOverdagVraag };
};
