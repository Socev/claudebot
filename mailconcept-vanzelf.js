'use strict';
/*
 * mailconcept-vanzelf.js — mag Socev uit zichzelf (nachtwachter, herinneringsronde) een concept in een Doktersmaten-gesprek zetten? (wv5304)
 *
 * WAAROM. David 28-12-2026 bij een kaart "herinnering sturen?": "Mailtjes klaarzetten hoort bij jou! Graag concept klaarzetten." Voorwerk sloeg
 * Doktersmaten bewust over (wv4189, Codex MOET 3): in dat postvak zit ook patiëntpost en de wachters blijven daar vanaf. Die grens blijft, maar
 * nu per gesprek in plaats van voor het hele postvak: de pod leest het gesprek zelf en laat de patiëntpoort oordelen over het gesprek én het concept.
 * GRENS. Alleen een antwoord in een bestaand gesprek, zonder bijlage. Niet te lezen of poort kapot = nee. Geldt niet voor een concept waar David
 * zelf om vraagt (dan geen vanzelf). Puur: lees en poort komen van de aanroeper.
 */
const ZIN = {
  onleesbaar: 'Het gesprek in Doktersmaten was niet na te lezen; geen concept uit zichzelf gemaakt.',
  patient: 'Dit gesprek of concept lijkt over een patiënt te gaan; geen concept uit zichzelf gemaakt.',
  alleen_antwoord: 'Uit zichzelf alleen een antwoord in een bestaand gesprek, zonder bijlage; geen concept gemaakt.'
};
const MAX_BERICHTEN = 20, ZOEK_MAX = 25;   // 25 = het maximum van het lees-luik
/*
 * Het hele gesprek (review Codex MOET 1: niet alleen de laatste zes): wat MailMan van de draad kent plus wat Gmail zelf op het onderwerp vindt
 * (ook van vóór MailMan). Eén bericht niet te lezen, of te veel berichten = gooien; de aanroeper zegt dan nee.
 * io = { log(draad) → [{ gmail_id, onderwerp, concept }], zoek(query) → [{ id, thread_id, labels }], mail(id) → { onderwerp, tekst, tekst_afgekapt, datum }, namen(id) → [bijlagenaam] }
 */
async function heelGesprek(draad, io) {
  const log = io.log(draad).filter(function (b) { return !b.concept; }), ids = new Set(log.map(function (b) { return b.gmail_id; }));
  if (!log.length) throw new Error('gesprek onbekend bij MailMan');
  const w = String(log[log.length - 1].onderwerp || '').replace(/^(?:\s*(?:re|fwd?|fw|antw|aw|doorst)\s*:)+/i, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!w.length) throw new Error('gesprek zonder onderwerp');
  const alle = await io.zoek('subject:(' + w.join(' ') + ') in:anywhere');
  if (alle.length >= ZOEK_MAX) throw new Error('zoeken in Gmail vol: niet zeker dat elk bericht erbij is');   // Gmail houdt één gesprek op één onderwerp; onder het maximum is de lijst dus heel
  const gevonden = alle.filter(function (m) { return m && m.thread_id === draad; });
  if (!gevonden.length) throw new Error('Gmail vindt het gesprek niet terug');
  gevonden.forEach(function (m) { if ((m.labels || []).indexOf('DRAFT') < 0) ids.add(m.id); });
  if (ids.size > MAX_BERICHTEN) throw new Error('gesprek te lang om na te lezen');
  const uit = [], rest = Array.from(ids);
  while (rest.length) uit.push.apply(uit, await Promise.all(rest.splice(0, 5).map(async function (id) {
    const m = await io.mail(id), n = await io.namen(id);
    if (!m || typeof m.tekst !== 'string' || !m.tekst.trim() || !Array.isArray(n)) throw new Error('bericht zonder leesbare tekst');
    if (m.tekst_afgekapt === true) throw new Error('bericht te lang om helemaal te lezen');
    return { datum: m.datum, onderwerp: m.onderwerp, tekst: m.tekst, bijlagen: n };
  })));
  uit.sort(function (a, b) { return Date.parse(a.datum) - Date.parse(b.datum); });
  return { berichten: uit };
}
// o = { draad, concept, onderwerp, bijlagen: bool, lees(draad) → { berichten }, poort(stuk) → { tegenhouden } } → { mag, reden?, regel? }
async function toets(o) {
  const nee = function (reden) { return { mag: false, reden: reden, regel: ZIN[reden] }; };
  if (!o.draad || o.bijlagen) return nee('alleen_antwoord');
  try {
    const g = await o.lees(o.draad), l = g && Array.isArray(g.berichten) ? g.berichten : [];
    if (!l.length || !l.every(function (b) { return b && typeof b.tekst === 'string' && b.tekst.trim(); })) return nee('onleesbaar');
    const per = l.map(function (b) { return [b.onderwerp, b.tekst].map(function (x) { return typeof x === 'string' ? x : ''; }).join('\n'); });
    const namen = [].concat.apply([], l.map(function (b) { return Array.isArray(b.bijlagen) ? b.bijlagen.map(String) : []; }));
    const r = o.poort({ teksten: per.concat([String(o.concept || '')]), bijlagenamen: namen, onderwerp: String(o.onderwerp || '') });
    if (!r || typeof r.tegenhouden !== 'boolean') return nee('onleesbaar');
    return r.tegenhouden ? nee('patient') : { mag: true };
  } catch (e) { return Object.assign(nee('onleesbaar'), { fout: e }); }
}
// Wat de pod vandaag uit zichzelf klaarzette, uit zijn eigen registerregels (review Codex MOET 2: de kaart gelooft het concept-id van een agent niet)
function lijst(regels, run) {
  return regels.map(function (r) { try { return JSON.parse(r); } catch (e) { return null; } })
    .filter(function (j) { return j && j.vanzelf === true && j.postvak === 'doktersmaten' && j.run === run && j.concept_id; }).map(function (j) { return { concept_id: j.concept_id, thread_id: j.thread_id }; });
}
// De herinneringsronde telt in het conceptregister per gesprek (hooguit twee): zelfde velden als bij een privé-concept
function rondeVelden(d) {
  const w = String(d.wachtronde || ''), run = String(d.run || '');
  return /^[0-9a-f]{12,24}$/.test(w) && /^\d{4}-\d{2}-\d{2}$/.test(run) ? { soort: 'herinnering-auto', wachtronde: w, rij: String(d.draad || ''), run: run } : {};
}
module.exports = { toets: toets, heelGesprek: heelGesprek, lijst: lijst, rondeVelden: rondeVelden, ZIN: ZIN };
