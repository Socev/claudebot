'use strict';
// server-delen/werklessen-context.js — uit server.js geknipt (regels 3042–3343 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { denkstand, CODE_APPS, CODE_IDS, DEFAULT_WS, GEREEDSCHAP_LEZEN_MAX_UIT, IO, MANAGER_POORT_SESSIES, SECRET, WORKSPACES, basisOmgeving, collectFiles, fs, jobEindLog, jobs, logError, loperInvoermap, loperJobmap, loperVoorRun, managersPoortBox, managersPoortToets, path, projectDirFor, runMetFallback, saveSessions, schrijfLog, sessieProefOverdracht, sessieResetOp, sessieSleutel, sessionKey, spillIfLarge, transcriptMeterBewezen } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appBestandLinks, APP_KANAAL_VAN_CHAT, BEURTPAS_BESTAND, MANAGERS_MOD, MANAGER_POD_RONDE, MK_ENV_WEG, SESSIE_ROUTES, appBeurtLabel, appBewaar, appBewaarNoot, appInvoerBewaar, appInvoerRegel, appLopendSpawn, appOpenNaRun, appUniekeNaam, beurtpasVoor, chatSessions, cijfermeesterBot, doorgeefDirectNaRun, mkNoodTekst, podRondeDraai, runIsMk, socevSmalOpts, weekinhaal
// ── Werklessen op context (19-9-2026, akkoord David: "Ja dat mag") ──────────
// WAAROM DIT HIER STAAT. CLAUDE.md liet elke sessie `00_Systeem/Werklessen.md`
// integraal meelezen: 49,6 KB met 67 lessen, waarvan er per taak een handvol van
// toepassing is. Gemeten met de vaste toetsset in `mk-scripts/lessen` (30 echte
// situaties, 37 verwachte lessen): op betekenis ophalen levert 91,9 % van de
// juiste lessen in de top 5, tegen 51,4 % voor kale woordmatching - en het blok
// is dan ~2,6 KB in plaats van 49,6 KB.
// server.js is de enige plek waar ALLE kanalen langskomen: heartbeat, de vier
// wachters, de briefing, de droomronde, de consolidaties, de chatbeurten en de
// achtergrondagenten. Elke workflow zijn eigen knoop geven is twaalf plekken die
// uit elkaar gaan lopen (dezelfde reden waarom de secretpoort van drie greps naar
// één module ging).
//
// FAIL-OPEN, MAAR ZICHTBAAR. Een mislukte lessen-call mag een beurt nooit
// blokkeren: werk gaat voor, dus bij elke fout gaat de beurt door zonder blok.
// Wel schrijft elke poging een regel in `machinekamer.luik_log` (actie `lessen`),
// zodat "nul lessen geleverd" en "geleverd zonder vector" via mk_luik_alarm boven
// komen in plaats van stil te blijven. Die actie staat in `luik_bron` op
// telt_items = false: het aantal lessen per nacht schommelt met de drukte en is
// dus geen gezondheidsmaat - het uitblijven van aanroepen en de foutregels zijn
// dat wel.
// NOODREM: LESSEN_INJECTIE=0 in de omgeving zet het uit zonder uitrol.
const LESSEN_AAN = process.env.LESSEN_INJECTIE !== '0';
const LESSEN_MAX = parseInt(process.env.LESSEN_MAX || '5', 10);
const LESSEN_TIMEOUT = parseInt(process.env.LESSEN_TIMEOUT_MS || '6000', 10);
const LESSEN_CF_ACCOUNT = process.env.CF_ACCOUNT_ID || '23df9b0607bb70f6d7f15a63ec843d6d';
const LESSEN_CF_BASIS = process.env.SMAL_CF_BASIS || 'https://api.cloudflare.com';   // alleen de toets wijst elders heen (wv424b)
const LESSEN_EMBED_MODEL = '@cf/baai/bge-m3';   // 1024 dims, meertalig; de lessen zijn Nederlands
// Welke sessie hoort bij welk domein. Wat hier NIET in staat krijgt geen
// domeinfilter en dus de lessen uit alle domeinen: een regel of twee te veel is
// goedkoper dan een gemiste correctie van David.
// Cijfer-Meester (wv363, Fable-review wv200 K3): die sessies gaan alleen over sectorcijfers.
// - 'cijfer-meester' (app, alleen David) -> 'beide': mk_lessen_hybride filtert op `domein = p_domein or domein = 'beide'`,
//   dus geen pa- en geen machinelessen, wel de algemene (o.a. "een plausibel getal is geen geverifieerd getal"). Let op:
//   'beide' bevat ook taaklessen die op trefwoord meekomen en soms een naam of praktijkzaak noemen; voor David alleen is
//   dat aanvaardbaar.
// - 'cijfermeester' (@cijfermeester_bot) deelt David met Christof Zwart en Anton -> 'geen': helemaal geen lessenblok
//   (lessenBlok stopt), want ook een 'beide'-les kan Davids zaken noemen. De Poortwachter-kop in n8n eist al bron + status.
const LESSEN_DOMEIN = {
  '40687': 'pa', 'agenda-wachter': 'pa', 'correspondentie-wachter': 'pa',
  'actie-bewaker': 'pa', 'personeels-wachter': 'pa', 'nachtconsolidatie': 'pa',
  'dagplan': 'pa', 'parro': 'pa', 'signal': 'pa', 'cijfermeester': 'geen', 'cijfer-meester': 'beide', 'ovis-nza': 'geen', 'ovis-nza-check': 'geen', 'ovis-nza-rechter': 'geen', 'ovis-nza-rechter-nza': 'geen', 'ovis-nza-rechter-eiser': 'geen',   // wv3087: vertrouwelijk procesdossier, geen lessen die andere zaken noemen
 
  'telegram-debug': 'machine', 'structuur-wachter': 'machine', 'werkkamer': 'machine',
  'vault-concierge': 'machine', 'site-verversing': 'machine', 'kaizen-review': 'machine',
  'pod-uitrol': 'machine', 'webhook-bewaker': 'machine', 'keten-attest': 'machine', 'ciso': 'machine',
  'data-manager': 'machine',  // wv844
  'design-manager': 'machine', // wv845
  'ui-manager': 'machine',     // wv896 (Fable diffreview #8)
  'mrlean': 'machine',         // wv2430
  'model-manager': 'machine',  // wv4641 (pod-ronde, geen taalmodel; de afwerkrij is machinekamer)
  'dagsamenvatting': 'machine'  // wv589
};
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { LESSEN_DOMEIN[CODE_APPS.SESSIE_VOOR + id] = 'machine'; });   // wv3227: OVIS Code = machinekamerwerk

