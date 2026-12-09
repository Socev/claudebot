'use strict';
// server-delen/noodroute-telefoon-kwijt.js — uit server.js geknipt (regels 7259–7430 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_NOOD_DICHT_MS, APP_NOOD_FOUT_MAX, APP_NOOD_MS, APP_NOOD_SCRYPT, APP_NOOD_WW_PER_DAG, APP_REGISTER, APP_STAAT, appDagKlok, appGelijk, appGoedkeurderFout, appLeesStreng, appNoodLoopt, appRegister, appSchrijfJson, appSessiesWeg, appStaat, appStuur, appTelegram, appTijdslot, appVastVersEis, appVersOk, appWeiger, crypto, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appConceptWeg, appKlok, appPushLees, appPushStuur, appRolOk, telIntrekken, werkerBoxRij
// ── wv2554: noodroute als de telefoon kwijt is (ontwerp vault 01_Ontwikkeling/Noodroute telefoon kwijt (ontwerp 6-11-2026).md) ──
// Het noodwachtwoord staat alleen als scrypt-hash in het register (nood_ww); de waarde komt nergens anders (niet in audit, log,
// Telegram of antwoord). Instellen alleen op de goedkeurder (vier eisen): anders kon wie één pc-sessie met passkey heeft zelf een
// wachtwoord zetten en zo goedkeurder worden. Gebruiken op elk ander gekoppeld apparaat: verse passkey van DAT apparaat (verbruikt,
// één vingerafdruk = één poging) + het wachtwoord; 5 fouten per 24 u = 24 u dicht (staat.json). Daarna 12 u noodapparaat.
function appNoodWwNorm(ruw) {
  if (typeof ruw !== 'string') return null;
  const w = ruw.normalize('NFC');
  const n = Array.from(w).length;
  return n >= 10 && n <= 128 && !/\p{Cc}/u.test(w) ? w : null;
}
function appNoodScrypt(ww, zout, N) {
  // asynchroon (zoals de herstelcode): 32 MB scrypt blokkeert anders de pod per poging
  const opt = Object.assign({}, APP_NOOD_SCRYPT, N ? { N: N } : {});
  return new Promise(function (ok, nee) { crypto.scrypt(Buffer.from(ww, 'utf8'), Buffer.from(zout, 'hex'), 32, opt, function (e, k) { if (e) nee(e); else ok(k.toString('hex')); }); });
}
function appNoodWwUit(reg) { const w = reg.nood_ww; return { bestaat: !!(w && w.hash), gemaakt: w && w.gemaakt || null }; }
function appNoodUit(reg, a) {
  const l = appNoodLoopt(reg);
  return l ? { actief: true, dit_apparaat: !!a && l.apparaat.id === a.id, apparaat_naam: l.apparaat.naam, sinds: l.nood.sinds, tot: l.nood.tot, ontkoppeld: l.nood.ontkoppeld === true } : null;
}
function appNoodDichtTot() {
  try { const t = Number(appLeesStreng(APP_STAAT, {}).nood_dicht_tot) || 0; return t > Date.now() ? new Date(t).toISOString() : null; }
  catch (e) { return null; }
}
function appNoodBox(kop, regels) {
  try { if (typeof S.werkerBoxRij === 'function') S.werkerBoxRij(kop, regels); } catch (e) { logError('app-nood', e); }
}
// Seintje naar elk apparaat met een (niet verlopen) abonnement; appPushStuur slaat ingetrokken apparaten zelf over.
async function appNoodSeintjes() {
  try {
    if (!(await S.appRolOk())) return;
    const p = S.appPushLees();
    for (const id of Object.keys(p.apparaten)) if (!p.apparaten[id].verlopen) await S.appPushStuur(id, 'noodstand', null, { soort: 'storing' });   // wv4121
  } catch (e) { logError('app-nood', e); }
}
// POST /app/nood/wachtwoord {wachtwoord, herhaling}: alleen op de goedkeurder, verse vingerafdruk (verbruikt), 10–128 tekens.
async function appNoodWachtwoord(req, res, reg, a, s, d) {
  const f = appGoedkeurderFout(req, a, s, 'het noodwachtwoord instellen');   // zonder noodrecht (review MOET 1)
  if (f) return appWeiger(res, 403, f[0], f[1]);
  const ww = appNoodWwNorm(d.wachtwoord), her = appNoodWwNorm(d.herhaling);
  if (!ww) return appWeiger(res, 400, 'kies een noodwachtwoord van 10 tot 128 tekens', 'nood-ww vorm');
  if (!her || !appGelijk(her, ww)) return appWeiger(res, 400, 'de twee keer intypen verschillen', 'nood-ww herhaling');
  if (!appTijdslot(res, 'nood_ww_tijden', APP_NOOD_WW_PER_DAG)) return;   // synchroon: een 429 verbruikt de vingerafdruk niet
  s.vers_tot = 0;   // verbruikt vóór de await (twee tabbladen = niet twee keer op één vingerafdruk)
  const zout = crypto.randomBytes(16).toString('hex');
  let hash;
  try { hash = await appNoodScrypt(ww, zout); } catch (e) { logError('app-nood', e); return appWeiger(res, 500, 'het noodwachtwoord kon niet worden opgeslagen', 'nood-ww scrypt'); }
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === a.id && y.actief && y.goedkeurder === true; });
  if (!x) return appWeiger(res, 403, 'dit apparaat is (intussen) geen goedkeurder meer', 'geen goedkeurder (intussen)');
  const was = !!(vers.nood_ww && vers.nood_ww.hash);
  vers.nood_ww = { hash: hash, zout: zout, n: APP_NOOD_SCRYPT.N, gemaakt: new Date().toISOString(), apparaat: x.id };
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  res._app.reden = was ? 'noodwachtwoord gewijzigd' : 'noodwachtwoord ingesteld';
  appTelegram('Socev-app: noodwachtwoord ' + (was ? 'gewijzigd' : 'ingesteld') + ' op "' + x.naam + '". Niet jij? /app-noodstop en meld het de machinekamer.');
  appStuur(res, 200, { ok: true, nood_ww: appNoodWwUit(vers) });
}
// POST /app/nood/kwijt {wachtwoord, ontkoppelen: true|false}. In APP_SLOT_VRIJ (werkt juist met een dicht slot).
async function appNoodKwijt(req, res, reg, a, s, d) {
  if (!reg.nood_ww || !reg.nood_ww.hash) return appWeiger(res, 409, 'er is nog geen noodwachtwoord; stel het in op je telefoon (⚙ › Apparaten)', 'nood: geen wachtwoord');
  if (a.goedkeurder === true) return appWeiger(res, 403, 'dit is je telefoon zelf; gebruik "Telefoon is kwijt" op een ander apparaat', 'nood: op de goedkeurder');
  const st = appLeesStreng(APP_STAAT, {});   // kapot = gooien = 500 (dicht)
  const dichtTot = Number(st.nood_dicht_tot) || 0;
  if (dichtTot > Date.now()) {
    res._app.reden = 'nood: dicht';
    return appStuur(res, 429, { ok: false, fout: 'te veel foute pogingen; de noodroute is dicht tot ' + appDagKlok(new Date(dichtTot).toISOString()) + '. Gebruik zo nodig /app-noodstop in Telegram.', dicht_tot: new Date(dichtTot).toISOString() });
  }
  const loopt = appNoodLoopt(reg);
  if (loopt) return appWeiger(res, 409, 'de noodstand loopt al (op "' + loopt.apparaat.naam + '", tot ' + S.appKlok(loopt.nood.tot) + ')', 'nood: loopt al');
  if (typeof d.ontkoppelen !== 'boolean') return appWeiger(res, 400, 'kies of je telefoon ook ontkoppeld wordt', 'nood: keuze');
  if (appStaat.noodBezig) return appWeiger(res, 429, 'er loopt al een poging; probeer het zo opnieuw', 'nood: bezig');
  if (!appVersOk(a, s)) { res._app.reden = 'nood, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig eerst met de vingerafdruk of pincode van dit apparaat', vers_nodig: true }); }
  s.vers_tot = 0;   // één vingerafdruk = één poging; een herhaald verzoek valt hierop af (vóór de await)
  appStaat.noodBezig = true;
  let goed = false;
  try {
    const ww = appNoodWwNorm(d.wachtwoord);
    const h = await appNoodScrypt(ww || '-', reg.nood_ww.zout, reg.nood_ww.n);   // ook bij een ongeldige vorm rekenen (zelfde tijd)
    goed = !!ww && appGelijk(h, reg.nood_ww.hash);
  } catch (e) { appStaat.noodBezig = false; logError('app-nood', e); return appWeiger(res, 500, 'fout op de pod', 'nood: scrypt'); }
  appStaat.noodBezig = false;
  if (!goed) {
    const nu = Date.now();
    let n = APP_NOOD_FOUT_MAX, dicht = true;
    try {
      const st2 = appLeesStreng(APP_STAAT, {});
      const fouten = (Array.isArray(st2.nood_fout) ? st2.nood_fout : []).filter(function (t) { return nu - t < APP_NOOD_DICHT_MS; });
      fouten.push(nu);
      n = fouten.length; dicht = n >= APP_NOOD_FOUT_MAX;
      st2.nood_fout = dicht ? [] : fouten;
      if (dicht) st2.nood_dicht_tot = nu + APP_NOOD_DICHT_MS;
      appSchrijfJson(APP_STAAT, st2);
    } catch (e) { logError('app-nood', e); }   // niet te tellen: de volgende poging leest een kapotte staat en is dicht (500)
    res._app.reden = 'nood: wachtwoord fout (' + n + '/' + APP_NOOD_FOUT_MAX + ')' + (dicht ? ', 24 u dicht' : '');
    appTelegram('Socev-app: foute poging met het noodwachtwoord op "' + a.naam + '" (' + n + ' van ' + APP_NOOD_FOUT_MAX + ' in 24 uur).' +
      (dicht ? ' De noodroute is nu 24 uur dicht.' : '') + ' Niet jij? Trek dat apparaat in of gebruik /app-noodstop, en meld het de machinekamer.');
    if (dicht) appNoodBox('Noodroute 24 uur dicht na ' + APP_NOOD_FOUT_MAX + ' foute pogingen (wv2554)', ['status: open', 'van: pod (app-nood)', 'apparaat laatste poging: "' + a.naam + '" (' + a.id + ')',
      'te doen: nagaan of dit David was (audit.jsonl, route /app/nood/kwijt); zo niet, het apparaat intrekken']);
    return appStuur(res, 403, { ok: false, fout: dicht ? 'noodwachtwoord klopt niet; na ' + APP_NOOD_FOUT_MAX + ' foute pogingen is de noodroute 24 uur dicht' : 'noodwachtwoord klopt niet; nog ' + (APP_NOOD_FOUT_MAX - n) + ' poging(en) in 24 uur',
      pogingen_over: dicht ? 0 : APP_NOOD_FOUT_MAX - n, dicht_tot: dicht ? new Date(nu + APP_NOOD_DICHT_MS).toISOString() : null });
  }
  // goed: het register opnieuw lezen en de controles herhalen (er zat een await tussen)
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === a.id && y.actief; });
  if (!x || x.goedkeurder === true) return appWeiger(res, 403, 'dit apparaat kan (intussen) geen noodstand krijgen', 'nood: apparaat veranderd');
  // review diff ZOU 1: tijdens de scrypt gewijzigd noodwachtwoord = deze poging telt niet (opnieuw proberen met het nieuwe)
  if (!vers.nood_ww || vers.nood_ww.hash !== reg.nood_ww.hash) return appWeiger(res, 409, 'het noodwachtwoord is net gewijzigd; probeer het opnieuw', 'nood: wachtwoord intussen gewijzigd');
  const l2 = appNoodLoopt(vers);
  if (l2) return appWeiger(res, 409, 'de noodstand loopt al (op "' + l2.apparaat.naam + '")', 'nood: loopt al (intussen)');
  const nu = Date.now(), nuIso = new Date(nu).toISOString();
  vers.nood = { apparaat: x.id, sinds: nuIso, tot: new Date(nu + APP_NOOD_MS).toISOString(), ontkoppeld: d.ontkoppelen === true, door_naam: x.naam };
  const weg = [];
  if (d.ontkoppelen === true) vers.apparaten.forEach(function (y) {
    if (!y.actief || y.goedkeurder !== true) return;
    y.actief = false; y.cookie_hash = null; y.goedkeurder = false; y.ingetrokken_op = nuIso; y.ingetrokken_door = 'noodroute (' + x.naam + ')';
    weg.push(y);
  });
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  try { const st3 = appLeesStreng(APP_STAAT, {}); if (st3.nood_fout) { delete st3.nood_fout; appSchrijfJson(APP_STAAT, st3); } } catch (e) { logError('app-nood', e); }
  weg.forEach(function (y) {
    appSessiesWeg(y.id);
    delete appStaat.uitdagingen[y.id];
    S.appConceptWeg(y.id);
    if (appStaat.aanvraag && appStaat.aanvraag.door === y.id) appStaat.aanvraag = null;
  });
  let tel = null;
  if (d.ontkoppelen === true) { try { tel = S.telIntrekken('noodroute'); } catch (e) { tel = { ingetrokken: 0, fout: String(e && e.message || e).slice(0, 80) }; } }
  res._app.reden = 'noodstand aan (' + (d.ontkoppelen ? 'telefoon ontkoppeld: ' + weg.length + (tel ? ', tasker ' + tel.ingetrokken : '') : 'telefoon blijft') + ')' + (tel && tel.fout ? ', tel-fout ' + tel.fout : '');
  const tot = S.appKlok(vers.nood.tot);
  appTelegram('Socev-app: noodstand - "Telefoon is kwijt" op "' + x.naam + '". ' +
    (d.ontkoppelen ? 'Je telefoon' + (weg.length ? ' ("' + weg.map(function (y) { return y.naam; }).join('", "') + '")' : '') + ' is ontkoppeld.' : 'Je telefoon blijft gekoppeld; meldt hij zich met je vingerafdruk, dan stopt de noodstand.') +
    ' Tot ' + tot + ' mag "' + x.naam + '" nieuwe apparaten goedkeuren en neemt het invoer aan zonder telefoon. Niet jij? /app-noodstop en meld het de machinekamer.');
  appNoodBox('Noodstand: "Telefoon is kwijt" op "' + x.naam + '" (wv2554)', ['status: open', 'van: pod (app-nood), ' + nuIso,
    'keuze: ' + (d.ontkoppelen ? 'telefoon ontkoppeld (' + weg.length + ' apparaat, Tasker ' + (tel ? tel.ingetrokken : 0) + ')' + (tel && tel.fout ? ', Tasker-fout: ' + tel.fout : '') : 'telefoon blijft gekoppeld'),
    'loopt tot ' + vers.nood.tot + '; daarna, of bij een nieuwe telefoon, vanzelf voorbij', 'te doen: niets, tenzij David dit niet was (dan /app-noodstop)']);
  appNoodSeintjes();
  appStuur(res, 200, { ok: true, nood: appNoodUit(vers, x), ontkoppeld: weg.map(function (y) { return y.naam; }), tel_ingetrokken: tel ? tel.ingetrokken : 0, tel_fout: tel && tel.fout || null });
}
// POST /app/nood/einde: het noodapparaat of de goedkeurder beëindigt de noodstand. Geen vingerafdruk: maakt alleen dichter.
function appNoodEinde(req, res, reg, a) {
  const l = appNoodLoopt(reg);
  if (!l) return appStuur(res, 200, { ok: true, al: true });
  if (l.apparaat.id !== a.id && a.goedkeurder !== true) return appWeiger(res, 403, 'alleen het apparaat met de noodstand of je telefoon kan hem beëindigen', 'nood-einde: ander apparaat');
  const vers = appRegister();
  if (!vers.nood) return appStuur(res, 200, { ok: true, al: true });
  vers.nood = null;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  res._app.reden = 'noodstand beëindigd';
  appTelegram('Socev-app: noodstand op "' + l.apparaat.naam + '" beëindigd (vanaf "' + a.naam + '").');
  appStuur(res, 200, { ok: true });
}

