'use strict';
/*
 * mail-gewoonte.js — wat deed David eerder met mail van deze afzender? (wv5078, het Socev-lint stap 4; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 5.)
 *
 * WAAROM. In de proef (54 mails, blind) bevatte het voorstel zijn echte handeling 17 van de 27 keer, tegen 5 van 27 zonder; een groot deel daarvan door één regel vooraf: "Eerder bij deze
 * afzender (9 mails): 4 keer naar de boekhouder, 5 keer niets." Het lees-luik heeft daar 8 tot 9 seconden per afzender voor nodig, dus dit staat klaar vóór hij een mail opent.
 * WAT. Een klein logboek: per bericht het gesprek, de tijd, een sleutel van de afzender en, bij Davids eigen mail, waar die heen ging. Nieuwe mail komt uit het MailMan-logboek (dat wist
 * namen na 14 dagen, daarom hier bewaren); de dagen daarvoor komen één keer per dag-en-postvak uit het lees-luik, een paar per ronde. Er staat geen onderwerp, tekst of adres in: de afzender
 * is een vingerafdruk van zijn domein, of van zijn hele adres bij een algemene dienst (gmail.com) en bij de praktijk zelf.
 * PUUR: sleutelVan, doelVan. io = { db() → DatabaseSync, nu(), fout(soort, e), log(postvak, sindsIso) → [{ gmail_id, draad, ontvangen, afzender, aan: [], onderwerp, uit, concept }] (MailMan),
 *   zoek(postvak, query) → Promise<[{ id, thread_id, datum, van, aan, onderwerp, labels }]> (lees-luik; gooit bij een halve lijst), boekhouders() → [adres] }
 */
