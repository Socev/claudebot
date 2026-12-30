'use strict';
// tools/contacten/model.js (wv5409, idee 56): wat er met Davids Google-kaarten gebeurt als hij Samenvoegen kiest. Puur: leest en schrijft niets.
// Invoer zijn hele kaarten zoals de People API ze geeft. Regel: niets van een kaart mag verloren gaan; past iets niet, dan gaat de groep niet door.
const crypto = require('crypto'), path = require('path');
const D = require(path.join(__dirname, '..', '..', 'contacten-dubbel.js'));

// velden die people.updateContact aanneemt: https://developers.google.com/people/api/rest/v1/people/updateContact
const VELDEN = ['addresses', 'biographies', 'birthdays', 'calendarUrls', 'clientData', 'emailAddresses', 'events', 'externalIds', 'genders', 'imClients', 'interests', 'locales', 'locations', 'memberships',
  'miscKeywords', 'names', 'nicknames', 'occupations', 'organizations', 'phoneNumbers', 'relations', 'sipAddresses', 'urls', 'userDefined'];
const EIGEN = new Set(['resourceName', 'etag', 'metadata', 'photos', 'coverPhotos', 'ageRanges', 'ageRange']);   // van Google zelf; de foto gaat apart
const AFGELEID = new Set(['metadata', 'formattedType', 'displayNameLastFirst', 'canonicalForm']);                  // rekent Google zelf uit
const plat = function (s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); };
const sorteer = function (o) { return Array.isArray(o) ? o.map(sorteer) : o && typeof o === 'object' ? Object.keys(o).sort().reduce(function (u, k) { u[k] = sorteer(o[k]); return u; }, {}) : o; };
const json = function (o) { return JSON.stringify(sorteer(o)); };
const sha = function (s) { return crypto.createHash('sha256').update(s).digest('hex'); };

function regel(veld, e) {   // één waarde zonder wat Google er zelf bij rekent
  const u = {}; Object.keys(e).forEach(function (k) { if (!AFGELEID.has(k)) u[k] = e[k]; });
  if (veld === 'names') delete u.displayName;
  return u;
}
// De inhoud van een kaart: alles wat David (of een app) erin zette. Hiermee wordt vergeleken en teruggezet.
function inhoud(p) {
  const u = {};
  Object.keys(p).sort().forEach(function (k) {
    if (EIGEN.has(k) || !Array.isArray(p[k]) || !p[k].length) return;
    if (!VELDEN.includes(k)) throw new Error('veld dat niet terug te zetten is: ' + k);   // dan liever stoppen dan iets kwijtraken
    u[k] = p[k].map(function (e) { return regel(k, e); });
    if (k === 'memberships') u[k] = u[k].filter(function (m) { return m.contactGroupMembership; }).map(function (m) { return { contactGroupMembership: { contactGroupResourceName: m.contactGroupMembership.contactGroupResourceName } }; }).sort(function (a, b) { return json(a) < json(b) ? -1 : 1; });
  });
  return u;
}
const kern = function (v, e) { const u = Object.assign({}, e); if (v === 'names') delete u.unstructuredName; if (typeof u.type === 'string') u.type = u.type.toLowerCase(); if (v === 'biographies') { delete u.contentType; u.value = String(u.value || '').trimEnd(); } return json(u); };
const los = function (i) { const u = {}; Object.keys(i).forEach(function (k) { u[k] = i[k].map(function (e) { return kern(k, e); }).sort(); }); return json(u); };   // volgorde binnen een veld telt niet: Google zet de hoofdwaarde vooraan
const zelfde = function (a, b) { return los(a) === los(b); };
const vinger = function (i) { return sha(json(i)); };
const fotoVan = function (p) { const f = (p.photos || []).find(function (x) { return x.url && !x.default; }); return f ? f.url : ''; };

