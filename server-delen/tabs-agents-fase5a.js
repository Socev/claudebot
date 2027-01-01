'use strict';
// server-delen/tabs-agents-fase5a.js — uit server.js geknipt (regels 10296–10595 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODE_APPS, CODE_IDS, IO, appLeesJson, appSbRpc, appStaat, appStandaard, crypto, fs, logError, path, saveAgents, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, klusTitels, teLezenMod
// ── fase 5a: tabs Agents en Bestanden (wv98, 8-10-2026; bouwplan § 4.7 en § 4.9) ──
// Bestanden: wat Socev in out/ zet bij een beurt in het hoofdkanaal of de machinekamer (Telegram of app) of bij een
// achtergrondagent, verhuist vóór het wissen van io/<job> naar APP_BESTANDEN_DIR/<datum>/<job>/ (rename, zelfde schijf),
// 30 dagen. Inhoud als b/<n> (de naam staat alleen in meta.json: geen paden uit de agent in het bestandssysteem).
// Agentrapporten: alleen van de routes machinekamer: en david: (die krijgt David toch al ongefilterd); route socev (de
// default) is bronmateriaal dat Socev eerst weegt (skill achtergrondagent § 3b), dus geen rapport in de app.
// Alles fail-open: een schrijffout raakt nooit de beurt, de agent of zijn rapport aan n8n.
const APP_BESTANDEN_DIR = process.env.APP_BESTANDEN_DIR || appStandaard('/opt/data/app-bestanden', 'app-bestanden');
const APP_BESTANDEN_MS = 30 * 24 * 3600 * 1000;
const APP_BESTANDEN_JOB_MAX = 25;                          // bestanden per beurt of agent
const APP_BESTANDEN_JOB_BYTES = 250 * 1024 * 1024;         // wv5228: gelijk aan een bericht van David naar de pod (was 100 MB)
const APP_BESTANDEN_TOTAAL_BYTES = 5 * 1024 * 1024 * 1024; // daarboven bewaart de pod niets nieuws (rapporten wel)
const APP_BESTAND_MAX = 20 * 1024 * 1024;                  // gelijk aan MAX_FILE; base64 door het doorgeefluik (in één antwoord of verzoek)
// wv5228 (David 26-12-2026: "waar is die zip? In werkbestanden staat simpelweg dat hij het niet bewaard heeft"): een bestand van 39 MB viel stil
// weg op de grens van 20 MB. Bewaren mag nu tot 200 MB (zoals wat David zelf stuurt, wv3224); boven APP_BESTAND_MAX haalt de app het op in
// stukken: GET /app/bestand/<job>/<n>/<i>/<k> (ovis-code-fase.js). Een stuk is een veelvoud van 3 bytes. Zelfde getallen in WORKSPACES.vault.hint.
const APP_BESTAND_GROOT_MAX = 200 * 1024 * 1024;
const APP_BESTAND_DEEL = 6 * 1024 * 1024;
const APP_RAPPORT_MAX = 200 * 1024;
const APP_BESTAND_PER_UUR = 120;
const APP_KANAAL_VAN_CHAT = { '40687': 'hoofd', 'telegram-debug': 'machinekamer', 'cijfer-meester': 'cijfer-meester', 'ovis-nza': 'ovis-nza' };   // wv200: alleen de app gebruikt die sessie
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { APP_KANAAL_VAN_CHAT[CODE_APPS.SESSIE_VOOR + id] = CODE_APPS.KANAAL_VOOR + id; });   // wv3227
const APP_JOB_RE = /^[a-f0-9]{16}$/;
const APP_DAG_RE = /^\d{4}-\d{2}-\d{2}$/;

