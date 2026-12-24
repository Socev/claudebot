'use strict';
// wv5067: een druk voorbeeld voor verlof.tolgaarde.nl met 15 VERZONNEN mensen, via de echte kern (V.ronde, verlof-ruil, verlof-beeld). Voor de toetsen van pod en site; nooit echte namen.
//   node test/verlof-demo-beeld.js <pad.json> [vandaag]     schrijft een heel antwoord van GET /api/stand (vandaag = 2027-02-15)
// Erin: open verlof met en zonder twijfel, een deel al in Aurore, een ruil uit het artsenrooster en een uit een bericht, een genegeerde regel, twee huisartsen die nog niet in Aurore staan,
// iemand die eind januari uit dienst ging, een huisarts die niet in het rooster staat, om de week, school/les/stage, halve dagen, zwangerschapsverlof, waarnemers en een open waarneemvraag.
const path = require('path');
const V = require('../verlof.js'), B = require('../verlof-beeld.js'), R = require('../verlof-ruil.js');
const GR = [1, 2, 3, 4].map((n) => ({ leaveGroupId: 'g' + n, group: String(n) }));
const DK = ['hoursMonday', 'hoursTuesday', 'hoursWednesday', 'hoursThursday', 'hoursFriday', 'hoursSaturday', 'hoursSunday'];
const wk = (a) => Object.fromEntries(DK.map((k, i) => [k, a[i] || 0])), som = (a) => a.reduce((n, x) => n + x, 0);
// sleutel, naam, groep, functie, cao, week 1, week 2 (om de week), in dienst, uit dienst
const MENSEN = [
  ['lotte', 'Lotte Brouwer', 'assistent', 'doktersassistente', 'hz', [8.5, 5, 8.5, 0, 8.5]], ['femke', 'Femke de Wit', 'assistent', 'doktersassistente', 'hz', [0, 8.5, 0, 8, 0]],
  ['nadia', 'Nadia Kaya', 'assistent', 'doktersassistente', 'hz', [8, 8, 0, 0, 0]], ['sanne', 'Sanne Postma', 'assistent', 'doktersassistente', 'hz', [0, 9, 9, 0, 9]],
  ['sanna', 'Sanna Vermeer', 'assistent', 'doktersassistente', 'hz', [8.5, 8.5, 0, 8.5, 0]], ['yvonne', 'Yvonne Dijk', 'assistent', 'doktersassistente i.o.', 'hz', [8.5, 8.5, 0, 8.5, 0], null, '2027-01-01'],
  ['marit', 'Marit Hoekstra', 'poh', 'POH-S', 'hz', [9.5, 8.5, 0, 8.5, 8.5]], ['carla', 'Carla Smeets', 'poh', 'POH-S', 'hz', [7.6, 7.6, 7.6, 7.6, 7.6]], ['tessa', 'Tessa Blom', 'poh', 'POH-S', 'hz', [0, 8.5, 8.5, 8.5, 8.5]],
  ['roos', 'Roos Lammers', 'pa', 'praktijkverpleegkundige, PA i.o.', 'hz', [6, 0, 9.5, 8, 8.5]],
  ['eva', 'Eva Winter', 'huisarts', 'huisarts', 'hidha', [0, 9, 9, 0, 9], [0, 9, 0, 0, 9]], ['jonne', 'Jonne Mulder', 'huisarts', 'huisarts', 'hidha', [9, 0, 9, 9, 0], null, '2027-01-01'], ['karin', 'Karin Vos', 'huisarts', 'huisarts', 'hidha', [9, 9, 0, 0, 0], null, '2027-01-01'],
  ['joris', 'Joris Verzonnen-van Proef', 'assistent', 'triagist', 'hz', [8.5, 8.5, 0, 8.5, 0], null, '2026-09-01', '2027-01-31'],
  ['petra', 'Petra Schouten', 'praktijkmanager', 'praktijkmanager', 'hz', [4, 0, 4, 8.5, 0]]];
