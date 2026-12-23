'use strict';
/*
 * nmbrs-data.js — Nmbrs REST-API (salarisadministratie, Aurore), alleen lezen (wv2797, 8-11-2026).
 * Ontwerp: vault 01_Ontwikkeling/Nmbrs-koppeling (ontwerp 8-11-2026).md (review Codex NO-GO, beide MOET verwerkt).
 *
 * TWEE ROLLEN IN ÉÉN BESTAND (zelfde vorm als tibber-data.js).
 *  1. Module voor server.js (require): toestemmingslink (state 32 bytes, 48 uur, eenmalig + PKCE S256), state innemen, en de regie
 *     van een ronde (slot O_EXCL, noodkopie eerst, kluis vooraf toetsen, verversen, nieuw refresh token duurzaam, pas dan lezen).
 *     De kluis (Management-API) zit in server.js en komt binnen als deps.kluisLees / deps.kluisZet.
 *  2. Kindproces (node nmbrs-data.js <opdracht>): de enige plek die Nmbrs aanroept. Omgeving alleen PATH/HOME/TZ/LANG en NMBRS_DIR;
 *     geheimen via stdin. Netwerk: wissel (code → tokens), ververs (refresh → tokens), intrek (revocation), ronde, peil.
 *     Lokaal (geen netwerk): stand, signalen, gemeld, persoon, koppel, instel, pot, pma (wv3047).
 *
 * NETWERK. Eén fetch, in roep(), altijd eerst door verzoekToets: POST alleen op identityservice /connect/token en /connect/revocation,
 * GET alleen op de witte lijst paden van api.nmbrsapp.com (PADEN_GET) met per pad de toegestane queryparameters; /api/documents/{taskId}
 * alleen met een taskId die dit proces zelf van journalsemployee kreeg. Redirects uit. Een toetsbasis mag alleen http://127.0.0.1:<poort>.
 * Nooit op de lijst: privateInfos (BSN), personalinfo, addresses, children, partner, absences (verzuim), payslips, documenten. Sinds wv3232
 * (16-11-2026) wel employees/bankaccounts (alleen IBAN, type en datum per medewerker, alleen voor de POT-betaallijst) en de run output
 * (wagecodes/xml) met ALLEEN de looncodes 9880 Per Bank en 9900 Totaal netto.
 *
 * OPSLAG. NMBRS_DIR (700): nmbrs.sqlite (600), states.json (600; sha256 van de state → verifier), refresh.nood (600, alleen tussen verversen
 * en kluis), dood.json, ronde.lock (O_EXCL), instellingen.json (signalen aan/uit). Uit elk antwoord alleen velden op de witte lijst
 * (kies()); onbekende velden alleen als naam in de peiling. Geen BSN, geboortedatum, adres, IBAN, e-mail, telefoon, gezin, verzuim.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const SCOPES_BASIS = ['offline_access', 'user.info.read', 'debtor.info.read', 'company.info.read', 'company.payrollsettings.read', 'company.leave.read',
  'employee.info.read', 'employee.employment.read', 'employee.orgstructure.read', 'employee.payment.read', 'employee.leave.read'];
// wv3208 (David 16-11-2026, POT-loonrun als betaallijst): het SEPA-betaalbestand van een loonrun is een "company document" (taak) en de
// inhoud halen is document.read (portaal, lijst van scopes: "company.document.read - Generate company documents", "document.read - View and
// download document content"). Zonder deze twee gaf journalsemployee 403. Een token met alleen de basisset blijft geldig (geen betaallijst);
// de toestemmingslink vraagt de volle set.
const SCOPES_DOC = ['company.document.read', 'document.read'];
// wv3232 (David 16-11-2026: "Nmbrs levert geen SEPA voor de POT, maar een CSV … daarom hadden we afgesproken dat jij hem maakt"): Nmbrs geeft
// voor de POT een leeg SEPA-document (gemeten R11: 200 met 0 bytes). Socev maakt de betaallijst zelf: netto uit de run output (looncode 9880
// Per Bank; R11 gemeten 10 regels, gelijk aan Aurores lijst) en het IBAN uit employees/bankaccounts. Dat laatste vraagt employee.bankaccount.read
// (zonder: 403, gemeten 16-11). Tokens met de oude sets (11 of 13) blijven geldig; zonder bankrecht wacht de lijst op de rekeningnummers.
const SCOPES_BANK = ['employee.bankaccount.read'];
const SCOPES_V13 = SCOPES_BASIS.concat(SCOPES_DOC);
const SCOPES_V14 = SCOPES_V13.concat(SCOPES_BANK);
// wv4470 (David 1-12-2026: "alles kunt opvragen wat Nmbrs heeft (alleen lezen)"): de twee leesrechten die nog ontbraken (scopes_supported van
// identityservice.nmbrs.com, 1-12-2026: alle *.read). Daarmee vraagt de toestemmingslink elk leesrecht dat Nmbrs kent, en geen enkel schrijfrecht.
const SCOPES_EXTRA = ['employee.document.read', 'employee.payrollsettings.read'];
const SCOPES = SCOPES_V14.concat(SCOPES_EXTRA);
const REDIRECT = 'https://bank.socev.dev/nmbrs/terug';
const UA = 'Socev/1.0';
const STATE_MS = 48 * 3600 * 1000;
const SLOT_OUD_MS = 30 * 60 * 1000;
const PAUZE_MS = process.env.NMBRS_PAUZE_MS != null ? Number(process.env.NMBRS_PAUZE_MS) : 300;
const MAX_PAGINAS = 50;          // per lijst
const MAX_VRAGEN = 3000;         // per ronde (Starter: 500/min, 50.000/maand)
const MAX_BEDRIJVEN = 25;
const MAX_JOURNALEN = 3;         // nieuwe loonruns per bedrijf per ronde (de rest volgt de dagen erna)
const MAX_DOC = 8 * 1024 * 1024;

function basis(v, echt) {
  if (!v) return echt;
  if (/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(v)) return v;
  throw new Error('toetsbasis alleen op 127.0.0.1');
}
const AUTH_BASIS = basis(process.env.NMBRS_AUTH_BASIS, 'https://identityservice.nmbrs.com');
const API_BASIS = basis(process.env.NMBRS_API_BASIS, 'https://api.nmbrsapp.com');
const TOKEN_PAD = '/connect/token', INTREK_PAD = '/connect/revocation';
const AUTHORIZE = 'https://identityservice.nmbrs.com/connect/authorize';

class NmbrsFout extends Error { constructor(reden, uitleg, status) { super(uitleg || reden); this.reden = reden; this.status = status || null; } }

// ── netwerk: alleen deze verzoeken ────────────────────────────────────────────────────────────────────────────────────
const G = '[0-9A-Za-z-]{1,64}';
const Q_LIJST = ['pageNumber', 'pageSize'];
const PADEN_GET = [
  ['^/api/user/info$', Q_LIJST], ['^/api/debtors$', Q_LIJST], ['^/api/debtors/' + G + '/companies$', Q_LIJST], ['^/api/companies$', Q_LIJST],
  ['^/api/companies/' + G + '/period$', []], ['^/api/companies/' + G + '/salarytables$', Q_LIJST], ['^/api/salarytable/' + G + '$', Q_LIJST],
  ['^/api/companies/' + G + '/salarytable/' + G + '/content$', Q_LIJST], ['^/api/companies/' + G + '/runs$', Q_LIJST.concat(['year'])],
  ['^/api/companies/' + G + '/runs/' + G + '/journalsemployee$', ['year']], ['^/api/documents/(' + G + ')$', []],
  // wv3232: de SEPA-route (runs/{id}/sepa) is weg; de run output alleen met year en de looncodes 9880/9900 (zie Q_VORM)
  ['^/api/companies/' + G + '/runs/' + G + '/wagecodes/xml$', ['year', 'wageCodes']],
  ['^/api/companies/' + G + '/employees/bankaccounts$', Q_LIJST],   // wv3232: IBAN per medewerker (alleen met employee.bankaccount.read)
  ['^/api/companies/' + G + '/runs/' + G + '/employees$', Q_LIJST.concat(['year'])],   // wv3208: wie zit er in de run (alleen id + nummer)
  ['^/api/companies/' + G + '/employees$', Q_LIJST],
  ['^/api/companies/' + G + '/employees/(employments|contracts|schedules|functions|departments|salaries|leaveBalances)$', Q_LIJST],
  ['^/api/companies/' + G + '/leaveGroups$', Q_LIJST],   // wv5027: namen van de verlofgroepen bij de saldi
  ['^/api/companies/' + G + '/hourcodes$', Q_LIJST], ['^/api/employees/' + G + '/(fixedhours|variablehours)$', Q_LIJST.concat(['year', 'period'])],
].map(function (x) { return { re: new RegExp(x[0]), q: x[1] }; });
const DOC_PAD = PADEN_GET.findIndex(function (r) { return r.re.test('/api/documents/x'); });   // index van /api/documents (wv3232: berekend)
const Q_VORM = { pageNumber: /^[1-9]\d{0,2}$/, pageSize: /^(100|[1-9]\d?)$/, year: /^20\d\d$/, period: /^([1-9]|[1-4]\d|5[0-3])$/, wageCodes: /^(9880|9900)$/ };
const Q_HERHAAL = new Set(['wageCodes']);   // wv3232: mag vaker voorkomen (elke code één keer)
const TAKEN = new Set();   // taskIds die dit proces zelf van journalsemployee of de run output kreeg
// wv3662: de run output ZONDER looncodefilter alleen voor dit ene bedrijf (de Holding, precies één medewerker: de DGA), alleen zolang
// dgaRonde het zet (per verzoek; daarna weer null). Elk ander bedrijf blijft op 9880/9900.
let DGA_BEDRIJF = null;
// wv4470: alleen in het kindproces 'vraag' (één vraag van Socev of de machinekamer) waar; de dagronde blijft op PADEN_GET.
let VRAAG = false;
function verzoekToets(methode, url) {
  let u;
  try { u = new URL(url); } catch (e) { throw new NmbrsFout('pad', 'Nmbrs-adres niet toegestaan'); }
  if (u.username || u.password || u.hash) throw new NmbrsFout('pad', 'Nmbrs-adres niet toegestaan');
  if (methode === 'POST') {
    if (u.origin !== AUTH_BASIS || (u.pathname !== TOKEN_PAD && u.pathname !== INTREK_PAD) || u.search) throw new NmbrsFout('pad', 'POST alleen op token en revocation');
    return u.href;
  }
  if (methode !== 'GET') throw new NmbrsFout('pad', 'methode niet toegestaan');
  if (u.origin !== API_BASIS) throw new NmbrsFout('pad', 'GET alleen op api.nmbrsapp.com');
  if (VRAAG) { const c = CATALOGUS.find(function (r) { return r.re.test(u.pathname); }); if (c) return vraagQueryToets(c, u); }   // wv4470
  const i = PADEN_GET.findIndex(function (r) { return r.re.test(u.pathname); });
  if (i < 0) throw new NmbrsFout('pad', 'Nmbrs-pad niet op de witte lijst');
  if (i === DOC_PAD && !TAKEN.has(PADEN_GET[i].re.exec(u.pathname)[1])) throw new NmbrsFout('pad', 'document alleen voor een eigen journaaltaak');
  const gezien = new Set();
  for (const [k, v] of u.searchParams) {
    const sl = Q_HERHAAL.has(k) ? k + '=' + v : k;
    if (PADEN_GET[i].q.indexOf(k) < 0 || !Q_VORM[k].test(v) || gezien.has(sl)) throw new NmbrsFout('pad', 'queryparameter niet toegestaan');
    gezien.add(sl);
  }
  // review wv3232 ZOU 1: de run output alleen MET year en beide looncodes (zonder filter geeft Nmbrs alle looncomponenten van iedereen)
  const dgaVrij = DGA_BEDRIJF !== null && u.pathname.split('/')[3] === DGA_BEDRIJF && gezien.size === 1 && gezien.has('year');   // wv3662
  if (/\/wagecodes\/xml$/.test(u.pathname) && !dgaVrij && !(gezien.has('year') && gezien.has('wageCodes=9880') && gezien.has('wageCodes=9900'))) throw new NmbrsFout('pad', 'run output alleen met year en de looncodes 9880 en 9900');
  return u.href;
}
function slaap(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
// De enige netwerkaanroep. Herhalen: GET op 429/500/502/503/504, POST alleen op 429/503 (een verbruikt refresh token niet nog eens).
async function roep(methode, url, o) {
  const doel = verzoekToets(methode, url);
  const headers = { Accept: o.tekst ? '*/*' : 'application/json', 'User-Agent': UA };
  if (o.basic) headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(o.basic[0]) + ':' + encodeURIComponent(o.basic[1])).toString('base64');
  if (o.token) { headers.Authorization = 'Bearer ' + o.token; headers['X-Subscription-Key'] = o.sub; }
  if (o.form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  for (let poging = 1; ; poging++) {
    let r;
    try { r = await fetch(doel, { method: methode, headers: headers, body: o.form ? new URLSearchParams(o.form).toString() : undefined, redirect: 'error', signal: AbortSignal.timeout(45000) }); }
    catch (e) {
      if (methode === 'GET' && poging < 4) { await slaap(Math.random() * Math.min(15000, PAUZE_MS * 2 ** poging)); continue; }
      throw new NmbrsFout('netwerk', 'Nmbrs niet bereikbaar (' + String(e && e.name || 'fout').slice(0, 40) + ')');
    }
    const herhaal = methode === 'POST' ? [429, 503] : [429, 500, 502, 503, 504];
    if (herhaal.indexOf(r.status) >= 0 && poging < 5) {
      await r.text().catch(function () {});
      const ra = Number(r.headers.get('retry-after'));
      await slaap(ra > 0 && ra <= 120 ? (PAUZE_MS ? ra * 1000 + Math.random() * 250 : 0) : Math.random() * Math.min(15000, PAUZE_MS * 2 ** poging));
      continue;
    }
    if (o.tekst) {
      const b = Buffer.from(await r.arrayBuffer());
      // wv3228: ook de bytes en het content-type (zonder parameters), zodat een zip/utf-16/JSON-document gelezen en beschreven kan worden
      return { status: r.status, tekst: b.length <= MAX_DOC ? b.toString('utf8') : null, groot: b.length > MAX_DOC, buf: b.length <= MAX_DOC ? b : null,
        ct: String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase().slice(0, 60) || null };
    }
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, j: j };
  }
}

// ── tokens ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TOKEN_VORM = /^[A-Za-z0-9._~+\/=-]{16,4096}$/;
function scopesVan(j) {
  if (j && typeof j.scope === 'string') return j.scope.split(/\s+/).filter(Boolean);
  try {
    const p = JSON.parse(Buffer.from(String(j.access_token).split('.')[1], 'base64url').toString('utf8'));
    if (Array.isArray(p.scope)) return p.scope.map(String);
    if (typeof p.scope === 'string') return p.scope.split(/\s+/).filter(Boolean);
  } catch (e) {}
  return null;
}
function scopesGelijk(lijst, set) {
  if (!Array.isArray(lijst)) return false;
  const a = new Set(lijst);
  return a.size === set.length && set.every(function (s) { return a.has(s); });
}
// Exact de volle set (met bankrecht, wv3232), de set van wv3208 (met documentrecht) of de oude basisset; al het andere = andere rechten.
// wv4470: ook de volle leesset (16 scopes) is goed; de oude sets blijven geldig tot David de nieuwe link gebruikt.
function scopesExact(lijst) { return scopesGelijk(lijst, SCOPES) || scopesGelijk(lijst, SCOPES_V14) || scopesGelijk(lijst, SCOPES_V13) || scopesGelijk(lijst, SCOPES_BASIS); }
function scopesDoc(lijst) { return scopesGelijk(lijst, SCOPES) || scopesGelijk(lijst, SCOPES_V14) || scopesGelijk(lijst, SCOPES_V13); }
function scopesBank(lijst) { return scopesGelijk(lijst, SCOPES) || scopesGelijk(lijst, SCOPES_V14); }
function scopesVol(lijst) { return scopesGelijk(lijst, SCOPES); }
async function intrek(id, geheim, token, soort) {
  try { const r = await roep('POST', AUTH_BASIS + INTREK_PAD, { basic: [id, geheim], form: { token: token, token_type_hint: soort } }); return r.status === 200; }
  catch (e) { return false; }
}
async function tokenVraag(form, id, geheim) {
  const r = await roep('POST', AUTH_BASIS + TOKEN_PAD, { basic: [id, geheim], form: form });
  const err = r.j && typeof r.j.error === 'string' ? r.j.error.replace(/[^a-z_]/g, '').slice(0, 40) : '';
  if (r.status === 400 && err === 'invalid_grant') throw new NmbrsFout('grant', 'Nmbrs: invalid_grant (verlopen, ingetrokken of al gebruikt)', 400);
  if (r.status === 400 || r.status === 401) throw new NmbrsFout(err === 'invalid_client' || r.status === 401 ? 'client' : 'token', 'Nmbrs-token: HTTP ' + r.status + (err ? ' ' + err : ''), r.status);
  if (r.status !== 200 || !r.j || typeof r.j.access_token !== 'string' || !TOKEN_VORM.test(r.j.access_token)) throw new NmbrsFout('token', 'Nmbrs-token: HTTP ' + r.status, r.status);
  const refresh = typeof r.j.refresh_token === 'string' && TOKEN_VORM.test(r.j.refresh_token) ? r.j.refresh_token : null;
  const scopes = scopesVan(r.j);
  if (!scopesExact(scopes)) {   // andere rechten dan gevraagd: intrekken en melden (ontwerp punt 3)
    if (refresh) await intrek(id, geheim, refresh, 'refresh_token');
    await intrek(id, geheim, r.j.access_token, 'access_token');
    throw new NmbrsFout('scope', 'Nmbrs gaf andere rechten dan gevraagd (' + (scopes ? scopes.length : 0) + ' scopes; verwacht exact ' + SCOPES.length + ', ' + SCOPES_V14.length + ', ' + SCOPES_V13.length + ' of ' + SCOPES_BASIS.length + '); ingetrokken');
  }
  return { access: r.j.access_token, refresh: refresh, verloopt_s: Number(r.j.expires_in) || null, doc: scopesDoc(scopes), bank: scopesBank(scopes), vol: scopesVol(scopes) };
}
function noodPad(dir) { return path.join(dir, 'refresh.nood'); }
function noodSchrijf(dir, refresh) {
  mapKlaar(dir);
  const doel = noodPad(dir), tmp = doel + '.' + process.pid + '.tmp';
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try { fs.writeSync(fd, JSON.stringify({ refresh: refresh, sinds: new Date().toISOString() })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, doel);
  try { const d = fs.openSync(dir, 'r'); fs.fsyncSync(d); fs.closeSync(d); } catch (e) {}
}
function noodLees(dir) {
  try { const j = JSON.parse(fs.readFileSync(noodPad(dir), 'utf8')); return j && TOKEN_VORM.test(j.refresh || '') ? j : null; } catch (e) { return null; }
}
function noodWis(dir) { try { fs.unlinkSync(noodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
function doodPad(dir) { return path.join(dir, 'dood.json'); }
function doodLees(dir) { try { const j = JSON.parse(fs.readFileSync(doodPad(dir), 'utf8')); return j && typeof j.token_sha === 'string' ? j : null; } catch (e) { return null; } }
function doodZet(dir, refresh) { const tmp = doodPad(dir) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ sinds: new Date().toISOString(), token_sha: sha(refresh) }), { mode: 0o600 }); fs.renameSync(tmp, doodPad(dir)); }
function doodWis(dir) { try { fs.unlinkSync(doodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }

// ── toestemmingslink en state (in server.js, geen netwerk) ────────────────────────────────────────────────────────────
function statesPad(dir) { return path.join(dir, 'states.json'); }
function statesLees(dir) { try { const j = JSON.parse(fs.readFileSync(statesPad(dir), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function statesSchrijf(dir, s) { const tmp = statesPad(dir) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, statesPad(dir)); }
function sha(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function mapKlaar(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); }
function linkMaak(dir, clientId) {
  if (typeof clientId !== 'string' || !/^[\x21-\x7e]{4,200}$/.test(clientId)) throw new NmbrsFout('sleutel', 'client-id ontbreekt of heeft een vreemde vorm');
  mapKlaar(dir);
  const state = crypto.randomBytes(32).toString('hex');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const s = statesLees(dir), nu = Date.now();
  for (const k of Object.keys(s)) if (!s[k] || nu - Date.parse(s[k].sinds) > STATE_MS * 2) delete s[k];
  s[sha(state)] = { verifier: verifier, sinds: new Date(nu).toISOString() };
  statesSchrijf(dir, s);
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: SCOPES.join(' '), state: state,
    code_challenge: challenge, code_challenge_method: 'S256' });
  return { url: AUTHORIZE + '?' + q.toString(), geldig_tot: new Date(nu + STATE_MS).toISOString() };
}
function stateOpen(dir, state) { const w = statesLees(dir)[sha(state)]; return !!(w && !w.verbruikt && Date.now() - Date.parse(w.sinds) <= STATE_MS); }
function stateNeem(dir, state) {
  const s = statesLees(dir), k = sha(state), w = s[k];
  if (!w || w.verbruikt || Date.now() - Date.parse(w.sinds) > STATE_MS) return null;
  const v = w.verifier;
  s[k] = { sinds: w.sinds, verbruikt: new Date().toISOString() };
  statesSchrijf(dir, s);
  return v;
}

// ── slot (O_EXCL) ─────────────────────────────────────────────────────────────────────────────────────────────────────
function slotPad(dir) { return path.join(dir, 'ronde.lock'); }
function pidLeeft(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function slotNeem(dir) {
  mapKlaar(dir);
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(slotPad(dir), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, sinds: new Date().toISOString() })); fs.closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let w = null, mt = Date.now(); try { mt = fs.statSync(slotPad(dir)).mtimeMs; w = JSON.parse(fs.readFileSync(slotPad(dir), 'utf8')); } catch (e2) {}
      // review wv2797 MOET 1: een (nog) leeg of onleesbaar slot is pas oud na SLOT_OUD_MS op zijn mtime, nooit meteen
      const oud = w && w.sinds ? Date.now() - Date.parse(w.sinds) > SLOT_OUD_MS && !pidLeeft(Number(w.pid)) : Date.now() - mt > SLOT_OUD_MS;
      if (!oud || i) return false;
      try { fs.unlinkSync(slotPad(dir)); } catch (e3) {}
    }
  }
  return false;
}
function slotLos(dir) { try { fs.unlinkSync(slotPad(dir)); } catch (e) {} }

// ── regie (in server.js) ──────────────────────────────────────────────────────────────────────────────────────────────
// deps: { dir, kluisLees() → {client_id, client_secret, sub, refresh}, kluisZet(waarde) → sha256 teruggelezen, kind(opdracht, invoer) → {code, j}, wacht(ms) }
async function kluisBewaar(deps, waarde) {
  let laatste = null;
  for (let i = 0; i < 3; i++) {
    try { const h = await deps.kluisZet(waarde); if (h === sha(waarde)) return true; laatste = 'teruglezen gaf een andere waarde'; }
    catch (e) { laatste = String(e && e.message || e).slice(0, 120); }
    if (i < 2) await (deps.wacht || slaap)(1000 * 2 ** i);
  }
  throw new NmbrsFout('kluis', 'nieuw token niet in de kluis: ' + laatste);
}
async function ronde(deps, opdracht) {
  const dir = deps.dir, uit = { ok: false, begin: new Date().toISOString() };
  if (!slotNeem(dir)) return Object.assign(uit, { reden: 'bezig', fout: 'er loopt al een Nmbrs-ronde' });
  try {
    const v = await toegang(deps, uit);
    if (!v) return uit;
    if (deps.cache) deps.cache.zet(v);   // wv4470: een vraag kort na de ronde hoeft niet opnieuw te verversen
    const r = await deps.kind(opdracht === 'peil' ? 'peil' : 'ronde', { access: v.access, sub: v.sub, doc: v.doc, bank: v.bank,
      pot_iban: typeof deps.potIban === 'function' ? deps.potIban() : null });
    const j = r.j || { ok: false, fout: 'lezen gaf geen JSON (exit ' + r.code + ')' };
    return Object.assign(uit, j, { begin: uit.begin, geroteerd: uit.geroteerd, nood_hersteld: uit.nood_hersteld, documentrecht: v.doc, bankrecht: v.bank, alle_leesrechten: v.vol });
  } catch (e) {
    return Object.assign(uit, { reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200), nood: e.reden === 'kluis' ? true : undefined });
  } finally { slotLos(dir); }
}
// Onder het slot (de aanroeper houdt het): kluis → noodkopie → verversen → nieuw refresh token duurzaam. Lukt het: { access, sub, doc, bank,
// vol, tot }; anders null met reden/fout in uit. Gooit alleen bij een kluisfout ná de rotatie (zoals vroeger in ronde).
async function toegang(deps, uit) {
  const dir = deps.dir;
  {
    let k;
    try { k = await deps.kluisLees(); } catch (e) { Object.assign(uit, { reden: 'kluis', fout: 'kluis niet bereikbaar; niets ververst' }); return null; }
    if (!k || !k.client_id || !k.client_secret || !k.sub) { Object.assign(uit, { reden: 'sleutel', fout: 'client-id, -secret of subscription key ontbreekt in de kluis' }); return null; }
    let refresh = k.refresh || null;
    const nood = noodLees(dir);
    if (nood) { await kluisBewaar(deps, nood.refresh); noodWis(dir); refresh = nood.refresh; uit.nood_hersteld = true; }
    if (!refresh) { Object.assign(uit, { reden: 'toestemming', fout: 'nog geen toestemming (nmbrs_refresh ontbreekt)' }); return null; }
    const dood = doodLees(dir);
    if (dood && dood.token_sha === sha(refresh)) { Object.assign(uit, { reden: 'dood', fout: 'koppeling dood sinds ' + String(dood.sinds).slice(0, 10) + '; wacht op nieuwe toestemming' }); return null; }
    if (dood) doodWis(dir);
    const v = await deps.kind('ververs', { client_id: k.client_id, client_secret: k.client_secret, refresh: refresh });
    if (v.j && v.j.ok !== true && v.j.reden === 'grant') doodZet(dir, refresh);
    if (!v.j || v.j.ok !== true) { Object.assign(uit, { reden: (v.j && v.j.reden) || 'kind', fout: (v.j && v.j.fout) || 'verversen faalde (exit ' + v.code + ')' }); return null; }
    const nieuw = v.j._refresh || null;
    if (nieuw && nieuw !== refresh) {
      try { await kluisBewaar(deps, nieuw); }
      catch (e) { Object.assign(uit, { reden: 'kluis', fout: e.message, nood: true }); return null; }
    }
    noodWis(dir);
    uit.geroteerd = !!(nieuw && nieuw !== refresh);
    const s = Number(v.j.verloopt_s) > 0 ? Number(v.j.verloopt_s) : 600;
    return { access: v.j._access, sub: k.sub, doc: v.j.doc === true, bank: v.j.bank === true, vol: v.j.vol === true, tot: Date.now() + Math.max(0, s - 300) * 1000 };
  }
}
// wv4470: één vraag (kindVraag). Access token uit deps.cache (geheugen van server.js, tot 5 min vóór verlopen) of vers onder het slot;
// loopt er een ronde, dan wacht de vraag hooguit ± 2 minuten op het slot. Een 401 leegt de cache.
async function vraag(deps, invoer) {
  const dir = deps.dir;
  let t = deps.cache ? deps.cache.lees() : null;
  if (!t || !(t.tot > Date.now())) {
    let slot = false;
    for (let i = 0; i < 40 && !(slot = slotNeem(dir)); i++) await (deps.wacht || slaap)(3000);
    if (!slot) return { ok: false, reden: 'bezig', fout: 'er loopt een Nmbrs-ronde; probeer het over een paar minuten' };
    const uit = {};
    try {
      t = await toegang(deps, uit);
      if (!t) return Object.assign({ ok: false }, uit);
      if (deps.cache) deps.cache.zet(t);
    } catch (e) {
      return { ok: false, reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200), nood: e.reden === 'kluis' ? true : undefined };
    } finally { slotLos(dir); }
  }
  const r = await deps.kind('vraag', Object.assign({}, invoer, { access: t.access, sub: t.sub }));
  if (r.j && r.j.reden === 'token' && deps.cache) deps.cache.zet(null);
  return r.j || { ok: false, reden: 'kind', fout: 'vraag gaf geen JSON (exit ' + r.code + ')' };
}
async function terug(deps, state, code, fout) {
  const dir = deps.dir;
  if (!stateOpen(dir, state)) return { status: 404, soort: 'dicht' };
  if (!slotNeem(dir)) return { status: 503, soort: 'bezig' };
  try {
    const verifier = stateNeem(dir, state);
    if (!verifier) return { status: 404, soort: 'dicht' };
    if (fout) return { status: 200, soort: 'mislukt', reden: 'geweigerd' };
    let k;
    try { k = await deps.kluisLees(); } catch (e) { return { status: 502, soort: 'mislukt', reden: 'kluis' }; }
    if (!k || !k.client_id || !k.client_secret) return { status: 502, soort: 'mislukt', reden: 'sleutel' };
    const w = await deps.kind('wissel', { client_id: k.client_id, client_secret: k.client_secret, code: code, verifier: verifier });
    if (!w.j || w.j.ok !== true) return { status: 200, soort: (w.j && w.j.reden) === 'scope' ? 'scope' : 'mislukt', reden: (w.j && w.j.reden) || 'kind' };
    if (!w.j._refresh) { noodWis(dir); return { status: 200, soort: 'mislukt', reden: 'geen refresh token (offline_access?)' }; }
    try { await kluisBewaar(deps, w.j._refresh); }
    catch (e) { doodWis(dir); return { status: 200, soort: 'gekoppeld', reden: 'kluis', nood: true }; }
    noodWis(dir);
    doodWis(dir);
    return { status: 200, soort: 'gekoppeld' };
  } finally { slotLos(dir); }
}

