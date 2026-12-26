'use strict';
// Toetsen van MemoryLane (wv2114): register, vault-pagina's, wanneer, titels, log, toonmodus, verteller, koppelen. wv4115: de oude deellinks
// (D1 deel, wachtwoord, versleutelde inbox) en Plaatje maken zijn weg; wat bezoekers zien toetst memorylane-publiek.test.js. ALLEEN VERZONNEN TEKST.
// Aanroep: bash test/memorylane-delen.sh
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const I = require(path.join(ROOT, 'intake-ingang.js'));
const H = require(path.join(ROOT, 'herinneringen.js'));
const M = require(path.join(ROOT, 'memorylane-delen.js'));
const VV = require(path.join(ROOT, 'vault-veilig.js'));
const P = require(path.join(ROOT, 'intake', 'patientpoort.js'));
const V = require(path.join(ROOT, 'herinneringen-verhaal.js'));


const VERHAAL = '[00:00] Op de camping in Proefdorp regende het drie dagen.\n\n[01:00] (stilte)\n\n[02:00] Toen de zon terugkwam, fietsten we naar het meer.\n';
const WERK = 'Betreft: mw. P. Proefpersoon, geb. 03-04-1961. Bovengenoemde patiënt is bekend met hypertensie; diagnose ijzergebreksanemie, medicatie ferrofumaraat 200 mg, labuitslag Hb 6,4 mmol/l.';
const NEP_GEHEIM = 'nepgeheim-0123456789abcdef';

// wv2180: nep-verhaalmodule (zelfde vorm als herinneringen-verhaal.js samengesteld); staat.verhalen[rid] = { titel, alineas, datum_* }
function nepVerhaal(staat) {
  return { voorstellen: () => staat.voorstellen || [], besluit: (id, k) => { (staat.besluiten = staat.besluiten || []).push([id, k]); return { status: 200, body: { ok: true, keuze: k } }; },
    samengesteld: (rid, cs) => {
    const v = staat.verhalen[rid];
    if (!v) return { stand: null, versie: null, delen: [], niet_gelukt: [] };
    return { stand: 'klaar', versie: 2, niet_gelukt: [], delen: [{ herinnering_id: 'hr_0000000000000001', titel: V.pasCorrectiesToe(v.titel || '', cs), status: 'concept', eigen: false, t_van: 0,
      datum: v.datum_van || '', datum_precisie: v.datum_precisie || 'onbekend', datum_van: v.datum_van || '', datum_tot: v.datum_tot || '',
      plaats: v.plaats || '', personen: v.personen || [], voorval: v.voorval || null,
      twijfel: v.twijfel ? ['Dit verhaal wijkt meer dan gewoonlijk af van je eigen woorden; lees het even na.'] : [], twijfel_open: !!v.twijfel, letterlijk: false,
      alineas: v.alineas.map((a, i) => ({ tekst: V.pasCorrectiesToe(a, cs), t_van: i * 60, t_tot: i * 60 + 60, twijfel: v.twijfel && i === 0 ? [{ woord: v.twijfel, soort: 'naam' }] : [] })) }] };
  } };
}
function omgeving(extra) {
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-delen-toets-'));
  const idir = path.join(basis, 'intake'), vault = path.join(basis, 'vault'), hdir = path.join(basis, 'herinneringen');
  for (const m of [idir, vault, path.join(vault, '20_Prive/Reizen'), path.join(vault, H.NOTITIE_MAP)]) fs.mkdirSync(m, { recursive: true });
  const klok = { t: Date.parse('2026-10-31T19:00:00Z') };
  const ing = I.maak({ dir: idir, vault, profielenDir: path.join(ROOT, 'intake', 'profielen'), filterPad: path.join(ROOT, 'bisync-filter.txt'),
    primair: () => true, vv: VV, nu: () => klok.t, fout: () => {}, marker: P, nachtgrendel: () => false, vrijeBytes: () => 50 * 1024 ** 3, stuur: () => {} });
  H.maak({ dir: hdir, intake: ing, vault, vv: VV, nu: () => klok.t, fout: () => {}, whisper: async () => '', kanUitschrijven: () => false,
    onderhoudAan: () => false, nachtgrendel: () => false, primair: () => true, kaartZet: async () => ({}), kaartLijst: async () => ({}), box: () => {}, offsiteAan: () => false });
  const staat = { onderhoud: false, verhalen: {} };
  const fouten = [];
  const ml = M.maak(Object.assign({ db: ing._db, vault, vv: VV, dir: hdir, marker: P, geheimen: () => [NEP_GEHEIM],
    categorieen: H.CATEGORIEEN, onderhoudAan: () => staat.onderhoud, nachtgrendel: () => false, nu: () => klok.t, fout: (l, e) => fouten.push(l + ': ' + (e && e.message)),
    reisVandaag: () => '2026-10-31', verhaal: nepVerhaal(staat) }, extra || {}));
  // een opname met notitie zoals herinneringen.js hem achterlaat (verzonnen)
  function opname(id, cat, gevoelig) {
    const rel = path.join(H.NOTITIE_MAP, '2026-10-31_' + id.slice(-6) + '.md');
    fs.writeFileSync(path.join(vault, rel), '---\ntype: bron\nbron_soort: ramble\ngevoelig: prive\n---\n> **Privé — persoonlijke herinnering.** Ingesproken.\n\n# Opname 31-10-2026 10:37\n\n' + VERHAAL);
    ing._db.prepare("INSERT INTO ramble (ramble_id, dag, aangemaakt, laatst, status, opgenomen_op, notitie, categorie, herinnering_gevoelig, proef) VALUES (?, '2026-10-31', ?, ?, 'notitie', ?, ?, ?, ?, 0)")
      .run(id, '2026-10-31T09:37:00Z', '2026-10-31T09:37:00Z', '2026-10-31T09:37:00Z', rel, cat, gevoelig ? 1 : 0);
  }
  function reis(naam, type, periode) {
    fs.writeFileSync(path.join(vault, '20_Prive/Reizen', naam), '---\ntype: ' + type + '\nonderwerp: "' + naam.replace(/\.md$/, '') + '"\nperiode: "' + periode + '"\n---\n\n# Reis\n\nGeboekt bij Reisbureau Verzonnen voor 1234 euro, hotel Nergenshuis.\n');
  }
  return { basis, vault, hdir, ing, ml, staat, klok, fouten, opname, reis,
    hid: (soort, ref) => ing._db.prepare('SELECT hid FROM ml_herinnering WHERE soort = ? AND ref = ?').get(soort, ref).hid,
    sluit: () => { ing.sluit(); fs.rmSync(basis, { recursive: true, force: true }); } };
}
const RA = 'r20261031-0123456789abcdef', RB = 'r20261031-fedcba9876543210', RC = 'r20261031-00000000000000aa';

test('herinneringen: opnames met notitie en voorbije reizen; geplande reis en themapagina niet', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'shizzle', false);
    o.reis('2023 - Proefreis Engeland.md', 'reis', '2023-06-29 – 2023-07-02');
    o.reis('2027 - Geplande Proefreis.md', 'reis', '2027-02-22 – 2027-02-26');
    o.reis('Proefthema.md', 'themapagina', '');
    const l = o.ml.lijst().body;
    assert.deepStrictEqual(l.herinneringen.map((h) => h.soort).sort(), ['opname', 'reis']);
    const r = l.herinneringen.find((h) => h.soort === 'reis');
    assert.strictEqual(r.categorie, 'reizen'); assert.strictEqual(r.gevoelig, false); assert.strictEqual(r.titel, 'Proefreis Engeland 2023', 'wv2180: vaste naamgeving');
    assert.deepStrictEqual(r.zicht, { familie: false, vrienden: false }, 'wv4115: zicht vast uit (alleen voor een oude app-bundel)');
    assert.ok(!('plaatje' in r) && !('blok' in r) && !('niet_deelbaar' in r), 'wv4115: geen velden van de oude deellinks of Plaatje maken meer');
    assert.ok(l.categorieen.some((c) => c.id === 'reizen'), 'categorie Reizen in de vaste lijst');
  } finally { o.sluit(); }
});

test('wv2136 (Tripper): reisKoppeling geeft hid en aantal opgenomen stukken; geplande reis en onbekend pad = null; maakt zelf niets', async () => {
  const o = omgeving();
  try {
    o.reis('2023 - Proefreis Engeland.md', 'reis', '2023-06-29 – 2023-07-02');
    o.reis('2027 - Geplande Proefreis.md', 'reis', '2027-02-22 – 2027-02-26');
    const rel = '20_Prive/Reizen/2023 - Proefreis Engeland.md';
    assert.strictEqual(o.ml.reisKoppeling(rel), null, 'vóór bijwerken bestaat de herinnering nog niet; de koppeling maakt hem niet aan');
    o.ml.lijst();
    const hid = o.hid('reis', rel);
    assert.deepStrictEqual(o.ml.reisKoppeling(rel), { hid, stukken: 0, album: null });
    assert.strictEqual(o.ml.tekst(hid, { tekst: 'Het regende de hele week.' }).status, 200);
    assert.strictEqual(o.ml.reisKoppeling(rel).stukken, 1);
    assert.strictEqual(o.ml.reisKoppeling('20_Prive/Reizen/2027 - Geplande Proefreis.md'), null);
    assert.strictEqual(o.ml.reisKoppeling('../buiten.md'), null);
  } finally { o.sluit(); }
});

test('wv2254 fotoalbum (Google): bron google; Davids aanvulling staat in het verhaal (correctie toegepast)', async () => {
  const o = omgeving();
  try {
    const t = '2026-11-02T10:00:00Z', hg = 'h00000000000000a1', hl = 'h00000000000000a2';
    const ins = o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES (?, 'los', ?, 'gezin', 0, 'actief', ?, ?)");
    ins.run(hg, 'google:0123456789abcdef', t, t);
    ins.run(hl, 'los:proef-zonder-google', t, t);
    const k = (hid) => o.ml.lijst().body.herinneringen.find((h) => h.hid === hid);
    assert.strictEqual(k(hg).bron, 'google'); assert.strictEqual(k(hl).bron, null, 'gewone losse bijdrage blijft bijdrage');
    assert.strictEqual(k(hg).soort, 'los', 'de soort in de db verandert niet (albumcode)');
    assert.strictEqual(o.ml.detail(hg).body.herinnering.verhaal.tekst, null);
    assert.strictEqual(o.ml.tekst(hg, { tekst: 'We liepen de hele dag langs het Proefmeer.' }).status, 200);
    assert.strictEqual(o.ml.tekst(hg, { tekst: 'Proefmeer is Proefplas', soort: 'correctie' }).status, 200);
    assert.strictEqual(o.ml.tekst(hl, { tekst: 'Eigen aanvulling bij een losse bijdrage.' }).status, 200);
    assert.strictEqual(o.ml.detail(hg).body.herinnering.verhaal.tekst, 'We liepen de hele dag langs het Proefplas.', 'aanvulling met correctie toegepast; de correctie zelf niet');
    assert.strictEqual(o.ml.detail(hl).body.herinnering.verhaal.tekst, null, 'bij een gewone losse bijdrage telt Davids aanvulling niet (ongewijzigd)');
  } finally { o.sluit(); }
});

test('onderhoud = wachtrij, daarna de vault; de tik raakt geen D1 meer (wv4115)', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'gezin', false);
    o.ml.lijst();
    o.klok.t += 11 * 60000;
    const u = await o.ml.tik();
    assert.deepStrictEqual(Object.keys(u).filter((x) => /d1|bijdrage/.test(x)), [], 'geen D1-stappen meer in de tik');
    assert.ok(!('links' in o.ml.info()), 'geen deellinks in /health');
    const tabel = (n) => !!o.ing._db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
    for (const n of ['ml_link', 'ml_pub', 'ml_d1', 'ml_blok', 'ml_marker_ok', 'ml_plaatje', 'ml_plaatje_aanvraag']) assert.strictEqual(tabel(n), false, n + ' weg');
    for (const f of ['link', 'zicht', 'tochDelen', 'delenStand', 'fotoDelen', 'toonOpname', 'plaatjeMaken', 'plaatjeVoorstel', 'plaatjeWeg']) assert.strictEqual(o.ml[f], undefined, f + ' weg');
    o.staat.onderhoud = true;
    const ha = o.hid('opname', RA);
    const t = o.ml.tekst(ha, { tekst: 'Een zin tijdens onderhoud.' });
    assert.strictEqual(t.body.vault, false);
    assert.strictEqual(o.ml.detail(ha).body.herinnering.stukken_lijst[0].tekst, 'Een zin tijdens onderhoud.', 'uit de wachtrij');
    o.staat.onderhoud = false;
    await o.ml.tik();
    assert.match(fs.readFileSync(path.join(o.vault, M.MAP, ha + '.md'), 'utf8'), /Een zin tijdens onderhoud\./);
    assert.strictEqual(fs.readdirSync(path.join(o.hdir, 'ml-wacht')).length, 0);
    assert.strictEqual(o.ml.titel(ha, { titel: 'De regenvakantie' }).status, 200);
    assert.strictEqual(o.ml.detail(ha).body.herinnering.titel, 'De regenvakantie');
    assert.strictEqual(o.ml.detail(ha).body.herinnering.stukken_lijst[0].tekst, 'Een zin tijdens onderhoud.', 'blok blijft na titelwijziging');
    assert.deepStrictEqual(o.fouten, []);
  } finally { o.sluit(); }
});

test('schoon: geen blokmerkteken, stuurtekens of te lange tekst', () => {
  assert.strictEqual(M._schoon('a<!-- ml:stuk s0 -->b', 100, true).includes('<!--'), false);
  assert.strictEqual(M._schoon('x'.repeat(5001), 5000, true), null);
  assert.strictEqual(M._schoon('regel\u0007een\ntwee', 100, true), 'regel een\ntwee');
});

