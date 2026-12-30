'use strict';
// server-delen/snel-antwoord.js — wv5214 (26-12-2026): een simpele vraag in het gesprek krijgt meteen HET antwoord. Nieuw deel (geen knipsel); patroon: LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_IO, SERVER_ECHT, VAULT, appAgendaApi, appEenRegel, appLeesStreng, appOntmasker, appRijWeg, appSchrijfJson, appTijdKort, crypto, eindjesSql, facturenOpen, fs, harvesterClaude, jobs, logError, pakjes, pakjesOnderwerpen, path, rolPrimair, schrijfLog, vaultzoek, velden, zoekSnel, zoekSnelRpc, zoekSnelTot } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, APP_KANALEN, APP_UIT, DEFAULT_WS, appLogLees, appNaBeurt, appSbRpc, facturenRoutes, nmbrsSmal, nu, verlofSmal, verlofTeam
// ── wv5214 (David 26-12-2026 ± 16:50): "Wat is …'s adres? … 2 seconden klaar. Dat duurt nu soms heel lang." ──────────────────────────────
// WAAROM. Zijn korte vragen kostten 22 s (helft) tot 87 s (1 op 10): de grote sessie leest er miljoenen tokens geschiedenis voor. Het opzoeken zelf duurt
// milliseconden. HOE. appBeurt vraagt hier eerst snelProbeer(): kent een vast register het antwoord zeker (snel-feit.js: elk woord van de vraag verklaard),
// dan is dat het antwoord en start er geen beurt (snelBeurt: de job is meteen klaar). Anders de gewone weg; er blijft dan niets staan.
//   · Niet in chat_log: de Poortwachter koppelt daar Davids laatste rij aan Socevs rij ervóór (zelfde reden als Zoek snel, wv1252). Wel in het app-log.
//   · De grote sessie krijgt vraag en antwoord mee bij de eerstvolgende beurt in hetzelfde gesprek (snelStaart), zodat "en zijn mail?" klopt.
//   · "Zoek verder" onder het antwoord stuurt "Zoek verder: <vraag>": gaat altijd de gewone weg.
// BRONNEN. Nmbrs: nachtkopie nmbrs/mensen.json (0600) met woonadres, telefoon, mail, geboortedatum, uren en dienstverband van alle medewerkers, ververst na de
// dagelijkse ronde (sinds wv5382 ook het BSN). Gekozen boven live vragen: live kost 0,5–2,3 s per bedrijf, hangt aan een sleutel die verloopt en aan de ochtendronde. Contacten: de hele
// lijst uit de databank in het geheugen, met de contactregels uit de personeelsdossiers erbij. Diensten: hooguit een paar uur oud (bij een vraag ververst hij achter het antwoord om). De rest wordt per vraag gelezen (rooster, agenda, pakjes, facturen, bank).
// MIDDENWEG. Past het in geen register maar is het wel een simpele vraag (snel-midden.js mag()), dan zoekt de pod zelf (snel-zoek.js) en doet één kleine
// modelvraag zonder geschiedenis en zonder gereedschap. Gemeten 26-12 op Davids eigen vragen: helft 2,6 s, 1 op 10 3,5 s, geen fout antwoord. De grote beurt
// wacht daar hooguit MIDDEN_WACHT_MS op; zegt het model NIET, of klopt een getal niet met de bron, dan gaat de vraag gewoon door en blijft er niets staan.
// UIT zonder herstart: bestand /opt/data/snel-antwoord-uit (alles) of /opt/data/snel-midden-uit (alleen de middenweg). /health.snel_antwoord: tellingen, tijden en standen; geen vraag, naam of antwoord.
const SNEL_UIT = process.env.SNEL_UIT || '/opt/data/snel-antwoord-uit';
const NMBRS_MAP = process.env.NMBRS_DIR || '/opt/data/nmbrs', MENSEN = path.join(NMBRS_MAP, 'mensen.json');
const MIDDEN_UIT = process.env.MIDDEN_UIT || '/opt/data/snel-midden-uit', MIDDEN_MODEL = 'claude-opus-5-6', MIDDEN_WACHT_MS = 7000;
const SNEL_KANALEN = { hoofd: true, machinekamer: true };
const SNEL_MS = 1500;                 // zo lang houdt een vraag de gewone weg hooguit op (alleen als de vorm al past)
const NMBRS_OUD_MS = 8 * 86400000;    // oudere personeelskopie = geen snel antwoord over mensen
const PRAKTIJKADRES = ['Tolplaats 3', 'Hamersveldseweg 72a', 'Hamersveldseweg 72', 'Asschatterweg 219', 'Korte Geer 8'];
let SF = null, SM = null, SB = null, DI = null, MI = null;
try { SF = require('./snel-feit.js'); SM = require('./snel-mensen.js'); SB = require('./snel-bronnen.js'); DI = require('./diensten.js'); } catch (e) { logError('snel-antwoord-laden', e); SF = null; }
try { MI = { midden: require('./snel-midden.js'), zoek: require('./snel-zoek.js'), natoets: require('./zoek-snel.js').natoets }; } catch (e) { logError('snel-midden-laden', e); MI = null; }
const stand = { n: 0, goed: 0, soort: {}, reden: {}, ms: [], traag: 0, verder: 0, midden: { n: 0, goed: 0, niet: {}, ms: [], teLaat: 0, kosten: 0 }, mensen: null, ronde: null };
const dagNl = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
const metGrens = (p, ms) => new Promise((k, m) => { const t = setTimeout(() => m(new Error('te traag')), ms); Promise.resolve(p).then((x) => { clearTimeout(t); k(x); }, (e) => { clearTimeout(t); m(e); }); });

