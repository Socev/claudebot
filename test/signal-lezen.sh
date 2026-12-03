#!/usr/bin/env bash
# wv4535: Signal lezen vanuit het gesprek (signal-lezen.js) met verzonnen gesprekken en namen (geen echte personen).
# Draait op de pod: SQL echt naar de eigen databank (/app/sb-sql), maar alleen in een wegwerpschema wv4535_toets_<pid>.
# Gevallen: gesprekkenlijst (volgorde, gevolgd, 24 u), lees op deel van de naam, oud → nieuw, dagengrens, max + afgekapt,
# twee treffers = keuzelijst, onbekend = namenlijst, bijlage benoemd, eigen = David, zoek met quote en % (geen injectie), onbekende opdracht,
# en de bron bevat geen schrijvende SQL.
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -niE '\b(insert|update|delete|truncate|drop|alter|create)\b|signal_markeer|signal_registreer|signal_volglijst' signal-lezen.js | grep -v '^\s*[0-9]*:\s*//'; then echo "ROOD  signal-lezen.js bevat schrijvende SQL"; exit 1; fi
echo "GROEN geen schrijvende SQL in signal-lezen.js"
[ -x /app/sb-sql ] || { echo "OVERGESLAGEN: geen /app/sb-sql (alleen op de pod)"; exit 0; }
node - <<'JS'
'use strict';
const { execFileSync } = require('child_process');
const M = require('./signal-lezen.js');
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const S = 'wv4535_toets_' + process.pid;
function sql(q) { const u = execFileSync('/app/sb-sql', [], { input: q, encoding: 'utf8' }); const j = u.trim() ? JSON.parse(u) : []; if (!Array.isArray(j)) throw new Error(JSON.stringify(j)); return j; }
const NU = Date.parse('2026-06-10T18:00:00Z'), U = 3600000;
(async function () {
  sql(`create schema ${S}; create table ${S}.signal_gesprek (like secondbrain.signal_gesprek including defaults);
       create table ${S}.signal_bericht (like secondbrain.signal_bericht including defaults);
       create table ${S}.hartslag (like machinekamer.hartslag including defaults);`);
  try {
    sql(`insert into ${S}.signal_gesprek (gesprek_id, soort, naam, gevolgd) values
      ('+31600000001','contact','Piet Proef',true), ('+31600000002','contact','Piet Proefmans',false),
      ('Z3JvZXBwcm9lZg==','groep','Proefgroep artsen',true), ('+31600000003','contact','Kees Nep',true);
     insert into ${S}.signal_bericht (gesprek_id, envelop_ts, afzender, afzender_naam, eigen, tekst, bijlagen, ontvangen_op) values
      ('+31600000001', ${NU - 2 * U}, 'a', 'Piet Proef', false, 'Hoi, ben je er vanavond?', null, now()),
      ('+31600000001', ${NU - 1 * U}, 'd', 'David', true, 'Ja hoor', null, now()),
      ('+31600000001', ${NU - 30 * U}, 'a', 'Piet Proef', false, 'Gisteren al gezegd', null, now()),
      ('+31600000001', ${NU - 20 * 24 * U}, 'a', 'Piet Proef', false, 'heel oud', null, now()),
      ('+31600000001', ${NU - 3 * U}, 'a', 'Piet Proef', false, '', '[{"contentType":"image/jpeg","filename":""}]'::jsonb, now()),
      ('Z3JvZXBwcm9lZg==', ${NU - 5 * U}, 'b', 'Jan Test', false, 'Zie '' 100% bijlage', null, now()),
      ('+31600000002', ${NU - 50 * U}, 'c', 'Piet Proefmans', false, 'andere Piet', null, now());`);
    const L = M.maak({ sql: async function (q) { return sql(q); }, tabellen: { gesprek: S + '.signal_gesprek', bericht: S + '.signal_bericht', hartslag: S + '.hartslag' }, nuMs: function () { return NU; } });
    let r = await L.actie({ opdracht: 'gesprekken' });
    toets('gesprekken: 4, nieuwste eerst', r.ok && r.gesprekken.length === 4 && r.gesprekken[0].naam === 'Piet Proef', r);
    toets('gesprekken: 24u-teller en gevolgd', r.gesprekken[0].laatste_24u === 3 && r.gesprekken[0].gevolgd === true && r.gesprekken.find(g => g.naam === 'Piet Proefmans').gevolgd === false, r);
    // wv4540: zonder hartslagstempel geen ophaalronde (niet terugvallen op het laatste bericht), wel laatste_bericht
    toets('zonder stempel: ophaalronde null, laatste_bericht wel', r.laatste_ophaalronde === null && r.minuten_sinds_ophaalronde === null && !!r.laatste_bericht, r);
    // stille nacht: laatste bericht 10 u oud, ronde 7 min geleden → ophaalronde vers
    sql(`update ${S}.signal_bericht set ontvangen_op = to_timestamp(${(NU - 10 * U) / 1000});
         insert into ${S}.hartslag (component, omschrijving, interval_min, drempel_min, ronde_nr, laatste_ronde, bevindingen_totaal, actief)
         values ('signal', 'proef', 15, 360, 1, to_timestamp(${(NU - 7 * 60000 - 123) / 1000}), 0, true), ('ander', 'proef', 15, 360, 1, to_timestamp(${NU / 1000}), 0, true);`);
    r = await L.actie({ opdracht: 'gesprekken' });
    toets('stille nacht: ronde 7 min, bericht 10 u', r.minuten_sinds_ophaalronde === 7 && Date.parse(String(r.laatste_bericht).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) === NU - 10 * U, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Kees Nep' });
    toets('lees en zoek dragen dezelfde versheid', r.minuten_sinds_ophaalronde === 7 && 'laatste_bericht' in r && (await L.actie({ opdracht: 'zoek', zoek: 'hoor' })).minuten_sinds_ophaalronde === 7, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'piet proef' });
    toets('lees exact (hoofdletterongevoelig) wint van deel', r.ok && r.gesprek === 'Piet Proef' && r.dagen === 1, r);
    toets('lees 1 dag: 3 berichten oud → nieuw', r.aantal === 3 && /\[foto\][\s\S]*vanavond[\s\S]*David: Ja hoor$/.test(r.berichten), r);
    toets('lees: tijd in NL-tijd', r.berichten.indexOf('[2026-06-10 19:00] David: Ja hoor') >= 0, r.berichten);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Piet Proef', dagen: 99 });
    toets('lees: dagen begrensd op 14 (heel oud weg)', r.dagen === 14 && r.aantal === 4 && r.berichten.indexOf('heel oud') < 0, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Piet Proef', dagen: 14, max: 2 });
    toets('lees max 2: de nieuwste twee, afgekapt', r.aantal === 2 && r.afgekapt && /vanavond[\s\S]*Ja hoor/.test(r.berichten), r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Piet Proef', dagen: 14, max: 4 });
    toets('lees max = precies het aantal: niet afgekapt', r.aantal === 4 && r.afgekapt === false, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Piet Proef', dagen: 1, max: 200 });
    toets('lees: niet afgekapt onder max', r.afgekapt === false, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Z3JvZXBwcm9lZg==' });
    toets('lees op id', r.ok && r.gesprek === 'Proefgroep artsen', r);
    r = await L.actie({ opdracht: 'gesprekken' });
    toets('gesprekken geven id', r.gesprekken.every(g => typeof g.id === 'string'), r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'proef' });
    toets('twee+ treffers: keuzelijst met id', !r.ok && r.namen.length === 3 && r.namen.every(n => / \[.+\]$/.test(n)), r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Bestaatniet' });
    toets('onbekend: namenlijst', !r.ok && r.namen.length === 4, r);
    r = await L.actie({ opdracht: 'lees', gesprek: "x' or 1=1 --" });
    toets('lees met quote: geen treffer, geen fout', !r.ok && /geen Signal-gesprek/.test(r.fout), r);
    r = await L.actie({ opdracht: 'zoek', zoek: "' 100%" });
    toets('zoek met quote en %: alleen de echte treffer', r.ok && r.aantal === 1 && r.berichten.indexOf('(Proefgroep artsen)') === 0, r);
    r = await L.actie({ opdracht: 'zoek', zoek: '%' });
    toets('zoek "%" is letterlijk (geen alles)', r.ok === false || r.aantal === 1, r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'proefmans' });
    toets('zoek op afzender/gesprek', r.ok && r.aantal === 1, r);
    r = await L.actie({ opdracht: 'schrijf' });
    toets('onbekende opdracht geweigerd', !r.ok, r);
  } finally { sql(`drop schema ${S} cascade;`); }
  console.log(goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { try { sql(`drop schema if exists ${S} cascade;`); } catch (x) {} console.log('ROOD  ' + e.stack); process.exit(1); });
JS
