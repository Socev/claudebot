'use strict';
// server-delen/bandjes.js — uit server.js geknipt (regels 25846–25921 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { POT_AF_MAILWF, VAULT, appBestandPad, appBewaardVan, appStudioCtx, appStuur, appWebhookUrl, appWeiger, appWhisper, bandjesKaartStraks, fs, logError, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, studio } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bandjesKaartStaat, nu
// ── Bandjes (wv743, 22-10-2026; bouwplan "Bandjes - mini-app voor telefoonbandjes (bouwplan 22-10-2026)" § 5) ──
// Mini-app Bandjes: het register van de telefoonbandjes (vault 10_Zakelijk/{Tolgaarde,Groenhouten}/Telefoon/Bandjes.md) lezen en
// bewerken, en een bandje laten inspreken via de Studio-motorlaag (zelfde wachtrij, grenzen, vingerafdruk-regel en Bestanden). Alle
// logica staat in bandjes.js (register, journaal, routes) en audio.js (telefoonversie, via studio.js); hier alleen de koppeling:
// routes GET /app/bandjes en POST /app/bandjes/{tekst,nieuw,voorstel,instellingen,maak,status,spreektekst,proef,gelijk} (wv803; gelijk wv3723) na de app-poort, POST
// /smal/bandjes/voorstel (API-geheim of Socev-sleutel; de skill bandjes), het BSN-masker op een vaste plek en /health.bandjes.
// Schrijven alleen op de primaire kant. Ontbreekt bandjes.js in de release (terugrol), dan 404 en bandjes.aan=false in /health.
const BANDJES_DIR = serverPad('bandjes', process.env.BANDJES_DIR, '/opt/data/bandjes', serverProefDeel('bandjes'));
const bandjes = (function () {
  const p = path.join(__dirname, 'bandjes.js');
  if (!fs.existsSync(p)) return null;
  try {
    const B = require(p);
    const opslag = B.maak({ vault: VAULT, dir: BANDJES_DIR, fout: logError });
    opslag.mkdir();   // /opt/data/bandjes en tmp/ op 0700 (journaal 0600); de registerpagina's blijven 0644
    return B.routes({ opslag: opslag, studio: studio, primair: function () { return rolPrimair(); }, dir: BANDJES_DIR, bestandVan: bandjesBestandVan,   // wv830: archief
      boxPad: path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md'), log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: logError,
      mailConcept: function (c) { return bandjesMailConcept(c); }, uitschrijf: function (b, hint) { return bandjesUitschrijf(b, hint); } });   // wv3768
  } catch (e) { logError('bandjes', e); return null; }
})();
// wv3768 (b): het conceptantwoord via het mailluik (n8n AI - Mailconcept naar Gmail, zelfde webhook als het POT-afschrift en de
// Facturen-specificatie; skill mailconcept-aanmaken). Alleen een CONCEPT in Davids Gmail; nooit versturen. → { ok, concept_id } of
// { ok: false, zeker, reden } (zeker = er staat zeker géén concept: 400/401/403, 502 van het luik zelf, of geen luik).
async function bandjesMailConcept(c) {
  const geheim = process.env.N8N_WEBHOOK_MAILCONCEPT;
  if (!geheim || typeof appWebhookUrl !== 'function') return { ok: false, zeker: true, reden: 'het mailluik is op de pod niet ingericht' };
  const wf = typeof POT_AF_MAILWF === 'string' ? POT_AF_MAILWF : (process.env.POT_AF_MAILWF || 'ruUxLjRmYxgM8jzp');
  const body = JSON.stringify({ secret: geheim, aan: String(c.aan || ''), onderwerp: String(c.onderwerp || '').slice(0, 150), bericht: String(c.bericht || '').slice(0, 4000) });
  for (let poging = 0; poging < 2; poging++) {
    let url;
    try { url = await appWebhookUrl(wf, null, 'bandjesMailUrl', poging > 0); } catch (e) { return { ok: false, zeker: true, reden: 'het mailluik is niet te vinden' }; }
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: body, signal: AbortSignal.timeout(25000) }); }
    catch (e) { return { ok: false, zeker: false, reden: 'geen antwoord van het mailluik' }; }
    if (r.status === 404 && poging === 0) { try { await r.arrayBuffer(); } catch (e) {} continue; }
    if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, zeker: true, reden: 'het mailluik weigerde het concept (HTTP ' + r.status + ')' };
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (r.status === 502 && j && j.ok === false && typeof j.fout === 'string') return { ok: false, zeker: true, reden: 'Gmail weigerde het concept' };
    if (!r.ok || !j || j.ok !== true || typeof j.concept_id !== 'string') return { ok: false, zeker: false, reden: 'geen bevestiging van het mailluik (HTTP ' + r.status + ')' };
    return { ok: true, concept_id: j.concept_id };
  }
  return { ok: false, zeker: true, reden: 'het mailluik is niet te vinden' };
}
// wv3768 (d): uitschrijven met Whisper via Cloudflare Workers AI (appWhisper, dezelfde route als de app-spraak en de aanlevering van
// 22-10; gemeten 21-11: ook µ-law 8 kHz). Het geluid gaat alleen in dit ene verzoek naar Cloudflare; geen tekst in het log.
async function bandjesUitschrijf(b, hint) {
  if (!process.env.CLOUDFLARE_AI_TOKEN_AUTO || typeof appWhisper !== 'function') throw new Error('uitschrijven staat op de pod niet aan');
  return appWhisper(b, hint);
}
// wv830: de bestanden van een Studio-taak in Bestanden (naam → pad), voor het archief bij "Staat in centrale"; null als ze weg zijn.
// Alleen gewone bestanden onder APP_BESTANDEN_DIR (geen koppeling volgen).
function bandjesBestandVan(jobId) {
  const m = appBewaardVan(jobId);
  if (!m || !Array.isArray(m.bestanden)) return null;
  const uit = [];
  m.bestanden.forEach(function (x) {
    const p = appBestandPad(m, x);   // wv2663: ook een verwijzing
    try { if (p && fs.lstatSync(p).isFile()) uit.push({ n: x.n, naam: String(x.naam), pad: p }); } catch (e) {}   // wv3064: n voor de bewaarplek
  });
  return uit;
}
function bandjesInfo() {
  if (!bandjes) return { aan: false };
  try { return Object.assign(bandjes.health(), typeof S.bandjesKaartStaat === 'object' && S.bandjesKaartStaat.laatste ? { kaart: S.bandjesKaartStaat.laatste } : {}); } catch (e) { return { aan: true, fout: true }; }   // wv3723: kaart = laatste kaartronde (tellingen)
}
async function appBandjes(req, res, a, s, d, route) {
  if (!bandjes) return appWeiger(res, 404, 'Bandjes zit niet in deze versie van de pod', 'bandjes ontbreekt');
  // wv1931: geen BSN-masker meer (Davids eigen tekst); de app waarschuwt bij een BSN-achtig getal, want deze tekst gaat de telefoonlijn op
  if (route === 'GET /app/bandjes') res._app.stil = true;
  const r = await bandjes.app(route, d || {}, appStudioCtx(a, s));
  if (r.status === 200 && (route === 'POST /app/bandjes/status' || route === 'POST /app/bandjes/gelijk' || route === 'POST /app/bandjes/tekst') && typeof bandjesKaartStraks === 'function') bandjesKaartStraks();   // wv3723
  if (r.status !== 200) res._app.reden = 'bandjes: ' + String(r.j && r.j.fout || '').slice(0, 60);
  else if (route !== 'GET /app/bandjes') res._app.reden = 'bandjes ' + route.slice('POST /app/bandjes/'.length) + ' ' + String(d && d.praktijk || '').slice(0, 12) + ' ' + String(d && d.bandje || '').slice(0, 34);
  return appStuur(res, r.status, r.j);
}
// ── einde bandjes ──
  return { appBandjes, bandjes, bandjesInfo, bandjesMailConcept };
};
