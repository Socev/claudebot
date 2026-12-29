'use strict';
// wv4471 (David 1-12-2026 08:08: "het Overzicht nog steeds erg chaotisch ... less is more ... tabelstijl ... een lijst, ingedeeld naar
// substukken ('todo', 'in agenda plaatsen', 'Onderhoud OVIS', 'Intake', 'Facturen') ... uitklapbaar"; Ja op "zo bouwen?", variant B):
// in welke groep een Voor jou-kaart staat, of hij simpel is (☐: één tik = Gedaan), wat hetzelfde is (twee kaarten, één zaak) en de ene
// zin van het seintje op een vast moment. Puur (geen bestand, geen netwerk): server.js geeft de verplaatsingen van David mee.
// Ontwerp: 01_Ontwikkeling/Overzicht als lijst - ontwerp (1-12-2026).md.

const GROEPEN = [
  { id: 'todo', naam: 'Todo' },
  { id: 'personeel', naam: 'Personeel' },
  { id: 'agenda', naam: 'In agenda' },
  { id: 'geld', naam: 'Facturen en geld' },
  { id: 'intake', naam: 'Intake' },
  { id: 'nza', naam: 'NZa-dossier' },
  { id: 'onderhoud', naam: 'Onderhoud OVIS' },
  { id: 'lezen', naam: 'Lezen' },
];
const IDS = GROEPEN.map(function (g) { return g.id; });
// Tussenkopjes in Onderhoud OVIS
const SUBS = { sleutels: 'Sleutels en toegang', register: 'Toestemmingenregister', apps: 'Apps' };
// Wat de kaartmaker mag zetten (kaartveld groep): de id's en, voor het gemak, de namen
const NAAM_NAAR_ID = {};
GROEPEN.forEach(function (g) { NAAM_NAAR_ID[g.id] = g.id; NAAM_NAAR_ID[g.naam.toLowerCase()] = g.id; });
Object.assign(NAAM_NAAR_ID, { onderhoud_ovis: 'onderhoud', 'onderhoud-ovis': 'onderhoud', facturen: 'geld', nza_dossier: 'nza', 'nza-dossier': 'nza', 'in agenda': 'agenda' });
function geldigeGroep(g) {
  if (typeof g !== 'string') return null;
  const k = g.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(NAAM_NAAR_ID, k) ? NAAM_NAAR_ID[k] : null;
}

// Trefwoorden in de titel (review MOET 3: naar de handeling, niet naar de bron). Volgorde: personeel, geld, onderhoud.
// "contractering" (zorgcontract) is geen personeelszaak.
const PERSONEEL_RE = /(aanzeg|\bcontract(?!er)|arbeidsovereenkomst|salaris|personeel|loonstrook|loonstroken|verlof|ziekmeld|sollicit|\baurore\b|\bnmbrs\b)/i;
const GELD_RE = /(factu|betaal|betaling|\bbank|buffer|lening|holdinglener|incasso|\biban\b|\bsepa\b|declarat|\bbtw\b|\bbelasting)/i;
const REGISTER_RE = /toestemmingenregister/i;
const SLEUTEL_RE = /(sleutel|geheim|\binlog|wachtwoord|\btoken|ondertekenen|\bcertificaat)/i;
// herkomst.module of het App-doel (doel.focus "app:<id>") → groep
const MODULE = {
  facturen: 'geld', bank: 'geld', financien: 'geld', nogbetalen: 'geld', holdinglener: 'geld', beleggen: 'geld', 'bank-lezer': 'geld',
  intake: 'intake',
  'ovis-nza': 'nza', nza: 'nza',
  'personeels-wachter': 'personeel', personeel: 'personeel', nmbrs: 'personeel', personeelsscherm: 'onderhoud',
  kalender: 'agenda', agenda: 'agenda',
  plattegrond: 'onderhoud',
  verlof: 'personeel',
  'drie-d': 'onderhoud',
  preventor: 'onderhoud',
  monteur: 'onderhoud',
};

function herkomstVan(p) { return p && p.herkomst && typeof p.herkomst === 'object' && !Array.isArray(p.herkomst) ? p.herkomst : {}; }
function appVanDoel(h) {
  const d = h.doel && typeof h.doel === 'object' ? h.doel : null;
  const m = d && typeof d.focus === 'string' ? /^app:([a-z][a-z0-9-]{1,39})$/.exec(d.focus) : null;
  return m ? m[1] : null;
}
// De bron van een kaart voor "Verplaats naar …" (onthouden per bron): module (met wachter), App-doel of manager. Geen vaste bron = null
// (dan geldt de verplaatsing alleen voor die ene kaart).
function bronVan(p) {
  const h = herkomstVan(p);
  if (typeof h.module === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(h.module)) return 'module:' + h.module + (typeof h.wachter === 'string' && /^[a-z-]{1,30}$/.test(h.wachter) ? ':' + h.wachter : '');
  const app = appVanDoel(h);
  if (app) return 'app:' + app;
  if (typeof h.manager === 'string' && /^[a-z-]{1,30}$/.test(h.manager)) return 'manager:' + h.manager;
  return null;
}
// Trefwoorden alleen in de titel: het waarom is lang en noemt van alles ("gerekend met de contracten van vandaag" is geen personeelszaak)
function tekstVan(p) { return String((p && p.titel) || ''); }
function subVan(p) {
  const h = herkomstVan(p), t = tekstVan(p);
  if (h.register || h.grondwet || REGISTER_RE.test(t)) return 'register';
  if (SLEUTEL_RE.test(String((p && p.titel) || ''))) return 'sleutels';
  return 'apps';
}

