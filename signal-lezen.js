'use strict';
// wv4535 (David 2-12-2026 21:39, "Ja, en bouw door", vraag-id 763ee17a): Socev kon in het gesprek met David de Signal-berichten van
// vandaag niet lezen. De kwartierrun (n8n "AI - Signal meelezen") zet ze binnen ± 15 min in secondbrain.signal_bericht, maar het
// hoofdkanaal had geen leesroute (rpc/signal_zoeken gaf 401 met de contactensleutel) en de dagdump komt pas om 03:20.
// Deze module is de leeskant van POST /smal/signal: alleen SELECT op signal_gesprek en signal_bericht, geen RPC die schrijft,
// niets gemarkeerd (verwerkt_op blijft van de nachtextractie). Alle gesprekken zijn leesbaar (David is de enige gebruiker; ook
// signal_zoeken zag al alles); 'gevolgd' staat erbij. Grenzen: hooguit 14 dagen, hooguit 200 berichten per lezing.
// io: { sql(q) -> Promise<rijen[]> }  (server.js: eindjesSql, de eigen databank via sbBeheerQuery)

const MAX_DAGEN = 14;
const MAX_BERICHTEN = 200;
const ID_RE = /^[A-Za-z0-9+\/=_-]{1,100}$/;

function sqlTekst(s) { return "'" + String(s == null ? '' : s).replace(/\u0000/g, '').replace(/'/g, "''") + "'"; }
function geheel(v, min, max, standaard) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : standaard; }
function tijd(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return '?';
  return d.toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour12: false }).slice(0, 16);
}
function bijlageTekst(b) {
  if (!Array.isArray(b) || !b.length) return '';
  return b.map(function (x) {
    const ct = String((x && x.contentType) || '');
    const soort = /^image\//.test(ct) ? 'foto' : /^audio\//.test(ct) ? 'spraak' : /^video\//.test(ct) ? 'video' : 'bestand';
    const naam = x && x.filename ? ': ' + String(x.filename).slice(0, 80) : '';
    return '[' + soort + naam + ']';
  }).join(' ');
}
function regel(r) {
  const wie = r.eigen ? 'David' : (r.afzender_naam || 'onbekend');
  const tekst = String(r.tekst || '').replace(/\r/g, '');
  const bij = bijlageTekst(r.bijlagen);
  return '[' + tijd(r.envelop_ts) + '] ' + wie + ': ' + [tekst, bij].filter(Boolean).join(' ');
}

