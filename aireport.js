'use strict';
/*
 * aireport.js — AI Report (mcp.aireport.nl) via de officiële MCP-server, alleen lezen (wv4465, 1-12-2026).
 *
 * WAAROM. David (app, machinekamer, 1-12 08:03): "Ik wil AI Report aan je koppelen, zodat je kunt zoeken in de artikelen, nieuwsbrieven,
 * podcasts en masterclasses van AI Report ... Zoek vanaf dan in AI Report als ik vraag wat AI Report ergens over schreef of zei, en geef
 * altijd de link naar het stuk." Ontwerp + review: vault 01_Ontwikkeling/AI Report-koppeling (ontwerp 1-12-2026).md.
 * Gemeten 1-12: OAuth met PKCE S256, scope alleen articles:read, response_mode alleen query, dynamische registratie, token_endpoint_auth
 * 'none' toegestaan. Daarom een OPENBARE client (geen clientgeheim): het client-id staat in AIREPORT_DIR/client.json, het refresh token
 * (uit Davids eigen inlog) in de kluis (aireport_mcp_refresh; de pod schrijft hem zelf, zoals Homey).
 *
 * TWEE ROLLEN IN ÉÉN BESTAND (zoals homey.js).
 *  1. Module voor server.js: inloglink (state + PKCE-verifier, eenmalig, 72 uur), terugkeer, de verversronde (slot, noodkopie, kluis,
 *     rotatie) en pod(S) met /smal/aireport, /aireport/terug en /health.
 *  2. Kindproces (node aireport.js <opdracht>): de enige plek die AI Report aanroept. Opdrachten: registreer, wissel, ververs, meet
 *     (initialize + tools/list → tools.json), zoek (tools/call van een toegelaten leestool), stand (lokaal).
 *
 * ALLEEN LEZEN, HARD. Eén fetch, in roep(), altijd eerst door verzoekToets: POST alleen op de oorsprong mcp.aireport.nl met pad
 * /oauth/register, /oauth/token of /mcp; op /mcp alleen initialize, notifications/initialized, tools/list en tools/call; tools/call alleen
 * via leesToets: een tool die de machinekamer toeliet (leeslijst.json) én die in tools.json staat met readOnlyHint true en niet
 * destructief, met alleen veldnamen uit zijn invoerschema en platte waarden. Daarnaast weigert de pod elk token met een andere scope dan
 * articles:read. Redirects uit. Toetsbasis alleen 127.0.0.1.
 *
 * OPSLAG. AIREPORT_DIR (700, bestanden 600): client.json (client-id, geen geheim), states.json (sha256(state) → verifier, 72 uur;
 * na gebruik met sha256 van de aangeboden codes, zie HERGEBRUIKTE LINK; de rij zelf 30 dagen), refresh.nood (alleen tussen verversen en kluis), dood.json (sha van een dood token), ronde.lock, tools.json (naam,
 * omschrijving, hints, invoervelden; geen tokens, geen artikelen), leeslijst.json, gekoppeld.json, ronde.json. Access tokens nooit op
 * schijf: alleen in het geheugen van server.js.
 *
 * HERGEBRUIKTE LINK (wv4524, 2-12-2026). AI Report draait Cloudflare workers-oauth-provider: elke nieuwe toestemming trekt de bestaande
 * grant voor dezelfde gebruiker+client in (revokeExistingGrants). Opent David een oude, al gebruikte inlogknop en geeft hij opnieuw
 * toestemming, dan is de koppeling bij AI Report weg; vroeger gaf de pod dan kaal 404 en gooide de nieuwe code weg (2-12 12:18 → 12:37
 * "Grant not found"). Nu: (A) een gebruikte state houdt zijn verifier tot STATE_MS; een terugkeer met een NIEUWE code wisselt die alsnog
 * in (log herhaald=1); dezelfde code nog eens (pagina herladen) = "al verwerkt", geen tweede wissel. (B) een bekende state ouder dan
 * STATE_MS met een code: geen wissel; de pod ververst één keer om te meten of de koppeling nog leeft, toont dat op de pagina en zet bij
 * invalid_grant een box-rij 'herlink'. Een state die we nooit uitgaven blijft kaal 404. Restrisico (A): login-CSRF met een gelekte
 * state; de state staat alleen in Davids link, net als bij een open state.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const ECHT = 'https://mcp.aireport.nl';
const ISSUER = 'https://mcp.aireport.nl';
const RESOURCE = 'https://mcp.aireport.nl/mcp';
const AUTHORIZE = 'https://mcp.aireport.nl/authorize';
const REDIRECT = 'https://bank.socev.dev/aireport/terug';
const SCOPE = 'articles:read';
const UA = 'Socev/1.0';
const STATE_MS = 72 * 3600 * 1000;
const STATE_HOUD_MS = 30 * 24 * 3600 * 1000;   // wv4524: een rij (zonder verifier) blijft zo lang herkenbaar, voor melding B
const SLOT_OUD_MS = 15 * 60 * 1000;
const PAUZE_MS = process.env.AIREPORT_PAUZE_MS != null ? Number(process.env.AIREPORT_PAUZE_MS) : 400;
function basis(v, echt) {
  if (!v) return echt;
  if (/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(v)) return v;
  throw new Error('toetsbasis alleen op 127.0.0.1');
}
const BASIS = basis(process.env.AIREPORT_BASIS, ECHT);
const REG_PAD = '/oauth/register';
const TOKEN_PAD = '/oauth/token';
const MCP_PAD = '/mcp';
const METHODEN = new Set(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
const PROTOCOL = '2025-06-18';
const MAX_UIT = 60000;

class AiFout extends Error { constructor(reden, uitleg, status) { super(uitleg || reden); this.reden = reden; this.status = status || null; } }

// ── netwerk: alleen deze verzoeken ────────────────────────────────────────────────────────────────────────────────────
// toegelaten: { naam → { velden: [veldnaam] } } (alleen voor tools/call; zie toegelatenLees)
function verzoekToets(methode, url, rpc, toegelaten) {
  let u;
  try { u = new URL(url); } catch (e) { throw new AiFout('pad', 'AI Report-adres niet toegestaan'); }
  if (methode !== 'POST' || u.username || u.password || u.hash || u.search || u.origin !== BASIS) throw new AiFout('pad', 'AI Report-adres niet toegestaan');
  if (u.pathname === TOKEN_PAD || u.pathname === REG_PAD) { if (rpc) throw new AiFout('pad', 'geen JSON-RPC op het OAuth-adres'); return u.href; }
  if (u.pathname !== MCP_PAD) throw new AiFout('pad', 'AI Report-pad niet toegestaan');
  if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || !METHODEN.has(rpc.method)) throw new AiFout('pad', 'MCP-methode niet toegestaan');
  if (rpc.method === 'tools/call') leesToets(rpc.params, toegelaten);
  return u.href;
}
function gewoon(o) { return !!o && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype; }
function waardeOk(v) {
  if (typeof v === 'string') return v.length <= 500 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'boolean') return true;
  if (Array.isArray(v)) return v.length <= 10 && v.every(function (x) { return typeof x === 'string' && x.length <= 100 && !/[\u0000-\u001f\u007f]/.test(x); });
  return false;
}
// tools/call alleen met een toegelaten leestool, alleen veldnamen uit zijn invoerschema, alleen platte waarden.
function leesToets(p, toegelaten) {
  const nee = function () { throw new AiFout('pad', 'MCP-tool niet toegestaan'); };
  if (!gewoon(p) || Object.keys(p).sort().join(',') !== 'arguments,name' || typeof p.name !== 'string' || !gewoon(p.arguments)) nee();
  if (!toegelaten || !Object.hasOwn(toegelaten, p.name)) nee();
  const velden = toegelaten[p.name].velden || [];
  const ks = Object.keys(p.arguments);
  if (ks.length > 20) nee();
  ks.forEach(function (k) { if (velden.indexOf(k) < 0 || !waardeOk(p.arguments[k])) nee(); });
  return true;
}
function slaap(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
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
// De enige netwerkaanroep. Herhalen alleen op 429/503, hooguit 4 pogingen (een refresh token kan eenmalig zijn: geen herhaling na 200).
async function roep(pad, o) {
  const doel = verzoekToets('POST', BASIS + pad, o.rpc, o.toegelaten);
  const headers = { 'User-Agent': UA };
  let body;
  if (o.rpc) {
    headers.Accept = 'application/json, text/event-stream'; headers['Content-Type'] = 'application/json';
    headers.Authorization = 'Bearer ' + o.token;
    if (o.sessie) headers['Mcp-Session-Id'] = o.sessie;
    if (o.rpc.method !== 'initialize') headers['MCP-Protocol-Version'] = o.protocol || PROTOCOL;
    body = JSON.stringify(o.rpc);
  } else if (o.json) {
    headers.Accept = 'application/json'; headers['Content-Type'] = 'application/json';
    body = JSON.stringify(o.json);
  } else {
    headers.Accept = 'application/json'; headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(o.form).toString();
  }
  for (let poging = 1; ; poging++) {
    let r;
    try { r = await fetch(doel, { method: 'POST', headers: headers, body: body, redirect: 'error', signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw new AiFout('netwerk', 'AI Report niet bereikbaar (' + String(e && e.name || 'fout').slice(0, 40) + ')'); }
    if ([429, 503].indexOf(r.status) >= 0 && poging < 4) {
      await r.text().catch(function () {});
      const ra = Number(r.headers.get('retry-after'));
      await slaap(ra > 0 && ra <= 60 ? (PAUZE_MS ? ra * 1000 : 0) : Math.random() * Math.min(10000, PAUZE_MS * 2 ** poging));
      continue;
    }
    const tekst = await r.text().catch(function () { return ''; });
    return { status: r.status, type: r.headers.get('content-type') || '', sessie: r.headers.get('mcp-session-id') || null, tekst: tekst.slice(0, 4e6) };
  }
}

// ── client, tokens ────────────────────────────────────────────────────────────────────────────────────────────────────
// AI Report (Cloudflare workers-oauth-provider) geeft codes en tokens als <gebruiker>:<grant>:<geheim> (gemeten 1-12-2026, wv4469); geen $, spatie of stuurteken (kluis-SQL gebruikt $ar$-quoting, header-veilig).
const TOKEN_VORM = /^[A-Za-z0-9._~+\/=:@|-]{16,4096}$/;
const CLIENT_VORM = /^[\x21-\x7e]{4,200}$/;
function mapKlaar(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); }
function sha(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function schrijfAtomair(p, j) { const tmp = p + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(j, null, 1), { mode: 0o600 }); fs.renameSync(tmp, p); }
function leesJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function clientLees(dir) { const j = leesJson(path.join(dir, 'client.json')); return j && CLIENT_VORM.test(String(j.client_id || '')) && j.redirect === REDIRECT ? j : null; }
// Scope-toets: alleen articles:read (of geen scopeveld = zoals gevraagd). Iets anders → nooit bewaren.
function scopeOk(s) { if (s == null) return true; if (typeof s !== 'string') return false; const d = s.split(/\s+/).filter(Boolean); return d.length > 0 && d.every(function (x) { return x === SCOPE; }); }
async function tokenVraag(form) {
  const r = await roep(TOKEN_PAD, { form: form });
  let j = null; try { j = JSON.parse(r.tekst); } catch (e) {}
  const err = j && typeof j.error === 'string' ? j.error.replace(/[^a-z_]/g, '').slice(0, 40) : '';
  // wv4484: AI Reports eigen omschrijving (bv. "Grant not found", "Refresh token has expired") erbij; zonder dubbele punt of teken dat een token kan dragen.
  const besch = j && typeof j.error_description === 'string' ? j.error_description.replace(/[^A-Za-z0-9 .,'()-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (r.status === 400 && err === 'invalid_grant') throw new AiFout('grant', 'AI Report: invalid_grant (' + (besch || 'verlopen, ingetrokken of al gebruikt') + ')', 400);
  if (r.status === 400 || r.status === 401) throw new AiFout(err === 'invalid_client' || r.status === 401 ? 'client' : 'token', 'AI Report-token: HTTP ' + r.status + (err ? ' ' + err : '') + (besch ? ' (' + besch + ')' : ''), r.status);
  if (r.status !== 200 || !j || typeof j.access_token !== 'string' || !TOKEN_VORM.test(j.access_token)) throw new AiFout('token', 'AI Report-token: HTTP ' + r.status, r.status);
  if (j.token_type != null && String(j.token_type).toLowerCase() !== 'bearer') throw new AiFout('token', 'AI Report-token: geen bearer');
  if (!scopeOk(j.scope)) throw new AiFout('scope', 'AI Report gaf een bredere scope dan ' + SCOPE + '; niets bewaard');
  const refresh = typeof j.refresh_token === 'string' && TOKEN_VORM.test(j.refresh_token) ? j.refresh_token : null;
  return { access: j.access_token, refresh: refresh, verloopt_s: Number(j.expires_in) > 0 ? Math.round(Number(j.expires_in)) : null };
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
function noodLees(dir) { const j = leesJson(noodPad(dir)); return j && TOKEN_VORM.test(j.refresh || '') ? j : null; }
function noodWis(dir) { try { fs.unlinkSync(noodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
function doodPad(dir) { return path.join(dir, 'dood.json'); }
function doodLees(dir) { const j = leesJson(doodPad(dir)); return j && typeof j.token_sha === 'string' ? j : null; }
function doodZet(dir, refresh) { schrijfAtomair(doodPad(dir), { sinds: new Date().toISOString(), token_sha: sha(refresh) }); }
function doodWis(dir) { try { fs.unlinkSync(doodPad(dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }

// ── inloglink en state (server.js, geen netwerk) ──────────────────────────────────────────────────────────────────────
function statesPad(dir) { return path.join(dir, 'states.json'); }
function statesLees(dir) { const j = leesJson(statesPad(dir)); return j && typeof j === 'object' ? j : {}; }
function statesSchrijf(dir, s) { schrijfAtomair(statesPad(dir), s); }
function stateJong(w, nu) { return !!w && nu - Date.parse(w.sinds) <= STATE_MS; }
// Rijen ouder dan STATE_HOUD_MS weg; na STATE_MS geen verifier meer op schijf (wv4524).
function statesOpruim(s, nu) {
  for (const k of Object.keys(s)) {
    const w = s[k];
    if (!w || typeof w !== 'object' || !(nu - Date.parse(w.sinds) <= STATE_HOUD_MS)) { delete s[k]; continue; }
    if (!stateJong(w, nu) && 'verifier' in w) delete w.verifier;
  }
  return s;
}
function linkMaak(dir, clientId) {
  if (typeof clientId !== 'string' || !CLIENT_VORM.test(clientId)) throw new AiFout('sleutel', 'client-id ontbreekt of heeft een vreemde vorm');
  mapKlaar(dir);
  const state = crypto.randomBytes(32).toString('hex');
  const verifier = b64url(crypto.randomBytes(32));
  const nu = Date.now(), s = statesOpruim(statesLees(dir), nu);
  s[sha(state)] = { sinds: new Date(nu).toISOString(), verifier: verifier };
  statesSchrijf(dir, s);
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: SCOPE, state: state,
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', resource: RESOURCE });
  return { url: AUTHORIZE + '?' + q.toString(), geldig_tot: new Date(nu + STATE_MS).toISOString() };
}
function stateOpen(dir, state) {
  const w = statesLees(dir)[sha(state)];
  return !!(w && !w.verbruikt && Date.now() - Date.parse(w.sinds) <= STATE_MS);
}
// wv4524: 'open' (nog niet gebruikt, jonger dan STATE_MS), 'herbruik' (gebruikt, jonger dan STATE_MS, verifier aanwezig),
// 'verlopen' (wel door ons uitgegeven, maar te oud of zonder verifier) of null (nooit uitgegeven of al opgeruimd).
function stateSoort(dir, state) {
  const w = statesLees(dir)[sha(state)];
  if (!w || typeof w !== 'object' || typeof w.sinds !== 'string') return null;
  if (!stateJong(w, Date.now()) || typeof w.verifier !== 'string') return 'verlopen';
  return w.verbruikt ? 'herbruik' : 'open';
}
// Neemt de state in en geeft { verifier, herhaald } terug; { al: true } als precies deze code al verwerkt is; anders null.
// De verifier blijft tot STATE_MS bewaard, zodat een opnieuw geopende oude link alsnog werkt (wv4524).
function stateNeem(dir, state, code) {
  const nu = Date.now(), s = statesLees(dir), k = sha(state), w = s[k];
  if (!w || !stateJong(w, nu) || typeof w.verifier !== 'string') return null;
  const codeSha = code ? sha(code) : null;
  const codes = Array.isArray(w.codes) ? w.codes.filter(function (x) { return typeof x === 'string'; }) : [];
  if (w.verbruikt && codeSha && codes.indexOf(codeSha) >= 0) return { al: true };   // review ZOU 1: elke eerder aangeboden code
  if (codeSha) codes.push(codeSha);
  s[k] = { sinds: w.sinds, verifier: w.verifier, verbruikt: new Date(nu).toISOString(), codes: codes.slice(-20), keer: (Number(w.keer) || 0) + 1 };
  statesSchrijf(dir, statesOpruim(s, nu));
  return { verifier: w.verifier, herhaald: !!w.verbruikt };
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
      const w = leesJson(slotPad(dir));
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
// deps: { dir, kluisLees() → refresh|'' , kluisZet(waarde) → sha256 teruggelezen, kind(opdracht, invoer) → {code, j}, wacht(ms) }
async function kluisBewaar(deps, waarde) {
  let laatste = null;
  for (let i = 0; i < 3; i++) {
    try { const h = await deps.kluisZet(waarde); if (h === sha(waarde)) return true; laatste = 'teruglezen gaf een andere waarde'; }
    catch (e) { laatste = String(e && e.message || e).slice(0, 120); }
    if (i < 2) await (deps.wacht || slaap)(1000 * 2 ** i);
  }
  throw new AiFout('kluis', 'nieuw token niet in de kluis: ' + laatste);
}
// Verversronde: refresh → access (+ rotatie duurzaam in de kluis). → { ok, _access, verloopt_s, geroteerd } of { ok:false, reden, fout }
async function ververs(deps) {
  const dir = deps.dir, uit = { ok: false };
  const c = clientLees(dir);
  if (!c) return Object.assign(uit, { reden: 'sleutel', fout: 'nog geen client (opdracht link registreert hem)' });
  if (!slotNeem(dir)) return Object.assign(uit, { reden: 'bezig', fout: 'er loopt al een AI Report-ronde' });
  try {
    let refresh;
    try { refresh = await deps.kluisLees(); } catch (e) { return Object.assign(uit, { reden: 'kluis', fout: 'kluis niet bereikbaar; niets ververst' }); }
    const nood = noodLees(dir);
    if (nood) { await kluisBewaar(deps, nood.refresh); noodWis(dir); refresh = nood.refresh; uit.nood_hersteld = true; }
    if (!refresh) return Object.assign(uit, { reden: 'toestemming', fout: 'nog geen inlog (aireport_mcp_refresh ontbreekt)' });
    const dood = doodLees(dir);
    if (dood && dood.token_sha === sha(refresh)) return Object.assign(uit, { reden: 'dood', fout: 'koppeling verlopen sinds ' + String(dood.sinds).slice(0, 10) + '; wacht op een nieuwe inlog' });
    if (dood) doodWis(dir);
    const v = await deps.kind('ververs', { client_id: c.client_id, refresh: refresh });
    if (v.j && v.j.ok !== true && v.j.reden === 'grant') {
      // review MOET 1: alleen dood verklaren als de kluis nog precies dit token heeft (anders roteerde een andere ronde al)
      let nu = null; try { nu = await deps.kluisLees(); } catch (e) { nu = null; }
      if (nu === refresh && !noodLees(dir)) doodZet(dir, refresh);
    }
    if (!v.j || v.j.ok !== true) return Object.assign(uit, { reden: (v.j && v.j.reden) || 'kind', fout: (v.j && v.j.fout) || 'verversen faalde (exit ' + v.code + ')' });
    const nieuw = v.j._refresh || null;
    if (nieuw && nieuw !== refresh) {
      try { await kluisBewaar(deps, nieuw); } catch (e) { return Object.assign(uit, { reden: 'kluis', fout: e.message, nood: true }); }
    }
    noodWis(dir);
    return { ok: true, _access: v.j._access, verloopt_s: v.j.verloopt_s || null, geroteerd: !!(nieuw && nieuw !== refresh), nood_hersteld: uit.nood_hersteld };
  } catch (e) {
    return Object.assign(uit, { reden: e.reden || 'fout', fout: String(e && e.message || e).slice(0, 200), nood: e.reden === 'kluis' ? true : undefined });
  } finally { slotLos(dir); }
}
// Terugkeer na Davids inlog. → { status, soort: 'gekoppeld'|'dicht'|'verlopen'|'al'|'mislukt'|'bezig', reden, herhaald, nood, _access, verloopt_s }
async function terug(deps, state, code, iss, fout) {
  const dir = deps.dir;
  const soort = stateSoort(dir, state);
  if (!soort) return { status: 404, soort: 'dicht' };
  if (soort === 'verlopen') return { status: 410, soort: 'verlopen' };   // wv4524 B: geen wissel; de route meet en meldt
  if (!slotNeem(dir)) return { status: 503, soort: 'bezig' };
  try {
    const n = stateNeem(dir, state, fout ? '' : code);
    if (!n) return { status: 404, soort: 'dicht' };
    if (n.al) return { status: 200, soort: 'al' };
    const herhaald = n.herhaald || undefined, verifier = n.verifier;
    if (fout) return { status: 200, soort: 'mislukt', reden: 'geweigerd', herhaald: herhaald };
    if (iss && iss !== ISSUER) return { status: 200, soort: 'mislukt', reden: 'iss', herhaald: herhaald };
    const c = clientLees(dir);
    if (!c) return { status: 502, soort: 'mislukt', reden: 'sleutel', herhaald: herhaald };
    const w = await deps.kind('wissel', { client_id: c.client_id, code: code, verifier: verifier });
    if (!w.j || w.j.ok !== true) return { status: 200, soort: 'mislukt', reden: (w.j && w.j.reden) || 'kind', herhaald: herhaald, fout: w.j && typeof w.j.fout === 'string' ? w.j.fout.replace(/[^\w :.-]/g, '').slice(0, 80) : undefined };
    if (!w.j._refresh) return { status: 200, soort: 'mislukt', reden: 'geen refresh token', herhaald: herhaald };
    try { await kluisBewaar(deps, w.j._refresh); }
    catch (e) { doodWis(dir); return { status: 200, soort: 'gekoppeld', reden: 'kluis', nood: true, herhaald: herhaald, _access: w.j._access, verloopt_s: w.j.verloopt_s }; }
    noodWis(dir);
    doodWis(dir);
    return { status: 200, soort: 'gekoppeld', herhaald: herhaald, _access: w.j._access, verloopt_s: w.j.verloopt_s };
  } finally { slotLos(dir); }
}

// ── tools: wat gemeten is en wat toegelaten is ────────────────────────────────────────────────────────────────────────
function tekst(v, n) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 40) : null; }
const NAAM_VORM = /^[A-Za-z0-9_.-]{1,80}$/;
function toolKort(t) {
  const ann = t && t.annotations && typeof t.annotations === 'object' ? t.annotations : {};
  const sch = t && t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {};
  const props = sch.properties && typeof sch.properties === 'object' ? sch.properties : {};
  const verplicht = Array.isArray(sch.required) ? sch.required : [];
  return { naam: t && typeof t.name === 'string' && NAAM_VORM.test(t.name) ? t.name : null, omschrijving: tekst(t && t.description, 600),
    alleen_lezen: ann.readOnlyHint === true ? true : ann.readOnlyHint === false ? false : null, destructief: ann.destructiveHint === true ? true : ann.destructiveHint === false ? false : null,
    invoer: Object.keys(props).slice(0, 20).filter(function (p) { return NAAM_VORM.test(p); }).map(function (p) {
      const d = props[p] && typeof props[p] === 'object' ? props[p] : {};
      return { naam: p, type: tekst(Array.isArray(d.type) ? d.type.join('|') : d.type, 30), omschrijving: tekst(d.description, 200), verplicht: verplicht.indexOf(p) >= 0,
        keuzes: Array.isArray(d.enum) ? d.enum.slice(0, 20).map(function (x) { return tekst(String(x), 40); }) : undefined };
    }) };
}
function toolsLees(dir) { const j = leesJson(path.join(dir, 'tools.json')); return j && Array.isArray(j.lijst) ? j : null; }
function leeslijstLees(dir) { const j = leesJson(path.join(dir, 'leeslijst.json')); return j && Array.isArray(j.namen) ? j.namen.filter(function (n) { return typeof n === 'string' && NAAM_VORM.test(n); }) : []; }
// Toegelaten = op de leeslijst én in de gemeten toollijst met readOnlyHint true en niet destructief (elke keer opnieuw bepaald).
function toegelatenLees(dir) {
  const t = toolsLees(dir), lijst = leeslijstLees(dir), uit = {};
  if (!t) return uit;
  t.lijst.forEach(function (x) {
    if (x && x.naam && lijst.indexOf(x.naam) >= 0 && x.alleen_lezen === true && x.destructief !== true) uit[x.naam] = { velden: (x.invoer || []).map(function (v) { return v.naam; }), tool: x };
  });
  return uit;
}
// Machinekamer: leeslijst zetten. Alleen namen die gemeten zijn als alleen-lezen en niet destructief.
function leeslijstZet(dir, namen) {
  if (!Array.isArray(namen) || !namen.length || namen.length > 20) throw new AiFout('invoer', 'namen: lijst van 1 tot 20 toolnamen');
  const t = toolsLees(dir);
  if (!t) throw new AiFout('invoer', 'nog geen gemeten toollijst (opdracht meet)');
  const weg = namen.filter(function (n) { const x = t.lijst.find(function (y) { return y && y.naam === n; }); return !x || x.alleen_lezen !== true || x.destructief === true; });
  if (weg.length) throw new AiFout('invoer', 'niet als alleen-lezen gemeten: ' + weg.map(function (n) { return String(n).slice(0, 80); }).join(', '));
  mapKlaar(dir);
  schrijfAtomair(path.join(dir, 'leeslijst.json'), { namen: namen.slice(), sinds: new Date().toISOString() });
  return Object.keys(toegelatenLees(dir));
}

// ── kindopdrachten ────────────────────────────────────────────────────────────────────────────────────────────────────
async function rpc(token, staat, methode, params, id, toegelaten) {
  const bericht = { jsonrpc: '2.0', method: methode };
  if (id != null) bericht.id = id;
  if (params) bericht.params = params;
  const r = await roep(MCP_PAD, { token: token, rpc: bericht, sessie: staat.sessie, protocol: staat.protocol, toegelaten: toegelaten });
  if (r.status === 401) throw new AiFout('token', 'MCP: 401 (token niet geldig)', 401);
  if (r.status === 403) throw new AiFout('scope', 'MCP: 403 (recht ontbreekt)', 403);
  if (id == null) { if (r.status >= 300) throw new AiFout('http', 'MCP ' + methode + ': HTTP ' + r.status, r.status); return null; }
  if (r.status !== 200) throw new AiFout('http', 'MCP ' + methode + ': HTTP ' + r.status, r.status);
  if (r.sessie && /^[\x21-\x7e]{1,200}$/.test(r.sessie)) staat.sessie = r.sessie;
  const a = rpcUit(r.tekst, r.type, id);
  if (!a) throw new AiFout('mcp', 'MCP ' + methode + ': geen antwoord met id ' + id);
  if (a.error) { const f = new AiFout('mcp', 'MCP ' + methode + ': fout ' + String(a.error.code || '') + ' ' + tekst(String(a.error.message || ''), 160)); f.rpcCode = a.error.code; throw f; }
  return a.result || {};
}
async function begin(token) {
  if (typeof token !== 'string' || !TOKEN_VORM.test(token)) throw new AiFout('token', 'geen access token');
  const staat = { sessie: null, protocol: PROTOCOL };
  const init = await rpc(token, staat, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Socev', version: '1.0' } }, 1);
  if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) staat.protocol = init.protocolVersion;
  await rpc(token, staat, 'notifications/initialized', null, null);
  return { staat: staat, init: init };
}
async function kindMeet(invoer, dir) {
  const b = await begin(invoer.access);
  const tools = [];
  let cursor = null, n = 2;
  do {
    const l = await rpc(invoer.access, b.staat, 'tools/list', cursor ? { cursor: cursor } : {}, n++);
    (Array.isArray(l.tools) ? l.tools : []).slice(0, 200).forEach(function (t) { const k = toolKort(t); if (k.naam && tools.length < 200) tools.push(k); });
    cursor = typeof l.nextCursor === 'string' && l.nextCursor.length < 500 ? l.nextCursor : null;
  } while (cursor && n < 12);
  const uit = { ok: true, tijd: new Date().toISOString(), server: { naam: tekst(b.init.serverInfo && b.init.serverInfo.name, 60), versie: tekst(b.init.serverInfo && b.init.serverInfo.version, 30), protocol: b.staat.protocol },
    tools: tools.length, alleen_lezen: tools.filter(function (t) { return t.alleen_lezen === true && t.destructief !== true; }).length };
  mapKlaar(dir);
  schrijfAtomair(path.join(dir, 'tools.json'), Object.assign({}, uit, { lijst: tools }));
  return uit;
}
function knip(s, n) { s = String(s); return s.length > n ? s.slice(0, n) + '\n[… afgekapt]' : s; }
async function kindZoek(invoer, dir) {
  const toegelaten = toegelatenLees(dir);
  const p = { name: invoer.tool, arguments: invoer.argumenten && typeof invoer.argumenten === 'object' ? invoer.argumenten : {} };
  leesToets(p, toegelaten);   // vóór de inlogstap: een niet-toegelaten tool kost geen verzoek
  const b = await begin(invoer.access);
  const res = await rpc(invoer.access, b.staat, 'tools/call', p, 2, toegelaten);
  const delen = [], links = [];
  (Array.isArray(res.content) ? res.content : []).slice(0, 200).forEach(function (c) {
    if (!c || typeof c !== 'object') return;
    if (c.type === 'text' && typeof c.text === 'string') delen.push(c.text);
    else if (c.type === 'resource_link' && typeof c.uri === 'string') links.push({ uri: c.uri.slice(0, 500), naam: tekst(c.name || c.title, 200) });
    else if (c.type === 'resource' && c.resource && typeof c.resource === 'object') {
      if (typeof c.resource.uri === 'string') links.push({ uri: c.resource.uri.slice(0, 500), naam: tekst(c.resource.name || c.resource.title, 200) });
      if (typeof c.resource.text === 'string') delen.push(c.resource.text);
    }
  });
  const uit = { ok: res.isError !== true, tool: p.name, tekst: knip(delen.join('\n\n'), MAX_UIT), links: links.length ? links.slice(0, 100) : undefined };
  if (res.structuredContent && typeof res.structuredContent === 'object') uit.gestructureerd = knip(JSON.stringify(res.structuredContent), MAX_UIT);
  if (res.isError === true) { uit.reden = 'tool'; uit.fout = 'AI Report gaf een fout: ' + tekst(delen.join(' '), 300); delete uit.tekst; }
  return uit;
}
function kindStand(dir) {
  const t = toolsLees(dir);
  return { ok: true, client: !!clientLees(dir), nood: !!noodLees(dir), dood: !!doodLees(dir), leeslijst: Object.keys(toegelatenLees(dir)),
    tools: t ? { tijd: t.tijd, server: t.server, aantal: t.tools, alleen_lezen: t.alleen_lezen, namen: t.lijst.map(function (x) { return x.naam; }) } : null };
}
async function kindRegistreer(dir) {
  if (clientLees(dir)) return { ok: true, nieuw: false };
  const r = await roep(REG_PAD, { json: { client_name: 'Socev', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    token_endpoint_auth_method: 'none', scope: SCOPE } });
  let j = null; try { j = JSON.parse(r.tekst); } catch (e) {}
  if ((r.status !== 200 && r.status !== 201) || !j || typeof j.client_id !== 'string' || !CLIENT_VORM.test(j.client_id)) throw new AiFout('registratie', 'AI Report-registratie: HTTP ' + r.status);
  if (j.token_endpoint_auth_method != null && j.token_endpoint_auth_method !== 'none') throw new AiFout('registratie', 'AI Report registreerde geen openbare client');
  if (Array.isArray(j.redirect_uris) && j.redirect_uris.indexOf(REDIRECT) < 0) throw new AiFout('registratie', 'AI Report nam het terugkeeradres niet over');
  mapKlaar(dir);
  schrijfAtomair(path.join(dir, 'client.json'), { client_id: j.client_id, redirect: REDIRECT, sinds: new Date().toISOString() });   // een eventueel clientgeheim: niet bewaard (openbare client)
  return { ok: true, nieuw: true };
}
async function kind(opdracht, invoer, dir) {
  if (opdracht === 'stand') return kindStand(dir);
  if (opdracht === 'registreer') return kindRegistreer(dir);
  if (opdracht === 'meet') return kindMeet(invoer, dir);
  if (opdracht === 'zoek') return kindZoek(invoer, dir);
  if (opdracht !== 'wissel' && opdracht !== 'ververs') throw new AiFout('opdracht', 'opdracht: registreer, wissel, ververs, meet, zoek, stand');
  const id = String(invoer.client_id || '');
  if (!CLIENT_VORM.test(id)) throw new AiFout('sleutel', 'client-id ontbreekt');
  let form;
  if (opdracht === 'wissel') {
    if (typeof invoer.code !== 'string' || !/^[\x21-\x7e]{1,2000}$/.test(invoer.code)) throw new AiFout('invoer', 'code ongeldig');
    if (typeof invoer.verifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(invoer.verifier)) throw new AiFout('invoer', 'verifier ongeldig');
    form = { grant_type: 'authorization_code', code: invoer.code, redirect_uri: REDIRECT, client_id: id, code_verifier: invoer.verifier, resource: RESOURCE };
  } else {
    if (!TOKEN_VORM.test(String(invoer.refresh || ''))) throw new AiFout('invoer', 'refresh token ontbreekt');
    form = { grant_type: 'refresh_token', refresh_token: invoer.refresh, client_id: id, resource: RESOURCE };
  }
  const t = await tokenVraag(form);
  const refresh = t.refresh || (opdracht === 'ververs' ? invoer.refresh : null);
  if (refresh) noodSchrijf(dir, refresh);   // vóór stdout: een eenmalig nieuw token staat duurzaam op schijf
  return { ok: true, _access: t.access, _refresh: refresh, verloopt_s: t.verloopt_s, nieuw_refresh: !!t.refresh };
}

// ── Pod-koppeling (server.js roept pod(S) één keer aan; zoals homey.js) ───────────────────────────────────────────────
function pod(S, mod) {
  const am = mod || module.exports;
  const Date = S.Date || global.Date;
  const TERUG_PER_UUR = 30;
  const terugTijden = [];
  let toegang = null;           // { access, tot } — alleen in het geheugen
  let verversBezig = null;
  function isPad(req) { return S.reqPath(req) === '/aireport/terug'; }
  async function kluisLees() {
    const rijen = await S.tibberMgmt("select name, decrypted_secret as w from vault.decrypted_secrets where name = 'aireport_mcp_refresh'");
    const r = rijen.find(function (x) { return x && x.name === 'aireport_mcp_refresh'; });
    return r ? String(r.w || '').trim() : '';
  }
  async function kluisZet(waarde) {
    if (typeof waarde !== 'string' || !TOKEN_VORM.test(waarde)) throw new Error('token heeft een onverwachte vorm');
    const n = (await S.tibberMgmt("select count(*)::int as n from vault.secrets where name = 'aireport_mcp_refresh'"))[0];
    if (!n || (n.n !== 0 && n.n !== 1)) throw new Error('kluis: aireport_mcp_refresh niet eenduidig');
    const q = n.n === 1 ? "select count(*)::int as n from (select vault.update_secret(id, $ar$" + waarde + "$ar$) from vault.secrets where name = 'aireport_mcp_refresh') x"
      : "select count(*)::int as n from (select vault.create_secret($ar$" + waarde + "$ar$, 'aireport_mcp_refresh', 'AI Report MCP refresh token (Davids inlog); pod schrijft zelf (wv4465)')) x";
    const z = (await S.tibberMgmt(q))[0];
    if (!z || z.n !== 1) throw new Error('kluis: niet precies één regel geschreven');
    const t = (await S.tibberMgmt("select encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') as h from vault.decrypted_secrets where name = 'aireport_mcp_refresh'"))[0];
    return t && typeof t.h === 'string' ? t.h : null;
  }
  async function kindDraai(opdracht, invoer) {
    const env = { AIREPORT_DIR: S.AIREPORT_DIR };
    ['PATH', 'HOME', 'TZ', 'LANG'].forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; });
    ['AIREPORT_BASIS', 'AIREPORT_PAUZE_MS'].forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; });   // alleen de toets (127.0.0.1)
    const r = await S.smalKind(process.execPath, ['--no-warnings', S.AIREPORT_SCRIPT, opdracht], JSON.stringify(invoer || {}), 90000, env);
    let j = null;
    try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
    if (r.code !== 0 && r.stderr) S.logError('aireport-' + opdracht, new Error(String(r.stderr).slice(0, 200)));
    return { code: r.code, j: j && typeof j === 'object' ? j : null };
  }
  function deps() { return { dir: S.AIREPORT_DIR, kluisLees: kluisLees, kluisZet: kluisZet, kind: kindDraai }; }
  function schoon(u) { const o = {}; Object.keys(u || {}).forEach(function (k) { if (k[0] !== '_') o[k] = u[k]; }); return o; }
  function pd(n) { return path.join(S.AIREPORT_DIR, n); }
  function rondeSchrijf(u) { try { mapKlaar(S.AIREPORT_DIR); schrijfAtomair(pd('ronde.json'), { eind: new Date().toISOString(), soort: u.soort, ok: u.ok === true, reden: u.reden || null, fout: u.ok === true ? null : String(u.fout || '').slice(0, 160) }); } catch (e) { S.logError('aireport-ronde-json', e); } }
  function info() {
    const r = leesJson(pd('ronde.json')), g = leesJson(pd('gekoppeld.json')), t = toolsLees(S.AIREPORT_DIR);
    return { module: true, client: !!clientLees(S.AIREPORT_DIR), gekoppeld: g && g.tijd || null, laatste: r || null, nood: fs.existsSync(pd('refresh.nood')), dood: !!doodLees(S.AIREPORT_DIR),
      tools: t ? { tijd: t.tijd, aantal: t.tools, alleen_lezen: t.alleen_lezen } : null, leeslijst: Object.keys(toegelatenLees(S.AIREPORT_DIR)).length };
  }
  function boxRij(reden, uitleg) {
    try {
      const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
      const pad = path.join(S.VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
      const t = S.VV().lees(pad);
      const kenmerk = 'aireport-' + reden + '-' + dag;
      if (t.indexOf(kenmerk) >= 0) return;
      const eerste = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/.exec(t);
      if (!eerste) return;
      const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
      const voorstel = reden === 'herlink' ? 'David opende een oude AI Report-inloglink en gaf opnieuw toestemming; AI Report trok daarmee de koppeling in (verversen: invalid_grant). Nieuwe inloglink: `POST /smal/aireport {opdracht: link}` (API_SECRET) en die als Voor jou-kaart (knoplink) aan David geven; oude kaarten met een inlogknop opruimen.'
        : reden === 'grant' ? 'koppeling verlopen of ingetrokken. Nieuwe inloglink: `POST /smal/aireport {opdracht: link}` (API_SECRET) en die als Voor jou-kaart (knoplink) aan David geven.'
        : reden === 'kluis' ? 'het nieuwe refresh token staat als noodkopie in `/opt/data/aireport/refresh.nood` (600); de volgende ronde zet hem eerst in de kluis. Kluis nagaan.'
        : reden === 'scope' ? 'AI Report gaf een bredere scope dan articles:read; er is niets bewaard. Metadata nameten en ontwerp herzien vóór een nieuwe link.'
        : 'api.log `aireport` en `POST /smal/aireport {opdracht: stand}` nalopen.';
      const rij = '\n## [direct] ' + tijd + ' — AI Report (MCP): ' + String(uitleg || reden).replace(/[\r\n]+/g, ' ').slice(0, 90) + ' (pod, automatisch) #aireport\n' +
        '- status: open\n- van: pod aireport (aireport.js, wv4465; hooguit 1× per dag per reden; kenmerk ' + kenmerk + ')\n' +
        '- gevolg als er niets gebeurt: Socev kan niet zoeken in AI Report.\n- voorstel: ' + voorstel + '\n';
      S.VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index));
    } catch (e) { S.logError('aireport-box', e); }
  }
  function toegangZet(access, verloopt_s) {
    const s = Math.min(3600, Math.max(0, (Number(verloopt_s) || 600) - 60));
    toegang = s > 0 && typeof access === 'string' ? { access: access, tot: Date.now() + s * 1000 } : null;
  }
  // Een geldig access token: uit het geheugen, of één verversronde tegelijk.
  // stilGrant (wv4524): bij invalid_grant geen 'grant'-rij; de aanroeper (controle) schrijft zijn eigen rij met de oorzaak.
  function toegangHaal(stilGrant) {
    if (toegang && Date.now() < toegang.tot) return Promise.resolve({ ok: true, access: toegang.access });
    if (verversBezig) return verversBezig;
    verversBezig = am.ververs(deps()).then(function (v) {
      S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'ververs', ok: v.ok === true, reden: v.reden || undefined, fout: v.ok !== true && typeof v.fout === 'string' ? v.fout.replace(/[^\w ().,'-]/g, '').slice(0, 120) : undefined, geroteerd: v.geroteerd || undefined, verloopt_s: v.verloopt_s || undefined, nood: v.nood || undefined }));
      if (v.ok !== true) {
        if ((['grant', 'kluis', 'scope', 'client'].indexOf(v.reden) >= 0 || v.nood) && !(stilGrant && v.reden === 'grant' && !v.nood)) boxRij(v.nood ? 'kluis' : v.reden, v.fout);
        return { ok: false, reden: v.reden, fout: v.fout };
      }
      toegangZet(v._access, v.verloopt_s);
      return { ok: true, access: v._access };
    }).catch(function (e) { S.logError('aireport-ververs', e); return { ok: false, reden: 'fout', fout: 'verversen faalde' }; })
      .finally(function () { verversBezig = null; });
    return verversBezig;
  }
  async function metToegang(opdracht, invoer) {
    for (let poging = 0; poging < 2; poging++) {
      const t = await toegangHaal();
      if (!t.ok) return { ok: false, reden: t.reden, fout: t.fout };
      const r = await kindDraai(opdracht, Object.assign({}, invoer, { access: t.access }));
      const j = r.j || { ok: false, reden: 'kind', fout: 'AI Report gaf geen JSON (exit ' + r.code + ')' };
      if (j.reden === 'token' && poging === 0) { toegang = null; continue; }   // 401: één keer vers verversen
      return j;
    }
    return { ok: false, reden: 'token', fout: 'token niet geldig' };
  }
  async function meetDraai(bron) {
    const u = schoon(await metToegang('meet', {}));
    u.soort = 'meet';
    rondeSchrijf(u);
    S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'meet', bron: bron, ok: u.ok === true, reden: u.reden || undefined, tools: u.tools, alleen_lezen: u.alleen_lezen }));
    if (u.ok !== true && ['mcp', 'http', 'scope'].indexOf(u.reden) >= 0) boxRij(u.reden, u.fout);
    return u;
  }
  function wieIs(wie) { return wie && wie.mk ? 'machinekamer' : 'socev'; }
  async function smal(d, wie) {
    if (!wie || wie.pas) return { status: 403, j: { ok: false, fout: 'aireport: deze route opent niet met deze sleutel' } };
    if (!S.rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const opdracht = String(d.opdracht || '');
    const mkAlleen = ['registreer', 'link', 'meet', 'toelaat', 'stand'];
    if (mkAlleen.indexOf(opdracht) >= 0 && !wie.mk) return { status: 403, j: { ok: false, fout: 'aireport ' + opdracht + ' alleen vanuit de machinekamer (API_SECRET)' } };
    if (opdracht === 'registreer' || opdracht === 'link') {
      let c = clientLees(S.AIREPORT_DIR);
      if (!c) {
        const r = await kindDraai('registreer', {});
        S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'registreer', ok: !!(r.j && r.j.ok), reden: r.j && r.j.reden || undefined }));
        if (!r.j || r.j.ok !== true) return { status: 502, j: { ok: false, reden: r.j && r.j.reden || 'kind', fout: r.j && r.j.fout || 'registratie faalde' } };
        c = clientLees(S.AIREPORT_DIR);
        if (!c) return { status: 502, j: { ok: false, fout: 'client.json ontbreekt na registratie' } };
      }
      if (opdracht === 'registreer') return { status: 200, j: { ok: true, client: true } };
      const l = am.linkMaak(S.AIREPORT_DIR, c.client_id);
      S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'link' }));
      return { status: 200, j: { ok: true, url: l.url, geldig_tot: l.geldig_tot } };
    }
    if (opdracht === 'meet') { const u = await meetDraai('machinekamer'); return { status: u.reden === 'bezig' ? 409 : 200, j: u }; }
    if (opdracht === 'toelaat') {
      try { const n = am.leeslijstZet(S.AIREPORT_DIR, d.namen); S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'toelaat', aantal: n.length })); return { status: 200, j: { ok: true, leeslijst: n } }; }
      catch (e) { return { status: 400, j: { ok: false, fout: String(e && e.message || e).slice(0, 300) } }; }
    }
    if (opdracht === 'stand') { const s = await kindDraai('stand', {}); return { status: 200, j: Object.assign({ ok: !!(s.j && s.j.ok) }, schoon(s.j), { info: info() }) }; }
    if (opdracht === 'tools') {
      const tg = toegelatenLees(S.AIREPORT_DIR);
      return { status: 200, j: { ok: true, gekoppeld: !!(leesJson(pd('gekoppeld.json'))), tools: Object.keys(tg).map(function (n) { return tg[n].tool; }) } };
    }
    if (opdracht === 'zoek') {
      if (!fs.existsSync(pd('gekoppeld.json'))) return { status: 409, j: { ok: false, reden: 'toestemming', fout: 'AI Report is nog niet gekoppeld (David moet nog inloggen)' } };
      if (typeof d.tool !== 'string' || !Object.hasOwn(toegelatenLees(S.AIREPORT_DIR), d.tool)) return { status: 400, j: { ok: false, fout: 'tool niet toegelaten; zie opdracht tools' } };
      try { leesToets({ name: d.tool, arguments: d.argumenten == null ? {} : d.argumenten }, toegelatenLees(S.AIREPORT_DIR)); }
      catch (e) { return { status: 400, j: { ok: false, fout: 'argumenten niet toegestaan (alleen velden uit het invoerschema; tekst ≤ 500)' } }; }
      const u = schoon(await metToegang('zoek', { tool: d.tool, argumenten: d.argumenten || {} }));
      S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'zoek', wie: wieIs(wie), tool: d.tool, ok: u.ok === true, reden: u.reden || undefined, lengte: typeof u.tekst === 'string' ? u.tekst.length : undefined }));   // nooit de zoekvraag
      if (u.ok !== true && u.reden === 'dood') u.fout = 'De koppeling met AI Report is verlopen; de machinekamer maakt een nieuwe inloglink voor David.';
      return { status: 200, j: u };
    }
    return { status: 400, j: { ok: false, fout: 'opdracht: zoek, tools (Socev); registreer, link, meet, toelaat, stand (machinekamer)' } };
  }
  // wv4524: na een terugkeer met code die NIET tot een nieuwe koppeling leidde (oude link, mislukte wissel) kan AI Report de bestaande
  // grant al hebben ingetrokken. Eén verversronde meet dat; bij invalid_grant een box-rij 'herlink' (hooguit 1× per dag).
  async function controle(aanleiding) {
    while (verversBezig) { try { await verversBezig; } catch (e) {} }   // review MOET 1: een lopende ronde kan van vóór de intrekking zijn
    toegang = null;
    const v = await toegangHaal(true);
    S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'controle', aanleiding: aanleiding, ok: v.ok === true, reden: v.reden || undefined }));
    if (v.ok !== true && v.reden === 'grant') boxRij('herlink', 'oude inloglink gebruikt; koppeling bij AI Report ingetrokken');
    return v;
  }
  // Terugkeer na Davids inlog: GET met code, state en iss (response_mode query). Een state die we nooit uitgaven: kaal 404.
  function terugRoute(req, res) {
    const kaal404 = function () { if (!res.headersSent) { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('niet gevonden'); } };
    req.resume();
    if (req.method !== 'GET') return kaal404();
    let q; try { q = new URL(req.url, 'http://x').searchParams; } catch (e) { return kaal404(); }
    const state = q.get('state') || '', code = q.get('code') || '', iss = q.get('iss') || '', fout = q.get('error') || '';
    if (!/^[0-9a-f]{64}$/.test(state) || code.length > 2000 || /[^\x21-\x7e]/.test(code) || iss.length > 200 || fout.length > 100 || (!code && !fout)) return kaal404();
    res._log = { aireport_terug: 1 };
    if (!S.rolPrimair()) return S.bankPagina(res, 503, 'Even niet beschikbaar', 'Er is niets gekoppeld. Probeer het later opnieuw met een nieuwe link van Socev.');
    if (!am.stateSoort(S.AIREPORT_DIR, state)) return kaal404();
    const t = Date.now();
    while (terugTijden.length && t - terugTijden[0] > 3600000) terugTijden.shift();
    if (terugTijden.length >= TERUG_PER_UUR) { res.writeHead(429, { 'Content-Type': 'text/plain' }); return res.end('te vaak'); }
    terugTijden.push(t);
    am.terug(deps(), state, code, iss, fout ? 'ja' : '').then(async function (u) {
      res._log.aireport = u.soort;
      S.schrijfLog(S.nu() + ' aireport ' + S.velden({ opdracht: 'terug', soort: u.soort, reden: u.reden, herhaald: u.herhaald ? 1 : undefined, fout: u.fout || undefined, verloopt_s: u.verloopt_s || undefined, nood: u.nood || undefined }));
      if (u.soort === 'dicht') return kaal404();
      if (u.soort === 'bezig') return S.bankPagina(res, 503, 'Nog even geduld', 'Socev was net bezig met AI Report. Laad deze pagina over een minuut opnieuw; de link is nog geldig.');
      if (u.soort === 'al') return S.bankPagina(res, 200, 'Al verwerkt', 'Deze inlog is al verwerkt. Je kunt dit venster sluiten.');
      if (u.soort === 'verlopen') {
        if (fout || !code) return S.bankPagina(res, 410, 'Link verlopen', 'Deze link was al gebruikt of is verlopen. Er is niets veranderd.');
        const v = await controle('verlopen');
        return S.bankPagina(res, 410, 'Link verlopen', v.ok === true ? 'Deze link was al gebruikt of is verlopen. De koppeling met AI Report werkt nog; je hoeft niets te doen.'
          : v.reden === 'grant' || v.reden === 'dood' ? 'Deze link was al gebruikt of is verlopen, en AI Report heeft daardoor de bestaande koppeling ingetrokken. Vraag Socev om een nieuwe link.'
            : 'Deze link was al gebruikt of is verlopen. Er is niets gekoppeld; vraag om een nieuwe link als Socev niet in AI Report kan zoeken.');
      }
      if (u.soort !== 'gekoppeld') {
        if (u.reden === 'scope') boxRij('scope', 'inlog geweigerd: bredere scope dan articles:read');
        if (code && !fout && u.reden !== 'iss') await controle(u.herhaald ? 'herhaald' : 'mislukt');   // AI Report kan de oude grant al hebben ingetrokken
        return S.bankPagina(res, 200, 'Niet gekoppeld', 'De koppeling werd afgebroken of lukte niet. Er is niets bewaard. Wil je het opnieuw proberen, vraag dan om een nieuwe link.');
      }
      try { mapKlaar(S.AIREPORT_DIR); schrijfAtomair(pd('gekoppeld.json'), { tijd: new Date().toISOString() }); } catch (e) {}
      toegangZet(u._access, u.verloopt_s);
      if (u.nood) boxRij('kluis', 'inlog gelukt, kluis nog niet bijgewerkt');
      S.bankPagina(res, 200, 'Gekoppeld', 'AI Report is gekoppeld; Socev kan nu alleen zoeken en lezen, niets plaatsen. Je kunt dit venster sluiten.');
      meetDraai('inlog').catch(function (e) { S.logError('aireport-meet', e); });   // meteen de toollijst meten
    }).catch(function (e) {
      S.logError('aireport-terug', e);
      if (!res.headersSent) S.bankPagina(res, 502, 'Koppelen lukte niet', 'Er ging iets mis. Er is niets gekoppeld. Vraag om een nieuwe link.');
    });
  }
  function stand() { return { toegang: !!toegang, verversBezig: !!verversBezig }; }   // alleen voor toetsen
  return { isPad, kluisLees, kluisZet, kindDraai, deps, info, boxRij, smal, terugRoute, toegangHaal, stand };
}

if (require.main === module) {
  const dir = process.env.AIREPORT_DIR || '/opt/data/aireport';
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

module.exports = { pod, kind, REDIRECT, METHODEN, RESOURCE, ISSUER, SCOPE, STATE_MS, leesToets, verzoekToets, toegelatenLees, leeslijstZet, linkMaak, stateOpen, stateSoort, stateNeem,
  ververs, terug, slotNeem, slotLos, noodLees, doodLees, clientLees, scopeOk, rpcUit, sha, AiFout };
