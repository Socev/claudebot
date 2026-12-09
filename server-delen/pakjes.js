'use strict';
// server-delen/pakjes.js — uit server.js geknipt (regels 34655–34931 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { MAILMAN_DIR, POT_AF_MAILWF, SERVER_ECHT, appAgendaApi, appLeesStreng, appSbRpc, appSchrijfJson, appSha, appStaat, appStuur, appTeller, appWebhookUrl, appWeiger, berichtFout, berichtIntern, fs, logError, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, shopper, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bankNuKort, nu
// ── OVIS Pakjes (wv2593, 6-11-2026; idee 33, ontwerp vault "01_Ontwikkeling/Pakjes-tracker - ontwerp (6-11-2026).md") ──
// WAAROM. David (6-11): "Pakjes tracker? DHL, PostNL, etc etc" en "ga daar nu maar volgas op": alle lopende zendingen op één plek in de app.
// HOE. Een eigen ronde die MEELEEST, zonder MailMan of Gmail te wijzigen: kandidaten uit mailman.sqlite (tabel besluit, alleen lezen: id,
// ontvangen, afzender, onderwerp van de laatste 21 dagen in gmail:david), een nieuwe kandidaat via het lees-luik (mail_lezen, alleen lezen),
// pakjes.js herkent met vaste regels per vervoerder en volgt DHL, PostNL en GLS op hun openbare volgpagina (geen login of sleutel). Opslag
// PAKJES_DIR (eigen sqlite + config met postcodes, 0600). Ronde elke 15 min tussen 06:30 en 23:00, alleen de primaire kant; hooguit 20
// mails en 25 volgvragen per ronde. Log en /health alleen aantallen: nooit een code, winkel, postcode of adres.
// Routes achter de app-sessie: GET /app/pakjes (lopend, eerder, verwacht uit Shopper), POST /app/pakjes/ververs (nu een ronde, 6/uur),
// POST /app/pakjes/<id>/verberg {verborgen, samen?} (naar Eerder of terug; 60/uur). Ontbreekt pakjes.js in de release: 404 en aan=false.
// wv3062 (14-11): POST /app/pakjes/<id>/geleverd {geleverd, samen?} (David zet het zelf op bezorgd of draait dat terug; 60/uur); de lijst geeft
// per pakje zonder omschrijving het mailonderwerp (pakjesOnderwerpen, alleen lezen uit mailman.sqlite), het afleveradres en de tussenstand uit de mail.
const PAKJES_DIR = serverPad('pakjes', process.env.PAKJES_DIR, '/opt/data/pakjes', serverProefDeel('pakjes'));
const pakjes = (function () {
  const p = path.join(__dirname, 'pakjes.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ dir: PAKJES_DIR }); } catch (e) { logError('pakjes', e); return null; }
})();
function pakjesInfo() { if (!pakjes) return { aan: false }; try { return Object.assign({}, pakjes.info(), { seintjes: typeof pakjesSeintjeStand === 'undefined' ? null : Object.assign({ aan: !!PAKJES_SEINTJE }, pakjesSeintjeStand) }); } catch (e) { return { aan: true, fout: true }; } }   // wv4154: seintjes
// kandidaten: alleen de kopvelden die MailMan al bewaarde (laatste 21 dagen, privé-Gmail)
function pakjesKandidaten() {
  const f = path.join(MAILMAN_DIR, 'mailman.' + 'sqlite');
  if (!fs.existsSync(f)) return [];
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(f, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 3000;');
    return db.prepare("SELECT gmail_id, ontvangen, afzender_domein, onderwerp FROM besluit WHERE postvak = 'gmail:david' AND ontvangen >= ? ORDER BY ontvangen LIMIT 2000")
      .all(new Date(Date.now() - 21 * 86400000).toISOString());
  } finally { db.close(); }
}
// wv3062: onderwerp en afzenderdomein van de mails van de pakjes zonder omschrijving, voor op de kaart (alleen lezen, niets bewaard; de lijst gaat
// stil door zonder onderwerp als mailman.sqlite weg, op slot of kapot is). Nooit in een log.
function pakjesOnderwerpen(ids) {
  const uit = new Map();
  const f = path.join(MAILMAN_DIR, 'mailman.' + 'sqlite');
  if (!ids || !ids.length || !fs.existsSync(f)) return uit;
  const { DatabaseSync } = require('node:sqlite');
  let db = null;
  try {
    db = new DatabaseSync(f, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 500;');
    for (let i = 0; i < ids.length; i += 400) {
      const deel = ids.slice(i, i + 400).map(String);
      db.prepare("SELECT gmail_id, afzender_domein, onderwerp FROM besluit WHERE postvak = 'gmail:david' AND gmail_id IN (" + deel.map(function () { return '?'; }).join(',') + ')')
        .all(...deel).forEach(function (r) { if (r.onderwerp) uit.set(String(r.gmail_id), { onderwerp: r.onderwerp, domein: r.afzender_domein }); });
    }
  } catch (e) { logError('pakjes-onderwerp', new Error('mailman.sqlite niet te lezen')); return new Map(); }
  finally { if (db) { try { db.close(); } catch (e) { /* niets */ } } }
  return uit;
}
async function pakjesLees(id) {
  const j = await appAgendaApi({ actie: 'mail_lezen', id: String(id) });
  if (!j || typeof j !== 'object' || j.fout || typeof j.tekst !== 'string') return null;
  return { van: j.van, onderwerp: j.onderwerp, tekst: j.tekst, datum: j.datum };
}
// alleen de vaste https-adressen die pakjes.js bouwt; geen redirect volgen, hooguit 1 MB, alleen json
// wv3078: GOFO (www.gofo.com, POST met de code als json-body) en Dragonfly (dragonflyshipping.nl), gemeten 14-11-2026; POST alleen naar PAKJES_POST
const PAKJES_HOSTS = ['my.dhlecommerce.nl', 'jouw.postnl.nl', 'gls-group.com', 'www.gofo.com', 'dragonflyshipping.nl'];
const PAKJES_POST = ['www.gofo.com'];
async function pakjesHaal(url, body) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || PAKJES_HOSTS.indexOf(u.hostname) < 0) throw new Error('host niet toegestaan');
  if (body !== undefined && PAKJES_POST.indexOf(u.hostname) < 0) throw new Error('post niet toegestaan');
  const kop = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', accept: 'application/json, text/plain, */*' };
  if (body !== undefined) kop['content-type'] = 'application/json';
  const r = await fetch(u, Object.assign({ headers: kop, redirect: 'manual', signal: AbortSignal.timeout(15000) }, body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {}));
  const t = await r.text();
  let j = null;
  if (t.length <= 1024 * 1024) { try { j = JSON.parse(t); } catch (e) { j = null; } }
  return { status: r.status, json: j };
}
let pakjesBezig = null;
async function pakjesRonde(o) {
  if (!pakjes) return { ok: false, fout: 'pakjes ontbreekt' };
  if (pakjesBezig) return pakjesBezig;
  pakjesBezig = (async function () {
    const begin = Date.now();
    let k = [];
    try { k = pakjesKandidaten(); } catch (e) { logError('pakjes-kandidaten', e); k = []; }
    const r = await pakjes.ronde({ kandidaten: k, lees: pakjesLees, haal: pakjesHaal, dwing: !!(o && o.dwing), max: 20 });
    schrijfLog(S.nu() + ' pakjes ' + velden({ bron: (o && o.bron) || 'klok', ok: r.ok, kandidaten: r.kandidaten, gelezen: r.gelezen, herkend: r.herkend, lees_fout: r.lees_fout || undefined,
      gevolgd: r.gevolgd, volg_onbekend: r.volg_onbekend || undefined, volg_fout: r.volg_fout || undefined, ms: Date.now() - begin }));
    return r;
  })();
  try { return await pakjesBezig; } finally { pakjesBezig = null; }
}
function pakjesTik() {
  if (!pakjes || !SERVER_ECHT || !rolPrimair()) return;
  const hm = new Date().toLocaleTimeString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
  if (hm < '06:30' || hm > '23:00') return;
  pakjesRonde({ bron: 'klok' }).then(function () { return pakjesKaartRonde(); }).catch(function (e) { logError('pakjes-ronde', e); })   // wv4147: kaarten na de ronde, eens per uur
    .then(function () { return pakjesSeintjeRonde(); }).catch(function (e) { logError('pakjes-seintje', e); });   // wv4154: seintjes na de ronde
}
// ── wv4154 (besluitenpagina nr 158 = 2C58, David Ja 25-11-2026 22:13): per pakje hooguit twee seintjes (tijdvak bekend, aangekomen) ──
// pakjes-seintje.js (puur) kiest de regels uit dezelfde lijst als de app; alleen 07–22 u (daarbuiten wacht het), nooit dubbel (staat per
// pakje-id en samen_id in PAKJES_DIR/seintjes.json, 0600, alleen id's en tijden). Volgorde (Codex MOET 1+3): nieuwe staat eerst
// wegschrijven (lukt dat niet: niets sturen), dan één bericht in het hoofdgesprek (bron pakjes, soort dag = met seintje); mislukt dat,
// dan de oude staat terug (volgende ronde opnieuw). Log en /health: alleen aantallen.
const PAKJES_SEINTJE = (function () { try { return require(path.join(__dirname, 'pakjes-seintje.js')); } catch (e) { logError('pakjes-seintje', e); return null; } })();
const PAKJES_SEINTJE_STAAT = path.join(PAKJES_DIR, 'seintjes.json');
const pakjesSeintjeStand = { laatste: null, verstuurd: 0, laatste_fout: null, nulpunt: null };
let pakjesSeintjeBezig = false;
async function pakjesSeintjeRonde(o) {
  if (!pakjes || !PAKJES_SEINTJE || pakjesSeintjeBezig) return { ok: false };
  const x = o || {};
  pakjesSeintjeBezig = true;
  try {
    const nuMs = x.nu || Date.now();
    const u = pakjes.lijst(pakjesGekocht(), null);
    if (!u || !u.body || !Array.isArray(u.body.lopend)) throw new Error('pakjeslijst niet te lezen');
    const oud = appLeesStreng(PAKJES_SEINTJE_STAAT, PAKJES_SEINTJE.leeg());   // onleesbaar = gooit: nooit over een kapotte staat heen schrijven
    const p = PAKJES_SEINTJE.plan({ body: u.body, staat: oud, nu: nuMs });
    appSchrijfJson(PAKJES_SEINTJE_STAAT, p.staat);
    if (p.nulpunt !== undefined) pakjesSeintjeStand.nulpunt = new Date(nuMs).toISOString();
    if (!p.regels.length) return { ok: true, regels: 0, nulpunt: p.nulpunt, buiten_uren: p.buiten_uren };
    const r = await (x.bericht || berichtIntern)({ kanaal: 'hoofd', bron: 'pakjes', klasse: 'normaal', soort: 'dag', tekst: PAKJES_SEINTJE.tekst(p.regels),
      sleutel: PAKJES_SEINTJE.sleutel(p.regels, appSha) });
    if (!r || r.status !== 200) {
      try { appSchrijfJson(PAKJES_SEINTJE_STAAT, oud); } catch (e) { logError('pakjes-seintje', new Error('oude staat niet terug te zetten; dit seintje valt weg')); }
      throw berichtFout(r);
    }
    pakjesSeintjeStand.laatste = new Date(nuMs).toISOString();
    pakjesSeintjeStand.verstuurd += p.regels.length;
    pakjesSeintjeStand.laatste_fout = null;
    schrijfLog(S.nu() + ' pakjes-seintje ' + velden({ regels: p.regels.length, tijdvak: p.regels.filter(function (g) { return g.soort === 'tijdvak'; }).length }));
    return { ok: true, regels: p.regels.length };
  } catch (e) {
    pakjesSeintjeStand.laatste_fout = { op: new Date().toISOString(), reden: String(e && (e.code || e.message) || e).replace(/[^\p{L}\p{N} ._:()-]/gu, ' ').slice(0, 80) };
    throw e;
  } finally { pakjesSeintjeBezig = false; }
}
if (pakjes && SERVER_ECHT) { setTimeout(pakjesTik, 90000).unref(); setInterval(pakjesTik, 15 * 60000).unref(); }
// gekochte zoektochten uit Shopper (wens, winkel, datum): een berekende koppeling, er wordt niets geschreven
function pakjesGekocht() {
  try {
    if (typeof shopper === 'undefined' || !shopper) return [];
    const l = shopper.lijst();
    return (l && l.body && Array.isArray(l.body.zoektochten) ? l.body.zoektochten : []).filter(function (z) { return z.status === 'gekocht' && z.gekocht; })
      .map(function (z) { return { id: z.id, wens: z.wens, winkel: z.gekocht.winkel, datum: z.gekocht.datum }; });
  } catch (e) { return []; }
}
appStaat.tellers.pakjes = [];
appStaat.tellers.pakjes_ververs = [];
appStaat.tellers.pakjes_verberg = [];
appStaat.tellers.pakjes_geleverd = [];
appStaat.tellers.pakjes_concept = [];   // wv4147
async function appPakjes(req, res, a, route, d) {
  if (!pakjes) return appWeiger(res, 404, 'Pakjes zit niet in deze versie van de pod', 'pakjes ontbreekt');
  if (!appTeller('pakjes', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens pakjes');
  let u, m = null, soort = 'onbekend';
  try {
    if (route === 'GET /app/pakjes') { soort = 'lijst'; u = pakjes.lijst(pakjesGekocht(), pakjesOnderwerpen); }
    else if (route === 'POST /app/pakjes/ververs') {
      soort = 'ververs';
      if (!appTeller('pakjes_ververs', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 6)', 'grens pakjes ververs');
      const r = await Promise.race([pakjesRonde({ dwing: true, bron: 'app' }), new Promise(function (ok) { setTimeout(function () { ok({ ok: true, loopt: true }); }, 25000).unref(); })]);
      u = pakjes.lijst(pakjesGekocht(), pakjesOnderwerpen);
      u.body.ververs = { ok: !!r.ok, loopt: !!r.loopt, gelezen: r.gelezen || 0, gevolgd: r.gevolgd || 0, volg_fout: r.volg_fout || 0 };
    }
    else if ((m = /^POST \/app\/pakjes\/([^/]*)\/verberg$/.exec(route))) {
      soort = 'verberg';
      if (!appTeller('pakjes_verberg', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens pakjes verberg');
      u = pakjes.verberg(m[1], d);
    }
    else if ((m = /^POST \/app\/pakjes\/([^/]*)\/mailconcept$/.exec(route))) {   // wv4147 (2C89 e): mailconcept aan de winkel (David verstuurt)
      soort = 'mailconcept';
      if (!appTeller('pakjes_concept', 6, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 6)', 'grens pakjes concept');
      u = await pakjesMailconcept(m[1], d && d.samen);
    }
    else if ((m = /^POST \/app\/pakjes\/([^/]*)\/geleverd$/.exec(route))) {   // wv3062: "Is geleverd" (en terug)
      soort = 'geleverd';
      if (!appTeller('pakjes_geleverd', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens pakjes geleverd');
      u = typeof pakjes.geleverd === 'function' ? pakjes.geleverd(m[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } };
    }
    else u = { status: 404, body: { ok: false, fout: 'onbekend' } };
  } catch (e) { logError('pakjes', e); return appWeiger(res, 503, 'Pakjes kon de lijst nu niet lezen; probeer het zo opnieuw', 'pakjes fout'); }
  if (soort === 'lijst' && u.status === 200) res._app.stil = true;
  else res._app.reden = 'pakjes ' + soort + (m ? ' ' + (/^[0-9a-f]{12}$/.test(m[1]) ? m[1] : 'ongeldig') : '') + ' ' + u.status;
  return appStuur(res, u.status, u.body);
}
// wv4147 (besluitenpagina nr 189 = 2C89 e, David Ja 25-11-2026 22:13): "Mailconcept aan de winkel" bij een pakje onder Vraagt aandacht.
// De pod zoekt bij het pakje (en de samengevoegde rij) de jongste mail van de winkel (geen vervoerder, geen no-reply-adres; mailman.sqlite
// alleen lezen: afzender, draad, onderwerp) en zet via het mailluik (AI - Mailconcept naar Gmail, zelfde webhook als Bandjes en POT) een CONCEPT
// in die draad aan dat adres. Vaste tekst met winkel, bestelnummer, besteldag, verwachte dag en volgcode; geen mailtekst uit de bron. David
// leest na en verstuurt. Eén per pakje per 24 uur (pakjes.conceptBron/conceptGezet), 6 per uur. Log: alleen het pakje-id en de uitkomst.
const PAKJES_NOREPLY = /^(no-?reply|do-?not-?reply|donotreply|noreply[-.+_]|mailer-daemon|bounce|notifications?@|notificatie|nieuwsbrief|newsletter)/i;
function pakjesWinkelMail(mails) {
  const f = path.join(MAILMAN_DIR, 'mailman.' + 'sqlite');
  if (!mails.length || !fs.existsSync(f)) return null;
  const P = require(path.join(__dirname, 'pakjes.js'));
  const { DatabaseSync } = require('node:sqlite');
  let db = null;
  try {
    db = new DatabaseSync(f, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 500;');
    const q = db.prepare("SELECT afzender, afzender_domein, thread_id, onderwerp, ontvangen FROM besluit WHERE postvak = 'gmail:david' AND gmail_id = ?");
    const r = mails.slice(0, 40).map(function (x) { return q.get(String(x.gmail_id)); }).filter(function (x) {
      return x && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(String(x.afzender || '')) && !P.isVervoerderDomein(x.afzender_domein);
    }).sort(function (a, b) { return String(a.ontvangen || '') < String(b.ontvangen || '') ? 1 : -1; });
    if (!r.length) return { geen: true };
    const goed = r.find(function (x) { return !PAKJES_NOREPLY.test(String(x.afzender)); });
    return goed ? { aan: String(goed.afzender), thread_id: goed.thread_id ? String(goed.thread_id) : null, onderwerp: goed.onderwerp || null } : { noreply: true };
  } catch (e) { logError('pakjes-concept', new Error('mailman.sqlite niet te lezen')); return null; }
  finally { if (db) { try { db.close(); } catch (e) { /* niets */ } } }
}
function pakjesDagTekst(dag) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dag || ''))) return null;
  return new Intl.DateTimeFormat('nl-NL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(dag + 'T12:00:00Z'));
}
function pakjesConceptTekst(b) {
  const eerste = b.eerste ? new Date(b.eerste).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) : null;
  const regels = ['Goedendag,', ''];
  regels.push('Op ' + (pakjesDagTekst(eerste) || 'een eerdere datum') + ' kreeg ik van jullie bericht over mijn bestelling' + (b.bestelnr ? ' (bestelnummer ' + b.bestelnr + ')' : '') + '. '
    + (b.verwacht_dag ? 'Het pakket zou op ' + pakjesDagTekst(b.verwacht_dag) + ' bezorgd worden, maar het is nog niet aangekomen.' : 'Het pakket is nog niet aangekomen en ik heb er sindsdien niets meer over gehoord.')
    + (b.code ? ' De volgcode' + (b.vervoerder && b.vervoerder !== 'Nog geen bezorger' && b.vervoerder !== 'Anders' ? ' bij ' + b.vervoerder : '') + ' is ' + b.code + '.' : ''));
  regels.push('', 'Kunnen jullie nagaan waar het pakket is en mij laten weten wanneer het komt?', '', 'Met vriendelijke groet,', '', 'David Schaap');
  return regels.join('\n');
}
async function pakjesMailconcept(id, samen) {
  const c = pakjes.conceptBron(id, samen);
  if (c.status !== 200) return c;
  const w = pakjesWinkelMail(c.bron.mails);
  if (!w) return { status: 503, body: { ok: false, fout: 'De mail van de winkel is nu niet te lezen; probeer het zo opnieuw.' } };
  if (w.geen) return { status: 422, body: { ok: false, fout: 'Bij dit pakje is geen mail van de winkel zelf; alleen van de bezorger. Zoek het contactadres op de site van de winkel.' } };
  if (w.noreply) return { status: 422, body: { ok: false, fout: 'De winkel mailde vanaf een adres dat geen antwoord leest (no-reply). Zoek het contactadres op de site van de winkel.' } };
  const geheim = process.env.N8N_WEBHOOK_MAILCONCEPT;
  if (!geheim || typeof appWebhookUrl !== 'function') return { status: 503, body: { ok: false, fout: 'Het mailluik is op de pod niet ingericht.' } };
  const ond = String(w.onderwerp || '').replace(/^\s*((re|fw|fwd|aw|antw)\s*:\s*)+/i, '').replace(/[\r\n]+/g, ' ').trim();
  const onderwerp = (ond ? 'Re: ' + ond : 'Vraag over mijn bestelling' + (c.bron.bestelnr ? ' ' + c.bron.bestelnr : '')).slice(0, 150);
  const body = JSON.stringify(Object.assign({ secret: geheim, aan: w.aan, onderwerp: onderwerp, bericht: pakjesConceptTekst(c.bron) }, w.thread_id ? { thread_id: w.thread_id } : {}));
  for (let poging = 0; poging < 2; poging++) {
    let url;
    try { url = await appWebhookUrl(POT_AF_MAILWF, null, 'pakjesMailUrl', poging > 0); } catch (e) { return { status: 503, body: { ok: false, fout: 'Het mailluik is niet te vinden.' } }; }
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: body, signal: AbortSignal.timeout(25000) }); }
    catch (e) { schrijfLog(S.nu() + ' pakjes concept ' + velden({ pakje: id, uit: 'geen antwoord' })); return { status: 504, body: { ok: false, onzeker: true, fout: 'Geen antwoord van het mailluik. Kijk in Gmail bij Concepten of het er toch staat voor je het opnieuw probeert.' } }; }
    if (r.status === 404 && poging === 0) { try { await r.arrayBuffer(); } catch (e) {} continue; }
    if (r.status === 409) { try { await r.arrayBuffer(); } catch (e) {} pakjes.conceptGezet(c.bron.ids); return { status: 409, body: { ok: false, al: true, fout: 'In deze mailwisseling met de winkel staat al een concept in Gmail (bij Concepten).' } }; }
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok !== true || typeof j.concept_id !== 'string') {
      schrijfLog(S.nu() + ' pakjes concept ' + velden({ pakje: id, uit: 'http ' + r.status }));
      return { status: 502, body: { ok: false, fout: r.status === 400 || r.status === 401 || r.status === 403 ? 'Het mailluik weigerde het concept.' : 'Het mailluik gaf geen bevestiging; kijk in Gmail bij Concepten.' } };
    }
    pakjes.conceptGezet(c.bron.ids);
    schrijfLog(S.nu() + ' pakjes concept ' + velden({ pakje: id, uit: 'klaar', draad: !!w.thread_id }));
    return { status: 200, body: { ok: true, concept: true, in_draad: !!w.thread_id } };
  }
  return { status: 503, body: { ok: false, fout: 'Het mailluik is niet te vinden.' } };
}
// wv4147 (2C89 e): eens per uur na de pakjesronde de Voor jou-kaarten voor pakjes die een week onder Vraagt aandacht staan (pakjes.kaartPlan);
// alleen op de primaire kant; een fout raakt de ronde niet. Log: alleen aantallen.
const pakjesKaartStaat = { laatst: 0, bezig: false };
async function pakjesKaartRonde(o) {
  if (!pakjes || !rolPrimair() || pakjesKaartStaat.bezig) return null;
  if (!(o && o.dwing) && Date.now() - pakjesKaartStaat.laatst < 55 * 60000) return null;
  pakjesKaartStaat.bezig = true; pakjesKaartStaat.laatst = Date.now();
  const uit = { gezet: 0, dicht: 0, fouten: 0 };
  try {
    const P = require(path.join(__dirname, 'pakjes.js'));
    if (typeof P.kaartPlan !== 'function') return null;
    const l = pakjes.lijst(pakjesGekocht(), pakjesOnderwerpen);
    if (!l || !l.body || !Array.isArray(l.body.aandacht)) throw new Error('pakjeslijst onleesbaar');
    const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: true });
    if (!j || !Array.isArray(j.punten)) throw new Error('kaartenlijst onleesbaar');
    const pl = P.kaartPlan({ aandacht: l.body.aandacht, punten: j.punten.map(function (p) { return { sleutel: p.sleutel, status: p.status, gesloten_door: p.gesloten_door }; }), nu: Date.now(), nuKort: S.bankNuKort() });
    for (const k of pl.zet) { try { const r = await appSbRpc('mk_voor_jou_zet', { p: k }); if (r && r.sleutel) uit.gezet++; else uit.fouten++; } catch (e) { uit.fouten++; logError('pakjes-kaart', e); } }
    for (const k of pl.dicht) {
      try { const r = await appSbRpc('mk_voor_jou_status', { p_sleutel: k.sleutel, p_van: k.van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: k.bewijs, p_reden: 'pakjes-kaart: pakje vraagt geen aandacht meer' }); if (r && r.ok === true) uit.dicht++; else uit.fouten++; }
      catch (e) { uit.fouten++; logError('pakjes-kaart', e); }
    }
    if (uit.gezet || uit.dicht) appStaat.vjCache = null;
    if (uit.gezet || uit.dicht || uit.fouten) schrijfLog(S.nu() + ' pakjes kaarten ' + velden(uit));
    return uit;
  } catch (e) { logError('pakjes-kaart', e); return null; }
  finally { pakjesKaartStaat.bezig = false; }
}
// ── einde OVIS Pakjes ──
  return { appPakjes, pakjes, pakjesGekocht, pakjesInfo, pakjesOnderwerpen };
};
