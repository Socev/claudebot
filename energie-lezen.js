'use strict';
// wv4691 (David 8-12-2026 22:50, Ja op Socevs vraag f7b68f86; 22:40 "Dan ga je het niet aan mij uitbesteden: regel dat je het kan"):
// WAAROM. David zette om 22:38 de vaatwasser aan en vroeg Socev wat die verbruikte. Socev kon het niet: de Homey-meting (/opt/data/homey)
// en de Tibber-uren (/opt/data/tibber/tibber.sqlite) zijn alleen voor claude leesbaar en /smal/homey opent alleen met API_SECRET.
// Deze module is de leeskant van POST /smal/energie (zoals locatie-lezen.js): alleen getallen van de Energy Dongle, de laadpaal en Tibber,
// geen apparaat- of zonenamen (die staan niet in nu.json/meting; Homey bevat kindernamen en Withings-waarden: nooit doorgeven).
//   opdracht 'nu' (standaard): verse momentopname via de bestaande homeyNuDraai (alleen list_devices, ≤ 1 per 30 s, gedeeld met de App
//     Energie), daarna nu.json: vermogen totaal en per fase, stroom per fase, afname/teruglevering vandaag, laadpaal, uurprijs van nu.
//   opdracht 'verloop' {dag?, van?, tot?, stap?, vers?}: het minutenverloop uit meting/<dag>.json (per minuut de hoogste 5-s-waarde),
//     samengevat per stap (1, 5, 15 of 60 min), plus de meterstanden van de uurrondes en de kWh daartussen (exact, uit de meter).
//     vers:true (alleen vandaag) haalt eerst het laatste uur op (Insights lastHour, homeyRondeDraai 'lees'), hooguit 1 per 5 minuten.
//   opdracht 'uren' {van, tot?, per?}: Tibber-uurverbruik (kWh, kosten, alles-in prijs) per uur (≤ 31 dagen) of per dag (≤ 400 dagen).
//     De laatste ± 8 uur zijn bij Tibber nog leeg (null); de pod haalt de uren 1× per dag op.
//   opdracht 'prijzen' {dag?}: Tibber-uurprijzen (alles-in per kWh) van een dag; zonder dag vandaag en morgen.
//   opdracht 'apparaat' {apparaat?, periode?} (wv5444): één meetstekker (GRILLPLATS via Homey): nu, en vandaag | gisteren | week | maand in kWh
//     en euro's (Tibber-uurprijs × verbruik). Homey bewaart de reeks zelf; de pod leest hem per vraag en slaat niets op. De lijst staat in
//     HOMEY_DIR/meetstekkers.json: [{naam, woorden[], id}] — een nieuwe stekker is één regel. Zonder apparaat: de namen op de lijst.
//   opdracht 'pieken' {dagen? 1..45, standaard 14} (wv5475): alle keren aan/uit uit het minutenverloop, verdeeld in gemeten (meetstekker), herkend (profiel
//     van de stekker of vast patroon uit HOMEY_DIR/stroom-patronen.json) en onbekend (gegroepeerd op fase, watt en duur). Rekenwerk in stroom-pieken.js.
// Niets schakelt en niets schrijft (behalve wat homeyNuDraai/homeyRondeDraai al deden voor de App en de uurronde).
// io: { homeyDir, tibberDb, stekkerDraai(id, reeksen) -> Promise<{ok, reden, stand, reeksen}>, nuDraai() -> Promise<{ok, reden}>, leesDraai() -> Promise<{ok, reden}>, nuMs?, wachtMs? }

const fs = require('fs');
const path = require('path');

