'use strict';
/**
 * systeemoverzicht.js — het Systeemoverzicht als kern + archiefpagina's per onderwerp (wv4729, systeemreview 8-12 punt C1e, 9-12-2026).
 *
 * WAAROM. 00_Systeem/Systeemoverzicht.md was 2,65 MB (314 koppen, twee tabelrijen van 140 kB): niemand las het nog, en elke agent die
 * "leg het vast in het Systeemoverzicht" volgde, maakte het groter. Voorstel 10 van de systeemreview (Davids opdracht 8-12): een kern
 * < 100 kB met vier recepten; de rest per onderwerp naar een archiefpagina, niets gewist.
 *
 * WAT. De kern (met de hand geschreven) heeft twee merktekens:
 * - INHOUD_BEGIN … INHOUD_EIND: de inhoudsopgave van de archiefpagina's, door deze module geschreven (per pagina de onderwerpen,
 *   gegroepeerd op het deel vóór " — " of ": ", met aantallen). Nooit met de hand bijwerken.
 * - NIEUW: alles wat daarna als `## ` sectie staat (of als `### ` zonder `## ` erboven), is een nieuwe bouwnotitie (agents schrijven nog steeds "onderaan het Systeemoverzicht",
 *   Grondwet-kern regel 5). De nachtketen-stap systeemoverzicht-indelen verhuist elke nacht elke zo'n sectie ONGEWIJZIGD naar de
 *   archiefpagina van zijn onderwerp (onderwerpVan: vaste regels op de kop, anders op het begin van de tekst, anders "Overig") en
 *   werkt de inhoudsopgave bij.
 * HOE. Eerst de archiefpagina (vault-veilig wijzig/schrijf: eigen tmp + rename, flock), dan de kern met wijzig() op een verse lezing:
 * alleen secties waarvan het blok aantoonbaar in de archiefpagina staat, verdwijnen; een sectie die intussen veranderde, blijft (volgende
 * nacht). Geen taalmodel, geen netwerk. ok:false (de keten meldt het) als de kern na de ronde > 100 kB is: dan is er boven het merkteken
 * iets bijgeschreven dat een mens moet indelen.
 * Restrisico: een schrijver die zonder vault-veilig (zonder flock) bijschrijft precies tussen lezen en rename, verliest zijn regel; zelfde
 * risico als box-archief. Een verkeerd ingedeelde sectie staat nog steeds in het archief en in de inhoudsopgave (verplaatsen = knippen
 * en plakken tussen twee archiefpagina's).
 *
 * CLI: node systeemoverzicht.js [--vault DIR] [--droog]   (één ronde; uitvoer JSON)
 *      node systeemoverzicht.js --onderwerp "<kop>"         (welke pagina krijgt deze kop)
 */
const fs = require('fs');
const path = require('path');

const KERN_REL = path.join('00_Systeem', 'Systeemoverzicht.md');
const ARCH_REL = path.join('00_Systeem', 'Systeemoverzicht-archief');
const ARCH_LINK = '00_Systeem/Systeemoverzicht-archief/';
const INHOUD_BEGIN = '<!-- systeemoverzicht:inhoud-begin (geschreven door de nachtstap; niet met de hand bijwerken) -->';
const INHOUD_EIND = '<!-- systeemoverzicht:inhoud-eind -->';
const NIEUW = '<!-- systeemoverzicht:nieuw (alles hieronder verhuist elke nacht naar de archiefpagina van zijn onderwerp) -->';
const KERN_MAX = 100 * 1024;
const ONDERDELEN_KOP = '## Onderdelen (uit de oude tabel Componenten)';

