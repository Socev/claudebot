#!/usr/bin/env bash
# wv4895 (David 17-12 "Versioning": de laatste zien, geschiedenis, wat er gewijzigd is): de maker zegt in .werkbestanden.json in zijn
# uitvoermap welk eerder werkbestand hij vervangt of intrekt; appBewaar lost dat op en GET /app/bestanden geeft relaties + verwijzingen.
# Laadt de echte functies uit server.js (plat) in een vm met een eigen tijdelijke APP_BESTANDEN_DIR; raakt de pod niet. Verzonnen data.
#   a  Socev-lijst (hoofd) 13:10, machinekamer-lijst met andere naam 13:14 die hem vervangt (door = het enige bestand)
#   b  latere klus trekt de machinekamerlijst in, zonder eigen bestand (klus met alleen de opgave wordt bewaard, niet in de lijst)
#   c  onbekende naam: doel null + logregel; stam zonder extensie: eenduidig wel, dubbelzinnig niet; eigen klus nooit het doel
#   d  .werkbestanden.json is geen werkbestand en geen bijlage (collectFiles); kapotte JSON = geen koppeling, bewaring gaat door
#   e  relaties uit de lijst: soort, doel, door_n, reden, label; verwijzingen van een berichtbestand naar het agentbestand
# Gebruik: bash test/werkbestanden-versies.sh [server.js]   (kruisproef: met de server.js van main hoort het rood te zijn)
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT
SERVER="${1:-$SERVER_PLAT}" node - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
const src = fs.readFileSync(process.env.SERVER, 'utf8');
let goed = 0, fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); if (ok) goed++; else fout++; }
function fn(naam) {
  const m = new RegExp('^(async )?function ' + naam + '\\(', 'm').exec(src);
  if (!m) return '';
  const j = src.indexOf('\n}\n', m.index);
  return src.slice(m.index, j + 3);
}
function cst(naam) { const m = new RegExp('^(const|let) ' + naam + ' = [^\\n]*\\n', 'm').exec(src); return m ? m[0] : ''; }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv4895-'));
const DIR = path.join(W, 'app-bestanden');
const code = [
  "const APP_BESTANDEN_DIR = " + JSON.stringify(DIR) + ";",
  "const MAX_FILE = 20 * 1024 * 1024;",
  ...['APP_BESTANDEN_MS', 'APP_BESTANDEN_JOB_MAX', 'APP_BESTANDEN_JOB_BYTES', 'APP_BESTANDEN_TOTAAL_BYTES', 'APP_BESTAND_MAX', 'APP_BESTAND_GROOT_MAX', 'APP_BESTAND_DEEL', 'APP_RAPPORT_MAX',
    'APP_BESTAND_PER_UUR', 'APP_JOB_RE', 'APP_DAG_RE', 'APP_DUBBEL_MS', 'APP_DUBBEL_VOOR_MS', 'APP_BEURT_LABEL_MAX', 'appShaCache', 'appShaBezig',
    'APP_VERSIE_BESTAND', 'APP_VERSIE_MAX_BYTES', 'appVersieTekst'].map(cst),
  ...['appLabelGewoon', 'appVeiligeNaam', 'appBewaarKandidaten', 'appBewaarPlan', 'appUitmapEcht', 'appBewaar', 'appBestandenIndex', 'appLeesEcht', 'appBewaardVan', 'appBestandPad',
    'appZelfdeBijAgent', 'appBestandenZichtbaar', 'appBestandenOpruim', 'appBestanden', 'appBestandBron', 'appBestandShasVul', 'appBestandSha',
    'appVersieLees', 'appVersieDoel', 'appVersieDoor', 'appVersieOplos', 'collectFiles'].map(fn),
  "function appLeesJson(f, standaard) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return standaard; } }",
].join('\n');
const ctx = { fs, path, crypto, Buffer, Date, JSON, Math, Number, String, Set, Map, Object, Array, Promise, console,
  appStaat: { tellers: {} }, FOUTEN: [], LOG: [],
  logError: function (w, e) { ctx.FOUTEN.push(w + ': ' + (e && e.message)); },
  schrijfLog: function (r) { ctx.LOG.push(JSON.parse(r)); },
  appStuur: function (res, st, obj) { res.st = st; res.obj = obj; },
  appWeiger: function (res, st, f) { res.st = st; res.obj = { ok: false, fout: f }; },
  appTeller: function () { return true; },
  appWerkvoorraad: async function () { return { items: [] }; } };
