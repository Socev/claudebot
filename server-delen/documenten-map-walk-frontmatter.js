'use strict';
// server-delen/documenten-map-walk-frontmatter.js — uit server.js geknipt (regels 17004–17084 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { WK_DOC_ENT, WK_DOC_SLA, WK_MAX_DOCS, appBsnMasker, appProjPlat, appProjVault, appSleutelMasker, appStaat, appYmd, fs, path, wkTekst } = S;
// ── Documenten: map-walk + frontmatter (gecachet op mtime), daarna Drive-ID's uit de gedeelde rclone-cache van de app ──
function wkWalk(vault, rel, zonder, uit, diep) {
  if (diep > 10 || uit.length > 20000) return;
  let l = [];
  try { l = fs.readdirSync(path.join(vault, rel), { withFileTypes: true }); } catch (e) { return; }
  l.forEach(function (x) {
    if (x.name[0] === '_' || x.name[0] === '.') return;
    const r = rel + '/' + x.name;
    if (x.isDirectory()) { if (!WK_DOC_SLA.test(x.name) && zonder.indexOf(r) < 0) wkWalk(vault, r, zonder, uit, diep + 1); }
    else if (x.isFile() && /\.md$/i.test(x.name)) uit.push(r);
  });
}
function wkLeesBegin(abs, n) {
  let fd = null;
  try { fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(n), k = fs.readSync(fd, b, 0, n, 0); return b.slice(0, k).toString('utf8'); }
  finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) {} }
}
function wkFrontmatter(t) {
  t = String(t).replace(/^﻿/, '');
  if (!/^---[ \t]*\r?\n/.test(t)) return { fm: '', rest: t };
  const e = /\r?\n---[ \t]*(\r?\n|$)/.exec(t.slice(3));
  return e ? { fm: t.slice(3, 3 + e.index), rest: t.slice(3 + e.index + e[0].length) } : { fm: t.slice(3), rest: '' };
}
// Eerste alinea na frontmatter, koppen en callout-koppen (een kop of "> [!info] Titel" is geen inhoud); de regels van die alinea
// samengevoegd, want de vault breekt lange regels hard af, ook midden in een [[wikilink|alias]].
function wkEersteRegel(rest) {
  const r = String(rest).split(/\r?\n/), deel = [];
  for (let i = 0; i < r.length; i++) {
    const x = r[i].trim(), kaal = x.replace(/^(>\s*)+/, '');
    const leeg = !kaal || /^#{1,6}(\s|$)/.test(kaal) || /^\[![^\]]*\]/.test(kaal) || /^(-{3,}|\*{3,}|_{3,})$/.test(kaal) || /^\|/.test(kaal) ||
      /^<!--/.test(kaal) || /^!\[\[/.test(kaal) || /^%%/.test(kaal) || /^\*\*[^*]{1,80}\*\*:?$/.test(kaal);
    if (leeg) { if (deel.length) break; continue; }
    deel.push(kaal.replace(/^([-*+]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, ''));
    if (deel.join(' ').length > 400) break;
  }
  return appProjPlat(deel.join(' ')).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
}
function wkDocInfo(vault, rel) {
  const abs = path.join(vault, rel);
  let st;
  try { st = fs.statSync(abs); } catch (e) { return null; }
  const c = appStaat.wkDocs[rel];
  if (c && c.mtime === st.mtimeMs) return c;
  let fm = '';
  try { fm = wkFrontmatter(wkLeesBegin(abs, 8192)).fm; } catch (e) { return null; }
  const u = /^updated:\s*["']?(\d{4}-\d{2}-\d{2})/m.exec(fm);
  const info = { mtime: st.mtimeMs, updated: u ? u[1] : appYmd(st.mtimeMs), eerste: null };
  appStaat.wkDocs[rel] = info;
  return info;
}
function wkDocKeuze(vault) {
  const gezien = {};
  return WK_DOC_ENT.map(function (e) {
    const paden = [];
    e.mappen.forEach(function (m) { wkWalk(vault, m, e.zonder || [], paden, 0); });
    const l = [];
    paden.forEach(function (p) { const i = wkDocInfo(vault, p); gezien[p] = 1; if (i) l.push({ pad: p, info: i }); });
    l.sort(function (a, b) { return a.info.updated !== b.info.updated ? (a.info.updated < b.info.updated ? 1 : -1) : b.info.mtime !== a.info.mtime ? b.info.mtime - a.info.mtime : (a.pad < b.pad ? -1 : 1); });
    return { naam: e.naam, gekozen: l.slice(0, WK_MAX_DOCS), leeg: !paden.length, gezien: gezien };
  });
}
async function wkDocumenten() {
  const vault = appProjVault(), keuze = wkDocKeuze(vault);
  // cache opruimen: paden die niet meer bestaan
  const gezien = keuze.length ? keuze[0].gezien : {};
  Object.keys(appStaat.wkDocs).forEach(function (p) { if (!gezien[p]) delete appStaat.wkDocs[p]; });
  // Geen Drive-link meer per document (wv1308: de Drive-kopie wordt bevroren).
  return keuze.map(function (e) {
    const items = e.gekozen.map(function (x) {
      if (x.info.eerste === null) {
        try { x.info.eerste = wkEersteRegel(wkFrontmatter(wkLeesBegin(path.join(vault, x.pad), 65536)).rest); } catch (err) { x.info.eerste = ''; }
      }
      const it = { titel: wkTekst(x.pad.slice(x.pad.lastIndexOf('/') + 1).replace(/\.md$/i, ''), 160), pad: appSleutelMasker(appBsnMasker(x.pad)), updated: x.info.updated,
        eerste_regel: wkTekst(x.info.eerste, 140) };
      return it;
    });
    const uit = { entiteit: e.naam, items: items };
    if (e.leeg) uit.melding = 'geen documenten gevonden in de map van deze entiteit';
    return uit;
  });
}
  return { wkDocumenten };
};
