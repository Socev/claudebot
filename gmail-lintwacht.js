'use strict';
/*
 * gmail-lintwacht.js — staat het Socev-lint nog in Davids Gmail? (wv5075, plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 8.)
 * Gmail verandert zonder aankondiging en vanaf de pod is zijn Gmail niet te zien. De extensie vraagt "lijst" alleen op als het lint er staat, en "merkjes" zodra er mails in een lijst staan: een dag
 * met merkjes of geopende mails maar zonder één "lijst" is dus een dag zonder lint, ook als de extensie zelf niets kon meten. Daarnaast telt haar eigen meting (lint-meting.json): het lint stond er
 * en verdween weer (opgegeven, onzichtbaar, weggehaald; "gescrold" is gewoon).
 * Uitkomst: één rij in de box van de machinekamer, nooit iets naar David. Dezelfde bevinding komt pas na een goede dag of na een week opnieuw.
 * Bewaart alleen aantallen per dag, extensie en postvak (lint-gebruik.json, 14 dagen), nooit iets uit een mail.
 *
 * maak({ dir, nu, box(tekst) → true als de rij er staat, fout }) → { tel(ext, postvak, soort, versie, ms), tik(), dagStand(dag) }; oordeel(rij, metingen) is puur.
 */
const fs = require('fs');
const path = require('path');
const VANAF = [0, 6], SOORTEN = ['merkjes', 'draad', 'lijst'], WEG = ['opgegeven', 'onzichtbaar', 'weggehaald'];
const MERKJES_MIN = 3, DRAAD_MIN = 5, BEWAAR_DAGEN = 14, STIL_DAGEN = 7, OORDEEL_UUR = 6, SCHRIJF_MS = 30000;

