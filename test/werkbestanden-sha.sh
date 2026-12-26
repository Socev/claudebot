#!/usr/bin/env bash
# wv4892 (review Werkbestanden 17-12-2026, idee 2): GET /app/bestanden geeft per bestand een inhoudshash (sha, 16 hex = begin van sha256 van
# de bytes), zodat de app een identieke kopie "zelfde als" noemt in plaats van een versienummer. Ook voor klussen van vóór wv4892 (meta.json
# zonder sha) en voor berichtbestanden (hun oude meta-sha is geen bytes-sha: die wordt niet doorgegeven). Laadt de echte functies uit
# server.js (plat) in een vm met een eigen tijdelijke APP_BESTANDEN_DIR; raakt de pod niet.
#   a  drie agentklussen via appBewaar: twee met dezelfde inhoud (zelfde sha), één anders; sha = sha256(bytes) 16 hex
#   b  oude klus (meta.json zonder sha): sha in de lijst
#   c  bericht (berichtBestand, binair, andere naam: dezelfde naam + grootte verbergt appBestandenZichtbaar) met de bytes van agent a: zelfde sha
#   d  onleesbaar bestand (b/<n> weg): geen sha-veld, lijst 200, de rest heeft wel sha
#   e  opgeruimde klus valt uit de cache; tweede lijst leest niets opnieuw (cache)
# Gebruik: bash test/werkbestanden-sha.sh [server.js]   (kruisproef: met de server.js van main hoort het rood te zijn)
set -u
cd "$(dirname "$0")/.." || exit 1
SERVER_PLAT=$(mktemp); node -e "process.stdout.write(require('./test/server-bron.js').plat())" > "$SERVER_PLAT"; trap 'rm -f "$SERVER_PLAT"' EXIT
SERVER="${1:-$SERVER_PLAT}" node - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
const src = fs.readFileSync(process.env.SERVER, 'utf8');
let goed = 0, fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 300) + ']' : '')); if (ok) goed++; else fout++; }
function fn(naam) {
  const m = new RegExp('^(async )?function ' + naam + '\\(', 'm').exec(src);
  if (!m) return '';
  const j = src.indexOf('\n}\n', m.index);
  return src.slice(m.index, j + 3);
}
function cst(naam) { const m = new RegExp('^(const|let) ' + naam + ' = [^\\n]*\\n', 'm').exec(src); return m ? m[0] : ''; }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv4892-'));
const DIR = path.join(W, 'app-bestanden');
const code = [
  "const APP_BESTANDEN_DIR = " + JSON.stringify(DIR) + ";",
  ...['APP_VERSIE_BESTAND', 'APP_VERSIE_MAX_BYTES', 'appVersieTekst', 'APP_BESTANDEN_MS', 'APP_BESTANDEN_JOB_MAX', 'APP_BESTANDEN_JOB_BYTES', 'APP_BESTANDEN_TOTAAL_BYTES', 'APP_BESTAND_MAX', 'APP_BESTAND_GROOT_MAX', 'APP_BESTAND_DEEL', 'APP_RAPPORT_MAX',
    'APP_BESTAND_PER_UUR', 'APP_JOB_RE', 'APP_DAG_RE', 'APP_DUBBEL_MS', 'APP_DUBBEL_VOOR_MS', 'APP_BEURT_LABEL_MAX', 'appShaCache', 'appShaBezig'].map(cst),
  ...['appLabelGewoon', 'appVeiligeNaam', 'appBewaarKandidaten', 'appBewaarPlan', 'appUitmapEcht', 'appBewaar', 'appVersieLees', 'appVersieDoel', 'appVersieDoor', 'appVersieOplos', 'appBestandenIndex', 'appLeesEcht', 'appBewaardVan', 'appBestandPad',
    'appZelfdeBijAgent', 'appBestandenZichtbaar', 'appBestandenOpruim', 'appBestanden', 'berichtBestand', 'appBestandBron', 'appBestandShasVul', 'appBestandSha'].map(fn),
  "function appSha(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }",
  "function appLeesJson(f, standaard) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return standaard; } }",
  "function shaCacheGrootte() { return typeof appShaCache === 'undefined' ? -1 : appShaCache.size; }",   // const in een vm-script staat niet op ctx
].join('\n');
let leest = 0;
const fsTel = Object.assign({}, fs, { promises: Object.assign({}, fs.promises, { open: function () { leest++; return fs.promises.open.apply(fs.promises, arguments); } }) });
const ctx = { fs: fsTel, path, crypto, Buffer, Date, JSON, Math, Number, String, Set, Map, Object, Array, Promise, console,
  appStaat: { tellers: {} }, IDX: {}, FOUTEN: [],
  logError: function (w, e) { ctx.FOUTEN.push(w + ': ' + (e && e.message)); },
  berichtIndex: function () { return ctx.IDX; },
  berichtNaElkaar: function (id, f) { return f(); },
  berichtStuur: function (res, st, obj) { res.st = st; res.obj = obj; },
  appStuur: function (res, st, obj) { res.st = st; res.obj = obj; },
  appWeiger: function (res, st, f) { res.st = st; res.obj = { ok: false, fout: f }; },
  appTeller: function () { return true; },
  appWerkvoorraad: async function () { return { items: [] }; } };
