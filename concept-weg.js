'use strict';
/*
 * concept-weg.js — een concept van Socev weghalen op Davids druk, en binnen een dag terugzetten (wv5087, het Socev-lint stap 6; plan vault
 * "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 3 en § 7; David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen").
 *
 * WAAROM. Een concept dat niet klopt kon David alleen zelf openen en weggooien. Nu staat er Terugdraaien bij, in Socev deed en bij de mail zelf.
 * GRENZEN. Alleen Socevs eigen concept (concept-leer.js bewaarde het, met het bericht-id dat Gmail het gaf) en alleen als dat bericht-id nog hetzelfde is: elke bewerking, ook een kleine, geeft een
 * nieuw id. Kent de pod het id niet, of wijkt er iets af, dan blijft het staan en staat er waarom. Vooraf komt er een ruwe kopie op de pod (30 dagen, 0600, met controlesom); zonder kopie gaat er
 * niets weg. n8n (AI - Socev-lint in Gmail, één workflow per postvak) toetst alles nog eens vlak voor het weghalen en kan alleen dit ene concept-id weghalen. Nooit versturen, nooit een mail weghalen.
 * SCHAKELAAR = registerrij mailconcept-weghalen op aan (toestemmingen.json) én een workflow in spoor.json; anders bestaat de knop niet.
 * Onzeker (geen duidelijk antwoord) wordt één keer nagekeken; is het dan nog niet duidelijk, dan staat dat er.
 *
 * io = { dir, nu(), fout(soort, e), log(regel), aan() → bool, concept (concept-leer.js: eigen, weggehaald, bewaar), luik(postvak, body) → Promise<{ status, j }>,
 *   register(regel) (conceptregister), weg(postvak, draad), terug(postvak, draad) (de opdracht van de knop en de lijstjes bijwerken) }
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const REGISTER_RIJ = 'mailconcept-weghalen', DAG = 86400000, BEWAAR_MS = 30 * DAG, TERUG_MS = DAG, BEZIG_MS = 5 * 60000;
const RAW_MAX = 15 * 1024 * 1024;   // tekens base64: de webhook van n8n neemt 16 MiB aan, en wat niet terug kan gaat ook niet weg
const ID = /^[0-9a-f]{12,24}$/, CID = /^r-?[0-9]{5,25}$/;
const ZIN = {
  uit: 'Weghalen staat nog uit; open het concept in Gmail en gooi het weg.',
  geen_eigen: 'Socev kent dit concept niet (meer); gooi het zelf weg in Gmail.',
  onbekend: 'Socev kan niet vaststellen dat je er niets aan veranderde; gooi het zelf weg in Gmail.',
  bewerkt: 'Er is iets aan het concept veranderd, dus Socev blijft eraf. Gooi het zelf weg in Gmail.',
  meer_concepten: 'Er staan meer concepten in dit gesprek; Socev blijft eraf. Gooi het zelf weg in Gmail.',
  geen_concept: 'Het concept staat er niet meer: verstuurd of weggegooid.',
  te_groot: 'De bijlagen zijn te groot om later terug te kunnen zetten; gooi het zelf weg in Gmail.',
  loopt: 'Socev is hier al mee bezig.',
  lezen: 'Het concept was nu niet te lezen; er is niets veranderd. Probeer het zo nog eens.',
  kopie: 'De kopie op de pod lukte niet; er is niets veranderd.',
  mislukt: 'Weghalen lukte niet; het concept staat er nog.',
  onzeker: 'Onzeker of het concept weg is; kijk onder de mail.',
  onzeker_opnieuw: 'Onzeker of het concept weg is. Druk nog eens, dan kijkt Socev opnieuw.',
  te_laat: 'Terugzetten kan een dag lang; die is voorbij.',
  weg_onbekend: 'Dit concept is niet door Socev weggehaald.',
  bestaand: 'Er staat al een ander concept in dit gesprek; verstuur dat eerst of gooi het weg.',
  terug_mislukt: 'Terugzetten lukte niet; probeer het zo nog eens.',
  terug_onzeker: 'Onzeker of het concept er weer staat; kijk onder de mail.'
};
const isObj = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };

function maak(io) {
  const nu = io.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); }, map = path.join(io.dir, 'weg');
  let db = null, laatstOpruim = 0;
  const bezig = new Set();
  function open() {
    if (db) return db;
    const { DatabaseSync } = require('node:sqlite'), f = path.join(io.dir, 'concept-weg.sqlite');
    fs.mkdirSync(map, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(f); try { fs.chmodSync(f, 0o600); } catch (e) { /* ander bestandssysteem */ }
    db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;');
    // status: bezig → weg | mislukt | onzeker; daarna terug_bezig → terug | weg | terug_onzeker. Geen mailtekst: die staat in de kopie en in concept-leer.
    db.exec(`CREATE TABLE IF NOT EXISTS weg (id INTEGER PRIMARY KEY, postvak TEXT NOT NULL, concept_id TEXT NOT NULL, draad TEXT NOT NULL, gemaakt TEXT NOT NULL, gedrukt TEXT NOT NULL, status TEXT NOT NULL,
      reden TEXT, weg_op TEXT, sha TEXT, tekens INTEGER, terug_op TEXT, nieuw_id TEXT, nieuw_draad TEXT); CREATE INDEX IF NOT EXISTS weg_draad ON weg (postvak, draad)`);
    return db;
  }
  const kopiePad = function (id) { return path.join(map, id + '.b64'); };
  const aan = function () { try { return io.aan() === true; } catch (e) { return false; } };
  const nee = function (reden) { return { status: 409, j: { ok: false, reden, fout: ZIN[reden] } }; };
  const vraag = async function (pv, body) { try { const a = await io.luik(pv, body); return a && isObj(a.j) ? a : { status: a && a.status || 0, j: {} }; } catch (e) { io.fout('concept-weg', e); return { status: 0, j: {} }; } };
  // De laatste poging die telt; een mislukte (er is dan niets veranderd) mag een eerdere met een kopie nooit verbergen (Codex MOET 2)
  const rijVan = function (pv, concept_id, gemaakt) { return open().prepare('SELECT * FROM weg WHERE postvak = ? AND concept_id = ? AND gemaakt = ? AND status <> \'mislukt\' ORDER BY id DESC LIMIT 1').get(pv, concept_id, gemaakt) || null; };
  const zet = function (id, o) { const k = Object.keys(o); open().prepare('UPDATE weg SET ' + k.map(function (x) { return x + ' = ?'; }).join(', ') + ' WHERE id = ?').run(...k.map(function (x) { return o[x]; }), id); };
  /*
   * Wat er bij dit gesprek (of dit concept) kan: null = niets te zeggen (staat uit, of geen concept van Socev); { kan: id } = Terugdraaien; { weg: op, her: id | null } = weggehaald, her = kan nog terug;
   * { bezig: true }; { kan, onzeker: zin } = een vorige druk gaf geen duidelijk antwoord, nog eens drukken kijkt opnieuw; { niet: zin } = het staat er, maar Socev blijft eraf. Alleen uit de eigen gegevens: of David er iets aan veranderde ziet Gmail pas bij de druk.
   */
  function stand(pv, draad) {
    const c = io.concept.eigen(pv, { draad }), d = open(), l = d.prepare("SELECT * FROM weg WHERE postvak = ? AND (draad = ? OR nieuw_draad = ?) AND status NOT IN ('mislukt', 'terug') ORDER BY id DESC LIMIT 1").get(pv, draad, draad);
    if (l && !(c && c.aangemaakt > l.gemaakt)) {   // een nieuwer concept in dit gesprek telt zwaarder dan wat eerder wegging
      if (l.status === 'weg') return { weg: l.weg_op, concept: l.concept_id, gemaakt: l.gemaakt, her: aan() && nu() - Date.parse(l.weg_op) < TERUG_MS ? l.concept_id : null };
      if (l.status === 'terug_bezig') return nu() - Date.parse(l.terug_op) < BEZIG_MS ? { bezig: true, concept: l.concept_id, gemaakt: l.gemaakt } : { niet: ZIN.terug_onzeker, concept: l.concept_id, gemaakt: l.gemaakt };
      if (l.status === 'terug_onzeker') return { niet: ZIN.terug_onzeker, concept: l.concept_id, gemaakt: l.gemaakt };
      if (l.status === 'bezig' && nu() - Date.parse(l.gedrukt) < BEZIG_MS) return { bezig: true, concept: l.concept_id, gemaakt: l.gemaakt };
      if (aan() && c && c.concept_id === l.concept_id) return { kan: l.concept_id, onzeker: ZIN.onzeker_opnieuw, concept: l.concept_id, gemaakt: l.gemaakt };   // onzeker, of de pod herstartte halverwege
    }
    if (!c || !aan()) return null;
    const b = { concept: c.concept_id, gemaakt: c.aangemaakt };
    if (c.uitkomst) return null;   // verstuurd of weggegooid, gemeten
    const m = d.prepare("SELECT reden FROM weg WHERE postvak = ? AND concept_id = ? AND gemaakt = ? AND status = 'mislukt' ORDER BY id DESC LIMIT 1").get(pv, c.concept_id, c.aangemaakt);
    if (m && m.reden === 'geen_concept') return null;   // bij een eerdere druk gezien: verstuurd of weggegooid
    if (m && m.reden === 'bewerkt') return Object.assign(b, { niet: ZIN.bewerkt });
    return Object.assign(b, ID.test(String(c.bericht_id || '')) ? { kan: c.concept_id } : { niet: ZIN.onbekend });
  }
  const isWeg = function (pv, draad) { const s = stand(pv, draad); return !!(s && s.weg); };
  const wat = function (c) { let n = []; try { n = JSON.parse(c.bijlage_namen || '[]'); } catch (e) { n = []; } return { concept_id: c.concept_id, thread_id: c.draad, verwacht_bericht_id: c.bericht_id, verwacht_tekst: c.tekst, verwacht_aan: c.aan || '', verwacht_cc: c.cc || '', verwacht_onderwerp: c.onderwerp || '', verwacht_bijlagen: Array.isArray(n) ? n : [] }; };
  const REDEN = { geen_concept: 'geen_concept', bewerkt: 'bewerkt', meer_concepten: 'meer_concepten' };

  async function weg(pv, id) {
    if (!aan()) return nee('uit');
    const c = CID.test(String(id || '')) ? io.concept.eigen(pv, { id }) : null;
    if (!c) return nee('geen_eigen');
    if (!ID.test(String(c.bericht_id || ''))) return nee('onbekend');
    const oud = rijVan(pv, c.concept_id, c.aangemaakt), sleutel = pv + ' ' + c.draad;   // per gesprek: weghalen en terugzetten lopen nooit door elkaar
    if (oud && (oud.status === 'weg' || oud.status === 'terug')) return { status: 200, j: { ok: true, al: true } };
    if (bezig.has(sleutel) || (oud && oud.status === 'bezig' && nu() - Date.parse(oud.gedrukt) < BEZIG_MS)) return nee('loopt');
    bezig.add(sleutel);
    try { return await werk(pv, c, oud); } finally { bezig.delete(sleutel); }
  }
  async function werk(pv, c, oud) {
    const d = open(), w = wat(c);
    // Een vorige poging die halverwege bleef (herstart, time-out) heeft al een kopie: staat het concept er niet meer, dan ging hij toen weg
    const eerder = oud && ['bezig', 'onzeker'].includes(oud.status) && oud.sha ? oud : null;
    const k = await vraag(pv, Object.assign({ opdracht: 'kopie' }, w));
    if (k.status !== 200 || k.j.ok !== true) {
      if (k.j.reden === 'geen_concept' && eerder) return klaar(pv, c, eerder.id);
      const r = REDEN[k.j.reden] || 'lezen';
      if (io.log) io.log('concept-weg niet reden=' + r + ' postvak=' + pv);
      tel(pv, c, r); return nee(r);
    }
    const raw = typeof k.j.raw === 'string' ? k.j.raw : '';
    if (raw.length > RAW_MAX) { tel(pv, c, 'te_groot'); return nee('te_groot'); }
    if (raw.length < 40 || k.j.bericht_id !== c.bericht_id || !/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) return nee('kopie');
    const id = Number(d.prepare("INSERT INTO weg (postvak, concept_id, draad, gemaakt, gedrukt, status, tekens) VALUES (?, ?, ?, ?, ?, 'bezig', ?)").run(pv, c.concept_id, c.draad, c.aangemaakt, iso(), raw.length).lastInsertRowid), sha = crypto.createHash('sha256').update(raw).digest('hex');
    try {   // eerst de kopie echt op schijf en teruggelezen, dan pas weg
      const f = fs.openSync(kopiePad(id), 'w', 0o600); try { fs.writeSync(f, raw); fs.fsyncSync(f); } finally { fs.closeSync(f); }
      if (crypto.createHash('sha256').update(fs.readFileSync(kopiePad(id))).digest('hex') !== sha) throw new Error('kopie wijkt af');
      zet(id, { sha });
      if (eerder) { kopieWeg(eerder.id); zet(eerder.id, { status: 'mislukt', reden: 'opnieuw' }); }   // het concept staat er aantoonbaar nog, en de nieuwe kopie is binnen
    } catch (e) { io.fout('concept-weg', e); kopieWeg(id); zet(id, { status: 'mislukt', reden: 'kopie' }); return nee('kopie'); }
    const a = await vraag(pv, Object.assign({ opdracht: 'weg' }, w));
    if (a.status === 200 && a.j.ok === true && a.j.weg === true) return klaar(pv, c, id);
    // Uitdrukkelijk nee van voor het weghalen: er is niets gebeurd. Al het andere één keer nakijken.
    const zekerNiet = a.status === 401 || a.status === 400 || (a.status === 200 && a.j.ok === false && a.j.veranderd === false && a.j.reden !== 'geen_concept');
    if (!zekerNiet) {
      const n = await vraag(pv, Object.assign({ opdracht: 'kijk' }, w));
      if (n.status === 200 && n.j.reden === 'geen_concept') return klaar(pv, c, id);
      if (!(n.status === 200 && (n.j.ok === true || n.j.reden === 'bewerkt'))) { zet(id, { status: 'onzeker', reden: 'onduidelijk' }); if (io.log) io.log('concept-weg onzeker postvak=' + pv); return nee('onzeker'); }
    }
    kopieWeg(id);
    const r = REDEN[a.j.reden] || 'mislukt'; zet(id, { status: 'mislukt', reden: r });
    return nee(r);
  }
  function tel(pv, c, reden) { try { open().prepare("INSERT INTO weg (postvak, concept_id, draad, gemaakt, gedrukt, status, reden) VALUES (?, ?, ?, ?, ?, 'mislukt', ?)").run(pv, c.concept_id, c.draad, c.aangemaakt, iso(), reden); } catch (e) { io.fout('concept-weg', e); } }
  function klaar(pv, c, id) {
    zet(id, { status: 'weg', weg_op: iso(), reden: null });
    try { io.concept.weggehaald(c.concept_id); } catch (e) { io.fout('concept-weg', e); }
    try { io.weg(pv, c.draad); } catch (e) { io.fout('concept-weg', e); }
    if (io.log) io.log('concept-weg weg postvak=' + pv);
    return { status: 200, j: { ok: true } };
  }
  const kopieWeg = function (id) { try { fs.rmSync(kopiePad(id), { force: true }); } catch (e) { io.fout('concept-weg', e); } };

  // Terugzetten uit de kopie, een dag lang. Een onduidelijk antwoord wordt nooit herhaald: dan zou er een tweede concept kunnen komen.
  async function terug(pv, id) {
    if (!aan()) return nee('uit');
    const r = CID.test(String(id || '')) ? open().prepare("SELECT * FROM weg WHERE postvak = ? AND concept_id = ? AND status <> 'mislukt' ORDER BY id DESC LIMIT 1").get(pv, String(id)) : null;
    if (!r) return nee('weg_onbekend');
    if (r.status === 'terug') return { status: 200, j: { ok: true, al: true } };
    if (r.status === 'terug_onzeker') return nee('terug_onzeker');
    if (r.status === 'terug_bezig') return nee(nu() - Date.parse(r.terug_op) < BEZIG_MS ? 'loopt' : 'terug_onzeker');
    if (r.status !== 'weg') return nee('weg_onbekend');
    if (nu() - Date.parse(r.weg_op) >= TERUG_MS) return nee('te_laat');
    // Eén tegelijk per gesprek, ook na een onduidelijk antwoord: anders zien twee tabbladen allebei een leeg gesprek en komen er twee concepten (Codex MOET 1)
    const sleutel = pv + ' ' + r.draad, buur = open().prepare("SELECT 1 FROM weg WHERE postvak = ? AND draad = ? AND id <> ? AND status IN ('terug_bezig', 'terug_onzeker') AND terug_op > ?").get(pv, r.draad, r.id, iso(nu() - BEZIG_MS));
    if (bezig.has(sleutel) || buur) return nee('loopt');
    bezig.add(sleutel);
    try { return await zetTerug(pv, r); } finally { bezig.delete(sleutel); }
  }
  async function zetTerug(pv, r) {
    let raw = ''; try { raw = fs.readFileSync(kopiePad(r.id), 'utf8'); } catch (e) { io.fout('concept-weg', e); }
    if (!raw || crypto.createHash('sha256').update(raw).digest('hex') !== r.sha) return nee('terug_mislukt');
    if (Number(open().prepare("UPDATE weg SET status = 'terug_bezig', terug_op = ? WHERE id = ? AND status = 'weg'").run(iso(), r.id).changes) !== 1) return nee('loopt');
    const a = await vraag(pv, { opdracht: 'terugzet', thread_id: r.draad, raw }), j = a.j;
    if (a.status === 200 && j.ok === true && CID.test(String(j.concept_id || '')) && ID.test(String(j.thread_id || ''))) {
      zet(r.id, { status: 'terug', nieuw_id: j.concept_id, nieuw_draad: j.thread_id });
      try {   // het teruggezette concept is weer precies dat van Socev, met een nieuw id: dan kan het ook weer weg
        const c = io.concept.eigen(pv, { id: r.concept_id });
        if (c) {
          let n = []; try { n = JSON.parse(c.bijlage_namen || '[]'); } catch (e) { n = []; }
          io.concept.bewaar({ concept_id: j.concept_id, draad: j.thread_id, postvak: pv, aan: c.aan, cc: c.cc, onderwerp: c.onderwerp, tekst: c.tekst, bron: 'terugzet', bijlagen: c.bijlagen, bijlage_namen: n, bericht_id: j.bericht_id });
          io.register(Object.assign({ aangemaakt: iso(), concept_id: j.concept_id, thread_id: j.thread_id, aan: c.aan, onderwerp: c.onderwerp, hash: crypto.createHash('sha256').update(c.tekst).digest('hex'), tekens: c.tekst.length, bron: 'terugzet', vervangt: r.concept_id }, pv === 'doktersmaten' ? { postvak: pv } : {}, n.length ? { bijlagen: n } : {}));
        }
      } catch (e) { io.fout('concept-weg', e); }
      try { io.terug(pv, r.draad); } catch (e) { io.fout('concept-weg', e); }
      if (io.log) io.log('concept-weg terug postvak=' + pv);
      return { status: 200, j: { ok: true } };
    }
    if (a.status === 400 || a.status === 401 || (a.status === 200 && j.ok === false && j.veranderd === false)) { zet(r.id, { status: 'weg', terug_op: null }); return nee(j.reden === 'bestaand_concept' ? 'bestaand' : 'terug_mislukt'); }
    zet(r.id, { status: 'terug_onzeker' }); if (io.log) io.log('concept-weg terug onzeker postvak=' + pv);
    return nee('terug_onzeker');
  }
  function opruim() {   // hooguit eens per uur: kopieën en rijen van meer dan 30 dagen
    if (nu() - laatstOpruim < 3600000) return 0;
    laatstOpruim = nu(); const d = open(), l = d.prepare('SELECT id FROM weg WHERE gedrukt < ?').all(iso(nu() - BEWAAR_MS));
    for (const r of l) { kopieWeg(r.id); d.prepare('DELETE FROM weg WHERE id = ?').run(r.id); }
    return l.length;
  }
  function health() {   // meet mee hoe vaak David een concept weghaalt, terugzet, en waarom het niet kon
    try { const p = {}; for (const r of open().prepare("SELECT status || CASE WHEN status = 'mislukt' THEN ' ' || coalesce(reden, '') ELSE '' END s, count(*) n FROM weg GROUP BY 1").all()) p[r.s] = r.n; return { aan: aan(), u30: p }; } catch (e) { return { fout: true }; }
  }
  return { stand, isWeg, weg, terug, opruim, health, _db: open, _kopie: kopiePad };
}
module.exports = { maak, REGISTER_RIJ, ZIN, TERUG_MS, RAW_MAX };
