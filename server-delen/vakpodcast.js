'use strict';
// server-delen/vakpodcast.js — wekelijkse vakpodcast (wv5386, 30-12-2026): de haken van vakpodcast.js in de pod. Waarom, werkwijze en grenzen staan daar.
//   vakpodcastAfloop       afloop van de stille agent (processAgent en wees-ronde, intern_stil 'vakpodcast'), vóór de jobmap weggaat
//   podcast* (de auto)     een item in de tel-rij met x.podcast = {id, van, n}: deel n van het item = hoofdstuk van+n van de aflevering, de
//                          bewaarde mp3 (geen stemaanroep). Aanbod zoals het ochtendaanbod (belletje, vaste zin, tik; nooit vanzelf);
//                          "speel de podcast" speelt meteen. Stoppen = later verder bij dat hoofdstuk.
// Optioneel deel: ontbreekt het, dan gebeurt er niets (elke haak in de kerndelen toetst of hij bestaat).
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;
  const { PORT, SECRET, SERVER_ECHT, VAULT, VV, appRolOk, appSbRpc, autoGrondwet, berichtIntern, crypto, fs, http, logError, nieuwsbrief, ovisBoxRij, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, spawn, telAudio, telAudit, telRij, telRijBewaar, telSoort, telStaat, telStuur, telUit, telWek, uitrolWacht } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, appGeminiStem
