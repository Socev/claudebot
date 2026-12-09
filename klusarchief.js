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
// Wacht de klus op het systeem (en niet op David)? Alleen als de wachttekst MET een systeemwacht begint en nergens David of iets van hem noemt
// (Codex ronde 1 MOET 1: een systeemwoord alleen bewijst niet wie aan zet is; twijfel = op David = zichtbaar).
const SYSTEEM_BEGIN = /^wacht\s*[:：—–-]?\s*(?:op\s+)?(?:de\s+|het\s+|een\s+)?(?:pod-uitrol|app-uitrol|uitrol|pod-herstart|bundel|tikker|eerste nacht|nachtronde|nacht\b|nacontrole|natoets|nameting|agent|achtergrondagent|review|codex|herstart|dagstand|rij\b|vervolgrij|werkvoorraad|productierun|n8n-run|ci\b|bouw\b|build)/i;
const DAVID_WOORD = /\b(david|je|jij|jou|jouw|kaart|ja|nee|akkoord|goedkeur\w*|keuze|kies\w*|antwoord\w*|toestemming|vingerafdruk|besluit\w*|beslis\w*|knop)\b/i;
function wachtOpSysteem(slot) {
  const t = String(slot || '').trim();
  return SYSTEEM_BEGIN.test(t) && !DAVID_WOORD.test(t.replace(/^wacht\b/i, ''));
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
