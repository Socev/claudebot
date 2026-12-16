'use strict';
// wv4857 (David 16-12-2026: "alles wat ik kan lezen ook door jou gelezen kan worden"): Socev kon in het gesprek alleen de Teams-dagdumps in de
// vault lezen (pas na de nachtextractie), niet de berichten zelf. De meelezer (werk-pc → n8n "AI - Teams meelezen") zet ze in
// secondbrain.teams_berichten; hier de leeskant van POST /smal/teams: alleen SELECT op teams_berichten en de hartslagstempel, niets gemarkeerd
// (verwerkt_op blijft van de nachtextractie). Alle gesprekken zijn leesbaar (David is de enige gebruiker); de klasse (zakelijk/twijfel) staat erbij;
// wv4860: ook patiëntgebonden berichten (klasse 'patient') worden bewaard en hier getoond, met "(mogelijk medisch)" erachter.
// Grenzen: lees hooguit 60 dagen en 200 berichten, zoek hooguit 180 dagen en 100 treffers.
// io: { sql(q) -> Promise<rijen[]> }  (server.js: eindjesSql, de eigen databank via sbBeheerQuery)

const MAX_DAGEN = 60;
const MAX_ZOEK_DAGEN = 180;
const MAX_BERICHTEN = 200;

function sqlTekst(s) { return "'" + String(s == null ? '' : s).replace(/\u0000/g, '').replace(/'/g, "''") + "'"; }
function geheel(v, min, max, standaard) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : standaard; }
const TIJD = "to_char(tijd at time zone 'Europe/Amsterdam', 'YYYY-MM-DD HH24:MI')";
function regel(r) {
  const tekst = String(r.tekst || '').replace(/\r/g, '');
  return '[' + (r.t || '?') + '] ' + (r.afzender || 'onbekend') + ': ' + tekst + (r.klasse === 'twijfel' ? ' (twijfel)' : r.klasse === 'patient' ? ' (mogelijk medisch)' : '');
}

function maak(io) {
  const T = Object.assign({ bericht: 'secondbrain.teams_berichten', hartslag: 'machinekamer.hartslag' }, io.tabellen || {});
  const nuMs = io.nuMs || function () { return Date.now(); };
  const sinds = function (dagen) { return 'to_timestamp(' + Math.floor((nuMs() - dagen * 86400000) / 1000) + ')'; };

  // laatste_ophaalronde = de laatste ronde van de meelezer (hartslagcomponent teams); geen stempel = null (niet vast te stellen).
  async function versheid() {
    const r = await io.sql("select (select laatste_ronde from " + T.hartslag + " where component = 'teams') as ronde, (select max(tijd) from " + T.bericht + ') as bericht');
    const ronde = r[0] && r[0].ronde ? String(r[0].ronde) : null;
    const ms = ronde ? Date.parse(ronde.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : NaN;
    return { laatste_ophaalronde: ronde, minuten_sinds_ophaalronde: Number.isFinite(ms) ? Math.max(0, Math.floor((nuMs() - ms) / 60000)) : null,
      laatste_bericht: r[0] && r[0].bericht ? String(r[0].bericht) : null };
  }

  async function gesprekken() {
    const rijen = await io.sql('select conversation_id, max(gesprek_naam) as naam, max(tijd) as laatste, ' +
      "to_char(max(tijd) at time zone 'Europe/Amsterdam', 'YYYY-MM-DD HH24:MI') as t, count(*) as n, count(*) filter (where tijd >= " + sinds(1) +
      ') as n_24u from ' + T.bericht + ' group by conversation_id order by max(tijd) desc nulls last');
    return Object.assign({ ok: true }, await versheid(), {
      gesprekken: rijen.map(function (r) {
        return { naam: r.naam || '(geen naam)', id: r.conversation_id, laatste: r.t || null, berichten: Number(r.n) || 0, laatste_24u: Number(r.n_24u) || 0 };
      })
    });
  }

  // Eén gesprek op id of naam (exact, anders deel van de naam). Meer dan één treffer = keuzelijst, geen gok.
  async function kiesGesprek(wat) {
    const w = String(wat || '').trim();
    if (!w) return { fout: 'gesprek ontbreekt' };
    const alle = await io.sql('select conversation_id as id, max(gesprek_naam) as naam from ' + T.bericht + ' group by conversation_id');
    const l = w.toLowerCase();
    let hit = alle.filter(function (g) { return g.id === w || String(g.naam || '').toLowerCase() === l; });
    if (!hit.length) hit = alle.filter(function (g) { return String(g.naam || '').toLowerCase().indexOf(l) >= 0; });
    if (!hit.length) return { fout: 'geen Teams-gesprek gevonden voor "' + w.slice(0, 60) + '"', namen: alle.map(function (g) { return g.naam; }).filter(Boolean) };
    if (hit.length > 1) return { fout: 'meer dan één gesprek past; kies er één', namen: hit.map(function (g) { return (g.naam || '(geen naam)') + ' [' + g.id + ']'; }) };
    return { g: hit[0] };
  }

  async function lees(d) {
    const k = await kiesGesprek(d.gesprek);
    if (k.fout) return { ok: false, fout: k.fout, namen: k.namen };
    const dagen = geheel(d.dagen, 1, MAX_DAGEN, 7);
    const max = geheel(d.max, 1, MAX_BERICHTEN, MAX_BERICHTEN);
    // de nieuwste max berichten, oud → nieuw getoond; max + 1 ophalen zodat 'afgekapt' echt is
    let rijen = await io.sql('select t, afzender, tekst, klasse from (select ' + TIJD + ' as t, tijd, message_id, afzender, tekst, klasse from ' + T.bericht +
      ' where conversation_id = ' + sqlTekst(k.g.id) + ' and tijd >= ' + sinds(dagen) + ' order by tijd desc, message_id desc limit ' + (max + 1) + ') x order by tijd, message_id');
    const afgekapt = rijen.length > max;
    if (afgekapt) rijen = rijen.slice(rijen.length - max);
    return Object.assign({ ok: true, gesprek: k.g.naam || '(geen naam)', dagen: dagen, aantal: rijen.length, afgekapt: afgekapt }, await versheid(),
      { berichten: rijen.map(regel).join('\n') });
  }

  async function zoek(d) {
    const z = String(d.zoek || '').trim().slice(0, 200);
    if (z.length < 2) return { ok: false, fout: 'zoek: minstens 2 tekens' };
    const dagen = geheel(d.dagen, 1, MAX_ZOEK_DAGEN, 30);
    const max = geheel(d.max, 1, 100, 50);
    const p = sqlTekst('%' + z.replace(/[\\%_]/g, function (c) { return '\\' + c; }) + '%');
    const rijen = await io.sql('select gesprek_naam as naam, ' + TIJD + ' as t, afzender, tekst, klasse from ' + T.bericht + ' where tijd >= ' + sinds(dagen) +
      ' and (tekst ilike ' + p + ' or coalesce(gesprek_naam, \'\') ilike ' + p + ' or coalesce(afzender, \'\') ilike ' + p + ') order by tijd desc limit ' + max);
    return Object.assign({ ok: true, zoek: z, dagen: dagen, aantal: rijen.length }, await versheid(),
      { berichten: rijen.map(function (r) { return '(' + (r.naam || '?') + ') ' + regel(r); }).join('\n') });
  }

  return {
    actie: async function (d) {
      const o = String(d && d.opdracht || '');
      if (o === 'gesprekken') return gesprekken();
      if (o === 'lees') return lees(d);
      if (o === 'zoek') return zoek(d);
      return { ok: false, fout: 'opdracht: gesprekken | lees | zoek' };
    }
  };
}

module.exports = { maak: maak, regel: regel, MAX_DAGEN: MAX_DAGEN, MAX_BERICHTEN: MAX_BERICHTEN };