test('wv2180 wanneer: David zet jaar, reeks of dag; zijn invoer wint van reis en verhaal; leeg = terug; ongeldig of toekomst = 400', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'familie', false); o.opname(RB, 'gezin', false); o.opname(RC, 'gezin', false);
    o.staat.verhalen[RB] = { titel: 'Regen in Proefdorp', alineas: ['Het regende.'], datum_van: '1995-01-01', datum_tot: '1995-12-31', datum_precisie: 'jaar' };
    o.reis('2022 - Proefstad.md', 'reis', '2022-05-01 – 2022-05-04');
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB), hc = o.hid('opname', RC), hr = o.hid('reis', '20_Prive/Reizen/2022 - Proefstad.md');
    let l = o.ml.lijst().body.herinneringen;
    const k = (h) => l.find((x) => x.hid === h);
    assert.strictEqual(k(hb).wanneer, '1995'); assert.strictEqual(k(hb).wanneer_bron, 'verhaal');
    assert.strictEqual(k(hr).wanneer, '1–4 mei 2022'); assert.strictEqual(k(hr).wanneer_bron, 'reis');
    assert.strictEqual(k(ha).wanneer, 'verteld op 31-10-2026'); assert.strictEqual(k(ha).wanneer_bron, null);
    // volgorde: met datum eerst, nieuwste eerst; zonder datum achteraan
    assert.deepStrictEqual(l.map((x) => x.hid).slice(0, 2), [hr, hb]);
    // David zet een datum
    assert.strictEqual(o.ml.wanneer(ha, { van: '2025-06-11', tot: '2025-06-16' }).status, 200);
    assert.strictEqual(o.ml.wanneer(hr, { van: '2019' }).status, 200, 'ook bij een reis wint David');
    assert.strictEqual(o.ml.wanneer(hc, { van: '1988', tot: '1990' }).status, 200);
    assert.strictEqual(o.ml.wanneer(hb, { van: '1996-07' }).status, 200);
    l = o.ml.lijst().body.herinneringen;
    assert.strictEqual(k(ha).wanneer, '11–16 juni 2025'); assert.strictEqual(k(ha).wanneer_bron, 'david'); assert.deepStrictEqual(k(ha).wanneer_invoer, { van: '2025-06-11', tot: '2025-06-16' });
    assert.strictEqual(k(hr).wanneer, '2019'); assert.strictEqual(k(hc).wanneer, '1988–1990'); assert.strictEqual(k(hb).wanneer, 'juli 1996');
    assert.deepStrictEqual(l.map((x) => x.hid), [ha, hr, hb, hc], 'op tijd, nieuwste eerst');
    const pg = fs.readFileSync(path.join(o.vault, M.MAP, ha + '.md'), 'utf8');
    assert.ok(pg.split('\n').indexOf('wanneer: "2025-06-11/2025-06-16"') >= 0, 'in de frontmatter van de MemoryLane-pagina');
    // ongeldig
    for (const d of [{ van: '95' }, { van: '1995-13' }, { van: '1995-02-30' }, { van: '1995', tot: '1990' }, { van: '2031' }, { van: '1995/1996' }, { van: '2026-12-01' }])
      assert.strictEqual(o.ml.wanneer(hc, d).status, 400, JSON.stringify(d));
    // leeg = weer wat de code afleidt
    assert.strictEqual(o.ml.wanneer(hb, { van: '' }).status, 200);
    l = o.ml.lijst().body.herinneringen;
    assert.strictEqual(k(hb).wanneer, '1995'); assert.ok(fs.readFileSync(path.join(o.vault, M.MAP, hb + '.md'), 'utf8').indexOf('wanneer:') < 0);
    // onderhoud: niets schrijven
    o.staat.onderhoud = true;
    assert.strictEqual(o.ml.wanneer(ha, { van: '2001' }).status, 503);
  } finally { o.sluit(); }
});

test('wv2180 log alleen voor David: detail heeft verhaal + log (transcript, correcties); de toonmodus nooit; correctie "X is Y" letterlijk', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'shizzle', false);
    o.staat.verhalen[RA] = { titel: 'Het potlood uit de Sharky Edwi', alineas: ['Frits pakte een potlood uit zijn Sharky Edwi en prikte in mijn hand.'] };
    o.ml.lijst();
    const ha = o.hid('opname', RA);
    assert.strictEqual(o.ml.tekst(ha, { tekst: 'Edwi is etui', soort: 'correctie' }).status, 200);
    assert.strictEqual(o.ml.tekst(ha, { tekst: 'Het litteken zie je nog steeds.', soort: 'aanvulling' }).status, 200);
    const d = o.ml.detail(ha).body.herinnering;
    assert.strictEqual(d.verhaal.tekst, 'Frits pakte een potlood uit zijn Sharky etui en prikte in mijn hand.', 'correctie letterlijk in het samengestelde verhaal');
    assert.strictEqual(d.titel, 'Het potlood uit de Sharky etui', 'ook in de titel van het verhaal');
    assert.deepStrictEqual(d.log.correcties, [{ van: 'Edwi', naar: 'etui' }]);
    assert.match(d.log.opname, /Op de camping in Proefdorp regende het drie dagen/, 'transcript in de log');
    assert.deepStrictEqual(d.log.stukken.map((s) => s.soort).sort(), ['aanvulling', 'correctie'], 'niets uit de log verdwijnt');
    assert.strictEqual(d.verhaal.delen[0].alineas[0].t_van, 0, 'tijdcodes in de log');
    // voor de verhaalmodule: alleen Davids eigen stukken
    assert.deepStrictEqual(o.ml.davidStukken(RA).sort((a, b) => (a.soort < b.soort ? -1 : 1)), [{ soort: 'aanvulling', tekst: 'Het litteken zie je nog steeds.' }, { soort: 'correctie', tekst: 'Edwi is etui' }]);
    assert.deepStrictEqual(o.ml.davidStukken('r20261031-1111111111111111'), []);
    // wat een ander ziet (toonmodus, zelfde vorm als een bezoeker): het verhaal, nooit de log
    const buiten = JSON.stringify(o.ml.detail(ha, { toon: true }).body);
    assert.match(buiten, /Sharky etui/);
    for (const w of ['Edwi', 'litteken', 'Op de camping', 'regende']) assert.ok(buiten.indexOf(w) < 0, 'toonmodus lekt de log: ' + w);
  } finally { o.sluit(); }
});

test('wv2322 twijfel alleen voor David: detail toont het gemarkeerde woord en de uitleg; de toonmodus laat een deel met open twijfel weg', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'shizzle', false);
    o.staat.verhalen[RA] = { titel: 'Kaarten in de voortent', alineas: ['We speelden kaarten met Keesje Verzonnen in de voortent.'], twijfel: 'Keesje' };
    o.ml.lijst();
    const ha = o.hid('opname', RA);
    const d = o.ml.detail(ha).body.herinnering;
    assert.deepStrictEqual(d.verhaal.delen[0].alineas[0].twijfel, [{ woord: 'Keesje', soort: 'naam' }]);
    assert.match(d.verhaal.delen[0].twijfel[0], /wijkt meer dan gewoonlijk af/);
    assert.match(d.verhaal.tekst, /Keesje/, 'David ziet het verhaal zelf gewoon');
    // toonmodus: zelfde regel (een deel met open twijfel valt weg)
    o.staat.verhalen[RA].twijfel = 'Keesje';
    const td = o.ml.detail(ha, { toon: true });
    assert.strictEqual(td.status, 200); assert.ok(!JSON.stringify(td.body).includes('Keesje'), 'toonmodus zonder open twijfel');
  } finally { o.sluit(); }
});

test('wv2180 titels: David wint altijd; daarna de vaste naamgeving; een opname daarna de titel van zijn verhaal; oude eigen titel blijft van David', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'familie', false); o.opname(RB, 'familie', false);
    o.staat.verhalen[RA] = { titel: 'De koeien op het landweggetje', alineas: ['Er werden koeien uit de wei gelaten.'] };
    o.reis('2023 - Proefstedentrip.md', 'reis', '2023-03-01 – 2023-03-03');
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB), hr = o.hid('reis', '20_Prive/Reizen/2023 - Proefstedentrip.md');
    const titel = (h) => o.ml.detail(h).body.herinnering.titel;
    assert.strictEqual(titel(ha), 'De koeien op het landweggetje', 'titel van het verhaal i.p.v. "Opname …"');
    assert.match(titel(hb), /^Opname 31-10-2026/, 'nog geen verhaal: standaard');
    assert.strictEqual(o.ml.naamgeving(hr, 'Citytrip Proefstad 2023').ok, true);
    assert.strictEqual(titel(hr), 'Citytrip Proefstad 2023');
    assert.strictEqual(o.ml.titel(hr, { titel: 'Mijn eigen titel' }).status, 200);
    assert.strictEqual(o.ml.naamgeving(hr, 'Citytrip Anders 2023').al, 'david', 'naamgeving overschrijft David niet');
    assert.strictEqual(titel(hr), 'Mijn eigen titel');
    // een oudere pagina zonder titel_bron met een eigen titel (zoals vóór wv2180) = van David
    fs.writeFileSync(path.join(o.vault, M.MAP, hb + '.md'), '---\ntype: herinnering-stukken\ngevoelig: prive\nherinnering_id: ' + hb + '\nsoort: opname\ntitel: "Potloodgate - Proef"\n---\n');
    assert.strictEqual(o.ml.naamgeving(hb, 'Iets anders').al, 'david');
    assert.strictEqual(titel(hb), 'Potloodgate - Proef');
    assert.strictEqual(M.naamVoorReis('20_Prive/Reizen/2025 - Gambia april.md', { van: '2025-04-16' }, ['gambia']), 'Gambia 2025');
    assert.strictEqual(M.naamVoorReis('20_Prive/Reizen/2026 - De Herfst van Shizzle (Keulen & Willingen).md', { van: '2026-10-16' }, ['shizzle']), 'Shizzle: De Herfst van Shizzle - Keulen en Willingen - 2026');
    assert.strictEqual(M.naamVoorReis('20_Prive/Reizen/2022 - Edinburgh.md', { van: '2022-03-11' }, ['stedentrip']), 'Citytrip Edinburgh 2022');
    assert.strictEqual(M.naamVoorReis('20_Prive/Reizen/2025 - Campertrip West-Amerika.md', { van: '2025-07-11' }, ['zomer']), 'Zomervakantie 2025 - Campertrip West-Amerika');
  } finally { o.sluit(); }
});

