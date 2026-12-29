'use strict';
// wv5347: OVIS Invoer, de keuze Brain: van uploadmap tot bestand in raw_input, met de echte ontvangstlaag en router van Intake en een nagebootst model. Alles verzonnen.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const I = require('../intake-ingang.js'), R = require('../intake-router.js'), V = require('../invoer.js'), VV = require('../vault-veilig.js'), P = require('../intake/patientpoort.js');
const ROOT = path.join(__dirname, '..'), basis = fs.mkdtempSync(path.join(os.tmpdir(), 'invoer-'));
test.after(() => fs.rmSync(basis, { recursive: true, force: true }));
const heeft = (m) => { try { execFileSync('python3', ['-I', '-c', 'import ' + m], { stdio: 'ignore' }); return true; } catch (e) { return false; } }, ZONDER = !heeft('PIL') || !heeft('img2pdf');
const py = async (s, a) => JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, s)].concat(a), { stdio: ['ignore', 'pipe', 'pipe'] }));
const foto = (naam, kleur) => { const p = path.join(basis, naam); if (!fs.existsSync(p)) execFileSync('python3', ['-I', '-c', 'import sys\nfrom PIL import Image\nim=Image.new("RGB",(1600,1200),sys.argv[2])\ne=Image.Exif();e[274]=6\nim.save(sys.argv[1],exif=e) if sys.argv[1].endswith("jpg") else im.save(sys.argv[1])', p, kleur]); return p; };
const BLAD = 'Vereniging De Proeftuin nodigt u uit voor de ledenvergadering op dinsdag 8 januari 2030 om 20.00 uur in het dorpshuis. Op de agenda staan het jaarverslag en de verkiezing van een nieuwe voorzitter.';
let nr = 0;
function opzet(x) {
  const map = path.join(basis, 'o' + (++nr)), dir = path.join(map, 'intake'), vault = path.join(map, 'vault'), s = { nu: Date.parse('2030-01-02T10:12:00Z'), vragen: [], later: [], fouten: [], live: true, indeling: { ok: true, plek: 'Onbekend', zekerheid: 'laag', zin: 'Onduidelijk stuk.' }, tesseract: 0,
    antwoord: (v, o) => ({ titel: 'Uitnodiging ledenvergadering De Proeftuin', bladzijden: o.beelden.map((_, i) => 'Blad: ' + BLAD + ' ' + i) }) };
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(vault, '_INBOX'), { recursive: true }); for (const m of Object.values(R.K.KENNIS_MAP)) fs.mkdirSync(path.join(vault, m), { recursive: true });
  const ing = I.maak({ dir, vault, profielenDir: path.join(ROOT, 'intake', 'profielen'), filterPad: path.join(ROOT, 'bisync-filter.txt'), primair: () => true, vv: VV, nu: () => s.nu, fout: (w, e) => s.fouten.push(String(e && e.message)), marker: P, nachtgrendel: () => false,
    vrijeBytes: () => 50 * 1024 ** 3, pdftekst: async () => '', liveBron: (b) => b === 'web:david', stuur: () => {} });
  const r = R.maak(Object.assign({ dir, vault, vv: VV, nu: () => s.nu, marker: P, pdfBbox: async () => null, paginas: async () => 1, ocr: async () => { s.tesseract++; return BLAD; }, docx: async () => null, handvatten: async () => ({ compilatienummer: 1, entiteiten: [], niet_dezelfde: [], ids: [] }), eigenAdressen: () => ['david@voorbeeld.example'],
    live: () => ({ 'web:david': true }), lenzenLive: () => ['kennis', 'geen', 'systeem', 'facturen', 'keten', 'deadlines'], markerStand: () => 'door', markerHardStand: () => 'door', indelingLeren: () => ({ aan: true, auto: ['hoog', 'redelijk'], nakijken: true, ai_zelf: true, postvak: true }),
    jev: async (v) => ({ ref: v.ref, gemeten: true, injectie_kans: 0.02, aanspreking: false }), indeling: async (v) => { s.gevraagd = v.tekst; return s.indeling; }, naamOk: () => true, vaultPauze: () => false, bewaarNa: () => 1, datum: () => '2030-01-02', kaartZet: async (p) => { (s.kaarten = s.kaarten || []).push(p); return { sleutel: p.sleutel }; }, kaartStatus: async () => ({ ok: true }), kaartOpen: async () => [], melding: () => {}, fout: (w, e) => s.fouten.push(w + ' ' + String(e && e.message)) }, x || {}));
  s.map = path.join(map, 'invoer'); s.opties = { map: s.map, nu: () => s.nu, later: (ms, f) => s.later.push([ms, f]), fout: (e) => s.fouten.push(String(e.message)), klein: (b, d) => py('preventor-foto.py', [b, d]), pdf: (d, g, l) => py('invoer-pdf.py', [d, String(g)].concat(l)),
    claude: async (sys, v, _s, o) => { s.vragen.push({ sys, v, o }); if (s.tijdens) await s.tijdens(); const a = s.antwoord && s.antwoord(v, o); return a ? { ok: true, data: a } : { ok: false, fout: 'weg' }; },
    lever: async (e, b) => { s.env = e; return s.live ? ing.leverIntern('invoer', e, b) : { ok: false, http: 503, reden: 'uit' }; }, plek: (i) => r.plekVan(i), vind: (l) => (ing._db.prepare('SELECT stuk_id FROM stuk WHERE bron_id IN (?, ?)').get(...l) || {}).stuk_id || null, plekNaam: (k) => ({ PRIVE: 'Privé', TG: 'Tolgaarde' }[k]), ronde: () => r.ronde(), keuze: (i, v, w) => r.appKeuze(Object.assign({ stuk_id: i, versie: v }, w), 'app:invoer') };
  s.v = V.maak(s.opties); s.ing = ing; s.r = r;
  s.neem = async (l, i) => { const b = l.map((p) => ({ fd: fs.openSync(p, 'r'), naam: path.basename(p) })); try { return await s.v.neem(Object.assign({ sleutel: 'toestel|' + 'stuk-' + Math.random().toString(36).slice(2), bestanden: b, tijd: s.nu - 60000 }, i)); } finally { b.forEach((y) => fs.closeSync(y.fd)); } };
  s.stuur = async (l, i) => { const u = await s.neem(l, i); await s.v.verwerk(u.id); await s.v.wacht(); await new Promise((j) => setTimeout(j, 250)); await r.ronde(); return u.id; };
  s.bestanden = () => { const uit = []; (function loop(d) { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) loop(f); else uit.push(path.relative(vault, f)); } })(vault); return uit.sort(); };
  s.lees = (f) => fs.readFileSync(path.join(vault, f)); s.sluit = () => { s.v.sluit(); r.sluit(); ing.sluit(); };
  return s;
}

