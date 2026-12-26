'use strict';
/**
 * promedico-memo.js — het rooster uit de agenda van de assistentes (wv5172, David 26-12-2026: "beste klopt nog de memo boven de agenda in Promedico", en: "Het staat op 2 plekken, wisselend").
 *
 * WAT. De extensie stuurt per dag hooguit twee teksten: de memo boven de agenda en de grijze en paarse blokken aan het begin van de dag (tot 08:30, zonder patiënt; wv5196, tot 1.1.0
 * alleen het eerste blok). Andere blokken, tijden of omschrijvingen uit die agenda komen niet binnen. Zelfde webhook, zelfde geheim, zelfde ontvanger als promedico-agenda@1 (promedico-agenda.js doet geheim, grootte en json; dat contract verandert niet).
 *   promedico-memo@1   { schema, extensie, gezien_op, agenda, periode_van, periode_tot, dagen: [{ datum, memo?, blok? }] }   null = gezien en leeg (wist de vorige), veld ontbreekt = niet gezien (vorige blijft)
 *   promedico-opbouw@1 { schema, extensie, gezien_op, reden, agendas, regels }   de opbouw van een scherm dat de extensie niet begreep: soort vak, kleur, tijd, lengte; letters zijn x
 * WAAR. memo.json (0600) naast staat.json: { versie, dagen: { datum: { 'a:<agenda>': { memo: { tekst, gezien_ms, sinds_ms }, blok: {…} } } } }. Per agenda apart: er zijn er twee met die naam in de keuzelijst (gemeten 15-11), en een lege tweede mag de eerste niet wissen. sinds_ms = sinds wanneer de tekst er zo staat (sinds_per: per blok, als het er meer zijn). Geen vaultpagina. Een taalmodel leest memo.json niet;
 *   wie-werkt.js haalt er in code alleen { id, dagdeel } uit. opbouw.json = de laatste tien schermen, wel te lezen (er staat geen agendatekst in).
 * PATIËNTCONTROLE per regel (keurTekst van promedico-agenda.js). Valt een regel af, dan komt er "…" voor in de plaats: leesMemo weet dan dat er iets ontbreekt en haalt niemand weg.
 */
const SCHEMA = 'promedico-memo@1', OPBOUW = 'promedico-opbouw@1', MAX_DAGEN = 7, MAX_MEMO = 1001, MAX_REGELS = 150, MAX_OPBOUW = 10, WEG = '…';
const VELDEN = ['memo', 'blok'], eigen = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// "8.30-12.00" lijkt voor de patiëntcontrole op een datum; een tijdvak (begin vóór eind) telt daarvoor niet mee. "06" blijft staan (telefoonnummer).
const VAK = /(?<![\d.:-])([01]?\d|2[0-3])[.:]([0-5]\d)\s*(?:-|–|tot|t\/m|en)\s*([01]?\d|2[0-3])(?:[.:]([0-5]\d))?(?!\d|[.:-]\d)/g;
const zonderTijdvak = (t) => t.replace(VAK, (alles, a, b, c, d) => (a !== '06' && Number(a) * 60 + Number(b) < Number(c) * 60 + Number(d || 0) ? ' ' : alles));

