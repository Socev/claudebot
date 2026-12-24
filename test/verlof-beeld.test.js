'use strict';
// wv5067: het beeld voor verlof.tolgaarde.nl (verlof-beeld.js), de weg naar D1 en terug (verlof-site.js) en de klok in server-delen/verlof.js. Alleen VERZONNEN mensen; D1 is een echte SQLite in
// het geheugen, geen netwerk. Draaien: node --no-warnings --test test/verlof-beeld.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const V = require('../verlof.js'), B = require('../verlof-beeld.js'), S = require('../verlof-site.js'), { demo, wereld: W } = require('./verlof-demo-beeld.js');
const { DatabaseSync } = require('node:sqlite');
const DAG = '2027-03-01', NU = DAG + 'T12:00:00.000Z';
const P = [{ sleutel: 'mia', naam: 'Mia Proefstra', nmbrs_id: 'geheim-id', cao: 'hz', groep: 'poh', functie: 'POH-S', contract: { weekuren: 34, vakantie: 170, bron: 'geheim contract' }, let_op: [{ tekst: 'geheime reden' }], dienst: [{ van: '2024-01-01', tot: null }], rooster: [{ van: '2024-01-01', uren: 34, w1: [8.5, 8.5, 0, 8.5, 8.5, 0, 0], w2: [8.5, 8.5, 0, 8.5, 8.5, 0, 0] }] },
  { sleutel: 'arts', naam: 'Tess van Verzonnen', nmbrs_id: null, cao: 'hidha', groep: 'huisarts', functie: 'huisarts', contract: null, dienst: [{ van: '2027-02-01', tot: null }], rooster: [{ van: '2027-01-01', uren: 18, w1: [9, 9, 0, 0, 0, 0, 0], w2: [9, 9, 0, 0, 0, 0, 0] }] }];
const leeg = () => { const db = V.open(':memory:'); V.metaZet(db, 'stand', { op: NU, personen: P, punten: [], instel: { initialen: { arts: 'TvV' }, buiten_vast: { DB: 'Daan Buiten' } } }); return db; };
const zet = (db, bron, van, tot, uren, o, status) => V.erbij(db, Object.assign({ persoon: 'mia', van, tot, uren: -Math.round(uren * 100), soort: 'wettelijk', wat: 'opname', bron, ref: bron + van, bron_op: '2027-02-20', zin: bron === 'nmbrs' ? null : 'letterlijke zin' }, o), status || (bron === 'nmbrs' ? 'goedgekeurd' : 'gevraagd'), 'x', '2027-02-20T07:00:00.000Z');
const lijst = (db, dag) => B.openLijst(db, { vandaag: dag || DAG }), kort = (l) => l.map((x) => [x.van, x.tot, x.dagen.map((y) => y[1])]), beeld = (db, dag) => B.beeld(db, { vandaag: dag || DAG, nu: NU });
const i = (B_, dag) => (Date.parse(dag) - Date.parse(B_.van)) / 86400000;

