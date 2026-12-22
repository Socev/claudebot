'use strict';
/*
 * mail-post.js — het concept met het getekende stuk in één keer terugmailen, op Davids knop in Gmail (wv4963 § D; Codex-ontwerpreview MOET 2 verwerkt).
 *
 * STAAT UIT tot Davids Ja met vingerafdruk: registerrij gmail-getekend-versturen op aan ÉN /opt/data/gmail-opdracht/post.json {"workflow"} ÉN die n8n-workflow actief. Eén ervan mist =
 * de knop is er niet en er kan niets weg.
 * WAT. Alleen privé, alleen een concept dat Socev na een voorstel "teken" in dat gesprek zette. Bij de druk leest n8n het concept: het bericht-id (Gmail geeft bij elke bewerking een nieuw id),
 * ontvangers en de vingerafdruk van de bijlagen. Kloppen moet: hetzelfde gesprek, alleen ontvangers die al in dat gesprek zaten, geen bcc, precies het stuk dat de pod tekende, niets meer
 * in te vullen. Daarna 10 minuten Terugdraaien. Dan één aanroep: n8n toetst alles opnieuw en verstuurt precies de gelezen, onveranderlijke berichtversie (raw), niet "wat er dan staat".
 * Paste David het concept intussen aan, dan gaat er niets weg en staat dat erbij. Onduidelijk antwoord = onzeker, nooit vanzelf opnieuw. Hooguit 10 per dag, één per gesprek tegelijk.
 */
const REGISTER_RIJ = 'gmail-getekend-versturen';
const BEDENK_MS = 10 * 60000, DAG_MAX = 10, VAST_MS = 5 * 60000, DAG = 86400000;
const ID = /^[0-9a-f]{12,24}$/, CONCEPT = /^r-?[0-9]{5,25}$/, ADRES = /^[^\s@<>",;]{1,80}@[^\s@<>",;]{1,190}$/;

