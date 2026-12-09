'use strict';
// server-delen/verharding-welke-secrets-zijn.js — uit server.js geknipt (regels 645–671 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): AGY_BIN, AGY_TOKEN, CODEX_HOME, RUNTIMES_LIJST, geminiStand, laatsteModelfout, leesRuntime
// ── verharding: welke secrets zijn bij het opstarten via de RPC geladen ─────
// fetch-secrets.sh zet SECRETS_GELADEN als kommalijst van NAMEN. Uitsluitend
// namen: /health is voor de wachters en de heartbeat, en daar hoort nooit een
// waarde in te staan. Leeg betekent overgangsmodus (nog op losse env-variabelen)
// of een RPC die niets opleverde - beide zichtbaar in het opstartlog.
// Wat de wachters over de breinen mogen weten: de stand van de schakelaar en
// of Codex ingelogd is (bestaat auth.json onder CODEX_HOME). Geen tokens,
// geen inhoud.
function breinInfo() {
  const stand = S.leesRuntime();
  let codexAuth = false;
  // Leesbaar, niet alleen aanwezig: op 5-9-2026 stond auth.json op root:0600 en zei
  // /health toch 'ingelogd' terwijl elke Codex-beurt met 401 faalde (vondst machinekamer).
  try { fs.accessSync(path.join(S.CODEX_HOME, 'auth.json'), fs.constants.R_OK); codexAuth = true; } catch (e) {}
  // Gemini: het OAuth-tokenbestand van agy moet leesbaar zijn (zelfde les als auth.json hierboven).
  let geminiAuth = false;
  try { fs.accessSync(S.AGY_TOKEN, fs.constants.R_OK); geminiAuth = true; } catch (e) {}
  return { default: stand.default, fallback: stand.fallback || null, models: stand.models, codex_ingelogd: codexAuth, gemini_ingelogd: geminiAuth,
    gemini: { cli: S.AGY_BIN, mcp: S.geminiStand.mcp, fout: S.geminiStand.fout }, runtimes: S.RUNTIMES_LIJST,
    models_ongeldig: stand.ongeldig || [], laatste_modelfout: S.laatsteModelfout };
}

function secretsGeladen() {
  const ruw = (process.env.SECRETS_GELADEN || '').trim();
  if (!ruw) return [];
  return ruw.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}
  return { breinInfo, secretsGeladen };
};
