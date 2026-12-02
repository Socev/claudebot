'use strict';
// Toetst aireport.js (wv4465) tegen een nep-AI Report op 127.0.0.1: registratie (openbare client), inloglink met PKCE, terugkeer,
// scope-weigering, iss-toets, eenmalige state, meten, leeslijst (alleen readOnlyHint), zoeken (Socev), verzoekToets en rotatie.
// Alleen verzonnen gegevens. Draai: node --test test/aireport.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto'), { spawn } = require('child_process');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aireport-toets-'));
const SCRIPT = path.join(__dirname, '..', 'aireport.js');
const nep = { scope: 'articles:read', challenge: null, refresh: null, access: null, n: 0, calls: [], regs: 0, wissels: 0 };
function b64url(b) { return Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
// tokens in de vorm van AI Report: <gebruiker>:<grant>:<geheim> (wv4469)
function tokens() { nep.n++; nep.access = 'auth0|proefgebruiker:grant' + nep.n + ':accxxxxxxxxxxxx'; nep.refresh = 'auth0|proefgebruiker:grant' + nep.n + ':refxxxxxxxxxxxx'; return { access_token: nep.access, refresh_token: nep.refresh, token_type: 'Bearer', expires_in: 3600, scope: nep.scope }; }
const server = http.createServer(function (req, res) {
  let body = '';
  req.on('data', function (c) { body += c; });
  req.on('end', function () {
    const stuur = function (st, j, extra) { res.writeHead(st, Object.assign({ 'Content-Type': 'application/json' }, extra || {})); res.end(j == null ? '' : typeof j === 'string' ? j : JSON.stringify(j)); };
    if (req.method !== 'POST') return stuur(405, {});
    if (req.url === '/oauth/register') { nep.regs++; const j = JSON.parse(body); return stuur(201, { client_id: 'proefclient-1', token_endpoint_auth_method: j.token_endpoint_auth_method, redirect_uris: j.redirect_uris }); }
    if (req.url === '/oauth/token') {
      const f = new URLSearchParams(body);
      if (f.get('client_id') !== 'proefclient-1' || f.get('resource') !== 'https://mcp.aireport.nl/mcp' || req.headers.authorization) return stuur(400, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        nep.wissels++;
        if (!/^goedecode\d*$/.test(f.get('code') || '') || b64url(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) !== nep.challenge) return stuur(400, { error: 'invalid_grant' });
        return stuur(200, tokens());
      }
      if (f.get('grant_type') === 'refresh_token') { if (f.get('refresh_token') !== nep.refresh) return stuur(400, { error: 'invalid_grant', error_description: 'Grant not found: auth0|x:g:geheim' }); return stuur(200, tokens()); }
      return stuur(400, { error: 'unsupported_grant_type' });
    }
    if (req.url === '/mcp') {
      if (req.headers.authorization !== 'Bearer ' + nep.access) return stuur(401, {});
      const m = JSON.parse(body);
      if (m.method === 'notifications/initialized') return stuur(202, null);
      if (m.method === 'initialize') return stuur(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'nep-aireport', version: '0' } } }, { 'mcp-session-id': 'sessie-1' });
      if (m.method === 'tools/list') return stuur(200, { jsonrpc: '2.0', id: m.id, result: { tools: [
        { name: 'search_articles', description: 'Zoek artikelen', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] } },
        { name: 'publish_article', description: 'Plaats', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
        { name: 'vaag', description: 'zonder hint', inputSchema: { type: 'object', properties: {} } }] } });
      if (m.method === 'tools/call') { nep.calls.push(m.params); return stuur(200, 'event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Artikel over agents: https://www.aireport.nl/artikel/proef' }] } }) + '\n\n', { 'Content-Type': 'text/event-stream' }); }
      return stuur(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'onbekend' } });
    }
    stuur(404, {});
  });
});

