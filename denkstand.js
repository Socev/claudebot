'use strict';
// denkstand.js — wv5265 (27-12-2026): welke denkstand (--effort) hoort bij welk soort werk. Toets: test/denkstand.test.js en test/agent-effort.sh.
// WAAROM. David 27-12-2026: "Anthropic adviseert denkstand 'Medium' als default voor Opus 5.6, doen wij dat ook? Slechts voor specifieke taken hoger -
// zoek uit welke". Tot nu draaide alles op high. Gemeten op eigen werk (mk-scripts/denkstand-2712, UITKOMST.md); daaruit komt de lijst hieronder.
// HOE. Eén lijst: BESTAND (elke 5 s opnieuw gelezen, geen uitrol nodig). Ontbreekt het of is het stuk, dan geldt VAST hieronder.
//   { "noodrem": "", "standaard": "medium", "soorten": { "bouw-pod": "high", ... } }   noodrem "high" = álles op high, ook wat zelf een stand vroeg.
// Een doorlopend gesprek houdt zijn stand: wisselen maakt de cache van het hele gesprek ongeldig (gemeten: het gespreksdeel wordt één keer opnieuw
// ingelezen; de inhoud blijft). Daarom wisselt een sessie pas als hij langer dan CACHE_MS stil was, want dan is de cache toch al koud.
// Los te draaien voor werkvoorraad.py (zelfde afleiding, één bron): node denkstand.js --label <label> [--soort nacontrole] < opdracht
const fs = require('fs');
const NIVEAUS = ['low', 'medium', 'high', 'xhigh', 'max'];
const BESTAND = process.env.DENKSTAND_FILE || '/opt/data/denkstand.json', SESSIES = '/opt/data/denkstand-sessies.json';   // de pod geeft zijn eigen paden mee
const CACHE_MS = 65 * 60000, LEES_MS = 5000, SESSIE_MAX = 400;
// GEMETEN 27-12 op Opus 5.6 (low, medium en high naast elkaar, 3 tot 5 keer per geval, blind beoordeeld): geld, doseringen, wachters, reviews,
// contracten, medische tekst, mail, ontwerp en bouwen gingen op medium net zo goed als op high; high kostte ± 16 % meer tijd en 20 % meer uitvoer.
// low scheelde nog 5 à 7 % en miste één verstopte fout in een betaalbestand: medium blijft dus de gewone stand. Fable 5.2 begint volgens
// Anthropic op high en is hier niet gemeten.
const VAST = { noodrem: '', standaard: 'medium', soorten: { fable: 'high' } };
// Wat elk soort is, in gewone taal (Verbruik toont dit). Volgorde = volgorde op het scherm.
const NAMEN = {
  gesprek: 'Gesprek met jou', machinekamer: 'Gesprek in de machinekamer', nachtronde: 'Nachtrondes en wachters', automatisch: 'Automatische beurten',
  controle: 'Controles achteraf', klus: 'Gewone klussen', 'bouw-pod': 'Bouwen aan de draaiende pod', geld: 'Klussen met geld', juridisch: 'Contracten en dossiers',
  medisch: 'Medische inhoud', ontwerp: 'Ontwerpen en reviews', manager: 'Managerrondes', fable: 'Werk met Fable'
};
const goed = function (v) { const k = String(v == null ? '' : v).trim().toLowerCase(); return NIVEAUS.indexOf(k) >= 0 ? k : ''; };

function schoon(j) {   // onbekende waarden vallen terug op VAST, nooit een fout
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const s = Object.assign({}, VAST.soorten), in_ = j.soorten && typeof j.soorten === 'object' ? j.soorten : {};
  Object.keys(NAMEN).forEach(function (k) { const v = goed(in_[k]); if (v) s[k] = v; });
  return { noodrem: goed(j.noodrem), standaard: goed(j.standaard) || VAST.standaard, soorten: s };
}

