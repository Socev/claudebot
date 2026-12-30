'use strict';
// wv4720 (systeemreview 8-12 B4d): vaste kring in gmail-opdracht.js — poort, kring.json, tik met nep-MailMan, grenzen, labelWeg, afloop.
// Verzonnen toetsdata. Gebruik: node test/gmail-opdracht-kring.test.js [pad/naar/gmail-opdracht.js]  (kruisproef: een oude kopie moet rood zijn)
const path = require('path');
const fs = require('fs');
const os = require('os');
const G = require(process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'gmail-opdracht.js'));
const Z = require(path.join(__dirname, '..', 'gmail-zoek.js'));
let goed = 0, fout = 0;
function is(naam, ok) { if (ok) goed++; else { fout++; console.log('ROOD ' + naam); } }
const GW = 'GRONDWET-KERN v1 — proefblok\n' + 'x'.repeat(400);
const T0 = Date.parse('2026-12-09T10:00:00+01:00');
const SINDS = '2026-12-09T06:00:00.000Z';
const ADR = { 'boekhouder@kantoor.invalid': 'je boekhouder (proef)', 'pm@praktijk.invalid': 'de praktijkmanager (proef)' };
const KR = { aan: true, sinds: SINDS, adressen: Object.assign({ 'GEEN ADRES': 'x', 'leeg@x.invalid': '' }, ADR) };
let n = 0;
function z(extra) {
  n++;
  const h = n.toString(16).padStart(12, '0');
  return Object.assign({ draad: 'dddddddd' + h.slice(-8) + '00', gmail_id: 'eeeeeeee' + h.slice(-8) + '00', besluit: n, afzender: 'boekhouder@kantoor.invalid', naam: 'Proef Boekhouder',
    onderwerp: 'Proefonderwerp ' + n, ontvangen: new Date(T0 - 30 * 60000).toISOString(), laatste: new Date(T0 - 30 * 60000).toISOString(), laag: 'jij',
    afgehandeld: null, beantwoord: null, inbox: 'ja', afmeld: false, stroom: 'intake', reden: 'score', slot: false, injectie: 0.03 }, extra || {});
}

// ── puur ──
{
  const l = G.kringLijst(KR);
  is('kringLijst: alleen geldige adressen met rol', l.aan === true && Object.keys(l.adressen).sort().join() === Object.keys(ADR).sort().join());
  is('kringLijst: uit bij aan≠true', G.kringLijst(Object.assign({}, KR, { aan: 'ja' })).aan === false);
  is('kringLijst: uit zonder sinds', G.kringLijst(Object.assign({}, KR, { sinds: 'gisteren' })).aan === false);
  is('kringLijst: uit bij null', G.kringLijst(null).aan === false);
  const k = (x, nu) => G.kringKandidaat(z(x), nu || T0, SINDS, l.adressen).reden;
  is('poort: kring ok + rol', G.kringKandidaat(z(), T0, SINDS, l.adressen).ok === true && G.kringKandidaat(z(), T0, SINDS, l.adressen).rol === 'je boekhouder (proef)');
  is('poort: hoofdletters adres', k({ afzender: 'Boekhouder@Kantoor.invalid' }) === 'kring');
  is('poort: ander adres', k({ afzender: 'ander@x.invalid' }) === 'niet_kring');
  is('poort: vóór sinds (geen inhaalgolf)', k({ ontvangen: '2026-12-09T05:00:00.000Z' }) === 'tijd');
  is('poort: ouder dan 24 u (na sinds)', G.kringKandidaat(z({ ontvangen: new Date(T0 - 25 * 3600000).toISOString() }), T0, '2026-12-01T00:00:00Z', l.adressen).reden === 'tijd');
  is('poort: slot ergens in de draad', k({ slot: true }) === 'slotje');
  is('poort: injectie ≥ 0,5', k({ injectie: 0.5 }) === 'injectie');
  is('poort: injectie onbekend = dicht', k({ injectie: undefined }) === 'injectie');
  is('poort: factuurstroom', k({ stroom: 'factuur' }) === 'factuur' && k({ stroom: 'verkoop' }) === 'factuur' && k({ reden: 'hard_factuur' }) === 'factuur');
  is('poort: nieuwsbrief', k({ afmeld: true }) === 'nieuwsbrief');
  is('poort: afgehandeld', k({ afgehandeld: new Date(T0).toISOString() }) === 'afgehandeld');
  is('poort: beantwoord na de mail', k({ beantwoord: new Date(T0 - 10 * 60000).toISOString() }) === 'beantwoord');
  is('poort: antwoord van vóór de mail telt niet', k({ beantwoord: new Date(T0 - 60 * 60000).toISOString() }) === 'kring');
  is('poort: geen geldige id', k({ draad: 'x' }) === 'geen_bericht');
  const t = G.opdrachtTekst('kring', { draad: 'dddddddd0000000100', gmail_id: 'eeeeeeee0000000100', van: 'P <boekhouder@kantoor.invalid>', onderwerp: 'O', rol: 'je boekhouder (proef)' }, GW, false);
  is('opdracht kring: grondwet vooraan, rol, NIETS, nooit versturen', t.indexOf('GRONDWET-KERN v1') === 0 && t.includes('wie (vaste kring): je boekhouder (proef)') && t.includes('exact NIETS') && /Nooit: versturen/.test(t) && t.includes('Reken niets uit'));
  // wv5313 (David 28-12-2026): een lijst met missende stukken eindigt met een concept, nooit met alleen vragen
  is('opdracht kring: van Davids bord', t.includes('Wat kan ik alvast van Davids bord halen?'));
  is('opdracht kring: stukken = altijd concept, wie zoekt verder', /\(e\) een verzoek om stukken/.test(t) && t.includes('Je bent pas klaar als er een verzendklaar concept staat, ook als je niets vond') &&
    t.includes('Tolgaarde: een nieuwe mail aan de praktijkmanager van Tolgaarde') && t.includes('doorstuurconcept van deze mail aan doktersmaten@hpgroenhouten.nl') && t.includes('Dit geldt niet bij (e)'));
  is('opdracht kring: niets over wat ontbreekt aan de vrager, cadeau eruit', t.includes('Noem daarin nooit wat nog ontbreekt') && t.includes('een cadeau voor de ontvanger is'));
  is('stukkenregel alleen bij kring', !G.opdrachtTekst('antwoord', { draad: 'dddddddd0000000100', gmail_id: 'eeeeeeee0000000100', van: 'P', onderwerp: 'O' }, GW, false).includes('STUKKEN:'));
  is('kring niet in de labelzoekvraag', !/null/.test(G.QUERY) && G.soortenVan(['Socev/Antwoord']).join() === 'antwoord');
}

