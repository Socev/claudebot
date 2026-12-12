#!/usr/bin/env bash
# Toetst wv4759: Socev publiceert zelf een pagina op Davids vraag (docs-delen.js socevPubliceer/socevIntrekken) en de poort van de smalle
# route (server-delen/smal-state-smal-sync.js smalPubliceer: registerrij aan, alleen een lopende hoofdkanaalbeurt van David, geen beurtpas).
# Nep-D1 en een tijdelijke vault: raakt de echte vault en Cloudflare niet. Verzonnen toetsdata. Gebruik: bash test/socev-publiceer.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const S = require('./secondbrain.js'), D = require('./docs-delen.js');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); }
const bsnMasker = (function () {
  const sv = require(path.resolve('test/server-bron.js')).plat();
  const knip = (a, z) => { const i = sv.indexOf(a), j = sv.indexOf(z, i); if (i < 0 || j < 0) throw new Error('niet gevonden: ' + a); return sv.slice(i, j); };
  return new Function(knip('const APP_BSN_MASKER', '\n') + '\n' + knip('function appElfproef(', '\nfunction appBsnAchtig(') + '\nreturn function (t) { return appBsnMasker(t, \'[BSN]\'); };')();
})();
(async function () {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'publ4759-'));
  const V = path.join(W, 'vault'), DD = path.join(W, 'docs');
  const zet = (p, t) => { fs.mkdirSync(path.dirname(path.join(V, p)), { recursive: true }); fs.writeFileSync(path.join(V, p), t); };
  const pagina = '<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Weekend · Proefstad</title><style>body{color:#22262e;background:#f7f3ec}.a{border-top:3px solid #c8962e}</style></head>' +
    '<body><header><h1>Proefstad</h1></header><main><p>Twee nachten met Mama en de kinderen. Op maandag is Mama jarig.</p></main></body></html>';
  zet('20_Prive/Reizen/Weekend.html', pagina);
  zet('20_Prive/Reizen/Svg.html', '<html><head><title>Met tekening</title></head><body><svg viewBox="0 0 10 10" role="img"><rect width="10" height="10" fill="#c8962e"/></svg></body></html>');
  zet('20_Prive/Reizen/SvgOn.html', '<html><head><title>x</title></head><body><svg onload="x()"><rect/></svg></body></html>');
  zet('20_Prive/Reizen/Plan.md', '# Plan Proefstad\n\nWe gaan **samen**.\n');
  zet('20_Prive/Reizen/Script.html', '<html><head><title>x</title></head><body><script>alert(1)</script></body></html>');
  zet('20_Prive/Reizen/Onclick.html', '<html><head><title>x</title></head><body><p onclick="x()">x</p></body></html>');
  zet('20_Prive/Reizen/Meta.html', '<html><head><meta http-equiv="refresh" content="0;url=https://example.org"><title>x</title></head><body>x</body></html>');
  zet('20_Prive/Reizen/Sleutel.html', '<html><head><title>x</title></head><body><p>Token: abcd_Qw3rTy7uIo9pAs1dFg5hJk2lZx4cVb6nM8qW0eR</p></body></html>');
  zet('20_Prive/Reizen/Iban.md', '# x\n\nRekening NL91ABNA0417164300\n');
  zet('00_Systeem/Iets.md', '# x\n');
  zet('10_Zakelijk/Tolgaarde/Personeel/Iemand.md', '# x\n');
  zet('20_Prive/Herinneringen/2020.md', '# x\n');
  fs.symlinkSync(path.join(W, 'buiten.md'), path.join(V, '20_Prive/Reizen/Link.md')); fs.writeFileSync(path.join(W, 'buiten.md'), '# geheim buiten de vault\n');
  const db = new Map(); let d1Stuk = false;
  const d1 = async (sql, p) => {
    if (d1Stuk) return { ok: false, rijen: null };
    if (/^INSERT INTO deel /.test(sql)) { const oud = db.get(p[0]); db.set(p[0], { slug: p[0], soort: p[1], titel: p[2], html: p[3], sinds: oud ? oud.sinds : p[4], bijgewerkt: p[5] }); return { ok: true, rijen: [] }; }
    if (/^DELETE FROM deel /.test(sql)) { db.delete(p[0]); return { ok: true, rijen: [] }; }
    if (/^DELETE FROM deel_/.test(sql)) return { ok: true, rijen: [] };
    if (/^SELECT soort, access_app FROM deel WHERE slug = \?1$/.test(sql)) { const r = db.get(p[0]); return { ok: true, rijen: r ? [{ soort: r.soort, access_app: null }] : [] }; }
    if (/^SELECT slug, soort, titel, sinds, bijgewerkt FROM deel/.test(sql)) return { ok: true, rijen: Array.from(db.values()) };
    throw new Error('onbekende sql ' + sql);
  };
  const VV = require('./vault-veilig.js');
  const dd = D.maak({ dir: DD, vault: V, host: 'deel.socev.dev', fout: () => {}, bron: () => null, masker: S.masker, bsnMasker, isVastDicht: S.isVastDicht,
    isVerborgen: S.isVerborgen, hmac: (p) => crypto.createHmac('sha256', 'proef').update(p).digest('hex').slice(0, 16), d1,
    lees: (p) => VV.lees(p, 'utf8') });
  const P = (pad) => dd.socevPubliceer({ pad });
  let r = await P('20_Prive/Reizen/Weekend.html');
  toets('1 html uit Privé/Reizen: 200, link op deel.socev.dev/p/, titel uit <title>', r.status === 200 && /^https:\/\/deel\.socev\.dev\/p\/[A-Za-z0-9_-]{22}$/.test(r.j.url) && r.j.titel === 'Weekend · Proefstad' && r.j.bijgewerkt === false, r);
  const slug1 = r.j.url.split('/').pop(), rij = db.get(slug1);
  toets('1 D1: openbaar, html as-is met noindex erbij', rij && rij.soort === 'openbaar' && rij.html.indexOf('Twee nachten met Mama') > 0 && /<meta name="robots" content="noindex, nofollow">/.test(rij.html), rij && rij.html.slice(0, 200));
  const reg = JSON.parse(fs.readFileSync(path.join(DD, 'gedeeld.json'), 'utf8'));
  toets('1 register: door socev, geen pad of tekst erin, 0600', reg.delingen.length === 1 && reg.delingen[0].door === 'socev' && JSON.stringify(reg).indexOf('Reizen') < 0 && (fs.statSync(path.join(DD, 'gedeeld.json')).mode & 0o777) === 0o600, reg);
  zet('20_Prive/Reizen/Weekend.html', pagina.replace('Twee nachten', 'Drie nachten'));
  r = await P('20_Prive/Reizen/Weekend.html');
  toets('2 opnieuw publiceren = zelfde link, bijgewerkt', r.status === 200 && r.j.url.split('/').pop() === slug1 && r.j.bijgewerkt === true && db.get(slug1).html.indexOf('Drie nachten') > 0, r);
  r = await P('20_Prive/Reizen/Plan.md');
  toets('3 markdown wordt gerenderd (eigen link, titel uit kop)', r.status === 200 && r.j.titel === 'Plan Proefstad' && r.j.url.split('/').pop() !== slug1 && /<strong>samen<\/strong>/.test(db.get(r.j.url.split('/').pop()).html), r);
  const g = await dd.app('GET /app/docs/gedeeld', {}, {});
  toets('3 beide staan in Docs › Gedeeld', g.status === 200 && g.j.delingen.length === 2, g.j);
  for (const [pad, st, naam] of [['20_Prive/Reizen/Script.html', 422, 'script'], ['20_Prive/Reizen/Onclick.html', 422, 'onclick'], ['20_Prive/Reizen/Meta.html', 422, 'meta refresh'],
    ['20_Prive/Reizen/SvgOn.html', 422, 'svg met onload'], ['20_Prive/Reizen/Sleutel.html', 422, 'sleutel'],
 ['20_Prive/Reizen/Iban.md', 422, 'IBAN'], ['00_Systeem/Iets.md', 403, '00_Systeem'], ['10_Zakelijk/Tolgaarde/Personeel/Iemand.md', 403, 'personeel'],
    ['20_Prive/Herinneringen/2020.md', 403, 'herinneringen'], ['20_Prive/Reizen/Link.md', 404, 'symlink naar buiten'], ['../buiten.md', 400, '..'], ['20_Prive/Reizen/Weekend.txt', 400, 'extensie'],
    ['/opt/data/AI_SecondBrain/../x.md', 400, 'absoluut met ..'], ['20_Prive/Reizen/Bestaat-niet.md', 404, 'bestaat niet']]) {
    const n = db.size; r = await P(pad);
    toets('4 weigert ' + naam + ' (' + st + '), niets in D1', r.status === st && r.j.ok === false && db.size === n, r);
  }
  r = await P('20_Prive/Reizen/Svg.html'); toets('4 inline svg-tekening mag (zoals de Keulen-pagina)', r.status === 200, r);
  await dd.socevIntrekken({ pad: '20_Prive/Reizen/Svg.html' });
  d1Stuk = true; zet('20_Prive/Reizen/Nieuw.html', pagina);
  r = await P('20_Prive/Reizen/Nieuw.html');
  const reg2 = JSON.parse(fs.readFileSync(path.join(DD, 'gedeeld.json'), 'utf8'));
  toets('5 D1 faalt: 502 en het register is teruggezet', r.status === 502 && reg2.delingen.length === 2, r); d1Stuk = false;
  // Codex MOET 1: IBAN verstopt in CSS content: of in een attribuut
  zet('20_Prive/Reizen/Css.html', '<html><head><title>x</title><style>.x::before{content:"NL91ABNA0417164300"}</style></head><body><p class="x">x</p></body></html>');
  zet('20_Prive/Reizen/Attr.html', '<html><head><title>x</title></head><body><p title="NL91ABNA0417164300">x</p></body></html>');
  for (const pad of ['20_Prive/Reizen/Css.html', '20_Prive/Reizen/Attr.html']) { const n = db.size; r = await P(pad); toets('5 IBAN in ' + pad.split('/').pop() + ' geweigerd', r.status === 422 && db.size === n, r); }
  // Codex MOET 2: A faalt terwijl B intussen slaagt → B blijft in het register
  zet('20_Prive/Reizen/A.html', pagina); zet('20_Prive/Reizen/B.html', pagina.replace('Proefstad', 'Andere stad'));
  let laat; const d1Oud = d1;
  const dd2 = D.maak({ dir: DD, vault: V, host: 'deel.socev.dev', fout: () => {}, bron: () => null, masker: S.masker, bsnMasker, isVastDicht: S.isVastDicht, isVerborgen: S.isVerborgen,
    hmac: (p) => crypto.createHmac('sha256', 'proef').update(p).digest('hex').slice(0, 16), lees: (p) => VV.lees(p, 'utf8'),
    d1: async (sql, p) => { if (/^INSERT/.test(sql) && /Proefstad/.test(p[2])) { await new Promise((z) => { laat = z; }); return { ok: false, rijen: null }; } return d1Oud(sql, p); } });
  const pa = dd2.socevPubliceer({ pad: '20_Prive/Reizen/A.html' });
  await new Promise((z) => setTimeout(z, 20));
  const rb = await dd2.socevPubliceer({ pad: '20_Prive/Reizen/B.html' });
  laat(); const ra = await pa;
  const regAB = JSON.parse(fs.readFileSync(path.join(DD, 'gedeeld.json'), 'utf8'));
  toets('5 A faalt na B: B staat nog in het register, A niet', ra.status === 502 && rb.status === 200 && regAB.delingen.some((x) => x.slug === rb.j.url.split('/').pop()) && regAB.delingen.length === 3, { ra, rb, n: regAB.delingen.length });
  // ── wv4778: ingebedde foto's en kaart (echte beelden, base64 ook in regels van 24 tekens) mogen; nepbeeld of tekst erachter niet ──
  const zlib = require('zlib');
  const png = (function () {
    const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(40, 0); ihdr.writeUInt32BE(40, 4); ihdr[8] = 8; ihdr[9] = 2;
    const rauw = Buffer.alloc(40 * (1 + 40 * 3)); for (let i = 0; i < rauw.length; i++) rauw[i] = (i * 7919) % 251;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rauw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
  })();
  const geheim = 'Ab3dEf7hIj9kLm1nOp5qRs2tUv4wXy6z';   // verzonnen, lijkt op een sleutel
  const pngMeta = (function () {   // zelfde png met een tEXt-chunk (zoals een camera/tekenprogramma die zet) vóór IEND
    const l = Buffer.alloc(4), t = Buffer.from('tEXtComment\0' + geheim); l.writeUInt32BE(t.length - 4);
    return Buffer.concat([png.subarray(0, png.length - 12), l, t, Buffer.alloc(4), png.subarray(png.length - 12)]);
  })();
  const zonderFF = (n) => { const b = crypto.randomBytes(n); for (let i = 0; i < b.length; i++) if (b[i] === 0xff) b[i] = 0xfe; return b; };
  const seg = (m, data) => { const h = Buffer.alloc(4); h[0] = 0xff; h[1] = m; h.writeUInt16BE(data.length + 2, 2); return Buffer.concat([h, data]); };
  const jpg = Buffer.concat([Buffer.from('ffd8', 'hex'), seg(0xe1, Buffer.from('Exif\0\0GPS 52.15 5.39 ' + geheim)), seg(0xfe, Buffer.from('opmerking ' + geheim)),
    seg(0xdb, Buffer.concat([Buffer.from([0]), zonderFF(64)])), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), zonderFF(400), Buffer.from('ffd9', 'hex')]);
  const riff = (chunks) => { const lijf = Buffer.concat(chunks.map(([cc, d]) => { const h = Buffer.alloc(8); h.write(cc, 0, 'latin1'); h.writeUInt32LE(d.length, 4); return Buffer.concat([h, d, d.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); }));
    const k = Buffer.alloc(12); k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(lijf.length + 4, 4); k.write('WEBP', 8, 'latin1'); return Buffer.concat([k, lijf]); };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x08;
  const webp = riff([['VP8X', vp8x], ['VP8 ', crypto.randomBytes(601)], ['EXIF', Buffer.from('GPS ' + geheim)]]);
  const regels = (b) => b.toString('base64').replace(/(.{24})/g, '$1\n');
  zet('20_Prive/Reizen/Fotos.html', '<html><head><title>Met foto\'s</title></head><body><h1>Stad</h1><img src="data:image/png;base64,' + pngMeta.toString('base64') + '" alt="kaart">' +
    '<img src="data:image/webp;base64,' + regels(webp) + '" alt="foto"><img src="data:image/jpeg;base64,' + jpg.toString('base64') + '" alt="foto2"></body></html>');
  r = await P('20_Prive/Reizen/Fotos.html');
  const uitD1 = r.status === 200 ? db.get(r.j.url.split('/').pop()).html : '';
  const beeldenUit = []; uitD1.replace(/data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)/g, (m, t, b) => { beeldenUit.push(Buffer.from(b, 'base64')); return m; });
  toets('8 pagina met kaart en foto\'s (png+tEXt, webp+EXIF in regels, jpeg+EXIF/COM): 200', r.status === 200 && beeldenUit.length === 3, r);
  toets('8 naar buiten zonder metadata: geen tEXt/EXIF/COM-tekst meer, png = origineel zonder tEXt, webp-lengte en vlag kloppen', beeldenUit.length === 3 && beeldenUit.every((b) => b.indexOf(geheim) < 0) &&
    beeldenUit[0].equals(png) && beeldenUit[2].subarray(0, 2).toString('hex') === 'ffd8' && beeldenUit[2].indexOf(Buffer.from('Exif')) < 0 && beeldenUit[1].indexOf(Buffer.from('EXIF')) < 0 &&
    beeldenUit[1].readUInt32LE(4) + 8 === beeldenUit[1].length && (beeldenUit[1][20] & 0x08) === 0 && beeldenUit[2].length === 2 + 69 + 10 + 400 + 2, beeldenUit.map((b) => b.length));
  toets('8 zonderBeelden: schoon beeld uit de proef, beeld met metadata blijft gekeurd', D.zonderBeelden('data:image/png;base64,' + png.toString('base64')) === 'data:image/png;base64,[beeld]' &&
    D.zonderBeelden('data:image/png;base64,' + pngMeta.toString('base64')) !== 'data:image/png;base64,[beeld]');
  zet('20_Prive/Reizen/NepBeeld.html', '<html><head><title>x</title></head><body><img src="data:image/png;base64,Qw3rTy7uIo9pAs1dFg5hJk2lZx4cVb6nM8qW0eR7tY"></body></html>');
  zet('20_Prive/Reizen/BeeldPlus.html', '<html><head><title>x</title></head><body><p>data:image/png;base64,' + png.toString('base64') + '\nAb3dEf7hIj9kLm1nOp5qRs2tUv4wXy6z</p></body></html>');
  zet('20_Prive/Reizen/BeeldIban.html', '<html><head><title>x</title></head><body><img src="data:image/png;base64,' + png.toString('base64') + '"><p>NL91ABNA0417164300</p></body></html>');
  for (const [pad, naam] of [['20_Prive/Reizen/NepBeeld.html', 'sleutel vermomd als beeld'], ['20_Prive/Reizen/BeeldPlus.html', 'sleutel op de regel na een echt beeld'], ['20_Prive/Reizen/BeeldIban.html', 'IBAN naast een echt beeld']]) {
    const n = db.size; r = await P(pad); toets('8 weigert ' + naam + ' (422)', r.status === 422 && db.size === n, r);
  }
  await dd.socevIntrekken({ pad: '20_Prive/Reizen/Fotos.html' });
  // Codex r2: tekst in een behouden veld met de verkeerde vorm (pHYs van willekeurige lengte, DQT met tekst) gaat niet ongekeurd mee
  const pngPhys = (function () { const t = Buffer.from('pHYs' + geheim), l = Buffer.alloc(4); l.writeUInt32BE(t.length - 4); return Buffer.concat([png.subarray(0, png.length - 12), l, t, Buffer.alloc(4), png.subarray(png.length - 12)]); })();
  toets('8 png met tekst in pHYs: schoon = zonder dat veld, en niet als schoon beeld uit de proef', D.beeldenSchoon('data:image/png;base64,' + pngPhys.toString('base64')) === 'data:image/png;base64,' + png.toString('base64') &&
    D.zonderBeelden('data:image/png;base64,' + pngPhys.toString('base64')) !== 'data:image/png;base64,[beeld]');
  const jpgDqt = Buffer.concat([Buffer.from('ffd8', 'hex'), seg(0xdb, Buffer.from('\0' + geheim)), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), zonderFF(100), Buffer.from('ffd9', 'hex')]);
  toets('8 jpeg met tekst in een DQT van de verkeerde vorm: geen beeld, blijft gekeurd', D.zonderBeelden('data:image/jpeg;base64,' + jpgDqt.toString('base64')).indexOf('[beeld]') < 0);
  const webpAnim = riff([['VP8X', vp8x], ['ANIM', Buffer.alloc(6)], ['ANMF', Buffer.concat([Buffer.alloc(16), Buffer.from('EXIF'), Buffer.from([40, 0, 0, 0]), Buffer.from(geheim + geheim.slice(0, 8))])]]);
  toets('8 animatie-webp (ANMF met geneste EXIF): geen beeld, blijft gekeurd en ongewijzigd', D.zonderBeelden('data:image/webp;base64,' + webpAnim.toString('base64')).indexOf('[beeld]') < 0 &&
    D.beeldenSchoon('data:image/webp;base64,' + webpAnim.toString('base64')) === 'data:image/webp;base64,' + webpAnim.toString('base64'));
  toets('8 zonderBeelden laat svg+xml staan', D.zonderBeelden('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=') === 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  r = await dd.socevIntrekken({ pad: '20_Prive/Reizen/Weekend.html' });
  toets('6 intrekken op pad: weg uit D1 en register', r.status === 200 && r.j.ok && !db.has(slug1) && JSON.parse(fs.readFileSync(path.join(DD, 'gedeeld.json'), 'utf8')).delingen.length === 2, r);
  // een deling van David zelf (niet door socev) trekt Socev niet in
  const regD = JSON.parse(fs.readFileSync(path.join(DD, 'gedeeld.json'), 'utf8')); regD.delingen.push({ h: 'davidzelf', slug: 'A'.repeat(22), soort: 'openbaar', titel: 'van David', sinds: 'x' });
  fs.writeFileSync(path.join(DD, 'gedeeld.json'), JSON.stringify(regD)); db.set('A'.repeat(22), { slug: 'A'.repeat(22), soort: 'openbaar', titel: 'van David', html: 'x' });
  r = await dd.socevIntrekken({ slug: 'A'.repeat(22) });
  toets('6 een deling van David trekt Socev niet in (404)', r.status === 404 && db.has('A'.repeat(22)), r);

  // ── poort van de smalle route ──
  const REG = path.join(W, 'toestemmingen.json');
  process.env.PUBLICEER_REGISTER = REG;
  const jobs = {};
  const geroepen = [];
  const maak = require('./server-delen/smal-state-smal-sync.js');
  const agentsReg = {};
  const Sobj = new Proxy({ docsDelen: { socevPubliceer: async (d) => { geroepen.push(d.pad); return { status: 200, j: { ok: true } }; }, socevIntrekken: async () => ({ status: 200, j: { ok: true } }) },
    jobs, agentsReg, nu: () => Date.now(), rolPrimair: () => true, podMap: process.cwd(), require: require, path: path, crypto: crypto, logError: () => {} }, { get: (t, k) => (k in t ? t[k] : undefined) });
  const deel = maak(Sobj);
  const route = deel.smalPubliceer;
  toets('7 toetshaak aanwezig', typeof route === 'function');
  if (typeof route === 'function') {
    fs.writeFileSync(REG, JSON.stringify({ rijen: [{ id: 'socev-publiceert', status: 'uit' }] }));
    jobs.b1 = { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } };
    jobs.b1x = { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } };
    r = await route('publiceer', { pad: 'x.html', beurt: 'b1x' }, {});
    toets('7 registerrij uit: 403 uit, niets gedaan', r.status === 403 && r.j.uit === true && geroepen.length === 0, r);
    fs.writeFileSync(REG, JSON.stringify({ rijen: [{ id: 'socev-publiceert', status: 'aan' }] }));
    jobs.hb0001 = { status: 'running', chat_id: 'heartbeat' };
    jobs.ag0001 = { status: 'running', agent: true, app: { kanaal: 'hoofd', soort: 'bericht' } };
    jobs.kn0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'knop', zelf: true } };
    jobs.kl0001 = { status: 'done', app: { kanaal: 'hoofd', soort: 'bericht' } };
    jobs.nz0001 = { status: 'running', app: { kanaal: 'ovis-nza', soort: 'bericht' } };
    jobs.dv0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } };
    jobs.tl0001 = { status: 'running', app: { kanaal: 'hoofd', soort: 'tel' } };
    for (const [b, naam] of [[undefined, 'zonder beurt'], ['hb0001', 'heartbeat'], ['ag0001', 'agent'], ['kn0001', 'knop/doorgeefbeurt'], ['kl0001', 'afgelopen beurt'], ['nz0001', 'ander kanaal'], ['bestaatniet', 'onbekend id'], ['toString', 'prototype-naam']]) {
      const n = geroepen.length; r = await route('publiceer', { pad: 'x.html', beurt: b }, {});
      toets('7 socev in ' + naam + ': 403', r.status === 403 && geroepen.length === n, r);
    }
    r = await route('publiceer', { pad: 'x.html', beurt: 'dv0001' }, { pas: { sessie: 'x' } });
    toets('7 beurtpas-sessie: 403', r.status === 403, r);
    r = await route('publiceer', { pad: 'a.html', beurt: 'dv0001' }, {});
    toets('7 Davids getypte beurt: door', r.status === 200 && geroepen[geroepen.length - 1] === 'a.html', r);
    r = await route('publiceer', { pad: 'b.html', beurt: 'tl0001' }, {});
    toets('7 Davids telefoonbeurt: door', r.status === 200, r);
    // wv4778: agent die in Davids beurt gestart is, en Socevs afweging van zijn rapport
    agentsReg.aaaaaaaaaaaaaaa1 = { van_david: { beurt: 'dv0001', t: Date.now() } };
    agentsReg.aaaaaaaaaaaaaaa2 = {};
    agentsReg.aaaaaaaaaaaaaaa3 = { van_david: { beurt: 'dv0001', t: Date.now() - 25 * 3600 * 1000 } };
    jobs.aaaaaaaaaaaaaaa1 = { status: 'running', agent: true }; jobs.aaaaaaaaaaaaaaa2 = { status: 'running', agent: true }; jobs.aaaaaaaaaaaaaaa3 = { status: 'running', agent: true };
    jobs.rp0001 = { status: 'running', agent_job: 'aaaaaaaaaaaaaaa1' }; jobs.rp0002 = { status: 'running', agent_job: 'aaaaaaaaaaaaaaa2' };
    jobs.rp0003 = { status: 'done', agent_job: 'aaaaaaaaaaaaaaa1' }; jobs.rp0004 = { status: 'running', agent_job: 'aaaaaaaaaaaaaaa3' };
    for (const [b, st, naam] of [['aaaaaaaaaaaaaaa1', 200, 'agent uit Davids beurt'], ['rp0001', 200, 'rapportbeurt van die agent'], ['aaaaaaaaaaaaaaa2', 403, 'agent zonder herkomst'],
      ['rp0002', 403, 'rapportbeurt van agent zonder herkomst'], ['rp0003', 403, 'afgelopen rapportbeurt'], ['aaaaaaaaaaaaaaa3', 403, 'herkomst ouder dan 24 u'], ['rp0004', 403, 'rapport van herkomst ouder dan 24 u']]) {
      r = await route('publiceer', { pad: 'h.html', beurt: b }, {}); toets('9 ' + naam + ': ' + st, r.status === st, r);
    }
    toets('9 publiceerBeurtVanDavid: Davids beurt ja, heartbeat nee (voor POST /agent)', deel.publiceerBeurtVanDavid('dv0001') === true && deel.publiceerBeurtVanDavid('hb0001') === false && deel.publiceerBeurtVanDavid('rp0001') === true);
    r = await route('publiceer', { pad: 'c.html' }, { mk: true });
    toets('7 machinekamer: door zonder beurt', r.status === 200, r);
  }
  fs.rmSync(W, { recursive: true, force: true });
  console.log(goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
JS
