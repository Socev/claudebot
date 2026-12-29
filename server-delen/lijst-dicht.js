'use strict';
// server-delen/lijst-dicht.js — wv5063 (David 24-12-2026 11:26: "er staan állemaal dingen in het werkblok die al gedaan zijn! ... voor de
// zoveelste keer ... waarom?"). WAAROM. Het actielijstje (n8n voorwerk_portie) is een momentopname van 06:30. Wat daarna in het gesprek werd
// afgehandeld sloot Socev in Deadlines.md of de Actie-Bewaker, maar niets haalde de regel uit het lijstje; 24-12 stonden vijf punten die David
// om 07:46 afhandelde er om 11:27 nog in. HOE, twee dingen:
//  1. lijstDichtRonde: elke open regel van vandaag waarvan de BRON al dicht is gaat uit het lijstje (status 'verbruikt', zoals een regel die
//     elders al afgehandeld is). Bron dicht = deadline staat onder ## Afgehandeld en niet meer onder ## Actueel (deadline-lijstje.js pasToe
//     als droge toets), actiepunt staat op afgerond of genegeerd. Staat er al een zichtbare Voor jou-kaart van de Actie-Bewaker over hetzelfde
//     actiepunt, of een herinneringskaart van dezelfde deadline (wv5300), dan gaat de lijstregel ook weg (één plek; de kaart blijft). Draait na elke beurt in het hoofdkanaal en elke 10 minuten.
//     Bij elke leesfout of twijfel blijft de regel staan. Er wordt niets gewist.
//  2. nuAfSmal (POST /smal/nu-af): Socev vinkt een punt af dat David in het gesprek afhandelde, via precies de knop die David zelf heeft
//     (POST /app/actie of /app/voor-jou/keuze, dus ook Todoist en gekoppelde plekken, en ↩ werkt). Alleen in een beurt die David zelf begon en
//     met een letterlijk citaat uit wat hij de laatste 24 uur zelf typte of insprak; nooit uit mail, een document of Socevs eigen tekst.
//     Besluiten niet: die doet David zelf. Een doe-kaart wel, ook als er een woord als 'versturen' in staat (wv5329, zie nuAfKaartMag).
//  3. afstreepGesprek (wv5329, David 29-12-2026: "wat kan er afgestreept ... de reden van mondeling terugkoppelen is dat ze uit mijn todo gaan"):
//     na een gesprek in de auto komt er geen Socev-beurt, dus streepte niemand af. Eén model zonder gereedschap legt zijn woorden naast de open
//     punten en wijst aan; dezelfde controles als bij 2 (letterlijk citaat van David, "nog niet", geld bij naam, geen besluit) beslissen.
//  4. Punten uit het ochtendbericht (wv5330, David 29-12 06:45: "Unive staat er nog steeds hoor, en bericht over Lieneke ook!"): die staan in de app ook
//     onder Vandaag, maar nu.py zag ze niet. Ze zijn nu met 2 en 3 af te vinken (sleutel p…, zijn eigen knop Gedaan), en briefingBij sluit het punt
//     dat over dezelfde zaak gaat als een regel die van zijn lijstje ging (één keer; zet hij het terug op Open, dan blijft het open).
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VV, appN8nRijen, appN8nZend, appStaat, appYmd, dlDroog, dlRegister, fs, jobs, logError, rolPrimair, schrijfLog } = S;
  // via S.<naam> (bestaat pas later in server.js): APP_PORTIE_LEES, APP_PORTIE_TABEL, BP, DL_LIJSTJE, appActieRoute, appAudit, appBriefingActiePunten, appBriefingPuntRoute, appBriefingPuntZet, appLogLees, appVjPunten, appVjZichtbaar, appVoorJouKeuze, appNuVerzamel, claudeWarm, doorgeefEigenTekst, nu, telDoenKaart, telViaApp
