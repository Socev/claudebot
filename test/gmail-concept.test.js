'use strict';
// test/gmail-concept.test.js — wv5083 (Socev in Gmail 0.10): Zoek en maak concept met een open vraag (gmail-concept.js), het leesluik van de schrijver (gmail-concept-luik.js) en de aansluiting in
// gmail-opdracht.js en gmail-extensie.js. Alles verzonnen, geen echt model. node --test test/gmail-concept.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const G = require('../gmail-concept.js'), L = require('../gmail-concept-luik.js'), GO = require('../gmail-opdracht.js');
const D = '18c7a2b3c4d50001', B1 = '18c7a2b3c4d50002', AND = '18c7a2b3c4d50009', O = G.OPEN, dag = function (n) { return new Date(Date.now() - n * 864e5).toISOString(); };
const mailB = function (id, van, tekst, n, o) { return Object.assign({ id: id, thread_id: D, van: van, aan: 'd.schaap@gmail.com', cc: '', datum: dag(n), onderwerp: 'Re: Offerte', tekst: tekst, labels: [], bijlagen: [] }, o); };
const eigenAdres = function (a) { return a === 'd.schaap@gmail.com'; };
const luikIo = function (o) { return Object.assign({ eigenAdres: eigenAdres, mailZoek: async function () { return []; }, mailLees: async function () { return null; }, bijlagen: async function () { return []; }, bijlageTekst: async function () { return ''; }, vaultZoek: async function () { return []; }, vaultTijd: async function () { return Date.now() - 5 * 864e5; }, vaultLees: async function () { return ''; }, agenda: async function () { return []; }, contact: async function () { return []; }, facturen: async function () { return null; }, nmbrs: async function () { return null; } }, o); };
const wacht = async function (f) { for (let i = 0; i < 200 && !f(); i++) await new Promise(function (k) { setTimeout(k, 5); }); };

