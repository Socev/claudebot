'use strict';
// wv4857 (David 16-12-2026: "alles wat ik kan lezen ook door jou gelezen kan worden"): Socev had geen route naar Davids privé Google Drive.
// De pod heeft al een Drive-koppeling (rclone-remote gdrive:, gebruikt voor back-ups en documenten). Dit is de leeskant van POST /smal/drive:
//   zoek  {zoek, tekst?: true, max ≤ 50}   Drive-zoekvraag op naam (met tekst: ook in de inhoud), nieuwste eerst; prullenbak niet
//   lijst {map?, gedeeld?: true}          één map (zonder map: de hoofdmap; gedeeld: "Gedeeld met mij"), hooguit 500 items
//   lees  {id}                           één bestand als tekst: Google Docs/Slides als tekst, Sheets als csv (eerste blad), pdf via
//                                        pdftotext, docx via document.xml, platte tekst zoals hij is; ≤ 25 MB ophalen, ≤ 200 kB tekst terug
// ALLEEN LEZEN: rclone krijgt hier uitsluitend lsjson, backend query en backend copyid naar een eigen tijdelijke map (Drive → pod). Geen
// enkele opdracht die op Drive schrijft, verplaatst, deelt of verwijdert; de argumenten zijn vaste lijsten (execFile, geen shell).
// De koppeling zelf heeft scope drive (ruimer dan lezen): de witte lijst hier is de echte grens.
// io: { rclone(args, ms) -> Promise<{code, stdout, stderr}>, sh(cmd, args, ms) -> idem (pdftotext/unzip), tmp() -> map, weg(map) }

const path = require('path');
const REMOTE = 'gdrive:';
const MAX_ZOEK = 50;
const MAX_LIJST = 500;
const MAX_TEKST = 200 * 1024;
const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{9,199}$/;   // niet met - beginnen: rclone zou het als vlag lezen
const TEKST_EXT = new Set(['.txt', '.csv', '.tsv', '.md', '.json', '.html', '.htm', '.xml', '.ics', '.vcf', '.log', '.yaml', '.yml']);