// ── de nachtkopie uit Nmbrs ──
let rondeBezig = false;
async function snelMensenRonde(bron) {
  if (!SM || rondeBezig || !rolPrimair()) return { ok: false, reden: rondeBezig ? 'bezig' : 'nu niet' };
  rondeBezig = true;
  try {
    const db = new (require('node:sqlite').DatabaseSync)(path.join(NMBRS_MAP, 'nmbrs.sqlite'), { readOnly: true });
    let bedrijven, hist = {}, namen = {}, kop;
    try {
      kop = JSON.parse(fs.readFileSync(path.join(NMBRS_MAP, 'koppeling.json'), 'utf8'));
      bedrijven = db.prepare('SELECT id FROM bedrijf').all().map((r) => ({ id: r.id, code: ((kop.bedrijven || {})[r.id] || {}).entiteit || 'HOLD' }));
      db.prepare("SELECT medewerker, soort, data FROM historie WHERE soort IN ('dienstverband', 'functie', 'rooster')").all().forEach((r) => { const h = hist[r.medewerker] = hist[r.medewerker] || {}; (h[r.soort] = h[r.soort] || []).push(JSON.parse(r.data)); });
      db.prepare('SELECT id, data FROM medewerker').all().forEach((r) => { (hist[r.id] = hist[r.id] || {}).voornaam = JSON.parse(r.data).firstName; });
    } finally { db.close(); }
    Object.keys(kop.medewerkers || {}).forEach((id) => { const p = kop.medewerkers[id]; if (typeof p === 'string') namen[id] = p.split('/').pop().replace(/\.md$/, '').split(' - ')[0].trim(); });
    let mensen = [];
    for (const b of bedrijven) {
      const lees = async (wat) => { const r = await S.nmbrsSmal({ opdracht: 'vraag', eindpunt: '/companies/{companyId}/employees/' + wat, params: { companyId: b.id }, query: {} }, { mk: true }), j = r && r.j;
        if (!j || j.ok !== true || j.onvolledig || j.afgekapt || !Array.isArray(j.data)) throw new Error('Nmbrs ' + wat + ': ' + (j && (j.reden || j.status) || 'geen antwoord')); return j.data; };
      const adressen = await lees('addresses'), info = await lees('personalinfo');
      let prive = []; try { prive = await lees('privateInfos'); } catch (e) { logError('snel-mensen-bsn', e); }   // wv5382: zonder BSN blijft de rest gewoon werken
      mensen = mensen.concat(SM.nmbrsMensen({ bedrijven: { [b.id]: b.code }, info: info.map((x) => Object.assign({ _bedrijf: b.id }, x)), adressen, prive, historie: hist, namen, vandaag: dagNl(Date.now()) }));
    }
    if (!mensen.length) throw new Error('geen medewerkers');
    const tmp = MENSEN + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ op: new Date().toISOString(), mensen }), { mode: 0o600 }); fs.renameSync(tmp, MENSEN);
    stand.ronde = { op: new Date().toISOString(), ok: true, mensen: mensen.length, bron };
    lijst.sleutel = null; warm();
    schrijfLog(S.nu() + ' snel-antwoord ' + velden({ opdracht: 'mensen', ok: true, mensen: mensen.length, bron }));
    return { ok: true, mensen: mensen.length };
  } catch (e) { logError('snel-mensen', e); stand.ronde = { op: new Date().toISOString(), ok: false, bron }; return { ok: false, reden: String(e.message).slice(0, 80) }; }
  finally { rondeBezig = false; }
}

