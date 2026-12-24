#!/usr/bin/env bash
# Toetst wv2479 (Apps-overzicht, richting 1): app-vast.js (volgorde, favorieten, sortering, openingsteller) en de koppeling in server.js
# (appAppsVolgordeRoute, appAppsGeopendRoute). Toetst: standaard = catalogus + favorieten uit vast.json, onbekende id geweigerd,
# dubbel geweigerd, grootte (≤ 60), versie (409 bij een oude versie, A zet → B ziet), op schijf alleen id's, kapot bestand = standaard,
# telling per dag, dubbel binnen een minuut = één, 120 dagen, "meest gebruikt" pas na 14 dagen, slot-vrij alleen het tellen.
# Gebruik: bash test/apps-volgorde.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }
const L = require('./app-vast.js');

// ── logica: volgorde ──
let n = L.volgordeUitBestand(null, [{ scherm: 'facturen' }, { scherm: 'bestanden' }, { scherm: 'facturen', focus: 'factuur:0123456789abcdef' }, { scherm: 'ploeg' }, { scherm: 'plattegrond' }]);
toets('1 geen bestand: versie 0, volgorde leeg (catalogus), favorieten = vastgezette Apps, eigen', n.versie === 0 && n.volgorde.length === 0 && n.favorieten.join() === 'facturen,bestanden,plattegrond' && n.sortering === 'eigen' && n.standaard === true, n);
n = L.volgordeUitBestand({ versie: 4, volgorde: ['plattegrond', 'onzin', 'plattegrond', 'facturen', 5], favorieten: ['../x', 'pot'], sortering: 'raar' }, []);
toets('2 van schijf: onbekend en dubbel weg, sortering terug naar eigen', n.versie === 4 && n.volgorde.join() === 'plattegrond,facturen' && n.favorieten.join() === 'pot' && n.sortering === 'eigen' && !n.standaard, n);
const nu0 = L.volgordeUitBestand(null, [{ scherm: 'facturen' }]);
let r = L.volgordePas(nu0, { versie: 0, volgorde: ['plattegrond', 'facturen'], favorieten: ['facturen'], sortering: 'az' }, false);
toets('3 eerste keuze: versie 1, veranderd', r.ok && r.veranderd && r.stand.versie === 1 && r.stand.volgorde.join() === 'plattegrond,facturen' && r.stand.sortering === 'az', r);
const nu1 = r.stand;
r = L.volgordePas(nu1, { versie: 0, volgorde: [], favorieten: [], sortering: 'eigen' }, false);
toets('4 oude versie → 409', !r.ok && r.status === 409, r);
r = L.volgordePas(nu1, { versie: 1, volgorde: ['plattegrond', 'facturen'], favorieten: ['facturen'], sortering: 'az' }, false);
toets('4b zelfde stand = niets veranderd', r.ok && !r.veranderd);
r = L.volgordePas(nu1, { versie: 1, volgorde: ['plattegrond', 'kwaadaardig'], favorieten: [], sortering: 'eigen' }, false);
toets('5 onbekende App-id → 400', !r.ok && r.status === 400 && /onbekende/.test(r.fout), r);
r = L.volgordePas(nu1, { versie: 1, volgorde: [], favorieten: ['Facturen'], sortering: 'eigen' }, false);
toets('5b onbekend in favorieten (hoofdletter) → 400', !r.ok && r.status === 400, r);
r = L.volgordePas(nu1, { versie: 1, volgorde: ['plattegrond', 'plattegrond'], favorieten: [], sortering: 'eigen' }, false);
toets('6 dubbel → 400', !r.ok && r.status === 400 && /dubbel/.test(r.fout), r);
r = L.volgordePas(nu1, { versie: 1, volgorde: Array.from({ length: 61 }, () => 'plattegrond'), favorieten: [], sortering: 'eigen' }, false);
toets('7 grootte: meer dan 60 → 400 (te veel)', !r.ok && r.status === 400 && /te veel/.test(r.fout), r);
toets('7b grens is 60', L.VOLGORDE_MAX === 60);
for (const d of [null, [], { versie: '1', volgorde: [], favorieten: [], sortering: 'eigen' }, { versie: 1, volgorde: 'plattegrond', favorieten: [], sortering: 'eigen' }, { versie: 1, volgorde: [], favorieten: [], sortering: 'willekeurig' }, { versie: 1, volgorde: [], sortering: 'eigen' }]) {
  r = L.volgordePas(nu1, d, false);
  toets('8 ongeldig → 400: ' + JSON.stringify(d), !r.ok && r.status === 400, r);
}
r = L.volgordePas(nu1, { versie: 1, volgorde: [], favorieten: [], sortering: 'eigen' });
toets('9 wv3446: geen 403 meer voor een vaste plek (de functie kent geen apparaat)', L.volgordePas.length === 2 && r.status !== 403, r);
const vb = L.naarBestand(nu1, '2026-11-05T14:00:00Z');
toets('10 op schijf alleen versie, bijgewerkt, volgorde, favorieten, sortering', Object.keys(vb).sort().join() === 'bijgewerkt,favorieten,sortering,versie,volgorde', vb);
toets('11 wv3446: elk apparaat ziet ook de privé-App', L.volgordeVoorApparaat({ versie: 2, volgorde: ['financien', 'plattegrond'], favorieten: ['gezondheid'], sortering: 'eigen' }).volgorde.join() === 'financien,plattegrond');

