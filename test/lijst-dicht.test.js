'use strict';
// wv5063: lijst-dicht.js — wat elders al dicht is gaat uit het actielijstje, en /smal/nu-af vinkt alleen af in Davids eigen beurt met zijn eigen
// woorden. Verzonnen punten; geen netwerk. deadline-lijstje.js is de echte.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..');
const DL = require(path.join(ROOT, 'deadline-lijstje.js'));
const ymd = function (t) { return new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }); };
const V = ymd(Date.now()), sl = function (c) { return 'dl:' + c.repeat(40); };
const REG = ['## Actueel', '', '| Datum | Entiteit | Wat | Actie | Signaleer | Bron |', '|---|---|---|---|---|---|',
  '| 2099-12-31 | Proef | **Tarief op de website zetten** | [jij] doen | 7 | x |',
  '| 2099-12-31 | Proef | **Lid zoeken voor de werkgroep** voor 2100 | [jij] doen | 7 | x |', '',
  '## Afgehandeld', '', '| Datum | Entiteit | Wat | Actie | Signaleer | Bron |', '|---|---|---|---|---|---|',
  '| 2099-12-31 | Proef | **AFGEHANDELD 24-12-2026 (David, app).** **Polissen voor volgend jaar nakijken** bij de verzekeraar | [jij] doen | 7 | x |',
  '| 2098-12-31 | Proef | **AFGEHANDELD 24-12-2025.** **Tarief op de website zetten** | [jij] doen | 7 | x |', ''].join('\n');
