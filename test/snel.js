#!/usr/bin/env node
// Snelle kern (wv4722, systeemreview 8-12 punt C1, voorstel 10): een toetsronde van hooguit vijf minuten die een uitrol
// echt tegenhoudt. De stappen zelf staan in .github/workflows/build.yml (één bron); test/snel-kern.txt noemt welke CI-stappen
// in de kern horen (op naam, één per regel). Deze loper haalt hun run-blok uit build.yml en draait ze in de map waar hij staat
// (bij de uitrolpoort: een git archive van de commit in /tmp, nooit de werkmap van een ander).
//
//   node test/snel.js [--json <uitbestand>] [--stap <naam>]... [--parallel N] [--alle-kandidaten]
//
// Uitvoer: één regel per stap (GROEN/ROOD/OVERGESLAGEN, seconden) en een slotregel. Exit 0 = alles groen, 1 = rood, 2 = loper kapot.
// --alle-kandidaten draait elke CI-stap die zonder docker/apt/sudo/pip/GitHub kan (alleen voor het meten van de kern).
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, '.github/workflows/build.yml');
const LIJST = path.join(ROOT, 'test/snel-kern.txt');
const NIET_LOKAAL = /apt-get|docker|\bpip\b|sudo|github\.|GITHUB_|secrets\./;

// build.yml lezen zonder yaml-bibliotheek: de stappen staan op vaste inspringing (6 spaties "- name:", 8 spaties sleutel,
// 10 spaties run-blok). Een stap die we niet zeker kunnen lezen krijgt run '' en geldt als "niet te lezen" (rood in de kern).
function stappen(tekst) {
  const uit = []; let cur = null, inRun = false;
  for (const r of tekst.split('\n')) {
    let m = /^ {6}- (name|uses): ?(.*)$/.exec(r);
    if (m) { if (cur) uit.push(cur); cur = { naam: m[2].trim().replace(/^"|"$/g, ''), run: '', uses: m[1] === 'uses' }; inRun = false; continue; }
    if (!cur) continue;
    m = /^ {8}([\w-]+): ?(.*)$/.exec(r);
    if (m) {
      inRun = false;
      if (m[1] === 'run') { if (/^[|>]-?\s*$/.test(m[2])) inRun = true; else cur.run = m[2]; }
      else if (m[1] === 'uses') cur.uses = true;
      else if (m[1] === 'name') cur.naam = m[2].trim().replace(/^"|"$/g, '');
      else if (m[1] === 'env') cur.env = true;
      continue;
    }
    if (inRun && (r.startsWith(' '.repeat(10)) || r.trim() === '')) { cur.run += r.slice(10) + '\n'; continue; }
    if (/^\S/.test(r) || /^ {2}\S/.test(r)) { if (cur) uit.push(cur); cur = null; inRun = false; }
  }
  if (cur) uit.push(cur);
  return uit;
}

function draai(stap, tijdgrens) {
  return new Promise((klaar) => {
    const t0 = Date.now();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snel-'));
    // LANG zoals op de GitHub-runner (C.UTF-8): de pod heeft geen LANG, en dan ziet grep 'pati[eë]nt' niet (ë = twee bytes in C) —
    // filterwacht was daardoor op de pod stil groen waar CI rood gaf (gemeten 9-12 op 71ebcbc).
    const env = { ...process.env, LANG: process.env.LANG || 'C.UTF-8', TOETS_TIJDFACTOR: process.env.TOETS_TIJDFACTOR || '2', TMPDIR: tmp };
    // Zelfde shell als GitHub Actions: bash --noprofile --norc -eo pipefail.
    const p = spawn('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', stap.run], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const vang = (b) => { log += b; if (log.length > 400000) log = log.slice(-200000); };
    p.stdout.on('data', vang); p.stderr.on('data', vang);
    let verlopen = false;
    const tk = setTimeout(() => { verlopen = true; try { process.kill(-p.pid, 'SIGKILL'); } catch (_) {} }, tijdgrens * 1000);
    p.on('close', (code) => {
      clearTimeout(tk);
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
      const sec = Math.round((Date.now() - t0) / 100) / 10;
      const rood = log.split('\n').filter((l) => /^ROOD|::error::|FOUT|not ok /.test(l)).slice(0, 5);
      klaar({ naam: stap.naam, ok: code === 0 && !verlopen, code, verlopen, sec, rood, staart: code === 0 ? '' : log.slice(-1500) });
    });
  });
}