const crypto = require('crypto');
const DAG = 86400000, POSTVAKKEN = ['prive', 'doktersmaten'];
const TERUG_DAGEN = 60, LOKAAL_DAGEN = 14, BEWAAR_MS = 200 * DAG, PER_TIK = 3, POGINGEN = 8, LAATSTE = 12, MIN = 2;
const ALGEMEEN = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.nl', 'outlook.com', 'live.nl', 'live.com', 'icloud.com', 'me.com', 'ziggo.nl', 'kpnmail.nl', 'planet.nl', 'xs4all.nl', 'yahoo.com', 'msn.com', 'hapleusden.nl', 'hpgroenhouten.nl', 'huisartsentolgaarde.nl']);
const ID = /^[0-9a-f]{12,24}$/;
const adresVan = function (van) { const m = /[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/.exec(String(van || '').toLowerCase().replace(/^.*</, '')); return m ? m[0] : ''; };
function sleutelVan(van) {
  const a = adresVan(van); if (!a) return null;
  const d = a.split('@')[1];
  return crypto.createHash('sha256').update(ALGEMEEN.has(d) ? a : d).digest('hex').slice(0, 24);
}
// Waar ging Davids eigen bericht heen? Dezelfde soorten als in de proef.
function doelVan(aan, onderwerp, boekhouders) {
  const a = (Array.isArray(aan) ? aan.join(' ') : String(aan || '')).toLowerCase();
  if (a.includes('exactonline')) return a.includes('inkoop') ? 'naar Exact (inkoop)' : 'naar Exact (verkoop)';
  if ((boekhouders || []).some(function (x) { return x && (a.match(/[\w.+'-]+@[\w.-]+/g) || []).includes(String(x).toLowerCase()); })) return 'naar de boekhouder';   // alleen een adres uit de instellingen: boekhouding@leverancier is de boekhouder niet
  return /^\s*(?:fwd?|doorge\w*|doorst\w*)\s*:/i.test(String(onderwerp || '')) ? 'doorgestuurd' : 'beantwoord';
}

function maak(io) {
  const nu = io.nu || Date.now, iso = function (ms) { return new Date(ms).toISOString(); };
  let klaar = null, lokaalOp = 0;
  function db() {
    const d = io.db();
    if (klaar !== d) {
      d.exec(`CREATE TABLE IF NOT EXISTS gewoonte (postvak TEXT NOT NULL, gmail_id TEXT NOT NULL, draad TEXT NOT NULL, t TEXT NOT NULL, wie TEXT, doel TEXT, PRIMARY KEY (postvak, gmail_id));
        CREATE INDEX IF NOT EXISTS gewoonte_wie ON gewoonte (postvak, wie, t); CREATE INDEX IF NOT EXISTS gewoonte_draad ON gewoonte (postvak, draad, t);
        CREATE TABLE IF NOT EXISTS gewoonte_dag (postvak TEXT NOT NULL, dag TEXT NOT NULL, pogingen INTEGER NOT NULL DEFAULT 0, klaar TEXT, PRIMARY KEY (postvak, dag))`);
      klaar = d;
    }
    return d;
  }
  // wie = afzender van binnengekomen mail; doel = waar Davids eigen mail heen ging. Bekend bericht zonder doel wordt aangevuld (MailMan kent de ontvanger soms een ronde later).
  function zet(l) {
    const d = db(), q = d.prepare(`INSERT INTO gewoonte (postvak, gmail_id, draad, t, wie, doel) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (postvak, gmail_id) DO UPDATE SET wie = COALESCE(gewoonte.wie, excluded.wie), doel = CASE WHEN excluded.doel LIKE 'naar %' THEN excluded.doel ELSE COALESCE(gewoonte.doel, excluded.doel) END`);
    d.exec('BEGIN');
    try { for (const x of l) if (ID.test(x.id) && ID.test(x.draad) && Date.parse(x.t) > 0) q.run(x.postvak, x.id, x.draad, iso(Date.parse(x.t)), x.wie, x.doel); d.exec('COMMIT'); }
    catch (e) { d.exec('ROLLBACK'); throw e; }
  }
  function lokaal() {
    const boek = io.boekhouders();
    for (const pv of POSTVAKKEN) zet(io.log(pv, iso(nu() - (lokaalOp ? 2 : LOKAAL_DAGEN) * DAG)).filter(function (b) { return b && !b.concept; }).map(function (b) {
      return { postvak: pv, id: String(b.gmail_id), draad: String(b.draad), t: b.ontvangen, wie: b.uit ? null : sleutelVan(b.afzender), doel: b.uit ? doelVan(b.aan, b.onderwerp, boek) : null };
    }));
    lokaalOp = nu();
  }
  // De dagen die MailMan al vergeten is: elke dag van elk postvak één keer, de nieuwste eerst. Een halve lijst telt niet; die dag komt later nog eens.
  function open() {
    const d = db(), uit = [];
    for (let i = LOKAAL_DAGEN - 1; i < TERUG_DAGEN; i++) { const dag = iso(nu() - i * DAG).slice(0, 10); for (const pv of POSTVAKKEN) uit.push({ pv, dag }); }
    const g = new Map(d.prepare('SELECT * FROM gewoonte_dag').all().map(function (r) { return [r.postvak + r.dag, r]; }));
    return uit.filter(function (x) { const r = g.get(x.pv + x.dag); return !r || (!r.klaar && r.pogingen < POGINGEN); }).sort(function (a, b) { const p = function (x) { return (g.get(x.pv + x.dag) || {}).pogingen || 0; }; return p(a) - p(b); });
  }
  async function haalDag(x) {
    const volgende = iso(Date.parse(x.dag + 'T12:00:00Z') + DAG).slice(0, 10), d = db(), boek = io.boekhouders();
    d.prepare('INSERT INTO gewoonte_dag (postvak, dag, pogingen) VALUES (?, ?, 1) ON CONFLICT (postvak, dag) DO UPDATE SET pogingen = pogingen + 1').run(x.pv, x.dag);
    const l = await io.zoek(x.pv, 'in:anywhere -in:drafts -in:spam -in:trash after:' + x.dag.replace(/-/g, '/') + ' before:' + volgende.replace(/-/g, '/'));
    zet(l.map(function (m) { const uit = (Array.isArray(m.labels) ? m.labels : []).includes('SENT'); return { postvak: x.pv, id: String(m.id || ''), draad: String(m.thread_id || ''), t: m.datum, wie: uit ? null : sleutelVan(m.van), doel: uit ? doelVan(m.aan, m.onderwerp, boek) : null }; }));
    d.prepare('UPDATE gewoonte_dag SET klaar = ? WHERE postvak = ? AND dag = ?').run(iso(nu()), x.pv, x.dag);
  }
  async function tik() {
    let n = 0;
    try { lokaal(); } catch (e) { io.fout('mail-gewoonte', e); }
    for (const x of open().slice(0, PER_TIK)) try { await haalDag(x); n++; } catch (e) { io.fout('mail-gewoonte', e); }
    try { db().prepare('DELETE FROM gewoonte WHERE t < ?').run(iso(nu() - BEWAAR_MS)); db().prepare('DELETE FROM gewoonte_dag WHERE dag < ?').run(iso(nu() - BEWAAR_MS).slice(0, 10)); } catch (e) { io.fout('mail-gewoonte', e); }
    return n;
  }
  /*
   * "Eerder bij deze afzender (9 mails): 4 keer naar de boekhouder, 5 keer niets." of '' (minder dan twee eerdere mails). x = { postvak, van, draad, t }: alleen mail van vóór t uit andere
   * gesprekken, en alleen wat David daarna als eerste deed, ook vóór t.
   */
  function zin(x) {
    const wie = sleutelVan(x.van), t = iso(Date.parse(x.t) || nu()); if (!wie) return '';
    const d = db(), l = d.prepare('SELECT draad, t FROM gewoonte WHERE postvak = ? AND wie = ? AND t < ? AND draad <> ? ORDER BY t DESC LIMIT ?').all(x.postvak, wie, t, String(x.draad || ''), LAATSTE);
    if (l.length < MIN) return '';
    const q = d.prepare('SELECT doel, wie FROM gewoonte WHERE postvak = ? AND draad = ? AND t > ? AND t < ? ORDER BY t LIMIT 1'), n = new Map();
    for (const r of l) { const v = q.get(x.postvak, r.draad, r.t, t), k = v && v.doel ? v.doel : 'niets'; n.set(k, (n.get(k) || 0) + 1); }
    return 'Eerder bij deze afzender (' + l.length + ' mails): ' + Array.from(n).sort(function (a, b) { return b[1] - a[1]; }).map(function (k) { return k[1] + ' keer ' + k[0]; }).join(', ') + '.';
  }
  // Wanneer ging er na dit moment uit dit gesprek iets naar de boekhouder? ISO of null (voor Naar boekhouder: MailMan wist de ontvangers na 14 dagen)
  function naarBoekhouder(postvak, draad, na) { const r = db().prepare("SELECT t FROM gewoonte WHERE postvak = ? AND draad = ? AND doel = 'naar de boekhouder' AND t > ? ORDER BY t DESC LIMIT 1").get(postvak, String(draad), iso(Date.parse(na) || 0)); return r ? r.t : null; }
  function stand() { try { const d = db(); return { mails: Number(d.prepare('SELECT count(*) n FROM gewoonte').get().n), dagen_te_gaan: open().length, opgegeven: Number(d.prepare('SELECT count(*) n FROM gewoonte_dag WHERE klaar IS NULL AND pogingen >= ?').get(POGINGEN).n) }; } catch (e) { return { fout: true }; } }
  return { tik, zin, naarBoekhouder, stand, _lokaal: lokaal };
}
module.exports = { maak, sleutelVan, doelVan, adresVan };
