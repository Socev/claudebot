'use strict';
// server-delen/wees-agents-herstart-server.js — uit server.js geknipt (regels 3948–4139 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { IO, KILL_GRACE_MS, agentFoutcode, agentStil, agentStilAf, autoNaAfloop, collectFiles, eindIsWachtzin, eindVoorlopigPad, fs, groepSignaal, isLimietFout, jobEindLog, jobs, logError, path, rapportRonde, rolPrimair, saveAgents, schrijfLog, sendReport, spillIfLarge, transcriptLees, weesLeeft } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appBestandLinks, APP_OPEN_LEEG, agentsReg, appBewaarAgent, appGesneuveldRonde, appOpenKnip, appVerlorenRonde, klusDagRonde, vakpodcastAfloop, wkVoorwerkAfloop, zoekUitAfloop
// ── wv211: wees-agents na een herstart van server.js (8-10-2026) ─────────────
// WAAROM. Een uitrol (of crash) stopt alleen server.js; agents draaien detached in een eigen procesgroep en leven door
// (gemeten 8-10 17:24: wv200 pid 487959 werkte nog 20 min af). Vroeger zette de opstart ze blind op
// afgebroken-containerherstart: de tikker startte ze dubbel en /health telde ze niet, dus een uitrol kon midden in hun
// werk vallen, en hun eindrapport kwam nooit (de stdout-pipe was weg). Nu blijft zo'n agent 'running' met de vlag wees
// (zie de opstart en weesLeeft). Status 'running' bewust: alle lezers (agentInfo/MAX_AGENTS, saveAgents, de tikker,
// de uitrolwachters, de app) tellen hem zo al mee. Deze ronde bewaakt zijn bovengrens en levert bij afloop zijn
// eindtekst uit het transcript af. Een echte containerherstart laat geen proces over: dan blijft het afgebroken.
const WEES_POLL_MS = 30 * 1000;
const WEES_KOP = '[Pod: deze agent liep door over een herstart van de pod-software heen; de eindcontrole van de pod is overgeslagen. Hieronder zijn laatste tekst uit de sessie.]';
const WEES_GEEN_TEKST = '(Geen afgeronde eindtekst in de sessie: de agent stopte midden in zijn werk of met een wachtzin. Het werk is mogelijk deels gedaan; controleer dat voor je het opnieuw start.)';

// Eindtekst uit het transcript (Fable B1): de laatste echte regel moet een assistant-regel van deze run zijn met
// stop_reason end_turn en tekst; één beurt staat als meerdere regels met hetzelfde message.id (thinking, text, ...).
// Al het andere (tool_use halverwege, een API-fout, een oude beurt uit een hervatte sessie) is geen eindtekst.
function weesEindtekst(a) {
  if (!a.transcript) {
    if (a.runtime === 'codex') { try { return { tekst: weesOpenKnip(fs.readFileSync(path.join(IO, a.job_id, 'codex-last.md'), 'utf8').trim()) }; } catch (e) {} }
    return { tekst: '' };
  }
  // wv715: een socev-transcript via de loper; appVerlorenAfronden leest het vooraf asynchroon (a.tekst_vooraf)
  let regels; try { regels = (typeof a.tekst_vooraf === 'string' ? a.tekst_vooraf : transcriptLees(a.transcript)).split('\n'); } catch (e) { return { tekst: '' }; }
  if (a.anker) regels = transcriptBeurtDeel(regels, a.anker, a.anker_laatst);   // wv716 C1: alleen het deel van DEZE beurt
  let msgId = null; const delen = [];
  for (let i = regels.length - 1; i >= 0; i--) {
    if (!regels[i].trim()) continue;
    let r; try { r = JSON.parse(regels[i]); } catch (e) { continue; }
    if (r.type !== 'user' && r.type !== 'assistant') continue;   // attachment, last-prompt, cost-state, queue-operation …
    if (r.isSidechain) continue;
    const m = r.message || {};
    if (msgId !== null) {   // nog meer blokken van dezelfde slotbeurt?
      if (r.type !== 'assistant' || m.id !== msgId) break;
    } else {
      if (r.type !== 'assistant') return { tekst: '' };
      const t0 = (Array.isArray(m.content) ? m.content : []).filter(function (b) { return b && b.type === 'text'; }).map(function (b) { return String(b.text || ''); }).join('\n');
      if (r.isApiErrorMessage) return { tekst: '', limiet: isLimietFout(t0) };
      if (m.stop_reason !== 'end_turn' || !(Date.parse(r.timestamp) > (a.started || 0))) return { tekst: '' };
      msgId = m.id || '';
    }
    const t = (Array.isArray(m.content) ? m.content : []).filter(function (b) { return b && b.type === 'text'; }).map(function (b) { return String(b.text || ''); }).join('\n').trim();
    if (t) delen.unshift(t);
    if (!msgId) break;   // zonder id geen samenhang te bewijzen: alleen deze regel
  }
  return { tekst: weesOpenKnip(delen.join('\n\n').trim()) };
}
// wv1712: ook een antwoord na een herstart (wees-agent, verloren app-beurt) zonder [OPEN …]-regel en zonder veld
function weesOpenKnip(t) { return typeof S.appOpenKnip === 'function' ? S.appOpenKnip(t, S.APP_OPEN_LEEG) : t; }

