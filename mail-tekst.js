'use strict';
/*
 * mail-tekst.js — wv5051 (24-12-2026): de tekst van een mail zonder platte versie. Het lees-luik geeft bij mail_gesprek een lege `tekst` als een bericht alleen html heeft (± 10 %
 * van de mails); het voorstel in Gmail noemde zo'n mail dan "leeg". Aangeroepen op één plek: mailGesprekLees (server-delen/voorwerk-onderzoeksrun-leesluik-voor.js).
 *   htmlTekst(html) → platte tekst: stijl, script, kop, commentaar en verborgen voorbeeldtekst weg, regels behouden. Lineair in de invoer; wordt nooit als html getoond.
 *   vulTekst(berichten, lees, fout) → vult lege `tekst`: eerst uit de html van het bericht zelf, anders lees(id) (mail_lezen; html te groot of apart bewaard), hooguit de LEES nieuwste.
 */
const MAX_TEKST = 20000, MAX_LUIK = 12000, MAX_HTML = 400000, MAX_TAG = 8000, LEES = 3;
const RUW = /^(?:style|script|title|template)$/, LEEG_EL = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const BLOK = /^(?:address|article|blockquote|br|center|dd|div|dl|dt|footer|form|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tr|ul)$/;
const ONZICHTBAAR = /[\u00ad\u034f\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const VERBORGEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|max-height\s*:\s*0(?:px)?\s*(?:;|!|$))/i;
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', euro: '€', pound: '£', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', sect: '§', times: '×', frac12: '½', szlig: 'ß', zwnj: '', zwj: '', shy: '', lrm: '', rlm: '' };
const TEKEN = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', ring: '\u030a' };

function ontEntiteit(s) {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z]{2,8}[0-9]{0,2}));/gi, function (m, hex, dec, naam) {
    if (naam) {
      const k = naam.toLowerCase(), a = /^([a-z])(acute|grave|uml|circ|tilde|cedil|ring)$/i.exec(naam);
      return Object.hasOwn(ENT, k) ? ENT[k] : a ? (a[1] + TEKEN[a[2].toLowerCase()]).normalize('NFC') : m;
    }
    const n = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    if (n >= 128 && n < 160) return new TextDecoder('windows-1252').decode(Uint8Array.of(n));   // oude Outlook-mail: &#146; is een apostrof
    return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ' ';
  });
}
function vol(t) { return typeof t === 'string' && t.replace(ONZICHTBAAR, '').trim() !== ''; }
// Einde van een tag, een > binnen aanhalingstekens telt niet; -1 = geen einde
function tagEinde(s, van) {
  let q = '';
  for (let i = van, tot = Math.min(s.length, van + MAX_TAG); i < tot; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') return i;
  }
  return s.indexOf('>', van);
}
function htmlTekst(html) {
  const s = String(html == null ? '' : html).slice(0, MAX_HTML), naamRe = /<(\/?)([a-z][a-z0-9:-]*)/iy;
  let uit = '', i = 0, pre = 0, weg = null, verbergen = true;   // weg = { naam, diep, terug, uit }: binnen een verborgen element
  const erbij = function (t) { if (!weg) uit += pre ? t : t.replace(/\s+/g, ' '); };
  for (;;) {
    const lt = s.indexOf('<', i);
    erbij(s.slice(i, lt < 0 ? s.length : lt));
    let klaar = lt < 0;
    if (!klaar) {
      naamRe.lastIndex = lt;
      const m = naamRe.exec(s);
      if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 2); if (e < 0) klaar = true; else i = e + 3; }
      else if (!m && !/[!?/]/.test(s[lt + 1] || '')) { erbij('<'); i = lt + 1; }   // gewone tekst: "a < b"
      else {
        const e = tagEinde(s, m ? naamRe.lastIndex : lt + 1);
        if (e < 0) klaar = true;
        else {
          i = e + 1;
          const naam = m ? m[2].toLowerCase() : '', dicht = !!m && m[1] === '/';
          if (!dicht && RUW.test(naam)) {
            const r = new RegExp('</' + naam + '\\s*>', 'gi'); r.lastIndex = i;
            const d = r.exec(s);
            if (d) i = r.lastIndex; else klaar = true;
          } else if (weg) {
            if (naam === weg.naam && (weg.diep += dicht ? -1 : 1) === 0) weg = null;
          } else {
            if (verbergen && !dicht && naam && !LEEG_EL.test(naam) && naam !== 'body' && naam !== 'html') {
              const st = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(s.slice(naamRe.lastIndex, Math.min(e, lt + MAX_TAG)));
              if (st && VERBORGEN.test(st[1] || st[2] || '')) { weg = { naam, diep: 1, terug: i, uit }; continue; }
            }
            if (naam === 'pre') pre = Math.max(0, pre + (dicht ? -1 : 1));
            if (BLOK.test(naam)) uit += '\n'; else if (naam === 'td' || naam === 'th') uit += ' ';
          }
        }
      }
    }
    if (!klaar) continue;
    if (!weg) break;
    uit = weg.uit; i = weg.terug; weg = null; verbergen = false;   // verborgen element zonder einde: dan liever alles tonen dan de mail kwijt (één keer)
  }
  return ontEntiteit(uit).replace(ONZICHTBAAR, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function vulTekst(berichten, lees, fout) {
  const nog = [];
  for (const b of Array.isArray(berichten) ? berichten : []) {
    if (!b || typeof b !== 'object' || vol(b.tekst)) continue;
    const t = typeof b.html === 'string' ? htmlTekst(b.html) : '';
    if (t) { b.tekst = t.slice(0, MAX_TEKST); b.tekst_afgekapt = t.length > MAX_TEKST || b.html.length > MAX_HTML; } else nog.push(b);
  }
  await Promise.all(nog.slice(-LEES).map(async function (b) {
    try {
      const m = await lees(String(b.id));
      if (m && typeof m === 'object' && String(m.id || '') === String(b.id) && vol(m.tekst)) { b.tekst = m.tekst; b.tekst_afgekapt = m.tekst.length >= MAX_LUIK; }
    } catch (e) { fout(e); }   // de rest van het gesprek blijft bruikbaar
  }));
  return berichten;
}
module.exports = { htmlTekst, vulTekst };
