'use strict';
/*
 * pdf-teken.js — Davids handtekening, plaats en datum op de juiste plek in een pdf (wv4963, Socev in Gmail 0.4; ontwerp mk-scripts/wv4963/ontwerp.md § B).
 *
 * WAAROM. David 22-12-2026: "Laat Socev het bestand ondertekenen en terugmailen". Een agent die zelf een plek kiest kan voor de verkeerde partij tekenen; daarom doet
 * code dat, zonder model, en alleen als er precies één plek is die zeker van David is.
 * PLEK. Woorden met hun positie (pdftotext -bbox; oorsprong linksboven, punten). Anker = "Schaap" als kop van een naam in een ondertekenblok. De kolom van het anker loopt tot het volgende
 * tekstblok op die hoogte. In die kolom staat onder de naam "Handtekening" (vak eronder of ernaast), of boven de naam een lege tekenruimte. Het vak moet leeg zijn (raster) en
 * er mag in die kolom geen andere partij tussen staan. Nul of meer dan één plek = niet tekenen (reden).
 * ZEKER. Na het tekenen: tekst nieuw − oud = precies de toegevoegde woorden, niets weg, zelfde pagina's en maten, en buiten de vakjes geen pixel anders. Anders fout.
 * WEIGERT: versleuteld, digitaal ondertekend (tekenen maakt die handtekening ongeldig), gedraaide of verschoven pagina, geen tekstlaag, te groot.
 * Bestanden alleen in een eigen tijdelijke map (0700), meteen weg. PUUR waar het kan: woordenVan, plekken.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MAX_BYTES = 8 * 1024 * 1024, MAX_PAG = 40, MAX_ZIJDE = 1700, MAX_PUNTEN = 30e6,   // hooguit A2 per bladzijde en samen 60 A4: het rasteren past dan ruim in het geheugen
  DPI = 72, BEELD_DPI = 110;
const SIG_B = 104, SIG_H = 40;           // grootste maat van de handtekening in punten (verhouding van het plaatje blijft)
const SIG_MIN_B = 70, SIG_MIN_H = 22;
const NAAM_RE = /^schaap[,.;:)]*$/i, HAND_RE = /^\(?(?:hand)?tekening(?: van)?[:.)]*$|^ondertekening[:.)]*$|^signature[:.)]*$|^paraaf\/handtekening[:.)]*$/i;
const LIJN_RE = /^[_.…‐-―-]{4,}$/;
const VOOR_RE = /^(?:d\.?|david|dhr\.?|de|heer|drs\.?|dr\.?|mr\.?|naam|naam:|namens|deze|deze:|door|door:|dokter|:|\()$/i, NAAM_VOOR_RE = /^(?:d\.?|david)$/i;   // alleen Davids eigen voorletter of voornaam: "De heer Schaap" kan ook zijn vader zijn
const ANDER_RE = /^(?:naam:? )?(?:(?:dhr|mevr|mw|drs|dr|mr)\.? )*(?:[A-Z]\.[ ]?)+(?:(?:van|de|der|den|ter|ten) )*[A-Z][a-z]+/;

const PRLIMIT = ['/usr/bin/prlimit', '/bin/prlimit'].find(function (x) { return fs.existsSync(x); }) || null;
function kind(cmd, args, o) {
  o = o || {};
  return new Promise(function (klaar) {
    let k; const uit = []; let n = 0, af = false;
    const eind = function (code) { if (!af) { af = true; clearTimeout(tm); klaar({ code, uit: Buffer.concat(uit) }); } };
    const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) { /* al weg */ } eind(-1); }, o.ms || 30000);
    // een vreemde pdf krijgt hooguit 1,5 GB adresruimte en nooit meer dan zijn tijd
    const eng = PRLIMIT && /^pdf/.test(cmd);
    try { k = spawn(eng ? PRLIMIT : cmd, eng ? ['--as=1500000000', '--', cmd].concat(args) : args, { stdio: ['ignore', 'pipe', 'ignore'], cwd: o.cwd }); } catch (e) { return eind(-1); }
    k.stdout.on('data', function (c) { if (n < 80e6) { uit.push(c); n += c.length; } });
    k.on('error', function () { eind(-1); }); k.on('close', function (c) { eind(c); });
  });
}
function ontsnap(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&'); }
// pdftotext -bbox → [{ b, h, w: [{ t, x0, y0, x1, y1 }] }] per pagina
function woordenVan(xml) {
  const pag = [];
  for (const deel of String(xml).split(/<page /).slice(1)) {
    const m = /width="([\d.]+)" height="([\d.]+)"/.exec(deel), w = [];
    for (const x of deel.matchAll(/<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">([^<]*)<\/word>/g)) w.push({ t: ontsnap(x[5]), x0: +x[1], y0: +x[2], x1: +x[3], y1: +x[4] });
    pag.push({ b: m ? +m[1] : 0, h: m ? +m[2] : 0, w });
  }
  return pag;
}
// Vlak vóór Schaap Davids voorletter of voornaam, daarvoor alleen een aanhef of "Naam:", nooit een andere voorletter; erna hooguit een functie, nooit "en <iemand anders>"
function naamregel(s, k) {
  const voor = s.w.slice(0, k), na = s.w.slice(k + 1);
  return voor.length > 0 && NAAM_VOOR_RE.test(voor[voor.length - 1].t) && voor.every(function (x) { return VOOR_RE.test(x.t); }) && na.length <= 6 && !na.some(function (x) { return /^(?:en|and|&|\/)$/i.test(x.t) || ANDER_RE.test(x.t); });
}
const mid = function (w) { return (w.y0 + w.y1) / 2; };
const zelfdeRegel = function (a, b) { return Math.abs(mid(a) - mid(b)) < Math.max(a.y1 - a.y0, b.y1 - b.y0) * 0.5; };
// Het aaneengesloten stukje regel rond woord w (gat tussen woorden ≤ 14 pt)
function stukje(pag, w) {
  const r = pag.w.filter(function (x) { return zelfdeRegel(x, w); }).sort(function (a, b) { return a.x0 - b.x0; });
  let i = r.indexOf(w), j = i;
  while (i > 0 && r[i].x0 - r[i - 1].x1 <= 14) i--;
  while (j < r.length - 1 && r[j + 1].x0 - r[j].x1 <= 14) j++;
  return { w: r.slice(i, j + 1), voor: r.slice(0, i), na: r.slice(j + 1) };
}
/*
 * Alle mogelijke tekenplekken van David in het stuk. leeg(p, vak) → true als er in dat vak geen inkt staat (raster). → [{ pagina, vak, velden: [{ soort, x, y, tekst? }], hoe }]
 */
function plekken(pags, leeg, vreemd) {
  const uit = [], namen = [];
  pags.forEach(function (pag, p) {
    for (const a of pag.w) {
      if (!NAAM_RE.test(a.t)) continue;
      const s = stukje(pag, a), k = s.w.indexOf(a);
      // een naamregel, geen lopende zin: vóór Schaap alleen voorletters of "Naam:", het stukje is kort
      if (!naamregel(s, k)) continue;
      const links = s.w[0].x0 - 4;
      // rechts: waar het volgende blok begint op deze regel of op een regel van dit ondertekenblok (tot 170 pt eronder, 90 pt erboven)
      const rechts = Math.min(pag.b - 30, pag.w.filter(function (x) { return x.y0 > a.y0 - 90 && x.y1 < a.y1 + 170 && x.x0 > s.w[s.w.length - 1].x1 + 14 && stukje(pag, x).w[0] === x && x.x0 - links > 110; })
        .reduce(function (m, x) { return Math.min(m, x.x0 - 8); }, Infinity));
      if (rechts - links < SIG_MIN_B + 10) continue;
      const kol = pag.w.filter(function (x) { return x.x0 >= links - 2 && x.x0 < rechts; });
      const onder = kol.filter(function (x) { return x.y0 > a.y1 - 2 && x.y0 < a.y1 + 170; });
      const plek = metLabel(pag, p, a, links, rechts, kol, onder, leeg, vreemd) || bovenNaam(pag, p, a, links, rechts, kol, leeg, vreemd);
      namen.push({ p, a, plek });
      if (plek) { plek.velden = velden(pag, links, rechts, kol, a, leeg, p); uit.push(plek); }
    }
  });
  // Staat Davids naam nog een keer als naamregel in hetzelfde ondertekenblok zonder eigen plek (hij tekent ook namens een bv), dan is het niet zeker: meer plekken
  for (const n of namen) if (!n.plek) for (const m of namen) if (m.plek && m.p === n.p && Math.abs(m.a.y0 - n.a.y0) < 110) return [m.plek, null];
  // dezelfde plek via twee ankers (naam staat er dubbel) = één plek
  return uit.filter(function (x, i) { return !uit.slice(0, i).some(function (y) { return y.pagina === x.pagina && Math.abs(y.vak.x - x.vak.x) < 20 && Math.abs(y.vak.y - x.vak.y) < 20; }); });
}
// Tussen Davids naam en een label mogen alleen bekende korte regels staan (functie, plaats, datum). Al het andere kan de naam van een andere partij zijn ("Jan Jansen"): dan niet (Codex).
const ROL = '(?:algemeen |praktijk)?(?:bestuurder|directeur|voorzitter|penningmeester|secretaris|huisarts|praktijkhouder|praktijkeigenaar|eigenaar|vennoot|opdrachtgever|werkgever|verhuurder|huurder|dga|houder)';
const EIGEN_REGEL = new RegExp('^(?:(?:' + ROL + '|(?:functie|titel|rol):? *(?:' + ROL + ')?|(?:plaats|datum|date|place|d\\.?d\\.?|agb|big|kvk)(?:-?(?:code|nummer|nr))?[:.]? *[\\p{L}\\d.\\/-]*(?: [\\d.\\/-]+)?)[:.,]? *)?[_.…\\s]*$', 'iu');   // de hele regel, niet alleen het begin
const vreemdeRegel = function (r) { return r.n > 6 || !EIGEN_REGEL.test(r.t); };
function regels(kol) {   // de regels in deze kolom als tekst, van boven naar beneden
  const uit = [], gezien = new Set();
  for (const w of kol) { if (gezien.has(w)) continue; const r = kol.filter(function (x) { return zelfdeRegel(x, w); }).sort(function (a, b) { return a.x0 - b.x0; }); r.forEach(function (x) { gezien.add(x); }); uit.push({ y: Math.min.apply(null, r.map(function (x) { return x.y0; })), t: r.map(function (x) { return x.t; }).join(' '), n: r.filter(function (x) { return !LIJN_RE.test(x.t); }).length }); }
  return uit;
}
function metLabel(pag, p, a, links, rechts, kol, onder, leeg, vreemd) {
  // "Handtekening:" onder de naam (op dezelfde hoogte vóór de naam telt niet)
  const l = onder.filter(function (x) { return HAND_RE.test(x.t) && x.x0 - links < 60; }).sort(function (x, y) { return x.y0 - y.y0; })[0];
  if (!l || l.y0 - a.y1 > 110 || stukje(pag, l).w.some(function (x) { return x !== l && !LIJN_RE.test(x.t); })) return null;   // "Handtekening Huurder" is niet zeker van David
  // Tussen naam en label alleen korte regels (functie, plaats, datum): geen lopende tekst en geen andere naam, anders hoort het label niet bij David
  const tussen = regels(onder.filter(function (x) { return x.y0 < l.y0 - 2; }));
  if (tussen.length > 5 || tussen.some(vreemdeRegel)) return null;
  const eind = kol.filter(function (x) { return x.y0 > l.y1 + 1 && !LIJN_RE.test(x.t); }).reduce(function (m, x) { return Math.min(m, x.y0); }, pag.h - 36);
  if (vreemd(p, { x: links - 6, y: a.y0 - 12, b: rechts - links + 4, h: Math.min(eind, l.y1 + 56) - a.y0 + 10 })) return null;   // er staat al een handtekening, of het is een tabel
  // eerst onder het label, zo hoog als past
  for (const h of [SIG_H, 34, 28, SIG_MIN_H]) for (const dy of [3, 6, 10]) {
    const v = { x: links + 14, y: l.y1 + dy, b: Math.min(SIG_B, rechts - links - 18), h };
    if (v.y + v.h < eind && v.b >= SIG_MIN_B && leeg(p, v)) return { pagina: p, vak: v, hoe: 'onder Handtekening' };
  }
  // ernaast alleen als er onder het label geen ruimte is
  for (const h of [SIG_H, 30, SIG_MIN_H]) { const v = { x: l.x1 + 8, y: l.y1 - h * 0.7, b: Math.min(SIG_B, rechts - l.x1 - 12), h }; if (v.b >= SIG_MIN_B && v.y + v.h < eind + 2 && leeg(p, v)) return { pagina: p, vak: v, hoe: 'naast Handtekening' }; }
  return null;
}
function bovenNaam(pag, p, a, links, rechts, kol, leeg, vreemd) {
  // geen label: een tekenlijn vlak boven de naam (streepjes als tekst; een getrokken lijn kan ook een tabelrand zijn), met lege ruimte erboven
  const st = kol.filter(function (x) { return LIJN_RE.test(x.t) && x.t.length >= 12 && x.y1 <= a.y0 + 4 && a.y0 - x.y1 < 30; }).pop();
  let y = st ? st.y1 - 3 : null;
  if (y == null) {   // "Getekend te Leusden, / Voorzitter: / <open ruimte> / D. Schaap": alleen met zo'n rol met dubbele punt erboven en het woord getekend of akkoord vlak daarboven
    const er = kol.filter(function (x) { return x.y1 < a.y0; }), onderste = er.reduce(function (m, x) { return !m || x.y1 > m.y1 ? x : m; }, null);
    if (!onderste || !/:$/.test(onderste.t) || a.y0 - onderste.y1 < 28 || a.y0 - onderste.y1 > 110) return null;
    if (!pag.w.some(function (x) { return /^(?:ge|onder)tekend|^akkoord/i.test(x.t) && x.y0 < onderste.y1 && onderste.y0 - x.y0 < 80; })) return null;
    y = a.y0 - 2;
  }
  const boven = kol.filter(function (x) { return x.y1 <= y + 4 && x !== st; }).reduce(function (m, x) { return Math.max(m, x.y1); }, 36);
  if (vreemd(p, { x: links - 6, y: Math.max(boven + 1, y - 60), b: rechts - links + 4, h: a.y1 + 2 - Math.max(boven + 1, y - 60) })) return null;
  for (const h of [SIG_H, 34, 28, 24]) { const v = { x: links + 10, y: y - 1 - h, b: Math.min(SIG_B, rechts - links - 14), h }; if (v.y > boven + 2 && leeg(p, { x: v.x, y: v.y, b: v.b, h: v.h - 3 })) return { pagina: p, vak: v, hoe: 'boven de naam' }; }
  return null;
}
// Plaats en Datum in dezelfde kolom, alleen als het veld nog leeg is (streepjes mogen). y = grondlijn van het label.
function velden(pag, links, rechts, kol, a, leeg, p) {
  const uit = [];
  for (const l of kol) {
    if (l.y0 < a.y0 - 60 || l.y0 > a.y0 + 210) continue;
    // tussen het label en Davids naam geen andere naam; staat het label erbóven, dan ook geen andere naam vlak boven het label (dan is het veld van die ander)
    if (regels(kol.filter(function (x) { return l.y0 > a.y0 ? x.y0 > a.y1 && x.y0 < l.y0 - 2 : x.y0 > l.y0 - 130 && x.y0 < a.y0 - 2 && x !== l; })).some(function (r) { return !HAND_RE.test(r.t) && vreemdeRegel(r); })) continue;   // hoort bij een ander
    const m = /^(plaats|datum|date|place|plaats\/datum|plaats,datum)[:.]*$/i.exec(l.t);
    if (!m) continue;
    const rij = pag.w.filter(function (x) { return x !== l && x.x0 >= l.x1 - 1 && x.x0 < rechts && Math.abs(mid(x) - mid(l)) < 9; }).sort(function (x, y) { return x.x0 - y.x0; });
    let soort = /^d/i.test(m[1]) ? 'datum' : /datum/i.test(m[1]) ? 'beide' : 'plaats', x0 = l.x1;
    let r = rij.slice();
    // "Plaats en datum:" / "Plaats, datum:"
    if (soort === 'plaats' && r.length && /^(?:en|,|\/|&)$/i.test(r[0].t) && r[1] && /^datum[:.]*$/i.test(r[1].t)) { soort = 'beide'; x0 = r[1].x1; r = r.slice(2); }
    if (kol.some(function (y) { return y !== l && /^datum/i.test(l.t) && zelfdeRegel(y, l) && y.x1 <= l.x0 && l.x0 - y.x1 < 14 && /^(?:en|,|\/|&)$/i.test(y.t); })) continue;   // de "datum" van "Plaats en datum"
    if (r.some(function (x) { return !LIJN_RE.test(x.t); })) continue;   // al ingevuld
    if (r.length) x0 = Math.max(x0, r[0].x0 - 2);
    const h = l.y1 - l.y0;
    if (!leeg(p, { x: x0 + 3, y: l.y0 + 1, b: Math.min(rechts - x0 - 6, 60), h: h * 0.62 })) continue;   // inkt boven de streep: er staat al iets (getekend of als beeld)
    uit.push({ soort, x: x0 + 5, y: l.y1 - h * 0.22, max: rechts - x0 - 8, lijn: !!r.length });
  }
  return uit;
}
// Grijsraster (P5) → { b, h, px }
function pgm(buf) {
  const m = /^P5\s+(?:#.*\n)*(\d+)\s+(\d+)\s+(\d+)\s/.exec(buf.subarray(0, 200).toString('latin1'));
  if (!m) return null;
  return { b: +m[1], h: +m[2], px: buf.subarray(m[0].length) };
}
async function raster(f, map, naam, pag, dpi) {
  const args = ['-q', '-gray', '-r', String(dpi)]; if (pag != null) args.push('-f', String(pag + 1), '-l', String(pag + 1));
  const r = await kind('pdftoppm', args.concat([f, path.join(map, naam)]), { ms: 60000 });
  if (r.code !== 0) return null;
  return fs.readdirSync(map).filter(function (n) { return n.startsWith(naam + '-') && n.endsWith('.pgm'); }).sort(function (a, b) { return parseInt(/-(\d+)\.pgm$/.exec(a)[1], 10) - parseInt(/-(\d+)\.pgm$/.exec(b)[1], 10); })
    .map(function (n) { const g = pgm(fs.readFileSync(path.join(map, n))); fs.unlinkSync(path.join(map, n)); return g; });
}
/*
 * Staat er in dit gebied inkt die geen tekst is (een handtekening, stempel, tabelrand)? woorden = alle woorden van de pagina. Een liggende tekenlijn telt niet; een staande lijn
 * (tabel) wel: in een tabel is "de kolom van David" niet zeker.
 */
function vreemdeInkt(g, woorden, v, dpi) {
  const s = dpi / 72, x0 = Math.max(0, Math.floor(v.x * s)), x1 = Math.min(g.b, Math.ceil((v.x + v.b) * s)), y0 = Math.max(0, Math.floor(v.y * s)), y1 = Math.min(g.h, Math.ceil((v.y + v.h) * s));
  const w = woorden.filter(function (z) { return z.x1 * s > x0 - 4 && z.x0 * s < x1 + 4 && z.y1 * s > y0 - 4 && z.y0 * s < y1 + 4; }).map(function (z) { return [(z.x0 - 2) * s, (z.x1 + 2) * s, (z.y0 - 2) * s, (z.y1 + 2) * s]; });
  let n = 0;
  for (let y = y0; y < y1; y++) {
    let rij = 0, reeks = 0, langst = 0;
    for (let x = x0; x < x1; x++) { if (g.px[y * g.b + x] >= 215) { reeks = 0; continue; } reeks++; if (reeks > langst) langst = reeks; if (!w.some(function (z) { return x >= z[0] && x <= z[1] && y >= z[2] && y <= z[3]; })) rij++; }
    if (langst < 50 * s) n += rij;
  }
  return n > 6;
}
function leegIn(g, v, dpi) {
  if (!g) return false;
  const s = dpi / 72, x0 = Math.max(0, Math.floor(v.x * s)), x1 = Math.min(g.b, Math.ceil((v.x + v.b) * s)), y0 = Math.max(0, Math.floor(v.y * s)), y1 = Math.min(g.h, Math.ceil((v.y + v.h) * s));
  if (x1 <= x0 || y1 <= y0) return false;
  let ink = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (g.px[y * g.b + x] < 225) ink++;
  return ink <= 1;
}
const telling = function (t) { const m = new Map(); for (const w of String(t).split(/\s+/)) if (w) m.set(w, (m.get(w) || 0) + 1); return m; };
function verschil(a, b) { const uit = []; for (const [w, n] of b) for (let i = (a.get(w) || 0); i < n; i++) uit.push(w); return uit; }

async function inMap(bytes, f) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-teken-')); fs.chmodSync(map, 0o700);
  try { fs.writeFileSync(path.join(map, 'a.pdf'), bytes, { mode: 0o600 }); return await f(path.join(map, 'a.pdf'), map); }
  finally { fs.rmSync(map, { recursive: true, force: true }); }
}
const nee = function (reden) { return { ok: false, reden }; };
async function bekijk(f, map) {
  const inf = await kind('pdfinfo', [f]); const t = inf.uit.toString('utf8');
  if (inf.code !== 0) return nee('onleesbaar');
  if (/^Encrypted:\s+yes/m.test(t)) return nee('versleuteld');
  if (/^Form:\s+XFA/m.test(t)) return nee('formulier');
  const n = Number((/^Pages:\s+(\d+)/m.exec(t) || [])[1]);
  if (!(n >= 1 && n <= MAX_PAG)) return nee('te lang');
  const box = await kind('pdfinfo', ['-box', '-l', String(n), f]);
  const rot = [...box.uit.toString('utf8').matchAll(/^Page\s+\d+ rot:\s+(\d+)/gm)], mb = [...box.uit.toString('utf8').matchAll(/^Page\s+\d+ (Media|Crop)Box:\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/gm)];
  if (rot.some(function (x) { return x[1] !== '0'; })) return nee('gedraaid');
  const media = mb.filter(function (x) { return x[1] === 'Media'; }), crop = mb.filter(function (x) { return x[1] === 'Crop'; });
  if (media.length !== n || media.some(function (x, i) { return +x[2] !== 0 || +x[3] !== 0 || !crop[i] || [2, 3, 4, 5].some(function (k) { return Math.abs(+x[k] - +crop[i][k]) > 0.6; }); })) return nee('verschoven');
  const maat = media.map(function (x) { return [+x[4], +x[5]]; });
  if (maat.some(function (x) { return !(x[0] > 50 && x[1] > 50 && x[0] <= MAX_ZIJDE && x[1] <= MAX_ZIJDE); }) || maat.reduce(function (t0, x) { return t0 + x[0] * x[1]; }, 0) > MAX_PUNTEN) return nee('te lang');
  const sig = await kind('pdfsig', ['-nocert', f]);
  if (/^Signature #\d/m.test(sig.uit.toString('utf8'))) return nee('digitaal ondertekend');
  const xml = await kind('pdftotext', ['-q', '-bbox', '-enc', 'UTF-8', f, '-'], { ms: 60000 });
  const pags = woordenVan(xml.uit.toString('utf8'));
  if (xml.code !== 0 || pags.length !== n) return nee('onleesbaar');
  if (pags.reduce(function (s, x) { return s + x.w.length; }, 0) < 20) return nee('geen tekst');
  const kans = pags.map(function (x) { return x.w.some(function (w) { return NAAM_RE.test(w.t); }); }), ras = {};
  for (let i = 0; i < n; i++) if (kans[i]) { const g = await raster(f, map, 'z', i, DPI); if (!g || !g[0]) return nee('onleesbaar'); ras[i] = g[0]; }
  const l = plekken(pags, function (p, v) { return leegIn(ras[p], v, DPI); }, function (p, v) { return vreemdeInkt(ras[p], pags[p].w, v, DPI); });
  if (!l.length) return nee('geen plek');
  if (l.length > 1) return nee('meer plekken');
  return { ok: true, plek: l[0], paginas: n, maat: maat[l[0].pagina] };
}
// Alleen kijken of er één zekere plek is (bij het maken van het voorstel). wv5184: met beeld ook de bladzijde zelf en waar er iets op komt (kaders), zodat David de plek ziet vóór hij tekent.
async function zoek(bytes, beeld) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES || bytes.subarray(0, 1024).indexOf('%PDF-') < 0) return nee('geen pdf');
  return inMap(bytes, async function (f, map) {
    const k = await bekijk(f, map);
    if (!k.ok || !beeld) return k;
    const n = String(k.plek.pagina + 1), pr = await kind('pdftoppm', ['-q', '-png', '-r', String(BEELD_DPI), '-f', n, '-l', n, '-singlefile', f, path.join(map, 'kijk')], { ms: 60000 });
    if (pr.code === 0) k.beeld = fs.readFileSync(path.join(map, 'kijk.png'));
    return k;
  });
}
// Waar komt er iets op de bladzijde, als deel van de breedte en hoogte: het tekenvak (het ruimste, de handtekening past erin) en de lege velden voor plaats en datum
function kaders(k) {
  const m = k.maat, d = function (x, y, b, h, wat) { return { wat, x: x / m[0], y: y / m[1], b: b / m[0], h: h / m[1] }; }, v = k.plek.vak;
  return [d(v.x, v.y, v.b, v.h, 'handtekening')].concat(k.plek.velden.filter(function (x) { return x.max >= { beide: 74, datum: 40, plaats: 32 }[x.soort]; }).map(function (x) { return d(x.x - 2, x.y - 11, Math.min(x.max, x.soort === 'beide' ? 120 : 64) + 4, 15, x.soort === 'beide' ? 'plaats en datum' : x.soort); }));
}
/*
 * Tekenen. o = { handtekening: png-bytes met doorzichtige achtergrond, plaats, datum ('22-12-2026') } → { ok, bytes, beeld (png), pagina (1..), hoe, gezet: [...] } of { ok: false, reden }
 */
async function teken(bytes, o) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES || bytes.subarray(0, 1024).indexOf('%PDF-') < 0) return nee('geen pdf');
  return inMap(bytes, async function (f, map) {
    const k = await bekijk(f, map);
    if (!k.ok) return k;
    const { PDFDocument, StandardFonts } = require(path.join(__dirname, 'vendor', 'pdf-lib.min.js'));
    const d = await PDFDocument.load(bytes, { updateMetadata: false }), blad = d.getPages()[k.plek.pagina], H = blad.getHeight();
    const font = await d.embedFont(StandardFonts.Helvetica), png = await d.embedPng(o.handtekening);
    const v = k.plek.vak, s = Math.min(v.b / png.width, v.h / png.height), vakken = [{ x: v.x, y: v.y, b: png.width * s, h: png.height * s }], erbij = [], gezet = ['handtekening'];
    blad.drawImage(png, { x: v.x, y: H - v.y - png.height * s, width: png.width * s, height: png.height * s });
    for (const x of k.plek.velden) {
      const t = x.soort === 'datum' ? o.datum : x.soort === 'plaats' ? o.plaats : o.plaats + ', ' + o.datum;
      let g = 10.5; while (g > 7 && font.widthOfTextAtSize(t, g) > x.max) g -= 0.5;
      if (font.widthOfTextAtSize(t, g) > x.max) continue;
      blad.drawText(t, { x: x.x, y: H - x.y, size: g, font });
      vakken.push({ x: x.x - 1, y: x.y - g, b: font.widthOfTextAtSize(t, g) + 2, h: g * 1.35 }); erbij.push(t); gezet.push(x.soort === 'beide' ? 'plaats en datum' : x.soort);
    }
    const nieuw = Buffer.from(await d.save({ useObjectStreams: false })), f2 = path.join(map, 'b.pdf'); fs.writeFileSync(f2, nieuw, { mode: 0o600 });
    // 1. tekst: precies de toegevoegde woorden erbij, niets weg
    const [t1, t2] = [await kind('pdftotext', ['-q', '-enc', 'UTF-8', f, '-'], { ms: 60000 }), await kind('pdftotext', ['-q', '-enc', 'UTF-8', f2, '-'], { ms: 60000 })];
    if (t1.code !== 0 || t2.code !== 0) return nee('controle tekst');
    const oudT = t1.uit.toString('utf8').replace(/[_.…]{4,}/g, ' '), nwT = t2.uit.toString('utf8').replace(/[_.…]{4,}/g, ' ');   // streepjes op zich: tekst erop breekt ze anders af
    const A = telling(oudT), B = telling(nwT), bij = verschil(A, B).join(''), weg = verschil(B, A).join('');
    if (weg !== '' || bij.split('').sort().join('') !== erbij.join('').replace(/\s+/g, '').split('').sort().join('')) return nee('controle tekst');
    // 2. beeld: buiten de vakjes geen verschil, op geen enkele pagina; en in het tekenvak staat nu wel inkt
    const [g1, g2] = [await raster(f, map, 'o', null, DPI), await raster(f2, map, 'n', null, DPI)];
    if (!g1 || !g2 || g1.length !== g2.length || g1.length !== k.paginas) return nee('controle beeld');
    const S = DPI / 72;
    for (let p = 0; p < g1.length; p++) {
      if (g1[p].b !== g2[p].b || g1[p].h !== g2[p].h) return nee('controle beeld');
      for (let i = 0; i < g1[p].b * g1[p].h; i++) if (Math.abs(g1[p].px[i] - g2[p].px[i]) > 24) {
        const x = (i % g1[p].b) / S, y = Math.floor(i / g1[p].b) / S;
        if (p !== k.plek.pagina || !vakken.some(function (w) { return x >= w.x - 2.5 && x <= w.x + w.b + 2.5 && y >= w.y - 2.5 && y <= w.y + w.h + 2.5; })) return nee('controle beeld');
      }
    }
    if (leegIn(g2[k.plek.pagina], vakken[0], DPI)) return nee('controle beeld');
    const pr = await kind('pdftoppm', ['-q', '-png', '-r', String(BEELD_DPI), '-f', String(k.plek.pagina + 1), '-l', String(k.plek.pagina + 1), '-singlefile', f2, path.join(map, 'beeld')], { ms: 60000 });
    if (pr.code !== 0) return nee('beeld');
    return { ok: true, bytes: nieuw, beeld: fs.readFileSync(path.join(map, 'beeld.png')), pagina: k.plek.pagina + 1, hoe: k.plek.hoe, gezet, vak: vakken[0], hoogte: H };
  });
}
// Het plaatje uit de vault (wit, 300×127) → doorzichtig png, in het geheugen. Pillow zit in het pod-image.
async function handtekeningVan(pad) {
  const r = await kind('python3', ['-I', '-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGBA")\ng=im.convert("L")\nim.putalpha(g.point(lambda v: 0 if v>235 else min(255,int((255-v)*1.6))))\n' +
    'b=g.point(lambda v:255 if v<200 else 0).getbbox()\nim=im.crop(b)\no=io.BytesIO();im.save(o,"PNG");sys.stdout.buffer.write(o.getvalue())', pad], { ms: 20000 });
  return r.code === 0 && r.uit.length > 100 && r.uit.subarray(1, 4).toString() === 'PNG' ? r.uit : null;
}