// ── wv2306 (R3): toonmodus, afspelen, voorstellen, filters. Gemengde verzonnen set: niet gevoelig, gevoelig (vinkje), Privé, zonder categorie ──
function wav(n) { const b = Buffer.alloc(44 + 3200); b.write('RIFF', 0, 'latin1'); b.write('WAVE', 8, 'latin1'); b.writeUInt8(n, 44); return b; }
test('wv2306 toonmodus: alleen niet-gevoelig met categorie; geen titel, id of telling van gevoelige in lijst, detail, afspelen of foto\'s', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'shizzle', false); o.opname(RB, null, false); o.opname(RC, 'gezin', true);
    const RD = 'r20261031-00000000000000dd'; o.opname(RD, 'prive', true);
    o.reis('2022 - Proefstad.md', 'reis', '2022-05-01 – 2022-05-04');
    o.staat.verhalen[RA] = { titel: 'Proefzichtbaar Kampvuur', alineas: ['We zaten bij het kampvuur.'] };
    o.staat.verhalen[RB] = { titel: 'Proefgeheim Zonder Categorie', alineas: ['Geheime proeftekst zonder categorie.'] };
    o.staat.verhalen[RC] = { titel: 'Proefgeheim Gevoelig Vinkje', alineas: ['Geheime proeftekst met vinkje.'] };
    o.staat.verhalen[RD] = { titel: 'Proefgeheim Prive', alineas: ['Geheime proeftekst privé.'] };
    for (const id of [RA, RB, RC]) { fs.mkdirSync(path.join(o.hdir, 'audio', id), { recursive: true }); fs.writeFileSync(path.join(o.hdir, 'audio', id, '1.wav'), wav(1)); fs.writeFileSync(path.join(o.hdir, 'audio', id, '2.wav'), wav(2)); }
    const vol = o.ml.lijst().body;
    assert.strictEqual(vol.herinneringen.length, 5, 'zonder toonmodus alles');
    const t = o.ml.lijst({ toon: true }).body;
    assert.strictEqual(t.toon, true);
    assert.deepStrictEqual(t.herinneringen.map((h) => h.soort).sort(), ['opname', 'reis']);
    const js = JSON.stringify(t);
    for (const w of ['Proefgeheim', 'Geheime', RB, RC, RD, o.hid('opname', RB), o.hid('opname', RC), o.hid('opname', RD)]) assert.ok(js.indexOf(w) < 0, 'lekt in de lijst: ' + w);
    assert.ok(!t.categorieen.some((c) => c.id === 'prive'), 'geen categorie Privé in de filters');
    assert.strictEqual(t.nieuw, 0);
    const ha = o.hid('opname', RA);
    const ka = t.herinneringen.find((h) => h.hid === ha);
    assert.strictEqual(ka.audio, 2, 'aantal minuutstukken');
    for (const k of ['zicht_familie', 'niet_deelbaar', 'blok', 'verteld', 'gevoelig_vink', 'toon_opname']) assert.ok(!(k in ka), 'toonlijst heeft geen ' + k);
    // detail
    const d = o.ml.detail(ha, { toon: true });
    assert.strictEqual(d.status, 200);
    assert.strictEqual(d.body.herinnering.verhaal.tekst, 'We zaten bij het kampvuur.');
    assert.ok(!d.body.herinnering.log && !d.body.herinnering.opname && !d.body.herinnering.ramble_id && !d.body.herinnering.notitie, 'geen log, transcript of opnamepad');
    assert.ok(JSON.stringify(d.body).indexOf('Proefdorp') < 0, 'transcript niet in het antwoord');
    for (const id of [RB, RC, RD]) {
      const h = o.hid('opname', id);
      assert.strictEqual(o.ml.detail(h, { toon: true }).status, 403, 'detail gevoelig ' + id);
      assert.strictEqual(o.ml.audio(h, 1, { toon: true }).status, 403, 'afspelen gevoelig ' + id);
      assert.ok(JSON.stringify(o.ml.detail(h, { toon: true }).body).indexOf('Proefgeheim') < 0);
    }
    assert.strictEqual(o.ml.toonbaar(o.hid('opname', RB)), false);
    // afspelen
    const a1 = o.ml.audio(ha, 1, { toon: true });
    assert.strictEqual(a1.status, 200); assert.strictEqual(a1.body.mime, 'audio/wav'); assert.strictEqual(a1.body.volgende, 2);
    assert.strictEqual(Buffer.from(a1.body.data, 'base64').toString('latin1', 0, 4), 'RIFF');
    assert.strictEqual(o.ml.audio(ha, 2).body.volgende, null);
    assert.strictEqual(o.ml.audio(ha, 3).status, 404, 'onbekend stuk');
    assert.strictEqual(o.ml.audio(o.hid('opname', RB), 1).status, 200, 'zonder toonmodus mag David alles afspelen');
    assert.strictEqual(o.ml.audio(o.hid('reis', '20_Prive/Reizen/2022 - Proefstad.md'), 1).status, 404, 'een reis heeft geen opname');
    fs.writeFileSync(path.join(o.hdir, 'audio', RA, '1.wav'), Buffer.from('geen wav'));
    assert.strictEqual(o.ml.audio(ha, 1).status, 404, 'geen RIFF = geen geluid');
    // review MOET 3: alleen een actieve opname; review MOET 2: een losse bijdrage (geen fotoalbum) nooit in de toonmodus, een fotoalbum wel
    o.ing._db.prepare("UPDATE ml_herinnering SET status = 'afgewezen' WHERE hid = ?").run(o.hid('opname', RB));
    assert.strictEqual(o.ml.audio(o.hid('opname', RB), 1).status, 404, 'niet-actieve opname = geen geluid');
    const t2 = new Date(o.klok.t).toISOString();
    o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES ('h00000000000000c1', 'los', 'bijdrage:proef', 'overig', 0, 'actief', ?, ?)").run(t2, t2);
    o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES ('h00000000000000c2', 'los', 'google:0123456789abcdef', 'overig', 0, 'actief', ?, ?)").run(t2, t2);
    const t3 = o.ml.lijst({ toon: true }).body.herinneringen.map((h) => h.hid);
    assert.ok(!t3.includes('h00000000000000c1') && t3.includes('h00000000000000c2'), 'losse bijdrage niet, fotoalbum wel');
    assert.strictEqual(o.ml.detail('h00000000000000c1', { toon: true }).status, 403);
    // foto's: zonder Immich 404; met toon gevoelig = 403 vóór Immich
    assert.strictEqual((await o.ml.fotos(o.hid('opname', RC), { toon: true })).status, 404);
  } finally { o.sluit(); }
});
test('wv2306 voorstellen en filters: open voorstellen per herinnering; Ja/Nee via de verhaalmodule; personen, plaats en voorval uit het verhaal', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'shizzle', false); o.opname(RB, 'gezin', false);
    o.staat.verhalen[RA] = { titel: 'Proefkamp', alineas: ['We zaten bij het kampvuur.'], plaats: 'Proefdorp',
      personen: [{ link: '[[20_Prive/Familie/Proefoom Kees]]', naam: 'Proefoom Kees' }], voorval: { link: '[[20_Prive/Herinneringen/Voorvallen/vo_0000000000000001]]', titel: 'Kamp 1999' } };
    o.staat.verhalen[RB] = { titel: 'Proefstrand', alineas: ['Op het strand.'] };
    o.staat.voorstellen = [{ id: 'vp_00000000000000a1', soort: 'persoon', herinnering_id: 'hr_0000000000000001', doel: '[[20_Prive/Familie/Proeftante Mies]]', naam: 'Mies', reden: 'naam in de opname' },
      { id: 'vv_00000000000000b2', soort: 'voorval', herinnering_id: 'hr_ffffffffffffffff', doel: 'nieuw', naam: 'Ander voorval', reden: 'voorstel uit het verhaal' }];
    o.ml.lijst();
    const ha = o.hid('opname', RA);
    const k = o.ml.lijst().body.herinneringen.find((h) => h.hid === ha);
    assert.deepStrictEqual([k.personen, k.plaatsen, k.voorvallen], [['Proefoom Kees'], ['Proefdorp'], ['Kamp 1999']]);
    const d = o.ml.detail(ha).body.herinnering;
    assert.deepStrictEqual(d.voorstellen, [{ id: 'vp_00000000000000a1', soort: 'persoon', naam: 'Mies', reden: 'naam in de opname', doel: 'Proeftante Mies' }], 'alleen de voorstellen van deze opname');
    assert.deepStrictEqual(o.ml.detail(ha, { toon: true }).body.herinnering.voorstellen, [], 'geen voorstellen in de toonmodus');
    assert.strictEqual(o.ml.voorstel('vp_00000000000000a1', 'ja').status, 200);
    assert.deepStrictEqual(o.staat.besluiten, [['vp_00000000000000a1', 'ja']]);
  } finally { o.sluit(); }
});
test('wv2306 server.js: toonpoort vóór alle routes, alleen de leesroutes; uit = verse vingerafdruk; geen seintjes', () => {
  const src = require(path.join(ROOT, 'test', 'server-bron.js')).plat(ROOT);
  const poort = src.indexOf("if (mlToonAan(a.id) && !ML_TOON_ROUTES.some("), eerste = src.indexOf("if (route === 'GET /app/apparaten')");
  assert.ok(poort > 0 && poort < eerste, 'poort staat vóór de eerste sessieroute');
  const m = /const ML_TOON_ROUTES = (\[[\s\S]*?\]);/.exec(src);
  const R = eval(m[1]);
  const mag = (r) => R.some((x) => x.test(r));
  for (const r of ['GET /app/memorylane/lijst', 'GET /app/memorylane/h/h0123456789abcdef', 'GET /app/memorylane/h/h0123456789abcdef/audio/3', 'GET /app/memorylane/h/h0123456789abcdef/fotos',
    'GET /app/memorylane/f/0123abcd-0123-4567-89ab-0123456789ab/k', 'POST /app/memorylane/toon', 'GET /app/memorylane/toon', 'POST /app/aanwezig',
    'GET /app/memorylane/h/h0123456789abcdef/gevel/k']) assert.ok(mag(r), r);   // wv2314: gevel van een huis in de straat
  for (const r of ['GET /app/memorylane/delen', 'POST /app/memorylane/h/h0123456789abcdef/titel', 'POST /app/memorylane/h/h0123456789abcdef/categorie', 'POST /app/memorylane/voorstel/vp-0123456789abcdef/ja',
    'POST /app/memorylane/stuk/s0123456789abcdef/opnemen', 'POST /app/memorylane/link/familie/aan', 'GET /app/ramble/r20261031-0123456789abcdef', 'POST /app/beurt', 'POST /app/zoek-snel',
    'GET /app/geschiedenis/hoofd', 'GET /app/nieuw', 'GET /app/tripper/lijst', 'GET /app/memorylane/h/h0123456789abcdef/audio/0', 'GET /app/memorylane/h/h0123456789abcdef/x',
    'GET /app/memorylane/h/h0123456789abcdef/gevel/g', 'POST /app/memorylane/h/h0123456789abcdef/gevel/k']) assert.ok(!mag(r), r);
  assert.match(src, /if \(!d\.aan && toon\.toon && !appVersOk\(a, s\)\)/, 'uitzetten alleen vers');
  assert.match(src, /if \(reden !== 'poets' && mlToonAan\(id\)\) return \{ ok: false, reden: 'toonmodus' \};/, 'geen seintjes');
  assert.match(src, /toon: !!\(a && mlToonAan\(a\.id\)\)/, '/app/status kent de toonmodus');
});

test('wv2366 verteller: detail geeft stand en kosten; alleen bij mag; Privé/gevoelig/toon = nooit; verhaal veranderd = verouderd; gevoelig geworden = weg in de tik', async () => {
  const teksten = [];
  const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(400, 1)]);
  const nf = async (u, x) => { teksten.push(JSON.parse(x.body).text); return { ok: true, status: 200, headers: { get: () => null }, text: async () => '', arrayBuffer: async () => Uint8Array.from(MP3).buffer }; };
  const o = omgeving({ eleven: { sleutel: async () => 'nep', routerUrl: 'https://router.proef', fetch: nf } });
  const wacht = async (hid) => { for (let i = 0; i < 100 && o.ml.detail(hid).body.herinnering.verteller.stand === 'bezig'; i++) await new Promise((r) => setTimeout(r, 5)); };
  try {
    o.opname(RA, 'shizzle', false); o.opname(RB, 'prive', true); o.opname(RC, 'gezin', true);
    o.staat.verhalen[RA] = { titel: 'Proefkamp Vuur', alineas: ['Socev las het voor bij het kampvuur in Proefdorp.'] };
    o.staat.verhalen[RB] = { titel: 'Proefgeheim Prive', alineas: ['Geheime proeftekst privé.'] };
    o.staat.verhalen[RC] = { titel: 'Proefgeheim Vinkje', alineas: ['Geheime proeftekst met vinkje.'] };
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB), hc = o.hid('opname', RC);
    const v = o.ml.detail(ha).body.herinnering.verteller;
    assert.strictEqual(v.kan, null); assert.strictEqual(v.stand, null); assert.ok(v.vooraf.credits >= 1 && v.vooraf.past && !('eur' in v.vooraf), 'credits, geen euro\'s (wv2751)');
    for (const h of [hb, hc]) {
      const w = o.ml.detail(h).body.herinnering.verteller;
      assert.match(w.kan, /Privé of gevoelig/); assert.strictEqual(w.vooraf, null);
      assert.strictEqual(o.ml.vertellerMaken(h).status, 409);
    }
    assert.strictEqual(o.ml.vertellerMaken(ha, { toon: true }).status, 403);
    assert.strictEqual(teksten.length, 0, 'niets naar ElevenLabs');
    assert.strictEqual(o.ml.vertellerMaken(ha).status, 202);
    await wacht(ha);
    assert.strictEqual(teksten.length, 1);
    assert.ok(teksten[0].includes('Zo Kef') && !/Socev/.test(teksten[0]) && teksten[0].includes('kampvuur'), 'tekst met uitspraak');
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller.stand, 'klaar');
    const d = o.ml.vertellerDeel(ha, 1);
    assert.strictEqual(d.status, 200); assert.strictEqual(d.body.mime, 'audio/mpeg');
    assert.strictEqual(o.ml.vertellerDeel(ha, 1, { toon: true }).status, 403);
    assert.ok(!('verteller' in o.ml.detail(ha, { toon: true }).body.herinnering), 'toonmodus: geen verteller');
    // het verhaal verandert: niet meer afspelen
    o.staat.verhalen[RA] = { titel: 'Proefkamp Vuur', alineas: ['Een ander verhaal over het kampvuur.'] };
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller.stand, 'verouderd');
    assert.strictEqual(o.ml.vertellerDeel(ha, 1).status, 409);
    // gevoelig geworden: de tik wist de audio meteen (review MOET 2)
    o.ing._db.prepare('UPDATE ramble SET herinnering_gevoelig = 1 WHERE ramble_id = ?').run(RA);
    await o.ml.tik();
    assert.ok(!fs.existsSync(path.join(o.hdir, 'verteller', ha)), 'audio weg');
    assert.strictEqual(o.ml.info().verteller.aantal, 0);
    assert.ok(!/Proefkamp|kampvuur/.test(JSON.stringify(o.ml.info())), 'geen tekst in info');
    assert.strictEqual(o.ml.vertellerWeg(ha).status, 200);
  } finally { o.sluit(); }
});

