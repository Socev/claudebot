'use strict';
/*
 * gmail-lijst.js — wat staat er in de regel boven de inbox in Gmail? (wv5065, het Socev-lint stap 2; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 2;
 * David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen".)
 *
 * Per postvak een paar lijstjes met de mails erachter; elk getal is precies het aantal regels in zijn lijstje, een leeg lijstje gaat niet mee (een nul staat er dus nooit).
 *   wacht    Wacht op jou: wat voor David is, nog in de inbox staat en nog niet beantwoord is. Privé uit MailMans zaken (laag jij, inbox ja; stand van de laatste ronde, elk kwartier);
 *            Doktersmaten kent geen zaken, dus rechtstreeks de inbox in Gmail en daarvan wat iets vraagt (Jev-score of het label ACTIE_DS/TODO), zonder de facturen.
 *   concept  Concepten: concepten van Socev die nu echt in Gmail staan (map Concepten, naast het conceptregister). Verstuurd of weggegooid = weg uit het lijstje.
 *   teken    Te tekenen: alleen privé en alleen waar de pod zeker weet waar de handtekening komt (mail-voorstel.js).
 *   fac      Facturen (Doktersmaten): alleen het aantal; de lijst zelf is de ronde (gmail-ronde.js).
 * Alleen lezen. Elke regel heeft één handeling: teken | antwoord | todo | open. Gmail zelf vragen duurt seconden: het laatste antwoord blijft staan en wordt op de achtergrond ververst;
 * alleen de eerste keer wacht stand() daar kort op. Mislukt dat, dan blijft het vorige staan; is er nog niets, dan ontbreekt dat lijstje en zegt laadt dat het nog komt: nooit een verzonnen nul.
 *
 * io = { zaken(pv) → [{ draad, gmail_id, wie, wat, laatste, reden, actie, beantwoord }] (privé: al gefilterd op jij + inbox), inbox(pv) → Promise<[{ draad, labels }]> (Doktersmaten),
 *   zaak(pv, draad) → zelfde vorm of null, factuur(draad) → bool, concepten(pv) → Promise<[{ id, draad, aan, onderwerp, datum }]>, register() → Map draad → { wie, aan, onderwerp },
 *   voorstel(pv, draad, gmail_id) → { id, status, soort, zin } | null, gedrukt(pv) → { bezig: Map draad → soort, voorstel: Set voorstel-id }, kop(pv, gmail_id) → Promise<{ wie, wat }>,
 *   ronde() → { n, wacht: { n, stuur_na, ids } | null } | null, fout(soort, e) }
 */
const VERS_MS = 90000, EERST_MS = 2500, TOON_MAX = 30, KOP_TEGELIJK = 6, KOP_WEER_MS = 600000, ACTIE_MIN = 0.6;
const VLAGGEN = ['ACTIE_DS', 'TODO', 'TODO (MailMan)'];
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// "Marja Visser <marja@…>" of "marja@…" → de naam, anders wat er voor de @ staat
function naamUit(van) { const s = String(van || ''), m = /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(s), a = (m ? m[2] : s).split(',')[0].trim(); return kort((m && m[1]) || a.split('@')[0] || '', 60); }
// Welke ene handeling past bij deze mail? v = het voorstel (mail-voorstel.js) of null
function daad(z, v) {
  if (z.reden === 'slotje') return 'open';   // zit achter een code of het stuk is niet te lezen: alleen openen
  if (v && v.status === 'klaar') return { teken: 'teken', taak: 'todo', antwoord: 'antwoord', invullen: 'antwoord' }[v.soort] || 'open';
  if (v && v.status === 'geen') return 'open';
  return z.reden === 'vraagt_actie' || z.actie >= ACTIE_MIN ? 'antwoord' : 'open';
}