const id = (i) => String(i + 1).padStart(8, '0') + '-0000-4000-8000-000000000000';
const NIET_IN_AURORE = new Set(['jonne', 'karin']), WEEK1 = '2026-12-28';   // dienst en rooster uit het contract
const SCHOOL = [['Kerstvakantie', '2026-12-19', '2027-01-03'], ['Voorjaarsvakantie', '2027-02-20', '2027-02-28'], ['Meivakantie', '2027-04-24', '2027-05-02'], ['Zomervakantie', '2027-07-17', '2027-08-29'], ['Herfstvakantie', '2027-10-16', '2027-10-24'], ['Kerstvakantie', '2027-12-25', '2028-01-09']].map(([naam, van, tot]) => ({ naam, van, tot }));
const ELDERS = { yvonne: [{ wat: 'school', weekdagen: [0], van: '2027-01-01', tot: '2027-12-31' }], roos: [{ wat: 'les', weekdagen: [3], van: '2026-09-01', tot: null }, { wat: 'stage', weekdagen: [0, 2, 4], van: '2027-02-24', tot: '2027-03-31' }] };
// Aurore: persoon, van, tot, uren (leeg = uit het rooster), { groep, type, status, op }
const NM = [
  ['lotte', '2027-01-08', '2027-01-08'], ['lotte', '2027-03-12', '2027-03-12'], ['lotte', '2027-02-24', '2027-02-26'], ['lotte', '2027-04-26', '2027-04-30'], ['lotte', '2027-07-26', '2027-08-06'], ['lotte', '2027-10-18', '2027-10-18'], ['lotte', '2027-12-29', '2027-12-29'], ['lotte', '2027-06-02', '2027-06-02', 3],
  ['nadia', '2027-01-11', '2027-01-11'], ['nadia', '2027-03-01', '2027-03-02'], ['nadia', '2027-05-03', '2027-05-04'], ['nadia', '2027-07-19', '2027-07-27'], ['nadia', '2027-10-18', '2027-10-18'], ['nadia', '2027-06-14', '2027-06-14', 4], ['nadia', '2027-09-06', '2027-09-06'],
  ['sanne', '2027-01-06', '2027-01-06'], ['sanne', '2027-02-23', '2027-02-24'], ['sanne', '2027-04-09', '2027-04-09'], ['sanne', '2027-05-04', '2027-05-05'], ['sanne', '2027-08-10', '2027-08-20'], ['sanne', '2027-10-20', '2027-10-20'], ['sanne', '2027-12-28', '2027-12-28'], ['sanne', '2027-06-18', '2027-06-18', 3], ['sanne', '2027-09-24', '2027-09-24'],
  ['sanna', '2027-01-18', '2027-01-18'], ['sanna', '2027-02-22', '2027-02-25'], ['sanna', '2027-07-19', '2027-07-29'], ['sanna', '2027-10-18', '2027-10-19'], ['sanna', '2027-04-29', '2027-04-29'], ['sanna', '2027-12-27', '2027-12-28'], ['sanna', '2027-09-09', '2027-09-09'],
  ['yvonne', '2027-05-10', '2027-05-11'], ['yvonne', '2027-08-16', '2027-08-26'], ['yvonne', '2027-10-21', '2027-10-21'],
  ['marit', '2027-01-04', '2027-01-04'], ['marit', '2027-02-19', '2027-02-19'], ['marit', '2027-03-18', '2027-03-18'], ['marit', '2027-04-23', '2027-04-26'], ['marit', '2027-07-05', '2027-07-16'], ['marit', '2027-09-17', '2027-09-20'], ['marit', '2027-12-23', '2027-12-24'], ['marit', '2027-05-31', '2027-05-31', 2],
  ['carla', '2027-01-15', '2027-01-15'], ['carla', '2027-02-25', '2027-02-26'], ['carla', '2027-04-12', '2027-04-16'], ['carla', '2027-08-02', '2027-08-13'], ['carla', '2027-11-05', '2027-11-08'], ['carla', '2027-12-24', '2027-12-24', 4], ['carla', '2027-06-11', '2027-06-11'],
  ['tessa', '2027-01-29', '2027-01-29'], ['tessa', '2027-02-10', '2027-02-10', 2], ['tessa', '2027-03-25', '2027-03-26'], ['tessa', '2027-05-18', '2027-05-19'], ['tessa', '2027-07-27', '2027-08-10'], ['tessa', '2027-10-19', '2027-10-22'], ['tessa', '2027-12-21', '2027-12-22'],
  ['roos', '2027-02-26', '2027-02-26'], ['roos', '2027-04-30', '2027-04-30'], ['roos', '2027-05-07', '2027-05-07'], ['roos', '2027-07-12', '2027-07-30'], ['roos', '2027-06-16', '2027-06-16', 3],
  ['eva', '2027-01-26', '2027-01-29'], ['eva', '2027-05-04', '2027-05-14'], ['eva', '2027-08-10', '2027-08-20'], ['eva', '2027-10-19', '2027-10-19'], ['eva', '2027-12-28', '2027-12-31'],
  ['joris', '2026-10-19', '2026-10-22'], ['joris', '2027-01-12', '2027-01-12'], ['petra', '2027-01-07', '2027-01-07'], ['petra', '2027-04-28', '2027-04-29'], ['petra', '2027-07-19', '2027-07-29'], ['petra', '2027-10-21', '2027-10-21'],
  ['lotte', '2026-07-20', '2026-08-07'], ['lotte', '2026-10-19', '2026-10-23'],
  ['nadia', '2026-07-13', '2026-07-28'],
  ['sanne', '2026-08-04', '2026-08-21'], ['sanne', '2026-12-23', '2026-12-23'],
  ['sanna', '2026-07-20', '2026-08-06'], ['sanna', '2026-02-16', '2026-02-19'],
  ['marit', '2026-06-29', '2026-07-17'], ['marit', '2026-12-21', '2026-12-22'],
  ['carla', '2026-08-03', '2026-08-21'], ['carla', '2026-05-04', '2026-05-08'], ['carla', '2026-12-28', '2026-12-31'],
  ['tessa', '2026-07-21', '2026-08-14'], ['tessa', '2026-12-18', '2026-12-18'],
  ['roos', '2026-07-13', '2026-08-07'],
  ['eva', '2026-08-11', '2026-08-28'], ['eva', '2026-12-22', '2026-12-22'],
  ['femke', '2026-04-28', '2026-05-07'],
  ['petra', '2026-07-20', '2026-08-06'], ['petra', '2026-12-30', '2026-12-30'],
  // aangevraagd, nog niet goedgekeurd
  ['tessa', '2027-03-05', '2027-03-05', null, { status: 'requested', op: '2027-02-08' }], ['lotte', '2027-05-14', '2027-05-14', null, { status: 'requested', op: '2027-02-11' }], ['sanna', '2027-03-11', '2027-03-11', null, { status: 'requested', op: '2027-01-25' }],
  // overuren erbij en op, en een vakantie die over twee potjes staat
  ['tessa', '2027-01-13', '2027-01-13', 3.5, { type: 'buildUp', groep: 'g4' }], ['tessa', '2027-02-03', '2027-02-03', 5, { type: 'buildUp', groep: 'g4' }], ['lotte', '2027-01-20', '2027-01-20', 2, { type: 'buildUp', groep: 'g4' }], ['tessa', '2027-04-02', '2027-04-02', 6, { groep: 'g4' }],
  ['nadia', '2027-12-27', '2027-12-28', 4, {}], ['nadia', '2027-12-27', '2027-12-28', 12, { groep: 'g2' }]];
