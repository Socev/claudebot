'use strict';
// server-delen/werkkamer-tegels-taalmodel.js — uit server.js geknipt (regels 16907–17004 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PROJ_STATUS, appBsnMasker, appDlEtiket, appKort, appProjCellen, appProjPlat, appProjTitel, appSleutelMasker, appStaat } = S;
// ── Werkkamer-tegels zonder taalmodel (wv561, 19-10-2026; akkoord David 19-10 17:40, app-knop) ──────────────────────
// POST /werkkamer-tegels (body-secret zoals /run, achter rolPoort, geen andere invoer): het JSON-blok dat de skill
// werkkamer-verversen elk uur door een modelbeurt liet schrijven (± 10% van het weekquotum en een flikkerende
// deadline-tegel), nu deterministisch. Ontwerp + Fable-dispositie: 01_Ontwikkeling/Werkkamer-tegels zonder taalmodel
// (ontwerp).md. Alleen lezen. Per paneel: `items`, `fout` (bron onbruikbaar: n8n slaat de PUT van dat paneel over, de oude
// tegel blijft staan) en `melding` (niet-fataal: scheve rijen, afgekapt; n8n zet hem als fout-tekst óp de tegel). De kern
// van de app-parser (cellen, titel, plat) is gedeeld; het filter is eigen: de Werkkamer is privé (besluit David 19-8) en
// wil Privé, Gambia en Systeem wél, en "geen actie (ter info)"-rijen blijven zichtbaar (ontwerp regel 6).
const WK_TOTAAL_MS = 38000, WK_TODOIST_MS = 8000, WK_TODOIST_PAGINAS = 3;
const WK_MAX_TODOIST = 80, WK_MAX_DEADLINES = 40, WK_MAX_DOCS = 8, WK_TERUG = 7, WK_VOORUIT = 60;
const WK_DICHT = /^(AFGEHANDELD|AFGEROND|VERVALLEN|AFGEZIEN|BETAALD|VERLOPEN|INGEDIEND|AFGELOPEN|LOSGELATEN|OPGELOST)\b/;
// Statuslijst voor de titel: die van de app plus UPDATE/AANVULLING/LOSGELATEN/"Oorspronkelijk:" (ontwerp regel 5); de app zelf
// houdt APP_PROJ_STATUS ongewijzigd.
const WK_STATUS = { test: function (b) { return APP_PROJ_STATUS.test(b) || /^(?:UPDATE|AANVULLING|LOSGELATEN)\b|^Oorspronkelijk:/.test(b); } };
const WK_DOC_ENT = [
  { naam: 'Groenhouten', mappen: ['10_Zakelijk/Groenhouten'] }, { naam: 'Tolgaarde', mappen: ['10_Zakelijk/Tolgaarde'] },
  { naam: 'POT', mappen: ['10_Zakelijk/POT_POH_GGZ'] }, { naam: 'DBH', mappen: ['10_Zakelijk/DBH'] }, { naam: 'HAGRO', mappen: ['10_Zakelijk/HAGRO'] },
  { naam: 'Gambia', mappen: ['20_Prive/Gambia'] }, { naam: 'Privé', mappen: ['20_Prive'], zonder: ['20_Prive/Gambia'] },
  { naam: 'Systeem', mappen: ['00_Systeem', '01_Ontwikkeling'] },
];
const WK_DOC_SLA = /^(raw_input|Voltooid|Vervallen|Logboek)$/;
appStaat.wkDocs = appStaat.wkDocs || {};   // pad -> { mtime, updated, eerste }: alleen opnieuw lezen als de mtime verandert
function wkTekst(s, n) { return appKort(appSleutelMasker(appBsnMasker(s)), n); }   // vangnet grondwet 3 + secretgrep aan de andere kant; webroute naar werk.socev.dev, niet Davids app (wv1931-review ZOU 5: blijft)
// Dicht (ontwerp regel 2): de kop, of een later vet blok dat een zin opent (zelfde criterium als appProjTitel: aan het begin,
// direct na een statusblok of na een zinseinde), begint met een sluitwoord. Een woord midden in de lopende tekst sluit niets.
function wkDicht(wat) {
  const re = /\*\*([\s\S]+?)\*\*/g;
  let m, naStatus = 0;
  while ((m = re.exec(wat))) {
    const b = appProjPlat(m[1]), voor = wat.slice(0, m.index);
    const opent = /^\s*$/.test(voor) || /^\s*$/.test(wat.slice(naStatus, m.index)) || /[.!?]["')]?\s+$/.test(voor);
    if (opent && WK_DICHT.test(b)) return true;
    if (WK_STATUS.test(b)) naStatus = m.index + m[0].length;
  }
  return false;
}
// Vaste afbeelding van de kolom Entiteit (57 ruwe waarden) op de acht namen van de Werkkamer (ontwerp regel 7).
function wkEntiteit(kolom) {
  const k = appProjPlat(kolom);
  if (/gambia/i.test(k)) return 'Gambia';
  const d = k.split(/\s*(?:\/|\+|↔|\(|,)\s*/)[0].trim();
  if (/^systeem\b/i.test(d)) return 'Systeem';
  if (/tolgaarde/i.test(d)) return 'Tolgaarde';
  if (/groenhouten/i.test(d)) return 'Groenhouten';
  if (/^POT\b|POH-|kostenmaatschap/i.test(d)) return 'POT';
  if (/^DBH\b|bevlogen/i.test(d)) return 'DBH';
  if (/^(HAGRO|LHV)\b/i.test(d)) return 'HAGRO';
  if (/^(privé|prive|familie|gezin)(?![A-Za-zÀ-ÿ])/i.test(d)) return 'Privé';
  return 'Overig';
}
function wkHouder(actie) {
  if (/^\s*geen actie/i.test(actie)) return 'geen actie (ter info)';
  const i = actie.indexOf(':'), h = i < 0 ? '' : actie.slice(0, i).trim();
  return h && h.length <= 40 ? h : 'David';
}
function wkDagen(datum, vandaag) { return Math.round((Date.parse(datum + 'T12:00:00Z') - Date.parse(vandaag + 'T12:00:00Z')) / 86400000); }
function wkDeadlines(tekst, vandaag) {
  const sectie = String(tekst).split(/^## Actueel\s*$/m)[1];
  if (sectie === undefined) return { items: [], fout: 'het deadline-register heeft geen sectie Actueel' };
  const kand = [];
  let scheef = 0, half = 0, seinFout = 0;
  sectie.split(/^## /m)[0].split('\n').forEach(function (regel) {
    if (!/^\|\s*\d{4}-\d{2}/.test(regel)) return;
    const c = appProjCellen(regel);
    if (c.length !== 6) { scheef++; return; }
    const et = appDlEtiket(c[3], c[1]), datum = c[0], wat = c[2], actie = appProjPlat(et.actie);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || isNaN(Date.parse(datum + 'T12:00:00Z'))) {
      // halve of ongeldige datum: alleen tellen als de maand nog in het venster kan vallen (een "2026-09" van vorige maand niet)
      const hm = /^(\d{4})-(\d{2})/.exec(datum), eind = hm ? new Date(Date.UTC(Number(hm[1]), Number(hm[2]), 0)).toISOString().slice(0, 10) : null;
      if (!eind || wkDagen(eind, vandaag) >= -WK_TERUG) half++;
      return;
    }
    const eerste = /^\s*\*\*([\s\S]+?)\*\*/.exec(wat), kop = eerste ? appProjPlat(eerste[1]) : '';
    if (/niet meer seinen/i.test(kop) || /niet meer seinen/i.test(actie) || /^\s*(vervallen|geen actie meer)\b/i.test(actie) || wkDicht(wat)) return;
    const dagen = wkDagen(datum, vandaag);
    const sm = /^\s*(\d{1,3})\b/.exec(c[4]), signaleer = sm ? Number(sm[1]) : 0;   // "— (gemeld 14-10 …)" is geen 1410 (Fable 2)
    if (!sm && dagen >= 0 && dagen <= WK_VOORUIT) seinFout++;
    const sein = dagen >= 0 && dagen <= signaleer;
    if (!((dagen >= -WK_TERUG && dagen <= WK_VOORUIT) || sein)) return;
    kand.push({ datum: datum, titel: wkTekst(appProjTitel(wat, WK_STATUS), 160) || '(zonder titel)', houder: wkTekst(wkHouder(actie), 60), etiket: et.etiket,
      dagen: dagen, sein: sein, entiteit: wkEntiteit(c[1]), volg: kand.length });
  });
  // Plafond met vaste volgorde (ontwerp regel 4): eerst sein of verlopen, dan de rest op datum, bij gelijke datum de registervolgorde.
  const opDatum = function (a, b) { return a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.volg - b.volg; };
  const voor = kand.filter(function (x) { return x.sein || x.dagen < 0; }).sort(opDatum), na = kand.filter(function (x) { return !(x.sein || x.dagen < 0); }).sort(opDatum);
  const items = voor.concat(na).slice(0, WK_MAX_DEADLINES).sort(opDatum).map(function (x) {
    return { datum: x.datum, titel: x.titel, houder: x.houder, etiket: x.etiket, dagen: x.dagen, sein: x.sein, entiteit: x.entiteit };
  });
  const afgekapt = Math.max(0, kand.length - WK_MAX_DEADLINES), m = [];
  if (afgekapt) m.push(afgekapt + ' latere deadlines niet getoond (plafond ' + WK_MAX_DEADLINES + ')');
  if (scheef) m.push(scheef + (scheef === 1 ? ' regel' : ' regels') + ' in het register onleesbaar (kolommen kloppen niet)');
  if (half) m.push(half + (half === 1 ? ' regel' : ' regels') + ' zonder volledige datum');
  if (seinFout) m.push(seinFout + (seinFout === 1 ? ' regel' : ' regels') + ' zonder getal bij Signaleer');
  const uit = { items: items };
  if (afgekapt) uit.afgekapt = afgekapt;
  if (m.length) uit.melding = m.join('; ');
  return uit;
}
  return { WK_DOC_ENT, WK_DOC_SLA, WK_MAX_DOCS, WK_MAX_TODOIST, WK_TODOIST_MS, WK_TODOIST_PAGINAS, WK_TOTAAL_MS, wkDeadlines, wkTekst };
};