function appIntrekken(req, res, reg, a, s, d) {
  if (Date.now() > s.vers_tot) return appWeiger(res, 403, 'bevestig eerst opnieuw met je vingerafdruk', 'niet vers');
  if (!appVastVersEis(res, a, s, 'intrekken')) return;   // wv2547: op een vaste plek de passkey van DIT apparaat
  const id = String(d.id || '');
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === id; });
  if (!x) return appWeiger(res, 404, 'onbekend apparaat', 'onbekend id');
  if (!x.actief) return appStuur(res, 200, { ok: true, al: true });
  x.actief = false; x.cookie_hash = null; x.ingetrokken_op = new Date().toISOString();
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  appSessiesWeg(id);
  delete appStaat.uitdagingen[id];
  S.appConceptWeg(id);   // wv159
  // een goedkeuring van dit apparaat die nog niet tot een koppeling leidde, vervalt mee
  if (appStaat.aanvraag && appStaat.aanvraag.door === id) appStaat.aanvraag = null;
  res._app.reden = 'ingetrokken ' + id;
  appTelegram('Socev-app: apparaat "' + x.naam + '" ingetrokken (vanaf "' + a.naam + '").');
  appStuur(res, 200, { ok: true }, id === a.id ? { sessie: null, apparaat: null } : null);
}
  return { appIntrekken, appNoodDichtTot, appNoodEinde, appNoodKwijt, appNoodUit, appNoodWachtwoord, appNoodWwUit };
};
