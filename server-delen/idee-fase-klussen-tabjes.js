'use strict';
// server-delen/idee-fase-klussen-tabjes.js — uit server.js geknipt (regels 10801–11021 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appAgentsReg, appBroedWacht, appGeschiedenisRuw, appKlusNaam, appStaat, appStuur, appWerkvoorraad, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appKort, appMoetIets, appMoetLog, appVjAfgeleid, appVjDag, appVjOpJou, appVjPunten, appVjZichtbaar, appYmd
// ── wv1029: idee 14 fase 2 — klussen als tabjes in de machinekamer (ontwerp "Machinekamer - parallelle draden" § 4.3.2 a) ──
// Eén draad = één werkvoorraadrij met label machinekamer:. Rapport → draad via (1) het wv-nummer in het registerlabel, (2)
// werkvoorraad.job_id, (3) de keten ouder_job (een vervolgrij die job X zette, wijst met ouder_id naar de rij van X); lukt geen
// van drie, dan is het rapport draadloos. De app krijgt wat Agents al geeft (samenvatting, stand, tijden), nooit prompt, bron,
// notitie, geblokkeerd_door of het label; een reden is een code met een vaste zin, nooit vrije tekst uit de tikker.
const APP_DRADEN_UIT = path.join(APP_DATA, 'draden-uit');
const APP_DRADEN_MAX = { vastgelopen: 20, in_de_wacht: 60, gesloten: 120, berichten: 5 };
const APP_DRAAD_STARTEN_MS = 15 * 60000;
const APP_DRAAD_ZIN = {
  uit: 'tikker staat uit', pod: 'wacht tot de pod weer bereikbaar is', niet_primair: 'wacht tot de pod weer de hoofdkant is',
  uitrol: 'wacht tot een uitrol klaar is', pauze: 'pauze na een limiet', auto: 'wacht tot de opdrachten uit de auto klaar zijn',
  plekken: 'wacht op een vrije plek', eigen_max: 'wacht op een vrije plek', quotum: 'wacht op een verse meting van je weekbudget',
  ruimte: 'wacht op ruimte in je weekbudget',
  dagmax: 'dagmaximum bereikt, morgen weer', volgende_tik: 'start bij de volgende tik', na_lopend: 'start na een lopende klus',
  na_klus: 'start na een andere klus', bundel: 'gaat mee in de bundelronde (08:30, 13:30 of 18:30)', niet_voor: 'wacht op zijn starttijd',
  afwerk: 'wacht op de lopende afwerkklus', mislukt: 'mislukt', machinekamer: 'wacht op de machinekamer', onbekend: 'wacht op de tikker',
  // wv1853: een rij op "David: …" zonder open kaart is geen "wacht op jou"
  vrijgave: 'je reageerde; de klus gaat zo verder', geen_kaart: 'wacht op jou, maar er staat geen kaart open; de machinekamer ruimt dit op',
  kaart_onbekend: 'de kaarten zijn nu niet te lezen', ronde: 'je kaart is dicht; de Voor jou-ronde (07:15 of 17:15) zet de klus verder' };
