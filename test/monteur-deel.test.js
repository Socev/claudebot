'use strict';
// de routes van server-delen/monteur.js (wv5350): Onderweg in één verzoek, grenzen, en geen pad of bestand van buiten
const { test } = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('events'), path = require('path'), fs = require('fs');
function deel(kern) {
  const S = { SERVER_ECHT: true, appStaat: { tellers: {} }, appTeller: () => true, appStuur: (r, s, j) => { r.st = s; r.j = j; }, appWeiger: (r, s, f) => { r.st = s; r.j = { fout: f }; }, telStuur: (r, s, j) => { r.st = s; r.j = j; r.klaar(); }, telWeiger: (r, s, f) => { r.st = s; r.j = { fout: f }; r.klaar(); },
    appUploadMap: () => '/bestaat/niet', appUploadLijst: () => [], fs: { existsSync: () => true, constants: fs.constants }, path, logError: () => {}, nu: () => '', schrijfLog: () => {}, harvesterClaude: () => {}, appWhisper: () => {}, podMap: '/x', require: () => ({ maak: () => kern }) };
  return require('../server-delen/monteur.js')(S);
}
const kern = { vraag: async (v) => ({ v, antwoord: { zeker: 'zeker' } }), stand: () => ({ versie: 3 }), zoek: (t) => [t], beeld: async (id) => (id === 5 ? Buffer.from('png') : null), plaat: (id) => (id === 'krik' ? Buffer.from('webp') : null), info: () => ({ paginas: 1 }), gesprek: () => [], paginaTekst: () => ({}), rijVan: () => ({}) };
function tel(d, body) { return new Promise((klaar) => { const q = new EventEmitter(); q.destroy = () => {}; q.resume = () => {}; const r = { _tel: {}, klaar: () => klaar(r) }; d.telMonteur(q, r, {}); (Array.isArray(body) ? body : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]).forEach((c) => q.emit('data', c)); q.emit('end'); }); }
test('Onderweg: stand, vraag met foto en stem, pagina', async () => {
  const d = deel(kern); assert.equal((await tel(d, { doe: 'stand' })).j.versie, 3);
  const r = await tel(d, { doe: 'vraag', tekst: 'x', foto: [Buffer.from('aa').toString('base64')], spraak: Buffer.from('bb').toString('base64') });
  assert.equal(r.j.beurt.v.fotos[0].toString(), 'aa'); assert.equal(r.j.beurt.v.spraak.toString(), 'bb'); assert.equal(r.j.beurt.v.waar, 'auto'); assert.equal((await tel(d, { doe: 'pagina', id: 5 })).st, 200); assert.equal((await tel(d, { doe: 'pagina', id: '../x' })).st, 404);
});
test('plaat uit het handboek: Onderweg en App', async () => {
  const d = deel(kern), r = { _app: {} }; assert.equal((await tel(d, { doe: 'plaat', id: 'krik' })).j.data, Buffer.from('webp').toString('base64')); assert.equal((await tel(d, { doe: 'plaat', id: '../kaarten' })).st, 404);
  await d.appMonteur({}, r, {}, 'GET /app/monteur/plaat/krik'); assert.equal(r.j.mime, 'image/webp'); await d.appMonteur({}, r, {}, 'GET /app/monteur/plaat/onbekend'); assert.equal(r.st, 404); await d.appMonteur({}, r, {}, 'GET /app/monteur/plaat/..%2Fkaarten'); assert.equal(r.st, 404);
});
test('Onderweg: te groot, geen json, geen base64, onbekend', async () => {
  const d = deel(kern); assert.equal((await tel(d, [Buffer.alloc(8e6), Buffer.alloc(8e6)])).st, 413); assert.equal((await tel(d, 'nee')).st, 400); assert.equal((await tel(d, { doe: 'vraag', foto: ['%%'] })).st, 400); assert.equal((await tel(d, { doe: 'wis' })).st, 400);
});
test('App: een bestand dat niet binnenkwam geeft 409, een rare naam 400; de fout van de kern blijft gewone taal', async () => {
  const d = deel(kern), r = { _app: {} }; await d.appMonteur({}, r, {}, 'POST /app/monteur/vraag', { beurt: 'abcdefgh-1', foto: [1] }); assert.equal(r.st, 409); await d.appMonteur({}, r, {}, 'POST /app/monteur/vraag', { beurt: '../..', foto: [1] }); assert.equal(r.st, 400);
  const k = deel(Object.assign({}, kern, { vraag: async () => { throw new Error('ENOENT /geheim'); } })), q = { _app: {} }; await k.appMonteur({}, q, {}, 'POST /app/monteur/vraag', { tekst: 'x' }); assert.equal(q.st, 503); assert.doesNotMatch(q.j.fout, /geheim/);
});
test('/smal/monteur: bijlagen en proef alleen voor de machinekamer', async () => {
  const d = deel(kern), b = { opdracht: 'vraag', tekst: 'x', foto: [Buffer.from('aa').toString('base64')], geluid: Buffer.from('cc').toString('base64'), waar: 'auto', proef: true };
  const m = (await d.monteurSmal(b, { mk: true })).j.beurt.v; assert.equal(m.fotos[0].toString(), 'aa'); assert.equal(m.geluid.toString(), 'cc'); assert.equal(m.proef, true); assert.equal(m.waar, 'auto');
  const s = (await d.monteurSmal(b, { mk: false })).j.beurt.v; assert.equal(s.fotos, undefined); assert.equal(s.proef, undefined); assert.equal(s.waar, 'socev'); assert.equal((await d.monteurSmal({ opdracht: 'vraag', foto: ['%%'] }, { mk: true })).status, 400);
});
