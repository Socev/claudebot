#!/usr/bin/env bash
# Toetst de huur-koppeling in server.js (wv4466) in een vm-context tegen een wegwerp-facturendatabank: huStaatIo (reserveren, alleen vooruit,
# audit), huPdf (alleen HUUR2027nnn uit FACTUREN_DIR/huur), huRegisterAan, huKaartZet/huKnopVoor/huVrijgeven (vingerafdruk, kaart onveranderd)
# en één ronde met nep-verzender. Raakt Gmail, de verzender, /opt/data/facturen en de vault niet. Gebruik: bash test/facturen-huur-pod.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
let goed = 0, fout = 0;
const toets = (n, ok, x) => { if (ok) goed++; else fout++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + JSON.stringify(x).slice(0, 300) + ']' : '')); };
const sj = require(require('path').resolve('test/server-bron.js')).plat();
const stuk = (a, b) => { const i = sj.indexOf(a), j = sj.indexOf(b, i); if (i < 0 || j < 0) throw new Error('stuk niet gevonden: ' + a); return sj.slice(i, j); };
const code = stuk('const HU_MOD = (function', 'setInterval(function () { huTik()') + '\n' + stuk('async function huKaartZet(', '\nconst autoAgentLog');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'huurpod-'));
const D = require('./facturen-db.js');
const H = require('./facturen-huur.js');
fs.mkdirSync(path.join(W, 'huur'));
const pdfs = {};
for (const r of H.REEKS) { pdfs[r.nummer] = Buffer.from('%PDF-1.3 proef ' + r.nummer); r.sha256 = crypto.createHash('sha256').update(pdfs[r.nummer]).digest('hex'); fs.writeFileSync(path.join(W, 'huur', r.nummer + '.pdf'), pdfs[r.nummer]); }
H.HUUR.aan = 'huurder@voorbeeld.nl'; H.HUUR.cc = 'verkoop@voorbeeld.nl';
fs.writeFileSync(path.join(W, 'reg.json'), JSON.stringify({ rijen: [{ id: 'huurfactuur-rondom-2027', status: 'aan' }] }));
const fdb = D.open(path.join(W, 'db'));
const kaarten = [], berichten = [], verstuurd = [];
const ctx = { require: (m) => (m === path.join(__dirname || '.', 'facturen-huur.js') || /facturen-huur\.js$/.test(m) ? H : require(m)), __dirname: process.cwd(), path, fs, crypto, process: { env: { HUUR_REGISTER: path.join(W, 'reg.json') } },
  facturenMod: { transactie: D.transactie, audit: D.audit }, FACTUREN_DIR: W, SERVER_ECHT: true, rolPrimair: () => true, facturenOpen: () => fdb, logError: (w, e) => console.log('logError', w, e && e.message),
  appSbRpc: async (f, a) => { kaarten.push(a.p); return Object.assign({}, a.p, { voor_jou: { ok: true } }); }, appStaat: {}, appVastJaDicht: (a) => !!(a && a.soort === 'vast'),
  berichtIntern: async (d) => { berichten.push(d); return { status: 200 }; }, bsZoek: async () => ({ mails: [] }), potVzVerzenderOk: async () => true,
  potVzVerstuur: async (v) => { verstuurd.push(v); return { status: 200, j: { ok: true, message_id: 'm1' } }; }, facturenSpecMailluik: async () => ({ concept_id: 'c1' }),
  schrijfLog: () => {}, nu: () => '', velden: () => '', VV: () => ({ lees: () => '', schrijf: () => {} }), VAULT: W, Buffer, Date, JSON, Math, String, Number, Object, Array, Promise, Error, Set, Map, RegExp, console };
