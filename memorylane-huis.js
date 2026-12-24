'use strict';
/*
 * MemoryLane, Het huis (wv5074, David 24-12-2026): de podkant van de nieuwe wereld. Alleen voor David zelf; in de toonmodus dicht (alle
 * herinneringen zitten erin). server.js: GET /app/memorylane/huis/plaat en GET /app/memorylane/h/<hid>/ruimte.
 *
 * 1. DE PLAAT. Alle omslagen (gevel, anders de omslag van het album) klein op één beeld, zodat het huis met één verzoek vol hangt in plaats van
 *    ± 280. Gemaakt uit Immich-miniaturen (hooguit 4 tegelijk) door memorylane-huis.py (Pillow uit het image; beelden via stdin, nooit los op
 *    schijf). Bewaard als wereld/plaat-<versie>.webp met plaat.json (vingerafdruk van alle (hid, asset-id), vakken). Alleen opnieuw als die
 *    vingerafdruk verandert, op de achtergrond via de MemoryLane-tik; een verzoek geeft altijd meteen de laatste goede plaat, en 503 met
 *    bezig: true als er nog geen is. Lukt een ronde niet (Immich weg), dan blijft de oude staan en probeert hij het na 10 minuten weer.
 *    Een miniatuur die Immich niet (meer) heeft is een gat: die herinnering staat niet in vakken (de app valt terug op de losse gevel).
 * 2. DE RUIMTE. Dieptekaart bij één foto per herinnering (wereld/ruimte/<hid>.json + .webp), buiten de pod gemaakt op de eigen videokaart
 *    (mk-scripts/memorylane-wereld-2412/werk/ruimte-rij.js). Alleen teruggegeven als die foto nu nog in het album zit, anders null.
 *
 * Alles in wereld/ is afgeleid en opnieuw te maken (datakaart: pod:herinneringen-wereld). Logs: alleen aantallen, nooit hid, asset-id of titel.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const HID_RE = /^h[0-9a-f]{16}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BESTAND_RE = /^plaat-[0-9a-f]{16}\.webp$/;
const VORM = 1;                 // andere maat of indeling in memorylane-huis.py = ophogen, dan maakt de pod hem opnieuw
const TEGELIJK = 4, MAX_BYTES = 900000, PY_MS = 120000;
const WACHT_NA_FOUT_MS = 10 * 60000, GAT_OPNIEUW_MS = 6 * 3600000, MAX_RUIMTE = 200000, MAX_STAP = 0.02;

function vingerafdruk(l) {
  return crypto.createHash('sha256').update(VORM + '\n' + l.map((x) => x.hid + '|' + x.asset).sort().join('\n')).digest('hex').slice(0, 16);
}
// hooguit n tegelijk; de eerste fout stopt de rest en komt naar buiten
async function metHooguit(n, l, f) {
  let i = 0, stop = false;
  await Promise.all(Array.from({ length: Math.min(n, l.length) }, async () => {
    while (!stop && i < l.length) { const k = i++; try { await f(l[k], k); } catch (e) { stop = true; throw e; } }
  }));
}
// beelden → { breed, hoog, q, vakken: [[x,y,w,h]|null per beeld], data }. stdin: per beeld 4 bytes lengte + bytes; stdout: 4 bytes + JSON + webp.
function plaatPy(beelden, o) {
  const x = o || {};
  return new Promise((klaar, mis) => {
    let af = false, n = 0; const uit = [];
    const k = spawn(x.bin || 'python3', ['-I', x.script || path.join(__dirname, 'memorylane-huis.py'), String(x.max || MAX_BYTES)], { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const eind = (e, r) => { if (af) return; af = true; clearTimeout(tm); if (e) mis(e); else klaar(r); };
    const tm = setTimeout(() => { try { k.kill('SIGKILL'); } catch (e) { /* weg */ } eind(new Error('plaat maken duurde te lang')); }, x.ms || PY_MS);
    k.on('error', () => eind(new Error('plaat maken start niet')));
    k.stdin.on('error', () => { /* het kind stopte eerder; close meldt het */ });
    k.stdout.on('data', (b) => { n += b.length; if (n <= 20e6) uit.push(b); });
    k.on('close', (code) => {
      const b = Buffer.concat(uit);
      if (code !== 0 || n > 20e6 || b.length < 5) return eind(new Error('plaat maken mislukte (code ' + code + ')'));
      try {
        const l = b.readUInt32BE(0), j = JSON.parse(b.subarray(4, 4 + l).toString('utf8')), data = b.subarray(4 + l);
        if (data.subarray(0, 4).toString('latin1') !== 'RIFF' || !Array.isArray(j.vakken) || j.vakken.length !== beelden.length) throw new Error('vorm');
        eind(null, Object.assign(j, { data }));
      } catch (e) { eind(new Error('plaat maken gaf geen bruikbaar antwoord')); }
    });
    for (const b of beelden) { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); k.stdin.write(l); k.stdin.write(b); }
    k.stdin.end();
  });
}