function appRoute(label) {
  const m = /^\s*(machinekamer|david|socev)\s*:/i.exec(String(label || ''));
  return m ? m[1].toLowerCase() : 'socev';
}
// Label zonder prefix, werkvoorraadnummer en streepjes: "machinekamer:wv92 app-layout" -> "app layout".
function appLabelGewoon(l) {
  return String(l || '').replace(/^\s*(machinekamer|socev|david)\s*:\s*/i, '').replace(/^wv\d+[\s:-]+/i, '').replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 120) || 'naamloze klus';
}
// wv5480 (David 1-1-2027): de naam van een klus op elk scherm = de titel uit klus-titels.js; zonder titel de samenvatting zonder aanhef, anders
// het label. w = rij van de werkvoorraad (of null), a = {job_id, label} uit het agentregister of een bewaard rapport.
function appKlusNaam(w, a, max) {
  const T = typeof S.klusTitels !== 'undefined' ? S.klusTitels : null;
  const t = (T && ((w && T.voorRij(w.id)) || (a && T.voorJob(a.job_id)))) || null;
  if (t) return t;
  const s = w && w.samenvatting ? String(w.samenvatting).replace(/^\s*(?:Wens van|Doorgegeven door) David:\s*/i, '').trim() : '';
  return s ? s.slice(0, max || 200) : appLabelGewoon((w && w.label) || (a && a.label));
}
function appVeiligeNaam(n, gehad) {
  let naam = path.basename(String(n || '')).replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 120) || 'bestand';
  if (naam === '.' || naam === '..') naam = 'bestand';
  const punt = naam.lastIndexOf('.');
  const stam = punt > 0 ? naam.slice(0, punt) : naam, ext = punt > 0 ? naam.slice(punt) : '';
  let kand = naam, i = 2;
  while (gehad.has(kand.toLowerCase())) kand = stam + ' (' + (i++) + ')' + ext;
  gehad.add(kand.toLowerCase());
  return kand;
}
function appBewaarKandidaten(outdir) {
  const uit = [], stapel = [outdir];
  while (stapel.length && uit.length < 500) {
    const cur = stapel.pop();
    let namen;
    try { namen = fs.readdirSync(cur); } catch (e) { continue; }
    namen.sort();
    for (const n of namen) {
      if (cur === outdir && n === APP_VERSIE_BESTAND) continue;   // wv4895: de versie-opgave van de maker is geen werkbestand
      const fp = path.join(cur, n);
      let st;
      try { st = fs.lstatSync(fp); } catch (e) { continue; }
      if (st.isSymbolicLink()) continue;   // nooit een koppeling volgen (zou een bestand buiten out/ kunnen zijn)
      if (st.isDirectory()) stapel.push(fp);
      else if (st.isFile()) uit.push({ pad: fp, naam: n, grootte: st.size });
    }
  }
  return uit;
}
// wv3061 (Werkbestanden, "Van wie"): herkomst van een bewaarde klus. machinekamer = agent met label machinekamer… of kanaal machinekamer
// (beurt of bericht van de machinekamer); studio = soort studio; de rest (hoofdkanaal, Cijfer-Meester, david:-agents) socev.
function appBestandBron(m) {
  if (!m) return 'socev';
  if (m.soort === 'studio') return 'studio';
  if (m.kanaal === 'machinekamer') return 'machinekamer';
  if (m.soort === 'agent' && /^\s*machinekamer/i.test(String(m.label || ''))) return 'machinekamer';
  return 'socev';
}
// wv3061: titel van een beurt in Werkbestanden = het begin van Davids eigen bericht: eerste regel met tekst, zonder markeringen van het
// systeem ([AUTO], [APP], [Systeem: …] e.d.) en zonder opmaaktekens, hooguit 80 tekens platte tekst; niets bruikbaars = null.
const APP_BEURT_LABEL_MAX = 80;
function appBeurtLabel(t) {
  if (typeof t !== 'string' || !t.trim()) return null;
  const merk = /^\s*\((?:getypt|knop)\)\s*|^\s*\[(?:KNOP|APP|AUTO|REPLY OP VRAAG|ANTWOORD\s*OP|FILES-PORTAAL|MACHINEKAMER|Systeem|WERKVOORRAAD|HEARTBEAT|OPEN)\b[^\]\n]*\]?\s*/i;
  const regels = String(t).replace(/\p{Cf}/gu, '').normalize('NFKC').split(/\r?\n/);
  for (let r of regels) {
    for (let i = 0; i < 5 && merk.test(r); i++) r = r.replace(merk, '');
    r = r.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, ' ').replace(/[*_`#>~|]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!r || /^[-–—=.…\s]+$/.test(r)) continue;
    const tekens = Array.from(r);
    if (tekens.length <= APP_BEURT_LABEL_MAX) return r;
    const kort = tekens.slice(0, APP_BEURT_LABEL_MAX - 1).join(''), heel = kort.replace(/\s+\S*$/, '');   // liefst op een woordgrens
    return (Array.from(heel).length >= 40 ? heel : kort).trim() + '…';
  }
  return null;
}
// wv4895 (David 17-12 "Versioning": de laatste zien, met geschiedenis en wat er gewijzigd is): de maker zegt in zijn uitvoermap welk eerder
// werkbestand hij vervangt of intrekt, ook bij een andere naam of uit een ander gesprek (naamgelijkheid alleen is te zwak; 17-12 was juist
// het nieuwere bestand het foute). Bestand .werkbestanden.json in de bovenste map van out/:
//   {"vervangt":[{"naam":"<oude naam>","door":"<nieuwe naam>"}],"intrekken":[{"naam":"<naam>","reden":"<kort>"}]}
// Een regel mag ook een kale naam zijn; optioneel "job" (16 hex) kiest precies één klus. De pod lost elke regel bij het bewaren op tegen de
// zichtbare werkbestanden (het jongste eerdere bestand met die naam, hoofdletterongevoelig; zonder extensie alleen als dat eenduidig is) en
// zet het resultaat als versies in meta.json. Niet gevonden = de regel blijft met doel null (de app zegt dat eerlijk) + logregel. Fail-open:
// kapot of te groot = geen koppeling, de bewaring gaat door, met versie_fout in meta.json (Codex MOET 1: niet stil; de app zet een rode regel
// bij die klus). De app rekent er de versieketen mee uit (src/werkbestanden.ts stukkenVan).
const APP_VERSIE_BESTAND = '.werkbestanden.json';   // ook in collectFiles (derde-brein-gemini.js): niet als bijlage in het gesprek
const APP_VERSIE_MAX_BYTES = 16 * 1024, APP_VERSIE_MAX = 20;
const appVersieTekst = function (x, max) { return typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''; };
// Uit: { regels: [...], fout: null | '<wat er mis was>' }. Geen bestand = geen regels, geen fout.
function appVersieLees(outdir) {
  const p = path.join(outdir, APP_VERSIE_BESTAND);
  const mis = function (f) { logError('app-versie', new Error(APP_VERSIE_BESTAND + ': ' + f)); return { regels: [], fout: f }; };
  let tekst;
  try {
    const st = fs.lstatSync(p);
    if (!st.isFile()) return mis('geen gewoon bestand');
    if (st.size > APP_VERSIE_MAX_BYTES) return mis('te groot (' + st.size + ' bytes)');
    const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { tekst = fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
  } catch (e) { if (e && e.code === 'ENOENT') return { regels: [], fout: null }; return mis('onleesbaar'); }
  let j;
  try { j = JSON.parse(String(tekst).replace(/^\uFEFF/, '')); } catch (e) { return mis('geen geldige JSON'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return mis('geen object met vervangt of intrekken');
  const uit = [];
  [['vervangt', 'vervangt'], ['intrekken', 'intrekken'], ['ingetrokken', 'intrekken']].forEach(function (sk) {
    let l = j[sk[0]];
    if (l == null) return;
    if (!Array.isArray(l)) l = [l];
    l.forEach(function (r) {
      if (uit.length >= APP_VERSIE_MAX) return;
      const o = typeof r === 'string' ? { naam: r } : (r && typeof r === 'object' ? r : null);
      const naam = o ? path.basename(appVersieTekst(o.naam, 160)) : '';
      if (!naam) return;
      uit.push({ soort: sk[1], naam: naam, door: o.door ? path.basename(appVersieTekst(o.door, 160)) : null,
        job: typeof o.job === 'string' && APP_JOB_RE.test(o.job) ? o.job : null, reden: appVersieTekst(o.reden, 200) || null });
    });
  });
  if (!uit.length) return mis('geen bruikbare regel (vervangt of intrekken met een naam)');
  return { regels: uit, fout: null };
}
// Het jongste eerdere zichtbare bestand met die naam (exact, hoofdletterongevoelig; zonder extensie: de stam, alleen als die in de jongste
// klus maar één bestand aanwijst). Nooit een bestand van deze klus zelf, nooit een verwijzing, nooit iets van na deze klus.
function appVersieDoel(r, jobId, opMs, items) {
  const naam = r.naam.toLowerCase(), stamZoek = !/\.[a-z0-9]{1,8}$/i.test(r.naam);
  let exact = null, stam = [];
  for (const m of items) {
    if (!m || m.job_id === jobId || (r.job && m.job_id !== r.job) || !Array.isArray(m.bestanden)) continue;
    const t = Date.parse(m.op);
    if (!(t <= opMs)) continue;
    for (const b of m.bestanden) {
      if (!b || b.van || !Number.isInteger(b.n)) continue;
      const bn = String(b.naam || '').toLowerCase();
      if (bn === naam) { if (!exact || t > exact.t) exact = { t: t, job_id: m.job_id, n: b.n, naam: b.naam }; }
      else if (stamZoek && bn.replace(/\.[^.]+$/, '') === naam) stam.push({ t: t, job_id: m.job_id, n: b.n, naam: b.naam });
    }
  }
  if (exact) return exact;
  if (!stam.length) return null;
  const jongst = Math.max.apply(null, stam.map(function (x) { return x.t; }));
  const top = stam.filter(function (x) { return x.t === jongst; });
  return top.length === 1 ? top[0] : null;
}
// door = welk bestand van deze klus de vervanger is: de opgegeven naam, anders het enige bestand, anders het enige met dezelfde extensie
function appVersieDoor(r, lijst, doelNaam) {
  if (r.soort !== 'vervangt' || !lijst.length) return null;
  if (r.door) { const d = lijst.find(function (b) { return b.naam.toLowerCase() === r.door.toLowerCase(); }); if (d) return d.n; }
  if (lijst.length === 1) return lijst[0].n;
  const ext = (/\.[^.]+$/.exec(String(doelNaam || r.naam)) || [''])[0].toLowerCase();
  const zelfde = ext ? lijst.filter(function (b) { return b.naam.toLowerCase().endsWith(ext); }) : [];
  return zelfde.length === 1 ? zelfde[0].n : null;
}
function appVersieOplos(regels, jobId, opMs, lijst) {
  if (!regels.length) return [];
  let items = [];
  try { items = appBestandenZichtbaar(appBestandenIndex()); } catch (e) { logError('app-versie', e); }
  return regels.map(function (r) {
    const d = appVersieDoel(r, jobId, opMs, items);
    const v = { soort: r.soort, naam: r.naam, doel: d ? { job_id: d.job_id, n: d.n, naam: d.naam } : null, door_n: appVersieDoor(r, lijst, d && d.naam), reden: r.reden };
    if (!d) { try { schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-versie-onbekend', job_id: jobId, versie: r.soort, naam: r.naam, job: r.job })); } catch (e) { /* log is bijzaak */ } }
    return v;
  });
}
// wv5142 (David 14-9-2026: "als ik je iets geef, moet je het ALTIJD opslaan"): wat David in een gesprek meestuurt stond in io/<job>/in en
// verdween met de beurt; een pad dat Socev in de box of in een klus zette was dan al weg (25-12: twee bestanden kwijt). De map in/ verhuist
// daarom bij de start van de beurt in zijn geheel (rename, geen extra schijfruimte) naar APP_BESTANDEN_DIR/<dag>/<job>/in, en Socev krijgt
// dát pad als invoermap. Zelfde 30 dagen en opruiming als de rest (appBestandenOpruim); geen meta.json, dus niets erbij in Werkbestanden.
// Eigen teller met dezelfde grens als uitvoer: invoer en uitvoer verdringen elkaar niet. Alleen lezen (bestand 0400, map
// 0500: ook niet per ongeluk te vervangen via een tijdelijk bestand, Codex-review); de opruiming zet de map eerst weer open.
// Uit: null = geen invoer; {map, aantal} = bewaard; {map: null, aantal} = niet gelukt, de beurt gaat door met io/<job>/in.
const APP_INVOER_TOTAAL_BYTES = APP_BESTANDEN_TOTAAL_BYTES;
function appInvoerBytes(map) {
  let som = 0;
  try { fs.readdirSync(map).forEach(function (n) { const st = fs.lstatSync(path.join(map, n)); if (st.isFile()) som += st.size; }); } catch (e) { /* geen in/ */ }
  return som;
}
function appInvoerBewaar(jobId, indir) {
  let namen = [];
  try { if (fs.lstatSync(indir).isDirectory()) namen = fs.readdirSync(indir); } catch (e) { /* geen map = geen invoer */ }
  if (!namen.length) return null;
  try {
    if (!APP_JOB_RE.test(String(jobId))) throw new Error('job-id onbekend');
    if (!appStaat.bestandenGemeten) appBestandenOpruim();
    const grootte = appInvoerBytes(indir);
    if ((appStaat.invoerTotaal || 0) + grootte > APP_INVOER_TOTAAL_BYTES) throw new Error('invoeropslag vol (' + Math.round((appStaat.invoerTotaal || 0) / 1048576) + ' MB)');
    const job = path.join(APP_BESTANDEN_DIR, new Date().toISOString().slice(0, 10), String(jobId)), map = path.join(job, 'in');
    fs.mkdirSync(job, { recursive: true, mode: 0o700 });
    fs.renameSync(indir, map);
    appStaat.invoerTotaal = (appStaat.invoerTotaal || 0) + grootte;
    try { namen.forEach(function (n) { fs.chmodSync(path.join(map, n), 0o400); }); fs.chmodSync(map, 0o500); } catch (e) { logError('app-invoer-rechten', e); }
    return { map: map, aantal: namen.length };
  } catch (e) { logError('app-invoer', e); return { map: null, aantal: namen.length }; }
}
// De regel achter de vaste mapregel (WORKSPACES.<ws>.hint) in de prompt van de beurt.
function appInvoerRegel(b) {
  if (!b) return '';
  return b.map ? '\n[Systeem: de bestanden in de invoermap blijven daar na deze beurt nog 30 dagen staan (alleen lezen; bewerk een kopie). Moet een klus of een latere beurt ' +
    'ermee verder, geef dan het volledige pad in die map door.]'
    : '\n[Systeem: de bestanden in de invoermap konden niet voor later bewaard worden; die map verdwijnt na deze beurt. Geef dat pad niet door aan een klus. Is het bestand ' +
    'later nog nodig, zeg David dan dat het bewaren niet lukte.]';
}
// wv5228: wat van de uitvoer bewaard wordt en wat niet, met de reden in gewone taal. Eén plek: appBewaar verhuist ernaar, appBewaarNoot zegt het
// in het antwoord. Puur (kand = appBewaarKandidaten, totaal = wat er al bewaard is).
function appBewaarPlan(kand, totaalNu) {
  const mee = [], weg = [], vol = kand.length > 0 && totaalNu > APP_BESTANDEN_TOTAAL_BYTES;
  let som = 0;
  for (const k of kand) {
    const reden = vol ? 'de opslag is vol' : k.grootte > APP_BESTAND_GROOT_MAX ? 'groter dan ' + (APP_BESTAND_GROOT_MAX >> 20) + ' MB'
      : mee.length >= APP_BESTANDEN_JOB_MAX ? 'meer dan ' + APP_BESTANDEN_JOB_MAX + ' bestanden in één keer'
      : som + k.grootte > APP_BESTANDEN_JOB_BYTES ? 'samen meer dan ' + (APP_BESTANDEN_JOB_BYTES >> 20) + ' MB' : null;
    if (reden) { weg.push({ naam: k.naam, grootte: k.grootte, reden: reden }); continue; }
    mee.push(k); som += k.grootte;
  }
  return { mee: mee, weg: weg, vol: vol };
}
// out/ en zijn ouder moeten echte mappen zijn, geen koppeling (Fable-review wv98 B1)
function appUitmapEcht(outdir) {
  try { return fs.lstatSync(outdir).isDirectory() && fs.lstatSync(path.dirname(outdir)).isDirectory(); } catch (e) { return false; }
}
// wv5228: vóór het antwoord klaar is (de bewaring zelf volgt in de finally): groot = bestanden die wel bewaard worden maar te groot zijn om in
// r.files mee te reizen (collectFiles, MAX_FILE), tekst = regels voor onder het antwoord ('' = niets te melden). Gooit nooit.
function appBewaarNoot(outdir, agent) {
  try {
    if (!appUitmapEcht(outdir)) return { groot: [], tekst: '' };
    if (!appStaat.bestandenGemeten) appBestandenOpruim();
    const plan = appBewaarPlan(appBewaarKandidaten(outdir), appStaat.bestandenTotaal || 0);
    const mb = function (b) { return b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' kB'; };
    const noem = function (x) { return '"' + appVeiligeNaam(x.naam, new Set()) + '" (' + mb(x.grootte) + ')'; };
    const groot = plan.mee.filter(function (k) { return k.grootte > APP_BESTAND_MAX; }).map(function (k) { return { naam: k.naam, grootte: k.grootte }; });
    const regels = [];
    if (agent) groot.forEach(function (g) { regels.push(noem(g) + ' is te groot voor een knop onder dit bericht; het staat in Werkbestanden.'); });
    plan.weg.slice(0, 5).forEach(function (x) { regels.push('Let op: ' + noem(x) + ' is niet bewaard, ' + x.reden + '.'); });
    if (plan.weg.length > 5) regels.push('Let op: nog ' + (plan.weg.length - 5) + ' bestanden zijn om dezelfde reden niet bewaard.');
    if (plan.weg.length && !plan.vol) regels.push('Vraag me het kleiner te maken of op te delen.');
    return { groot: groot, tekst: regels.join('\n') };
  } catch (e) { logError('app-bewaar-noot', e); return { groot: [], tekst: '' }; }
}
// wv5358: een GitHub-link naar een release-bestand wordt het bestand in de app (bestandslink.js). outdir = de uitvoermap van een klus die nog
// niet bewaard is (zelfde plan en dus hetzelfde nummer als appBewaar straks geeft); zonder outdir de bewaarde klus zelf. Gooit nooit.
function appBestandLinks(tekst, jobId, outdir) {
  try {
    if (typeof tekst !== 'string' || !/github\.com\/Socev\//i.test(tekst)) return { tekst: tekst, ontbreekt: [] };
    let lijst = [];
    const job = APP_JOB_RE.test(String(jobId || '')) ? String(jobId) : null;
    if (job && outdir) { if (appUitmapEcht(outdir)) lijst = appBewaarPlan(appBewaarKandidaten(outdir), appStaat.bestandenTotaal || 0).mee.map(function (k, i) { return { n: i + 1, naam: k.naam }; }); }
    else if (job) { const m = appBewaardVan(job); lijst = (m && m.bestanden) || []; }
    return require(path.join(__dirname, 'bestandslink.js')).vervang(tekst, job, lijst);
  } catch (e) { logError('app-bestandslink', e); return { tekst: tekst, ontbreekt: [] }; }
}
// Aangeroepen in de finally van processJob/processAgent, vóór io/<job> wordt gewist. Synchroon (rename is direct).
function appBewaar(jobId, outdir, meta) {
  try {
    if (!APP_JOB_RE.test(String(jobId))) return null;
    const rapport = (typeof meta.rapport === 'string' && meta.rapport.trim()) ? meta.rapport : null;
    // out/ en zijn ouder moeten echte mappen zijn, geen koppeling: rename zou anders bestanden van elders VERPLAATSEN
    // (collectFiles kopieerde alleen; Fable-review wv98 B1).
    const echteMap = appUitmapEcht(outdir);
    if (!appStaat.bestandenGemeten) appBestandenOpruim();   // totaal pas bekend na de eerste telling (review K5)
    const plan = appBewaarPlan(echteMap ? appBewaarKandidaten(outdir) : [], appStaat.bestandenTotaal || 0);   // wv5228
    const kand = plan.mee, vol = plan.vol;
    let overgeslagen = plan.weg.length;
    const opgave = echteMap ? appVersieLees(outdir) : { regels: [], fout: null };   // wv4895: ook een klus die alleen iets intrekt wordt bewaard
    const versieRegels = opgave.regels;
    if (!kand.length && !plan.weg.length && !rapport && !versieRegels.length && !opgave.fout) return null;   // wv5228: ook 'alles te groot' laat een spoor na
    // wv364: een gesneuvelde agent krijgt zijn eigen eindtijd (map, sortering én de 30 dagen tellen vanaf dan, niet vanaf nu)
    const op = (meta.op > 0 && meta.op <= Date.now()) ? new Date(meta.op) : new Date();
    const dir = path.join(APP_BESTANDEN_DIR, op.toISOString().slice(0, 10), jobId);
    fs.mkdirSync(path.join(dir, 'b'), { recursive: true, mode: 0o700 });
    const lijst = [], gehad = new Set();
    let totaal = 0;
    for (const k of kand) {
      const n = lijst.length + 1, doel = path.join(dir, 'b', String(n));
      try { fs.renameSync(k.pad, doel); }
      catch (e) { if (e && e.code === 'EXDEV') fs.copyFileSync(k.pad, doel); else { overgeslagen++; logError('app-bewaar', e); continue; } }
      try { fs.chmodSync(doel, 0o600); } catch (e) {}
      lijst.push({ n: n, naam: appVeiligeNaam(k.naam, gehad), grootte: k.grootte });
      totaal += k.grootte;
    }
    if (rapport) fs.writeFileSync(path.join(dir, 'rapport.md'), rapport.slice(0, APP_RAPPORT_MAX), { mode: 0o600 });
    // wv707: soort studio = resultaat uit de tab Studio (studio.js), met flow/motor/kosten/duur in m.studio (geen prompttekst)
    const m = { job_id: jobId, soort: meta.soort === 'agent' ? 'agent' : meta.soort === 'studio' ? 'studio' : 'beurt', kanaal: meta.kanaal || null, app: !!meta.app,
      label: meta.label ? String(meta.label).slice(0, 160) : null, ok: meta.ok === undefined ? null : !!meta.ok, op: op.toISOString(),
      bestanden: lijst, overgeslagen: overgeslagen, vol: vol, rapport: !!rapport };
    if (plan.weg.length) m.weg = plan.weg.slice(0, 25).map(function (x) { return { naam: appVeiligeNaam(x.naam, new Set()), grootte: x.grootte, reden: x.reden }; });   // wv5228: welke, en waarom
    if (meta.na_herstart) m.na_herstart = true;
    if (versieRegels.length) { try { m.versies = appVersieOplos(versieRegels, jobId, op.getTime(), lijst); } catch (e) { logError('app-versie', e); m.versie_fout = 'niet op te lossen'; } }   // wv4895
    if (opgave.fout) m.versie_fout = opgave.fout;
    if (m.soort === 'studio' && meta.studio && typeof meta.studio === 'object') m.studio = { flow: String(meta.studio.flow || '').slice(0, 60),
      motor: String(meta.studio.motor || '').slice(0, 20), kosten: Number(meta.studio.kosten) || 0, duur_s: Number(meta.studio.duur_s) || 0 };
    const tmp = path.join(dir, 'meta.json.nieuw');
    fs.writeFileSync(tmp, JSON.stringify(m), { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, 'meta.json'));
    appStaat.bestandenTotaal = (appStaat.bestandenTotaal || 0) + totaal;
    appStaat.bestandenIndex = null;
    return m;
  } catch (e) { logError('app-bewaar', e); return null; }
}
// wv364: één ingang voor de bewaring van een AGENT: de finally van processAgent, de wees-aflevering, de tussenstand na een
// herstart (naHerstartTussenstand) en gesneuvelde agents (appGesneuveldRonde). Rapport alleen bij route machinekamer:/david:
// (§ 4.7). Idempotent per job via de registervlag app_bewaard: een tweede aanroep doet niets (en zou anders de meta van
// dezelfde dag overschrijven met een lege lijst). naHerstart: meta.json krijgt na_herstart, eindtijd = entry.ended.
function appBewaarAgent(jobId, entry, outdir, rapport, ok, naHerstart) {
  if (entry && entry.app_bewaard) return null;
  const route = appRoute(entry && entry.label);
  // wv4175 (3C75): alleen het merkje van de slotregel (woord + plek, geen rapporttekst) in het register, ook voor route socev (waarvan de
  // tekst bewust niet bewaard wordt); Te lezen leest het via slotVan. try: het herstartpad kan vóór het laden van te-lezen.js lopen.
  if (entry) { try { entry.slot = ok === false ? { merk: 'mislukt', plek: null } : (S.teLezenMod && typeof rapport === 'string' ? S.teLezenMod.slotregel(rapport) : null) || undefined; } catch (e) { /* geen merkje */ } }
  const m = appBewaar(jobId, outdir, { soort: 'agent', label: entry && entry.label, ok: ok,
    rapport: (route === 'machinekamer' || route === 'david') ? rapport : null,
    na_herstart: !!naHerstart, op: naHerstart && entry ? entry.ended : null });
  if (entry) { entry.app_bewaard = new Date().toISOString(); try { saveAgents(); } catch (e) { logError('app-bewaar', e); } }
  return m;
}
// wv364 (K4 uit wv98): een agent die bij een containerherstart sneuvelde zonder tussenstand (status afgebroken-containerherstart,
// geen voorlopig: dat doet naHerstartTussenstand) liet zijn out/ liggen tot niemand. Elke wees-ronde (30 s, alleen als
// primair) verhuist die alsnog met appBewaar, zonder rapport (er is geen eindtekst). Rust-eis: de jongste wijziging in out/
// is minstens APP_GESNEUVELD_RUST_MS oud, zodat een agent die toch nog leeft (weesLeeft is fail-closed) niet halverwege wordt
// leeggehaald. Alleen eindtijden binnen de bewaartermijn; de jobmap zelf blijft staan (zoals voorheen; in/ is van niemand).
const APP_GESNEUVELD_RUST_MS = 10 * 60 * 1000;
function appGesneuveldRonde(nu) {
  nu = nu || Date.now();
  for (const id in S.agentsReg) {
    const a = S.agentsReg[id];
    if (!a || a.status !== 'afgebroken-containerherstart' || a.voorlopig || a.app_bewaard || !APP_JOB_RE.test(id)) continue;
    if (!(a.ended > 0) || nu - a.ended > APP_BESTANDEN_MS) continue;
    const outdir = path.join(IO, id, 'out');
    let kand = [];
    try { if (fs.lstatSync(outdir).isDirectory()) kand = appBewaarKandidaten(outdir); } catch (e) {}
    if (kand.length) {
      // jongste wijziging: bestanden én hun mappen (aanmaken/hernoemen raakt de map ook bij een bestand met oude mtime; Fable K7)
      let jongst = 0;
      const paden = new Set([outdir]);
      kand.forEach(function (k) { paden.add(k.pad); paden.add(path.dirname(k.pad)); });
      paden.forEach(function (p) { try { jongst = Math.max(jongst, fs.lstatSync(p).mtimeMs); } catch (e) {} });
      if (nu - jongst < APP_GESNEUVELD_RUST_MS) continue;
      // Opslag boven de grens: geen vlag, dus na het uurlijkse opruimen opnieuw (Fable M1 wv364)
      if (appStaat.bestandenGemeten && appStaat.bestandenTotaal > APP_BESTANDEN_TOTAAL_BYTES) continue;
    }
    const m = appBewaarAgent(id, a, outdir, null, false, true);
    if (m || kand.length) schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-gesneuveld', job_id: id,
      bestanden: m ? m.bestanden.length : 0, overgeslagen: m ? m.overgeslagen : kand.length, fout: m ? null : 'niet bewaard (zie fouten)' }));
  }
}
// Index van wat er bewaard is (jongste eerst); 20 s in het geheugen, leeggemaakt bij elke nieuwe bewaring of opruiming.
function appBestandenIndex() {
  const nu = Date.now();
  if (appStaat.bestandenIndex && nu - appStaat.bestandenIndex.op < 20000) return appStaat.bestandenIndex.items;
  const items = [];
  let dagen = [];
  try { dagen = fs.readdirSync(APP_BESTANDEN_DIR).filter(function (d) { return APP_DAG_RE.test(d); }).sort().reverse(); }
  catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
  for (const d of dagen) {
    let jobsIn = [];
    try { jobsIn = fs.readdirSync(path.join(APP_BESTANDEN_DIR, d)).filter(function (j) { return APP_JOB_RE.test(j); }); } catch (e) { continue; }
    for (const j of jobsIn) {
      const m = appLeesJson(path.join(APP_BESTANDEN_DIR, d, j, 'meta.json'), null);
      if (!m || m.job_id !== j || nu - Date.parse(m.op) > APP_BESTANDEN_MS) continue;
      m.dag = d;
      items.push(m);
    }
  }
  items.sort(function (a, b) { return String(b.op).localeCompare(String(a.op)); });
  appStaat.bestandenIndex = { op: nu, items: items };
  return items;
}
// Lezen zonder een koppeling te volgen (defence-in-depth; review K1).
async function appLeesEcht(p, enc) {
  const fh = await fs.promises.open(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return await fh.readFile(enc ? { encoding: enc } : undefined); } finally { await fh.close(); }
}
function appBewaardVan(jobId) {
  if (!APP_JOB_RE.test(String(jobId))) return null;
  return appBestandenIndex().find(function (m) { return m.job_id === jobId; }) || null;
}
// wv2663 (David 7-11: "In Werkbestanden verschijnen véél bestanden dubbel"): het bericht van een agentrapport (POST /bericht met agent_job,
// daarna /bericht/bestand per bestand) bewaart een bestand dat byte voor byte al bij die agent staat niet opnieuw. In meta.json van het
// bericht staat dan {n, naam, grootte, sha, van: {job_id, n}} zonder b/<n>; de berichtkaart (GET /app/bestand/<bericht>/<n>) leest via
// appBestandPad het bestand van de agent. Werkbestanden toont alleen eigen bestanden (appBestandenZichtbaar). Is de agent-bewaring er
// niet (vol, mislukt), dan gewoon een eigen kopie zoals voorheen.
const APP_DUBBEL_MS = 10 * 60 * 1000;
const APP_DUBBEL_VOOR_MS = 12 * 3600 * 1000;
function appBestandPad(m, b) {
  if (!m || !b || !Number.isInteger(b.n)) return null;
  if (!b.van) return path.join(APP_BESTANDEN_DIR, m.dag, m.job_id, 'b', String(b.n));
  const v = b.van;
  if (!v || !APP_JOB_RE.test(String(v.job_id)) || v.job_id === m.job_id || !Number.isInteger(v.n)) return null;
  const bron = appBewaardVan(v.job_id);
  const bb = bron && Array.isArray(bron.bestanden) ? bron.bestanden.find(function (x) { return x && x.n === v.n && !x.van; }) : null;
  return bb ? path.join(APP_BESTANDEN_DIR, bron.dag, bron.job_id, 'b', String(bb.n)) : null;
}
// Het bestand van agent agentJob met precies deze inhoud (eerst op grootte, dan byte voor byte); null als er geen is.
function appZelfdeBijAgent(agentJob, inhoud) {
  if (!APP_JOB_RE.test(String(agentJob || ''))) return null;
  const bron = appBewaardVan(agentJob);
  if (!bron || bron.soort !== 'agent' || !Array.isArray(bron.bestanden)) return null;
  for (const x of bron.bestanden) {
    if (!x || x.van || !Number.isInteger(x.n) || x.grootte !== inhoud.length) continue;
    try {
      const p = path.join(APP_BESTANDEN_DIR, bron.dag, bron.job_id, 'b', String(x.n));
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size !== inhoud.length) continue;
      if (fs.readFileSync(p).equals(inhoud)) return { job_id: bron.job_id, n: x.n };
    } catch (e) { continue; }
  }
  return null;
}
// wv4892 (review Werkbestanden 17-12-2026, idee 2): inhoudshash per bewaard bestand voor de lijst, zodat de app een identieke kopie
// "zelfde als 06:01" noemt in plaats van een versienummer. sha256 van de bytes (de app krijgt de eerste 16 hextekens). Niet bij het bewaren:
// appBewaar loopt synchroon in de finally van een beurt of agent (tot 100 MB per klus). De lijst rekent wat ontbreekt één keer uit,
// asynchroon en na elkaar, en houdt het in het geheugen op pad + grootte (b/<n> wordt nooit overschreven; een opgeruimde klus valt bij de
// volgende lijst uit de cache). Zo krijgen ook klussen van vóór wv4892 een sha. Onleesbaar = geen sha (de app valt dan terug op de naam).
const appShaCache = new Map();
let appShaBezig = null;
async function appBestandShasVul(items) {
  while (appShaBezig) { try { await appShaBezig; } catch (e) { /* volgende ronde */ } }
  const ronde = (async function () {
    const nu = new Map();
    for (const m of items || []) for (const b of (m && Array.isArray(m.bestanden) ? m.bestanden : [])) {
      if (!b || b.van || !(b.grootte <= APP_BESTAND_MAX)) continue;
      const p = appBestandPad(m, b);
      if (!p) continue;
      const sleutel = p + '|' + b.grootte;
      let h = appShaCache.get(sleutel) || null;
      if (!h) { try { h = crypto.createHash('sha256').update(await appLeesEcht(p)).digest('hex'); } catch (e) { h = null; } }
      if (h) nu.set(sleutel, h);
    }
    appShaCache.clear();
    nu.forEach(function (v, k) { appShaCache.set(k, v); });
  })();
  appShaBezig = ronde;
  try { await ronde; } finally { if (appShaBezig === ronde) appShaBezig = null; }
}
function appBestandSha(m, b) {
  const p = b && !b.van ? appBestandPad(m, b) : null;
  const h = p ? appShaCache.get(p + '|' + b.grootte) : null;
  return h ? h.slice(0, 16) : null;
}
// Wat Werkbestanden (en de teller Nieuw) toont: geen verwijzingen, en bij een bericht van vóór wv2663 (eigen kopie) niet het bestand dat
// ook bij een agent staat met dezelfde naam en grootte, van hooguit 10 min na tot 12 u vóór het bericht (een rapport uit de stille uren komt
// pas om 07:00 in de app; gemeten 7-11). De bewaring zelf blijft (de berichtkaart leest zijn eigen kopie).
function appBestandenZichtbaar(items) {
  const agentOp = {};
  items.forEach(function (m) {
    if (m.soort !== 'agent' || !Array.isArray(m.bestanden)) return;
    m.bestanden.forEach(function (b) { if (b && !b.van) (agentOp[b.naam + '|' + b.grootte] = agentOp[b.naam + '|' + b.grootte] || []).push(Date.parse(m.op)); });
  });
  return items.map(function (m) {
    if (!Array.isArray(m.bestanden)) return m;
    const t = Date.parse(m.op);
    const eigen = m.bestanden.filter(function (b) {
      if (!b || b.van) return false;
      if (m.soort !== 'socev') return true;
      return !(agentOp[b.naam + '|' + b.grootte] || []).some(function (x) { return x - t <= APP_DUBBEL_MS && t - x <= APP_DUBBEL_VOOR_MS; });
    });
    return eigen.length === m.bestanden.length ? m : Object.assign({}, m, { bestanden: eigen });
  });
}
// Ouder dan 30 dagen weg; telt meteen de totale omvang (voor de bovengrens). Elk uur en kort na de start.
function appBestandenOpruim(nu) {
  nu = nu || Date.now();
  let totaal = 0, invoer = 0, weg = 0, dagen = [];
  try { dagen = fs.readdirSync(APP_BESTANDEN_DIR).filter(function (d) { return APP_DAG_RE.test(d); }); }
  catch (e) { if (e && e.code === 'ENOENT') { appStaat.bestandenTotaal = 0; appStaat.invoerTotaal = 0; appStaat.bestandenGemeten = true; return { totaal: 0, weg: 0 }; } logError('app-opruim', e); return null; }
  for (const d of dagen) {
    const dagDir = path.join(APP_BESTANDEN_DIR, d);
    let jobsIn = [];
    try { jobsIn = fs.readdirSync(dagDir); } catch (e) { continue; }
    for (const j of jobsIn) {
      const jd = path.join(dagDir, j);
      const m = appLeesJson(path.join(jd, 'meta.json'), null);
      // zonder leesbare meta: naar de map-datum (einde van die dag)
      const op = m && m.op ? Date.parse(m.op) : Date.parse(d + 'T23:59:59Z');
      if (!(op > 0) || nu - op > APP_BESTANDEN_MS) {
        try { fs.chmodSync(path.join(jd, 'in'), 0o700); } catch (e) { /* geen invoer (wv5142) */ }
        try { fs.rmSync(jd, { recursive: true, force: true }); weg++; } catch (e) { logError('app-opruim', e); }
        continue;
      }
      if (m && Array.isArray(m.bestanden)) m.bestanden.forEach(function (b) { if (b && !b.van) totaal += Number(b.grootte) || 0; });   // wv2663: verwijzing = geen ruimte
      invoer += appInvoerBytes(path.join(jd, 'in'));   // wv5142
    }
    try { if (!fs.readdirSync(dagDir).length) fs.rmdirSync(dagDir); } catch (e) {}
  }
  appStaat.bestandenTotaal = totaal;
  appStaat.invoerTotaal = invoer;
  appStaat.bestandenGemeten = true;
  appStaat.bestandenIndex = null;
  return { totaal: totaal, weg: weg };
}
setTimeout(function () { appBestandenOpruim(); }, 60 * 1000).unref();
setInterval(function () { appBestandenOpruim(); }, 60 * 60 * 1000).unref();

// Werkvoorraad uit mk_werkvoorraad_stand, 20 s in het geheugen. De RPC geeft ook bron en notitie (voor werkvoorraad.py); geen
// enkele app-route geeft die door (Agents, Broedstoof, Draden kiezen hun velden zelf).
async function appWerkvoorraad() {
  const c = appStaat.wvCache;
  if (c && Date.now() - c.op < 20000) return c.d;
  const d = await appSbRpc('mk_werkvoorraad_stand', {});
  if (typeof S.klusTitels !== 'undefined' && S.klusTitels) S.klusTitels.versier(d);   // wv5480: w.titel en Davids woorden mee
  appStaat.wvCache = { op: Date.now(), d: d };
  return d;
}
const APP_AGENTS_RECENT_MS = 48 * 3600 * 1000, APP_AGENTS_RECENT_MIN = 30, APP_AGENTS_RECENT_MAX = 300;   // wv3607
  return { APP_AGENTS_RECENT_MAX, APP_AGENTS_RECENT_MIN, APP_AGENTS_RECENT_MS, APP_BESTANDEN_DIR, APP_BESTANDEN_JOB_BYTES, APP_BESTANDEN_JOB_MAX, APP_BESTANDEN_MS, APP_BESTANDEN_TOTAAL_BYTES, APP_BESTAND_DEEL, APP_BESTAND_GROOT_MAX, APP_BESTAND_MAX, APP_BESTAND_PER_UUR, APP_BEURT_LABEL_MAX, APP_DAG_RE, APP_JOB_RE, APP_KANAAL_VAN_CHAT, appBestandBron, appBestandLinks, appBestandPad, appBestandSha, appBestandShasVul, appBestandenIndex, appBestandenOpruim, appBestandenZichtbaar, appBeurtLabel, appBewaar, appBewaarAgent, appBewaarNoot, appBewaardVan, appGesneuveldRonde, appInvoerBewaar, appInvoerRegel, appKlusNaam, appLabelGewoon, appLeesEcht, appRoute, appVeiligeNaam, appWerkvoorraad, appZelfdeBijAgent };
};
