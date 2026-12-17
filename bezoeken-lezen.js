'use strict';
// wv4896 (17-12-2026): Socev beantwoordt "hoe vaak is Spoed bezocht?" zelf. Sinds 17-12 (wv4894, Davids Ja) telt Cloudflare Web Analytics
// de bezoeken op spoed.dokterschaap.nl (OVIS Spoed). Socev (uid socev) heeft geen Cloudflare-sleutel; dit is de leeskant van
// POST /smal/bezoeken {site?: 'spoed', dagen?: 1..90 (standaard 7)}. Alleen lezen: één vaste GraphQL-query (rumPageloadEventsAdaptiveGroups)
// op het account, met de host uit de VASTE lijst SITES hieronder (nooit een host van de beller). De sleutel zit alleen in io.post (server.js,
// smalCf) en komt hier niet binnen.
// Gemeten 17-12 (wv4896): over een venster van ± 8 dagen of meer gaat Cloudflare steekproeven (avg.sampleInterval 10: 10 i.p.v. 43
// weergaven). Daarom vragen we in blokken van 7 dagen op; zegt Cloudflare toch sampleInterval > 1, dan rekenen we op (getal × interval)
// en staat 'geschat: true' in het antwoord. Dagen zijn Nederlandse kalenderdagen (uurgroepen in UTC, offset is altijd hele uren).
// io: { post(body) -> Promise<{status, j}>, account, heeftSleutel?() -> bool, nuMs?() -> ms }

const SITES = {
  spoed: { host: 'spoed.dokterschaap.nl', naam: 'OVIS Spoed', telt_sinds: '2026-12-17',
    opmerking: 'Cloudflare telt vanaf 17-12-2026; die eerste dag is vooral eigen proefbezoek.' }
};
const MAX_DAGEN = 90;
const BLOK_DAGEN = 7;
const CACHE_MS = 10 * 60 * 1000;
const UUR = 3600 * 1000;
const QUERY = 'query($a:String!,$h:String!,$van:Time!,$tot:Time!){viewer{accounts(filter:{accountTag:$a}){' +
  'rumPageloadEventsAdaptiveGroups(limit:1000,filter:{datetime_geq:$van,datetime_lt:$tot,requestHost:$h},orderBy:[datetimeHour_ASC])' +
  '{count sum{visits} avg{sampleInterval} dimensions{datetimeHour}}}}}';

function amsDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function amsUur(ms) { return Number(new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false })); }
function amsTijd(ms) { return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour12: false }).slice(0, 16); }
// Middernacht Nederlandse tijd van dag ymd, in UTC-ms (winter +1, zomer +2).
function amsMiddernacht(ymd) {
  const basis = Date.parse(ymd + 'T00:00:00Z');
  for (const h of [1, 2, 0]) { const t = basis - h * UUR; if (amsDag(t) === ymd && amsUur(t) === 0) return t; }
  throw new Error('geen middernacht voor ' + ymd);
}
function dagErbij(ymd, n) { const d = new Date(Date.parse(ymd + 'T12:00:00Z') + n * 24 * UUR); return d.toISOString().slice(0, 10); }
function maandagVan(ymd) { const wd = new Date(Date.parse(ymd + 'T12:00:00Z')).getUTCDay(); return dagErbij(ymd, -((wd + 6) % 7)); }
function getal(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

function maak(io) {
  const nuMs = io.nuMs || function () { return Date.now(); };
  const cache = new Map();

  async function haal(site, vanMs, totMs) {
    // per Nederlandse dag: { w: weergaven, b: bezoeken }; geschat = Cloudflare gaf een steekproef
    const perDag = new Map(); let geschat = false;
    for (let b = vanMs; b < totMs; b += BLOK_DAGEN * 24 * UUR) {
      const e = Math.min(totMs, b + BLOK_DAGEN * 24 * UUR);
      const r = await io.post({ query: QUERY, variables: { a: io.account, h: site.host, van: new Date(b).toISOString(), tot: new Date(e).toISOString() } });
      const j = r && r.j;
      if (!r || r.status !== 200 || !j || (Array.isArray(j.errors) && j.errors.length)) {
        const m = j && Array.isArray(j.errors) && j.errors[0] && j.errors[0].message;
        throw new Error('Cloudflare gaf ' + (m ? String(m).slice(0, 160) : 'HTTP ' + (r ? r.status : 'geen antwoord')));
      }
      const acc = j.data && j.data.viewer && Array.isArray(j.data.viewer.accounts) ? j.data.viewer.accounts[0] : null;
      const rijen = acc && Array.isArray(acc.rumPageloadEventsAdaptiveGroups) ? acc.rumPageloadEventsAdaptiveGroups : null;
      if (!rijen) throw new Error('Cloudflare gaf geen tabel terug');
      for (const g of rijen) {
        const t = Date.parse(g && g.dimensions && g.dimensions.datetimeHour);
        if (!Number.isFinite(t)) continue;
        const iv = Math.max(1, getal(g.avg && g.avg.sampleInterval) || 1);
        if (iv > 1) geschat = true;
        const dag = amsDag(t), o = perDag.get(dag) || { w: 0, b: 0 };
        o.w += getal(g.count) * iv; o.b += getal(g.sum && g.sum.visits) * iv;
        perDag.set(dag, o);
      }
    }
    return { perDag: perDag, geschat: geschat };
  }

  async function actie(d) {
    d = d || {};
    const siteId = d.site === undefined ? 'spoed' : d.site;
    if (typeof siteId !== 'string' || !Object.hasOwn(SITES, siteId)) return { ok: false, fout: 'onbekende site; bekend: ' + Object.keys(SITES).join(', ') };
    const dagen = d.dagen === undefined ? 7 : (typeof d.dagen === 'string' && /^\d{1,3}$/.test(d.dagen) ? Number(d.dagen) : d.dagen);
    if (!Number.isInteger(dagen) || dagen < 1 || dagen > MAX_DAGEN) return { ok: false, fout: 'dagen = geheel getal 1..' + MAX_DAGEN };
    if (io.heeftSleutel && !io.heeftSleutel()) return { ok: false, fout: 'de pod heeft geen Cloudflare-sleutel' };
    const site = SITES[siteId];
    const nu = nuMs(), vandaag = amsDag(nu);
    // altijd minstens 7 dagen ophalen (één blok), zodat vandaag, deze week en de laatste 7 dagen er altijd bij staan
    const haalDagen = Math.max(dagen, BLOK_DAGEN);
    const eerste = dagErbij(vandaag, -(haalDagen - 1));
    const sleutel = siteId + '|' + haalDagen + '|' + vandaag;
    let c = cache.get(sleutel);
    if (!c || nu - c.op > CACHE_MS) {
      c = { op: nu, u: await haal(site, amsMiddernacht(eerste), nu) };
      cache.set(sleutel, c);
      if (cache.size > 50) cache.delete(cache.keys().next().value);
    }
    const pd = c.u.perDag;
    const som = function (van, tot) {
      let b = 0, w = 0;
      for (let x = van; x <= tot; x = dagErbij(x, 1)) { const o = pd.get(x); if (o) { b += o.b; w += o.w; } }
      return { bezoeken: Math.round(b), weergaven: Math.round(w) };
    };
    const van = dagErbij(vandaag, -(dagen - 1));
    const perDag = [];
    for (let x = van; x <= vandaag; x = dagErbij(x, 1)) {
      if (x < site.telt_sinds) continue;
      const o = pd.get(x) || { b: 0, w: 0 };
      perDag.push({ datum: x, bezoeken: Math.round(o.b), weergaven: Math.round(o.w) });
    }
    const u = {
      ok: true, site: siteId, naam: site.naam, host: site.host, dagen: dagen, van: van, tot: vandaag,
      per_dag: perDag, totaal: som(van, vandaag),
      vandaag: som(vandaag, vandaag), deze_week: Object.assign({ vanaf: maandagVan(vandaag) }, som(maandagVan(vandaag), vandaag)),
      laatste_7_dagen: som(dagErbij(vandaag, -6), vandaag),
      telt_sinds: site.telt_sinds, opmerking: site.opmerking, geschat: c.u.geschat,
      opgehaald: amsTijd(c.op), link: 'https://dash.cloudflare.com/' + io.account + '/web-analytics',
      uitleg: 'bezoeken = visits (een bezoek dat van buiten de site begint), weergaven = paginaweergaven'
    };
    return u;
  }
  return { actie: actie };
}

module.exports = { maak: maak, SITES: SITES, MAX_DAGEN: MAX_DAGEN, QUERY: QUERY, _amsMiddernacht: amsMiddernacht };
