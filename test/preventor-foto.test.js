'use strict';
// wv5321: foto's in OVIS Preventor (preventor-foto.js, preventor-lees.js, preventor-foto.py). Alles verzonnen: gekleurde vlakken als foto, een nagebootst model.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const F = require('../preventor-foto.js'), L = require('../preventor-lees.js'), P = require('../preventor.js');
const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'preventor-foto-'));
test.after(() => fs.rmSync(basis, { recursive: true, force: true }));
const NU = Date.parse('2030-01-09T11:30:00Z');   // 12:30 in Nederland
const maakFoto = (naam, exif) => { const p = path.join(basis, naam);
  execFileSync('python3', ['-I', '-c', 'import sys\nfrom PIL import Image\nim=Image.new("RGB",(3000,1500),(200,120,40))\ne=Image.Exif()\nif sys.argv[2]:\n  e.get_ifd(0x8769)[36867]=sys.argv[2]; e[274]=6\nim.save(sys.argv[1],exif=e)', p, exif || '']); return p; };
const klein = async (bron, doel) => JSON.parse(execFileSync('python3', ['-I', path.join(__dirname, '..', 'preventor-foto.py'), bron, doel], { stdio: ['ignore', 'pipe', 'pipe'] }));
let nr = 0;
function opzet(x) {
  const map = path.join(basis, 'm' + (++nr)), s = { nu: NU, vragen: [], antwoord: null, opgaven: [], later: [], hp: {}, zoek: null, pagina: '', fouten: [] };
  const kern = P.maak({ dbPad: path.join(map, 'preventor.sqlite') });
  s.f = F.maak(Object.assign({ map, db: kern.db, nu: () => s.nu, klein, later: (ms, f) => s.later.push([ms, f]), fout: (e) => s.fouten.push(String(e.message)),
    claude: async (sys, p, _s, o) => { s.vragen.push({ sys, p, o }); const a = typeof s.antwoord === 'function' ? s.antwoord(p, sys, o) : s.antwoord; return a ? { ok: true, data: a, verbruik: { kosten: 0.1 } } : { ok: false, fout: 'model weg' }; },
    hp: async (pad) => s.hp[pad.split('?')[0]] || { rijen: [] }, opgave: async (r) => { s.opgaven.push(...r); return { ids: r.map((_, i) => 'O-20300109-1230-' + (s.opgaven.length + i)), ok: true }; },
    zoek: async (v, sys) => { s.zoekvraag = v; return s.zoek; }, haal: async (u) => { s.gehaald = (s.gehaald || []).concat(u); return { ok: true, status: 200, headers: new Map([['content-type', 'text/html']]), text: async () => s.pagina }; } }, x));
  s.neem = async (fotos, i) => { const fds = fotos.map((p) => fs.openSync(p, 'r')); try { return await s.f.neem(Object.assign({ sleutel: 'a|' + Math.random(), bron: 'camera', fds }, i)); } finally { fds.forEach((d) => fs.closeSync(d)); } };
  s.lees = async (fotos, antwoord, i) => { s.antwoord = antwoord; const r = await s.neem(fotos, i); await s.f.verwerk(r.id); return s.f.een(r.id); };
  s.sluit = kern.sluit; s.map = map;
  return s;
}
const eten = (delen, x) => ({ stukken: [Object.assign({ soort: 'eten', titel: 'Boterham met kaas', vraag: null, keuzes: [], delen }, x)] });
const KAAS = L.NEVO.rijen.find((r) => r[4] > 300 && L.NEVO.groepen[r[2]] === 'Kaas'), FOTO = maakFoto('a.jpg');