// Drive-zoektaal: tekst tussen enkele quotes; \ en ' escapen (zo kan een zoekwoord de vraag niet openbreken).
function qTekst(s) { return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }
function geheel(v, min, max, standaard) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : standaard; }
function soort(mime) {
  const m = String(mime || '');
  if (m === 'application/vnd.google-apps.folder') return 'map';
  if (m.indexOf('application/vnd.google-apps.') === 0) return 'google-' + m.slice(28);
  return m || '?';
}
// Een mappad onder de hoofdmap: geen .., geen stuurtekens, geen remote-voorvoegsel; leading/trailing / weg.
function mapPad(p) {
  const s = String(p == null ? '' : p).trim().replace(/^\/+|\/+$/g, '');
  if (s.length > 500 || /[\u0000-\u001f]/.test(s)) return null;
  if (s.split('/').some(function (d) { return d === '..' || d === '.'; })) return null;
  return s;
}
function knip(t) {
  const b = Buffer.from(String(t), 'utf8');
  if (b.length <= MAX_TEKST) return { tekst: String(t), afgekapt: false };
  return { tekst: b.subarray(0, MAX_TEKST).toString('utf8').replace(/�$/, ''), afgekapt: true };
}
function docxTekst(xml) {
  return String(xml).replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<w:br\/>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function json(stdout) { const j = JSON.parse(String(stdout || '').trim() || '[]'); if (!Array.isArray(j)) throw new Error('geen lijst'); return j; }
function fout(r) { return String(r && r.stderr || '').trim().split('\n').filter(function (l) { return !/NOTICE/.test(l); }).pop() || ('exit ' + (r && r.code)); }

function maak(io) {
  const fs = io.fs || require('fs');

  async function zoek(d) {
    const z = String(d.zoek || '').trim().slice(0, 200);
    if (z.length < 2) return { ok: false, fout: 'zoek: minstens 2 tekens' };
    const max = geheel(d.max, 1, MAX_ZOEK, 25);
    const q = '(name contains ' + qTekst(z) + (d.tekst ? ' or fullText contains ' + qTekst(z) : '') + ') and trashed = false';
    const r = await io.rclone(['backend', 'query', REMOTE, q], 90000);
    if (r.code !== 0) return { ok: false, fout: 'Drive-zoekvraag faalde: ' + fout(r).slice(0, 200) };
    const rijen = json(r.stdout).sort(function (a, b) { return String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')); });
    return { ok: true, zoek: z, in_tekst: !!d.tekst, aantal: Math.min(rijen.length, max), totaal: rijen.length, afgekapt: rijen.length > max,
      bestanden: rijen.slice(0, max).map(function (x) {
        return { naam: x.name, id: x.id, soort: soort(x.mimeType), gewijzigd: x.modifiedTime || null, grootte: x.size != null ? Number(x.size) : null, link: x.webViewLink || null };
      }) };
  }

  async function lijst(d) {
    const p = mapPad(d.map);
    if (p === null) return { ok: false, fout: 'map: pad onder de hoofdmap, zonder .. en hooguit 500 tekens' };
    const args = ['lsjson', REMOTE + p, '--max-depth', '1'];
    if (d.gedeeld) args.push('--drive-shared-with-me');
    const r = await io.rclone(args, 90000);
    if (r.code !== 0) return { ok: false, fout: 'map niet te lezen: ' + fout(r).slice(0, 200) };
    const rijen = json(r.stdout).sort(function (a, b) { return (b.IsDir ? 1 : 0) - (a.IsDir ? 1 : 0) || String(b.ModTime || '').localeCompare(String(a.ModTime || '')); });
    return { ok: true, map: p || '(hoofdmap)', gedeeld: !!d.gedeeld, aantal: Math.min(rijen.length, MAX_LIJST), totaal: rijen.length, afgekapt: rijen.length > MAX_LIJST,
      items: rijen.slice(0, MAX_LIJST).map(function (x) {
        return { naam: x.Name, id: x.ID || null, soort: x.IsDir ? 'map' : soort(x.MimeType), gewijzigd: x.ModTime || null, grootte: x.IsDir ? null : (Number(x.Size) >= 0 ? Number(x.Size) : null) };
      }) };
  }

  async function lees(d) {
    const id = String(d.id || '').trim();
    if (!ID_RE.test(id)) return { ok: false, fout: 'id: het Drive-id uit zoek of lijst' };
    const map = io.tmp();
    try {
      const r = await io.rclone(['backend', 'copyid', REMOTE, id, map + '/', '--drive-export-formats', 'txt,csv', '--max-transfer', '25M', '--cutoff-mode', 'hard'], 120000);
      const namen = fs.readdirSync(map).filter(function (n) { return fs.statSync(path.join(map, n)).isFile(); });
      if (r.code !== 0 || namen.length !== 1) return { ok: false, fout: r.code !== 0 ? 'ophalen faalde (te groot of geen toegang?): ' + fout(r).slice(0, 200) : 'geen bestand opgehaald (is het een map of een snelkoppeling?)' };
      const naam = namen[0], f = path.join(map, naam), ext = path.extname(naam).toLowerCase(), grootte = fs.statSync(f).size;
      let tekst;
      if (TEKST_EXT.has(ext)) tekst = fs.readFileSync(f, 'utf8');
      else if (ext === '.pdf') {
        const p = await io.sh('pdftotext', ['-enc', 'UTF-8', '-layout', f, '-'], 60000);
        if (p.code !== 0) return { ok: false, naam: naam, fout: 'pdf niet als tekst te lezen: ' + fout(p).slice(0, 160) };
        tekst = String(p.stdout || '');
      } else if (ext === '.docx') {
        const u = await io.sh('unzip', ['-p', f, 'word/document.xml'], 60000);
        if (u.code !== 0) return { ok: false, naam: naam, fout: 'docx niet te openen' };
        tekst = docxTekst(u.stdout);
      } else return { ok: false, naam: naam, grootte: grootte, fout: 'dit soort bestand (' + (ext || 'zonder extensie') + ') lees ik niet als tekst; open het via de link uit zoek' };
      const k = knip(tekst);
      return { ok: true, naam: naam, grootte: grootte, tekens: tekst.length, afgekapt: k.afgekapt, tekst: k.tekst };
    } finally { io.weg(map); }
  }

  return {
    actie: async function (d) {
      const o = String(d && d.opdracht || '');
      try {
        if (o === 'zoek') return await zoek(d);
        if (o === 'lijst') return await lijst(d);
        if (o === 'lees') return await lees(d);
      } catch (e) { return { ok: false, fout: 'Drive: ' + String(e && e.message || e).slice(0, 200) }; }
      return { ok: false, fout: 'opdracht: zoek | lijst | lees' };
    }
  };
}

// Standaard-io voor de pod: rclone en hulpprogramma's via execFile (geen shell), eigen tijdelijke map per lezing.
function podIo() {
  const { execFile } = require('child_process'), fs = require('fs'), os = require('os');
  const env = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || '/opt/data', LANG: 'C.UTF-8' };
  if (process.env.RCLONE_CONFIG) env.RCLONE_CONFIG = process.env.RCLONE_CONFIG;
  const draai = function (cmd, args, ms) {
    return new Promise(function (ok) {
      execFile(cmd, args, { env: env, timeout: ms, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' }, function (e, stdout, stderr) {
        ok({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: stdout, stderr: stderr || (e && e.message) || '' });
      });
    });
  };
  return {
    rclone: function (args, ms) { return draai('rclone', args, ms); },
    sh: draai,
    tmp: function () { return fs.mkdtempSync(path.join(os.tmpdir(), 'drive-lees-')); },
    weg: function (m) { try { fs.rmSync(m, { recursive: true, force: true }); } catch (e) {} }
  };
}

module.exports = { maak: maak, podIo: podIo, qTekst: qTekst, mapPad: mapPad, docxTekst: docxTekst, MAX_TEKST: MAX_TEKST };