vm.createContext(ctx);
try { vm.runInContext(code, ctx); } catch (e) { toets('blokken laden', false, String(e)); }
const hex = function () { return crypto.randomBytes(8).toString('hex'); };
const nu = Date.now();
function klus(job, bestanden, meta, opgave) {
  const out = path.join(W, 'io', job, 'out'); fs.mkdirSync(out, { recursive: true });
  for (const [n, inh] of Object.entries(bestanden)) fs.writeFileSync(path.join(out, n), inh);
  if (opgave !== undefined) fs.writeFileSync(path.join(out, '.werkbestanden.json'), typeof opgave === 'string' ? opgave : JSON.stringify(opgave));
  return ctx.appBewaar(job, out, meta);   // Codex ZOU 1: zonder de index zelf te legen (appBewaar doet dat)
}
async function lijst() { ctx.appStaat.bestandenIndex = null; const res = { _app: {} }; await ctx.appBestanden({}, res); return res; }
(async function () {
  try {
    const A = 'naam;iban;bedrag\nAnna Proef;NL00TEST0123456789;1000,00\nBert Proef;NL00TEST9876543210;2000,00\n';
    const B = A.replace('NL00TEST9876543210', 'NL00TEST1111111111');
    const ja = hex(), jb = hex(), jc = hex(), jd = hex(), je = hex(), jf = hex();
    // a
    klus(ja, { 'POT_R13_betaallijst.csv': A }, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'Maak de POT-betaallijst', ok: true, op: nu - 50 * 60e3 });
    const mb = klus(jb, { 'Nmbrs-betaallijst-R13-december.csv': B, 'toelichting.md': '# uitleg\n' }, { soort: 'beurt', kanaal: 'machinekamer', app: true, label: 'paneel weg', ok: true, op: nu - 46 * 60e3 },
      { vervangt: [{ naam: 'pot_r13_betaallijst.csv', door: 'Nmbrs-betaallijst-R13-december.csv' }] });
    toets('a1 meta.versies: vervangt met doel = de Socev-lijst, door_n = het genoemde bestand', mb && mb.versies && mb.versies[0].soort === 'vervangt' && mb.versies[0].doel && mb.versies[0].doel.job_id === ja && mb.versies[0].doel.n === 1
      && mb.bestanden.find((b) => b.n === mb.versies[0].door_n).naam === 'Nmbrs-betaallijst-R13-december.csv', mb && mb.versies);
    toets('a2 de opgave zelf is geen werkbestand', mb && mb.bestanden.length === 2 && !mb.bestanden.some((b) => /werkbestanden\.json/.test(b.naam)), mb && mb.bestanden);
    // b: alleen intrekken, geen bestand
    const mc = klus(jc, {}, { soort: 'beurt', kanaal: 'machinekamer', app: true, label: 'correctie', ok: true, op: nu - 40 * 60e3 },
      { intrekken: [{ naam: 'Nmbrs-betaallijst-R13-december.csv', reden: 'oud rekeningnummer bij één medewerker' }] });
    toets('b1 klus met alleen een intrekking wordt bewaard (meta zonder bestanden)', mc && mc.bestanden.length === 0 && mc.versies[0].soort === 'intrekken' && mc.versies[0].doel.job_id === jb && mc.versies[0].reden === 'oud rekeningnummer bij één medewerker', mc);
    // c
    const md = klus(jd, { 'Rapport proef.pdf': '%PDF-1.4 proef' }, { soort: 'agent', label: 'machinekamer:wv1 proef', ok: true, op: nu - 30 * 60e3 },
      { vervangt: ['bestaat-niet.csv', { naam: 'toelichting' }, { naam: 'Rapport proef.pdf' }], ingetrokken: 'POT_R13_betaallijst' });
    const v = (md && md.versies) || [];
    toets('c1 onbekende naam: regel bewaard met doel null + logregel', v[0] && v[0].doel === null && v[0].naam === 'bestaat-niet.csv' && ctx.LOG.some((l) => l.soort === 'app-versie-onbekend' && l.naam === 'bestaat-niet.csv'), [v[0], ctx.LOG]);
    toets('c2 naam zonder extensie, eenduidig: gevonden', v[1] && v[1].doel && v[1].doel.job_id === jb && v[1].doel.naam === 'toelichting.md', v[1]);
    toets('c3 eigen klus is nooit het doel', v[2] && v[2].doel === null, v[2]);
    toets('c4 "ingetrokken" als kale tekst = intrekken van de stam', v[3] && v[3].soort === 'intrekken' && v[3].doel && v[3].doel.job_id === ja, v[3]);
    toets('c5 door_n zonder "door" bij één bestand = dat bestand', v[0] && v[0].door_n === 1, v[0]);
    // c6 dubbelzinnige stam: twee bestanden met dezelfde stam in de jongste klus
    klus(je, { 'Lijst.csv': 'x', 'Lijst.pdf': 'y' }, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'twee', ok: true, op: nu - 20 * 60e3 });
    const mf = klus(jf, { 'nieuw.txt': 'z' }, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'drie', ok: true, op: nu - 10 * 60e3 }, { vervangt: ['Lijst'] });
    toets('c6 stam die twee bestanden aanwijst = niet raden (doel null)', mf && mf.versies && mf.versies[0].doel === null, mf && mf.versies);
    // d
    const jg = hex();
    const mg = klus(jg, { 'gewoon.txt': 'g' }, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'kapot', ok: true, op: nu - 5 * 60e3 }, '{kapot');
    toets('d1 kapotte JSON: bewaring gaat door, geen versies, versie_fout in meta, fout gelogd', mg && mg.bestanden.length === 1 && !mg.versies && mg.versie_fout === 'geen geldige JSON' && ctx.FOUTEN.some((f) => /geen geldige JSON/.test(f)), [mg, ctx.FOUTEN]);
    const ji = hex();
    const mi = klus(ji, {}, { soort: 'beurt', kanaal: 'machinekamer', app: true, label: 'leeg', ok: true, op: nu - 4 * 60e3 }, { vervangt: [] });
    toets('d1b opgave zonder bruikbare regel en zonder bestand: toch bewaard met versie_fout', mi && mi.bestanden.length === 0 && /geen bruikbare regel/.test(mi.versie_fout || ''), mi);
    const out2 = path.join(W, 'cf'); fs.mkdirSync(path.join(out2, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(out2, '.werkbestanden.json'), '{}'); fs.writeFileSync(path.join(out2, 'a.txt'), 'a'); fs.writeFileSync(path.join(out2, 'sub', '.werkbestanden.json'), '{}');
    const cf = ctx.collectFiles(out2).map((f) => f.name).sort();
    toets('d2 collectFiles: opgave bovenin geen bijlage (in een submap wel gewoon een bestand)', JSON.stringify(cf) === JSON.stringify(['.werkbestanden.json', 'a.txt']) && cf.length === 2, cf);
    const kand = ctx.appBewaarKandidaten(out2).map((k) => k.naam).sort();
    toets('d3 appBewaarKandidaten: idem', JSON.stringify(kand) === JSON.stringify(['.werkbestanden.json', 'a.txt']), kand);
    // e
    const res = await lijst();
    const R = (res.obj && res.obj.relaties) || [];
    toets('e1 lijst 200, klus zonder bestanden niet in items', res.st === 200 && !res.obj.items.some((k) => k.job_id === jc), res.obj && res.obj.items.map((k) => k.job_id));
    const rb = R.find((r) => r.job_id === jb), rc = R.find((r) => r.job_id === jc);
    toets('e2 relatie vervangt: doel, door_n, op, kanaal, label', rb && rb.soort === 'vervangt' && rb.doel.job_id === ja && rb.doel.n === 1 && rb.door_n >= 1 && rb.kanaal === 'machinekamer' && rb.label === 'paneel weg' && rb.op === mb.op, rb);
    toets('e3 relatie intrekken uit een klus zonder bestanden, met reden', rc && rc.soort === 'intrekken' && rc.doel.job_id === jb && rc.reden && rc.door_n === null, rc);
    toets('e4 onbekende relatie: doel null, naam erbij', R.some((r) => r.job_id === jd && r.doel === null && r.naam === 'bestaat-niet.csv'), R);
    toets('e4b onleesbare opgave = relatie soort fout bij die klus', R.some((r) => r.job_id === jg && r.soort === 'fout' && r.reden === 'geen geldige JSON') && R.some((r) => r.job_id === ji && r.soort === 'fout'), R.filter((r) => r.soort === 'fout'));
    toets('e5 verwijzingen-veld aanwezig (object)', res.obj && res.obj.verwijzingen && typeof res.obj.verwijzingen === 'object', res.obj && res.obj.verwijzingen);
    // verwijzing: bericht dat naar een agentbestand wijst
    const jh = hex(), dag = new Date().toISOString().slice(0, 10);
    fs.mkdirSync(path.join(DIR, dag, jh), { recursive: true });
    fs.writeFileSync(path.join(DIR, dag, jh, 'meta.json'), JSON.stringify({ job_id: jh, soort: 'socev', kanaal: 'hoofd', app: true, label: 'rapport', op: new Date(nu - 60e3).toISOString(),
      bestanden: [{ n: 1, naam: 'Rapport proef.pdf', grootte: 14, van: { job_id: jd, n: 1 } }], overgeslagen: 0, vol: false, rapport: false }));
    const res2 = await lijst();
    toets('e6 verwijzing bericht/1 -> agent/1', res2.obj.verwijzingen[jh + '/1'] === jd + '/1', res2.obj.verwijzingen);
    toets('f1 geen onverwachte fouten', ctx.FOUTEN.every((f) => /geen geldige JSON|geen bruikbare regel/.test(f)), ctx.FOUTEN);
  } catch (e) { toets('onverwachte fout', false, String(e && e.stack || e)); }
  fs.rmSync(W, { recursive: true, force: true });
  console.log(`\n${goed} groen, ${fout} rood`);
  process.exit(fout ? 1 : 0);
})();
JS