function lessenDomein(chatId, label) {
  if (/^machinekamer:/i.test(String(label || ''))) return 'machine';
  const c = String(chatId || '').trim();
  return LESSEN_DOMEIN[c] || null;
}

function lessenSb() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE || '';
  return (url && key) ? { url: url, key: key } : null;
}

// Levensteken, nooit blokkerend: als dit faalt verandert er niets aan de beurt.
function lessenLog(aantal, fout) {
  const sb = lessenSb();
  if (!sb) return;
  try {
    fetch(sb.url + '/rest/v1/rpc/mk_luik_log', {
      method: 'POST',
      headers: { apikey: sb.key, Authorization: 'Bearer ' + sb.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_actie: 'lessen', p_aantal: aantal, p_fout: fout || null }),
      signal: AbortSignal.timeout(LESSEN_TIMEOUT)
    }).catch(function () {});
  } catch (e) { /* nooit werpen vanuit het logpad */ }
}

async function lessenVector(tekst) {
  const tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!tok) return null;
  const r = await fetch(LESSEN_CF_BASIS + '/client/v4/accounts/' + LESSEN_CF_ACCOUNT +
                        '/ai/run/' + LESSEN_EMBED_MODEL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: [String(tekst).slice(0, 4000)] }),
    signal: AbortSignal.timeout(LESSEN_TIMEOUT)
  });
  if (!r.ok) return null;
  const j = await r.json();
  const v = j && j.result && j.result.data && j.result.data[0];
  return (Array.isArray(v) && v.length === 1024) ? v : null;
}

