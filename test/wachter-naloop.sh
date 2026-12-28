#!/usr/bin/env bash
# wv4711 (systeemreview 8-12, B4 "de eerste stap klaar"): naloop (punten die ≥ 14 dagen liggen krijgen vanzelf ingang + voorwerk 'kies'),
# opruimzitting (wachter-opruim: gedaan/vallen/door/doen), soort 'kies' in wachter-voorwerk.js en de conceptcontrole via voorwerk-ochtend.jsonl.
# Nep-io, verzonnen rijen (geen echte personen, mail of agenda); de agent wordt niet echt gestart.
set -euo pipefail
cd "$(dirname "$0")/.."
node - <<'JS'
'use strict';
const VW = require('./wachter-voorwerk.js');
const M = require('./wachter-kaarten.js');
let goed = 0, fout = 0;
function t(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fout++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const V = '2026-12-10';
const OUD = '2026-09-01T10:00:00.000Z', MIDDEL = '2026-11-20T10:00:00.000Z', JONG = '2026-12-05T10:00:00.000Z';

// ── puur: kies ──
let q = VW.toetsVraag('actie', { soort: 'kies', wat: 'Proefoverleg plannen met de proefgroep' }, { actie_id: 'a1' });
t('kies: actie zonder draad', q.soort === 'kies' && q.draad === null, q);
q = VW.toetsVraag('correspondentie', { soort: 'kies', wat: 'Antwoord van Proefbedrijf BV: offerte' }, { thread_id: 'abcdef0123456789', bron: 'gmail' });
t('kies: mail neemt de draad', q.draad === 'abcdef0123456789', q);
q = VW.toetsVraag('correspondentie', { soort: 'kies', wat: 'Antwoord van Proefbedrijf BV: offerte' }, { thread_id: 'abcdef0123456789', bron: 'doktersmaten' });
t('wv5304 kies: doktersmaten met draad en postvak, bericht mag', q.draad === 'abcdef0123456789' && q.postvak === 'doktersmaten' && VW.kiesbaar(Object.assign({ wachter: 'correspondentie' }, q)).indexOf('bericht') >= 0, q);
t('kies: kiesbaar actie zonder bericht', VW.kiesbaar({ wachter: 'actie', draad: null }).indexOf('bericht') < 0 && VW.kiesbaar({ wachter: 'actie', draad: null }).indexOf('bellen') >= 0);
t('kies: kiesbaar mail met draad', VW.kiesbaar({ wachter: 'correspondentie', draad: 'abcdef0123456789' }).join() === 'bericht,bellen');
const op = VW.opdracht({ soort: 'kies', wachter: 'personeel', draad: null, vraag: 'Personeel: proef', waarom: 'w', wat: 'Proefmedewerker: jaargesprek', door: 'opruim' }, 'GRONDWET-KERN v1 proef');
t('kies: opdracht noemt de keuzes, veld soort, opruim-zin, geen bericht', op.indexOf('GRONDWET-KERN v1 proef') === 0 && /gesprek, aanvraag, bellen/.test(op) && /"soort"/.test(op) && /opruimzitting/.test(op) && op.indexOf('### soort bericht') < 0, op.slice(0, 600));
const opb = VW.opdracht({ soort: 'bericht', wachter: 'correspondentie', draad: 'abcdef0123456789', vraag: 'v', waarom: 'w', wat: 'herinnering offerte' }, 'GRONDWET-KERN v1 proef');
t('bericht: registerstap staat in de opdracht', /concepthulp\.py register --concept-id/.test(opb) && /--draad abcdef0123456789/.test(opb));
(async function () {
  let u = await VW.uitkomst({ soort: 'kies', wachter: 'actie', draad: null }, JSON.stringify({ lukte: true, soort: 'bellen', naam: 'Proefbedrijf', nummer: '06-12345678' }), { vandaag: V });
  t('kies-uitkomst: bellen → tel-regel + gekozen', u.status === 'klaar' && /tel:\+31612345678/.test(u.regels[0]) && u.gekozen === 'bellen', u);
  u = await VW.uitkomst({ soort: 'kies', wachter: 'actie', draad: null }, JSON.stringify({ lukte: true, soort: 'bericht' }), { vandaag: V, conceptNa: function () { return true; } });
  t('kies-uitkomst: bericht zonder draad = leeg', u.status === 'leeg' && /mag hier niet/.test(u.reden), u);
  u = await VW.uitkomst({ soort: 'kies', wachter: 'personeel', draad: null }, JSON.stringify({ lukte: true }), { vandaag: V });
  t('kies-uitkomst: zonder soort = leeg', u.status === 'leeg', u);
  u = await VW.uitkomst({ soort: 'kies', wachter: 'actie', draad: null }, JSON.stringify({ lukte: false, waarom: 'niets te doen' }), { vandaag: V });
  t('kies-uitkomst: lukte false = leeg met reden', u.status === 'leeg' && /niets te doen/.test(u.reden), u);
  u = await VW.uitkomst({ soort: 'kies', wachter: 'correspondentie', draad: 'abcdef0123456789', gestart_iso: '2026-12-10T04:00:00Z' }, JSON.stringify({ lukte: false, soort: 'bericht' }),
    { vandaag: V, conceptNa: function (d) { return d === 'abcdef0123456789'; } });
  t('kies-uitkomst: bericht met concept = klaar', u.status === 'klaar' && /Conceptantwoord staat klaar/.test(u.regels[0]), u);

  // ── naloopVan / naloopIngang ──
  let n = M.naloopVan('actie', { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen https://x.example.nl [[pad]]', createdAt: OUD }, V);
  t('naloopVan: link en wikilink weg, dagen', n && n.tekst.indexOf('http') < 0 && n.tekst.indexOf('[[') < 0 && n.dagen === 100 && n.rust === null, n);
  n = M.naloopVan('actie', { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen', createdAt: OUD, geduld_tot: '2026-12-20' }, V);
  t('naloopVan: rust tot na vandaag', n.rust === '2026-12-20', n);
  n = M.naloopVan('actie', { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen', createdAt: OUD, volgende_check: '2026-12-14' }, V);
  t('naloopVan: volgende_check (herkijkritme) is geen rust', n.rust === null, n);
  t('naloopVan: dichte rij = null', M.naloopVan('actie', { actie_id: 'a1', status: 'afgerond', actie: 'x proef', createdAt: OUD }, V) === null);
  n = M.naloopVan('correspondentie', { thread_id: 'abcdef0123456789', status: 'gemeld', type: 'belofte_david', tegenpartij: 'Proefbedrijf', onderwerp: 'offerte', createdAt: OUD }, V);
  t('naloopVan: belofte = jouw toezegging', /^Jouw toezegging aan Proefbedrijf/.test(n.tekst), n);
  const ing = M.naloopIngang('personeel', M.naloopVan('personeel', { item_id: 'p1', status: 'gemeld', medewerker: 'Proefmedewerker', omschrijving: 'jaargesprek', aangemaakt: OUD }, V), V, 'naloop');
  t('naloopIngang: vraag, knoppen uit de catalogus, waarom met datum', ing.vraag === 'Personeel: Proefmedewerker: jaargesprek' && ing.knoppen.length === 3 && ing.knoppen.every(function (k) { return k.tekst && k.effect; }) && /Ligt sinds 1-9 \(100 dagen\)/.test(ing.waarom), ing);
  const kaart = M.kaartVoor(ing, { item_id: 'p1', status: 'gemeld' }, V, { status: 'klaar', regels: ['Bellen met Proefbedrijf: tel:+31612345678'] });
  t('kaart: titel ≤ 90, eerste stap bovenaan', kaart.titel.length <= 90 && /^Alvast klaargezet: Bellen/.test(kaart.stappen[0]), kaart);
  // ── wv4929: mailkaart noemt de mail, sinds = verzonden_op, link naar de Mail-App, laag belang = geen kaart ──
  const mr = { thread_id: 'abcdef0123456789', status: 'wacht', type: 'wacht_op_antwoord', bron: 'prive mail 0123456789abcdef',
    tegenpartij: 'Proefmanagers Proefdorp-maten (Proefkamp, Lange Proefgeer, Proefenkamp, Proefelaar, Proefkom) + facturen@ Proefpraktijk/Proefhouten',
    onderwerp: 'Proef-GGZ contracteringsadvies Proefverzekeraar 2027: uren uit tabel invullen in de proefcontractering', verzonden_op: '2026-11-20',
    createdAt: '2026-11-25T02:41:26.342Z', bevinding: 'Proefweging: wacht op reactie.' };
  n = M.naloopVan('correspondentie', mr, V);
  t('wv4929 naloopVan: sinds = verzonden_op, niet createdAt', n.sinds === '2026-11-20' && n.dagen === 20 && n.laag === false, n);
  const mi = M.naloopIngang('correspondentie', n, V, 'naloop');
  t('wv4929 titel: onderwerp + datum, ≤ 90, eindigt op een heel woord', mi.vraag.length <= 90 && /^Geen antwoord op je mail van 20-11: Proef-GGZ/.test(mi.vraag) && /\u2026$/.test(mi.vraag) && mr.onderwerp.indexOf(mi.vraag.slice(37, -1).trim()) >= 0 && / $|\S\u2026$/.test(mi.vraag) && mr.onderwerp.split(/\s/).indexOf(mi.vraag.slice(0, -1).split(/\s/).pop()) >= 0, mi.vraag);
  t('wv4929 waarom: aan wie (hele naam), onderwerp, verstuurd + dagen', mi.waarom.indexOf('Aan: Proefmanagers Proefdorp-maten') === 0 && mi.waarom.indexOf('Verstuurd 20-11, nog geen antwoord (20 dagen)') > 0 && mi.waarom.indexOf('Ligt sinds') < 0 && mi.waarom.length <= 400 && !/Proefelaa\u2026|Proefel\u2026/.test(mi.waarom), mi.waarom);
  const mk = M.kaartVoor(mi, mr, V, null);
  t('wv4929/wv5044 kaart: link op de draad (de deur /mail → Gmail), geen kale Gmail-web', mk.stappen.some(function (x) { return x === 'Open hem in Gmail: https://app.socev.dev/mail#map=alle&draad=abcdef0123456789'; }) && mk.stappen.join(' ').indexOf('mail.google.com') < 0 && mk.titel === mi.vraag, mk.stappen);
  const mw = M.kaartVoor({ wachter: 'correspondentie', rij: 'abcdef0123456789', vraag: 'SOCEV PROEF: Proefmanagers antwoorden niet, wat doen we?', waarom: 'w', knoppen: [] }, mr, V, null);
  t('wv4929 kaart van de wachter zelf: stap noemt datum, ontvanger en onderwerp', /^Je mail van 20-11 aan Proefmanagers .*: \u201eProef-GGZ .*\u201d\. Open hem in Gmail: https:\/\/app\.socev\.dev\/mail#map=alle&draad=abcdef0123456789$/.test(mw.stappen[0]), mw.stappen);
  const mm = M.kaartVoor(mi, Object.assign({}, mr, { bron: 'doktersmaten mail 0123456789abcdef' }), V, null);
  t('wv5304 doktersmaten: link naar het gesprek in dat postvak', mm.stappen.some(function (x) { return x.indexOf('Open hem in het postvak Doktersmaten: https://mail.google.com/mail/?authuser=doktersmaten@hapleusden.nl#all/abcdef0123456789') >= 0; }), mm.stappen);
  t('wv4929 laag belang: laatste weging telt', M.geenKaartNodig('correspondentie', { bevinding: 'Proef. Geen mail-antwoord strikt nodig. \u2016 Weging: geen reactie; geen antwoord strikt nodig, laag belang; stil.' })
    && M.geenKaartNodig('correspondentie', { bevinding: 'Proefgesprek opstarten. Intern, laag belang, log' })
    && !M.geenKaartNodig('correspondentie', { bevinding: 'Proef: laag belang. \u2016 Weging: nu dringend, deadline vrijdag.' })
    && !M.geenKaartNodig('correspondentie', { bevinding: 'Proef laag belang \u2016 10-12 David (app): Ik stuur een herinnering [t:abc]' })
    && !M.geenKaartNodig('correspondentie', { bevinding: 'Antwoord is nodig vóór 1-1.' }) && !M.geenKaartNodig('correspondentie', { bevinding: 'Geen reactie, antwoord strikt nodig vóór 1-1.' }) && M.geenKaartNodig('correspondentie', { bevinding: 'Proefweging: antwoord niet strikt nodig.' }) && !M.geenKaartNodig('actie', { bevinding: 'laag belang' }));
  t('wv4929 kort: woordgrens, …', M.kort('Proefmanagers Proefdorp-maten (Proefkamp, Lange Proefgeer)', 40) === 'Proefmanagers Proefdorp-maten\u2026' && M.kort('kort', 40) === 'kort', M.kort('Proefmanagers Proefdorp-maten (Proefkamp, Lange Proefgeer)', 40));

  // ── met io ──
  function wereld() {
    const W = { klok: '05:30', datum: V, nu: Date.parse(V + 'T04:30:00Z'), staat: null, tabel: { actie: {}, correspondentie: {}, agenda: {}, personeel: {} }, lijstje: [], logs: [],
      starts: [], agents: {}, lijstFout: {}, naloop: true };
    const io = { nu: function () { return W.nu; }, datum: function () { return W.datum; }, klok: function () { return W.klok; },
      lees: function () { return W.staat ? JSON.parse(JSON.stringify(W.staat)) : null; }, schrijf: function (s) { W.staat = JSON.parse(JSON.stringify(s)); },
      rij: async function (w, s) { return W.tabel[w][s] ? Object.assign({}, W.tabel[w][s]) : null; },
      werk: async function (w, s, g, data) { const r = W.tabel[w][s]; if (!r || r.status !== g.status || String(r.bevinding || '') !== String(g.bevinding || '')) return { n: 0 }; Object.assign(r, data); return { n: 1 }; },
      inLijstje: async function () { return false; },
      rpc: async function () { return { sleutel: 'x' }; }, log: function (o) { W.logs.push(o); },
      startAgent: async function (prompt, ref) { const job = 'job' + (W.starts.length + 1); W.starts.push({ prompt: prompt, ref: ref, job: job }); W.agents[job] = 'loopt'; return { ok: true, job_id: job }; },
      agentStand: function (job) { return W.agents[job] || null; }, grondwet: function () { return 'GRONDWET-KERN v1 proef'; },
      lijst: async function (w) { if (W.lijstFout[w]) throw new Error('weg'); return Object.keys(W.tabel[w]).map(function (k) { return Object.assign({}, W.tabel[w][k]); }).filter(function (r) { return M.OPEN[w].indexOf(r.status) >= 0; }); },
      lijstje: async function () { return W.lijstje; }, naloopAan: function () { return W.naloop; } };
    return { W: W, A: M.maak(io) };
  }
  let { W, A } = wereld();
  W.tabel.actie.a1 = { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen met de proefgroep', createdAt: OUD, bevinding: '' };
  W.tabel.actie.a2 = { actie_id: 'a2', status: 'gemeld', actie: 'Proefcontract nakijken voor de proefpraktijk', createdAt: MIDDEL, bevinding: '' };
  W.tabel.actie.a3 = { actie_id: 'a3', status: 'open', actie: 'Te jong proefpunt voor de naloop', createdAt: JONG, bevinding: '' };
  W.tabel.actie.a4 = { actie_id: 'a4', status: 'open', actie: 'Proefpunt met rust tot later', createdAt: OUD, geduld_tot: '2026-12-30', bevinding: '' };
  W.tabel.correspondentie.abcdef0123456789 = { thread_id: 'abcdef0123456789', status: 'wacht', type: 'wacht_op_antwoord', tegenpartij: 'Proefbedrijf', onderwerp: 'offerte', createdAt: '2026-10-01T10:00:00Z', bevinding: '', bron: 'gmail' };
  W.tabel.personeel.p1 = { item_id: 'p1', status: 'gemeld', medewerker: 'Proefmedewerker', omschrijving: 'jaargesprek', aangemaakt: '2026-08-01T10:00:00Z', bevinding: '' };
  W.lijstje = ['actie_state|a2'];
  W.klok = '04:30';
  let z = await A.naloopStap();
  t('naloop: buiten het venster niets', z.buiten === true && !W.staat);
  W.klok = '05:30'; W.naloop = false;
  z = await A.naloopStap();
  t('naloop: schakelaar uit', z.uit === true);
  W.naloop = true;
  z = await A.naloopStap();
  t('naloop: 2 gezet, lijstje eerst, dan oudste (personeel 1-8)', z.gezet === 2 && !!W.staat.voorwerk['actie|a2'] && !!W.staat.voorwerk['personeel|p1'] && z.kandidaten === 4, { z: z, vw: Object.keys(W.staat.voorwerk) });
  t('naloop: jong en rust niet gekozen', !W.staat.voorwerk['actie|a3'] && !W.staat.voorwerk['actie|a4']);
  t('naloop: voorwerk kies + door naloop, ingang klaar', W.staat.voorwerk['actie|a2'].soort === 'kies' && W.staat.voorwerk['actie|a2'].door === 'naloop' && W.staat.ingangen['actie|a2'].status === 'klaar');
  z = await A.naloopStap();
  t('naloop: één keer per dag', z.al_gedaan === true);
  // voorwerk start de kies-agent
  W.klok = '05:31';
  const vs = await A.voorwerkStap();
  t('voorwerkStap: kies-agent gestart met kies-opdracht', vs.gestart === 1 && /Kies eerst de ene soort/.test(W.starts[0].prompt), vs);
  // volgende dag: nog 2 (mail + a1), nooit dubbel
  W.datum = '2026-12-11'; W.nu += 86400000; W.klok = '05:40';
  z = await A.naloopStap();
  t('naloop dag 2: de volgende twee, nooit een rij met voorwerk', z.gezet === 2 && !!W.staat.voorwerk['actie|a1'] && !!W.staat.voorwerk['correspondentie|abcdef0123456789'], z);
  t('naloop dag 2: mail kreeg de draad', W.staat.voorwerk['correspondentie|abcdef0123456789'].draad === 'abcdef0123456789');
  W.datum = '2026-12-12'; W.nu += 86400000;
  z = await A.naloopStap();
  t('naloop dag 3: niets meer over', z.gezet === 0 && z.kandidaten === 0, z);

  // ── opruim ──
  ({ W, A } = wereld());
  W.tabel.actie.a1 = { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen met de proefgroep', createdAt: OUD, bevinding: 'oud' };
  W.tabel.actie.a2 = { actie_id: 'a2', status: 'gemeld', actie: 'Proefcontract nakijken', createdAt: OUD, bevinding: '' };
  W.tabel.correspondentie.abcdef0123456789 = { thread_id: 'abcdef0123456789', status: 'wacht', tegenpartij: 'Proefbedrijf', onderwerp: 'offerte', createdAt: OUD, bevinding: '', bron: 'gmail' };
  W.tabel.personeel.p1 = { item_id: 'p1', status: 'gemeld', medewerker: 'Proefmedewerker', omschrijving: 'jaargesprek', aangemaakt: OUD, bevinding: '' };
  W.tabel.personeel.p2 = { item_id: 'p2', status: 'afgerond', medewerker: 'Proef', omschrijving: 'x', aangemaakt: OUD, bevinding: '' };
  W.klok = '14:00';
  let o = await A.opruim('actie', 'a1', 'gedaan');
  t('opruim gedaan: afgerond, bevinding erbij met merk', o.ok && W.tabel.actie.a1.status === 'afgerond' && /^oud ‖ 10-12 David \(opruimzitting\): Is al gedaan \[o:[0-9a-f]{6}\]$/.test(W.tabel.actie.a1.bevinding), { o: o, r: W.tabel.actie.a1 });
  o = await A.opruim('correspondentie', 'abcdef0123456789', 'vallen');
  t('opruim vallen: genegeerd (niets gewist)', o.ok && W.tabel.correspondentie.abcdef0123456789.status === 'genegeerd' && !!W.tabel.correspondentie.abcdef0123456789.thread_id);
  o = await A.opruim('personeel', 'p1', 'door');
  t('opruim door: 14 dagen rust, status blijft', o.ok && W.tabel.personeel.p1.status === 'gemeld' && W.tabel.personeel.p1.geduld_tot === '2026-12-24' && /Doorgegeven/.test(W.tabel.personeel.p1.bevinding), W.tabel.personeel.p1);
  o = await A.opruim('actie', 'a2', 'doen');
  t('opruim doen: 7 dagen rust + voorrang', o.ok && W.tabel.actie.a2.geduld_tot === '2026-12-17' && !!W.staat.naloop_voorrang['actie|a2'], W.staat);
  o = await A.opruim('personeel', 'p2', 'doen');
  t('opruim op een dichte rij: ok, al dicht, geen voorrang', o.ok && o.effect === 'al dicht' && !W.staat.naloop_voorrang['personeel|p2']);
  t('opruim: onbekende keuze / wachter / rij', (await A.opruim('actie', 'a2', 'wissen')).status === 400 && (await A.opruim('agenda', 'g', 'doen')).status === 400 && (await A.opruim('actie', 'zz', 'doen')).status === 404);
  // Codex MOET 1: voorrang ondanks rust (Doen zette zelf 7 dagen rust) → naloop zet hem vannacht
  W.klok = '05:30'; W.datum = '2026-12-11'; W.nu += 86400000;
  z = await A.naloopStap();
  t('naloop: voorrang (Doen) ondanks rust, door opruim', z.voorrang === 1 && W.staat.voorwerk['actie|a2'] && W.staat.voorwerk['actie|a2'].door === 'opruim' && /opruimzitting/.test(W.staat.ingangen['actie|a2'].waarom), { z: z });
  t('naloop: voorrang telt mee in de 2 (nog 1 gewoon: personeel p1 heeft rust, dus 0)', z.gezet === 1, z);
  t('naloop: voorrang leeg na gebruik', Object.keys(W.staat.naloop_voorrang).length === 0);
  // plafond 5 per nacht samen met de wachters
  ({ W, A } = wereld());
  for (let i = 0; i < 8; i++) W.tabel.actie['b' + i] = { actie_id: 'b' + i, status: 'open', actie: 'Proefactie nummer ' + i + ' voor de naloop', createdAt: OUD, bevinding: '' };
  W.staat = { ingangen: {}, kaartdag: null, voorwerk: { 'actie|x1': { dag: V, status: 'klaar' }, 'actie|x2': { dag: V, status: 'klaar' }, 'actie|x3': { dag: V, status: 'klaar' }, 'actie|x4': { dag: V, status: 'klaar' } },
    naloop_voorrang: { 'actie|b0': { wachter: 'actie', rij: 'b0', op: 1 }, 'actie|b1': { wachter: 'actie', rij: 'b1', op: 2 } } };
  z = await A.naloopStap();
  t('naloop: plafond 5 per nacht (4 van de wachters → 1)', z.gezet === 1 && z.voorrang === 1, z);
  t('naloop: wat niet paste blijft in de voorrang? (nee: één poging, vannacht vol = volgende nacht opnieuw)', !!W.staat.naloop_voorrang['actie|b1'], W.staat.naloop_voorrang);
  // tabel niet te lezen = geen crash, andere wachters gaan door
  ({ W, A } = wereld());
  W.tabel.personeel.p1 = { item_id: 'p1', status: 'gemeld', medewerker: 'Proefmedewerker', omschrijving: 'jaargesprek', aangemaakt: OUD, bevinding: '' };
  W.lijstFout.actie = true;
  z = await A.naloopStap();
  t('naloop: één tabel weg → rest gaat door, fout geteld', z.gezet === 1 && z.fouten === 1, z);
  // open ingang (kaart) = geen tweede
  ({ W, A } = wereld());
  W.tabel.actie.a1 = { actie_id: 'a1', status: 'open', actie: 'Proefoverleg plannen met de proefgroep', createdAt: OUD, bevinding: '' };
  W.staat = { ingangen: { 'actie|a1': { wachter: 'actie', rij: 'a1', status: 'kaart', dag: '2026-12-09', knoppen: [] } }, kaartdag: null, voorwerk: {} };
  z = await A.naloopStap();
  t('naloop: open kaart = geen tweede ingang', z.gezet === 0, z);
  console.log('\n' + goed + ' groen, ' + fout + ' rood');
  process.exit(fout ? 1 : 0);
})().catch(function (e) { console.log('ROOD  crash ' + (e && e.stack || e)); process.exit(1); });
JS