test('wv2484 als verhaal vertellen: script via Claude (alleen op de tik), gecached per verhaalversie, opnieuw op de knop; Privé/toon = nooit; weg = ook het script', async () => {
  const teksten = [], vragen = [];
  const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(400, 1)]);
  const nf = async (u, x) => { teksten.push(JSON.parse(x.body).text); return { ok: true, status: 200, headers: { get: () => null }, text: async () => '', arrayBuffer: async () => Uint8Array.from(MP3).buffer }; };
  let antw = '[thoughtful] Proefkamp Vuur.\n\n[softly] Socev las het voor bij het kampvuur in Proefdorp… [laughs]';
  class Nep { constructor() { this.beta = { messages: { stream: (p) => ({ finalMessage: async () => { vragen.push(p); return { model: 'claude-sonnet-5-6', stop_reason: 'end_turn',
    usage: { input_tokens: 800, output_tokens: 300 }, content: [{ type: 'text', text: JSON.stringify({ script: antw }) }] }; } }) } }; } }
  const o = omgeving({ eleven: { sleutel: async () => 'nep', routerUrl: 'https://router.proef', fetch: nf }, claude: { sleutel: async () => 'nep-claude', sdk: () => ({ klasse: Nep }) } });
  const wacht = async (hid) => { for (let i = 0; i < 200 && o.ml.detail(hid).body.herinnering.verteller_verhaal.stand === 'bezig'; i++) await new Promise((r) => setTimeout(r, 5)); };
  try {
    o.opname(RA, 'shizzle', false); o.opname(RB, 'prive', true);
    o.staat.verhalen[RA] = { titel: 'Proefkamp Vuur', alineas: ['Socev las het voor bij het kampvuur in Proefdorp.'] };
    o.staat.verhalen[RB] = { titel: 'Proefgeheim Prive', alineas: ['Geheime proeftekst privé.'] };
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB);
    const v = o.ml.detail(ha).body.herinnering.verteller_verhaal;
    assert.strictEqual(v.kan, null); assert.strictEqual(v.stand, null); assert.strictEqual(v.script, null);
    assert.ok(v.vooraf.geschat && v.vooraf.credits >= 1 && v.vooraf.past && v.vooraf.bundel && v.vooraf.bundel.limiet > 0, 'geschat in credits ' + JSON.stringify(v.vooraf));
    const w = o.ml.detail(hb).body.herinnering.verteller_verhaal;
    assert.match(w.kan, /Privé of gevoelig/); assert.strictEqual(w.vooraf, null);
    assert.strictEqual(o.ml.vertelVerhaalMaken(hb, {}).status, 409);
    assert.strictEqual(o.ml.vertelVerhaalMaken(ha, {}, { toon: true }).status, 403);
    assert.strictEqual(vragen.length + teksten.length, 0, 'niets naar buiten zonder tik');
    assert.strictEqual(o.ml.vertelVerhaalMaken(ha, {}).status, 202);
    await wacht(ha);
    assert.strictEqual(vragen.length, 1);
    const inv = vragen[0].messages[0].content[0].text;
    assert.ok(inv.includes('<titel>\nProefkamp Vuur\n</titel>') && inv.includes('Socev las het voor'), 'het verhaal zonder uitspraak naar Claude');
    assert.ok(inv.includes('<verhaal>\nSocev las het voor bij het kampvuur in Proefdorp.\n</verhaal>'), 'precies de getoetste bron (review MOET 1)');
    assert.strictEqual(teksten.length, 1);
    assert.ok(teksten[0].startsWith('[thoughtful] Proefkamp Vuur.') && teksten[0].includes('Zo Kef las') && teksten[0].includes('[laughs]'), 'script met tags en uitspraak naar ElevenLabs');
    const d1 = o.ml.detail(ha).body.herinnering;
    assert.strictEqual(d1.verteller_verhaal.stand, 'klaar');
    assert.ok(d1.verteller_verhaal.script.tekst.includes('Socev las'), 'David ziet het script (zonder uitspraak)');
    assert.strictEqual(d1.verteller_verhaal.vooraf.geschat, false);
    assert.ok(d1.verteller_verhaal.vooraf_opnieuw.geschat && d1.verteller_verhaal.vooraf_opnieuw.credits >= 1 && d1.verteller_verhaal.vooraf_opnieuw.bundel, 'credits van Nieuw script (review ZOU 1; wv2751: Claude telt niet in de credits)');
    assert.strictEqual(d1.verteller.stand, null, 'voorlezen staat los');
    assert.strictEqual(o.ml.vertelVerhaalDeel(ha, 1).status, 200);
    assert.strictEqual(o.ml.vertelVerhaalDeel(ha, 1, { toon: true }).status, 403);
    assert.ok(!('verteller_verhaal' in o.ml.detail(ha, { toon: true }).body.herinnering), 'toonmodus: niets');
    // opnieuw inspreken met hetzelfde verhaal: geen nieuwe Claude-aanroep
    o.klok.t += 11000;
    assert.strictEqual(o.ml.vertelVerhaalMaken(ha, {}).status, 202); await wacht(ha);
    assert.strictEqual(vragen.length, 1); assert.strictEqual(teksten.length, 2);
    // op de knop: nieuw script
    o.klok.t += 11000; antw = '[softly] Proefkamp Vuur. Het kampvuur in Proefdorp.';
    assert.strictEqual(o.ml.vertelVerhaalMaken(ha, { opnieuw: true }).status, 202); await wacht(ha);
    assert.strictEqual(vragen.length, 2);
    // wv2730: [softly] in de eerste alinea gaat eruit (niet fluisterend beginnen)
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller_verhaal.script.tekst, antw.replace('[softly] ', ''));
    // nieuwe verhaalversie: script en vertelling verouderd, niet afspelen
    o.staat.verhalen[RA] = { titel: 'Proefkamp Vuur', alineas: ['Een ander verhaal over het kampvuur.'] };
    const d2 = o.ml.detail(ha).body.herinnering.verteller_verhaal;
    assert.strictEqual(d2.stand, 'verouderd'); assert.strictEqual(d2.script, null); assert.strictEqual(d2.script_verouderd, true); assert.ok(d2.vooraf.geschat);
    assert.strictEqual(o.ml.vertelVerhaalDeel(ha, 1).status, 409);
    assert.ok(!/Proefkamp|kampvuur/.test(JSON.stringify(o.ml.info())), 'geen tekst in info');
    assert.strictEqual(o.ml.info().verteller.als_verhaal, 1);
    // weghalen: vertelling én script
    assert.strictEqual(o.ml.vertelVerhaalWeg(ha).status, 200);
    assert.ok(!fs.existsSync(path.join(o.hdir, 'vertelscript', ha + '.json')) && !fs.existsSync(path.join(o.hdir, 'verteller-verhaal', ha)));
    // gevoelig geworden: de tik wist het script ook
    o.klok.t += 11000; o.staat.verhalen[RA] = { titel: 'Proefkamp Vuur', alineas: ['Socev las het voor bij het kampvuur in Proefdorp.'] };
    o.ml.vertelVerhaalMaken(ha, {}); await wacht(ha);
    assert.ok(fs.existsSync(path.join(o.hdir, 'vertelscript', ha + '.json')));
    o.ing._db.prepare('UPDATE ramble SET herinnering_gevoelig = 1 WHERE ramble_id = ?').run(RA);
    await o.ml.tik();
    assert.ok(!fs.existsSync(path.join(o.hdir, 'vertelscript', ha + '.json')) && !fs.existsSync(path.join(o.hdir, 'verteller-verhaal', ha)), 'script en audio weg');
  } finally { o.sluit(); }
});

test('wv2522 automatisch vertellen: zonder tik bij een ingesproken verhaal; niet bij Privé/zonder spraak; opnieuw bij een nieuwe versie, niet na weghalen; plafond en mislukken = één box-rij', async () => {
  const teksten = [], vragen = [], boxen = [];
  const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(400, 1)]);
  let elevenStuk = false;
  const nf = async (u, x) => { teksten.push(JSON.parse(x.body).text); if (elevenStuk) return { ok: false, status: 500, headers: { get: () => null }, text: async () => '' };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '', arrayBuffer: async () => Uint8Array.from(MP3).buffer }; };
  class Nep { constructor() { this.beta = { messages: { stream: (p) => ({ finalMessage: async () => { vragen.push(p); const v = p.messages[0].content[0].text;
    const m = /<verhaal>\n([\s\S]*?)\n<\/verhaal>/.exec(v);
    return { model: 'claude-sonnet-5-6', stop_reason: 'end_turn', usage: { input_tokens: 800, output_tokens: 300 }, content: [{ type: 'text', text: JSON.stringify({ script: '[softly] ' + (m ? m[1] : '') }) }] }; } }) } }; } }
  const o = omgeving({ box: (t) => boxen.push(t), eleven: { sleutel: async () => 'nep', routerUrl: 'https://router.proef', fetch: nf }, claude: { sleutel: async () => 'nep-claude', sdk: () => ({ klasse: Nep }) } });
  const stil = async () => { for (let i = 0; i < 400 && o.ml.info().verteller.bezig; i++) await new Promise((r) => setTimeout(r, 5)); };
  const ronde = async () => { o.klok.t += 3 * 60000; await o.ml.tik(); await stil(); };
  try {
    o.opname(RA, 'gezin', false); o.opname(RB, 'prive', false); o.opname(RC, 'shizzle', false);
    const lang = Array.from({ length: 140 }, (_, i) => 'Proefzin nummer ' + (i + 1) + ' over het proeffestival in Proefveld.').join(' ') + ' Slotzin Proefeinde.';
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: [lang] };
    o.staat.verhalen[RB] = { titel: 'Proefgeheim Prive', alineas: ['Geheime proeftekst privé.'] };
    o.reis('2025 - Proefstad.md', 'reis', '2025-06-01/2025-06-05');
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB), hc = o.hid('opname', RC);
    const hr = o.ing._db.prepare("SELECT hid FROM ml_herinnering WHERE soort = 'reis'").get().hid;
    assert.ok(lang.length > 6000, 'proefverhaal langer dan de voorleesgrens');
    // eerste ronde: precies één aanvraag, voor de opname met categorie
    await ronde();
    assert.strictEqual(vragen.length, 1, 'één script'); assert.strictEqual(teksten.length > 0, true, 'naar de stem');
    assert.ok(vragen[0].messages[0].content[0].text.includes('Slotzin Proefeinde.'), 'het hele verhaal, niet afgekapt op 6.000');
    const d = o.ml.detail(ha).body.herinnering.verteller_verhaal;
    assert.strictEqual(d.stand, 'klaar', JSON.stringify(d));
    assert.strictEqual(o.ml.detail(hb).body.herinnering.verteller_verhaal.stand, null, 'Privé: nooit');
    assert.strictEqual(o.ml.detail(hc).body.herinnering.verteller_verhaal.stand, null, 'zonder verhaal: niets');
    // volgende rondes: niets nieuws
    const n0 = teksten.length;
    await ronde(); await ronde();
    assert.strictEqual(vragen.length, 1); assert.strictEqual(teksten.length, n0);
    // een reis met alleen een getypte aanvulling telt niet als ingesproken; met een ingesproken aanvulling wel (na de rust)
    assert.strictEqual(o.ml.tekst(hr, { tekst: 'Proefreis met de trein naar Proefstad.', soort: 'aanvulling' }).status, 200);
    o.klok.t += 20 * 60000; await ronde();
    assert.strictEqual(vragen.length, 1, 'getypt: geen vertelling');
    o.ing._db.prepare("UPDATE ml_stuk SET vorm = 'spraak' WHERE hid = ?").run(hr);
    await ronde();
    assert.strictEqual(vragen.length, 2, 'ingesproken aanvulling: wel');
    assert.strictEqual(o.ml.detail(hr).body.herinnering.verteller_verhaal.stand, 'klaar');
    // nieuwe verhaalversie: vanzelf opnieuw
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een korter proefverhaal over Proefveld.'] };
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller_verhaal.stand, 'verouderd');
    await ronde();
    assert.strictEqual(vragen.length, 3); assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller_verhaal.stand, 'klaar');
    // David haalt hem weg: niet opnieuw tot het verhaal verandert
    assert.strictEqual(o.ml.vertelVerhaalWeg(ha).status, 200);
    await ronde(); await ronde();
    assert.strictEqual(vragen.length, 3, 'weggehaald blijft weg');
    // review MOET 2: wel weer bij een nieuwe versie; en een VEROUDERDE vertelling weghalen houdt de nieuwe niet tegen
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een tweede korter proefverhaal over Proefveld.'] };
    await ronde();
    assert.strictEqual(vragen.length, 4, 'nieuwe versie na weghalen: wel');
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een derde korter proefverhaal over Proefveld.'] };
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller_verhaal.stand, 'verouderd');
    assert.strictEqual(o.ml.vertelVerhaalWeg(ha).status, 200);
    await ronde();
    assert.strictEqual(vragen.length, 5, 'verouderde weggehaald: de nieuwe komt toch');
    // mislukken: twee pogingen (een uur ertussen), dan één box-rij
    elevenStuk = true;
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een derde proefverhaal over Proefveld.'] };
    const aanvragen = () => o.ing._db.prepare('SELECT count(*) n FROM ml_verteller_aanvraag').get().n;
    const a0 = aanvragen();
    await ronde();
    assert.strictEqual(vragen.length, 6); assert.strictEqual(aanvragen(), a0 + 1);
    await ronde();
    assert.strictEqual(aanvragen(), a0 + 1, 'niet meteen opnieuw');
    o.klok.t += 3600000; await ronde();
    assert.strictEqual(aanvragen(), a0 + 2, 'na een uur opnieuw (met het bewaarde script: geen nieuwe Claude-vraag)');
    assert.strictEqual(vragen.length, 6);
    o.klok.t += 3600000; await ronde(); await ronde();
    assert.strictEqual(aanvragen(), a0 + 2, 'na twee pogingen stopt hij');
    assert.strictEqual(boxen.filter((b) => /vertelling lukte niet/.test(b)).length, 1, 'één box-rij');
    // wv2751 credit-rem: wachten met één box-rij per bundelperiode; na de reset (18e) vanzelf
    elevenStuk = false;
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een vierde proefverhaal over Proefveld.'] };
    o.ing._db.prepare("INSERT INTO ml_verteller_aanvraag (t, hid, tekens, eur, status, credits) VALUES (?, ?, 1, 0, 'klaar', 114900)").run(new Date(o.klok.t).toISOString(), hb);   // verzonnen: bijna de hele bundel
    const a1 = aanvragen();
    await ronde(); await ronde();
    assert.strictEqual(aanvragen(), a1, 'boven de rem: niets');
    const bb = boxen.filter((b) => /ElevenLabs-bundel bijna op/.test(b));
    assert.strictEqual(bb.length, 1, 'één box-rij per periode'); assert.match(bb[0], /credits deze periode/); assert.ok(!/€/.test(bb[0]), 'geen geld in de box');
    o.klok.t = Date.parse('2026-11-18T09:00:00Z'); await ronde();
    assert.strictEqual(aanvragen(), a1 + 1, 'na de reset vanzelf'); assert.strictEqual(vragen.length, 7);
    assert.strictEqual(o.ml.detail(ha).body.herinnering.verteller_verhaal.stand, 'klaar');
    // review ZOU 1: een weigering op de inhoud geeft één box-rij met alleen een code, nooit de tekst
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Proefveld met de sleutel ' + NEP_GEHEIM + ' erin.'] };
    o.klok.t += 3600000; await ronde(); await ronde();
    const wg = boxen.filter((b) => /vertelling geweigerd/.test(b));
    assert.strictEqual(wg.length, 1, 'één box-rij'); assert.match(wg[0], /HTTP 409, geheim/); assert.ok(!wg[0].includes(NEP_GEHEIM));
    // geen tekst in box, register of info
    for (const b of boxen) assert.ok(!/Proef(festival|veld|zin|reis|stad)/i.test(b), 'geen tekst in de box');
    assert.ok(!/Proef(festival|veld|zin)/i.test(JSON.stringify(o.ing._db.prepare('SELECT * FROM ml_vertel_auto').all()) + JSON.stringify(o.ml.info())), 'geen tekst in register of info');
    // uit-schakelaar
    fs.writeFileSync(path.join(o.hdir, 'verteller-auto-uit'), '');
    o.staat.verhalen[RA] = { titel: 'Proeffestival Veld', alineas: ['Een vijfde proefverhaal over Proefveld.'] };
    await ronde();
    assert.strictEqual(aanvragen(), a1 + 1, 'uit = niets');
  } finally { o.sluit(); }
});

