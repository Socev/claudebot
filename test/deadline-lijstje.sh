#!/usr/bin/env bash
# wv3707 (nr 371 = 3C71, David Ja 21-11 13:09): deadlines in het actielijstje. Toetst deadline-lijstje.js op een verzonnen register:
#   1. rijp: alleen [jij], seinmoment bereikt (datum − Signaleer), hooguit 14 dagen voorbij; notitie-titel → vetgedrukte titel
#   2. getoond / later: merkteken vooraan in Wat, vervangen en niet gestapeld, idempotent
#   3. gedaan / hoeft niet: hele regel naar ## Afgehandeld › eigen tabel; telling voor = na; lijkende regel blijft staan
#   4. zoeken: op sleutel (met datum + titel als controle), anders alleen bij precies één treffer op datum + titel
#   5. teDoen: ↩️-rust (150 s), getoond alleen op de dag zelf, een verwerkte tik maar één keer
#  10. wv4774: schoolagenda-feit alleen de dag ervoor en de dag zelf rijp
#   6. met de echte lezer (kalender_deadlines.py --droog, als aanwezig): sleutels van de andere regels blijven gelijk
# Gebruik: bash test/deadline-lijstje.sh
set -u
cd "$(dirname "$0")/.." || exit 1
TMPV=$(mktemp -d); trap 'rm -rf "$TMPV"' EXIT
mkdir -p "$TMPV/00_Systeem"
TMPV="$TMPV" node - <<'JS'
const fs = require('fs'), path = require('path'), cp = require('child_process');
const DL = require('./deadline-lijstje.js');
let fout = 0;
const toets = (naam, ok, extra) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); if (!ok) fout++; };
const REG = [
  '---', 'type: register', '---', '', '# Deadlines — proef', '', '## Actueel', '',
  '| Datum | Entiteit | Wat | Actie | Signaleer | Bron |', '|---|---|---|---|---|---|',
  '| 2030-03-10 | Proefpraktijk | **Proefdeadline kwartaalopgave indienen** (verzonnen) | [jij] David: opgave invullen in het portaal | 7 | [[10_Zakelijk/Proef\\|proef]] |',
  '| 2030-03-20 | Proefpraktijk | **Proefdeadline kwartaalopgave indienen** (tweede, verzonnen) | [jij] David: idem | 7 | [[10_Zakelijk/Proef]] |',
  '| 2030-03-09 | Systeem | **Proef systeemklus** | [Socev] Machinekamer: iets | 7 | - |',
  '| 2030-03-12 | Privé | **NIET GESEIND 1-3 (heartbeat): notitie.** **Proefzwemles opgeven voor de cursus** | [jij] David: aanmelden | 3 | - |',
  '| 2030-02-01 | Proefpraktijk | **Heel oude proefdeadline** | [jij] David: iets | 7 | - |',
  '| 2030-04-30 | Proefpraktijk | **Verre proefdeadline** | [jij] David: later | 7 | - |',
  '', '## Kandidaten (datum nog te achterhalen)', '', '- niets', '', '## Afgehandeld', '',
  '| Datum | Wat | Status |', '|---|---|---|', '| 2029-01-01 | oud | AFGEHANDELD |', '',
  '## Meetlog', '', '- M01: proef', '',
].join('\n');
const PY = process.env.DL_KALENDER_PY || '/opt/data/scripts/huidig/packages/sb2/src/socev_sb2/kalender_deadlines.py';
const metPy = fs.existsSync(PY);
const pad = path.join(process.env.TMPV, '00_Systeem', 'Deadlines.md');
const droog = (tekst) => {
  if (metPy) { fs.writeFileSync(pad, tekst); return JSON.parse(cp.execFileSync('python3', ['-I', PY, '--droog', '--vault', process.env.TMPV]).toString()).items; }
  // Zonder de echte lezer: eenvoudige nep (sleutel op titel), alleen voor de structuurtoetsen
  return tekst.split('\n').map((r, i) => ({ r, i })).filter((x) => /^\| \d{4}-/.test(x.r) && tekst.split('\n').slice(0, x.i).some((y) => y === '## Actueel') && !tekst.split('\n').slice(0, x.i).some((y) => y === '## Kandidaten (datum nog te achterhalen)'))
    .map((x) => { const c = DL.cellen(x.r); const t = (/\*\*(.+?)\*\*/.exec(c[2]) || [])[1] || c[2];
      return { titel: t, datum: c[0], omschrijving: 'Actie: ' + c[3].replace(/^\[(jij|Socev|ter info)\]\s*/, ''), bron: { regel: x.i + 1, etiket: /^\[Socev\]/.test(c[3]) ? 'socev' : 'jij', entiteit: c[1], signaleer: +c[4] },
        sleutel: 'dl:' + require('crypto').createHash('sha256').update(c[1] + '|' + t + '|' + c[0]).digest('hex').slice(0, 40) }; });
};
console.log(metPy ? 'met de echte lezer ' + PY : 'ZONDER echte lezer (nep-droog)');
let items = droog(REG);
const sl = (deel) => (items.find((i) => i.titel.indexOf(deel) >= 0 || (i.titel + '').length === 0) || {}).sleutel;

