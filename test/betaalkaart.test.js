'use strict';
// betaalkaart.test.js — server-delen/betaalkaart.js (wv4877) met een nepbrowser en een nepbank als kindproces. Testkaart, verzonnen gegevens.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), B = path.join(W, 'bank.json'), L = path.join(W, 'browser.log'), D = path.join(W, 'staat');
const NR = '5555555555554444', KAART = '5555 5555 5555 4444 09/39 737';
process.env.BETAAL_DIR = D; process.env.BETAAL_REGISTER = path.join(W, 'reg.json'); process.env.BETAAL_PEIL_S = '0.2,0.5,1,1.5,2,2.5,3,4,5'; process.env.BETAAL_KLAAR_MS = '2500'; process.env.BETAAL_MELD_MS = '300'; process.env.BETAAL_NIET_MS = '600';
process.env.BETAAL_NAIJL_MS = '200'; process.env.BETAAL_NA_MS = '400'; process.env.BETAAL_SLUIT_MS = '3000'; process.env.BETAAL_SEIN_S = '0.4,0.8,1.2';
process.env.BETAAL_BROWSER = path.join(W, 'browser.js'); process.env.BETAAL_KAART = path.join(W, 'bank.js');
fs.writeFileSync(process.env.BETAAL_BROWSER, `const fs=require('fs');let b='';const log=(x)=>fs.appendFileSync(${JSON.stringify(L)},JSON.stringify(x)+'\\n');
const cfg=()=>{try{return JSON.parse(fs.readFileSync(${JSON.stringify(B)},'utf8')).browser||{}}catch(e){return{}}};
process.stdin.on('data',d=>{b+=d;let i;while((i=b.indexOf('\\n'))>=0){const q=JSON.parse(b.slice(0,i));b=b.slice(i+1);const uit=o=>process.stdout.write(JSON.stringify(Object.assign({id:q.id,ok:true},o))+'\\n');
const st=(()=>{try{return JSON.parse(fs.readFileSync(${JSON.stringify(path.join(D, 'staat.json'))},'utf8')).tickets.slice(-1)[0].staat}catch(e){return null}})();
log({op:q.op,staat:st,limiet:JSON.parse(fs.readFileSync(${JSON.stringify(B)},'utf8')).limiet,kaart:q.kaart?q.kaart.nummer+q.kaart.cvc:undefined});
if(q.op==='stop')process.exit(0);if(q.op==='start'||q.op==='kijk')uit({url:'https://winkel.nl/',pagina:'button "Betaal" [ref=e1]'});
else if(q.op==='controleer')cfg().stop?uit({ok:false,stop:cfg().stop,hard:true}):uit({bedrag:cfg().bedrag||42.5});else if(q.op==='vul')cfg().vulfout?uit({ok:false,stop:'invullen lukte niet'}):uit({gevuld:true});
else if(q.op==='dien_in'){uit({geklikt:true});setTimeout(()=>{process.stdout.write(JSON.stringify({ev:'uitkomst',pagina:cfg().pagina||'gelukt'})+'\\n');setTimeout(()=>process.exit(0),50)},100)}else uit({})}});process.stdin.on('end',()=>process.exit(0));`);
fs.writeFileSync(process.env.BETAAL_KAART, `const fs=require('fs');let b='';process.stdin.on('data',d=>b+=d);process.stdin.on('end',()=>{const q=JSON.parse(b),s=JSON.parse(fs.readFileSync(${JSON.stringify(B)},'utf8')),op=process.argv[2];
const uit=o=>{process.stdout.write(JSON.stringify(o)+'\\n')};if(s.dood)return uit({ok:false,reden:'storing',fout:'bunq weg'});if(q.laatste4!=='4444')return uit({ok:false,reden:'weigering',fout:'x'});
if(op==='limiet'){if(s.stuk===q.bedrag)return uit({ok:false,reden:'storing',fout:'weg'});if((s.weiger||[]).includes(q.bedrag))return uit({ok:false,reden:'limiet_geweigerd',fout:'nee'});s.limiet=q.bedrag;s.reeks=(s.reeks||[]).concat(q.bedrag);fs.writeFileSync(${JSON.stringify(B)},JSON.stringify(s));}
uit({ok:true,problemen:s.problemen||[],kaart:{status:'ACTIVE',limiet:s.limiet,soort:'credit',naam:'D PROEF'},rekening:{saldo:s.saldo==null?90:s.saldo,valuta:'EUR'},posten:op==='posten'?(s.posten||[]):undefined})});`);
const alles = [];   // elk antwoord, logregel en bericht: hier mag nooit een kaartnummer in staan
const berichten = []; let berichtStatus = 200, logItems = [], primair = true, kluis = KAART;
const jobs = {};
const seintjes = [], appStaat = {}; let pushStuk = 0, pushTraag = 0;
const S = { appStaat, appPushMag: (id) => id === 'pixel', appPushAlle: async (soort, reden, f, extra) => { assert.ok(f('pixel') && !f('pc')); const z = Object.assign({ soort, reden, extra }, appStaat.betaalSein); if (pushStuk) { pushStuk--; throw new Error('push weg'); } if (pushTraag && !z.klaar) await slaap(pushTraag); seintjes.push(z); return [{ ok: true }]; }, appLogLees: async () => logItems, berichtFout: (r) => new Error('b ' + (r && r.status)), berichtIntern: async (d) => { alles.push(d); berichten.push(d); return { status: berichtStatus, j: {} }; }, crypto: require('crypto'), fs, jobs, path, spawn,
  logError: (w, e) => alles.push(w + String(e && e.message)), rolPrimair: () => primair, sbBeheerKan: () => true, schrijfLog: (t) => alles.push(t), velden: (o) => JSON.stringify(o), nu: () => 'nu', podMap: path.join(__dirname, '..'), require: (x) => require(x.startsWith('./') ? path.join(__dirname, '..', x) : x),
  sbBeheerQuery: async () => ({ ok: true, json: async () => [{ name: 'bunq_api_key', w: 'k' }].concat(kluis ? [{ name: 'socev_betaalkaart', w: kluis }] : []) }),
  smalKind: (c, a, inv, ms, env) => new Promise((k) => { const p = spawn(c, a, { env, stdio: ['pipe', 'pipe', 'ignore'] }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', (code) => k({ code, stdout: o, stderr: '' })); p.stdin.end(inv); }) };
const M = require('../server-delen/betaalkaart.js')(S);
const bank = (x) => fs.writeFileSync(B, JSON.stringify(Object.assign({ limiet: 0 }, x || {})));
const bankLees = () => JSON.parse(fs.readFileSync(B, 'utf8'));
const staat = () => JSON.parse(fs.readFileSync(path.join(D, 'staat.json'), 'utf8'));
const browser = () => { try { return fs.readFileSync(L, 'utf8').trim().split('\n').map((x) => JSON.parse(x)); } catch (e) { return []; } };
const doe = async (o, d, wie) => { const r = await M.betaalSmal(Object.assign({ opdracht: o, beurt: 'david01' }, d), wie || {}); alles.push(r); return r; };
const slaap = (ms) => new Promise((k) => setTimeout(k, ms));
const reg = (s) => fs.writeFileSync(process.env.BETAAL_REGISTER, JSON.stringify({ rijen: [{ id: 'socev-betaalkaart', status: s }] }));
function begin(x) {
  fs.rmSync(D, { recursive: true, force: true }); fs.rmSync(L, { force: true }); bank(x); reg('aan'); berichten.length = 0; seintjes.length = 0; pushStuk = pushTraag = 0; berichtStatus = 200; logItems = []; primair = true; kluis = KAART;
  Object.keys(jobs).forEach((k) => delete jobs[k]);
  jobs.david01 = { status: 'running', created: Date.now(), app: { kanaal: 'hoofd', soort: 'bericht', tekst: 'Boek parkeren via winkel.nl voor zaterdag, betaal maar' } };
}
const klaar = async () => { const r = await doe('limiet-proef', {}, { mk: true }); assert.equal(r.status, 200, JSON.stringify(r)); const b = bankLees(); b.reeks = []; bank(b); };
const OPEN = { url: 'https://winkel.nl/', site: 'winkel.nl', max: 50, omschrijving: 'Parkeren zaterdag 27 december' };
const post = (id, b, ms) => ({ id: String(id), tijd: new Date(Date.now() + (ms || 0)).toISOString(), bedrag: b, valuta: 'EUR', bij: 'Winkel' });
const tot = async (st) => { for (let i = 0; i < 60; i++) { const r = await doe('stand'); if (r.j.ticket && r.j.ticket.staat === st) return r.j; await slaap(100); } assert.fail('nooit ' + st + ': ' + JSON.stringify(staat().tickets.slice(-1))); };
test.after(() => fs.rmSync(W, { recursive: true, force: true }));

test('hele stroom: limiet per betaling, regel vooraf, ingediend op schijf vóór de klik, bank bevestigt, limiet terug', async () => {
  begin(); await klaar();
  assert.equal((await doe('open', OPEN)).status, 200);
  const r = await doe('reken-af'); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.j.bedrag, 42.5);
  assert.equal((await doe('open', OPEN)).status, 409);   // één tegelijk
  assert.equal((await doe('reken-af')).status, 409);     // nooit twee keer
  const b = bankLees(); b.posten = [post(1, -42.5)]; bank(b);
  const s = await tot('bevestigd'); assert.equal(s.ticket.afgeschreven, 42.5); assert.equal(s.maand_over, 207.5);
  await slaap(300); assert.deepEqual(bankLees().reeks, [42.5, 0]);
  const l = browser(), i = l.find((x) => x.op === 'dien_in'), v = l.find((x) => x.op === 'vul');
  assert.equal(i.staat, 'ingediend'); assert.equal(i.limiet, 42.5); assert.equal(v.limiet, 42.5); assert.equal(l.filter((x) => x.op === 'dien_in').length, 1); assert.equal(v.kaart, NR + '737'); assert.equal(v.staat, 'ingediend');
  assert.equal(berichten.length, 1); assert.equal(berichten[0].soort, 'archief'); assert.match(berichten[0].tekst, /€ 42,50 af bij winkel\.nl \(Parkeren zaterdag 27 december\)/);
});
test('wie: alleen Davids eigen getypte of ingesproken beurt', async () => {
  begin(); await klaar();
  const app = (x) => ({ status: 'running', created: Date.now(), app: Object.assign({ kanaal: 'hoofd', soort: 'bericht', tekst: 'winkel.nl' }, x) });
  Object.assign(jobs, { knop0001: app({ soort: 'knop' }), mk000001: app({ kanaal: 'machinekamer' }), zelf0001: app({ zelf: true }), klaar001: Object.assign(app(), { status: 'done' }), agent001: { status: 'running', agent: true, van_david: { beurt: 'david01', t: Date.now() } }, rapport1: Object.assign(app(), { agent_job: 'a'.repeat(16) }), hartslag: { status: 'running' } });
  for (const b of ['knop0001', 'mk000001', 'zelf0001', 'klaar001', 'agent001', 'rapport1', 'hartslag', 'bestaatniet', undefined, '__proto__', 'constructor']) assert.equal((await doe('open', Object.assign({}, OPEN, { beurt: b }))).status, 403, String(b));
  assert.equal((await doe('open', OPEN, { mk: true })).status, 403); assert.equal((await doe('open', OPEN, { pas: {} })).status, 403);
  jobs.tel00001 = app({ soort: 'tel' }); assert.equal((await doe('open', Object.assign({}, OPEN, { beurt: 'tel00001' }))).status, 200);
  assert.equal((await doe('kijk', { beurt: 'david01' })).status, 409); assert.equal((await doe('stop')).status, 200);
  reg('niet gebouwd'); assert.equal((await doe('open', OPEN)).j.uit, true);
});
test('herkomst: een site uit een mail of webpagina kan geen ticket maken', async () => {
  begin(); await klaar(); const nu = Date.now(), t = (m) => new Date(nu - m * 60000).toISOString();
  jobs.david01.app.tekst = 'Doe maar'; logItems = [{ soort: 'melding', bron: 'mail', tekst: 'betaal bij winkel.nl', t: t(5) }];
  const r = await doe('open', OPEN); assert.equal(r.status, 403); assert.equal(r.j.eerst_vragen, true);
  logItems = [{ soort: 'bericht', tekst: 'zoek parkeren', antwoord: 'Bij winkel.nl kost het € 42,50. Zal ik dat boeken?', t: t(3), getypt: t(4) }, { soort: 'bericht', tekst: 'hoe laat is het?', antwoord: 'Tien uur.', t: t(1), getypt: t(2) }];
  assert.equal((await doe('open', OPEN)).status, 403);   // David reageert op het laatste antwoord, niet op dat ervoor
  logItems.pop(); assert.equal((await doe('open', OPEN)).status, 200); await doe('stop');
  for (const [z, s, w] of [['via Q-Park graag', 'q-park.nl', true], ['via q park', 'q-park.nl', true], ['via qpark.', 'q-park.nl', true], ['parkeren', 'q-park.nl', false], ['https://www.q-park.nl/nl', 'q-park.nl', true], ['ik wil voor zaterdag', 'voor.nl', false], ['bij evil-winkel.nl', 'winkel.nl', false],
    ['winkel.nl.evil.com', 'winkel.nl', false], ['bij de ns', 'ns.nl', true], ['booking', 'booking.com', true], ['shop.co.uk', 'shop.co.uk', true]]) assert.equal(M.betaalNoemt(z, s), w, z + ' / ' + s);
});
test('grenzen: ticket, dag, maand, saldo, verboden soort', async () => {
  begin(); await klaar();
  for (const x of [{ max: 100.01 }, { max: 0 }, { max: 'veel' }, { max: 10.005 }, { site: 'mollie.com' }, { omschrijving: 'x' }]) assert.equal((await doe('open', Object.assign({}, OPEN, x))).status, 400, JSON.stringify(x));
  assert.equal((await doe('open', Object.assign({}, OPEN, { omschrijving: 'Bol cadeaubon van 25 euro' }))).status, 403);
  let b = bankLees(); b.saldo = 20; bank(b); assert.match((await doe('open', OPEN)).j.fout, /bij te vullen/); b.saldo = 90; b.posten = [post(9, -70, -3600000)]; bank(b);
  await doe('open', OPEN); const r = await doe('reken-af'); assert.equal(r.status, 409); assert.match(r.j.fout, /vandaag is er al € 70,00/); assert.ok(!browser().some((x) => x.op === 'vul'));
  const s = staat(); s.tickets.push({ id: 'oud', staat: 'bevestigd', site: 'x.nl', bedrag: 210, ingediend_op: new Date().toISOString() }); fs.writeFileSync(path.join(D, 'staat.json'), JSON.stringify(s));
  assert.match((await doe('open', OPEN)).j.fout, /maandgrens/);
});
test('stopt zonder betaling: pagina klopt niet, bedrag te hoog, invullen faalt, regel aan David lukt niet, kaart niet in orde', async () => {
  for (const x of [{ browser: { stop: 'de pagina noemt abonnement' } }, { browser: { bedrag: 60 } }, { browser: { vulfout: true } }, { bericht: 500 }, { problemen: ['de kaart heeft een reserverekening'] }]) {
    begin(); await klaar(); const b = bankLees(); Object.assign(b, x); bank(b); berichtStatus = x.bericht || 200;
    await doe('open', OPEN); const r = await doe('reken-af'); assert.equal(r.status, 409, JSON.stringify([x, r]));
    assert.ok(!browser().some((y) => y.op === 'dien_in'), JSON.stringify(x)); assert.equal(bankLees().limiet, 0);
    if (x.browser && x.browser.vulfout) { assert.match((await doe('stand')).j.ticket.uitleg, /niet op Betalen gedrukt; David hoeft niets/); assert.equal((await doe('open', OPEN)).status, 409); await tot('niet_doorgegaan'); } else await doe('stop');
  }
});
test('niet afgeschreven → niet doorgegaan, limiet terug, één regel als Socev weg is; bank onbereikbaar → onbekend blokkeert tot David het zegt', async () => {
  begin(); await klaar(); { const x = bankLees(); x.browser = { pagina: 'geweigerd' }; bank(x); } await doe('open', OPEN); await doe('reken-af');
  for (let i = 0; i < 60 && staat().tickets[0].staat !== 'niet_doorgegaan'; i++) await slaap(100);
  await slaap(700); assert.equal(staat().tickets[0].staat, 'niet_doorgegaan'); assert.equal(bankLees().limiet, 0); assert.equal(berichten.length, 2); assert.match(berichten[1].tekst, /niet doorgegaan/);
  await doe('open', OPEN); await doe('reken-af'); const b = bankLees(); b.dood = true; bank(b); berichten.length = 0;
  for (let i = 0; i < 60 && staat().tickets[1].staat !== 'onbekend'; i++) await slaap(100);
  await slaap(300); assert.equal(berichten.length, 1); assert.match(berichten[0].tekst, /niet zien of de betaling/);
  b.dood = false; b.posten = []; bank(b);
  const id = staat().tickets[1].id; assert.equal((await doe('open', OPEN)).status, 409);
  b.dood = true; bank(b);
  if (staat().tickets[1].staat === 'onbekend') {
    assert.equal((await doe('opgelost', { id, betaald: false })).status, 409);   // David zei het niet: Socev mag het niet zelf vinden
    jobs.david01.app.tekst = 'Die is niet betaald.'; assert.equal((await doe('opgelost', { id, betaald: true })).status, 409);
    const r = await doe('opgelost', { id, betaald: false }); assert.equal(r.status, 200);
  }
  jobs.david01.app.tekst = 'winkel.nl'; assert.equal((await doe('open', OPEN)).status, 409);   // bank weg, limiet niet bevestigd terug: geen nieuw ticket
  b.dood = false; bank(b);
  assert.equal((await doe('open', OPEN)).status, 200); await doe('stop');
});
test('een ander bedrag dan ik afrekende bevestigt niets: onbekend, één regel, David beslist', async () => {
  begin(); await klaar(); await doe('open', OPEN); await doe('reken-af'); const b = bankLees(); b.posten = [post(5, -12)]; bank(b);
  for (let i = 0; i < 60 && staat().tickets[0].staat !== 'onbekend'; i++) await slaap(100);
  await slaap(400); const t = staat().tickets[0]; assert.equal(t.staat, 'onbekend'); assert.equal(t.bank, undefined); assert.equal(bankLees().limiet, 0);
  assert.equal(berichten.length, 2); assert.match(berichten[1].tekst, /afschrijving van € 12,00/);
  await M.betaalkaartNaBankRonde(); assert.equal(berichten.length, 2); assert.equal(staat().tickets[0].staat, 'onbekend');
  jobs.david01.app.tekst = 'die is betaald'; assert.equal((await doe('opgelost', { id: t.id, betaald: true })).status, 200);
});
test('limiet nog open na een mislukte reset: geen nieuw ticket tot hij terug staat; ingediende tickets worden nooit opgeruimd', async () => {
  begin(); await klaar(); await doe('open', OPEN); await doe('reken-af'); let b = bankLees(); b.posten = [post(6, -42.5)]; b.weiger = [0]; bank(b); await tot('bevestigd'); await slaap(400);
  assert.ok(staat().kaart.rust_open); assert.match((await doe('open', OPEN)).j.fout, /limiet/);
  b = bankLees(); b.weiger = []; bank(b); assert.equal((await doe('open', OPEN)).status, 200); await doe('stop'); assert.equal(staat().kaart.rust_open, undefined);
  const s = staat(); for (let i = 0; i < 450; i++) s.tickets.push({ id: 'g' + i, staat: 'gestopt', site: 'x.nl' }); fs.writeFileSync(path.join(D, 'staat.json'), JSON.stringify(s));
  assert.equal((await doe('open', OPEN)).status, 200); assert.ok(staat().tickets.some((x) => x.staat === 'bevestigd')); assert.ok(staat().tickets.length < 260); await doe('stop');
});
test('niets op de bank en de winkel zei niet "geweigerd": onbekend, blijft tellen voor de maand; limiet-proef die halverwege stopt laat niets open', async () => {
  begin(); await klaar(); await doe('open', OPEN); await doe('reken-af');
  for (let i = 0; i < 60 && staat().tickets[0].staat !== 'onbekend'; i++) await slaap(100);
  await slaap(300); assert.equal(staat().tickets[0].staat, 'onbekend'); assert.equal(bankLees().limiet, 0); assert.equal((await doe('stand')).j.maand_over, 207.5); assert.equal((await doe('open', OPEN)).status, 409);
  begin({ stuk: 1.5 }); const r = await doe('limiet-proef', {}, { mk: true }); assert.equal(r.status, 502); assert.equal(bankLees().limiet, 0); assert.equal(staat().kaart.rust_open, undefined); assert.match((await doe('open', OPEN)).j.ticket.staat, /nieuw/); assert.match((await doe('reken-af')).j.fout, /nog niet gemeten/);
});
const pagina = (p) => { const b = bankLees(); b.browser = { pagina: p }; bank(b); };
test('wv5004: seintje na de klik, herhaald, stil bericht als het klaar is; niet als de winkel al "gelukt" zei', async () => {
  begin(); await klaar(); pagina('onbekend'); await doe('open', OPEN); assert.equal(seintjes.length, 0); await doe('reken-af');
  await slaap(1000); assert.equal(seintjes.length, 2, JSON.stringify(seintjes)); assert.deepEqual(seintjes[0].extra, { soort: 'betalen', rust: false }); assert.match(seintjes[0].zin, /^€ 42,50 bij winkel\.nl\. Open je bunq-app/); assert.equal(seintjes[0].klaar, false);
  const b = bankLees(); b.posten = [post(81, -42.5)]; bank(b); await tot('bevestigd'); await slaap(900);
  const l = seintjes[seintjes.length - 1]; assert.equal(l.klaar, true); assert.match(l.zin, /^Betaald: € 42,50 bij winkel\.nl$/); assert.equal(seintjes.filter((x) => x.klaar).length, 1); assert.ok(seintjes.length <= 4);
  begin(); await klaar(); await doe('open', OPEN); await doe('reken-af'); await slaap(1500); assert.equal(seintjes.length, 0);
});
test('wv5004: een mislukte push stopt de herhaling niet; antwoordt de bank tijdens het versturen, dan komt de afloop er alsnog overheen (Codex)', async () => {
  begin(); await klaar(); pagina('onbekend'); pushStuk = 1; await doe('open', OPEN); await doe('reken-af'); await slaap(1000); assert.equal(seintjes.length, 1);
  begin(); await klaar(); pagina('onbekend'); pushTraag = 3500; await doe('open', OPEN); await doe('reken-af'); await slaap(500); const b = bankLees(); b.posten = [post(84, -42.5)]; bank(b);
  await tot('bevestigd'); assert.equal(seintjes.length, 0); await slaap(3500); assert.deepEqual(seintjes.map((x) => x.klaar), [false, true]);
});
test('wv5004: David miste het → limiet dicht, verse lijst, meteen klaar voor een nieuwe poging; de bank wint altijd', async () => {
  begin(); await klaar(); pagina('onbekend'); await doe('open', OPEN); await doe('reken-af'); let id = staat().tickets[0].id; assert.equal(bankLees().limiet, 42.5);
  jobs.david01.app.tekst = 'Bestel bij winkel.nl'; assert.equal((await doe('opgelost', { id, betaald: false })).status, 409); assert.equal(bankLees().limiet, 42.5);   // David zei niets over missen
  jobs.david01.app.tekst = 'Bestel opnieuw bij winkel.nl: weer heb ik de melding gemist op mijn telefoon'; assert.equal((await doe('opgelost', { id, betaald: true })).status, 409);
  let r = await doe('opgelost', { id, betaald: false }); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.j.ticket.staat, 'niet_doorgegaan'); assert.equal(bankLees().limiet, 0); assert.ok(staat().tickets[0].dicht);
  const n = seintjes.length; await slaap(700); assert.ok(seintjes.length <= n + 1); assert.equal(berichten.length, 1);
  assert.equal((await doe('open', OPEN)).status, 200); await doe('reken-af'); id = staat().tickets[1].id;
  const b = bankLees(); b.posten = [post(82, -42.5)]; bank(b); r = await doe('opgelost', { id, betaald: false }); assert.equal(r.status, 409); assert.equal(staat().tickets[1].staat, 'bevestigd');   // toch betaald
});
test('wv5004: gemist terwijl de bank of de limiet niet te lezen is, of er iets anders afging: niet gesloten, geen nieuw ticket', async () => {
  for (const x of [{ dood: true }, { stuk: 0 }, { posten: 'vreemd' }]) {
    begin(); await klaar(); pagina('onbekend'); await doe('open', OPEN); await doe('reken-af'); const id = staat().tickets[0].id, b = bankLees(); Object.assign(b, x, x.posten ? { posten: [post(83, -12)] } : {}); bank(b);
    jobs.david01.app.tekst = 'winkel.nl: hij is verlopen'; const r = await doe('opgelost', { id, betaald: false }); assert.equal(r.status, 409, JSON.stringify([x, r])); assert.notEqual(staat().tickets[0].staat, 'niet_doorgegaan'); assert.equal((await doe('open', OPEN)).status, 409);
    for (let i = 0; i < 80 && staat().tickets[0].staat !== 'onbekend'; i++) await slaap(100);
    assert.equal(staat().tickets[0].staat, 'onbekend', JSON.stringify(x));
    await slaap(500);   // de regel aan David over deze onbekende betaling komt nog; niet in de volgende toets laten vallen
  }
});
test('wv5004: niemand zegt iets: tijd om, limiet dicht, nog eens gekeken, vanzelf niet doorgegaan met één regel', async () => {
  begin(); await klaar(); pagina('onbekend'); await doe('open', OPEN); await doe('reken-af');
  for (let i = 0; i < 80 && staat().tickets[0].staat !== 'niet_doorgegaan'; i++) await slaap(100);
  await slaap(600); const t = staat().tickets[0]; assert.equal(t.staat, 'niet_doorgegaan'); assert.ok(t.sluit_op && t.dicht); assert.equal(bankLees().limiet, 0);
  assert.equal(berichten.length, 2, JSON.stringify(berichten)); assert.match(berichten[1].tekst, /niet op tijd is goedgekeurd in bunq; er is niets afgeschreven/); assert.match(seintjes[seintjes.length - 1].zin, /^Niet doorgegaan: /);
});
test('wv5004: woorden', () => {
  for (const [z, w] of [['Bestel de sensoren opnieuw: weer heb ik de melding gemist op mijn telefoon. Vervelend!', true], ['Hij ging mis, ik zag het nu pas: verlopen inderdaad', true], ['ik was te laat', true], ['ik heb hem niet goedgekeurd', true], ['ik heb hem niet gemist', false], ['heb ik hem gemist?', false], ['als hij verlopen is', false], ['bestel de sensoren', false], ['', false]]) assert.equal(M.betaalGemist(z), w, z);
});
test('Davids eigen oordeel', () => {
  for (const [z, w] of [['Die is betaald', true], ['ja hij is doorgegaan', true], ['die is niet betaald', false], ['hij is geweigerd', false], ['nee, niet meer doorgegaan', false], ['is die betaald of niet betaald?', null], ['Is die niet betaald?', null], ['is die niet betaald', null], ['geen idee', null], ['boek nog een hotel', null], ['misschien is hij betaald', null]]) assert.equal(M.betaalZei(z), w, z);
});
test('nacontrole: een afschrijving zonder ticket geeft één regel, daarna stil', async () => {
  begin(); assert.equal(await M.betaalkaartNaBankRonde(), null); await klaar();
  const s = staat(); s.sinds = new Date(Date.now() - 3600000).toISOString(); fs.writeFileSync(path.join(D, 'staat.json'), JSON.stringify(s));
  const b = bankLees(); b.posten = [post(70, -12, -60000), post(71, 50, -60000), post(72, -9, -7200000)]; bank(b);
  assert.deepEqual(await M.betaalkaartNaBankRonde(), { ok: true, posten: 3, afwijkingen: 1 }); assert.match(berichten[0].tekst, /€ 12,00/);
  await M.betaalkaartNaBankRonde(); assert.equal(berichten.length, 1);
});
test('terugval: bunq laat de limiet niet zetten → alleen als Davids eigen limiet ≤ € 100', async () => {
  begin({ limiet: 1000, weiger: [0, 1, 1.5] }); const r = await doe('limiet-proef', {}, { mk: true }); assert.equal(r.j.kaart.limiet_kan, false);
  await doe('open', OPEN); assert.match((await doe('reken-af')).j.fout, /hoger dan € 100/);
  const b = bankLees(); b.limiet = 100; bank(b); await doe('open', OPEN); assert.equal((await doe('reken-af')).status, 200); b.posten = [post(3, -42.5)]; bank(b); await tot('bevestigd');
  begin(); await doe('kaart', {}, { mk: true }); await doe('open', OPEN); assert.match((await doe('reken-af')).j.fout, /nog niet gemeten/);
});
test('kapotte administratie of reservekant: niets; kaartregel lezen; nooit een kaartnummer in antwoord, log, bericht of staat', async () => {
  begin(); await klaar(); fs.writeFileSync(path.join(D, 'staat.json'), '{kapot'); assert.equal((await doe('open', OPEN)).status, 503); assert.equal((await doe('stand')).status, 503); assert.equal(M.betaalkaartInfo().fout, 'staat niet te lezen');
  begin(); primair = false; assert.equal((await doe('open', OPEN)).status, 409);
  for (const [t, ok] of [[KAART, 1], ['CVC 737, geldig t/m 09-2039, 5555-5555-5555-4444', 1], ['5555 5555 5555 4445 09/39 737', 0], ['5555 5555 5555 4444 737', 0], ['5555555555554444 09/39', 0], ['', 0]]) assert.equal(!!M.betaalKaartUit(t), !!ok, t);
  assert.equal(M.betaalKaartUit('5555 5555 5555 4444 09/20 737').verlopen, true);
  const t = JSON.stringify(alles); assert.ok(alles.length > 50); assert.doesNotMatch(t.replace(/[ -]/g, ''), /5{12}4{4}/); assert.doesNotMatch(t, /09\/39/);
});
