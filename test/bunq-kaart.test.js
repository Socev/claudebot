'use strict';
// bunq-kaart.test.js — bunq-kaart.js (wv4877) tegen een nagebootste, ondertekende bunq op 127.0.0.1. Alle nummers zijn verzonnen.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const { spawn } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'bkt-'));
const cl = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), sv = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
fs.mkdirSync(path.join(W, 'bunq'), { recursive: true });
fs.writeFileSync(path.join(W, 'bunq/staat.json'), JSON.stringify({ private_key_pem: cl.privateKey.export({ type: 'pkcs8', format: 'pem' }), installation_token: 'i'.repeat(40), server_public_key: sv.publicKey.export({ type: 'spki', format: 'pem' }), user_id: 42 }));
const M = { log: [], kaarten: null, rek: null, weiger: null, posten: [], doeNiets: false };
function kaart(x) {
  return { CardDebit: Object.assign({ id: 7, status: 'ACTIVE', order_status: 'VIRTUAL_DELIVERY', card_limit: { currency: 'EUR', value: '100.00' }, name_on_card: 'D PROEF', monetary_account_id_fallback: null,
    pin_code_assignment: [{ type: 'PRIMARY', monetary_account_id: 11 }], primary_account_numbers: [{ four_digit: '1111', type: 'X' }], card_generated_cvc2: { CardGeneratedCvc2: { cvc2: '987' } } }, x || {}) };
}
function rek(id, naam, x) { return { MonetaryAccountBank: Object.assign({ id: id, status: 'ACTIVE', description: naam, currency: 'EUR', balance: { currency: 'EUR', value: '80.00' }, alias: [] }, x || {}) }; }
function begin() { M.log = []; M.kaarten = [kaart(), kaart({ id: 8, primary_account_numbers: [{ four_digit: '2222' }], pin_code_assignment: [{ monetary_account_id: 12 }] })]; M.rek = [rek(11, 'Socev betalen'), rek(12, 'Boodschappen')]; M.weiger = null; M.posten = []; M.doeNiets = false; }
const srv = http.createServer(function (q, r) {
  let b = ''; q.on('data', (c) => { b += c; }); q.on('end', function () {
    const u = new URL(q.url, 'http://x'); M.log.push({ m: q.method, p: u.pathname, b: b });
    let st = 200, a = { Response: [] };
    if (q.method === 'POST' && u.pathname === '/v1/session-server') a = { Response: [{ Token: { token: 'S'.repeat(40) } }, { UserPerson: { id: 42, session_timeout: 3600 } }] };
    else if (u.pathname === '/v1/user/42/monetary-account') a.Response = M.rek;
    else if (u.pathname === '/v1/user/42/card') a.Response = M.kaarten;
    else if (u.pathname === '/v1/user/42/monetary-account/11/payment') a.Response = M.posten;
    else if (q.method === 'PUT') {
      const sig = q.headers['x-bunq-client-signature'];
      if (!crypto.verify('RSA-SHA256', Buffer.from(b), cl.publicKey, Buffer.from(String(sig), 'base64'))) { st = 466; a = { Error: [{ error_description: 'handtekening' }] }; }
      else if (M.weiger && M.weiger(JSON.parse(b))) { st = 400; a = { Error: [{ error_description: 'limit too low' }] }; }
      else { const id = Number(u.pathname.split('/').pop()); if (!M.doeNiets) M.kaarten.find((k) => k.CardDebit.id === id).CardDebit.card_limit = JSON.parse(b).card_limit; a = { Response: [{ Id: { id: id } }] }; }
    } else st = 404;
    const t = JSON.stringify(a);
    r.writeHead(st, { 'X-Bunq-Server-Signature': crypto.sign('RSA-SHA256', Buffer.from(t), sv.privateKey).toString('base64') }); r.end(t);
  });
});
function draai(op, inv) {
  return new Promise(function (k) {
    const p = spawn(process.execPath, [path.join(__dirname, '../bunq-kaart.js'), op], { env: { PATH: process.env.PATH, BANK_DIR: W, BUNQ_API_BASIS: 'http://127.0.0.1:' + srv.address().port, BUNQ_PAUZE_MS: '0' } });
    let o = ''; p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { o += d; }); p.on('close', () => { const j = JSON.parse(o.trim().split('\n').pop()); j._ruw = o; k(j); });
    p.stdin.end(JSON.stringify(Object.assign({ bunq_sleutel: 'geheimesleutel', laatste4: '1111' }, inv || {})));
  });
}
const puts = () => M.log.filter((x) => x.m !== 'GET' && x.p !== '/v1/session-server');
test.before(() => new Promise((k) => srv.listen(0, '127.0.0.1', k)));
test.after(() => { srv.close(); fs.rmSync(W, { recursive: true, force: true }); });