let am, P, kluis = null, box = '# box\n\n## [direct] 2026-12-01 08:00 — oud\n';
const logs = [];
function smalKind(cmd, args, invoer, ms, env) {
  return new Promise(function (ok) {
    const p = spawn(cmd, args, { env: env });
    let out = '', err = '';
    p.stdout.on('data', function (c) { out += c; }); p.stderr.on('data', function (c) { err += c; });
    p.on('close', function (code) { ok({ code: code, stdout: out, stderr: err }); });
    p.stdin.end(invoer);
  });
}
async function mgmt(q) {
  if (/^select name, decrypted_secret/.test(q)) return kluis ? [{ name: 'aireport_mcp_refresh', w: kluis }] : [];
  if (/^select count\(\*\)::int as n from vault\.secrets/.test(q)) return [{ n: kluis ? 1 : 0 }];
  const m = /\$ar\$([^$]+)\$ar\$/.exec(q);
  if (m) { kluis = m[1]; return [{ n: 1 }]; }
  if (/sha256/.test(q)) return [{ h: crypto.createHash('sha256').update(kluis || '').digest('hex') }];
  throw new Error('onbekende query');
}
function pagina() { const r = { headersSent: false, status: null, writeHead: function (s) { this.status = s; this.headersSent = true; }, end: function (b) { this.body = String(b || ''); if (this._k) this._k(); } }; r.klaar = new Promise(function (k) { r._k = k; }); return r; }
async function terugRoep(url) {
  const res = pagina();
  const req = { method: 'GET', url: url, headers: {}, resume: function () {} };
  P.terugRoute(req, res);
  await res.klaar;
  return res;
}
function stateUit(url) { const q = new URL(url).searchParams; return q.get('state'); }

