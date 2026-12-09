'use strict';
// server-delen/ovis-intake-stap-router.js — uit server.js geknipt (regels 23133–23168 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { INTAKE_DIR, fs, path, spawn } = S;
// ── OVIS Intake stap 2: de router in de schaduw (wv980, 27-10-2026; bouwplan vault "01_Ontwikkeling/OVIS Intake - één ingang en
// router (bouwplan 24-10-2026).md" § 3.2, § 7 stap 2) ──
// Leest elke 5 min de complete stukken uit intake.sqlite en schrijft per stuk wat hij gedaan zóu hebben (router_stuk, besluit, bestemming).
// Voert niets uit: geen raw_input, geen koerier, geen kaarten, geen model. Schakelaar INTAKE_DIR/router.json {"aan": true, "eigen_adressen": [..]}
// (Davids eigen adressen: een mail van hem is alleen 'aangeleverd door'); ontbreekt het bestand of intake-router.js (terugrol), dan niets.
// Lokale tekst: pdftotext -bbox, OCR met tesseract (nld+eng, hooguit 5 pagina's) in de quarantainemap, docx via unzip; niets verlaat de pod.
function intakeProces(cmd, args, o) {
  o = o || {};
  return new Promise(function (klaar) {
    let k, uit = '', af = false;
    const eind = function (t) { if (!af) { af = true; klaar(t); } };
    try { k = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], cwd: o.cwd }); } catch (e) { return eind(null); }
    const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind(null); }, o.ms || 60000);
    k.stdout.setEncoding('utf8');
    k.stdout.on('data', function (c) { if (uit.length < 4e6) uit += c; });
    k.on('error', function () { clearTimeout(tm); eind(null); });
    k.on('close', function (code) { clearTimeout(tm); eind(code === 0 ? uit : null); });
  });
}
async function intakeOcr(pad, mime, werk) {
  if (mime === 'application/pdf') {
    const r = await intakeProces('pdftoppm', ['-q', '-r', '200', '-l', '5', '-png', pad, path.join(werk, 'p')], { ms: 120000 });
    if (r == null) return null;
    const pngs = fs.readdirSync(werk).filter(function (n) { return /^p-\d+\.png$/.test(n); }).sort();
    const delen = [];
    for (const n of pngs) { const t = await intakeProces('tesseract', [path.join(werk, n), 'stdout', '-l', 'nld+eng', '--psm', '3'], { ms: 120000 }); if (t) delen.push(t); }
    return delen.length ? delen.join('\n') : null;
  }
  return intakeProces('tesseract', [pad, 'stdout', '-l', 'nld+eng', '--psm', '3'], { ms: 120000, cwd: werk });
}
async function intakeDocx(pad) {
  const x = await intakeProces('unzip', ['-p', pad, 'word/document.xml'], { ms: 30000 });
  if (x == null) return null;
  return x.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').slice(0, 2e6);
}
function intakeRouterStand() { try { const j = JSON.parse(fs.readFileSync(path.join(INTAKE_DIR, 'router.json'), 'utf8')); return j && j.aan === true ? j : null; } catch (e) { return null; } }
  return { intakeDocx, intakeOcr, intakeProces, intakeRouterStand };
};