// 1. rijp op 2030-03-05: seinmoment 10-3 (7) = 3-3 bereikt; 20-3 (7) = 13-3 nog niet; Socev nooit; 12-3 (3) = 9-3 nog niet; 1-2 te oud
let r = DL.rijp(items, REG, '2030-03-05');
toets('1a rijp op 5-3: alleen de eerste [jij]-proefdeadline', r.length === 1 && r[0].datum === '2030-03-10', r);
r = DL.rijp(items, REG, '2030-03-10');
toets('1b rijp op 10-3: 10-3 en 12-3 (seinmoment 9-3), niet 20-3, niet Socev, niet 1-2 (te oud)', r.map((x) => x.datum).join(',') === '2030-03-10,2030-03-12', r.map((x) => x.datum));
const zwem = r.find((x) => x.datum === '2030-03-12');
toets('1c notitie-titel ("NIET GESEIND …") → de vetgedrukte titel', zwem && zwem.titel === 'Proefzwemles opgeven voor de cursus', zwem && zwem.titel);
toets('1d actie zonder etiket mee', r[0].actie === 'David: opgave invullen in het portaal', r[0].actie);
r = DL.rijp(items, REG, '2030-02-14');
toets('1e verlopen hooguit 14 dagen: 1-2 op 14-2 nog wel, op 16-2 niet', r.some((x) => x.datum === '2030-02-01') && !DL.rijp(items, REG, '2030-02-16').some((x) => x.datum === '2030-02-01'));

