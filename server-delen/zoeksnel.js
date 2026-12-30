'use strict';
// server-delen/zoeksnel.js — uit server.js geknipt (regels 36580–37174 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, APP_KANALEN, APP_ZOEK_ALLE, APP_ZOEK_TERM_MAX, APP_ZOEK_TERM_MIN, OVIS_MOD, PORT, SECRET, SERVER_ECHT, VAULT, appBsnMasker, appEenRegel, appGevoelig, appLeesStreng, appLogSchrijf, appOntmasker, appRolOk, appSbRpc, appSchrijfJson, appSleutelMasker, appStaat, appStuur, appTeller, appTijdKort, appUitvoer, appVouw, appVraagKnoppen, appWeiger, appZoekKanaal, autoGrondwet, facturenOpen, fs, harvesterClaude, http, jobs, logError, pakjes, pakjesOnderwerpen, path, schrijfLog, uitrolWacht, vaultzoek, velden, zoekOverdag, zoekOverdagVraag } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bankKind, besluitenlijstMaak, nu, snelVoorZoek
// ── Zoek snel (wv1252, 24/25-10-2026; ontwerp "01_Ontwikkeling/Snelle feitvragen - ontwerp (24-10-2026).md" § 7, Fable vooraf § 7.7) ──
// David (24-10 23:41): een "Zoek snel"-veld achter het OVIS-logo, Sonnet zonder skills, alleen in de Brain, antwoord kopieerbaar. Logica in
// zoek-snel.js (zoeken via een geopende map, masker, één Sonnet-aanroep zonder tools, natoets). Hier alleen de koppeling:
// - POST /app/zoek-snel {tekst, zoek_id} na de app-poort (vingerafdruk). Niet in APP_SLOT_VRIJ: op een vaste plek onder het invoerslot,
//   met het BSN-masker op de vraag (veld tekst) en in zoek-snel.js alleen 10_Zakelijk zonder personeel, uitvoer gemaskeerd (Fable #3).
// - schakelaar ZOEK_SNEL_SCHAKELAAR {aan: true}; ontbreekt of onleesbaar = uit (podconventie, Fable #9). Grens 60 per uur, één tegelijk per
//   apparaat; dezelfde zoek_id binnen 10 min = hetzelfde antwoord (geen tweede aanroep).
// - geschiedenis: één regel in het app-log hoofd.jsonl (soort zoek, job_id = zoek_id), zodat het gesprek, de duimpjes en het gesprek-zoeken
//   hem kennen. NIET in chat_log: de Poortwachter paart daar Davids laatste rij met Socevs rij ervóór (Fable vooraf #6; ontwerp § 1 #1).
// - Socev weet het via een systeemregel achteraan de eerstvolgende getypte hoofdbeurt in de app (lijst op schijf, hooguit 5, tot de
//   nachtreset van 03:00; tekst door appEenRegel: geen haken of markeringen uit een vaultpagina in Socevs sessie, Fable #2 en #8).
// - api.log ziet alleen uitkomst en duur, nooit vraag of antwoord.
// Ontbreekt zoek-snel.js in de release (terugrol), dan 404 op de route en zoek_snel.aan=false in /health.
// wv1788 (drie lagen, waarom in zoek-snel.js): laag 1 = RPC public.sb_zoek_identifier (service_role, time-out 1,5 s); laag 2 = de tekstindex
// van socev-scripts (python3 -I zoekindex.py zoek, index in scripts-staat/sb2-zoekindex, 's nachts gebouwd door de klok sb2-zoekindex). Na
// het antwoord één rij secondbrain.query_run via public.sb_query_run_zet (fire-and-forget; een fout breekt het antwoord nooit): de vraagtekst
// alleen als de patiëntmarker (intake/patientpoort.js) niets ziet, altijd vraag_sha = sha256(zout ‖ vraag) met een eigen zout op de pod
// (scripts-staat/sb2-zoek/zout, eenmalig 32 willekeurige bytes, 0600; geen kluissleutel). Buiten de echte pod alleen via env (toetsen).
const ZOEK_SNEL_INDEX_DB = process.env.ZOEK_SNEL_INDEX_DB || (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT ? '/opt/data/scripts-staat/sb2-zoekindex/index.sqlite' : null);
const ZOEK_SNEL_INDEX_SCRIPT = process.env.ZOEK_SNEL_INDEX_SCRIPT || '/opt/data/scripts/huidig/packages/sb2/src/socev_sb2/zoekindex.py';
const ZOEK_SNEL_ZOUT = process.env.ZOEK_SNEL_ZOUT || (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT ? '/opt/data/scripts-staat/sb2-zoek/zout' : null);
const ZOEK_SNEL_STEMPEL = process.env.ZOEK_SNEL_STEMPEL || (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT ? '/opt/data/scripts-staat/sb2-zoek/feitenlijst.gevuld' : null);
const ZOEK_SNEL_RPC_MS = 1500;
async function zoekSnelRpc(fn, body, ms) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, ''), key = process.env.SUPABASE_SERVICE_ROLE || '';
  if (!url || !key) throw new Error('supabase-omgeving ontbreekt');
  const r = await fetch(url + '/rest/v1/rpc/' + fn, { method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(ms) });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('rpc ' + fn + ' http ' + r.status); }
  return r.json();
}
// Het zout: eenmalig aangemaakt (eerst een eigen tijdelijk bestand 0600 vol schrijven, dan link naar de vaste naam: nooit een half zout;
// diffreview KAN 9), map 0700; daarna alleen gelezen. Onleesbaar of te kort = geen query_run (nooit een kale sha) en één logregel.
function zoekSnelZout() {
  if (!ZOEK_SNEL_ZOUT) return null;
  const lees = function () {
    const b = fs.readFileSync(ZOEK_SNEL_ZOUT);
    if (b.length < 32) { logError('zoek-snel-zout', new Error('zout te kort (' + b.length + ' bytes)')); return null; }
    return b;
  };
  try { return lees(); } catch (e) { if (e.code !== 'ENOENT') { logError('zoek-snel-zout', e); return null; } }
  const tmp = ZOEK_SNEL_ZOUT + '.' + process.pid + '.' + require('crypto').randomBytes(4).toString('hex');
  try {
    fs.mkdirSync(path.dirname(ZOEK_SNEL_ZOUT), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeSync(fd, require('crypto').randomBytes(32)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(tmp, ZOEK_SNEL_ZOUT); } catch (e) { if (e.code !== 'EEXIST') throw e; }   // EEXIST: een ander was eerst; dat zout geldt
    return lees();
  } catch (e) { logError('zoek-snel-zout', e); return null; }
  finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
let zoekSnelMarker;
// Aanspreekvorm of patiëntwoord in de vraag = alleen de sha (de marker ziet een naam zonder datum of medisch woord niet; diffreview ZOU 6)
const ZOEK_SNEL_PERSOON = /(^|[^\p{L}])(mw|mevr|mevrouw|dhr|de heer|meneer|mr|patiënt(e|en)?|patient(e|en)?|pati[eë]nt|cliënt(e|en)?|client(e|en)?|pt)([^\p{L}]|$)/iu;
function zoekSnelPatientVrij(vraag) {
  if (ZOEK_SNEL_PERSOON.test(vraag)) return false;
  try {
    if (zoekSnelMarker === undefined) zoekSnelMarker = require(path.join(__dirname, 'intake', 'patientpoort.js'));
    const b = zoekSnelMarker.beoordeel({ teksten: [vraag] }, { eigen: zoekSnelMarker.maakEigen(null, {}) });
    return !!b && Array.isArray(b.soorten) && b.soorten.length === 0;
  } catch (e) { logError('zoek-snel-marker', e); zoekSnelMarker = null; return false; }
}
function zoekSnelQueryRun(r) {
  try {
    if (!zoekSnel || typeof zoekSnel.queryRunVan !== 'function') return;
    const zout = zoekSnelZout();
    if (!zout) return;
    const sha = require('crypto').createHash('sha256').update(zout).update(Buffer.from(String(r.vraag || ''), 'utf8')).digest('hex');
    const p = zoekSnel.queryRunVan(r, { sha: sha, metVraag: zoekSnelPatientVrij(String(r.vraag || '')) });
    if (!p) return;
    zoekSnelRpc('sb_query_run_zet', { p: p }, 8000).catch(function (e) { logError('zoek-snel-query-run', e); });
  } catch (e) { logError('zoek-snel-query-run', e); }
}
function zoekSnelIndexLeeftijdU() {
  if (!ZOEK_SNEL_INDEX_DB) return null;
  try { return Math.floor((Date.now() - fs.statSync(ZOEK_SNEL_INDEX_DB).mtimeMs) / 3600000); } catch (e) { return null; }
}
const ZOEK_SNEL_SCHAKELAAR = process.env.ZOEK_SNEL_SCHAKELAAR || '/opt/data/zoek-snel.json';
const ZOEK_SNEL_REGELS = path.join(APP_DATA, 'zoek-snel-regels.json');
const ZOEK_SNEL_PER_UUR = 60, ZOEK_SNEL_HERHAAL_MS = 10 * 60000, ZOEK_SNEL_REGELS_MAX = 5, ZOEK_SNEL_MODEL_MS = 20000, ZOEK_SNEL_MAX = 200;   // wv1289: 12 → 20 s (blokcontext: een lijstvraag kost Sonnet gemeten 5–11 s)
const zoekSnel = (function () {
  const p = path.join(__dirname, 'zoek-snel.js');
  if (!fs.existsSync(p)) return null;
  try {
    const m = require(p);
    const z = m.maak({ vault: VAULT, fout: logError, bsnMasker: function (t) { return appBsnMasker(t); },
      claude: function (systeem, prompt, schema) { return harvesterClaude(systeem, prompt, schema, { timeoutMs: ZOEK_SNEL_MODEL_MS }); },
      feiten: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE
        ? function (vraag) { return zoekSnelRpc('sb_zoek_identifier', { p_vraag: vraag, p_max: 20, p_vast: false }, ZOEK_SNEL_RPC_MS); } : null,
      index: ZOEK_SNEL_INDEX_DB ? { cmd: process.env.ZOEK_SNEL_INDEX_CMD || 'python3', args: process.env.ZOEK_SNEL_INDEX_CMD ? [ZOEK_SNEL_INDEX_SCRIPT] : ['-I', ZOEK_SNEL_INDEX_SCRIPT],
        db: ZOEK_SNEL_INDEX_DB } : null,
      // wv3733 (nr 354 = 3C54): Contacten (Google-spiegel; secret uit het leesluik, zoals de skill contacten-opzoeken) en de agenda-tijdlijn
      // (zoals Apps › Calendar), beide service_role met dezelfde time-out als laag 1; (nr 338 = 3C38): "Mogelijk hier" via de eigen
      // betekenis-index (vaultzoek.js, alleen lezen)
      besluiten: function (kern) {   // wv5402: besluiten uit vergaderverslagen (besluitenlijst.js), rechtstreeks uit de lijsten in de vault
        const m = typeof S.besluitenlijstMaak === 'function' ? S.besluitenlijstMaak() : null;
        if (!m) throw new Error('besluitenlijst ontbreekt');
        return m.zoek(kern);
      },
      contacten: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE && process.env.SUPABASE_RPC_CONTACTEN
        ? function (q, limiet) { return zoekSnelRpc('sb_contacten_zoek', { p: { secret: process.env.SUPABASE_RPC_CONTACTEN, q: q, limiet: limiet } }, ZOEK_SNEL_RPC_MS); } : null,
      agenda: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE
        ? function (van, tot, voorWie) { return zoekSnelRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot, p_voor_wie: voorWie }, ZOEK_SNEL_RPC_MS); } : null,
      betekenis: function (vraag) {
        if (typeof vaultzoek === 'undefined' || !vaultzoek) return Promise.reject(new Error('vaultzoek ontbreekt'));
        return vaultzoek.rauw(vraag, 15);
      },
      feitenStempel: ZOEK_SNEL_STEMPEL,
      // wv3743 (nr 472 = 3C172): laag 0 = wat David koos en op de Zoek snel-kaart bevestigde (zoek-snel-leer.js; anker nagekeken in zoek-snel.js)
      geleerd: function (vraag) { return zoekSnelLeer ? zoekSnelLeer.geleerd(vraag) : null; },
      geleerdWeg: function (id) { if (zoekSnelLeer) zoekSnelLeer.weg(id); },
      verouderd: function (laag) { if (typeof zoekOverdagVraag === 'function') zoekOverdagVraag(laag); } });   // wv3734: index en feitenlijst meteen opnieuw (begrensd)
    z.queryRunVan = m.queryRunVan;
    return z;
  } catch (e) { logError('zoek-snel', e); return null; }
})();
// wv3743 (besluitenpagina nr 472 = 3C172, David Ja 21-11 13:20): Zoek snel leert van wat David kopieert. Logica en waarom in zoek-snel-leer.js;
// ontwerp + Codex-review (r1/r2 NO-GO verwerkt, r3 GO): mk-scripts/wv3743/ontwerp.md. Hier de koppeling: POST /app/zoek-snel/gekozen (de tik
// op een waarde-chip; de pod neemt vraag, waarde en bron uit zijn EIGEN antwoord van die zoek_id), de weekkaart in de OVIS-kaartenronde
// (02:31, naast de feitkaart) en de knop op die kaart (appVoorJouKnop). Opslag alleen op de pod (APP_DATA/zoek-snel-geleerd.json, 0600);
// api.log en /health alleen aantallen. Ontbreekt zoek-snel-leer.js in de release, dan 404 op de route en geen laag 0.
const ZOEK_SNEL_GELEERD = process.env.ZOEK_SNEL_GELEERD || path.join(APP_DATA, 'zoek-snel-geleerd.json');
const zoekSnelLeer = (function () {
  const p = path.join(__dirname, 'zoek-snel-leer.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ bestand: ZOEK_SNEL_GELEERD, fout: logError,
      eruitUit: function (t, n) { return typeof OVIS_MOD !== 'undefined' && OVIS_MOD && typeof OVIS_MOD.eruitUit === 'function' ? OVIS_MOD.eruitUit(t, n) : null; } });
  } catch (e) { logError('zoek-snel-leer', e); return null; }
})();
async function appZoekSnelGekozen(req, res, a, d) {
  if (!zoekSnel || !zoekSnelLeer || typeof zoekSnel.bronAnker !== 'function') return appWeiger(res, 404, 'Zoek snel leert niet in deze versie van de pod', 'zoek-snel gekozen ontbreekt');
  if (!zoekSnelAan()) { res._app.reden = 'zoek-snel uit'; return appStuur(res, 409, { ok: false, uit: true, fout: 'Zoek snel staat uit' }); }
  const id = String(d.zoek_id || '');
  if (!APP_JOB_RE.test(id)) return appWeiger(res, 400, 'zoek_id ontbreekt', 'zoek-snel gekozen id');
  const i = Number(d.i);
  if (!Number.isInteger(i) || i < 0 || i > 19) return appWeiger(res, 400, 'waarde ontbreekt', 'zoek-snel gekozen i');
  if (!appTeller('zoek-snel-gekozen', 2 * ZOEK_SNEL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens zoek-snel gekozen');
  const e = appStaat.zoekSnel && appStaat.zoekSnel.ids[id];
  if (!e || e.apparaat !== a.id || Date.now() - e.t > ZOEK_SNEL_HERHAAL_MS) { res._app.reden = 'zoek-snel gekozen onbekend'; return appStuur(res, 200, { ok: true, geleerd: false, reden: 'onbekend' }); }
  let r = null;
  try { r = await e.p; } catch (err) { r = null; }
  const j = r && r.j, w = j && Array.isArray(j.waarden) ? j.waarden[i] : null;
  if (!j || !j.ok || j.soort !== 'antwoord' || !w || typeof w.waarde !== 'string') { res._app.reden = 'zoek-snel gekozen geen waarde'; return appStuur(res, 200, { ok: true, geleerd: false, reden: 'geen waarde' }); }
  let pad = null, anker = null;
  for (const b of (Array.isArray(j.bronnen) ? j.bronnen : [])) {
    if (!b || typeof b.pad !== 'string' || b.link || b.app) continue;
    const an = zoekSnel.bronAnker(b.pad, w.waarde);
    if (an) { pad = b.pad; anker = an; break; }
  }
  let u;
  if (!anker) u = { ok: false, reden: 'niet op de bronpagina' };
  else {
    try { u = zoekSnelLeer.gekozen({ vraag: e.vraag, waarde: w.waarde, label: w.label, pad: pad, laag: j.laag, soort: j.soort, anker: anker }); }
    catch (err) { logError('zoek-snel-leer', err); return appStuur(res, 500, { ok: false, fout: 'fout op de pod' }); }
  }
  res._app.reden = 'zoek-snel gekozen ' + (u.ok ? u.status : u.reden);
  return appStuur(res, 200, { ok: true, geleerd: !!u.ok, reden: u.ok ? undefined : u.reden });
}
// wv3821 (besluitenpagina nr 472 = 3C172 deel 2): "Zoek het uit" bij een misser. Logica en waarom in zoek-snel-uitzoek.js; ontwerp + Codex-review
// (r1–r9 verwerkt; de privacy-MOET r8/r10 afgewezen: afspraak David "nooit filteren"): mk-scripts/wv3821/ontwerp.md. Hier de koppeling:
// POST /app/zoek-snel/uitzoeken {zoek_id} (de vraag uit het eigen geheugen van die zoek_id, alleen na soort geen), de start via POST /agent op
// deze pod (vast label, Sonnet, smal, intern_stil + intern_ref), de stille afloop (processAgent/wees → zoekUitAfloop) en de knop op de kaart.
// Opslag alleen op de pod (APP_DATA/zoek-snel-uitzoek.json, 0600); api.log en /health alleen standen, aantallen en kosten.
const ZOEK_SNEL_UITZOEK = process.env.ZOEK_SNEL_UITZOEK || path.join(APP_DATA, 'zoek-snel-uitzoek.json');
const ZOEK_UIT_LABEL = 'socev: Zoek het uit', ZOEK_UIT_MODEL = process.env.ZOEK_UIT_MODEL || 'claude-sonnet-5-6', ZOEK_UIT_PER_UUR = 20;
const zoekSnelUitzoek = (function () {
  const p = path.join(__dirname, 'zoek-snel-uitzoek.js');
  if (!fs.existsSync(p) || !zoekSnel || !zoekSnelLeer || typeof zoekSnel.bronAnker !== 'function') return null;
  try {
    return require(p).maak({ bestand: ZOEK_SNEL_UITZOEK, fout: logError,
      vraagSleutel: function (v) { return zoekSnelLeer.vraagSleutel(v); },
      bronAnker: function (pad, w) { return zoekSnel.bronAnker(pad, w); },
      ankerKlopt: function (pad, w) { return zoekSnel.ankerKlopt(pad, w); },
      grondwet: function () { return typeof autoGrondwet === 'function' ? autoGrondwet() : null; },
      uitrolWacht: function () { try { return !!uitrolWacht().wacht; } catch (e) { return true; } },
      leer: zoekSnelLeer,
      startAgent: function (prompt, ref) {
        return new Promise(function (klaar) {
          const body = JSON.stringify({ secret: SECRET, prompt: prompt, label: ZOEK_UIT_LABEL, model: ZOEK_UIT_MODEL, effort: 'medium', max_minuten: 10,
            intern_stil: 'zoek-snel-uitzoek', intern_ref: ref });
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
      },
      zetKaart: async function (k) {
        const m = function (t) { return appSleutelMasker(String(t)); };   // alleen het sleutelmasker; nooit een persoons- of BSN-masker (David)
        const p2 = Object.assign({}, k, { titel: m(k.titel), waarom: m(k.waarom), stappen: (k.stappen || []).map(m) });
        const r = await appSbRpc('mk_voor_jou_zet', { p: p2 });
        appStaat.vjCache = null;
        return r;
      } });
  } catch (e) { logError('zoek-snel-uitzoek', e); return null; }
})();
// Afloop van een zoektocht (processAgent en de wees-afloop), vóór de jobmap wordt opgeruimd. Leest zoek-uit.json (jobmap, desnoods OUTDIR),
// leegt OUTDIR (niets naar app-bestanden) en laat de module de kaart zetten. Gooit nooit; zonder module alleen een logregel (nooit n8n).
function zoekUitAfloop(jobId, entry, r, base) {
  let inhoud = null;
  for (const f of [path.join(base, 'zoek-uit.json'), path.join(base, 'out', 'zoek-uit.json')]) {
    try { const st = fs.lstatSync(f); if (st.isFile() && st.size <= 20000) { inhoud = fs.readFileSync(f, 'utf8'); break; } } catch (e) {}
  }
  try { fs.rmSync(path.join(base, 'out'), { recursive: true, force: true }); fs.mkdirSync(path.join(base, 'out'), { recursive: true }); } catch (e) {}
  let m = null;
  try { m = zoekSnelUitzoek; } catch (e) { m = null; }   // vroeg in het laden (wees-ronde) kan de const nog niet bestaan
  const ref = entry && entry.intern_ref;
  if (!m) { logError('zoek-snel-uitzoek', new Error('afloop zonder module (job ' + jobId + ')')); return; }
  const ms = entry && entry.started ? Date.now() - entry.started : null;
  m.afloop(ref, { ok: !!(r && r.ok), inhoud: inhoud, verbruik: r && r.verbruik || null, ms: ms, job_id: jobId }).then(function (u) {
    schrijfLog(S.nu() + ' zoek-snel-uitzoek afloop ' + velden({ job: jobId, kaart: u.kaart ? 1 : 0, soort: u.soort || u.reden, waarden: u.waarden, weg: u.weg, mislukt: u.mislukt ? 1 : 0,
      usd: u.kosten && u.kosten.usd, s: u.kosten && u.kosten.ms ? Math.round(u.kosten.ms / 1000) : undefined }));
  }, function (e) { logError('zoek-snel-uitzoek', e); });
}
async function appZoekSnelUitzoeken(req, res, a, d) {
  if (!zoekSnel || !zoekSnelUitzoek) return appWeiger(res, 404, 'Zoek het uit zit niet in deze versie van de pod', 'zoek-snel uitzoeken ontbreekt');
  if (!zoekSnelAan()) { res._app.reden = 'zoek-snel uit'; return appStuur(res, 409, { ok: false, uit: true, fout: 'Zoek snel staat uit' }); }
  let sch = null;
  try { sch = JSON.parse(fs.readFileSync(ZOEK_SNEL_SCHAKELAAR, 'utf8')); } catch (e) { sch = null; }
  if (sch && sch.uit_uitzoeken === true) { res._app.reden = 'zoek-snel uitzoeken uit'; return appStuur(res, 200, { ok: true, stand: 'uit' }); }
  const id = String(d.zoek_id || '');
  if (!APP_JOB_RE.test(id)) return appWeiger(res, 400, 'zoek_id ontbreekt', 'zoek-snel uitzoeken id');
  if (!appTeller('zoek-snel-uitzoeken', ZOEK_UIT_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens zoek-snel uitzoeken');
  const e = appStaat.zoekSnel && appStaat.zoekSnel.ids[id];
  if (!e || e.apparaat !== a.id || Date.now() - e.t > ZOEK_SNEL_HERHAAL_MS) { res._app.reden = 'zoek-snel uitzoeken onbekend'; return appStuur(res, 200, { ok: true, stand: 'onbekend' }); }
  let r = null;
  try { r = await e.p; } catch (err) { r = null; }
  if (!r || !r.j || !r.j.ok || r.j.soort !== 'geen') { res._app.reden = 'zoek-snel uitzoeken geen misser'; return appStuur(res, 200, { ok: true, stand: 'geen-misser' }); }
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
  let u;
  try { u = await zoekSnelUitzoek.start(e.vraag); }
  catch (err) { logError('zoek-snel-uitzoek', err); return appStuur(res, 500, { ok: false, fout: 'fout op de pod' }); }
  res._app.reden = 'zoek-snel uitzoeken ' + u.stand;
  return appStuur(res, 200, { ok: true, stand: u.stand });
}
// De weekkaart (OVIS-kaartenronde 02:31). Eén per ISO-week, alleen als er iets te leren viel; status uit Voor jou voor een kaart die nog open staat.
async function zoekSnelLeerKaart() {
  if (!zoekSnelLeer) return null;
  const lijst = await appSbRpc('mk_voor_jou_lijst', { p_alles: true });
  const status = {};
  ((lijst && lijst.punten) || []).forEach(function (x) { status[x.sleutel] = x.status; });
  const k = zoekSnelLeer.kaart(status);
  if (!k.kaart) return { reden: k.reden };
  const r = await appSbRpc('mk_voor_jou_zet', { p: k.kaart });
  appStaat.vjCache = null;
  if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet');
  zoekSnelLeer.kaartGezet(k.bevries);
  schrijfLog(S.nu() + ' zoek-snel-leer kaart ' + velden({ sleutel: k.bevries.sleutel, stappen: k.bevries.stappen.length }));
  return { gezet: k.bevries.sleutel, stappen: k.bevries.stappen.length };
}
function zoekSnelAan() {
  try { const j = JSON.parse(fs.readFileSync(ZOEK_SNEL_SCHAKELAAR, 'utf8')); return !!(j && j.aan === true); } catch (e) { return false; }
}
function zoekSnelInfo() {
  const l = appStaat.zoekSnelLaatst || null;
  return { aan: !!zoekSnel && zoekSnelAan(), module: !!zoekSnel, schakelaar: zoekSnelAan(), laatste: l ? { t: l.t, uitkomst: l.uitkomst, ms: l.ms, laag: l.laag || null } : null,
    index_leeftijd_u: zoekSnelIndexLeeftijdU(),   // wv1788: laag van de laatste vraag en leeftijd van de tekstindex (geen inhoud)
    overdag: typeof zoekOverdag !== 'undefined' ? { aan: zoekOverdag.aan, loopt: zoekOverdag.loopt, laatste: zoekOverdag.laatste } : undefined,   // wv3734
    leer: zoekSnelLeer ? zoekSnelLeer.info() : undefined,   // wv3743: alleen aantallen
    uitzoek: typeof zoekSnelUitzoek !== 'undefined' && zoekSnelUitzoek ? zoekSnelUitzoek.info() : undefined };   // wv3821: standen, aantallen, kosten vandaag
}
// wv1788: per laag alleen getallen, booleans en korte standen (geen soorten-, reden- of inhoudstekst) voor het app-log.
function zoekSnelLagenTelling(l) {
  if (!l || typeof l !== 'object') return undefined;
  const uit = {};
  Object.keys(l).forEach(function (k) {
    const v = l[k];
    if (!v || typeof v !== 'object') return;
    const t = {};
    Object.keys(v).forEach(function (x) {
      const w = v[x];
      if (typeof w === 'number' || typeof w === 'boolean') t[x] = w;
      else if (x === 'stand' && typeof w === 'string') t[x] = w.slice(0, 12);
    });
    uit[k] = t;
  });
  return uit;
}
// Tekst voor de geschiedenis van het gesprek (de app toont daar markdown): het feit, de waarden en de bron.
function zoekSnelTekst(r) {
  const bron = (r.bronnen || []).map(function (b) { return b.naam + (b.updated ? ' (bijgewerkt ' + b.updated + ')' : ''); }).join(' · ');
  if (r.soort === 'antwoord') {
    return r.tekst + (r.waarden.length ? '\n\n' + r.waarden.map(function (w) { return '- ' + (w.label ? w.label + ': ' : '') + '`' + String(w.waarde).replace(/`/g, "'") + '`'; }).join('\n') : '') +
      (bron ? '\n\nBron: ' + bron : '');
  }
  const mg = (r.mogelijk || []).map(function (m) { return m.naam; }).join(' · ');   // wv3733 (3C38)
  return (r.melding || 'Niet gevonden.') + (r.tekst ? ' ' + r.tekst : '') + (bron ? '\n\nKijk zelf: ' + bron : '') + (mg ? '\n\nMogelijk hier: ' + mg : '');
}
// Geldig tot de eerstvolgende 03:00 Nederlandse tijd (de nachtreset van de hoofdsessie).
function zoekSnelTot(t) {
  try {
    const nl = new Date(new Date(t).toLocaleString('en-US', { timeZone: 'Europe/Amsterdam' }));
    const doel = new Date(nl.getTime()); doel.setHours(3, 0, 0, 0);
    if (doel <= nl) doel.setDate(doel.getDate() + 1);
    return t + (doel - nl);
  } catch (e) { return t + 12 * 3600000; }
}
function zoekSnelRegelsLees() {
  let j = null;
  try { j = appLeesStreng(ZOEK_SNEL_REGELS, { regels: [] }); } catch (e) { logError('zoek-snel-regels', e); return []; }
  const nu = Date.now();
  return (Array.isArray(j.regels) ? j.regels : []).filter(function (x) { return x && x.tot > nu; });
}
function zoekSnelRegelZet(r) {
  try {
    const kort = r.soort === 'antwoord' ? r.tekst : (r.melding || '') + (r.tekst ? ' ' + r.tekst : '');
    const regels = zoekSnelRegelsLees();
    regels.push({ t: Date.now(), tot: zoekSnelTot(Date.now()), uitkomst: r.soort, vraag: appEenRegel(r.vraag, 120), antwoord: appEenRegel(kort, 200),
      bron: r.bronnen && r.bronnen[0] ? appEenRegel(r.bronnen[0].pad, 120) : '' });
    appSchrijfJson(ZOEK_SNEL_REGELS, { regels: regels.slice(-ZOEK_SNEL_REGELS_MAX) });
  } catch (e) { logError('zoek-snel-regels', e); }
}
// Bij de start van een getypte hoofdbeurt (bijStart): de regels als staart van de prompt, en de lijst leeg.
function zoekSnelStaart() {
  const regels = zoekSnelRegelsLees();
  if (!regels.length) return '';
  try { appSchrijfJson(ZOEK_SNEL_REGELS, { regels: [] }); } catch (e) { logError('zoek-snel-regels', e); }
  return regels.map(function (x) {
    return '\n[Systeem: om ' + appTijdKort(x.t) + ' zocht David zelf via Zoek snel (OVIS-logo in de app) "' + x.vraag + '" en kreeg: "' + x.antwoord + '"' +
      (x.bron ? ' (bron ' + x.bron + ')' : '') + '. Dat staat ook in de geschiedenis van dit gesprek.]';
  }).join('');
}
// ── wv4199 (besluitenpagina nr 461 = 3C161 stap 1, David Ja met vingerafdruk 25-11-2026 22:23): de voorpost ──
// Elk getypt bericht in het gesprek met Socev (hoofdkanaal, zonder bijlage en zonder "Antwoord hierop") krijgt binnen een paar seconden een
// eerste reactie: het feit uit Zoek snel (met bron), één regel "dit ga ik doen", of meteen een wedervraag met knoppen. Logica en waarom in
// voorpost.js; ontwerp + Codex-ontwerpreview: /opt/data/mk-scripts/wv4199/. Hier de koppeling:
// - appBeurt legt het job-id vooraf vast en start voorpostStart (Haiku via harvesterClaude ZONDER --json-schema: geen tools, geen MCP, geen
//   sessie, lege werkmap; plus Zoek snel als het bericht op een vraag lijkt);
// - bijStart (voorpostBijStart) wacht hooguit VOORPOST.WACHT_MS na ontvangst: plan/feit → systeemregel voor de grondige (die zegt het als het
//   niet klopt); een niet-gevoelige wedervraag → j.app.voorpostParkeer: de grondige start niet, de vraag (vorm wv4179) is het antwoord;
// - /app/uitslag geeft voorpost zolang de beurt loopt (nooit een vraag: die is geparkeerd of verborgen); het app-log bewaart hem bij de beurt;
// - appKnop zet bij een tik op de geparkeerde vraag Davids bericht erbij (VOORPOST.knopRegel).
// Uit: bestand /opt/data/voorpost-uit (geen herstart). /health.voorpost: alleen tellingen, duur en kosten.
const VOORPOST_UIT = process.env.VOORPOST_UIT || '/opt/data/voorpost-uit';
const VOORPOST = (function () {
  const p = path.join(__dirname, 'voorpost.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('voorpost', e); return null; }
})();
const voorpostMod = VOORPOST ? VOORPOST.maak({
  claude: function (systeem, prompt, schema, o) { return harvesterClaude(systeem, prompt, null, o); },
  zoek: function (v) { return zoekSnel.zoek(v, {}); } }) : null;
const voorpostH = {};   // job-id → { t, h } (een uur; voor /app/uitslag en het app-log)
const voorpostTel = { n: 0, soort: {}, overgeslagen: {}, context: {}, geparkeerd: 0, verborgen: 0, aan_grondige: 0, ms: [], eerste_ms: [], kosten: 0, fout: 0 };   // wv4338: context per soort (citaat/over/bestanden/vast)
function voorpostAan() { return !!voorpostMod && !fs.existsSync(VOORPOST_UIT); }
function voorpostInfo() {
  const med = function (a) { if (!a.length) return null; const b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.floor(b.length / 2)]; };
  return { aan: voorpostAan(), n: voorpostTel.n, soort: voorpostTel.soort, overgeslagen: voorpostTel.overgeslagen, context: voorpostTel.context, geparkeerd: voorpostTel.geparkeerd,
    verborgen: voorpostTel.verborgen, aan_grondige: voorpostTel.aan_grondige, fout: voorpostTel.fout, mediaan_ms: med(voorpostTel.ms),
    mediaan_eerste_ms: med(voorpostTel.eerste_ms), kosten_som: Math.round(voorpostTel.kosten * 10000) / 10000 };
}
async function voorpostStart(jobId, tekst, o) {
  try {
    if (!voorpostAan()) return null;
    const mag = VOORPOST.magVoorpost(tekst, o);
    if (!mag.ok) { voorpostTel.overgeslagen[mag.reden] = (voorpostTel.overgeslagen[mag.reden] || 0) + 1; return null; }
    const nu = Date.now();
    Object.keys(voorpostH).forEach(function (k) { if (nu - voorpostH[k].t > 3600000) delete voorpostH[k]; });
    // wv4338: context (citaat, label, bestandsnamen) gemaskeerd zoals de tekst; voorpost.js zet met context Zoek snel en de wedervraag uit
    const c0 = (o && o.context) || {};
    const context = { citaat: c0.citaat ? appSleutelMasker(appOntmasker(String(c0.citaat), 'geciteerd')) : '', over: c0.over ? appSleutelMasker(String(c0.over)) : '',
      bestanden: Array.isArray(c0.bestanden) ? c0.bestanden.map(function (x) { return appSleutelMasker(String(x)); }) : [] };
    const metZoek = !(o && o.zonderZoek) && VOORPOST.lijktVraag(tekst) &&   // wv5214: de middenweg geeft het feit nu zelf, en alleen als het zeker is
      typeof zoekSnel !== 'undefined' && !!zoekSnel && typeof zoekSnelAan === 'function' && zoekSnelAan();
    // Socevs vorige antwoord (staart, voor "doe dat maar"): uit het geheugen van de pod, anders zonder. Geen bestandsleesactie op dit pad.
    let vorig = '';
    Object.keys(jobs).forEach(function (id) {
      const x = jobs[id];
      if (x.app && x.app.kanaal === 'hoofd' && x.status === 'done' && x.result && x.result.ok !== false && (!vorig || x.done_at > vorig.t)) vorig = { t: x.done_at, tekst: appUitvoer(x) };
    });
    const h = voorpostMod.start(appSleutelMasker(tekst), { vorig: vorig ? appSleutelMasker(String(vorig.tekst).slice(-600)) : '', metZoek: metZoek, context: context, vast: !!mag.vast });
    (h.meting().context || []).concat(mag.vast ? ['vast'] : []).forEach(function (k) { voorpostTel.context[k] = (voorpostTel.context[k] || 0) + 1; });
    voorpostH[jobId] = { t: nu, h: h };
    voorpostTel.n++;
    let eerste = false;
    const tik = setInterval(function () { if (!eerste && h.huidig()) { eerste = true; voorpostTel.eerste_ms.push(Date.now() - nu); if (voorpostTel.eerste_ms.length > 50) voorpostTel.eerste_ms.shift(); } }, 200);
    if (tik.unref) tik.unref();
    h.klaar.then(function (vp) {
      clearInterval(tik);
      if (!eerste && vp) { voorpostTel.eerste_ms.push(Date.now() - nu); if (voorpostTel.eerste_ms.length > 50) voorpostTel.eerste_ms.shift(); }
      const m = h.meting();
      voorpostTel.soort[m.uitkomst] = (voorpostTel.soort[m.uitkomst] || 0) + 1;
      voorpostTel.ms.push(m.ms); if (voorpostTel.ms.length > 50) voorpostTel.ms.shift();
      if (typeof m.kosten === 'number') voorpostTel.kosten += m.kosten;
      if (m.model_fout) voorpostTel.fout++;
    }, function (e) { clearInterval(tik); logError('voorpost', e); });
    return h;
  } catch (e) { logError('voorpost', e); return null; }
}
async function voorpostBijStart(jobId, vpP, ontvangen) {
  if (!vpP) return '';
  try {
    const h = await vpP;
    if (!h) return '';
    const t0 = Number(ontvangen) || Date.now();
    const vp = await h.wacht(t0 + VOORPOST.WACHT_MS);
    const j = jobs[jobId];
    if (!vp || !j || !j.app) return '';
    if (vp.soort === 'vraag') {
      // Alleen parkeren als de vraag in de app echt eigen knoppen krijgt (zelfde toetsen als appVraagRij): niet gevoelig en geldige KNOPPEN-regel.
      const pt = VOORPOST.parkeerTekst(vp);
      if (appGevoelig(vp.tekst + '\n' + vp.knoppen.join('\n')) || !appVraagKnoppen(pt)) { j.app.voorpostVerborgen = 'gevoelig of knoppen'; voorpostTel.verborgen++; return ''; }
      j.app.voorpostParkeer = { tekst: pt };
      voorpostTel.geparkeerd++;
      return '';
    }
    j.app.voorpostGezien = true;
    voorpostTel.aan_grondige++;
    // wv4338: modeltekst ontmaskerd (met citaat als context zou een "[KNOP] …" uit het citaat anders in de systeemregel kunnen belanden)
    return VOORPOST.grondigRegel(Object.assign({}, vp, { tekst: appOntmasker(vp.tekst, 'voorpost') }), Math.max(1, Math.round((Date.now() - t0) / 1000)));
  } catch (e) { logError('voorpost', e); return ''; }
}
function voorpostBronnen(vp) {
  return vp && Array.isArray(vp.bronnen) && vp.bronnen.length ? vp.bronnen.map(function (b) { return { pad: b.pad, naam: b.naam, nr: b.nr || undefined, link: b.link || undefined, app: b.app || undefined }; }) : undefined;
}
function voorpostUitslagVeld(id) {
  const e = voorpostH[id], vp = e && e.h.huidig();
  if (!vp || vp.soort === 'vraag') return {};
  return { voorpost: { soort: vp.soort, tekst: vp.tekst, bronnen: voorpostBronnen(vp) } };
}
function voorpostLogVeld(j, id) {
  const e = voorpostH[id];
  if (!e) return undefined;
  const vp = e.h.huidig(), m = e.h.meting();
  const toon = vp && vp.soort !== 'vraag';
  return { soort: vp ? vp.soort : 'niets', tekst: toon ? vp.tekst : undefined, bronnen: toon ? voorpostBronnen(vp) : undefined, geparkeerd: !!j.app.voorpostParkeer || undefined,
    aan_grondige: !!j.app.voorpostGezien || undefined, verborgen: j.app.voorpostVerborgen || undefined,
    ms: m.ms, model_ms: m.model_ms, zoek_ms: m.zoek_ms, kosten: m.kosten, tools: 0, model_fout: m.model_fout || undefined,
    context: m.context && m.context.length ? m.context : undefined, vast: m.vast };   // wv4338: welke context meeging (alleen de soort, geen inhoud)
}
async function zoekSnelVoer(a, id, vraag, toonDekking, opt) {
  const t0 = Date.now();
  let r;
  // wv5214: eerst dezelfde vaste registers als het snelle antwoord in het gesprek (alle naamgenoten, Nmbrs vóór Contacten), zodat de twee nooit iets anders zeggen
  try { r = typeof S.snelVoorZoek === 'function' ? await S.snelVoorZoek(vraag) : null; if (!r) r = await zoekSnel.zoek(vraag, {}); }
  catch (e) { logError('zoek-snel', e); r = null; }
  if (!r) r = { soort: 'fout', vraag: vraag, tekst: '', waarden: [], bronnen: [], gelezen_als: [], melding: 'Zoek snel lukte nu niet.', reden: 'uitzondering', ms: {} };
  const ms = Date.now() - t0;
  const v = r.verbruik || {};
  appStaat.zoekSnelLaatst = { t: new Date().toISOString(), uitkomst: r.soort, ms: ms, laag: r.laag || null };
  // wv3878: een misser van de keuze-microfoon in Onderweg gaat door naar een gewone Socev-beurt; dan geen zoekregel in het gesprek
  // en geen systeemregel voor Socev (anders staat de vraag er twee keer).
  const stil = !!(opt && opt.stilBijMis && r.soort !== 'antwoord');
  const gelogd = stil ? false : await appLogSchrijf('hoofd', { t: new Date().toISOString(), getypt: new Date(t0).toISOString(), job_id: id, soort: 'zoek', apparaat: a.id, tekst: vraag,
    antwoord: zoekSnelTekst(r), ok: r.soort !== 'fout', fout: r.soort === 'fout' ? String(r.reden || 'fout').slice(0, 200) : undefined, bestanden: [],
    zoek: { uitkomst: r.soort, reden: r.reden || undefined, ms: ms, zoek_ms: r.ms.zoek, model_ms: r.ms.model, account: v.account, kosten: v.kosten, tokens_uit: v.uit,
      bronnen: (r.bronnen || []).map(function (b) { return b.pad; }), weggelaten: r.weggelaten || undefined, natoets_mis: r.natoets_mis || undefined,
      dekking: r.dekking || undefined, laag: r.laag || undefined, feiten_ms: r.ms.feiten, index_ms: r.ms.index,
      register_ms: r.ms.contacten != null ? r.ms.contacten : r.ms.agenda, betekenis_ms: r.ms.betekenis, mogelijk: Array.isArray(r.mogelijk) ? r.mogelijk.length : undefined,   // wv3733
      lagen: zoekSnelLagenTelling(r.lagen) } });   // wv1289: alleen tellingen (pagina's/regels, grens), geen inhoud; wv1788: per laag idem
  if (!stil) zoekSnelRegelZet(r);
  zoekSnelQueryRun(r);   // wv1788: antwoordcontract, na het antwoord; nooit blokkerend
  // wv1818: een app die de dekkingsregel zelf apart toont (toon_dekking) krijgt tekst en melding zonder die regel ("Kopieer alles" neemt hem dan
  // niet mee); de oude app en het app-log hierboven houden hem in de tekst. dekking_regel is dan precies wat anders geplakt was (of null).
  const los = toonDekking ? (r.los || { tekst: r.tekst, melding: r.melding, dekking_regel: null }) : null;
  return { status: 200, j: { ok: true, job_id: id, soort: r.soort, tekst: los ? los.tekst : r.tekst, waarden: r.waarden, weggelaten: r.weggelaten || 0, laag: r.laag || null,
    dekking_regel: (los ? los.dekking_regel : r.dekking_regel) || null, conclusie: r.conclusie || null,   // wv3722 (3C26)
    zoekwoorden: r.soort !== 'handeling' && r.zoekwoorden || null,   // wv3722 (3C51): voor de brug naar Brain › Zoeken
    // wv3722 (3C116b): nr + regel = waar het antwoord op de bronpagina staat (de app opent de pagina daar en markeert de regel)
    bronnen: (r.bronnen || []).map(function (b) { return { pad: b.pad, naam: b.naam, updated: b.updated || null, nr: b.nr || undefined, regel: b.regel || undefined,
      // wv3733: een bron buiten de vault — Google Contacten (alleen contacts.google.com) of een App (alleen Calendar)
      link: typeof b.link === 'string' && /^https:\/\/contacts\.google\.com\/[A-Za-z0-9\/%._-]{1,200}$/.test(b.link) ? b.link : undefined,
      app: b.app === 'kalender' ? 'kalender' : undefined }; }), gelezen_als: r.gelezen_als || [],
    // wv3733 (nr 338 = 3C38): bij een misser de vijf beste plekken op betekenis (pad, naam, regel; tik = openen in Brain op die regel)
    mogelijk: Array.isArray(r.mogelijk) && r.mogelijk.length ? r.mogelijk.map(function (m) { return { pad: m.pad, naam: m.naam, kop: m.kop || undefined, nr: m.nr || undefined, regel: m.regel || '' }; }) : undefined,
    melding: (los ? los.melding : r.melding) || null, ms: ms, gelogd: gelogd } };
}
async function appZoekSnel(req, res, a, d) {
  if (!zoekSnel) return appWeiger(res, 404, 'Zoek snel zit niet in deze versie van de pod', 'zoek-snel ontbreekt');
  if (!zoekSnelAan()) { res._app.reden = 'zoek-snel uit'; return appStuur(res, 409, { ok: false, uit: true, fout: 'Zoek snel staat uit', melding: 'Zoek snel staat uit.' }); }
  const id = String(d.zoek_id || '');
  if (!APP_JOB_RE.test(id)) return appWeiger(res, 400, 'zoek_id ontbreekt', 'zoek-snel id');
  const vraag = String(d.tekst == null ? '' : d.tekst).replace(/\s+/g, ' ').trim();
  if (!vraag) return appWeiger(res, 400, 'typ een vraag', 'zoek-snel leeg');
  if (vraag.length > ZOEK_SNEL_MAX) return appWeiger(res, 413, 'vraag te lang (max ' + ZOEK_SNEL_MAX + ' tekens)', 'zoek-snel te lang');
  if (jobs[id]) return appWeiger(res, 409, 'deze zoek_id is al een beurt', 'zoek-snel id is job');   // nooit dezelfde id als een gewone beurt in het log
  const st = appStaat.zoekSnel = appStaat.zoekSnel || { ids: {}, bezig: {} };
  const nu = Date.now();
  Object.keys(st.ids).forEach(function (k) { if (nu - st.ids[k].t > ZOEK_SNEL_HERHAAL_MS) delete st.ids[k]; });
  const eerder = st.ids[id];
  if (eerder) {
    if (eerder.apparaat !== a.id) return appWeiger(res, 409, 'deze zoekvraag hoort bij een ander apparaat', 'zoek-snel id ander apparaat');
    const r = await eerder.p;
    res._app.reden = 'zoek-snel herhaling';
    return appStuur(res, r.status, Object.assign({}, r.j, { al: true }));
  }
  if (st.bezig[a.id]) return appWeiger(res, 429, 'er loopt al een zoekvraag; even geduld', 'zoek-snel bezig');
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
  if (st.ids[id] && st.ids[id].apparaat === a.id) {   // dezelfde zoek_id kwam tijdens de rolcheck binnen: hetzelfde antwoord
    const r0 = await st.ids[id].p;
    res._app.reden = 'zoek-snel herhaling';
    return appStuur(res, r0.status, Object.assign({}, r0.j, { al: true }));
  }
  if (st.bezig[a.id] || st.ids[id]) return appWeiger(res, 429, 'er loopt al een zoekvraag; even geduld', 'zoek-snel bezig');   // tweede kwam tijdens de rolcheck
  if (!appTeller('zoek-snel', ZOEK_SNEL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + ZOEK_SNEL_PER_UUR + ')', 'grens zoek-snel');
  st.bezig[a.id] = true;
  const p = zoekSnelVoer(a, id, vraag, d.toon_dekking === true).catch(function (e) { logError('zoek-snel', e); return { status: 500, j: { ok: false, fout: 'fout op de pod' } }; });
  st.ids[id] = { t: nu, apparaat: a.id, p: p, vraag: vraag };   // wv3743: vraag voor POST /app/zoek-snel/gekozen
  let r;
  try { r = await p; } finally { delete st.bezig[a.id]; }
  res._app.reden = 'zoek-snel ' + String(r.j && r.j.soort || r.status) + ' ' + String(r.j && r.j.ms || 0) + ' ms';
  return appStuur(res, r.status, r.j);
}
// wv3682 (besluitenpagina nr 340 = 3C40, David Ja 21-11 12:41): de treffers vóór het antwoord. De app stuurt deze vraag tegelijk met
// POST /app/zoek-snel; hier alleen het grep-pad (zoek-snel.js treffers(): geen model, geen app-log, geen query_run, geen Socev-regel),
// zodat de pagina's met hun beste regel binnen ± 0,3 s op het scherm staan. Zelfde poort, schakelaar en vraaggrens als Zoek snel; een eigen
// grens (2 × die van Zoek snel per uur) en hooguit één tegelijk per apparaat. api.log ziet alleen aantal en duur.
const ZOEK_SNEL_TREFFERS_PER_UUR = 2 * ZOEK_SNEL_PER_UUR;
async function appZoekSnelTreffers(req, res, a, d) {
  if (!zoekSnel || typeof zoekSnel.treffers !== 'function') return appWeiger(res, 404, 'Zoek snel zit niet in deze versie van de pod', 'zoek-snel treffers ontbreekt');
  if (!zoekSnelAan()) { res._app.reden = 'zoek-snel uit'; return appStuur(res, 409, { ok: false, uit: true, fout: 'Zoek snel staat uit', melding: 'Zoek snel staat uit.' }); }
  const vraag = String(d.tekst == null ? '' : d.tekst).replace(/\s+/g, ' ').trim();
  if (!vraag) return appWeiger(res, 400, 'typ een vraag', 'zoek-snel treffers leeg');
  if (vraag.length > ZOEK_SNEL_MAX) return appWeiger(res, 413, 'vraag te lang (max ' + ZOEK_SNEL_MAX + ' tekens)', 'zoek-snel treffers te lang');
  const st = appStaat.zoekSnelTreffers = appStaat.zoekSnelTreffers || {};
  if (st[a.id]) return appWeiger(res, 429, 'er loopt al een zoekvraag; even geduld', 'zoek-snel treffers bezig');
  if (!appTeller('zoek-snel-treffers', ZOEK_SNEL_TREFFERS_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + ZOEK_SNEL_TREFFERS_PER_UUR + ')', 'grens zoek-snel treffers');
  st[a.id] = true;
  let r;
  try { r = await zoekSnel.treffers(vraag, { max: 8 }); }
  catch (e) { logError('zoek-snel-treffers', e); r = { stand: 'fout', treffers: [], paginas: 0, ms: 0 }; }
  finally { delete st[a.id]; }
  res._app.reden = 'zoek-snel treffers ' + r.stand + ' ' + r.treffers.length + ' ' + r.ms + ' ms';
  return appStuur(res, 200, { ok: true, stand: r.stand, treffers: r.treffers.map(function (t) { return { pad: t.pad, naam: t.naam, nr: t.nr, regel: t.regel, aantal: t.aantal }; }),
    paginas: r.paginas, afgekapt: !!r.afgekapt, onleesbaar: !!r.onleesbaar, ms: r.ms,
    zoekwoorden: r.stand !== 'handeling' && typeof zoekSnel.zoekwoorden === 'function' ? zoekSnel.zoekwoorden(vraag) || null : null });   // wv3722 (3C51): brug naar Brain › Zoeken
}
// wv3742 (besluitenpagina nr 459 = 3C159, David Ja 21-11 13:20): Zoek snel als voordeur naar al Davids bronnen. De app vraagt dit tegelijk met
// de treffers en het antwoord; hier per bron alleen een lezende ingang die al bestond (logica en waarom in zoek-overal.js): Contacten en de
// agenda (dezelfde RPC's als Zoek snel), de gesprekken (appZoekKanaal, zoals het vergrootglas › Alle gesprekken), Facturen (facturen.sqlite,
// alleen SELECT, alleen op de primaire Olares-kant), de bank (bank-lezer zoek: lokale transactiedatabase, geen bankopvraag) en Pakjes
// (pakjes.lijst). Mail gaat niet vanzelf naar Gmail (Codex-ontwerpreview MOET 1): het kaartje zoekt pas op Davids tik, in App Mail.
// Een bron is uit te zetten met uit_bronnen in de schakelaar van Zoek snel (bv. {"aan": true, "uit_bronnen": ["bank"]}); hij staat dan als
// "uit" op het scherm. Zelfde poort, schakelaar en vraaggrens als Zoek snel; eigen uurgrens, één tegelijk per apparaat. api.log alleen
// tellingen per stand en de duur; niets opgeslagen.
const ZOEK_OVERAL_PER_UUR = ZOEK_SNEL_PER_UUR;
const zoekOveral = (function () {
  const p = path.join(__dirname, 'zoek-overal.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ fout: logError, masker: function (t) { return appSleutelMasker(t); }, bronnen: {
      contacten: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE && process.env.SUPABASE_RPC_CONTACTEN
        ? function (q, limiet) { return zoekSnelRpc('sb_contacten_zoek', { p: { secret: process.env.SUPABASE_RPC_CONTACTEN, q: q, limiet: limiet } }, ZOEK_SNEL_RPC_MS); } : null,
      agenda: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE
        ? function (van, tot, voorWie) { return zoekSnelRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot, p_voor_wie: voorWie }, ZOEK_SNEL_RPC_MS); } : null,
      gesprekken: async function (term) {
        const termV = appVouw(String(term).replace(/\s+/g, ' ').trim()).v;
        if (termV.length < APP_ZOEK_TERM_MIN || termV.length > APP_ZOEK_TERM_MAX) return { treffers: [], totaal: 0 };
        const ks = APP_ZOEK_ALLE.filter(function (k) { return Object.prototype.hasOwnProperty.call(APP_KANALEN, k); });
        const uit = await Promise.all(ks.map(function (k) { return appZoekKanaal(k, termV).catch(function (e) { return { fout: e }; }); }));
        if (uit.every(function (z) { return z.fout; })) throw new Error('geschiedenis niet leesbaar');
        let treffers = [], totaal = 0;
        uit.forEach(function (z, i) { if (z.fout) return; totaal += z.totaal; treffers = treffers.concat(z.treffers.map(function (t) { return Object.assign({ kanaal: ks[i] }, t); })); });
        return { treffers: treffers, totaal: totaal, kanaalNaam: { hoofd: 'Socev', machinekamer: 'Machinekamer', 'cijfer-meester': 'Cijfer-Meester', 'ovis-nza': 'OVIS NZa' } };
      },
      facturen: function (woord) {
        const fdb = typeof facturenOpen === 'function' ? facturenOpen() : null;
        if (!fdb) throw new Error('facturen niet open (geen primaire Olares-kant of database dicht)');
        const like = '%' + String(woord).toLowerCase().replace(/[\\%_]/g, function (c) { return '\\' + c; }) + '%';
        return fdb.db.prepare("SELECT f.id, f.leverancier_naam, l.naam AS lev_naam, f.nummer, f.factuurdatum, f.incl_eur, f.soort FROM factuur f " +
          "LEFT JOIN leverancier l ON l.id = f.leverancier WHERE lower(coalesce(f.leverancier_naam, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(l.naam, '')) LIKE ? ESCAPE '\\' " +
          "OR lower(coalesce(f.nummer, '')) LIKE ? ESCAPE '\\' ORDER BY f.factuurdatum DESC LIMIT 200").all(like, like, like);
      },
      bank: async function (woord) {
        const r = await S.bankKind(['zoek', '--tekst', String(woord).slice(0, 80), '--max', '200'], {}, 2500);
        return r && r.j;
      },
      pakjes: typeof pakjes !== 'undefined' && pakjes ? function () { return pakjes.lijst([], typeof pakjesOnderwerpen === 'function' ? pakjesOnderwerpen : undefined); } : null,
    } });
  } catch (e) { logError('zoek-overal', e); return null; }
})();
function zoekOveralUit() {
  try { const j = JSON.parse(fs.readFileSync(ZOEK_SNEL_SCHAKELAAR, 'utf8')); return Array.isArray(j && j.uit_bronnen) ? j.uit_bronnen.filter(function (x) { return typeof x === 'string'; }) : []; } catch (e) { return []; }
}
async function appZoekSnelOveral(req, res, a, d) {
  if (!zoekOveral) return appWeiger(res, 404, 'Zoek snel zit niet in deze versie van de pod', 'zoek-overal ontbreekt');
  if (!zoekSnelAan()) { res._app.reden = 'zoek-snel uit'; return appStuur(res, 409, { ok: false, uit: true, fout: 'Zoek snel staat uit', melding: 'Zoek snel staat uit.' }); }
  const vraag = String(d.tekst == null ? '' : d.tekst).replace(/\s+/g, ' ').trim();
  if (!vraag) return appWeiger(res, 400, 'typ een vraag', 'zoek-overal leeg');
  if (vraag.length > ZOEK_SNEL_MAX) return appWeiger(res, 413, 'vraag te lang (max ' + ZOEK_SNEL_MAX + ' tekens)', 'zoek-overal te lang');
  const st = appStaat.zoekOveral = appStaat.zoekOveral || {};
  if (st[a.id]) return appWeiger(res, 429, 'er loopt al een zoekvraag; even geduld', 'zoek-overal bezig');
  if (!appTeller('zoek-snel-overal', ZOEK_OVERAL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + ZOEK_OVERAL_PER_UUR + ')', 'grens zoek-overal');
  st[a.id] = true;
  let r;
  try { r = await zoekOveral.zoek(vraag, { uit: zoekOveralUit() }); }
  catch (e) { logError('zoek-overal', e); return appWeiger(res, 500, 'fout op de pod', 'zoek-overal fout'); }
  finally { delete st[a.id]; }
  const tel = {};
  r.bronnen.forEach(function (x) { tel[x.stand] = (tel[x.stand] || 0) + 1; });
  res._app.reden = 'zoek-overal ' + Object.keys(tel).sort().map(function (k) { return k + '=' + tel[k]; }).join(' ') + ' ' + r.ms + ' ms';
  return appStuur(res, 200, { ok: true, kern: r.kern, ms: r.ms, bronnen: r.bronnen.map(function (x) {
    return { bron: x.bron, naam: x.naam, stand: x.stand, aantal: x.aantal || undefined, ms: x.ms, kaart: x.kaart || undefined, regels: x.regels || undefined };
  }) });
}
// ── einde Zoek snel ──
  return { VOORPOST, appZoekSnel, appZoekSnelGekozen, appZoekSnelOveral, appZoekSnelTreffers, appZoekSnelUitzoeken, voorpostBijStart, voorpostInfo, voorpostLogVeld, voorpostStart, voorpostUitslagVeld, zoekSnel, zoekSnelAan, zoekSnelInfo, zoekSnelLeer, zoekSnelLeerKaart, zoekSnelRpc, zoekSnelStaart, zoekSnelTot, zoekSnelUitzoek, zoekSnelVoer, zoekUitAfloop };
};
