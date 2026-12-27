'use strict';
/*
 * tel-stem.js — in de auto meteen een stem (wv5215, David 26-12-2026: "dan duurt het soms zomaar 40 seconden voordat er iets klaar is … dat je echt
 * veel meer richting een gesprek komt. Wellicht direct een antwoord: 'Goede vraag, ik kijk het even na …'"). Bouwplan in de vault: 01_Ontwikkeling/
 * Snel antwoord en gesprek in de auto (bouwplan 26-12-2026).md. Dit bestand is puur (geen fs, geen netwerk); server-delen/tel-snelstem.js koppelt het.
 *
 * GEMETEN 26-12 (mk-scripts/snelheid-2612/proefbank): in december was het na zijn vraag ± 32 s stil (helft), 1 op 10 keer ruim een minuut.
 * wv5246 (David 27-12: "'Ik ben er nog mee bezig', 'Jaaa, even zien...' … voelt als simulatie van slimheid"): de ingesproken openers en de tussenzin van het
 * kleine model zijn weg. Hij hoort een zacht geluidje dat hij gehoord is, en verder alleen zinnen die iets zeggen.
 */
function kaal(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function vlak(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
// ── duurt het langer: één keer zeggen waar hij mee bezig is (uit de vaste stappentabel van beurt-stappen.js: "zoekt in je mail" → "Ik zoek nog even in je mail.") ──
const WW = { kijkt: 'kijk', zoekt: 'zoek', leest: 'lees', haalt: 'haal', zet: 'zet', maakt: 'maak', legt: 'leg', werkt: 'werk', controleert: 'controleer', bereidt: 'bereid', verwerkt: 'verwerk', vraagt: 'vraag', schrijft: 'schrijf', rekent: 'reken', opent: 'open' };
// '' = er is niets concreets te zeggen; dan zegt hij niets.
function voortgangZin(stappen) {
  const l = (stappen || []).map(function (x) { return typeof x === 'string' ? x : x && (x.tekst || x.stap) || ''; }).filter(Boolean);
  for (let i = l.length - 1; i >= 0; i--) {
    const d = kaal(l[i]).replace(/je Brain/g, 'je notities').replace(/^leest (WhatsApp|Telegram|Signal)$/, 'kijkt in je $1').split(' ');
    if (/^(?:zoekt iets op|werkt aan het antwoord)$/i.test(l[i])) continue;
    if (WW[d[0]] && d.length > 1 && l[i].length < 60) return 'Ik ' + WW[d[0]] + ' nu ' + d.slice(1).join(' ') + '.';
  }
  return '';
}

// ── delen: de telefoon haalt elk deel in één keer op, dus het eerste deel is één korte zin; daarna mag het langer ──
const DEEL1_MIN = 25, DEEL1_MAX = 170, DEEL2_MAX = 260, DEEL_MAX = 800;
function zinnen(s) {
  // geen knip na een afkorting of initiaal ("B.V. ", "dr. ", "o.a. "): dan hoort het volgende stuk erbij
  const r = String(s || '').match(/(?:[^.!?…\n]|[.!?…](?![\s]|$))+(?:[.!?…]+|\n|$)/g) || [], uit = [];
  r.map(function (z) { return z.trim(); }).filter(Boolean).forEach(function (z) {
    const v = uit[uit.length - 1];
    if (v && /(?:^|\s)(?:[A-Z]\.(?:[A-Z]\.)*|dr\.|drs\.|mr\.|ir\.|prof\.|o\.a\.|bijv\.|m\.b\.t\.|i\.v\.m\.|z\.s\.m\.|ca\.|nr\.|st\.)$/i.test(v)) uit[uit.length - 1] = v + ' ' + z; else uit.push(z);
  });
  return uit;
}
function knipLang(z, max) {
  const uit = [];
  while (z.length > max) {
    let i = z.lastIndexOf(', ', max);
    if (i < max / 3) i = z.lastIndexOf(' ', max);
    if (i < 1) i = max;
    uit.push(z.slice(0, i + 1).trim()); z = z.slice(i + 1).trim();
  }
  if (z) uit.push(z);
  return uit;
}
function delen(s) {
  const uit = []; let nu = '';
  const max = function () { return uit.length === 0 ? DEEL1_MAX : uit.length === 1 ? DEEL2_MAX : DEEL_MAX; };
  zinnen(s).forEach(function (z0) {
    knipLang(z0, uit.length || nu ? DEEL2_MAX : DEEL1_MAX).forEach(function (z) {
      if (nu && ((uit.length === 0 && nu.length >= DEEL1_MIN) || nu.length + 1 + z.length > max())) { uit.push(nu); nu = ''; }
      nu = nu ? nu + ' ' + z : z;
    });
  });
  if (nu) uit.push(nu);
  return uit;
}

// Telefoonnummers zoals je ze zegt ("nul zes, twaalf, vierendertig …"); zelfde regels als bij de telefoonbandjes.
const nummer = require('./spreektekst.js').nummer;
function nummersUit(t) { return String(t || '').replace(/(?<![\d,.])(0\d(?:(?:\s*-\s*|\s)?\d){8})(?!\d)/g, function (m) { return nummer(m); }); }

// ── geluid ──
function wav(raw, rate) {
  const k = Buffer.alloc(44);
  k.write('RIFF', 0, 'ascii'); k.writeUInt32LE(36 + raw.length, 4); k.write('WAVEfmt ', 8, 'ascii'); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(1, 20); k.writeUInt16LE(1, 22); k.writeUInt32LE(rate, 24); k.writeUInt32LE(rate * 2, 28); k.writeUInt16LE(2, 32);
  k.writeUInt16LE(16, 34); k.write('data', 36, 'ascii'); k.writeUInt32LE(raw.length, 40);
  return Buffer.concat([k, raw]);
}
function stilte(ms, rate) { rate = rate || 24000; return wav(Buffer.alloc(2 * Math.round(rate * ms / 1000)), rate); }
// Kale PCM (16 bit mono): stilte aan het begin weg (de stem begint met ± 0,25 s niets) en aan het eind ingekort; het geluid zelf blijft gelijk.
// "Gehoord": twee zachte tonen, 0,2 s, ruim onder het niveau van de stem. Kale PCM 24 kHz.
function gehoord() {
  const R = 24000, b = Buffer.alloc(2 * Math.round(R * 0.2));
  [[523.25, 0, 0.11], [659.25, 0.08, 0.12]].forEach(function (x) { const a = Math.round(x[1] * R), n = Math.round(x[2] * R); for (let i = 0; i < n && 2 * (a + i) + 1 < b.length; i++) { const p = 2 * (a + i); b.writeInt16LE(b.readInt16LE(p) + Math.round(1100 * Math.sin(Math.PI * i / n) ** 2 * Math.sin(2 * Math.PI * x[0] * i / R)), p); } });
  return b;
}
function trim(raw, rate, voorMs, naMs) {
  const n = raw.length >> 1, drempel = 260, blok = Math.round(rate / 100);
  const luid = function (i) { let p = 0; for (let k = i; k < Math.min(n, i + blok); k++) { const a = Math.abs(raw.readInt16LE(k * 2)); if (a > p) p = a; } return p > drempel; };
  let a = 0; while (a < n && !luid(a)) a += blok;
  if (a >= n) return raw;
  let e = n - blok; while (e > a && !luid(Math.max(0, e))) e -= blok;
  const van = Math.max(0, a - Math.round(rate * (voorMs == null ? 40 : voorMs) / 1000)), tot = Math.min(n, e + blok + Math.round(rate * (naMs == null ? 250 : naMs) / 1000));
  return raw.subarray(van * 2, tot * 2);
}

// ── namen rechtzetten, op de pod zelf (Codex MOET 1: namen van collega's gaan niet als hulplijst naar de uitschrijver) ──
// "Lineke" → "Lieneke", "Amado" → "Amadou": alleen als het gehoorde woord zelf geen bekende voornaam is en precies één bekende voornaam zo klinkt.
function klank(n) {
  return vlak(n).replace(/[^a-z]/g, '').replace(/ie|ij|y/g, 'i').replace(/ou|au|oe|oo/g, 'o').replace(/ee|ei/g, 'e').replace(/aa/g, 'a').replace(/uu/g, 'u').replace(/ph/g, 'f').replace(/ck|c|q/g, 'k').replace(/z/g, 's').replace(/dt|th/g, 't').replace(/(.)\1+/g, '$1').replace(/h$/, '');
}
function naamIndex(namen, eigen) {   // eigen: namen waar hij het vaak over heeft (personeel); daarvoor mag de klank één letter schelen ("Joosje" → "Joosja")
  const op = new Map(), ken = new Set(), dicht = new Map();
  (eigen || []).forEach(function (n) { const v = String(n || '').trim().split(/\s+/)[0]; if (/^\p{Lu}\p{Ll}{3,}$/u.test(v)) dicht.set(v, klank(v)); });
  (namen || []).forEach(function (n) { const v = String(n || '').trim().split(/\s+/)[0]; if (!/^\p{Lu}\p{Ll}{3,}$/u.test(v)) return; ken.add(vlak(v)); const k = klank(v); if (!op.has(k)) op.set(k, new Set()); op.get(k).add(v); });
  return { op: op, ken: ken, dicht: dicht };
}
function eenVerschil(a, b) { if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++; return Math.max(a.length, b.length) - i - j <= 1; }
function namenRecht(tekst, ix) {
  if (!ix || !ix.op.size) return tekst;
  return String(tekst).replace(/(?<=\p{L}[^.!?]*\s)\p{Lu}\p{Ll}{3,}(?!\p{L})/gu, function (w) {   // niet het eerste woord van een zin
    if (ix.ken.has(vlak(w))) return w;
    const k = klank(w), s = ix.op.get(k); if (s) return s.size === 1 ? Array.from(s)[0] : w;
    const l = ix.dicht && k.length >= 4 ? Array.from(ix.dicht).filter(function (x) { return eenVerschil(k, x[1]); }) : []; return l.length === 1 ? l[0][0] : w;
  });
}

// ── uitschrijven: bekende spookzinnen op stilte of geruis, en een nagepraat namenlijstje ──
const SPOOK = /amara\.org|ondertitel|bedankt voor het (kijken|luisteren)|dank (je|u) (wel )?voor het (kijken|luisteren)|abonneer|^\W*(thank you( (very much|for watching))?|thanks for watching|you|bye)\W*$/i;
function spook(t) {
  const w = kaal(t).split(' ').length;
  return (w <= 8 && /amara\.org|^ondertitel(ing|d) (door|van)/i.test(t)) || (w <= 4 && SPOOK.test(t));
}

// Wat er in deze beurt anders is dan bij een getypte vraag; komt achter zijn vraag (gegeven aan Socev, niet aan David).
const AUTO_KORT = '\n[Systeem: gesproken in de auto. Begin meteen met het antwoord, in één korte zin die op zichzelf klopt (niet met wat je deed of hebt nagezocht). ' +
  'Hooguit drie zinnen; de rest onder "Verder in de app:". Alleen langer als hij om uitleg, voorlezen of een samenvatting vraagt. Zoek niet verder dan nodig is voor dat antwoord.]';

module.exports = { nummersUit, naamIndex, namenRecht, voortgangZin, zinnen, delen, wav, stilte, gehoord, trim, spook, AUTO_KORT };
