'use strict';
// server-delen/nmbrs.js — uit server.js geknipt (regels 40665–41089 van 314100d) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { TIBBER_DIR, VAULT, VV, appVersOk, bankPagina, berichtFout, berichtIntern, crypto, facturenOpen, fs, logError, path, potDhD1, potMaandBundel, reqPath, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel, smalKind, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): POT_MAAND_DIR, POT_MAAND_MOD, nu, snelMensenRonde, verlofBerichten, verlofRonde
// ── wv2797: Nmbrs (salarisadministratie via Aurore), alleen lezen ────────────────────────────────────────────────────────────────
// WAAROM. David 8-11-2026: Socev moet altijd bij zijn met personeel, contracten, uren, schaal/trede en loonruns uit Nmbrs, en zelf
// signaleren als contract en salaris niet kloppen. De SOAP-API stopt 1-3-2027: REST + OAuth (ontwerp: vault 01_Ontwikkeling/
// Nmbrs-koppeling (ontwerp 8-11-2026).md, review Codex verwerkt). HOE. nmbrs-data.js doet het netwerk (kindproces; GET alleen de witte
// lijst op api.nmbrsapp.com, POST alleen token/revocation op identityservice; geheimen via stdin). Hier: de kluis (Management-API, alleen
// de vier namen), de terugkeer GET /nmbrs/terug op bank.socev.dev, POST /smal/nmbrs {secret: API_SECRET, opdracht: link|ronde|peil|stand|
// signalen|persoon|koppel|instel|intrek} en de dagelijkse ronde na de ochtend-bankronde. Signalen S1–S6 rekenen lokaal; nieuwe signalen
// (alleen die David aanzette, instellingen.json) gaan gebundeld als één bericht naar de machinekamer in de app, zonder bedragen.
// Kluisregels: nmbrs_client_id, nmbrs_client_secret, nmbrs_subscription_key (David) en nmbrs_refresh (de pod schrijft hem zelf, rotend).
// De querystring van /nmbrs/terug (code, state) komt nooit in een log. Opslag /opt/data/nmbrs (700), nmbrs.sqlite 600, niet in de vault.
const NMBRS_DIR = typeof serverPad === 'function' ? serverPad('nmbrs_dir', process.env.NMBRS_DIR, '/opt/data/nmbrs', serverProefDeel('nmbrs')) : (process.env.NMBRS_DIR || '/opt/data/nmbrs');
const NMBRS_SCRIPT = process.env.NMBRS_SCRIPT || path.join(__dirname, 'nmbrs-data.js');
const NMBRS_TERUG_PER_UUR = 30;
const nmbrsTerugTijden = [];
const nmbrsData = (function () { try { return require(NMBRS_SCRIPT); } catch (e) { return null; } })();   // niet in deze release: route 404, smal 404 (wv4735: const, één keer bij het laden)
let nmbrsRondeBezig = false;
function nmbrsIsPad(req) { return reqPath(req) === '/nmbrs/terug'; }
async function nmbrsMgmt(query) {
  if (!sbBeheerKan()) throw new Error('kluistoegang ontbreekt op de pod');
  const r = await sbBeheerQuery(query, { ua: 'socev-nmbrs/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }   // het antwoord kan de query citeren
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('kluis gaf geen rijen');
  return j;
}
async function nmbrsKluisLees() {
  const rijen = await nmbrsMgmt("select name, decrypted_secret as w from vault.decrypted_secrets where name in ('nmbrs_client_id', 'nmbrs_client_secret', 'nmbrs_subscription_key', 'nmbrs_refresh')");
  const w = { client_id: '', client_secret: '', sub: '', refresh: '' };
  rijen.forEach(function (x) {
    if (x && x.name === 'nmbrs_client_id') w.client_id = String(x.w || '').trim();
    if (x && x.name === 'nmbrs_client_secret') w.client_secret = String(x.w || '').trim();
    if (x && x.name === 'nmbrs_subscription_key') w.sub = String(x.w || '').trim();
    if (x && x.name === 'nmbrs_refresh') w.refresh = String(x.w || '').trim();
  });
  return w;
}
// Aanmaken of bijwerken, daarna teruglezen als sha256. Vorm vooraf getoetst: geen $ of quote, dus het dollar-citaat is dicht.
async function nmbrsKluisZet(waarde) {
  if (typeof waarde !== 'string' || !/^[A-Za-z0-9._~+\/=-]{16,4096}$/.test(waarde)) throw new Error('token heeft een onverwachte vorm');
  const n = (await nmbrsMgmt("select count(*)::int as n from vault.secrets where name = 'nmbrs_refresh'"))[0];
  if (!n || (n.n !== 0 && n.n !== 1)) throw new Error('kluis: nmbrs_refresh niet eenduidig');
  const q = n.n === 1 ? "select count(*)::int as n from (select vault.update_secret(id, $nm$" + waarde + "$nm$) from vault.secrets where name = 'nmbrs_refresh') x"
    : "select count(*)::int as n from (select vault.create_secret($nm$" + waarde + "$nm$, 'nmbrs_refresh', 'Nmbrs REST refresh token; pod schrijft zelf, rotend (wv2797)')) x";
  const z = (await nmbrsMgmt(q))[0];
  if (!z || z.n !== 1) throw new Error('kluis: niet precies één regel geschreven');
  const t = (await nmbrsMgmt("select encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') as h from vault.decrypted_secrets where name = 'nmbrs_refresh'"))[0];
  return t && typeof t.h === 'string' ? t.h : null;
}
function nmbrsEnv() {
  const e = { NMBRS_DIR: NMBRS_DIR };
  ['PATH', 'HOME', 'TZ', 'LANG'].forEach(function (k) { if (process.env[k] != null) e[k] = process.env[k]; });
  ['NMBRS_AUTH_BASIS', 'NMBRS_API_BASIS', 'NMBRS_PAUZE_MS'].forEach(function (k) { if (process.env[k] != null) e[k] = process.env[k]; });   // alleen de toets (127.0.0.1)
  return e;
}
async function nmbrsKind(opdracht, invoer) {
  const r = await smalKind(process.execPath, ['--no-warnings', NMBRS_SCRIPT, opdracht], JSON.stringify(invoer || {}), opdracht === 'ronde' || opdracht === 'peil' ? 1800000 : opdracht === 'vraag' ? 300000 : 120000, nmbrsEnv());
  let j = null;
  try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
  if (r.code !== 0 && r.stderr) logError('nmbrs-' + opdracht, new Error(String(r.stderr).slice(0, 200)));
  return { code: r.code, j: j && typeof j === 'object' ? j : null };
}
// wv4470: access token van de laatste verversing alleen in het geheugen van dit proces (tot 5 min vóór verlopen), zodat niet elke vraag het
// refresh token laat roteren. Nooit op schijf, in een log of in een antwoord.
let nmbrsToegang = null;
const nmbrsCache = { lees: function () { return nmbrsToegang; }, zet: function (t) { nmbrsToegang = t && t.access ? { access: t.access, sub: t.sub, tot: t.tot } : null; } };
function nmbrsDeps() { return { dir: NMBRS_DIR, kluisLees: nmbrsKluisLees, kluisZet: nmbrsKluisZet, kind: nmbrsKind, cache: nmbrsCache, potIban: function () { const p = nmbrsPotRekening(); return p ? p.iban : null; } }; }
// wv3208: de POT-rekening zoals de Facturen-app hem kent (van-rekening van de betaallijst); null als Facturen dicht is of de rekening ontbreekt.
function nmbrsPotRekening() {
  try {
    const fdb = typeof facturenOpen === 'function' ? facturenOpen() : null;
    if (!fdb || !fdb.db) return null;
    const r = fdb.db.prepare("SELECT k.iban, e.naam, e.naam_kort FROM rekening k JOIN entiteit e ON e.sleutel = k.entiteit WHERE k.entiteit = 'pot' AND k.controle = 1 AND k.bank = 'ABN' ORDER BY k.id").all();
    if (r.length !== 1) return null;   // geen of meer dan één: niet raden
    return { iban: String(r[0].iban || '').replace(/\s+/g, '').toUpperCase(), naam: r[0].naam || r[0].naam_kort || 'POT' };
  } catch (e) { logError('nmbrs-pot-rekening', e); return null; }
}
// wv3208: na een geslaagde ronde één melding in de app per nieuwe POT-betaallijst (alleen periode, aantal en totaal; geen namen).
async function nmbrsBetaalNa() {
  const pr = nmbrsPotRekening();
  const s = await nmbrsKind('betaallijst', { pot_iban: pr ? pr.iban : null });
  if (!s.j || s.j.ok !== true) return { ok: false };
  const nieuw = (s.j.lijsten || []).filter(function (l) { return !l.gemeld && (l.status === 'klaar' || l.status === 'afgekeurd'); });
  if (!nieuw.length) return { ok: true, nieuw: 0 };
  const eur = function (c) { return '€ ' + (Number(c || 0) / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const tekst = nieuw.map(function (l) {
    return l.status === 'klaar' && !l.hard.length
      ? 'POT-salarissen ' + l.periode + ' (loonrun ' + l.nummer + ') staan ' + (l.gewijzigd ? 'opnieuw klaar, gewijzigd sinds de vorige melding: ' : 'klaar: ') + l.aantal + ' betaling' + (l.aantal === 1 ? '' : 'en') + ', ' + eur(l.totaal_centen) + ' totaal. ' +
        'Kies in Facturen › Uploads & POT › POT-salarissen uit Nmbrs de betaaldatum en download de betaallijst voor POT-invoer.' + ((l.zacht_kort || l.zacht).length ? ' Let op: ' + (l.zacht_kort || l.zacht).join('; ') + '.' : '')
      : 'POT-salarissen ' + l.periode + ' (loonrun ' + l.nummer + '): nog geen bestand mogelijk (' + l.hard.join('; ') + '). Zie Facturen › Uploads & POT; tot dan geldt de lijst van Aurore.';
  }).join('\n');
  const sl = crypto.createHash('sha256').update(nieuw.map(function (l) { return l.run; }).join(',')).digest('hex').slice(0, 16);
  const r = await berichtIntern({ kanaal: 'hoofd', bron: 'pot-loonrun', klasse: 'normaal', tekst: tekst, sleutel: 'pot-loonrun-' + sl });
  if (r.status !== 200) { logError('pot-loonrun', berichtFout(r)); return { ok: false, nieuw: nieuw.length }; }
  await nmbrsKind('betaalgemeld', { runs: nieuw.map(function (l) { return l.run; }) });
  return { ok: true, nieuw: nieuw.length };
}
// wv3208 (sinds wv4889 in Facturen › Uploads & POT): GET /app/facturen/loonruns (lijsten) en POST /app/facturen/loonrun-bestand {run, datum, bewust}
// (verse vingerafdruk; het antwoord is het bestand als download, net als een SEPA-batch). Niets wordt betaald of verstuurd.
async function nmbrsLoonrunApp(req, padW, d, a, s) {
  if (!nmbrsData) return { status: 404, j: { ok: false, fout: 'Nmbrs zit niet in deze versie van de pod' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
  if (req.method === 'GET' && padW === '/app/facturen/loonruns') {
    const pr = nmbrsPotRekening();
    const x = await nmbrsKind('betaallijst', { pot_iban: pr ? pr.iban : null });
    if (!x.j || x.j.ok !== true) return { status: 500, j: { ok: false, fout: 'de betaallijsten zijn nu niet te lezen' } };
    const r = nmbrsRondeLees(), SEPA = require(path.join(__dirname, 'facturen-sepa.js'));
    const g = SEPA.grenzen(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }));
    return { status: 200, j: { ok: true, documentrecht: !!(r && r.documentrecht), bankrecht: !!(r && r.bankrecht), ronde: r ? r.eind || null : null, vroegst: g.vroegst, uiterst: g.uiterst,
      pot_rekening: !!pr, lijsten: x.j.lijsten } };
  }
  if (req.method === 'POST' && padW === '/app/facturen/loonrun-bestand') {
    if (!appVersOk(a, s)) return { status: 403, j: { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true } };
    s.vers_tot = 0;
    const pot = nmbrsPotRekening();
    const nu0 = Date.now();
    const vandaag = new Date(nu0).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const cre = new Date(nu0).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23' }).replace(' ', 'T').slice(0, 19);
    const formaat = d && d.formaat === 'csv' ? 'csv' : 'xml';   // wv3232: CSV voor de extensie (zelfde formaat als de lijst van Nmbrs) of pain.001
    const x = await nmbrsKind('betaalbestand', { run: String(d && d.run || '').slice(0, 64), formaat: formaat, versie: String(d && d.versie || '').slice(0, 16), datum: String(d && d.datum || '').slice(0, 10), bewust: !!(d && d.bewust === true),
      vandaag: vandaag, cre_dt_tm: cre, msg_hex: crypto.randomBytes(4).toString('hex'), pot: pot || {} });
    const u = x.j || { ok: false, fout: 'het bestand is nu niet te maken' };
    schrijfLog(S.nu() + ' pot-loonrun ' + velden({ opdracht: 'bestand', formaat: formaat, ok: u.ok === true, code: u.code, aantal: u.aantal }));
    if (u.ok !== true) return { status: u.code === 'bewust' || u.code === 'datum' || u.code === 'controle' || u.code === 'versie' ? 409 : 400, j: { ok: false, fout: String(u.fout || 'mislukt').slice(0, 400), code: u.code } };
    return { status: 200, j: { ok: true, aantal: u.aantal, totaal_centen: u.totaal_centen,
      bestand: { naam: u.naam, inhoud: Buffer.from(u.tekst, 'utf8').toString('base64'), type: u.type === 'text/csv' ? 'text/csv' : 'application/xml', codering: 'base64', sha256: u.sha256 } } };
  }
  return { status: 404, j: { ok: false, fout: 'onbekend' } };
}
function nmbrsSchoon(u) { const o = {}; Object.keys(u || {}).forEach(function (k) { if (k[0] !== '_') o[k] = u[k]; }); return o; }
function nmbrsRondeLees() { try { return JSON.parse(fs.readFileSync(path.join(NMBRS_DIR, 'ronde.json'), 'utf8')); } catch (e) { return null; } }
function nmbrsInfo() {
  const r = nmbrsRondeLees();
  return { module: !!nmbrsData, laatste: r ? { tijd: r.eind || null, ok: r.ok === true, reden: r.reden || undefined, bedrijven: r.bedrijven, medewerkers: r.medewerkers, journalen: r.journalen, vragen: r.vragen } : null,
    nood: fs.existsSync(path.join(NMBRS_DIR, 'refresh.nood')), dood: fs.existsSync(path.join(NMBRS_DIR, 'dood.json')) };
}
// Eén box-rij per reden per dag (stilte is de default). Geen token, code, state, naam of bedrag.
function nmbrsBoxRij(reden, tekst) {
  try {
    const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const t = VV().lees(pad);
    const kenmerk = 'nmbrs-' + reden + '-' + dag;
    if (t.indexOf(kenmerk) >= 0) return;
    const eerste = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/.exec(t);
    if (!eerste) return;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const voorstel = reden === 'grant' ? 'koppeling dood (verlopen, ingetrokken of al gebruikt). Nieuwe toestemmingslink: `POST /smal/nmbrs {opdracht: link}` (API_SECRET) en die met bericht.py in de app zetten. Niet herhalen tot David opnieuw toestemde.'
      : reden === 'kluis' ? 'het nieuwe refresh token staat als noodkopie in `/opt/data/nmbrs/refresh.nood` (600); de volgende ronde zet hem eerst in de kluis. Kluis (Management-API) nagaan; `POST /smal/nmbrs {opdracht: ronde}` na herstel.'
      : reden === 'scope' ? 'Nmbrs gaf andere rechten dan de elf gevraagde scopes; de tokens zijn ingetrokken, niets bewaard. Nagaan welke scopes de app in het portaal heeft; daarna een nieuwe link.'
      : 'api.log `nmbrs` en `POST /smal/nmbrs {opdracht: stand}` nalopen.';
    const rij = '\n## [direct] ' + tijd + ' — Nmbrs: ' + String(tekst || reden).replace(/[\r\n]+/g, ' ').slice(0, 90) + ' (pod, automatisch) #nmbrs\n' +
      '- status: open\n- van: pod nmbrs-ronde (server.js, wv2797; hooguit 1× per dag per reden; kenmerk ' + kenmerk + ')\n' +
      '- gevolg als er niets gebeurt: geen nieuwe stand uit Nmbrs en geen signalen; de data tot nu blijft lokaal staan.\n- voorstel: ' + voorstel + '\n';
    VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index));
  } catch (e) { logError('nmbrs-box', e); }
}
// Medewerkerpagina's in de vault (alleen naam, aliassen, entiteit en of de status actief/in dienst is) voor S6; blijft in de pod.
// wv2817: CAO-salaristabel Huisartsenzorg uit de vault (dezelfde lookup als de contractgenerator) voor S1, omdat Nmbrs de versies van
// CAO-tabellen niet geeft. Ontbreekt de pagina: lege tekst, S1 rekent dan alleen op een Nmbrs-tabel.
function nmbrsCaoTekst() {
  try { return VV().lees(path.join(VAULT, '10_Zakelijk', '_Gedeeld', 'CAO_Huisartsenzorg', 'salaristabellen.md')).slice(0, 1000000); } catch (e) { return ''; }
}
function nmbrsVaultMedewerkers() {
  const uit = [], mappen = [['Tolgaarde', 'TG'], ['Groenhouten', 'GH'], ['POT_POH_GGZ', 'POT']];
  mappen.forEach(function (m) {
    const dir = path.join(VAULT, '10_Zakelijk', m[0], 'Medewerkers');
    let namen = [];
    try { namen = fs.readdirSync(dir).filter(function (f) { return /\.md$/.test(f); }).slice(0, 300); } catch (e) { return; }
    namen.forEach(function (f) {
      let t = '';
      try { t = VV().lees(path.join(dir, f)).slice(0, 4000); } catch (e) { return; }
      const kop = /^---\n([\s\S]*?)\n---/.exec(t); if (!kop || !/^type:\s*medewerker\s*$/m.test(kop[1])) return;
      const veld = function (n) { const x = new RegExp('^' + n + ':\\s*(.*)$', 'm').exec(kop[1]); return x ? x[1].trim() : ''; };
      const status = veld('status').toLowerCase();
      let alias = [];
      try { const a = veld('aliases'); if (/^\[/.test(a)) alias = JSON.parse(a); } catch (e) { alias = []; }
      const ent = /^[A-Z]{2,6}$/.test(veld('entiteit_id')) ? veld('entiteit_id') : m[1];
      uit.push({ entiteit: ent, naam: f.replace(/\.md$/, ''), namen: [f.replace(/\.md$/, '')].concat(Array.isArray(alias) ? alias.filter(function (x) { return typeof x === 'string'; }) : []),
        actief: /^(actief|in dienst)/.test(status) && !/zzp|waarne/.test(status) });
    });
  });
  return uit;
}
// Na een geslaagde ronde: nieuwe signalen (alleen die aan staan) als één bericht naar de machinekamer; pas na bezorging als gemeld vastgelegd.
async function nmbrsSignalenNa() {
  const s = await nmbrsKind('signalen', { vault: nmbrsVaultMedewerkers(), cao_tekst: nmbrsCaoTekst() });
  if (!s.j || s.j.ok !== true) return { ok: false };
  const nieuw = Array.isArray(s.j.nieuw) ? s.j.nieuw : [];
  if (!nieuw.length) return { ok: true, nieuw: 0 };
  const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const tekst = 'Nmbrs: ' + nieuw.length + ' nieuw' + (nieuw.length === 1 ? ' signaal' : 'e signalen') + ' uit de salarisadministratie\n' +
    nieuw.slice(0, 25).map(function (x) { return '- ' + x.soort + ' ' + String(x.tekst || '').slice(0, 200); }).join('\n') + (nieuw.length > 25 ? '\n- en ' + (nieuw.length - 25) + ' meer (volgen bij de volgende ronde)' : '');
  // sleutel per inhoud: de pod ontdubbelt op sleutel (24 uur); een tweede, ander bericht op dezelfde dag mag niet stil wegvallen
  const sl = crypto.createHash('sha256').update(nieuw.slice(0, 25).map(function (x) { return x.sleutel; }).join('\n')).digest('hex').slice(0, 16);
  const r = await berichtIntern({ kanaal: 'machinekamer', bron: 'nmbrs', klasse: 'normaal', tekst: tekst, sleutel: 'nmbrs-signalen:' + dag + ':' + sl });
  if (r.status !== 200) { logError('nmbrs-signalen', berichtFout(r)); return { ok: false, nieuw: nieuw.length }; }   // wv3238: met status en code
  // review wv2797 MOET 7: alleen wat echt in het bericht stond als gemeld; de rest blijft nieuw voor de volgende ronde
  await nmbrsKind('gemeld', { sleutels: nieuw.slice(0, 25).map(function (x) { return x.sleutel; }) });
  return { ok: true, nieuw: Math.min(nieuw.length, 25), over: Math.max(0, nieuw.length - 25) };
}
// wv2799: na een geslaagde ronde de blokken "Stand in Nmbrs" in de gekoppelde dossiers en de urenverloop-tabellen per entiteit
// bijwerken. Alleen bestaande pagina's onder 10_Zakelijk uit koppeling.json; nooit een pagina aanmaken of buiten het blok schrijven;
// een urenverloop-pagina alleen als de markeringen er al staan. Ongewijzigd (afgezien van de standdatum) = niet schrijven.
async function nmbrsVaultNa(droog) {
  const s = await nmbrsKind('vault', {});
  if (!s.j || s.j.ok !== true) return { ok: false, fout: s.j && s.j.fout ? String(s.j.fout).slice(0, 120) : 'vault-kind faalde' };
  const uit = { ok: true, droog: !!droog, gekoppeld: s.j.gekoppeld || 0, ongekoppeld: s.j.ongekoppeld || 0, dossiers: 0, verloop: 0, gelijk: 0, ontbreekt: 0, geweigerd: 0, fout: 0 };
  const zet = function (rel, blok, invoegen, soort) {
    // geen bedrag in de vault (David 8-11-2026: schaal, trede, uren); het kind zet er geen in, dit is de tweede grendel
    if (!nmbrsData.vaultPadGoed(rel) || typeof blok !== 'string' || blok.length > 200000 || /€|\bEUR\b|\bbruto\b|salarisbedrag|uurloon/i.test(blok)) { uit.geweigerd++; return; }
    const p = path.join(VAULT, rel);
    try {
      let veranderd = false;
      if (droog) veranderd = nmbrsData.blokZet(VV().lees(p), blok, invoegen) != null;
      else VV().wijzig(p, function (t) { const n = nmbrsData.blokZet(t, blok, invoegen); if (n != null) veranderd = true; return n; });
      if (veranderd) uit[soort]++; else uit.gelijk++;
    } catch (e) { if (e && e.code === 'ENOENT') uit.ontbreekt++; else { uit.fout++; logError('nmbrs-vault', e); } }
  };
  (Array.isArray(s.j.dossiers) ? s.j.dossiers : []).slice(0, 500).forEach(function (x) { zet(x && x.pad, x && x.blok, true, 'dossiers'); });
  (Array.isArray(s.j.verloop) ? s.j.verloop : []).slice(0, 20).forEach(function (x) { zet(x && x.pad, x && x.blok, false, 'verloop'); });
  schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'vault', droog: droog ? 1 : undefined, dossiers: uit.dossiers, verloop: uit.verloop, gelijk: uit.gelijk, ontbreekt: uit.ontbreekt, geweigerd: uit.geweigerd, fout: uit.fout, ongekoppeld: uit.ongekoppeld }));
  return uit;
}
// wv2800: Nmbrs → personeel POT in D1 pot (OVIS POT). De stand (nmbrs-data.js 'pot') kent geen bedragen; de app-API (bundel ovis-pot/api.mjs,
// nmbrsSync) koppelt, werkt bij (drie-weg: een handmatige correctie wordt nooit stil overschreven) en logt in het logboek van de app.
// Schakelaar <POT_MAAND_DIR>/nmbrs-aan (uitzetten = rm). Nieuwe verschillen/meldingen: één bericht in de machinekamer (namen, geen bedragen).
async function potNmbrsNa() {
  if (!S.POT_MAAND_MOD || !fs.existsSync(path.join(S.POT_MAAND_DIR, 'nmbrs-aan'))) return { ok: false, reden: 'uit' };
  const s = await nmbrsKind('pot', {});
  if (!s.j || s.j.ok !== true) { schrijfLog(S.nu() + ' pot-nmbrs ' + velden({ ok: false, reden: s.j ? s.j.reden : 'kind' })); return { ok: false, reden: s.j ? s.j.reden : 'kind' }; }
  const B = await potMaandBundel();
  if (!B.api || typeof B.api.nmbrsSync !== 'function') return { ok: false, reden: 'bundel' };
  const r = await B.api.nmbrsSync(S.POT_MAAND_MOD.d1Achtig(function (batch) { return potDhD1(batch); }), s.j.stand, 'Nmbrs');
  schrijfLog(S.nu() + ' pot-nmbrs ' + velden({ ok: r.ok === true, dienstverbanden: r.dienstverbanden, nieuw: r.nieuw, bijgewerkt: r.bijgewerkt, gekoppeld: r.gekoppeld,
    wijzigingen: (r.wijzigingen.nieuw + r.wijzigingen.bijgewerkt + r.wijzigingen.weg), verschillen: r.verschillen.length, nieuwe_verschillen: r.nieuwe_verschillen.length, meldingen: r.meldingen.length }));
  const nieuw = r.nieuwe_verschillen || [];
  if (nieuw.length) {
    const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    const tekst = 'OVIS POT: ' + nieuw.length + ' nieuw verschil' + (nieuw.length === 1 ? '' : 'len') + ' tussen de app en Nmbrs (personeel); de app overschreef niets\n' +
      nieuw.slice(0, 15).map(function (v) { return '- ' + String(v.naam || '').slice(0, 60) + ': ' + String(v.veld).slice(0, 40) + ' app ' + String(v.app == null ? 'leeg' : v.app).slice(0, 60) + ', Nmbrs ' + String(v.nmbrs == null ? 'leeg' : v.nmbrs).slice(0, 60); }).join('\n') +
      (nieuw.length > 15 ? '\n- en ' + (nieuw.length - 15) + ' meer (scherm Personeel)' : '');
    const sl = crypto.createHash('sha256').update(JSON.stringify(nieuw)).digest('hex').slice(0, 16);
    const b = await berichtIntern({ kanaal: 'machinekamer', bron: 'pot-nmbrs', klasse: 'normaal', tekst: tekst, sleutel: 'pot-nmbrs:' + dag + ':' + sl });
    if (b.status !== 200) logError('pot-nmbrs', berichtFout(b));   // wv3238
  }
  return { ok: r.ok === true, nieuw: r.nieuw, bijgewerkt: r.bijgewerkt, verschillen: r.verschillen.length, nieuwe_verschillen: nieuw.length };
}
async function nmbrsRondeDraai(opdracht, bron) {
  if (!nmbrsData) return { ok: false, fout: 'nmbrs-data.js zit niet in deze release' };
  if (nmbrsRondeBezig) return { ok: false, reden: 'bezig', fout: 'er loopt al een Nmbrs-ronde' };
  nmbrsRondeBezig = true;
  try {
    const u = nmbrsSchoon(await nmbrsData.ronde(nmbrsDeps(), opdracht));
    u.eind = new Date().toISOString(); u.bron = bron; u.dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: opdracht, bron: bron, ok: u.ok === true, reden: u.reden, bedrijven: u.bedrijven, medewerkers: u.medewerkers, loonruns: u.loonruns,
      journalen: u.journalen, vragen: u.vragen, geroteerd: u.geroteerd || undefined, nood: u.nood || undefined, nood_hersteld: u.nood_hersteld || undefined }));
    if (u.reden !== 'bezig') {
      try { fs.mkdirSync(NMBRS_DIR, { recursive: true, mode: 0o700 }); const p = path.join(NMBRS_DIR, 'ronde.json'), tmp = p + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(u), { mode: 0o600 }); fs.renameSync(tmp, p); }
      catch (e) { logError('nmbrs-ronde-json', e); }
    }
    if (u.ok !== true && ['grant', 'kluis', 'scope', 'client', 'token'].indexOf(u.reden) >= 0) nmbrsBoxRij(u.reden, u.fout);
    else if (u.nood) nmbrsBoxRij('kluis', u.fout);
    if (u.ok === true) {
      try { const s = await nmbrsSignalenNa(); u.signalen_nieuw = s.nieuw || 0; schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'signalen', ok: s.ok, nieuw: s.nieuw || 0 })); }
      catch (e) { logError('nmbrs-signalen', e); }
      try { const v = await nmbrsVaultNa(false); u.vault = { ok: v.ok, dossiers: v.dossiers, verloop: v.verloop, gelijk: v.gelijk, ontbreekt: v.ontbreekt, fout: v.fout }; }   // wv2799
      catch (e) { logError('nmbrs-vault', e); }
    }
    if (u.ok === true && opdracht === 'ronde') {   // wv3662: laadvergoeding (Nmbrs) naast de laadschatting (Tibber) op de energiepagina
      try { const l = await nmbrsLaadNa(); u.laad = { ok: l.ok, blok: l.blok, signaal: l.signaal }; } catch (e) { logError('nmbrs-laad', e); }
    }
    if (u.ok === true && opdracht === 'ronde') {   // wv3208: nieuwe POT-betaallijst → één melding in de app
      try { const b = await nmbrsBetaalNa(); u.betaal_gemeld = b.nieuw || 0; } catch (e) { logError('pot-loonrun', e); }
    }
    if (u.ok === true && opdracht === 'ronde') {   // wv2800: daarna het POT-personeel overnemen in OVIS POT (schakelaar, zie potNmbrsNa)
      try { const p = await potNmbrsNa(); u.pot = { ok: p.ok === true, reden: p.reden }; } catch (e) { logError('pot-nmbrs', e); }
    }
    if (u.ok === true && opdracht === 'ronde' && typeof S.verlofRonde === 'function') {   // wv5027: verlof van Tolgaarde in het grootboek van Apps › Verlof
      try { const w = await S.verlofRonde('nmbrs-ronde'); u.verlof = { ok: w.ok === true, reden: w.reden }; } catch (e) { logError('verlof-ronde', e); }
      if (typeof S.verlofBerichten === 'function') S.verlofBerichten('nmbrs-ronde').catch((e) => logError('verlof-berichten', e));   // wv5034: modelaanroepen, dus niet op wachten
    }
    if (u.ok === true && opdracht === 'ronde' && typeof S.snelMensenRonde === 'function') {   // wv5214: nachtkopie van adres, telefoon en mail voor het snelle antwoord
      try { const w = await S.snelMensenRonde('nmbrs-ronde'); u.snel = { ok: w.ok === true, reden: w.reden }; } catch (e) { logError('snel-mensen', e); }
    }
    return u;
  } finally { nmbrsRondeBezig = false; }
}
// wv3662 (David 21-11-2026, app-knop): Davids laadvergoeding als DGA (Nmbrs looncode 5122 van de Holding, nmbrs-data.js dgaRonde) naast de
// laadschatting uit Tibber. Het kind rekent (nmbrs-laad.js); hier het blok op de energiepagina (alleen tussen bestaande markeringen) en bij
// een NIEUW signaal (laatste drie volle maanden > 20 % verschil) één bericht in de machinekamer, per venster één keer (laad_signaal).
const NMBRS_LAAD_PAGINA = path.join('20_Prive', 'Financien', 'Energieverbruik thuis (Tibber).md');
async function nmbrsLaadNa() {
  const s = await nmbrsKind('laad', { tibber: path.join(TIBBER_DIR, 'tibber.sqlite'), tijd: new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) });
  if (!s.j || s.j.ok !== true) return { ok: false, fout: s.j && s.j.fout ? String(s.j.fout).slice(0, 120) : 'laad-kind faalde' };
  const uit = { ok: true, blok: 'gelijk', signaal: s.j.signaal_nieuw ? 'nieuw' : (s.j.vergelijk && s.j.vergelijk.signaal ? 'al gemeld' : 'geen') };
  try {
    const LA = require(path.join(__dirname, 'nmbrs-laad.js'));
    const b = String(s.j.blok || '');
    if (b.indexOf(LA.BLOK_BEGIN) !== 0 || b.length > 20000) uit.blok = 'geweigerd';
    else if (VV().wijzig(path.join(VAULT, NMBRS_LAAD_PAGINA), function (t) { return LA.blokZet(t, b); }, { krimpGrens: true })) uit.blok = 'bijgewerkt';
  } catch (e) { uit.blok = e && e.code === 'ENOENT' ? 'pagina ontbreekt' : 'fout'; if (uit.blok === 'fout') logError('nmbrs-laad-blok', e); }
  if (s.j.signaal_nieuw && s.j.venster) {
    const v = s.j.vergelijk || {}, eu = function (x) { return '€ ' + Number(x || 0).toFixed(2).replace('.', ','); };
    const tekst = 'Nmbrs: laadvergoeding wijkt meer dan 20 % af van het geschatte thuisladen\n' +
      '- ' + s.j.venster.replace('..', ' t/m ') + ': vergoed ' + eu(v.vergoed) + ' (Netto Vergoeding, Holding), geschat ' + eu(v.geschat) + ' (' + (v.afwijking_pct > 0 ? '+' : '') + v.afwijking_pct + ' %)\n' +
      '- tabel per maand: energiepagina in de vault (§ Thuisladen); de schatting zat in mei/juni 5–15 % te hoog';
    const r = await berichtIntern({ kanaal: 'machinekamer', bron: 'nmbrs', klasse: 'normaal', tekst: tekst, sleutel: 'nmbrs-laad:' + s.j.venster });
    if (r.status === 200) { await nmbrsKind('laadgemeld', { venster: s.j.venster }); uit.signaal = 'gemeld'; }
    else { logError('nmbrs-laad', berichtFout(r)); uit.signaal = 'niet bezorgd'; }
  }
  schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'laad', blok: uit.blok, signaal: uit.signaal }));
  return uit;
}
// Na de ochtend-bankronde (bankRondeStart, los): één keer per dag, alleen vóór 12:00; zonder toestemming stil (geen netwerk).
function nmbrsNaBankRonde() {
  if (!nmbrsData || !rolPrimair()) return;
  const nl = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const vorige = nmbrsRondeLees();
  if (Number(nl.slice(11, 13)) >= 12 || (vorige && vorige.dag === nl.slice(0, 10))) return;
  nmbrsRondeDraai('ronde', 'bank-ronde').catch(function (e) { logError('nmbrs-ronde', e); });
}
async function nmbrsSmal(d, wie) {
  const opdracht = String(d.opdracht || '');
  // signalen (Personeels-Wachter), persoon (contractgenerator) en vraag/eindpunten (wv4470) ook met de Socev-sleutel; al het andere alleen de machinekamer.
  if (!wie || wie.pas || (!wie.mk && ['signalen', 'persoon', 'vraag', 'eindpunten'].indexOf(opdracht) < 0)) return { status: 403, j: { ok: false, fout: 'nmbrs: deze opdracht alleen vanuit de machinekamer (API_SECRET)' } };
  if (!nmbrsData) return { status: 404, j: { ok: false, fout: 'nmbrs-data.js zit niet in deze release' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
  if (opdracht === 'link') {
    let k; try { k = await nmbrsKluisLees(); } catch (e) { return { status: 503, j: { ok: false, fout: 'kluis nu niet bereikbaar' } }; }
    if (!k.client_id || !k.client_secret || !k.sub) return { status: 409, j: { ok: false, fout: 'nmbrs_client_id, -secret of -subscription_key ontbreekt in de kluis' } };
    const l = nmbrsData.linkMaak(NMBRS_DIR, k.client_id);
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'link' }));
    return { status: 200, j: { ok: true, url: l.url, geldig_tot: l.geldig_tot } };
  }
  if (opdracht === 'ronde' || opdracht === 'peil') {
    const u = await nmbrsRondeDraai(opdracht, 'machinekamer');
    return { status: u.reden === 'bezig' ? 409 : 200, j: u };
  }
  if (opdracht === 'stand') {
    const s = await nmbrsKind('stand', {});
    return { status: 200, j: Object.assign({ ok: !!(s.j && s.j.ok) }, nmbrsSchoon(s.j), { info: nmbrsInfo() }) };
  }
  if (opdracht === 'signalen') {   // Personeels-Wachter: alleen naam, soort, datum en tekst zonder bedragen
    const s = await nmbrsKind('signalen', { vault: nmbrsVaultMedewerkers(), cao_tekst: nmbrsCaoTekst() });
    return { status: s.j && s.j.ok ? 200 : 500, j: s.j ? { ok: s.j.ok === true, aan: s.j.aan, signalen: (s.j.signalen || []).map(function (x) { return { soort: x.soort, entiteit: x.entiteit, naam: x.naam, datum: x.datum, tekst: x.tekst }; }), fout: s.j.fout } : { ok: false } };
  }
  if (opdracht === 'persoon') {   // contractgenerator: alleen op Davids vraag, één genoemde persoon
    if (typeof d.naam !== 'string' || d.naam.trim().length < 3 || d.naam.length > 80) return { status: 400, j: { ok: false, fout: 'naam (3–80 tekens) nodig' } };
    const s = await nmbrsKind('persoon', { naam: d.naam });
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'persoon', treffers: s.j && s.j.treffers ? s.j.treffers.length : (s.j && s.j.meerdere ? 'meerdere' : 0) }));
    return { status: s.j && s.j.ok ? 200 : 400, j: s.j || { ok: false } };
  }
  // wv4470 (David 1-12-2026, "alles kunt opvragen wat Nmbrs heeft (alleen lezen)"): één live vraag aan elk GET-eindpunt van Nmbrs, ongefilterd
  // terug naar de vrager en nergens bewaard. Log alleen eindpunt, status en aantal (geen naam, id of inhoud).
  if (opdracht === 'eindpunten') { const s = await nmbrsKind('eindpunten', {}); return { status: s.j && s.j.ok ? 200 : 500, j: s.j || { ok: false } }; }
  if (opdracht === 'vraag') {
    if (typeof d.eindpunt !== 'string' || !d.eindpunt || d.eindpunt.length > 120) return { status: 400, j: { ok: false, fout: 'eindpunt nodig ({opdracht: eindpunten} geeft de lijst)' } };
    if (d.naam != null && (typeof d.naam !== 'string' || d.naam.trim().length < 2 || d.naam.length > 80)) return { status: 400, j: { ok: false, fout: 'naam (2–80 tekens)' } };
    const inv = { eindpunt: d.eindpunt, naam: d.naam != null ? d.naam : undefined, params: d.params && typeof d.params === 'object' && !Array.isArray(d.params) ? d.params : {},
      query: d.query && typeof d.query === 'object' && !Array.isArray(d.query) ? d.query : {} };
    const j = await nmbrsData.vraag(nmbrsDeps(), inv);
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'vraag', door: wie.mk ? 'machinekamer' : 'socev', eindpunt: String(j.eindpunt || d.eindpunt).replace(/[^A-Za-z0-9/{}_-]/g, '').slice(0, 80), ok: j.ok === true, reden: j.reden, status: j.status, aantal: j.aantal }));
    return { status: j.ok ? 200 : (j.reden === 'bezig' ? 409 : j.reden === 'http' ? 502 : 400), j: nmbrsSchoon(j) };
  }
  if (opdracht === 'vault') {   // wv2799: dossierblokken + urenverloop nu bijwerken (droog: true = alleen tellen)
    if (nmbrsRondeBezig) return { status: 409, j: { ok: false, fout: 'er loopt een Nmbrs-ronde' } };
    const v = await nmbrsVaultNa(d.droog === true);
    return { status: v.ok ? 200 : 500, j: v };
  }
  if (opdracht === 'laad') {   // wv3662: blok laadvergoeding + signaal nu bijwerken (machinekamer)
    if (nmbrsRondeBezig) return { status: 409, j: { ok: false, fout: 'er loopt een Nmbrs-ronde; probeer het straks' } };
    const l = await nmbrsLaadNa();
    return { status: l.ok ? 200 : 500, j: l };
  }
  if (opdracht === 'pot') {   // wv2800: de POT-koppeling nu draaien (machinekamer); zelfde schakelaar als na de ronde
    if (nmbrsRondeBezig) return { status: 409, j: { ok: false, fout: 'er loopt een Nmbrs-ronde; probeer het straks' } };
    const u = await potNmbrsNa();
    return { status: 200, j: u };
  }
  if (opdracht === 'koppel' || opdracht === 'instel') {
    const s = await nmbrsKind(opdracht, opdracht === 'koppel' ? { bedrijf: d.bedrijf, entiteit: d.entiteit, door: 'machinekamer' } : { signalen_aan: d.signalen_aan });
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: opdracht, ok: !!(s.j && s.j.ok) }));
    return { status: s.j && s.j.ok ? 200 : 400, j: s.j || { ok: false } };
  }
  if (opdracht === 'intrek') {   // terugrol (ontwerp punt 10): refresh token(s) bij Nmbrs intrekken; de kluisregels leegt David
    // review wv2797 MOET 6: onder hetzelfde slot als de ronde, en ook het noodtoken (nieuwer dan de kluis als de kluis faalde)
    if (nmbrsRondeBezig || !nmbrsData.slotNeem(NMBRS_DIR)) return { status: 409, j: { ok: false, fout: 'er loopt een Nmbrs-ronde; probeer het straks' } };
    try {
      let k; try { k = await nmbrsKluisLees(); } catch (e) { return { status: 503, j: { ok: false, fout: 'kluis nu niet bereikbaar' } }; }
      const nood = nmbrsData.noodLees(NMBRS_DIR);
      const tokens = [k.refresh, nood && nood.refresh].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
      if (!tokens.length) return { status: 409, j: { ok: false, fout: 'geen nmbrs_refresh in de kluis en geen noodkopie' } };
      let ok = 0;
      for (const t of tokens) { const s = await nmbrsKind('intrek', { client_id: k.client_id, client_secret: k.client_secret, refresh: t }); if (s.j && s.j.ok) ok++; }
      if (ok === tokens.length) { nmbrsData.noodWis(NMBRS_DIR); if (k.refresh) nmbrsData.doodZet(NMBRS_DIR, k.refresh); }   // rondes daarna stil tot een nieuwe toestemming
      schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'intrek', tokens: tokens.length, ingetrokken: ok }));
      return { status: 200, j: { ok: ok === tokens.length, tokens: tokens.length, ingetrokken: ok } };
    } finally { nmbrsData.slotLos(NMBRS_DIR); }
  }
  return { status: 400, j: { ok: false, fout: 'opdracht: link, ronde, peil, stand, signalen, persoon, vraag, eindpunten, koppel, instel, intrek, vault, pot' } };
}
function nmbrsTerug(req, res) {
  const kaal404 = function () { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('niet gevonden'); };
  req.resume();
  if (req.method !== 'GET' || !nmbrsData) return kaal404();
  let q;
  try { q = new URL(req.url, 'http://x').searchParams; } catch (e) { return kaal404(); }
  const state = q.get('state') || '', code = q.get('code') || '', fout = q.get('error') || '';
  if (!/^[0-9a-f]{64}$/.test(state) || code.length > 2000 || /[^\x21-\x7e]/.test(code) || fout.length > 100 || (!code && !fout)) return kaal404();
  res._log = { nmbrs_terug: 1 };
  if (!rolPrimair()) return bankPagina(res, 503, 'Even niet beschikbaar', 'Er is niets gekoppeld. Probeer het later opnieuw met een nieuwe link van Socev.');
  if (!nmbrsData.stateOpen(NMBRS_DIR, state)) return kaal404();   // zonder open state: geen kluis, geen kindproces
  const t = Date.now();
  while (nmbrsTerugTijden.length && t - nmbrsTerugTijden[0] > 3600000) nmbrsTerugTijden.shift();
  if (nmbrsTerugTijden.length >= NMBRS_TERUG_PER_UUR) { res.writeHead(429, { 'Content-Type': 'text/plain' }); return res.end('te vaak'); }
  nmbrsTerugTijden.push(t);
  nmbrsData.terug(nmbrsDeps(), state, code, fout ? 'ja' : '').then(function (u) {
    res._log.nmbrs = u.soort;
    schrijfLog(S.nu() + ' nmbrs ' + velden({ opdracht: 'terug', soort: u.soort, reden: u.reden, nood: u.nood || undefined }));
    if (u.soort === 'dicht') return kaal404();
    if (u.soort === 'bezig') return bankPagina(res, 503, 'Nog even geduld', 'Socev was net bezig met Nmbrs. Laad deze pagina over een minuut opnieuw; de link is nog geldig.');
    if (u.soort === 'scope') { nmbrsBoxRij('scope', 'toestemming met andere rechten'); return bankPagina(res, 200, 'Niet gekoppeld', 'Nmbrs gaf andere rechten dan gevraagd. Socev heeft de toestemming meteen weer ingetrokken en niets bewaard. Socev zet een nieuwe link in de app.'); }
    if (u.soort !== 'gekoppeld') return bankPagina(res, 200, 'Niet gekoppeld', 'De koppeling werd afgebroken of lukte niet. Er is niets bewaard. Wil je het opnieuw proberen, vraag dan om een nieuwe link.');
    if (u.nood) nmbrsBoxRij('kluis', 'toestemming gelukt, kluis nog niet bijgewerkt');
    bankPagina(res, 200, 'Gekoppeld', 'Nmbrs is gekoppeld; Socev kan personeel, contracten en loonruns nu alleen lezen. Je kunt dit venster sluiten.');
    nmbrsRondeDraai('peil', 'toestemming').catch(function (e) { logError('nmbrs-ronde', e); });   // eerste ronde meteen, als peiling
  }).catch(function (e) {
    logError('nmbrs-terug', e);
    if (!res.headersSent) bankPagina(res, 502, 'Koppelen lukte niet', 'Er ging iets mis. Er is niets gekoppeld. Vraag om een nieuwe link.');
  });
}
// ── einde Nmbrs ──
  return { NMBRS_DIR, nmbrsData, nmbrsInfo, nmbrsIsPad, nmbrsKind, nmbrsLoonrunApp, nmbrsNaBankRonde, nmbrsSmal, nmbrsTerug };
};