test('wv2449 hoofdpersonen: tabel op de vaultpagina, datum van de eerste gelinkte pagina die er een heeft, nooit buiten de vault, toonmodus = 403', () => {
  const o = omgeving();
  try {
    assert.deepStrictEqual(o.ml.hoofdpersonen().body, { ok: true, pagina: false, personen: [] }, 'zonder pagina: lege lijst');
    const fam = path.join(o.vault, '20_Prive/Proeffamilie');
    fs.mkdirSync(path.join(fam, 'Stamboom'), { recursive: true });
    fs.writeFileSync(path.join(fam, 'Bram Proefsen.md'), '---\ntype: persoon\ngeboortedatum: 1981-02-29\n---\n# Bram\n');   // geen echte dag
    fs.writeFileSync(path.join(fam, 'Stamboom', 'Bram Proefsen (1981).md'), '---\ngeboren: "1981-02-28"\n---\n');
    fs.writeFileSync(path.join(fam, 'Kees Verzonnen.md'), '---\ntype: persoon\n---\n# Kees\n');
    fs.writeFileSync(path.join(fam, 'Stamboom', 'Kees Verzonnen (1950).md'), '---\ngeslacht: "man"\ngeboren: "1950-03-04"\noverleden: "2001-05-06"\n---\n');
    fs.writeFileSync(path.join(fam, 'Pluis.md'), '---\ntype: huisdier\ngeboren: 2020-04\n---\n');
    fs.writeFileSync(path.join(fam, 'Anna Fictief.md'), '---\ngeboortedatum: 07-08-1999\n---\n');
    fs.writeFileSync(path.join(o.vault, 'geheim.md'), '---\ngeboortedatum: 1900-01-01\n---\n');
    fs.writeFileSync(path.join(o.vault, M.HOOFD_PAGINA), ['---', 'type: lijst', '---', '# Hoofdpersonen', '', '| Naam | Rol | Pagina\'s |', '|---|---|---|',
      '| Bram | ik | [[20_Prive/Proeffamilie/Bram Proefsen|Bram]] [[20_Prive/Proeffamilie/Stamboom/Bram Proefsen (1981)]] |',
      '| Kees | vader | [[20_Prive/Proeffamilie/Kees Verzonnen]] · [[20_Prive/Proeffamilie/Stamboom/Kees Verzonnen (1950)]] | 1,90 m ·  grijs   haar · groene trui |',
      '| Pluis | kat | [[20_Prive/Proeffamilie/Pluis]] |  |', '| Anna | zus | [[20_Prive/Proeffamilie/Anna Fictief\\|Anna]] | [[20_Prive/Proeffamilie/Pluis]] |', '| Ot | neef | [[20_Prive/Proeffamilie/Bestaat Ook Niet|Ot]] | blond |',
      '| Wim | buurman | [[../geheim]] · [[/etc/passwd]] · [[20_Prive/Proeffamilie/Bestaat Niet]] |', ''].join('\n'));
    const r = o.ml.hoofdpersonen();
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.personen, [
      // 29-2-1981 bestaat niet: de tweede pagina; wv2579: geslacht van de stamboompagina, uiterlijk uit de vierde kolom (zonder links),
      // sleutels = de paginanamen zonder "(jaar)", dubbel er één keer in
      { naam: 'Bram', rol: 'ik', geboren: '1981-02-28', overleden: null, geslacht: null, uiterlijk: null, sleutels: ['Bram Proefsen'] },
      { naam: 'Kees', rol: 'vader', geboren: '1950-03-04', overleden: '2001-05-06', geslacht: 'man', uiterlijk: '1,90 m · grijs haar · groene trui', sleutels: ['Kees Verzonnen'] },
      { naam: 'Pluis', rol: 'kat', geboren: '2020-04', overleden: null, geslacht: null, uiterlijk: null, sleutels: ['Pluis'] },
      { naam: 'Anna', rol: 'zus', geboren: '1999-08-07', overleden: null, geslacht: null, uiterlijk: null, sleutels: ['Anna Fictief'] },
      { naam: 'Ot', rol: 'neef', geboren: null, overleden: null, geslacht: null, uiterlijk: 'blond', sleutels: ['Bestaat Ook Niet'] },
      { naam: 'Wim', rol: 'buurman', geboren: null, overleden: null, geslacht: null, uiterlijk: null, sleutels: ['Bestaat Niet'] }]);
    assert.strictEqual(o.ml.hoofdpersonen({ toon: true }).status, 403, 'toonmodus');
    assert.ok(!/Bram|1981/.test(JSON.stringify(o.ml.hoofdpersonen({ toon: true }).body)), 'toonmodus: niets van de lijst');
    assert.strictEqual(M._hoofdDatum('2019-13'), null); assert.strictEqual(M._hoofdDatum('2024-02-29'), '2024-02-29'); assert.strictEqual(M._hoofdDatum('1990'), '1990'); assert.strictEqual(M._hoofdDatum(''), null);
  } finally { o.sluit(); }
});
test('wv2453 (Tripper): fotoReizen geeft alleen actieve Google-fotoalbums met categorie Reizen (niet gevoelig), met Davids titel en wanneer; maakt niets', () => {
  const o = omgeving();
  try {
    const t = '2026-11-05T10:00:00Z';
    const ins = o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES (?, 'los', ?, ?, ?, ?, ?, ?)");
    ins.run('h00000000000000d1', 'google:00000000000000d1', 'reizen', 0, 'actief', t, t);
    ins.run('h00000000000000d2', 'google:00000000000000d2', 'gezin', 0, 'actief', t, t);      // andere categorie
    ins.run('h00000000000000d3', 'google:00000000000000d3', 'reizen', 1, 'actief', t, t);     // gevoelig aangevinkt
    ins.run('h00000000000000d4', 'google:00000000000000d4', 'reizen', 0, 'afgewezen', t, t);  // afgewezen
    ins.run('h00000000000000d5', 'los:proef-bijdrage', 'reizen', 0, 'actief', t, t);         // geen fotoalbum
    const map = path.join(o.vault, '20_Prive/Herinneringen/MemoryLane');
    fs.mkdirSync(map, { recursive: true });
    fs.writeFileSync(path.join(map, 'h00000000000000d1.md'), '---\ntype: herinnering-stukken\nherinnering_id: h00000000000000d1\nsoort: los\ntitel: "Zomervakantie 2014 - Proefland"\ntitel_bron: naamgeving\nwanneer: "2014-06"\n---\nFoto\'s: verzonnen.\n');
    const voor = o.ing._db.prepare('SELECT count(*) AS n FROM ml_herinnering').get().n;
    const r = o.ml.fotoReizen();
    assert.deepStrictEqual(r.map((x) => x.hid), ['h00000000000000d1']);
    assert.strictEqual(r[0].titel, 'Zomervakantie 2014 - Proefland');
    assert.strictEqual(r[0].wanneer, 'juni 2014');
    assert.strictEqual(r[0].van, '2014-06-01'); assert.strictEqual(r[0].precisie, 'maand');
    assert.strictEqual(r[0].stukken, 0); assert.strictEqual(r[0].album, null, 'zonder Immich geen album');
    assert.ok(!('ref' in r[0]) && !/google:/.test(JSON.stringify(r)), 'geen albumcode of pad naar buiten');
    assert.strictEqual(o.ing._db.prepare('SELECT count(*) AS n FROM ml_herinnering').get().n, voor, 'maakt niets aan');
  } finally { o.sluit(); }
});

// ── wv2732: een opname bij de bestaande herinnering (status 'samengevoegd', kolom bij, vanzelf koppelen, losmaken) ──
const ENG = '20_Prive/Reizen/2023 - Proefreis Engeland.md';
function koppelOmgeving(extra) {
  const o = omgeving(extra);
  o.opname(RA, 'reizen', false);
  o.reis('2023 - Proefreis Engeland.md', 'reis', '2023-06-29 – 2023-07-02');
  o.staat.verhalen[RA] = { titel: 'Regen in Proefdorp', alineas: ['Het regende drie dagen.'], datum_van: '2023-07-03', datum_tot: '2023-07-03', datum_precisie: 'dag' };
  o.ml.lijst();
  o.verder = () => { o.klok.t += 6 * 60000; };
  return o;
}
const stat = (o, hid) => o.ing._db.prepare('SELECT status, bij FROM ml_herinnering WHERE hid = ?').get(hid);

test('wv2732: precies één reis met overlappende periode (± 1 dag) → samengevoegd bij de opname; titel van de reis; verborgen in lijst, delen en toonmodus', () => {
  const o = koppelOmgeving();
  try {
    const ho = o.hid('opname', RA), hr = o.hid('reis', ENG);
    assert.strictEqual(o.ml.lijst().body.herinneringen.find((h) => h.hid === ho).titel, 'Regen in Proefdorp', 'vooraf: titel van het verhaal');
    const d = o.ml.koppel(true);
    assert.deepStrictEqual(d.acties, [{ opname: ho, kandidaten: [hr], uitkomst: 'samengevoegd', reden: '' }]);
    assert.strictEqual(stat(o, hr).status, 'actief', 'droog schrijft niets');
    const u = o.ml.koppel(false);
    assert.strictEqual(u.samengevoegd, 1);
    assert.deepStrictEqual({ ...stat(o, hr) }, { status: 'samengevoegd', bij: ho });
    const l = o.ml.lijst().body.herinneringen;
    assert.ok(!l.some((h) => h.hid === hr), 'reis niet meer in de lijst');
    assert.strictEqual(l.find((h) => h.hid === ho).titel, 'Proefreis Engeland 2023', 'opname kreeg de titel van de reis');
    assert.strictEqual(o.ml.lijst({ toon: true }).body.herinneringen.some((h) => h.hid === hr), false, 'niet in de toonmodus');
    assert.strictEqual(o.ml.toonbaar(hr), false);
    assert.notStrictEqual(o.ml.kring(hr, { kring: 'familie', aan: true }).status, 200, 'niet te delen');
    assert.ok(!o.ml.kringen().body.herinneringen.some((h) => h.hid === hr), 'niet in de kringlijst');
    assert.strictEqual(o.ml.reisKoppeling(ENG).hid, ho, 'Tripper wijst naar de opname');
    o.ml.lijst(); o.verder(); o.ml.koppel(false);
    assert.strictEqual(stat(o, hr).status, 'samengevoegd', 'bijwerken en een tweede ronde zetten hem niet terug');
    assert.strictEqual(o.ing._db.prepare('SELECT uitkomst FROM ml_koppel WHERE hid = ?').get(ho).uitkomst, 'samengevoegd');
  } finally { o.sluit(); }
});

test('wv2732: losmaken zet de reis terug, de titel terug naar de standaard en koppelt die opname niet opnieuw', () => {
  const o = koppelOmgeving();
  try {
    const ho = o.hid('opname', RA), hr = o.hid('reis', ENG);
    o.ml.koppel(false);
    assert.strictEqual(o.ml.losmaken(ho).status, 409, 'alleen een samengevoegde');
    const u = o.ml.losmaken(hr);
    assert.strictEqual(u.status, 200); assert.strictEqual(u.body.titel, true);
    assert.deepStrictEqual({ ...stat(o, hr) }, { status: 'actief', bij: null });
    const l = o.ml.lijst().body.herinneringen;
    assert.ok(l.some((h) => h.hid === hr));
    assert.strictEqual(l.find((h) => h.hid === ho).titel, 'Regen in Proefdorp', 'titel terug naar die van het verhaal');
    o.verder();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 0, 'losgemaakt = niet opnieuw');
    assert.strictEqual(stat(o, hr).status, 'actief');
    assert.strictEqual(o.ml.losmaken(hr).status, 409);
  } finally { o.sluit(); }
});

test('wv2732: Davids eigen titel op de opname blijft staan', () => {
  const o = koppelOmgeving();
  try {
    const ho = o.hid('opname', RA);
    assert.strictEqual(o.ml.titel(ho, { titel: 'Mijn eigen naam' }).status, 200);
    o.ml.koppel(false);
    assert.strictEqual(stat(o, o.hid('reis', ENG)).status, 'samengevoegd');
    assert.strictEqual(o.ml.lijst().body.herinneringen.find((h) => h.hid === ho).titel, 'Mijn eigen naam');
    assert.strictEqual(o.ml.losmaken(o.hid('reis', ENG)).body.titel, false);
    assert.strictEqual(o.ml.lijst().body.herinneringen.find((h) => h.hid === ho).titel, 'Mijn eigen naam');
  } finally { o.sluit(); }
});

test('wv2732: twee kandidaten → niets samengevoegd, één box-rij (niet bij elke ronde)', () => {
  const box = [];
  const o = koppelOmgeving({ box: (t) => box.push(t) });
  try {
    o.reis('2023 - Proefreis Wales.md', 'reis', '2023-07-04 – 2023-07-06');
    o.ml.lijst();
    const u = o.ml.koppel(false);
    assert.strictEqual(u.samengevoegd, 0); assert.strictEqual(u.twijfel, 1);
    assert.strictEqual(o.ml.lijst().body.herinneringen.filter((h) => h.soort === 'reis').length, 2);
    assert.strictEqual(box.length, 1); assert.ok(/twijfel, wv2732/.test(box[0]) && box[0].includes(o.hid('opname', RA)));
    assert.ok(!/Proefreis|Proefdorp|Regen/.test(box[0]), 'geen titels in de box');
    o.verder(); o.ml.koppel(false);
    o.reis('2023 - Proefreis Ierland.md', 'reis', '2022-01-01 – 2022-01-03'); o.ml.lijst(); o.verder(); o.ml.koppel(false);
    assert.strictEqual(box.length, 1, 'geen tweede box-rij voor dezelfde periode');
  } finally { o.sluit(); }
});

test('wv2732: kandidaat met eigen stukken of zichtbaar gezet → twijfel; buiten ± 1 dag → geen', () => {
  const o = koppelOmgeving({ box: () => {} });
  try {
    const hr = o.hid('reis', ENG);
    assert.strictEqual(o.ml.tekst(hr, { tekst: 'Het regende de hele week.' }).status, 200);
    const u = o.ml.koppel(false);
    assert.strictEqual(u.twijfel, 1); assert.strictEqual(u.acties[0].reden, 'kandidaat heeft eigen stukken');
    assert.strictEqual(stat(o, hr).status, 'actief');
  } finally { o.sluit(); }
  const o2 = koppelOmgeving({ box: () => {} });
  try {
    const hr = o2.hid('reis', ENG);
    assert.strictEqual(o2.ml.kring(hr, { kring: 'familie', aan: true }).status, 200);
    assert.strictEqual(o2.ml.koppel(false).acties[0].reden, 'kandidaat staat zichtbaar gezet');
    assert.strictEqual(stat(o2, hr).status, 'actief');
    // review MOET 2: verandert de kandidaat (zichtbaar weer uit), dan opnieuw beoordeeld
    o2.verder(); assert.strictEqual(o2.ml.koppel(false).acties.length, 0, 'zelfde stand: niet opnieuw');
    assert.strictEqual(o2.ml.kring(hr, { kring: 'familie', aan: false }).status, 200);
    o2.verder(); assert.strictEqual(o2.ml.koppel(false).samengevoegd, 1);
    assert.strictEqual(stat(o2, hr).status, 'samengevoegd');
  } finally { o2.sluit(); }
  const o3 = koppelOmgeving();
  try {
    o3.staat.verhalen[RA].datum_van = o3.staat.verhalen[RA].datum_tot = '2023-07-04';   // 2 dagen na het einde van de reis
    const u = o3.ml.koppel(false);
    assert.strictEqual(u.geen, 1); assert.strictEqual(stat(o3, o3.hid('reis', ENG)).status, 'actief');
  } finally { o3.sluit(); }
});