test('niet teruggezien: rest in uren per dag, 1 uur speling, aangevraagd in Aurore dekt ook; het id blijft', () => {
  let db = leeg(); zet(db, 'whatsapp', '2027-04-12', '2027-04-16', 34);
  const id = lijst(db)[0].id;
  assert.deepEqual([kort(lijst(db)), lijst(db)[0].deels, id], [[['2027-04-12', '2027-04-16', [850, 850, 850, 850]]], false, require('crypto').createHash('sha256').update('verlof|mia|2027-04-12|2027-04-16').digest('hex').slice(0, 16)]);
  zet(db, 'nmbrs', '2027-04-12', '2027-04-12', 8);                          // 8 waar het rooster 8,5 zegt: gedekt
  zet(db, 'nmbrs', '2027-04-13', '2027-04-13', 4);                          // vier uur dekt geen hele dag
  zet(db, 'nmbrs', '2027-04-15', '2027-04-15', 8.5, null, 'gevraagd');
  let l = lijst(db); assert.deepEqual([kort(l), l[0].deels, l[0].id], [[['2027-04-13', '2027-04-16', [450, 850]]], true, id]);
  V.eraf(db, V.regels(db).find((r) => r.bron === 'whatsapp'), 'hand', 'dubbel', 'dubbel met Aurore (regel 2)', 'Socev', NU); l = lijst(db); assert.deepEqual([kort(l)[0][2], l[0].id], [[450, 850], id], 'dichtgezet per dag, maar in uren nog niet gedekt');
  zet(db, 'nmbrs', '2027-04-13', '2027-04-13', 4.5, { ref: 'n9' }); zet(db, 'nmbrs', '2027-04-16', '2027-04-16', 8.5); assert.deepEqual(lijst(db), []);
  db = leeg(); zet(db, 'teams', '2027-04-12', '2027-04-12', 8.5, null, 'goedgekeurd'); assert.equal(lijst(db).length, 1, 'een ja in een bericht telt niet als Aurore');
  db = leeg(); zet(db, 'whatsapp', '2027-04-12', '2027-04-12', 8.5, null, 'ingetrokken'); zet(db, 'hand', '2027-04-13', '2027-04-13', 8.5); assert.deepEqual(lijst(db), []);
});
test('niet teruggezien: 60 dagen terug, twee berichten over dezelfde dagen, oude splitsing, genegeerd', () => {
  let db = leeg(); zet(db, 'mail', '2027-01-04', '2027-01-04', 8.5); assert.deepEqual([lijst(db)[0].voorbij, lijst(db, '2027-03-05').length, lijst(db, '2027-03-06').length], [true, 1, 0]);
  db = leeg(); zet(db, 'whatsapp', '2027-04-12', '2027-04-13', 17, { status_zin: 'een voorkeur, nog niet vast' }, 'twijfel'); zet(db, 'teams', '2027-04-12', '2027-04-13', 17); let l = lijst(db);
  assert.deepEqual([l.length, l[0].twijfel, l[0].bronnen.map((x) => x.bron)], [1, null, ['teams', 'whatsapp']]);
  db = leeg(); zet(db, 'whatsapp', '2027-04-12', '2027-04-16', 34, { ref: 'w' }, 'goedgekeurd'); V.eraf(db, V.regels(db)[0], 'hand', 'dubbel', 'deels in Nmbrs: 12-4-2027', 'Socev', NU); zet(db, 'whatsapp', '2027-04-13', '2027-04-16', 25.5, { ref: 'w' }, 'goedgekeurd'); zet(db, 'nmbrs', '2027-04-12', '2027-04-12', 8.5);
  l = lijst(db); assert.deepEqual([l.length, l[0].id, l[0].van], [1, B.kenmerk('verlof', 'mia', '2027-04-12', '2027-04-16'), '2027-04-13']);
  const n = (nr, aan) => db.prepare('insert into negeer (nr, id, aan, door, op) values (?,?,?,?,?)').run(nr, l[0].id, aan, 'David', NU);
  n(1, 1); assert.equal(lijst(db)[0].genegeerd, true); assert.deepEqual([V.scherm(db, 2027, DAG).verzoeken.length, V.scherm(db, 2027, DAG).genegeerd], [0, 1]); n(2, 0); assert.equal(lijst(db)[0].genegeerd, false); assert.throws(() => db.exec('delete from negeer'), /alleen toevoegen/);
});
test('zelf en aurore: alleen als het zo is; zelf = de medewerker meldde het, aurore:false = staat nog niet in Aurore', () => {
  const o = demo().antwoord.beeld.open, x = (wie, van) => { const y = o.find((z) => z.wie === wie && z.van === van); return [y.zelf, y.aurore]; };
  assert.deepEqual([x('jonne', '2027-07-17'), x('eva', '2027-06-22'), x('carla', '2027-01-22'), x('eva', '2027-03-05'), x('tessa', '2027-02-15'), x('karin', '2027-03-08')], [[true, false], [true, undefined], [undefined, undefined], [undefined, undefined], [true, undefined], [undefined, false]]);
  const db = leeg(), id = zet(db, 'teams', '2027-04-12', '2027-04-13', 17, { status_zin: 'genoemd door Kees Klaassen, niet door Mia zelf' }, 'twijfel'); V.zetStatus(db, id, 'dubbel', 'Socev', NU, 'dubbel met Aurore (regel 9)'); assert.equal(lijst(db)[0].zelf, false, 'ook als de status daarna veranderde');
  zet(db, 'whatsapp', '2027-04-12', '2027-04-13', 17); assert.equal(lijst(db)[0].zelf, true);
});
test('twijfel in vaste zinnen, zonder naam of citaat', () => {
  assert.equal(B.twijfelZin('genoemd door Kees Klaassen, niet door Mia zelf; niet duidelijk of dit een verzoek is'), 'niet duidelijk of dit een verzoek is, genoemd door een collega');
  assert.equal(B.twijfelZin('mogelijk goedgekeurd: het antwoord noemt ook iemand anders'), 'misschien al goedgekeurd'); assert.equal(B.twijfelZin('iets nieuws over Kees'), 'niet zeker');
});
test('artsenrooster: titels, waarnemers, halve dagen, geen artsen overgeslagen; werk[] volgt het rooster', () => {
  const t = (s) => { const x = B.titelLees(s); return x && [x.code || x.naam, x.deel, x.half]; };
  assert.deepEqual(['AL', 'MU 9-17 uur', 'SvH tot 13u', 'SvH 9-13u', 'Bart Haver vanaf 13u', 'DS tot 15.30', 'SvH halve dag', 'Cor Proef VANAF 9u', "Cil van 't Hof", 'PG tot 14u', 'Co-assistent'].map(t), [['AL', 'dag', false], ['MU', 'dag', false], ['SvH', 'ochtend', true], ['SvH', 'ochtend', true], ['Bart Haver', 'middag', true], ['DS', 'dag', false], ['SvH', 'dag', true], ['Cor Proef', 'dag', false], ["Cil van 't Hof", 'dag', false], null, null]);
  const db = leeg(), d = {}; for (let x = '2027-01-04'; x < '2027-05-01'; x = V.plus(x, 1)) if (V.weekdag(x) < 5) d[x] = ['DB'].concat(V.weekdag(x) < 2 ? ['TvV'] : []);
  d['2027-03-08'] = ['DB']; d['2027-03-10'].push('TvV'); d['2027-03-15'] = ['DB', 'Wim Waarnemer 12-17u', 'Co-assistent']; d['2027-03-22'] = ['DB tot 13u', 'TvV tot 13u']; V.metaZet(db, 'artsenrooster', { op: NU, dagen: d, zoekt: { '2027-03-15': 1 } });
  const b = beeld(db).beeld, m = b.mensen.find((x) => x.id === 'arts'), w = (dag) => m.werk[i(b, dag)], bu = (n) => b.buiten.find((x) => x.naam === n).dagen;
  assert.deepEqual([w('2027-03-08'), w('2027-03-10'), w('2027-03-15'), w('2027-03-22'), w('2027-03-29'), w('2027-06-01')], [0, 900, 900, 450, 0, 900], 'ruil weg, ruil erbij, gat zonder verklaring blijft vast, halve dag, tweede paasdag, na het rooster');
  assert.deepEqual([bu('Daan Buiten')['2027-03-22'], bu('Wim Waarnemer'), bu('Tess van Verzonnen')['2027-01-04'], bu('Tess van Verzonnen')['2027-02-01'], b.zoekt, b.artsenrooster_tot, w('2027-01-04')], ['ochtend', { '2027-03-15': 'middag' }, 'dag', undefined, { '2027-03-15': 1 }, '2027-04-30', 0], 'vóór haar dienstverband is zij waarnemer');
  assert.deepEqual(b.open.filter((x) => x.soort === 'ruil').map((x) => [x.wie, x.van, x.tot]), [['arts', '2027-03-08', '2027-03-10']]);
});
test('niet in het artsenrooster: alleen een vaste werkdag zonder ruil en zonder verlof in Aurore; de uren blijven staan', () => {
  const b = demo().antwoord.beeld, dag = (k) => b.mensen.find((m) => m.id === k).nietin.map((x) => V.plus(b.van, x));
  assert.deepEqual([dag('karin'), dag('eva'), dag('jonne'), dag('marit')], [['2027-02-22', '2027-02-23'], ['2027-03-05'], [], []], 'karin 8-3 is een ruil, eva 26-1 t/m 29-1 en 4-5 t/m 14-5 staan in Aurore, een POH staat nooit in dit rooster');
  assert.ok(['karin', 'eva'].every((k) => { const m = b.mensen.find((x) => x.id === k); return m.nietin.every((x) => m.werk[x] === 900); }));
});
test('dit jaar uit dienst: wel op het bord met eigen verlof, niet in het grootboek, de stand of het A4', () => {
  const db = V.open(':memory:'), w = W('2026-12-24', '2026-12-24T07:00:00.000Z', { joris: '2026-12-31', femke: '2025-12-31' }); V.ronde(db, w);
  const st = V.metaLees(db, 'stand'), b = B.beeld(db, { vandaag: '2026-12-24', nu: '2026-12-24T12:00:00.000Z' }).beeld, m = b.mensen.find((x) => x.id === 'joris'), w_ = (dag) => m.werk[(Date.parse(dag) - Date.parse(b.van)) / 86400000];
  assert.deepEqual([m.naam, m.bord, m.groep, m.van, m.tot, m.in_aurore, w_('2026-08-31'), w_('2026-12-24'), w_('2026-12-29'), w_('2027-01-04')], ['Joris Verzonnen-van Proef', 'Joris Verzonnen', 'assistent', '2026-09-01', '2026-12-31', true, 0, 850, 850, 0]);
  assert.deepEqual([m.verlof.filter((x) => x.van < '2027').map((x) => [x.van, x.uren]), m.jaren[2026].opgenomen, m.jaren[2026].over, m.jaren[2027].recht], [[['2026-10-19', 2550]], 2550, Math.round(25.5 * 5 / 3 * 100) - 2550, 0]);
  assert.ok(!b.mensen.some((x) => x.id === 'femke'), 'vorig jaar al weg'); assert.deepEqual([st.personen.some((p) => p.sleutel === 'joris'), V.regels(db, 'joris').length, V.regels(db, 'femke').length], [false, 0, 0]);
  assert.ok(![2026, 2027].some((j) => V.scherm(db, j, '2026-12-24').personen.some((p) => p.sleutel === 'joris'))); assert.doesNotMatch(JSON.stringify(V.a4Data(db, '2027-01-01', '2026-12-24')), /Joris/);
  assert.match(m.jaren[2026].uitleg, /^Berekend uit cao en rooster, zonder rest uit 2025; Aurore houdt geen saldo bij\.$/);
});
test('ligt er een ruil op dezelfde dag, dan alleen de ruil', () => {
  const x = demo(), n = x.antwoord.beeld.open.length, open = () => B.beeld(x.db, { vandaag: x.vandaag, nu: x.nu }).beeld.open;
  V.erbij(x.db, { persoon: 'karin', van: '2027-03-08', tot: '2027-03-08', uren: -900, soort: 'wettelijk', wat: 'opname', bron: 'whatsapp', ref: 'k', zin: '8 maart', bron_op: '2027-02-10' }, 'gevraagd', 'Socev', x.nu);
  assert.deepEqual([open().length, open().filter((y) => y.wie === 'karin' && y.van === '2027-03-08').map((y) => y.soort)], [n, ['ruil']]);
});
test('het druk voorbeeld: alle soorten, jaren, snel, en geen veld of woord dat er niet in hoort', () => {
  const x = demo(), t = Date.now(), b = B.beeld(x.db, { vandaag: x.vandaag, nu: x.nu }).beeld, van = (k) => b.mensen.find((m) => m.id === k); assert.ok(Date.now() - t < 1000);
  assert.deepEqual([b.n, b.van, b.tot, b.mensen.length, van('jonne').in_aurore, van('eva').week[0].weken.length, van('eva').week[0].anker], [731, '2027-01-01', '2028-12-31', 15, false, 2, '2026-12-28']);
  assert.ok(b.mensen.every((m) => m.werk.length === b.n)); assert.deepEqual([van('yvonne').elders[i(b, '2027-01-04')], van('roos').elders[i(b, '2027-03-03')], van('roos').elders[i(b, '2027-03-04')]], ['school', 'stage', 'les']);
  const z = van('femke').verlof.find((v) => v.soort === 'zwangerschapsverlof'); assert.ok(z.dagen.length > 10 && z.dagen.every((y) => y[1] > 0) && z.uren === 0);
  assert.equal(van('nadia').verlof.filter((v) => v.van === '2027-12-27').length, 1, 'wettelijk en bovenwettelijk = één regel'); assert.ok(van('tessa').erbij.length === 2 && van('tessa').verlof.some((v) => v.stand === 'aangevraagd'));
  for (const m of b.mensen) for (const j of m.tot ? [2027] : [2027, 2028]) { const s = m.jaren[j]; assert.ok(Number.isInteger(s.over) && s.recht > 0, m.id + j); }
  const s = van('marit').jaren[2027], rij = V.scherm(x.db, 2027, x.vandaag).personen.find((p) => p.sleutel === 'marit'); assert.deepEqual([s.recht, s.opgenomen, s.gepland, s.over], [rij.recht, rij.opgenomen, rij.gepland, rij.over], 'zelfde getallen als /smal/verlof en het A4');
  assert.equal((/ik werk maandag|"1985-|nmbrs|-0000-4000|"nm\d/i.exec(JSON.stringify(b)) || [''])[0], ''); assert.ok(Object.values(x.antwoord.zinnen).flat().some((y) => /ik werk maandag/.test(y.zin)));
  assert.doesNotMatch(JSON.stringify(beeld(leeg()).beeld), /geheim/);
});
test('jaarwisseling: een open regel van net vóór 1 januari blijft staan, met een index onder nul', () => {
  const db = leeg(); zet(db, 'whatsapp', '2026-12-28', '2026-12-29', 17); const o = beeld(db, '2027-01-02').beeld.open; assert.deepEqual([o[0].dagen, o[0].voorbij], [[[-4, 850], [-3, 850]], true]);
});
test('mag(): elk veld buiten de lijst, op elke diepte, houdt het beeld tegen', () => {
  const vers = () => JSON.parse(JSON.stringify(demo().antwoord.beeld)), b = vers(); B.mag(b);
  for (const [n, f] of Object.entries({ boven: (x) => { x.bsn = 1; }, mens: (x) => { x.mensen[0].geboren = '1985-01-01'; }, verlof: (x) => { x.mensen[0].verlof[0].reden = 'x'; }, jaar: (x) => { x.mensen[0].jaren['2027'].salaris = 1; }, open: (x) => { x.open[0].zin = 'x'; }, bron: (x) => { x.open[0].bronnen[0].wie = 'x'; }, buiten: (x) => { x.buiten[0].tel = '06'; }, dagdeel: (x) => { x.buiten[0].dagen['2027-01-05'] = 'ziek'; }, soort: (x) => { x.mensen[0].verlof[0].soort = 'ziekte'; }, week: (x) => { x.mensen[0].week[0].loon = 1; }, mist: (x) => { delete x.zoekt; }, proto: (x) => { x.feest.constructor = 'x'; } })) { const x = JSON.parse(JSON.stringify(b)); f(x); assert.throws(() => B.mag(x), /verlof-beeld: beeld/, n); }
});

