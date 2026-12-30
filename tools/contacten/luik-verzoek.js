// Code-knoop "Bouw verzoek" van AI - Contacten-luik (n8n) én van de nagebouwde Google in de toets: één bron, dus wat getoetst is, is wat draait (wv5409).
// De aanroeper kiest een actie, nooit een adres. SCHRIJVEN staat uit tot Davids Ja; luik-bouw.py zet hem om.
const SCHRIJVEN = false;
const LEES = 'addresses,ageRanges,biographies,birthdays,calendarUrls,clientData,coverPhotos,emailAddresses,events,externalIds,genders,imClients,interests,locales,locations,memberships,metadata,miscKeywords,names,nicknames,occupations,organizations,phoneNumbers,photos,relations,sipAddresses,skills,urls,userDefined';
const SCHRIJF = ['addresses', 'biographies', 'birthdays', 'calendarUrls', 'clientData', 'emailAddresses', 'events', 'externalIds', 'genders', 'imClients', 'interests', 'locales', 'locations', 'memberships', 'miscKeywords', 'names', 'nicknames', 'occupations', 'organizations', 'phoneNumbers', 'relations', 'sipAddresses', 'urls', 'userDefined'];
function verzoek(b, schrijven) {
  const P = 'https://people.googleapis.com/v1/', id = function (x) { return /^people\/c[0-9]{1,30}$/.test(String(x)); }, L = 'READ_SOURCE_TYPE_CONTACT', V = encodeURIComponent(LEES);
  const uit = function (method, url, body) { return { method: method, url: url, body: body ? JSON.stringify(body) : '' }; }, nee = function (w) { throw new Error(w); };
  if (b.actie === 'recht') return uit('GET', 'https://www.googleapis.com/oauth2/v3/tokeninfo');
  if (b.actie === 'groepen') return uit('GET', P + 'contactGroups?pageSize=1000&groupFields=clientData,groupType,memberCount,metadata,name');
  if (b.actie === 'lijst') return uit('GET', P + 'people/me/connections?pageSize=500&sources=' + L + '&personFields=' + V + (b.pagina ? '&pageToken=' + encodeURIComponent(String(b.pagina)) : ''));
  if (b.actie === 'haal' && Array.isArray(b.ids) && b.ids.length && b.ids.length <= 50 && b.ids.every(id)) return uit('GET', P + 'people:batchGet?sources=' + L + '&personFields=' + V + b.ids.map(function (x) { return '&resourceNames=' + encodeURIComponent(x); }).join(''));
  if (!schrijven) nee('schrijven staat uit');
  const p = b.kaart || {}, velden = Object.keys(p).filter(function (k) { return k !== 'etag' && k !== 'metadata'; });
  if (velden.some(function (k) { return !SCHRIJF.includes(k) || !Array.isArray(p[k]); })) nee('veld mag niet');
  if (b.actie === 'maak' && velden.length) return uit('POST', P + 'people:createContact?sources=' + L + '&personFields=' + V, p);
  if (!id(b.id)) nee('geen geldige kaart');
  if (b.actie === 'bij') {
    const m = b.velden; if (!Array.isArray(m) || !m.length || !m.every(function (v) { return SCHRIJF.includes(v); }) || velden.some(function (v) { return !m.includes(v); })) nee('velden kloppen niet');
    if (!p.etag || !p.metadata || !Array.isArray(p.metadata.sources) || !p.metadata.sources.some(function (s) { return s.type === 'CONTACT' && s.etag; })) nee('bijwerken zonder versie van de kaart');
    return uit('PATCH', P + b.id + ':updateContact?updatePersonFields=' + m.join(',') + '&sources=' + L + '&personFields=' + V, p);
  }
  if (b.actie === 'weg') return uit('DELETE', P + b.id + ':deleteContact');
  if (b.actie === 'foto' && /^[A-Za-z0-9+/]+=*$/.test(String(b.foto || ''))) return uit('PATCH', P + b.id + ':updateContactPhoto', { photoBytes: b.foto });
  if (b.actie === 'foto_weg') return uit('DELETE', P + b.id + ':deleteContactPhoto');
  return nee('onbekende actie');
}
if (typeof module !== 'undefined' && module.exports) module.exports = { verzoek: verzoek };
