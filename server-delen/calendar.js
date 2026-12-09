'use strict';
// server-delen/calendar.js — uit server.js geknipt (regels 32234–32331 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { DL_LIJSTJE, VAULT, VV, appSbRpc, appStaat, appStuur, appTeller, appWeiger, appYmd, dlDroog, dlRegister, fs, logError, path, rolPrimair } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): ghawaApp
// ── OVIS Calendar in de app (wv2333, 3-11-2026; idee 27 meetpunt 5) ──
// De tijdlijn (Google-spiegel, deadlines, GAD-afval, roosterdiensten, reizen) leesbaar in Apps › Calendar. kalender-app.js leest
// public.sb_kalender_tijdlijn via appSbRpc (service_role) en geeft alleen de vorm voor de app; de browser krijgt geen databanktoegang.
//   GET /app/kalender                  vandaag t/m + 30 dagen
//   GET /app/kalender/<van>/<tot>      YYYY-MM-DD, hooguit 62 dagen
//   GET /app/kalender/gevonden         wv3679: vondsten van de datumdetector (+ 400 dagen) met vindzin; POST { id, oordeel } = Klopt niet / terug
//   GET /app/kalender/verlopen         wv4102: verlopen deadlines uit het register; POST { sleutel, keuze: gedaan|laten_vallen } = naar ## Afgehandeld
// Alleen lezen (behalve het oordeel op een vondst), achter de app-sessie. Titels kunnen namen bevatten: ze gaan alleen in het antwoord, nooit in een log; de audit noemt
// alleen venster, aantal en status. /health.kalender: aan + laatste {op, regels, ms} of {op, fout}. Ontbreekt de module: 404, aan=false.
const kalenderApp = (function () {
  const p = path.join(__dirname, 'kalender-app.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ rpc: function (fn, body) { return appSbRpc(fn, body, 20000); }, stuk: kalenderStuk,
    extra: function (van, tot) { return typeof S.ghawaApp !== 'undefined' && S.ghawaApp && typeof S.ghawaApp.kalenderItems === 'function' ? S.ghawaApp.kalenderItems(van, tot) : []; },   // wv3965: GHAWA-mijlpalen
    // wv4102 (2C88 b): verlopen deadlines live uit het register; sluiten via dezelfde schrijfroute als het actielijstje (deadline-lijstje.js schrijf)
    verlopen: async function () {
      if (typeof DL_LIJSTJE === 'undefined' || !DL_LIJSTJE || typeof DL_LIJSTJE.verlopen !== 'function') throw new Error('deadline-lijstje.js ontbreekt');
      // Codex wv4102 MOET 2: items en tekst moeten bij dezelfde versie horen (verzet-merk, titel); tot 3 keer lezen, anders een fout (503, opnieuw)
      for (let i = 0; i < 3; i++) {
        const voor = VV().lees(dlRegister(), 'utf8'), items = (await dlDroog()).items, na = VV().lees(dlRegister(), 'utf8');
        if (voor === na) return DL_LIJSTJE.verlopen(items, voor, appYmd(Date.now()));
      }
      throw new Error('deadline-register veranderde tijdens het lezen');
    },
    sluit: async function (t) {
      if (typeof DL_LIJSTJE === 'undefined' || !DL_LIJSTJE || !rolPrimair()) return { u: { niets: 'passief' }, ok: false };
      return DL_LIJSTJE.schrijf({ mag: function () { return rolPrimair(); }, droog: dlDroog, lees: function () { return VV().lees(dlRegister(), 'utf8'); },
        wijzig: function (f) { return VV().wijzig(dlRegister(), f); } }, t);
    } }); }
  catch (e) { logError('kalender', e); return null; }
})();
// wv3679: het kennisbestand van een vondst van de datumdetector (voor de vindzin). Eerst het bronpad uit de vindplaats; staat daar niet
// (meer) het stuk met dit ovis_stuk, dan zoeken onder dezelfde bovenmap in Bronnen/raw_input (de nacht verhuist stukken), met een index
// die 15 min meegaat. Alleen lezen, geen symlink volgen (vault-veilig), ≤ 2 MB; een pad met '..' of absoluut = niets.
const KAL_STUK_MAX = 2 * 1048576;
let kalStukIndex = null;   // { op, top: Map(top → Map(stuk → rel)) }
function kalStukLees(rel) {
  if (typeof rel !== 'string' || !/\.md$/.test(rel) || rel.startsWith('/') || rel.split('/').some(function (x) { return x === '..' || x === '' || x.startsWith('.'); })) return null;
  try { return VV().lees(path.join(VAULT, rel), 'utf8', { max: KAL_STUK_MAX }); } catch (e) { return null; }
}
function kalStukKop(t, stuk) {
  if (typeof t !== 'string' || !t.startsWith('---\novis_stuk:')) return false;
  if (!stuk) return true;
  const e = t.indexOf('\n---', 3);
  return new RegExp('^ovis_stuk:\\s*"?' + stuk + '"?\\s*$', 'm').test(e > 0 ? t.slice(0, e) : t.slice(0, 4096));
}
function kalStukZoek(top, stuk) {
  if (!kalStukIndex || Date.now() - kalStukIndex.op > 15 * 60000) kalStukIndex = { op: Date.now(), top: new Map() };
  let idx = kalStukIndex.top.get(top);
  if (!idx) {
    idx = new Map();
    let n = 0;
    (function loop(rel, diepte, telt) {
      let namen;
      try { namen = fs.readdirSync(path.join(VAULT, rel), { withFileTypes: true }); } catch (e) { return; }
      for (const d of namen) {
        if (d.name.startsWith('.') || n > 20000) continue;
        const r = rel + '/' + d.name;
        if (d.isDirectory()) { if (diepte < 6) loop(r, diepte + 1, telt || d.name === 'raw_input' || d.name === 'Bronnen'); continue; }   // Dirent: een symlink is geen map
        if (!telt || !d.isFile() || !/\.md$/.test(d.name)) continue;
        n++;
        let fd = null;
        try {
          fd = fs.openSync(path.join(VAULT, r), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
          if (!fs.fstatSync(fd).isFile()) continue;
          const b = Buffer.alloc(4096), k = fs.readSync(fd, b, 0, 4096, 0);
          const m = /^ovis_stuk:\s*"?([A-Za-z0-9_-]{1,80})"?\s*$/m.exec(b.toString('utf8', 0, k));
          if (m && !idx.has(m[1])) idx.set(m[1], r);
        } catch (e) { /* onleesbaar: overslaan */ } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) {} }
      }
    })(top, 0, false);
    kalStukIndex.top.set(top, idx);
  }
  return idx.get(stuk) || null;
}
function kalenderStuk(bronpad, stuk) {
  if (stuk != null && !/^[A-Za-z0-9_-]{1,80}$/.test(stuk)) stuk = null;
  const t = kalStukLees(bronpad);
  if (t != null && kalStukKop(t, stuk)) return { pad: bronpad, tekst: t };
  if (!stuk) return null;
  const top = String(bronpad).split('/')[0];
  if (!/^[0-9]{2}_[A-Za-z0-9_-]+$/.test(top)) return null;
  const rel = kalStukZoek(top, stuk);
  const t2 = rel ? kalStukLees(rel) : null;
  return t2 != null && kalStukKop(t2, stuk) ? { pad: rel, tekst: t2 } : null;
}
function kalenderInfo() { if (!kalenderApp) return { aan: false }; try { return kalenderApp.info(); } catch (e) { return { aan: true, fout: true }; } }
appStaat.tellers.kalender = [];
async function appKalender(req, res, a, route, d) {
  if (!kalenderApp) return appWeiger(res, 404, 'Calendar zit niet in deze versie van de pod', 'kalender ontbreekt');
  if (!appTeller('kalender', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens kalender');
  let u;
  try { u = await kalenderApp.app({ methode: req.method, pad: route.replace(/^[A-Z]+ /, ''), nu: Date.now(), body: d }); }   // wv3679: body voor POST /app/kalender/gevonden
  catch (e) { logError('kalender', e); return appWeiger(res, 503, 'De tijdlijn is nu niet te lezen; probeer het zo opnieuw', 'kalender fout'); }
  res._app.reden = String(u.reden || 'kalender').slice(0, 80);
  return appStuur(res, u.status, u.body);
}
// ── einde OVIS Calendar ──
  return { appKalender, kalenderApp, kalenderInfo };
};
