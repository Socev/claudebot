'use strict';
/*
 * homey.js — Homey (Athom) via de officiële MCP-server mcp.athom.com, alleen lezen (wv3460, 19-11-2026).
 *
 * WAAROM. David sloot op 19-11 een Homey Energy Dongle aan op de slimme meter thuis (Blaricum) en vroeg "kun je koppelen met Homey?".
 * De pod staat in Leusden (geen LAN), dus alleen een cloudroute werkt. Gemeten 19-11: mcp.athom.com is een MCP-server over HTTP met
 * OAuth (authorization_code + refresh_token, dynamische clientregistratie, client_secret_basic, response_mode form_post; PKCE wordt
 * niet doorgegeven). De client is op 19-11 dynamisch geregistreerd (kluis homey_mcp_client_id, homey_mcp_client_secret; Davids Ja op
 * de kaart van wv3460). Athom publiceert geen toollijst: die meten we pas na Davids inlog (opdracht meet = tools/list).
 *
 * TWEE ROLLEN IN ÉÉN BESTAND (zelfde opzet als tibber-data.js).
 *  1. Module voor server.js (require): inloglink maken (state, eenmalig, 72 uur), state innemen, en de ronde regisseren (slot,
 *     noodkopie, kluis vooraf, verversen, nieuw refresh token duurzaam opslaan, pas dan meten). De kluis zit in server.js (deps).
 *  2. Kindproces (node homey.js <opdracht>): de enige plek die Athom aanroept. Opdrachten: wissel (code → tokens), ververs
 *     (refresh → tokens), meet (MCP initialize + tools/list; de lijst naar HOMEY_DIR/tools.json), stand (lokaal).
 *
 * ALLEEN LEZEN, HARD. Eén fetch, in roep(), altijd eerst door verzoekToets: POST alleen op /oauth2/token of op het MCP-adres, en op
 * het MCP-adres alleen de JSON-RPC-methoden initialize, notifications/initialized, tools/list en tools/call. tools/call alleen via
 * leesToets (wv3462): de vaste leeslijst list_devices (zonder argumenten) en get_insights_log_entries_number (precies logId +
 * resolution 'lastHour', logId alleen fasestroom/-vermogen of energy_power van één apparaat). Geen schakelen, geen Flow, Mood of
 * variabele, geen ander argument (ook geen homeyId: Athom neemt dan de eerste Homey). Redirects uit. Toetsbasis alleen 127.0.0.1.
 *
 * FASEMETING (wv3462, 20-11-2026). Gemeten 20-11: de Homey Energy Dongle geeft per fase stroom (A, hele getallen), vermogen (W) en
 * belasting (%, t.o.v. de hoofdzekering 25 A); Insights 'lastHour' = één waarde per 5 s (720 punten); 'last24Hours' = 5 min en faalt
 * bij Athom zodra er één lege waarde in zit (MCP -32602, o.a. van vóór de aansluiting). Daarom: opdracht lees, één keer per uur (de
 * pod-tik), het laatste uur van 3 × stroom + 3 × vermogen per fase en het laadpaalvermogen, per minuut de hoogste waarde naar
 * HOMEY_DIR/meting/<dag>.json (overlap vloeit samen). Plus de meterstanden van de dongle en de laadpaalstand uit list_devices.
 * Alleen getallen en apparaat-id's; geen namen van apparaten, zones of personen (list_devices bevat die wel: blijft in het kind).
 *
 * OPSLAG. HOMEY_DIR (700): states.json (sha256 van de state, 72 uur, eenmalig), refresh.nood (alleen tussen verversen en kluis),
 * dood.json (sha van een dood token), ronde.lock, tools.json (namen, korte omschrijving, hints, invoerveldnamen; geen tokens),
 * meting/<JJJJ-MM-DD>.json (per minuut [A1,A2,A3,W1,W2,W3,Wtotaal,Wlaadpaal], standen, laadpaal; 600), dongle.json (het vaste
 * dongle-id, wv3482), huis-tijden.sqlite (wv5456: tijden van sensoren, deuren, lampen en persoon buiten). Per fase per minuut de grootste absolute waarde met teken (wv3482); Wtotaal en laadpaal de hoogste.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const REDIRECT = 'https://bank.socev.dev/homey/terug';
const UA = 'Socev/1.0';
const STATE_MS = 72 * 3600 * 1000;
const SLOT_OUD_MS = 15 * 60 * 1000;
const PAUZE_MS = process.env.HOMEY_PAUZE_MS != null ? Number(process.env.HOMEY_PAUZE_MS) : 400;
function basis(v, echt) {
  if (!v) return echt;
  if (/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(v)) return v;
  throw new Error('toetsbasis alleen op 127.0.0.1');
}
const BASIS = basis(process.env.HOMEY_BASIS, 'https://mcp.athom.com');
const TOKEN_PAD = '/oauth2/token';
const MCP_PAD = '/';
const AUTHORIZE = 'https://mcp.athom.com/oauth2/authorise';
const METHODEN = new Set(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
const LEESLIJST = Object.freeze(['list_devices', 'get_insights_log_entries_number']);
const RESOLUTIE = 'lastHour';
const STEKKER_RESOLUTIES = Object.freeze(['today', 'yesterday', 'last7Days', 'last31Days']);   // wv5444: alleen voor energy_power (meetstekkers)
const LOG_VORM = /^homey:device:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(measure_current\.phase[123]|measure_power\.phase[123]|energy_power)$/;
const PROTOCOL = '2025-06-18';

class HomeyFout extends Error { constructor(reden, uitleg, status) { super(uitleg || reden); this.reden = reden; this.status = status || null; } }

// ── netwerk: alleen deze verzoeken ────────────────────────────────────────────────────────────────────────────────────
function verzoekToets(methode, url, rpc) {
  let u;
  try { u = new URL(url); } catch (e) { throw new HomeyFout('pad', 'Homey-adres niet toegestaan'); }
  if (methode !== 'POST' || u.username || u.password || u.hash || u.search || u.origin !== BASIS) throw new HomeyFout('pad', 'Homey-adres niet toegestaan');
  if (u.pathname === TOKEN_PAD) { if (rpc) throw new HomeyFout('pad', 'geen JSON-RPC op het tokenendpoint'); return u.href; }
  if (u.pathname !== MCP_PAD) throw new HomeyFout('pad', 'Homey-pad niet toegestaan');
  if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || !METHODEN.has(rpc.method)) throw new HomeyFout('pad', 'MCP-methode niet toegestaan');
  if (rpc.method === 'tools/call') {
    const n = rpc.params && rpc.params.name;
    if (flowModus && FLOW_SCHRIJFLIJST.indexOf(n) >= 0) flowToets(rpc.params);   // wv4826: flowtools alleen in een flow-opdracht van het kind
    else if (lampModus && LAMP_TOOLS.indexOf(n) >= 0) lampToets(rpc.params);   // wv4912: lamptools alleen in een lamp-opdracht van het kind
    else if (huisModus) huisToets(rpc.params);   // wv5456: tijden in huis, alleen lezen, alleen in de kindopdracht huis
    else leesToets(rpc.params);
  }
  return u.href;
}
// tools/call alleen met een naam uit LEESLIJST en precies deze argumentvorm (wv3462).
function gewoon(o) { return !!o && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype; }
function leesToets(p) {
  const nee = function () { throw new HomeyFout('pad', 'MCP-tool niet toegestaan'); };
  if (!gewoon(p) || Object.keys(p).sort().join(',') !== 'arguments,name' || LEESLIJST.indexOf(p.name) < 0 || !gewoon(p.arguments)) nee();
  const a = p.arguments, k = Object.keys(a).sort().join(',');
  if (p.name === 'list_devices') { if (k !== '') nee(); return true; }
  if (k !== 'logId,resolution' || typeof a.logId !== 'string' || !LOG_VORM.test(a.logId)) nee();
  if (a.resolution !== RESOLUTIE && !(STEKKER_RESOLUTIES.indexOf(a.resolution) >= 0 && /:energy_power$/.test(a.logId))) nee();
  return true;
}
function slaap(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
// SSE of JSON → het JSON-RPC-antwoord met dit id (of null)
function rpcUit(tekst, type, id) {
  const kandidaten = [];
  if (/text\/event-stream/i.test(type || '')) {
    String(tekst || '').split(/\r?\n\r?\n/).forEach(function (blok) {
      const data = blok.split(/\r?\n/).filter(function (r) { return r.indexOf('data:') === 0; }).map(function (r) { return r.slice(5).replace(/^ /, ''); }).join('\n');
      if (data) { try { kandidaten.push(JSON.parse(data)); } catch (e) {} }
    });
  } else { try { kandidaten.push(JSON.parse(tekst)); } catch (e) {} }
  const plat = [].concat.apply([], kandidaten.map(function (k) { return Array.isArray(k) ? k : [k]; }));
  return plat.find(function (k) { return k && typeof k === 'object' && k.id === id; }) || null;
}
// De enige netwerkaanroep. Herhalen alleen op 429/503 (token: refresh tokens kunnen eenmalig zijn), hooguit 4 pogingen.
async function roep(pad, o) {
  const doel = verzoekToets('POST', BASIS + pad, o.rpc);
  const headers = { 'User-Agent': UA };
  let body;
  if (o.rpc) {
    headers.Accept = 'application/json, text/event-stream'; headers['Content-Type'] = 'application/json';
    headers.Authorization = 'Bearer ' + o.token;
    if (o.sessie) headers['Mcp-Session-Id'] = o.sessie;
    if (o.rpc.method !== 'initialize') headers['MCP-Protocol-Version'] = o.protocol || PROTOCOL;
    body = JSON.stringify(o.rpc);
  } else {
    headers.Accept = 'application/json'; headers['Content-Type'] = 'application/x-www-form-urlencoded';
    headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(o.id) + ':' + encodeURIComponent(o.geheim)).toString('base64');
    body = new URLSearchParams(o.form).toString();
  }
  for (let poging = 1; ; poging++) {
    let r;
    try { r = await fetch(doel, { method: 'POST', headers: headers, body: body, redirect: 'error', signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw new HomeyFout('netwerk', 'Homey niet bereikbaar (' + String(e && e.name || 'fout').slice(0, 40) + ')'); }
    if ([429, 503].indexOf(r.status) >= 0 && poging < 4) {
      await r.text().catch(function () {});
      const ra = Number(r.headers.get('retry-after'));
      await slaap(ra > 0 && ra <= 60 ? (PAUZE_MS ? ra * 1000 : 0) : Math.random() * Math.min(10000, PAUZE_MS * 2 ** poging));
      continue;
    }
    const tekst = await r.text().catch(function () { return ''; });
    return { status: r.status, type: r.headers.get('content-type') || '', sessie: r.headers.get('mcp-session-id') || null, tekst: tekst.slice(0, 2e6) };
  }
}

// ── tokens ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TOKEN_VORM = /^[A-Za-z0-9._~+\/=-]{16,4096}$/;
async function tokenVraag(id, geheim, form) {
  const r = await roep(TOKEN_PAD, { id: id, geheim: geheim, form: form });
  let j = null; try { j = JSON.parse(r.tekst); } catch (e) {}
  const err = j && typeof j.error === 'string' ? j.error.replace(/[^a-z_]/g, '').slice(0, 40) : '';
  if (r.status === 400 && err === 'invalid_grant') throw new HomeyFout('grant', 'Homey: invalid_grant (verlopen, ingetrokken of al gebruikt)', 400);
  if (r.status === 400 || r.status === 401) throw new HomeyFout(err === 'invalid_client' || r.status === 401 ? 'client' : 'token', 'Homey-token: HTTP ' + r.status + (err ? ' ' + err : ''), r.status);
  if (r.status !== 200 || !j || typeof j.access_token !== 'string' || !TOKEN_VORM.test(j.access_token)) throw new HomeyFout('token', 'Homey-token: HTTP ' + r.status, r.status);
  const refresh = typeof j.refresh_token === 'string' && TOKEN_VORM.test(j.refresh_token) ? j.refresh_token : null;
  return { access: j.access_token, refresh: refresh, verloopt_s: Number(j.expires_in) || null, scope: typeof j.scope === 'string' ? j.scope.replace(/[^\w .:\/-]/g, '').slice(0, 200) : null };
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
function noodLees(dir) { try { const j = JSON.parse(fs.readFileSync(noodPad(dir), 'utf8')); return j && TOKEN_VORM.test(j.refresh || '') ? j : null; } catch (e) { return null; } }
function noodWis(dir) { try { fs.unlinkSync(noodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
function doodPad(dir) { return path.join(dir, 'dood.json'); }
function doodLees(dir) { try { const j = JSON.parse(fs.readFileSync(doodPad(dir), 'utf8')); return j && typeof j.token_sha === 'string' ? j : null; } catch (e) { return null; } }
function doodZet(dir, refresh) { const tmp = doodPad(dir) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ sinds: new Date().toISOString(), token_sha: sha(refresh) }), { mode: 0o600 }); fs.renameSync(tmp, doodPad(dir)); }
function doodWis(dir) { try { fs.unlinkSync(doodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }

// ── inloglink en state (server.js, geen netwerk) ──────────────────────────────────────────────────────────────────────
function sha(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function mapKlaar(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); }
function statesPad(dir) { return path.join(dir, 'states.json'); }
function statesLees(dir) { try { const j = JSON.parse(fs.readFileSync(statesPad(dir), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function statesSchrijf(dir, s) { const tmp = statesPad(dir) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, statesPad(dir)); }
function linkMaak(dir, clientId) {
  if (typeof clientId !== 'string' || !/^[\x21-\x7e]{4,200}$/.test(clientId)) throw new HomeyFout('sleutel', 'client-id ontbreekt of heeft een vreemde vorm');
  mapKlaar(dir);
  const state = crypto.randomBytes(32).toString('hex');
  const s = statesLees(dir), nu = Date.now();
  for (const k of Object.keys(s)) if (!s[k] || nu - Date.parse(s[k].sinds) > STATE_MS * 2) delete s[k];
  s[sha(state)] = { sinds: new Date(nu).toISOString() };
  statesSchrijf(dir, s);
  const q = new URLSearchParams({ response_type: 'code', response_mode: 'form_post', client_id: clientId, redirect_uri: REDIRECT, state: state });   // review ZOU 1; gemeten 19-11: 302 naar de Athom-inlog
  return { url: AUTHORIZE + '?' + q.toString(), geldig_tot: new Date(nu + STATE_MS).toISOString() };
}
function stateOpen(dir, state) {
  const w = statesLees(dir)[sha(state)];
  return !!(w && !w.verbruikt && Date.now() - Date.parse(w.sinds) <= STATE_MS);
}
function stateNeem(dir, state) {
  const s = statesLees(dir), k = sha(state), w = s[k];
  if (!w || w.verbruikt || Date.now() - Date.parse(w.sinds) > STATE_MS) return false;
  s[k] = { sinds: w.sinds, verbruikt: new Date().toISOString() };
  statesSchrijf(dir, s);
  return true;
}

// ── slot ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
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
      let w = null; try { w = JSON.parse(fs.readFileSync(slotPad(dir), 'utf8')); } catch (e2) {}
      // Onleesbaar slot (net aangemaakt, nog leeg): alleen oud als het bestand zelf ouder is dan SLOT_OUD_MS (review wv3460 MOET 1).
      let leeftijd = 0; try { leeftijd = Date.now() - fs.statSync(slotPad(dir)).mtimeMs; } catch (e2) { leeftijd = 0; }
      const oud = w ? (Date.now() - Date.parse(w.sinds) > SLOT_OUD_MS && !pidLeeft(Number(w.pid))) : leeftijd > SLOT_OUD_MS;
      if (!oud || i) return false;
      try { fs.unlinkSync(slotPad(dir)); } catch (e3) {}
    }
  }
  return false;
}
function slotLos(dir) { try { fs.unlinkSync(slotPad(dir)); } catch (e) {} }

// ── regie (server.js) ─────────────────────────────────────────────────────────────────────────────────────────────────
// deps: { dir, kluisLees() → {client_id, client_secret, refresh}, kluisZet(waarde) → sha256 teruggelezen, kind(opdracht, invoer) → {code, j}, wacht(ms) }
async function kluisBewaar(deps, waarde) {
  let laatste = null;
  for (let i = 0; i < 3; i++) {
    try { const h = await deps.kluisZet(waarde); if (h === sha(waarde)) return true; laatste = 'teruglezen gaf een andere waarde'; }
    catch (e) { laatste = String(e && e.message || e).slice(0, 120); }
    if (i < 2) await (deps.wacht || slaap)(1000 * 2 ** i);
  }
  throw new HomeyFout('kluis', 'nieuw token niet in de kluis: ' + laatste);
}
// wv4826: extra = { invoer (mee naar het kind), wachtMs (slot hooguit zo lang afwachten), voor() (onder het slot, vóór Athom: null = door,
// anders { reden, fout } en stoppen) }; soort uit FLOW_OPDRACHTEN = die kindopdracht.
async function slotWacht(dir, ms, wacht) {
  const tot = Date.now() + (ms || 0);
  for (;;) { if (slotNeem(dir)) return true; if (Date.now() >= tot) return false; await (wacht || slaap)(Math.min(1000, Math.max(50, tot - Date.now()))); }
}
async function ronde(deps, soort, extra) {
  const dir = deps.dir, uit = { ok: false, begin: new Date().toISOString() };
  if (!(extra && extra.wachtMs ? await slotWacht(dir, extra.wachtMs, deps.wacht) : slotNeem(dir))) return Object.assign(uit, { reden: 'bezig', fout: 'er loopt al een Homey-ronde' });
  try {
    if (extra && typeof extra.voor === 'function') { const v = await extra.voor(); if (v) return Object.assign(uit, v); }
    let k;
    try { k = await deps.kluisLees(); } catch (e) { return Object.assign(uit, { reden: 'kluis', fout: 'kluis niet bereikbaar; niets ververst' }); }
    if (!k || !k.client_id || !k.client_secret) return Object.assign(uit, { reden: 'sleutel', fout: 'client-id of -secret ontbreekt in de kluis' });
    let refresh = k.refresh || null;
    const nood = noodLees(dir);
    if (nood) { await kluisBewaar(deps, nood.refresh); noodWis(dir); refresh = nood.refresh; uit.nood_hersteld = true; }
    if (!refresh) return Object.assign(uit, { reden: 'toestemming', fout: 'nog geen inlog (homey_mcp_refresh ontbreekt)' });
    const dood = doodLees(dir);
    if (dood && dood.token_sha === sha(refresh)) return Object.assign(uit, { reden: 'dood', fout: 'koppeling dood sinds ' + String(dood.sinds).slice(0, 10) + '; wacht op een nieuwe inlog' });
    if (dood) doodWis(dir);
    const v = await deps.kind('ververs', { client_id: k.client_id, client_secret: k.client_secret, refresh: refresh });
    if (v.j && v.j.ok !== true && v.j.reden === 'grant') doodZet(dir, refresh);
    if (!v.j || v.j.ok !== true) return Object.assign(uit, { reden: (v.j && v.j.reden) || 'kind', fout: (v.j && v.j.fout) || 'verversen faalde (exit ' + v.code + ')' });
    const nieuw = v.j._refresh || null;
    if (nieuw && nieuw !== refresh) {
      try { await kluisBewaar(deps, nieuw); } catch (e) { return Object.assign(uit, { reden: 'kluis', fout: e.message, nood: true }); }
    }
    noodWis(dir);
    uit.geroteerd = !!(nieuw && nieuw !== refresh);
    uit.verloopt_s = v.j.verloopt_s || null;
    const flowOpdracht = FLOW_OPDRACHTEN.indexOf(soort) >= 0 || LAMP_OPDRACHTEN.indexOf(soort) >= 0;   // wv4912: lamp-lees/lamp-zet ook met invoer
    const metInvoer = flowOpdracht || soort === 'stekker' || soort === 'huis';   // wv5456: huis ook met invoer
    const r = await deps.kind(metInvoer ? soort : soort === 'lees' ? 'lees' : soort === 'nu' ? 'nu' : 'meet', Object.assign({}, metInvoer && extra && gewoon(extra.invoer) ? extra.invoer : {}, { access: v.j._access }));   // wv3586: nu = momentopname voor de App Energie
    const j = r.j || { ok: false, reden: 'kind', fout: 'meten gaf geen JSON (exit ' + r.code + ')' };   // wv3482: ook een gestopt kind heeft een reden
    return Object.assign(uit, j, { begin: uit.begin, geroteerd: uit.geroteerd, nood_hersteld: uit.nood_hersteld, verloopt_s: uit.verloopt_s });
  } catch (e) {
    return Object.assign(uit, { reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200), nood: e.reden === 'kluis' ? true : undefined });
  } finally { slotLos(dir); }
}
// Terugkeer na Davids inlog. → { status, soort: 'gekoppeld'|'dicht'|'mislukt'|'bezig', reden, nood }
async function terug(deps, state, code, fout) {
  const dir = deps.dir;
  if (!stateOpen(dir, state)) return { status: 404, soort: 'dicht' };
  if (!slotNeem(dir)) return { status: 503, soort: 'bezig' };
  try {
    if (!stateNeem(dir, state)) return { status: 404, soort: 'dicht' };
    if (fout) return { status: 200, soort: 'mislukt', reden: 'geweigerd' };
    let k;
    try { k = await deps.kluisLees(); } catch (e) { return { status: 502, soort: 'mislukt', reden: 'kluis' }; }
    if (!k || !k.client_id || !k.client_secret) return { status: 502, soort: 'mislukt', reden: 'sleutel' };
    const w = await deps.kind('wissel', { client_id: k.client_id, client_secret: k.client_secret, code: code });
    if (!w.j || w.j.ok !== true) return { status: 200, soort: 'mislukt', reden: (w.j && w.j.reden) || 'kind' };
    if (!w.j._refresh) return { status: 200, soort: 'mislukt', reden: 'geen refresh token' };
    try { await kluisBewaar(deps, w.j._refresh); }
    catch (e) { doodWis(dir); return { status: 200, soort: 'gekoppeld', reden: 'kluis', nood: true }; }
    noodWis(dir);
    doodWis(dir);
    return { status: 200, soort: 'gekoppeld', scope: w.j.scope || null };
  } finally { slotLos(dir); }
}

// ── kindopdrachten ────────────────────────────────────────────────────────────────────────────────────────────────────
function tekst(v, n) { return typeof v === 'string' ? v.replace(/[^\p{L}\p{N} .,:;()'"\/_+%°-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 40) : null; }
async function rpc(token, staat, methode, params, id) {
  const bericht = { jsonrpc: '2.0', method: methode };
  if (id != null) bericht.id = id;
  if (params) bericht.params = params;
  const r = await roep(MCP_PAD, { token: token, rpc: bericht, sessie: staat.sessie, protocol: staat.protocol });
  if (r.status === 401) throw new HomeyFout('token', 'MCP: 401 (token niet geldig)', 401);
  if (r.status === 403) throw new HomeyFout('scope', 'MCP: 403 (recht ontbreekt)', 403);
  if (id == null) { if (r.status >= 300) throw new HomeyFout('http', 'MCP ' + methode + ': HTTP ' + r.status, r.status); return null; }
  if (r.status !== 200) throw new HomeyFout('http', 'MCP ' + methode + ': HTTP ' + r.status, r.status);
  if (r.sessie && /^[\x21-\x7e]{1,200}$/.test(r.sessie)) staat.sessie = r.sessie;
  const a = rpcUit(r.tekst, r.type, id);
  if (!a) throw new HomeyFout('mcp', 'MCP ' + methode + ': geen antwoord met id ' + id);
  if (a.error) { const f = new HomeyFout('mcp', 'MCP ' + methode + ': fout ' + String(a.error.code || '') + ' ' + tekst(String(a.error.message || ''), 80)); f.rpcCode = a.error.code; throw f; }
  return a.result || {};
}
function toolKort(t) {
  const ann = t && t.annotations && typeof t.annotations === 'object' ? t.annotations : {};
  const props = t && t.inputSchema && t.inputSchema.properties && typeof t.inputSchema.properties === 'object' ? Object.keys(t.inputSchema.properties) : [];
  return { naam: tekst(t && t.name, 80), omschrijving: tekst(t && t.description, 300),
    alleen_lezen: ann.readOnlyHint === true ? true : ann.readOnlyHint === false ? false : null, destructief: ann.destructiveHint === true ? true : ann.destructiveHint === false ? false : null,
    invoer: props.slice(0, 20).map(function (p) { return tekst(p, 40); }) };
}
async function kindMeet(invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  const tools = [];
  let cursor = null, n = 2;
  do {
    const l = await rpc(token, staat, 'tools/list', cursor ? { cursor: cursor } : {}, n++);
    (Array.isArray(l.tools) ? l.tools : []).slice(0, 200).forEach(function (t) { if (tools.length < 300) tools.push(toolKort(t)); });
    cursor = typeof l.nextCursor === 'string' && l.nextCursor.length < 500 ? l.nextCursor : null;
  } while (cursor && n < 12);
  const uit = { ok: true, tijd: new Date().toISOString(), server: { naam: tekst(init.serverInfo && init.serverInfo.name, 60), versie: tekst(init.serverInfo && init.serverInfo.version, 30), protocol: staat.protocol },
    tools: tools.length, alleen_lezen: tools.filter(function (t) { return t.alleen_lezen === true; }).length };
  mapKlaar(dir);
  const p = path.join(dir, 'tools.json'), tmp = p + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Object.assign({}, uit, { lijst: tools }), null, 1), { mode: 0o600 });
  fs.renameSync(tmp, p);
  return uit;
}
// ── fasemeting (wv3462) ───────────────────────────────────────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FASE_CAPS = ['measure_current.phase1', 'measure_current.phase2', 'measure_current.phase3', 'measure_power.phase1', 'measure_power.phase2', 'measure_power.phase3'];
const NL = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function nlMinuut(t) { const s = NL.format(new Date(t)); return { dag: s.slice(0, 10), mm: s.slice(11, 16) }; }
function getal(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null; }
function hoogst(a, b) { return a == null ? b : b == null ? a : Math.max(a, b); }
// wv3482 (Fable-review energie, bevinding 7): per fase telt de grootste absolute waarde, met teken; -22 A (teruglevering) belast de
// zekering even zwaar als +22 A en mag niet achter +1 A verdwijnen. Bij gelijke grootte blijft de eerste staan.
function grootst(a, b) { return a == null ? b : b == null ? a : Math.abs(b) > Math.abs(a) ? b : a; }
function kolomMax(i) { return i < 6 ? grootst : hoogst; }   // [A1,A2,A3,W1,W2,W3] grootst; Wtotaal en laadpaal hoogst
function gestructureerd(res, sleutel) {
  const sc = res && res.structuredContent;
  if (res && res.isError) throw new HomeyFout('mcp', 'MCP-tool gaf een fout');
  if (!sc || !Array.isArray(sc[sleutel])) throw new HomeyFout('mcp', 'MCP-tool zonder ' + sleutel);
  return sc[sleutel];
}
// Kies uit list_devices de dongle en de laadpaal (type evcharger). Alleen id's en getallen gaan verder.
// wv3482 (bevinding 6): de dongle heeft alle zes fasewaarden ÉN een afnamestand (meter_power.imported); een 3-fase laadpaal of omvormer
// meldt wel fasewaarden maar geen netafname. Het gekozen id (vast, uit HOMEY_DIR/dongle.json) blijft gelden zolang het in de lijst staat.
function isDongle(d) { return !!(d && UUID.test(String(d.id)) && d.state && getal(d.state['meter_power.imported']) != null && FASE_CAPS.every(function (c) { return getal(d.state[c]) != null; })); }
function apparatenKies(devs, vast) {
  const vastDev = typeof vast === 'string' && UUID.test(vast) ? devs.find(function (d) { return d && d.id === vast; }) || null : null;
  const dongle = vastDev || devs.find(isDongle) || null;
  const laad = devs.find(function (d) { return d && UUID.test(String(d.id)) && d.type === 'evcharger' && d.state; }) || null;
  const st = function (d, c) { return d && d.state ? getal(d.state[c]) : null; };
  return {
    dongle: dongle ? dongle.id : null, laadpaal: laad ? laad.id : null, vast: !!vastDev,
    stand: dongle ? { import_kwh: st(dongle, 'meter_power.imported'), export_kwh: st(dongle, 'meter_power.exported'), import_vandaag_kwh: st(dongle, 'meter_power.imported_today'),
      export_vandaag_kwh: st(dongle, 'meter_power.exported_today'), tarief: st(dongle, 'current_tariff'), w: st(dongle, 'measure_power'),
      a: [1, 2, 3].map(function (i) { return st(dongle, 'measure_current.phase' + i); }), w3: [1, 2, 3].map(function (i) { return st(dongle, 'measure_power.phase' + i); }) } : null,
    laad: laad ? { laden: laad.state.evcharger_charging === true, w: st(laad, 'measure_power'), a_instelling: st(laad, 'measure_current'), kwh: st(laad, 'meter_power'),
      toestand: typeof laad.state.evcharger_charging_state === 'string' ? laad.state.evcharger_charging_state.replace(/[^a-z_]/g, '').slice(0, 30) : null } : null,
  };
}
// Reeksen (per log [{t, v}]) → per NL-dag per minuut [A1,A2,A3,W1,W2,W3,Wtotaal,Wlaadpaal] met de hoogste waarde in die minuut.
// Wtotaal = hoogste som van de drie fasevermogens op hetzelfde 5-s-tijdstip.
function perMinuut(reeksen) {
  const uit = {}, som = {};
  const zet = function (t, i, v) {
    if (v == null || !Number.isFinite(Date.parse(t))) return;
    const k = nlMinuut(t);
    const dag = uit[k.dag] || (uit[k.dag] = {});
    const r = dag[k.mm] || (dag[k.mm] = [null, null, null, null, null, null, null, null]);
    r[i] = kolomMax(i)(r[i], v);
  };
  ['a1', 'a2', 'a3', 'w1', 'w2', 'w3'].forEach(function (n, i) {
    (reeksen[n] || []).forEach(function (e) {
      const v = getal(e && e.v); zet(e && e.t, i, v);
      if (i >= 3 && v != null) { const s = som[e.t] || (som[e.t] = [0, 0]); s[0] += v; s[1]++; }
    });
  });
  Object.keys(som).forEach(function (t) { if (som[t][1] === 3) zet(t, 6, Math.round(som[t][0])); });
  (reeksen.ev || []).forEach(function (e) { zet(e && e.t, 7, getal(e && e.v)); });
  return uit;
}
function metingPad(dir, dag) { return path.join(dir, 'meting', dag + '.json'); }
function metingLees(dir, dag) { try { const j = JSON.parse(fs.readFileSync(metingPad(dir, dag), 'utf8')); return j && j.m ? j : null; } catch (e) { return null; } }
function metingSchrijf(dir, dag, j) {
  mapKlaar(path.join(dir, 'meting'));
  const p = metingPad(dir, dag), tmp = p + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
  fs.renameSync(tmp, p);
}
function metingVoegToe(dir, perDag, stand, nuIso) {
  let nieuw = 0;
  Object.keys(perDag).forEach(function (dag) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dag)) return;
    const j = metingLees(dir, dag) || { dag: dag, m: {}, standen: [] };
    Object.keys(perDag[dag]).forEach(function (mm) {
      const r = perDag[dag][mm], o = j.m[mm];
      if (!o) nieuw++;
      j.m[mm] = o ? o.map(function (x, i) { return kolomMax(i)(x, r[i]); }) : r;
    });
    metingSchrijf(dir, dag, j);
  });
  if (stand) {
    const dag = nlMinuut(nuIso).dag;
    const j = metingLees(dir, dag) || { dag: dag, m: {}, standen: [] };
    j.standen = (j.standen || []).concat([Object.assign({ t: nuIso }, stand)]).slice(-48);
    metingSchrijf(dir, dag, j);
  }
  return nieuw;
}
function vastPad(dir) { return path.join(dir, 'dongle.json'); }
function vastLees(dir) { try { const j = JSON.parse(fs.readFileSync(vastPad(dir), 'utf8')); return j && UUID.test(String(j.id)) ? j.id : null; } catch (e) { return null; } }
function vastZet(dir, id) { mapKlaar(dir); const tmp = vastPad(dir) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ id: id, sinds: new Date().toISOString() }), { mode: 0o600 }); fs.renameSync(tmp, vastPad(dir)); }
async function kindLees(invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  let n = 2;
  const vast = vastLees(dir);
  const keus = apparatenKies(gestructureerd(await rpc(token, staat, 'tools/call', { name: 'list_devices', arguments: {} }, n++), 'devices'), vast);
  if (!keus.dongle) throw new HomeyFout('dongle', 'geen apparaat met afnamestand en stroom en vermogen per fase gevonden');
  if (keus.dongle !== vast) vastZet(dir, keus.dongle);
  const logs = { a1: 'measure_current.phase1', a2: 'measure_current.phase2', a3: 'measure_current.phase3', w1: 'measure_power.phase1', w2: 'measure_power.phase2', w3: 'measure_power.phase3' };
  const reeksen = {}, gaten = [];
  const haal = async function (naam, id, cap) {
    try {
      const res = await rpc(token, staat, 'tools/call', { name: 'get_insights_log_entries_number', arguments: { logId: 'homey:device:' + id + ':' + cap, resolution: RESOLUTIE } }, n++);
      reeksen[naam] = gestructureerd(res, 'entries').slice(0, 5000);
    } catch (e) { if (e.reden === 'mcp' && e.rpcCode === -32602) gaten.push(naam); else throw e; }   // alleen -32602: Athom weigert een reeks met een lege waarde (review ZOU 1)
  };
  for (const k of Object.keys(logs)) await haal(k, keus.dongle, logs[k]);
  if (keus.laadpaal) await haal('ev', keus.laadpaal, 'energy_power');
  if (Object.keys(logs).every(function (k) { return gaten.indexOf(k) >= 0; })) throw new HomeyFout('gat', 'alle fasereeksen van het laatste uur leeg (dongle offline?)');
  const nu = new Date().toISOString();
  const stand = Object.assign({}, keus.stand, { laadpaal: keus.laad });
  const nieuw = metingVoegToe(dir, perMinuut(reeksen), stand, nu);
  const hoogste = [1, 2, 3].map(function (i) { return (reeksen['a' + i] || []).reduce(function (m, e) { return grootst(m, getal(e && e.v)); }, null); });
  return { ok: true, soort: 'lees', tijd: nu, minuten: nieuw, gaten: gaten, nu_a: keus.stand.a, uur_max_a: hoogste, laadpaal: !!keus.laadpaal,
    laden: !!(keus.laad && keus.laad.laden) };
}
// ── wv3586: momentopname voor de App Energie (alleen list_devices; geen Insights) ─────────────────────────────────────
// Alleen als David het scherm open heeft (server.js: hooguit één per 30 s). Schrijft de laatste stand (alleen getallen van dongle en
// laadpaal) naar HOMEY_DIR/nu.json; geen namen, geen zones, geen andere apparaten.
function nuPad(dir) { return path.join(dir, 'nu.json'); }
function nuLees(dir) { try { const j = JSON.parse(fs.readFileSync(nuPad(dir), 'utf8')); return j && typeof j.t === 'string' && j.stand ? j : null; } catch (e) { return null; } }
async function kindNu(invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  const vast = vastLees(dir);
  const keus = apparatenKies(gestructureerd(await rpc(token, staat, 'tools/call', { name: 'list_devices', arguments: {} }, 2), 'devices'), vast);
  if (!keus.dongle) throw new HomeyFout('dongle', 'geen apparaat met afnamestand en stroom en vermogen per fase gevonden');
  if (keus.dongle !== vast) vastZet(dir, keus.dongle);
  const t = new Date().toISOString();
  const j = { t: t, stand: keus.stand, laadpaal: keus.laad };
  mapKlaar(dir);
  const tmp = nuPad(dir) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
  fs.renameSync(tmp, nuPad(dir));
  return { ok: true, soort: 'nu', tijd: t };
}
// ── wv5444 (31-12-2026): één meetstekker lezen ────────────────────────────────────────────────────────────────────────────
// WAAROM. David hing een meetstekker aan de boiler om te weten wat grote verbruikers per dag kosten. Gemeten 31-12: Homey Insights bewaart
// energy_power zelf (today/yesterday per 5 min, last7Days per uur, last31Days per 6 uur; gemiddelde per blok, lege blokken = null), dus
// hier wordt alleen gelezen en niets opgeslagen. Geen namen in de uitvoer. invoer: { id, reeksen: [resolutie] }.
async function kindStekker(invoer) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  const id = String(invoer.id || ''), wil = Array.isArray(invoer.reeksen) ? invoer.reeksen : [];
  if (!UUID.test(id) || wil.length > 2 || !wil.every(function (r) { return STEKKER_RESOLUTIES.indexOf(r) >= 0; })) throw new HomeyFout('invoer', 'stekker-id of reeks ongeldig');
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  let n = 2;
  const d = gestructureerd(await rpc(token, staat, 'tools/call', { name: 'list_devices', arguments: {} }, n++), 'devices').find(function (x) { return x && x.id === id && x.state; });
  if (!d) throw new HomeyFout('stekker', 'deze meetstekker staat niet in Homey');
  const uit = { ok: true, soort: 'stekker', tijd: new Date().toISOString(), stand: { aan: typeof d.state.onoff === 'boolean' ? d.state.onoff : null, w: getal(d.state.measure_power), teller_kwh: getal(d.state.meter_power) }, reeksen: {} };
  for (const r of wil) {
    const e = gestructureerd(await rpc(token, staat, 'tools/call', { name: 'get_insights_log_entries_number', arguments: { logId: 'homey:device:' + id + ':energy_power', resolution: r } }, n++), 'entries');
    uit.reeksen[r] = e.slice(0, 1000).map(function (x) { return [Date.parse(x && x.t), getal(x && x.v)]; }).filter(function (x) { return Number.isFinite(x[0]); });
  }
  return uit;
}
// ── wv3586: wat het scherm Energie toont (puur rekenwerk op HOMEY_DIR; server.js voegt de Tibber-prijzen toe) ─────────────
const BLOK_MIN = 5;   // dagverloop per 5 minuten
function faseNiveau(a) { return a == null ? null : Math.abs(a) > ZEKERING_A ? 'over' : Math.abs(a) >= WAARSCHUW_A ? 'krap' : 'ok'; }
function dagVerloop(j) {
  const blok = {};
  Object.keys(j.m || {}).forEach(function (mm) {
    if (!/^\d{2}:\d{2}$/.test(mm)) return;
    const min = Number(mm.slice(0, 2)) * 60 + Number(mm.slice(3, 5)), b = min - (min % BLOK_MIN);
    const k = String(Math.floor(b / 60)).padStart(2, '0') + ':' + String(b % 60).padStart(2, '0');
    const r = j.m[mm], o = blok[k] || (blok[k] = [null, null, null, null, null]);
    for (let i = 0; i < 3; i++) o[i] = grootst(o[i], getal(r[i]));
    o[3] = hoogst(o[3], getal(r[6])); o[4] = hoogst(o[4], getal(r[7]));
  });
  return Object.keys(blok).sort().map(function (k) { return [k].concat(blok[k]); });   // [hh:mm, A1, A2, A3, Wtotaal, Wlaadpaal]
}
function laadKort(l) {
  if (!l) return null;
  return { laden: l.laden === true, w: getal(l.w), a_instelling: getal(l.a_instelling), toestand: typeof l.toestand === 'string' ? l.toestand.replace(/[^a-z_]/g, '').slice(0, 30) : null };
}
function energieScherm(dir, nuIso) {
  const nuMs = Date.parse(nuIso) || Date.now();
  const vandaag = nlMinuut(nuMs).dag;
  let dagen = [];
  try { dagen = fs.readdirSync(path.join(dir, 'meting')).filter(function (f) { return /^\d{4}-\d{2}-\d{2}\.json$/.test(f); }).map(function (f) { return f.slice(0, 10); }).sort().reverse(); } catch (e) {}
  const jv = metingLees(dir, vandaag);
  // "nu": de verste van momentopname (nu.json) en de laatste stand van de uurronde
  let nu = null;
  const n = nuLees(dir);
  if (n) nu = { t: n.t, bron: 'moment', stand: n.stand, laadpaal: n.laadpaal };
  const laatsteDag = jv || (dagen.length ? metingLees(dir, dagen[0]) : null);
  const st = laatsteDag && Array.isArray(laatsteDag.standen) && laatsteDag.standen.length ? laatsteDag.standen[laatsteDag.standen.length - 1] : null;
  if (st && (!nu || Date.parse(st.t) > Date.parse(nu.t))) nu = { t: st.t, bron: 'uur', stand: st, laadpaal: st.laadpaal };
  let nuUit = null;
  if (nu && nu.stand) {
    const a = (Array.isArray(nu.stand.a) ? nu.stand.a : []).slice(0, 3).map(getal);
    while (a.length < 3) a.push(null);
    const niveaus = a.map(faseNiveau);
    nuUit = { tijd: nu.t, bron: nu.bron, leeftijd_s: Math.max(0, Math.round((nuMs - Date.parse(nu.t)) / 1000)), a: a, niveau: niveaus,
      w: getal(nu.stand.w), w3: (Array.isArray(nu.stand.w3) ? nu.stand.w3 : []).slice(0, 3).map(getal),
      ruimte_a: a.map(function (x) { return x == null ? null : Math.round((ZEKERING_A - Math.abs(x)) * 10) / 10; }),
      kwh_vandaag: getal(nu.stand.import_vandaag_kwh), laadpaal: laadKort(nu.laadpaal) };
  }
  // waarschuwing: alleen als het speelt, alleen uit de gemeten stand (geen voorspelling)
  let waarschuwing = null;
  if (nuUit && nuUit.leeftijd_s <= 15 * 60) {
    const krap = [0, 1, 2].filter(function (i) { return nuUit.niveau[i] === 'krap' || nuUit.niveau[i] === 'over'; });
    const laadt = !!(nuUit.laadpaal && nuUit.laadpaal.laden);
    if (krap.length) {
      const i = krap.reduce(function (b, x) { return Math.abs(nuUit.a[x]) > Math.abs(nuUit.a[b]) ? x : b; }, krap[0]);
      waarschuwing = { niveau: krap.some(function (x) { return nuUit.niveau[x] === 'over'; }) ? 'rood' : 'oranje', fase: i + 1, a: nuUit.a[i], laadt: laadt, fasen: krap.map(function (x) { return x + 1; }) };
    } else if (laadt) waarschuwing = { niveau: 'info', laadt: true, ruimte_a: nuUit.ruimte_a };
  }
  const samen = jv ? dagSamenvat(jv) : null;
  const vorige = dagen.filter(function (d) { return d !== vandaag; }).slice(0, 7).map(function (d) {
    const j = metingLees(dir, d); if (!j) return null;
    const s = dagSamenvat(j); if (!s.minuten) return null;
    return { dag: s.dag, minuten: s.minuten, max_a: s.max_a, max_a_om: s.max_a_om, boven_20: s.boven_20, boven_25: s.boven_25, piek_w: s.piek_w, piek_w_om: s.piek_w_om, laad_min: s.laad_min, laad_max_w: s.laad_max_w, kwh: s.kwh };
  }).filter(Boolean);
  return { zekering_a: ZEKERING_A, waarschuw_a: WAARSCHUW_A, dag: vandaag, nu: nuUit, waarschuwing: waarschuwing,
    vandaag: samen ? { minuten: samen.minuten, eerste: samen.eerste, laatste: samen.laatste, max_a: samen.max_a, max_a_om: samen.max_a_om, boven_20: samen.boven_20,
      boven_25: samen.boven_25, piek_w: samen.piek_w, piek_w_om: samen.piek_w_om, laad_min: samen.laad_min, laad_max_w: samen.laad_max_w, kwh: samen.kwh, verloop: dagVerloop(jv) } : null,
    dagen: vorige };
}
// ── dagtabel voor de energiepagina (server.js schrijft; hier alleen tekst) ──────────────────────────────────────────────
const BLOK_BEGIN = '<!-- homey-fase:begin -->', BLOK_EINDE = '<!-- homey-fase:einde -->';
const KOP = '## Fasebelasting thuis uit Homey (automatisch, sinds 20-11-2026)';
const WAARSCHUW_A = 20, ZEKERING_A = 25;
function dagSamenvat(j) {
  const ks = Object.keys(j.m || {}).sort();
  const s = { dag: j.dag, minuten: ks.length, eerste: ks[0] || null, laatste: ks[ks.length - 1] || null, max_a: [null, null, null], max_a_om: [null, null, null],
    boven_20: [0, 0, 0], boven_25: [0, 0, 0], piek_w: null, piek_w_om: null, laad_min: 0, laad_max_w: null, kwh: null };
  ks.forEach(function (mm) {
    const r = j.m[mm];
    for (let i = 0; i < 3; i++) {
      const a = r[i];
      if (a == null) continue;
      if (s.max_a[i] == null || Math.abs(a) > Math.abs(s.max_a[i])) { s.max_a[i] = a; s.max_a_om[i] = mm; }   // wv3482: grootte telt, teken blijft
      if (Math.abs(a) >= WAARSCHUW_A) s.boven_20[i]++;
      if (Math.abs(a) > ZEKERING_A) s.boven_25[i]++;
    }
    if (r[6] != null && (s.piek_w == null || r[6] > s.piek_w)) { s.piek_w = r[6]; s.piek_w_om = mm; }
    if (r[7] != null && r[7] >= 1000) s.laad_min++;
    s.laad_max_w = hoogst(s.laad_max_w, r[7]);
  });
  // wv3482 (bevinding 3): de dagteller van de dongle (import_vandaag_kwh) van de laatste stand, niet laatste − eerste import_kwh
  // (dat miste de uren vóór de eerste en na de laatste ronde). Mist hooguit het stuk na de laatste ronde van de dag.
  const st = (j.standen || []).filter(function (x) { return x && typeof x.import_vandaag_kwh === 'number'; });
  if (st.length) s.kwh = Math.round(st[st.length - 1].import_vandaag_kwh * 10) / 10;
  return s;
}
function nlGetal(v, d) { return v == null ? '–' : (Math.round(v * 10 ** d) / 10 ** d).toFixed(d).replace('.', ','); }
function vaultBlok(dir, nuIso) {
  let dagen = [];
  try { dagen = fs.readdirSync(path.join(dir, 'meting')).filter(function (f) { return /^\d{4}-\d{2}-\d{2}\.json$/.test(f); }).sort().reverse().slice(0, 14); } catch (e) {}
  const vandaag = nlMinuut(nuIso).dag;
  const rijen = [];
  dagen.forEach(function (f) {
    const j = metingLees(dir, f.slice(0, 10));
    if (!j) return;
    const s = dagSamenvat(j);
    if (!s.minuten) return;
    const dag = s.dag.slice(8, 10) + '-' + s.dag.slice(5, 7) + (s.dag === vandaag ? ' (t/m ' + s.laatste + ')' : '');
    const maxA = s.max_a.map(function (a) { return a == null ? '–' : String(a); }).join(' / ');
    const fi = s.max_a.reduce(function (b, a, i) { return a != null && (b < 0 || Math.abs(a) > Math.abs(s.max_a[b])) ? i : b; }, -1);
    rijen.push('| ' + dag + ' | ' + nlGetal(s.minuten / 60, 1) + ' u | ' + maxA + (fi >= 0 ? ' (L' + (fi + 1) + ' om ' + s.max_a_om[fi] + ')' : '') + ' | ' +
      s.boven_20.join(' / ') + ' | ' + s.boven_25.join(' / ') + ' | ' + (s.piek_w == null ? '–' : nlGetal(s.piek_w / 1000, 1) + ' kW om ' + s.piek_w_om) + ' | ' +
      (s.laad_max_w == null ? '–' : s.laad_min + ' min, piek ' + nlGetal(s.laad_max_w / 1000, 1) + ' kW') + ' | ' + (s.kwh == null ? '–' : nlGetal(s.kwh, 1)) + ' |');
  });
  const bij = NL.format(new Date(nuIso));
  return [BLOK_BEGIN,
    'Bron: Homey Energy Dongle op de slimme meter (3-fase, hoofdzekering ' + ZEKERING_A + ' A) en de laadpaal in Homey; elk uur het laatste uur per 5 seconden,',
    'per minuut de grootste waarde (negatief = teruglevering, telt even zwaar). ' + WAARSCHUW_A + ' A = 80 % van de zekering. Alleen lezen; Socev schakelt niets. Bijgewerkt ' + bij + '.',
    '',
    '| Dag | Gemeten | Hoogste stroom L1 / L2 / L3 (A) | Minuten ≥ ' + WAARSCHUW_A + ' A (L1/L2/L3) | Minuten > ' + ZEKERING_A + ' A | Piek totaal | Laadpaal (≥ 1 kW) | Afname kWh |',
    '|---|---|---|---|---|---|---|---|'].concat(rijen.length ? rijen : ['| – | nog geen meting | | | | | | |']).concat([BLOK_EINDE]).join('\n');
}
function blokZet(pagina, blok) {
  const t = String(pagina), b = t.indexOf(BLOK_BEGIN), e = t.indexOf(BLOK_EINDE);
  if (b >= 0 && e > b && t.indexOf(BLOK_BEGIN, b + 1) < 0) return t.slice(0, b) + blok + t.slice(e + BLOK_EINDE.length);
  if (b >= 0 || e >= 0) return null;   // half of dubbel blok: niet raden
  return t.replace(/\s*$/, '') + '\n\n' + KOP + '\n\n' + blok + '\n';
}

// ── wv4826: Homey fase 2 — Socev stelt een wijziging voor aan zijn eigen drie lampflows; de pod schrijft pas na Davids ✅ ──────────
// WAAROM. David 8-12-2026: "flows aanpassen is heel wenselijk". Fase 1 (wv4679, wv4782) zette drie Socev-flows in Homey via een
// machinekamerscript; elke wens kostte een machinekamerbeurt. Ontwerp + Codex-review (GO, ronde 4): mk-scripts/wv4681/ontwerp.md;
// registerrij homey-socev-flows (Davids Ja met vingerafdruk 15-12-2026 22:49).
// HOE. Socev stuurt nooit flow-JSON, alleen wijzigingen uit een vaste woordenlijst (flowToepas). De pod bewaart per flow een MODEL
// (canonieke kopie HOMEY_DIR/socev-flows/<naam>.json, met versie en sha256; vorige versies in versies/, laatste 20). flowRender maakt
// daaruit de advanced-flow-JSON (kaartsleutels uuid v5, vaste opmaak). flowKaartToets is de tweede, onafhankelijke grens (vaste kaartlijst
// per flow); hij draait in het hoofdproces én in het kind, vlak voor update_advanced_flow (verzoekToets → flowToets).
// SCHRIJVEN (alleen kind flow-schrijf, na Davids ✅; het hoofdproces houdt ronde.lock vast): (1) canoniek sha == basis van het voorstel,
// (2) Homey teruglezen = render(basis), anders "zelf aangepast" en niets schrijven, (3) transactie bezig-<flow>.json met fsync, dan
// update_advanced_flow, (4) teruglezen: = nieuw → canonieke kopie nieuw; = oud met een antwoord van Athom → niet gelukt; = oud zonder
// antwoord of iets anders → transactie blijft staan als blokkade tot de machinekamer (schrijf-flows.js ACTIE=herstel). Nooit blind
// opnieuw schrijven, nooit zelf terugzetten of uitzetten.
const FLOW_NAMEN = Object.freeze(['nacht', 'dag', 'buiten']);
const FLOW_TITEL = Object.freeze({ nacht: 'Socev – Beneden uit na middernacht', dag: 'Socev – Overdag lampen uit', buiten: 'Socev – Buitenlamp overdag weer uit' });
const FLOW_KORT = Object.freeze({ nacht: 'de nachtronde', dag: 'de dagronde', buiten: 'de buitenlamp-flow' });
const FLOW_MELDING = Object.freeze({ nacht: 'Socev: lampen beneden uit (nachtronde)', dag: 'Socev: lampen binnen uit (dagronde)', buiten: 'Socev: buitenlamp overdag weer uit' });
// Binnenzones die uit mogen (actie altijd "alle lampen in de zone uit"); namen zijn de Homey-namen. Boven = Eerste verdieping, Zolder.
const FLOW_ZONES = Object.freeze({ '9eb2975d-49ea-4033-8db0-105a3e982117': 'Woonkamer', '47be2066-63e1-4c00-b534-a043b5fbbf31': 'Eetkamer',
  '2ab5a003-0120-4c01-80f2-a237dcf4ba14': 'Keuken', '290aaef0-8f14-4c96-aacf-09e52d8f8166': 'WC', '0fe1cd89-9ad2-44fc-ad0e-a96862ad5481': 'Berging',
  '855113f1-f488-4223-b675-2f01270f573e': 'Begane grond', 'b840a982-a3a7-4513-9d96-902d81128f5c': 'Eerste verdieping', '6a48add5-7349-4ff3-84b9-812e2d706e50': 'Zolder' });
const FLOW_BOVEN = Object.freeze(['b840a982-a3a7-4513-9d96-902d81128f5c', '6a48add5-7349-4ff3-84b9-812e2d706e50']);
// Losse apparaten die uit mogen (gemeten 15-12-2026): klasse light binnen (niet Voortuin, Achtertuin, Zwembadtechniek, Tolgaarde; niet de
// buitenlamp, niet de virtuele Slaapmodus) plus de kerstboom-stekker. Namen staan in HOMEY_DIR/socev-flows/namen.json (niet in de code).
const FLOW_APPARATEN = Object.freeze(['1b3b5a48-0aee-4f45-b672-c3e1eb722b17', '2da48eee-d76f-4af2-bba2-6e8f13c19cfd', '4070a706-2152-4c26-8f8b-ed6ff1385648',
  '471d1890-5508-4678-97bb-a6b57126ff4c', '4b40606d-0032-42ce-9003-0ce4821f9d38', '5864e262-4d01-4d1e-9eab-b79cc02a2941', '6403c11f-09a6-40c4-bb5e-cd5edddcae9d',
  '703d0462-2c01-4cfb-8631-1139cc33ebe0', '77bcdb13-2364-46bd-b4e8-3b5a5d293dc0', '79e3110a-c33b-44ba-8242-6bbba17ad9c9', '81c68b16-97f9-4d59-8924-e5902efd25e7',
  '89290df0-8d5b-4bbe-a454-f364471a58da', '9214968e-e56c-4899-84b8-b91b2313c580', '944151dd-3b1b-42d7-a396-e78a99a8efd8', '948c39e2-0bb1-4657-a5f3-767ea874b40c',
  '99b2d5b5-a749-42a1-aa1c-561cc8b07a2e', 'a2ae895f-d7f5-416f-af76-ca21d64635c4', 'a54639bd-9632-4490-8e43-a87cdf9d088f', 'b58ac11a-be20-47ad-a138-2f28a0b953b8',
  'b89132e9-ac50-4d4f-a868-d8a03e4db711', 'bc68c934-48fe-4298-9014-6baba251c7dd', 'cae2f764-5a22-4894-9c42-ccdeee32bf94', 'd7c9bb39-5381-44f8-a8a4-4d5090bbcf6e',
  'df52ccb0-aad8-4258-821f-5bb153bfe35d', 'e91c77ac-7d76-4f5f-9d08-6e00ee1739bc', 'f2f960a5-5092-4777-a524-780747a9c84b', 'fcd05614-edaf-4d2f-be03-b1eaf3f32c34',
  'ff01d6b9-001a-40bc-af4e-dbb4a8f98d81', '60937236-3136-4905-850b-5db6066c7787']);
const FLOW_ZONE_ACTIEF = '855113f1-f488-4223-b675-2f01270f573e';   // Begane grond: "niemand bewoog net" (alleen vóór de laatste nachttijd)
const FLOW_VAR_AANWEZIG = '69e49ced-118b-4423-9120-36f04768abef';   // variabele Aanwezigheidsimulatie: staat hij aan, dan doet de flow niets
const FLOW_LAMP_BUITEN = '2fdac91c-45d2-488b-995f-e83f3a58ba2e';
const FLOW_SCHRIJFLIJST = Object.freeze(['list_homeys', 'get_advanced_flow', 'update_advanced_flow']);
const FLOW_OPDRACHTEN = Object.freeze(['flow-lees', 'flow-herstel', 'flow-schrijf', 'flow-omzet']);
const FLOW_NS = Buffer.from('8a3c5e1f2b7d4c6a9e0f1a2b3c4d5e6f', 'hex');   // vaste naamruimte voor de uuid v5-kaartsleutels
const FLOW_TIJDEN_MAX = 4, FLOW_WIJZ_MAX = 5, FLOW_VERSIES = 20, FLOW_DUUR = [5, 60];
const HOMEY_ID_VORM = /^[0-9a-f]{24}$/;
let flowModus = null, flowDir = null;   // alleen in het kind gezet (kindFlow): zonder modus geen flowtool

function stabiel(v) {
  if (Array.isArray(v)) return '[' + v.map(stabiel).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stabiel(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function uuid5(naam) {
  const h = crypto.createHash('sha1').update(FLOW_NS).update(String(naam), 'utf8').digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20, 32);
}
function tijdMin(t) { const m = typeof t === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t) : null;   // review wv4826 MOET 1: alleen tekst (geen ['01:00'])
  return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
function nachtVolg(t) { const m = tijdMin(t); return m < 12 * 60 ? m + 1440 : m; }
function tijdenSorteer(naam, tijden) { return tijden.slice().sort(function (a, b) { return naam === 'nacht' ? nachtVolg(a) - nachtVolg(b) : tijdMin(a) - tijdMin(b); }); }
function tijdMag(naam, t) {
  const m = tijdMin(t);
  if (m == null || m % 5) return false;
  if (naam === 'nacht') return m >= 21 * 60 || m <= 5 * 60;
  if (naam === 'dag') return m >= 7 * 60 && m <= 17 * 60;
  return false;
}
function tijdenTekst(t) { return t.length <= 1 ? t.join('') : t.slice(0, -1).join(', ') + ' en ' + t[t.length - 1]; }

// Model → [] (goed) of foutregels. Vorm: nacht/dag {aan, tijden[], zones[], apparaten[]}; buiten {aan, duur_min}.
function flowModelToets(naam, m) {
  if (FLOW_NAMEN.indexOf(naam) < 0) return ['onbekende flow'];
  if (!gewoon(m)) return ['model ontbreekt'];
  const fout = [];
  const k = Object.keys(m).sort().join(',');
  if (naam === 'buiten') {
    if (k !== 'aan,duur_min') fout.push('velden: aan, duur_min');
    if (typeof m.aan !== 'boolean') fout.push('aan is ja/nee');
    if (!Number.isInteger(m.duur_min) || m.duur_min < FLOW_DUUR[0] || m.duur_min > FLOW_DUUR[1]) fout.push('duur 5 tot en met 60 minuten');
    return fout;
  }
  if (k !== 'aan,apparaten,tijden,zones') return ['velden: aan, tijden, zones, apparaten'];
  if (typeof m.aan !== 'boolean') fout.push('aan is ja/nee');
  if (!Array.isArray(m.tijden) || m.tijden.length < 1 || m.tijden.length > FLOW_TIJDEN_MAX) fout.push('1 tot en met ' + FLOW_TIJDEN_MAX + ' tijden');
  else {
    if (new Set(m.tijden).size !== m.tijden.length) fout.push('twee keer dezelfde tijd');
    m.tijden.forEach(function (t) { if (!tijdMag(naam, t)) fout.push('tijd ' + String(t).slice(0, 8) + ' niet toegestaan (' + (naam === 'nacht' ? '21:00 tot 05:00' : '07:00 tot 17:00') + ', per 5 minuten)'); });
  }
  if (!Array.isArray(m.zones) || !m.zones.every(function (z) { return Object.hasOwn(FLOW_ZONES, z); }) || new Set(m.zones).size !== m.zones.length) fout.push('zones alleen uit de vaste lijst, elk één keer');
  if (!Array.isArray(m.apparaten) || !m.apparaten.every(function (a) { return FLOW_APPARATEN.indexOf(a) >= 0; }) || new Set(m.apparaten).size !== m.apparaten.length) fout.push('lampen alleen uit de vaste lijst, elk één keer');
  if (!fout.length && m.zones.length + m.apparaten.length < 1) fout.push('minstens één ruimte of lamp');
  return fout;
}
// Vaste volgorde, zodat hetzelfde model altijd dezelfde sha en dezelfde flow geeft.
function flowModelVast(naam, m) {
  if (naam === 'buiten') return { aan: m.aan, duur_min: m.duur_min };
  const zk = Object.keys(FLOW_ZONES);
  return { aan: m.aan, tijden: tijdenSorteer(naam, m.tijden), zones: zk.filter(function (z) { return m.zones.indexOf(z) >= 0; }),
    apparaten: FLOW_APPARATEN.filter(function (a) { return m.apparaten.indexOf(a) >= 0; }) };
}
function flowSha(naam, m) { return sha(stabiel({ flow: naam, model: flowModelVast(naam, m) })); }

function flowNotitie(naam, m) {
  const slot = ' Beheerd door Socev: wijzigen gaat via Socev met Davids ✅. Pas je hem zelf aan in de Homey-app, dan laat Socev hem staan.';
  if (naam === 'buiten') return 'Staat de buitenlamp overdag ' + m.duur_min + ' minuten aan (bijvoorbeeld na het openen van het voordeurslot), dan gaat hij weer uit. Na zonsondergang doet deze flow niets.' + slot;
  const wat = m.zones.map(function (z) { return FLOW_ZONES[z]; }).join(', ') + (m.apparaten.length ? (m.zones.length ? ' en ' : '') + m.apparaten.length + ' losse lamp' + (m.apparaten.length === 1 ? '' : 'en') : '');
  if (naam === 'nacht') return 'Om ' + tijdenTekst(m.tijden) + ' gaan uit: ' + wat + '.' + (m.tijden.length > 1 ? ' Een tijd vóór de laatste alleen als op de begane grond niemand net bewoog.' : '') + ' Nooit als Aanwezigheidsimulatie aan staat.' + slot;
  return 'Elke dag om ' + tijdenTekst(m.tijden) + ' gaan uit: ' + wat + '; alleen na zonsopgang en nooit als Aanwezigheidsimulatie aan staat.' + slot;
}
// Model → advanced-flow-JSON (pure functie). Nacht: alle tijden vóór de laatste via "Begane grond inactief", de laatste altijd; dan
// Aanwezigheidsimulatie = nee → melding → lampen uit. Dag: tijden → na zonsopgang → Aanwezigheidsimulatie = nee → melding → lampen uit.
// Buiten: Lamp Buiten N minuten aan → overdag → Lamp Buiten uit → melding.
function flowRender(naam, model) {
  const f = flowModelToets(naam, model);
  if (f.length) throw new HomeyFout('model', 'model ' + naam + ': ' + f.join('; '));
  const m = flowModelVast(naam, model);
  const k = function (rol) { return uuid5('wv4826|' + naam + '|' + rol); };
  const cards = {};
  if (naam === 'buiten') {
    cards[k('trigger')] = { type: 'trigger', id: 'homey:device:' + FLOW_LAMP_BUITEN + ':onoff_true_duration', args: { duration: m.duur_min, unit: 'minutes' }, x: 0, y: 80, outputSuccess: [k('overdag')] };
    cards[k('overdag')] = { type: 'condition', id: 'homey:manager:cron:daytime', inverted: false, x: 380, y: 80, outputTrue: [k('uit')] };
    cards[k('uit')] = { type: 'action', id: 'homey:device:' + FLOW_LAMP_BUITEN + ':off', args: {}, x: 760, y: 80, outputSuccess: [k('melding')] };
    cards[k('melding')] = { type: 'action', id: 'homey:manager:notifications:create_notification', args: { text: FLOW_MELDING.buiten }, x: 1140, y: 80 };
    cards[k('notitie')] = { type: 'note', value: flowNotitie(naam, m), color: 'yellow', x: 0, y: 260 };
    return { name: FLOW_TITEL[naam], enabled: m.aan, cards: cards };
  }
  const acties = m.zones.map(function (z) { return k('zone:' + z); }).concat(m.apparaten.map(function (a) { return k('apparaat:' + a); }));
  let y = 80;
  if (naam === 'nacht') {
    const eerder = m.tijden.slice(0, -1), laatste = m.tijden[m.tijden.length - 1];
    eerder.forEach(function (t) { cards[k('tijd:' + t)] = { type: 'trigger', id: 'homey:manager:cron:time_exactly', args: { time: t }, x: 0, y: y, outputSuccess: [k('stil')] }; y += 140; });
    if (eerder.length) cards[k('stil')] = { type: 'condition', id: 'homey:zone:' + FLOW_ZONE_ACTIEF + ':is_active', inverted: true, x: 380, y: 80, outputTrue: [k('elke')] };
    cards[k('tijd:' + laatste)] = { type: 'trigger', id: 'homey:manager:cron:time_exactly', args: { time: laatste }, x: 0, y: y, outputSuccess: [k('elke')] };
    cards[k('elke')] = { type: 'any', x: 760, y: 180, outputSuccess: [k('aanwezig')] };
    cards[k('aanwezig')] = { type: 'condition', id: 'homey:manager:logic:equal_boolean', droptoken: 'homey:manager:logic|' + FLOW_VAR_AANWEZIG, inverted: true, x: 900, y: 160, outputTrue: [k('melding')] };
  } else {
    m.tijden.forEach(function (t) { cards[k('tijd:' + t)] = { type: 'trigger', id: 'homey:manager:cron:time_exactly', args: { time: t }, x: 0, y: y, outputSuccess: [k('elke')] }; y += 140; });
    cards[k('elke')] = { type: 'any', x: 380, y: 150, outputSuccess: [k('zon')] };
    cards[k('zon')] = { type: 'condition', id: 'homey:manager:cron:after_sunrise', inverted: false, x: 520, y: 130, outputTrue: [k('aanwezig')] };
    cards[k('aanwezig')] = { type: 'condition', id: 'homey:manager:logic:equal_boolean', droptoken: 'homey:manager:logic|' + FLOW_VAR_AANWEZIG, inverted: true, x: 900, y: 130, outputTrue: [k('melding')] };
  }
  cards[k('melding')] = { type: 'action', id: 'homey:manager:notifications:create_notification', args: { text: FLOW_MELDING[naam] }, x: 1280, y: 160, outputSuccess: acties };
  m.zones.forEach(function (z, i) { cards[k('zone:' + z)] = { type: 'action', id: 'homey:zone:' + z + ':turn_off', args: { class: 'light' }, x: 1680, y: i * 80 }; });
  m.apparaten.forEach(function (a, i) { cards[k('apparaat:' + a)] = { type: 'action', id: 'homey:device:' + a + ':off', args: {}, x: 1680, y: (m.zones.length + i) * 80 }; });
  cards[k('notitie')] = { type: 'note', value: flowNotitie(naam, m), color: 'yellow', x: 0, y: Math.max(y, 420) };
  return { name: FLOW_TITEL[naam], enabled: m.aan, cards: cards };
}
// Vergelijkbare vorm, los van kaartsleutels, plek, notitietekst en wat Athom er bij teruglezen bij zet (ownerUri, lege uitgangen,
// id "undefined:undefined" bij any). Gelijk = zelfde naam, aan/uit, kaarten (soort, id, args, droptoken, inverted) en verbindingen.
function flowNorm(f) {
  const a = f && gewoon(f.advancedFlow) ? f.advancedFlow : f;
  if (!a || typeof a !== 'object') return null;
  const cards = a.cards && typeof a.cards === 'object' ? a.cards : {};
  const sig = {};
  Object.keys(cards).forEach(function (key) {
    const c = cards[key] || {}, t = String(c.type || '');
    const args = c.args && typeof c.args === 'object' && Object.keys(c.args).length ? c.args : {};
    sig[key] = stabiel([t, t === 'any' || t === 'note' ? '' : String(c.id || ''), t === 'note' ? null : args, c.droptoken || null, t === 'condition' ? c.inverted === true : null]);
  });
  const regels = Object.keys(cards).map(function (key) {
    const c = cards[key] || {};
    return sig[key] + '>' + ['outputSuccess', 'outputTrue', 'outputFalse', 'outputError'].map(function (u) {
      return u + '=' + (Array.isArray(c[u]) ? c[u].map(function (x) { return Object.hasOwn(sig, x) ? sig[x] : '?' + String(x).slice(0, 40); }).sort().join('|') : '');
    }).join(';');
  }).sort();
  return stabiel({ name: a.name, enabled: a.enabled === true, cards: regels });
}
// Flow uit Homey → model (eenmalige omzetting en schrijf-flows.js); null als de flow niet in de modelvorm past.
function flowModelUit(naam, f) {
  const a = f && gewoon(f.advancedFlow) ? f.advancedFlow : f;
  if (!a || !a.cards) return null;
  const cs = Object.keys(a.cards).map(function (key) { return a.cards[key] || {}; });
  let m;
  if (naam === 'buiten') {
    const t = cs.find(function (c) { return c.type === 'trigger'; });
    m = { aan: a.enabled === true, duur_min: t && t.args ? t.args.duration : null };
  } else {
    m = { aan: a.enabled === true, tijden: cs.filter(function (c) { return c.type === 'trigger' && c.id === 'homey:manager:cron:time_exactly'; }).map(function (c) { return c.args && c.args.time; }),
      zones: [], apparaten: [] };
    cs.forEach(function (c) {
      const z = /^homey:zone:([0-9a-f-]{36}):turn_off$/.exec(c.type === 'action' ? c.id || '' : '');
      const d = /^homey:device:([0-9a-f-]{36}):off$/.exec(c.type === 'action' ? c.id || '' : '');
      if (z) m.zones.push(z[1]);
      if (d) m.apparaten.push(d[1]);
    });
  }
  if (flowModelToets(naam, m).length) return null;
  m = flowModelVast(naam, m);
  return flowNorm(flowRender(naam, m)) === flowNorm(a) ? m : null;
}

// Tweede, onafhankelijke grens (overgezet uit mk-scripts/wv4676/schrijf-flows.js, nu per flow): alleen deze kaarten, deze velden.
const KAART_VELDEN = new Set(['type', 'id', 'args', 'droptoken', 'inverted', 'value', 'color', 'x', 'y', 'outputSuccess', 'outputTrue', 'outputFalse', 'outputError']);
function flowKaartToets(f, naam) {
  const fout = [];
  if (FLOW_NAMEN.indexOf(naam) < 0) return ['onbekende flow'];
  if (!gewoon(f)) return ['geen flow'];
  if (f.name !== FLOW_TITEL[naam]) fout.push('naam is niet "' + FLOW_TITEL[naam] + '"');
  if (typeof f.enabled !== 'boolean') fout.push('enabled ontbreekt');
  const vreemd = Object.keys(f).filter(function (k) { return ['name', 'enabled', 'cards'].indexOf(k) < 0; });
  if (vreemd.length) fout.push('onbekende velden: ' + vreemd.join(','));
  const kaarten = gewoon(f.cards) ? f.cards : {};
  const ids = Object.keys(kaarten);
  if (!ids.length || ids.length > 50) fout.push('aantal kaarten');
  let aanwezig = 0;
  const binnen = naam !== 'buiten';
  ids.forEach(function (k) {
    const c = kaarten[k];
    if (!UUID.test(k)) fout.push(k.slice(0, 40) + ': kaartsleutel geen uuid');
    if (!gewoon(c)) { fout.push(k.slice(0, 40) + ': geen kaart'); return; }
    Object.keys(c).forEach(function (v) { if (!KAART_VELDEN.has(v)) fout.push(k + ': veld ' + String(v).slice(0, 20)); });
    ['outputSuccess', 'outputTrue', 'outputFalse', 'outputError'].forEach(function (u) {
      if (c[u] === undefined) return;
      if (!Array.isArray(c[u])) { fout.push(k + ': ' + u + ' geen lijst'); return; }
      c[u].forEach(function (x) { if (typeof x !== 'string' || !Object.hasOwn(kaarten, x)) fout.push(k + ': uitgang naar onbekende kaart'); });
    });
    const a = c.args === undefined ? {} : c.args;
    const argsLeeg = gewoon(a) && Object.keys(a).length === 0;
    const geenDrop = c.droptoken === undefined || c.droptoken === null;
    const ok = (function () {
      if (!gewoon(a)) return false;
      if (c.type === 'note') return typeof c.value === 'string' && c.value.length < 1000 && ['yellow', 'red', 'green', 'blue'].indexOf(c.color) >= 0 && argsLeeg && c.id === undefined;
      if (c.type === 'any') return c.id === undefined && argsLeeg && geenDrop;
      if (!geenDrop && c.type !== 'condition') return false;
      if (c.type === 'trigger') {
        if (!binnen) return c.id === 'homey:device:' + FLOW_LAMP_BUITEN + ':onoff_true_duration' && Object.keys(a).sort().join(',') === 'duration,unit' &&
          Number.isInteger(a.duration) && a.duration >= FLOW_DUUR[0] && a.duration <= FLOW_DUUR[1] && a.unit === 'minutes';
        return c.id === 'homey:manager:cron:time_exactly' && Object.keys(a).join(',') === 'time' && tijdMag(naam, a.time);
      }
      if (c.type === 'condition') {
        if (c.id === 'homey:manager:logic:equal_boolean') { aanwezig++; return binnen && argsLeeg && c.droptoken === 'homey:manager:logic|' + FLOW_VAR_AANWEZIG && c.inverted === true; }
        if (!geenDrop) return false;
        if (c.id === 'homey:manager:cron:after_sunrise') return naam === 'dag' && argsLeeg && c.inverted === false;
        if (c.id === 'homey:manager:cron:daytime') return naam === 'buiten' && argsLeeg && c.inverted === false;
        if (c.id === 'homey:zone:' + FLOW_ZONE_ACTIEF + ':is_active') return naam === 'nacht' && argsLeeg && c.inverted === true;
        return false;
      }
      if (c.type === 'action') {
        if (c.id === 'homey:manager:notifications:create_notification') return Object.keys(a).join(',') === 'text' && a.text === FLOW_MELDING[naam];
        const z = /^homey:zone:([0-9a-f-]{36}):turn_off$/.exec(String(c.id || ''));
        if (z) return binnen && Object.hasOwn(FLOW_ZONES, z[1]) && Object.keys(a).join(',') === 'class' && a.class === 'light';
        const d = /^homey:device:([0-9a-f-]{36}):off$/.exec(String(c.id || ''));
        if (d) return argsLeeg && (binnen ? FLOW_APPARATEN.indexOf(d[1]) >= 0 : d[1] === FLOW_LAMP_BUITEN);
        return false;
      }
      return false;
    })();
    if (!ok) fout.push(k + ': kaart niet op de vaste lijst (' + String(c.type).slice(0, 12) + ' ' + String(c.id || '').slice(0, 80) + ')');
  });
  if (binnen && aanwezig !== 1) fout.push('precies één voorwaarde Aanwezigheidsimulatie = nee');
  return fout;
}

// Woordenlijst. Elke wijziging {soort, …}; hooguit 5, allemaal op deze flow. Zone/lamp met id of met de exacte naam (namen: {id: naam}).
const WIJZ_VELDEN = Object.freeze({ tijd_naar: 'naar,soort,van', tijd_erbij: 'soort,tijd', tijd_eraf: 'soort,tijd', zone_erbij: 'soort,zone', zone_eraf: 'soort,zone',
  apparaat_erbij: 'apparaat,soort', apparaat_eraf: 'apparaat,soort', duur: 'minuten,soort', flow_aan: 'soort', flow_uit: 'soort', terugzetten: 'soort,versie' });
function flowZoek(wat, lijst, namen) {
  if (typeof wat !== 'string' || !wat.trim() || wat.length > 80) return null;
  const w = wat.trim();
  if (lijst.indexOf(w) >= 0) return w;
  const t = lijst.filter(function (id) { return typeof namen[id] === 'string' && namen[id].toLowerCase() === w.toLowerCase(); });
  return t.length === 1 ? t[0] : t.length > 1 ? 'dubbel' : null;
}
// → { model, terug_naar } of een foutzin (400). versieLees(nr) → model van een eerdere eigen versie of null.
function flowToepas(naam, basis, wijzigingen, o) {
  o = o || {};
  if (FLOW_NAMEN.indexOf(naam) < 0) return 'flow: nacht, dag of buiten';
  if (!Array.isArray(wijzigingen) || !wijzigingen.length || wijzigingen.length > FLOW_WIJZ_MAX) return 'wijzigingen: 1 tot en met ' + FLOW_WIJZ_MAX;
  let m = JSON.parse(JSON.stringify(flowModelVast(naam, basis)));
  const zn = Object.keys(FLOW_ZONES), an = o.apparaatNamen || {};
  let terug = null;
  for (let i = 0; i < wijzigingen.length; i++) {
    const w = wijzigingen[i], nr = 'wijziging ' + (i + 1) + ': ';
    if (!gewoon(w) || typeof w.soort !== 'string' || !Object.hasOwn(WIJZ_VELDEN, w.soort)) return nr + 'onbekende soort (' + Object.keys(WIJZ_VELDEN).join(', ') + ')';
    const velden = Object.keys(w).filter(function (k) { return k !== 'flow'; }).sort().join(',');
    if (velden !== WIJZ_VELDEN[w.soort]) return nr + w.soort + ' heeft precies de velden ' + WIJZ_VELDEN[w.soort].split(',').filter(function (x) { return x !== 'soort'; }).join(', ');
    if (w.flow !== undefined && w.flow !== naam) return nr + 'alle wijzigingen op één flow';
    const s = w.soort;
    if (s === 'flow_aan' || s === 'flow_uit') { m.aan = s === 'flow_aan'; continue; }
    if (s === 'terugzetten') {
      if (i !== 0 || wijzigingen.length !== 1) return nr + 'terugzetten staat alleen';
      const v = Number.isInteger(w.versie) && w.versie > 0 && typeof o.versieLees === 'function' ? o.versieLees(w.versie) : null;
      if (!v) return nr + 'versie ' + String(w.versie).slice(0, 10) + ' bestaat niet (meer)';
      m = JSON.parse(JSON.stringify(flowModelVast(naam, v))); terug = w.versie; continue;
    }
    if (s === 'duur') {
      if (naam !== 'buiten') return nr + 'duur alleen voor de buitenlamp';
      if (!Number.isInteger(w.minuten) || w.minuten < FLOW_DUUR[0] || w.minuten > FLOW_DUUR[1]) return nr + 'duur 5 tot en met 60 minuten';
      m.duur_min = w.minuten; continue;
    }
    if (naam === 'buiten') return nr + s + ' kan niet bij de buitenlamp (alleen duur, aan, uit, terugzetten)';
    if (s === 'tijd_naar') {
      const j = m.tijden.indexOf(w.van);
      if (j < 0) return nr + 'tijd ' + String(w.van).slice(0, 8) + ' staat er niet in (nu: ' + m.tijden.join(', ') + ')';
      if (!tijdMag(naam, w.naar)) return nr + 'tijd ' + String(w.naar).slice(0, 8) + ' niet toegestaan (' + (naam === 'nacht' ? '21:00 tot 05:00' : '07:00 tot 17:00') + ', per 5 minuten)';
      m.tijden[j] = w.naar;
    } else if (s === 'tijd_erbij') {
      if (!tijdMag(naam, w.tijd)) return nr + 'tijd ' + String(w.tijd).slice(0, 8) + ' niet toegestaan (' + (naam === 'nacht' ? '21:00 tot 05:00' : '07:00 tot 17:00') + ', per 5 minuten)';
      if (m.tijden.indexOf(w.tijd) >= 0) return nr + 'tijd ' + w.tijd + ' staat er al in';
      m.tijden.push(w.tijd);
    } else if (s === 'tijd_eraf') {
      const j = m.tijden.indexOf(w.tijd);
      if (j < 0) return nr + 'tijd ' + String(w.tijd).slice(0, 8) + ' staat er niet in';
      m.tijden.splice(j, 1);
    } else if (s === 'zone_erbij' || s === 'zone_eraf') {
      const z = flowZoek(w.zone, zn, FLOW_ZONES);
      if (!z || z === 'dubbel') return nr + 'ruimte niet op de vaste lijst (' + zn.map(function (x) { return FLOW_ZONES[x]; }).join(', ') + ')';
      const j = m.zones.indexOf(z);
      if (s === 'zone_erbij') { if (j >= 0) return nr + FLOW_ZONES[z] + ' staat er al in'; m.zones.push(z); }
      else { if (j < 0) return nr + FLOW_ZONES[z] + ' staat er niet in'; m.zones.splice(j, 1); }
    } else {
      const a = flowZoek(w.apparaat, FLOW_APPARATEN, an);
      if (a === 'dubbel') return nr + 'twee lampen heten zo; noem het id (zie opdracht lees)';
      if (!a) return nr + 'lamp niet op de vaste lijst (zie opdracht lees)';
      const j = m.apparaten.indexOf(a);
      if (s === 'apparaat_erbij') { if (j >= 0) return nr + 'die lamp staat er al in'; m.apparaten.push(a); }
      else { if (j < 0) return nr + 'die lamp staat er niet in'; m.apparaten.splice(j, 1); }
    }
  }
  const f = flowModelToets(naam, m);
  if (f.length) return f.join('; ');
  m = flowModelVast(naam, m);
  if (flowSha(naam, m) === flowSha(naam, basis)) return 'dit voorstel verandert niets';
  return { model: m, terug_naar: terug };
}
// Gewone taal voor David: wat verandert er (alleen wat anders wordt).
function flowVerschil(naam, oud, nieuw, namen) {
  const n = namen || {}, r = [];
  const lamp = function (a) { return typeof n[a] === 'string' && n[a] ? n[a] : 'lamp ' + a.slice(0, 8); };
  if (oud.aan !== nieuw.aan) r.push(nieuw.aan ? 'Flow weer aan.' : 'Flow uit (doet dan niets meer tot je hem weer aanzet).');
  if (naam === 'buiten') { if (oud.duur_min !== nieuw.duur_min) r.push('Buitenlamp uit na ' + oud.duur_min + ' → ' + nieuw.duur_min + ' minuten.'); return r; }
  if (stabiel(oud.tijden) !== stabiel(nieuw.tijden)) {
    r.push('Tijden: ' + tijdenTekst(oud.tijden) + ' → ' + tijdenTekst(nieuw.tijden) + '.');
    // review wv4826 ZOU 1: in de nacht geldt alleen de laatste tijd altijd; zeg welke tijden alleen bij een stille begane grond gelden
    if (naam === 'nacht') r.push('Om ' + nieuw.tijden[nieuw.tijden.length - 1] + ' altijd' + (nieuw.tijden.length > 1 ? '; om ' + tijdenTekst(nieuw.tijden.slice(0, -1)) + ' alleen als op de begane grond niemand net bewoog' : '') + '.');
  }
  const bij = nieuw.zones.filter(function (z) { return oud.zones.indexOf(z) < 0; }).map(function (z) { return FLOW_ZONES[z]; })
    .concat(nieuw.apparaten.filter(function (a) { return oud.apparaten.indexOf(a) < 0; }).map(lamp));
  const af = oud.zones.filter(function (z) { return nieuw.zones.indexOf(z) < 0; }).map(function (z) { return FLOW_ZONES[z]; })
    .concat(oud.apparaten.filter(function (a) { return nieuw.apparaten.indexOf(a) < 0; }).map(lamp));
  if (bij.length) r.push('Gaat nu ook uit: ' + bij.join(', ') + '.');
  if (af.length) r.push('Gaat niet meer uit: ' + af.join(', ') + '.');
  return r;
}
function flowKinderenBoven(naam, oud, nieuw) {
  return naam === 'nacht' && nieuw.zones.some(function (z) { return FLOW_BOVEN.indexOf(z) >= 0 && oud.zones.indexOf(z) < 0; });
}
function flowSamenvat(naam, m) {
  if (naam === 'buiten') return 'de buitenlamp gaat overdag na ' + m.duur_min + ' minuten weer uit' + (m.aan ? '' : ' (flow staat uit)');
  return FLOW_KORT[naam] + ' is nu ' + tijdenTekst(m.tijden) + (m.aan ? '' : ' (flow staat uit)');
}
function flowBericht(naam, oud, nieuw, namen, terugNaar) {
  const r = flowVerschil(naam, oud, nieuw, namen);
  return '💡 **Lampflow aanpassen** — ' + FLOW_TITEL[naam] + '\n\n' + (terugNaar ? 'Terug naar versie ' + terugNaar + '.\n' : '') + r.join('\n') +
    (flowKinderenBoven(naam, oud, nieuw) ? '\n\nLet op: boven slapen de kinderen.' : '') + '\n\n✅ = zo zetten in Homey. ❌ = niets veranderen.';
}

// ── opslag (HOMEY_DIR/socev-flows, 700; bestanden 600) ─────────────────────────────────────────────────────────────────────────
function flowMap(dir) { return path.join(dir, 'socev-flows'); }
function schrijfVast(p, j) {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = p + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try { fs.writeSync(fd, JSON.stringify(j, null, 1) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, p);
  try { const d = fs.openSync(path.dirname(p), 'r'); fs.fsyncSync(d); fs.closeSync(d); } catch (e) {}
}
function flowRegLees(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'socev-flows.json'), 'utf8')); return gewoon(j) ? j : {}; } catch (e) { return {}; } }
function flowRegId(dir, naam) { const r = flowRegLees(dir)[naam]; return r && typeof r.id === 'string' && UUID.test(r.id) ? r.id : null; }
function flowRegNaam(dir, id) { const r = flowRegLees(dir); return FLOW_NAMEN.find(function (n) { return r[n] && r[n].id === id; }) || null; }
function flowCanoniekLees(dir, naam) {
  if (FLOW_NAMEN.indexOf(naam) < 0) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(flowMap(dir), naam + '.json'), 'utf8'));
    if (!j || j.flow !== naam || !Number.isInteger(j.versie) || flowModelToets(naam, j.model).length || j.sha !== flowSha(naam, j.model)) return null;
    return j;
  } catch (e) { return null; }
}
function flowVersieLees(dir, naam, versie) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(flowMap(dir), 'versies', naam + '-' + Number(versie) + '.json'), 'utf8'));
    return j && j.flow === naam && j.versie === versie && !flowModelToets(naam, j.model).length ? j.model : null;
  } catch (e) { return null; }
}
function flowCanoniekZet(dir, naam, model, door, nonce) {
  const oud = flowCanoniekLees(dir, naam), m = flowModelVast(naam, model);
  const j = { flow: naam, versie: (oud ? oud.versie : 0) + 1, sha: flowSha(naam, m), model: m, sinds: new Date().toISOString(), door: String(door || '').slice(0, 40), nonce: nonce || undefined };
  schrijfVast(path.join(flowMap(dir), 'versies', naam + '-' + j.versie + '.json'), j);
  schrijfVast(path.join(flowMap(dir), naam + '.json'), j);
  try {
    const vd = path.join(flowMap(dir), 'versies');
    fs.readdirSync(vd).filter(function (f) { const v = new RegExp('^' + naam + '-(\\d+)\\.json$').exec(f); return v && Number(v[1]) <= j.versie - FLOW_VERSIES; })
      .forEach(function (f) { try { fs.unlinkSync(path.join(vd, f)); } catch (e) {} });
  } catch (e) {}
  return j;
}
function flowTxPad(dir, naam) { return path.join(flowMap(dir), 'bezig-' + naam + '.json'); }
function flowTxLees(dir, naam) { try { return JSON.parse(fs.readFileSync(flowTxPad(dir, naam), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { onleesbaar: true }; } }
function flowTxWis(dir, naam) { try { fs.unlinkSync(flowTxPad(dir, naam)); } catch (e) { if (e.code !== 'ENOENT') throw e; } try { const d = fs.openSync(flowMap(dir), 'r'); fs.fsyncSync(d); fs.closeSync(d); } catch (e) {} }
function flowNamenLees(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(flowMap(dir), 'namen.json'), 'utf8')); return gewoon(j) && gewoon(j.apparaten) ? j : { apparaten: {} }; } catch (e) { return { apparaten: {} }; } }
function flowApparaatNamen(dir) { const n = flowNamenLees(dir).apparaten, o = {}; FLOW_APPARATEN.forEach(function (a) { if (n[a] && typeof n[a].naam === 'string') o[a] = n[a].naam; }); return o; }
// Registerrij homey-socev-flows (toestemmingenregister; alleen die bron telt). Elke fout = uit.
function registerRijAan(pad, id) {
  try { const r = JSON.parse(fs.readFileSync(pad, 'utf8')); return !!(r && Array.isArray(r.rijen) && r.rijen.some(function (x) { return x && x.id === id && x.status === 'aan'; })); }
  catch (e) { return false; }
}
function flowRegisterAan(pad) { return registerRijAan(pad, 'homey-socev-flows'); }

// ── poort in het kind: flowtools alleen in een flow-opdracht ─────────────────────────────────────────────────────────────────
function flowToets(p) {
  const nee = function (w) { throw new HomeyFout('pad', 'MCP-flowtool niet toegestaan' + (w ? ' (' + w + ')' : '')); };
  if (!flowModus || !flowDir) nee('geen flow-opdracht');
  if (!gewoon(p) || Object.keys(p).sort().join(',') !== 'arguments,name' || FLOW_SCHRIJFLIJST.indexOf(p.name) < 0 || !gewoon(p.arguments)) nee();
  const a = p.arguments, k = Object.keys(a).sort().join(',');
  if (p.name === 'list_homeys') { if (k !== '') nee('list_homeys zonder argumenten'); return true; }
  if (p.name === 'get_advanced_flow') {
    if (k !== 'flowId,homeyId' || !HOMEY_ID_VORM.test(String(a.homeyId)) || !flowRegNaam(flowDir, a.flowId)) nee('alleen een Socev-flow uit het register');
    return true;
  }
  if (flowModus !== 'schrijf') nee('schrijven alleen in flow-schrijf');
  if (k !== 'advancedFlow,advancedFlowId,homeyId' || !HOMEY_ID_VORM.test(String(a.homeyId))) nee('argumentvorm');
  const naam = flowRegNaam(flowDir, a.advancedFlowId);
  if (!naam) nee('alleen een Socev-flow uit het register');
  const f = flowKaartToets(a.advancedFlow, naam);
  if (f.length) nee('kaarttoets: ' + f.slice(0, 3).join('; '));
  return true;
}

// ── wv4912: lampen direct aan, uit en dimmen (Socev op Davids eigen vraag in een gesprek) ───────────────────────────────────────
// WAAROM. David 19-12-2026 08:15, na Socevs uitleg dat het alleen lampen kan uitzetten: "Waarom alleen uitzetten? Tuurlijk wil ik dat jij
// ook aan kan zetten hoor!" Ontwerp: 01_Ontwikkeling/Homey - lampen direct aan, uit en dimmen (bouwplan 19-12-2026).md; registerrij
// homey-lampen-direct (aan pas na Davids Ja met vingerafdruk; uit of afwezig = de route geeft 403 {uit}, ook opnieuw onder het slot).
// GRENS. Alleen LAMP_APPARATEN (de 29 lampen van FLOW_APPARATEN + Lamp Buiten; nooit Slaapmodus, slot, laadpaal of iets anders), alleen
// de capabilities onoff (waar/onwaar) en dim (0..1), hooguit LAMP_MAX lampen per opdracht. Het kind (lamp-lees | lamp-zet) mag alleen
// get_device en (lamp-zet) set_devices_capabilities_values; lampToets keurt elke aanroep in verzoekToets, ook als de route al toetste.
// GEMETEN 19-12-2026 (get_device op alle 30, mk-scripts/wv4912/meet.js): structuredContent.device {id, name, type, zoneId, state {onoff,
// dim}, capabilities {onoff, dim: {setable, ...}}, available}; 9 lampen hebben geen dim. Set-schema (tools/list): {state: {<id>: {<cap>:
// waarde}}} → {result: {<id>: {<cap>: {value} | {error}}}}; Athom: "check each result before retrying, some writes may already have
// succeeded". Daarom: één schrijfactie, daarna elke lamp teruglezen; nooit automatisch opnieuw schrijven.
// ZONES. Zone = naam of id uit FLOW_ZONES; de lampen uit FLOW_APPARATEN waarvan de ruimte (namen.json, "Begane grond > Woonkamer") die
// zone bevat, dus ook subzones. De buitenlamp hangt in Homey in zone Gang maar telt bij geen zone mee: alleen als hij genoemd wordt.
const LAMP_APPARATEN = Object.freeze(FLOW_APPARATEN.concat([FLOW_LAMP_BUITEN]));
const LAMP_BUITEN = Object.freeze({ naam: 'Lamp Buiten', ruimte: 'Buiten (in Homey zone Gang)', ook: ['buitenlamp', 'lamp buiten', 'buiten'] });
const LAMP_MAX = 10;
const LAMP_TOOLS = Object.freeze(['get_device', 'set_devices_capabilities_values']);
const LAMP_OPDRACHTEN = Object.freeze(['lamp-lees', 'lamp-zet']);
const LAMP_REGISTER_ID = 'homey-lampen-direct';
const LAMP_TERUG_MS = process.env.HOMEY_PAUZE_MS != null && Number(process.env.HOMEY_PAUZE_MS) === 0 ? 0 : 1500;   // toets: niet wachten
let lampModus = null;   // alleen in het kind gezet (kindLamp): zonder modus geen lamptool
function lampRegisterAan(pad) { return registerRijAan(pad, LAMP_REGISTER_ID); }

// {<id>: {onoff?, dim?}} → [] (goed) of foutregels. Draait in de route (via lampOpdracht), in het kind vooraf en in verzoekToets.
function lampStaatToets(st) {
  if (!gewoon(st)) return ['state ontbreekt'];
  const ids = Object.keys(st), fout = [];
  if (!ids.length || ids.length > LAMP_MAX) fout.push('1 tot en met ' + LAMP_MAX + ' lampen');
  ids.forEach(function (id) {
    if (LAMP_APPARATEN.indexOf(id) < 0) { fout.push('apparaat niet op de lamplijst'); return; }
    const w = st[id];
    if (!gewoon(w) || !Object.keys(w).length) { fout.push('lege of ongeldige waarde'); return; }
    Object.keys(w).forEach(function (k) {
      if (k === 'onoff') { if (typeof w[k] !== 'boolean') fout.push('onoff is true of false'); }
      else if (k === 'dim') { if (typeof w[k] !== 'number' || !Number.isFinite(w[k]) || w[k] < 0 || w[k] > 1) fout.push('dim 0 tot en met 1'); }
      else fout.push('alleen onoff en dim');
    });
  });
  return fout;
}
function lampToets(p) {
  const nee = function (w) { throw new HomeyFout('pad', 'MCP-lamptool niet toegestaan' + (w ? ' (' + w + ')' : '')); };
  if (!lampModus) nee('geen lamp-opdracht');
  if (!gewoon(p) || Object.keys(p).sort().join(',') !== 'arguments,name' || LAMP_TOOLS.indexOf(p.name) < 0 || !gewoon(p.arguments)) nee();
  const a = p.arguments, k = Object.keys(a).sort().join(',');
  if (p.name === 'get_device') {
    if (k !== 'deviceId' || typeof a.deviceId !== 'string' || LAMP_APPARATEN.indexOf(a.deviceId) < 0) nee('get_device alleen op een lamp van de lijst');
    return true;
  }
  if (lampModus !== 'zet') nee('schrijven alleen in lamp-zet');
  if (k !== 'state') nee('argumentvorm');
  const f = lampStaatToets(a.state);
  if (f.length) nee(f.slice(0, 3).join('; '));
  return true;
}
// Namen en ruimten (namen.json uit wv4826 + de buitenlamp) → {<id>: {naam, ruimte}}
function lampNamen(dir) {
  const n = flowNamenLees(dir).apparaten, o = {};
  FLOW_APPARATEN.forEach(function (a) { if (gewoon(n[a])) o[a] = { naam: typeof n[a].naam === 'string' ? n[a].naam : null, ruimte: typeof n[a].ruimte === 'string' ? n[a].ruimte : null }; });
  o[FLOW_LAMP_BUITEN] = { naam: LAMP_BUITEN.naam, ruimte: LAMP_BUITEN.ruimte };
  return o;
}
function lampZone(wat) {
  if (typeof wat !== 'string' || !wat.trim() || wat.length > 80) return null;
  const w = wat.trim();
  if (Object.hasOwn(FLOW_ZONES, w)) return FLOW_ZONES[w];
  return Object.values(FLOW_ZONES).find(function (z) { return z.toLowerCase() === w.toLowerCase(); }) || null;
}
function lampInZone(ruimte, zone) { return typeof ruimte === 'string' && ruimte.split('>').map(function (x) { return x.trim().toLowerCase(); }).indexOf(zone.toLowerCase()) >= 0; }
function lampZoek(wat, namen) {
  if (typeof wat !== 'string' || !wat.trim() || wat.length > 80) return null;
  const w = wat.trim().toLowerCase();
  if (LAMP_BUITEN.ook.indexOf(w) >= 0) return FLOW_LAMP_BUITEN;
  const nm = {}; LAMP_APPARATEN.forEach(function (id) { if (namen[id] && namen[id].naam) nm[id] = namen[id].naam; });
  return flowZoek(wat, LAMP_APPARATEN, nm);
}
// Route-invoer → { ids, state } of een foutzin (400). soort lees: lampen mag ontbreken (= alle); zet: elke regel aan en/of dim (0..100).
function lampOpdracht(soort, lampen, namen) {
  if (soort !== 'lees' && soort !== 'zet') return 'opdracht: lees of zet';
  namen = namen || {};
  if (soort === 'lees' && lampen === undefined) return { ids: LAMP_APPARATEN.slice(), state: null };
  if (!Array.isArray(lampen) || !lampen.length || lampen.length > LAMP_MAX) return 'lampen: een lijst met 1 tot en met ' + LAMP_MAX + ' regels ({apparaat} of {zone}' + (soort === 'zet' ? ', met aan en/of dim' : '') + ')';
  const mag = soort === 'zet' ? ['apparaat', 'zone', 'aan', 'dim'] : ['apparaat', 'zone'];
  const state = {}, volg = [];
  for (let i = 0; i < lampen.length; i++) {
    const r = lampen[i], nr = 'regel ' + (i + 1) + ': ';
    if (!gewoon(r)) return nr + 'verwacht een object';
    if (Object.keys(r).some(function (k) { return mag.indexOf(k) < 0; })) return nr + 'alleen de velden ' + mag.join(', ');
    if ((r.apparaat !== undefined) === (r.zone !== undefined)) return nr + 'precies één van apparaat of zone';
    let ids;
    if (r.apparaat !== undefined) {
      const a = lampZoek(r.apparaat, namen);
      if (a === 'dubbel') return nr + 'meer lampen heten "' + tekst(String(r.apparaat), 40) + '"; gebruik het id uit lees';
      if (!a) return nr + 'onbekende lamp "' + tekst(String(r.apparaat), 40) + '": alleen lampen uit de lijst van lees (nooit slot, laadpaal of ander apparaat)';
      ids = [a];
    } else {
      const z = lampZone(r.zone);
      if (!z) return nr + 'onbekende zone; kies uit ' + Object.values(FLOW_ZONES).join(', ');
      ids = FLOW_APPARATEN.filter(function (id) { return namen[id] && lampInZone(namen[id].ruimte, z); });
      if (!ids.length) return nr + 'geen lampen bekend in ' + z;
    }
    let w = null;
    if (soort === 'zet') {
      if (r.aan === undefined && r.dim === undefined) return nr + 'geef aan (true/false) en/of dim (0 tot en met 100)';
      if (r.aan !== undefined && typeof r.aan !== 'boolean') return nr + 'aan is true of false';
      if (r.dim !== undefined && (typeof r.dim !== 'number' || !Number.isFinite(r.dim) || r.dim < 0 || r.dim > 100)) return nr + 'dim is een getal van 0 tot en met 100 (procent)';
      if (r.aan === false && r.dim > 0) return nr + 'uit met een dimstand kan niet; kies aan met dim, of alleen uit';
      w = {};
      if (r.aan !== undefined) w.onoff = r.aan;
      if (r.dim !== undefined) { w.dim = Math.round(r.dim) / 100; if (w.dim > 0 && r.aan === undefined) w.onoff = true; }
    }
    for (const id of ids) {
      if (volg.indexOf(id) >= 0) {
        if (w && stabiel(state[id]) !== stabiel(w)) return nr + '"' + ((namen[id] && namen[id].naam) || id) + '" staat al eerder in de opdracht met een andere stand';
        continue;
      }
      volg.push(id);
      if (w) state[id] = Object.assign({}, w);
    }
  }
  if (soort === 'zet') {
    if (volg.length > LAMP_MAX) return 'hooguit ' + LAMP_MAX + ' lampen per opdracht (dit zijn er ' + volg.length + '); splits per ruimte, bijvoorbeeld eerst Woonkamer en Eetkamer, dan Keuken, Gang, WC en Berging';
    const f = lampStaatToets(state);
    if (f.length) return f.join('; ');
  }
  return { ids: volg, state: soort === 'zet' ? state : null };
}

// ── kind: lamp-lees | lamp-zet ─────────────────────────────────────────────────────────────────────────────────────────────────
function lampVorm(d, namen) {
  const st = gewoon(d.state) ? d.state : {}, c = gewoon(d.capabilities) ? d.capabilities : {};
  const dim = typeof st.dim === 'number' && Number.isFinite(st.dim) ? st.dim : null, n = namen[d.id] || {};
  return { id: d.id, naam: tekst(d.name, 60) || n.naam || null, ruimte: n.ruimte || null, aan: typeof st.onoff === 'boolean' ? st.onoff : null,
    dim: dim == null ? null : Math.round(dim * 100), kan_dimmen: !!(gewoon(c.dim) && c.dim.setable === true),
    kan_schakelen: !!(gewoon(c.onoff) && c.onoff.setable === true), bereikbaar: d.available !== false, _dim: dim };
}
async function lampHaal(token, staat, id, namen) {
  const r = await rpc(token, staat, 'tools/call', { name: 'get_device', arguments: { deviceId: id } }, staat.n++);
  if (r && r.isError) throw new HomeyFout('mcp', 'get_device gaf een fout');
  const d = r && gewoon(r.structuredContent) && gewoon(r.structuredContent.device) ? r.structuredContent.device : null;
  if (!d || d.id !== id) throw new HomeyFout('mcp', 'get_device gaf een ander of geen apparaat');
  return lampVorm(d, namen);
}
function lampKlopt(l, w) {
  if (!l) return false;
  if (w.onoff !== undefined && l.aan !== w.onoff) return false;
  if (w.dim !== undefined && (l._dim == null || Math.abs(l._dim - w.dim) > 0.015)) return false;
  return true;
}
function lampUit(l) { const o = {}; Object.keys(l).forEach(function (k) { if (k[0] !== '_') o[k] = l[k]; }); return o; }
async function kindLamp(opdracht, invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  flowModus = null; flowDir = null;
  lampModus = opdracht === 'lamp-zet' ? 'zet' : 'lees';
  const namen = lampNamen(dir);
  let ids, state = null;
  if (lampModus === 'zet') {
    state = invoer.zet;
    const f = lampStaatToets(state);
    if (f.length) throw new HomeyFout('invoer', 'lampopdracht ongeldig: ' + f.slice(0, 3).join('; '));
    ids = Object.keys(state);
  } else {
    ids = invoer.lampen === undefined ? LAMP_APPARATEN.slice() : invoer.lampen;
    if (!Array.isArray(ids) || !ids.length || ids.length > LAMP_APPARATEN.length || !ids.every(function (a) { return LAMP_APPARATEN.indexOf(a) >= 0; }) || new Set(ids).size !== ids.length) throw new HomeyFout('invoer', 'lampen alleen uit de vaste lijst, elk één keer');
  }
  const staat = { sessie: null, protocol: PROTOCOL, n: 2 };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  if (lampModus === 'lees') {
    const lampen = [];
    for (const id of ids) {
      try { lampen.push(lampUit(await lampHaal(token, staat, id, namen))); }
      catch (e) { if (e && (e.reden === 'token' || e.reden === 'scope')) throw e; lampen.push({ id: id, naam: (namen[id] && namen[id].naam) || null, ruimte: (namen[id] && namen[id].ruimte) || null, fout: 'niet te lezen' }); }
    }
    return { ok: true, soort: opdracht, lampen: lampen };
  }
  // zet: eerst lezen (kan deze lamp dit?), dan één schrijfactie, dan teruglezen
  const voor = {};
  for (const id of ids) voor[id] = await lampHaal(token, staat, id, namen);
  const kanNiet = ids.filter(function (id) { return (state[id].dim !== undefined && !voor[id].kan_dimmen) || (state[id].onoff !== undefined && !voor[id].kan_schakelen); });
  if (kanNiet.length) return { ok: false, soort: opdracht, reden: 'kan_niet', fout: 'kan dit niet: ' + kanNiet.map(function (id) { return voor[id].naam || id; }).join(', '),
    lampen: kanNiet.map(function (id) { return { id: id, naam: voor[id].naam, kan_dimmen: voor[id].kan_dimmen, kan_schakelen: voor[id].kan_schakelen }; }) };
  let antwoord = null, res = null;
  try { res = await rpc(token, staat, 'tools/call', { name: 'set_devices_capabilities_values', arguments: { state: state } }, staat.n++); antwoord = 'ja'; }
  catch (e) {
    if (e && (e.reden === 'mcp' || e.reden === 'token' || e.reden === 'scope' || (e.reden === 'http' && e.status >= 400 && e.status < 500))) antwoord = 'geweigerd';
    else if (e && (e.reden === 'netwerk' || e.reden === 'http')) antwoord = 'geen';
    else throw e;
  }
  const uitslag = res && gewoon(res.structuredContent) && gewoon(res.structuredContent.result) ? res.structuredContent.result : {};
  if (LAMP_TERUG_MS) await slaap(LAMP_TERUG_MS);
  const terug = {};
  const lees = async function (id) { try { terug[id] = await lampHaal(token, staat, id, namen); } catch (e) { terug[id] = null; } };
  for (const id of ids) await lees(id);
  const laat = ids.filter(function (id) { return !lampKlopt(terug[id], state[id]); });
  if (laat.length) { if (LAMP_TERUG_MS) await slaap(2 * LAMP_TERUG_MS); for (const id of laat) await lees(id); }   // alleen opnieuw LEZEN (Zigbee kan even duren)
  const lampen = ids.map(function (id) {
    const t = terug[id], u = gewoon(uitslag[id]) ? uitslag[id] : {};
    const fout = Object.keys(u).filter(function (k) { return gewoon(u[k]) && typeof u[k].error === 'string'; }).map(function (k) { return k + ': ' + tekst(u[k].error, 80); });
    const o = { id: id, naam: (t && t.naam) || voor[id].naam, ruimte: voor[id].ruimte, gevraagd: { aan: state[id].onoff, dim: state[id].dim === undefined ? undefined : Math.round(state[id].dim * 100) },
      aan: t ? t.aan : null, dim: t ? t.dim : null, gelukt: lampKlopt(t, state[id]) };
    if (!t) o.fout = 'niet terug te lezen';
    else if (fout.length) o.fout = fout.join('; ');
    return o;
  });
  return { ok: true, soort: opdracht, antwoord: antwoord, alle_gelukt: lampen.every(function (l) { return l.gelukt; }), lampen: lampen };
}

// ── wv5456 (1-1-2027): tijden in huis bewaren ─────────────────────────────────────────────────────────────────────────────
// WAAROM. David vroeg of de Google-camera's met de sensoren samen leefpatronen kunnen laten zien, om het licht slimmer te sturen. Homey bewaart
// van elke ja/nee-sensor alleen de laatste 50 wissels (gemeten: eetkamer 1,3 uur, achterdeur 0,8 uur op oudejaarsavond) en van de camera's
// niets. HOE. Opdracht huis, zonder taalmodel: elke ronde de bewegingssensoren, deuren en het voordeurslot (HUIS_SNEL), om de HUIS_LAMP_MS ook de
// lampen; nieuwe wissels naar HOMEY_DIR/huis-tijden.sqlite (sleutel bron + tijd, dus nooit dubbel). Camera's: de Socev-flow "Tijden van persoon
// buiten" telt per seintje één op in een getalvariabele; Insights geeft het verloop (5 s in lastHour, anders 5 min), elke stap = één tijdstip.
// Zijn alle 50 wissels nieuwer dan wat we hadden, dan staat dat als gat in de tabel: afwezigheid is dan geen meting. Alleen tijd, bron en
// aan/uit; geen namen (lampen heten lamp:<eerste 8 tekens van het id>), geen beeld, geen Withings.
const HUIS_SNEL = Object.freeze({
  beweging_wc: 'homey:device:ce293403-330b-41b3-8587-1b473614f58b:alarm_motion', beweging_berging: 'homey:device:f2708051-8027-4f65-a655-5844e4a4dcc3:alarm_motion',
  beweging_keuken: 'homey:device:b13440b2-786b-4bff-b05f-14b852b6ed36:alarm_motion', beweging_eetkamer: 'homey:device:3d31ebe0-437c-4e97-b93a-7df716abff50:alarm_motion',
  deur_voor: 'homey:device:cd31c3ff-4c6c-44ca-8fa7-5ec34ab075b4:alarm_contact', deur_achter: 'homey:device:72620f9b-5d2e-43c5-9249-763976021f9b:alarm_contact',
  deur_garage: 'homey:device:9cc2e682-5b55-405a-97b3-6cdeaf951a5b:alarm_contact', slot_voor: 'homey:device:24d4eb6b-d27c-43ee-87d2-0a20171b9fcc:onoff',
});
const HUIS_TELLERS = Object.freeze({ persoon_voordeur: '9603429c-1da0-47a3-8528-48a80cbcbe8f', aangebeld: 'b27c7c6e-40a1-487a-bf57-33b20d57d210', persoon_oprit: '0455b138-c2c2-44dd-8553-75506c30b945' });
const HUIS_MAX = 50, HUIS_LAMP_MS = 3 * 3600 * 1000, HUIS_FIJN_MS = 55 * 60 * 1000, HUIS_BLIND_MS = 12 * 60 * 1000;
let huisModus = false;   // alleen in het kind gezet (kindHuis)
function huisLampen() { const o = {}; LAMP_APPARATEN.forEach(function (id) { o['lamp:' + id.slice(0, 8)] = 'homey:device:' + id + ':onoff'; }); return o; }
function huisToets(p) {
  const nee = function () { throw new HomeyFout('pad', 'MCP-tool niet toegestaan'); };
  if (!gewoon(p) || Object.keys(p).sort().join(',') !== 'arguments,name' || !gewoon(p.arguments)) nee();
  const a = p.arguments, k = Object.keys(a).sort().join(',');
  if (p.name === 'list_variables') { if (k !== '') nee(); return true; }
  if (p.name === 'get_insights_log_entries_boolean') { if (k !== 'logId' || Object.values(HUIS_SNEL).concat(Object.values(huisLampen())).indexOf(a.logId) < 0) nee(); return true; }
  if (p.name !== 'get_insights_log_entries_number' || k !== 'logId,resolution' || ['lastHour', 'last24Hours'].indexOf(a.resolution) < 0) nee();
  if (Object.values(HUIS_TELLERS).map(function (v) { return 'homey:manager:logic:' + v; }).indexOf(a.logId) < 0) nee();
  return true;
}
function huisDb(dir) {
  const { DatabaseSync } = require('node:sqlite');
  mapKlaar(dir);
  const f = path.join(dir, 'huis-tijden.sqlite'), db = new DatabaseSync(f);
  fs.chmodSync(f, 0o600);
  db.exec("pragma busy_timeout = 5000; create table if not exists gebeurtenis (bron text not null, t text not null, aan integer not null, aantal integer not null default 1, nauw_s integer not null, primary key (bron, t)) without rowid;"
    + "create table if not exists gat (bron text not null, van text not null, tot text not null, primary key (bron, van)) without rowid;"
    + "create table if not exists stand (bron text primary key, t text, v real, gelezen text not null) without rowid;");
  return db;
}
// Ja/nee-reeks [{t, v}] + laatst bekende wissel + laatste geslaagde lezing → { rijen: [[t, aan]], gaten: [[van, tot]] }. Een gat alleen als de
// reeks vol is (HUIS_MAX) en haar oudste wissel nieuwer is dan die lezing; het begint bij de lezing (tot dan was alles binnen).
function huisWissels(reeks, vorigeT, gelezen) {
  const r = (Array.isArray(reeks) ? reeks : []).filter(function (x) { return x && typeof x.v === 'boolean' && Number.isFinite(Date.parse(x.t)); })
    .map(function (x) { return [new Date(x.t).toISOString(), x.v ? 1 : 0]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
  const gaten = gelezen && r.length >= HUIS_MAX && r[0][0] > gelezen ? [[gelezen, r[0][0]]] : [];
  return { rijen: vorigeT ? r.filter(function (x) { return x[0] > vorigeT; }) : r, gaten: gaten };
}
// Tellerreeks + vorige stand {t, v} → { rijen: [[t, aantal]], t, v }. Blokken zijn gemiddelden: naar boven afgerond hoort de stap bij het blok
// waarin hij viel. Lager dan voorheen = teller teruggezet: nieuwe stand, geen tijdstip. Zonder vorige stand: alleen de stand vastleggen.
// Telde hij door in een stuk zonder waarden van meer dan HUIS_BLIND_MS, dan is het tijdstip onbekend: gat in plaats van een verzonnen tijd.
function huisStappen(reeks, vorig) {
  let v = vorig ? vorig.v : null, t = vorig ? vorig.t : null; const rijen = [], gaten = [];
  (Array.isArray(reeks) ? reeks : []).map(function (x) { return [Date.parse(x && x.t), getal(x && x.v)]; }).filter(function (x) { return Number.isFinite(x[0]) && x[1] != null; })
    .sort(function (a, b) { return a[0] - b[0]; }).forEach(function (x) {
      const iso = new Date(x[0]).toISOString(), w = Math.ceil(x[1] - 0.001);
      if (t && iso <= t) return;
      if (v != null && w > v) { if (t && x[0] - Date.parse(t) > HUIS_BLIND_MS) gaten.push([t, iso]); else rijen.push([iso, w - v]); }
      v = w; t = iso;
    });
  return { rijen: rijen, t: t, v: v, gaten: gaten };
}
async function kindHuis(invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  huisModus = true;
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  let n = 2;
  const nu = new Date().toISOString(), db = huisDb(dir), nieuw = {}, gaten = [], fouten = []; let gelukt = 0;
  const roepTool = function (naam, a) { return rpc(token, staat, 'tools/call', { name: naam, arguments: a }, n++); };
  const standLees = db.prepare('select t, v, gelezen from stand where bron = ?'), rijZet = db.prepare('insert or ignore into gebeurtenis (bron, t, aan, aantal, nauw_s) values (?, ?, ?, ?, ?)');
  const gatZet = db.prepare('insert or ignore into gat (bron, van, tot) values (?, ?, ?)'), standZet = db.prepare('insert or replace into stand (bron, t, v, gelezen) values (?, ?, ?, ?)');
  const bewaar = function (bron, rijen, gat, t, v) {   // rijen, gaten en stand samen of niet
    db.exec('begin immediate');
    try {
      let c = 0; rijen.forEach(function (r) { c += Number(rijZet.run(bron, r[0], r[1], r[2], r[3]).changes); });
      gat.forEach(function (g) { gatZet.run(bron, g[0], g[1]); }); if (gat.length) gaten.push(bron);
      standZet.run(bron, t, v, nu); db.exec('commit'); gelukt++; if (c) nieuw[bron] = c;
    } catch (e) { db.exec('rollback'); throw e; }
  };
  // Eén bron die Athom weigert houdt de rest niet tegen; netwerk, token en databank wel.
  const een = async function (bron, doe) { try { await doe(); } catch (e) { if (e.reden !== 'mcp') throw e; fouten.push(bron); } };
  try {
    const lampLaatst = db.prepare("select max(gelezen) as g from stand where bron like 'lamp:%'").get();
    const lampen = huisLampen(), metLampen = !lampLaatst.g || Date.now() - Date.parse(lampLaatst.g) >= HUIS_LAMP_MS;   // jongste lezing: één lamp die faalt trekt niet elke ronde alles mee
    const logs = Object.assign({}, HUIS_SNEL, metLampen ? lampen : {});
    for (const bron of Object.keys(logs)) await een(bron, async function () {
      const s = standLees.get(bron), w = huisWissels(gestructureerd(await roepTool('get_insights_log_entries_boolean', { logId: logs[bron] }), 'entries'), s && s.t, s && s.gelezen);
      bewaar(bron, w.rijen.map(function (r) { return [r[0], r[1], 1, 0]; }), w.gaten, w.rijen.length ? w.rijen[w.rijen.length - 1][0] : s ? s.t : null, null);
    });
    await een('tellers', async function () {
      const vars = gestructureerd(await roepTool('list_variables', {}), 'variables');
      for (const bron of Object.keys(HUIS_TELLERS)) await een(bron, async function () {
        const x = vars.find(function (y) { return y && y.id === HUIS_TELLERS[bron]; }), v = x ? getal(x.value) : null, s = standLees.get(bron);
        if (v == null) throw new HomeyFout('mcp', 'teller ontbreekt');
        if (!s) return bewaar(bron, [], [], nu, v);   // eerste keer: alleen de beginstand
        if (v === s.v) return bewaar(bron, [], [], nu, v);   // niets gebeurd: één kleine lijst in plaats van drie reeksen
        const fijn = Date.now() - Date.parse(s.t) < HUIS_FIJN_MS;
        const st = huisStappen(gestructureerd(await roepTool('get_insights_log_entries_number', { logId: 'homey:manager:logic:' + HUIS_TELLERS[bron], resolution: fijn ? 'lastHour' : 'last24Hours' }), 'entries'), s);
        bewaar(bron, st.rijen.map(function (r) { return [r[0], 1, r[1], fijn ? 5 : 300]; }), st.gaten, st.t, st.v);
      });
    });
    if (!gelukt) throw new HomeyFout('mcp', 'geen enkele bron gaf tijden');
    return { ok: true, soort: 'huis', tijd: nu, nieuw: nieuw, gaten: gaten, fouten: fouten, lampen: metLampen };
  } finally { db.close(); }
}
// ── kind: flow-lees | flow-herstel | flow-schrijf | flow-omzet (wv4826) ──────────────────────────────────────────────────────────
function flowInhoud(res) {
  if (res && res.isError) throw new HomeyFout('mcp', 'MCP-flowtool gaf een fout');
  const sc = res && res.structuredContent;
  if (gewoon(sc)) return sc;
  throw new HomeyFout('mcp', 'MCP-flowtool zonder gestructureerd antwoord');
}
async function flowSessie(token) {
  const staat = { sessie: null, protocol: PROTOCOL, n: 2 };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  const hs = flowInhoud(await rpc(token, staat, 'tools/call', { name: 'list_homeys', arguments: {} }, staat.n++));
  const h = Array.isArray(hs.homeys) ? hs.homeys : [];
  if (h.length !== 1 || !HOMEY_ID_VORM.test(String(h[0] && h[0].id))) throw new HomeyFout('homey', 'niet precies één Homey (' + h.length + ')');
  staat.homeyId = h[0].id;
  return staat;
}
async function flowHaal(token, staat, flowId) {
  const r = flowInhoud(await rpc(token, staat, 'tools/call', { name: 'get_advanced_flow', arguments: { homeyId: staat.homeyId, flowId: flowId } }, staat.n++));
  const a = gewoon(r.advancedFlow) ? r.advancedFlow : null;
  if (!a || a.id !== flowId) throw new HomeyFout('mcp', 'get_advanced_flow gaf een andere of geen flow');
  return a;
}
// Open transactie van één flow afhandelen (ontwerp § 3a). → 'geen' | 'nieuw' | 'oud' | 'onzeker' | 'conflict' | 'onleesbaar'
async function flowHerstelEen(token, staat, dir, naam) {
  const tx = flowTxLees(dir, naam);
  if (!tx) return 'geen';
  if (tx.onleesbaar || flowModelToets(naam, tx.oud_model).length || flowModelToets(naam, tx.nieuw_model).length) return 'onleesbaar';
  const id = flowRegId(dir, naam);
  if (!id) return 'onleesbaar';
  const nu = flowNorm(await flowHaal(token, staat, id));
  if (nu === flowNorm(flowRender(naam, tx.nieuw_model))) {
    const c = flowCanoniekLees(dir, naam);
    if (!c || c.sha !== flowSha(naam, tx.nieuw_model)) flowCanoniekZet(dir, naam, tx.nieuw_model, 'herstel', tx.nonce);
    flowTxWis(dir, naam);
    return 'nieuw';
  }
  if (nu === flowNorm(flowRender(naam, tx.oud_model))) {
    if (tx.antwoord === true) { flowTxWis(dir, naam); return 'oud'; }
    return 'onzeker';
  }
  return 'conflict';
}
async function kindFlow(opdracht, invoer, dir) {
  const token = invoer.access;
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new HomeyFout('token', 'geen access token');
  flowModus = opdracht === 'flow-schrijf' ? 'schrijf' : 'lees'; flowDir = dir;
  const staat = await flowSessie(token);
  if (opdracht === 'flow-lees' || opdracht === 'flow-omzet') {
    // flow-lees: per flow gelijk aan de canonieke kopie? flow-omzet (machinekamer, eenmalig): canonieke kopie v1 uit de huidige flow,
    // alleen als render(model) genormaliseerd precies gelijk is aan wat Homey teruggeeft en er nog geen canonieke kopie is.
    const per = {};
    for (const naam of FLOW_NAMEN) {
      const id = flowRegId(dir, naam);
      if (!id) { per[naam] = { fout: 'niet in het register' }; continue; }
      const a = await flowHaal(token, staat, id);
      const c = flowCanoniekLees(dir, naam);
      const p = { enabled: a.enabled === true, broken: a.broken === true, canoniek: c ? c.versie : null, transactie: !!flowTxLees(dir, naam) };
      if (c) p.gelijk = flowNorm(a) === flowNorm(flowRender(naam, c.model));
      if (opdracht === 'flow-omzet' && !c) {
        const m = flowModelUit(naam, a);
        if (m) { flowCanoniekZet(dir, naam, m, 'omzetting'); p.omgezet = true; p.canoniek = 1; p.gelijk = true; }
        else p.fout = 'past niet in de modelvorm of render wijkt af; niets vastgelegd';
      }
      per[naam] = p;
    }
    return { ok: Object.keys(per).every(function (n) { return !per[n].fout; }), soort: opdracht, per: per };
  }
  if (opdracht === 'flow-herstel') {
    const per = {};
    for (const naam of FLOW_NAMEN) if (flowTxLees(dir, naam)) per[naam] = await flowHerstelEen(token, staat, dir, naam);
    return { ok: true, soort: opdracht, per: per };
  }
  // flow-schrijf (alleen na Davids ✅; het hoofdproces houdt het slot vast en toetste de registerrij onder dat slot)
  const naam = invoer.flow;
  if (FLOW_NAMEN.indexOf(naam) < 0) throw new HomeyFout('invoer', 'flow ontbreekt');
  const uit = function (uitkomst, x) { return Object.assign({ ok: uitkomst === 'gelukt', soort: opdracht, flow: naam, uitkomst: uitkomst }, x || {}); };
  if (flowTxLees(dir, naam)) {
    const h = await flowHerstelEen(token, staat, dir, naam);
    if (flowTxLees(dir, naam)) return uit('blokkade', { herstel: h });
  }
  const basis = flowCanoniekLees(dir, naam);
  if (!basis || basis.sha !== invoer.basis_sha) return uit('verouderd');
  if (flowModelToets(naam, invoer.nieuw_model).length || flowSha(naam, invoer.nieuw_model) !== invoer.nieuw_sha) throw new HomeyFout('invoer', 'nieuw model ongeldig');
  const nieuwJson = flowRender(naam, invoer.nieuw_model);
  const kt = flowKaartToets(nieuwJson, naam);
  if (kt.length) throw new HomeyFout('kaarttoets', 'kaarttoets: ' + kt.slice(0, 3).join('; '));
  const id = flowRegId(dir, naam);
  if (!id) throw new HomeyFout('register', 'flow niet in het register');
  const oudNorm = flowNorm(flowRender(naam, basis.model)), nieuwNorm = flowNorm(nieuwJson);
  if (flowNorm(await flowHaal(token, staat, id)) !== oudNorm) return uit('zelf_aangepast');
  const tx = { nonce: String(invoer.nonce || '').slice(0, 64), flow: naam, oud_sha: basis.sha, nieuw_sha: invoer.nieuw_sha, oud_model: basis.model,
    nieuw_model: flowModelVast(naam, invoer.nieuw_model), sinds: new Date().toISOString(), antwoord: false };
  schrijfVast(flowTxPad(dir, naam), tx);
  let antwoord = false;
  try { await rpc(token, staat, 'tools/call', { name: 'update_advanced_flow', arguments: { homeyId: staat.homeyId, advancedFlowId: id, advancedFlow: nieuwJson } }, staat.n++); antwoord = true; }
  catch (e) {
    // Athom antwoordde (JSON-RPC-fout, 401, 403, andere 4xx): de update is beëindigd. Netwerkfout, time-out of 5xx: onbekend of hij aankwam.
    if (e && (e.reden === 'mcp' || e.reden === 'token' || e.reden === 'scope' || (e.reden === 'http' && e.status >= 400 && e.status < 500))) antwoord = true;
    else if (!(e && (e.reden === 'netwerk' || e.reden === 'http'))) throw e;
  }
  if (antwoord) { tx.antwoord = true; schrijfVast(flowTxPad(dir, naam), tx); }
  let terug;
  try { terug = flowNorm(await flowHaal(token, staat, id)); } catch (e) { return uit('onzeker', { antwoord: antwoord }); }
  if (terug === nieuwNorm) { const c = flowCanoniekZet(dir, naam, invoer.nieuw_model, 'david', tx.nonce); flowTxWis(dir, naam); return uit('gelukt', { versie: c.versie }); }
  if (terug === oudNorm) { if (antwoord) { flowTxWis(dir, naam); return uit('niet_gelukt'); } return uit('onzeker', { antwoord: false }); }
  return uit('conflict');
}

function kindStand(dir) {
  let t = null; try { t = JSON.parse(fs.readFileSync(path.join(dir, 'tools.json'), 'utf8')); } catch (e) {}
  return { ok: true, nood: !!noodLees(dir), dood: !!doodLees(dir), tools: t ? { tijd: t.tijd, server: t.server, aantal: t.tools, alleen_lezen: t.alleen_lezen, namen: (t.lijst || []).map(function (x) { return x.naam; }) } : null };
}
async function kind(opdracht, invoer, dir) {
  if (opdracht === 'stand') return kindStand(dir);
  if (opdracht === 'meet') return kindMeet(invoer, dir);
  if (opdracht === 'lees') return kindLees(invoer, dir);
  if (opdracht === 'nu') return kindNu(invoer, dir);   // wv3586
  if (opdracht === 'stekker') return kindStekker(invoer);   // wv5444
  if (opdracht === 'huis') return kindHuis(invoer, dir);   // wv5456
  if (FLOW_OPDRACHTEN.indexOf(opdracht) >= 0) return kindFlow(opdracht, invoer, dir);   // wv4826
  if (LAMP_OPDRACHTEN.indexOf(opdracht) >= 0) return kindLamp(opdracht, invoer, dir);   // wv4912
  if (opdracht !== 'wissel' && opdracht !== 'ververs') throw new HomeyFout('opdracht', 'opdracht: wissel, ververs, meet, lees, nu, stekker, huis, stand, ' + FLOW_OPDRACHTEN.concat(LAMP_OPDRACHTEN).join(', '));
  const id = String(invoer.client_id || ''), geheim = String(invoer.client_secret || '');
  if (!id || !geheim) throw new HomeyFout('sleutel', 'client-id of -secret ontbreekt');
  let form;
  if (opdracht === 'wissel') {
    if (typeof invoer.code !== 'string' || !/^[\x21-\x7e]{1,2000}$/.test(invoer.code)) throw new HomeyFout('invoer', 'code ongeldig');
    form = { grant_type: 'authorization_code', code: invoer.code, redirect_uri: REDIRECT };
  } else {
    if (!TOKEN_VORM.test(String(invoer.refresh || ''))) throw new HomeyFout('invoer', 'refresh token ontbreekt');
    form = { grant_type: 'refresh_token', refresh_token: invoer.refresh };
  }
  const t = await tokenVraag(id, geheim, form);
  const refresh = t.refresh || (opdracht === 'ververs' ? invoer.refresh : null);
  if (refresh) noodSchrijf(dir, refresh);   // vóór stdout: een eenmalig nieuw token staat duurzaam op schijf
  return { ok: true, _access: t.access, _refresh: refresh, verloopt_s: t.verloopt_s, nieuw_refresh: !!t.refresh, scope: t.scope };
}

// ── Pod-koppeling van Homey (wv3886, 22-11-2026) ─────────────────────────────────────────────────────────────────────────────────
// WAAROM HIER. Davids ontwerpregel (OVIS-ontwerplijnen § 4.4: gegevens, logica en weergave gescheiden) en de Data Manager (DM9, 22-11)
// vroegen om de homey*-functies uit server.js te halen (zoals wv3883 met OVIS Code). Ze staan hier ongewijzigd (wv3460 koppeling, wv3462
// fasemeting, wv3482 herpogingen, wv3586 momentopname); server.js roept homeyMod.pod(S) één keer aan en houdt alleen de koppeling
// (HOMEY_DIR, HOMEY_SCRIPT, timers, router, /smal, /health, App Energie). S levert alles van de server als getter (lui gelezen: geen TDZ
// bij het laden; een toets die een global vervangt ziet die meteen). mod = de module met ronde/terug/stateOpen/linkMaak/vaultBlok/blokZet
// (standaard deze exports; test/homey-route.test.js geeft een nepmodule). Date uit S zodat een toets de klok kan zetten. pod() doet bij
// het laden niets (ook niet als kindproces): alleen let-staat in de closure, geen timers.
function pod(S, mod) {
  const homeyMod = mod || module.exports;
  const Date = S.Date || global.Date;
  const HOMEY_TERUG_PER_UUR = 30;
  const homeyTerugTijden = [];
  let homeyBezig = false;
  function homeyIsPad(req) { return S.reqPath(req) === '/homey/terug'; }
  async function homeyKluisLees() {
    const rijen = await S.tibberMgmt("select name, decrypted_secret as w from vault.decrypted_secrets where name in ('homey_mcp_client_id', 'homey_mcp_client_secret', 'homey_mcp_refresh')");
    const w = { client_id: '', client_secret: '', refresh: '' };
    rijen.forEach(function (x) {
      if (x && x.name === 'homey_mcp_client_id') w.client_id = String(x.w || '').trim();
      if (x && x.name === 'homey_mcp_client_secret') w.client_secret = String(x.w || '').trim();
      if (x && x.name === 'homey_mcp_refresh') w.refresh = String(x.w || '').trim();
    });
    return w;
  }
  async function homeyKluisZet(waarde) {
    if (typeof waarde !== 'string' || !/^[A-Za-z0-9._~+\/=-]{16,4096}$/.test(waarde)) throw new Error('token heeft een onverwachte vorm');
    const n = (await S.tibberMgmt("select count(*)::int as n from vault.secrets where name = 'homey_mcp_refresh'"))[0];
    if (!n || (n.n !== 0 && n.n !== 1)) throw new Error('kluis: homey_mcp_refresh niet eenduidig');
    const q = n.n === 1 ? "select count(*)::int as n from (select vault.update_secret(id, $hm$" + waarde + "$hm$) from vault.secrets where name = 'homey_mcp_refresh') x"
      : "select count(*)::int as n from (select vault.create_secret($hm$" + waarde + "$hm$, 'homey_mcp_refresh', 'Homey MCP (Athom) refresh token; pod schrijft zelf (wv3460)')) x";
    const z = (await S.tibberMgmt(q))[0];
    if (!z || z.n !== 1) throw new Error('kluis: niet precies één regel geschreven');
    const t = (await S.tibberMgmt("select encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') as h from vault.decrypted_secrets where name = 'homey_mcp_refresh'"))[0];
    return t && typeof t.h === 'string' ? t.h : null;
  }
  async function homeyKind(opdracht, invoer) {
    const env = { HOMEY_DIR: S.HOMEY_DIR };
    ['PATH', 'HOME', 'TZ', 'LANG'].forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; });
    ['HOMEY_BASIS', 'HOMEY_PAUZE_MS'].forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; });   // alleen de toets (127.0.0.1)
    const r = await S.smalKind(process.execPath, ['--no-warnings', S.HOMEY_SCRIPT, opdracht], JSON.stringify(invoer || {}), 120000, env);
    let j = null;
    try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
    if (r.code !== 0 && r.stderr) S.logError('homey-' + opdracht, new Error(String(r.stderr).slice(0, 200)));
    return { code: r.code, j: j && typeof j === 'object' ? j : null };
  }
  function homeyDeps() { return { dir: S.HOMEY_DIR, kluisLees: homeyKluisLees, kluisZet: homeyKluisZet, kind: homeyKind }; }
  function homeySchoon(u) { const o = {}; Object.keys(u || {}).forEach(function (k) { if (k[0] !== '_') o[k] = u[k]; }); return o; }
  function homeyRondeLees() { try { return JSON.parse(fs.readFileSync(path.join(S.HOMEY_DIR, 'ronde.json'), 'utf8')); } catch (e) { return null; } }
  function homeyInfo() {
    const r = homeyRondeLees();
    let gekoppeld = null; try { gekoppeld = JSON.parse(fs.readFileSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'), 'utf8')).tijd || null; } catch (e) {}
    return { module: !!homeyMod, gekoppeld: gekoppeld, laatste: r ? { tijd: r.eind || null, ok: r.ok === true, soort: r.soort || 'meet', reden: r.reden || undefined, tools: r.tools, alleen_lezen: r.alleen_lezen,
      minuten: r.minuten, gaten: r.gaten && r.gaten.length ? r.gaten : undefined } : null,
      nood: fs.existsSync(path.join(S.HOMEY_DIR, 'refresh.nood')), vault: homeyVaultStaat(), huis: homeyHuisLaatste };
  }
  function homeyBoxRij(reden, tekst) {
    try {
      const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
      const pad = path.join(S.VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
      const t = S.VV().lees(pad);
      const kenmerk = 'homey-' + reden + '-' + dag;
      if (t.indexOf(kenmerk) >= 0) return;
      const eerste = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/.exec(t);
      if (!eerste) return;
      const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
      const voorstel = reden === 'grant' ? 'koppeling dood (verlopen, ingetrokken of al gebruikt). Nieuwe inloglink: `POST /smal/homey {opdracht: link}` (API_SECRET) en die als Voor jou-kaart aan David geven. Niet herhalen tot David opnieuw inlogde.'
        : reden === 'kluis' ? 'het nieuwe refresh token staat als noodkopie in `/opt/data/homey/refresh.nood` (600); de volgende ronde zet hem eerst in de kluis. Kluis nagaan; daarna `POST /smal/homey {opdracht: meet}`.'
        : reden === 'flow' ? 'een Socev-lampflow (wv4826) wacht op de machinekamer: open transactie of afwijking in `/opt/data/homey/socev-flows/` (bezig-<flow>.json). Eerst zelf lezen: `ACTIE=lees node /opt/data/mk-scripts/wv4676/schrijf-flows.js /tmp/x`; dan `ACTIE=herstel` (zie kop van dat script). Nooit blind opnieuw schrijven.'
        : reden === 'gat' ? 'de dongle gaf het laatste uur geen enkele fasewaarde (offline, stroomloos of uit Homey). Homey-app: staat de Energy Dongle online? Daarna `POST /smal/homey {opdracht: lees}`.'
        : 'api.log `homey` en `POST /smal/homey {opdracht: stand}` nalopen.';
      const rij = '\n## [direct] ' + tijd + ' — Homey (MCP): ' + String(tekst || reden).replace(/[\r\n]+/g, ' ').slice(0, 90) + ' (pod, automatisch) #homey\n' +
        '- status: open\n- van: pod homey (server.js, wv3460; hooguit 1× per dag per reden; kenmerk ' + kenmerk + ')\n' +
        '- gevolg als er niets gebeurt: ' + (reden === 'flow' ? 'Socev kan deze lampflow niet meer aanpassen (David kan het zelf in de Homey-app).' : 'Socev ziet Homey (energie, apparaten) niet.') + '\n- voorstel: ' + voorstel + '\n';
      S.VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index));
    } catch (e) { S.logError('homey-box', e); }
  }
  const HOMEY_MELD_NA_REEKS = ['gat', 'netwerk', 'kind'];
  let homeyMisReeks = 0;   // mislukte rondes op rij (in het geheugen; een herstart begint opnieuw te tellen)
  async function homeyRondeDraai(bron, soort) {
    if (!homeyMod) return { ok: false, fout: 'homey.js zit niet in deze release' };
    if (homeyBezig) return { ok: false, reden: 'bezig', fout: 'er loopt al een Homey-ronde' };
    homeyBezig = true;
    soort = soort === 'lees' ? 'lees' : 'meet';
    try {
      const u = homeySchoon(await homeyMod.ronde(homeyDeps(), soort));
      u.eind = new Date().toISOString();
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: soort, bron: bron, ok: u.ok === true, reden: u.reden, tools: u.tools, minuten: u.minuten, gaten: u.gaten && u.gaten.length ? u.gaten.join('+') : undefined, geroteerd: u.geroteerd, nood: u.nood || undefined }));
      if (u.reden !== 'bezig') {
        try { const p = path.join(S.HOMEY_DIR, 'ronde.json'), tmp = p + '.' + process.pid + '.tmp', vorig = homeyRondeLees() || {};
          fs.writeFileSync(tmp, JSON.stringify({ eind: u.eind, soort: soort, ok: u.ok === true, reden: u.reden || null, fout: u.ok === true ? null : String(u.fout || '').slice(0, 160),
            tools: soort === 'meet' ? u.tools : vorig.tools, alleen_lezen: soort === 'meet' ? u.alleen_lezen : vorig.alleen_lezen, server: soort === 'meet' ? u.server : vorig.server,
            minuten: u.minuten, gaten: u.gaten, verloopt_s: u.verloopt_s, geroteerd: u.geroteerd }), { mode: 0o600 });
          fs.renameSync(tmp, p); }
        catch (e) { S.logError('homey-ronde-json', e); }
      }
      // wv3482 (Fable-review energie, bevinding 4): gat (dongle geeft niets), netwerk en kind pas na 3 mislukte rondes op rij; 'bezig' telt niet mee
      if (u.reden !== 'bezig') homeyMisReeks = u.ok === true ? 0 : homeyMisReeks + 1;
      if (u.ok !== true && ['grant', 'kluis', 'client', 'token', 'mcp', 'http', 'dongle'].indexOf(u.reden) >= 0) homeyBoxRij(u.reden, u.fout);   // wv3462: ook leesfouten (1× per dag per reden)
      else if (u.ok !== true && HOMEY_MELD_NA_REEKS.indexOf(u.reden) >= 0 && homeyMisReeks >= 3) homeyBoxRij(u.reden, homeyMisReeks + ' rondes op rij mislukt: ' + String(u.fout || u.reden));
      else if (u.nood) homeyBoxRij('kluis', u.fout);
      return u;
    } finally { homeyBezig = false; }
  }
  async function homeySmal(d, wie) {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'homey alleen vanuit de machinekamer (API_SECRET)' } };
    if (!homeyMod) return { status: 404, j: { ok: false, fout: 'homey.js zit niet in deze release' } };
    if (!S.rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const opdracht = String(d.opdracht || '');
    if (opdracht === 'link') {
      let k; try { k = await homeyKluisLees(); } catch (e) { return { status: 503, j: { ok: false, fout: 'kluis nu niet bereikbaar' } }; }
      if (!k.client_id) return { status: 409, j: { ok: false, fout: 'homey_mcp_client_id ontbreekt in de kluis' } };
      const l = homeyMod.linkMaak(S.HOMEY_DIR, k.client_id);
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'link' }));
      return { status: 200, j: { ok: true, url: l.url, geldig_tot: l.geldig_tot } };
    }
    if (opdracht === 'meet' || opdracht === 'lees') { const u = await homeyRondeDraai('machinekamer', opdracht); return { status: u.reden === 'bezig' ? 409 : 200, j: u }; }
    if (opdracht === 'huis') { const u = await homeyHuisDraai('machinekamer'); return { status: u.reden === 'bezig' ? 409 : 200, j: u }; }   // wv5456
    if (opdracht === 'vault') { const v = homeyVaultSchrijf(true); return { status: v.ok ? 200 : 409, j: v }; }
    if (opdracht === 'stand') {
      const s = await homeyKind('stand', {});
      return { status: 200, j: Object.assign({ ok: !!(s.j && s.j.ok) }, homeySchoon(s.j), { info: homeyInfo() }) };
    }
    return { status: 400, j: { ok: false, fout: 'opdracht: link, meet, lees, huis, vault, stand' } };
  }
  // wv3462 (20-11-2026): fasemeting. WAAROM. Bij laden + koken klapt thuis de fasezekering (3 × 25 A); de Homey Energy Dongle meet per fase.
  // HOE. homeyTik (elke 5 min) start hooguit één leesronde per 55 min (Insights 'lastHour' = 5-s-waarden van het laatste uur; per minuut
  // de grootste naar HOMEY_DIR/meting). wv3482: lastHour is het enige venster, dus een mislukte ronde komt na ± 10 min terug (hooguit 3
  // herpogingen per uur; niet bij een dode of ontbrekende koppeling); de boxrij zit in homeyRondeDraai.
  // Eén keer per NL-dag (vanaf 01:00) zet homeyVaultSchrijf de tabel van de laatste 14 dagen tussen de markers op de energiepagina.
  const HOMEY_LEES_MS = 55 * 60 * 1000, HOMEY_HERPOGING_MS = 10 * 60 * 1000, HOMEY_HERPOGING_MAX = 3;
  const HOMEY_GEEN_HERPOGING = ['dood', 'grant', 'client', 'sleutel', 'toestemming'];   // opnieuw proberen helpt niet: wacht op een inlog of de kluis
  const HOMEY_P_ENERGIE = '20_Prive/Financien/Energieverbruik thuis (Tibber).md';
  let homeyLeesPoging = 0, homeyVolgende = 0, homeyHerpogingen = 0;
  function homeyVaultStaat() { try { return JSON.parse(fs.readFileSync(path.join(S.HOMEY_DIR, 'vault.json'), 'utf8')); } catch (e) { return null; } }
  function homeyVaultSchrijf(dwing) {
    if (!homeyMod || typeof homeyMod.vaultBlok !== 'function') return { ok: false, fout: 'homey.js zonder dagtabel' };
    const nuIso = new Date().toISOString(), nl = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const vorig = homeyVaultStaat();
    if (!dwing && ((vorig && vorig.dag === nl.slice(0, 10)) || Number(nl.slice(11, 13)) < 1)) return { ok: false, fout: 'vandaag al geschreven' };
    let z = null;
    try {
      const blok = homeyMod.vaultBlok(S.HOMEY_DIR, nuIso);
      const ok = S.VV().wijzig(path.join(S.VAULT, HOMEY_P_ENERGIE), function (pagina) { z = homeyMod.blokZet(pagina, blok); return z; }, { krimpGrens: true });
      if (!ok || z == null) { if (z == null) homeyBoxRij('vault', 'dagtabel niet gezet: markers op de energiepagina half of dubbel'); return { ok: false, fout: z == null ? 'markers half of dubbel' : 'pagina veranderde tijdens schrijven' }; }
      const p = path.join(S.HOMEY_DIR, 'vault.json'), tmp = p + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ dag: nl.slice(0, 10), tijd: nuIso }), { mode: 0o600 }); fs.renameSync(tmp, p);
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'vault', ok: true }));
      return { ok: true, dag: nl.slice(0, 10) };
    } catch (e) { S.logError('homey-vault', e); return { ok: false, fout: String(e && e.message || e).slice(0, 120) }; }
  }
  // Na een leesronde: wanneer de volgende. Gelukt → over HOMEY_LEES_MS; mislukt → over HOMEY_HERPOGING_MS, hooguit HOMEY_HERPOGING_MAX keer
  // achter elkaar, daarna terug op het uurritme (gerekend vanaf de laatste gewone poging).
  function homeyNaLees(u, t) {
    if (u && u.ok === true) { homeyHerpogingen = 0; homeyVolgende = t + HOMEY_LEES_MS; return; }
    if (u && HOMEY_GEEN_HERPOGING.indexOf(u.reden) < 0 && homeyHerpogingen < HOMEY_HERPOGING_MAX) { homeyHerpogingen++; homeyVolgende = t + HOMEY_HERPOGING_MS; return; }
    homeyHerpogingen = 0; homeyVolgende = Math.max(t + HOMEY_HERPOGING_MS, homeyLeesPoging + HOMEY_LEES_MS);
  }
  function homeyTik() {
    if (!homeyMod || homeyBezig || homeyNuBezig || homeyHuisBezig || !S.rolPrimair() || Date.now() < homeyVolgende) return;   // wv3586: niet tijdens een momentopname van de App
    if (!fs.existsSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'))) return;
    const t = Date.now();
    if (!homeyHerpogingen) homeyLeesPoging = t;   // begin van een uurvenster; herpogingen schuiven het niet op
    homeyVolgende = t + HOMEY_LEES_MS;   // tot de ronde terug is: geen tweede start
    return homeyRondeDraai('uur', 'lees').then(function (u) { homeyNaLees(u, t); if (u && u.ok === true) homeyVaultSchrijf(false); })
      .catch(function (e) { homeyNaLees({ ok: false, reden: 'fout' }, t); S.logError('homey-lees', e); });
  }
  let homeyNuBezig = null, homeyNuLaatst = 0;
  const HOMEY_NU_MS = 30 * 1000;
  function homeyNuDraai() {
    if (!homeyMod) return Promise.resolve({ ok: false, reden: 'module' });
    if (!S.rolPrimair()) return Promise.resolve({ ok: false, reden: 'reserve' });
    if (!fs.existsSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'))) return Promise.resolve({ ok: false, reden: 'toestemming' });
    if (homeyNuBezig) return homeyNuBezig;
    if (homeyBezig) return Promise.resolve({ ok: false, reden: 'bezig' });
    if (Date.now() - homeyNuLaatst < HOMEY_NU_MS) return Promise.resolve({ ok: true, reden: 'kort' });
    homeyNuLaatst = Date.now();
    homeyNuBezig = homeyMod.ronde(homeyDeps(), 'nu', { wachtMs: 10000 }).then(function (r) {
      const u = homeySchoon(r);
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'nu', bron: 'app', ok: u.ok === true, reden: u.reden || undefined, geroteerd: u.geroteerd || undefined, nood: u.nood || undefined }));
      if (u.ok !== true && u.reden === 'grant') homeyBoxRij('grant', u.fout);   // de uurronde ziet daarna alleen nog 'dood'
      else if (u.nood) homeyBoxRij('kluis', u.fout);
      return u;
    }).catch(function (e) { S.logError('homey-nu', e); return { ok: false, reden: 'fout' }; })
      .finally(function () { homeyNuBezig = null; });
    return homeyNuBezig;
  }
  // wv5456: tijden in huis (sensoren, deuren, lampen, persoon buiten) elke 15 min naar HOMEY_DIR/huis-tijden.sqlite. Nooit tegelijk met een andere
  // ronde; was hij bezet, dan 5 min later opnieuw. Pas na HUIS_MELD_NA mislukte rondes op rij (± 2 uur) één boxrij; 'bezig' telt niet.
  const HUIS_MS = 15 * 60 * 1000 - 30000, HUIS_MELD_NA = 8;
  let homeyHuisBezig = null, homeyHuisVolgende = 0, homeyHuisMis = 0, homeyHuisLaatste = null;
  function homeyHuisDraai(bron) {
    if (!homeyMod) return Promise.resolve({ ok: false, reden: 'module' });
    if (!S.rolPrimair()) return Promise.resolve({ ok: false, reden: 'reserve' });
    if (!fs.existsSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'))) return Promise.resolve({ ok: false, reden: 'toestemming' });
    if (homeyHuisBezig) return homeyHuisBezig;
    homeyHuisBezig = homeyMod.ronde(homeyDeps(), 'huis', { invoer: {}, wachtMs: 5000 }).then(function (r) {
      const u = homeySchoon(r), nieuw = Object.keys(u.nieuw || {}).reduce(function (m, k) { return m + u.nieuw[k]; }, 0);
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'huis', bron: bron, ok: u.ok === true, reden: u.reden || undefined, nieuw: nieuw, gaten: u.gaten && u.gaten.length ? u.gaten.join('+') : undefined, fouten: u.fouten && u.fouten.length ? u.fouten.join('+') : undefined, nood: u.nood || undefined }));
      if (u.reden !== 'bezig') { homeyHuisMis = u.ok === true ? 0 : homeyHuisMis + 1; homeyHuisLaatste = { tijd: new Date().toISOString(), ok: u.ok === true, reden: u.reden || undefined, nieuw: nieuw }; }
      if (u.ok !== true && u.reden === 'grant') homeyBoxRij('grant', u.fout);
      else if (u.nood) homeyBoxRij('kluis', u.fout);
      else if (u.ok !== true && homeyHuisMis === HUIS_MELD_NA && HOMEY_GEEN_HERPOGING.indexOf(u.reden) < 0) homeyBoxRij('huis', homeyHuisMis + ' rondes op rij mislukt, tijden in huis worden niet bewaard: ' + String(u.fout || u.reden));
      return u;
    }).catch(function (e) { S.logError('homey-huis', e); return { ok: false, reden: 'fout' }; }).finally(function () { homeyHuisBezig = null; });
    return homeyHuisBezig;
  }
  function homeyHuisTik() {
    if (!homeyMod || homeyBezig || homeyNuBezig || homeyHuisBezig || Date.now() < homeyHuisVolgende) return;
    const t = Date.now();
    return homeyHuisDraai('tik').then(function (u) { if (u && u.reden !== 'bezig') homeyHuisVolgende = t + HUIS_MS; });
  }
  // wv5444: één meetstekker (stand + Insights-reeksen), alleen lezen; wacht hooguit 10 s op een lopende ronde.
  async function homeyStekkerDraai(id, reeksen) {
    if (!homeyMod) return { ok: false, reden: 'module' };
    if (!S.rolPrimair()) return { ok: false, reden: 'reserve' };
    if (!fs.existsSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'))) return { ok: false, reden: 'toestemming' };
    const u = homeySchoon(await homeyMod.ronde(homeyDeps(), 'stekker', { invoer: { id: id, reeksen: reeksen }, wachtMs: 10000 }));
    S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'stekker', ok: u.ok === true, reden: u.reden || undefined, geroteerd: u.geroteerd || undefined, nood: u.nood || undefined }));
    if (u.ok !== true && u.reden === 'grant') homeyBoxRij('grant', u.fout);
    else if (u.nood) homeyBoxRij('kluis', u.fout);
    return u;
  }
  // Terugkeer na Davids inlog. Athom levert code en state als form_post (POST, application/x-www-form-urlencoded); GET met query ook.
  function homeyTerug(req, res) {
    const kaal404 = function () { if (!res.headersSent) { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('niet gevonden'); } };
    if (!homeyMod || (req.method !== 'GET' && req.method !== 'POST')) { req.resume(); return kaal404(); }
    const verder = function (q) {
      const state = q.get('state') || '', code = q.get('code') || '', fout = q.get('error') || '';
      if (!/^[0-9a-f]{64}$/.test(state) || code.length > 2000 || /[^\x21-\x7e]/.test(code) || fout.length > 100 || (!code && !fout)) return kaal404();
      res._log = { homey_terug: 1 };
      if (!S.rolPrimair()) return S.bankPagina(res, 503, 'Even niet beschikbaar', 'Er is niets gekoppeld. Probeer het later opnieuw met een nieuwe link van Socev.');
      if (!homeyMod.stateOpen(S.HOMEY_DIR, state)) return kaal404();
      const t = Date.now();
      while (homeyTerugTijden.length && t - homeyTerugTijden[0] > 3600000) homeyTerugTijden.shift();
      if (homeyTerugTijden.length >= HOMEY_TERUG_PER_UUR) { res.writeHead(429, { 'Content-Type': 'text/plain' }); return res.end('te vaak'); }
      homeyTerugTijden.push(t);
      homeyMod.terug(homeyDeps(), state, code, fout ? 'ja' : '').then(function (u) {
        res._log.homey = u.soort;
        S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'terug', soort: u.soort, reden: u.reden, nood: u.nood || undefined, scope: u.scope || undefined }));
        if (u.soort === 'dicht') return kaal404();
        if (u.soort === 'bezig') return S.bankPagina(res, 503, 'Nog even geduld', 'Socev was net bezig met Homey. Laad deze pagina over een minuut opnieuw; de link is nog geldig.');
        if (u.soort !== 'gekoppeld') return S.bankPagina(res, 200, 'Niet gekoppeld', 'De koppeling werd afgebroken of lukte niet. Er is niets bewaard. Wil je het opnieuw proberen, vraag dan om een nieuwe link.');
        try { fs.writeFileSync(path.join(S.HOMEY_DIR, 'gekoppeld.json'), JSON.stringify({ tijd: new Date().toISOString() }), { mode: 0o600 }); } catch (e) {}
        if (u.nood) homeyBoxRij('kluis', 'inlog gelukt, kluis nog niet bijgewerkt');
        S.bankPagina(res, 200, 'Gekoppeld', 'Homey is gekoppeld; Socev kan nu alleen meekijken, niets schakelen. Je kunt dit venster sluiten.');
        homeyRondeDraai('inlog').catch(function (e) { S.logError('homey-ronde', e); });   // meteen de toollijst meten
      }).catch(function (e) {
        S.logError('homey-terug', e);
        if (!res.headersSent) S.bankPagina(res, 502, 'Koppelen lukte niet', 'Er ging iets mis. Er is niets gekoppeld. Vraag om een nieuwe link.');
      });
    };
    if (req.method === 'GET') {
      req.resume();
      let q; try { q = new URL(req.url, 'http://x').searchParams; } catch (e) { return kaal404(); }
      return verder(q);
    }
    if (!/^application\/x-www-form-urlencoded\b/i.test(String(req.headers['content-type'] || ''))) { req.resume(); return kaal404(); }
    let body = '', te = false;
    req.setEncoding('utf8');
    req.on('data', function (c) { if (te) return; body += c; if (body.length > 8192) { te = true; body = ''; } });
    req.on('end', function () { if (te) return kaal404(); verder(new URLSearchParams(body)); });
    req.on('error', function () { kaal404(); });
  }
  // ── wv4826: lampflows aanpassen (Socev stelt voor, David tikt ✅) ─────────────────────────────────────────────────────────────
  // POST /smal/homey/flow {secret, opdracht: lees|voorstel, flow, wijzigingen[]} (Socev-sleutel of API_SECRET; voorstel met de Socev-sleutel
  // alleen in een beurt die David zelf begon: server-delen/smal-state-smal-sync.js). Machinekamer extra: herstel, stand.
  // Het voorstel gaat via de eigen /bericht (bron homey) met ✅/❌; model en sha's staan bij de nonce in agenda-knoppen.json (0600).
  // ✅ (homeyFlowKnop, na de controles van appAgendaRoute; zonder verse vingerafdruk: ontwerp § 3) → claim op schijf → ronde
  // flow-schrijf onder ronde.lock (10 s wachten), registerrij opnieuw onder het slot.
  const HOMEY_FLOW_KNOP_MS = 12 * 3600 * 1000;
  const HOMEY_REGISTER = process.env.HOMEY_REGISTER || '/opt/data/mk-scripts/toestemmingen.json';
  const homeyWacht = new Map();   // nonce -> voorstel, alleen tijdens de eigen /bericht-aanroep van homeyFlowVoorstel
  function homeyWachtNeem(nonce) { const v = homeyWacht.get(nonce); homeyWacht.delete(nonce); return v || null; }
  function homeyFlowVoor() { return function () { return homeyMod.flowRegisterAan(HOMEY_REGISTER) ? null : { reden: 'toestemming_uit', fout: 'registerrij homey-socev-flows staat niet aan' }; }; }
  async function homeyFlowRonde(opdracht, invoer, wachtMs) {
    const u = homeySchoon(await homeyMod.ronde(homeyDeps(), opdracht, { invoer: invoer || {}, wachtMs: wachtMs || 0, voor: opdracht === 'flow-schrijf' ? homeyFlowVoor() : null }));
    S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: opdracht, ok: u.ok === true, reden: u.reden || undefined, flow: u.flow || undefined, uitkomst: u.uitkomst || undefined }));
    if (u.ok !== true && ['grant', 'kluis'].indexOf(u.reden) >= 0) homeyBoxRij(u.reden, u.fout);
    return u;
  }
  function homeyFlowLees() {
    const dir = S.HOMEY_DIR, namen = homeyMod.flowApparaatNamen(dir), flows = {};
    homeyMod.FLOW_NAMEN.forEach(function (naam) {
      const c = homeyMod.flowCanoniekLees(dir, naam);
      if (!c) { flows[naam] = { titel: homeyMod.FLOW_TITEL[naam], fout: 'nog niet omgezet (machinekamer)' }; return; }
      const m = c.model, o = { titel: homeyMod.FLOW_TITEL[naam], aan: m.aan, versie: c.versie, gewijzigd: c.sinds, door: c.door, wacht_op_machinekamer: !!homeyMod.flowTxLees(dir, naam) };
      if (naam === 'buiten') o.duur_min = m.duur_min;
      else { o.tijden = m.tijden; o.zones = m.zones.map(function (z) { return homeyMod.FLOW_ZONES[z]; }); o.lampen = m.apparaten.map(function (a) { return { id: a, naam: namen[a] || null }; }); }
      flows[naam] = o;
    });
    const ruimte = homeyMod.flowNamenLees(dir).apparaten;
    return { ok: true, flows: flows, kan: { zones: Object.keys(homeyMod.FLOW_ZONES).map(function (z) { return homeyMod.FLOW_ZONES[z]; }),
      lampen: homeyMod.FLOW_APPARATEN.map(function (a) { return { id: a, naam: namen[a] || null, ruimte: ruimte[a] && typeof ruimte[a].ruimte === 'string' ? ruimte[a].ruimte : null }; }),
      tijden: { nacht: '21:00 tot 05:00, per 5 minuten', dag: '07:00 tot 17:00, per 5 minuten', max: 4 }, buiten_minuten: '5 tot en met 60',
      soorten: ['tijd_naar {van, naar}', 'tijd_erbij {tijd}', 'tijd_eraf {tijd}', 'zone_erbij {zone}', 'zone_eraf {zone}', 'apparaat_erbij {apparaat}', 'apparaat_eraf {apparaat}', 'duur {minuten} (buiten)', 'flow_aan', 'flow_uit', 'terugzetten {versie}'] },
      uitleg: 'Alleen lezen. Een voorstel: opdracht voorstel met flow en wijzigingen (hooguit 5, één flow). Er verandert pas iets na Davids ✅ onder het voorstel in de app.' };
  }
  async function homeyFlowVoorstel(d) {
    const dir = S.HOMEY_DIR, naam = String(d.flow || '');
    if (homeyMod.FLOW_NAMEN.indexOf(naam) < 0) return { status: 400, j: { ok: false, fout: 'flow: nacht, dag of buiten' } };
    if (!homeyMod.flowRegisterAan(HOMEY_REGISTER)) return { status: 403, j: { ok: false, uit: true, fout: 'lampflows aanpassen staat uit (toestemmingenregister, rij homey-socev-flows)' } };
    let c = homeyMod.flowCanoniekLees(dir, naam);
    if (!c) return { status: 409, j: { ok: false, fout: 'deze flow is nog niet omgezet; de machinekamer doet dat' } };
    if (homeyMod.flowTxLees(dir, naam)) {   // open transactie: eerst onder het slot nagaan hoe Homey er nu bij staat (ontwerp § 3a)
      const h = await homeyFlowRonde('flow-herstel', {}, 10000);
      if (homeyMod.flowTxLees(dir, naam)) { homeyBoxRij('flow', 'open transactie op ' + naam + ' (' + String((h.per && h.per[naam]) || h.reden || '?') + ')'); return { status: 409, j: { ok: false, fout: 'de vorige wijziging aan deze flow is niet bevestigd; de machinekamer kijkt. Zeg David dat het even niet kan.' } }; }
      c = homeyMod.flowCanoniekLees(dir, naam);
    }
    const namen = homeyMod.flowApparaatNamen(dir);
    const t = homeyMod.flowToepas(naam, c.model, d.wijzigingen, { apparaatNamen: namen, versieLees: function (v) { return homeyMod.flowVersieLees(dir, naam, v); } });
    if (typeof t === 'string') return { status: 400, j: { ok: false, fout: t } };
    const kt = homeyMod.flowKaartToets(homeyMod.flowRender(naam, t.model), naam);
    if (kt.length) return { status: 400, j: { ok: false, fout: 'kaarttoets: ' + kt.slice(0, 3).join('; ') } };
    if (typeof S.homeyBericht !== 'function') return { status: 503, j: { ok: false, fout: 'berichten zitten niet in deze versie van de pod' } };
    const nonce = crypto.randomBytes(16).toString('hex'), verloopt = Date.now() + HOMEY_FLOW_KNOP_MS;
    const v = { flow: naam, basis_versie: c.versie, basis_sha: c.sha, nieuw_model: t.model, nieuw_sha: homeyMod.flowSha(naam, t.model), samenvat: homeyMod.flowSamenvat(naam, t.model) };
    homeyWacht.set(nonce, v);
    try {
      const r = await S.homeyBericht({ kanaal: 'hoofd', bron: 'homey', klasse: 'normaal', tekst: homeyMod.flowBericht(naam, c.model, t.model, namen, t.terug_naar), agenda: { nonce: nonce, soort: 'uitvoeren', verloopt: verloopt } });
      const j = r && r.j;
      if (!r || r.status !== 200 || !j || j.ok !== true || typeof j.id !== 'string') return { status: 503, j: { ok: false, fout: 'voorstel niet in de app gezet (' + String((j && (j.fout || j.error)) || 'HTTP ' + (r && r.status)).slice(0, 80) + ')' } };
      // één open voorstel per flow: een ouder voorstel op deze flow vervalt
      try {
        const agk = S.appAgendaKnoppen(); let weg = 0;
        Object.keys(agk).forEach(function (id) {
          const e = agk[id], K = e && e.knoppen && e.knoppen.uitvoeren;
          if (id === j.id || !e || !e.homey_flow || e.homey_flow.flow !== naam || !K || K.stand !== 'open' || e.homey_flow.geclaimd) return;
          K.stand = 'klaar'; K.sinds = null; K.pagina = 'vervallen'; K.uitkomst = 'Vervangen door een nieuwer voorstel; hier verandert niets.'; weg++;
        });
        if (weg) S.appAgendaKnoppenBewaar();
      } catch (e) { S.logError('homey-flow-vervang', e); }
      S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'flow-voorstel', flow: naam, bericht: j.id, basis: c.versie }));
      return { status: 200, j: { ok: true, bericht: j.id, verloopt: new Date(verloopt).toISOString(), uitleg: 'Het voorstel staat in de app met ✅/❌. Er is niets veranderd; dat gebeurt pas na Davids ✅ (dat ziet hij onder de knop).' } };
    } finally { homeyWacht.delete(nonce); }
  }
  async function homeyFlowSmal(d, wie) {
    if (!homeyMod || typeof homeyMod.flowRender !== 'function') return { status: 404, j: { ok: false, fout: 'lampflows zitten niet in deze release' } };
    if (!S.rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const opdracht = String(d.opdracht || '');
    if (opdracht === 'lees') return { status: 200, j: homeyFlowLees() };
    if (opdracht === 'voorstel') return homeyFlowVoorstel(d);
    if ((opdracht === 'herstel' || opdracht === 'stand' || opdracht === 'omzet') && wie && wie.mk) {
      const u = await homeyFlowRonde(opdracht === 'herstel' ? 'flow-herstel' : opdracht === 'omzet' ? 'flow-omzet' : 'flow-lees', {}, 10000);
      return { status: u.reden === 'bezig' ? 409 : 200, j: u };
    }
    return { status: 400, j: { ok: false, fout: 'opdracht: lees of voorstel' } };
  }
  // ── wv4912: lampen direct (Socev op Davids vraag in een gesprek; registerrij homey-lampen-direct) ────────────────────────────
  // POST /smal/homey/lamp {secret, beurt, opdracht: lees|zet, lampen: [{apparaat|zone, aan?, dim? 0..100}]}. Beurt en sleutel toetst
  // server-delen/smal-state-smal-sync.js (alleen een gesprek dat David zelf begon, of de machinekamer). Hier: registerrij (zet), invoer →
  // lampOpdracht, ronde lamp-lees|lamp-zet onder ronde.lock (15 s wachten), registerrij opnieuw onder het slot, log lamp-log.jsonl (0600).
  function homeyLampLog(r) {
    try { const p = path.join(S.HOMEY_DIR, 'lamp-log.jsonl'); fs.appendFileSync(p, JSON.stringify(r) + '\n', { mode: 0o600 }); fs.chmodSync(p, 0o600); }
    catch (e) { S.logError('homey-lamp-log', e); }
  }
  const HOMEY_LAMP_UIT = 'lampen direct schakelen staat nog uit (toestemmingenregister, rij homey-lampen-direct). Zeg David: dat staat nog uit tot je Ja op de kaart in Voor jou.';
  async function homeyLampSmal(d, wie) {
    if (!homeyMod || typeof homeyMod.lampOpdracht !== 'function') return { status: 404, j: { ok: false, fout: 'lampen direct zit niet in deze release' } };
    if (!S.rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const soort = String(d.opdracht || '');
    if (soort !== 'lees' && soort !== 'zet') return { status: 400, j: { ok: false, fout: 'opdracht: lees of zet' } };
    if (soort === 'zet' && !homeyMod.lampRegisterAan(HOMEY_REGISTER)) return { status: 403, j: { ok: false, uit: true, fout: HOMEY_LAMP_UIT } };
    const o = homeyMod.lampOpdracht(soort, d.lampen, homeyMod.lampNamen(S.HOMEY_DIR));
    if (typeof o === 'string') return { status: 400, j: { ok: false, fout: o } };
    const voor = soort === 'zet' ? function () { return homeyMod.lampRegisterAan(HOMEY_REGISTER) ? null : { reden: 'toestemming_uit', fout: HOMEY_LAMP_UIT }; } : null;
    let u;
    try { u = homeySchoon(await homeyMod.ronde(homeyDeps(), 'lamp-' + soort, { invoer: soort === 'zet' ? { zet: o.state } : { lampen: o.ids }, wachtMs: 15000, voor: voor })); }
    catch (x) { S.logError('homey-lamp', x); u = { ok: false, reden: 'fout', fout: String(x && x.message || x).slice(0, 120) }; }
    const door = wie && wie.mk ? 'machinekamer' : 'socev';
    S.schrijfLog(S.nu() + ' homey ' + S.velden({ opdracht: 'lamp-' + soort, ok: u.ok === true, reden: u.reden || undefined, lampen: o.ids.length, gelukt: u.alle_gelukt, door: door }));
    if (soort === 'zet') homeyLampLog({ tijd: new Date().toISOString(), beurt: typeof d.beurt === 'string' ? d.beurt.slice(0, 64) : null, door: door, state: o.state,
      uitkomst: u.ok === true ? (u.alle_gelukt ? 'gelukt' : 'deels') : (u.reden || 'fout'), antwoord: u.antwoord || undefined,
      lampen: Array.isArray(u.lampen) ? u.lampen.map(function (l) { return { id: l.id, naam: l.naam, aan: l.aan, dim: l.dim, gelukt: l.gelukt }; }) : undefined });
    if (u.reden === 'bezig') return { status: 409, j: { ok: false, fout: 'Homey is net bezig (uurmeting of een andere opdracht); er is niets veranderd. Probeer het over een halve minuut opnieuw.' } };
    if (u.reden === 'toestemming_uit') return { status: 403, j: { ok: false, uit: true, fout: HOMEY_LAMP_UIT } };
    if (u.reden === 'kan_niet') return { status: 400, j: { ok: false, fout: u.fout + ' (er is niets veranderd; deze lampen kunnen alleen aan of uit)', lampen: u.lampen } };
    if (u.ok !== true) {
      if (['grant', 'kluis'].indexOf(u.reden) >= 0) homeyBoxRij(u.reden, u.fout);
      return { status: 502, j: { ok: false, reden: u.reden || 'fout', fout: 'Homey gaf geen antwoord (' + String(u.reden || 'fout').slice(0, 30) + '); ' + (soort === 'zet' ? 'niet automatisch opnieuw proberen: lees eerst de stand' : 'probeer het zo opnieuw') } };
    }
    if (soort === 'lees') return { status: 200, j: { ok: true, lampen: u.lampen, uitleg: 'Huidige stand. dim in procent; aan met dim 0 geeft geen licht. Schakelen: opdracht zet (hooguit ' + homeyMod.LAMP_MAX + ' lampen; buitenlamp alleen als je hem noemt).' } };
    return { status: 200, j: { ok: true, alle_gelukt: u.alle_gelukt === true, antwoord: u.antwoord, lampen: u.lampen,
      uitleg: 'Teruggelezen stand na het schakelen: meld die, niet de bedoeling. gelukt false = staat nog anders; niet automatisch opnieuw schakelen, vraag het David.' } };
  }
  const HOMEY_FLOW_TEKST = {
    verouderd: '⚠️ Niets gewijzigd: deze flow is intussen al aangepast. Vraag Socev om een nieuw voorstel.',
    zelf_aangepast: '⚠️ Je hebt deze flow zelf in Homey aangepast; ik laat hem staan. Er is niets gewijzigd.',
    toestemming_uit: '⚠️ Niets gewijzigd: lampflows aanpassen staat uit.',
    blokkade: '⚠️ Niets gewijzigd: de vorige wijziging aan deze flow is niet bevestigd. De machinekamer kijkt.',
    niet_gelukt: '⚠️ Niet gelukt, er is niets veranderd.',
    onzeker: '⚠️ Homey gaf geen bevestiging. Ik verander niets meer aan deze flow tot de machinekamer heeft gekeken.',
    conflict: '⚠️ Homey geeft iets anders terug dan verwacht. Ik verander niets meer, de machinekamer kijkt.',
  };
  // Na alle controles van appAgendaRoute (knop open, niet verlopen, bezig gezet en bewaard, uurgrens, rol); geen verse vingerafdruk.
  async function homeyFlowKnop(res, id, knop, keuze, terug) {
    const e = S.appAgendaKnoppen()[id], K = S.appAgendaKnop(id, knop);
    if (!e || !e.homey_flow || !K || knop !== 'uitvoeren' || !homeyMod || typeof homeyMod.flowRender !== 'function') { terug(); return S.appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'homey-flow onbekend'); }
    const hf = e.homey_flow;
    const klaar = function (pagina, uitkomst, status) {
      K.stand = 'klaar'; K.sinds = null; K.pagina = pagina; K.uitkomst = uitkomst;
      S.appAgendaKnoppenBewaar();   // mislukt: gelogd; de claim stond al op schijf
      res._app.reden = 'homey-flow ' + keuze + ' -> ' + pagina;
      return S.appStuur(res, status || 200, { ok: pagina === 'uitgevoerd' || pagina === 'afgewezen', pagina: pagina, melding: uitkomst, agenda: S.appAgendaVorm(e) });
    };
    if (keuze === 'nee') return klaar('afgewezen', '❌ Niets gewijzigd.');
    if (hf.geclaimd) {   // een eerdere ✅ ging al naar Homey (of de pod herstartte midden in die ronde): nooit een tweede schrijfactie
      const t = 'Al afgehandeld: deze ✅ is al eerder gedrukt.';
      K.stand = 'klaar'; K.sinds = null; K.pagina = 'gebruikt'; K.uitkomst = K.uitkomst || t; S.appAgendaKnoppenBewaar();
      res._app.reden = 'homey-flow al geclaimd';
      return S.appStuur(res, 409, { ok: false, al_afgehandeld: true, fout: t, melding: t, agenda: S.appAgendaVorm(e) });
    }
    hf.geclaimd = new Date().toISOString();
    if (!S.appAgendaKnoppenBewaar()) { delete hf.geclaimd; terug(); return S.appWeiger(res, 500, 'opslaan lukte niet; probeer het zo opnieuw', 'homey-flow claim'); }
    let u;
    try { u = await homeyFlowRonde('flow-schrijf', { flow: hf.flow, nonce: id, basis_sha: hf.basis_sha, nieuw_model: hf.nieuw_model, nieuw_sha: hf.nieuw_sha }, 10000); }
    catch (x) { S.logError('homey-flow-knop', x); u = { ok: false, reden: 'fout', fout: String(x && x.message || x).slice(0, 120) }; }
    if (u.reden === 'bezig') {   // slot bezet (uurronde of ander voorstel): niets gebeurd, claim terug
      delete hf.geclaimd; S.appAgendaKnoppenBewaar(); terug();
      return S.appWeiger(res, 503, 'Homey is net bezig; probeer het zo opnieuw', 'homey-flow slot bezet');
    }
    if (u.ok === true && u.uitkomst === 'gelukt') return klaar('uitgevoerd', '✅ Staat in Homey: ' + (hf.samenvat || 'gewijzigd') + '.');
    if (u.reden === 'toestemming_uit') return klaar('mislukt', HOMEY_FLOW_TEKST.toestemming_uit);
    const w = u.uitkomst && Object.hasOwn(HOMEY_FLOW_TEKST, u.uitkomst) ? u.uitkomst : null;
    if (w === 'zelf_aangepast' || w === 'blokkade' || w === 'onzeker' || w === 'conflict') homeyBoxRij('flow', w + ' op ' + hf.flow + ' (knop ' + id + ')');
    if (!w && !u.uitkomst && homeyMod.flowTxLees(S.HOMEY_DIR, hf.flow)) { homeyBoxRij('flow', 'ronde faalde na het begin van de transactie op ' + hf.flow + ' (' + String(u.reden || 'fout') + ')'); return klaar('mislukt', HOMEY_FLOW_TEKST.onzeker); }
    if (w) return klaar('mislukt', HOMEY_FLOW_TEKST[w]);
    return klaar('mislukt', '⚠️ Niets gewijzigd: Homey was niet bereikbaar (' + String(u.reden || 'fout').slice(0, 30) + '). Vraag Socev straks om een nieuw voorstel.');
  }
  function homeyStand() { return { bezig: homeyBezig, nu_bezig: homeyNuBezig, volgende: homeyVolgende, herpogingen: homeyHerpogingen, reeks: homeyMisReeks }; }   // alleen voor toetsen
  return { homeyHuisDraai, homeyHuisTik, homeyStekkerDraai, homeyWachtNeem, homeyFlowSmal, homeyLampSmal, homeyFlowKnop, homeyFlowLees, homeyIsPad, homeyKluisLees, homeyKluisZet, homeyKind, homeyDeps, homeySchoon, homeyRondeLees, homeyInfo, homeyBoxRij, homeyRondeDraai, homeySmal, homeyVaultStaat, homeyVaultSchrijf, homeyNaLees, homeyTik, homeyNuDraai, homeyTerug, homeyStand };
}

if (require.main === module) {
  const dir = process.env.HOMEY_DIR || '/opt/data/homey';
  let invoer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', function (c) { if (invoer.length < 1e5) invoer += c; });
  process.stdin.on('end', function () {
    let j = {};
    try { j = invoer.trim() ? JSON.parse(invoer) : {}; } catch (e) { j = {}; }
    kind(String(process.argv[2] || ''), j, dir).then(function (u) { process.stdout.write(JSON.stringify(u) + '\n'); },
      function (e) { process.stdout.write(JSON.stringify({ ok: false, reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200) }) + '\n'); process.exitCode = 1; });
  });
}

module.exports = { HUIS_SNEL, HUIS_TELLERS, huisToets, huisWissels, huisStappen, LAMP_APPARATEN, LAMP_MAX, lampRegisterAan, lampStaatToets, lampToets, lampNamen, lampOpdracht, registerRijAan, FLOW_NAMEN, FLOW_TITEL, FLOW_ZONES, FLOW_APPARATEN, flowRender, flowNorm, flowModelUit, flowModelToets, flowModelVast, flowSha, flowKaartToets, flowToepas, flowBericht, flowVerschil, flowSamenvat, flowToets, flowCanoniekLees, flowCanoniekZet, flowVersieLees, flowTxLees, flowTxWis, flowRegLees, flowRegId, flowNamenLees, flowApparaatNamen, flowRegisterAan, uuid5, stabiel, kind, pod, energieScherm, faseNiveau, dagVerloop, nuLees, REDIRECT, METHODEN, LEESLIJST, leesToets, perMinuut, apparatenKies, grootst, vastLees, dagSamenvat, vaultBlok, blokZet, metingLees, linkMaak, stateOpen, stateNeem, ronde, terug, slotNeem, slotLos, noodLees, noodWis, doodLees, verzoekToets, rpcUit, sha, HomeyFout };
