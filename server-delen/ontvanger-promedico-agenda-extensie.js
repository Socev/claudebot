'use strict';
// server-delen/ontvanger-promedico-agenda-extensie.js — uit server.js geknipt (regels 23277–23324 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, berichtGeheimOk, logError, path, reqLogExtra, reqPath, rolPrimair, sbBeheerKan, sbBeheerQuery } = S;
// ── wv3132: ontvanger Promedico-agenda-extensie (15-11-2026) ─────────────────────────────────────────────────
// n8n "AI - Promedico-agenda ontvanger" geeft kop + ruwe bytes door: POST /promedico-agenda/stand { secret (pod), geheim, type, lijf_b64 }.
// De module (promedico-agenda.js) toetst het extensiegeheim tegen de kluisrij promedico_agenda_geheim (niet op de witte lijst: alleen
// deze route leest hem, via de Management-API zoals account2Token) en schrijft de weekpagina in 10_Zakelijk/Tolgaarde/Promedico-agenda.
// In api.log alleen status + categorie; nooit lijf, kop of tekst. Noodschakelaar: /opt/data/promedico-agenda/uit (503).
const PROMEDICO_AGENDA_DIR = process.env.PROMEDICO_AGENDA_DIR || '/opt/data/promedico-agenda';
async function promedicoKluisLees(naam) {
  if (!/^[a-z0-9_]+$/.test(naam)) throw new Error('naam');
  if (!sbBeheerKan()) throw new Error('geen kluistoegang');
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + naam + "'", { ua: 'socev-pod-promedico-agenda/1', ms: 8000 });
  if (!r.ok) throw new Error('kluis http ' + r.status);
  const rijen = await r.json();
  if (!Array.isArray(rijen)) throw new Error('kluis vorm');
  return rijen.length === 1 && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w : '';
}
const promedicoAgenda = (function () {
  try {
    return require(path.join(__dirname, 'promedico-agenda.js')).maakOntvanger({
      dir: PROMEDICO_AGENDA_DIR, vault: VAULT,
      vv: { schrijf: function (p, inhoud) { return VV().schrijf(p, inhoud); } },
      poort: require(path.join(__dirname, 'intake', 'patientpoort.js')),
      podGeheimOk: berichtGeheimOk, kluisLees: promedicoKluisLees });
  } catch (e) { logError('promedico-agenda', e); return null; }
})();
// wv3438 (afspraak David 19-11: niet filteren): pagina's met "[tekst]" van de versie van 19-11 één keer opnieuw uit de staat, met de tekst.
if (promedicoAgenda && promedicoAgenda.herschrijfZonderTekst) setTimeout(function () {
  promedicoAgenda.herschrijfZonderTekst().then(function (r) {
    if (r.herschreven.length) console.log('[promedico-agenda] weekpagina weer met tekst geschreven: ' + r.herschreven.join(','));
  }, function (e) { console.log('[promedico-agenda] herschrijven mislukt: ' + (e && e.code ? e.code : 'fout')); });
}, 60 * 1000).unref();
function promedicoAgendaIsPad(req) { const p = reqPath(req); return p === '/promedico-agenda' || p.indexOf('/promedico-agenda/') === 0; }
function promedicoAgendaRoute(req, res) {
  const stuur = function (status, obj) { try { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(obj)); } catch (e) { /* verbinding weg */ } };
  if (!promedicoAgenda || req.method !== 'POST' || reqPath(req) !== '/promedico-agenda/stand') { req.resume(); return stuur(404, { ok: false, fout: 'onbekend' }); }
  if (!rolPrimair()) { req.resume(); return stuur(503, { ok: false, fout: 'niet de actieve kant' }); }
  const max = 450 * 1024, delen = [];
  let n = 0, te = false;
  req.on('data', function (c) { if (te) return; n += c.length; if (n > max) { te = true; delen.length = 0; return; } delen.push(c); });
  req.on('error', function () {});
  req.on('end', async function () {
    if (te) { reqLogExtra(res, { promedico: 'geweigerd 413 omhulsel' }); return stuur(413, { ok: false, fout: 'te groot' }); }
    let d = null;
    try { d = JSON.parse(Buffer.concat(delen).toString('utf8') || '{}'); } catch (e) { d = null; }   // nooit e.message loggen
    const r = await promedicoAgenda.verwerk(d);
    reqLogExtra(res, { promedico: r.log });
    stuur(r.status, r.j);
  });
}
  return { promedicoAgenda, promedicoAgendaIsPad, promedicoAgendaRoute, promedicoKluisLees };
};