// wv3711: vol = ook de ruwe cellen Actie en Bron (werklast achteraan, voorbij 300 tekens); zonder vol blijft de uitvoer gelijk
{
  const lang = REG.replace('[jij] David: opgave invullen in het portaal', '[jij] David: opgave invullen in het portaal ' + 'x'.repeat(320) + ' ⏱ ± 1 u');
  const v = DL.rijp(droog(lang), lang, '2030-03-05', true).find((x) => x.datum === '2030-03-10');
  const z = DL.rijp(droog(lang), lang, '2030-03-05').find((x) => x.datum === '2030-03-10');
  toets('1f vol: actie_cel met de werklast achteraan, bron_cel met de link', v && /⏱ ± 1 u$/.test(v.actie_cel) && /^\[\[10_Zakelijk\/Proef/.test(v.bron_cel) && v.actie.length <= 2000, v);
  toets('1g zonder vol: geen extra velden (Voorwerk-uitvoer gelijk)', z && !('actie_cel' in z) && !('bron_cel' in z), z);
}
const eerste = DL.rijp(items, REG, '2030-03-05')[0];
const t0 = { sleutel: eerste.sleutel, datum: eerste.datum, titel: eerste.titel, vandaag: '2030-03-05' };
// 10. wv4774: agendafeit (Bron "Parro-schoolagenda …") is alleen de dag ervoor en de dag zelf rijp; een verzoek uit een Parro-bericht niet
{
  const reg = REG.replace('| 2030-04-30 |', [
    '| 2030-03-17 | Privé / Proefschool | **Proeffeest op school — wo 17 maart** (verzonnen) | [jij] David: de avond vrijhouden | 7 | Parro-schoolagenda · [[20_Prive/Proef\\|proef]] |',
    '| 2030-03-17 | Privé / Proefschool | **Proefbord en -beker mee — wo 17 maart** (verzonnen) | [jij] David: tas klaarzetten | 7 | Parro, proefleerkracht 1-3-2030 · [[20_Prive/Proef]] |',
    '| 2030-04-30 |'].join('\n'));
  const it = droog(reg), dat = (v) => DL.rijp(it, reg, v).filter((x) => x.datum === '2030-03-17').map((x) => (x.agendafeit ? 'feit' : 'klus')).sort().join(',');
  toets('10a op 10-3 (seinmoment 7): alleen het verzoek, niet het schoolagendafeit', dat('2030-03-10') === 'klus', dat('2030-03-10'));
  toets('10b op 16-3 (dag ervoor): ook het agendafeit, met agendafeit: true', dat('2030-03-16') === 'feit,klus', dat('2030-03-16'));
  toets('10c op 17-3 (de dag zelf): beide', dat('2030-03-17') === 'feit,klus', dat('2030-03-17'));
  toets('10d op 18-3 (erna): het feit niet meer, het verzoek wel (verlopen, 14 dagen)', dat('2030-03-18') === 'klus', dat('2030-03-18'));
  const f = DL.rijp(it, reg, '2030-03-16').find((x) => x.agendafeit);
  toets('10e signaleer van het feit = 1', f && f.signaleer === 1, f);
  toets('10f gewone regels houden hun uitvoer (geen agendafeit-veld)', DL.rijp(items, REG, '2030-03-10').every((x) => !('agendafeit' in x)));
}

// 2. getoond
let u = DL.pasToe(REG, items, Object.assign({}, t0, { keuze: 'getoond', tijd: '07:05' }));
toets('2a getoond: merkteken vooraan in Wat', u.tekst && u.tekst.indexOf('| 2030-03-10 | Proefpraktijk | **GESEIND 5-3 07:05 (in je actielijstje).** **Proefdeadline kwartaalopgave indienen** (verzonnen) |') >= 0, u);
const na1 = u.tekst;
toets('2b alleen die ene regel anders', na1.split('\n').filter((x, i) => x !== REG.split('\n')[i]).length === 1 && na1.split('\n').length === REG.split('\n').length);
items = droog(na1);
toets('2c sleutel blijft gelijk na het merkteken', items.some((i) => i.sleutel === eerste.sleutel), items.map((i) => i.titel));
u = DL.pasToe(na1, items, Object.assign({}, t0, { keuze: 'getoond', tijd: '07:05', vandaag: '2030-03-06' }));
toets('2d getoond nog eens = niets (al gemerkt, niet gestapeld)', u.niets === 'al gemerkt', u);
u = DL.pasToe(na1, items, Object.assign({}, t0, { keuze: 'later', later_tot: '2030-03-08', vandaag: '2030-03-05' }));
toets('2e later: vervangt het merkteken', u.tekst && u.tekst.indexOf('| **GESEIND 5-3 (in je actielijstje; verzet naar 8-3-2030).** **Proefdeadline kwartaalopgave') >= 0 && (u.tekst.match(/in je actielijstje/g) || []).length === 1, u);
const na2 = u.tekst; items = droog(na2);
u = DL.pasToe(na2, items, Object.assign({}, t0, { keuze: 'later', later_tot: '2030-03-08', vandaag: '2030-03-05' }));
toets('2f later nog eens = niets (al zo)', u.niets === 'al zo', u);
u = DL.pasToe(na2, items, Object.assign({}, t0, { keuze: 'getoond', vandaag: '2030-03-08', tijd: '07:05' }));
toets('2g getoond overschrijft een verzet-merkteken niet', u.niets === 'al gemerkt', u);

// 3. gedaan
const telRijen = (t) => (t.match(/^\| \d{4}-\d{2}-\d{2} \|/mg) || []).length;
u = DL.pasToe(na2, items, Object.assign({}, t0, { keuze: 'gedaan', vandaag: '2030-03-06' }));
const na3 = u.tekst || '';
const act = na3.slice(na3.indexOf('## Actueel'), na3.indexOf('## Kandidaten'));
const afg = na3.slice(na3.indexOf('## Afgehandeld'), na3.indexOf('## Meetlog'));
toets('3a gedaan: regel weg uit Actueel', act.indexOf('Proefdeadline kwartaalopgave indienen** (verzonnen)') < 0, act);
toets('3b gedaan: regel in Afgehandeld › eigen tabel, AFGEHANDELD vooraan, eigen merkteken eraf', afg.indexOf(DL.AF_KOP + '\n\n| Datum | Entiteit | Wat | Actie | Signaleer | Bron |\n|---|---|---|---|---|---|\n| 2030-03-10 | Proefpraktijk | **AFGEHANDELD 6-3-2030 (Gedaan in je actielijstje).** **Proefdeadline') >= 0, afg);
toets('3c telling voor = na (niets gewist)', telRijen(na3) === telRijen(REG), [telRijen(na3), telRijen(REG)]);
toets('3d lijkende regel (zelfde titel, 20-3) blijft open', act.indexOf('| 2030-03-20 | Proefpraktijk | **Proefdeadline kwartaalopgave indienen** (tweede') >= 0);
toets('3e Meetlog en Kandidaten ongemoeid', na3.indexOf('## Meetlog\n\n- M01: proef') >= 0 && na3.indexOf('## Kandidaten (datum nog te achterhalen)\n\n- niets') >= 0);
items = droog(na3);
toets('3f lezer ziet hem niet meer; andere sleutels gelijk', !items.some((i) => i.sleutel === eerste.sleutel) && items.length === droog(REG).length - 1);
u = DL.pasToe(na3, items, Object.assign({}, t0, { keuze: 'gedaan', vandaag: '2030-03-06' }));
toets('3g gedaan nog eens = al afgehandeld', u.niets === 'al afgehandeld', u);
// tweede gedaan (hoeft niet) komt in dezelfde tabel
const z = DL.rijp(items, na3, '2030-03-10').find((x) => x.datum === '2030-03-12');
u = DL.pasToe(na3, items, { sleutel: z.sleutel, datum: z.datum, titel: z.titel, keuze: 'laten_vallen', vandaag: '2030-03-10' });
const na4 = u.tekst || '';
toets('3h hoeft niet: VERVALLEN, onder dezelfde kop, direct na de eerste', na4.split(DL.AF_KOP).length === 2 && /\| 2030-03-10 \| Proefpraktijk \| \*\*AFGEHANDELD[^\n]*\n\| 2030-03-12 \| Privé \| \*\*VERVALLEN 10-3-2030 \(Hoeft niet, in je actielijstje\)\.\*\* \*\*NIET GESEIND/.test(na4), na4.slice(na4.indexOf(DL.AF_KOP)));
toets('3i telling voor = na', telRijen(na4) === telRijen(REG));

// 4. zoeken
const tw = items.find((i) => i.datum === '2030-03-20');
u = DL.pasToe(na3, items, { sleutel: 'dl:' + '0'.repeat(40), datum: '2030-03-20', titel: 'Proefdeadline kwartaalopgave indienen', keuze: 'getoond', vandaag: '2030-03-13', tijd: '07:05' });
toets('4a onbekende sleutel, één treffer op datum + titel → die regel', u.tekst && u.regel === tw.bron.regel, u);
const dubbel = na3.replace('| 2030-03-20 | Proefpraktijk |', '| 2030-03-20 | Proefpraktijk | **Proefdeadline kwartaalopgave indienen** (derde) | [jij] x | 7 | - |\n| 2030-03-20 | Proefpraktijk |');
toets('4b0 toetsdata: twee nette regels op 20-3', (dubbel.match(/^\| 2030-03-20 \| Proefpraktijk \| \*\*Proefdeadline kwartaalopgave indienen\*\*/mg) || []).length === 2);
// Codex MOET 1: titel alleen in de cel Actie van een andere regel telt niet
const inActie = na3.replace('| 2030-03-20 | Proefpraktijk | **Proefdeadline kwartaalopgave indienen** (tweede, verzonnen) | [jij] David: idem |', '| 2030-03-20 | Proefpraktijk | **Iets heel anders** | [jij] David: zie Proefdeadline kwartaalopgave indienen |');
u = DL.pasToe(inActie, [], { sleutel: 'dl:' + '0'.repeat(40), datum: '2030-03-20', titel: 'Proefdeadline kwartaalopgave indienen', keuze: 'gedaan', vandaag: '2030-03-13' });
toets('4e titel alleen in Actie van een andere regel → niets', u.niets === 'regel niet gevonden', u);
u = DL.pasToe(dubbel, [], { sleutel: 'dl:' + '0'.repeat(40), datum: '2030-03-20', titel: 'Proefdeadline kwartaalopgave indienen', keuze: 'gedaan', vandaag: '2030-03-13' });
toets('4b twee treffers → niets schrijven', u.niets === 'regel niet gevonden', u);
u = DL.pasToe(na3, items, { sleutel: tw.sleutel, datum: '2030-03-21', titel: tw.titel, keuze: 'gedaan', vandaag: '2030-03-13' });
toets('4c sleutel klopt maar datum niet → niets', u.niets === 'regel niet gevonden', u);
u = DL.pasToe(na3, items, { sleutel: tw.sleutel, datum: tw.datum, titel: 'Een heel andere klus met andere tekst', keuze: 'gedaan', vandaag: '2030-03-13' });
toets('4d sleutel klopt maar titel niet → niets', u.niets === 'regel niet gevonden', u);

// 5. teDoen
const nu = Date.parse('2030-03-05T09:00:00Z');
const rij = (o) => Object.assign({ bron: 'deadline', sleutel: eerste.sleutel, datum: '2030-03-05', hard: '2030-03-10', titel: 'Proefdeadline kwartaalopgave', nonce: 'a'.repeat(32) }, o);
let td = DL.teDoen([rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(nu - 60000).toISOString() })], nu, new Set(), '2030-03-05');
toets('5a tik van 1 min geleden: nog niet (↩️ kan nog)', td.length === 0, td);
td = DL.teDoen([rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(nu - 200000).toISOString() })], nu, new Set(), '2030-03-05');
toets('5b tik van 200 s geleden: gedaan, met datum en titel uit de rij', td.length === 1 && td[0].keuze === 'gedaan' && td[0].datum === '2030-03-10', td);
toets('5c verwerkt merk telt niet nog eens', DL.teDoen([rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(nu - 200000).toISOString() })], nu, new Set([td[0].merk]), '2030-03-05').length === 0);
toets('5d getoond: alleen open + verzonden + van vandaag', DL.teDoen([rij({ status: 'open', keuze: '', verzonden_op: 'x' })], nu, new Set(), '2030-03-05').length === 1
  && DL.teDoen([rij({ status: 'open', keuze: '', verzonden_op: 'x', datum: '2030-03-04' })], nu, new Set(), '2030-03-05').length === 0
  && DL.teDoen([rij({ status: 'klaar', keuze: '' })], nu, new Set(), '2030-03-05').length === 0);
