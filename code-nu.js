'use strict';
// code-nu.js — wv5055 (24-12-2026): de gegevens achter het nieuwe OVIS Code en achter "achtergrond" op een Voor jou-kaart.
//
// WAAROM. David 24-12 09:05: "Dat overzicht van in OVIS Code is heel chaotisch. er gebeurt vanalles en waar het over gaat is niet
// duidelijk." Gemeten: hij blijft 48 seconden en wil weten wat er met zijn verzoek gebeurde, waar het staat en wat hij moet. De eenheid is
// daarom zijn VERZOEK (alle klussen die eruit voortkwamen), en een wijziging is één zin over wat hij merkt, met één knop.
// HOE. Puur: geen bestand, geen netwerk. code-apps.js pod() levert de rijen en de opzoekfuncties. Alles is afgeleid, niets wordt bewaard:
// een oude stand kan hier dus niet blijven staan.
//  - verzoek: klussen van dezelfde app via ouder_id, of met dezelfde bron van David (agents-af.js bronSleutel).
//  - veranderd: per verzoek per dag de klus die het meest zegt (zie scoor); de andere staan op de klus-pagina.
//  - bezig: rij gestart én de agent draait nog volgens het agentregister (de rij zelf loopt tot een kwartier achter).
//  - wacht op jou: open Voor jou-kaarten van een klus van de app; dezelfde kaart, niets dubbel.
const path = require('path');
const AF = require(path.join(__dirname, 'agents-af.js'));

const DAG_MS = 24 * 3600 * 1000;
const ZIN_MAX = 150, KLUS_MAX = 500;   // wv5061: op de klus-pagina niet afkappen
// Klussen die alleen iets nakijken of klaarzetten veranderen voor David niets
const REGEL_RE = /^(kijk(en|t)?|controle(er|ren|ert)?|nakijken|nacontrole|natoets|nameten|nameting|meten|meet|zet je|zodra|na (davids|je) (ja|antwoord|installatie|akkoord))\b/i;

