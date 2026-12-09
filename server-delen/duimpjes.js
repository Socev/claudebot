'use strict';
// server-delen/duimpjes.js — uit server.js geknipt (regels 19475–19544 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_JOB_RE, APP_KANALEN, APP_LOG_MS, appLeesStreng, appLogLees, appSbRpc, appSchrijfJson, appStuur, appTeller, appUitvoer, appWeiger, jobs, logError, path } = S;
// ── Duimpjes (wv304; bouwplan "Socev-app als hoofdkanaal" § 3.4 en § 5 fase 5, verbeterloop § 2 "expliciet, micro") ──
// POST /app/reactie {kanaal, job_id, duim: up|down|weg}: 👍/👎 onder een Socev-bericht in de app (ook een "via Telegram"-beurt
// en een bericht van n8n). De app stuurt de gewenste stand, geen wissel: twee keer dezelfde tik is één rij. Schrijft naar
// secondbrain.verbeterlog via de bestaande RPC sb_verbeterlog_toevoegen (de ingang van AI - Verbeterlog; geheim
// N8N_WEBHOOK_VERBETERLOG, geen nieuwe sleutel). Eén rij per bericht: referentie app:<kanaal>:<job_id>; de RPC werkt een
// bestaande reactierij bij (unieke index op referentie bij soort reactie). Intrekken = signaal 'ingetrokken': de rij blijft
// (de kaizen-review ziet dat David van mening veranderde), verwerkt gaat terug op false. Geen berichtinhoud naar de databank:
// context = alleen kanaal, soort en tijdstip; de tekst staat in het app-log op de pod (30 dagen).
// Lokaal reacties.json (kanaal:job -> {duim, t, id}) voor de stand van de knoppen in de geschiedenis, 30 dagen.
const APP_REACTIES = path.join(APP_DATA, 'reacties.json');
const APP_REACTIE_PER_UUR = 120;
const APP_REACTIE_SIGNAAL = { up: '\u{1F44D}', down: '\u{1F44E}', weg: 'ingetrokken' };
function appReacties() {
  const m = appLeesStreng(APP_REACTIES, {}), grens = Date.now() - APP_LOG_MS;
  Object.keys(m).forEach(function (k) { if (!m[k] || !(Date.parse(m[k].t) >= grens)) delete m[k]; });
  return m;
}
async function appReactieBericht(kanaal, id) {
  let items = [];
  try { items = await appLogLees(kanaal); } catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
  let x = null;
  for (let i = items.length - 1; i >= 0 && !x; i--) if (items[i].job_id === id) x = items[i];
  if (!x) {   // net klaar, nog niet in het log (zoals appGeschiedenis)
    const j = jobs[id];
    if (j && j.app && j.app.kanaal === kanaal && j.status === 'done') x = { t: new Date(j.done_at || j.created).toISOString(), soort: j.app.soort, antwoord: appUitvoer(j), ok: (j.result || {}).ok !== false };
  }
  return x && x.ok !== false && String(x.antwoord || '').trim() ? x : null;
}
// Per bericht één tegelijk (Fable wv304 #1): twee snelle tikken lezen anders allebei de oude stand, en dan meldt de tweede
// "ongewijzigd" terwijl de eerste nog schrijft.
const appReactieKeten = {};
async function appReactieRoute(req, res, a, d) {
  const kanaal = String(d.kanaal || ''), id = String(d.job_id || ''), duim = String(d.duim || '');
  if (!APP_KANALEN[kanaal] || !APP_JOB_RE.test(id) || !Object.prototype.hasOwnProperty.call(APP_REACTIE_SIGNAAL, duim)) return appWeiger(res, 400, 'ongeldig verzoek', 'reactie velden');
  let x;
  try { x = await appReactieBericht(kanaal, id); } catch (e) { logError('app-reactie', e); return appWeiger(res, 503, 'geschiedenis nu niet leesbaar', 'app-log'); }
  if (!x) return appWeiger(res, 404, 'bericht niet gevonden', 'reactie onbekend id');
  const sl = kanaal + ':' + id;
  const deze = (appReactieKeten[sl] || Promise.resolve()).then(function () { return appReactieZet(kanaal, sl, duim, x); });
  const staart = appReactieKeten[sl] = deze.catch(function () {});
  let uit;
  try { uit = await deze; } catch (e) { logError('app-reactie', e); uit = { status: 500, fout: 'fout op de pod', reden: 'uitzondering' }; }
  if (appReactieKeten[sl] === staart) delete appReactieKeten[sl];   // niemand wacht meer achter deze tik
  if (uit.fout) return appWeiger(res, uit.status, uit.fout, uit.reden);
  appStuur(res, 200, uit.body);
}
async function appReactieZet(kanaal, sl, duim, x) {
  const doel = duim === 'weg' ? null : duim;
  let m;
  try { m = appReacties(); } catch (e) { logError('app-reactie', e); return { status: 503, fout: 'reacties nu niet leesbaar', reden: 'reacties.json' }; }
  if ((m[sl] ? m[sl].duim : null) === doel) return { body: { ok: true, duim: doel, ongewijzigd: true } };
  // de grens telt alleen wat echt naar de databank gaat (Fable wv304 #5); al het andere valt onder 'alles'
  if (!appTeller('reactie', APP_REACTIE_PER_UUR, 3600000)) return { status: 429, fout: 'te veel reacties dit uur', reden: 'grens reactie' };
  const geheim = process.env.N8N_WEBHOOK_VERBETERLOG || '';
  if (!geheim) return { status: 503, fout: 'verbeterlog niet ingericht', reden: 'geen verbeterlog-geheim' };
  const soort = x.soort === 'socev' ? (x.bron || 'socev') : x.soort === 'telegram' ? 'telegram' : x.soort === 'zoek' ? 'zoek-snel' : 'app';   // wv1252
  let r;
  try {
    r = await appSbRpc('sb_verbeterlog_toevoegen', { p: { secret: geheim, bron: 'app-reactie', soort: 'reactie', outputsoort: (kanaal + '/' + soort).slice(0, 60),
      referentie: 'app:' + sl, signaal: APP_REACTIE_SIGNAAL[duim], context: 'kanaal ' + kanaal + '; ' + soort + '; bericht ' + String(x.t || '').slice(0, 24) } });
  } catch (e) { logError('app-reactie', e); return { status: 503, fout: 'verbeterlog nu niet bereikbaar; probeer het straks opnieuw', reden: 'rpc' }; }
  // 503 en niet 502: 502/504 betekent voor de app "pod weg" (Fable wv304 #4)
  if (!r || r.ok !== true) { logError('app-reactie', new Error('rpc: ' + String(r && r.fout || 'geen antwoord'))); return { status: 503, fout: 'verbeterlog weigerde de reactie', reden: 'rpc ' + String(r && r.fout || '').slice(0, 40) }; }
  try {
    m = appReacties();
    if (doel) m[sl] = { duim: doel, t: new Date().toISOString(), id: r.id }; else delete m[sl];
    appSchrijfJson(APP_REACTIES, m);
  } catch (e) { logError('app-reactie', e); return { status: 500, fout: 'opgeslagen in de verbeterlog, maar de stand hier niet; tik nog eens', reden: 'reacties.json schrijven' }; }
  return { body: { ok: true, duim: doel } };
}
  return { appReactieRoute, appReacties };
};