// ── verlof-site.js met een echte SQLite als D1 ──
function wereld(o) {
  const x = demo(), d1 = new DatabaseSync(':memory:'), w = { nu: Date.parse('2027-02-15T12:02:00Z'), dag: '2027-02-15', reg: 'aan', uit: false, mag: true, stuk: false, rondes: 0, vragen: [], box: [], fout: [], ronde: { ok: true }, d1, db: x.db };
  const sql = (q, p) => { const s = d1.prepare(q); return /^\s*select/i.test(q) ? s.all(...p) : (s.run(...p), []); };
  const io = Object.assign({ nu: () => w.nu, vandaag: () => w.dag, mag: () => w.mag, uit: () => w.uit, register: () => w.reg, db: (f) => f(x.db), fout: (n, e) => w.fout.push(n + ' ' + e.message), box: (t) => w.box.push(t), ververs: async () => { w.rondes++; return w.ronde; },
    d1: async (b) => { if (w.stuk) throw new Error('D1 gaf HTTP 500'); w.vragen.push(b.map((y) => y.sql.slice(0, 20))); return b.map((y) => ({ results: sql(y.sql, y.params) })); } }, o);
  w.site = S.maak(io); w.lees = (k) => { const r = d1.prepare('select waarde from stand where sleutel = ?').get(k); return r ? JSON.parse(r.waarde) : null; }; w.op = (k) => d1.prepare('select op from stand where sleutel = ?').get(k).op;
  w.stap = async (min) => { w.nu += Math.round((min || 0.35) * 60000); await w.site.tik(); };
  w.kijk = () => d1.prepare("insert into kijk (id, op, door) values (1, ?, 'Cynthia') on conflict (id) do update set op = excluded.op, klaar = null, uitkomst = null").run(new Date(w.nu).toISOString());
  return w;
}
test('site: schema en drie rijen; daarna alleen schrijven bij een verandering of een nieuwe dag', async () => {
  const w = wereld(); await w.stap(); assert.equal(w.lees('beeld').mensen.length, 15); assert.ok(Object.keys(w.lees('zinnen')).length > 5); assert.deepEqual(w.lees('lezers'), [S.LEZER]);
  const op = w.op('beeld'); await w.stap(5); await w.site.zet(); assert.equal(w.op('beeld'), op, 'zelfde inhoud: niet opnieuw');
  V.erbij(w.db, { persoon: 'marit', van: '2027-06-07', tot: '2027-06-07', uren: -950, soort: 'wettelijk', wat: 'opname', bron: 'nmbrs', ref: 'q' }, 'goedgekeurd', 'x', NU); assert.equal(await w.site.zet(), true); const op2 = w.op('beeld'); assert.notEqual(op2, op);
  w.dag = '2027-02-16'; await w.stap(); assert.equal(w.lees('beeld').vandaag, '2027-02-16'); assert.equal(w.d1.prepare('select count(*) as n from stand').get().n, 3);
});
test('lezers: rij uit of register onleesbaar = leeg, binnen een minuut; elk uur een verse tijd', async () => {
  for (const reg of ['uit', null]) { const w = wereld(); w.reg = reg; await w.stap(); assert.deepEqual(w.lees('lezers'), []); w.reg = 'aan'; await w.stap(1); assert.equal(w.lees('lezers').length, 1); w.reg = reg; await w.stap(0.4); await w.stap(0.4); await w.stap(0.4); assert.deepEqual(w.lees('lezers'), []); }
  const w = wereld(); await w.stap(); const op = w.op('lezers'); await w.stap(30); assert.equal(w.op('lezers'), op); await w.stap(31); assert.notEqual(w.op('lezers'), op);
  const k = wereld({ register: () => 'aan' }); V.metaZet(k.db, 'stand', null); await k.stap(); assert.equal(k.lees('lezers').length, 1, 'ook als het beeld niet te maken is');
});
test('negeer: kopie in de eigen databank, laatste wint, rommel overgeslagen', async () => {
  const w = wereld(); w.db.exec('drop trigger negeer_vast_d; delete from negeer'); await w.stap(); const id = w.lees('beeld').open[0].id, n = (a, b) => w.d1.prepare('insert into negeer (id, aan, door, op) values (?,?,?,?)').run(a, b, 'Cynthia', NU);
  const g = () => B.openLijst(w.db, { vandaag: w.dag }).filter((x) => x.genegeerd).map((x) => x.id);
  n(id, 1); n("x'); drop table regel;--", 1); await w.stap(); assert.deepEqual(g(), [id]); n(id, 0); await w.stap(); await w.stap(); assert.deepEqual([g(), w.db.prepare('select count(*) as n from negeer').get().n], [[], 2]);
});
test('kijk nu: ronde, rij afgehandeld, hooguit 1 per 2 minuten en 40 per dag; bezig of mislukt', async () => {
  const w = wereld(), rij = () => w.d1.prepare('select klaar, uitkomst from kijk').get(); await w.stap(); w.kijk(); await w.stap(); assert.deepEqual([w.rondes, rij().uitkomst], [1, 'ok']); await w.stap(); assert.equal(w.rondes, 1);
  w.kijk(); await w.stap(); assert.deepEqual([w.rondes, rij().klaar], [1, null], 'te snel: blijft staan'); await w.stap(2); assert.equal(w.rondes, 2);
  w.ronde = { ok: false, reden: 'bezig' }; w.kijk(); await w.stap(3); assert.equal(rij().klaar, null); w.ronde = { ok: false, reden: 'fout' }; await w.stap(); assert.equal(rij().uitkomst, 'mislukt');
  w.ronde = { ok: true }; for (let k = 0; k < 45; k++) { w.kijk(); await w.stap(2.1); } assert.deepEqual([w.site.info().kijk_vandaag, rij().uitkomst], [40, 'grens']);
});
test('noodstop maakt de drie rijen leeg en zet niets terug; weg = alles komt terug; reserve doet niets', async () => {
  const w = wereld(); await w.stap(); w.uit = true; await w.stap(); await w.stap(70); await w.site.zet(); assert.equal(w.d1.prepare('select count(*) as n from stand').get().n, 0); w.uit = false; await w.stap(); assert.equal(w.d1.prepare('select count(*) as n from stand').get().n, 3);
  const r = wereld(); r.mag = false; await r.stap(); assert.equal(r.vragen.length, 0);
});
test('D1 stuk: stil, na een half uur één boxrij, daarna vanzelf weer bij', async () => {
  const w = wereld(); w.stuk = true; for (let k = 0; k < 20; k++) await w.stap(1); assert.deepEqual([w.box.length, w.fout.length], [0, 0]); for (let k = 0; k < 60; k++) await w.stap(1); assert.equal(w.box.length, 1); assert.doesNotMatch(w.box[0] + w.fout, /Marit|letterlijk/);
  w.stuk = false; await w.stap(); assert.equal(w.lees('beeld').mensen.length, 15); assert.equal(w.site.info().fout_sinds, null);
});

