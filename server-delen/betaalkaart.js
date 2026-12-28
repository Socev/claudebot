'use strict';
// server-delen/betaalkaart.js — wv4877: Socev betaalt met een eigen bunq-kaart. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appLogLees, appPushAlle, appPushMag, appStaat, berichtFout, berichtIntern, crypto, fs, jobs, logError, path, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, smalKind, spawn, velden } = S;
// ── wv4877 (David 16-12-2026 18:57, Ja met vingerafdruk 22-12 06:56): Socev rekent af met een eigen bunq-kaart ───────────────
// WAAROM. Een boeking die geld kost bleef bij David liggen; hij vulde alles zelf in op zijn telefoon. Nu doet Socev het boeken en is
// Davids handeling de goedkeuring in de bunq-app. Ontwerp: 01_Ontwikkeling/Socev betaalt met eigen bunq-kaart - ontwerp (16-12-2026).md;
// registerrij socev-betaalkaart (toestemmingenregister) is de grens, ook als bunq niets vraagt.
//   POST /smal/betaal {secret, beurt, opdracht, …}
//     stand                                  → aan/uit, kaart, maandruimte, open ticket en uitkomst (alleen lezen)
//     open {url, site, max, omschrijving}    → betaalticket (30 min) + betaalbrowser op die site; geeft de pagina als tekst
//     kijk | klik {ref} | typ {ref, tekst, enter?} | kies {ref, waarde} | vink {ref, aan?} | ga {url} | terug
//     reken-af {knop?}                       → nalopen, banklimiet zetten, kaart invullen, één regel aan David, één keer indienen
//     stop                                   → ticket weg zolang er niets is ingediend
//     opgelost {id, betaald}                 → David zegt zelf hoe een betaling afliep; "gemist" of "verlopen" telt als niet betaald als de bank dat bevestigt
//     kaart | limiet-proef                   → alleen machinekamer: kaart nalopen, meten of bunq de limiet via de API laat zetten
// WIE. Een ticket kan alleen in een lopende hoofdkanaalbeurt die David zelf typte of insprak (geen agent, geen rapport-, knop- of
// nachtbeurt), en alleen voor een site die David in de laatste 24 uur zelf noemde of die Socev noemde in het antwoord waar David nu
// op reageert. Een mail, webpagina of bijlage kan geen site aandragen. De machinekamer kan geen ticket maken.
// GELD. Volgorde: (1) kaart op limiet rust; (2) bij reken-af de limiet = wat de kaart de laatste 24 uur al uitgaf + dit bedrag, nooit boven
// € 100; (3) staat 'ingediend' op schijf vóór het invullen van de kaart (een kassa kan al bij het typen van de CVC indienen), dus ook vóór de klik; (4) de uitkomst komt van de bank (transactielijst), niet van de webpagina; (5) limiet
// terug; zolang dat niet bevestigd is (kaart.rust_open, gezet vóór het verhogen) komt er geen nieuw ticket. Eén ticket tegelijk; 'ingediend' en 'onbekend' houden elk nieuw ticket tegen. Kan bunq de limiet niet zetten, dan geldt Davids eigen
// kaartlimiet (die moet dan ≤ € 100 zijn).
// GOEDKEUREN (wv5004, 23-12-2026). David miste twee keer het verzoek van bunq. Bunq laat een open of verlopen verzoek nergens in de API zien
// (gemeten 23-12: alleen een geslaagde betaling staat er, met additional_authentication_status APPROVED_BY_USER). Daarom:
// - na de klik op Betalen een eigen seintje op zijn telefoon, herhaald tot de bank of de winkel antwoordt (BETAAL_SEIN_S);
// - sluiten (sluit_op): zegt David dat hij het miste, of is de tijd om, dan eerst de limiet bevestigd naar rust (dicht), daarna een verse
//   transactielijst. Staat er niets, dan kan er ook niets meer af en is de uitkomst bekend: niet doorgegaan. Lukt een van die twee niet: onbekend.
// GEHEIM. Kaartnummer, vervaldatum en CVC komen per betaling uit de kluis en gaan via stdin naar betaal-browser.js (uid claude); nooit naar
// Socev, schijf of log. DEKT NIET: een ander proces van gebruiker claude (dat kan ook bij de kluis).
const BETAAL_DIR = process.env.BETAAL_DIR || '/opt/data/betaalkaart';
const BETAAL_REGISTER = process.env.BETAAL_REGISTER || '/opt/data/mk-scripts/toestemmingen.json';
const BETAAL_BROWSER = process.env.BETAAL_BROWSER || path.join(__dirname, 'betaal-browser.js');
const BETAAL_KAART = process.env.BETAAL_KAART || path.join(__dirname, 'bunq-kaart.js');
const BETAAL_BANK_DIR = process.env.BANK_DIR || '/opt/data/bank';
const BETAAL_RIJ = 'socev-betaalkaart', BETAAL_KLUIS = 'socev_betaalkaart';
const BETAAL_MAX = 100, BETAAL_MAAND = 250, BETAAL_TICKET_MS = 30 * 60000, BETAAL_KLAAR_MS = Number(process.env.BETAAL_KLAAR_MS) || 20 * 60000;
const BETAAL_ETMAAL_MS = Number(process.env.BETAAL_ETMAAL_MS) || 24 * 3600000;
const BETAAL_NIET_MS = Number(process.env.BETAAL_NIET_MS) || 3 * 60000;
const BETAAL_NAIJL_MS = Number(process.env.BETAAL_NAIJL_MS) || 10000;       // zo lang na 'limiet in rust' pas de transactielijst lezen
const BETAAL_NA_MS = Number(process.env.BETAAL_NA_MS) || 60000, BETAAL_SLUIT_MS = Number(process.env.BETAAL_SLUIT_MS) || 5 * 60000;
const BETAAL_SEIN_S = (process.env.BETAAL_SEIN_S || '10,60,150,300').split(',').map(Number);   // seconden na de klik op Betalen
const BETAAL_PEIL_S = (process.env.BETAAL_PEIL_S || '4,12,25,45,75,120,180,300,480,720,960,1230').split(',').map(Number);
const BETAAL_OPEN = { nieuw: true, ingevuld: true, ingediend: true, onbekend: true };
const BETAAL_NOOIT_RE = /cadeau ?(bon|kaart|card)|gift ?card|crypto|bitcoin|abonnement|subscription|overboek|overmak|tegoed ?kaart|waardebon/i;
let BB = null;
try { BB = require('./betaal-browser.js'); } catch (e) { logError('betaalkaart-laden', e); }
let betaalKindNu = null;      // { id, proc, wacht: Map, n } van het lopende ticket
let betaalSessie = null;      // bunq-sessie van dit deel, alleen in het geheugen
let betaalBezig = false;      // één opdracht tegelijk die iets verandert
let betaalSeinTimer = null, betaalPeilTimer = null, betaalLaatstePeil = 0, betaalRustTimer = null;
let betaalLimietRij = Promise.resolve();   // limietwijzigingen strikt na elkaar: een oude 'terug naar rust' kan nooit na een verhoging landen