test('drie foto\'s = één stuk met drie bladzijden: tekst per bladzijde, pdf erbij, bij de plek die het model kiest, zonder vraag', { skip: ZONDER }, async () => {
  const s = opzet(); s.indeling = { ok: true, plek: 'Huisartsenpraktijk Tolgaarde', zekerheid: 'hoog', zin: 'Uitnodiging.' };
  const id = await s.stuur([foto('a.jpg', 'red'), foto('b.jpg', 'green'), foto('c.jpg', 'blue')], { tekst: 'voor de vergadering' }), f = s.bestanden();
  assert.equal(f.length, 2, JSON.stringify([f, s.fouten])); assert.ok(f.every((x) => x.startsWith('10_Zakelijk/Tolgaarde/raw_input/2030-01-02_1112_invoer_')));
  const md = s.lees(f.find((x) => x.endsWith('.md'))).toString(); for (const z of ['## Bladzijde 1', '## Bladzijde 3', 'dorpshuis', '## Wat David erbij zei\n\nvoor de vergadering', 'Door David ingestuurd op 2 januari 2030']) assert.ok(md.includes(z), z);
  assert.doesNotMatch(md, /Mailtekst/); assert.equal(s.tesseract, 0, 'niet nog eens slechter gelezen'); assert.equal(s.lees(f.find((x) => x.endsWith('.pdf'))).toString('latin1', 0, 5), '%PDF-');
  assert.equal(s.vragen.length, 1); assert.equal(s.vragen[0].o.beelden.length, 3); assert.match(s.vragen[0].v, /voor de vergadering/); const t = s.v.een(id); assert.equal(t.zin, 'Staat bij Tolgaarde.'); assert.equal(t.klaar, true); assert.equal(s.kaarten, undefined); s.sluit();
});
test('geen idee waar het hoort: Privé en op Even nakijken, geen vraag; ook met een rekeningnummer op het papier', { skip: ZONDER }, async () => {
  const s = opzet(); s.antwoord = () => ({ titel: 'Rekening proefbedrijf', bladzijden: ['Rekening. Graag betalen op NL91 ABNA 0417 1643 00. Totaal € 12,50. ' + BLAD] });
  const id = await s.stuur([foto('a.jpg', 'red')]), f = s.bestanden(); assert.equal(f.length, 2, JSON.stringify([f, s.fouten])); assert.ok(f[0].startsWith('20_Prive/raw_input/'), f[0]); assert.equal(s.v.een(id).zin, 'Staat bij Privé.');
  assert.ok(s.lees(f.find((x) => x.endsWith('.jpg'))).equals(fs.readFileSync(foto('a.jpg', 'red'))), 'één foto gaat als zichzelf mee'); s.sluit();
});
test('alleen tekst; een document ernaast; film en verkeerd bestand blijven bewaard en worden genoemd, nooit geweigerd', async () => {
  const s = opzet(), a = await s.stuur([], { tekst: 'Fietssleutel ligt bij de buren van nummer 12\nin de blauwe pot' }), t = s.bestanden(); assert.equal(t.length, 1, JSON.stringify([t, s.fouten])); assert.match(t[0], /fietssleutel-ligt/i); assert.match(s.lees(t[0]).toString(), /blauwe pot/); assert.equal(s.vragen.length, 0); assert.ok(s.v.een(a).klaar);
  const p = (n, b) => { const f = path.join(basis, n); fs.writeFileSync(f, b); return f; };
  const id = await s.stuur([p('Verslag overleg.txt', 'Verslag van het proefoverleg. ' + BLAD), p('film.mp4', 'x'.repeat(50)), p('stuk.pdf', 'geen pdf')]), nieuw = s.bestanden().filter((x) => !t.includes(x)), md = s.lees(nieuw.find((x) => /\.md$/.test(x))).toString();
  assert.equal(nieuw.length, 2, JSON.stringify([nieuw, s.fouten])); assert.match(md, /bewaard op de pod: film\.mp4, stuk\.pdf/); assert.match(s.v.een(id).zin, /2 bestanden zijn bewaard/); assert.equal(fs.readFileSync(path.join(s.map, 'bestand', id, '2'), 'utf8').length, 50); s.sluit();
});
test('zelfde nummer = hetzelfde stuk; niets om te bewaren is een nette fout', { skip: ZONDER }, async () => {
  const s = opzet(), [a, b] = await Promise.all([s.neem([foto('a.jpg', 'red')], { sleutel: 'toestel|zelfde-een' }), s.neem([foto('a.jpg', 'red')], { sleutel: 'toestel|zelfde-een' })]); assert.equal(a.id, b.id); assert.equal(s.v.lijst('toestel').length, 1); assert.equal(s.v.lijst('ander').length, 0);
  assert.equal(fs.readdirSync(path.join(s.map, 'bestand')).length, 1); await assert.rejects(s.neem([], { tekst: '  ' }), /niets in/); s.sluit();
});
test('model weg: na vier keer gaat hij ongelezen mee en leest Intake zelf; Intake dicht: later opnieuw, één keer geleverd', { skip: ZONDER }, async () => {
  const s = opzet(); s.antwoord = null; const u = await s.neem([foto('a.jpg', 'red')]); await s.v.verwerk(u.id); assert.match(s.v.een(u.id).zin, /Bewaard/); assert.equal(s.later[0][0], 60000);
  for (let i = 0; i < 3; i++) { s.later.pop()[1](); await s.v.wacht(); } s.live = false; s.later.pop()[1](); await s.v.wacht(); assert.equal(s.bestanden().length, 0); s.live = true; s.later.pop()[1](); await s.v.wacht(); await new Promise((j) => setTimeout(j, 250)); await s.r.ronde();
  assert.equal(s.vragen.length, 4); assert.equal(s.env.meta.gelezen, false); assert.ok(s.tesseract > 0); assert.equal(s.bestanden().length, 2, JSON.stringify([s.bestanden(), s.fouten])); s.sluit();
});
test('toch naar: vóór het leveren, tijdens het lezen en erna uit de Brain; een herstart maakt af wat liep', { skip: ZONDER }, async () => {
  const s = opzet(), sl = (n) => 'toestel|terug-' + n + '-stuk'; const a = await s.neem([foto('a.jpg', 'red')], { sleutel: sl(1) }); assert.equal(s.v.terug(sl(1)), true); await s.v.verwerk(a.id); assert.equal(s.bestanden().length, 0); assert.equal(s.vragen.length, 0);
  const b = await s.neem([foto('b.jpg', 'green')], { sleutel: sl(2) }); s.tijdens = async () => { s.v.terug(sl(2)); }; await s.v.verwerk(b.id); s.tijdens = null; await s.v.wacht(); assert.equal(s.bestanden().length, 0); assert.equal(s.v.een(b.id).klaar, true);
  const c = await s.stuur([foto('c.jpg', 'blue')], { sleutel: sl(3) }); assert.equal(s.bestanden().length, 2); s.v.terug(sl(3)); await s.v.wacht(); assert.equal(s.v.een(c).zin, 'Teruggehaald uit de Brain.'); assert.ok(s.v.een(c).klaar, JSON.stringify([s.v.db.prepare('SELECT * FROM invoer WHERE id = ?').get(c).fout, s.fouten])); assert.equal(s.bestanden().length, 0);
  // Intake nam het aan, maar de pod viel om vóór hij dat opschreef: terugnemen vindt het daar toch
  const e = await s.stuur([], { tekst: 'Proefnotitie over de schuur en de ladder', sleutel: sl(4) }); assert.equal(s.bestanden().length, 1); s.v.db.prepare("UPDATE invoer SET stand = 'wacht', stuk_id = NULL WHERE id = ?").run(e); s.v.terug(sl(4)); await s.v.wacht(); assert.equal(s.bestanden().length, 0); assert.ok(s.v.een(e).klaar);
  assert.equal(s.v.terug('toestel|bestaat-niet'), false); const d = await s.neem([foto('a.jpg', 'red')]); s.v.sluit(); s.v = V.maak(s.opties); await s.v.hervat(); await s.v.wacht(); await new Promise((j) => setTimeout(j, 250)); assert.ok(s.v.een(d.id).titel);
  s.nu += 31 * 86400000; await s.v.hervat(); assert.ok(!fs.existsSync(path.join(s.map, 'bestand', d.id, '1')), 'na een maand weg: ligt in Intake'); s.sluit();
});
test('pdf: rechtop, zonder verlies als het past, anders kleiner; een kapotte foto wordt genoemd', { skip: ZONDER }, async () => {
  const doel = path.join(basis, 'x.pdf'), a = foto('a.jpg', 'red'), kapot = path.join(basis, 'k.jpg'); fs.writeFileSync(kapot, 'niets'); let u = await py('invoer-pdf.py', [doel, '9000000', a, foto('b.jpg', 'green')]); assert.deepEqual(u, { heel: true, bladzijden: 2, mist: [] }); assert.ok(fs.readFileSync(doel).includes(fs.readFileSync(a)));
  u = await py('invoer-pdf.py', [doel, '9000000', a, kapot, foto('p.png', 'blue')]); assert.deepEqual(u, { heel: false, bladzijden: 2, mist: [2] });
});
test('route: uploads van dit toestel, eerst bewaard dan weg; ontbreekt er een, dan opnieuw', async () => {
  const map = path.join(basis, 'route'), kern = V.maak({ map: path.join(map, 'k'), klein: async () => { throw new Error('x'); }, lever: async () => ({ ok: false, http: 503 }), plek: () => null, plekNaam: () => null, later: () => {} }), uit = [];
  const S = { SERVER_ECHT: false, appStaat: { tellers: {} }, appStuur: (r, st, j) => uit.push([st, j]), appWeiger: (r, st, f) => uit.push([st, f]), appTeller: () => true, appUploadMap: (a, b) => path.join(map, a.id, b), appUploadLijst: (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => /^\d+$/.test(n)).map((n) => ({ n: Number(n), naam: 'brief.txt' })) : []),
    fs, path, intake: { leverIntern: () => {} }, intakeLiveBron: () => true, intakeRouterHaal: () => null, logError: (w, e) => uit.push([w, e.message]), nu: () => 'nu', schrijfLog: () => {}, serverPad: () => path.join(map, 'k'), serverProefDeel: (x) => x, smalKind: async () => ({}), harvesterClaude: async () => ({}), podMap: ROOT, require: (p) => (p.endsWith('invoer.js') ? { maak: () => kern } : require(p)) };
  const { appInvoer, invoerInfo } = require('../server-delen/invoer.js')(S), a = { id: 't1' }, doe = async (r, d) => { await appInvoer({}, { _app: {} }, a, r, d); return uit.pop(); }, b = 'beurt-0001';
  assert.equal((await doe('POST /app/invoer', { id: b, delen: [{ beurt: b, n: [1] }] }))[0], 409); fs.mkdirSync(path.join(map, 't1', b), { recursive: true }); fs.writeFileSync(path.join(map, 't1', b, '1'), 'een brief');
  const r = await doe('POST /app/invoer', { id: b, delen: [{ beurt: b, n: [1] }], tekst: 'x' }); assert.equal(r[0], 200); assert.equal(r[1].stuk.beurt, b); assert.ok(!fs.existsSync(path.join(map, 't1', b))); assert.equal((await doe('POST /app/invoer', { id: b, delen: [{ beurt: b, n: [1] }] }))[0], 200, 'herhaling zonder bestanden');
  assert.equal((await doe('GET /app/invoer'))[1].stukken.length, 1); assert.equal((await doe('POST /app/invoer', { id: '../x' }))[0], 400); assert.equal((await doe('POST /app/invoer', { id: 'leeg-00001' }))[0], 400); assert.equal((await doe('POST /app/invoer/terug', { id: b }))[1].terug, true); assert.equal(invoerInfo().aan, true); await kern.wacht(); kern.sluit();
});