// H = de helpers van promedico-agenda.js (vormFout, sleutels, isObj, datumMs, isoMs, versie, keurTekst, schoonTekst)
module.exports = function maak(H) {
  function kop(s, nuMs) {
    if (typeof s.extensie !== 'string' || !H.versie.test(s.extensie)) throw H.vormFout('extensie geen versie');
    const g = H.isoMs(s.gezien_op);
    if (isNaN(g)) throw H.vormFout('gezien_op geen ISO-tijd met offset');
    if (g > nuMs + 15 * 60000) { const e = H.vormFout('gezien_op ligt in de toekomst (klok)'); e.klok = true; throw e; }
    if (g < nuMs - 7 * 86400000) throw H.vormFout('gezien_op te oud');
    return g;
  }
  const lengte = (t) => [...t].length;
  function toetsMemo(s, nuMs) {   // → gezien_ms; werpt een vormfout zonder waarden
    H.sleutels(s, ['schema', 'extensie', 'gezien_op', 'agenda', 'periode_van', 'periode_tot', 'dagen'], [], 'de memo');
    if (typeof s.agenda !== 'string' || !s.agenda.trim() || lengte(s.agenda) > 60) throw H.vormFout('agenda ongeldig');
    const g = kop(s, nuMs), pv = H.datumMs(s.periode_van), pt = H.datumMs(s.periode_tot), gezien = new Set();
    if (isNaN(pv) || isNaN(pt)) throw H.vormFout('periode geen JJJJ-MM-DD');
    if (pt < pv || (pt - pv) / 86400000 > MAX_DAGEN - 1) throw H.vormFout('periode ongeldig');
    if (!Array.isArray(s.dagen) || !s.dagen.length || s.dagen.length > MAX_DAGEN) throw H.vormFout('dagen: 1 t/m ' + MAX_DAGEN);
    s.dagen.forEach((d, i) => {
      const w = 'dagen[' + i + ']';
      if (!H.isObj(d)) throw H.vormFout(w + ' geen object');
      H.sleutels(d, ['datum'], VELDEN, w);
      const dm = H.datumMs(d.datum);
      if (isNaN(dm) || dm < pv || dm > pt || gezien.has(d.datum)) throw H.vormFout('datum ongeldig, dubbel of buiten de periode in ' + w);
      gezien.add(d.datum);
      if (!VELDEN.some((v) => eigen(d, v))) throw H.vormFout('geen memo of blok in ' + w);
      VELDEN.forEach((v) => { if (eigen(d, v) && d[v] !== null && (typeof d[v] !== 'string' || lengte(d[v]) > MAX_MEMO)) throw H.vormFout(v + ' geen tekst tot ' + MAX_MEMO + ' tekens in ' + w); });
    });
    return g;
  }
  function toetsOpbouw(s, nuMs) {
    H.sleutels(s, ['schema', 'extensie', 'gezien_op', 'reden', 'agendas', 'regels'], [], 'de opbouw');
    const g = kop(s, nuMs), kort = (x, n) => typeof x === 'string' && lengte(x) <= n;
    if (!kort(s.reden, 120)) throw H.vormFout('reden ongeldig');
    if (!Array.isArray(s.agendas) || s.agendas.length > 20 || !s.agendas.every((x) => kort(x, 60))) throw H.vormFout('agendas ongeldig');
    if (!Array.isArray(s.regels) || s.regels.length > MAX_REGELS || !s.regels.every((x) => kort(x, 200) && /^[ -~]*$/.test(x) && (/ tekst=(.*)$/.exec(x) || ['', ''])[1].replace(/[Xx9]/g, '').search(/[A-Za-z0-9]/) < 0)) throw H.vormFout('regels ongeldig');   // na "tekst=" staan alleen x en 9
    return g;
  }
  // → { tekst: string|null, weg: aantal afgevallen regels }
  // blok = alle grijze en paarse blokken aan het begin van de dag (extensie 1.2.0), met een lege regel ertussen; die lege regel blijft staan, wie-werkt.js leest elk blok apart.
  function keurMemo(ruw, poort, blokken) {
    if (ruw === null) return { tekst: null, weg: 0 };
    if (blokken) { const k = String(ruw).split(/\n[ \t]*\n/).map((t) => keurMemo(t, poort)); return { tekst: k.map((x) => x.tekst).filter(Boolean).join('\n\n') || null, weg: k.reduce((n, x) => n + x.weg, 0) }; }
    let weg = 0;
    const uit = String(ruw).split(/[\r\n\v\f\u0085\u2028\u2029]+/).map((r) => {
      const t = H.schoonTekst(r); if (!t || /^\.{3}$/.test(t)) return t ? WEG : '';
      if (H.keurTekst(zonderTijdvak(t), poort).weg) { weg++; return WEG; }
      return t.replace(/\.{3}$/, WEG);
    }).filter(Boolean);
    return { tekst: uit.length ? uit.join('\n') : null, weg };
  }
  const leeg = () => ({ versie: 1, dagen: {} });
  const goed = (s) => H.isObj(s) && s.versie === 1 && H.isObj(s.dagen);
  // Per dag en per veld telt alleen een strikt latere blik. Muteert staat.
  function verwerkMemo(staat, s, gezienMs, nuMs, poort) {
    let nieuw = 0, gelijk = 0, velden = 0, weg = 0;
    const sleutel = 'a:' + H.schoonTekst(s.agenda).toLowerCase();
    s.dagen.forEach((d) => VELDEN.forEach((v) => {
      if (!eigen(d, v)) return;
      velden++;
      const dag = eigen(staat.dagen, d.datum) ? staat.dagen[d.datum] : {}, plek = eigen(dag, sleutel) ? dag[sleutel] : {}, oud = plek[v];
      if (oud && gezienMs <= oud.gezien_ms) { if (gezienMs === oud.gezien_ms) gelijk++; return; }
      const k = keurMemo(d[v], poort, v === 'blok'); weg += k.weg; nieuw++;
      plek[v] = { tekst: k.tekst, gezien_ms: gezienMs, sinds_ms: oud && oud.tekst === k.tekst ? oud.sinds_ms : gezienMs };
      // Elk blok zijn eigen sinds: "Holter 1 weg" dat verandert maakt het lijstje ernaast niet nieuwer dan een latere wijziging in Aurore.
      if (v === 'blok' && k.tekst) {
        const was = new Map(oud && oud.tekst ? oud.tekst.split('\n\n').map((t, i) => [t, oud.sinds_per ? oud.sinds_per[i] : oud.sinds_ms]) : []), per = k.tekst.split('\n\n').map((t) => (was.has(t) ? was.get(t) : gezienMs));
        if (per.length > 1) plek[v].sinds_per = per; else plek[v].sinds_ms = per[0];
      }
      dag[sleutel] = plek; staat.dagen[d.datum] = dag;
    }));
    Object.keys(staat.dagen).forEach((d) => { if (H.datumMs(d) < nuMs - 60 * 86400000) delete staat.dagen[d]; });
    return { uitkomst: nieuw ? 'verwerkt' : gelijk === velden ? 'dubbel' : 'ouder', dagen: s.dagen.length, weggelaten: weg };
  }
  function opbouwErbij(lijst, s, gezienMs) {
    const agendas = s.agendas.map((x) => H.schoonTekst(x)).filter((x) => x && !/\d{3}|\(\s*\p{L}\s*\)/u.test(x));
    return [{ gezien_ms: gezienMs, extensie: s.extensie, reden: H.schoonTekst(s.reden), agendas, regels: s.regels }].concat(Array.isArray(lijst) ? lijst : []).slice(0, MAX_OPBOUW);
  }
  return { toetsMemo, toetsOpbouw, keurMemo, verwerkMemo, opbouwErbij, leeg, goed };
};
// Voor wie-werkt.js: de teksten die er die dag staan. Is de assistente-agenda voor die dag kort geleden gezien (maxMs), dan telt alleen die (ook als hij leeg was); anders null en mag de dagnotitie uit Davids eigen agenda.
module.exports.bronnen = function (memo, dag, nuMs, maxMs) {
  const d = memo && memo.versie === 1 && memo.dagen && eigen(memo.dagen, dag) ? memo.dagen[dag] : null;
  const vers = d && Object.values(d).some((p) => VELDEN.some((v) => p[v] && nuMs - p[v].gezien_ms <= maxMs));
  return vers ? Object.values(d).flatMap((p) => VELDEN.filter((v) => p[v] && typeof p[v].tekst === 'string' && Number.isFinite(p[v].gezien_ms)).map((v) => ({ plek: v, tekst: p[v].tekst, gezien_ms: p[v].gezien_ms, sinds_ms: p[v].sinds_ms, ...(p[v].sinds_per ? { sinds_per: p[v].sinds_per } : {}) }))) : null;
};
Object.assign(module.exports, { SCHEMA, OPBOUW, zonderTijdvak });
