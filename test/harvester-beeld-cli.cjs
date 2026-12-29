'use strict';
// test/harvester-beeld-cli.cjs — wv5321: geeft harvesterClaude (server.js) een foto echt door? De functie zelf, met de ECHTE claude-CLI tegen een nep-model op 127.0.0.1
// (geen inlog, geen verbruik). Meet: de foto komt heel en vóór de tekst aan, geen gereedschap, de opdracht staat in het systeem, en het antwoord komt terug als data;
// een gewone vraag zonder foto blijft werken. Zonder claude in PATH: overgeslagen (in CI).
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), cp = require('child_process'), crypto = require('crypto');
if (cp.spawnSync('claude', ['--version']).status !== 0) { console.log('OVERGESLAGEN: geen claude in PATH'); process.exit(0); }
let fout = 0; const toets = (n, ok, x) => { console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (ok ? '' : '  [' + JSON.stringify(x === undefined ? null : x).slice(0, 500) + ']')); if (!ok) fout++; };
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), a = src.indexOf('async function harvesterClaude('), b = src.indexOf('\n}\n', a) + 3;
const huis = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-')), vragen = [];
const srv = http.createServer((q, s) => { let t = ''; q.on('data', (c) => { t += c; }); q.on('end', () => {
  if (!/^\/v1\/messages(\?|$)/.test(q.url)) { s.statusCode = 404; return s.end('{}'); }
  const j = JSON.parse(t); vragen.push(j);
  const ev = [['message_start', { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hier: {"stukken":[{"soort":"eten"}]}' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }], ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }], ['message_stop', { type: 'message_stop' }]];
  s.writeHead(200, { 'content-type': 'text/event-stream' }); s.end(ev.map((e) => 'event: ' + e[0] + '\ndata: ' + JSON.stringify(e[1]) + '\n\n').join(''));
}); });
srv.listen(0, '127.0.0.1', async () => {
  const env = { HOME: huis, PATH: process.env.PATH, LANG: 'C.UTF-8', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + srv.address().port, ANTHROPIC_API_KEY: 'nep' };
  const fn = new Function('fs', 'path', 'spawn', 'process', 'require', 'metOomEerst', 'kiesAccount', 'account2Token', 'account1Vangnet', 'HARVESTER_ENV', 'HARVESTER_BIN', 'HARVESTER_MODEL', src.slice(a, b) + 'return harvesterClaude;')(fs, path, cp.spawn, { env, pid: process.pid }, require, (f) => f(), () => 1, async () => '', async () => ({ mag: true }), Object.keys(env), 'claude', 'claude-sonnet-5-6');
  const beeld = path.join(huis, 'f.jpg'); cp.execFileSync('python3', ['-I', '-c', 'import sys,os\nfrom PIL import Image\nImage.frombytes("RGB",(900,700),os.urandom(900*700*3)).save(sys.argv[1],quality=60)', beeld]);
  const data = fs.readFileSync(beeld).toString('base64'), r = await fn('MERK-SYSTEEM ' + 'x'.repeat(76000), 'MERK-VRAAG één "bord"', null, { beelden: [{ mime: 'image/jpeg', data }, { mime: 'image/jpeg', data }], effort: 'medium', timeoutMs: 90000, davidVraag: true });
  const v = vragen.find((x) => JSON.stringify(x).includes('MERK-VRAAG')) || {}, inh = ((v.messages || []).filter((m) => m.role === 'user').pop() || {}).content || [], f = Array.isArray(inh) ? inh.filter((c) => c.type === 'image') : [];
  toets('het antwoord komt terug als data', r.ok === true && r.data.stukken[0].soort === 'eten', r);
  toets('beide foto\'s komen aan, vóór de tekst', f.length === 2 && inh.findIndex((c) => c.type === 'image') < inh.findIndex((c) => c.type === 'text' && /MERK-VRAAG/.test(c.text)), inh.map && inh.map((c) => c.type));
  toets('de foto is onveranderd', f.length && f.every((x) => crypto.createHash('sha1').update(x.source.data).digest('hex') === crypto.createHash('sha1').update(data).digest('hex')), f.map((x) => x.source.data.length + '/' + data.length));
  toets('de hele opdracht staat in het systeem', /MERK-SYSTEEM x{76000}/.test(JSON.stringify(v.system)));
  toets('geen gereedschap', (v.tools || []).filter((t) => t.name !== 'DeferredToolPlaceholder').length === 0, (v.tools || []).map((t) => t.name));
  vragen.length = 0; const r2 = await fn('S', 'gewone vraag', null, { timeoutMs: 60000 }); toets('zonder foto blijft alles zoals het was', r2.ok === true && /gewone vraag/.test(JSON.stringify(vragen)), r2);
  srv.close(); fs.rmSync(huis, { recursive: true, force: true }); console.log(fout ? fout + ' ROOD' : 'ALLES GROEN'); process.exit(fout ? 1 : 0);
});