// ── de mensenlijst in het geheugen: bouwen kost ± 0,4 s rekenen, dus alleen als een bron veranderde; het verversen loopt achter de vraag om ──
const lijst = { l: null, op: null, sleutel: null, t: 0, bezig: null }, LIJST_MS = 20 * 60000;
const DOSSIERMAPPEN = ['10_Zakelijk/Tolgaarde/Medewerkers', '10_Zakelijk/Groenhouten/Medewerkers', '10_Zakelijk/POT_POH_GGZ/Medewerkers'];
function dossiers() {   // alleen de contactregels; lezen via vault-veilig (geen symlinks)
  const uit = []; let merk = '';
  DOSSIERMAPPEN.forEach((m) => { let l = []; try { l = fs.readdirSync(path.join(VAULT, m)); } catch (e) { return; }
    l.filter((x) => /\.md$/.test(x) && / - /.test(x)).sort().forEach((x) => { const pad = m + '/' + x; try { const st = fs.lstatSync(path.join(VAULT, pad)); if (!st.isFile() || st.size > 400000) return; merk += x + st.mtimeMs + ';'; uit.push(pad); } catch (e) {} }); });
  return { merk: crypto.createHash('sha256').update(merk).digest('hex').slice(0, 16), lees: () => uit.map((pad) => { try { return SM.dossier(pad, require('./vault-veilig.js').lees(path.join(VAULT, pad), 'utf8', { max: 400000 })); } catch (e) { return null; } }).filter(Boolean) };
}
// wv5382: BSN, BIG en AGB van praktijkhouders en waarnemers staan op één naslagpagina; verandert die, dan telt dat bij de eerstvolgende vraag.
const STAMPAD = '10_Zakelijk/_Gedeeld/Stamgegevens personen.md';
const stamMerk = () => { try { const st = fs.lstatSync(path.join(VAULT, STAMPAD)); return st.isFile() ? st.mtimeMs + '/' + st.size : ''; } catch (e) { return ''; } };
function stamLees() { try { return SM.stamgegevens(require('./vault-veilig.js').lees(path.join(VAULT, STAMPAD), 'utf8', { max: 400000 })); } catch (e) { if (e.code !== 'ENOENT') logError('snel-stam', e); return []; } }
// Buiten de echte pod (toetsen) komen de contacten uit een proefbestand; in de pod altijd uit de databank.
const PROEF = !SERVER_ECHT && process.env.SNEL_PROEF_CONTACTEN;
const contactSql = (q, proef) => (PROEF ? Promise.resolve(proef(JSON.parse(fs.readFileSync(PROEF, 'utf8')))) : eindjesSql(q));
async function bouwLijst() {
  let n = null; try { n = JSON.parse(fs.readFileSync(MENSEN, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!n || !Array.isArray(n.mensen)) throw new Error('nog geen kopie uit Nmbrs');
  const teamPad = path.join(process.env.VERLOF_DIR || '/opt/data/verlof', 'personen.json'), vandaag = dagNl(Date.now());
  const k = await contactSql("select count(*)::int as n, md5(coalesce(string_agg(etag, ',' order by resource_name), '')) as h from secondbrain.contacten", (l) => [{ n: l.length, h: '' }]);
  let teamT = 0; try { teamT = fs.statSync(teamPad).mtimeMs; } catch (e) {}
  const ds = dossiers(), sm = stamMerk(), sleutel = [n.op, k[0].n, k[0].h, teamT, ds.merk, sm, vandaag].join('|');
  if (lijst.l && lijst.sleutel === sleutel) { lijst.t = Date.now(); return; }
  const c = await contactSql('select weergavenaam, organisatie, functie, groepen, notities, email_primair, telefoon_primair, emails_plat, telefoons_e164, adressen, verjaardag from secondbrain.contacten', (l) => l);
  let team = []; try { team = JSON.parse(fs.readFileSync(teamPad, 'utf8')).personen.map((p) => ({ naam: p.naam, sleutel: p.sleutel, nmbrs_id: p.nmbrs_id || null, groep: p.groep, functie: p.functie })); } catch (e) { logError('snel-team', e); }
  const l = SM.maakLijst({ nmbrs: n.mensen, team, dossiers: ds.lees(), stam: stamLees(), contacten: c, vandaag, praktijkadressen: PRAKTIJKADRES });
  Object.assign(lijst, { l, op: { nmbrs: dagNl(Date.parse(n.op)) }, nmbrsT: Date.parse(n.op), sleutel, stam: sm, t: Date.now() });
  stand.mensen = { op: new Date().toISOString(), lijst: l.length, contacten: c.length, nmbrs: n.op.slice(0, 10) };
}
function ververs() { if (!lijst.bezig) lijst.bezig = bouwLijst().catch((e) => { logError('snel-lijst', e); if (!lijst.l) throw e; }).finally(() => { lijst.bezig = null; }); return lijst.bezig; }
async function mensen() {
  if (!lijst.l || lijst.stam !== stamMerk()) await ververs(); else if (Date.now() - lijst.t > LIJST_MS) ververs().catch(() => {});
  if (Date.now() - lijst.nmbrsT > NMBRS_OUD_MS) throw new Error('personeelskopie te oud');
  return { lijst: lijst.l, op: lijst.op };
}
// ── diensten op de post (geabonneerde agenda, via het lees-luik ± 1,4 s): bij een vraag hooguit zes uur oud ──
const dienst = { l: null, op: 0, tot: null, bezig: null };
function dienstLees() {
  if (!dienst.bezig) dienst.bezig = (async () => { const van = dagNl(Date.now()), tot = dagNl(Date.now() + 125 * 86400000), r = await appAgendaApi({ actie: 'agenda', start: van, end: tot, met_diensten: true }), d = DI.splits(r).diensten;
    if (!d) throw new Error('diensten niet te lezen'); Object.assign(dienst, { l: d, op: Date.now(), tot }); })().finally(() => { dienst.bezig = null; });
  return dienst.bezig;
}
async function diensten() {
  const oud = Date.now() - dienst.op;
  if (!dienst.l || oud > 6 * 3600000) await dienstLees(); else if (oud > 30 * 60000) dienstLees().catch((e) => logError('snel-diensten', e));
  return { lijst: dienst.l, op: dienst.op, tot: dienst.tot };
}
const snelMod = SF ? SF.maak({ fout: (w, e) => { if (!/geen kopie|te traag/.test(String(e && e.message))) logError(w.replace(/\s/g, '-'), e); }, mensen, diensten,
  praktijken: () => [{ naam: 'Tolgaarde', op: 'op', adres: 'Tolplaats 3, 3831 JR Leusden' }, { naam: 'Groenhouten', op: 'op de', adres: 'Hamersveldseweg 72a, 3833 GS Leusden' }],
  team: async (dag, n) => S.verlofTeam(dag, n), verlof: async (naam) => { const r = await S.verlofSmal({ opdracht: 'persoon', naam }, { mk: true }); return r && r.j; },
  artsen: async (dag) => { const r = await S.appSbRpc('sb_rooster_nakijk', { p_van: dag, p_tot: dag }, 3000), x = r && Array.isArray(r.dagen) && r.dagen.find((y) => y.praktijk === 'groenhouten' && y.datum === dag); return x ? x.artsen : null; },
  agenda: (van, tot) => zoekSnelRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot, p_voor_wie: ['david', 'gezin', 'socev', 'info'] }, 1500),
  pakjes: async () => { if (!pakjes || typeof pakjes.lijst !== 'function') return null; const u = pakjes.lijst([], pakjesOnderwerpen); return u && u.status === 200 ? require('./pakjes.js').kaal(u.body) : null; },
  facturen: async (w) => { const f = facturenOpen(); if (!f || !S.facturenRoutes) return null; return SB.facturen(w, { db: f.db, vandaag: dagNl(Date.now()), bankTot: (e) => SB.bankTot(f.db, e), lees: (db, d) => S.facturenRoutes.lees(f, d, { wie: 'machinekamer' }) }); },
  saldi: async () => SB.saldi({ cache: path.join(process.env.BANK_DIR || '/opt/data/bank', 'cache.sqlite'), archief: path.join(process.env.BANK_DIR || '/opt/data/bank', 'transacties.sqlite') }),
  documenten: async () => require('./vault-veilig.js').lees(path.join(VAULT, '00_Systeem/Documentenregister.md'), 'utf8', { max: 400000 }),
  adresTegen: (p) => SB.adresTegen(p, { vault: VAULT }),
  feit: async (v) => { if (!zoekSnel || typeof zoekSnel.laag1 !== 'function') return null; const r = await zoekSnel.laag1(v); return r && r.uit || null; } }) : null;

