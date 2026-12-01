'use strict';
// wv4486: nieuwe Promedico-exportvorm met de kolommen Vergoed en Actief (tussen Soort en Tarief), op VERZONNEN exports (test/pma-maak.js).
// Toetst: oude vorm leest precies zoals voorheen (zelfde regels, sleutels en samenvatting); nieuwe vorm met én zonder patientnummer; Actief = nee
// telt nergens mee (ook geen inschrijfgeld) maar staat als niet_actief in de samenvatting; Vergoed staat in regel.vergoed (NULL bij de oude vorm);
// foute waarden geweigerd; oude export eerst en dan dezelfde periode in de nieuwe vorm = geen dubbele regels; kolommen op naam.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../pma.js');
const M = require('./pma-maak.js');

const FIN = { TG: { 2026: 40.2 } };
function nieuw() {
  const map = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pma-va-')), 'pma');
  return { m: P.maak({ map, finPatienten: () => FIN }), map };
}
const post = (m, wat, body) => m.app({ methode: 'POST', pad: '/app/pma/' + wat, body });
function controleer(m, e) { return post(m, 'controleer', { naam: 'x.zip', zip: M.maakExport(e).toString('base64') }); }
function inlees(m, e) {
  const c = controleer(m, e);
  assert.strictEqual(c.status, 200, JSON.stringify(c.body));
  const i = post(m, 'inlees', { sha: c.body.sha });
  assert.strictEqual(i.status, 200, JSON.stringify(i.body));
  return c.body.samenvatting;
}
function db(map, sql, ...p) {
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(path.join(map, 'pma.sqlite'), { readOnly: true });
  try { return d.prepare(sql).all(...p).map((r) => Object.assign({}, r)); } finally { d.close(); }
}
const REGELS = (map) => db(map, 'SELECT sleutel, dag, patient, code, omschrijving, type, reg_agb, registreerder, tarief_cent, factuurdatum, volgnr, voorlopig FROM regel ORDER BY sleutel');
const INSCHRIJF = (map) => db(map, 'SELECT peildatum, patient, code, tarief_cent, registreerder, volgnr FROM inschrijf ORDER BY peildatum, patient, code, volgnr');
const zonder = (e) => Object.assign({}, e, { zonderPnr: true });
const va = (e) => Object.assign({}, e, { va: true });

test('oude vorm en nieuwe vorm (alles actief) geven precies dezelfde regels, inschrijving en samenvatting; met en zonder patientnummer', () => {
  for (const vorm of [(e) => e, zonder]) {
    const a = nieuw(), b = nieuw();
    const sa = inlees(a.m, vorm(M.exportA()));
    fs.mkdirSync(b.map, { recursive: true, mode: 0o700 });   // zelfde pseudoniemsleutel, anders verschillen patiënt en sleutel per map
    if (fs.existsSync(path.join(a.map, 'sleutel'))) { fs.copyFileSync(path.join(a.map, 'sleutel'), path.join(b.map, 'sleutel')); fs.chmodSync(path.join(b.map, 'sleutel'), 0o600); }
    const sb = inlees(b.m, va(vorm(M.exportA())));
    assert.deepStrictEqual(REGELS(b.map), REGELS(a.map));
    assert.deepStrictEqual(INSCHRIJF(b.map), INSCHRIJF(a.map));
    assert.ok(!('niet_actief' in sa.regels) && !('niet_vergoed' in sa.regels), 'oude samenvatting blijft zonder de nieuwe velden');
    const { niet_actief, niet_vergoed, ...rest } = sb.regels;
    assert.deepStrictEqual(Object.assign({}, sb, { regels: rest }), sa);
    assert.strictEqual(niet_actief, 0);
    assert.strictEqual(niet_vergoed, 2);   // de twee regels van type O in exportA
    // vergoed: NULL bij de oude vorm, 0 bij type O en 1 bij type V in de nieuwe vorm
    assert.deepStrictEqual(db(a.map, 'SELECT DISTINCT vergoed FROM regel'), [{ vergoed: null }]);
    assert.deepStrictEqual(db(b.map, 'SELECT type, vergoed, COUNT(*) AS n FROM regel GROUP BY type, vergoed ORDER BY type').map((r) => [r.type, r.vergoed]), [['O', 0], ['V', 1]]);
  }
});

test('Actief = nee telt nergens mee (verrichting en inschrijfgeld), staat als niet_actief in de samenvatting', () => {
  const e = va(zonder(M.exportA()));
  let v = 0, i = 0;
  e.regels = e.regels.map((r) => {
    if (r.type === 'V' && v < 3) { v++; return Object.assign({}, r, { actief: 'nee' }); }
    if (r.type === 'I' && i < 2) { i++; return Object.assign({}, r, { actief: 'nee' }); }
    return r;
  });
  const vol = nieuw(), deel = nieuw();
  inlees(vol.m, va(zonder(M.exportA())));
  const s = inlees(deel.m, e);
  assert.strictEqual(s.regels.niet_actief, 5);
  assert.strictEqual(db(deel.map, 'SELECT COUNT(*) AS n FROM regel')[0].n, db(vol.map, 'SELECT COUNT(*) AS n FROM regel')[0].n - 3);
  assert.strictEqual(db(deel.map, 'SELECT COUNT(*) AS n FROM inschrijf')[0].n, db(vol.map, 'SELECT COUNT(*) AS n FROM inschrijf')[0].n - 2);
  assert.strictEqual(s.regels.verrichting + 3, inlees(nieuw().m, va(zonder(M.exportA()))).regels.verrichting);
});