// ── Voor de knop in Gmail: stuk ophalen, tekenen op Davids druk, bewaren (14 dagen) en het beeld teruggeven ──
const BEWAAR_MS = 14 * 86400000, PLAATS = 'Leusden';
// Plaats uit Davids aanvulling ("plaats: Blaricum"), anders Leusden (waar hij werkt en zijn stukken tekent)
function plaatsUit(t) { const m = /\bplaats\s*(?:is|wordt|=|:)?\s+([A-ZÀ-Þ][\p{L}'’-]*(?: (?:aan|den|de|op|bij|[A-ZÀ-Þ][\p{L}'’-]*)){0,3})/u.exec(String(t || '')); return m ? m[1].slice(0, 40) : PLAATS; }
function naamGetekend(n) { const k = String(n || 'stuk').replace(/\.pdf$/i, '').replace(/\s*\((?:nog te tekenen|ongetekend|te ondertekenen|ter ondertekening)[^)]*\)/ig, '').replace(/[^\p{L}\p{N} ._()&+-]+/gu, '-').replace(/\s+/g, ' ').trim().slice(0, 110) || 'stuk'; return k + ' (getekend).pdf'; }
/*
 * o = { dir, handtekening (pad naar schaap.png), haal(postvak, mail, naam|null) → { bijlagen: [{ naam }] } | Buffer, lezer(pad, map) → geeft de agent leesrecht, nu, fout }
 */
