'use strict';
// server-delen/gmail-rij.js — wv5109: het open vak in Gmail verandert iets (gmail-doe.js) en meer aangevinkte mails tegelijk (gmail-rij.js). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, fs, gmailOpdracht, logError, mailman, path, rolPrimair } = S;
// ── wv5109: logica en waarom in gmail-doe.js en gmail-rij.js. Hier de koppeling. Wat er gebeurt loopt over wegen die er al waren: mailman.mailNaar / mailNaarTerug, gmail-ronde.js, concept-weg.js, mail-post.js
// en één taak in Davids Todoist (zoals de Mail-app dat al deed). gmailVakDelen(h) wordt één keer aangeroepen door server-delen/gmail-extensie.js; h = wat daar pas gemaakt wordt.
// Schakelaar GMAIL_OPDRACHT_DIR/vak-doen.json {"aan": true}: het vak mag iets veranderen; ontbreekt = uit, dan zegt het vak wat David zelf kan drukken, zoals het was. De selectie met vaste knoppen staat los daarvan.
const GMAIL_VAK_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const gmailVakDoenAan = function () { try { return JSON.parse(fs.readFileSync(path.join(GMAIL_VAK_DIR, 'vak-doen.json'), 'utf8')).aan === true; } catch (e) { return false; } };
const TODOIST_V1 = 'https://api.todoist.com/api/v1/tasks';
async function gmailTodoist(pad, body, sleutel) {
  const tok = process.env.TODOIST_MCP_TOKEN; if (!tok) return { status: 401, j: null };
  const r = await fetch(TODOIST_V1 + pad, { method: 'POST', headers: Object.assign({ Authorization: 'Bearer ' + tok, accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}, sleutel ? { 'X-Request-Id': sleutel } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  return { status: r.status, j: j && typeof j === 'object' ? { id: j.id } : null };
}
// Wie en waarover, uit wat MailMan of de lijst al weet (geen extra vraag aan Gmail); later in de wachtrij te zien
function gmailKopVan(pv, draad) {
  if (!mailman) return null;
  if (pv === 'doktersmaten') { const l = mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }).filter(function (b) { return !b.uit && !b.concept; }), b = l[l.length - 1]; return b ? { wie: b.naam || b.afzender || '', onderwerp: b.onderwerp || '', van: b.afzender || '' } : null; }
  const z = mailman.voorwerkBron({ draad: draad })[0]; return z ? { wie: z.naam || z.afzender || '', onderwerp: z.onderwerp || '', van: z.afzender || '' } : null;
}
let gmailRijNu = null;
// wv5190: vaste afspraken staan als regel in MailMan; het aantal mails van dit adres komt uit Gmail zelf (30 dagen, ook wat hij weggooide), want MailMan wist adressen na 14 dagen
const gmailAdres = function (v) { return require(path.join(__dirname, 'mailman.js')).K.adresVan(v); };
const gmailAfspraken = mailman && typeof mailman.afspraakKijk === 'function' ? { lijst: mailman.afspraken, stop: mailman.afspraakStop } : null;
function gmailVakDelen(h) {   // h = { ext() → gmail-extensie.js, ronde, deed, post, conceptWeg, lijst, zoek, mail }
  if (!gmailOpdracht || typeof gmailOpdracht.stop !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-doe.js')) || !fs.existsSync(path.join(__dirname, 'gmail-rij.js'))) return {};
  const leeg = { status: 404, j: { ok: false, fout: 'dit zit niet in deze versie van de pod' } };
  const naar = function (d) { return mailman && typeof mailman.mailNaar === 'function' ? mailman.mailNaar(d) : leeg; }, naarTerug = function (d) { return mailman && typeof mailman.mailNaarTerug === 'function' ? mailman.mailNaarTerug(d) : leeg; };
  const daad = require(path.join(__dirname, 'gmail-doe.js')).maak({ db: gmailOpdracht._db, fout: logError, aan: gmailVakDoenAan, naar: naar,
    kop: async function (pv, draad) { return gmailKopVan(pv, draad); },
    link: function (pv, draad) { return 'https://mail.google.com/mail/?authuser=' + (pv === 'doktersmaten' ? 'doktersmaten@hapleusden.nl' : 'd.schaap@gmail.com') + '#all/' + draad; },
    todoist: function (body, sleutel) { return gmailTodoist('', body, sleutel); },
    todoistAf: function (id) { return gmailTodoist('/' + encodeURIComponent(id) + '/close', null, null); },
    deed: function (pv, draad) { return h.deed ? h.deed.toon(pv, draad).mail : []; },
    terug: async function (pv, draad, t) {   // dezelfde wegen als Terugdraaien in Socev deed
      if (t.soort === 'naar') return naarTerug({ draad: draad, naar: t.naar, postvak: pv });
      if (t.soort === 'exact' && h.ronde && pv === 'doktersmaten') return h.ronde.terug([t.id]);
      if (t.soort === 'lijst' && h.ronde && pv === 'doktersmaten') return h.ronde.overslaan(String(t.id), false);
      if (t.soort === 'post' && h.post) return h.post.terug(draad, t.id);
      if (t.soort === 'concept' && h.conceptWeg) return h.conceptWeg.weg(t.postvak || pv, String(t.id));
      return leeg;
    },
    ronde: function (draad) { const r = h.ronde ? h.ronde.draadRegel(draad) : null; return r && r.hoofd || null; },
    afspraak: gmailAfspraken ? { kijk: mailman.afspraakKijk, zet: mailman.afspraakZet } : null,
    kopAdres: async function (pv, id) { const m = await h.mail(pv, id); return m && String(m.id || '') === id ? gmailAdres(m.van) : null; },
    telAfzender: async function (pv, adres) { return (await h.zoek(pv, 'in:anywhere -in:spam -in:drafts newer_than:30d from:' + adres, 50, true)).filter(function (m) { return gmailAdres(m.van) === adres; }).length; },
    rondeStuur: function (l, ext) { return h.ronde ? h.ronde.stuur(l, ext) : leeg; } });
  const rij = require(path.join(__dirname, 'gmail-rij.js')).maak({ db: gmailOpdracht._db, fout: logError,
    doe: function (pv, draad, ber, o) { return h.ext().rijDoe(pv, draad, ber, o); },
    kijk: function (pv, draad) { return h.ext().kijkDraad(pv, draad); },
    opdracht: gmailOpdracht.rijStand, ruimte: gmailOpdracht.ruimte, kop: gmailKopVan,
    naarTerug: function (pv, draad, k) { const u = naarTerug({ draad: draad, naar: k, postvak: pv }); return u.status === 200 && !!u.j.ok; },
    na: function (pv) { if (h.lijst) h.lijst.vergeet(pv); } });
  gmailRijNu = { daad, rij, afspraken: gmailAfspraken };
  return gmailRijNu;
}
let gmailRijOp = 0;
function gmailRijTik() { if (!rolPrimair() || !gmailRijNu) return; gmailRijNu.rij.tik().catch(function (e) { logError('gmail-rij', e); }); if (Date.now() - gmailRijOp > 86400000) { gmailRijOp = Date.now(); try { gmailRijNu.rij.opruim(); gmailRijNu.daad.opruim(); } catch (e) { logError('gmail-rij', e); } } }
if (SERVER_ECHT) setInterval(gmailRijTik, 10000).unref();
// ── einde wv5109 ──
  return { gmailKopVan, gmailVakDelen, gmailVakDoenAan };
};
