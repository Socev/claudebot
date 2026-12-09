'use strict';
// server-delen/ah-bonnen.js — uit server.js geknipt (regels 31951–32098 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appStuur, appTeller, appWeiger, fs, logError, ovisBoxRij, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, tibberMgmt, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv2703: AH-kassabonnen in Financiën (alleen lezen) ────────────────────────────────────────────────────────────────────────────
// WAAROM. David 8-11-2026: "boodschappen (uitsplitsing? Kunnen we lijstjes van AH verzamelen met wat we kopen?)"; Ja op koppelen met zijn
// eigen AH-inlog (8-11 08:00). Ontwerp: vault 01_Ontwikkeling/OVIS Financiën 8+ (ontwerp 7-11-2026).md § 10 (review Codex, MOET 1-3 verwerkt).
// HOE. ah-bonnen.js doet het netwerk (alleen api.ah.nl: token ruilen/verversen + twee vaste GraphQL-queries) en de opslag (AH_DIR/ah.sqlite).
// Hier: de kluis (Management-API, zelfde route als Tibber; naam ah_refresh, de pod schrijft hem zelf), de routes van de app (zelfde poort als
// GET /app/financien: privé, niet op een pc met vaste plek), /smal/ah voor de machinekamer en de dagelijkse ronde na de ochtend-bankronde.
// De geplakte terugsprong (met de code) komt nooit in een log of antwoord. Lui geladen, geen top-level verwijzingen naar latere consts.
const AH_DIR = typeof serverPad === 'function' ? serverPad('ah_dir', process.env.AH_DIR, '/opt/data/ah', serverProefDeel('ah')) : (process.env.AH_DIR || '/opt/data/ah');
let ahMod;   // undefined = nog niet geprobeerd, null = niet in deze release
let ahRondeBezig = false;
function ahM() {
  if (ahMod !== undefined) return ahMod;
  ahMod = null;
  try { const p = path.join(__dirname, 'ah-bonnen.js'); if (fs.existsSync(p)) ahMod = require(p); } catch (e) { logError('ah-bonnen', e); }
  return ahMod;
}
async function ahKluisLees() {
  const rijen = await tibberMgmt("select decrypted_secret as w from vault.decrypted_secrets where name = 'ah_refresh'");
  return { refresh: rijen.length === 1 ? String(rijen[0].w || '').trim() : '' };
}
async function ahKluisZet(waarde) {
  if (typeof waarde !== 'string' || !/^[A-Za-z0-9._~+\/=-]{16,4096}$/.test(waarde)) throw new Error('token heeft een onverwachte vorm');
  return ahKluisSchrijf(waarde, true);
}
// Ontkoppelen: de regel blijft bestaan (geen DELETE, kluisregel nooit los weghalen), de waarde wordt een markering zonder tokenvorm.
async function ahKluisLeeg() { const n = (await tibberMgmt("select count(*)::int as n from vault.secrets where name = 'ah_refresh'"))[0]; if (n && n.n === 0) return null; return ahKluisSchrijf('ontkoppeld', false); }
async function ahKluisSchrijf(waarde, aanmaken) {
  const n = (await tibberMgmt("select count(*)::int as n from vault.secrets where name = 'ah_refresh'"))[0];
  if (!n || (n.n !== 0 && n.n !== 1)) throw new Error('kluis: ah_refresh niet eenduidig');
  if (n.n === 0 && !aanmaken) return null;
  const q = n.n === 1 ? "select count(*)::int as n from (select vault.update_secret(id, $ah$" + waarde + "$ah$) from vault.secrets where name = 'ah_refresh') x"
    : "select count(*)::int as n from (select vault.create_secret($ah$" + waarde + "$ah$, 'ah_refresh', 'Albert Heijn (app-inlog David) refresh token; pod schrijft zelf, alleen lezen kassabonnen (wv2703)')) x";
  const z = (await tibberMgmt(q))[0];
  if (!z || z.n !== 1) throw new Error('kluis: niet precies één regel geschreven');
  const t = (await tibberMgmt("select encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') as h from vault.decrypted_secrets where name = 'ah_refresh'"))[0];
  return t && typeof t.h === 'string' ? t.h : null;
}
function ahDeps() { return { dir: AH_DIR, kluisLees: ahKluisLees, kluisZet: ahKluisZet, kluisLeeg: ahKluisLeeg }; }
// Eén box-rij per reden per dag; tekst van de pod zelf (geen token, code of bonnummer).
function ahBoxRij(reden, tekst) {
  try {
    const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), kenmerk = 'ah-bonnen-' + reden + '-' + dag;
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    if (VV().lees(pad).indexOf(kenmerk) >= 0) return;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const voorstel = reden === 'grant' ? 'AH weigert de sleutel (verlopen of ingetrokken). David opnieuw laten koppelen: Financiën › Uitgaven › Boodschappen › Koppel AH (Voor jou-kaart met de inlogstappen). Niet herhalen tot hij opnieuw koppelde.'
      : reden === 'kluis' ? 'het nieuwe AH-token staat als noodkopie in AH_DIR/refresh.nood (600); de volgende ronde zet hem eerst in de kluis. Kluis (Management-API) nagaan; daarna `POST /smal/ah {opdracht: ronde}`.'
      : 'de AH-app-backend gaf iets onverwachts (onofficiële API; kan veranderd zijn). api.log `ah-bonnen` en `/smal/ah {opdracht: stand}` nalopen; queries in ah-bonnen.js.';
    ovisBoxRij('\n## [direct] ' + tijd + ' — AH-kassabonnen: ' + String(tekst || reden).replace(/[\r\n]+/g, ' ').slice(0, 90) + ' (pod, automatisch) #fin-beinvloedbaar\n' +
      '- status: open\n- van: pod ah-ronde (server.js, wv2703; hooguit 1× per dag per reden; kenmerk ' + kenmerk + ')\n' +
      '- gevolg als er niets gebeurt: geen nieuwe kassabonnen in Financiën; wat er al staat blijft.\n- voorstel: ' + voorstel + '\n');
  } catch (e) { logError('ah-box', e); }
}
async function ahRondeDraai(bron) {
  const A = ahM();
  if (!A) return { ok: false, fout: 'ah-bonnen.js zit niet in deze release' };
  if (ahRondeBezig) return { ok: false, reden: 'bezig' };
  ahRondeBezig = true;
  try {
    const u = await A.ronde(ahDeps());
    if (u.reden !== 'bezig' && u.reden !== 'niet-gekoppeld') A.laatsteZet(AH_DIR, u);
    schrijfLog(S.nu() + ' ah-bonnen ' + velden({ bron: bron, ok: u.ok === true, reden: u.reden || '', nieuw: u.bonnen_nieuw, paginas: u.paginas, bonnen: u.bonnen, achterstand: u.achterstand || undefined,
      geroteerd: u.geroteerd || undefined, nood: u.nood || undefined }));
    if (u.ok !== true && ['grant', 'vorm', 'api', 'token'].indexOf(u.reden) >= 0) ahBoxRij(u.reden === 'grant' ? 'grant' : 'api', u.reden === 'grant' ? 'AH weigert de koppeling' : 'ophalen lukte niet (' + u.reden + ')');
    else if (u.nood) ahBoxRij('kluis', 'kluis niet bijgewerkt na een nieuwe sleutel');
    return u;
  } finally { ahRondeBezig = false; }
}
// Na de ochtend-bankronde, één keer per dag vóór 12:00, alleen de primaire kant; zonder koppeling stil.
function ahNaBankRonde() {
  const A = ahM();
  if (!A || !rolPrimair() || !A.gekoppeldLokaal(AH_DIR)) return;
  const nl = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const s = A.staatLees(AH_DIR), vorige = s.laatste && s.laatste.tijd ? new Date(s.laatste.tijd).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) : null;
  if (Number(nl.slice(11, 13)) >= 12 || vorige === nl.slice(0, 10)) return;
  ahRondeDraai('bank-ronde').catch(function (e) { logError('ah-ronde', e); });
}
// AH-afschrijvingen uit het bankarchief (alleen lezen), voor de koppeling bon ↔ bankpost.
function ahBankPosten(van) {
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(process.env.BANK_DIR || '/opt/data/bank', 'transacties.sqlite'), { readOnly: true });
    const B = require(path.join(__dirname, 'financien-bijsturen.js'));
    return db.prepare("SELECT t.nr, t.datum, t.bedrag, t.tegenpartij, t.omschrijving FROM transacties t JOIN rekeningen r ON r.rek = t.rek WHERE t.status IN ('booked', 'pending')" +
      " AND lower(coalesce(r.eigenaar, '')) NOT IN ('extern', 'pot') AND t.bedrag < 0 AND (t.valuta IS NULL OR t.valuta = 'EUR') AND t.datum >= ?").all(van)
      .filter(function (t) { return B.winkel(t) === 'Albert Heijn'; }).map(function (t) { return { nr: t.nr, datum: String(t.datum).slice(0, 10), bedrag: t.bedrag }; });
  } catch (e) { logError('ah-bank', new Error('bankarchief niet te lezen')); return null; }
  finally { try { if (db) db.close(); } catch (e) {} }
}
function ahTwaalf() {   // laatste 12 maanden incl. de lopende (bonnen zijn per dag; de app zegt "laatste 12 maanden")
  const nl = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  let j = Number(nl.slice(0, 4)), m = Number(nl.slice(5, 7));
  const l = [];
  for (let i = 0; i < 12; i++) { l.unshift(j + '-' + String(m).padStart(2, '0')); m--; if (m === 0) { m = 12; j--; } }
  return l;
}
const AH_KOPPEL_PER_UUR = 10;
async function appFinAh(req, res, a, d, route) {
  res._app.reden = 'financien-ah';
  const A = ahM();
  if (!A) return appWeiger(res, 404, 'de AH-koppeling zit nog niet in deze versie van de pod', 'ah ontbreekt');
  if (route === 'GET /app/financien/ah') {
    const twaalf = ahTwaalf();
    const bank = ahBankPosten(twaalf[0] + '-01');
    let o;
    try { o = A.overzicht(AH_DIR, bank || [], { twaalf: twaalf }); } catch (e) { logError('ah-overzicht', e); return appWeiger(res, 503, 'de kassabonnen zijn nu niet te lezen', 'ah overzicht'); }
    o.bank_leesbaar = !!bank; o.bezig = ahRondeBezig;
    return appStuur(res, 200, Object.assign({ ok: true }, o));
  }
  if (!rolPrimair()) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'ah reserve');
  if (route === 'POST /app/financien/ah/koppel') {
    if (!appTeller('ah-koppel', AH_KOPPEL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak geprobeerd dit uur', 'grens ah-koppel');
    if (typeof d.tekst !== 'string' || d.tekst.length > 6000) return appWeiger(res, 400, 'plak de regel die met appie://login-exit begint', 'ah tekst');
    const u = await A.koppel(ahDeps(), d.tekst);
    schrijfLog(S.nu() + ' ah-bonnen ' + velden({ opdracht: 'koppel', ok: u.ok === true, reden: u.reden || '', nood: u.nood || undefined }));
    if (u.ok !== true) return appStuur(res, 200, { ok: false, gekoppeld: false, fout: u.fout || 'koppelen lukte niet' });
    if (u.nood) ahBoxRij('kluis', 'gekoppeld, kluis nog niet bijgewerkt');
    setTimeout(function () { ahRondeDraai('koppel').catch(function (e) { logError('ah-ronde', e); }); }, 1000);   // eerste ronde (alles terug) meteen, los van dit antwoord
    return appStuur(res, 200, { ok: true, gekoppeld: true, melding: 'Gekoppeld. Socev haalt nu je kassabonnen op; dat kan een paar minuten duren.' });
  }
  if (route === 'POST /app/financien/ah/ontkoppel') {
    if (!appTeller('ah-koppel', AH_KOPPEL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens ah-koppel');
    const u = await A.ontkoppel(ahDeps());
    schrijfLog(S.nu() + ' ah-bonnen ' + velden({ opdracht: 'ontkoppel', ok: u.ok === true }));
    return appStuur(res, 200, { ok: true, gekoppeld: false, melding: u.ok ? 'Ontkoppeld. De bonnen die er al zijn blijven staan.' : 'Ontkoppeld; de kluis wordt bij de volgende ronde leeggemaakt.' });
  }
  return appWeiger(res, 404, 'onbekend', 'ah route');
}
async function ahSmal(d, wie) {
  const A = ahM();
  if (!A) return { status: 404, j: { ok: false, fout: 'ah-bonnen.js zit niet in deze release' } };
  const opdracht = String(d.opdracht || '');
  // wv4554: Socev (agent-sleutel) leest de bonnen; alleen lezen op de lokale databank, geen AH-verzoek. Stand en ronde blijven machinekamer.
  if (['bonnen', 'bon', 'producten', 'maand'].indexOf(opdracht) >= 0) {
    if (!wie || wie.pas) return { status: 403, j: { ok: false, fout: 'ah: alleen met de Socev-sleutel of API_SECRET' } };
    try { const r = A.lees(AH_DIR, { opdracht: opdracht, van: d.van, tot: d.tot, maand: d.maand, nr: d.nr, zoek: d.zoek, soort: d.soort, max: d.max }); return { status: r.status || 200, j: Object.assign(r, { status: undefined }) }; }
    catch (e) { if (e && e.status) return { status: e.status, j: { ok: false, fout: e.message } }; logError('ah-lees', e); return { status: 503, j: { ok: false, fout: 'lezen lukte nu niet' } }; }
  }
  if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'ah stand/ronde alleen vanuit de machinekamer (API_SECRET)' } };
  if (opdracht === 'ronde') { if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'reservekant' } }; if (!appTeller('ah-ronde-smal', 20, 3600000)) return { status: 429, j: { ok: false, fout: 'te vaak dit uur (ronde max 20)' } }; const u = await ahRondeDraai('machinekamer'); return { status: u.reden === 'bezig' ? 409 : 200, j: u }; }   // wv4554: ronde eigen teller 20/uur; de route-grens ging naar 60 voor het lezen
  if (opdracht === 'stand') { const s = A.staatLees(AH_DIR); const o = A.overzicht(AH_DIR, [], { twaalf: ahTwaalf() });
    return { status: 200, j: { ok: true, gekoppeld: o.gekoppeld, dood: o.dood, achterstand: o.achterstand, laatste: s.laatste || null, bonnen: o.bonnen, oudste: o.oudste || null, nieuwste: o.nieuwste || null,
      nood: fs.existsSync(path.join(AH_DIR, 'refresh.nood')), bezig: ahRondeBezig } }; }
  return { status: 400, j: { ok: false, fout: 'opdracht: bonnen, bon, producten, maand (Socev en machinekamer); stand, ronde (machinekamer)' } };
}
function ahInfo() { const A = ahM(); if (!A) return { module: false }; const s = A.staatLees(AH_DIR); return { module: true, gekoppeld: A.gekoppeldLokaal(AH_DIR), dood: !!s.dood, laatste: s.laatste ? { tijd: s.laatste.tijd, ok: s.laatste.ok, bonnen: s.laatste.bonnen } : null }; }
// ── einde AH-kassabonnen ──
  return { ahInfo, ahNaBankRonde, ahSmal, appFinAh };
};
