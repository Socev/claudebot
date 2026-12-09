// wv4501/wv4516: toets van POST /outlook-bijlage/filter (server.js, uitgeknipt met stubs) + bijlage-filter.py (lezer, geen inhoudsfilter) met verzonnen bestanden.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '..');
const SRV = process.env.SERVER;   // wv4744: zonder SERVER server.js met de delen teruggevouwen (server-delen/)
const s = SRV ? fs.readFileSync(SRV, 'utf8') : require(path.join(__dirname, 'server-bron.js')).plat();
const a = s.indexOf('const BIJLAGE_FILTER_MAX'), b = s.indexOf('async function appMailman(');
if (a < 0 || b < a) { console.log('FOUT route niet gevonden'); process.exit(1); }
let fouten = 0, n = 0;
const ok = (c, t) => { n++; if (!c) { fouten++; console.log('FOUT ' + t); } };
const logs = [];
const maak = new Function('reqPath', 'rolPrimair', 'berichtGeheimOk', 'reqLogExtra', 'spawn', 'path', '__dirname', 'process', 'fs', 'logError',
  s.slice(a, b) + '\nreturn { bijlageFilterIsPad, bijlageFilterRoute };');
const R = maak((req) => req.url, () => true, (d) => d && d.secret === 'goed', (res, o) => logs.push(o), spawn, path, ROOT, process, fs, () => {});
function verzoek(body, methode) {
  return new Promise((klaar) => {
    const req = new EventEmitter(); req.method = methode || 'POST'; req.url = '/outlook-bijlage/filter'; req.headers = {}; req.resume = () => {};
    const res = { writeHead(st) { this.st = st; }, end(x) { klaar({ st: this.st, j: JSON.parse(x) }); } };
    R.bijlageFilterRoute(req, res);
    setImmediate(() => { if (body !== null) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))); req.emit('end'); });
  });
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-'));
function ps2pdf(regels, extra) {
  const ps = '/Helvetica findfont 11 scalefont setfont\n/y 780 def\n/r { 50 y moveto show /y y 16 sub def } def\n' +
    regels.map((x) => '(' + x + ') r').join('\n') + '\n' + (extra || '') + 'showpage\n';
  fs.writeFileSync(path.join(tmp, 'x.ps'), ps);
  execFileSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-sOutputFile=' + path.join(tmp, 'x.pdf'), path.join(tmp, 'x.ps')]);
  return fs.readFileSync(path.join(tmp, 'x.pdf'));
}
const FACTUUR = ['FACTUUR 2026-0999 - Voorbeeldleverancier Kantoorartikelen B.V. te Utrecht', 'Factuurdatum 1 december 2026, vervaldatum 31 december 2026',
  'Omschrijving: 10 dozen printpapier A4 80 gram, 4 tonercartridges zwart, 2 nietmachines', 'Subtotaal EUR 412,50   BTW EUR 86,63   Totaal EUR 499,13',
  'Gelieve het totaalbedrag binnen dertig dagen over te maken onder vermelding van het nummer.'];
