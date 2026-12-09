'use strict';
// server-delen/herstelcode.js — uit server.js geknipt (regels 6736–6851 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CODE_POGINGEN, APP_HERSTEL_ALFABET, APP_HERSTEL_SCRYPT, APP_HERSTEL_VENSTER_MS, APP_HERSTEL_VERVALT, APP_HERSTEL_WACHT_MS, APP_REGISTER, APP_STAAT, appAudit, appGelijk, appLeesStreng, appRegister, appSchrijfJson, appStaat, appStuur, appSysteem, appTelegram, appWeiger, crypto, fs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appRolOk
// ── herstelcode (wv135, bouwplan § 4.4c; idee Albert van der Veer) ──
// Zonder herstelcode was Telegram alleen genoeg om goedkeurder te worden (machinekamer heropent, code komt in Telegram).
// Bestaat er een herstelcode, dan wordt een telefoon via de coderoute alléén goedkeurder met die code erbij. De code staat
// nergens leesbaar: alleen scrypt(code, zout) in het register, niet in audit, log of Telegram.
function appTelefoon(req) { return /^(Android|iOS)$/.test(appSysteem(req)); }
function appHerstelNorm(ruw) {
  const c = String(ruw == null ? '' : ruw).normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]+/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(c) ? c : null;
}
function appHerstelToon(c) { return c.match(/.{4}/g).join('-'); }
function appScrypt(code, zout) {
  // asynchroon: scrypt van ~16 MB blokkeert anders de hele pod (ook Telegram) per poging (Fable-ontwerpreview wv135 #9)
  return new Promise(function (ok, nee) { crypto.scrypt(code, Buffer.from(zout, 'hex'), 32, APP_HERSTEL_SCRYPT, function (e, k) { if (e) nee(e); else ok(k.toString('hex')); }); });
}
async function appHerstelMaak(apparaatId) {
  const b = crypto.randomBytes(10);   // 80 bits = precies 16 tekens van 5 bits
  let code = '', val = 0, bits = 0;
  for (const x of b) { val = ((val << 8) | x) & 0xffff; bits += 8; while (bits >= 5) { code += APP_HERSTEL_ALFABET[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  const zout = crypto.randomBytes(16).toString('hex');
  return { code: code, rij: { hash: await appScrypt(code, zout), zout: zout, gemaakt: new Date().toISOString(), apparaat: apparaatId || null, bevestigd: false } };
}
// Geeft de geraakte code terug ({hash, zout}: de huidige of de vorige) of null.
async function appHerstelKlopt(reg, ruw) {
  const c = appHerstelNorm(ruw);
  if (!c || !reg.herstel || !reg.herstel.hash) return null;
  if (appGelijk(await appScrypt(c, reg.herstel.zout), reg.herstel.hash)) return { hash: reg.herstel.hash, zout: reg.herstel.zout };
  // De vorige code blijft geldig tot de nieuwe goedkeurder zich één keer met zijn cookie meldt: viel het antwoord van
  // koppel/registreer weg (geen cookie, nieuwe code nooit gezien), dan kan David met dezelfde papieren code opnieuw (Fable-review diff wv135 #4).
  const v = reg.herstel.vorige;
  return v && v.hash && appGelijk(await appScrypt(c, v.zout), v.hash) ? { hash: v.hash, zout: v.zout } : null;
}
// Eerste geslaagde verzoek van de nieuwe goedkeurder (met cookie en sessie): de vorige code vervalt definitief.
function appHerstelVorigeWeg(reg, a) {
  if (!reg.herstel || !reg.herstel.vorige || reg.herstel.apparaat !== a.id) return;
  try {
    const vers = appRegister();
    if (vers.herstel && vers.herstel.vorige && vers.herstel.apparaat === a.id) { delete vers.herstel.vorige; appSchrijfJson(APP_REGISTER, vers); }
  } catch (e) { logError('app-register', e); }
}
// herstel-vervalt: de klok start pas als de pod het bestand zelf zag én dat in Telegram kon melden (staat.json); de
// bestandsdatum telt niet (touch -d). Open = tussen 24 en 48 u daarna.
function appHerstelVervaltGezien() {
  if (!fs.existsSync(APP_HERSTEL_VERVALT)) return null;
  try { const st = appLeesStreng(APP_STAAT, {}); return st.herstel_vervalt && Number(st.herstel_vervalt.gezien) || null; } catch (e) { return null; }
}
function appHerstelVervaltOpen() {
  const g = appHerstelVervaltGezien();
  if (!g) return false;
  const d = Date.now() - g;
  return d >= APP_HERSTEL_WACHT_MS && d <= APP_HERSTEL_VENSTER_MS;
}
function appHerstelActief(reg) { return !!(reg.herstel && reg.herstel.hash) && !appHerstelVervaltOpen(); }
function appHerstelVervaltWeg() {
  let weg = false;
  try { fs.unlinkSync(APP_HERSTEL_VERVALT); weg = true; } catch (e) {}
  try { const st = appLeesStreng(APP_STAAT, {}); if (st.herstel_vervalt) { delete st.herstel_vervalt; appSchrijfJson(APP_STAAT, st); } } catch (e) { logError('app-staat', e); }
  return weg;
}
// Elke minuut (en in de toets direct): melden, of na 48 u ongebruikt opruimen.
async function appHerstelVervaltTik() {
  if (appStaat.herstelTikBezig) return;
  appStaat.herstelTikBezig = true;
  try {
    if (!(await S.appRolOk())) return;   // alleen de actieve kant meldt en ruimt op
    let st;
    try { st = appLeesStreng(APP_STAAT, {}); } catch (e) { logError('app-herstel', e); return; }   // kapotte staat: de klok start niet (dicht)
    if (!fs.existsSync(APP_HERSTEL_VERVALT)) { if (st.herstel_vervalt) appHerstelVervaltWeg(); return; }
    const g = st.herstel_vervalt && Number(st.herstel_vervalt.gezien);
    if (!g) {
      let reg;
      try { reg = appRegister(); } catch (e) { return; }
      if (!reg.herstel || !reg.herstel.hash) {   // er is niets te laten vervallen
        appHerstelVervaltWeg();
        appAudit({ route: 'herstel-vervalt', m: 'tik', status: 200, apparaat: null, reden: 'geen herstelcode; bestand weggehaald' });
        return;
      }
      const ok = await appTelegram('Socev-app: in de machinekamer is gevraagd je herstelcode te laten vervallen. Over 24 uur kan een telefoon via de Telegram-code goedkeurder worden zonder herstelcode (een dag lang). Niet jij? /app-noodstop en meld het de machinekamer.');
      if (!ok || !fs.existsSync(APP_HERSTEL_VERVALT)) return;
      const st2 = appLeesStreng(APP_STAAT, {});
      st2.herstel_vervalt = { gezien: Date.now() };
      appSchrijfJson(APP_STAAT, st2);
      appAudit({ route: 'herstel-vervalt', m: 'tik', status: 200, apparaat: null, reden: 'gezien en gemeld; eis vervalt over 24 u' });
      return;
    }
    if (Date.now() - g > APP_HERSTEL_VENSTER_MS) {
      appHerstelVervaltWeg();
      appAudit({ route: 'herstel-vervalt', m: 'tik', status: 200, apparaat: null, reden: 'venster ongebruikt verlopen' });
      appTelegram('Socev-app: het venster zonder herstelcode is ongebruikt verlopen; je herstelcode geldt weer.');
    }
  } catch (e) { logError('app-herstel', e); }
  finally { appStaat.herstelTikBezig = false; }
}
// In de coderoute (koppel/opties): op een telefoon met een geldige herstelcode is de herstelcode nodig om goedkeurder te
// worden. true = verder, false = geweigerd (antwoord al gestuurd).
async function appHerstelKoppel(req, res, reg, k, d) {
  if (!appTelefoon(req) || !appHerstelActief(reg)) return true;   // laptop: speelt geen rol, niet verbruikt
  const ruw = d.herstelcode;
  if (ruw === undefined || ruw === null || ruw === '') {
    if (k.herstel_ok === reg.herstel.gemaakt) return true;          // eerder in deze koppeling al goed
    if (d.zonder_herstel === true || k.zonder_herstel) { k.zonder_herstel = true; return true; }
    res._app.reden = 'herstelcode nodig';
    appStuur(res, 409, { ok: false, fout: 'vul je herstelcode in; zonder herstelcode word je geen goedkeurder', herstelcode_nodig: true });
    return false;
  }
  const goed = await appHerstelKlopt(reg, ruw);
  if (appStaat.koppel !== k) { appWeiger(res, 403, 'geen geldige code; vraag een nieuwe aan', 'koppeling vervallen'); return false; }
  if (!goed) {
    k.pogingen++;
    const over = APP_CODE_POGINGEN - k.pogingen;
    if (over <= 0) appStaat.koppel = null;
    appWeiger(res, 403, over > 0 ? 'herstelcode klopt niet; nog ' + over + ' poging(en)' : 'koppeling ongeldig gemaakt na te veel pogingen; vraag een nieuwe code aan', 'herstelcode fout');
    return false;
  }
  k.herstel_ok = reg.herstel.gemaakt; k.herstel_code = goed; k.zonder_herstel = false;
  return true;
}
  return { appHerstelActief, appHerstelKoppel, appHerstelMaak, appHerstelToon, appHerstelVervaltGezien, appHerstelVervaltOpen, appHerstelVervaltTik, appHerstelVervaltWeg, appHerstelVorigeWeg, appTelefoon };
};