vm.createContext(ctx);
vm.runInContext(code + '\nthis.huStaatIo = huStaatIo; this.huPdf = huPdf; this.huRegisterAan = huRegisterAan; this.huKaartZet = huKaartZet; this.huKnopVoor = huKnopVoor; this.huVrijgeven = huVrijgeven; this.huIo = huIo; this.huInfo = huInfo; this.huStaat = huStaat;', ctx);
(async () => {
  const st = ctx.huStaatIo(fdb), iso = '2027-02-01T09:30:00.000Z';
  toets('huPdf: vaste PDF, en niets buiten HUUR2027nnn', ctx.huPdf('HUUR2027002').equals(pdfs.HUUR2027002) && ctx.huPdf('../db/facturen.sqlite') === null && ctx.huPdf('HUUR2027999') === null);
  toets('huRegisterAan: rij op aan', ctx.huRegisterAan() === true);
  fs.writeFileSync(path.join(W, 'reg.json'), JSON.stringify({ rijen: [{ id: 'huurfactuur-rondom-2027', status: 'uit' }] }));
  toets('huRegisterAan: rij uit → false', ctx.huRegisterAan() === false);
  fs.writeFileSync(path.join(W, 'reg.json'), '{kapot');
  toets('huRegisterAan: onleesbaar → false', ctx.huRegisterAan() === false);
  fs.writeFileSync(path.join(W, 'reg.json'), JSON.stringify({ rijen: [{ id: 'huurfactuur-rondom-2027', status: 'aan' }] }));
  toets('reserveer: eerste keer true', st.reserveer({ termijn: '2027-03', nummer: 'HUUR2027003', status: 'verzenden', aan: 'a@b.nl', cc: 'c@d.nl', pdf_sha256: 'a'.repeat(64), aangemaakt_op: iso, bijgewerkt_op: iso }) === true);
  toets('reserveer: tweede keer false', st.reserveer({ termijn: '2027-03', nummer: 'HUUR2027003', status: 'concept_bezig', aangemaakt_op: iso, bijgewerkt_op: iso }) === false);
  let gooit = false; try { st.reserveer({ termijn: '2027-04', nummer: 'X', status: 'verzenden', aangemaakt_op: iso, bijgewerkt_op: iso }); } catch (e) { gooit = /CHECK/.test(e.message); }
  toets('reserveer: CHECK-fout gooit (geen stil overslaan)', gooit);
  toets('zet: verzenden → verstuurd', st.zet('2027-03', 'verzenden', { status: 'verstuurd', verzonden_op: iso, message_id: 'm' }) === true && st.lees('2027-03').status === 'verstuurd');
  toets('zet: van verkeerde status → false', st.zet('2027-03', 'verzenden', { status: 'onzeker' }) === false);
  gooit = false; try { st.zet('2027-03', 'verstuurd', { status: 'verzenden' }); } catch (e) { gooit = /alleen vooruit/.test(e.message); }
  toets('zet: terug naar verzenden → trigger', gooit);
  st.reserveer({ termijn: '2027-05', nummer: 'HUUR2027005', status: 'concept_bezig', aangemaakt_op: iso, bijgewerkt_op: iso });
  toets('open: alleen hangende rijen', JSON.stringify(st.open().map((r) => r.termijn)) === '["2027-05"]', st.open());
  toets('reserveer: zelfde nummer, andere termijn → false (unieke nummer-index botst eerst)', st.reserveer({ termijn: '2027-06', nummer: 'HUUR2027005', status: 'concept_bezig', aangemaakt_op: iso, bijgewerkt_op: iso }) === false);
  toets('audit: spoor van reserveren en zetten', fdb.db.prepare("SELECT count(*) n FROM audit WHERE object_soort = 'huur'").get().n >= 2);
  // vrijgave
  let x = await ctx.huKaartZet(fdb, 'proef');
  toets('kaart: 200, sleutel huur-vrijgave-1, registerrij als stap', x.status === 200 && x.j.sleutel === 'huur-vrijgave-1' && kaarten[0].stappen.some((s) => s.indexOf('Registerrij huurfactuur-rondom-2027: «') === 0), x);
  const p = Object.assign({}, kaarten[0]);
  let kv = await ctx.huKnopVoor(p, { soort: 'telefoon' });
  toets('knopVoor: verse kaart → v', kv.v && kv.v.id === 1, kv);
  toets('knopVoor: vaste plek → reden', !!(await ctx.huKnopVoor(p, { soort: 'vast' })).reden);
  toets('knopVoor: gewijzigde kaart → reden', /niet meer de kaart/.test((await ctx.huKnopVoor(Object.assign({}, p, { waarom: 'anders' }), { soort: 'telefoon' })).reden || ''));
  ctx.huVrijgeven(kv.v, 'ja', true, { soort: 'telefoon' }, 'knop-ja', 'abcd1234');
  toets('vrijgeven: zonder verse vingerafdruk niets', st.vrijgave() === null);
  ctx.huVrijgeven(kv.v, 'ja', true, { soort: 'telefoon' }, H.BEVESTIGING, 'abcd1234');
  toets('vrijgeven: Ja met vingerafdruk vastgelegd', st.vrijgave() && st.vrijgave().vraag_id === 'abcd1234' && H.vrijgaveGeldig(st.vrijgave()));
  x = await ctx.huKaartZet(fdb, 'proef');
  toets('kaart: na vrijgave → 409', x.status === 409, x);
  // ronde op 1 februari 2027 10:30: alles klopt → versturen met cc
  const u = await H.ronde(ctx.huIo(fdb), { nu: Date.parse(iso), modus: 'auto', van: 'x' });
  toets('ronde via de pod-io: verstuurd met de vaste PDF en cc', u.stap === 'verstuurd' && verstuurd.length === 1 && verstuurd[0].cc === 'verkoop@voorbeeld.nl' && verstuurd[0].bijlage.bytes.equals(pdfs.HUUR2027002) && st.lees('2027-02').status === 'verstuurd', u);
  toets('bericht: bron facturen-huur, gestuurd = geen soort dag', berichten.length === 1 && berichten[0].bron === 'facturen-huur' && berichten[0].soort === undefined, berichten);
  const i = ctx.huInfo();
  toets('huInfo: 12 termijnen, 12 PDF goed, vrijgave vrij, register aan', i.termijnen === 12 && i.pdf_ok === 12 && i.vrijgave.vrij === true && i.register_aan === true && i.volgende === '2027-01', i);
  D.sluit(fdb); fs.rmSync(W, { recursive: true, force: true });
  console.log(`\n${goed} groen, ${fout} rood`); process.exit(fout ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
JS