async function main() {
  const a = process.argv.slice(2);
  const opt = { json: null, stap: [], parallel: Number(process.env.SNEL_PARALLEL || 3), alle: false, tijdgrens: Number(process.env.SNEL_TIJDGRENS || 120) };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--json') opt.json = a[++i];
    else if (a[i] === '--stap') opt.stap.push(a[++i]);
    else if (a[i] === '--parallel') opt.parallel = Number(a[++i]);
    else if (a[i] === '--alle-kandidaten') opt.alle = true;
    else { console.error('onbekend argument: ' + a[i]); process.exit(2); }
  }
  let alle;
  try { alle = stappen(fs.readFileSync(BUILD, 'utf8')); } catch (e) { console.error('build.yml niet te lezen: ' + e.message); process.exit(2); }
  const opNaam = new Map(alle.map((s) => [s.naam, s]));
  let namen;
  if (opt.stap.length) namen = opt.stap;
  else if (opt.alle) namen = alle.filter((s) => !s.uses && s.run.trim() && !NIET_LOKAAL.test(s.run)).map((s) => s.naam);
  else {
    try { namen = fs.readFileSync(LIJST, 'utf8').split('\n').map((r) => r.trim()).filter((r) => r && !r.startsWith('#')); }
    catch (e) { console.error('test/snel-kern.txt niet te lezen: ' + e.message); process.exit(2); }
  }
  const t0 = Date.now();
  // Een git archive is geen git-map, en stappen met `git ls-files` (filterwacht, alleen-lezen-poorten) zijn daar stil groen:
  // de lijst is leeg. Daarom eerst een wegwerp-repo van precies deze bestanden (± 2 s). SNEL_GIT=0 slaat dat over.
  if (!fs.existsSync(path.join(ROOT, '.git')) && process.env.SNEL_GIT !== '0') {
    const { spawnSync } = require('child_process');
    const g = (args) => spawnSync('git', ['-c', 'user.name=snel', '-c', 'user.email=snel@pod', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: ROOT, stdio: 'ignore' }).status;
    if (g(['init', '-q']) !== 0 || g(['add', '-A']) !== 0 || g(['commit', '-qm', 'snel']) !== 0) { console.error('wegwerp-repo niet te maken'); process.exit(2); }
  }
  const res = new Array(namen.length);
  let volgende = 0;
  async function werker() {
    while (volgende < namen.length) {
      const i = volgende++; const s = opNaam.get(namen[i]);
      if (!s || !s.run.trim()) { res[i] = { naam: namen[i], ok: false, ontbreekt: true, code: null, sec: 0, rood: ['stap niet (meer) in build.yml of zonder run-blok'], staart: '' }; }
      else if (NIET_LOKAAL.test(s.run) && !opt.stap.length) { res[i] = { naam: namen[i], ok: false, code: null, sec: 0, rood: ['stap vraagt docker/apt/sudo/pip/GitHub: hoort niet in de snelle kern'], staart: '' }; }
      else res[i] = await draai(s, opt.tijdgrens);
      const r = res[i];
      console.log((r.ok ? 'GROEN ' : 'ROOD  ') + r.sec.toFixed(1).padStart(6) + ' s  ' + r.naam + (r.ok ? '' : (r.verlopen ? '  [tijdgrens]' : '') + (r.rood[0] ? '  [' + r.rood[0].slice(0, 160) + ']' : '')));
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, opt.parallel) }, werker));
  const rood = res.filter((r) => !r.ok);
  const sec = Math.round((Date.now() - t0) / 1000);
  console.log('snelle kern: ' + (res.length - rood.length) + ' groen, ' + rood.length + ' rood, ' + sec + ' s');
  if (opt.json) fs.writeFileSync(opt.json, JSON.stringify({ sec, stappen: res }, null, 1));
  process.exit(rood.length ? 1 : 0);
}
if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
module.exports = { stappen };
