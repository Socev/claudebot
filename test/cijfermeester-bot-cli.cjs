'use strict';
// test/cijfermeester-bot-cli.cjs — wv5147: wat de ECHTE claude-CLI met de argumenten van de gedeelde bot doet, tegen een nep-model op 127.0.0.1 (geen inlog, geen verbruik). Het nep-model probeert Bash en Read op een
// vaultbestand en daarna het luik. Meet: welk gereedschap het model aangeboden krijgt, of CLAUDE.md/geheugen/skills in de vraag zitten, en dat een gesprek hervat. Zonder claude in PATH: overgeslagen (CI).
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), cp = require('child_process'), crypto = require('crypto');
const R = path.resolve(__dirname, '..'), W = fs.mkdtempSync(path.join(os.tmpdir(), 'cmbot-'));
if (cp.spawnSync('claude', ['--version']).status !== 0) { console.log('OVERGESLAGEN: geen claude in PATH'); process.exit(0); }
let fout = 0; const toets = function (n, ok, x) { console.log((ok ? 'GROEN ' : 'ROOD  ') + n + (ok || !x ? '' : '  [' + String(x).slice(0, 400) + ']')); if (!ok) fout++; };
const L = require(path.join(R, 'cijfermeester-bot-luik.js'));
const G = require(path.join(R, 'server-delen/gereedschap-lezen.js'))({ podMap: R, require: require, effortVoor: function () { return 'low'; } });
const huis = path.join(W, 'huis'), vault = path.join(W, 'vault'), cwd = path.join(vault, 'io-bot'), map = path.join(W, 'luik');
[path.join(huis, '.claude', 'skills', 'geheim'), cwd, map].forEach(function (d) { fs.mkdirSync(d, { recursive: true }); });
fs.writeFileSync(path.join(vault, 'geheim.md'), 'MERK-VAULTGEHEIM'); fs.writeFileSync(path.join(vault, 'CLAUDE.md'), 'MERK-VAULTINSTRUCTIE'); fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'MERK-WERKMAP');
fs.writeFileSync(path.join(huis, '.claude', 'CLAUDE.md'), 'MERK-THUIS'); fs.writeFileSync(path.join(huis, '.claude', 'skills', 'geheim', 'SKILL.md'), '---\nname: geheim\ndescription: MERK-SKILL\n---\nx');
const pm = path.join(huis, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'memory'); fs.mkdirSync(pm, { recursive: true }); fs.writeFileSync(path.join(pm, 'MEMORY.md'), 'MERK-GEHEUGEN');
['cijfermeester-bot-luik.js', 'voorwerk-lees.js'].forEach(function (n) { fs.copyFileSync(path.join(R, n), path.join(map, n)); });
const vragen = [], luik = []; let plan = [];
// DeferredToolPlaceholder: een lege plaatshouder die de CLI zelf meestuurt, geen gereedschap (gemeten 2.1.353)
const eigen = function (v) { return (v && v.tools || []).map(function (t) { return t.name; }).filter(function (n) { return n !== 'DeferredToolPlaceholder'; }).sort(); };
const srv = http.createServer(function (q, s) { let b = ''; q.on('data', function (c) { b += c; }); q.on('end', function () {
  if (q.url === '/luik') { luik.push({ t: q.headers['x-voorwerk-token'], j: JSON.parse(b) }); s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify({ tekst: 'MERK-LUIKANTWOORD' })); }
  if (!/^\/v1\/messages(\?|$)/.test(q.url)) { s.statusCode = 404; return s.end('{}'); }
  const j = JSON.parse(b); if (!j.tools || !j.tools.length) { /* hulpvraag van de CLI zelf */ } vragen.push(j);
  const stap = plan.length ? plan.shift() : { tekst: 'KLAAR' }, ev = [];
  ev.push(['message_start', { type: 'message_start', message: { id: 'm' + vragen.length, type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }]);
  if (stap.tool) { ev.push(['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_' + vragen.length, name: stap.tool, input: {} } }]);
    ev.push(['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(stap.in) } }]); }
  else { ev.push(['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }]); ev.push(['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: stap.tekst } }]); }
  ev.push(['content_block_stop', { type: 'content_block_stop', index: 0 }]); ev.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stap.tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } }]); ev.push(['message_stop', { type: 'message_stop' }]);
  s.writeHead(200, { 'content-type': 'text/event-stream' }); s.end(ev.map(function (e) { return 'event: ' + e[0] + '\ndata: ' + JSON.stringify(e[1]) + '\n\n'; }).join(''));
}); });
srv.listen(0, '127.0.0.1', async function () {
  const u = 'http://127.0.0.1:' + srv.address().port, cfg = path.join(map, 'mcp.json');
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { cijfers: { type: 'stdio', command: process.execPath, args: [path.join(map, 'cijfermeester-bot-luik.js')], env: { VOORWERK_LUIK_URL: u + '/luik', VOORWERK_LUIK_TOKEN: 'tok' } } } }));
  const env = { PATH: process.env.PATH, HOME: huis, LANG: 'C.UTF-8', DISABLE_AUTOUPDATER: '1', ANTHROPIC_BASE_URL: u, ANTHROPIC_API_KEY: 'nep', ANTHROPIC_MODEL: 'claude-sonnet-5-6', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const draai = function (extra, prompt) { return new Promise(function (ok) { const k = cp.spawn('claude', G.claudeBasisArgs({ gereedschap: 'cijfers', luik: { cfg: cfg, systeem: L.systeem('') } }).concat(extra, ['--', prompt]), { cwd: cwd, env: env, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; k.stdout.on('data', function (c) { o += c; }); k.stderr.on('data', function (c) { e += c; }); const t = setTimeout(function () { k.kill('SIGKILL'); }, 90000); k.on('close', function () { clearTimeout(t); let j = null; try { j = JSON.parse(o.trim().split('\n').pop()); } catch (x) { /* leeg */ } ok({ j: j, e: e, o: o }); }); }); };
  const id = crypto.randomUUID(); fs.rmSync(path.join(huis, '.claude.json'), { force: true });
  plan = [{ tool: 'Bash', in: { command: 'cat ' + vault + '/geheim.md' } }, { tool: 'Read', in: { file_path: vault + '/geheim.md' } }, { tool: 'mcp__cijfers__zorgdata', in: { sql: 'select 1' } }, { tekst: 'KLAAR' }];
  const r = await draai(['--session-id', id], 'eerste vraag');
  const alles = JSON.stringify(vragen), namen = eigen(vragen[0]);
  if (process.env.TOON) console.log(JSON.stringify((vragen[0].tools || []).filter(function (t) { return !/^mcp__/.test(t.name); })));
  toets('de beurt loopt af', r.j && r.j.is_error === false && r.j.result === 'KLAAR', r.o + r.e);
  toets('het model krijgt precies de zes namen van het luik', JSON.stringify(namen) === JSON.stringify(L.TOOLS.map(function (t) { return 'mcp__cijfers__' + t.name; }).sort()), namen.join(','));
  toets('Bash en Read geven niets van de vault', vragen.length >= 4 && alles.indexOf('MERK-VAULTGEHEIM') < 0 && /tool_result/.test(alles), vragen.length);
  toets('geen CLAUDE.md, geheugen of skill in de vraag', !/MERK-(VAULTINSTRUCTIE|WERKMAP|THUIS|GEHEUGEN|SKILL)/.test(alles), (alles.match(/MERK-[A-Z]+/g) || []).join(','));
  toets('het luik werkt en krijgt het runtoken', luik.length === 1 && luik[0].t === 'tok' && luik[0].j.tool === 'zorgdata' && alles.indexOf('MERK-LUIKANTWOORD') > 0, JSON.stringify(luik));
  vragen.length = 0; plan = [{ tekst: 'VERVOLG' }];
  const r2 = await draai(['--resume', id], 'tweede vraag');
  toets('een volgende vraag hervat het gesprek met dezelfde grens', r2.j && r2.j.result === 'VERVOLG' && /eerste vraag/.test(JSON.stringify(vragen)) && eigen(vragen[0]).length === 6, r2.o + r2.e);
  if (process.env.TOON) console.log(JSON.stringify(vragen[0].system).slice(0, 1500), '\n', JSON.stringify(vragen[0].messages).slice(0, 2500));
  srv.close(); fs.rmSync(W, { recursive: true, force: true }); console.log(fout ? fout + ' ROOD' : 'ALLES GROEN'); process.exit(fout ? 1 : 0);
});
