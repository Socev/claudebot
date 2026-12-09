'use strict';
// server-delen/inhaal-gemiste-weekrondes.js — uit server.js geknipt (regels 25957–26044 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, SERVER_ECHT, appSbRpc, harvester, jobs, logError, managersPoortToets, nieuwsbrief, onderhoud, ovisBoxRij, path, rolPrimair, schrijfLog, uitrolWacht } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): PODKLOK_BEZIG, PODKLOK_N8N, nu, podKlokMeetN8n, podKlokN8nActief, podKlokStart, rol
// ── wv3194: inhaal gemiste weekrondes (ontwerp 01_Ontwikkeling/Inhaal gemiste weekrondes (ontwerp 16-11-2026).md, review wv3191) ──
// Elke 15 min (echte pod, primair en >= 15 min rustig, noodrem WEEKINHAAL=0): een wekelijkse n8n-ronde waarvan de schema-tick niet vuurde
// (geen executie na de tick, hartslag ouder dan de tick) binnen 36 u één keer starten via n8n-MCP execute_workflow (production).
// Vergrendeling met handmatige rondes: geen lopende/wachtende podbeurt in zijn sessie (jobs per chat_id), Harvester/Nieuwsbrief niet bezig;
// een handmatige ronde buiten de sessie legt de machinekamer eerst vast met `node weekinhaal.js markeer <workflow>`. Staat /opt/data/weekinhaal.json.
/* weekinhaal:begin */
const WEEKINHAAL_RUST_MS = 15 * 60 * 1000;
const weekinhaal = (function () {
  try {
    const W = require('./weekinhaal.js');
    return W.maak({
      n8n: W.n8nApi,
      mcpStart: function (args, ms) { return W.mcpAanroep(process.env.N8N_MCP_URL || '', process.env.N8N_MCP_TOKEN || '', args, ms); },
      hartslag: async function () {
        const d = await appSbRpc('mk_hartslag_stand', {}, 10000);
        const rijen = Array.isArray(d) ? d : [];
        const o = {}; rijen.forEach(function (r) { if (r && r.component) o[r.component] = r.laatste_ronde || null; });
        return rijen.length ? o : null;
      },
      rolOk: function () {
        if (!rolPrimair()) return false;
        return typeof S.rol.sinds_rol === 'number' && Date.now() - S.rol.sinds_rol >= WEEKINHAAL_RUST_MS;
      },
      sessieBezig: function (item) {
        if (item.ronde === 'harvester') return !!(harvester && harvester.health().bezig);
        if (item.ronde === 'nieuwsbrief') return !!(nieuwsbrief && nieuwsbrief.health().bezig);
        return Object.keys(jobs).some(function (k) { const j = jobs[k]; return j && String(j.chat_id || '') === item.sessie && (j.status === 'pending' || j.status === 'running'); });
      },
      magStarten: function () { return !uitrolWacht().wacht && !onderhoud.houdtTegen({ bron: '', gereedschap: null }); },
      poortGroen: async function (item) { const p = await managersPoortToets(item.sessie); return !!(p && p.ok); },   // wv3659
      uit: function () { return process.env.WEEKINHAAL === '0'; },
      box: function (t) { return ovisBoxRij(t); },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); },
      // wv4601: een live pod-klok voor deze workflow (schakelaar live, n8n inactief) en zijn aantoonbaar begonnen starts
      podLive: function (wid) {
        if (typeof podKlok === 'undefined' || !podKlok) return false;
        const k = require(path.join(__dirname, 'pod-klok.js')).KLOKKEN.find(function (q) { return q.id === wid; });
        return !!k && podKlok.modus()[k.klok] === 'live';
      },
      podStarts: function (wid, vanMs) {
        if (typeof podKlok === 'undefined' || !podKlok) return [];
        const k = require(path.join(__dirname, 'pod-klok.js')).KLOKKEN.find(function (q) { return q.id === wid; });
        return k ? podKlok.podStarts(k.klok, vanMs) : [];
      },
    });
  } catch (e) { logError('weekinhaal', e); return null; }
})();
/* weekinhaal:eind */
function weekinhaalInfo() {
  if (!weekinhaal) return { aan: false, module: false };
  try { return weekinhaal.health(); } catch (e) { return { fout: true }; }
}
async function weekinhaalTik() {
  if (!weekinhaal || !SERVER_ECHT) return;
  try { await weekinhaal.tik(); } catch (e) { logError('weekinhaal-tik', e); }
  try { weekinhaal.opruimen(); } catch (e) {}
}
if (weekinhaal && SERVER_ECHT) { setTimeout(function () { weekinhaalTik(); }, 240000).unref(); setInterval(function () { weekinhaalTik(); }, 15 * 60000).unref(); }
// wv4126 (C71 stap a, David Ja 25-11-2026, besluitenpagina nr 81): pod-klok in SCHADUWSTAND. Elke 20 s (echte pod, rol primair, noodrem
// POD_KLOK=0) rekent pod-klok.js op de Amsterdamse wandklok uit welke van acht n8n-klokken (Quotumalarm, Health-rapporten, Facturen-,
// Bank-, Harvester-, Nieuwsbrief-ronde, Werkvoorraad-tikker, CISO-bezorger) nu zou starten en schrijft dat in klokken/pod-klok-schaduw.jsonl.
// Start zelf NIETS. Gemiste minuten (> 3 min) worden niet ingehaald (regel 'gat'). Vergelijken: node pod-klok.js vergelijk. /health pod_klok.
/* podKlok:begin */
const podKlok = (function () {
  try {
    const K = require(path.join(__dirname, 'pod-klok.js'));
    return K.maak({ staatPad: path.join(KLOKKEN_DIR, 'pod-klok.json'), logPad: path.join(KLOKKEN_DIR, 'pod-klok-schaduw.jsonl'),
      modusPad: path.join(KLOKKEN_DIR, 'pod-klok-modus.json'),   // wv4601: schakelaar per klok
      n8nActief: function (k) { return S.podKlokN8nActief(k.id); },
      start: function (klok, tickMs) { return S.podKlokStart(klok, tickMs); },
      uit: function () { if (process.env.POD_KLOK === '0') return true; try { return !rolPrimair(); } catch (e) { return true; } },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); } });
  } catch (e) { logError('pod-klok', e); return null; }
})();
function podKlokInfo() {
  if (!podKlok) return { aan: false, module: false };
  try {
    const n8n = {}; Object.keys(S.PODKLOK_N8N).forEach(function (id) { n8n[id] = { actief: S.PODKLOK_N8N[id].actief, gemeten: new Date(S.PODKLOK_N8N[id].op).toISOString() }; });
    return Object.assign(podKlok.health(), { n8n_actief: n8n, bezig: Object.assign({}, S.PODKLOK_BEZIG) });   // wv4601
  } catch (e) { return { fout: true }; }
}
if (podKlok && SERVER_ECHT === true) {
  setTimeout(function () { podKlok.tik(); }, 30000).unref();
  setInterval(function () { podKlok.tik(); }, 20000).unref();
  setInterval(function () { podKlok.opruimen(); }, 6 * 3600000).unref();
  setTimeout(function () { S.podKlokMeetN8n(); }, 5000).unref();
  setInterval(function () { S.podKlokMeetN8n(); }, 2 * 60000).unref();
}
  return { podKlok, podKlokInfo, weekinhaal, weekinhaalInfo };
};
