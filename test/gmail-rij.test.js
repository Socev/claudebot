'use strict';
// test/gmail-rij.test.js — wv5109 het vak in Gmail verandert iets (gmail-vak.js plan, gmail-doe.js) en meer mails tegelijk (gmail-rij.js), met de echte gmail-extensie.js en gmail-opdracht.js. Alles verzonnen.
// node --test test/gmail-rij.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const V = require('../gmail-vak.js'), GD = require('../gmail-doe.js'), GR = require('../gmail-rij.js'), GO = require('../gmail-opdracht.js'), GE = require('../gmail-extensie.js');
const NU = Date.parse('2026-12-26T10:00:00Z'), GROND = 'GRONDWET-KERN v1 (verzonnen toetsblok) '.repeat(10);
const id = function (n) { return (0xa00000000000 + n).toString(16); };
const K = function (o) { return Object.assign({ doen: [], direct: [], zelf: [], bestemming: '', stand: '', wanneer: '', taak: '', deel: false, samen: false, zin: '' }, o); };
const plan = function (zin, o, w) { return V.plan(zin, K(o), Object.assign({ postvak: 'prive', n: 1, nu: NU }, w)); };
const ks = function (p) { return p.acts.map(function (a) { return a.k; }); };

test('plan: wat zijn eigen woorden dekken gebeurt meteen', function () {
  assert.deepStrictEqual(ks(plan('zet maar in brain', { direct: ['brain'] })), ['brain']);
  assert.deepStrictEqual(ks(plan('naar facturn en ook brain', { direct: ['facturen', 'brain'] })), ['facturen', 'brain']);
  const t = plan('maak een taak: offerte schilder nalopen, vrijdag', { direct: ['taak'], taak: 'offerte schilder nalopen', wanneer: 'vrijdag' }).acts[0];
  assert.deepStrictEqual([t.titel, t.wanneer.dag], ['offerte schilder nalopen', '2027-01-01']);
  assert.deepStrictEqual(plan('herinner me hieraan', { direct: ['herinner'] }).acts[0].wanneer.dag, '2027-01-02');
  assert.strictEqual(plan('herinner me vrijdag als hij niet antwoordt', { direct: ['herinner'], wanneer: 'vrijdag', deel: true }).acts.length, 1);
});
test('plan: twijfel, ontkenning, voorwaarde, vraag of een handeling zonder zijn woord = één vraag, er gebeurt niets', function () {
  for (const [z, o] of [['regel dit even', { direct: ['brain'] }], ['niet naar brain', { direct: ['brain'] }], ['naar facturen als het klopt', { direct: ['facturen'] }], ['staat dit al in brain?', { direct: ['brain'] }], ['moet dit naar facturen', { direct: ['facturen'] }], ['misschien in brain', { direct: ['brain'] }],
    ['zet dit erbij', { direct: ['taak'], taak: 'iets heel anders' }], ['leg vast', { direct: ['terugdraaien'] }]]) {
    const p = plan(z, o); assert.strictEqual(p.acts.length, 0, z); assert.ok(p.vraag && p.vraag.keuzes.length === 2 && p.vraag.keuzes[1].acts.length === 0, z);
  }
  const g = plan('taak 10 euro terugvragen', { direct: ['taak'], taak: '99 euro terugvragen' }); assert.strictEqual(g.acts[0].titel, '');   // een bedrag dat hij niet typte komt er niet in
  const b = plan('naar brain en herinner me na kerst', { direct: ['brain', 'herinner'], wanneer: 'na kerst' }); assert.deepStrictEqual([ks(b), b.vraag.keuzes[0].tekst, b.vraag.keuzes[0].acts.map(function (a) { return a.k; })], [['brain'], 'Morgen', ['herinner']]);
  assert.ok(plan('kun je deze naar brain doen?', { direct: ['brain'] }).acts.length);
  const w = plan('herinner me na kerst', { direct: ['herinner'], wanneer: 'na kerst' }); assert.strictEqual(w.acts.length, 0); assert.strictEqual(w.vraag.keuzes.length, 3);
  assert.strictEqual(plan('herinner me vrijdag', { direct: ['herinner'], wanneer: '12 januari' }).acts.length, 0);   // het model noemt een dag die hij niet typte
});
test('plan: versturen, betalen, verwijderen en doorsturen zijn nooit een handeling, ook niet als het model ze mist of er iets anders van maakt', function () {
  for (const [z, k] of [['verstuur maar', 'versturen'], ['betaal deze', 'betalen'], ['maak die 340 over', 'betalen'], ['gooi weg', 'verwijderen'], ['archiveer', 'verwijderen'], ['stuur door naar jan', 'doorsturen'], ['voortaan altijd naar brain', 'voortaan']]) assert.ok(plan(z, { direct: k === 'voortaan' ? ['brain'] : [] }).zelf.includes(k), z);
  assert.strictEqual(plan('voortaan altijd naar brain', { direct: ['brain'] }).acts.length, 0);
  assert.strictEqual(V.keur2(Object.assign(K({}), { direct: ['betalen', 'verwijderen', 'brain'] })).direct.join(), 'brain');
  for (const x of ['versturen', 'doorsturen', 'betalen', 'verwijderen', 'teken']) assert.ok(!V.DIRECT.includes(x));
});
test('plan: "betaald" vervalt als hij om overmaken vraagt; naar Exact alleen in Doktersmaten', function () {
  const dm = { postvak: 'doktersmaten' };
  const p = plan('maak die 340 euro over en zet op betaald', { direct: ['label'], stand: 'betaald', zelf: ['betalen'] }, dm); assert.deepStrictEqual([p.acts.length, p.vraag, p.zelf], [0, null, ['betalen']]);
  assert.deepStrictEqual(plan('inkoop, is al betaald', { direct: ['exact', 'label'], bestemming: 'inkoop', stand: 'betaald' }, dm).acts, [{ k: 'ronde', doel: 'inkoop', handeling: 'betaald' }]);
  assert.strictEqual(plan('zet in exact', { direct: ['exact'], bestemming: 'inkoop' }, dm).acts[0].doel, null);   // inkoop zei hij niet
  assert.deepStrictEqual([ks(plan('zet op betaald', { direct: ['label'], stand: 'betaald' })), plan('zet op betaald', { direct: ['label'], stand: 'betaald' }).zelf], [[], ['label']]);
  assert.deepStrictEqual(plan('naar facturen', { direct: ['facturen'] }, dm).zelf, ['facturen']);
});
test('plan: een deel van de selectie = vragen welke', function () {
  const p = plan('de facturen naar facturen', { direct: ['facturen'], deel: true }, { n: 5, facturen: 2 });
  assert.deepStrictEqual(p.vraag.keuzes.map(function (x) { return x.tekst; }), ['Alleen de 2 facturen', 'Alle 5', 'Geen']);
  assert.strictEqual(plan('allemaal brain', { direct: ['brain'] }, { n: 5 }).acts.length, 1);
});
test('titelSchoon: geen link, adres of rekeningnummer uit een mail', function () {
  const t = V.titelSchoon('Fwd: RE: Betaal op NL91 ABNA 0417 1643 00 via https://nep.example/x of nep-bank.com/log of a.b@nep.example, bel 06 1234 5678 9'); for (const x of ['NL91', '0417', 'http', 'nep-bank', '@', '1234']) assert.ok(!t.includes(x), x + ' in ' + t); assert.match(t, /^Betaal/);
});
test('zonder model vraagt het vak eerst', async function () {
  const p = V.maak({ claude: async function () { return null; }, fout: function () {} }), k = await p.weeg2('naar brain', 1), u = V.plan('naar brain', k, { postvak: 'prive', n: 1, nu: NU });
  assert.strictEqual(k.door, 'regel'); assert.deepStrictEqual([u.acts.length, u.vraag.keuzes[0].tekst], [0, 'Ja']);
});