// ── witte lijst velden ────────────────────────────────────────────────────────────────────────────────────────────────
// Alleen deze velden, alleen getallen, ja/nee, null of korte tekst. Al het andere in een antwoord valt weg (alleen de naam in de peiling).
function kies(o, velden) {
  const u = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return u;
  for (const v of velden) {
    if (!Object.hasOwn(o, v)) continue;
    const w = o[v];
    if (w === null || typeof w === 'boolean' || (typeof w === 'number' && Number.isFinite(w))) u[v] = w;
    else if (typeof w === 'string' && w.length <= 120) u[v] = w.replace(/[\x00-\x1f]/g, ' ');
  }
  return u;
}
const V = {
  bedrijf: ['companyId', 'number', 'name', 'debtorId'],
  verlofgroep: ['leaveGroupId', 'group', 'description'],   // wv5027
  debiteur: ['debtorId', 'number', 'name'],
  medewerker: ['employeeNumber', 'firstName', 'prefix', 'lastName'],
  employments: ['employmentId', 'startDate', 'endDate', 'seniorityDate', 'creationDate', 'changedDate'],
  contracts: ['contractId', 'startDate', 'endDate', 'trialPeriod', 'indefinite', 'writtenContract', 'hoursPerWeek', 'createdAt'],
  schedules: ['scheduleId', 'startDate', 'parttimePercentage', 'hoursPerWeek', 'daysPerWeek', 'createdAt'],
  week: ['hoursMonday', 'hoursTuesday', 'hoursWednesday', 'hoursThursday', 'hoursFriday', 'hoursSaturday', 'hoursSunday'],
  functions: ['functionId', 'code', 'description', 'startDate', 'createdAt'],
  departments: ['departmentId', 'code', 'description', 'startDate', 'createdAt'],
  salaries: ['salaryId', 'startDate', 'type', 'value', 'createdAt'],
  salaristabel: ['tableId', 'tableCode', 'tableName', 'tableVersion'],
  schaal: ['scaleCode', 'scaleDescription'], trede: ['stepCode', 'stepDescription'],
  leaveBalances: ['leaveGroupId', 'leaveBalance'],
  tabel: ['salaryTableId', 'tableCode', 'tableName'], versie: ['versionId', 'version', 'year', 'month'],
  stap: ['stepCode', 'stepDescription', 'amountMonth', 'amountFourWeeks', 'amountWeek', 'amountHour'],
  // wv3228: control/visibleEmployeeLogin/visibleDocumentViewer (booleans) om te meten wanneer een run definitief wordt
  run: ['payrollRunId', 'number', 'description', 'year', 'periodStart', 'periodEnd', 'createdAt', 'type', 'locked', 'control', 'visibleEmployeeLogin', 'visibleDocumentViewer'],
  uren: ['hourCode', 'hourCodeDescription', 'hours'],
};
// Veldnamen (nooit waarden) voor de peiling.
function namen(o, pre, set, diep) {
  if (!o || typeof o !== 'object' || diep > 4) return;
  if (Array.isArray(o)) { o.slice(0, 20).forEach(function (x) { namen(x, pre + '[]', set, diep + 1); }); return; }
  for (const k of Object.keys(o).slice(0, 80)) {
    const n = /^[A-Za-z0-9_-]{1,50}$/.test(k) ? k : '?';
    const p = pre ? pre + '.' + n : n;
    if (o[k] && typeof o[k] === 'object') namen(o[k], p, set, diep + 1); else set.add(p);
  }
}

// ── opslag ────────────────────────────────────────────────────────────────────────────────────────────────────────────
function db(dir) {
  mapKlaar(dir);
  const p = path.join(dir, 'nmbrs.' + 'sqlite');
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(p);
  fs.chmodSync(p, 0o600);
  d.exec('pragma busy_timeout = 10000;' +
    'create table if not exists bedrijf (id text primary key, debiteur text, data text not null, periode_soort text, periode_jaar integer, periode integer, gezien text not null);' +
    'create table if not exists medewerker (id text primary key, bedrijf text not null, data text not null, gezien text not null);' +
    // soort: dienstverband, contract, rooster, functie, afdeling, salaris, verlofsaldo
    'create table if not exists historie (soort text not null, medewerker text not null, bedrijf text not null, sub text not null, data text not null, primary key (soort, medewerker, sub)) without rowid;' +
    'create table if not exists salaristabel (bedrijf text not null, tabel text not null, versie text not null, data text not null, primary key (bedrijf, tabel, versie)) without rowid;' +
    'create table if not exists salaristrede (versie text not null, schaal text not null, trede text not null, data text not null, primary key (versie, schaal, trede)) without rowid;' +
    'create table if not exists loonrun (id text primary key, bedrijf text not null, data text not null, journaal text, journaal_tijd text);' +
    'create table if not exists loonrun_regel (run text not null, medewerker text not null, soort text not null, bedrag real not null, primary key (run, medewerker, soort)) without rowid;' +
    'create table if not exists uren (medewerker text not null, jaar integer not null, periode integer not null, uren real not null, gezien text not null, primary key (medewerker, jaar, periode)) without rowid;' +
    'create table if not exists bedrijf_entiteit (bedrijf text primary key, entiteit text not null, door text, sinds text not null);' +
    'create table if not exists signaal (sleutel text primary key, soort text not null, eerst text not null, laatst text not null, gemeld text);' +
    'create table if not exists ronde (volg integer primary key, begin text, eind text, ok integer, uitkomst text);' +
    // wv3208: betaallijst per POT-loonrun (netto + IBAN uit het SEPA-bestand van Nmbrs). Regels vervallen 60 dagen na het ophalen.
    'create table if not exists betaallijst (run text primary key, bedrijf text not null, status text not null, pogingen integer not null default 0, opgehaald text, ' +
    'formaat text, aantal integer, totaal_centen integer, medewerkers_run integer, controle text, dbtr_iban text, sha text, gemeld text, gedownload text, gewijzigd text);' +
    // wv3228: wanneer een loonrun voor het eerst gezien, vergrendeld en voor medewerkers zichtbaar was (meting: komt locked op tijd?)
    'create table if not exists runstaat (run text primary key, bedrijf text not null, eerst text not null, locked_sinds text, zichtbaar_sinds text, documenten_sinds text);' +
    'create table if not exists betaalregel (run text not null, volg integer not null, e2e text, naam text not null, iban text not null, centen integer not null, oms text, primary key (run, volg)) without rowid;' +
    // wv3662: Davids eigen looncomponenten als DGA (Holding, één medewerker): per run de leesstand, per run/jaar/periode/looncode het bedrag
    'create table if not exists dga_run (run text primary key, bedrijf text not null, status text not null, pogingen integer not null default 0, opgehaald text, definitief integer, aantal integer, fout text);' +
    'create table if not exists laad_signaal (venster text primary key, eerst text not null, gemeld text);' +
    'create table if not exists dga_regel (run text not null, jaar integer not null, periode integer not null, code integer not null, oms text not null, centen integer not null, primary key (run, jaar, periode, code)) without rowid;');
  try { fs.chmodSync(p, 0o600); } catch (e) {}
  return d;
}
function lid(d, sql, args) { const s = d.prepare(sql); return s.all.apply(s, args || []); }

// ── kindopdrachten: lezen ─────────────────────────────────────────────────────────────────────────────────────────────
function idVan(v) { return typeof v === 'string' && new RegExp('^' + G + '$').test(v) ? v : null; }
function nieuweLezer(token, sub, peil) {
  const L = { vragen: 0, eindpunten: {}, velden: {} };
  function soortVan(pad) { return pad.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}').replace(/\?.*$/, ''); }
  L.haal = async function (pad, tekst) {
    if (L.vragen >= MAX_VRAGEN) throw new NmbrsFout('grens', 'meer dan ' + MAX_VRAGEN + ' vragen in één ronde');
    if (L.vragen && PAUZE_MS) await slaap(PAUZE_MS / 3);
    L.vragen++;
    const r = await roep('GET', API_BASIS + pad, { token: token, sub: sub, tekst: !!tekst });
    const s = soortVan(pad);
    L.eindpunten[s] = L.eindpunten[s] && L.eindpunten[s] !== r.status ? L.eindpunten[s] + ',' + r.status : r.status;
    if (r.status === 401) throw new NmbrsFout('token', 'Nmbrs: 401 (token of subscription key niet geldig)', 401);
    if (peil && r.j) { const set = L.velden[s] || (L.velden[s] = new Set()); namen(r.j, '', set, 0); }
    return r;
  };
  // Alle pagina's van een lijst (pageSize 100). 403/404 → null (recht ontbreekt of niet beschikbaar); de ronde gaat door.
  L.alle = async function (pad, extra) {
    const uit = [];
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const q = new URLSearchParams(Object.assign({ pageNumber: String(p), pageSize: '100' }, extra || {}));
      const r = await L.haal(pad + '?' + q.toString());
      if (r.status === 403 || r.status === 404) return p === 1 ? null : uit;
      if (r.status !== 200 || !r.j || typeof r.j !== 'object') throw new NmbrsFout('http', 'Nmbrs: HTTP ' + r.status + ' op ' + soortVan(pad), r.status);
      const data = Array.isArray(r.j.data) ? r.j.data : (Array.isArray(r.j) ? r.j : []);
      uit.push.apply(uit, data);
      const tp = r.j.pagination && Number(r.j.pagination.totalPages);
      if (!data.length || !(tp > p)) break;
    }
    return uit;
  };
  return L;
}
// Per medewerker de geschiedenis uit een lijst-endpoint → [[medewerker, sub, data]].
function historieRijen(lijst, veld, velden, sub) {
  const uit = [];
  (lijst || []).forEach(function (e) {
    const mw = idVan(e && e.employeeId); if (!mw) return;
    (Array.isArray(e[veld]) ? e[veld] : []).slice(0, 200).forEach(function (x, i) {
      const data = kies(x, velden);
      if (veld === 'schedules') {
        const w1 = kies(x && x.week1, V.week), w2 = kies(x && x.week2, V.week); data.weekuren = weekUren(w1, w2);
        // wv3047 (OVIS PMA fase 2): ook de uren per weekdag bewaren (ma..zo, twee weekpatronen), zodat PMA de werkdagen kan nemen
        data.dagen1 = dagUren(w1); data.dagen2 = dagUren(w2);
      }
      if (veld === 'salaries' && x && x.salaryTable) {
        data.tabel = kies(x.salaryTable, V.salaristabel);
        data.schaal = kies(x.salaryTable.scale, V.schaal); data.trede = kies(x.salaryTable.step, V.trede);
      }
      uit.push([mw, String((x && idVan(x[sub])) || i), data]);
    });
  });
  return uit;
}
function dagUren(w) {   // wv3047: { hoursMonday … hoursSunday } → [ma, di, wo, do, vr, za, zo] (uren, 0–24); null alleen als de week ontbreekt
  // review wv3047 MOET 3: een ingevulde week met alleen nullen blijft een week (om-de-week), anders lijkt week 1 een vast rooster
  if (!w || !V.week.some(function (k) { return Object.hasOwn(w, k); })) return null;
  return V.week.map(function (k) { const n = Number(w[k]); return w[k] != null && isFinite(n) && n >= 0 && n <= 24 ? Math.round(n * 100) / 100 : 0; });
}
function weekUren(w1, w2) {
  const som = function (w) { return Object.keys(w).reduce(function (a, k) { return a + (Number(w[k]) || 0); }, 0); };
  const a = som(w1), b = som(w2);
  if (!a && !b) return null;
  return Math.round(((a || b) + (b || a)) / 2 * 100) / 100;
}
const HIST = [['employments', 'employments', 'dienstverband', 'employmentId'], ['contracts', 'contracts', 'contract', 'contractId'], ['schedules', 'schedules', 'rooster', 'scheduleId'],
  ['functions', 'functions', 'functie', 'functionId'], ['departments', 'departments', 'afdeling', 'departmentId'], ['salaries', 'salaries', 'salaris', 'salaryId'],
  ['leaveBalances', 'leaveBalances', 'verlofsaldo', 'leaveGroupId']];

// Journaal per medewerker (XML, via documents/{taskId}). Structuur nog niet gemeten: generiek lezen, alleen records met een
// personeelsnummer, een bedrag en een omschrijving die op de witte lijst van soorten past; de peiling toont alleen elementnamen.
function xmlBoom(t) {
  const wortel = { n: '#', k: [], t: '' }, stapel = [wortel];
  const re = /<(\/?)([A-Za-z_][\w.:-]{0,80})((?:\s+[^>]*?)?)(\/?)>|([^<]+)/g;
  let m, n = 0;
  t = String(t || '').replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>/g, '');
  while ((m = re.exec(t)) && n++ < 500000) {
    const top = stapel[stapel.length - 1];
    if (m[5] != null) { if (m[5].trim()) top.t += m[5].trim(); continue; }
    const naam = m[2].replace(/^.*:/, '');
    if (m[1]) { if (stapel.length > 1 && top.n === naam) stapel.pop(); continue; }
    const el = { n: naam, k: [], t: '' };
    const attr = /([A-Za-z_][\w.:-]*)\s*=\s*"([^"]*)"/g; let a;
    while ((a = attr.exec(m[3] || ''))) el.k.push({ n: a[1].replace(/^.*:/, ''), k: [], t: a[2] });
    top.k.push(el);
    if (!m[4] && stapel.length < 30) stapel.push(el);
  }
  return wortel;
}
function xmlNamen(el, pre, set) { el.k.forEach(function (c) { const p = pre ? pre + '/' + c.n : c.n; set.add(p); if (set.size < 300) xmlNamen(c, p, set); }); }
const SOORT_RE = [['vakantiegeld', /vakantie\s*(geld|toeslag|bijslag)|holiday\s*allowance/i], ['eindejaars', /eindejaar|13e\s*maand|year.?end/i],
  ['pensioen', /pensioen|pension/i], ['wg_lasten', /werkgevers?(lasten|deel|premie)|employer/i], ['bruto', /^(bruto\s*)?(salaris|loon|uurloon|maandloon)$|^bruto\s*(salaris|loon)|gross\s*(salary|wage)/i]];
