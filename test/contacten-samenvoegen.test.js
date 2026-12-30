'use strict';
// wv5409: samenvoegen en terugzetten tegen een nagebouwde People API. Alle namen, nummers en adressen zijn verzonnen.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const D = require('../contacten-dubbel.js'), M = require('../tools/contacten/model.js'), { google } = require('../tools/contacten/google.js'), { verzoek } = require('../tools/contacten/luik-verzoek.js'), nepGoogle = require('../tools/contacten/nep-google.js'), werk = require('../tools/contacten/werk.js');
const kloon = (x) => JSON.parse(JSON.stringify(x));
const M1 = '+31600000001', M2 = '+31600000002', V = '+31330000001', E = 'x@thuis.invalid';

const tel = (value, type) => (type ? { value, type } : { value }), lid = (...g) => g.map((x) => ({ contactGroupMembership: { contactGroupResourceName: 'contactGroups/' + x } }));
const naam = (givenName, familyName, m) => [Object.assign({ givenName, unstructuredName: [givenName, familyName].filter(Boolean).join(' ') }, familyName ? { familyName } : {}, m)];
const FOTO = Buffer.alloc(200, 7), FOTO2 = Buffer.alloc(200, 9);
function adresboek() {
  return [
    { resourceName: 'people/c1', names: naam('A.B.', 'Verzonnen', { middleName: 'van', honorificSuffix: 'arts' }), phoneNumbers: [tel('06 00000001', 'mobile'), tel('033 0000001', 'WORK')], emailAddresses: [{ value: 'Werk@praktijk.invalid', type: 'work', displayName: 'Balie' }], biographies: [{ value: 'Notitie een\nregel twee', contentType: 'TEXT_PLAIN' }], organizations: [{ name: 'Bedacht' }], memberships: lid('a1', 'myContacts'), userDefined: [{ key: 'agb', value: '123' }], birthdays: [{ date: { month: 2, day: 3 } }] },
    { resourceName: 'people/c2', names: naam('Anna', 'Verzonnen'), phoneNumbers: [tel(M1, 'Privé'), tel(M2)], emailAddresses: [{ value: 'werk@praktijk.invalid', displayName: 'Mw. Anders' }, { value: E, type: 'home' }], organizations: [{ name: 'Bedacht', title: 'huisarts' }], addresses: [{ streetAddress: 'Proefweg 1', city: 'Nergens', formattedValue: 'Proefweg 1\nNergens', type: 'home' }], memberships: lid('b2', 'myContacts', 'starred'), birthdays: [{ date: { year: 1980, month: 2, day: 3 } }], relations: [{ person: 'Bo', type: 'spouse' }], events: [{ date: { month: 5, day: 6 }, type: 'In dienst' }], nicknames: [{ value: 'An' }] },
    { resourceName: 'people/c3', names: naam('Verzonnen,', 'A.'), phoneNumbers: [tel('+31 6 00000001')], memberships: lid('myContacts') },
    { resourceName: 'people/c4', names: naam('Dirk', 'Bedacht'), phoneNumbers: [tel(V)], memberships: lid('myContacts') },
    { resourceName: 'people/c5', names: naam('Carla', 'Proef'), phoneNumbers: [tel('+31600000005', 'mobile')], urls: [{ value: 'https://proef.invalid' }], memberships: lid('myContacts') },
    { resourceName: 'people/c6', names: naam('Carla', 'Proef'), phoneNumbers: [tel('0600000005', 'MOBILE')], emailAddresses: [{ value: 'c@thuis.invalid' }], memberships: lid('myContacts') }];
}
const map = () => fs.mkdtempSync(path.join(os.tmpdir(), 'contacten-'));
const gn = Object.fromEntries(['myContacts', 'starred', 'a1', 'b2'].map((g) => ['contactGroups/' + g, g]));
function opzet(N, kop, dir) {
  const rijen = [...N.kaarten.values()].map((k) => M.spiegel(k, gn)), per = new Map(rijen.map((r) => [r.resource_name, r])), keuzes = {};
  D.maakLijst(rijen, kop || []).groepen.forEach((g) => { const ids = g.kaarten.map((k) => k.id); keuzes[g.id] = { keuze: 'samen', kaarten: ids, vinger: D.keuzeVinger(ids.map((i) => per.get(i))) }; });
  const o = { keuzes, dir: dir || map(), kop: kop || [] }; o.nieuw = () => werk({ g: google(N.roep, N.foto, async () => {}), map: o.dir, keuzes: () => o.keuzes, gekoppeld: async () => o.kop, wacht: async () => {} }); o.W = o.nieuw(); return o;
}
const foto = (N, id, b) => { N.fotos.set(id, b); N.kaarten.set(id, N.af(N.kaarten.get(id))); };
const beeld = (N) => [...N.kaarten.values()].map((k) => M.json({ i: M.inhoud(k), f: N.fotos.has(k.resourceName) ? M.sha(N.fotos.get(k.resourceName)) : '' })).sort();

