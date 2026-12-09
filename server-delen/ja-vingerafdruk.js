'use strict';
// server-delen/ja-vingerafdruk.js — uit server.js geknipt (regels 22893–23010 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAudit, appGelijk, appKnop, appRegister, appRolOk, appSha, appStaat, appTeller, appVoorJouKnop, appVragen, crypto, logError, telSessieOk, telSoort, telStaat, telStuur, telWeiger } = S;
// ── wv3862 (besluitenpagina 2b-d, David Ja 22-11 14:35): een echte JA met vingerafdruk in Onderweg ─────────────────────────────────
// Ontwerp: vault 01_Ontwikkeling/Onderweg - native app in plaats van Tasker (bouwplan 21-11-2026).md § Echte JA met vingerafdruk (Codex
// NO-GO, 2 MOET verwerkt: stilstand alleen met verse GPS-snelheid; van de gevoelige Ja's alleen agenda). Onderweg maakt bij het koppelen
// een EC P-256-sleutel in de beveiligde chip van de telefoon (elke handtekening = één verse vingerafdruk, BiometricPrompt klasse 3) en
// stuurt de publieke sleutel mee met de koppelcode (pub + bewijs = handtekening over de code). Per JA: eenmalige uitdaging
// (lijst=uitdaging), dan lijst=vingerja met de handtekening over een vaste tekst (TEL_VINGER_KOP … stil). Is alles goed, dan loopt de JA
// door precies dezelfde code als een knopdruk in de Socev-app (appKnop / appVoorJouKnop) met het app-apparaat waarmee Onderweg gekoppeld
// is; voor een vraag in een antwoord geldt de handtekening als verse vingerafdruk (één JA), in de ronde niet (zoals Bevestig alles: een
// gevoelige Ja gaat niet mee). Toets: test/tel-poort.sh § 8v.
const TEL_VINGER_KOP = 'socev-onderweg-ja-v1';
const TEL_VINGER_KOPPEL_KOP = 'socev-onderweg-koppel-v1';
const TEL_UITDAGING_MS = 2 * 60 * 1000;
const TEL_VINGER_KLOK_MS = 2 * 60 * 1000;
const TEL_VINGER_PER_UUR = 30;
const TEL_VINGER_KAARTEN_MAX = 10;
const TEL_VINGER_GEVOELIG_MAG = ['agenda'];   // Codex MOET 2: geld, versturen, verwijderen, grondwet en onleesbaar alleen in de Socev-app
appStaat.tellers['tel-vingerja'] = [];
appStaat.tellers['tel-uitdaging'] = [];
telStaat.uitdaging = {};
// Publieke sleutel (SPKI, base64) + bewijs (handtekening over de koppelcode). null = niet bruikbaar (dan koppelen zonder vingerafdruk-JA).
function telVingerPubOk(pub, bewijs, code) {
  try {
    if (!/^[A-Za-z0-9+/=]{80,400}$/.test(String(pub)) || !/^[A-Za-z0-9_\-+/=]{40,200}$/.test(String(bewijs))) return null;
    const der = Buffer.from(pub, 'base64');
    const k = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (k.asymmetricKeyType !== 'ec' || !k.asymmetricKeyDetails || k.asymmetricKeyDetails.namedCurve !== 'prime256v1') return null;
    const sig = Buffer.from(String(bewijs).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), 'base64url');
    if (!crypto.verify('sha256', Buffer.from(TEL_VINGER_KOPPEL_KOP + '\n' + code, 'utf8'), k, sig)) return null;
    return { pub: der.toString('base64'), id: appSha(der.toString('base64')).slice(0, 16) };
  } catch (e) { return null; }
}
function telVingerTekst(apparaat, soort, doel, t, u, stil) { return [TEL_VINGER_KOP, apparaat, soort, doel, t, u, stil].join('\n'); }
// De lopende app-sessie van het app-apparaat waarmee deze telefoon gekoppeld is (null = geen; wv3976: dan een kopie in telVingerJa).
function telAppSessieVan(t) {
  const nu = Date.now();
  const h = Object.keys(appStaat.sessies).find(function (k) { const s = appStaat.sessies[k]; return s && s.apparaat === t.app_apparaat && nu <= s.tot; });
  return h ? appStaat.sessies[h] : null;
}
async function telUitdagingRoute(req, res, t) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'uitdaging: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (uitdaging)');
  if (!appTeller('tel-uitdaging', TEL_VINGER_PER_UUR * 2, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens uitdaging');
  if (!t.vinger_pub) return telWeiger(res, 409, 'koppel Onderweg opnieuw om met je vingerafdruk te bevestigen', 'uitdaging: geen vingersleutel');
  const u = crypto.randomBytes(16).toString('hex');
  telStaat.uitdaging[t.id] = { u: u, tot: Date.now() + TEL_UITDAGING_MS };   // één per apparaat; een nieuwe vervangt de oude
  res._tel.reden = 'uitdaging';
  telStuur(res, 200, { ok: true, uitdaging: u, geldig_s: TEL_UITDAGING_MS / 1000 });
}
// Een app-route intern aanroepen met een opvang-res: zelfde code, zelfde grenzen, het antwoord komt hier terug.
async function telViaApp(fn, args) {
  let klaar; const p = new Promise(function (r) { klaar = r; });
  const res = { _app: { reden: null, status: 0 }, headersSent: false, statusCode: 0,
    writeHead: function (st) { this.statusCode = st; this.headersSent = true; return this; }, setHeader: function () {}, on: function () { return this; },
    end: function (b) { let j = {}; try { j = JSON.parse(String(b || '{}')); } catch (e) {} klaar({ status: this.statusCode, j: j, reden: this._app.reden }); } };
  await fn.apply(null, [args[0], res].concat(args.slice(1)));
  return res.headersSent ? p : { status: 500, j: { ok: false, fout: 'geen antwoord' }, reden: 'geen antwoord' };
}
async function telVingerJa(req, res, t, q) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'vingerja: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (vingerja)');
  if (!appTeller('tel-vingerja', TEL_VINGER_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens vingerja');
  const soort = String(q.get('soort') || ''), doel = String(q.get('doel') || ''), tTekst = String(q.get('t') || ''), u = String(q.get('u') || ''),
    stil = String(q.get('stil') || ''), sigT = String(q.get('sig') || '');
  let items = null;
  if (soort === 'vraag') { if (!/^[a-f0-9]{16}:[a-f0-9]{8}$/.test(doel)) return telWeiger(res, 400, 'ongeldige JA', 'vingerja doel'); }
  else if (soort === 'kaarten') {
    items = doel.split(',').map(function (x) { const m = /^([1-9]\d{0,8})\.(ja|nee)\.([a-f0-9]{8})$/.exec(x); return m ? { id: Number(m[1]), keuze: m[2], tekst_id: m[3] } : null; });
    if (!items.length || items.length > TEL_VINGER_KAARTEN_MAX || items.some(function (x) { return !x; }) ||
      new Set(items.map(function (x) { return x.id; })).size !== items.length) return telWeiger(res, 400, 'ongeldige JA', 'vingerja kaarten');
  } else return telWeiger(res, 400, 'ongeldige JA', 'vingerja soort');
  if (!/^\d{13}$/.test(tTekst) || !/^[a-f0-9]{32}$/.test(u) || !/^[a-z]{2,8}$/.test(stil) || !/^[A-Za-z0-9_-]{40,200}$/.test(sigT)) return telWeiger(res, 400, 'ongeldige JA', 'vingerja velden');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (vingerja)');
  if (!t.vinger_pub) return telWeiger(res, 409, 'koppel Onderweg opnieuw om met je vingerafdruk te bevestigen', 'vingerja: geen vingersleutel');
  // de uitdaging is eenmalig: vanaf hier verbruikt, ook als er hierna iets niet klopt
  const ud = telStaat.uitdaging[t.id];
  delete telStaat.uitdaging[t.id];
  if (!ud || ud.tot < Date.now() || !appGelijk(ud.u, u)) return telWeiger(res, 409, 'verlopen; probeer het opnieuw', 'vingerja: uitdaging ' + (!ud ? 'geen' : ud.tot < Date.now() ? 'verlopen' : 'anders'));
  if (Math.abs(Number(tTekst) - Date.now()) > TEL_VINGER_KLOK_MS) return telWeiger(res, 409, 'de klok van de telefoon loopt anders; probeer het opnieuw', 'vingerja: tijd');
  let echt = false;
  try {
    const k = crypto.createPublicKey({ key: Buffer.from(t.vinger_pub, 'base64'), format: 'der', type: 'spki' });
    echt = crypto.verify('sha256', Buffer.from(telVingerTekst(t.id, soort, doel, tTekst, u, stil), 'utf8'), k, Buffer.from(sigT, 'base64url'));
  } catch (e) { echt = false; }
  if (!echt) return telWeiger(res, 403, 'de vingerafdruk-handtekening klopt niet; koppel Onderweg opnieuw', 'vingerja: handtekening');
  if (stil !== 'gps') return telWeiger(res, 403, 'alleen als je stilstaat', 'vingerja: niet stil (' + stil + ')');   // Codex MOET 1
  let reg, a;
  try { reg = appRegister(); } catch (e) { logError('app-register', e); return telWeiger(res, 503, 'apparaatregister onleesbaar; vraag de machinekamer', 'vingerja register'); }
  a = reg.apparaten.find(function (x) { return x && x.id === t.app_apparaat && x.actief && x.credential && x.credential.id; });
  // wv3976: zonder lopende app-sessie een sessiekopie uit het gekoppelde app-apparaat; de vingerafdruk-handtekening hierboven is de binding
  const sEcht = a ? (telAppSessieVan(t) || { apparaat: a.id, credential: a.credential.id, start: Date.now(), vers_tot: 0, tot: Date.now() + 60000, binding: null }) : null;
  if (!a || !sEcht) return telWeiger(res, 409, 'je telefoon is in de Socev-app niet meer gekoppeld; bevestig in de app', 'vingerja: app-apparaat');
  const sKopie = function (vers) { return Object.assign({}, sEcht, { credential: a.credential.id, vers_tot: vers ? Date.now() + 30000 : 0, onderweg: t.id }); };
  const regel = function (route, u2) { appAudit({ route: route, m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: 'via onderweg ' + t.id + ': ' + (u2.reden || '') }); };
  if (soort === 'vraag') {
    const sl = doel, jobId = doel.split(':')[0], hash = doel.split(':')[1];
    let rij;
    try { rij = appVragen()[sl]; } catch (e) { logError('app-vragen', e); return telWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'vingerja vragen'); }
    if (!rij) return telWeiger(res, 404, 'deze vraag ken ik niet (meer)', 'vingerja: onbekende vraag');
    if (rij.kanaal !== 'hoofd') return telWeiger(res, 409, 'deze vraag bevestig je in de Socev-app', 'vingerja: kanaal ' + rij.kanaal);
    if (rij.gevoelig !== false && TEL_VINGER_GEVOELIG_MAG.indexOf(rij.gevoelig_reden) < 0)
      return telWeiger(res, 409, 'dit bevestig je in de Socev-app' + (rij.gevoelig_reden ? ' (' + rij.gevoelig_reden + ')' : ''), 'vingerja: gevoelig ' + (rij.gevoelig_reden || '?'));
    const u2 = await telViaApp(appKnop, [req, reg, a, sKopie(true), { job_id: jobId, vraag_hash: hash, keuze: 'ja' }]);
    regel('/app/knop', u2);
    res._tel.reden = 'vingerja vraag ' + hash + ' -> ' + u2.status;
    return telStuur(res, u2.status, { ok: u2.status === 200 && u2.j.ok === true, fout: u2.j.fout || undefined, in_rij: u2.j.in_rij || undefined, bevestigd: u2.status === 200 ? 1 : 0 });
  }
  const uitslag = [];
  for (const it of items) {
    const u2 = await telViaApp(appVoorJouKnop, [req, reg, a, sKopie(false), { id: it.id, keuze: it.keuze, tekst_id: it.tekst_id }]);
    regel('/app/voor-jou/knop', u2);
    const zin = u2.status === 200 ? null : u2.j.vers_nodig ? 'bevestig deze met de knop in de Socev-app' : u2.j.tekst_gewijzigd ? 'de vraag is veranderd; lees hem opnieuw' : String(u2.j.fout || 'lukte niet').slice(0, 160);
    uitslag.push({ id: it.id, keuze: it.keuze, ok: u2.status === 200, fout: zin || undefined });
  }
  const n = uitslag.filter(function (x) { return x.ok; }).length;
  res._tel.reden = 'vingerja kaarten ' + n + '/' + uitslag.length;
  telStuur(res, 200, { ok: true, bevestigd: n, uitslag: uitslag });
}
// ── einde wv3862 ──
  return { telAppSessieVan, telUitdagingRoute, telViaApp, telVingerJa, telVingerPubOk };
};