test('wv2732: opname zonder datum op dagniveau of zonder verhaal → niets (en later wel, als de datum er is)', () => {
  const o = koppelOmgeving();
  try {
    const ho = o.hid('opname', RA), hr = o.hid('reis', ENG);
    o.staat.verhalen[RA] = { titel: 'Regen', alineas: ['Het regende.'], datum_van: '2023-01-01', datum_tot: '2023-12-31', datum_precisie: 'jaar' };
    assert.deepStrictEqual(o.ml.koppel(false).acties, []);
    delete o.staat.verhalen[RA]; o.verder();
    assert.deepStrictEqual(o.ml.koppel(false).acties, []);
    assert.strictEqual(o.ing._db.prepare('SELECT count(*) n FROM ml_koppel').get().n, 0);
    assert.strictEqual(stat(o, hr).status, 'actief');
    assert.strictEqual(o.ml.wanneer(ho, { van: '2023-06-30' }).status, 200);   // David zet zelf een datum
    o.verder();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 0, 'zonder verhaal nog niet');
    o.staat.verhalen[RA] = { titel: 'Regen', alineas: ['Het regende.'] }; o.verder();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1, 'Davids datum telt');
  } finally { o.sluit(); }
});

test('wv2732: reis die pas later voorbij is → de opname wordt opnieuw beoordeeld en dan samengevoegd', () => {
  const o = omgeving();
  try {
    o.opname(RA, 'reizen', false);
    o.staat.verhalen[RA] = { titel: 'Kamperen', alineas: ['We kampeerden.'], datum_van: '2026-10-30', datum_tot: '2026-10-30', datum_precisie: 'dag' };
    o.reis('2026 - Proefkamp.md', 'reis', '2026-10-29 – 2026-10-31');   // vandaag = 31-10: nog niet voorbij
    o.ml.lijst();
    assert.strictEqual(o.ml.koppel(false).geen, 1);
    o.klok.t += 6 * 60000;
    // reisVandaag staat vast op 2026-10-31; zet de reis een dag eerder af
    o.reis('2026 - Proefkamp.md', 'reis', '2026-10-29 – 2026-10-30');
    o.ml.lijst();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1);
  } finally { o.sluit(); }
});

test('wv2732: is de opname weg, dan wordt de samengevoegde reis weer actief', () => {
  const o = koppelOmgeving();
  try {
    const hr = o.hid('reis', ENG);
    o.ml.koppel(false);
    o.ing._db.prepare("UPDATE ramble SET status = 'weg' WHERE ramble_id = ?").run(RA);
    o.ml.lijst();
    assert.deepStrictEqual({ ...stat(o, hr) }, { status: 'actief', bij: null });
  } finally { o.sluit(); }
  // review MOET 1: met een verhuisd album gaat het album mee terug
  const o2 = koppelOmgeving({ immich: { basis: 'https://immich.invalid', albums: async () => [] } });
  try {
    const db = o2.ing._db, ho = o2.hid('opname', RA), hr = o2.hid('reis', ENG);
    const FM = require(path.join(ROOT, 'memorylane-fotos.js'));
    db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', 50, '2026-10-31T00:00:00Z')").run(hr, FM.code('reis', ENG), '00000000-0000-4000-8000-0000000000c1');
    o2.ml.koppel(false);
    assert.strictEqual(db.prepare('SELECT hid FROM ml_album').get().hid, ho);
    db.prepare("UPDATE ramble SET status = 'weg' WHERE ramble_id = ?").run(RA);
    o2.ml.lijst();
    assert.strictEqual(stat(o2, hr).status, 'actief');
    assert.strictEqual(db.prepare('SELECT hid FROM ml_album').get().hid, hr, 'album terug bij de reis');
    assert.strictEqual(db.prepare('SELECT uitkomst FROM ml_koppel WHERE hid = ?').get(ho).uitkomst, 'losgemaakt');
  } finally { o2.sluit(); }
});

test('wv2732: album van de reis gaat naar de opname als die geen of een leeg album heeft, en bij losmaken terug', () => {
  const nepImmich = { basis: 'https://immich.invalid', albums: async () => [] };
  const o = koppelOmgeving({ immich: nepImmich });
  try {
    const db = o.ing._db, ho = o.hid('opname', RA), hr = o.hid('reis', ENG);
    const FM = require(path.join(ROOT, 'memorylane-fotos.js'));
    const ins = db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', ?, '2026-10-31T00:00:00Z')");
    ins.run(hr, FM.code('reis', ENG), '00000000-0000-4000-8000-0000000000a1', 50);
    ins.run(ho, FM.code('opname', RA), '00000000-0000-4000-8000-0000000000a2', 0);
    o.ml.koppel(false);
    assert.strictEqual(db.prepare('SELECT album_id FROM ml_album WHERE hid = ?').get(ho).album_id, '00000000-0000-4000-8000-0000000000a1');
    assert.strictEqual(db.prepare('SELECT count(*) n FROM ml_album WHERE hid = ?').get(hr).n, 0);
    assert.strictEqual(db.prepare('SELECT album_gezet FROM ml_koppel WHERE hid = ?').get(ho).album_gezet, 1);
    assert.strictEqual(o.ml.losmaken(hr).body.album, true);
    assert.strictEqual(db.prepare('SELECT album_id FROM ml_album WHERE hid = ?').get(hr).album_id, '00000000-0000-4000-8000-0000000000a1');
    assert.strictEqual(db.prepare('SELECT count(*) n FROM ml_album WHERE hid = ?').get(ho).n, 0, 'opname zonder rij; sync neemt zijn eigen album via de code over');
  } finally { o.sluit(); }
  const o2 = koppelOmgeving({ immich: nepImmich });
  try {
    const db = o2.ing._db, ho = o2.hid('opname', RA), hr = o2.hid('reis', ENG);
    const FM = require(path.join(ROOT, 'memorylane-fotos.js'));
    const ins = db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', ?, '2026-10-31T00:00:00Z')");
    ins.run(hr, FM.code('reis', ENG), '00000000-0000-4000-8000-0000000000b1', 50);
    ins.run(ho, FM.code('opname', RA), '00000000-0000-4000-8000-0000000000b2', 50);
    o2.ml.koppel(false);
    assert.strictEqual(stat(o2, hr).status, 'samengevoegd');
    assert.strictEqual(db.prepare('SELECT album_id FROM ml_album WHERE hid = ?').get(ho).album_id, '00000000-0000-4000-8000-0000000000b2', 'eigen album met foto\'s blijft');
    assert.strictEqual(db.prepare('SELECT album_gezet FROM ml_koppel WHERE hid = ?').get(ho).album_gezet, 0);
  } finally { o2.sluit(); }
});

test('wv2732: met de hand samengevoegd (status samengevoegd + bij, zonder koppelrij) is verborgen en los te maken', () => {
  const o = omgeving();
  try {
    o.reis('2023 - Proefreis Engeland.md', 'reis', '2023-06-29 – 2023-07-02');
    o.reis('2022 - Proefstad.md', 'reis', '2022-05-01 – 2022-05-04');
    o.ml.lijst();
    const a = o.hid('reis', ENG), b = o.hid('reis', '20_Prive/Reizen/2022 - Proefstad.md');
    o.ing._db.prepare("UPDATE ml_herinnering SET status = 'samengevoegd', bij = ? WHERE hid = ?").run(b, a);
    assert.deepStrictEqual(o.ml.lijst().body.herinneringen.map((h) => h.hid), [b]);
    assert.strictEqual(o.ml.losmaken(a).status, 200);
    assert.strictEqual(o.ml.lijst().body.herinneringen.length, 2);
  } finally { o.sluit(); }
});

// ── wv2932: een fotoalbum (los, google:…) waarvan de fotodata binnen de dagen van een reis vallen → bij de reis (verzonnen data) ──
const FM2932 = require(path.join(ROOT, 'memorylane-fotos.js'));
function albumOmgeving(extra) {
  const im = { basis: 'https://immich.invalid', albums: async () => im.lijst, albumSpoor: async (id) => im.spoor[id] || [], lijst: [], spoor: {} };
  const box = [];
  const o = omgeving(Object.assign({ immich: im, box: (t) => box.push(t) }, extra || {}));
  o.im = im; o.box = box;
  o.reis('2026 - Proefweekend Bergdorp.md', 'reis', '2026-10-16 – 2026-10-18');
  o.ml.lijst();
  o.verder = () => { o.klok.t += 11 * 60000; };
  let n = 0;
  // fotoalbum met n foto's op de gegeven dagen; spoor = rij in ml_fotospoor (zoals de sync hem rekent)
  o.album = (cat, dagen, opt) => {
    n++;
    const hid = 'h' + ('a932' + String(n).padStart(12, '0')), ref = 'google:' + ('b932' + String(n).padStart(12, '0'));
    const id = '00000000-0000-4000-8000-' + String(932000000000 + n);
    o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES (?, 'los', ?, ?, 0, 'actief', '2026-10-31T00:00:00Z', '2026-10-31T00:00:00Z')")
      .run(hid, ref, cat);
    o.ing._db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', ?, '2026-10-31T00:00:00Z')").run(hid, FM2932.code('los', ref), id, dagen.length);
    if (!(opt && opt.zonderSpoor)) {
      const u = FM2932.spoorUit(dagen.map((d) => ({ dag: d })));
      o.ing._db.prepare("INSERT INTO ml_fotospoor (hid, aantal_bij, fotos, met_dag, met_gps, van, tot, op) VALUES (?, ?, ?, ?, 0, ?, ?, '2026-10-31T00:00:00Z')").run(hid, dagen.length, u.fotos, u.met_dag, u.van, u.tot);
    }
    o.im.lijst.push({ id, naam: 'x', omschrijving: 'code ' + FM2932.code('los', ref), aantal: dagen.length, omslag: null });
    o.im.spoor[id] = dagen.map((d) => ({ dag: d }));
    return hid;
  };
  o.rel = '20_Prive/Reizen/2026 - Proefweekend Bergdorp.md';
  return o;
}
const WEEKEND = ['2026-10-16', '2026-10-17', '2026-10-17', '2026-10-18', '2026-10-19'];

test('wv2932: fotoalbum met fotodata binnen de reis (± 1 dag) → samengevoegd bij de reis; album verhuist; verborgen; losmaken zet alles terug', () => {
  const o = albumOmgeving();
  try {
    const db = o.ing._db, hr = o.hid('reis', o.rel), ha = o.album('reizen', WEEKEND);
    const d = o.ml.koppel(true);
    assert.deepStrictEqual(d.acties, [{ reis: hr, fotoalbums: [ha], uitkomst: 'samengevoegd', reden: '' }]);
    assert.strictEqual(stat(o, ha).status, 'actief', 'droog schrijft niets');
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1);
    assert.deepStrictEqual({ ...stat(o, ha) }, { status: 'samengevoegd', bij: hr });
    assert.strictEqual(stat(o, hr).status, 'actief', 'de reis blijft');
    assert.strictEqual(db.prepare('SELECT hid FROM ml_album WHERE sleutel = ?').get(FM2932.code('los', 'google:b932000000000001')).hid, hr, 'album nu bij de reis');
    const k = db.prepare('SELECT * FROM ml_koppel WHERE hid = ?').get(hr);
    assert.strictEqual(k.uitkomst, 'samengevoegd'); assert.strictEqual(k.kandidaat, ha); assert.strictEqual(k.album_gezet, 1); assert.strictEqual(k.titel_gezet, 0);
    assert.ok(!o.ml.lijst().body.herinneringen.some((h) => h.hid === ha), 'fotoalbum niet meer los te zien');
    assert.strictEqual(o.ml.reisKoppeling(o.rel).album.aantal, 5, 'Tripper: de reis heeft de foto\'s');
    for (const kr of M.PKRINGEN) assert.ok(!o.ml.publiekLijst(kr).some((x) => x.hid === ha), 'niet bij de bezoekers (' + kr + ')');
    assert.ok(o.ml.publiekLijst('familie').some((x) => x.hid === hr && x.open));
    o.verder(); assert.deepStrictEqual(o.ml.koppel(false).acties, [], 'tweede ronde: niets');
    const l = o.ml.losmaken(ha);
    assert.strictEqual(l.status, 200); assert.strictEqual(l.body.album, true); assert.strictEqual(l.body.bij, hr);
    assert.strictEqual(stat(o, ha).status, 'actief');
    assert.strictEqual(db.prepare('SELECT hid FROM ml_album WHERE sleutel = ?').get(FM2932.code('los', 'google:b932000000000001')).hid, ha, 'album terug');
    assert.strictEqual(db.prepare('SELECT uitkomst FROM ml_koppel WHERE hid = ?').get(hr).uitkomst, 'losgemaakt');
    o.verder(); assert.strictEqual(o.ml.koppel(false).samengevoegd, 0, 'losgemaakt = niet opnieuw');
  } finally { o.sluit(); }
});