const STAPPEN = [1, 5, 15, 60];
const MAX_RIJEN_MINUUT = 360;
const MAX_UUR_DAGEN = 31;
const MAX_DAG_DAGEN = 400;
const VERS_MS = 5 * 60 * 1000;
const DAG = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function getal(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
function rond(v, d) { const n = getal(v); if (n == null) return null; const f = Math.pow(10, d || 0); return Math.round(n * f) / f; }
function nlDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function nlTijd(ms) { return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour12: false }); }   // 'JJJJ-MM-DD UU:MM:SS'
function dagGeldig(dag) { if (!DAG.test(dag)) return false; const t = Date.parse(dag + 'T12:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === dag; }
function dagPlus(dag, n) { return new Date(Date.parse(dag + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
function dagVerschil(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }
function minuut(hhmm) { return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)); }
function hhmm(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
// Tibber geeft tijden met de Nederlandse offset ('…T02:00:00.000+02:00'); met offset blijft het dubbele uur bij de wintertijdwissel eenduidig.
function metOffset(van) { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?([+-]\d{2}:\d{2}|Z)$/.exec(String(van || '')); return m ? m[1] + ' ' + m[2] + (m[3] === 'Z' ? '+00:00' : m[3]) : null; }
// 'JJJJ-MM-DD UU:MM' in NL-tijd met offset, zodat het dubbele uur bij de wintertijdwissel twee rijen blijft
function metOffsetNl(ms) {
  const s = nlTijd(ms).slice(0, 16), min = Math.round((Date.parse(s.replace(' ', 'T') + ':00Z') - ms) / 60000);
  return s + '+' + hhmm(min);
}
function grootst(a, b) { return a == null ? b : b == null ? a : Math.abs(b) > Math.abs(a) ? b : a; }
function hoogst(a, b) { return a == null ? b : b == null ? a : Math.max(a, b); }
function leesJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function metWacht(p, ms) {
  return Promise.race([Promise.resolve().then(p).catch(function () { return { ok: false, reden: 'fout' }; }),
    new Promise(function (ok) { setTimeout(function () { ok({ ok: false, reden: 'traag' }); }, ms); })]);
}

function maak(io) {
  const nuMs = io.nuMs || function () { return Date.now(); };
  const wachtMs = io.wachtMs || 25000;
  let versLaatst = 0;

  function tibberOpen() {
    if (!io.tibberDb || !fs.existsSync(io.tibberDb)) return null;
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(io.tibberDb, { readOnly: true });
    db.exec('pragma busy_timeout = 3000');
    return db;
  }
  function metTibber(f, leeg) {
    let db = null;
    try { db = tibberOpen(); return db ? f(db) : leeg; }
    finally { try { if (db) db.close(); } catch (e) {} }
  }
  // Uurprijs (alles-in per kWh) en niveau van één NL-dag, uit de prijstabel van de woning met de jongste prijs.
  function prijzenDag(db, dag) {
    const h = db.prepare('select home_id from prijs where totaal is not null order by van desc limit 1').get();
    if (!h) return [];
    return db.prepare('select van, totaal, niveau from prijs where home_id = ? and substr(van, 1, 10) = ? and totaal is not null order by van').all(h.home_id, dag)
      .filter(function (r) { const t = Date.parse(r.van); return Number.isFinite(t) && nlDag(t) === dag && typeof r.totaal === 'number'; })
      .map(function (r) { return { uur: nlTijd(Date.parse(r.van)).slice(11, 16), van: metOffset(r.van), t: Date.parse(r.van), prijs_kwh: rond(r.totaal, 4), niveau: typeof r.niveau === 'string' ? r.niveau.replace(/[^A-Z_]/g, '').slice(0, 20) : null }; });
  }

  async function nu() {
    const r = io.nuDraai ? await metWacht(io.nuDraai, wachtMs) : { ok: false, reden: 'module' };
    const j = leesJson(path.join(io.homeyDir, 'nu.json'));
    if (!j || typeof j.t !== 'string' || !j.stand || !Number.isFinite(Date.parse(j.t))) {
      return { ok: false, opdracht: 'nu', fout: 'geen momentopname beschikbaar', meting: { ok: r.ok === true, reden: r.reden || null } };
    }
    const t = Date.parse(j.t), s = j.stand, l = j.laadpaal || null;
    const oud = Math.max(0, Math.round((nuMs() - t) / 1000));
    const w = getal(s.w);
    const u = {
      ok: true, opdracht: 'nu', gemeten: nlTijd(t), seconden_oud: oud,
      vermogen_w: w, richting: w == null ? null : w < 0 ? 'teruglevering' : 'afname',
      fase_w: Array.isArray(s.w3) ? s.w3.map(getal) : null, fase_a: Array.isArray(s.a) ? s.a.map(getal) : null,
      afname_vandaag_kwh: rond(s.import_vandaag_kwh, 3), teruglevering_vandaag_kwh: rond(s.export_vandaag_kwh, 3),
      meterstand_afname_kwh: rond(s.import_kwh, 3), meterstand_teruglevering_kwh: rond(s.export_kwh, 3),
      laadpaal: l ? { laden: l.laden === true, vermogen_w: getal(l.w), toestand: typeof l.toestand === 'string' ? l.toestand : null, stroominstelling_a: getal(l.a_instelling) } : null,
      meting: { ok: r.ok === true, reden: r.reden || null }
    };
    try {
      // op het echte tijdstip (Codex MOET 2): bij de wintertijdwissel bestaat 02:00 twee keer
      const t0 = nuMs(), p = metTibber(function (db) { return prijzenDag(db, nlDag(t0)); }, []).find(function (x) { return x.t <= t0 && t0 < x.t + 3600000; });
      u.prijs_nu_kwh = p ? p.prijs_kwh : null;
    } catch (e) { u.prijs_nu_kwh = null; }
    if (oud > 120) u.uitleg = 'verse meting lukte niet (' + (r.reden || 'onbekend') + '); dit is de stand van ' + u.gemeten.slice(11, 16) + ', ' + Math.round(oud / 60) + ' min oud';
    return u;
  }

  async function verloop(d) {
    const vandaag = nlDag(nuMs());
    const dag = d.dag == null || d.dag === '' ? vandaag : String(d.dag);
    if (!dagGeldig(dag)) return { ok: false, fout: 'dag als JJJJ-MM-DD' };
    if (dag > vandaag) return { ok: false, fout: 'dag ligt in de toekomst' };
    const van = d.van == null || d.van === '' ? '00:00' : String(d.van), tot = d.tot == null || d.tot === '' ? '23:59' : String(d.tot);
    if (!HHMM.test(van) || !HHMM.test(tot) || tot < van) return { ok: false, fout: 'van/tot als UU:MM, tot niet vóór van' };
    const stap = d.stap == null || d.stap === '' ? 5 : Number(d.stap);
    if (STAPPEN.indexOf(stap) < 0) return { ok: false, fout: 'stap: 1, 5, 15 of 60 (minuten)' };
    const span = minuut(tot) - minuut(van) + 1;
    if (stap === 1 && span > MAX_RIJEN_MINUUT) return { ok: false, fout: 'stap 1 hooguit ' + MAX_RIJEN_MINUUT + ' minuten; kies een kortere van–tot of stap 5' };
    let vers = null;
    if (d.vers === true) {
      if (dag !== vandaag) vers = { ok: false, reden: 'alleen vandaag' };
      else if (nuMs() - versLaatst < VERS_MS) vers = { ok: false, reden: 'kort', weer_na: nlTijd(versLaatst + VERS_MS).slice(11, 16) };
      else { versLaatst = nuMs(); const r = io.leesDraai ? await metWacht(io.leesDraai, 60000) : { ok: false, reden: 'module' }; vers = { ok: r.ok === true, reden: r.reden || null }; }
    }
    const j = leesJson(path.join(io.homeyDir, 'meting', dag + '.json'));
    if (!j || !j.m || typeof j.m !== 'object') return { ok: true, opdracht: 'verloop', dag: dag, rijen: [], uitleg: 'geen Homey-meting voor ' + dag + ' (de meting loopt sinds 20-11-2026)', vers: vers };
    const blok = {};
    let gezien = 0, laatste = null;
    Object.keys(j.m).forEach(function (k) {
      if (!HHMM.test(k) || k < van || k > tot || !Array.isArray(j.m[k])) return;
      const r = j.m[k], m = minuut(k), b = m - (m % stap);
      gezien++; if (!laatste || k > laatste) laatste = k;
      const o = blok[b] || (blok[b] = { wmax: null, wsom: 0, wn: 0, a: [null, null, null], ev: null, n: 0 });
      const wt = getal(r[6]);
      o.wmax = hoogst(o.wmax, wt); if (wt != null) { o.wsom += wt; o.wn++; }
      for (let i = 0; i < 3; i++) o.a[i] = grootst(o.a[i], getal(r[i]));
      o.ev = hoogst(o.ev, getal(r[7])); o.n++;
    });
    const rijen = Object.keys(blok).map(Number).sort(function (a, b) { return a - b; }).map(function (b) {
      const o = blok[b];
      return [hhmm(b), o.wmax, o.wn ? Math.round(o.wsom / o.wn) : null, o.a[0], o.a[1], o.a[2], o.ev, o.n];
    });
    // Meterstanden van de uurrondes (UTC t → NL-tijd) en de afname daartussen: exact uit de meter, los van de minuutpieken.
    const standen = (Array.isArray(j.standen) ? j.standen : []).filter(function (s) { return s && Number.isFinite(Date.parse(s.t)) && getal(s.import_kwh) != null; })
      .sort(function (a, b) { return Date.parse(a.t) - Date.parse(b.t); });
    const tussen = [];
    for (let i = 1; i < standen.length; i++) {
      const a = standen[i - 1], b = standen[i];
      tussen.push({ van: nlTijd(Date.parse(a.t)).slice(11, 16), tot: nlTijd(Date.parse(b.t)).slice(11, 16), afname_kwh: rond(b.import_kwh - a.import_kwh, 3),
        teruglevering_kwh: getal(a.export_kwh) != null && getal(b.export_kwh) != null ? rond(b.export_kwh - a.export_kwh, 3) : null });
    }
    const u = { ok: true, opdracht: 'verloop', dag: dag, van: van, tot: tot, stap_min: stap,
      kolommen: ['tijd', 'vermogen_max_w', 'gem_minuutpiek_w', 'fase1_a', 'fase2_a', 'fase3_a', 'laadpaal_max_w', 'minuten_gemeten'],
      toelichting: 'per minuut is de hoogste 5-s-waarde bewaard; vermogen_max_w = hoogste daarvan in het blok, gem_minuutpiek_w = gemiddelde van die minuutpieken (ligt boven het echte gemiddelde; reken er geen kWh mee). kWh exact: uurrondes (meterstanden) of opdracht nu (afname vandaag).',
      rijen: rijen, minuten_gemeten: gezien, minuten_gevraagd: span, laatste_minuut: laatste, uurrondes: tussen, vers: vers };
    if (dag === vandaag) {
      const nuHm = nlTijd(nuMs()).slice(11, 16);
      if (!laatste || minuut(nuHm) - minuut(laatste) > 10) u.uitleg = 'de meting komt per uur binnen; na ' + (laatste || 'middernacht') + ' nog niets' + (d.vers === true ? '' : ' (vers:true haalt het laatste uur op)');
    }
    return u;
  }

  function uren(d) {
    const van = String(d.van || ''), tot = String(d.tot || d.van || ''), per = d.per == null || d.per === '' ? 'uur' : String(d.per);
    if (!dagGeldig(van) || !dagGeldig(tot) || tot < van) return { ok: false, fout: 'van/tot als JJJJ-MM-DD, tot niet vóór van' };
    if (per !== 'uur' && per !== 'dag') return { ok: false, fout: "per: 'uur' of 'dag'" };
    const n = dagVerschil(van, tot) + 1, max = per === 'uur' ? MAX_UUR_DAGEN : MAX_DAG_DAGEN;
    if (n > max) return { ok: false, fout: 'per ' + per + ' hooguit ' + max + ' dagen per vraag' };
    return metTibber(function (db) {
      const h = db.prepare('select home_id from verbruik order by van desc limit 1').get();
      if (!h) return { ok: false, fout: 'geen Tibber-uren in de tabel' };
      // substr(van, 1, 10) is de NL-datum: Tibber geeft de tijden met de Nederlandse offset; ruim selecteren en per rij nalopen
      const rij = db.prepare('select van, kwh, kosten, eenheidsprijs from verbruik where home_id = ? and substr(van, 1, 10) between ? and ? order by van').all(h.home_id, dagPlus(van, -1), dagPlus(tot, 1))
        .filter(function (r) { const t = Date.parse(r.van); return Number.isFinite(t) && nlDag(t) >= van && nlDag(t) <= tot; });
      const gevuld = rij.filter(function (r) { return getal(r.kwh) != null; });
      const laatste = gevuld.length ? gevuld[gevuld.length - 1].van : null;
      const u = { ok: true, opdracht: 'uren', van: van, tot: tot, per: per, uren_gevuld: gevuld.length, uren_leeg: rij.length - gevuld.length,
        laatste_gevuld_uur: laatste ? metOffset(laatste) || nlTijd(Date.parse(laatste)).slice(0, 16) : null,
        // Codex MOET 1: ontbrekend is null, nooit 0; kosten alleen over uren met kosten, en zeggen hoeveel er ontbreken
        totaal_kwh: gevuld.length ? rond(gevuld.reduce(function (s, r) { return s + r.kwh; }, 0), 3) : null,
        totaal_kosten_eur: gevuld.some(function (r) { return getal(r.kosten) != null; }) ? rond(gevuld.reduce(function (s, r) { return s + (getal(r.kosten) || 0); }, 0), 2) : null,
        uren_zonder_kosten: gevuld.filter(function (r) { return getal(r.kosten) == null; }).length };
      if (per === 'uur') {
        u.kolommen = ['uur', 'kwh', 'kosten_eur', 'prijs_kwh'];
        u.rijen = rij.map(function (r) { return [metOffset(r.van) || nlTijd(Date.parse(r.van)).slice(0, 16), rond(r.kwh, 3), rond(r.kosten, 4), rond(r.eenheidsprijs, 4)]; });
      } else {
        const dagen = {};
        rij.forEach(function (r) {
          const k = nlDag(Date.parse(r.van)), o = dagen[k] || (dagen[k] = [k, 0, 0, 0, 0]);
          if (getal(r.kwh) != null) { o[1] += r.kwh; o[3]++; if (getal(r.kosten) != null) { o[2] += r.kosten; o[4]++; } }
        });
        u.kolommen = ['dag', 'kwh', 'kosten_eur', 'uren_gevuld'];
        u.rijen = Object.keys(dagen).sort().map(function (k) { const o = dagen[k]; return [o[0], o[3] ? rond(o[1], 3) : null, o[4] ? rond(o[2], 2) : null, o[3]]; });
      }
      if (u.uren_leeg) u.uitleg = 'lege uren = nog niet binnen bij Tibber (loopt ± 8 uur achter; de pod haalt de uren 1× per dag op). Voor vandaag: opdracht verloop (Homey).';
      return u;
    }, { ok: false, fout: 'Tibber-tabel niet gevonden' });
  }

  function prijzen(d) {
    const vandaag = nlDag(nuMs());
    if (d.dag != null && d.dag !== '' && !dagGeldig(String(d.dag))) return { ok: false, fout: 'dag als JJJJ-MM-DD' };
    const dagen = d.dag ? [String(d.dag)] : [vandaag, dagPlus(vandaag, 1)];
    return metTibber(function (db) {
      const u = { ok: true, opdracht: 'prijzen', eenheid: 'euro per kWh, alles-in (incl. btw en energiebelasting)', dagen: {} };
      dagen.forEach(function (k) { u.dagen[k] = prijzenDag(db, k).map(function (x) { return { uur: x.uur, van: x.van, prijs_kwh: x.prijs_kwh, niveau: x.niveau }; }); });
      if (!d.dag && !u.dagen[dagen[1]].length) u.uitleg = 'prijzen voor morgen komen ± 13:00 bij Tibber binnen';
      return u;
    }, { ok: false, fout: 'Tibber-tabel niet gevonden' });
  }

  // ── wv5444: meetstekkers ──
  const PERIODES = { vandaag: ['today'], gisteren: ['yesterday'], week: ['last7Days', 'today'], maand: ['last31Days', 'today'] };
  const STAP_MS = { today: 300000, yesterday: 300000, last7Days: 3600000, last31Days: 21600000 };   // blokgrootte van Homey Insights (gemeten 31-12-2026)
  function stekkers() {
    const j = leesJson(path.join(io.homeyDir, 'meetstekkers.json'));
    return (Array.isArray(j) ? j : []).filter(function (x) { return x && typeof x.naam === 'string' && x.naam && typeof x.id === 'string'; });
  }
  function stekkerZoek(lijst, wat) {
    const w = String(wat).toLowerCase().trim();
    const exact = lijst.filter(function (x) { return x.naam.toLowerCase() === w; });
    if (exact.length) return exact;
    return lijst.filter(function (x) { return (Array.isArray(x.woorden) ? x.woorden : []).some(function (y) { return typeof y === 'string' && y && w.indexOf(y.toLowerCase()) >= 0; }); });
  }
  async function apparaat(d) {
    const lijst = stekkers(), namen = lijst.map(function (x) { return x.naam; });
    if (d.apparaat == null || d.apparaat === '') return { ok: true, opdracht: 'apparaat', meetstekkers: namen };
    const periode = d.periode == null || d.periode === '' ? 'vandaag' : String(d.periode);
    if (!Object.prototype.hasOwnProperty.call(PERIODES, periode)) return { ok: false, fout: 'periode: vandaag, gisteren, week, maand' };
    const gevonden = stekkerZoek(lijst, d.apparaat);
    if (gevonden.length !== 1) return { ok: false, fout: gevonden.length ? 'meer dan één meetstekker past; kies er één' : 'geen meetstekker met die naam', meetstekkers: namen };
    const r = io.stekkerDraai ? await metWacht(function () { return io.stekkerDraai(gevonden[0].id, PERIODES[periode]); }, 60000) : { ok: false, reden: 'module' };
    if (!r || r.ok !== true || !r.stand || !r.reeksen) return { ok: false, opdracht: 'apparaat', fout: 'Homey gaf de meetstekker nu niet (' + String((r && r.reden) || 'onbekend') + ')' };
    const t0 = Number.isFinite(Date.parse(r.tijd)) ? Date.parse(r.tijd) : nuMs(), vandaag = nlDag(t0);
    // blokken {t, ms, w}: bij week en maand komt vandaag uit de 5-minutenreeks en de rest uit de grove reeks
    const blokken = [];
    PERIODES[periode].forEach(function (naam) {
      (Array.isArray(r.reeksen[naam]) ? r.reeksen[naam] : []).forEach(function (x) {
        // Codex MOET 1: een blok van 6 uur loopt over middernacht; per uur splitsen, zodat elk uur bij zijn eigen dag en prijs hoort
        const ms = Math.min(STAP_MS[naam], 3600000);
        for (let t = x[0]; t < x[0] + STAP_MS[naam]; t += ms) {
          const dag = nlDag(t);
          if (naam === 'today' ? dag !== vandaag : dag >= vandaag) continue;
          blokken.push({ t: t, ms: ms, w: getal(x[1]), dag: dag });
        }
      });
    });
    blokken.sort(function (a, b) { return a.t - b.t; });
    if (periode === 'week' || periode === 'maand') {   // het venster van Homey schuift mee: de oudste dag is niet heel
      const eerste = dagPlus(vandaag, periode === 'week' ? -6 : -30);
      while (blokken.length && blokken[0].dag < eerste) blokken.shift();
    }
    const prijs = new Map();
    if (blokken.length) {
      try {
        metTibber(function (db) {
          const h = db.prepare('select home_id from prijs where totaal is not null order by van desc limit 1').get();
          if (!h) return;
          db.prepare('select van, totaal from prijs where home_id = ? and substr(van, 1, 10) between ? and ? and totaal is not null').all(h.home_id, dagPlus(blokken[0].dag, -1), dagPlus(vandaag, 1))
            .forEach(function (p) { const t = Date.parse(p.van); if (Number.isFinite(t) && getal(p.totaal) != null) prijs.set(t, p.totaal); });
        }, null);
      } catch (e) {}
    }
    function prijsVan(b) { const p = prijs.get(b.t - (b.t % 3600000)); return p == null ? null : p; }
    function dagMs(dag) {   // 23, 24 of 25 uur (zomer-/wintertijd)
      const t = Date.parse(dag + 'T00:00:00Z'); let n = 0;
      for (let i = -3; i < 27; i++) if (nlDag(t + i * 3600000) === dag) n++;
      return n * 3600000;
    }
    function optel() { return { kwh: 0, eur: 0, ms: 0, zonder: 0, max: null }; }
    function erbij(o, b) {
      if (b.w == null) return;
      const kwh = b.w * b.ms / 3.6e9, p = prijsVan(b);
      o.kwh += kwh; o.ms += b.ms; o.max = hoogst(o.max, b.w);
      if (p == null) o.zonder += b.ms; else o.eur += kwh * p;
    }
    // ontbrekend is null, nooit 0; kosten alleen als elk gemeten blok een prijs heeft
    function kwhVan(o) { return o.ms ? rond(o.kwh, 3) : null; }
    function eurVan(o) { return o.ms && !o.zonder ? rond(o.eur, 2) : null; }
    const totaal = optel(), groep = new Map(), perUur = periode === 'vandaag' || periode === 'gisteren';
    let eersteMeting = null;
    blokken.forEach(function (b) {
      if (b.w != null && eersteMeting == null) eersteMeting = b.t;
      erbij(totaal, b);
      const k = perUur ? metOffsetNl(b.t - (b.t % 3600000)) : b.dag;
      if (!groep.has(k)) groep.set(k, optel());
      erbij(groep.get(k), b);
    });
    const u = { ok: true, opdracht: 'apparaat', apparaat: gevonden[0].naam, periode: periode, gemeten: nlTijd(t0),
      nu: { vermogen_w: getal(r.stand.w), stekker_aan: typeof r.stand.aan === 'boolean' ? r.stand.aan : null }, teller_kwh: rond(r.stand.teller_kwh, 3),
      kwh: kwhVan(totaal), kosten_eur: eurVan(totaal), uren_gemeten: rond(totaal.ms / 3600000, 1), hoogste_blok_w: rond(totaal.max, 0),
      eerste_meting: eersteMeting == null ? null : nlTijd(eersteMeting).slice(0, 16),
      kolommen: [perUur ? 'uur' : 'dag', 'kwh', 'kosten_eur', 'uren_gemeten'],
      rijen: Array.from(groep.entries()).filter(function (g) { return g[1].ms; }).map(function (g) { return [g[0], kwhVan(g[1]), g[1].ms && !g[1].zonder ? rond(g[1].eur, 3) : null, rond(g[1].ms / 3600000, 1)]; }) };
    if (perUur) {   // wanneer liep hij: aaneengesloten blokken van 5 minuten boven 10 % van de hoogste waarde
      const drempel = Math.max(1, (totaal.max || 0) / 10), runs = [];
      let run = null;
      blokken.forEach(function (b) {
        if (b.w == null || b.w < drempel) { run = null; return; }
        if (!run) { run = { van: b.t, tot: b.t, kwh: 0 }; runs.push(run); }
        run.tot = b.t + b.ms; run.kwh += b.w * b.ms / 3.6e9;
      });
      u.liep = runs.slice(-24).map(function (x) { return { van: nlTijd(x.van).slice(11, 16), tot: nlTijd(x.tot).slice(11, 16), kwh: rond(x.kwh, 3) }; });
    } else {
      const heel = Array.from(groep.entries()).filter(function (g) { return g[0] !== vandaag && g[1].ms >= dagMs(g[0]); }).map(function (g) { return g[1]; });
      u.hele_dagen = heel.length;
      u.gemiddeld_per_hele_dag_kwh = heel.length ? rond(heel.reduce(function (s, o) { return s + o.kwh; }, 0) / heel.length, 2) : null;
      u.gemiddeld_per_hele_dag_eur = heel.length && heel.every(function (o) { return !o.zonder; }) ? rond(heel.reduce(function (s, o) { return s + o.eur; }, 0) / heel.length, 2) : null;
      if (periode === 'week') {
        const ma = dagPlus(vandaag, -((new Date(vandaag + 'T12:00:00Z').getUTCDay() + 6) % 7)), o = optel();
        blokken.forEach(function (b) { if (b.dag >= ma) erbij(o, b); });
        u.sinds_maandag = { vanaf: ma, kwh: kwhVan(o), kosten_eur: eurVan(o), uren_gemeten: rond(o.ms / 3600000, 1) };
      }
    }
    const uitleg = [];
    if (eersteMeting == null) uitleg.push('geen meting in deze periode');
    else if (eersteMeting - blokken[0].t > 0) uitleg.push('gemeten vanaf ' + u.eerste_meting + '; daarvoor is er niets, dus geen heel ' + (perUur ? 'etmaal' : periode === 'week' ? 'weekcijfer' : 'maandcijfer'));
    if (totaal.zonder) uitleg.push('kosten ontbreken: niet voor elk gemeten uur is er een Tibber-prijs');
    if (periode === 'maand') uitleg.push('Homey bewaart ouder dan een week per 6 uur: dagen en kosten zijn bij benadering');
    if (periode !== 'gisteren') uitleg.push('de laatste minuten van vandaag tellen nog niet mee');
    u.uitleg = uitleg.join('; ');
    return u;
  }

  // ── wv5475: welke stroompieken zijn bekend en welke niet ──
  const PIEK_MAX_DAGEN = 45, PIEK_STEKKER_MS = 5 * 60 * 1000;
  const piekStekkers = new Map();   // id → {t, blokken}: elke stekker hooguit eens per 5 minuten ophalen
  let piekLoopt = null;
  // ± 9 s per stekker (gemeten 1-1-2027): hooguit een minuut lezen, stekkers zonder geleerd profiel eerst; de rest volgt uit zijn profiel
  async function piekStekkersLees(lijst, geleerd) {
    const begin = Date.now();
    for (const x of lijst.filter(function (y) { return !geleerd[y.naam]; }).concat(lijst.filter(function (y) { return geleerd[y.naam]; }))) {
      const oud = piekStekkers.get(x.id);
      if (oud && nuMs() - oud.t <= PIEK_STEKKER_MS) continue;
      piekStekkers.set(x.id, null);
      if (!io.stekkerDraai || Date.now() - begin > 50000) continue;
      const r = await metWacht(function () { return io.stekkerDraai(x.id, ['yesterday', 'today']); }, 25000);
      if (r && r.ok === true && r.reeksen) piekStekkers.set(x.id, { t: nuMs(), blokken: [].concat(r.reeksen.yesterday || [], r.reeksen.today || []).filter(function (b) { return Array.isArray(b) && Number.isFinite(b[0]); }) });
    }
  }
  async function pieken(d) {
    const mod = path.join(__dirname, 'stroom-pieken.js');
    if (!fs.existsSync(mod)) return { ok: false, fout: 'stroom-pieken.js zit niet in deze release' };
    const P = require(mod), dagen = d.dagen == null || d.dagen === '' ? 14 : Number(d.dagen);
    if (!Number.isInteger(dagen) || dagen < 1 || dagen > PIEK_MAX_DAGEN) return { ok: false, fout: 'dagen: 1 t/m ' + PIEK_MAX_DAGEN };
    const vandaag = nlDag(nuMs()), rij = [], standen = [];
    for (let i = dagen - 1; i >= 0; i--) {
      const dag = dagPlus(vandaag, -i), j = leesJson(path.join(io.homeyDir, 'meting', dag + '.json'));
      rij.push({ dag: dag, m: j && j.m && typeof j.m === 'object' ? j.m : {} });   // een ontbrekende dag blijft een gat
      (j && Array.isArray(j.standen) ? j.standen : []).forEach(function (s) { if (s && Number.isFinite(Date.parse(s.t)) && getal(s.import_kwh) != null) standen.push([Date.parse(s.t), s.import_kwh]); });
    }
    const lijst = stekkers(), profielPad = path.join(io.homeyDir, 'stroom-profielen.json');
    if (!piekLoopt) piekLoopt = piekStekkersLees(lijst, leesJson(profielPad) || {}).finally(function () { piekLoopt = null; });   // gelijktijdige vragen delen één ronde
    await piekLoopt;
    const gelezen = lijst.filter(function (x) { return piekStekkers.get(x.id); }), niet = lijst.filter(function (x) { return !piekStekkers.get(x.id); }).map(function (x) { return x.naam; });
    standen.sort(function (a, b) { return a[0] - b[0]; });
    const venster = standen.length > 1 ? [standen[0][0], standen[standen.length - 1][0]] : null;
    const patronen = leesJson(path.join(io.homeyDir, 'stroom-patronen.json'));
    const u = P.overzicht({ dagen: rij, venster: venster, stekkers: gelezen.map(function (x) { return { naam: x.naam, blokken: piekStekkers.get(x.id).blokken }; }), stekkerNamen: lijst.map(function (x) { return x.naam; }), patronen: Array.isArray(patronen) ? patronen : [], profielen: leesJson(profielPad) || {}, msVan: P.msVan });
    if (!u.minuten_gemeten) return { ok: false, opdracht: 'pieken', fout: 'geen minutenmeting in deze dagen' };
    let opslagFout = null;
    try { if (Object.keys(u.profielen).length) P.profielBewaar(profielPad, u.profielen); } catch (e) { opslagFout = String(e.code || 'fout'); }
    const uren = u.minuten_gemeten / 60, basisKwh = u.basis_w ? rond(u.basis_w.reduce(function (a, b) { return a + b; }, 0) * uren / 1000, 1) : null;
    const meter = standen.length > 1 ? rond(standen[standen.length - 1][1] - standen[0][1], 1) : null;
    const dekking = venster ? u.minuten_gemeten / ((venster[1] - venster[0]) / 60000) : 0;   // onder 90 % gemeten is een rest niet te noemen
    const piekKwh = u.bekend.reduce(function (a, b) { return a + b.kwh; }, 0);
    const weg = { ok: true, opdracht: 'pieken', van: rij[0].dag, tot: vandaag, uren_gemeten: rond(uren, 0), meter_afname_kwh: meter, altijd_aan: u.basis_w ? { watt_per_fase: u.basis_w, watt: u.basis_w.reduce(function (a, b) { return a + b; }, 0), kwh: basisKwh } : null,
      laadpaal_kwh: u.laadpaal_kwh, bekend: u.bekend, onbekend: u.onbekend.filter(function (x) { return x.keren >= 3; }).slice(0, 15),
      losse_onbekend: u.onbekend.filter(function (x) { return x.keren < 3; }).length,
      minuten_dekking: venster ? rond(dekking, 2) : null,
      rest_kwh: meter == null || basisKwh == null || dekking < 0.9 ? null : rond(meter - basisKwh - u.laadpaal_kwh - piekKwh - u.onbekend.reduce(function (a, b) { return a + b.kwh_hooguit; }, 0), 0),
      stekkers_gelezen: gelezen.map(function (x) { return x.naam; }),
      uitleg: 'fase_w = sprong in watt op fase 1, 2, 3. hoe: gemeten = de stekker mat het zelf; profiel van de stekker = zelfde fase en hoogte op een moment zonder stekkermeting; patroon = herkend, niet gemeten. kwh en kwh_hooguit komen uit minuutpieken en zijn een bovengrens, vooral bij korter dan een minuut. Alleen sprongen vanaf ' + P.RAND + ' W; kleiner zit in altijd_aan of rest_kwh. rest_kwh is niet toegewezen (koken, licht, tv, wisselend verbruik). Overdag storen de zonnepanelen.' };
    if (niet.length) weg.stekkers_niet_gelezen = niet;
    if (opslagFout) weg.opslag_fout = 'geleerde stekkerprofielen niet bewaard (' + opslagFout + ')';
    return weg;
  }

  async function actie(d) {
    d = d && typeof d === 'object' ? d : {};
    const o = d.opdracht == null || d.opdracht === '' ? 'nu' : String(d.opdracht);
    if (o === 'nu') return nu();
    if (o === 'verloop') return verloop(d);
    if (o === 'uren') return uren(d);
    if (o === 'prijzen') return prijzen(d);
    if (o === 'apparaat') return apparaat(d);
    if (o === 'pieken') return pieken(d);
    return { ok: false, fout: 'opdracht: nu, verloop, uren, prijzen, apparaat, pieken' };
  }
  return { actie: actie };
}

module.exports = { maak: maak };