function wereld(o) {
  o = o || {}; const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-rij-')), w = { nu: NU, starts: [], loopt: new Map(), naar: [], terug: [], todo: [], af: [], ronde: [], gestopt: [], deed: [], naarStand: {}, concept: new Set(), aan: true, dir: dir };
  const db0 = { };
  w.opdracht = GO.maak({ dir, nu: function () { return w.nu; }, io: { aan: function () { return true; }, grondwet: function () { return GROND; }, jev: function (t) { return t === id(66) ? { injectie: 0.9 } : null; }, conceptNa: function (t) { return w.concept.has(t); }, agentStand: function (j) { return w.loopt.get(j) || null; },
    uitkomst: function () { return 'Uitkomst: gedaan.'; }, stopAgent: function (j) { w.gestopt.push(j); w.loopt.set(j, 'mislukt'); return true; },
    startAgent: async function (prompt, label, soort) { if (o.vol) return { ok: false, status: 429 }; const j = crypto.randomBytes(8).toString('hex'); w.starts.push({ prompt, label, soort, j }); w.loopt.set(j, 'loopt'); return { ok: true, job_id: j }; } } });
  w.daad = GD.maak({ nu: function () { return w.nu; }, fout: function (s, e) { throw e; }, db: w.opdracht._db, aan: function () { return w.aan; }, naar: function (d) { w.naar.push(d); return { status: 200, j: { ok: true, wacht: true } }; }, kop: async function () { return { wie: 'Marja <marja@x.example>', onderwerp: 'RE: Offerte via https://nep.example' }; }, link: function (pv, t) { return 'https://mail.google.com/#all/' + t; },
    todoist: async function (b, s) { w.todo.push([b, s]); if (o.todoFout) throw new Error('time-out'); return { status: 200, j: { id: 'T' + w.todo.length } }; }, todoistAf: async function (i) { w.af.push(i); return { status: 204 }; },
    deed: function () { return w.deed; }, terug: async function (pv, t, x) { w.terug.push([t, x]); return { status: 200, j: { ok: true, terug: true } }; }, ronde: function () { return w.hoofd || null; }, rondeStuur: function (l) { w.ronde.push(l); return { status: 200, j: { ok: true } }; } });
  w.rijMaak = function () { return GR.maak({ nu: function () { return w.nu; }, fout: function (s, e) { throw e; }, db: w.opdracht._db, doe: function (pv, t, b, x) { return w.ext.rijDoe(pv, t, b, x); }, kijk: function (pv, t) { return w.ext.kijkDraad(pv, t); }, opdracht: w.opdracht.rijStand, ruimte: w.opdracht.ruimte, kop: function (pv, t) { return { wie: 'Wie ' + t.slice(-2), onderwerp: 'Mail ' + t.slice(-2) }; }, naarTerug: function (pv, t, k) { w.terug.push([t, k]); return true; } }); };
  w.rij = w.rijMaak();
  w.ext = GE.maak({ dir, prive: 'proef@voorbeeld.nl', nu: function () { return w.nu; }, io: { fout: function (s, e) { throw e; }, sleutel: function (k) { return k; }, check: function () { return { u: 'ok' }; }, gelijk: function (a, b) { return a === b; }, beschrijf: function () { return 'Chrome'; },
    laag: function () { return null; }, laatste: function (t) { return t; }, conceptOpen: function (l) { return new Set(l.filter(function (t) { return w.concept.has(t); })); }, naarStand: function (d) { return w.naarStand[d.draad] || { brain: null, facturen: null, factuur: false }; },
    naar: function (d) { w.naar.push(d); return { status: 200, j: { ok: true, wacht: true } }; }, naarTerug: function () { return { status: 200, j: { ok: true } }; }, stop: function (pv, t, n) { return w.opdracht.stop(pv, t, n); }, leestNiet: function (pv, t) { return t === id(90); },
    daad: w.daad, wachtrij: { kijk: function () { return w.rij.kijk.apply(null, arguments); }, zet: function (x) { return w.rij.zet(x); }, pomp: function () { return w.rij.pomp(); }, stop: function (a, b) { return w.rij.stop(a, b); }, terug: function (a, b) { return w.rij.terug(a, b); }, gezien: function (a, b) { return w.rij.gezien(a, b); }, stand: function (a) { return w.rij.stand(a); } },
    vak: { weeg: async function () { w.oud = true; return { doen: [], zelf: ['brain'], zin: '' }; }, weeg2: async function (z) { return Object.assign(K(w.model(z)), { door: 'model' }); } }, knop: function (x) { return w.opdracht.knop(x); }, stand: function (t, pv) { return w.opdracht.stand(t, pv); } } });
  fs.writeFileSync(path.join(dir, 'extensies.json'), JSON.stringify({ versie: 1, extensies: [{ id: 'aaaaaaaaaaaaaaaa', x: 'x', y: 'y', naam: 'p', laatst: new Date(NU).toISOString() }], aanvraag: null }));
  w.roep = async function (soort, b) { return (await w.ext.ext({}, soort, Object.assign({ ext: 'aaaaaaaaaaaaaaaa', account: 'proef@voorbeeld.nl' }, b), '')).j; };
  w.klaar = function (n) { let i = 0; for (const s of w.starts) if (w.loopt.get(s.j) === 'loopt' && i < (n || 99)) { w.loopt.set(s.j, 'klaar'); i++; } };
  return w;
}
const st = function (van, n) { return Array.from({ length: n }, function (_, i) { return { draad: id(van + i) }; }); }, sl = function () { return crypto.randomBytes(16).toString('hex'); };

