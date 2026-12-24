'use strict';
// wv4856 (David 16-12-2026: "Ik wil namelijk dat alles wat ik kan lezen ook door jou gelezen kan worden, anders kan ik taken gewoon niet
// effectief delegeren naar jou."): POST /smal/app-lees — Socev leest een app-scherm zoals David het ziet. Bouwplan 'Socev leest alles wat
// David leest' (16-12), groep A. De inventaris (wv4853) mat 17 schermen die Socev niet kon lezen: alleen /app/* met apparaatsessie.
//
// Hoe: de pod maakt zelf een intern GET-verzoek (nagemaakte req/res, alleen in deze module te maken: een WeakSet van eigen objecten) en
// stuurt dat door handleApp. Daar slaat hij voor zo'n verzoek alleen de poort over die voor de buitenwereld is (poortgeheim, Access,
// apparaatcookie, vingerafdruksessie, apparaatsleutel, de algemene app-grens) en gebruikt hij het vaste leesapparaat hieronder. Alles
// daarna is dezelfde handler die Davids scherm vult: alles wat David ziet (Davids lijnen 1-3), geen tweede kopie die veroudert.
// Grens (alle drie in handleApp nog eens getoetst, appInternLeesMag):
//   - alleen GET, alleen paden in APP_LEES_SCHERMEN (één regel per scherm); schrijven, knoppen en vingerafdruk-handelingen zijn POST.
//   - nooit: Sleutelbos (/app/sleutels), apparaten/koppelen/herstel/slot/push/seintjes (beveiliging en sessies), en de GET-routes die
//     iets op 'gezien' zetten (voor-jou, meldingen, nieuw): Socevs lezen mag Davids bolletjes niet wegnemen. Gesprekken (geschiedenis)
//     gaan met x-app-niet-gezien: 1, zodat een rapport voor David ongelezen blijft.
//   - per uur hooguit SMAL_GRENS['app-lees'] (smalTel); de tellers van de schermen zelf (appTeller) tellen mee zoals bij David.
// Antwoord: JSON van het scherm zoals de app het krijgt, of tekst, of (bestand) base64 tot APP_LEES_BINAIR_MAX.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { handleApp, logError } = S;
  const stream = require('stream');

  const APP_LEES_MAX = 12 * 1024 * 1024;        // hooguit dit veel bytes van één scherm (daarboven: te_groot, niets terug)
  const APP_LEES_BINAIR_MAX = 8 * 1024 * 1024;  // bestand als base64 tot 8 MB
  const APP_LEES_TIJD_MS = 60000;

  // Het vaste leesapparaat: geen echt apparaat (id kan nooit in het register staan: dat zijn 16 hex), soort 'reist' zoals Davids telefoon
  // (geen vaste plek, dus geen invoerslot en geen plekregels), en in de audit van de app herkenbaar als socev-lezer.
  const APP_LEZER = Object.freeze({ id: 'socev-lezer', naam: 'Socev (alleen lezen)', soort: 'reist', vaste_plek: null, actief: true });
  const appLezer = APP_LEZER;

  // Witte lijst: scherm → pad, en (deel) welke vervolgpaden onder dat pad mogen; alleenDeel = het kale pad is geen route.
  // Nieuw scherm = één regel. Alleen GET-routes zonder schrijfwerk (nagemeten in wv4856: geen appGezien/bewaar/schrijf in de handler).
  const APP_LEES_SCHERMEN = Object.freeze({
    overzicht: { pad: '/app/vandaag', uitleg: 'Overzicht: de dag, Te doen-lijst en agenda in één oogopslag' },
    'overzicht-actie': { pad: '/app/vandaag/actie', deel: /^\d{4}-\d{2}-\d{2}\/\d{1,3}$/, alleenDeel: true, uitleg: 'één punt van het actielijstje (datum/positie)' },
    briefing: { pad: '/app/briefing', uitleg: 'het ochtendbericht/briefingblok van Overzicht' },
    nu: { pad: '/app/nu', uitleg: 'het blok Nu (Voor jou op tijd en plek)' },
    bestanden: { pad: '/app/bestanden', uitleg: 'Bestanden: bewaarde agentklussen met rapport en bestanden' },
    rapport: { pad: '/app/agent', deel: /^[a-f0-9]{16}$/, alleenDeel: true, uitleg: 'het rapport van één agentklus (job-id)' },
    bestand: { pad: '/app/bestand', deel: /^[a-f0-9]{16}\/\d{1,3}$/, alleenDeel: true, uitleg: 'één bewaard bestand (job-id/nummer)' },
    agents: { pad: '/app/agents', uitleg: 'lopende en recente agents' },
    draden: { pad: '/app/draden', uitleg: 'klussen als tabjes' },
    gesprek: { pad: '/app/geschiedenis', deel: /^[a-z0-9-]{1,40}(\/archief|\/vanaf\/[a-f0-9]{16})?$/, alleenDeel: true, nietGezien: true,
      uitleg: 'een gesprek zoals in de app (kanaal, bv. machinekamer of een OVIS Code-kanaal), /archief = de klusrapporten' },
    'code-apps': { pad: '/app/code/apps', uitleg: 'OVIS Code: de apps en hun stand' },
    'code-nu': { pad: '/app/code/nu', uitleg: 'OVIS Code (nieuw scherm): wat wacht, loopt, veranderde en gepland staat over alle apps' },   // wv5055
    'code-klus': { pad: '/app/code/klus', deel: /^[1-9]\d{0,8}$/, alleenDeel: true, uitleg: 'OVIS Code: één klus met zijn verzoek, stappen en stukken (klusnummer)' },   // wv5055
    besluiten: { pad: '/app/besluiten', uitleg: 'Besluiten (reviewvoorstellen)' },
    rapportboek: { pad: '/app/besluiten/app', deel: /^[a-z0-9-]{2,30}$/, alleenDeel: true, uitleg: 'het rapportboek van één app (OVIS Code)' },
    mail: { pad: '/app/mail/zaken', deel: /^(jij|socev|weg|afgedaan|zien)\/[1-9]\d?$/, uitleg: 'mail per gesprek zoals Socev hem indeelde (groep/pagina)' },
    'mail-vanzelf': { pad: '/app/mail/vanzelf', uitleg: 'Wat Socev vanzelf met Davids mail doet, met aantallen van 14 dagen (⚙ › Wat Socev met je mail doet)' },   // wv5044
    mailman: { pad: '/app/mailman', deel: /^(verkoop|twijfel)$/, uitleg: 'MailMan' },
    tabula: { pad: '/app/tabula', deel: /^(blad|zoek)\/[a-z0-9-]{1,50}$/, uitleg: 'Tabula: bladen, één blad of zoeken' },
    broedstoof: { pad: '/app/broedstoof', uitleg: 'Broedstoof' },
    ideeen: { pad: '/app/ideeen', deel: /^kaart\/[1-9][0-9]{0,11}$/, uitleg: 'Ideeën (de lijst of één kaart)' },
    kalender: { pad: '/app/kalender', deel: /^(\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}|gevonden|verlopen)$/, uitleg: 'Kalender-App: tijdlijn (van/tot, ≤ 62 dagen), gevonden, verlopen' },
    verbruik: { pad: '/app/verbruik', uitleg: 'Verbruik' },
    tokens: { pad: '/app/tokens', deel: /^(openai|dag\/\d{4}-\d{2}-\d{2})$/, uitleg: 'TokenCounter' },
    imagine: { pad: '/app/imagine', uitleg: 'Imagine: de lijst' },
    studio: { pad: '/app/studio', deel: /^(taken|flows|lopend|splat\/lijst|taak\/[a-f0-9]{16})$/, alleenDeel: true, uitleg: 'Studio' },
    mediatheek: { pad: '/app/mediatheek', deel: /^bestand\/[a-f0-9]{16}$/, uitleg: 'Mediatheek (lijst of één bestand)' },
    financien: { pad: '/app/financien', deel: /^(ah|oppak|teller)$/, uitleg: 'Financiën-scherm' },
    'pot-afschriften': { pad: '/app/pot-afschriften', deel: /^(saldi|regels\/[0-9-]{4,10}|bestand\/[0-9-]{4,10}\/[a-z0-9-]{1,20}|zak\/[a-z0-9-]{1,40}|zak-bestand\/[a-z0-9-]{1,40}(\/[a-z0-9-]{1,40}){0,2})$/, uitleg: 'POT-afschriften (en SLOEL/kostenmaatschap)' },
    tripper: { pad: '/app/tripper', deel: /^(lijst|reis\/[a-z0-9-]{1,60})$/, alleenDeel: true, uitleg: 'Tripper (lijst of één reis)' },
    shopper: { pad: '/app/shopper', deel: /^(aankopen|winkels|vergelijk\/[a-z0-9-]{1,40}|[a-z0-9-]{1,40})$/, uitleg: 'Shopper (lijst, één zoektocht, aankopen, winkels)' },
    gambia: { pad: '/app/gambia', uitleg: 'Gambia-app' },
    harvester: { pad: '/app/harvester', deel: /^teller$/, uitleg: 'Harvester (de lijst)' },
    personeelsscherm: { pad: '/app/personeelsscherm', uitleg: 'Personeelsscherm (wat er op de tv staat)' },
    osint: { pad: '/app/osint', deel: /^(bewaard\/\d{1,9}|grafiek)$/, uitleg: 'OSINT-logboek, ook de kentekenhistorie; bewaard/<id> = het bewaarde antwoord' },
    managers: { pad: '/app/managers', deel: /^(rapporten|besluiten)\/[a-z0-9-]{1,40}$/, uitleg: 'Managers (lijst, rapporten, besluiten)' },
    'cijfer-meester': { pad: '/app/cijfer-meester/rapporten', uitleg: 'Cijfer-Meester › Rapporten' },
    werkstroom: { pad: '/app/werkstroom', deel: /^[a-z0-9-]{1,40}(\/[a-z0-9-]{1,40})?$/, uitleg: 'Werkstroom' },
    'loopt-nog': { pad: '/app/loopt-nog', uitleg: 'Loopt nog (nachtwachters en lopend werk)' },
    'te-lezen-archief': { pad: '/app/te-lezen/archief', uitleg: 'Te lezen › archief (wat David al afvinkte)' },
    ritten: { pad: '/app/ritten', uitleg: 'Uit je rit' },
    projecten: { pad: '/app/projecten', uitleg: 'Projecten' },
    ploeg: { pad: '/app/werkers', uitleg: 'Ploeg-register (werkers)' },
    nieuws: { pad: '/app/nieuws', uitleg: 'Nieuws uit je apps' },
  });
  // Nooit, ook niet als iemand er later een regel voor maakt (tweede slot; de toets zoekt ze ook in de tabel).
  const APP_LEES_NOOIT = /^\/app\/(sleutels|apparaten|apparaat|koppel|herstel|nood|slot|push|seintje|status|passkey|uitloggen|concept|voor-jou|meldingen|nieuw|tel|vast|werkruimtes|apps-volgorde)(\/|$)/;

  const INTERN = new WeakSet();

  function appLeesPad(scherm, deel) {
    if (typeof scherm !== 'string' || !Object.hasOwn(APP_LEES_SCHERMEN, scherm)) return { fout: 'onbekend scherm' };
    const r = APP_LEES_SCHERMEN[scherm];
    const dl = deel == null || deel === '' ? '' : String(deel);
    if (!dl) return r.alleenDeel ? { fout: 'dit scherm vraagt een deel (' + r.uitleg + ')' } : { pad: r.pad, r: r };
    if (!r.deel || !r.deel.test(dl)) return { fout: 'dit deel kan niet bij dit scherm' };
    return { pad: r.pad + '/' + dl, r: r };
  }
  // In handleApp: mag dit interne verzoek door? Alleen GET en alleen een pad dat uit de tabel volgt.
  function appInternLeesMag(method, p) {
    if (method !== 'GET' || typeof p !== 'string' || APP_LEES_NOOIT.test(p)) return false;
    return Object.keys(APP_LEES_SCHERMEN).some(function (k) {
      const r = APP_LEES_SCHERMEN[k];
      if (p === r.pad) return !r.alleenDeel;
      return !!r.deel && p.indexOf(r.pad + '/') === 0 && r.deel.test(p.slice(r.pad.length + 1));
    });
  }
  function appIsInternLees(req) { return !!req && typeof req === 'object' && INTERN.has(req); }
  function appLezerSessie() {
    const nu = Date.now();   // vers_tot 0: routes die een verse vingerafdruk eisen blijven dicht (beveiliging tegen anderen)
    return { apparaat: APP_LEZER.id, credential: '', start: nu, vers_tot: 0, tot: nu + APP_LEES_TIJD_MS, binding: null, socev_lezer: true };
  }

  function nepReq(pad, nietGezien) {
    const req = new stream.Readable({ read: function () { this.push(null); } });
    req.method = 'GET';
    req.url = pad;
    req.headers = nietGezien ? { 'x-app-niet-gezien': '1' } : {};
    req.socket = req.connection = { remoteAddress: '127.0.0.1' };
    INTERN.add(req);
    return req;
  }
  function nepRes() {
    const delen = []; let n = 0, teGroot = false;
    const res = new stream.Writable({
      write: function (c, enc, cb) {
        const b = Buffer.isBuffer(c) ? c : Buffer.from(c, enc);
        n += b.length;
        if (n > APP_LEES_MAX) { teGroot = true; delen.length = 0; } else if (!teGroot) delen.push(b);
        cb();
      },
    });
    const kop = {};
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = function (k, v) { kop[String(k).toLowerCase()] = v; return res; };
    res.getHeader = function (k) { return kop[String(k).toLowerCase()]; };
    res.hasHeader = function (k) { return Object.hasOwn(kop, String(k).toLowerCase()); };
    res.removeHeader = function (k) { delete kop[String(k).toLowerCase()]; };
    res.getHeaders = function () { return Object.assign({}, kop); };
    res.writeHead = function (st, a, b) {
      res.statusCode = st;
      const h = a && typeof a === 'object' ? a : (b && typeof b === 'object' ? b : null);
      if (h) Object.keys(h).forEach(function (k) { res.setHeader(k, h[k]); });
      res.headersSent = true;
      return res;
    };
    res.flushHeaders = function () { res.headersSent = true; };
    Object.defineProperty(res, 'finished', { get: function () { return res.writableEnded; } });
    res._uitkomst = function () { return { status: res.statusCode, kop: kop, teGroot: teGroot, n: n, body: teGroot ? null : Buffer.concat(delen) }; };
    return res;
  }

  // POST /smal/app-lees {scherm, deel?} → { ok, scherm, pad, status, soort: json|tekst|bestand, json? | tekst? | base64? }
  async function appLeesSmal(d) {
    d = d || {};
    if (typeof handleApp !== 'function') return { status: 404, j: { ok: false, fout: 'app-lezen zit niet in deze versie van de pod' } };
    if (d.scherm === 'lijst' || d.scherm == null) {
      return { status: 200, j: { ok: true, schermen: Object.keys(APP_LEES_SCHERMEN).map(function (k) { const r = APP_LEES_SCHERMEN[k];
        return { scherm: k, uitleg: r.uitleg, deel: r.deel ? String(r.deel.source) : null, deel_nodig: !!r.alleenDeel }; }) } };
    }
    const w = appLeesPad(d.scherm, d.deel);
    if (w.fout) return { status: 400, j: { ok: false, fout: w.fout } };
    if (!appInternLeesMag('GET', w.pad)) return { status: 403, j: { ok: false, fout: 'dit pad staat niet op de leeslijst' } };
    const req = nepReq(w.pad, !!w.r.nietGezien), res = nepRes();
    const klaar = new Promise(function (ok) {
      let af = false;
      // Codex ZOU 1: bij de tijdgrens ook het verzoek en de response afbreken (een bron die erin pipet, stopt dan ook)
      const t = setTimeout(function () { if (!af) { af = true; try { res.destroy(new Error('app-lees tijdgrens')); req.destroy(); } catch (e) {} ok(null); } }, APP_LEES_TIJD_MS);
      res.on('finish', function () { if (!af) { af = true; clearTimeout(t); ok(res._uitkomst()); } });
      res.on('error', function () { if (!af) { af = true; clearTimeout(t); ok(null); } });
    });
    try { handleApp(req, res); } catch (e) { if (typeof logError === 'function') logError('app-lees', e); return { status: 503, j: { ok: false, fout: 'het scherm gaf een fout' } }; }
    const u = await klaar;
    if (!u) return { status: 504, j: { ok: false, fout: 'het scherm antwoordde niet binnen ' + (APP_LEES_TIJD_MS / 1000) + ' s' } };
    const uit = { ok: u.status >= 200 && u.status < 300, scherm: d.scherm, pad: w.pad, status: u.status };
    if (u.teGroot) return { status: 200, j: Object.assign(uit, { ok: false, te_groot: true, grootte: u.n, fout: 'dit scherm is groter dan ' + Math.round(APP_LEES_MAX / 1048576) + ' MB' }) };
    const ct = String(u.kop['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct === 'application/json') {
      let j; try { j = JSON.parse(u.body.toString('utf8')); } catch (e) { j = null; }
      if (j && typeof j === 'object' && !Array.isArray(j)) delete j.nu_ms;
      Object.assign(uit, { soort: 'json', json: j });
      if (!uit.ok && j && j.fout) uit.fout = String(j.fout).slice(0, 300);
    } else if (/^text\/|markdown|xml/.test(ct)) {
      Object.assign(uit, { soort: 'tekst', type: ct, tekst: u.body.toString('utf8') });
    } else {
      const cd = String(u.kop['content-disposition'] || '');
      const nm = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
      Object.assign(uit, { soort: 'bestand', type: ct || 'application/octet-stream', grootte: u.n, naam: nm ? (function () { try { return decodeURIComponent(nm[1]); } catch (e) { return nm[1]; } })().slice(0, 200) : null });
      if (u.n > APP_LEES_BINAIR_MAX) Object.assign(uit, { te_groot: true });
      else uit.base64 = u.body.toString('base64');
    }
    return { status: 200, j: uit };
  }

  return { APP_LEES_SCHERMEN, APP_LEES_NOOIT, APP_LEZER, appInternLeesMag, appIsInternLees, appLeesPad, appLeesSmal, appLezer, appLezerSessie };
};
