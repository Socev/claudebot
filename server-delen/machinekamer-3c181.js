'use strict';
// server-delen/machinekamer-3c181.js — uit server.js geknipt (regels 10739–10800 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appLabelGewoon, appRolOk, appSbRpc, appStaat, appStuur, appTeller, appWeiger, logError } = S;
// ── wv3746 (besluitenpagina nr 481 = 3C181 + nr 485 = 3C185, David Ja 21-11-2026 13:14) ──
// Mediaan looptijd (minuten, afgerond) van de geslaagde klussen in het register, per bovengrens (≥ 10 klussen) en van alle; 1 min onthouden.
const APP_AGENTS_MED_MIN = 10;
function appAgentsDuurMediaan(reg, nu) {
  const c = appStaat.agentsDuurMed;
  if (c && nu - c.op < 60000) return c.d;
  const med = function (l) { if (l.length < APP_AGENTS_MED_MIN) return null; l.sort(function (x, y) { return x - y; }); const m = l.length >> 1; return Math.max(1, Math.round((l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2) / 60000)); };
  const alle = [], per = {};
  Object.keys(reg || {}).forEach(function (k) {
    const r = reg[k] || {};
    if (r.status !== 'done' || !r.ok || !(r.started > 0) || !(r.ended > r.started)) return;
    const d = r.ended - r.started;
    alle.push(d);
    const mm = Number(r.max_minuten);
    if (mm > 0) (per[mm] = per[mm] || []).push(d);
  });
  const d = { alle: med(alle), per: {} };
  Object.keys(per).forEach(function (k) { const m = med(per[k]); if (m != null) d.per[k] = m; });
  appStaat.agentsDuurMed = { op: nu, d: d };
  return d;
}
// Open of geblokkeerde rijen die op rij id wachten (item:id in wacht_op): hooguit 5 met titel, en het aantal
function appAgentsWachters(id, items) {
  const l = (items || []).filter(function (x) { return x && (x.status === 'open' || x.status === 'geblokkeerd') && x.id !== id && Array.isArray(x.wacht_op) && x.wacht_op.indexOf('item:' + id) >= 0; });
  return { n: l.length, eerste: l.slice(0, 5).map(function (x) { return { wv: x.id, label: x.samenvatting ? String(x.samenvatting).slice(0, 160) : appLabelGewoon(x.label) }; }) };
}
const APP_AGENTS_WEG_RE = /app \([^)]{0,80}\): Hoeft niet meer/;
const APP_AGENTS_STUUR_PER_UUR = 40;
const APP_AGENTS_STUUR_FOUT = {
  onbekend: [404, 'deze klus staat niet (meer) in de werkvoorraad'],
  status: [409, 'deze klus is al gestart of klaar; ververs de lijst'],
  nacontrole: [409, 'een korte nacontrole gaat mee in de controleronde (08:30, 13:30, 18:30); Nu doen kan daar niet'],
  datum: [400, 'kies een datum na nu en binnen 400 dagen'],
  'niet-via-knop': [409, 'alleen een klus die je zelf met Hoeft niet meer schrapte kan terug'],
  veranderd: [409, 'deze klus is sinds het schrappen veranderd; vraag de machinekamer'] };
// POST /app/agents/rij {wv, actie: nu|schuif|weg|terug, niet_voor?}: één tik op een rij in Agents › In de rij. Alles in één
// databankfunctie (mk_werkvoorraad_app_stuur: rij op slot, alleen open/geblokkeerd, wachters omhangen vóór vervallen, logboek).
// Sessie, invoerslot, alleen de primaire kant, 40 per uur.
async function appAgentsRij(req, res, a, d) {
  const wv = d.wv, actie = String(d.actie || '');
  if (typeof wv !== 'number' || !Number.isInteger(wv) || wv < 1 || wv > 1e9 || ['nu', 'schuif', 'weg', 'terug'].indexOf(actie) < 0) return appWeiger(res, 400, 'ongeldig verzoek', 'agentsrij velden');
  let nv = null;
  if (actie === 'schuif') {
    const t = typeof d.niet_voor === 'string' && d.niet_voor.length <= 40 ? Date.parse(d.niet_voor) : NaN;
    if (!isFinite(t)) return appWeiger(res, 400, 'kies een datum', 'agentsrij datum');
    nv = new Date(t).toISOString();
  }
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
  if (!appTeller('agentsrij', APP_AGENTS_STUUR_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_AGENTS_STUUR_PER_UUR + ')', 'grens agentsrij');
  let r;
  // wv4456: dezelfde tik vanuit OVIS Code (Klaar / niet meer nodig op een klus) zegt dat in de notitie: "app (<apparaat>, OVIS Code): Hoeft niet meer"
  const door = String(a.naam || a.id || 'app').slice(0, 40) + (d.bron === 'ovis-code' ? ', OVIS Code' : '');
  try { r = await appSbRpc('mk_werkvoorraad_app_stuur', { p_id: wv, p_actie: actie, p_door: door, p_niet_voor: nv }, 15000); }
  catch (e) { logError('app-agentsrij', e); return appWeiger(res, 502, 'dat lukte nu niet; probeer het zo nog eens', 'agentsrij rpc'); }
  appStaat.wvCache = null;   // de volgende lezing toont de nieuwe stand
  if (!r || r.ok !== true) {
    const f = APP_AGENTS_STUUR_FOUT[r && r.fout] || [502, 'dat lukte nu niet; probeer het zo nog eens'];
    return appWeiger(res, f[0], f[1], 'agentsrij wv' + wv + ' ' + actie + ': ' + String((r && r.fout) || 'onbekend antwoord').slice(0, 40));
  }
  res._app.reden = 'agentsrij wv' + wv + ' ' + actie + (d.bron === 'ovis-code' ? ' (OVIS Code)' : '') + (r.wachters ? ' (' + r.wachters + ' wachters)' : '');
  appStuur(res, 200, { ok: true, wv: wv, actie: actie, status: r.status || null, wachters: Number(r.wachters) || 0 });
}
  return { APP_AGENTS_WEG_RE, appAgentsDuurMediaan, appAgentsRij, appAgentsWachters };
};
