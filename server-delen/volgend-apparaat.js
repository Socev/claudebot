'use strict';
// server-delen/volgend-apparaat.js — uit server.js geknipt (regels 6852–7257 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_AANVRAAG_MAX_MS, APP_AANVRAAG_MS, APP_AANVRAAG_PER_DAG, APP_APPARAAT_COOKIE_S, APP_CODE_POGINGEN, APP_HEROPEND, APP_HERSTEL_PER_DAG, APP_HERSTEL_VERVALT, APP_HERSTEL_WACHT_MS, APP_PLEKKEN, APP_REGISTER, APP_TRANSPORTS, APP_UITDAGING_MS, appApparaat, appAudit, appBeschrijf, appBindingModus, appBindingOk, appBindingTel, appConfig, appGelijk, appHerstelKoppel, appHerstelMaak, appHerstelToon, appHerstelVervaltGezien, appHerstelVervaltOpen, appHerstelVervaltWeg, appKoppelCheck, appKopieSleutel, appKoppelOpen, appNaam, appNieuweSessie, appRegister, appSchrijfJson, appSha, appSleutelLees, appSleutelUitdaging, appStaat, appStuur, appSysteem, appTelefoon, appTelegram, appTijdslot, appWebauthn, appWeiger, crypto, fs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appNoodDichtTot, appNoodUit, appNoodWwUit, appPlekKeus, appPlekTekst, appSlot
// ── fase 2: volgend apparaat via een aanvraag, goedgekeurd op een meereizend apparaat (Fable-review 7-10 #3) ──
// Precies één open aanvraag tegelijk, met een eigen willekeurig id; de goedkeuring noemt dat id, dus raakt alleen de
// aanvraag die de telefoon toonde. Elke aanvraag geeft een Telegram-melding.
// Goedkeuren (David 7-10: "alleen op mijn Google Pixel, niet op de laptop") eist alle vier:
//   1. het apparaat (apparaatcookie) heeft in HET REGISTER goedkeurder:true - alleen het via de Telegram-code gekoppelde
//      apparaat; 'reist' (meereizend, sessieduur) geeft geen goedkeurrecht meer;
//   2. een vingerafdruk van hooguit 2 min (vers_tot);
//   3. die sessie is geopend met de passkey van DIT apparaat (credential-id in de sessie = die in het register);
//   4. rem, geen bewijs: het systeem uit de user-agent is gelijk aan dat bij het koppelen (Pixel = Android).
// Waarom dat ook een gesynchroniseerde passkey afdekt (Davids passkeys staan in 1Password, ook op de laptop): de passkey
// alleen is niet genoeg, de sessie hoort bij het apparaatcookie (__Host-, HttpOnly, SameSite=Strict, in de Chrome op de
// Pixel; cookies synchroniseren niet mee). De laptop kan met de Pixel-passkey dus alleen een sessie openen als hij ook
// dat cookie heeft. Niet afgedekt: wie de Pixel-browser zelf in handen heeft (toestel ontgrendeld of malware) of het
// cookie daaruit steelt; de user-agent-rem houdt dan alleen een onoplettende poging tegen.
function appGoedkeurder(reg) {
  return reg.apparaten.find(function (a) { return a.actief && a.goedkeurder === true; }) || null;
}
// wv2554: de lopende noodstand ({nood, apparaat}) of null. Alleen zolang hij niet verlopen is en het noodapparaat actief is.
function appNoodLoopt(reg) {
  const n = reg && reg.nood;
  if (!n || typeof n !== 'object' || !n.apparaat || !(Date.parse(n.tot) > Date.now())) return null;
  const x = (reg.apparaten || []).find(function (y) { return y.id === n.apparaat && y.actief; });
  return x ? { nood: n, apparaat: x } : null;
}
function appNoodApparaat(reg, a) { const l = appNoodLoopt(reg); return !!(l && a && l.apparaat.id === a.id); }
// Wie in de aanvraagmelding als goedkeurder genoemd wordt: de goedkeurder en/of het noodapparaat (review MOET 3).
function appGoedkeurNamen(reg) {
  const g = appGoedkeurder(reg), l = appNoodLoopt(reg);
  return [g ? '"' + g.naam + '"' : null, l ? '"' + l.apparaat.naam + '" (noodstand)' : null].filter(Boolean).join(' of ');
}
function appAanvraagMogelijk(reg) {
  return !!reg.ooit_gekoppeld && (!!appGoedkeurder(reg) || !!appNoodLoopt(reg));
}
function appSysteemVan(beschrijving) { const m = / op (.+)$/.exec(String(beschrijving || '')); return m ? m[1] : ''; }
function appAanvraagGeldig() {
  const k = appStaat.aanvraag;
  if (k && Date.now() > k.tot) { appStaat.aanvraag = null; return null; }
  return k;
}
function appAanvraagVan(req) { const k = appAanvraagGeldig(); return k && appBindingOk(req, k) ? k : null; }
function appAanvraagUit(k) {
  return { id: k.id, controle: k.controle, naam: k.naam, systeem: k.systeem, status: k.status,
    sinds: new Date(k.sinds).toISOString(), tot: new Date(k.tot).toISOString(), soort: k.soort || null, vaste_plek: k.vaste_plek || null, nieuwe_telefoon: k.nieuwe_telefoon === true };
}

