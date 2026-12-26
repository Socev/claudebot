'use strict';
/*
 * snel-zoek.js — de vindplaatsen voor de middenweg van het snelle antwoord (wv5214, 26-12-2026; snel-midden.js). Zoekt tegelijk, alleen lezen, binnen ± 1 s (een trage bron telt na 2 s niet meer mee):
 *   Brain op woord (zoek-snel.js grep en tekstindex) en op betekenis (vaultzoek), mensen (snel-mensen.js), agenda, en eerdere antwoorden in de gesprekken.
 * Elke bron mag wegvallen (dan zonder); blijft er niets over, dan is er geen middenweg. Uit: [{ naam, datum, tekst, pad }], hooguit MAX_TEKST tekens.
 */
const M = require('./snel-mensen.js');
const MAX_TEKST = 13000, BRON_MS = 2000, EERDER_DAGEN = 45;
const LEEG = new Set(('wat wie wanneer waar hoe hoeveel welke welk hoelang het een van voor mijn onze ons die dat deze dit zijn hebben heeft heb wordt worden nog ook alweer weer eigenlijk precies tegenwoordig nieuwe nieuw met naar over bij uit aan ' +
  'op in de er is was wil kun kan je jij ik we wij me mij vertellen zeggen weet staat gebruiken gebruikt allemaal alle nummer datum adres link naam laat sinds tot vanaf maandag dinsdag woensdag donderdag vrijdag zaterdag zondag').split(' '));
