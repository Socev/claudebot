'use strict';
// server-delen/cijfer-meester-model.js — wv5029: Apps › Cijfer-Meester › Rekenen. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, appBewaar, appStaat, appStuur, appTeller, appWeiger, crypto, fs, logError, path, smalEigenTarieven, smalKind } = S;
  // via S.<naam> (bestaat pas later in server.js): omzetter
// ── wv5029 (David 23-12-2026: nachtwerk Cijfer-Meester): de rekenmodellen als werkscherm ──
// WAAROM. Vergelijken tussen verzekeraars en praktijkgroottes wil je zien en verschuiven, niet in een gesprek lezen. HOE. De rekenregels staan
// op één plek: de skill cijfer-meester (rekenmodel.py scherm). De pod controleert de invoer (vaste witte lijst, getallen tussen grenzen), draait
// dat script (± 0,15 s, geen netwerk, geen databank, kale omgeving) en geeft de JSON ongewijzigd door. Zelfde vraag binnen 10 min: uit het geheugen.
//   POST /app/cijfer-meester/model { keuzes: true } | { profiel, jaar, regio?, verzekeraar?, invoer?, detail? }
//   POST /app/cijfer-meester/a4    { zelfde vraag }  → één A4 (pdf) in Bestanden
const CM_SKILL = path.join(VAULT, '.claude', 'skills', 'cijfer-meester'), CM_MS = 10 * 60000, CM_TEGELIJK = 3;
const CM_GRENS = { ingeschrevenen: [100, 40000], ouderen_75plus: [0, 40000], keten: [0, 40000], praktijkhouders: [0.05, 40] };
const CM_NAAM = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ '().-]{1,59}$/;
appStaat.tellers.cm_model = []; appStaat.tellers.cm_a4 = [];
const cmCache = new Map();   // sleutel → { op, uit }
let cmBezig = 0;
function cmArgv(d) {   // null = ongeldige vraag
  if (!d || typeof d !== 'object') return null;
  if (d.keuzes === true) return ['--keuzes'];
  const a = [], inv = d.invoer == null ? {} : d.invoer;
  if (typeof inv !== 'object' || Array.isArray(inv) || Object.keys(inv).some(function (k) { return !Object.prototype.hasOwnProperty.call(CM_GRENS, k); })) return null;
  if (!/^20\d\d$/.test(String(d.jaar))) return null;
  a.push('--jaar', String(d.jaar));
  if (inv.ingeschrevenen == null) { if (!/^(klein|middel|groot)$/.test(String(d.profiel))) return null; a.push('--profiel', d.profiel); }
  for (const [k, o] of [['regio', '--plaats'], ['verzekeraar', '--verzekeraar'], ['detail', '--detail']]) {
    if (d[k] == null) continue;
    if (typeof d[k] !== 'string' || !CM_NAAM.test(d[k])) return null;
    a.push(o, k === 'regio' ? 'regio ' + d[k] : d[k]);
  }
  for (const k of Object.keys(CM_GRENS)) {
    if (inv[k] == null) continue;
    const v = inv[k], g = CM_GRENS[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < g[0] || v > g[1] || (k !== 'praktijkhouders' && !Number.isInteger(v))) return null;
    a.push(k + '=' + String(Math.round(v * 100) / 100));
  }
  return a;
}
// wv5032: het werkscherm is alleen van David, dus het model krijgt de contracttarieven van zijn regio-organisatie mee (stdin, --eigen -). Lukt lezen
// niet, dan rekent het met de openbare schatting en zegt dat in "let op". De skill zelf bevat geen bedragen.
let cmEigenVast = null;   // { op, tekst }
async function cmEigen() {
  if (cmEigenVast && Date.now() - cmEigenVast.op < CM_MS) return cmEigenVast.tekst;
  let r;
  try { r = await smalEigenTarieven(); } catch (e) { r = { status: 0, j: { fout: String(e && e.message || e) } }; }
  if (r.status !== 200) { logError('cijfer-meester-eigen', new Error('contracttarieven niet gelezen: ' + r.status + ' ' + (r.j && r.j.fout))); return '{"fout":"de databank gaf geen antwoord"}'; }
  cmEigenVast = { op: Date.now(), tekst: JSON.stringify({ tarieven: r.j.tarieven }) };
  return cmEigenVast.tekst;
}
async function cmDraai(argv) {   // { uit } of { fout } (gewone taal uit het model) of een exception
  const eigen = argv[0] === '--keuzes' ? '' : await cmEigen();
  const sleutel = JSON.stringify(argv) + crypto.createHash('sha256').update(eigen).digest('hex'), oud = cmCache.get(sleutel);
  if (oud && Date.now() - oud.op < CM_MS) return { uit: oud.uit };
  if (cmBezig >= CM_TEGELIJK) return { druk: true };
  cmBezig++;
  let r;
  try { r = await smalKind('python3', ['-I', path.join(CM_SKILL, 'rekenmodel.py'), 'scherm'].concat(argv, eigen ? ['--eigen', '-'] : []), eigen, 15000, { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', PYTHONUTF8: '1' }); } finally { cmBezig--; }
  if (r.code !== 0) {
    const f = /^FOUT: (.{3,400})$/m.exec(r.stdout || '');
    if (f) return { fout: f[1] };
    throw new Error('rekenmodel stopte met ' + r.code + ': ' + String(r.stderr || '').trim().split('\n').pop().slice(0, 200));
  }
  if (cmCache.size > 300) cmCache.delete(cmCache.keys().next().value);
  cmCache.set(sleutel, { op: Date.now(), uit: r.stdout });
  return { uit: r.stdout };
}
async function appCmModel(req, res, a, route, d) {
  res._app.stil = true;   // schuiven = veel verzoeken; het A4 staat wel in de audit
  const a4 = route === 'POST /app/cijfer-meester/a4';
  if (!appTeller(a4 ? 'cm_a4' : 'cm_model', a4 ? 30 : 4000, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens cm model');
  const argv = cmArgv(d);
  if (!argv || (a4 && (d.keuzes || d.detail))) return appWeiger(res, 400, 'deze vraag begrijp ik niet', 'cm model vraag');
  try {
    if (a4 && !S.omzetter) return appWeiger(res, 503, 'de pdf-maker zit niet in deze versie van de pod', 'cm a4 geen omzetter');
    const r = await cmDraai(a4 ? argv.concat('--a4') : argv);
    if (r.druk) return appWeiger(res, 503, 'even druk; probeer het zo opnieuw', 'cm model druk');
    if (r.fout) return appWeiger(res, 422, r.fout, 'cm model weigert');
    if (!a4) return appStuur(res, 200, Object.assign({ ok: true }, JSON.parse(r.uit)));
    res._app.stil = false;
    const o = await S.omzetter.omzet({ naam: 'praktijk.html', soort: 'html', tekst: r.uit, formaat: 'pdf' });
    if (!o || o.status !== 200 || !o.j || !o.j.inhoud) return appWeiger(res, 503, 'de pdf lukte nu niet', 'cm a4 pdf');
    const titel = ((/<title>([^<]{3,80})<\/title>/.exec(r.uit) || [])[1] || 'Praktijk').replace(/[\/\\:*?"<>|]/g, ' ');
    const naam = 'Cijfer-Meester - ' + titel + (d.verzekeraar || d.regio ? ' (' + (d.verzekeraar || d.regio) + ')' : '') + '.pdf';
    const bid = crypto.randomBytes(8).toString('hex'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cm-a4-'));
    try {
      fs.writeFileSync(path.join(dir, naam), Buffer.from(o.j.inhoud, 'base64'), { mode: 0o600 });
      const m = appBewaar(bid, dir, { soort: 'beurt', kanaal: 'cijfer-meester', app: true, label: 'Rekenmodel (Cijfer-Meester)', ok: true });
      if (!m || !m.bestanden || !m.bestanden.length) return appWeiger(res, 507, 'Bestanden is vol; ruim eerst iets op', 'cm a4 vol');
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* tijdelijk */ } }
    res._app.reden = 'cijfer-meester a4';
    return appStuur(res, 200, { ok: true, naam: naam, bestand: bid + '/1' });
  } catch (e) {
    logError('cijfer-meester-model', e);
    return appWeiger(res, 503, 'het rekenmodel lukte nu niet; probeer het zo opnieuw', 'cm model fout');
  }
}
  return { appCmModel, cmArgv };
};
