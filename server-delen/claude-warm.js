'use strict';
// server-delen/claude-warm.js — wv5248 (27-12-2026): één warm claude-proces voor een heel gesprek. Nieuw deel (geen knipsel); patroon: LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HARVESTER_BIN, HARVESTER_ENV, account2Token, crypto, fs, kiesAccount, logError, metOomEerst, path, spawn } = S;
// WAAROM. David over de auto (27-12-2026): "we zoeken naar een intelligente sparringspartner". Een gewone beurt start telkens een programma en leest een grote
// sessie; dat kost seconden vóór het eerste woord. HOE. Het programma blijft staan zolang het gesprek duurt: elke zin van David gaat als bericht het lopende
// gesprek in en het antwoord stroomt woord voor woord terug. Geen gereedschap, geen MCP, geen instellingen, geen sessiebestand (zelfde grenzen als harvesterClaude):
// het kan alleen praten. Het abonnement betaalt; account zoals harvesterClaude bij een vraag van David zelf.
// PROEFROUTE. POST /praat-proef (body-secret zoals /bank-ronde, alleen vanaf de pod zelf): dezelfde functie voor de proefbank, want een kale shell heeft geen
// inlog en een sleutel lenen uit een ander proces mag niet. Doet niets anders dan praten met het model.
const WARM_STIL_MS = 25 * 60000, WARM_BEURT_MS = 45000, PROEF_MAX = 14, MODEL_RE = /^claude-(?:opus|sonnet|haiku|fable)-[0-9a-z.-]{1,30}$/;
const claudeWarmTel = { open: 0, gestart: 0, beurten: 0, fout: 0 };

/* o: { model, effort, wissel() } → { zeg(tekst, opTekst(heel tot nu toe)) → Promise<{ ok, tekst, ms: { eerste, heel }, verbruik }>, breekAf(), stop(), dicht } */
async function claudeWarm(systeem, o) {
  let account = kiesAccount({ account: 2 }), tok = '';
  if (account === 2) { try { tok = await account2Token(); } catch (e) { tok = ''; } }
  if (!tok) { account = 1; tok = process.env.CLAUDE_CODE_OAUTH_TOKEN || ''; }
  const env = { DISABLE_AUTOUPDATER: '1' }; HARVESTER_ENV.forEach(function (k) { if (process.env[k] != null) env[k] = process.env[k]; }); if (tok) env.CLAUDE_CODE_OAUTH_TOKEN = tok;
  const map = fs.mkdtempSync(path.join(require('os').tmpdir(), 'claude-warm-'));
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--restricted', '--strict-mcp-config', '--tools', '', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    '--no-session-persistence', '--model', o.model, '--effort', ['low', 'medium', 'high'].includes(o.effort) ? o.effort : 'low', '--system-prompt', systeem];
  let k; try { k = metOomEerst(function () { return spawn(HARVESTER_BIN, args, { cwd: map, env: env, stdio: ['pipe', 'pipe', 'pipe'] }); }); } catch (e) { fs.rmSync(map, { recursive: true, force: true }); throw new Error('claude start niet'); }
  claudeWarmTel.open++; claudeWarmTel.gestart++;
  let dicht = false, rest = '', err = '', nu = null, stilT = null; const rij = [];
  const h = { get dicht() { return dicht; }, account: account };
  const af = function (r) { const b = nu; if (!b) return; nu = null; clearTimeout(b.tm); claudeWarmTel.beurten++; if (!r.ok) claudeWarmTel.fout++; b.ok(r); volgende(); };
  const rust = function () { clearTimeout(stilT); stilT = setTimeout(function () { h.stop(); }, WARM_STIL_MS); if (stilT.unref) stilT.unref(); };
  function volgende() { if (nu || dicht || !rij.length) return; nu = rij.shift(); rust(); nu.t = Date.now(); nu.x = '';
    nu.tm = setTimeout(function () { logError('claude-warm', new Error('beurt duurde te lang')); h.stop(); }, nu.max);
    k.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: nu.tekst } }) + '\n'); }
  function regel(l) { let j; try { j = JSON.parse(l); } catch (e) { return; }
    if (!nu) return;
    if (j.type === 'stream_event') { const d = j.event && j.event.delta; if (d && typeof d.text === 'string') { if (!nu.eerste) nu.eerste = Date.now() - nu.t; nu.x += d.text; if (nu.op && !nu.weg) { try { nu.op(nu.x); } catch (e) { logError('claude-warm-op', e); } } } return; }
    if (j.type !== 'result') return; const u = j.usage || {};
    af({ ok: !j.is_error && !nu.weg, afgebroken: !!nu.weg, tekst: nu.x || (typeof j.result === 'string' && !j.is_error ? j.result : ''), fout: j.is_error ? String(j.result || j.subtype || 'fout').slice(0, 160) : undefined, ms: { eerste: nu.eerste || null, heel: Date.now() - nu.t },
      verbruik: { account: account, in: u.input_tokens || 0, uit: u.output_tokens || 0, cache_lees: u.cache_read_input_tokens || 0, cache_schrijf: u.cache_creation_input_tokens || 0, kosten_tot: typeof j.total_cost_usd === 'number' ? j.total_cost_usd : null } }); }
  k.stdout.setEncoding('utf8'); k.stderr.setEncoding('utf8');
  k.stdout.on('data', function (c) { const l = (rest + c).split('\n'); rest = l.pop().slice(-2e6); l.forEach(regel); });
  k.stderr.on('data', function (c) { if (err.length < 4000) err += c; }); k.stdin.on('error', function () {}); k.on('error', function () {});
  k.on('close', function (code) { clearTimeout(stilT); if (!dicht) { dicht = true; if (nu || code) logError('claude-warm', new Error('stopte met ' + code + (err ? ' (' + err.length + ' tekens foutuitvoer)' : ''))); } claudeWarmTel.open--; fs.rm(map, { recursive: true, force: true }, function () {}); const r = { ok: false, tekst: '', fout: 'het proces is weg', ms: { eerste: null, heel: null } }; const b = nu; nu = null; if (b) { clearTimeout(b.tm); r.tekst = b.x; b.ok(r); } rij.splice(0).forEach(function (x) { x.ok(Object.assign({}, r, { tekst: '' })); }); });
  h.zeg = function (tekst, op, max) { if (dicht) return Promise.resolve({ ok: false, tekst: '', fout: 'het proces is weg', ms: {} }); return new Promise(function (ok) { rij.push({ tekst: String(tekst), op: op, ok: ok, max: Math.min(max || WARM_BEURT_MS, 180000) }); volgende(); }); };
  // Hij praat erdoorheen: dit antwoord hoeft niet af. Het gesprek zelf blijft staan (het programma kent deze onderbreking).
  h.breekAf = function () { if (!nu || nu.weg || dicht) return false; nu.weg = true; k.stdin.write(JSON.stringify({ type: 'control_request', request_id: crypto.randomBytes(6).toString('hex'), request: { subtype: 'interrupt' } }) + '\n'); return true; };
  h.stop = function () { if (dicht) return; dicht = true; clearTimeout(stilT); try { k.stdin.end(); } catch (e) {} const t = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} }, 1500); k.on('close', function () { clearTimeout(t); }); if (nu) { try { k.kill('SIGTERM'); } catch (e) {} } };
  rust(); return h;
}

