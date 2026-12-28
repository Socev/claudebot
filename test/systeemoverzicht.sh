#!/usr/bin/env bash
# Toetst systeemoverzicht.js (wv4729, systeemreview 8-12 C1e): het Systeemoverzicht als kern + archiefpagina's per onderwerp.
#  A  indeling: vaste koppen naar het verwachte onderwerp (specifiek vóór algemeen), onbekend = overig; naam = kop zonder (…)
#  B  ronde: sectie na NIEUW verhuist byte-gelijk naar zijn archiefpagina (nieuwe pagina met kop als die ontbrak), weg uit de kern;
#     tekst vóór NIEUW en tekst tussen NIEUW en de eerste ## blijven; inhoudsopgave bijgewerkt (nieuwe pagina staat erin)
#  C  tweede ronde: niets verandert (byte-gelijk), al_gedaan
#  D  sectie die al (heel) op de archiefpagina staat: niet dubbel; een sectie waarvan alleen het begin op de pagina staat, wordt wél
#     toegevoegd (review MOET 2: hele secties vergelijken)
#  E  codeblok: ## binnen ``` of ~~~ (ook met een kortere ``` binnen ````) is geen kop (review MOET 1)
#  F  zonder merktekens: niets geschreven, al_gedaan; droog: niets geschreven
#  G  kern > 100 kB na de ronde (iets boven NIEUW bijgeschreven): ok false met reden; NIEUW-secties toch verhuisd
#  I  ### zonder ## erboven (wv5303) telt als notitie en wordt ##; in een codeblok of ná een ## niet
#  H  krimpgrens: zonder krimpOk weigert vault-veilig het weghalen (bewijs dat de stap krimpOk nodig heeft)
set -u
cd "$(dirname "$0")/.." || exit 1
W=$(mktemp -d /tmp/systeemoverzicht-XXXXXX)
trap 'rm -rf "$W"' EXIT
W="$W" node - <<'JS'
const fs = require('fs'), path = require('path');
const S = require(path.join(process.cwd(), 'systeemoverzicht.js')), VV = require(path.join(process.cwd(), 'vault-veilig.js'));
let goed = 0, fout = 0;
function toets(n, ok, x) { if (ok) { goed++; console.log('GROEN ' + n); } else { fout++; console.log('ROOD  ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } }
const W = process.env.W;
// A
const verwacht = [['OVIS PMA — fase 1: inlezen (14-11-2026, wv3037)', 'apps'], ['Voor jou: Ja/Nee bij de knoppen (27-11-2026, wv4193)', 'app'],
  ['Twee benen — fase 1f + 1h: voordeur bij Cloudflare (25-11)', 'veilig'], ['OVIS Intake: plek uit Tabula (26-11-2026)', 'mail'],
  ['Second Brain 2.0 fase 6b — herstelproef (30-10-2026)', 'brein'], ['OVIS HoldingLener — fase 2: bank-stip', 'geld'],
  ['n8n-versie en updatebeleid (20-11-2026, wv3564)', 'n8n'], ['Nachtwachters: knoppen per melding', 'dag'],
  ['Managers: Deze week van je managers', 'mk'], ['Telegram-lezer — MTProto-sessie in de pod (19-8-2026)', 'bron'],
  ['Eén kaartje per App, stap 1: pod-kant met HoldingLener', 'pod'], ['**Website `shizzle.nl`** (privé; Cloudflare Pages)', 'web'],
  ['Iets heel anders zonder bekende woorden', 'overig'], ['Uitrollen gebundeld (19-11-2026, wv3458)', 'pod']];
const misA = verwacht.filter(function (v) { return S.onderwerpVan(v[0], '') !== v[1]; }).map(function (v) { return [v[0], S.onderwerpVan(v[0], '')]; });
toets('A indeling van vaste koppen', misA.length === 0, misA);
toets('A onbekende kop met bekend woord in de tekst', S.onderwerpVan('## Iets nieuws (9-12)', 'Leest de Tibber-API elk uur …') === 'bron');
// vault
function vault(naam, extraKern, nieuw) {
  const v = path.join(W, naam); fs.mkdirSync(path.join(v, '00_Systeem', 'Systeemoverzicht-archief'), { recursive: true });
  const kern = ['---', 'type: systeemdocumentatie', 'updated: 2026-12-01', '---', '', '# Systeemoverzicht (kern)', '', '## Recept 1', 'tekst', '',
    '## Inhoud', '', S.INHOUD_BEGIN, 'oud', S.INHOUD_EIND, (extraKern || ''), '', '## Nieuw sinds de laatste indeling', '', 'uitleg', '', S.NIEUW, 'losse regel'].join('\n') + '\n' + (nieuw || '');
  fs.writeFileSync(path.join(v, S.KERN_REL), kern);
  return v;
}
const appPag = function (v) { return path.join(v, S.paginaRel('app')); };
const N1 = '\n## Voor jou: nieuwe knop (9-12-2026, wv1)\n\nregel 1\n```\n## geen kop\n```\nregel 2\n';
const N2 = '\n## OVIS PMA — fase 9: proef (9-12-2026, wv2)\n- punt\n';
(async function () {
  // B
  const v = vault('b', '', N1 + N2);
  fs.writeFileSync(appPag(v), S.nieuwePagina('app', '2026-11-30') + '\n## Voor jou: oud\noud\n');
  const r = await S.ronde({ vault: v, VV: VV, vandaag: '2026-12-09' });
  const kern = fs.readFileSync(path.join(v, S.KERN_REL), 'utf8'), app = fs.readFileSync(appPag(v), 'utf8');
  const appsPad = path.join(v, S.paginaRel('apps'));
  toets('B ok, 2 verhuisd', r.ok && r.detail.verhuisd === 2, r);
  toets('B sectie byte-gelijk op de archiefpagina (incl. codeblok)', S.heeftSectie(app, N1.trim()) && app.indexOf('regel 1\n```\n## geen kop\n```\nregel 2') > 0);
  toets('B nieuwe pagina OVIS-apps met kop en sectie', fs.existsSync(appsPad) && /^---\ntype: systeemdocumentatie/.test(fs.readFileSync(appsPad, 'utf8')) && S.heeftSectie(fs.readFileSync(appsPad, 'utf8'), N2.trim()));
  toets('B weg uit de kern; vóór NIEUW en losse regel blijven', kern.indexOf('nieuwe knop') < 0 && kern.indexOf('fase 9') < 0 && kern.indexOf('## Recept 1\ntekst') > 0 && kern.indexOf(S.NIEUW + '\nlosse regel') > 0);
  toets('B inhoudsopgave bijgewerkt (beide pagina\'s, oud weg)', kern.indexOf('Systeemoverzicht-archief/OVIS-apps|') > 0 && kern.indexOf('Systeemoverzicht-archief/Socev-app, gesprek en Voor jou|') > 0 && kern.indexOf('\noud\n') < 0 && /Voor jou \(2\)/.test(kern));
  toets('B updated bijgewerkt', /^updated: 2026-12-09$/m.test(kern) && /^updated: 2026-12-09$/m.test(app));
  // C
  const k1 = fs.readFileSync(path.join(v, S.KERN_REL), 'utf8'), a1 = fs.readFileSync(appPag(v), 'utf8');
  const r2 = await S.ronde({ vault: v, VV: VV, vandaag: '2026-12-10' });
  toets('C tweede ronde: niets verandert', r2.ok && r2.al_gedaan && fs.readFileSync(path.join(v, S.KERN_REL), 'utf8') === k1 && fs.readFileSync(appPag(v), 'utf8') === a1, r2);
  // D
  const N3 = '\n## Voor jou: al gearchiveerd (wv3)\ninhoud\n', N4 = '\n## Voor jou: half (wv4)\nbegin\nnog meer\n';
  const v2 = vault('d', '', N3 + N4);
  fs.writeFileSync(appPag(v2), S.nieuwePagina('app', '2026-11-30') + N3 + '\n## Voor jou: half (wv4)\nbegin\n');
  await S.ronde({ vault: v2, VV: VV, vandaag: '2026-12-09' });
  const a2 = fs.readFileSync(appPag(v2), 'utf8');
  toets('D al aanwezige sectie niet dubbel', a2.split('## Voor jou: al gearchiveerd').length === 2);
  toets('D alleen het begin aanwezig: hele sectie toegevoegd en uit de kern', a2.indexOf('## Voor jou: half (wv4)\nbegin\nnog meer') > 0 && fs.readFileSync(path.join(v2, S.KERN_REL), 'utf8').indexOf('nog meer') < 0);
  // E
  const t = 'x\n## a\n````md\n```\n## niet\n````\n~~~\n## ook niet\n~~~\n## b\n';
  toets('E codeblokken (``` binnen ````, ~~~)', JSON.stringify(S.secties(t).secties.map(function (s) { return s.kop; })) === '["## a","## b"]');
  // F
  const v3 = path.join(W, 'f'); fs.mkdirSync(path.join(v3, '00_Systeem'), { recursive: true });
  fs.writeFileSync(path.join(v3, S.KERN_REL), '# oud\n## Voor jou: x\nx\n');
  const r3 = await S.ronde({ vault: v3, VV: VV });
  toets('F zonder merktekens niets', r3.ok && r3.al_gedaan && r3.detail.geen_merkteken && fs.readFileSync(path.join(v3, S.KERN_REL), 'utf8') === '# oud\n## Voor jou: x\nx\n' && !fs.existsSync(path.join(v3, S.ARCH_REL)));
  const v4 = vault('droog', '', N1); const k4 = fs.readFileSync(path.join(v4, S.KERN_REL), 'utf8');
  const r4 = await S.ronde({ vault: v4, VV: VV, droog: true });
  toets('F droog schrijft niets', r4.ok && fs.readFileSync(path.join(v4, S.KERN_REL), 'utf8') === k4 && !fs.existsSync(appPag(v4)) && r4.detail.gepland[0] === 'app', r4);
  // G
  const v5 = vault('groot', '## Te groot\n' + 'x'.repeat(110 * 1024) + '\n', N2);
  const r5 = await S.ronde({ vault: v5, VV: VV, vandaag: '2026-12-09' });
  toets('G kern > 100 kB: ok false met reden, toch verhuisd', !r5.ok && /100 kB/.test(r5.reden) && r5.detail.verhuisd === 1, r5);
  // I (wv5303): ### zonder ## erboven is ook een notitie
  const v7 = vault('drie', '', '\n### Voor jou: drie hekjes (wv7)\nregel\n```\n### geen kop\n```\n#### tussenkop\neind\n\n### OVIS PMA — fase 8 (wv8)\n- p\n\n## Voor jou: gewoon (wv9)\ntekst\n### blijft tussenkop\nslot\n');
  const r7 = await S.ronde({ vault: v7, VV: VV, vandaag: '2026-12-28' });
  const k7 = fs.readFileSync(path.join(v7, S.KERN_REL), 'utf8'), a7 = fs.readFileSync(appPag(v7), 'utf8');
  toets('I drie notities verhuisd, kern leeg, losse regel blijft', r7.ok && r7.detail.verhuisd === 3 && !/drie hekjes|fase 8|gewoon/.test(k7.slice(k7.indexOf(S.NIEUW))) && k7.indexOf(S.NIEUW + '\nlosse regel') > 0, r7);
  toets('I kop werd ##, codeblok en tussenkoppen ongemoeid', a7.indexOf('## Voor jou: drie hekjes (wv7)\nregel\n```\n### geen kop\n```\n#### tussenkop\neind') > 0 && a7.indexOf('### Voor jou') < 0 && a7.indexOf('## Voor jou: gewoon (wv9)\ntekst\n### blijft tussenkop\nslot') > 0);
  toets('I inhoudsopgave telt ze mee', /Voor jou \(2\)/.test(k7), k7.slice(0, 900));
  const r8 = await S.ronde({ vault: v7, VV: VV, vandaag: '2026-12-29' });
  toets('I tweede ronde: niets', r8.ok && r8.al_gedaan && fs.readFileSync(path.join(v7, S.KERN_REL), 'utf8') === k7);
  // H
  const v6 = vault('krimp', '', '\n## Voor jou: groot\n' + 'y'.repeat(60 * 1024) + '\n');
  let geweigerd = false;
  try { VV.wijzig(path.join(v6, S.KERN_REL), function (s) { return s.slice(0, s.indexOf(S.NIEUW) + S.NIEUW.length) + '\n'; }); } catch (e) { geweigerd = e.code === 'EKRIMP'; }
  toets('H zonder krimpOk weigert de krimpgrens', geweigerd);
  console.log('\n' + goed + ' groen, ' + fout + ' rood');
  process.exit(fout ? 1 : 0);
})().catch(function (e) { console.error(e && e.stack || e); process.exit(1); });
JS