async function appKoppelAanvraag(req, res, reg, d) {
  if (!reg.ooit_gekoppeld) return appWeiger(res, 403, 'koppel je eerste apparaat met de code uit Telegram', 'nog geen eerste apparaat');
  if (!appAanvraagMogelijk(reg)) return appWeiger(res, 403, 'er is geen apparaat dat mag goedkeuren; vraag de machinekamer de coderoute te heropenen', 'geen goedkeurder');
  const k = appAanvraagGeldig();
  if (k && k.status !== 'afgewezen') {
    if (appBindingOk(req, k)) return appStuur(res, 200, { ok: true, aanvraag: appAanvraagUit(k) });
    return appWeiger(res, 409, 'er loopt al een aanvraag van een ander apparaat; wacht ' + Math.ceil((k.tot - Date.now()) / 60000) + ' min of wijs hem af op je telefoon. Toont dit scherm geen controlecode, keur die aanvraag dan NIET goed', 'aanvraag loopt');
  }
  if (!appTijdslot(res, 'aanvraag_tijden', APP_AANVRAAG_PER_DAG)) return;
  const nu = Date.now();
  const binding = crypto.randomBytes(32).toString('hex');
  const id = crypto.randomBytes(8).toString('hex');
  const n = { id: id, controle: id.slice(0, 6).toUpperCase(), binding: appSha(binding), naam: appNaam(d, req), systeem: appBeschrijf(req),
    sinds: nu, tot: nu + APP_AANVRAAG_MS, status: 'open', door: null, pogingen: 0 };
  appStaat.aanvraag = n;
  const ok = await appTelegram('Socev-app: nieuw apparaat wil koppelen - "' + n.naam + '" (' + n.systeem + '), controlecode ' + n.controle +
    '. Goedkeuren kan alleen in de app op ' + appGoedkeurNamen(reg) + ' (tab Apparaten), 10 min geldig. Niet jij? Niet goedkeuren en meld het de machinekamer.');
  if (!ok) { appStaat.aanvraag = null; return appWeiger(res, 502, 'de melding kon niet via Telegram worden verstuurd; probeer het over een minuut opnieuw', 'telegram'); }
  res._app.reden = 'aanvraag ' + n.controle + ' (' + n.systeem + ')';
  appStuur(res, 200, { ok: true, aanvraag: appAanvraagUit(n) }, { koppel: { w: binding, s: APP_AANVRAAG_MAX_MS / 1000 } });
}

function appKoppelStand(req, res) {
  const k = appAanvraagVan(req);
  appStuur(res, 200, { ok: true, aanvraag: k ? appAanvraagUit(k) : null });
}

// Voor het goedkeurende apparaat: de open aanvraag (alleen ter herkenning; de beslissing hangt aan het id).
function appAanvraagLijst(req, res) {
  const k = appAanvraagGeldig();
  const open = !!(k && k.status === 'open');
  // De app vraagt dit elke minuut (stip op het tandwiel, wv92): zonder open aanvraag geen auditregel (Fable-review wv92 #2).
  if (!open) res._app.stil = true;
  appStuur(res, 200, { ok: true, aanvraag: open ? appAanvraagUit(k) : null });
}