test('stand: de ene kaart op de ene rekening, geen CVC of sleutel in de uitvoer', async () => {
  begin(); const u = await draai('stand');
  assert.equal(u.ok, true); assert.deepEqual(u.problemen, []); assert.equal(u.kaart.limiet, 100); assert.equal(u.rekening.saldo, 80);
  assert.doesNotMatch(u._ruw, /987|geheimesleutel/); assert.equal(puts().length, 0);
});
test('limiet: precies één PUT met alleen card_limit, daarna teruggelezen', async () => {
  begin(); const u = await draai('limiet', { bedrag: 42.5 });
  assert.equal(u.ok, true); assert.equal(u.kaart.limiet, 42.5);
  assert.deepEqual(puts().map((x) => [x.m, x.p, x.b]), [['PUT', '/v1/user/42/card/7', '{"card_limit":{"value":"42.50","currency":"EUR"}}']]);
  M.log = []; assert.equal((await draai('limiet', { bedrag: 42.5 })).ok, true); assert.equal(puts().length, 0);   // staat al goed: niets schrijven
});
test('limiet buiten 0–100, met halve centen of geen getal: niets naar bunq', async () => {
  begin();
  for (const b of [100.01, -1, 42.505, '50', null, NaN, 1e9]) { const u = await draai('limiet', { bedrag: b }); assert.equal(u.ok, false, String(b)); }
  assert.equal(puts().length, 0);
});
test('verkeerde kaart: andere rekening, reserverekening, niet actief, twee rekeningen, onbekende cijfers', async () => {
  const g = [
    () => { M.kaarten[0].CardDebit.pin_code_assignment = [{ monetary_account_id: 12 }]; },
    () => { M.kaarten[0].CardDebit.pin_code_assignment.push({ monetary_account_id: 12 }); },
    () => { M.kaarten[0].CardDebit.monetary_account_id_fallback = 12; },
    () => { Object.assign(M.kaarten[0].CardDebit, { status: 'DEACTIVATED', order_status: 'SENT_FOR_PRODUCTION' }); },   // plastic, nog niet geactiveerd
    () => { Object.assign(M.kaarten[0].CardDebit, { status: 'DEACTIVATED', order_status: 'DELIVERED_TO_CUSTOMER' }); },   // plastic, geblokkeerd
    () => { M.kaarten[0].CardDebit.status = 'SUSPENDED'; },
    () => { M.kaarten[0].CardDebit.status = 'PIN_TRIES_EXCEEDED'; },
    () => { M.rek.push(rek(13, 'socev betalen')); },
    () => { M.rek[0].MonetaryAccountBank.description = 'Iets anders'; },
    () => { M.kaarten[0].CardDebit.primary_account_numbers = [{ four_digit: '3333' }]; },
  ];
  for (const f of g) { begin(); f(); const s = await draai('stand'); assert.ok(s.problemen.length > 0, String(f)); const u = await draai('limiet', { bedrag: 10 }); assert.equal(u.ok, false); assert.equal(puts().length, 0, String(f)); }
});
test('digitale kaart: DEACTIVATED met VIRTUAL_DELIVERY is bij bunq de gewone stand, dus bruikbaar (wv4959)', async () => {
  begin(); M.kaarten[0].CardDebit.status = 'DEACTIVATED';
  assert.deepEqual((await draai('stand')).problemen, []);
  assert.equal((await draai('limiet', { bedrag: 0 })).kaart.limiet, 0); assert.equal(puts().length, 1);
});
test('bunq weigert of zegt ja zonder het te doen: niet ok', async () => {
  begin(); M.weiger = (b) => b.card_limit.value === '0.00'; const u = await draai('limiet', { bedrag: 0 });
  assert.equal(u.ok, false); assert.equal(u.reden, 'limiet_geweigerd');
  begin(); M.doeNiets = true; const v = await draai('limiet', { bedrag: 20 }); assert.equal(v.reden, 'niet_bevestigd');
});
test('posten: id, tijd, bedrag en winkel', async () => {
  begin(); M.posten = [{ Payment: { id: 5, created: '2026-12-22 08:00:00.000000', amount: { currency: 'EUR', value: '-42.50' }, type: 'MASTERCARD', counterparty_alias: { display_name: 'Q-Park' } } }];
  const u = await draai('posten', { sinds: '2026-12-20' }); assert.deepEqual(u.posten, [{ id: '5', tijd: '2026-12-22T08:00:00Z', bedrag: -42.5, valuta: 'EUR', soort: 'MASTERCARD', bij: 'Q-Park' }]);
});
