#!/usr/bin/env bash
# wv4831: SLOEL/KM-afschriften uit zakelijk.sqlite (bank-archief zakSaldi/zakAfschriftInvoer/zakAfschriftMaanden + bank-lezer zak-afschrift*).
# Verzonnen rekening, IBAN's en bedragen in een eigen BANK_DIR (/tmp). Toetst: saldi teruggerekend vanaf het anker (vóór en na de ankerdag),
# kruiscontrole met het banksaldo (sluit → saldo uit de bank; sluit niet → geen afschrift, geen saldo, één box-rij per dag), zonder banksaldo
# het berekende saldo, de instelling (weigert POT, onbekende IBAN), het afschrift op schijf (meta, bestanden, mailconcept met de naam) en
# dat een privé-opdracht saldo voor een zakelijke rekening blijft weigeren.
set -u
cd "$(dirname "$0")/.." || exit 1
T=$(mktemp -d /tmp/zak-afschrift-invoer.XXXXXX); trap 'rm -rf "$T"' EXIT
export BANK_DIR="$T" ZAKTOETS_WT="$PWD"
node --no-warnings - <<'JS'
const A = require(process.env.ZAKTOETS_WT + '/bank-archief.js'), fs = require('fs'), path = require('path'), cp = require('child_process');
let f = 0, g = 0; const t = (n, ok, x) => { ok ? g++ : f++; console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (!ok && x !== undefined ? '  [' + JSON.stringify(x).slice(0, 400) + ']' : '')); };
const D = process.env.BANK_DIR, IB = 'NL00PROF0000000001', REK = 'proefrek01';
const a = A.open(D, 'zakelijk.sqlite');
a.db.prepare("INSERT INTO rekeningen (rek, bron, uid, iban, eerste_gezien, laatst_gezien) VALUES (?, 'enablebanking', 'u1', ?, '2026-01-01', '2026-12-10')").run(REK, IB);
let nr = 0;
const zet = (datum, bedrag, regels, tegen) => { nr++; a.db.prepare("INSERT INTO transacties (rek, sleutel, bron_id, status, datum, bedrag, valuta, tegen_iban, omschrijving, ruwe_json, herkomst_rij, eerste_gezien, laatst_gezien) VALUES (?, ?, ?, 'booked', ?, ?, 'EUR', ?, ?, ?, 'enablebanking', '2026-12-10', '2026-12-10')")
  .run(REK, 's' + nr, 'b' + nr, datum, bedrag, tegen || null, regels[0], JSON.stringify({ remittance_information: regels, bank_transaction_code: { description: tegen ? 'Online bankieren' : 'Diversen' } })); };
