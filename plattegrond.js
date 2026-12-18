'use strict';
// wv4886 (David 17-12-2026 12:09, doorgeefvraag 77df27cd "Ja, en bouw door"): OVIS Plattegrond — kern.
// WAAROM. David maakte met Gemini een plattegrond-app voor Tolgaarde en wil die in de eigen app: kamers bewerkbaar, met een koppeling naar
// de agendaplanning (artsenrooster) en de pc-voorraad. HOE. Eén json per locatie in PLATTEGROND_DIR (<locatie>.json). De tekening (viewBox,
// omtrek, muren, vorm per kamer) komt uit het zaaibestand (mk-scripts/plattegrond/zaai.py) en is in fase 1 NIET via de app te wijzigen; de
// app wijzigt alleen gegevens: per kamer naam/code/oppervlakte/soort/kleur/mensen/initialen/notitie/labelplek, de kamertypes, en de pc-lijst.
// Elke opslag = nieuwe rev; de vorige versie gaat naar geschiedenis/<locatie>/<rev>.json (laatste MAX_VERSIES). Puur: geen serverafhankelijkheden.
// Bouwplan: vault 01_Ontwikkeling/OVIS Plattegrond - bouwplan (17-12-2026).md.
const fs = require('fs'), path = require('path');

const ID = /^[a-z0-9-]{1,60}$/;
const LOC = /^[a-z][a-z-]{1,29}$/;
const KLEUR = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const INIT = /^[A-Za-z][A-Za-z.]{0,7}$/;
const MAX_KAMERS = 200, MAX_PCS = 400, MAX_SOORTEN = 30, MAX_VERSIES = 60;

function tekst(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
function lang(v, max) { return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max); }
function getal(v, min, max, anders) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!isFinite(n)) return anders;
  return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
}
function bestand(map, loc) { return path.join(map, loc + '.json'); }
function geschMap(map, loc) { return path.join(map, 'geschiedenis', loc); }