// De vier eisen voor goedkeuren én voor apparaatbeheer vanaf de telefoon (soort/vaste plek wijzigen, openzetten): goedkeurder in
// het register, vingerafdruk hooguit 2 min oud, sessie geopend met de passkey van DIT apparaat (1Password-sync, § 4.4a), en
// het systeem uit de user-agent gelijk aan dat bij het koppelen (rem, geen bewijs). Geeft [fout, reden] of null.
function appGoedkeurderFout(req, a, s, wat, noodReg) {
  // a komt uit het register (apparaatcookie), s is aan a gebonden (appSessie). wv2554: noodReg alleen meegeven waar het noodapparaat
  // de rol mag overnemen (goedkeuren); herstelcode, soort/plek, openzetten en het noodwachtwoord geven hem niet mee (review MOET 1).
  if (a.goedkeurder !== true && !(noodReg && appNoodApparaat(noodReg, a))) return [wat + ' kan alleen op het apparaat dat met de Telegram-code is gekoppeld (je Pixel)', 'geen goedkeurder'];
  if (Date.now() > s.vers_tot) return ['bevestig eerst opnieuw met je vingerafdruk', 'niet vers'];
  if (!a.credential || !s.credential || !appGelijk(s.credential, a.credential.id)) return ['bevestig eerst opnieuw met je vingerafdruk', 'sessie niet met de passkey van dit apparaat'];
  const sysNu = appSysteem(req), sysReg = appSysteemVan(a.systeem);
  if (!sysReg || sysNu !== sysReg) return [wat + ' kan alleen op je Pixel (' + (sysReg || 'onbekend') + '); staat Chrome op "desktopsite", zet dat dan uit', 'systeem ' + sysNu + ' != ' + sysReg];
  return null;
}
// Verse vingerafdruk (≤ 2 min) met de passkey van dít apparaat (wv135: ook voor een gevoelige Ja).
function appVersOk(a, s) { return Date.now() <= s.vers_tot && !!a.credential && !!s.credential && appGelijk(s.credential, a.credential.id); }
// wv135: dezelfde vier eisen voor een nieuwe herstelcode. false = geweigerd, antwoord gestuurd.
function appGoedkeurderEis(req, res, a, s, wat) {
  const f = appGoedkeurderFout(req, a, s, wat);
  if (f) { appWeiger(res, 403, f[0], f[1]); return false; }
  return true;
}
function appKoppelGoedkeur(req, res, reg, a, s, d, afwijzen) {
  const id = String(d.aanvraag_id || '');
  const k = appAanvraagGeldig();
  let keus = null;
  if (!afwijzen) {
    const f = appGoedkeurderFout(req, a, s, 'goedkeuren', reg);
    if (f) return appWeiger(res, 403, f[0], f[1]);
    // fase 4 (wv134): meereizend of vaste plek kies je bij de goedkeuring, op de telefoon
    keus = S.appPlekKeus(d);
    if (keus.fout) return appWeiger(res, 400, keus.fout, 'plek-keus');
    // wv2554: "dit is mijn nieuwe telefoon" alleen vanaf het noodapparaat en niet als vaste plek; wordt na registratie de goedkeurder
    if (d.nieuwe_telefoon !== undefined && typeof d.nieuwe_telefoon !== 'boolean') return appWeiger(res, 400, 'ongeldige keuze', 'nieuwe_telefoon');
    if (d.nieuwe_telefoon === true && !appNoodApparaat(reg, a)) return appWeiger(res, 403, 'een nieuwe telefoon aanwijzen kan alleen vanaf het apparaat met de noodstand', 'nieuwe telefoon: geen noodapparaat');
    if (d.nieuwe_telefoon === true && keus.soort === 'vast') return appWeiger(res, 400, 'een telefoon reist mee; kies geen vaste plek', 'nieuwe telefoon vast');
  }
  if (!k || k.status !== 'open' || !/^[a-f0-9]{16}$/.test(id) || !appGelijk(id, k.id))
    return appWeiger(res, 409, 'deze aanvraag bestaat niet (meer); ververs de lijst', 'aanvraag-id klopt niet');
  if (afwijzen) {
    k.status = 'afgewezen';
    res._app.reden = 'afgewezen ' + k.controle;
    return appStuur(res, 200, { ok: true, aanvraag: appAanvraagUit(k) });
  }
  k.status = 'goedgekeurd'; k.door = a.id; k.soort = keus.soort; k.vaste_plek = keus.vaste_plek; k.nieuwe_telefoon = d.nieuwe_telefoon === true;
  k.tot = Math.min(k.sinds + APP_AANVRAAG_MAX_MS, Math.max(k.tot, Date.now() + 5 * 60 * 1000));   // tijd voor de passkey, binnen het cookie
  res._app.reden = 'goedgekeurd ' + k.controle + ' (' + k.systeem + ', ' + S.appPlekTekst(k) + ')';
  appStuur(res, 200, { ok: true, aanvraag: appAanvraagUit(k) });
}

// Welke koppeling hoort bij deze browser: een aanvraag (fase 2) of de code (eerste apparaat).
function appKoppelBron(req, res, reg, d, metCodeVraag) {
  const aanv = appAanvraagVan(req);
  if (aanv) {
    if (aanv.status !== 'goedgekeurd') { appWeiger(res, 403, 'wacht op goedkeuring op je telefoon', 'niet goedgekeurd'); return null; }
    return { k: aanv, soort: 'aanvraag' };
  }
  if (!appKoppelOpen(reg)) { appWeiger(res, 403, 'koppelen dicht', 'route dicht'); return null; }
  const k = appKoppelCheck(req, res, metCodeVraag ? !(appStaat.koppel && appStaat.koppel.geverifieerd) : false, d);
  return k ? { k: k, soort: 'code' } : null;
}

async function appKoppelOpties(req, res, reg, d) {
  const wa = appWebauthn();
  if (!wa) return appWeiger(res, 503, 'passkey-bibliotheek ontbreekt op de pod', 'webauthn ' + appStaat.webauthnFout);
  const sl = appSleutelUitVerzoek(res, d, null);   // wv316: zoals ontgrendelen; vóór de code (een 400 verbruikt niets)
  if (sl === false) return;
  const bron = appKoppelBron(req, res, reg, d, true);
  if (!bron) return;
  const k = bron.k;
  if (bron.soort === 'code') {
    k.geverifieerd = true;   // de code zelf is hierna verbruikt; opnieuw opties halen kan binnen de 10 minuten
    if (!(await appHerstelKoppel(req, res, reg, k, d))) return;   // wv135: op een telefoon de herstelcode erbij
  }
  const cfg = appConfig();
  const opties = await wa.generateRegistrationOptions({
    rpName: 'Socev', rpID: cfg.rpId, userName: 'david', userDisplayName: 'David', challenge: appSleutelUitdaging(sl),
    // Eigen user-handle per apparaat en geen excludeCredentials: het apparaatcookie scheidt de apparaten; met één vaste
    // handle zou een gesynchroniseerde passkey (Google Wachtwoordbeheer) die van een ander apparaat overschrijven (review wv55 #6).
    userID: crypto.randomBytes(16), attestationType: 'none', timeout: 120000,
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
  });
  k.uitdaging = opties.challenge;
  k.uitdaging_tot = Date.now() + APP_UITDAGING_MS;
  k.uitdaging_sleutel = sl;
  appStuur(res, 200, { ok: true, opties: opties, apparaatsleutel: !!sl });
}

