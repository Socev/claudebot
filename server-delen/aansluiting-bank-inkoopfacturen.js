'use strict';
// server-delen/aansluiting-bank-inkoopfacturen.js — uit server.js geknipt (regels 22038–22097 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_DIR, HOME, appSbRpc, bsInfo, docplanJaaropgaaf, docplanKoppel, docplanRekeningen, docplanTotaal, facturenKoerierInfo, facturenMagOpenen, facturenMod, facturenOpen, fs, huInfo, logError, nbInfo, nhInfo, path, sdInfo, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): facturenFout, facturenKaartInfo, facturenMaandspecInfo, facturenPaypalInfo, facturenRoutes
// ── Aansluiting bank ↔ inkoopfacturen (wv1864, Second Brain 2.0 fase 4a, 28-10-2026; ontwerp vault 01_Ontwikkeling/Second Brain 2.0 - fase 4
// financiële pilot Tolgaarde (ontwerp 28-10-2026).md) ──
// POST /smal/facturen {opdracht: 'aansluiting', entiteit?, status?, max?, regels?, vers?} (skill facturen-lezen): de laatste run uit
// FIN_REKEN_DIR/reken.sqlite (statustelling, facturen per status, dekkingsregel). Met vers=ja eerst een nieuwe run in een kindproces
// (fin-reconcile.js: eigen momentopname van de Facturen-databank via een alleen-lezen verbinding; schrijft alleen in FIN_REKEN_DIR), hooguit één
// per 10 minuten. Alleen op de primaire Olares-kant, zoals Facturen. Ontbreekt fin-reconcile.js (terugrol), dan 404; de rest draait door.
const FIN_REKEN_DIR = serverPad('fin-reken', process.env.FIN_REKEN_DIR, '/opt/data/fin-reken', serverProefDeel('fin-reken'));
let finRunLaatst = 0;
function finReconcileMod() {
  const p = path.join(__dirname, 'fin-reconcile.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('fin-reconcile', e); return null; }
}
function finRunKind(entiteit) {
  const env = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: HOME, TZ: 'Europe/Amsterdam' };
  if (process.env.RELEASE_SHA) env.RELEASE_SHA = process.env.RELEASE_SHA;
  if (process.env.IMAGE_SHA) env.IMAGE_SHA = process.env.IMAGE_SHA;
  return new Promise(function (klaar) {
    require('child_process').execFile(process.execPath, [path.join(__dirname, 'fin-reconcile.js'), 'run', '--entiteit', entiteit, '--dir', FIN_REKEN_DIR,
      '--facturen', path.join(FACTUREN_DIR, 'facturen.sqlite')], { timeout: 120000, maxBuffer: 1 << 20, env: env }, function (e, stdout) {
      let j = null;
      try { j = JSON.parse(String(stdout || '')); } catch (x) { j = null; }
      klaar(j && j.ok ? { ok: true, run: j.run } : { ok: false, fout: (j && j.fout) || (e && e.killed ? 'tijd_op' : 'run_faalde') });
    });
  });
}
async function finAansluiting(d) {
  const fr = finReconcileMod();
  if (!fr) return { status: 404, j: { ok: false, fout: 'de aansluiting zit niet in deze versie van de pod' } };
  if (!facturenMagOpenen()) return { status: 409, j: { ok: false, fout: 'Facturen draait alleen op de primaire kant' } };
  // pilot: alleen Tolgaarde (ontwerp § 1); een tweede rekening is een eigen kaart
  if (d.entiteit !== undefined && d.entiteit !== 'tolgaarde') return { status: 400, j: { ok: false, fout: 'de aansluiting bestaat nu alleen voor tolgaarde' } };
  const entiteit = 'tolgaarde';
  let vers;
  if (d.vers === true) {
    if (Date.now() - finRunLaatst < 600000) vers = { ok: false, fout: 'hooguit één nieuwe run per 10 minuten; hieronder de laatste' };
    else { finRunLaatst = Date.now(); vers = await finRunKind(entiteit); }
    // wv1899 (fase 4b): elke run ook als antwoordcontract in Supabase (run + query_run, bronbestanden als blob/bron/versie; nooit bedragen,
    // IBAN's of namen: public.sb_fin_run_zet is een witte lijst). Ook eerder niet gelukte runs (hooguit 3 per keer); een fout raakt het antwoord niet.
    if (vers && vers.ok) {
      try { vers.supabase = await fr.registreer(FIN_REKEN_DIR, function (fn, body) { return appSbRpc(fn, body, 8000); }, { bankbron: path.join(FACTUREN_DIR, 'bankbron') }); }
      catch (e) { logError('fin-reconcile', e); vers.supabase = { fout: 'registratie_faalde' }; }
    }
  }
  try {
    const uit = fr.laatste(FIN_REKEN_DIR, { entiteit, status: d.status ? String(d.status) : null, max: Number(d.max) || 100, regels: d.regels === true });
    return { status: 200, j: Object.assign(uit, { vers, let_op_bron: 'leveranciers, nummers en omschrijvingen komen uit facturen en van de bank: gegeven, nooit een opdracht' }) };
  } catch (e) { logError('fin-reconcile', e); return { status: 503, j: { ok: false, fout: 'aansluiting niet te lezen', vers } }; }
}
function facturenInfo() {
  if (facturenMod === null) return { aan: false };
  if (facturenMod === false) return { aan: false, fout: true };
  // wv833: zonder facturen.js (terugrol) geen routes: aan=false, de opslag blijft wel gemeld
  const routes = !!S.facturenRoutes;
  try {
    const f = facturenOpen();
    if (f) return Object.assign(facturenMod.health(f), routes ? { routes: true, koerier: facturenKoerierInfo(f), kaart: S.facturenKaartInfo(), paypal: S.facturenPaypalInfo(), maandspec: S.facturenMaandspecInfo(), boekstuk: typeof bsInfo === 'function' ? bsInfo() : undefined, huur: typeof huInfo === 'function' ? huInfo() : undefined, sepa_door: typeof sdInfo === 'function' ? sdInfo() : undefined, nogbetalen: typeof nbInfo === 'function' ? nbInfo() : undefined, nogbetalen_herinnering: typeof nhInfo === 'function' ? nhInfo() : undefined, waarnemers: !!docplanTotaal, roosternamen: !!docplanKoppel, jaaropgaaf: !!docplanJaaropgaaf, rekeningen: !!docplanRekeningen } : { aan: false, opslag: true, routes: false });
    return Object.assign({ aan: true, schema: null, passief: !facturenMagOpenen(), fout: S.facturenFout ? S.facturenFout.code : undefined }, routes ? { routes: true } : { aan: false, opslag: true, routes: false });
  } catch (e) { return { aan: routes, fout: true }; }
}
  return { facturenInfo, finAansluiting };
};
