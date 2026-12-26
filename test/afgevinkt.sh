#!/usr/bin/env bash
# Toetst afgevinkt.js (wv4818): Davids Gedaan-vinkjes in de app (Voor jou, lijstje, ochtendbericht) voor nakijk.py, plus de aansluiting in
# server.js (route /smal/afgevinkt, uurgrens, Socev-sleutel mag, release-lijst). Alleen verzonnen data; geen databank, geen n8n.
# Gebruik: bash test/afgevinkt.sh
set -u
cd "$(dirname "$0")/.." || exit 1
if grep -nE "console\.|eval\(|writeFile|appendFile|unlink|child_process|fetch\(" afgevinkt.js; then echo "ROOD  afgevinkt.js logt, schrijft of praat met het net"; exit 1; fi
node - <<'JS'
const fs = require('fs');
let goed = 0, fouten = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra !== undefined && !ok ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }
const A = require('./afgevinkt.js');
function mk(o) {
  o = o || {};
  const roep = { voorJou: [], portie: [], briefing: [] };
  const m = A.maak({
    vandaag: () => o.vandaag || '2026-12-15',
    voorJou: async (s) => { roep.voorJou.push(s); if (o.vjFout) throw new Error('db'); return o.vj || []; },
    portie: async (s) => { roep.portie.push(s); if (o.pFout) throw new Error('n8n'); return o.p || []; },
    briefing: (d) => { roep.briefing.push(d); if (o.bFout) throw new Error('bp'); return o.b || []; }
  });
  return { m, roep };
}
(async () => {
  // 1. het geval van 15-12: Voor jou-kaart Gedaan 14-12 19:02 (Amsterdam) = 18:02Z
  {
    const { m, roep } = mk({ vj: [{ titel: 'GHAWA-nieuwsbrief december versturen (Mailchimp) — vandaag', gesloten_op: '2026-12-14 18:02:17.35+00' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('1 Voor jou Gedaan komt terug met dag 14-12', r.ok && r.vinkjes.length === 1 && r.vinkjes[0].waar === 'voor-jou' && r.vinkjes[0].op === '2026-12-14' && /Mailchimp/.test(r.vinkjes[0].taak) && r.blind.length === 0, r);
    toets('1 sinds gaat door naar de bronnen (lijstje 14 dagen ruimer)', roep.voorJou[0] === '2026-12-14' && roep.portie[0] === '2026-11-30' && roep.briefing[0] === 1, roep);
  }
  // wv4949: uitstel op een wachterkaart is geen Gedaan; een echte Gedaan of "Is gedaan" wel; alle rust-knoppen van de catalogus vallen eronder
  {
    const g = '2026-12-14T10:00:00Z';
    const { m } = mk({ vj: [{ titel: 'Uitgesteld', gesloten_op: g, bewijs: 'app 14-12: David tikte "Ik doe het deze week"' }, { titel: 'Rust', gesloten_op: g, bewijs: 'app 14-12: David tikte "Laat rusten tot 16-12"' },
      { titel: 'Echt', gesloten_op: g, bewijs: 'app 14-12 11:00: David tikte Gedaan' }, { titel: 'Wachter klaar', gesloten_op: g, bewijs: 'app 14-12: David tikte "Is gedaan"' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('1b uitstel telt niet als vinkje', JSON.stringify(r.vinkjes.map((x) => x.taak).sort()) === JSON.stringify(['Echt', 'Wachter klaar']), r);
    const W = require('./wachter-kaarten.js');
    const alle = [].concat(...Object.values(W.CATALOGUS).map((c) => Object.values(c)));
    toets('1b elke rust-knop van de wachters is uitstel, elke andere niet', alle.length > 8 && alle.every((k) => A.UITSTEL_RE.test('David tikte "' + k[0]) === (k[1] === 'rust')), alle.filter((k) => A.UITSTEL_RE.test('David tikte "' + k[0]) !== (k[1] === 'rust')));
  }
  // wv5186 (26-12): "Niet meer nodig" op de briefingvraag telt ook, met de volle vraag; laten vallen op het lijstje ook; elk met eigen waar
  {
    const g = '2026-12-14T07:14:58Z';
    const { m } = mk({ vj: [{ titel: 'Zal ik het proefvel 4 keer in kleur op A4 printen op de…?', vraag: 'Zal ik het proefvel 4 keer in kleur op A4 printen op de praktijkprinter?', status: 'vervallen', bewijs: 'app 14-12 08:14: David tikte Niet meer nodig', gesloten_op: g }],
      p: [{ keuze: 'laten_vallen', titel: 'Laat maar', getikt_op: g, datum: '2026-12-14' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('1c Niet meer nodig en laten vallen komen terug', JSON.stringify(r.vinkjes.map((x) => x.waar + ':' + x.taak).sort()) === JSON.stringify(['lijstje-laten-vallen:Laat maar', 'voor-jou-niet-nodig:Zal ik het proefvel 4 keer in kleur op A4 printen op de praktijkprinter?']), r);
  }
  // 2. Nederlandse dag: 23:30Z op 13-12 is 14-12 00:30 in Amsterdam
  {
    const { m } = mk({ vj: [{ titel: 'Laat', gesloten_op: '2026-12-13T23:30:00Z' }, { titel: 'Te vroeg', gesloten_op: '2026-12-13T12:00:00Z' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('2 dag in Nederlandse tijd; vóór sinds valt weg', r.vinkjes.length === 1 && r.vinkjes[0].taak === 'Laat' && r.vinkjes[0].op === '2026-12-14', r);
  }
  // 3. lijstje: alleen keuze gedaan; titel of regel; getikt_op of datum
  {
    const { m } = mk({ p: [{ keuze: 'gedaan', titel: 'Bril ophalen', getikt_op: '2026-12-14T06:19:21Z', datum: '2026-12-14' },
      { keuze: 'later', titel: 'Niet gedaan', getikt_op: '2026-12-14T18:02:00Z', datum: '2026-12-14' },
      { keuze: 'gedaan', regel: 'Zonder titel', datum: '2026-12-13' }] });
    const r = await m.haal({ sinds: '2026-12-10' });
    const taken = r.vinkjes.map((v) => v.waar + ':' + v.taak + ':' + v.op).sort();
    toets('3 lijstje: alleen Gedaan, titel of regel', JSON.stringify(taken) === JSON.stringify(['lijstje:Bril ophalen:2026-12-14', 'lijstje:Zonder titel:2026-12-13']), taken);
  }
  // 3b. Codex MOET 1: oudere lijstregel die later is afgevinkt telt (getikt_op), een oude tik op een oude lijst niet
  {
    const { m } = mk({ p: [{ keuze: 'gedaan', titel: 'Laat afgevinkt', getikt_op: '2026-12-14T08:00:00Z', datum: '2026-12-08' },
      { keuze: 'gedaan', titel: 'Toen al afgevinkt', getikt_op: '2026-12-08T08:00:00Z', datum: '2026-12-08' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('3b lijstje: afvinkmoment telt, niet de lijstdag', r.vinkjes.length === 1 && r.vinkjes[0].taak === 'Laat afgevinkt' && r.vinkjes[0].op === '2026-12-14', r);
  }
  // 4. ochtendbericht: gedaan en klopt_niet, met hun eigen waar
  {
    const { m } = mk({ b: [{ dag: '2026-12-14', stand: 'gedaan', tekst: 'Punt A' }, { dag: '2026-12-14', stand: 'klopt_niet', tekst: 'Punt B' }, { dag: '2026-12-14', stand: 'later', tekst: 'Punt C' }] });
    const r = await m.haal({ sinds: '2026-12-13' });
    const w = r.vinkjes.map((v) => v.waar + ':' + v.taak).sort();
    toets('4 ochtendbericht: Gedaan en Klopt niet, Later niet', JSON.stringify(w) === JSON.stringify(['ochtendbericht-klopt-niet:Punt B', 'ochtendbericht:Punt A']), w);
  }
  // 5. een bron die faalt = blind, de rest gaat door
  {
    const { m } = mk({ vjFout: true, p: [{ keuze: 'gedaan', titel: 'X', getikt_op: '2026-12-15T07:00:00Z' }], bFout: true });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('5 fout = blind per bron, ok blijft true', r.ok && JSON.stringify(r.blind) === JSON.stringify(['voor-jou', 'ochtendbericht']) && r.vinkjes.length === 1, r);
  }
  {
    const { m } = mk({ vj: { niet: 'een lijst' } });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('5 geen lijst = blind', r.blind.includes('voor-jou'), r);
  }
  // 6. sinds: ongeldig = 14 dagen terug; te oud = 30 dagen; toekomst = vandaag
  {
    const a = await mk().m.haal({ sinds: 'gisteren' }), b = await mk().m.haal({ sinds: '2026-01-01' }), c = await mk().m.haal({ sinds: '2027-01-01' }), d = await mk().m.haal({ sinds: '2026-02-30' });
    toets('6 sinds ongeldig → 14 d, te oud → 30 d, toekomst → vandaag', a.sinds === '2026-12-01' && b.sinds === '2026-11-15' && c.sinds === '2026-12-15' && d.sinds === '2026-12-01', [a.sinds, b.sinds, c.sinds, d.sinds]);
    const { m, roep } = mk(); await m.haal({ sinds: '2026-11-01' });
    toets('6 briefing hooguit 14 dagen', roep.briefing[0] === 14, roep.briefing);
  }
  // 7. lege of rare rijen breken niets; lange titel wordt ingekort
  {
    const { m } = mk({ vj: [null, { titel: '' , gesloten_op: '2026-12-14T10:00:00Z' }, { titel: 'x'.repeat(900), gesloten_op: '2026-12-14T10:00:00Z' }, { titel: 'geen datum' }] });
    const r = await m.haal({ sinds: '2026-12-14' });
    toets('7 lege rijen weg, titel ≤ 300', r.vinkjes.length === 1 && r.vinkjes[0].taak.length === 300, r.vinkjes.map((v) => v.taak.length));
  }
  // 8. aansluiting in server.js en de release
  {
    const sv = fs.readFileSync('server.js', 'utf8'), sm = fs.readFileSync('server-delen/smal-state-smal-sync.js', 'utf8'), us = fs.readFileSync('uitrol.sh', 'utf8');
    toets('8 route /smal/afgevinkt in het smal-deel', /if \(actie === 'afgevinkt'\) return S\.afgevinktSmal\(d\);/.test(sm));
    toets('8 uurgrens afgevinkt in SMAL_GRENS', /const SMAL_GRENS = \{[^\n]*\bafgevinkt: \d+/.test(sv));
    const pas = /const SMAL_ALLEEN_PAS = new Set\(\[([^\]]*)\]\)/.exec(sv);
    toets('8 niet alleen-beurtpas (nakijk.py draait met de Socev-sleutel)', pas && !/'afgevinkt'/.test(pas[1]));
    toets('8 getter afgevinktSmal in het S-object', /get afgevinktSmal\(\) \{ return afgevinktSmal; \}/.test(sv));
    toets('8 voor_jou alleen gedaan of Niet meer nodig, door david', /\(status = 'gedaan' or \(status = 'vervallen' and bewijs like '%Niet meer nodig%'\)\) and gesloten_door = 'david'/.test(sv));
    toets('8 lijstje: gedaan en laten_vallen', /await van\('gedaan'\)\)\.concat\(await van\('laten_vallen'\)\)/.test(sv));
    toets('8 release: afgevinkt.js optioneel', /RELEASE_OPTIONEEL="[^"]*\bafgevinkt\.js\b/.test(us));
  }
  console.log('\n' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})();
JS