// Paginavolgorde (zo staan ze in de inhoudsopgave): id, paginanaam, één regel wat erin staat.
const ONDERWERPEN = [
  { id: 'pod', titel: 'Pod, agents en uitrol', wat: 'de Claude-pod, achtergrondagents, uitrol, werkbomen, abonnement, eigen databank, socev-scripts, modellen, skills' },
  { id: 'mk', titel: 'Machinekamer, werkvoorraad en managers', wat: 'machinekamer, werkvoorraad, doorgeefluik, managers (Data, Design, UI, MrLean), besluitenpagina, zelfstandigheid, Davids lijnen' },
  { id: 'n8n', titel: 'n8n-workflows', wat: 'de n8n-laag: hoofdlijnen, besluiten, de grote workflowtabel, POT-cyclus, updatebeleid' },
  { id: 'app', titel: 'Socev-app, gesprek en Voor jou', wat: 'de Socev-app: Voor jou, Te lezen, Gesprek, seintjes, Overzicht, Apps-scherm, OVIS Code, Docs, Mediatheek' },
  { id: 'dag', titel: 'Dagritme, nachtwachters en agenda', wat: 'dagritme, ochtendbericht, nachtwachters, voorwerk, open eindjes, agenda-schrijven, deadlines' },
  { id: 'mail', titel: 'Mail, MailMan en Intake', wat: 'Gmail/Outlook, mailconcepten en mailstem, OVIS Mail, MailMan, OVIS Intake, ScanSnap, datumdetector, labels' },
  { id: 'geld', titel: 'Geld - bank, facturen en vermogen', wat: 'bankluis, Facturen, Financiën, Beleggen, HoldingLener, Vastgoed, AH-bonnen' },
  { id: 'brein', titel: 'Second Brain, data en zoeken', wat: 'Second Brain 2.0, OVIS-koppelregels, entiteitenregister, Datakaart, OVIS Calendar, Zoek snel' },
  { id: 'bron', titel: 'Koppelingen en bronnen', wat: 'Telegram, WhatsApp, Signal, Todoist, Tibber, Homey, AI Report, Nmbrs, pc-scripts, telefoon (Tasker, Onderweg, sms)' },
  { id: 'apps', titel: 'OVIS-apps', wat: 'MemoryLane, Shopper, Pakjes, OSINT, Tripper, GHAWA, PMA, Imagine, Scherm, Studio, Tabula, Bandjes, NZa en de andere Apps' },
  { id: 'web', titel: 'Websites en Cloudflare', wat: 'sites, Workers, Pages, tunnels en domeinen' },
  { id: 'veilig', titel: 'Uitwijk, back-up en beveiliging', wat: 'back-ups, uitwijk/R230, Twee benen, sleutels, geheimen, kwetsbaarheden, Jev' },
  { id: 'overig', titel: 'Overig', wat: 'wat in geen ander onderwerp past, en de oude inleiding van vóór 9-12-2026' }
];
// Indeling: de eerste regel die op de NAAM past (kop zonder ##, **, ` en zonder alles vanaf de eerste " ("), in deze volgorde.
// Daarna dezelfde regels op de eerste 300 tekens van de tekst; anders Overig. Specifiek vóór algemeen (een OVIS-app vóór "website").
const REGELS = [
  ['brein', /^Second Brain 2\.0|^OVIS-koppelregel/i],
  ['mail', /^Werkstroom|^OVIS Intake|^OVIS MailMan|^OVIS Mail\b|^ScanSnap/],
  ['pod', /kaartje per App/],
  ['geld', /Bankluis|^Bank\b|Factur|Financiën|Beleggen|HoldingLener|Vastgoed|Excel-inspecteur|AH-kassa|ElevenLabs|Aansluiting bank/],
  ['apps', /Proefdorp|echte Leusden|OVIS BvdL|OVIS 3D|MemoryLane|Shopper|Pakjes|OSINT|Tripper|GHAWA|\bPMA\b|Imagine|Personeelsscherm|OVIS Scherm|^Studio|Tabula|Bandjes|InfiniSplat|AnyStitch|Unlimited SVG|Gambia|Forum|NZa|Cijfer-Meester|Contractgenerator/],
  ['veilig', /Twee benen|[Uu]itwijk|R230|Rolwachter|[Bb]ack-?up|herstelproef|Kwetsbaarhe|Sleutelportaal|kluis-waarde|geheimen|Beurtpas|Laatste afsch|Proefkopie|CISO|\bJev\b|Herkomst van de pod|AVG-stukken|^Correctie 19-11|Beheer-PAT|Takeout|Syncthing/],
  ['app', /^Socev-app|^Voor jou|^Te lezen|^Gesprek|^Seintjes|Overzicht als lijst|ongezien in het lijstje|takenlijst|Anders-knop|Licht of donker|^Schrappen|^Apps[:›]|^OVIS Code|Engineer-knop|^App Docs|^App Mediatheek|Socev waar je al bent|Bestandenportaal|Chrome-extensie|Ringkaart|App Second Brain|^Agents ›/],
  ['web', /[Ww]ebsite|Worker|Cloudflare|Tunnel|Domeinen|socev\.dev|tolgaarde\.nl|Waarnemingspagina|Startpagina|Uitlegpagina|Eemwerk|shizzle|huisartsmdu|koopgids|Koopgids|Knie-app|AIX|Texere|[Ee]xterne wachter/],
  ['n8n', /^n8n|automatisering\?/],
  ['mail', /Mail|Gmail|Outlook|Intake|ScanSnap|Datumdetector|Werkstroom|Verzendroutes|labels/],
  ['dag', /Dagritme|Ochtendbericht|Nachtwacht|Voorwerk|Nakijken|Actielijstje|Open Eindjes|Agenda|[Dd]eadline|Promedico|^Betrouwbaar|Leesbare bronnen|Steekwoorden/],
  ['mk', /[Mm]achinekamer|[Ww]erkvoorraad|Doorgeef|[Mm]anager|MrLean|[Nn]acontrole|Terra-|Afwerkstap|Besluitenpagina|Zelfstandigheid|Davids lijnen|Kaarten halveren|Werklessen|Stille afloop|Twee gezichten|regels reizen niet mee|Sessiebeheer|Effort per agent|voorlading/],
  ['brein', /Second Brain|entiteitenregister|Bibliothecaris|OVIS Calendar|Zoek snel|Datakaart|Woordenlijst|Herkomst per feit|Werkregister|Obsidian|[Vv]ault/],
  ['bron', /Telegram|WhatsApp|Signal|Teams|Todoist|Tibber|Homey|AI Report|Nmbrs|Pc-scripts|Tasker|Onderweg|Spraak|socev-auto|[Ss]ms|Locatie|Meeleespod|VisiteScribe|Health-pod/],
  ['pod', /[Pp]od\b|Claude\/Codex|Achtergrondagent|Uitrol|Werkbomen|Authenticatie|Abonnement|Browserbesturing|[Dd]atabank|socev-scripts|OpenAI-hulp|PDF-lezer|Modellen|AI_Projects|Cowork|01_Ontwikkeling|^Skills$|kaartje per App/]
];
const PER_ID = {}; ONDERWERPEN.forEach(function (o) { PER_ID[o.id] = o; });

