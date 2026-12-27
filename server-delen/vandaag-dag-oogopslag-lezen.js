'use strict';
// server-delen/vandaag-dag-oogopslag-lezen.js — uit server.js geknipt (regels 12153–12421 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appKlok, appN8n, appN8nBasis, appN8nRijen, appStaat, appStuur, appWeiger, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appSleutelMasker, dagplanStand
// ── Vandaag (fase 6a, wv136; bouwplan § 4.9): je dag in één oogopslag, alleen lezen ──
// Bronnen die er al waren, geen nieuwe schrijfroute: agenda vandaag/morgen en de Gmail-concepten via de leesacties `agenda` en
// `mail_zoeken` van *AI - Agenda-Wachter API* (de pod zoekt het webhookpad zelf op in n8n, zodat het niet in de code staat),
// het actielijstje uit Data Table `voorwerk_portie` (sinds wv576 met de volle tekst, zonder patiëntvangnet) en de
// voorwerkpagina's uit `00_Systeem/Voorwerk/`. Alles alleen in het geheugen van de pod (3 min, alle apparaten delen het), niets op
// schijf; de app houdt het alleen in het geheugen (§ 4.11). Omschrijvingen van afspraken en de inhoud van concepten komen niet mee.
// Agendatitels komen volledig mee: de app leest alleen David, en naar hem toe filteren we nooit op mogelijke patiëntgegevens
// (wv576, David 16-10: "Jij moet NOOIT dingen filteren naar mij toe"; was Fable-review wv136 #2). Ook op een apparaat met een vaste
// plek alles, ook Gezin/Schapies en concepten (wv1901/wv3446).
const APP_VANDAAG_CACHE_MS = 3 * 60 * 1000;   // n8n bewaart elke run van de Agenda-API met inhoud (Fable-review wv136 #1): zuinig lezen
const APP_AGENDA_WF = process.env.APP_AGENDA_WF || 'JD0yNxPq79jXk25J';          // AI - Agenda-Wachter API (alleen lezen)
const APP_PORTIE_TABEL = process.env.APP_PORTIE_TABEL || 'jTz5tgWWPhkFz9Be';    // n8n Data Table voorwerk_portie
const APP_PORTIE_LEES = 400;   // wv3710: de weekstapel moet er de hele week in zitten; wv4503: sinds 2-12-2026 komt de stapel elke werkdag (± 40 rijen per dag), dus 4 pagina's van 100
const APP_VOORWERK_DIR = path.join(process.env.APP_VAULT_DIR || process.env.VAULT_DIR || '/opt/data/AI_SecondBrain', '00_Systeem', 'Voorwerk');
const APP_VOORWERK_MAX = 64 * 1024;
const APP_GMAIL_CONCEPTEN = 'https://mail.google.com/mail/?authuser=d.schaap@gmail.com#drafts';

