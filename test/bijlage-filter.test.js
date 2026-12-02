// wv4501: toets van POST /outlook-bijlage/filter (server.js, uitgeknipt met stubs) + bijlage-filter.py met verzonnen bestanden.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '..');
const SRV = process.env.SERVER || path.join(ROOT, 'server.js');
const s = fs.readFileSync(SRV, 'utf8');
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
  // weigeringen door het meeleespod-filter
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);
  r = await verzoek({ secret: 'goed', naam: 'foto.pdf', bytes_b64: jpg.toString('base64') });
  ok(r.st === 200 && r.j.door === false && r.j.reden === 'beeld' && r.j.tekst === '', 'jpg met pdf-naam = beeld ' + JSON.stringify(r.j));
  const leeg = ps2pdf(['kort']);
  r = await verzoek({ secret: 'goed', naam: 'scan.pdf', bytes_b64: leeg.toString('base64') });
  ok(r.st === 200 && r.j.door === false && r.j.reden === 'pdf_geen_tekstlaag', 'pdf zonder tekstlaag ' + JSON.stringify(r.j));
  r = await verzoek({ secret: 'goed', naam: 'x.zip', bytes_b64: Buffer.from('PK\u0003\u0004rommel').toString('base64') });
  ok(r.st === 200 && r.j.door === false && r.j.tekst === '', 'zip/rommel weg ' + JSON.stringify(r.j));
  r = await verzoek({ secret: 'goed', naam: 'x.pdf', bytes_b64: '!!!geen-base64' });
  ok(r.st === 200 && r.j.door === false && r.j.reden === 'vorm', 'kapotte base64 ' + JSON.stringify(r.j));
  // pdf met een notitie (annotatie) = weg
  const met = ps2pdf(FACTUUR, '[ /Rect [100 100 200 200] /Contents (geheim) /Subtype /Text /ANN pdfmark\n');
  r = await verzoek({ secret: 'goed', naam: 'Factuur.pdf', bytes_b64: met.toString('base64') });
  ok(r.st === 200 && r.j.door === false && r.j.reden === 'pdf_opmerkingen', 'pdf met notitie ' + JSON.stringify(r.j));
  // geen spoor op /dev/shm
  ok(!fs.readdirSync('/dev/shm').some((f) => f.startsWith('bijlfilter-')), 'tmpfs opgeruimd');
  // log: nooit naam of tekst
  ok(logs.every((o) => !/Factuur|Totaal|foto/.test(JSON.stringify(o))), 'log zonder naam/tekst');
  // zonder pypdf = fail-closed (geen door)
  process.env.BIJLAGE_FILTER_PYLIB = path.join(tmp, 'leeg');
  r = await verzoek({ secret: 'goed', naam: 'Factuur.pdf', bytes_b64: pdf.toString('base64') });
  ok(r.j.door !== true, 'zonder pypdf geen door ' + JSON.stringify(r.j).slice(0, 120));
  delete process.env.BIJLAGE_FILTER_PYLIB;
  // werkmap buiten tmpfs = weigeren (nooit bytes op schijf), ook bij een los aangeroepen script
  const cli = require('child_process').spawnSync('python3', ['-I', path.join(ROOT, 'bijlage-filter.py')], { input: JSON.stringify({ naam: 'F.pdf', bytes_b64: pdf.toString('base64') }),
    env: { PATH: process.env.PATH, BIJLAGE_FILTER_WERK: tmp, BIJLAGE_FILTER_PYLIB: '/opt/data/bijlage-filter/pylib' } });
  ok(cli.status === 3 && !String(cli.stdout).includes('door'), 'werkmap buiten /dev/shm geweigerd');
  // een map onder een niet-tmpfs-pad met /dev/shm in de naam telt niet
  fs.mkdirSync(path.join(tmp, 'dev', 'shm', 'x'), { recursive: true });
  const cli2 = require('child_process').spawnSync('python3', ['-I', path.join(ROOT, 'bijlage-filter.py')], { input: JSON.stringify({ naam: 'F.pdf', bytes_b64: pdf.toString('base64') }),
    env: { PATH: process.env.PATH, BIJLAGE_FILTER_WERK: path.join(tmp, 'dev', 'shm', 'x'), BIJLAGE_FILTER_PYLIB: '/opt/data/bijlage-filter/pylib' } });
  ok(cli2.status === 3, 'tmpfs = bestandssysteemtype, niet de naam');
  // kopie gelijk aan de meeleespod (als de werkboom er is)
  const mp = '/opt/data/meeleespod/meeleespod/bijlagen.py';
  if (fs.existsSync(mp)) ok(fs.readFileSync(mp, 'utf8') === fs.readFileSync(path.join(ROOT, 'meelees-bijlagen.py'), 'utf8'), 'meelees-bijlagen.py = meeleespod/bijlagen.py');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log((fouten ? 'ROOD' : 'GROEN') + ' bijlage-filter: ' + (n - fouten) + '/' + n);
  process.exit(fouten ? 1 : 0);
})();
