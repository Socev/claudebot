'use strict';
// server-delen/intake-plek-tellingen.js — uit server.js geknipt (regels 26813–26837 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_DIR, INTAKE_DIR, VAULT, appSbRpc, appStaat, appStuur, appTeller, appWeiger, fs, logError, path } = S;
// ── Intake-plek: tellingen (wv1244, OVIS M1d; ontwerplijnen § 2.1 rij Intake, Fable #19) ──
// GET /app/intake: per bron en entiteit hoeveel er vandaag en deze week binnenkwam (maillog via RPC ovis_intake_telling, facturen-postvak,
// raw_input in de vault, de nieuwe aanleverweg in schaduw). Alleen aantallen: geen onderwerp, afzender, bestandsnaam of id (intake-telling.js).
// Vaste plek: entiteit privé valt weg. Ontbreekt intake-telling.js in de release (terugrol), dan 404 en toont de app "komt eraan".
const INTAKE_TELLING_MOD = (function () { const p = path.join(__dirname, 'intake-telling.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('intake-telling', e); return null; } })();
let intakeTelling = null;
function intakeTellingMaak() {
  if (intakeTelling || !INTAKE_TELLING_MOD) return intakeTelling;
  try {
    intakeTelling = INTAKE_TELLING_MOD.maak({ vault: process.env.APP_VAULT_DIR || VAULT, facturenPad: path.join(FACTUREN_DIR, 'facturen.sqlite'),
      intakePad: path.join(INTAKE_DIR, 'intake.sqlite'), rpc: (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE) ? appSbRpc : null });
  } catch (e) { logError('intake-telling', e); }
  return intakeTelling;
}
async function appIntakeTelling(req, res, a) {
  const T = intakeTellingMaak();
  if (!T) return appWeiger(res, 404, 'De Intake-tellingen zitten niet in deze versie van de pod', 'intake-telling ontbreekt');
  appStaat.tellers.intake = appStaat.tellers.intake || [];
  if (!appTeller('intake', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens intake');
  let uit;
  try { uit = await T.telling(); }
  catch (e) { logError('app-intake', e); return appWeiger(res, 500, 'fout op de pod', 'intake uitzondering'); }
  res._app.stil = true;
  return appStuur(res, 200, uit);
}
  return { appIntakeTelling };
};
