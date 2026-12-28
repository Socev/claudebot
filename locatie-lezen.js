'use strict';
// wv4603 (David 5-12-2026 12:47, "Ja, en bouw door", vraag-id 87945130): Socev kon in het gesprek Davids locatie niet lezen. David
// vroeg om 10:39 rijdend "waar is het dichtstbijzijnde Medipoint hierzo?" en kreeg "ik weet niet precies waar je bent". Oorzaak: sinds de
// overstap naar de eigen databank (19-11) leest de skill waar-is-david via /app/sb-sql, en dat kan alleen de gebruiker claude (groep
// pgsock); het hoofdkanaal draait als socev en krijgt connect EACCES. Deze module is de leeskant van POST /smal/locatie (zoals
// signal-lezen.js voor Signal): alleen vaste SELECTs op secondbrain.locatie_nu en secondbrain.locatie, niets schrijven.
//   opdracht 'nu' (standaard): plek/klasse/status/leeftijd/onzeker uit locatie_nu, de Onderweg-rit, en (alleen buiten thuis) de dichtstbijzijnde
//     woonplaats uit een lokale lijst (woonplaatsen-nl.json: BAG-woonplaatsen met middelpunt, PDOK, opgehaald 5-12-2026) en coördinaten
//     op 4 decimalen voor 'in de buurt'-vragen. Geen geocodeerdienst: er gaat geen locatie de pod uit (Codex wv4603 MOET 1).
//   opdracht 'route' {dag?} (wv5318): de ritten van één dag uit Onderweg 7.2: vertrek en aankomst met tijd en plek, de wegen op volgorde, kilometers; in woorden, zonder coördinaten.
//   opdracht 'verloop' {dag?}: de wissels van plek/klasse/status op één dag (hooguit 7 dagen terug), zonder coördinaten.
// David is de enige gebruiker (toegang breed); de coördinaten blijven binnen het gesprek (skill: nooit in een bericht naar buiten).
// io: { sql(q) -> Promise<rijen[]>, rit() -> {rijdt, sinds}|null, woonplaatsen?: [[naam, gemeente, provincie, lat, lon]], nuMs? }

const MAX_TERUG = 7;
const MAX_RIJEN = 400;
const MAX_ROUTE_TERUG = 90;   // zo lang bewaart de databank de route

function getal(v) { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : n; }
function rond(v, dec) { const n = getal(v); if (n == null) return null; const f = Math.pow(10, dec); return Math.round(n * f) / f; }
function nlTijd(v) {
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour12: false }).slice(0, 16);
}
// Dichtstbijzijnde woonplaatsmiddelpunten (platte benadering, ruim goed binnen Nederland). Een middelpunt is geen grens: 'bij', niet 'in'.
const MAX_WOONPLAATS_KM = 15;
function dichtbij(lijst, lat, lon) {
  const k = Math.cos(lat * Math.PI / 180);
  const afst = lijst.map(function (w) { const dy = (w[3] - lat) * 111.2, dx = (w[4] - lon) * 111.2 * k; return { w: w, km: Math.sqrt(dx * dx + dy * dy) }; })
    .sort(function (a, b) { return a.km - b.km; }).slice(0, 3);
  if (!afst.length || afst[0].km > MAX_WOONPLAATS_KM) return null;   // buiten Nederland of ver van elke woonplaats
  const kort = function (x) { return { woonplaats: x.w[0], gemeente: x.w[1], provincie: x.w[2], afstand_km: Math.round(x.km * 10) / 10 }; };
  return Object.assign(kort(afst[0]), { ook_dichtbij: afst.slice(1).filter(function (x) { return x.km <= MAX_WOONPLAATS_KM; }).map(kort) });
}
function laadWoonplaatsen() {
  try { return require('./woonplaatsen-nl.json').rijen; } catch (e) { return null; }
}
function amsDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }

function maak(io) {
  const nuMs = io.nuMs || function () { return Date.now(); };
  const woonplaatsen = io.woonplaatsen || laadWoonplaatsen();

  async function nu() {
    const rijen = await io.sql('select klasse, status, plek, gemeten, minuten_geleden, onzeker, nauwkeurigheid_m, snelheid_ms, lat, lon from secondbrain.locatie_nu limit 1');
    let rit = null;
    try { rit = io.rit ? io.rit() : null; } catch (e) { rit = null; }
    const r = rijen && rijen[0];
    if (!r) return { ok: true, opdracht: 'nu', bekend: false, onderweg: rit, uitleg: 'geen locatiemelding gevonden' };
    const min = getal(r.minuten_geleden);
    const u = {
      ok: true, opdracht: 'nu', bekend: true,
      klasse: r.klasse || null, plek: r.plek || null, status: r.status || null,
      gemeten: nlTijd(r.gemeten), minuten_geleden: min, oud: min == null || min > 30,
      onzeker: r.onzeker === true, nauwkeurigheid_m: rond(r.nauwkeurigheid_m, 0),
      snelheid_kmu: getal(r.snelheid_ms) == null ? null : rond(getal(r.snelheid_ms) * 3.6, 0),
      onderweg: rit
    };
    if (io.routeZin) { try { const z = io.routeZin(); if (z) u.nu_onderweg = z; } catch (e) { /* dan zonder */ } }   // verser en preciezer dan Tasker
    const lat = getal(r.lat), lon = getal(r.lon);
    // Thuis: geen coördinaten of adres nodig (de plek zegt genoeg). Elders: grof genoeg voor 'wat is hier in de buurt'.
    if (r.klasse !== 'thuis' && lat != null && lon != null) {
      u.lat = rond(lat, 4); u.lon = rond(lon, 4);
      u.plaats = Array.isArray(woonplaatsen) && woonplaatsen.length ? dichtbij(woonplaatsen, lat, lon) : null;   // null: buiten NL of lijst weg
    }
    if (u.oud) u.uitleg = 'laatste melding is ' + (min == null ? 'van onbekende tijd' : min + ' min oud') + ': zeg "onbekend sinds ' + (u.gemeten || '?') + '", niet de oude plek als feit';
    else if (u.onzeker) u.uitleg = 'onnauwkeurige meting: zeg "waarschijnlijk nog op ' + (u.plek || u.klasse) + '"';
    return u;
  }

  // dag → { dag } of { fout }
  function dagVan(d, max) {
    const vandaag = amsDag(nuMs());
    const dag = d.dag == null || d.dag === '' ? vandaag : String(d.dag);
    const p = Date.parse(dag + 'T12:00:00Z');   // ook terugrekenen: Date.parse maakt van 2026-11-31 stil 1-12 (Codex wv4603 ZOU 1)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dag) || !Number.isFinite(p) || new Date(p).toISOString().slice(0, 10) !== dag) return { ok: false, fout: 'dag als JJJJ-MM-DD' };
    const terug = Math.round((Date.parse(vandaag + 'T12:00:00Z') - Date.parse(dag + 'T12:00:00Z')) / 86400000);
    if (terug < 0 || terug > max) return { ok: false, fout: 'dag hooguit ' + max + ' dagen terug en niet in de toekomst' };
    return { dag: dag };
  }

  async function route(d) {
    const g = dagVan(d, MAX_ROUTE_TERUG); if (g.fout) return g; const dag = g.dag;
    const op = function (k) { return k + " >= ('" + dag + "'::date)::timestamp at time zone 'Europe/Amsterdam' and " + k + " < ('" + dag + "'::date + 1)::timestamp at time zone 'Europe/Amsterdam'"; };   // dag is streng gecontroleerd in dagVan
    const ms = function (k) { return '(extract(epoch from ' + k + ') * 1000)::bigint::text'; };
    const ritten = await io.sql('select id::text as id, apparaat, ' + ms('eind') + ' as eind from secondbrain.locatie_rit where ' + op('begin') + ' order by begin limit 40');
    const plekken = (await io.sql('select naam, lat, lon, straal_m from secondbrain.locatie_plekken')).map(function (x) { return { naam: String(x.naam), lat: Number(x.lat), lon: Number(x.lon), straal: Number(x.straal_m) || 150 }; });
    const nav = await io.sql('select ' + ms('gekozen') + ' as t, naam from secondbrain.locatie_navigatie where ' + op('gekozen') + ' order by gekozen limit 40');
    const uit = [], W = require('./route-woorden.js');
    for (const r of ritten) {
      if (!/^\d{13}$/.test(String(r.id)) || !/^[a-f0-9]{1,32}$/.test(String(r.apparaat))) continue;
      const p = (await io.sql('select ' + ms('gemeten') + " as t, lat, lon, nauwkeurigheid_m as acc, snelheid_ms as spd, koers from secondbrain.locatie_punt where rit = " + r.id + " and apparaat = '" + r.apparaat + "' order by gemeten limit 6000"))
        .map(function (x) { return { t: Number(x.t), lat: Number(x.lat), lon: Number(x.lon), acc: getal(x.acc), spd: getal(x.spd), koers: getal(x.koers) }; });
      const s = W.rit(p, plekken); if (!s || (s.km < 0.5 && r.eind)) continue;   // een blokje op het parkeerterrein is geen rit
      const loopt = !r.eind && nuMs() - s.eind < 30 * 60000, eind = r.eind ? Number(r.eind) : s.eind, n = nav.filter(function (x) { return Number(x.t) > s.begin - 15 * 60000 && Number(x.t) < eind; }).map(function (x) { return W.klok(Number(x.t)) + ' ' + W.zonderPunt(x.naam); });
      uit.push({ vertrek: W.klok(s.begin), van: s.van, aankomst: loopt ? null : W.klok(eind), naar: loopt ? null : s.naar, loopt: loopt, nu: loopt ? s.naar : undefined, duur_min: Math.round((eind - s.begin) / 60000), km: s.km, wegen: s.wegen, navigatie_gekozen: n.length ? n : undefined, zonder_meting_min: s.zonder_meting_min || undefined });
    }
    return { ok: true, opdracht: 'route', dag: dag, ritten: uit, uitleg: uit.length ? undefined : 'geen ritten gemeten op deze dag: dat zegt niet dat hij niet reed (Onderweg meet dit sinds versie 7.2, met de locatie aan); kijk ook bij verloop' };
  }

  async function verloop(d) {
    const g = dagVan(d, MAX_TERUG); if (g.fout) return g; const dag = g.dag;
    // dag is hierboven streng gecontroleerd (alleen cijfers en streepjes); geen andere invoer in de query.
    const q = "select gemeten, klasse, status, plek, onzeker from secondbrain.locatie where bron <> 'proef'" +
      " and gemeten >= ('" + dag + "'::date)::timestamp at time zone 'Europe/Amsterdam'" +
      " and gemeten < ('" + dag + "'::date + 1)::timestamp at time zone 'Europe/Amsterdam'" +
      ' order by gemeten limit ' + (MAX_RIJEN + 1);
    const rijen = await io.sql(q);
    const afgekapt = rijen.length > MAX_RIJEN;
    const wissels = [];
    let vorige = null;
    rijen.slice(0, MAX_RIJEN).forEach(function (r) {
      const sleutel = [r.klasse || '', r.plek || '', r.status || ''].join('|');
      if (sleutel === vorige) { const w = wissels[wissels.length - 1]; w.tot = nlTijd(r.gemeten); w.meldingen++; if (r.onzeker === true) w.onzeker = true; return; }   // onzeker = minstens één onzekere melding (Codex ZOU 1)
      vorige = sleutel;
      wissels.push({ van: nlTijd(r.gemeten), tot: nlTijd(r.gemeten), klasse: r.klasse || null, plek: r.plek || null, status: r.status || null, onzeker: r.onzeker === true, meldingen: 1 });
    });
    return { ok: true, opdracht: 'verloop', dag: dag, meldingen: Math.min(rijen.length, MAX_RIJEN), afgekapt: afgekapt, wissels: wissels };
  }

  async function actie(d) {
    const o = String((d && d.opdracht) || 'nu');
    if (o === 'nu') return nu();
    if (o === 'verloop') return verloop(d || {});
    if (o === 'route') return route(d || {});
    return { ok: false, fout: "opdracht is 'nu', 'verloop' of 'route'" };
  }
  return { actie: actie };
}

module.exports = { maak: maak };