// ── logica: telling ──
const laatst = new Map();
let t = L.tellingUitBestand(null);
let u = L.telOpen(t, 'facturen', '2026-11-05', 1000, laatst);
toets('12 eerste opening: geteld, sinds = vandaag', u.ok && u.geteld && u.t.sinds === '2026-11-05' && u.t.dagen['2026-11-05'].facturen === 1, u);
t = u.t; u = L.telOpen(t, 'facturen', '2026-11-05', 1000 + 59000, laatst);
toets('13 binnen een minuut nog eens: niet geteld', u.ok && !u.geteld && u.t.dagen['2026-11-05'].facturen === 1);
u = L.telOpen(t, 'facturen', '2026-11-05', 1000 + 61000, laatst);
toets('13b na een minuut: wel', u.geteld && u.t.dagen['2026-11-05'].facturen === 2);
t = u.t; u = L.telOpen(t, 'plattegrond', '2026-11-05', 1000 + 61000, laatst);
toets('13c andere App in dezelfde minuut: wel', u.geteld && u.t.dagen['2026-11-05'].plattegrond === 1);
u = L.telOpen(t, 'onbekend', '2026-11-05', 0, laatst);
toets('14 onbekende App → 400', !u.ok && u.status === 400);
const oud = { versie: 1, sinds: '2026-06-01', dagen: { '2026-06-01': { plattegrond: 3 }, '2026-10-01': { plattegrond: 1 } } };
u = L.telOpen(L.tellingUitBestand(oud), 'pot', '2026-11-05', 9e9, laatst);
toets('15 dagen ouder dan 120 vallen weg, sinds blijft', !u.t.dagen['2026-06-01'] && u.t.dagen['2026-10-01'].plattegrond === 1 && u.t.sinds === '2026-06-01', u.t);
toets('16 van schijf: alleen bekende id en positieve gehele aantallen', JSON.stringify(L.tellingUitBestand({ sinds: 'x', dagen: { '2026-11-01': { plattegrond: 2, kwaad: 4, pot: -1, bandjes: 1.5 }, 'raar': { plattegrond: 1 } } })) === '{"versie":1,"sinds":null,"dagen":{"2026-11-01":{"plattegrond":2}}}');
let m = L.meest({ versie: 1, sinds: '2026-10-25', dagen: { '2026-11-05': { plattegrond: 2 } } }, '2026-11-05');
toets('17 na 11 dagen: meest gebruikt nog niet klaar', m.klaar === false && m.dagen === 11 && m.score.plattegrond === 2, m);
m = L.meest({ versie: 1, sinds: '2026-10-22', dagen: { '2026-10-06': { plattegrond: 4 }, '2026-11-05': { pot: 1 } } }, '2026-11-05');
toets('18 na 14 dagen klaar; 30 dagen oud telt half', m.klaar === true && m.score.plattegrond === 2 && m.score.pot === 1, m);