// wv716 (Fable wv703 C1): een hoofdkanaal-transcript is van het kanaal, niet van de beurt: na een herstart hervat de volgende
// beurt (heartbeat, Telegram, app) dezelfde sessie binnen seconden en schrijft in hetzelfde bestand. Alleen de regels vanaf de
// user-regel die het io-pad van deze job bevat (de [Systeem: invoerbestanden …]-hint in de prompt) tot de volgende echte
// user-regel tellen. Echt = geen sidechain, geen isMeta (afbeelding, skill-tekst), geen tool_result, geen samenvatting.
// Anker niet gevonden: niets (dan liever "verloren" dan het antwoord van een andere vraag).
function transcriptEchteUser(r) {
  if (!r || r.type !== 'user' || r.isSidechain || r.isMeta || r.isCompactSummary || r.isVisibleInTranscriptOnly) return false;
  const c = r.message && r.message.content;
  if (typeof c === 'string') return true;
  return Array.isArray(c) && !c.some(function (b) { return b && b.type === 'tool_result'; });
}
function transcriptUserTekst(r) {
  const c = r.message && r.message.content;
  if (typeof c === 'string') return c;
  return (Array.isArray(c) ? c : []).map(function (b) { return b && typeof b.text === 'string' ? b.text : ''; }).join('\n');
}
// wv5301: laatst = de laatste user-regel met het anker (een opnieuw opgepakte beurt houdt zijn job-id en staat dus twee keer in het transcript)
function transcriptBeurtDeel(regels, anker, laatst) {
  const users = [];
  regels.forEach(function (l, i) {
    if (l.indexOf('"user"') < 0) return;
    let r; try { r = JSON.parse(l); } catch (e) { return; }
    if (transcriptEchteUser(r)) users.push({ i: i, raak: transcriptUserTekst(r).indexOf(anker) >= 0 });
  });
  const raak = users.filter(function (u) { return u.raak; });
  if (!raak.length) return [];
  const begin = laatst ? raak[raak.length - 1] : raak[0], na = users[users.indexOf(begin) + 1];
  return regels.slice(begin.i, na ? na.i : undefined);
}
// wv5301: hoe ver kwam een afgebroken beurt? null = niet te zien; anders {laatste: niemand ging daarna verder in deze sessie, tools: ['naam {invoer}', …]}
function transcriptBeurtVerloop(tekst, anker) {
  const regels = String(tekst || '').split('\n'), deel = transcriptBeurtDeel(regels, anker, true);
  if (!deel.length) return null;
  const tools = [];
  deel.forEach(function (l) {
    if (!l.trim()) return;
    let r; try { r = JSON.parse(l); } catch (e) { return; }
    const c = r && r.type === 'assistant' && r.message && r.message.content;
    (Array.isArray(c) ? c : []).forEach(function (b) { if (b && b.type === 'tool_use') tools.push(String(b.name) + ' ' + JSON.stringify(b.input || {})); });
  });
  return { laatste: regels.lastIndexOf(deel[0]) + deel.length >= regels.length, tools: tools };
}

function weesStop(a, reden) {
  // Reden in het register (Fable K1): een tweede herstart tussen SIGTERM en SIGKILL verliest hem anders.
  a.wees_reden = reden; a.wees_kill_t = Date.now(); saveAgents();
  groepSignaal(a.pid, 'SIGTERM', a.loper_id);   // wv715: een socev-groep via de loper
}

