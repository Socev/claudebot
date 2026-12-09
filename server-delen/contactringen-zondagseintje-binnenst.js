'use strict';
// server-delen/contactringen-zondagseintje-binnenst.js — uit server.js geknipt (regels 25339–25370 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appWebhookUrl, fs, logError, ochtendBufferZet, ovisBoxRij, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Contactringen: zondagseintje binnenste kring (wv2894, idee 19d meetpunt 6; ontwerp mk-scripts/wv2876/ontwerp.md, David JA 10-11) ──
// Nachtketenstap contactringen (zondag, na weer-ochtend): alleen de DATUM van het laatste 1-op-1-appje via het zoekluik (datums_voor),
// nummers vers uit de contacten-webhook (nooit gelogd of bewaard); hooguit één rij bron 'contactringen' in ochtend_buffer. Logica in
// contactringen.js. Staat en config (extra contactnamen per vaultpad) in /opt/data/contactringen (700/600), niet in de vault.
const CONTACTRINGEN_DIR = process.env.CONTACTRINGEN_DIR || '/opt/data/contactringen';
const CR_WA_WF = '02Jga3TIAEigwgw0', CR_CONTACTEN_WF = '8o2bg3RXj6EJ02yF';
async function crPost(wf, naam, sleutel, geheim, body) {
  if (!geheim) throw new Error('luik niet ingericht');
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(wf, naam, sleutel, poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(90000) });
    if (r.status === 404 && poging === 0) continue;
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }
  throw new Error('luik niet gevonden');
}
// wv3881 (fase 2f): de bufferrij bron contactringen via de ene schrijver ochtendBufferZet (redactie-loket)
const contactringen = (function () {
  const p = path.join(__dirname, 'contactringen.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ staatPad: path.join(CONTACTRINGEN_DIR, 'staat.json'), configPad: path.join(CONTACTRINGEN_DIR, 'config.json'),
      ringTekst: async function () { return VV().lees(path.join(VAULT, '20_Prive', 'Contactringen.md'), 'utf8', { max: 200000 }); },   // geen symlink volgen
      contacten: function (q) { return crPost(CR_CONTACTEN_WF, 'Webhook zoek', 'crContactenUrl', process.env.SUPABASE_RPC_CONTACTEN, { q: q, limiet: 10 }); },
      datums: function (ids) { return crPost(CR_WA_WF, null, 'crWaUrl', process.env.N8N_WEBHOOK_WHATSAPP, { sessie: 'nl', datums_voor: ids }); },
      bufferZet: function (datum, tekst) { return ochtendBufferZet('contactringen', datum, tekst); }, boxRij: function (t) { return ovisBoxRij(t); },
      log: function (o) { schrijfLog(S.nu() + ' contactringen ' + velden(o)); } });
  } catch (e) { logError('contactringen', e); return null; }
})();
function contactringenInfo() { if (!contactringen) return { aan: false }; try { return contactringen.info(); } catch (e) { return { aan: true, fout: true }; } }
  return { CR_CONTACTEN_WF, CR_WA_WF, contactringen, contactringenInfo, crPost };
};
