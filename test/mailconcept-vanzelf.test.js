'use strict';
// wv5304: een concept dat Socev uit zichzelf in Doktersmaten zet. De echte patiëntpoort, verzonnen gesprekken.
const test = require('node:test'), assert = require('node:assert/strict');
const M = require('../mailconcept-vanzelf.js'), P = require('../intake/patientpoort.js');
const poort = (s) => P.beoordeel(s, { eigen: P.maakEigen(null, {}) });
const mail = (tekst, extra) => Object.assign({ onderwerp: 'Re: Proefofferte', tekst: tekst, bijlagen: [] }, extra || {});
const vraag = (berichten, extra) => M.toets(Object.assign({ draad: 'aa11bb22cc33dd44', concept: 'Hoi, hoe staat het met de offerte? Groet, David', onderwerp: 'Re: Proefofferte', bijlagen: false, lees: async () => ({ berichten: berichten }), poort: poort }, extra || {}));
const PAT = 'Geachte collega, bovengenoemde patiënt zagen wij op de polikliniek. Geboortedatum: 01-02-1950. Diagnose en behandelplan volgen.';

test('een zakelijk gesprek mag', async () => { assert.deepEqual(await vraag([mail('Kunt u een prijs geven voor de balie?')]), { mag: true }); });
test('patiënt in een ouder bericht of in het concept: nee', async () => {
  for (const r of [await vraag([mail(PAT), mail('Dank, ik kom erop terug.')]), await vraag([mail('Dank.')], { concept: PAT })]) { assert.equal(r.mag, false); assert.equal(r.reden, 'patient'); }
});
test('niet te lezen, leeg of poort kapot: nee', async () => {
  for (const x of [{ lees: async () => { throw new Error('luik'); } }, { lees: async () => null }, { lees: async () => ({ berichten: [mail('  ')] }) }, { poort: () => null }, { poort: () => { throw new Error('poort'); } }])
    assert.equal((await vraag([mail('Dag')], x)).reden, 'onleesbaar');
});
test('alleen een antwoord zonder bijlage', async () => {
  assert.equal((await vraag([mail('Dag')], { draad: '' })).reden, 'alleen_antwoord'); assert.equal((await vraag([mail('Dag')], { bijlagen: true })).reden, 'alleen_antwoord');
});
test('velden van de herinneringsronde alleen als ze kloppen', () => {
  assert.deepEqual(M.rondeVelden({ draad: 'aa11bb22cc33dd44', wachtronde: 'bb11bb22cc33dd44', run: '2026-12-29' }), { soort: 'herinnering-auto', wachtronde: 'bb11bb22cc33dd44', rij: 'aa11bb22cc33dd44', run: '2026-12-29' });
  assert.deepEqual(M.rondeVelden({ draad: 'aa11bb22cc33dd44', wachtronde: '../x', run: '2026-12-29' }), {}); assert.deepEqual(M.rondeVelden({}), {});
});

// Het hele gesprek: MailMan kent m2 en m3, Gmail vindt ook het oudste bericht m1
const io = (x) => Object.assign({ log: () => [{ gmail_id: 'm2', onderwerp: 'Re: Proef offerte' }, { gmail_id: 'm3', onderwerp: 'Re: Proef offerte' }, { gmail_id: 'd1', onderwerp: 'Re: Proef offerte', concept: true }],
  zoek: async (q) => { assert.equal(q, 'subject:(Proef offerte) in:anywhere'); return [{ id: 'm1', thread_id: 'T', labels: [] }, { id: 'm3', thread_id: 'T', labels: ['SENT'] }, { id: 'd1', thread_id: 'T', labels: ['DRAFT'] }, { id: 'z', thread_id: 'ANDER', labels: [] }]; },
  mail: async (id) => ({ onderwerp: 'Proef offerte', tekst: id === 'm1' ? PAT : 'Dank.', datum: '2026-12-0' + id[1] + 'T10:00:00Z' }), namen: async () => [] }, x || {});
test('heel gesprek: ook het oudste bericht, geen concept, geen ander gesprek; de patiënt daarin telt', async () => {
  const g = await M.heelGesprek('T', io()); assert.deepEqual(g.berichten.map((b) => b.datum.slice(0, 10)), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal((await vraag([], { lees: (d) => M.heelGesprek('T', io()) })).reden, 'patient');
});
test('heel gesprek: onvolledig = gooien', async () => {
  for (const x of [{ log: () => [] }, { zoek: async () => [] }, { mail: async () => null }, { mail: async (id) => ({ tekst: id === 'm2' ? '' : 'Dag', datum: '2026-12-01' }) }, { namen: async () => null }, { mail: async (id) => ({ tekst: 'Dag', datum: '2026-12-0' + id[1], tekst_afgekapt: id === 'm3' }) }, { zoek: async () => [{ id: 'm3', thread_id: 'T' }].concat(Array.from({ length: 24 }, (_, i) => ({ id: 'y' + i, thread_id: 'ANDER' }))) },
    { zoek: async () => Array.from({ length: 21 }, (_, i) => ({ id: 'x' + i, thread_id: 'T' })) }]) await assert.rejects(M.heelGesprek('T', io(x)));
});
