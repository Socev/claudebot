'use strict';
// server-delen/live-start-pod-klok.js — uit server.js geknipt (regels 26045–26146 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, PORT, SECRET, berichtIntern, fs, logError, ovisBoxRij, path, podKlok, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): PODKLOK_DOE, nu
// ── wv4601 (C71 stap a live, David Ja 5-12-2026 12:46): wat een LIVE start van een pod-klok doet. Precies de n8n-workflow van die klok:
// de pod roept zijn eigen route aan op 127.0.0.1 met het body-secret (zelfde pad, body en afhandeling als n8n, zonder Olares-voordeur),
// RPC's via appSbRpc, berichten via berichtIntern (zelfde weg als POST /bericht; bericht_route staat voor alle vijf bronnen op app).
// Fouten meldt de pod zelf: na N op rij één box-rij [pod-klok] per storing (klokken/pod-klok-fouten.json), stil tot het weer goed gaat.
// Live alleen met schakelaar live (klokken/pod-klok-modus.json) EN de n8n-workflow aantoonbaar inactief (podKlokMeetN8n, elke 2 min).
// Ontwerp: mk-scripts/wv4601/ontwerp.md.
const PODKLOK_N8N = {};          // n8n-workflow-id -> { actief, op }
const PODKLOK_BEZIG = {};        // klok -> tick-ISO van de lopende start
const PODKLOK_DREMPEL = { 'werkvoorraad-tikker': 3, 'ciso-bezorger': 2, quotumalarm: 2, 'facturen-ronde': 3 };   // wv4606: facturen 3 (bekende losse 500 door een zoekfout van het lees-luik, box #facturen-ronde-500; n8n had geen alarm)
let podKlokMeetBezig = false;
function podKlokMod() { return require(path.join(__dirname, 'pod-klok.js')); }
async function podKlokMeetN8n() {
  if (!podKlok || podKlokMeetBezig) return;
  let te = [];
  try { const g = podKlok.modus(); te = podKlokMod().KLOKKEN.filter(function (k) { return g[k.klok] === 'live'; }); } catch (e) { return; }
  if (!te.length) return;
  podKlokMeetBezig = true;
  try {
    const W = require(path.join(__dirname, 'weekinhaal.js'));
    for (const k of te) {
      try {
        const r = await W.n8nApi('GET', '/workflows/' + encodeURIComponent(k.id));
        if (r && r.status === 200 && r.json && typeof r.json.active === 'boolean') PODKLOK_N8N[k.id] = { actief: r.json.active, op: Date.now() };
      } catch (e) {}   // niet te meten: de laatst gemeten waarde blijft; nooit gemeten = onbekend = niet starten
    }
  } finally { podKlokMeetBezig = false; }
}
// Codex MOET 1 (r1): een meting telt alleen als ze NA de laatste wijziging van het modusbestand is gedaan (elke zet live/schaduw maakt
// alle oude metingen ongeldig) en hooguit 30 min oud is; anders onbekend = niet starten.
const PODKLOK_N8N_MAX_MS = 30 * 60000;
function podKlokN8nActief(id) {
  const m = PODKLOK_N8N[id];
  if (!m) return null;
  let sinds = 0;
  try { sinds = fs.statSync(path.join(KLOKKEN_DIR, 'pod-klok-modus.json')).mtimeMs; } catch (e) { sinds = 0; }
  if (m.op <= sinds || Date.now() - m.op > PODKLOK_N8N_MAX_MS) return null;
  return m.actief;
}
async function podKlokRoute(methode, pad, body, ms) {
  const opt = { method: methode, headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: AbortSignal.timeout(ms) };
  if (methode !== 'GET') opt.body = JSON.stringify(Object.assign({}, body || {}, { secret: SECRET }));
  const r = await fetch('http://127.0.0.1:' + PORT + pad, opt);
  const tekst = await r.text();
  let j = null; try { j = JSON.parse(tekst); } catch (e) {}
  return { status: r.status, j: j, tekst: tekst };
}
function podKlok2xx(r) { return !!r && r.status >= 200 && r.status < 300; }
function podKlokSlaap(ms) { return new Promise(function (k) { setTimeout(k, ms); }); }
// bericht zoals de sub "AI - Bericht aan David" bij route app (knoppen = true); mislukt → bij noodBox de tekst in de box
async function podKlokBericht(d, noodBox) {
  let r = null;
  try { r = await berichtIntern(Object.assign({ knoppen: true }, d)); } catch (e) { r = null; }
  if (r && r.status === 200 && r.j && r.j.ok === true) return true;
  schrijfLog(S.nu() + ' pod-klok bericht mislukt ' + velden({ bron: d.bron, status: r ? r.status : 0 }));
  if (noodBox) {
    const K = podKlokMod();
    ovisBoxRij('\n## [pod-klok] ' + K.nlTijd(Date.now()) + ' — bericht van ' + d.bron + ' niet in de app gekomen (wv4601)\n- status: open\n- van: pod (pod-klok)\n' +
      '- wat ik zag: berichtIntern gaf ' + (r ? r.status : 'geen antwoord') + '; kanaal ' + d.kanaal + '. Tekst:\n\n' + String(d.tekst).slice(0, 1500).replace(/^#/gm, '\\#') + '\n\n' +
      '- voorstel: tekst zo nodig zelf aan David geven (bericht.py); /bericht van de pod nakijken\n');
  }
  return false;
}
function podKlokFoutPad() { return path.join(KLOKKEN_DIR, 'pod-klok-fouten.json'); }
function podKlokAfloop(klok, tickMs, u) {
  u = u || { ok: false, fout: 'geen uitkomst' };
  try { podKlok.uitkomst(klok, tickMs, u); } catch (e) {}
  let st = {};
  try { st = JSON.parse(fs.readFileSync(podKlokFoutPad(), 'utf8')) || {}; } catch (e) { st = {}; }
  const x = st[klok] || null;
  if (u.ok) {
    if (!x) return;
    schrijfLog(S.nu() + ' pod-klok ' + klok + ' weer goed na ' + x.op_rij + ' fout(en)' + (x.gemeld ? ' (box-rij was gemeld)' : ''));
    delete st[klok];
  } else {
    const K = podKlokMod(), k = K.KLOKKEN.find(function (q) { return q.klok === klok; }) || { naam: klok, id: '?' };
    const y = x || { op_rij: 0, gemeld: false, sinds: new Date().toISOString() };
    y.op_rij++; y.laatste = String(u.fout || '?').slice(0, 200);
    schrijfLog(S.nu() + ' pod-klok ' + klok + ' fout ' + velden({ op_rij: y.op_rij, fout: y.laatste.slice(0, 120) }));
    if (!y.gemeld && y.op_rij >= (PODKLOK_DREMPEL[klok] || 1)) {
      y.gemeld = ovisBoxRij('\n## [pod-klok] ' + K.nlTijd(Date.now()) + ' — ' + k.naam + ' faalt in de pod (live-stand, wv4601)\n- status: open\n- van: pod (pod-klok)\n' +
        '- wat ik zag: ' + y.op_rij + ' keer op rij sinds ' + K.nlTijd(Date.parse(y.sinds)) + '; laatste fout: ' + y.laatste.replace(/\n/g, ' ') + '\n' +
        '- gevolg als er niets gebeurt: deze klok doet zijn werk niet (de n8n-workflow ' + k.id + ' staat uit); deze rij komt niet nog eens tot hij weer goed ging\n' +
        '- voorstel: /health pod_klok.laatste_uitkomst en het podlog (pod-klok) bekijken; terugzetten = node pod-klok.js zet ' + klok + ' schaduw, daarna de n8n-workflow heractiveren\n') === true;
    }
    st[klok] = y;
  }
  try {
    fs.mkdirSync(KLOKKEN_DIR, { recursive: true });
    const t = podKlokFoutPad() + '.tmp'; fs.writeFileSync(t, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(t, podKlokFoutPad());
  } catch (e) { logError('pod-klok-fouten', e); }
}
async function podKlokStart(klok, tickMs) {
  const tick = new Date(tickMs).toISOString();
  if (PODKLOK_BEZIG[klok]) { schrijfLog(S.nu() + ' pod-klok ' + klok + ' overgeslagen: vorige start (' + PODKLOK_BEZIG[klok] + ') loopt nog'); return; }
  const doe = S.PODKLOK_DOE[klok];
  if (!doe) { podKlokAfloop(klok, tickMs, { ok: false, fout: 'geen live-actie voor deze klok' }); return; }
  PODKLOK_BEZIG[klok] = tick;
  let u;
  try { u = await doe(tick); } catch (e) { u = { ok: false, fout: String(e && e.message || e).slice(0, 200) }; }
  finally { delete PODKLOK_BEZIG[klok]; }
  podKlokAfloop(klok, tickMs, u);
}
  return { PODKLOK_BEZIG, PODKLOK_N8N, podKlok2xx, podKlokBericht, podKlokMeetN8n, podKlokN8nActief, podKlokRoute, podKlokSlaap, podKlokStart };
};