test.before(async function () {
  await new Promise(function (ok) { server.listen(0, '127.0.0.1', ok); });
  process.env.AIREPORT_BASIS = 'http://127.0.0.1:' + server.address().port;
  process.env.AIREPORT_PAUZE_MS = '0';
  am = require(SCRIPT);
  P = am.pod({ AIREPORT_DIR: DIR, AIREPORT_SCRIPT: SCRIPT, VAULT: '/x', VV: function () { return { lees: function () { return box; }, schrijf: function (p, t) { box = t; } }; },
    bankPagina: function (res, st, kop) { res.writeHead(st); res.end(kop); }, logError: function (w, e) { if (process.env.TOETS_LOG) console.error(w, e); }, nu: function () { return ''; },
    reqPath: function (req) { return new URL(req.url, 'http://x').pathname; }, rolPrimair: function () { return true; }, schrijfLog: function (t) { logs.push(t); }, smalKind: smalKind,
    tibberMgmt: mgmt, velden: function (o) { return JSON.stringify(o); } });
});
test.after(function () { server.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('link: alleen machinekamer; registreert één openbare client; PKCE S256, scope en resource in de link', async function () {
  assert.strictEqual((await P.smal({ opdracht: 'link' }, { mk: false })).status, 403);
  const r = await P.smal({ opdracht: 'link' }, { mk: true });
  assert.strictEqual(r.status, 200, JSON.stringify(r.j));
  const q = new URL(r.j.url).searchParams;
  assert.strictEqual(new URL(r.j.url).origin + new URL(r.j.url).pathname, 'https://mcp.aireport.nl/authorize');
  assert.strictEqual(q.get('code_challenge_method'), 'S256'); assert.strictEqual(q.get('scope'), 'articles:read');
  assert.strictEqual(q.get('resource'), 'https://mcp.aireport.nl/mcp'); assert.strictEqual(q.get('redirect_uri'), 'https://bank.socev.dev/aireport/terug');
  assert.strictEqual(q.get('client_id'), 'proefclient-1');
  await P.smal({ opdracht: 'link' }, { mk: true });
  assert.strictEqual(nep.regs, 1, 'één registratie');
  const c = JSON.parse(fs.readFileSync(path.join(DIR, 'client.json'), 'utf8'));
  assert.ok(!('client_secret' in c));
  assert.strictEqual(fs.statSync(DIR).mode & 0o777, 0o700);
  assert.ok(!JSON.stringify(fs.readFileSync(path.join(DIR, 'states.json'), 'utf8')).includes(q.get('state')), 'state alleen als sha256');
});

test('terugkeer: onbekende state, POST en vreemde vorm = 404 zonder kluis', async function () {
  assert.strictEqual((await terugRoep('/aireport/terug?code=goedecode&state=' + 'a'.repeat(64))).status, 404);
  assert.strictEqual((await terugRoep('/aireport/terug?code=goedecode')).status, 404);
  const res = pagina(); P.terugRoute({ method: 'POST', url: '/aireport/terug', headers: {}, resume: function () {} }, res); await res.klaar;
  assert.strictEqual(res.status, 404);
  assert.strictEqual(kluis, null);
});

test('terugkeer: verkeerde iss = niet gekoppeld; bredere scope = niets bewaard + box-rij', async function () {
  let l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  nep.challenge = new URL(l).searchParams.get('code_challenge');
  let r = await terugRoep('/aireport/terug?code=goedecode&iss=https%3A%2F%2Fkwaad.example&state=' + stateUit(l));
  assert.match(r.body, /Niet gekoppeld/);
  l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  nep.challenge = new URL(l).searchParams.get('code_challenge');
  nep.scope = 'articles:read articles:write';
  r = await terugRoep('/aireport/terug?code=goedecode&state=' + stateUit(l));
  nep.scope = 'articles:read';
  assert.match(r.body, /Niet gekoppeld/);
  assert.strictEqual(kluis, null, 'niets in de kluis bij bredere scope');
  assert.match(box, /aireport-scope-/);
  assert.ok(!fs.existsSync(path.join(DIR, 'refresh.nood')) || !kluis, 'geen bewaard token');
});

test('terugkeer gelukt: refresh in de kluis, gekoppeld, toollijst gemeten; state is eenmalig', async function () {
  try { fs.unlinkSync(path.join(DIR, 'refresh.nood')); } catch (e) {}
  const l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  nep.challenge = new URL(l).searchParams.get('code_challenge');
  const url = '/aireport/terug?code=goedecode&iss=https%3A%2F%2Fmcp.aireport.nl&state=' + stateUit(l);
  const r = await terugRoep(url);
  assert.match(r.body, /^Gekoppeld/);
  assert.strictEqual(kluis, nep.refresh);
  for (let i = 0; i < 50 && !fs.existsSync(path.join(DIR, 'tools.json')); i++) await new Promise(function (k) { setTimeout(k, 100); });
  const t = JSON.parse(fs.readFileSync(path.join(DIR, 'tools.json'), 'utf8'));
  assert.deepStrictEqual(t.lijst.map(function (x) { return x.naam + ':' + x.alleen_lezen; }), ['search_articles:true', 'publish_article:false', 'vaag:null']);
  assert.strictEqual(t.alleen_lezen, 1);
  assert.ok(!fs.readFileSync(path.join(DIR, 'tools.json'), 'utf8').includes('acc-proef'), 'geen token in tools.json');
  const w = nep.wissels, r2 = await terugRoep(url);
  assert.strictEqual(r2.status, 200); assert.match(r2.body, /^Al verwerkt/, 'zelfde code nog eens (herladen) = al verwerkt (wv4524)');
  assert.strictEqual(nep.wissels, w, 'geen tweede wissel van dezelfde code');
});

test('leeslijst: alleen gemeten alleen-lezen tools; zoeken alleen toegelaten tool en velden', async function () {
  assert.strictEqual((await P.smal({ opdracht: 'toelaat', namen: ['search_articles'] }, { mk: false })).status, 403);
  assert.strictEqual((await P.smal({ opdracht: 'toelaat', namen: ['publish_article'] }, { mk: true })).status, 400);
  assert.strictEqual((await P.smal({ opdracht: 'toelaat', namen: ['vaag'] }, { mk: true })).status, 400);
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: 'x' } }, { mk: false })).status, 400, 'nog niet toegelaten');
  const z = await P.smal({ opdracht: 'toelaat', namen: ['search_articles'] }, { mk: true });
  assert.deepStrictEqual(z.j.leeslijst, ['search_articles']);
  const tl = await P.smal({ opdracht: 'tools' }, { mk: false });
  assert.deepStrictEqual(tl.j.tools.map(function (x) { return x.naam; }), ['search_articles']);
  const r = await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: 'agents', limit: 5 } }, { mk: false });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.j.ok, true, JSON.stringify(r.j));
  assert.match(r.j.tekst, /https:\/\/www\.aireport\.nl\/artikel\/proef/);
  assert.ok(!JSON.stringify(r.j).includes('acc-proef'));
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'publish_article', argumenten: { title: 'x' } }, { mk: false })).status, 400);
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: 'x', extra: 1 } }, { mk: false })).status, 400);
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: { genest: 1 } } }, { mk: false })).status, 400);
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: 'x'.repeat(501) } }, { mk: false })).status, 400);
  assert.deepStrictEqual(nep.calls.map(function (c) { return c.name; }), ['search_articles']);
  assert.ok(!logs.join('\n').includes('agents'), 'de zoekvraag staat niet in het log');
  assert.strictEqual((await P.smal({ opdracht: 'zoek', tool: 'search_articles', argumenten: { query: 'x' } }, { pas: { sessie: 'x' } })).status, 403);
});

