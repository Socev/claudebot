'use strict';
// server-delen/bijlagefilter-outlook-bijlagen-werk.js — uit server.js geknipt (regels 23325–23453 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAgendaApi, appStaat, appStudioCtx, appStuur, appTeller, appWeiger, berichtGeheimOk, fs, logError, mailIntakeStukken, mailVoorwerkAan, mailman, mailmanIntakeOpen, path, reqLogExtra, reqPath, rolPrimair, spawn } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): mailVoorwerk
// ── wv4501: bijlagefilter voor Outlook-bijlagen van de werk-pc (2-12-2026) ─────────────────────────────────────────
// De werk-pc stuurt bijlagen uit de offline-cache van de nieuwe Outlook naar n8n /outlook-bijlage (bron pc, zonder tekst).
// n8n laat ze hier lezen door bijlage-filter.py (pdftotext / Office-XML) en vertrouwt alleen deze uitslag (soort, sha256, tekst).
// wv4516 (David 2-12: "nooit filteren"): geen inhoudsfilter meer (scan, foto, weinig tekst, lang = gewoon door; Intake leest
// en labelt); alleen technisch: echt pdf/docx/xlsx/jpg/png, niet leeg, <= 11 MB. POST /outlook-bijlage/filter
// {secret (pod-geheim, n8n-credential body-secret), naam, bytes_b64} → {ok, door, reden, soort, tekst, sha256, filter}.
// Bytes alleen in het geheugen en op /dev/shm in het kindproces; in api.log alleen door/weg + redencode; nooit naam of tekst.
const BIJLAGE_FILTER_MAX = 16 * 1024 * 1024, BIJLAGE_FILTER_B64_MAX = Math.ceil(11 * 1024 * 1024 / 3) * 4 + 4;
let bijlageFilterBezig = 0;
function bijlageFilterIsPad(req) { return reqPath(req) === '/outlook-bijlage/filter'; }
function bijlageFilterRoute(req, res) {
  const stuur = function (status, obj) { try { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(obj)); } catch (e) { /* verbinding weg */ } };
  if (req.method !== 'POST') { req.resume(); return stuur(404, { ok: false, fout: 'onbekend' }); }
  if (!rolPrimair()) { req.resume(); return stuur(503, { ok: false, fout: 'niet de actieve kant' }); }
  const delen = []; let n = 0, te = false;
  req.on('data', function (c) { if (te) return; n += c.length; if (n > BIJLAGE_FILTER_MAX) { te = true; delen.length = 0; return; } delen.push(c); });
  req.on('error', function () {});
  req.on('end', function () {
    if (te) return stuur(413, { ok: false, fout: 'te groot' });
    let d = null;
    try { d = JSON.parse(Buffer.concat(delen).toString('utf8') || '{}'); } catch (e) { d = null; }   // nooit e.message loggen
    delen.length = 0;
    if (!d || typeof d !== 'object') return stuur(400, { ok: false, fout: 'geen json' });
    if (!berichtGeheimOk(d)) return stuur(401, { ok: false, fout: 'sleutel' });
    delete d.secret;
    if (typeof d.naam !== 'string' || !d.naam.trim() || d.naam.length > 300) return stuur(400, { ok: false, fout: 'vorm naam' });
    if (typeof d.bytes_b64 !== 'string' || !d.bytes_b64 || d.bytes_b64.length > BIJLAGE_FILTER_B64_MAX) return stuur(400, { ok: false, fout: 'vorm bytes' });
    // review ZOU 1: de plek pas hier reserveren (vlak vóór het kindproces), anders lopen gelijktijdige verzoeken erlangs
    if (bijlageFilterBezig >= 2) { reqLogExtra(res, { bijlage_filter: 'bezig' }); return stuur(429, { ok: false, fout: 'bezig' }); }
    // review MOET 2/3: de werkmap staat op /dev/shm (tmpfs; zonder tmpfs geen filter) en wordt hier opgeruimd, ook als het
    // kindproces op de time-out wordt gedood
    // /dev/shm is klein (64 MB, ook Chromium gebruikt hem): te weinig ruimte = storing (503), geen weigering van de bijlage
    try { const v = fs.statfsSync('/dev/shm'); if (v.bavail * v.bsize < d.bytes_b64.length * 2 + 8 * 1024 * 1024) { reqLogExtra(res, { bijlage_filter: 'tmpfs vol' }); return stuur(503, { ok: false, fout: 'tmpfs vol' }); } } catch (e) { return stuur(503, { ok: false, fout: 'geen tmpfs' }); }
    let werk = '';
    try { werk = fs.mkdtempSync('/dev/shm/bijlfilter-'); fs.chmodSync(werk, 0o700); } catch (e) { return stuur(503, { ok: false, fout: 'geen tmpfs' }); }
    bijlageFilterBezig++;
    let klaar = false, uit = [], un = 0;
    const af = function (status, obj, log) {
      if (klaar) return; klaar = true; bijlageFilterBezig--;
      try { fs.rmSync(werk, { recursive: true, force: true }); } catch (e) { logError('bijlage-filter-opruimen', e); }
      reqLogExtra(res, { bijlage_filter: log }); stuur(status, obj);
    };
    let k;
    try {
      k = spawn('python3', ['-I', path.join(__dirname, 'bijlage-filter.py')], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 90000, killSignal: 'SIGKILL',
        env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8', BIJLAGE_FILTER_WERK: werk } });
    } catch (e) { return af(500, { ok: false, fout: 'filter start niet' }, 'start'); }
    k.on('error', function () { af(500, { ok: false, fout: 'filter start niet' }, 'start'); });
    k.stdout.on('data', function (c) { un += c.length; if (un <= 2 * 1024 * 1024) uit.push(c); });
    k.on('close', function (code, sig) {
      if (code !== 0) return af(500, { ok: false, fout: 'filter faalde' }, 'faalde ' + (sig || code));
      let r = null;
      try { r = JSON.parse(Buffer.concat(uit).toString('utf8')); } catch (e) { r = null; }
      if (!r || typeof r.door !== 'boolean' || typeof r.reden !== 'string') return af(500, { ok: false, fout: 'filter uitvoer' }, 'uitvoer');
      const reden = String(r.reden).replace(/[^a-z0-9_]/g, '').slice(0, 40);
      af(200, { ok: true, door: r.door === true, reden, soort: String(r.soort || '').slice(0, 20), tekst: r.door === true ? String(r.tekst || '') : '',
        sha256: /^[0-9a-f]{64}$/.test(String(r.sha256 || '')) ? r.sha256 : '', filter: String(r.filter || '').slice(0, 12) }, (r.door ? 'door' : 'weg ' + reden));
    });
    k.stdin.on('error', function () {});
    k.stdin.end(JSON.stringify({ naam: d.naam, bytes_b64: d.bytes_b64 }));
    d = null;
  });
}
async function appMailman(req, res, a, s, d, route) {
  if (!mailman) return appWeiger(res, 404, 'MailMan zit niet in deze versie van de pod', 'mailman ontbreekt');
  if (route === 'POST /app/mailman/mail') return appMailmanMail(res, a, d || {});   // wv2029: voorbeeld rechts in de Werkstroom
  if (route === 'GET /app/mailman' || route === 'GET /app/mailman/verkoop' || route === 'GET /app/mailman/twijfel') res._app.stil = true;   // wv1998: ook de tab Verkoop (Facturen); wv3872: het twijfelvlakje in Mail
  let r;
  try { r = mailman.app(route, d || {}, appStudioCtx(a, s)); } catch (e) { logError('mailman-app', e); return appWeiger(res, 500, 'MailMan: interne fout', 'mailman fout'); }
  if (r.status !== 200) res._app.reden = 'mailman: ' + String(r.j && r.j.fout || '').slice(0, 60);
  else if (route.indexOf('POST ') === 0) res._app.reden = 'mailman ' + route.slice('POST /app/mailman/'.length) + ' ' + String(d && (d.actie || d.stand || d.sleutel || d.stroom) || '').slice(0, 20);
  return appStuur(res, r.status, r.j);
}
// wv2029 (David 30-10: "Ik wil sowieso de mail rechts als voorbeeld bij verwerken, en ook als we een regel aanmaken obv die mail"): één mail
// van een MailMan-besluit lezen via het bestaande lees-luik (mail_lezen van AI - Agenda-Wachter API; Doktersmaten met account dm), alleen
// op Davids tik. Kop en platte tekst (≤ 12.000 tekens, zoals het luik hem geeft) gaan alleen naar de App: niets op schijf, niets in het
// log (alleen "mailman mail"), geen bijlagen openen (alleen de soorten uit het logboek).
// wv2218 (Mail-laag stap 3, David 1-11-2026 16:59 keuze 1): Apps › Mail — de lijst Jij · Socev deed · Weggezet per zaak (Gmail-draad) uit het
// zaakregister van mailman.js (zakenLijst). Alleen lezen, apparaatsleutel (geen vingerafdruk: dezelfde gegevens als Apps › MailMan),
// geen Gmail-actie. Geen 'stil': elke opening is een auditregel (B3.6).
const MAIL_ZAKEN_UUR = 600;
function appMailZaken(req, res, a, route) {
  if (!mailman || typeof mailman.zakenLijst !== 'function') return appWeiger(res, 404, 'De mail-lijst zit niet in deze versie van de pod', 'mail ontbreekt');
  appStaat.tellers['mail-zaken'] = appStaat.tellers['mail-zaken'] || [];
  if (!appTeller('mail-zaken', MAIL_ZAKEN_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens mail zaken');
  const m = /^GET \/app\/mail\/zaken\/([a-z]+)\/(\d+)$/.exec(route);
  let r;
  try { r = mailman.zakenLijst(m ? { groep: m[1], pagina: Number(m[2]) } : {}); } catch (e) { logError('mail-zaken', e); return appWeiger(res, 500, 'fout op de pod', 'mail zaken uitzondering'); }
  if (r.status !== 200) return appWeiger(res, r.status, 'Onbekende lijst', 'mail zaken ' + String(r.j && r.j.fout || '').slice(0, 40));
  res._app.reden = 'mail zaken' + (m ? ' ' + m[1] + ' ' + m[2] : '');
  if (m) res._app.stil = true;   // alleen de eerste pagina telt als "geopend"
  // wv2455: per zaak of er voorwerk is (stand, concept klaar; geen tekst)
  if (typeof S.mailVoorwerk !== 'undefined' && S.mailVoorwerk && r.j && r.j.lagen) {   // typeof: de UI-toets laadt dit blok soms zonder het voorwerkblok
    try {
      const alle = []; Object.keys(r.j.lagen).forEach(function (g) { (r.j.lagen[g] || []).forEach(function (z) { alle.push(z); }); });
      const vw = S.mailVoorwerk.lijst(alle.map(function (z) { return z.draad; }));
      alle.forEach(function (z) { z.voorwerk = vw[z.draad] || null; });
      r.j.voorwerk_aan = mailVoorwerkAan();
    } catch (e) { logError('mail-zaken-voorwerk', e); }
  }
  // wv2344: per zaak het Intake-stuk (alleen het id) voor de knop "Waar hoort dit?" in het Mail-venster; typeof: de UI-toets laadt knipsels
  if (r.j && r.j.lagen && typeof mailIntakeStukken === 'function' && typeof mailmanIntakeOpen === 'function') {
    try {
      const alle = []; Object.keys(r.j.lagen).forEach(function (g) { (r.j.lagen[g] || []).forEach(function (z) { alle.push(z); }); });
      const st = mailIntakeStukken(mailmanIntakeOpen(), alle.map(function (z) { return z.draad; }));
      alle.forEach(function (z) { z.intake_stuk = st.get(String(z.draad)) || null; });
    } catch (e) { logError('mail-zaken-intake', e); }
  }
  return appStuur(res, 200, r.j);
}
const MAILMAN_MAIL_UUR = 240;
async function appMailmanMail(res, a, d) {
  let b = null;
  try { b = typeof mailman.mailBron === 'function' ? mailman.mailBron(d.id) : null; } catch (e) { logError('mailman-mail', e); }
  if (!b) return appWeiger(res, 404, 'Deze mail is niet (meer) te lezen', 'mailman mail onbekend');
  appStaat.tellers['mailman-mail'] = appStaat.tellers['mailman-mail'] || [];
  if (!appTeller('mailman-mail', MAILMAN_MAIL_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens mailman mail');
  let vol;
  try { vol = await appAgendaApi(Object.assign({ actie: 'mail_lezen', id: b.gmail_id }, b.postvak === 'gmail:groenhouten' ? { account: 'dm' } : {})); }
  catch (e) { logError('mailman-mail', e); return appWeiger(res, 502, 'Gmail is even niet bereikbaar; probeer het zo nog eens', 'mailman mail luik'); }
  // review wv2029 KAN 2: een antwoord zonder (of met een ander) id, of met fout/melding (Forbidden-vorm), is geen mail
  if (!vol || typeof vol !== 'object' || vol.fout || vol.melding || String(vol.id || '') !== b.gmail_id) return appWeiger(res, 502, 'Gmail gaf deze mail niet', 'mailman mail leeg');
  const t = typeof vol.tekst === 'string' ? vol.tekst : '';
  const str = function (x, n) { return typeof x === 'string' ? x.slice(0, n) : ''; };
  res._app.reden = 'mailman mail';
  return appStuur(res, 200, { ok: true, mail: { id: b.id, van: str(vol.van, 400), aan: str(vol.aan, 1000), onderwerp: str(vol.onderwerp, 500),
    datum: str(vol.datum_lokaal || vol.datum, 40), tekst: t.slice(0, 12000), afgekapt: t.length >= 12000, bijlagen: b.bijlagen, postvak: b.postvak } });
}
function mailmanInfo() { if (!mailman) return { aan: false }; try { return Object.assign({ aan: true }, mailman.info()); } catch (e) { return { aan: true, fout: true }; } }
  return { appMailZaken, appMailman, bijlageFilterIsPad, bijlageFilterRoute, mailmanInfo };
};
