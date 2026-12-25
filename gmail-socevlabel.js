'use strict';
/*
 * gmail-socevlabel.js — het grijze Gmail-label "Socev" op een mail waar Socev iets mee deed (wv5087, het Socev-lint stap 6; plan vault
 * "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 7 en § 11; David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen").
 *
 * WAAROM. Op Davids telefoon werkt de extensie niet; daar is dit label het enige spoor. Welke mail het krijgt komt uit dezelfde bron als Socev deed (gmail-deed.js, spoor): er staat een concept, hij
 * staat in de Brain of in Facturen, of hij ging naar Exact of de boekhouder. Een mail met alleen een label van MailMan krijgt het niet, anders staat het overal.
 * GRENZEN. Alleen dit ene label, erop en weer eraf (als alles wat Socev met de mail deed is teruggedraaid). Haalt David het zelf weg, dan komt het pas terug als Socev er weer iets mee doet.
 * n8n (AI - Socev-lint in Gmail, per postvak) kent de naam van het label; de pod stuurt alleen gesprek- en bericht-id's. Nooit lezen, archiveren, versturen of verwijderen.
 * SCHAKELAAR = registerrij gmail-label-socev op aan en een workflow in spoor.json. Begint met de mail van gisteren.
 *
 * io = { dir, nu(), fout(soort, e), log(regel), aan() → bool, spoor(postvak, { sinds } | { draad }) → [{ draad, gid, t }], luik(postvak, body) → Promise<{ status, j }> }
 */
const fs = require('fs'), path = require('path');
const REGISTER_RIJ = 'gmail-label-socev', POSTVAKKEN = ['prive', 'doktersmaten'], PER_KEER = 20, POGINGEN = 5, DAG = 86400000, NALOOP = 10;

