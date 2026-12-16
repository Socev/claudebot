#!/usr/bin/env bash
# wv4857: Davids privé-Drive lezen (drive-lezen.js) met een nep-rclone (geen echte Drive, verzonnen bestandsnamen).
# Toetst: alleen lsjson / backend query / backend copyid, zoekwoord kan de Drive-vraag niet openbreken, id en mappad gekeurd,
# tekst/pdf/docx/onbekend, knip op 200 kB, tijdelijke map altijd weg.
set -euo pipefail
cd "$(dirname "$0")/.."
# Bron: geen schrijvende rclone-opdracht
if grep -nE "'(copy|copyto|move|moveto|delete|deletefile|purge|rmdir|rmdirs|mkdir|sync|bisync|touch|rcat|link|settier|cleanup|dedupe|untrash|shortcut|drives|copyurl)'" drive-lezen.js; then echo "ROOD  drive-lezen.js noemt een schrijvende rclone-opdracht"; exit 1; fi
echo "GROEN geen schrijvende rclone-opdracht in drive-lezen.js"
node - <<'JS'
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const M = require('./drive-lezen.js');
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 500) : '')); } }
const aanroepen = [], mappen = [];
let volgende = null;   // {naam, inhoud} voor copyid
const io = {
  rclone: async function (args) {
    aanroepen.push(args);
    if (args[0] === 'backend' && args[1] === 'query') return { code: 0, stdout: JSON.stringify([
      { id: 'idOud00000', name: 'Oud stuk', mimeType: 'application/pdf', modifiedTime: '2025-01-01T00:00:00Z', size: '10', webViewLink: 'https://x/1' },
      { id: 'idNieuw0000', name: 'Nieuw stuk', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-06-01T00:00:00Z', webViewLink: 'https://x/2' }]) };
    if (args[0] === 'lsjson') return { code: 0, stdout: JSON.stringify([{ Name: 'b.txt', ID: 'idB0000000', IsDir: false, Size: 3, MimeType: 'text/plain', ModTime: '2026-01-01' }, { Name: 'Map A', ID: 'idA0000000', IsDir: true, Size: -1, MimeType: 'inode/directory', ModTime: '2025-01-01' }]) };
    if (args[0] === 'backend' && args[1] === 'copyid') {
      if (!volgende) return { code: 1, stderr: 'NOTICE: x\nERROR: max transfer limit reached' };
      fs.writeFileSync(path.join(args[4], volgende.naam), volgende.inhoud); return { code: 0, stdout: '' };
    }
    return { code: 9, stderr: 'onverwacht' };
  },
  sh: function (cmd, args, ms) { return M.podIo().sh(cmd, args, ms); },
  tmp: function () { const m = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-toets-')); mappen.push(m); return m; },
  weg: function (m) { fs.rmSync(m, { recursive: true, force: true }); }
};
const L = M.maak(io);
(async function () {
  let r = await L.actie({ opdracht: 'zoek', zoek: "jaar'rekening\\" });
  const q = aanroepen[aanroepen.length - 1];
  toets('zoek: backend query op gdrive:, quote en backslash ge-escaped', q[0] === 'backend' && q[1] === 'query' && q[2] === 'gdrive:' && q[3] === "(name contains 'jaar\\'rekening\\\\') and trashed = false", q);
  toets('zoek: nieuwste eerst, soort en link', r.ok && r.bestanden[0].naam === 'Nieuw stuk' && r.bestanden[0].soort === 'google-document' && r.bestanden[1].link === 'https://x/1' && r.bestanden[1].grootte === 10, r);
  r = await L.actie({ opdracht: 'zoek', zoek: 'abc', tekst: true, max: 1 });
  toets('zoek met tekst: fullText erbij, max 1 afgekapt', /fullText contains 'abc'/.test(aanroepen[aanroepen.length - 1][3]) && r.aantal === 1 && r.afgekapt && r.totaal === 2, r);
  r = await L.actie({ opdracht: 'zoek', zoek: 'a' });
  toets('zoek: te kort geweigerd', !r.ok, r);
  r = await L.actie({ opdracht: 'lijst', map: '/Werk/Stukken/' });
  toets('lijst: pad zonder voor-/achter-/, mappen eerst', JSON.stringify(aanroepen[aanroepen.length - 1]) === JSON.stringify(['lsjson', 'gdrive:Werk/Stukken', '--max-depth', '1']) && r.items[0].soort === 'map' && r.items[1].grootte === 3, r);
  r = await L.actie({ opdracht: 'lijst', gedeeld: true });
  toets('lijst gedeeld: hoofdmap met --drive-shared-with-me', aanroepen[aanroepen.length - 1].join(' ') === 'lsjson gdrive: --max-depth 1 --drive-shared-with-me' && r.map === '(hoofdmap)', r);
  const n = aanroepen.length;
  for (const p of ['../x', 'a/../../b', 'a/./b', 'a\u0000b', 'x'.repeat(501)]) { r = await L.actie({ opdracht: 'lijst', map: p }); toets('lijst geweigerd: ' + JSON.stringify(p).slice(0, 20), !r.ok, r); }
  for (const id of ['-badvlag000', 'kort', 'a b c d e f g h', 'abc/../../etc', '']) { r = await L.actie({ opdracht: 'lees', id: id }); toets('lees geweigerd id: ' + JSON.stringify(id).slice(0, 20), !r.ok, r); }
  toets('geweigerde invoer riep rclone niet aan', aanroepen.length === n, aanroepen.slice(n));
  volgende = { naam: 'Notitie proef.txt', inhoud: 'regel één\nregel twee' };
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  const c = aanroepen[aanroepen.length - 1];
  toets('lees: copyid naar eigen tijdelijke map, export txt/csv, 25M hard', c.slice(0, 4).join(' ') === 'backend copyid gdrive: idNieuw0000' && c[4].indexOf(os.tmpdir()) === 0 && c.join(' ').indexOf('--drive-export-formats txt,csv --max-transfer 25M --cutoff-mode hard') > 0, c);
  toets('lees txt: tekst terug', r.ok && r.tekst === 'regel één\nregel twee' && r.naam === 'Notitie proef.txt', r);
  volgende = { naam: 'groot.csv', inhoud: 'x'.repeat(M.MAX_TEKST + 10) };
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  toets('lees: knip op 200 kB', r.ok && r.afgekapt && Buffer.byteLength(r.tekst) === M.MAX_TEKST, { afgekapt: r.afgekapt, n: r.tekst && r.tekst.length });
  // docx: echte zip met document.xml
  const zd = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-')); fs.mkdirSync(path.join(zd, 'word'));
  fs.writeFileSync(path.join(zd, 'word', 'document.xml'), '<w:document><w:body><w:p><w:r><w:t>Hallo &amp; dag</w:t></w:r></w:p><w:p><w:r><w:t>Tweede</w:t></w:r></w:p></w:body></w:document>');
  execFileSync('python3', ['-I', '-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.write(sys.argv[2],"word/document.xml"); z.close()', path.join(zd, 'p.docx'), path.join(zd, 'word', 'document.xml')]);
  volgende = { naam: 'Brief.docx', inhoud: fs.readFileSync(path.join(zd, 'p.docx')) }; fs.rmSync(zd, { recursive: true });
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  toets('lees docx: tekst per alinea', r.ok && r.tekst === 'Hallo & dag\nTweede\n', r);
  volgende = { naam: 'kapot.pdf', inhoud: 'geen pdf' };
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  toets('lees kapotte pdf: nette fout', !r.ok && /pdf niet als tekst/.test(r.fout), r);
  volgende = { naam: 'foto.jpg', inhoud: 'x' };
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  toets('lees jpg: niet als tekst, verwijzing naar link', !r.ok && /lees ik niet als tekst/.test(r.fout), r);
  volgende = null;
  r = await L.actie({ opdracht: 'lees', id: 'idNieuw0000' });
  toets('lees: rclone-fout zonder NOTICE-regel', !r.ok && /max transfer limit/.test(r.fout), r);
  toets('alle tijdelijke mappen weg', mappen.length >= 6 && mappen.every(function (m) { return !fs.existsSync(m); }), mappen.filter(function (m) { return fs.existsSync(m); }));
  r = await L.actie({ opdracht: 'verwijder', id: 'idNieuw0000' });
  toets('onbekende opdracht geweigerd', !r.ok, r);
  toets('alle rclone-aanroepen zijn lsjson, backend query of backend copyid', aanroepen.every(function (a) { return a[0] === 'lsjson' || (a[0] === 'backend' && (a[1] === 'query' || a[1] === 'copyid')); }), aanroepen.map(function (a) { return a.slice(0, 2); }));
  console.log(goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { console.log('ROOD  ' + e.stack); process.exit(1); });
JS