// De groep van een kaart. Eerste treffer wint:
//   1. Davids verplaatsing van deze kaart (verplaatst.kaart[id]);
//   2. kaartveld groep (herkomst.groep, vaste waarden);
//   3. Davids verplaatsing per bron (verplaatst.bron[bron]);
//   4. trefwoorden (personeel, geld; onderhoud alleen als de kaart niet over Davids werk gaat);
//   5. module of App-doel;
//   6. Socev zelf (isSocev) of een doorbouw-mededeling → Onderhoud OVIS; al het andere → Todo.
// isSocev = vj-moment.js isSocev (databank voor_jou_is_mk). Uit: { groep, sub (alleen bij onderhoud), bron, waarom (welke regel) }.
function groepVan(p, verplaatst, isSocev) {
  const v = verplaatst && typeof verplaatst === 'object' ? verplaatst : {};
  const h = herkomstVan(p), bron = bronVan(p), t = tekstVan(p);
  const uit = function (g, w) { return { groep: g, sub: g === 'onderhoud' ? subVan(p) : null, bron: bron, waarom: w }; };
  const kaart = v.kaart && geldigeGroep(v.kaart[String(p && p.id)]);
  if (kaart) return uit(kaart, 'david');
  const veld = geldigeGroep(h.groep);
  if (veld) return uit(veld, 'kaartveld');
  const perBron = bron && v.bron && geldigeGroep(v.bron[bron]);
  if (perBron) return uit(perBron, 'david-bron');
  if (h.doorbouw === true) return uit('onderhoud', 'doorbouw');
  if (PERSONEEL_RE.test(t)) return uit('personeel', 'trefwoord');
  if (GELD_RE.test(t)) return uit('geld', 'trefwoord');
  if (h.werk !== true && (REGISTER_RE.test(t) || SLEUTEL_RE.test(String((p && p.titel) || '')))) return uit('onderhoud', 'trefwoord');
  const mod = typeof h.module === 'string' ? h.module : null;
  if (mod === 'wachter-kaarten' && h.wachter === 'personeel') return uit('personeel', 'module');
  const viaMod = (mod && MODULE[mod]) || MODULE[appVanDoel(h) || ''];
  if (viaMod) return uit(viaMod, 'module');
  if (typeof isSocev === 'function' && isSocev(h)) return uit('onderhoud', 'socev');
  return uit('todo', 'rest');
}

