'use strict';
// wv5248: server-delen/claude-warm.js (één warm claude-proces per gesprek) en de proefroute, met een nagespeeld programma. Gebruik: node test/claude-warm.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const map = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-')), nep = path.join(map, 'claude');
fs.writeFileSync(nep, `#!${process.execPath}
const a = process.argv.slice(2); let n = 0, b = '', stop = null; const uit = (x) => process.stdout.write(JSON.stringify(x) + '\\n');
const eis = ['--restricted', '--strict-mcp-config', '--no-session-persistence']; if (!eis.every((x) => a.includes(x)) || a[a.indexOf('--tools') + 1] !== '') process.exit(9);
process.stdin.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\\n')) >= 0) { const j = JSON.parse(b.slice(0, i)); b = b.slice(i + 1);
  if (j.type === 'control_request') { if (stop) { clearInterval(stop); stop = null; uit({ type: 'result', is_error: true, subtype: 'error_during_execution' }); } continue; }
  const q = j.message.content; n++; if (q === 'sterf') process.exit(3); if (q === 'fout') { uit({ type: 'result', is_error: true, result: 'mis' }); continue; }
  const w = ('Beurt ' + n + ' over ' + q + '.' + (q === 'lang' ? ' en verder'.repeat(400) : '')).split(' '); let k = 0;
  stop = setInterval(() => { if (k < w.length) return uit({ type: 'stream_event', event: { delta: { text: (k ? ' ' : '') + w[k++] } } }); clearInterval(stop); stop = null; uit({ type: 'result', is_error: false, result: w.join(' '), usage: { output_tokens: 5 }, total_cost_usd: 0.01 }); }, 3); } });
process.stdin.on('end', () => process.exit(0));`, { mode: 0o755 });
const fouten = []; const S = { HARVESTER_BIN: nep, HARVESTER_ENV: ['PATH'], account2Token: async () => 'nep', crypto: require('crypto'), fs, kiesAccount: () => 2, logError: (w, e) => fouten.push(w + ' ' + e.message), metOomEerst: (f) => f(), path, spawn: require('child_process').spawn, require, podMap: path.join(__dirname, '..') };
const D = require('../server-delen/claude-warm.js')(S), O = { model: 'claude-opus-5-6', effort: 'low' }, wacht = (ms) => new Promise((r) => setTimeout(r, ms));
test('hetzelfde proces onthoudt het gesprek en stroomt', async () => {
  const h = await D.claudeWarm('sys', O); let stukken = 0;
  const a = await h.zeg('de offerte', () => { stukken++; }); assert.equal(a.tekst, 'Beurt 1 over de offerte.'); assert.ok(a.ok && stukken > 2 && a.ms.eerste <= a.ms.heel);
  const [b, c] = await Promise.all([h.zeg('x'), h.zeg('y')]); assert.equal(b.tekst, 'Beurt 2 over x.'); assert.equal(c.tekst, 'Beurt 3 over y.');
  h.stop(); await wacht(200); assert.ok(h.dicht); assert.equal(D.claudeWarmInfo().open, 0); assert.equal((await h.zeg('z')).ok, false);
});
test('onderbreken: het antwoord stopt, het gesprek leeft door', async () => {
  const h = await D.claudeWarm('sys', O); let na = 0, af = false; const p = h.zeg('lang', () => { if (af) na++; }); await wacht(150); assert.equal(h.breekAf(), true); af = true;
  const r = await p; assert.equal(r.ok, false); assert.ok(r.afgebroken && na === 0 && r.tekst.length > 5); assert.equal((await h.zeg('kort')).tekst, 'Beurt 2 over kort.'); assert.equal(h.breekAf(), false); h.stop();
});
test('een fout of een dood proces geeft ok:false, nooit een hanger', async () => {
  const h = await D.claudeWarm('sys', O); assert.equal((await h.zeg('fout')).ok, false); const [a, b] = await Promise.all([h.zeg('sterf'), h.zeg('erna')]); assert.equal(a.ok, false); assert.equal(b.ok, false); assert.ok(h.dicht && fouten.some((x) => /stopte met 3/.test(x)));
});
test('proefroute: alleen van de pod zelf, alleen Claude-modellen, praten en sluiten', async () => {
  const vraag = (d, adres, kop) => new Promise((ok) => { let uit = '', code = 0; const r = D.praatProef(d, { socket: { remoteAddress: adres || '127.0.0.1' }, headers: kop || {} }, { writeHead: (c) => { code = c; }, write: (x) => { uit += x; }, end: (x) => { ok({ code, uit: uit + (x || '') }); } }); if (r && r.catch) r.catch(ok); });
  assert.equal((await vraag({ doe: 'open', model: O.model, systeem: 's' }, '10.0.0.9')).code, 403); assert.equal((await vraag({ doe: 'open', model: O.model, systeem: 's' }, null, { 'cf-ray': 'x' })).code, 403);
  assert.equal((await vraag({ doe: 'open', model: '--help', systeem: 's' })).code, 400); assert.equal((await vraag({ doe: 'zeg', id: 'x', tekst: 'a' })).code, 404);
  const o = JSON.parse((await vraag({ doe: 'open', model: O.model, systeem: 's' })).uit); const r = await vraag({ doe: 'zeg', id: o.id, tekst: 'hoi' }), l = r.uit.trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(l.slice(0, -1).map((x) => x.d).join(''), 'Beurt 1 over hoi.'); assert.ok(l.at(-1).klaar.ok); assert.equal((await vraag({ doe: 'weg', id: o.id })).code, 200); assert.equal((await vraag({ doe: 'zeg', id: o.id, tekst: 'a' })).code, 404);
});
test.after(() => fs.rmSync(map, { recursive: true, force: true }));