test('tabel van het RIVM: heel, met bron en licentie, en geen dubbele nummers', () => {
  assert.equal(L.NEVO.rijen.length, 2328); assert.equal(L.TABEL.size, 2328); assert.match(L.NEVO.bron, /RIVM.*CC BY 4\.0/);
  assert.ok(L.NEVO.rijen.every((r) => r[4] >= 0 && r[4] <= 930)); assert.ok(Buffer.byteLength(L.SYSTEEM) < 120000, 'past in één argument van het programma');
});
test('rekenen: gram maal tabel, etiket gaat voor, halve portie, onbekend onderdeel telt niet en staat erbij', () => {
  const r = L.reken([{ naam: 'kaas', code: KAAS[0], gram: 50, etiket: null }, { naam: 'reep', code: KAAS[0], gram: 40, etiket: { kcal: 500, eiwit: 10, kh: 50, vet: 20, vezel: null } }, { naam: 'iets', code: null, gram: 100, etiket: null }], 0.5);
  assert.ok(Math.abs(r.kcal - (KAAS[4] * 0.25 + 100)) < 1e-9); assert.deepEqual(r.onbekend, ['iets']); assert.ok(r.laag < r.kcal && r.hoog > r.kcal); assert.equal(r.rijen[2].kcal, null);
});
test('keur: onbekende code, onzin-gram, onmogelijk etiket en vreemde soort vallen weg; niets bruikbaars = null', () => {
  const [s] = L.keur(eten([{ naam: 'x', code: 999999, gram: 20 }, { naam: 'y', code: KAAS[0], gram: -5 }, { naam: 'z', code: String(KAAS[0]), gram: '12,5', etiket: { kcal: 5000 } }]));
  assert.deepEqual(s.gegevens.delen, [{ naam: 'x', code: null, gram: 20, etiket: null }, { naam: 'z', code: KAAS[0], gram: 12.5, etiket: null }]);
  assert.equal(L.keur({ stukken: [{ soort: 'factuur' }] }), null); assert.equal(L.keur({ stukken: [eten([]).stukken[0]] }), null); assert.equal(L.keur(null), null);
  const [m] = L.keur({ stukken: [{ soort: 'meting', titel: 'Weegschaal', metingen: [{ soort: 'gewicht', waarde: 8520, duidelijk: true }] }] }); assert.equal(m.soort, 'anders'); assert.ok(m.vraag);
});
test('bewaren: origineel byte voor byte, kleine versie zonder exif, moment uit de foto bij de galerij en van nu bij de camera', async () => {
  const s = opzet(), g = maakFoto('g.jpg', '2030:01:08 19:15:00');
  const r = await s.neem([g], { bron: 'gekozen', tijd: NU - 5000, tekst: ' pasta ' }), i = s.f.een(r.id);
  assert.equal(i.datum, '2030-01-08'); assert.equal(i.tijd, '19:15'); assert.equal(i.tekst, 'pasta'); assert.equal(i.stand, 'wacht');
  assert.ok(fs.readFileSync(s.f.origineel(r.id, 1)).equals(fs.readFileSync(g))); assert.equal(fs.statSync(s.f.origineel(r.id, 1)).mode & 0o777, 0o600);
  const maat = JSON.parse(execFileSync('python3', ['-I', '-c', 'import sys,json\nfrom PIL import Image\ni=Image.open(sys.argv[1]);print(json.dumps([i.size,len(i.getexif())]))', s.f.origineel(r.id, 1).replace('.jpg', '-klein.jpg')]));
  assert.deepEqual(maat, [[1000, 2000], 0]);   // gedraaid volgens de foto zelf
  assert.equal(s.f.een((await s.neem([g], { bron: 'camera', tijd: NU - 60000 })).id).tijd, '12:29');
  assert.equal(s.f.een((await s.neem([FOTO], { bron: 'gekozen', tijd: NU + 9e8 })).id).tijd, '12:30');   // een moment in de toekomst kan niet
  s.sluit();
});
test('zomertijd: plaatselijke tijd uit de foto wordt het goede moment', () => { assert.equal(new Date(F.vanAms('2030-07-01T08:00:00')).toISOString(), '2030-07-01T06:00:00.000Z'); assert.equal(new Date(F.vanAms('2030-01-01T00:30:00')).toISOString(), '2029-12-31T23:30:00.000Z'); });
test('dezelfde sleutel stuurt niets dubbel; een onleesbaar bestand wordt bewaard en gevraagd, nooit geweigerd', async () => {
  const s = opzet(), a = await s.neem([FOTO], { sleutel: 'a|een' }), b = await s.neem([FOTO], { sleutel: 'a|een' }); assert.equal(b.id, a.id); assert.equal(b.al, true); assert.equal(s.f.overzicht().inzendingen.length, 1);
  const x = path.join(basis, 'x.heic'); fs.writeFileSync(x, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic0000')])); const i = await s.lees([x], eten([]));
  assert.equal(i.stukken[0].soort, 'anders'); assert.match(i.stukken[0].vraag, /niet openen/); assert.equal(s.vragen.length, 0); assert.ok(fs.existsSync(s.f.origineel(i.id, 1))); s.sluit();
});
test('maaltijd: het model krijgt foto, tekst en tijd; de calorieën komen uit de tabel; halve portie en weghalen rekenen mee in de dag', async () => {
  const s = opzet(), i = await s.lees([FOTO, FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }]), { tekst: 'met "extra" kaas' }), v = s.vragen[0];
  assert.equal(v.o.beelden.length, 2); assert.equal(v.o.davidVraag, true); assert.match(v.p, /2 foto's/); assert.ok(v.p.includes(JSON.stringify('met "extra" kaas'))); assert.match(v.p, /2030-01-09 12:30/);
  const st = i.stukken[0]; assert.equal(st.eten.kcal, L.rondKcal(KAAS[4])); assert.equal(s.f.dagTelling('2030-01-09').kcal, st.eten.kcal);
  assert.equal(s.f.zet(st.id, { factor: 0.5 }).eten.delen[0].hoeveel, '50 g'); assert.equal(s.f.dagTelling('2030-01-09').kcal, L.rondKcal(KAAS[4] / 2)); assert.throws(() => s.f.zet(st.id, { factor: 0 }), /portie/);
  s.f.zet(st.id, { weg: true }); assert.equal(s.f.dagTelling('2030-01-09'), null); assert.equal(s.f.dagTelling('2030-01-08'), null); assert.equal(s.f.zet(st.id, { weg: false }).weg, false); s.sluit();
});
test('verbeteren met een zin: vorige uitkomst mét portie gaat mee, zijn woorden blijven staan en de volgende foto leert ervan', async () => {
  const s = opzet(), i = await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }])), st = i.stukken[0]; s.f.zet(st.id, { factor: 0.5 });
  s.antwoord = eten([{ naam: 'kaas', code: KAAS[0], gram: 30 }], { titel: 'Mijn ontbijt' }); const n = await s.f.zeg(st.id, 'het was 30 gram');
  assert.match(s.vragen[1].p, /"gram":50/); assert.match(s.vragen[1].p, /het was 30 gram/); assert.equal(n.factor, 1); assert.equal(n.eten.delen[0].hoeveel, '30 g'); assert.deepEqual(n.woorden, ['het was 30 gram']);
  await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 30 }])); assert.match(s.vragen[2].p, /Mijn ontbijt.*het was 30 gram/);
  s.antwoord = null; const w = await s.f.zeg(st.id, 'toch 40'); assert.equal(w.wacht_zin, 'toch 40'); assert.deepEqual(w.woorden, ['het was 30 gram']);   // model weg: zijn woorden staan vast
  s.antwoord = eten([{ naam: 'kaas', code: KAAS[0], gram: 40 }]); s.f.hervat(); await s.f.wacht(); const h = s.f.een(i.id).stukken[0]; assert.deepEqual([h.wacht_zin, h.eten.delen[0].hoeveel, h.woorden.length], [null, '40 g', 2]); s.sluit();
});
test('model weg: de foto blijft staan, komt vanzelf terug en ook na een herstart; een kapot nummer wordt één keer overgekeken', async () => {
  const s = opzet(), i = await s.lees([FOTO], null); assert.equal(i.stand, 'wacht'); assert.equal(i.mislukt, true); assert.equal(s.later[0][0], 60000);
  s.antwoord = eten([{ naam: 'kaas', code: KAAS[0], gram: 10 }]); s.later[0][1](); await s.f.wacht(); assert.equal(s.f.een(i.id).stand, 'klaar'); assert.equal(s.f.een(i.id).stukken.length, 1);
  await s.f.verwerk(i.id); assert.equal(s.f.een(i.id).stukken.length, 1);
  const w = await s.neem([FOTO]); await s.f.hervat(); assert.equal(s.f.een(w.id).stand, 'klaar');
  let k = 0; const j = await s.lees([FOTO], () => eten([{ naam: 'kaas', code: k++ ? KAAS[0] : 999999, gram: 10 }])); assert.equal(k, 2); assert.deepEqual(j.stukken[0].eten.onbekend, []); s.sluit();
});
const VORIG = (w) => ({ gevonden: 1, reeksen: [{ soort: 'gewicht', eenheid: 'kg', laatste: { tijdstip: '2029-12-01', waarde: w, eenheid: 'kg' }, reeks: [] }] });   // de echte antwoordvorm van de health-pod (wv5333)
const WEEG = (w, duidelijk) => ({ stukken: [{ soort: 'meting', titel: 'Weegschaal', metingen: [{ soort: 'gewicht', waarde: w, duidelijk: duidelijk !== false }] }] });
test('meting: duidelijk en aannemelijk gaat meteen het dossier in, met het getal in de woorden; twijfel of een sprong is eerst een vraag', async () => {
  const s = opzet(); s.hp['/metingen/reeks'] = VORIG(80);
  const i = await s.lees([FOTO], WEEG(81.4)); assert.equal(i.stukken[0].dossier, 'ja'); assert.equal(s.opgaven.length, 1); const o = s.opgaven[0];
  assert.deepEqual([o.soort, o.waarde, o.eenheid, o.tijdstip], ['gewicht', 81.4, 'kg', '2030-01-09T12:30']); assert.match(o.woorden, /Gewicht 81,4 kg/);
  const j = (await s.lees([FOTO], WEEG(61))).stukken[0]; assert.match(j.vraag, /61 kg/); assert.equal(j.dossier, null); assert.equal(s.opgaven.length, 1);
  const k = (await s.lees([FOTO], WEEG(81, false))).stukken[0]; assert.ok(k.vraag); assert.equal((await s.f.zeg(k.id, 'Klopt')).dossier, 'ja'); assert.equal(s.opgaven.length, 2); assert.equal(s.vragen.length, 3);
  s.antwoord = WEEG(80.4); const v = await s.f.zeg(i.stukken[0].id, 'nee, 80,4'); assert.equal(v.regel, 'Gewicht 80,4 kg'); assert.equal(s.opgaven[2].vervangt, 'O-20300109-1230-1'); s.sluit();
});
test('meting: bloeddruk als één regel; hartslag en saturatie komen al van het horloge', async () => {
  const s = opzet(), i = await s.lees([FOTO], { stukken: [{ soort: 'meting', titel: 'Bloeddruk', metingen: [{ soort: 'bloeddruk_systolisch', waarde: 124, duidelijk: true }, { soort: 'bloeddruk_diastolisch', waarde: 78, duidelijk: true }, { soort: 'rusthartslag', waarde: 60, duidelijk: true }] }] });
  assert.equal(i.stukken[0].regel, 'Bloeddruk 124/78 mmHg, Hartslag in rust 60 bpm'); assert.deepEqual(s.opgaven.map((o) => o.soort), ['bloeddruk_systolisch', 'bloeddruk_diastolisch']);
  const h = await s.lees([FOTO], { stukken: [{ soort: 'meting', titel: 'Horloge', metingen: [{ soort: 'rusthartslag', waarde: 60, duidelijk: true }] }] }); assert.equal(h.stukken[0].dossier, 'horloge'); assert.equal(s.opgaven.length, 2); s.sluit();
});
const POT = (x) => ({ stukken: [{ soort: 'middel', titel: 'Vitamine Q', vraag: 'Mag ik het etiket zien?', middel: Object.assign({ naam: 'Proefmerk vitamine Q', stof: 'vitamine Q', dosis: '25 mg per tablet', vorm: 'tablet', soort: 'supplement' }, x) }] });
test('middel: op zijn lijst na zijn antwoord, daarna herkend; afwijking en stoppen; naar het web gaan alleen namen van middelen', async () => {
  const s = opzet(); s.hp = { '/medicatie': { rijen: [{ middel: 'proefmiddel', dosering: '5 mg', status: 'actief' }, { middel: 'oud middel', status: 'gestopt' }] }, '/diagnoses': { rijen: [{ omschrijving: 'verzonnen aandoening', status: 'actief' }] } };
  s.zoek = { feiten: [{ feit: 'Vitamine Q versterkt proefmiddel.', bron: 'Kompas', url: 'https://www.farmacotherapeutischkompas.nl/q' }, { feit: 'Van een winkel.', bron: 'Winkel', url: 'https://winkel.example/q' }] }; s.pagina = '<p>Over vitamine en proefmiddel</p>';
  const i = await s.lees([FOTO], (p, sys) => (sys === L.SYSTEEM ? POT() : { punten: [{ tekst: 'Versterkt je proefmiddel.', feit: 1, eigen: [1] }, { tekst: 'Zonder bron.', feit: 9, eigen: [] }] })), st = i.stukken[0]; assert.equal(st.middel, null); assert.equal(st.vraag, null); assert.equal(st.regel, 'vitamine Q, 25 mg per tablet');
  const g = s.f.gebruik(st.id, { gebruik: 'vast', per_dag: 2 }); assert.equal(g.middel.per_dag, 2); await s.f.wacht();
  const m = s.f.overzicht().middelen[0]; assert.deepEqual(m.toets.punten.map((p) => [p.tekst, p.url, p.eigen]), [['Versterkt je proefmiddel.', 'https://www.farmacotherapeutischkompas.nl/q', ['proefmiddel, 5 mg, actief']]]);
  assert.match(s.zoekvraag, /vitamine Q/); assert.match(s.zoekvraag, /proefmiddel/); assert.doesNotMatch(s.zoekvraag, /verzonnen aandoening|oud middel|5 mg, actief/); assert.deepEqual(s.gehaald, ['https://www.farmacotherapeutischkompas.nl/q']);
  const n = (await s.lees([FOTO], POT({ bekend: m.id }))).stukken[0]; assert.equal(n.middel.id, m.id); assert.match(s.vragen.at(-1).p, /Proefmerk vitamine Q/); assert.equal((await s.lees([FOTO], POT({ bekend: 77 }))).stukken[0].middel.id, m.id);   // zelfde naam en dosis
  s.f.middelDoe(m.id, 'niet'); assert.equal(s.f.overzicht().middelen[0].vandaag, 'niet'); s.f.middelDoe(m.id, 'terug'); s.f.middelDoe(m.id, 'stop'); assert.equal(s.f.overzicht().middelen[0].gestopt, '2030-01-09'); s.f.middelDoe(m.id, 'weer'); assert.equal(s.f.overzicht().middelen[0].gestopt, null); s.sluit();
});
test('middel: lukt het zoeken niet, dan blijft de toets wachten en zegt de lijst niets geruststellends', async () => {
  const s = opzet(), i = await s.lees([FOTO], POT()); s.f.gebruik(i.stukken[0].id, { gebruik: 'soms' }); await s.f.wacht(); assert.equal(s.f.overzicht().middelen[0].toets, null);
  s.zoek = { feiten: [] }; await s.f.hervat(); assert.deepEqual(s.f.overzicht().middelen[0].toets, { punten: [] }); s.sluit();
});