function wereld(vandaag, nu, uit) {   // uit = { sleutel: laatste dag }, anders zoals in MENSEN
  const in_ = MENSEN.map((m, i) => ({ sleutel: m[0], naam: m[1], groep: m[2], functie: m[3], cao: m[4], w1: m[5], w2: m[6] || m[5], van: m[7] || '2021-03-01', tot: (uit && uit[m[0]]) || m[8] || null, id: id(i) })), nm = in_.filter((m) => !NIET_IN_AURORE.has(m.sleutel));
  const los = (m) => ({ dienst: [{ van: m.van, tot: null }], rooster: [{ van: m.van, uren: (som(m.w1) + som(m.w2)) / 2, w1: m.w1.concat(0, 0), w2: m.w2.concat(0, 0), gemaakt: '' }] }), week1 = (m) => (m.w1 === m.w2 ? {} : { week1: WEEK1 });
  const uren = (m, van, tot) => { let n = 0; for (let d = van; d <= tot; d = V.plus(d, 1)) n += V.dagUren(Object.assign(los(m), week1(m)), d)[0]; return n; };
  const vraag = (j) => { const per = new Map(); NM.forEach((r, i) => { if (r[1].slice(0, 4) !== String(j)) return; const m = in_.find((x) => x.sleutel === r[0]), e = r[4] || {}, op = (e.op || (r[1] < '2027-01-01' ? '2026-0' + (1 + (i % 4)) + '-1' + (i % 9) : '2026-12-' + (10 + (i % 15)))) + 'T10:00:00Z';
    per.set(m.id, (per.get(m.id) || []).concat({ leaveRequestsId: 'nm' + i, leaveGroupId: e.groep || 'g1', status: e.status || 'approved', type: e.type || 'takeUp', startDate: r[1] + 'T00:00:00Z', endDate: r[2] + 'T00:00:00Z', hours: r[3] || uren(m, r[1], r[2]), createdAt: op, changedAt: op })); }); return [...per].map(([employeeId, l]) => ({ employeeId, EmployeeLeaveRequests: l })); };
  const config = { bedrijf: '0', initialen: { eva: 'EW', jonne: 'JM', karin: 'KV' }, buiten_vast: { HB: 'Hugo Bakker', TS: 'Thea Smit' }, schoolvakanties: SCHOOL, goedkeurders: ['petra'], punten: [],
    personen: in_.map((m) => Object.assign({ sleutel: m.sleutel, naam: m.naam, cao: m.cao, groep: m.groep, functie: m.functie, contract: null, nmbrs_id: NIET_IN_AURORE.has(m.sleutel) ? null : m.id }, week1(m), ELDERS[m.sleutel] ? { elders: ELDERS[m.sleutel] } : {}, NIET_IN_AURORE.has(m.sleutel) ? los(m) : {})) };
  const j = V.jaarVan(vandaag);
  return { config, groepen: GR, vandaag, nu, employments: nm.map((m) => ({ employeeId: m.id, employments: [{ startDate: m.van + 'T00:00:00Z', endDate: m.tot && m.tot + 'T00:00:00Z' }] })),
    schedules: nm.map((m) => ({ employeeId: m.id, schedules: [{ startDate: m.van + 'T00:00:00Z', hoursPerWeek: (som(m.w1) + som(m.w2)) / 2, week1: wk(m.w1), week2: wk(m.w2), createdAt: '2021-01-01T00:00:00Z' }] })),
    personalinfo: nm.map((m, i) => ({ employeeId: m.id, info: [{ basicInfo: { firstName: m.naam.split(' ')[0], lastName: m.naam.split(' ').slice(1).join(' ') }, birthInfo: { birthDate: '1985-01-0' + (1 + (i % 9)) + 'T00:00:00Z' } }] })), jaren: { [j - 1]: vraag(j - 1), [j]: vraag(j), [j + 1]: vraag(j + 1) } };
}
function artsenrooster() {   // t/m 30 juni: vaste dagen met een ruil, vergeten verlof, waarnemers en halve dagen
  const dagen = {}, vrij = [['EW', '2027-01-26', '2027-01-29'], ['EW', '2027-03-05', '2027-03-05'], ['EW', '2027-05-04', '2027-05-14'], ['KV', '2027-02-22', '2027-02-23']], om = [[1, 2, 4], [1, 4]];
  for (let d = '2026-12-14'; d <= '2027-06-30'; d = V.plus(d, 1)) {
    const wd = V.weekdag(d); if (wd > 4) continue;
    const l = [], op = (c, dg, t) => { if (dg.includes(wd) && !vrij.some((v) => v[0] === c && v[1] <= d && d <= v[2])) l.push(t || c); }, w = Math.abs(Math.floor((Date.parse(d) - Date.parse(WEEK1)) / 604800000) % 2);
    op('HB', [0, 1, 3, 4], d === '2027-02-16' ? 'HB tot 13u' : 'HB'); op('TS', [2, 4], wd === 2 ? 'TS 9-13u' : 'TS'); op('EW', om[w]); op('JM', [0, 2, 3], wd === 3 ? 'JM 9-17u' : 'JM'); op('KV', [0, 1]);
    if (d === '2027-03-08') l.splice(l.indexOf('KV'), 1); if (d === '2027-03-11') l.push('KV'); if (d === '2027-02-24') l.push('Wouter de Groot vanaf 9u'); if (d === '2027-02-22') l.push('Ilse Verzonnen 12-17u'); if (d === '2027-03-17') l.push('Co-assistent');
    dagen[d] = l;
  }
  return { op: null, dagen, zoekt: { '2027-02-22': 2, '2027-02-23': 1 } };
}
function demo(o) {   // → { db, antwoord, vandaag, nu }
  const vandaag = (o && o.vandaag) || '2027-02-15', nu = vandaag + 'T12:02:00.000Z', db = V.open(':memory:'), w = wereld(vandaag, nu), ar = Object.assign(artsenrooster(), { op: vandaag + 'T05:35:00.000Z' });
  V.ronde(db, w); V.metaZet(db, 'artsenrooster', ar); V.metaZet(db, 'bericht_op', vandaag + 'T06:10:00.000Z');
  const personen = V.metaLees(db, 'stand').personen, regel = (r, status, op) => V.samen(db, () => V.erbij(db, Object.assign({ soort: 'wettelijk', wat: 'opname', bron_op: op }, r), status, 'Socev', op + 'T07:05:00.000Z'));
  regel({ persoon: 'roos', van: '2027-09-01', tot: '2027-12-21', uren: 0, soort: 'zwangerschap', bron: 'nmbrs', ref: 'zw1' }, 'goedgekeurd', '2027-02-01');
  regel({ persoon: 'femke', van: '2026-12-01', tot: '2027-03-26', uren: 0, soort: 'zwangerschap', bron: 'nmbrs', ref: 'zw2' }, 'goedgekeurd', '2026-11-20');
  const los = (persoon, van, tot, uren, bron, status, zin, waarom, op) => regel({ persoon, van, tot, uren: -uren, bron, ref: 'b' + van + persoon, zin, status_zin: waarom }, status, op);
  los('jonne', '2027-07-17', '2027-08-07', 8100, 'whatsapp', 'gevraagd', '17 juli tm 7 aug zou ik graag vrij', null, '2027-02-06');
  los('karin', '2027-10-18', '2027-10-19', 1800, 'teams', 'twijfel', 'herfstvakantie denk ik 18 en 19 okt', 'een voorkeur, nog niet vast', '2027-02-09');
  los('eva', '2027-06-22', '2027-06-25', 1800, 'mail', 'gevraagd', 'vrij van 22 t/m 25 juni', null, '2027-02-12');
  los('sanne', '2027-02-23', '2027-02-26', 2700, 'whatsapp', 'goedgekeurd', '23 t/m 26 feb vrij', null, '2026-12-03');   // 23 en 24 staan in Aurore, 26 niet
  los('lotte', '2027-06-02', '2027-06-02', 850, 'teams', 'gevraagd', '2 juni ben ik er niet', null, '2027-01-28');   // Aurore heeft 3 van de 8,5 uur
  los('carla', '2027-01-22', '2027-01-22', 760, 'whatsapp', 'twijfel', 'vrijdag 22 januari vrij', 'genoemd door Nadia Kaya, niet door Carla zelf', '2027-01-14');   // al voorbij
  los('marit', '2027-06-04', '2027-06-04', 425, 'teams', 'gevraagd', '4 juni de middag vrij', null, '2027-02-10');
  los('eva', '2027-03-05', '2027-03-05', 900, 'rooster', 'twijfel', null, 'staat niet in het artsenrooster; geen verzoek gevonden', '2027-02-11');
  const d = { config: Object.assign({}, w.config), personen, vandaag, nu, bronnen: {} };
  R.ronde(db, d, new Map(), async () => ({ ok: false }));   // maakt de tabel en legt de ruil uit het artsenrooster vast (zonder gesprekken loopt dit in één keer door)
  const t = {}; V.samen(db, () => { R.bewaar(db, { persoon: 'tessa', weg: ['2027-02-18'], erbij: ['2027-02-15'], met: 'sanna', zin: 'ik werk maandag in plaats van donderdag', wie: 'Tessa Blom', bron: 'whatsapp', ref: 'r1', op: '2027-02-11', twijfel: null }, nu, t); R.bewaar(db, { persoon: 'nadia', weg: ['2027-04-06'], erbij: [], met: null, zin: 'kan ik 6 april ruilen', wie: 'Nadia Kaya', bron: 'teams', ref: 'r2', op: '2027-02-12', twijfel: 'een voorstel, nog geen duidelijk ja gezien' }, nu, t); });
  const { beeld, zinnen } = B.beeld(db, { vandaag, nu, fout: (e) => { throw e; } }), weg = beeld.open.find((x) => x.wie === 'marit'), rij = { nr: 1, id: weg.id, aan: 1, door: 'Cynthia', op: vandaag + 'T09:20:00.000Z' };
  db.prepare('insert into negeer (nr, id, aan, door, op) values (?,?,?,?,?)').run(rij.nr, rij.id, rij.aan, rij.door, rij.op);
  return { db, vandaag, nu, antwoord: { ok: true, ik: { naam: 'David', eigenaar: true }, beeld, negeer: { [weg.id]: { aan: true, door: rij.door, op: rij.op } }, zinnen, kijk: { op: null }, nu } };
}
if (require.main === module) {
  const [, , pad, vandaag] = process.argv;
  if (!pad) { console.error('gebruik: node test/verlof-demo-beeld.js <pad.json> [vandaag]'); process.exit(2); }
  const a = demo({ vandaag }).antwoord;
  require('fs').writeFileSync(path.resolve(pad), JSON.stringify(a), { mode: 0o600 });
  console.log(JSON.stringify({ kB: Math.round(JSON.stringify(a).length / 1024), mensen: a.beeld.mensen.length, buiten: a.beeld.buiten.length, open: a.beeld.open.map((x) => [x.soort, x.wie, x.van, x.tot, x.twijfel, x.deels, x.voorbij].join(' ')) }, null, 1));
}
module.exports = { demo, wereld, artsenrooster, MENSEN };