// wv216 (Fable-review diff wv211 K3): afronden en afleveren gescheiden. Vroeger bleef een klare wees op een PASSIEVE pod
// 'running' tot de pod primair werd: /health agents.lopend bleef bezet en uitrol-na-agents.sh wachtte tot 3 u.
// (a) weesAfronden: register en jobs op done, ook als passief; het rapport bevroren in IO/<id>/wees-rapport.json (niet in
//     out/: dat zou als resultaatbestand meereizen) en a.wees_rapport_wacht + a.rapport 'wacht-op-primair'.
// (b) weesAfleveren: alleen als primair; leest het bevroren rapport (transcript alleen als terugval: de CLI kan het na
//     dagen opruimen, Fable K1), zodat het ook na een nieuwe herstart van server.js werkt. Geen jobs[id] voor zo'n
//     entry na een herstart (Fable K4): /result found:false is het veilige pad voor de tikker.
function weesRapportPad(id) { return path.join(IO, id, 'wees-rapport.json'); }
// wv3458 (David 19-11 21:59: "deze zin lees ik in 50% van de agentrapporten"): de kop alleen nog als er GEEN geldige eindtekst
// is (fout: dan zegt hij iets, "mogelijk niet af"). Met een echte eindtekst (end_turn, geen wachtzin) is het rapport gewoon af:
// geen kop in het rapport. Gemeten 28-10 t/m 19-11: 252 van 257 wezen hadden er een. Het spoor blijft in het register
// (wees, eindcontrole 'overgeslagen (wees)') en in de logregel wees-afgerond.
function weesTekst(e, fout) { return fout ? WEES_KOP + '\n\n' + (e.tekst ? e.tekst + '\n\n' : '') + WEES_GEEN_TEKST : e.tekst; }

function weesAfronden(id) {
  const a = S.agentsReg[id];
  if (!a || !a.wees || a.status !== 'running') return;
  const e = weesEindtekst(a);
  let fout = null;
  if (a.wees_reden === 'bovengrens') fout = 'afgebroken-bovengrens';
  else if (a.wees_reden === 'gestopt') fout = 'afgebroken-gestopt';
  else if (e.limiet) fout = 'limiet';
  else if (!e.tekst || eindIsWachtzin(e.tekst)) fout = 'wees-zonder-eindtekst';   // tikker: geblokkeerd, niet opnieuw (K3)
  if (a.wees_dood && fout === 'wees-zonder-eindtekst') {
    // Was al dood bij het opstarten en geen geldige eindtekst: hetzelfde als vroeger (afgebroken, geen rapport; de tikker
    // start opnieuw). Kan ook als passief: er gaat niets naar buiten.
    a.status = 'afgebroken-containerherstart'; a.ended = Date.now(); delete a.wees; delete a.wees_dood;
    saveAgents();
    delete jobs[id];
    return;
  }
  const volledig = weesTekst(e, fout);
  // Eerst het bevroren rapport, dan het register: na een herstart tussen die twee is hij nog 'running' en doet de ronde
  // (a) gewoon opnieuw. Lukt wegschrijven niet, dan blijft het transcript de terugval in (b).
  try { fs.mkdirSync(path.join(IO, id), { recursive: true }); fs.writeFileSync(weesRapportPad(id), JSON.stringify({ fout: fout, output: volledig })); }
  catch (err) { logError('wees-rapport-bevriezen', err); }
  // Register eerst en synchroon, dan pas het rapport: de ronde rondt hem zo nooit twee keer af (Fable K1 wv211).
  a.status = 'done'; a.ok = !fout; a.error = agentFoutcode(fout); a.ended = Date.now(); a.eindcontrole = 'overgeslagen (wees)';
  a.voorlopig = false; a.wees_rapport_wacht = true; a.rapport = 'wacht-op-primair';
  saveAgents();
  const j = jobs[id] || (jobs[id] = { agent: true, created: a.started || Date.now(), workspace: a.workspace, chat_id: a.chat_id || '' });
  j.status = 'done'; j.done_at = Date.now();
  const r = { ok: !fout, error: fout || '', output: volledig, workspace: a.workspace, runtime: a.runtime, wees: true };
  try { j.result = spillIfLarge(id, Object.assign({}, r)); } catch (err) { logError('wees-spill', err); j.result = r; }
  try { jobEindLog(id, j, a.workspace); } catch (err) { logError('wees-joblog', err); }
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'wees-afgerond', job_id: id, ok: r.ok, fout: fout, primair: rolPrimair() }));
  weesAfleveren(id);   // als primair meteen; anders in een volgende ronde
}