(async () => {
  ok(R.bijlageFilterIsPad({ url: '/outlook-bijlage/filter' }) && !R.bijlageFilterIsPad({ url: '/outlook-bijlage' }), 'pad');
  const pdf = ps2pdf(FACTUUR);
  let r = await verzoek({ secret: 'goed', naam: 'Factuur.pdf', bytes_b64: pdf.toString('base64') });
  ok(r.st === 200 && r.j.ok === true && r.j.door === true && r.j.soort === 'pdf' && /Totaal EUR 499,13/.test(r.j.tekst) && /^[0-9a-f]{64}$/.test(r.j.sha256) && /^[0-9a-f]{12}$/.test(r.j.filter), 'factuur door ' + JSON.stringify(r).slice(0, 200));
  ok(r.j.sha256 === require('crypto').createHash('sha256').update(pdf).digest('hex'), 'sha256 over de bytes');
  r = await verzoek({ secret: 'fout', naam: 'Factuur.pdf', bytes_b64: pdf.toString('base64') });
  ok(r.st === 401 && !('tekst' in r.j), 'sleutel');
  r = await verzoek({ naam: 'Factuur.pdf', bytes_b64: pdf.toString('base64') });
  ok(r.st === 401, 'geen sleutel');
  r = await verzoek({ secret: 'goed', naam: '', bytes_b64: pdf.toString('base64') });
  ok(r.st === 400, 'lege naam');
  r = await verzoek({ secret: 'goed', naam: 'x.pdf', bytes_b64: 'A'.repeat(Math.ceil(11 * 1024 * 1024 / 3) * 4 + 8) });
  ok(r.st === 400, 'te groot base64');
  r = await verzoek('{kapot', 'POST');
  ok(r.st === 400, 'geen json');
  r = await verzoek(null, 'GET');
  ok(r.st === 404, 'alleen POST');
  // wv4516: geen inhoudsfilter. Scan (pdf zonder tekstlaag), foto, weinig tekst, notitie in de pdf, lang stuk en verzonnen BSN = door.
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);
  r = await verzoek({ secret: 'goed', naam: 'foto.jpg', bytes_b64: jpg.toString('base64') });
  ok(r.st === 200 && r.j.door === true && r.j.soort === 'jpg' && r.j.tekst === '' && r.j.reden === 'zonder_tekst', 'foto door ' + JSON.stringify(r.j));
  r = await verzoek({ secret: 'goed', naam: 'foto.pdf', bytes_b64: jpg.toString('base64') });
  ok(r.st === 200 && r.j.door === true && r.j.soort === 'jpg', 'soort uit de bytes, niet uit de naam ' + JSON.stringify(r.j));
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(500, 2)]);
  r = await verzoek({ secret: 'goed', naam: 'p.png', bytes_b64: png.toString('base64') });
  ok(r.j.door === true && r.j.soort === 'png', 'png door');
  fs.writeFileSync(path.join(tmp, 'scan.ps'), '0.5 setgray 50 50 400 600 rectfill showpage\n');
  execFileSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-sOutputFile=' + path.join(tmp, 'scan.pdf'), path.join(tmp, 'scan.ps')]);
  const scan = fs.readFileSync(path.join(tmp, 'scan.pdf'));
  r = await verzoek({ secret: 'goed', naam: 'scan.pdf', bytes_b64: scan.toString('base64') });
  ok(r.st === 200 && r.j.door === true && r.j.soort === 'pdf' && r.j.reden === 'zonder_tekst' && /^[0-9a-f]{64}$/.test(r.j.sha256), 'pdf zonder tekstlaag (scan) door ' + JSON.stringify(r.j));
  const kort = ps2pdf(['kort']);
  r = await verzoek({ secret: 'goed', naam: 'kort.pdf', bytes_b64: kort.toString('base64') });
  ok(r.j.door === true && /kort/.test(r.j.tekst), 'weinig tekst door');
  const met = ps2pdf(FACTUUR, '[ /Rect [100 100 200 200] /Contents (notitie) /Subtype /Text /ANN pdfmark\n');
  r = await verzoek({ secret: 'goed', naam: 'Factuur.pdf', bytes_b64: met.toString('base64') });
  ok(r.j.door === true && /Totaal EUR 499,13/.test(r.j.tekst), 'pdf met notitie door ' + JSON.stringify(r.j).slice(0, 120));
  const bsn = ps2pdf(['Verwijsbrief voorbeeld', 'BSN 111222333 geboren 01-01-1950 (verzonnen toetsgegevens)'].concat(FACTUUR));
  r = await verzoek({ secret: 'goed', naam: 'brief.pdf', bytes_b64: bsn.toString('base64') });
  ok(r.j.door === true && /111222333/.test(r.j.tekst), 'pdf met (verzonnen) BSN door, tekst volledig');
  const veel = ps2pdf(Array.from({ length: 45 }, (_, i) => 'Regel ' + i + ' ' + 'x'.repeat(80)).concat(FACTUUR));
  r = await verzoek({ secret: 'goed', naam: 'lang.pdf', bytes_b64: veel.toString('base64') });
  ok(r.j.door === true, 'lang stuk door');
  // docx met weinig tekst en een grote foto = door, tekst uit de XML
  const JSZ = path.join(tmp, 'd'); fs.mkdirSync(path.join(JSZ, 'word', 'media'), { recursive: true });
  fs.writeFileSync(path.join(JSZ, '[Content_Types].xml'), '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
  fs.writeFileSync(path.join(JSZ, 'word', 'document.xml'), '<w:document><w:body><w:p><w:r><w:t>Offerte A &amp; B</w:t></w:r></w:p><w:p><w:r><w:t>&#119;achtwoord&#x3a; proef</w:t></w:r></w:p></w:body></w:document>');
  fs.writeFileSync(path.join(JSZ, 'word', 'media', 'foto.jpg'), Buffer.concat([jpg, Buffer.alloc(300000, 3)]));
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', path.join(tmp, 'o'), JSZ]);
  const docx = fs.readFileSync(path.join(tmp, 'o.zip'));
  r = await verzoek({ secret: 'goed', naam: 'o.docx', bytes_b64: docx.toString('base64') });
  ok(r.j.door === true && r.j.soort === 'docx' && /Offerte A & B/.test(r.j.tekst) && /wachtwoord: proef/.test(r.j.tekst), 'docx met foto en weinig tekst door ' + JSON.stringify(r.j).slice(0, 160));
  // technisch blijft: ander formaat, kapotte zip, leeg, kapotte base64
  r = await verzoek({ secret: 'goed', naam: 'x.zip', bytes_b64: Buffer.from('PK\u0003\u0004rommel').toString('base64') });
  ok(r.st === 200 && r.j.door === false && r.j.tekst === '' && r.j.reden === 'formaat_niet_toegestaan', 'kapotte zip weg ' + JSON.stringify(r.j));
  r = await verzoek({ secret: 'goed', naam: 'x.exe', bytes_b64: Buffer.from('MZ\u0090\u0000rommel').toString('base64') });
  ok(r.j.door === false && r.j.reden === 'formaat_niet_toegestaan', 'uitvoerbaar weg');
  r = await verzoek({ secret: 'goed', naam: 'x.pdf', bytes_b64: '!!!geen-base64' });
  ok(r.st === 200 && r.j.door === false && r.j.reden === 'vorm', 'kapotte base64 ' + JSON.stringify(r.j));
  // geen spoor op /dev/shm
  ok(!fs.readdirSync('/dev/shm').some((f) => f.startsWith('bijlfilter-')), 'tmpfs opgeruimd');
  // log: nooit naam of tekst
  ok(logs.every((o) => !/Factuur|Totaal|foto|111222333|Offerte/.test(JSON.stringify(o))), 'log zonder naam/tekst');
  // werkmap buiten tmpfs = weigeren (nooit bytes op schijf), ook bij een los aangeroepen script
  const cli = require('child_process').spawnSync('python3', ['-I', path.join(ROOT, 'bijlage-filter.py')], { input: JSON.stringify({ naam: 'F.pdf', bytes_b64: pdf.toString('base64') }),
    env: { PATH: process.env.PATH, BIJLAGE_FILTER_WERK: tmp } });
  ok(cli.status === 3 && !String(cli.stdout).includes('door'), 'werkmap buiten /dev/shm geweigerd');
  // een map onder een niet-tmpfs-pad met /dev/shm in de naam telt niet
  fs.mkdirSync(path.join(tmp, 'dev', 'shm', 'x'), { recursive: true });
  const cli2 = require('child_process').spawnSync('python3', ['-I', path.join(ROOT, 'bijlage-filter.py')], { input: JSON.stringify({ naam: 'F.pdf', bytes_b64: pdf.toString('base64') }),
    env: { PATH: process.env.PATH, BIJLAGE_FILTER_WERK: path.join(tmp, 'dev', 'shm', 'x') } });
  ok(cli2.status === 3, 'tmpfs = bestandssysteemtype, niet de naam');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log((fouten ? 'ROOD' : 'GROEN') + ' bijlage-filter: ' + (n - fouten) + '/' + n);
  process.exit(fouten ? 1 : 0);
})();
