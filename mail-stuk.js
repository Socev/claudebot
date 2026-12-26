'use strict';
/*
 * mail-stuk.js — het begin van een bijlage als tekst, voor de voorstellen bij een mail en het open vak in Gmail (wv5107, de Mail-extensie deel B). WAAROM: bij "zie bijlage" of een scan van de
 * printer zegt de mail zelf niets; Socev zag dan alleen een bestandsnaam en stelde niets of het verkeerde voor. Alleen op de pod, alles via een pijp: er komt geen bestand op schijf.
 * pdf → pdftotext, een scan → de eerste bladzijde met tesseract; een foto van een bon (jpg, png vanaf 60 kB, wv5144) → rechtop gezet en dan tesseract; docx → pandoc; tekst en agenda-uitnodiging direct. Wat eruit komt is gegeven, zoals de mail.
 */
const { spawn } = require('child_process');
const { icsRegel } = require('./mail-ics.js');
const MAX_BYTES = 15 * 1024 * 1024;
function pijp(bin, args, invoer, ms) {   // → Buffer (leeg bij een fout of tijdgrens)
  return new Promise(function (klaar) {
    let k, uit = [], n = 0; try { k = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: '/nonexistent', LANG: 'C.UTF-8', OMP_THREAD_LIMIT: '1' } }); } catch (e) { return klaar(Buffer.alloc(0)); }
    const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) { /* al weg */ } }, ms);
    k.stdout.on('data', function (c) { if (n < 3e7) { uit.push(c); n += c.length; } }); k.stdin.on('error', function () {}); k.on('error', function () { clearTimeout(tm); klaar(Buffer.alloc(0)); });
    k.on('close', function (code) { clearTimeout(tm); klaar(code === 0 ? Buffer.concat(uit) : Buffer.alloc(0)); });
    k.stdin.end(invoer);
  });
}
// Een telefoonfoto staat vaak op zijn kop (de stand zit in de EXIF); tesseract kijkt daar niet naar en geeft dan wartaal
const FOTO_PY = "import sys,io\nfrom PIL import Image,ImageOps\nImage.MAX_IMAGE_PIXELS=80000000\ni=ImageOps.exif_transpose(Image.open(io.BytesIO(sys.stdin.buffer.read()))).convert('L')\ni.thumbnail((2200,2200))\ni.save(sys.stdout.buffer,'PNG')";
const glad = function (t) { return String(t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); };
// max = hooguit zoveel tekens; ocr = mag een scan (een paar seconden)? → tekst of ''
async function stukTekst(naam, buf, o) {
  o = o || {}; const e = (/\.([a-z0-9]{2,5})$/i.exec(String(naam || '')) || ['', ''])[1].toLowerCase(), max = o.max || 1500; if (!buf || !buf.length || buf.length > MAX_BYTES) return '';
  let t = '';
  if (/BEGIN:VCALENDAR/.test(buf.slice(0, 200).toString('latin1'))) return icsRegel(buf.toString('utf8')) || '';
  const pdf = buf.slice(0, 1024).toString('latin1').includes('%PDF');
  if (pdf) {
    t = glad((await pijp('pdftotext', ['-q', '-l', String(o.bladen || 3), '-layout', '-enc', 'UTF-8', '-', '-'], buf, 20000)).toString('utf8'));
    if (t.replace(/\s/g, '').length < 60 && o.ocr !== false) { const png = await pijp('pdftoppm', ['-q', '-r', '150', '-l', '1', '-gray', '-png', '-'], buf, 20000); t = png.length ? glad((await pijp('tesseract', ['stdin', 'stdout', '-l', 'nld+eng', '--psm', '3'], png, 30000)).toString('utf8')) : ''; }
  } else if (['jpg', 'jpeg', 'png'].includes(e)) {
    if (buf.length < 60000 || o.ocr === false) return '';   // een logo onder een mail
    const png = await pijp('python3', ['-I', '-c', FOTO_PY], buf, 15000); t = png.length ? glad((await pijp('tesseract', ['stdin', 'stdout', '-l', 'nld+eng', '--psm', '3'], png, 30000)).toString('utf8')) : '';
    if (t.replace(/[^\p{L}\p{N}]/gu, '').length < 40) t = '';   // een gewone foto
  } else if (e === 'docx') t = glad((await pijp('pandoc', ['-f', 'docx', '-t', 'plain', '--wrap=none'], buf, 20000)).toString('utf8'));
  else if (['txt', 'csv', 'md', 'xml', 'html', 'htm'].includes(e)) t = glad(buf.toString('utf8').replace(/<[^>]{1,400}>/g, ' '));
  return t.length > max ? t.slice(0, max) + ' […]' : t;
}
module.exports = { stukTekst, pijp };