const APP_DRAAD_DAG = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
function appDraadKlok(t) {
  const d = new Date(t);
  return isFinite(d) ? d.toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hour12: false }) : null;
}
function appDraadNietVoor(t, nu) {
  const d = Date.parse(t);
  const ymd = S.appYmd(d), dag = new Date(ymd + 'T12:00:00Z').getUTCDay();
  if (ymd === S.appYmd(nu)) return 'niet vóór ' + appDraadKlok(d);
  if (d - nu < 6 * 86400000) return 'niet vóór ' + APP_DRAAD_DAG[dag] + ' ' + appDraadKlok(d);
  return 'niet vóór ' + Number(ymd.slice(8, 10)) + '-' + Number(ymd.slice(5, 7)) + ' ' + appDraadKlok(d);
}
// Zelfde datumregel als machinekamer.wv_doorwerk_datum (laatste d-m-jjjj in de tekst) en de grens in de claim van de tikker
function appDraadDoorwerk(t) {
  if (!t) return false;
  const m = String(t).match(/(\d{1,2})-(\d{1,2})-(20\d\d)/g);
  if (!m) return false;
  const p = /(\d{1,2})-(\d{1,2})-(20\d\d)/.exec(m[m.length - 1]);
  const ymd = p[3] + '-' + String(p[2]).padStart(2, '0') + '-' + String(p[1]).padStart(2, '0');
  return ymd >= '2026-10-11';
}
const APP_DRAAD_RUIMTE = { gestart: 1, niets_startklaar: 1, dagmax: 1, ruimte: 1 };
// Reden van een open rij, in de volgorde van § 4.3.2 c: eerst wat de rij zelf tegenhoudt, dan het oordeel van de laatste tik.
function appDraadReden(w, poort, byId, reg, nu) {
  const lopend = function (j) { const x = reg[j]; return !!(x && (x.status === 'pending' || x.status === 'running')); };
  if (w.niet_voor && Date.parse(w.niet_voor) > nu) return { code: 'niet_voor', zin: appDraadNietVoor(w.niet_voor, nu) };
  const wo = Array.isArray(w.wacht_op) ? w.wacht_op : [];
  if (w.wacht_item_open === true) {
    const v = wo.map(function (d) { const m = /^item:(\d+)$/.exec(String(d)); return m ? byId[m[1]] : null; })
      .filter(function (x) { return x && x.status !== 'klaar'; })[0];
    return { code: 'na_klus', zin: v && v.samenvatting ? 'start na de klus ' + S.appKort(appKlusNaam(v), 160) : APP_DRAAD_ZIN.na_klus };
  }
  if (wo.some(function (d) { return !/^item:/.test(String(d)) && lopend(String(d)); })) return { code: 'na_lopend', zin: APP_DRAAD_ZIN.na_lopend };
  if (w.soort === 'nacontrole') return { code: 'bundel', zin: APP_DRAAD_ZIN.bundel };
  const p = poort || {}, code = APP_DRAAD_ZIN[p.code] || p.code === 'gestart' || p.code === 'niets_startklaar' ? p.code : 'onbekend';
  const algemeen = function () {
    if (code === 'gestart' || code === 'niets_startklaar') return { code: 'volgende_tik', zin: APP_DRAAD_ZIN.volgende_tik };
    if ((code === 'plekken' || code === 'eigen_max') && Number.isInteger(code === 'plekken' ? p.lopend : p.eigen))
      return { code: code, zin: 'wacht op een vrije plek: er lopen al ' + (code === 'plekken' ? p.lopend : p.eigen) + ' klussen' };
    return { code: code, zin: APP_DRAAD_ZIN[code] || APP_DRAAD_ZIN.onbekend };
  };
  // Fable-diffreview wv1029 #1: 'ruimte' komt ook uit de vroege tankpoort (mag_* null, blokkeert ook doorwerk)
  if (appDraadDoorwerk(w.doorwerk_opdracht) && w.soort !== 'afwerk') return APP_DRAAD_RUIMTE[code] && p.mag_david != null ? { code: 'volgende_tik', zin: APP_DRAAD_ZIN.volgende_tik } : algemeen();
  // Fable-diffreview wv1029 #2: een afwerkrij (wv1345) start één tegelijk, alleen in Davids trede, ook buiten het eigen maximum
  if (w.soort === 'afwerk') {
    if (Object.keys(byId).some(function (k) { const x = byId[k]; return x.soort === 'afwerk' && (x.status === 'starten' || x.status === 'gestart'); })) return { code: 'afwerk', zin: APP_DRAAD_ZIN.afwerk };
    if ((APP_DRAAD_RUIMTE[code] || code === 'eigen_max') && p.mag_david != null) return p.mag_david ? { code: 'volgende_tik', zin: APP_DRAAD_ZIN.volgende_tik } : p.dagmax === true ? { code: 'dagmax', zin: APP_DRAAD_ZIN.dagmax } : { code: 'ruimte', zin: APP_DRAAD_ZIN.ruimte };
    return algemeen();
  }
  const mag = w.herkomst === 'david' ? p.mag_david : p.mag_eigen;
  if (mag === false && APP_DRAAD_RUIMTE[code]) return p.dagmax === true ? { code: 'dagmax', zin: APP_DRAAD_ZIN.dagmax } : { code: 'ruimte', zin: APP_DRAAD_ZIN.ruimte };
  return algemeen();
}
// wv1853 (David 28-10: "allemaal niet aan te klikken"): wat de kaart van een rij op "David: …" is. Alleen een open kaart (punt) maakt
// hem "wacht op jou"; later = in de wacht tot die dag; gedaan = komt vrij (appVjVrijgeefLater of de ronde); geen kaart = vastgelopen.
function appDraadKaart(w, vj, a, vandaag, nu) {
  if (!vj) return { stand: 'onbekend' };
  const bw = appBroedWacht(w, vj, a, vandaag);
  const open = bw.filter(function (x) { return x.stand === 'open' && x.punt != null; })[0];
  if (open) return { stand: 'open', punt: open.punt };
  const bij = vj.filter(function (p) { return ((p.herkomst && Array.isArray(p.herkomst.wv)) ? p.herkomst.wv : []).some(function (n) { return Number(n) === Number(w.id); }); })
    .sort(function (x, y) { return y.id - x.id; });
  // review #6: samengevoegd → de open kaart waarin hij opging
  const doel = bij.filter(function (p) { return p.status === 'samengevoegd' && p.samengevoegd_in; })
    .map(function (p) { return vj.filter(function (q) { return q.sleutel === p.samengevoegd_in && S.appVjZichtbaar(q, vandaag); })[0]; }).filter(Boolean)[0];
  if (doel) return { stand: 'open', punt: doel.id };
  const later = bij.filter(function (p) { return p.status === 'later' && /^\d{4}-\d{2}-\d{2}$/.test(String(p.later_tot || '')); })[0];
  if (later) return { stand: 'later', tot: later.later_tot };
  // review #3: "gaat zo verder" alleen na Davids eigen Gedaan-tik van < 1 dag (dat geeft appVjVrijgeefLater vrij); anders de ronde
  const g = bij[0] && bij[0].status === 'gedaan' ? bij[0] : null;
  if (g) return { stand: g.gesloten_door === 'david' && /: David tikte Gedaan/.test(String(g.bewijs || '')) && nu - Date.parse(g.gesloten_op || '') < 86400000 ? 'gedaan' : 'ronde' };
  return { stand: 'geen' };
}
// wv5489: dezelfde kaart, maar met de regel van appVjOpJou: al beantwoord = gaat zo verder; een andere plek of ook wachtend op een klus = in de wacht
function appDraadKaartNu(w, inv, vandaag, nu) {
  const k = appDraadKaart(w, inv.vj, inv.a, vandaag, nu);
  if (w.wacht_item_open === true) return { stand: 'na_klus' };
  if (k.stand !== 'open' || !inv.opJou) return k;
  const r = inv.opJou.rij(w);
  return !r ? { stand: 'gedaan' } : r.plek ? { stand: 'plek', plek: r.plek } : { stand: 'open', punt: r.punt };
}
// Pure indeling (getoetst in de poorttoets). in: {items, stand, reg, log, moet, vj, a, nu}
function appDradenUit(inv) {
  const nu = inv.nu, reg = inv.reg || {}, items = Array.isArray(inv.items) ? inv.items : [];
  const stand = inv.stand || {}, poort = stand.laatste_poort || null;
  const byId = {};
  items.forEach(function (w) { if (w && w.id != null) byId[String(w.id)] = w; });
  const mk = items.filter(function (w) { return w && /^\s*machinekamer\s*:/i.test(String(w.label || '')); });
  // Koppeling job → wv: (1) registerlabel, (2) job_id van de rij, (3) ouder_job van een vervolgrij → haar ouder_id
  const jobWv = {};
  const zet = function (j, wv) { if (j && wv != null && byId[String(wv)] && jobWv[j] == null) jobWv[j] = Number(wv); };
  Object.keys(reg).forEach(function (j) { const m = /^(?:machinekamer|socev):wv(\d+) /.exec(String((reg[j] || {}).label || '')); if (m) zet(j, m[1]); });
  items.forEach(function (w) { if (w.job_id) zet(String(w.job_id), w.id); });
  items.forEach(function (w) { if (w.ouder_job && w.ouder_id != null) zet(String(w.ouder_job), w.ouder_id); });
  const jobsVan = {};
  Object.keys(jobWv).forEach(function (j) { (jobsVan[jobWv[j]] = jobsVan[jobWv[j]] || []).push(j); });
  // Rapporten per draad (nieuwste eerst, ≤ 5) en de app-log-id → agent_job voor de vragen
  const berichten = {}, logJob = {};
  (inv.log || []).slice().sort(function (x, y) { return String(y.t).localeCompare(String(x.t)); }).forEach(function (x) {
    if (!x || !x.agent_job || !x.job_id) return;
    logJob[x.job_id] = String(x.agent_job);
    const wv = jobWv[String(x.agent_job)];
    if (wv == null) return;
    const l = berichten[wv] = berichten[wv] || [];
    if (l.length < APP_DRADEN_MAX.berichten) l.push(x.job_id);
  });
  // Open vragen volgens Moet iets (zelfde functie als Voor jou), per draad
  const vraagVan = {};
  (inv.moet || []).forEach(function (m) {
    if (!m || m.soort !== 'vraag' || m.kanaal !== 'machinekamer') return;
    const wv = jobWv[logJob[m.job_id]];
    if (wv != null && !vraagVan[wv]) vraagVan[wv] = { punt: m.punt, bericht: m.job_id };
  });
  const wachtDavid = function (w) { return w.status === 'geblokkeerd' && /^\s*david/i.test(String(w.geblokkeerd_door || '')); };
  const vandaag = S.appYmd(nu);
  const kaartVan = {};   // wv1853: per rij op David één keer de kaartstand
  mk.forEach(function (w) { if (wachtDavid(w)) kaartVan[w.id] = appDraadKaartNu(w, inv, vandaag, nu); });
  // Ontdubbelen (review #1): een klare rij met vraag wordt niet 🟠 als een vervolgrij van deze klus al op jou wacht met een open kaart
  // (wv1853: zonder open kaart is de vervolgrij geen tabje, dan blijft de vraag in het rapport het tabje)
  const vervolgWacht = function (w) {
    const js = jobsVan[w.id] || [];
    return mk.some(function (g) { return wachtDavid(g) && kaartVan[g.id].stand === 'open' && (Number(g.ouder_id) === Number(w.id) || (g.ouder_job && js.indexOf(String(g.ouder_job)) >= 0)); });
  };
  const t = function (x) { const v = Date.parse(x || ''); return isFinite(v) ? new Date(v).toISOString() : null; };
  const basis = function (w, stand_, reden) {
    const d = { wv: Number(w.id), onderwerp: S.appKort(appKlusNaam(w), 200), stand: stand_,
      reden: reden ? reden.code : null, zin: reden ? reden.zin : null, sinds: null, aangemaakt: t(w.aangemaakt),
      vervolg_van: w.ouder_id != null && byId[String(w.ouder_id)] ? Number(w.ouder_id) : null, punt: null, vraag: null,
      berichten: berichten[w.id] || [] };
    return d;
  };
  const uit = { wacht_op_jou: [], loopt: [], vastgelopen: [], in_de_wacht: [], gesloten: [] };
  mk.forEach(function (w) {
    const job = w.job_id ? reg[w.job_id] : null;
    let d;
    if (wachtDavid(w)) {
      const k = kaartVan[w.id];
      if (k.stand === 'open') { d = basis(w, 'wacht_op_jou', null); d.sinds = d.aangemaakt; d.punt = k.punt; uit.wacht_op_jou.push(d); return; }
      if (k.stand === 'geen') { d = basis(w, 'vastgelopen', { code: 'geen_kaart', zin: APP_DRAAD_ZIN.geen_kaart }); d.sinds = t(w.bijgewerkt); uit.vastgelopen.push(d); return; }
      const code = k.stand === 'plek' || k.stand === 'na_klus' ? k.stand : k.stand === 'later' ? 'later' : k.stand === 'gedaan' ? 'vrijgave' : k.stand === 'ronde' ? 'ronde' : 'kaart_onbekend';
      d = basis(w, 'in_de_wacht', { code: code, zin: code === 'later' ? 'op later gezet tot ' + S.appVjDag(k.tot) : code === 'plek' ? k.plek : APP_DRAAD_ZIN[code] });
      d.sinds = code === 'later' ? t(k.tot + 'T07:00:00+01:00') : t(w.bijgewerkt);
      uit.in_de_wacht.push(d); return;
    }
    if (w.status === 'klaar' && vraagVan[w.id] && !vervolgWacht(w)) {
      d = basis(w, 'wacht_op_jou', null); d.sinds = d.aangemaakt; d.vraag = vraagVan[w.id].punt;
      if (d.berichten.indexOf(vraagVan[w.id].bericht) < 0) d.berichten = [vraagVan[w.id].bericht].concat(d.berichten).slice(0, APP_DRADEN_MAX.berichten);
      uit.wacht_op_jou.push(d); return;
    }
    if (w.status === 'starten' || w.status === 'gestart') {
      const loopt = job && (job.status === 'pending' || job.status === 'running');
      const sindsT = w.status === 'starten' ? Date.parse(w.bijgewerkt || '') : Date.parse(w.gestart_op || '');
      // Fable-diffreview wv1029 #6: een leeg register (net na een herstart) is geen meting dat de job weg is
      if (loopt || (!job && ((isFinite(sindsT) && nu - sindsT < APP_DRAAD_STARTEN_MS) || !Object.keys(reg).length))) {
        d = basis(w, 'loopt', null); d.sinds = t(w.gestart_op) || (job && job.started ? new Date(job.started).toISOString() : null) || t(w.bijgewerkt);
        uit.loopt.push(d); return;
      }
      if (job && job.status === 'done' && job.ok) { d = basis(w, 'gesloten', null); d.sinds = job.ended ? new Date(job.ended).toISOString() : t(w.bijgewerkt); uit.gesloten.push(d); return; }
      d = basis(w, 'vastgelopen', { code: job && job.status === 'done' ? 'mislukt' : 'machinekamer', zin: job && job.status === 'done' ? APP_DRAAD_ZIN.mislukt : APP_DRAAD_ZIN.machinekamer });
      d.sinds = t(w.bijgewerkt); uit.vastgelopen.push(d); return;
    }
    if (w.status === 'mislukt' || w.status === 'geblokkeerd') {
      d = basis(w, 'vastgelopen', { code: w.status === 'mislukt' ? 'mislukt' : 'machinekamer', zin: w.status === 'mislukt' ? APP_DRAAD_ZIN.mislukt : APP_DRAAD_ZIN.machinekamer });
      d.sinds = t(w.bijgewerkt); uit.vastgelopen.push(d); return;
    }
    if (w.status === 'open') {
      d = basis(w, 'in_de_wacht', appDraadReden(w, poort, byId, reg, nu));
      d.sinds = w.niet_voor && Date.parse(w.niet_voor) > nu ? t(w.niet_voor) : d.aangemaakt;
      uit.in_de_wacht.push(d); return;
    }
    if (w.status === 'klaar' || w.status === 'vervallen') {
      const k = t(w.klaar_op) || t(w.bijgewerkt);
      if (k && S.appYmd(Date.parse(k)) === vandaag) { d = basis(w, 'gesloten', null); d.sinds = k; uit.gesloten.push(d); }
    }
  });
  const opT = function (k, omgekeerd) { return function (x, y) { const c = String(x[k] || '').localeCompare(String(y[k] || '')); return omgekeerd ? -c : c; }; };
  uit.wacht_op_jou.sort(opT('aangemaakt'));
  uit.loopt.sort(opT('sinds'));
  uit.vastgelopen.sort(opT('sinds', true));
  uit.gesloten.sort(opT('sinds', true));
  const aantal = { vastgelopen: uit.vastgelopen.length, in_de_wacht: uit.in_de_wacht.length, gesloten: uit.gesloten.length };
  ['vastgelopen', 'in_de_wacht', 'gesloten'].forEach(function (k) { uit[k] = uit[k].slice(0, APP_DRADEN_MAX[k]); });
  return Object.assign(uit, { aantal: aantal,
    tikker: { code: poort && poort.code ? (APP_DRAAD_ZIN[poort.code] || poort.code === 'gestart' || poort.code === 'niets_startklaar' ? poort.code : 'onbekend') : null,
      stand_van: stand.laatste_tik ? appDraadKlok(stand.laatste_tik) : null } });
}
function appDradenLeeg(fout) {
  return { ok: true, fout: fout, wacht_op_jou: [], loopt: [], vastgelopen: [], in_de_wacht: [], gesloten: [],
    aantal: { vastgelopen: 0, in_de_wacht: 0, gesloten: 0 }, tikker: null };
}
async function appDraden(req, res, a) {
  res._app.stil = true;   // de app ververst elke 30 s zolang de machinekamer zichtbaar is: geen auditregel bij 200
  if (fs.existsSync(APP_DRADEN_UIT)) return appStuur(res, 200, { ok: true, uit: true });
  let wv;
  try { wv = await appWerkvoorraad(); if (!wv || !Array.isArray(wv.items)) throw new Error('werkvoorraad zonder items'); }
  catch (e) { logError('app-draden', e); return appStuur(res, 200, appDradenLeeg('de klussen zijn nu niet te lezen')); }
  const nu = Date.now();
  let log = [], vj = null, moet = [];
  try { const r = await appGeschiedenisRuw('machinekamer', S.appMoetLog); if (r.fout) throw r.fout; log = r.items; } catch (e) { logError('app-draden', e); log = []; }
  try { vj = await S.appVjPunten(); } catch (e) { logError('app-draden', e); vj = null; }
  // Zonder kaarten geen betrouwbare ontdubbeling: dan geen open vragen (een klare klus sluit gewoon)
  // Fable-diffreview wv1029 #3: de zwaarste stap van Voor jou; hooguit elke 20 s (zoals de werkvoorraad-cache), gedeeld over apparaten
  const mc = appStaat.dradenMoet;
  if (vj && mc && nu - mc.op < 20000) moet = mc.moet;
  else if (vj) { try { moet = await S.appMoetIets(vj, nu, await S.appVjAfgeleid(vj, nu)); appStaat.dradenMoet = { op: nu, moet: moet }; } catch (e) { logError('app-draden', e); moet = []; } }
  let uit, opJou = null;
  if (vj) { try { opJou = await S.appVjOpJou(nu); } catch (e) { logError('app-draden', e); } }   // wv5489
  try { uit = appDradenUit({ opJou: opJou, items: wv.items, stand: wv.stand, reg: appAgentsReg(), log: log, moet: moet, vj: vj, a: a, nu: nu }); }
  catch (e) { logError('app-draden', e); return appStuur(res, 200, appDradenLeeg('de klussen zijn nu niet in te delen')); }
  appStuur(res, 200, Object.assign({ ok: true, fout: null }, uit));
}
  return { appDraden, appDradenUit };
};
