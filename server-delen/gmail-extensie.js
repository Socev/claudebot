'use strict';
// server-delen/gmail-extensie.js — wv4900: Socev in Gmail (privé-extensie). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appAgendaApi, appBeschrijf, appBindingCheck, appGelijk, appSleutelLees, appStuur, appTeller, appVersOk, appWebhookUrl, appWeiger, facturenLuikBytes, facturenOpen, fs, gmailConceptRegel, gmailOpdracht, gmailTeken, intakeProces, logError, mailGesprekLees, mailVoorwerk, mailman, path, pdfTijdelijk, rolPrimair, schrijfLog } = S;
  // via S.<naam>: nu
// ── wv4900 (David 19-12-2026 00:33, "Ja, en bouw door tot ik het kan proberen"): Socev in Gmail — de extensie praat met de pod ──────────────
// Logica en waarom in gmail-extensie.js. Hier de koppeling: apparaatsleutel-controle (appBindingCheck, zelfde handtekening als de app),
// MailMan (mailLaag, voorwerkBron, conceptOpen, mailNaar) en de opdrachtregistratie van gmail-opdracht.js (knop, stand). Register:
// /opt/data/gmail-opdracht/extensies.json (0600). Routes (server.js handleApp):
//   zonder app-sessie, getekend met de sleutel van de extensie:  POST /app/gmail/ext/koppel | stand | draad | doe | merkjes; wv4942: ronde | overslaan | stuur | terug; wv4963: beeld | post | postterug; wv5050: meting
//   met Davids app-sessie:                                       GET /app/gmail/extensies, POST /app/gmail/koppel (verse vingerafdruk) | afwijs | ontkoppel
const GMAIL_EXT_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const GMAIL_EXT_UUR = { koppel: 20, stand: 600, draad: 1200, doe: 120, merkjes: 1200, ronde: 600, overslaan: 200, stuur: 60, terug: 120, beeld: 120, post: 30, postterug: 60, meting: 120 };
// ── wv4942 (David 21-12-2026 22:20): de Doktersmaten-ronde (gmail-ronde.js). Lezen: MailMan-logboek, lees-luik (account doktersmaten), Facturen-
// databank (alleen lezen). Labels en archief (wv4947) gaan via dezelfde workflow, alleen met "labels" in ruim van die registerrij. Versturen: alleen met registerrij doktersmaten-ronde op aan + ronde.json {workflow}; de n8n-workflow kent alleen het
// pod-geheim en heeft de twee Exact-adressen hard in zich. GMAIL_RONDE_REGISTER: hetzelfde bestand als de andere registerrijen.
const GMAIL_RONDE_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
const gmailRonde = (function () {
  try {
    if (!mailman || typeof mailman.postvakBerichten !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-ronde.js'))) return null;
    const R = require(path.join(__dirname, 'gmail-ronde.js'));
    return R.maak({ dir: GMAIL_EXT_DIR, io: {
      log: function (sinds) { return mailman.postvakBerichten({ postvak: R.POSTVAK, sinds: sinds }); },
      draadLog: function (pv, draad) { return mailman.postvakBerichten({ postvak: pv, draad: draad }); },
      bijlage: function (body) { return facturenLuikBytes(body); },
      mail: function (id, account) { return appAgendaApi(Object.assign({ actie: 'mail_lezen', id: id }, account ? { account: account } : {}), { timeoutMs: 20000 }); },
      tekst: function (bytes) { return pdfTijdelijk(bytes, async function (f, map) {   // alleen op de pod: pdftotext, en bij een scan tesseract (2 pagina's); bestand meteen weg
        const t = await intakeProces('pdftotext', ['-q', '-layout', '-l', '4', '-enc', 'UTF-8', f, '-'], { ms: 30000 });
        if (t != null && t.replace(/\s/g, '').length >= 60) return { tekst: t, ocr: false };
        if (await intakeProces('pdftoppm', ['-q', '-r', '200', '-scale-to', '2400', '-l', '2', '-png', f, path.join(map, 'p')], { ms: 45000 }) == null) return null;
        let uit = '';
        for (const n of fs.readdirSync(map).filter(function (x) { return /^p.*\.png$/.test(x); }).sort()) uit += (await intakeProces('tesseract', [path.join(map, n), 'stdout', '-l', 'nld+eng', '--psm', '3'], { ms: 45000 }) || '') + '\n';
        return { tekst: uit, ocr: true };
      }); },
      facturen: function () { const f = facturenOpen(); return f && f.db || null; },
      register: function () { const j = JSON.parse(fs.readFileSync(GMAIL_RONDE_REGISTER, 'utf8')); return (Array.isArray(j.rijen) ? j.rijen : []).find(function (x) { return x && x.id === R.REGISTER_RIJ; }) || null; },
      stuur: async function (wf, body) {
        const geheim = process.env.API_SECRET;
        if (!geheim) return { status: 401, j: { fout: 'de pod mist zijn geheim' } };
        const url = await appWebhookUrl(wf, null, 'gmailRondeUrl', false);   // één aanroep, nooit een tweede poging: een time-out kan al verstuurd zijn
        const x = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
        let j = null; try { j = await x.json(); } catch (e) { j = null; }
        return { status: x.status, j: j };
      },
      regel: function (t) { schrijfLog(S.nu() + ' ' + t); },
      fout: logError
    } });
  } catch (e) { logError('gmail-ronde', e); return null; }
})();
function gmailRondeTik() { if (rolPrimair() && gmailRonde) gmailRonde.tik().catch(function (e) { logError('gmail-ronde', e); }); }
function gmailRondeStuurTik() { if (rolPrimair() && gmailRonde) gmailRonde.verzendTik().catch(function (e) { logError('gmail-ronde', e); }).then(function () { return gmailRonde.labelTik(); }).catch(function (e) { logError('gmail-ronde', e); }).then(function () { return gmailPost ? gmailPost.tik() : 0; }).catch(function (e) { logError('mail-post', e); }); }   // wv4947: ook de labels (zetten, terugzetten); wv4963: en het getekende stuk
if (gmailRonde && SERVER_ECHT) {
  setInterval(gmailRondeTik, 5 * 60000).unref();
  setInterval(gmailRondeStuurTik, 60000).unref();
}
// ── wv4963 (Socev in Gmail 0.4, § D): het concept met het getekende stuk versturen, 10 minuten na Davids druk. UIT tot registerrij gmail-getekend-versturen op aan staat, post.json het
// workflow-id heeft én die workflow actief is. Zelfde register als hierboven.
const gmailPost = (function () {
  try {
    if (!gmailOpdracht || typeof gmailOpdracht.voorstelRij !== 'function' || !fs.existsSync(path.join(__dirname, 'mail-post.js'))) return null;
    const M = require(path.join(__dirname, 'mail-post.js'));
    return M.maak({ db: gmailOpdracht._db, fout: logError, regel: function (t) { schrijfLog(S.nu() + ' ' + t); }, io: {
      register: function () { const j = JSON.parse(fs.readFileSync(GMAIL_RONDE_REGISTER, 'utf8')); return (Array.isArray(j.rijen) ? j.rijen : []).find(function (x) { return x && x.id === M.REGISTER_RIJ; }) || null; },
      workflow: function () { return JSON.parse(fs.readFileSync(path.join(GMAIL_EXT_DIR, 'post.json'), 'utf8')).workflow; },
      rij: gmailOpdracht.voorstelRij,
      concept: function (draad, sinds) { return gmailConceptRegel(draad, sinds, 'prive'); },
      deelnemers: async function (draad) { const A = require(path.join(__dirname, 'mail-ontvangers.js')).adressen, g = await mailGesprekLees(draad); return g.berichten.filter(function (b) { return !(b.labels || []).includes('DRAFT'); }).flatMap(function (b) { return [b.van, b.aan, b.cc].flatMap(A); }); },
      stuur: async function (wf, body) {
        const geheim = process.env.API_SECRET;
        if (!geheim) return { status: 401, j: { fout: 'de pod mist zijn geheim' } };
        const url = await appWebhookUrl(wf, null, 'gmailPostUrl', false);   // één aanroep, nooit een tweede poging: een time-out kan al verstuurd zijn
        const x = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
        let j = null; try { j = await x.json(); } catch (e) { j = null; }
        return { status: x.status, j: j };
      } } });
  } catch (e) { logError('mail-post', e); return null; }
})();
// Is dit gesprek in Doktersmaten een factuur voor de ronde? Dan geen voorstel ernaast (mail-voorstel.js).
function gmailIsFactuur(draad) { try { const r = gmailRonde ? gmailRonde.draadRegel(draad) : null; return !!(r && r.hoofd && !r.hoofd.twijfel); } catch (e) { logError('gmail-ronde', e); return false; } }
const gmailExt = (function () {
  try {
    if (!gmailOpdracht) return null;
    return require(path.join(__dirname, 'gmail-extensie.js')).maak({ dir: GMAIL_EXT_DIR, prive: process.env.GMAIL_EXT_PRIVE || 'd.schaap@gmail.com', ronde: gmailRonde,
      io: {
        sleutel: appSleutelLees,
        check: appBindingCheck,
        gelijk: appGelijk,
        beschrijf: appBeschrijf,
        laag: function (draad) { return mailman && typeof mailman.mailLaag === 'function' ? (mailman.mailLaag([draad]) || {})[draad] || null : null; },
        laatste: function (draad, pv) {
          if (pv === 'doktersmaten') {
            const l = mailman && typeof mailman.postvakBerichten === 'function' ? mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }).filter(function (b) { return !b.uit && !b.concept; }) : [];
            return l.length ? l[l.length - 1].gmail_id : null;
          }
          const z = mailman && typeof mailman.voorwerkBron === 'function' ? mailman.voorwerkBron({ draad: draad }) : []; return z && z[0] && z[0].gmail_id || null; },
        conceptOpen: function (draden) { return mailman && typeof mailman.conceptOpen === 'function' ? mailman.conceptOpen(draden) : new Set(); },
        naar: function (d) { return mailman && typeof mailman.mailNaar === 'function' ? mailman.mailNaar(d) : { status: 404, j: { ok: false, fout: 'MailMan zit niet in deze versie van de pod' } }; },
        knop: function (x) { return gmailOpdracht.knop(x); },
        stand: function (draad, pv) { return gmailOpdracht.stand(draad, pv); },
        voorstel: mailVoorwerk && mailVoorwerk.voorstel || null,
        rij: function (pv, draad, nr) { return gmailOpdracht.voorstelRij(pv, draad, nr); },
        beeld: function (nr) { return gmailTeken ? gmailTeken.beeld(nr) : null; },
        post: gmailPost,
        fout: logError
      } });
  } catch (e) { logError('gmail-ext', e); return null; }
})();
// Wat de extensie-route terugkrijgt (uit gmail-extensie.js) → antwoord + auditregel. Nooit een id, vraag of inhoud in de reden.
function gmailExtStuur(res, u) {
  if (u.reden) res._app.reden = String(u.reden).slice(0, 120);
  if (u.apparaat) res._app.apparaat = u.apparaat;
  if (u.stil) res._app.stil = true;
  return appStuur(res, u.status, u.j);
}
async function appGmailExt(req, res, route, d, lichaam) {
  if (!gmailExt) return appWeiger(res, 404, 'Socev in Gmail zit niet in deze versie van de pod', 'gmail-ext ontbreekt');
  const soort = route.slice('POST /app/gmail/ext/'.length);
  if (!appTeller('gmail-ext-' + soort, GMAIL_EXT_UUR[soort] || 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens gmail-ext ' + soort);
  let u;
  try { u = await gmailExt.ext(req, soort, d, lichaam); } catch (e) { logError('gmail-ext', e); return appWeiger(res, 500, 'fout op de pod', 'gmail-ext uitzondering'); }
  return gmailExtStuur(res, u);
}
function appGmailBeheer(req, res, a, s, route, d) {
  if (!gmailExt) return appWeiger(res, 404, 'Socev in Gmail zit niet in deze versie van de pod', 'gmail-beheer ontbreekt');
  const soort = route === 'GET /app/gmail/extensies' ? 'lijst' : route.slice('POST /app/gmail/'.length);
  if (soort !== 'lijst' && !appTeller('gmail-beheer', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens gmail-beheer');
  let u;
  try { u = gmailExt.beheer(soort, d, soort === 'koppel' ? appVersOk(a, s) : false); } catch (e) { logError('gmail-ext', e); return appWeiger(res, 500, 'fout op de pod', 'gmail-beheer uitzondering'); }
  return gmailExtStuur(res, u);
}
function gmailExtInfo() { return gmailExt ? Object.assign(gmailExt.info(), gmailRonde ? { ronde: gmailRonde.health() } : {}, gmailPost ? { post: gmailPost.health() } : {}) : { aan: false }; }
function gmailExtBijgewerkt() { try { return gmailExt ? gmailExt.bijgewerkt() : null; } catch (e) { logError('gmail-ext', e); return null; } }   // wv5050: voor de controle op de kaart (vj-controle.js)
// ── einde wv4900 ──
// wv4944: ging deze factuur al uit Doktersmaten naar Exact? Alleen lezen, voor het factuurdetail; een fout = niets tonen.
function gmailHandNaarExact(v) { try { return gmailRonde ? gmailRonde.handNaarExact(v) : null; } catch (e) { logError('gmail-ronde', e); return null; } }
  return { appGmailBeheer, appGmailExt, gmailExtBijgewerkt, gmailExtInfo, gmailHandNaarExact, gmailIsFactuur };
};
