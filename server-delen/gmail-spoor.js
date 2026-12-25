'use strict';
// server-delen/gmail-spoor.js — wv5087 (het Socev-lint, stap 6): een concept van Socev weghalen en terugzetten (concept-weg.js), en het label Socev op de mail (gmail-socevlabel.js). Nieuw deel
// (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CONCEPT_LEER_DIR, SERVER_ECHT, appWebhookUrl, conceptLeer, fs, gmailOpdracht, logError, path, potVzRegister, rolPrimair, schrijfLog } = S;
  // via S.<naam>: nu
// ── wv5087: beide gaan over één n8n-workflow per postvak (AI - Socev-lint in Gmail, privé en Doktersmaten). Die kent alleen het pod-geheim, dus Socev kan er niet omheen. Schakelaars: de twee
// registerrijen (mailconcept-weghalen, gmail-label-socev) in toestemmingen.json én de workflow-id's in GMAIL_OPDRACHT_DIR/spoor.json { "prive": id, "doktersmaten": id }. Ontbreekt één van beide: uit.
const GMAIL_SPOOR_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht', GMAIL_SPOOR_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
function spoorWf(pv) { try { const w = String(JSON.parse(fs.readFileSync(path.join(GMAIL_SPOOR_DIR, 'spoor.json'), 'utf8'))[pv] || ''); return /^[A-Za-z0-9]{8,40}$/.test(w) ? w : ''; } catch (e) { return ''; } }
function spoorAan(rij) { try { const j = JSON.parse(fs.readFileSync(GMAIL_SPOOR_REGISTER, 'utf8')); return !!process.env.API_SECRET && !!spoorWf('prive') && !!spoorWf('doktersmaten') && (Array.isArray(j.rijen) ? j.rijen : []).some(function (x) { return x && x.id === rij && x.status === 'aan'; }); } catch (e) { return false; } }   // onleesbaar = uit
// Eén aanroep, nooit vanzelf een tweede: bij een time-out kan Gmail het al gedaan hebben. Alleen een 404 van n8n zelf (een oud adres) mag nog eens.
async function spoorLuik(pv, body) {
  const geheim = process.env.API_SECRET, wf = spoorWf(pv); if (!geheim || !wf) return { status: 401, j: {} };
  for (let poging = 0; poging < 2; poging++) {
    let url = ''; try { url = await appWebhookUrl(wf, null, 'gmailSpoorUrl_' + pv, poging > 0); } catch (e) { logError('gmail-spoor', e); return { status: 401, j: {} }; }   // n8n niet bereikt: er is niets gebeurd
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
    if (r.status === 404) { if (poging === 0) continue; return { status: 401, j: {} }; }
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, j: j };
  }
}
const conceptWeg = (function () {
  try {
    if (!conceptLeer || !gmailOpdracht || !fs.existsSync(path.join(__dirname, 'concept-weg.js'))) return null;
    const M = require(path.join(__dirname, 'concept-weg.js'));
    return M.maak({ dir: CONCEPT_LEER_DIR, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); }, concept: conceptLeer, luik: spoorLuik, register: potVzRegister,
      aan: function () { return spoorAan(M.REGISTER_RIJ); },
      weg: function (pv, draad) { gmailOpdracht.conceptTerug(pv, draad, true); if (socevLabel) socevLabel.bekijk(pv, draad); }, terug: function (pv, draad) { gmailOpdracht.conceptTerug(pv, draad, false); } });
  } catch (e) { logError('concept-weg', e); return null; }
})();
let spoorDeed = null;   // gmail-deed.js, gezet door server-delen/gmail-extensie.js
const socevLabel = (function () {
  try {
    if (!fs.existsSync(path.join(__dirname, 'gmail-socevlabel.js'))) return null;
    const M = require(path.join(__dirname, 'gmail-socevlabel.js'));
    return M.maak({ dir: GMAIL_SPOOR_DIR, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); }, luik: spoorLuik, spoor: function (pv, w) { return spoorDeed.spoor(pv, w); },
      aan: function () { return !!spoorDeed && spoorAan(M.REGISTER_RIJ); } });
  } catch (e) { logError('gmail-socevlabel', e); return null; }
})();
function gmailSpoorTik() { if (!rolPrimair()) return; if (conceptWeg) try { conceptWeg.opruim(); } catch (e) { logError('concept-weg', e); } if (socevLabel) socevLabel.tik().catch(function (e) { logError('gmail-socevlabel', e); }); }
if (SERVER_ECHT) setInterval(gmailSpoorTik, 5 * 60000).unref();
const gmailSpoor = { conceptWeg, socevLabel, metDeed: function (d) { spoorDeed = d; }, info: function () { return { concept_weg: conceptWeg ? conceptWeg.health() : null, socev_label: socevLabel ? socevLabel.health() : null }; } };
// ── einde wv5087 ──
  return { gmailSpoor };
};
