'use strict';
// OVIS Docs — Delen › Openbaar (wv1382, stap c; bouwplan "01_Ontwikkeling/OVIS Docs - bouwplan (26-10-2026).md" § 3.3, Opus-review § 7 #7–#11).
// WAAROM. David (26-10 15:31): "Nu zet ik vaak dingen over in PDF om te delen met anderen - maar PDF moet de wereld uit... Maar de meeste
// mensen kunnen niet overweg met Markdown." Hij drukt in de App Docs op Delen en krijgt een link naar een nette, leesbare pagina op
// deel.socev.dev; onder Gedeeld ziet hij wat er buiten staat en trekt hij een deling met één knop in. Davids Ja op het subdomein: 26-10 21:58.
//
// Werking. De pod rendert de markdown zelf (escapende renderer, afgeleid van socev-site build.js; wikilinks → platte tekst, alleen
// http(s)-links, %%…%% en <!-- --> eruit) tot één HTML-pagina in de publieke stijl (licht, schreefloos, geen meta). De App toont David
// vooraf precies die pagina; delen kan alleen met de sha van wat hij zag. De HTML gaat via de Cloudflare D1-API in de tabel `deel`; de
// Pages Function op deel.socev.dev (socev-app/deel/worker.js) geeft hem onder /p/<slug> terug. Intrekken = D1-rij weg: de volgende
// aanvraag is 404, de inhoud zat nooit in een deployment of git.
//
// Poort vóór elke deling (grondwet 2 en 3; review #8):
// - nooit te delen: alles wat op een vaste plek dicht of verborgen is (Privé, Gesprekken, personeel, bronnen), 00_Systeem, Beveiliging,
//   dossier-, patiënt-, personeels- en gespreksmappen, en de pagina's die Socev zelf bijhoudt;
// - het masker van secondbrain.js in de strenge poortstand (geheimen.js, wv3405) met IBAN en BSN aan, op de gerenderde tekst incl. titel, linklabels en linkadressen: treffer = weigeren;
// - namen (contactenlijst + medewerkerspagina's, zoals socev-site namenpoort.js toetsProza): de App toont de namen en David bevestigt
//   expliciet (niet zelf weghalen: geheugen publiceren-niet-zelf-sanitiseren). Is de namenlijst niet te lezen, dan is de poort dicht.
// Slug alleen willekeurig (geen naam in de URL). Register /opt/data/docs/gedeeld.json (0600): pad-HMAC ↔ slug, soort, titel, sinds, sha256.
// Het register bevat de slugs (= de links); het auditlog nooit (alleen domein + HMAC van het pad).
//
// Beveiligd (wv1383, stap d; bouwplan § 3.4, review #7 en #9). David kiest 1–10 mailadressen; per deling maakt de pod een eigen
// Cloudflare Access-app op deel.socev.dev/b/<slug> (beleid: precies die adressen, alleen One-time PIN, sessie 24 u). Een padspecifieke app
// wint van de app op het hele subdomein (alleen David). De Function controleert daarnaast zelf de Access-JWT (aud van die app, mail in de
// ontvangers: D1 bewaart alleen sha256 van elk adres). Toestaanlijst (review #9): de pod raakt alleen Access-apps waarvan het domein precies
// deel.socev.dev/b/<slug> is, met een slug die in het deelregister staat (gedeeld.json, of D1 bij opruimen); bij wijzigen en verwijderen eerst
// de app ophalen en het domein vergelijken. server.js bewaakt het nog eens (alleen access/apps[/<uuid>], alleen dat domein in de body).
// Geen nieuwe sleutels of credentials: het pod-token dat de Access-apps al beheerde. Van soort wisselen kan niet (eerst intrekken).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
// OVIS-favicon als data:-URI (wv1783, Design Manager DS10): de deelpagina laadt niets (CSP img-src data:); ontbreekt de module, dan geen icoon.
const POD_FAVICON = (function () { try { return require('./huisstijl-pod.js').POD_FAVICON || ''; } catch (e) { return ''; } })();

const MAX_HTML = 1536 * 1024;      // D1: rij ≤ 2 MB
const MAX_NAMEN = 25;
const NAMEN_VERS_MS = 10 * 60 * 1000;
const ALLEEN_LEZEN_NAAM = ['actueel.md', 'claude.md', 'claude.local.md', 'agents.md'];
const NOOIT_MAPDEEL = /(beveiliging|dossier|patient|patiënt|client|cliënt|sollicit|medewerker|personeel|gesprek)/i;
const SLUG_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_ONTVANGERS = 10;
const MAIL_RE = /^[a-z0-9._%+'-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const mailHash = (m) => crypto.createHash('sha256').update(String(m).trim().toLowerCase(), 'utf8').digest('hex');

// Mailadressen van David → schone lijst (kleine letters, uniek) of een fout in gewone taal.
function ontvangersUit(lijst) {
  const ruw = Array.isArray(lijst) ? lijst : typeof lijst === 'string' ? lijst.split(/[\s,;]+/) : [];
  const uit = [];
  for (const x of ruw) {
    const m = String(x == null ? '' : x).trim().toLowerCase();
    if (!m) continue;
    if (m.length > 254 || !MAIL_RE.test(m) || m.indexOf('..') >= 0) return { fout: '"' + String(x).slice(0, 80) + '" is geen mailadres' };
    if (uit.indexOf(m) < 0) uit.push(m);
  }
  if (!uit.length) return { fout: 'vul minstens één mailadres in' };
  if (uit.length > MAX_ONTVANGERS) return { fout: 'hooguit ' + MAX_ONTVANGERS + ' mailadressen per pagina' };
  return { lijst: uit };
}

// ── renderer ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Bewust klein en voorspelbaar (zoals build.js): eerst alles escapen, daarna alleen vaste tags invoegen. Geen ruwe HTML, geen scripts,
// geen beelden (de CSP van de Function laat alleen data:-beelden toe; een beeld toont zijn alt-tekst).
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const ontEsc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// Wat niet zichtbaar hoort: frontmatter, BOM, Obsidian-commentaar %%…%% (ook open tot het eind, zoals Obsidian) en HTML-commentaar.
function voorbewerk(src) {
  let s = String(src == null ? '' : src).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');   // stuurtekens (o.a. de plaatshouders van inline) eruit
  s = s.replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(\n|$)/, '');
  s = s.replace(/%%[\s\S]*?(%%|$)/g, '');
  s = s.replace(/<!--[\s\S]*?(-->|$)/g, '');
  return vouwLijstitemsTerug(s);
}

// Zachte regelafbreking binnen een lijstitem terugvouwen (uit socev-site publiceer-vaultpagina.js): de vault breekt lange regels op
// ± 100 tekens; zonder dit valt één punt uiteen in een halve zin plus een losse alinea.
function vouwLijstitemsTerug(src) {
  const uit = [];
  let inItem = false;
  for (const regel of src.split('\n')) {
    const m = regel.match(/^(\s*>\s?)?(.*)$/);
    const prefix = m[1] || '', kaal = m[2];
    const isItem = /^\s*([-*+]|\d+[.)])\s+/.test(kaal);
    const isVervolg = /^\s{2,}\S/.test(kaal);
    if (inItem && isVervolg && !isItem && !/^\s*(```|~~~)/.test(kaal)) { uit[uit.length - 1] += ' ' + kaal.trim(); continue; }
    if (isItem) inItem = true;
    else if (kaal.trim() === '' || !isVervolg) inItem = false;
    uit.push(prefix + kaal);
  }
  return uit.join('\n');
}

// [label](url "titel"): dezelfde treffers als t.replace(/\[([^\]\n]+)\]\(([^)\s]+)(?:\s+&quot;[^\n]*?&quot;)?\)/g, (m, l, u) => f(l, u)),
// maar lineair (wv1889; die regex is kwadratisch bij "[[[[…" of "[a](x[a](x…", review wv1854: 128 kB ± 6 s in het serverproces). Een
// mislukte poging slaat elke [ tot de eerstvolgende ] over (die mislukken net zo) en alle zoekacties lopen alleen vooruit.
function vervangLinks(t, f) {
  const vooruit = (re) => {   // eerste treffer vanaf `van` (t.length = geen); hergebruikt zolang die nog voor ons ligt
    let van0 = -1, hier = -1;
    return (van) => { if (hier < van || van < van0) { re.lastIndex = van0 = van; const m = re.exec(t); hier = m ? m.index : t.length; } return hier; };
  };
  const sluit = vooruit(/[\]\n]/g), urlEind = vooruit(/[)\s]/g), nietWit = vooruit(/\S/g), titelEind = vooruit(/&quot;\)/g), regelEind = vooruit(/\n/g);
  let uit = '', vanaf = 0, p = t.indexOf('[');
  while (p >= 0) {
    const q = sluit(p + 1);
    if (q >= t.length) break;
    let s = -1, eind = -1;
    if (t[q] === ']' && q > p + 1 && t[q + 1] === '(') {
      s = urlEind(q + 2);
      if (s > q + 2 && t[s] === ')') eind = s + 1;
      else if (s > q + 2 && s < t.length) {   // witruimte na het adres: alleen nog goed met een titel &quot;…&quot;)
        const w = nietWit(s);
        if (t.startsWith('&quot;', w)) { const k = titelEind(w + 6); if (k < t.length && regelEind(w + 6) >= k) eind = k + 7; }
      }
    }
    if (eind < 0) { p = t.indexOf('[', q + 1); continue; }
    uit += t.slice(vanaf, p) + f(t.slice(p + 1, q), t.slice(q + 2, s));
    vanaf = eind;
    p = t.indexOf('[', eind);
  }
  return uit + t.slice(vanaf);
}

const wikiLabel = (binnen) => {
  const delen = binnen.split(/\\?\|/);
  if (delen.length > 1 && delen.slice(1).join('|').trim()) return delen.slice(1).join('|').trim();
  const [pad, kop] = delen[0].split('#');
  return (pad.split('/').pop().replace(/\.md$/i, '') || (kop || '').trim()).trim();
};

function maakInline(hrefs) {
  return function inline(s) {
    let t = esc(s);
    const stuk = [];
    const zet = (html) => { stuk.push(html); return '\u0001' + (stuk.length - 1) + '\u0001'; };
    t = t.replace(/`([^`\n]+)`/g, (m, c) => zet('<code>' + c + '</code>'));
    // wv1889: embed en beeld nemen bij een mislukte poging alles tot de eerste ] (en de eerste )) in één slag mee; latere ![ daarbinnen
    // mislukken net zo. Zo blijft de uitkomst gelijk aan /!\[\[[^\]\n]*\]\]/ en /!\[([^\]\n]*)\]\([^)\n]*\)/, maar lineair.
    t = t.replace(/!\[\[[^\]\n]*(\]\])?/g, (m, dicht) => dicht ? '' : m);                 // embed: inhoud staat niet online
    t = t.replace(/\[\[([^\[\]\n]+?)\]\]/g, (m, b) => wikiLabel(ontEsc(b)) ? esc(wikiLabel(ontEsc(b))) : '');
    t = t.replace(/!\[([^\]\n]*)(?:\]\([^)\n]*(\))?)?/g, (m, alt, dicht) => dicht ? alt : m);   // beeld → alt-tekst
    t = vervangLinks(t, (l, u) => {
      const echt = ontEsc(u).replace(/^<|>$/g, '');
      if (!/^https?:\/\/[^\s]+$/i.test(echt)) return l;
      hrefs.push(echt);
      return zet('<a href="' + esc(echt) + '" rel="noopener noreferrer nofollow">') + l + zet('</a>');
    });
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<\u0001]+[^\s<.,;:!?)\u0001'"])/g, (m, voor, u) => {
      const echt = ontEsc(u);
      hrefs.push(echt);
      return voor + zet('<a href="' + esc(echt) + '" rel="noopener noreferrer nofollow">' + u + '</a>');
    });
    t = t.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>');
    t = t.replace(/(^|[^*])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^\w])_([^_\s][^_\n]*?)_(?!\w)/g, '$1<em>$2</em>');
    t = t.replace(/~~([^~\n]+)~~/g, '<del>$1</del>').replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
    for (let i = 0; i < 3 && /\u0001\d+\u0001/.test(t); i++) t = t.replace(/\u0001(\d+)\u0001/g, (m, n) => stuk[Number(n)]);
    return t;
  };
}