// In een eigen functie: de toetsen vouwen dit deel terug in server.js (geen losse namen daar), en zonder vakpodcast.js gebeurt er niets.
const vakpodcastHaken = (function () {
  const p = path.join(__dirname, 'vakpodcast.js');
  if (!fs.existsSync(p)) return {};
  try {
  const DIR = serverPad('vakpodcast', process.env.VAKPODCAST_DIR, '/opt/data/vakpodcast', serverProefDeel('vakpodcast'));
  const FFMPEG = process.env.ML_FFMPEG || '/opt/data/tools/ffmpeg/ffmpeg';
  const TIK_MS = 2 * 60000, TTL_MS = 3 * 3600000, ELKE_MS = 30000;
  const AGENT_MODEL = process.env.VAKPODCAST_MODEL || 'claude-opus-5-6';   // wv5469: een volledig model-id; 'opus' is geen alias in modelaliassen.js en gaf op 1-1-2027 alleen HTTP 400

  function draai(args, ms) {
    return new Promise(function (klaar, mis) {
      const k = spawn('nice', ['-n', '15', FFMPEG, '-hide_banner', '-nostdin', '-y'].concat(args), { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } });
      let e = '';
      const tm = setTimeout(function () { k.kill('SIGKILL'); }, ms || 120000);
      k.stderr.on('data', function (c) { e = (e + c).slice(-20000); });
      k.on('error', function (x) { clearTimeout(tm); mis(x); });
      k.on('close', function (c) { clearTimeout(tm); if (c === 0) klaar(e); else mis(new Error('ffmpeg ' + c + ': ' + e.trim().split('\n').pop().slice(0, 160))); });
    });
  }
  async function duur(f) {   // echt decoderen: de kop van een deel zonder Xing-kop schat maar wat
    const e = await draai(['-i', f, '-f', 'null', '-']), m = e.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
    if (!m) throw new Error('geen duur');
    const p = /time=(\d+):(\d+):(.+)/.exec(m[m.length - 1]);
    return +p[1] * 3600 + +p[2] * 60 + +p[3];
  }
  function startAgent(prompt, ref) {
    return new Promise(function (klaar) {
      if (!SECRET) return klaar({ ok: false, status: 0 });
      try { if (uitrolWacht().wacht) return klaar({ ok: false, status: 503 }); } catch (e) { return klaar({ ok: false, status: 503 }); }
      const body = JSON.stringify({ secret: SECRET, prompt: prompt, label: 'socev: Vakpodcast', model: AGENT_MODEL, effort: 'medium', max_minuten: 90, intern_stil: 'vakpodcast', intern_ref: ref });
      const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/agent', timeout: 15000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (res) {
        let t = '';
        res.on('data', function (x) { if (t.length < 4096) t += x; });
        res.on('end', function () { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } klaar(res.statusCode === 200 && j && j.ok ? { ok: true, job_id: j.job_id } : { ok: false, status: res.statusCode }); });
      });
      r.on('timeout', function () { r.destroy(new Error('timeout')); });
      r.on('error', function () { klaar({ ok: false, status: 0 }); });
      r.end(body);
    });
  }
  const VP = require(p);
  const vp = VP.maak({ dir: DIR, fout: logError, log: function (r) { schrijfLog(new Date().toISOString() + ' ' + r); },
    grondwet: autoGrondwet, startAgent: startAgent,
    leesVault: function (rel) { return VV().lees(path.join(VAULT, rel), 'utf8', { max: 200000 }); },
    schrijfVault: function (rel, inhoud) { fs.mkdirSync(path.join(VAULT, path.dirname(rel)), { recursive: true }); return VV().schrijf(path.join(VAULT, rel), inhoud); },
    agentStand: function (ref) { const g = S.agentsReg || {}, id = Object.keys(g).find(function (k) { return g[k] && g[k].intern_stil === 'vakpodcast' && g[k].intern_ref === ref; }), a = id ? g[id] : null; return !a ? null : a.status === 'pending' || a.status === 'running' ? 'loopt' : a.ok === true ? 'klaar' : 'mislukt'; },
    stem: function (t) { return S.appGeminiStem(t, {}); }, ffmpeg: draai, duur: duur,
    bericht: async function (b) { const r = await berichtIntern({ kanaal: 'hoofd', bron: 'vakpodcast', klasse: 'normaal', tekst: b.tekst, sleutel: b.sleutel }); return { ok: !!(r && r.status === 200 && r.j && r.j.ok) }; },
    hartslag: function (n, b) { return appSbRpc('mk_hartslag_stempel', { p_component: 'vakpodcast', p_gemeten_rijen: n, p_bevindingen: b }); },
    box: ovisBoxRij, nieuws: nieuwsbrief || null });
  if (nieuwsbrief) nieuwsbrief.koppel(vp.nieuwsOnderweg);   // wv5390: zaterdag wacht op een aflevering die nog komt
  function vakpodcastTik() { if (rolPrimair()) vp.tik().then(function () { return nieuwsbrief ? nieuwsbrief.uitgesteldTik() : null; }).catch(function (e) { logError('vakpodcast', e); }); }
  if (SERVER_ECHT) setInterval(vakpodcastTik, TIK_MS).unref();

  function vakpodcastAfloop(jobId, entry, r, base) {
    let inhoud = null;
    try { const f = path.join(base, 'out', 'aflevering.json'), st = fs.lstatSync(f); if (st.isFile() && st.size <= 300000) inhoud = fs.readFileSync(f, 'utf8'); } catch (e) { /* geen bestand */ }
    const u = vp.afloop(entry && entry.intern_ref, { ok: !!(r && r.ok), inhoud: inhoud });
    if (inhoud && u !== 'goedgekeurd') { try { fs.writeFileSync(path.join(DIR, 'afgekeurd-' + jobId + '.json'), inhoud, { mode: 0o600 }); } catch (e) { logError('vakpodcast', e); } }   // nooit het enige exemplaar kwijt
    schrijfLog(new Date().toISOString() + ' vakpodcast afloop ' + jobId + ': ' + u);
    // pas opruimen als de tekst in DIR staat; leeg, zodat hij niet ook nog in Werkbestanden komt
    try { fs.rmSync(path.join(base, 'out'), { recursive: true, force: true }); fs.mkdirSync(path.join(base, 'out'), { recursive: true }); } catch (e) { logError('vakpodcast', e); }
  }

  // ── de auto ──
  function item(t, x, van, aanbod) {
    const nu = Date.now(), n = x.duren.length - van, rest = Math.max(1, Math.round((x.duren.reduce(function (a, b) { return a + b; }, 0) - (van > 0 ? vp.plekVan(x) : 0)) / 60));
    telRij().forEach(function (y) { if (y.podcast && y.apparaat === t.id && !y.gespeeld) y.tot = Math.min(y.tot, nu); });   // één podcast-item tegelijk
    const titel = 'Vakpodcast van ' + VP.datumNl(x.id) + (van > 0 ? ', verder bij hoofdstuk ' + van : '') + '. ' + x.titel;
    const uit = { id: crypto.randomBytes(8).toString('hex'), apparaat: t.id, soort: aanbod ? 'zelf' : 'antwoord', podcast: { id: x.id, van: van, n: n, terug: vp.terugId(x.id) }, spreek: titel.replace(/[?\s.]+$/, '') + '.', rest: false,
      t_start: nu, t_klaar: nu, tot: nu + TTL_MS, k_gelogd: 'nvt' };
    if (aanbod) uit.aankondiging = van > 0 ? 'Je vakpodcast gaat verder waar je was, nog ' + rest + (rest === 1 ? ' minuut' : ' minuten') + '. Tik op de knop om te luisteren.' : 'Je vakpodcast staat klaar, ' + rest + ' minuten. Tik op de knop om te luisteren.';
    telRij().push(uit); telRijBewaar();
    return uit;
  }
  let afgewogen = 0;
  async function podcastAanbod(t) {
    if (telSoort(t) !== 'onderweg' || telUit() || telStaat.gestopt || Date.now() - afgewogen < ELKE_MS) return null;
    afgewogen = Date.now();
    const bezet = telRij().some(function (y) { return y.apparaat === t.id && !y.gespeeld && Date.now() < y.tot && (y.soort === 'bezig' || y.soort === 'zelf' || y.lease_tot > Date.now()); });
    const x = vp.aanbodMag(bezet);
    if (!x || !(await appRolOk())) return null;
    vp.aangeboden(x.id);   // eerst vastleggen, dan de rij: na een herstart nooit twee keer
    const y = item(t, x, x.voortgang || 0, true);
    telAudit({ route: 'podcast', m: '-', status: 200, apparaat: t.id, reden: 'podcast aangeboden' });
    telWek(t.id);
    const a = telAudio(y, 0); if (a) a.catch(function () {});
    return y;
  }
  // "speel de podcast" ingesproken of getypt in Onderweg: true = afgehandeld
  function podcastVraag(res, t, tekst) {
    if (telSoort(t) !== 'onderweg') return false;
    const v = VP.vraag(tekst); if (!v) return false;
    const x = vp.laatste(); if (!x) return false;
    vp.gevraagd(x.id);
    if (v === 'begin') vp.plekZet(x.id, 0, false);   // wv5391: Onderweg 8.3 vraagt de plek op
    const y = item(t, x, v === 'begin' ? 0 : x.voortgang || 0, false);
    res._tel.reden = 'podcast ' + y.id;
    telStuur(res, 202, { ok: true, id: y.id, verstaan: String(tekst).slice(0, 600) });
    telWek(t.id);
    return true;
  }
  function podcastDelen(x) { return new Array(x.podcast.n).fill('(podcast)'); }
  function podcastMp3(x, n) { return vp.mp3(x.podcast.id, x.podcast.van + n); }
  function podcastBegonnen(x, n) {   // hij haalt deel n op om af te spelen: vanaf nu nooit meer vanzelf opnieuw, en hier gaat hij later verder
    if (x.podcast.op === n) return;
    x.podcast.op = n; x.podcast.t = Date.now(); x.soort = 'zelf'; x.aangeboden_n = 9; x.tot = Date.now() + TTL_MS;
    telRijBewaar(); vp.begonnen(x.podcast.id, x.podcast.van + n);
  }
  function podcastGespeeld(x) { if (x.podcast.op) vp.klaarMet(x.podcast.id, x.podcast.van + x.podcast.op, Date.now() - x.podcast.t); }
  return { podcastAanbod, podcastBegonnen, podcastDelen, podcastGespeeld, podcastMp3, podcastVraag, vakpodcast: vp, vakpodcastAfloop, vakpodcastInfo: vp.health };
  } catch (e) { logError('vakpodcast', e); return {}; }
})();
const { podcastAanbod, podcastBegonnen, podcastDelen, podcastGespeeld, podcastMp3, podcastVraag, vakpodcast, vakpodcastAfloop, vakpodcastInfo } = vakpodcastHaken;
  return { podcastAanbod, podcastBegonnen, podcastDelen, podcastGespeeld, podcastMp3, podcastVraag, vakpodcast, vakpodcastAfloop, vakpodcastInfo };
};