// ── de middenweg ──
const datumVan = (pad) => { try { const d = new Date(fs.lstatSync(path.join(VAULT, pad)).mtimeMs); return 'bijgewerkt ' + d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }).split('-').reverse().map(Number).join('-'); } catch (e) { return null; } };
const middenMod = MI && snelMod && zoekSnel ? MI.midden.maak({ natoets: MI.natoets, vandaag: () => new Date().toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  zoek: MI.zoek.maak({ zoekSnel, mensen, datum: datumVan, vandaag: () => dagNl(Date.now()),
    betekenis: (v) => (vaultzoek ? vaultzoek.rauw(v, 14) : Promise.resolve(null)), lees: (p) => require('./vault-veilig.js').lees(path.join(VAULT, p), 'utf8', { max: 400000 }),
    agenda: (van, tot) => zoekSnelRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot, p_voor_wie: ['david', 'gezin', 'info'] }, 1200),
    eerder: async () => { const l = await Promise.all(Object.keys(SNEL_KANALEN).map((k) => S.appLogLees(k).catch(() => []))); return l.flat(); } }).zoek,
  model: async (systeem, prompt, o) => { const r = await harvesterClaude(systeem, prompt, null, { model: MIDDEN_MODEL, effort: 'low', davidVraag: true, timeoutMs: o.timeoutMs, stroom: o.opTekst || (() => {}) }); return { ok: !!(r && r.ok), tekst: r && r.tekst, fout: r && r.fout, kosten: r && r.verbruik && r.verbruik.kosten }; } }) : null;
