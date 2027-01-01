'use strict';
// server-delen/app-telefoon.js — uit server.js geknipt (regels 21267–21361 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { TEL_CODES_PER_DAG, TEL_CODE_MS, TEL_REGISTER, appSchrijfJson, appSha, appStuur, appSysteem, appSysteemVan, appTelegram, appTeller, appVastVersEis, appVersOk, appWeiger, crypto, logError, ritRondeBestand, telAntwoordPoll, telBezig, telGeldig, telIngericht, telKostenRegel, telLuistert, telOchtendStand, telOpruim, telRegister, telRij, telRijBewaar, telRitNu, telSoort, telStaat, telUit, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): huisMeldingenInfo, telAanwezig, telPraatInfo, telSnelstemInfo
// ── in de app: ⚙ → Telefoon (koppelcode alleen op de Pixel met een verse vingerafdruk) ──
function telAppStand(req, res, a) {
  let t = null, fout = null;
  let lijst = [];
  try { lijst = telRegister().apparaten.filter(function (x) { return telGeldig(x); }); t = lijst.find(function (x) { return telSoort(x) === 'tasker'; }) || lijst[0] || null; } catch (e) { fout = 'register onleesbaar'; }
  const k = telStaat.code && Date.now() < telStaat.code.tot ? telStaat.code : null;
  appStuur(res, 200, { ok: true, ingericht: telIngericht(), uit: telUit(), fout: fout,
    gekoppeld: !!t, soort: t ? telSoort(t) : null, sinds: t ? t.gekoppeld : null, verloopt: t ? t.verloopt : null,   // wv4725: soort
    laatst_gezien: t && telStaat.hartslag[t.id] ? new Date(telStaat.hartslag[t.id]).toISOString() : null, luistert: t ? telLuistert(t.id) : false,
    code_open: !!k && k.app_apparaat === a.id, code_tot: k && k.app_apparaat === a.id ? new Date(k.tot).toISOString() : null,
    mag_koppelen: a.goedkeurder === true && appSysteem(req) === 'Android',
    apparaten: lijst.map(function (x) { return { naam: x.naam, soort: telSoort(x), gekoppeld: x.gekoppeld, verloopt: x.verloopt, luistert: telLuistert(x.id),
      vingerja: !!x.vinger_pub, vinger_sinds: x.vinger_pub ? x.vinger_sinds || null : null, vinger_id: x.vinger_pub ? x.vinger_id || null : null }; }) });   // wv3700; wv3862
}
function telAppKoppelcode(req, res, reg, a, s) {
  if (!telIngericht()) return appWeiger(res, 503, 'de telefoonkoppeling is op de pod nog niet ingericht', 'tel niet ingericht');
  if (telUit()) return appWeiger(res, 503, 'de telefoonkoppeling staat uit (noodstop)', 'tel-uit');
  if (a.goedkeurder !== true) return appWeiger(res, 403, 'een telefoon koppelen kan alleen op je Pixel', 'tel: geen goedkeurder');
  const sysNu = appSysteem(req), sysReg = appSysteemVan(a.systeem);
  if (sysNu !== 'Android' || sysNu !== sysReg) return appWeiger(res, 403, 'een telefoon koppelen kan alleen op je Pixel', 'tel: systeem ' + sysNu);
  if (!appVersOk(a, s)) { res._app.reden = 'tel-code, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
  if (!appTeller('tel-codes', TEL_CODES_PER_DAG, 86400000)) return appWeiger(res, 429, 'genoeg koppelcodes voor vandaag', 'grens tel-codes');
  s.vers_tot = 0;   // één vingerafdruk = één code
  const code = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
  telStaat.code = { hash: appSha(code), tot: Date.now() + TEL_CODE_MS, pogingen: 0, app_apparaat: a.id };
  res._app.reden = 'tel-koppelcode gemaakt';
  appStuur(res, 200, { ok: true, code: code, tot: new Date(telStaat.code.tot).toISOString(), geldig_s: TEL_CODE_MS / 1000 });
}
function telIntrekken(door) {
  const uit = { ingetrokken: 0, items: 0, fout: null };
  telStaat.code = null;
  Object.keys(telStaat.polls).forEach(function (a) { telAntwoordPoll(a, { ok: true, bezig: 'nee', reden: 'ingetrokken' }); });
  try {
    const reg = telRegister(), nu = new Date().toISOString();
    reg.apparaten.forEach(function (x) { if (x.actief) { x.actief = false; x.sleutel_hash = null; x.ingetrokken_op = nu; x.ingetrokken_door = door; uit.ingetrokken++; } });
    if (uit.ingetrokken) appSchrijfJson(TEL_REGISTER, reg);
  } catch (e) { uit.fout = String(e && e.message || e).slice(0, 80); }
  uit.items = telRij().length;
  telRij().forEach(function (x) { telKostenRegel(x, 'ingetrokken'); });
  telStaat.rij = []; telStaat.audio = {}; telStaat.delen = {}; telStaat.hartslag = {}; telRijBewaar();   // hartslag: Fable #6
  return uit;
}
function telAppOntkoppel(req, res, a, s, d) {
  if (s && !appVastVersEis(res, a, s, 'tel ontkoppel')) return;   // wv2547: vanaf een vaste plek met de vingerafdruk van dat apparaat
  if (s && a && a.soort === 'vast') s.vers_tot = 0;
  // wv3862: alleen de vingerafdruk-JA van Onderweg uit; de spraakkoppeling blijft
  if (d && d.alleen === 'vingerja') {
    let n = 0;
    try {
      const reg = telRegister();
      reg.apparaten.forEach(function (x) { if (x.actief && x.vinger_pub) { delete x.vinger_pub; delete x.vinger_id; x.vinger_uit = new Date().toISOString(); n++; } });
      if (n) appSchrijfJson(TEL_REGISTER, reg);
    } catch (e) { logError('tel-register', e); return appWeiger(res, 503, 'intrekken lukte niet: telefoonregister onleesbaar', 'tel vingerja uit fout'); }
    Object.keys(telStaat.uitdaging).forEach(function (k) { delete telStaat.uitdaging[k]; });
    res._app.reden = 'tel vingerja uit (' + n + ')';
    if (n) appTelegram('Socev-app: de JA met vingerafdruk in Onderweg is uitgezet vanuit de app ("' + a.naam + '"). De spraakkoppeling blijft.');
    return appStuur(res, 200, { ok: true, ingetrokken: n, alleen: 'vingerja' });
  }
  const u = telIntrekken('app (' + a.naam + ')');
  if (u.fout) return appWeiger(res, 503, 'ontkoppelen lukte niet helemaal: ' + u.fout, 'tel ontkoppel fout');
  res._app.reden = 'tel ontkoppeld (' + u.ingetrokken + ')';
  if (u.ingetrokken) appTelegram('Socev-app: de telefoon (Tasker) is ontkoppeld vanuit de app ("' + a.naam + '").');
  appStuur(res, 200, { ok: true, ingetrokken: u.ingetrokken });
}
function telInfo() {
  let t = null, kapot = false;
  let act = [];
  try { act = telRegister().apparaten.filter(function (x) { return telGeldig(x); }); t = act.find(function (x) { return telSoort(x) === 'tasker'; }) || act[0] || null; } catch (e) { kapot = true; }
  const ow = act.find(function (x) { return telSoort(x) === 'onderweg'; }) || null;   // wv3700
  let rij = [];
  try { rij = telRij(); } catch (e) {}
  return { ingericht: telIngericht(), uit: telUit(), register: kapot ? 'kapot' : 'ok', gekoppeld: !!t, verloopt: t ? t.verloopt : null,
    luistert: t ? telLuistert(t.id) : false, lange_vragen: Object.keys(telStaat.polls).length,
    tasker_versie: t && telSoort(t) === 'tasker' && telStaat.telefoon[t.id] ? telStaat.telefoon[t.id].versie : null,   // wv622: &v= van de lus (null = v6 of ouder)
    onderweg: ow ? Object.assign({ verloopt: ow.verloopt, luistert: telLuistert(ow.id), versie: telStaat.telefoon[ow.id] ? telStaat.telefoon[ow.id].versie : null, vingerja: !!ow.vinger_pub }, telRitNu()) : null,   // wv3700; wv3779: rijdt/sinds; wv3862
    beurten_lopend: rij.filter(function (x) { return x.soort === 'bezig'; }).length, items_klaar: rij.filter(function (x) { return x.soort !== 'bezig' && !x.tussen && !x.gespeeld && !x.opzij; }).length,
    zelf: Object.assign({ aanwezig: (function () { try { const w = S.telAanwezig(); return w.ok ? 'ja' : w.reden; } catch (e) { return 'fout'; } })() }, telStaat.zelf),
    ochtend: (function () { try { return telOchtendStand(); } catch (e) { return { fout: true }; } })(),   // wv4152
    praat: (function () { try { return S.telPraatInfo ? S.telPraatInfo() : null; } catch (e) { return { fout: true }; } })(),   // wv5216: het gesprek in de auto
    snelstem: (function () { try { return S.telSnelstemInfo ? S.telSnelstemInfo() : null; } catch (e) { return { fout: true }; } })(),   // wv5215: tussenzin, eerste geluid, uitschrijven
    route: (function () { try { return typeof S.locatieRouteInfo === 'function' ? S.locatieRouteInfo() : null; } catch (e) { return { fout: true }; } })(),   // wv5318
    locatie: (function () { try { return typeof S.locatieAppInfo === 'function' ? S.locatieAppInfo() : null; } catch (e) { return { fout: true }; } })(),   // wv5311: proef naast Tasker
    meldingen: (function () { try { return typeof S.huisMeldingenInfo === 'function' ? S.huisMeldingenInfo() : null; } catch (e) { return { fout: true }; } })(),   // wv5457: cameramelding; alleen aantallen
    rit_ronde: (function () { try { return ritRondeBestand ? ritRondeBestand.stand() : null; } catch (e) { return { fout: true }; } })() };   // wv4739
}
// Bij afsluiten (SIGTERM van uitrol.sh of de supervisor): elke open lange vraag een leeg antwoord, dan pas het standaardgedrag.
function telAfsluiten() {
  telStaat.gestopt = true;
  Object.keys(telStaat.polls).forEach(function (a) { telAntwoordPoll(a, { ok: true, bezig: telBezig(a), reden: 'afsluiten' }); });
}
setInterval(function () {
  try { telOpruim(); if (telStaat.code && Date.now() > telStaat.code.tot) telStaat.code = null; Object.keys(telStaat.polls).forEach(telWek); }   // telWek: herhaling van een aankondiging
  catch (e) { logError('tel-opruim', e); }
}, 60 * 1000).unref();
if (typeof process.once === 'function') {
  process.once('SIGTERM', function () {
    try { telAfsluiten(); } catch (e) {}
    setTimeout(function () { process.kill(process.pid, 'SIGTERM'); }, 150);   // daarna het gewone einde (sterven aan SIGTERM)
  });
}
  return { telAppKoppelcode, telAppOntkoppel, telAppStand, telInfo, telIntrekken };
};
