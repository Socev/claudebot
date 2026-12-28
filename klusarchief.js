'use strict';
// ── wv4698 (systeemreview 8-12-2026, bouwlijst A3, voorstel 3 "de machinekamer uit Davids dag"; David 12× Ja / 0× Nee) ──
// Waarom: 18 klusrapporten per dag in de machinekamer (± 6.800 woorden) en 17,6 in de OVIS Code-kanalen; aantoonbaar 4 van 255 gelezen.
// Een klusrapport zonder knopvraag is daarom geen bericht meer maar staat in het archief (de regel blijft in het app-log met archief: true;
// de app toont hem onder "Klusrapporten"); één dagregel om 07:10 zegt wat er klaar is en waar David het kan proberen.
// Voorwaarde (vangnet): een rapport dat op David wacht zonder kaart van dezelfde klus blijft een gewoon bericht en krijgt een box-rij.
// Ontwerp + twee Codex-rondes: mk-scripts/systeemreview-0812/bouw/a3/ontwerp.md. Puur: geen io (server.js doet lezen, schrijven, klok).
const path = require('path');
const teLezen = require(path.join(__dirname, 'te-lezen.js'));
const agentsAf = require(path.join(__dirname, 'agents-af.js'));

// Rapporten van deze klussen blijven een bericht (het enige dagbericht van de bouwfase; bouwlijst A3 "die moet blijven aankomen").
const RAPPORT_ALS_BERICHT = [/^machinekamer:systeemreview-dagstand$/i];

const SLOT_RE = /^[ \t]*(?:[-*>]+[ \t]*)?(?:\*\*|__)?Voor David(?:\*\*|__)?[ \t]*[:：][ \t]*(?:\*\*|__)?[ \t]*(.*?)[ \t]*$/i;
// De ruwe tekst van de laatste "Voor David:"-regel buiten codeblokken (zelfde ontleding als te-lezen.slotregel), of null.
function slotTekst(tekst) {
  const regels = String(tekst || '').replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[^\n]*$/gm, '').split('\n');
  for (let i = regels.length - 1; i >= 0 && i >= regels.length - 400; i--) {
    const m = SLOT_RE.exec(regels[i]);
    if (m) return m[1].replace(/\*\*|__/g, '').trim();
  }
  return null;
}
// Wacht de klus op het systeem (en niet op David)? Alleen als het wachtdeel MET een systeemwacht begint en David of iets van hem niet noemt
// (Codex ronde 1 MOET 1: een systeemwoord alleen bewijst niet wie aan zet is; twijfel = op David = zichtbaar).
// wv5301 (28-12-2026): 30 vangnetrijen sinds 9-12 leverden geen kaart op. Wachtdeel (tot de eerste komma, puntkomma, haakje of "daarna") en
// vervolg worden nu apart gewogen: "uitrol, daarna kun je het proberen" is geen wacht op David; een woord voor een handeling of keuze van
// hem blijft in beide delen doorslaggevend. Toets: test/klusarchief.sh A12-A13 (de echte slotregels van 9 t/m 28-12).
const SYSTEEM_BEGIN = new RegExp('^(?:tot\\s+|op\\s+|na\\s+)?(?:de\\s+|het\\s+|een\\s+)?(?:(?:eerstvolgende|eerste|volgende|nieuwe|tweede|twee)\\s+)*' +
  '(?:pod-uitrol|app-uitrol|uitrol|update|versie\\b|pod-herstart|bundel|tikker|eerste nacht|nachtronde|nacht\\b|nacontrole|natoets|nameting|agent|achtergrondagent|review|codex|herstart|dagstand|rij\\b|vervolgrij|' +
  'vervolgklus|klus\\b|klussen\\b|film\\b|video\\b|beelden\\b|bericht in de app|proefseintje|werkvoorraad|productierun|n8n-run|ci\\b|bouw\\b|build)', 'i');