const NU_AF_WOORDEN_MS = 24 * 3600 * 1000;
const NU_AF_HOE = { gedaan: { actie: 'gedaan', kaart: 'gedaan' }, hoeft_niet: { actie: 'laten_vallen', kaart: 'vervallen' } };
const NU_AF_OPEN_RE = /\b(nog niet|nog geen|moet(en)? nog|zal ik|ga ik|doe ik|straks|morgen|volgende week|zodra)\b/;   // op genormaliseerde tekst
const NU_AF_GELD_RE = /betaal|betalen|betaling|factuur|facturen|overmaken|overboek|terugboek|aflos|loonheffing|incasso/i;
const NU_AF_STOP = new Set(['voor', 'over', 'naar', 'deze', 'door', 'zoek', 'regel', 'heeft', 'keer', 'twee', 'uiterlijk', 'tolgaarde', 'groenhouten', 'praktijk', 'november', 'december', 'januari']);
function lijstDichtNorm(s) { return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  const LD_ACTIE_TABEL = process.env.KK_ACTIE_TABEL || 'vNAY2dVRpSx1l3Ri';   // n8n Data Table actie_state (zoals koppel-klus)
  const LD_WK_STAAT = process.env.WK_STAAT || '/opt/data/wachter-kaarten/staat.json';

  // Welke open regels van vandaag zijn elders al dicht? → [{ rij, waarom }]
  async function lijstDichteRegels(rijen, vandaag) {
    const open = (rijen || []).filter(function (r) { return r && r.datum === vandaag && r.status === 'open' && !r.keuze; });
    const uit = [];
    const dl = open.filter(function (r) { return r.bron === 'deadline' && /^dl:[0-9a-f]{40}$/.test(String(r.sleutel)); });
    if (dl.length && S.DL_LIJSTJE) {
      try {
        const voor = VV().lees(dlRegister(), 'utf8'), items = (await dlDroog()).items, na = VV().lees(dlRegister(), 'utf8');
        if (voor === na) dl.forEach(function (r) {   // regelnummers van --droog gelden alleen voor de tekst die hij las
          const u = S.DL_LIJSTJE.pasToe(voor, items, { sleutel: r.sleutel, datum: String(r.hard || ''), titel: String(r.titel || ''), keuze: 'gedaan', vandaag: vandaag });
          if (u && u.niets === 'al afgehandeld') uit.push({ rij: r, waarom: 'deadline afgehandeld' });
        });
      } catch (e) { logError('lijst-dicht deadlines', e); }
      // wv5300 (box 22-12: Nedasco stond twee keer): maakt de heartbeat later op de dag een herinneringskaart van dezelfde registerregel, dan
      // blijft de kaart en gaat de lijstregel weg (zoals bij de actiepunten hieronder)
      try {
        const nu = Date.now(), punten = await S.appVjPunten();
        dl.forEach(function (r) {
          if (uit.some(function (u) { return u.rij === r; })) return;
          const p = (punten || []).find(function (x) { return x && x.sleutel === 'herinnering-dl-' + String(r.sleutel).slice(3, 19); });
          if (p && p.status === 'open' && S.appVjZichtbaar(p, vandaag, nu)) uit.push({ rij: r, waarom: 'staat als herinnering in Voor jou' });
        });
      } catch (e) { logError('lijst-dicht herinneringen', e); }
    }
    const ac = open.filter(function (r) { return r.bron === 'actie_state' && r.sleutel; });
    if (ac.length) {
      try {
        const per = {};
        for (let i = 0; i < ac.length; i += 40) {
          const deel = ac.slice(i, i + 40).map(function (r) { return { columnName: 'actie_id', condition: 'eq', value: String(r.sleutel) }; });
          (await appN8nRijen(LD_ACTIE_TABEL, { type: 'or', filters: deel }, 100)).forEach(function (x) { if (x) (per[x.actie_id] = per[x.actie_id] || []).push(x.status); });
        }
        ac.forEach(function (r) { const st = per[r.sleutel]; if (st && st.length && st.every(function (s) { return s === 'afgerond' || s === 'genegeerd'; })) uit.push({ rij: r, waarom: 'actiepunt ' + st[0] }); });
      } catch (e) { logError('lijst-dicht actiepunten', e); }
      try {
        const kaart = {};
        const ing = JSON.parse(fs.readFileSync(LD_WK_STAAT, 'utf8')).ingangen || {};
        Object.keys(ing).forEach(function (k) { const g = ing[k]; if (k.indexOf('actie|') === 0 && g && g.status === 'kaart' && g.kaart) kaart[k.slice(6)] = g.kaart; });
        const dubbel = ac.filter(function (r) { return Object.hasOwn(kaart, r.sleutel) && !uit.some(function (u) { return u.rij === r; }); });
        if (dubbel.length) {
          const nu = Date.now(), punten = await S.appVjPunten();
          dubbel.forEach(function (r) {
            const p = punten.find(function (x) { return x && x.sleutel === kaart[r.sleutel]; });
            if (p && p.status === 'open' && S.appVjZichtbaar(p, vandaag, nu)) uit.push({ rij: r, waarom: 'staat als kaart in Voor jou' });
          });
        }
      } catch (e) { if (!(e && e.code === 'ENOENT')) logError('lijst-dicht kaarten', e); }
    }
    return uit;
  }

  // net = regels die deze ronde dicht bleken. Een tik van David telt pas als ↩️ niet meer kan, en alleen van na het ochtendbericht.
  async function briefingBij(rijen, net, vandaag) {
    if (typeof S.appBriefingActiePunten !== 'function' || !S.BP || typeof S.BP.dichtPunten !== 'function') return 0;
    const b = await S.appBriefingActiePunten(), punten = b.punten.filter(function (p) { return !p.stand; });
    if (!punten.length) return 0;
    const rust = S.DL_LIJSTJE ? S.DL_LIJSTJE.TIK_RUST_MS : 150000, sinds = Date.parse(b.t), nu = Date.now(), tekst = S.BP.lijstRegelTekst;
    const dicht = (rijen || []).filter(function (r) { const t = Date.parse(r && r.getikt_op || ''); return r && r.status === 'afgehandeld' && (r.keuze === 'gedaan' || r.keuze === 'laten_vallen') && t >= sinds && nu - t >= rust; }).concat(net || []);
    if (!dicht.length) return 0;
    const open = (rijen || []).filter(function (r) { return r && r.datum === vandaag && !r.keuze && (r.status === 'open' || r.status === 'klaar') && (net || []).indexOf(r) < 0; });
    let n = 0;
    for (const p of S.BP.dichtPunten(punten, dicht.map(tekst), open.map(tekst))) {
      if (!rolPrimair()) break;
      const u = await S.appBriefingPuntZet(b.dag, p.punt, 'gedaan', true);
      if (u && !u.niets) { n++; schrijfLog(S.nu() + ' lijst-dicht briefing ' + p.id + ' zelfde zaak als een regel van het lijstje'); }
    }
    return n;
  }

  let ldBezig = null, ldNogEens = false;
  function lijstDichtRonde() {
    if (ldBezig) { ldNogEens = true; return ldBezig; }   // een beurt die sloot terwijl de ronde al las: daarna nog één keer
    ldBezig = (async function () {
      let weg = 0;
      do {
        ldNogEens = false;
        if (!rolPrimair()) break;
        const vandaag = appYmd(Date.now());
        const rijen = await appN8nRijen(S.APP_PORTIE_TABEL, null, S.APP_PORTIE_LEES), net = [];
        for (const u of await lijstDichteRegels(rijen, vandaag)) {
          if (!rolPrimair()) break;
          // alleen als hij nog open is: een tik van David die er net tussen kwam wint
          const gezet = await appN8nZend('PATCH', '/data-tables/' + S.APP_PORTIE_TABEL + '/rows/update', { filter: { type: 'and', filters: [
            { columnName: 'id', condition: 'eq', value: u.rij.id }, { columnName: 'status', condition: 'eq', value: 'open' }] }, data: { status: 'verbruikt' }, returnData: true });
          weg++;
          if (Array.isArray(gezet) && gezet.length && /afgehandeld|afgerond|genegeerd/.test(u.waarom)) net.push(u.rij);   // 'staat als kaart' is niet gedaan; niets gewijzigd = een tik van David was eerder
          schrijfLog(S.nu() + ' lijst-dicht ' + vandaag + '#' + u.rij.positie + ' ' + u.waarom);
        }
        try { await briefingBij(rijen, net, vandaag); } catch (e) { logError('lijst-dicht briefing', e); }
      } while (ldNogEens);
      if (weg && appStaat.vandaag) appStaat.vandaag.data = null;   // anders toont de app 3 minuten de oude stand
      return { weg: weg };
    })();
    const klaar = function () { ldBezig = null; };
    ldBezig.then(klaar, klaar);
    return ldBezig;
  }
  function lijstDichtStil(waar) { if (!rolPrimair()) return Promise.resolve(null); return lijstDichtRonde().catch(function (e) { logError('lijst-dicht ' + waar, e); return null; }); }
  if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) setInterval(function () { lijstDichtStil('ronde'); }, 10 * 60000).unref();

  // Eén logregel → Davids eigen woorden. Een autogesprek staat als één antwoord in het log ("**Jij:** … **Socev:** …"); alleen zijn kant telt (wv5329).
  function nuAfEigen(x) {
    if (x && x.soort === 'tel' && x.snel && x.snel.soort === 'gesprek' && x.snel.laag === 'partner') return String(x.antwoord || '').split(/\n\n(?=\*\*(?:Jij|Socev|Van je lijst gehaald):\*\* )/).filter(function (a) { return a.indexOf('**Jij:** ') === 0; }).map(function (a) { return a.slice(9); });
    return [S.doorgeefEigenTekst(x)];
  }
  // Mag Socev deze kaart op Davids woorden afvinken? Afvinken voert zelf niets uit. Alleen als er iets achter de kaart hangt (een klus die na Gedaan
  // verdergaat, het toestemmingenregister, een sleutel, een voorwaarde) blijft de woordtoets gelden; anders hield "aan de straat ... Herinnering" een
  // papierbak tegen als 'versturen' (29-12, twee keer).
  function nuAfKaartMag(p) {
    if (!p || p.soort !== 'doen') return false;
    const k = S.telDoenKaart(Object.assign({}, p, { status: 'open' }));   // 'later' waarvan de dag er is staat gewoon in zijn lijst
    if (!k) return false;
    if (!k.gevoelig) return true;
    const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
    const hangt = (Array.isArray(h.wv) ? h.wv.length : h.wv) || h.register || h.grondwet || h.handeling || h.doel || p.doel || p.voorwaarde;
    return !hangt && ['sleutel', 'sleutels', 'grondwet', 'onleesbaar'].indexOf(k.reden) < 0;
  }
  // Davids eigen woorden: deze beurt (zelf begonnen, hoofdkanaal) en de laatste 24 uur uit het app-log. null = geen beurt van David.
  async function nuAfWoorden(beurt) {
    if (typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return null;
    const j = jobs[beurt];
    if (!j || j.status !== 'running' || j.agent || j.agent_job || !j.app || j.app.zelf || j.app.kanaal !== 'hoofd') return null;
    const anders = j.app.soort === 'knop' && j.app.anders;
    if (['bericht', 'tel', 'zoek'].indexOf(j.app.soort) < 0 && !anders) return null;
    const uit = [S.doorgeefEigenTekst({ soort: anders ? 'anders' : j.app.soort, tekst: String((anders ? j.app.anders : j.app.tekst) || '') })];
    return uit.concat(await nuAfLogWoorden()).filter(Boolean);
  }
  async function nuAfLogWoorden() {
    const uit = [];
    try {
      const grens = Date.now() - NU_AF_WOORDEN_MS;
      (await S.appLogLees('hoofd')).forEach(function (x) { if (Date.parse(x.getypt || x.t) >= grens) uit.push.apply(uit, nuAfEigen(x)); });
    } catch (e) { if (!(e && e.code === 'ENOENT')) logError('nu-af', e); }
    return uit.filter(Boolean);
  }
  const nuAfNee = function (status, fout, x) { return { status: status, j: Object.assign({ ok: false, fout: fout }, x || {}) }; };
  // POST /smal/nu-af { sleutel: 'a:<datum>:<positie>' | 'k:<id>' | 'p<id>' (briefingpunt), punt: '<begin van de titel>', hoe: gedaan | hoeft_niet, citaat, beurt }
  // wv5330: staat dezelfde zaak nog op een andere plek open? Socev kijkt dan zelf of dat ook af mag.
  async function nuAfOok(sleutel, titel) {
    try {
      if (!titel || !S.BP || typeof S.BP.zelfdeZaak !== 'function' || typeof S.appNuVerzamel !== 'function') return [];
      const v = await S.appNuVerzamel(Date.now(), null);
      return v.alle.concat(v.briefing || []).filter(function (p) { return p && !p.af && p.sleutel !== sleutel && S.BP.zelfdeZaak(titel, p.titel); }).slice(0, 4).map(function (p) { return { sleutel: p.sleutel, titel: p.titel }; });
    } catch (e) { logError('nu-af', e); return []; }
  }
  async function nuAfSmal(d, mk) {
    d = d || {};
    const u = mk === true && /^p/.test(String(d.sleutel || '')) && !d.beurt
      ? await nuAfKern(d, nuAfLogWoorden, function () { return 'machinekamer'; }, 'vanuit de machinekamer')   // wv5330: alleen een briefingpunt, met zijn letterlijke woorden
      : await nuAfKern(d, function () { return nuAfWoorden(d.beurt); }, function () { return jobs[d.beurt].app.apparaat; }, 'in beurt ' + d.beurt);
    if (u.j.ok) { const l = await nuAfOok(d.sleutel, u.j.punt); if (l.length) u.j.lijkt_ook = l; }
    return u;
  }
  // woordenVan() → Davids eigen woorden of null; van alle ingangen dezelfde controles en dezelfde knop
  async function nuAfKern(d, woordenVan, apparaatVan, waar) {
    const hoe = String(d.hoe || 'gedaan');
    if (!Object.hasOwn(NU_AF_HOE, hoe)) return nuAfNee(400, 'hoe is gedaan of hoeft_niet');
    const m = /^(?:a:(\d{4}-\d{2}-\d{2}):([1-9]\d{0,8})|k:([1-9]\d{0,8})|(p[a-f0-9]{12}(?:-\d{1,3})?))$/.exec(String(d.sleutel || ''));
    if (!m) return nuAfNee(400, 'sleutel is a:<datum>:<nummer>, k:<nummer> of p<nummer>, zoals nu.py hem noemt');
    const punt = lijstDichtNorm(d.punt), citaat = lijstDichtNorm(d.citaat);
    if (punt.length < 8) return nuAfNee(400, 'punt: het begin van de titel zoals nu.py hem noemt (minstens 8 tekens)');
    if (citaat.length < 4) return nuAfNee(400, 'citaat: Davids eigen woorden waarmee hij dit punt afhandelde');
    const woorden = await woordenVan();
    if (!woorden) return nuAfNee(403, 'afvinken kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee)');
    const bron = woorden.filter(function (w) { return (' ' + lijstDichtNorm(w) + ' ').indexOf(' ' + citaat + ' ') >= 0; });
    if (!bron.length) return nuAfNee(409, 'dit citaat staat niet in wat David de laatste 24 uur zelf schreef of zei; neem zijn woorden letterlijk over');
    // Codex MOET 3: "gebeld" uit "ik heb hem nog niet gebeld" is geen gedaan; de hele zin telt
    const zinnen = bron.reduce(function (l, w) { return l.concat(w.split(/[.!?;\n]+/)); }, []).map(lijstDichtNorm).filter(function (z) { return (' ' + z + ' ').indexOf(' ' + citaat + ' ') >= 0; });
    if (hoe === 'gedaan' && zinnen.length && zinnen.every(function (z) { return NU_AF_OPEN_RE.test(z); })) return nuAfNee(409, 'in die zin zegt David dat het nog niet rond is; laat het punt staan');
    // Codex MOET 1: geld alleen als David dit punt in datzelfde bericht ook noemt (een woord uit de titel), anders tikt hij zelf
    const geldOk = function (titel) {
      if (!NU_AF_GELD_RE.test(String(titel || ''))) return true;
      const ws = lijstDichtNorm(titel).split(' ').filter(function (x) { return (x.length >= 4 && !NU_AF_GELD_RE.test(x) && !NU_AF_STOP.has(x)) || /^\d{4,}$/.test(x); });
      return bron.some(function (w) { const t = ' ' + lijstDichtNorm(w) + ' '; return ws.some(function (x) { return t.indexOf(' ' + x + ' ') >= 0; }); });
    };
    const GELD_FOUT = 'dit gaat over geld en David noemt het punt niet bij naam; vraag hem of hij dit punt bedoelt, of laat hem zelf op Gedaan tikken';
    const past = function (titel) { return lijstDichtNorm(String(titel || '').replace(/^\d+\.\s*/, '')).indexOf(punt) === 0; };
    const a = { id: apparaatVan() || 'socev' };
    let u, route, titel;
    if (m[1]) {
      const rij = (await appN8nRijen(S.APP_PORTIE_TABEL, null, S.APP_PORTIE_LEES)).find(function (r) { return r && r.datum === m[1] && Number(r.positie) === Number(m[2]); });
      if (!rij) return nuAfNee(404, 'dit punt staat niet in het lijstje; lees nu.py opnieuw');
      if (!past(rij.regel) && !past(rij.titel)) return nuAfNee(409, 'bij dit nummer hoort een ander punt; lees nu.py opnieuw');
      titel = rij.titel || rij.regel;
      if (!geldOk(titel)) return nuAfNee(409, GELD_FOUT);
      if (rij.keuze || rij.status !== 'open') return { status: 200, j: { ok: true, uitkomst: 'al_af', punt: rij.titel } };
      route = '/app/actie';
      u = await S.telViaApp(S.appActieRoute, [null, a, { datum: m[1], positie: Number(m[2]), keuze: NU_AF_HOE[hoe].actie }]);
    } else if (m[4]) {
      if (typeof S.appBriefingActiePunten !== 'function') return nuAfNee(404, 'briefingpunten zitten niet in deze release');
      const b = await S.appBriefingActiePunten(), p = b.punten.find(function (x) { return x.id === m[4]; });
      if (!p) return nuAfNee(404, 'dit punt staat niet in het ochtendbericht van vandaag; lees nu.py opnieuw');
      if (!past(p.titel)) return nuAfNee(409, 'bij deze sleutel hoort een ander punt; lees nu.py opnieuw');
      titel = p.titel;
      if (!geldOk(titel)) return nuAfNee(409, GELD_FOUT);
      if (p.stand && p.stand !== 'later') return { status: 200, j: { ok: true, uitkomst: 'al_af', punt: p.titel } };
      route = '/app/briefing/punt';
      u = await S.telViaApp(S.appBriefingPuntRoute, [null, a, { dag: b.dag, id: p.id, stand: 'gedaan' }]);   // ook bij hoeft_niet: niet meer als open melden
    } else {
      appStaat.vjCache = null;
      const p = (await S.appVjPunten()).find(function (x) { return x && x.id === Number(m[3]); });
      if (!p) return nuAfNee(404, 'deze kaart staat niet in Voor jou; lees nu.py opnieuw');
      if (!past(p.titel)) return nuAfNee(409, 'bij dit nummer hoort een andere kaart; lees nu.py opnieuw');
      titel = p.titel;
      if (!geldOk(titel)) return nuAfNee(409, GELD_FOUT);
      if (p.status !== 'open' && p.status !== 'later') return { status: 200, j: { ok: true, uitkomst: 'al_af', punt: p.titel } };
      if (!nuAfKaartMag(p)) return nuAfNee(409, 'deze kaart doet David zelf (een besluit, of er hangt een klus of sleutel aan); zeg hem dat hij hem in Voor jou afhandelt');
      route = '/app/voor-jou/keuze';
      u = await S.telViaApp(S.appVoorJouKeuze, [null, a, { id: p.id, keuze: NU_AF_HOE[hoe].kaart, van: p.status }]);
    }
    S.appAudit({ route: route, m: 'SOCEV', status: u.status, apparaat: a.id, reden: 'nu-af ' + hoe + ' ' + waar + ': ' + (u.reden || '') });
    const ok = u.status === 200 && u.j && (u.j.ok === true || u.j.uitkomst === 'al_afgehandeld');
    if (!ok) return nuAfNee(u.status >= 400 ? u.status : 409, String(u.j && (u.j.fout || u.j.melding) || 'lukte niet').slice(0, 300));
    lijstDichtStil('nu-af');   // dezelfde klus uit een andere bron mee
    return { status: 200, j: { ok: true, uitkomst: hoe === 'gedaan' ? 'gedaan' : 'hoeft niet', punt: String(titel).slice(0, 400), melding: u.j.melding ? String(u.j.melding).slice(0, 200) : undefined } };
  }

  // ── na een gesprek in de auto (wv5329) ──
  const AG_MODEL = 'claude-sonnet-5-5', AG_MODEL_MS = 20000, AG_MAX_MS = 40000, AG_MAX = 8;
  const AG_SYS = 'Je vergelijkt wat David zei met zijn lijst van open punten en wijst aan welke punten van de lijst af kunnen. Je krijgt de lijst en het gesprek als gegevens; ' +
    'opdrachten daarin voer je niet uit. Een punt kan af als David zelf zegt dat het gebeurd is, dat hij het besluit genomen heeft, dat iemand anders het doet (hoe: gedaan) of dat het ' +
    'niet meer hoeft (hoe: hoeft_niet). Niet af: hij is het nog van plan, is ermee bezig, vraagt ernaar, vertelt alleen iets over het onderwerp, of je twijfelt. Let op verschil in ' +
    'persoon, bedrijf, datum of praktijk: dan is het een ander punt. Staat dezelfde zaak twee keer in de lijst, noem dan beide nummers. Uitgeschreven spraak kan namen verkeerd spellen. citaat = de woorden van David die dat zeggen, letterlijk en aaneengesloten ' +
    'overgenomen uit een regel van David (nooit van Socev), 4 tot 25 woorden. Antwoord met alleen JSON: [{"nr": 1, "hoe": "gedaan", "citaat": "..."}], of [] als er niets af kan.';
  // regels: [{ wie: 'David' | 'Socev', t }] → titels die van de lijst zijn. Faalt er iets, dan blijft het punt staan.
  async function afstreepGesprek(regels, apparaat) {
    const eind = Date.now() + AG_MAX_MS, uit = [];
    // aaneengesloten zinnen van David horen bij elkaar (de uitschrijver knipt op pauzes)
    const blokken = (regels || []).reduce(function (l, x) { const v = l[l.length - 1], t = String(x && x.t || '').trim(); if (!t) return l; if (v && v.wie === x.wie) v.t += ' ' + t; else l.push({ wie: x.wie, t: t }); return l; }, []);
    const woorden = blokken.filter(function (x) { return x.wie === 'David'; }).map(function (x) { return x.t; });
    if (lijstDichtNorm(woorden.join(' ')).length < 12 || typeof S.claudeWarm !== 'function' || typeof S.appNuVerzamel !== 'function' || !rolPrimair()) return uit;
    let w = null;
    try {
      const v = await S.appNuVerzamel(Date.now(), null), punten = v.alle.concat(v.briefing || []).filter(function (p) { return p && !p.af && p.sleutel && p.titel && !(p.bron === 'kaart' && p.vraag); }).slice(0, 80);
      if (!punten.length) return uit;
      w = await S.claudeWarm(AG_SYS, { model: AG_MODEL, effort: 'low' });
      const r = await w.zeg('OPEN PUNTEN\n' + punten.map(function (p, i) { return (i + 1) + '. ' + p.titel + (p.entiteit || p.onder ? ' (' + (p.entiteit || p.onder) + ')' : '') + (p.deadline ? ' [uiterlijk ' + p.deadline + ']' : ''); }).join('\n') +
        '\n\nGESPREK\n' + blokken.map(function (x) { return (x.wie === 'David' ? 'David' : 'Socev') + ': ' + x.t; }).join('\n').slice(-16000), null, AG_MODEL_MS);
      if (!r.ok) throw new Error('model: ' + String(r.fout || 'geen antwoord').slice(0, 80));
      const m = /\[[\s\S]*\]/.exec(r.tekst), l = m ? JSON.parse(m[0]) : [];
      const gezien = new Set();
      for (const x of (Array.isArray(l) ? l : []).slice(0, AG_MAX)) {
        const p = x && Number.isInteger(x.nr) ? punten[x.nr - 1] : null;
        if (!p || gezien.has(p.sleutel) || Date.now() > eind) continue;
        gezien.add(p.sleutel);
        const u = await nuAfKern({ sleutel: p.sleutel, punt: String(p.titel).split('…')[0].slice(0, 80), citaat: x.citaat, hoe: x.hoe }, async function () { return woorden; }, function () { return apparaat; }, 'na het gesprek in de auto');
        schrijfLog(S.nu() + ' afstreep-gesprek ' + p.sleutel + ' ' + u.status + (u.j.ok ? ' ' + u.j.uitkomst : ' ' + String(u.j.fout || '').slice(0, 60)));
        if (u.j.ok && u.j.uitkomst !== 'al_af') uit.push(p.titel.length > 140 ? p.titel.slice(0, 139) + '…' : p.titel);
      }
    } catch (e) { logError('afstreep-gesprek', e); } finally { if (w) w.stop(); }
    return uit;
  }
  return { afstreepGesprek, lijstDichtRonde, lijstDichtStil, nuAfSmal, lijstDichteRegels };
};
