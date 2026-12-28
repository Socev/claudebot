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
//     Besluiten en gevoelige kaarten niet: die doet David zelf.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VV, appN8nRijen, appN8nZend, appStaat, appYmd, dlDroog, dlRegister, fs, jobs, logError, rolPrimair, schrijfLog } = S;
  // via S.<naam> (bestaat pas later in server.js): APP_PORTIE_LEES, APP_PORTIE_TABEL, DL_LIJSTJE, appActieRoute, appAudit, appLogLees, appVjPunten, appVjZichtbaar, appVoorJouKeuze, doorgeefEigenTekst, nu, telDoenKaart, telViaApp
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

  let ldBezig = null, ldNogEens = false;
  function lijstDichtRonde() {
    if (ldBezig) { ldNogEens = true; return ldBezig; }   // een beurt die sloot terwijl de ronde al las: daarna nog één keer
    ldBezig = (async function () {
      let weg = 0;
      do {
        ldNogEens = false;
        if (!rolPrimair()) break;
        const vandaag = appYmd(Date.now());
        for (const u of await lijstDichteRegels(await appN8nRijen(S.APP_PORTIE_TABEL, null, S.APP_PORTIE_LEES), vandaag)) {
          if (!rolPrimair()) break;
          // alleen als hij nog open is: een tik van David die er net tussen kwam wint
          await appN8nZend('PATCH', '/data-tables/' + S.APP_PORTIE_TABEL + '/rows/update', { filter: { type: 'and', filters: [
            { columnName: 'id', condition: 'eq', value: u.rij.id }, { columnName: 'status', condition: 'eq', value: 'open' }] }, data: { status: 'verbruikt' } });
          weg++;
          schrijfLog(S.nu() + ' lijst-dicht ' + vandaag + '#' + u.rij.positie + ' ' + u.waarom);
        }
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

  // Davids eigen woorden: deze beurt (zelf begonnen, hoofdkanaal) en de laatste 24 uur uit het app-log. null = geen beurt van David.
  async function nuAfWoorden(beurt) {
    if (typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return null;
    const j = jobs[beurt];
    if (!j || j.status !== 'running' || j.agent || j.agent_job || !j.app || j.app.zelf || j.app.kanaal !== 'hoofd') return null;
    const anders = j.app.soort === 'knop' && j.app.anders;
    if (['bericht', 'tel', 'zoek'].indexOf(j.app.soort) < 0 && !anders) return null;
    const uit = [S.doorgeefEigenTekst({ soort: anders ? 'anders' : j.app.soort, tekst: String((anders ? j.app.anders : j.app.tekst) || '') })];
    try {
      const grens = Date.now() - NU_AF_WOORDEN_MS;
      (await S.appLogLees('hoofd')).forEach(function (x) { if (Date.parse(x.getypt || x.t) >= grens) uit.push(S.doorgeefEigenTekst(x)); });
    } catch (e) { if (!(e && e.code === 'ENOENT')) logError('nu-af', e); }
    return uit.filter(Boolean);
  }
  const nuAfNee = function (status, fout, x) { return { status: status, j: Object.assign({ ok: false, fout: fout }, x || {}) }; };
  // POST /smal/nu-af { sleutel: 'a:<datum>:<positie>' | 'k:<id>', punt: '<begin van de titel>', hoe: gedaan | hoeft_niet, citaat, beurt }
  async function nuAfSmal(d) {
    d = d || {};
    const hoe = String(d.hoe || 'gedaan');
    if (!Object.hasOwn(NU_AF_HOE, hoe)) return nuAfNee(400, 'hoe is gedaan of hoeft_niet');
    const m = /^(?:a:(\d{4}-\d{2}-\d{2}):([1-9]\d{0,8})|k:([1-9]\d{0,8}))$/.exec(String(d.sleutel || ''));
    if (!m) return nuAfNee(400, 'sleutel is a:<datum>:<nummer> of k:<nummer>, zoals nu.py hem noemt');
    const punt = lijstDichtNorm(d.punt), citaat = lijstDichtNorm(d.citaat);
    if (punt.length < 8) return nuAfNee(400, 'punt: het begin van de titel zoals nu.py hem noemt (minstens 8 tekens)');
    if (citaat.length < 4) return nuAfNee(400, 'citaat: Davids eigen woorden waarmee hij dit punt afhandelde');
    const woorden = await nuAfWoorden(d.beurt);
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
    const a = { id: jobs[d.beurt].app.apparaat || 'socev' };
    let u, route;
    if (m[1]) {
      const rij = (await appN8nRijen(S.APP_PORTIE_TABEL, null, S.APP_PORTIE_LEES)).find(function (r) { return r && r.datum === m[1] && Number(r.positie) === Number(m[2]); });
      if (!rij) return nuAfNee(404, 'dit punt staat niet in het lijstje; lees nu.py opnieuw');
      if (!past(rij.regel) && !past(rij.titel)) return nuAfNee(409, 'bij dit nummer hoort een ander punt; lees nu.py opnieuw');
      if (!geldOk(rij.titel || rij.regel)) return nuAfNee(409, GELD_FOUT);
      if (rij.keuze || rij.status !== 'open') return { status: 200, j: { ok: true, uitkomst: 'al_af', punt: rij.titel } };
      route = '/app/actie';
      u = await S.telViaApp(S.appActieRoute, [null, a, { datum: m[1], positie: Number(m[2]), keuze: NU_AF_HOE[hoe].actie }]);
    } else {
      appStaat.vjCache = null;
      const p = (await S.appVjPunten()).find(function (x) { return x && x.id === Number(m[3]); });
      if (!p) return nuAfNee(404, 'deze kaart staat niet in Voor jou; lees nu.py opnieuw');
      if (!past(p.titel)) return nuAfNee(409, 'bij dit nummer hoort een andere kaart; lees nu.py opnieuw');
      if (!geldOk(p.titel)) return nuAfNee(409, GELD_FOUT);
      if (p.status !== 'open' && p.status !== 'later') return { status: 200, j: { ok: true, uitkomst: 'al_af', punt: p.titel } };
      const k = S.telDoenKaart(p);
      if (!k || k.gevoelig) return nuAfNee(409, 'deze kaart doet David zelf (een besluit of iets gevoeligs); zeg hem dat hij hem in Voor jou afhandelt');
      route = '/app/voor-jou/keuze';
      u = await S.telViaApp(S.appVoorJouKeuze, [null, a, { id: p.id, keuze: NU_AF_HOE[hoe].kaart, van: 'open' }]);
    }
    S.appAudit({ route: route, m: 'SOCEV', status: u.status, apparaat: a.id, reden: 'nu-af ' + hoe + ' in beurt ' + d.beurt + ': ' + (u.reden || '') });
    const ok = u.status === 200 && u.j && (u.j.ok === true || u.j.uitkomst === 'al_afgehandeld');
    if (!ok) return nuAfNee(u.status >= 400 ? u.status : 409, String(u.j && (u.j.fout || u.j.melding) || 'lukte niet').slice(0, 300));
    lijstDichtStil('nu-af');   // dezelfde klus uit een andere bron mee
    return { status: 200, j: { ok: true, uitkomst: hoe === 'gedaan' ? 'gedaan' : 'hoeft niet', melding: u.j.melding ? String(u.j.melding).slice(0, 200) : undefined } };
  }
  return { lijstDichtRonde, lijstDichtStil, nuAfSmal, lijstDichteRegels };
};
