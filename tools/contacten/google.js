'use strict';
// tools/contacten/google.js (wv5409): Davids Google-kaarten via het n8n-luik. roep(b) → { status, body }; de toets geeft een nagebouwde roep mee.
const M = require('./model.js');
function viaLuik(url, geheim) {
  return async function (b) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({}, b, { secret: geheim })), signal: AbortSignal.timeout(150000) });
    const t = await r.text(); let j; try { j = JSON.parse(t || '{}'); } catch (e) { j = { ruw: t.slice(0, 300) }; }
    return { status: r.status, body: j };
  };
}
function google(roep, haalFoto, wacht) {
  wacht = wacht || function (ms) { return new Promise(function (k) { setTimeout(k, ms); }); };
  // Google telt per minuut; 429 = niet uitgevoerd, dus na een minuut mag hetzelfde verzoek nog eens (gemeten 30-12-2026).
  // Niet bij weghalen en foto's: die kennen geen versiecontrole, dus daar kijkt de aanroeper eerst opnieuw
  const goed = async function (b) { let r = await roep(b); for (let i = 0; r.status === 429 && i < 6 && !['weg', 'foto', 'foto_weg'].includes(b.actie); i++) { await wacht(65000); r = await roep(b); } if (r.status !== 200) { const e = new Error('Google ' + b.actie + ': ' + r.status + ' ' + JSON.stringify((r.body && (r.body.error && r.body.error.message || r.body.message || r.body.fout)) || r.body || '').slice(0, 300)); e.status = r.status; throw e; } return r.body || {}; };
  const G = {
    recht: function () { return goed({ actie: 'recht' }).then(function (j) { return String(j.scope || ''); }); },
    groepen: async function () { const g = (await goed({ actie: 'groepen' })).contactGroups; if (!Array.isArray(g) || !g.length) throw new Error('Google groepen: leeg'); return g; },
    alles: async function () {
      const uit = []; let p, totaal;
      do { const j = await goed(p ? { actie: 'lijst', pagina: p } : { actie: 'lijst' }); if (!Array.isArray(j.connections)) throw new Error('Google lijst: geen kaarten'); uit.push.apply(uit, j.connections); totaal = j.totalItems; p = j.nextPageToken; } while (p);
      if (uit.length !== totaal || new Set(uit.map(function (x) { return x.resourceName; })).size !== uit.length) throw new Error('Google lijst: ' + uit.length + ' van ' + totaal + ' kaarten');
      return uit;
    },
    haal: async function (ids) {   // Map id → kaart, of null als Google zegt dat hij er niet is; elk ander antwoord is een fout
      const uit = new Map();
      for (let i = 0; i < ids.length; i += 50) {
        const j = await goed({ actie: 'haal', ids: ids.slice(i, i + 50) });
        (j.responses || []).forEach(function (r) {
          const code = r.httpStatusCode || (r.status && r.status.code ? 500 : 200);
          if (code === 404) uit.set(r.requestedResourceName, null); else if (code === 200 && r.person && r.person.resourceName === r.requestedResourceName) uit.set(r.requestedResourceName, r.person);
        });
      }
      ids.forEach(function (x) { if (!uit.has(x)) throw new Error('Google haal: geen duidelijk antwoord over een kaart'); });
      return uit;
    },
    een: async function (id) { return (await G.haal([id])).get(id); },
    foto: async function (kaart) { const u = M.fotoVan(kaart); if (!u) return null; const b = await haalFoto(u.replace(/=s\d+$/, '=s0')); if (!b || b.length < 50) throw new Error('foto niet te lezen'); return b; },
    bij: function (vers, inhoud, velden) {
      const k = { etag: vers.etag, metadata: { sources: vers.metadata.sources } }; velden.forEach(function (v) { if (inhoud[v]) k[v] = inhoud[v]; });
      return goed({ actie: 'bij', id: vers.resourceName, velden: velden, kaart: k });
    },
    maak: function (inhoud) { return goed({ actie: 'maak', kaart: inhoud }); },
    weg: function (id) { return goed({ actie: 'weg', id: id }); },
    fotoZet: function (id, b) { return goed({ actie: 'foto', id: id, foto: b.toString('base64') }); },
    fotoWeg: function (id) { return goed({ actie: 'foto_weg', id: id }); },
  };
  return G;
}
const fotoOphalen = async function (u) { if (!/^https:\/\/[a-z0-9]+\.googleusercontent\.com\//.test(u)) throw new Error('foto-adres niet van Google'); const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('foto: ' + r.status); return Buffer.from(await r.arrayBuffer()); };
module.exports = { google, viaLuik, fotoOphalen };