// Alleen bekende transports opslaan (die gaan later terug naar de browser); 'internal' altijd erbij (Fable-review 7-10 #9).
function appTransports(t) {
  const l = (Array.isArray(t) ? t : []).filter(function (x, i, z) { return APP_TRANSPORTS.indexOf(x) >= 0 && z.indexOf(x) === i; });
  if (l.indexOf('internal') < 0) l.push('internal');
  return l;
}

async function appKoppelRegistreer(req, res, reg, d) {
  const wa = appWebauthn();
  if (!wa) return appWeiger(res, 503, 'passkey-bibliotheek ontbreekt op de pod', 'webauthn');
  const bron = appKoppelBron(req, res, reg, d, false);
  if (!bron) return;
  const k = bron.k;
  const antw = d.antwoord;
  const fout = function (reden) {
    k.pogingen++;
    if (k.pogingen >= APP_CODE_POGINGEN) { if (bron.soort === 'code') appStaat.koppel = null; else appStaat.aanvraag = null; }
    appWeiger(res, 403, 'registratie geweigerd: ' + reden, reden);
  };
  const uitdaging = k.uitdaging, geldigTot = k.uitdaging_tot, sleutel = k.uitdaging_sleutel || null;
  k.uitdaging = null; k.uitdaging_sleutel = null;   // één keer bruikbaar, ook als het antwoord hieronder wordt geweigerd
  if (!uitdaging || Date.now() > geldigTot) return fout('uitdaging verlopen');
  if (!antw || typeof antw !== 'object') return fout('geen antwoord');
  // Alleen een passkey OP dit apparaat: een telefoon-via-QR of beveiligingssleutel meldt 'cross-platform'. NIET op
  // transports 'hybrid' weigeren: passkeys van Google Wachtwoordbeheer melden ["hybrid","internal"] met 'platform'
  // (review wv55 #1). Let op: bij attestation 'none' is dit een bewering van de browser, geen bewijs (bouwplan § 7).
  if (antw.authenticatorAttachment !== 'platform') return fout('alleen een passkey op dit apparaat zelf');
  const cfg = appConfig();
  let v;
  try {
    v = await wa.verifyRegistrationResponse({ response: antw, expectedChallenge: uitdaging, expectedOrigin: cfg.herkomst,
      expectedRPID: cfg.rpId, requireUserVerification: true });
  } catch (e) { return fout('controle: ' + String(e && e.message || e).slice(0, 80)); }
  if (!v || !v.verified || !v.registrationInfo || !v.registrationInfo.userVerified) return fout('niet geverifieerd');
  const cred = v.registrationInfo.credential;
  // wv135: kan dit de goedkeurder worden, dan nu al de nieuwe herstelcode maken (scrypt is asynchroon; na het herlezen van
  // het register hieronder komt geen await meer, zodat code en goedkeurder in één schrijfactie landen).
  const telefoon = appTelefoon(req);
  // wv2554: goedgekeurd als "nieuwe telefoon" door het noodapparaat: wordt de goedkeurder (met een nieuwe herstelcode, zoals de coderoute)
  const nieuwTel = bron.soort === 'aanvraag' && k.nieuwe_telefoon === true;
  if (nieuwTel && !telefoon) return appWeiger(res, 403, 'dit apparaat is geen telefoon; vraag opnieuw aan en laat het goedkeuren zonder "nieuwe telefoon"', 'nieuwe telefoon: geen telefoon');
  const nieuw = (bron.soort === 'code' && telefoon) || nieuwTel ? await appHerstelMaak(null) : null;
  const vers = appRegister();   // opnieuw lezen vlak voor het schrijven
  let door = null;
  if (bron.soort === 'code') {
    if (!appKoppelOpen(vers)) return appWeiger(res, 403, 'koppelen dicht', 'route dicht (intussen)');
    if (appStaat.koppel !== k) return appWeiger(res, 403, 'geen geldige code; vraag een nieuwe aan', 'koppeling vervallen (intussen)');
  } else {
    // de aanvraag moet nog dezelfde zijn, en wie hem goedkeurde nog de actieve goedkeurder
    // wv2554 (review MOET 4): of het noodapparaat van de lopende noodstand; een nieuwe telefoon alleen zolang die noodstand loopt
    door = vers.apparaten.find(function (x) { return x.id === k.door && x.actief && (x.goedkeurder === true || appNoodApparaat(vers, x)); });
    if (door && nieuwTel && !appNoodApparaat(vers, door)) door = null;
    if (appStaat.aanvraag !== k || k.status !== 'goedgekeurd' || !door) return appWeiger(res, 403, 'de goedkeuring geldt niet meer; vraag opnieuw aan', 'goedkeuring vervallen');
  }
  if (vers.apparaten.some(function (a) { return a.credential && a.credential.id === cred.id; })) return fout('deze passkey is al gekoppeld');
  const id = crypto.randomBytes(8).toString('hex');
  const geheim = crypto.randomBytes(32).toString('hex');
  const naam = bron.soort === 'aanvraag' ? k.naam : appNaam(d, req);
  const nu = new Date().toISOString();
  // Alleen de coderoute maakt een goedkeurder, alleen op een telefoon, en - als er een herstelcode is - alleen met die code
  // (of in het venster van herstel-vervalt). Zonder: wel gekoppeld, geen goedkeurder (zoals de laptop).
  let goedkeurder = (bron.soort === 'code' && telefoon) || nieuwTel, herstelVia = null;
  if (goedkeurder && bron.soort === 'code' && vers.herstel && vers.herstel.hash) {
    if (appHerstelVervaltOpen()) herstelVia = 'vervallen';
    else if (k.herstel_ok && k.herstel_ok === vers.herstel.gemaakt) herstelVia = 'herstelcode';
    else goedkeurder = false;
  }
  const vast = bron.soort === 'aanvraag' && k.soort === 'vast' && !!APP_PLEKKEN[k.vaste_plek];   // fase 4: gekozen bij de goedkeuring
  const apparaat = { id: id, naam: naam, soort: vast ? 'vast' : 'reist', vaste_plek: vast ? k.vaste_plek : null, systeem: appBeschrijf(req), aangemaakt: nu, laatst_gezien: nu, actief: true,
    cookie_hash: appSha(geheim), credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey).toString('base64url'), counter: cred.counter || 0,
      transports: appTransports(cred.transports) },
    passkey: { soort: v.registrationInfo.credentialDeviceType, backup: !!v.registrationInfo.credentialBackedUp, aaguid: v.registrationInfo.aaguid },
    gekoppeld_via: bron.soort === 'code' ? 'telegram-code' : nieuwTel ? 'goedkeuring (noodstand)' : 'goedkeuring', goedgekeurd_door: door ? door.id : undefined,
    // Precies één goedkeurder: de vorige verliest het recht (wisselen = machinekamer). Rem (Fable-review wv89): alleen een
    // telefoon (Android/iOS volgens de user-agent; te vervalsen, daarom sinds wv135 ook de herstelcode).
    goedkeurder: goedkeurder };
  if (apparaat.goedkeurder) {
    vers.apparaten.forEach(function (x) { if (x.goedkeurder) x.goedkeurder = false; });
    nieuw.rij.apparaat = id;
    if (herstelVia === 'herstelcode' && k.herstel_code) nieuw.rij.vorige = k.herstel_code;   // de papieren code die David net gebruikte
    vers.herstel = nieuw.rij;   // de oude code is hiermee verbruikt; de nieuwe ziet David één keer in dit antwoord
    if (vers.nood) vers.nood = null;   // wv2554: een nieuwe goedkeurder beëindigt de noodstand
  }
  vers.apparaten.push(apparaat);
  vers.ooit_gekoppeld = true;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  if (bron.soort === 'code') { try { fs.unlinkSync(APP_HEROPEND); } catch (e) {} appStaat.koppel = null; }
  else appStaat.aanvraag = null;
  if (apparaat.goedkeurder) appHerstelVervaltWeg();   // een eventueel venster zonder herstelcode is hiermee gebruikt of overbodig
  res._app.apparaat = id; res._app.reden = 'gekoppeld (' + apparaat.systeem + ', ' + apparaat.gekoppeld_via + (herstelVia ? ', ' + herstelVia : '') + ')';
  const blijft = appGoedkeurder(vers) ? ' (dat blijft "' + appGoedkeurder(vers).naam + '").' : '; koppel je telefoon via de machinekamer.';
  appTelegram(bron.soort === 'code'
    ? 'Socev-app: apparaat gekoppeld - "' + naam + '" (' + apparaat.systeem + '). ' + (apparaat.goedkeurder ? 'Alleen dit apparaat mag voortaan nieuwe apparaten goedkeuren' +
      (herstelVia === 'herstelcode' ? ' (met je herstelcode; die is nu verbruikt)' : herstelVia === 'vervallen' ? ' (zonder herstelcode, na de wachttijd)' : '') + '. De app toont daar één keer een nieuwe herstelcode.'
      : telefoon ? 'Zonder je herstelcode, dus geen goedkeurder' + blijft : 'Geen telefoon, dus geen goedkeurder' + blijft) +
      ' De koppelroute met code is nu dicht. Niet jij? /app-noodstop en meld het de machinekamer.'
    : 'Socev-app: apparaat gekoppeld - "' + naam + '" (' + apparaat.systeem + ', ' + S.appPlekTekst(apparaat) + '), goedgekeurd vanaf "' + door.naam + '".' +
      (nieuwTel ? ' Dit is nu je telefoon: alleen dit apparaat keurt voortaan nieuwe apparaten goed en de noodstand is voorbij. De app toont daar één keer een nieuwe herstelcode.' : '') +
      ' Niet jij? Trek het in (tab Apparaten) en meld het de machinekamer.');
  appStuur(res, 200, { ok: true, apparaat: { id: id, naam: naam, soort: apparaat.soort, vaste_plek: apparaat.vaste_plek, goedkeurder: apparaat.goedkeurder },
    herstelcode: apparaat.goedkeurder ? appHerstelToon(nieuw.code) : undefined, herstel_gemaakt: apparaat.goedkeurder ? nieuw.rij.gemaakt : undefined },
    { koppel: null, apparaat: { w: id + '.' + geheim, s: APP_APPARAAT_COOKIE_S }, sessie: appNieuweSessie(apparaat, cred.id, sleutel) });
}