test('verzoekToets: alleen POST op de drie paden, geen query, tools/call alleen toegelaten', function () {
  const B = process.env.AIREPORT_BASIS, tg = { search_articles: { velden: ['query'] } };
  const call = function (name, args) { return { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: name, arguments: args } }; };
  assert.ok(am.verzoekToets('POST', B + '/mcp', call('search_articles', { query: 'x' }), tg));
  assert.throws(function () { am.verzoekToets('POST', B + '/mcp', call('publish_article', {}), tg); });
  assert.throws(function () { am.verzoekToets('POST', B + '/mcp', call('search_articles', { query: 'x' }), {}); });
  assert.throws(function () { am.verzoekToets('GET', B + '/mcp', { jsonrpc: '2.0', method: 'tools/list' }); });
  assert.throws(function () { am.verzoekToets('POST', B + '/mcp?x=1', { jsonrpc: '2.0', method: 'tools/list' }); });
  assert.throws(function () { am.verzoekToets('POST', B + '/oauth/revoke', null); });
  assert.throws(function () { am.verzoekToets('POST', 'https://kwaad.example/mcp', { jsonrpc: '2.0', method: 'tools/list' }); });
  assert.throws(function () { am.verzoekToets('POST', B + '/mcp', { jsonrpc: '2.0', method: 'resources/read' }); });
  assert.throws(function () { am.verzoekToets('POST', B + '/oauth/token', { jsonrpc: '2.0', method: 'tools/list' }); });
  assert.strictEqual(am.scopeOk('articles:read'), true); assert.strictEqual(am.scopeOk(undefined), true);
  assert.strictEqual(am.scopeOk('articles:read admin'), false); assert.strictEqual(am.scopeOk(''), false);
});

