'use strict';
// wv4696 (systeemreview 8-12, A1): het ochtendbericht klein in het gesprek (briefing-punten.js klein) en de bedrading in server.js. Alle
// toetsdata verzonnen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const P = require(path.join(__dirname, '..', 'briefing-punten.js'));
const DAG = '2026-12-09';
const bol = (n, w) => '• Nepzaak ' + n + ' ' + Array.from({ length: w || 6 }, (_, i) => 'woord' + i).join(' ') + '.';
const AANV = [
  '**🌅 Ochtendbericht, aanvulling**', '', 'Weer: 4 °C, droog.', '',
  '**✅ Je acties van vandaag (3)**',
  '1. Nepformulier invullen voor de buren (Privé, uiterlijk 10-12)',
  '2. Nepschuur schilderen (Privé, uiterlijk 30-12)',
  '3. Oude nepklus (Privé, uiterlijk 1-11 verstreken)',
  '*Gedaan, later of laten vallen doe je op het Overzicht.*', '',
  '**Later**', '• do 10-12: nepvergadering voorbereiden, het stuk staat klaar.', '• ma 21-12: nepverjaardag van de buurman.', '• Zonder datum: nepboek terugbrengen.', '',
  '**Ter info**', '_Werk_', '• Nepcollega is ziek.', '_Privé_', '• Nepkat is jarig.', '',
  '**Socev zelf**', '• Alle nepstukken verwerkt.', '',
  '↩️ Gisteren rechtgezet: 2 punten.', '',
  '**📬 Uit je Apps**', '• Nepapp: € 10 binnen. ([open](https://app.socev.dev/?app=ghawa))',
].join('\n');

test('A1: aanvulling zonder nieuws — alleen kop, weer, beschermde termijn en Verder; volle inhoud geteld', function () {
  const k = P.klein(AANV, { dag: DAG });
  assert.strictEqual(k.veranderd, true);
  assert.match(k.antwoord, /^\*\*🌅 Ochtendbericht, aanvulling\*\*\n\nWeer: 4 °C, droog\./);
  // MOET 1 (Codex): termijn t/m overmorgen zichtbaar (Je acties 10-12 en Later do 10-12), dubbel niet; > 7 dagen voorbij niet
  assert.match(k.antwoord, /\*\*Vandaag\*\*\n• Nepformulier invullen/);
  assert.match(k.antwoord, /do 10-12: nepvergadering/);
  assert.doesNotMatch(k.antwoord, /Oude nepklus|nepverjaardag|Nepcollega|Nepkat|Nepapp|rechtgezet|Gedaan, later/);
  assert.deepStrictEqual(k.verder, { vandaag: 0, weten: 0, later: 2, acties: 2, info: 3, gambia: 0, anders: 0, socev: 2 });
  assert.match(k.antwoord, /\n\nVerder: 2 voor later · 2 op je lijstje · 3 ter info · 2 van Socev › \[open\]\(https:\/\/app\.socev\.dev\/\?app=overzicht\)$/);
  assert.strictEqual(k.stil, false, 'een beschermde termijn geeft een seintje');
  assert.strictEqual(k.beschermd, 2);
});

test('A1: aanvulling zonder termijn en zonder vraag = stil (geen seintje)', function () {
  const t = AANV.replace(/uiterlijk 10-12/, 'uiterlijk 20-12').replace('do 10-12', 'do 17-12');
  const k = P.klein(t, { dag: DAG });
  assert.strictEqual(k.stil, true);
  assert.doesNotMatch(k.antwoord, /\*\*Vandaag\*\*/);
  assert.strictEqual(k.vandaag, 0);
});

test('A1: volledig bericht — Vandaag ≤ 5, Goed om te weten ≤ 3, herkomstzin weg, VRAAG blijft laatste regel', function () {
  const t = ['**🌅 Ochtendbericht**', '', '**Goedemorgen David, woensdag 9 december**', '', '**Vandaag**',
    bol(1) + ' (gezien wo 9-12 05:31 in Todoist) ([[10_Werk/Nep]])', bol(2), bol(3), bol(4), bol(5), bol(6), bol(7), '',
    '**Goed om te weten**', bol('a'), bol('b'), bol('c'), bol('d'), '', '**Later**', '• Nep later.', '',
    'VRAAG AAN DAVID: Zal ik de nepproef bewaren?'].join('\n');
  const k = P.klein(t, { dag: DAG });
  assert.strictEqual(k.vandaag, 5); assert.strictEqual(k.weten, 3);
  assert.deepStrictEqual([k.verder.vandaag, k.verder.weten, k.verder.later], [2, 1, 1]);
  assert.doesNotMatch(k.antwoord, /gezien wo 9-12/);
  assert.match(k.antwoord, /Nepzaak 1 .*\(\[\[10_Werk\/Nep\]\]\)/, 'wikilink blijft');
  assert.doesNotMatch(k.antwoord, /Nepzaak 6|Nepzaak d|Nep later/);
  assert.match(k.antwoord, /Verder: 2 meer voor vandaag · 1 meer om te weten · 1 voor later › \[open\]\([^)]+\)\n\nVAAG|Verder: 2 meer voor vandaag · 1 meer om te weten · 1 voor later › \[open\]\([^)]+\)\n\nVRAAG AAN DAVID: Zal ik de nepproef bewaren\?$/);
  assert.ok(k.woorden_zicht <= 150);
});