async function appPasskeyOpties(req, res, reg, d) {
  const a = appApparaat(req, reg);
  if (!a) return appWeiger(res, 401, 'onbekend apparaat', 'geen apparaatcookie');
  const wa = appWebauthn();
  if (!wa) return appWeiger(res, 503, 'passkey-bibliotheek ontbreekt op de pod', 'webauthn');
  res._app.apparaat = a.id;
  // wv316: de apparaatsleutel van de browser; de uitdaging bevat zijn thumbprint, de sessie krijgt hem na de vingerafdruk
  const sl = appSleutelUitVerzoek(res, d, a.id);
  if (sl === false) return;
  const vinger = d.pc_plan === undefined ? null : String(d.pc_plan);   // wv5435: Ja op een plan voor de werk-pc
  if (vinger !== null && (!/^[0-9a-f]{64}$/.test(vinger) || !sl)) return appWeiger(res, 400, 'dit plan kan ik niet laten bevestigen; herlaad de app', 'pc-plan opties');
  const cfg = appConfig();
  const opties = await wa.generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', timeout: 60000,
    challenge: appSleutelUitdaging(sl, vinger), allowCredentials: [{ id: a.credential.id, transports: appTransports(a.credential.transports) }] });
  appStaat.uitdagingen[a.id] = { c: opties.challenge, tot: Date.now() + APP_UITDAGING_MS, sleutel: sl, vinger: vinger };
  const sr = appStartReden(d.start_reden);
  if (sr) res._app.reden = sr;
  appStuur(res, 200, { ok: true, opties: opties, apparaatsleutel: !!sl });
}
// wv657 (spreekkamer-pc 19-10: 13 van de 15 keer openen waren koude starts; waarom de pagina opnieuw laadt zag de pod niet):
// de app stuurt bij de eerste vingerafdruk na het laden mee hoe de pagina begon. Alleen bekende waarden, als korte auditreden;
// geen inhoud, geen identifiers. Onbekend = '?'. Geen of geen object = geen reden (oude app, of geen start).
function appStartReden(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const kies = function (v, ok) { return ok.indexOf(v) >= 0 ? v : '?'; };
  const w = Number.isInteger(x.weg_min) && x.weg_min >= 0 ? Math.min(x.weg_min, 10080) : null;
  return 'start nav=' + kies(x.nav, ['navigate', 'reload', 'back_forward', 'prerender']) +
    ' weggegooid=' + (x.wasDiscarded === true ? 'ja' : x.wasDiscarded === false ? 'nee' : '?') +
    ' pcslot=' + kies(x.pcslot, ['granted', 'prompt', 'denied', 'kan-niet']) +
    ' tab=' + kies(x.tab, ['zelfde', 'nieuw']) +
    ' weg_min=' + (w === null ? '-' : String(w)) +
    // wv5100: hoe lang tot er iets stond, en of dat het bewaarde schermbeeld was (alleen als de app het meegeeft)
    (Number.isInteger(x.ms) && x.ms >= 0 ? ' ms=' + Math.min(x.ms, 600000) : '') +
    (typeof x.kopie === 'boolean' ? ' beeld=' + (x.kopie ? 'ja' : 'nee') : '') +
    ' eigen=' + (x.eigen === undefined || x.eigen === null ? '-' : kies(x.eigen, ['versie', 'nacht', 'moet', 'stuk', 'opnieuw', 'access']));
}
// App: POST /app/start {start_reden} (wv5100, David 25-12: "Voorkom refreshes"). Eén auditregel per paginalading waar de sessie nog liep; met een
// vingerafdruk staat dezelfde regel al bij passkey/opties. Tellen: grep 'start nav=' in audit.jsonl. Geen invoer van David (verlengt niets).
function appStart(req, res, d) {
  const sr = appStartReden(d.start_reden);
  if (!sr) return appWeiger(res, 400, 'ongeldig verzoek', 'start');
  res._app.reden = sr;
  appStuur(res, 200, { ok: true });
}
// wv316: d.apparaatsleutel lezen. null = geen sleutel (mag in 'meten'), false = al geweigerd (400). Telt per apparaat mee.
function appSleutelUitVerzoek(res, d, apparaatId) {
  if (d.apparaatsleutel === undefined || d.apparaatsleutel === null) {
    appBindingTel(apparaatId, 'opties_zonder_sleutel');
    res._app.binding = 'opties zonder sleutel';
    if (appBindingModus().modus === 'afdwingen') {
      appWeiger(res, 400, 'deze browser stuurde geen apparaatsleutel mee: open de app in Chrome of Edge, of de app is ouder dan de pod (herlaad hem). Blijft het, meld het de machinekamer.', 'geen apparaatsleutel (afdwingen)');
      return false;
    }
    return null;
  }
  const sl = appSleutelLees(d.apparaatsleutel);
  if (!sl) { appWeiger(res, 400, 'ongeldige apparaatsleutel; herlaad de app', 'apparaatsleutel ongeldig'); return false; }
  appBindingTel(apparaatId, 'opties_met_sleutel');
  return sl;
}