// Geeft het lessenblok inclusief afsluitende witregels, of '' als er niets is.
async function lessenBlok(prompt, chatId, label) {
  if (!LESSEN_AAN) return '';
  const domein = lessenDomein(chatId, label);
  if (domein === 'geen') return '';   // wv363: gedeelde sessie zonder lessen; geen lessenLog, er is niets gevraagd
  const sb = lessenSb();
  if (!sb) { lessenLog(0, 'supabase-omgeving ontbreekt'); return ''; }
  let vec = null;
  try { vec = await lessenVector(prompt); } catch (e) { vec = null; }
  try {
    const r = await fetch(sb.url + '/rest/v1/rpc/mk_lessen_prompt', {
      method: 'POST',
      headers: { apikey: sb.key, Authorization: 'Bearer ' + sb.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_context: String(prompt).slice(0, 4000),
        p_embedding: vec ? JSON.stringify(vec) : null,
        p_domein: domein,
        p_max: LESSEN_MAX
      }),
      signal: AbortSignal.timeout(LESSEN_TIMEOUT)
    });
    if (!r.ok) { lessenLog(0, 'rpc http ' + r.status); return ''; }
    const j = await r.json();
    const tekst = (j && j.tekst) ? String(j.tekst) : '';
    const n = ((j && j.aantal_grond) || 0) + ((j && j.aantal_taak) || 0);
    lessenLog(n, vec ? null : 'zonder vector geleverd (woordmatching)');
    return tekst ? (tekst + '\n\n') : '';
  } catch (e) {
    logError('lessen', e);
    lessenLog(0, (e && e.name) ? String(e.name) : 'onbekend');
    return '';
  }
}

