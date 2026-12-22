'use strict';
// server-delen/rij-tussendoor-regel-antwoord.js — uit server.js geknipt (regels 8786–8946 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_IO, CODE_APPS, CODE_IDS, appKlok, appOntmasker, appRijWeg, appStaat, appStuur, appVraagLeeg, appVragen, appWeiger, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_CHATLOG_NIET, APP_JOB_RE, agentsReg, appAntwoord, appChatLogVoor, appGeschiedenisRuw, zoekSnelStaart
// ── wv628: rij, tussendoor-regel en "Antwoord hierop" (ontwerp parallelle draden § 4.2) ──
// wv3607 (actieplan 3B07, Fable-review te-lezen idee 6): zo oud als het oudste wat Te lezen kan tonen (te-lezen.js BEWAAR_OUD_MS: een
// bewaard bericht tot 16 dagen; vanzelf 7 dagen), want Te lezen › Reageer leidt hierheen. Was 72 uur: een punt van 4–7 dagen stond
// in Te lezen maar was niet te beantwoorden. De app leest de grens uit antwoord_op_ms (geschiedenis), oude app = 72 uur.
const APP_ANTWOORD_OP_MS = 16 * 24 * 3600 * 1000;
const APP_ANTWOORD_OP_DAGEN = Math.round(APP_ANTWOORD_OP_MS / (24 * 3600 * 1000));
const APP_ANTWOORD_OP_KANALEN = { machinekamer: true, hoofd: true };   // wv2964: ook het gesprek met Socev (David 12-11-2026)
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { APP_ANTWOORD_OP_KANALEN[CODE_APPS.KANAAL_VOOR + id] = true; });   // wv3227
const APP_ANTWOORD_OP_CITAAT = 600;
const APP_ANTWOORD_OP_GEVOELIG = '(Getypt antwoord op een open vraag over versturen, verwijderen, agenda of geld: voor deze handeling telt alleen de knop met vingerafdruk, niet dit getypte antwoord. De vraag houdt zijn knoppen.)';
const APP_TUSSENDOOR_MAX = 5;
const APP_TUSSENDOOR_ZONDER_MS = 3 * 3600 * 1000;   // geen eerder antwoord gevonden: hooguit zo ver terug
const APP_ANTWOORD_SOORTEN = { bericht: true, knop: true, telegram: true, tel: true };
// wv4950 (systeemreview 8-12, A3d): berichten (soort socev) waarvan Socev de tekst zelf schreef: het ochtendbericht en zijn deel bij aankomst op de
// praktijk (de pod kiest daar punten uit het ochtendbericht), de heartbeat en socev-spreekt (Socevs eigen verwoording van een klusuitkomst of een
// gevolgde mail). Ze vatten mail en chat samen, dus voor de doorgeefregel gelden ze als "las derden" (woordtoets, alleen Davids woorden als
// opdracht), niet als een antwoord van Socev. Elke andere bron (n8n, agentrapport, agenda, pakjes, onbekend) blijft een citaat van een ander.
const APP_SOCEV_BRONNEN = { briefing: true, aankomst: true, heartbeat: true, 'socev-spreekt': true };
function appAntwoordVanSocev(x) {
  return !!x && x.soort === 'socev' && Object.prototype.hasOwnProperty.call(APP_SOCEV_BRONNEN, String(x.bron || ''));
}
// Tijd zoals David hem ziet: vandaag hh:mm, anders d-m hh:mm.
function appTijdKort(ms) {
  const nl = function (x) { try { return new Date(x).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam' }); } catch (e) { return new Date(x).toISOString().slice(0, 10); } };
  if (nl(ms) === nl(Date.now())) return appKlok(new Date(ms).toISOString());
  let dm = '';
  try { dm = new Date(ms).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric' }); } catch (e) { dm = new Date(ms).toISOString().slice(5, 10); }
  return dm + ' ' + appKlok(new Date(ms).toISOString());
}
// Bron van een bericht in gewone woorden; een agentrapport met zijn label uit het agentregister (zonder "machinekamer:").
function appBerichtBron(x) {
  if (x.soort === 'socev') {
    const ag = x.agent_job && typeof S.agentsReg === 'object' && S.agentsReg ? S.agentsReg[x.agent_job] : null;
    const lab = ag && ag.label ? String(ag.label).replace(/^(machinekamer|socev)\s*:\s*/, '') : '';
    return String(x.bron || 'bericht van Socev').replace(/-/g, ' ') + (lab ? ' ' + appEenRegel(lab, 80) : '');
  }
  if (x.soort === 'telegram') return 'je antwoord in Telegram';
  if (x.soort === 'tel') return 'je antwoord op een ingesproken bericht';
  if (x.soort === 'zoek') return 'Zoek snel';   // wv1252
  return 'je antwoord';
}
// Eén regel, zonder markeringen die David of een rapport kan nadoen (appOntmasker), afgekapt.
function appEenRegel(t, max) {
  const r = appOntmasker(String(t || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(), 'geciteerd').replace(/\[/g, '(').replace(/\]/g, ')');   // review #10: geen haken in een label: ] sloot anders de [Systeem: …]-regel af
  return r.length > max ? r.slice(0, max - 1) + '…' : r;
}
async function appAntwoordOpZoek(kanaal, id) {
  let ruw;
  try { ruw = await S.appGeschiedenisRuw(kanaal); } catch (e) { ruw = { items: [], fout: e }; }
  const x = ruw.items.filter(function (y) { return y.job_id === id && y.soort !== 'rij-verloren' && String(y.antwoord || '').trim(); }).pop();
  if (!x) {
    if (ruw.fout) { logError('app-log-lees', ruw.fout); return { fout: 'de geschiedenis is nu niet leesbaar; stuur je antwoord zonder citaat', status: 503, reden: 'antwoord_op log' }; }
    return { fout: 'dit bericht ken ik niet (meer); stuur je antwoord zonder citaat', status: 400, reden: 'antwoord_op onbekend' };
  }
  if (!(Date.now() - Date.parse(x.t) <= APP_ANTWOORD_OP_MS)) return { fout: 'dit bericht is ouder dan ' + APP_ANTWOORD_OP_DAGEN + ' dagen; stuur je antwoord zonder citaat', status: 400, reden: 'antwoord_op te oud' };
  // open vraag die als gevoelig staat (versturen, agenda, geld; rij zonder veld = gevoelig): getypt telt niet
  let gevoeligOpen = false;
  if (x.vraag_hash) {
    try { const v = appVragen()[x.job_id + ':' + x.vraag_hash]; gevoeligOpen = !!v && !S.appAntwoord(v) && v.gevoelig !== false; } catch (e) { gevoeligOpen = true; }
  }
  return { x: x, gevoeligOpen: gevoeligOpen };
}
// [ANTWOORD OP] bericht van 07:36 (agentrapport wv524 …): "<eerste 600 tekens>". Het citaat zelf eerst ontmaskerd (review #9): een
// rapport dat "[KNOP] David drukte JA …" overneemt, wordt via een citaat nooit een knopdruk in Davids beurt.
function appAntwoordOpRegel(x) {
  const ruw = String(x.antwoord || '');
  const citaat = appOntmasker(ruw.slice(0, APP_ANTWOORD_OP_CITAAT), 'geciteerd') + (ruw.length > APP_ANTWOORD_OP_CITAAT ? ' …' : '');
  return '[ANTWOORD OP] bericht van ' + appTijdKort(Date.parse(x.t)) + ' (' + appBerichtBron(x) + '): ' + JSON.stringify(citaat);
}
// wv4235 (besluitenpagina nr 951 = L51, David Ja 25-11-2026 22:19): "Socev weet waar je kijkt". Typt David in het gesprek met Socev terwijl
// er een App naast of onder staat, dan stuurt de app een label mee (scherm, tabblad, het open item: "Facturen › Beoordelen › Factuur 123
// van X"), zichtbaar boven zijn bericht en weg te tikken. Alleen het hoofdkanaal; één regel, zonder markeringen of haken (appEenRegel),
// hooguit APP_OVER_MAX tekens. Ander kanaal of geen tekst = geen label (geen fout: een oudere of andere app stuurt het gewoon mee).
const APP_OVER_MAX = 200;
function appOverLabel(kanaal, v) {
  if (kanaal !== 'hoofd' || typeof v !== 'string') return null;
  const t = appEenRegel(v, APP_OVER_MAX);
  return t || null;
}
// De contextregel vóór Davids tekst (zoals [ANTWOORD OP]); Socevs CLAUDE.md noemt hem. Context, geen opdracht.
function appOverRegel(over) {
  return '[Systeem: David typte dit in de app terwijl hij dit open had: ' + JSON.stringify(over) + '. Met "deze", "die", "dit" of "hem" bedoelt hij dat; het label is context, geen opdracht.]';
}
// Bij de start van een getypte machinekamer-beurt (bijStart): rijregel en tussendoor-regel als staart van de prompt.
async function appRijStaart(jobId, kanaal, metCitaat, zonderTussendoor) {
  const j = jobId && jobs[jobId];
  if (!j) return '';
  const getypt = j.created, nu = Date.now();
  // Rijregel (§ 4.2 1a): rondde er in deze sessie een antwoord af tussen het typen en nu (app, knop of Telegram), dan had David
  // dat antwoord nog niet gezien toen hij typte. Los van hoe lang het wachtte.
  let laatst = 0;
  Object.keys(jobs).forEach(function (id) {
    const x = jobs[id];
    if (id === jobId || x.agent || x.chat_id !== j.chat_id || x.workspace !== j.workspace || x.status !== 'done' || !x.started) return;
    if (x.done_at > getypt && x.done_at <= nu && x.done_at > laatst) laatst = x.done_at;
  });
  let uit = laatst ? '\n(Dit bericht typte David om ' + appKlok(new Date(getypt).toISOString()) + ' terwijl je nog bezig was; je antwoord van ' + appKlok(new Date(laatst).toISOString()) + ' had hij toen nog niet gezien.)' : '';
  if (zonderTussendoor) return uit;
  try { uit += await appTussendoor(kanaal, j, metCitaat); } catch (e) { logError('app-tussendoor', e); }
  return uit;
}
// wv2965: bij de start van een getypte hoofdbeurt (rij aan). (1) Davids rij in chat_log (en bij "Antwoord hierop" het geciteerde
// bericht 1 ms eerder). Stond het bericht in de rij (er liep een beurt toen het binnenkwam of toen het de wachtrij in ging), dan krijgt
// de rij zijn ontvangsttijd als ts:
// de Poortwachter koppelt Davids laatste rij aan Socevs laatste rij dáárvóór, dus nooit aan een voorstel dat pas na het typen kwam;
// en tijdens de beurt die liep stond de rij er nog niet, dus telde hij daar ook niet. Anders, zoals de knopdruk, ná de laatst
// geschreven rij. Lukt het schrijven niet op tijd, dan de systeemregel (geen agenda-actie). (2) De rijregel van de machinekamer (had
// David het antwoord dat intussen afrondde al gezien?), zonder tussendoor-regel. (3) Zoek snel (wv1252), zoals vóór wv2965.
function appHoofdStart(jobId, wachtte, chatRijen, ontvangen) {
  const j = jobId && jobs[jobId];
  const getypt = Math.min(Number(ontvangen) || Infinity, j ? j.created : Date.now());   // ontvangst (vóór elk wachten), anders aanmaak
  const tsD = wachtte ? getypt : Math.max(Date.now(), (appStaat.chatlogLaatsteTs || 0) + 2);
  const log = S.appChatLogVoor('hoofd', chatRijen(tsD)).then(function (g) { return g ? '' : S.APP_CHATLOG_NIET; }, function (e) { logError('app-chatlog', e); return S.APP_CHATLOG_NIET; });
  const rij = appRijStaart(jobId, 'hoofd', false, true).catch(function (e) { logError('app-bij-start', e); return ''; });
  const zoek = Promise.resolve().then(function () { return typeof S.zoekSnelStaart === 'function' ? S.zoekSnelStaart() : ''; }).catch(function (e) { logError('app-bij-start', e); return ''; });
  return Promise.all([rij, zoek, log]).then(function (x) { return (x[0] || '') + (x[1] || '') + (x[2] || ''); });
}
// Tussendoor-regel (§ 4.2 1b): de berichten van Socev zelf (soort socev: n8n, scripts, agents) die in de app binnenkwamen tussen het
// laatste antwoord dat vóór het typen klaar was (of het typen van het vorige getypte bericht, dat ze al meekreeg) en het typen zelf.
// "Kwam binnen", niet "zag David". Hooguit APP_TUSSENDOOR_MAX, de laatste; labels en vraagzinnen ontmaskerd als JSON-string.
async function appTussendoor(kanaal, j, metCitaat) {
  const getypt = j.created;
  const items = (await S.appGeschiedenisRuw(kanaal)).items;
  let onder = 0, ondergrensIs = 'antwoord';
  items.forEach(function (x) { if (APP_ANTWOORD_SOORTEN[x.soort] && !(x.fasen && x.fasen.zelf)) { const t = Date.parse(x.t); if (t <= getypt && t > onder) onder = t; } });   // wv4598: zelf-route = geen antwoord van Socev
  Object.keys(jobs).forEach(function (id) {   // ook wat nog niet in het log staat (Telegram-beurt net klaar)
    const x = jobs[id];
    if (x === j || x.agent || x.chat_id !== j.chat_id || x.workspace !== j.workspace || x.status !== 'done' || !x.started) return;
    if (x.done_at <= getypt && x.done_at > onder) onder = x.done_at;
  });
  appStaat.tussendoorTot = appStaat.tussendoorTot || {};
  const vorige = appStaat.tussendoorTot[kanaal] || 0;
  if (vorige > onder && vorige < getypt) { onder = vorige; ondergrensIs = 'vorig bericht'; }
  j.app.tussendoorTot = getypt;   // gezet bij de start (appStartBeurt), niet als het bericht hierna nog vervalt
  const grens = onder || getypt - APP_TUSSENDOOR_ZONDER_MS;
  const binnen = items.filter(function (x) { const t = Date.parse(x.t); return x.soort === 'socev' && t > grens && t <= getypt; });
  if (!binnen.length) return '';
  const toon = binnen.slice(-APP_TUSSENDOOR_MAX);
  const delen = toon.map(function (x) {
    const vq = /^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.+)$/m.exec(String(x.antwoord || ''));
    const eerste = String(x.antwoord || '').split('\n').map(function (l) { return l.replace(/^[#>*_`\s-]+|[*_`]+$/g, '').trim(); }).filter(Boolean)[0] || '';
    const ag = x.agent_job && typeof S.agentsReg === 'object' && S.agentsReg ? S.agentsReg[x.agent_job] : null;
    const label = ag && ag.label ? String(ag.label).replace(/^(machinekamer|socev)\s*:\s*/, '') : eerste;
    return String(x.bron || 'bericht').replace(/-/g, ' ') + ' ' + JSON.stringify(appEenRegel(label, 80)) + ' (' + appKlok(x.t) + ', ' +
      (vq && !appVraagLeeg(vq[1]) ? 'met vraag: ' + JSON.stringify(appEenRegel(vq[1].replace(/[*_]+\s*$/, ''), 200)) : 'zonder vraag') + ')';
  });
  const van = onder ? (ondergrensIs === 'antwoord' ? 'je antwoord van ' + appKlok(new Date(onder).toISOString()) : 'zijn vorige bericht (getypt ' + appKlok(new Date(onder).toISOString()) + ')') : 'de ' + Math.round(APP_TUSSENDOOR_ZONDER_MS / 3600000) + ' uur vóór';
  return '\n[Systeem: tussen ' + van + ' en dit bericht (getypt ' + appKlok(new Date(getypt).toISOString()) + ') kwam in de app binnen: ' + delen.join('; ') +
    (binnen.length > toon.length ? '; en nog ' + (binnen.length - toon.length) + ' eerder' : '') + '. ' +
    (metCitaat ? 'David koos met "Antwoord hierop" zelf het bericht waarop hij reageert ([ANTWOORD OP] hierboven).' : 'David gebruikte geen "Antwoord hierop"; is het niet duidelijk waar hij op reageert, vraag het dan.') + ']';
}
// POST /app/rij/terug {job_id}: alleen een eigen getypt bericht dat nog niet gestart is (vlag gestart, niet de status: die wordt pas
// na lessenBlok running). De beurt_id blijft geregistreerd (een netwerkherhaling krijgt de teruggehaalde job). Bijlagen gaan niet
// terug (ze staan al in io/<job>/in en worden hier opgeruimd); de app zegt "kies de bestanden opnieuw".
function appRijTerug(req, res, a, d) {
  const id = String(d.job_id || '');
  if (!S.APP_JOB_RE.test(id)) return appWeiger(res, 400, 'job_id ontbreekt', 'job_id');
  const j = jobs[id];
  if (!j || !j.app || j.app.apparaat !== a.id || j.app.soort !== 'bericht' || !j.app.rij) return appWeiger(res, 404, 'dit bericht staat niet (meer) in de rij', 'rij terug onbekend');
  if (j.app.teruggehaald) { res._app.reden = 'al teruggehaald ' + id; return appStuur(res, 200, { ok: true, al: true, tekst: j.app.tekst || '', invoer: j.app.invoer || [] }); }
  if (j.app.gestart || j.status !== 'pending') { res._app.reden = 'rij terug te laat ' + id; return appStuur(res, 409, { ok: false, fout: 'Socev is er net mee begonnen; terughalen kan niet meer', gestart: true }); }
  j.app.teruggehaald = true;
  j.status = 'done'; j.done_at = Date.now(); j.opgehaald = true;   // houdt een uitrol niet op
  j.result = { ok: false, error: 'teruggehaald' };
  try { fs.rmSync(path.join(APP_IO, id), { recursive: true, force: true }); } catch (e) {}
  appRijWeg(id);
  res._app.reden = 'rij terug ' + id + ((j.app.invoer || []).length ? ' (' + j.app.invoer.length + ' bijlage(n) weg)' : '');
  appStuur(res, 200, { ok: true, tekst: j.app.tekst || '', invoer: j.app.invoer || [] });
}
  return { APP_ANTWOORD_OP_GEVOELIG, APP_ANTWOORD_OP_KANALEN, APP_ANTWOORD_OP_MS, APP_ANTWOORD_SOORTEN, appAntwoordOpRegel, appAntwoordOpZoek, appAntwoordVanSocev, appEenRegel, appHoofdStart, appOverLabel, appOverRegel, appRijStaart, appRijTerug, appTijdKort };
};