// wv3710 (3C121): een kaartje in de weekstapel zonder tik is niet getoond; mét tik verwerkt de pod hem gewoon
toets('5e weekstapel: zonder tik geen GESEIND, met tik wel verwerkt', DL.teDoen([rij({ status: 'open', keuze: '', verzonden_op: 'x', week: true })], nu, new Set(), '2030-03-05').length === 0
  && DL.teDoen([rij({ status: 'afgehandeld', keuze: 'laten_vallen', week: true, getikt_op: new Date(nu - 200000).toISOString() })], nu, new Set(), '2030-03-05').length === 1);
// wv3708: tijdstip = verzonden_op (NL-tijd); onleesbaar = 07:05
toets('5f getoond: tijd uit verzonden_op (zaterdag 08:30), onleesbaar = 07:05', DL.teDoen([rij({ status: 'open', keuze: '', verzonden_op: '2030-03-05T07:30:12Z' })], nu, new Set(), '2030-03-05')[0].tijd === '08:30'
  && DL.teDoen([rij({ status: 'open', keuze: '', verzonden_op: 'x' })], nu, new Set(), '2030-03-05')[0].tijd === '07:05');
toets('5e andere bron telt niet', DL.teDoen([rij({ bron: 'todoist', status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(nu - 200000).toISOString() })], nu, new Set(), '2030-03-05').length === 0);