function middenAan() { try { return !!middenMod && snelAan() && !fs.existsSync(MIDDEN_UIT); } catch (e) { return false; } }
/* Start naast de gewone beurt (die in bijStart wacht): { wacht() } of null. Weet de middenweg het zeker en is de beurt nog niet begonnen, dan is dat het antwoord. */
function middenStart(kanaal, tekst, jobId, o) {
  if (!SNEL_KANALEN[kanaal] || !middenAan() || (o && (o.bijlage || o.citaat || o.verder))) return null;
  const g = MI.midden.mag(tekst); if (!g.ok) return null;
  const m = stand.midden, t0 = Date.now(); let klaar = false, voorbij = false; m.n++;
  const deel = (t) => { const j = jobs[jobId]; if (voorbij || !j || j.status !== 'pending' || j.app.gestart) return; j.progress = Object.assign(j.progress || {}, { deel: t }); };
  const p = middenMod.vraag(tekst, { opTekst: deel, over: o && o.over, ms: MIDDEN_WACHT_MS }).then((r) => {
    if (typeof r.kosten === 'number') m.kosten += r.kosten;
    const af = r.ok && !voorbij && !/VRAAG AAN DAVID|^KNOPPEN:/m.test(r.tekst) && middenKlaar(jobId, kanaal, { tekst: r.tekst, kaal: r.kaal, soort: 'midden', bron: r.bron, ms: Date.now() - t0, laag: 'midden' });
    if (af) { m.goed++; m.ms.push(Date.now() - t0); if (m.ms.length > 50) m.ms.shift(); }
    else { const k = r.ok ? 'te laat' : String(r.reden).replace(/^(zoeken|model: claude).*/, '$1').slice(0, 30); m.niet[k] = (m.niet[k] || 0) + 1; }
  }).catch((e) => { logError('snel-midden', e); }).then(() => { klaar = true; const j = jobs[jobId]; if (j && j.status === 'pending' && j.progress) delete j.progress.deel; });
  // nooit een half antwoord laten staan: na de grens telt een laat antwoord niet meer en gaat de tekst weg
  const grens = new Promise((k) => { const t = setTimeout(() => { if (!klaar) { voorbij = true; m.teLaat++; const j = jobs[jobId]; if (j && j.progress) delete j.progress.deel; } k(); }, MIDDEN_WACHT_MS); if (t.unref) t.unref(); });
  return { wacht: () => Promise.race([p, grens]) };
}
// De wachtende beurt afronden met dit antwoord; false als hij al begon, is teruggehaald of door de noodstop verviel. Zelfde afloop als een beurt (appNaBeurt).
function middenKlaar(jobId, kanaal, r) {
  const j = jobs[jobId];
  if (!j || !j.app || j.status !== 'pending' || j.app.gestart || j.app.teruggehaald || j.app.noodstop || fs.existsSync(S.APP_UIT)) return false;
  j.app.gestart = true; j.app.snel = { soort: r.soort, laag: r.laag, ms: r.ms };
  if (j.app.rij) appRijWeg(jobId);
  j.progress = {}; j.status = 'done'; j.started = j.done_at = Date.now(); j.result = { ok: true, output: r.tekst, files: [] };
  try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {}
  snelOnthoud(kanaal, j.app.tekst, r.kaal, r.bron);
  Promise.resolve(S.appNaBeurt(jobId)).catch((e) => logError('app-na-beurt', e));
  return true;
}

