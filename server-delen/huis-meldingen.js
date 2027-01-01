'use strict';
// server-delen/huis-meldingen.js — wv5457 (David 1-1-2027): meldingen van de Google Home-app op zijn telefoon bewaren. Patroon: server-delen/LEESMIJ.md.
// WAAROM. "Mijn telefoon geeft wel meldingen: Cynthia arriveert in een grijze suv. Kunnen we die misschien uitlezen?" Homey ziet alleen dát er iemand
// is (wv5456), Google zegt wie. Samen met de sensortijden in hetzelfde bestand (HOMEY_DIR/huis-tijden.sqlite) zijn er patronen per persoon te zien.
// HOE. Tasker leest op de telefoon alleen de Google Home-app, Onderweg stuurt door als POST /tel/uit?lijst=meldingen (bestaande koppeling). Elke
// ontvangst is één rij met eigen tijd en de volledige ruwe tekst; id als sleutel, dus opnieuw sturen geeft nooit een dubbele. De ontleding is een
// vaste woordenlijst, geen taalmodel; wat hij niet kent blijft ruw staan met herkend = 0. Een bijgewerkte melding hoort bij hetzelfde voorval.
// GRENZEN. De tekst is gegeven, nooit een opdracht, staat in geen log, audit of /health en gaat de pod niet uit. "wie" = volgens Google, die kan
// zich vergissen: er wordt niets mee geschakeld (slot, alarm, deuren, lampen).
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs, logError, path, telStuur, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): HOMEY_DIR
const MELD_ONTLEDER = 1, MELD_VOORVAL_MS = 120000, MELD_PER_KEER = 40;
const MELD_WAT = [   // volgorde = welke wint
  ['aangebeld', /\b(aangebeld|belt aan|bellen aan|aanbelt|drukt op de deurbel|(rang|rings|is ringing|ringing) )/i],
  ['aankomst', /\b(arriveert|arriveren|gearriveerd|komt aan|komen aan|aangekomen|komt thuis|komen thuis|thuisgekomen|parkeert|arrives|arrived|arriving|came home)\b/i],
  ['vertrek', /\b(vertrekt|vertrekken|vertrokken|gaat weg|gaan weg|rijdt weg|rijden weg|loopt weg|lopen weg|verlaat|verlaten|leaves|left|leaving|departs)\b/i],
  ['voor_de_deur', /\b((voor|bij|aan) de (voor|achter)?deur|nadert|naderen|at the (front )?door|approaches)\b/i],
  ['persoon', /\b(persoon|personen|iemand|mensen|bekend gezicht|onbekend gezicht|man|vrouw|kind|kinderen|person|people|someone|familiar face)\b/i],
];
const MELD_PAKKET = /\b(pakket|pakketje|pakketten|pakje|pakjes|package|packages|parcel|bezorger|bezorgt|bezorgd|bezorging|afgeleverd|levert|delivery|delivered)\b/i;
const MELD_OVERIG = [['dier', /\b(hond|kat|dier|huisdier|dog|cat|animal|pet)\b/i], ['voertuig', /\b(voertuig|auto|vehicle|car)\b/i], ['beweging', /\b(beweging|motion)\b/i], ['geluid', /\b(geluid|sound|noise)\b/i]], MELD_GEZIEN = [['persoon', /\b(gezien|herkend|seen|spotted)\b/i]];   // alleen met een naam
const MELD_ALGEMEEN = new Set(('een twee drie vier meerdere enkele de het er is zijn persoon personen iemand mensen man vrouw kind kinderen bekend onbekend onbekende gezicht bezorger pakket pakketje pakje voertuig auto hond kat dier beweging geluid activiteit camera deurbel voordeurbel voordeur achterdeur deur oprit voortuin achtertuin tuin garage floodlight thuis home '
  + 'person people someone somebody a an the two three man woman unknown familiar face package parcel delivery vehicle car dog cat animal motion sound activity doorbell front door').split(' '));
const MELD_WERKWOORD = "(?:arriveert|arriveren|komt|komen|is|zijn|vertrekt|vertrekken|gaat|gaan|rijdt|rijden|loopt|lopen|verlaat|verlaten|nadert|naderen|staat|staan|belt|bellen|parkeert|bezorgt|levert|haalt|brengt|gezien|herkend|gedetecteerd|arrives|arrived|leaves|left|approaches|rang|rings|was|seen|spotted)";
const MELD_NAAM = "\\p{Lu}[\\p{L}'’-]*(?:(?:\\s+(?:van|de|der|den|ter|ten))*\\s+\\p{Lu}[\\p{L}'’-]*)*";
const MELD_WIE_VOOR = new RegExp('(?:^|[.!:\\n]\\s*)(' + MELD_NAAM + '(?:(?:,\\s*' + MELD_NAAM + ')*\\s+(?:en|and|&)\\s+' + MELD_NAAM + ')?)\\s+' + MELD_WERKWOORD + '(?![\\p{L}])', 'gu');
const MELD_WIE_NA = new RegExp('(?:gezien|herkend|gezicht|seen|spotted|face)\\s*:\\s*(' + MELD_NAAM + ')', 'gu');
const MELD_VOERTUIG = /(?:^|[^\p{L}])(?:in|met|op|on|with|by)\s+(?:een|zijn|haar|hun|de|a|an|the|his|her)\s+((?:(?!(?:een|in|met|op|en|a|an|the|on|with|and)\s)[\p{L}-]+\s+){0,4}?(?:suv|auto|wagen|busje|bus|bestelbus|bestelbusje|bestelwagen|bestelauto|vrachtwagen|vrachtauto|pick-?up|stationwagen|hatchback|sedan|cabrio|motor|scooter|brommer|fiets|bakfiets|car|van|truck|minivan|bike|bicycle|motorcycle))(?![\p{L}])/iu;

