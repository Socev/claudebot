'use strict';
// server-delen/mailstem-profiel.js — uit server.js geknipt (regels 25652–25687 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs, spawn } = S;
// ── Mailstem-profiel (wv4110) ──
// wv4110 (besluitenpagina nr 500 = 3C200): vormprofiel per adres uit Davids verzonden mail van de laatste 2 dagen → register + blok
// "Zo schrijft David aan deze persoon" op de persoonspagina (profiel.py in de skill mijn-mailstem; regels en waarom daar). Kindproces met
// harde grens; schakelaar = bestand /opt/data/mailstem/uit (het script antwoordt dan al_gedaan). Een fout meldt de keten (meldtZelf false).
const MAILSTEM_PROFIEL_SCRIPT = '/opt/data/AI_SecondBrain/.claude/skills/mijn-mailstem/profiel.py';
const MAILSTEM_PROFIEL_MAX_S = 420;
function mailStemProfielRonde(ctx) {
  return new Promise(function (resolve) {
    if (!fs.existsSync(MAILSTEM_PROFIEL_SCRIPT)) return resolve({ ok: true, al_gedaan: true, detail: { niet_aanwezig: true } });
    const t0 = Date.now();
    let klaar = false, k, uit = '', vangnet = null;
    const groep = function (sig) { try { process.kill(-k.pid, sig); } catch (e) { try { k.kill(sig); } catch (e2) {} } };
    try {
      k = spawn('timeout', ['-k', '15', String(MAILSTEM_PROFIEL_MAX_S), 'python3', '-I', MAILSTEM_PROFIEL_SCRIPT, 'nacht'], { cwd: '/tmp', env: process.env, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    } catch (e) { return resolve({ ok: false, reden: 'start: ' + String(e && e.message || e).slice(0, 80) }); }
    if (k.pid && ctx && typeof ctx.opSpawn === 'function') { try { ctx.opSpawn(k.pid); } catch (e) {} }
    vangnet = setTimeout(function () { groep('SIGKILL'); }, (MAILSTEM_PROFIEL_MAX_S + 45) * 1000);
    k.stdout.setEncoding('utf8');
    k.stdout.on('data', function (c) { uit = (uit + c).slice(-20000); });
    const af = function (code, fout) {
      if (klaar) return; klaar = true; clearTimeout(vangnet);
      let j = null;
      try { j = JSON.parse(uit.trim().split('\n').pop()); } catch (e) {}
      const d = { ms: Date.now() - t0 };
      if (j && typeof j === 'object') {
        ['adressen', 'profielen', 'overlap', 'luikfout', 'paginas_gewijzigd', 'zonder_pagina'].forEach(function (x) { if (typeof j[x] === 'number') d[x] = j[x]; });
        if (j.al_gedaan) return resolve({ ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } });
        if (Array.isArray(j.fouten) && j.fouten.length) d.fout = String(j.fouten.join('; ')).slice(0, 160);
      }
      if (code === 0) return resolve({ ok: true, detail: d });
      resolve({ ok: false, reden: fout ? 'start: ' + fout : (code === 124 || code === 137) ? 'tijdslimiet ' + MAILSTEM_PROFIEL_MAX_S + ' s' : 'exit ' + code + (d.fout ? ' (' + d.fout.slice(0, 80) + ')' : ''), detail: d });
    };
    k.on('error', function (e) { af(127, String(e && e.message || e).slice(0, 80)); });
    k.on('close', function (code, sig) { af(code === null ? 128 + (sig === 'SIGKILL' ? 9 : 15) : code); });
  });
}
  return { mailStemProfielRonde };
};
