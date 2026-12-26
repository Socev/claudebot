'use strict';
/**
 * afgevinkt.js — wat David zelf in de app op Gedaan zette, voor nakijk.py vóór het ochtendbericht (wv4818, 15-12-2026).
 *
 * WAAROM. David 15-12 05:44: "ik heb gisteren afgevinkt dat ik dat heb gedaan ... waarom gaat het dan niet van de lijst af?" Hij tikte
 * 14-12 Gedaan op de Voor jou-kaart "GHAWA-nieuwsbrief december versturen (Mailchimp)"; het ochtendbericht van 15-12 noemde hem toch,
 * omdat nakijk.py (wv4153) alleen Todoist, mail, agenda en de vault naloopt en Davids eigen vinkjes in de app niet ziet.
 *
 * WAT. POST /smal/afgevinkt {secret, sinds: JJJJ-MM-DD} → { ok, sinds, vinkjes: [{ waar, taak, op }], blind: [bron] }
 *   waar  voor-jou        machinekamer.voor_jou: status gedaan, gesloten_door david, gesloten_op ≥ sinds
 *         voor-jou-niet-nodig   idem, status vervallen met "Niet meer nodig" (wv5186, David 26-12-2026: "Is al geprint, gister ook afgevink, en
 *                         nu staat het er weer"): hij tikte 25-12 Niet meer nodig op de briefingvraag over de kaartjes; alleen Gedaan telde, dus
 *                         nakijk.py vond niets en de vraag kwam de volgende ochtend letterlijk terug. 16 van die tikken in 3 weken.
 *         lijstje         n8n voorwerk_portie: keuze gedaan, lijstdag ≥ sinds − 14, getikt_op ≥ sinds (anders de lijstdag)
 *         lijstje-laten-vallen  idem, keuze laten_vallen (wv5186, zelfde reden)
 *         ochtendbericht  briefing-punten.json: Gedaan / Klopt niet onder een ochtendbericht (correctiesVoorWachter, ≤ 14 dagen)
 *   op    JJJJ-MM-DD (Nederlandse tijd) van het vinkje.
 * Alleen lezen; elke bron los (een fout = die bron in blind, de rest gaat door). sinds hooguit 30 dagen terug. Hooguit 400 vinkjes.
 * Puur op meegegeven functies, zodat test/afgevinkt.sh het zonder databank of n8n draait.
 */
const MAX_DAGEN = 30;
const MAX_UIT = 400;
const LIJST_TERUG = 14;                     // lijstregels van tot 14 dagen vóór sinds: het afvinkmoment (getikt_op) telt, niet de lijstdag
// wv4949 (gemeten 22-12-2026): een wachterkaart gaat ook op gedaan als David uitstelt ("Ik doe het deze week", "Laat rusten tot 16-12"). Dat is geen
// Gedaan van de zaak; nakijk.py noemde "Outlook op de pc van Mienke" en het gesprek met Daniëlle daardoor "mogelijk al rond". Teksten: de
// rust-knoppen van CATALOGUS in wachter-kaarten.js (toets in test/afgevinkt.sh houdt ze gelijk).
const UITSTEL_RE = /David tikte "(Ik stuur een herinnering|Ik bel zelf|Laat rusten tot|Ik doe het deze week|Ligt bij een ander|Ik kijk er zelf naar|Pak ik dit jaar op|Naar volgend jaar)/;
const DAG_RE = /^\d{4}-\d{2}-\d{2}$/;

function plusDagen(s, n) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function geldig(s) { if (typeof s !== 'string' || !DAG_RE.test(s)) return false; const d = new Date(s + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }
function dagAms(x) {
  const ms = typeof x === 'number' ? x : Date.parse(String(x || ''));
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}
function plat(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 300); }

/**
 * o: { vandaag() → JJJJ-MM-DD, voorJou(sinds) → [{ titel, vraag (volle briefingvraag bij een ingekorte titel), status, bewijs, gesloten_op }], portie(sinds) → [{ titel|regel, getikt_op, datum, keuze }],
 *      briefing(dagen) → [{ dag, stand, tekst }] }
 */
function maak(o) {
  async function haal(d) {
    d = d || {};
    const vandaag = o.vandaag();
    const grens = plusDagen(vandaag, -MAX_DAGEN);
    let sinds = geldig(d.sinds) ? d.sinds : plusDagen(vandaag, -14);
    if (sinds < grens) sinds = grens;
    if (sinds > vandaag) sinds = vandaag;
    const uit = [], blind = [];
    const zet = (waar, taak, op) => { const t = plat(taak), dag = dagAms(op); if (t && dag && dag >= sinds && dag <= vandaag) uit.push({ waar, taak: t, op: dag }); };

    try {
      const r = await o.voorJou(sinds);
      if (!Array.isArray(r)) throw new Error('geen lijst');
      for (const x of r) if (x && !UITSTEL_RE.test(String(x.bewijs || ''))) zet(x.status === 'vervallen' ? 'voor-jou-niet-nodig' : 'voor-jou', x.vraag || x.titel, x.gesloten_op);
    } catch (e) { blind.push('voor-jou'); }
    try {
      const r = await o.portie(plusDagen(sinds, -LIJST_TERUG));   // Codex wv4818 MOET 1: een oudere lijstregel kan later zijn afgevinkt; getikt_op beslist (zet)
      if (!Array.isArray(r)) throw new Error('geen lijst');
      for (const x of r) if (x && (x.keuze === 'gedaan' || x.keuze === 'laten_vallen')) zet(x.keuze === 'gedaan' ? 'lijstje' : 'lijstje-laten-vallen', x.titel || x.regel, x.getikt_op || (x.datum ? x.datum + 'T12:00:00Z' : null));
    } catch (e) { blind.push('lijstje'); }
    try {
      const dagen = Math.min(14, Math.max(1, Math.round((Date.parse(vandaag + 'T12:00:00Z') - Date.parse(sinds + 'T12:00:00Z')) / 864e5) || 1));
      const r = await o.briefing(dagen);
      if (!Array.isArray(r)) throw new Error('geen lijst');
      for (const x of r) if (x && (x.stand === 'gedaan' || x.stand === 'klopt_niet') && geldig(x.dag)) zet(x.stand === 'gedaan' ? 'ochtendbericht' : 'ochtendbericht-klopt-niet', x.tekst, x.dag + 'T12:00:00Z');
    } catch (e) { blind.push('ochtendbericht'); }

    uit.sort((a, b) => b.op.localeCompare(a.op) || a.waar.localeCompare(b.waar) || a.taak.localeCompare(b.taak));
    return { ok: true, sinds, vinkjes: uit.slice(0, MAX_UIT), blind };
  }
  return { haal };
}

module.exports = { maak, dagAms, MAX_DAGEN, UITSTEL_RE };