function journaalRegels(boom) {
  const regels = [];
  (function loop(el) {
    const blad = {};
    el.k.forEach(function (c) { if (!c.k.length && c.t) blad[c.n.toLowerCase()] = c.t; });   // bladeren en attributen
    const nr = Object.keys(blad).find(function (k) { return /^(employee_?number|employeenr|personeelsnummer|empnr|employeeid)$/.test(k); });
    const getal = function (k) { return blad[k] != null && /^-?\d+([.,]\d+)?$/.test(blad[k]) ? Number(String(blad[k]).replace(',', '.')) : null; };
    const oms = Object.keys(blad).find(function (k) { return /^(description|omschrijving|wagecodedescription|looncodeomschrijving|name)$/.test(k); });
    // review wv2797 MOET 2: het teken telt (correcties verlagen); debet/credit als debet − credit. Het formaat is nog niet gemeten:
    // de som per soort wordt pas na het optellen absoluut (zie journaal()), en de signalen S4/S5 staan uit tot de peiling.
    let bedrag = null;
    if (getal('debit') != null || getal('credit') != null) bedrag = (getal('debit') || 0) - (getal('credit') || 0);
    else { const k = Object.keys(blad).find(function (x) { return /^(amount|bedrag|value|waarde)$/.test(x) && getal(x) != null; }); if (k) bedrag = getal(k); }
    if (nr && oms && bedrag != null) {
      const s = SOORT_RE.find(function (x) { return x[1].test(blad[oms]); });
      if (s) regels.push({ nr: String(blad[nr]).slice(0, 40), soort: s[0], bedrag: bedrag });
    }
    el.k.forEach(loop);
  })(boom);
  return regels;
}
async function journaal(L, bedrijf, run, jaar) {
  const r = await L.haal('/api/companies/' + bedrijf + '/runs/' + run + '/journalsemployee?' + new URLSearchParams({ year: String(jaar) }).toString());
  if (r.status !== 200 || !r.j || !idVan(r.j.taskId)) return { status: 'taak:' + r.status };
  TAKEN.add(r.j.taskId);
  for (let i = 0; i < 8; i++) {
    await slaap(PAUZE_MS * 5 * (i + 1));
    const d = await L.haal('/api/documents/' + r.j.taskId, true);
    if (d.status === 202) continue;
    if (d.status !== 200 || d.tekst == null) return { status: 'document:' + d.status + (d.groot ? ':groot' : '') };
    const boom = xmlBoom(d.tekst);
    const set = new Set(); xmlNamen(boom, '', set);
    return { status: 'ok', regels: journaalRegels(boom), namen: [...set].slice(0, 200) };
  }
  return { status: 'document:wacht' };
}
// wv3208: taak afwachten en het document als tekst ophalen (zelfde ritme als het journaal). → { status, tekst? }
async function taakDocument(L, r, B) {
  if (r.status !== 200 || !r.j || !idVan(r.j.taskId)) return { status: 'taak:' + r.status };
  TAKEN.add(r.j.taskId);
  let leeg = 0;
  for (let i = 0; i < 8; i++) {
    await slaap(PAUZE_MS * 5 * (i + 1));
    const d = await L.haal('/api/documents/' + r.j.taskId, true);
    if (d.status === 202) continue;
    // wv3229: Nmbrs gaf voor R11 een 200 met 0 bytes (application/octet-stream). Vermoedelijk nog niet klaar: blijven vragen; blijft het
    // leeg, dan 'document:leeg:<n>' → status opnieuw (volgende ronde, hooguit 5 pogingen), geen afkeuring als onleesbaar
    if (d.status === 200 && d.buf && d.buf.length === 0) { leeg++; continue; }
    if (d.status !== 200 || d.tekst == null) return { status: 'document:' + d.status + (d.groot ? ':groot' : '') };
    // wv3228: uitpakken (utf-16, base64, JSON-omhulsel, zip) en de vorm beschrijven zonder inhoud (nmbrs-betaal.js ontpak)
    const o = B.ontpak(d.buf || Buffer.from(d.tekst, 'utf8'), d.ct);
    return { status: 'ok', tekst: o.tekst, vorm: Object.assign({}, o.vorm, { vragen: i + 1, leeg: leeg }), ruw_sha: sha(d.buf || d.tekst) };
  }
  return { status: leeg ? 'document:leeg:' + leeg : 'document:wacht' };
}
// wv3232 (16-11-2026): de betaallijst van een POT-loonrun MAAKT SOCEV ZELF. Nmbrs geeft voor de POT geen SEPA-bestand (gemeten: 200 met 0 bytes;
// David: "Nmbrs levert geen SEPA voor de POT, maar een CSV"). Per run: de run output met alleen looncode 9880 Per Bank (netto naar de bank) en
// 9900 Totaal netto, de medewerkers in de run, het IBAN (bankAccount1) uit employees/bankaccounts en naam/personeelsnummer uit de eigen kopie.
// Gemeten R11: 10 × 9880, som gelijk aan Aurores lijst (10 salarissen). Ook een open (niet vergrendelde) run: die wordt elke ronde opnieuw
// gelezen tot hij vergrendeld is (zacht punt 'voorlopig'); wijzigt hij na de melding of de download, dan ziet David dat.
// Bewaard: aantallen, totaal, controlecodes; de regels (naam, IBAN, netto, personeelsnummer) in betaalregel, nooit in een log of ronde-uitvoer.
// Zonder bankrecht: status wacht_iban (aantal en totaal bekend, geen bestand). Zonder documentrecht: niets (de run output is een document).
const BETAAL_DAGEN = 45, BETAAL_PER_RONDE = 3, BETAAL_BEWAAR_DAGEN = 60, MAX_POGINGEN = 5, BETAAL_VERS_MS = 48 * 3600 * 1000;
function ibanKeuze(rekeningen, nu) {
  // bankAccount1 is de rekening waar Per Bank naartoe gaat; nieuwste createdAt wint. Geen bankAccount1 maar precies één IBAN: die.
  if (Array.isArray(rekeningen) && rekeningen.length > 50) return { iban: null, recent: false };   // review wv4889 MOET 2: afgekapte historie = niet raden
  const met = (Array.isArray(rekeningen) ? rekeningen : []).filter(function (x) { return x && typeof x.IBAN === 'string' && x.IBAN.replace(/\s+/g, '').length >= 15; })
    .map(function (x) { return { iban: x.IBAN.replace(/\s+/g, '').toUpperCase().slice(0, 34), type: String(x.bankAccountType || ''), t: Date.parse(x.createdAt) || 0 }; });
  // wv4889 (17-12-2026, gemeten): de Nmbrs-API geeft het type nu als 'standard' (niet bankAccount1); een nieuw IBAN komt als extra regel in de
  // historie naast het oude. Geen bankAccount1: dan wint de nieuwste 'standard' (zo betaalt Nmbrs' eigen betaallijst ook), met het zachte punt
  // 'kort geleden gewijzigd'. bankAccount2/3 (tweede rekeningen) blijven nooit vanzelf gekozen.
  const nieuwste = function (a, c) { return c.t - a.t; };
  const een = met.filter(function (x) { return x.type === 'bankAccount1'; }).sort(nieuwste);
  const std = met.filter(function (x) { return x.type.toLowerCase() === 'standard'; }).sort(nieuwste);
  // review wv4889 MOET 1: één standard zonder geldige datum (of twee met dezelfde) = niet raden
  const stdEenduidig = std.length > 0 && std.every(function (x) { return x.t > 0; }) && (std.length === 1 || std[0].t > std[1].t);
  const uniek = [...new Set(met.map(function (x) { return x.iban; }))];
  // review wv4889 ronde 3: een standard-regel zonder bruikbaar IBAN (leeg/te kort) kan de nieuwste zijn; zonder bankAccount1 dan niet raden
  const stdLeeg = (Array.isArray(rekeningen) ? rekeningen : []).some(function (x) { return x && String(x.bankAccountType || '').toLowerCase() === 'standard' && !(typeof x.IBAN === 'string' && x.IBAN.replace(/\s+/g, '').length >= 15); });
  if (!een.length && stdLeeg) return { iban: null, recent: false };
  // review wv4889 MOET 1: een nieuwere standard met een ander IBAN dan de bankAccount1 = tegenstrijdig, niet raden
  if (een.length && std.some(function (x) { return x.iban !== een[0].iban && !(x.t > 0 && x.t <= een[0].t); })) return { iban: null, recent: false };
  const kies1 = een.length ? een[0] : stdEenduidig ? std[0] : uniek.length === 1 ? met[0] : null;
  if (!kies1) return { iban: null, recent: false };
  const ouder = (een.length ? een : stdEenduidig ? std : met).filter(function (x) { return x.iban !== kies1.iban; });
  return { iban: kies1.iban, recent: ouder.length > 0 && kies1.t > nu - BETAAL_DAGEN * 86400000 };
}
async function betaalRonde(L, d, cid, jaar, invoer, uit) {
  betaalBewaar(d);   // review wv3208 MOET 3: bewaartermijn altijd, ook zonder documentrecht of POT-koppeling
  let B;
  try { B = require('./nmbrs-betaal.js'); } catch (e) { uit.betaal = { fout: 'nmbrs-betaal.js ontbreekt' }; return; }   // de rest van de ronde gaat door
  const ent = d.prepare('select entiteit from bedrijf_entiteit where bedrijf = ?').get(cid);
  if (!ent || ent.entiteit !== 'POT') return;
  uit.betaal = uit.betaal || { recht: invoer.doc === true, bank: invoer.bank === true, nieuw: 0, klaar: 0, afgekeurd: 0, wacht_iban: 0, opnieuw: 0 };
  if (invoer.doc !== true) return;
  const nu = Date.now(), grens = nu - BETAAL_DAGEN * 86400000;
  const kand = lid(d, "select l.id, l.data, b.status, b.pogingen, b.controle, b.gemeld, b.gedownload, b.opgehaald from loonrun l left join betaallijst b on b.run = l.id where l.bedrijf = ?", [cid])
    .map(function (r) { let c = {}; try { c = r.controle ? JSON.parse(r.controle) : {}; } catch (e) {} return { id: r.id, x: JSON.parse(r.data), b: r.status ? r : null, c: c }; })
    .filter(function (r) {
      if (!(Date.parse(r.x.createdAt) >= grens && r.x.year >= jaar - 1)) return false;
      if (!r.b) return true;                                                   // nieuw
      // nog van de oude SEPA-route (wv3208–3229): opnieuw lezen, behalve als hij al gemeld was (R11, oktober, al betaald via Aurores lijst;
      // wv3220 zette hem met de hand op gemeld) — zo'n run komt nooit als 'klaar' in de app (geen dubbele betaling)
      if (r.c.bron !== 'runoutput') return !r.b.gemeld;
      if (r.b.status === 'opnieuw') return true;
      if (r.b.status === 'blijvend') return false;
      if (r.c.definitief !== true) return true;                                // open run: elke ronde opnieuw tot hij vergrendeld is
      if (r.b.status === 'wacht_iban') return invoer.bank === true;            // rekeningnummers nu wel te lezen
      // review wv3232 MOET 1: een IBAN kan in Nmbrs wijzigen los van de loonrun; tot de download elke ronde opnieuw lezen (restrisico: < 1 dag)
      // review ronde 5 ZOU 1: ook na een download nog dagelijks (lezing ouder dan een dag), zodat opnieuw downloaden kan binnen de 48 uur
      return invoer.bank === true && (!r.b.gedownload || !(nu - Date.parse(r.b.opgehaald) < 86400000));
    })
    // review wv3232 ronde 2 MOET 3: eerst wat nog nooit (goed) gelezen is (nieuwste eerst), dan de hercontroles met de oudste lezing eerst
    .map(function (r) { r.nieuw = !r.b || r.c.bron !== 'runoutput' || r.b.status === 'opnieuw'; return r; })
    .sort(function (a, c) {
      if (a.nieuw !== c.nieuw) return a.nieuw ? -1 : 1;
      if (a.nieuw) return Date.parse(c.x.createdAt) - Date.parse(a.x.createdAt);
      return String(a.b.opgehaald || '').localeCompare(String(c.b.opgehaald || ''));
    }).slice(0, BETAAL_PER_RONDE);
  if (!kand.length) return;
  const bed = d.prepare('select periode_soort from bedrijf where id = ?').get(cid) || {};
  const mws = {};
  lid(d, 'select id, data from medewerker where bedrijf = ?', [cid]).forEach(function (m) {
    const x = JSON.parse(m.data);
    const voor = [x.firstName, x.prefix].filter(function (v) { return v != null && String(v).trim(); }).map(function (v) { return String(v).trim(); }).join(' ');
    const naam = [String(x.lastName || '').trim(), voor].filter(Boolean).join(', ');   // zoals de lijst van Nmbrs: "Achternaam, Voornaam tussenvoegsel"
    mws[m.id] = { persnr: x.employeeNumber == null ? null : String(x.employeeNumber).slice(0, 20), naam: naam.slice(0, 140) };
  });
  let ibans = null;   // null = geen bankrecht (of 403)
  if (invoer.bank === true) {
    try {
      const l = await L.alle('/api/companies/' + cid + '/employees/bankaccounts');
      if (l !== null) { ibans = {}; l.forEach(function (e) { if (e && idVan(e.employeeId)) ibans[e.employeeId] = ibanKeuze(e.bankAccounts, nu); }); }
      else uit.betaal.bank = false;
    } catch (e) { if (e.reden === 'token' || e.reden === 'grens') throw e; uit.betaal.bank_fout = String(e.status || 'netwerk'); }
  }
  for (const r of kand) {
    let doc, inRun = null;
    try {
      const q = new URLSearchParams({ year: String(r.x.year) }); q.append('wageCodes', String(B.CODE_BANK)); q.append('wageCodes', String(B.CODE_NETTO));
      doc = await taakDocument(L, await L.haal('/api/companies/' + cid + '/runs/' + r.id + '/wagecodes/xml?' + q.toString()), B);
      if (doc.status === 'ok') { const l = await L.alle('/api/companies/' + cid + '/runs/' + r.id + '/employees', { year: String(r.x.year) }); inRun = l === null ? null : l.map(function (e) { return e && e.employeeId; }).filter(idVan); }
    } catch (e) { if (e.reden === 'token' || e.reden === 'grens') throw e; doc = { status: 'netwerk' }; }
    const stamp = new Date().toISOString();
    if (doc.status !== 'ok') {
      // een bestaande lijst van deze route blijft staan (een open run die even niet te lezen is, verliest zijn lijst niet)
      if (r.b && r.c.bron === 'runoutput' && r.b.status !== 'opnieuw') { uit.betaal.fout = (uit.betaal.fout || 0) + 1; continue; }
      const code = Number((/:(\d{3})/.exec(doc.status) || [])[1]);
      const pog = (r.b && r.c.bron === 'runoutput' ? r.b.pogingen || 0 : 0) + 1;
      const blijvend = (code >= 400 && code < 500 && code !== 429) || pog >= MAX_POGINGEN;
      d.prepare("insert into betaallijst (run, bedrijf, status, pogingen, controle, gewijzigd) values (?, ?, ?, ?, ?, ?) on conflict (run) do update set status = excluded.status, " +
        'pogingen = excluded.pogingen, controle = excluded.controle, gewijzigd = excluded.gewijzigd')
        .run(r.id, cid, blijvend ? 'blijvend' : 'opnieuw', pog, JSON.stringify({ bron: 'runoutput', ophalen: doc.status, periode_soort: bed.periode_soort || null }), stamp);
      uit.betaal.opnieuw += blijvend ? 0 : 1;
      continue;
    }
    // actieplan 2B13: een onverwachte fout bij het lezen keurt deze ene lijst af (onleesbaar), niet de hele ronde
    let ro;
    try { ro = doc.tekst == null ? { ok: false, fout: 'niet uit te pakken' } : B.leesRunOutput(doc.tekst); } catch (e) { ro = { ok: false, fout: 'lezen mislukt' }; }
    const sam = B.regelsUitRun(ro, { medewerkers: mws, ibans: ibans });
    const c = B.controleRun(ro, sam, { in_run: inRun, definitief: r.x.locked === true, met_iban: ibans !== null });
    const status = c.hard.length ? 'afgekeurd' : ibans === null ? 'wacht_iban' : 'klaar';
    // gewijzigd = andere medewerkers of bedragen dan bij de vorige lezing, of een ander IBAN (alleen als beide lezingen IBAN's hadden)
    const rsha = sha(JSON.stringify(sam.regels.map(function (x) { return [x.mw, x.iban || '', x.centen]; })));
    const bsha = sha(JSON.stringify(sam.regels.map(function (x) { return [x.mw, x.centen]; })));
    // review wv3232 ronde 3 MOET 2: de vorige stand (controle, gemeld, gedownload) opnieuw lezen BINNEN de schrijftransactie, zodat een
    // download tijdens het ophalen meetelt
    d.exec('begin immediate');
    try {
      const nu0 = d.prepare('select controle, gemeld, gedownload from betaallijst where run = ?').get(r.id) || null;
      let c0 = {}; try { c0 = nu0 && nu0.controle ? JSON.parse(nu0.controle) : {}; } catch (e) {}
      const oud = nu0 && c0.bron === 'runoutput' && c0.bedrag_sha ? c0 : null;
      const gewijzigd = !!(oud && (oud.bedrag_sha !== bsha || (!oud.alleen_iban && ibans !== null && oud.regels_sha !== rsha)));
      // review wv3232 MOET 3: blijft staan tot David een bestand downloadt met de zachte punten bewust aangevinkt (kindBetaalbestand wist het)
      const wijzigingOpen = !!((gewijzigd && nu0.gedownload) || (oud && oud.wijziging_open));
      const zacht = c.zacht.concat(wijzigingOpen ? ['gewijzigd_na_download'] : []);
      const cj = { bron: 'runoutput', hard: c.hard, zacht: zacht, periode_soort: bed.periode_soort || null, netto_centen: c.netto_centen, rapporten: ro.rapporten || 0,
        definitief: r.x.locked === true, regels_sha: rsha, bedrag_sha: bsha, alleen_iban: ibans === null, wijziging_open: wijzigingOpen || undefined,
        gewijzigd: gewijzigd || !!(oud && oud.gewijzigd === true && !nu0.gemeld) || undefined, vorm: ro.ok ? undefined : Object.assign({}, doc.vorm || {}, { lees: String(ro.fout || '').slice(0, 60) }) };
      d.prepare('delete from betaalregel where run = ?').run(r.id);
      const zet = d.prepare('insert into betaalregel (run, volg, e2e, naam, iban, centen, oms) values (?, ?, ?, ?, ?, ?, ?)');
      sam.regels.slice(0, B.MAX_REGELS).forEach(function (x, i) { zet.run(r.id, i + 1, x.persnr, x.naam || '', x.iban || '', x.centen, x.mw); });
      // wv3917 (2C15): afgekeurde regels (negatief bedrag) met een negatief volgnummer: alleen om ze in de app als punt te tonen, nooit in een bestand
      (sam.afgekeurd || []).slice(0, B.MAX_REGELS).forEach(function (x, i) { zet.run(r.id, -(i + 1), x.persnr, x.naam || '', x.iban || '', x.centen, x.mw); });
      d.prepare("insert into betaallijst (run, bedrijf, status, pogingen, opgehaald, formaat, aantal, totaal_centen, medewerkers_run, controle, dbtr_iban, sha, gewijzigd) values (?, ?, ?, 0, ?, 'runoutput', ?, ?, ?, ?, null, ?, ?) " +
        'on conflict (run) do update set status = excluded.status, pogingen = 0, opgehaald = excluded.opgehaald, formaat = excluded.formaat, aantal = excluded.aantal, ' +
        'totaal_centen = excluded.totaal_centen, medewerkers_run = excluded.medewerkers_run, controle = excluded.controle, dbtr_iban = null, sha = excluded.sha, gewijzigd = excluded.gewijzigd' +
        (gewijzigd ? ', gemeld = null, gedownload = null' : ''))
        .run(r.id, cid, status, stamp, c.aantal, c.totaal_centen, inRun ? inRun.length : null, JSON.stringify(cj), rsha, stamp);
      d.exec('commit');
    } catch (e) { d.exec('rollback'); throw e; }
    uit.betaal.nieuw++; uit.betaal[status]++;
    if (!ro.ok) (uit.betaal.vorm = uit.betaal.vorm || []).push(Object.assign({ nummer: Number(r.x.number) || null }, doc.vorm || {}));   // alleen de vorm, nooit inhoud
  }
}
// wv3662 (David 21-11-2026, app-knop): Davids EIGEN looncomponenten als DGA, om te beginnen de vergoeding voor thuisladen. Alleen het bedrijf
// met entiteit HOLD, alleen als dat in deze ronde precies één medewerker heeft en dat dezelfde is als in de eigen kopie; dan de run output
// zonder looncodefilter (alle codes van die ene persoon). Alleen de reports met precies dat employeeId worden bewaard; de rest valt weg.
// Geen IBAN, geen andere medewerkers. Nieuwste ongelezen runs eerst, open (niet vergrendelde) runs elke ronde opnieuw tot ze vast staan.
const DGA_PER_RONDE = 8;
async function dgaRonde(L, d, cid, jaar, invoer, uit, werknemers) {
  const ent = d.prepare('select entiteit from bedrijf_entiteit where bedrijf = ?').get(cid);
  if (!ent || ent.entiteit !== 'HOLD') return;
  uit.dga = { recht: invoer.doc === true, gelezen: 0, afgekeurd: 0, opnieuw: 0 };
  if (invoer.doc !== true) return;
  const ids = (Array.isArray(werknemers) ? werknemers : []).map(function (e) { return idVan(e && e.employeeId); });
  const eigen = lid(d, 'select id from medewerker where bedrijf = ?', [cid]).map(function (m) { return m.id; });
  if (ids.length !== 1 || !ids[0] || eigen.length !== 1 || eigen[0] !== ids[0]) { uit.dga.fout = 'niet precies één medewerker'; return; }
  const dga = ids[0];
  const kand = lid(d, 'select l.id, l.data, g.status, g.pogingen, g.definitief from loonrun l left join dga_run g on g.run = l.id where l.bedrijf = ?', [cid])
    .map(function (r) { return { id: r.id, x: JSON.parse(r.data), g: r.status ? r : null }; })
    // review wv3662 MOET 1: ook een afgekeurde run opnieuw zolang hij open is (Nmbrs kan hem nog herstellen)
    .filter(function (r) { return r.x.year >= jaar - 1 && (!r.g || r.g.status === 'opnieuw' || ((r.g.status === 'ok' || r.g.status === 'afgekeurd') && r.g.definitief !== 1)); })
    .sort(function (a, c) { const na = !a.g || a.g.status !== 'ok', nc = !c.g || c.g.status !== 'ok'; if (na !== nc) return na ? -1 : 1; return (c.x.year * 100 + (c.x.number || 0)) - (a.x.year * 100 + (a.x.number || 0)); })
    .slice(0, DGA_PER_RONDE);
  if (!kand.length) return;
  const B = require('./nmbrs-betaal.js');
  for (const r of kand) {
    let doc;
    try {
      DGA_BEDRIJF = cid;
      const t = await L.haal('/api/companies/' + cid + '/runs/' + r.id + '/wagecodes/xml?' + new URLSearchParams({ year: String(r.x.year) }).toString());
      DGA_BEDRIJF = null;
      doc = await taakDocument(L, t, B);
    } catch (e) { DGA_BEDRIJF = null; if (e.reden === 'token' || e.reden === 'grens') throw e; doc = { status: 'netwerk' }; }
    const stamp = new Date().toISOString();
    if (doc.status !== 'ok') {
      if (r.g && r.g.status === 'ok') { uit.dga.fout = (uit.dga.fout || 0) + 1; continue; }   // een open run houdt zijn vorige lezing
      const code = Number((/:(\d{3})/.exec(doc.status) || [])[1]);
      const pog = (r.g ? r.g.pogingen || 0 : 0) + 1;
      const blijvend = (code >= 400 && code < 500 && code !== 429) || pog >= MAX_POGINGEN;
      d.prepare("insert into dga_run (run, bedrijf, status, pogingen, fout) values (?, ?, ?, ?, ?) on conflict (run) do update set status = excluded.status, pogingen = excluded.pogingen, fout = excluded.fout")
        .run(r.id, cid, blijvend ? 'blijvend' : 'opnieuw', pog, String(doc.status).slice(0, 40));
      uit.dga.opnieuw += blijvend ? 0 : 1;
      continue;
    }
    let ro;
    try { ro = doc.tekst == null ? { ok: false, fout: 'niet uit te pakken' } : B.leesRunRegels(doc.tekst); } catch (e) { ro = { ok: false, fout: 'lezen mislukt' }; }
    // gemeten 21-11-2026: de run output van de Holding bevat naast de DGA nog één persoon die /employees niet noemt. Die reports gaan
    // hier weg (alleen in het geheugen van dit kind gezien, nooit bewaard of geteld per persoon); alleen het aantal runs waarin dat speelde.
    const eigen = ro.ok ? ro.reports.filter(function (x) { return x.id === dga; }) : [];
    if (ro.ok && eigen.length < ro.reports.length) uit.dga.met_ander = (uit.dga.met_ander || 0) + 1;
    const fout = !ro.ok ? String(ro.fout || 'onleesbaar') : ro.onleesbaar ? 'onleesbaar' : ro.dubbel ? 'dubbel' : !eigen.length ? 'geen eigen report' : null;
    d.exec('begin immediate');
    try {
      if (fout) {
        // niets van deze run bewaren (ook geen oude regels: die kunnen niet meer kloppen); de vorm zonder inhoud in fout
        d.prepare('delete from dga_regel where run = ?').run(r.id);
        d.prepare("insert into dga_run (run, bedrijf, status, pogingen, opgehaald, definitief, aantal, fout) values (?, ?, 'afgekeurd', 0, ?, ?, 0, ?) on conflict (run) do update set " +
          'status = excluded.status, pogingen = 0, opgehaald = excluded.opgehaald, definitief = excluded.definitief, aantal = 0, fout = excluded.fout').run(r.id, cid, stamp, r.x.locked === true ? 1 : 0, fout.slice(0, 40));
      } else {
        d.prepare('delete from dga_regel where run = ?').run(r.id);
        const zet = d.prepare('insert into dga_regel (run, jaar, periode, code, oms, centen) values (?, ?, ?, ?, ?, ?) on conflict (run, jaar, periode, code) do update set centen = dga_regel.centen + excluded.centen');
        let n = 0;
        eigen.forEach(function (x) { x.regels.forEach(function (g) { zet.run(r.id, x.jaar, x.periode, g.code, g.oms, g.centen); n++; }); });
        d.prepare("insert into dga_run (run, bedrijf, status, pogingen, opgehaald, definitief, aantal, fout) values (?, ?, 'ok', 0, ?, ?, ?, null) on conflict (run) do update set " +
          'status = excluded.status, pogingen = 0, opgehaald = excluded.opgehaald, definitief = excluded.definitief, aantal = excluded.aantal, fout = null').run(r.id, cid, stamp, r.x.locked === true ? 1 : 0, n);
      }
      d.exec('commit');
    } catch (e) { d.exec('rollback'); throw e; }
    if (fout) uit.dga.afgekeurd++; else uit.dga.gelezen++;
  }
}
// wv3662: laadvergoeding (Nmbrs, looncode 5122 van de Holding) per maand naast de laadschatting uit Tibber (nmbrs-laad.js). Lokaal: Tibber
// alleen lezen (pad van de pod, naam tibber.sqlite). → { maanden, vergoed, vergelijk, blok, signaal_nieuw, venster }; geen andere looncodes.
function kindLaad(invoer, dir) {
  const LA = require('./nmbrs-laad.js');
  const tp = String(invoer.tibber || '');
  if (!path.isAbsolute(tp) || path.basename(tp) !== 'tibber.sqlite' || !fs.existsSync(tp)) return { ok: false, fout: 'tibber.sqlite niet gevonden' };
  const nuMaand = /^\d{4}-\d{2}$/.test(String(invoer.nu_maand || '')) ? invoer.nu_maand : new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 7);
  const { DatabaseSync } = require('node:sqlite');
  let t = null, rijen;
  try {
    t = new DatabaseSync(tp, { readOnly: true }); t.exec('pragma busy_timeout = 3000');
    // review wv3662 MOET 2: één woning (die met het jongste verbruik; gemeten 21-11: er is er één), nooit woningen door elkaar
    const h = t.prepare('select home_id from verbruik where kwh is not null order by van desc limit 1').get();
    rijen = h ? t.prepare('select van, kwh, kosten from verbruik where home_id = ? and kwh is not null order by van').all(h.home_id) : [];
  }
  finally { try { if (t) t.close(); } catch (e) {} }
  const maanden = LA.schatting(rijen);
  const d = db(dir);
  try {
    const vergoed = {};
    lid(d, "select r.jaar, r.periode, sum(r.centen) as c from dga_regel r join dga_run g on g.run = r.run and g.status = 'ok' join bedrijf_entiteit e on e.bedrijf = g.bedrijf and e.entiteit = 'HOLD' " +
      "join bedrijf b on b.id = g.bedrijf and b.periode_soort = 'month' where r.code = ? group by r.jaar, r.periode", [LA.LAAD_CODE])
      .forEach(function (x) { if (x.periode >= 1 && x.periode <= 12) vergoed[x.jaar + '-' + String(x.periode).padStart(2, '0')] = Number(x.c); });
    const v = LA.vergelijk(maanden, vergoed, nuMaand);
    const venster = v.compleet ? v.venster[0] + '..' + v.venster[2] : null;
    let nieuw = false;
    if (v.signaal && venster) {
      d.prepare('insert or ignore into laad_signaal (venster, eerst) values (?, ?)').run(venster, new Date().toISOString());
      nieuw = !d.prepare('select gemeld from laad_signaal where venster = ?').get(venster).gemeld;
    }
    return { ok: true, maanden: maanden, vergoed: vergoed, vergelijk: v, venster: venster, signaal_nieuw: nieuw,
      blok: LA.blok({ maanden: maanden, vergoed: vergoed, vergelijk: v, nuMaand: nuMaand, tijd: String(invoer.tijd || new Date().toISOString()) }) };
  } finally { d.close(); }
}
function kindLaadGemeld(invoer, dir) {
  if (!/^\d{4}-\d{2}\.\.\d{4}-\d{2}$/.test(String(invoer.venster || ''))) return { ok: false, fout: 'venster ontbreekt' };
  const d = db(dir);
  try { const r = d.prepare('update laad_signaal set gemeld = ? where venster = ? and gemeld is null').run(new Date().toISOString(), invoer.venster); return { ok: true, gemeld: r.changes }; }
  finally { d.close(); }
}
// regels niet langer bewaren dan nodig (de lijst zelf blijft, zonder namen en rekeningnummers)
function betaalBewaar(d) {
  d.prepare("delete from betaalregel where run in (select run from betaallijst where coalesce(opgehaald, gewijzigd) < ?)").run(new Date(Date.now() - BETAAL_BEWAAR_DAGEN * 86400000).toISOString());
}
function periodeVan(j) {
  const x = Array.isArray(j && j.data) ? j.data[0] : (j && j.data) || j;
  if (!x || typeof x !== 'object') return {};
  const p = x.period || {};
  const soort = ['month', '1-week', '4-weeks'].indexOf(x.periodType) >= 0 ? x.periodType : null;
  return { soort: soort, jaar: Number.isInteger(p.year) ? p.year : null, periode: Number.isInteger(p.period) ? p.period : null };
}
async function kindLees(invoer, dir, peil) {
  const token = invoer.access, sub = invoer.sub;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new NmbrsFout('token', 'geen access token');
  if (typeof sub !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(sub)) throw new NmbrsFout('sleutel', 'geen subscription key');
  const L = nieuweLezer(token, sub, peil), nu = new Date().toISOString(), jaar = new Date().getFullYear();
  const uit = { ok: true, bedrijven: 0, medewerkers: 0, loonruns: 0, journalen: 0, regels: 0, uren: 0,
    tabellen: { gelijst: 0, verwezen: 0, zonder_versie: 0, geen_geldige: 0, zonder_inhoud: 0, opgeslagen: 0 } };   // wv2798: telling, geen inhoud
  const extra = {};
  if (peil) {
    const ui = await L.alle('/api/user/info');
    extra.gebruiker = ui === null ? 'geen recht' : { profielen: ui.length };   // naam en e-mail van de inlogger: niet
    const deb = await L.alle('/api/debtors');
    extra.debiteuren = deb === null ? 'geen recht' : deb.slice(0, 50).map(function (x) { return kies(x, V.debiteur); });
  }
  let bedrijven = await L.alle('/api/companies');
  if (bedrijven === null) {   // terugval: via de debiteuren
    bedrijven = [];
    for (const db0 of ((await L.alle('/api/debtors')) || []).slice(0, 20)) {
      const did = idVan(db0 && db0.debtorId); if (!did) continue;
      bedrijven.push.apply(bedrijven, (await L.alle('/api/debtors/' + did + '/companies')) || []);
    }
  }
  const d = db(dir);
  for (const b of bedrijven.slice(0, MAX_BEDRIJVEN)) {
    const cid = idVan(b && b.companyId); if (!cid) continue;
    uit.bedrijven++;
    const per = await L.haal('/api/companies/' + cid + '/period');
    const pv = per.status === 200 ? periodeVan(per.j) : {};
    const lijsten = {};
    lijsten.employees = await L.alle('/api/companies/' + cid + '/employees');
    for (const h of HIST) lijsten[h[0]] = await L.alle('/api/companies/' + cid + '/employees/' + h[0]);
    const vGroepen = ((await L.alle('/api/companies/' + cid + '/leaveGroups')) || []).slice(0, 20).map(function (x) { return kies(x, V.verlofgroep); }).filter(function (x) { return idVan(x.leaveGroupId); });   // wv5027
    // salaristabellen (schaal en trede; geen persoonsgegevens): per tabel de laatste geldige versie
    // wv2798: de lijst per bedrijf gaf 9-11-2026 alleen 'DGA loon'; de CAO-tabel waar de salarissen naar verwijzen (salaryTable.tableId)
    // ontbrak, waardoor S1 nooit rekende. Daarom ook de tabellen ophalen waar de salarissen van dit bedrijf naar verwijzen.
    const tabellen = [], tMeta = {}, tIds = [];
    ((await L.alle('/api/companies/' + cid + '/salarytables')) || []).forEach(function (t) {
      const tid = idVan(t && t.salaryTableId); if (!tid || tMeta[tid]) return;
      tMeta[tid] = kies(t, V.tabel); tIds.push(tid); uit.tabellen.gelijst++;
    });
    (lijsten.salaries || []).forEach(function (e) {
      (Array.isArray(e && e.salaries) ? e.salaries : []).forEach(function (x) {
        const st = x && x.salaryTable, tid = idVan(st && st.tableId); if (!tid || tMeta[tid]) return;
        tMeta[tid] = { salaryTableId: tid, tableCode: st.tableCode, tableName: st.tableName }; tIds.push(tid); uit.tabellen.verwezen++;
      });
    });
    for (const tid of tIds.slice(0, 15)) {
      const versies = ((await L.alle('/api/salarytable/' + tid)) || []).map(function (x) { return kies(x, V.versie); }).filter(function (x) { return idVan(x.versionId); });
      if (!versies.length) { uit.tabellen.zonder_versie++; continue; }
      const nuJm = jaar * 100 + new Date().getMonth() + 1;
      const geldig = versies.filter(function (x) { return (x.year || 0) * 100 + (x.month || 0) <= nuJm; }).sort(function (a, c) { return (c.year * 100 + c.month) - (a.year * 100 + a.month) || (c.version || 0) - (a.version || 0); })[0];
      if (!geldig) { uit.tabellen.geen_geldige++; continue; }
      const inhoud = (await L.alle('/api/companies/' + cid + '/salarytable/' + geldig.versionId + '/content')) || [];
      if (!inhoud.length) uit.tabellen.zonder_inhoud++;
      tabellen.push({ tabel: tid, versie: geldig.versionId, data: Object.assign({}, tMeta[tid], { versie: geldig }), inhoud: inhoud });
    }
    // loonruns van dit en vorig jaar
    const runs = [];
    for (const y of [jaar - 1, jaar]) { const l = await L.alle('/api/companies/' + cid + '/runs', { year: String(y) }); if (l) runs.push.apply(runs, l); }
    // schrijven: actuele stand per bedrijf vervangen, loonruns aanvullen
    d.exec('begin');
    try {
      d.prepare('insert into bedrijf (id, debiteur, data, periode_soort, periode_jaar, periode, gezien) values (?, ?, ?, ?, ?, ?, ?) on conflict (id) do update set debiteur = excluded.debiteur, ' +
        'data = excluded.data, periode_soort = excluded.periode_soort, periode_jaar = excluded.periode_jaar, periode = excluded.periode, gezien = excluded.gezien')
        .run(cid, idVan(b.debtorId), JSON.stringify(Object.assign(kies(b, V.bedrijf), vGroepen.length ? { verlofgroepen: vGroepen } : {})), pv.soort || null, pv.jaar || null, pv.periode || null, nu);
      if (lijsten.employees) {
        d.prepare('delete from medewerker where bedrijf = ?').run(cid);
        const zet = d.prepare('insert or replace into medewerker (id, bedrijf, data, gezien) values (?, ?, ?, ?)');
        lijsten.employees.forEach(function (e) {
          const mw = idVan(e && e.employeeId); if (!mw) return;
          zet.run(mw, cid, JSON.stringify(kies(e.employeeBasicInfo || e, V.medewerker)), nu); uit.medewerkers++;
        });
      }
      for (const h of HIST) {
        if (!lijsten[h[0]]) continue;   // 403: oude stand laten staan
        d.prepare('delete from historie where bedrijf = ? and soort = ?').run(cid, h[2]);
        const zet = d.prepare('insert or replace into historie (soort, medewerker, bedrijf, sub, data) values (?, ?, ?, ?, ?)');
        historieRijen(lijsten[h[0]], h[1], V[h[0]], h[3]).forEach(function (r) { zet.run(h[2], r[0], cid, r[1], JSON.stringify(r[2])); });
      }
      tabellen.forEach(function (t) {
        if (t.inhoud.length) uit.tabellen.opgeslagen++;
        d.prepare('insert or replace into salaristabel (bedrijf, tabel, versie, data) values (?, ?, ?, ?)').run(cid, t.tabel, t.versie, JSON.stringify(t.data));
        d.prepare('delete from salaristrede where versie = ?').run(t.versie);
        const zet = d.prepare('insert or replace into salaristrede (versie, schaal, trede, data) values (?, ?, ?, ?)');
        t.inhoud.slice(0, 500).forEach(function (s) {
          const sc = kies(s, V.schaal);
          if (!sc.scaleCode) return;
          (Array.isArray(s.steps) ? s.steps : []).slice(0, 100).forEach(function (st) { const x = kies(st, V.stap); if (x.stepCode != null) zet.run(t.versie, String(sc.scaleCode), String(x.stepCode), JSON.stringify(Object.assign({ scaleDescription: sc.scaleDescription }, x))); });
        });
      });
      const zetRun = d.prepare('insert into loonrun (id, bedrijf, data) values (?, ?, ?) on conflict (id) do update set data = excluded.data');
      const nuS = new Date().toISOString();
      const zetStaat = d.prepare('insert into runstaat (run, bedrijf, eerst, locked_sinds, zichtbaar_sinds, documenten_sinds) values (?, ?, ?, ?, ?, ?) on conflict (run) do update set ' +
        'locked_sinds = coalesce(runstaat.locked_sinds, excluded.locked_sinds), zichtbaar_sinds = coalesce(runstaat.zichtbaar_sinds, excluded.zichtbaar_sinds), ' +
        'documenten_sinds = coalesce(runstaat.documenten_sinds, excluded.documenten_sinds)');
      runs.forEach(function (r) {
        const rid = idVan(r && r.payrollRunId);
        if (!rid) return;
        zetRun.run(rid, cid, JSON.stringify(kies(r, V.run))); uit.loonruns++;
        zetStaat.run(rid, cid, nuS, r.locked === true ? nuS : null, r.visibleEmployeeLogin === true ? nuS : null, r.visibleDocumentViewer === true ? nuS : null);   // wv3228
      });
      d.exec('commit');
    } catch (e) { d.exec('rollback'); throw e; }
    // journalen van nieuwe loonruns (laatste 13 maanden, nieuwste eerst, hooguit MAX_JOURNALEN per ronde)
    const nrNaarId = {};
    lid(d, 'select id, data from medewerker where bedrijf = ?', [cid]).forEach(function (m) { const x = JSON.parse(m.data); if (x.employeeNumber != null) nrNaarId[String(x.employeeNumber)] = m.id; });
    // review wv2797 MOET 5: herstelbare fouten (429, 5xx, wachten, netwerk) opnieuw, hooguit 5 keer; blijvend alleen bij een andere 4xx
    const open = lid(d, "select id, data from loonrun where bedrijf = ? and (journaal is null or journaal like 'opnieuw:%' or journaal like 'taak:%' or journaal like 'document:%')", [cid]).map(function (r) { return { id: r.id, x: JSON.parse(r.data) }; })
      .filter(function (r) { return r.x.year >= jaar - 1; }).sort(function (a, c) { return (c.x.year * 100 + (c.x.periodEnd || 0)) - (a.x.year * 100 + (a.x.periodEnd || 0)); }).slice(0, MAX_JOURNALEN);
    for (const r of open) {
      let j;
      try { j = await journaal(L, cid, r.id, r.x.year); }
      catch (e) { if (e.reden === 'token' || e.reden === 'grens') throw e; j = { status: 'netwerk' }; }
      const vorig = /^opnieuw:.*:(\d+)$/.exec(d.prepare('select journaal from loonrun where id = ?').get(r.id).journaal || '');
      const poging = vorig ? Number(vorig[1]) + 1 : 1;
      const code = Number((/:(\d{3})/.exec(j.status) || [])[1]);
      const status = j.status === 'ok' ? 'ok:' : (code >= 400 && code < 500 && code !== 429) || poging >= 5 ? 'blijvend:' + j.status : 'opnieuw:' + j.status + ':' + poging;
      if (peil && j.namen) extra.journaal_elementen = j.namen;
      d.exec('begin');
      try {
        const som = {};
        (j.regels || []).forEach(function (g) { const mw = nrNaarId[g.nr]; if (!mw) return; const k = mw + '|' + g.soort; som[k] = (som[k] || 0) + g.bedrag; });
        d.prepare('delete from loonrun_regel where run = ?').run(r.id);
        const zet = d.prepare('insert into loonrun_regel (run, medewerker, soort, bedrag) values (?, ?, ?, ?)');
        Object.keys(som).forEach(function (k) { const [mw, s] = k.split('|'); zet.run(r.id, mw, s, Math.round(Math.abs(som[k]) * 100) / 100); uit.regels++; });
        d.prepare('update loonrun set journaal = ?, journaal_tijd = ? where id = ?').run(status + (j.status === 'ok' ? Object.keys(som).length : ''), nu, r.id);
        d.exec('commit');
      } catch (e) { d.exec('rollback'); throw e; }
      if (j.status !== 'ok') continue;
      uit.journalen++;
      // uurloners: betaalde uren van die periode (vaste + variabele urencomponenten; onbetaald telt niet)
      for (const m of lid(d, "select distinct medewerker from historie where soort = 'salaris' and bedrijf = ? and json_extract(data, '$.type') in ('grossHourlyWage', 'netHourlyWageExclWageComp', 'netHourlyWageInclWageComp')", [cid])) {
        // review wv2797 MOET 4: alleen een urentotaal als beide lijsten (vast én variabel) beschikbaar waren; anders geen S4 voor die persoon
        let totaal = 0, beide = 0;
        const per = r.x.periodStart || r.x.periodEnd || 1;
        for (const soort of ['fixedhours', 'variablehours']) {
          const l = await L.alle('/api/employees/' + m.medewerker + '/' + soort, { year: String(r.x.year), period: String(per) });
          if (l === null) continue;
          beide++;
          l.forEach(function (x) { const u = kies(x, V.uren); if (!/onbetaald|unpaid/i.test(String(u.hourCodeDescription || ''))) totaal += Number(u.hours) || 0; });
        }
        if (beide === 2) { d.prepare('insert or replace into uren (medewerker, jaar, periode, uren, gezien) values (?, ?, ?, ?, ?)').run(m.medewerker, r.x.year, per, totaal, nu); uit.uren++; }
        else d.prepare('delete from uren where medewerker = ? and jaar = ? and periode = ?').run(m.medewerker, r.x.year, per);
      }
    }
    await betaalRonde(L, d, cid, jaar, invoer, uit);   // wv3208
    await dgaRonde(L, d, cid, jaar, invoer, uit, lijsten.employees);   // wv3662
  }
  uit.vragen = L.vragen;
  uit.eindpunten = L.eindpunten;
  d.prepare('insert into ronde (begin, eind, ok, uitkomst) values (?, ?, ?, ?)').run(nu, new Date().toISOString(), 1, JSON.stringify(uit));
  d.prepare('delete from ronde where volg < (select max(volg) - 400 from ronde)').run();
  if (peil) {
    extra.bedrijven = lid(d, 'select id, data, periode_soort from bedrijf order by id').map(function (x) { const j = JSON.parse(x.data); return { id: x.id, nummer: j.number, naam: j.name, periode: x.periode_soort, entiteit: (d.prepare('select entiteit from bedrijf_entiteit where bedrijf = ?').get(x.id) || {}).entiteit || null }; });
    extra.veldnamen = {}; Object.keys(L.velden).forEach(function (k) { extra.veldnamen[k] = [...L.velden[k]].sort().slice(0, 120); });
  }
  d.close();
  return Object.assign(uit, extra);
}