test('wv2932: reis met een leeg eigen album: dat maakt plaats; fotodata buiten de reis of zonder spoor → niets', () => {
  const o = albumOmgeving();
  try {
    const db = o.ing._db, hr = o.hid('reis', o.rel);
    db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', 0, '2026-10-31T00:00:00Z')").run(hr, FM2932.code('reis', o.rel), '00000000-0000-4000-8000-000000000932');
    const buiten = o.album('reizen', ['2026-10-16', '2026-10-18', '2026-10-20', '2026-10-20']);   // tot 20-10 = 2 dagen na de reis
    const zonder = o.album('reizen', WEEKEND, { zonderSpoor: true });
    assert.deepStrictEqual(o.ml.koppel(false).acties, []);
    assert.strictEqual(stat(o, buiten).status, 'actief'); assert.strictEqual(stat(o, zonder).status, 'actief');
    db.prepare('UPDATE ml_fotospoor SET tot = ? WHERE hid = ?').run('2026-10-19', buiten);
    o.verder();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1, 'nu binnen ± 1 dag');
    assert.strictEqual(db.prepare('SELECT album_id FROM ml_album WHERE hid = ?').get(hr).album_id, '00000000-0000-4000-8000-932000000001', 'leeg album van de reis maakt plaats');
  } finally { o.sluit(); }
});

test('wv2932: twijfel → niets samengevoegd en één box-rij per reisperiode (twee albums, album bij twee reizen, stukken, zichtbaar, kring, reis met foto\'s)', () => {
  const o = albumOmgeving();
  try {
    const hr = o.hid('reis', o.rel), a1 = o.album('reizen', WEEKEND), a2 = o.album('reizen', WEEKEND);
    const u = o.ml.koppel(false);
    assert.strictEqual(u.twijfel, 1); assert.strictEqual(u.acties[0].reden, '2 fotoalbums');
    assert.strictEqual(stat(o, a1).status, 'actief'); assert.strictEqual(stat(o, a2).status, 'actief');
    assert.strictEqual(o.box.length, 1); assert.ok(o.box[0].includes(hr) && /wv2932/.test(o.box[0]));
    assert.ok(!/Proef|Bergdorp/.test(o.box[0]), 'geen titels in de box');
    o.verder(); o.ml.koppel(false); assert.strictEqual(o.box.length, 1, 'niet elke ronde');
  } finally { o.sluit(); }
  const gevallen = [
    ['fotoalbum past bij meer reizen', (o) => { o.reis('2026 - Proefweekend Dal.md', 'reis', '2026-10-17 – 2026-10-19'); o.ml.lijst(); }],
    ['fotoalbum heeft eigen stukken', (o, ha) => assert.strictEqual(o.ml.tekst(ha, { tekst: 'Het sneeuwde.' }).status, 200)],
    ['fotoalbum staat zichtbaar gezet', (o, ha) => assert.strictEqual(o.ml.kring(ha, { kring: 'shizzle', aan: true }).status, 200)],
    ['reis is zichtbaar waar het fotoalbum dat niet is', (o, ha) => o.ing._db.prepare('UPDATE ml_herinnering SET categorie = NULL WHERE hid = ?').run(ha)],
    ['reis heeft al foto\'s', (o, ha, hr) => o.ing._db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, gemaakt_op) VALUES (?, ?, ?, 'actief', 7, '2026-10-31T00:00:00Z')").run(hr, FM2932.code('reis', o.rel), '00000000-0000-4000-8000-000000000933')],
  ];
  for (const [reden, zet] of gevallen) {
    const o = albumOmgeving();
    try {
      const hr = o.hid('reis', o.rel), ha = o.album('reizen', WEEKEND);
      zet(o, ha, hr);
      const u = o.ml.koppel(false);
      const a = u.acties.find((x) => x.reis === hr);
      assert.strictEqual(a.uitkomst, 'twijfel', reden); assert.strictEqual(a.reden, reden);
      assert.strictEqual(stat(o, ha).status, 'actief', reden);
    } finally { o.sluit(); }
  }
});

test('wv2932: uitkomst wacht (machinekamer) houdt het paar vast; rij weg → de volgende ronde voegt samen', () => {
  const o = albumOmgeving();
  try {
    const db = o.ing._db, hr = o.hid('reis', o.rel), ha = o.album('reizen', WEEKEND);
    db.prepare("INSERT INTO ml_koppel (hid, sleutel, uitkomst, kandidaat, titel_gezet, album_gezet, op) VALUES (?, 'x', 'wacht', ?, 0, 0, 'nu')").run(hr, ha);
    assert.deepStrictEqual(o.ml.koppel(false).acties, []);
    assert.strictEqual(stat(o, ha).status, 'actief');
    // review MOET 1: het vastgehouden album gaat ook niet bij een andere reis of een opname
    o.reis('2026 - Proefweekend Dal.md', 'reis', '2026-10-15 – 2026-10-19'); o.ml.lijst(); o.verder();
    assert.ok(!o.ml.koppel(false).acties.some((x) => (x.fotoalbums || []).includes(ha)), 'andere reis: niet');
    o.opname(RA, 'reizen', false);
    o.staat.verhalen[RA] = { titel: 'Sneeuw', alineas: ['Het sneeuwde.'], datum_van: '2026-10-17', datum_tot: '2026-10-17', datum_precisie: 'dag' };
    o.ml.lijst(); o.verder();
    const op = o.ml.koppel(false).acties.find((x) => x.opname);
    assert.ok(op && op.uitkomst !== 'samengevoegd'); assert.strictEqual(stat(o, ha).status, 'actief');
    db.prepare('DELETE FROM ml_koppel').run();
    fs.rmSync(path.join(o.vault, '20_Prive/Reizen/2026 - Proefweekend Dal.md')); o.ing._db.prepare('UPDATE ramble SET status = ? WHERE ramble_id = ?').run('weg', RA);
    o.ml.lijst(); o.verder();
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1);
    assert.deepStrictEqual({ ...stat(o, ha) }, { status: 'samengevoegd', bij: hr });
  } finally { o.sluit(); }
});

test('wv2932: de sync rekent het fotospoor ook voor een fotoalbum buiten Reizen (niet bij gevoelig); daarna vanzelf bij de reis', async () => {
  const o = albumOmgeving();
  try {
    const hr = o.hid('reis', o.rel), ha = o.album('shizzle', WEEKEND, { zonderSpoor: true }), hg = o.album('shizzle', WEEKEND, { zonderSpoor: true });
    o.ing._db.prepare('UPDATE ml_herinnering SET gevoelig = 1 WHERE hid = ?').run(hg);
    assert.strictEqual(o.ml._F.spoor(ha), null);
    await o.ml.fotoSync(true);
    assert.strictEqual(o.ml._F.spoor(ha).van, '2026-10-16'); assert.strictEqual(o.ml._F.spoor(ha).tot, '2026-10-19');
    assert.strictEqual(o.ml._F.spoor(hg), null, 'gevoelig: geen spoor');
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1);
    assert.deepStrictEqual({ ...stat(o, ha) }, { status: 'samengevoegd', bij: hr });
    assert.strictEqual(o.ml.fotoReizen().length, 0, 'fotoReizen blijft alleen Reizen');
  } finally { o.sluit(); }
});

test('wv2932: een reis met een samengevoegd fotoalbum gaat niet vanzelf bij een opname (twijfel)', () => {
  const o = albumOmgeving();
  try {
    const hr = o.hid('reis', o.rel), ha = o.album('reizen', WEEKEND);
    assert.strictEqual(o.ml.koppel(false).samengevoegd, 1);
    o.opname(RA, 'reizen', false);
    o.staat.verhalen[RA] = { titel: 'Sneeuw', alineas: ['Het sneeuwde.'], datum_van: '2026-10-17', datum_tot: '2026-10-17', datum_precisie: 'dag' };
    o.ml.lijst(); o.verder();
    const u = o.ml.koppel(false);
    assert.strictEqual(u.acties[0].uitkomst, 'twijfel'); assert.strictEqual(u.acties[0].reden, 'kandidaat heeft al een samengevoegd fotoalbum');
    assert.strictEqual(stat(o, hr).status, 'actief'); assert.strictEqual(stat(o, ha).status, 'samengevoegd');
  } finally { o.sluit(); }
});

test('wv3264 Levenskalender: lijst geeft precisie, video, stem, kring en punt bij David; toonmodus zonder stem, kring en punt', async () => {
  const o = omgeving();
  try {
    o.opname(RA, 'gezin', false); o.opname(RB, 'gezin', false);
    o.staat.verhalen[RB] = { titel: 'Regen in Proefdorp', alineas: ['Het regende.'], datum_van: '1995-01-01', datum_tot: '1995-12-31', datum_precisie: 'jaar' };
    o.reis('2022 - Proefstad.md', 'reis', '2022-05-01 – 2022-05-04');
    o.ml.lijst();
    const ha = o.hid('opname', RA), hb = o.hid('opname', RB), hr = o.hid('reis', '20_Prive/Reizen/2022 - Proefstad.md');
    assert.strictEqual(o.ml.wanneer(ha, { van: '2001-07' }).status, 200);
    const l = o.ml.lijst().body.herinneringen, k = (h) => l.find((x) => x.hid === h);
    assert.strictEqual(k(ha).precisie, 'maand'); assert.strictEqual(k(hb).precisie, 'jaar'); assert.strictEqual(k(hr).precisie, 'dag');
    for (const h of l) {
      assert.ok(h.video === null || typeof h.video === 'number', 'video = aantal of null');
      assert.strictEqual(typeof h.stem, 'boolean');
      assert.deepStrictEqual(Object.keys(h.kring).sort(), ['familie', 'shizzle']);
      assert.ok('punt' in h);
      assert.ok(typeof h.nieuw_op === 'string' && !Number.isNaN(Date.parse(h.nieuw_op)), 'wv3265: nieuw_op = tijdstip');
    }
    assert.strictEqual(k(hb).stem, false, 'zonder vertelling geen stem');
    const t = o.ml.lijst({ toon: true }).body.herinneringen;
    assert.ok(t.length > 0);
    for (const h of t) {
      for (const w of ['stem', 'kring', 'punt', 'nieuw_op']) assert.ok(!(w in h), 'toonlijst heeft geen ' + w);
      assert.ok('precisie' in h && 'video' in h);
    }
  } finally { o.sluit(); }
});

test('wv4117 (2C65): lijst geeft bij David de fotodagen uit het fotospoor; toonmodus en bezoekers niet', () => {
  const o = albumOmgeving();
  try {
    const ha = o.album('gezin', ['2019-07-03', '2019-07-04', '2019-07-04', '2019-07-05']), hz = o.album('gezin', ['2019-08-01'], { zonderSpoor: true });
    const l = o.ml.lijst().body.herinneringen, k = (h) => l.find((x) => x.hid === h);
    assert.deepStrictEqual(k(ha).fotodagen, { van: '2019-07-03', tot: '2019-07-05' });
    assert.strictEqual(k(hz).fotodagen, null, 'zonder fotospoor: null');
    assert.strictEqual(k(o.hid('reis', o.rel)).fotodagen, null, 'reis zonder album: null');
    for (const h of o.ml.lijst({ toon: true }).body.herinneringen) assert.ok(!('fotodagen' in h), 'toonlijst heeft geen fotodagen');
    for (const kr of M.PKRINGEN) for (const x of o.ml.publiekLijst(kr)) assert.ok(!(x.item && 'fotodagen' in x.item), 'bezoekers krijgen geen fotodagen (' + kr + ')');
  } finally { o.sluit(); }
});

// ── wv5085: De straat ──
function straatOmgeving() {
  const bron = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-panden-toets-'));
  const o = omgeving({ wereldBron: bron }), t = '2026-10-31T10:00:00Z';
  const ins = o.ing._db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES (?, 'los', ?, ?, ?, ?, ?, ?)");
  const zet = (n, cat, gev, status) => { const h = 'h' + String(n).padStart(16, '0'); ins.run(h, 'google:' + String(n).padStart(16, '0'), cat, gev || 0, status || 'actief', t, t); return h; };
  return Object.assign(o, { bron, zet, pandVan: (h) => o.ml.lijst().body.herinneringen.find((x) => x.hid === h).pand,
    begin: (j) => { fs.writeFileSync(path.join(bron, 'panden.json'), typeof j === 'string' ? j : JSON.stringify(j)); o.klok.t += 31000; },
    kopie: () => JSON.parse(fs.readFileSync(path.join(bron, 'panden-nu.json'), 'utf8')),
    klaar: () => { o.sluit(); fs.rmSync(bron, { recursive: true, force: true }); } });
}

test('wv5085 De straat: categorie, dan de beginindeling, dan Davids keuze; wissen valt terug; blijft staan na een herstart', () => {
  const o = straatOmgeving();
  try {
    const van = { reizen: 'station', shizzle: 'cafe', gezin: 'thuis', familie: 'ouders', overig: 'thuis', prive: 'thuis' };
    Object.keys(van).forEach((c, i) => { assert.strictEqual(o.pandVan(o.zet(i + 1, c, c === 'prive' ? 1 : 0)), van[c], c); });
    const a = o.zet(20, 'reizen'), b = o.zet(21, null);
    assert.strictEqual(o.pandVan(b), 'thuis', 'zonder categorie');
    o.begin({ [a]: { pand: 'praktijk', twijfel: false }, [b]: { pand: 'paleis' }, geen_hid: { pand: 'cafe' } });
    assert.strictEqual(o.pandVan(a), 'praktijk'); assert.strictEqual(o.pandVan(b), 'thuis', 'onbekend pand in de beginindeling telt niet');
    const oud = o.ing._db.prepare('SELECT gewijzigd, categorie, kring_familie FROM ml_herinnering WHERE hid = ?').get(a);
    assert.deepStrictEqual(o.ml.pand(a, { pand: 'ouders' }), { status: 200, body: { ok: true, pand: 'ouders' } });
    assert.strictEqual(o.pandVan(a), 'ouders');
    assert.deepStrictEqual({ ...o.ing._db.prepare('SELECT gewijzigd, categorie, kring_familie FROM ml_herinnering WHERE hid = ?').get(a) }, { ...oud }, 'niets anders verandert');
    const m2 = M.maak({ db: o.ing._db, vault: o.vault, vv: VV, dir: o.hdir, marker: P, categorieen: H.CATEGORIEEN, nu: () => o.klok.t, wereldBron: o.bron });
    assert.strictEqual(m2.lijst().body.herinneringen.find((h) => h.hid === a).pand, 'ouders');
    assert.deepStrictEqual(o.ml.pand(a, { pand: null }).body, { ok: true, pand: 'praktijk' });
    fs.unlinkSync(path.join(o.bron, 'panden.json')); o.klok.t += 31000;
    assert.strictEqual(o.pandVan(a), 'station', 'zonder beginindeling de categorie');
    assert.deepStrictEqual(o.fouten, []);
  } finally { o.klaar(); }
});

