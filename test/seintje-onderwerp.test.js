'use strict';
// wv4740 (systeemreview 8-12, keuze 4 = bouwlijst K4): seintje-onderwerp.js — het onderwerp op het vergrendelscherm komt uit een vast
// sjabloon per bron of een expliciet veld dat de strenge schoonmaak doorstaat; nooit een naam van een derde of een bedrag.
// Alle namen en bedragen hieronder zijn verzonnen.
const test = require('node:test');
const assert = require('node:assert');
const O = require('../seintje-onderwerp.js');
const src = require(require('path').join(__dirname, 'server-bron.js')).plat();

const NAMEN = (function () {
  const volledig = new Set(['jan pietersen', 'pietje puk', 'kees de vries', 'sevilla jansma']);
  for (let i = 0; i < 120; i++) volledig.add('proef' + i + ' persoon' + i);
  const los = new Set();
  volledig.forEach((n) => n.split(' ').forEach((w) => { if (w.length >= 3 && w !== 'van' && w !== 'der') los.add(w); }));
  return { volledig, los, contacten: volledig.size };
})();
const ow = (bron, tekst, veld) => O.onderwerp({ bron, tekst, onderwerp: veld }, NAMEN);

test('sjablonen: vaste kopregels per bron, zonder naam of bedrag', function () {
  assert.strictEqual(ow('heartbeat', '**💓 Heartbeat**\n\nRest').tekst, 'Heartbeat');
  assert.strictEqual(ow('briefing', '🔊 Ochtendbriefing kort 9 december').tekst, 'Ochtendbriefing kort 9 december');
  assert.strictEqual(ow('briefing', '**🌅 Ochtendbericht, aanvulling**').tekst, 'Ochtendbericht, aanvulling');
  assert.strictEqual(ow('agenda', 'Bevestig in je agenda:\nGesprek Sevilla Jansma om 14:00').tekst, 'Bevestig in je agenda');
  assert.strictEqual(ow('agenda', 'In je hoofdagenda gezet: vrijdag 4 december 2026, 20:00-21:00, "Filmavond bij Pietje Puk"').tekst, 'In je agenda: vrijdag 4 december');
  assert.strictEqual(ow('agenda', 'Socev-agenda: afspraak geplaatst').tekst, 'Agenda: afspraak geplaatst');
  assert.strictEqual(ow('pakjes', '📦 Pakje van Pietje Puk is bezorgd.').tekst, 'Pakje is bezorgd');
  assert.strictEqual(ow('pakjes', '📦 Pakje van bitiba service komt vandaag tussen 10:00 en 18:00.').tekst, 'Pakje komt vandaag');
  assert.strictEqual(ow('aankomst', '**📍 Op Tolgaarde — woensdag 9 december**').tekst, 'Op Tolgaarde — woensdag 9 december');
  assert.strictEqual(ow('nieuwsbrief', 'Nieuwsbrieven 28-11 t/m 5-12: 31 gelezen, 8 punten voor jou.').tekst, 'Nieuwsbrieven 28-11 t/m 5-12');
  assert.strictEqual(ow('weer-avond', 'Weer morgenvroeg (5–8 uur, je heenweg): KNMI code geel voor mist tot 10:00.').tekst, 'Weer morgenvroeg: code geel');
  assert.strictEqual(ow('vastgoed', 'Vastgoed: 4 dingen veranderd sinds vorige week').tekst, 'Vastgoed: 4 wijzigingen');
  assert.strictEqual(ow('stiltewachter-david', 'Aanvoer stil').tekst, 'Aanvoer stil');
});

test('geen sjabloon = groepswoord: vrije tekst komt nooit op het scherm (Codex MOET 1/2)', function () {
  const v = ow('socev-spreekt', 'Gesprek met jan over 25,- staat klaar.');
  assert.deepStrictEqual([v.tekst, v.groep], ['Socev', true]);
  assert.strictEqual(ow('socev-spreekt', 'Bij Amazon vond ik vier aankopen, samen € 190,29.').tekst, 'Socev');
  assert.strictEqual(ow('pakjes', 'Iets heel anders over Pietje').tekst, 'Pakje');
  assert.strictEqual(ow('agenda', 'Gesprek Sevilla (schaal 6)').tekst, 'Agenda');
  assert.strictEqual(ow('onbekend-bron', 'Wat dan ook').tekst, 'Socev');
  assert.strictEqual(ow('heartbeat', '').tekst, 'Heartbeat');
  assert.strictEqual(ow('briefing', 'Ochtendbriefing van Jan Pietersen').tekst, 'Ochtendbericht');
});