function maak(io) {
  const nu = io.nu || Date.now, bewaard = new Map(), koppen = new Map();
  let kopLoopt = 0;
  function ververs(pv) {
    let c = bewaard.get(pv);
    if (!c) { c = { t: 0, concepten: null, inbox: null, loopt: null }; bewaard.set(pv, c); }
    if (c.loopt || nu() - c.t < VERS_MS) return c;
    const t0 = nu(), pak = function (naam, f) { return Promise.resolve().then(f).then(function (l) { if (Array.isArray(l)) { c[naam] = l; c[naam + '_t'] = t0; } else throw new Error('geen lijst'); }).catch(function (e) { io.fout('gmail-lijst', e); }); };
    c.loopt = Promise.all([pak('concepten', function () { return io.concepten(pv); }), pv === 'doktersmaten' ? pak('inbox', function () { return io.inbox(pv); }) : null])
      .then(function () { c.t = nu(); c.loopt = null; });
    return c;
  }
  function kop(pv, z) {   // MailMan wist namen na 14 dagen: dan staat er eerst de datum en haalt de pod de kop erbij
    const k = pv + ' ' + z.gmail_id, c = koppen.get(k);
    if (c && c.wie != null) return c;
    if (z.gmail_id && kopLoopt < KOP_TEGELIJK && (!c || nu() - c.t > KOP_WEER_MS)) {
      if (koppen.size > 500) koppen.clear();
      koppen.set(k, { t: nu(), wie: null }); kopLoopt++;
      Promise.resolve().then(function () { return io.kop(pv, z.gmail_id); }).then(function (u) { if (u && (u.wie || u.wat)) koppen.set(k, { t: nu(), wie: kort(u.wie, 60), wat: kort(u.wat, 160) }); }).catch(function (e) { io.fout('gmail-lijst', e); }).finally(function () { kopLoopt--; });
    }
    return null;
  }
  const beantwoord = function (z) { return !!z.beantwoord && !!z.laatste && z.beantwoord >= z.laatste; };
  function wachtVan(pv, c) {
    if (pv === 'prive') return io.zaken(pv);
    if (!c.inbox) return null;
    const vlag = new Map();
    for (const m of c.inbox) vlag.set(m.draad, vlag.get(m.draad) || (m.labels || []).some(function (l) { return VLAGGEN.includes(l); }));
    return Array.from(vlag.keys()).map(function (d) { const z = io.zaak(pv, d); return z && (vlag.get(d) || z.actie >= ACTIE_MIN) && !io.factuur(d) ? z : null; }).filter(Boolean);
  }
  async function stand(pv) {
    const c = ververs(pv);
    if (c.loopt && !c.concepten) await Promise.race([c.loopt, new Promise(function (k) { const t = setTimeout(k, EERST_MS); if (t.unref) t.unref(); })]);
    const druk = io.gedrukt(pv), reg = io.register(), uit = [];
    let r = null;
    if (pv === 'doktersmaten') try { r = io.ronde(); } catch (e) { io.fout('gmail-lijst', e); }
    if (r && r.n) uit.push({ k: 'fac', n: r.n });
    const con = c.concepten && c.concepten.filter(function (x) { return reg.has(x.draad); }), inConcept = new Set((con || []).map(function (x) { return x.draad; }));
    let w = null;
    try { w = wachtVan(pv, c); } catch (e) { io.fout('gmail-lijst', e); }
    const rij = function (z) {
      let v = null; try { v = io.voorstel(pv, z.draad, z.gmail_id); } catch (e) { io.fout('gmail-lijst', e); }
      if (v && v.status === 'klaar' && druk.voorstel.has(v.id)) v = null;
      const vr = druk.vraagt && druk.vraagt.get(z.draad);   // wv5083: het concept wacht op één antwoord; dat geef je in de mail
      const k = z.wie || z.wat ? null : kop(pv, z);
      return { draad: z.draad, wie: kort(z.wie || (k && k.wie) || '', 60), wat: kort(z.wat || (k && k.wat) || '', 160), datum: z.laatste || null, zin: vr ? 'Vraag: ' + vr : v && v.status === 'klaar' ? v.zin : null, doe: vr ? 'open' : daad(z, v), bezig: druk.bezig.has(z.draad) };
    };
    const wl = (w || []).filter(function (z) { return !beantwoord(z) && !inConcept.has(z.draad); }).sort(function (a, b) { return String(b.laatste).localeCompare(String(a.laatste)); }).map(rij);
    const zet = function (k, l) { if (l.length) uit.push({ k: k, n: l.length, l: l.slice(0, TOON_MAX) }); };
    zet('wacht', wl);
    zet('concept', (con || []).slice().sort(function (a, b) { return String(b.datum).localeCompare(String(a.datum)); }).map(function (x) {
      const g = reg.get(x.draad) || {}, ant = /^\s*(re|antw|aw|fwd?|doorst)\s*:/i.test(x.onderwerp || '');
      return { draad: x.draad, id: x.id, wie: kort(g.wie || naamUit(x.aan || g.aan), 60), wat: kort(x.onderwerp || g.onderwerp, 160), datum: x.datum || null, doe: ant ? 'open' : 'concept' };   // een antwoord staat in zijn gesprek; een nieuwe mail alleen in de map Concepten
    }));
    if (pv === 'prive') zet('teken', wl.filter(function (x) { return x.doe === 'teken'; }));
    return { lijsten: uit, laadt: !c.concepten || (pv === 'doktersmaten' && !c.inbox) || wl.some(function (x) { return !x.wie && !x.wat; }), bezig: druk.bezig.size, exact: r && r.wacht || null };
  }
  // wv5071 (Socev deed): staat er in dit gesprek nu nog een concept? Alleen als er ruim na `na` in Gmail gekeken is, anders null (niet bekend); er wordt hier niets opgevraagd.
  function conceptNog(pv, draad, na) { const c = bewaard.get(pv); return c && c.concepten && c.concepten_t > Date.parse(na) + 300000 ? c.concepten.some(function (x) { return x.draad === draad; }) : null; }
  function vergeet(pv) { const c = bewaard.get(pv); if (c) c.t = 0; }   // na een druk: de volgende vraag kijkt opnieuw in Gmail
  return { stand, vergeet, conceptNog };
}
module.exports = { maak, daad, naamUit, ACTIE_MIN };
