'use strict';
// server-delen/gmail-voorstel.js — wv4963: het voorstel bij een mail in Gmail en het tekenen. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, appAgendaApi, facturenLuikBytes, facturenOpen, fs, logError, mailGesprekLees, mailman, path } = S;
  // via S.<naam> (bestaat pas later in server.js): gmailIsFactuur
// ── wv4963 (David 22-12-2026 13:43, "een knop die zich aanpast"): bron en lezen voor mail-voorstel.js (via mailvoorwerk.js) en de tekenmap ──────────────────
// Alleen lezen in Gmail (lees-luik). Tekenen: pdf-teken.js; Davids handtekening staat in de vault bij de contractgenerator (daar schrijft alleen claude).
// GMAIL_TEKEN_DIR: getekende kopie en beeld per opdracht, 14 dagen, leesrecht voor socev zodat de agent hem aan het concept kan hangen.
const GMAIL_TEKEN_DIR = process.env.GMAIL_TEKEN_DIR || '/opt/data/gmail-teken';
const HANDTEKENING = path.join(VAULT, '.claude', 'skills', 'huisartsenzorg-contractgenerator', 'assets', 'handtekeningen', 'schaap.png');
const DM_POSTVAK = 'gmail:groenhouten', DM_ADRESSEN = ['doktersmaten@hapleusden.nl', 'doktersmaten@hpgroenhouten.nl', 'd.schaap@gmail.com', 'dokterschaap@gmail.com'];
const { LOS_BEELD, adresUit } = fs.existsSync(path.join(__dirname, 'gmail-boekhouder.js')) ? require(path.join(__dirname, 'gmail-boekhouder.js')) : { LOS_BEELD: /^image\d{3}/i, adresUit: function () { return null; } };   // zonder het bestand start de pod gewoon; plaatjes in de opmaak zijn geen bijlage waar iets mee moet; wv5078: een foto van een iPhone (image0.jpeg) wel
const echteBijlagen = function (l) { return (Array.isArray(l) ? l : []).filter(function (b) { return b && typeof b.naam === 'string' && b.naam && !b.inline && !LOS_BEELD.test(b.naam); }).map(function (b) { return b.naam; }).slice(0, 20); };
const account = function (pv) { return pv === 'doktersmaten' ? { account: 'doktersmaten' } : {}; };
const gmailTeken = (function () {
  const p = path.join(__dirname, 'pdf-teken.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: GMAIL_TEKEN_DIR, handtekening: HANDTEKENING, fout: logError,
      haal: async function (pv, mail, naam) {
        const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: String(mail) }, naam ? { naam: naam } : {}, account(pv)));
        return naam ? r && r.bytes || null : r && r.json || null;
      },
      lezer: function (dir, map, pad) {   // alleen de gebruiker socev, alleen lezen, alleen dit ene stuk
        const f = require('child_process').execFileSync;
        f('setfacl', ['-m', 'u:socev:x', dir], { timeout: 5000, stdio: 'ignore' }); f('setfacl', ['-m', 'u:socev:rx', map], { timeout: 5000, stdio: 'ignore' }); f('setfacl', ['-m', 'u:socev:r', pad], { timeout: 5000, stdio: 'ignore' });
      } });
  } catch (e) { logError('gmail-teken', e); return null; }
})();
// ── wv5078 (het Socev-lint, stap 4): wat David eerder met een afzender deed (mail-gewoonte.js) en het vaste adres van de boekhouder (instellingen van Facturen) ──
function gmailEntiteiten() { const f = facturenOpen(); if (!f || !f.db) throw new Error('de instellingen van Facturen zijn niet te openen'); return f.db.prepare('SELECT sleutel, boekhoud_doel, boekhoud_route, afschrift_doel, actief FROM entiteit').all(); }
async function gmailZoekAlles(pv, q, max, heel) {   // heel = gooi liever dan iets te missen
    // het luik geeft er hooguit 25 of 50 tegelijk: dan verder vanaf de oudste; een halve lijst is geen lijst
  const uit = new Map(); let voor = '';
  for (let i = 0; i < 5; i++) {
    const j = await appAgendaApi(Object.assign({ actie: 'mail_zoeken', query: q + voor, max: max || 50 }, account(pv)), { timeoutMs: 60000 });
    if (!j || !Array.isArray(j.mails) || j.fout) throw new Error('lees-luik: zoeken mislukt');
    const n = uit.size; for (const m of j.mails) uit.set(String(m.id), m);
    const t = Math.min.apply(null, j.mails.map(function (m) { return Date.parse(m.datum || '') || Infinity; }));
    if (j.mails.length < 25) break;
    if (uit.size === n || !Number.isFinite(t) || i === 4) { if (heel) throw new Error('lees-luik: de lijst is niet compleet'); break; }
    voor = ' before:' + (Math.floor(t / 1000) + 1);
  }
  return Array.from(uit.values());
}
const POSTVAK_LOG = { prive: 'gmail:david', doktersmaten: DM_POSTVAK };
const gewoonteIo = {
  log: function (pv, sinds) { return mailman.postvakBerichten({ postvak: POSTVAK_LOG[pv], sinds: sinds }); }, zoek: function (pv, q) { return gmailZoekAlles(pv, q, 25, true); },   // bij 50 tegelijk valt het luik op drukke dagen om (gemeten 24-12-2026)
  boekhouders: function () { try { return Array.from(new Set(gmailEntiteiten().flatMap(function (r) { return [adresUit([r], r.sleutel)]; }).filter(Boolean))); } catch (e) { logError('mail-gewoonte', e); return []; } }
};
function prive(z) {
  const j = z.jev || {};
  return { postvak: 'prive', draad: z.draad, gmail_id: z.gmail_id, laatste: z.laatste, laag: z.laag, reden: z.reden, stroom: z.stroom, afgehandeld: z.afgehandeld, beantwoord: z.beantwoord, inbox: z.inbox, afmeld: z.afmeld, bijlage: z.bijlage === true, ics: z.ics === true,
    actie: typeof j.actie_anders === 'number' ? j.actie_anders : typeof j.actie === 'number' ? j.actie : null, injectie: Math.max(Number(j.injectie) || 0, Number(j.aan_ai) || 0),
    vanzelf: z.laag !== 'socev' ? null : z.reden === 'facturen' ? 'Facturen' : z.reden === 'second_brain' ? 'Brain' : null };
}
// Doktersmaten heeft geen zaken: het gesprek uit het MailMan-logboek (nieuwste binnengekomen bericht, en of de praktijk daarna al antwoordde)
function dmZaak(l) {
  const echt = l.filter(function (b) { return !b.concept; }), inn = echt.filter(function (b) { return !b.uit; }), n = inn[inn.length - 1], u = echt.filter(function (b) { return b.uit; }).pop();
  if (!n) return null;
  return { postvak: 'doktersmaten', draad: n.draad, gmail_id: n.gmail_id, laatste: n.ontvangen, laag: null, reden: n.reden, stroom: n.stroom, afgehandeld: null, beantwoord: u ? u.ontvangen : null, inbox: n.labels.includes('INBOX') ? 'ja' : 'nee', afmeld: n.afmeld,
    actie: n.actie, injectie: l.reduce(function (m, b) { return Math.max(m, b.injectie || 0); }, 0), vanzelf: n.stroom === 'intake' ? 'Brain' : null,
    bijlage: n.bijlagen.some(function (m) { return /pdf|xml|officedocument|msword|octet-stream/i.test(m) || (n.stroom === 'factuur' && /^image\//i.test(m)); }) };
}
async function gesprek(pv, draad) {
  if (pv === 'prive') {
    const g = await mailGesprekLees(draad);
    return { berichten: g.berichten.map(function (b) { const l = Array.isArray(b.labels) ? b.labels : []; return { id: b.id, van: b.van, aan: b.aan, cc: b.cc, datum: b.datum, onderwerp: b.onderwerp, tekst: b.tekst || '', eigen: l.includes('SENT'), concept: l.includes('DRAFT'), bijlagen: echteBijlagen(b.bijlagen) }; }) };
  }
  const log = mailman.postvakBerichten({ postvak: DM_POSTVAK, draad: draad }).filter(function (b) { return !b.concept; }).slice(-3), uit = [];
  for (const b of log) {
    const m = await appAgendaApi({ actie: 'mail_lezen', id: b.gmail_id, account: 'doktersmaten' }, { timeoutMs: 30000 });
    if (!m || typeof m !== 'object' || String(m.id || '') !== b.gmail_id) throw new Error('lees-luik gaf de mail niet');
    const l = b.bijlagen.length ? await facturenLuikBytes({ actie: 'mail_bijlage', id: b.gmail_id, account: 'doktersmaten' }) : null;
    uit.push({ id: b.gmail_id, van: m.van, aan: m.aan, cc: '', datum: m.datum_lokaal || m.datum, onderwerp: m.onderwerp, tekst: m.tekst || '', eigen: b.uit || DM_ADRESSEN.includes(b.afzender), concept: false, bijlagen: echteBijlagen(l && l.json && l.json.bijlagen) });
  }
  return { berichten: uit };
}
// wv5107: het begin van de eerste twee bijlagen als tekst (mail-stuk.js), voor een mail die zelf weinig zegt. Hooguit 12 s; wat er dan niet is, ontbreekt gewoon. Een uitnodiging heet bij het luik soms attachment_0.
const stukLezer = fs.existsSync(path.join(__dirname, 'mail-stuk.js')) && fs.existsSync(path.join(__dirname, 'mail-ics.js')) ? require(path.join(__dirname, 'mail-stuk.js')).stukTekst : null;
async function stukBytes(pv, id, naam) {
  const haal = async function (n) { try { const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: String(id), naam: n }, account(pv))); return r && r.bytes || null; } catch (e) { return null; } };
  return await haal(naam) || (/\.ics$/i.test(naam) ? haal('attachment_0') : null);
}
async function stukken(pv, b, o) {
  if (!stukLezer) return [];
  const uit = [], werk = Promise.all(b.bijlagen.slice(0, 2).map(async function (naam, i) { const buf = await stukBytes(pv, b.id, naam), t = buf ? await stukLezer(naam, buf, o) : ''; if (t) uit[i] = { naam: naam, tekst: t }; }));
  let tm; await Promise.race([werk, new Promise(function (k) { tm = setTimeout(k, 12000); })]); clearTimeout(tm);
  return uit.filter(Boolean);
}
const gmailVoorstelIo = !mailman || typeof mailman.voorwerkBron !== 'function' || typeof mailman.postvakBerichten !== 'function' || !fs.existsSync(path.join(__dirname, 'mail-voorstel.js')) ? null : {
  aan: function () { try { const j = JSON.parse(fs.readFileSync(path.join(S.MAILMAN_DIR, 'voorwerk.json'), 'utf8')); return !!j && j.voorstel !== false; } catch (e) { return false; } },
  lijst: function (sinds) {
    const per = new Map();
    for (const b of mailman.postvakBerichten({ postvak: DM_POSTVAK, sinds: sinds })) { if (!per.has(b.draad)) per.set(b.draad, []); per.get(b.draad).push(b); }
    return mailman.voorwerkBron({ sinds: sinds }).map(prive).concat(Array.from(per.values()).map(dmZaak).filter(Boolean));
  },
  zaak: function (pv, draad) {
    if (pv === 'doktersmaten') return dmZaak(mailman.postvakBerichten({ postvak: DM_POSTVAK, draad: draad }));
    const z = mailman.voorwerkBron({ draad: draad })[0]; return z ? prive(z) : null;
  },
  gesprek: gesprek, gewoonteIo: gewoonteIo, stukken: stukken,
  factuur: function (draad) { return typeof S.gmailIsFactuur === 'function' ? S.gmailIsFactuur(draad) : false; },
  // Alleen Doktersmaten (privé leest het hele gesprek): zoekt in Gmail zelf op onderwerp vanaf het bekende bericht. Dat bericht moet er zelf bij zitten, anders is de zoekvraag niet te vertrouwen.
  nieuwerBericht: async function (pv, draad, id) {
    const b = mailman.postvakBerichten({ postvak: DM_POSTVAK, draad: draad }).find(function (x) { return x.gmail_id === id; });
    const t = b && Math.floor(Date.parse(b.ontvangen) / 1000), w = String(b && b.onderwerp || '').replace(/^(?:\s*(?:re|fwd?|antw|aw|doorst)\s*:)+/i, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!t || !w.length) throw new Error('bericht of onderwerp onbekend');
    const j = await appAgendaApi({ actie: 'mail_zoeken', account: 'doktersmaten', query: 'subject:(' + w.join(' ') + ') after:' + (t - 60) + ' in:anywhere', max: 25 }, { timeoutMs: 40000 });
    const l = j && Array.isArray(j.mails) ? j.mails : null;
    if (!l || l.length >= 25 || !l.some(function (m) { return m && String(m.id) === id; })) throw new Error('zoeken in Doktersmaten gaf geen zeker antwoord');
    return l.some(function (m) { const lab = Array.isArray(m.labels) ? m.labels : []; return String(m.thread_id) === draad && String(m.id) !== id && !['SENT', 'DRAFT', 'TRASH', 'SPAM'].some(function (x) { return lab.includes(x); }) && Date.parse(m.datum || '') >= t * 1000 - 1000; });
  },
  tekenPlek: function (pv, mail, naam) { return gmailTeken ? gmailTeken.plek(pv, mail, naam) : Promise.resolve({ ok: false, reden: 'tekenen ontbreekt' }); }
};
// ── einde wv4963 ──
  return { gmailTeken, gmailVoorstelIo, gmailZoekAlles, gmailEntiteiten };
};
