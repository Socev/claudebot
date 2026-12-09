'use strict';
// server-delen/tokencounter.js — uit server.js geknipt (regels 26757–26806 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, accountStand, appSbRpc, appStaat, appStuur, appTeller, appWeiger, fs, logError, openaiAppRegel, openaiVerbruik, path } = S;
// ── TokenCounter (wv1742, 28-10-2026; vervolg wv1247; David 24-10: "per onderdeel weergeeft waar verbruik in gaat zitten") ──
// GET /app/tokens: samenvatting van de tokenboekhouding (per soort, per dag in vaste groepen, top 10 duurste klussen, gewoontesignalen)
// met de tank van beide abonnementen (RPC mk_app_verbruik, zelfde bron als Verbruik & modellen, eigen 60 s buffer).
// GET /app/tokens/dag/<jjjj-mm-dd>: de klussen van één dag. Alleen lezen; de vaultbestanden via vault-veilig (tokenteller.js), nooit
// titels of sessie-id's; op een vaste plek ook geen kluslabels. Stil in het auditlog bij 200. Ontbreekt tokenteller.js in de release
// (terugrol), dan 404 en meldt de app dat hij er over een paar minuten staat.
const TOKENTELLER_MOD = (function () { const p = path.join(__dirname, 'tokenteller.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('tokenteller', e); return null; } })();
const tokenteller = (function () { try { return TOKENTELLER_MOD ? TOKENTELLER_MOD.maak({ vault: process.env.APP_VAULT_DIR || VAULT, vv: VV() }) : null; } catch (e) { logError('tokenteller', e); return null; } })();
const TOKENTELLER_TANK_MS = 60000;
let tokentellerTankBuf = null;   // { t, tank } of null
let tokentellerTankBezig = null;   // de lopende lezing: gelijktijdige verzoeken delen hem (Opus-review wv1742 #9)
function tokentellerTank() {
  if (tokentellerTankBuf && Date.now() - tokentellerTankBuf.t < TOKENTELLER_TANK_MS) return Promise.resolve(tokentellerTankBuf.tank);
  if (tokentellerTankBezig) return tokentellerTankBezig;
  tokentellerTankBezig = (async function () {
    try {
      const tank = TOKENTELLER_MOD.tankUit(await appSbRpc('mk_app_verbruik', {}));
      tokentellerTankBuf = { t: Date.now(), tank: tank };
      return tank;
    } catch (e) { logError('app-tokens', e); tokentellerTankBuf = { t: Date.now() - TOKENTELLER_TANK_MS + 15000, tank: null }; return null; }   // fout: 15 s niet opnieuw
    finally { tokentellerTankBezig = null; }
  })();
  return tokentellerTankBezig;
}
async function appTokens(req, res, a, route) {
  if (!tokenteller) return appWeiger(res, 404, 'De TokenCounter zit niet in deze versie van de pod', 'tokenteller ontbreekt');
  appStaat.tellers.tokens = appStaat.tellers.tokens || [];
  if (!appTeller('tokens', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens tokens');
  let uit;
  try {
    if (route === 'GET /app/tokens/openai') {   // wv2078: OpenAI-blok op de Verbruikspagina (alleen getallen)
      uit = typeof openaiVerbruik === 'function' ? openaiVerbruik() : null;
      if (!uit) return appWeiger(res, 404, 'De OpenAI-teller zit niet in deze versie van de pod', 'openai-verbruik ontbreekt');
    }
    else if (route === 'GET /app/tokens') {
      const tank = await tokentellerTank();
      // wv3545 (actieplan 2B33): de stand van de agents-schakelaar erbij, zodat TokenCounter abonnement 2 als gestopt toont zodra
      // de agents op 1 staan (de pod meet 2 dan niet meer); gekoppeld aan de schakelaar, niet aan een datum. Kopie: de buffer blijft schoon.
      uit = tokenteller.stand({ tank: tank ? Object.assign({}, tank, { agents_op: accountStand().agents }) : null });
      if (uit && typeof openaiAppRegel === 'function') uit.openai = openaiAppRegel();   // wv2055: regel OpenAI deze maand
    }
    else {
      const m = /^GET \/app\/tokens\/dag\/(\d{4}-\d{2}-\d{2})$/.exec(route);
      uit = m ? tokenteller.dag(m[1], {}) : null;
      if (!uit) return appWeiger(res, 404, 'onbekend', 'tokens route');
    }
  } catch (e) { logError('app-tokens', e); return appWeiger(res, 500, 'fout op de pod', 'tokens uitzondering'); }
  res._app.stil = true;
  return appStuur(res, 200, uit);
}
  return { appTokens, tokenteller };
};
