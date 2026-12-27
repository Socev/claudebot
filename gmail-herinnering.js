'use strict';
/*
 * gmail-herinnering.js — een leverancier herinnert aan een factuur: is die betaald? (wv5184, Socev in Gmail 0.17)
 *
 * WAAROM. Bij een herinnering is dat Davids eerste vraag. Tot 0.16 stond er alleen iets als de betaling ná de mail kwam; bij een herinnering is hij juist vaak al gedaan.
 * BEWIJS. Een factuurnummer uit het onderwerp, de mail of het stuk, in omschrijving of kenmerk van een bankregel (of als nummer in Facturen), én het bedrag of de naam klopt. Zonder nummer zegt
 * het nooit "betaald": een vast maandbedrag hoort dan net zo goed bij een andere maand. Werd het geld teruggeboekt, dan staat dat er.
 * GRENS. "Niet gevonden" is wat het is: gezocht op de rekeningen die Facturen kent, tot de laatste keer dat de bank gelezen is; allebei staan in de zin. Alleen lezen, puur, geen model.
 */
const kern = require('./facturen-kern.js');
const DAG = 86400000, TERUG_DAG = 400, STORNO_DAG = 70;
const HARD = /\b(?:betaal|betalings?)herinnering|\baanmaning|\bsommatie|\bingebrekestelling|\bopenstaande? (?:factu|nota|post|bedrag|saldo)|\bbetalingsachterstand|\bpayment reminder|\boverdue|\b(?:factuur|nota)\b.{0,60}\bnog (?:open|niet (?:is |was |werd )?(?:betaald|voldaan|ontvangen))/i;
const ZACHT = /\bherinner(?:ing|en)\b|\breminder\b/i, GELD = /\b(?:factu(?:ur|ren)|nota|invoice|betaling|betalen|voldaan|voldoen)\w*/i;
function isHerinnering(onderwerp, tekst) {
  const o = String(onderwerp || ''), t = String(tekst || '').slice(0, 2500);
  if (HARD.test(o)) return true;
  if (ZACHT.test(o)) return GELD.test(o) || (GELD.test(t) && HARD.test(t.replace(/\s+/g, ' ')));
  return HARD.test(t.replace(/\s+/g, ' ')) && /\b(?:herinner|aanmaning|reminder|nog niet (?:ontvangen|betaald|voldaan)|staat nog open|openstaan|overdue|sommatie)/i.test(t);
}
// Factuurnummers in lopende tekst: alleen vlak na factuur, nota of invoice; bewijs = gmail-ronde.js bewijsNummer (die laat 2026-0417 vallen omdat het ook een datum kan zijn; met dat streepje is het een factuurnummer)
const NR = /\b(?:factu(?:ur|ren)|invoices?|nota)(?:\s*-?\s*(?:nummers?|nr\.?|numbers?|no\.?))?\s*(?:is|met nummer)?\s*[:#]?\s*((?:[A-Z]{0,6}[-/]?\d[A-Z0-9.\-/]{3,29}(?:\s*(?:,|en|and|&)\s*)?){1,8})/gi;
function nummersIn(tekst, bewijs) {
  const uit = [];
  for (const m of String(tekst || '').matchAll(NR)) for (const s of m[1].split(/\s*(?:,|\ben\b|\band\b|&)\s*/i)) { const kaal = s.trim().replace(/[.\-/]+$/, ''), n = bewijs(kaal) || (/^20\d{2}[-/.]\d{4}$/.test(kaal) ? kern.normNummer(kaal) : null); if (n && !uit.some(function (x) { return x.n === n; })) uit.push({ n, t: kaal }); }
  return uit.slice(0, 12);
}
/*
 * d = { nummers: [{ n (genormaliseerd), t (zoals het er staat) }], bedragen: [centen], namen: [woorden van de afzender en uit de mail; bij een nummer telt zo'n woord als naam], tijd: ISO van de herinnering }, tx = bankregels (ook bij: een terugboeking),
 * facturen = [{ nummer, incl, leverancier_naam, betaalspoor, betaald_gezien_op, ingevoerd_op }], woorden(tekst) → [woorden]. → null (niets om op te zoeken) of
 * { stand: 'betaald'|'gezien' (wel een betaling, het factuurbedrag is niet bekend)|'deels'|'onderweg'|'incasso'|'teruggeboekt'|'onzeker'|'niet', per: [{ t, stand, datum, centen, aan }] }
 */
function zoek(d, tx, facturen, woorden) {
  const t0 = Date.parse(d.tijd); if (!Number.isFinite(t0)) return null;
  const naam = function (x) { const w = new Set(woorden(x)); return d.namen.some(function (n) { return w.has(n); }); }, dag = function (x) { return Date.parse(x + 'T12:00:00Z'); };
  const regels = (tx || []).filter(function (x) { return x.boekdatum && dag(x.boekdatum) >= t0 - TERUG_DAG * DAG; }).map(function (x) {
    const tekst = [x.omschrijving, x.kenmerk].filter(Boolean).join(' ');
    return { x, tekst, plat: kern.normNummer(tekst) || '', stuk: new Set(tekst.replace(/(IBAN|Kenmerk|Referentie|Omschrijving)\s*:/g, ' $& ').split(/[\s,;:/()]+/).map(kern.normNummer).filter(Boolean)) };
  });
  const terug = function (b) {   // hetzelfde bedrag kwam daarna terug van dezelfde partij: een storno
    const r = regels.find(function (y) { const dg = (dag(y.x.boekdatum) - dag(b.boekdatum)) / DAG; return y.x.bedrag_centen === -b.bedrag_centen && dg >= 0 && dg <= STORNO_DAG && ((b.tegenpartij_iban && y.x.tegenpartij_iban === b.tegenpartij_iban) || (y.x.tegenpartij_naam && y.x.tegenpartij_naam.toLowerCase() === String(b.tegenpartij_naam || '').toLowerCase())); });
    return r ? r.x.boekdatum : null;
  };
  const zonderNummer = function () { return regels.filter(function (r) { return r.x.bedrag_centen < 0 && dag(r.x.boekdatum) >= t0 - 120 * DAG && d.bedragen.includes(-r.x.bedrag_centen) && naam(r.x.tegenpartij_naam || ''); }).sort(function (p, q) { return p.x.boekdatum < q.x.boekdatum ? 1 : -1; }); };   // nieuwste vooraan
  const per = d.nummers.map(function (q) {
    const met = regels.filter(function (r) { return r.x.bedrag_centen < 0 && (r.stuk.has(q.n) || (q.n.length >= 7 && new RegExp('(?<!\\d)' + q.n + '(?!\\d)').test(r.plat))); }), k = met.filter(function (r) { return (d.bedragen.includes(-r.x.bedrag_centen) || naam(r.x.tegenpartij_naam || '')); });
    const goed = k.filter(function (r) { return !terug(r.x); });
    // Het bedrag moet kloppen, uit de mail, het stuk of Facturen: € 10 op een factuur van € 100 is niet betaald (Codex MOET). Is het bedrag nergens bekend, dan is er alleen een betaling "gezien".
    const y0 = (facturen || []).filter(function (y) { return kern.normNummer(y.nummer) === q.n && naam(y.leverancier_naam) && y.incl > 0; }), moet = d.bedragen.concat(y0.length === 1 ? [y0[0].incl] : []);
    const heel = goed.filter(function (r) { return moet.includes(-r.x.bedrag_centen); }), som = goed.reduce(function (a, r) { return a - r.x.bedrag_centen; }, 0), b = heel.length === 1 ? heel[0].x : goed.length === 1 ? goed[0].x : null;
    if (!heel.length && goed.length > 1 && moet.includes(som)) { const l = goed[goed.length - 1].x; return { t: q.t, stand: 'betaald', datum: goed.map(function (r) { return r.x.boekdatum; }).sort().pop(), centen: som, aan: l.tegenpartij_naam || null }; }   // in delen betaald
    if (b) return Object.assign({ t: q.t, stand: heel.length ? 'betaald' : moet.length ? 'onzeker' : 'gezien', datum: b.boekdatum, centen: -b.bedrag_centen, aan: b.tegenpartij_naam || null }, !heel.length && moet.length ? { ander: true } : {});
    if (goed.length > 1) return { t: q.t, stand: 'onzeker', meer: goed.length, datum: goed.map(function (r) { return r.x.boekdatum; }).sort().pop() };
    if (k.length) return { t: q.t, stand: 'teruggeboekt', datum: terug(k[k.length - 1].x), centen: -k[k.length - 1].x.bedrag_centen };
    const f = (facturen || []).filter(function (y) { return kern.normNummer(y.nummer) === q.n && (d.bedragen.includes(y.incl) || naam(y.leverancier_naam)); });
    if (f.length !== 1) {   // een regel met dit nummer zonder dat naam of bedrag klopt, of dezelfde partij en hetzelfde bedrag zonder nummer: dan is "niet gevonden" niet waar
      const w = met.length ? met[met.length - 1].x : (zonderNummer()[0] || {}).x;
      return w && !terug(w) ? { t: q.t, stand: 'onzeker', datum: w.boekdatum, centen: -w.bedrag_centen, aan: w.tegenpartij_naam || null } : { t: q.t, stand: 'niet' };
    }
    const y = f[0], c = Number.isSafeInteger(y.incl) && y.incl > 0 ? y.incl : null, s = { betaald_gezien: 'betaald', ingevoerd: 'onderweg', incasso_verwacht: 'incasso' }[y.betaalspoor];
    return s === 'betaald' && !y.betaald_gezien_op ? { t: q.t, stand: 'onzeker' } : { t: q.t, stand: s || 'niet', datum: s === 'betaald' ? String(y.betaald_gezien_op).slice(0, 10) : s === 'onderweg' && y.ingevoerd_op ? String(y.ingevoerd_op).slice(0, 10) : null, centen: c, aan: y.leverancier_naam || null };
  });
  if (per.length) {
    const n = per.filter(function (p) { return p.stand === 'betaald'; }).length, g = per.filter(function (p) { return p.stand === 'gezien'; }).length;
    return { stand: n === per.length ? 'betaald' : n + g === per.length ? 'gezien' : n ? 'deels' : per.every(function (p) { return p.stand === per[0].stand; }) ? per[0].stand : 'niet', per };
  }
  if (!d.bedragen.length || !d.namen.length) return null;   // geen nummer en geen bedrag met een naam: er valt niets te zoeken, dus ook niets te zeggen
  const b = (zonderNummer()[0] || {}).x;
  return b ? { stand: 'onzeker', per: [{ t: null, stand: 'onzeker', datum: b.boekdatum, centen: -b.bedrag_centen, aan: b.tegenpartij_naam || null }] } : { stand: 'niet', per: [] };
}
// De zin in het lint. o = { dagKort(iso), euro(centen), bank (ISO: tot wanneer de bank gelezen is), prive: null (praktijkpostvak: zakelijke rekeningen), 'ook' (zijn eigen rekeningen meegezocht) of 'niet' (die waren nu niet te lezen) }
function zin(u, o) {
  if (!u) return null;
  const p = u.per[0] || {}, dag = function (x) { return o.dagKort(x + 'T12:00:00Z'); }, bed = p.centen ? ': ' + o.euro(p.centen) : '', aan = p.aan ? ', aan ' + String(p.aan).slice(0, 60) : '', een = u.per.length < 2;
  const bank = o.bank ? ' (bank t/m ' + o.dagKort(o.bank) + ')' : '';
  if (u.stand === 'betaald') return een ? 'Betaald op ' + dag(p.datum) + bed + aan : 'Alle ' + u.per.length + ' facturen zijn betaald, de laatste op ' + dag(u.per.map(function (x) { return x.datum; }).sort().pop());
  if (u.stand === 'gezien') return een ? 'Betaling gezien op ' + dag(p.datum) + bed + aan : 'Voor alle ' + u.per.length + ' facturen is een betaling gezien';
  if (u.stand === 'deels') { const nog = u.per.filter(function (x) { return x.stand !== 'betaald'; }); return (u.per.length - nog.length) + ' van ' + u.per.length + ' facturen betaald; ' + nog.slice(0, 2).map(function (x) { return x.t; }).join(' en ') + (nog.length > 2 ? ' en meer' : '') + ' niet gevonden'; }
  if (u.stand === 'onderweg') return 'Betaling klaargezet' + (p.datum ? ' op ' + dag(p.datum) : '') + ', nog niet op de bank gezien';
  if (u.stand === 'incasso') return 'Wordt vanzelf afgeschreven, nog niet op de bank gezien';
  if (u.stand === 'teruggeboekt') return 'Betaald, maar op ' + dag(p.datum) + ' teruggeboekt' + bed;
  if (u.stand === 'onzeker') return p.ander ? 'Op ' + dag(p.datum) + ' ging ' + o.euro(p.centen) + ' weg met dit nummer; dat is niet het factuurbedrag' : p.meer ? p.meer + ' afschrijvingen met dit nummer, de laatste op ' + dag(p.datum) + '; kijk in Facturen' : p.datum ? 'Op ' + dag(p.datum) + ' ging ' + o.euro(p.centen) + ' weg' + aan + '; onzeker of dat deze is' : 'Onzeker of deze betaald is; kijk in Facturen';
  if (o.prive === 'niet') return 'Zakelijk geen betaling gevonden, privé nu niet na te gaan';
  return (een ? 'Geen betaling gevonden' : 'Geen van de ' + u.per.length + ' facturen betaald gevonden') + bank;
}
module.exports = { isHerinnering, nummersIn, zoek, zin };