async function appPasskeyBevestig(req, res, reg, d) {
  const a = appApparaat(req, reg);
  if (!a) return appWeiger(res, 401, 'onbekend apparaat', 'geen apparaatcookie');
  res._app.apparaat = a.id;
  const wa = appWebauthn();
  if (!wa) return appWeiger(res, 503, 'passkey-bibliotheek ontbreekt op de pod', 'webauthn');
  const u = appStaat.uitdagingen[a.id];
  delete appStaat.uitdagingen[a.id];   // één poging per uitdaging
  if (!u || Date.now() > u.tot) return appWeiger(res, 401, 'uitdaging verlopen; probeer opnieuw', 'uitdaging');
  const antw = d.antwoord;
  if (!antw || typeof antw !== 'object' || antw.id !== a.credential.id) return appWeiger(res, 401, 'passkey hoort niet bij dit apparaat', 'andere passkey');
  const cfg = appConfig();
  let v;
  try {
    v = await wa.verifyAuthenticationResponse({ response: antw, expectedChallenge: u.c, expectedOrigin: cfg.herkomst, expectedRPID: cfg.rpId,
      requireUserVerification: true,
      credential: { id: a.credential.id, publicKey: Buffer.from(a.credential.publicKey, 'base64url'), counter: a.credential.counter || 0, transports: appTransports(a.credential.transports) } });
  } catch (e) { return appWeiger(res, 401, 'bevestiging geweigerd', 'controle: ' + String(e && e.message || e).slice(0, 80)); }
  if (!v || !v.verified || !v.authenticationInfo.userVerified) return appWeiger(res, 401, 'bevestiging geweigerd', 'niet geverifieerd');
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === a.id; });
  if (!x || !x.actief) return appWeiger(res, 401, 'onbekend apparaat', 'intussen ingetrokken');
  x.credential.counter = v.authenticationInfo.newCounter || 0;
  x.laatst_gezien = new Date().toISOString();
  // wv2554: de telefoon (goedkeurder) meldt zich weer met zijn vingerafdruk en werd niet ontkoppeld: de noodstand is voorbij
  const noodTerug = x.goedkeurder === true && appNoodLoopt(vers) && vers.nood.ontkoppeld !== true ? vers.nood : null;
  if (noodTerug) vers.nood = null;
  let geschreven = true;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { geschreven = false; logError('app-register', e); }
  if (noodTerug && geschreven) {   // review diff MOET 2: alleen melden als het einde echt op schijf staat
    appAudit({ route: 'nood', m: 'POST', status: 200, apparaat: x.id, reden: 'noodstand voorbij: telefoon terug' });
    appTelegram('Socev-app: je telefoon "' + x.naam + '" meldde zich weer met je vingerafdruk; de noodstand op "' + noodTerug.door_naam + '" is voorbij.');
  }
  res._app.reden = 'bevestigd' + (u.sleutel ? ' (apparaatsleutel)' : ' (zonder apparaatsleutel)');
  const sessie = appNieuweSessie(x, antw.id, u.sleutel || null);   // wv316: alleen de sleutel uit de eigen uitdaging, nooit uit deze body
  if (u.vinger && antw.response) {   // wv5435: de handtekening zelf, alleen in het geheugen en alleen voor de Ja die nu volgt (voor-jou-knop.js)
    Object.defineProperty(appStaat.sessies[appSha(sessie.w)], 'pc_plan', { enumerable: false, configurable: true, value: { vinger: u.vinger,
      antwoord: { id: antw.id, clientDataJSON: antw.response.clientDataJSON, authenticatorData: antw.response.authenticatorData, signature: antw.response.signature } } });
  }
  // wv205: tot wanneer deze vingerafdruk geldt; de app vraagt hem op een meereizend apparaat pas daarna opnieuw (de pod blijft rechter)
  appStuur(res, 200, { ok: true, apparaat: { id: x.id, naam: x.naam, soort: x.soort, vaste_plek: x.vaste_plek || null, goedkeurder: x.goedkeurder === true }, kopie: appKopieSleutel(sessie.w),
    sessie_tot: new Date(appStaat.sessies[appSha(sessie.w)].tot).toISOString(), sessie_rest_s: Math.floor((appStaat.sessies[appSha(sessie.w)].tot - Date.now()) / 1000) }, { sessie: sessie });
}

