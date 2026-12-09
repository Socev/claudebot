'use strict';
// server-delen/maandklok-herstelproef.js — uit server.js geknipt (regels 26576–26643 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KLOKKEN_DIR, SB2_SRC, SERVER_ECHT, crypto, fs, logError, nachtketenInfo, onderhoud, ovis, ovisAms, ovisBoxRij, ovisLoopt, ovisStaatLees, ovisStaatZet, path, rolPrimair, schrijfLog, uitrolWacht, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu, ovisKaartenAan
// ── wv2016 (SB2 fase 6b): maandklok van de herstelproef (waarom, moment en proefdag in sb2-nacht.js maakMaandRonde) ──
// Elke 5 min (echte pod, rol primair, schakelaar aan): vanaf de eerste zondag van de maand 10:00–22:59 (inhalen tot 2 dagen later), één
// ronde per maand op de kopie van de 1e: socev-run --naam sb2-herstelproef --max-min 30 -- herstelproef.py draai --dag <JJJJ-MM-01> --klok.
// Zonder --hartslag: het script stempelt sb2_herstelproef zelf (alleen bij groen) en schrijft rood als één box-rij (--klok: dan exit 0, zodat
// socev-run geen tweede rij + bericht maakt). Niet tijdens de onderhoudsstand, een wachtende uitrol of een lopende nachtketen (die
// schrijft de reconcile-referentie). /health.sb2_herstelproef.lopend telt in uitrol.sh mee. Schakelaar
// scripts-staat/sb2-herstelproef/klok.json {"aan": true} (van claude, gewoon bestand; standaard uit). Is socev-run zelf niet te starten,
// dan meldt niemand anders het: één box-rij (alleen de foutsoort).
const SB2_HP_DIR = '/opt/data/scripts-staat/sb2-herstelproef';
function sb2HerstelproefKlokAan() {
  try {
    const p = path.join(SB2_HP_DIR, 'klok.json');
    const st = fs.lstatSync(p);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) return false;
    return JSON.parse(fs.readFileSync(p, 'utf8')).aan === true;
  } catch (e) { return false; }
}
const sb2HerstelproefKlok = (function () {
  const p = path.join(__dirname, 'sb2-nacht.js');
  if (!fs.existsSync(p)) return null;
  try {
    const m = require(p);
    return typeof m.maakMaandRonde === 'function' ? m.maakMaandRonde({ naam: 'sb2-herstelproef', maxMin: 30, vanUur: 10, totUur: 23, inhaalDagen: 2,
      staatBestand: path.join(KLOKKEN_DIR, 'sb2-herstelproef.json'), socevRun: '/opt/data/scripts/huidig/bin/socev-run', env: process.env,
      aan: sb2HerstelproefKlokAan,
      argv: function (dag) { return ['python3', '-I', SB2_SRC + '/herstelproef.py', 'draai', '--dag', dag, '--klok']; } }) : null;
  } catch (e) { logError('sb2-herstelproef-klok', e); return null; }
})();
function sb2HerstelproefInfo() {
  if (!sb2HerstelproefKlok) return { aan: false, module: false, lopend: 0 };
  try { return Object.assign(sb2HerstelproefKlok.info(), { aan: sb2HerstelproefKlokAan() }); } catch (e) { return { fout: true, lopend: 0 }; }
}
async function sb2HerstelproefTik() {
  if (!sb2HerstelproefKlok || !SERVER_ECHT || !rolPrimair()) return;
  const ctx = { ams: ovisAms(), mag: function () {
    if (onderhoud.stand().aan || uitrolWacht().wacht) return false;
    try { return !(nachtketenInfo().lopend > 0); } catch (e) { return true; }
  } };
  try {
    const u = await sb2HerstelproefKlok.tik(ctx);
    if (!u) return;
    schrijfLog(S.nu() + ' sb2-herstelproef ' + velden({ dag: u.dag, exit: u.exit, ms: u.ms }));
    if (u.fout) {
      const t = ovisAms();
      ovisBoxRij('\n## [herstelproef] ' + t.klok + ' — maandklok herstelproef ' + u.dag + ': socev-run niet te starten (automatisch, wv2016)\n- status: open\n- van: pod (sb2-herstelproef-klok)\n' +
        '- gemeten: exit ' + u.exit + ', ' + String(u.fout).replace(/[^\w .:-]/g, '').slice(0, 80) + '. Deze maand geen nieuwe poging (stand in /health.sb2_herstelproef).\n' +
        '- voorstel: /opt/data/scripts/huidig/bin/socev-run nakijken en de proef met de hand draaien (herstelproef.py draai --dag ' + u.dag + ').\n');
    }
  } catch (e) { logError('sb2-herstelproef-tik', e); }
}
if (sb2HerstelproefKlok && SERVER_ECHT) { setInterval(function () { sb2HerstelproefTik(); }, 5 * 60000).unref(); }
// managers.js soort script: Nu draaien (geen stempel, geen box-rij; het rapport gaat via managers.js naar de machinekamer)
function ovisStartScript(m) {
  if (!ovis || m.id !== 'bibliothecaris') throw new Error('onbekend script');
  const job = 'ovis' + crypto.randomBytes(6).toString('hex');
  const klaar = ovis.bibliothecaris({ afroep: true }).then(function (b) {
    ovisStaatZet({ afroep: { t: new Date().toISOString(), zin: b.zin, open: b.open } });
    return { ok: true, zin: b.zin, open: b.open, nieuw: b.nieuw };
  }, function (e) { logError('ovis-afroep', e); return { ok: false, error: String(e && e.message || e).slice(0, 160) }; });
  return { job_id: job, klaar: klaar };
}
function ovisInfo() {
  if (!ovis) return { aan: false };
  const s = ovisStaatLees();
  return { aan: true, echt: SERVER_ECHT, loopt: ovisLoopt.nu, dag: s.dag || null, nacht: s.nacht || null, nacht_datum: s.nacht_datum || null,
    biblio: s.biblio ? { t: s.biblio.t, uitkomst: s.biblio.uitkomst, open: s.biblio.open, nieuw: s.biblio.nieuw } : null, biblio_datum: s.biblio_datum || null,
    kaarten: { aan: S.ovisKaartenAan(), laatst: s.kaarten || null, knop: s.knop || null } };
}
  return { ovisInfo, ovisStartScript, sb2HerstelproefInfo };
};