// Soort van een achtergrondklus uit het label (en bij twijfel de kop van de opdracht). Eerste treffer wint; geen treffer = klus.
const L = [
  ['controle', /(^|[:\s-])(bundel nacontroles|nacontrole|natoets|nameting|na-uitrol)/],
  ['ontwerp', /(review|ontwerp|bouwplan|fundament|architectuur|systeemreview)/],
  ['juridisch', /(ovis-nza|\bnza\b|contract|arbeidsovereenkomst|verweer|cbb|waarneemovereenkomst)/],
  ['medisch', /(ovis-spoed|\bspoed\b|leusdocs|nhg|titrationstation|uitleg-tolgaarde|medisch|gezondheid-inhoud)/],
  ['geld', /(factu|sepa|betaal|bankluis|\bbunq|salaris|loon|tarieven|\bpot-|afrekening|declaratie|vaste-lasten|holdinglener|jaarrekening)/],
  ['bouw-pod', /(\bpod\b|server-delen|werkvoorraad|databank|uitrol|loper|sleutel|wachtwoorden|lees-luik|backup|nachtbundel|n8n)/]
];
function soortVanKlus(o) {
  if (/fable/i.test(String((o && o.model) || ''))) return 'fable';   // een ander model heeft zijn eigen stand
  const label = String((o && o.label) || '').toLowerCase().replace(/^\s*(machinekamer|socev)\s*:\s*(wv\d+\s+)?/, ''), soort = String((o && o.soort) || '');
  if (soort === 'nacontrole' || soort === 'bundel' || soort === 'terra') return 'controle';
  for (const r of L) if (r[1].test(label)) return r[0];
  // de opdracht zelf noemt de draaiende pod als werkplek: dan is het bouwen aan de pod, hoe het label ook heet
  if (/claudebot-src|wt-wv\d+-pod|uitrol-na-agents/.test(String((o && o.prompt) || ''))) return 'bouw-pod';
  return 'klus';
}

function maakDenkstand(o) {
  const i = o || {}, pad = i.bestand || BESTAND, sesPad = i.sessies || SESSIES, nu = i.nu || Date.now, fout = i.fout || function () {}, oud = goed(i.oud) || 'high';
  let c = null, cOp = 0, ses = null, bron = 'vast';
  function lijst() {
    if (c && nu() - cOp < LEES_MS) return c;
    let j = null; bron = 'bestand';
    try { j = schoon(JSON.parse(fs.readFileSync(pad, 'utf8'))); if (!j) bron = 'stuk'; } catch (e) { bron = e && e.code === 'ENOENT' ? 'vast' : 'stuk'; if (bron === 'stuk') fout('denkstand', e); }
    c = j || schoon(VAST); cOp = nu(); return c;
  }
  // stand voor een soort; eigen = een uitdrukkelijk gevraagde stand (wint van de lijst, niet van de noodrem)
  function voor(soort, eigen) { const l = lijst(); return l.noodrem || goed(eigen) || l.soorten[soort] || l.standaard; }
  function sesLees() { if (!ses) { try { ses = JSON.parse(fs.readFileSync(sesPad, 'utf8')); } catch (e) { ses = null; } if (!ses || typeof ses !== 'object' || Array.isArray(ses)) ses = {}; } return ses; }
  function sesBewaar() {
    const k = Object.keys(ses); if (k.length > SESSIE_MAX) k.sort(function (a, b) { return ses[a].t - ses[b].t; }).slice(0, k.length - SESSIE_MAX).forEach(function (x) { delete ses[x]; });
    try { fs.writeFileSync(sesPad + '.tmp', JSON.stringify(ses), { mode: 0o600 }); fs.renameSync(sesPad + '.tmp', sesPad); } catch (e) { fout('denkstand-sessies', e); }
  }
  // Doorlopende sessie: sid leeg = nieuw gesprek. Kennen we hem niet, dan liep hij op de oude stand en houden we die deze beurt nog.
  function voorSessie(sid, soort) {
    const wil = voor(soort); if (!sid) return wil;
    const e = Object.hasOwn(sesLees(), sid) ? ses[sid] : null, was = e ? goed(e.s) || oud : oud, t = e ? Number(e.t) || 0 : nu();
    return lijst().noodrem || was === wil || nu() - t > CACHE_MS ? wil : was;
  }
  function onthoud(sid, stand) { if (!sid || !goed(stand)) return; sesLees()[sid] = { s: stand, t: nu() }; sesBewaar(); }
  function info() {
    const l = lijst(); return { bron: bron, noodrem: l.noodrem || null, standaard: l.standaard, soorten: Object.keys(NAMEN).map(function (k) { return { soort: k, naam: NAMEN[k], stand: l.noodrem || l.soorten[k] || l.standaard }; }) };
  }
  return { voor: voor, voorSessie: voorSessie, onthoud: onthoud, info: info, soortVanKlus: soortVanKlus };
}
module.exports = { maakDenkstand, soortVanKlus, NAMEN, VAST, NIVEAUS, CACHE_MS };
if (require.main === module) {
  const a = process.argv.slice(2), w = function (n) { const x = a.indexOf(n); return x >= 0 ? a[x + 1] : ''; };
  let prompt = ''; try { prompt = fs.readFileSync(0, 'utf8'); } catch (e) { prompt = ''; }
  const soort = soortVanKlus({ label: w('--label'), soort: w('--soort'), prompt: prompt });
  process.stdout.write(JSON.stringify({ soort: soort, naam: NAMEN[soort], stand: maakDenkstand().voor(soort) }) + '\n');
}