// 7. wv4102 (2C88 b): verlopen() voor Calendar en sluiten met plek Calendar
{
  const it0 = droog(REG);
  let v = DL.verlopen(it0, REG, '2030-03-11');
  toets('7a verlopen op 11-3: 1-2, 9-3 (Socev) en 10-3; niet 12-3, 20-3, 30-4; oudste eerst', v.map((x) => x.datum).join(',') === '2030-02-01,2030-03-09,2030-03-10', v.map((x) => x.datum));
  toets('7b etiket en actie zonder etiketwoord', v[1].etiket === 'socev' && v[2].etiket === 'jij' && v[2].actie === 'David: opgave invullen in het portaal', v);
  toets('7c geen grens van 14 dagen (anders dan rijp)', DL.verlopen(it0, REG, '2030-06-01').length === 6);
  const vz = REG.replace('| **Heel oude proefdeadline** |', '| **GESEIND 1-2 (in je actielijstje; verzet naar 15-3-2030).** **Heel oude proefdeadline** |');
  const itv = droog(vz);
  toets('7d verzet naar een datum die nog komt = niet verlopen; daarna wel', !DL.verlopen(itv, vz, '2030-03-11').some((x) => x.datum === '2030-02-01')
    && DL.verlopen(itv, vz, '2030-03-16').some((x) => x.datum === '2030-02-01'));
  const t = v[2];
  let u7 = DL.pasToe(REG, it0, { sleutel: t.sleutel, datum: t.datum, titel: t.titel, keuze: 'gedaan', vandaag: '2030-03-11', plek: 'Calendar' });
  const n7 = u7.tekst || '';
  toets('7e gedaan in Calendar: eigen kop, AFGEHANDELD (Gedaan in Calendar), telling gelijk', n7.indexOf(DL.AF_KOP_CAL + '\n\n| Datum | Entiteit | Wat | Actie | Signaleer | Bron |\n|---|---|---|---|---|---|\n| 2030-03-10 | Proefpraktijk | **AFGEHANDELD 11-3-2030 (Gedaan in Calendar).** **Proefdeadline') >= 0
    && telRijen(n7) === telRijen(REG), n7.slice(n7.indexOf('## Afgehandeld')));
  u7 = DL.pasToe(REG, it0, { sleutel: v[0].sleutel, datum: v[0].datum, titel: v[0].titel, keuze: 'laten_vallen', vandaag: '2030-03-11', plek: 'Calendar' });
  toets('7f hoeft niet in Calendar: VERVALLEN (Hoeft niet, in Calendar)', /\*\*VERVALLEN 11-3-2030 \(Hoeft niet, in Calendar\)\.\*\* \*\*Heel oude/.test(u7.tekst || ''), u7);
  u7 = DL.pasToe(REG, it0, { sleutel: t.sleutel, datum: t.datum, titel: t.titel, keuze: 'later', later_tot: '2030-04-01', vandaag: '2030-03-11', plek: 'Calendar' });
  toets('7g Calendar kent geen later/getoond (opschuiven loopt via Socev)', u7.niets === 'onbekende keuze', u7);
}