const TECH_RE = /\b(uitrol|uitgerold|pod|pod-kant|commit|main|worktree|deploy|codex|release|staat live|gaat live|live gezet|nog live|nieuwe versie|(?:geen|de) 9)\b/i;
const UUR_RE = /[;,]?\s*(?:volgt |komt |staat er )?(?:binnen|over) (?:ongeveer )?een uur\b.*$|[;,]\s*volgt\b.*$/i;
const WACHT_RE = /[;,]\s*[^;,]*\bwacht(?:en)? op (?:je|jou|jouw)\b[^;]*$/i;
const NOG_UIT_RE = /(?:,?\s*(?:binnen|over) (?:ongeveer )?een uur|[;,]\s*(?:maar )?(?:staat|versturen|volgt|wacht|doorsturen|aan te zetten)\b[^;]*)$/i;
// wv5138: het blok "Nieuw"
const NIEUW_DAGEN = 14;
const UITROL_RE = /\b(uitrol|live|versie|update)\b/i;
const NIET_UIT_RE = /\bnog niet (?:uitgegeven|live|online)\b/i;
const STAAT_UIT_RE = /[;,:]?\s*(?:en |maar )?(?:het |hij |ze )?(?:is |zijn )?(?:gebouwd(?: en getoetst)?,? ?)?(?:maar |en )?(?:het )?(?:staat|staan) (?:nog |steeds |bewust )*(?:uit|niet (?:aan|op je pc))\b.*$/i;
const NIEUW_KAART_RE = /\b(?:in|naar) Voor jou\b|\b(?:een|je|de) kaart\b(?= (?:met|in|om|zodra|voor))/i;   // die kaart staat er zelf al
// Waar hij het ziet, uit "Probeer het: <plek>": zonder adres, https en losse leestekens
function waarUit(r) {
  if (r.merk !== 'probeer') return null;
  let t = String(r.slot || '').replace(/^probeer(?:\s+het)?\s*[:：—–-]\s*/i, '');
  t = t.replace(/https:\/\/mail\.google\.com\S*/g, /gmail/i.test(t) ? '' : 'Gmail').replace(/\bopen https:\/\/app\.socev\.dev\S*/gi, 'open OVIS').replace(/(?:,? en \w+ via )?https:\/\/app\.socev\.dev\S*/g, '').replace(/https:\/\/([^\s\/]+)\S*/g, '$1')
    .replace(/[`*_]/g, '').replace(/\s+([,.;:)])/g, '$1').replace(/\(\s*\)/g, '').replace(/,\s*\(/g, ' (').replace(/[,:;]\s*(?=[,:;.]|$)/g, '').replace(/\b(?:in|op|open|via)\s*$/i, '').replace(/\s+/g, ' ').replace(/^[\s,;:.›]+|[\s,;:.›]+$/g, '');
  return t.length >= 3 && t.length <= 90 && !/\b(?:wv\d|\/opt)/.test(t) ? (/^[a-z0-9-]+\.[a-z0-9.-]+/.test(t) ? t : hoofd(t.replace(/^(?:apps|ovis) › /i, ''))) : null;
}
const amsDag = function (iso) { return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); };
const hoofd = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };

// Gewone taal: klusnummers, commits, paden en reeksnamen eruit; zegt niets over de inhoud, alleen over de vorm.
function gewoon(t, max) {
  let s = String(t || '')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\s*\((?:[^()]*\b)?(?:wv\s?\d{2,5}|besluitenpagina|nr\.? ?\d+|3C\d+|L\d{2,3})\b[^()]*\)/gi, '')
    .replace(/\s*\b(?:rij|klus|item)?\s*wv\s?\d{2,5}\b/gi, '')
    .replace(/\s*\((?:David|Davids Ja)\b[^()]*\d[^()]*\)/g, '')   // "(David 10-11-2026)": staat bij de klus als "Jij vroeg"
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(^|[\s(])\/(?:opt|app|tmp|home)\/[^\s,;)]+/g, '$1')
    .replace(/\bcommit [0-9a-f]{7,40}\b/gi, '').replace(/ (?:in|op) de pod\b/g, '')
    .replace(/^David\s+[—–-]\s+/, '')
    .replace(/\s*\((?:app-?)?versie [0-9a-f]{7,40}\)/gi, '')
    // wv5060: "alleen David heeft" werd "alleen je heeft"; eerst de vervoeging en "jou" na een voorzetsel, dan de rest
    .replace(/\b([Hh])eeft David\b/g, '$1eb je').replace(/\b([Ii])s David\b/g, function (x, i) { return i === 'I' ? 'Ben je' : 'ben je'; })
    .replace(/\b(door|van|aan|voor|bij|op|met|naar|over) David\b(?! (?:zelf )?(?:heeft|is)\b)/gi, '$1 jou')
    .replace(/\bDavid((?: (?:zelf|nu|al|ook|nog|niet|er|ze|het|dat|die|alles)){0,2}) heeft\b/g, 'David$1 hebt').replace(/\bDavid((?: (?:zelf|nu|al|ook|nog|niet|er)){0,2}) is\b/g, 'David$1 bent')
    .replace(/\b([Aa])lleen David\b/g, '$1lleen jij')
    .replace(/(^|[.!?]\s+)Davids?\b/g, '$1Je').replace(/\bDavids?\b/g, 'je')
    .replace(/[*_#>|]/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ').trim();
  s = hoofd(s.replace(/^[\s,;:.–—-]+/, ''));
  const m = max || ZIN_MAX;
  if (s.length <= m) return s;
  const k = s.slice(0, m - 1), sp = k.lastIndexOf(' ');
  return (sp > m * 0.6 ? k.slice(0, sp) : k).replace(/[\s,;:–—-]+$/, '') + '…';
}
// De eerste zin die iets zegt; "Tabula 0.18.0 is uitgegeven" breekt niet op de punt in een versienummer
function eersteZin(t) {
  const s = String(t || '').trim();
  const m = /^(.{25,}?[.!?])(?=\s+[A-ZÀ-Ý'"‘“]|$)/.exec(s);
  return (m ? m[1] : s).replace(/[.]$/, '');
}

function standVan(w, reg, nu) {
  const s = String(w.status || '');
  if (s === 'klaar') return 'klaar';
  if (s === 'gestart' || s === 'starten') {
    // Alleen "bezig" als het agentregister het zegt; vlak na de start staat de agent er nog niet in. Een rij zonder levende agent staat in de rij.
    const r = w.job_id && reg ? reg[w.job_id] : null;
    if (r) return r.status === 'done' ? 'klaar' : r.status === 'running' || r.status === 'pending' ? 'bezig' : 'straks';
    return (nu || Date.now()) - Date.parse(w.gestart_op || '') < 10 * 60 * 1000 ? 'bezig' : 'straks';
  }
  if (s === 'geblokkeerd') return /^\s*david/i.test(String(w.geblokkeerd_door || '')) ? 'wacht' : 'straks';
  if (s === 'open') return 'straks';
  return null;   // vervallen, mislukt en wat we niet kennen: niet in beeld als wijziging
}
function klaarOp(w, reg) {
  if (w.klaar_op) return w.klaar_op;
  const r = w.job_id && reg ? reg[w.job_id] : null;
  return r && r.ended ? new Date(r.ended).toISOString() : null;
}
// Een vaste ronde (label eindigt op een datum)
const routine = function (w) { return /-(\d{4}-\d{2}-\d{2}|\d{8})$/.test(String(w.label || '')); };
const isRegel = function (w) { return w.soort === 'nacontrole' || REGEL_RE.test(String(w.samenvatting || '')); };

// Rijen → verzoeken. Alleen binnen dezelfde app: een vervolg in een andere app is daar een eigen regel.
function groepeer(rijen) {
  const op = {}, ouder = {};
  rijen.forEach(function (w) { op[w.id] = w; ouder[w.id] = w.id; });
  const vind = function (x) { while (ouder[x] !== x) { ouder[x] = ouder[ouder[x]]; x = ouder[x]; } return x; };
  const een = function (a, b) { const p = vind(a), q = vind(b); if (p !== q) ouder[Math.max(p, q)] = Math.min(p, q); };
  const bron = {};
  rijen.forEach(function (w) {
    if (w.ouder_id != null && op[w.ouder_id] && op[w.ouder_id].app === w.app) een(w.id, w.ouder_id);
    const s = AF.bronSleutel(w.bron);
    if (s) { const k = w.app + '|' + s; if (bron[k] != null) een(w.id, bron[k]); else bron[k] = w.id; }
  });
  const uit = {};
  rijen.forEach(function (w) { const r = vind(w.id); (uit[r] = uit[r] || []).push(w); });
  Object.keys(uit).forEach(function (r) { uit[r].sort(function (a, b) { return a.id - b.id; }); });
  return uit;
}

// o: { rijen, reg, appVan(label), rapport(job) → {uitkomst, slot, merk, plek, stukken}|null, merk: {wv: zin}, liveMs }
function maak(o) {
  const reg = o.reg || {}, merk = o.merk || {};
  const rijen = (o.rijen || []).map(function (w) {
    const app = o.appVan(w.label);
    return app ? Object.assign({}, w, { id: Number(w.id), ouder_id: w.ouder_id == null ? null : Number(w.ouder_id), app: app, stand: standVan(w, reg, o.nu), klaar: klaarOp(w, reg) }) : null;
  }).filter(function (w) { return w && w.stand; });
  const groepen = groepeer(rijen), groepVan = {}, perId = {};
  Object.keys(groepen).forEach(function (g) { groepen[g].forEach(function (w) { groepVan[w.id] = g; perId[w.id] = w; }); });
  const rapCache = {};
  const rap = function (w) {
    if (!w.job_id || w.stand !== 'klaar') return null;
    if (!(w.job_id in rapCache)) rapCache[w.job_id] = o.rapport ? o.rapport(w.job_id) || null : null;
    return rapCache[w.job_id];
  };
  const titel = function (w) { return w.titel || gewoon(w.samenvatting || AF.schoon(String(w.label || '').replace(/^\s*machinekamer\s*:\s*/i, '').replace(/[-_]+/g, ' ')), 160);   /* wv5480: dezelfde titel als in Agents */ };
  // "…; staat nog uit" is niet meer waar zodra de nieuwe versie draait of een latere klus van hetzelfde verzoek klaar is
  const ingehaald = function (w, r) {
    if (r && r.merk === 'wacht' && /\b(uitrol|live|versie|update)\b/i.test(r.slot || '') && !/\bkaart\b/i.test(r.slot || '') && o.liveMs && Date.parse(w.klaar) < o.liveMs) return true;
    return groepen[groepVan[w.id]].some(function (x) { return x.id !== w.id && x.stand === 'klaar' && String(x.klaar) > String(w.klaar) && !isRegel(x); });
  };
  const bij = function (z, in_, w) {
    if (w && !groepen[groepVan[w.id]].some(function (x) { return x.stand === 'wacht'; })) z = String(z).replace(WACHT_RE, '');   // er staat geen vraag meer open
    if (w && o.liveMs && Date.parse(w.klaar) < o.liveMs) z = String(z).replace(UUR_RE, '');
    if (w && o.liveMs && Date.parse(w.klaar) < o.liveMs && !/\b(kaart|ja|akkoord)\b/i.test((rap(w) || {}).slot || '') && !NOG_UIT_RE.test(z)) z = z.replace(/\bstraks\s+/g, '');
    return in_ ? String(z).replace(NOG_UIT_RE, '').replace(/\bstraks\s+/g, '') : z;
  };
  // Wat hij merkt: de zin die de klus zelf opgaf, anders de eerste zin van de uitkomst, anders de titel
  // max: op een klus-pagina staat de zin heel (KLUS_MAX), in een lijst kort (ZIN_MAX)
  const zin = function (w, max) {
    const r = rap(w), m = max || ZIN_MAX;
    if (typeof merk[w.id] === 'string' && merk[w.id].trim()) return gewoon(bij(merk[w.id], ingehaald(w, r), w), m);
    if (r && r.merkzin) return gewoon(bij(r.merkzin, ingehaald(w, r), w), m);
    return r && r.uitkomst ? gewoon(bij(eersteZin(r.uitkomst), ingehaald(w, r), w), m) : titel(w);
  };
  const demo = function (r) { return r ? r.stukken.find(function (s) { return /\b(demo|voorbeeld|proef|mock-?up)\b/i.test(s.naam) && /\.html?$/i.test(s.naam); }) || null : null; };
  const stukLink = function (w, s) { return '/?app=bestanden&bestand=' + w.job_id + '/' + s.n; };
  const stukNaam = function (s) { return gewoon(String(s.naam).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' '), 60); };
  const open = function (w) {
    const r = rap(w);
    if (!r) return null;
    const d = demo(r);
    if (d) return { tekst: 'Open de demo', link: stukLink(w, d) };
    if (r.open) return r.open;
    return null;
  };
  // Klaar, maar de rapportregel zei "wacht op de uitrol" en er was sindsdien geen nieuwe versie
  const nietLive = function (w) {
    const r = rap(w);
    return !!(r && r.merk === 'wacht' && /\b(uitrol|live|versie|update)\b/i.test(r.slot || '') && !/\bkaart\b/i.test(r.slot || '') && o.liveMs && Date.parse(w.klaar) > o.liveMs);
  };
  const scoor = function (w) {
    const r = rap(w);
    let s = 0;
    if (r) {
      if (r.uitkomst) s += 2;
      if (r.merk === 'probeer') s += 3;
      if (r.merk === 'wacht' && !/\bkaart\b/i.test(r.slot || '')) s += 1;
      if (demo(r)) s += 2;
    }
    if (merk[w.id]) s += 1;
    if (isRegel(w)) s -= 3;
    return s;
  };
  const regel = function (w, meer) {
    const uit = { wv: w.id, app: w.app, op: w.klaar, zin: zin(w) };
    const op = open(w);
    if (op) uit.open = op;
    if (nietLive(w)) uit.niet_live = true;
    const r = rap(w);
    if (r && nieuwStand(w, r) === 'jij') uit.jij = true;   // wv5138: klaar, en wacht op zijn antwoord
    if (meer) uit.meer = meer;
    return uit;
  };
  function veranderd() {
    const uit = [];
    Object.keys(groepen).forEach(function (g) {
      const dagen = {};
      groepen[g].forEach(function (w) { if (w.stand === 'klaar' && w.klaar) (dagen[amsDag(w.klaar)] = dagen[amsDag(w.klaar)] || []).push(w); });
      Object.keys(dagen).forEach(function (d) {
        const l = dagen[d].map(function (w) { return { w: w, s: scoor(w) }; }).sort(function (a, b) { return b.s - a.s || String(b.w.klaar).localeCompare(String(a.w.klaar)); });
        if (l[0].s <= 0 && (isRegel(l[0].w) || routine(l[0].w))) return;   // alleen nakijkwerk of een vaste ronde zonder uitkomst: niets veranderd
        const r = regel(l[0].w, l.length - 1);
        if (/^niets veranderd\b|\bis er nog niet\b|\bnog niet (?:af|klaar)\b|^nog geen\b|^er is niets\b/i.test(r.zin)) return;   // staat wel bij de klus zelf
        uit.push(r);
      });
    });
    return uit.sort(function (a, b) { return String(b.op).localeCompare(String(a.op)); });
  }
  function bezig() {
    return rijen.filter(function (w) { return w.stand === 'bezig'; }).map(function (w) { return { wv: w.id, app: w.app, zin: titel(w), sinds: w.gestart_op || null }; })
      .sort(function (a, b) { return String(b.sinds || '').localeCompare(String(a.sinds || '')); });
  }
  // wv5489: k = { per, elders } van codeKaarten (null = kaarten niet te lezen). Een rij op David zonder open kaart staat gewoon in de rij.
  const wanneer = function (w, k) {
    if (w.stand === 'wacht' && k && k.elders && k.elders[w.id]) return { soort: 'plek', tekst: k.elders[w.id] };
    if (w.stand === 'wacht' && !(k && !k.per[w.id])) return { soort: 'antwoord' };
    const t = w.niet_voor ? Date.parse(w.niet_voor) : NaN;
    if (isFinite(t) && t > (o.nu || Date.now())) return { soort: 'datum', op: new Date(t).toISOString() };
    return { soort: 'rij' };
  };
  function straks(k) {
    return rijen.filter(function (w) { return w.stand === 'straks' || (w.stand === 'wacht' && k && ((k.elders || {})[w.id] || !k.per[w.id])); }).map(function (w) { return { wv: w.id, app: w.app, zin: titel(w), wanneer: wanneer(w, k), v: Number.isFinite(Number(w.volgorde)) && w.volgorde != null ? Number(w.volgorde) : 100 }; })
      // wv5138: de volgorde waarin het echt aan de beurt komt: eerst de rij (volgorde van de werkvoorraad), dan wat op een datum wacht
      .sort(function (a, b) { return String(a.wanneer.op || '0').localeCompare(String(b.wanneer.op || '0')) || a.v - b.v || a.wv - b.wv; })
      .map(function (x) { delete x.v; return x; });
  }
  // ── wv5138 (David 25-12-2026: "Ik zie dat er veel agents klaar zijn; ik zie het nergens terug"): wat er nieuw is voor hem ──
  // Alleen klussen die zelf zeiden wat hij merkt (regel "Merkbaar:"); per klus één zin, waar hij het ziet en de knop. stand: 'nu' = te zien,
  // 'uit' = gebouwd maar nog niet te zien. Wat op zijn antwoord wacht staat al bij "Wacht op jou" (dezelfde kaart) en komt hier niet nog eens.
  const nazaat = function (w, stand) {   // een vervolg op precies deze klus is klaar, loopt of staat in de rij
    return groepen[groepVan[w.id]].some(function (x) {
      if (x.stand !== stand || isRegel(x) || (stand === 'klaar' && !(String(x.klaar) > String(w.klaar)))) return false;
      for (let y = perId[x.ouder_id], n = 0; y && n < 20; y = perId[y.ouder_id], n++) if (y.id === w.id) return true;
      return false;
    });
  };
  const nieuwStand = function (w, r) {
    const slot = r.slot || '', opUitrol = r.merk === 'wacht' && UITROL_RE.test(slot) && !/\bkaart\b/i.test(slot), live = !!o.liveMs && Date.parse(w.klaar) < o.liveMs;
    if (opUitrol) return live ? 'nu' : 'uit';
    const open = NIET_UIT_RE.test(String(r.uitkomst || '')) || (r.merk === 'wacht' && !/https:\/\//.test(slot));
    if (!open || nazaat(w, 'klaar')) return 'nu';
    if (groepen[groepVan[w.id]].some(function (x) { return x.stand === 'wacht'; })) return 'jij';
    // de kaart is beantwoord en er loopt of komt geen vervolg meer: dan is het gebeurd
    return /\bkaart\b/i.test(slot) && !nazaat(w, 'bezig') && !nazaat(w, 'straks') ? 'nu' : 'uit';
  };
  // kaarten = {wv: kaart} van wat nu open op hem wacht; is de kaart er niet (meer), dan is het gewoon klaar en nog uit
  function nieuw(kaarten) {
    const uit = [], woord = {};
    rijen.filter(function (w) { return w.stand === 'klaar' && w.klaar && (o.nu || Date.now()) - Date.parse(w.klaar) < NIEUW_DAGEN * DAG_MS; })
      .sort(function (a, b) { return String(b.klaar).localeCompare(String(a.klaar)); }).forEach(function (w) {
        const r = rap(w);
        if (!r || !r.merkzin || r.merk === 'mislukt' || NIEUW_KAART_RE.test(r.merkzin)) return;
        const niets = /^(?:(?:nu|nog|voorlopig) )*niets\b/i.test(r.merkzin);
        let stand = nieuwStand(w, r), z = '';
        if (niets) {   // "Nog niets": alleen als er iets klaarligt dat hij straks krijgt
          if (!STAAT_UIT_RE.test(String(r.uitkomst || '')) || nazaat(w, 'klaar')) return;
          stand = 'uit'; z = gewoon(eersteZin(r.uitkomst).replace(STAAT_UIT_RE, ''), ZIN_MAX);
        } else z = gewoon(bij(r.merkzin, stand === 'nu', w), ZIN_MAX);
        if (stand === 'jij' && kaarten && !groepen[groepVan[w.id]].some(function (x) { return x.stand === 'wacht' && kaarten[x.id]; })) stand = 'uit';
        if (stand === 'jij' || !z) return;
        // Twee klussen die hetzelfde zeggen (gebouwd, daarna live): alleen de laatste
        const l = plat(z).split(' ').filter(function (x) { return x.length > 3; }), al = woord[w.app] = woord[w.app] || [];
        if (l.length && al.some(function (q) { return l.filter(function (x) { return q.indexOf(x) >= 0; }).length >= 0.6 * Math.min(l.length, q.length); })) return;
        al.push(l);
        const x = { wv: w.id, app: w.app, op: w.klaar, zin: z, stand: stand }, op = open(w), waar = stand === 'nu' ? waarUit(r) : null;
        if (op) x.open = op;
        if (waar) x.waar = waar;
        uit.push(x);
      });
    return uit;
  }
  // Eén klus met zijn hele verzoek. o.woorden(bron, aangemaakt) → {soort: 'vraag'|'ja', tekst, op}|null; kaarten: wv → kaart-id
  function klus(id, k) {
    const w = perId[Number(id)];
    if (!w) return null;
    const g = groepen[groepVan[w.id]], r = rap(w);
    // Zijn eigen woorden: eerst bij deze klus, dan bij de andere van het verzoek. Niet gevonden = dat zeggen we niet, we verzinnen geen reden.
    const woord = function (x) { return k.woorden(x.bron, x.aangemaakt, titel(x) + ' ' + String(x.label || '').replace(/[-:]+/g, ' ')); };
    let waarom = null;
    if (w.herkomst !== 'eigen') {
      for (const x of [w].concat(g)) { const y = x.herkomst === 'eigen' ? null : woord(x); if (y) { waarom = y; break; } }
      if (!waarom) waarom = { soort: routine(w) || w.soort === 'nacontrole' ? 'vast' : 'onbekend', tekst: null };   // wv5061: een vaste ronde heeft geen verzoek
    } else {
      const v = g.find(function (x) { return x.id !== w.id && x.herkomst !== 'eigen'; });
      waarom = { soort: 'zelf', tekst: v ? titel(v) : null };
    }
    const stap = function (x) {
      const s = { wv: x.id, stand: x.stand, zin: x.stand === 'klaar' ? zin(x, KLUS_MAX) : titel(x) };
      if (x.stand === 'klaar') { s.op = x.klaar; const q = rap(x); if (q && q.bewaard) s.rapport = x.job_id; const op = open(x); if (op) s.open = op; if (nietLive(x)) s.niet_live = true; const wr = q ? waarUit(q) : null; if (wr) s.waar = wr;
        const st = q ? q.stukken.filter(function (y) { return !(op && op.link === stukLink(x, y)); }).slice(0, 6).map(function (y) { return { naam: stukNaam(y), link: stukLink(x, y) }; }) : [];
        if (st.length) s.stukken = st; }
      if (x.stand === 'bezig') s.op = x.gestart_op || null;
      if (x.stand === 'straks' || x.stand === 'wacht') s.wanneer = wanneer(x, k.elders ? { per: k.kaarten, elders: k.elders } : null);
      if (x.stand !== 'klaar' && x.stand !== 'bezig') s.af = true;
      if (k.kaarten[x.id]) s.kaart = k.kaarten[x.id];
      return s;
    };
    const uit = { wv: w.id, app: w.app, titel: w.stand === 'klaar' ? zin(w, KLUS_MAX) : titel(w), waarom: waarom, stappen: g.filter(function (x) { return x.id === w.id || x.stand !== 'klaar' || !isRegel(x) || !!(rap(x) && rap(x).uitkomst && x.soort !== 'nacontrole'); }).map(stap) };
    // In de uitleg geen zinnen over hoe het online kwam; die zijn na een uur niet meer waar
    if (r && r.uitkomst) { const vol = gewoon((r.uitkomst.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*/g) || []).filter(function (x) { return !TECH_RE.test(x); }).join(' '), 600); if (vol && vol.replace(/\W/g, '') !== uit.titel.replace(/\W/g, '')) uit.uitleg = vol; }
    return uit;
  }
  const appVanWv = function (id) { const w = perId[Number(id)]; return w ? w.app : null; };
  const titelVanWv = function (id) { const w = perId[Number(id)]; return w ? titel(w) : null; };
  return { veranderd: veranderd, nieuw: nieuw, bezig: bezig, straks: straks, klus: klus, appVanWv: appVanWv, titelVanWv: titelVanWv };
}

// ── Davids eigen woorden bij een bron ──
// berichten: [{t: ms, soort: 'bericht'|'knop', tekst}] uit het app-log. Eerst op de woorden die in de bron staan (dezelfde dag of de dag
// ervoor), anders op de minuut (± 2). Een knop geeft de vraag waarop hij Ja zei. Niets gevonden = de woorden uit de bron zelf.
const plat = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); };
function berichtSchoon(t) {
  return String(t || '').replace(/^\s*\[via Engineer-knop[^\]]*\]\s*/i, '').replace(/\s*Context \(automatisch meegestuurd\):[\s\S]*$/i, '').replace(/\s+/g, ' ').trim();
}
// Een bericht met meer dan één opdracht: begin bij de zin die de bron aanhaalt, dan staat bij elke klus zijn eigen stuk
function vanaf(t, los) {
  const w = plat(los).split(' ').filter(Boolean).slice(0, 5);
  if (w.length < 3) return t;
  const m = new RegExp('(^|[^\\p{L}\\p{N}])' + w.join('[^\\p{L}\\p{N}]+'), 'iu').exec(t);
  if (!m || m.index < 60) return t;
  const voor = t.slice(0, m.index + 1), p = Math.max(voor.lastIndexOf('. '), voor.lastIndexOf('? '), voor.lastIndexOf('! '), voor.lastIndexOf('; '));
  return p > 0 ? '… ' + t.slice(p + 2) : t;
}
const WOORDEN_MAX = 6000;   // wv5061: zijn eigen woorden heel; het scherm klapt ze in
function maakWoorden(o) {
  const L = (o.berichten || []).map(function (b) { return { t: b.t, soort: b.soort, tekst: b.tekst, plat: plat(b.tekst) }; });
  const cache = {};
  return function (bron, aangemaakt, over) {
    const b = String(bron || '').trim(), sl = b + '|' + (over || '');
    if (!b) return null;
    if (sl in cache) return cache[sl];
    return (cache[sl] = zoek(b, aangemaakt, over));
  };
  // Alleen op de minuut gevonden: dan moet het bericht ook over deze klus gaan (minstens één inhoudswoord gelijk), anders is het toeval
  function gaatOver(tekst, over) {
    const w = plat(over).split(' ').filter(function (x) { return x.length >= 5; }).map(function (x) { return x.slice(0, 6); });
    return w.some(function (x) { return (' ' + tekst).indexOf(' ' + x) >= 0; });
  }
  function zoek(b, aangemaakt, over) {
    const nrs = AF.besluitNrs(b);
    if (nrs.length) { const v = o.besluitVraag ? o.besluitVraag(nrs[0]) : null; return v ? { soort: 'ja', tekst: gewoon(v, 300), op: null } : null; }
    if (!/\bDavid\b/.test(b)) return null;
    const m = /\bDavid\D{0,24}?(\d{1,2})-(\d{1,2})(?:-(\d{4}))?(?:\D{1,4}(\d{1,2})[:.](\d{2}))?/.exec(b);
    const jaar = m && m[3] ? Number(m[3]) : new Date(aangemaakt || Date.now()).getUTCFullYear();
    const dag = m ? Date.UTC(jaar, Number(m[2]) - 1, Number(m[1])) : NaN;
    // Nederlandse kloktijd → UTC (zomer- of wintertijd van die dag)
    let t = NaN;
    if (isFinite(dag) && m[4] != null) {
      const u = dag + (Number(m[4]) * 60 + Number(m[5])) * 60000;
      const ams = new Date(u).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).replace(' ', 'T') + 'Z';
      t = u - (Date.parse(ams) - u);
    }
    const los = (AF.bronWoorden(b) || '').replace(/^["“”'\s]+|["“”'\s]+$/g, '');
    const sl = plat(los).slice(0, 40), venster = isFinite(dag) ? L.filter(function (x) { return x.t > dag - DAG_MS && x.t < dag + 2 * DAG_MS; }) : [];
    let raak = sl.length >= 8 ? venster.find(function (x) { return x.soort === 'bericht' && x.plat.indexOf(sl) >= 0; }) : null;
    if (!raak && isFinite(t)) raak = L.filter(function (x) { return Math.abs(x.t - t) <= 120000 && gaatOver(x.plat, over); }).sort(function (x, y) { return Math.abs(x.t - t) - Math.abs(y.t - t); })[0] || null;
    if (raak) {
      const q = /op de vraag:\s*([\s\S]+)$/i.exec(raak.tekst);
      if (raak.soort === 'knop' || q) { const v = q ? hoofd(gewoon(q[1].replace(/^\s*Zal ik dit op de werklijst van de machinekamer zetten:\s*/i, ''), 300)) : ''; if (v) return { soort: 'ja', tekst: v, op: new Date(raak.t).toISOString() }; }
      else { const v = vanaf(berichtSchoon(raak.tekst), los); if (v) return { soort: 'vraag', tekst: v.length > WOORDEN_MAX ? v.slice(0, WOORDEN_MAX - 1).replace(/\s+\S*$/, '') + '…' : v, op: new Date(raak.t).toISOString() }; }
    }
    if (/^app\s+\d{1,2}-\d{1,2}\b/i.test(los)) return null;   // wv5060: een vindplaats ("app 9-11 09:55 (David, …)") zijn niet zijn woorden
    return los.length >= 12 && !/^(ja|nee)\b/i.test(los) ? { soort: 'vraag', tekst: los, op: isFinite(t) ? new Date(t).toISOString() : null } : null;
  }
}

// ── de knop uit een rapportregel ──
// "Probeer het: Apps › Vastgoed › Waarde", "Probeer het: https://…". modules = [{id, naam, kort}] uit de catalogus van de app.
const URL_RE = /https:\/\/[^\s<>"'`)\]]+/;
function openUit(slotPlek, uitkomst, modules) {
  const p = String(slotPlek || '');
  const u = URL_RE.exec(p) || (slotPlek != null ? URL_RE.exec(String(uitkomst || '')) : null);
  if (u) {
    try {
      const x = new URL(u[0].replace(/[.,;:!?]+$/, ''));
      if (x.protocol === 'https:' && !x.username && !x.password && x.hostname !== 'github.com') {
        if (x.hostname === 'app.socev.dev') { if (x.pathname === '/' && !x.search && /\boverzicht\b/i.test(p)) return { tekst: 'Open het Overzicht', link: '/?app=overzicht' }; if (x.search || x.pathname !== '/') return { tekst: 'Bekijk het', link: x.pathname + x.search + x.hash }; }
        else return { tekst: 'Open ' + (x.hostname === 'mail.google.com' ? 'Gmail' : x.hostname.replace(/^www\./, '')), link: x.href };
      }
    } catch (e) { /* geen geldig adres: door naar de naam */ }
  }
  const delen = p.split('›').map(function (s) { return s.replace(/\(.*$/, '').trim().toLowerCase(); });
  for (const d of delen) {
    if (!d || d === 'apps') continue;
    if (/^(overzicht|voor jou|socev-app)$/.test(d)) return { tekst: 'Open het Overzicht', link: '/?app=overzicht' };
    const m = (modules || []).find(function (x) { return [x.id, x.naam, x.kort, 'ovis ' + x.naam].some(function (n) { return n && String(n).toLowerCase() === d; }); });
    if (m) return { tekst: 'Open ' + m.naam, link: '/?app=' + m.id };
  }
  return null;
}

module.exports = { maak: maak, waarUit: waarUit, maakWoorden: maakWoorden, openUit: openUit, gewoon: gewoon, eersteZin: eersteZin, standVan: standVan, groepeer: groepeer };