// Kop: zelfde uitkomst als /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(r), maar lineair (wv1889; die regex is kubisch bij een lange reeks spaties
// in de kop: 4 kB ± 4 s). De inhoud is alles na de hekjes en witruimte, min de langste staart van witruimte, hekjes, witruimte; de punt
// van .*? gaat niet over een regeleinde, dus staat er daarvoor nog een, dan is het geen kop.
function kopUit(r) {
  const m = /^(#{1,6})\s+/.exec(r);
  if (!m) return null;
  const wit = (c) => /\s/.test(c);
  let eind = r.length;
  while (eind > m[0].length && wit(r[eind - 1])) eind--;
  while (eind > m[0].length && r[eind - 1] === '#') eind--;
  while (eind > m[0].length && wit(r[eind - 1])) eind--;
  const inhoud = r.slice(m[0].length, eind);
  return /[\n\r\u2028\u2029]/.test(inhoud) ? null : [r, m[1], inhoud];
}

// Scheidingslijn: zelfde als /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(r), zonder terugloop (wv1889: een regel van 2 MB '*' gaf daar een
// RangeError). Na hooguit drie tekens witruimte alleen nog dat ene teken en witruimte, en het teken minstens drie keer.
function isLijn(r) {
  const m = /^\s{0,3}([-*_])/.exec(r);
  if (!m) return false;
  let n = 0;
  for (let i = m[0].length - 1; i < r.length; i++) { if (r[i] === m[1]) n++; else if (!/\s/.test(r[i])) return false; }
  return n >= 3;
}

function markdownNaarHtml(src, inline) {
  const regels = src.split('\n');
  const uit = [];
  let i = 0;
  const lijst = [];   // [{tag, ind}]
  const sluitLijst = (tot) => { while (lijst.length > (tot || 0)) uit.push('</li></' + lijst.pop().tag + '>'); };
  const isTabelScheiding = (r) => /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/.test(r) && /-/.test(r) && /\|/.test(r);   // wv1889: geen \s*\|?\s* meer (kwadratisch)
  const cellen = (rij) => rij.replace(/\\\|/g, '\u0002').replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.replace(/\u0002/g, '\\|').trim());
  const blokStart = /^(#{1,6}\s|>|```|~~~|\s*([-*+]|\d+[.)])\s)/;
  while (i < regels.length) {
    const r = regels[i];
    const hek = /^\s*(```|~~~)/.exec(r);
    if (hek) {
      sluitLijst();
      const code = [];
      i++;
      while (i < regels.length && !new RegExp('^\\s*' + hek[1]).test(regels[i])) { code.push(regels[i]); i++; }
      i++;
      uit.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
      continue;
    }
    const cal = /^>\s*\[!([\w-]+)\][+-]?\s*(.*)$/.exec(r);
    if (cal) {
      sluitLijst();
      const soort = cal[1].toLowerCase();
      const klasse = ['warning', 'caution', 'attention'].indexOf(soort) >= 0 ? 'c-let' : ['danger', 'error', 'bug', 'failure'].indexOf(soort) >= 0 ? 'c-fout'
        : ['tip', 'done', 'success', 'check'].indexOf(soort) >= 0 ? 'c-tip' : 'c-noot';
      const body = [];
      i++;
      while (i < regels.length && /^>/.test(regels[i])) { body.push(regels[i].replace(/^>\s?/, '')); i++; }
      uit.push('<div class="callout ' + klasse + '">' + (cal[2] ? '<div class="ct">' + inline(cal[2]) + '</div>' : '') + markdownNaarHtml(body.join('\n'), inline) + '</div>');
      continue;
    }
    if (/^>/.test(r)) {
      sluitLijst();
      const body = [];
      while (i < regels.length && /^>/.test(regels[i])) { body.push(regels[i].replace(/^>\s?/, '')); i++; }
      uit.push('<blockquote>' + markdownNaarHtml(body.join('\n'), inline) + '</blockquote>');
      continue;
    }
    if (/\|/.test(r) && i + 1 < regels.length && isTabelScheiding(regels[i + 1])) {
      sluitLijst();
      const kop = cellen(r);
      i += 2;
      const body = [];
      while (i < regels.length && /\|/.test(regels[i]) && regels[i].trim() !== '') { body.push(cellen(regels[i])); i++; }
      uit.push('<div class="tabel"><table><thead><tr>' + kop.map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>' +
        body.map((rij) => '<tr>' + rij.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    const h = kopUit(r);
    if (h) { sluitLijst(); uit.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>'); i++; continue; }
    if (isLijn(r)) { sluitLijst(); uit.push('<hr>'); i++; continue; }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(r);
    if (li) {
      const ind = li[1].replace(/\t/g, '    ').length;
      const tag = /\d/.test(li[2]) ? 'ol' : 'ul';
      let tekst = li[3];
      const taak = /^\[([ xX])\]\s+(.*)$/.exec(tekst);
      while (lijst.length && ind < lijst[lijst.length - 1].ind) uit.push('</li></' + lijst.pop().tag + '>');
      const top = lijst[lijst.length - 1];
      if (top && ind === top.ind && top.tag !== tag) { uit.push('</li></' + lijst.pop().tag + '>'); }
      const top2 = lijst[lijst.length - 1];
      if (top2 && ind <= top2.ind) uit.push('</li><li>');
      else { uit.push('<' + tag + '><li>'); lijst.push({ tag: tag, ind: ind }); }
      uit.push(taak ? (taak[1] === ' ' ? '☐ ' : '☑ ') + inline(taak[2]) : inline(tekst));
      i++;
      continue;
    }
    if (r.trim() === '') { sluitLijst(); i++; continue; }
    const alinea = [];
    while (i < regels.length && regels[i].trim() !== '' && !blokStart.test(regels[i]) &&
      !(/\|/.test(regels[i]) && i + 1 < regels.length && isTabelScheiding(regels[i + 1]))) { alinea.push(regels[i].trim()); i++; }
    if (!alinea.length) { uit.push('<p>' + inline(r) + '</p>'); i++; continue; }
    sluitLijst();
    uit.push('<p>' + alinea.map(inline).join(' ') + '</p>');
  }
  sluitLijst();
  return uit.join('\n');
}

const STIJL = [
  ':root{color-scheme:light;--acc:#1f5fbf;--zacht:#5f6368;--lijn:#e3e3df;--bg:#fbfbf9;--fg:#141414;--kaart:#fff;--code:#f1f1ee}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}',
  '.wrap{max-width:44rem;margin:0 auto;padding:36px 20px 72px}',
  'h1{font-size:1.65rem;line-height:1.25;font-weight:650;letter-spacing:-.02em;margin:0 0 20px}',
  'h2{font-size:1.2rem;font-weight:650;margin:34px 0 10px}h3{font-size:1.05rem;font-weight:650;margin:26px 0 8px}h4,h5,h6{font-size:1rem;margin:20px 0 6px}',
  'p{margin:0 0 12px}ul,ol{margin:0 0 12px;padding-left:1.3rem}li{margin:3px 0}li>ul,li>ol{margin:4px 0 4px}',
  '.tabel{overflow-x:auto;margin:12px 0 16px}table{border-collapse:collapse;font-size:.95rem;min-width:60%}',
  'th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--lijn);vertical-align:top}th{font-weight:600;color:var(--zacht)}',
  'blockquote{margin:16px 0;padding:10px 16px;background:var(--kaart);border:1px solid var(--lijn);border-left:3px solid var(--acc);border-radius:0 10px 10px 0}',
  'blockquote p:last-child,.callout p:last-child{margin-bottom:0}',
  '.callout{border:1px solid var(--lijn);border-left:3px solid var(--acc);border-radius:8px;padding:10px 14px;margin:16px 0;background:var(--kaart)}',
  '.callout .ct{font-weight:650;margin-bottom:4px}.c-let{border-left-color:#c77700}.c-fout{border-left-color:#c0392b}.c-tip{border-left-color:#2e8b57}',
  'code{background:var(--code);padding:1px 5px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}',
  'pre{background:var(--code);padding:12px 14px;border-radius:8px;overflow-x:auto}pre code{padding:0;background:none}',
  'a{color:var(--acc)}del{color:var(--zacht)}mark{background:#fff3b0}hr{border:0;border-top:1px solid var(--lijn);margin:28px 0}',
].join('');

// wv3948 (besluitenpagina nr 489 = 3C189, David Ja 22-11 18:17): de deelpagina in de huisstijl van de praktijk en netjes af te drukken.
// Alleen Delen geeft opt.afdruk mee (omzet.js rendert zonder en voegt zijn eigen PDF-stijl toe). De huisstijl komt uit omzet-huisstijl.js
// (dezelfde lijst als Download als…; logo als data:-URI, dat laat de CSP van de deelsite toe; lettertype als data:-font, idem font-src data:).
// Kop = logo of naam van het briefpapier met de lijnkleur; voet = naam · website (zoals de PDF). Geen IBAN, KvK of adres.
const AFDRUK = '@page{size:A4;margin:16mm 18mm}@media print{html,body{background:#fff}body{font-size:10.5pt;line-height:1.5;' +
  '-webkit-print-color-adjust:exact;print-color-adjust:exact}.wrap{max-width:none;margin:0;padding:0}h1{font-size:19pt}h2{font-size:14pt}h3{font-size:12pt}' +
  'h1,h2,h3,h4,h5,h6{break-after:avoid;page-break-after:avoid}.tabel{overflow:visible}table{width:100%;font-size:9.5pt}thead{display:table-header-group}' +
  'tr,pre,blockquote,.callout,.hs-kop{break-inside:avoid;page-break-inside:avoid}pre{white-space:pre-wrap;word-break:break-word}a{text-decoration:none;color:inherit}' +
  '.reactie,.geen-afdruk{display:none!important}}';
const KLEUR_RE = /^[0-9A-Fa-f]{6}$/;
const DATA_BEELD_RE = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;
const DATA_FONT_RE = /^data:font\/woff2;base64,[A-Za-z0-9+/]+=*$/;
// wv4778 (David 12-12: een gedeelde pagina moet foto's en een kaartje kunnen tonen): een ingebed rasterbeeld is beelddata, geen tekst;
// de lange base64-reeks leek voor de sleutelpoort op een sleutel (422). Daarom:
//  - beeldenSchoon(html): elk ingebed png/jpeg/webp-beeld dat als geheel klopt (structuur van kop tot slot, geldige base64) wordt
//    opnieuw samengesteld zonder metadata (PNG tEXt/zTXt/iTXt/eXIf/tIME/iCCP en private chunks; JPEG APP0–APP15 en COM, dus ook EXIF
//    met GPS; WebP EXIF/XMP/ICCP). Dat is wat naar buiten gaat.
//  - zonderBeelden(proef): alleen een beeld dat al schoon is (opnieuw samenstellen verandert niets) gaat uit de proef; de rest van de
//    pagina, svg+xml en elk beeld dat niet klopt blijven gewoon gekeurd. Leesbare tekst kan dus niet achter, tussen of in de metadata
//    van een beeld mee. DEKT NIET: bytes die bewust in de pixeldata zelf verstopt zijn (geen tekst die per ongeluk meegaat).
const BEELD_KOP_RE = /data:image\/(png|jpeg|jpg|webp);base64,/gi;
const BEELD_REEKS_RE = /[A-Za-z0-9+/]+(?:[ \t]*\r?\n[ \t]*[A-Za-z0-9+/]+)*={0,2}/y;
// Codex wv4778 r2: wat blijft, heeft een vaste vorm (lengte/opbouw nagerekend) of is beelddata; de rest gaat eruit of het beeld telt niet.
const PNG_HOUD = { IHDR: (n) => n === 13, PLTE: (n) => n > 0 && n <= 768 && n % 3 === 0, tRNS: (n) => n <= 256, IDAT: () => true, IEND: (n) => n === 0 };
// Codex r3: geen animatie (ANIM/ANMF is een container met eigen subchunks): zo'n webp telt niet als beeld en blijft gekeurd.
const WEBP_HOUD = { 'VP8 ': () => true, VP8L: () => true, ALPH: () => true, VP8X: (n) => n === 10 };
const WEBP_NOOIT = new Set(['ANIM', 'ANMF']);
function pngSchoon(b) {
  if (b.length < 20 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  const uit = [b.subarray(0, 8)];
  let i = 8, eind = false;
  while (i < b.length) {
    if (eind || i + 12 > b.length) return null;
    const len = b.readUInt32BE(i), type = b.subarray(i + 4, i + 8).toString('latin1');
    if (i + 12 + len > b.length) return null;
    if (Object.hasOwn(PNG_HOUD, type)) {
      if (!PNG_HOUD[type](len)) { if (type === 'IHDR' || type === 'IEND' || type === 'PLTE') return null; }
      else uit.push(b.subarray(i, i + 12 + len));
    }
    if (type === 'IEND') eind = true;
    i += 12 + len;
  }
  return eind ? Buffer.concat(uit) : null;
}
function jpegSegmentOk(m, d) {
  if (m === 0xdb) {   // DQT: tabellen van 1 + 64 of 1 + 128 bytes
    let i = 0; while (i < d.length) i += 1 + 64 * ((d[i] >> 4) ? 2 : 1); return d.length > 0 && i === d.length;
  }
  if (m === 0xc4) {   // DHT: 1 + 16 tellingen + zoveel waarden
    let i = 0;
    while (i < d.length) { if (i + 17 > d.length) return false; let n = 0; for (let k = 1; k <= 16; k++) n += d[i + k]; i += 17 + n; }
    return d.length > 0 && i === d.length;
  }
  if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return d.length >= 6 && d.length === 6 + 3 * d[5];   // SOFn
  if (m === 0xdd) return d.length === 2;   // DRI
  if (m === 0xda) return d.length >= 1 && d.length === 1 + 2 * d[0] + 3;   // SOS-kop
  return false;
}
function jpegSchoon(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const uit = [b.subarray(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const m = b[i++];
    if (m === 0xd9) { uit.push(Buffer.from([0xff, 0xd9])); return i === b.length ? Buffer.concat(uit) : null; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { uit.push(Buffer.from([0xff, m])); continue; }
    if (i + 2 > b.length) return null;
    const len = b.readUInt16BE(i);
    if (len < 2 || i + len > b.length) return null;
    if (!((m >= 0xe0 && m <= 0xef) || m === 0xfe)) {   // APPn en COM (metadata) gaan eruit; de rest moet een bekende, kloppende vorm hebben
      if (!jpegSegmentOk(m, b.subarray(i + 2, i + len))) return null;
      uit.push(Buffer.concat([Buffer.from([0xff, m]), b.subarray(i, i + len)]));
    }
    i += len;
    if (m === 0xda) {   // gecodeerde beelddata tot de volgende echte marker (FF00 en RSTn horen erbij)
      const s0 = i;
      while (i < b.length && !(b[i] === 0xff && i + 1 < b.length && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++;
      if (i >= b.length) return null;
      uit.push(b.subarray(s0, i));
    }
  }
  return null;
}
function webpSchoon(b) {
  if (b.length < 20 || b.subarray(0, 4).toString('latin1') !== 'RIFF' || b.subarray(8, 12).toString('latin1') !== 'WEBP' || b.readUInt32LE(4) + 8 !== b.length) return null;
  const delen = [];
  let i = 12;
  while (i < b.length) {
    if (i + 8 > b.length) return null;
    const cc = b.subarray(i, i + 4).toString('latin1'), len = b.readUInt32LE(i + 4), vol = 8 + len + (len & 1);
    if (i + vol > b.length) return null;
    if (WEBP_NOOIT.has(cc)) return null;
    if (Object.hasOwn(WEBP_HOUD, cc)) {
      if (!WEBP_HOUD[cc](len)) return null;
      const stuk = Buffer.from(b.subarray(i, i + vol));
      if (cc === 'VP8X' && len >= 1) stuk[8] &= ~(0x20 | 0x08 | 0x04);   // vlaggen ICC, EXIF, XMP uit: die stukken gaan eruit
      delen.push(stuk);
    }
    i += vol;
  }
  const lijf = Buffer.concat(delen), kop = Buffer.alloc(12);
  kop.write('RIFF', 0, 'latin1'); kop.writeUInt32LE(lijf.length + 4, 4); kop.write('WEBP', 8, 'latin1');
  return Buffer.concat([kop, lijf]);
}
function beeldSchoon(soort, b64) {
  const z = b64.replace(/\s+/g, '');
  if (z.length < 16 || z.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(z)) return null;
  const b = Buffer.from(z, 'base64');
  const s = soort === 'png' ? pngSchoon(b) : (soort === 'jpeg' || soort === 'jpg') ? jpegSchoon(b) : soort === 'webp' ? webpSchoon(b) : null;
  return s ? { schoon: s, gelijk: s.equals(b) } : null;
}
// Loopt de ingebedde beelden langs; per beeld geeft wat(r) de vervanging van de base64-reeks of null (laten staan).
function langsBeelden(t, wat) {
  t = String(t);
  let uit = '', van = 0, m;
  const kop = new RegExp(BEELD_KOP_RE.source, 'gi'), reeks = new RegExp(BEELD_REEKS_RE.source, 'y');
  while ((m = kop.exec(t))) {
    const start = m.index + m[0].length;
    reeks.lastIndex = start;
    const g = reeks.exec(t);
    if (!g) continue;
    // van lang naar kort, regel voor regel: de regel na het beeld kan gewone tekst zijn (of het begin van het volgende beeld)
    let stuk = g[0], r = null;
    while (stuk && !(r = beeldSchoon(m[1].toLowerCase(), stuk))) { const k = stuk.search(/[ \t]*\r?\n[^\n]*$/); stuk = k > 0 ? stuk.slice(0, k) : ''; }
    const v = stuk && r ? wat(r) : null;
    if (v == null) continue;
    uit += t.slice(van, start) + v;
    van = start + stuk.length;
    kop.lastIndex = van;
  }
  return uit + t.slice(van);
}
function beeldenSchoon(html) { return langsBeelden(html, (r) => r.schoon.toString('base64')); }
function zonderBeelden(t) { return langsBeelden(t, (r) => (r.gelijk ? '[beeld]' : null)); }
function huisstijlDelen(st, fonts) {
  if (!st || !st.kleuren) return { css: '', kop: '', voet: '' };
  const k = st.kleuren, b = st.briefhoofd || {};
  const kl = (x, nood) => '#' + (KLEUR_RE.test(String(x || '')) ? x : nood);
  let css = '';
  if (st.font && fonts && typeof fonts[st.font] === 'string' && DATA_FONT_RE.test(fonts[st.font]))
  {
    const vet = fonts[st.font + '_vet'], heeftVet = typeof vet === 'string' && DATA_FONT_RE.test(vet);   // vaste gewichten (Inter) of één variabel bestand
    const een = (u, g) => '@font-face{font-family:"Huisstijl";src:url(' + u + ') format("woff2");font-weight:' + g + '}';
    css += (heeftVet ? een(fonts[st.font], '400') + een(vet, '700') : een(fonts[st.font], '100 900')) + 'body{font-family:"Huisstijl",ui-sans-serif,system-ui,Arial,sans-serif}';
  }
  css += ':root{--acc:' + kl(k.accent, '1f5fbf') + ';--lijn-hs:' + kl(k.lijn, 'e3e3df') + '}h1,h2,h3,h4{color:' + kl(k.titel, '141414') + '}' +
    'h1{border-bottom:2px solid var(--lijn-hs);padding-bottom:6px}th{color:' + kl(k.caps, '5f6368') + '}' +
    '.hs-kop{border-bottom:1px solid var(--lijn-hs);padding-bottom:10px;margin:0 0 28px}.hs-kop img{display:block;height:64px;width:auto;max-width:100%}' +
    '.hs-caps{font-size:.72rem;font-weight:700;letter-spacing:.12em;color:' + kl(k.caps, '5f6368') + '}.hs-naam{font-size:1.45rem;font-weight:700;line-height:1.15;color:' + kl(k.titel, '141414') + '}' +
    '.hs-onder{font-size:.78rem;color:' + kl(k.caps, '5f6368') + '}.hs-voet{margin-top:48px;padding-top:8px;border-top:1px solid var(--lijn-hs);font-size:.8rem;color:' + kl(k.caps, '5f6368') + '}' +
    '@media print{.hs-kop{margin-bottom:18pt}.hs-kop img{height:' + (Number(st.logo_mm) > 0 && Number(st.logo_mm) <= 30 ? Number(st.logo_mm) : 16) + 'mm}.hs-voet{margin-top:24pt}}';
  const naam = esc(st.naam || b.naam || '');
  const kop = '<header class="hs-kop">' + (typeof st.logo === 'string' && DATA_BEELD_RE.test(st.logo)
    ? '<img src="' + st.logo + '" alt="' + naam + '">'
    : (b.caps ? '<div class="hs-caps">' + esc(b.caps) + '</div>' : '') + '<div class="hs-naam">' + esc(b.naam || st.naam || '') + '</div>' +
      (b.ondertitel ? '<div class="hs-onder">' + esc(b.ondertitel) + '</div>' : '')) + '</header>\n';
  const voet = '<footer class="hs-voet">' + [st.naam, st.website].filter(Boolean).map(esc).join(' · ') + '</footer>\n';
  return { css: css, kop: kop, voet: voet };
}

// Eén pagina: {titel, body, html, zichtbaar (platte tekst zoals de lezer hem ziet), hrefs, sha}
// opties (alleen Delen): { afdruk: true, huisstijl: <stijl uit omzet-huisstijl.js> of null, fonts }
function render(md, bestandsnaam, opties) {
  const hrefs = [];
  const inline = maakInline(hrefs);
  const src = voorbewerk(md);
  let body = markdownNaarHtml(src, inline);
  const o = opties || {};
  const hs = o.afdruk ? huisstijlDelen(o.huisstijl, o.fonts) : { css: '', kop: '', voet: '' };
  const h1 = /^<h1>([\s\S]*?)<\/h1>/.exec(body.trimStart());
  let titel = h1 ? ontEsc(h1[1].replace(/<[^>]+>/g, '')).trim() : '';
  if (!titel) {
    titel = String(bestandsnaam || 'Pagina').split('/').pop().replace(/\.(md|markdown)$/i, '').trim() || 'Pagina';
    body = '<h1>' + esc(titel) + '</h1>\n' + body;
  }
  const html = '<!DOCTYPE html>\n<html lang="nl">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">\n<title>' + esc(titel) + '</title>\n' +
    (POD_FAVICON ? '<link rel="icon" type="image/png" sizes="32x32" href="' + POD_FAVICON + '">\n' : '') + '<style>' + STIJL + (o.afdruk ? AFDRUK + hs.css : '') + '</style>\n' +
    '</head>\n<body>\n<main class="wrap">\n' + hs.kop + body + '\n' + hs.voet + '</main>\n</body>\n</html>\n';
  const zichtbaar = ontEsc(body.replace(/<br>/g, '\n').replace(/<\/(p|h\d|li|tr|td|th|div|blockquote|pre)>/g, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ');
  // wv3405 (A32): dezelfde tekst met tabelcellen naast elkaar (| a | b |), alleen voor de poort: anders staan "Wachtwoord" en de waarde in de
  // zichtbare tekst op twee regels en ziet het masker het paar niet (Fable register-zoek § 1, tabelcel)
  const rijen = ontEsc(body.replace(/<br>/g, '\n').replace(/<\/(td|th)>/g, ' | ').replace(/<\/(p|h\d|li|tr|div|blockquote|pre)>/g, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ');
  return { titel: titel, body: body, toon: hs.kop + body + hs.voet, html: html, zichtbaar: zichtbaar, rijen: rijen, hrefs: hrefs,
    sha: crypto.createHash('sha256').update(html, 'utf8').digest('hex') };
}

// ── namen (afgeleid van socev-site namenpoort.js: bouwIndex + toetsProza) ──────────────────────────────────────────────────────
// Lopende tekst: alleen volledige namen (2–4 woorden op een rij) uit de contactenlijst en de medewerkerspagina's. Anders dan de
// namenpoort geeft deze de gevonden namen terug: de App toont ze aan David, die beslist (niet zelf weghalen). Een treffer die alleen
// uit woorden van NOOIT_NAAM bestaat (David zelf, praktijknamen) telt niet.
const NOOIT_NAAM = new Set(['groenhouten', 'tolgaarde', 'socev', 'hagro', 'pot', 'poh', 'ggz', 'huisarts', 'huisartsen', 'praktijk', 'praktijken',
  'apotheek', 'david', 'schaap', 'claude', 'supabase', 'telegram', 'todoist', 'obsidian', 'olares', 'drive', 'google', 'whatsapp', 'github',
  'cloudflare', 'amersfoort', 'utrecht', 'gambia', 'nederland', 'zorg', 'zorggroep', 'gezondheidscentrum', 'medisch', 'centrum', 'bv', 'holding',
  'vries', 'berg', 'meer', 'hout', 'wijk', 'dijk', 'veld', 'stad', 'markt', 'kerk', 'jaar', 'week', 'maand', 'nacht', 'agent', 'agents', 'skill',
  'skills', 'backup', 'vault', 'kluis', 'pagina', 'server', 'index', 'status', 'data', 'sync', 'document', 'documenten', 'administratie', 'ronde',
  'rondes', 'voort', 'dienst', 'diensten', 'kantoor', 'service', 'groep', 'team', 'punt', 'deel', 'plan', 'tekst', 'bericht', 'berichten', 'mail',
  'telefoon', 'contact', 'contacten', 'overzicht']);
const normaliseer = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function bouwNamen(vault, lees) {
  const volledig = new Set();
  let contacten = 0;
  const voegToe = (naam) => {
    const w = normaliseer(naam.replace(/\([^)]*\)/g, ' ')).split(' ').filter(Boolean);
    if (w.length >= 2) volledig.add(w.join(' '));
    return w.length > 0;
  };
  const ruw = lees(path.join(vault, '20_Prive/Contacten/Contacten.md'));   // gooit = poort dicht
  for (const regel of ruw.split(/\r?\n/)) {
    const m = /^-\s+\*\*(.+?)\*\*/.exec(regel);
    if (!m) continue;
    const naam = m[1].trim();
    if (!naam || naam === '(geen naam)' || naam[0] === '+') continue;
    if (voegToe(naam)) contacten++;
  }
  for (const rel of ['10_Zakelijk/Groenhouten/Medewerkers', '10_Zakelijk/Tolgaarde/Medewerkers', '10_Zakelijk/POT_POH_GGZ/Medewerkers']) {
    let lijst = [];
    try { lijst = fs.readdirSync(path.join(vault, rel)); } catch (e) { continue; }
    for (const b of lijst) {
      if (!/\.md$/i.test(b)) continue;
      const kaal = b.replace(/\.md$/i, '').split(' - ')[0];
      if (!/^index$/i.test(kaal)) voegToe(kaal);
    }
  }
  if (contacten < 100) throw new Error('namenlijst te kort (' + contacten + ')');
  return volledig;
}

function namenIn(volledig, tekst) {
  const w = normaliseer(tekst).split(' ').filter(Boolean);
  const gevonden = [];
  for (let i = 0; i < w.length; i++) {
    for (let n = 4; n >= 2; n--) {   // langste eerst
      if (i + n > w.length) continue;
      const stuk = w.slice(i, i + n);
      if (!volledig.has(stuk.join(' '))) continue;
      if (stuk.every((x) => NOOIT_NAAM.has(x))) continue;
      gevonden.push(stuk.join(' '));
      i += n - 1;
      break;
    }
  }
  const klein = ['van', 'de', 'der', 'den', 'het', 'ter', 'ten', 'te', 'in', 'op', 'el', 'al'];
  return Array.from(new Set(gevonden)).slice(0, MAX_NAMEN)
    .map((n) => n.split(' ').map((x, j) => j > 0 && klein.indexOf(x) >= 0 ? x : x[0].toUpperCase() + x.slice(1)).join(' '));
}

// ── de module ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// opt: { dir, vault, bron(pad, ctx) → {p, d, tekst} | null, masker(t, vast, bsn), bsnMasker, isVastDicht, isVerborgen, hmac, d1(sql, params),
//        host, lees(abs) (namenlijst), nu, fout,
//        access (beveiligd; weg = beveiligd delen uit): { idp, maak(body) → {ok, id, aud}, wijzig(id, body) → {ok, aud}, haal(id) → {ok, domein} |
//        {ok: false, weg: true}, weg(id) → {ok}, zoek(domein) → {ok, ids} } }
// wv3948 (3C189): voorkeuze van het briefpapier uit het vaultpad, gelijk aan Download als… (socev-app src/downloadAls.ts PAD_STIJL). Gemengde
// map of werkbestand: geen voorkeuze (neutraal); David kiest in het Delen-scherm net als bij Download als….
const PAD_STIJL = [
  [/(^|\/)10_Zakelijk\/Tolgaarde(\/|$)/i, 'tolgaarde'],
  [/(^|\/)10_Zakelijk\/Groenhouten(\/|$)/i, 'groenhouten'],
  [/(^|\/)10_Zakelijk\/POT_POH_GGZ(\/|$)/i, 'pot'],
  [/(^|\/)10_Zakelijk\/Holding(\/|$)/i, 'holding'],
  [/(^|\/)10_Zakelijk\/Praktijkhouders_BV(\/|$)/i, 'praktijkhouders'],
  [/kostenmaatschap/i, 'kostenmaatschap'],
  [/(^|\/)(SLOEL|Leusden op een Lijn)(\/|$)/i, 'sloel'],
];
function huisstijlUitPad(p) {
  if (typeof p !== 'string' || !p || p.indexOf('werk:') === 0) return '';
  for (const [re, id] of PAD_STIJL) if (re.test(p)) return id;
  return '';
}

function maak(opt) {
  const DIR = opt.dir;
  const REG = path.join(DIR, 'gedeeld.json');
  const HOST = opt.host || 'deel.socev.dev';
  const nu = opt.nu || Date.now;
  const fout = opt.fout || function () {};
  const lees = opt.lees || function (p) { return fs.readFileSync(p, 'utf8'); };
  let namen = null;   // { op, set }
  // wv3948 (3C189): de huisstijlen van Download als… (omzet-huisstijl.js); ontbreekt de module, dan alleen neutraal
  const HS = opt.huisstijlen !== undefined ? opt.huisstijlen : (function () { try { return require('./omzet-huisstijl.js'); } catch (e) { return null; } })();
  const STIJLEN = (HS && HS.STIJLEN) || {};
  const stijlLijst = () => Object.keys(STIJLEN).map((k) => ({ id: k, label: STIJLEN[k].label || k }));
  // keuze uit het verzoek: undefined/null = de vorige keuze bij deze deling, anders de voorkeuze uit het pad; '' of 'neutraal' = geen
  function huisstijlKeuze(d, p, oud) {
    const w = d ? d.huisstijl : undefined;
    if (w === undefined || w === null) {
      if (oud && typeof oud.huisstijl === 'string') return { id: Object.prototype.hasOwnProperty.call(STIJLEN, oud.huisstijl) ? oud.huisstijl : '' };
      const v = huisstijlUitPad(p);
      return { id: Object.prototype.hasOwnProperty.call(STIJLEN, v) ? v : '' };
    }
    if (w === '' || w === 'neutraal') return { id: '' };
    if (typeof w === 'string' && Object.prototype.hasOwnProperty.call(STIJLEN, w)) return { id: w };
    return { fout: 'onbekende huisstijl' };
  }

  // B137 (Fable-review kleine-pod 19-11, advies 3): alleen 'bestaat niet' is een leeg register. Een leesfout of een kapot bestand geeft een
  // register met kapot = true: niet schrijven (anders zijn ontvangerslijsten en de koppeling pagina-link weg en krijgt een pagina een tweede
  // link terwijl de oude blijft werken), het kapotte bestand blijft staan met een kopie ernaast, één melding per kopie; Delen weigert.
  let kapotGemeld = null;
  function leesRegister() {
    let t;
    try { t = fs.readFileSync(REG, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return { versie: 1, delingen: [] }; return registerKapot(e); }
    let j; try { j = JSON.parse(t); } catch (e) { j = null; }
    return j && typeof j === 'object' && Array.isArray(j.delingen) ? j : registerKapot(null);
  }
  function registerKapot(e) {
    let apart = null;
    try { const st = fs.statSync(REG); apart = REG + '.kapot-' + Math.floor(st.mtimeMs); if (!fs.existsSync(apart)) fs.copyFileSync(REG, apart, fs.constants.COPYFILE_EXCL); }
    catch (x) { apart = null; }
    const sleutel = apart || ('lees:' + (e && e.code));
    if (kapotGemeld !== sleutel) {
      kapotGemeld = sleutel;
      fout('docs-register-kapot', Object.assign(new Error('deelregister onleesbaar' + (apart ? ', kopie apart gezet' : '')), { code: e && e.code || 'KAPOT' }));
    }
    const r = { versie: 1, delingen: [] };
    Object.defineProperty(r, 'kapot', { value: true });   // niet in JSON: schrijfRegister weigert hem
    return r;
  }
  const REG_KAPOT = 'het deelregister is nu niet te lezen; er is niets gedeeld of overschreven en de machinekamer krijgt een melding. Probeer het later nog eens';
  function schrijfRegister(r) {
    if (r && r.kapot) throw Object.assign(new Error('deelregister onleesbaar: niet overschreven'), { code: 'KAPOT' });
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(DIR, 0o700); } catch (e) { /* niet van ons */ }
    const tmp = REG + '.tmp' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(tmp, JSON.stringify(r, null, 1), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, REG);
  }
  const url = (slug, soort) => 'https://' + HOST + '/' + (soort === 'beveiligd' ? 'b' : 'p') + '/' + slug;
  const ACC = opt.access || null;

  // ── Access-apps, alleen via de toestaanlijst (review #9) ──
  // bekend = slugs die buiten de registerlijst om bekend zijn (D1-rij van soort beveiligd, bij intrekken/opruimen)
  const accDomein = (slug) => HOST + '/b/' + slug;
  function accMag(slug, bekend) {
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return false;
    if (leesRegister().delingen.some((x) => x.slug === slug && x.soort === 'beveiligd')) return true;
    return !!(bekend && bekend.indexOf(slug) >= 0);
  }
  function accBody(slug, ontvangers) {
    return { name: 'Gedeelde pagina', type: 'self_hosted', domain: accDomein(slug), destinations: [{ type: 'public', uri: accDomein(slug) }],
      session_duration: '24h', allowed_idps: [ACC.idp], auto_redirect_to_identity: true, app_launcher_visible: false,
      http_only_cookie_attribute: true, same_site_cookie_attribute: 'lax',
      policies: [{ name: 'Ontvangers', decision: 'allow', precedence: 1, include: ontvangers.map((m) => ({ email: { email: m } })) }] };
  }
  async function accMaak(slug, ontvangers) {
    if (!accMag(slug)) { fout('docs-access', new Error('toestaanlijst: maken geweigerd')); return { ok: false }; }
    try { const r = await ACC.maak(accBody(slug, ontvangers)); return r && r.ok && r.id && r.aud ? r : { ok: false }; } catch (e) { fout('docs-access-maak', e); return { ok: false }; }
  }
  // haal eerst: alleen een app met precies het domein van deze slug wordt gewijzigd of verwijderd
  async function accEigen(id, slug, bekend) {
    if (!accMag(slug, bekend) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return { ok: false, geweigerd: true };
    let h;
    try { h = await ACC.haal(id); } catch (e) { fout('docs-access-haal', e); return { ok: false }; }
    if (h && h.weg) return { ok: true, weg: true };
    if (!h || !h.ok) return { ok: false };
    if (h.domein !== accDomein(slug)) { fout('docs-access', new Error('toestaanlijst: app ' + id.slice(0, 8) + ' hoort niet bij deze deling')); return { ok: false, geweigerd: true }; }
    return { ok: true };
  }
  async function accWijzig(id, slug, ontvangers) {
    const e = await accEigen(id, slug);
    if (!e.ok || e.weg) return { ok: false };
    try { const r = await ACC.wijzig(id, accBody(slug, ontvangers)); return r && r.ok ? r : { ok: false }; } catch (x) { fout('docs-access-wijzig', x); return { ok: false }; }
  }
  async function accWeg(id, slug, bekend) {
    const e = await accEigen(id, slug, bekend);
    if (!e.ok) return { ok: false };
    if (e.weg) return { ok: true };
    try { const r = await ACC.weg(id); return { ok: !!(r && r.ok) }; } catch (x) { fout('docs-access-weg', x); return { ok: false }; }
  }
  // apps op het domein van deze slug (ook een app waarvan de pod het id kwijt is: crash tussen maken en register)
  async function accZoek(slug, bekend) {
    if (!accMag(slug, bekend)) return { ok: false };
    try { const r = await ACC.zoek(accDomein(slug)); return r && r.ok && Array.isArray(r.ids) ? r : { ok: false }; } catch (e) { fout('docs-access-zoek', e); return { ok: false }; }
  }

  function namenSet() {
    if (namen && nu() - namen.op < NAMEN_VERS_MS) return namen.set;
    namen = { op: nu(), set: bouwNamen(opt.vault, lees) };
    return namen.set;
  }

  function nooitDelen(p, b) {
    // wv3688 (3C100): een werkbestand ("werk:<job>/<n>") is geen vaultpad; de mapregels gelden niet, de rest van de poort (masker, namen) wel.
    // Een herinnering met gevoelig: prive in de frontmatter (zoals de Lezer hem als Privé toont) deel je ook als werkbestand niet.
    if (String(p).indexOf('werk:') === 0) {
      const fm = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(String(b && b.tekst || '').replace(/\r\n?/g, '\n'));   // Codex MOET 1: ook CRLF
      return fm && /^gevoelig:[ \t]*["']?prive["']?[ \t]*$/m.test(fm[1]) ? 'een privé-herinnering deel je alleen vanuit MemoryLane' : null;
    }
    const naam = p.split('/').pop().toLowerCase();
    // wv2118 (ontwerp fase R § 5): herinneringen nooit via een deelpagina, ook niet als de vaste-plekregels later wijzigen; delen van een
    // herinnering gaat alleen via MemoryLane › Delen (Davids eigen schakelaar per kring, wv2114)
    if (/(^|\/)20_prive\/herinneringen(\/|$)/i.test(String(p).replace(/\\/g, '/'))) return 'herinneringen deel je alleen vanuit MemoryLane';
    if (opt.isVastDicht(p)) return 'privé-pagina\'s, gesprekken en personeelszaken deel je hier nooit';
    if (opt.isVerborgen(p)) return 'bronnen deel je hier niet';
    if (p.indexOf('00_Systeem/') === 0) return 'systeempagina\'s deel je niet';
    if (p.split('/').slice(0, -1).some((m) => NOOIT_MAPDEEL.test(m))) return 'uit deze map deel je nooit iets (beveiliging, dossiers, patiënten of personeel)';
    if (ALLEEN_LEZEN_NAAM.indexOf(naam) >= 0) return 'deze pagina houdt Socev zelf bij';
    return null;
  }

  // Pagina ophalen, poorten en renderen. Geeft {status, j, audit, r (render), b (bron)}.
  function bekijk(d, ctx) {
    if (ctx.vast) return { status: 403, j: { ok: false, fout: 'delen kan niet vanaf een apparaat met een vaste plek; gebruik je telefoon' } };
    const b = opt.bron(d && d.pad, ctx);
    if (!b) return { status: 404, j: { ok: false, fout: 'deze pagina is er niet (meer)' }, audit: { domein: null, h: typeof (d && d.pad) === 'string' ? opt.hmac(d.pad.slice(0, 600)) : null } };
    const audit = { domein: b.d, h: opt.hmac(b.p) };
    const nooit = nooitDelen(b.p, b);
    if (nooit) return { status: 403, j: { ok: false, fout: nooit, kan_niet: true }, audit: audit, b: b };
    const keuze = huisstijlKeuze(d, b.p, huidigeDeling(leesRegister(), audit.h));
    if (keuze.fout) return { status: 400, j: { ok: false, fout: keuze.fout }, audit: audit, b: b };
    // wv3688: een werkbestand heet naar zijn bestandsnaam, niet naar werk:<job>/<n>; wv3948: huisstijl en afdrukopmaak
    const r = render(b.tekst, b.naam || b.p, { afdruk: true, huisstijl: keuze.id ? STIJLEN[keuze.id] : null, fonts: HS && HS.FONTS });
    r.huisstijl = keuze.id;
    if (Buffer.byteLength(r.html, 'utf8') > MAX_HTML) return { status: 413, j: { ok: false, fout: 'deze pagina is te groot om te delen', kan_niet: true }, audit: audit, b: b };
    const proef = zonderBeelden(r.titel + '\n' + r.zichtbaar + '\n' + r.hrefs.join('\n') + '\n' + r.rijen);   // wv4778: ingebedde beelden
    // wv3405 (A32): strenge poortstand van het masker (4e argument), ook korte wachtwoorden, tabelcel, URL met inlog, token na een /
    if (opt.masker(proef, false, null, true) !== proef) return { status: 422, j: { ok: false, fout: 'er staat iets in dat op een sleutel lijkt; zo\'n pagina deel je niet', kan_niet: true }, audit: audit, b: b };
    if (opt.masker(proef, true, opt.bsnMasker, true) !== proef) return { status: 422, j: { ok: false, fout: 'er staat een IBAN of een BSN-achtig nummer in; zo\'n pagina deel je niet', kan_niet: true }, audit: audit, b: b };
    let gevonden;
    try { gevonden = namenIn(namenSet(), r.titel + '\n' + r.zichtbaar + '\n' + r.hrefs.join('\n')); }   // ook een naam in een linkadres (…/in/jan-klaassen)
    catch (e) { fout('docs-namen', e); return { status: 503, j: { ok: false, fout: 'de namencontrole werkt nu niet; delen kan pas weer als die werkt' }, audit: audit, b: b }; }
    return { status: 200, audit: audit, b: b, r: r, namen: gevonden };
  }

  function huidigeDeling(reg, h) { return reg.delingen.find((x) => x.h === h) || null; }
  const naarApp = (x) => x ? Object.assign({ slug: x.slug, url: url(x.slug, x.soort), soort: x.soort, titel: x.titel, sinds: x.sinds, bijgewerkt: x.bijgewerkt || x.sinds },
    x.soort === 'beveiligd' ? { ontvangers: Array.isArray(x.ontvangers) ? x.ontvangers.slice() : [] } : {}, x.bron_tot ? { bron_tot: x.bron_tot } : {},
    typeof x.huisstijl === 'string' ? { huisstijl: x.huisstijl } : {}, x.reacties ? { reacties: true } : {}) : null;

  // Is deze pagina gedeeld, en kan hij gedeeld worden? (licht: geen render)
  function stand(d, ctx) {
    const b = opt.bron(d && d.pad, ctx);
    if (!b) return { status: 404, j: { ok: false, fout: 'deze pagina is er niet (meer)' } };
    const h = opt.hmac(b.p);
    const x = huidigeDeling(leesRegister(), h);
    const nooit = ctx.vast ? 'delen kan niet vanaf een apparaat met een vaste plek' : nooitDelen(b.p, b);
    const bronSha = crypto.createHash('sha256').update(String(b.tekst), 'utf8').digest('hex');
    return { status: 200, audit: { domein: b.d, h: h }, j: Object.assign({ ok: true, kan_delen: !nooit, reden: nooit, gedeeld: naarApp(x),
      veranderd: x ? x.bron_sha !== bronSha : false }, b.tot ? { bron_tot: b.tot, naam: b.naam } : {}) };   // wv3688: naam = de app ziet of het juiste werkbestand gevonden is
  }

  function voorbeeld(d, ctx) {
    const v = bekijk(d, ctx);
    if (v.status !== 200) return { status: v.status, j: v.j, audit: v.audit };
    const x = huidigeDeling(leesRegister(), v.audit.h);
    return { status: 200, audit: v.audit, j: { ok: true, titel: v.r.titel, body: v.r.toon /* wv3948: met de kop van het briefpapier */, sha: v.r.sha, namen: v.namen, gedeeld: naarApp(x),
      host: HOST, beveiligd: !!ACC, bron_tot: v.b.tot || null,
      huisstijl: v.r.huisstijl, huisstijl_voorkeuze: huisstijlUitPad(v.b.p), huisstijlen: stijlLijst() } };
  }

  const D1_ZET = 'INSERT INTO deel (slug, soort, titel, html, sinds, bijgewerkt, aud, ontvangers, access_app, reacties) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ' +
    'ON CONFLICT(slug) DO UPDATE SET soort = excluded.soort, titel = excluded.titel, html = excluded.html, bijgewerkt = excluded.bijgewerkt, ' +
    'aud = excluded.aud, ontvangers = excluded.ontvangers, access_app = excluded.access_app, reacties = excluded.reacties';
  const zelfde = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => b.indexOf(x) >= 0);

  async function delen(d, ctx) {
    const soort = d && d.soort;
    if (soort !== 'openbaar' && soort !== 'beveiligd') return { status: 400, j: { ok: false, fout: 'kies Openbaar of Beveiligd' } };
    let ontvangers = null;
    if (soort === 'beveiligd') {
      if (!ACC) return { status: 503, j: { ok: false, fout: 'beveiligd delen werkt nu niet op de pod' } };
      const o = ontvangersUit(d.ontvangers);
      if (o.fout) return { status: 400, j: { ok: false, fout: o.fout } };
      ontvangers = o.lijst;
    }
    if (typeof d.sha !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha)) return { status: 400, j: { ok: false, fout: 'onvolledig verzoek' } };
    const v = bekijk(d, ctx);
    if (v.status !== 200) return { status: v.status, j: v.j, audit: v.audit };
    if (v.r.sha !== d.sha) return { status: 409, j: { ok: false, fout: 'de pagina is veranderd sinds het voorbeeld; bekijk hem opnieuw' }, audit: v.audit };
    if (v.namen.length) {
      const bevestigd = Array.isArray(d.bevestig_namen) ? d.bevestig_namen.map(String) : [];
      if (!v.namen.every((n) => bevestigd.indexOf(n) >= 0))
        return { status: 409, j: { ok: false, fout: 'bevestig eerst de namen die op de pagina staan', namen: v.namen }, audit: v.audit };
    }
    const reg = leesRegister();
    if (reg.kapot) return { status: 503, j: { ok: false, fout: REG_KAPOT }, audit: v.audit };
    const oud = huidigeDeling(reg, v.audit.h);
    if (oud && oud.soort !== soort)
      return { status: 409, j: { ok: false, soort_anders: true, fout: 'deze pagina is al ' + oud.soort + ' gedeeld; trek die deling eerst in (onder Gedeeld) en deel hem dan ' + soort }, audit: v.audit };
    const tijd = new Date(nu()).toISOString();
    const slug = oud ? oud.slug : crypto.randomBytes(16).toString('base64url');
    const bronSha = crypto.createHash('sha256').update(String(v.b.tekst), 'utf8').digest('hex');
    const nieuw = { h: v.audit.h, slug: slug, soort: soort, titel: v.r.titel, sinds: oud ? oud.sinds : tijd, bijgewerkt: tijd, sha: v.r.sha,
      bron_sha: bronSha, namen_bevestigd: v.namen.length, huisstijl: v.r.huisstijl || '' };
    if (v.b.tot) nieuw.bron_tot = v.b.tot;   // wv3688: werkbestand; na deze datum ruimt de pod de bron op (de link blijft de laatst gedeelde kopie tonen)
    if (soort === 'beveiligd') Object.assign(nieuw, { ontvangers: ontvangers, access_app: oud ? oud.access_app || null : null, aud: oud ? oud.aud || null : null });
    // wv3948 (3C201): Akkoord en opmerkingen (en wie het opende) alleen bij beveiligd en alleen als David het bij deze deling aanzet
    if (soort === 'beveiligd' && d.reacties === true) { nieuw.reacties = true; if (oud && oud.kaart_ronde) nieuw.kaart_ronde = oud.kaart_ronde; if (oud && oud.gemeld) nieuw.gemeld = oud.gemeld; }
    // eerst het register (dan staat elke deling die buiten kan staan erin, ook als D1 daarna faalt; en de toestaanlijst kent de slug), dan
    // bij beveiligd de Access-app, dan D1. Mislukt een latere stap, dan gaat wat er al stond terug.
    const vorige = reg.delingen.slice();
    const zet = () => { reg.delingen = vorige.filter((x) => x.h !== v.audit.h).concat([nieuw]); schrijfRegister(reg); };
    const terug = () => { try { reg.delingen = vorige; schrijfRegister(reg); } catch (e) { fout('docs-register-terug', e); } };
    try { zet(); } catch (e) { fout('docs-register', e); return { status: 500, j: { ok: false, fout: 'het deelregister kon niet worden bijgewerkt; er is niets gedeeld' }, audit: v.audit }; }
    const misCf = { status: 502, j: { ok: false, fout: 'delen lukte niet (Cloudflare gaf geen goed antwoord); probeer het zo nog eens' }, audit: v.audit };
    let acc = null;   // 'nieuw' | 'gewijzigd' | null
    if (soort === 'beveiligd') {
      if (!nieuw.access_app) {
        const m = await accMaak(slug, ontvangers);
        if (!m.ok) { terug(); return misCf; }
        nieuw.access_app = m.id; nieuw.aud = m.aud; acc = 'nieuw';
        try { zet(); } catch (e) { fout('docs-register', e); await accWeg(m.id, slug); terug(); return misCf; }
      } else {
        // bestaat de app nog? (met de hand weggehaald = opnieuw maken; de oude aud werkt dan niet meer)
        const e = await accEigen(nieuw.access_app, slug);
        if (!e.ok) { terug(); return misCf; }
        if (e.weg) {
          const m = await accMaak(slug, ontvangers);
          if (!m.ok) { terug(); return misCf; }
          nieuw.access_app = m.id; nieuw.aud = m.aud; acc = 'nieuw';
          try { zet(); } catch (x) { fout('docs-register', x); await accWeg(m.id, slug); terug(); return misCf; }
        } else if (!zelfde(oud.ontvangers, ontvangers)) {
          const w = await accWijzig(nieuw.access_app, slug, ontvangers);
          if (!w.ok) { terug(); return misCf; }
          acc = 'gewijzigd';
        }
      }
    }
    let ok = false;
    try {
      const q = await opt.d1(D1_ZET, [slug, soort, v.r.titel, v.r.html, nieuw.sinds, tijd, soort === 'beveiligd' ? nieuw.aud : null,
        soort === 'beveiligd' ? JSON.stringify(ontvangers.map(mailHash)) : null, soort === 'beveiligd' ? nieuw.access_app : null, nieuw.reacties ? 1 : 0]);
      ok = !!(q && q.ok);
    } catch (e) { fout('docs-d1', e); }
    if (!ok) {
      if (acc === 'nieuw') { const w = await accWeg(nieuw.access_app, slug); if (!w.ok) fout('docs-access', new Error('app na D1-fout niet weg')); }
      if (acc === 'gewijzigd') { const w = await accWijzig(nieuw.access_app, slug, oud.ontvangers); if (!w.ok) fout('docs-access', new Error('ontvangers na D1-fout niet terug')); }
      terug();
      return misCf;
    }
    return { status: 200, audit: v.audit, j: { ok: true, bijgewerkt: !!oud, gedeeld: naarApp(nieuw) } };
  }

  // Alles wat buiten staat: D1 is de bron, het register vult aan (titel, sinds). Staat iets alleen in het register (D1 niet bereikbaar,
  // of al weg), dan zegt de lijst dat.
  async function gedeeld() {
    const reg = leesRegister();
    let rijen = null;
    try {
      const q = await opt.d1('SELECT slug, soort, titel, sinds, bijgewerkt FROM deel ORDER BY sinds DESC', []);
      if (q && q.ok) rijen = q.rijen;
    } catch (e) { fout('docs-d1-lijst', e); }
    const perSlug = new Map(reg.delingen.map((x) => [x.slug, x]));
    const uit = [];
    if (rijen) {
      for (const r of rijen) {
        const x = perSlug.get(r.slug);
        const rij = { slug: r.slug, url: url(r.slug, r.soort), soort: r.soort, titel: r.titel, sinds: r.sinds, bijgewerkt: r.bijgewerkt, in_register: !!x };
        if (r.soort === 'beveiligd') rij.ontvangers = x && Array.isArray(x.ontvangers) ? x.ontvangers.slice() : [];
        if (x && x.bron_tot) rij.bron_tot = x.bron_tot;   // wv3688
        if (x && typeof x.huisstijl === 'string') rij.huisstijl = x.huisstijl;   // wv3948
        if (x && x.reacties) rij.reacties = reactieStand(x);   // wv3948
        uit.push(rij);
        perSlug.delete(r.slug);
      }
    }
    for (const x of perSlug.values()) uit.push(Object.assign(naarApp(x), { in_register: true, buiten: rijen ? false : null }));
    return { status: 200, j: { ok: true, delingen: uit, d1: !!rijen } };
  }

  // Volgorde: eerst de inhoud weg (D1-rij: de volgende aanvraag is 404), dan bij beveiligd de Access-app, dan de registerregel. Lukt het
  // opruimen bij Access niet, dan blijft de regel staan (de toestaanlijst kent de slug dan nog) en zegt de App: nog eens op Intrekken.
  async function intrekken(d) {
    const slug = d && d.slug;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return { status: 400, j: { ok: false, fout: 'onbekende deling' } };
    const reg = leesRegister();
    const x = reg.delingen.find((y) => y.slug === slug) || null;
    let rij = null, ok = false;
    try {
      const q = await opt.d1('SELECT soort, access_app FROM deel WHERE slug = ?1', [slug]);
      if (q && q.ok) { rij = q.rijen && q.rijen[0] || null; const w = await opt.d1('DELETE FROM deel WHERE slug = ?1', [slug]); ok = !!(w && w.ok); }
    } catch (e) { fout('docs-d1-weg', e); }
    // wv3948: wie het opende en wat nog niet opgehaald was, gaat mee weg (de pagina is er niet meer; lukt het niet, dan ruimt de tik het op)
    if (ok) {
      try { await opt.d1('DELETE FROM deel_reactie WHERE slug = ?1', [slug]); await opt.d1('DELETE FROM deel_gelezen WHERE slug = ?1', [slug]); } catch (e) { fout('docs-d1-reactie-weg', e); }
      reactiesWeg(slug);
    }
    if (!ok) return { status: 502, j: { ok: false, fout: 'intrekken lukte niet (Cloudflare gaf geen goed antwoord); de pagina staat nog buiten. Probeer het zo nog eens.' } };
    const beveiligd = (x && x.soort === 'beveiligd') || (rij && rij.soort === 'beveiligd');
    if (beveiligd) {
      if (!ACC) return { status: 502, j: { ok: false, fout: 'de pagina is weg (de link werkt niet meer), maar het opruimen bij Cloudflare kan nu niet; probeer het later nog eens' } };
      const bekend = rij && rij.soort === 'beveiligd' ? [slug] : null;
      const ids = [x && x.access_app, rij && rij.access_app].filter((i, n, a) => typeof i === 'string' && a.indexOf(i) === n);
      let schoon = true;
      // een id dat niet bij deze slug hoort (toestaanlijst) blijft onaangeroerd en telt niet als fout: het zoeken op het domein hieronder beslist
      for (const id of ids) { const e = await accEigen(id, slug, bekend); if (e.geweigerd) continue; const w = e.ok ? await accWeg(id, slug, bekend) : e; if (!w.ok) schoon = false; }
      const z = await accZoek(slug, bekend);   // ook een app waarvan het id nergens staat
      if (!z.ok) schoon = false;
      else for (const id of z.ids) { if (ids.indexOf(id) >= 0) continue; const w = await accWeg(id, slug, bekend); if (!w.ok) schoon = false; }
      if (!schoon) {
        // B137: ook zonder registerregel (x null) access_open vastleggen, anders laat een tweede Intrekken (D1-rij al weg) de Access-app staan
        // met de mailadressen van de ontvangers erin; de regel houdt de slug in de toestaanlijst tot het opruimen lukt
        const y = x || { slug: slug, soort: 'beveiligd', titel: '(opruimen bij Cloudflare open)', sinds: new Date(nu()).toISOString(), access_app: rij && rij.access_app || null, alleen_opruimen: true };
        y.access_open = true;
        if (!x) reg.delingen.push(y);
        try { schrijfRegister(reg); } catch (e) { fout('docs-register', e); }
        return { status: 502, audit: { domein: null, h: x ? x.h : null }, j: { ok: false, deels: true,
          fout: 'de pagina is weg (de link werkt niet meer), maar het opruimen bij Cloudflare lukte niet helemaal; druk nog eens op Intrekken' +
            (reg.kapot ? ' (het deelregister is nu niet te lezen; de machinekamer krijgt een melding)' : '') } };
      }
    }
    if (x) {
      reg.delingen = reg.delingen.filter((y) => y.slug !== slug);
      try { schrijfRegister(reg); } catch (e) { fout('docs-register', e); }
    }
    return { status: 200, audit: { domein: null, h: x ? x.h : null }, j: { ok: true } };
  }

  // wv3901 (besluitenpagina nr 341 = 3C41, David Ja 22-11 18:17): na Beveiligd delen een CONCEPT in Davids Gmail aan precies de ontvangers
  // van die deling (uit het register, één op één: dezelfde adressen als in het Access-beleid; nooit uit de app meegestuurd), met de link en
  // twee zinnen uitleg over de code van Cloudflare. opt.mailconcept is het mailluik van de pod (n8n AI - Mailconcept naar Gmail); de pod
  // verstuurt niets, David verstuurt zelf. Alleen een beveiligde deling die nog buiten staat (niet: openbaar, opruimen open, werkbestand
  // waarvan de bron weg is maakt niet uit: de link werkt dan nog). Vaste plek: niet (zoals delen).
  function mailVoor(x) {
    const titel = String(x.titel || 'de pagina').replace(/[\r\n]+/g, ' ').slice(0, 120);
    const onderwerp = 'Gedeelde pagina: ' + titel;
    const bericht = 'Beste,\n\nVia deze link kun je "' + titel + '" lezen:\n' + url(x.slug, x.soort) + '\n\n' +
      'Bij het openen vul je je mailadres in; je krijgt dan een code per mail (van Cloudflare, in het Engels). Vul die code in en de pagina opent; ' +
      'dat werkt alleen met het mailadres waar deze mail naartoe ging.\n\nVriendelijke groet,\nDavid';
    return { aan: x.ontvangers.join(','), onderwerp: onderwerp, bericht: bericht };
  }
  let mailBezig = false;
  async function mailconcept(d, ctx) {
    const slug = d && d.slug;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return { status: 400, j: { ok: false, fout: 'onbekende deling' } };
    if (ctx.vast) return { status: 403, j: { ok: false, fout: 'een mailconcept bij een deling kan niet vanaf een apparaat met een vaste plek' } };
    if (typeof opt.mailconcept !== 'function') return { status: 503, j: { ok: false, fout: 'het mailconcept zit niet in deze versie van de pod' } };
    const reg = leesRegister();
    if (reg.kapot) return { status: 503, j: { ok: false, fout: REG_KAPOT } };
    const x = reg.delingen.find((y) => y.slug === slug) || null;
    if (!x) return { status: 404, j: { ok: false, fout: 'deze deling staat er niet (meer)' } };
    const audit = { domein: null, h: x.h || null };
    if (x.soort !== 'beveiligd') return { status: 409, audit: audit, j: { ok: false, fout: 'alleen bij een beveiligde deling; een openbare link deel je met Deel link of Kopieer link' } };
    if (x.access_open || x.alleen_opruimen) return { status: 409, audit: audit, j: { ok: false, fout: 'deze deling is ingetrokken' } };
    const o = ontvangersUit(Array.isArray(x.ontvangers) ? x.ontvangers : []);
    if (o.fout || o.lijst.length !== x.ontvangers.length) return { status: 409, audit: audit, j: { ok: false, fout: 'de adressen van deze deling zijn niet te lezen; deel de pagina opnieuw' } };
    if (mailBezig) return { status: 409, audit: audit, j: { ok: false, fout: 'er wordt al een concept gemaakt; even geduld' } };
    mailBezig = true;
    let r;
    try { r = await opt.mailconcept(mailVoor({ titel: x.titel, slug: x.slug, soort: x.soort, ontvangers: o.lijst })); }
    catch (e) { fout('docs-mailconcept', e); r = { ok: false, zeker: false, reden: 'geen antwoord van het mailluik' }; }
    finally { mailBezig = false; }
    if (!r || !r.ok) return { status: 502, audit: audit, j: { ok: false, zeker: !!(r && r.zeker),
      fout: (r && r.zeker ? 'Er staat geen concept in Gmail: ' : 'Niet zeker of het concept in Gmail staat (kijk even bij Concepten): ') + String((r && r.reden) || 'onbekende fout') } };
    return { status: 200, audit: audit, j: { ok: true, aan: o.lijst, gmail: typeof opt.gmail === 'string' ? opt.gmail : null, melding: 'Het concept staat in Gmail (Concepten), aan ' + o.lijst.join(', ') + '. Nakijken en versturen doe je zelf.' } };
  }

  // ── Reacties (wv3948, besluitenpagina nr 501 = 3C201, David Ja met verse vingerafdruk 22-11 18:17) ─────────────────────────────────
  // Ontvangers van een beveiligde deling met reacties aan tikken Akkoord of laten een opmerking achter (deel/site/_worker.js). De worker
  // versleutelt met de publieke sleutel hieronder; de tik (server.js, elke 5 min, alleen de primaire pod) haalt op, ontsleutelt, bewaart in
  // reacties.json (0600) en wist dan in D1. Daarna één Voor jou-kaart per deling (alleen bij een nieuwe reactie; zonder de tekst van de
  // opmerking: die staat alleen in Brain › Gedeeld). De pod doet niets met de inhoud behalve bewaren en tonen; het is gegeven, nooit een opdracht.
  const RSLEUTEL = path.join(DIR, 'reactie-sleutel.pem');
  const RBESTAND = path.join(DIR, 'reacties.json');
  const R_ID_RE = /^[A-Za-z0-9_-]{22}$/, HEX64 = /^[0-9a-f]{64}$/, VERSIE_RE = /^[0-9T:.\-Z]{10,40}$/;
  let rSleutel = null, rSleutelInD1 = false;
  function reactieSleutel() {
    if (rSleutel) return rSleutel;
    let pem = null;
    try { pem = fs.readFileSync(RSLEUTEL, 'utf8'); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    if (!pem) {
      fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
      const k = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'der' } });
      const tmp = RSLEUTEL + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
      fs.writeFileSync(tmp, k.privateKey, { mode: 0o600, flag: 'wx' });
      try { fs.linkSync(tmp, RSLEUTEL); } catch (e) { if (!e || e.code !== 'EEXIST') { fs.unlinkSync(tmp); throw e; } }   // nooit een bestaande sleutel overschrijven
      fs.unlinkSync(tmp);
      pem = fs.readFileSync(RSLEUTEL, 'utf8');
    }
    const priv = crypto.createPrivateKey(pem);
    const spki = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' });
    rSleutel = { priv: priv, spki: spki.toString('base64'), id: crypto.createHash('sha256').update(spki).digest('hex').slice(0, 16) };
    return rSleutel;
  }
  function ontsleutelReactie(r) {
    const k = reactieSleutel();
    if (r.sleutel_id !== k.id) return null;
    const aes = crypto.privateDecrypt({ key: k.priv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(String(r.sleutel), 'base64'));
    const ct = Buffer.from(String(r.inhoud), 'base64'), iv = Buffer.from(String(r.iv), 'base64');
    if (aes.length !== 32 || iv.length !== 12 || ct.length < 17) return null;
    const dc = crypto.createDecipheriv('aes-256-gcm', aes, iv);
    dc.setAAD(Buffer.from(r.id + '|' + r.slug + '|' + r.versie, 'utf8'));
    dc.setAuthTag(ct.subarray(ct.length - 16));
    return JSON.parse(Buffer.concat([dc.update(ct.subarray(0, ct.length - 16)), dc.final()]).toString('utf8'));
  }
  function leesReacties() {
    let t;
    try { t = fs.readFileSync(RBESTAND, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return { versie: 1, per: {} }; return null; }
    try { const j = JSON.parse(t); return j && typeof j === 'object' && j.per && typeof j.per === 'object' ? j : null; } catch (e) { return null; }
  }
  function schrijfReacties(r) {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const tmp = RBESTAND + '.tmp' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(tmp, JSON.stringify(r, null, 1), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, RBESTAND);
  }
  function reactiesWeg(slug) {
    const r = leesReacties();
    if (!r || !r.per[slug]) return;
    delete r.per[slug];
    try { schrijfReacties(r); } catch (e) { fout('docs-reacties', e); }
  }
  // per deling: { gelezen: { <hash>: {eerst, laatst, n} }, lijst: [{ id, wie (hash), soort, tekst, versie, op }] }
  function reactieStand(x) {
    const r = leesReacties();
    const p = (r && r.per[x.slug]) || { gelezen: {}, lijst: [] };
    const adres = new Map((Array.isArray(x.ontvangers) ? x.ontvangers : []).map((m) => [mailHash(m), m]));
    const versie = x.bijgewerkt || x.sinds;
    const gelezen = Object.keys(p.gelezen || {}).filter((h) => adres.has(h));
    const akkoord = new Set((p.lijst || []).filter((y) => y.soort === 'akkoord' && y.versie === versie && adres.has(y.wie)).map((y) => y.wie));
    const ouderAkkoord = new Set((p.lijst || []).filter((y) => y.soort === 'akkoord' && y.versie !== versie && adres.has(y.wie) && !akkoord.has(y.wie)).map((y) => y.wie));
    return { aan: true, ontvangers: adres.size, gelezen: gelezen.length, akkoord: akkoord.size, akkoord_ouder: ouderAkkoord.size,
      wie_gelezen: gelezen.map((h) => adres.get(h)), wie_akkoord: [...akkoord].map((h) => adres.get(h)),
      opmerkingen: (p.lijst || []).filter((y) => y.soort === 'opmerking').map((y) => ({ wie: adres.get(y.wie) || 'een vroegere ontvanger', tekst: String(y.tekst || ''), op: y.op, oud: y.versie !== versie })),
      leesbaar: !!r };
  }
  function bundelZin(x, st) {
    return st.gelezen + ' van ' + st.ontvangers + ' geopend, ' + st.akkoord + ' akkoord' + (st.opmerkingen.length ? ', ' + st.opmerkingen.length + (st.opmerkingen.length === 1 ? ' opmerking' : ' opmerkingen') : '');
  }
  // de kaart voor David (mk_voor_jou_zet via opt.kaart; upsert op de sleutel). Zonder de tekst van een opmerking.
  function kaartVoor(x, st, sleutel) {
    const titel = String(x.titel || 'pagina').replace(/[\r\n]+/g, ' ');
    return { sleutel: sleutel, soort: 'doen', waar: 'overal', prive: true, duur_min: 5, volgorde: 70, door: 'pod',
      titel: 'Docs — reacties op "' + (titel.length > 55 ? titel.slice(0, 54) + '…' : titel) + '"',
      waarom: ('Je deelde "' + (titel.length > 120 ? titel.slice(0, 119) + '…' : titel) + '" met ' + st.ontvangers + (st.ontvangers === 1 ? ' persoon' : ' mensen') + '. Stand: ' + bundelZin(x, st) + '.').slice(0, 390),
      stappen: ['Open in de Socev-app Brain › Second Brain › Gedeeld en tik op deze pagina: daar staat wie hem opende, wie akkoord gaf en wat er opgemerkt is.',
        'Wil je hem aanpassen: tik daar op Vraag Socev om een aanpasvoorstel. Socev stelt een nieuwe tekst voor; jij past aan en deelt hem opnieuw (de link blijft dezelfde).',
        'Klaar: zet deze kaart op gedaan.'],
      herkomst: { handmatig: 'docs-reacties', module: 'docs', doel: { scherm: 'secondbrain' } } };   // de knop opent Brain; Gedeeld is daar de vierde weergave
  }
  let tikBezig = false, tikLaatst = null, tikFout = null;
  async function reactieTik() {
    if (tikBezig) return { ok: false, bezig: true };
    const reg = leesRegister();
    if (reg.kapot) return { ok: false, fout: 'register' };
    const aan = reg.delingen.filter((x) => x.reacties && x.soort === 'beveiligd' && SLUG_RE.test(String(x.slug)));
    const r0 = leesReacties();
    if (!aan.length && !(r0 && Object.keys(r0.per).length)) return { ok: true, niets: true };
    tikBezig = true;
    try {
      const k = reactieSleutel();
      if (!rSleutelInD1) {
        const q = await opt.d1('SELECT id, spki FROM deel_sleutel', []);
        if (!q || !q.ok) throw new Error('D1 niet bereikbaar');
        const goed = (q.rijen || []).length === 1 && q.rijen[0].id === k.id && q.rijen[0].spki === k.spki;
        if (!goed) {
          const w1 = await opt.d1('DELETE FROM deel_sleutel WHERE id <> ?1', [k.id]);
          const w2 = await opt.d1('INSERT INTO deel_sleutel (id, spki) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET spki = excluded.spki', [k.id, k.spki]);
          if (!w1 || !w1.ok || !w2 || !w2.ok) throw new Error('sleutel niet in D1');
        }
        rSleutelInD1 = true;
      }
      const r = r0 || null;
      if (!r) throw new Error('reacties.json onleesbaar');
      const perSlug = new Map(aan.map((x) => [x.slug, x]));
      const nieuwPer = new Map();
      let binnen = 0, weg = 0;
      // ZOU 1: doorlopen tot D1 leeg is (hooguit 10 rondes van 100 per tik)
      for (let ronde = 0; ronde < 10; ronde++) {
        const q = await opt.d1('SELECT id, slug, wie, soort, versie, sleutel_id, sleutel, iv, inhoud, op FROM deel_reactie ORDER BY op LIMIT 100', []);
        if (!q || !q.ok) throw new Error('D1 niet bereikbaar');
        const rijen = q.rijen || [];
        if (!rijen.length) break;
        const ids = [];
        for (const y of rijen) {
          ids.push(y.id);
          const x = perSlug.get(y.slug);
          let inh = null;
          if (x && R_ID_RE.test(String(y.id)) && HEX64.test(String(y.wie)) && VERSIE_RE.test(String(y.versie)) && (y.soort === 'akkoord' || y.soort === 'opmerking')) {
            try { inh = ontsleutelReactie(y); } catch (e) { inh = null; }
          }
          const adres = x ? new Set((x.ontvangers || []).map(mailHash)) : null;
          if (!inh || inh.soort !== y.soort || typeof inh.tekst !== 'string' || inh.tekst.length > 4000 || !adres.has(y.wie)) { weg++; continue; }
          const p = r.per[y.slug] || (r.per[y.slug] = { gelezen: {}, lijst: [] });
          if (p.lijst.some((z) => z.id === y.id)) continue;
          p.lijst.push({ id: y.id, wie: y.wie, soort: y.soort, tekst: y.soort === 'opmerking' ? inh.tekst : '', versie: y.versie, op: String(y.op || new Date(nu()).toISOString()).slice(0, 40) });
          if (p.lijst.length > 500) p.lijst = p.lijst.slice(-500);
          nieuwPer.set(y.slug, (nieuwPer.get(y.slug) || 0) + 1);
          binnen++;
        }
        schrijfReacties(r);   // eerst bewaren, dan pas wissen
        for (const id of ids) await opt.d1('DELETE FROM deel_reactie WHERE id = ?1', [id]);
        if (rijen.length < 100) break;
      }
      // gelezen (tellers blijven in D1)
      if (aan.length) {
        const q = await opt.d1('SELECT slug, wie, eerst, laatst, n FROM deel_gelezen WHERE slug IN (' + aan.map((_, i) => '?' + (i + 1)).join(', ') + ')', aan.map((x) => x.slug));
        if (q && q.ok) {
          for (const x of aan) { const p = r.per[x.slug] || (r.per[x.slug] = { gelezen: {}, lijst: [] }); p.gelezen = {}; }
          for (const g of q.rijen || []) if (perSlug.has(g.slug) && HEX64.test(String(g.wie))) r.per[g.slug].gelezen[g.wie] = { eerst: g.eerst, laatst: g.laatst, n: Number(g.n) || 1 };
          schrijfReacties(r);
        }
      }
      // weesjes: reacties van een deling die niet meer in het register staat
      for (const slug of Object.keys(r.per)) if (!reg.delingen.some((x) => x.slug === slug)) { delete r.per[slug]; schrijfReacties(r); }
      // één kaart per deling bij een nieuwe reactie; een open kaart krijgt ook nieuwe cijfers
      let kaarten = 0;
      if (typeof opt.kaart === 'function') {
        let veranderd = false;
        for (const x of aan) {
          const st = reactieStand(x);
          const n = (r.per[x.slug] && r.per[x.slug].lijst.length) || 0;
          const nieuw = n > (x.gemeld || 0);
          let ronde = x.kaart_ronde || 0;
          let open = false;
          // Voor jou niet te lezen: deze tik geen kaart (anders een tweede kaart naast een open eerste)
          if (ronde && typeof opt.kaartOpen === 'function') { try { open = await opt.kaartOpen(kaartSleutel(x, ronde)); } catch (e) { continue; } }
          if (!nieuw && !(open && x.kaart_zin !== bundelZin(x, st))) continue;
          if (nieuw && !open) ronde += 1;
          const kr = await opt.kaart(kaartVoor(x, st, kaartSleutel(x, ronde)));
          if (kr && kr.ok) { x.kaart_ronde = ronde; x.gemeld = n; x.kaart_zin = bundelZin(x, st); veranderd = true; kaarten++; }
        }
        if (veranderd) {
          // het register opnieuw lezen en alleen deze velden zetten (David kan intussen gedeeld of ingetrokken hebben)
          const reg2 = leesRegister();
          if (!reg2.kapot) {
            for (const x of aan) { const y = reg2.delingen.find((z) => z.slug === x.slug); if (y) { y.kaart_ronde = x.kaart_ronde; y.gemeld = x.gemeld; y.kaart_zin = x.kaart_zin; } }
            schrijfRegister(reg2);
          }
        }
      }
      tikLaatst = new Date(nu()).toISOString(); tikFout = null;
      return { ok: true, binnen: binnen, onleesbaar: weg, kaarten: kaarten };
    } catch (e) {
      tikFout = String(e && e.message || e).slice(0, 80); fout('docs-reacties', e);
      return { ok: false, fout: tikFout };
    } finally { tikBezig = false; }
  }
  const kaartSleutel = (x, ronde) => 'docs-reacties-' + String(x.h || x.slug).slice(0, 16) + '-' + ronde;

  async function app(route, d, ctx) {
    ctx = ctx || {};
    if (route === 'POST /app/docs/mailconcept') return mailconcept(d, ctx);
    if (route === 'POST /app/docs/stand') return stand(d, ctx);
    if (route === 'POST /app/docs/voorbeeld') return voorbeeld(d, ctx);
    if (route === 'POST /app/docs/delen') return delen(d, ctx);
    if (route === 'GET /app/docs/gedeeld') return gedeeld();
    if (route === 'POST /app/docs/intrekken') return intrekken(d);
    return { status: 404, j: { ok: false, fout: 'onbekend' } };
  }

  function health() {
    const reg = leesRegister();
    return { aan: true, host: HOST, gedeeld: reg.delingen.length, beveiligd: reg.delingen.filter((x) => x.soort === 'beveiligd').length,
      reacties_aan: reg.delingen.filter((x) => x.reacties).length, reacties_tik: tikLaatst, reacties_fout: tikFout,
      werk: reg.delingen.filter((x) => x.bron_tot).length, beveiligd_aan: !!ACC, opruimen_open: reg.delingen.filter((x) => x.access_open).length, register_kapot: !!reg.kapot };
  }

  // ── wv4759: Socev publiceert zelf een pagina op Davids vraag ──────────────────────────────────────────────────────────────────
  // WAAROM. David 11-12-2026 12:53/12:56: "JIJ doet het … Ik wil niet dat als ik een opdracht delegeer dat ik er elke keer opnieuw over
  // bevraagd wordt" en "zorg dat je het zelf ook kunt doen". Socev had geen schrijfroute naar buiten; Delen in Docs vraagt Davids tik.
  // HOE. Zelfde opslag als Delen › Openbaar (D1-tabel deel, deel.socev.dev/p/<slug>, strikte CSP: geen scripts, geen externe bronnen) en
  // hetzelfde register, zodat de pagina in Docs › Gedeeld staat en David hem daar met één knop intrekt. Een vaultpagina (.md, gerenderd
  // zoals Delen) of een kant-en-klare .html van Socev (as-is, maar zonder actieve inhoud). Opnieuw publiceren van hetzelfde pad = zelfde link.
  // Poort: sleutel, IBAN en BSN = weigeren (grondwet 2 en 3); 00_Systeem, herinneringen, bronnen en de nooit-mappen (dossier, patiënt,
  // personeel, gesprek, beveiliging) = weigeren. Privé (bv. 20_Prive/Reizen) mag wél: David vraagt het zelf (geheugen publiceren-integraal).
  // Wie het mag aanroepen (beurt van David, registerrij aan) bewaakt de smalle route in server-delen/smal-state-smal-sync.js.
  const ACTIEF_HTML = /<\s*\/?\s*(script|iframe|frame|object|embed|form|base|link|portal)\b|<\s*meta\b[^>]*http-equiv|\son[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;
  function socevNooit(p) {
    const n = String(p).replace(/\\/g, '/');
    if (/(^|\/)20_prive\/herinneringen(\/|$)/i.test(n)) return 'herinneringen publiceer je niet (alleen David via MemoryLane)';
    if (n.indexOf('00_Systeem/') === 0) return 'systeempagina\'s publiceer je niet';
    if (opt.isVerborgen && opt.isVerborgen(n)) return 'bronnen publiceer je niet; maak er eerst een eigen pagina van';
    if (n.split('/').slice(0, -1).some((m) => NOOIT_MAPDEEL.test(m))) return 'uit deze map publiceer je nooit iets (beveiliging, dossiers, patiënten, personeel of gesprekken)';
    if (ALLEEN_LEZEN_NAAM.indexOf(n.split('/').pop().toLowerCase()) >= 0) return 'deze pagina houdt Socev zelf bij';
    return null;
  }
  function socevPad(pad) {
    if (typeof pad !== 'string' || !pad || pad.length > 600 || /[\u0000-\u001f]/.test(pad)) return null;
    const n = pad.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^opt\/data\/AI_SecondBrain\//, '');
    if (n.split('/').some((x) => x === '..' || x === '.' || x === '')) return null;
    if (!/\.(md|html?)$/i.test(n)) return null;
    return n;
  }
  function htmlTekst(h) {
    const z = String(h).replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ').replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|h\d|li|tr|div|blockquote|pre|section|header|footer|main|ul|ol)>/gi, '\n').replace(/<\/(td|th)>/gi, ' | ').replace(/<[^>]+>/g, ' ');
    return ontEsc(z).replace(/[ \t]+/g, ' ');
  }
  async function socevPubliceer(d) {
    const pad = socevPad(d && d.pad);
    if (!pad) return { status: 400, j: { ok: false, fout: 'geef het vaultpad van een .md- of .html-pagina (zonder .. of /opt/data)' } };
    const audit = { domein: 'socev', h: opt.hmac('socev-publiceer:' + pad) };
    const nooit = socevNooit(pad);
    if (nooit) return { status: 403, audit: audit, j: { ok: false, fout: nooit, kan_niet: true } };
    let tekst;
    try { tekst = opt.lees(path.join(opt.vault, pad)); } catch (e) { return { status: 404, audit: audit, j: { ok: false, fout: 'deze pagina is er niet (of is een snelkoppeling)' } }; }
    if (typeof tekst !== 'string' || !tekst.trim()) return { status: 404, audit: audit, j: { ok: false, fout: 'deze pagina is leeg' } };
    let html, titel, proef;
    if (/\.md$/i.test(pad)) {
      const r = render(tekst, pad, { afdruk: true, huisstijl: null, fonts: HS && HS.FONTS });
      html = r.html; titel = r.titel; proef = r.titel + '\n' + r.zichtbaar + '\n' + r.hrefs.join('\n') + '\n' + r.rijen;
    } else {
      html = tekst.replace(/^﻿/, '');
      if (ACTIEF_HTML.test(html)) return { status: 422, audit: audit, j: { ok: false, fout: 'de HTML bevat actieve inhoud (script, formulier, frame, link, event-attribuut of javascript:); alleen opmaak met <style> en gewone tags mag', kan_niet: true } };
      html = beeldenSchoon(html);   // wv4778: ingebedde foto's zonder metadata (EXIF/GPS, tekstvelden) naar buiten
      const t = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html) || /<h1[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(html);
      titel = t ? ontEsc(t[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
      if (!titel) titel = pad.split('/').pop().replace(/\.html?$/i, '');
      const hrefs = []; html.replace(/\b(?:href|src)\s*=\s*["']([^"']*)["']/gi, (m, u) => { hrefs.push(ontEsc(u)); return m; });
      // Codex wv4759 MOET 1: ook de ruwe HTML (CSS content:, attribuutwaarden) gaat door de poort, niet alleen de zichtbare tekst
      proef = titel + '\n' + htmlTekst(html) + '\n' + hrefs.join('\n') + '\n' + html;
      if (!/<meta\s+name=["']robots["']/i.test(html)) html = html.replace(/<head([^>]*)>/i, '<head$1>\n<meta name="robots" content="noindex, nofollow">');
    }
    titel = String(titel).slice(0, 200);
    if (Buffer.byteLength(html, 'utf8') > MAX_HTML) return { status: 413, audit: audit, j: { ok: false, fout: 'deze pagina is te groot om te publiceren (max 1,5 MB)', kan_niet: true } };
    proef = zonderBeelden(proef);   // wv4778: ingebedde foto's en kaart zijn geen sleutel
    if (opt.masker(proef, false, null, true) !== proef) return { status: 422, audit: audit, j: { ok: false, fout: 'er staat iets in dat op een sleutel of wachtwoord lijkt; zo\'n pagina publiceer je niet', kan_niet: true } };
    if (opt.masker(proef, true, opt.bsnMasker, true) !== proef) return { status: 422, audit: audit, j: { ok: false, fout: 'er staat een IBAN of een BSN-achtig nummer in; zo\'n pagina publiceer je niet', kan_niet: true } };
    const reg = leesRegister();
    if (reg.kapot) return { status: 503, audit: audit, j: { ok: false, fout: REG_KAPOT } };
    const oud = huidigeDeling(reg, audit.h);
    const tijd = new Date(nu()).toISOString();
    const slug = oud ? oud.slug : crypto.randomBytes(16).toString('base64url');
    const sha = crypto.createHash('sha256').update(html, 'utf8').digest('hex');
    const nieuw = { h: audit.h, slug: slug, soort: 'openbaar', titel: titel, sinds: oud ? oud.sinds : tijd, bijgewerkt: tijd, sha: sha,
      bron_sha: crypto.createHash('sha256').update(tekst, 'utf8').digest('hex'), door: 'socev', huisstijl: '' };
    // Codex wv4759 MOET 2: terugzetten raakt alleen deze regel (opnieuw gelezen na de await), niet een momentopname van het hele register:
    // anders verdwijnt een deling die intussen wél lukte uit het register terwijl hij buiten blijft staan
    const terug = () => {
      try { const r2 = leesRegister(); if (r2.kapot) return; r2.delingen = r2.delingen.filter((x) => x.h !== audit.h).concat(oud ? [oud] : []); schrijfRegister(r2); }
      catch (e) { fout('docs-register-terug', e); }
    };
    try { reg.delingen = reg.delingen.filter((x) => x.h !== audit.h).concat([nieuw]); schrijfRegister(reg); }
    catch (e) { fout('docs-register', e); return { status: 500, audit: audit, j: { ok: false, fout: 'het deelregister kon niet worden bijgewerkt; er is niets gepubliceerd' } }; }
    let ok = false;
    try { const q = await opt.d1(D1_ZET, [slug, 'openbaar', titel, html, nieuw.sinds, tijd, null, null, null, 0]); ok = !!(q && q.ok); } catch (e) { fout('docs-d1', e); }
    if (!ok) { terug(); return { status: 502, audit: audit, j: { ok: false, fout: 'publiceren lukte niet (Cloudflare gaf geen goed antwoord); probeer het zo nog eens' } }; }
    return { status: 200, audit: audit, j: { ok: true, url: url(slug, 'openbaar'), titel: titel, bijgewerkt: !!oud } };
  }
  // Intrekken door Socev: alleen wat Socev zelf publiceerde (door: 'socev'); de rest trekt David in via Docs › Gedeeld.
  async function socevIntrekken(d) {
    const pad = socevPad(d && d.pad);
    const reg = leesRegister();
    const h = pad ? opt.hmac('socev-publiceer:' + pad) : null;
    const x = reg.delingen.find((y) => y.door === 'socev' && ((h && y.h === h) || (d && typeof d.slug === 'string' && y.slug === d.slug))) || null;
    if (!x) return { status: 404, j: { ok: false, fout: 'geen pagina die Socev publiceerde onder dit pad of deze link' } };
    const r = await intrekken({ slug: x.slug });
    return { status: r.status, audit: { domein: 'socev', h: x.h }, j: r.j && r.j.ok ? { ok: true, ingetrokken: url(x.slug, 'openbaar') } : r.j };
  }

  return { app: app, health: health, reactieTik: reactieTik, socevPubliceer: socevPubliceer, socevIntrekken: socevIntrekken };
}

module.exports = { maak: maak, render: render, zonderBeelden: zonderBeelden, beeldenSchoon: beeldenSchoon, huisstijlUitPad: huisstijlUitPad, huisstijlDelen: huisstijlDelen, namenIn: namenIn, bouwNamen: bouwNamen, voorbewerk: voorbewerk, SLUG_RE: SLUG_RE, ontvangersUit: ontvangersUit,
  mailHash: mailHash };