// ── dezelfde omzetting als de knoop "Normaliseer contacten" van de nachtelijke spiegel, zodat het voorstel hetzelfde uitrekent als David zag ──
function e164(nummer, canoniek) {
  let s = (canoniek ? String(canoniek) : String(nummer || '')).replace(/[^0-9+]/g, ''); const c = s.replace(/[^0-9]/g, '');
  if (c.length < 3) return null; if (c.length < 8) return c;
  if (s.indexOf('00') === 0) s = '+' + s.slice(2);
  return s.charAt(0) === '+' ? s : s.charAt(0) === '0' ? '+31' + s.slice(1) : '+31' + s;
}
function spiegel(c, groepnamen) {
  const naam = (c.names || [])[0] || {}, org = (c.organizations || [])[0] || {}, j = ((c.birthdays || [])[0] || {}).date;
  const mails = (c.emailAddresses || []).filter(function (m) { return m.value; }), tels = (c.phoneNumbers || []).filter(function (t) { return t.value; }).map(function (t) { return { label: t.type || t.formattedType || '', waarde: t.value, e164: e164(t.value, t.canonicalForm) }; });
  const plat = mails.map(function (m) { return String(m.value).toLowerCase(); }), e = tels.map(function (t) { return t.e164; }).filter(Boolean), twee = function (n) { return String(n).padStart(2, '0'); };
  return { resource_name: c.resourceName, weergavenaam: naam.displayName || org.name || plat[0] || e[0] || '(geen naam)', bijnaam: ((c.nicknames || [])[0] || {}).value || null, organisatie: org.name || null, functie: org.title || null, telefoons: tels,
    adressen: (c.addresses || []).map(function (a) { return { label: a.type || '', volledig: a.formattedValue || '', straat: a.streetAddress || '', postcode: a.postalCode || '', plaats: a.city || '', land: a.country || '' }; }),
    websites: (c.urls || []).filter(function (u) { return u.value; }).map(function (u) { return { label: u.type || '', waarde: u.value }; }),
    groepen: (c.memberships || []).map(function (m) { const id = m.contactGroupMembership && m.contactGroupMembership.contactGroupResourceName; return !id || id === 'contactGroups/myContacts' || id === 'contactGroups/all' ? null : (groepnamen || {})[id] || id.replace('contactGroups/', ''); }).filter(Boolean),
    verjaardag: j && j.month && j.day ? (j.year || '-') + '-' + twee(j.month) + '-' + twee(j.day) : null, notities: ((c.biographies || [])[0] || {}).value || null,
    email_primair: plat[0] || null, telefoon_primair: e[0] || null, telefoons_e164: e, emails_plat: plat };
}

// ── samenvoegen ──
const LABEL = { mobiel: 'mobile', thuis: 'home', werk: 'work', overig: '', other: '', internet: '', unknown: '' };
const label = function (t) { const x = plat(t).toLowerCase(); return x in LABEL ? LABEL[x] : x; };
const nummerSleutel = function (e) { return e164(e.value, e.canonicalForm) || plat(e.value); };
// waarop twee waarden dezelfde zijn, en wat daarnaast nog kan verschillen
const SLEUTEL = { phoneNumbers: nummerSleutel, emailAddresses: function (e) { return plat(e.value).toLowerCase(); }, urls: function (e) { return plat(e.value); }, memberships: function (e) { return e.contactGroupMembership.contactGroupResourceName; } };
const LABELNAAM = { mobile: 'mobiel', home: 'thuis', work: 'werk' };

const heleNaam = function (n) { return plat([n.honorificPrefix, n.givenName, n.middleName, n.familyName, n.honorificSuffix].filter(Boolean).join(' ')); };
function naamVeld(naam, kaarten) {   // de gekozen naam als voor- en achternaam; staat hij zo al op een kaart, dan precies die
  const is = kaarten.map(function (k) { return (k.names || [])[0]; }).filter(Boolean);
  if (!is.length) return null;
  const zelf = is.find(function (n) { return plat(n.displayName) === naam; }); if (zelf) return regel('names', zelf);
  const n = D.naamDelen(naam), m = /^((?:[A-Z][a-z]?\.)+)\s+(.+)$/.exec(naam);
  if (m) return { givenName: m[1], familyName: m[2], unstructuredName: naam };
  if (!n.org && !n.mail && n.roep && naam.indexOf(n.roep + ' ') === 0) return { givenName: n.roep, familyName: naam.slice(n.roep.length + 1), unstructuredName: naam };
  return { givenName: naam, unstructuredName: naam };
}

