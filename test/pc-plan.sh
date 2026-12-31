#!/usr/bin/env bash
# Toetst wv5435 (David 31-12-2026: eerst een plan voor zijn werk-pc, pas na zijn Ja, exact dat): voorleggen (/smal/pc-klus/plan), de passkey-uitdaging met
# de vingerafdruk van het plan, Ja/Nee/Anders op de kaart (voor-jou-knop.js) en wat er in de map van de pc komt. Echte server-delen, nep-databank, eigen
# toetssleutel. Met het echte mk-scripts/pc-klus/pc-klus.py als dat er is (niet in CI), anders een nep-script. Verzonnen toetsdata.
set -u
cd "$(dirname "$0")/.." || exit 1
W=$(mktemp -d /tmp/pcplan.XXXXXX); trap 'rm -rf "$W"' EXIT
W="$W" node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const W = process.env.W; let goed = 0, rood = 0;
const t = (n, ok, x) => { ok ? goed++ : rood++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (ok || x === undefined ? '' : '  [' + JSON.stringify(x).slice(0, 500) + ']')); };
const smalKind = (cmd, args, invoer, ms, env) => new Promise((k) => { let u = ''; const p = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'inherit'] }); p.stdout.on('data', (c) => { u += c; }); p.on('close', (code) => k({ code, stdout: u })); p.stdin.end(invoer || ''); });
const sha = (x) => crypto.createHash('sha256').update(x).digest();
const RP = 'app.voorbeeld.nl', kp = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = kp.publicKey.export({ format: 'jwk' });
const D = { map: W + '/map', reg: W + '/pod/klussen', app: W + '/app' };
for (const m of [D.map + '/in', D.map + '/uit', D.reg, D.app]) fs.mkdirSync(m, { recursive: true });
const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
fs.writeFileSync(D.app + '/apparaten.json', JSON.stringify({ apparaten: [{ naam: 'Toetstelefoon', actief: true, credential: { id: 'credA', publicKey: cose.toString('base64url') } }] }));
fs.writeFileSync(D.app + '/config.json', JSON.stringify({ rp_id: RP }));
const pc = (versie, goedgekeurd) => { fs.writeFileSync(D.map + '/hartslag.json', JSON.stringify({ versie, vergrendeld: false, kent: [sha('credA').toString('hex').slice(0, 16)] })); fs.writeFileSync(D.map + '/uit/zelftest.json', JSON.stringify({ goed: goedgekeurd, werkt: ['edge', 'verkenner'] })); };
pc('pc-klus-v4', true);
const echt = '/opt/data/mk-scripts/pc-klus/pc-klus.py';
if (!fs.existsSync(echt)) { console.log('(pc-klus.py niet aanwezig: alleen in de pod te toetsen)'); process.exit(0); }
fs.writeFileSync(W + '/s.py', 'import os,sys\nos.environ.update(PC_KLUS_MAP=' + JSON.stringify(D.map) + ',PC_KLUS_REG=' + JSON.stringify(D.reg) + ',PC_KLUS_APP=' + JSON.stringify(D.app) + ')\nos.execvp("python3",["python3",' + JSON.stringify(echt) + ']+sys.argv[1:])\n');
process.env.PC_KLUS_SCRIPT = W + '/s.py'; process.env.PC_KLUS_IN = D.map + '/in'; process.env.PC_KLUS_REG = D.reg;
const kaarten = {}, status = []; let nr = 100, knoei = false;
const appSbRpc = async (f, a) => {
  if (f === 'mk_voor_jou_zet') { const p = a.p; const k = { id: ++nr, status: 'open', sleutel: p.sleutel, soort: p.soort, titel: p.titel, waarom: knoei ? p.waarom + ' [weg]' : p.waarom, stappen: p.stappen, herkomst: p.herkomst, prive: false }; kaarten[p.sleutel] = k; return k; }
  if (f === 'mk_voor_jou_status') { if (!['david', 'beheer', 'agent'].includes(a.p_door)) throw new Error('ongeldige door ' + a.p_door); status.push(a);   // zoals de echte functie (wv5436)
    const k = kaarten[a.p_sleutel]; if (k && k.status === a.p_van) k.status = a.p_naar; return { ok: true }; }
  throw new Error('onbekende rpc ' + f);
};
const berichten = [];
const appStaat = { uitdagingen: {}, sessies: {} };
const basis = { berichtIntern: async (b) => { berichten.push(b); return { status: 200 }; }, podMap: process.cwd(), require, path, crypto, fs, smalKind, appSbRpc, appStaat, jobs: { dv0001: { status: 'running', app: { kanaal: 'hoofd', soort: 'bericht' } }, hb0001: { status: 'running' } }, agentsReg: {}, nu: () => Date.now(), rolPrimair: () => true,
  logError: () => {}, schrijfLog: () => {}, velden: () => '', APP_DATA: W };