// ── signalen (lokaal, geen netwerk, geen taalmodel) ──────────────────────────────────────────────────────────────────
const DAG = 86400000;
function datum(s) { const t = Date.parse(s); return isNaN(t) ? null : t; }
function dmj(t) { const d = new Date(t); return d.getUTCDate() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCFullYear(); }
function geldig(rijen, op) {   // laatste record met startDate ≤ op
  return rijen.filter(function (r) { const s = datum(r.startDate); return s != null && s <= op; })
    .sort(function (a, b) { return datum(b.startDate) - datum(a.startDate) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')); })[0] || null;
}
function periodeStart(soort, jaar, p) {
  if (soort === '4-weeks') return Date.UTC(jaar, 0, 1) + (p - 1) * 28 * DAG;
  if (soort === '1-week') return Date.UTC(jaar, 0, 1) + (p - 1) * 7 * DAG;
  return Date.UTC(jaar, p - 1, 1);
}
function periodeEind(soort, jaar, p) {
  if (soort === '4-weeks' || soort === '1-week') return periodeStart(soort, jaar, p) + (soort === '1-week' ? 7 : 28) * DAG - 1;
  return Date.UTC(jaar, p, 1) - 1;
}
const NAAR_PERIODE = { month: 1, '4-weeks': 12 / 13, '1-week': 12 / 52 };
function naamVan(m) { return [m.firstName, m.prefix, m.lastName].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() || ('medewerker ' + (m.employeeNumber || '?')); }
function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function laad(d) {
  const bedrijven = {}, mw = {};
  lid(d, 'select b.id, b.data, b.periode_soort, e.entiteit from bedrijf b left join bedrijf_entiteit e on e.bedrijf = b.id').forEach(function (b) { const bd = JSON.parse(b.data); bedrijven[b.id] = { naam: bd.name, soort: b.periode_soort || 'month', entiteit: b.entiteit || null, verlofgroepen: bd.verlofgroepen || [] }; });
  lid(d, 'select id, bedrijf, data from medewerker').forEach(function (m) { mw[m.id] = { id: m.id, bedrijf: m.bedrijf, info: JSON.parse(m.data), h: {} }; });
  lid(d, 'select soort, medewerker, data from historie').forEach(function (h) { const m = mw[h.medewerker]; if (m) (m.h[h.soort] || (m.h[h.soort] = [])).push(JSON.parse(h.data)); });
  return { bedrijven: bedrijven, mw: mw };
}
function inDienst(m, op) {
  const e = m.h.dienstverband || [];
  return e.some(function (x) { const s = datum(x.startDate), t = datum(x.endDate); return s != null && s <= op && (t == null || t >= op); });
}
// review wv2797 MOET 3: de versie die geldig is op de controledatum (jaar/maand ≤ op, nieuwste eerst), niet zomaar de eerste
function trede(d, bedrijf, sal, op) {
  if (!sal.tabel || !sal.schaal || !sal.trede || sal.schaal.scaleCode == null || sal.trede.stepCode == null) return null;
  const opJm = new Date(op).getUTCFullYear() * 100 + new Date(op).getUTCMonth() + 1;
  const v = d.prepare('select versie, data from salaristabel where bedrijf = ? and tabel = ?').all(bedrijf, String(sal.tabel.tableId || ''))
    .map(function (x) { const j = JSON.parse(x.data).versie || {}; return { versie: x.versie, jm: (Number(j.year) || 0) * 100 + (Number(j.month) || 0), nr: Number(j.version) || 0 }; })
    .filter(function (x) { return x.jm > 0 && x.jm <= opJm; }).sort(function (a, b) { return b.jm - a.jm || b.nr - a.nr; })[0];
  if (!v) return null;
  const r = d.prepare('select data from salaristrede where versie = ? and schaal = ? and trede = ?').get(v.versie, String(sal.schaal.scaleCode), String(sal.trede.stepCode));
  return r ? JSON.parse(r.data) : null;
}
// wv2817: Nmbrs geeft voor de CAO-tabellen (Huisartsenzorg 721, Huisartsen in loondienst 2520) een lege versielijst (/api/salarytable/{id},
// gemeten 10-11-2026: 7 van 8 tabellen, alleen de eigen tabel 'DGA loon' heeft versies), dus S1 rekende nooit. Terugval: de lookup van de
// contractgenerator in de vault (10_Zakelijk/_Gedeeld/CAO_Huisartsenzorg/salaristabellen.md; maandbedrag voltijd 38 uur, sleutel
// 'schaal-trede'), alleen voor tabel 721 en maandsalaris. Eén onleesbaar blok → geen terugval (anders rekent S1 stil op een oudere tabel).
const CAO_HUISARTSENZORG = 721;
function caoBlokken(tekst) {
  if (typeof tekst !== 'string' || !tekst || tekst.length > 1000000) return [];
  const uit = [], re = /Machineleesbare lookup \(geldig vanaf (\d{4})-(\d{2})-(\d{2})\)[^\n]*\n(?:(?!```|##)[^\n]*\n)*?```json\s*([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(tekst))) {
    let b;
    try { b = JSON.parse(m[4]); } catch (e) { return []; }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return [];
    uit.push({ vanaf: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), bedragen: b });
  }
  // review wv2817 MOET 1: elke lookupkop moet een volledig blok opleveren (ook een ontbrekende sluitfence = onleesbaar)
  if ((tekst.match(/Machineleesbare lookup \(geldig vanaf/g) || []).length !== uit.length) return [];
  return uit.sort(function (a, c) { return c.vanaf - a.vanaf; });
}
function caoBedrag(cao, sal, op) {
  if (!cao.length || !sal.tabel || Number(sal.tabel.tableCode) !== CAO_HUISARTSENZORG || !sal.schaal || !sal.trede || sal.schaal.scaleCode == null || sal.trede.stepCode == null) return NaN;
  const blok = cao.find(function (x) { return x.vanaf <= op; });
  const v = blok ? blok.bedragen[String(sal.schaal.scaleCode).trim() + '-' + String(sal.trede.stepCode).trim()] : undefined;
  return typeof v === 'number' && v > 0 ? v : NaN;
}
// → [{ sleutel, soort, entiteit, naam, datum, tekst }]; nooit een bedrag in de tekst (die gaat naar de wachter en de app)
function signalenBereken(d, invoer, nu) {
  const { bedrijven, mw } = laad(d), uit = [];
  const cao = caoBlokken(invoer && invoer.cao_tekst);   // wv2817
  const vandaag = nu || Date.now();
  const zet = function (s) { uit.push(s); };
  Object.values(mw).forEach(function (m) {
    if (!inDienst(m, vandaag)) return;
    const b = bedrijven[m.bedrijf] || {}, naam = naamVan(m.info), ent = b.entiteit;
    const sal = geldig(m.h.salaris || [], vandaag), rst = geldig(m.h.rooster || [], vandaag), con = geldig(m.h.contract || [], vandaag);
    const pt = rst && Number(rst.parttimePercentage) > 0 ? Number(rst.parttimePercentage) / 100 : null;
    // S1: salaris lager dan schaal/trede (Nmbrs-salaristabel; wv2817: anders de CAO-tabel uit de vault, zie caoBedrag)
    if (sal && Number(sal.value) > 0) {   // wv2798: bedrag 0 = geen eigen bedrag in Nmbrs (3 van 156 regels), niet 'onder de schaal'
      const t = trede(d, m.bedrijf, sal, vandaag), soort = b.soort || 'month';
      let tab = NaN, bron = 'de salaristabel';
      if (t) tab = Number(sal.type === 'grossHourlyWage' ? t.amountHour : soort === '4-weeks' ? t.amountFourWeeks : soort === '1-week' ? t.amountWeek : t.amountMonth);
      else if (soort === 'month' && sal.type !== 'grossHourlyWage') { tab = caoBedrag(cao, sal, vandaag); bron = 'de CAO-tabel (vault)'; }
      let min = tab;
      if (sal.type === 'grossParttimeSalary') min = pt ? min * pt : NaN;
      if (['grossFulltimeSalary', 'grossParttimeSalary', 'grossHourlyWage'].indexOf(sal.type) >= 0 && min > 0 && Number(sal.value) < min * 0.995)
        zet({ sleutel: 'S1:' + m.id + ':' + (sal.salaryId || sal.startDate), soort: 'S1', entiteit: ent, naam: naam, datum: sal.startDate ? sal.startDate.slice(0, 10) : null,
          tekst: naam + ': salaris lager dan schaal ' + sal.schaal.scaleCode + ' trede ' + sal.trede.stepCode + ' in ' + bron });
    }
    // S2: contract loopt binnen 6 weken af zonder opvolger
    if (con && con.indefinite !== true && datum(con.endDate) != null) {
      const eind = datum(con.endDate);
      const opvolger = (m.h.contract || []).some(function (x) { const s = datum(x.startDate); return s != null && s > datum(con.startDate) && s >= eind - DAG; });
      if (eind >= vandaag - DAG && eind <= vandaag + 42 * DAG && !opvolger)
        zet({ sleutel: 'S2:' + m.id + ':' + con.endDate.slice(0, 10), soort: 'S2', entiteit: ent, naam: naam, datum: con.endDate.slice(0, 10),
          tekst: naam + ': contract loopt af op ' + dmj(eind) + ', geen vervolgcontract in Nmbrs' });
    }
    // S3: roosteruren wijken af van de contracturen
    if (rst && con && Number(con.hoursPerWeek) > 0) {
      const ru = rst.weekuren != null ? rst.weekuren : Number(rst.hoursPerWeek);
      if (ru > 0 && Math.abs(ru - Number(con.hoursPerWeek)) > 0.5)
        zet({ sleutel: 'S3:' + m.id + ':' + (con.contractId || '') + ':' + (rst.scheduleId || ''), soort: 'S3', entiteit: ent, naam: naam, datum: rst.startDate ? rst.startDate.slice(0, 10) : null,
          tekst: naam + ': rooster ' + ru + ' uur per week, contract ' + Number(con.hoursPerWeek) + ' uur' });
    }
  });
  // S4: bruto in een loonrun wijkt > 3 % af van het verwachte bruto (zonder mutatie in of vlak voor de periode)
  lid(d, "select r.id, r.bedrijf, r.data from loonrun r where r.journaal like 'ok%'").forEach(function (r) {
    const x = JSON.parse(r.data), b = bedrijven[r.bedrijf] || {}, soort = b.soort || 'month';
    const p = x.periodStart || x.periodEnd; if (!x.year || !p) return;
    const ps = periodeStart(soort, x.year, p), pe = periodeEind(soort, x.year, x.periodEnd || p);
    if (pe < vandaag - 400 * DAG) return;
    const lengte = pe - ps + 1;
    lid(d, "select medewerker, bedrag from loonrun_regel where run = ? and soort = 'bruto'", [r.id]).forEach(function (g) {
      const m = mw[g.medewerker]; if (!m) return;
      const mutatie = ['salaris', 'rooster', 'contract', 'dienstverband'].some(function (s) { return (m.h[s] || []).some(function (h) { return [h.startDate, h.endDate].some(function (t) { const v = datum(t); return v != null && v >= ps - lengte && v <= pe; }); }); });
      if (mutatie) return;
      const sal = geldig(m.h.salaris || [], ps), rst = geldig(m.h.rooster || [], ps); if (!sal || sal.value == null) return;
      const pt = rst && Number(rst.parttimePercentage) > 0 ? Number(rst.parttimePercentage) / 100 : null;
      let verwacht = null;
      if (sal.type === 'grossFulltimeSalary' && pt) verwacht = Number(sal.value) * pt * NAAR_PERIODE[soort];
      else if (sal.type === 'grossParttimeSalary') verwacht = Number(sal.value) * NAAR_PERIODE[soort];
      else if (sal.type === 'grossHourlyWage') { const u = d.prepare('select uren from uren where medewerker = ? and jaar = ? and periode = ?').get(m.id, x.year, p); if (u && u.uren > 0) verwacht = Number(sal.value) * u.uren; }
      if (!(verwacht > 0)) return;
      const afw = (g.bedrag - verwacht) / verwacht;
      if (Math.abs(afw) > 0.03) {
        const naam = naamVan(m.info);
        zet({ sleutel: 'S4:' + r.id + ':' + m.id, soort: 'S4', entiteit: b.entiteit || null, naam: naam, datum: x.year + '-' + String(p).padStart(2, '0'),
          tekst: naam + ': bruto in loonrun ' + x.year + '/' + p + ' ligt ' + (afw > 0 ? 'boven' : 'onder') + ' de verwachting (meer dan 3 %)' });
      }
    });
  });
  // S5: vakantiegeld / eindejaarsuitkering niet in de verwachte maand (alleen als het journaal die soort ooit liet zien)
  const inst = invoer.instellingen || {};
  const verwacht = [['vakantiegeld', inst.vakantiegeld_periode || [5, 6], 'vakantiegeld'], ['eindejaars', inst.eindejaars_periode || [12], 'eindejaarsuitkering']];
  Object.keys(bedrijven).forEach(function (bid) {
    const b = bedrijven[bid]; if (b.soort !== 'month') return;
    const runs = lid(d, "select id, data from loonrun where bedrijf = ? and journaal like 'ok%'", [bid]).map(function (r) { return { id: r.id, x: JSON.parse(r.data) }; });
    verwacht.forEach(function (v) {
      if (!d.prepare("select 1 from loonrun_regel g join loonrun r on r.id = g.run where r.bedrijf = ? and g.soort = ? limit 1").get(bid, v[0])) return;
      const jaren = new Set(runs.map(function (r) { return r.x.year; }));
      jaren.forEach(function (y) {
        const laatst = Math.max(...v[1]);
        const inJaar = runs.filter(function (r) { return r.x.year === y; });
        if (!inJaar.some(function (r) { return (r.x.periodEnd || r.x.periodStart) >= laatst; })) return;   // die maand nog niet gedraaid
        const ids = inJaar.filter(function (r) { const p = r.x.periodEnd || r.x.periodStart; return p <= laatst && p >= Math.min(...v[1]) - 1; }).map(function (r) { return r.id; });
        if (!ids.length) return;
        const metSoort = new Set(), metBruto = new Set();
        ids.forEach(function (id) { lid(d, 'select medewerker, soort from loonrun_regel where run = ?', [id]).forEach(function (g) { if (g.soort === v[0]) metSoort.add(g.medewerker); if (g.soort === 'bruto') metBruto.add(g.medewerker); }); });
        metBruto.forEach(function (mid) {
          if (metSoort.has(mid) || !mw[mid]) return;
          const naam = naamVan(mw[mid].info);
          zet({ sleutel: 'S5:' + v[0] + ':' + y + ':' + mid, soort: 'S5', entiteit: b.entiteit, naam: naam, datum: y + '-' + String(laatst).padStart(2, '0'), tekst: naam + ': geen ' + v[2] + ' in de loonruns van ' + y + ' t/m periode ' + laatst });
        });
      });
    });
  });
  // S6: in dienst volgens Nmbrs zonder medewerkerpagina, of een actieve pagina zonder Nmbrs (alleen gekoppelde entiteiten).
  // wv2798: eerst de koppeling uit koppeling.json (employeeId → dossier; meisjes- en getrouwde namen verschillen vaak tussen Nmbrs
  // en de vault: 22 van 23 S6 waren vals op naam alleen), daarna pas de naam. bewust_niet = met opzet geen dossier (DGA, familie).
  const vault = Array.isArray(invoer.vault) ? invoer.vault : null;
  const kop = invoer.koppeling || {}, kopMw = kop.medewerkers || {}, bewust = kop.bewust || {};
  // review wv2798 MOET 1/2: een koppeling telt alleen als het dossier echt in de vault staat, binnen dezelfde entiteit (sleutel entiteit + naam)
  const kopNaam = function (m) { return path.basename(kopMw[m.id]).replace(/\.md$/, ''); };
  const kopPag = new Set();
  if (vault) {
    const gekoppeld = new Set(Object.values(bedrijven).map(function (b) { return b.entiteit; }).filter(Boolean));
    const paginaNamen = {};
    vault.forEach(function (p) { if (!gekoppeld.has(p.entiteit)) return; (paginaNamen[p.entiteit] || (paginaNamen[p.entiteit] = [])).push({ p: p, n: new Set((p.namen || []).map(norm).filter(Boolean)) }); });
    const nmbrsNamen = {}, inVault = new Set(vault.map(function (p) { return p.entiteit + '\n' + String(p.naam || ''); }));
    const gekoppeldDossier = function (m, ent) { return !!kopMw[m.id] && inVault.has(ent + '\n' + kopNaam(m)); };
    Object.values(mw).forEach(function (m) {
      const ent = (bedrijven[m.bedrijf] || {}).entiteit; if (!ent || !inDienst(m, vandaag)) return;
      const n = norm(naamVan(m.info)), kort = norm([m.info.firstName, m.info.lastName].filter(Boolean).join(' '));
      (nmbrsNamen[ent] || (nmbrsNamen[ent] = [])).push(n, kort);
      if (gekoppeldDossier(m, ent)) kopPag.add(ent + '\n' + kopNaam(m));
      const pag = gekoppeldDossier(m, ent) || !!bewust[m.id] || (paginaNamen[ent] || []).some(function (x) { return x.n.has(n) || x.n.has(kort); });
      if (!pag) zet({ sleutel: 'S6:nmbrs:' + m.id, soort: 'S6', entiteit: ent, naam: naamVan(m.info), datum: null, tekst: naamVan(m.info) + ' (' + ent + '): in dienst volgens Nmbrs, geen medewerkerpagina gevonden' });
    });
    Object.keys(paginaNamen).forEach(function (ent) {
      paginaNamen[ent].forEach(function (x) {
        if (!x.p.actief || kopPag.has(ent + '\n' + String(x.p.naam || ''))) return;
        const n = new Set(nmbrsNamen[ent] || []);
        if (![...x.n].some(function (y) { return n.has(y); })) zet({ sleutel: 'S6:pagina:' + ent + ':' + String(x.p.naam || '').slice(0, 120), soort: 'S6', entiteit: ent, naam: String(x.p.naam || '').slice(0, 80), datum: null, tekst: String(x.p.naam || '').slice(0, 80) + ' (' + ent + '): actieve medewerkerpagina, niet in dienst volgens Nmbrs' });
      });
    });
  }
  return uit;
}
function instellingenLees(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'instellingen.json'), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
// signalen: alles berekenen (lokaal); 'nieuw' = aan (instellingen.signalen_aan) en nog nooit gemeld. Uitvoer zonder bedragen, schaal-
// bedragen of trede-bedragen (review MOET 1). 'gemeld' legt de sleutels vast nadat het bericht bezorgd is.
function kindSignalen(invoer, dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, aan: [], signalen: [], nieuw: [], totaal: 0 };
  const inst = instellingenLees(dir), aan = new Set(Array.isArray(inst.signalen_aan) ? inst.signalen_aan : []);
  const d = db(dir), nu = new Date().toISOString();
  const kp = koppelingLees(dir);
  const lijst = signalenBereken(d, Object.assign({}, invoer, { instellingen: inst, koppeling: { medewerkers: kp.medewerkers, bewust: kp.bewust } }), invoer.nu ? Date.parse(invoer.nu) : undefined);
  const nieuw = [];
  d.exec('begin');
  try {
    lijst.forEach(function (s) {
      const oud = d.prepare('select gemeld from signaal where sleutel = ?').get(s.sleutel);
      if (!oud) d.prepare('insert into signaal (sleutel, soort, eerst, laatst) values (?, ?, ?, ?)').run(s.sleutel, s.soort, nu, nu);
      else d.prepare('update signaal set laatst = ? where sleutel = ?').run(nu, s.sleutel);
      if (aan.has(s.soort) && !(oud && oud.gemeld)) nieuw.push(s);
    });
    d.exec('commit');
  } catch (e) { d.exec('rollback'); throw e; }
  d.close();
  const uit = function (s) { return { sleutel: s.sleutel, soort: s.soort, entiteit: s.entiteit, naam: s.naam, datum: s.datum, tekst: s.tekst }; };
  return { ok: true, aan: [...aan], signalen: lijst.filter(function (s) { return aan.has(s.soort); }).map(uit), nieuw: nieuw.map(uit), totaal: lijst.length };
}
function kindGemeld(invoer, dir) {
  const sl = Array.isArray(invoer.sleutels) ? invoer.sleutels.filter(function (x) { return typeof x === 'string' && x.length <= 200; }).slice(0, 500) : [];
  const d = db(dir), nu = new Date().toISOString();
  let n = 0;
  sl.forEach(function (k) { n += Number(d.prepare('update signaal set gemeld = ? where sleutel = ? and gemeld is null').run(nu, k).changes) || 0; });
  d.close();
  return { ok: true, gemeld: n };
}
// persoon: op Davids vraag voor één genoemde persoon de velden voor een contract (functie, uren, parttime, schaal, trede, ingangsdatum).
function kindPersoon(invoer, dir) {
  const vraag = norm(invoer.naam);
  if (vraag.length < 3) throw new NmbrsFout('invoer', 'naam te kort');
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, treffers: [] };
  const d = db(dir), { bedrijven, mw } = laad(d), nu = Date.now();
  const tr = Object.values(mw).filter(function (m) { const n = norm(naamVan(m.info)); return n === vraag || n.indexOf(vraag) >= 0; });
  d.close();
  if (tr.length > 1) return { ok: true, meerdere: tr.slice(0, 10).map(function (m) { return { naam: naamVan(m.info), bedrijf: (bedrijven[m.bedrijf] || {}).naam || null, in_dienst: inDienst(m, nu) }; }) };
  return { ok: true, treffers: tr.map(function (m) {
    const sal = geldig(m.h.salaris || [], nu) || {}, con = geldig(m.h.contract || [], nu) || {}, rst = geldig(m.h.rooster || [], nu) || {}, fn = geldig(m.h.functie || [], nu) || ((m.h.functie || []).some(function (f) { return f.startDate; }) ? null : (m.h.functie || []).slice(-1)[0]) || {}, dv = geldig(m.h.dienstverband || [], nu) || {};
    return { naam: naamVan(m.info), bedrijf: (bedrijven[m.bedrijf] || {}).naam || null, entiteit: (bedrijven[m.bedrijf] || {}).entiteit || null, in_dienst: inDienst(m, nu),
      functie: fn.description || null, in_dienst_sinds: dv.startDate ? dv.startDate.slice(0, 10) : null, contract: { begin: con.startDate ? con.startDate.slice(0, 10) : null, eind: con.endDate ? con.endDate.slice(0, 10) : null, onbepaald: con.indefinite === true, uren_per_week: con.hoursPerWeek != null ? con.hoursPerWeek : null },
      parttime_pct: rst.parttimePercentage != null ? rst.parttimePercentage : null, salaristabel: sal.tabel ? sal.tabel.tableName || null : null,
      schaal: sal.schaal ? sal.schaal.scaleCode || null : null, trede: sal.trede ? sal.trede.stepCode || null : null, ingangsdatum_salaris: sal.startDate ? sal.startDate.slice(0, 10) : null };
  }) };
}
function kindStand(dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, bedrijven: [], nood: !!noodLees(dir), dood: !!doodLees(dir), instellingen: instellingenLees(dir) };
  const d = db(dir);
  const b = lid(d, 'select b.id, b.data, b.periode_soort, (select count(*) from medewerker m where m.bedrijf = b.id) as medewerkers, (select count(*) from loonrun r where r.bedrijf = b.id) as loonruns, ' +
    "(select count(*) from loonrun r where r.bedrijf = b.id and r.journaal like 'ok%') as journalen, e.entiteit from bedrijf b left join bedrijf_entiteit e on e.bedrijf = b.id order by b.id")
    .map(function (x) { const j = JSON.parse(x.data); return { id: x.id, nummer: j.number, naam: j.name, periode: x.periode_soort, medewerkers: x.medewerkers, loonruns: x.loonruns, journalen: x.journalen, entiteit: x.entiteit || null }; });
  const h = lid(d, 'select soort, count(*) as n from historie group by soort');
  const r = d.prepare('select uitkomst from ronde order by volg desc limit 1').get();
  d.close();
  let laatste = null; try { laatste = r ? JSON.parse(r.uitkomst) : null; } catch (e) {}
  return { ok: true, bedrijven: b, historie: h, laatste_ronde: laatste ? { vragen: laatste.vragen, eindpunten: laatste.eindpunten } : null, nood: !!noodLees(dir), dood: !!doodLees(dir), instellingen: instellingenLees(dir) };
}
// wv2800: de stand van het POT-personeel voor de app OVIS POT (koppeling Nmbrs → D1 pot, in server.js). Alleen het bedrijf dat in de
// koppeltabel aan POT hangt; per medewerker naam, dienstverbanden, contracten (data, bepaald/onbepaald), rooster (uren), functie en
// salaris als tabel/schaal/trede met ingangsdatum. NOOIT een bedrag (value), BSN of andere persoonsgegevens.
function kindPot(dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: false, reden: 'leeg', fout: 'nog geen Nmbrs-gegevens' };
  const d = db(dir);
  try {
    const b = lid(d, "select bedrijf from bedrijf_entiteit where entiteit = 'POT'");
    if (b.length !== 1) return { ok: false, reden: 'koppeling', fout: b.length ? 'meer dan één bedrijf aan POT gekoppeld' : 'geen bedrijf aan POT gekoppeld (opdracht koppel)' };
    const L = laad(d);
    const d10 = function (v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; };
    const medewerkers = Object.keys(L.mw).map(function (k) { return L.mw[k]; }).filter(function (m) { return m.bedrijf === b[0].bedrijf; }).map(function (m) {
      const h = function (s) { return m.h[s] || []; };
      return {
        id: m.id, naam: naamVan(m.info), nummer: m.info.employeeNumber == null ? null : String(m.info.employeeNumber),
        dienst: h('dienstverband').filter(function (x) { return idVan(x.employmentId) && d10(x.startDate); }).map(function (x) { return { id: x.employmentId, begin: d10(x.startDate), eind: d10(x.endDate) }; }),
        contract: h('contract').map(function (x) { return { begin: d10(x.startDate), eind: d10(x.endDate), onbepaald: x.indefinite === true, aangemaakt: x.createdAt || null }; }),
        rooster: h('rooster').map(function (x) { const u = x.weekuren != null ? x.weekuren : x.hoursPerWeek; return { begin: d10(x.startDate), uren: typeof u === 'number' ? u : null, aangemaakt: x.createdAt || null }; }),
        functie: h('functie').map(function (x) { return { omschrijving: x.description || null, aangemaakt: x.createdAt || null }; }),
        salaris: h('salaris').map(function (x) {
          return { begin: d10(x.startDate), schaal: x.schaal && x.schaal.scaleCode != null ? String(x.schaal.scaleCode) : null, trede: x.trede && x.trede.stepCode != null && /^\d{1,2}$/.test(String(x.trede.stepCode)) ? Number(x.trede.stepCode) : null,
            tabel: x.tabel && x.tabel.tableName ? String(x.tabel.tableName) : null, aangemaakt: x.createdAt || null };
        }),
      };
    });
    const r = d.prepare('select eind from ronde where ok = 1 order by volg desc limit 1').get();
    const peil = r && r.eind ? new Date(r.eind).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) : null;
    return { ok: true, stand: { peil: peil || new Date().toISOString().slice(0, 10), medewerkers: medewerkers } };
  } finally { d.close(); }
}
// wv3047: personeel voor OVIS PMA fase 2 (koppelen van Promedico-registreerders aan medewerkers, werkdagen en uren). Alleen de bedrijven die
// in de koppeltabel aan TG, GH of POT hangen; per medewerker naam (ook in delen, voor het voorstel), dossierpad uit koppeling.json, functies,
// dienstverbanden, contracturen en roosters (uren per week, dagen per week, uren per weekdag sinds wv3047). NOOIT een bedrag, BSN of verzuim.
function kindPma(dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, peil: null, medewerkers: [] };
  const d = db(dir);
  try {
    const L = laad(d), kop = koppelingLees(dir);
    const d10 = function (v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; };
    const getal = function (v) { const n = Number(v); return v == null || !isFinite(n) ? null : n; };
    const dagen = function (a) { return Array.isArray(a) && a.length === 7 && a.every(function (n) { return typeof n === 'number' && n >= 0 && n <= 24; }) ? a : null; };
    const medewerkers = Object.keys(L.mw).map(function (k) { return L.mw[k]; }).filter(function (m) { const e = (L.bedrijven[m.bedrijf] || {}).entiteit; return e === 'TG' || e === 'GH' || e === 'POT'; }).map(function (m) {
      const h = function (s) { return m.h[s] || []; }, info = m.info || {};
      return {
        id: m.id, naam: naamVan(info), voornaam: info.firstName ? String(info.firstName).slice(0, 60) : null, tussen: info.prefix ? String(info.prefix).slice(0, 20) : null,
        achternaam: info.lastName ? String(info.lastName).slice(0, 80) : null, entiteit: L.bedrijven[m.bedrijf].entiteit, dossier: kop.medewerkers[m.id] || null,
        functies: h('functie').map(function (x) { return { omschrijving: x.description ? String(x.description).slice(0, 80) : null, begin: d10(x.startDate), aangemaakt: x.createdAt || null }; }),
        dienst: h('dienstverband').map(function (x) { return { begin: d10(x.startDate), eind: d10(x.endDate) }; }).filter(function (x) { return x.begin; }),
        contract: h('contract').map(function (x) { return { begin: d10(x.startDate), eind: d10(x.endDate), uren: getal(x.hoursPerWeek) }; }).filter(function (x) { return x.begin; }),
        rooster: h('rooster').map(function (x) {
          return { begin: d10(x.startDate), uren: x.weekuren != null ? getal(x.weekuren) : getal(x.hoursPerWeek), dagen_per_week: getal(x.daysPerWeek), dagen1: dagen(x.dagen1), dagen2: dagen(x.dagen2), aangemaakt: x.createdAt || null };
        }).filter(function (x) { return x.begin; }),
      };
    });
    const r = d.prepare('select eind from ronde where ok = 1 order by volg desc limit 1').get();
    return { ok: true, peil: r && r.eind ? String(r.eind).slice(0, 10) : null, medewerkers: medewerkers };
  } finally { d.close(); }
}
const ENTITEITEN = /^(TG|GH|HOLD|PH|POT|KM|SLOEL|[A-Z]{2,6})$/;
function kindKoppel(invoer, dir) {
  const bedrijf = idVan(invoer.bedrijf), ent = String(invoer.entiteit || '');
  if (!bedrijf || !ENTITEITEN.test(ent)) throw new NmbrsFout('invoer', 'bedrijf (id) en entiteit (TG, GH, HOLD, PH, POT, …) nodig');
  const d = db(dir);
  if (!d.prepare('select 1 from bedrijf where id = ?').get(bedrijf)) { d.close(); throw new NmbrsFout('invoer', 'onbekend bedrijf'); }
  d.prepare('insert into bedrijf_entiteit (bedrijf, entiteit, door, sinds) values (?, ?, ?, ?) on conflict (bedrijf) do update set entiteit = excluded.entiteit, door = excluded.door, sinds = excluded.sinds')
    .run(bedrijf, ent, String(invoer.door || 'machinekamer').slice(0, 40), new Date().toISOString());
  d.close();
  return { ok: true, bedrijf: bedrijf, entiteit: ent };
}
const SIGNALEN = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
function kindInstel(invoer, dir) {
  const aan = Array.isArray(invoer.signalen_aan) ? invoer.signalen_aan.filter(function (s) { return SIGNALEN.indexOf(s) >= 0; }) : null;
  if (!aan) throw new NmbrsFout('invoer', 'signalen_aan: lijst uit S1–S6');
  mapKlaar(dir);
  const inst = Object.assign(instellingenLees(dir), { signalen_aan: aan, bijgewerkt: new Date().toISOString() });
  const p = path.join(dir, 'instellingen.json'), tmp = p + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(inst), { mode: 0o600 }); fs.renameSync(tmp, p);
  return { ok: true, instellingen: inst };
}
// ── wv2799: personeelsdossiers en urenverloop in de vault ─────────────────────────────────────────────────────────────────
// David 8-11-2026: "schaal, trede, uren: genoeg" → per gekoppeld dossier één blok "Stand in Nmbrs" en per entiteit een tabel
// urenverloop per maand. Alleen data, functie, uren, parttime, tabel/schaal/trede en verlofsaldo-uren: NOOIT een bedrag
// (salaris, uurloon) en niets van de verboden velden. Koppeling (alleen de machinekamer schrijft hem, 600):
// koppeling.json = { bedrijven: { <companyId>: { entiteit, verloop: '<vaultpad>' } }, medewerkers: { <employeeId>: '<vaultpad>' } }.
// Ongekoppeld = niets in de vault (alleen geteld). De server schrijft; dit kind rekent alleen.
const BLOK_BEGIN = '<!-- nmbrs:blok begin -->', BLOK_EIND = '<!-- nmbrs:blok eind -->';
const STAND_RE = /\(stand Nmbrs [0-9-]+\)/g;
const STAND_SCHUIF_DAGEN = 7;   // wv4717
// "(stand Nmbrs d-m-jjjj)" → dagnummer (UTC), of null als er geen of een onleesbare stand in staat
function standDag(t) {
  const m = /\(stand Nmbrs (\d{1,2})-(\d{1,2})-(\d{4})\)/.exec(String(t));
  if (!m) return null;
  const d = Date.UTC(+m[3], +m[2] - 1, +m[1]);
  return isFinite(d) ? Math.round(d / 86400000) : null;
}
function vaultPadGoed(p) {
  return typeof p === 'string' && p.length < 300 && /^10_Zakelijk\/.+\.md$/.test(p) && !/[\x00-\x1f\\]/.test(p) && !/<!--|-->/.test(p) &&
    p.split('/').every(function (s) { return s && s !== '.' && s !== '..'; });
}
function koppelingLees(dir) {
  let j = {};
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'koppeling.json'), 'utf8')) || {}; } catch (e) { j = {}; }
  const b = {}, m = {};
  Object.keys(j.bedrijven || {}).forEach(function (id) {
    const x = j.bedrijven[id] || {};
    if (idVan(id) && /^[A-Z]{2,6}$/.test(String(x.entiteit || ''))) b[id] = { entiteit: x.entiteit, verloop: vaultPadGoed(x.verloop) ? x.verloop : null };
  });
  Object.keys(j.medewerkers || {}).forEach(function (id) { if (idVan(id) && vaultPadGoed(j.medewerkers[id])) m[id] = j.medewerkers[id]; });
  // wv2798: bewust_niet = [employeeId] zonder dossier met opzet (DGA, familie); alleen S6 kijkt ernaar
  const bw = {};
  (Array.isArray(j.bewust_niet) ? j.bewust_niet : []).forEach(function (id) { if (idVan(id)) bw[id] = true; });
  return { bedrijven: b, medewerkers: m, bewust: bw };
}
function getal(n, dec) {   // 30.5 → '30,5'; 63.160004 → '63,16'
  if (n == null || isNaN(Number(n))) return '?';
  const f = Math.pow(10, dec == null ? 2 : dec);
  return String(Math.round(Number(n) * f) / f).replace('-', '−').replace('.', ',');
}
function dmjS(s) { const t = datum(s); return t == null ? '?' : dmj(t); }
function veilig(s, n) { return String(s == null ? '' : s).replace(/[\r\n|<>[\]`*_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 80); }
function maandEind(j, m) { return Date.UTC(j, m, 0); }   // m 1-12; 00:00 op de laatste dag (einddata staan op 00:00 en tellen mee)
function sorteer(r) { return (r || []).slice().sort(function (a, b) { return (datum(a.startDate) || 0) - (datum(b.startDate) || 0) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')); }); }
function urenVan(r) { if (!r) return null; const u = r.hoursPerWeek != null ? Number(r.hoursPerWeek) : (r.weekuren != null ? Number(r.weekuren) : null); return u == null || isNaN(u) ? null : u; }
function schaalTekst(s) {
  if (!s || !s.schaal || s.schaal.scaleCode == null) return s && s.type === 'employerCosts' ? 'geen (werkgeverskosten)' : 'geen tabel';
  return (s.tabel && s.tabel.tableName ? veilig(s.tabel.tableName, 40) + ', ' : '') + 'schaal ' + veilig(s.schaal.scaleCode, 8) + ', trede ' + veilig(s.trede ? s.trede.stepCode : '?', 8);
}
function laatsteDienst(m) { return sorteer(m.h.dienstverband).slice(-1)[0] || null; }
function statusVan(m, nu) {
  const dv = laatsteDienst(m);
  if (!dv) return 'onbekend (geen dienstverband in Nmbrs)';
  const s = datum(dv.startDate), e = datum(dv.endDate);
  if (s != null && s > nu) return 'in dienst per ' + dmj(s) + ' (nog niet begonnen)';
  if (e != null && e < nu) return 'uit dienst per ' + dmj(e);
  return e != null ? 'in dienst, laatste werkdag ' + dmj(e) : 'in dienst';
}
// één medewerkerrecord → markdown (zonder bedragen)
function dossierDeel(m, b, adminStart, nu) {
  const info = m.info || {}, r = [];
  const dvs = sorteer(m.h.dienstverband), cons = sorteer(m.h.contract), rst = sorteer(m.h.rooster), sal = sorteer(m.h.salaris);
  const fn = (m.h.functie || []).slice().sort(function (a, b2) { return String(a.createdAt || '').localeCompare(String(b2.createdAt || '')); });
  // review wv2799 MOET 1: geen terugval op een later ingaand rooster/salaris; alleen als er nog niets geldt het eerstvolgende, met 'per … (nog niet ingegaan)'
  const rNu = geldig(rst, nu) || rst[0] || null, sNu = geldig(sal, nu) || sal[0] || null;
  const sinds = function (x) { const t = datum(x.startDate); return t != null && t > nu ? 'per ' + dmj(t) + ' (nog niet ingegaan)' : 'sinds ' + dmjS(x.startDate); };
  r.push('| | |', '|---|---|');
  r.push('| Werkgever | ' + veilig(b ? b.naam : '?', 80) + ' · personeelsnummer ' + veilig(info.employeeNumber, 10) + ' |');
  r.push('| Status | ' + statusVan(m, nu) + ' |');
  r.push('| Dienstverband | ' + (dvs.length ? dvs.map(function (d) {
    const s = datum(d.startDate);
    return dmjS(d.startDate) + (d.endDate ? ' t/m ' + dmjS(d.endDate) : ' – heden') + (s != null && s === adminStart ? ' (begin van de Nmbrs-administratie; de echte indiensttreding kan eerder liggen)' : '');
  }).join(' · ') : 'geen') + ' |');
  r.push('| Contract(en) | ' + (cons.length ? cons.map(function (c) {
    return dmjS(c.startDate) + (c.endDate ? ' t/m ' + dmjS(c.endDate) : '') + (c.indefinite === true ? ' onbepaalde tijd' : ' bepaalde tijd') + (c.hoursPerWeek != null ? ', ' + getal(c.hoursPerWeek) + ' u/week' : '') + (c.writtenContract === true ? ', schriftelijk' : '');
  }).join(' · ') : 'geen') + ' |');
  if (fn.length) r.push('| Functie | ' + fn.map(function (f) { return veilig(f.description, 60); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' → ') + ' |');
  r.push('| Uren per week | ' + (rNu ? (urenVan(rNu) == null ? 'geen vaste uren (oproep/stage)' : getal(urenVan(rNu)) + ' u') + (rNu.daysPerWeek != null ? ', ' + getal(rNu.daysPerWeek) + (Number(rNu.daysPerWeek) === 1 ? ' dag' : ' dagen') : '') +
    (rNu.parttimePercentage != null ? ', parttime ' + getal(rNu.parttimePercentage) + ' %' : '') + ', ' + sinds(rNu) : 'geen rooster') + ' |');
  r.push('| Salaristabel | ' + (sNu ? schaalTekst(sNu) + ', ' + sinds(sNu) : 'geen') + ' |');
  // wv5027: met de naam van de groep (leaveGroups), in de volgorde van Nmbrs (1 wettelijk, 2 bovenwettelijk, 3 PLB, 4 overuren); onbekende groep = groep ?
  const vg = {}; ((b && b.verlofgroepen) || []).forEach(function (g) { vg[g.leaveGroupId] = g; });
  const vlNr = function (v) { const g = vg[v.leaveGroupId]; return g && Number(g.group) > 0 ? Number(g.group) : 99; };
  const vl = (m.h.verlofsaldo || []).slice().sort(function (a, b2) { return vlNr(a) - vlNr(b2) || String(a.leaveGroupId || '').localeCompare(String(b2.leaveGroupId || '')); })
    .map(function (v) { const g = vg[v.leaveGroupId], n = g ? veilig(g.description, 40) : ''; return (n ? (/^[A-Z][a-z]/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n) : 'groep ?') + ' ' + getal(v.leaveBalance); });
  if (vl.length) r.push('| Verlofsaldo in Nmbrs (uren) | ' + vl.join(' · ') + ' |');
  // historie: elke ingang van een rooster of salarisregel, met wat er op die dag gold
  const data = [];
  rst.concat(sal).forEach(function (x) { const t = datum(x.startDate); if (t != null && data.indexOf(t) < 0) data.push(t); });
  data.sort(function (a, b2) { return a - b2; });
  if (data.length > 1) {
    r.push('', '| Ingang | Uren/week | Dagen | Parttime | Schaal/trede |', '|---|---|---|---|---|');
    let vorige = '';
    data.slice(-30).forEach(function (t) {
      const ro = geldig(rst, t), sa = geldig(sal, t);
      const rij = '| ' + (ro ? (urenVan(ro) == null ? '—' : getal(urenVan(ro))) : '?') + ' | ' + (ro && ro.daysPerWeek != null ? getal(ro.daysPerWeek) : '?') + ' | ' +
        (ro && ro.parttimePercentage != null ? getal(ro.parttimePercentage) + ' %' : '?') + ' | ' + (sa && sa.schaal && sa.schaal.scaleCode != null ? veilig(sa.schaal.scaleCode, 8) + '/' + veilig(sa.trede ? sa.trede.stepCode : '?', 8) : '—') + ' |';
      if (rij !== vorige) r.push('| ' + dmj(t) + ' ' + rij);
      vorige = rij;
    });
  }
  return r.join('\n');
}
function dossierBlok(delen, stand) {
  return BLOK_BEGIN + '\n## Stand in Nmbrs (salarisadministratie)\n\n' +
    '*Elke ochtend vergeleken met Nmbrs (alleen lezen; wv2799); bij ongewijzigde gegevens schuift de datum eens per week mee. Niet met de hand ' +
    'bewerken: de volgende ronde zet het terug. Alleen data, uren, schaal en trede, geen bedragen (stand Nmbrs ' + stand + ').*\n\n' + delen.join('\n\n') + '\n' + BLOK_EIND;
}
function verloopBlok(rijen, jaren, stand, begin) {
  const r = [BLOK_BEGIN, '*Elke ochtend vergeleken met Nmbrs (wv2799; bij ongewijzigde gegevens schuift de datum eens per week mee); niet met de hand bewerken. Stand per de laatste dag van de maand; ' +
    'de lopende maand zoals nu bekend (stand Nmbrs ' + stand + '). fte = contracturen / 36. De Nmbrs-historie van deze werkgever begint in ' + begin + '.*', '',
    '### Per jaar', '', '| Jaar | Gem. in dienst | Gem. contracturen/week | Gem. fte | Instroom | Uitstroom |', '|---|---|---|---|---|---|'];
  jaren.forEach(function (j) { r.push('| ' + j.jaar + (j.deel ? ' (' + j.maanden + ' mnd)' : '') + ' | ' + getal(j.n, 1) + ' | ' + getal(j.uren, 1) + ' | ' + getal(j.fte, 2) + ' | ' + j.in + ' | ' + j.uit + ' |'); });
  r.push('', '### Per maand (nieuwste boven)', '', '| Maand | In dienst | waarvan zonder (bekende) vaste uren | Contracturen/week | fte | Instroom | Uitstroom |', '|---|---|---|---|---|---|---|');
  rijen.slice().reverse().forEach(function (x) { r.push('| ' + x.maand + ' | ' + x.n + ' | ' + x.nul + ' | ' + getal(x.uren, 2) + ' | ' + getal(x.fte, 2) + ' | ' + (x.eerste ? '— (begin)' : x.in) + ' | ' + x.uit + ' |'); });
  r.push(BLOK_EIND);
  return r.join('\n');
}
function verloopBereken(mws, eerste, nu) {
  const rijen = [];
  const n0 = new Date(nu), jEind = n0.getUTCFullYear(), mEind = n0.getUTCMonth() + 1;
  let j = new Date(eerste).getUTCFullYear(), mm = new Date(eerste).getUTCMonth() + 1, eersteRij = true;
  while (j < jEind || (j === jEind && mm <= mEind)) {
    const eind = maandEind(j, mm), begin = Date.UTC(j, mm - 1, 1);
    let n = 0, nul = 0, uren = 0, inn = 0, uit = 0;
    mws.forEach(function (m) {
      (m.h.dienstverband || []).forEach(function (d) {
        const s = datum(d.startDate), e = datum(d.endDate);
        if (s != null && s >= begin && s <= eind) inn++;
        if (e != null && e >= begin && e <= eind) uit++;
      });
      if (!inDienst(m, eind)) return;
      n++;
      const u = urenVan(geldig(m.h.rooster || [], eind));   // review MOET 1: geen rooster dat later ingaat
      if (!u) nul++; else uren += u;
    });
    rijen.push({ maand: j + '-' + String(mm).padStart(2, '0'), jaar: j, n: n, nul: nul, uren: Math.round(uren * 100) / 100, fte: uren / 36, in: inn, uit: uit, eerste: eersteRij });
    eersteRij = false;
    mm++; if (mm > 12) { mm = 1; j++; }
  }
  const jaren = [];
  rijen.forEach(function (x) {
    let y = jaren.find(function (z) { return z.jaar === x.jaar; });
    if (!y) { y = { jaar: x.jaar, maanden: 0, n: 0, uren: 0, fte: 0, in: 0, uit: 0 }; jaren.push(y); }
    y.maanden++; y.n += x.n; y.uren += x.uren; y.fte += x.fte; if (!x.eerste) y.in += x.in; y.uit += x.uit;
  });
  jaren.forEach(function (y) { y.n /= y.maanden; y.uren /= y.maanden; y.fte /= y.maanden; y.deel = y.maanden < 12; });
  return { rijen: rijen, jaren: jaren.reverse() };
}
function vaultBereken(geladen, kop, nu) {
  const { bedrijven, mw } = geladen;
  const stand = dmj(nu), perPad = {}, uit = { dossiers: [], verloop: [], ongekoppeld: 0, gekoppeld: 0 };
  const perBedrijf = {};
  Object.values(mw).forEach(function (m) { (perBedrijf[m.bedrijf] || (perBedrijf[m.bedrijf] = [])).push(m); });
  const adminStart = {};
  Object.keys(perBedrijf).forEach(function (b) {
    const tel = {};
    perBedrijf[b].forEach(function (m) { (m.h.dienstverband || []).forEach(function (d) { const s = datum(d.startDate); if (s != null) tel[s] = (tel[s] || 0) + 1; }); });
    const vroegst = Object.keys(tel).map(Number).sort(function (a, c) { return a - c; })[0];
    adminStart[b] = vroegst != null && tel[vroegst] >= 3 ? vroegst : null;   // de dag waarop iedereen "in dienst kwam" = overstap naar Nmbrs
  });
  Object.values(mw).forEach(function (m) {
    const pad = kop.medewerkers[m.id];
    if (!pad) { uit.ongekoppeld++; return; }
    uit.gekoppeld++;
    (perPad[pad] || (perPad[pad] = [])).push(m);
  });
  Object.keys(perPad).sort().forEach(function (pad) {
    const lijst = perPad[pad].sort(function (a, c) { return (datum((laatsteDienst(c) || {}).startDate) || 0) - (datum((laatsteDienst(a) || {}).startDate) || 0); });
    const delen = lijst.map(function (m) {
      const kop2 = lijst.length > 1 ? '### Personeelsnummer ' + veilig(m.info.employeeNumber, 10) + '\n\n' : '';
      return kop2 + dossierDeel(m, bedrijven[m.bedrijf], adminStart[m.bedrijf], nu);
    });
    uit.dossiers.push({ pad: pad, blok: dossierBlok(delen, stand) });
  });
  Object.keys(kop.bedrijven).forEach(function (b) {
    const k = kop.bedrijven[b];
    if (!k.verloop || !perBedrijf[b]) return;
    // begin = het eerste rooster bij deze werkgever (daarvóór is de historie onvolledig: wie eerder vertrok staat niet in Nmbrs)
    const eerste = perBedrijf[b].map(function (m) { return sorteer(m.h.rooster)[0]; }).filter(Boolean).map(function (r) { return datum(r.startDate); })
      .filter(function (t) { return t != null; }).sort(function (a, c) { return a - c; })[0];
    if (eerste == null) return;
    const v = verloopBereken(perBedrijf[b], eerste, nu);
    const d0 = new Date(eerste);
    uit.verloop.push({ pad: k.verloop, entiteit: k.entiteit, maanden: v.rijen.length, blok: verloopBlok(v.rijen, v.jaren, stand, ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'][d0.getUTCMonth()] + ' ' + d0.getUTCFullYear()) });
  });
  return uit;
}
// Zet het blok in de paginatekst: vervang tussen de markeringen, of voeg het in vóór de eerste gegenereerde blokken (ovis/sb) of
// achteraan. Geeft null als er inhoudelijk niets verandert (alleen de standdatum telt niet), zodat de vault niet elke dag schuift.
function blokZet(tekst, blok, invoegen) {
  const t = String(tekst), i = t.indexOf(BLOK_BEGIN), j = t.indexOf(BLOK_EIND);
  if (i >= 0 && t.indexOf(BLOK_BEGIN, i + 1) >= 0) return null;   // twee blokken: niet raden
  if (i >= 0 && j > i) {
    const oud = t.slice(i, j + BLOK_EIND.length);
    // wv4717 (systeemreview B6): bij gelijke inhoud schuift de standdatum eens per week mee (oude stand >= STAND_SCHUIF_DAGEN ouder dan
    // de nieuwe, of onleesbaar), zodat het blok nooit een datum van weken terug toont terwijl de ronde elke ochtend gelijk vindt
    // (gemeten 9-12: 41 van 51 blokken "stand 8-11", api.log elke ochtend gelijk=51). Anders null: de vault schuift niet elke dag.
    if (oud.replace(STAND_RE, '') === blok.replace(STAND_RE, '')) {
      const a = standDag(oud), b = standDag(blok);
      if (b == null || (a != null && b - a < STAND_SCHUIF_DAGEN)) return null;
    }
    return t.slice(0, i) + blok + t.slice(j + BLOK_EIND.length);
  }
  if (i >= 0 || j >= 0 || !invoegen) return null;   // half blok of (verloop) geen plek: niets
  const kand = [t.indexOf('\n<!-- ovis:blok begin'), t.indexOf('\n<!-- sb:generated')].filter(function (x) { return x >= 0; }).sort(function (a, b) { return a - b; });
  const k = kand.length ? kand[0] + 1 : t.length;
  const voor = t.slice(0, k).replace(/\n*$/, '\n\n'), na = t.slice(k);
  return voor + blok + '\n' + (na ? '\n' + na : '');
}
function kindVault(invoer, dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, dossiers: [], verloop: [], ongekoppeld: 0, gekoppeld: 0 };
  const d = db(dir), geladen = laad(d);
  d.close();
  // review wv2799 MOET 2: rekenen op kalenderdag (00:00 UTC van de Nederlandse datum), zodat een einddatum de hele dag meetelt
  const t0 = invoer && typeof invoer.nu === 'string' ? datum(invoer.nu) : null;   // alleen de toets; anders nu
  const dag = new Date(t0 != null ? t0 : Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const nu = Date.parse(dag + 'T00:00:00Z');
  return Object.assign({ ok: true }, vaultBereken(geladen, koppelingLees(dir), nu));
}
// ── wv3208/wv3232: betaallijst voor de app (Facturen › Uploads & POT › POT-salarissen, sinds wv4889) ──────────────────────────────────────────
// 'betaallijst' → de lijsten van de laatste 60 dagen (met regels voor "wat er in het bestand komt": naam, netto, laatste 4 van het IBAN).
// 'betaalbestand' {run, formaat: csv|xml, datum, vandaag, msg_hex, cre_dt_tm, bewust, pot: {iban, naam}} → CSV (extensie POT-invoer) of
//   pain.001.001.09 (tekst). Zonder formaat: xml (de app van vóór wv3232).
// 'betaalgemeld' {runs} → gemeld zetten (na Davids ene app-melding per nieuwe run).
function betaalRun(d, run) {
  const l = d.prepare("select b.*, l.data as rdata from betaallijst b join loonrun l on l.id = b.run where b.run = ?").get(run);
  if (!l) return null;
  const x = JSON.parse(l.rdata); let c = {};
  try { c = l.controle ? JSON.parse(l.controle) : {}; } catch (e) {}
  return { l: l, run: { year: x.year, number: x.number, periodEnd: x.periodEnd, periodStart: x.periodStart, createdAt: x.createdAt, type: x.type }, c: c };
}
// review wv3232 ronde 2 MOET 2: de versie die David in de app ziet (regels + controles); de download geeft alleen deze versie
function betaalVersie(b) { return crypto.createHash('sha256').update(String(b.l.sha || '') + '|' + String(b.l.controle || '') + '|' + String(b.l.status || '')).digest('hex').slice(0, 16); }
function betaalRegels(d, run) {
  return lid(d, 'select e2e, naam, iban, centen from betaalregel where run = ? and volg > 0 order by volg', [run])
    .map(function (r) { return { persnr: r.e2e, naam: r.naam, iban: r.iban || null, centen: r.centen }; });
}
// wv3917: de afgekeurde regels (volg < 0); komen nooit in een bestand
function betaalAfgekeurd(d, run) {
  return lid(d, 'select e2e, naam, iban, centen from betaalregel where run = ? and volg < 0 order by volg desc', [run])
    .map(function (r) { return { persnr: r.e2e, naam: r.naam, iban: r.iban || null, centen: r.centen }; });
}
// De controle opnieuw op de bewaarde regels (lijst én download rekenen zo hetzelfde); zachte punten van het ophalen blijven staan.
function betaalHercontrole(B, b, regels) {
  if (b.c.bron !== 'runoutput') return { hard: ['onleesbaar'], zacht: [] };   // nog van de oude SEPA-route: wacht op de volgende ronde
  if (regels.length !== b.l.aantal) return { hard: ['regels_gewist'], zacht: b.c.zacht || [] };
  // wv3917 (2C15): 'dubbel' (gedeelde rekening) is sinds 22-11 zacht; een oude bewaarde controle met dat harde punt telt tot de volgende lezing zacht
  const hard = (b.c.hard || []).filter(function (h) { return h !== 'dubbel'; }).concat(B.controleRegels(regels, b.l.status !== 'wacht_iban'));
  // review wv3232 ronde 4 MOET 1: alleen een lijst die de laatste 2 dagen nog tegen Nmbrs is nagekeken (bedragen én IBAN's) mag een bestand geven
  if (!(Date.now() - Date.parse(b.l.opgehaald) <= BETAAL_VERS_MS)) hard.push('verouderd');
  return { hard: [...new Set(hard)], zacht: [...new Set((b.c.zacht || []).concat(B.zachtRegels(regels, b.l.status !== 'wacht_iban')))] };
}
function kindBetaallijst(invoer, dir) {
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: true, lijsten: [] };
  const B = require('./nmbrs-betaal.js');
  const d = db(dir);
  try {
    betaalBewaar(d);
    const grens = new Date(Date.now() - BETAAL_BEWAAR_DAGEN * 86400000).toISOString();
    // wv3232: alleen lijsten van deze route (rijen van de oude SEPA-route niet tonen)
    const runs = lid(d, "select run from betaallijst where coalesce(opgehaald, gewijzigd) >= ? and json_extract(controle, '$.bron') = 'runoutput' order by coalesce(opgehaald, gewijzigd) desc limit 12", [grens]).map(function (r) { return r.run; });
    const lijsten = runs.map(function (id) {
      const b = betaalRun(d, id); if (!b) return null;
      const ruw = betaalRegels(d, id);
      const regels = ruw.map(function (r) { return { naam: r.naam, iban4: r.iban ? '…' + String(r.iban).slice(-4) : '—', centen: r.centen }; });
      const h = b.l.status === 'klaar' || b.l.status === 'wacht_iban' ? betaalHercontrole(B, b, ruw) : { hard: b.c.hard || [], zacht: b.c.zacht || [] };
      // wv3917: zacht = met namen en laatste 4 cijfers voor de app; zacht_kort = zonder namen, voor de melding
      return { run: id, jaar: b.run.year, nummer: b.run.number, periode: B.maandTekst(b.run, b.c.periode_soort), aangemaakt: b.run.createdAt, status: b.l.status,
        opgehaald: b.l.opgehaald, aantal: b.l.aantal, totaal_centen: b.l.totaal_centen, netto_centen: b.c.netto_centen == null ? null : b.c.netto_centen,
        medewerkers_run: b.l.medewerkers_run, definitief: b.c.definitief === true, gewijzigd: b.c.gewijzigd === true,
        hard: h.hard.map(function (x) { return B.UITLEG[x] || x; }), zacht: B.zachtDetail(h.zacht, ruw, betaalAfgekeurd(d, id)), zacht_kort: h.zacht.map(function (x) { return B.UITLEG[x] || x; }),
        ophalen: b.c.ophalen || null, gemeld: b.l.gemeld, gedownload: b.l.gedownload, regels: regels, versie: betaalVersie(b) };
    }).filter(Boolean);
    return { ok: true, lijsten: lijsten };
  } finally { d.close(); }
}
function kindBetaalbestand(invoer, dir) {
  const B = require('./nmbrs-betaal.js');
  if (!idVan(invoer.run)) return { ok: false, code: 'invoer', fout: 'run ontbreekt' };
  const formaat = invoer.formaat == null ? 'xml' : invoer.formaat;
  if (formaat !== 'csv' && formaat !== 'xml') return { ok: false, code: 'invoer', fout: 'formaat csv of xml' };
  const d = db(dir);
  // review wv3232 ronde 2 MOET 2: lijst lezen, regels lezen en terugschrijven in één schrijftransactie (een ronde wacht zolang)
  let klaar = false;
  try {
    d.exec('begin immediate');
    const u = betaalBestandIn(d, B, invoer, formaat);
    d.exec('commit'); klaar = true;
    return u;
  } finally { if (!klaar) { try { d.exec('rollback'); } catch (e) {} } d.close(); }
}
function betaalBestandIn(d, B, invoer, formaat) {
  {
    const b = betaalRun(d, invoer.run);
    if (!b) return { ok: false, code: 'onbekend', fout: 'deze loonrun heeft geen betaallijst' };
    if (invoer.versie !== betaalVersie(b)) return { ok: false, code: 'versie', fout: 'de lijst is intussen bijgewerkt; open hem opnieuw en kijk hem na' };
    if (b.l.status === 'wacht_iban') return { ok: false, code: 'controle', fout: 'de rekeningnummers mag Socev nog niet uit Nmbrs lezen; geef Nmbrs eerst opnieuw toestemming' };
    if (b.l.status !== 'klaar') return { ok: false, code: 'controle', fout: 'deze betaallijst is niet klaar (' + b.l.status + ')' };
    betaalBewaar(d);
    const regels = betaalRegels(d, invoer.run);
    if (regels.length !== b.l.aantal) return { ok: false, code: 'controle', fout: 'de regels zijn er niet meer (na 60 dagen gewist); wacht op de volgende ronde of vraag de machinekamer' };
    const c = betaalHercontrole(B, b, regels);
    const a = { run: b.run, periode_soort: b.c.periode_soort, regels: regels, controle: c, pot: invoer.pot || {}, datum: invoer.datum, vandaag: invoer.vandaag,
      msg_hex: invoer.msg_hex, cre_dt_tm: invoer.cre_dt_tm, bewust: invoer.bewust === true };
    const u = formaat === 'csv' ? B.csvBestand(a) : B.bestand(a);
    if (u.ok) {
      // review wv3232 MOET 3: een geslaagde download (zachte punten bewust gezien) sluit het punt 'gewijzigd sinds je vorige download'
      const cj = Object.assign({}, b.c); delete cj.wijziging_open; cj.zacht = (cj.zacht || []).filter(function (z) { return z !== 'gewijzigd_na_download'; });
      d.prepare('update betaallijst set gedownload = ?, controle = ? where run = ?').run(new Date().toISOString(), JSON.stringify(cj), invoer.run);
    }
    return u;
  }
}
function kindBetaalgemeld(invoer, dir) {
  const d = db(dir);
  try {
    const zet = d.prepare('update betaallijst set gemeld = ? where run = ? and gemeld is null');
    let n = 0; (Array.isArray(invoer.runs) ? invoer.runs : []).slice(0, 20).forEach(function (r) { if (idVan(r)) n += Number(zet.run(new Date().toISOString(), r).changes); });
    return { ok: true, gemeld: n };
  } finally { d.close(); }
}
// ── wv4470: live opvragen — alles wat Nmbrs leest (alleen lezen) ───────────────────────────────────────────────────────────────────
// WAAROM. David 1-12-2026 08:19 (knop-Ja 36cd0cf5, "Ja, en bouw door"): "de Nmbrs-koppeling in één keer volledig maken, zodat je alles kunt
// opvragen wat Nmbrs heeft (alleen lezen)"; aanleiding 08:15 "Kun je het niet uitvragen bij Nmbrs?" (een adres). Bouwplan: vault
// 01_Ontwikkeling/Nmbrs - alles opvragen (bouwplan 1-12-2026).md.
// HOE. De dagronde (kindLees) en wat er in nmbrs.sqlite komt veranderen NIET: daar blijven PADEN_GET en de veldfilter kies(). Alleen het
// kindproces 'vraag' zet VRAAG en mag dan elk GET-eindpunt uit de Nmbrs-spec (CATALOGUS: 87 stuks, 1-12-2026 uit de operations-API van het
// portaal), met precies de queryparameters die de spec per eindpunt noemt, plus /api/documents/{taskId} voor een taak die dit proces zelf
// kreeg. Het antwoord gaat ongefilterd terug naar de vrager en wordt nergens bewaard (geen bestand, geen log; server.js logt alleen
// eindpunt, status en aantal). Schrijven blijft dicht: roep() kent alleen GET op api.nmbrsapp.com en POST op token/revocation.
// [pad zonder /api, queryparameters volgens de spec, verplichte queryparameters, naam in de spec]
const CATALOGUS = [
  ['/debtors/{debtorId}/absencecasemanagers', ["pageNumber", "pageSize"], [], 'Get absence case managers'],
  ['/debtors/{debtorId}/accountantcontact', ["pageNumber", "pageSize"], [], 'Get accountant contact persons'],
  ['/companies/{companyId}/employees/addresses', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get addresses history'],
  ['/employees/{employeeId}', ["pageNumber", "pageSize"], [], 'Get an employee'],
  ['/companies/{companyId}/employees/bankaccounts', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get bank accounts history'],
  ['/companies/{companyId}/runs/{payrollRunId}/wagecodes/xml', ["year", "wageCodes"], [], 'Get calculated wage components by payroll run'],
  ['/companies/{companyId}/addresses', ["pageNumber", "pageSize"], [], 'Get company addresses history'],
  ['/companies/{companyId}/bankaccounts', ["pageNumber", "pageSize"], [], 'Get company bank accounts history'],
  ['/companies/{companyId}/contactpersons', ["pageNumber", "pageSize"], [], 'Get company contact persons'],
  ['/companies/{companyId}/costCenters', ["pageSize", "pageNumber"], [], 'Get company cost centers'],
  ['/companies/{companyId}/costUnits', ["pageSize", "pageNumber"], [], 'Get company cost units'],
  ['/companies/{companyId}/period', [], [], 'Get company current period'],
  ['/companies/{companyId}/fixedwagecomponents', ["pageNumber", "pageSize", "createdFrom", "year", "period"], [], 'Get company fixed wagecomponents history'],
  ['/companies/{companyId}/hourcodes', ["pageNumber", "pageSize"], [], 'Get company hour codes'],
  ['/companies/{companyId}/runs/{payrollRunId}/journals', ["year"], ["year"], 'Get company journals'],
  ['/companies/{companyId}/runs/{payrollRunId}/journalscostcenterunit', ["year"], ["year"], 'Get company journals by cost center/ cost unit'],
  ['/companies/{companyId}/runs/{payrollRunId}/journalscostcenter', ["year"], ["year"], 'Get company journals by cost centers'],
  ['/companies/{companyId}/runs/{payrollRunId}/journalsdepartment', ["year"], ["year"], 'Get company journals by department'],
  ['/companies/{companyId}/runs/{payrollRunId}/journalsemployee', ["year"], ["year"], 'Get company journals by employee'],
  ['/companies/{companyId}/leaveGroups', ["pageNumber", "pageSize"], [], 'Get company leave groups'],
  ['/companies', ["pageNumber", "pageSize"], [], 'Get company list'],
  ['/debtors/{debtorId}/companies', ["pageNumber", "pageSize"], [], 'Get company list by debtor'],
  ['/companies/{companyId}/runs', ["pageSize", "pageNumber", "year"], [], 'Get company payroll runs'],
  ['/companies/{companyId}/payrollworkflow', ["year", "period"], [], 'Get company payroll workflow'],
  ['/companies/{companyId}/pensionexport', ["pageSize", "pageNumber", "year"], [], 'Get company pension exports'],
  ['/companies/{companyId}/salarytables', ["pageNumber", "pageSize"], [], 'Get company salary table history'],
  ['/companies/{companyId}/schedules', ["pageSize", "pageNumber", "year", "period"], [], 'Get company schedules history'],
  ['/companies/{companyId}/svwsettings', ["period", "year", "pageSize", "pageNumber", "createdFrom"], [], 'Get company SVW settings'],
  ['/companies/{companyId}/variablewagecomponents', ["pageNumber", "pageSize", "createdFrom", "year"], [], 'Get company variable wagecomponents history'],
  ['/companies/{companyId}/wagemodels', ["pageNumber", "pageSize", "period", "year"], [], 'Get company wage models'],
  ['/companies/{companyId}/wagetaxes', ["pageSize", "pageNumber", "year"], [], 'Get company wage taxes'],
  ['/companies/{companyId}/workcost', ["pageSize", "pageNumber", "year"], [], 'Get company work-related costs scheme'],
  ['/companies/{companyId}/employees/contracts', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get contracts history'],
  ['/companies/{companyId}/employees/costcenters', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get cost centers history'],
  ['/companies/{companyId}/employees/costperhour', ["pageNumber", "pageSize", "employeeId", "year", "period"], [], 'Get cost per hour'],
  ['/countries', ["pageNumber", "pageSize"], [], 'Get country codes'],
  ['/debtors/info', ["pageNumber", "pageSize"], [], 'Get debtor info'],
  ['/debtors', ["pageNumber", "pageSize"], [], 'Get debtor list'],
  ['/debtors/{debtorId}/tags', ["pageNumber", "pageSize"], [], 'Get debtor tags'],
  ['/companies/{companyId}/defaultTemplates', ["pageSize", "pageNumber"], [], 'Get default employee templates'],
  ['/debtors/{debtorId}/departments', ["pageNumber", "pageSize"], [], 'Get departments'],
  ['/employees/{employeeId}/annualstatement', ["year"], [], 'Get employee annual statement'],
  ['/employees/{employeeId}/documents/folders', [], [], 'Get employee document folders'],
  ['/employees/{employeeId}/documents/types', [], [], 'Get employee document types'],
  ['/companies/{companyId}/employees/labouragreementsettings', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employee labour agreement settings history'],
  ['/companies/{companyId}/employees/leasecars', ["pageNumber", "pageSize", "createdFrom", "changedFrom", "employeeId"], [], 'Get employee lease cars history'],
  ['/companies/{companyId}/employees', ["pageNumber", "pageSize", "employeeType", "employeeId", "createdFrom"], [], 'Get employee list'],
  ['/companies/{companyId}/employees/parentalleave', ["pageNumber", "pageSize", "createdFrom", "employeeId", "year"], [], 'Get employee parental leave history'],
  ['/employees/{employeeId}/payslipperperiod', ["period", "year"], [], 'Get employee payslip per period'],
  ['/employees/{employeeId}/payslipperrun', ["companyId", "payrollRunId", "year"], ["companyId", "payrollRunId", "year"], 'Get employee payslip per run'],
  ['/companies/{companyId}/employees/wagetaxsettings', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employee wage tax settings history'],
  ['/companies/{companyId}/employees/absences', ["pageNumber", "pageSize", "changedFrom", "createdFrom", "employeeId"], [], 'Get employees absences history'],
  ['/companies/{companyId}/employees/children', ["pageNumber", "pageSize", "employeeId"], [], 'Get employees children'],
  ['/companies/{companyId}/employees/departments', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employees departments history'],
  ['/companies/{companyId}/employees/extraFields', ["pageNumber", "pageSize", "extraFieldType"], [], 'Get employees extra fields'],
  ['/companies/{companyId}/employees/functions', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employees functions history'],
  ['/companies/{companyId}/employees/personalinfo', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employees history'],
  ['/companies/{companyId}/runs/{payrollRunId}/employees', ["pageNumber", "pageSize", "year"], [], 'Get employees in payroll run'],
  ['/companies/{companyId}/employees/leaveBalances', ["pageNumber", "pageSize", "employeeId", "leaveGroupId"], [], 'Get employees leave balances'],
  ['/companies/{companyId}/employees/managers', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get employees managers history'],
  ['/companies/{companyId}/employees/partner', ["pageNumber", "pageSize", "employeeId"], [], 'Get employees partner information'],
  ['/companies/{companyId}/employees/privateInfos', ["pageNumber", "pageSize", "createdFrom"], [], 'Get employees private information history'],
  ['/companies/{companyId}/employees/useraccounts', ["pageNumber", "pageSize"], [], 'Get employees user accounts'],
  ['/companies/{companyId}/employees/employments', ["pageNumber", "pageSize", "createdFrom", "employeeId", "changedFrom"], [], 'Get employments history'],
  ['/debtors/endcontractreasons/{Year}', ["pageNumber", "pageSize"], [], 'Get end contract reasons'],
  ['/companies/{companyId}/extrafieldSettings', ["pageNumber", "pageSize"], [], 'Get extra field settings'],
  ['/employees/{employeeId}/fixedhours', ["year", "period", "pageNumber", "pageSize", "createdFrom"], [], 'Get fixed hours per employee'],
  ['/companies/{companyId}/employees/fixedWageComponents', ["pageNumber", "pageSize", "createdFrom", "employeeId", "period", "year"], [], 'Get fixed wage components'],
  ['/employees/{employeeId}/fixeddays', ["year", "period", "pageNumber", "pageSize"], [], 'Get fixed worked days per employee'],
  ['/debtors/{debtorId}/functions', ["pageNumber", "pageSize"], [], 'Get functions'],
  ['/companies/{companyId}/employees/leaverequests', ["pageNumber", "pageSize", "changedFrom", "employeeId", "year", "status", "type", "leaveGroupId"], [], 'Get leave requests history'],
  ['/debtors/{debtorId}/managers', ["pageNumber", "pageSize"], [], 'Get managers'],
  ['/debtors/{debtorId}/managers/useraccounts', ["pageNumber", "pageSize"], [], 'Get managers user accounts'],
  ['/companies/{companyId}/runs/{payrollRunId}/sepa', ["paymentDate", "year"], ["year"], 'Get payroll run SEPA'],
  ['/companies/{companyId}/runs/{payrollRunId}/payslips', ["year"], ["year"], 'Get payslips by payroll run (xml)'],
  ['/companies/{companyId}/employees/salaries', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get salaries history'],
  ['/companies/{companyId}/salarytable/{salaryTableVersionId}/content', ["pageNumber", "pageSize"], [], 'Get salary table content'],
  ['/salarytable/{salaryTableId}', ["pageNumber", "pageSize"], [], 'Get salary table versions'],
  ['/companies/{companyId}/employees/schedules', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get schedules history'],
  ['/subscription/{subscriptionName}/info', ["pageNumber", "pageSize"], [], 'Get subscription info'],
  ['/companies/{companyId}/employees/svwsettings', ["pageNumber", "pageSize", "createdFrom", "employeeId"], [], 'Get svw settings history'],
  ['/user/info', ["pageNumber", "pageSize"], [], 'Get user info'],
  ['/employees/{employeeId}/variablehours', ["year", "period", "pageNumber", "pageSize", "createdFrom"], [], 'Get variable hours per employee'],
  ['/companies/{companyId}/employees/variablewagecomponents', ["pageNumber", "pageSize", "createdFrom", "employeeId", "period", "year"], [], 'Get variable wagecomponents'],
  ['/employees/{employeeId}/variabledays', ["year", "period", "pageNumber", "pageSize"], [], 'Get variable worked days per employee'],
  ['/companies/{companyId}/wagetaxes/{wageTaxId}/sepa', ["paymentDate", "year"], ["year"], 'Get wage tax SEPA'],
  ['/companies/{companyId}/wagetaxes/{wageTaxId}/xml', [], [], 'Get wage tax XML'],
].map(function (x) {
  return { pad: x[0], q: x[1], verplicht: x[2], naam: x[3], params: (x[0].match(/\{(\w+)\}/g) || []).map(function (p) { return p.slice(1, -1); }),
    re: new RegExp('^/api' + x[0].replace(/\{\w+\}/g, G) + '$') };
});
const GRE = new RegExp('^' + G + '$');
const DATUM_Q = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const WOORD_Q = /^[A-Za-z_]{1,40}$/;
const Q_VRAAG_VORM = { pageNumber: /^[1-9]\d{0,2}$/, pageSize: /^(100|[1-9]\d?)$/, year: /^(19|20)\d\d$/, period: /^([1-9]|[1-4]\d|5[0-3])$/,
  createdFrom: DATUM_Q, changedFrom: DATUM_Q, paymentDate: DATUM_Q, employeeId: GRE, companyId: GRE, payrollRunId: GRE, leaveGroupId: GRE,
  wageCodes: /^\d{1,6}$/, employeeType: WOORD_Q, extraFieldType: WOORD_Q, status: WOORD_Q, type: WOORD_Q };
function vraagQueryToets(c, u) {
  const gezien = new Set();
  for (const [k, v] of u.searchParams) {
    const sl = k === 'wageCodes' ? k + '=' + v : k;
    if (c.q.indexOf(k) < 0 || !Q_VRAAG_VORM[k] || !Q_VRAAG_VORM[k].test(v) || gezien.has(sl)) throw new NmbrsFout('pad', 'queryparameter niet toegestaan (' + String(k).slice(0, 30) + ')');
    gezien.add(sl);
  }
  for (const k of c.verplicht) if (!u.searchParams.has(k)) throw new NmbrsFout('pad', 'queryparameter ' + k + ' ontbreekt');
  return u.href;
}
const TUSSEN = new Set(['van', 'de', 'der', 'den', 'vd', 'vander', 'v', 'd', 'het', 't', 'ter', 'ten', 'te', 'in', 'op', 'la', 'le', 'du', 'da', 'di', 'el', 'al', 'bin']);
function naamTokens(s) { return norm(s).split(' ').filter(function (t) { return t && !TUSSEN.has(t); }); }
// Eén medewerker op naam uit de eigen kopie: elk woord van de vraag (zonder tussenvoegsels; "vd" = "van de") is het begin van een woord
// in de naam. Meer treffers → lijst terug (de vrager kiest met params.employeeId).
function naamZoek(naam, dir) {
  const q = naamTokens(naam);
  if (!q.length || String(naam).length > 80) throw new NmbrsFout('invoer', 'naam (2–80 tekens) nodig');
  if (!fs.existsSync(path.join(dir, 'nmbrs.' + 'sqlite'))) return { ok: false, reden: 'naam', fout: 'nog geen eigen kopie van Nmbrs; geef params.employeeId' };
  const d = db(dir), { bedrijven, mw } = laad(d), nu = Date.now();
  d.close();
  const tr = Object.values(mw).filter(function (m) { const n = naamTokens(naamVan(m.info)); return q.every(function (t) { return n.some(function (w) { return w.indexOf(t) === 0; }); }); });
  const kort = function (m) { return { naam: naamVan(m.info), employeeId: m.id, companyId: m.bedrijf, bedrijf: (bedrijven[m.bedrijf] || {}).naam || null, in_dienst: inDienst(m, nu) }; };
  if (!tr.length) return { ok: false, reden: 'naam', fout: 'geen medewerker met die naam in de kopie van Nmbrs' };
  if (tr.length > 1) return { ok: false, reden: 'meerdere', fout: 'meer medewerkers met die naam; kies er één met params.employeeId en params.companyId', meerdere: tr.slice(0, 20).map(kort) };
  return Object.assign({ ok: true }, kort(tr[0]));
}
const VRAAG_MAX = 1800000;   // tekens JSON naar stdout (smalKind in server.js leest tot 2e6)
function vraagPast(o) { return JSON.stringify(o).length <= VRAAG_MAX; }
async function kindVraag(invoer, dir) {
  if (!TOKEN_VORM.test(String(invoer.access || '')) || typeof invoer.sub !== 'string' || !invoer.sub) throw new NmbrsFout('invoer', 'token ontbreekt');
  const c = CATALOGUS.find(function (x) { return x.pad === String(invoer.eindpunt || '').replace(/^\/api(?=\/)/, '').split('?')[0]; });
  if (!c) throw new NmbrsFout('eindpunt', 'onbekend eindpunt; {opdracht: eindpunten} geeft de lijst');
  const params = Object.assign({}, invoer.params && typeof invoer.params === 'object' ? invoer.params : {});
  const query = Object.assign({}, invoer.query && typeof invoer.query === 'object' ? invoer.query : {});
  let wie = null;
  if (invoer.naam != null) {
    wie = naamZoek(invoer.naam, dir);
    if (!wie.ok) return wie;
    if (params.employeeId == null) params.employeeId = wie.employeeId;
    if (params.companyId == null) params.companyId = wie.companyId;
    if (c.q.indexOf('employeeId') >= 0 && query.employeeId == null) query.employeeId = wie.employeeId;
    if (c.q.indexOf('companyId') >= 0 && query.companyId == null) query.companyId = wie.companyId;
  }
  let mist = null;
  const pad = '/api' + c.pad.replace(/\{(\w+)\}/g, function (_, n) { const w = params[n] == null ? '' : String(params[n]); if (!GRE.test(w)) mist = mist || n; return w; });
  if (mist) throw new NmbrsFout('invoer', 'params.' + mist + ' ontbreekt of heeft een vreemde vorm');
  const qs = new URLSearchParams();
  for (const k of Object.keys(query)) {
    if (c.q.indexOf(k) < 0) throw new NmbrsFout('invoer', 'query.' + String(k).slice(0, 30) + ' kent dit eindpunt niet (wel: ' + c.q.join(', ') + ')');
    (Array.isArray(query[k]) ? query[k] : [query[k]]).forEach(function (v) { qs.append(k, String(v)); });
  }
  VRAAG = true;
  try {
    const L = nieuweLezer(invoer.access, invoer.sub, false);
    const kop = { ok: true, eindpunt: c.pad, naam_spec: c.naam, medewerker: wie ? { naam: wie.naam, employeeId: wie.employeeId, bedrijf: wie.bedrijf } : undefined };
    const blader = c.q.indexOf('pageNumber') >= 0 && !qs.has('pageNumber');
    let lijst = null, r = null, paginas = 0, tpLaatst = null;
    for (let p = 1; p <= (blader ? MAX_PAGINAS : 1); p++) {
      if (blader) { qs.set('pageNumber', String(p)); if (!qs.has('pageSize')) qs.set('pageSize', '100'); }
      const s = qs.toString();
      r = await L.haal(pad + (s ? '?' + s : ''));
      paginas++;
      if (r.status !== 200) break;
      const data = r.j && Array.isArray(r.j.data) ? r.j.data : (Array.isArray(r.j) ? r.j : null);
      if (!blader || !data) break;
      lijst = (lijst || []).concat(data);
      const tp = r.j.pagination && Number(r.j.pagination.totalPages);
      tpLaatst = tp > 0 ? tp : null;
      if (!data.length || !(tp > p)) break;
    }
    if (r.status !== 200 && !(lijst && lijst.length)) {
      const uitleg = r.status === 403 ? 'geen recht (deze scope heeft de toestemming niet, of de login ziet dit bedrijf niet)' : r.status === 404 ? 'niet gevonden' : 'Nmbrs gaf een fout';
      return { ok: false, reden: 'http', status: r.status, eindpunt: c.pad, fout: 'Nmbrs: HTTP ' + r.status + ' — ' + uitleg, nmbrs: r.j && vraagPast(r.j) && JSON.stringify(r.j).length < 4000 ? r.j : undefined };
    }
    // Een taak (journalen, loonstroken, jaaropgave, run output, SEPA, loonaangifte): afwachten en het document geven
    if (!lijst && r.j && idVan(r.j.taskId) && Object.keys(r.j).length <= 4) {
      TAKEN.add(r.j.taskId);
      for (let i = 0; i < 12; i++) {
        await slaap(PAUZE_MS * 5 * (i + 1));
        const d = await L.haal('/api/documents/' + r.j.taskId, true);
        if (d.status === 202 || (d.status === 200 && d.buf && d.buf.length === 0)) continue;
        if (d.status !== 200 || !d.buf) return Object.assign(kop, { ok: false, reden: 'document', fout: 'document: HTTP ' + d.status + (d.groot ? ' (groter dan 8 MB)' : '') });
        const B = require('./nmbrs-betaal.js');
        const o = B.ontpak(d.buf, d.ct);
        if (o.tekst != null) {
          const doc = Object.assign(kop, { soort: 'document', ct: d.ct, bytes: d.buf.length, tekst: o.tekst });
          if (vraagPast(doc)) return doc;
          // review wv4470 MOET 2: toetsen ná serialisatie (aanhalingstekens en regeleinden worden langer)
          let n = Math.min(o.tekst.length, VRAAG_MAX);
          while (n > 0 && !vraagPast(Object.assign({}, doc, { tekst: o.tekst.slice(0, n), afgekapt: true, tekens: o.tekst.length, uitleg: 'te groot voor één antwoord: alleen het begin; vraag het per medewerker of per run' }))) n = Math.floor(n * 0.8);
          return Object.assign(doc, { tekst: o.tekst.slice(0, n), afgekapt: true, tekens: o.tekst.length, uitleg: 'te groot voor één antwoord: alleen het begin; vraag het per medewerker of per run' });
        }
        const b64 = d.buf.toString('base64');
        if (b64.length > VRAAG_MAX - 2000) return Object.assign(kop, { soort: 'document', ct: d.ct, bytes: d.buf.length, afgekapt: true, uitleg: 'binair document te groot voor één antwoord' });
        return Object.assign(kop, { soort: 'document', ct: d.ct, bytes: d.buf.length, base64: b64 });
      }
      return Object.assign(kop, { ok: false, reden: 'document', fout: 'document nog niet klaar na 12 pogingen; probeer het straks opnieuw' });
    }
    let data = lijst || (r.j && Array.isArray(r.j.data) && !r.j.taskId ? r.j.data : r.j);
    // op naam en het eindpunt filtert zelf niet op medewerker: alleen de regels van die medewerker
    if (wie && Array.isArray(data) && c.params.indexOf('employeeId') < 0 && c.q.indexOf('employeeId') < 0 && data.some(function (x) { return x && x.employeeId; })) {
      data = data.filter(function (x) { return x && x.employeeId === wie.employeeId; });
      kop.gefilterd_op_medewerker = true;
    }
    const uit = Object.assign(kop, { status: r.status, paginas: paginas, aantal: Array.isArray(data) ? data.length : undefined, data: data });
    if (lijst && r.status !== 200) Object.assign(uit, { onvolledig: true, fout: 'pagina ' + paginas + ' gaf HTTP ' + r.status });
    // review wv4470 MOET 1: grens van MAX_PAGINAS bereikt terwijl Nmbrs meer pagina's meldt
    else if (lijst && tpLaatst > paginas) Object.assign(uit, { onvolledig: true, totaal_paginas: tpLaatst, fout: 'alleen de eerste ' + paginas + ' van ' + tpLaatst + ' pagina\'s; vraag verder met query.pageNumber' });
    if (!vraagPast(uit)) {
      if (!Array.isArray(data)) return Object.assign(kop, { ok: false, reden: 'groot', fout: 'antwoord te groot voor één keer; vraag het smaller (medewerker, jaar, periode)' });
      let n = data.length;
      while (n > 0 && !vraagPast(Object.assign({}, uit, { data: data.slice(0, n) }))) n = Math.floor(n * 0.8);
      Object.assign(uit, { data: data.slice(0, n), afgekapt: true, totaal: data.length, aantal: n, uitleg: 'te groot voor één antwoord: alleen de eerste ' + n + ' van ' + data.length + '; vraag het per medewerker (naam of query.employeeId) of met query.pageNumber' });
    }
    return uit;
  } finally { VRAAG = false; }
}
function kindEindpunten() {
  return { ok: true, aantal: CATALOGUS.length, eindpunten: CATALOGUS.map(function (c) { return { eindpunt: c.pad, naam: c.naam, params: c.params, query: c.q, verplicht: c.verplicht.length ? c.verplicht : undefined }; }) };
}

async function kind(opdracht, invoer, dir) {
  if (opdracht === 'vraag') return kindVraag(invoer, dir);   // wv4470
  if (opdracht === 'eindpunten') return kindEindpunten();
  if (opdracht === 'betaallijst') return kindBetaallijst(invoer, dir);   // wv3208
  if (opdracht === 'betaalbestand') return kindBetaalbestand(invoer, dir);
  if (opdracht === 'betaalgemeld') return kindBetaalgemeld(invoer, dir);
  if (opdracht === 'stand') return kindStand(dir);
  if (opdracht === 'laad') return kindLaad(invoer, dir);   // wv3662
  if (opdracht === 'laadgemeld') return kindLaadGemeld(invoer, dir);
  if (opdracht === 'pot') return kindPot(dir);
  if (opdracht === 'pma') return kindPma(dir);   // wv3047
  if (opdracht === 'signalen') return kindSignalen(invoer, dir);
  if (opdracht === 'gemeld') return kindGemeld(invoer, dir);
  if (opdracht === 'persoon') return kindPersoon(invoer, dir);
  if (opdracht === 'koppel') return kindKoppel(invoer, dir);
  if (opdracht === 'instel') return kindInstel(invoer, dir);
  if (opdracht === 'vault') return kindVault(invoer, dir);
  if (opdracht === 'ronde') return kindLees(invoer, dir, false);
  if (opdracht === 'peil') return kindLees(invoer, dir, true);
  if (opdracht !== 'wissel' && opdracht !== 'ververs' && opdracht !== 'intrek') throw new NmbrsFout('opdracht', 'opdracht: wissel, ververs, intrek, ronde, peil, vraag, eindpunten, stand, signalen, gemeld, persoon, koppel, instel');
  const id = String(invoer.client_id || ''), geheim = String(invoer.client_secret || '');
  if (!id || !geheim) throw new NmbrsFout('sleutel', 'client-id of -secret ontbreekt');
  if (opdracht === 'intrek') {
    if (!TOKEN_VORM.test(String(invoer.refresh || ''))) throw new NmbrsFout('invoer', 'refresh token ontbreekt');
    return { ok: await intrek(id, geheim, invoer.refresh, 'refresh_token') };
  }
  let form;
  if (opdracht === 'wissel') {
    if (typeof invoer.code !== 'string' || !/^[\x21-\x7e]{1,2000}$/.test(invoer.code) || !/^[A-Za-z0-9_-]{43,128}$/.test(String(invoer.verifier || ''))) throw new NmbrsFout('invoer', 'code of verifier ongeldig');
    form = { grant_type: 'authorization_code', code: invoer.code, redirect_uri: REDIRECT, code_verifier: invoer.verifier };
  } else {
    if (!TOKEN_VORM.test(String(invoer.refresh || ''))) throw new NmbrsFout('invoer', 'refresh token ontbreekt');
    form = { grant_type: 'refresh_token', refresh_token: invoer.refresh };
  }
  const t = await tokenVraag(form, id, geheim);
  const refresh = t.refresh || (opdracht === 'ververs' ? invoer.refresh : null);
  if (refresh) noodSchrijf(dir, refresh);   // vóór stdout
  return { ok: true, _access: t.access, _refresh: refresh, verloopt_s: t.verloopt_s, nieuw_refresh: !!t.refresh, doc: t.doc === true, bank: t.bank === true, vol: t.vol === true };
}

if (require.main === module) {
  const dir = process.env.NMBRS_DIR || '/opt/data/nmbrs';
  let invoer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', function (c) { if (invoer.length < 2e6) invoer += c; });
  process.stdin.on('end', function () {
    let j = {};
    try { j = invoer.trim() ? JSON.parse(invoer) : {}; } catch (e) { j = {}; }
    kind(String(process.argv[2] || ''), j, dir).then(function (u) { process.stdout.write(JSON.stringify(u) + '\n'); },
      function (e) { process.stdout.write(JSON.stringify({ ok: false, reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200) }) + '\n'); process.exitCode = 1; });
  });
}

module.exports = { SCOPES, SCOPES_BASIS, SCOPES_DOC, SCOPES_BANK, SCOPES_V13, SCOPES_V14, SCOPES_EXTRA, CATALOGUS, vraag, naamZoek, REDIRECT, linkMaak, stateOpen, stateNeem, ronde, terug, slotNeem, slotLos, noodLees, noodSchrijf, noodWis, doodLees, doodZet, verzoekToets, kies, scopesExact,
  dgaRonde, nieuweLezer, db, kindLaad, kindLaadGemeld,   // wv3662 (toets)
  sha, xmlBoom, journaalRegels, standDag, ibanKeuze, signalenBereken, caoBlokken, periodeStart, NmbrsFout, vaultBereken, blokZet, vaultPadGoed, BLOK_BEGIN, BLOK_EIND, dagUren };