// kaarten = hele kaarten van Google; ids = wat David koos; foto = { id: sha van de foto of '' }
// uit: { ok, reden } of { ok: true, blijft, weg, inhoud, velden, foto: id waarvan de foto komt of null, samen, extra: [wat erbij in de notitie kwam] }
function voegSamen(kaarten, gekoppeld, foto, groepId) {
  const nee = function (reden) { return { ok: false, reden: reden }; };
  if (kaarten.some(function (k) { return ((k.metadata || {}).sources || []).filter(function (s) { return s.type === 'CONTACT'; }).length !== 1; })) return nee('een kaart heeft niet precies één bron in Google Contacts');
  const l = D.maakLijst(kaarten.map(function (k) { return spiegel(k); }), gekoppeld).groepen;
  if (l.length !== 1 || l[0].kaarten.length !== kaarten.length || (groepId && l[0].id !== groepId)) return nee('de kaarten horen volgens de huidige gegevens niet meer bij elkaar');
  const s = l[0].samen, blijf = kaarten.find(function (k) { return k.resourceName === s.blijft; }), rij = [blijf].concat(kaarten.filter(function (k) { return k !== blijf; }));
  const in_ = rij.map(inhoud), uit = {}, extra = [];
  for (const v of VELDEN) {
    const alle = [].concat.apply([], in_.map(function (i) { return i[v] || []; })); if (!alle.length) continue;
    if (v === 'names') {
      const n = naamVeld(s.naam, rij); if (!n) continue; uit.names = [n];
      // Google laat een tussenvoegsel in het veld "tweede naam" weg uit de weergavenaam; die volle naam gaat dan mee in de notitie
      alle.forEach(function (e) { const h = heleNaam(e); if (e.middleName && h !== heleNaam(n) && s.notities.join(' ').indexOf(h) < 0) extra.push('Stond ook als: ' + h); });
      continue; }
    if (v === 'biographies') { if (alle.some(function (b) { return b.contentType && b.contentType !== 'TEXT_PLAIN'; })) return nee('een notitie met opmaak'); continue; }
    if (v === 'genders') { const g = Array.from(new Set(alle.map(json))); if (g.length > 1) return nee('twee verschillende geslachten'); uit.genders = [alle[0]]; continue; }
    if (v === 'birthdays') {
      const metJaar = alle.filter(function (b) { return b.date && b.date.year; }), kies = metJaar[0] || alle[0], d = kies.date;
      if (!d) { if (new Set(alle.map(json)).size > 1) return nee('twee verjaardagen die niet te vergelijken zijn'); uit.birthdays = [kies]; continue; }
      if (alle.some(function (b) { return !b.date || b.date.month !== d.month || b.date.day !== d.day || (b.date.year && b.date.year !== d.year); })) return nee('twee verschillende verjaardagen');
      uit.birthdays = [kies]; continue;
    }
    const bak = [], sl = SLEUTEL[v];
    alle.forEach(function (e) {
      if (!sl) {   // gewone waarde: weg als al haar gegevens al op één andere waarde staan ("Praktijk" naast "Praktijk, huisarts")
        const past = function (a, b) { return Object.keys(a).every(function (k) { return k === 'type' ? !label(a.type) || label(a.type) === label(b.type) : (typeof a[k] === 'string' ? plat(a[k]) === plat(b[k]) : json(a[k]) === json(b[k])); }); };
        if (bak.some(function (b) { return past(e, b); })) return;
        const i = bak.findIndex(function (b) { return past(b, e); }); if (i >= 0) bak[i] = e; else bak.push(e); return;
      }
      const b = bak.find(function (x) { return sl(x) === sl(e); });
      if (!b) { bak.push(Object.assign({}, e)); return; }
      const lb = label(b.type), le = label(e.type);
      if (le && !lb) { b.type = e.type; } else if (le && le !== lb) { extra.push(plat(e.value) + ' stond ook als: ' + (LABELNAAM[le] || plat(e.type))); }
      if (e.displayName && !b.displayName) b.displayName = e.displayName; else if (e.displayName && plat(e.displayName) !== plat(b.displayName) && s.naam !== plat(e.displayName) && s.notities.join(' ').indexOf(plat(e.displayName)) < 0) extra.push(plat(e.value) + ' stond op naam van: ' + plat(e.displayName));
    });
    uit[v] = v === 'memberships' ? bak.sort(function (a, b) { return json(a) < json(b) ? -1 : 1; }) : bak;
  }
  const noot = s.notities.slice(); const x = Array.from(new Set(extra)); if (x.length) noot.push(x.join('\n'));
  if (noot.length) uit.biographies = [{ value: noot.join('\n\n'), contentType: 'TEXT_PLAIN' }];
  const f = Array.from(new Set(rij.map(function (k) { return (foto || {})[k.resourceName] || ''; }).filter(Boolean))); if (f.length > 1) return nee('twee verschillende foto\'s');
  const bron = f.length && !(foto || {})[blijf.resourceName] ? rij.find(function (k) { return foto[k.resourceName]; }).resourceName : null;
  const mist = dekking(kaarten, uit); if (mist.length) return nee('er zou iets verloren gaan: ' + mist.map(function (m) { return m.veld; }).join(', '));
  return { ok: true, blijft: blijf.resourceName, weg: rij.slice(1).map(function (k) { return k.resourceName; }), inhoud: uit, velden: verschil(inhoud(blijf), uit), foto: bron, samen: s, extra: x };
}
const verschil = function (van, naar) { return VELDEN.filter(function (v) { return json((van[v] || [])) !== json((naar[v] || [])); }); };

