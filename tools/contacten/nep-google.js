'use strict';
// tools/contacten/nep-google.js (wv5409): nagebouwde People API voor de toets, in het geheugen. Krijgt precies het verzoek dat de n8n-knoop maakt.
// Doet na wat Googles documentatie belooft: versiecontrole, alleen de genoemde velden vervangen, één naam/notitie/verjaardag, prullenbak. N.stuk = { bij, hoe }
// laat het n-de schrijfverzoek mislukken vóór ('voor') of ná ('na') de uitvoering. Hoe Google namen en foto's zelf bijstelt, weet alleen de proef.
const { verzoek } = require('./luik-verzoek.js');
const kloon = (x) => JSON.parse(JSON.stringify(x));
function nepGoogle(start) {
  const N = { kaarten: new Map(), prullenbak: new Map(), fotos: new Map(), groepen: ['myContacts', 'starred', 'a1', 'b2'], schrijf: 0, nr: 9000, versie: 0, stuk: null, log: [] };
  const SINGLE = ['names', 'biographies', 'birthdays', 'genders'];
  const af = (k) => { const u = kloon(k); u.etag = 'e' + ++N.versie; u.metadata = { sources: [{ type: 'CONTACT', id: 'x', etag: '#' + N.versie, updateTime: '2026-01-01T00:00:00Z' }], objectType: 'PERSON' };
    (u.names || []).forEach((n) => { n.displayName = n.unstructuredName = n.unstructuredName || [n.givenName, n.familyName].filter(Boolean).join(' '); });
    (u.phoneNumbers || []).forEach((t) => { const c = t.value.replace(/[^0-9+]/g, ''); if (c.length > 8) t.canonicalForm = c.replace(/^0/, '+31'); });
    Object.keys(u).forEach((v) => { if (Array.isArray(u[v])) u[v].forEach((e, i) => { if (v !== 'photos') e.metadata = { primary: i === 0, source: { type: 'CONTACT', id: 'x' } }; if (e.type) e.formattedType = e.type; }); if (Array.isArray(u[v]) && !u[v].length) delete u[v]; });
    const f = N.fotos.get(u.resourceName); u.photos = f ? [{ url: 'https://nep.googleusercontent.com/' + u.resourceName + '=s100', metadata: {} }] : [{ url: 'https://nep/standaard', default: true }];
    return u; };
  start.forEach((k) => N.kaarten.set(k.resourceName, af(k)));
  const fout = (status, message) => ({ status, body: { error: { message } } });
  function doe(r) {
    const u = new URL(r.url), b = r.body ? JSON.parse(r.body) : {}, m = /^\/v1\/(people\/c\d+):(\w+)$/.exec(u.pathname);
    if (r.method === 'GET') {
      if (u.pathname === '/v1/contactGroups') return { status: 200, body: { contactGroups: N.groepen.map((g) => ({ resourceName: 'contactGroups/' + g, name: g })) } };
      if (u.pathname === '/v1/people/me/connections') { const l = [...N.kaarten.values()], p = Number(u.searchParams.get('pageToken') || 0); return { status: 200, body: { connections: kloon(l.slice(p, p + 3)), totalItems: l.length, nextPageToken: p + 3 < l.length ? String(p + 3) : undefined } }; }
      if (u.pathname === '/v1/people:batchGet') return { status: 200, body: { responses: u.searchParams.getAll('resourceNames').map((x) => N.kaarten.has(x) ? { httpStatusCode: 200, person: kloon(N.kaarten.get(x)), requestedResourceName: x, status: {} } : { httpStatusCode: 404, requestedResourceName: x, status: { code: 5 } }) } };
      return fout(404, 'onbekend');
    }
    if (u.pathname === '/v1/people:createContact') { if (SINGLE.some((v) => (b[v] || []).length > 1)) return fout(400, 'singleton'); const id = 'people/c' + ++N.nr; N.kaarten.set(id, af(Object.assign({}, b, { resourceName: id }))); return { status: 200, body: kloon(N.kaarten.get(id)) }; }
    const id = m && m[1], k = N.kaarten.get(id); if (!k) return fout(404, 'not found');
    if (m[2] === 'updateContact') {
      const velden = u.searchParams.get('updatePersonFields').split(',');
      if (!b.metadata || b.metadata.sources[0].etag !== k.metadata.sources[0].etag) return fout(400, 'failedPrecondition');
      if (SINGLE.some((v) => (b[v] || []).length > 1)) return fout(400, 'singleton'); if (velden.includes('memberships') && !(b.memberships || []).length) return fout(400, 'memberships');
      const n = kloon(k); velden.forEach((v) => { if (b[v]) n[v] = b[v]; else delete n[v]; }); N.kaarten.set(id, af(n)); return { status: 200, body: kloon(N.kaarten.get(id)) };
    }
    if (m[2] === 'deleteContact') { N.prullenbak.set(id, k); N.kaarten.delete(id); return { status: 200, body: {} }; }
    if (m[2] === 'updateContactPhoto') { N.fotos.set(id, Buffer.from(b.photoBytes, 'base64')); N.kaarten.set(id, af(k)); return { status: 200, body: {} }; }
    if (m[2] === 'deleteContactPhoto') { N.fotos.delete(id); N.kaarten.set(id, af(k)); return { status: 200, body: {} }; }
    return fout(400, 'onbekend');
  }
  N.af = af;
  N.roep = async (b) => { const r = verzoek(kloon(b), true); if (r.method === 'GET') return doe(r);   // hetzelfde verzoek als de n8n-knoop maakt
    const i = ++N.schrijf, st = N.stuk && N.stuk.bij === i ? N.stuk.hoe : ''; if (st === 'voor') throw new Error('verbinding weg'); const a = doe(r); N.log.push(b.actie + ' ' + (b.id || '') + ' ' + a.status); if (st === 'na') throw new Error('geen antwoord'); return a; };
  N.foto = async (u) => N.fotos.get(/(people\/c\d+)=s0$/.exec(u)[1]);
  return N;
}
module.exports = nepGoogle;
