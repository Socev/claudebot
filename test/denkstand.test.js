'use strict';
// wv5265: de lijst per soort werk, de afleiding uit het klusetiket, het vasthouden per gesprek en de noodrem (denkstand.js).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const D = require('../denkstand.js');
function op(lijst) {
  const m = fs.mkdtempSync(path.join(os.tmpdir(), 'denk-')), b = path.join(m, 'd.json'), k = { t: 1e12, fout: 0 };
  const zet = function (x) { fs.writeFileSync(b, typeof x === 'string' ? x : JSON.stringify(x)); k.t += 6000; };
  if (lijst !== undefined) zet(lijst);
  const o = { bestand: b, sessies: path.join(m, 's.json'), nu: function () { return k.t; }, fout: function () { k.fout++; }, oud: 'high' };
  return { d: D.maakDenkstand(o), k: k, zet: zet, weer: function () { return D.maakDenkstand(o); } };
}
test('zonder bestand: vaste lijst; kapot bestand: vaste lijst en een foutregel; onbekende waarden tellen niet', () => {
  const a = op(); assert.equal(a.d.voor('gesprek'), D.VAST.soorten.gesprek || D.VAST.standaard); assert.equal(a.d.info().bron, 'vast'); assert.equal(a.k.fout, 0);
  const b = op('{half'); assert.equal(b.d.voor('klus'), D.VAST.soorten.klus || D.VAST.standaard); assert.equal(b.d.info().bron, 'stuk'); assert.equal(b.k.fout, 1);
  const c = op({ standaard: 'keihard', soorten: { geld: 'HIGH ', bestaatniet: 'low', klus: 7 } }); assert.equal(c.d.voor('geld'), 'high'); assert.equal(c.d.voor('ontwerp'), D.VAST.soorten.ontwerp || 'medium');
});
test('eigen waarde wint van de lijst, de noodrem van alles; wijziging werkt zonder herstart', () => {
  const a = op({ standaard: 'medium' }); assert.equal(a.d.voor('klus', 'low'), 'low'); assert.equal(a.d.voor('klus', 'gek'), 'medium');
  a.zet({ noodrem: 'high', standaard: 'medium' }); assert.equal(a.d.voor('klus', 'low'), 'high'); assert.equal(a.d.voorSessie('s1', 'klus'), 'high');
  assert.ok(a.d.info().soorten.every((x) => x.stand === 'high'));
});
test('doorlopend gesprek: onbekend = oude stand, bekend = zijn eigen stand, pas na een koude cache de nieuwe; overleeft een herstart', () => {
  const a = op({ standaard: 'medium' }); assert.equal(a.d.voorSessie('', 'gesprek'), 'medium'); assert.equal(a.d.voorSessie('s', 'gesprek'), 'high');
  a.d.onthoud('s', 'high'); a.k.t += 30 * 60000; assert.equal(a.d.voorSessie('s', 'gesprek'), 'high');
  const w = a.weer(); assert.equal(w.voorSessie('s', 'gesprek'), 'high'); a.k.t += 40 * 60000; assert.equal(w.voorSessie('s', 'gesprek'), 'medium');
  assert.equal(a.d.voorSessie('__proto__', 'gesprek'), 'high');
});
test('soort uit het etiket van een klus', () => {
  const s = (label, soort, prompt) => D.soortVanKlus({ label, soort, prompt });
  assert.equal(s('machinekamer:bundel nacontroles 2026-12-27 08:30'), 'controle'); assert.equal(s('machinekamer:wv1 x', 'nacontrole'), 'controle');
  assert.equal(s('machinekamer:wv12 pot-afrekening-januari'), 'geld'); assert.equal(s('machinekamer:ovis-nza-cijferbladen'), 'juridisch');
  assert.equal(s('machinekamer:leusdocs-fto-2026-12-28'), 'medisch'); assert.equal(s('machinekamer:mail-gmail-lint-plan'), 'klus');
  assert.equal(s('machinekamer:proefdorp-spel', '', 'werk in /opt/data/wt-wv5-pod'), 'bouw-pod'); assert.equal(s(undefined), 'klus');
  assert.equal(D.soortVanKlus({ label: 'machinekamer:los', model: 'claude-fable-5-2' }), 'fable'); assert.equal(op().d.voor('fable'), 'high');
});