// Een pod in het klein. m = { schrijf, keur: [antwoorden], herschrijf, afmaak }
function opstel(m, o) {
  o = o || {}; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-')), roep = [], gezet = [], agents = []; let ber = o.ber || [mailB(B1, 'Marja <marja@x.example>', 'Dag David, komt donderdag 8 januari om 16:00 uit? Groet, Marja', 1)]; const st = { aan: true };
  let C = null;
  const opdracht = GO.maak({ dir: dir, fout: function (s, e) { throw e; }, io: { aan: function () { return true; }, grondwet: function () { return 'GRONDWET '.repeat(40); }, jev: function () { return null; }, concept: function () { return C; }, agentStand: function () { return 'loopt'; }, conceptNa: function () { return false; },
    startAgent: async function (p, l) { agents.push({ p: p, l: l }); return { ok: true, job_id: 'a'.repeat(16) }; } } });
  C = G.maak({ db: opdracht._db, fout: function (s, e) { roep.push(['fout', String(e && e.message)]); }, log: function () {}, aan: function () { return st.aan; }, eigenAdres: eigenAdres, gesprek: async function () { return { berichten: ber }; }, luik: function (slot) { return L.maakLuik(luikIo(o.luik), { slot: slot }); },
    mailLees: async function () { return null; }, stem: async function () { return ''; }, feiten: o.feiten || function () { return []; }, nieuwer: o.nieuwer || async function () { return false; }, bijlage: async function (b) { return { naam: b.naam, mime: 'application/pdf', inhoud_base64: 'eA==' }; },
    onderzoek: async function (x) { roep.push(['schrijf', x.prompt]); if (o.traag) await new Promise(function (k) { setTimeout(k, o.traag); }); return { ok: true, data: typeof m.schrijf === 'function' ? await m.schrijf(x) : m.schrijf, verbruik: { kosten: 0.1 } }; },
    claude: async function (s, p) { const w = s === G.KEUR_SYSTEEM ? 'keur' : s === G.HERSCHRIJF_SYSTEEM ? 'herschrijf' : 'afmaak'; roep.push([w, p]); const a = w === 'keur' ? (m.keur || []).shift() || { zinnen: [], te_ver: [] } : m[w]; return { ok: !!a, data: a, verbruik: { kosten: 0.01 } }; },
    zet: async function (x) { gezet.push(x); return o.zet || { ok: true, aan: 'marja@x.example', wie: 'Marja' }; } });
  return { C, opdracht, roep, gezet, agents, st, zetBer: function (l) { ber = l; }, rij: function () { return opdracht._db().prepare('SELECT * FROM opdracht ORDER BY id DESC LIMIT 1').get(); }, druk: function (x) { return opdracht.knop(Object.assign({ postvak: 'prive', soort: 'antwoord', draad: D, gmail_id: B1, bericht: B1 }, x)); }, sluit: function () { opdracht._db().close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const KLAAR = { antwoord_nodig: true, reden: '', concept: 'Hoi Marja,\n\nDank voor je bericht. ' + O + '\n\nGroet,\nDavid', vraag: { zin: 'Kun je donderdag 8 januari om 16:00?', keuzes: [{ knop: 'Ja, dat past', tekst: 'Donderdag om 16:00 past prima.' }, { knop: 'Nee', tekst: 'Donderdag lukt niet.' }] }, besluiten: [], bijlagen: [], let_op: '' };

test('bewijs: alleen een letterlijk citaat uit een stuk van David draagt een besluit', function () {
  const m = new Map([['S1', { id: 'S1', soort: 'mail', eigen: true, naam: 'a', tekst: 'Van: David\nAan: x\n\nJa prima, donderdag kan.\n\nOp wo 7 jan 2027 om 12:00 schreef Piet\n<p@x.nl>:\n> Ik betaal het wel' }], ['S2', { id: 'S2', soort: 'mail', eigen: false, naam: 'b', tekst: 'Van: Piet\n\nDavid vindt het goed. De betaling is binnen.' }],
    ['S3', { id: 'S3', soort: 'brain', eigen: false, naam: 'c', tekst: '- 12:01 David: ja doe maar vrijdag\n- 12:02 Piet: mij best, vrijdag dan' }], ['S4', { id: 'S4', soort: 'brain', eigen: true, naam: 'd', tekst: 'David besloot: geen waarnemer in januari.' }]]);
  const b = function (stuk, citaat, soort) { return !!G.bewijs({ stuk: stuk, citaat: citaat, soort: soort || 'ja' }, m); };
  assert.equal(b('S1', 'Ja prima,  donderdag KAN'), true); assert.equal(b('S1', 'Ik betaal het wel'), false, 'het citaat van de ander onder zijn mail');
  assert.equal(b('S1', 'donderdag om 16:00 kan'), false, 'niet letterlijk'); assert.equal(b('S2', 'David vindt het goed'), false, 'een ander zegt het'); assert.equal(b('S2', 'De betaling is binnen', 'stand'), true);
  assert.equal(b('S3', 'ja doe maar vrijdag'), true); assert.equal(b('S3', 'mij best, vrijdag dan'), false); assert.equal(b('S4', 'geen waarnemer in januari'), true); assert.equal(b('S9', 'geen waarnemer in januari'), false); assert.equal(b('S1', 'Ja'), false, 'te kort');
});
test('hooguit één open plek, en nooit een vraag zonder open plek', function () {
  const k = G.kaart('Hoi,\n\n' + O + ' We komen met z\'n vieren. ' + O + '\n\nGroet', KLAAR.vraag); assert.equal(k.tekst.split(O).length, 2); assert.ok(!k.tekst.includes('vieren')); assert.deepEqual(k.vraag.keuzes, [], 'knopteksten passen niet meer');
  assert.equal(G.kaart('Hoi, dank. Groet', KLAAR.vraag).vraag, null); assert.equal(G.kaart('Hoi ' + O, { zin: '', keuzes: [] }).vraag.zin, 'Wat wil je hier antwoorden?');
  assert.deepEqual(G.schoonVraag({ zin: 'x', keuzes: [{ knop: 'Ja', tekst: 'Ja, op [datum]' }, { knop: 'Nee', tekst: 'Nee.' }, { knop: 'nee', tekst: 'Nee!' }] }).keuzes.map(function (x) { return x.knop; }), ['Nee']);
  const kn = G.knipZinnen('Hoi,\n\nDonderdag past prima. Ik betaal morgen.\n\nGroet', ['Donderdag past prima', 'Ik betaal morgen.', 'staat er niet']); assert.equal(kn.tekst, 'Hoi,\n\n' + O + '\n\nGroet'); assert.deepEqual(kn.los, ['staat er niet']);
});
test('luik: slot op datum en gesprek, geen verborgen map, eigen stukken herkend', async function () {
  const oud = { id: AND, thread_id: AND, van: 'David <d.schaap@gmail.com>', aan: 'marja@x.example', onderwerp: 'Offerte', datum: dag(3), labels: ['SENT'] }, nieuw = Object.assign({}, oud, { id: '18c7a2b3c4d5000a', datum: dag(0) }), zelf = Object.assign({}, oud, { id: '18c7a2b3c4d5000b', thread_id: D });
  const io = luikIo({ mailZoek: async function (pv) { return pv === 'prive' ? [oud, nieuw, zelf] : []; }, mailLees: async function () { return { tekst: 'Akkoord met de offerte.' }; }, vaultZoek: async function () { return [{ pad: 'A/oud.md', mtime: Date.now() - 9 * 864e5 }, { pad: 'A/nieuw.md', mtime: Date.now() }, { pad: '.claude/x.md', mtime: 1 }]; }, vaultTijd: async function (p) { return p === 'A/nieuw.md' ? Date.now() : 1e12; }, vaultLees: async function () { return 'tekst'; },
    agenda: async function () { return [{ titel: 'Oud', start: 'a', einde: 'b', updated: dag(9) }, { titel: 'Later', start: 'a', einde: 'b', updated: dag(0) }]; } });
  const l = L.maakLuik(io, { slot: { tot: dag(1), draad: D } }), z = await l.roep('mail_zoek', { zoek: 'offerte before:2020/01/01' });
  assert.ok(z.tekst.includes(AND) && !z.tekst.includes(nieuw.id) && !z.tekst.includes(zelf.id)); assert.ok((await l.roep('mail_lees', { id: nieuw.id })).tekst.startsWith('geweigerd'));
  assert.ok((await l.roep('mail_lees', { id: AND })).tekst.includes('van David zelf')); assert.equal(l.stukken.get('S1').eigen, true);
  const v = (await l.roep('vault_zoek', { woorden: 'offerte' })).tekst; assert.ok(v.includes('oud.md') && !v.includes('nieuw.md') && !v.includes('.claude')); assert.ok((await l.roep('vault_lees', { pad: 'A/nieuw.md' })).tekst.startsWith('niet te lezen')); assert.ok((await l.roep('vault_lees', { pad: '../x.md' })).tekst.startsWith('geweigerd'));
  const a = (await l.roep('agenda', { van: dag(0).slice(0, 10), tot: dag(0).slice(0, 10) })).tekst; assert.ok(a.includes('Oud') && !a.includes('Later')); assert.ok((await l.roep('facturen', { tegenpartij: 'Marja' })).tekst.startsWith('niet beschikbaar'));
  const k = L.maakLuik(luikIo(), {}); for (const t of ['Prima, doen we.\n\nGroet,\nJolanda\n\nOp ma 4 jan 2027 schreef David Schaap:\n> ja', 'Prima.\n\nGroet,\nDavid']) k.vooraf({ id: AND, thread_id: AND, van: 'doktersmaten@hapleusden.nl', aan: 'x@y.example', onderwerp: 'o', datum: dag(1), labels: ['SENT'], tekst: t }, 'doktersmaten');
  assert.deepEqual([k.stukken.get('S1').eigen, k.stukken.get('S2').eigen], [false, true], 'een collega in Doktersmaten is niet David'); assert.ok(k.stukken.get('S1').naam.startsWith('Mail van de praktijk aan x@y.example')); assert.ok(k.stukken.get('S2').naam.startsWith('Mail van David aan x@y.example'));
  assert.equal(L.TOOLS.some(function (t) { return /schrijf|zet|stuur|maak/i.test(t.name); }), false, 'geen schrijvend gereedschap');
});
test('een open vraag: geen concept in Gmail tot hij antwoordt; een knop maakt het af', async function () {
  const p = opstel({ schrijf: KLAAR }); const r = await p.druk(); assert.equal(r.j.opdracht.status, 'loopt'); await wacht(function () { return p.rij().status === 'vraag'; });
  assert.equal(p.gezet.length, 0); assert.equal(p.agents.length, 0); const s = p.opdracht.stand(D)[0]; assert.equal(s.concept.vraag, KLAAR.vraag.zin); assert.deepEqual(s.concept.keuzes, ['Ja, dat past', 'Nee']); assert.ok(s.concept.tekst.includes(O));
  assert.equal((await p.druk()).j.al, true, 'nog eens drukken start niets'); assert.equal(p.opdracht.gedrukt('prive').vraagt.get(D), KLAAR.vraag.zin);
  assert.equal(p.C.kies('prive', AND, s.concept.nr, 0).status, 409, 'ander gesprek'); assert.equal(p.C.kies('prive', D, s.concept.nr, 5).status, 400);
  const deed = require('../gmail-deed.js').maak({ fout: function (w, e) { if (!/mailman|ronde|intake|facturen/.test(String(e && e.message))) throw e; }, register: function () { return []; }, db: function (n) { return n === 'opdracht' ? p.opdracht._db() : null; } }).toon('prive', D), dr = (deed.mail || []).find(function (x) { return /wacht op je antwoord/.test(x.wat); });
  assert.ok(dr && dr.uitleg.includes(KLAAR.vraag.zin), JSON.stringify(deed).slice(0, 300));
  const k = p.C.kies('prive', D, s.concept.nr, 0); assert.equal(p.rij().status, 'loopt'); await k._klaar; assert.equal(p.rij().status, 'concept'); assert.equal(p.gezet[0].tekst, 'Hoi Marja,\n\nDank voor je bericht. Donderdag om 16:00 past prima.\n\nGroet,\nDavid');
  assert.equal(p.C.kies('prive', D, s.concept.nr, 1).status, 409, 'geen tweede'); assert.equal(p.gezet.length, 1); p.sluit();
});
test('zet zo klaar laat een gemerkte open plek achter', async function () {
  const p = opstel({ schrijf: KLAAR }); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); await p.C.kies('prive', D, p.rij().id, 'zo')._klaar;
  assert.ok(p.gezet[0].tekst.includes('[nog in te vullen: Kun je donderdag 8 januari om 16:00?]')); assert.equal(p.opdracht.stand(D)[0].concept.gat, true); p.sluit();
});
test('getypt antwoord maakt het concept af; iets anders is een gewone zin', async function () {
  const m = { schrijf: KLAAR, afmaak: { past: false, concept: '' } }, p = opstel(m); assert.deepEqual(await p.C.typ('prive', D, 'ja'), { past: false }, 'geen open vraag');
  await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); assert.deepEqual(await p.C.typ('prive', D, 'vat dit samen'), { past: false }); assert.equal(p.rij().status, 'vraag');
  m.afmaak = { past: true, concept: 'Hoi Marja,\n\nLiever vrijdag om 10:00.\n\nGroet,\nDavid' }; const tp = p.C.typ('prive', D, 'liever vrijdag 10 uur'); assert.equal(p.C.kies('prive', D, p.rij().id, 0).status, 409, 'een knop terwijl zijn zin gelezen wordt'); assert.equal((await p.C.typ('prive', D, 'nog iets')).status, 409, 'twee tabbladen'); const r = await tp; assert.equal(r.status, 200); await r._klaar; assert.equal(p.gezet[0].tekst, m.afmaak.concept); assert.equal(p.rij().status, 'concept'); p.sluit();
});
test('een ingevuld besluit zonder bron wordt een open plek, en blijft het staan dan haalt code het weg', async function () {
  const fout = Object.assign({}, KLAAR, { concept: 'Hoi Marja,\n\nDonderdag om 16:00 past prima.\n\nGroet,\nDavid', vraag: { zin: '', keuzes: [] }, besluiten: [{ zin: 'Donderdag om 16:00 past prima.', soort: 'afspraak', stuk: 'S1', citaat: 'komt donderdag 8 januari om 16:00 uit' }] });
  const z = { zinnen: [{ zin: 'Donderdag om 16:00 past prima.', soort: 'afspraak', bewijs: 1 }], te_ver: [] };
  let p = opstel({ schrijf: fout, keur: [z], herschrijf: { concept: KLAAR.concept, vraag: KLAAR.vraag } }); await p.druk(); await wacht(function () { return p.rij().status !== 'loopt'; });
  assert.equal(p.rij().status, 'vraag', 'het citaat was van de ander, dus geen bewijs'); assert.equal(p.gezet.length, 0); assert.ok(p.roep.find(function (x) { return x[0] === 'keur'; })[1].includes('BEWIJZEN\n(geen)')); p.sluit();
  p = opstel({ schrijf: fout, keur: [z, z], herschrijf: { concept: fout.concept, vraag: { zin: '', keuzes: [] } } }); await p.druk(); await wacht(function () { return p.rij().status !== 'loopt'; });
  assert.equal(p.rij().status, 'vraag'); assert.equal(p.C.lees(p.rij()).tekst, 'Hoi Marja,\n\n' + O + '\n\nGroet,\nDavid'); p.sluit();
});
test('geen uitslag van de tweede lezer = niets klaarzetten', async function () {
  const p = opstel({ schrijf: Object.assign({}, KLAAR, { concept: 'Hoi Marja, dank! Groet, David' }), keur: [{ stuk: 1 }, { stuk: 1 }] }); await p.druk(); await wacht(function () { return p.rij().status !== 'loopt'; }); assert.equal(p.rij().status, 'mislukt'); assert.equal(p.gezet.length, 0); p.sluit();
});
test('een besluit met een echte bron gaat in één keer door, met de bron erbij', async function () {
  const eigen = { id: AND, thread_id: AND, van: 'David <d.schaap@gmail.com>', aan: 'marja@x.example', onderwerp: 'Offerte', datum: dag(3), labels: ['SENT'], tekst: 'Donderdag 16:00 is goed, staat genoteerd.' };
  const p = opstel({ schrijf: async function (x) { await x.luik.roep('mail_zoek', { zoek: 'offerte' }); const t = (await x.luik.roep('mail_lees', { id: AND })).tekst, s = /STUK (S\d+)/.exec(t)[1]; return Object.assign({}, KLAAR, { concept: 'Hoi Marja,\n\nDonderdag om 16:00 past.\n\nGroet,\nDavid', vraag: { zin: '', keuzes: [] }, besluiten: [{ zin: 'Donderdag om 16:00 past.', soort: 'afspraak', stuk: s, citaat: 'Donderdag 16:00 is goed' }] }); },
    keur: [{ zinnen: [{ zin: 'Donderdag om 16:00 past.', soort: 'afspraak', bewijs: 1 }], te_ver: [] }] }, { luik: { mailZoek: async function (pv) { return pv === 'prive' ? [eigen] : []; }, mailLees: async function () { return eigen; } } });
  await p.druk(); await wacht(function () { return p.rij().status === 'concept'; }); assert.equal(p.gezet.length, 1); const c = p.opdracht.stand(D)[0].concept; assert.equal(c.bronnen.length, 1); assert.ok(c.bronnen[0].link.endsWith('#all/' + AND)); assert.equal(c.vraag, undefined); p.sluit();
});
test('nieuwer bericht, opnieuw na een fout, en een herstart van de pod', async function () {
  let p = opstel({ schrijf: KLAAR }); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); p.zetBer([mailB(B1, 'Marja <marja@x.example>', 'x', 1), mailB('18c7a2b3c4d50003', 'Marja <marja@x.example>', 'Laat maar, al geregeld.', 0)]);
  await p.C.kies('prive', D, p.rij().id, 0)._klaar; assert.equal(p.rij().status, 'mislukt'); assert.ok(/nieuwer bericht/.test(p.rij().uitkomst)); assert.equal(p.gezet.length, 0);
  assert.equal((await p.druk()).j.opdracht.status, 'loopt'); await wacht(function () { return p.rij().status === 'vraag'; }); assert.equal(p.roep.filter(function (x) { return x[0] === 'schrijf'; }).length, 2, 'opnieuw gelezen'); p.sluit();
  const zet = { ok: false, reden: 'bestaand', zin: 'Er staat al een concept.' }; p = opstel({ schrijf: KLAAR }, { zet: zet }); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); await p.C.kies('prive', D, p.rij().id, 0)._klaar; assert.equal(p.rij().status, 'mislukt');
  Object.assign(zet, { ok: true }); await p.druk(); await wacht(function () { return p.rij().status === 'concept'; }); assert.equal(p.roep.filter(function (x) { return x[0] === 'schrijf'; }).length, 1, 'tekst was al af'); p.sluit();
  p = opstel({ schrijf: KLAAR }); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); const db = p.opdracht._db(), id = p.rij().id;
  db.prepare("UPDATE opdracht SET status = 'loopt', concept = ?, gestart = ? WHERE id = ?").run(JSON.stringify({ fase: 'lezen', pogingen: 0 }), new Date().toISOString(), id); p.opdracht.afloop(); assert.equal(p.rij().status, 'loopt'); await wacht(function () { return p.rij().status === 'vraag'; }); assert.equal(p.rij().status, 'vraag', 'één keer opnieuw begonnen');
  db.prepare("UPDATE opdracht SET status = 'loopt', concept = ? WHERE id = ?").run(JSON.stringify({ fase: 'zetten', pogingen: 0 }), id); p.opdracht.afloop(); assert.equal(p.rij().status, 'mislukt'); assert.ok(/Onzeker/.test(p.rij().uitkomst), 'midden in het klaarzetten niet raden'); p.sluit();
});
test('uit = de knop doet wat hij deed; aan = de drie regels ook bij de andere wegen', async function () {
  const p = opstel({ schrijf: KLAAR }); p.st.aan = false; await p.druk(); assert.equal(p.agents.length, 1); assert.ok(!p.agents[0].p.includes('BESLUITEN.')); assert.equal(p.roep.length, 0);
  p.st.aan = true; await p.opdracht.knop({ postvak: 'prive', soort: 'vraag', draad: AND, gmail_id: AND, vraag: 'zet een antwoord klaar' }); assert.ok(p.agents[1].p.includes('BESLUITEN.')); p.sluit();
});
test('een antwoord-voorstel gaat dezelfde weg, met zijn aanvulling als bron', async function () {
  const p = opstel({ schrijf: KLAAR }); await p.opdracht.knop({ postvak: 'prive', soort: 'voorstel', draad: D, gmail_id: B1, bericht: B1, vraag: 'zeg dat het goed is', voorstel: { id: 'b'.repeat(16), soort: 'antwoord', zin: 'Antwoord Marja' } });
  await wacht(function () { return p.rij().status === 'vraag'; }); assert.equal(p.agents.length, 0); assert.ok(p.roep[0][1].includes('zeg dat het goed is')); assert.ok(p.roep[0][1].includes('van David zelf')); p.sluit();
});
test('waarden zonder bron en een bijlage die er niet is worden gezegd', async function () {
  const p = opstel({ schrijf: Object.assign({}, KLAAR, { concept: 'Hoi Marja, bijgaand de nota van € 450. ' + O + ' Groet', vraag: { zin: 'Akkoord?', keuzes: [{ knop: 'Ja', tekst: 'Akkoord.' }, { knop: 'Ja, met stuk', tekst: 'Akkoord, in de bijlage het stuk.' }] } }), herschrijf: { concept: 'Hoi Marja, bijgaand de nota van € 450. ' + O + ' Groet', vraag: { zin: 'Akkoord?', keuzes: [{ knop: 'Ja', tekst: 'Akkoord.' }, { knop: 'Ja, met stuk', tekst: 'Akkoord, in de bijlage het stuk.' }] } } }, { feiten: function (t) { return t.includes('450') ? ['€ 450'] : []; } });
  await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); let c = p.opdracht.stand(D)[0].concept; assert.ok(!c.tekst.includes('450'), 'een waarde zonder bron gaat nooit mee'); assert.equal(c.tekst.split(O).length, 2); assert.ok(c.let_op.some(function (x) { return x.includes('€ 450'); })); p.sluit();
  const q = opstel({ schrijf: Object.assign({}, KLAAR, { concept: 'Hoi Marja, bijgaand de nota. ' + O + ' Groet', vraag: { zin: 'Akkoord?', keuzes: [{ knop: 'Ja', tekst: 'Akkoord.' }, { knop: 'Ja, met stuk', tekst: 'Akkoord, in de bijlage het stuk.' }, { knop: 'Voor 450', tekst: 'Voor € 450 akkoord.' }] } }) }, { feiten: function (t) { return t.includes('450') ? ['€ 450'] : []; } });
  await q.druk(); await wacht(function () { return q.rij().status === 'vraag'; }); c = q.opdracht.stand(D)[0].concept; assert.deepEqual(c.keuzes, ['Ja']); assert.ok(c.let_op.some(function (x) { return x.includes('hangt niets aan'); })); q.sluit();
});
test('wat het model bij zijn getypte antwoord verzint komt er niet in', async function () {
  const extra = { zinnen: [{ zin: 'Ik betaal morgen.', soort: 'toezegging', bewijs: 0 }], te_ver: [] }, m = { schrijf: KLAAR, afmaak: { past: true, concept: 'Hoi Marja,\n\nVrijdag kan. Ik betaal morgen.\n\nGroet,\nDavid' } }, p = opstel(m); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; });
  m.keur = [extra, extra]; const r = await p.C.typ('prive', D, 'vrijdag kan'); assert.equal(r.j.ok, false); assert.equal(p.rij().status, 'vraag'); assert.equal(p.gezet.length, 0); assert.equal(p.roep.filter(function (x) { return x[0] === 'afmaak'; }).length, 2); assert.ok(p.roep.filter(function (x) { return x[0] === 'afmaak'; })[1][1].includes('Ik betaal morgen')); p.sluit();
});
test('niet zeker of dit het nieuwste bericht is = niet klaarzetten, tenzij David het zelf voor zich had', async function () {
  const p = opstel({ schrijf: KLAAR }, { nieuwer: async function () { throw new Error('zoeken gaf geen zeker antwoord'); } }); await p.druk(); await wacht(function () { return p.rij().status === 'vraag'; }); await p.C.kies('prive', D, p.rij().id, 0, null)._klaar; assert.equal(p.rij().status, 'mislukt'); assert.equal(p.gezet.length, 0);
  await p.druk({ ziet: '18c7a2b3c4d500ff' }); await wacht(function () { return p.rij().status !== 'loopt'; }); assert.ok(/nieuwer bericht/.test(p.rij().uitkomst), 'hij zag een bericht dat wij niet kennen'); assert.equal(p.gezet.length, 0);
  await p.druk({ ziet: B1 }); await wacht(function () { return p.rij().status === 'vraag'; }); await p.C.kies('prive', D, p.rij().id, 0, B1)._klaar; assert.equal(p.rij().status, 'concept'); assert.equal(p.gezet.length, 1); p.sluit();
});
