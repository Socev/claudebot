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
    appN8nZend: async function (m, p, b) { uit.patch.push(b); const id = b.filter.filters[0].value; rijen.forEach(function (r) { if (r.id === id) r.status = b.data.status; }); return []; },
    appStaat: { vandaag: { data: 1 } }, appYmd: ymd, fs: fs, logError: function (w, e) { uit.fout.push(w + ' ' + e.message); }, rolPrimair: function () { return o.rol !== false; },
    schrijfLog: function () {}, jobs: jobs, APP_PORTIE_TABEL: 'portie', APP_PORTIE_LEES: 400, DL_LIJSTJE: DL, nu: function () { return ''; },
    appVjPunten: async function () { return o.kaarten || [{ id: 7, sleutel: 'wk-actie-x', status: 'open', soort: 'doen', titel: 'Werkt de mail op de pc inmiddels?' },
      { id: 8, sleutel: 'b', status: 'open', soort: 'besluit', titel: 'Mag dit gebouwd worden?' }]; },
    appVjZichtbaar: function () { return o.zicht !== false; }, telDoenKaart: function (p) { return p.soort === 'doen' ? { id: p.id, gevoelig: p.id === 9 } : null; },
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
test('bedrading in server.js, smalActie en na de beurt', function () {
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), sm = fs.readFileSync(path.join(ROOT, 'server-delen/smal-state-smal-sync.js'), 'utf8');
  assert.ok(/'nu-af': 60/.test(srv) && !/SMAL_ALLEEN_PAS = new Set\([^)]*'nu-af'/.test(srv) && /get nuAfSmal\(\) \{ return nuAfSmal; \}/.test(srv));
  assert.ok(/S\.nuAfSmal\(d\)/.test(sm) && !/citaat|punt/.test(sm.slice(sm.indexOf("' nu-af '"), sm.indexOf("if (actie === 'te-lezen')"))));
  assert.ok(/lijstDichtStil\('beurt'\)/.test(fs.readFileSync(path.join(ROOT, 'server-delen/gesprek-fase3.js'), 'utf8')));
});
