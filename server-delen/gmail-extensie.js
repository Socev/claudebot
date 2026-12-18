'use strict';
// server-delen/gmail-extensie.js — wv4900: Socev in Gmail (privé-extensie). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appBeschrijf, appBindingCheck, appGelijk, appSleutelLees, appStuur, appTeller, appVersOk, appWeiger, fs, gmailOpdracht, jobs, logError, mailman, path } = S;
// ── wv4900 (David 19-12-2026 00:33, "Ja, en bouw door tot ik het kan proberen"): Socev in Gmail — de extensie praat met de pod ──────────────
// Logica en waarom in gmail-extensie.js. Hier de koppeling: apparaatsleutel-controle (appBindingCheck, zelfde handtekening als de app),
// MailMan (mailLaag, voorwerkBron, conceptOpen, mailNaar) en de opdrachtregistratie van gmail-opdracht.js (knop, stand). Register:
// /opt/data/gmail-opdracht/extensies.json (0600). Routes (server.js handleApp):
//   zonder app-sessie, getekend met de sleutel van de extensie:  POST /app/gmail/ext/koppel | stand | draad | doe | merkjes
//   met Davids app-sessie:                                       GET /app/gmail/extensies, POST /app/gmail/koppel (verse vingerafdruk) | afwijs | ontkoppel
const GMAIL_EXT_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const GMAIL_EXT_UUR = { koppel: 20, stand: 600, draad: 1200, doe: 120, merkjes: 1200 };
function gmailUitkomst(job) {
  const j = jobs && jobs[job];
  const r = j && j.result;
  if (!r) return null;
  if (typeof r.output === 'string' && r.output) return r.output;
  if (r.output_file) { try { return fs.readFileSync(r.output_file, 'utf8').slice(0, 8000); } catch (e) { return null; } }
  return null;
}
const gmailExt = (function () {
  try {
    if (!gmailOpdracht) return null;
    return require(path.join(__dirname, 'gmail-extensie.js')).maak({ dir: GMAIL_EXT_DIR, prive: process.env.GMAIL_EXT_PRIVE || 'd.schaap@gmail.com',
      io: {
        sleutel: appSleutelLees,
        check: appBindingCheck,
        gelijk: appGelijk,
        beschrijf: appBeschrijf,
        laag: function (draad) { return mailman && typeof mailman.mailLaag === 'function' ? (mailman.mailLaag([draad]) || {})[draad] || null : null; },
        laatste: function (draad) { const z = mailman && typeof mailman.voorwerkBron === 'function' ? mailman.voorwerkBron({ draad: draad }) : []; return z && z[0] && z[0].gmail_id || null; },
        conceptOpen: function (draden) { return mailman && typeof mailman.conceptOpen === 'function' ? mailman.conceptOpen(draden) : new Set(); },
        naar: function (d) { return mailman && typeof mailman.mailNaar === 'function' ? mailman.mailNaar(d) : { status: 404, j: { ok: false, fout: 'MailMan zit niet in deze versie van de pod' } }; },
        knop: function (x) { return gmailOpdracht.knop(x); },
        stand: function (draad) { return gmailOpdracht.stand(draad); },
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
function gmailExtInfo() { return gmailExt ? gmailExt.info() : { aan: false }; }
// ── einde wv4900 ──
  return { appGmailBeheer, appGmailExt, gmailExtInfo };
};