const RIJEN = function () { return [
  { id: 1, datum: V, positie: 1, bron: 'deadline', sleutel: sl('a'), hard: '2099-12-31', titel: 'Polissen voor volgend jaar nakijken', regel: '1. Polissen voor volgend jaar nakijken (deadline Proef, uiterlijk 31-12)', status: 'open' },
  { id: 2, datum: V, positie: 2, bron: 'deadline', sleutel: sl('b'), hard: '2099-12-31', titel: 'Tarief op de website zetten', regel: '2. Tarief op de website zetten (deadline Proef)', status: 'open' },
  { id: 3, datum: V, positie: 3, bron: 'actie_state', sleutel: 'proef-dicht', titel: 'Bel de collega over het rooster', regel: '3. Bel de collega over het rooster. (Proef, open)', status: 'open' },
  { id: 4, datum: V, positie: 4, bron: 'actie_state', sleutel: 'proef-open', titel: 'Kies een handgreep', regel: '4. Kies een handgreep. (Proef, open)', status: 'open' },
  { id: 5, datum: V, positie: 5, bron: 'actie_state', sleutel: 'proef-kaart', titel: 'Mail werkend maken op de pc', regel: '5. Mail werkend maken op de pc (Proef)', status: 'open' },
  { id: 6, datum: V, positie: 6, bron: 'actie_state', sleutel: 'proef-dicht', titel: 'Al getikt', regel: '6. Al getikt', status: 'afgehandeld', keuze: 'gedaan' },
  { id: 7, datum: '2020-01-01', positie: 1, bron: 'actie_state', sleutel: 'proef-dicht', titel: 'Oude dag', regel: '1. Oude dag', status: 'open' },
  { id: 8, datum: V, positie: 8, bron: 'todoist', sleutel: 'abc', titel: 'Todoist-taak', regel: '8. Todoist-taak', status: 'open' },
  { id: 9, datum: V, positie: 9, bron: 'actie_state', sleutel: 'proef-weg', titel: 'Rij bestaat niet', regel: '9. Rij bestaat niet', status: 'open' },
]; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lijst-dicht-'));
process.env.WK_STAAT = path.join(tmp, 'staat.json');
fs.writeFileSync(process.env.WK_STAAT, JSON.stringify({ ingangen: { 'actie|proef-kaart': { status: 'kaart', kaart: 'wk-actie-x' }, 'actie|proef-open': { status: 'wacht', kaart: 'wk-actie-y' } } }));

function maak(o) {
  o = o || {};
  const uit = { patch: [], actie: [], keuze: [], audit: [], fout: [] };
  const rijen = o.rijen || RIJEN(), jobs = o.jobs || {};
  const S = { podMap: ROOT, require: require, SERVER_ECHT: false,
    VV: function () { return { lees: function () { if (o.regFout) throw new Error('weg'); return REG; } }; }, dlRegister: function () { return 'x'; },
    dlDroog: async function () { return { items: [{ sleutel: sl('b'), bron: { regel: 5 } }] }; },
    appN8nRijen: async function (tabel, f) {
      if (tabel === 'portie') return rijen;
      if (o.actieFout) throw new Error('weg');
      const st = { 'proef-dicht': 'afgerond', 'proef-open': 'open', 'proef-kaart': 'gemeld' };
      return f.filters.map(function (x) { return x.value; }).filter(function (v) { return st[v]; }).map(function (v) { return { actie_id: v, status: st[v] }; });
    },
    appN8nZend: async function (m, p, b) { uit.patch.push(b); const id = b.filter.filters[0].value; rijen.forEach(function (r) { if (r.id === id) r.status = b.data.status; }); return o.tikEerder ? [] : [{ id: id }]; },
    appStaat: { vandaag: { data: 1 } }, appYmd: ymd, fs: fs, logError: function (w, e) { uit.fout.push(w + ' ' + e.message); }, rolPrimair: function () { return o.rol !== false; },
    schrijfLog: function () {}, jobs: jobs, APP_PORTIE_TABEL: 'portie', APP_PORTIE_LEES: 400, DL_LIJSTJE: DL, nu: function () { return ''; },
    appVjPunten: async function () { return o.kaarten || [{ id: 7, sleutel: 'wk-actie-x', status: 'open', soort: 'doen', titel: 'Werkt de mail op de pc inmiddels?' },
      { id: 8, sleutel: 'b', status: 'open', soort: 'besluit', titel: 'Mag dit gebouwd worden?' }]; },
    appVjZichtbaar: function () { return o.zicht !== false; }, telDoenKaart: function (p) { return p.soort === 'doen' && p.status === 'open' ? { id: p.id, gevoelig: !!p.reden, reden: p.reden || null } : null; },
    appNuVerzamel: async function () { return { alle: o.nu || [] }; }, claudeWarm: o.warm,
    appLogLees: async function () { return o.log || []; }, doorgeefEigenTekst: function (x) { return x && (x.soort === 'bericht' || x.soort === 'tel' || x.soort === 'anders') ? x.tekst : null; },
    appActieRoute: 'actie', appVoorJouKeuze: 'keuze', appAudit: function (x) { uit.audit.push(x); },
    telViaApp: async function (r, a) { uit[r].push(a[2]); return { status: 200, j: { ok: true, uitkomst: 'ok' }, reden: '' }; },
  };
  return { d: require('../server-delen/lijst-dicht.js')(S), uit: uit, S: S };
}
const ids = function (l) { return l.map(function (u) { return u.rij.id; }).sort(); };

test('bron dicht = regel weg; open, onbekend, oud, getikt en Todoist blijven', async function () {
  const m = maak();
  assert.deepStrictEqual(ids(await m.d.lijstDichteRegels(RIJEN(), V)), [1, 3, 5]);   // 2: zelfde titel, andere datum afgehandeld en zelf nog in Actueel
  const r = await m.d.lijstDichtRonde();
  assert.strictEqual(r.weg, 3);
  assert.ok(m.uit.patch.every(function (p) { return p.data.status === 'verbruikt' && p.filter.filters[1].value === 'open'; }));
  assert.strictEqual(m.S.appStaat.vandaag.data, null);
  assert.strictEqual((await m.d.lijstDichtRonde()).weg, 0, 'tweede ronde doet niets');
});
test('leesfout = de regel blijft; onzichtbare kaart telt niet; reservekant schrijft niet', async function () {
  assert.deepStrictEqual(ids(await maak({ regFout: true }).d.lijstDichteRegels(RIJEN(), V)), [3, 5]);
  assert.deepStrictEqual(ids(await maak({ actieFout: true }).d.lijstDichteRegels(RIJEN(), V)), [1, 5]);
  assert.deepStrictEqual(ids(await maak({ zicht: false }).d.lijstDichteRegels(RIJEN(), V)), [1, 3]);
  assert.strictEqual(await maak({ rol: false }).d.lijstDichtStil('x'), null);
});
test('wv5300: deadline die ook als herinneringskaart open staat gaat uit het lijstje; dichte, onzichtbare of andere kaart niet', async function () {
  const hk = function (c, x) { return Object.assign({ id: 11, sleutel: 'herinnering-dl-' + c.repeat(16), status: 'open', soort: 'doen', titel: 'Tarief op de website zetten — uiterlijk 31-12' }, x || {}); };
  const van = async function (k, o) { return ids(await maak(Object.assign({ kaarten: [k] }, o || {})).d.lijstDichteRegels(RIJEN(), V)); };
  assert.deepStrictEqual(await van(hk('b')), [1, 2, 3]);
  assert.deepStrictEqual(await van(hk('b', { status: 'later' })), [1, 3]);
  assert.deepStrictEqual(await van(hk('b'), { zicht: false }), [1, 3]);
  assert.deepStrictEqual(await van(hk('c')), [1, 3]);
  assert.deepStrictEqual(await van(hk('a')), [1, 3], 'al dicht: één keer');
});
const J = function (x) { return { beurt1: Object.assign({ status: 'running', app: { kanaal: 'hoofd', soort: 'bericht', apparaat: 'app1', tekst: '3) Collega: Kim handelt dit af\n4) laat los' } }, x || {}) }; };
const vraag = function (x) { return Object.assign({ sleutel: 'a:' + V + ':3', punt: 'Bel de collega', citaat: 'Kim handelt dit af', beurt: 'beurt1' }, x || {}); };
test('nu-af: via de gewone knop, met Davids woorden', async function () {
  const m = maak({ jobs: J() });
  const u = await m.d.nuAfSmal(vraag());
  assert.strictEqual(u.status, 200); assert.deepStrictEqual(m.uit.actie, [{ datum: V, positie: 3, keuze: 'gedaan' }]);
  assert.strictEqual(m.uit.audit.length, 1);
  await m.d.nuAfSmal(vraag({ sleutel: 'a:' + V + ':4', punt: 'Kies een handgreep', citaat: 'laat los', hoe: 'hoeft_niet' }));
  assert.strictEqual(m.uit.actie[1].keuze, 'laten_vallen');
  const k = await m.d.nuAfSmal(vraag({ sleutel: 'k:7', punt: 'Werkt de mail', citaat: 'laat los', hoe: 'hoeft_niet' }));
  assert.strictEqual(k.status, 200); assert.deepStrictEqual(m.uit.keuze, [{ id: 7, keuze: 'vervallen', van: 'open' }]);
  const g = maak({ jobs: J(), log: [{ soort: 'bericht', tekst: 'die handgreep is al besteld', getypt: new Date(Date.now() - 3600e3).toISOString() }, { soort: 'bericht', tekst: 'oud bericht van gisteren', getypt: new Date(Date.now() - 90 * 3600e3).toISOString() }, { soort: 'socev', tekst: 'tekst van Socev', t: new Date().toISOString() }] });
  assert.strictEqual((await g.d.nuAfSmal(vraag({ citaat: 'handgreep is al besteld' }))).status, 200);
  assert.strictEqual((await g.d.nuAfSmal(vraag({ citaat: 'oud bericht van gisteren' }))).status, 409);
  assert.strictEqual((await g.d.nuAfSmal(vraag({ citaat: 'tekst van Socev' }))).status, 409);
});
test('nu-af weigert: geen beurt van David, verzonnen citaat, ander punt, besluit, rommel', async function () {
  const st = async function (jobs, x) { const m = maak({ jobs: jobs }); const u = await m.d.nuAfSmal(vraag(x)); assert.strictEqual(m.uit.actie.length + m.uit.keuze.length, 0); return u.status; };
  assert.strictEqual(await st({}), 403);
  assert.strictEqual(await st(J({ status: 'done' })), 403);
  assert.strictEqual(await st(J({ agent: true })), 403);
  assert.strictEqual(await st(J({ app: { kanaal: 'hoofd', soort: 'knop', tekst: 'Kim handelt dit af' } })), 403);
  assert.strictEqual(await st(J({ app: { kanaal: 'machinekamer', soort: 'bericht', tekst: 'Kim handelt dit af' } })), 403);
  assert.strictEqual(await st(J(), { citaat: 'dit zei hij nooit' }), 409);
  assert.strictEqual(await st(J(), { punt: 'Kies een handgreep' }), 409);
  assert.strictEqual(await st(J(), { sleutel: 'k:8', punt: 'Mag dit gebouwd' }), 409);
  assert.strictEqual(await st(J(), { sleutel: 'a:' + V + ':99' }), 404);
  assert.strictEqual(await st(J(), { sleutel: '../x' }), 400);
  assert.strictEqual(await st(J(), { hoe: 'constructor' }), 400);
});
test('nu-af: "nog niet" in dezelfde zin en geld zonder naam (Codex MOET 1 en 3)', async function () {
  const rijen = RIJEN().concat([{ id: 20, datum: V, positie: 20, bron: 'actie_state', sleutel: 'proef-geld', titel: 'Betaal de Kantoorwinkel-factuur', regel: '20. Betaal de Kantoorwinkel-factuur', status: 'open' }]);
  const st = async function (tekst, x) { const m = maak({ rijen: rijen, jobs: J({ app: { kanaal: 'hoofd', soort: 'bericht', tekst: tekst } }) }); return (await m.d.nuAfSmal(vraag(x))).status; };
  assert.strictEqual(await st('Ik heb hem nog niet gebeld', { citaat: 'gebeld' }), 409);
  assert.strictEqual(await st('Ik heb hem nog niet gebeld, laat maar', { citaat: 'laat maar', hoe: 'hoeft_niet' }), 200);
  assert.strictEqual(await st('Mail doe ik morgen. De collega is gebeld', { citaat: 'is gebeld' }), 200);
  const g = { sleutel: 'a:' + V + ':20', punt: 'Betaal de Kantoor' };
  assert.strictEqual(await st('dat is al betaald', Object.assign({ citaat: 'al betaald' }, g)), 409);
  assert.strictEqual(await st('kantoorwinkel is al betaald', Object.assign({ citaat: 'al betaald' }, g)), 200);
});
test('wv5329: een gewone herinnering met een woord als versturen mag; met een klus, register, sleutel of voorwaarde niet', async function () {
  const st = async function (x, tekst) { const p = Object.assign({ id: 30, status: 'open', soort: 'doen', titel: 'Papier vanavond aan de straat', reden: 'versturen', herkomst: { module: 'kalender' } }, x);
    const m = maak({ kaarten: [p], jobs: J({ app: { kanaal: 'hoofd', soort: 'bericht', tekst: tekst || 'de papierbak heb ik aan de weg gezet' } }) });
    const u = await m.d.nuAfSmal({ sleutel: 'k:30', punt: 'Papier vanavond', citaat: tekst ? 'is betaald' : 'aan de weg gezet', beurt: 'beurt1' }); return [u.status, m.uit.keuze.map(function (k) { return k.van; }).join()]; };
  assert.deepStrictEqual(await st({}), [200, 'open']);
  assert.deepStrictEqual(await st({ status: 'later' }), [200, 'later']);
  for (const x of [{ herkomst: { wv: [1] } }, { herkomst: { register: 'x' } }, { herkomst: { grondwet: true } }, { herkomst: { handeling: 'versturen' } }, { voorwaarde: { veld: 'sleutel' } }, { doel: 'x' }, { reden: 'sleutels' }, { reden: 'grondwet' }, { reden: 'onleesbaar' }, { soort: 'besluit' }]) assert.deepStrictEqual(await st(x), [409, ''], JSON.stringify(x));
  assert.deepStrictEqual(await st({ herkomst: { wv: [1] }, reden: null }), [200, 'open'], 'niet gevoelig met klus: zoals voorheen');
});
test('wv5329: woorden uit een autogesprek tellen als citaat, die van Socev niet', async function () {
  const log = [{ soort: 'tel', tekst: '[AUTO] Gesprek in de auto, 1 minuut', t: new Date().toISOString(), snel: { soort: 'gesprek', laag: 'partner' }, antwoord: '**Jij:** De collega heb ik gebeld.\n\n**Socev:** Dan is het rooster rond.\n\n**Van je lijst gehaald:** Iets anders' }];
  const st = async function (c) { return (await maak({ jobs: J(), log: log }).d.nuAfSmal(vraag({ citaat: c }))).status; };
  assert.strictEqual(await st('heb ik gebeld'), 200); assert.strictEqual(await st('het rooster rond'), 409); assert.strictEqual(await st('iets anders'), 409);
});
test('wv5329: na het autogesprek: alleen wat hij zelf zei gaat eraf', async function () {
  const nu = [{ sleutel: 'a:' + V + ':3', bron: 'actie', titel: 'Bel de collega over het rooster' }, { sleutel: 'a:' + V + ':4', bron: 'actie', titel: 'Kies een handgreep' }, { sleutel: 'k:8', bron: 'kaart', vraag: true, titel: 'Mag dit gebouwd worden?' }, { sleutel: 'k:7', bron: 'kaart', titel: 'Werkt de mail op de pc inmiddels?' }];
  const R = [{ wie: 'David', t: 'De collega heb ik' }, { wie: 'David', t: 'gisteren gebeld.' }, { wie: 'Socev', t: 'En de handgreep is besteld?' }, { wie: 'David', t: 'De handgreep kies ik nog niet.' }];
  const doe = async function (tekst, x) { const g = { stop: 0 }; const m = maak(Object.assign({ nu: nu, warm: async function () { return { zeg: async function (v) { g.vraag = v; return { ok: tekst !== null, tekst: tekst || '', fout: 'stuk' }; }, stop: function () { g.stop++; } }; } }, x || {})); g.uit = await m.d.afstreepGesprek(R, 'app1'); g.m = m; return g; };
  const a = await doe('Hier: [{"nr":1,"hoe":"gedaan","citaat":"De collega heb ik gisteren gebeld"},{"nr":2,"hoe":"gedaan","citaat":"handgreep is besteld"},{"nr":2,"hoe":"gedaan","citaat":"De handgreep kies ik"},{"nr":99,"hoe":"gedaan","citaat":"x"}]');
  assert.deepStrictEqual(a.uit, ['Bel de collega over het rooster']); assert.deepStrictEqual(a.m.uit.actie, [{ datum: V, positie: 3, keuze: 'gedaan' }]); assert.strictEqual(a.stop, 1);
  assert.ok(!/gebouwd worden/.test(a.vraag) && /David: De collega heb ik gisteren gebeld\./.test(a.vraag)); assert.match(a.m.uit.audit[0].reden, /na het gesprek in de auto/);
  for (const t of [null, 'geen json', '[kapot', '[]', '[{"nr":"1"}]', '{"nr":1}']) { const b = await doe(t); assert.deepStrictEqual(b.uit, []); assert.strictEqual(b.m.uit.actie.length, 0); assert.strictEqual(b.stop, 1); }
  assert.strictEqual((await doe('[]', { nu: [] })).vraag, undefined); assert.strictEqual((await doe('[]', { rol: false })).vraag, undefined);
});
// wv5330: de actiepunten van het ochtendbericht (verzonnen)
const BP = require(path.join(ROOT, 'briefing-punten.js'));
const metBrief = function (o) {
  const m = maak(o), stand = Object.assign({}, o.stand), P1 = 'p' + 'a'.repeat(12), P2 = 'p' + 'b'.repeat(12);
  m.zet = []; m.P1 = P1; m.P2 = P2; m.stand = stand;
  m.S.BP = BP;
  m.S.appBriefingActiePunten = async function () { return { dag: V, t: new Date(Date.now() - 3600e3).toISOString(), punten: [
    { id: P1, titel: 'Beslis of jullie bij Nepzeker blijven (€ 211,40 per maand)', rubriek: 'Vandaag' }, { id: P2, titel: 'Vraag je oom hoe het met de nepkat gaat', rubriek: 'Vandaag' }]
    .map(function (p) { return Object.assign({ stand: stand[p.id] || null, punt: { id: p.id } }, p); }) }; };
  m.S.appBriefingPuntRoute = 'brief'; m.uit.brief = [];
  m.S.appBriefingPuntZet = async function (dag, punt, st, vanzelf) { m.zet.push([punt.id, st, vanzelf]); stand[punt.id] = st; return {}; };
  m.S.appNuVerzamel = async function () { return { alle: [{ sleutel: 'a:' + V + ':30', titel: 'Vraag oom naar de nepkat', af: false }], briefing: [] }; };
  return m;
};
test('wv5330: nu-af op een briefingpunt, met Davids woorden; de machinekamer alleen op een briefingpunt', async function () {
  const T = { app: { kanaal: 'hoofd', soort: 'bericht', tekst: 'Mijn oom gesproken, met de nepkat gaat het goed' } };
  const m = metBrief({ jobs: J(T) }), v = { sleutel: m.P2, punt: 'Vraag je oom', citaat: 'oom gesproken', beurt: 'beurt1' };
  const u = await m.d.nuAfSmal(v);
  assert.strictEqual(u.status, 200); assert.deepStrictEqual(m.uit.brief, [{ dag: V, id: m.P2, stand: 'gedaan' }]);
  assert.deepStrictEqual(u.j.lijkt_ook, [{ sleutel: 'a:' + V + ':30', titel: 'Vraag oom naar de nepkat' }]);
  assert.strictEqual((await m.d.nuAfSmal(Object.assign({}, v, { punt: 'Beslis of jullie' }))).status, 409);
  assert.strictEqual((await m.d.nuAfSmal(Object.assign({}, v, { sleutel: 'p' + 'c'.repeat(12) }))).status, 404);
  assert.strictEqual((await m.d.nuAfSmal(Object.assign({}, v, { citaat: 'niet gezegd' }))).status, 409);
  m.stand[m.P2] = 'gedaan';
  assert.strictEqual((await m.d.nuAfSmal(v)).j.uitkomst, 'al_af');
  const k = metBrief({ log: [{ soort: 'bericht', tekst: 'oom gesproken', getypt: new Date().toISOString() }] }), z = Object.assign({}, v, { beurt: '' });
  assert.strictEqual((await k.d.nuAfSmal(z)).status, 403, 'zonder beurt niet voor Socev');
  assert.strictEqual((await k.d.nuAfSmal(z, true)).status, 200);
  assert.strictEqual((await k.d.nuAfSmal(vraag({ beurt: '', citaat: 'oom gesproken' }), true)).status, 403, 'mk niet op het lijstje');
  assert.strictEqual((await k.d.nuAfSmal(Object.assign({}, z, { citaat: 'verzonnen woorden' }), true)).status, 409);
});
test('wv5330: een afgehandelde lijstregel sluit het gelijke briefingpunt, na de Terug-tijd en alleen van na het bericht', async function () {
  const rij = function (min, x) { return Object.assign({ id: 30, datum: '2020-01-01', positie: 2, bron: 'deadline', sleutel: sl('e'), titel: 'Premiebrief', regel: '2. Premiebrief (Nepzeker, 16-11): € 211,40 per maand (deadline Privé)', status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(Date.now() - min * 60e3).toISOString() }, x || {}); };
  const ronde = async function (r, o) { const m = metBrief(Object.assign({ rijen: [r] }, o || {})); await m.d.lijstDichtRonde(); assert.deepStrictEqual(m.uit.fout, []); return m; };
  const g = await ronde(rij(10));
  assert.deepStrictEqual(g.zet, [[g.P1, 'gedaan', true]]);
  assert.strictEqual((await ronde(rij(1))).zet.length, 0, 'Terug kan nog');
  assert.strictEqual((await ronde(rij(90))).zet.length, 0, 'van vóór het ochtendbericht');
  assert.strictEqual((await ronde(rij(10, { keuze: 'later' }))).zet.length, 0);
  const dicht = rij(0, { datum: V, sleutel: sl('a'), hard: '2099-12-31', titel: 'Polissen voor volgend jaar nakijken', status: 'open', keuze: null, getikt_op: null });
  assert.deepStrictEqual((await ronde(dicht)).zet.length, 1, 'register dicht');
  assert.strictEqual((await ronde(Object.assign({}, dicht, { status: 'open' }), { tikEerder: true })).zet.length, 0, 'zijn tik was eerder');
  assert.strictEqual((await ronde(rij(10), { stand: { ['p' + 'a'.repeat(12)]: 'later' } })).zet.length, 0, 'eigen tik van David gaat voor');
});
test('bedrading in server.js, smalActie en na de beurt', function () {
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), sm = fs.readFileSync(path.join(ROOT, 'server-delen/smal-state-smal-sync.js'), 'utf8');
  assert.ok(/'nu-af': 60/.test(srv) && !/SMAL_ALLEEN_PAS = new Set\([^)]*'nu-af'/.test(srv) && /get nuAfSmal\(\) \{ return nuAfSmal; \}/.test(srv));
  assert.ok(/S\.nuAfSmal\(d, !!\(wie && wie\.mk\)\)/.test(sm) && !/citaat|punt/.test(sm.slice(sm.indexOf("' nu-af '"), sm.indexOf("if (actie === 'te-lezen')"))));
  assert.ok(/lijstDichtStil\('beurt'\)/.test(fs.readFileSync(path.join(ROOT, 'server-delen/gesprek-fase3.js'), 'utf8')));
});