test('niets gaat verloren: elk veld van elke kaart staat op het resultaat, het voorstel is wat David zag', async () => {
  const N = nepGoogle(adresboek()), o = opzet(N), l = await o.W.droog(); assert.equal(l.length, 2); const g = l.find((x) => x.kaarten.length === 3); assert.ok(g.ok, g.reden); assert.equal(N.schrijf, 0);
  assert.deepEqual(M.dekking(g.kaarten, g.inhoud), []); const n = g.inhoud.biographies[0].value;
  assert.match(n, /Notitie een\nregel twee/); assert.match(n, /Stond ook als: A\.B\. van Verzonnen arts/); assert.match(n, /stond op naam van: (?:Mw\. Anders|Balie)/); assert.equal(g.inhoud.phoneNumbers.length, 3); assert.equal(g.inhoud.organizations.length, 1); assert.equal(g.inhoud.birthdays[0].date.year, 1980); assert.equal(g.inhoud.userDefined.length, 1);
  assert.equal(g.inhoud.memberships.length, 4); assert.equal(g.inhoud.names[0].givenName, 'Anna'); assert.equal(g.inhoud.relations.length, 1); assert.equal(g.inhoud.events.length, 1);
  // de toets op verlies werkt zelf ook: haal van het resultaat één ding af en hij ziet het
  for (const v of Object.keys(g.inhoud)) { const x = kloon(g.inhoud); if (v === 'names') x.biographies = []; x[v] = x[v].slice(1); assert.ok(M.dekking(g.kaarten, x).length > 0, v); }
});
test('wat niet past gaat niet door: verjaardag, foto, geslacht, onbekend veld', async () => {
  const twee = (a, b) => { const k = adresboek().slice(4); Object.assign(k[0], a); Object.assign(k[1], b); return k; };
  const uit = async (k, na) => { const N = nepGoogle(k); if (na) na(N); const l = await opzet(N).W.droog(); assert.equal(N.schrijf, 0); return l; };
  assert.match((await uit(twee({}, {}), (N) => { foto(N, 'people/c5', FOTO); foto(N, 'people/c6', FOTO2); }))[0].reden, /foto/);
  assert.ok((await uit(twee({}, {}), (N) => { foto(N, 'people/c5', FOTO); foto(N, 'people/c6', FOTO); }))[0].ok);
  assert.match((await uit(twee({ genders: [{ value: 'male' }] }, { genders: [{ value: 'female' }] })))[0].reden, /geslacht/);
  assert.equal((await uit(twee({ birthdays: [{ date: { month: 1, day: 1 } }] }, { birthdays: [{ date: { month: 1, day: 2 } }] }))).length, 0);
  await assert.rejects(uit(twee({ skills: [{ value: 'x' }] }, {})), /niet terug te zetten/);
});
test('veranderd sinds de keuze, zonder vingerafdruk of twee keer gekoppeld: niets gebeurt', async () => {
  const N = nepGoogle(adresboek()), o = opzet(N, ['people/c3']); await o.W.kopie(); const id = Object.keys(o.keuzes).find((i) => o.keuzes[i].kaarten.length === 3);
  assert.equal((await o.W.droog()).find((x) => x.groep === id).blijft, 'people/c3');   // de gekoppelde kaart blijft
  o.kop = ['people/c1', 'people/c3']; assert.match((await o.W.droog()).find((x) => x.groep === id).reden, /meer dan één kaart hangt/); o.kop = [];
  const k = N.kaarten.get('people/c2'); k.phoneNumbers.push(tel('+31600000009')); N.kaarten.set('people/c2', N.af(k));
  assert.match((await o.W.droog()).find((x) => x.groep === id).reden, /veranderd sinds de keuze/); delete o.keuzes[id].vinger; const zonder = async (op) => { o.keuzes[id].op = op; return (await o.W.droog()).find((x) => x.groep === id); }; assert.match((await zonder()).reden, /veranderd sinds de keuze/); assert.match((await zonder('2026-01-01T12:00:00Z')).reden, /veranderd sinds de keuze/); assert.ok((await zonder('2026-01-03T00:00:00Z')).ok); delete o.keuzes[id].op;
  const r = await o.W.samenvoegen(10); assert.equal(r.filter((x) => x.uitkomst === 'samengevoegd').length, 1); assert.ok(N.kaarten.has('people/c1') && N.kaarten.has('people/c2') && N.kaarten.has('people/c3'));
});
test('heen en terug: na samenvoegen klopt alles, na terugzetten staan de kaarten er weer byte-gelijk', async () => {
  const N = nepGoogle(adresboek()); foto(N, 'people/c1', FOTO); const o = opzet(N), voor = beeld(N); await assert.rejects(o.W.samenvoegen(10), /nog geen kopie/); assert.equal(N.schrijf, 0); await o.W.kopie();
  assert.equal(o.W.leesKopie().aantal, 6); assert.ok((await o.W.samenvoegen(10)).every((x) => x.uitkomst === 'samengevoegd')); assert.equal(N.kaarten.size, 3); assert.equal(N.prullenbak.size, 3); assert.equal([...N.fotos.keys()].filter((i) => N.kaarten.has(i)).length, 1);
  const s = N.schrijf; assert.deepEqual(await o.nieuw().samenvoegen(10), []); assert.equal(N.schrijf, s);   // nog een keer: niets
  assert.ok((await o.nieuw().terug()).every((x) => x.uitkomst === 'teruggezet')); assert.deepEqual(beeld(N), voor); const t = N.schrijf; await o.nieuw().terug(); assert.equal(N.schrijf, t);
  assert.deepEqual(await o.nieuw().samenvoegen(10), []);   // teruggezet blijft teruggezet
  // één groep terug laat de andere samengevoegd staan; uit Googles prullenbak gehaald = geen tweede kaart
  const N2 = nepGoogle(adresboek()), o2 = opzet(N2); await o2.W.kopie(); await o2.W.samenvoegen(10); const id = Object.keys(o2.keuzes).find((i) => o2.keuzes[i].kaarten.length === 2); const [w, kw] = [...N2.prullenbak].find(([i]) => o2.keuzes[id].kaarten.includes(i)); N2.kaarten.set(w, kw);
  await o2.W.terug([id]); assert.equal(N2.kaarten.size, 4); assert.ok(N2.kaarten.has('people/c5') && N2.kaarten.has('people/c6'));
});
test('afgebroken op elk schrijfmoment: verder gaan geeft hetzelfde einde, terugzetten geeft altijd de oude kaarten', async () => {
  const begin = () => { const N = nepGoogle(adresboek()); foto(N, 'people/c3', FOTO); return N; };
  const G = begin(), og = opzet(G); await og.W.kopie(); await og.W.samenvoegen(10); const einde = beeld(G), stappen = G.schrijf; assert.ok(stappen >= 6);
  await og.W.terug(); const heen_terug = G.schrijf; let n = 0;
  for (const hoe of ['voor', 'na']) for (let i = 1; i <= stappen; i++) for (const daarna of ['verder', 'terug']) {
    const N = begin(), o = opzet(N), voor = beeld(N); await o.W.kopie(); N.stuk = { bij: i, hoe }; const r = await o.W.samenvoegen(10); assert.equal(r[r.length - 1].uitkomst, 'gestopt'); N.stuk = null; n++;
    // ook midden in de storing is er niets weg: elk gegeven staat nog op een kaart die er is
    const er = [...N.kaarten.values()].map(M.inhoud); for (const k of adresboek()) for (const t of k.phoneNumbers) assert.ok(er.some((x) => (x.phoneNumbers || []).some((q) => q.value.replace(/\D/g, '').slice(-8) === t.value.replace(/\D/g, '').slice(-8))));
    if (daarna === 'verder') { await o.nieuw().samenvoegen(10); assert.deepEqual(beeld(N), einde, hoe + i); } else { const t = await o.nieuw().terug(); assert.ok(t.every((x) => x.uitkomst === 'teruggezet'), JSON.stringify(t)); assert.deepEqual(beeld(N), voor, hoe + i); }
  }
  for (const hoe of ['voor', 'na']) for (let i = stappen + 1; i <= heen_terug; i++) {   // en het terugzetten zelf breekt af
    const N = begin(), o = opzet(N), voor = beeld(N); await o.W.kopie(); await o.W.samenvoegen(10); N.stuk = { bij: i, hoe }; await o.nieuw().terug(); N.stuk = null; await o.nieuw().terug(); assert.deepEqual(beeld(N), voor, 'terug ' + hoe + i); n++;
  }
  assert.ok(n > 30);
});
test('tussendoor gewijzigd: niet weghalen, niet overschrijven; halve logboekregel telt niet', async () => {
  const N = nepGoogle(adresboek().slice(4)), o = opzet(N); await o.W.kopie(); N.stuk = { bij: 2, hoe: 'voor' }; await o.W.samenvoegen(10); N.stuk = null;   // bijgewerkt, nog niets weg
  const w = o.W.logboek().find((r) => r.stap === 'voor').weg[0], k = N.kaarten.get(w); k.phoneNumbers.push(tel('+31600000008')); N.kaarten.set(w, N.af(k));
  assert.match((await o.nieuw().samenvoegen(10))[0].reden, /intussen veranderd/); assert.ok(N.kaarten.has(w));
  fs.appendFileSync(path.join(o.dir, 'logboek.jsonl'), '{"op":"half'); assert.ok(o.nieuw().logboek().length > 0);
  const N2 = nepGoogle(adresboek().slice(4)), o2 = opzet(N2); await o2.W.kopie(); await o2.W.samenvoegen(10); const b = [...N2.kaarten.values()][0]; b.nicknames = [{ value: 'later' }]; N2.kaarten.set(b.resourceName, N2.af(b)); const s = N2.schrijf;
  assert.match((await o2.nieuw().terug())[0].reden, /niet overschreven/); assert.equal(N2.schrijf, s);
  const twee = await Promise.allSettled([o2.nieuw().terug(), o2.nieuw().terug()]); assert.equal(twee.filter((x) => x.status === 'rejected' && /loopt al/.test(x.reason.message)).length, 1);
});
test('review: eigen foto, gewijzigde kaart, twijfel over een nieuwe kaart, ingetrokken keuze en 429 bij weghalen', async () => {
  const klaar = async (k, na) => { const N = nepGoogle(k || adresboek()); if (na) na(N); const o = opzet(N); await o.W.kopie(); return [N, o]; };
  { const [N, o] = await klaar(null, (N) => foto(N, 'people/c3', FOTO)); await o.W.samenvoegen(10); const b = [...N.fotos.keys()].find((i) => N.kaarten.has(i)); foto(N, b, FOTO2); const r = await o.W.terug(); assert.ok(r.some((x) => /niet meer de onze/.test(x.reden || ''))); assert.ok(N.fotos.get(b).equals(FOTO2)); }
  { const [N, o] = await klaar(adresboek().slice(4)); await o.W.samenvoegen(10); const s = N.schrijf; N.stuk = { bij: s + 2, hoe: 'voor' }; await o.W.terug(); N.stuk = null;   // andere kaart staat er weer, blijvende nog niet terug
    const nieuw = o.W.logboek().find((r) => r.stap === 'gemaakt').nieuw, k = N.kaarten.get(nieuw); k.urls = []; k.nicknames = [{ value: 'z' }]; N.kaarten.set(nieuw, N.af(k)); const t = N.schrijf; assert.match((await o.nieuw().terug())[0].reden, /intussen gewijzigd/); assert.equal(N.schrijf, t); }
  { const [N, o] = await klaar(adresboek().slice(4)); await o.W.samenvoegen(10); N.stuk = { bij: N.schrijf + 1, hoe: 'na' }; await o.W.terug(); N.stuk = null; const [id, k] = [...N.kaarten].pop(); k.nicknames = [{ value: 'z' }]; N.kaarten.set(id, N.af(k)); const n = N.kaarten.size; assert.match((await o.nieuw().terug())[0].reden, /niet zeker/); assert.equal(N.kaarten.size, n); }
  { const [N, o] = await klaar(); const echt = o.keuzes, eerste = Object.keys(echt).sort()[0]; let n = 0; const W = werk({ g: google(N.roep, N.foto, async () => {}), map: o.dir, keuzes: () => (++n > 2 ? { [eerste]: echt[eerste] } : echt), gekoppeld: async () => [], wacht: async () => {} }); const r = await W.samenvoegen(10); assert.equal(r[0].uitkomst, 'samengevoegd'); assert.match(r[1].reden, /trok zijn keuze in/); assert.equal(N.kaarten.size, 6 - r[0].weg.length); }
  { const [N, o] = await klaar(adresboek().slice(4)); let druk = true; const roep = async (b) => { if (b.actie === 'weg' && druk) { druk = false; const k = N.kaarten.get(b.id); k.nicknames = [{ value: 'net gewijzigd' }]; N.kaarten.set(b.id, N.af(k)); return { status: 429, body: {} }; } return N.roep(b); };
    const W = werk({ g: google(roep, N.foto, async () => {}), map: o.dir, keuzes: () => o.keuzes, gekoppeld: async () => [], wacht: async () => {} }); assert.match((await W.samenvoegen(10))[0].reden, /intussen veranderd/); assert.equal(N.kaarten.size, 2); }
});
test('Google telt per minuut: 429 wordt afgewacht, elke andere fout niet', async () => {
  let n = 0; const g = google(async () => (++n < 3 ? { status: 429, body: {} } : { status: 200, body: { contactGroups: [{}] } }), null, async () => {}); await g.groepen(); assert.equal(n, 3);
  n = 0; await assert.rejects(google(async () => { n++; return { status: 500, body: {} }; }, null, async () => {}).weg('people/c1'), /500/); assert.equal(n, 1);
});
test('luik: zonder Davids Ja schrijft het niets, en nooit naar een ander adres', () => {
  for (const b of [{ actie: 'weg', id: 'people/c1' }, { actie: 'maak', kaart: { names: [] } }, { actie: 'foto', id: 'people/c1', foto: 'QQ==' }]) assert.throws(() => verzoek(b, false), /staat uit/);
  assert.throws(() => verzoek({ actie: 'weg', id: 'people/c1:x' }, true)); assert.throws(() => verzoek({ actie: 'haal', ids: ['people/me'] }, false)); assert.throws(() => verzoek({ actie: 'bij', id: 'people/c1', velden: ['names'], kaart: { names: [] } }, true), /zonder versie/);
  assert.match(fs.readFileSync(path.join(__dirname, '../tools/contacten/luik-verzoek.js'), 'utf8'), /const SCHRIJVEN = false;/);
});