// wv4180 (besluitenpagina nr 444 = 3C144, David Ja 25-11-2026 22:22): waar zit het wachten op Socev? Per app-beurt de tijd per fase, in ms
// vanaf "bericht binnen" (j.created), alleen tijden en aantallen, nooit inhoud; gaat als veld fasen mee in de regel van het app-log (30 d,
// niet naar de app). rij = uit de wachtrij, voor = prompt klaar (lessen, overdracht), gestart = proces draait, init = CLI opgestart (MCP,
// sessie), model = eerste modelantwoord, denk/werk/tekst = eerste denk-, gereedschap- en tekstblok, antwoord = begin laatste tekstblok,
// result = antwoord compleet, eind = proces klaar. null = kwam niet voor. Tabel: mk-scripts/wv4180/fasen-tabel.py.
function beurtFasenVan(j, tVerwerk, r, hervat, loper) {
  const b = j.created, f = r.fasen || {}, v = r.verbruik || {};
  const rel = function (x) { return typeof x === 'number' && x >= b ? x - b : null; };
  const o = { v: 1, rij: rel(tVerwerk), voor: rel(j.started), gestart: rel(f.spawn), init: rel(f.init), model: rel(f.model), denk: rel(f.denk),
    werk: rel(f.werk), tekst: rel(f.tekst), antwoord: rel(f.antwoord), result: rel(f.result), eind: rel(f.eind),
    cli_ms: v.ms || null, api_ms: v.api_ms || null, stappen: f.stappen || 0, tools: f.tools || 0, sub: f.sub ? true : undefined,
    hervat: hervat, loper: loper, ctx_lees: v.cache_lees || 0, ctx_schrijf: v.cache_schrijf || 0, in: v.in || 0, uit: v.uit || 0,
    vernieuwd: r.sessie_vernieuwd ? true : undefined, herlezen: f.herlezen ? true : undefined };
  return o;
}
async function processJob(jobId, prompt, explicitSession, files, chatId, ws, keuze, gereedschap) {
  const base = path.join(IO, jobId);
  const indir = path.join(base, 'in');
  const outdir = path.join(base, 'out');
  const space = WORKSPACES[ws];
  const key = sessionKey(ws, chatId);
  const j = jobs[jobId];
  const tVerwerk = Date.now();   // wv4180: uit de wachtrij
  let bot = null;   // wv5147: stand van de gedeelde bot (cijfermeester-bot.js)
  // Verharding: de 24-uursopruiming kan een job wissen die nog in de
  // enqueue-wachtrij staat (lange wachtrij, of een pod die een etmaal
  // achterloopt). Zonder deze guard werd hieronder j.status gezet op undefined:
  // een TypeError, waarna de catch ZELF weer j.status aanraakte en dus opnieuw
  // wierp - een afgewezen promise de keten in.
  if (!j) {
    logError('job-verdwenen', { name: 'JobWeg', code: 'processJob' });
    return;
  }
  try {
    if (!fs.existsSync(space.dir)) {
      j.status = 'done'; j.done_at = Date.now();
      j.result = { ok: false, error: 'workspace-missing', output: 'De werkmap voor workspace "' + ws + '" (' + space.dir + ') bestaat niet in de pod.', files: [] };
      jobEindLog(jobId, j, ws);
      return;
    }
    fs.mkdirSync(indir, { recursive: true });
    fs.mkdirSync(outdir, { recursive: true });
    // Dubbele namen uniek (image.jpg, image (2).jpg) en een schrijffout niet meer stil inslikken: Socev krijgt hem in de
    // prompt te zien (wv99; bouwplan Socev-app § 4.7, review #19). Telegram en het bestandenportaal komen hier langs.
    const invoerMis = [];
    if (Array.isArray(files)) {
      const gehad = new Set();
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f && f.name && f.content_base64) {
          const naam = S.appUniekeNaam(path.basename(String(f.name)) || 'bestand', gehad);
          try { fs.writeFileSync(path.join(indir, naam), Buffer.from(f.content_base64, 'base64')); }
          catch (e) { logError('job-invoer', e); invoerMis.push(naam); }
        }
      }
    }
    // wv5147: de gedeelde bot draait altijd in zijn eigen stand, hoe de beurt ook gevraagd is: alleen claude, geen meegegeven sessie, werkmap buiten de
    // vault. Ontbreekt het deel of lukt het klaarzetten niet, dan geen beurt (dicht), nooit terug naar een gewone smalle beurt.
    const isBot = String(chatId || '').trim().toLowerCase() === 'cijfermeester';
    const lezen = gereedschap === 'lezen' && !isBot;
    if (isBot) {
      try { bot = S.cijfermeesterBot.klaar(jobId, base, outdir); }
      catch (e) {
        logError('cijfermeester-bot', e);
        j.status = 'done'; j.done_at = Date.now();
        j.result = { ok: false, error: 'bot-dicht', output: 'De Cijfer-Meester is even niet beschikbaar. Probeer het later nog eens.', files: [] };
        jobEindLog(jobId, j, ws);
        return;
      }
      keuze = { runtime: 'claude', model: keuze.runtime === 'claude' ? keuze.model : '', fallback: '' };
      explicitSession = '';
    }
    // wv904: een managerronde (weekronde via /run of op afroep) alleen na een groene voorpoort; anders geen ronde (dicht).
    // wv998: de ronde draait dan in de werkmap die de poort net maakte en toetste (cwd), niet in de vault.
    let managerCwd = '';
    if (!lezen && MANAGER_POORT_SESSIES.has(String(chatId || ''))) {
      const poort = await managersPoortToets(chatId);
      if (!poort.ok) {
        managersPoortBox(String(chatId), poort);
        // wv3659: weekinhaal telt deze n8n-run dan niet als gelopen en haalt de weekronde in zodra het zegel weer klopt (binnen 36 u)
        try { if (S.weekinhaal) S.weekinhaal.poortWeigering(String(chatId)); } catch (e) {}
        j.status = 'done'; j.done_at = Date.now();
        j.result = { ok: false, error: 'manager-poort', output: 'Managerronde ' + chatId + ' niet gestart: de voorpoort (wv904) zag ' + (poort.fouten || []).length +
          ' afwijking(en), eerste: ' + String((poort.fouten || [])[0] || '?').slice(0, 200) + '. Zie de box-rij in de machinekamer.', files: [] };
        // wv4128 (3C29): dezelfde weigering in gewone taal; n8n (Toets antwoord) stuurt deze zin in plaats van een codemelding
        try { const mm = S.MANAGERS_MOD && S.MANAGERS_MOD.MANAGERS.find(function (x) { return x.sessie === String(chatId); }); if (mm) j.result.melding = S.MANAGERS_MOD.gemistZin(mm, Date.now(), 'poort', Date.now()); } catch (e) {}
        jobEindLog(jobId, j, ws);
        return;
      }
      managerCwd = poort.werkmap.pad;
      // wv2671: Design/UI Manager en MrLean zonder taalmodel (zie MANAGER_POD_RONDE)
      if (Object.hasOwn(S.MANAGER_POD_RONDE, String(chatId))) {
        j.status = 'running'; j.started = Date.now(); j.runtime = 'pod-ronde'; j.omgeving = 'pod-ronde';
        const r = await S.podRondeDraai(S.MANAGER_POD_RONDE[String(chatId)], prompt);
        j.status = 'done'; j.done_at = Date.now(); j.result = r;
        jobEindLog(jobId, j, ws);
        return;
      }
    }
    // Gereedschap 'lezen': geen sessiegeheugen en geen lessenblok (machinale klus); cwd = de eigen jobmap.
    const sesKey = j.sessie_eigen ? sessionKey(ws, j.sessie_eigen) : key;   // wv4101: heartbeat in eigen sessie (wachtrij blijft key)
    const sKey = lezen ? '' : sessieSleutel(sesKey, keuze.runtime);
    const sessieGelezen = Date.now();   // wv895 (Fable diffreview #4): een /reset ná dit moment wint, ook als hij vóór j.started valt
    let sessionId = lezen ? '' : (explicitSession || (sKey ? S.chatSessions[sKey] : '') || '');
    // wv998 (Fable #3): een sessie van vóór de werkmap (of zonder transcript) hervat niet maar begint vers; --resume faalde anders
    if (managerCwd && sessionId && (keuze.runtime || 'claude') === 'claude' && !fs.existsSync(path.join(projectDirFor(managerCwd), sessionId + '.jsonl'))) {
      schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'sessie-zonder-transcript', sessie: String(chatId).slice(0, 40) }));
      sessionId = '';
    }
    const lesblok = lezen || bot ? '' : await lessenBlok(prompt, chatId, '');
    // 'lezen' werkt in de jobmap, niet in de workspace: altijd de kale map-hint.
    const misRegel = invoerMis.length ? '\n\n[Systeem: ' + invoerMis.length + ' meegestuurd(e) bestand(en) kon(den) niet in de invoermap worden gezet: ' + invoerMis.join(', ') + '. Zeg dat tegen David.]' : '';
    let overdracht = '';   // wv4101 (sessie-proef.js): context ná de opdracht (tokenboekhouding herkent op de aanhef), nooit een beurt tegenhouden
    if (!lezen && !bot && !explicitSession) { try { overdracht = await sessieProefOverdracht(jobId, j, String(chatId || ''), ws, sessionId); } catch (e) { logError('sessie-proef', e); } }
    // wv5142: wat David meestuurde verhuist naar de bewaarmap (30 dagen) en dat pad is de invoermap van deze beurt; mislukt dat, dan io/<job>/in
    const invoer = !lezen && !bot && S.APP_KANAAL_VAN_CHAT[chatId] ? S.appInvoerBewaar(jobId, indir) : null;
    const fullPrompt = lesblok + prompt + (overdracht ? '\n\n' + overdracht.trim() : '') + misRegel + (bot ? '' : '\n\n' + (lezen ? WORKSPACES.vault : space).hint((invoer && invoer.map) || indir, outdir) + S.appInvoerRegel(invoer));
    j.status = 'running'; j.started = Date.now(); j.progress = {}; j.runtime = keuze.runtime;
    const runOpts = { progress: j.progress, lastFile: path.join(base, 'codex-last.md') };
    if (j.max_ms > 0) runOpts.maxMs = j.max_ms;   // wv3157: Dubbelcheck OVIS NZa hooguit 20 min
    if (lezen) runOpts.gereedschap = 'lezen';
    // wv5265: de denkstand van dit soort beurt; een doorlopend gesprek houdt zijn stand zolang de cache warm is
    if (keuze.runtime === 'claude') {
      j.effort_soort = /fable/i.test(keuze.model || '') ? 'fable' : lezen || bot ? 'automatisch' : managerCwd ? 'manager' : j.sessie_eigen ? 'nachtronde' : S.runIsMk(chatId, ws, j) ? 'machinekamer' : chatId === 'ovis-nza' ? 'juridisch' : j.app ? 'gesprek' : 'automatisch';
      j.effort = runOpts.effort = denkstand.voorSessie(sessionId, j.effort_soort);
    }
    if (bot) { runOpts.gereedschap = 'cijfers'; runOpts.luik = bot.luik; }
    // wv275: een [AUTO]-beurt van de telefoon draagt zijn id in de omgeving; POST /agent leest hem daar terug (telMerkAgent).
    if (j.app && j.app.soort === 'tel') runOpts.env = { SOCEV_TEL_BEURT: jobId };
    // wv698: de sessienaam in de omgeving, zodat de argv-detector een lek aan een sessie kan koppelen (geen sleutel)
    // wv1018: en de eigen job-id, zodat werkvoorraad.py een kaart aan deze beurt kan hangen (herkomst.beurt; de vraag in het antwoord
    // van deze beurt heeft dezelfde job_id in het app-log)
    runOpts.env = Object.assign({}, runOpts.env || {}, { SOCEV_SESSIE: String(chatId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'onbekend', SOCEV_BEURT: jobId });
    // wv424: buiten de machinekamer geen beheersleutels (zie MK_SESSIES).
    if (bot) { /* wv5147: geen smalle sleutels; de omgeving is die van 'lezen' (basisOmgeving) */ }
    else if (!lezen && !S.runIsMk(chatId, ws, j)) S.socevSmalOpts(runOpts, chatId);
    else if (!lezen && Object.hasOwn(S.MK_ENV_WEG, String(chatId || ''))) runOpts.envWeg = S.MK_ENV_WEG[String(chatId)];   // wv640
    // wv1030: beurtpas voor de sessies van SESSIE_ROUTES (vóór loperJobmap: de ACL voor socev gaat er dan mee overheen).
    if (!lezen && !S.runIsMk(chatId, ws, j) && Object.hasOwn(S.SESSIE_ROUTES, String(chatId || '')) && SECRET) {
      fs.writeFileSync(path.join(base, S.BEURTPAS_BESTAND), S.beurtpasVoor(jobId, String(chatId)), { mode: 0o600 });
    }
    // wv1001: mk = eigen instructie en geheugen, geen vaulttekst; smal = Socevs eigen CLAUDE.md en geheugen, geen geneste. Managers hebben
    // hun werkmap (wv998), lezen de jobmap; een andere workspace zou zijn eigen CLAUDE.md houden (sinds wv2885 is er alleen vault).
    if (!lezen && !bot && !managerCwd && ws === DEFAULT_WS) runOpts.tekst = S.runIsMk(chatId, ws, j) ? 'mk' : 'smal';
    j.omgeving = lezen ? 'lezen' : (S.runIsMk(chatId, ws, j) ? 'mk' : 'smal');
    // wv715: smal en in de stand → als socev via de loper; de jobmap gaat dan open voor socev (faalt dat: de beurt faalt, dicht)
    if (j.omgeving === 'smal' && loperVoorRun(chatId)) {
      runOpts.loper = true; j.gebruiker = 'socev';
      runOpts.env = Object.assign({}, runOpts.env || {}, { SOCEV_LOPER_JOB: jobId });
      loperJobmap(base);
      if (invoer && invoer.map) loperInvoermap(invoer.map);   // wv5142
    }
    // wv5171: in een gesprek met David hangt '~gesprek' achter het luikgeheim van deze beurt. Zo weet het lees-luik zonder dat een skill iets meegeeft dat
    // deze vraag uit het deel van Googles dagbudget mag dat voor gesprekken met David vrij is. Alleen als de beurt dat geheim toch al krijgt.
    if (j.app && !j.app.zelf && !bot) {
      const luikGeheim = basisOmgeving(runOpts).N8N_WEBHOOK_AGENDA_API;
      if (luikGeheim) runOpts.env = Object.assign({}, runOpts.env || {}, { N8N_WEBHOOK_AGENDA_API: luikGeheim + '~gesprek' });
    }
    if (j.app) runOpts.opSpawn = function (i) { S.appLopendSpawn(jobId, i); };
    if (j.app) runOpts.stappen = true;   // wv3693: stappen in de wachtbel   // wv716: pid en transcript in beurt-lopend.json
    if (j.app) runOpts.stroom = true;    // wv3824: de tekst van het antwoord stroomt in de wachtbel (stream-json; niet bij gereedschap lezen)
    const r = await runMetFallback(keuze, fullPrompt, sessionId, outdir, lezen ? base : (bot ? bot.cwd : managerCwd || space.dir), runOpts);
    if (j.app && r.fasen) { try { j.fasen = beurtFasenVan(j, tVerwerk, r, !!sessionId, !!runOpts.loper); } catch (e) { logError('beurt-fasen', e); } }   // wv4180
    delete r.fasen;
    const herkomstBeurt = r.herkomst || null;   // wv4703: niet in het resultaat bewaren
    delete r.herkomst;
    if (lezen) r.gereedschap = 'lezen';
    r.files = collectFiles(outdir);
    // wv5228: een groot bestand (> MAX_FILE) reist niet mee, maar wordt wel bewaard: zijn naam erbij geeft de knop onder het antwoord. Wat niet
    // bewaard wordt staat als regel onder het antwoord, in dezelfde beurt; alleen een eigen app-beurt (nooit de heartbeat met zijn NIETS).
    if (!lezen && j.app && S.APP_KANAAL_VAN_CHAT[chatId]) {
      const noot = S.appBewaarNoot(outdir, false);
      noot.groot.forEach(function (g) { r.files.push({ name: g.naam, size: g.grootte, groot: true }); });
      if (typeof S.appBestandLinks === 'function') r.output = S.appBestandLinks(r.output, jobId, outdir).tekst;   // wv5358
      if (noot.tekst && r.ok !== false && typeof r.output === 'string' && r.output.trim()) r.output = r.output.replace(/\s+$/, '') + '\n\n' + noot.tekst;
    }
    if (lezen) {
      let tot = 0;
      const voor = r.files.length;
      r.files = r.files.filter(function (f) { tot += f.size || 0; return tot <= GEREEDSCHAP_LEZEN_MAX_UIT; });
      if (r.files.length < voor) r.bestanden_weggelaten = voor - r.files.length;
    }
    if (!lezen && typeof S.appOpenNaRun === 'function') S.appOpenNaRun(jobId, j, r);   // wv1712 (OVIS M6-pod): [OPEN …] uit de uitvoer, veld alleen bij een eigen app-beurt
    // wv4703 (systeemreview A3b): een regel "#mk-werklijst <zin>" in Socevs antwoord → de pod zet hem door (of stelt de oude vraag), vóór David het ziet
    if (!lezen && j.app && j.app.kanaal === 'hoofd' && typeof S.doorgeefDirectNaRun === 'function') {
      try { await S.doorgeefDirectNaRun(jobId, j, r, herkomstBeurt); } catch (e) { logError('doorgeef-direct', e); }
    }
    r.workspace = ws;
    if (keuze.model && !r.fallback_van) r.model = keuze.model;
    if (j.noodknop && !r.ok) { r.error = 'gestopt-noodknop'; r.output = S.mkNoodTekst(j); }   // wv3083: zeggen wie stopte (anders "inactiviteit")
    if (sKey && r.session_id && !((sessieResetOp[sesKey] || 0) > sessieGelezen)) { S.chatSessions[sKey] = r.session_id; saveSessions(); if (runOpts.effort) denkstand.onthoud(r.session_id, runOpts.effort); }   // wv895: een reset tijdens de beurt wint
    j.status = 'done'; j.done_at = Date.now(); j.result = spillIfLarge(jobId, r);
    jobEindLog(jobId, j, ws);
  } catch (e) {
    logError('processJob', e);
    j.status = 'done'; j.done_at = Date.now();
    j.result = { ok: false, error: String(e), output: '', files: [] };
    jobEindLog(jobId, j, ws);
  } finally {
    if (bot) bot.af();
    // Socev-app (wv98): wat Socev in out/ zette, 30 dagen voor de tab Bestanden; alleen hoofdkanaal en machinekamer, nooit 'lezen'.
    // wv3061: label = het begin van Davids eigen bericht (alleen een getypt app-bericht of de telefoon), alleen in meta.json
    if (gereedschap !== 'lezen' && S.APP_KANAAL_VAN_CHAT[chatId]) S.appBewaar(jobId, outdir, { soort: 'beurt', kanaal: S.APP_KANAAL_VAN_CHAT[chatId], app: !!(j && j.app),
      label: j && j.app && (j.app.soort === 'bericht' || j.app.soort === 'tel') ? S.appBeurtLabel(j.app.tekst) : null });
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
    // Transcript van een 'lezen'-beurt bevat inhoud van derden en hoort bij geen enkel gesprek: weg.
    if (gereedschap === 'lezen') {
      try { fs.rmSync(projectDirFor(base), { recursive: true, force: true }); } catch (e) {}
      delete transcriptMeterBewezen[projectDirFor(base)];
    }
  }
}
  return { LESSEN_CF_ACCOUNT, LESSEN_DOMEIN, LESSEN_EMBED_MODEL, lessenBlok, lessenSb, lessenVector, processJob };
};
