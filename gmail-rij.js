'use strict';
/*
 * gmail-rij.js — meer mails tegelijk vanuit Gmail: David vinkt ze aan en geeft één opdracht (wv5109, het Socev-lint stap 7; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 2, § 5
 * en § 13; David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen").
 *
 * Een klus = één druk van David op hooguit MAX aangevinkte mails: klus (wat, zijn zin) met per mail een eigen regel en stand (klus_mail). Wat code meteen kan (Brain, Facturen, een taak) gebeurt achter elkaar; waar
 * een agent of lezer voor nodig is (concept, een vraag) lopen er hooguit TEGELIJK naast elkaar, over alle klussen samen. Elke mail gaat door precies dezelfde weg als een druk in de open mail (io.doe), dus met
 * dezelfde grenzen: geen tweede concept, één opdracht per mail en knop, het plafond per dag.
 *
 * NOOIT DUBBEL. Dezelfde druk (sleutel van de extensie) is dezelfde klus; een mail die al in een lopende klus met dezelfde opdracht zit doet niet nog eens mee. Alles staat in opdracht.sqlite: na een herstart van
 * de pod gaat een regel die nog geen opdracht had terug naar wacht, en io.doe geeft dan de opdracht terug die er al was. STOP laat staan wat al begonnen is en schrapt de rest.
 *
 * io = { nu, fout, db(), doe(pv, draad, bericht, opdracht) → Promise<{ ok, al, fout, opdracht (id) of null, klaar: zeg, vol: plafond bereikt }>, opdracht(id) → { status, uitkomst } | null, ruimte() → hoeveel agents er vandaag
 *   nog mogen, kijk(pv, draad) → { concept: true | reden, brain, facturen: true | reden, factuur: bool, exact: id | null }, naarTerug(pv, draad, k) → bool, kop(pv, draad) → { wie, onderwerp }, na(pv) }
 */
const MAX = 25, TEGELIJK = 2, VRAAG_BOVEN = 10, TOON_MS = 12 * 3600000, POGINGEN = 3, BEWAAR_MS = 60 * 86400000;
const ID_RE = /^[0-9a-f]{12,24}$/, SOORTEN = ['antwoord', 'brain', 'facturen', 'taak', 'herinner', 'vraag'], LICHT = ['brain', 'facturen', 'taak', 'herinner'];
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const json = function (t) { try { return JSON.parse(t || 'null'); } catch (e) { return null; } };

