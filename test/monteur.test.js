'use strict';
// toets van monteur.js (wv5350) met een verzonnen boekje; draait met node --test
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const M = require('../monteur.js');
function opzet(antw, extra) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'monteur-toets-')), { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(path.join(map, 'handboek.sqlite'));
  d.exec("create table pagina(id integer primary key, bron text, bestand text, pagina integer, titel text, tekst text, ocr integer); create virtual table zoek using fts5(titel, tekst, content='pagina', content_rowid='id', tokenize='porter unicode61');");
  const z = d.prepare('insert into pagina values(?,?,?,?,?,?,0)');
  [[1, 'eu2001', 'extra/eu2001.pdf', 7, 'Steel Wheel', 'Wheel nut tightening torque: 88 N·m WT-5'], [2, 'us1999', 'pdf/a/US1.pdf', 2, 'Engine', 'Cylinder head bolt torque 29 N·m'],
    [3, 'eu2001', 'extra/eu2001.pdf', 9, 'Mechanical', 'Valve clearance intake 0.20 mm ME(SOHC)-28'], [4, 'om1998', 'extra/om1998.pdf', 3, 'Overheating', 'If the engine overheats, pull off the road']].forEach((r) => z.run(...r));
  d.exec("insert into zoek(zoek) values('rebuild')"); d.close();
  fs.writeFileSync(path.join(map, 'kaarten.json'), JSON.stringify({ versie: 1, bijgewerkt: '2026-01-01', kort: '', bronnen: { eu2001: { naam: 'Europa', kort: 'EU' }, us1999: { naam: 'VS' }, om1998: { naam: 'Boekje' } },
    kaarten: [{ id: 'banden', titel: 'Banden', regels: [{ wat: 'Moeren', waarde: '88 Nm', zeker: 'zeker', uitleg: '', bron: [{ b: 'eu2001', p: 7 }] }] }], stappen: [{ id: 'heet', titel: 'Heet', stop: 'Stop nu.', stappen: [{ t: 'Aan de kant.' }] }] }));
  const ber = [], fouten = []; let n = 0;
  const m = M.maak(Object.assign({ map, nu: () => 1.8e12 + n++, claude: async (s, p, x, o) => { ber.push({ s, p, o }); return antw(ber.length, p, o); }, whisper: async () => 'hoe vast de moeren', fout: (w, e) => fouten.push(e.message) }, extra || {}));
  return { m, map, ber, fouten, weg: () => fs.rmSync(map, { recursive: true, force: true }) };
}
const ok = (data) => ({ ok: true, data });
test('twee stappen: zoekwoorden, dan antwoord met de pagina erbij', async () => {
  const t = opzet((n) => n === 1 ? ok({ zoek: ['wheel nut torque'] }) : ok({ stop: '', nu: ['88 Nm.'], waarom: '', zeker: 'zeker', bronnen: [1, 'kaart:banden', 99, 'kaart:onzin', '../../etc'] }));
  const r = await t.m.vraag({ tekst: 'hoe vast?' });
  assert.equal(r.antwoord.zeker, 'zeker'); assert.equal(r.antwoord.bronnen.length, 2); assert.equal(r.antwoord.bronnen[0].pagina, 7); assert.equal(r.antwoord.bronnen[1].kaart, 'banden');
  assert.match(t.ber[1].p, /88 N·m/); assert.equal(t.m.gesprek().length, 1); t.weg();
});
test('zonder bron of alleen uit het Amerikaanse boek is niets zeker; motorblok 2001 hooguit onzeker', () => {
  const t = opzet(() => null), P = t.m.zoekPaginas(['cylinder head bolt torque', 'valve clearance']);
  const us = P.findIndex((x) => x.id === 2) + 1, me = P.findIndex((x) => x.id === 3) + 1; assert.ok(us && me);
  assert.equal(t.m.keur({ nu: ['x'], zeker: 'zeker', bronnen: [] }, P).zeker, 'onzeker');
  assert.equal(t.m.keur({ nu: ['x'], zeker: 'zeker', bronnen: [us] }, P).zeker, 'onzeker');
  const k = t.m.keur({ nu: ['x'], zeker: 'waarschijnlijk', bronnen: [me] }, P); assert.equal(k.zeker, 'onzeker'); assert.ok(k.twijfel);
  assert.equal(t.m.keur({ nu: [] }, P), null); assert.equal(t.m.keur(null, P), null); assert.equal(t.m.keur({ nu: ['x'], zeker: 'heel zeker' }, P).zeker, 'onzeker'); t.weg();
});
test('model weg: het vaste stappenplan met de stopregel, en de fout wordt gemeld', async () => {
  const t = opzet(() => ({ ok: false, fout: 'geen ruimte' })); const r = await t.m.vraag({ tekst: 'hij kookt, wordt heet' });
  assert.equal(r.antwoord.stop, 'Stop nu.'); assert.equal(r.antwoord.plan, 'heet'); assert.equal(r.antwoord.terugval, true); assert.equal(t.fouten.length, 1);
  const r2 = await t.m.vraag({ tekst: 'iets heel anders' }); assert.equal(r2.antwoord.zeker, 'onzeker'); t.weg();
});
test('zonder model: een lekkende band is een band, een andere lekkage niet', () => {
  const t = opzet(() => null), f = path.join(t.map, 'kaarten.json'), k = JSON.parse(fs.readFileSync(f, 'utf8')); k.stappen.push({ id: 'band', titel: 'Band', stappen: [] }, { id: 'lek', titel: 'Lek', stappen: [] }); fs.writeFileSync(f, JSON.stringify(k)); fs.utimesSync(f, 2e9, 2e9);
  for (const [v, id] of [['mijn band lekt', 'band'], ['lekke band', 'band'], ['er lekt iets groens', 'lek'], ['lek in de radiateur', 'lek']]) assert.equal(t.m.planVan(v).id, id, v); t.weg();
});
test('zoekwoorden kunnen de zoektaal niet openbreken; Nederlands vindt Engels', () => {
  const t = opzet(() => null); assert.equal(M.ftsVan('wheel" OR titel:* NEAR(' ), '"wheel" "or" "titel" "near"'); assert.deepEqual(t.m.zoek('" * ('), []);
  assert.ok(t.m.zoek('hoe vast zit het wiel').some((x) => x.id === 1)); assert.equal(t.m.paginaTekst("1' or 1=1"), null); t.weg();
});
test('geluid: regelmaat gemeten, spectrum mee als laatste plaatje, stilte en onzin geweigerd in gewone taal', async () => {
  const hz = 16000, pcm = Buffer.alloc(hz * 2 * 4); for (let i = 0; i < hz * 4; i++) pcm.writeInt16LE(i % 1600 < 80 ? (i % 2 ? 12000 : -12000) : 0, i * 2);   // 10 tikken per seconde
  const png = Buffer.alloc(2000, 1), t = opzet((n) => n === 1 ? ok({ zoek: ['wheel nut'] }) : ok({ nu: ['Luister.'], zeker: 'onzeker', bronnen: [] }), { sh: async (c, a) => ({ code: 0, uit: a.join(' ').includes('showspectrumpic') ? png : pcm, fout: '' }) });
  const r = await t.m.vraag({ geluid: Buffer.from('x') }); assert.ok(Math.abs(r.geluid.per_seconde - 10) < 0.6, String(r.geluid.per_seconde)); assert.equal(t.ber[1].o.beelden.length, 1); assert.equal(t.ber[0].o.beelden.length, 0); t.weg();
  const u = opzet(() => null, { sh: async () => ({ code: 1, uit: Buffer.alloc(0), fout: 'x' }) }); await assert.rejects(u.m.vraag({ geluid: Buffer.from('x') }), (e) => e.david === true); await assert.rejects(u.m.vraag({}), (e) => e.david === true); u.weg();
});
test('spraak wordt tekst; het gesprek van zojuist gaat mee, dat van gisteren niet', async () => {
  let klok = 1.8e12; const t = opzet((n) => n % 2 ? ok({ zoek: ['wheel nut'] }) : ok({ nu: ['88 Nm.'], zeker: 'zeker', bronnen: ['kaart:banden'], weer: 'Welke velg?' }), { nu: () => klok++, sh: async () => ({ code: 0, uit: Buffer.alloc(20000), fout: '' }) });
  assert.equal((await t.m.vraag({ spraak: Buffer.from('x') })).vraag, 'hoe vast de moeren'); klok += 60000; await t.m.vraag({ tekst: 'staal' }); assert.match(t.ber[3].p, /Welke velg/); klok += 24 * 3600000; await t.m.vraag({ tekst: 'en nu' }); assert.doesNotMatch(t.ber[5].p, /Welke velg/); t.weg();
});
test('nood krijgt altijd de vaste stopregel; een gewone vraag niet; motorblok 2001 ook niet als het model "zeker" zegt', () => {
  const t = opzet(() => null), P = t.m.zoekPaginas(['valve clearance']), me = P.findIndex((x) => x.id === 3) + 1, k = (v) => t.m.keur({ nu: ['x'], zeker: 'onzeker', stop: '' }, [], v).stop;
  assert.equal(k('de meter staat in het rood'), 'Stop nu.'); assert.equal(k('hij kookt'), 'Stop nu.'); assert.equal(k('bij welke temperatuur gaat de thermostaat open'), ''); assert.equal(k('hoe dik moeten de remblokken zijn'), '');
  assert.equal(t.m.keur({ nu: ['x'], zeker: 'zeker', bronnen: [me, 'kaart:banden'] }, P).zeker, 'onzeker'); t.weg();
});
test('platen: alleen een naam die bij de kaarten hoort, nooit een pad', () => {
  const t = opzet(() => null), k = JSON.parse(fs.readFileSync(path.join(t.map, 'kaarten.json'), 'utf8')); fs.mkdirSync(path.join(t.map, 'platen')); fs.writeFileSync(path.join(t.map, 'platen', 'krik.webp'), 'plaat'); fs.writeFileSync(path.join(t.map, 'platen', 'geheim.webp'), 'x');
  assert.equal(t.m.plaat('krik'), null); fs.writeFileSync(path.join(t.map, 'kaarten.json'), JSON.stringify(Object.assign(k, { platen: { krik: 'Krik', weg: 'Weg' } }))); fs.utimesSync(path.join(t.map, 'kaarten.json'), 2e9, 2e9);
  assert.equal(String(t.m.plaat('krik')), 'plaat'); for (const x of ['geheim', 'weg', '../kaarten', 'constructor', '__proto__', null, { a: 1 }]) assert.equal(t.m.plaat(x), null); assert.equal(t.m.stand().platen.krik, 'Krik'); t.weg();
});
test('foto en opname blijven bewaard, ook als het model wegvalt', async () => {
  const t = opzet(() => ({ ok: false, fout: 'weg' }), { sh: async () => ({ code: 0, uit: Buffer.alloc(20000), fout: '' }) }); const r = await t.m.vraag({ tekst: 'x', fotos: [Buffer.from('foto')], geluid: Buffer.from('tik') });
  assert.equal(r.bijlage.length, 2); assert.equal(fs.readFileSync(path.join(t.map, 'bijlage', r.bijlage[1]), 'utf8'), 'foto'); t.weg();
});
test('een stille opname: dat staat in de vraag en er gaat geen plaatje mee; proef = niets bewaard', async () => {
  const t = opzet((n) => n === 1 ? ok({ zoek: ['wheel nut'] }) : ok({ nu: ['Stil.'], zeker: 'onzeker', bronnen: [] }), { sh: async (c, a) => ({ code: 0, uit: a.join(' ').includes('showspectrumpic') ? Buffer.alloc(2000, 1) : Buffer.alloc(64000), fout: '' }) });
  const r = await t.m.vraag({ geluid: Buffer.from('x'), proef: true }); assert.equal(t.ber[1].o.beelden.length, 0); assert.match(t.ber[1].p, /opname stil is/); assert.doesNotMatch(t.ber[1].p, /spectrum/);
  assert.equal(r.bijlage, undefined); assert.equal(t.m.gesprek().length, 0); assert.equal(fs.existsSync(path.join(t.map, 'bijlage')), false); t.weg();
});