const deel = (naam, extra) => { delete require.cache[require.resolve('./server-delen/' + naam + '.js')]; return require('./server-delen/' + naam + '.js')(new Proxy(Object.assign({}, basis, extra), { get: (o, k) => (k in o ? o[k] : function () {}) })); };
const smal = deel('smal-state-smal-sync'), as = deel('apparaatsleutel');
const PLAN = (o) => Object.assign({ titel: 'Protocollen ophalen', waarom: 'De teksten zijn nodig voor de site.', programmas: ['edge'], sites: ['voorbeeld.sharepoint.com'], soorten: ['lezen', 'opslaan'], stappen: ['Ik open de map Protocollen en download dertien mappen.'], verandert: 'Er komen bestanden in Downloads.', niet: 'Niets wijzigen in SharePoint.', minuten: 10 }, o);
const inPc = () => fs.readdirSync(D.map + '/in').filter((n) => /\.json$/.test(n));
// wat zijn apparaat doet: de uitdaging tekenen
const thumb = { x: jwk.x, y: jwk.y };
const teken = (vinger, sleutel) => { const ch = as.appSleutelUitdaging(thumb, vinger); const cdj = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: ch.toString('base64url'), origin: 'https://' + RP, crossOrigin: false }));
  const ad = Buffer.concat([sha(RP), Buffer.from([5, 0, 0, 0, 0])]); return { vinger, antwoord: { id: 'credA', clientDataJSON: cdj.toString('base64url'), authenticatorData: ad.toString('base64url'), signature: crypto.sign('sha256', Buffer.concat([ad, sha(cdj)]), sleutel || kp.privateKey).toString('base64url') } }; };
const vragen = {}; let beurten = [];
const ks = { job: 'a'.repeat(16), hash: 'b'.repeat(8) };
const knopDeel = deel('voor-jou-knop', { pcPlan: smal.pcPlan, APP_VJ_PER_UUR: 99, appRolOk: async () => true, appTeller: () => true, appVjPunten: async () => Object.values(kaarten), appVjVraagRegels: () => null, appVjRegisterVraag: async () => ({}), appVjAfgeleid: async () => ({ map: {} }),
  appVjKnopStand: (p) => ({ ks, tekstId: 'c'.repeat(8), tekst: p.titel, kanaal: 'machinekamer', gevoelig: true, gevoeligReden: 'werk-pc', beantwoord: p.status === 'gedaan' ? { keuze: 'ja', t: new Date().toISOString() } : null }), appVragen: () => vragen, appVragenSchrijf: () => {}, appAntwoord: (r) => r && r.antwoord, appVersOk: (a, s) => Date.now() < s.vers_tot,
  appStuur: (res, st, j) => { res.uit = { st, j }; }, appWeiger: (res, st, fout) => { res.uit = { st, j: { ok: false, fout } }; }, appKlok: () => '09:00', appVjDag: () => '31-12', appYmd: () => '2026-12-31', appOntmasker: (x) => x, appVjOpmaakWeg: (x) => x, appVjInhoudHash: () => 'x', appVjBriefingContext: () => '', appKnop: async (q, res, r, a, s, d, kaart) => { beurten.push(kaart); res.uit = { st: 200, j: { ok: true, job_id: 'x' } }; } });
