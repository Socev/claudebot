'use strict';
// wv5311: Onderweg meet de locatie naast Tasker. Toetst server-delen/locatie-app.js met een nep-databank en een nep-pushdienst, en het slotspoor
// in server-delen/invoerslot-locatie.js. Verzonnen coördinaten (de Dam). Geen netwerk. Gebruik: node test/locatie-app.test.js
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
let goed = 0, mis = 0;
const t = (n, ok, x) => { ok ? goed++ : mis++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (ok || x === undefined ? '' : '  [' + JSON.stringify(x).slice(0, 300) + ']')); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'locapp-'));
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sql = [], wek = [], audit = [], fouten = []; let dbStuk = false, wekStatus = 201, primair = true;
const V = { publiek: 'B' + 'x'.repeat(86), op: Date.now() };
const S = { APP_DATA: W, path, require, podMap: path.join(__dirname, '..'), appStaat: {}, appSha: sha, rolPrimair: () => primair, appVapid: async () => V, appVapidJwt: () => 'jwt',
  appLeesJson: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } }, appSchrijfJson: (f, o) => fs.writeFileSync(f, JSON.stringify(o)),
  appYmd: (n) => new Date(n).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), appPushEndpointOk: (u) => /^https:\/\/fcm\.googleapis\.com\//.test(u),
  appSbRpc: async (fn, b) => { if (dbStuk) throw new Error('db'); sql.push([fn, b]); return fn === 'sb_locatie_app' ? { nieuw: b.p.metingen.length, plekken: [{ id: 1, lat: 52.373, lon: 4.893, straal: 150 }] } : 7; },
  logError: (w, e) => fouten.push(w), telAudit: (o) => audit.push(o),
  telStuur: (r, s, o) => { r.status = s; r.o = o; }, telWeiger: (r, s, f) => { r.status = s; r.o = { ok: false, fout: f }; },
  fetch: async (u, o) => { wek.push([u, o]); return { status: wekStatus, text: async () => '' }; } };
