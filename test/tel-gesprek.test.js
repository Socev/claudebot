'use strict';
// wv5216: tel-gesprek.js (tekst voor de stem, natellen, oor), tel-keten.js (hele gesprekken), ws-klein.js en de deur server-delen/tel-praat.js. Verzonnen namen. Gebruik: node test/tel-gesprek.test.js
const assert = require('assert'), net = require('net'), http = require('http'), crypto = require('crypto');
const G = require('../tel-gesprek.js'), K = require('../tel-keten.js'), W = require('../ws-klein.js');
let n = 0, rood = 0; const t = async (naam, f) => { try { await f(); n++; } catch (e) { rood++; console.log('ROOD', naam, '\n   ', String(e && e.message).slice(0, 400)); } };
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
// geluid: ruis = stilte in de auto, toon = iemand praat
const ruis = (ms) => { const b = Buffer.alloc(ms * 48); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i * 7.13) * 25), i * 2); return b; };
const toon = (ms) => { const b = Buffer.alloc(ms * 48); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(6000 * Math.sin(i * 0.4) * (0.6 + 0.4 * Math.sin(i * 0.002))), i * 2); return b; };
// Eén gesprek: hoort = wat de uitschrijver per keer teruggeeft; duid = wat het snelle model ervan maakt; de stem is een toon van 40 ms per teken.
function maak(o) {
  const st = { uit: 0, leeg: 0, log: [], reden: null, gezocht: [], zei: [], opener: 0, vervallen: 0 };
  st.g = K.maakKeten({ uit: (b) => { st.uit += b.length / 48; }, leeg: () => { st.leeg++; }, stand: () => {}, stt: async () => o.hoort.length > 1 ? o.hoort.shift() : o.hoort[0] || '', log: (...x) => st.log.push(x.join(' ')), tekst: (w, x) => { if (w === 'socev') st.zei.push(x.trim()); },
    duid: async (r, x) => (o.duid ? o.duid(x, r) : { soort: 'vraag', vraag: x }), snel: async (v) => (o.weet && o.weet(v)) || null, zoek: async (v, q) => { q.job = 'j' + st.gezocht.push(v); await wacht(o.ms || 50); return { tekst: o.antwoord || 'Dat is zo.' }; },
    stem: async (z, op) => { await wacht(5); const b = toon(Math.min(6000, z.length * 40)); for (let i = 0; i < b.length; i += 4801) op(b.subarray(i, i + 4801)); }, opener: () => { st.opener++; return { tekst: 'Even kijken.', pcm: toon(300) }; }, vervalt: () => { st.vervallen++; }, klaar: (r, i, open) => { st.reden = r; st.info = i; } });
  st.speel = async (b) => { const t0 = Date.now(); for (let i = 0, k = 1; i < b.length; i += 1920, k++) { st.g.in(b.subarray(i, i + 1920)); await wacht(Math.max(0, t0 + k * 40 - Date.now())); } };   // echte tijd: de motor meet met de klok
  st.vraag = async (ms) => { await st.speel(ruis(700)); await st.speel(toon(ms || 900)); await st.speel(ruis(560)); };
  return st;
}
(async () => {
  await t('tijden in woorden, bedragen en telefoonnummer', () => {
    assert.equal(G.voorStem('Rond 17.40 uur. Er staat zes minuten file op de A28.'), 'Rond twintig voor zes. Er staat zes minuten file op de A28.');
    assert.equal(G.voorStem('Morgen: 9.00 werkoverleg, 13.30 tandarts.'), 'Morgen: negen uur werkoverleg, half twee tandarts.');
    assert.equal(G.voorStem('van 8:30 tot 14:00 uur'), 'van half negen tot twee uur'); assert.equal(G.voorStem('om 16.31 uur'), 'om vier uur eenendertig');
    assert.equal(G.voorStem('€ 1.250 en € 87,45'), '1250 euro en 87 euro 45'); assert.match(G.voorStem('Bel 06 12 34 56 78'), /nul zes, twaalf, vierendertig/); assert.equal(G.voorStem('Hij weegt 85.40 kg'), 'Hij weegt 85.40 kg');
    assert.equal(G.voorStem('**Ja.**\n- een\n- twee\n\n*Bron: Nmbrs*'), 'Ja. een. twee');
  });
  await t('natellen: goed gesproken varianten kloppen, een verkeerde tijd of bedrag valt op', () => {
    const o = (z, b) => G.onbekend(z, [b]);
    assert.deepEqual(o('Rond twintig voor zes, zes minuten file op de A achtentwintig', 'Rond 17.40 uur. Er staat zes minuten file op de A28'), []);
    assert.deepEqual(o('Rond tien voor zes', 'Rond 17.40 uur'), ['t350']); assert.deepEqual(o('Nog tweeënzestighonderdvijftig euro', 'Nog € 6.250'), []); assert.deepEqual(o('Nog zestienhonderd euro', 'Nog € 6.250'), ['n1600']);
    assert.deepEqual(o('Op veertien mei tweeduizendnegenentwintig', 'Op 14 mei 2029'), []); assert.deepEqual(o('Dat zijn er 421 8', 'Dat zijn er 4.218'), []); assert.deepEqual(o('van vier uur ’s middags tot elf uur', 'van 16.00 tot 23.00 uur'), []);
  });
  await t('herhalen: bedragen, tijden en datums woord voor woord', () => {
    const b = 'Dat was tien euro vijftig. De tandarts is om half twee, op veertien mei tweeduizend negenentwintig. Nummer negen.'; ['Tien euro vijftig.', 'Om half twee.', 'Op veertien mei.', 'Nummer negen.', 'Eén ding.'].forEach((x) => assert.ok(G.letterlijk(x, b), x)); ['Vijftig euro tien.', 'Om half negen.', 'Tien euro.  Vijftig.', 'Op twee mei.'].forEach((x, i) => { if (i !== 2) assert.ok(!G.letterlijk(x, b), x); });
  });
  await t('wat voor zin is het', () => {
    const s = { 'Hmm, oké.': 'niets', 'Stop maar.': 'stop', 'Dankjewel, dat was het.': 'dank', 'Ben je er nog?': 'contact', 'En dinsdag?': 'vraag', 'O ja, en hoe komt dat?': 'vraag', 'Zet op mijn lijstje dat ik de garage moet bellen.': 'vraag', 'Het tocht.': 'iets' };
    Object.keys(s).forEach((k) => assert.equal(G.soortSnel(k), s[k], k)); assert.ok(G.HANGT.test('Wat is het nummer van?') && G.HANGT.test('Wacht.') && !G.HANGT.test('Wat is het nummer van Truus?'));
  });
  await t('alle getallen in woorden voor de stem', () => {
    const w = (x) => G.inWoorden(G.voorStem(x)); assert.equal(w('Rond € 212. Dat is € 18 meer.'), 'Rond tweehonderdtwaalf euro. Dat is achttien euro meer.'); assert.equal(w('Dat zijn er 4.218, geteld op 1 oktober.'), 'Dat zijn er vierduizend tweehonderdachttien, geteld op één oktober.');
    assert.equal(w('Op 14 mei 2029, termijnen van € 1.250.'), 'Op veertien mei tweeduizend negenentwintig, termijnen van twaalfhonderdvijftig euro.'); assert.equal(w('3811 BK, Dorpsstraat 12a'), '3811 BK, Dorpsstraat 12a'); assert.equal(w('File op de A28, 6 km.'), 'File op de A achtentwintig, zes kilometer.');
    ['Rond € 212.', 'Dat zijn er 4.218.', 'Op 14 mei 2029.', '€ 87,45', 'om 17.40 uur'].forEach((x) => assert.deepEqual(G.onbekend(w(x), [x]), [], x));
  });
  await t('het oor hoort een zachte zin boven het autogeluid en de eigen echo niet', () => {
    let b = 0, e = 0; const oor = G.maakOor({ begin: () => b++, duurt() {}, eind: () => e++ }); const door = (x, luid) => { for (let i = 0; i < x.length; i += 1920) oor.in(x.subarray(i, i + 1920), luid); };
    door(ruis(2000), 0); door(toon(600), 0); door(ruis(800), 0); assert.deepEqual([b, e], [1, 1]);
    const echo = toon(4000); for (let i = 0; i < echo.length; i += 2) echo.writeInt16LE(Math.round(echo.readInt16LE(i) * 0.02), i); door(echo, 3000); assert.equal(b, 1, 'eigen stem telde als David');
  });
  await t('register weet het: het antwoord meteen, letterlijk, zonder "even kijken" en zonder beurt', async () => {
    const s = maak({ hoort: ['Wat is het adres van Truus?'], weet: () => ({ tekst: 'Kerkweg 3.' }) }); await s.vraag(); await s.speel(ruis(600)); assert.deepEqual(s.zei, ['Kerkweg drie.']); assert.equal(s.opener + s.gezocht.length, 0); assert.ok(s.g.info().eerste < 700, 'traag: ' + s.g.info().eerste); s.g.stop('klaar'); assert.equal(s.info.tel.register, 1);
  });
  await t('niemand weet het nog: een zacht geluidje, geen vulzin, één beurt, daarna het antwoord; niets ertussen', async () => {
    const s = maak({ hoort: ['Heeft de boekhouder al gemaild?'], ms: 700, antwoord: 'Ja, vanmorgen.' }); await s.vraag(); await s.speel(ruis(2600)); assert.deepEqual(s.zei, ['Ja, vanmorgen.']); assert.equal(s.opener, 1); assert.deepEqual(s.gezocht, ['Heeft de boekhouder al gemaild?']); s.g.stop('klaar');
  });
  await t('hij praat door Socev heen: binnen een seconde stil; de nieuwe vraag telt', async () => {
    const s = maak({ hoort: ['Wat is het adres van Truus?', 'Nee, van Joost bedoel ik.'], weet: (v) => ({ tekst: /Joost/.test(v) ? 'Dorpsstraat 9.' : 'Kerkweg 3 in een plaats met een hele lange naam ergens in het land, en nog wat uitleg over hoe hij er komt.' }) }); await s.vraag(); await s.speel(ruis(900)); await s.speel(toon(800)); assert.ok(s.leeg >= 1, 'niet gestopt'); await s.speel(ruis(1500)); assert.match(s.zei[s.zei.length - 1], /Dorpsstraat negen/); s.g.stop('klaar');
  });
  await t('hij bromt alleen: Socev gaat verder waar hij was, niet opnieuw', async () => {
    const lang = 'Kerkweg 3 in een plaats met een hele lange naam ergens in het land.', s = maak({ hoort: ['Wat is het adres van Truus?', 'Hmm.'], weet: () => ({ tekst: lang }) }); await s.vraag(); await s.speel(ruis(1200)); const voor = s.uit; await s.speel(toon(560)); await s.speel(ruis(3600)); assert.ok(s.log.includes('onderbroken') && s.log.includes('hervat'), s.log.join('|')); const heel = G.inWoorden(G.voorStem(lang)).length * 40; assert.ok(s.uit - voor > 400 && s.uit < heel + 2600, 'opnieuw: ' + s.uit + ' van ' + heel); s.g.stop('klaar');
  });
  await t('stop: de lopende vraag wordt niet meer uitgesproken', async () => {
    const s = maak({ hoort: ['Hoe duur was de auto?', 'Stop maar.'], ms: 900, antwoord: 'Tien euro.' }); await s.vraag(); await s.speel(ruis(700)); await s.speel(toon(500)); await s.speel(ruis(1800)); if (process.env.V) console.log(s.log, s.gezocht, s.vervallen); assert.ok(!s.zei.some((x) => /Tien/.test(x)), s.zei.join('|')); assert.equal(s.vervallen, 1); s.g.stop('klaar');
  });
  await t('herhalen mag alleen met wat er al gezegd is; verzint het model er iets bij, dan wordt het een vraag', async () => {
    const s = maak({ hoort: ['Wat is het adres van Truus?', 'Hoe laat zei je?'], weet: (v) => (/adres/.test(v) ? { tekst: 'Kerkweg 3.' } : null), duid: (x) => (/laat/.test(x) ? { soort: 'gesprek', zeg: 'Om half vier.', vraag: 'Hoe laat is het?' } : { soort: 'vraag', vraag: x }), antwoord: 'Dat staat er niet bij.' }); await s.vraag(); await s.speel(ruis(700)); await s.vraag(); await s.speel(ruis(1700)); assert.ok(!s.zei.some((x) => /half vier/.test(x)), s.zei.join('|')); assert.equal(s.gezocht.length, 1); s.g.stop('klaar');
  });
  await t('herhalen: altijd het onveranderde stukje van Socev, ook als het model namen en bedragen verwisselt', async () => {
    const s = maak({ hoort: ['Wat krijgen ze allebei?', 'Hoeveel krijgt Mies ook weer?'], weet: (v) => (/allebei/.test(v) ? { tekst: 'Mies krijgt € 100, Sarah krijgt € 200.' } : null), duid: (x) => (/ook weer/.test(x) ? { soort: 'gesprek', zeg: 'Dan krijgt Mies tweehonderd euro.' } : { soort: 'vraag', vraag: x }), antwoord: 'Honderd euro.' }); await s.vraag(); await s.speel(ruis(2000)); await s.vraag(); await s.speel(ruis(1700)); const l = s.zei.filter((x) => /ies/.test(x)); assert.ok(!s.zei.some((x) => /Mies[^,.]*tweehonderd/.test(x)), s.zei.join('|')); s.g.stop('klaar');
  });
  await t('"En dinsdag?" is een nieuwe vraag, geen herhaling van maandag', async () => {
    const s = maak({ hoort: ['Werkt Mies maandag?', 'En dinsdag?'], weet: (v) => (/maandag/.test(v) ? { tekst: 'Ja, Mies werkt maandag van 8.00 tot 17.00 uur.' } : null), duid: (x) => (/dinsdag/.test(x) ? { soort: 'gesprek', vraag: 'Werkt Mies dinsdag?', zeg: 'Ja, Mies werkt van acht uur tot vijf uur.' } : { soort: 'vraag', vraag: x }), antwoord: 'Nee, dinsdag is Mies vrij.' }); await s.vraag(); await s.speel(ruis(2400)); await s.vraag(500); await s.speel(ruis(1700)); assert.deepEqual(s.gezocht, ['Werkt Mies dinsdag?']); assert.match(s.zei[s.zei.length - 1], /dinsdag is Mies vrij/); s.g.stop('klaar');
  });
  await t('tegen de bijrijder: Socev zegt niets', async () => { const s = maak({ hoort: ['Schat, wil jij het raam dichtdoen?'], duid: () => ({ soort: 'ander' }) }); await s.vraag(); await s.speel(ruis(600)); assert.deepEqual(s.zei, []); s.g.stop('klaar'); });
  await t('later antwoord na een andere vraag zegt waar het over gaat', async () => {
    const s = maak({ hoort: ['Heeft de garage al gemaild?', 'Hoe laat gaat de zon onder?'], ms: 3600, antwoord: 'Nog niet.', weet: (v) => (/zon/.test(v) ? { tekst: 'Om 16.31 uur.' } : null), duid: (x) => ({ soort: 'vraag', vraag: x, over: 'je mail aan de garage' }) }); await s.vraag(); await s.speel(ruis(1700)); await s.speel(toon(700)); await s.speel(ruis(3600)); assert.match(s.zei.join(' | '), /vier uur eenendertig.*Nog even over je mail aan de garage: Nog niet/); s.g.stop('klaar');
  });

  await t('de stem hapert halverwege: het antwoord telt niet als gezegd', async () => {
    const zei = [], niet = []; const s = maak({ hoort: ['Hoe duur was de auto?'], antwoord: 'Tien euro.' }); s.g.stop('x'); let n = 0;
    const g = K.maakKeten({ uit() {}, leeg() {}, stand() {}, stt: async () => 'Hoe duur was de auto?', duid: async (r, x) => ({ soort: 'vraag', vraag: x }), snel: async () => null, zoek: async () => ({ tekst: 'Tien euro.' }), opener: () => null, stem: async () => { n++; throw new Error('stuk'); }, gezegd: () => zei.push(1), nietGezegd: () => niet.push(1), klaar() {} });
    for (const b of [ruis(700), toon(900), ruis(1700)]) for (let i = 0; i < b.length; i += 1920) { g.in(b.subarray(i, i + 1920)); await wacht(40); } assert.deepEqual([n, zei.length, niet.length], [2, 0, 1]); g.stop('klaar');
  });
  await t('het snelle model bedenkt een bedrag bij de vraag: zijn eigen woorden gelden', async () => { const s = maak({ hoort: ['Zet klaar dat ik de garage betaal.'], duid: () => ({ soort: 'vraag', vraag: 'Zet klaar dat ik de garage 500 euro betaal.' }) }); await s.vraag(); await s.speel(ruis(1400)); assert.deepEqual(s.gezocht, ['Zet klaar dat ik de garage betaal.']); s.g.stop('klaar');
    const r = maak({ hoort: ['Zet klaar dat ik 4218 euro betaal.'], duid: () => ({ soort: 'vraag', vraag: 'Zet klaar dat ik 42 euro betaal.' }) }); await r.vraag(); await r.speel(ruis(1400)); assert.deepEqual(r.gezocht, ['Zet klaar dat ik 4218 euro betaal.']); r.g.stop('klaar'); });
  await t('duurt het te lang, dan telt de melding niet als antwoord; het echte antwoord komt later', async () => {
    const zei = []; const s = maak({ hoort: ['Hoe duur was de auto?'] }); s.g.stop('x'); const gezegd = [];
    const g = K.maakKeten({ uit() {}, leeg() {}, stand() {}, tekst: (w, x) => { if (w === 'socev') zei.push(x.trim()); }, stt: async () => 'Hoe duur was de auto?', duid: async (r, x) => ({ soort: 'vraag', vraag: x }), snel: async () => null, zoek: async () => ({ tekst: 'Dit duurt langer.', later: wacht(1500).then(() => ({ tekst: 'Tien euro.' })) }), opener: () => null, stem: async (z, op) => op(toon(300)), gezegd: (v) => gezegd.push(v.stem), klaar() {} });
    for (const b of [ruis(700), toon(900), ruis(4200)]) for (let i = 0; i < b.length; i += 1920) { g.in(b.subarray(i, i + 1920)); await wacht(40); } assert.deepEqual(zei, ['Dit duurt langer.', 'Tien euro.']); assert.deepEqual(gezegd, ['Tien euro.']); g.stop('klaar');
  });
  // ── websocket ──
  const klant = (poort, kop) => new Promise((ok, nee) => { const c = net.connect(poort, '127.0.0.1', () => c.write('GET /x HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64') + '\r\n' + (kop || '') + '\r\n')); let b = Buffer.alloc(0); c.on('data', (d) => { b = Buffer.concat([b, d]); c.buf = b; if (!c.open && b.indexOf('\r\n\r\n') > 0) { c.open = true; c.kop = b.subarray(0, b.indexOf('\r\n\r\n')).toString(); c.buf = b = b.subarray(b.indexOf('\r\n\r\n') + 4); ok(c); } }); c.on('error', nee); });
  const masker = (op, d, fin) => { const m = crypto.randomBytes(4), k = d.length < 126 ? Buffer.from([(fin === false ? 0 : 0x80) | op, 0x80 | d.length]) : Buffer.from([(fin === false ? 0 : 0x80) | op, 0x80 | 126, d.length >> 8, d.length & 255]), x = Buffer.from(d); for (let i = 0; i < x.length; i++) x[i] ^= m[i & 3]; return Buffer.concat([k, m, x]); };
  let got = [], dicht = null, zijde = null; const srv = http.createServer(); srv.on('upgrade', (req, sock, head) => { sock.write(W.handdruk(req)); zijde = W.open(sock, head, { tekst: (s) => got.push(s), data: (b) => got.push(b.length), dicht: (c) => { dicht = c; } }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const poort = srv.address().port;
  await t('websocket: tekst, binair, in stukken, ping en sluiten', async () => {
    const c = await klant(poort); c.write(masker(1, Buffer.from('hallo'))); const g = masker(2, Buffer.alloc(3000, 7)); c.write(g.subarray(0, 5)); await wacht(10); c.write(g.subarray(5)); c.write(masker(1, Buffer.from('ab'), false)); c.write(masker(0, Buffer.from('cd'))); c.write(masker(9, Buffer.from('p'))); await wacht(250);
    assert.deepEqual(got, ['hallo', 3000, 'abcd']); assert.equal(c.buf[0], 0x8a); zijde.data(Buffer.alloc(300)); await wacht(200); assert.equal(c.buf.readUInt16BE(5), 300); c.write(masker(8, Buffer.from([3, 232]))); await wacht(30); assert.equal(dicht, 1000);
  });
  await t('websocket: te groot of zonder masker = dicht', async () => { for (const k of [Buffer.from([0x81, 5, 1, 2, 3, 4, 5]), Buffer.concat([Buffer.from([0x82, 0xff]), Buffer.from([0, 0, 0, 0, 0, 9, 0, 0]), Buffer.alloc(4)])]) { dicht = null; const c = await klant(poort); c.write(k); await wacht(30); assert.ok(dicht >= 1002); } });
  await t('ingepakt geluid komt goed terug, ook na een gemist blok', () => { const p = W.maakInpak(), a = toon(40); p(a); p(a); const u = W.uitpak(p(a)); let s = 0, f = 0; for (let i = 0; i < 960; i++) { const x = a.readInt16LE(i * 2); s += x * x; f += (x - u.readInt16LE(i * 2)) ** 2; } assert.ok(s / f > 100, 'ruis ' + s / f); assert.equal(u.length, 1920); assert.equal(W.uitpak(Buffer.from([0, 0, 99, 0, 1])), null); });
  // ── de deur: zelfde controles als de andere /tel-paden, en een heel gesprek over de lijn ──
  const echo = {}, rij = [], audit = []; let uitknop = false; process.env.TEL_PRAAT_UIT = '/tmp/bestaat-niet-' + process.pid; process.env.TEL_PRAAT_NU = require('path').join(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tel-nu-')), 'nu.json'); process.env.GEMINI_API_KEY_AUTO = 'nep';
  const deel = require('../server-delen/tel-praat.js')({ podMap: __dirname + '/..', require: (p) => require(p.replace('./', '../')), appAccessOk: async (r) => (r.headers['x-nep'] ? null : 'geen bewijs'), appRolOk: async () => true, appSleutelMasker: (x) => x, appTeller: () => true, appYmd: () => '2026-12-26', crypto, fs: require('fs'), jobs: {}, logError: (w, e) => audit.push('FOUT ' + w + ' ' + e.message), path: require('path'),
    reqPath: (r) => r.url.split('?')[0], telApparaat: (r) => (r.headers.authorization === 'Bearer goed' ? { t: { id: 'a1', soort: 'onderweg' } } : { fout: 'sleutel onbekend' }), telAudit: (x) => audit.push(x.status + ' ' + x.reden), telBeurtStart: async (a, v) => { rij.start = v; setTimeout(() => { const x = rij.find((y) => y.id === 'job1'); x.soort = 'antwoord'; x.spreek = 'De garage belt morgen.'; }, echo.traag || 300); return { job_id: 'job1' }; }, telConfig: () => ({}), telRij: () => rij, telRijBewaar: () => {}, telSoort: (x) => x.soort,
    telStaat: { hartslag: {} }, telUit: () => uitknop, telWek: () => { echo.wek = true; }, TEL_TTL_MS: 1e6, TEL_VERZOEKEN_PER_UUR: 100, beurtStappen: null, afstreepGesprek: async function (r, ap) { (echo.af = echo.af || []).push(r); await wacht(echo.afTraag || 0); if (echo.afFout) throw new Error('weg'); return echo.afUit || []; }, snelBeurt: function () { echo.beurt = true; echo.boek = [].slice.call(arguments); (echo.teksten = echo.teksten || []).push(echo.boek[3].tekst); }, snelProbeer: async () => null, autoPartnerAan: () => !!echo.partner, autoPartner: () => echo.partner, telOpenerPcm: () => toon(200), telSnelstemAan: () => true, telSnelstemWarm: () => {}, telStemPcm: async (z, op) => { echo.zei = (echo.zei || []).concat(z); op(toon(400)); }, telUitschrijf: async () => ({ tekst: 'Heeft de garage al gebeld?' }) });
  global.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"soort":"vraag","vraag":"Heeft de garage al gebeld?"}' }] } }] }) });
  const deur = http.createServer(); deur.on('upgrade', (req, sock, head) => (deel.telPraatPad(req) ? deel.telPraatUpgrade(req, sock, head) : sock.destroy())); await new Promise((r) => deur.listen(0, '127.0.0.1', r));
  const bel = (kop, pad) => new Promise((ok) => { const c = net.connect(deur.address().port, '127.0.0.1', () => c.write('GET ' + (pad || '/tel/uit?lijst=praat') + ' HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64') + '\r\n' + kop + '\r\n')); let b = Buffer.alloc(0), klaar = false; c.berichten = []; c.geluid = 0; c.on('data', (d) => { b = Buffer.concat([b, d]); if (!klaar) { const i = b.indexOf('\r\n\r\n'); if (i < 0) return; klaar = true; c.status = Number(b.toString('latin1', 9, 12)); b = b.subarray(i + 4); ok(c); } if (c.status !== 101) return; while (b.length >= 2) { let n = b[1] & 127, k = 2; if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); k = 4; } if (b.length < k + n) return; const x = b.subarray(k, k + n); if ((b[0] & 15) === 1) c.berichten.push(JSON.parse(x.toString())); if ((b[0] & 15) === 2) c.geluid += W.uitpak(x).length / 48; b = b.subarray(k + n); } }); c.on('error', () => {}); });
  await t('zonder toegangsbewijs of met een onbekende sleutel geen gesprek; uit = nee', async () => {
    assert.equal((await bel('Authorization: Bearer goed\r\n')).status, 403); assert.equal((await bel('x-nep: 1\r\nAuthorization: Bearer fout\r\n')).status, 401); uitknop = true; assert.equal((await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n')).status, 503); uitknop = false; assert.ok(!deel.telPraatPad({ url: '/tel/uit?wacht=50' }));
  });
  await t('een heel gesprek over de lijn: geluid heen en terug, een gewone beurt, en netjes dicht', async () => {
    const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); assert.equal(c.status, 101); const p = W.maakInpak(), stuur = async (b) => { for (let i = 0; i < b.length; i += 1920) { c.write(masker(2, p(b.subarray(i, i + 1920)))); await wacht(40); } };
    await stuur(ruis(700)); await stuur(toon(900)); assert.equal(deel.telPraatBezig(), 1); await stuur(ruis(2600)); assert.equal(rij.start, 'Heeft de garage al gebeld?'); assert.equal(rij[0].praat, true); assert.equal(rij[0].gespeeld, true); assert.deepEqual(echo.zei, ['De garage belt morgen.']); assert.ok(c.geluid > 500, 'geluid ' + c.geluid); assert.ok(c.berichten.some((x) => x.stand === 'zoekt'));
    c.write(masker(1, Buffer.from('{"stop":1}'))); await wacht(400); assert.ok(c.berichten.some((x) => x.klaar === 'knop')); assert.equal(deel.telPraatBezig(), 0); assert.ok(audit.some((x) => /gesprek knop · 1 vragen/.test(x)), audit.join('|')); assert.ok(!audit.some((x) => /^FOUT/.test(x)), audit.join('|')); assert.ok(!audit.some((x) => /garage/.test(x)), 'inhoud in het log');
  });
  // wv5246 (David 27-12 10:05: "Ik schrok, ik kreeg net 2 minuten later plots de antwoorden")
  const RB = (() => { const src = require('fs').readFileSync(__dirname + '/../server-delen/rij-beurt-item-schijf.js', 'utf8'), a = src.indexOf('function telVolgende('), b = src.indexOf('\n}', a) + 2; return new Function('telRij', 'S', src.slice(a, b) + '; return telVolgende;')(() => rij, { TEL_ZELF_HERHAAL_MS: 1 }); })();
  const inEens = async (c, b) => { const p = W.maakInpak(); for (let i = 0; i < b.length; i += 1920) { c.write(masker(2, p(b.subarray(i, i + 1920)))); await wacht(40); } };
  await t('stop met de knop terwijl er nog gezocht wordt: het late antwoord wordt nooit voorgelezen', async () => {
    rij.length = 0; echo.wek = false; echo.zei = []; echo.traag = 1300; const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(c, Buffer.concat([ruis(700), toon(900), ruis(1500)])); assert.equal(rij.length, 1); c.write(masker(1, Buffer.from('{"stop":1}'))); await wacht(1400);
    assert.equal(rij[0].soort, 'antwoord'); assert.equal(RB('a1'), null); assert.deepEqual(echo.zei, []); assert.equal(echo.wek, false);
  });
  await t('Klaar vlak na het laatste woord (wv5326): één antwoord langs de gewone weg, hooguit een minuut geldig, en het staat in het verslag', async () => {
    rij.length = 0; echo.zei = []; echo.wek = false; echo.boek = null; echo.partner = { dicht: false, bron: () => [], breek() {}, stop() {}, zeg: async (b, op) => { op('Mooi zo.'); return { ok: true, tekst: 'Mooi zo, dan is dat geregeld.' }; } };
    const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(c, Buffer.concat([ruis(700), toon(900)])); c.write(masker(1, Buffer.from('{"stop":1}'))); await wacht(300); c.destroy(); await wacht(1500); echo.partner = null;
    assert.equal(rij.length, 1); assert.equal(rij[0].spreek, 'Mooi zo, dan is dat geregeld.'); assert.ok(rij[0].tot - Date.now() <= 60000); assert.equal(RB('a1'), rij[0]); assert.equal(echo.wek, true); assert.deepEqual(echo.zei, []); assert.match(echo.boek[3].tekst, /^\*\*Jij:\*\* Heeft de garage al gebeld\?\n\n\*\*Socev:\*\* Mooi zo/); assert.equal(deel.telPraatBezig(), 0);
  });
  await t('wv5329: wat hij afhandelde staat onder het gesprek; bij een fout komt het gesprek toch, en een blijvend bestand van een herstart ook', async () => {
    const fs = require('fs'), pd = require('path'), map = pd.dirname(process.env.TEL_PRAAT_NU); const praat = async () => { rij.length = 0; echo.boek = null; echo.partner = { dicht: false, bron: () => [], breek() {}, stop() {}, zeg: async (b, op) => { op('Mooi zo.'); return { ok: true, tekst: 'Mooi zo.' }; } };
      const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(c, Buffer.concat([ruis(700), toon(900), ruis(1200)])); c.write(masker(1, Buffer.from('{"stop":1}'))); await wacht(300); c.destroy(); };
    echo.af = []; echo.afUit = ['Papier aan de straat', 'Bel de garage']; echo.afTraag = 700; await praat(); assert.equal(echo.boek, null, 'wacht op het afstrepen'); assert.equal(fs.readdirSync(map).filter((x) => /boek-\d+$/.test(x)).length, 1); await wacht(900);
    assert.match(echo.boek[3].tekst, /\n\n\*\*Van je lijst gehaald:\*\* Papier aan de straat; Bel de garage$/); assert.equal(echo.af.length, 1); assert.equal(echo.af[0][0].wie, 'David'); assert.deepEqual(fs.readdirSync(map), []);
    echo.afTraag = 0; echo.afFout = true; await praat(); assert.ok(echo.boek && !/Van je lijst/.test(echo.boek[3].tekst)); echo.afFout = false; echo.afUit = [];
    fs.writeFileSync(process.env.TEL_PRAAT_NU + '.boek-123', JSON.stringify({ id: 'a1', app_apparaat: 'a1', begin: 123, eind: 60123, regels: [{ wie: 'David', t: 'Van voor de herstart.' }] })); fs.writeFileSync(process.env.TEL_PRAAT_NU, JSON.stringify({ id: 'a1', app_apparaat: 'a1', begin: 456, eind: 60456, regels: [{ wie: 'David', t: 'Nieuwer gesprek.' }] })); echo.teksten = []; echo.boek = null; echo.partner = null; const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await wacht(200); c.destroy(); await wacht(100);
    assert.deepEqual(echo.teksten, ['**Jij:** Van voor de herstart.', '**Jij:** Nieuwer gesprek.']); assert.deepEqual(fs.readdirSync(map), []);
  });
  await t('de lijn valt weg: niets vanzelf; opent hij weer een gesprek, dan met zijn vraag erbij', async () => {
    rij.length = 0; echo.zei = []; echo.traag = 1300; const c = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(c, Buffer.concat([ruis(700), toon(900), ruis(1500)])); assert.equal(rij.length, 1); c.destroy(); await wacht(1400); assert.equal(rij[0].soort, 'antwoord'); rij[0].tot = Date.now() + 1e6; rij[0].apparaat = 'a1';
    assert.equal(RB('a1'), null); assert.deepEqual(echo.zei, []); assert.ok(rij[0].bewaard); const d = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(d, ruis(2600)); assert.deepEqual(echo.zei, ['Je vroeg daarnet nog: Heeft de garage al gebeld? De garage belt morgen.']); assert.equal(rij[0].gespeeld, true); d.write(masker(1, Buffer.from('{"stop":1}'))); await wacht(300);
    delete rij[0].bewaard; delete rij[0].gespeeld; assert.ok(RB('a1'), 'kruisproef: zonder bewaard zou hij wel gaan');
  });
  await t('hij opent weer terwijl er nog gezocht wordt: het antwoord komt in dat gesprek; valt de lijn weg vóór het klonk, dan blijft het bewaard', async () => {
    rij.length = 0; echo.zei = []; const x = { id: 'oud1', apparaat: 'a1', soort: 'bezig', bewaard: Date.now(), vraagtekst: 'Belt de garage?', tot: Date.now() + 1e6 }; rij.push(x); const d = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await inEens(d, ruis(1400)); assert.deepEqual(echo.zei, []); x.soort = 'antwoord'; x.spreek = 'Ja.'; await inEens(d, ruis(2400)); assert.deepEqual(echo.zei, ['Je vroeg daarnet nog: Belt de garage? Ja.']); assert.equal(x.gespeeld, true); d.destroy(); await wacht(100);
    const y = { id: 'oud2', apparaat: 'a1', soort: 'antwoord', bewaard: Date.now(), vraagtekst: 'En nu?', spreek: 'Nee.', tot: Date.now() + 1e6 }; rij.push(y); const e = await bel('x-nep: 1\r\nAuthorization: Bearer goed\r\n'); await wacht(1300); e.destroy(); await wacht(200); assert.ok(!y.gespeeld && y.bewaard);
  });
  await t('hoe lang nog? eerlijk antwoord, en één keer waar hij in zoekt', async () => {
    const s = maak({ hoort: ['Heeft de garage al gemaild?', 'Hoe lang denk je nog?'], ms: 9500, antwoord: 'Nog niet.' }); await s.vraag(); await s.speel(ruis(2500)); await s.speel(toon(700)); await s.speel(ruis(9000)); const heel = s.zei.join(' | '); assert.match(heel, /Ik zoek het nog op\. Meestal duurt het een halve minuut/); assert.match(heel, /Nog niet/); assert.ok(!/even kijken|nog mee bezig|momentje/i.test(heel), heel); s.g.stop('klaar');
  });
  deur.close(); srv.close(); console.log('tel-gesprek: ' + n + ' groen, ' + rood + ' rood'); process.exit(rood ? 1 : 0);
})();