function lees(map, loc) {
  if (!LOC.test(String(loc || ''))) return null;
  try { const d = JSON.parse(fs.readFileSync(bestand(map, loc), 'utf8')); return d && typeof d === 'object' ? d : null; }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

function locaties(map) {
  let namen = [];
  try { namen = fs.readdirSync(map).filter((n) => /\.json$/.test(n)).map((n) => n.slice(0, -5)).filter((n) => LOC.test(n)); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  return namen.sort().map((id) => {
    let naam = id;
    try { const d = lees(map, id); if (d && d.locatie && d.locatie.naam) naam = tekst(d.locatie.naam, 60); } catch (e) { /* kapot bestand: id als naam */ }
    return { id, naam };
  });
}

// Initialen uit een roostertitel ("MU 9-17 uur" → "MU", "SvH" → "SvH"); een volledige naam ("Hanneke ter Riet") geeft null.
function roosterInit(titel) {
  const m = /^([A-Za-z][A-Za-z.]{0,7})(?=$|[\s,;:(-])/.exec(String(titel || '').trim());
  if (!m) return null;
  const w = m[1];
  // een gewoon woord (hoofdletter + alleen kleine letters, ≥ 4 tekens) is een naam, geen initialen
  if (/^[A-Z][a-z]{3,}$/.test(w)) return null;
  return w;
}

// Rooster koppelen aan kamers: per dag per arts de kamers waarvan de initialen gelijk zijn (hoofdletterongevoelig).
function roosterKoppel(doc, dagen) {
  const perInit = new Map();
  (doc && Array.isArray(doc.kamers) ? doc.kamers : []).forEach((k) => {
    (Array.isArray(k.initialen) ? k.initialen : []).forEach((i) => {
      const s = String(i).toLowerCase();
      if (!perInit.has(s)) perInit.set(s, []);
      perInit.get(s).push(k.id);
    });
  });
  return (Array.isArray(dagen) ? dagen : []).map((d) => ({
    datum: String(d.datum || '').slice(0, 10),
    artsen: (Array.isArray(d.artsen) ? d.artsen : []).map((t) => {
      const titel = tekst(t, 80), init = roosterInit(titel);
      return { titel, init, kamers: init ? (perInit.get(init.toLowerCase()) || []).slice() : [] };
    }),
  }));
}

// Wat de app mag wijzigen, samengevoegd met de bewaarde versie. Geeft { ok, doc, wat } of { ok:false, fout }.
function samenvoeg(oud, nieuw) {
  if (!oud || typeof oud !== 'object' || !Array.isArray(oud.kamers)) return { ok: false, fout: 'geen bewaarde plattegrond' };
  if (!nieuw || typeof nieuw !== 'object') return { ok: false, fout: 'geen gegevens' };
  const vb = Array.isArray(oud.viewBox) && oud.viewBox.length === 4 ? oud.viewBox.map(Number) : [0, 0, 1000, 1000];
  const xMin = vb[0], yMin = vb[1], xMax = vb[0] + vb[2], yMax = vb[1] + vb[3];
  const doc = JSON.parse(JSON.stringify(oud));

  // kamertypes
  let soorten = doc.soorten || [];
  if (nieuw.soorten !== undefined) {
    if (!Array.isArray(nieuw.soorten) || nieuw.soorten.length > MAX_SOORTEN) return { ok: false, fout: 'kamertypes: hooguit ' + MAX_SOORTEN };
    const gezien = new Set();
    soorten = [];
    for (const s of nieuw.soorten) {
      const id = String(s && s.id || '');
      if (!ID.test(id) || gezien.has(id)) return { ok: false, fout: 'kamertype met ongeldige of dubbele code' };
      gezien.add(id);
      const kleur = String(s.kleur || '');
      if (!KLEUR.test(kleur)) return { ok: false, fout: 'kamertype "' + tekst(s.naam, 40) + '": kleur moet #rrggbb zijn' };
      soorten.push({ id, naam: tekst(s.naam, 60) || id, kleur });
    }
  }
  const soortIds = new Set(soorten.map((s) => s.id));
  doc.soorten = soorten;

  // kamers: alleen bestaande; vorm blijft
  let kWijz = 0;
  const nk = new Map();
  if (nieuw.kamers !== undefined) {
    if (!Array.isArray(nieuw.kamers) || nieuw.kamers.length > MAX_KAMERS) return { ok: false, fout: 'kamers: hooguit ' + MAX_KAMERS };
    nieuw.kamers.forEach((k) => { if (k && ID.test(String(k.id || ''))) nk.set(String(k.id), k); });
  }
  doc.kamers = doc.kamers.map((k) => {
    const n = nk.get(k.id);
    const uit = Object.assign({}, k);
    if (n) {
      uit.naam = tekst(n.naam, 80);
      uit.sub = tekst(n.sub, 40);
      uit.opp = tekst(n.opp, 20);
      uit.soort = soortIds.has(String(n.soort || '')) ? String(n.soort) : '';
      uit.kleur = KLEUR.test(String(n.kleur || '')) ? String(n.kleur) : '';
      uit.mensen = tekst(n.mensen, 120);
      uit.initialen = Array.from(new Set((Array.isArray(n.initialen) ? n.initialen : []).map((i) => tekst(i, 8)).filter((i) => INIT.test(i)))).slice(0, 8);
      uit.notitie = lang(n.notitie, 1000);
      const l = n.label && typeof n.label === 'object' ? n.label : {};
      const ol = k.label || {};
      uit.label = { x: getal(l.x, xMin, xMax, ol.x || 0), y: getal(l.y, yMin, yMax, ol.y || 0), verberg: l.verberg === true };
    } else if (!soortIds.has(String(uit.soort || ''))) uit.soort = '';
    if (JSON.stringify(uit) !== JSON.stringify(k)) kWijz++;
    return uit;
  });
  const kamerIds = new Set(doc.kamers.map((k) => k.id));

  // pc's: de lijst uit de app vervangt de bewaarde
  let pWijz = 0;
  if (nieuw.pcs !== undefined) {
    if (!Array.isArray(nieuw.pcs) || nieuw.pcs.length > MAX_PCS) return { ok: false, fout: "pc's: hooguit " + MAX_PCS };
    const gezien = new Set();
    const oudP = new Map((oud.pcs || []).map((p) => [p.id, JSON.stringify(p)]));
    const pcs = [];
    for (const p of nieuw.pcs) {
      const id = String(p && p.id || '');
      if (!ID.test(id) || gezien.has(id)) return { ok: false, fout: 'pc met ongeldige of dubbele code' };
      gezien.add(id);
      const uit = {
        id, code: tekst(p.code, 20), werkplek: tekst(p.werkplek, 80),
        kamer: kamerIds.has(String(p.kamer || '')) ? String(p.kamer) : '',
        systeem: tekst(p.systeem, 120), status: tekst(p.status, 40), notitie: lang(p.notitie, 500),
        opKaart: p.opKaart === true, x: getal(p.x, xMin, xMax, (xMin + xMax) / 2), y: getal(p.y, yMin, yMax, (yMin + yMax) / 2),
      };
      // wv4904: inventaris-ID en Davids keuze van de nummering. Alleen bewaard als de app ze meestuurt, zodat een pc zonder die velden
      // byte-gelijk blijft (anders telde de eerste Bewaar na de uitrol elke pc als gewijzigd). "" = David haalde het ID bewust weg.
      if (typeof p.inventaris_id === 'string') uit.inventaris_id = tekst(p.inventaris_id, 20);
      if (p.nummering === 'plattegrond' || p.nummering === 'inventaris') uit.nummering = p.nummering;
      if (oudP.get(id) !== JSON.stringify(uit)) pWijz++;
      pcs.push(uit);
    }
    (oud.pcs || []).forEach((p) => { if (!gezien.has(p.id)) pWijz++; });
    doc.pcs = pcs;
  }
  const delen = [];
  if (kWijz) delen.push(kWijz + (kWijz === 1 ? ' kamer' : ' kamers'));
  if (pWijz) delen.push(pWijz + (pWijz === 1 ? ' pc' : " pc's"));
  if (JSON.stringify(doc.soorten) !== JSON.stringify(oud.soorten || [])) delen.push('kamertypes');
  return { ok: true, doc, wat: delen.join(', ') };
}

function schrijfAtoom(f, obj) {
  const tmp = f + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, f);
}

// Nieuwe versie wegschrijven; de huidige gaat naar de geschiedenis. rev moet gelijk zijn aan de bewaarde (anders 409).
function bewaar(map, loc, nieuw, rev, nuIso, wat) {
  const oud = lees(map, loc);
  if (!oud) return { ok: false, status: 404, fout: 'onbekende locatie' };
  if (Number(rev) !== Number(oud.rev)) return { ok: false, status: 409, fout: 'De plattegrond is intussen ergens anders gewijzigd; laad opnieuw.', doc: oud };
  const doc = Object.assign({}, nieuw, { rev: (Number(oud.rev) || 0) + 1, bijgewerkt: nuIso, wat: wat || '' });
  const gm = geschMap(map, loc);
  fs.mkdirSync(gm, { recursive: true, mode: 0o700 });
  schrijfAtoom(path.join(gm, String(oud.rev) + '.json'), oud);
  schrijfAtoom(bestand(map, loc), doc);
  snoei(map, loc);
  return { ok: true, doc };
}

function snoei(map, loc) {
  const gm = geschMap(map, loc);
  let revs = [];
  try { revs = fs.readdirSync(gm).map((n) => /^(\d+)\.json$/.exec(n)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => b - a); } catch (e) { return; }
  revs.slice(MAX_VERSIES).forEach((r) => { try { fs.unlinkSync(path.join(gm, r + '.json')); } catch (e) { /* weg is weg */ } });
}

function versies(map, loc) {
  const huidig = lees(map, loc);
  if (!huidig) return null;
  const uit = [{ rev: huidig.rev, bijgewerkt: huidig.bijgewerkt || null, wat: huidig.wat || '', huidig: true }];
  const gm = geschMap(map, loc);
  let revs = [];
  try { revs = fs.readdirSync(gm).map((n) => /^(\d+)\.json$/.exec(n)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => b - a); } catch (e) { /* nog geen geschiedenis */ }
  revs.forEach((r) => {
    try { const d = JSON.parse(fs.readFileSync(path.join(gm, r + '.json'), 'utf8')); uit.push({ rev: r, bijgewerkt: d.bijgewerkt || null, wat: d.wat || '' }); }
    catch (e) { /* kapotte versie overslaan */ }
  });
  return uit;
}

// Een oude versie terugzetten = als nieuwe rev opslaan (de huidige gaat zelf de geschiedenis in, dus ook dit is terug te draaien).
function terug(map, loc, naarRev, rev, nuIso) {
  const f = path.join(geschMap(map, loc), String(Number(naarRev)) + '.json');
  if (!/^\d+$/.test(String(naarRev)) || !fs.existsSync(f)) return { ok: false, status: 404, fout: 'die versie bestaat niet (meer)' };
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  return bewaar(map, loc, d, rev, nuIso, 'terug naar versie ' + Number(naarRev));
}

// ── wv4904 (Broedstoof idee 49, fase 2 punt 2): pc's gekoppeld aan de pc-inventaris van 7-11-2026.
// WAAROM. De pc-codes op de plattegrond (TG-01 … TG-12, per werkplek) wijken af van de inventaris-ID's (per bestelling). David kiest per pc
// welke nummering geldt; niet zelf rechtzetten. HOE. Het koppelbestand <map>/inventaris/<locatie>.json (mk-scripts/plattegrond/inventaris.py,
// gemeten uit de inventaris: werkplek + model) is een VOORSTEL naast Davids plattegrond; het verandert zijn bewaarde stand niet. Wat David in de
// app bewaart (pc.inventaris_id, pc.nummering) gaat voor. pcInventaris geeft per pc: het geldende inventaris-ID, waar het vandaan komt, de
// inventarisregel, of plattegrondcode en inventaris-ID botsen (zolang David niet koos), en wat de inventaris onder déze code verstaat als dat
// een andere pc is ("TG-01 is in de inventaris de pc voor Backoffice links").
function inventarisLees(map, loc) {
  if (!LOC.test(String(loc || ''))) return null;
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(map, 'inventaris', loc + '.json'), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (!d || typeof d !== 'object' || !Array.isArray(d.items)) return null;
  const items = d.items.filter((x) => x && typeof x.id === 'string').slice(0, MAX_PCS).map((x) => ({ id: tekst(x.id, 20), model: tekst(x.model, 80),
    processor: tekst(x.processor, 40), ram: tekst(x.ram, 30), ssd: tekst(x.ssd, 30), windows: tekst(x.windows, 30), status: tekst(x.status, 120), bestemming: tekst(x.bestemming, 80) }));
  const koppeling = {};
  const ids = new Set(items.map((x) => x.id));
  Object.entries(d.koppeling && typeof d.koppeling === 'object' ? d.koppeling : {}).forEach(([pc, id]) => { if (ID.test(pc) && ids.has(id)) koppeling[pc] = id; });
  return { bron: tekst(d.bron, 120), gemeten: tekst(d.gemeten, 40), items, koppeling };
}
function leeg(v) { const n = norm(v); return !n; }   // "–", "-", "" tellen als geen code
function pcInventaris(doc, inv, p) {
  const items = inv && Array.isArray(inv.items) ? inv.items : [];
  const perId = new Map(items.map((x) => [norm(x.id), x]));
  const eigen = typeof p.inventaris_id === 'string';
  const id = eigen ? p.inventaris_id : (inv && inv.koppeling && inv.koppeling[p.id]) || '';
  const item = id ? perId.get(norm(id)) || null : null;
  const nummering = p.nummering === 'plattegrond' || p.nummering === 'inventaris' ? p.nummering : '';
  const botsing = !!id && !leeg(p.code) && norm(p.code) !== norm(id) && !nummering;
  // wat verstaat de inventaris onder deze plattegrondcode, als dat een andere pc is
  let anders = null;
  if (!leeg(p.code) && norm(p.code) !== norm(id)) {
    const x = perId.get(norm(p.code));
    if (x) anders = { id: x.id, model: x.model, bestemming: x.bestemming };
  }
  return { inventaris_id: id, bron: id ? (eigen ? 'bewaard' : 'inventaris') : '', item, botsing, nummering, anders };
}

// ── wv4887 (Broedstoof idee 49, meetpunt 2): Socev leest de plattegrond mee via POST /smal/plattegrond (server-delen/plattegrond.js).
// Alleen lezen. Hieronder de pure delen: kamers en pc's kort maken en terugvinden op wat David zegt ("SK-4", "sk4", "Suzan", "TG-5").
// Zoeken = eerst exact op genormaliseerde code/id/naam/initialen, pas als dat niets geeft op een stuk tekst. De tekening (vormen, muren)
// gaat niet mee: Socev heeft er niets aan en het antwoord blijft klein.
function norm(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/\d+/g, (g) => String(Number(g))); }
function kamerRef(doc, id) {
  const k = (doc && Array.isArray(doc.kamers) ? doc.kamers : []).find((x) => x.id === id);
  return k ? { id: k.id, naam: k.naam || '', code: k.sub || '' } : null;
}
function soortNaam(doc, id) { const s = (doc && Array.isArray(doc.soorten) ? doc.soorten : []).find((x) => x.id === id); return s ? s.naam : ''; }
function pcKort(doc, p, inv) {
  const uit = { id: p.id, code: p.code || '', werkplek: p.werkplek || '', kamer: kamerRef(doc, p.kamer), systeem: p.systeem || '', status: p.status || '',
    notitie: p.notitie || '', op_kaart: p.opKaart === true };
  // wv4904: inventaris-ID en, bij een botsing, beide nummers; Socev kiest niet, David kiest in de app
  const i = pcInventaris(doc, inv, p);
  uit.inventaris_id = i.inventaris_id || null;
  if (i.item) uit.inventaris = { model: [i.item.model, i.item.processor, i.item.ram].filter(Boolean).join(', '), status: i.item.status, bestemming: i.item.bestemming };
  if (i.botsing) uit.botsing = 'plattegrond zegt ' + p.code + ', inventaris zegt ' + i.inventaris_id + '; David kiest in de app welke geldt';
  if (i.nummering) uit.geldt = i.nummering === 'inventaris' ? 'inventarisnummer (David koos)' : 'plattegrondnummer (David koos)';
  if (i.anders) uit.let_op = 'in de inventaris is ' + i.anders.id + ' een andere pc (' + [i.anders.model, i.anders.bestemming && 'voor ' + i.anders.bestemming].filter(Boolean).join(', ') + ')';
  return uit;
}
function kamerKort(doc, k) {
  return { id: k.id, naam: k.naam || '', code: k.sub || '', soort: soortNaam(doc, k.soort), opp: k.opp || '', mensen: k.mensen || '',
    initialen: Array.isArray(k.initialen) ? k.initialen.slice() : [], notitie: k.notitie || '',
    pcs: (doc.pcs || []).filter((p) => p.kamer === k.id).map((p) => ({ code: p.code || '', werkplek: p.werkplek || '', status: p.status || '' })) };
}
function vind(lijst, zoek, exact, los) {
  const z = norm(zoek);
  if (!z) return [];
  const e = lijst.filter((x) => exact(x).some((v) => norm(v) === z));
  if (e.length) return e;
  const t = String(zoek).toLowerCase().trim();
  return lijst.filter((x) => los(x).some((v) => String(v || '').toLowerCase().indexOf(t) >= 0));
}
function kamerVind(doc, zoek) {
  return vind(doc.kamers || [], zoek, (k) => [k.id, k.sub, k.naam].concat(k.initialen || []), (k) => [k.naam, k.sub, k.mensen, k.notitie]);
}
// wv4904: exact zoeken kijkt ook naar het inventaris-ID; "TG-05" kan dus twee pc's geven (plattegrond en inventaris). Het antwoord zegt per pc
// beide nummers, zodat Socev niet hoeft te kiezen.
function pcVind(doc, zoek, inv) {
  return vind(doc.pcs || [], zoek, (p) => [p.id, p.code, pcInventaris(doc, inv, p).inventaris_id], (p) => [p.code, p.werkplek, p.systeem, p.notitie]);
}

module.exports = { kamerKort, kamerVind, kamerRef, pcKort, pcVind, pcInventaris, inventarisLees, norm, lees, locaties, samenvoeg, bewaar, versies, terug, roosterKoppel, roosterInit, LOC, MAX_VERSIES };
