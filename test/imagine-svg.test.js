'use strict';
// wv4637: OVIS Imagine "Naar SVG" (Unlimited SVG in ComfyUI). Drie delen:
//   S. knopentoets van de echte flow (fixture = object_info van ComfyUI 0.46 op Olares, 7-12-2026; flow = /opt/data/studio/flows/naar-svg)
//   Z. saneerder svg-schoon.py met kwaadaardige SVG's (script, on*, foreignObject, externe href/url(), CSS-escape, DOCTYPE/entiteiten)
//   P/I. de hele weg tegen de nagebouwde ComfyUI (test/imagine-nep-comfy.js), gewoon en incognito: SVG alleen in het procesgeheugen en
//        geschoond, het SVG-bestand op "Olares" leeg overschreven vóór de geschiedenisregel weggaat, niets op schijf van de pod.
// Kruisproeven (moeten ROOD): IMAGINE_KRUIS=kleeg (bestand niet leeggemaakt), =kschoon (ongeschoonde SVG naar de app),
// =kpoort (SaveSVGNode zonder SVG-bron toegestaan), =kprefix (bestandsnaam uit de flow), =kwis (geen herhaalde wispoging na afloop).
// Verzonnen beelden en teksten; raakt de echte ComfyUI niet.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), zlib = require('zlib');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const KRUIS = process.env.IMAGINE_KRUIS || '';
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
async function totDat(f, ms) { const t = Date.now() + (ms || 15000); while (Date.now() < t) { if (await f()) return true; await slaap(30); } return false; }

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'imagine-svg-'));
const POD = path.join(W, 'pod'), COMFY = path.join(W, 'comfy');
fs.mkdirSync(POD);
const MOD = path.join(W, 'mod'); fs.mkdirSync(MOD);
for (const f of ['studio.js', 'studio-beeld.py', 'elevenlabs-credits.js', 'imagine.js', 'svg-schoon.py']) fs.copyFileSync(path.join(ROOT, f), path.join(MOD, f));
function wijzig(f, oud, nieuw) { const p = path.join(MOD, f); const s = fs.readFileSync(p, 'utf8'); if (s.indexOf(oud) < 0) throw new Error('kruisproef: tekst niet gevonden in ' + f); fs.writeFileSync(p, s.split(oud).join(nieuw)); }
if (KRUIS === 'kleeg') wijzig('studio.js', 'async function svgLeeg(b) {', 'async function svgLeeg(b) { return true;');
if (KRUIS === 'kschoon') wijzig('imagine.js', 'const j = await S.svgSchoon(u.svg);', "const j = { ok: true, svg: u.svg.toString('utf8') };");
if (KRUIS === 'kpoort') wijzig('studio.js', '|| KNOPEN.svg_uit.bron.indexOf(api[sr[0]].class_type) < 0 ||', '||');
if (KRUIS === 'kprefix') wijzig('studio.js', 'inputs: { svg: sr, filename_prefix: KNOPEN.svg_uit.prefix } };', 'inputs: { svg: sr, filename_prefix: n.inputs.filename_prefix } };');
if (KRUIS === 'kwis') wijzig('studio.js', 'if (pid && (tekstModus || vid || svgModus)) {', 'if (pid && (tekstModus || vid)) {');
const studioMod = require(path.join(MOD, 'studio.js'));
const imagineMod = require(path.join(MOD, 'imagine.js'));
const SCHOON = path.join(MOD, 'svg-schoon.py');
const schoon = (svg) => JSON.parse(execFileSync('python3', ['-I', SCHOON], { input: svg }).toString());

