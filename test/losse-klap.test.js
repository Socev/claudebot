'use strict';
// wv5337: losse vragen ingeklapt — wat David zelf koos (open houden of inklappen). Draaien: node --test test/losse-klap.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
function maak() {
  const APP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'klap-'));
  process.env.LOSSE_VRAGEN_UIT = path.join(APP_DATA, 'uit');
  const uit = [];
  delete require.cache[require.resolve('../server-delen/losse-klap.js')];
  const deel = require('../server-delen/losse-klap.js')({ APP_DATA, APP_JOB_RE: /^[a-f0-9]{16}$/, APP_LOG_MS: 30 * 864e5, fs, path, logError() {},
    appLeesStreng(f, leeg) { if (!fs.existsSync(f)) return leeg; return JSON.parse(fs.readFileSync(f, 'utf8')); },
    appSchrijfJson(f, d) { fs.writeFileSync(f, JSON.stringify(d)); },
    appStuur(r, s, j) { uit.push([s, j]); }, appWeiger(r, s, f) { uit.push([s, f]); } });
  return { APP_DATA, deel, zet: (d) => { deel.appKlapRoute(null, null, null, d); return uit.pop(); } };
}
const A = 'aaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbb';
test('inklappen en open houden; laatste keuze telt', () => {
  const m = maak();
  assert.equal(m.zet({ kanaal: 'hoofd', jobs: [A, B], stand: 'dicht' })[0], 200);
  let k = m.deel.appKlapVoor('hoofd');
  assert.deepEqual([k['hoofd:' + A].s, k['hoofd:' + B].stuk], ['dicht', A]);
  m.zet({ kanaal: 'hoofd', jobs: [A], stand: 'open' });
  k = m.deel.appKlapVoor('hoofd');
  assert.deepEqual([k['hoofd:' + A].s, k['hoofd:' + A].stuk, k['hoofd:' + B].s], ['open', undefined, 'dicht']);
});
test('alleen het hoofdgesprek, geldige velden', () => {
  const m = maak();
  for (const d of [{ kanaal: 'machinekamer', jobs: [A], stand: 'open' }, { kanaal: 'hoofd', jobs: [], stand: 'open' }, { kanaal: 'hoofd', jobs: ['x'], stand: 'open' }, { kanaal: 'hoofd', jobs: [A], stand: 'weg' }, { kanaal: 'hoofd', jobs: [['__proto__']], stand: 'open' }, { kanaal: 'hoofd', jobs: Array(61).fill(A), stand: 'open' }])
    assert.equal(m.zet(d)[0], 400);
  assert.equal(m.deel.appKlapVoor('machinekamer'), null);
  assert.deepEqual(m.deel.appKlapVoor('hoofd'), {});
});
test('schakelaar uit of kapot bestand = niets inklappen; ouder dan 30 dagen weg', () => {
  const m = maak(), f = path.join(m.APP_DATA, 'klap.json');
  fs.writeFileSync(f, JSON.stringify({ ['hoofd:' + A]: { s: 'open', t: new Date(Date.now() - 31 * 864e5).toISOString() } }));
  assert.deepEqual(m.deel.appKlapVoor('hoofd'), {});
  fs.writeFileSync(path.join(m.APP_DATA, 'uit'), '');
  assert.equal(m.deel.appKlapVoor('hoofd'), null);
  fs.unlinkSync(path.join(m.APP_DATA, 'uit'));
  fs.writeFileSync(f, '{kapot');
  assert.equal(m.deel.appKlapVoor('hoofd'), null);
  assert.equal(m.zet({ kanaal: 'hoofd', jobs: [A], stand: 'open' })[0], 503);
  assert.equal(fs.readFileSync(f, 'utf8'), '{kapot');
});
