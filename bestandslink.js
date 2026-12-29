'use strict';
// bestandslink.js — wv5358 (David 29-12-2026 16:24: "ik krijg hem weer als GitHub-link in dat rapport. Ik wil hem gewoon hier als APK. Nooit
// een GitHub-link, want dat kan ik hier helemaal niet open op mijn mobiel"). De repo's zijn privé: zonder inlog bij GitHub geeft zo'n link 404.
// Een link naar een release-bestand in een eigen repo wordt in tekst voor David het bestand in de app, als de klus dat bestand zelf opleverde.
// Zit het er niet bij, dan verdwijnt de dode link en staat er de naam met "bestand niet meegeleverd"; de pod haalt nooit zelf iets op.
// Puur: geen schijf, geen netwerk. Gebruikt door server-delen/tabs-agents-fase5a.js (appBestandLinks) en vj-knoplink.js; de kaartscripts
// hebben dezelfde vorm in mk-scripts/kaart_knop.py (GITHUB_BESTAND_RE).
const URL_BRON = 'https?:\\/\\/(?:www\\.)?github\\.com\\/Socev\\/[\\w.-]+\\/releases\\/(?:download\\/[^\\s\\/<>"\'`()\\[\\]]+|latest\\/download)\\/[^\\s<>"\'`()\\[\\]{}|*]+';
const LINK_RE = new RegExp('\\[([^\\]\\n]*)\\]\\(\\s*<?(' + URL_BRON + ')>?(?:\\s+"[^"\\n]*")?\\s*\\)|<(' + URL_BRON + ')>|`(' + URL_BRON + ')`|(' + URL_BRON + ')', 'gi');
const HEEL_RE = new RegExp('^' + URL_BRON + '$', 'i');
const NIET_MEE = ' (bestand niet meegeleverd)';

function isReleaseBestand(u) { return HEEL_RE.test(String(u || '').trim()); }
function naamUit(u) {
  const deel = u.split(/[?#]/)[0].split('/').pop();
  try { return decodeURIComponent(deel); } catch (e) { return deel; }
}
// GitHub maakt van spaties en bijzondere tekens in een bestandsnaam één punt; letters, cijfers, streepjes en hoofdletters blijven zoals ze zijn
function githubNaam(n) { return String(n || '').replace(/[^A-Za-z0-9._-]+/g, '.').replace(/\.{2,}/g, '.').replace(/^\.|\.$/g, ''); }
// Precies één bestand met deze naam, anders één waarvan GitHub precies deze naam maakt; twee kandidaten = geen (nooit gokken).
function vind(naam, bestanden) {
  const l = (bestanden || []).filter(function (b) { return b && Number.isInteger(b.n); });
  const zelfde = l.filter(function (b) { return b.naam === naam; });
  if (zelfde.length) return zelfde.length === 1 ? zelfde[0] : null;
  const bijna = l.filter(function (b) { return githubNaam(b.naam) === naam; });
  return bijna.length === 1 ? bijna[0] : null;
}
// bestanden = [{n, naam}] van klus jobId. Geeft { tekst, ontbreekt: [namen] }; zonder zo'n link precies dezelfde tekst.
function vervang(tekst, jobId, bestanden) {
  const ontbreekt = [];
  if (typeof tekst !== 'string' || !/github\.com\/Socev\//i.test(tekst)) return { tekst: tekst, ontbreekt: ontbreekt };
  const uit = tekst.replace(LINK_RE, function (heel, label, inLink, inHaken, inCode, kaal) {
    let url = inLink || inHaken || inCode || kaal, staart = '';
    if (kaal) { staart = /[.,;:!?…]*$/.exec(kaal)[0]; url = kaal.slice(0, kaal.length - staart.length); }
    const naam = naamUit(url), b = vind(naam, bestanden);
    const kop = String(label && !/github\.com\//i.test(label) ? label : (b ? b.naam : naam)).replace(/[\[\]\n]/g, ' ').trim() || naam;
    if (b && jobId) return '[' + kop + '](https://app.socev.dev/?app=bestanden&bestand=' + jobId + '/' + b.n + ')' + staart;
    if (ontbreekt.indexOf(naam) < 0) ontbreekt.push(naam);
    return kop + NIET_MEE + staart;
  });
  return { tekst: uit, ontbreekt: ontbreekt };
}
module.exports = { isReleaseBestand, vervang };
