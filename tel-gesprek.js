'use strict';
/*
 * tel-gesprek.js — bouwstenen voor het gesprek in de auto (wv5216): tekst voor de stem, natellen, het oor, en wat voor zin het is. Puur. De motor staat in tel-keten.js.
 */
const { getal } = require('./spreektekst.js');
const { nummersUit } = require('./tel-stem.js');
const RATE = 24000;

// ── tekst voor de stem ──
const UUR = function (h) { const x = h % 12 || 12; return x === 1 ? 'één' : getal(x); };
function klok(h, m) {
  h = Number(h); m = Number(m);
  if (m === 0) return UUR(h) + ' uur' + (h === 0 || h === 24 ? ' ’s nachts' : '');
  if (m === 15) return 'kwart over ' + UUR(h);
  if (m === 45) return 'kwart voor ' + UUR(h + 1);
  if (m === 30) return 'half ' + UUR(h + 1);
  if (m % 5) return UUR(h) + ' uur ' + (m === 1 ? 'één' : getal(m));   // 16.31 → vier uur eenendertig
  if (m <= 20) return getal(m) + ' over ' + UUR(h);
  if (m >= 40) return getal(60 - m) + ' voor ' + UUR(h + 1);
  return m === 25 ? 'vijf voor half ' + UUR(h + 1) : 'vijf over half ' + UUR(h + 1);
}
function voorStem(t) {
  return nummersUit(String(t || '').replace(/\*\*|__|`/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\n*\*?Bron: [^\n]*\*?\s*$/, ''))
    .replace(/(?<![\d.,€])([01]?\d|2[0-4])[:.]([0-5]\d)(?:\s*uur\b)?(?![\d.,]*\d|\s*(?:euro|%|kg|km|miljoen))/g, function (m, h, mi, i, s) { return !/uur\b/.test(m) && m.indexOf('.') > 0 && !/(?:\b(?:om|van|tot|vanaf|rond|voor|na|en)|[,;:(]|^)\s*$/i.test(s.slice(0, i)) && !/^\s*(?:[-–]|tot|uur)/.test(s.slice(i + m.length)) ? m : klok(h, mi); })
    .replace(/€\s?(\d+(?:\.\d{3})*),(\d\d)(?!\d)/g, function (m, e, c) { return e.replace(/\./g, '') + ' euro' + (c === '00' ? '' : ' ' + Number(c)); })
    .replace(/€\s?(\d+(?:\.\d{3})*)/g, function (m, e) { return e.replace(/\.(?=\d{3})/g, '') + ' euro'; })
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2').replace(/\bSocev\b/g, 'Zo-kef').replace(/([\p{L}\p{N})%])\s*\n+\s*/gu, '$1. ').replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

// Alle getallen in woorden, voor een stem die letterlijk voorleest (gemeten 26-12: "212 euro" werd "twee en een halve euro", "4218" twee cijferparen).
function vol(n) {
  n = Number(n); if (!Number.isInteger(n) || n < 0 || n > 999999) return String(n);
  if (n < 100) return n === 1 ? 'één' : getal(n);
  if (n < 1000) { const h = Math.floor(n / 100), r = n % 100; return (h > 1 ? getal(h) : '') + 'honderd' + (r ? (r === 1 ? 'één' : getal(r)) : ''); }
  if (n < 10000 && n % 100 === 0 && n % 1000) return getal(n / 100) + 'honderd';   // 1500 → vijftienhonderd
  if (n > 1100 && n < 2000) return getal(Math.floor(n / 100)) + 'honderd' + vol(n % 100);   // 1250 → twaalfhonderdvijftig
  const d = Math.floor(n / 1000), r = n % 1000; return (d > 1 ? vol(d) : '') + 'duizend' + (r ? ' ' + vol(r) : '');
}
const MAAND = 'januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december';
function inWoorden(t) {   // na voorStem; codes (A28, POH-3, 3811 BK) blijven zoals ze zijn, op het wegnummer na
  return String(t).replace(new RegExp('(?<![\\d.,-])(\\d{1,2})[-/](\\d{1,2})[-/](20\\d\\d)(?![\\d-])', 'g'), function (m, d, mm, j) { return Number(mm) >= 1 && Number(mm) <= 12 ? vol(d) + ' ' + MAAND.split('|')[mm - 1] + ' ' + jaar(j) : m; })
    .replace(new RegExp('\\b(' + MAAND + ') (20\\d\\d)\\b', 'g'), function (m, a, j) { return a + ' ' + jaar(j); }).replace(/\b(in|sinds|van|voor|tot|vanaf|eind|begin) (20\d\d)\b(?! (?:euro|keer|stuks))/gi, function (m, a, j) { return a + ' ' + jaar(j); })
    .replace(/\b(\d+) euro (\d{1,2})\b/g, function (m, e, c) { return vol(e) + ' euro ' + vol(c); }).replace(/\b([AN])(\d{1,3})\b/g, function (m, a, n) { return a + ' ' + vol(n); })
    .replace(/(?<![\w.,/-])(\d+),(\d{1,2})(?![\w,/-])/g, function (m, a, b) { return vol(a) + ' komma ' + b.split('').map(vol).join(' '); }).replace(/(?<![\w.,/-])(\d{1,6})(?![\w/-]|[.,]\d)(?! ?[A-Z]{2}\b)/g, function (m, n) { return n.length > 1 && n[0] === '0' ? n.split('').map(vol).join(' ') : vol(n); })
    .replace(/ ?%/g, ' procent').replace(/\bkWh\b/g, 'kilowattuur').replace(/\bkm\b/g, 'kilometer').replace(/\bkg\b/g, 'kilo');
}
function jaar(j) { const r = Number(j) - 2000; return 'tweeduizend' + (r ? ' ' + vol(r) : ''); }

// ── natellen: elk getal en elke tijd die hij zegt moet in de bron of in het gesprek staan ──
const EEN = { nul: 0, een: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12, dertien: 13, veertien: 14, vijftien: 15, zestien: 16, zeventien: 17, achttien: 18, negentien: 19 };
const TIENT = { twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70, tachtig: 80, negentig: 90 };
const plat = function (s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’‘]/g, "'"); };
function tot99(w) {
  if (w === '') return null;
  if (w in EEN) return EEN[w];
  if (w in TIENT) return TIENT[w];
  for (const t in TIENT) if (w.endsWith('en' + t)) { const e = w.slice(0, -(t.length + 2)); if (e in EEN && EEN[e] > 0 && EEN[e] < 10) return TIENT[t] + EEN[e]; }
  return null;
}
function woordGetal(w) {
  w = plat(w).replace(/^en(?=.)/, '');
  let m = /^(.*?)duizend(?:en)?(.*)$/.exec(w);
  if (m) { const a = m[1] === '' ? 1 : woordGetal(m[1]), b = m[2] === '' ? 0 : woordGetal(m[2]); return a === null || b === null ? null : a * 1000 + b; }
  m = /^(.*?)honderd(?:en(?!t))?(.*)$/.exec(w);
  if (m) { const a = m[1] === '' ? 1 : tot99(m[1]), b = m[2] === '' ? 0 : tot99(m[2]); return a === null || b === null ? null : a * 100 + b; }
  return tot99(w);
}
// Tijden als minuten binnen twaalf uur, en losse getallen. "half twee" → t:90, "twintig voor zes" → t:340, "17.40" → t:340.
function getallen(tekst) {
  let s = ' ' + plat(tekst).replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1').replace(/euro\s+(?=\d)/g, 'euro ') + ' '; const uit = [];
  s = s.replace(/duizend (?=[a-z]+)/g, function (m, i, h) { return woordGetal((/^[a-z]+/.exec(h.slice(i + m.length)) || [''])[0]) === null ? m : 'duizend'; });   // "vierduizend tweehonderdachttien" is één getal
  const G = '(?:\\d{1,2}|[a-z]+)', lees = function (w) { return /^\d+$/.test(w) ? Number(w) : woordGetal(w); }, tijd = function (m) { uit.push('t' + ((m % 720) + 720) % 720); };
  s = s.replace(/(?<![\d,.])([01]?\d|2[0-4])[:.]([0-5]\d)(?![\d,])/g, function (m, h, mi) { tijd(Number(h) * 60 + Number(mi)); return ' '; });
  s = s.replace(new RegExp('\\b(kwart|' + G + ')(?: minuut| minuten)? (voor|over) (half )?(' + G + ')\\b', 'g'), function (m, a, vo, half, u) { const x = a === 'kwart' ? 15 : lees(a), h = lees(u); if (x === null || h === null || h > 24 || x > 30) return m; tijd(h * 60 - (half ? 30 : 0) + (vo === 'voor' ? -x : x)); return ' '; });
  s = s.replace(new RegExp('\\bhalf (' + G + ')\\b', 'g'), function (m, u) { const h = lees(u); if (h === null || h > 24) return m; tijd(h * 60 - 30); return ' '; });
  s = s.replace(new RegExp('\\b(' + G + ') uur(?: (' + G + '))?\\b', 'g'), function (m, u, mi) { const h = lees(u), x = mi ? lees(mi) : null; if (h === null || h > 24) return m; tijd(h * 60 + (x !== null && x < 60 ? x : 0)); return ' ' + (x === null && mi ? mi : '') + ' '; });
  (s.match(/\d+|[a-z]+/g) || []).forEach(function (w) { const g = lees(w); if (g !== null && !(w === 'een' || w === 'acht' && false)) uit.push('n' + g); });
  return uit;
}
// Welke getallen in wat hij zei staan nergens in de bronnen? Kleine getallen tellen niet (twee dingen, één van de drie); een tijd ook als los uur, 24-uurs of 12-uurs.
// streng: ook een klein getal moet er staan (een herhaling uit het gesprek, een vraag die het snelle model herschreef).
function onbekend(gezegd, bronnen, streng) {
  const heel = bronnen.map(function (x) { return String(x) + ' ' + voorStem(x); }).join(' ');
  gezegd = String(gezegd).replace(/(\d+) (\d{1,3})(?!\d)/g, function (m, a, b) { return new RegExp('(?<!\\d)' + a + b + '(?!\\d)').test(heel) ? a + b : m; });   // het transcript knipt een getal soms ("421 8")
  const b = new Set(), los = new Set();
  bronnen.forEach(function (x) { getallen(x).concat(getallen(voorStem(x))).forEach(function (g) { b.add(g); if (g[0] === 't') { const m = Number(g.slice(1)); los.add(Math.floor(m / 60) || 12); los.add(m % 60); } else los.add(Number(g.slice(1))); }); });
  const kan = function (n) { if ((n <= 12 && !streng) || n === 1 || los.has(n) || (n > 12 && n < 25 && los.has(n - 12))) return true; if (n >= 100 && b.has('n' + Math.floor(n / 100)) && b.has('n' + n % 100)) return true;
    return Array.from(los).some(function (x) { return x >= 1000 && (Math.floor(x / 1000) === n || x % 1000 === n || Math.floor(x / 100) === n || x % 100 === n || (x >= 2000 && x < 2100 && x % 100 === n)); }); };
  return getallen(gezegd).filter(function (g) { if (b.has(g)) return false; if (g[0] === 't') { const m = Number(g.slice(1)); return !(m % 60 === 0 && los.has(m / 60 || 12)); } return !kan(Number(g.slice(1))); });
}

// Een herhaling uit het gesprek: elk stukje met een getal ("tien euro vijftig", "half twee", "veertien mei") moet er woord voor woord zo gestaan hebben.
function letterlijk(gezegd, bron) {
  const los = function (x) { return plat(x).replace(/[^a-z0-9]+/g, ' ').trim(); }, b = ' ' + los(bron) + ' ', w = los(gezegd).split(' '), BIJ = new RegExp('^(?:euro|cent|uur|voor|over|half|kwart|minuten?|procent|komma|' + MAAND + ')$'); let nu = [], goed = true;
  const af = function () { while (nu.length && /^(?:voor|over)$/.test(nu[0])) nu.shift(); while (nu.length && /^(?:voor|over)$/.test(nu[nu.length - 1])) nu.pop(); if (nu.some(function (x) { return woordGetal(x) !== null || /\d/.test(x) || x === 'half'; }) && !(nu.length === 1 && nu[0] === 'een') && b.indexOf(' ' + nu.join(' ') + ' ') < 0) goed = false; nu = []; };
  w.forEach(function (x) { if (woordGetal(x) !== null || /\d/.test(x) || BIJ.test(x)) nu.push(x); else af(); }); af(); return goed;
}

// ── het oor: wanneer praat David, wanneer is hij even stil ──
// alleen de spraakband (hoogdoorlaat 320 Hz, laagdoorlaat 2800 Hz): motorbrom en bandenruis tellen dan nauwelijks mee, een zacht uitgesproken naam wel (gemeten 26-12)
function biquad(soort, f) { const w = 2 * Math.PI * f / RATE, c = Math.cos(w), al = Math.sin(w) / 1.414, a0 = 1 + al, h = soort === 'hoog' ? (1 + c) / 2 : (1 - c) / 2; return [h / a0, (soort === 'hoog' ? -2 : 2) * h / a0, h / a0, -2 * c / a0, (1 - al) / a0]; }
const HOOG = biquad('hoog', 320), LAAG = biquad('laag', 2800);
function rmsBand(a, st) {
  let s = 0; const z = st.z || (st.z = [0, 0, 0, 0]);
  for (let i = 0; i < a.length; i++) { const x = a[i], y = HOOG[0] * x + z[0]; z[0] = HOOG[1] * x - HOOG[3] * y + z[1]; z[1] = HOOG[2] * x - HOOG[4] * y; const u = LAAG[0] * y + z[2]; z[2] = LAAG[1] * y - LAAG[3] * u + z[3]; z[3] = LAAG[2] * y - LAAG[4] * u; s += u * u; }
  return Math.sqrt(s / (a.length || 1));
}
function rms(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / (a.length || 1)); }
const VLOER_MAAL = 1.7, STIL_MS = 340, VAST_MS = 180, BEGIN_MS = 100, VOOR_BROKKEN_MS = 640, SEG_MAX_MS = 45000;
function maakOor(h) {
  const st = {}, hist = []; let vloer = null, n = 0, praat = false, hardMs = 0, stilMs = 0, segMs = 0, seg = [], voor = [], voorMs = 0, echo = 0; const verh = [];
  return {
    slot() { if (!praat) return; praat = false; const raw = Buffer.concat(seg), duur = hardMs; seg = []; hardMs = 0; h.eind(raw, duur); },   // wv5326: hij tikte op Klaar midden in een zin
    get praat() { return praat; }, get vloer() { return vloer; }, get echo() { return echo; },
    // luid = hoe hard Socev op dit moment klinkt (0 = stil): dan ligt de drempel boven zijn eigen echo
    in(buf, luid) {
      const a = new Int16Array(buf.buffer, buf.byteOffset, buf.length >> 1), ms = a.length / (RATE / 1000), r = rmsBand(a, st);
      hist.push(r); if (hist.length > 220) hist.shift();
      if (++n < 8) return;
      if (vloer === null || n % 5 === 0) { const s = hist.slice().sort(function (x, y) { return x - y; }); vloer = s[Math.floor(s.length * 0.12)]; }
      if (luid > 200 && !praat) { verh.push(Math.max(0, r - vloer) / luid); if (verh.length > 75) verh.shift(); if (verh.length >= 40) { const s = verh.slice().sort(function (x, y) { return x - y; }); echo = s[Math.floor(s.length * 0.6)]; } }   // zijn eigen stem uit de speakers: het gewone niveau daarvan telt niet als David
      const hard = r > Math.max(90, vloer * VLOER_MAAL, luid > 200 ? vloer + luid * echo * 1.9 : 0);
      if (!praat) {
        voor.push(buf); voorMs += ms; while (voorMs > VOOR_BROKKEN_MS) { voorMs -= (voor.shift().length >> 1) / (RATE / 1000); }
        hardMs = hard ? hardMs + ms : Math.max(0, hardMs - ms / 2);
        if (hardMs >= BEGIN_MS) { praat = true; seg = voor.slice(); segMs = hardMs; stilMs = 0; voor = []; voorMs = 0; h.begin(luid > 200); }
        return;
      }
      seg.push(buf); segMs += ms;
      if (hard) { hardMs += ms; stilMs = 0; } else stilMs += ms;
      h.duurt(hardMs, segMs);
      if (!hard && h.vast && stilMs >= VAST_MS && stilMs - ms < VAST_MS) h.vast(Buffer.concat(seg));   // wv5248: waarschijnlijk uitgepraat, dus alvast uitschrijven (scheelt ± 0,15 s)
      if (stilMs >= STIL_MS || segMs > SEG_MAX_MS) { praat = false; const raw = Buffer.concat(seg), duur = hardMs; seg = []; hardMs = 0; h.eind(raw, duur); }
    },
  };
}

// ── wat zei hij ──
const HANGT = /(?:\b(?:wacht|weten|vorig jaar|van|de|het|een|en|of|naar|mijn|te|eh+|uh+|ehm|zeg|nou ja|in totaal|eigenlijk|[a-z])|…|\.\.\.|,|-)\s*[.…?]*$/i;
const NIETS = /^(?:\W*(?:h+m+|mm+|o+k[eé]+|ja+|ja ja|nee|juist|precies|goed|mooi|prima|top|ah+|o+h+|eh+m?|uh+m?|fijn|duidelijk|helder)\W*)+$/i;
const STOP = /^\W*(?:nou\s+)?(?:(?:ho|stop|stil|sst+|genoeg|hou (?:maar )?op|laat maar|klaar)\W*(?:maar|even|hoor|nu)?\W*)+$/i;
const DANK = /^\W*(?:ok[eé]\W+|prima\W+|mooi\W+|top\W+|nee\W+)*(?:dank ?(?:je|u)(?: ?wel)?|bedankt|merci|dat was (?:het|alles)|doei|tot (?:straks|zo|later)|fijne dag)\b/i;
const CONTACT = /^\W*(?:(?:hallo|h[eé]|so[ck]ev|zo-?l?k[ei][fv])\W*)*(?:ben je er nog|hoor je (?:me|mij)|ben je daar(?: nog)?|hallo|lukt het(?: nog)?|duurt (?:het|dat) nog lang|hoe ?lang (?:duurt (?:het|dat)|denk je|ben je|heb je)(?: er)? nog(?: (?:mee )?(?:bezig|nodig))?|hoe ver ben je)\b[^.!?]{0,20}[.!?]*\s*$/i;
const VRAAG = /^\W*(?:(?:en|o ja|oh?|eh+|ehm?|h[eé]|ok[eé]|so[ck]ev|zo-?l?k[ei][fv]|zeg|nou|mooi zo|wacht|nee|goed|ja)\b\W*)*(?:wat|wie|waar|wanneer|waarom|hoe|hoeveel|welke?|is|zijn|heeft|heb|hebben|had|werkt|kun|kan|kunnen|moet|mag|staat|komt|gaat|ben|bel|stuur|zet|zoek|kijk|check|lees|vertel|herinner|maak|plan|noteer|ik wil (?:weten|graag)|staan|ligt|klopt|weet|weten|wordt|doet|helpt|geef|regel|leg|vraag|was|waren|zou|zullen)\b/i;
function soortSnel(t) {
  const s = String(t || '').trim();
  if (!/\p{L}{2}/u.test(s)) return 'leeg';
  if (STOP.test(s)) return 'stop'; if (NIETS.test(s)) return 'niets'; if (DANK.test(s)) return 'dank'; if (CONTACT.test(s)) return 'contact';
  return VRAAG.test(s) || (/\?\s*$/.test(s) && s.split(/\s+/).length >= 2) ? 'vraag' : 'iets';
}

module.exports = { HANGT, RATE, getallen, inWoorden, klok, letterlijk, maakOor, onbekend, soortSnel, vol, voorStem };