function appYmd(t) {   // lokale kalenderdag (Europe/Amsterdam) als JJJJ-MM-DD
  return new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
}
function appYmdPlus(ymd, n) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function appKort(s, n) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
}
// Webhookpad uit de workflow zelf (1 uur bewaard; bij een 404 opnieuw), zodat het niet in de code staat. Met naam: alleen die
// webhookknoop (wv173: AI - Voorwerk-knoppen heeft er twee); zonder naam de eerste.
async function appWebhookUrl(wf, naam, cacheSleutel, opnieuw) {
  const c = appStaat[cacheSleutel];
  if (!opnieuw && c && Date.now() - c.op < 3600000) return c.url;
  const w = await appN8n('/workflows/' + encodeURIComponent(wf));
  const knoop = ((w && w.nodes) || []).find(function (k) { return k && k.type === 'n8n-nodes-base.webhook' && k.parameters && typeof k.parameters.path === 'string' && (!naam || k.name === naam); });
  const pad = knoop && knoop.parameters.path;
  if (!pad || !/^[A-Za-z0-9_-]{4,80}$/.test(pad)) throw new Error('webhook niet gevonden (' + wf + ')');
  appStaat[cacheSleutel] = { url: appN8nBasis() + '/webhook/' + pad, op: Date.now() };
  return appStaat[cacheSleutel].url;
}
function appAgendaUrl(opnieuw) { return appWebhookUrl(APP_AGENDA_WF, null, 'agendaUrl', opnieuw); }
// opts.timeoutMs: eigen grens per aanroeper (wv2641: mail_zoeken met 25 volle nieuwsbrieven duurt gemeten 8-9 s, onder last > 15 s).
// wv5161 (25-12-2026): Gmail-vragen gaan in n8n langs één teller per postvak per minuut (Googles limiet). Is het druk, dan wacht het luik zelf even:
// hooguit 75 s, met voorrang: true (David kijkt naar zijn scherm) 8 s. Die wachttijd komt bovenop de eigen grens van de aanroeper. Lukt het dan nog
// niet, dan antwoordt het luik 429 en gooien we een fout: een aanroeper ziet nooit een lege lijst.
function luikWacht(body) { return /^mail_/.test(String((body || {}).actie || '')) ? (body.voorrang === true ? 8 : 75) : 0; }
async function luikDruk(r) {
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  const s = Math.max(1, Math.min(600, Number(j && j.wacht_s) || 60)), e = new Error('Gmail is even druk, over ' + s + ' s opnieuw');
  e.code = 'gmail_druk'; e.wacht_s = s; return e;
}
// wv5171: herkomst 'pod' (of 'pod:<deel>', gezet door laadDeel): vaste code, blijft op de gewone Gmail-weg. Vragen van Socev en agenten hebben dat veld niet.
async function appAgendaApi(body, opts) {
  const geheim = process.env.N8N_WEBHOOK_AGENDA_API;
  const ms = opts && opts.timeoutMs > 0 ? Math.min(opts.timeoutMs, 120000) : 15000;
  if (!geheim) throw new Error('agenda-luik niet ingericht');
  const wacht = luikWacht(body);
  for (let poging = 0; poging < 2; poging++) {
    const url = await appAgendaUrl(poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(Object.assign({ secret: geheim, herkomst: 'pod' }, wacht ? { wacht_max_s: wacht } : {}, body)), signal: AbortSignal.timeout(ms + wacht * 1000) });
    if (r.status === 404 && poging === 0) continue;
    if (r.status === 429) throw await luikDruk(r);
    if (!r.ok) throw new Error('agenda-luik http ' + r.status);
    return r.json();
  }
  throw new Error('agenda-luik niet gevonden');
}
// Afspraken van één dag: hele dag (start <= dag < einde) of met tijd (overlapt de dag, lokaal gerekend).
function appAfspraken(events, dag) {
  const uit = [];
  (Array.isArray(events) ? events : []).forEach(function (e) {
    if (!e || e.status === 'cancelled' || typeof e.start !== 'string') return;
    const hele = /^\d{4}-\d{2}-\d{2}$/.test(e.start);   // alleen op de vorm (Fable-review wv136 #4)
    let erop, van = null, tot = null, meerdaags = false;
    if (hele) {
      const eind = /^\d{4}-\d{2}-\d{2}$/.test(String(e.einde || '')) ? e.einde : appYmdPlus(e.start, 1);
      erop = e.start <= dag && dag < eind;
      meerdaags = appYmdPlus(e.start, 1) < eind;
    } else {
      const s = Date.parse(e.start), t = Date.parse(e.einde || e.start);
      if (!isFinite(s)) return;
      const sd = appYmd(s), td = appYmd(Math.max(s, (isFinite(t) ? t : s) - 1));
      erop = sd <= dag && dag <= td;
      meerdaags = sd !== td;
      van = sd === dag ? appKlok(e.start) : null;               // begon eerder: geen begintijd
      tot = isFinite(t) && td === dag ? appKlok(e.einde) : null;   // loopt door: geen eindtijd
    }
    if (!erop) return;
    uit.push({ kalender: appKort(e.kalender, 20), titel: appKort(e.titel || '(zonder titel)', 200),
      locatie: e.locatie ? appKort(e.locatie, 120) : null, verborgen: false,
      hele_dag: hele, meerdaags: meerdaags, start: String(e.start).slice(0, 32), van: van, tot: tot });
  });
  uit.sort(function (a, b) { return (a.hele_dag === b.hele_dag ? 0 : a.hele_dag ? -1 : 1) || (Date.parse(a.start) || 0) - (Date.parse(b.start) || 0); });
  return uit.slice(0, 40);
}
const APP_KEUZE = { gedaan: 'gedaan', later: 'later', laten_vallen: 'laten vallen' };
const APP_TERUG_MS = 60 * 1000;   // ↩️ staat in Telegram een minuut na de keuze (AI - Voorwerk-knoppen, VENSTER); n8n neemt hem tot 2 min
// Een tik die nog loopt: claim < 2 min oud (zelfde grens als Rij toetsen en Bericht opbouwen in AI - Voorwerk-knoppen).
function appPortieLopend(r, nu) { return r.status === 'bezig' && nu - Date.parse(r.updatedAt || '') < 120000; }
// wv3710 (3C121): één regel van het actielijstje (daglijst of weekstapel) zoals de app hem krijgt
function appActieRegel(r, nu) {
  const k = APP_KEUZE[r.keuze] ? r.keuze : null;
  const verlopen = r.status === 'verlopen' || !(Number(r.verloopt) > nu);
  // wv173: de stand zoals de knoppen in Telegram hem zien (Bericht opbouwen): een tik die loopt, al afgehandeld (verbruikt)
  const stand = appPortieLopend(r, nu) ? 'bezig' : k || (r.status === 'klaar' ? 'nog niet verstuurd' : r.status === 'verbruikt' ? 'al afgehandeld' : verlopen ? 'verlopen' : 'open');
  const terugTot = k && r.herhaal !== true && !verlopen && ['afgehandeld', 'bezig'].indexOf(r.status) >= 0 && Date.parse(r.getikt_op || '') + APP_TERUG_MS > nu
    ? new Date(Date.parse(r.getikt_op) + APP_TERUG_MS).toISOString() : null;
  return { positie: Number(r.positie) || 0, regel: appKort(S.appSleutelMasker(String(r.regel || r.titel || '').replace(/^\d+\.\s*/, '')), 220), bron: appKort(r.bron, 30),
    stand: stand,
    later_tot: k === 'later' && /^\d{4}-\d{2}-\d{2}$/.test(String(r.later_tot)) ? r.later_tot : null,
    op: k && r.getikt_op ? String(r.getikt_op).slice(0, 32) : null, blok: !!r.blok_op,
    herhaal: r.herhaal === true,
    // wv3698 (3C36): teller en vraag uit Kies portie (AI - Voorwerk). aanbod is altijd aanwezig (null = rij van vóór wv3698): daaraan
    // ziet de app dat deze pod de Later-keuzes en de besluitknoppen kent. vraag: 'besluit' (3e keer of vaker) | 'verlopen' (uiterlijk voorbij).
    aanbod: Number.isInteger(Number(r.aanbod)) && Number(r.aanbod) > 0 ? Number(r.aanbod) : null,
    aanbod_sinds: /^\d{4}-\d{2}-\d{2}$/.test(String(r.aanbod_sinds)) ? r.aanbod_sinds : null,
    // wv4700 (A1b): ook 'gedaan' (lijkt al gedaan: dezelfde knoppen als verlopen, Gebeurd / Kan alsnog / Vervalt)
    vraag: r.vraag === 'besluit' || r.vraag === 'verlopen' || r.vraag === 'gedaan' ? r.vraag : null,
    gisteren: r.gisteren === true,
    // wv4700 (A1b, systeemreview 8-12): week | vraag (daglijst) of geparkeerd | wacht | socev (dichte groepen in de app); null = rij van vóór wv4700
    groep: ['week', 'vraag', 'geparkeerd', 'wacht', 'socev'].indexOf(r.groep) >= 0 ? r.groep : null,
    hard: /^\d{4}-\d{2}-\d{2}$/.test(String(r.hard)) ? r.hard : null,
    notitie: k === 'later' && (r.notitie === 'wacht op iemand' || r.notitie === 'doorgegeven') ? r.notitie : null,
    // wv452: geen Telegram-message_id meer nodig (het lijstje van 07:05 staat sinds 12-10 alleen in de app; Rij toetsen eist hem alleen bij een tik in Telegram)
    knoppen: stand === 'open' && /^[0-9a-f]{32}$/.test(String(r.nonce || '')),
    terug_tot: terugTot };
}
function appActies(rijen, vandaag, nu) {
  nu = nu || Date.now();
  const binnen = (rijen || []).filter(function (r) { return r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.datum)) && r.datum <= vandaag; });
  // wv3710: de weekstapel (kolom week) hoort niet bij het daglijstje; die staat apart in stapel
  const geldig = binnen.filter(function (r) { return r.week !== true; });
  const dagDatum = geldig.length ? geldig.reduce(function (m, r) { return r.datum > m ? r.datum : m; }, '') : null;
  const dezeDag = dagDatum ? geldig.filter(function (r) { return r.datum === dagDatum; }) : [];
  // wv4700 (Codex MOET 2): een daglijst met kolom groep heeft zijn eigen groepen van dezelfde ochtend; geen groepsrijen die dag = geen groepen
  // (nooit die van een eerdere dag). Oude rijen zonder groep: de weekstapel zoals sinds wv3710.
  const stapel = appActiesStapel(binnen, vandaag, nu, dezeDag.some(function (r) { return ['week', 'vraag', 'geparkeerd', 'wacht', 'socev'].indexOf(r.groep) >= 0; }) ? dagDatum : null);
  if (!geldig.length && !stapel) return null;
  const datum = dagDatum || stapel.datum;
  const deze = dezeDag.sort(function (a, b) { return (Number(a.positie) || 0) - (Number(b.positie) || 0); });
  // wv4791 (David 13-12 "noodzaak laat zich niet sturen door een maximum"): geen kap meer op de daglijst (was 10)
  return { datum: datum, items: deze.map(function (r) { return appActieRegel(r, nu); }), teller: appActiesTeller(rijen, deze, vandaag, nu), stapel: stapel };
}
// wv3710 (3C121, David Ja 21-11 13:09): de weekstapel van maandag (AI - Voorwerk, Kies portie: week true, positie 11…), de hele week te
// bekijken (datum ≥ maandag van deze week). Een kaartje zonder keuze waarvan dezelfde klus (bron + sleutel) daarna elders een keuze kreeg
// (daglijstje of een ander kaartje) staat als 'al afgehandeld' zonder knoppen, zodat één klus niet twee keer bijgewerkt wordt.
function appActiesStapel(rijen, vandaag, nu, dagDatum) {
  const wd = new Date(vandaag + 'T12:00:00Z').getUTCDay();
  const maandag = appYmdPlus(vandaag, -((wd + 6) % 7));
  const week = rijen.filter(function (r) { return r.week === true && (dagDatum ? r.datum === dagDatum : r.datum >= maandag); });
  if (!week.length) return null;
  const datum = week.reduce(function (m, r) { return r.datum > m ? r.datum : m; }, '');
  const deze = week.filter(function (r) { return r.datum === datum; }).sort(function (a, b) { return (Number(a.positie) || 0) - (Number(b.positie) || 0); });   // wv4791: geen kap (was 90)
  const getikt = {};
  rijen.forEach(function (r) {
    if (!r || !APP_KEUZE[r.keuze]) return;
    const t = Date.parse(r.getikt_op || ''); if (!isFinite(t)) return;
    const s = r.bron + ':' + r.sleutel;
    if (!(getikt[s] && getikt[s].t >= t)) getikt[s] = { t: t, nonce: r.nonce };
  });
  const items = deze.map(function (r) {
    const x = appActieRegel(r, nu);
    const g = getikt[r.bron + ':' + r.sleutel];
    if (!APP_KEUZE[r.keuze] && g && g.nonce !== r.nonce && g.t >= (Date.parse(r.verzonden_op || '') || Date.parse(r.datum + 'T00:00:00Z'))) { x.stand = 'al afgehandeld'; x.knoppen = false; }
    return x;
  });
  // wv4700: per groep hoeveel er open staan (alleen als de rijen een groep hebben; de app toont dan dichte groepen i.p.v. kaartjes)
  const metGroep = items.some(function (x) { return x.groep; });
  const groepen = metGroep ? { geparkeerd: 0, wacht: 0, socev: 0 } : null;
  if (groepen) items.forEach(function (x) { if (x.knoppen && Object.hasOwn(groepen, x.groep)) groepen[x.groep]++; });
  return { datum: datum, items: items, open: items.filter(function (x) { return x.knoppen; }).length, totaal: items.length, groepen: groepen };
}
// wv3709 (3C92): de kop van Vandaag te doen ("3 van 36 · deze week 2 afgerond, 1 vervallen"), uit dezelfde tabel als de lijst.
// nog = wat er vanochtend voor David lag (kolom stapel van Kies portie; null = geen stapel op de rijen, dan toont de app "N open") min wat
// hij er sinds die ochtend per knop van afhandelde. Week = keuzes gedaan / laten vallen met getikt_op sinds maandag 00:00 (NL), elk lijstje.
function appActiesTeller(rijen, deze, vandaag, nu) {
  const wd = new Date(vandaag + 'T12:00:00Z').getUTCDay();
  const maandag = appYmdPlus(vandaag, -((wd + 6) % 7));
  let gedaan = 0, vervallen = 0;
  (rijen || []).forEach(function (r) {
    if (!r || (r.keuze !== 'gedaan' && r.keuze !== 'laten_vallen')) return;
    const t = Date.parse(r.getikt_op || '');
    if (!isFinite(t) || t > nu || appYmd(t) < maandag) return;
    if (r.keuze === 'gedaan') gedaan++; else vervallen++;
  });
  const st = deze.map(function (r) { return r.stapel === null || r.stapel === undefined || r.stapel === '' ? NaN : Number(r.stapel); })
    .filter(function (x) { return Number.isInteger(x) && x >= 0; });
  const af = deze.filter(function (r) { return r.keuze === 'gedaan' || r.keuze === 'laten_vallen'; }).length;
  return { nog: st.length ? Math.max(0, Math.max.apply(null, st) - af) : null, week_gedaan: gedaan, week_vervallen: vervallen, sinds: maandag };
}
// Fable wv173 K2: ↩️ rekent de app met de resterende tijd op het moment van dit antwoord (pod-klok), niet met de klok van de
// telefoon tegen terug_tot; ook als het lijstje uit het 3-minutengeheugen komt.
function appActiesNu(acties) {
  if (!acties) return acties;
  const nu = Date.now();
  const metRest = function (x) {
    const rest = x.terug_tot ? Date.parse(x.terug_tot) - nu : 0;
    return Object.assign({}, x, { terug_ms: rest > 0 ? rest : 0 });
  };
  // wv3710: stapel is altijd aanwezig (null = geen weekstapel deze week); daaraan ziet de app dat deze pod de stapel kent
  return { datum: acties.datum, items: acties.items.map(metRest), teller: acties.teller || null,
    stapel: acties.stapel ? Object.assign({}, acties.stapel, { items: acties.stapel.items.map(metRest) }) : null };
}
// Wikilinks naar gewone tekst ([[pad|naam]] -> naam, [[pad/Pagina#kop]] -> Pagina); frontmatter eraf.
function appVaultTekst(t) {
  t = String(t).replace(/^﻿?---\n[\s\S]*?\n---\n/, '');
  return t.replace(/\[\[([^\]\n]{1,300})\]\]/g, function (_, x) {
    const delen = x.split(/\\?\|/);
    if (delen.length > 1) return delen[delen.length - 1].trim();
    return delen[0].split('#')[0].split('/').pop().trim() || x;
  });
}
function appVoorwerk(vandaag) {
  let namen;
  try { namen = fs.readdirSync(APP_VOORWERK_DIR); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const tot = appYmdPlus(vandaag, 3);
  return namen.map(function (n) { const m = /^(\d{4}-\d{2}-\d{2}) - (Voorwerk|Herinneringen)\.md$/.exec(n); return m && m[1] >= vandaag && m[1] <= tot ? { n: n, datum: m[1], soort: m[2] } : null; })
    .filter(Boolean).sort(function (a, b) { return a.datum.localeCompare(b.datum) || a.soort.localeCompare(b.soort); }).slice(0, 6)
    .map(function (x) {
      const p = path.join(APP_VOORWERK_DIR, x.n);
      const st = fs.lstatSync(p);
      if (!st.isFile()) return null;
      const fd = fs.openSync(p, 'r');
      let tekst;
      try { const b = Buffer.alloc(Math.min(st.size, APP_VOORWERK_MAX)); const n = fs.readSync(fd, b, 0, b.length, 0); tekst = b.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd); }
      tekst = appVaultTekst(tekst).trim();
      const kop = /^#\s+(.+)$/m.exec(tekst);
      if (kop) tekst = tekst.replace(kop[0], '').trim();
      const onderdelen = [];
      tekst.replace(/^##+\s+(.+)$/gm, function (_, k) { if (onderdelen.length < 12 && !/^(Vergaderingen|Bijgewerkt)/i.test(k)) onderdelen.push(appKort(k, 120)); return _; });
      return { datum: x.datum, soort: x.soort === 'Herinneringen' ? 'herinneringen' : 'voorwerk', titel: appKort(kop ? kop[1] : x.soort + ' ' + x.datum, 120),
        onderdelen: onderdelen, tekst: tekst + (st.size > APP_VOORWERK_MAX ? '\n\n…' : ''), bijgewerkt: new Date(st.mtimeMs).toISOString() };
    }).filter(Boolean);
}
async function appVandaagVerzamel() {
  const fouten = [];
  const nu = Date.now(), vandaag = appYmd(nu), morgen = appYmdPlus(vandaag, 1);
  let agenda = null, portie = null, concepten = null, voorwerk = [];
  await Promise.all([
    appAgendaApi({ actie: 'agenda', start: vandaag, end: appYmdPlus(vandaag, 2) }).then(function (j) {
      if (!j || !Array.isArray(j.events)) throw new Error('agenda zonder events');
      agenda = { vandaag: appAfspraken(j.events, vandaag), morgen: appAfspraken(j.events, morgen) };
      if (j.fouten && (Array.isArray(j.fouten) ? j.fouten.length : true)) fouten.push('niet alle agenda\'s waren te lezen');
    }, function (e) { logError('app-vandaag', e); fouten.push('je agenda is nu niet te lezen'); }),
    appN8nRijen(APP_PORTIE_TABEL, null, APP_PORTIE_LEES).then(function (r) { portie = r; },
      function (e) { logError('app-vandaag', e); fouten.push('het actielijstje is nu niet te lezen'); }),
    appAgendaApi({ actie: 'mail_zoeken', query: 'in:draft', max: 25, voorrang: true }).then(function (j) {
      if (!j || !Array.isArray(j.mails)) throw new Error('concepten zonder mails');
      concepten = j.mails.map(function (m) {
        return { onderwerp: appKort(m.onderwerp || '(geen onderwerp)', 160), aan: appKort(m.aan || '', 120), op: String(m.datum_lokaal || m.datum || '').slice(0, 32) };
      }).sort(function (a, b) { return (Date.parse(b.op) || 0) - (Date.parse(a.op) || 0); });
    }, function (e) { logError('app-vandaag', e); fouten.push('je Gmail-concepten zijn nu niet te lezen'); }),
    Promise.resolve().then(function () { voorwerk = appVoorwerk(vandaag); },
      function (e) { logError('app-vandaag', e); fouten.push('het voorwerk is nu niet te lezen'); }),
  ]);
  return {
    vandaag: vandaag, morgen: morgen,
    agenda: agenda,
    acties: portie ? appActies(portie, vandaag) : null,
    concepten: concepten ? { items: concepten, meer: concepten.length >= 25, link: APP_GMAIL_CONCEPTEN } : null,
    voorwerk: voorwerk, fouten: fouten, op: nu,
  };
}
// Eén verversing tegelijk, 3 min bewaard; na middernacht meteen een nieuwe dag.
function appVandaag() {
  const c = appStaat.vandaag;
  if (c && c.data && Date.now() - c.data.op < APP_VANDAAG_CACHE_MS && c.data.vandaag === appYmd(Date.now())) return Promise.resolve(c.data);
  if (c && c.bezig) return c.bezig;
  const st = appStaat.vandaag = { data: c && c.data, bezig: null };
  st.bezig = appVandaagVerzamel().then(function (d) { st.data = d; st.bezig = null; return d; }, function (e) { st.bezig = null; throw e; });
  return st.bezig;
}
// wv5103 (openingsbeeld van het Overzicht): het weer dat het personeelsscherm al ophaalde (Leusden, elke 2 uur, eigen stand.json); hier wordt
// niets opgehaald. Alleen soort en temperatuur, hooguit 6 uur oud; anders null en dan toont de app een beeld zonder weer.
const APP_WEER_STAND = path.join(process.env.PERSONEELSSCHERM_DIR || '/opt/data/personeelsscherm', 'stand.json');
const APP_WEER_OUD_MS = 6 * 3600000;
function appWeerNu(nu) {
  try {
    const s = JSON.parse(fs.readFileSync(APP_WEER_STAND, 'utf8')), w = s && s.weer, op = Number(s && s.weer_op), t = nu || Date.now();
    if (!w || !(op > 0) || t - op > APP_WEER_OUD_MS || op > t + 600000) return null;
    if (['zon', 'wolk', 'regen', 'sneeuw'].indexOf(w.soort) < 0) return null;
    return { soort: w.soort, temp: typeof w.temp === 'number' && isFinite(w.temp) ? Math.round(w.temp) : null };
  } catch (e) { return null; }
}
// wv5104 (David 25-12-2026: "Perfectioneer laadtijden"): de agenda, de concepten en het actielijstje halen we live op en dat kost 1,4 s (gemeten).
// GET /app/vandaag/snel geeft meteen wat de pod het laatst van vandaag las (geen aanroep naar buiten, geen nieuw ophalen), met oud: true en het
// tijdstip in bijgewerkt; de app toont dat tot het gewone antwoord er is. Niets van vandaag = leeg: true, zonder gegevens.
function appVandaagLaatst(nu) {
  const c = appStaat.vandaag;
  return c && c.data && c.data.vandaag === appYmd(nu || Date.now()) ? c.data : null;
}
async function appVandaagRoute(req, res, a, snel) {
  res._app.stil = true;   // de app leest bij openen en op Ververs
  let d;
  if (snel) {
    d = appVandaagLaatst();
    if (!d) return appStuur(res, 200, { ok: true, leeg: true });
  } else try { d = await appVandaag(); } catch (e) { logError('app-vandaag', e); return appWeiger(res, 503, 'je dag is nu niet te lezen', 'vandaag fout'); }
  appStuur(res, 200, { ok: true, vandaag: d.vandaag, morgen: d.morgen, agenda: d.agenda,
    acties: appActiesNu(d.acties), concepten: d.concepten, voorwerk: d.voorwerk,
    fouten: d.fouten, bijgewerkt: new Date(d.op).toISOString(), dagplan: typeof S.dagplanStand === 'function' ? S.dagplanStand() : null, weer: appWeerNu(), ...(snel ? { oud: true } : {}) });   // wv3906: vers, buiten de cache
}
  return { appAfspraken, APP_GMAIL_CONCEPTEN, APP_PORTIE_LEES, APP_PORTIE_TABEL, appActieRegel, appActies, appActiesNu, appAgendaApi, appAgendaUrl, appKort, luikDruk, luikWacht, appVandaag, appVandaagLaatst, appVandaagRoute, appWeerNu, appWebhookUrl, appYmd, appYmdPlus };
};