test('verversen: rotatie in de kluis; invalid_grant met nieuwer token in de kluis = niet dood (review MOET 1)', async function () {
  const deps = P.deps();
  const oud = kluis;
  const v = await am.ververs(deps);
  assert.strictEqual(v.ok, true); assert.strictEqual(v.geroteerd, true);
  assert.notStrictEqual(kluis, oud); assert.strictEqual(kluis, nep.refresh);
  assert.ok(!fs.existsSync(path.join(DIR, 'refresh.nood')));
  // een andere ronde roteerde intussen: de server kent alleen het nieuwste token, de kluis ook
  const echt = nep.refresh;
  const deps2 = Object.assign({}, deps, { kluisLees: (function () { let n = 0; return async function () { n++; return n === 1 ? oud + '' : echt; }; })() });
  const v2 = await am.ververs(deps2);
  assert.strictEqual(v2.ok, false); assert.strictEqual(v2.reden, 'grant');
  assert.strictEqual(am.doodLees(DIR), null, 'niet dood: de kluis heeft al een ander token');
  // echt dood: kluis heeft nog steeds het afgewezen token
  kluis = 'ref-ingetrokken-xxxxxxxxxxxx';
  const v3 = await am.ververs(deps);
  assert.strictEqual(v3.reden, 'grant'); assert.ok(am.doodLees(DIR));
  assert.ok(/invalid_grant \(Grant not found/.test(v3.fout), 'AI Reports omschrijving in de fout (wv4484): ' + v3.fout);
  assert.ok(!/[:|]/.test(v3.fout.slice(v3.fout.indexOf('('))), 'geen tokenvorm in de omschrijving');
  const v4 = await am.ververs(deps);
  assert.strictEqual(v4.reden, 'dood');
});

// ── wv4524: hergebruikte inloglink ────────────────────────────────────────────────────────────────────────────────────
// Nep-AI Report gedraagt zich als workers-oauth-provider: een nieuwe toestemming trekt de vorige grant in (oude refresh = invalid_grant).
function intrekken() { nep.n++; nep.refresh = 'auth0|proefgebruiker:grant' + nep.n + ':refxxxxxxxxxxxx'; nep.access = 'auth0|proefgebruiker:grant' + nep.n + ':accxxxxxxxxxxxx'; }
function statesZet(f) { const p = path.join(DIR, 'states.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); f(s); fs.writeFileSync(p, JSON.stringify(s)); }
function sha(t) { return crypto.createHash('sha256').update(t).digest('hex'); }

test('hergebruikte link (A): gebruikte state + nieuwe code = alsnog ingewisseld, kluis bijgewerkt, herhaald=1', async function () {
  const l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  nep.challenge = new URL(l).searchParams.get('code_challenge');
  const st = stateUit(l);
  assert.match((await terugRoep('/aireport/terug?code=goedecode&iss=https%3A%2F%2Fmcp.aireport.nl&state=' + st)).body, /^Gekoppeld/);
  const eerste = kluis;
  assert.strictEqual(am.doodLees(DIR), null);
  // een dag later opent David dezelfde oude knop en geeft opnieuw toestemming: AI Report trekt de grant in en geeft een nieuwe code
  statesZet(function (s) { s[sha(st)].sinds = new Date(Date.now() - 24 * 3600 * 1000).toISOString(); });
  intrekken();
  const w = nep.wissels, n = logs.length;
  const r = await terugRoep('/aireport/terug?code=goedecode2&iss=https%3A%2F%2Fmcp.aireport.nl&state=' + st);
  assert.strictEqual(r.status, 200); assert.match(r.body, /^Gekoppeld/);
  assert.strictEqual(nep.wissels, w + 1, 'de nieuwe code is ingewisseld');
  assert.notStrictEqual(kluis, eerste); assert.strictEqual(kluis, nep.refresh, 'kluis heeft het nieuwe token');
  assert.ok(logs.slice(n).some(function (x) { return /"opdracht":"terug"/.test(x) && /"soort":"gekoppeld"/.test(x) && /"herhaald":1/.test(x); }), 'log herhaald=1');
  assert.ok(!logs.join('\n').includes('goedecode2'), 'geen code in het log');
  const w2 = nep.wissels;
  assert.match((await terugRoep('/aireport/terug?code=goedecode&iss=https%3A%2F%2Fmcp.aireport.nl&state=' + st)).body, /^Al verwerkt/, 'oude code A na B herladen (review ZOU 1)');
  assert.strictEqual(nep.wissels, w2);
  const v = await am.ververs(P.deps());
  assert.strictEqual(v.ok, true, 'koppeling leeft: ' + JSON.stringify(v));
});

test('verlopen link (B): bekende state > 72 u met code = geen wissel, meten, ingetrokken → 410 + box-rij herlink en dood', async function () {
  const l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  const st = stateUit(l);
  statesZet(function (s) { s[sha(st)].sinds = new Date(Date.now() - am.STATE_MS - 3600 * 1000).toISOString(); });
  // koppeling leeft nog (David brak af na de toestemming? nee: code zonder intrekking) → 'werkt nog', geen box-rij
  const w = nep.wissels, boxVoor = box;
  let r = await terugRoep('/aireport/terug?code=goedecode&state=' + st);
  assert.strictEqual(r.status, 410); assert.match(r.body, /^Link verlopen/);
  assert.strictEqual(nep.wissels, w, 'geen wissel op een verlopen state');
  assert.strictEqual(box, boxVoor, 'koppeling leeft: geen box-rij');
  assert.strictEqual(am.doodLees(DIR), null);
  // nu wél ingetrokken door de nieuwe toestemming
  intrekken();
  const n = logs.length;
  r = await terugRoep('/aireport/terug?code=goedecode3&state=' + st);
  assert.strictEqual(r.status, 410);
  assert.strictEqual(nep.wissels, w, 'nog steeds geen wissel');
  assert.match(box, /aireport-herlink-/, 'box-rij herlink');
  assert.ok(!/aireport-grant-/.test(box), 'geen dubbele grant-rij');
  assert.ok(am.doodLees(DIR), 'dood.json gezet door de meting');
  assert.ok(logs.slice(n).some(function (x) { return /"opdracht":"controle"/.test(x) && /"aanleiding":"verlopen"/.test(x) && /"reden":"grant"/.test(x); }));
  // de verifier staat na 72 u niet meer op schijf (opruimen bij de volgende schrijfactie)
  await P.smal({ opdracht: 'link' }, { mk: true });
  const s = JSON.parse(fs.readFileSync(path.join(DIR, 'states.json'), 'utf8'))[sha(st)];
  assert.ok(s && !('verifier' in s), 'verifier weg na STATE_MS, rij nog herkenbaar');
});

test('onbekende of opgeruimde state: kaal 404, geen meting, geen dood', async function () {
  const l = (await P.smal({ opdracht: 'link' }, { mk: true })).j.url;
  const st = stateUit(l);
  statesZet(function (s) { s[sha(st)].sinds = new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(); });
  await P.smal({ opdracht: 'link' }, { mk: true });   // ruimt rijen > 30 dagen op
  try { fs.unlinkSync(path.join(DIR, 'dood.json')); } catch (e) {}
  const n = logs.length;
  assert.strictEqual((await terugRoep('/aireport/terug?code=goedecode&state=' + st)).status, 404);
  assert.strictEqual((await terugRoep('/aireport/terug?code=goedecode&state=' + 'b'.repeat(64))).status, 404);
  assert.ok(!logs.slice(n).some(function (x) { return /aireport/.test(x); }), 'geen terug- of controle-log');
  assert.strictEqual(am.doodLees(DIR), null);
});