test('tegelijk: een portie tijdens het verbeteren gaat niet verloren, het model kijkt opnieuw met die portie', async () => {
  const s = opzet(), i = await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }])), st = i.stukken[0]; let k = 0;
  s.antwoord = () => { if (!k++) s.f.zet(st.id, { factor: 0.5 }); return eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }]); };
  await s.f.zeg(st.id, 'jonge kaas'); assert.equal(k, 2); assert.match(s.vragen.at(-1).p, /"gram":50/); assert.equal(s.f.een(i.id).stukken[0].woorden.length, 1); s.sluit();
});
test('meting: lukt schrijven niet, dan blijft hij wachten; na de herkansing één keer, ook met een verbetering erachteraan', async () => {
  let stuk = true; const op = []; const s = opzet({ opgave: async (r) => { await new Promise((j) => setTimeout(j, 20)); if (stuk) throw new Error('vault dicht'); r.forEach((x) => op.push(x)); return { ids: r.map((x) => 'O-' + x.waarde), ok: true }; } });
  s.hp['/metingen/reeks'] = VORIG(80); const i = await s.lees([FOTO], WEEG(81)), id = i.stukken[0].id; assert.equal(i.stukken[0].dossier, null); assert.equal(op.length, 0);
  stuk = false; s.f.hervat(); s.antwoord = WEEG(80.5); await s.f.zeg(id, 'het was 80,5'); await s.f.wacht(); s.f.hervat(); await s.f.wacht();
  assert.deepEqual(op.map((o) => [o.waarde, o.vervangt]), [[81, undefined], [80.5, 'O-81']]); assert.equal(s.f.een(i.id).stukken[0].dossier, 'ja'); s.sluit();
});
test('middel verbeterd: de lijst volgt en wordt opnieuw nagekeken; was het geen middel, dan gaat het van de lijst', async () => {
  const s = opzet(); s.zoek = { feiten: [] }; const i = await s.lees([FOTO], POT()), id = i.stukken[0].id; s.f.gebruik(id, { gebruik: 'vast' }); await s.f.wacht(); assert.ok(s.f.overzicht().middelen[0].toets);
  s.zoekvraag = ''; s.antwoord = POT({ dosis: '75 mg per tablet' }); await s.f.zeg(id, 'het is 75 mg'); await s.f.wacht(); const m = s.f.overzicht().middelen; assert.equal(m.length, 1); assert.equal(m[0].dosis, '75 mg per tablet'); assert.match(s.zoekvraag, /75 mg/);
  s.antwoord = eten([{ naam: 'kaas', code: KAAS[0], gram: 5 }]); await s.f.zeg(id, 'dit is snoep'); assert.ok(s.f.overzicht().middelen[0].gestopt); s.sluit();
});
test('een van twee foto\'s gaat niet open: de rest wordt gelezen en over die ene komt een vraag', async () => {
  const s = opzet(), x = path.join(basis, 'y.heic'); fs.writeFileSync(x, 'geen foto'); const i = await s.lees([FOTO, x], eten([{ naam: 'kaas', code: KAAS[0], gram: 5 }])); assert.deepEqual(i.stukken.map((q) => q.soort), ['eten', 'anders']); assert.match(i.stukken[1].vraag, /niet openen/); s.sluit();
});

