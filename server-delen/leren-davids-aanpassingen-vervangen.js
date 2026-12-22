'use strict';
// server-delen/leren-davids-aanpassingen-vervangen.js — uit server.js geknipt (regels 23837–23915 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, VV, appSbRpc, appStaat, appWebhookUrl, fs, logError, mailGesprekLees, mcDmStand, path, potVzRegister, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv4107 (besluitenpagina nr 406 = 3C106 en nr 473 = 3C173, David Ja 25-11-2026 21:46/21:48): leren van Davids aanpassingen + "vervangen?" ──
// Logica en waarom in concept-leer.js; ontwerp + Codex-ontwerpreview: mk-scripts/wv4107/ontwerp.md. Hier de koppeling: opslag in
// CONCEPT_LEER_DIR (buiten de vault, 0600), het lees-luik (mail_gesprek), het conceptregister + uitkomstbestand naast het register (vault-veilig),
// het correctiebestand van de mailstem (nr 318; alleen de pod schrijft daar bij Davids Ja), de schakelaar voor vervangen = registerrij
// mailconcept-vervang op aan in toestemmingen.json, en de n8n-vervangstap (workflow-id in CONCEPT_LEER_DIR/vervang.json; ontbreekt = uit).
const CONCEPT_LEER_DIR = process.env.CONCEPT_LEER_DIR || '/opt/data/concept-leer';
const CONCEPT_LEER_REGISTER = process.env.CONCEPT_LEER_REGISTER || '/opt/data/mk-scripts/toestemmingen.json';
const conceptLeer = (function () {
  const p = path.join(__dirname, 'concept-leer.js');
  if (!fs.existsSync(p)) return null;
  try {
    const CL = require(p);
    return CL.maak({ dir: CONCEPT_LEER_DIR, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); },
      gesprek: mailGesprekLees,
      uitkomst: function (regel) { VV().voegToe(path.join(VAULT, '01_Ontwikkeling', '0b-werkmap', 'conceptregister-uitkomst.jsonl'), JSON.stringify(regel) + '\n', { maak: true }); },
      register: function (regel) { return potVzRegister(regel); },
      correcties: { wijzig: function (fn) { return VV().wijzig(path.join(VAULT, '00_Systeem', 'Mailstem - correcties van David.md'), fn); } },
      registerAan: function () {
        try { const r = JSON.parse(fs.readFileSync(CONCEPT_LEER_REGISTER, 'utf8')); return !!(r && Array.isArray(r.rijen) && r.rijen.some(function (x) { return x && x.id === CL.VERVANG_RIJ && x.status === 'aan'; })); }
        catch (e) { return false; }   // onleesbaar = uit
      },
      registerRuim: function () {   // wv4965: wat er meer mag, letterlijk op dezelfde rij
        try { const r = JSON.parse(fs.readFileSync(CONCEPT_LEER_REGISTER, 'utf8')); const x = ((r && r.rijen) || []).find(function (y) { return y && y.id === CL.VERVANG_RIJ && y.status === 'aan'; }); return x && Array.isArray(x.ruim) ? x.ruim : []; }
        catch (e) { return []; }
      },
      vervang: conceptVervangLuik });
  } catch (e) { logError('concept-leer', e); return null; }
})();
// De n8n-vervangstap (AI - Mailconcept vervangen): op de plek van het oude concept (zie concept-leer.js vervangVoer).
async function conceptVervangLuik(body) {
  const geheim = process.env.N8N_WEBHOOK_MAILCONCEPT;
  let wf = '';
  try { wf = String(JSON.parse(fs.readFileSync(path.join(CONCEPT_LEER_DIR, 'vervang.json'), 'utf8')).workflow || ''); } catch (e) { wf = ''; }
  if (!geheim || !/^[A-Za-z0-9]{8,40}$/.test(wf)) throw new Error('vervangluik niet ingericht');
  const tekst = JSON.stringify(Object.assign({ secret: geheim }, body));
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(wf, null, 'conceptVervangUrl', poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: tekst, signal: AbortSignal.timeout(150000) });
    if (r.status === 404 && poging === 0) continue;
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, j: j };
  }
  return { status: 404, j: null };
}
// Vervangen: meteen (wv4965: rij ruim 'zonder-vraag' en zeker onbewerkt), of de kaart "vervangen?" (spoed: David vroeg er net om). → { ok, direct?, reden }
async function conceptVervangKaart(draad, body) {
  if (!conceptLeer) return { ok: false, reden: 'module' };
  const k = await conceptLeer.vervangKaart(draad, body);
  if (!k.ok || k.direct) return k;
  const r = await appSbRpc('mk_voor_jou_zet', { p: k.kaart });
  appStaat.vjCache = null;
  if (!r || !r.sleutel) return { ok: false, reden: 'kaart niet gezet' };
  schrijfLog(S.nu() + ' mailconcept-vervang kaart ' + velden({ sleutel: k.sleutel }));
  return { ok: true, sleutel: k.sleutel };
}
// Weekkaart met een stijlvoorstel (hooguit één per ISO-week, alleen bij een patroon).
async function conceptLeerKaart() {
  if (!conceptLeer) return null;
  const lijst = await appSbRpc('mk_voor_jou_lijst', { p_alles: true });
  const status = {};
  ((lijst && lijst.punten) || []).forEach(function (x) { status[x.sleutel] = x.status; });
  const k = conceptLeer.kaart(status);
  if (!k.kaart) return { reden: k.reden };
  const r = await appSbRpc('mk_voor_jou_zet', { p: k.kaart });
  appStaat.vjCache = null;
  if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet');
  conceptLeer.kaartGezet(k.bevries);
  schrijfLog(S.nu() + ' mailstem-leer kaart ' + velden({ sleutel: k.bevries.sleutel, aantal: k.bevries.aantal }));
  return { gezet: k.bevries.sleutel };
}
const conceptLeerStaat = { laatste: null, tel: null, kaart: null };
if (conceptLeer && SERVER_ECHT) {
  setInterval(function () {
    const uur = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false })) % 24;
    if (!rolPrimair() || uur < 7 || uur >= 22) return;
    conceptLeer.ronde().then(function (t) {
      conceptLeerStaat.laatste = new Date().toISOString(); conceptLeerStaat.tel = t;
      if (t && t.gekeken) schrijfLog(S.nu() + ' concept-leer ronde ' + velden(t));
      return conceptLeerKaart().then(function (k) { conceptLeerStaat.kaart = k; });
    }).catch(function (e) { logError('concept-leer', e); });
  }, 60 * 60000).unref();
}
function conceptLeerInfo() { if (!conceptLeer) return { module: false }; try { const dm = mcDmStand(); return Object.assign({ module: true, ronde: conceptLeerStaat, doktersmaten: { aan: dm.aan, ingericht: !!dm.wf } }, conceptLeer.health()); } catch (e) { return { fout: true }; } }
  return { CONCEPT_LEER_DIR, CONCEPT_LEER_REGISTER, conceptLeer, conceptLeerInfo, conceptVervangKaart };
};
