#!/usr/bin/env node
'use strict';
// tools/contacten/samenvoegen.js (wv5409, idee 56) — alleen op de pod, als claude.
//   kopie                    volledige kopie van alle kaarten, groepen en foto's (alleen lezen)
//   droog [--alles]          per groep wat er zou veranderen, op verse kaarten; --alles = elk voorstel, ook zonder keuze van David
//   echt --groepen <n>       samenvoegen in Google; kan pas als het schrijfluik bestaat (Davids Ja)
//   terug [<groep> …]        één of meer groepen terugzetten, zonder groep alles
//   stand                    keuzes en logboek
// Map: /opt/data/contacten-kopie (0700). Luik lezen: AI - Contacten-luik; het geheim komt uit de omgeving, het schrijfluik uit CONTACTEN_SCHRIJFLUIK (bestand: { url, geheim }).
const fs = require('fs'), path = require('path'), cp = require('child_process');
const D = require(path.join(__dirname, '..', '..', 'contacten-dubbel.js')), M = require('./model.js'), { google, viaLuik, fotoOphalen } = require('./google.js');
const MAP = process.env.CONTACTEN_MAP || '/opt/data/contacten-kopie', KEUZES = '/opt/data/socev-app-data/contacten-keuzes.json';
const LEES_URL = 'https://n8n.primumnonnocere.olares.com/webhook/contacten-luik-lezen-5409';
const arg = process.argv.slice(2), wat = arg[0];
const schrijf = wat === 'echt' || wat === 'terug';
const gekoppeld = async function () { const j = JSON.parse(cp.execFileSync('/app/sb-sql', { input: "select waarde from secondbrain.knoop_handvat where soort = 'google' and status <> 'vervallen'", encoding: 'utf8' })); if (!Array.isArray(j)) throw new Error('koppelingen niet te lezen'); return j.map(function (x) { return x.waarde; }); };
const keuzes = function () { let t; try { t = fs.readFileSync(KEUZES, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } return JSON.parse(t).groepen; };

(async function () {
  if (!['kopie', 'droog', 'echt', 'terug', 'stand'].includes(wat)) { console.log('gebruik: samenvoegen.js kopie | droog [--alles] | echt --groepen <n> | terug [<groep> …] | stand'); process.exit(2); }
  process.umask(0o077); fs.mkdirSync(MAP, { recursive: true, mode: 0o700 });
  let luik = viaLuik(LEES_URL, process.env.SUPABASE_RPC_CONTACTEN);
  if (schrijf) { const p = process.env.CONTACTEN_SCHRIJFLUIK; if (!p) { console.log('Schrijven staat uit: er is nog geen schrijfluik (dat vraagt Davids Ja).'); process.exit(3); } const s = JSON.parse(fs.readFileSync(p, 'utf8')); luik = viaLuik(s.url, s.geheim); }
  const g = google(luik, fotoOphalen), W = require('./werk.js')({ g: g, map: MAP, keuzes: keuzes, gekoppeld: gekoppeld });
  if (wat === 'kopie') return console.log(JSON.stringify(await W.kopie()));
  if (wat === 'stand') { const s = {}; W.logboek().forEach(function (r) { s[r.groep] = r.stap; }); return console.log(JSON.stringify({ gekozen: W.gekozen().length, logboek: s })); }
  if (wat === 'droog') {
    let groepen;
    if (arg.includes('--alles')) { const n = await W.namen(), alle = await g.alles(), per = new Map(alle.map(function (k) { return [k.resourceName, M.spiegel(k, n)]; }));
      groepen = D.maakLijst(Array.from(per.values()), await gekoppeld()).groepen.map(function (x) { const ids = x.kaarten.map(function (k) { return k.id; }); return { id: x.id, kaarten: ids, vinger: D.keuzeVinger(ids.map(function (i) { return per.get(i); })) }; }); }
    const l = await W.droog(groepen), red = {}, uit = path.join(MAP, 'droog-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
    l.forEach(function (x) { if (!x.ok) red[x.reden] = (red[x.reden] || 0) + 1; });
    const goed = l.filter(function (x) { return x.ok; }), mist = goed.reduce(function (n, x) { return n + M.dekking(x.kaarten, x.inhoud).length; }, 0);
    fs.writeFileSync(uit, JSON.stringify(l.map(function (x) { return x.ok ? { groep: x.groep, blijft: x.blijft, weg: x.weg, velden: x.velden, foto: x.foto, extra: x.extra, voor: x.kaarten.map(M.inhoud), na: x.inhoud } : x; }), null, 1), { mode: 0o600 });
    return console.log(JSON.stringify({ groepen: l.length, gaat_door: goed.length, kaarten: goed.reduce(function (n, x) { return n + x.kaarten.length; }, 0), weg: goed.reduce(function (n, x) { return n + x.weg.length; }, 0), gemist: mist, niet: red, foto_mee: goed.filter(function (x) { return x.foto; }).length, bestand: uit }, null, 1));
  }
  if (wat === 'echt') { const n = Number(arg[arg.indexOf('--groepen') + 1]); if (!arg.includes('--groepen') || !(n >= 1 && n <= 1000)) throw new Error('--groepen <n> is verplicht'); return console.log(JSON.stringify(await W.samenvoegen(n), null, 1)); }
  return console.log(JSON.stringify(await W.terug(arg.slice(1)), null, 1));
})().catch(function (e) { console.error('FOUT: ' + e.message); process.exit(1); });