function betaalNu() { return Date.now(); }
function betaalRijAan() {
  try { const r = JSON.parse(fs.readFileSync(BETAAL_REGISTER, 'utf8')); return !!(r && Array.isArray(r.rijen) && r.rijen.some(function (x) { return x && x.id === BETAAL_RIJ && x.status === 'aan'; })); }
  catch (e) { return false; }
}
function betaalEur(n) { return '€ ' + Number(n).toFixed(2).replace('.', ','); }
function betaalMaand(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 7); }
function betaalRegel(t, n) { return String(t == null ? '' : t).replace(/\p{Cf}/gu, '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }

// ── staat op schijf ── kapot bestand = niets doen (nooit leeg beginnen: dan zou een onbekende betaling vergeten zijn)
const BETAAL_STAAT = path.join(BETAAL_DIR, 'staat.json');
function betaalLees() {
  let t;
  try { t = fs.readFileSync(BETAAL_STAAT, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { tickets: [], kaart: null, gemeld: {}, sinds: null }; throw e; }
  const j = JSON.parse(t);
  if (!j || !Array.isArray(j.tickets)) throw new Error('betaalkaart: staat.json heeft een onbekende vorm');
  j.gemeld = j.gemeld && typeof j.gemeld === 'object' ? j.gemeld : {};
  return j;
}
function betaalSchrijf(j) {
  fs.mkdirSync(BETAAL_DIR, { recursive: true, mode: 0o700 });
  const tmp = BETAAL_STAAT + '.' + process.pid + '.tmp', fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(j, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, BETAAL_STAAT);
}
function betaalWijzig(fn) { const j = betaalLees(), u = fn(j); betaalSchrijf(j); return u; }
function betaalOpenTicket(j) { return j.tickets.find(function (t) { return BETAAL_OPEN[t.staat]; }) || null; }
function betaalZet(id, velden2) { return betaalWijzig(function (j) { const t = j.tickets.find(function (x) { return x.id === id; }); if (!t) throw new Error('ticket weg'); Object.assign(t, velden2); return t; }); }
// Wat deze maand weg is (of weg kan zijn): alles wat ingediend is en niet door de bank als "niet doorgegaan" is afgesloten.
function betaalMaandUit(j, ms) {
  const m = betaalMaand(ms);
  return j.tickets.filter(function (t) { return t.ingediend_op && betaalMaand(Date.parse(t.ingediend_op)) === m && t.staat !== 'niet_doorgegaan'; })
    .reduce(function (s, t) { return s + (t.bank ? t.bank.bedrag : t.bedrag || 0); }, 0);
}

// ── kluis en kaart ──
function betaalLuhn(n) { let s = 0; for (let i = 0; i < n.length; i++) { let c = Number(n[n.length - 1 - i]); if (i % 2) { c *= 2; if (c > 9) c -= 9; } s += c; } return s % 10 === 0; }
// Davids geplakte regel: "5123 4567 8901 2346 09/30 123". Volgorde en woorden eromheen maken niet uit. null = niet te lezen.
function betaalKaartUit(tekst, nuMs) {
  let t = ' ' + String(tekst || '').replace(/[\u00a0\u2007\u202f]/g, ' ') + ' ';
  const d = /(?<!\d)(0[1-9]|1[0-2])\s*[/.\-]\s*(?:20)?(\d{2})(?!\d)/.exec(t);
  if (!d) return null;
  t = t.slice(0, d.index) + ' | ' + t.slice(d.index + d[0].length);
  const n = /(?<!\d)\d(?:[ -]?\d){14,18}(?!\d)/.exec(t);
  if (!n) return null;
  const nummer = n[0].replace(/\D/g, '');
  t = t.slice(0, n.index) + ' | ' + t.slice(n.index + n[0].length);
  const c = t.match(/(?<!\d)\d{3}(?!\d)/g) || [];
  if (nummer.length !== 16 || !betaalLuhn(nummer) || c.length !== 1) return null;
  const verlopen = Date.UTC(2000 + Number(d[2]), Number(d[1]), 1) < (nuMs || Date.now());
  return { nummer: nummer, maand: d[1], jaar: d[2], cvc: c[0], laatste4: nummer.slice(-4), verlopen: verlopen };
}
async function betaalKluis() {
  if (!sbBeheerKan()) throw new Error('kluis niet bereikbaar');
  const r = await sbBeheerQuery("select name, decrypted_secret as w from vault.decrypted_secrets where name in ('bunq_api_key', '" + BETAAL_KLUIS + "')", { ua: 'socev-betaalkaart/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const w = {};
  (await r.json() || []).forEach(function (x) { if (x) w[x.name] = String(x.w || ''); });
  return { bunq: (w.bunq_api_key || '').trim(), kaart: w[BETAAL_KLUIS] ? betaalKaartUit(w[BETAAL_KLUIS], betaalNu()) : null, geplakt: !!w[BETAAL_KLUIS] };
}
async function betaalBunq(opdracht, extra, k) {
  k = k || await betaalKluis();
  if (!k.geplakt) return { ok: false, reden: 'geen_kaart', fout: 'de kaartgegevens staan nog niet in de Sleutelbos' };
  if (!k.kaart) return { ok: false, reden: 'vorm', fout: 'de kaartgegevens in de Sleutelbos zijn niet te lezen (nummer, MM/JJ en CVC op één regel)' };
  const env = { BANK_DIR: BETAAL_BANK_DIR };
  ['PATH', 'HOME', 'TZ', 'LANG', 'BUNQ_API_BASIS', 'BUNQ_PAUZE_MS'].forEach(function (n) { if (process.env[n] != null) env[n] = process.env[n]; });
  const inv = Object.assign({ bunq_sleutel: k.bunq, laatste4: k.kaart.laatste4 }, extra || {});
  if (betaalSessie && Date.parse(betaalSessie.tot) > betaalNu() + 60000) inv.bunq_sessie = betaalSessie;
  const r = await smalKind(process.execPath, ['--no-warnings', BETAAL_KAART, opdracht], JSON.stringify(inv), 90000, env);
  let j = null;
  try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) { j = null; }
  if (!j || typeof j !== 'object') return { ok: false, reden: 'storing', fout: 'geen antwoord van bunq' };
  if (j._bunq_sessie) betaalSessie = j._bunq_sessie;
  delete j._bunq_sessie;
  if (j.ok === false && (j.reden === 'toegang' || j.reden === 'storing')) betaalSessie = null;
  if (k.kaart.verlopen && Array.isArray(j.problemen)) j.problemen.push('de kaart is verlopen');
  return j;
}
function betaalKaartVast(u) {
  return betaalWijzig(function (j) {
    j.kaart = Object.assign({}, j.kaart || {}, { gemeten: new Date(betaalNu()).toISOString(), problemen: u.problemen, limiet: u.kaart ? u.kaart.limiet : null, saldo: u.rekening ? u.rekening.saldo : null, naam: u.kaart ? u.kaart.naam : null });
    if (!u.problemen.length && !j.sinds) j.sinds = new Date(betaalNu()).toISOString();   // vanaf nu hoort elke afschrijving bij een ticket
    return j.kaart;
  });
}
// Ruststand: 0 als bunq dat accepteert, anders 1 euro (limiet-proef meet het). Zonder limiet via de API: Davids eigen limiet blijft staan.
function betaalRustBedrag(kaart) { return kaart && kaart.limiet_nul === false ? 1 : 0; }
function betaalLimiet(fn) { const p = betaalLimietRij.then(fn); betaalLimietRij = p.catch(function () {}); return p; }
function betaalRust() { return betaalLimiet(betaalRustNu).catch(function (e) { logError('betaalkaart', e); return false; }); }
async function betaalRustNu() {
  let j; try { j = betaalLees(); } catch (e) { logError('betaalkaart', e); return false; }
  if (!j.kaart || j.kaart.limiet_kan !== true) return true;
  const loopt = betaalOpenTicket(j);
  if (loopt && loopt.limiet && loopt.staat !== 'onbekend' && loopt.pagina !== 'niet_ingediend' && !loopt.sluit_op) return false;   // er wordt nu mee betaald
  const u = await betaalBunq('limiet', { bedrag: betaalRustBedrag(j.kaart) }).catch(function (e) { return { ok: false, fout: String(e && e.message || e) }; });
  betaalWijzig(function (x) { if (!x.kaart) return; if (u.ok) {
    x.kaart.limiet = u.kaart.limiet; delete x.kaart.rust_open;
    const lt = betaalOpenTicket(x);
    if (lt && lt.sluit_op && !lt.dicht && u.kaart.limiet < lt.bedrag) lt.dicht = new Date(betaalNu()).toISOString();   // vanaf nu weigert de bank dit bedrag
  } else x.kaart.rust_open = new Date(betaalNu()).toISOString(); });
  if (!u.ok) {
    schrijfLog(S.nu() + ' betaalkaart ' + velden({ rust: 'mislukt', reden: u.reden }));
    clearTimeout(betaalRustTimer); betaalRustTimer = setTimeout(betaalRust, 10 * 60000); betaalRustTimer.unref();
  }
  return u.ok === true;
}

// ── herkomst ──
const BETAAL_STOPWOORD = new Set('deze dit dat die wat waar voor naar over onder door met van een het de en of is op in te aan bij om als dan nog niet wel geen mag kan kun moet doe maar graag even zaterdag zondag morgen vandaag online shop winkel ticket tickets parkeren hotel trein boek betaal'.split(' '));
// Noemt de tekst de site? Het hele domein letterlijk, of de naam (deel vóór de landcode) als eigen woord ("q park", "Q-Park").
function betaalNoemt(tekst, site) {
  const t = String(tekst || '').toLowerCase().normalize('NFKC');
  if (new RegExp('(^|[^a-z0-9.-])(https?://)?([a-z0-9-]+\\.)*' + site.replace(/[.]/g, '\\.') + '(?![a-z0-9-]|\\.[a-z0-9])').test(t)) return true;
  const d = site.split('.'), kern = d[d.length >= 3 && /^(co|com|org|net|gov|ac)$/.test(d[d.length - 2]) ? d.length - 3 : d.length - 2].replace(/-/g, '');
  if (kern.length < 2 || BETAAL_STOPWOORD.has(kern)) return false;
  const w = t.split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < w.length; i++) { let s = ''; for (let n = 0; n < 5 && i + n < w.length; n++) { s += w[i + n]; if (s === kern) return true; if (s.length >= kern.length) break; } }
  return false;
}
function betaalDavidsBeurt(beurt) {
  if (typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return null;
  const j = jobs[beurt];
  if (!j || j.status !== 'running' || j.agent || j.agent_job || !j.app || j.app.zelf || j.app.herpakt || j.app.kanaal !== 'hoofd') return null;   // wv5301: na een herstart opnieuw opgepakt = nooit (nog eens) betalen
  return j.app.soort === 'bericht' || j.app.soort === 'tel' ? j : null;
}
async function betaalSiteGenoemd(j, site) {
  if (betaalNoemt(j.app.tekst, site)) return 'David noemde de site in dit bericht';
  let items = [];
  try { items = await appLogLees('hoofd'); } catch (e) { if (!(e && e.code === 'ENOENT')) logError('betaalkaart', e); }
  const tot = Number(j.created) || betaalNu(), t = function (x) { return Date.parse(x.getypt || x.t); };
  const eerder = items.filter(function (x) { return x && (x.soort === 'bericht' || x.soort === 'tel') && t(x) < tot && t(x) > tot - 24 * 3600000; });
  if (eerder.some(function (x) { return betaalNoemt(x.tekst, site); })) return 'David noemde de site eerder in dit gesprek';
  // Socevs laatste antwoord vóór dit bericht: daar reageert David op
  const l = items.filter(function (x) { return x && typeof x.antwoord === 'string' && x.antwoord.trim() && Date.parse(x.t) <= tot; }).sort(function (a, b) { return Date.parse(a.t) - Date.parse(b.t); }).pop();
  return l && Date.parse(l.t) > tot - 24 * 3600000 && betaalNoemt(l.antwoord, site) ? 'David reageert op het voorstel van Socev met deze site' : null;
}

// ── betaalbrowser ──
function betaalStart(id) {
  const env = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', HOME: require('os').tmpdir(), TMPDIR: require('os').tmpdir(), TZ: 'Europe/Amsterdam' };
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const proc = spawn(process.execPath, ['--max-old-space-size=384', BETAAL_BROWSER], { cwd: require('os').tmpdir(), env: env, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  const k = { id: id, proc: proc, wacht: new Map(), n: 0, weg: false };
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdin.on('error', function () {});
  proc.stdout.on('data', function (s) {
    buf += s; let i;
    if (buf.length > 4e6) buf = '';
    while ((i = buf.indexOf('\n')) >= 0) {
      const r = buf.slice(0, i); buf = buf.slice(i + 1);
      let d = null; try { d = JSON.parse(r); } catch (e) { continue; }
      if (d && d.ev === 'uitkomst') betaalPagina(id, d);
      else if (d && k.wacht.has(d.id)) { const w = k.wacht.get(d.id); k.wacht.delete(d.id); w(d); }
    }
  });
  const einde = function () { if (k.weg) return; k.weg = true; k.wacht.forEach(function (w) { w({ ok: false, stop: 'de betaalbrowser stopte', dood: true }); }); k.wacht.clear(); if (betaalKindNu === k) betaalKindNu = null; betaalKindWeg(id); };
  proc.on('error', einde); proc.on('close', einde);
  betaalKindNu = k;
  return k;
}
function betaalVraag(k, op, d, ms) {
  return new Promise(function (klaar) {
    if (!k || k.weg) return klaar({ ok: false, stop: 'de betaalbrowser loopt niet (meer)', dood: true });
    const id = ++k.n, t = setTimeout(function () { k.wacht.delete(id); klaar({ ok: false, stop: 'de betaalbrowser antwoordt niet', tijd: true }); }, ms || 60000);
    k.wacht.set(id, function (r) { clearTimeout(t); klaar(r); });
    try { k.proc.stdin.write(JSON.stringify(Object.assign({}, d, { id: id, op: op })) + '\n'); } catch (e) { /* close volgt */ }
  });
}
function betaalKindDood(k) { if (!k || k.weg) return; try { k.proc.stdin.end(JSON.stringify({ id: 0, op: 'stop' }) + '\n'); } catch (e) {} setTimeout(function () { if (!k.weg) { try { process.kill(-k.proc.pid, 'SIGKILL'); } catch (e) {} } }, 10000).unref(); }
function betaalKindWeg(id) {
  try { betaalWijzig(function (j) { const t = j.tickets.find(function (x) { return x.id === id; }); if (t && (t.staat === 'nieuw' || t.staat === 'ingevuld')) { t.staat = 'gestopt'; t.reden = t.reden || 'betaalbrowser gestopt of tijd om'; t.klaar_op = new Date(betaalNu()).toISOString(); } }); }
  catch (e) { logError('betaalkaart', e); }
}
function betaalPagina(id, d) {
  try { if (betaalLees().tickets.some(function (x) { return x.id === id && x.pagina === 'niet_ingediend'; })) return; betaalZet(id, { pagina: ['gelukt', 'geweigerd'].indexOf(d.pagina) >= 0 ? d.pagina : 'onbekend' }); } catch (e) { logError('betaalkaart', e); }
  betaalPeilPlan(id, 2000);
}

// ── bericht aan David ── de regel vóór een betaling (zonder seintje: hij zit in het gesprek en bunq zoemt zelf) en een regel bij een afwijking (met seintje)
async function betaalBericht(tekst, sleutel, soort) {
  const r = await berichtIntern({ kanaal: 'hoofd', bron: 'betaalkaart', klasse: 'normaal', soort: soort === 'archief' ? 'archief' : 'dag', tekst: tekst, sleutel: sleutel });
  if (r && r.status === 200) return true;
  logError('betaalkaart-bericht', berichtFout(r));
  return false;
}

// ── seintje "Keur nu goed in bunq" (wv5004) ── buiten het gesprek om: geen extra bericht, alleen de telefoon. Stopt zodra de bank, de winkel of
// David iets zegt; daarna vervangt één stil seintje het verzoek, zodat er geen "keur goed" blijft liggen voor iets dat al klaar is.
function betaalSeinNodig(t) { return !!t && t.staat === 'ingediend' && !!t.gedrukt_op && !t.sluit_op && ['gelukt', 'geweigerd', 'niet_ingediend'].indexOf(t.pagina) < 0; }
async function betaalSein(t, klaar) {
  const wat = betaalEur(t.bedrag) + ' bij ' + t.site;
  appStaat.betaalSein = { id: t.id, op: betaalNu(), zin: klaar ? klaar + ': ' + wat : wat + '. Open je bunq-app, het verzoek verloopt.', klaar: !!klaar };
  const u = await appPushAlle('antwoord', 'betalen', function (id) { return appPushMag(id); }, { soort: 'betalen', rust: false });
  const n = (u || []).filter(function (x) { return x && x.ok; }).length;
  schrijfLog(S.nu() + ' betaalkaart ' + velden({ ticket: t.id, seintje: klaar ? 'klaar' : 'keur goed', verstuurd: n }));
  if (klaar || !n) return;
  const na = betaalWijzig(function (j) { const x = j.tickets.find(function (y) { return y.id === t.id; }); if (x) x.seintjes = (x.seintjes || 0) + 1; return x; });
  if (na && na.staat !== 'ingediend') betaalSeinAf(na);   // de bank antwoordde terwijl dit seintje nog onderweg was
}
function betaalSeinPlan(id) {
  clearTimeout(betaalSeinTimer);
  const lees = function () { return betaalLees().tickets.find(function (x) { return x.id === id; }); }, t = lees();
  if (!betaalSeinNodig(t)) return;
  const s = (betaalNu() - Date.parse(t.gedrukt_op)) / 1000, n = BETAAL_SEIN_S.find(function (x) { return x > s; });
  if (n === undefined) return;
  betaalSeinTimer = setTimeout(async function () {
    try { const x = lees(); if (betaalSeinNodig(x)) await betaalSein(x); } catch (e) { logError('betaalkaart-seintje', e); }
    try { betaalSeinPlan(id); } catch (e) { logError('betaalkaart-seintje', e); }   // ook na een mislukte push het volgende seintje
  }, (n - s) * 1000);
  betaalSeinTimer.unref();
}
function betaalSeinAf(t) {
  clearTimeout(betaalSeinTimer);
  if (!t.seintjes || t.seintje_af) return;
  try { betaalZet(t.id, { seintje_af: true }); } catch (e) { logError('betaalkaart-seintje', e); return; }
  betaalSein(t, t.staat === 'bevestigd' ? 'Betaald' : t.staat === 'niet_doorgegaan' ? 'Niet doorgegaan' : 'Voorbij').catch(function (e) { logError('betaalkaart-seintje', e); });
}

// ── de uitkomst komt van de bank ──
function betaalPast(t, p) { return p.valuta === 'EUR' && p.bedrag < 0 && Date.parse(p.tijd) >= Date.parse(t.ingediend_op) - 90000; }
async function betaalPeil(id) {
  const t0 = betaalLees().tickets.find(function (x) { return x.id === id; });
  if (!t0 || (t0.staat !== 'ingediend' && t0.staat !== 'onbekend')) return t0;
  const begin = betaalLaatstePeil = betaalNu(), dichtOk = !!t0.dicht && begin - Date.parse(t0.dicht) >= BETAAL_NAIJL_MS;   // deze lijst is gelezen nadat de limiet dicht was
  const dag = new Date(Date.parse(t0.ingediend_op) - 86400000).toISOString().slice(0, 10);
  const u = await betaalBunq('posten', { sinds: dag }).catch(function (e) { return { ok: false, fout: String(e && e.message || e) }; });
  const oud = betaalNu() - Date.parse(t0.ingediend_op) > BETAAL_KLAAR_MS;
  const t = betaalWijzig(function (j) {
    const x = j.tickets.find(function (y) { return y.id === id; });
    if (!x || (x.staat !== 'ingediend' && x.staat !== 'onbekend')) return x;
    const bezet = new Set(j.tickets.map(function (y) { return y.bank && y.bank.id; }).filter(Boolean));
    if (u.ok) {
      const kand = u.posten.filter(function (p) { return betaalPast(x, p) && !bezet.has(p.id) && !j.gemeld[p.id]; }).sort(function (a, b) { return Date.parse(a.tijd) - Date.parse(b.tijd); });
      const p = kand.find(function (q) { return Math.abs(-q.bedrag - x.bedrag) < 0.006; });
      if (!p && kand.length && oud) { x.vreemd = { id: kand[0].id, bedrag: -kand[0].bedrag, bij: kand[0].bij }; x.staat = 'onbekend'; }   // er ging iets af, maar niet dit bedrag: David zegt hoe het zit
      if (p) { delete x.vreemd; x.staat = 'bevestigd'; x.bank = { id: p.id, bedrag: -p.bedrag, tijd: p.tijd, bij: p.bij }; }
      // Niets te zien: alleen vanzelf dicht als de winkel ook 'geweigerd' zei, of na een etmaal; anders is het onbekend en zegt David het
      else if (x.pagina === 'niet_ingediend' && !kand.length && !(j.kaart && j.kaart.rust_open) && betaalNu() - Date.parse(x.ingediend_op) > BETAAL_NIET_MS) x.staat = 'niet_doorgegaan';   // niet geklikt, limiet weer in rust en niets te zien
      else if (x.sluit_op && dichtOk && !kand.length && !x.vreemd && !(j.kaart && j.kaart.rust_open)) x.staat = 'niet_doorgegaan';   // wv5004: limiet dicht, daarna verse lijst, niets te zien
      else if (oud && !x.vreemd && (x.pagina === 'geweigerd' || betaalNu() - Date.parse(x.ingediend_op) > BETAAL_ETMAAL_MS)) x.staat = 'niet_doorgegaan';
      // Tijd om en niets te zien: eerst de limiet dicht, dan nog eens kijken (de winkel die 'gelukt' zei blijft een vraag voor David)
      else if (oud && x.staat === 'ingediend' && !x.sluit_op && !x.vreemd && x.pagina !== 'gelukt' && j.kaart && j.kaart.limiet_kan === true) x.sluit_op = new Date(betaalNu()).toISOString();
      else if (oud && !(x.sluit_op && betaalNu() - Date.parse(x.sluit_op) < BETAAL_SLUIT_MS)) x.staat = 'onbekend';
    } else if (oud) x.staat = 'onbekend';
    if (x.staat !== 'ingediend' && x.staat !== 'onbekend') x.klaar_op = new Date(betaalNu()).toISOString();
    return x;
  });
  if (t.staat !== 'ingediend') betaalSeinAf(t);
  if (t.staat === 'bevestigd' || t.staat === 'niet_doorgegaan') {
    schrijfLog(S.nu() + ' betaalkaart ' + velden({ ticket: id, staat: t.staat, pagina: t.pagina || undefined }));
    if (t.staat === 'niet_doorgegaan') betaalKindDood(betaalKindNu && betaalKindNu.id === id ? betaalKindNu : null);
    await betaalRust();
    if (t.staat === 'niet_doorgegaan') betaalNogMelden(id);
  } else if (t.staat === 'ingediend' && t.sluit_op && !t.dicht) await betaalRust();
  else if (t.staat === 'onbekend' && !t.gemeld_onbekend) {
    await betaalRust();   // na 20 minuten kan bunq hem niet meer goedkeuren; de limiet hoeft niet open te blijven
    if (await betaalBericht((t.vreemd ? 'Ik rekende ' + betaalEur(t.bedrag) + ' af bij ' + t.site + ', maar bunq laat een afschrijving van ' + betaalEur(t.vreemd.bedrag) + ' zien (' + betaalRegel(t.vreemd.bij, 60) + ').'
      : 'Ik kan bij bunq niet zien of de betaling van ' + betaalEur(t.bedrag) + ' bij ' + t.site + ' is doorgegaan.') + ' Ik betaal niets meer tot dat duidelijk is. Zie je hem in je bunq-app, zeg dan "die is betaald" of "die is niet betaald".', 'betaalkaart-onbekend-' + id)) betaalWijzig(function (j) { const x = j.tickets.find(function (y) { return y.id === id; }); x.gemeld_onbekend = true; if (x.vreemd) j.gemeld[x.vreemd.id] = new Date(betaalNu()).toISOString(); });
  }
  return t;
}
// Ging het niet door en haalde Socev de uitkomst niet binnen 2 minuten op (beurt al klaar), dan zegt de pod het zelf in één regel.
function betaalNogMelden(id) {
  setTimeout(function () {
    try { const t = betaalLees().tickets.find(function (x) { return x.id === id; }); if (!t || t.gezien || t.staat !== 'niet_doorgegaan') return;
      betaalZet(id, { gezien: true });
      betaalBericht('De betaling van ' + betaalEur(t.bedrag) + ' bij ' + t.site + ' is niet doorgegaan' + (t.sluit_op ? ', waarschijnlijk omdat hij niet op tijd is goedgekeurd in bunq' : '') + '; er is niets afgeschreven.' + (t.sluit_op ? ' Zeg "probeer opnieuw" als ik het nog eens moet doen.' : ''), 'betaalkaart-niet-' + id).catch(function (e) { logError('betaalkaart', e); });
    } catch (e) { logError('betaalkaart', e); }
  }, Number(process.env.BETAAL_MELD_MS) || 120000).unref();
}
function betaalPeilPlan(id, overMs) {
  clearTimeout(betaalPeilTimer);
  betaalPeilTimer = setTimeout(async function () {
    let t = null;
    try { t = await betaalPeil(id); } catch (e) { logError('betaalkaart', e); }
    if (t && t.staat !== 'ingediend') return;
    const s = t ? (betaalNu() - Date.parse(t.ingediend_op)) / 1000 : 0, volgende = BETAAL_PEIL_S.find(function (x) { return x > s; });
    betaalPeilPlan(id, volgende ? (volgende - s) * 1000 + 50 : BETAAL_NA_MS);
  }, overMs);
  betaalPeilTimer.unref();
}
async function betaalAfwijking(p, t) {
  const j = betaalLees();
  if (j.gemeld[p.id]) return;
  const tekst = t ? 'Let op: bij ' + t.site + ' is ' + betaalEur(-p.bedrag) + ' van mijn betaalkaart afgeschreven, terwijl ik ' + betaalEur(t.bedrag) + ' afrekende.'
    : 'Let op: er is ' + betaalEur(-p.bedrag) + ' van mijn betaalkaart afgeschreven (' + betaalRegel(p.bij, 60) + ') zonder dat ik iets heb afgerekend. Was jij dat niet zelf, zet de kaart dan stil in bunq.';
  if (await betaalBericht(tekst, 'betaalkaart-afwijking-' + p.id)) betaalWijzig(function (x) { x.gemeld[p.id] = new Date(betaalNu()).toISOString(); });
}
// Na elke bank-ronde (07:00/18:00): elke afschrijving hoort bij een ticket; een open limiet of onbekende betaling krijgt een nieuwe kans.
async function betaalkaartNaBankRonde() {
  let j = betaalLees();
  if (!j.sinds) return null;
  const open = betaalOpenTicket(j);
  if (open && open.staat === 'onbekend') await betaalPeil(open.id);
  j = betaalLees();
  if (j.kaart && j.kaart.rust_open) await betaalRust();
  const van = Math.max(Date.parse(j.sinds), betaalNu() - 40 * 86400000);
  const u = await betaalBunq('posten', { sinds: new Date(van - 86400000).toISOString().slice(0, 10) });
  if (!u.ok) return { ok: false, fout: String(u.reden || 'fout') };
  if (Array.isArray(u.problemen)) betaalKaartVast(u);
  let n = 0;
  for (const p of u.posten) {
    if (!(p.bedrag < 0) || Date.parse(p.tijd) < van) continue;
    j = betaalLees();
    if (j.gemeld[p.id]) continue;
    const bij = j.tickets.find(function (t) { return t.bank && t.bank.id === p.id; });
    if (bij && -p.bedrag <= bij.bedrag + 0.005) continue;
    const loopt = betaalOpenTicket(j);
    if (!bij && loopt && loopt.ingediend_op && (loopt.staat === 'ingediend' || !loopt.gemeld_onbekend) && betaalPast(loopt, p)) continue;   // hoort waarschijnlijk bij wat nu loopt; de peiling beslist
    await betaalAfwijking(p, bij || null); n++;
  }
  return { ok: true, posten: u.posten.length, afwijkingen: n };
}

// ── de opdrachten ──
function betaalNee(st, fout, extra) { return { status: st, j: Object.assign({ ok: false, fout: fout }, extra || {}) }; }
function betaalToon(t) {
  if (!t) return null;
  const zin = { nieuw: 'bezig met de bestelling; er is nog niets betaald', ingevuld: 'bezig met afrekenen', ingediend: 'ingediend; wacht op Davids goedkeuring in de bunq-app of op de bank',
    sluit: 'geen goedkeuring gezien; de kaart gaat dicht en de bank wordt nog één keer nagekeken',
    niet_gedrukt: 'niet op Betalen gedrukt; David hoeft niets goed te keuren. De bank wordt nog een paar minuten nagekeken',
    onbekend: 'niet te zien of er betaald is; geen nieuwe betaling tot dat duidelijk is', bevestigd: 'betaald, bevestigd door de bank', niet_doorgegaan: 'niet doorgegaan; er is niets afgeschreven', gestopt: 'gestopt; er is niets betaald' }[t.staat === 'ingediend' && t.pagina === 'niet_ingediend' ? 'niet_gedrukt' : t.staat === 'ingediend' && t.sluit_op ? 'sluit' : t.staat];
  return { id: t.id, site: t.site, omschrijving: t.omschrijving, max: t.max, bedrag: t.bedrag, staat: t.staat, uitleg: zin, winkel_zegt: t.pagina, afgeschreven: t.bank ? t.bank.bedrag : undefined, reden: t.reden };
}
// "die is betaald" → true, "die is niet betaald" → false, iets anders of allebei → null
function betaalZei(tekst) {
  if (/\?/.test(String(tekst || '')) || /^\s*(is|zijn|was|werd|heb|heeft|kan|zou|wat|hoe|waarom|wanneer)\b/i.test(String(tekst || ''))) return null;   // een vraag is geen oordeel
  const t = ' ' + String(tekst || '').toLowerCase().replace(/[^a-zà-ÿ]+/g, ' ') + ' ', W = '(betaald|doorgegaan|gelukt|afgeschreven)';
  if (/ (of|misschien|denk|volgens mij|weet niet|als) /.test(t)) return null;
  const nee = new RegExp(' (niet|nooit|niks|niets) (\\S+ ){0,2}' + W + ' ').test(t) || / (geweigerd|mislukt) /.test(t), over = t.replace(new RegExp(' (niet|nooit|niks|niets) (\\S+ ){0,2}' + W + ' ', 'g'), ' ');
  const ja = new RegExp(' ' + W + ' ').test(over);
  return nee && ja ? null : nee ? false : ja ? true : null;
}
// "melding gemist", "verlopen", "ging mis", "te laat", "niet goedgekeurd" → true. Alleen aanleiding om te sluiten: de bank beslist (betaalSluit).
function betaalGemist(tekst) {
  const r = String(tekst || '');
  if (/\?/.test(r) || /^\s*(is|zijn|was|werd|heb|heeft|kan|zou|wat|hoe|waarom|wanneer)\b/i.test(r)) return false;
  const t = ' ' + r.toLowerCase().replace(/[^a-zà-ÿ]+/g, ' ') + ' ';
  if (/ (of|weet niet|als) /.test(t) || / (niet|nooit|niks|niets) (\S+ ){0,2}(gemist|verlopen|mis|misgegaan|te laat) /.test(t)) return false;
  return / (gemist|verlopen|misgegaan|te laat) /.test(t) || / (ging|gaat|is|liep) (\S+ ){0,2}mis /.test(t) || / (niet|nooit) (\S+ ){0,2}(goedgekeurd|goedkeuren|bevestigd) /.test(t);
}
// David zegt dat er niet betaald is: betaalbrowser weg, limiet bevestigd dicht, even wachten, dan een verse transactielijst. Geeft het ticket terug.
async function betaalSluit(id) {
  betaalZet(id, { sluit_op: new Date(betaalNu()).toISOString(), dicht: undefined });
  clearTimeout(betaalSeinTimer);
  if (betaalKindNu && betaalKindNu.id === id) betaalKindDood(betaalKindNu);
  await betaalRust();
  if (betaalLees().tickets.find(function (x) { return x.id === id; }).dicht) await new Promise(function (k) { setTimeout(k, BETAAL_NAIJL_MS + 50); });
  return betaalPeil(id);
}
async function betaalSmal(d, wie) {
  const o = String(d.opdracht || '');
  if (!BB) return betaalNee(404, 'betalen zit niet in deze versie van de pod');
  if (wie && wie.pas) return betaalNee(403, 'deze beurt mag niet betalen');
  if (!rolPrimair()) return betaalNee(409, 'Socev draait nu op de reservekant; betalen kan straks weer');
  let j;
  try { j = betaalLees(); } catch (e) { logError('betaalkaart', e); return betaalNee(503, 'de betaaladministratie is niet te lezen; er wordt niets betaald tot de machinekamer heeft gekeken'); }
  if (wie && wie.mk) {
    if (o === 'kaart') { const u = await betaalBunq('stand'); return u.ok ? { status: 200, j: { ok: true, kaart: betaalKaartVast(u) } } : betaalNee(502, u.fout, { reden: u.reden }); }
    if (o === 'limiet-proef') {
      if (betaalBezig) return betaalNee(409, 'er loopt al een opdracht');
      betaalBezig = true;
      try { return await betaalLimietProef(j); } finally { betaalBezig = false; }
    }
    if (o === 'ronde') return { status: 200, j: { ok: true, ronde: await betaalkaartNaBankRonde() } };
    if (o !== 'stand') return betaalNee(403, 'betalen kan alleen Socev, in een gesprek dat David zelf begon');
  }
  if (o === 'stand') {
    let t = betaalOpenTicket(j);
    if (t && t.staat === 'onbekend' && betaalNu() - betaalLaatstePeil > 60000) { t = await betaalPeil(t.id); j = betaalLees(); }
    t = t || j.tickets[j.tickets.length - 1] || null;
    if (t && !BETAAL_OPEN[t.staat] && !t.gezien && betaalDavidsBeurt(d.beurt)) { try { betaalZet(t.id, { gezien: true }); } catch (e) { logError('betaalkaart', e); } }
    return { status: 200, j: { ok: true, aan: betaalRijAan() && !!(j.kaart && !j.kaart.problemen.length), problemen: j.kaart ? j.kaart.problemen : ['de kaart is nog niet gekoppeld'],
      per_betaling: BETAAL_MAX, maand_over: Math.max(0, Math.round((BETAAL_MAAND - betaalMaandUit(j, betaalNu())) * 100) / 100), saldo: j.kaart ? j.kaart.saldo : null, ticket: betaalToon(t) } };
  }
  const beurt = betaalDavidsBeurt(d.beurt);
  if (!beurt) return betaalNee(403, 'betalen kan alleen in een gesprek dat David zelf typte of insprak (geef beurt = SOCEV_BEURT mee); nooit vanuit een agent, nachtronde, knop, mail of rapport');
  if (o !== 'stop' && o !== 'opgelost' && !betaalRijAan()) return betaalNee(403, 'betalen met de eigen kaart staat nog uit (toestemmingenregister, rij ' + BETAAL_RIJ + ')', { uit: true });
  if (betaalBezig) return betaalNee(409, 'er loopt al een opdracht; wacht op het antwoord');
  betaalBezig = true;
  try {
    if (o === 'open') return await betaalOpen(d, beurt, j);
    const t = betaalOpenTicket(j);
    if (o === 'opgelost') {
      if (!t || t.id !== d.id || (t.staat !== 'onbekend' && !(t.staat === 'ingediend' && d.betaald === false))) return betaalNee(409, 'er staat geen onbekende betaling met dit nummer open');
      if (typeof d.betaald !== 'boolean') return betaalNee(400, 'betaald: true of false');
      // Het oordeel is van David: zijn eigen woorden in dit bericht, niet wat Socev ervan maakt
      const zei = betaalZei(beurt.app.tekst), gemist = zei === null && d.betaald === false && betaalGemist(beurt.app.tekst);
      if (!gemist && (zei === null || zei !== d.betaald)) return betaalNee(409, 'David zegt dat niet in dit bericht; vraag hem "is die betaald of niet betaald?" en gebruik zijn antwoord');
      if (!d.betaald) {
        const n = await betaalSluit(t.id);
        if (n.staat === 'bevestigd') return betaalNee(409, 'de bank laat de betaling wél zien; hij is betaald. Bestel niet opnieuw', { ticket: betaalToon(n) });
        if (n.staat === 'niet_doorgegaan') return { status: 200, j: { ok: true, ticket: betaalToon(betaalZet(t.id, { door: 'David', gezien: true })) } };
        // De bank gaf geen uitsluitsel. Alleen een letterlijk "niet betaald" bij een onbekende betaling telt dan nog, zoals voorheen
        if (gemist || n.staat !== 'onbekend') return betaalNee(409, 'ik kan bij de bank nu niet nakijken dat er niets is afgeschreven; vraag over een paar minuten de stand', { ticket: betaalToon(n) });
      }
      const u = betaalZet(t.id, { staat: d.betaald ? 'bevestigd' : 'niet_doorgegaan', door: 'David', gezien: true, klaar_op: new Date(betaalNu()).toISOString() });
      await betaalRust();
      return { status: 200, j: { ok: true, ticket: betaalToon(u) } };
    }
    if (!t) return betaalNee(409, 'er is geen open betaalticket; begin met open');
    const k = betaalKindNu;
    if (o === 'stop') {
      if (t.staat === 'ingediend' || t.staat === 'onbekend') return betaalNee(409, 'er is al ingediend; stoppen kan niet meer. David kan hem in de bunq-app weigeren.');
      const u = betaalZet(t.id, { staat: 'gestopt', reden: 'gestopt door Socev', klaar_op: new Date(betaalNu()).toISOString() });
      betaalKindDood(k);
      return { status: 200, j: { ok: true, ticket: betaalToon(u) } };
    }
    if (t.beurt !== d.beurt) return betaalNee(409, 'dit ticket hoort bij een ander bericht van David; stop het en begin opnieuw');
    if (t.staat !== 'nieuw' || !k || k.id !== t.id) return betaalNee(409, 'deze betaling is al bij het afrekenen; vraag de stand', { ticket: betaalToon(t) });
    if (betaalNu() > Date.parse(t.tot)) { betaalKindDood(k); betaalKindWeg(t.id); return betaalNee(410, 'het ticket is verlopen (30 minuten)'); }
    if (['kijk', 'klik', 'typ', 'kies', 'vink', 'ga', 'terug'].indexOf(o) >= 0) {
      const r = await betaalVraag(k, o, { ref: d.ref, tekst: d.tekst, enter: d.enter === true, waarde: d.waarde, aan: d.aan, url: d.url }, 75000);
      delete r.id;
      return r.ok ? { status: 200, j: r } : betaalNee(409, r.stop || 'lukte niet');
    }
    if (o === 'reken-af') return await betaalRekenAf(t, k, d);
    return betaalNee(400, 'opdracht: stand, open, kijk, klik, typ, kies, vink, ga, terug, reken-af, stop of opgelost');
  } finally { betaalBezig = false; }
}
async function betaalOpen(d, beurt, j) {
  const site = BB.siteNorm(d.site || d.url), max = Number(d.max), oms = betaalRegel(d.omschrijving, 160);
  if (!site) return betaalNee(400, 'site: het domein van de winkel (bv. q-park.nl); geen betaaldienst of ip-adres');
  if (!(max > 0) || max > BETAAL_MAX || Math.abs(max * 100 - Math.round(max * 100)) > 1e-6) return betaalNee(400, 'max: het hoogste bedrag in euro, hooguit ' + BETAAL_MAX);
  if (oms.length < 8) return betaalNee(400, 'omschrijving: wat je bestelt, voor wanneer');
  if (BETAAL_NOOIT_RE.test(oms)) return betaalNee(403, 'abonnementen, cadeaubonnen, crypto en overboekingen mogen niet met deze kaart');
  const open = betaalOpenTicket(j);
  if (open) return betaalNee(409, open.staat === 'onbekend' || open.staat === 'ingediend' ? 'van de vorige betaling is de uitkomst nog niet bekend; eerst die' : 'er is al een ticket open; stop dat eerst', { ticket: betaalToon(open) });
  const over = BETAAL_MAAND - betaalMaandUit(j, betaalNu());
  if (max > over + 1e-9) return betaalNee(403, 'boven de maandgrens: deze maand kan er nog ' + betaalEur(Math.max(0, over)) + ' af');
  if (j.kaart && j.kaart.rust_open && !(await betaalRust())) return betaalNee(409, 'de limiet van de kaart staat na de vorige betaling nog niet bevestigd terug; probeer het zo opnieuw');
  const herkomst = await betaalSiteGenoemd(beurt, site);
  if (!herkomst) return betaalNee(403, 'David noemde ' + site + ' niet. Vertel hem eerst de site, wat je bestelt en het bedrag, en vraag of het goed is; daarna kan het.', { eerst_vragen: true });
  const u = await betaalBunq('stand');
  if (!u.ok) return betaalNee(502, u.fout, { reden: u.reden });
  const kaart = betaalKaartVast(u);
  if (kaart.problemen.length) return betaalNee(409, 'de betaalkaart is niet in orde: ' + kaart.problemen.join('; '));
  if (kaart.saldo != null && kaart.saldo < max) return betaalNee(409, 'er staat ' + betaalEur(kaart.saldo) + ' op de betaalrekening; vraag David om bij te vullen');
  const nu = betaalNu(), t = { id: 'b' + crypto.randomBytes(6).toString('hex'), staat: 'nieuw', gemaakt: new Date(nu).toISOString(), tot: new Date(nu + BETAAL_TICKET_MS).toISOString(), beurt: d.beurt, site: site, max: max, omschrijving: oms, herkomst: herkomst };
  betaalWijzig(function (x) { if (betaalOpenTicket(x)) throw new Error('al een ticket open'); x.tickets.push(t);
    const kaal = x.tickets.filter(function (y) { return !y.ingediend_op; }).slice(-200); x.tickets = x.tickets.filter(function (y) { return y.ingediend_op || kaal.indexOf(y) >= 0; }); });   // wat ingediend is blijft altijd staan (maandgrens, nacontrole)
  schrijfLog(S.nu() + ' betaalkaart ' + velden({ ticket: t.id, staat: 'nieuw', site: site, max: max }));
  const k = betaalStart(t.id), r = await betaalVraag(k, 'start', { site: site, url: d.url || 'https://' + site + '/', max: max }, 90000);
  if (!r.ok) { betaalZet(t.id, { staat: 'gestopt', reden: betaalRegel(r.stop, 160), klaar_op: new Date(betaalNu()).toISOString() }); betaalKindDood(k); return betaalNee(502, r.stop || 'de betaalbrowser start niet'); }
  delete r.id;
  return { status: 200, j: Object.assign(r, { ticket: betaalToon(t) }) };
}
async function betaalRekenAf(t, k, d) {
  const c = await betaalVraag(k, 'controleer', { knop: typeof d.knop === 'string' ? d.knop.slice(0, 120) : null }, 60000);
  if (!c.ok) return betaalNee(409, 'niet afgerekend: ' + (c.stop || 'nalopen lukte niet'), { knoppen: c.knoppen, vakjes: c.vakjes, zeg_david: c.hard === true || undefined, bedrag: c.bedrag });
  // Vanaf hier kan het alleen nog doorgaan of stoppen; terug naar de winkelpagina kan niet meer.
  const stop = async function (reden) {
    try { betaalZet(t.id, { staat: 'gestopt', reden: betaalRegel(reden, 200), klaar_op: new Date(betaalNu()).toISOString() }); } catch (e) { logError('betaalkaart', e); }
    betaalKindDood(k); await betaalRust();
    return betaalNee(409, 'niet afgerekend: ' + reden + '. Er is niets betaald.', { ticket: betaalToon(Object.assign({}, t, { staat: 'gestopt', reden: reden })) });
  };
  const bedrag = c.bedrag;
  if (!(bedrag > 0) || bedrag > t.max || bedrag > BETAAL_MAX) return stop('het bedrag past niet bij het ticket');
  const kluis = await betaalKluis().catch(function () { return null; });
  if (!kluis || !kluis.kaart || kluis.kaart.verlopen) return stop('de kaartgegevens zijn nu niet te gebruiken');
  const p = await betaalBunq('posten', { sinds: new Date(betaalNu() - 2 * 86400000).toISOString().slice(0, 10) }, kluis);
  if (!p.ok) return stop('bunq is nu niet te lezen');
  if (p.problemen.length) return stop(p.problemen.join('; '));
  const dag = p.posten.filter(function (x) { return x.bedrag < 0 && Date.parse(x.tijd) > betaalNu() - 24 * 3600000; }).reduce(function (s, x) { return s - x.bedrag; }, 0);
  if (dag + bedrag > BETAAL_MAX + 1e-9) return stop('vandaag is er al ' + betaalEur(dag) + ' met deze kaart betaald; samen gaat het boven ' + betaalEur(BETAAL_MAX));
  const kaart = betaalLees().kaart || {};
  if (!kaart.limiet_gemeten) return stop('nog niet gemeten of bunq de limiet kan zetten; dat doet de machinekamer');
  if (kaart.limiet_kan === true) {
    let lim = Math.round((dag + bedrag) * 100) / 100;
    if (kaart.limiet_centen === false) lim = Math.min(BETAAL_MAX, Math.ceil(lim));
    betaalWijzig(function (x) { x.kaart.rust_open = new Date(betaalNu()).toISOString(); x.tickets.find(function (y) { return y.id === t.id; }).limiet = lim; });   // vóór het verhogen: een crash laat hem nooit stil open staan
    const l = await betaalLimiet(function () { return betaalBunq('limiet', { bedrag: lim }, kluis); });
    if (!l.ok) return stop('bunq zette de limiet niet (' + (l.reden || 'fout') + ')');
  } else if (!p.kaart || p.kaart.limiet == null || p.kaart.limiet > BETAAL_MAX) return stop('de daglimiet van de kaart staat in bunq hoger dan ' + betaalEur(BETAAL_MAX));
  betaalZet(t.id, { staat: 'ingevuld', bedrag: bedrag });   // de bankgrens staat; de kaart nog niet op de pagina
  if (!betaalRijAan()) return stop('de toestemming staat uit');
  if (!(await betaalBericht('Ik reken nu ' + betaalEur(bedrag) + ' af bij ' + t.site + ' (' + t.omschrijving + '). Pak je telefoon erbij: vraagt bunq om je goedkeuring, geef die dan meteen, want het verzoek verloopt. Je krijgt er ook van mij een seintje over.', 'betaalkaart-' + t.id, 'archief'))) return stop('ik kon David de regel vooraf niet sturen');
  // Vanaf hier telt alleen de bank: eerst op schijf, dan de kaart invullen, dan pas de klik
  betaalZet(t.id, { staat: 'ingediend', ingediend_op: new Date(betaalNu()).toISOString() });
  schrijfLog(S.nu() + ' betaalkaart ' + velden({ ticket: t.id, staat: 'ingediend', bedrag: bedrag }));
  const v = await betaalVraag(k, 'vul', { kaart: { nummer: kluis.kaart.nummer, maand: kluis.kaart.maand, jaar: kluis.kaart.jaar, cvc: kluis.kaart.cvc, naam: p.kaart && p.kaart.naam } }, 60000);
  if (!v.ok) {
    betaalZet(t.id, { pagina: 'niet_ingediend', reden: betaalRegel(v.stop || 'invullen lukte niet', 160) });
    betaalKindDood(k); await betaalRust(); betaalPeilPlan(t.id, 2000);
    return betaalNee(409, 'niet op Betalen gedrukt: ' + (v.stop || 'invullen lukte niet') + '. De bank wordt nog een paar minuten nagekeken; vraag de stand tot die niet_doorgegaan of bevestigd is.', { ticket: betaalToon(betaalLees().tickets.find(function (x) { return x.id === t.id; })) });
  }
  try { betaalZet(t.id, { gedrukt_op: new Date(betaalNu()).toISOString() }); } catch (e) { logError('betaalkaart-seintje', e); }   // alleen voor het seintje
  await betaalVraag(k, 'dien_in', {}, 20000);   // wat er ook terugkomt: vanaf nu telt alleen de bank
  try { betaalSeinPlan(t.id); } catch (e) { logError('betaalkaart-seintje', e); }
  betaalPeilPlan(t.id, BETAAL_PEIL_S[0] * 1000);
  return { status: 200, j: { ok: true, ingediend: true, bedrag: bedrag, ticket: betaalToon(betaalLees().tickets.find(function (x) { return x.id === t.id; })), uitleg: 'David kreeg de regel met het bedrag al en krijgt een seintje op zijn telefoon. Zegt hij dat hij het miste: opgelost met betaald nee. Vraag nu elke 15 seconden de stand tot de staat bevestigd of niet_doorgegaan is; dien nooit opnieuw in.' } };
}
// Meet één keer op de echte kaart of bunq de limiet via de API laat zetten, of 0 mag en of centen mogen. Nooit hoger dan € 1,50.
async function betaalLimietProef(j) {
  if (betaalOpenTicket(j)) return betaalNee(409, 'er loopt een betaling');
  const s = await betaalBunq('stand');
  if (!s.ok || s.problemen.length) return betaalNee(409, s.ok ? s.problemen.join('; ') : s.fout);
  betaalKaartVast(s);
  // Herstel vooraf vastleggen: stopt de meting halverwege, dan zet de rustronde hem alsnog terug
  betaalWijzig(function (x) { x.kaart.limiet_kan = true; x.kaart.rust_open = new Date(betaalNu()).toISOString(); });
  const m = {}, zeg = [];
  for (const [naam, b] of [['een', 1], ['centen', 1.5], ['nul', 0]]) {
    const u = await betaalLimiet(function () { return betaalBunq('limiet', { bedrag: b }); });
    if (!u.ok && u.reden !== 'limiet_geweigerd' && u.reden !== 'niet_bevestigd') { betaalWijzig(function (x) { delete x.kaart.limiet_gemeten; }); await betaalRust(); return betaalNee(502, 'de meting is niet af: ' + u.fout, { gemeten: m }); }
    m[naam] = u.ok; zeg.push(naam + ': ' + (u.ok ? 'ja' : u.fout));
  }
  const kaart = betaalWijzig(function (x) { Object.assign(x.kaart, { limiet_kan: m.een || m.nul, limiet_centen: m.centen, limiet_nul: m.nul, limiet_gemeten: new Date(betaalNu()).toISOString() }); return x.kaart; });
  if (kaart.limiet_kan) await betaalRust();
  else betaalWijzig(function (x) { delete x.kaart.rust_open; });
  return { status: 200, j: { ok: true, gemeten: zeg, kaart: betaalLees().kaart } };
}
// Bij de start van de pod: een ticket zonder browser is weg; een ingediend ticket wordt verder gevolgd.
function betaalkaartStart() {
  if (!rolPrimair()) return;
  let j; try { j = betaalLees(); } catch (e) { logError('betaalkaart', e); return; }
  const t = betaalOpenTicket(j);
  if (t && (t.staat === 'nieuw' || t.staat === 'ingevuld') && !betaalKindNu) { betaalKindWeg(t.id); betaalRust().catch(function (e) { logError('betaalkaart', e); }); }
  else if (t && t.staat === 'ingediend') { betaalPeilPlan(t.id, 1000); betaalSeinPlan(t.id); }
  else if ((!t || t.staat === 'onbekend') && j.kaart && j.kaart.rust_open) betaalRust().catch(function (e) { logError('betaalkaart', e); });
}
function betaalkaartInfo() {
  try { const j = betaalLees(), t = betaalOpenTicket(j), k = j.kaart;
    return { module: !!BB, rij_aan: betaalRijAan(), kaart: k ? { ok: !k.problemen.length, gemeten: k.gemeten, limiet_kan: k.limiet_kan, rust_open: k.rust_open } : null, ticket: t ? t.staat : null, betaald: j.tickets.filter(function (x) { return x.staat === 'bevestigd'; }).length }; }
  catch (e) { return { module: !!BB, fout: 'staat niet te lezen' }; }
}
  return { betaalSmal, betaalkaartInfo, betaalkaartNaBankRonde, betaalkaartStart, betaalKaartUit, betaalNoemt, betaalZei, betaalGemist };
};
