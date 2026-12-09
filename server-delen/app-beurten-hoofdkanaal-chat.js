'use strict';
// server-delen/app-beurten-hoofdkanaal-chat.js — uit server.js geknipt (regels 11213–11264 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_KANALEN, appN8nBasis, appStaat, logError } = S;
// ── wv171 (fase 5-rest): app-beurten in het hoofdkanaal ook in chat_log ──
// De Poortwachter (n8n "AI - Poortwachter (Jev)") leest Davids laatste bericht en Socevs bericht daarvóór uit Data Table
// chat_log. Tot nu toe schreef alleen "Claude via Telegram" daarin, dus een agendavoorstel + Ja uit de app zag hij niet. Nu
// schrijft de pod voor kanaal hoofd (40687) dezelfde rijen met kanaal 'app' en bevestiging (getypt, knop-ja, knop-ja-vers,
// knop-nee, knop-anders); de Poortwachter koppelt alleen rijen uit hetzelfde kanaal en geeft op een app-bevestiging voorlopig
// hooguit oranje (David drukt dan op de knop in Telegram). Vorm als de zijtakken Log David / Log Socev: tekst hooguit 600
// tekens (begin + eind), weg na 24 u. Fail-open: een schrijffout raakt de beurt niet (één herkansing, dan logError).
const APP_CHATLOG_TABEL = '47QYtj7WHyQXewJ4';   // n8n Data Table chat_log (bouwplan Poortwachter 27-9-2026)
const APP_CHATLOG_MS = 24 * 3600 * 1000;
function appChatKort(s) { s = String(s == null ? '' : s).replace(/\r/g, '').trim(); return s.length > 600 ? s.slice(0, 300) + ' [...] ' + s.slice(-293) : s; }
async function appN8nZend(methode, pad, body) {
  const b = appN8nBasis(), k = process.env.N8N_API_KEY;
  if (!b || !k) throw new Error('n8n-API niet ingesteld');
  const r = await fetch(b + '/api/v1' + pad, { method: methode, headers: { 'X-N8N-API-KEY': k, accept: 'application/json', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('n8n http ' + r.status);
  return r.json();
}
function appChatLog(kanaal, rijen) {
  if (kanaal !== 'hoofd' || !rijen.length) return Promise.resolve(false);
  rijen.forEach(function (x) { if (x.ts > (appStaat.chatlogLaatsteTs || 0)) appStaat.chatlogLaatsteTs = x.ts; });   // wv405 (Fable #1)
  const data = rijen.map(function (x) {
    return { chat_id: APP_KANALEN.hoofd, rol: x.rol, tekst: appChatKort(x.tekst), ts: x.ts, tijd: new Date(x.ts).toISOString(), verbruikt: false,
      kanaal: 'app', bevestiging: x.bevestiging || '' };
  });
  const poging = function () { return appN8nZend('POST', '/data-tables/' + APP_CHATLOG_TABEL + '/rows', { data: data, returnType: 'count' }); };
  return poging()
    .catch(function () { return new Promise(function (r) { setTimeout(r, 2000); }).then(poging); })
    .then(function () { appChatLogOpruim(); return true; })
    .catch(function (e) { logError('app-chatlog', e); return false; });
}
// Davids rij moet er staan vóór Socev het luik kan aanroepen (zoals Log David in Telegram vóór de pod-aanroep): wacht hooguit
// APP_CHATLOG_WACHT_MS; de schrijfpoging (met herkansing) loopt daarna gewoon door. Machinekamer: niets te schrijven = goed.
const APP_CHATLOG_WACHT_MS = 3000;
const APP_CHATLOG_NIET = '\n(Systeem: dit bericht kon niet tijdig in het logboek van de Poortwachter; doe in deze beurt geen agenda-actie, de Poortwachter ziet het niet. Vraag David het zo nodig opnieuw.)';
// wv3931: appChatLogStart (schrijven bij binnenkomst met de startend-teller) is weg; elke beurt schrijft zijn rij pas bij de start.
function appChatLogVoor(kanaal, rijen) {
  if (kanaal !== 'hoofd') return Promise.resolve(true);
  let t = null;
  return Promise.race([appChatLog(kanaal, rijen), new Promise(function (r) { t = setTimeout(function () { r(false); }, APP_CHATLOG_WACHT_MS); })])
    .then(function (ok) { clearTimeout(t); return ok === true; });
}
// "Claude via Telegram" ruimt chat_log op bij elk Telegram-bericht; gebruikt David een dag alleen de app, dan doet de pod het
// voor de eigen rijen (hooguit eens per uur).
function appChatLogOpruim() {
  const nu = Date.now();
  if (appStaat.chatlogOpgeruimd && nu - appStaat.chatlogOpgeruimd < 3600000) return;
  appStaat.chatlogOpgeruimd = nu;
  const f = { type: 'and', filters: [{ columnName: 'kanaal', condition: 'eq', value: 'app' }, { columnName: 'ts', condition: 'lt', value: nu - APP_CHATLOG_MS }] };
  appN8nZend('DELETE', '/data-tables/' + APP_CHATLOG_TABEL + '/rows/delete?filter=' + encodeURIComponent(JSON.stringify(f)))
    .catch(function (e) { logError('app-chatlog-opruim', e); });
}
  return { APP_CHATLOG_NIET, appChatLog, appChatLogVoor, appN8nZend };
};