test('Vergoed = nee bij type V blijft een verrichting (vergoed 0); foute waarden en een kolom te weinig worden geweigerd', () => {
  const e = va(zonder(M.exportA()));
  const idx = e.regels.findIndex((r) => r.type === 'V');
  e.regels = e.regels.map((r, j) => (j === idx ? Object.assign({}, r, { vergoed: 'nee' }) : r));
  const t = nieuw();
  const s = inlees(t.m, e);
  assert.strictEqual(s.regels.niet_vergoed, 3);
  assert.strictEqual(db(t.map, "SELECT COUNT(*) AS n FROM regel WHERE type = 'V' AND vergoed = 0")[0].n, 1);
  for (const fout of [{ vergoed: 'Ja' }, { actief: 'misschien' }, { vergoed: ' ' }, { actief: 'constructor' }, { vergoed: '__proto__' }, { actief: 'toString' }]) {
    const x = va(zonder(M.exportA()));
    x.regels = x.regels.map((r, j) => (j === idx ? Object.assign({}, r, fout) : r));
    const c = controleer(nieuw().m, x);
    assert.strictEqual(c.status, 400, JSON.stringify(c.body));
    assert.match(c.body.fout || JSON.stringify(c.body), /Vergoed of Actief is niet ja of nee/);
  }
  // alleen Vergoed zonder Actief = onbekende kop
  const k = va(zonder(M.exportA())); k.kop = M.KOP_ZONDER.replace(';Soort;', ';Soort;Vergoed;');
  const c = controleer(nieuw().m, k);
  assert.strictEqual(c.status, 400);
  assert.match(JSON.stringify(c.body), /niet de bekende kolommen/);
});

test('eerst de oude vorm, daarna dezelfde periode in de nieuwe vorm: geen dubbele regels, dagen gelijk, vergoed bijgewerkt', () => {
  const t = nieuw();
  inlees(t.m, zonder(M.exportA()));
  const voor = REGELS(t.map), voorI = INSCHRIJF(t.map);
  const n = Object.assign(va(zonder(M.exportA())), { exportdatum: '2026-02-04' });
  const s = inlees(t.m, n);
  assert.strictEqual(s.dagen.wijzigt, 0);
  assert.strictEqual(s.dagen.nieuw, 0);
  assert.deepStrictEqual(REGELS(t.map).map(({ sleutel, ...r }) => r).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1),
    voor.map(({ sleutel, ...r }) => r).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  assert.deepStrictEqual(INSCHRIJF(t.map), voorI);
  assert.deepStrictEqual(db(t.map, 'SELECT COUNT(*) AS n FROM regel WHERE vergoed IS NULL')[0].n, 0);
  // GET werkt en telt niet dubbel
  const o = t.m.app({ methode: 'GET', pad: '/app/pma' });
  assert.strictEqual(o.status, 200);
});

test('herbouw leest de nieuwe vorm uit de bron opnieuw met dezelfde uitkomst', () => {
  const t = nieuw();
  const e = va(zonder(M.exportA()));
  e.regels = e.regels.map((r, j) => (j === 50 ? Object.assign({}, r, { actief: 'nee' }) : r));
  inlees(t.m, e);
  const voor = REGELS(t.map), vg = db(t.map, 'SELECT sleutel, vergoed FROM regel ORDER BY sleutel');
  t.m.herbouw('TG');
  assert.deepStrictEqual(REGELS(t.map), voor);
  assert.deepStrictEqual(db(t.map, 'SELECT sleutel, vergoed FROM regel ORDER BY sleutel'), vg);
});

// wv4487: Tolgaarde-export (1-12-2026) zet Vergoed en Actief achteraan; zelfde uitkomst als de vorm met de kolommen tussen Soort en Tarief.
test('Vergoed en Actief achteraan geven dezelfde regels en samenvatting als tussen Soort en Tarief; dubbel of half = geweigerd', () => {
  for (const vorm of [(e) => e, zonder]) {
    const a = nieuw(), b = nieuw();
    const sa = inlees(a.m, va(vorm(M.exportA())));
    fs.mkdirSync(b.map, { recursive: true, mode: 0o700 });
    if (fs.existsSync(path.join(a.map, 'sleutel'))) { fs.copyFileSync(path.join(a.map, 'sleutel'), path.join(b.map, 'sleutel')); fs.chmodSync(path.join(b.map, 'sleutel'), 0o600); }
    const sb = inlees(b.m, Object.assign(va(vorm(M.exportA())), { vaAchter: true }));
    assert.deepStrictEqual(REGELS(b.map), REGELS(a.map));
    assert.deepStrictEqual(INSCHRIJF(b.map), INSCHRIJF(a.map));
    assert.deepStrictEqual(sb, sa);
  }
  const m = nieuw().m;
  const basis = 'id;Verrichting;Omschrijving;Type;Registreerder AGB;Registreerder;Soort;Tarief;Boekingsdatum;Factuurdatum';
  for (const kop of [basis + ';Vergoed', basis + ';Vergoed;Vergoed;Actief', 'id;Omschrijving;Verrichting;Type;Registreerder AGB;Registreerder;Soort;Tarief;Boekingsdatum;Factuurdatum;Vergoed;Actief']) {
    const c = controleer(m, Object.assign(zonder(M.exportA()), { kop }));
    assert.strictEqual(c.status, 400, kop);
  }
});