// 8. wv4717 (systeemreview B6): sluitVerlopen — > 14 dagen over datum naar Afgehandeld, niets wissen
{
  const tel = (t) => t.split('\n').filter((r) => /^\| \d{4}-\d{2}-\d{2} \|/.test(r)).length;
  const u = DL.sluitVerlopen(REG, '2030-02-16');
  toets('8a 1-2 op 16-2 (15 dagen) → verplaatst; de rest blijft', u.verplaatst === 1 && u.tekst.indexOf('| 2030-03-10 |') > 0, u);
  toets('8b 1-2 op 15-2 (14 dagen) → blijft', DL.sluitVerlopen(REG, '2030-02-15').niets === 'niets verlopen');
  const reg = (u.tekst || '').split('\n'), kop = reg.indexOf(DL.AF_KOP_VERLOPEN), r = reg.find((x) => x.startsWith('| 2030-02-01 |')) || '';
  toets('8c eigen kop onder ## Afgehandeld, vóór ## Meetlog; merkteken vooraan in Wat; rest van de regel gelijk', kop > reg.indexOf('## Afgehandeld') && kop < reg.indexOf('## Meetlog') &&
    r.indexOf('| **VERLOPEN 16-2-2030 (vanzelf gesloten: 14 dagen na de datum; niet nagekeken of het gedaan is).** **Heel oude proefdeadline** | [jij] David: iets | 7 | - |') > 0 &&
    reg.indexOf(r) > kop, [kop, r]);
  toets('8d telling gelijk, tweede keer niets', tel(u.tekst) === tel(REG) && DL.sluitVerlopen(u.tekst, '2030-02-16').niets === 'niets verlopen');
  const vz = REG.replace('| **Heel oude proefdeadline**', '| **GESEIND 1-2 (in je actielijstje; verzet naar 10-2-2030).** **Heel oude proefdeadline**');
  toets('8e verzet naar 10-2: op 24-2 blijft hij, op 25-2 gaat hij', DL.sluitVerlopen(vz, '2030-02-24').niets === 'niets verlopen' && DL.sluitVerlopen(vz, '2030-02-25').verplaatst === 1);
  const u2 = DL.sluitVerlopen(u.tekst, '2030-05-20');
  const reg2 = u2.tekst.split('\n'), k2 = reg2.indexOf(DL.AF_KOP_VERLOPEN);
  toets('8f tweede ronde later: onder dezelfde kop erbij (één kop), Afgehandeld-regels van vroeger ongemoeid, Actueel leeg', u2.verplaatst === 5 &&
    reg2.filter((x) => x === DL.AF_KOP_VERLOPEN).length === 1 && reg2.indexOf('| 2029-01-01 | oud | AFGEHANDELD |') > 0 && tel(u2.tekst) === tel(REG) &&
    !reg2.slice(reg2.indexOf('## Actueel'), reg2.indexOf('## Kandidaten (datum nog te achterhalen)')).some((x) => /^\| \d{4}/.test(x)), [u2.verplaatst, k2]);
  toets('8g zonder ## Afgehandeld → niets', DL.sluitVerlopen(REG.replace('## Afgehandeld', '## Iets anders'), '2030-05-20').niets === 'geen sectie Afgehandeld');
  toets('8h regel zonder zes kolommen blijft', DL.sluitVerlopen(REG.replace('| 2030-02-01 | Proefpraktijk |', '| 2030-02-01 |'), '2030-02-16').niets === 'niets verlopen');
}