test('A1: woordgrens 150 — eerst Goed om te weten weg, dan Vandaag van achteraf; altijd ≥ 1 Vandaag', function () {
  const t = ['**Goedemorgen David**', '**Vandaag**', bol(1, 40), bol(2, 40), bol(3, 40), bol(4, 40), '**Goed om te weten**', bol('a', 20), '**Ter info**', '• x.'].join('\n');
  const k = P.klein(t, { dag: DAG });
  assert.ok(k.ingegrepen);
  assert.strictEqual(k.weten, 0);
  assert.ok(k.vandaag >= 1 && k.vandaag <= 3, String(k.vandaag));
  assert.ok(k.woorden_zicht <= 150, String(k.woorden_zicht));
  const een = P.klein(['**Vandaag**', bol(1, 200), bol(2, 5)].join('\n'), { dag: DAG });
  assert.strictEqual(een.vandaag, 1, 'nooit leeg: het eerste Vandaag-punt blijft, ook als het alleen al te lang is');
});

test('A1: Codex-diffreview MOET 1 — het Vandaag-punt over een termijn t/m overmorgen valt door geen grens weg', function () {
  const lang = (n) => '• Nepzaak ' + n + ' ' + Array.from({ length: 40 }, (_, i) => 'vul' + i).join(' ') + '.';
  const t = ['**Vandaag**', lang(1), lang(2), lang(3), lang(4), lang(5), '• Nepformulier buurvereniging invullen en opsturen vandaag.', '',
    '**✅ Je acties van vandaag (1)**', '1. Nepformulier buurvereniging invullen (Privé, uiterlijk 10-12)'].join('\n');
  const k = P.klein(t, { dag: DAG });
  assert.match(k.antwoord, /Nepformulier buurvereniging invullen en opsturen vandaag/, 'het Vandaag-punt (zesde, en boven de woordgrens) blijft');
  assert.doesNotMatch(k.antwoord, /uiterlijk 10-12/, 'niet dubbel');
  assert.ok(k.vandaag >= 1);
});

test('A1: niet herkend (fout, oude krant) = ongewijzigd; vroege versie houdt zijn slotregel', function () {
  assert.strictEqual(P.klein('De dagelijkse briefing kon niet worden opgehaald (geen antwoord of te lang).').veranderd, false);
  assert.strictEqual(P.klein('**De drie van vandaag**\n• Nep.\n\n**Tolgaarde**\n• Nep 2.').veranderd, false);
  const v = '**🌅 Ochtendbericht**\n\n**Goedemorgen David**\n\n**Vandaag**\n• Nep een.\n\n*De rest van je ochtendbericht volgt om 07:00.*';
  const k = P.klein(v, { dag: DAG });
  assert.ok(!k.veranderd || /De rest van je ochtendbericht volgt om 07:00\./.test(k.antwoord));
  assert.strictEqual(k.regel, '', 'geen Verder-regel zonder Verder-inhoud');
});

test('A1: server.js — bedrading (antwoord kort, volledig in de logrij, lezers op volledig, uitknop, stil = archief)', function () {
  const src = require(require('path').join(__dirname, 'server-bron.js')).plat();
  assert.match(src, /bron === 'briefing' && kanaal === 'hoofd' && klasse !== 'stil' && typeof BP !== 'undefined' && BP && typeof BP\.klein === 'function' && !fs\.existsSync\(BRIEFING_KLEIN_UIT\)/);
  assert.match(src, /antwoord: briefKlein \? briefKlein\.antwoord : tekst, ok: true/);
  assert.match(src, /if \(briefKlein\) regel\.volledig = tekst;/);
  assert.match(src, /const soort = briefKlein && briefKlein\.stil && !vraag \? 'archief' : meldSoort\(/);
  assert.match(src, /appBriefingVroegRij\(vrDag, tekst\)/, 'de rij briefing_vroeg krijgt de volle tekst');
  assert.match(src, /b\.tekst = delen\.length === 1 \? appMoetBericht\(appBriefingTekst\(x\)\)/);
  assert.match(src, /const ruw = appBriefingTekst\(x\)\.split/);
  assert.ok(src.indexOf('BRIEFING_KLEIN_UIT') < src.indexOf('async function berichtNieuw('));
});