function maak(io) {
  const nu = io.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); };
  let db = null, bezig = false, laatsteFout = null;
  function open() {
    if (db) return db;
    const { DatabaseSync } = require('node:sqlite'), f = path.join(io.dir, 'socev-label.sqlite');
    fs.mkdirSync(io.dir, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(f); try { fs.chmodSync(f, 0o600); } catch (e) { /* ander bestandssysteem */ }
    // tot = het nieuwste wat Socev met dit gesprek deed toen het label erop ging; uitkomst: gezet | geen (niets om op te zetten) | eraf
    db.exec('CREATE TABLE IF NOT EXISTS label (postvak TEXT NOT NULL, draad TEXT NOT NULL, tot TEXT NOT NULL, op TEXT NOT NULL, uitkomst TEXT NOT NULL, pogingen INTEGER NOT NULL DEFAULT 0, gekeken TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (postvak, draad))');
    return db;
  }
  const aan = function () { try { return io.aan() === true; } catch (e) { return false; } };
  const gisteren = function () { return iso(require('./gmail-deed.js').dagStart(nu(), 1)); };
  // Welke gesprekken moeten het label nu krijgen, en van welke moet het eraf?
  function nodig(pv) {
    const per = new Map(), d = open(), rij = d.prepare('SELECT * FROM label WHERE postvak = ? AND draad = ?');
    for (const x of io.spoor(pv, { sinds: gisteren() })) { const p = per.get(x.draad); if (!p || x.t > p.t) per.set(x.draad, { draad: x.draad, gid: x.gid || (p && p.gid) || null, t: x.t }); else if (!p.gid && x.gid) p.gid = x.gid; }
    const erop = Array.from(per.values()).filter(function (x) { const r = rij.get(pv, x.draad); return !r || (r.uitkomst === 'mis' ? r.pogingen < POGINGEN || x.t > r.tot : x.t > r.tot); });
    // Moet het er ergens af? Per ronde de tien die het langst niet bekeken zijn: zo komt elk label binnen een dag langs, hoe oud ook; wat David net terugdraaide staat vooraan (bekijk).
    const eraf = d.prepare("SELECT draad FROM label WHERE postvak = ? AND uitkomst = 'gezet' ORDER BY gekeken, op LIMIT ?").all(pv, NALOOP).filter(function (r) { const over = per.has(r.draad) || io.spoor(pv, { draad: r.draad }).length > 0; if (over) d.prepare('UPDATE label SET gekeken = ? WHERE postvak = ? AND draad = ?').run(iso(), pv, r.draad); return !over; });
    return { erop: erop.sort(function (a, b) { return a.t < b.t ? -1 : 1; }).slice(0, PER_KEER), eraf: eraf.slice(0, PER_KEER) };
  }
  const zet = function (pv, draad, tot, uitkomst) {
    open().prepare("INSERT INTO label (postvak, draad, tot, op, uitkomst, pogingen) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (postvak, draad) DO UPDATE SET tot = excluded.tot, op = excluded.op, uitkomst = excluded.uitkomst, pogingen = CASE WHEN excluded.uitkomst = 'mis' THEN pogingen + 1 ELSE 0 END")
      .run(pv, draad, tot, iso(), uitkomst, uitkomst === 'mis' ? 1 : 0);
  };
  async function doe(pv, opdracht, l, tot) {
    let a = null; try { a = await io.luik(pv, { opdracht, stukken: l.map(function (x) { return Object.assign({ thread_id: x.draad }, x.gid ? { bericht_id: x.gid } : {}); }) }); } catch (e) { io.fout('gmail-socevlabel', e); }
    const u = a && a.status === 200 && a.j && Array.isArray(a.j.uitkomsten) ? new Map(a.j.uitkomsten.map(function (x) { return [String(x.thread_id), x.uitkomst]; })) : new Map(); let goed = 0;
    if (!u.size) laatsteFout = iso() + ' ' + (a ? a.status : 'geen antwoord');
    for (const x of l) { const r = u.get(x.draad); if (r === 'gezet' || r === 'geen' || r === 'eraf') { goed++; zet(pv, x.draad, tot(x), r); } else if (opdracht === 'label_zet') zet(pv, x.draad, tot(x), 'mis'); }
    return goed;
  }
  async function tik() {
    if (bezig || !aan()) return { uit: true };
    bezig = true; const tel = { erop: 0, eraf: 0 };
    try {
      for (const pv of POSTVAKKEN) {
        const n = nodig(pv), had = open().prepare('SELECT tot FROM label WHERE postvak = ? AND draad = ?');
        if (n.erop.length) tel.erop += await doe(pv, 'label_zet', n.erop, function (x) { return x.t; });
        if (n.eraf.length) tel.eraf += await doe(pv, 'label_weg', n.eraf, function (x) { return had.get(pv, x.draad).tot; });
      }
      open().prepare('DELETE FROM label WHERE op < ?').run(iso(nu() - 90 * DAG));
      if ((tel.erop || tel.eraf) && io.log) io.log('gmail-socevlabel erop=' + tel.erop + ' eraf=' + tel.eraf);
    } catch (e) { io.fout('gmail-socevlabel', e); laatsteFout = iso() + ' fout'; } finally { bezig = false; }
    return tel;
  }
  function bekijk(pv, draad) { open().prepare("UPDATE label SET gekeken = '' WHERE postvak = ? AND draad = ?").run(String(pv), String(draad)); }   // iets is teruggedraaid: de volgende ronde eerst dit gesprek
  function health() { try { const p = {}; for (const r of open().prepare('SELECT postvak, uitkomst, count(*) n FROM label WHERE op >= ? GROUP BY 1, 2').all(iso(nu() - 7 * DAG))) p[r.postvak + ' ' + r.uitkomst] = r.n; return { aan: aan(), d7: p, laatste_fout: laatsteFout }; } catch (e) { return { fout: true }; } }
  return { tik, nodig, bekijk, health, _db: open };
}
module.exports = { maak, REGISTER_RIJ, PER_KEER };