// ── wv5363: het luisterverslag ──
const wavSh = { sh: async (c, a) => ({ code: 0, uit: a.includes('s16le') ? Buffer.alloc(48000 * 2, 40) : Buffer.alloc(0), fout: '' }) };
const VERSLAG = { kenmerken: { tikken: 8, kloppen: 99, piepen: 'x' }, hoort: 'Een harde tik.', opname: 'motor', afwijkend: 'ja', zeker: 60, oorzaken: [{ wat: 'kleppen', kans: 70, waarom: 'tik', controle: 'olie peilen' }, null] };
test('geluid: het oor luistert mee, het verslag staat in de vraag en op geluid alleen is niets zeker', async () => {
  let v = null; const t = opzet((n) => n === 1 ? ok({ zoek: ['wheel nut'] }) : ok({ nu: ['Ik hoor een tik.'], zeker: 'zeker', bronnen: ['kaart:banden'] }), Object.assign({ luister: async (x) => { v = x; return { ok: true, json: VERSLAG }; } }, wavSh));
  const r = await t.m.vraag({ geluid: Buffer.from('x') });
  assert.equal(v.geluid.mime, 'audio/wav'); assert.equal(v.geluid.data.readUInt32LE(24), 24000); assert.ok(v.geluid.seconden > 0 && v.geluid.seconden <= 30); assert.match(v.invoer, /EJ20J/); assert.ok(v.schema.required.includes('oorzaken'));
  assert.match(t.ber[1].p, /LUISTERVERSLAG: Een harde tik\./); assert.match(t.ber[1].p, /tikken 8, kloppen 10, piepen 0/); assert.match(t.ber[1].p, /1\. kleppen \(70%\)/); assert.equal(r.geluid.oor.hoort, 'Een harde tik.'); assert.equal(r.antwoord.zeker, 'waarschijnlijk'); assert.ok(r.antwoord.twijfel); t.weg();
});
test('geluid: valt het oor weg, dan gaat het antwoord door op de meting en wordt de fout gemeld; stilte gaat er niet heen', async () => {
  for (const luister of [async () => ({ ok: false, status: 'grens' }), async () => { throw new Error('weg'); }, async () => ({ ok: true, json: null }), null]) {
    const t = opzet((n) => n === 1 ? ok({ zoek: [] }) : ok({ nu: ['x'], zeker: 'onzeker' }), Object.assign({ luister }, wavSh)), r = await t.m.vraag({ geluid: Buffer.from('x') });
    assert.equal(r.antwoord.nu[0], 'x'); assert.equal(r.geluid.oor, null); assert.match(t.ber[1].p, /geen luisterverslag/); assert.equal(t.fouten.length, luister ? 1 : 0); t.weg();
  }
  let n = 0; const s = opzet(() => ok({ nu: ['x'] }), { luister: async () => { n++; }, sh: async () => ({ code: 0, uit: Buffer.alloc(64000), fout: '' }) }); await s.m.vraag({ geluid: Buffer.from('x') }); assert.equal(n, 0); s.weg();
});