// ── server.js: de routes in een eigen context ──
const src = require(require('path').resolve('test/server-bron.js')).plat();
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'appsvolgorde-'));
const a0 = src.indexOf('let appVastMod = null;'), b0 = src.indexOf('// ── einde socev-app poort', a0);
const p0 = src.indexOf('const APP_PRIVE_MODULES'), p1 = src.indexOf('\n', p0);
toets('19 blokken gevonden', a0 > 0 && b0 > a0 && p0 > 0);
function lees(f, leeg) { let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return leeg; throw e; } return JSON.parse(t); }
let schrijfTel = 0, antw = [], flog = [];
function schrijf(f, d) { schrijfTel++; fs.writeFileSync(f, JSON.stringify(d)); }
const ctx = { require: require, path: path, fs: { existsSync: () => true, renameSync: fs.renameSync }, __dirname: process.cwd(),
  APP_VAST: path.join(W, 'vast.json'), APP_APPS_VOLGORDE: path.join(W, 'apps-volgorde.json'), APP_APPS_GEOPEND: path.join(W, 'apps-geopend.json'),
  logError: (w) => flog.push(w), console: console, appLeesStreng: lees, appSchrijfJson: schrijf, Date: Date, String: String, JSON: JSON, Map: Map, Object: Object,
  appStuur: (res, st, o) => { res._app.status = st; antw.push({ st, o }); }, appWeiger: (res, st, f, reden) => { res._app.reden = reden; antw.push({ st, o: { ok: false, fout: f } }); } };
vm.createContext(ctx);
// alleen de functies, geen top-level code met andere afhankelijkheden: knip appVastModule en het wv2479-blok
const knip = (van, tot) => { const i = src.indexOf(van), j = src.indexOf(tot, i); if (i < 0 || j < 0) throw new Error('niet gevonden: ' + van); return src.slice(i, j); };
vm.runInContext(src.slice(p0, p1) + '\nlet appVastMod = null;\n' + knip('function appVastModule()', 'function appVastRoute(') +
  knip('function appVastLijstVoorVolgorde(', '\n// ── wv1712') + '\nthis.V = appAppsVolgordeRoute; this.G = appAppsGeopendRoute; this.WR = appWerkruimtesRoute;', ctx);
fs.writeFileSync(ctx.APP_VAST, JSON.stringify({ versie: 1, vast: [{ scherm: 'facturen' }, { scherm: 'kalender' }, { scherm: 'ploeg' }] }));
const res = () => ({ _app: {} });
const A = { id: 'telefoon', soort: 'mee' }, B = { id: 'laptop', soort: 'mee' };
let rs = res();
ctx.V({ method: 'GET' }, rs, A, {});
toets('20 GET zonder bestand: standaard, favorieten uit vast.json, bekend = 25, stil, niets geschreven', antw[0].st === 200 && antw[0].o.standaard === true && antw[0].o.favorieten.join() === 'facturen,kalender' &&
  antw[0].o.bekend.length === L.APP_IDS.length && L.APP_IDS.length >= 26 && antw[0].o.meest && antw[0].o.meest.klaar === false && rs._app.stil === true && schrijfTel === 0, antw[0]);