const druk = async (kaart, keuze, sessie, extra) => { const res = { _app: {} }; await knopDeel.appVoorJouKnop({}, res, {}, { id: 'app1' }, sessie || { vers_tot: 0 }, Object.assign({ id: kaart.id, keuze, tekst_id: 'c'.repeat(8) }, extra)); return res.uit; };
const leg = async (o, wie) => { for (const n of fs.readdirSync(D.reg)) { const p = D.reg + '/' + n, j = JSON.parse(fs.readFileSync(p)); j.aangemaakt = '2026-12-01T00:00:00Z'; fs.writeFileSync(p, JSON.stringify(j)); }   // uurgrens
  return smal.smalPcKlus('pc-klus/plan', { plan: PLAN(o) }, wie || { mk: true }); };
(async function () {
  let r = await smal.smalPcKlus('pc-klus', { beurt: 'dv0001', opdracht: 'klik iets' }, {}); t('schermklus zonder plan: 403', r.status === 403 && /plan/.test(r.j.fout), r);
  r = await smal.smalPcKlus('pc-klus', { opdracht: 'klik iets' }, { mk: true }); t('ook voor de machinekamer', r.status === 403, r);
  r = await smal.smalPcKlus('pc-klus/plan', { beurt: 'hb0001', plan: PLAN() }, {}); t('plan van Socev buiten Davids gesprek: 403', r.status === 403, r);
  r = await leg({ opdracht: 'stiekem' }); t('plan met een verborgen opdracht: 400', r.status === 400, r);
  pc('pc-klus-v3', true); r = await leg(); t('werk-pc heeft de oude versie: 409', r.status === 409 && /installeer/.test(r.j.fout), r);
  pc('pc-klus-v4', false); r = await leg(); t('zelftest niet geslaagd: 409', r.status === 409, r); pc('pc-klus-v4', true);
  fs.writeFileSync(W + '/pod/plan-verplicht', 'x'); r = await leg(); t('rem staat erop: 409', r.status === 409, r); fs.unlinkSync(W + '/pod/plan-verplicht');
  r = await leg({ programmas: ['word'], sites: [] }); t('programma dat op zijn pc niet werkt: 409', r.status === 409 && /word/.test(r.j.fout), r);
  knoei = true; r = await leg(); t('kaart niet letterlijk het plan: teruggetrokken', r.status === 502 && !inPc().length, r); knoei = false;
  r = await leg(); const k = kaarten['pc-plan-' + r.j.id], id = r.j.id, v = k.herkomst.pc_plan.vinger;
  t('plan voorgelegd: kaart met titel op ?, alle regels, niets in de map van de pc', r.status === 200 && k.titel === 'Werk-pc: Protocollen ophalen?' && k.stappen.length >= 5 && !inPc().length, { r, k });
  const ch = as.appSleutelUitdaging(thumb, v), gewoon = as.appSleutelUitdaging(thumb); t('uitdaging 80 bytes met plan, 48 zonder', ch.length === 80 && gewoon.length === 48 && ch.subarray(48).equals(gewoon.subarray(16)));
  r = await druk(k, 'ja'); t('Ja zonder vingerafdruk: 403, niets in de map', r.st === 403 && r.j.vers_nodig && !inPc().length, r);
  const vers = (b) => ({ vers_tot: Date.now() + 60000, pc_plan: b });
  r = await druk(k, 'ja', vers()); t('gewone verse vingerafdruk is geen Ja op het plan: 403', r.st === 403 && !inPc().length, r);
  r = await druk(k, 'ja', vers(teken(sha('ander plan').toString('hex')))); t('handtekening van een ander plan: 403', r.st === 403 && !inPc().length, r);
  r = await druk(k, 'ja', vers(teken(v, crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey))); t('nagemaakte handtekening: 409, niets in de map', r.st === 409 && /handtekening/.test(r.j.fout) && !inPc().length, r);
  const st = k.stappen.slice(); k.stappen = st.map((x) => x.replace('dertien', 'veertien')); r = await druk(k, 'ja', vers(teken(v))); t('kaarttekst gewijzigd: 409, niets in de map', r.st === 409 && !inPc().length, r); k.stappen = st;
  const rp = D.reg + '/' + id + '.json', oud = fs.readFileSync(rp, 'utf8'); fs.writeFileSync(rp, oud.replace(/dertien/g, 'veertien')); r = await druk(k, 'ja', vers(teken(v))); t('plan in het register gewijzigd: 409, niets in de map', r.st === 409 && !inPc().length, r); fs.writeFileSync(rp, oud);
  const s = vers(teken(v)); r = await druk(k, 'ja', s); t('geldig Ja: in de map, kaart dicht, geen beurt, vingerafdruk verbruikt', r.st === 200 && r.j.vrijgegeven && /Start/.test(r.j.melding) && inPc().join() === id + '.v4.json' && k.status === 'gedaan' && !beurten.length && s.vers_tot === 0 && !s.pc_plan, { r, in: inPc(), k: k.status });
  fs.unlinkSync(D.map + '/in/' + id + '.v4.json'); k.status = 'open'; r = await druk(k, 'ja', vers(teken(v))); t('tweede keer: 409, niets in de map', r.st === 409 && /al/.test(r.j.fout) && !inPc().length, r);
  r = await leg(); let k2 = kaarten['pc-plan-' + r.j.id]; let p2 = D.reg + '/' + r.j.id + '.json', j2 = JSON.parse(fs.readFileSync(p2));
  j2.verloopt = j2.plan.verloopt = '2026-12-01T00:00:00Z'; j2.plan.aangemaakt = '2026-11-30T00:00:00Z'; fs.writeFileSync(p2, JSON.stringify(j2)); r = await druk(k2, 'ja', vers(teken(k2.herkomst.pc_plan.vinger))); t('verlopen plan: 409, niets in de map', r.st === 409 && !inPc().length, r);
  const n = await smal.pcKlusTik(12); t('verlopen plan: kaart verdwijnt vanzelf', kaarten[k2.sleutel].status === 'vervallen', { n, s: kaarten[k2.sleutel].status });
  r = await leg(); const kt = kaarten['pc-plan-' + r.j.id], idt = r.j.id; await smal.smalPcKlus('pc-klus/stop', { id: idt }, { mk: true }); await smal.pcKlusTik(12); t('ingetrokken plan: kaart verdwijnt vanzelf (wv5436)', kt.status === 'vervallen', kt.status);
  { const rpu = D.reg + '/' + idt + '.json', ju = JSON.parse(fs.readFileSync(rpu)); delete ju.gemeld; ju.status = 'wacht'; fs.writeFileSync(rpu, JSON.stringify(ju)); fs.writeFileSync(D.map + '/uit/' + idt + '.json', JSON.stringify({ id: idt, status: 'klaar', samenvatting: 'Dertien mappen binnen.' }));
    const voor = berichten.length; await smal.pcKlusTik(12); await smal.pcKlusTik(12); t('uitslag van een plan van de machinekamer: precies een bericht (wv5436)', berichten.length === voor + 1 && /Dertien/.test(berichten[voor].tekst) && berichten[voor].kanaal === 'machinekamer', berichten); }
  r = await leg(); let k3 = kaarten['pc-plan-' + r.j.id]; r = await druk(k3, 'nee'); t('Nee: plan weg, geen beurt', r.st === 200 && !beurten.length && JSON.parse(fs.readFileSync(D.reg + '/' + k3.herkomst.pc_plan.id + '.json')).status === 'afgewezen', r);
  r = await smal.pcPlan.ja(k3, teken(k3.herkomst.pc_plan.vinger)); t('Ja na Nee: geweigerd', !r.ok && !inPc().length, r);
  r = await leg(); k3 = kaarten['pc-plan-' + r.j.id]; r = await druk(k3, 'anders', null, { toelichting: 'alleen de eerste map' }); t('Anders: plan weg, gewone beurt met uitleg', beurten.length === 1 && /vervallen/.test(beurten[0].context) && JSON.parse(fs.readFileSync(D.reg + '/' + k3.herkomst.pc_plan.id + '.json')).status === 'afgewezen', beurten);
  console.log('goed ' + goed + ', rood ' + rood); process.exit(rood ? 1 : 0);
})();
JS
