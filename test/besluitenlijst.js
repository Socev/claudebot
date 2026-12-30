'use strict';
// wv5402: toets voor besluitenlijst.js met een wegwerpvault en een nepmodel; alle namen en besluiten zijn verzonnen. node test/besluitenlijst.js
const fs = require('fs'), path = require('path'), os = require('os');
const B = require(path.join(__dirname, '..', 'besluitenlijst.js'));
let goed = 0, fout = 0;
const ok = function (c, t, x) { if (c) goed++; else { fout++; console.log('ROOD: ' + t + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wv5402-')), vault = path.join(tmp, 'vault'), staat = path.join(tmp, 'staat');
const zet = function (rel, t) { const p = path.join(vault, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const lees = function (rel) { return fs.readFileSync(path.join(vault, rel), 'utf8'); };
const H = '10_Zakelijk/HAGRO/Notulen/', T = '10_Zakelijk/Tolgaarde/Notulen/', G = '10_Zakelijk/Groenhouten/Notulen/', P = '10_Zakelijk/POT_POH_GGZ/Notulen/';
const leeg = function (naam) { return '---\ntype: overzicht\nupdated: 2026-01-01\n---\n\n# ' + naam + '\n\n## 2024\n\n- **3-4-2024** — Proefapparaat gezamenlijk aanschaffen. → [[' + H + '2024-04-03 - HAGRO-vergadering|3-4-2024]]\n- **19-6-2024** (wijkaansturing) — Proefpot voor scholing, € 1.250 per jaar. → [[' + H + '2024-06-19 - HAGRO-vergadering|19-6-2024]]\n\n## 2026\n\n- **9-6-2026** — Eigen regel van David zonder link.\n\n## Twijfel: misschien een besluit\n\n- **9-6-2026** — Proefbord ophangen (twijfel: alleen voorstel) → [[' + H + '2026-06-09 - HAGRO-vergadering|9-6-2026]]\n\n<!-- sb:generated id="steekwoorden" content_hash="x" begin -->\n**Steekwoorden**\n<!-- sb:generated id="steekwoorden" eind -->\n'; };
zet(H + 'Besluitenlijst HAGRO.md', leeg('HAGRO'));
zet(T + 'Besluitenlijst Tolgaarde.md', '---\nupdated: 2026-01-01\n---\n# Tolgaarde\n');
zet(G + 'Besluitenlijst maatschap 2023-2026.md', '---\nupdated: 2026-01-01\n---\n# GH\n\n## 2026\n\n- **26-2-2026** (concept) — Proefmuur wordt [[10_Zakelijk/_Gedeeld/Groen|groen]]. → [[' + G + '2026-02-26 - Maatschapvergadering|26-2-2026]]\n');
zet(P + 'Besluitenlijst POT.md', '---\nupdated: 2026-01-01\n---\n# POT\n');
zet(H + '2024-04-03 - HAGRO-vergadering.md', '# oud\n');
zet(H + '2026-12-10 - Agenda HAGRO.md', '# alleen agenda\n');
zet(H + '2027-01-21 - HAGRO-vergadering.md', '# moet nog komen\n');
zet(H + '2026-12-09 - HAGRO-vergadering.md', '---\nupdated: 2026-12-10\n---\n# HAGRO\n\n- **[[10_Zakelijk/X/Proef|Proefkast]]**: akkoord, per 1 februari 2027 bij praktijk Verzonnen, kosten € 1.250.\n- Verzonnen vraagt offerte op.\n- Proeflijn: we stoppen ermee.\n');
zet(G + '2026-12-08 - Werkvloeroverleg.md', '# hoort niet in de maatschapslijst\n');

let antw = [], n = 0, vraag = '', ok0 = true;
const m = B.maak({ vault: vault, staatMap: staat, vandaag: function () { return '2026-12-30'; },
  claude: async function (s, v) { n++; vraag = v; return ok0 ? { ok: true, data: antw.shift() || { verslag: true, besluiten: [] }, verbruik: { kosten: 0.01 } } : { ok: false, fout: 'dicht' }; },
  schrijfVault: function (rel, t) { fs.writeFileSync(path.join(vault, rel), t); } });
const b = function (besluit, citaat, zeker, reden, overleg) { return { besluit: besluit, citaat: citaat, zeker: zeker || 'besluit', reden: reden || '', overleg: overleg || 'HAGRO' }; };

(async function () {
  // ontleden
  const o = B.ontleed(lees(H + 'Besluitenlijst HAGRO.md'));
  ok(o.length === 4 && o[0].iso === '2024-04-03' && o[0].pad === H + '2024-04-03 - HAGRO-vergadering.md' && o[1].overleg === 'wijkaansturing' && o[2].pad === null && o[3].twijfel && !o[2].twijfel, 'ontleed: datum, overleg, link, handregel, twijfel', o);

  // model dicht: niets geschreven, verslag blijft te doen
  ok0 = false;
  const voor = lees(H + 'Besluitenlijst HAGRO.md');
  const r0 = await m.ronde({ datum: '2026-12-30' });
  ok(!r0.ok && r0.detail.mislukt === 1 && lees(H + 'Besluitenlijst HAGRO.md') === voor && n === 1, 'model dicht: fout, lijst ongewijzigd, één verslag (agenda, toekomst, oud en werkvloer niet)', r0);
  ok0 = true;

  // eerste goede ronde
  antw = [{ verslag: true, besluiten: [
    b('Proefkast akkoord, per 1-2-2027 bij praktijk Verzonnen, kosten € 1.250.', 'Proefkast: akkoord, per 1 februari 2027'),
    b('De proeflijn stopt.', 'Proeflijn: we stoppen ermee'),
    b('Alle praktijken betalen € 9.999 mee.', 'Verzonnen vraagt offerte op'),
    b('De proefdeur wordt blauw geschilderd.', 'de deur wordt blauw, unaniem'),
    b('De proeflijn stopt definitief.', 'Proeflijn: we stoppen ermee') ] }];
  const r1 = await m.ronde({ datum: '2026-12-30' });
  const l1 = lees(H + 'Besluitenlijst HAGRO.md');
  ok(r1.ok && r1.detail.besluiten === 2 && r1.detail.twijfel === 2 && r1.detail.dubbel === 1, 'twee besluiten, twee naar twijfel, één dubbel', r1);
  ok(/- \*\*9-6-2026\*\* — Eigen regel van David zonder link\.\n- \*\*9-12-2026\*\* — Proefkast akkoord.*→ \[\[10_Zakelijk\/HAGRO\/Notulen\/2026-12-09 - HAGRO-vergadering\|9-12-2026\]\]\n- \*\*9-12-2026\*\* — De proeflijn stopt\. →/.test(l1), 'op datum onder het jaar, handregel blijft', l1);
  ok(/Twijfel[\s\S]*€ 9\.999 mee\. \(twijfel: getal 9999 staat niet zo in het verslag\)[\s\S]*blauw geschilderd\. \(twijfel: niet letterlijk teruggevonden[\s\S]*<!-- sb:generated/.test(l1), 'verzonnen getal en verzonnen citaat staan onder Twijfel, vóór het gegenereerde blok', l1);
  ok(/updated: 2026-12-30/.test(l1), 'updated bijgewerkt');
  ok(l1.split('\n').filter(function (x) { return voor.split('\n').indexOf(x) < 0 && x.trim(); }).length === 5, 'alleen vier regels en de datum veranderd');

  // tweede ronde: niets te doen, geen modelaanroep; ook niet na een nieuwe link in het verslag
  let n0 = n;
  ok((await m.ronde({ datum: '2026-12-31' })).al_gedaan && n === n0, 'zelfde verslag: geen aanroep');
  zet(H + '2026-12-09 - HAGRO-vergadering.md', lees(H + '2026-12-09 - HAGRO-vergadering.md').replace('praktijk Verzonnen', 'praktijk [[10_Zakelijk/Y|Verzonnen]]').replace('2026-12-10', '2026-12-31'));
  ok((await m.ronde({ datum: '2026-12-31' })).al_gedaan && n === n0, 'alleen een link of kopdatum erbij: geen aanroep');
  // aangevuld verslag: model krijgt de bestaande regels mee en voegt alleen het nieuwe toe
  zet(H + '2026-12-09 - HAGRO-vergadering.md', lees(H + '2026-12-09 - HAGRO-vergadering.md') + '- Proeftuin: iedereen akkoord.\n');
  antw = [{ verslag: true, besluiten: [b('De proeflijn stopt.', 'Proeflijn: we stoppen ermee'), b('Proeftuin gaat door.', 'Proeftuin: iedereen akkoord')] }];
  const r2 = await m.ronde({ datum: '2026-12-31' });
  ok(r2.detail.besluiten === 1 && r2.detail.dubbel === 1 && /- De proeflijn stopt\./.test(vraag) && (lees(H + 'Besluitenlijst HAGRO.md').match(/proeflijn stopt/g) || []).length === 1, 'aangevuld verslag: alleen het nieuwe besluit erbij', r2);

  // nieuw verslag in een lijst zonder kopjes; geen verslag = niets schrijven; eigen map
  zet(T + '2026-12-30 - Artsenoverleg.md', '# Artsenoverleg\n\nProefstoelen: besloten tot aanschaf van 12 stuks.\n');
  zet(P + '2026-12-29 - Overleg.md', '# leeg\n');
  antw = [{ verslag: true, besluiten: [b('Aanschaf van 12 proefstoelen → akkoord <!-- x --> [[link|hier]].', 'besloten tot aanschaf van 12 stuks', 'besluit', '', 'Artsenoverleg')] }, { verslag: false, besluiten: [b('Dit mag er niet in komen.', 'leeg')] }];
  const r3 = await m.ronde({ datum: '2026-12-31' });
  const tl = lees(T + 'Besluitenlijst Tolgaarde.md');
  ok(r3.ok && r3.detail.besluiten === 1 && r3.detail.geen_verslag === 1 && /## 2026\n\n- \*\*30-12-2026\*\* \(Artsenoverleg\) — Aanschaf van 12 proefstoelen naar akkoord x hier\. → \[\[10_Zakelijk\/Tolgaarde/.test(tl), 'nieuw jaarkopje, opmaak onschadelijk', tl);
  ok(!/mag er niet/.test(lees(P + 'Besluitenlijst POT.md')), 'geen verslag: niets geschreven');
  ok(!/proefstoelen/.test(lees(H + 'Besluitenlijst HAGRO.md') + lees(G + 'Besluitenlijst maatschap 2023-2026.md')), 'besluit van de ene praktijk niet in een andere lijst');
  // originelen: alleen tekst van dezelfde dag uit de eigen Bronnen-map; een citaat daaruit telt
  zet('10_Zakelijk/HAGRO/Bronnen/HAGRO - 2026-12-30 - Notulen (mail).md', 'Proefhek: vergadering stemt in met plaatsing.');
  zet('10_Zakelijk/HAGRO/Bronnen/HAGRO - 2026-01-01 - Andere dag.md', 'ANDEREDAG');
  zet('10_Zakelijk/Tolgaarde/Bronnen/TG - 2026-12-30 - Van een ander.md', 'VANEENANDER');
  zet(H + '2026-12-30 - HAGRO-vergadering.md', '---\nbronnen:\n  - "[[10_Zakelijk/HAGRO/Bronnen/HAGRO - 2026-12-30 - Notulen (mail)|Mail]]"\n  - "Bronnen/HAGRO - 2026-01-01 - Andere dag.md"\n  - "Bronnen/HAGRO - 2026-12-30 - Notulen.docx"\n  - "[[10_Zakelijk/Tolgaarde/Bronnen/TG - 2026-12-30 - Van een ander]]"\n---\n# HAGRO\n\nProefhek besproken.\n');
  antw = [{ verslag: true, besluiten: [b('Het proefhek wordt geplaatst.', 'vergadering stemt in met plaatsing')] }];
  const r4 = await m.ronde({ datum: '2026-12-31' });
  ok(r4.detail.besluiten === 1 && /ORIGINEEL: HAGRO - 2026-12-30 - Notulen \(mail\)/.test(vraag) && !/ANDEREDAG|VANEENANDER/.test(vraag), 'origineel van dezelfde dag en entiteit mee, de rest niet', r4);
  // origineel later gewijzigd: opnieuw langs het model; tegengesteld besluit is geen dubbel; kort besluit telt; ander dagnummer naar twijfel
  zet('10_Zakelijk/HAGRO/Bronnen/HAGRO - 2026-12-30 - Notulen (mail).md', 'Proefhek: vergadering stemt in met plaatsing. Per 1 februari. Het proefhek wordt toch niet geplaatst. POT stopt, unaniem.');
  antw = [{ verslag: true, besluiten: [b('Het proefhek wordt niet geplaatst.', 'proefhek wordt toch niet geplaatst'), b('POT stopt.', 'POT stopt, unaniem'), b('Proefpoort dicht per 9-3-2026.', 'Per 1 februari'), b('Proefpoort open per 1-2.', 'Per 1 februari')] }];
  const r5 = await m.ronde({ datum: '2026-12-31' });
  ok(r5.detail.besluiten === 3 && r5.detail.twijfel === 1 && r5.detail.dubbel === 0 && /9-3-2026\. \(twijfel: getal/.test(lees(H + 'Besluitenlijst HAGRO.md')), 'gewijzigd origineel, tegengesteld besluit, kort besluit, verkeerde datum', r5);
  zet(H + '2026-12-28 - HAGRO-vergadering.md', 'x '.repeat(50000));
  const r6 = await m.ronde({ datum: '2026-12-31' }), r7 = await m.ronde({ datum: '2026-12-31' });
  ok(!r6.ok && /te lang/.test(r6.reden) && r7.al_gedaan, 'te lang verslag: één keer gemeld, daarna geen plaats bezet', [r6, r7]);
  // jaarvolgorde en twijfelkopje maken
  const v = B.voegIn(B.LIJSTEN[0], '# x\n\n## 2024\n\n- **1-2-2024** — a b c.\n\n## 2026\n\n- **1-2-2026** — d.\n', [{ iso: '2025-05-05', besluit: 'Midden in het jaar.', pad: 'p.md' }, { iso: '2023-01-01', besluit: 'Vooraan.', pad: 'p.md' }, { iso: '2027-01-01', besluit: 'Achteraan.', pad: 'p.md' }, { iso: '2025-05-05', besluit: 'Onzeker.', pad: 'p.md', twijfel: true, reden: 'r' }]);
  ok((v.match(/^## .*/gm) || []).join('|') === '## 2023|## 2024|## 2025|## 2026|## 2027|## Twijfel: misschien een besluit', 'kopjes op volgorde', v);

  // zoeken
  const z = function () { return m.zoek(Array.prototype.slice.call(arguments)); };
  ok(z('proefkast').length === 1 && z('proefkast')[0].datum === '2026-12-09' && z('kast').length === 1, 'zoek op woord en middenin een woord');
  ok(z('groen').length === 1 && z('muur', 'maatschap')[0].overleg === 'Groenhouten, maatschap (concept)' && /wordt groen\.$/.test(z('muur')[0].besluit), 'zoek in alle lijsten, met overlegwoord en link als tekst', z('groen'));
  ok(z('proef').slice(-2).every(function (x) { return x.twijfel; }) && z('proef')[0].datum === '2026-12-30', 'nieuwste eerst, twijfel achteraan', z('proef').map(function (x) { return x.datum + x.twijfel; }));
  ok(z('eigen', 'regel')[0].pad === H + 'Besluitenlijst HAGRO.md' && z('bestaatniet').length === 0 && z().length === 0, 'handregel zonder link opent de lijst; niets = leeg');
  fs.renameSync(path.join(vault, P + 'Besluitenlijst POT.md'), path.join(vault, 'weg'));
  let gooit = false; try { z('proef'); } catch (e) { gooit = true; }
  ok(gooit, 'een lijst die weg is, is een fout en geen "niets"');
  fs.writeFileSync(path.join(staat, 'stand.json'), '{kapot');
  let g2 = false; try { await m.ronde({ datum: '2026-12-31' }); } catch (e) { g2 = true; }
  ok(g2, 'onleesbare stand: fout, geen ronde');
  // koppeling
  const lz = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); };
  ok(/naam: 'besluitenlijst', start_na: \[6, 56\], na: \['sb2-feitenlijst', 'preventor'\]/.test(lz('server-delen/nachtketen.js')) && / besluitenlijst\.js /.test(lz('uitrol.sh')) && /COPY besluitenlijst\.js/.test(lz('Dockerfile')), 'in nachtketen, releaselijst en Dockerfile');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(goed + ' groen, ' + fout + ' rood'); process.exit(fout ? 1 : 0);
})().catch(function (e) { console.log('ROOD: ' + (e && e.stack || e)); process.exit(1); });