antw = [];
ctx.V({ method: 'POST' }, res(), A, { versie: 0, volgorde: ['plattegrond', 'pot'], favorieten: ['pot'], sortering: 'eigen' });
ctx.V({ method: 'GET' }, res(), B, {});
toets('21 A zet een volgorde → B ziet hem (versie 1)', antw[0].st === 200 && antw[1].o.versie === 1 && antw[1].o.volgorde.join() === 'plattegrond,pot' && antw[1].o.favorieten.join() === 'pot' && antw[1].o.standaard === false, antw);
const disk = JSON.parse(fs.readFileSync(ctx.APP_APPS_VOLGORDE, 'utf8'));
toets('21b op schijf alleen id\'s en vaste velden', Object.keys(disk).sort().join() === 'bijgewerkt,favorieten,sortering,versie,volgorde', disk);
antw = []; const s0 = schrijfTel;
ctx.V({ method: 'POST' }, res(), B, { versie: 0, volgorde: [], favorieten: [], sortering: 'az' });
toets('22 B met een oude versie → 409 met de stand van nu, niets geschreven', antw[0].st === 409 && antw[0].o.ok === false && antw[0].o.versie === 1 && antw[0].o.volgorde.join() === 'plattegrond,pot' && schrijfTel === s0, antw[0]);
antw = [];
ctx.V({ method: 'POST' }, res(), B, { versie: 1, volgorde: ['onbekend'], favorieten: [], sortering: 'az' });
toets('23 onbekende id via de route → 400', antw[0].st === 400 && schrijfTel === s0, antw[0]);
fs.writeFileSync(ctx.APP_APPS_VOLGORDE, '{kapot');
antw = []; flog = [];
ctx.V({ method: 'GET' }, res(), A, {});
toets('24 kapot bestand → standaard + foutlog + apart gezet', antw[0].o.standaard === true && flog.indexOf('apps-volgorde.json') >= 0 && fs.readdirSync(W).some((x) => /^apps-volgorde\.json\.kapot-\d+$/.test(x)), { antw, flog });
antw = []; rs = res();
ctx.G({ method: 'POST' }, rs, A, { id: 'facturen' });
ctx.G({ method: 'POST' }, res(), B, { id: 'facturen' });
ctx.G({ method: 'POST' }, res(), A, { id: 'x/../y' });
const tel = JSON.parse(fs.readFileSync(ctx.APP_APPS_GEOPEND, 'utf8'));
const dag = Object.keys(tel.dagen)[0];
toets('25 geopend: geteld, tweede binnen een minuut (ander apparaat) niet, onbekend 400; stil', antw[0].o.geteld === true && antw[1].o.geteld === false && antw[2].st === 400 && tel.dagen[dag].facturen === 1 && rs._app.stil === true, { antw, tel });
toets('25b in het bestand geen apparaat of inhoud', Object.keys(tel).sort().join() === 'dagen,sinds,versie' && Object.keys(tel.dagen[dag]).join() === 'facturen', tel);