function weesAfleveren(id) {
  const a = S.agentsReg[id];
  if (!a || !a.wees_rapport_wacht || !rolPrimair()) return;
  let b = null; try { b = JSON.parse(fs.readFileSync(weesRapportPad(id), 'utf8')); } catch (e) {}
  if (!b || typeof b.output !== 'string') {
    // Terugval zonder bevroren rapport: lege tekst is nooit 'ok' (Fable-review diff wv216 K4).
    const e = weesEindtekst(a);
    const fout = a.error || (!e.tekst ? 'wees-zonder-eindtekst' : null);
    if (fout && a.ok) { a.ok = false; a.error = fout; }
    b = { fout: fout, output: weesTekst(e, fout) };
  }
  const outdir = path.join(IO, id, 'out');
  // Volgorde (Fable K2): bestanden verzamelen vóór appBewaar (die verplaatst ze uit out/), de jobmap als laatste weg.
  let files = []; try { files = collectFiles(outdir); } catch (err) { logError('wees-bestanden', err); }
  if (typeof S.appBestandLinks === 'function') b.output = S.appBestandLinks(b.output, id, outdir).tekst;   // wv5358
  const r = { ok: !b.fout, error: b.fout || '', output: b.output, files: files, workspace: a.workspace, runtime: a.runtime, wees: true };
  // Register vóór het rapport: nooit twee keer (een herstart hiertussen verliest dit ene rapport, zoals bij elke agent).
  delete a.wees_rapport_wacht; a.rapport = '-';
  saveAgents();
  const j = jobs[id];
  if (j && j.result) j.result.files = files;
  // Fable-review diff K2 wv211: niets tussen 'register' en sendReport mag het rapport tegenhouden.
  // wv3248: behalve de stille afloop (geslaagd, exact NIETS, machinekamer:, geen bestanden); agentStil gooit niet.
  const zoekUit = a.intern_stil === 'zoek-snel-uitzoek';   // wv3821: Zoek het uit, ook na een herstart nooit naar n8n
  if (zoekUit) { S.zoekUitAfloop(id, a, r, path.join(IO, id)); files = []; r.files = []; }
  const wkVoorwerk = a.intern_stil === 'wachter-voorwerk';   // wv4189
  if (wkVoorwerk) { S.wkVoorwerkAfloop(id, a, r, path.join(IO, id)); files = []; r.files = []; }
  const podcast = a.intern_stil === 'vakpodcast';   // wv5386
  if (podcast) { S.vakpodcastAfloop(id, a, r, path.join(IO, id)); files = []; r.files = []; }
  const stil = zoekUit || wkVoorwerk || podcast || agentStil(a.label, r, files);
  if (stil) agentStilAf(a, id); else sendReport(a, r);
  try { autoNaAfloop(id, { ok: r.ok, output: r.output }, a.label); } catch (err) { logError('wees-auto', err); }
  try { S.appBewaarAgent(id, a, outdir, stil ? null : r.output, r.ok, false); } catch (err) { logError('wees-appbewaar', err); }
  try { fs.rmSync(path.join(IO, id), { recursive: true, force: true }); } catch (err) {}
  try { fs.rmSync(eindVoorlopigPad(id), { force: true }); } catch (err) {}
}

function weesRonde() {
  const nu = Date.now();
  for (const id in S.agentsReg) {
    const a = S.agentsReg[id];
    if (a && a.wees_rapport_wacht) { try { weesAfleveren(id); } catch (e) { logError('wees-afleveren', e); } continue; }
    if (!a || !a.wees || a.status !== 'running') continue;
    const j = jobs[id];
    if (j && j.progress) {   // /result en /agents: looptijd en laatste activiteit (Fable K6)
      j.progress.running_ms = nu - (a.started || nu);
      let m = 0; try { m = fs.statSync(a.transcript).mtimeMs; } catch (e) {}
      if (m) j.progress.last_activity_ms = Math.max(0, nu - m);
    }
    if (weesLeeft(a.pid, id, a)) {
      // De watchdog is met het oude server.js gestorven: zonder deze grens bezet een hangende wees eeuwig een slot.
      if (!a.wees_reden && a.max_minuten && nu - (a.started || nu) > a.max_minuten * 60 * 1000 + WEES_POLL_MS) weesStop(a, 'bovengrens');
      else if (a.wees_reden && nu - (a.wees_kill_t || 0) > KILL_GRACE_MS) groepSignaal(a.pid, 'SIGKILL', a.loper_id);
      continue;
    }
    // Afronden ook als passief (wv216); het rapport gaat alleen als primair de deur uit (weesAfleveren toetst dat per
    // ronde: de rol is na een start eerst passief, Fable B2 wv211).
    try { weesAfronden(id); } catch (e) { logError('wees-afronden', e); }
  }
  // wv364: bestanden van agents die bij een herstart sneuvelden alsnog in de tab Bestanden (alleen als primair).
  if (rolPrimair()) { try { S.appGesneuveldRonde(nu); } catch (e) { logError('app-gesneuveld', e); } }
  if (rolPrimair() && typeof rapportRonde === 'function') { try { rapportRonde(); } catch (e) { logError('agent-rapport', e); } }   // wv5301: niet afgeleverde rapporten na een herstart
  if (rolPrimair() && typeof S.klusDagRonde === 'function') S.klusDagRonde(Date.now()).catch(function (e) { logError('klusdag', e); });   // wv4698
  S.appVerlorenRonde();   // wv716: app-beurten die een herstart niet overleefden (alleen als primair; zelf gevangen)
}
  return { WEES_POLL_MS, transcriptBeurtVerloop, weesEindtekst, weesRonde, weesStop };
};
