'use strict';
// server-delen/verlof.js — wv5027: OVIS Verlof (Apps › Verlof). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, SMAL_CF_ACCOUNT, SMAL_CF_BASIS, VAULT, VV, appAgendaApi, appBewaar, appStaat, appStuur, appTeller, appWeiger, crypto, eindjesSql, fs, harvesterClaude, logError, path, rolPrimair, schrijfLog, smalCf, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_UIT, berichtIntern, facturenSpecMailluik, nmbrsSmal, nu, omzetter, ovisBoxRij, potVzVerstuur, potVzVerzenderOk
// ── wv5027 (David 23-12-2026 22:10, Broedstoof idee 50): OVIS Verlof — grootboek van het verlof van Tolgaarde ──────────────────────────────
// WAAROM. David wil dat Socev alle verlofuren van Tolgaarde bijhoudt en Cynthia elke 1e één A4 krijgt. HOE. De kern (verlof.js) houdt het
// grootboek in VERLOF_DIR (verlof.sqlite, alleen-toevoegen); dit deel haalt na elke geslaagde Nmbrs-ronde de verlofaanvragen, roosters en
// dienstverbanden van Tolgaarde op (alleen GET, via nmbrsSmal) en geeft de routes. Wie meetelt en welke cao: VERLOF_DIR/personen.json.
// Het A4 komt in Bestanden (knop) en gaat elke 1e vanzelf naar Cynthia (fase 3, wv5035, onderaan; registerrij verlof-a4-cynthia). Log: alleen aantallen, geen namen.
//   GET  /app/verlof[/<jaar>]                 → tabel, open verzoeken, open punten; zonder jaar ook rooster: veertien dagen wie er is en wie er weg is (wv5200)
//   GET  /app/verlof/<persoon>/<jaar>         → regels met bron
//   POST /smal/verlof {opdracht: berichten, sinds?, spoor?} (machinekamer) → fase 2 met de hand draaien
//   POST /app/verlof/a4     { dag? }          → pdf in Bestanden
//   POST /smal/verlof {opdracht: a4-mail, maand?} (machinekamer) → stand van de maandmail en wat hij die maand zou doen (droog: verstuurt en bewaart niets)
//   POST /smal/verlof {opdracht: team, dag?, dagen?} → wie er per dag werkt (wie-werkt.js), verschillen tussen memo en Aurore, en wie wel op het rooster staat maar er niet is
//   POST /smal/verlof {opdracht: site} (machinekamer) → stand van verlof.tolgaarde.nl en een droog beeld (alleen aantallen)
// wv5067 (David 24-12-2026: "Aurore is dus leidend, de pagina hoeft alleen wéér te geven, maar GEEN wijzigingen te doen"): schrijven kan hier niet meer; de site
// verlof.tolgaarde.nl krijgt zijn beeld van de pod (verlof-beeld.js, verlof-site.js; de klok staat onderaan). Aan zodra VERLOF_DIR/site.json { d1, host } er is.
let VL = null;
try { VL = require('./verlof.js'); } catch (e) { logError('verlof-laden', e); }
let VB = null;   // wv5034 fase 2: verzoeken en goedkeuringen uit berichten; ontbreekt hij, dan werkt fase 1 gewoon door
try { VB = require('./verlof-berichten.js'); } catch (e) { logError('verlof-berichten-laden', e); }
let VM = null;   // wv5035 fase 3: elke 1e het A4 naar Cynthia; ontbreekt hij, dan gaat er niets vanzelf
try { VM = require('./verlof-mail.js'); } catch (e) { logError('verlof-mail-laden', e); }
let VS = null;   // wv5067: verlof.tolgaarde.nl; ontbreekt hij, dan is er alleen geen site
try { VS = require('./verlof-site.js'); } catch (e) { logError('verlof-site-laden', e); }
let WW = null;   // wv5170: wie werkt er per dag (Aurore + artsenrooster + memo); ontbreekt hij, dan is er alleen geen team
try { WW = require('./wie-werkt.js'); } catch (e) { logError('wie-werkt-laden', e); }
const VERLOF_DIR = process.env.VERLOF_DIR || '/opt/data/verlof';
function verlofSiteCfg() { try { const c = JSON.parse(fs.readFileSync(path.join(VERLOF_DIR, 'site.json'), 'utf8')); return c && /^[0-9a-f-]{36}$/.test(String(c.d1)) && /^[a-z0-9.-]{4,80}$/.test(String(c.host)) ? c : null; } catch (e) { return null; } }
const verlofLink = () => { const c = verlofSiteCfg(); return c ? 'https://' + c.host : 'https://app.socev.dev/?app=verlof'; };
appStaat.tellers.verlof = [];
appStaat.tellers.verlof_afdruk = [];
let verlofBezig = false;
const verlofUurStand = { poging: 0 };
const verlofDag = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
function verlofDb(fn) { const db = VL.open(VERLOF_DIR); try { return fn(db); } finally { db.close(); } }
function verlofConfig() {
  const c = JSON.parse(fs.readFileSync(path.join(VERLOF_DIR, 'personen.json'), 'utf8'));
  if (!c || !/^[0-9a-f-]{36}$/.test(String(c.bedrijf)) || !Array.isArray(c.personen)) throw new Error('personen.json onleesbaar');
  return c;
}
async function verlofVraag(eindpunt, bedrijf, query) {   // één compleet antwoord of een fout; nooit half verwerken
  const r = await S.nmbrsSmal({ opdracht: 'vraag', eindpunt: '/companies/{companyId}/' + eindpunt, params: { companyId: bedrijf }, query: query || {} }, { mk: true });
  const j = r && r.j;
  if (!j || j.ok !== true || j.onvolledig || j.afgekapt || !Array.isArray(j.data)) throw new Error('Aurore (Nmbrs) ' + eindpunt.split('/').pop() + ': ' + (j && (j.reden || j.status) || 'geen antwoord'));
  return j.data;
}
// Na de Nmbrs-ronde (en op verzoek van de machinekamer). Mislukt één vraag, dan verandert er niets.
async function verlofRonde(bron) {
  if (!VL || !fs.existsSync(path.join(VERLOF_DIR, 'personen.json'))) return { ok: false, reden: 'uit' };
  if (!rolPrimair()) return { ok: false, reden: 'reserve' };
  if (verlofBezig) return { ok: false, reden: 'bezig' };
  verlofBezig = true; verlofUurStand.poging = Date.now();
  try {
    const nu = Date.now(), vandaag = verlofDag(nu), j = Number(vandaag.slice(0, 4)), c = verlofConfig(), d = { config: c, jaren: {}, vandaag, nu: new Date(nu).toISOString() };
    d.groepen = await verlofVraag('leaveGroups', c.bedrijf);
    d.employments = await verlofVraag('employees/employments', c.bedrijf);
    d.schedules = await verlofVraag('employees/schedules', c.bedrijf);
    d.personalinfo = await verlofVraag('employees/personalinfo', c.bedrijf);
    for (const y of [j - 1, j, j + 1]) d.jaren[y] = await verlofVraag('employees/leaverequests', c.bedrijf, { year: String(y) });
    const u = verlofDb((db) => VL.ronde(db, d));
    await verlofRoosterBewaar(vandaag);
    if (verlofSite) await verlofSite.zet().catch(() => {});   // mislukt: de tik probeert het opnieuw
    schrijfLog(S.nu() + ' verlof ' + velden({ opdracht: 'ronde', bron, ok: true, personen: u.personen, gelezen: u.nmbrs.gelezen, nieuw: u.nmbrs.nieuw, gewijzigd: u.nmbrs.gewijzigd, weg: u.nmbrs.weg, dubbel: u.nmbrs.dubbel, geweigerd: u.nmbrs.geweigerd || undefined, recht: u.recht }));
    return Object.assign({ ok: true }, u);
  } catch (e) {
    logError('verlof-ronde', e);
    return { ok: false, reden: 'fout', fout: String(e && e.message || e).slice(0, 160) };
  } finally { verlofBezig = false; }
}
// ── fase 2 (wv5034, David: "Je monitort mail, whatsapp, teams etc, op verzoekjes, en ook op goedkeuring."): berichten van gisteren en vannacht ──
// Loopt na elke geslaagde Nmbrs-ronde. Elke bron apart: een fout in de ene houdt de andere niet tegen (de module telt en meldt hem na 3 dagen op het scherm).
// Regels, keuring en grootboek in verlof-berichten.js; hier alleen het ophalen (alles alleen lezen, bestaande routes) en de modelaanroep zonder gereedschap.
const VERLOF_WA = '30_Conversaties/WhatsApp/Verwerkt';
const verlofPlus = (dag, n) => new Date(Date.parse(dag + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
async function verlofProbeer(fn) { try { return await fn(); } catch (e) { logError('verlof-bron', e); return e instanceof Error ? e : new Error(String(e)); } }
function verlofWhatsapp(personen, config, vanaf) {
  const basis = path.join(VAULT, VERLOF_WA), uit = [];
  fs.readdirSync(basis).filter((m) => /^20\d\d-\d\d$/.test(m) && m >= vanaf.slice(0, 7)).sort().forEach((m) => fs.readdirSync(path.join(basis, m)).filter((n) => /^WhatsApp - .* - 20\d\d-\d\d-\d\d.*\.md$/.test(n) && n.match(/ - (20\d\d-\d\d-\d\d)[^/]*\.md$/)[1] >= vanaf).sort().forEach((n) => {
    const g = VB.leesDump(String(VV().lees(path.join(basis, m, n)) || ''));
    if (g && (g.tolgaarde || VB.wieIs(g.gesprek, personen, config))) uit.push(...g.berichten);
  }));
  return uit;
}
async function verlofTeams(personen, config, vanaf) {
  const rijen = await eindjesSql("select conversation_id as c, coalesce(gesprek_naam, '') as g, message_id as id, to_char(tijd at time zone 'Europe/Amsterdam', 'YYYY-MM-DD HH24:MI') as t, afzender as a, tekst from secondbrain.teams_berichten where tijd >= '" + vanaf +
    "'::date and tekst is not null and klasse is distinct from 'patient' order by tijd, message_id");
  const per = new Map();
  rijen.forEach((r) => { const k = String(r.c); per.set(k, (per.get(k) || []).concat(Object.assign({}, r, { g: r.g + ' #' + k.slice(-12) }))); });
  const mee = [...per.values()].filter((l) => l.some((r) => VB.wieIs(r.a, personen, config)));   // alleen gesprekken met een medewerker uit de stand
  return VB.leesTeams([].concat(...mee));
}
// Gmail laat via het lees-luik soms de verbinding vallen (24-12-2026: 2 van 5 proeven); één hapering mag niet de hele mailbron kosten. Alleen lezen, dus opnieuw vragen kan.
async function verlofLuik(body, timeoutMs, goed) {
  let fout = null;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, Number(process.env.VERLOF_LUIK_PAUZE_MS) || 3000));
    try { const v = await appAgendaApi(body, { timeoutMs }); if (goed(v)) return v; fout = new Error(body.actie + ': ' + String((v && (v.melding || v.fout)) || 'geen bruikbaar antwoord').slice(0, 120)); } catch (e) { fout = e; }
  }
  throw fout;
}
async function verlofMail(personen, config, vandaag, sinds) {
  const namen = personen.map((p) => 'from:"' + p.naam.replace(/["\\]/g, '') + '"').join(' OR ');
  const q = '(verlof OR ouderschapsverlof OR zwangerschapsverlof OR vakantie OR vakantiedagen OR "vrije dag" OR "vrij nemen" OR "vrij zijn" OR snipperdag OR overuren OR ruil OR ruilen OR geruild OR "in plaats van") (from:huisartsentolgaarde.nl OR to:huisartsentolgaarde.nl OR ' + namen + ') -subject:nieuwsbrief after:' + (sinds || verlofPlus(vandaag, -4)).replace(/-/g, '/');
  const z = await verlofLuik({ actie: 'mail_zoeken', query: q, max: 25 }, 60000, (v) => v && Array.isArray(v.mails) && (v.mails.length > 0 || !v.melding));
  const uit = [];
  for (const m of z.mails) {
    const wie = String(m.van || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim();
    if (!/^david schaap$/i.test(wie) && !VB.wieIs(wie, personen, config)) continue;
    const v = await verlofLuik({ actie: 'mail_lezen', id: m.id }, 30000, (x) => x && typeof x.tekst === 'string');
    uit.push(VB.leesMail({ id: m.id, thread_id: m.thread_id, op: String(v.datum_lokaal || m.datum_lokaal || m.datum || '').slice(0, 16).replace('T', ' '), van: wie, onderwerp: v.onderwerp || m.onderwerp, tekst: v.tekst }));
  }
  return uit;
}
const VERLOF_TERUG = 60;
async function verlofArtsenrooster(van0, vandaag) {   // Tolgaarde, per 28 dagen (de functie geeft hooguit een maand), van van0 tot 12 maanden vooruit → { op, dagen: { dag: [titels] }, zoekt: { dag: aantal } }
  const uit = { op: null, dagen: {}, zoekt: {} };
  for (let van = van0; van < verlofPlus(vandaag, 336);) {
    const eind = verlofPlus(van, 27), r = await eindjesSql("select sb_rooster_nakijk('" + van + "','" + eind + "') as x"), j = r[0] && (typeof r[0].x === 'string' ? JSON.parse(r[0].x) : r[0].x);
    if (!j || !Array.isArray(j.dagen)) throw new Error('artsenrooster: geen dagen');
    const f = (j.feeds || []).find((x) => x.naam === 'rooster-tg-artsen');
    if (!f || !f.laatste_gelukt || Date.now() - Date.parse(f.laatste_gelukt) > 3 * 86400000) throw new Error('artsenrooster is ouder dan 3 dagen');
    uit.op = new Date(f.laatste_gelukt).toISOString();
    j.dagen.forEach((d) => { if (d.praktijk !== 'tolgaarde' || !Array.isArray(d.artsen)) return; uit.dagen[d.datum] = d.artsen; if (Number(d.gezocht_open) > 0) uit.zoekt[d.datum] = Number(d.gezocht_open); });
    van = verlofPlus(eind, 1);
  }
  if (!Object.keys(uit.dagen).length) throw new Error('artsenrooster is leeg');
  return uit;
}
// Bij elke ronde bewaard voor het beeld: 60 dagen terug opnieuw gelezen (de eerste keer vanaf 1 januari), wat daarvoor ligt blijft staan tot het jaar om is. Mislukt = het vorige blijft.
async function verlofRoosterBewaar(vandaag) {
  try {
    const oud = verlofDb((db) => VL.metaLees(db, 'artsenrooster', null)), jan = vandaag.slice(0, 4) + '-01-01', van = oud ? verlofPlus(vandaag, -VERLOF_TERUG) : jan < verlofPlus(vandaag, -VERLOF_TERUG) ? jan : verlofPlus(vandaag, -VERLOF_TERUG), n = await verlofArtsenrooster(van, vandaag);
    const eerder = (o) => Object.fromEntries(Object.entries(o || {}).filter(([d]) => d >= jan && d < van));
    const r = { op: n.op, dagen: Object.assign(eerder(oud && oud.dagen), n.dagen), zoekt: Object.assign(eerder(oud && oud.zoekt), n.zoekt) };
    verlofDb((db) => VL.metaZet(db, 'artsenrooster', r));
  } catch (e) { logError('verlof-artsenrooster', e); }
}
async function verlofBerichten(bron, o) {   // o: { sinds?, spoor? } (alleen machinekamer)
  if (!VL || !VB) return { ok: false, reden: 'uit' };
  if (!rolPrimair()) return { ok: false, reden: 'reserve' };
  if (verlofBezig) return { ok: false, reden: 'bezig' };
  verlofBezig = true;
  const db = VL.open(VERLOF_DIR);
  try {
    const nu = Date.now(), vandaag = verlofDag(nu), config = verlofConfig(), stand = VL.metaLees(db, 'stand', null);
    if (!stand) return { ok: false, reden: 'nog geen stand' };
    const personen = stand.personen, sinds = o && o.sinds, vanaf = verlofPlus(sinds || vandaag, sinds ? 0 : -VB.TERUG_DAGEN);
    const bronnen = { whatsapp: await verlofProbeer(() => verlofWhatsapp(personen, config, vanaf)), teams: await verlofProbeer(() => verlofTeams(personen, config, vanaf)),
      mail: await verlofProbeer(() => verlofMail(personen, config, vandaag, sinds)), rooster: await verlofProbeer(async () => (await verlofArtsenrooster(verlofPlus(vandaag, -VERLOF_TERUG), vandaag)).dagen) };
    const u = await VB.ronde(db, { config, personen, vandaag, nu: new Date(nu).toISOString(), sinds, bronnen }, (systeem, prompt, schema) => harvesterClaude(systeem, prompt, schema, { timeoutMs: 180000, effort: 'medium' }));
    const spoor = u.spoor; delete u.spoor;
    if (verlofSite) await verlofSite.zet().catch(() => {});
    const weg = Object.entries(u.weg).map((x) => x.join(':')).join(','), plat = Object.assign({}, u, { weg: weg || undefined });
    schrijfLog(S.nu() + ' verlof ' + velden(Object.assign({ opdracht: 'berichten', bron, ok: true }, plat)));
    return Object.assign({ ok: true }, u, o && o.spoor ? { spoor } : {});
  } catch (e) {
    logError('verlof-berichten', e);
    return { ok: false, reden: 'fout', fout: String(e && e.message || e).slice(0, 160) };
  } finally { verlofBezig = false; db.close(); }
}
async function verlofA4Pdf(dag, vanzelf) {   // vanzelf = de maandmail aan Cynthia: alleen vaste redenen op het blad
  if (!S.omzetter) throw new VL.Fout(503, 'de pdf-maker zit niet in deze versie van de pod');
  const g = verlofDb((db) => VL.a4Data(db, dag, verlofDag(Date.now()), vanzelf === true));
  const naam = 'Verlofoverzicht Tolgaarde per ' + VL.nlDag(dag) + '.pdf';
  const r = await VL.a4(g, async (html) => {
    const o = await S.omzetter.omzet({ naam: 'verlof.html', soort: 'html', tekst: html, formaat: 'pdf', huisstijl: 'tolgaarde' });
    if (!o || o.status !== 200 || !o.j || !o.j.inhoud) throw new VL.Fout(503, 'de pdf lukte nu niet');
    return Buffer.from(o.j.inhoud, 'base64');
  }).catch((e) => { if (e && e.buf && e.vellen > 1) return e; throw e; });   // meer dan één blad: de aanroeper beslist (knop = fout, maandmail = concept)
  return { naam, g, r };
}
async function verlofA4(dag) {
  const { naam, r } = await verlofA4Pdf(dag);
  if (r instanceof Error) throw r;
  const bid = crypto.randomBytes(8).toString('hex'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'verlof-'));
  try {
    fs.writeFileSync(path.join(dir, naam), r.buf, { mode: 0o600 });
    const m = appBewaar(bid, dir, { soort: 'beurt', kanaal: 'hoofd', app: true, label: 'Verlofoverzicht (Verlof)', ok: true });
    if (!m || !m.bestanden || !m.bestanden.length) throw new VL.Fout(507, 'Bestanden is vol; ruim eerst iets op');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* tijdelijk */ } }
  return { naam, id: bid, link: 'https://app.socev.dev/?app=bestanden&bestand=' + bid + '/1', niveau: r.niveau };
}
async function appVerlof(req, res, a, route, d) {
  if (!VL) return appWeiger(res, 404, 'Verlof zit niet in deze versie van de pod', 'verlof ontbreekt');
  if (!appTeller('verlof', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens verlof');
  const vandaag = verlofDag(Date.now());
  try {
    if (route.indexOf('GET ') === 0) {
      const m = /^GET \/app\/verlof(?:\/([a-z0-9-]{2,60}))?(?:\/(20\d\d))?$/.exec(route), jr = m && /^20\d\d$/.test(m[1] || '') ? m[1] : m && m[2];
      const jaar = Number(jr) || Math.max(VL.START, Number(vandaag.slice(0, 4)));
      res._app.stil = true;
      if (m && m[1] && m[1] !== jr) return appStuur(res, 200, Object.assign({ ok: true }, verlofDb((db) => VL.detail(db, m[1], jaar, vandaag))));
      const t = jr ? null : verlofTeam(vandaag, 14);   // wv5170: alleen voor David, niet op verlof.tolgaarde.nl
      return appStuur(res, 200, Object.assign({ ok: true }, verlofDb((db) => VL.scherm(db, jaar, vandaag)), t ? { rooster_nakijken: { verschillen: t.verschillen, weg: t.weg }, rooster: t.dagen.map((x, i) => Object.assign({}, x, { feest: t.afwezig[i].feest, weg: t.afwezig[i].mensen })) } : {}));
    }
    if (route === 'POST /app/verlof/a4') {
      if (!appTeller('verlof_afdruk', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens verlof a4');
      const dag = d && d.dag != null ? String(d.dag) : vandaag < VL.START + '-01-01' ? VL.START + '-01-01' : vandaag.slice(0, 8) + '01';
      if (!VL.goed(dag) || dag < VL.START + '-01-01') return appWeiger(res, 400, 'datum ongeldig', 'verlof a4 datum');
      const r = await verlofA4(dag);
      res._app.reden = 'verlof a4';
      return appStuur(res, 200, { ok: true, naam: r.naam, bestand: r.id + '/1' });
    }
    return appWeiger(res, 404, 'Verlof wijzigen gaat in Aurore', 'verlof onbekend');
  } catch (e) {
    if (e instanceof VL.Fout) return appWeiger(res, e.status, e.message, 'verlof ' + e.status);
    logError('verlof', e);
    return appWeiger(res, 503, 'Verlof lukte nu niet; probeer het zo opnieuw', 'verlof fout');
  }
}
// ── wv5170: wie werkt er. Bron van de memo: wat de extensie Promedico-agenda uit de agenda van de assistentes meestuurt (memo.json, wv5172/wv5196: memo + de grijze en paarse blokken aan het begin van de dag); is die dag daar niet gezien, dan de dagnotitie
//    uit Davids eigen agenda (staat.json). Alleen gelezen; tekst gaat hier nooit verder dan leesMemo. ──
// verlofTeam(van, dagen) is de ingang voor OVIS Scherm: { dagen: [{ datum, gezien_op, groepen, zeker }], verschillen, weg, memo } of null als het niet te lezen is. Toont zelf niets.
const PROMEDICO_MAP = process.env.PROMEDICO_AGENDA_DIR || '/opt/data/promedico-agenda';
let promedicoMemo = null;
try { promedicoMemo = require('./promedico-memo.js'); } catch (e) { logError('verlof-memo', e); }
function verlofMemoLezer() {
  const lees = (n) => { try { return JSON.parse(fs.readFileSync(path.join(PROMEDICO_MAP, n), 'utf8')); } catch (e) { return null; } }, d = (lees('staat.json') || {}).datums, m = promedicoMemo ? lees('memo.json') : null;   // geen memo = Aurore telt
  return (dag) => { const u = m ? promedicoMemo.bronnen(m, dag, Date.now(), WW.MEMO_MAX) : null; if (u) return u; const x = d && Object.hasOwn(d, dag) ? d[dag] : null; return x && x.dag && typeof x.dag.dagnotitie === 'string' && Number.isFinite(x.gezien_ms) ? { tekst: x.dag.dagnotitie, gezien_ms: x.gezien_ms, sinds_ms: x.notitie_ms } : null; };
}
function verlofTeam(van, dagen) {
  if (!VL || !WW || !fs.existsSync(path.join(VERLOF_DIR, 'verlof.sqlite'))) return null;
  let config = null;
  try { config = JSON.parse(fs.readFileSync(path.join(VERLOF_DIR, 'team.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { logError('wie-werkt-config', e); return null; } }   // onleesbaar: liever geen namen dan verkeerde
  const nu = Date.now(), vandaag = verlofDag(nu);
  try { return verlofDb((db) => WW.teams(db, { vandaag, nu, van: van || vandaag, dagen: dagen || 1, config, memo: verlofMemoLezer(), fout: (e) => logError('verlof-ruil', e) })); } catch (e) { logError('wie-werkt', e); return null; }
}
// ── POST /smal/verlof — Socev leest mee ("hoeveel verlof heeft Kim nog?"). Alleen lezen; ronde en a4 alleen de machinekamer (API_SECRET). ──
//   {opdracht: stand | persoon (naam) | open, jaar?, dag?}   uren in uren (getal), niet in honderdsten
const vlUren = (h) => Math.round(h) / 100;
const vlRij = (x) => { const o = {}; ['begin', 'recht', 'opgebouwd', 'opgenomen', 'gepland', 'correctie', 'over', 'plb', 'overuren'].forEach((k) => { o[k] = vlUren(x[k]); }); return o; };
const VL_NOOT = 'Uren. Verlof komt alleen uit Aurore (de salarisadministratie, pakket Nmbrs). over = vakantie-uren die nog vrij te plannen zijn (begin + recht - opgenomen - gepland); het recht is berekend uit cao en rooster, want Aurore geeft geen saldo. opgebouwd = tot en met vandaag. verzoeken = aangevraagd in Aurore, of gezien in een bericht of het artsenrooster en niet teruggezien in Aurore (telt niet mee). Alleen Tolgaarde, vanaf 1-1-2027; iedereen begon toen op 0 (David 23-12-2026). Staat er een open punt bij, noem dat.';
async function verlofSmal(d, wie) {
  if (!VL) return { status: 404, j: { ok: false, fout: 'verlof.js zit niet in deze release' } };
  const opdracht = String(d && d.opdracht || 'stand'), vandaag = verlofDag(Date.now());
  if (opdracht === 'berichten') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    if (d.sinds != null && !VL.goed(String(d.sinds))) return { status: 400, j: { ok: false, fout: 'sinds: jjjj-mm-dd' } };
    const u = await verlofBerichten('machinekamer', { sinds: d.sinds ? String(d.sinds) : undefined, spoor: d.spoor === true });
    return { status: u.ok ? 200 : u.reden === 'bezig' ? 409 : 502, j: u };
  }
  if (opdracht === 'team') {
    const van = d.dag == null ? vandaag : String(d.dag), dagen = d.dagen == null ? 1 : Number(d.dagen);
    if (!VL.goed(van) || !Number.isInteger(dagen) || dagen < 1 || dagen > 14) return { status: 400, j: { ok: false, fout: 'dag: jjjj-mm-dd, dagen: 1 t/m 14' } };
    const t = verlofTeam(van, dagen);
    return t ? { status: 200, j: Object.assign({ ok: true, noot: 'Wie er volgens het rooster werkt: Aurore min goedgekeurd verlof, artsen uit het artsenrooster, en de memo uit Promedico (boven de agenda van de assistentes of in een grijs of paars blok aan het begin van de dag) als die er is. verschillen: memo_wel/memo_niet = de memo telde, memo_tegen = de twee plekken spreken elkaar tegen en Aurore bleef staan; memo = alleen tellingen. Ziekte van vandaag staat nergens; zeg dat erbij. zeker false = bron te oud of geen werkdag.' }, t) } : { status: 503, j: { ok: false, fout: 'wie er werkt is nu niet te lezen' } };
  }
  if (opdracht === 'a4-mail') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    if (!VM) return { status: 404, j: { ok: false, fout: 'verlof-mail.js zit niet in deze release' } };
    const maand = d.maand == null ? null : String(d.maand);
    if (maand && !VL.goed(maand + '-01')) return { status: 400, j: { ok: false, fout: 'maand: jjjj-mm' } };
    try {
      const j = Object.assign({ ok: true }, verlofMailInfo());
      if (maand) j.droog = await VM.ronde(verlofMailIo(), { nu: Date.parse(maand + '-01T10:00:00Z'), droog: true, echt: vandaag });
      return { status: 200, j };
    } catch (e) { logError('verlof-mail', e); return { status: 500, j: { ok: false, fout: String(e.message).slice(0, 160) } }; }
  }
  if (opdracht === 'site') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    try {
      const { beeld: b, zinnen } = verlofDb((db) => require('./verlof-beeld.js').beeld(db, { vandaag, nu: new Date().toISOString(), fout: (e) => logError('verlof-ruil', e) }));
      return { status: 200, j: Object.assign({ ok: true }, verlofInfo(), { droog: { kB: Math.round(JSON.stringify(b).length / 1024), mensen: b.mensen.length, buiten: b.buiten.length, verlof: b.mensen.reduce((n, m) => n + m.verlof.length, 0), open_verlof: b.open.filter((x) => x.soort === 'verlof').length, open_ruil: b.open.filter((x) => x.soort === 'ruil').length, zinnen: Object.keys(zinnen).length, artsenrooster_tot: b.artsenrooster_tot } }) };
    } catch (e) { logError('verlof-site', e); return { status: e.status || 500, j: { ok: false, fout: String(e.message).slice(0, 160) } }; }
  }
  if (opdracht === 'ronde' || opdracht === 'a4') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    if (opdracht === 'ronde') { const u = await verlofRonde('machinekamer'); return { status: u.ok ? 200 : u.reden === 'bezig' ? 409 : 502, j: u }; }
    const dag = String(d.dag || '');
    if (!VL.goed(dag) || dag < VL.START + '-01-01') return { status: 400, j: { ok: false, fout: 'dag (jjjj-mm-dd, vanaf ' + VL.START + '-01-01) nodig' } };
    try { return { status: 200, j: Object.assign({ ok: true }, await verlofA4(dag)) }; } catch (e) { logError('verlof-a4', e); return { status: e.status || 500, j: { ok: false, fout: String(e.message).slice(0, 160) } }; }
  }
  if (!/^(stand|persoon|open)$/.test(opdracht)) return { status: 400, j: { ok: false, fout: 'opdracht: stand, persoon (naam), open of team (alleen lezen)' } };
  const jaar = d.jaar == null ? Math.max(VL.START, Number(vandaag.slice(0, 4))) : Number(d.jaar);
  if (!(jaar >= 2025 && jaar <= 2099)) return { status: 400, j: { ok: false, fout: 'jaar ongeldig' } };
  try {
    return verlofDb((db) => {
      const s = VL.scherm(db, jaar, vandaag);
      if (s.leeg) return { status: 409, j: { ok: false, fout: 'er is nog geen stand uit Aurore' } };
      const kop = { ok: true, jaar, vandaag, nmbrs_op: s.nmbrs_op, link: verlofLink(), noot: jaar < VL.START ? 'Vóór ' + VL.START + ' is er geen saldo: alleen wat er in Aurore staat (opgenomen, gepland, overuren).' : VL_NOOT };
      const kaalV = (l) => l.map((x) => Object.assign({}, x, { persoon: undefined })), verzoeken = s.verzoeken.map((x) => ({ naam: x.naam, van: x.van, tot: x.tot, uren: vlUren(x.uren), soort: x.soorten, soort_regel: x.wat || 'verlof', status: x.status, bron: x.bron, bron_op: x.bron_op, werkt_wel: x.wat === 'ruil' ? x.erbij.map((y) => y[0]) : undefined, zin: x.zin || undefined, waarom: x.waarom || undefined, persoon: x.persoon })), punten = s.punten.map((x) => ({ naam: x.naam, tekst: x.tekst }));
      if (opdracht === 'open') return { status: 200, j: Object.assign(kop, { verzoeken: kaalV(verzoeken), genegeerd: s.genegeerd, punten }) };
      if (opdracht === 'stand') return { status: 200, j: Object.assign(kop, { medewerkers: s.personen.map((x) => Object.assign({ naam: x.naam, uren_per_week: x.weekuren == null ? null : vlUren(x.weekuren) }, vlRij(x))), verzoeken: kaalV(verzoeken), genegeerd: s.genegeerd, punten }) };
      const z = String(d.naam || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      if (z.length < 2 || z.length > 80) return { status: 400, j: { ok: false, fout: 'naam nodig' } };
      const w = z.split(/[^a-z]+/).filter(Boolean), kaal = (n) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);
      const t = s.personen.filter((x) => w.every((q) => kaal(x.naam).some((y) => y.indexOf(q) === 0)));
      if (t.length !== 1) return { status: t.length ? 409 : 404, j: { ok: false, fout: t.length ? 'meer dan één treffer' : 'geen medewerker van Tolgaarde met die naam', namen: (t.length ? t : s.personen).map((x) => x.naam) } };
      const x = VL.detail(db, t[0].sleutel, jaar, vandaag), per = {};
      Object.keys(x.soorten).forEach((k) => { per[k] = {}; Object.keys(x.soorten[k]).forEach((v) => { per[k][v] = vlUren(x.soorten[k][v]); }); });
      return { status: 200, j: Object.assign(kop, { medewerker: x.persoon.naam, uren_per_week: x.persoon.gem_weekuren == null ? null : vlUren(x.persoon.gem_weekuren), stand: vlRij(x.rij), per_soort: per, punten: x.punten.map((y) => y.tekst), verzoeken: kaalV(verzoeken.filter((y) => y.persoon === t[0].sleutel)),
        regels: x.regels.filter((r) => !r.tegen && !r.terug).slice(0, 80).map((r) => ({ van: r.van, tot: r.tot, uren: vlUren(r.uren), soort: r.soort, wat: r.wat, status: r.status, bron: r.bron === 'nmbrs' ? 'Aurore' : r.bron, bron_op: r.bron_op, zin: r.zin || undefined })) }) };
    });
  } catch (e) { logError('verlof-smal', e); return { status: 503, j: { ok: false, fout: 'verlof is nu niet te lezen' } }; }
}
// ── einde OVIS Verlof ──
// ── fase 3 (wv5035; David 23-12-2026: "Stuur elke 1e van de maand een overzicht van deze uren naar Cynthia, op 1 A4"; Ja met verse vingerafdruk
// 24-12-2026, vraag-id 664c3f40, registerrij verlof-a4-cynthia). Regels en staat in verlof-mail.js; hier de klok en de aansluiting op de mailweg
// van de pod (AI - Facturen-verzender bron verlof; concept via het mailluik). Uit: registerrij niet op aan, of het bestand VERLOF_DIR/a4-mail-uit.
const VERLOF_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
function verlofRegister(rij) { try { const r = JSON.parse(fs.readFileSync(VERLOF_REGISTER, 'utf8')).rijen; if (!Array.isArray(r)) return null; const x = r.filter((y) => y && y.id === rij); return x.length === 1 && x[0].status === 'aan' ? 'aan' : 'uit'; } catch (e) { return null; } }   // null = niet te lezen
const verlofMailStand = { bezig: false, laatste: null, uitkomst: null, fouten: 0, box: {} };
function verlofMailIo() {
  return {
    staat: VM.staat(VL, verlofDb, () => new Date().toISOString()),
    register: () => verlofRegister(VM.MAIL.registerrij),
    stop: () => { try { return fs.existsSync(S.APP_UIT) || fs.existsSync(path.join(VERLOF_DIR, 'a4-mail-uit')); } catch (e) { return true; } },
    a4: async (dag) => { const { naam, g, r } = await verlofA4Pdf(dag, true); return { naam, buf: r.buf, vellen: r instanceof Error ? r.vellen : 1, nmbrs_op: g.nmbrs_op, restant: g.punten.some((x) => /^Restanten van /.test(x.naam)), sha256: crypto.createHash('sha256').update(r.buf).digest('hex') }; },
    gevonden: async (onderwerp) => {
      const z = await verlofLuik({ actie: 'mail_zoeken', query: 'to:' + VM.MAIL.aan + ' subject:"' + onderwerp + '" {in:sent in:drafts}', max: 10 }, 60000, (v) => v && Array.isArray(v.mails) && (v.mails.length > 0 || !v.melding));
      return z.mails.length > 0;
    },
    verzenderOk: () => S.potVzVerzenderOk('verlof'), verstuur: (v) => S.potVzVerstuur(v), concept: (c) => S.facturenSpecMailluik(c),
    bericht: async (tekst) => {
      try { const r = await S.berichtIntern({ kanaal: 'hoofd', bron: 'verlof-a4', klasse: 'normaal', soort: 'dag', tekst, sleutel: 'verlof-a4-' + crypto.createHash('sha256').update(tekst).digest('hex').slice(0, 16) }); if (!r || r.status !== 200) throw new Error('bericht niet bezorgd (' + (r && r.status) + ')'); } catch (e) { logError('verlof-mail-bericht', e); }
    },
    box: async (reden, tekst) => {
      const klok = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
      if (verlofMailStand.box[reden] === klok.slice(0, 10)) return;
      verlofMailStand.box[reden] = klok.slice(0, 10);
      try { S.ovisBoxRij('\n## [direct] ' + klok + ' — OVIS Verlof: het A4 voor Cynthia ging nog niet vanzelf (' + reden + ') #ovis-verlof (pod, automatisch)\n- status: open\n- van: pod verlofMailTik (server-delen/verlof.js)\n- gemeten: ' + String(tekst).replace(/[\r\n]+/g, ' ').slice(0, 200) +
        '\n- gevolg als er niets gebeurt: op de 1e om 18:00 (of de dag erna) wordt het een concept, als het overzicht te maken is; na onzeker of concept_mislukt gebeurt er niets meer vanzelf.\n- voorstel: POST /smal/verlof {opdracht: a4-mail, maand: jjjj-mm} (API_SECRET) zegt wat er mis is; nooit een tweede keer sturen.\n'); } catch (e) { logError('verlof-mail-box', e); }
    },
  };
}
function verlofMailInfo() {
  if (!VM || !VL) return { aan: false };
  let maanden = null;
  try { maanden = fs.existsSync(path.join(VERLOF_DIR, 'verlof.sqlite')) ? VM.staat(VL, verlofDb).alle() : []; } catch (e) { maanden = null; }
  const io = verlofMailIo();
  return { aan: SERVER_ECHT && rolPrimair() && io.register() === 'aan' && !io.stop(), eerste: VM.MAIL.eerste, laatste_tik: verlofMailStand.laatste, fouten_op_rij: verlofMailStand.fouten, uitkomst: verlofMailStand.uitkomst, maanden };
}
async function verlofMailTik() {
  if (!VM || !VL || !SERVER_ECHT || !rolPrimair() || verlofMailStand.bezig || !fs.existsSync(path.join(VERLOF_DIR, 'verlof.sqlite'))) return;
  verlofMailStand.bezig = true;
  try {
    const u = await VM.ronde(verlofMailIo(), { nu: Date.now() });
    verlofMailStand.laatste = new Date().toISOString(); verlofMailStand.fouten = 0;
    if (!/^(niets|al|uit)$/.test(u.stap)) {
      verlofMailStand.uitkomst = { maand: u.maand, stap: u.stap, reden: u.reden || (u.redenen || []).join('; ') || undefined };
      schrijfLog(S.nu() + ' verlof ' + velden({ opdracht: 'a4-mail', maand: u.maand, stap: u.stap }));
    }
  } catch (e) {
    logError('verlof-mail', e);
    if (++verlofMailStand.fouten === 5) await verlofMailIo().box('ronde', 'de ronde faalde 5 keer op rij: ' + String(e && e.message || e).slice(0, 120));
  } finally { verlofMailStand.bezig = false; }
}
// ── wv5067: de klok van verlof.tolgaarde.nl. Elke 20 s de site (lezers, Negeer, Kijk nu; alles in verlof-site.js); Aurore elk uur van 8 t/m 19 op werkdagen, naast de ochtendronde. ──
// Tot site.json er is slaapt alles hieronder. Noodstop: bestand VERLOF_DIR/site-uit (de site wordt leeg).
const verlofKlok = () => { const [dag, tijd] = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).split(' '); return { dag, uur: Number(tijd.slice(0, 2)) }; };
let verlofSite = null, verlofSiteCf = { op: 0, cfg: null };
const verlofSiteNu = () => { if (Date.now() - verlofSiteCf.op > 60000) verlofSiteCf = { op: Date.now(), cfg: verlofSiteCfg() }; return verlofSiteCf.cfg; };
if (VL && VS) verlofSite = VS.maak({
  nu: () => Date.now(), vandaag: () => verlofDag(Date.now()), db: verlofDb, fout: logError,
  mag: () => SERVER_ECHT === true && rolPrimair() && !!verlofSiteNu() && fs.existsSync(path.join(VERLOF_DIR, 'verlof.sqlite')),
  uit: () => { try { return fs.existsSync(path.join(VERLOF_DIR, 'site-uit')); } catch (e) { return true; } },
  register: () => verlofRegister(VS.REGISTERRIJ), ververs: () => verlofRonde('kijk-nu'),
  d1: async (batch) => {
    const r = await smalCf(SMAL_CF_BASIS + '/client/v4/accounts/' + SMAL_CF_ACCOUNT + '/d1/database/' + verlofSiteNu().d1 + '/query', { batch });
    if (!(r.status === 200 && r.j && r.j.success === true && Array.isArray(r.j.result) && r.j.result.length === batch.length && r.j.result.every((x) => x && x.success !== false))) throw new Error('D1 gaf HTTP ' + r.status);   // nooit sql of waarden in de fout
    return r.j.result.map((x) => ({ results: Array.isArray(x.results) ? x.results : [] }));
  },
  box: (tekst) => { try { S.ovisBoxRij('\n## [direct] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — OVIS Verlof: verlof.tolgaarde.nl wordt niet bijgewerkt #ovis-verlof (pod, automatisch)\n- status: open\n- van: pod verlofSiteTik (server-delen/verlof.js)\n- gemeten: ' + String(tekst).replace(/[\r\n]+/g, ' ').slice(0, 200) + '\n- gevolg als er niets gebeurt: de site blijft op de laatste stand staan en zegt dat; na 24 uur ziet alleen David hem nog.\n- voorstel: POST /smal/verlof {opdracht: site} (API_SECRET) geeft de stand.\n'); } catch (e) { logError('verlof-site-box', e); } },
});
async function verlofSiteTik() {
  if (!verlofSite || !verlofSiteNu() || !rolPrimair()) return;
  await verlofSite.tik();
  const k = verlofKlok();
  if (k.uur < 8 || k.uur > 19 || VL.weekdag(k.dag) > 4 || VL.feest(k.dag) || Date.now() - verlofUurStand.poging < 55 * 60000) return;
  const st = verlofDb((db) => VL.metaLees(db, 'stand', null));   // na een herstart: niet opnieuw als het net gelezen is
  if (st && Date.now() - Date.parse(st.op) < 55 * 60000) { verlofUurStand.poging = Date.parse(st.op); return; }
  await verlofRonde('uur');
}
function verlofInfo() {
  const cfg = verlofSiteNu(), uit = { aan: false, site: !!cfg };
  if (!cfg || !VL || !verlofSite || !fs.existsSync(path.join(VERLOF_DIR, 'verlof.sqlite'))) return uit;
  try {
    return Object.assign(uit, verlofSite.info(), verlofDb((db) => { const st = VL.metaLees(db, 'stand', null), l = require('./verlof-beeld.js').openLijst(db, { vandaag: verlofDag(Date.now()) }), ar = VL.metaLees(db, 'artsenrooster', null); return { aurore_op: st ? st.op : null, artsenrooster_op: ar ? ar.op : null, open: l.filter((x) => !x.genegeerd).length, genegeerd: l.filter((x) => x.genegeerd).length }; }));
  } catch (e) { return Object.assign(uit, { fout: true }); }
}
if (SERVER_ECHT) setInterval(function () { verlofSiteTik().catch((e) => logError('verlof-site', e)); }, 20000).unref();
if (SERVER_ECHT) setInterval(function () { verlofMailTik(); }, 10 * 60000).unref();
  return { appVerlof, verlofBerichten, verlofInfo, verlofMailInfo, verlofRonde, verlofSmal, verlofTeam };
};
