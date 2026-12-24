'use strict';
// server-delen/verlof.js — wv5027: OVIS Verlof (Apps › Verlof). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, VV, appAgendaApi, appBewaar, appStaat, appStuur, appTeller, appWeiger, crypto, eindjesSql, fs, harvesterClaude, logError, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_UIT, berichtIntern, facturenSpecMailluik, nmbrsSmal, nu, omzetter, ovisBoxRij, potVzVerstuur, potVzVerzenderOk
// ── wv5027 (David 23-12-2026 22:10, Broedstoof idee 50): OVIS Verlof — grootboek van het verlof van Tolgaarde ──────────────────────────────
// WAAROM. David wil dat Socev alle verlofuren van Tolgaarde bijhoudt en Cynthia elke 1e één A4 krijgt. HOE. De kern (verlof.js) houdt het
// grootboek in VERLOF_DIR (verlof.sqlite, alleen-toevoegen); dit deel haalt na elke geslaagde Nmbrs-ronde de verlofaanvragen, roosters en
// dienstverbanden van Tolgaarde op (alleen GET, via nmbrsSmal) en geeft de routes. Wie meetelt en welke cao: VERLOF_DIR/personen.json.
// Het A4 komt in Bestanden (knop) en gaat elke 1e vanzelf naar Cynthia (fase 3, wv5035, onderaan; registerrij verlof-a4-cynthia). Log: alleen aantallen, geen namen.
//   GET  /app/verlof[/<jaar>]                 → tabel, open verzoeken, open punten
//   GET  /app/verlof/<persoon>/<jaar>         → regels met bron
//   POST /app/verlof/regel  { persoon, wat, soort, van, tot, uren, status?, zin?, vervangt? } (verbeteren = tegenregel + nieuwe regel)
//   POST /app/verlof/status { ids, status }   → verzoek goedgekeurd/afgewezen, of regel ingetrokken (alleen administratie, geen bericht)
//   POST /app/verlof/cao    { persoon, cao }  → recht telt mee vanaf nu
//   POST /smal/verlof {opdracht: berichten, sinds?, spoor?} (machinekamer) → fase 2 met de hand draaien
//   POST /app/verlof/a4     { dag? }          → pdf in Bestanden
//   POST /smal/verlof {opdracht: a4-mail, maand?} (machinekamer) → stand van de maandmail en wat hij die maand zou doen (droog: verstuurt en bewaart niets)
let VL = null;
try { VL = require('./verlof.js'); } catch (e) { logError('verlof-laden', e); }
let VB = null;   // wv5034 fase 2: verzoeken en goedkeuringen uit berichten; ontbreekt hij, dan werkt fase 1 gewoon door
try { VB = require('./verlof-berichten.js'); } catch (e) { logError('verlof-berichten-laden', e); }
let VM = null;   // wv5035 fase 3: elke 1e het A4 naar Cynthia; ontbreekt hij, dan gaat er niets vanzelf
try { VM = require('./verlof-mail.js'); } catch (e) { logError('verlof-mail-laden', e); }
const VERLOF_DIR = process.env.VERLOF_DIR || '/opt/data/verlof';
const VERLOF_LINK = 'https://app.socev.dev/?app=verlof';
appStaat.tellers.verlof = [];
appStaat.tellers.verlof_schrijf = [];
appStaat.tellers.verlof_afdruk = [];
let verlofBezig = false;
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
  if (!j || j.ok !== true || j.onvolledig || j.afgekapt || !Array.isArray(j.data)) throw new Error('Nmbrs ' + eindpunt.split('/').pop() + ': ' + (j && (j.reden || j.status) || 'geen antwoord'));
  return j.data;
}
// Na de Nmbrs-ronde (en op verzoek van de machinekamer). Mislukt één vraag, dan verandert er niets.
async function verlofRonde(bron) {
  if (!VL || !fs.existsSync(path.join(VERLOF_DIR, 'personen.json'))) return { ok: false, reden: 'uit' };
  if (!rolPrimair()) return { ok: false, reden: 'reserve' };
  if (verlofBezig) return { ok: false, reden: 'bezig' };
  verlofBezig = true;
  try {
    const nu = Date.now(), vandaag = verlofDag(nu), j = Number(vandaag.slice(0, 4)), c = verlofConfig(), d = { config: c, jaren: {}, vandaag, nu: new Date(nu).toISOString() };
    d.groepen = await verlofVraag('leaveGroups', c.bedrijf);
    d.employments = await verlofVraag('employees/employments', c.bedrijf);
    d.schedules = await verlofVraag('employees/schedules', c.bedrijf);
    d.personalinfo = await verlofVraag('employees/personalinfo', c.bedrijf);
    for (const y of [j - 1, j, j + 1]) d.jaren[y] = await verlofVraag('employees/leaverequests', c.bedrijf, { year: String(y) });
    const u = verlofDb((db) => VL.ronde(db, d));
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
  const q = '(verlof OR ouderschapsverlof OR zwangerschapsverlof OR vakantie OR vakantiedagen OR "vrije dag" OR "vrij nemen" OR "vrij zijn" OR snipperdag OR overuren) (from:huisartsentolgaarde.nl OR to:huisartsentolgaarde.nl OR ' + namen + ') -subject:nieuwsbrief after:' + (sinds || verlofPlus(vandaag, -4)).replace(/-/g, '/');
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
async function verlofArtsenrooster(vandaag) {   // Tolgaarde, per maand (de functie geeft hooguit een maand), 12 maanden vooruit
  const uit = {};
  let van = vandaag;
  for (let i = 0; i < 12; i++) {
    const eind = verlofPlus(van, 27), r = await eindjesSql("select sb_rooster_nakijk('" + van + "','" + eind + "') as x"), j = r[0] && (typeof r[0].x === 'string' ? JSON.parse(r[0].x) : r[0].x);
    if (!j || !Array.isArray(j.dagen)) throw new Error('artsenrooster: geen dagen');
    const f = (j.feeds || []).find((x) => x.naam === 'rooster-tg-artsen');
    if (!f || !f.laatste_gelukt || Date.now() - Date.parse(f.laatste_gelukt) > 3 * 86400000) throw new Error('artsenrooster is ouder dan 3 dagen');
    j.dagen.forEach((d) => { if (d.praktijk === 'tolgaarde' && Array.isArray(d.artsen)) uit[d.datum] = d.artsen; });
    van = verlofPlus(eind, 1);
  }
  if (!Object.keys(uit).length) throw new Error('artsenrooster is leeg');
  return uit;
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
      mail: await verlofProbeer(() => verlofMail(personen, config, vandaag, sinds)), rooster: await verlofProbeer(() => verlofArtsenrooster(vandaag)) };
    const u = await VB.ronde(db, { config, personen, vandaag, nu: new Date(nu).toISOString(), sinds, bronnen }, (systeem, prompt, schema) => harvesterClaude(systeem, prompt, schema, { timeoutMs: 180000, effort: 'medium' }));
    const spoor = u.spoor; delete u.spoor;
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
  const nu = new Date().toISOString(), vandaag = verlofDag(Date.now());
  try {
    if (route.indexOf('GET ') === 0) {
      const m = /^GET \/app\/verlof(?:\/([a-z0-9-]{2,60}))?(?:\/(20\d\d))?$/.exec(route), jr = m && /^20\d\d$/.test(m[1] || '') ? m[1] : m && m[2];
      const jaar = Number(jr) || Math.max(VL.START, Number(vandaag.slice(0, 4)));
      res._app.stil = true;
      if (m && m[1] && m[1] !== jr) return appStuur(res, 200, Object.assign({ ok: true }, verlofDb((db) => VL.detail(db, m[1], jaar, vandaag))));
      return appStuur(res, 200, Object.assign({ ok: true }, verlofDb((db) => VL.scherm(db, jaar, vandaag))));
    }
    if (route === 'POST /app/verlof/a4') {
      if (!appTeller('verlof_afdruk', 20, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens verlof a4');
      const dag = d && d.dag != null ? String(d.dag) : vandaag < VL.START + '-01-01' ? VL.START + '-01-01' : vandaag.slice(0, 8) + '01';
      if (!VL.goed(dag) || dag < VL.START + '-01-01') return appWeiger(res, 400, 'datum ongeldig', 'verlof a4 datum');
      const r = await verlofA4(dag);
      res._app.reden = 'verlof a4';
      return appStuur(res, 200, { ok: true, naam: r.naam, bestand: r.id + '/1' });
    }
    if (!appTeller('verlof_schrijf', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens verlof schrijven');
    const b = d && typeof d === 'object' ? d : {};
    let r;
    if (route === 'POST /app/verlof/regel') r = verlofDb((db) => VL.handRegel(db, b, vandaag, nu));
    else if (route === 'POST /app/verlof/status') r = verlofDb((db) => { const x = VL.handStatus(db, b, nu), st = VL.metaLees(db, 'stand', null); if (VB && st) VL.samen(db, () => VB.netto(db, st.personen, nu)); return x; });   // staat het al in Nmbrs, dan telt het niet dubbel
    else r = verlofDb((db) => VL.handCao(db, b, nu));
    res._app.reden = route.replace('POST /app/', '').replace('/', ' ');
    return appStuur(res, 200, { ok: true, id: r.id });
  } catch (e) {
    if (e instanceof VL.Fout) return appWeiger(res, e.status, e.message, 'verlof ' + e.status);
    logError('verlof', e);
    return appWeiger(res, 503, 'Verlof lukte nu niet; probeer het zo opnieuw', 'verlof fout');
  }
}
// ── POST /smal/verlof — Socev leest mee ("hoeveel verlof heeft Kim nog?"). Alleen lezen; ronde en a4 alleen de machinekamer (API_SECRET). ──
//   {opdracht: stand | persoon (naam) | open, jaar?, dag?}   uren in uren (getal), niet in honderdsten
const vlUren = (h) => Math.round(h) / 100;
const vlRij = (x) => { const o = {}; ['begin', 'recht', 'opgebouwd', 'opgenomen', 'gepland', 'correctie', 'over', 'plb', 'overuren'].forEach((k) => { o[k] = vlUren(x[k]); }); return o; };
const VL_NOOT = 'Uren. over = vakantie-uren die nog vrij te plannen zijn (begin + recht - opgenomen - gepland). opgebouwd = tot en met vandaag. Alleen Tolgaarde, vanaf 1-1-2027; iedereen begon toen op 0 (David 23-12-2026). Staat er een open punt bij, noem dat.';
async function verlofSmal(d, wie) {
  if (!VL) return { status: 404, j: { ok: false, fout: 'verlof.js zit niet in deze release' } };
  const opdracht = String(d && d.opdracht || 'stand'), vandaag = verlofDag(Date.now());
  if (opdracht === 'berichten') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    if (d.sinds != null && !VL.goed(String(d.sinds))) return { status: 400, j: { ok: false, fout: 'sinds: jjjj-mm-dd' } };
    const u = await verlofBerichten('machinekamer', { sinds: d.sinds ? String(d.sinds) : undefined, spoor: d.spoor === true });
    return { status: u.ok ? 200 : u.reden === 'bezig' ? 409 : 502, j: u };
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
  if (opdracht === 'ronde' || opdracht === 'a4') {
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer' } };
    if (opdracht === 'ronde') { const u = await verlofRonde('machinekamer'); return { status: u.ok ? 200 : u.reden === 'bezig' ? 409 : 502, j: u }; }
    const dag = String(d.dag || '');
    if (!VL.goed(dag) || dag < VL.START + '-01-01') return { status: 400, j: { ok: false, fout: 'dag (jjjj-mm-dd, vanaf ' + VL.START + '-01-01) nodig' } };
    try { return { status: 200, j: Object.assign({ ok: true }, await verlofA4(dag)) }; } catch (e) { logError('verlof-a4', e); return { status: e.status || 500, j: { ok: false, fout: String(e.message).slice(0, 160) } }; }
  }
  if (!/^(stand|persoon|open)$/.test(opdracht)) return { status: 400, j: { ok: false, fout: 'opdracht: stand, persoon (naam) of open (alleen lezen)' } };
  const jaar = d.jaar == null ? Math.max(VL.START, Number(vandaag.slice(0, 4))) : Number(d.jaar);
  if (!(jaar >= 2025 && jaar <= 2099)) return { status: 400, j: { ok: false, fout: 'jaar ongeldig' } };
  try {
    return verlofDb((db) => {
      const s = VL.scherm(db, jaar, vandaag);
      if (s.leeg) return { status: 409, j: { ok: false, fout: 'er is nog geen stand uit Nmbrs' } };
      const kop = { ok: true, jaar, vandaag, nmbrs_op: s.nmbrs_op, link: VERLOF_LINK, noot: jaar < VL.START ? 'Vóór ' + VL.START + ' is er geen saldo: alleen wat er in Nmbrs staat (opgenomen, gepland, overuren).' : VL_NOOT };
      const verzoeken = s.verzoeken.map((x) => ({ naam: x.naam, van: x.van, tot: x.tot, uren: vlUren(x.uren), soort: x.soorten, status: x.status, bron: x.bron, bron_op: x.bron_op, zin: x.zin || undefined, waarom: x.waarom || undefined })), punten = s.punten.map((x) => ({ naam: x.naam, tekst: x.tekst }));
      if (opdracht === 'open') return { status: 200, j: Object.assign(kop, { verzoeken, punten }) };
      if (opdracht === 'stand') return { status: 200, j: Object.assign(kop, { medewerkers: s.personen.map((x) => Object.assign({ naam: x.naam, uren_per_week: x.weekuren == null ? null : vlUren(x.weekuren) }, vlRij(x))), verzoeken, punten }) };
      const z = String(d.naam || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      if (z.length < 2 || z.length > 80) return { status: 400, j: { ok: false, fout: 'naam nodig' } };
      const w = z.split(/[^a-z]+/).filter(Boolean), kaal = (n) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);
      const t = s.personen.filter((x) => w.every((q) => kaal(x.naam).some((y) => y.indexOf(q) === 0)));
      if (t.length !== 1) return { status: t.length ? 409 : 404, j: { ok: false, fout: t.length ? 'meer dan één treffer' : 'geen medewerker van Tolgaarde met die naam', namen: (t.length ? t : s.personen).map((x) => x.naam) } };
      const x = VL.detail(db, t[0].sleutel, jaar, vandaag), per = {};
      Object.keys(x.soorten).forEach((k) => { per[k] = {}; Object.keys(x.soorten[k]).forEach((v) => { per[k][v] = vlUren(x.soorten[k][v]); }); });
      return { status: 200, j: Object.assign(kop, { medewerker: x.persoon.naam, uren_per_week: x.persoon.gem_weekuren == null ? null : vlUren(x.persoon.gem_weekuren), stand: vlRij(x.rij), per_soort: per, punten: x.punten.map((y) => y.tekst),
        regels: x.regels.filter((r) => !r.tegen && !r.terug).slice(0, 80).map((r) => ({ van: r.van, tot: r.tot, uren: vlUren(r.uren), soort: r.soort, wat: r.wat, status: r.status, bron: r.bron, bron_op: r.bron_op, zin: r.zin || undefined })) }) };
    });
  } catch (e) { logError('verlof-smal', e); return { status: 503, j: { ok: false, fout: 'verlof is nu niet te lezen' } }; }
}
// ── einde OVIS Verlof ──
// ── fase 3 (wv5035; David 23-12-2026: "Stuur elke 1e van de maand een overzicht van deze uren naar Cynthia, op 1 A4"; Ja met verse vingerafdruk
// 24-12-2026, vraag-id 664c3f40, registerrij verlof-a4-cynthia). Regels en staat in verlof-mail.js; hier de klok en de aansluiting op de mailweg
// van de pod (AI - Facturen-verzender bron verlof; concept via het mailluik). Uit: registerrij niet op aan, of het bestand VERLOF_DIR/a4-mail-uit.
const VERLOF_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
const verlofMailStand = { bezig: false, laatste: null, uitkomst: null, fouten: 0, box: {} };
function verlofMailIo() {
  return {
    staat: VM.staat(VL, verlofDb, () => new Date().toISOString()),
    register: () => { try { const r = JSON.parse(fs.readFileSync(VERLOF_REGISTER, 'utf8')).rijen; if (!Array.isArray(r)) return null; const x = r.filter((y) => y && y.id === VM.MAIL.registerrij); return x.length === 1 && x[0].status === 'aan' ? 'aan' : 'uit'; } catch (e) { return null; } },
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
if (SERVER_ECHT) setInterval(function () { verlofMailTik(); }, 10 * 60000).unref();
  return { appVerlof, verlofBerichten, verlofMailInfo, verlofRonde, verlofSmal };
};