const ov = (naam, oms, tegen) => ['Naam: ' + naam, 'Omschrijving: ' + oms, 'IBAN: ' + tegen, 'Valutadatum: 01-01-2026'];
zet('2026-08-20', 100.00, ov('Proefpraktijk Een', 'bijdrage', 'NL11PROF0000000002'), 'NL11PROF0000000002');
zet('2026-09-03', -20.50, ov('Proefleverancier', 'factuur 1', 'NL22PROF0000000003'), 'NL22PROF0000000003');
zet('2026-09-03', 50.00, ov('Proefpraktijk Twee', 'bijdrage', 'NL33PROF0000000004'), 'NL33PROF0000000004');
zet('2026-09-30', -2.00, ['Kosten Zakelijk Betalingsverkeer', 'Factuurnr. 9']);
zet('2026-10-14', -10.00, ov('Proefleverancier', 'factuur 2', 'NL22PROF0000000003'), 'NL22PROF0000000003');
zet('2026-10-20', 200.00, ov('Proefpraktijk Een', 'bijdrage', 'NL11PROF0000000002'), 'NL11PROF0000000002');
zet('2026-11-05', -30.00, ov('Proefleverancier', 'factuur 3', 'NL22PROF0000000003'), 'NL22PROF0000000003');
zet('2026-12-02', 5.00, ov('Proefpraktijk Twee', 'rente', 'NL33PROF0000000004'), 'NL33PROF0000000004');
// anker: eind 2026-10-14 = € 1.000,00
const fout = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
t('instelling weigert POT als kort', /niet POT/.test(fout(() => A.zakAfInstel(a, { POT: { iban: IB, naam: 'x y', anker_dag: '2026-10-14', anker_centen: 1 } })) || ''));
t('instelling weigert onbekende IBAN', /staat niet in de zakelijke database/.test(fout(() => A.zakAfInstel(a, { PRF: { iban: 'NL99PROF0000000009', naam: 'Proef', anker_dag: '2026-10-14', anker_centen: 1 } })) || ''));
t('instelling weigert anker zonder centen', !!fout(() => A.zakAfInstel(a, { PRF: { iban: IB, naam: 'Proef', anker_dag: '2026-10-14', anker_centen: 1.5 } })));
A.zakAfInstel(a, { PRF: { iban: IB, naam: 'Stichting Proef', anker_dag: '2026-10-14', anker_centen: 100000 } });
let z = A.zakSaldi(a, 'PRF');
t('eindsaldo op de ankerdag = anker', z.eindVan['2026-10-14'] === 100000, z.eindVan);
t('terug vóór het anker', z.eindVan['2026-09-30'] === 101000 && z.eindVan['2026-09-03'] === 101200 && z.eindVan['2026-08-20'] === 98250, z.eindVan);
t('vooruit na het anker', z.eindVan['2026-10-20'] === 120000 && z.eindVan['2026-12-02'] === 117500, z.eindVan);
const p903 = z.posten.filter((p) => p.datum === '2026-09-03').map((p) => Math.round(p.saldo_na * 100));
t('saldo_na binnen de dag (nr-volgorde): 982,50 − 20,50 = 962,00, + 50,00 = 1012,00', p903.join(',') === '96200,101200', p903);
t('zonder banksaldo: bron anker, niet getoetst', z.controle.bron === 'anker' && z.controle.sluit === null, z.controle);
let m = A.zakAfschriftMaanden(a, 'PRF');
t('saldo zonder bank = berekend op de laatste post', m.saldo.bron === 'berekend' && m.saldo.centen === 117500 && m.saldo.peildatum === '2026-12-02', m.saldo);
t('maanden van eerste post t/m nu, aantallen', m.maanden[0].maand === '2026-08' && m.maanden.find((x) => x.maand === '2026-09').aantal === 3, m.maanden.slice(0, 3));
// banksaldo dat sluit (peildatum na de laatste post: dagen zonder post tellen mee als ongewijzigd)
A.zakSaldoZet(a, REK, { geboekt: 1175.00, soort: 'ITBD', peildatum: '2026-12-10' }, '2026-12-10T06:00:00Z');
z = A.zakSaldi(a, 'PRF');
t('banksaldo sluit op het anker', z.controle.bron === 'bank' && z.controle.sluit === true, z.controle);
m = A.zakAfschriftMaanden(a, 'PRF');
t('saldo uit de bank met peildatum', m.saldo.bron === 'bank' && m.saldo.centen === 117500 && m.saldo.peildatum === '2026-12-10', m.saldo);
const inv = A.zakAfschriftInvoer(a, 'PRF', '2026-09');
t('invoer: posten van de maand + dag ervoor + profiel', inv.posten.length === 3 && inv.voorDag.length === 1 && inv.voorDag[0].datum === '2026-08-20' && inv.profiel.kort === 'PRF' && inv.profiel.bic === 'INGBNL2A' && /14-10-2026/.test(inv.profiel.anker), inv);
t('invoer: geen IBAN of rek in het profiel', !JSON.stringify(inv.profiel).includes(IB));
// peildatum als tijdstip (zonder datum) → dag in Amsterdam
A.zakSaldoZet(a, REK, { geboekt: 1175.00, soort: 'ITBD', peildatum: null }, '2026-12-10T23:30:00Z');
t('peildatum leeg: dag van het ophalen (Amsterdam)', A.zakSaldi(a, 'PRF').controle.peildatum === '2026-12-11');
// banksaldo dat niet sluit: één cent ernaast
A.zakSaldoZet(a, REK, { geboekt: 1174.99, soort: 'ITBD', peildatum: '2026-12-10' }, '2026-12-10T06:00:00Z');
t('sluit niet: weigering met reden', /saldo sluit niet op het anker/.test(fout(() => A.zakAfschriftInvoer(a, 'PRF', '2026-09')) || ''));
m = A.zakAfschriftMaanden(a, 'PRF');
t('sluit niet: geen saldo in het scherm', m.saldo.bron === 'sluit_niet' && m.saldo.centen === null, m.saldo);
// via bank-lezer (apart proces): stand.json met de ophaaltijd, afschrift op schijf, mail met de naam; sluit-niet geeft één box-rij per dag
fs.writeFileSync(path.join(D, 'stand.json'), JSON.stringify({ rekeningen: {}, sessies: {}, opgehaald: { [REK]: { transacties: '2026-12-10T06:00:00Z' } }, tellers: { dag: '2026-12-10', per: {} } }));
const bl = (args) => { const r = cp.spawnSync(process.execPath, ['--no-warnings', process.env.ZAKTOETS_WT + '/bank-lezer.js'].concat(args), { input: '{}', env: process.env, encoding: 'utf8' }); try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { return { rauw: r.stdout + r.stderr }; } };
let j = bl(['zak-afschrift', '--rek', 'PRF', '--maand', '2026-09']);
t('bank-lezer weigert bij sluit niet, met box-rij', j.ok === false && j.geweigerd === true && j._box && j._box.bron === 'zak-afschrift' && j._box.kort === 'PRF' && !/\d+\.\d{2}/.test(j._box.tekst), j);
j = bl(['zak-afschrift-maanden', '--rek', 'PRF']);
t('tweede keer dezelfde dag: geen nieuwe box-rij', j.ok === true && !j._box && j.saldo.bron === 'sluit_niet', j);
A.zakSaldoZet(a, REK, { geboekt: 1175.00, soort: 'ITBD', peildatum: '2026-12-10' }, '2026-12-10T06:00:00Z');
j = bl(['zak-afschrift', '--rek', 'PRF', '--maand', '2026-09']);
t('afschrift gemaakt', j.ok === true && j.aantal === 3 && j.begin === 982.5 && j.eind === 1010, j);
t('mailconcept met de naam van de rekening', j.mail && j.mail.onderwerp === 'Stichting Proef: afschrift september 2026' && /ING-rekening van Stichting Proef over september 2026/.test(j.mail.bericht), j.mail);
const dir = path.join(D, 'zak-afschriften', 'PRF', '2026-09'), meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
t('bestanden + meta op schijf (600)', fs.existsSync(path.join(dir, 'PRF-2026-09.sta')) && fs.existsSync(path.join(dir, 'PRF-afschrift 2026-09.pdf')) && meta.kort === 'PRF' && meta.controle === 'bank sluit' && (fs.statSync(path.join(dir, 'meta.json')).mode & 0o777) === 0o600, meta);
const j2 = bl(['zak-afschrift', '--rek', 'PRF', '--maand', '2026-09']);
t('tweede keer: zelfde afschrift, zelfde gemaakt', j2.ok === true && j2.nieuw === false && j2.veranderd === false && j2.gemaakt === j.gemaakt && j2.sha256.mt940 === j.sha256.mt940, j2);
j = bl(['zak-afschrift-maanden', '--rek', 'PRF']);
t('maandlijst: september gemaakt, saldo uit de bank', j.ok === true && j.maanden.find((x) => x.maand === '2026-09').gemaakt && j.saldo.bron === 'bank' && j.saldo.centen === 117500, j);
t('--rek POT geweigerd', /--rek als SLOEL of KM/.test(bl(['zak-afschrift-maanden', '--rek', 'POT']).fout || ''));
// Codex MOET 1: een post vóór het anker die verdwijnt (of een nieuwe vóór het anker) laat het niet meer sluiten, ook met een kloppend banksaldo
A.zakSaldoZet(a, REK, { geboekt: 1175.00, soort: 'ITBD', peildatum: '2026-12-10' }, '2026-12-10T06:00:00Z');
t('vingerafdruk vóór het anker staat in de instelling', A.zakAfInstelling(a).PRF.voor_anker_aantal === 5 && A.zakAfInstelling(a).PRF.voor_anker_centen === 11750, A.zakAfInstelling(a).PRF);
a.db.prepare("UPDATE transacties SET vervangen_door = 999 WHERE sleutel = 's2'").run();   // de post van 3-9 (− 20,50) is weg
let zm = A.zakSaldi(a, 'PRF');
t('post vóór het anker weg: sluit niet, ook al klopt het banksaldo', zm.controle.sluit === false && zm.controle.bron === 'voor_anker', zm.controle);
t('post vóór het anker weg: geen afschrift, reden noemt de ankerdag', /posten tot en met de ankerdag zijn veranderd/.test(fout(() => A.zakAfschriftInvoer(a, 'PRF', '2026-09')) || ''));
t('post vóór het anker weg: geen saldo in het scherm', A.zakAfschriftMaanden(a, 'PRF').saldo.bron === 'sluit_niet');
a.db.prepare("UPDATE transacties SET vervangen_door = NULL WHERE sleutel = 's2'").run();
t('post terug: sluit weer', A.zakSaldi(a, 'PRF').controle.sluit === true);
a.db.prepare("UPDATE transacties SET datum = '2026-10-01' WHERE sleutel = 's4'").run();   // bankkosten 30-9 → 1-10 (aantal en som gelijk)
t('post vóór het anker van datum verschoven (aantal en som gelijk): sluit niet', A.zakSaldi(a, 'PRF').controle.sluit === false);
a.db.prepare("UPDATE transacties SET datum = '2026-09-30' WHERE sleutel = 's4'").run();
a.db.prepare("UPDATE transacties SET bedrag = -21.50 WHERE sleutel = 's2'").run(); a.db.prepare("UPDATE transacties SET bedrag = 51.00 WHERE sleutel = 's3'").run();   // compenserend
t('twee compenserende bedragwijzigingen vóór het anker: sluit niet', A.zakSaldi(a, 'PRF').controle.sluit === false);
a.db.prepare("UPDATE transacties SET bedrag = -20.50 WHERE sleutel = 's2'").run(); a.db.prepare("UPDATE transacties SET bedrag = 50.00 WHERE sleutel = 's3'").run();
t('alles terug: sluit weer', A.zakSaldi(a, 'PRF').controle.sluit === true);
const cfg0 = A.zakAfInstelling(a); delete cfg0.PRF.voor_anker_aantal; A.metaZet(a, 'zak_afschrift_rekeningen', JSON.stringify(cfg0));
t('instelling zonder vingerafdruk (van vóór deze toets): sluit niet', A.zakSaldi(a, 'PRF').controle.sluit === false);
console.log('\n' + g + ' groen, ' + f + ' rood'); process.exit(f ? 1 : 0);
JS
