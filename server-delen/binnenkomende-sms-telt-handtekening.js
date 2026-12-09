'use strict';
// server-delen/binnenkomende-sms-telt-handtekening.js — uit server.js geknipt (regels 19662–19686 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { berichtStuur, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): promedicoKluisLees
// ── wv3668 (besluitenpagina nr 3, C06 deel 2): een binnenkomende sms telt alleen met de handtekening van Davids telefoon ─────────────
// n8n AI - SMS Gateway (webhook SMS Ontvangst, rawBody) → POST /bericht/sms-ingang {secret (pod), lijf_b64, x_signature, x_timestamp}
// → {echt, echtheid: echt|onbevestigd|onjuist, reden, fase, bewaar}. Sleutel: kluisrij sms_gateway_signing_key (niet op de witte lijst,
// zelfde weg als promedico_agenda_geheim). Fase: bestand SMS_INGANG_DIR/fase = "dicht" → onjuist niet bewaren; anders "meten" (alles
// bewaren met markering). Zie sms-ingang.js voor het waarom. In api.log en staat alleen uitslag + reden; nooit lijf, nummer of handtekening.
const SMS_INGANG_DIR = process.env.SMS_INGANG_DIR || '/opt/data/sms-ingang';
const smsIngang = (function () {   // typeof: de poorttoets laadt blokken los in een vm zonder require/__dirname (dan stil null: 503 = onbevestigd)
  if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
  try {
    const staatPad = path.join(SMS_INGANG_DIR, 'staat.json');
    return require(path.join(__dirname, 'sms-ingang.js')).maak({
      kluisLees: function () { return S.promedicoKluisLees('sms_gateway_signing_key'); },
      nu: Date.now,
      fase: function () { try { return fs.readFileSync(path.join(SMS_INGANG_DIR, 'fase'), 'utf8').trim(); } catch (e) { return 'meten'; } },
      laad: function () { try { return JSON.parse(fs.readFileSync(staatPad, 'utf8')); } catch (e) { return null; } },
      bewaar: function (st) { fs.mkdirSync(SMS_INGANG_DIR, { recursive: true, mode: 0o700 }); const t = staatPad + '.tmp'; fs.writeFileSync(t, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(t, staatPad); } });
  } catch (e) { logError('sms-ingang', e); return null; }
})();
function smsIngangRoute(res, d) {
  if (!smsIngang) return berichtStuur(res, 503, { ok: false, fout: 'sms-ingang zit niet in deze versie van de pod' });
  return smsIngang.toets(d).then(function (r) {
    res._log = Object.assign(res._log || {}, { sms_ingang: r.j.echtheid + (r.j.reden ? ' ' + r.j.reden : '') });
    return berichtStuur(res, r.status, r.j);
  }, function (e) { logError('sms-ingang', e); return berichtStuur(res, 500, { ok: false, fout: 'fout op de pod' }); });
}
  return { smsIngang, smsIngangRoute };
};
