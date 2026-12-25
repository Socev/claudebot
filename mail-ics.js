'use strict';
/*
 * mail-ics.js — een agenda-uitnodiging (.ics) bij een mail als één leesbare regel (wv5107, de Mail-extensie deel B). WAAROM: bij zo'n mail staat datum, tijd en plek vaak alleen in de bijlage; de
 * tekst is dan leeg of alleen een disclaimer, en Socev stelde niets voor. Leest alleen; alles eruit is gegeven, zoals de mail zelf. Herhalingen worden genoemd, niet uitgerekend.
 */
const MND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const kort = function (s, n) { s = String(s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// "20261214T140000Z" (UTC), "20261214T150000" (de tijd zoals hij er staat; een zone uit Europa/Amsterdam of zonder zone lezen we als hier) of "20261214" (hele dag)
function moment(v, zone) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{0,2}(Z)?)?$/.exec(String(v || '').trim()); if (!m) return null;
  if (!m[4]) return { dag: Number(m[3]) + ' ' + MND[m[2] - 1] + ' ' + m[1], tijd: null, week: new Date(Date.UTC(+m[1], m[2] - 1, +m[3], 12)).toLocaleDateString('nl-NL', { weekday: 'long', timeZone: 'UTC' }) };
  if (!m[6] && zone && !/^"?(?:W\. Europe|Romance|Central Europe\w*|Europe\/(?:Amsterdam|Berlin|Brussels|Paris|Vienna|Madrid|Rome))/i.test(zone)) return null;   // andere zone: liever niets dan een verkeerde tijd
  if (!m[6]) return Object.assign(moment(m[1] + m[2] + m[3]), { tijd: m[4] + ':' + m[5] });
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])), z = { timeZone: 'Europe/Amsterdam' };
  return { dag: d.toLocaleDateString('nl-NL', Object.assign({ day: 'numeric', month: 'long', year: 'numeric' }, z)), tijd: d.toLocaleTimeString('nl-NL', Object.assign({ hour: '2-digit', minute: '2-digit' }, z)), week: d.toLocaleDateString('nl-NL', Object.assign({ weekday: 'long' }, z)) };
}
function icsRegel(bron) {
  const t = String(bron || '').slice(0, 200000).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, ''), e = /BEGIN:VEVENT\n([\s\S]*?)\nEND:VEVENT/.exec(t); if (!e) return null;
  const veld = function (n) { const m = new RegExp('^' + n + '((?:;[^:\\n]*)?):(.*)$', 'mi').exec(e[1]); return m ? { p: m[1], v: m[2] } : null; };
  const zone = function (x) { const m = x && /TZID=([^;:]+)/i.exec(x.p); return m ? m[1] : ''; }, s = veld('DTSTART'), b = s && moment(s.v, zone(s)); if (!b) return null;
  const x = veld('DTEND'), f = x && moment(x.v, zone(x)), wat = veld('SUMMARY'), plek = veld('LOCATION'), weg = /^METHOD:CANCEL/mi.test(t) || /^STATUS:CANCELLED/mi.test(e[1]);
  return (weg ? 'Afgezegd in de agenda-uitnodiging: ' : 'Agenda-uitnodiging: ') + (kort(wat && wat.v, 160) || '(zonder titel)') + ', ' + b.week + ' ' + b.dag + (b.tijd ? ' om ' + b.tijd + (f && f.tijd ? ' tot ' + f.tijd : '') + ' uur' : '') + (plek && kort(plek.v, 120) ? ', plek: ' + kort(plek.v, 120) : '') + (veld('RRULE') ? ' (herhaalt zich)' : '') + '.';
}
module.exports = { icsRegel, moment };