const klok = function (ms) { return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }); };   // 2026-12-24 16:03:05
function heeftLint(v) { const x = String(v || '').split('.').map(Number); return x[0] > VANAF[0] || (x[0] === VANAF[0] && x[1] >= VANAF[1]); }
// Eén dag, één extensie, één postvak → null (goed, of te weinig gebruikt om iets te zeggen) of de reden in vaste woorden.
function oordeel(r, metingen) {
  if (!r || !heeftLint(r.versie)) return null;
  const m = (metingen || []).filter(function (x) { return x && x.wat === 'plek' && x.soort === 'inbox'; }).sort(function (a, b) { return String(b.op).localeCompare(String(a.op)); })[0] || null;
  if (!r.lijst && (r.merkjes >= MERKJES_MIN || r.draad >= DRAAD_MIN)) {
    const uit = m && Array.isArray(m.uit) ? m.uit : [];
    return 'geen lint: ' + (!m ? 'geen meting' : uit.some(function (x) { return x.reden === 'ok'; }) ? 'wel een plek' : 'nergens plek (' + uit.map(function (x) { return x.plek + ' ' + x.reden; }).join(', ') + ')');
  }
  if (m && m.blijft === false && WEG.includes(m.weg)) return 'lint verdween: ' + m.weg;
  return null;
}
function maak(o) {
  const nu = o.nu || Date.now, fout = o.fout || function () {}, bestand = path.join(o.dir, 'lint-gebruik.json');
  let s = null, timer = null;
  function lees() {
    if (s) return s;
    let j = null;
    try { j = JSON.parse(fs.readFileSync(bestand, 'utf8')); } catch (e) { if (!e || e.code !== 'ENOENT') fout('gmail-lintwacht', e); }
    const ok = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };
    s = ok(j) && j.versie === 1 && ok(j.dagen) && ok(j.gemeld) ? j : { versie: 1, dagen: {}, gemeld: {}, beoordeeld: null };
    return s;
  }
  function bewaar() {
    if (timer) { clearTimeout(timer); timer = null; }
    try {
      fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      const tmp = bestand + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 }); fs.renameSync(tmp, bestand);
    } catch (e) { fout('gmail-lintwacht', e); }
  }
  function tel(ext, pv, soort, versie, ms) {
    if (!SOORTEN.includes(soort)) return;
    const j = lees(), dag = klok(nu()).slice(0, 10), d = j.dagen[dag] = j.dagen[dag] || {}, k = ext + ' ' + pv, r = d[k] = d[k] || { merkjes: 0, draad: 0, lijst: 0, lijst_ms: 0, versie: null };
    const eerst = !r[soort];
    r[soort]++; if (versie) r.versie = versie;
    if (soort === 'lijst' && ms > r.lijst_ms) r.lijst_ms = Math.round(ms);   // de traagste van die dag
    if (eerst) bewaar(); else if (!timer) { timer = setTimeout(bewaar, SCHRIJF_MS); if (timer.unref) timer.unref(); }
  }
  function metingen(dag) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(o.dir, 'lint-meting.json'), 'utf8'));
      return (Array.isArray(j.metingen) ? j.metingen : []).filter(function (x) { return x && Date.parse(x.op) > 0 && klok(Date.parse(x.op)).slice(0, 10) === dag; });
    } catch (e) { if (!e || e.code !== 'ENOENT') fout('gmail-lintwacht', e); return []; }
  }
  // Na zes uur: elke afgelopen dag die nog niet beoordeeld is. Komt de rij niet in de box, dan blijft die dag open en probeert de volgende tik het weer.
  function tik() {
    const t = klok(nu()), vandaag = t.slice(0, 10), j = lees();
    if (Number(t.slice(11, 13)) < OORDEEL_UUR) return 0;
    let n = 0;
    for (const dag of Object.keys(j.dagen).filter(function (d) { return d < vandaag && !(j.beoordeeld && d <= j.beoordeeld); }).sort()) {
      const m = metingen(dag), mis = [];
      for (const k of Object.keys(j.dagen[dag])) {
        const r = j.dagen[dag][k], ext = k.split(' ')[0], pv = k.split(' ')[1];
        const u = oordeel(r, m.filter(function (x) { return x.ext === ext && x.postvak === pv; }));
        if (!u) { if (r.lijst) delete j.gemeld[k]; continue; }   // een goede dag: een volgende storing is weer nieuws
        const v = j.gemeld[k];
        if (v && v.wat === u && Date.parse(dag) - Date.parse(v.dag) < STIL_DAGEN * 86400000) continue;
        mis.push({ k, u, tekst: pv + ' (extensie ' + ext + ', ' + (r.versie || 'versie onbekend') + '): ' + u + '; ' + r.merkjes + ' keer een lijst gezien, ' + r.draad + ' keer een mail, ' + r.lijst + ' keer het lint' });
      }
      if (mis.length) {
        if (o.box('\n## [box] ' + t.slice(0, 16) + ' — Socev-lint stond op ' + dag + ' niet goed in Gmail #gmail-lint #mk-werklijst\n- status: open\n- van: pod gmail-lintwacht.js (automatisch)\n- bevinding: ' + mis.map(function (x) { return x.tekst; }).join(' | ') +
          '\n- voorstel: reden naast plek.js leggen (lint-meting.json, lint-gebruik.json) en herstellen; David krijgt geen melding\n') !== true) { bewaar(); return n; }
        for (const x of mis) j.gemeld[x.k] = { wat: x.u, dag: dag };
        n += mis.length;
      }
      j.beoordeeld = dag; bewaar();
    }
    const oud = Object.keys(j.dagen).filter(function (d) { return Date.parse(vandaag) - Date.parse(d) > BEWAAR_DAGEN * 86400000; });
    if (oud.length) { for (const d of oud) delete j.dagen[d]; bewaar(); }
    return n;
  }
  function dagStand(dag) { return lees().dagen[dag || klok(nu()).slice(0, 10)] || null; }
  return { tel, tik, dagStand };
}
module.exports = { maak, oordeel };
