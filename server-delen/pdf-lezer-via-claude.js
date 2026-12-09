'use strict';
// server-delen/pdf-lezer-via-claude.js — uit server.js geknipt (regels 24048–24145 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { crypto, facturenOpen, facturenRoutes, fs, intakeProces, logError, ovisBoxRij, path, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── PDF-lezer via de Claude-API (wv1431, 27-10-2026; bouwplan vault "01_Ontwikkeling/PDF-verwerking via Claude (bouwplan 27-10-2026).md") ──
// pdf-lezer.js leest een PDF met Claude (Messages API, één aanroep per stuk: velden + entiteit, voor Intake ook markdown). In deze stap
// alleen IN DE SCHADUW naast de Facturen-koerier (io.pdfSchaduw) en de Intake-router (o.pdfSchaduw): velden, sha256 en verschilvlaggen naar
// PDF_LEZER_DIR/schaduw.jsonl, verbruik zonder tekst naar verbruik.jsonl; in de app verandert niets. Schakelaar PDF_LEZER_DIR/pdf-lezer.json
// ({"aan": true, "schaduw": true}; ontbreekt hij: uit). Sinds wv1921 live per aanroeper: "live": {"facturen": true, "intake": true}; terug
// naar de oude lezer = die aanroeper op false (binnen een minuut, zonder herstart). Ontbreekt pdf-lezer.js (terugrol), dan niets en pdf_lezer.aan=false in /health.
// SLEUTEL (review B1): kluisnaam anthropic_api_key_pdf, NIET op de witte lijst (dus nooit in process.env of bij een kind). De pod leest hem op
// het moment van gebruik via de Management-API (zelfde route als bankSleutels), 10 min in het geheugen (ontbreekt hij: 2 min), en geeft hem
// alleen als expliciete apiKey aan de SDK. SDK: @anthropic-ai/sdk uit het image, anders uit de brug PDF_LEZER_DIR/vendor (tot het image
// hem heeft; zelfde versie als package.json). Lokale lezing als controle (wv3762: geen patiëntregel meer): pdftotext/pdfinfo/pdftoppm/tesseract op een
// tijdelijk bestand in PDF_LEZER_DIR/tmp (0700), meteen weer weg.
const PDF_LEZER_DIR = serverPad('pdf_lezer', process.env.PDF_LEZER_DIR, '/opt/data/pdf-lezer', serverProefDeel('pdf-lezer'));
const PDF_SLEUTEL_NAAM = 'anthropic_api_key_pdf';
let pdfSleutelCache = null;   // { w, tot }; alleen in het geheugen
async function pdfSleutel() {
  if (pdfSleutelCache && Date.now() < pdfSleutelCache.tot) return pdfSleutelCache.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + PDF_SLEUTEL_NAAM + "'", { ua: 'socev-pdf-lezer/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  pdfSleutelCache = { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 };
  return pdfSleutelCache.w;
}
function pdfSdk() {
  const klasse = function (x) { return x && (x.Anthropic || x.default || x); };
  try { return { klasse: klasse(require('@anthropic-ai/sdk')), bron: 'image' }; } catch (e) {}
  try { return { klasse: klasse(require('module').createRequire(path.join(PDF_LEZER_DIR, 'vendor', 'package.json'))('@anthropic-ai/sdk')), bron: 'brug' }; }
  catch (e) { return null; }
}
// Een PDF even op schijf voor pdfinfo/pdftoppm (die lezen geen stdin); map 0700, bestand 0600, altijd weer weg.
async function pdfTijdelijk(bytes, fn) {
  const map = path.join(PDF_LEZER_DIR, 'tmp', crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(map, { recursive: true, mode: 0o700 });
  try { const p = path.join(map, 'stuk.pdf'); fs.writeFileSync(p, bytes, { mode: 0o600 }); return await fn(p, map); }
  finally { try { fs.rmSync(map, { recursive: true, force: true }); } catch (e) { logError('pdf-lezer-tmp', e); } }
}
const pdfLezer = (function () {
  const p = path.join(__dirname, 'pdf-lezer.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: PDF_LEZER_DIR, sleutel: pdfSleutel, sdk: pdfSdk,
      kern: require(path.join(__dirname, 'facturen-kern.js')), patientpoort: require(path.join(__dirname, 'intake', 'patientpoort.js')),
      paginas: function (bytes) { return pdfTijdelijk(bytes, async function (f) { const t = await intakeProces('pdfinfo', [f], { ms: 15000 }); const m = t && /^Pages:\s+(\d+)/m.exec(t); return m ? Number(m[1]) : null; }); },
      // intakeProces kapt stil af op 4 MB: dan afgekapt (de lezer sluit dan, review wv1431 ZOU 3)
      pdftotext: function (bytes) { return pdfTijdelijk(bytes, async function (f) { const t = await intakeProces('pdftotext', ['-q', '-layout', '-enc', 'UTF-8', f, '-'], { ms: 60000 }); return t == null ? { ok: false } : { ok: true, tekst: t, afgekapt: t.length >= 4e6 }; }); },
      // pagina's met een beeld (pdfimages -list, kolom page); null = mislukt (de lezer leest dan zonder controletekst)
      beeldPaginas: function (bytes) { return pdfTijdelijk(bytes, async function (f) { const t = await intakeProces('pdfimages', ['-list', f], { ms: 30000 }); if (t == null) return null;
        const p = new Set(); t.split('\n').slice(2).forEach(function (r) { const m = /^\s*(\d+)\s/.exec(r); if (m) p.add(Number(m[1])); }); return Array.from(p).sort(function (a, b) { return a - b; }); }); },
      // OCR per gevraagde pagina, in dezelfde volgorde; een pagina die niet lukt geeft null (de lezer leest dan met minder controletekst)
      ocr: function (bytes, paginas) {
        return pdfTijdelijk(bytes, async function (f, map) {
          const per = [];
          for (const n of paginas) {
            const r = await intakeProces('pdftoppm', ['-q', '-r', '200', '-f', String(n), '-l', String(n), '-png', f, path.join(map, 'p' + n)], { ms: 120000 });
            const png = r == null ? null : fs.readdirSync(map).find(function (x) { return x.indexOf('p' + n + '-') === 0 && /\.png$/.test(x); });
            per.push(png ? await intakeProces('tesseract', [path.join(map, png), 'stdout', '-l', 'nld+eng', '--psm', '3'], { ms: 120000 }) : null);
          }
          return { per };
        });
      },
      melding: function (t) { ovisBoxRij('\n## [log] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — ' + t + '\n- status: open\n- van: pod:pdf-lezer\n'); },
      log: function (r) { schrijfLog(S.nu() + ' pdf-lezer ' + r); }, fout: logError });
  } catch (e) { logError('pdf-lezer', e); return null; }
})();
// Entiteiten voor de leesopdracht (sleutel, naam, KvK, aliassen) uit de Facturen-database; 10 min in het geheugen.
let pdfEntCache = null;
function pdfEntiteiten() {
  if (pdfEntCache && Date.now() - pdfEntCache.op < 10 * 60000) return pdfEntCache.l;
  let l = [];
  try {
    const fdb = facturenRoutes ? facturenOpen() : null;
    if (fdb) l = fdb.db.prepare('SELECT sleutel, naam, naam_kort, kvk, aliassen FROM entiteit WHERE actief = 1 ORDER BY sleutel').all().map(function (e) {
      let al = []; try { al = JSON.parse(e.aliassen || '[]') || []; } catch (x) { al = []; }
      return { sleutel: e.sleutel, naam: e.naam, naam_kort: e.naam_kort, kvk: e.kvk || null, aliassen: Array.isArray(al) ? al : [] };
    });
    // wv1921: de tekstankers (oude namen, bijv. van de eenmanszaak) ook in de leesopdracht, zodat Claude de geadresseerde herkent
    if (fdb) for (const a of fdb.db.prepare('SELECT tekst, entiteit FROM tekstanker WHERE actief = 1').all()) { const e = l.find(function (x) { return x.sleutel === a.entiteit; }); if (e && e.aliassen.indexOf(a.tekst) < 0) e.aliassen.push(a.tekst); }
  } catch (e) { logError('pdf-lezer-entiteiten', e); }
  pdfEntCache = { op: Date.now(), l };
  return l;
}
function pdfSchaduw(job) { if (!pdfLezer || !rolPrimair()) return false; job.entiteiten = pdfEntiteiten(); return pdfLezer.schaduw(job); }
// wv1921: live per aanroeper (pdf-lezer.json "live"). Facturen vóór de transactie van de koerier; Intake bij het schrijven van het kennisbestand.
// Uit, geen module of niet primair → null / { ok:false }: de aanroeper leest lokaal zoals voorheen.
async function pdfLive(job) { if (!pdfLezer || !rolPrimair() || !pdfLezer.isLive('facturen')) return null; job.entiteiten = pdfEntiteiten(); return pdfLezer.liveFacturen(job); }
async function pdfLeesIntake(pad) {
  if (!pdfLezer || !rolPrimair() || !pdfLezer.isLive('intake')) return { ok: false, terugval: 'uit' };
  let bytes; try { bytes = fs.readFileSync(pad); } catch (e) { return { ok: false, terugval: 'niet_te_lezen' }; }
  return pdfLezer.leesIntake(bytes, { entiteiten: pdfEntiteiten() });
}
function pdfLezerInfo() { if (!pdfLezer) return { aan: false, module: false }; try { return pdfLezer.health(); } catch (e) { return { fout: true }; } }
let pdfBatchOp = 0;
async function pdfBatchTik() {
  if (!pdfLezer || !rolPrimair() || Date.now() - pdfBatchOp < 15 * 60000) return;
  pdfBatchOp = Date.now();
  try { const u = await pdfLezer.batchTik(); if (u && (u.opgehaald || u.ingediend || u.fout)) schrijfLog(S.nu() + ' pdf-lezer batch ' + velden(u)); } catch (e) { logError('pdf-lezer-batch', e); }
}
  return { pdfBatchTik, pdfLeesIntake, pdfLezerInfo, pdfLive, pdfSchaduw, pdfSdk, pdfSleutel, pdfTijdelijk };
};