// ── wv5333: welke dag telt mee ──
const V = require('../preventor-voeding.js'), R = require('../preventor-reken.js');
const hap = (uur, gram, x) => Object.assign({ min: uur * 60, zeker: true, factor: 1, delen: [{ naam: 'kaas', code: KAAS[0], gram, etiket: null }] }, x);
test('hele dag: vanzelf bij drie eetmomenten van ochtend tot avond; anders onbekend, en zijn eigen woord gaat voor', () => {
  const drie = [hap(8, 100), hap(12.5, 100), hap(19, 200)], d = (l, a, w) => V.eetdag(l, a === undefined ? null : a, w || 0);
  assert.equal(V.eetdag([], 1, 0), null, 'geen foto = onbekend, ook na een tik'); assert.deepEqual([d(drie).heel, d(drie).door, d(drie).laatste, d(drie).momenten], [true, 'vanzelf', 19 * 60, 3]);
  assert.deepEqual([d(drie.slice(0, 2)).heel, d(drie.slice(0, 2)).mist], [false, 'momenten']); assert.equal(d(drie.slice(0, 2)).laatste, null); assert.deepEqual([d(drie.slice(0, 2), 1).heel, d(drie.slice(0, 2), 1).door], [true, 'jij']);
  assert.equal(d(drie, 0).mist, 'jij'); assert.equal(d(drie, 1, 1).mist, 'lezen'); assert.equal(d([hap(8, 100), hap(8.5, 100), hap(19, 100)]).momenten, 2, 'twee foto\'s van één ontbijt');
  assert.equal(d([hap(8, 100), hap(12, 100), hap(16, 100)]).heel, false, 'het avondeten ontbreekt'); assert.equal(d([hap(13, 100), hap(16, 100), hap(19, 100)]).heel, false); assert.equal(d([hap(8, 100), hap(12, 100), hap(19, 1)]).heel, false, 'een kop thee is geen eetmoment');
  const zonder = [drie[0], drie[1], hap(19, 200, { zeker: false })]; assert.equal(d(zonder).heel, false, 'tijd onbekend'); assert.deepEqual([d(zonder, 1).heel, d(zonder, 1).laatste], [true, null]);
  assert.equal(d(drie.concat([hap(20, 5, { delen: [{ naam: 'iets', code: null, gram: 5 }] })]), 1).mist, 'waarde');
  const e = d(drie); assert.ok(Math.abs(e.kcal - 4 * KAAS[4]) < 1e-9); assert.ok(e.laag < e.kcal && e.hoog > e.kcal && e.kcal - e.laag >= e.kcal * 0.15 - 1e-9);
});
test('dit was alles: pas vanaf 17:00 gevraagd, terug te draaien, en alleen als er eten op een foto staat', async () => {
  const s = opzet(), dag = '2030-01-09'; assert.throws(() => s.f.heleDag(dag, true), /nog geen eten/); assert.throws(() => s.f.heleDag('gisteren', true), /ken ik niet/); assert.throws(() => s.f.heleDag(dag, 1), /ken ik niet/);
  await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }])); assert.deepEqual([s.f.dagTelling(dag).heel, s.f.dagTelling(dag).vraag], [false, false]);
  s.nu = Date.parse('2030-01-09T16:30:00Z'); assert.equal(s.f.dagTelling(dag).vraag, true); const t = s.f.heleDag(dag, true); assert.deepEqual([t.heel, t.door, t.vraag], [true, 'jij', false]);
  assert.equal(s.f.heleDag(dag, false).mist, 'jij'); assert.equal(s.f.heleDag(dag, null).mist, 'momenten'); await s.neem([FOTO]); s.f.heleDag(dag, true); assert.equal(s.f.dagTelling(dag).mist, 'lezen'); s.sluit();
});
test('na middernacht hoort bij de avond ervoor, tot 04:00; ook voor "vandaag niet"', async () => {
  const s = opzet(); s.nu = Date.parse('2030-01-09T23:30:00Z'); const i = await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }])); assert.deepEqual([i.datum, i.tijd], ['2030-01-09', '00:30']); assert.equal(s.f.overzicht().vandaag, '2030-01-09');
  s.f.heleDag('2030-01-09', true); assert.equal(s.f.perDag().eten.get('2030-01-09').laatste, 24 * 60 + 30); s.nu = Date.parse('2030-01-10T03:30:00Z'); assert.equal((await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }]))).datum, '2030-01-10'); s.sluit();
});
test('de daggrens is 04:00 op de klok, ook in de nacht van de zomer- en wintertijd', async () => {
  const s = opzet(); for (const [t, d] of [['2030-03-31T01:59:00Z', '30'], ['2030-03-31T02:01:00Z', '31'], ['2030-10-27T02:59:00Z', '26'], ['2030-10-27T03:01:00Z', '27']]) { s.nu = Date.parse(t); assert.equal(s.f.overzicht().vandaag.slice(8), d, t); } s.sluit();
});
test('middelen per dag: vast telt elke dag tenzij niet genomen; stoppen en weer beginnen laat de tussendagen leeg; nog niets = null', async () => {
  const s = opzet(); assert.equal(s.f.perDag(), null); s.zoek = { feiten: [] }; const st = (await s.lees([FOTO], POT())).stukken[0]; s.f.gebruik(st.id, { gebruik: 'vast' }); await s.f.wacht(); const id = s.f.overzicht().middelen[0].id, op = (d) => { s.nu = Date.parse(d + 'T11:00:00Z'); };
  op('2030-01-11'); s.f.middelDoe(id, 'niet'); op('2030-01-12'); s.f.middelDoe(id, 'stop'); op('2030-01-14'); s.f.middelDoe(id, 'weer'); op('2030-01-15');
  assert.deepEqual(Array.from(s.f.perDag().middel).map(([d, m]) => [d.slice(8), m.gepland, m.genomen]), [['09', 1, 1], ['10', 1, 1], ['11', 1, 0], ['12', 1, 0], ['13', 1, 0], ['14', 1, 1], ['15', 1, 1]]); s.sluit();
});
test('het inzicht: een gemiddelde alleen over hele dagen, met hoeveel dat er zijn; de dag toont zijn foto\'s; zonder foto\'s staat er niets van', async () => {
  const s = opzet(), kern = P.maak({ dbPad: path.join(s.map, 'preventor.sqlite'), nu: () => s.nu }), q = kern.db().prepare("INSERT INTO dag (datum, werkdag, werk_uren, volledig, weg, lijf, sport, werk_op, lijf_op) VALUES (?, 0, 0, 1, '[]', '{\"slaapduur\":{\"B\":7},\"gewicht\":{\"kg\":80.5}}', '{}', 'x', 'x')");
  for (let i = 1; i < 10; i++) q.run('2030-01-0' + i); assert.equal(kern.stand(s.f.perDag()).regels.length, 4); assert.equal(kern.stand(null).strook.rijen.length, 6); assert.equal(kern.stand(null).samen.vragen.length, 7);
  for (const [d, u, g] of [['08', '07', 100], ['08', '11', 100], ['08', '18', 100], ['09', '11', 100]]) { s.nu = Date.parse(`2030-01-${d}T${u}:00:00Z`); await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: g }])); }
  s.nu = Date.parse('2030-01-10T09:00:00Z'); const u = kern.stand(s.f.perDag()), r = u.regels.find((x) => x.id === 'voeding'), rij = u.strook.rijen.find((x) => x.id === 'voeding'); assert.equal(r.waarde, L.nl(L.rondKcal(3 * KAAS[4])) + ' kcal'); assert.equal(r.bij, 'per dag, over 1 hele dag'); assert.equal(r.stand, null);
  assert.deepEqual(Object.fromEntries(r.details)['Hele dagen'], '1 van de 7'); assert.equal(Object.fromEntries(r.details)['Laatste eten'], 'gemiddeld 19:00'); assert.match(Object.fromEntries(r.details)['Laatste gewicht'], /^80,5 kg, 9 januari 2030$/); assert.equal(rij.waarden.at(-1), null); assert.equal(rij.licht.at(-1), 1); assert.ok(rij.waarden.at(-2) > 0);
  assert.equal(u.samen.vragen.length, 10); assert.match(u.samen.vragen[7].tekst, /^Nog te vroeg: 1 van de 60 hele dagen/); assert.deepEqual(u.voeding, { vanaf: '2030-01-08', foto_dagen: 2, hele_dagen: 1 });
  const d = kern.dag('2030-01-09', s.f.perDag(), s.f.dagFotos('2030-01-09')), c = Object.fromEntries(d.cijfers); assert.equal(d.fotos.inzendingen.length, 1); assert.match(c["Eten op je foto's"], /^ongeveer .* kcal \(.* tot .*\), \d+ g eiwit$/); assert.equal(c['Hele dag'], 'nee, te weinig eetmomenten op foto'); assert.equal(kern.dag('2030-01-05', s.f.perDag(), s.f.dagFotos('2030-01-05')).fotos, null);
  kern.sluit(); s.sluit();
});
test('alleen tekst (wv5347): geen foto nodig, het model rekent met zijn woorden; leeg blijft een nette fout', async () => {
  const s = opzet(), i = await s.lees([], eten([{ naam: 'kaas', code: KAAS[0], gram: 40 }]), { bron: 'tekst', tekst: 'boterham met twee plakken kaas' }); assert.equal(i.stukken[0].soort, 'eten'); assert.deepEqual(i.beelden, []); assert.match(s.vragen[0].p, /Er is geen foto; David beschrijft/); assert.match(s.vragen[0].p, /twee plakken kaas/);
  await assert.rejects(s.neem([], { tekst: ' ' }), /zeg wat het was/); s.sluit();
});
test('toch naar een andere plek (wv5347): telt nergens meer mee, ook niet als hij nog gelezen wordt', async () => {
  const s = opzet(); await s.lees([FOTO], eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }]), { sleutel: 'a|weg-een' }); assert.ok(s.f.dagTelling('2030-01-09')); assert.equal(s.f.terug('a|weg-een'), true); assert.equal(s.f.dagTelling('2030-01-09'), null); assert.equal(s.f.overzicht().inzendingen.length, 0); assert.equal(s.f.dagFotos('2030-01-09').inzendingen.length, 0);
  const r = await s.neem([FOTO], { sleutel: 'a|weg-twee' }); s.antwoord = () => { s.f.terug('a|weg-twee'); return eten([{ naam: 'kaas', code: KAAS[0], gram: 100 }]); }; await s.f.verwerk(r.id); assert.equal(s.f.een(r.id).stukken.length, 0); assert.equal(s.f.dagTelling('2030-01-09'), null); assert.equal(s.f.terug('a|onbekend'), false); s.sluit();
});