// Woorden om op te zoeken: zonder vulwoorden, en van een meervoud de stam ("gespreksopnames" staat op de pagina als "gespreksopname").
const stam = (w) => (w.length > 7 ? w.replace(/(?:en|s|n)$/, '') : w);
const kern = (v) => Array.from(new Set(M.woorden(v.replace(/\bm2\b/gi, 'm²')).concat(/\bm2\b/i.test(v) ? ['oppervlak'] : []).filter((w) => (w.length > 2 || /\d/.test(w)) && !LEEG.has(w)).map(stam)));
const metGrens = (p, ms) => new Promise((k) => { const t = setTimeout(() => k(null), ms); Promise.resolve().then(p).then((x) => { clearTimeout(t); k(x); }, () => { clearTimeout(t); k(null); }); });
const kort = (s, n) => { const t = String(s || '').replace(/[ \t]+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + ' …' : t; };

// Wat voor gegeven vraagt hij? Regels die er zo uitzien wegen mee binnen een pagina ("adres" → een postcode, "link" → http).
const GEVEN = [[/\b(?:adres|woont|waar zit|plek|locatie)\b/, /\badres|\b[1-9]\d{3} ?[a-z]{2}\b|\bwoont\b/], [/\b(?:nummer|telefoon\w*|bellen|mobiel)\b/, /\b0\d{2,3}[ -]?\d{3}|\b06\b|\+31|nummer|telefoon/], [/\b(?:link|site|website|url)\b/, /https?:|\bwww\./],
  [/\b(?:wanneer|datum|data|jarig|oud|geboren|tot wanneer|sinds)\b/, /\b\d{1,2}-\d{1,2}(?:-\d{2,4})?\b|\b(?:19|20)\d\d\b|geboren/], [/\b(?:hoe laat|open|begint)\b/, /\b\d{1,2}[:.]\d{2}\b/], [/\b(?:tarief|prijs|premie|kost\w*|bedrag|hoeveel)\b/, /€|\beuro\b|\b\d+[.,]\d{2}\b|m²/]];
function maak(d) {
  // Eén stuk per pagina: "### pad (kop)\nnr: tekst" uit zoek-snel.js uit elkaar halen.
  const stukken = (tekst) => String(tekst || '').split(/\n(?=### )/).map((b) => { const m = /^### (.+?\.md)(?: \(([\s\S]*?)\))?\n([\s\S]*)$/.exec(b.trim()); return m ? { pad: m[1], naam: m[1].split('/').pop().replace(/\.md$/, ''), tekst: m[3].replace(/^\d+: ?/gm, '') } : null; }).filter(Boolean);
  async function woord(v) {
    const g = d.zoekSnel.groepen(v), r = await d.zoekSnel.grep(g); return stukken(d.zoekSnel.context(g, r.regels, r).tekst);
  }
  async function index(v) {
    const r = await d.zoekSnel.indexZoek(v); if (!r || r.stand !== 'ok' || !d.zoekSnel.context2) return []; return stukken(d.zoekSnel.context2(r.j, r.gebouwd).tekst);
  }
  async function betekenis(v) {
    const r = await d.betekenis(v); return ((r && r.rijen) || []).filter((x) => !/^(?:01_Ontwikkeling|00_Systeem\/(?:Meldingen|Werklessen))/.test(x.pad)).slice(0, 8).map((x) => ({ pad: x.pad, naam: String(x.pad).split('/').pop().replace(/\.md$/, ''), tekst: (x.kop ? x.kop + ': ' : '') + kort(x.tekst, 900) }));
  }
  async function mensen(v) {
    const l = await d.mensen(), uit = [], gezien = new Set();
    kern(v).forEach((w) => { const z = M.zoek(l.lijst, [w]); if (!z.heel) return; z.alle.slice(0, 4).forEach((p) => { if (gezien.has(p)) return; gezien.add(p); uit.push(p); }); });
    if (!uit.length) return [];
    return [{ naam: 'Personeel (Nmbrs) en contacten', datum: 'stand ' + l.op.nmbrs, tekst: uit.slice(0, 10).map((p) => '- ' + p.naam + (p.oms ? ' (' + p.oms + ')' : '') + [[p.adres.length && p.adres[0].bron[0] === 'Contacten' ? 'adres in Contacten (zonder datum, kan oud zijn)' : 'woont', p.adres], ['werkadres', p.werkadres], ['telefoon', p.tel], ['mail', p.mail]].filter((x) => x[1].length).map((x) => '; ' + x[0] + ' ' + x[1].slice(0, 3).map((y) => y.w).join(' of ')).join('') + (p.geb ? '; geboren ' + p.geb.split('-').reverse().join('-') : '')).join('\n') }];
  }
  async function agenda(v) {
    const w = kern(v).filter((x) => x.length > 3); if (!w.length) return [];
    const dag = d.vandaag(), plus = (n) => new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10), a = await d.agenda(plus(-45), plus(300));
    const l = (a || []).filter((x) => x && x.titel && x.soort !== 'ophaaldag' && !/^NIET GESEIND/.test(x.titel) && w.some((q) => M.woorden(x.titel).some((y) => y.indexOf(q) === 0))).slice(0, 12);
    const klok = (t) => new Date(t).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
    return l.length ? [{ naam: 'Agenda en deadlines', tekst: l.map((x) => '- ' + String(x.begin_datum).split('-').reverse().join('-') + (x.eind_datum && x.eind_datum !== x.begin_datum ? ' t/m ' + String(x.eind_datum).split('-').reverse().join('-') : '') + (!x.hele_dag && x.begin_tijd ? ' ' + klok(x.begin_tijd) : '') + ' ' + kort(x.titel, 200) + (x.locatie ? ' (plek: ' + kort(x.locatie, 80) + ')' : '')).join('\n') }] : [];
  }
  // Wat Socev hier de afgelopen weken al uitzocht. Een zeldzaam woord weegt zwaar, een gewoon woord bijna niet.
  async function eerder(v) {
    const w = kern(v); if (!w.length || !d.eerder) return [];
    const grens = Date.now() - EERDER_DAGEN * 86400000, l = (await d.eerder(v)).filter((x) => x && x.antwoord && x.tekst && x.ok !== false && !x.snel && x.soort !== 'zoek' && x.soort !== 'knop' && Date.parse(x.t) > grens && String(x.antwoord).length > 20);
    const zak = l.map((x) => new Set(M.woorden(x.tekst + ' ' + String(x.antwoord).slice(0, 1500)))), df = new Map(w.map((q) => [q, zak.filter((s) => s.has(q)).length]));
    const score = l.map((x, i) => ({ x, s: w.reduce((a, q) => a + (zak[i].has(q) ? Math.log(1 + l.length / (1 + df.get(q))) : 0), 0), n: w.filter((q) => zak[i].has(q)).length }));
    return score.filter((y) => y.n >= Math.min(2, w.length)).sort((a, b) => b.s - a.s || (a.x.t < b.x.t ? 1 : -1)).slice(0, 3).map((y) => ({ naam: 'Eerder antwoord van Socev', zacht: true, datum: String(y.x.t).slice(0, 10).split('-').reverse().join('-'), tekst: 'Vraag: ' + kort(y.x.tekst, 300) + '\nAntwoord: ' + kort(y.x.antwoord, 900) }));
  }
  // De beste (hooguit twee) stukjes van een pagina: regels met de meeste vraagwoorden, met de kop erboven en twee regels eromheen.
  function vensters(tekst, w, zwaar, vraag) {
    const vn = M.norm(vraag), geef = GEVEN.filter((g) => g[0].test(vn)).map((g) => g[1]);
    const l = tekst.split('\n'); let begin = 0; if (l[0] === '---') { const e = l.indexOf('---', 1); if (e > 0) begin = e + 1; }
    const kop = []; let k = ''; const punt = l.map((r, i) => { if (/^#{1,6} /.test(r)) k = r.replace(/^#+ /, ''); kop[i] = k; if (i < begin || !r.trim()) return 0; const t = M.norm(r), h = M.norm(k); return w.reduce((a, q) => a + (t.indexOf(q) >= 0 ? zwaar(q) : h.indexOf(q) >= 0 ? zwaar(q) * 0.4 : 0), 0) + (geef.some((g) => g.test(t)) ? 7 : 0); });
    const som = punt.map((x, i) => (x ? x + 0.35 * ((punt[i - 1] || 0) + (punt[i + 1] || 0)) : 0)), uit = [], bezet = new Set();
    som.map((x, i) => [x, i]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).forEach((x) => { if (uit.length >= 3 || bezet.has(x[1])) return; const a = Math.max(begin, x[1] - 2), b = Math.min(l.length - 1, x[1] + 3); for (let i = a; i <= b; i++) bezet.add(i); uit.push((kop[x[1]] ? kop[x[1]] + '\n' : '') + l.slice(a, b + 1).filter((r) => r.trim()).map((r) => kort(r, 420)).join('\n')); });
    return uit;
  }
  async function zoek(v) {
    const r = await Promise.all([mensen, agenda, eerder, woord, index, betekenis].map((f) => metGrens(() => f(v), BRON_MS)));
    const uit = [], gezien = new Map(); let n = 0;
    const neem = (b, max) => { if (!b || !b.tekst) return; const t = kort(b.tekst, max); if (b.pad) { const al = gezien.get(b.pad) || ''; if (al.indexOf(t.slice(0, 120)) >= 0) return; gezien.set(b.pad, al + t); } if (n + t.length > MAX_TEKST) return; n += t.length; uit.push({ naam: b.naam, datum: b.datum || (b.pad && d.datum ? d.datum(b.pad) : null), tekst: t, pad: b.pad || null, zacht: b.zacht || undefined }); };
    [0, 1, 2].forEach((i) => (r[i] || []).forEach((b) => neem(b, 2500)));
    // Brain: eerst de pagina's die de meeste (en langste, dus zeldzaamste) woorden van de vraag dragen, en daarvan de regels waar ze bij elkaar staan;
    // een stuk begint anders met kopregels en mist net de ene regel waar het antwoord staat (gemeten: 5 van de 9 missers).
    const w = kern(v), zwaar = (q) => Math.min(q.length, 9), pads = new Map(), telt = (t) => w.reduce((a, q) => a + (t.indexOf(q) >= 0 ? zwaar(q) : 0), 0);
    [r[3], r[4], r[5]].forEach((l, j) => (l || []).forEach((x, i) => { if (!x || !x.pad) return; const nt = M.norm(x.naam), sc = telt(nt) * 1.5 + telt(M.norm(x.tekst)) + (j === 2 ? 5 : 0) - i * 0.4 - (/^30_Conversaties|\/Conversaties\/|\/Bronnen\//.test(x.pad) ? 9 : 0), al = pads.get(x.pad); if (!al || al.s < sc) pads.set(x.pad, { s: sc + (al ? 3 : 0), b: x, extra: j === 2 ? x : al && al.extra }); else { al.s += 3; if (j === 2) al.extra = x; } }));
    const rang = Array.from(pads.values()).sort((x, y) => y.s - x.s).slice(0, 12);
    for (const p of rang) {
      let t = null; try { t = d.lees ? await d.lees(p.b.pad) : null; } catch (e) { t = null; }
      const v0 = t ? vensters(t, w, zwaar, v) : []; v0.forEach((x) => neem({ pad: p.b.pad, naam: p.b.naam, tekst: x }, 900));
      if (!v0.length || p.extra || r[3] && r[3].indexOf(p.b) >= 0) neem({ pad: p.b.pad, naam: p.b.naam, tekst: (p.extra || p.b).tekst }, 900);
    }
    return uit;
  }
  return { zoek };
}
module.exports = { maak, kern };