function appHerstelUit(reg) {
  const h = reg.herstel;
  const g = appHerstelVervaltGezien();
  return { bestaat: !!(h && h.hash), gemaakt: h && h.gemaakt || null, bevestigd: !!(h && h.bevestigd),
    vervalt: !fs.existsSync(APP_HERSTEL_VERVALT) ? null : !g ? 'aangevraagd' : appHerstelVervaltOpen() ? 'open' : Date.now() - g < APP_HERSTEL_WACHT_MS ? 'wacht' : 'verlopen',
    vervalt_vanaf: g ? new Date(g + APP_HERSTEL_WACHT_MS).toISOString() : null };
}
async function appApparatenLijst(req, res, reg, a) {
  const sloten = {};
  // fase 4: de telefoon ziet of het slot open is; een ander apparaat alleen zijn eigen slot (de redenen samen zouden verraden waar
  // David is; review wv134 M2)
  for (const x of reg.apparaten) if (x.actief && x.soort === 'vast' && (a.goedkeurder === true || x.id === a.id)) sloten[x.id] = await S.appSlot(x);
  appStuur(res, 200, { ok: true, herstel: appHerstelUit(reg), plekken: Object.keys(APP_PLEKKEN), nood_ww: S.appNoodWwUit(reg), nood: S.appNoodUit(reg, a), nood_dicht_tot: S.appNoodDichtTot(),
    apparaten: reg.apparaten.map(function (x) {
    return { id: x.id, naam: x.naam, soort: x.soort, vaste_plek: x.vaste_plek || null, systeem: x.systeem, aangemaakt: x.aangemaakt,
      laatst_gezien: x.laatst_gezien, actief: !!x.actief, ingetrokken_op: x.ingetrokken_op || null, dit_apparaat: x.id === a.id,
      passkey_gesynchroniseerd: !!(x.passkey && x.passkey.backup), gekoppeld_via: x.gekoppeld_via || null, goedkeurder: x.goedkeurder === true,
      slot: sloten[x.id] || null };
  }) });
}