// 6. runner: gedaan via maak() op het nep-register (wijzig = in het geheugen)
(async () => {
  let pagina = REG; const logs = [];
  const runner = DL.maak({ droog: async () => ({ items: droog(pagina) }), lees: () => pagina, wijzig: (f) => { const n = f(pagina); if (n == null) return false; pagina = n; return true; },
    rijen: async () => [rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(Date.now() - 200000).toISOString() })], vandaag: () => '2030-03-05', log: (s) => logs.push(s) });
  const a = await runner.verwerk(); const b = await runner.verwerk();
  toets('6a runner: één keer geschreven, tweede ronde niets', a.gedaan === 1 && b.gedaan === 0 && pagina.indexOf('**AFGEHANDELD') > 0, [a, b, logs]);
  const lijst = await runner.deadlines();
  toets('6b deadlines() na Gedaan: niet meer rijp', !lijst.some((x) => x.sleutel === eerste.sleutel), lijst);
  // Codex ronde 2: pagina verandert tussen droog en schrijven → niets; passieve rol → niets
  let p2 = REG, n = 0;
  const r2 = DL.maak({ droog: async () => { const d = { items: droog(p2) }; p2 = p2 + '\n'; return d; }, lees: () => p2, wijzig: (f) => { const x = f(p2); if (x == null) return false; p2 = x; n++; return true; },
    rijen: async () => [rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(Date.now() - 200000).toISOString() })], vandaag: () => '2030-03-05', log: () => {} });
  const c = await r2.verwerk();
  toets('6c pagina veranderde tijdens het lezen → niets geschreven', n === 0 && c.gedaan === 0, c);
  let p3 = REG, rolOk = true; const r3 = DL.maak({ mag: () => rolOk, droog: async () => { rolOk = false; return { items: droog(p3) }; }, lees: () => p3, wijzig: (f) => { const x = f(p3); if (x == null) return false; p3 = x; return true; },
    rijen: async () => [rij({ status: 'afgehandeld', keuze: 'gedaan', getikt_op: new Date(Date.now() - 200000).toISOString() })], vandaag: () => '2030-03-05', log: () => {} });
  const d3 = await r3.verwerk();
  toets('6d rol wordt passief tijdens het lezen → niets geschreven', p3 === REG && d3.gedaan === 0, d3);
  // 9. wv4741 Nakijker: alleen deadlines met een medewerkerslink gaan erlangs; alleen vault gedaan + uitkomst tegen + houd_open false haalt
  //    er een uit het lijstje; fout of scheve uitvoer = ongewijzigd; vol (werkblok) nooit
  const D9 = '2030-03-14';
  const MW = '[[10_Zakelijk/Proef/Medewerkers/Proefnaam Achternaam - assistente\\|Proefnaam]]';
  const REG9 = REG.replace('| [[10_Zakelijk/Proef\\|proef]] |', '| ' + MW + ' |').replace(': idem | 7 | [[10_Zakelijk/Proef]] |', ': idem | 7 | ' + MW + ' |');
  const mk = (reg, nk, logs) => DL.maak({ droog: async () => ({ items: droog(reg) }), lees: () => reg, rijen: async () => [], vandaag: () => D9, log: (s) => logs.push(s), nakijk: nk });
  const kale = await DL.maak({ droog: async () => ({ items: droog(REG9) }), lees: () => REG9, rijen: async () => [], vandaag: () => D9, log: () => {} }).deadlines();
  const ant = (ps, f) => ({ ok: true, punten: ps.map((p, k) => Object.assign({ punt: p.punt, bewijs: 'Logboek do 1-3' }, f(k))) });
  let gezienP = null; const l9 = [];
  const metGedaan = await mk(REG9, async (ps) => { gezienP = ps; return ant(ps, (k) => k === 0 ? { besluit: 'gedaan', vault: 'gedaan', uitkomst: 'tegen', houd_open: false } : { besluit: 'mogelijk', vault: 'mogelijk', uitkomst: 'twijfel', houd_open: false }); }, l9).deadlines();
  toets('9a REG9 heeft 2 punten met medewerkerslink; vault gedaan + tegen + geen geld → weg, twijfel blijft', REG9 !== REG && gezienP && gezienP.length === 2 && kale.length >= 3 && metGedaan.length === kale.length - 1 && l9.some((s) => /nakijk weg dl:/.test(s)), [REG9 !== REG, gezienP && gezienP.length, kale.length, metGedaan.length, l9]);
  toets('9b punt: soort anders, wie uit de link, sinds = datum − signaleer, woorden uit de titel, actie in het punt', gezienP && gezienP[0].soort === 'anders' && gezienP[0].wie === 'Proefnaam Achternaam' && gezienP[0].sinds === '2030-03-03' && /kwartaalopgave/.test(gezienP[0].woorden) && /opgave invullen/.test(gezienP[0].punt) && !gezienP.some((p) => /david/.test(p.woorden)), gezienP);
  const houd = await mk(REG9, async (ps) => ant(ps, () => ({ besluit: 'gedaan', vault: 'gedaan', uitkomst: 'tegen', houd_open: true })), []).deadlines();
  const zonder = await mk(REG9, async (ps) => ant(ps, () => ({ besluit: 'gedaan', vault: 'gedaan', uitkomst: 'tegen' })), []).deadlines();
  const mailGedaan = await mk(REG9, async (ps) => ant(ps, () => ({ besluit: 'gedaan', vault: 'mogelijk', uitkomst: 'tegen', houd_open: false })), []).deadlines();
  toets('9c houd_open (geld/termijn), ontbrekend houd_open of alleen mail-gedaan → blijft', houd.length === kale.length && zonder.length === kale.length && mailGedaan.length === kale.length, [houd.length, zonder.length, mailGedaan.length]);
  const l9d = [];
  const metFout = await mk(REG9, async () => { throw new Error('kapot'); }, l9d).deadlines();
  const scheef = await mk(REG9, async (ps) => ({ ok: true, punten: ps.slice(1).map((p) => ({ punt: p.punt, vault: 'gedaan', uitkomst: 'tegen', houd_open: false })) }), []).deadlines();
  toets('9d fout of scheve uitvoer → lijstje ongewijzigd, met logregel', metFout.length === kale.length && scheef.length === kale.length && l9d.some((s) => /overgeslagen/.test(s)), [metFout.length, scheef.length]);
  let geroepen = 0;
  const zonderLink = await mk(REG, async (ps) => { geroepen++; return ant(ps, () => ({ vault: 'gedaan', uitkomst: 'tegen', houd_open: false })); }, []).deadlines();
  const volNk = await mk(REG9, async () => { geroepen++; throw new Error('mag niet'); }, []).deadlines(true);
  toets('9e zonder medewerkerslink en bij vol (werkblok) geen Nakijker', geroepen === 0 && zonderLink.length >= 3 && volNk.length >= kale.length, [geroepen, zonderLink.length, volNk.length]);
  console.log(fout ? fout + ' ROOD' : 'alles groen');
  process.exit(fout ? 1 : 0);
})();
JS
