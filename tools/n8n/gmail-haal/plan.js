// Gmail-haal (wv5161, 25-12-2026): de enige weg waarlangs het lees-luik en de draadscan van de Mail Processor Gmail lezen.
// Opdracht: { gm: { postvak: 'prive'|'doktersmaten', deel: 'luik'|'vast', voorrang, wie, max_ms, verzoeken: [{ pad, kost }] } }.
// Alleen GET's op vaste paden van Davids eigen postvak; pad '' = alleen meetellen en zo nodig wachten (de vrager haalt zelf op).
// Uit: één item per verzoek, in volgorde: het antwoord van Google, of { error: { message, status, reden, druk, wacht_s } }.
const g = ($input.first().json || {}).gm || {};
const MAG = /^(messages|threads|labels|settings\/filters)(\/[A-Za-z0-9_-]{1,64})?(\?[^\s#]{1,16000})?$/;
const verzoeken = (Array.isArray(g.verzoeken) ? g.verzoeken : []).map(v => ({ pad: String((v || {}).pad || ''), kost: Math.min(2500, Math.max(1, Math.round(Number((v || {}).kost) || 1))) }));
if (!['prive', 'doktersmaten'].includes(g.postvak) || !['luik', 'vast'].includes(g.deel)) throw new Error('Gmail-haal: onbekend postvak of deel');
if (new Set(verzoeken.map(v => !v.pad)).size > 1) throw new Error('Gmail-haal: tellen en halen niet door elkaar');
if (!verzoeken.length || verzoeken.length > 260 || verzoeken.some(v => v.pad && !MAG.test(v.pad))) throw new Error('Gmail-haal: ongeldig verzoek');
const max_ms = Math.min(180000, Math.max(0, Number.isFinite(Number(g.max_ms)) ? Number(g.max_ms) : 75000));
return [{ json: { postvak: g.postvak, deel: g.deel, voorrang: g.voorrang === true, wie: String(g.wie || '').replace(/[^a-z_ -]/gi, '').slice(0, 40), max_ms, start: Date.now(),
  verzoeken, open: verzoeken.map((v, i) => i), pog: {}, klaar: {}, mis: {}, geweigerd: 0, weigering: '', pauze_ms: 0 } }];
