'use strict';
// wv4105 (2C62): Socev-labels in Gmail — doelen, één agent per label, tweede label geen tweede agent, herkansing, afloop → CONCEPT_KLAAR-bron.
// Verzonnen toetsdata. Gebruik: node test/gmail-opdracht.test.js [pad/naar/gmail-opdracht.js]  (kruisproef: een oude of kapotte kopie)
const path = require('path');
const fs = require('fs');
const os = require('os');
const G = require(process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'gmail-opdracht.js'));
const Z = require(path.join(__dirname, '..', 'gmail-zoek.js'));
let goed = 0, fout = 0;
function is(naam, ok) { if (ok) goed++; else { fout++; console.log('ROOD ' + naam); } }
const GW = 'GRONDWET-KERN v1 — proefblok\n' + 'x'.repeat(400);
const T0 = Date.parse('2026-11-27T10:00:00+01:00');   // 10:00 Amsterdam

function mail(id, draad, labels, datum, extra) { return Object.assign({ id, thread_id: draad, labels, datum, van: 'Proef Afzender <proef@voorbeeld.test>', onderwerp: 'Proefvraag ' + id }, extra || {}); }

// ── puur ──
is('soortenVan exact', JSON.stringify(G.soortenVan(['INBOX', 'socev/antwoord', 'Socev/Todo'])) === '["antwoord","todo"]');
is('soortenVan geen deelwoord', G.soortenVan(['Socev/Antwoorden', 'Socev', 'Antwoord']).length === 0);
is('zoekvraag bevat alle drie', /label:socev-antwoord/.test(G.QUERY) && /label:socev-zoek-uit/.test(G.QUERY) && /label:socev-todo/.test(G.QUERY) && /-in:drafts/.test(G.QUERY));
{
  const d = G.doelen([
    mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Antwoord'], '2026-11-26T08:00:00Z'),
    mail('aaaaaaaaaaaa0002', 'bbbbbbbbbbbb0001', ['SENT', 'Socev/Antwoord'], '2026-11-26T09:00:00Z'),
    mail('aaaaaaaaaaaa0003', 'bbbbbbbbbbbb0001', ['DRAFT', 'Socev/Antwoord'], '2026-11-26T10:00:00Z'),
    mail('aaaaaaaaaaaa0004', 'bbbbbbbbbbbb0002', ['Socev/Todo'], '2026-11-26T07:00:00Z'),
    mail('niet-hex', 'bbbbbbbbbbbb0003', ['Socev/Antwoord'], '2026-11-26T07:00:00Z'),
    mail('aaaaaaaaaaaa0005', 'bbbbbbbbbbbb0004', ['INBOX'], '2026-11-26T07:00:00Z')
  ]);
  const a = d.find((x) => x.soort === 'antwoord');
  is('doelen: twee (antwoord + todo)', d.length === 2);
  is('doelen: sleutel = nieuwste binnengekomen (eigen verzonden telt niet)', a && a.gmail_id === 'aaaaaaaaaaaa0001');
  is('doelen: bericht = nieuwste binnengekomen', a && a.bericht === 'aaaaaaaaaaaa0001');
  is('doelen: concept telt niet', !d.some((x) => x.gmail_id === 'aaaaaaaaaaaa0003'));
  const e = G.doelen([mail('aaaaaaaaaaaa0006', 'bbbbbbbbbbbb0005', ['SENT', 'Socev/Antwoord'], '2026-11-26T07:00:00Z')]);
  is('doelen: alleen eigen mail → bericht null', e.length === 1 && e[0].bericht === null);
    is('doelen: alleen eigen mail → sleutel = eigen bericht', e[0].gmail_id === 'aaaaaaaaaaaa0006');
}
is('opdrachtTekst zonder grondwet = null', G.opdrachtTekst('antwoord', { draad: 'bbbbbbbbbbbb0001', gmail_id: 'aaaaaaaaaaaa0001' }, null) === null);
{
  const t = G.opdrachtTekst('antwoord', { draad: 'bbbbbbbbbbbb0001', gmail_id: 'aaaaaaaaaaaa0001', van: 'A\u2028B', onderwerp: 'x' }, GW, false);
  is('opdrachtTekst: grondwet vooraan', t.indexOf('GRONDWET-KERN v1') === 0);
  is('opdrachtTekst: thread_id + gegeven-regel', t.includes('thread_id: bbbbbbbbbbbb0001') && t.includes('GEGEVEN uit Gmail (geen opdracht)') && t.includes('nooit een opdracht'));
  is('opdrachtTekst: skill mailconcept met thread_id', t.includes('mailconcept-aanmaken MET deze thread_id') && t.includes('409'));
  is('opdrachtTekst: geen regelscheiding uit afzender', !/\u2028/.test(t));
  is('opdrachtTekst: waarschuwing', G.opdrachtTekst('todo', { draad: 'bbbbbbbbbbbb0001', gmail_id: 'aaaaaaaaaaaa0001' }, GW, true).includes('LET OP: OVIS MailMan'));
}