// "morgenochtend", "tot 07:30", "vanaf 1 januari": alleen een systeemwacht als het daarna vanzelf gaat
const TIJD_BEGIN = /^(?:(?:tot|na|vanaf|op)\s+)?(?:morgen\w*|vanavond|vannacht|vanmiddag|\d{1,2}[:.]\d{2}\b|\d{1,2}(?:-\d{1,2}\b|\s+(?:jan|feb|maart|apr|mei|juni|juli|aug|sep|okt|nov|dec)\w*))/i;
const TOETS_OP_DATUM = /^(?:de\s+|een\s+)?(?:test|proef)\b.*\b(?:vanaf|om|op)\s+\d/i;
const HANDELING_WOORD = /\b(david\w*|jij|jou|jouw|hij|hem|zijn|kaart\w*|ja|nee|akkoord|goedkeur\w*|keuze\w*|kies\w*|antwoord\w*|toestemming|vingerafdruk|besluit\w*|beslis\w*|knop\w*|moet\w*|open|opent|klik\w*|tik|tikt|druk\w*|sluit\w*|herlaad\w*|herlad\w*|herstart je|installeer\w*|log|inlog\w*|teken\w*|handteken\w*|scan\w*|typ|typt|vul|vult|stuur\w*|betaal\w*|bel|belt|upload\w*|geef|geeft|controleer\w*|bevestig\w*|zet je|laat je)\b/i;
// "je" in het vervolg mag alleen in een vorm die niets van hem vraagt
const JE_ONSCHULDIG = /\b(?:(?:kun|kunt|probeer|krijg|zie|vind|heb|merk) je|je (?:kunt|krijgt|ziet|vindt|merkt)|(?:op|in) je (?:pc|werk-pc|laptop|telefoon|scherm|inbox|mail|gmail|agenda|app))\b/gi;
function wachtOpSysteem(slot) {
  const t = String(slot || '').replace(/https?:\/\/\S+/g, ' ').replace(/\bVoor jou\b/g, ' ').replace(/\b(?:onder de knop|op zijn (?:vroegst|laatst))\b/gi, ' ').replace(/^\s*wacht\s*[:：—–-]?\s*/i, '').trim();
  const k = /[,;(]|\.\s|\b(?:en\s+)?(?:daarna|dan|waarna)\b/i.exec(t);
  const deel = (k ? t.slice(0, k.index) : t).trim(), rest = k ? t.slice(k.index) : '';
  const kaal = function (x) { return x.replace(JE_ONSCHULDIG, ' '); };
  if (HANDELING_WOORD.test(t) || /\bje\b/i.test(kaal(deel)) || /\bje\b/i.test(kaal(rest))) return false;
  return SYSTEEM_BEGIN.test(deel) || TOETS_OP_DATUM.test(deel) || (TIJD_BEGIN.test(deel) && /\bvanzelf\b/i.test(t));
}
function alsBericht(label) { return RAPPORT_ALS_BERICHT.some(function (re) { return re.test(String(label || '')); }); }

// Archiefbesluit voor een agentrapport. o = {tekst, label, vraag (bool), heeftKaart (true|false|null = onbekend of niet gevraagd)}.
// → {uitkomst: 'vraag'|'uitzondering'|'archief'|'vangnet'|'kaart-nodig', merk}. 'kaart-nodig' = server.js moet heeftKaart opvragen en opnieuw vragen.
function besluit(o) {
  o = o || {};
  const s = teLezen.slotregel(o.tekst);
  const merk = s ? s.merk : null;
  if (o.vraag) return { uitkomst: 'vraag', merk: merk };
  if (alsBericht(o.label)) return { uitkomst: 'uitzondering', merk: merk };
  if (merk !== 'wacht') return { uitkomst: 'archief', merk: merk };
  if (wachtOpSysteem(slotTekst(o.tekst))) return { uitkomst: 'archief', merk: merk, systeem: true };
  if (o.heeftKaart === true) return { uitkomst: 'archief', merk: merk, kaart: true };
  if (o.heeftKaart === false || o.heeftKaart === 'fout') return { uitkomst: 'vangnet', merk: merk };
  return { uitkomst: 'kaart-nodig', merk: merk };
}

// Heeft een klus een open/latere kaart? punten = mk_voor_jou_lijst.punten, kaartJobs = mk_voor_jou_vraag_jobs.kaarten ({kaart-id: [jobs]}).
function klusHeeftKaart(job, punten, kaartJobs) {
  const j = String(job || '');
  if (!j) return false;
  return (punten || []).some(function (p) {
    if (!p || (p.status !== 'open' && p.status !== 'later')) return false;
    const js = ((kaartJobs && kaartJobs[p.id]) || []).map(String);
    if (p.herkomst && typeof p.herkomst === 'object' && p.herkomst.beurt) js.push(String(p.herkomst.beurt));
    return js.indexOf(j) >= 0;
  });
}

// Geen werknummers in tekst aan David (spelregel systeemreview): wv1234, (wv1234), #1234, machinekamer:labels, job-id's.
function zonderNummers(t) {
  return String(t || '')
    .replace(/\(\s*(?:wv|rij\s*)\d{2,6}[^)]{0,40}\)/gi, '')
    .replace(/\b(?:wv|WV)\s?\d{2,6}\b[:,]?/g, '')
    .replace(/(^|\s)#\d{2,6}\b/g, '$1')
    .replace(/\bmachinekamer:[\w.\-]+/gi, '')
    .replace(/\b[a-f0-9]{16}\b/g, '')
    .replace(/\s+([,.;:])/g, '$1').replace(/[ \t]{2,}/g, ' ').replace(/^[\s,;:—–-]+/, '').trim();
}
function kort(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; }
function uitkomst(tekst) {
  const u = agentsAf.uitkomstUitRapport(String(tekst || '').replace(/^\s*🤖 Agentrapport — [^\n]*\n/, ''));
  return u ? kort(zonderNummers(u.zin), 140) : '';
}

const PROBEER_MAX = 5, MISLUKT_MAX = 3;
// De dagregel. rijen = archiefrijen in het venster: [{antwoord, ok, kanaal}] (ok false of merk mislukt = mislukt). null = niets te melden.
function dagregel(rijen) {
  rijen = (rijen || []).filter(function (r) { return r && typeof r.antwoord === 'string'; });
  if (!rijen.length) return null;
  const probeer = [], mislukt = [];
  const gezien = new Set();
  rijen.forEach(function (r) {
    const s = teLezen.slotregel(r.antwoord);
    const merk = s ? s.merk : null;
    const z = uitkomst(r.antwoord);
    if (merk === 'mislukt' || r.ok === false || /^\s*⚠️ Agent mislukt/.test(r.antwoord)) { mislukt.push(z || 'een klus zonder uitkomstregel'); return; }
    if (merk === 'probeer') {
      const plek = s.plek ? zonderNummers(s.plek) : '';
      const sl = (z + '|' + plek).toLowerCase();
      if (gezien.has(sl)) return;
      gezien.add(sl);
      probeer.push((z.replace(/[.]$/, '') || 'klaar') + (plek ? ' — ' + plek : ''));
    }
  });
  const n = rijen.length;
  const regels = ['Klaar sinds de vorige dagregel: ' + n + (n === 1 ? ' klus' : ' klussen') + (mislukt.length ? ' (' + mislukt.length + ' mislukt)' : '') + '.'];
  if (probeer.length) {
    regels.push('', 'Probeer het:');
    probeer.slice(0, PROBEER_MAX).forEach(function (p) { regels.push('- ' + p); });
    if (probeer.length > PROBEER_MAX) regels.push('- en nog ' + (probeer.length - PROBEER_MAX));
  }
  if (mislukt.length) {
    regels.push('', 'Mislukt (de machinekamer pakt het op):');
    mislukt.slice(0, MISLUKT_MAX).forEach(function (p) { regels.push('- ' + p); });
    if (mislukt.length > MISLUKT_MAX) regels.push('- en nog ' + (mislukt.length - MISLUKT_MAX));
  }
  regels.push('', 'Alle rapporten staan onder Klusrapporten, hierboven in de machinekamer.');
  return regels.join('\n');
}

// Telling voor de app: archiefrijen van vandaag (Nederlandse dag) en de laatste 7 dagen. rijen = logregels, nu = ms, dag = fn(ms) → 'JJJJ-MM-DD'.
function telling(rijen, nu, dag) {
  const vandaag = dag(nu);
  let v = 0, w = 0, laatst = null;
  (rijen || []).forEach(function (x) {
    if (!x || x.archief !== true) return;
    const t = Date.parse(x.t);
    if (!(t > nu - 7 * 86400000)) return;
    w++;
    if (dag(t) === vandaag) v++;
    if (!laatst || x.t > laatst) laatst = x.t;
  });
  return { vandaag: v, sinds_7d: w, laatst: laatst };
}

module.exports = { besluit, klusHeeftKaart, wachtOpSysteem, slotTekst, alsBericht, zonderNummers, uitkomst, dagregel, telling, RAPPORT_ALS_BERICHT };
