'use strict';
// wv5395: welk gesproken antwoord hoorde David in de auto (tel-gehoord.js), en wat daarvan in Te lezen komt (te-lezen.js). Verzonnen gegevens; geen pod.
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../tel-gehoord.js'), T = require('../te-lezen.js');
const A = 'a'.repeat(16), B = 'b'.repeat(16), Q = (s) => G.leesMeting(new URLSearchParams(s));
const D1 = 'Je afspraak met de garage staat op dinsdag.', D2 = 'Neem de sleutel mee en vraag naar de rekening van vorige maand, want die klopte niet.';
function opzet() {
  const s = { nu: Date.parse('2026-12-30T11:00:00Z'), schijf: null, fouten: [] };
  s.maak = () => { s.m = G.maak({ lees: () => (s.schijf ? JSON.parse(s.schijf) : {}), schrijf: (o) => { s.schijf = JSON.stringify(o); }, nu: () => s.nu, fout: (e) => s.fouten.push(e) }); };
  s.maak(); s.m.klaar(A, [D1, D2], s.nu + 900000); return s;
}
test('vorm van de meting: vreemde invoer is geen meting', () => {
  assert.deepEqual(Q('m=4.0/4.0,1.2/6.0&stil=0.5&vol=53'), { delen: [[4, 4], [1.2, 6]], stil: 0.5, vol: 53 });
  assert.deepEqual(Q('m=-&stil=0.0&vol='), { delen: [], stil: 0, vol: null });
  for (const v of ['', 'm=', 'm=4', 'm=4/4;5/5', 'm=NaN/1', 'm=4/4&stil=-1', 'm=4/4&vol=1000', 'm=' + Array(101).fill('1/1').join(',')]) assert.equal(Q(v), null, v);
});
test('wacht tot de tijd om is, dan niet voorgelezen; onbekend stuk = null; overleeft een herstart', () => {
  const s = opzet(); assert.equal(s.m.stand(A).stand, 'wacht'); assert.equal(s.m.stand(B), null);
  s.nu += 900001; s.maak(); assert.equal(s.m.stand(A).stand, 'niet'); assert.equal(s.fouten.length, 0);
});
test('helemaal gehoord, ook als de laatste twee seconden wegvielen', () => {
  const s = opzet(); s.m.meet(A, Q('m=3.0/3.0,4.0/6.0&stil=0.0&vol=60')); assert.equal(s.m.stand(A).stand, 'gehoord'); assert.equal(s.m.stand(A).gemeten, true);
});
test('halverwege gestopt: tot waar, en hoeveel hij miste (ook een deel dat nooit begon)', () => {
  const s = opzet(); s.m.meet(A, Q('m=3.0/3.0,2.0/8.0&stil=0.0&vol=60'));
  assert.deepEqual(s.m.stand(A), { stand: 'deels', zin: 'In de auto gehoord tot “… staat op dinsdag. Neem de sleutel mee”; 6 seconden niet.' });
  const r = opzet(); r.m.meet(A, Q('m=3.0/3.0&stil=0&vol=60')); assert.match(r.m.stand(A).zin, /tot “… afspraak met de garage staat op dinsdag\.”; 6 seconden niet/);
});
test('geluid uit: helemaal, grotendeels of even', () => {
  let s = opzet(); s.m.meet(A, Q('m=3.0/3.0,6.0/6.0&stil=9.0&vol=0')); assert.deepEqual(s.m.stand(A), { stand: 'stil', zin: 'Voorgelezen in de auto, maar het geluid van je telefoon stond uit of bijna uit.' });
  s = opzet(); s.m.meet(A, Q('m=3.0/3.0,6.0/6.0&stil=6.0&vol=0')); assert.match(s.m.stand(A).zin, /stond grotendeels uit/);
  s = opzet(); s.m.meet(A, Q('m=3.0/3.0,6.0/6.0&stil=4.0&vol=0')); assert.deepEqual(s.m.stand(A), { stand: 'deels', zin: 'Het geluid van je telefoon stond 4 seconden uit of bijna uit.' });
});
test('niets geklonken; later alsnog beluisterd = gehoord; een slechtere keer erna verandert niets', () => {
  const s = opzet(); s.m.meet(A, Q('m=-&stil=0&vol=40')); assert.equal(s.m.stand(A).stand, 'niet');
  s.m.meet(A, Q('heel=ja')); assert.equal(s.m.stand(A).stand, 'gehoord'); s.m.meet(A, Q('m=1.0/3.0&stil=0&vol=40')); assert.equal(s.m.stand(A).stand, 'gehoord');
});
test('oude Onderweg (gespeeld zonder meting) = gehoord, maar niet gemeten; vervallen vraag = geen punt; een meting wint van gespeeld', () => {
  let s = opzet(); s.m.zonder(A, false); assert.equal(s.m.stand(A).stand, 'gehoord'); assert.equal(s.m.stand(A).gemeten, false);
  s.m.meet(A, Q('m=1.0/3.0&stil=0&vol=40')); assert.equal(s.m.stand(A).stand, 'deels');
  s = opzet(); s.m.zonder(A, true); assert.equal(s.m.stand(A).stand, 'nvt');
});
test('na 9 dagen weg; de lijst voor Socev heeft alleen wat hij miste', () => {
  const s = opzet(); s.m.klaar(B, ['Twee.'], s.nu); assert.deepEqual(s.m.lijst(3600000).map((x) => x.id), [B]);
  s.nu += 10 * 86400000; s.m.klaar('c'.repeat(16), ['Drie.'], s.nu); assert.equal(s.m.stand(A), null);
});
test('een kort antwoord dat nooit klonk of stil bleef is niet gehoord, ondanks de speling', () => {
  for (const [q, st] of [['m=-&stil=0&vol=', 'niet'], ['m=0.0/2.0&stil=0&vol=', 'niet'], ['m=2.0/2.0&stil=2.0&vol=0', 'stil'], ['m=2.0/2.0&stil=0.0&vol=50', 'gehoord'], ['m=0.6/0.6&stil=0.0&vol=50', 'gehoord']]) { const s = opzet(); s.m.klaar(B, ['Ja, dat klopt.'], s.nu + 1); s.m.meet(B, Q(q)); assert.equal(s.m.stand(B).stand, st, q); }
});
test('staat onleesbaar: niets overschrijven, later weer lezen', () => {
  const s = opzet(), was = s.schijf; let stuk = true, m = G.maak({ lees: () => { if (stuk) throw new Error('stuk'); return JSON.parse(s.schijf); }, schrijf: (o) => { s.schijf = JSON.stringify(o); }, nu: () => s.nu, fout: () => {} });
  assert.throws(() => m.klaar(B, ['x'], 0)); assert.equal(s.schijf, was); stuk = false; m.klaar(B, ['x'], 0); assert.equal(m.stand(A).stand, 'wacht');
});
// ── Te lezen ──
const NU = Date.parse('2026-12-30T12:00:00Z'), iso = (m) => new Date(NU + m * 60000).toISOString();
const tel = (id, o) => Object.assign({ job_id: id, soort: 'tel', t: iso(-60), tekst: '[AUTO] Wanneer is de garage?', antwoord: '**Dinsdag om tien uur.** Neem de sleutel mee.', ok: true, bestanden: [] }, o);
const lijst = (x, stand, o) => T.uit(Object.assign({ nu: NU, per: { hoofd: [x], machinekamer: [] }, staat: { sinds: iso(-1000) }, tabs: {}, gehoord: () => stand }, o));
test('Te lezen: alleen een gemist antwoord uit de auto, met onderwerp en wat hij miste', () => {
  const p = lijst(tel(A), { stand: 'deels', zin: 'Gehoord tot hier.' }).punten;
  assert.equal(p.length, 1); assert.equal(p[0].titel, 'Dinsdag om tien uur.'); assert.equal(p[0].van, 'Wanneer is de garage?'); assert.equal(p[0].soort, 'antwoord'); assert.equal(p[0].auto, 'deels');
  assert.ok(p[0].bericht.startsWith('*Gehoord tot hier.*\n\n**Dinsdag'));
  for (const st of [null, { stand: 'gehoord' }, { stand: 'wacht' }, { stand: 'nvt' }]) assert.equal(lijst(tel(A), st).punten.length, 0);
  assert.equal(lijst(tel(A), { stand: 'niet', zin: 'x' }, { gehoord: undefined }).punten.length, 0);
});
test('Te lezen: een doorlopend gesprek nooit; gezien in het gesprek = weg; een vraag staat al in Moet iets', () => {
  const niet = { stand: 'niet', zin: 'x' };
  assert.equal(lijst(tel(A, { snel: { soort: 'gesprek' } }), niet).punten.length, 0);
  assert.equal(lijst(tel(A), niet, { tabs: { hoofd: iso(-30) } }).punten.length, 0); assert.equal(lijst(tel(A), niet, { tabs: { hoofd: iso(-90) } }).punten.length, 1);
  assert.equal(lijst(tel(A), niet, { vraag: () => true }).punten.length, 0);
});
test('Te lezen: afgevinkt blijft vindbaar in Gelezen', () => {
  const st = { sinds: iso(-1000), gezien: { [A]: iso(-5) } }, o = { nu: NU, per: { hoofd: [tel(A)] }, staat: st, tabs: {}, gehoord: () => ({ stand: 'niet', zin: 'x' }) };
  assert.equal(T.uit(o).punten.length, 0); assert.equal(T.archief(o)[0].titel, 'Dinsdag om tien uur.');
});
test('Te lezen: een klusuitkomst die hij in de auto helemaal hoorde komt er niet nog eens in; met bestand, rest of zonder meting wel', () => {
  const k = (o) => ({ job_id: B, soort: 'socev', bron: 'socev-spreekt', agent_job: A, t: iso(-60), tekst: '', antwoord: 'Uitgezocht: het kan.', ok: true, bestanden: [], ...o }), ja = { stand: 'gehoord', gemeten: true };
  assert.equal(lijst(k(), ja).punten.length, 0);
  for (const [x, s] of [[k(), null], [k(), { stand: 'gehoord', gemeten: false }], [k(), { stand: 'niet', zin: 'x' }], [k({ bestanden: ['a.pdf'] }), ja], [k({ antwoord: 'Kort.\nVerder in de app:\n- meer' }), ja]]) assert.equal(lijst(x, s).punten.length, 1);
});
// ── het deel: de route en de staart ──
test('server-deel: gespeeld met en zonder meting, losse meting, staart voor Socev, foute invoer', () => {
  const schijf = {}, uit = [], S = { podMap: require('path').join(__dirname, '..'), require, APP_DATA: '/x', fs: require('fs'), path: require('path'), appStaat: { tellers: {} }, appTeller: () => true, logError: (w, e) => { throw e; },
    appLeesStreng: (p, d) => schijf[p] || d, appSchrijfJson: (p, o) => { schijf[p] = JSON.parse(JSON.stringify(o)); }, telSoort: (t) => t.soort, telStuur: (r, s) => uit.push(s), telWeiger: (r, s) => uit.push(s) };
  const D = require('../server-delen/tel-gehoord.js')(S).telGehoord, res = { _tel: {} };
  D.klaar({ id: A, soort: 'antwoord', tot: Date.now() + 9e5 }, [D1, D2]); D.klaar({ id: B, soort: 'antwoord', tot: Date.now() + 9e5, gespeeld: true }, ['Klaargezet.']); D.klaar({ id: 'c'.repeat(16), soort: 'fout', tot: 0 }, ['x']);
  assert.equal(D.stand(B).stand, 'niet'); assert.equal(D.stand('c'.repeat(16)), null); assert.match(D.staart(), /Klaargezet/);
  schijf['/x/te-lezen.json'] = { gezien: { [B]: 'x' } }; assert.equal(D.staart(), ''); delete schijf['/x/te-lezen.json'];
  S.appGezienDavid = () => ({ tabs: { hoofd: new Date(Date.now() + 120000).toISOString() } }); assert.equal(D.staart(), ''); delete S.appGezienDavid;
  D.gespeeld(A, new URLSearchParams('m=1.0/3.0&stil=0.0&vol=50')); assert.equal(D.stand(A).stand, 'deels');
  D.route({}, res, { soort: 'onderweg' }, new URLSearchParams('lijst=gehoord&id=' + A + '&heel=ja')); assert.equal(D.stand(A).stand, 'gehoord'); assert.equal(res._tel.reden, 'gehoord gehoord');
  D.route({}, res, { soort: 'onderweg' }, new URLSearchParams('lijst=gehoord&id=x&heel=ja')); D.route({}, res, { soort: 'tasker' }, new URLSearchParams('lijst=gehoord&id=' + A + '&heel=ja'));
  assert.deepEqual(uit, [200, 400, 404]);
});
