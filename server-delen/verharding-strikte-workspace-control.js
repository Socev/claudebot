'use strict';
// server-delen/verharding-strikte-workspace-control.js — uit server.js geknipt (regels 926–985 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { DEFAULT_WS, WORKSPACES, logError } = S;
// ── verharding: strikte workspace-controle ──────────────────────────────────
// resolveWorkspace viel bij een onbekende naam STIL terug op DEFAULT_WS. Een
// typefout in het workspace-veld liet de opdracht dus in de vault landen in
// plaats van in de GHAWA-repo, zonder melding en zonder spoor - precies het
// soort stille terugval dat je pas ontdekt als het al gebeurd is.
//
// resolveWorkspace zelf werpt bewust NIET: de wachters hebben geen
// foutafhandeling op hun Start run-node, dus de weigering moet aan de
// routegrens gebeuren, met een 400, VOORDAT er een job bestaat of een sessie
// wordt geraakt. Deze functie doet alleen de controle.
//
// Leeg blijft de standaard; alleen een NIET-lege onbekende naam is fout.
function workspaceFout(name) {
  const ruw = (name == null) ? '' : String(name);
  const key = ruw.trim().toLowerCase();
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(WORKSPACES, key)) return null;
  return {
    ok: false,
    error: 'onbekende-workspace',
    // De body is zelf het leesbare bericht: kaatst hij ooit via een
    // chatworkflow terug naar Telegram, dan staat er iets bruikbaars.
    melding: 'onbekende workspace; geldig zijn: ' + Object.keys(WORKSPACES).join(', ') +
             ' (of leeg voor de standaard)',
    lengte: ruw.length
  };
}

// Weigert aan de routegrens. Logt WEL dat er een ongeldige waarde was en hoe
// lang die was, maar NOOIT de waarde zelf: een verkeerd ingevuld veld kan van
// alles bevatten, tot een secret aan toe.
function weigerWorkspace(res, fout, route) {
  reqLogExtra(res, { workspace_ongeldig: 1, workspace_lengte: fout.lengte });
  logError('workspace', { name: 'OnbekendeWorkspace', code: route, status: 400 });
  res.writeHead(400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: fout.error, melding: fout.melding }));
}

// Zelfde patroon voor een ongeldige runtime: wel loggen dát, nooit wát.
function weigerRuntime(res, fout, route) {
  reqLogExtra(res, { runtime_ongeldig: 1, runtime_lengte: fout.lengte });
  logError('runtime', { name: 'OnbekendeRuntime', code: route, status: 400 });
  res.writeHead(400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: fout.error, melding: fout.melding }));
}

// res._log aanvullen zonder eerder gezette velden te verliezen.
function reqLogExtra(res, o) { res._log = Object.assign({}, res._log || {}, o); }

function sessionKey(ws, chatId) {
  if (!chatId) return '';
  return ws === DEFAULT_WS ? chatId : ws + ':' + chatId;
}

const jobs = {};
// wv895 (Fable #1): per sessiesleutel de tijd van de laatste /reset. Een beurt die al liep toen de reset kwam, bewaart zijn sessie-id
// niet meer (anders zette hij na afloop de gewiste sessie terug en ging de volgende beurt — de weekronde na een afroep, of na de
// 03:00-reset — gewoon verder in de oude sessie).
const sessieResetOp = {};
const chatChains = {};
  return { chatChains, jobs, reqLogExtra, sessieResetOp, sessionKey, weigerRuntime, weigerWorkspace, workspaceFout };
};