function maak(io) {
  const T = Object.assign({ gesprek: 'secondbrain.signal_gesprek', bericht: 'secondbrain.signal_bericht', hartslag: 'machinekamer.hartslag' }, io.tabellen || {});
  const nuMs = io.nuMs || function () { return Date.now(); };

  // wv4540: laatste_ophaalronde = de laatste geslaagde kwartierrun (signal_registreer stempelt hartslagcomponent 'signal' bij elke
  // ronde, ook zonder berichten). Vroeger was het max(ontvangen_op): na een stille nacht 10 u oud = valse storing.
  // Geen stempel bekend = null (niet vast te stellen), niet terugvallen op het laatste bericht.
  async function versheid() {
    const r = await io.sql("select (select laatste_ronde from " + T.hartslag + " where component = 'signal') as ronde, " +
      '(select max(ontvangen_op) from ' + T.bericht + ') as bericht');
    const ronde = r[0] && r[0].ronde ? String(r[0].ronde) : null;
    const ms = ronde ? Date.parse(ronde.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : NaN;
    return { laatste_ophaalronde: ronde, minuten_sinds_ophaalronde: Number.isFinite(ms) ? Math.max(0, Math.floor((nuMs() - ms) / 60000)) : null,
      laatste_bericht: r[0] && r[0].bericht ? String(r[0].bericht) : null };
  }

  async function gesprekken() {
    const rijen = await io.sql('select g.gesprek_id, g.soort, g.naam, g.gevolgd, max(b.envelop_ts) as laatste_ts, count(b.id) as n, ' +
      'count(b.id) filter (where b.envelop_ts >= ' + (nuMs() - 86400000) + ') as n_24u from ' + T.gesprek + ' g left join ' + T.bericht +
      ' b using (gesprek_id) group by g.gesprek_id, g.soort, g.naam, g.gevolgd order by max(b.envelop_ts) desc nulls last');
    return Object.assign({ ok: true }, await versheid(), {
      gesprekken: rijen.map(function (r) {
        return { naam: r.naam || '(geen naam)', id: r.gesprek_id, soort: r.soort, gevolgd: !!r.gevolgd, laatste: r.laatste_ts ? tijd(r.laatste_ts) : null,
          berichten: Number(r.n) || 0, laatste_24u: Number(r.n_24u) || 0 };
      })
    });
  }

  // Kies één gesprek op naam (exact, anders deel van de naam) of op id. Meer dan één treffer = keuzelijst, geen gok.
  async function kiesGesprek(wat) {
    const w = String(wat || '').trim();
    if (!w) return { fout: 'gesprek ontbreekt' };
    const alle = await io.sql('select gesprek_id, soort, naam, gevolgd from ' + T.gesprek);
    const l = w.toLowerCase();
    let hit = alle.filter(function (g) { return g.gesprek_id === w || String(g.naam || '').toLowerCase() === l; });
    if (!hit.length) hit = alle.filter(function (g) { return String(g.naam || '').toLowerCase().indexOf(l) >= 0; });
    if (!hit.length) return { fout: 'geen Signal-gesprek gevonden voor "' + w.slice(0, 60) + '"', namen: alle.map(function (g) { return g.naam; }).filter(Boolean) };
    if (hit.length > 1) return { fout: 'meer dan één gesprek past; kies er één', namen: hit.map(function (g) { return (g.naam || '(geen naam)') + ' [' + g.gesprek_id + ']'; }) };
    if (!ID_RE.test(hit[0].gesprek_id)) return { fout: 'gesprek-id heeft een onverwachte vorm' };
    return { g: hit[0] };
  }

  async function lees(d) {
    const k = await kiesGesprek(d.gesprek);
    if (k.fout) return { ok: false, fout: k.fout, namen: k.namen };
    const dagen = geheel(d.dagen, 1, MAX_DAGEN, 1);
    const max = geheel(d.max, 1, MAX_BERICHTEN, MAX_BERICHTEN);
    const van = nuMs() - dagen * 86400000;
    // de nieuwste max berichten, oud → nieuw getoond
    // max + 1 ophalen: alleen dan is 'afgekapt' echt (Codex wv4535 ZOU 2)
    let rijen = await io.sql('select envelop_ts, afzender_naam, eigen, tekst, bijlagen from (select * from ' + T.bericht +
      ' where gesprek_id = ' + sqlTekst(k.g.gesprek_id) + ' and envelop_ts >= ' + van + ' order by envelop_ts desc limit ' + (max + 1) + ') x order by envelop_ts');
    const afgekapt = rijen.length > max;
    if (afgekapt) rijen = rijen.slice(rijen.length - max);
    return Object.assign({ ok: true, gesprek: k.g.naam || '(geen naam)', soort: k.g.soort, gevolgd: !!k.g.gevolgd, dagen: dagen, aantal: rijen.length,
      afgekapt: afgekapt }, await versheid(), { berichten: rijen.map(regel).join('\n') });
  }

  async function zoek(d) {
    const z = String(d.zoek || '').trim().slice(0, 200);
    if (z.length < 2) return { ok: false, fout: 'zoek: minstens 2 tekens' };
    const dagen = geheel(d.dagen, 1, MAX_DAGEN, MAX_DAGEN);
    const max = geheel(d.max, 1, 100, 50);
    const patroon = '%' + z.replace(/[\\%_]/g, function (c) { return '\\' + c; }) + '%';
    const rijen = await io.sql('select g.naam, b.envelop_ts, b.afzender_naam, b.eigen, b.tekst, b.bijlagen from ' + T.bericht + ' b join ' + T.gesprek +
      ' g using (gesprek_id) where b.envelop_ts >= ' + (nuMs() - dagen * 86400000) + ' and (b.tekst ilike ' + sqlTekst(patroon) +
      ' or coalesce(g.naam, \'\') ilike ' + sqlTekst(patroon) + ' or coalesce(b.afzender_naam, \'\') ilike ' + sqlTekst(patroon) +
      ') order by b.envelop_ts desc limit ' + max);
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

module.exports = { maak: maak, regel: regel, tijd: tijd, MAX_DAGEN: MAX_DAGEN, MAX_BERICHTEN: MAX_BERICHTEN };