function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function kort(s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
/*
 * o = { db() → opdracht.sqlite, nu, fout(soort, e), regel(tekst), io: { register() → registerrij|null, workflow() → id|'', rij(postvak, draad, nr) → voorstelRij|null (gmail-opdracht.js),
 *   concept(draad, sinds) → { concept_id }|null (conceptregister), deelnemers(draad) → Promise<[adres]>, stuur(wf, body) → Promise<{ status, j }> } }
 */
function maak(o) {
  const nu = o.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); }, io = o.io;
  let klaar = null, bezig = false;
  const drukt = new Set();
  function db() {
    const d = o.db();
    if (klaar !== d) {
      d.exec(`CREATE TABLE IF NOT EXISTS post (id INTEGER PRIMARY KEY, nr INTEGER NOT NULL, draad TEXT NOT NULL, concept_id TEXT NOT NULL, message_id TEXT NOT NULL, aan TEXT NOT NULL, sha_b64 TEXT NOT NULL,
        status TEXT NOT NULL, gemaakt TEXT NOT NULL, stuur_na TEXT NOT NULL, klaar TEXT, fout TEXT, verstuurd_id TEXT);
        CREATE UNIQUE INDEX IF NOT EXISTS post_een ON post (draad) WHERE status IN ('wacht', 'bezig');`);
      klaar = d;
    }
    return d;
  }
  function wf() { try { const w = String(io.workflow() || ''); return /^[A-Za-z0-9]{8,40}$/.test(w) ? w : ''; } catch (e) { return ''; } }
  function aan() { try { const r = io.register(); return !!(r && r.id === REGISTER_RIJ && r.status === 'aan' && wf()); } catch (e) { return false; } }   // onleesbaar = uit
  const laatste = function (draad, nr) { return db().prepare('SELECT * FROM post WHERE draad = ? AND nr = ? ORDER BY id DESC LIMIT 1').get(String(draad), nr); };
  // Voor de extensie: wat kan of loopt er bij deze voorstelrij? null = niets tonen (ook als het uit staat)
  function stand(postvak, r) {
    if (postvak !== 'prive' || !r || !r.stuk) return null;
    const p = laatste(r.draad, r.nr);
    if (p && p.status !== 'terug' && !(p.status === 'mislukt' && aan())) return { nr: r.nr, id: p.id, stand: p.status, stuur_na: p.stuur_na, aan: JSON.parse(p.aan), fout: p.fout || null };
    if (!aan() || r.status !== 'concept') return null;
    return { nr: r.nr, stand: 'kan', fout: p && p.status === 'mislukt' ? p.fout : null };
  }
  const nee = function (st, t) { return { status: st, j: { ok: false, fout: t } }; };
  async function druk(postvak, draad, nr) {
    if (postvak !== 'prive') return nee(400, 'versturen kan alleen vanuit je privé-Gmail');
    if (!aan()) return nee(409, 'versturen staat uit; verstuur het concept zelf in Gmail');
    const r = io.rij(postvak, draad, nr);
    if (!r || !r.stuk || r.status !== 'concept') return nee(409, 'er staat geen concept met een getekend stuk klaar');
    if (db().prepare("SELECT 1 FROM post WHERE draad = ? AND status IN ('wacht', 'bezig', 'verstuurd', 'onzeker') AND nr = ?").get(draad, r.nr)) return { status: 200, j: { ok: true, al: true } };
    if (db().prepare("SELECT count(*) n FROM post WHERE gemaakt >= ? AND status != 'terug'").get(iso(nu() - DAG)).n >= DAG_MAX) return nee(429, 'vandaag al ' + DAG_MAX + ' keer; verstuur deze zelf');
    if (drukt.has(draad)) return { status: 200, j: { ok: true, al: true } };
    drukt.add(draad);
    try {
      const c = io.concept(draad, r.gestart);
      if (!c || !CONCEPT.test(String(c.concept_id || ''))) return nee(409, 'het concept is niet terug te vinden; verstuur het zelf in Gmail');
      let x = null, mee = [];
      try { x = await io.stuur(wf(), { opdracht: 'stand', concept_id: c.concept_id, thread_id: draad }); mee = (await io.deelnemers(draad)).map(function (a) { return String(a).toLowerCase(); }); } catch (e) { o.fout('mail-post', e); }
      const j = x && x.status === 200 && isObj(x.j) ? x.j : null;
      if (!j || j.uitkomst !== 'stand') return nee(502, j && j.fout ? kort(j.fout, 160) : 'het concept was niet te lezen; er is niets verstuurd');
      const naar = (Array.isArray(j.aan) ? j.aan : []).map(function (a) { return String(a).toLowerCase(); });
      if (!ID.test(String(j.message_id || '')) || !naar.length || !naar.every(function (a) { return ADRES.test(a); })) return nee(409, 'de ontvangers van het concept zijn niet te lezen');
      if (j.bcc) return nee(409, 'er staat een bcc in het concept; verstuur het zelf');
      const vreemd = naar.filter(function (a) { return !mee.includes(a); });
      if (vreemd.length) return nee(409, kort(vreemd[0], 80) + ' zat nog niet in dit gesprek; verstuur het zelf');
      if (j.open) return nee(409, 'in het concept staat nog iets om in te vullen');
      if (!Array.isArray(j.sha_b64) || j.sha_b64.length !== 1 || j.sha_b64[0] !== r.stuk.sha_b64) return nee(409, 'aan het concept hangt niet precies het getekende stuk');
      const n = Number(db().prepare("INSERT OR IGNORE INTO post (nr, draad, concept_id, message_id, aan, sha_b64, status, gemaakt, stuur_na) VALUES (?, ?, ?, ?, ?, ?, 'wacht', ?, ?)")
        .run(r.nr, draad, c.concept_id, String(j.message_id), JSON.stringify(naar), r.stuk.sha_b64, iso(), iso(nu() + BEDENK_MS)).changes);
      if (!n) return nee(409, 'er wacht in dit gesprek al een verzending');
      o.regel('mail-post klaargezet nr=' + r.nr);
      return { status: 200, j: { ok: true, stuur_na: iso(nu() + BEDENK_MS) } };
    } finally { drukt.delete(draad); }
  }
  function terug(draad, id) {
    const n = Number(db().prepare("UPDATE post SET status = 'terug', klaar = ? WHERE id = ? AND draad = ? AND status = 'wacht'").run(iso(), Number(id) || 0, String(draad)).changes);
    if (n) o.regel('mail-post teruggedraaid');
    return { status: 200, j: { ok: true, terug: n, te_laat: n ? 0 : 1 } };
  }
  async function tik() {
    if (bezig) return 0;
    bezig = true;
    let n = 0;
    try {
      const d = db(), eind = function (id, st, extra) { extra = extra || {}; d.prepare("UPDATE post SET status = ?, klaar = ?, fout = ?, verstuurd_id = ? WHERE id = ? AND status IN ('wacht', 'bezig')").run(st, iso(), extra.fout ? kort(extra.fout, 200) : null, extra.verstuurd_id || null, id); };
      for (const p of d.prepare("SELECT * FROM post WHERE status = 'bezig'").all()) if (nu() - Date.parse(p.klaar || p.stuur_na) > VAST_MS) eind(p.id, 'onzeker', { fout: 'de pod viel stil tijdens het versturen' });
      for (const p of d.prepare("SELECT * FROM post WHERE status = 'wacht' AND stuur_na <= ? ORDER BY id").all(iso())) {
        if (!aan()) { eind(p.id, 'mislukt', { fout: 'versturen staat uit' }); continue; }
        if (nu() - Date.parse(p.stuur_na) > 60 * 60000) { eind(p.id, 'mislukt', { fout: 'te laat: druk opnieuw of verstuur het zelf' }); continue; }   // pod lag plat: niet uren later alsnog
        if (Number(d.prepare("UPDATE post SET status = 'bezig', klaar = ? WHERE id = ? AND status = 'wacht'").run(iso(), p.id).changes) !== 1) continue;
        let x = null;
        try { x = await io.stuur(wf(), { opdracht: 'door', concept_id: p.concept_id, thread_id: p.draad, message_id: p.message_id, aan: JSON.parse(p.aan), sha_b64: p.sha_b64 }); } catch (e) { o.fout('mail-post', e); }
        const j = x && isObj(x.j) ? x.j : {};
        if (x && x.status === 200 && j.uitkomst === 'verstuurd' && ID.test(String(j.verstuurd_id || ''))) { eind(p.id, 'verstuurd', { verstuurd_id: j.verstuurd_id }); n++; }
        else if (x && ((x.status === 200 && j.uitkomst === 'mislukt') || [400, 401, 404].includes(x.status))) eind(p.id, 'mislukt', { fout: j.fout || 'niet verstuurd' });
        else eind(p.id, 'onzeker', { fout: 'geen duidelijk antwoord' });
        o.regel('mail-post ' + d.prepare('SELECT status FROM post WHERE id = ?').get(p.id).status);
      }
      d.prepare("DELETE FROM post WHERE gemaakt < ? AND status NOT IN ('wacht', 'bezig')").run(iso(nu() - 60 * DAG));
    } catch (e) { o.fout('mail-post', e); }
    finally { bezig = false; }
    return n;
  }
  function health() { try { const u = {}; for (const r of db().prepare('SELECT status, count(*) n FROM post WHERE gemaakt >= ? GROUP BY 1').all(iso(nu() - DAG))) u[r.status] = r.n; return { aan: aan(), u24: u }; } catch (e) { return { fout: true }; } }
  return { stand, druk, terug, tik, health, aan };
}
module.exports = { maak, REGISTER_RIJ, BEDENK_MS };
