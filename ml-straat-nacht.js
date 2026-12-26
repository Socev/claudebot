'use strict';
/**
 * ml-straat-nacht.js (wv5127, 25-12-2026; David "Ja, en bouw door"): nieuwe en verplaatste herinneringen in De straat (MemoryLane) krijgen 's nachts een
 * echte lijst. Het rekenen doet mk-scripts/memorylane-wereld-2412/nacht/nacht.py (Blender in de pod, beelden op de eigen videokaart, daarna naar de
 * besloten opslag van de app); dat duurt tot ± een uur en mag de nachtketen niet ophouden. Daarom twee korte stappen:
 *   start(ctx)    01:05: zet het script los aan (eigen procesgroep; loopt door bij een herstart van server.js) en is meteen klaar
 *   uitslag(ctx)  04:50: leest nacht/uitslag.json van vannacht; niet gestart, blijven steken of mislukt = fout (de keten zet één box-rij, David hoort niets)
 * Mislukt een nacht, dan blijven de oude platen staan en hangt het nieuwe met plakband (de app zelf). Alles wat het script beslist (minstens drie
 * veranderingen of eentje van een week oud, hooguit één ronde per nacht) staat daar.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function maak(o) {
  const script = o.script || '/opt/data/mk-scripts/memorylane-wereld-2412/nacht/nacht.py', map = o.map || '/opt/data/ml-wereld/nacht', doeSpawn = o.spawn || spawn;
  const uit = path.join(map, 'uitslag.json');
  async function start() {
    if (!fs.existsSync(script)) return { ok: true, al_gedaan: true, detail: { niet_aanwezig: true } };
    return new Promise(function (klaar) {
      let k;
      try { k = doeSpawn('python3', [script, 'nacht'], { cwd: '/tmp', env: process.env, stdio: 'ignore', detached: true }); }
      catch (e) { return klaar({ ok: false, reden: 'start: ' + String(e && e.message || e).slice(0, 80) }); }
      k.on('error', function (e) { klaar({ ok: false, reden: 'start: ' + String(e && e.message || e).slice(0, 80) }); });
      k.on('spawn', function () { k.unref(); klaar({ ok: true, detail: { gestart: true } }); });
    });
  }
  async function uitslag(ctx) {
    if (!fs.existsSync(script)) return { ok: true, al_gedaan: true, detail: { niet_aanwezig: true } };
    let u = null;
    try { u = JSON.parse(fs.readFileSync(uit, 'utf8')); } catch (e) { /* niets of half: hieronder */ }
    // wv5179: een ronde met de hand op dezelfde datum overschrijft de uitslag van 01:05 en doet hetzelfde werk; die telt dus ook
    if (!u || ['nacht', 'ronde'].indexOf(u.wat) < 0 || String(u.start).slice(0, 10) !== ctx.datum) return { ok: false, reden: 'De straat: geen uitslag van vannacht' };
    if (u.bezig) return { ok: false, reden: 'De straat: begonnen maar niet afgemaakt' };
    if (!u.ok) return { ok: false, reden: 'De straat: ' + String(u.fout || 'mislukt').slice(0, 160) };
    return { ok: true, detail: { gedaan: u.gedaan || [], anders: u.anders || {}, minuten: u.minuten, met_de_hand: u.wat === 'ronde' || undefined } };
  }
  return { start, uitslag };
}
module.exports = { maak };