/*
 * maak(o) → { tik, plaat, ruimte, info }
 * o = { dir (…/herinneringen/wereld), omslagen() → [{hid, asset}] (async), miniatuur(asset) → {data} (async), inAlbum(hid, asset) → bool (async),
 *       mag() → bool (deze pod mag schrijven), stapel?(beelden) (toets), nu?, fout(label, e) }
 */
function maak(o) {
  const nu = typeof o.nu === 'function' ? o.nu : Date.now, stapel = o.stapel || ((l) => plaatPy(l));
  const fout = (l, e) => { if (o.fout) o.fout(l, e); };
  const mag = () => (typeof o.mag === 'function' ? !!o.mag() : true);
  const META = path.join(o.dir, 'plaat.json'), RUIMTE = path.join(o.dir, 'ruimte');
  const NEE = { status: 404, body: { ok: false, fout: 'onbekend' } };
  let bezig = null, nietVoor = 0, laatst = { op: null, ms: null, fout: null }, gemaakt = 0, geheugen = null;

  function lees() {   // de laatste goede plaat (json + bestand horen bij elkaar), anders null
    if (geheugen) return geheugen;
    try {
      const j = JSON.parse(fs.readFileSync(META, 'utf8'));
      if (!j || !BESTAND_RE.test(String(j.bestand)) || !j.vakken || typeof j.vakken !== 'object') return null;
      geheugen = Object.assign(j, { data: fs.readFileSync(path.join(o.dir, j.bestand)).toString('base64') });
      return geheugen;
    } catch (e) { if (e.code !== 'ENOENT') fout('ml-huis-lees', e); return null; }
  }
  async function bouw(l, va) {
    const t0 = Date.now(), beelden = [], van = []; let gaten = 0;
    await metHooguit(TEGELIJK, l, async (x, i) => {
      try { beelden[i] = (await o.miniatuur(x.asset)).data; }
      catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) { gaten++; return; } throw e; }   // Immich weg = de hele ronde later opnieuw
    });
    const vol = []; l.forEach((x, i) => { if (beelden[i]) { vol.push(beelden[i]); van.push(x.hid); } });
    if (!vol.length) throw new Error('geen enkele miniatuur');
    const r = await stapel(vol), vakken = {};
    r.vakken.forEach((v, i) => { if (v) vakken[van[i]] = v; else gaten++; });   // onleesbaar beeld = ook een gat
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const bestand = 'plaat-' + crypto.randomBytes(8).toString('hex') + '.webp';
    fs.writeFileSync(path.join(o.dir, bestand), r.data, { mode: 0o600, flag: 'wx' });
    const j = { versie: va + '-' + bestand.slice(6, 10), vingerafdruk: va, bestand, breed: r.breed, hoog: r.hoog, q: r.q, bytes: r.data.length, gaten, op: new Date(nu()).toISOString(), vakken };
    fs.writeFileSync(META + '.nieuw', JSON.stringify(j), { mode: 0o600 });
    fs.renameSync(META + '.nieuw', META);   // vanaf hier geldt de nieuwe plaat
    geheugen = null; gemaakt++;
    for (const n of fs.readdirSync(o.dir)) if (BESTAND_RE.test(n) && n !== bestand) { try { fs.unlinkSync(path.join(o.dir, n)); } catch (e) { /* de volgende keer */ } }
    laatst = { op: j.op, ms: Date.now() - t0, fout: null };
    return j;
  }
  // Is er iets veranderd? Dan (hooguit één tegelijk) een nieuwe plaat. → 'gelijk' | 'gemaakt' | 'leeg' | 'wacht' | 'mislukt'
  function tik() {
    if (bezig) return bezig;
    if (!mag() || nu() < nietVoor) return Promise.resolve('wacht');
    bezig = (async () => {
      try {
        const l = (await o.omslagen()).filter((x) => x && HID_RE.test(String(x.hid)) && UUID_RE.test(String(x.asset)));
        if (!l.length) return 'leeg';   // ook als Immich nog niet gelezen is: een goede plaat nooit door niets vervangen
        const va = vingerafdruk(l), oud = lees();
        if (oud && oud.vingerafdruk === va && !(oud.gaten > 0 && nu() - Date.parse(oud.op) >= GAT_OPNIEUW_MS)) return 'gelijk';
        await bouw(l, va);
        return 'gemaakt';
      } catch (e) { nietVoor = nu() + WACHT_NA_FOUT_MS; laatst = Object.assign({}, laatst, { fout: String((e && (e.code || e.message)) || 'fout').slice(0, 80) }); fout('ml-huis', e); return 'mislukt'; }
      finally { bezig = null; }
    })();
    return bezig;
  }
  function plaat(opt) {
    if (opt && opt.toon) return NEE;
    const j = lees();
    if (j) return { status: 200, body: { ok: true, versie: j.versie, mime: 'image/webp', data: j.data, breed: j.breed, hoog: j.hoog, vakken: j.vakken } };
    tik();   // niet op wachten
    return { status: 503, body: { ok: false, bezig: !!bezig, fout: bezig ? 'de foto\'s worden klaargezet; probeer het zo opnieuw' : 'de foto\'s zijn er nu niet; probeer het later opnieuw' } };
  }
  async function ruimte(hid, opt) {
    if ((opt && opt.toon) || !HID_RE.test(String(hid))) return NEE;
    const geen = { status: 200, body: { ok: true, ruimte: null } };
    let j, data;
    try {
      j = JSON.parse(fs.readFileSync(path.join(RUIMTE, hid + '.json'), 'utf8'));
      data = fs.readFileSync(path.join(RUIMTE, hid + '.webp'));
    } catch (e) { if (e.code !== 'ENOENT') fout('ml-huis-ruimte', e); return geen; }
    if (!j || !UUID_RE.test(String(j.asset)) || !(j.stap > 0) || j.stap > MAX_STAP || data.length > MAX_RUIMTE || data.subarray(0, 4).toString('latin1') !== 'RIFF') return geen;
    let zit;
    try { zit = await o.inAlbum(hid, j.asset); } catch (e) { return { status: 503, body: { ok: false, fout: 'Immich was niet bereikbaar' } }; }
    return zit ? { status: 200, body: { ok: true, ruimte: { asset: j.asset, mime: 'image/webp', data: data.toString('base64'), stap: j.stap } } } : geen;
  }
  function info() {
    const j = lees(); let n = 0;
    try { n = fs.readdirSync(RUIMTE).filter((x) => x.endsWith('.json')).length; } catch (e) { /* nog geen */ }
    return { plaat: j ? { op: j.op, vakken: Object.keys(j.vakken).length, gaten: j.gaten, kb: Math.round(j.bytes / 1000) } : null, ruimte: n, bezig: !!bezig, gemaakt, laatst };
  }
  return { tik, plaat, ruimte, info };
}

module.exports = { maak, vingerafdruk, plaatPy, VORM };
