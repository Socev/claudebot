#!/usr/bin/env bash
# wv4857: Teams lezen vanuit het gesprek (teams-lezen.js) met verzonnen gesprekken en namen (geen echte personen).
# Draait op de pod: SQL echt naar de eigen databank (/app/sb-sql), maar alleen in een wegwerpschema wv4857_toets_<pid>.
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -niE '\b(insert|update|delete|truncate|drop|alter|create)\b|teams_berichten_upsert' teams-lezen.js | grep -v '^\s*[0-9]*:\s*//'; then echo "ROOD  teams-lezen.js bevat schrijvende SQL"; exit 1; fi
echo "GROEN geen schrijvende SQL in teams-lezen.js"
[ -x /app/sb-sql ] || { echo "OVERGESLAGEN: geen /app/sb-sql (alleen op de pod)"; exit 0; }
node - <<'JS'
'use strict';
const { execFileSync } = require('child_process');
const M = require('./teams-lezen.js');
let goed = 0, fouten = 0;
function toets(naam, ok, info) { if (ok) { goed++; console.log('GROEN ' + naam); } else { fouten++; console.log('ROOD  ' + naam + (info !== undefined ? '  ' + JSON.stringify(info).slice(0, 700) : '')); } }
const S = 'wv4857_toets_' + process.pid;
function sql(q) { const u = execFileSync('/app/sb-sql', [], { input: q, encoding: 'utf8' }); const j = u.trim() ? JSON.parse(u) : []; if (!Array.isArray(j)) throw new Error(JSON.stringify(j)); return j; }
const NU = Date.parse('2026-06-10T18:00:00Z'), U = 3600000;
const ts = function (ms) { return `to_timestamp(${ms / 1000})`; };
(async function () {
  sql(`create schema ${S}; create table ${S}.teams_berichten (like secondbrain.teams_berichten including defaults);
       create table ${S}.hartslag (like machinekamer.hartslag including defaults);`);
  try {
    sql(`insert into ${S}.teams_berichten (message_id, conversation_id, gesprek_naam, afzender, tekst, tijd, klasse) values
      ('m1','c1','Proefoverleg artsen','Piet Proef','Wie neemt vrijdag de dienst?', ${ts(NU - 2 * U)}, 'zakelijk'),
      ('m2','c1','Proefoverleg artsen','David Proef','Ik doe het', ${ts(NU - 1 * U)}, 'zakelijk'),
      ('m3','c1','Proefoverleg artsen','Piet Proef','Gisteren al gezegd', ${ts(NU - 30 * U)}, 'twijfel'),
      ('m4','c1','Proefoverleg artsen','Piet Proef','heel oud', ${ts(NU - 90 * 24 * U)}, 'zakelijk'),
      ('m5','c2','Proefoverleg assistentes','Jan Test','Zie '' 100% bijlage', ${ts(NU - 5 * U)}, 'zakelijk'),
      ('m6','c3','Kees Nep','Kees Nep','los bericht', ${ts(NU - 50 * U)}, 'zakelijk'),
      ('m7','c3','Kees Nep','Kees Nep','Proefpatient Nepper belde over zijn proefrecept', ${ts(NU - 3 * U)}, 'patient');`);
    const L = M.maak({ sql: async function (q) { return sql(q); }, tabellen: { bericht: S + '.teams_berichten', hartslag: S + '.hartslag' }, nuMs: function () { return NU; } });
    let r = await L.actie({ opdracht: 'gesprekken' });
    toets('gesprekken: 3, nieuwste eerst', r.ok && r.gesprekken.length === 3 && r.gesprekken[0].naam === 'Proefoverleg artsen', r);
    toets('gesprekken: 24u-teller en id', r.gesprekken[0].laatste_24u === 2 && r.gesprekken[0].id === 'c1' && r.gesprekken[0].berichten === 4, r);
    toets('zonder stempel: ophaalronde null', r.laatste_ophaalronde === null && r.minuten_sinds_ophaalronde === null && !!r.laatste_bericht, r);
    sql(`insert into ${S}.hartslag (component, omschrijving, interval_min, drempel_min, ronde_nr, laatste_ronde, bevindingen_totaal, actief)
         values ('teams', 'proef', 60, 360, 1, to_timestamp(${(NU - 7 * 60000) / 1000}), 0, true);`);
    r = await L.actie({ opdracht: 'lees', gesprek: 'Kees Nep', dagen: 7 });
    toets('stempel: ronde 7 min', r.minuten_sinds_ophaalronde === 7, r);
    toets('wv4860: patiëntbericht zichtbaar met (mogelijk medisch)', r.ok && /Kees Nep: Proefpatient Nepper belde over zijn proefrecept \(mogelijk medisch\)$/.test(r.berichten), r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'proefrecept' });
    toets('wv4860: zoek vindt patiëntbericht, met (mogelijk medisch)', r.ok && r.aantal === 1 && /\(mogelijk medisch\)/.test(r.berichten), r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'proefoverleg artsen' });
    toets('lees exact, standaard 7 dagen: 3 berichten oud → nieuw', r.ok && r.dagen === 7 && r.aantal === 3 && /Gisteren al gezegd \(twijfel\)[\s\S]*dienst\?[\s\S]*David Proef: Ik doe het$/.test(r.berichten), r);
    toets('lees: tijd in NL-tijd', r.berichten.indexOf('[2026-06-10 19:00] David Proef: Ik doe het') >= 0, r.berichten);
    r = await L.actie({ opdracht: 'lees', gesprek: 'c1', dagen: 999 });
    toets('lees op id, dagen begrensd op 60 (heel oud weg)', r.dagen === 60 && r.aantal === 3 && r.berichten.indexOf('heel oud') < 0, r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'c1', dagen: 7, max: 2 });
    toets('lees max 2: nieuwste twee, afgekapt', r.aantal === 2 && r.afgekapt && /dienst\?[\s\S]*Ik doe het/.test(r.berichten), r);
    r = await L.actie({ opdracht: 'lees', gesprek: 'proefoverleg' });
    toets('twee treffers: keuzelijst met id', !r.ok && r.namen.length === 2 && r.namen.every(n => / \[.+\]$/.test(n)), r);
    r = await L.actie({ opdracht: 'lees', gesprek: "x' or 1=1 --" });
    toets('lees met quote: geen treffer, geen fout', !r.ok && /geen Teams-gesprek/.test(r.fout) && r.namen.length === 3, r);
    r = await L.actie({ opdracht: 'zoek', zoek: "' 100%" });
    toets('zoek met quote en %: alleen de echte treffer', r.ok && r.aantal === 1 && r.berichten.indexOf('(Proefoverleg assistentes)') === 0, r);
    r = await L.actie({ opdracht: 'zoek', zoek: '0%' });
    toets('zoek "0%" is letterlijk (alleen 100% bijlage)', r.ok && r.aantal === 1, r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'e_d' });
    toets('zoek "e_d": _ is letterlijk (zonder escaping: "gezegd")', r.ok && r.aantal === 0, r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'g%z', dagen: 120 });
    toets('zoek "g%z" letterlijk: geen treffer (zonder escaping: "Gisteren al gezegd")', r.ok && r.aantal === 0, r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'heel oud', dagen: 120 });
    toets('zoek 120 dagen vindt oud bericht', r.ok && r.aantal === 1, r);
    r = await L.actie({ opdracht: 'zoek', zoek: 'heel oud' });
    toets('zoek standaard 30 dagen niet', r.ok && r.aantal === 0, r);
    r = await L.actie({ opdracht: 'schrijf' });
    toets('onbekende opdracht geweigerd', !r.ok, r);
  } finally { sql(`drop schema ${S} cascade;`); }
  console.log(goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch(function (e) { try { sql(`drop schema if exists ${S} cascade;`); } catch (x) {} console.log('ROOD  ' + e.stack); process.exit(1); });
JS