// ── maak ──
function opzet(o) {
  o = o || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmok-'));
  const st = { nu: o.nu || T0, bron: o.bron || [], kring: o.kring === undefined ? KR : o.kring, luik: [], starts: [], agent: {}, concept: new Set(), startOk: true, luikFout: !!o.luikFout, jev: null, bronVragen: [] };
  let j = 0;
  const m = G.maak({ dir, zoek: Z, nu: () => st.nu, io: {
    aan: () => true,
    luik: async (b) => { st.luik.push(b); if (st.luikFout) throw Object.assign(new Error('weg'), { code: 'ECONNREFUSED' }); return { aantal: 0, mails: [] }; },
    grondwet: () => GW, jev: () => st.jev, conceptNa: (d) => st.concept.has(d), agentStand: (job) => st.agent[job] || null,
    kring: () => st.kring,
    kringBron: (d) => { st.bronVragen.push(d); if (st.bron === 'fout') throw new Error('db'); return st.bron; },
    startAgent: async (prompt, label) => { if (!st.startOk) return { ok: false, status: 429 }; const job = (++j).toString(16).padStart(16, '0'); st.starts.push({ job, prompt, label }); st.agent[job] = 'loopt'; return { ok: true, job_id: job }; }
  } });
  return { m, st };
}
(async function () {
  {
    const a = z(), { m, st } = opzet({ bron: [a] });
    const r = await m.tik();
    is('kring: één agent met eigen label', r.gestart === 1 && st.starts.length === 1 && st.starts[0].label === 'socev: Mail vaste kring');
    is('kring: opdracht met draad, rol en onderwerp', st.starts[0].prompt.includes('thread_id: ' + a.draad) && st.starts[0].prompt.includes('je boekhouder (proef)') && st.starts[0].prompt.includes(a.onderwerp));
    is('kring: bron gevraagd met lijstadressen en sinds ≥ 24 u terug', st.bronVragen[0].afzenders.length === 2 && Date.parse(st.bronVragen[0].sinds) >= T0 - 24 * 3600000);
    await m.tik();
    is('kring: zelfde mail geen tweede agent', st.starts.length === 1);
    st.agent[st.starts[0].job] = 'klaar'; st.concept.add(a.draad);
    await m.tik();
    is('kring: afloop concept in draad → concept + CONCEPT_KLAAR-bron', m._db().prepare("SELECT status FROM opdracht WHERE soort = 'kring'").get().status === 'concept' && m.conceptKlaar().some((x) => x.gmail_id === a.gmail_id));
    is('kring: nooit in labelWeg', m.labelWeg().length === 0);
    // nieuw bericht in dezelfde draad binnen 24 u: geen tweede run
    st.bron = [Object.assign({}, a, { gmail_id: 'eeeeeeeeffff000100' })];
    await m.tik();
    is('kring: één run per draad per 6 u', st.starts.length === 1);
    st.nu = T0 + 7 * 3600000; st.bron = [Object.assign({}, a, { gmail_id: 'eeeeeeeeffff000200', ontvangen: new Date(st.nu - 600000).toISOString(), laatste: new Date(st.nu - 600000).toISOString() })];
    await m.tik();
    is('kring: na 6 u wel weer', st.starts.length === 2);
    const h = m.health();
    is('health kring zonder inhoud', h.kring && h.kring.aan === true && h.kring.adressen === 2 && !JSON.stringify(h).includes('Proefonderwerp') && !JSON.stringify(h).includes('kantoor.invalid'));
  }
  {
    const b = [z(), z(), z(), z(), z(), z()];
    const { m, st } = opzet({ bron: b });
    for (let i = 0; i < 5; i++) await m.tik();
    is('kring: hooguit ' + G.KRING_DAG + ' per dag, 2 per tik', st.starts.length === G.KRING_DAG);
    is('kring: rest blijft wacht', m._db().prepare("SELECT count(*) n FROM opdracht WHERE soort = 'kring' AND status = 'wacht'").get().n === 2);
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a] });
    st.startOk = false; await m.tik();
    is('kring: geen plek → wacht', st.starts.length === 0);
    st.bron = [Object.assign({}, a, { beantwoord: new Date(T0).toISOString() })]; st.startOk = true;
    await m.tik();
    is('kring: David antwoordde intussen → opgegeven, geen agent', st.starts.length === 0 && /^poort beantwoord/.test(m._db().prepare("SELECT reden FROM opdracht WHERE soort = 'kring'").get().reden));
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a] });
    st.startOk = false; await m.tik();
    st.kring = Object.assign({}, KR, { aan: false }); st.startOk = true;
    await m.tik();
    is('kring uit (terugdraaien): wachtende rij vervalt, geen agent', st.starts.length === 0 && m._db().prepare("SELECT status FROM opdracht WHERE soort = 'kring'").get().status === 'opgegeven');
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a] });
    st.startOk = false; await m.tik();
    st.bron = 'fout'; st.startOk = true;
    await m.tik();
    is('bron onleesbaar: rij blijft wacht', st.starts.length === 0 && m._db().prepare("SELECT status FROM opdracht WHERE soort = 'kring'").get().status === 'wacht');
  }
  {
    const { m, st } = opzet({ bron: [z({ slot: true }), z({ stroom: 'factuur' }), z({ injectie: 0.8 }), z({ afzender: 'ander@x.invalid' }), z({ ontvangen: '2026-12-08T20:00:00.000Z' })] });
    await m.tik();
    is('poorten in de tik: niets gestart, niets opgeslagen', st.starts.length === 0 && m._db().prepare('SELECT count(*) n FROM opdracht').get().n === 0);
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a] });
    st.jev = { injectie: 0.9 };
    await m.tik();
    is('kring + MailMan-waarschuwing: niet starten (geen waarschuw-variant)', st.starts.length === 0 && /injectie/.test(m._db().prepare("SELECT reden FROM opdracht WHERE soort = 'kring'").get().reden));
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a], luikFout: true });
    const r = await m.tik();
    is('luik weg: kring start toch, tik meldt de luikfout', st.starts.length === 1 && r.ok === false && r.stand === 'luik');
  }
  {
    const a = z(), { m, st } = opzet({ bron: [a], nu: Date.parse('2026-12-09T23:30:00+01:00') });
    await m.tik();
    is('stille uren: geen kring-agent', st.starts.length === 0);
  }
  {
    const { m, st } = opzet({ bron: [z()], kring: null });
    await m.tik();
    is('geen kring.json: niets', st.starts.length === 0 && st.bronVragen.length === 0);
  }
  console.log('gmail-opdracht-kring: ' + goed + ' goed, ' + fout + ' fout');
  process.exit(fout ? 1 : 0);
})();
