'use strict';
/*
 * gmail-lijst.js — wat staat er in de regel boven de inbox in Gmail? (wv5065, het Socev-lint stap 2; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 2;
 * David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen".)
 *
 * Per postvak een paar lijstjes met de mails erachter; elk getal is precies het aantal regels in zijn lijstje, een leeg lijstje gaat niet mee (een nul staat er dus nooit).
 *   wacht    Wacht op jou (wv5089): wat er NU in de inbox van dit postvak in Gmail staat, nog niet beantwoord is, en waar volgens het oordeel per gesprek (gmail-wacht.js) nog iets van David verwacht wordt;
 *            niet wat over een dag gaat die geweest is, wat hij met het kruisje weghaalde (tot er een nieuw bericht komt), wat al in Facturen staat of waar een concept van Socev klaarligt. Is er nog geen oordeel, dan
 *            telt de oude regel: privé MailMans laag jij, Doktersmaten de Jev-score of het label ACTIE_DS/TODO. Geeft Gmail privé even niets, dan MailMans zaken met inbox ja (bijgewerkt per kwartier).
 *   concept  Concepten: concepten van Socev die nu echt in Gmail staan (map Concepten, naast het conceptregister). Verstuurd of weggegooid = weg uit het lijstje.
 *   teken    Te tekenen: alleen privé en alleen waar de pod zeker weet waar de handtekening komt (mail-voorstel.js).
 *   fac      Facturen (Doktersmaten): alleen het aantal; de lijst zelf is de ronde (gmail-ronde.js).
 * Alleen lezen. Elke regel heeft één handeling: teken | antwoord | todo | facturen | open; nooit antwoord bij een afzender die geen antwoord leest. Gmail zelf vragen duurt seconden: het laatste antwoord
 * blijft staan en wordt op de achtergrond ververst; stand() wacht er kort op, de eerste keer en privé altijd (± 1 s), zodat een gearchiveerde mail bij de volgende vraag weg is. Mislukt dat, dan blijft het vorige staan; is er nog niets, dan ontbreekt dat lijstje en zegt laadt dat het nog komt: nooit een verzonnen nul.
 *
 * io = { zaken(pv) → [{ draad, gmail_id, wie, wat, laatste, reden, actie, beantwoord }] (privé: al gefilterd op jij + inbox), inbox(pv) → Promise<[{ draad, gmail_id (nieuwste binnengekomen bericht), van, wat, datum,
 *   labels, eigen (David of zijn praktijk schreef als laatste) }]>: de HELE inbox, één regel per gesprek, anders een fout; inboxNu(pv, draden, ms) = meld die stand aan MailMan,
 *   wacht = gmail-wacht.js (kijk, laatLezen, isWeg, hoeftNiet) of niets, inFacturen(pv, draad) → bool,
 *   zaak(pv, draad) → zelfde vorm of null, factuur(draad) → bool, concepten(pv) → Promise<[{ id, draad, aan, onderwerp, datum }]>, register() → Map draad → { wie, aan, onderwerp },
 *   voorstel(pv, draad, gmail_id) → { id, status, soort, zin } | null, gedrukt(pv) → { bezig: Map draad → soort, voorstel: Set voorstel-id }, kop(pv, gmail_id) → Promise<{ wie, wat }>,
 *   ronde() → { n, wacht: { n, stuur_na, ids } | null } | null, fout(soort, e) }
 */
const VERS_MS = { prive: 30000, doktersmaten: 50000 }, OUD_MS = 20 * 60000, EERST_MS = 2500, TOON_MAX = 30, KOP_TEGELIJK = 6, KOP_WEER_MS = 600000, ACTIE_MIN = 0.6;
const W = require('./gmail-wacht.js');
const VLAGGEN = ['ACTIE_DS', 'TODO', 'TODO (MailMan)'];
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// "Marja Visser <marja@…>" of "marja@…" → de naam, anders wat er voor de @ staat
function naamUit(van) { const s = String(van || ''), m = /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(s), a = (m ? m[2] : s).split(',')[0].trim(); return kort((m && m[1]) || a.split('@')[0] || '', 60); }
// Welke ene handeling past bij deze mail? v = het voorstel (mail-voorstel.js) of null, o = het oordeel (gmail-wacht.js) of null, pv = postvak (Naar Facturen bestaat alleen privé)
function daad(z, v, o, pv) {
  if (z.reden === 'slotje') return 'open';   // zit achter een code of het stuk is niet te lezen: alleen openen
  let d = v && v.status === 'klaar' ? { teken: 'teken', taak: 'todo', herinner: 'todo', antwoord: 'antwoord', invullen: 'antwoord', facturen: 'facturen' }[v.soort] || 'open'
    : o ? { antwoord: 'antwoord', taak: 'todo', facturen: 'facturen' }[o.handeling] || 'open'   // tekenen: de pod weet nog niet waar de handtekening komt, dus openen
    : v && v.status === 'geen' ? 'open' : z.reden === 'vraagt_actie' || z.actie >= ACTIE_MIN ? 'antwoord' : 'open';
  if (d === 'antwoord' && ((o && !o.leest) || W.leestNiet(z.van))) d = o && o.handeling === 'facturen' ? 'facturen' : 'open';
  return d === 'facturen' && pv !== 'prive' ? 'open' : d;
}