vm.createContext(ctx);
try { vm.runInContext(code, ctx); } catch (e) { toets('blokken laden', false, String(e)); }
const R = function () { return { _app: {} }; };
const hex = function () { return crypto.randomBytes(8).toString('hex'); };
const sha16 = function (b) { return crypto.createHash('sha256').update(b).digest('hex').slice(0, 16); };
async function lijst() { ctx.appStaat.bestandenIndex = null; const res = R(); await ctx.appBestanden({}, res); return res; }
(async function () {
  try {
    const X = crypto.randomBytes(3000), Y = Buffer.concat([X.subarray(0, 2999), Buffer.from([X[2999] ^ 1])]);   // één byte anders
    const jobs = [hex(), hex(), hex()];
    [X, X, Y].forEach(function (inhoud, i) {
      const out = path.join(W, 'io', jobs[i], 'out'); fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'Betaallijst POT december.csv'), inhoud);
      ctx.appBewaar(jobs[i], out, { soort: 'agent', label: 'machinekamer:wv1 proef ' + i, ok: true, op: Date.now() - (3 - i) * 60e3 });
    });
    // b: oude klus zonder sha in meta
    const oud = hex(), dag = new Date().toISOString().slice(0, 10), Z = Buffer.from('oude inhoud\n');
    fs.mkdirSync(path.join(DIR, dag, oud, 'b'), { recursive: true });
    fs.writeFileSync(path.join(DIR, dag, oud, 'b', '1'), Z);
    fs.writeFileSync(path.join(DIR, dag, oud, 'meta.json'), JSON.stringify({ job_id: oud, soort: 'beurt', kanaal: 'hoofd', app: true, label: null, ok: true,
      op: new Date(Date.now() - 3600e3).toISOString(), bestanden: [{ n: 1, naam: 'oud.txt', grootte: Z.length }, { n: 2, naam: 'weg.txt', grootte: 4 }], overgeslagen: 0, vol: false, rapport: false }));
    // c: bericht met dezelfde (binaire) bytes als agent 0
    const ber = hex(), t = new Date().toISOString();
    ctx.IDX[ber] = { t: t, kanaal: 'hoofd', bron: 'briefing' };
    let res = R(); await ctx.berichtBestand(res, { id: ber, naam: 'Betaallijst kopie.csv', base64: X.toString('base64') });
    const bm = JSON.parse(fs.readFileSync(path.join(DIR, t.slice(0, 10), ber, 'meta.json'), 'utf8'));
    res = await lijst();
    const L = res.obj && res.obj.items || [];
    const van = function (j) { return L.find(function (x) { return x.job_id === j; }); };
    const s = jobs.map(function (j) { const k = van(j); return k && k.bestanden[0] && k.bestanden[0].sha; });
    toets('a1 lijst 200 met 5 klussen', res.st === 200 && L.length === 5, res.obj);
    toets('a2 sha = begin van sha256 van de bytes (16 hex)', s[0] === sha16(X) && /^[0-9a-f]{16}$/.test(s[0]), s);
    toets('a3 identieke inhoud = zelfde sha', s[0] === s[1], s);
    toets('a4 één byte anders = andere sha', s[2] === sha16(Y) && s[2] !== s[0], s);
    const ko = van(oud);
    toets('b1 oude klus zonder sha in meta krijgt een sha', ko && ko.bestanden[0].sha === sha16(Z), ko);
    toets('d1 onleesbaar bestand: geen sha-veld, wel in de lijst', ko && ko.bestanden.length === 2 && !('sha' in ko.bestanden[1]), ko);
    const kb = van(ber);
    toets('c1 bericht: sha van de bytes = die van de agent (niet de oude meta-sha)', kb && kb.bestanden[0].sha === s[0] && bm.bestanden[0].sha.slice(0, 16) !== s[0], [kb, bm.bestanden[0].sha]);
    toets('c2 sha-veld lekt geen volledige hash', L.every(function (k) { return k.bestanden.every(function (b) { return !b.sha || b.sha.length === 16; }); }));
    // e: cache
    const voor = leest;
    res = await lijst();
    toets('e1 tweede lijst leest geen bestand opnieuw (alleen het onleesbare probeert het weer)', leest - voor <= 1, leest - voor);
    fs.rmSync(path.join(DIR, dag, jobs[2]), { recursive: true, force: true });
    res = await lijst();
    toets('e2 opgeruimde klus uit de lijst en uit de cache', res.obj.items.length === 4 && ctx.shaCacheGrootte() === 4, [res.obj.items.length, ctx.shaCacheGrootte()]);
    toets('f1 geen fouten gelogd', !ctx.FOUTEN.length, ctx.FOUTEN);
  } catch (e) { toets('onverwachte fout', false, String(e && e.stack || e)); }
  fs.rmSync(W, { recursive: true, force: true });
  console.log(`\n${goed} groen, ${fout} rood`);
  process.exit(fout ? 1 : 0);
})();
JS
