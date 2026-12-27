'use strict';
// server-delen/verbruik-modellen.js — uit server.js geknipt (regels 17880–18082 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { denkstand, APP_DATA, APP_KANALEN, RUNTIMES, RUNTIMES_LIJST, account2Bezwaar, accountStand, appAgentsReg, appSbRpc, appStaat, appStuur, appTelegram, appTeller, appVersOk, appWeiger, appWerkvoorraad, breinInfo, fs, leesRuntime, logError, loperVoorRun, maxAgents, path, rolPrimair, runtimeZet } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): tokenteller
// ── Verbruik & modellen (wv138; David 8-10: "Usagetracker van Claude, modellenpicker en modelproviderpicker (dus waar ik kan
// zien waar we momenteel op zitten, en voorkeuren voor modellen geven)"). Bouwplan § 4.14.
// Lezen (GET /app/verbruik, GET /app/modellen; stil): de tankmeting (RPC mk_app_verbruik: laatste meting + reeks 7 d), de
// ruimte en de tikker van de werkvoorraad (mk_broedstoof, zoals de Broedstoof) en de brein-schakelaar (breinInfo).
// Schrijven (POST /app/modellen): alleen een keuze uit APP_MODEL_KEUZES (geen vrije invoer), met een verse vingerafdruk van
// dít apparaat, nooit vanaf een apparaat met een vaste plek (APP_BEHEER_ROUTES), alleen op de primaire kant; daarna
// hetzelfde pad als POST /runtime (runtimeZet), een regel in modellen.jsonl en een melding in de debug-bot.
// Een wissel raakt elke beurt zonder eigen runtime/model: ~40 actieve n8n-workflows, de achtergrondagents en de app (§ 4.14).
const APP_RUNTIME_NAAM = { claude: 'Claude (Anthropic)', codex: 'Codex (OpenAI)', gemini: 'Gemini (Google)' };
// Elk model hieronder gaf op 8-10-2026 op deze pod een geslaagde proefbeurt (wv138: /run met model, antwoord "OK").
const APP_MODEL_KEUZES = {
  claude: [
    // 21-12-2026 (David app 21:37 "Opus 5.6 is uit! Zorg dat wij het kunnen gebruiken"): proefbeurt claude-opus-5-6 via /run (account 1)
    // en /agent (account 2), claude-sonnet-5-6 via /agent, elk "OK <id>"; standaardbrein sindsdien Opus 5.6 (runtime.json).
    { id: 'claude-opus-5-6', naam: 'Opus 5.6', noot: 'het dagelijkse brein' },
    { id: 'claude-fable-5-2', naam: 'Fable 5.2', noot: 'zwaarst; voor moeilijk werk' },   // wv4837: proefbeurt via /agent 15-12
    { id: 'claude-sonnet-5-6', naam: 'Sonnet 5.6', noot: 'sneller en lichter' },
    { id: 'claude-opus-5-5', naam: 'Opus 5.5', noot: 'vorige versie' },
    { id: 'claude-sonnet-5-5', naam: 'Sonnet 5.5', noot: 'vorige versie' },
    { id: 'claude-haiku-5-5', naam: 'Haiku 5.5', noot: 'snelst; alleen licht werk' },        // wv4837: proefbeurt via /agent 15-12
    { id: 'claude-fable-5-1', naam: 'Fable 5.1', noot: 'vorige versie' },                    // antwoordde 15-12 nog; blijft kiesbaar
    { id: 'claude-haiku-4-5-20251001', naam: 'Haiku 4.5', noot: 'vorige versie' },
  ],
  codex: [
    // wv4839 (16-12): met codex-cli 0.177.4 gaven gpt-6.3-astra, gpt-6.2-sol, gpt-6.1-terra en gpt-6-luna elk een geslaagde
    // proefbeurt via POST /run (wv138-route); gpt-6-astra en gpt-5.6-sol antwoordden ook nog en blijven als vorige versie.
    // gpt-5.6-terra en gpt-5.6-luna zijn eruit (opgevolgd door 6.1 Terra en 6 Luna).
    { id: 'gpt-6.2-sol', naam: 'GPT-6.2 Sol', noot: 'dagelijks op de Codex-stand' },
    { id: 'gpt-6.3-astra', naam: 'GPT-6.3 Astra', noot: 'zwaarst; plannen en reviews' },
    { id: 'gpt-6.1-terra', naam: 'GPT-6.1 Terra', noot: 'sneller, scherp geprijsd' },   // wv2078: codex exec -m gpt-6.1-terra antwoordde 31-10
    { id: 'gpt-6-luna', naam: 'GPT-6 Luna', noot: 'snelst' },
    { id: 'gpt-6-astra', naam: 'GPT-6 Astra', noot: 'vorige versie' },
    { id: 'gpt-5.6-sol', naam: 'GPT-5.6 Sol', noot: 'vorige versie' },
  ],
  gemini: [
    // wv4837 (15-12): agy 1.5.30 kent alleen nog Gemini 4 (neon/carbon/hydrogen); gemini-3.8-flash-high en gemini-3.1-pro-high
    // gaven finished_reason "error". Indeling volgens Google (Vertex-modellijst): Carbon = frontiermodel voor diep werk (Pro-achtig),
    // Hydrogen = snelheid en zuinigheid (Flash-achtig), Neon daartussen. agy zonder --model kiest gemini-4-neon-high (transcript).
    { id: '', naam: 'Gemini 4 Neon (standaard)', noot: 'wat de Gemini-CLI zelf kiest' },
    { id: 'gemini-4-carbon-high', naam: 'Gemini 4 Carbon, diep', noot: 'zwaarst; voor moeilijk werk' },
    { id: 'gemini-4-hydrogen-high', naam: 'Gemini 4 Hydrogen', noot: 'snel en zuinig' },
  ],
};
// Wat een wissel naar dit brein betekent (Fable-review wv138 M2); de app toont het op de kaart en in de bevestiging.
const APP_RUNTIME_LET_OP = {
  codex: 'Codex leest CLAUDE.md en de MCP-koppelingen, maar kent de Socev-skills niet: nachtelijke routines (nachtconsolidatie, wachters, verwerking) en skills als agenda-schrijven draaien dan zonder hun werkbeschrijving. Het tempo van de werkvoorraad blijft aan de Claude-meting hangen; het Codex-verbruik meet Socev niet.',
  gemini: 'Gemini laadt de Socev-skills, maar draaide hier tot nu toe alleen proefbeurten; het tempo van de werkvoorraad blijft aan de Claude-meting hangen en het Gemini-verbruik meet Socev niet.',
};
// wv886: draait het hoofdkanaal afgeschermd (via de loper, uid socev), dan kan Codex daar niet (codex-smal-uit, voorwaarde d):
// een wissel naar Codex laat dan elke hoofdkanaalbeurt falen. Waarschuwen, niet weigeren (de machinekamer kan Codex wel).
const APP_CODEX_LOPER = 'Let op: Socev draait nu afgeschermd en daar werkt Codex niet. Met Codex als standaard of terugval falen de beurten in het hoofdkanaal, de app en de nachtroutines; alleen de machinekamer werkt dan.';
function appRuntimeLetOp(rt) {
  const vast = APP_RUNTIME_LET_OP[rt] || null;
  let afgeschermd = false;
  try { afgeschermd = rt === 'codex' && typeof loperVoorRun === 'function' && loperVoorRun(APP_KANALEN.hoofd); } catch (e) {}
  return afgeschermd ? APP_CODEX_LOPER + (vast ? ' ' + vast : '') : vast;
}
const APP_MODELLEN_LOG = path.join(APP_DATA, 'modellen.jsonl');
const APP_MODELLEN_PER_UUR = 10;
function appRuntimeUit(info) {
  return {
    claude: process.env.CLAUDE_CODE_OAUTH_TOKEN ? null : 'geen Claude-login op de pod',
    codex: info.codex_ingelogd ? null : 'Codex is niet ingelogd op de pod',
    gemini: info.gemini_ingelogd ? null : 'Gemini is niet ingelogd op de pod',
  };
}
function appModellenLogLees() {
  try {
    return fs.readFileSync(APP_MODELLEN_LOG, 'utf8').split('\n').filter(Boolean).slice(-5).map(function (r) {
      try { const j = JSON.parse(r); return { t: String(j.t || ''), apparaat: String(j.apparaat || '').slice(0, 60), wat: String(j.wat || '').slice(0, 160) }; } catch (e) { return null; }
    }).filter(Boolean).reverse();
  } catch (e) { return []; }
}
function appModellenStand() {
  const info = breinInfo();
  const uit = appRuntimeUit(info);
  const runtimes = RUNTIMES_LIJST.map(function (rt) {
    const huidig = typeof info.models[rt] === 'string' ? info.models[rt] : '';
    const keuzes = APP_MODEL_KEUZES[rt] || [];
    return { id: rt, naam: APP_RUNTIME_NAAM[rt] || rt, uit: uit[rt], let_op: appRuntimeLetOp(rt), modellen: keuzes, model: huidig,
      model_buiten_lijst: !keuzes.some(function (k) { return k.id === huidig; }) };
  });
  return { ok: true, standaard: info.default, terugval: info.fallback || '', runtimes: runtimes,
    modelfout: info.laatste_modelfout ? { t: info.laatste_modelfout.tijd, model: info.laatste_modelfout.model } : null,
    ongeldig: (info.models_ongeldig || []).length, gemini_waarschuwing: info.gemini && info.gemini.fout ? 'Gemini start, maar niet al zijn koppelingen laden' : null,
    log: appModellenLogLees(), primair: rolPrimair() };
}
function appModellen(req, res) {
  res._app.stil = true;
  appStuur(res, 200, appModellenStand());
}
function appModellenZet(req, res, reg, a, s, d) {
  if (!rolPrimair()) return appWeiger(res, 409, 'deze kant van Socev is nu passief; wisselen kan alleen op de actieve kant', 'niet primair');
  const wat = String(d.wat || ''), rt = String(d.runtime == null ? '' : d.runtime);
  const info = breinInfo(), uit = appRuntimeUit(info);
  const naam = function (r) { return APP_RUNTIME_NAAM[r] || r; };
  let zet = null, tekst = '';
  if (wat === 'standaard') {
    if (!RUNTIMES[rt]) return appWeiger(res, 400, 'onbekende runtime', 'runtime');
    if (uit[rt]) return appWeiger(res, 409, naam(rt) + ' kan nu niet: ' + uit[rt], 'runtime uit');
    if (rt === info.default) return appStuur(res, 200, Object.assign(appModellenStand(), { al: true }));
    zet = { default: rt };
    tekst = 'standaard ' + info.default + ' -> ' + rt;
  } else if (wat === 'terugval') {
    return appWeiger(res, 410, 'de terugval op een ander brein bestaat niet meer', 'terugval weg');   // wv3931
  } else if (wat === 'model') {
    if (!RUNTIMES[rt]) return appWeiger(res, 400, 'onbekende runtime', 'runtime');
    const m = String(d.model == null ? '' : d.model);
    const k = (APP_MODEL_KEUZES[rt] || []).find(function (x) { return x.id === m; });
    if (!k) return appWeiger(res, 400, 'dit model staat niet in de lijst', 'model buiten lijst');
    if (uit[rt]) return appWeiger(res, 409, naam(rt) + ' kan nu niet: ' + uit[rt], 'runtime uit');
    const huidig = typeof info.models[rt] === 'string' ? info.models[rt] : '';
    if (m === huidig) return appStuur(res, 200, Object.assign(appModellenStand(), { al: true }));
    zet = { models: {} }; zet.models[rt] = m;
    tekst = 'model ' + rt + ' ' + (huidig || 'standaard') + ' -> ' + (m || 'standaard');
  } else return appWeiger(res, 400, 'ongeldige keuze', 'wat');
  // pas na de witte lijst (Fable-review wv138 K2: geen vingerafdruk verspillen aan een keuze die toch niet mag)
  if (!appVersOk(a, s)) { res._app.reden = 'modellen, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig de wissel met je vingerafdruk', vers_nodig: true }); }
  // de grens telt alleen echte wissels (een geweigerde of al-zo-keuze niet)
  appStaat.tellers.modellen = appStaat.tellers.modellen || [];
  if (!appTeller('modellen', APP_MODELLEN_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak gewisseld dit uur', 'grens modellen');
  s.vers_tot = 0;   // één vingerafdruk = één wissel (alles hierboven is synchroon, dus geen tweede tabblad ertussen)
  const z = runtimeZet(zet, 'app ' + a.id);
  if (z.fout) return appWeiger(res, 400, 'de pod weigerde de keuze: ' + String(z.fout.melding || z.fout.error).slice(0, 160), 'runtimeZet ' + z.fout.error);
  if (z.schrijffout) return appWeiger(res, 500, 'opslag', 'runtime.json niet schrijfbaar');
  res._app.reden = 'runtime: ' + tekst.slice(0, 100);
  try { fs.appendFileSync(APP_MODELLEN_LOG, JSON.stringify({ t: new Date().toISOString(), apparaat: a.naam, apparaat_id: a.id, wat: tekst }) + '\n', { mode: 0o600 }); }
  catch (e) { logError('app-modellen-log', e); }
  const na = leesRuntime();
  appTelegram('Socev-app: runtime gewijzigd vanuit de app ("' + a.naam + '"): ' + tekst + '. Nu: standaard ' + na.default +
    (na.fallback ? ', terugval ' + na.fallback : ', geen terugval') + ', modellen ' +
    RUNTIMES_LIJST.map(function (r) { return r + '=' + (na.models[r] || 'standaard'); }).join(' ') +
    '. Geldt vanaf de volgende beurt voor alles zonder eigen runtime/model (n8n-workflows, agents, app). Terugzetten: in de app of POST /runtime.');
  appStuur(res, 200, appModellenStand());
}
const APP_VERBRUIK_CACHE_MS = 60 * 1000;
// wv4168 (besluitenpagina nr 116 = 2C16, nr 166 = 2C66; David Ja 25-11-2026 22:28): vooruit en terug (prognose eindstand, vorige week,
// staafjes per week, agentklussen), sprongen in de meter, agents die nu draaien, Davids reserve en welk model de afgelopen 30 dagen
// draaide. Rekenwerk in verbruik-vooruit.js; ontbreekt die module of faalt iets, dan valt alleen dat veld weg (null), de rest blijft.
const VERBRUIK_VOORUIT = (function () { try { return require(path.join(__dirname, 'verbruik-vooruit.js')); } catch (e) { return null; } })();
const appNlDatum = function (t) { try { return new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); } catch (e) { return null; } };
function appVerbruikVooruit(d, tank, weken, stand) {
  const VV4168 = VERBRUIK_VOORUIT;
  const uit = { vooruit: null, sprongen: null, sprongen2: null, agents: null, reserve: null, modellen30: null };
  if (!VV4168) return uit;
  const tt = typeof S.tokenteller !== 'undefined' && S.tokenteller && typeof S.tokenteller.verdeling === 'function' ? S.tokenteller : null;
  try {
    if (d.laatste) {
      const p = VV4168.prognose({ laatste: d.laatste, reeks: d.reeks, nu: d.nu });
      if (p) {
        const w = VV4168.weken(weken && weken.weken, d.nu);
        p.vorige = w.vorige; p.weken = w.weken;
        // agentklussen alleen als de agents op abonnement 1 draaien (anders telt hun verbruik niet in deze meter)
        const op1 = !d.account2 || d.account2.agents_op === 1;
        const reset = Date.parse(d.laatste.zeven_dagen_reset);
        const deel = op1 && tt && isFinite(reset) ? tt.agentDeel(appNlDatum(reset - 7 * 86400000 + 12 * 3600000)) : null;
        p.klussen = op1 && !p.te_vroeg ? VV4168.klussen({ vervalt: p.vervalt, nu: p.nu, agent_deel: deel, starts: weken ? weken.starts_sinds_reset : null }) : null;
        uit.vooruit = p;
      }
      uit.sprongen = VV4168.sprongen(d.reeks, d.laatste.zeven_dagen_reset, d.nu);
    }
    if (d.account2 && d.reeks2 && d.reeks2.length) uit.sprongen2 = VV4168.sprongen(d.reeks2, d.account2.zeven_dagen_reset, d.nu);
  } catch (e) { logError('app-verbruik-vooruit', e); }
  try { uit.agents = VV4168.agentsNu(appAgentsReg(), typeof maxAgents === 'function' ? maxAgents() : null, stand && Array.isArray(stand.items) ? stand.items.filter(function (w) { return w.status === 'open'; }).length : null); }
  catch (e) { logError('app-verbruik-agents', e); }
  const r = stand && stand.stand ? Number(stand.stand.reserve_david) : NaN;
  uit.reserve = isFinite(r) && r > 0 && r < 0.5 ? Math.round(r * 10000) / 10000 : null;
  try {
    const v = tt ? tt.verdeling() : null;
    if (v && v.modellen.length) uit.modellen30 = { van: v.van, tot: v.tot, gemeten_op: v.gegenereerd_op, modellen: v.modellen.map(function (m) { return { model: m.model, pct: m.pct }; }) };
  } catch (e) { logError('app-verbruik-modellen', e); }
  return uit;
}
async function appVerbruik(req, res) {
  res._app.stil = true;   // ververst elke 60 s zolang het scherm open is
  const c = appStaat.verbruikCache;
  if (c && Date.now() - c.op < APP_VERBRUIK_CACHE_MS) return appStuur(res, 200, c.d);
  const fouten = [];
  const [tank, wv, weken] = await Promise.all([
    appSbRpc('mk_app_verbruik', {}).catch(function (e) { logError('app-verbruik', e); fouten.push('tank'); return null; }),
    appSbRpc('mk_broedstoof', {}).catch(function (e) { logError('app-verbruik', e); fouten.push('tikker'); return null; }),
    appSbRpc('mk_app_verbruik_weken', {}).catch(function (e) { logError('app-verbruik', e); return null; }),   // wv4168; mist = geen terugblik, geen fout
  ]);
  let vrij = null, limieten = null, st = null;
  try {
    st = await appWerkvoorraad();
    const s = st && st.stand ? st.stand : null;
    if (s && s.max_eigen_vrij != null) {
      vrij = s.vrij_tot || null;
      limieten = { vrij: { tegelijk: Number(s.max_eigen_vrij) || 0, per_dag: Number(s.max_starts_dag_vrij) || 0 },
        normaal: { tegelijk: Number(s.max_eigen_normaal) || 0, per_dag: Number(s.max_starts_dag_normaal) || 0 }, tank_max_leeftijd_min: Number(s.tank_max_leeftijd_min) || null };
    }
  } catch (e) { logError('app-verbruik', e); if (fouten.indexOf('werkvoorraad') < 0) fouten.push('werkvoorraad'); }
  const getal = function (v) { const n = Number(v); return v == null || !isFinite(n) ? null : n; };
  const l = tank && tank.laatste ? tank.laatste : null;
  const d = {
    ok: true,
    laatste: l ? { gemeten_op: l.gemeten_op, minuten_oud: getal(l.minuten_oud), vijf_uur: getal(l.vijf_uur), zeven_dagen: getal(l.zeven_dagen),
      vijf_uur_reset: l.vijf_uur_reset || null, zeven_dagen_reset: l.zeven_dagen_reset || null, status: String(l.status || '').slice(0, 30),
      verstreken: getal(l.verstreken), voorsprong: getal(l.voorsprong), per_dag_over: getal(l.per_dag_over), oordeel: String(l.oordeel || '').slice(0, 60) } : null,
    reeks: tank && Array.isArray(tank.reeks) ? tank.reeks.map(function (r) { return [r[0], getal(r[1]), getal(r[2]), getal(r[3])]; }) : [],
    // wv781: tweede abonnement (agents); null zolang er geen meting is
    account2: tank && tank.account2 ? { gemeten_op: tank.account2.gemeten_op, minuten_oud: getal(tank.account2.minuten_oud), vijf_uur: getal(tank.account2.vijf_uur),
      zeven_dagen: getal(tank.account2.zeven_dagen), vijf_uur_reset: tank.account2.vijf_uur_reset || null, zeven_dagen_reset: tank.account2.zeven_dagen_reset || null,
      status: String(tank.account2.status || '').slice(0, 30), verstreken: getal(tank.account2.verstreken), oordeel: String(tank.account2.oordeel || '').slice(0, 60),
      agents_op: accountStand().agents, bezwaar: account2Bezwaar() } : null,
    reeks2: tank && Array.isArray(tank.reeks2) ? tank.reeks2.map(function (r) { return [r[0], getal(r[1]), getal(r[2]), getal(r[3])]; }) : [],
    ruimte: wv && wv.ruimte ? { mag: wv.ruimte.mag === true, pad: String(wv.ruimte.pad || '').slice(0, 20), reden: String(wv.ruimte.reden || '').slice(0, 160) } : null,
    tikker: wv && wv.tikker ? { aan: wv.tikker.aan !== false, reden: String(wv.tikker.reden || '').slice(0, 160), starts_vandaag: Number(wv.tikker.starts_vandaag) || 0,
      max_dag: Number(wv.tikker.max_dag) || 0, alleen_doorwerk: wv.tikker.alleen_doorwerk === true } : null,
    vrij_tot: vrij, limieten: limieten, nu: tank && tank.nu ? tank.nu : new Date().toISOString(), fouten: fouten,
  };
  Object.assign(d, appVerbruikVooruit(d, tank, weken, st));   // wv4168
  d.denkstand = denkstand.info();   // wv5265: welke denkstand bij welk soort werk
  if (!fouten.length) appStaat.verbruikCache = { op: Date.now(), d: d };
  appStuur(res, 200, d);
}
  return { appModellen, appModellenZet, appVerbruik };
};