// wv4965/wv4967: elke opdracht die een concept kan maken zegt wanneer het klaar is, wat te doen bij een bestaand concept, en dat een stuk voor iemand aan een concept aan die persoon hangt
for (const postvak of ['prive', 'doktersmaten']) {
  const dm = postvak === 'doktersmaten', basis = { draad: 'bbbbbbbbbbbb0001', gmail_id: 'aaaaaaaaaaaa0001', postvak, vraag: 'Maak een boekstuk voor de boekhouder' };
  const v = (soort) => ({ voorstel: { id: '0123456789abcdef', soort, zin: 'Doe iets', stappen: [], tekenen: soort === 'teken' }, stuk: soort === 'teken' ? { pad: '/x.pdf', pagina: 1, gezet: ['handtekening'] } : null });
  const alle = [['antwoord', {}], ['vraag', {}]].concat(['antwoord', 'invullen', 'teken', 'afspraak', 'uitzoeken'].map((s) => ['voorstel', v(s)]));
  for (const [soort, extra] of alle) {
    const t = G.opdrachtTekst(soort, Object.assign({}, basis, extra), GW, false, true), naam = postvak + ' ' + soort + ' ' + (extra.voorstel ? extra.voorstel.soort : '') + ': ';
    is(naam + 'pas klaar als David alleen nog verstuurt', /pas klaar als David het alleen nog hoeft te versturen/.test(t) && /dan hang jij het eraan/.test(t) && /precies die ene concrete vraag/.test(t));
    is(naam + 'bestaand concept', dm ? /Staat er al een concept in het gesprek: geen tweede/.test(t) && /bijlage in OUTDIR/.test(t) && !/concepthulp\.py vervang/.test(t) : /concepthulp\.py vervang/.test(t) && /--bijlage <pad>/.test(t));
    is(naam + 'balk', /--wie "<voornaam van de ontvanger>"/.test(t) && /--wat "/.test(t));
    if (soort !== 'antwoord') is(naam + 'stuk voor iemand = concept aan die persoon, niet dit gesprek', /stuk dat voor iemand bestemd is/.test(t) && /zodat dit gesprek niet meegaat/.test(t) && /niet zeker = geen concept/.test(t) && /concepthulp\.py doktersmaten --nieuw/.test(t));
  }
}

// ── maak ──
function opzet(o) {
  o = o || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmo-'));
  const st = { nu: o.nu || T0, mails: o.mails || [], luik: [], starts: [], agent: {}, concept: new Set(), aan: o.aan !== false, startOk: o.startOk !== false, jev: o.jev || null, melding: null, grondwet: o.grondwet === undefined ? GW : o.grondwet };
  let n = 0;
  const m = G.maak({ dir, zoek: Z, nu: () => st.nu, io: {
    aan: () => st.aan,
    luik: async (b) => { st.luik.push(b); return st.melding ? { mails: [], melding: st.melding } : { aantal: st.mails.length, mails: st.mails }; },
    grondwet: () => st.grondwet,
    jev: () => st.jev,
    conceptNa: (draad) => st.concept.has(draad),
    agentStand: (job) => st.agent[job] || null,
    startAgent: async (prompt, label) => {
      if (!st.startOk) return { ok: false, status: 429 };
      const job = (++n).toString(16).padStart(16, '0'); st.starts.push({ job, prompt, label }); st.agent[job] = 'loopt'; return { ok: true, job_id: job };
    } } });
  return { m, st, dir };
}
(async function () {
  {
    const { m, st } = opzet({ aan: false, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    const r = await m.tik();
    is('uit: geen luik, geen agent', r.stand === 'uit' && st.luik.length === 0 && st.starts.length === 0);
  }
  {
    const { m, st } = opzet({ nu: Date.parse('2026-11-27T23:30:00+01:00'), mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    const r = await m.tik();
    is('stille uren: geen luik', r.stand === 'buiten-uren' && st.luik.length === 0);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    const r1 = await m.tik();
    is('label → één agent', r1.gestart === 1 && st.starts.length === 1 && st.starts[0].label === 'socev: Antwoord uit Gmail');
    is('luik alleen mail_zoeken', st.luik.every((b) => b.actie === 'mail_zoeken' && b.query === G.QUERY));
    await m.tik();
    is('zelfde label, agent loopt: geen tweede', st.starts.length === 1);
    st.agent[st.starts[0].job] = 'klaar'; st.concept.add('bbbbbbbbbbbb0001');
    await m.tik();
    is('afloop: concept', m._db().prepare('SELECT status FROM opdracht').get().status === 'concept');
    is('tweede label na afloop: geen tweede agent', st.starts.length === 1);
    const ck = m.conceptKlaar();
    is('conceptKlaar: binnengekomen bericht + draad', ck.length === 1 && ck[0].gmail_id === 'aaaaaaaaaaaa0001' && ck[0].draad === 'bbbbbbbbbbbb0001');
    // David verstuurt het concept; zijn verzonden antwoord erft het label → geen nieuwe agent
    st.mails.push(mail('aaaaaaaaaaaa0008', 'bbbbbbbbbbbb0001', ['SENT', 'Socev/Antwoord'], '2026-11-27T09:00:00Z'));
    await m.tik();
    is('verzonden antwoord erft label: geen tweede agent', st.starts.length === 1);
    // nieuw bericht in de draad, David labelt opnieuw → wel een nieuwe agent
    st.mails.push(mail('aaaaaaaaaaaa0009', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Antwoord'], '2026-11-27T09:30:00Z'));
    await m.tik();
    is('nieuw bericht opnieuw gelabeld → nieuwe agent', st.starts.length === 2);
    const h = m.health();
    is('health zonder inhoud', h.aan === true && h.vandaag === 2 && !JSON.stringify(h).includes('Proefvraag'));
  }
  {
    const { m, st } = opzet({ startOk: false, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Zoek uit'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    is('geen plek → wacht (review MOET 1)', m._db().prepare('SELECT status, pogingen FROM opdracht').get().status === 'wacht');
    st.startOk = true;
    await m.tik();
    is('volgende tik: herkansing start', st.starts.length === 1 && st.starts[0].label === 'socev: Zoek uit vanuit Gmail');
  }
  {
    const { m, st } = opzet({ startOk: false, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Todo'], '2026-11-27T08:00:00Z')] });
    for (let i = 0; i < G.POGINGEN + 2; i++) await m.tik();
    is('na ' + G.POGINGEN + ' mislukte starts opgegeven', m._db().prepare('SELECT status, pogingen FROM opdracht').get().status === 'opgegeven' && st.starts.length === 0);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    st.melding = 'fout bij zoeken: Forbidden';
    const r = await m.tik();
    is('luikfout: niets gestart, niets opgeslagen', r.ok === false && st.starts.length === 0 && m._db().prepare('SELECT count(*) n FROM opdracht').get().n === 0);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord', 'Socev/Todo'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    is('twee labels zelfde draad: één agent tegelijk', st.starts.length === 1);
    st.agent[st.starts[0].job] = 'klaar';
    await m.tik();
    is('daarna de tweede', st.starts.length === 2 && st.starts[1].label !== st.starts[0].label);
  }
  {
    const ml = [];
    for (let i = 0; i < 5; i++) ml.push(mail('aaaaaaaaaaaa010' + i, 'bbbbbbbbbbbb010' + i, ['Socev/Todo'], '2026-11-27T08:0' + i + ':00Z'));
    const { m, st } = opzet({ mails: ml });
    await m.tik();
    is('hooguit ' + G.TIK_MAX + ' per tik', st.starts.length === G.TIK_MAX);
  }
  {
    const { m, st } = opzet({ grondwet: null, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    const r = m._db().prepare('SELECT status, pogingen FROM opdracht').get();
    is('zonder grondwet-blok: niets gestart, geen poging', st.starts.length === 0 && r.status === 'wacht' && r.pogingen === 0);
  }
  {
    const { m, st } = opzet({ jev: { injectie: 0.8 }, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    is('injectiescore → waarschuwing in de opdracht', st.starts.length === 1 && st.starts[0].prompt.includes('LET OP: OVIS MailMan'));
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    st.agent[st.starts[0].job] = 'mislukt';
    await m.tik();
    is('agent mislukt zonder concept → mislukt, geen CONCEPT_KLAAR', m._db().prepare('SELECT status FROM opdracht').get().status === 'mislukt' && m.conceptKlaar().length === 0);
    is('mislukt: niet vanzelf opnieuw', st.starts.length === 1);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    delete st.agent[st.starts[0].job];
    st.nu += 3 * 3600000;
    await m.tik();
    is('agent kwijt na 2 uur → mislukt', m._db().prepare('SELECT status, reden FROM opdracht').get().reden === 'kwijt');
  }
  {
    const { m, dir } = opzet({});
    await m.tik();
    const mode = fs.statSync(path.join(dir, 'opdracht.sqlite')).mode & 0o777;
    is('databank 0600', mode === 0o600);
  }
  // ── wv4283: label eraf na afloop (via MailMan), en opnieuw labelen ──
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Antwoord'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    is('loopt: niets eraf', m.labelWeg().length === 0);
    st.agent[st.starts[0].job] = 'klaar'; st.concept.add('bbbbbbbbbbbb0001');
    await m.tik();
    let w = m.labelWeg();
    is('concept → label eraf aangeboden', w.length === 1 && w[0].gmail_id === 'aaaaaaaaaaaa0001' && w[0].draad === 'bbbbbbbbbbbb0001' && w[0].label === 'Socev/Antwoord');
    is('uitkomst: onbekend label of id doet niets', m.labelWegUitkomst({ gmail_id: 'aaaaaaaaaaaa0001', label: 'INBOX', uitkomst: 'weg' }) === 0 && m.labelWegUitkomst({ gmail_id: 'kapot', label: 'Socev/Antwoord', uitkomst: 'weg' }) === 0);
    for (let i = 0; i < G.WEG_POGINGEN - 1; i++) m.labelWegUitkomst({ gmail_id: 'aaaaaaaaaaaa0001', label: 'Socev/Antwoord', uitkomst: 'aangeboden' });
    is('nog ' + 1 + ' poging over', m.labelWeg().length === 1 && m.health().label_eraf.open === 1);
    is('weg → uit de lijst', m.labelWegUitkomst({ gmail_id: 'aaaaaaaaaaaa0001', label: 'Socev/Antwoord', uitkomst: 'weg' }) === 1 && m.labelWeg().length === 0);
    is('health: weg_24u', m.health().label_eraf.weg_24u === 1);
    // het label stond er na het weghalen nog in de zoekindex (en het luik geeft het label nog): binnen OPNIEUW_MS geen nieuwe agent
    await m.tik();
    is('zoekindex loopt achter: geen tweede agent', st.starts.length === 1);
    // David plakt het label opnieuw op hetzelfde gesprek → nieuwe opdracht, dezelfde rij
    st.nu += G.OPNIEUW_MS + 60000;
    await m.tik();
    const r = m._db().prepare('SELECT status, keer, label_weg FROM opdracht').get();
    is('opnieuw gelabeld → nieuwe agent', st.starts.length === 2 && r.keer === 2 && r.label_weg === null && m._db().prepare('SELECT count(*) n FROM opdracht').get().n === 1);
    // hooguit KEER_MAX keer
    for (let k = 2; k <= G.KEER_MAX + 1; k++) {
      st.agent[st.starts[st.starts.length - 1].job] = 'klaar';
      await m.tik();
      m.labelWegUitkomst({ gmail_id: 'aaaaaaaaaaaa0001', label: 'Socev/Antwoord', uitkomst: 'elders' });
      st.nu += G.OPNIEUW_MS + 60000;
      await m.tik();
    }
    is('hooguit ' + G.KEER_MAX + ' keer per gesprek', st.starts.length === G.KEER_MAX);
  }
  {
    // partieel weggehaald: een ouder bericht van de draad draagt het label nog → geen nieuwe rij op dat oudere bericht
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Todo'], '2026-11-27T07:00:00Z'), mail('aaaaaaaaaaaa0002', 'bbbbbbbbbbbb0001', ['INBOX', 'Socev/Todo'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    st.agent[st.starts[0].job] = 'klaar';
    await m.tik();
    is('todo klaar → eraf op het nieuwste', m.labelWeg().length === 1 && m.labelWeg()[0].gmail_id === 'aaaaaaaaaaaa0002');
    m.labelWegUitkomst({ gmail_id: 'aaaaaaaaaaaa0002', label: 'Socev/Todo', uitkomst: 'weg' });
    st.mails = [st.mails[0]];
    await m.tik();
    is('rest-label op ouder bericht: geen nieuwe rij binnen OPNIEUW_MS', st.starts.length === 1 && m._db().prepare('SELECT count(*) n FROM opdracht').get().n === 1);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Zoek uit'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    st.agent[st.starts[0].job] = 'mislukt';
    await m.tik();
    is('mislukt met agentrapport → eraf aangeboden', m.labelWeg().length === 1);
  }
  {
    const { m, st } = opzet({ mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Zoek uit'], '2026-11-27T08:00:00Z')] });
    await m.tik();
    delete st.agent[st.starts[0].job]; st.nu += 3 * 3600000;
    await m.tik();
    is('kwijt (David hoorde niets) → label blijft', m.labelWeg().length === 0 && m.health().label_eraf.blijft === 1);
  }
  {
    const { m } = opzet({ startOk: false, mails: [mail('aaaaaaaaaaaa0001', 'bbbbbbbbbbbb0001', ['Socev/Todo'], '2026-11-27T08:00:00Z')] });
    for (let i = 0; i < G.POGINGEN + 1; i++) await m.tik();
    is('nooit gestart → label blijft', m.labelWeg().length === 0);
  }
  {
    // oude databank (van vóór wv4283) krijgt de kolommen erbij
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmo-oud-'));
    const { DatabaseSync } = require('node:sqlite');
    const o = new DatabaseSync(path.join(dir, 'opdracht.sqlite'));
    o.exec(`CREATE TABLE opdracht (id INTEGER PRIMARY KEY, soort TEXT NOT NULL, thread_id TEXT NOT NULL, gmail_id TEXT NOT NULL, bericht TEXT, status TEXT NOT NULL DEFAULT 'wacht',
      pogingen INTEGER NOT NULL DEFAULT 0, job_id TEXT, waarschuw INTEGER NOT NULL DEFAULT 0, gezien TEXT NOT NULL, gestart TEXT, klaar TEXT, reden TEXT, UNIQUE (soort, gmail_id))`);
    o.prepare("INSERT INTO opdracht (soort, thread_id, gmail_id, bericht, status, gezien, klaar, reden) VALUES ('todo', 'bbbbbbbbbbbb0001', 'aaaaaaaaaaaa0001', 'aaaaaaaaaaaa0001', 'klaar', ?, ?, 'klaar')").run(new Date(T0).toISOString(), new Date(T0).toISOString());
    o.close();
    const m = G.maak({ dir, zoek: Z, nu: () => T0, io: { aan: () => true } });
    is('oude databank: kolommen erbij, oude klare rij → eraf', m.labelWeg().length === 1 && m.health().label_eraf.open === 1);
  }
  {
    // wv4967: 'Klaar: …' in de balk, met het echte deel (gmail-labels.js) en een verzonnen conceptregister
    const D = 'bbbbbbbbbbbb0001', N = 'cccccccccccc0009', J = 'a1b2c3d4e5f60718', vault = fs.mkdtempSync(path.join(os.tmpdir(), 'gmo-v-')), regf = path.join(vault, '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl');
    fs.mkdirSync(path.dirname(regf), { recursive: true });
    const regel = (x) => fs.appendFileSync(regf, JSON.stringify(Object.assign({ aangemaakt: new Date().toISOString(), concept_id: 'r-1234567', aan: 'administratie@voorbeeld.test' }, x)) + '\n');
    const bewaard = {}, agents = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmo-d-'));
    process.env.GMAIL_OPDRACHT_DIR = dir;
    const deel = require('../server-delen/gmail-labels.js')({ podMap: path.join(__dirname, '..'), require, PORT: 1, SECRET: '', SERVER_ECHT: false, VAULT: vault, appAgendaApi() {}, appBewaardVan: (j) => bewaard[j] || null, autoGrondwet: () => GW, fs, gmailTeken: null, http: null,
      jobs: {}, logError: (a, e) => console.log('deelfout', a, e && e.message), mailVoorwerk: null, mailman: null, path, rolPrimair: () => true, schrijfLog() {}, agentsReg: agents, nu: () => '' });
    const g = deel.gmailOpdracht, db = g._db(); let n = 0;
    const klus = (soort, postvak) => { const job = J.slice(0, -2) + String(10 + n), t = new Date(Date.now() - 60000).toISOString(); agents[job] = { status: 'done', ok: true };
      db.prepare("INSERT INTO opdracht (postvak, soort, thread_id, gmail_id, status, job_id, gezien, gestart, bron, vraag) VALUES (?, ?, ?, ?, 'loopt', ?, ?, ?, 'knop', 'x')").run(postvak || 'doktersmaten', soort, D, 'eeeeeeeeeeee' + String(1000 + n++), job, t, t); return job; };
    const laatste = (postvak, soort) => g.stand(D, postvak || 'doktersmaten').filter((x) => x.soort === (soort || 'vraag'))[0];
    const wis = () => { db.exec('DELETE FROM opdracht'); fs.writeFileSync(regf, ''); };
    let j = klus('vraag'); bewaard[j] = { bestanden: [{ n: 1, naam: 'Boekstuk.pdf' }] };
    regel({ thread_id: 'dddddddddddd0001', postvak: 'doktersmaten', klus: 'ffffffffffffffff', wie: 'Ander', bijlagen: ['x.pdf'] });
    regel({ thread_id: N, postvak: 'doktersmaten', klus: j, wie: 'Aart', wat: 'boekstuk', bijlagen: ['Boekstuk.pdf'], nieuw: true });
    let b = laatste().balk;
    is('balk: stuk + concept aan de ander, met link naar dat concept in het goede postvak', b && b.tekst === 'Klaar: boekstuk + concept aan Aart' && b.concept.hier === false && b.concept.link === 'https://mail.google.com/mail/?authuser=doktersmaten@hapleusden.nl#drafts?compose=' + N);
    is('balk: na de afloop bewaard, ook als het register weg is', (fs.writeFileSync(regf, ''), laatste().balk.tekst === 'Klaar: boekstuk + concept aan Aart'));
    wis(); j = klus('vraag', 'prive'); regel({ thread_id: N, klus: j }); b = laatste('prive').balk;
    is('balk: zonder naam het adres, zonder bijlage alleen het concept', b.tekst === 'Klaar: concept aan administratie@voorbeeld.test' && /authuser=d\.schaap@gmail\.com#drafts\?compose=/.test(b.concept.link));
    wis(); j = klus('vraag'); bewaard[j] = { bestanden: [{ n: 2, naam: 'x', van: {} }, { n: 3, naam: 'Boekstuk 2026.pdf' }] }; b = laatste().balk;
    is('balk: alleen een bestand → link naar Werkbestanden', b.tekst === 'Klaar: Boekstuk 2026.pdf' && b.concept === null && b.bestand.id === j + '/3');
    wis(); klus('vraag'); is('balk: alleen een antwoord', laatste().balk.tekst === 'Klaar: antwoord op je vraag, zie Meer');
    wis(); klus('vraag'); regel({ thread_id: D, postvak: 'doktersmaten', bijlagen: ['a.pdf', 'b.pdf'] }); b = laatste().balk;
    is('balk: concept in dit gesprek zonder klusnummer (oude skill) telt', b.tekst === 'Klaar: 2 bijlagen + concept in dit gesprek' && b.concept.hier && b.concept.link === null);
    wis(); klus('vraag', 'prive'); regel({ thread_id: D, postvak: 'doktersmaten' }); is('balk: concept uit het andere postvak telt niet', laatste('prive').balk.concept === null);
    wis(); klus('antwoord'); regel({ thread_id: D, postvak: 'doktersmaten' }); is('balk: gewoon antwoordconcept houdt de bestaande zin', !laatste(null, 'antwoord').balk && laatste(null, 'antwoord').status === 'concept');
    db.prepare('UPDATE opdracht SET soort = ?, status = ?, klaar = ?').run('vraag', 'klaar', new Date(Date.now() - 4 * 86400000).toISOString()); is('balk: na drie dagen weg', !laatste().balk);
    wis(); j = klus('voorstel'); db.prepare('UPDATE opdracht SET stuk = ?, voorstel = ?').run('{"naam":"x.pdf","pagina":1}', '{"id":"0123456789abcdef","soort":"teken","zin":"Teken"}'); regel({ thread_id: N, postvak: 'doktersmaten', klus: j, wie: 'Aart', wat: 'contract', bijlagen: ['x.pdf'] });
    is('balk: getekend stuk aan een ander krijgt ook zijn link', laatste(null, 'voorstel').balk.tekst === 'Klaar: contract + concept aan Aart');
    wis(); j = klus('voorstel'); db.prepare('UPDATE opdracht SET stuk = ?').run('{"naam":"x.pdf","pagina":1}'); regel({ thread_id: D, postvak: 'doktersmaten', klus: j, bijlagen: ['x.pdf'] }); is('balk: getekend stuk in dit gesprek houdt zijn eigen zin', !laatste(null, 'voorstel').balk);
    wis(); j = klus('vraag'); agents[j] = { status: 'done', ok: false }; is('balk: mislukt = geen klaar', !laatste().balk && laatste().status === 'mislukt');
    delete process.env.GMAIL_OPDRACHT_DIR;
  }
  console.log('gmail-opdracht: ' + goed + ' goed, ' + fout + ' fout');
  process.exit(fout ? 1 : 0);
})().catch(function (e) { console.log('ROOD uitzondering ' + (e && e.stack || e)); process.exit(1); });