// ── de proefroute ──
const proef = new Map();   // id → warm proces
function praatProef(d, req, res) {
  const antwoord = function (code, j) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (!/^(?:::ffff:)?127\.0\.0\.1$|^::1$/.test(String(req.socket && req.socket.remoteAddress || '')) || req.headers['cf-ray'] || req.headers['x-forwarded-for']) return antwoord(403, { ok: false, fout: 'alleen op de pod zelf' });
  if (d.doe === 'open') {
    proef.forEach(function (x, id) { if (x && x.dicht) proef.delete(id); });
    if (proef.size >= PROEF_MAX) return antwoord(429, { ok: false, fout: 'te veel proeven open' });
    if (!MODEL_RE.test(String(d.model || '')) || typeof d.systeem !== 'string' || !d.systeem || d.systeem.length > 200000) return antwoord(400, { ok: false, fout: 'model of systeem' });
    const id = crypto.randomBytes(8).toString('hex'); proef.set(id, null);
    return claudeWarm(d.systeem, { model: d.model, effort: d.effort }).then(function (h) { proef.set(id, h); antwoord(200, { ok: true, id: id, account: h.account }); }, function (e) { proef.delete(id); logError('praat-proef', e); antwoord(500, { ok: false, fout: 'start niet' }); });
  }
  const h = proef.get(String(d.id || '')); if (!h) return antwoord(404, { ok: false, fout: 'onbekend' });
  if (d.doe === 'weg') { h.stop(); proef.delete(d.id); return antwoord(200, { ok: true }); }
  if (d.doe === 'breek') return antwoord(200, { ok: h.breekAf() });
  if (d.doe !== 'zeg' || typeof d.tekst !== 'string' || d.tekst.length > 100000) return antwoord(400, { ok: false, fout: 'doe' });
  let n = 0; res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  h.zeg(d.tekst, function (x) { res.write(JSON.stringify({ d: x.slice(n) }) + '\n'); n = x.length; }).then(function (r) { res.end(JSON.stringify({ klaar: r }) + '\n'); if (h.dicht) proef.delete(d.id); });
}
function claudeWarmInfo() { return { open: claudeWarmTel.open, gestart: claudeWarmTel.gestart, beurten: claudeWarmTel.beurten, fout: claudeWarmTel.fout, proef: proef.size }; }
  return { claudeWarm, claudeWarmInfo, praatProef };
};