function maak(io) {
  const nu = io.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); };
  let open_ = false, loopt = null, nogEens = false;
  function db() {
    const d = io.db();
    if (!open_) {
      d.exec(`CREATE TABLE IF NOT EXISTS klus (id INTEGER PRIMARY KEY, sleutel TEXT NOT NULL UNIQUE, postvak TEXT NOT NULL, soort TEXT NOT NULL, opdracht TEXT NOT NULL, zin TEXT, gemaakt TEXT NOT NULL, gestopt TEXT, gezien TEXT);
        CREATE TABLE IF NOT EXISTS klus_mail (klus INTEGER NOT NULL, i INTEGER NOT NULL, thread_id TEXT NOT NULL, gmail_id TEXT, status TEXT NOT NULL DEFAULT 'wacht' CHECK (status IN ('wacht','bezig','klaar','mislukt','over','gestopt','terug')),
          opdracht_id INTEGER, zeg TEXT, wie TEXT, wat TEXT, pogingen INTEGER NOT NULL DEFAULT 0, begonnen TEXT, klaar TEXT, PRIMARY KEY (klus, thread_id));
        CREATE INDEX IF NOT EXISTS klus_mail_status ON klus_mail (status);`);
      open_ = true;
      d.exec("UPDATE klus_mail SET status = 'wacht' WHERE status = 'bezig' AND opdracht_id IS NULL");   // de vorige pod viel weg terwijl deze net begon; io.doe is veilig te herhalen
    }
    return d;
  }
  const mails = function (l) { const uit = [], z = new Set(); for (const x of Array.isArray(l) ? l : []) { const t = String(x && x.draad || ''); if (!ID_RE.test(t) || z.has(t)) continue; z.add(t); uit.push({ draad: t, bericht: ID_RE.test(String(x.bericht || '')) ? String(x.bericht) : null }); } return uit; };
  const loopMee = function (pv, soort, opdracht) { return new Set(db().prepare("SELECT m.thread_id t FROM klus_mail m JOIN klus k ON k.id = m.klus WHERE k.postvak = ? AND k.soort = ? AND k.opdracht = ? AND m.status IN ('wacht','bezig')").all(pv, soort, opdracht).map(function (r) { return r.t; })); };
  /*
   * Wat kan er met deze mails? Voor de knoppen boven de lijst, en dus ook het antwoord vooraf op wat er niet past. Alleen lezen.
   * → { m, max, antwoord: { n, draden, niet: [{ draad, reden }] }, brain: {…}, facturen: {…}, exact: { n, mails: [{ draad, id }] }, ruimte }
   */
  function kijk(pv, l) {
    const s = mails(l).slice(0, 200), uit = { m: s.length, max: MAX, ruimte: null, exact: { n: 0, mails: [] } };
    for (const k of ['antwoord', 'brain', 'facturen']) uit[k] = { n: 0, draden: [], niet: [] };
    let r = null; try { r = io.ruimte(); } catch (e) { io.fout('gmail-rij', e); } uit.ruimte = r;
    for (const x of s) {
      let k = null; try { k = io.kijk(pv, x.draad); } catch (e) { io.fout('gmail-rij', e); } k = k || {};
      for (const [naam, v] of [['antwoord', k.concept], ['brain', k.brain], ['facturen', pv === 'prive' ? (k.facturen === true && !k.factuur ? 'geen factuur' : k.facturen) : 'niet hier']]) { if (v === true) { uit[naam].n++; uit[naam].draden.push(x.draad); } else uit[naam].niet.push({ draad: x.draad, reden: typeof v === 'string' ? v : 'niet bekend' }); }
      if (k.exact) { uit.exact.n++; uit.exact.mails.push({ draad: x.draad, id: k.exact }); }
    }
    return uit;
  }
  // Hoeveel daarvan gaan vandaag nog door een agent? Meer dan er past zeggen we vóór er iets begint.
  function past(soort, n) { if (LICHT.includes(soort)) return n; let r = null; try { r = io.ruimte(); } catch (e) { r = null; } if (r == null) return n; const wacht = Number(db().prepare("SELECT count(*) n FROM klus_mail m JOIN klus k ON k.id = m.klus WHERE m.status = 'wacht' AND k.soort IN ('antwoord','vraag')").get().n); return Math.max(0, Math.min(n, r - wacht)); }
  /*
   * David drukte. x = { pv, stukken, soort, opdracht (wat io.doe krijgt), zin, sleutel, zeker }. → { status, j: { ok, klus } | { bevestig, zeg } | { fout } }
   */
  function zet(x) {
    const l = mails(x.stukken), soort = String(x.soort || ''), opdracht = JSON.stringify(x.opdracht || {}), d = db();
    if (!SOORTEN.includes(soort)) return { status: 400, j: { ok: false, fout: 'dat kan niet met meer mails tegelijk' } };
    if (!/^[0-9a-f]{16,64}$/.test(String(x.sleutel || ''))) return { status: 400, j: { ok: false, fout: 'onbekende druk' } };
    const oud = d.prepare('SELECT id FROM klus WHERE sleutel = ?').get(x.sleutel); if (oud) return { status: 200, j: { ok: true, al: true, klus: toon(oud.id) } };
    if (!l.length) return { status: 400, j: { ok: false, fout: 'vink eerst mails aan' } };
    if (l.length > MAX) return { status: 400, j: { ok: false, fout: 'hooguit ' + MAX + ' mails tegelijk; vink er minder aan' } };
    const al = loopMee(x.pv, soort, opdracht), nieuw = l.filter(function (y) { return !al.has(y.draad); });
    if (!nieuw.length) return { status: 200, j: { ok: true, al: true, zeg: 'Daar is Socev al mee bezig' } };
    const p = past(soort, nieuw.length);
    if (p < nieuw.length) return { status: 429, j: { ok: false, fout: p ? 'vandaag past er nog ' + p + ' bij; vink er minder aan' : 'vandaag zit het aantal klussen uit Gmail vol; morgen weer' } };
    if (nieuw.length > VRAAG_BOVEN && x.zeker !== true) return { status: 409, j: { ok: false, bevestig: true, n: nieuw.length, fout: 'dat zijn ' + nieuw.length + ' mails' } };
    d.exec('BEGIN IMMEDIATE');
    let id;
    try {
      id = Number(d.prepare('INSERT INTO klus (sleutel, postvak, soort, opdracht, zin, gemaakt) VALUES (?, ?, ?, ?, ?, ?)').run(x.sleutel, x.pv, soort, opdracht, x.zin ? kort(x.zin, 1000) : null, iso()).lastInsertRowid);
      const ins = d.prepare('INSERT INTO klus_mail (klus, i, thread_id, gmail_id, wie, wat) VALUES (?, ?, ?, ?, ?, ?)');
      nieuw.forEach(function (y, i) { let k = {}; try { k = io.kop(x.pv, y.draad) || {}; } catch (e) { io.fout('gmail-rij', e); } ins.run(id, i, y.draad, y.bericht, k.wie ? kort(k.wie, 60) : null, k.onderwerp ? kort(k.onderwerp, 160) : null); });
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    return { status: 200, j: { ok: true, klus: toon(id), nr: id, over: l.length - nieuw.length } };
  }
  const af = function (r, status, zeg) { db().prepare('UPDATE klus_mail SET status = ?, zeg = ?, klaar = ? WHERE klus = ? AND thread_id = ?').run(status, zeg ? kort(zeg, 200) : null, iso(), r.klus, r.thread_id); };
  // Wat loopt er nog, en wat is er af? Kijkt alleen naar de opdrachten die er al zijn.
  function bijwerken() {
    for (const r of db().prepare("SELECT * FROM klus_mail WHERE status = 'bezig' AND opdracht_id IS NOT NULL").all()) {
      let o = null; try { o = io.opdracht(r.opdracht_id); } catch (e) { io.fout('gmail-rij', e); continue; }
      if (!o) { af(r, 'mislukt', 'niet meer te vinden'); continue; }
      if (o.status === 'wacht' || o.status === 'loopt') continue;
      if (o.status === 'mislukt' || o.status === 'opgegeven') af(r, o.reden === 'gestopt' ? 'gestopt' : 'mislukt', o.reden === 'gestopt' ? 'gestopt' : o.uitkomst || 'niet gelukt'); else af(r, 'klaar', { concept: 'concept staat klaar', vraag: 'wacht op je antwoord', klaar: 'klaar' }[o.status] || 'klaar');
    }
  }
  const pak = function (d, licht) { return d.prepare("SELECT m.*, k.soort, k.opdracht, k.zin, k.postvak FROM klus_mail m JOIN klus k ON k.id = m.klus WHERE m.status = 'wacht' AND k.soort " + (licht ? '' : 'NOT ') + "IN ('brain','facturen','taak','herinner') ORDER BY m.klus, m.i LIMIT 1").get(); };
  async function begin(r) {
    const d = db();   // eerst claimen (synchroon), dan pas wachten
    if (Number(d.prepare("UPDATE klus_mail SET status = 'bezig', begonnen = ?, pogingen = pogingen + 1 WHERE klus = ? AND thread_id = ? AND status = 'wacht'").run(iso(), r.klus, r.thread_id).changes) !== 1) return;
    let u = null; try { u = await io.doe(r.postvak, r.thread_id, r.gmail_id, Object.assign({}, json(r.opdracht) || {}, { klus: r.klus, zin: r.zin })); } catch (e) { io.fout('gmail-rij', e); }
    if (!u) { if (r.pogingen + 1 >= POGINGEN) af(r, 'mislukt', 'niet gelukt; er is niets veranderd'); else d.prepare("UPDATE klus_mail SET status = 'wacht' WHERE klus = ? AND thread_id = ?").run(r.klus, r.thread_id); return !(r.pogingen + 1 >= POGINGEN) ? 'later' : undefined; }
    if (u.vol) { af(r, 'mislukt', u.fout); d.prepare("UPDATE klus_mail SET status = 'over', zeg = ?, klaar = ? WHERE klus = ? AND status = 'wacht'").run(kort(u.fout, 200), iso(), r.klus); return; }
    if (!u.ok) { af(r, 'mislukt', u.fout || 'niet gelukt'); return; }
    if (u.opdracht) { d.prepare('UPDATE klus_mail SET opdracht_id = ? WHERE klus = ? AND thread_id = ?').run(u.opdracht, r.klus, r.thread_id); return; }
    af(r, u.over ? 'over' : 'klaar', u.zeg || null);
  }
  /*
   * De pomp: alles wat meteen kan na elkaar, en opdrachten voor een agent tot er TEGELIJK lopen. Eén tegelijk; komt er onderweg iets bij, dan nog een ronde.
   */
  function pomp() {
    if (loopt) { nogEens = true; return loopt; }
    loopt = (async function () {
      const geweest = new Set();
      do {
        nogEens = false; bijwerken();
        for (let r = pak(db(), true); r; r = pak(db(), true)) { const u = await begin(r); if (u === 'later') break; geweest.add(r.postvak); }
        for (;;) {
          if (Number(db().prepare("SELECT count(*) n FROM klus_mail m JOIN klus k ON k.id = m.klus WHERE m.status = 'bezig' AND k.soort IN ('antwoord','vraag')").get().n) >= TEGELIJK) break;
          const r = pak(db(), false); if (!r) break;
          geweest.add(r.postvak); if (await begin(r) === 'later') break; bijwerken();
        }
      } while (nogEens);
      for (const pv of geweest) if (io.na) try { io.na(pv); } catch (e) { io.fout('gmail-rij', e); }
    })().catch(function (e) { io.fout('gmail-rij', e); }).finally(function () { loopt = null; });
    return loopt;
  }
  const van = function (pv, id) { return db().prepare('SELECT * FROM klus WHERE id = ? AND postvak = ?').get(Number(id) || 0, pv); };
  function stop(pv, id) {   // alleen wat nog niet begon
    const k = van(pv, id); if (!k) return { status: 404, j: { ok: false, fout: 'die klus is er niet meer' } };
    const n = Number(db().prepare("UPDATE klus_mail SET status = 'gestopt', klaar = ? WHERE klus = ? AND status = 'wacht'").run(iso(), k.id).changes);
    db().prepare('UPDATE klus SET gestopt = COALESCE(gestopt, ?) WHERE id = ?').run(iso(), k.id);
    const nog = Number(db().prepare("SELECT count(*) n FROM klus_mail WHERE klus = ? AND status = 'bezig'").get(k.id).n);
    return { status: 200, j: { ok: true, gestopt: n, nog: nog, klus: toon(k.id) } };
  }
  function terug(pv, id) {   // Naar Brain of Naar Facturen voor de hele klus terug, zolang het label er niet staat
    const k = van(pv, id); if (!k || !['brain', 'facturen'].includes(k.soort)) return { status: 409, j: { ok: false, fout: 'dit kan alleen per mail terug, bij Socev deed' } };
    stop(pv, id); let n = 0, laat = 0;
    for (const r of db().prepare("SELECT * FROM klus_mail WHERE klus = ? AND status = 'klaar' AND COALESCE(zeg, '') NOT LIKE 'Staat al%' AND COALESCE(zeg, '') NOT LIKE 'Gaat al%'").all(k.id)) { let g = false; try { g = io.naarTerug(pv, r.thread_id, k.soort); } catch (e) { io.fout('gmail-rij', e); } if (g) { n++; af(r, 'terug', 'teruggedraaid'); } else laat++; }
    if (io.na) io.na(pv);
    return { status: 200, j: { ok: true, terug: n, te_laat: laat, klus: toon(k.id) } };
  }
  function gezien(pv, id) { const k = van(pv, id); if (k) db().prepare('UPDATE klus SET gezien = ? WHERE id = ?').run(iso(), k.id); return { status: 200, j: { ok: true } }; }
  function toon(id) {
    const k = db().prepare('SELECT * FROM klus WHERE id = ?').get(id), l = db().prepare('SELECT * FROM klus_mail WHERE klus = ? ORDER BY i').all(id), tel = function (s) { return l.filter(function (r) { return r.status === s; }).length; };
    return { id: k.id, soort: k.soort, zin: k.zin || null, t: k.gemaakt, n: l.length, wacht: tel('wacht'), bezig: tel('bezig'), klaar: tel('klaar'), mislukt: tel('mislukt') + tel('over'), gestopt: tel('gestopt'), terug_n: tel('terug'),
      terug: ['brain', 'facturen'].includes(k.soort) && l.some(function (r) { return r.status === 'klaar' && !/^(Staat|Gaat) al/.test(r.zeg || ''); }), mails: l.map(function (r) { return { draad: r.thread_id, wie: r.wie || '', wat: r.wat || '', status: r.status, zeg: r.zeg || null }; }) };
  }
  // Voor het lint: wat loopt er, en wat is er net klaar en nog niet door hem gezien (hooguit een halve dag)
  function stand(pv) {
    bijwerken();
    return db().prepare('SELECT id FROM klus WHERE postvak = ? AND gezien IS NULL AND gemaakt >= ? ORDER BY id DESC LIMIT 5').all(pv, iso(nu() - 7 * 86400000)).map(function (r) { return toon(r.id); }).filter(function (k) { return k.wacht || k.bezig || Date.parse(k.t) > nu() - TOON_MS; });
  }
  function actief() { return Number(db().prepare("SELECT count(*) n FROM klus_mail WHERE status IN ('wacht','bezig')").get().n) > 0; }
  async function tik() { if (actief()) await pomp(); }
  function opruim() { const t = iso(nu() - BEWAAR_MS); db().prepare('DELETE FROM klus_mail WHERE klus IN (SELECT id FROM klus WHERE gemaakt < ?)').run(t); db().prepare('DELETE FROM klus WHERE gemaakt < ?').run(t); }
  return { kijk, zet, pomp, stop, terug, gezien, stand, toon, tik, actief, opruim, _db: db };
}
module.exports = { maak, MAX, TEGELIJK, VRAAG_BOVEN, SOORTEN };