toets('25c wv3446: bekend = alle App-id\'s, meest ongefilterd (geen vaste-plektak meer)', /bekend: L\.APP_IDS, max:/.test(src) && !/APP_PRIVE_MODULES\.forEach\(function \(id\) \{ delete m\.score\[id\]; \}\)/.test(src));
// ── wv3069: App Projecten weg; een bewaarde of meegestuurde 'projecten' valt stil weg ──
toets('29 wv3069 projecten niet meer in APP_IDS, wel in APP_VERVALLEN', L.APP_IDS.indexOf('projecten') < 0 && L.APP_VERVALLEN.indexOf('projecten') >= 0);
const vb29 = L.volgordeUitBestand({ versie: 4, volgorde: ['pma', 'projecten', 'plattegrond'], favorieten: ['projecten', 'pot'], sortering: 'eigen' }, []);
toets('29b van schijf: projecten overgeslagen, rest in volgorde', vb29.volgorde.join() === 'pma,plattegrond' && vb29.favorieten.join() === 'pot' && vb29.versie === 4, vb29);
const r29 = L.volgordePas(vb29, { versie: 4, volgorde: ['projecten', 'plattegrond', 'pma'], favorieten: ['projecten'], sortering: 'az' }, false);
toets('29c van een oude app: projecten stil weg, geen 400', r29.ok === true && r29.stand.volgorde.join() === 'plattegrond,pma' && r29.stand.favorieten.join() === '', r29);
const r29d = L.volgordePas(vb29, { versie: 4, volgorde: ['onbekend'], favorieten: [], sortering: 'az' }, false);
toets('29d een écht onbekende id blijft 400', r29d.ok === false && r29d.status === 400, r29d);
const w29 = L.werkruimtesUitBestand({ versie: 2, sets: { praktijk: { tabs: ['docplan', 'pma', 'projecten', 'bandjes'], naast: ['pma', 'projecten'] } } });
toets('29e werkruimte van schijf: projecten weg, naast met één tab vervalt', w29.sets.praktijk.tabs.join() === 'docplan,pma,bandjes' && w29.sets.praktijk.naast === null, w29);
const w29f = L.werkruimtePas(w29, { versie: 2, id: 'praktijk', set: { tabs: ['projecten', 'docplan', 'bandjes', 'pma'], naast: ['docplan', 'projecten', 'bandjes'] } }, false);
toets('29f werkruimte van een oude app: projecten weg, naast blijft met de twee overige', w29f.ok === true && w29f.stand.sets.praktijk.tabs.join() === 'docplan,bandjes,pma' && w29f.stand.sets.praktijk.naast.join() === 'docplan,bandjes', w29f);
const w29g = L.werkruimtePas(w29, { versie: 2, id: 'praktijk', set: { tabs: ['projecten'] } }, false);
toets('29g werkruimte met alleen projecten (oude app) = terug naar de standaard, geen 400', w29g.ok === true && w29g.veranderd === true && !w29g.stand.sets.praktijk && w29g.stand.versie === 3, w29g);
const w29h = L.werkruimtePas(w29, { versie: 2, id: 'praktijk', set: { tabs: [] } }, false);
toets('29h werkruimte zonder tabs blijft 400', w29h.ok === false && w29h.status === 400, w29h);
// ── wv3070: App Praktijken ging op in PMA (scherm Jaarcijfers); een bewaarde of meegestuurde 'praktijken' valt stil weg ──
toets('30 wv3070 praktijken niet meer in APP_IDS, wel in APP_VERVALLEN; pma blijft', L.APP_IDS.indexOf('praktijken') < 0 && L.APP_VERVALLEN.indexOf('praktijken') >= 0 && L.APP_IDS.indexOf('pma') >= 0);
const vb30 = L.volgordeUitBestand({ versie: 7, volgorde: ['praktijken', 'pma', 'plattegrond'], favorieten: ['praktijken', 'pot'], sortering: 'eigen' }, []);
toets('30b van schijf: praktijken overgeslagen, rest in volgorde', vb30.volgorde.join() === 'pma,plattegrond' && vb30.favorieten.join() === 'pot' && vb30.versie === 7, vb30);
const r30 = L.volgordePas(vb30, { versie: 7, volgorde: ['praktijken', 'plattegrond', 'pma'], favorieten: ['praktijken', 'pma'], sortering: 'az' }, false);
toets('30c van een oude app: praktijken stil weg, geen 400', r30.ok === true && r30.stand.volgorde.join() === 'plattegrond,pma' && r30.stand.favorieten.join() === 'pma', r30);
const w30 = L.werkruimtesUitBestand({ versie: 4, sets: { praktijk: { tabs: ['docplan', 'praktijken', 'bandjes'], naast: ['docplan', 'praktijken'] } } });
toets('30d werkruimte van schijf (standaard van vóór wv3070): praktijken weg, naast met één tab vervalt', w30.sets.praktijk.tabs.join() === 'docplan,bandjes' && w30.sets.praktijk.naast === null, w30);
const w30e = L.werkruimtePas(w30, { versie: 4, id: 'praktijk', set: { tabs: ['praktijken', 'projecten'] } }, false);
toets('30e werkruimte met alleen vervallen Apps (praktijken + projecten) = terug naar de standaard, geen 400', w30e.ok === true && w30e.veranderd === true && !w30e.stand.sets.praktijk, w30e);
const w30f = L.werkruimtePas(w30, { versie: 4, id: 'praktijk', set: { tabs: ['docplan', 'pma', 'bandjes'], naast: null } }, false);
toets('30f de nieuwe standaard (docplan, pma, bandjes) is geldig', w30f.ok === true && w30f.stand.sets.praktijk.tabs.join() === 'docplan,pma,bandjes', w30f);
// ── wv3110: MailMan is geen App meer (instellingen onder het tandwiel in Mail); een bewaarde of meegestuurde 'mailman' valt stil weg ──
toets('31 wv3110 mailman niet meer in APP_IDS, wel in APP_VERVALLEN; sinds wv5044 mail ook', L.APP_IDS.indexOf('mailman') < 0 && L.APP_VERVALLEN.indexOf('mailman') >= 0 && L.APP_IDS.indexOf('mail') < 0 && L.APP_VERVALLEN.indexOf('mail') >= 0);
const vb31 = L.volgordeUitBestand({ versie: 3, volgorde: ['facturen', 'mailman', 'bestanden'], favorieten: ['mailman', 'pot'], sortering: 'eigen' }, []);
toets('31b van schijf (zoals de echte volgorde van 7-11): mailman overgeslagen, rest in volgorde', vb31.volgorde.join() === 'facturen,bestanden' && vb31.favorieten.join() === 'pot', vb31);
const w31 = L.werkruimtesUitBestand({ versie: 2, sets: { post: { tabs: ['intake', 'mailman', 'bestanden'], naast: ['mailman', 'bestanden'] } } });
toets('31c werkruimte Post van vóór wv3110: mailman weg, naast met één tab vervalt', w31.sets.post.tabs.join() === 'intake,bestanden' && w31.sets.post.naast === null, w31);
const w31d = L.werkruimtePas(w31, { versie: 2, id: 'post', set: { tabs: ['intake', 'bestanden'], naast: ['intake', 'bestanden'] } }, false);
toets('31d de nieuwe standaard van Post (intake, bestanden; Mail is een eigen venster) is geldig', w31d.ok === true && w31d.stand.sets.post.tabs.join() === 'intake,bestanden' && w31d.stand.sets.post.naast.join() === 'intake,bestanden', w31d);
// ── wv3747 (nr 506 = 3C206): het kiezen van een werkruimte telt mee in dezelfde teller ──
const l32 = new Map();
let u32 = L.telOpen(L.tellingUitBestand(null), 'werkruimte:praktijk', '2026-11-21', 1000, l32);
toets('32 werkruimte:praktijk wordt geteld', u32.ok && u32.geteld && u32.t.dagen['2026-11-21']['werkruimte:praktijk'] === 1, u32);
const u32b = L.telOpen(u32.t, 'werkruimte:praktijk', '2026-11-21', 1000 + 30000, l32);
toets('32b dubbel binnen een minuut telt één keer', u32b.ok && !u32b.geteld);
u32 = L.telOpen(u32.t, 'werkruimte:prive', '2026-11-21', 1000 + 30000, l32);
toets('32c andere werkruimte in dezelfde minuut: wel', u32.geteld && u32.t.dagen['2026-11-21']['werkruimte:prive'] === 1);
toets('32d onbekende werkruimte en kale werkruimte → 400', ['werkruimte:kelder', 'werkruimte:', 'werkruimte', 'praktijk'].every((x) => L.telOpen(u32.t, x, '2026-11-21', 9e9, new Map()).status === 400));
toets('32e van schijf blijven werkruimte-tellingen staan, rommel niet', JSON.stringify(L.tellingUitBestand({ sinds: '2026-11-21', dagen: { '2026-11-21': { 'werkruimte:geld': 2, 'werkruimte:x': 1, plattegrond: 1 } } }).dagen) === '{"2026-11-21":{"werkruimte:geld":2,"plattegrond":1}}');
const m32 = L.meest({ versie: 1, sinds: '2026-11-01', dagen: { '2026-11-21': { 'werkruimte:geld': 5, plattegrond: 1 } } }, '2026-11-21');
toets('32f meest gebruikt ziet alleen Apps', Object.keys(m32.score).join() === 'plattegrond', m32);
// wv4709 (B3): dagen30 = verschillende dagen in de laatste 30 (vandaag meegeteld), alleen Apps, oudere dagen niet
const m33 = L.meest({ versie: 1, sinds: '2026-10-01', dagen: { '2026-11-21': { plattegrond: 9, 'werkruimte:geld': 2 }, '2026-11-20': { plattegrond: 1, pot: 1 }, '2026-10-23': { pot: 4 }, '2026-10-22': { pot: 1 } } }, '2026-11-21');
toets('33 wv4709 dagen30: plattegrond 2 dagen (drukte telt één keer), pot 2 (21-11-30 dagen = 23-10 telt, 22-10 niet), werkruimte niet', m33.dagen30.plattegrond === 2 && m33.dagen30.pot === 2 && !('werkruimte:geld' in m33.dagen30) && m33.venster30 === 30 && m33.score.pot > m33.score.plattegrond - 99, m33);
const w32 = L.werkruimteTelling({ versie: 1, sinds: '2026-11-20', dagen: { '2026-11-20': { 'werkruimte:geld': 2, plattegrond: 4 }, '2026-11-21': { 'werkruimte:geld': 1, 'werkruimte:post': 1 } } });
toets('32g werkruimteTelling: totaal per werkruimte, alle zes, dagen met een keuze', w32.totaal === 4 && w32.per.geld === 3 && w32.per.post === 1 && w32.per.eigen === 0 && Object.keys(w32.per).length === 6 && w32.dagen === 2 && w32.sinds === '2026-11-20', w32);
toets('32h werkruimteTelling zonder telling = nullen', L.werkruimteTelling(L.tellingUitBestand(null)).totaal === 0);
ctx.APP_WERKRUIMTES = path.join(W, 'werkruimtes.json');
antw = [];
ctx.G({ method: 'POST' }, res(), A, { id: 'werkruimte:brein' });
ctx.WR({ method: 'GET' }, res(), A, {});
toets('32i route: keuze geteld en GET /app/werkruimtes geeft gekozen per werkruimte', antw[0].o.geteld === true && antw[1].st === 200 && antw[1].o.gekozen && antw[1].o.gekozen.per.brein === 1 && antw[1].o.gekozen.totaal === 1 && Array.isArray(antw[1].o.ids), antw);
// ── bedrading ──
toets('26 routes in de routetabel', /route === 'GET \/app\/apps-volgorde' \|\| route === 'POST \/app\/apps-volgorde'\) return appAppsVolgordeRoute\(req, res, a, d\)/.test(src) && /route === 'POST \/app\/apps-geopend'\) return appAppsGeopendRoute\(req, res, a, d\)/.test(src));
toets('27 tellen valt niet onder het invoerslot, rangschikken wel', /const APP_SLOT_VRIJ = new Set\(\[[^\]]*'POST \/app\/apps-geopend'/.test(src) && !/const APP_SLOT_VRIJ = new Set\(\[[^\]]*'POST \/app\/apps-volgorde'/.test(src));
toets('28 bestanden naast vast.json in app-data', /const APP_APPS_VOLGORDE = path\.join\(APP_DATA, 'apps-volgorde\.json'\)/.test(src) && /const APP_APPS_GEOPEND = path\.join\(APP_DATA, 'apps-geopend\.json'\)/.test(src));
fs.rmSync(W, { recursive: true, force: true });
console.log('\n' + goed + ' groen, ' + fouten + ' rood');
process.exit(fouten ? 1 : 0);
JS