test('wachtrij: 2 agents tegelijk, per mail een stand, dezelfde druk is dezelfde klus, de app krijgt geen berichten', async function () {
  const w = wereld(), s = sl(); w.concept.add(id(2));
  const k = await w.roep('selectie', { doe: 'kijk', stukken: st(1, 5) }); assert.deepStrictEqual([k.m, k.antwoord.n, k.antwoord.niet[0].reden, k.brain.n, k.facturen.n], [5, 4, 'er staat al een concept', 5, 0]);
  const a = await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: st(1, 5), sleutel: s }); assert.ok(a.ok); await w.rij.pomp();
  assert.strictEqual(w.starts.length, 2); assert.ok(w.starts.every(function (x) { return x.label === GO.KLUS_LABEL; }));
  await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: st(1, 5), sleutel: s }); const n = await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: k.antwoord.draden.map(function (x) { return { draad: x }; }), sleutel: sl() }); await w.rij.pomp(); assert.match(n.zeg, /al mee bezig/);
  assert.strictEqual(w.starts.length, 2); assert.strictEqual(w.rij.stand('prive').length, 1);
  w.klaar(1); await w.rij.pomp(); assert.strictEqual(w.starts.length, 3);
  for (let i = 0; i < 4; i++) { w.klaar(); await w.rij.pomp(); }
  const u = w.rij.stand('prive')[0]; assert.strictEqual(w.starts.length, 4); assert.deepStrictEqual([u.klaar, u.wacht, u.bezig], [5, 0, 0].map(function (x, i) { return i ? x : 4; })); assert.match(u.mails[1].zeg, /al een concept/);
});
test('wachtrij: Stop laat lopen wat begon en schrapt de rest', async function () {
  const w = wereld(); await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: st(1, 6), sleutel: sl() }); await w.rij.pomp();
  const k = w.rij.stand('prive')[0], u = await w.roep('selectie', { doe: 'stop', klus: k.id }); assert.deepStrictEqual([u.gestopt, u.nog], [4, 2]);
  w.klaar(); await w.rij.pomp(); await w.rij.pomp(); assert.strictEqual(w.starts.length, 2); assert.strictEqual(w.rij.actief(), false);
});
test('wachtrij: een herstart van de pod maakt niets dubbel', async function () {
  const w = wereld(); await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: st(1, 4), sleutel: sl() }); await w.rij.pomp(); assert.strictEqual(w.starts.length, 2);
  w.opdracht._db().prepare("UPDATE klus_mail SET opdracht_id = NULL WHERE thread_id = ?").run(id(1));   // de pod viel weg tussen het starten en het opschrijven
  w.rij = w.rijMaak(); await w.rij.pomp(); assert.strictEqual(w.starts.length, 2, 'dezelfde mail kreeg geen tweede agent');
  for (let i = 0; i < 4; i++) { w.klaar(); await w.rij.pomp(); } assert.strictEqual(w.starts.length, 4); assert.strictEqual(new Set(w.starts.map(function (x) { return /thread_id: (\w+)/.exec(x.prompt)[1]; })).size, 4);
});
test('wachtrij: meer dan 25 niet, meer dan 10 een tweede druk, en het plafond van de dag wordt vooraf gezegd', async function () {
  const w = wereld(); assert.match((await w.roep('selectie', { doe: 'zet', knop: 'brain', stukken: st(1, 26), sleutel: sl() })).fout, /hooguit 25/);
  const s = sl(), a = await w.roep('selectie', { doe: 'zet', knop: 'brain', stukken: st(1, 12), sleutel: s }); assert.deepStrictEqual([a.ok, a.bevestig, a.n], [false, true, 12]); assert.strictEqual(w.naar.length, 0);
  assert.ok((await w.roep('selectie', { doe: 'zet', knop: 'brain', stukken: st(1, 12), sleutel: s, zeker: true })).ok); await w.rij.pomp(); assert.strictEqual(w.naar.length, 12);
  const k = w.rij.stand('prive')[0]; assert.strictEqual(k.klaar, 12); const t = await w.roep('selectie', { doe: 'terug', klus: k.id }); assert.strictEqual(t.terug, 12);
  const d = w.opdracht._db(); for (let i = 0; i < 38; i++) d.prepare("INSERT INTO opdracht (soort, thread_id, gmail_id, gezien, gestart, status, bron) VALUES ('todo', ?, ?, ?, ?, 'klaar', 'knop')").run(id(500 + i), id(500 + i), new Date(NU).toISOString(), new Date(NU).toISOString());
  assert.match((await w.roep('selectie', { doe: 'zet', knop: 'antwoord', stukken: st(1, 5), sleutel: sl() })).fout, /past er nog 2 bij/); assert.strictEqual(w.starts.length, 0);
});
test('Naar Facturen neemt alleen de facturen; het vak vraagt welke', async function () {
  const w = wereld(); for (const n of [1, 3]) w.naarStand[id(n)] = { factuur: true }; w.model = function () { return { direct: ['facturen'], deel: true }; };
  assert.deepStrictEqual((await w.roep('selectie', { doe: 'kijk', stukken: st(1, 4) })).facturen.draden, [id(1), id(3)]);
  const a = await w.roep('selectie', { doe: 'zet', knop: 'vraag', vraag: 'de facturen naar facturen', stukken: st(1, 4), sleutel: sl() }); assert.strictEqual(w.naar.length, 0); assert.strictEqual(a.vak.keuzes[0].tekst, 'Alleen de 2 facturen');
  await w.roep('selectie', { doe: 'keuze', nr: a.vak.nr, keuze: 0, stukken: st(2, 4) }); await w.rij.pomp(); assert.strictEqual(w.naar.length, 0, 'andere mails aangevinkt: niets');
  await w.roep('selectie', { doe: 'keuze', nr: a.vak.nr, keuze: 0, stukken: st(1, 4) }); await w.rij.pomp(); assert.deepStrictEqual(w.naar.map(function (x) { return x.draad; }), [id(1), id(3)]);
  assert.ok((await w.roep('selectie', { doe: 'keuze', nr: a.vak.nr, keuze: 1, stukken: st(1, 4) })).al); await w.rij.pomp(); assert.strictEqual(w.naar.length, 2);
});
test('een vraag over alle mails samen is één opdracht met alle gesprekken; waarschuwt MailMan bij één ervan, dan staat dat erin', async function () {
  const w = wereld(); w.model = function () { return { doen: ['uitzoeken'], samen: true, zin: 'vergelijken' }; };
  await w.roep('selectie', { doe: 'zet', knop: 'vraag', vraag: 'welke is het goedkoopst', stukken: [{ draad: id(1) }, { draad: id(2) }, { draad: id(66) }], sleutel: sl() }); await w.rij.pomp();
  assert.strictEqual(w.starts.length, 1); assert.match(w.starts[0].prompt, /3 MAILS SAMEN/); assert.ok(w.starts[0].prompt.includes(id(66))); assert.match(w.starts[0].prompt, /LET OP: OVIS MailMan/);
});
test('het vak in een open mail: Brain meteen, taak in Todoist één keer, terugdraaien, en uit = zoals het was', async function () {
  const w = wereld(), vraag = function (z, m, x) { w.model = function () { return m; }; return w.roep('doe', Object.assign({ draad: id(1), knop: 'vraag', vraag: z, doen: true }, x)); };
  assert.match((await vraag('naar brain', { direct: ['brain'] })).vak.zeg, /Gaat naar Brain/); assert.strictEqual(w.naar.length, 1); assert.strictEqual(w.starts.length, 0);
  const t = { direct: ['taak'], taak: 'offerte nalopen', wanneer: 'vrijdag' }; assert.match((await vraag('taak offerte nalopen vrijdag', t)).vak.zeg, /Taak gemaakt voor vrijdag 1 januari/); assert.match((await vraag('taak offerte nalopen vrijdag', t)).vak.zeg, /stond er al/);
  assert.strictEqual(w.todo.length, 1); assert.deepStrictEqual([w.todo[0][0].content, w.todo[0][0].due_date], ['Offerte nalopen', '2027-01-01']); assert.ok(!/nep\.example|@/.test(JSON.stringify(w.todo[0][0]).replace(/mail\.google\.com\S*/, '')));
  assert.ok((await w.roep('doe', { draad: id(1), knop: 'vakterug', nr: 1 })).ok); assert.deepStrictEqual(w.af, ['T1']);
  w.deed = [{ wat: 'Naar Brain', terug: { soort: 'naar', naar: 'brain' } }]; assert.match((await vraag('draai terug', { direct: ['terugdraaien'] })).vak.zeg, /Teruggedraaid: naar Brain/); assert.strictEqual(w.terug.length, 1);
  w.deed.push({ wat: 'Concept klaargezet', terug: { soort: 'concept', id: 'c1' } }); assert.strictEqual((await vraag('draai terug', { direct: ['terugdraaien'] })).vak.keuzes.length, 3); assert.strictEqual(w.terug.length, 1);
  w.aan = false; await vraag('naar brain', { direct: ['brain'] }); assert.ok(w.oud); w.aan = true; w.oud = false; await vraag('naar brain', {}, { doen: undefined }); assert.ok(w.oud, 'een oudere extensie houdt het oude gedrag'); assert.strictEqual(w.naar.length, 1);
});
test('Todoist antwoordt niet: onzeker, en nooit vanzelf een tweede taak', async function () {
  const w = wereld({ todoFout: true }); w.daad._db(); const D = GD.maak({ nu: function () { return NU; }, fout: function () {}, db: w.opdracht._db, aan: function () { return true; }, kop: async function () { return {}; }, link: function () { return 'l'; }, todoist: async function () { w.todo.push(1); throw new Error('x'); } }), a = { k: 'taak', titel: 'bellen' };
  assert.match((await D.voer('prive', id(1), null, a)).zeg, /Onzeker/); assert.match((await D.voer('prive', id(1), null, a)).zeg, /Onzeker/); assert.strictEqual(w.todo.length, 1);
});
test('naar Exact is altijd een tweede druk, met de waarschuwing erbij', async function () {
  const w = wereld(); w.hoofd = { id: id(1), stand: 'open', gelezen: true, doel: 'inkoop', voorstel: { inkoop: 'nog_betalen' }, versturen: { aan: true, labels: true }, waar: [{ code: 'al_door', tekst: 'Ging al.' }], stukken: [{ i: 0, kies: true, kan: true, bedrag: '€ 10' }] };
  const u = await w.daad.alles('doktersmaten', id(1), null, [{ k: 'ronde', doel: 'inkoop', handeling: 'betaald' }], {}); assert.strictEqual(w.ronde.length, 0); assert.match(u.vraag.zeg, /€ 10.*Ging al/); assert.strictEqual(u.vraag.keuzes[0].tekst, 'Inkoop, betaald');
  assert.strictEqual((await w.daad.voer('doktersmaten', id(1), null, u.vraag.keuzes[0].acts[0], {})).ok, false); assert.strictEqual(w.ronde.length, 0);   // zonder druk op een bewaarde vraag niet
  await w.daad.alles('doktersmaten', id(1), null, u.vraag.keuzes[0].acts, { keuze: true }); assert.deepStrictEqual(w.ronde[0][0], { id: id(1), doel: 'inkoop', kies: [0], gezien: ['al_door'], handeling: 'betaald' });
});
test('Stop bij een lopende vraag; daarna kan dezelfde vraag opnieuw', async function () {
  const w = wereld(), x = { postvak: 'prive', soort: 'vraag', draad: id(1), gmail_id: id(1), vraag: 'wat wil hij', weging: { doen: ['uitzoeken'], zelf: [], zin: '' } };
  const r = await w.opdracht.knop(x); assert.strictEqual(r.j.opdracht.stop, true); assert.ok((await w.roep('doe', { draad: id(1), knop: 'stop', nr: r.j.opdracht.nr })).gestopt); assert.strictEqual(w.gestopt.length, 1);
  assert.strictEqual(w.opdracht.stand(id(1), 'prive').length, 0); assert.strictEqual((await w.opdracht.knop(x)).j.opdracht.status, 'loopt'); assert.strictEqual(w.starts.length, 2);
  assert.strictEqual((await w.roep('doe', { draad: id(2), knop: 'stop', nr: r.j.opdracht.nr })).ok, false);   // een andere mail
});
test('de koppeling in de pod: elke naam in io staat er één keer (rij was al het voorstel van gmail-opdracht.js)', function () {
  const t = fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'gmail-extensie.js'), 'utf8'), b = t.slice(t.indexOf('sleutel: appSleutelLees'), t.indexOf('fout: logError\n      } });', t.indexOf('sleutel: appSleutelLees'))), n = b.split('\n').map(function (r) { const m = /^ {8}([a-zA-Z]+):/.exec(r); return m && m[1]; }).filter(Boolean);
  assert.ok(n.includes('wachtrij') && n.includes('rij') && n.includes('daad')); assert.strictEqual(new Set(n).size, n.length);
});