test('expliciet onderwerp-veld: strenge schoonmaak (namen ook in kleine letters, bedragen, links); anders het sjabloon/groepswoord', function () {
  assert.strictEqual(ow('nieuwsbrief', 'x', 'gesprek met jan').tekst, 'Nieuwsbrieven');          // MOET 1: jan = naamdeel uit de contacten
  assert.strictEqual(ow('nieuwsbrief', 'x', 'kees de vries belde').tekst, 'Nieuwsbrieven');
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Kosten 25,-').tekst, 'Nieuwsbrieven');               // MOET 2
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Kosten £50').tekst, 'Nieuwsbrieven');                // MOET 2
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Kosten 12,50').tekst, 'Nieuwsbrieven');
  assert.strictEqual(ow('nieuwsbrief', 'x', '1.234 euro terug').tekst, 'Nieuwsbrieven');
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Bel 0612345678').tekst, 'Nieuwsbrieven');
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Zie www.voorbeeld.nl').tekst, 'Nieuwsbrieven');
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Overleg met Hendrika morgen').tekst, 'Nieuwsbrieven');   // onbekend hoofdletterwoord
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Tabula 0.18 staat klaar').tekst, 'Tabula 0.18 staat klaar');
  assert.strictEqual(ow('nieuwsbrief', 'x', 'Morgen om 14:00 overleg op Tolgaarde').tekst, 'Morgen om 14:00 overleg op Tolgaarde');
  // namenlijst onleesbaar (null) of te kort = fail-closed: veld telt niet
  assert.strictEqual(O.onderwerp({ bron: 'nieuwsbrief', onderwerp: 'Tabula staat klaar', tekst: 'x' }, null).tekst, 'Nieuwsbrieven');
  assert.strictEqual(O.onderwerp({ bron: 'nieuwsbrief', onderwerp: 'Tabula staat klaar', tekst: 'x' }, { volledig: new Set(), los: new Set(), contacten: 3 }).tekst, 'Nieuwsbrieven');
});

test('altijd ≤ 40 tekens, nooit een half woord', function () {
  for (const [b, t] of [['agenda', 'In je hoofdagenda gezet: woensdag 30 december 2026, 12:00-13:00'], ['briefing', 'Ochtendbriefing kort 30 november'],
    ['aankomst', 'Op Groenhouten — donderdag 30 december']]) {
    const v = ow(b, t);
    assert.ok(v.tekst.length <= 40, v.tekst);
  }
  assert.strictEqual(O.kap('een twee drie vier vijf zes zeven acht negen tien elf', 20), 'een twee drie vier…');
});

test('bundel: vraag eerst, anders het jongste, + (+N) binnen 40', function () {
  assert.strictEqual(O.bundel([{ ow: 'Heartbeat', t: '1' }, { ow: 'Bevestig in je agenda', soort: 'vraag', t: '0' }, { ow: 'Pakje is bezorgd', t: '2' }]), 'Bevestig in je agenda (+2)');
  assert.strictEqual(O.bundel([{ ow: 'Heartbeat', t: '1' }, { ow: 'Pakje is bezorgd', t: '2' }]), 'Pakje is bezorgd (+1)');
  assert.strictEqual(O.bundel([{ ow: 'Heartbeat', t: '1' }]), 'Heartbeat');
  assert.strictEqual(O.bundel([{ t: '1' }]), null);
  const lang = O.bundel([{ ow: 'Op Groenhouten — donderdag 30 december', t: '2' }, { ow: 'x', t: '1' }]);
  assert.ok(lang.length <= 40 && /\(\+1\)$/.test(lang), lang);
});

test('Later: niet bij storing/dringend of een gevoelige handeling; fout = niet', function () {
  const geen = () => null, ja = () => 'agenda', gooi = () => { throw new Error('x'); };
  assert.strictEqual(O.laterMag({ bron: 'pakjes', klasse: 'normaal', tekst: 'Pakje' }, geen), true);
  assert.strictEqual(O.laterMag({ bron: 'agenda', klasse: 'normaal', tekst: 'Bevestig' }, ja), false);
  assert.strictEqual(O.laterMag({ bron: 'pakjes', klasse: 'dringend', tekst: 'x' }, geen), false);
  assert.strictEqual(O.laterMag({ bron: 'stiltewachter-david', klasse: 'normaal', tekst: 'Aanvoer stil' }, geen), false);
  assert.strictEqual(O.laterMag({ bron: 'pakjes', klasse: 'normaal', tekst: 'x' }, gooi), false);
});

test('koppeling in de pod: alleen seintjes uit zichzelf, stand geeft onderwerp/later, Later-route met apparaatcookie', function () {
  // antwoord op Davids eigen vraag (appPushNaBeurt) geeft geen onderwerp mee
  const a = src.indexOf('function appPushNaBeurt('), nb = src.slice(a, src.indexOf('\n}\n', a) + 3);
  assert.ok(nb.length > 100 && !/onderwerp/.test(nb), 'appPushNaBeurt zonder onderwerp');
  assert.ok(/route === 'POST \/app\/seintje-later'\) return appSeintjeLater\(req, res, reg, d\)/.test(src));
  assert.ok(/if \(h\.onderwerpen\) uit\.onderwerpen = h\.onderwerpen;\s+if \(h\.later\) uit\.later = h\.later;/.test(src));
  assert.ok(/idx\[id\]\.ow = sow\.ow/.test(src) && /extra\.onderwerp = ow/.test(src));
  assert.ok(/const SEINTJE_ONDERWERP_UIT = '\/opt\/data\/seintje-onderwerp-uit'/.test(src));
});