// wv135: nieuwe herstelcode op de goedkeurder (vier eisen van § 4.4a); de oude vervalt. De vingerafdruk is daarna verbruikt.
async function appHerstelNieuw(req, res, reg, a, s) {
  if (!appGoedkeurderEis(req, res, a, s, 'een herstelcode maken')) return;
  if (!appTijdslot(res, 'herstel_tijden', APP_HERSTEL_PER_DAG)) return;   // synchroon: een 429 verbruikt de vingerafdruk niet
  s.vers_tot = 0;   // verbruikt, vóór de await (twee tabbladen = niet twee codes op één vingerafdruk)
  const n = await appHerstelMaak(a.id);
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === a.id && y.actief && y.goedkeurder === true; });
  if (!x) return appWeiger(res, 403, 'dit apparaat is (intussen) geen goedkeurder meer', 'geen goedkeurder (intussen)');
  vers.herstel = n.rij;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  const vervalt = appHerstelVervaltWeg();   // de telefoon is er dus nog: een lopend verzoek tot vervallen is afgebroken
  res._app.reden = 'nieuwe herstelcode' + (vervalt ? ' (herstel-vervalt afgebroken)' : '');
  appTelegram('Socev-app: nieuwe herstelcode gemaakt op "' + x.naam + '"; de vorige werkt niet meer.' + (vervalt ? ' Het verzoek om je herstelcode te laten vervallen is daarmee afgebroken.' : '') + ' Niet jij? /app-noodstop en meld het de machinekamer.');
  appStuur(res, 200, { ok: true, herstelcode: appHerstelToon(n.code), gemaakt: n.rij.gemaakt });
}
// David tikte "opgeschreven" (alleen voor de weergave: een code die nooit getoond werd, blijft zichtbaar als open punt).
function appHerstelBevestigd(req, res, reg, a, d) {
  const vers = appRegister();
  if (!vers.herstel || a.goedkeurder !== true || String(d.gemaakt || '') !== vers.herstel.gemaakt) return appWeiger(res, 409, 'deze herstelcode is niet (meer) de geldige', 'herstel bevestigd: andere code');
  vers.herstel.bevestigd = true;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  res._app.reden = 'herstelcode opgeschreven';
  appStuur(res, 200, { ok: true, herstel: appHerstelUit(vers) });
}
  return { appAanvraagGeldig, appAanvraagLijst, appAanvraagMogelijk, appAanvraagUit, appAanvraagVan, appApparatenLijst, appGoedkeurder, appGoedkeurderFout, appHerstelBevestigd, appHerstelNieuw, appHerstelUit, appKoppelAanvraag, appKoppelGoedkeur, appKoppelOpties, appKoppelRegistreer, appKoppelStand, appNoodApparaat, appNoodLoopt, appPasskeyBevestig, appPasskeyOpties, appStart, appSysteemVan, appVersOk };
};