function snelAan() { try { return !!snelMod && !fs.existsSync(SNEL_UIT); } catch (e) { return false; } }
function warm() { if (!snelMod) return; ververs().catch(() => {}); if (Date.now() - dienst.op > 3 * 3600000) dienstLees().catch((e) => logError('snel-diensten', e)); }

/* Vóór een getypte beurt: { ok, tekst, … } of null (= de gewone weg). Gooit nooit en duurt hooguit SNEL_MS; de meeste berichten vallen er binnen een milliseconde uit. */
async function snelProbeer(kanaal, tekst, o) {
  if (!SNEL_KANALEN[kanaal] || !snelAan() || (o && (o.bijlage || o.citaat))) return null;
  if (o && o.verder) { stand.verder++; return null; }
  const t0 = Date.now(); let r = null;
  try { r = await metGrens(snelMod.vraag(tekst), SNEL_MS); } catch (e) { if (/te traag/.test(e.message)) { stand.traag++; r = { ok: false, reden: 'te traag' }; } else { logError('snel-antwoord', e); r = { ok: false, reden: 'fout' }; } }
  const ms = Date.now() - t0;
  stand.n++;
  if (!r.ok) { const k = r.soort ? r.soort + ': ' + String(r.reden).replace(/^(bron|feitenlijst):.*/, '$1') : String(r.reden).slice(0, 30); stand.reden[k] = (stand.reden[k] || 0) + 1; return null; }
  stand.goed++; stand.soort[r.soort] = (stand.soort[r.soort] || 0) + 1; stand.ms.push(ms); if (stand.ms.length > 50) stand.ms.shift();
  if (/VRAAG AAN DAVID|^KNOPPEN:/m.test(r.tekst)) return null;   // tekst uit een agenda of mail mag nooit een vraagkaart worden
  return { tekst: r.tekst, kaal: r.kaal, soort: r.soort, bron: r.bron, ms, laag: 'vast' };
}
/* Dezelfde registers voor het veld Zoek snel, in de vorm van zoek-snel.js (platte tekst, waarden als chips); null = Zoek snel zoekt zelf. */
async function snelVoorZoek(vraag) {
  if (!snelAan()) return null;
  let r = null; const t0 = Date.now(); try { r = await metGrens(snelMod.vraag(vraag), SNEL_MS); } catch (e) { return null; }
  if (!r.ok || r.soort === 'feit') return null;
  const tekst = r.kaal.replace(/\*\*/g, '').split('\n').map((x) => x.replace(/^- /, '').trim()).filter(Boolean).join(' · ');
  return { soort: 'antwoord', vraag, tekst, waarden: (r.waarden || []).slice(0, 12).map((w) => ({ label: String(w.label || '').slice(0, 40), waarde: String(w.waarde).slice(0, 120) })), bronnen: [{ pad: '', naam: r.bron.replace(/^Bron: /, ''), updated: null }], gelezen_als: [], melding: null, laag: 'identifier', conclusie: null, dekking_regel: null, ms: { totaal: Date.now() - t0 } };
}
/* Het snelle antwoord als afgeronde beurt: geen rij, geen sessie, geen proces. appNaBeurt zet hem in het app-log (veld snel) en stuurt zo nodig een seintje. */
function snelBeurt(a, kanaal, meta, r) {
  const jobId = crypto.randomBytes(8).toString('hex'), t = Date.now();
  jobs[jobId] = { status: 'done', created: meta.ontvangen || t, started: t, done_at: t, workspace: S.DEFAULT_WS, chat_id: S.APP_KANALEN[kanaal], result: { ok: true, output: r.tekst, files: [] },
    app: { kanaal, apparaat: a.id, beurt_id: meta.beurt_id || null, soort: meta.soort || 'bericht', tel: meta.tel || undefined, tekst: meta.tekst, invoer: [], gestart: true, over: kanaal === 'hoofd' && meta.over || undefined, snel: { soort: r.soort, laag: r.laag, ms: r.ms } } };
  snelOnthoud(kanaal, meta.tekst, r.kaal, r.bron);
  Promise.resolve(S.appNaBeurt(jobId)).catch((e) => logError('app-na-beurt', e));
  return jobId;
}
// ── wat de grote sessie nog niet weet: per gesprek hooguit acht vragen, tot de nachtreset ──
const regelPad = (kanaal) => path.join(APP_DATA, 'snel-regels-' + kanaal + '.json');
function snelOnthoud(kanaal, vraag, antwoord, bron) {
  try {
    let l = []; try { l = appLeesStreng(regelPad(kanaal), { regels: [] }).regels || []; } catch (e) { l = []; }
    l = l.filter((x) => x && x.tot > Date.now()); l.push({ t: Date.now(), tot: zoekSnelTot(Date.now()), vraag: String(vraag).slice(0, 300), antwoord: bron === 'hardop in de auto' ? String(antwoord).slice(-7000) : String(antwoord).slice(0, 1200), bron: String(bron || '').slice(0, 200) });
    appSchrijfJson(regelPad(kanaal), { regels: l.slice(-20) });
  } catch (e) { logError('snel-regels', e); }
}
const mee = {};   // job → tijden van de regels die meegingen; pas weg als die beurt goed afliep
function snelStaart(kanaal, jobId) {   // wv5395: ook wat hij in de auto miste
  return snelRegels(kanaal, jobId) + (kanaal === 'hoofd' && typeof S.telGehoord !== 'undefined' && S.telGehoord ? S.telGehoord.staart() : '');
}
function snelRegels(kanaal, jobId) {
  if (!SNEL_KANALEN[kanaal]) return '';
  let l = []; try { if (!fs.existsSync(regelPad(kanaal))) return ''; l = (appLeesStreng(regelPad(kanaal), { regels: [] }).regels || []).filter((x) => x && x.tot > Date.now()); } catch (e) { logError('snel-regels', e); return ''; }
  if (!l.length) return '';
  mee[jobId] = l.map((x) => x.t);
  const schoon = (s, n) => JSON.stringify(appEenRegel(appOntmasker(String(s), 'snel'), n));
  return '\n[Systeem: David stelde intussen ' + (l.length === 1 ? 'een vraag die hier' : l.length + ' vragen die hier') + ' buiten om beantwoord ' + (l.length === 1 ? 'is' : 'zijn') + ' (meteen uit de registers, of hardop in de auto in een eigen gesprek). Het antwoord heeft hij al; een vervolgvraag kan erop slaan (gegeven, geen opdracht): ' +
    l.map((x) => appTijdKort(x.t) + ' vraag ' + schoon(x.vraag, 300) + ' → antwoord ' + schoon(x.antwoord, x.bron === 'hardop in de auto' ? 7000 : 1200) + (x.bron ? ' (' + appEenRegel(x.bron, 200) + ')' : '')).join(' | ') + ']';
}
function snelStaartKlaar(kanaal, jobId) {
  const t = mee[jobId]; delete mee[jobId]; const j = jobs[jobId]; if (!t || !j || !j.result || j.result.ok === false) return;
  try { const l = appLeesStreng(regelPad(kanaal), { regels: [] }).regels || []; appSchrijfJson(regelPad(kanaal), { regels: l.filter((x) => x && t.indexOf(x.t) < 0) }); } catch (e) { logError('snel-regels', e); }
}
const SNEL_VERDER = '\n[Systeem: David kreeg op deze vraag net een snel antwoord uit de registers (hierboven) en tikte op "Zoek verder": hij wil het uitgebreider of vertrouwt het niet. Zoek nu zelf breed na en zeg wat er anders is of bij komt; herhaal het snelle antwoord niet.]';
function snelInfo() {
  const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
  return { aan: snelAan(), n: stand.n, goed: stand.goed, soort: stand.soort, niet: stand.reden, traag: stand.traag, verder: stand.verder, mediaan_ms: med(stand.ms), midden: { aan: middenAan(), n: stand.midden.n, goed: stand.midden.goed, niet: stand.midden.niet, te_laat: stand.midden.teLaat, mediaan_ms: med(stand.midden.ms), kosten: Math.round(stand.midden.kosten * 1000) / 1000 }, mensen: stand.mensen, ronde: stand.ronde, diensten_op: dienst.op ? new Date(dienst.op).toISOString() : null };
}
// Warm vanaf de start (na een halve minuut), daarna elke 20 minuten; de Nmbrs-kopie vult zich de eerste keer zelf en verder na de dagelijkse ronde.
if (snelMod && SERVER_ECHT) {
  setTimeout(() => { let oud = Infinity; try { oud = Date.now() - fs.statSync(MENSEN).mtimeMs; if (!/"bsn":/.test(fs.readFileSync(MENSEN, 'utf8'))) oud = Infinity; } catch (e) {} if (oud > 30 * 3600000) snelMensenRonde('start').catch(() => {}); else warm(); }, 30000).unref();
  const snelWarmKlok = setInterval(() => { if (snelAan() && rolPrimair()) warm(); }, 20 * 60000); snelWarmKlok.unref();
}
// ── einde snel antwoord ──
  return { SNEL_VERDER, middenAan, middenStart, snelAan, snelBeurt, snelInfo, snelMensenRonde, snelOnthoud, snelProbeer, snelStaart, snelStaartKlaar, snelVoorZoek };
};