// Simpel (☐, één tik = Gedaan; review MOET 5): kaartveld simpel, of een doe-kaart met hooguit één stap zonder commando, zonder App-doel,
// zonder link en zonder knop. Een besluit of proef is nooit simpel; simpel: false van de kaartmaker wint.
function simpelVan(p) {
  const h = herkomstVan(p);
  if (h.simpel === false) return false;
  if (!p || p.soort !== 'doen') return false;
  if (h.simpel === true) return true;
  const st = Array.isArray(p.stappen) ? p.stappen : [];
  if (st.length > 1 || st.some(function (s) { return s && s.commando; })) return false;
  if (h.doel || h.knoplink || h.controle || p.voorwaarde) return false;
  const tekst = tekstVan(p) + ' ' + String((p && p.waarom) || '') + ' ' + st.map(function (s) { return String((s && s.tekst) || ''); }).join(' ');
  if (/https?:\/\//i.test(tekst)) return false;
  return true;
}

// Dezelfde zaak uit twee bronnen (de aanzegging uit de personeels-wachter en uit de kalender): één regel met "2 kaarten samen".
// Alleen als: zelfde groep, andere bron, dezelfde naam (een woord met een hoofdletter, ≥ 4 letters, niet het eerste woord van een
// vraag) én hetzelfde onderwerp (een woord van ≥ 6 letters met dezelfde eerste 6 letters), en minstens één heeft een datum. Het punt
// met de vroegste datum (anders het oudste) is de regel; de rest staat erin. Uit: { <id dat erin staat>: <id van de regel> }.
const GEEN_NAAM = new Set(['heeft', 'hebben', 'socev', 'ovis', 'graag', 'nieuwe', 'nieuw', 'vraag', 'besluit', 'kies', 'zet', 'mag', 'wil', 'moet', 'kan', 'welke', 'waar', 'wanneer']);
const GEEN_ONDERWERP = new Set(['uiterl', 'nakijk', 'versch', 'gekreg', 'verstu', 'doorge', 'opnieu', 'schrif']);
function woorden(t) { return String(t || '').split(/[^\p{L}\p{N}-]+/u).filter(Boolean); }
function namen(t) {
  const w = woorden(t), uit = new Set();
  w.forEach(function (x, i) {
    const k = x.replace(/-.*$/, '');
    if (k.length >= 4 && /^\p{Lu}\p{Ll}+$/u.test(k) && !GEEN_NAAM.has(k.toLowerCase()) && !(i === 0 && /\?\s*$/.test(t))) uit.add(k.toLowerCase());
  });
  return uit;
}
function onderwerpen(t) {
  const uit = new Set();
  // alleen kleine letters (een naam is geen onderwerp); het eerste woord van de titel mag met een hoofdletter
  woorden(t).forEach(function (x, i) {
    const k = x.toLowerCase();
    if (k.length >= 6 && (i === 0 ? /^\p{Lu}?\p{Ll}+$/u : /^\p{Ll}+$/u).test(x)) { const s = k.slice(0, 6); if (!GEEN_ONDERWERP.has(s)) uit.add(s); }
  });
  return uit;
}
function deelt(a, b) { for (const x of a) if (b.has(x)) return true; return false; }
function samenVoeg(punten) {
  const l = (punten || []).filter(function (p) { return p && Number.isInteger(p.id); }).map(function (p) {
    return { p: p, n: namen(p.titel), o: onderwerpen(p.titel), bron: p.bron || ('kaart:' + p.id) };
  });
  const uit = {};
  for (let i = 0; i < l.length; i++) {
    for (let j = i + 1; j < l.length; j++) {
      const a = l[i], b = l[j];
      if (uit[a.p.id] || uit[b.p.id]) continue;
      if (a.p.groep !== b.p.groep || a.bron === b.bron) continue;
      if (!a.p.deadline && !b.p.deadline) continue;
      if (!deelt(a.n, b.n) || !deelt(a.o, b.o)) continue;
      // de regel: vroegste datum, anders het laagste id
      const eerst = (a.p.deadline || '9999') < (b.p.deadline || '9999') ? a : (b.p.deadline || '9999') < (a.p.deadline || '9999') ? b : (a.p.id < b.p.id ? a : b);
      const ander = eerst === a ? b : a;
      if (uit[eerst.p.id]) continue;
      uit[ander.p.id] = eerst.p.id;
    }
  }
  return uit;
}

// Het seintje op een vast moment (07:15, 12:30, 17:15): één zin over wat er sinds het vorige moment bij kwam, alleen vaste woorden en
// getallen (geen titel: het seintje blijft zonder inhoud, bouwplan meldingen § 4.6). Onderhoud telt mee in de zin (review MOET 2) maar
// alleen als staart. Niets nieuw = null (geen seintje).
function bundelZin(groepen) {
  const per = {};
  let n = 0, onder = 0;
  (groepen || []).forEach(function (g) {
    if (IDS.indexOf(g) < 0) return;
    if (g === 'onderhoud') { onder++; return; }
    per[g] = (per[g] || 0) + 1; n++;
  });
  if (!n && !onder) return null;
  const delen = IDS.filter(function (g) { return per[g]; }).map(function (g) { return per[g] + ' ' + GROEPEN[IDS.indexOf(g)].naam; });
  const kop = n ? n + ' nieuw: ' + delen.join(', ') : '';
  const staart = onder ? onder + ' onderhoud wacht op jou' : '';
  return [kop, staart].filter(Boolean).join(' · ');
}
// Wat de service worker van de pod mag tonen (vaste woorden, cijfers en leestekens; ≤ 160 tekens)
const ZIN_RE = /^[0-9A-Za-z :·,-]{1,160}$/;

// wv4566 (wv4326 fase 2, David Ja 4-12-2026 op regel 1): het weekmoment. Kaarten van de managerrondes en het toestemmingenregister die
// niets tegenhouden wachten tot zaterdag 10:00 (databank: toon_vanaf + herkomst.weekmoment) en staan dan onder één bundelkaart
// (herkomst.weekbundel, gezet door mk_voor_jou_week). Alleen weergave: elke vraag houdt zijn eigen knoppen, vingerafdruk en antwoordpad.
// In: [{ id, status, week (herkomst.weekmoment), weekbundel, beantwoord }]. Uit: { <id van de vraag>: <id van de bundel> }; de nieuwste open
// bundel telt; zonder bundel = {} (dan staan de vragen gewoon los).
function weekSamen(punten) {
  const l = (punten || []).filter(function (p) { return p && Number.isInteger(p.id) && (p.status === 'open' || p.status === 'later'); });
  const bundel = l.filter(function (p) { return p.weekbundel; }).sort(function (a, b) { return b.id - a.id; })[0];
  const uit = {};
  if (!bundel) return uit;
  l.forEach(function (p) { if (p.week && !p.weekbundel && !p.beantwoord && p.id !== bundel.id) uit[p.id] = bundel.id; });
  return uit;
}

module.exports = { weekSamen: weekSamen, GROEPEN: GROEPEN, IDS: IDS, SUBS: SUBS, geldigeGroep: geldigeGroep, bronVan: bronVan, groepVan: groepVan, simpelVan: simpelVan,
  samenVoeg: samenVoeg, bundelZin: bundelZin, ZIN_RE: ZIN_RE };
