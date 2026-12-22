'use strict';
// wv4945: Nasdaq antwoordt alleen op een aanvraag met taal- en sec-fetch-koppen. Toetst de echte harvester.veiligHaal met een nagebootst
// netwerk (verzonnen antwoorden): koppen alleen naar Nasdaq, ingepakt antwoord uitgepakt binnen dezelfde grens, en de koppeling in de delen.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const path = require('path');
const { PassThrough } = require('stream');
const { EventEmitter } = require('events');
const H = require('../harvester.js');
const N = require('../beleggen-nieuws.js');

const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
// antwoorden: (opts) → { status, headers, body }
function net(antwoorden, gezien) {
  return (opts, cb) => {
    gezien.push(opts);
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => setImmediate(() => {
      const a = antwoorden(opts), res = new PassThrough();
      res.statusCode = a.status || 200; res.headers = a.headers || {};
      cb(res); res.end(a.body || '');
    });
    return req;
  };
}
const antwoord = JSON.stringify({ data: { symbol: 'VBCX', tradesTable: { rows: [{ date: '11/20/2026', close: '$271.83' }] } } });
const deps = (request, extra) => Object.assign({ ua: 'Proef/1', koppen: H.NASDAQ_KOPPEN, lookup, request }, extra);
const URL_N = 'https://api.nasdaq.com/api/quote/VBCX/historical?assetclass=stocks';

for (const [enc, pak] of [['gzip', zlib.gzipSync], ['deflate', zlib.deflateSync], ['br', zlib.brotliCompressSync]]) {
  test('Nasdaq: koppen mee en ' + enc + '-antwoord uitgepakt', async () => {
    const gezien = [];
    const r = await H.veiligHaal(URL_N, deps(net(() => ({ headers: { 'content-encoding': enc }, body: pak(antwoord) }), gezien)), 'application/json');
    assert.deepStrictEqual(N.nasdaqRijen(r.body, 'VBCX', '2026-11-21'), [{ datum: '2026-11-20', slot: '271.83' }]);
    const h = gezien[0].headers;
    assert.strictEqual(h['accept-language'], 'en-US,en;q=0.9');
    assert.strictEqual(h['sec-fetch-mode'], 'cors');
    assert.strictEqual(h['sec-fetch-site'], 'same-site');
    assert.strictEqual(h['sec-fetch-dest'], 'empty');
    assert.match(h['accept-encoding'], /gzip/);
    assert.strictEqual(h['user-agent'], 'Proef/1');
    assert.strictEqual(h.accept, 'application/json');
  });
}

test('ingepakt antwoord boven 3 MB wordt geweigerd', async () => {
  const groot = zlib.gzipSync(Buffer.alloc(4 * 1024 * 1024, 'a'));
  await assert.rejects(H.veiligHaal(URL_N, deps(net(() => ({ headers: { 'content-encoding': 'gzip' }, body: groot }), []))), /3 MB \(uitgepakt\)/);
});

test('andere bron, ook na een omleiding vanaf Nasdaq, krijgt de koppen niet', async () => {
  const gezien = [];
  await H.veiligHaal(URL_N, deps(net((o) => (o.host === 'api.nasdaq.com' ? { status: 302, headers: { location: 'https://live.euronext.com/x' } } : { body: 'ok' }), gezien)));
  assert.strictEqual(gezien.length, 2);
  assert.ok(gezien[0].headers['accept-language']);
  assert.deepStrictEqual(Object.keys(gezien[1].headers).sort(), ['accept', 'accept-encoding', 'user-agent']);
});

test('zonder deps.koppen verandert er niets (Harvester-bronnen)', async () => {
  const gezien = [];
  await H.veiligHaal(URL_N, { lookup, request: net(() => ({ body: 'ok' }), gezien) });
  assert.deepStrictEqual(Object.keys(gezien[0].headers).sort(), ['accept', 'accept-encoding', 'user-agent']);
});

// de koppeling: elk deel dat Nasdaq aanroept geeft NASDAQ_KOPPEN aan veiligHaal mee
test('koersronde en Strateeg geven de koppen mee', async () => {
  const gezien = [], halers = [];
  const nepH = { leesFeed: H.leesFeed, NASDAQ_KOPPEN: H.NASDAQ_KOPPEN, veiligHaal: async (url, d) => { gezien.push(d); return { body: '' }; } };
  const nepModule = { UNIVERSUM: { instrumenten: [], index: { isin: 'X' } }, REGELS: {}, forkKind: () => null,
    maak: (o) => { halers.push(o); return { _db: () => null, _M: new Map() }; } };
  const S = { podMap: path.join(__dirname, '..'), path, fs: { existsSync: () => true }, beleggenApp: {}, SERVER_ECHT: false,
    BELEGGEN_UA: 'a', BELEGGEN_KOERS_UA: 'b', STRATEEG_DB: '/nergens/x.sqlite', logError: (k, e) => { throw new Error(k + ' ' + e.message); },
    require: (p) => (/harvester\.js$/.test(p) ? nepH : /^(path|fs)$/.test(p) ? require(p) : nepModule) };
  const w = require('../server-delen/ovis-beleggen-fase-weekbericht.js')(S);
  assert.ok(w.beleggenNieuws);
  require('../server-delen/beleggen-strateeg.js')(Object.assign({}, S, { BELEGGEN_UA: w.BELEGGEN_UA, BELEGGEN_KOERS_UA: w.BELEGGEN_KOERS_UA }));
  const nieuws = halers.find((o) => o.haalKoers), str = halers.find((o) => 'dbPad' in o), ideeen = halers.find((o) => 'tarieven' in o);
  await nieuws.haalKoers(URL_N, 'application/json');
  await str.haal(URL_N, 'ls');
  await ideeen.haal(URL_N, 'nasdaq');
  assert.strictEqual(gezien.length, 3);
  for (const d of gezien) assert.strictEqual(d.koppen, H.NASDAQ_KOPPEN);
});
