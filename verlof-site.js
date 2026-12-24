'use strict';
// ── verlof.tolgaarde.nl, de weg erheen en terug (wv5067, David 24-12-2026) ──
// WAAROM. De site heeft geen ingang naar de pod: de pod zet het beeld in D1 en haalt daar zelf op wat er teruggaat (de knoppen Negeer en Kijk nu). Zo kan een fout in de
// site of een gestolen inlog nooit bij de pod komen. HOE. tik() elke 20 s: noodstop, lezers (toestemmingenregister, elke minuut, los van alle leesrondes), negeer en kijk.
// zet() schrijft alleen als de inhoud veranderde of een nieuwe dag begon. Alles overschrijft zichzelf; D1 houdt geen eigen geschiedenis bij (Time Travel 30 dagen).
// Uit: bestand /opt/data/verlof/site-uit (de drie rijen verdwijnen en er gebeurt niets meer) of de registerrij uit (dan ziet alleen de eigenaar de site).
// Geen netwerk en geen klok in deze module; server-delen/verlof.js geeft alles mee. Nooit namen of zinnen in een fout. Ontwerp: mk-scripts/verlof-site-2412/ontwerp.md.
const crypto = require('crypto');
const V = require('./verlof.js'), B = require('./verlof-beeld.js');

const REGISTERRIJ = 'verlof-site-cynthia', LEZER = { mail: 'praktijkmanager@huisartsentolgaarde.nl', naam: 'Cynthia' };   // vast adres; een ander adres vraagt een nieuw Ja van David
// zelfde lijst als in de Worker (socev-app verlof/worker.ts)
const D1_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS stand (sleutel TEXT PRIMARY KEY, waarde TEXT NOT NULL, op TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS negeer (nr INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, aan INTEGER NOT NULL, door TEXT NOT NULL, op TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS kijk (id INTEGER PRIMARY KEY CHECK (id = 1), op TEXT NOT NULL, door TEXT NOT NULL, klaar TEXT, uitkomst TEXT)',
  'CREATE TABLE IF NOT EXISTS grens (sleutel TEXT PRIMARY KEY, aantal INTEGER NOT NULL, tot INTEGER NOT NULL)',
];
const ZET = 'INSERT INTO stand (sleutel, waarde, op) VALUES (?1, ?2, ?3) ON CONFLICT (sleutel) DO UPDATE SET waarde = excluded.waarde, op = excluded.op';
const MIN = 60000, KIJK_PAUZE = 2 * MIN, KIJK_DAG = 40, LEZERS_VERS = 60 * MIN, STIL = 30 * MIN;

/*
 * io = {
 *   nu() → ms · vandaag() → jjjj-mm-dd (Amsterdam) · mag() → bool (primair, echte pod, site.json aanwezig) · uit() → bool (noodstop)
 *   d1([{ sql, params }]) → [{ results }] · register() → 'aan' | 'uit' | null · db(fn) → fn(databank)
 *   ververs() → { ok, reden? }  Aurore en artsenrooster lezen (Kijk nu) · fout(naam, e) · box(tekst)  hooguit één per dag
 * }
 */
function maak(io) {
  const st = { schema: false, zet_op: null, dag: null, hash: null, moet: true, tik_op: null, lezers: null, lezers_op: 0, register_op: 0, kijk_op: 0, kijk_dag: null, kijk_n: 0, leeg: false, fout_sinds: 0, geboxt: false, bezig: false };
  const iso = () => new Date(io.nu()).toISOString();
  async function d1(batch) {
    if (!st.schema) { await io.d1(D1_SCHEMA.map((sql) => ({ sql, params: [] }))); st.schema = true; }
    return io.d1(batch);
  }
  // Het beeld naar D1; alleen bij verandering. Geeft true als er geschreven is.
  async function zet() {
    if (!io.mag() || io.uit()) return false;
    st.moet = true;   // mislukt het, dan probeert de volgende tik het opnieuw
    const vandaag = io.vandaag(), { beeld, zinnen } = io.db((db) => B.beeld(db, { vandaag, nu: iso(), fout: (e) => io.fout('verlof-ruil', e) }));
    const hash = crypto.createHash('sha256').update(JSON.stringify([Object.assign({}, beeld, { gemaakt_op: null }), zinnen])).digest('hex');
    if (hash === st.hash) { st.dag = vandaag; st.moet = false; return false; }
    const op = iso();
    await d1([{ sql: ZET, params: ['beeld', JSON.stringify(beeld), op] }, { sql: ZET, params: ['zinnen', JSON.stringify(zinnen), op] }]);
    st.hash = hash; st.dag = vandaag; st.zet_op = op; st.moet = false;
    if (io.uit()) st.leeg = false;   // noodstop tijdens het schrijven: de volgende tik maakt alsnog leeg
    return true;
  }
  // Wie mag kijken: rij aan = haar adres, uit of onleesbaar = leeg. Een wijziging gaat meteen, daarnaast elk uur een verse tijd (de Worker weigert een lijst ouder dan 24 uur).
  async function lezers() {
    if (st.register_op && io.nu() - st.register_op < MIN) return;
    const w = JSON.stringify(io.register() === 'aan' ? [LEZER] : []);
    if (w !== st.lezers || io.nu() - st.lezers_op >= LEZERS_VERS) { await d1([{ sql: ZET, params: ['lezers', w, iso()] }]); st.lezers = w; st.lezers_op = io.nu(); }
    st.register_op = io.nu();
  }
  async function terug() {   // negeer (alleen toevoegen, kopie in de eigen databank) en kijk, in één vraag
    const vanaf = io.db((db) => db.prepare('select coalesce(max(nr), 0) as n from negeer').get().n);
    const [n, k] = await d1([{ sql: 'SELECT nr, id, aan, door, op FROM negeer WHERE nr > ?1 ORDER BY nr LIMIT 500', params: [vanaf] }, { sql: 'SELECT op, door FROM kijk WHERE id = 1 AND klaar IS NULL', params: [] }]);
    const rijen = n.results.filter((r) => Number.isInteger(r.nr) && /^[0-9a-f]{16}$/.test(r.id));
    if (rijen.length) io.db((db) => V.samen(db, () => { const s = db.prepare('insert or ignore into negeer (nr, id, aan, door, op) values (?,?,?,?,?)'); rijen.forEach((r) => s.run(r.nr, r.id, r.aan ? 1 : 0, String(r.door).slice(0, 40), String(r.op).slice(0, 30))); }));
    return k.results[0] || null;
  }
  async function kijk(v) {
    const dag = io.vandaag();
    if (st.kijk_dag !== dag) { st.kijk_dag = dag; st.kijk_n = 0; }
    if (st.kijk_op && io.nu() - st.kijk_op < KIJK_PAUZE) return;   // blijft staan tot het weer mag
    let uitkomst = 'grens';
    if (st.kijk_n < KIJK_DAG) {
      const r = await io.ververs();
      if (!r.ok && r.reden === 'bezig') return;
      st.kijk_op = io.nu(); st.kijk_n++;
      uitkomst = r.ok ? 'ok' : 'mislukt';
      if (r.ok) await zet();
    }
    await d1([{ sql: 'UPDATE kijk SET klaar = ?1, uitkomst = ?2 WHERE id = 1 AND op = ?3', params: [iso(), uitkomst, v.op] }]);
  }
  async function tik() {
    if (st.bezig || !io.mag()) return;
    st.bezig = true;
    try {
      if (io.uit()) {
        if (!st.leeg) { await d1([{ sql: "DELETE FROM stand WHERE sleutel IN ('beeld', 'zinnen', 'lezers')", params: [] }]); st.leeg = true; st.hash = null; st.lezers = null; st.register_op = 0; st.moet = true; }
        st.fout_sinds = 0;
        return;
      }
      st.leeg = false;
      await lezers();
      const v = await terug();
      if (st.moet || st.dag !== io.vandaag()) await zet();
      if (v) await kijk(v);
      st.tik_op = iso(); st.fout_sinds = 0; st.geboxt = false;
    } catch (e) {   // stil opnieuw bij de volgende tik; na een half uur op rij één regel in het log en één rij in de box
      if (!st.fout_sinds) st.fout_sinds = io.nu();
      if (!st.geboxt && io.nu() - st.fout_sinds >= STIL) { st.geboxt = true; io.fout('verlof-site', e); io.box('de site krijgt al een half uur geen nieuwe gegevens: ' + String(e && e.message || e).slice(0, 120)); }
    }
    finally { st.bezig = false; }
  }
  const info = () => ({ aan: io.mag() && !io.uit(), zet_op: st.zet_op, tik_op: st.tik_op, lezers: st.lezers ? JSON.parse(st.lezers).length : 0, kijk_vandaag: st.kijk_dag === io.vandaag() ? st.kijk_n : 0, fout_sinds: st.fout_sinds ? new Date(st.fout_sinds).toISOString() : null });
  return { zet, tik, info };
}
module.exports = { maak, D1_SCHEMA, REGISTERRIJ, LEZER };