// ── de klok in server-delen/verlof.js: Aurore elk uur op werkdagen van 8 t/m 19, artsenrooster bewaard, D1 via de Cloudflare-API ──
test('pod: slaapt zonder site.json; daarna beeld naar D1, elk uur Aurore, artsenrooster 60 dagen terug', async (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'verlof-site-')), D1 = '33333333-3333-4333-8333-333333333333'; let klok = Date.parse('2027-02-15T06:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: klok }); const zetKlok = (s) => { klok = Date.parse(s); t.mock.timers.setTime(klok); };
  const w = W('2027-02-15', '2027-02-15T06:30:00.000Z'); w.config.bedrijf = D1; fs.writeFileSync(path.join(map, 'personen.json'), JSON.stringify(w.config)); fs.writeFileSync(path.join(map, 'reg.json'), JSON.stringify({ rijen: [{ id: 'verlof-site-cynthia', status: 'uit' }] }));
  process.env.VERLOF_DIR = map; process.env.TOESTEMMINGEN_PAD = path.join(map, 'reg.json');
  const F = require.resolve('../server-delen/verlof.js'); delete require.cache[F]; const echt = global.setInterval, klokken = new Map(), sqls = [], cf = [], fouten = []; global.setInterval = (fn, ms) => { klokken.set(ms, fn); return { unref() {} }; };
  const d1 = new DatabaseSync(':memory:'); let aurore = 0;
  const S_ = { podMap: path.join(__dirname, '..'), require: (p) => (p[0] === '.' ? require(path.join(__dirname, '..', p)) : require(p)), fs, path, crypto: require('crypto'), SERVER_ECHT: true, SMAL_CF_BASIS: 'https://cf.proef', SMAL_CF_ACCOUNT: 'acc', APP_UIT: path.join(map, 'x'), appStaat: { tellers: {} }, appTeller: () => true,
    logError: (n, e) => fouten.push(n + ': ' + e.message), schrijfLog: () => {}, velden: () => '', nu: () => 'NU', rolPrimair: () => true, ovisBoxRij: () => true,
    nmbrsSmal: async (d) => { const k = d.eindpunt.split('/').pop(); if (k === 'leaveGroups') aurore++; return { j: { ok: true, data: k === 'leaveGroups' ? w.groepen : k === 'leaverequests' ? w.jaren[d.query.year] || [] : w[k] } }; },
    eindjesSql: async (q) => { sqls.push(q); const [van, tot] = q.match(/\d{4}-\d\d-\d\d/g), dagen = []; for (let d = van; d <= tot; d = V.plus(d, 1)) if (V.weekdag(d) < 5) dagen.push({ datum: d, praktijk: 'tolgaarde', artsen: ['HB'], gezocht_open: d === '2027-02-22' ? 2 : 0 }, { datum: d, praktijk: 'groenhouten', artsen: ['ZZ'] }); return [{ x: { dagen, feeds: [{ naam: 'rooster-tg-artsen', laatste_gelukt: new Date(klok).toISOString() }] } }]; },
    smalCf: async (url, b) => { cf.push(url); return { status: 200, j: { success: true, result: b.batch.map((y) => { const s = d1.prepare(y.sql); return { success: true, results: /^select/i.test(y.sql) ? s.all(...y.params) : (s.run(...y.params), []) }; }) } }; } };
  let D; try { D = require(F)(S_); } finally { global.setInterval = echt; }
  const tik = async () => { klokken.get(20000)(); for (let k = 0; k < 300; k++) await new Promise((r) => setImmediate(r)); };
  await tik(); assert.deepEqual([cf.length, aurore, D.verlofInfo().site], [0, 0, false]);
  assert.equal((await D.verlofRonde('toets')).ok, true); const eerste = sqls.length; assert.match(sqls[0], /'2026-12-17'/); assert.equal(cf.length, 0, 'zonder site.json gaat er niets naar buiten');
  fs.writeFileSync(path.join(map, 'site.json'), JSON.stringify({ d1: D1, host: 'verlof.proef.nl' })); zetKlok('2027-02-15T06:50:00Z'); await tik();
  assert.equal(cf[0], 'https://cf.proef/client/v4/accounts/acc/d1/database/' + D1 + '/query'); const b = JSON.parse(d1.prepare("select waarde from stand where sleutel = 'beeld'").get().waarde); assert.deepEqual([b.mensen.length, b.zoekt, b.buiten.map((x) => x.naam)], [15, { '2027-02-22': 2 }, ['Hugo Bakker']]);
  assert.equal(d1.prepare("select waarde from stand where sleutel = 'lezers'").get().waarde, '[]', 'registerrij staat uit'); assert.equal(aurore, 1, '07:50: nog geen uurronde');
  zetKlok('2027-02-15T07:30:00Z'); await tik(); await tik(); assert.equal(aurore, 2, '08:30: één ronde'); assert.ok(sqls.length > eerste);
  zetKlok('2027-02-15T08:31:00Z'); await tik(); assert.equal(aurore, 3); zetKlok('2027-02-15T19:30:00Z'); await tik(); assert.equal(aurore, 3, '20:30 niet'); zetKlok('2027-02-20T10:00:00Z'); await tik(); assert.equal(aurore, 3, 'zaterdag niet'); zetKlok('2027-03-29T10:00:00Z'); await tik(); assert.equal(aurore, 3, 'tweede paasdag niet');
  assert.deepEqual(fouten, []); const inf = D.verlofInfo(); assert.deepEqual([inf.aan, inf.site, typeof inf.open, inf.genegeerd], [true, true, 'number', 0]); assert.doesNotMatch(JSON.stringify(inf), /Marit|Brouwer/);
  fs.rmSync(map, { recursive: true, force: true });
});
test('aansluiting: uitrol, bouw en /health kennen de nieuwe delen', () => {
  const lees = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const f of ['verlof-beeld.js', 'verlof-site.js', 'verlof-ruil.js']) assert.match(lees('uitrol.sh'), new RegExp('RELEASE_OPTIONEEL="[^"]*\\b' + f.replace('.', '\\.')));
  for (const f of ['verlof-beeld', 'verlof-ruil']) assert.match(lees('.github/workflows/build.yml'), new RegExp('--test test/' + f + '\\.test\\.js'));
});
