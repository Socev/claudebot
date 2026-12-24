'use strict';
// test/gmail-lintwacht.test.js — wv5075: een dag met gebruik maar zonder lint geeft één box-rij. Verzonnen gegevens. node --test test/gmail-lintwacht.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../gmail-lintwacht.js');
const DAG = 86400000, T0 = Date.parse('2026-12-28T10:00:00Z');
function opzet() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lintwacht-')), o = { dir, t: T0, rijen: [], boxOk: true, fouten: [] };
  o.maak = function () { return W.maak({ dir, nu: function () { return o.t; }, box: function (r) { if (o.boxOk) o.rijen.push(r); return o.boxOk; }, fout: function (a, e) { o.fouten.push(e); } }); };
  o.w = o.maak();
  o.dag = function (n, x) { o.t = T0 + n * DAG; for (const s of ['merkjes', 'draad', 'lijst']) for (let i = 0; i < (x[s] || 0); i++) o.w.tel('abc123', x.pv || 'prive', s, x.versie || '0.7.0', x.ms); };
  o.meting = function (l) { fs.writeFileSync(path.join(dir, 'lint-meting.json'), JSON.stringify({ versie: 1, metingen: l })); };
  return o;
}
test('gebruik zonder lint: één rij de volgende ochtend, niet dezelfde dag, niet vóór zes uur, niet twee keer', function () {
  const o = opzet(); o.dag(0, { merkjes: 4, draad: 2 });
  assert.strictEqual(o.w.tik(), 0);
  o.t = Date.parse('2026-12-29T04:30:00Z'); assert.strictEqual(o.w.tik(), 0);   // 05:30 in Nederland
  o.t = Date.parse('2026-12-29T05:30:00Z'); assert.strictEqual(o.w.tik(), 1); assert.strictEqual(o.w.tik(), 0);
  assert.strictEqual(o.rijen.length, 1);
  assert.match(o.rijen[0], /^\n## \[box\] 2026-12-29 06:30 — .*2026-12-28.*#gmail-lint/); assert.match(o.rijen[0], /prive \(extensie abc123, 0\.7\.0\): geen lint: geen meting; 4 keer een lijst gezien, 2 keer een mail, 0 keer het lint/);
  o.dag(1, { merkjes: 9 }); o.t = T0 + 2 * DAG; assert.strictEqual(o.w.tik(), 0);   // dezelfde bevinding: stil
  o.dag(3, { merkjes: 9, lijst: 1 }); o.dag(4, { merkjes: 9 }); o.t = T0 + 5 * DAG; assert.strictEqual(o.w.tik(), 1);   // na een goede dag is het weer nieuws
  assert.strictEqual(o.fouten.length, 0);
});
test('na een week dezelfde bevinding: opnieuw', function () {
  const o = opzet(); for (let n = 0; n < 9; n++) { o.dag(n, { merkjes: 5 }); o.w.tik(); }
  assert.strictEqual(o.rijen.length, 2);
});
test('goed, te weinig gebruik en een oude extensie geven niets', function () {
  const o = opzet(); o.dag(0, { merkjes: 30, draad: 20, lijst: 1 }); o.dag(1, { merkjes: 2, draad: 4 }); o.dag(2, { merkjes: 30, versie: '0.5.0' }); o.t = T0 + 3 * DAG;
  assert.strictEqual(o.w.tik(), 0); assert.strictEqual(o.rijen.length, 0);
});
test('de meting zegt waarom; een andere dag, extensie of postvak telt niet mee; gescrold is gewoon', function () {
  const p = function (x) { return Object.assign({ postvak: 'prive', ext: 'abc123', op: new Date(T0).toISOString(), wat: 'plek', soort: 'inbox', uit: [{ plek: 'boven-main', reden: 'ok' }] }, x); };
  const kijk = function (gebruik, m) { const o = opzet(); o.dag(0, gebruik); o.meting(m); o.t = T0 + DAG; o.w.tik(); return o.rijen.join(''); };
  assert.match(kijk({ draad: 5 }, [p({ uit: [{ plek: 'boven-main', reden: 'smal' }, { plek: 'in-main', reden: 'bedekt' }] })]), /nergens plek \(boven-main smal, in-main bedekt\)/);
  assert.match(kijk({ merkjes: 5, lijst: 2 }, [p({ blijft: false, weg: 'weggehaald' })]), /lint verdween: weggehaald/);
  assert.strictEqual(kijk({ merkjes: 5, lijst: 2 }, [p({ blijft: false, weg: 'gescrold' })]), '');
  assert.strictEqual(kijk({ merkjes: 5, lijst: 2 }, [p({ blijft: false, weg: 'opgegeven', postvak: 'doktersmaten' }), p({ blijft: false, weg: 'opgegeven', ext: 'fff000' }), p({ blijft: false, weg: 'opgegeven', op: new Date(T0 - DAG).toISOString() }), p({ blijft: false, weg: 'opgegeven', soort: 'label' })]), '');
});
test('box niet te schrijven: de dag blijft open; een herstart van de pod telt door; oude dagen gaan weg', function () {
  const o = opzet(); o.dag(0, { merkjes: 1 }); o.dag(0, { draad: 1, ms: 3 }); o.w = o.maak(); assert.strictEqual(o.w.dagStand().abc123, undefined); assert.strictEqual(o.w.dagStand()['abc123 prive'].merkjes, 1);
  for (let i = 0; i < 5; i++) o.w.tel('abc123', 'prive', 'draad', '0.6.0');
  o.w.tel('abc123', 'prive', 'geheim', '0.6.0');
  o.t = T0 + DAG; o.boxOk = false; assert.strictEqual(o.w.tik(), 0); o.boxOk = true; assert.strictEqual(o.w.tik(), 1);
  const f = path.join(o.dir, 'lint-gebruik.json'); assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  o.t = T0 + 20 * DAG; o.w.tik(); assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).dagen, {});
});
test('kapot bestand: opnieuw beginnen, met een fout in het log', function () {
  const o = opzet(); fs.writeFileSync(path.join(o.dir, 'lint-gebruik.json'), '{half'); o.w = o.maak(); o.dag(0, { lijst: 1, ms: 412.6 });
  assert.strictEqual(o.w.dagStand()['abc123 prive'].lijst_ms, 413); assert.strictEqual(o.fouten.length, 1);
});