test('wv5085 De straat: ongeldig 400, onbekend 404, toonmodus dicht; toonlijst en bezoekers krijgen geen pand', () => {
  const o = straatOmgeving();
  try {
    const a = o.zet(1, 'gezin'), weg = o.zet(2, 'gezin', 0, 'weg');
    for (const d of [{ pand: 'paleis' }, { pand: '' }, { pand: ['cafe'] }, { pand: 1 }, {}, null, undefined]) assert.strictEqual(o.ml.pand(a, d).status, 400);
    for (const h of [weg, 'h00000000000000ff', '../x', null]) assert.strictEqual(o.ml.pand(h, { pand: 'cafe' }).status, 404);
    assert.strictEqual(o.ml.pand(a, { pand: 'cafe' }, { toon: true }).status, 404);
    assert.strictEqual(o.pandVan(a), 'thuis', 'niets bewaard');
    o.ml.pand(a, { pand: 'cafe' }); o.ml.kring(a, { kring: 'familie', aan: true });
    const t = o.ml.lijst({ toon: true }).body.herinneringen; assert.strictEqual(t.length, 1); assert.ok(!('pand' in t[0]));
    assert.ok(!('pand' in o.ml.detail(a, { toon: true }).body.herinnering));
    const p = o.ml.publiekLijst('familie').filter((x) => x.item); assert.strictEqual(p.length, 1); assert.ok(!('pand' in p[0].item) && !('pand' in p[0]));
    const { ML_TOON_ROUTES } = (() => { const s = require('./server-bron.js').plat(); return { ML_TOON_ROUTES: new Function('return ' + /const ML_TOON_ROUTES = (\[[\s\S]*?\]);/.exec(s)[1])() }; })();
    assert.ok(!ML_TOON_ROUTES.some((r) => r.test('POST /app/memorylane/h/' + a + '/pand')), 'de poort houdt de route in de toonmodus dicht');
  } finally { o.klaar(); }
});

test('wv5085 De straat: een kapotte panden.json breekt de lijst niet, de laatste goede indeling blijft, één logregel zonder inhoud', () => {
  const o = straatOmgeving();
  try {
    const a = o.zet(1, 'gezin');
    o.begin('{"' + a + '": {"pa');
    assert.strictEqual(o.pandVan(a), 'thuis'); o.klok.t += 31000; assert.strictEqual(o.pandVan(a), 'thuis');
    assert.deepStrictEqual(o.fouten, ['ml-panden: panden.json onleesbaar']);
    o.begin({ [a]: { pand: 'cafe' } }); assert.strictEqual(o.pandVan(a), 'cafe');
    for (const x of ['[1, 2]', 'null', '{"kapot']) { o.begin(x); assert.strictEqual(o.pandVan(a), 'cafe', x); }
    o.begin({ [a]: null }); assert.strictEqual(o.pandVan(a), 'thuis');
  } finally { o.klaar(); }
});

test('wv5085 De straat: panden-nu.json volgt elke keuze en de tik, zonder restjes; lukt schrijven niet, dan blijft de keuze', async () => {
  const o = straatOmgeving();
  try {
    const a = o.zet(1, 'gezin'), b = o.zet(2, 'reizen'); o.zet(3, 'gezin', 0, 'afgewezen'); o.zet(4, 'gezin', 0, 'samengevoegd'); o.zet(5, 'gezin', 0, 'weg');
    o.ing._db.prepare("UPDATE ml_herinnering SET bij = ? WHERE status = 'samengevoegd'").run(a);
    o.ml.pand(a, { pand: 'cafe' });
    assert.deepStrictEqual(o.kopie(), { [a]: { pand: 'cafe' }, [b]: { pand: 'station' } });
    const pad = path.join(o.bron, 'panden-nu.json'), ino = fs.statSync(pad).ino;
    assert.strictEqual(fs.statSync(pad).mode & 0o777, 0o600);
    await o.ml.tik(); assert.strictEqual(fs.statSync(pad).ino, ino, 'gelijk = niet opnieuw geschreven');
    const c = o.zet(6, 'familie'); await o.ml.tik(); assert.deepStrictEqual(o.kopie()[c], { pand: 'ouders' }, 'nieuwe herinnering via de tik');
    assert.deepStrictEqual(fs.readdirSync(o.bron), ['panden-nu.json']);
    fs.rmSync(o.bron, { recursive: true });
    assert.strictEqual(o.ml.pand(b, { pand: 'thuis' }).status, 200); await o.ml.tik();
    assert.strictEqual(o.pandVan(b), 'thuis');
    assert.deepStrictEqual(o.fouten.filter((x) => /^ml-panden/.test(x)).length, 1, 'één logregel, niet elke minuut');
    assert.strictEqual(o.ml.info().panden.gekozen, 2); assert.strictEqual(o.ml.info().panden.kopie_fout, 'ENOENT');
  } finally { o.klaar(); }
});

test('wv5085 server.js: POST …/pand komt met de toonmodus van dit apparaat bij de module uit', async () => {
  const s = require('./server-bron.js').plat(), i = s.indexOf('async function appMemorylane('), e = s.indexOf('// ── einde MemoryLane delen ──', i); assert.ok(i > 0 && e > i);
  const roep = [], nep = { pand: (...x) => { roep.push(x); return { status: 200, body: { ok: true, pand: 'cafe' } }; } };
  const f = new Function('memorylaneDelen', 'mlHuis', 'memorylanePubliek', 'mlToonAan', 'appTeller', 'appStuur', 'appWeiger', 'logError', s.slice(i, e) + '\nreturn appMemorylane;')(nep, null, null, (id) => id === 'toon', () => true, (res, st, b) => ({ st, b }), (res, st) => ({ st }), () => {});
  const r = 'POST /app/memorylane/h/h0000000000000001/pand', d = { pand: 'cafe' };
  assert.deepStrictEqual(await f({}, { _app: {} }, { id: 'x' }, {}, r, d), { st: 200, b: { ok: true, pand: 'cafe' } });
  await f({}, { _app: {} }, { id: 'toon' }, {}, r, d);
  assert.deepStrictEqual(roep, [['h0000000000000001', d, { toon: false }], ['h0000000000000001', d, { toon: true }]]);
  assert.strictEqual((await f({}, { _app: {} }, { id: 'x' }, {}, 'POST /app/memorylane/h/x/pand', d)).st, 404);
});

// ── wv5128: de muurfoto en Wie is wie ──
const G1 = '11111111-1111-4111-8111-111111111111', G2 = '22222222-2222-4222-8222-222222222222', FO = '33333333-3333-4333-8333-333333333333', FM = '44444444-4444-4444-8444-444444444444';
function gezichtOmgeving() {
  const gevraagd = [], bron = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-gezicht-toets-'));
  const im = { basis: 'https://immich.invalid', albums: async () => [], albumFotos: async () => [{ id: FO, beeld: true, ratio: 1.5 }, { id: FM, beeld: true, ratio: 1.3 }], albumSpoor: async () => [], beeld: async (id, maat) => { gevraagd.push(id + '/' + maat); return { mime: 'image/webp', data: Buffer.from('x') }; } };
  const o = omgeving({ wereldBron: bron, immich: im }), t = '2026-10-31T10:00:00Z', db = o.ing._db;
  const zet = (n, cat) => { const h = 'h' + String(n).padStart(16, '0'); db.prepare("INSERT INTO ml_herinnering (hid, soort, ref, categorie, gevoelig, status, aangemaakt, gewijzigd) VALUES (?, 'los', ?, ?, 0, 'actief', ?, ?)").run(h, 'google:' + h.slice(1), cat, t, t);
    db.prepare("INSERT INTO ml_album (hid, sleutel, album_id, status, aantal, omslag, gemaakt_op) VALUES (?, ?, ?, 'actief', 2, ?, ?)").run(h, 'k' + n, String(n).padStart(8, '0') + '-0000-4000-8000-000000000000', FO, t); return h; };
  const schrijf = (naam, j) => { fs.writeFileSync(path.join(bron, naam), typeof j === 'string' ? j : JSON.stringify(j)); o.klok.t += 31000; };
  return Object.assign(o, { gevraagd, bron, zet, schrijf, van: (h, opt) => o.ml.lijst(opt).body.herinneringen.find((x) => x.hid === h), klaar: () => { o.sluit(); fs.rmSync(bron, { recursive: true, force: true }); } });
}
test('wv5128 muurfoto: alleen in Davids eigen weergave; zijn eigen gevel wint; toonmodus en bezoekers houden de omslag', async () => {
  const o = gezichtOmgeving();
  try {
    const a = o.zet(1, 'gezin'), b = o.zet(2, 'gezin');
    assert.strictEqual(o.van(a).album.gevel, FO);
    o.schrijf('muur.json', { [a]: FM, [b]: 'geen-id', onzin: FM });
    assert.strictEqual(o.van(a).album.gevel, FM); assert.strictEqual(o.van(b).album.gevel, FO);
    assert.strictEqual((await o.ml.fotos(a)).body.album.gevel, FM);
    assert.deepStrictEqual((await o.ml.omslagen()).map((x) => x.asset).sort(), [FO, FM].sort());
    o.gevraagd.length = 0; await o.ml.gevelBeeld(a); assert.deepStrictEqual(o.gevraagd, [FM + '/klein']);
    o.gevraagd.length = 0; assert.strictEqual((await o.ml.foto(FM, 'groot')).status, 200); assert.deepStrictEqual(o.gevraagd, [FM + '/groot']);
    // naar buiten en in de toonmodus: precies zoals het was
    o.ml.kring(a, { kring: 'familie', aan: true });
    assert.ok(!JSON.stringify(o.ml.lijst({ toon: true }).body).includes(FM));
    assert.strictEqual((await o.ml.fotos(a, { kring: 'familie' })).body.album.gevel, FO); assert.strictEqual((await o.ml.fotos(a, { toon: true })).body.album.gevel, FO);
    o.gevraagd.length = 0; await o.ml.gevelBeeld(a, { kring: 'familie' }); await o.ml.gevelBeeld(a, { toon: true }); assert.deepStrictEqual(o.gevraagd, [FO + '/klein', FO + '/klein']);
    const p = o.ml.publiekLijst('familie').filter((x) => x.item); assert.strictEqual(p.length, 1); assert.ok(!JSON.stringify(p).includes(FM));
    // Davids eigen gevel wint
    o.schrijf('muur.json', { [a]: FO }); assert.strictEqual((await o.ml.gevel(a, { asset: FM })).status, 200);
    assert.strictEqual(o.van(a).album.gevel, FM);
    o.schrijf('muur.json', '{"kapot'); assert.strictEqual(o.van(a).album.gevel, FM);
  } finally { o.klaar(); }
});
test('wv5128 Wie is wie: naam geven, dezelfde naam voegt groepen samen, overslaan, leegmaken; niets in de toonmodus of naar bezoekers', () => {
  const o = gezichtOmgeving();
  try {
    const a = o.zet(1, 'gezin'), b = o.zet(2, 'gezin');
    fs.mkdirSync(path.join(o.bron, 'gezichten')); for (const g of [G1, G2]) fs.writeFileSync(path.join(o.bron, 'gezichten', g + '.webp'), 'beeld');
    o.schrijf('gezichten.json', { groepen: [{ id: G1, n: 9, her: { [a]: 3 }, voorstel: ['Verzonnen'], zoals: null }, { id: G2, n: 4, her: { [a]: 1, [b]: 2 }, voorstel: [], zoals: G1 }, { id: 'stuk', her: {} }] });
    let r = o.ml.gezichten().body.groepen; assert.deepStrictEqual(r.map((g) => [g.fotos, g.herinneringen, g.naam, g.overgeslagen, g.voorstel]), [[9, 1, null, false, ['Verzonnen']], [4, 2, null, false, []]]);
    assert.ok(!('gezien' in o.van(a)));
    r = o.ml.gezicht({ groep: G1, naam: '  Tante\n Test ' }).body.groepen; assert.strictEqual(r[0].naam, 'Tante Test'); assert.deepStrictEqual(r[1].voorstel, ['Tante Test'], 'lijkt op een groep met naam');
    assert.deepStrictEqual(o.van(a).gezien, ['Tante Test']); assert.ok(!('gezien' in o.van(b)));
    o.ml.gezicht({ groep: G2, naam: 'Tante Test' }); assert.deepStrictEqual(o.van(a).gezien, ['Tante Test']); assert.deepStrictEqual(o.van(b).gezien, ['Tante Test']);
    o.ml.gezicht({ groep: G2, naam: '' }); assert.ok(!('gezien' in o.van(b))); assert.strictEqual(o.ml.gezichten().body.groepen[1].overgeslagen, true);
    o.ml.gezicht({ groep: G2, naam: null }); assert.strictEqual(o.ml.gezichten().body.groepen[1].overgeslagen, false);
    for (const d of [null, {}, { groep: 'x', naam: 'A' }, { groep: FO, naam: 'A' }]) assert.strictEqual(o.ml.gezicht(d).status, 404);
    for (const naam of [undefined, 5, 'x'.repeat(61)]) assert.strictEqual(o.ml.gezicht({ groep: G1, naam }).status, 400);
    assert.strictEqual(o.ml.gezichten({ toon: true }).status, 403); assert.strictEqual(o.ml.gezicht({ groep: G1, naam: 'B' }, { toon: true }).status, 403);
    o.ml.kring(a, { kring: 'familie', aan: true });
    for (const x of [o.ml.lijst({ toon: true }).body, o.ml.publiekLijst('familie'), o.ml.detail(a, { kring: 'familie' }).body, o.ml.detail(a, { toon: true }).body]) assert.ok(!JSON.stringify(x).includes('Tante Test'));
    const s = require('./server-bron.js').plat(), T = new Function('return ' + /const ML_TOON_ROUTES = (\[[\s\S]*?\]);/.exec(s)[1])();
    for (const x of ['GET /app/memorylane/gezichten', 'POST /app/memorylane/gezicht']) { assert.ok(s.includes("route === '" + x + "'")); assert.ok(!T.some((q) => q.test(x)), x); }
  } finally { o.klaar(); }
});
