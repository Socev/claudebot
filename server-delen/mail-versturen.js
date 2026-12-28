'use strict';
// server-delen/mail-versturen.js — wv5306: de knop Versturen onder een mail die Socev klaarzette (mail-versturen.js). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
//   POST /app/mail-versturen/stand {draden}  (POST: de app tekent alleen korte paden zonder query)  wat kan er per gesprek (alleen eigen gegevens, geen Gmail)
//   POST /app/mail-versturen/toon {concept_id}       de mail zoals hij nu in Gmail staat
//   POST /app/mail-versturen/stuur {toon, sha, kaart?} precies die versie versturen; verse vingerafdruk van ná het tonen
//   POST /bericht/mail-pas (pod-geheim)              n8n toetst de eenmalige pas vlak vóór het versturen
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VERS_MS, CONCEPT_LEER_DIR, SERVER_ECHT, appSbRpc, appStaat, appStuur, appTeller, appVersOk, appVjPuntenVers, appWebhookUrl, appWeiger, conceptLeer, fs, logError, path, rolPrimair, schrijfLog, wachterKaarten } = S;
  // via S.<naam>: berichtStuur, nu
const MVK_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht', MVK_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json', MVK_WACHT_MS = 20000;
function mvkWf(pv) { try { const w = String(JSON.parse(fs.readFileSync(path.join(MVK_DIR, 'versturen.json'), 'utf8'))[pv] || ''); return /^[A-Za-z0-9]{8,40}$/.test(w) ? w : ''; } catch (e) { return ''; } }
// proefstand: staat er alleen_aan in versturen.json, dan werkt de knop alleen voor mail die enkel naar dat adres gaat; onleesbaar = de schakelaar is al uit
function mvkAlleen() { try { const j = JSON.parse(fs.readFileSync(path.join(MVK_DIR, 'versturen.json'), 'utf8')); return 'alleen_aan' in j ? String(j.alleen_aan || 'niemand') : ''; } catch (e) { return 'niemand'; } }
function mvkAan(rij) { try { const j = JSON.parse(fs.readFileSync(MVK_REGISTER, 'utf8')); return !!process.env.API_SECRET && !!mvkWf('prive') && !!mvkWf('doktersmaten') && (Array.isArray(j.rijen) ? j.rijen : []).some(function (x) { return x && x.id === rij && x.status === 'aan'; }); } catch (e) { return false; } }   // onleesbaar = uit
// Eén aanroep, nooit vanzelf een tweede. Alleen een 404 van n8n zelf (oud adres: er is niets gedraaid) mag nog eens. 401 = niet bereikt, zeker niets gebeurd.
async function mvkLuik(pv, body) {
  const geheim = process.env.API_SECRET, wf = mvkWf(pv); if (!geheim || !wf) return { status: 401, j: {} };
  for (let poging = 0; poging < 2; poging++) {
    let url = ''; try { url = await appWebhookUrl(wf, null, 'mailVersturenUrl_' + pv, poging > 0); } catch (e) { logError('mail-versturen', e); return { status: 401, j: {} }; }
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
    if (r.status === 404) { if (poging === 0) continue; return { status: 401, j: {} }; }
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, j: j };
  }
}
// Welke open kaarten zijn met deze mail klaar? Alleen een doe-kaart die naar dit gesprek linkt en over een concept of versturen gaat, of de kaart waarop David drukte. Een vraag (Ja/Nee) blijft staan.
function mvkKaarten(punten, v) {
  return punten.filter(function (p) {
    if (!p || p.soort !== 'doen' || ['open', 'later'].indexOf(p.status) < 0) return false;
    const t = JSON.stringify(p.stappen || []);
    return new RegExp('(?<![0-9a-f])' + v.draad + '(?![0-9a-f])').test(t) && (p.id === v.kaart || /concept|verstu|verzend/i.test(String(p.titel || '') + ' ' + t));
  });
}
async function mvkNa(v) {
  const uit = { kaart: v.na_kaart === 1, wachter: v.na_wachter === 1, dicht: [] };
  if (!uit.kaart) try {
    let goed = true;
    for (const p of mvkKaarten(await appVjPuntenVers(), v)) {
      const z = await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'agent', p_later_tot: null, p_bewijs: 'Mail verstuurd om ' + v.om + ' met jouw vingerafdruk.', p_samengevoegd_in: null, p_reden: 'mail-versturen: verstuurd' });
      if (!z || z.ok === false) goed = false; else uit.dicht.push(p.id);
    }
    appStaat.vjCache = null; uit.kaart = goed;
  } catch (e) { logError('mail-versturen-kaart', e); }
  if (!uit.wachter) try { uit.wachter = !wachterKaarten || await wachterKaarten.mailVerstuurd(v.draad, v.id, v.om) === true; } catch (e) { logError('mail-versturen-wachter', e); }
  return uit;
}
const mailVersturen = (function () {
  try {
    if (!conceptLeer || !fs.existsSync(path.join(__dirname, 'mail-versturen.js'))) return null;
    const M = require(path.join(__dirname, 'mail-versturen.js'));
    return M.maak({ dir: CONCEPT_LEER_DIR, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); }, aan: function () { return mvkAan(M.REGISTER_RIJ); }, alleen: mvkAlleen, eigen: conceptLeer.eigen, luik: mvkLuik,
      tekst: require(path.join(__dirname, 'mail-tekst.js')).htmlTekst, na: mvkNa });
  } catch (e) { logError('mail-versturen', e); return null; }
})();
function mailVersturenTik() { if (rolPrimair() && mailVersturen) mailVersturen.tik().catch(function (e) { logError('mail-versturen', e); }); }
if (SERVER_ECHT) setInterval(mailVersturenTik, 20000).unref();
async function appMailVersturen(req, res, a, s, d, route) {
  if (!mailVersturen) return appWeiger(res, 404, 'zit niet in deze versie van de pod', 'mail-versturen');
  d = d && typeof d === 'object' ? d : {};
  const wat = route.slice('POST /app/mail-versturen/'.length);
  if (wat === 'stand') {
    res._app.stil = true;
    if (!appTeller('mail-versturen-kijk', 1200, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens mail-versturen');
    const l = (Array.isArray(d.draden) ? d.draden : []).filter(function (x) { return typeof x === 'string' && /^[0-9a-f]{12,24}$/.test(x); });
    return appStuur(res, 200, { ok: true, lijst: mailVersturen.lijst(l) });
  }
  if (wat !== 'toon' && wat !== 'stuur') return appWeiger(res, 404, 'onbekend', 'mail-versturen');
  if (!appTeller('mail-versturen-' + wat, 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur; probeer het straks', 'grens mail-versturen');
  if (!rolPrimair()) return appWeiger(res, 409, 'deze pod staat op reserve', 'mail-versturen passief');
  let r;
  if (wat === 'toon') r = await mailVersturen.toon(d.concept_id, a.id);
  else {
    const loopt = mailVersturen.stuur(d, { apparaat: a.id, vers: function () { return appVersOk(a, s) ? s.vers_tot - APP_VERS_MS : 0; }, verbruik: function () { s.vers_tot = 0; } });
    // duurt het lang, dan hoort de app "wordt verstuurd" en vraagt hij de stand; de verzending loopt door
    let klok = null; r = await Promise.race([loopt, new Promise(function (ok) { klok = setTimeout(function () { ok({ status: 200, j: { ok: true, nu: { stand: 'bezig', zin: 'Wordt verstuurd…' } } }); }, MVK_WACHT_MS); })]); clearTimeout(klok);
    loopt.catch(function (e) { logError('mail-versturen', e); });
  }
  res._app.reden = 'mail-versturen ' + wat + ' ' + (r.j.nu ? r.j.nu.stand : r.j.reden || (r.j.vers_nodig ? 'niet vers' : r.j.ok ? 'ok' : 'nee'));
  return appStuur(res, r.status, r.j);
}
function mailPasRoute(res, d) { const j = mailVersturen ? mailVersturen.pasToets(d) : { ok: false }; res._log = Object.assign(res._log || {}, { mail_pas: j.ok ? 'ja' : 'nee' }); return S.berichtStuur(res, 200, { ok: j.ok }); }
  return { appMailVersturen, mailPasRoute, mailVersturen, mvkKaarten };
};
