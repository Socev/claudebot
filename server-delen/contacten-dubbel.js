'use strict';
// server-delen/contacten-dubbel.js — nieuw deel (wv5401, idee 56 Contacten opruimen): GET /app/brain/contacten/dubbel (de voorstellen met
// Davids keuzes), GET /app/brain/contacten/stand (alleen de telling, voor de regel op Entiteiten & Personen) en POST /app/brain/contacten/keuze
// ({ ids: [groep…], keuze: 'samen' | 'laat' | 'open' }). Leest de nachtelijke spiegel secondbrain.contacten; bewaart alleen Davids keuze in
// APP_DATA/contacten-keuzes.json. Niets hier schrijft naar Google of naar de databank. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;
  const { APP_DATA, appLeesStreng, appSchrijfJson, appStuur, appTeller, appWeiger, logError, path, sbBeheerQuery } = S;
const appContactenDubbel = (function () {   // eigen bereik: de namen hieronder botsen niet met server.js
  const BESTAND = path.join(APP_DATA, 'contacten-keuzes.json');
  const M = (function () { try { return require(path.join(__dirname, 'contacten-dubbel.js')); } catch (e) { logError('contacten-dubbel', e); return null; } })();   // ontbreekt de module in de release, dan 404 en start de pod gewoon
  const VERS_MS = 10 * 60000;
  const SQL = "select json_build_object('contacten', (select json_agg(c) from (select resource_name, weergavenaam, bijnaam, organisatie, functie, telefoons, adressen, websites, groepen, verjaardag, notities, email_primair, telefoon_primair, telefoons_e164, emails_plat from secondbrain.contacten) c)," +
    " 'gekoppeld', (select json_agg(waarde) from secondbrain.knoop_handvat where soort = 'google' and status <> 'vervallen')) as j";
  let vers = { op: 0, lijst: null, per: new Map() }, loopt = null;
  async function haal() {
    const r = await sbBeheerQuery(SQL, { ms: 30000 });
    if (!r || !r.ok) throw new Error('contacten: ' + (r ? r.status : 'geen databank'));
    const j = (await r.json())[0].j, o = typeof j === 'string' ? JSON.parse(j) : j;
    if (!Array.isArray(o.contacten) || !o.contacten.length) throw new Error('contacten: leeg');   // een lege spiegel is een storing, geen opgeruimd adresboek
    vers = { op: Date.now(), lijst: M.maakLijst(o.contacten, o.gekoppeld || []), per: new Map(o.contacten.map(function (c) { return [c.resource_name, c]; })) };
    return vers.lijst;
  }
  function lijst() {
    if (vers.lijst && Date.now() - vers.op < VERS_MS) return Promise.resolve(vers.lijst);
    if (!loopt) loopt = haal().finally(function () { loopt = null; });
    return loopt;
  }
  const keuzes = function () { const k = appLeesStreng(BESTAND, { groepen: {} }); if (!k.groepen || typeof k.groepen !== 'object' || Array.isArray(k.groepen)) throw new Error('kapot: contacten-keuzes.json'); return k; };
  const telling = function (l, k) {
    const t = { zeker: 0, waarschijnlijk: 0, samen: 0, laat: 0 };
    l.groepen.forEach(function (g) { const v = k.groepen[g.id]; if (v) t[v.keuze]++; else t[g.klasse]++; });
    return Object.assign(t, { open: t.zeker + t.waarschijnlijk, kaarten: l.kaarten });
  };
  async function appContactenDubbel(req, res, a, route, d) {
    if (!M) return appWeiger(res, 404, 'Contacten opruimen zit niet in deze versie van de pod', 'contacten-dubbel ontbreekt');
    if (!appTeller('contacten-dubbel', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens contacten-dubbel');
    try {
      const l = await lijst();
      if (route === 'GET /app/brain/contacten/stand') { res._app.stil = true; return appStuur(res, 200, telling(l, keuzes())); }
      if (route === 'GET /app/brain/contacten/dubbel') {
        const k = keuzes(); res._app.stil = true;
        return appStuur(res, 200, { stand: telling(l, k), niet: l.niet, groepen: l.groepen.map(function (g) { const v = k.groepen[g.id]; return Object.assign({}, g, { keuze: v ? v.keuze : null }); }) });
      }
      const ids = d && Array.isArray(d.ids) ? Array.from(new Set(d.ids)) : [], keuze = d && d.keuze;
      if (!ids.length || ids.length > 1000 || !['samen', 'laat', 'open'].includes(keuze)) return appWeiger(res, 400, 'geen geldige keuze', 'contacten-keuze vorm');
      const per = new Map(l.groepen.map(function (g) { return [g.id, g]; }));
      if (!ids.every(function (i) { return typeof i === 'string' && per.has(i); })) return appWeiger(res, 409, 'de lijst is intussen veranderd; hij wordt opnieuw opgehaald', 'contacten-keuze onbekend');
      const k = keuzes(), op = new Date().toISOString();
      ids.forEach(function (i) {
        if (keuze === 'open') { delete k.groepen[i]; return; }
        const g = per.get(i); k.groepen[i] = { keuze: keuze, op: op, klasse: g.klasse, naam: g.samen.naam, kaarten: g.kaarten.map(function (x) { return x.id; }),
          vinger: M.keuzeVinger(g.kaarten.map(function (x) { return vers.per.get(x.id) || {}; })) };   // wat hij zag; is een kaart later veranderd, dan gaat samenvoegen niet door
      });
      appSchrijfJson(BESTAND, k);
      return appStuur(res, 200, { ok: true, stand: telling(l, k) });
    } catch (e) { logError('app-contacten-dubbel', e); return appWeiger(res, 503, 'je contacten zijn nu niet te lezen', 'contacten-dubbel fout'); }
  }
  return appContactenDubbel;
})();
  return { appContactenDubbel };
};
