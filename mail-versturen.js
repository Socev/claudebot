'use strict';
/*
 * mail-versturen.js — een mail die Socev klaarzette gaat na Davids vingerafdruk weg (wv5306, David 28-12-2026 14:26 Ja met vingerafdruk). Ontwerp + Codex-ontwerpreview: mk-scripts/wv5306.
 *
 * WAAROM. "Jij mailt dit soort dingen, niet ik?" Een concept stond klaar, maar David moest Gmail openen, het gesprek zoeken, versturen en daarna de kaart afvinken.
 * WAT. toon() haalt de mail op zoals hij NU in Gmail staat; stuur() verstuurt precies die versie, alleen met een vingerafdruk van ná het tonen. Alleen concepten uit concept-leer.js (door Socev gemaakt, 30 dagen),
 * alleen privé en Doktersmaten. Socev of een agent kan dit niet: het vraagt een app-sessie met verse vingerafdruk, en n8n toetst een eenmalige pas terug bij de pod.
 * NOOIT TWEE KEER. Een unieke index op het concept laat één verzending toe zolang die bezig, onzeker of verstuurd is; de rij staat op schijf vóór de aanroep. Gmail verstuurt en verwijdert het concept in één handeling.
 * EERLIJK. "Verstuurd" alleen als het verzonden bericht gezien is; "niet verstuurd" alleen als dat vaststaat; al het andere is onzeker en wordt nagekeken (alleen lezen), nooit opnieuw gestuurd.
 * SCHAKELAAR = registerrij mail-versturen-knop op aan én de twee workflows in versturen.json; anders bestaat de knop niet.
 *
 * io = { dir, nu(), toeval() → 32 hex, fout(soort, e), log(regel), aan() → bool, alleen() → adres|'' (proefstand: alleen mail die enkel aan dit adres gaat), eigen(postvak, { id | draad }) → conceptrij|null, luik(postvak, body) → Promise<{ status, j }>, tekst(html) → platte tekst,
 *   na(verzending) → Promise<{ kaart, wachter, dicht: [kaart-id] }> (kaart dicht en mailwachter laten weten; herhaalbaar) }
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const REGISTER_RIJ = 'mail-versturen-knop', POSTVAKKEN = ['prive', 'doktersmaten'];
const TOON_MS = 15 * 60000, PAS_MS = 90000, BEZIG_MS = 150000, ZEKER_NIET_MS = 4 * 60000, MARGE_MS = 60000, DAG = 86400000, DAG_MAX = 30, BEWAAR_MS = 60 * DAG, NA_MAX = 12;
const KIJK_NA = [20000, 60000, 4 * 60000 + 5000, 15 * 60000, 60 * 60000];   // sinds de druk
const ID = /^[0-9a-f]{12,24}$/, CID = /^r-?[0-9]{5,25}$/, HEX32 = /^[0-9a-f]{32}$/;
const ZIN = {
  uit: 'Versturen vanuit de app staat uit; verstuur hem in Gmail.',
  proef: 'De knop werkt nu alleen voor de proefmail aan jezelf; verstuur deze in Gmail.',
  geen_eigen: 'Dit concept is niet door Socev klaargezet (of ouder dan 30 dagen); verstuur hem in Gmail.',
  geen_concept: 'Het concept staat er niet meer: al verstuurd of weggegooid.',
  te_groot: 'De bijlagen zijn te groot voor deze knop; verstuur hem in Gmail.',
  lezen: 'De mail was nu niet te lezen; er is niets verstuurd. Probeer het zo nog eens.',
  verlopen: 'Kijk hem nog één keer na: dit is de mail zoals hij nu in Gmail staat.',
  veranderd: 'Het concept is intussen veranderd. Er is niets verstuurd; dit is de nieuwe versie.',
  geen_ontvanger: 'Er staat geen ontvanger in; vul die in Gmail in.',
  al: 'Deze mail is al verstuurd of onderweg.',
  vol: 'Vandaag zijn er al ' + DAG_MAX + ' mails via deze knop weggegaan; verstuur deze in Gmail.',
  pas: 'De mail is niet verstuurd; probeer het nog eens.',
  geweigerd: 'Gmail nam de mail niet aan. Er is niets verstuurd; het concept staat er nog.',
  niet_bereikt: 'Gmail was niet te bereiken. Er is niets verstuurd; het concept staat er nog.',
  niet_weg: 'De mail is niet weggegaan; het concept staat er nog.',
  onzeker: 'Onzeker of de mail weg is. Ik kijk het na en stuur hem niet nog eens.',
  onzeker_eind: 'Onzeker of de mail weg is: het concept is weg, maar ik zie hem niet bij Verzonden. Kijk in Gmail.',
  onzeker_blind: 'Onzeker of de mail weg is: Gmail was niet na te kijken. Kijk bij Verzonden.'
};
const isObj = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };
const plat = function (t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); };
// Kopregel met =?utf-8?Q?…?= (rfc 2047) leesbaar; lukt het niet, dan blijft de regel zoals hij is
function kopTekst(s) {
  return String(s == null ? '' : s).replace(/\r?\n[ \t]+/g, ' ').replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?\s*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, function (m, set, soort, t) {
    try {
      const b = soort.toLowerCase() === 'b' ? Buffer.from(t, 'base64') : Buffer.from(t.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, function (x, h) { return String.fromCharCode(parseInt(h, 16)); }), 'latin1');
      return new TextDecoder(set).decode(b);
    } catch (e) { return m; }
  });
}
// "Naam, Voor" <a@b>, c@d → losse ontvangers; een komma tussen aanhalingstekens of haken telt niet
function ontvangers(regels) {
  const uit = [];
  (Array.isArray(regels) ? regels : []).forEach(function (r) {
    let cur = '', q = false, h = 0; const af = function () { const t = kopTekst(cur).trim(); if (t) uit.push(t); cur = ''; };
    for (const c of String(r)) { if (c === '"') q = !q; else if (!q && c === '<') h++; else if (!q && c === '>') h--; if (c === ',' && !q && h <= 0) af(); else cur += c; }
    af();
  });
  return uit;
}
// Wat David te zien krijgt, uit de slanke lezing van n8n. Html gaat voor: dat ziet de ontvanger.
function weergave(j, html2tekst) {
  const kop = isObj(j.kop) ? j.kop : {}, een = function (n) { return kopTekst((Array.isArray(kop[n]) ? kop[n] : []).join(', ')).trim(); };
  const h = (Array.isArray(j.html) ? j.html : []).map(function (x) { return html2tekst(String(x)); }).join('\n').trim(), p = (Array.isArray(j.tekst) ? j.tekst : []).map(String).join('\n').replace(/\r\n?/g, '\n').trim();
  return { van: een('from'), aan: ontvangers(kop.to), cc: ontvangers(kop.cc), bcc: ontvangers(kop.bcc), antwoord_aan: een('reply-to'), onderwerp: een('subject'), tekst: h || p,
    bijlagen: (Array.isArray(j.bijlagen) ? j.bijlagen : []).map(function (b) { return { naam: kopTekst(b && b.naam), bytes: Number(b && b.bytes) || 0 }; }) };
}
// Is een verzonden bericht precies de goedgekeurde mail? (Codex-ontwerpreview MOET 1: een ander bericht in het gesprek is geen bewijs.) Bcc telt mee als Gmail hem in de verzonden kopie toont.
function merk(w) {
  const adr = function (l) { return l.map(function (x) { const m = /<([^<>]+)>\s*$/.exec(x); return (m ? m[1] : x).trim().toLowerCase(); }).sort(); };
  return crypto.createHash('sha256').update(JSON.stringify([adr([w.van]), adr(w.aan), adr(w.cc), adr(w.bcc), plat(w.onderwerp), plat(w.tekst), w.bijlagen.map(function (b) { return [b.naam, b.bytes]; })])).digest('hex');
}
function klok(ms) { return new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms)); }

function maak(io) {
  const nu = io.nu || Date.now, toeval = io.toeval || function () { return crypto.randomBytes(16).toString('hex'); };
  let db = null, bezigTik = false, laatstOpruim = 0;
  const getoond = new Map(), passen = new Map(), dood = new Set();   // alleen in het geheugen: na een herstart kijkt David gewoon nog een keer
  function open() {
    if (db) return db;
    const { DatabaseSync } = require('node:sqlite'), f = path.join(io.dir, 'mail-versturen.sqlite');
    fs.mkdirSync(io.dir, { recursive: true, mode: 0o700 });
    const d = new DatabaseSync(f); try { fs.chmodSync(f, 0o600); } catch (e) { /* ander bestandssysteem */ }
    d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;');
    d.exec(`CREATE TABLE IF NOT EXISTS verzending (id INTEGER PRIMARY KEY, postvak TEXT NOT NULL, concept_id TEXT NOT NULL, draad TEXT NOT NULL, bericht_id TEXT NOT NULL, sha TEXT NOT NULL, merk TEXT NOT NULL, aan TEXT NOT NULL,
      onderwerp TEXT NOT NULL, kaart INTEGER, status TEXT NOT NULL, gedrukt INTEGER NOT NULL, klaar INTEGER, verstuurd_id TEXT, reden TEXT, keren INTEGER NOT NULL DEFAULT 0, gekeken INTEGER, na_kaart INTEGER NOT NULL DEFAULT 0, na_wachter INTEGER NOT NULL DEFAULT 0, na_keren INTEGER NOT NULL DEFAULT 0, dicht TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS verzending_een ON verzending (postvak, concept_id) WHERE status IN ('bezig', 'onzeker', 'verstuurd');
      CREATE INDEX IF NOT EXISTS verzending_draad ON verzending (draad);`);
    return (db = d);
  }
  const aan = function () { try { return io.aan() === true; } catch (e) { return false; } };   // onleesbaar = uit
  const adres = function (x) { const m = /<([^<>]+)>\s*$/.exec(String(x)); return (m ? m[1] : String(x)).trim().toLowerCase(); };
  const magNaar = function (l) { const a = io.alleen ? String(io.alleen() || '').toLowerCase() : ''; return !a || (l.length > 0 && l.every(function (x) { return adres(x) === a; })); };
  const nee = function (status, reden, erbij) { return { status, j: Object.assign({ ok: false, reden, fout: ZIN[reden] }, erbij) }; };
  const zet = function (id, o) { const k = Object.keys(o); open().prepare('UPDATE verzending SET ' + k.map(function (x) { return x + ' = ?'; }).join(', ') + ' WHERE id = ?').run(...k.map(function (x) { return o[x]; }), id); };
  const laatste = function (pv, cid) { return open().prepare('SELECT * FROM verzending WHERE postvak = ? AND concept_id = ? ORDER BY id DESC LIMIT 1').get(pv, cid); };
  const eigenVan = function (w) { for (const pv of POSTVAKKEN) { const c = io.eigen(pv, w); if (c) return c; } return null; };
  // Eén regel per gesprek voor de app; null = niets tonen
  function vorm(v) {
    if (v.status === 'verstuurd') return { stand: 'verstuurd', op: new Date(v.klaar).toISOString(), zin: 'Verstuurd om ' + klok(v.klaar), kaarten: JSON.parse(v.dicht || '[]') };
    if (v.status === 'onzeker') return { stand: 'onzeker', zin: ZIN[v.reden] || ZIN.onzeker };
    if (v.status === 'bezig') return { stand: 'bezig', zin: 'Wordt verstuurd…' };
    return null;
  }
  function stand(draad) {
    if (!ID.test(String(draad))) return null;
    const c = eigenVan({ draad: String(draad) }), v = c ? laatste(c.postvak, c.concept_id) : open().prepare('SELECT * FROM verzending WHERE draad = ? ORDER BY id DESC LIMIT 1').get(String(draad));
    const basis = { draad: String(draad), concept_id: c ? c.concept_id : v && v.concept_id, postvak: c ? c.postvak : v && v.postvak }, s = v && vorm(v);
    if (s) return Object.assign(basis, s);
    if (!c || !aan() || dood.has(c.concept_id) || !magNaar(ontvangers([c.aan || '', c.cc || ''])) || (c.uitkomst && !(v && v.status === 'mislukt'))) return null;   // uitkomst = gemeten: al verstuurd of weggegooid
    return Object.assign(basis, { stand: 'kan', zin: v && v.status === 'mislukt' ? ZIN[v.reden] || ZIN.niet_weg : undefined });
  }
  function lijst(draden) { return Array.from(new Set(draden)).slice(0, 20).map(stand).filter(Boolean); }
  const vraag = async function (pv, body) { try { const a = await io.luik(pv, body); return a && isObj(a.j) ? a : { status: a && a.status || 0, j: {} }; } catch (e) { io.fout('mail-versturen', e); return { status: 0, j: {} }; } };

  async function toon(concept_id, apparaat) {
    if (!aan()) return nee(409, 'uit');
    const c = CID.test(String(concept_id || '')) ? eigenVan({ id: String(concept_id) }) : null;
    if (!c) return nee(404, 'geen_eigen');
    const v = laatste(c.postvak, c.concept_id); if (v && vorm(v)) return nee(409, 'al', { nu: stand(v.draad) });
    let a = null;
    for (let k = 0; k < 2; k++) { a = await vraag(c.postvak, { opdracht: 'lees', concept_id: c.concept_id }); if (a.status !== 200 || a.j.ok === true || a.j.reden !== 'lezen') break; }   // alleen lezen: een tweede keer mag
    const j = a.j;
    if (a.status === 200 && j.reden === 'geen_concept') dood.add(c.concept_id);   // zelf al verstuurd of weggegooid: de knop komt niet terug
    if (a.status !== 200 || j.ok !== true) return nee(j.reden === 'geen_concept' || j.reden === 'te_groot' ? 409 : 502, ['geen_concept', 'te_groot'].includes(j.reden) ? j.reden : 'lezen');
    if (!ID.test(String(j.bericht_id || '')) || !ID.test(String(j.thread_id || '')) || !/^[0-9a-f]{64}$/.test(String(j.sha || ''))) return nee(502, 'lezen');
    const w = weergave(j, io.tekst), t = nu(), id = toeval(), heeft = w.aan.length + w.cc.length + w.bcc.length > 0;
    if (heeft && !magNaar(w.aan.concat(w.cc, w.bcc))) return nee(409, 'proef');
    for (const [k, x] of getoond) if (t - x.op > TOON_MS) getoond.delete(k);
    if (heeft) getoond.set(id, { op: t, apparaat: String(apparaat), postvak: c.postvak, concept_id: c.concept_id, draad: j.thread_id, bericht_id: j.bericht_id, sha: j.sha, merk: merk(w), aan: w.aan.concat(w.cc, w.bcc).join(', '), onderwerp: w.onderwerp });
    const let_op = [];
    if (/\[\s*(?:nog\s+)?(?:in\s+te\s+vullen|invullen)/i.test(w.tekst + ' ' + w.onderwerp)) let_op.push('Er staat nog iets om in te vullen.');
    if (/\b(?:bijlage|bijgaand|bijgevoegd)\b/i.test(plat(w.tekst.split(/\n(?:Op|On) .{0,200}(?:schreef|wrote)/)[0])) && !w.bijlagen.length) let_op.push('De tekst noemt een bijlage, maar er hangt niets aan.');
    if (!w.onderwerp) let_op.push('Er staat geen onderwerp in.');
    return { status: 200, j: { ok: true, toon: heeft ? id : null, sha: j.sha, postvak: c.postvak, draad: j.thread_id, mail: w, let_op, fout: heeft ? undefined : ZIN.geen_ontvanger } };
  }

  // d = { toon, sha, kaart }; b = { apparaat, vers() → moment van de vingerafdruk of 0, verbruik() }
  async function stuur(d, b) {
    if (!aan()) return nee(409, 'uit');
    const id = String(d && d.toon || ''), x = HEX32.test(id) ? getoond.get(id) : null;
    if (!x || x.apparaat !== String(b.apparaat) || x.sha !== d.sha || nu() - x.op > TOON_MS) return nee(409, 'verlopen', { opnieuw: true });
    if (!magNaar(ontvangers([x.aan]))) return nee(409, 'proef');
    const vers = Number(b.vers()) || 0;
    if (!vers || vers <= x.op) return { status: 403, j: { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true } };   // een vingerafdruk van vóór het tonen hoort bij iets anders
    if (open().prepare("SELECT count(*) n FROM verzending WHERE gedrukt > ? AND status <> 'mislukt'").get(nu() - DAG).n >= DAG_MAX) return nee(429, 'vol');
    b.verbruik(); getoond.delete(id);   // één vingerafdruk en één keer tonen = één verzending; verbruikt vóór de eerste await
    let rij = 0;
    try { rij = Number(open().prepare("INSERT INTO verzending (postvak, concept_id, draad, bericht_id, sha, merk, aan, onderwerp, kaart, status, gedrukt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'bezig', ?)")
      .run(x.postvak, x.concept_id, x.draad, x.bericht_id, x.sha, x.merk, x.aan.slice(0, 2000), x.onderwerp.slice(0, 500), Number.isInteger(d.kaart) && d.kaart > 0 ? d.kaart : null, nu()).lastInsertRowid); }
    catch (e) { if (/UNIQUE/i.test(String(e && e.message))) return nee(409, 'al', { nu: stand(x.draad) }); throw e; }
    const pas = toeval(), t = nu();
    for (const [k, p] of passen) if (t - p.op > PAS_MS) passen.delete(k);
    passen.set(pas, { op: t, s: JSON.stringify([x.concept_id, x.bericht_id, x.sha]) });
    let a;
    try { a = await vraag(x.postvak, { opdracht: 'verstuur', concept_id: x.concept_id, thread_id: x.draad, bericht_id: x.bericht_id, sha: x.sha, pas }); } finally { passen.delete(pas); }
    const j = a.j, r = open().prepare('SELECT * FROM verzending WHERE id = ?').get(rij);
    if (r.status !== 'bezig' && r.status !== 'onzeker') return antwoord(rij);   // het nakijken was eerder klaar
    if (a.status === 200 && j.ok === true && j.verstuurd === true && ID.test(String(j.verstuurd_id || '')) && j.in_verzonden === true) await weg(r, String(j.verstuurd_id));
    else if (a.status === 401 || a.status === 400 || (a.status === 200 && j.ok === false && j.verstuurd === false)) {
      // aantoonbaar vóór het versturen gestopt: het concept staat er nog en David mag opnieuw
      const reden = a.status !== 200 ? 'niet_bereikt' : ZIN[j.reden] ? j.reden : 'pas';
      zet(rij, { status: 'mislukt', reden, klaar: nu() }); io.log('mail-versturen niet reden=' + reden + ' postvak=' + x.postvak);
      return nee(409, reden, { opnieuw: reden === 'veranderd' || undefined });
    } else { zet(rij, { status: 'onzeker', reden: 'onzeker', verstuurd_id: ID.test(String(j.verstuurd_id || '')) ? String(j.verstuurd_id) : null }); io.log('mail-versturen onzeker postvak=' + x.postvak); }
    return antwoord(rij);
  }
  function antwoord(rij) {
    const v = open().prepare('SELECT * FROM verzending WHERE id = ?').get(rij), s = vorm(v);
    if (!s) return nee(409, ZIN[v.reden] ? v.reden : 'niet_weg');
    return { status: 200, j: { ok: true, nu: Object.assign({ draad: v.draad, concept_id: v.concept_id, postvak: v.postvak }, s) } };
  }
  async function weg(r, verstuurd_id) {
    zet(r.id, { status: 'verstuurd', reden: null, klaar: nu(), verstuurd_id });
    io.log('mail-versturen verstuurd postvak=' + r.postvak);
    await naWerk(open().prepare('SELECT * FROM verzending WHERE id = ?').get(r.id));
  }
  // Kaart dicht en mailwachter laten weten: pas na "verstuurd", herhaalbaar, raakt de verzending nooit
  async function naWerk(v) {
    let u = {};
    try { u = await io.na(Object.assign({ om: klok(v.klaar) }, v)) || {}; } catch (e) { io.fout('mail-versturen-na', e); }
    zet(v.id, { na_kaart: u.kaart ? 1 : v.na_kaart, na_wachter: u.wachter ? 1 : v.na_wachter, dicht: JSON.stringify(Array.from(new Set(JSON.parse(v.dicht || '[]').concat(u.dicht || [])))), na_keren: v.na_keren + 1 });
  }
  async function kijk(r) {
    zet(r.id, { keren: r.keren + 1, gekeken: nu() });
    const a = await vraag(r.postvak, { opdracht: 'kijk', concept_id: r.concept_id, thread_id: r.draad, sinds: r.gedrukt - MARGE_MS }), j = a.j;
    const v = open().prepare('SELECT * FROM verzending WHERE id = ?').get(r.id);
    if (v.status !== 'onzeker') return;
    const eind = v.keren >= KIJK_NA.length;
    if (a.status !== 200 || j.ok !== true || !Array.isArray(j.verzonden)) { if (eind) zet(r.id, { reden: 'onzeker_blind' }); return; }
    const hit = j.concept === 'weg' && j.verzonden.find(function (m) { return isObj(m) && ID.test(String(m.id || '')) && ((v.verstuurd_id && m.id === v.verstuurd_id) || merk(weergave(m, io.tekst)) === v.merk); });
    if (hit) return weg(v, String(hit.id));
    if (j.concept === 'staat' && nu() - v.gedrukt >= ZEKER_NIET_MS) { zet(r.id, { status: 'mislukt', reden: 'niet_weg', klaar: nu() }); io.log('mail-versturen niet weggegaan postvak=' + v.postvak); return; }
    if (eind) zet(r.id, { reden: j.concept === 'weg' ? 'onzeker_eind' : 'onzeker' });
  }
  async function tik() {
    if (bezigTik) return 0;
    bezigTik = true; let n = 0;
    try {
      const d = open(), t = nu();
      d.prepare("UPDATE verzending SET status = 'onzeker', reden = 'onzeker' WHERE status = 'bezig' AND gedrukt < ?").run(t - BEZIG_MS);   // herstart halverwege
      for (const r of d.prepare("SELECT * FROM verzending WHERE status = 'onzeker' AND keren < ? ORDER BY id").all(KIJK_NA.length)) if (t - r.gedrukt >= KIJK_NA[r.keren]) { n++; await kijk(r); }
      for (const r of d.prepare("SELECT * FROM verzending WHERE status = 'verstuurd' AND (na_kaart = 0 OR na_wachter = 0) AND na_keren < ? AND klaar > ?").all(NA_MAX, t - DAG)) if (t - r.klaar >= r.na_keren * r.na_keren * 20000) await naWerk(r);
      if (t - laatstOpruim > 3600000) { laatstOpruim = t; d.prepare("DELETE FROM verzending WHERE gedrukt < ? AND status <> 'bezig'").run(t - BEWAAR_MS); }   // het concept zelf vergeet de pod na 30 dagen
    } catch (e) { io.fout('mail-versturen', e); }
    finally { bezigTik = false; }
    return n;
  }
  // n8n vraagt vlak vóór het versturen: hoort deze pas bij precies dit concept? Een getoetste pas is op, ook bij nee.
  function pasToets(d) {
    const p = d && HEX32.test(String(d.pas || '')) ? passen.get(d.pas) : null; if (p) passen.delete(d.pas);
    return { ok: !!p && aan() && nu() - p.op <= PAS_MS && p.s === JSON.stringify([d.concept_id, d.bericht_id, d.sha]) };
  }
  function health() { try { const u = {}; for (const r of open().prepare('SELECT status, count(*) n FROM verzending WHERE gedrukt > ? GROUP BY 1').all(nu() - 30 * DAG)) u[r.status] = r.n; return { aan: aan(), d30: u }; } catch (e) { return { fout: true }; } }
  return { lijst, stand, toon, stuur, tik, pasToets, health, _db: open };
}
module.exports = { maak, weergave, merk, ontvangers, kopTekst, REGISTER_RIJ, ZIN, DAG_MAX };