function naamVan(kop) {
  let k = String(kop || '').replace(/^#+\s*/, '').replace(/^\|\s*/, '').replace(/\|.*$/, '').replace(/[*`]/g, '').trim();
  const i = k.indexOf(' ('); if (i > 0) k = k.slice(0, i);
  return k;
}
function regelVoor(x) { for (const r of REGELS) if (r[1].test(x)) return r[0]; return null; }
function onderwerpVan(kop, tekst) {
  return regelVoor(naamVan(kop)) || regelVoor(String(tekst || '').slice(0, 300)) || 'overig';
}
function paginaRel(id) { return path.join(ARCH_REL, PER_ID[id].titel + '.md'); }

// `## `-secties buiten codeblokken, als [{kop, tekst}] (tekst = kopregel t/m de regel vóór de volgende kop). Codeblok (review MOET 1):
// een hek van ≥ 3 ` of ~ opent; alleen een hek van hetzelfde teken, minstens even lang en zonder info-tekst sluit.
// ookDrie (wv5303, 28-12-2026; alleen voor wat onder NIEUW staat): een `### `-kop zonder `## ` erboven is ook een bouwnotitie en wordt
// `## `. Agents schreven ze zo; de stap zag ze niet en de kern liep twee keer naar 100 kB. Ná een `## ` blijft ### een tussenkop.
function secties(t, ookDrie) {
  const L = t.split('\n'); const uit = []; let hek = null, cur = null, echt = false; const voor = [];
  for (let i = 0; i < L.length; i++) {
    let r = L[i];
    const h = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(r);
    if (h) {
      if (!hek) { if (!(h[1][0] === '`' && h[2].indexOf('`') >= 0)) hek = { teken: h[1][0], n: h[1].length }; }
      else if (h[1][0] === hek.teken && h[1].length >= hek.n && !h[2].trim()) hek = null;
    }
    if (!hek && !h && ookDrie && !echt && /^### /.test(r)) r = r.slice(1);
    else if (!hek && !h && /^## /.test(r)) echt = true;
    if (!hek && !h && /^## /.test(r)) { if (cur) uit.push(cur); cur = { kop: r, regels: [r] }; continue; }
    if (cur) cur.regels.push(r); else voor.push(r);
  }
  if (cur) uit.push(cur);
  return { voor: voor.join('\n'), secties: uit.map(function (s) { return { kop: s.kop, tekst: s.regels.join('\n') }; }) };
}
function romp(x) { return String(x).replace(/\s+$/, ''); }
// Staat precies deze sectie (hele sectie, op sectiegrenzen) op de pagina? (review MOET 2)
function heeftSectie(pagina, tekst) {
  const r = romp(tekst);
  return secties(pagina).secties.some(function (s) { return romp(s.tekst) === r; });
}

function koppenVan(t) { return secties(t).secties.map(function (s) { return s.kop.replace(/^##\s*/, ''); }); }
// "OVIS PMA — fase 1: …" → "OVIS PMA"; "Voor jou: …" → "Voor jou"; anders de kop zonder slot-haakjes, afgekapt.
function groepVan(kop) {
  let k = String(kop).replace(/\*\*/g, '').trim();
  const m = /^(.{2,40}?)(?:\s+[—–-]\s+|:\s)/.exec(k);
  if (m) k = m[1].trim();
  else k = k.replace(/\s*\([^()]*\)\s*$/, '').replace(/\s*\([^()]*\)\s*$/, '');
  k = k.replace(/\s+(?:fase|stap|plek|R)\s*[\d§].*$/i, '').replace(/\s+\d+[a-z]?(?:-[a-z]+)?$/i, '').trim();
  if (m) return k;
  k = k.replace(/\s*\([^()]*\)\s*$/, '').replace(/\s*\([^()]*\)\s*$/, '');
  return k.length > 70 ? k.slice(0, 67).trim() + '…' : k;
}
function inhoud(pagina) {   // pagina: [{id, tekst}] → markdown-blok tussen de merktekens
  const r = [INHOUD_BEGIN, ''];
  for (const p of pagina) {
    const o = PER_ID[p.id]; if (!o) continue;
    const koppen = koppenVan(p.tekst).filter(function (k) { return '## ' + k !== ONDERDELEN_KOP; });
    const tel = new Map();
    for (const k of koppen) { const g = groepVan(k); tel.set(g, (tel.get(g) || 0) + 1); }
    const ond = secties(p.tekst).secties.filter(function (s) { return s.kop === ONDERDELEN_KOP; })[0];
    const delen = ond ? (ond.tekst.match(/^\| \*{0,2}[^|]+/gm) || []).filter(function (x) { return !/^\|\s*Component\s*$/.test(x); }).map(function (x) { return groepVan(x.replace(/^\|\s*/, '').replace(/\*\*/g, '').replace(/\s*\(.*$/, '')); }) : [];
    const groepen = Array.from(tel.entries())
      .map(function (e) { return e[1] > 1 ? e[0] + ' (' + e[1] + ')' : e[0]; });
    r.push('**[[' + ARCH_LINK + o.titel + '|' + o.titel + ']]** — ' + o.wat + '. ' + koppen.length + ' notities, ' + Math.round(Buffer.byteLength(p.tekst) / 1024) + ' kB.');
    if (groepen.length) r.push('Onderwerpen: ' + groepen.join(' · ') + '.');
    if (delen.length) r.push('Onderdelen: ' + Array.from(new Set(delen)).join(' · ') + '.');
    r.push('');
  }
  r.push(INHOUD_EIND);
  return r.join('\n');
}
function nieuwePagina(id, vandaag) {
  const o = PER_ID[id];
  return ['---', 'type: systeemdocumentatie', 'onderwerp: "Systeemoverzicht-archief: ' + o.titel + '"', 'updated: ' + vandaag, '---', '',
    '# Systeemoverzicht-archief — ' + o.titel, '',
    'Deel van het Systeemoverzicht ([[00_Systeem/Systeemoverzicht]]): ' + o.wat + '. Bouwnotities staan hier ongewijzigd, oudste eerst;',
    'nieuwe komen er elke nacht onderaan bij uit de kern (stap systeemoverzicht-indelen). Zoek met Ctrl+F of grep op de kop.', ''].join('\n');
}
function zetUpdated(t, vandaag) { return t.replace(/^updated: .*$/m, 'updated: ' + vandaag); }
function amsVandaag() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }

function leesPaginas(vault) {
  const uit = [];
  for (const o of ONDERWERPEN) {
    const p = path.join(vault, paginaRel(o.id));
    let t = null; try { t = fs.readFileSync(p, 'utf8'); } catch (e) { /* ontbreekt */ }
    if (t !== null) uit.push({ id: o.id, tekst: t });
  }
  return uit;
}
function zetInhoud(kern, blok) {
  const a = kern.indexOf(INHOUD_BEGIN), b = kern.indexOf(INHOUD_EIND);
  if (a < 0 || b < a) return kern;
  return kern.slice(0, a) + blok + kern.slice(b + INHOUD_EIND.length);
}

// Eén ronde. o: { vault, VV (vault-veilig), vandaag?, droog?, log? }. Geeft { ok, al_gedaan?, reden?, detail }.
async function ronde(o) {
  const vault = o.vault, VV = o.VV, vandaag = o.vandaag || amsVandaag(), log = o.log || function () {};
  const kernPad = path.join(vault, KERN_REL);
  const kern = VV.lees(kernPad);
  const i = kern.indexOf(NIEUW);
  if (i < 0 || kern.indexOf(INHOUD_BEGIN) < 0 || kern.indexOf(INHOUD_EIND) < 0) return { ok: true, al_gedaan: true, detail: { geen_merkteken: true } };
  const na = secties(kern.slice(i + NIEUW.length), true).secties;
  const plan = na.map(function (s) { return { kop: s.kop, tekst: s.tekst, id: onderwerpVan(s.kop, s.tekst.slice(s.kop.length)) }; });
  const verhuisd = [];
  if (!o.droog) {
    const perId = {};
    plan.forEach(function (p) { (perId[p.id] = perId[p.id] || []).push(p); });
    for (const id of Object.keys(perId)) {
      const pad = path.join(vault, paginaRel(id));
      fs.mkdirSync(path.dirname(pad), { recursive: true });
      if (!fs.existsSync(pad)) VV.schrijf(pad, nieuwePagina(id, vandaag));
      VV.wijzig(pad, function (t) {
        let n = t.replace(/\s*$/, '\n');
        for (const p of perId[id]) if (!heeftSectie(n, p.tekst)) n += '\n' + romp(p.tekst) + '\n';
        return n === t ? t : zetUpdated(n, vandaag);
      });
    }
  }
  const paginas = leesPaginas(vault);
  const tekstVan = {}; paginas.forEach(function (p) { tekstVan[p.id] = p.tekst; });
  let nieuwKern = null;
  const schrijfKern = function (t) {
    verhuisd.length = 0;   // wijzig() kan de functie tot drie keer aanroepen
    const j = t.indexOf(NIEUW); if (j < 0) return t;
    const kop = t.slice(0, j + NIEUW.length), staart = t.slice(j + NIEUW.length);
    const s = secties(staart, true);
    const blijft = s.secties.filter(function (x) {
      const id = onderwerpVan(x.kop, x.tekst.slice(x.kop.length));
      const weg = !o.droog && !!tekstVan[id] && heeftSectie(tekstVan[id], x.tekst);
      if (weg) verhuisd.push({ kop: x.kop.slice(3, 120), naar: PER_ID[id].titel });
      return !weg;
    });
    let n = zetInhoud(kop, inhoud(paginas)) + s.voor.replace(/\s*$/, '\n') + blijft.map(function (x) { return '\n' + x.tekst.replace(/\s*$/, '') + '\n'; }).join('');
    if (n !== t && verhuisd.length) n = zetUpdated(n, vandaag);
    nieuwKern = n;
    return n;
  };
  if (o.droog) schrijfKern(kern); else VV.wijzig(kernPad, schrijfKern, { krimpOk: true, grendel: 5 });
  const kb = Buffer.byteLength(nieuwKern || kern);
  const detail = { verhuisd: verhuisd.length, gepland: plan.map(function (p) { return p.id; }), kern_kb: Math.round(kb / 1024), droog: !!o.droog };
  log(Object.assign({ koppen: verhuisd.slice(0, 20) }, detail));
  if (kb > KERN_MAX) return { ok: false, reden: 'kern ' + Math.round(kb / 1024) + ' kB > 100 kB: iets boven het merkteken bijgeschreven, deel het in', detail: detail };
  return verhuisd.length ? { ok: true, detail: detail } : { ok: true, al_gedaan: true, detail: detail };
}

module.exports = { ronde, onderwerpVan, secties, heeftSectie, inhoud, groepVan, nieuwePagina, zetInhoud, ONDERWERPEN, KERN_REL, ARCH_REL, INHOUD_BEGIN, INHOUD_EIND, NIEUW, KERN_MAX, ONDERDELEN_KOP, paginaRel, PER_ID, REGELS, naamVan };

if (require.main === module) {
  const a = process.argv.slice(2), arg = function (n) { const k = a.indexOf(n); return k >= 0 ? a[k + 1] : null; };
  if (arg('--onderwerp') !== null) { const id = onderwerpVan(arg('--onderwerp'), ''); console.log(id + '\t' + PER_ID[id].titel); process.exit(0); }
  const VV = require(path.join(__dirname, 'vault-veilig.js'));
  ronde({ vault: arg('--vault') || '/opt/data/AI_SecondBrain', VV: VV, droog: a.indexOf('--droog') >= 0 })
    .then(function (r) { console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1); })
    .catch(function (e) { console.error(e && e.stack || e); process.exit(2); });
}
