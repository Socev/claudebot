'use strict';
// server-delen/syncthing.js — uit server.js geknipt (regels 28544–28685 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, VV, appSbRpc, fs, http, logError, path, rolPrimair } = S;
// ── Syncthing (wv1277, 25-10-2026) ─────────────────────────────────────────────────────────────────────────────────────────
// run.sh start en bewaakt Syncthing (vault ↔ Synology thuis, laptop, werk-pc) en schrijft /opt/data/syncthing/status.json; hier
// alleen meten voor /health.syncthing en het levensteken machinekamer.hartslag component 'syncthing' (elke 30 min, alleen op
// de primaire kant, alleen als Syncthing antwoordt en de vaultmap niet in fout staat). REST alleen 127.0.0.1 met de API-sleutel
// uit config.xml (0600, claude); die gaat nooit in /health of een log. Geen inhoud: aantallen, staat, apparaatnamen.
const ST_DIR = process.env.ST_DIR || '/opt/data/syncthing';
const ST_MAP = 'socev-vault';
const ST_MEET_MS = 5 * 60 * 1000;
const ST_HARTSLAG_MS = 30 * 60 * 1000;
const stStand = { gemeten: 0, data: null, fout: null, hartslag: 0, cfgMtime: 0, cfg: null };
function stCfg() {
  const p = path.join(ST_DIR, 'home', 'config.xml');
  const st = fs.statSync(p);
  if (st.mtimeMs !== stStand.cfgMtime) {
    const x = fs.readFileSync(p, 'utf8');
    const gui = (/<gui\b[\s\S]*?<\/gui>/.exec(x) || [''])[0];
    const adres = (/<address>([^<]+)<\/address>/.exec(gui) || [])[1] || '';
    const sleutel = (/<apikey>([^<]+)<\/apikey>/.exec(gui) || [])[1] || '';
    const namen = {};
    const re = /<device id="([A-Z0-9-]+)" name="([^"]*)"/g; let m;
    while ((m = re.exec(x))) namen[m[1]] = m[2];
    stStand.cfg = { adres: adres, sleutel: sleutel, namen: namen };
    stStand.cfgMtime = st.mtimeMs;
  }
  return stStand.cfg;
}
function stGet(cfg, pad) {
  return new Promise(function (resolve, reject) {
    const hp = /^(127\.0\.0\.1):(\d+)$/.exec(cfg.adres);
    if (!hp || !cfg.sleutel) return reject(new Error('GUI-adres of sleutel onbruikbaar'));
    const r = http.get({ host: hp[1], port: Number(hp[2]), path: pad, timeout: 5000, headers: { 'X-API-Key': cfg.sleutel } }, function (res) {
      let b = ''; res.setEncoding('utf8');
      res.on('data', function (c) { if (b.length < 2e6) b += c; });
      res.on('end', function () {
        if (res.statusCode !== 200) return reject(new Error(pad.split('?')[0] + ' gaf ' + res.statusCode));
        try { resolve(JSON.parse(b)); } catch (e) { reject(e); }
      });
    });
    r.on('timeout', function () { r.destroy(new Error('time-out')); });
    r.on('error', reject);
  });
}
function stLeesJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
async function stMeet() {
  const run = stLeesJson(path.join(ST_DIR, 'status.json'));
  const ft = stLeesJson(path.join(ST_DIR, 'filtertoets.json'));
  let ftTijd = null; try { ftTijd = new Date(fs.statSync(path.join(ST_DIR, 'filtertoets.json')).mtimeMs).toISOString(); } catch (e) { /* geen toets */ }
  const d = { run: run, filtertoets: ft ? { ok: ft.ok === true, tijd: ftTijd, vault_bestanden: ft.vault_bestanden,
    vault_bisync_mee: ft.vault_bisync_mee, vault_syncthing_mee: ft.vault_syncthing_mee,
    alleen_syncthing_weg: ft.vault_alleen_syncthing_weg, alleen_bisync_weg: ft.vault_alleen_bisync_weg,
    windows_namen: ft.vault_windows_namen || 0, windows_voorbeelden: (ft.vault_windows_voorbeelden || []).slice(0, 3) } : null };
  let fout = null;
  try {
    const cfg = stCfg();
    const [ver, sys, con, map, stats] = await Promise.all([stGet(cfg, '/rest/system/version'), stGet(cfg, '/rest/system/status'),
      stGet(cfg, '/rest/system/connections'), stGet(cfg, '/rest/db/status?folder=' + ST_MAP).catch(function () { return null; }),
      stGet(cfg, '/rest/stats/device').catch(function () { return null; })]);   // wv1308: laatst gezien per apparaat (Keten-attest: ≤ 2 u)
    d.versie = ver && ver.version; d.apparaat = sys && sys.myID ? sys.myID.slice(0, 7) : null;
    d.sinds = sys && sys.startTime || null;
    d.apparaten = [];
    for (const id in (con && con.connections) || {}) {
      if (id === (sys && sys.myID)) continue;
      const c = con.connections[id];
      const a = { naam: cfg.namen[id] || id.slice(0, 7), id: id.slice(0, 7), verbonden: !!c.connected, soort: c.type || null };
      const zien = stats && stats[id] && Date.parse(stats[id].lastSeen);   // Syncthing werkt lastSeen bij zolang het apparaat verbonden is
      a.laatst_gezien = zien && zien > Date.UTC(2020, 0, 1) ? new Date(zien).toISOString() : null;
      if (map) { try { const k = await stGet(cfg, '/rest/db/completion?folder=' + ST_MAP + '&device=' + encodeURIComponent(id));
        a.voltooid = Math.round(k.completion * 10) / 10; a.nog_bytes = k.needBytes; a.nog_items = k.needItems; } catch (e) { a.voltooid = null; } }
      d.apparaten.push(a);
    }
    d.map = map ? { staat: map.state, fout: map.error || null, bestanden: map.localFiles, bytes: map.localBytes,
      globaal: map.globalFiles, nog_bestanden: map.needFiles, nog_bytes: map.needBytes, fouten: (map.errors || 0) + (map.pullErrors || 0) } : null;
    const gezond = !!map && map.state !== 'error' && !map.error;
    if (gezond && SERVER_ECHT && rolPrimair() && Date.now() - stStand.hartslag >= ST_HARTSLAG_MS) {
      try { await appSbRpc('mk_hartslag_stempel', { p_component: 'syncthing', p_gemeten_rijen: map.localFiles || 0, p_bevindingen: d.map.fouten });
        stStand.hartslag = Date.now(); }
      catch (e) { logError('syncthing-hartslag', e); }
    }
  } catch (e) { fout = (e && e.code === 'ENOENT') ? 'geen config' : String(e && e.message || e).slice(0, 120); }
  stStand.data = d; stStand.fout = fout; stStand.gemeten = Date.now();
  try { stMeldingen(d); } catch (e) { logError('syncthing-melding', e); }
}
// Eén box-rij per toestand (Fable wv1277 #2): Syncthing staat aan maar draait al een uur niet (poort rood, gecrasht), de bewaker
// (run.sh of de brug) schrijft geen status meer, of de vault heeft namen die Windows weigert. Onthouden in melding.json; een
// toestand die herstelt, mag later opnieuw een rij geven. Geen inhoud: reden, aantallen en hooguit 3 paden van vaultnamen.
function stMeldingen(d) {
  if (!SERVER_ECHT || !rolPrimair()) return;
  const pad = path.join(ST_DIR, 'melding.json');
  const st = stLeesJson(pad) || {};
  const r = d.run || {}, ft = d.filtertoets || {};
  const nu = Date.now(), uit = {};
  const statusOud = r.tijd ? nu - r.tijd * 1000 > 10 * 60 * 1000 : false;
  if (r.aan && statusOud) uit['bewaker-stil'] = { kop: 'Syncthing-bewaker schrijft geen status meer', regels: ['- gemeten: status.json laatst ' +
    new Date(r.tijd * 1000).toISOString().slice(0, 16) + ' UTC (run.sh of de brug draait niet; Syncthing zelf ' + (d.versie ? 'antwoordt nog, onbewaakt' : 'antwoordt niet') + ')',
    '- gevolg: schakelaar, rol, filter-symlink en config worden niet bewaakt, of Davids apparaten krijgen niets meer van de pod.',
    '- voorstel: /opt/data/syncthing/syncthing-run.log en api.log nakijken; na een podherstart hoort run.sh het over te nemen.'] };
  else if (r.aan && !r.loopt && r.reden !== 'pod niet primair' && r.gestart !== undefined && (!st.stil_sinds || st.stil_reden !== r.reden)) { st.stil_sinds = nu; st.stil_reden = r.reden; }
  if (r.loopt || !r.aan) { delete st.stil_sinds; delete st.stil_reden; }
  if (r.aan && !r.loopt && st.stil_sinds && nu - st.stil_sinds > 60 * 60 * 1000) uit['stil:' + r.reden] = { kop: 'Syncthing staat aan maar draait al een uur niet',
    regels: ['- gemeten: reden "' + String(r.reden || '').slice(0, 120) + '"; poort: ' + String(r.poort || '').slice(0, 300),
      '- gevolg: wijzigingen van de pod komen niet op de Synology en Davids pc\'s, en hun wijzigingen niet op de pod (Drive loopt wel door).',
      '- voorstel: /opt/data/syncthing/syncthing-run.log en filtertoets.json nakijken; filter of config herstellen, niet de poort omzeilen.'] };
  const wn = Number(ft.windows_namen || 0);
  if (wn > 0) uit['windows:' + wn] = { kop: wn + ' vaultnaam/-namen die Windows weigert (Syncthing kan ze niet op de pc zetten)',
    regels: ['- gemeten: filtertoets van ' + String(ft.tijd || '').slice(0, 16) + '; voorbeelden: ' + (ft.windows_voorbeelden || []).slice(0, 3).map(function (x) { return '`' + String(x).slice(0, 160) + '`'; }).join(', '),
      '- gevolg: die bestanden ontbreken op de laptop en de werk-pc (de voltooiing blijft onder 100%).',
      '- voorstel: hernoemen (dubbele punt wordt " -", pad onder 240 tekens) en verwijzingen meenemen; de bron-skill verwerk-raw-input kent de regel sinds 25-10.'] };
  st.gemeld = st.gemeld || {};
  for (const k in st.gemeld) if (!uit[k]) delete st.gemeld[k];
  for (const k in uit) {
    if (st.gemeld[k]) continue;
    if (stBoxRij(uit[k].kop, uit[k].regels)) st.gemeld[k] = new Date(nu).toISOString();
  }
  try { const tmp = pad + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(tmp, pad); } catch (e) { logError('syncthing-melding', e); }
}
function stBoxRij(kop, regels) {
  try {
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const st = fs.lstatSync(pad);
    const t = VV().lees(pad);
    let eerste = null;
    const re = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/g;
    for (let m; (m = re.exec(t));) { if (((t.slice(0, m.index).match(/^```/gm) || []).length % 2) === 0) { eerste = m; break; } }
    if (!eerste) return false;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [direct] ' + tijd + ' — ' + kop + ' (pod syncthing, automatisch)\n- status: open\n- van: pod syncthing (server.js, elke 5 min; één rij per toestand)\n' + regels.join('\n') + '\n';
    return VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index),
      { alsGelijk: function (st2) { return !!st2 && st2.mtimeMs === st.mtimeMs && st2.size === st.size; } });
  } catch (e) { logError('syncthing-box', e); return false; }
}
function syncthingInfo() {
  const d = stStand.data || {};
  const r = d.run || {};
  return { aan: r.aan === true, loopt: r.loopt === true, reden: r.reden || null, poort: r.poort || null, herstarts: r.herstarts || 0,
    versie: d.versie || null, apparaat: d.apparaat || null, map: d.map || null, apparaten: d.apparaten || [], filtertoets: d.filtertoets || null,
    meetfout: stStand.fout, gemeten: stStand.gemeten ? new Date(stStand.gemeten).toISOString() : null,
    hartslag: stStand.hartslag ? new Date(stStand.hartslag).toISOString() : null };
}
if (SERVER_ECHT) {
  setTimeout(function () { stMeet().catch(function (e) { logError('syncthing', e); }); }, 45000).unref();
  setInterval(function () { stMeet().catch(function (e) { logError('syncthing', e); }); }, ST_MEET_MS).unref();
}
  return { ST_MAP, stCfg, stGet, syncthingInfo };
};