function zoek(wortels, teksten) {
  const nn = teksten.map((t) => Buffer.from(t)), treffers = [];
  const loop = (p) => {
    let st; try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { for (const k of fs.readdirSync(p)) loop(path.join(p, k)); return; }
    if (!st.isFile()) return;
    const buf = fs.readFileSync(p), lagen = [buf];
    if (p.endsWith('.gz')) { try { lagen.push(zlib.gunzipSync(buf)); } catch (e) {} }
    for (const l of lagen) nn.forEach((x, i) => { if (l.indexOf(x) >= 0) treffers.push(path.relative(W, p) + ':' + i); });
  };
  for (const w of wortels) loop(w);
  return treffers;
}
const KWAAD = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100" viewBox="0 0 100 100" onload="alert(1)">
  <metadata>{"prompt": "geheim"}</metadata>
  <title>titel</title>
  <script>alert('x')</script>
  <script xlink:href="https://kwaad.example/x.js"/>
  <style>@import url(https://kwaad.example/a.css); rect { fill: url(https://kwaad.example/b.png) }</style>
  <defs><linearGradient id="kleur"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>
    <linearGradient id="ext" xlink:href="https://kwaad.example/g.svg#x"/></defs>
  <g id="laag" onclick="steel()" style="fill:url(https://kwaad.example/c.png);stroke:#123456;behavior:url(x.htc)">
    <rect x="1" y="1" width="10" height="10" fill="url(#kleur)" onmouseover="x()"/>
    <rect x="1" y="1" width="10" height="10" fill="url(https://kwaad.example/d.png)"/>
    <rect x="1" y="1" width="10" height="10" style="fill:u\\72l(https://kwaad.example/e.png)"/>
    <rect x="1" y="1" width="10" height="10" filter="image-set(https://kwaad.example/f.png)"/>
    <path d="M0 0L10 10Z" fill="#000"/>
    <use xlink:href="#laag2"/><use href="https://kwaad.example/s.svg#a"/><use href="data:image/svg+xml;base64,AAAA"/>
    <image href="https://kwaad.example/i.png" width="5" height="5"/>
    <foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://kwaad.example/"/></div></foreignObject>
    <a href="javascript:alert(1)"><text x="5" y="5">klik &lt;hier&gt;</text></a>
    <text x="1" y="20" font-family="Arial" data-ocr="iets">Hallo &amp; tot ziens</text>
    <animate attributeName="href" to="javascript:alert(1)"/><set attributeName="onclick" to="x()"/>
    <html:b xmlns:html="http://www.w3.org/1999/xhtml">x</html:b>
  </g>
  <g id="laag2"/>
  <!-- commentaar -->
</svg>`;

(async function () {
  // ── S. knopentoets van de echte flow ──
  const F = path.join(__dirname, 'fixtures', 'imagine-svg');
  const oi = JSON.parse(fs.readFileSync(path.join(F, 'object_info.json'), 'utf8'));
  const flow = JSON.parse(fs.readFileSync(path.join(F, 'naar-svg.json'), 'utf8'));
  const yml = JSON.parse(fs.readFileSync(path.join(F, 'naar-svg.yaml'), 'utf8'));
  const kopie = () => JSON.parse(JSON.stringify(flow));
  let r = studioMod.flowToets(flow, oi, { geheugen: true, svg: true });
  toets('S1 echte flow door de toets; één SVG-uitvoer; bestandsnaam van de pod', !r.fout && r.svg_knopen && r.svg_knopen.join() === '4' && r.prompt['4'].inputs.filename_prefix === 'imagine-svg/svg'
    && Object.keys(r.prompt['4'].inputs).join() === 'svg,filename_prefix', r);
  r = studioMod.flowToets(flow, oi, { geheugen: true });
  toets('S2 zonder svg-stand (gewone geheugen-taak): SaveSVGNode geweigerd', !!r.fout, r);
  r = studioMod.flowToets(flow, oi, {});
  toets('S2 Studio-weg zonder opties: geweigerd', !!r.fout, r);
  let k = kopie(); k['4'].inputs.filename_prefix = '../../custom_nodes/kwaad';
  r = studioMod.flowToets(k, oi, { geheugen: true, svg: true });
  toets('S3 bestandsnaam in de flow telt niet: de pod zet imagine-svg/svg', !r.fout && r.prompt['4'].inputs.filename_prefix === 'imagine-svg/svg', r);
  k = kopie(); k['4'].inputs.svg = ['1', 0];
  r = studioMod.flowToets(k, oi, { geheugen: true, svg: true });
  toets('S4 SaveSVGNode met een andere bron dan de SVG-maker: geweigerd', !!r.fout, r);
  k = kopie(); k['5'] = { class_type: 'SaveSVGNode', inputs: { svg: ['3', 0], filename_prefix: 'x' } };
  r = studioMod.flowToets(k, oi, { geheugen: true, svg: true });
  toets('S5 twee SVG-uitvoeren: geweigerd', !!r.fout, r);
  k = kopie(); k['4'].inputs.extra = 'x';
  r = studioMod.flowToets(k, oi, { geheugen: true, svg: true });
  toets('S6 extra invoer op SaveSVGNode: geweigerd', !!r.fout, r);
  const oi2 = JSON.parse(JSON.stringify(oi)); oi2.UnlimitedSVGImageToSVG.python_module = 'custom_nodes.ander-pakket';
  r = studioMod.flowToets(flow, oi2, { geheugen: true, svg: true });
  toets('S7 zelfde knoopnaam uit een ander pakket: geweigerd', !!r.fout, r);
  const oi3 = JSON.parse(JSON.stringify(oi)); oi3.SaveSVGNode.python_module = 'custom_nodes.nep';
  r = studioMod.flowToets(flow, oi3, { geheugen: true, svg: true });
  toets('S8 SaveSVGNode uit een andere module: geweigerd', !!r.fout, r);
  k = kopie(); k['3'].inputs.max_length = 'veel';
  r = studioMod.flowToets(k, oi, { geheugen: true, svg: true });
  toets('S9 veldtoets op de SVG-maker blijft (max_length geen getal): geweigerd', !!r.fout, r);
  r = studioMod.flowToets(flow, oi, { geheugen: true, svg: true, ws: true });
  toets('S10 svg + websocket tegelijk: geweigerd', !!r.fout, r);

  // ── Z. saneerder ──
  const S0 = studioMod.maak({ dir: path.join(W, 'z-studio'), bewaar: () => {}, primair: () => true, sleutel: async () => null, routerUrl: 'http://127.0.0.1:1', comfyUrl: 'http://127.0.0.1:1', flowstudioUrl: 'http://127.0.0.1:1', taalmodelUrl: null, log: () => {}, fout: () => {} });
  let z = schoon(KWAAD);
  const zs = z.svg || '';
  toets('Z1 kwaadaardige SVG: ok, wortel svg met xmlns', z.ok === true && /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[ >]/.test(zs), z);
  toets('Z1 geen script, on*, style-element, foreignObject, image, a, animate/set, metadata, title, html', !/<script|\son[a-z]+=|<style|foreignObject|<image|<a[ >]|<animate|<set|<metadata|<title|<html|<div|<iframe|<b>/i.test(zs), zs);
  toets('Z1 niets naar buiten: geen http, javascript, data:, \\\\, @import, behavior, image-set', !/https?:|javascript|data:|\\|@import|behavior|image-set|kwaad/i.test(zs.split(' xmlns="http://www.w3.org/2000/svg"').join('')), zs);
  toets('Z1 wat mag blijft: url(#kleur), href="#laag2", verloop, pad, tekst (ge-escaped), stroke uit style', /fill="url\(#kleur\)"/.test(zs) && /<use href="#laag2"\/>/.test(zs) && /<linearGradient id="kleur">/.test(zs)
    && /<path d="M0 0L10 10Z" fill="#000"\/>/.test(zs) && zs.indexOf('Hallo &amp; tot ziens') >= 0 && /style="stroke:#123456"/.test(zs) && !/data-ocr/.test(zs), zs);
  toets('Z1 telling van wat wegging', z.weg && z.weg.elementen >= 10 && z.weg.attributen >= 6, z.weg);
  z = schoon('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>');
  toets('Z2 DOCTYPE met entiteiten (billion laughs): geweigerd', z.ok === false && /DOCTYPE/.test(z.reden), z);
  z = schoon('<!DOCTYPE svg SYSTEM "http://kwaad.example/x.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>');
  toets('Z2 externe DTD: geweigerd', z.ok === false, z);
  z = schoon('<?xml-stylesheet href="https://kwaad.example/x.css"?><svg xmlns="http://www.w3.org/2000/svg"/>');
  toets('Z3 verwerkingsinstructie (stylesheet): geweigerd', z.ok === false, z);
  z = schoon('<html xmlns="http://www.w3.org/1999/xhtml"><svg xmlns="http://www.w3.org/2000/svg"/></html>');
  toets('Z4 wortel geen SVG: geweigerd', z.ok === false, z);
  z = schoon('<svg>zonder naamruimte</svg>');
  toets('Z4 svg zonder SVG-naamruimte: geweigerd', z.ok === false, z);
  z = schoon('dit is geen xml');
  toets('Z5 geen XML: geweigerd', z.ok === false, z);
  z = schoon('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/>');
  toets('Z5 onvolledige XML: geweigerd', z.ok === false, z);
  z = schoon('<svg xmlns="http://www.w3.org/2000/svg" ' + 'x="1" '.repeat(1) + '>' + '<g>'.repeat(70) + '</g>'.repeat(70) + '</svg>');
  toets('Z6 te diep genest: geweigerd', z.ok === false, z);
  z = schoon('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" transform="translate(2 3) rotate(4)" fill="rgb(1,2,3)"/><rect fill="var(--x)" stroke="attr(x)"/></svg>');
  toets('Z7 functies: translate/rotate/rgb blijven, var()/attr() weg', z.ok && /transform="translate\(2 3\) rotate\(4\)"/.test(z.svg) && /fill="rgb\(1,2,3\)"/.test(z.svg) && !/var\(|attr\(/.test(z.svg), z);
  z = schoon('<svg xmlns="http://www.w3.org/2000/svg"><text x="1">a"b\'c</text><g id="a&quot;b"/></svg>');
  toets('Z8 aanhalingstekens veilig uitgeschreven', z.ok && /<g id="a&quot;b"\/>/.test(z.svg) && z.svg.indexOf('a"b\'c') >= 0, z);
  z = schoon('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g id="a"/><use href="#a" xlink:href="#a"/></svg>');
  toets('Z10 href én xlink:href: één keer uitgeschreven, geldige XML (review ZOU 2)', z.ok && (z.svg.match(/href=/g) || []).length === 1 && schoon(z.svg).ok === true, z);
  const lang = 'é€😀'.repeat(30000);
  z = await S0.svgSchoon(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>' + lang + '</text></svg>'));
  toets('Z11 lange tekst met meerbyte-tekens over chunkgrenzen heel terug via studio.svgSchoon (review ZOU 1)', z.ok && z.svg.indexOf(lang) >= 0, { ok: z.ok, reden: z.reden, n: z.svg && z.svg.length });
  const proef = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 1024 1024">\n  <metadata>\n<![CDATA[\n{"prompt": {"1": {"class_type": "LoadImage", "inputs": {"image": "studio/fotoherstel-invoer.png"}}}}\n]]></metadata>\n  <g id="background"><path fill="#ffffff" d="M0 0H1024V1024H0Z"/></g>\n  <g id="t" font-family="DejaVu Sans, Arial, sans-serif" font-size="34"><text x="10" y="40" data-ocr="Logo">Logo</text></g>\n</svg>';
  z = schoon(proef);
  toets('Z9 vorm van echte Unlimited SVG-uitvoer: metadata weg, rest intact', z.ok && !/metadata|CDATA|prompt|LoadImage/.test(z.svg) && /<path fill="#ffffff" d="M0 0H1024V1024H0Z"\/>/.test(z.svg) && /font-family="DejaVu Sans, Arial, sans-serif"/.test(z.svg) && />Logo<\/text>/.test(z.svg), z);

  // ── pod tegen de nagebouwde ComfyUI ──
  const oiNep = { UnlimitedSVGLoader: oi.UnlimitedSVGLoader, UnlimitedSVGImageToSVG: oi.UnlimitedSVGImageToSVG, SaveSVGNode: oi.SaveSVGNode };
  const nep = await require('./imagine-nep-comfy.js').start(COMFY, { oi: oiNep });
  const C = nep.C;
  let nu = Date.parse('2026-12-07T10:00:00Z');
  const klok = () => nu;
  const STUDIO = path.join(POD, 'studio'), IMAGINE = path.join(POD, 'imagine'), LOG = path.join(POD, 'api.log');
  const zetFlow = (naam, y, api) => { fs.mkdirSync(path.join(STUDIO, 'flows', naam), { recursive: true }); fs.writeFileSync(path.join(STUDIO, 'flows', naam, 'flow.yaml'), JSON.stringify(y)); fs.writeFileSync(path.join(STUDIO, 'flows', naam, 'flow.json'), JSON.stringify(api)); };
  zetFlow('naar-svg', Object.assign({}, yml, { zonder_taalmodel: false, ram_mib_schatting: 0, max_seconden: 5 }), flow);
  const schrijfLog = (x) => fs.appendFileSync(LOG, x + '\n');
  const S = studioMod.maak({ dir: STUDIO, bewaar: () => { throw new Error('Bestanden mag niet'); }, primair: () => true, sleutel: async () => null,
    routerUrl: 'http://127.0.0.1:1', comfyUrl: nep.url, flowstudioUrl: 'http://127.0.0.1:1', taalmodelUrl: null, nu: klok,
    log: schrijfLog, fout: (w, e) => schrijfLog('FOUT ' + w + ': ' + (e && e.message)), merk: path.join(IMAGINE, 'incognito-merk.json'),
    tempo: { poll: 30, wachtStap: 40, wachtMax: 1500, naFree: 10, naloopStart: 0 } });
  const I = imagineMod.maak({ dir: IMAGINE, studio: S, primair: () => true, nu: klok, log: schrijfLog, fout: (w, e) => schrijfLog('FOUT ' + w + ': ' + (e && e.message)), tempo: { ronde: 3600000 } });
  const ctx = { versOk: () => true, versVerbruik: () => {} };
  const roep = (pad, body, a) => I.app({ pad: pad, methode: body === undefined ? 'GET' : 'POST', body: body, apparaat: a || 'apparaat-a', ctx: ctx });
  let bn = 0; const nb = () => 'beurt-' + (++bn) + '-' + crypto.randomBytes(3).toString('hex');
  const wachtKlaar = async (pre, id, a) => { let u = null; await totDat(async () => { const x = await roep(pre + id, undefined, a); u = x.body.svg; return x.status !== 200 || (u && ['wacht', 'bezig', 'schonen'].indexOf(u.status) < 0); }, 15000); return u; };
  const beeld = () => execFileSync('python3', ['-I', '-c', "import sys, io, os\nfrom PIL import Image\nu = io.BytesIO(); Image.frombytes('RGB', (64, 48), os.urandom(64 * 48 * 3)).save(u, 'PNG'); sys.stdout.buffer.write(u.getvalue())"]);
  const uitMap = path.join(COMFY, 'output', 'imagine-svg');
  const uitBestanden = () => (fs.existsSync(uitMap) ? fs.readdirSync(uitMap).map((f) => fs.readFileSync(path.join(uitMap, f), 'utf8')) : []);
  const LEEG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

  r = await roep('/app/imagine');
  toets('P1 GET /app/imagine: svg klaar, 60 minuten', r.body.svg && r.body.svg.klaar === true && r.body.svg.minuten === 60, r.body.svg);
  r = await roep('/app/imagine/laad', { data: beeld().toString('base64'), titel: 'Logo proef' });
  const v1 = r.body.versie;
  toets('P2 beeld geladen', r.status === 200 && /^[a-f0-9]{16}$/.test(v1), r);
  const WOORD = 'vosSVG' + crypto.randomBytes(6).toString('hex');
  C.svgUit = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48" onload="x()"><script>' + WOORD + '</script><rect width="64" height="48" fill="#0a0"/><text x="2" y="20">' + WOORD + '</text></svg>';
  const dag0 = S.teller().vandaag, pr0 = C.prompts.length, up0 = C.uitUploads;
  r = await roep('/app/imagine/svg', { versie: v1, soort: 'tekening', beurt_id: nb() });
  toets('P2 Naar SVG gestart: id', r.status === 200 && /^[a-f0-9]{16}$/.test(r.body.svg), r);
  const s1 = r.body.svg;
  let u = await wachtKlaar('/app/imagine/svg/', s1);
  toets('P2 klaar: geschoonde SVG (rect en tekst, geen script/onload/metadata)', u && u.status === 'klaar' && /^<svg xmlns=/.test(u.svg) && /<rect width="64" height="48" fill="#0a0"\/>/.test(u.svg)
    && u.svg.indexOf('<text x="2" y="20">' + WOORD + '</text>') >= 0 && !/script|onload|metadata/.test(u.svg) && u.weg && u.weg.elementen >= 1, u);
  const pr = (C.prompts[pr0] || {}).prompt || {};
  toets('P2 ComfyUI kreeg LoadImage → Loader → ImageToSVG (temp 0, max 30000, masker) → SaveSVGNode met de naam van de pod', pr['1'] && pr['1'].inputs.image === 'studio/fotoherstel-invoer.png'
    && pr['3'] && pr['3'].inputs.temperature === 0 && pr['3'].inputs.max_length === 30000 && JSON.stringify(pr['3'].inputs.mask) === '["1",1]' && pr['4'] && pr['4'].inputs.filename_prefix === 'imagine-svg/svg', pr);
  toets('P2 SVG-bestand op "Olares" leeg overschreven (uitvoer-upload gedaan)', await totDat(() => uitBestanden().length === 1 && uitBestanden()[0] === LEEG, 3000) && C.uitUploads === up0 + 1, { b: uitBestanden(), up: C.uitUploads - up0 });
  toets('P2 geschiedenis van ComfyUI leeg', await totDat(() => Object.keys(C.hist).length === 0, 3000), Object.keys(C.hist));
  toets('P2 invoer terug op 1×1 (geen foto meer op "Olares")', fs.statSync(nep.invoerPad).size < 200, fs.statSync(nep.invoerPad).size);
  toets('P2 telt niet voor de 30 beelden per dag', S.teller().vandaag === dag0, S.teller());
  let t1 = zoek([POD, COMFY], [WOORD]);
  toets('P2 inhoud van de SVG nergens op schijf (pod, imagine.sqlite, log, nep-ComfyUI)', t1.length === 0, t1);
  toets('P2 logregels zonder inhoud', /imagine svg taak=[a-f0-9]{16} soort=tekening/.test(fs.readFileSync(LOG, 'utf8')) && /imagine svg klaar taak=[a-f0-9]{16} uitkomst=klaar duur_s=\d+ bytes=\d+/.test(fs.readFileSync(LOG, 'utf8')), fs.readFileSync(LOG, 'utf8').slice(-400));
  r = await roep('/app/imagine/bron/' + (await roep('/app/imagine')).body.bronnen[0].id);
  toets('P2 geen nieuwe versie in de bibliotheek', r.body.versies && r.body.versies.length === 1, r.body.versies && r.body.versies.length);
  r = await roep('/app/imagine/svg/' + s1, undefined, 'apparaat-b');
  toets('P3 ander apparaat: 404', r.status === 404, r);
  r = await roep('/app/imagine/incognito/svg/' + s1);
  toets('P3 via de incognito-route: 404', r.status === 404, r);
  // foto: temperatuur 0,6
  const pr1 = C.prompts.length;
  r = await roep('/app/imagine/svg', { versie: v1, soort: 'foto', beurt_id: nb() });
  u = await wachtKlaar('/app/imagine/svg/', r.body.svg);
  toets('P4 foto: temperatuur 0,6 en klaar', u && u.status === 'klaar' && C.prompts[pr1] && C.prompts[pr1].prompt['3'].inputs.temperature === 0.6, { u: u && u.status, p: C.prompts[pr1] && C.prompts[pr1].prompt['3'] });
  r = await roep('/app/imagine/svg/' + r.body.svg + '/weg', {});
  toets('P4 weggooien: 200', r.status === 200, r);
  r = await roep('/app/imagine/svg', { versie: v1, soort: 'olieverf', beurt_id: nb() });
  toets('P5 onbekende soort: 400', r.status === 400, r);
  r = await roep('/app/imagine/svg', { versie: 'ffffffffffffffff', beurt_id: nb() });
  toets('P5 onbekende versie: 404', r.status === 404, r);
  // kapotte uitvoer van het model
  C.svgUit = 'dit is <geen svg';
  r = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() });
  u = await wachtKlaar('/app/imagine/svg/', r.body.svg);
  toets('P6 onbruikbare uitvoer: mislukt met reden, geen svg', u && u.status === 'mislukt' && /niet bruikbaar/.test(u.reden) && !u.svg, u);
  toets('P6 ook dan het bestand leeg en de geschiedenis weg', await totDat(() => uitBestanden().every((x) => x === LEEG) && Object.keys(C.hist).length === 0, 3000), uitBestanden());
  // stoppen terwijl hij draait
  C.svgUit = null; C.scenario = 'hang';
  r = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() });
  const s3 = r.body.svg;
  await totDat(() => !!C.hangt, 5000);
  r = await roep('/app/imagine/svg/' + s3 + '/weg', {});
  toets('P7 stoppen tijdens het omzetten: 200 en ComfyUI onderbroken', r.status === 200 && await totDat(() => C.interrupts.length > 0, 5000), { r, i: C.interrupts.length });
  C.scenario = 'goed';
  await totDat(() => !S.teller().bezig, 5000);
  await slaap(150); await S._vrijRonde();
  toets('P7 na stoppen: geschiedenis leeg (minuutronde)', await totDat(() => Object.keys(C.hist).length === 0, 5000), Object.keys(C.hist));
  // de prompt staat na execution_success nog even in de rij (echte ComfyUI): bestand toch meteen leeg zodra de taak vrij is
  C.naRij = 600; C.svgUit = '<svg xmlns="http://www.w3.org/2000/svg"><text>' + WOORD + 'rij</text></svg>';
  r = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() });
  u = await wachtKlaar('/app/imagine/svg/', r.body.svg);
  await totDat(() => !S.teller().bezig, 20000);
  toets('P8 prompt nog in de rij na afloop: bestand leeg en geschiedenis weg zonder minuutronde', u && u.status === 'klaar' && uitBestanden().every((x) => x === LEEG) && Object.keys(C.hist).length === 0, { u: u && u.status, b: uitBestanden(), h: Object.keys(C.hist) });
  C.naRij = 0;
  // grens tegelijk, Studio-weg, maakGeheugen zonder svg-vlag
  C.scenario = 'hang';
  const a1 = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() }, 'apparaat-c');
  const a2 = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() }, 'apparaat-c');
  const a3 = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() }, 'apparaat-c');
  toets('P9 hooguit 2 tegelijk per apparaat: derde 429', a1.status === 200 && a2.status === 200 && a3.status === 429, [a1.status, a2.status, a3.status]);
  await roep('/app/imagine/svg/' + a2.body.svg + '/weg', {}, 'apparaat-c');
  await roep('/app/imagine/svg/' + a1.body.svg + '/weg', {}, 'apparaat-c');
  C.scenario = 'goed';
  await totDat(() => !S.teller().bezig && !C.hangt, 5000);
  r = await S.maak({ flow: 'naar-svg', velden: {}, beurt_id: nb() }, ctx);
  toets('P10 Studio-weg voor naar-svg geweigerd (409)', r.status === 409, r);
  r = await S.maakGeheugen({ flow: 'naar-svg', velden: {}, beeld: beeld(), beurt_id: nb(), geheim: false, apparaat: 'x', klaar: () => {} }, ctx);
  toets('P10 geheugen-taak zonder svg-vlag geweigerd (400)', r.status === 400, r);
  // verlopen
  C.svgUit = null;
  r = await roep('/app/imagine/svg', { versie: v1, beurt_id: nb() });
  const s4 = r.body.svg;
  await wachtKlaar('/app/imagine/svg/', s4);
  nu += 61 * 60 * 1000;
  toets('P11 na 60 min verlopen (404)', (await roep('/app/imagine/svg/' + s4)).status === 404);

  // ── I. incognito ──
  const IW = 'uilSVG' + crypto.randomBytes(6).toString('hex');
  r = await roep('/app/imagine/incognito/laad', { data: beeld().toString('base64') });
  const ib = r.body.beeld;
  toets('I1 incognito beeld geladen', r.status === 200 && /^[a-f0-9]{16}$/.test(ib), r);
  C.svgUit = '<svg xmlns="http://www.w3.org/2000/svg"><text>' + IW + '</text></svg>';
  const logVoor = fs.readFileSync(LOG, 'utf8').split('\n').length;
  r = await roep('/app/imagine/incognito/svg', { beeld: ib, soort: 'tekening', beurt_id: nb() });
  toets('I1 incognito Naar SVG gestart', r.status === 200 && /^[a-f0-9]{16}$/.test(r.body.svg), r);
  const is1 = r.body.svg;
  u = await wachtKlaar('/app/imagine/incognito/svg/', is1);
  toets('I1 klaar met geschoonde SVG', u && u.status === 'klaar' && u.svg.indexOf(IW) >= 0, u);
  toets('I1 via de gewone route niet te lezen (404)', (await roep('/app/imagine/svg/' + is1)).status === 404);
  const nieuweLog = fs.readFileSync(LOG, 'utf8').split('\n').slice(logVoor - 1).filter(Boolean);
  toets('I1 log: alleen de telregel van studio.js', nieuweLog.length >= 1 && nieuweLog.every((l) => /^studio incognitotaak uitkomst=klaar duur_s=\d+$/.test(l)), nieuweLog);
  toets('I1 bestand op "Olares" leeg, geschiedenis leeg', await totDat(() => uitBestanden().every((x) => x === LEEG) && Object.keys(C.hist).length === 0, 3000), { b: uitBestanden(), h: Object.keys(C.hist) });
  r = await roep('/app/imagine/incognito/svg', { beeld: 'ffffffffffffffff', beurt_id: nb() });
  toets('I2 onbekend incognitobeeld: 410', r.status === 410, r);
  r = await roep('/app/imagine/incognito/wis', {});
  toets('I3 Alles wissen: schoon', r.status === 200 && r.body.schoon === true, r);
  toets('I3 na wissen: SVG weg (404)', (await roep('/app/imagine/incognito/svg/' + is1)).status === 404);
  const t2 = zoek([POD, COMFY], [IW]);
  toets('I3 nul treffers voor de inhoud op schijf (pod en nep-ComfyUI)', t2.length === 0, t2);
  // wissen terwijl hij start: niets alsnog naar ComfyUI
  r = await roep('/app/imagine/incognito/laad', { data: beeld().toString('base64') });
  const ib2 = r.body.beeld;
  const prR = C.prompts.length;
  const [ra, rb] = await Promise.all([roep('/app/imagine/incognito/svg', { beeld: ib2, beurt_id: nb() }), roep('/app/imagine/incognito/wis', {})]);
  await slaap(400); await totDat(() => !S.teller().bezig, 5000);
  toets('I4 wissen tijdens het starten: niets naar ComfyUI, niets in de rij', C.prompts.length === prR && S.teller().in_rij === 0 && rb.status === 200
    && (ra.status !== 200 || (await roep('/app/imagine/incognito/svg/' + ra.body.svg)).status === 404), { ra: ra.status, rb: rb.status, n: C.prompts.length - prR });

  nep.sluit(); I.stopTimers(); try { S.stop && S.stop(); } catch (e) {}
  console.log(fouten + ' ROOD, ' + goed + ' GROEN');
  try { fs.rmSync(W, { recursive: true, force: true }); } catch (e) {}
  process.exit(fouten ? 1 : 0);
})().catch((e) => { console.log('ROOD  uitzondering: ' + (e && e.stack)); process.exit(1); });