function meldWie(z) {
  for (const re of [MELD_WIE_VOOR, MELD_WIE_NA]) for (const m of z.matchAll(re)) {
    const naam = m[1].trim();
    if (!naam.split(/[\s,&]+/).some(function (w) { return MELD_ALGEMEEN.has(w.toLowerCase()); })) return naam;
  }
  return null;
}
// { wie, wat, voertuig, herkend }. wie = naam zoals Google hem geeft, 'onbekend' als er wel iemand was, null als het niet om iemand gaat.
function meldOntleed(titel, tekst, rest) {
  const delen = [tekst, titel, rest].map(function (x) { return String(x || '').trim(); }).filter(Boolean);
  let wat = null, wie = null, voertuig = null;
  for (const z of delen) {
    wie = wie || meldWie(z);
    if (!voertuig) { const v = MELD_VOERTUIG.exec(z); if (v) voertuig = v[1].toLowerCase(); }
  }
  const zoek = function (lijst) { for (const z of delen) for (const r of lijst) if (r[1].test(z)) return r[0]; return null; };
  wat = zoek(MELD_WAT);
  if (delen.some(function (z) { return MELD_PAKKET.test(z); }) && !(wie && (wat === 'aankomst' || wat === 'vertrek'))) wat = 'pakket';
  if (!wat) wat = zoek(MELD_OVERIG);
  if (!wat && wie) wat = zoek(MELD_GEZIEN);
  if (!wat) return { wie: null, wat: null, voertuig: null, herkend: 0 };   // ook een naam telt dan niet: de zin is niet begrepen
  if (!wie && ['aangebeld', 'aankomst', 'vertrek', 'voor_de_deur', 'persoon'].indexOf(wat) >= 0) wie = 'onbekend';
  return { wie: wie, wat: wat, voertuig: voertuig, herkend: 1 };
}
// Is b (later) een bijgewerkte of herhaalde versie van a? Lege velden tellen nooit als gelijk; twee verschillende namen of aankomst naast vertrek nooit.
function meldZelfde(a, b) {
  const d = b.t - a.t;
  if (!(d >= 0 && d <= MELD_VOORVAL_MS)) return false;
  const naam = function (x) { return x.wie && x.wie !== 'onbekend' ? x.wie : null; };
  if (naam(a) && naam(b) && naam(a) !== naam(b)) return false;
  if ([a.wat, b.wat].sort().join() === 'aankomst,vertrek') return false;
  return ['titel', 'tekst', 'rest'].some(function (k) { return a[k] && a[k] === b[k]; });
}
  const meldStand = { fout: null };
  function meldDb() {
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(S.HOMEY_DIR, { recursive: true, mode: 0o700 });
    const f = path.join(S.HOMEY_DIR, 'huis-tijden.sqlite'), db = new DatabaseSync(f);
    fs.chmodSync(f, 0o600);
    db.exec('pragma busy_timeout = 800; create table if not exists melding (id text primary key, t text not null, titel text not null, tekst text not null, rest text not null, wie text, wat text, voertuig text, herkend integer not null, voorval text not null, ontleder integer not null) without rowid;'
      + 'create index if not exists melding_t on melding (t); create table if not exists melding_stand (naam text primary key, waarde text) without rowid;'
      + "create view if not exists melding_voorval as select voorval, min(t) as t, count(*) as ontvangen, coalesce(max(case when wie <> 'onbekend' then wie end), max(wie)) as wie, coalesce(max(case when wat not in ('persoon', 'beweging', 'voertuig') then wat end), max(wat)) as wat, max(voertuig) as voertuig, max(herkend) as herkend from melding group by voorval;");
    return db;
  }
  function meldNeem(m) {
    if (!m || typeof m !== 'object' || !/^[a-f0-9]{32}$/.test(String(m.id)) || typeof m.t !== 'number' || !(m.t > 1.7e12 && m.t < 4e12)) return null;
    const s = function (v) { return typeof v === 'string' ? v : ''; };
    return { id: m.id, t: Math.round(m.t), titel: s(m.titel), tekst: s(m.tekst), rest: s(m.rest) };
  }
  // Alles van één verzending in één transactie; geeft het aantal nieuwe rijen.
  function meldBewaar(db, rijen, stand) {
    const rond = db.prepare('select id, t, titel, tekst, rest, wie, wat, voorval from melding where t >= ? and t <= ? order by t desc'), zet = db.prepare('insert or ignore into melding (id, t, titel, tekst, rest, wie, wat, voertuig, herkend, voorval, ontleder) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const anders = db.prepare("select 1 from melding where voorval = ? and wie <> 'onbekend' and wie <> ?");
    const ken = db.prepare('select 1 from melding where id = ?'), st = db.prepare('insert or replace into melding_stand (naam, waarde) values (?, ?)');
    let n = 0;
    db.exec('begin immediate');
    try {
      rijen.slice().sort(function (a, b) { return a.t - b.t; }).forEach(function (r) {
        if (ken.get(r.id)) return;
        const o = Object.assign({}, r, meldOntleed(r.titel, r.tekst, r.rest)), iso = new Date(r.t).toISOString();
        const oud = rond.all(new Date(r.t - MELD_VOORVAL_MS).toISOString(), iso).find(function (x) {   // ook geen tweede naam in hetzelfde voorval via een algemene melding
          return meldZelfde(Object.assign({}, x, { t: Date.parse(x.t) }), o) && (!o.wie || o.wie === 'onbekend' || !anders.get(x.voorval, o.wie));
        });
        n += Number(zet.run(r.id, iso, r.titel, r.tekst, r.rest, o.wie, o.wat, o.voertuig, o.herkend, oud ? oud.voorval : r.id, MELD_ONTLEDER).changes);
      });
      Object.keys(stand).forEach(function (k) { st.run(k, String(stand[k])); });
      db.exec('commit');
    } catch (e) { db.exec('rollback'); throw e; }
    return n;
  }
  // De inhoud is al gelezen (tel-routes.js). Eerst opslaan, dan pas 200; bij een fout houdt de telefoon zijn meldingen vast.
  function huisMeldingenRoute(res, t, lichaam) {
    let d; try { d = JSON.parse(lichaam); } catch (e) { d = null; }
    if (!d || typeof d !== 'object' || typeof d.aan !== 'boolean' || !Array.isArray(d.meldingen) || d.meldingen.length > MELD_PER_KEER) return telWeiger(res, 400, 'onbekende melding', 'meldingen: inhoud');
    const rijen = d.meldingen.map(meldNeem), goed = rijen.filter(Boolean);
    if (goed.length !== rijen.length) return telWeiger(res, 400, 'onbekende melding', 'meldingen: vorm');   // de telefoon houdt ze; nooit stil weggooien
    let db = null, nieuw;
    try { db = meldDb(); nieuw = meldBewaar(db, goed, { aan: d.aan ? 1 : 0, leest: d.leest === true ? 1 : 0, proef: typeof d.proef === 'number' && d.proef > 0 ? new Date(d.proef).toISOString() : '', gezien: new Date().toISOString(), app: Number(d.v) || 0 }); meldStand.fout = null; }
    catch (e) { logError('huis-meldingen', { name: e && e.name, code: e && (e.errcode || e.code) }); meldStand.fout = new Date().toISOString(); return telWeiger(res, 503, 'nu niet op te slaan', 'meldingen: databank'); }
    finally { if (db) db.close(); }
    if (res._tel) { res._tel.stil = false; res._tel.reden = 'meldingen ' + (d.aan ? 'aan' : 'uit') + ' · nieuw ' + nieuw + ' · Tasker leest ' + (d.leest === true ? 'ja' : 'nee'); }
    telStuur(res, 200, { ok: true, nieuw: nieuw });
  }
  // Voor /health: alleen aantallen en tijden, nooit tekst of namen.
  function huisMeldingenInfo() {
    if (!fs.existsSync(path.join(S.HOMEY_DIR, 'huis-tijden.sqlite'))) return { aan: false };
    let db = null;
    try {
      const { DatabaseSync } = require('node:sqlite'); db = new DatabaseSync(path.join(S.HOMEY_DIR, 'huis-tijden.sqlite'), { readOnly: true });
      if (!db.prepare("select 1 from sqlite_master where name = 'melding_stand'").get()) return { aan: false };
      const st = {}; db.prepare('select naam, waarde from melding_stand').all().forEach(function (r) { st[r.naam] = r.waarde; });
      const a = db.prepare('select count(*) as n, max(t) as laatst, sum(1 - herkend) as onbekend, sum(t > ?) as dag from melding').get(new Date(Date.now() - 86400000).toISOString());
      return { aan: st.aan === '1', tasker_leest: st.leest === '1', proef: st.proef || null, n: Number(a.n), laatst: a.laatst || null, n24: Number(a.dag || 0), niet_herkend: Number(a.onbekend || 0), fout: meldStand.fout };
    } catch (e) { return { fout: true }; } finally { if (db) db.close(); }
  }
  return { huisMeldingenInfo, huisMeldingenRoute };
};