const L = require('../server-delen/locatie-app.js')(S);
const tel = { id: 'ab12' }, code = 'c'.repeat(120), wacht = () => new Promise((r) => setTimeout(r, 30));
const stuur = async (o) => { const r = { _tel: {} }; await L.locatieAppRoute(r, tel, typeof o === 'string' ? o : JSON.stringify(o)); await wacht(); return r; };
const M = (o) => Object.assign({ t: Date.now(), reden: 'vast', lat: 52.373, lon: 4.893, acc: 12, bat: 70, laadt: false, ms: 900 }, o);
(async function () {
  t('zonder stand: niets te vragen', await L.locatieAppVraag('slot') === false && wek.length === 0);
  for (const x of ['geen json', '[]', '{}', '{"aan":1}', '{"aan":true,"metingen":3}']) t('rommel geweigerd: ' + x, (await stuur(x)).status === 400);
  let r = await stuur({ v: 25, aan: true, mag: { altijd: true, accu: true, precies: true, gebieden: 3 }, metingen: [M({ verbruik: { cpu_ms: 5, gps_ms: 0, rommel: 'x' } }), M({ reden: 'anders' }), M({ t: 5 }), M({ lat: 'x' }), null] });
  t('goede metingen door, rommel eruit, halve plaats = geen plaats', r.status === 200 && sql[0][1].p.metingen.length === 2 && sql[0][1].p.metingen[1].lon === null && !('rommel' in sql[0][1].p.metingen[0].verbruik), sql[0]);
  t('antwoord: plekken, sleutel, nieuwe wekcode nodig', r.o.plekken.length === 1 && r.o.sleutel === V.publiek && r.o.wek_nieuw === true, r.o);
  t('eerste keer = auditregel zonder plaats', r._tel.stil === false && /locatie aan/.test(r._tel.reden) && !/52/.test(r._tel.reden), r._tel);
  r = await stuur({ v: 25, aan: true, push: code, push_sleutel: 'andere', mag: { altijd: true, accu: true, precies: true, gebieden: 3 } });
  t('wekcode van een andere sleutel telt niet', r.o.wek_nieuw === true && wek.length === 0 && r._tel.stil === true, r.o);
  await stuur({ aan: true, push: 'http://elders/x', push_sleutel: V.publiek }); t('een adres is geen wekcode', wek.length === 0);
  r = await stuur({ v: 25, aan: true, push: code, push_sleutel: V.publiek });
  t('goede wekcode: meteen één proefvraag', r.o.wek_nieuw === false && wek.length === 1 && wek[0][0] === 'https://fcm.googleapis.com/fcm/send/' + code, wek);
  t('de vraag is leeg en dringend', wek[0][1].body === '' && wek[0][1].headers.Urgency === 'high' && wek[0][1].headers.TTL === '300');
  t('verzoek en uitslag naar de databank', sql.filter((x) => x[0] === 'sb_locatie_app_verzoek').map((x) => JSON.stringify(x[1])).join() === '{"p_reden":"eerste"},{"p_reden":"eerste","p_id":7,"p_status":201}');
  t('binnen vijf minuten geen tweede', await L.locatieAppVraag('slot') === false && wek.length === 1);
  S.appStaat.locatieApp.laatst = 0; primair = false; t('passieve kant vraagt niets', await L.locatieAppVraag('slot') === false && wek.length === 1); primair = true;
  dbStuk = true; r = await stuur({ aan: true, push: code, push_sleutel: V.publiek, metingen: [M()] }); t('databank weg: 503, telefoon houdt zijn metingen', r.status === 503); dbStuk = false;
  wekStatus = 410; t('wekcode vervallen', await L.locatieAppVraag('slot') === false && L.locatieAppInfo().wekken === false && audit.length === 1);
  r = await stuur({ aan: true, push: code, push_sleutel: V.publiek }); t('dezelfde dode code: vraag een nieuwe', r.o.wek_nieuw === true && L.locatieAppInfo().wekken === false); wekStatus = 201;
  S.appStaat.locatieApp.laatst = Date.now(); await stuur({ aan: true, push: code + 'd', push_sleutel: V.publiek }); S.appStaat.locatieApp.laatst = 0;
  // proefmomenten: precies drie op een dag, tussen 08:00 en 22:00, ook als de klok om de 5 minuten tikt
  const nul = Date.parse('2026-12-29T00:00:00+01:00'); let n = 0; const uren = [];
  const b = path.join(W, 'locatie-app.json'), o = JSON.parse(fs.readFileSync(b)); o.sinds = '2026-12-28T20:00:00Z'; fs.writeFileSync(b, JSON.stringify(o));
  for (let i = 0; i < 288; i++) if (L.locatieAppTik(nul + i * 300000)) { n++; uren.push(i / 12); }
  t('drie proefvragen per dag tussen 8 en 22 uur', n === 3 && uren.every((u) => u >= 8 && u <= 22.2), uren);
  n = 0; for (let i = 0; i < 288; i++) if (L.locatieAppTik(nul + 20 * 86400000 + i * 300000)) n++; t('na twee weken geen proefvragen meer', n === 0);
  await wacht(); const k = wek.length; r = await stuur({ aan: false }); S.appStaat.locatieApp.laatst = 0;
  t('uit is uit', r.o.plekken.length === 0 && r.o.wek_nieuw === false && await L.locatieAppVraag('slot') === false && wek.length === k && L.locatieAppInfo().aan === false);

  // het slotspoor
  const spoor = [], vraag = []; let loc = { ontvangen: 'x', leeftijd_s: 60, nu: new Date().toISOString(), gemeten: new Date().toISOString(), klasse: 'overig', plek: null };
  const kop = {}; for (const m of fs.readFileSync(path.join(__dirname, '../server-delen/invoerslot-locatie.js'), 'utf8').match(/const \{ (.*?) \} = S;/)[1].split(', ')) kop[m] = undefined;
  const I = require('../server-delen/invoerslot-locatie.js')(Object.assign(kop, { podMap: '.', require, appStaat: { locatie: {} }, APP_LOCATIE_CACHE_MS: -1, APP_LOCATIE_VERS_S: 1200, APP_PLEKKEN: { Tolgaarde: 'Praktijk' }, APP_VAST_AGENDA_DICHT: false,
    appRegister: () => ({}), appNoodLoopt: () => null, appSbRpc: async () => loc, appAudit: (x) => spoor.push(x), logError: (w, e) => fouten.push(w + e), locatieAppVraag: (x) => vraag.push(x), APP_SLOT_VRIJ: new Set() }));
  const pc = { id: 'pc1', soort: 'vast', vaste_plek: 'Tolgaarde' };
  let s = await I.appSlot(pc); loc.leeftijd_s = 180; await I.appSlot(pc);
  t('slot dicht: één regel met reden, niet elke minuut', !s.open && spoor.length === 1 && spoor[0].status === 423 && /niet op Tolgaarde/.test(spoor[0].reden) && vraag.length === 1, spoor);
  loc.leeftijd_s = 1500; await I.appSlot(pc); t('andere reden: nieuwe regel', spoor.length === 2 && /25 min oud/.test(spoor[1].reden), spoor);
  loc = Object.assign({}, loc, { leeftijd_s: 5, klasse: 'werk', plek: 'Praktijk' }); s = await I.appSlot(pc); t('weer open: één regel', s.open && spoor.length === 3 && spoor[2].status === 200 && vraag.length === 2, spoor);
  await I.appSlot({ id: 'tel', soort: 'reist' }); t('een meereizend apparaat laat geen spoor na', spoor.length === 3);
  t('alleen de verwachte foutregel (databank weg)', fouten.join() === 'locatie-app', fouten);
  console.log('locatie-app: ' + goed + ' groen, ' + mis + ' rood'); fs.rmSync(W, { recursive: true, force: true }); process.exit(mis ? 1 : 0);
})();