function maak(o) {
  const nu = o.nu || Date.now, sha = function (b) { return require('crypto').createHash('sha256').update(b).digest('hex'); };
  // Eén stuk met die naam in dat bericht, anders is het niet zeker welk stuk (Codex-ontwerpreview MOET 3)
  async function haal(postvak, mail, naam) {
    const l = await o.haal(postvak, mail, null), n = (l && l.bijlagen || []).filter(function (b) { return b && b.naam === naam; }).length;
    if (n !== 1) return { fout: n ? 'er hangen twee stukken met dezelfde naam aan de mail' : 'het stuk hangt niet meer aan de mail' };
    const b = await o.haal(postvak, mail, naam);
    return Buffer.isBuffer(b) ? { bytes: b } : { fout: 'het stuk was niet op te halen' };
  }
  const REDEN = { versleuteld: 'het bestand is versleuteld', 'digitaal ondertekend': 'er staat al een digitale handtekening in; nog iets toevoegen maakt die ongeldig', 'geen plek': 'ik zie geen plek waarvan zeker is dat jij daar tekent', 'meer plekken': 'er zijn meer plekken waar jij zou kunnen tekenen',
    'geen tekst': 'het is een scan zonder leesbare tekst', formulier: 'het is een invulformulier dat ik niet veilig kan bewerken', 'te lang': 'het stuk is te lang', gedraaid: 'de bladzijde is gedraaid', verschoven: 'de bladzijde heeft afwijkende maten', 'geen pdf': 'het is geen pdf' };
  // Alleen kijken, bij het maken van het voorstel. → { ok, sha } of { ok: false, reden }. De bladzijde met de plek wordt meteen bewaard (map kijk-<sha>), dan staat hij er als David het vakje opent.
  async function plek(postvak, mail, naam) {
    const h = await haal(postvak, mail, naam);
    if (h.fout) return { ok: false, reden: h.fout };
    const z = await zoek(h.bytes, true), s = sha(h.bytes);
    if (!z.ok) return { ok: false, reden: z.reden };
    try { bewaarKijk(s, z); } catch (e) { if (o.fout) o.fout('pdf-teken', e); }   // zonder beeld kan hij nog steeds tekenen
    return { ok: true, sha: s };
  }
  const kijkMap = function (s) { return path.join(o.dir, 'kijk-' + s); };
  function bewaarKijk(s, z) {
    if (!z.beeld) return null;
    const map = kijkMap(s), j = { pagina: z.plek.pagina + 1, paginas: z.paginas, kaders: kaders(z) };
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 }); fs.mkdirSync(map, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(map, 'beeld.png'), z.beeld, { mode: 0o600 }); fs.writeFileSync(path.join(map, 'plek.json'), JSON.stringify(j), { mode: 0o600 });   // plek.json als laatste: staat die er, dan is het beeld heel
    return Object.assign({ png: z.beeld }, j);
  }
  /*
   * wv5184: de bladzijde vóór het tekenen. sha = het stuk waarop het voorstel steunt; tekenen() weigert elk ander stuk, dus wat hij ziet is wat er getekend wordt. Alleen kijken.
   * → { png, pagina, paginas, kaders } of null
   */
  const kijkLoopt = new Map();
  async function voorbeeld(postvak, mail, naam, s) {
    if (!/^[0-9a-f]{64}$/.test(String(s || ''))) return null;
    try { const j = JSON.parse(fs.readFileSync(path.join(kijkMap(s), 'plek.json'), 'utf8')); return Object.assign({ png: fs.readFileSync(path.join(kijkMap(s), 'beeld.png')) }, j); } catch (e) { if (e.code !== 'ENOENT' && o.fout) o.fout('pdf-teken', e); }
    if (kijkLoopt.has(s)) return kijkLoopt.get(s);
    const p = (async function () { const h = await haal(postvak, mail, naam); if (h.fout || sha(h.bytes) !== s) return null; const z = await zoek(h.bytes, true); return z.ok ? bewaarKijk(s, z) : null; })().finally(function () { kijkLoopt.delete(s); });
    kijkLoopt.set(s, p); return p;
  }
  // Op Davids druk. x = { rij, postvak, mail, naam, sha, aanvulling } → { ok, stuk: { pad, naam, pagina, gezet, sha, sha_b64, bytes } } of { ok: false, reden }
  async function tekenen(x) {
    const h = await haal(x.postvak, x.mail, x.naam);
    if (h.fout) return { ok: false, reden: h.fout };
    if (!x.sha || sha(h.bytes) !== x.sha) return { ok: false, reden: 'het stuk is niet hetzelfde als toen het voorstel gemaakt werd' };
    const png = await handtekeningVan(o.handtekening);
    if (!png) return { ok: false, reden: 'je handtekening was niet te lezen' };
    const t = await teken(h.bytes, { handtekening: png, plaats: plaatsUit(x.aanvulling), datum: new Date(nu()).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: '2-digit', month: '2-digit', year: 'numeric' }) });
    if (!t.ok) return { ok: false, reden: REDEN[t.reden] || 'de controle na het tekenen klopte niet (' + t.reden + ')' };
    const map = path.join(o.dir, String(Number(x.rij))), naam = naamGetekend(x.naam), pad = path.join(map, naam);
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 }); fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map, { mode: 0o700 });
    fs.writeFileSync(pad, t.bytes, { mode: 0o600 }); fs.writeFileSync(path.join(map, 'beeld.png'), t.beeld, { mode: 0o600 });
    if (typeof o.lezer === 'function') o.lezer(o.dir, map, pad);
    return { ok: true, stuk: { pad, naam, pagina: t.pagina, gezet: t.gezet, sha: sha(t.bytes), sha_b64: sha(Buffer.from(t.bytes.toString('base64'))), bytes: t.bytes.length } };
  }
  function beeld(rij) { try { return fs.readFileSync(path.join(o.dir, String(Number(rij)), 'beeld.png')); } catch (e) { return null; } }
  // Kopieën op de pod ouder dan 14 dagen weg (de getekende versie staat in Gmail en in de Bronnen)
  function opruim() {
    let n = 0;
    try { for (const m of fs.readdirSync(o.dir)) { const p = path.join(o.dir, m); if (/^(?:\d+|kijk-[0-9a-f]{64})$/.test(m) && nu() - fs.statSync(p).mtimeMs > BEWAAR_MS) { fs.rmSync(p, { recursive: true, force: true }); n++; } } } catch (e) { if (e.code !== 'ENOENT' && o.fout) o.fout('pdf-teken', e); }
    return n;
  }
  return { plek, voorbeeld, tekenen, beeld, opruim };
}
module.exports = { maak, zoek, kaders, teken, handtekeningVan, woordenVan, plekken, plaatsUit, naamGetekend, MAX_BYTES };