function maak(io) {
  const nu = io.nu || Date.now, bewaard = new Map(), koppen = new Map(), bezigToen = new Map();   // bezigToen: postvak → gesprekken waar Socev de vorige keer mee bezig was
  let kopLoopt = 0;
  function ververs(pv) {
    let c = bewaard.get(pv);
    if (!c) { c = { t: 0, concepten: null, inbox: null, loopt: null }; bewaard.set(pv, c); }
    if (c.loopt || nu() - c.t < (VERS_MS[pv] || 60000)) return c;
    const t0 = nu(), pak = function (naam, f) { return Promise.resolve().then(f).then(function (l) { if (Array.isArray(l)) { c[naam] = l; c[naam + '_t'] = t0; } else throw new Error('geen lijst'); }).catch(function (e) { io.fout('gmail-lijst', e); }); };
    c.loopt = Promise.all([pak('concepten', function () { return io.concepten(pv); }), pak('inbox', async function () { const l = await io.inbox(pv); if (Array.isArray(l) && io.inboxNu) try { io.inboxNu(pv, l.map(function (x) { return x.draad; }), t0); } catch (e) { io.fout('gmail-lijst', e); } return l; })])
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
  const beantwoord = function (z) { return !!z.eigen || (!!z.beantwoord && !!z.laatste && z.beantwoord >= z.laatste); };
  /*
   * De gesprekken die op David kunnen wachten, met het oordeel erbij: { l: [z met o en wacht], open: hoeveel er nog gelezen worden } of null (Gmail gaf in Doktersmaten nog niets).
   * lezen = gesprekken zonder oordeel laten lezen (op de achtergrond).
   */
  function wachtVan(pv, c, lezen, vraagt) {
    let l;
    if (c.inbox && (pv === 'doktersmaten' || nu() - c.inbox_t < OUD_MS)) {
      l = c.inbox.map(function (m) {
        const z = io.zaak(pv, m.draad) || {}, laatste = [z.laatste, m.datum].filter(Boolean).sort().pop() || null;
        const oud = pv === 'prive' ? z.laag === 'jij' : (m.labels || []).some(function (x) { return VLAGGEN.includes(x); }) || z.actie >= ACTIE_MIN;
        return { draad: m.draad, gmail_id: m.gmail_id || z.gmail_id || null, van: m.van || '', wie: naamUit(m.van) || z.wie, wat: m.wat || z.wat, laatste: laatste, reden: z.reden, actie: z.actie, eigen: m.eigen, beantwoord: z.beantwoord,
          nieuws: z.laag === 'weg' && !!z.afmeld, oud: oud };
      });
    } else if (pv === 'prive') l = io.zaken(pv).map(function (z) { return Object.assign({}, z, { oud: true }); });
    else return null;
    l = l.filter(function (z) { return !beantwoord(z) && !z.nieuws && !(pv === 'doktersmaten' && io.factuur(z.draad)) && !(io.inFacturen && io.inFacturen(pv, z.draad)); });   // een nieuwsbrief met afmeldlink die MailMan al wegzette: geen oordeel nodig
    let open = 0;
    if (io.wacht) try {
      l = l.filter(function (z) { return !z.gmail_id || !io.wacht.isWeg(pv, z.draad, z.gmail_id); });
      if (lezen) open = io.wacht.laatLezen(pv, l.filter(function (z) { return z.gmail_id; }));
      for (const z of l) z.o = z.gmail_id ? io.wacht.kijk(pv, z.draad, z.gmail_id) : null;
    } catch (e) { io.fout('gmail-lijst', e); }
    return { l: l.filter(function (z) { return vraagt && vraagt.has(z.draad) || (z.o ? z.o.wacht && !z.o.voorbij : z.oud); }), open: open };   // een open vraag van Socev wacht altijd op hem
  }
  async function stand(pv) {
    const druk = io.gedrukt(pv), klaar = Array.from(bezigToen.get(pv) || []).some(function (d) { return !druk.bezig.has(d); });   // wv5116: net klaar met een mail (het concept staat er): opnieuw in Gmail kijken, anders telt die mail nog een halve minuut mee
    bezigToen.set(pv, Array.from(druk.bezig.keys())); if (klaar) vergeet(pv);
    const c = ververs(pv);
    if (c.loopt && (!c.concepten || pv === 'prive')) await Promise.race([c.loopt, new Promise(function (k) { const t = setTimeout(k, EERST_MS); if (t.unref) t.unref(); })]);
    const reg = io.register(), uit = [];
    let r = null;
    if (pv === 'doktersmaten') try { r = io.ronde(); } catch (e) { io.fout('gmail-lijst', e); }
    if (r && r.n) uit.push({ k: 'fac', n: r.n });
    const con = c.concepten && c.concepten.filter(function (x) { return reg.has(x.draad); }), inConcept = new Set((con || []).map(function (x) { return x.draad; }));
    let w = null, open = 0;
    try { const x = wachtVan(pv, c, true, druk.vraagt); if (x) { w = x.l; open = x.open; } } catch (e) { io.fout('gmail-lijst', e); }
    const rij = function (z) {
      let v = null; try { v = io.voorstel(pv, z.draad, z.gmail_id); } catch (e) { io.fout('gmail-lijst', e); }
      if (v && v.status === 'klaar' && druk.voorstel.has(v.id)) v = null;
      const vr = druk.vraagt && druk.vraagt.get(z.draad);   // wv5083: het concept wacht op één antwoord; dat geef je in de mail
      const k = z.wie || z.wat ? null : kop(pv, z);
      return { draad: z.draad, wie: kort(z.wie || (k && k.wie) || '', 60), wat: kort(z.wat || (k && k.wat) || '', 160), datum: z.laatste || null, zin: vr ? 'Vraag: ' + vr : v && v.status === 'klaar' ? v.zin : z.o && z.o.zin || null, doe: vr ? 'open' : daad(z, v, z.o, pv), bezig: druk.bezig.has(z.draad), bericht: z.gmail_id || null };
    };
    const wl = (w || []).filter(function (z) { return !inConcept.has(z.draad); }).sort(function (a, b) { return String(b.laatste).localeCompare(String(a.laatste)); }).map(rij);
    c.rijen = wl;
    const zet = function (k, l) { if (l.length) uit.push({ k: k, n: l.length, l: l.slice(0, TOON_MAX) }); };
    zet('wacht', wl);
    zet('concept', (con || []).slice().sort(function (a, b) { return String(b.datum).localeCompare(String(a.datum)); }).map(function (x) {
      const g = reg.get(x.draad) || {}, ant = /^\s*(re|antw|aw|fwd?|doorst)\s*:/i.test(x.onderwerp || '');
      return { draad: x.draad, id: x.id, wie: kort(g.wie || naamUit(x.aan || g.aan), 60), wat: kort(x.onderwerp || g.onderwerp, 160), datum: x.datum || null, doe: ant ? 'open' : 'concept' };   // een antwoord staat in zijn gesprek; een nieuwe mail alleen in de map Concepten
    }));
    if (pv === 'prive') zet('teken', wl.filter(function (x) { return x.doe === 'teken'; }));
    return { lijsten: uit, laadt: !c.concepten || !c.inbox || open > 0 || (klaar && !!c.loopt) || wl.some(function (x) { return !x.wie && !x.wat; }), bezig: druk.bezig.size, hoeftniet: !!io.wacht, exact: r && r.wacht || null };
  }
  // wv5071 (Socev deed): staat er in dit gesprek nu nog een concept? Alleen als er ruim na `na` in Gmail gekeken is, anders null (niet bekend); er wordt hier niets opgevraagd.
  function conceptNog(pv, draad, na) { const c = bewaard.get(pv); return c && c.concepten && c.concepten_t > Date.parse(na) + 300000 ? c.concepten.some(function (x) { return x.draad === draad; }) : null; }
  // wv5132: wat het lijstje bij deze mail aanraadt, zodat de open mail hetzelfde zegt; alleen uit wat er al ligt
  function advies(pv, draad) { const c = bewaard.get(pv), r = c && c.rijen && c.rijen.find(function (x) { return x.draad === draad; }); return r ? { doe: r.doe, zin: r.zin, bericht: r.bericht } : null; }
  function vergeet(pv) { const c = bewaard.get(pv); if (c) c.t = 0; }   // na een druk: de volgende vraag kijkt opnieuw in Gmail
  // Davids kruisje: alleen de regel weg (of terug); de mail blijft zoals hij is. → { ok, al }
  function hoeftNiet(pv, draad, bericht, terug) {
    if (!io.wacht) return { ok: false };
    const c = bewaard.get(pv), m = c && c.inbox && c.inbox.find(function (x) { return x.draad === draad; });
    return io.wacht.hoeftNiet(pv, draad, bericht, terug === true, { afzender: m && m.van });
  }
  // Vooraf lezen wat er in de inbox blijft staan, zodat de lijst klopt als David Gmail opent (elke 10 minuten, server-delen/gmail-extensie.js)
  async function tik() {
    for (const pv of ['prive', 'doktersmaten']) { const c = ververs(pv); if (c.loopt) await c.loopt; try { if (nu() - (c.inbox_t || 0) < OUD_MS) wachtVan(pv, c, true); } catch (e) { io.fout('gmail-lijst', e); } }
    if (io.wacht) try { io.wacht.opruim(); } catch (e) { io.fout('gmail-lijst', e); }
  }
  return { stand, advies, vergeet, conceptNog, hoeftNiet, tik, health: function () { return io.wacht ? io.wacht.health() : null; } };
}
module.exports = { maak, daad, naamUit, ACTIE_MIN };