// Staat elk gegeven van elke kaart op het resultaat? Los van voegSamen geschreven: elk veld van elke waarde wordt teruggezocht. Uit: wat ontbreekt.
function dekking(kaarten, uit) {
  const mist = [], noot = plat(((uit.biographies || [])[0] || {}).value), n0 = (uit.names || [])[0] || {}, naam = heleNaam(n0), kaal0 = plat(n0.unstructuredName);
  kaarten.forEach(function (k) {
    Object.keys(k).forEach(function (v) {
      if (EIGEN.has(v) || !Array.isArray(k[v])) return;
      k[v].forEach(function (e) {
        const weg = function (wat) { mist.push({ kaart: k.resourceName, veld: v, wat: wat }); }, op = uit[v] || [];
        if (v === 'names') { const h = plat(e.displayName);
          if (h && naam !== h && kaal0 !== h && noot.indexOf(h) < 0) weg('naam');
          Object.keys(e).forEach(function (d) { if (d !== 'metadata' && d !== 'displayNameLastFirst' && typeof e[d] === 'string' && (/^phonetic/.test(d) ? n0[d] !== e[d] : [h, naam, noot].every(function (t) { return t.toLowerCase().replace(/[ ,]/g, '').indexOf(plat(e[d]).toLowerCase().replace(/[ ,]/g, '')) < 0; }))) weg(d); }); return; }
        if (v === 'biographies') { if (noot.indexOf(plat(e.value)) < 0) weg('notitie'); return; }
        if (v === 'memberships') { const g = e.contactGroupMembership && e.contactGroupMembership.contactGroupResourceName; if (g && !op.some(function (o) { return o.contactGroupMembership.contactGroupResourceName === g; })) weg(g); return; }
        if (v === 'birthdays') { if (!op.some(function (o) { return !e.date || (o.date && o.date.month === e.date.month && o.date.day === e.date.day && (!e.date.year || o.date.year === e.date.year)); })) weg('datum'); return; }
        const kaal = function (d, w) { return v === 'phoneNumbers' && d === 'value' ? String(w).replace(/[^0-9]/g, '').replace(/^(?:00)?31(?=\d{9}$)/, '0').replace(/^00/, '').replace(/^([1-9]\d{8})$/, '0$1') : v === 'emailAddresses' && d === 'value' ? plat(w).toLowerCase() : typeof w === 'string' ? plat(w) : json(w); };
        const goed = op.some(function (o) { return Object.keys(e).every(function (d) {
          if (d === 'metadata' || d === 'formattedType' || d === 'canonicalForm') return true;
          if (d === 'type') { const a = label(e.type), b = label(o.type); return !a || a === b || noot.indexOf(plat(e.value) + ' stond ook als: ' + (LABELNAAM[a] || plat(e.type))) >= 0; }
          if (d === 'displayName') return kaal(d, e[d]) === kaal(d, o[d]) || naam === plat(e.displayName) || noot.indexOf(plat(e.displayName)) >= 0;
          return kaal(d, e[d]) === kaal(d, o[d]); }); });
        if (!goed) weg(plat(e.value || e.formattedValue || e.name || e.key || json(e)).slice(0, 80));
      });
    });
  });
  return mist;
}
module.exports = { VELDEN, inhoud, zelfde, vinger, json, sha, fotoVan, spiegel, voegSamen, verschil, dekking, heleNaam };
