'use strict';
// server-delen/smal-state-smal-sync.js — uit server.js geknipt (regels 29820–30158 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { BP, SERVER_ECHT, docsDelen, jobs, LESSEN_EMBED_MODEL, SMAL_ALLEEN_PAS, SMAL_CF_ACCOUNT, SMAL_CF_BASIS, SMAL_FIN_DB, SMAL_GRENS, SMAL_TG_SCRIPT, ST_MAP, WK_MOD, WK_SESSIE, appBriefingActies, appBriefingPuntenLees, appOpenGemaaktZet, appSbRpc, appStaat, appYmd, bandjes, beleggenSmal, beurtpasRoutes, crypto, facturenOpen, facturenRoutes, finAansluiting, finLeesToken, ghawaApp, harvester, holdinglenerSmal, lessenSb, lessenVector, locatieLezen, logError, mailconceptSmal, managers, mkNoodknop, openEindjes, pakjes, pakjesGekocht, pakjesOnderwerpen, path, personeelsscherm, pmaSmal, readBody, reqPath, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog, signalLezen, smalCf, smalKind, smalOsint, smalSbRpc, smalSleutelOk, smalSqlLezend, smalTellers, smsVoorstel, socevAgentSleutelOk, stCfg, stGet, teamsLezen, driveLezen, vastgoedSmal, vaultzoek, velden, wachterKaarten } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): berichtIntern, AIREPORT_POD, afgevinktSmal, appNuSmal, teLezenSmal, appLeesSmal, HOMEY_POD, agentsReg, ahSmal, bankSmal, energieLezen, immichMl, bezoekenLezen, plattegrondSmal, drieDSmal, preventorSmal, monteurSmal, verlofSmal, betaalSmal, finLeesCache, healthOpgaven, nmbrsSmal, nu, tibberSmal
// ── wv1030: /smal/state, /smal/sync-fouten, /smal/zorgdata (zie SESSIE_ROUTES) ──
//   POST /smal/state       {secret: <beurtpas>, beurt, tabel: personeel|concierge, actie: lees|zet, rijen}
//                          lees = de hele tabel (35 en 24 rijen, 27-10); zet = secondbrain.<tabel>_state_zet(jsonb), zoals wachter-state.py
//   POST /smal/sync-fouten {secret, beurt} -> Syncthing /rest/folder/errors van de vaultmap (paden + fouttekst); de sleutel blijft hier
//   POST /smal/zorgdata-eigen {secret, beurt} -> vertrouwelijke contracttarieven (wv5032); alleen Davids eigen gesprekken, nooit de bot
//   POST /smal/zorgdata    {secret, beurt, sql} -> public.zd_sql_lees: één SELECT/WITH als rol zd_lezer (alleen zorgdata, geen vragenlog/
//                          fetch_cache), time-out 15 s, ≤ 2000 rijen, antwoord ≤ 1 MB;  {secret, beurt, log: {afzender, kanaal, vraag,
//                          antwoordkern}} -> public.zd_log_vraag. Laden (bronnen, waarden, producten, cache) blijft machinekamer.
// Via de beheer-SQL van server.js (sinds wv3180 /app/sb-sql op de eigen databank; tot wv3896 ook de Management-API), niet via PostgREST:
// daar staan de request-headers (met de service role) als GUC leesbaar voor de SQL-steller (Fable wv1030 #2). De functie zd_sql_lees is SECURITY DEFINER met eigenaar zd_lezer (NOLOGIN):
// Postgres weigert daarin SET ROLE en set_config('role'), en de rechten zijn die van zd_lezer (gemeten 27-10, mk-scripts/wv1030/toets.sql).
const SMAL_STATE_TABELLEN = { personeel: 'item_id', concierge: 'bevinding_id' };   // tabel -> sleutelkolom (volgorde van lees)
const SMAL_ZD_MAX_UIT = 1024 * 1024;
async function smalSbQuery(sql) {
  if (!sbBeheerKan()) return { status: 503, fout: 'geen eigen databank op de pod (SB_SQL_LOKAAL)' };   // wv3896: alleen nog lokaal
  const r = await sbBeheerQuery(sql, { ua: 'socev-smal/1', ms: 30000 });
  const t = await r.text();
  if (!r.ok) {
    let msg = t; try { msg = JSON.parse(t).message || t; } catch (e) {}
    return { status: r.status >= 500 ? 502 : 400, fout: String(msg).replace(/^Failed to run sql query: /, '').slice(0, 400) };
  }
  let rijen; try { rijen = JSON.parse(t); } catch (e) { return { status: 502, fout: 'onleesbaar antwoord' }; }
  return { status: 200, rijen: Array.isArray(rijen) ? rijen : [], lengte: t.length };
}
// Dollar-quote met een tag die niet in de tekst staat (zoals wachter-state.py): geen SQL-injectie via de waarden.
function smalDollar(tekst) {
  let tag = 'w' + crypto.randomBytes(6).toString('hex');
  while (tekst.indexOf('$' + tag + '$') >= 0) tag = 'w' + crypto.randomBytes(6).toString('hex');
  return '$' + tag + '$' + tekst + '$' + tag + '$';
}
// Tweede slot vóór de functie (de functie toetst ; commentaar en SELECT/WITH zelf ook): smalSqlLezend plus wat zd_lezer wel mag maar
// een cijfervraag niet nodig heeft (catalogus, instellingen, slapen).
function smalZdSqlOk(q) {
  if (!smalSqlLezend(q)) return false;
  const t = String(q);
  if (/--|\/\*/.test(t)) return false;
  // Geen andere schema's dan zorgdata en de zd_-functies in public (Opus-diffreview wv1030 #5): zd_lezer kan PUBLIC-functies elders aanroepen.
  if (/\bpublic\s*\.\s*(?!zd_)/i.test(t) || /\b(secondbrain|machinekamer|facturen|auth|storage|vault|extensions|graphql\w*|realtime|net|cron|pgsodium\w*|supabase_\w+)\s*\./i.test(t)) return false;
  return !/\b(set|reset|role|grant|revoke|copy|do|call|execute|lock|truncate|refresh|notify|listen|prepare|discard|security|comment|set_config|current_setting|dblink\w*|lo_\w+|pg_read\w*|pg_ls\w*|pg_sleep\w*|pg_catalog|pg_proc|prosrc|pg_get_\w+|pg_stat\w*|pg_settings|pg_roles|pg_authid|pg_shadow|query_to_xml\w*|vault)\b/i.test(t);
}
async function smalStateActie(d, wie) {
  const tabel = String(d.tabel || '');
  if (!Object.hasOwn(SMAL_STATE_TABELLEN, tabel)) return { status: 400, j: { ok: false, fout: 'tabel moet personeel of concierge zijn' } };
  if (wie.pas && wie.pas.routes.indexOf('state:' + tabel) < 0) return { status: 403, j: { ok: false, fout: 'deze beurt mag tabel ' + tabel + ' niet' } };
  if (d.actie === 'lees') {
    const r = await smalSbQuery("select coalesce(json_agg(t order by t." + SMAL_STATE_TABELLEN[tabel] + "), '[]'::json) as uit from secondbrain." + tabel + "_state t");
    if (r.status !== 200) return { status: r.status, j: { ok: false, fout: r.fout } };
    return { status: 200, j: { ok: true, rijen: (r.rijen[0] && r.rijen[0].uit) || [] } };
  }
  if (d.actie !== 'zet') return { status: 400, j: { ok: false, fout: 'actie moet lees of zet zijn' } };
  const rijen = d.rijen;
  if (!rijen || typeof rijen !== 'object' || (Array.isArray(rijen) ? !rijen.length : !Object.keys(rijen).length)) return { status: 400, j: { ok: false, fout: 'verwacht een JSON-object of een niet-lege lijst in rijen' } };
  if (Array.isArray(rijen) && rijen.length > 200) return { status: 400, j: { ok: false, fout: 'hooguit 200 rijen per aanroep' } };
  const data = JSON.stringify(rijen);   // canoniek opnieuw opgebouwd (Fable wv1030 #9)
  if (data.length > 200000) return { status: 400, j: { ok: false, fout: 'te groot (max 200 kB)' } };
  const r = await smalSbQuery('select secondbrain.' + tabel + '_state_zet(' + smalDollar(data) + '::jsonb) as uit');
  if (r.status !== 200) return { status: r.status, j: { ok: false, fout: 'databank weigerde: ' + r.fout } };
  const uit = r.rijen[0] && r.rijen[0].uit;
  return { status: 200, j: (uit && typeof uit === 'object') ? uit : { ok: false, fout: 'onverwacht antwoord' } };
}
async function smalZorgdataActie(d, wie) {
  if (d.log && typeof d.log === 'object') {
    const v = function (x, n) { return (typeof x === 'string' && x.trim()) ? x.trim().slice(0, n) : null; };
    // De functie leest antwoord_kern; de skill noemde het jaren antwoordkern (gaf een lege kolom): beide namen aannemen.
    const l = { afzender: v(d.log.afzender, 120), kanaal: v(d.log.kanaal, 20), vraag: v(d.log.vraag, 2000), antwoord_kern: v(d.log.antwoord_kern || d.log.antwoordkern, 4000) };
    if (!l.vraag) return { status: 400, j: { ok: false, fout: 'log.vraag ontbreekt' } };
    const r = await smalSbQuery('select public.zd_log_vraag(' + smalDollar(JSON.stringify(l)) + '::jsonb) as uit');
    if (r.status !== 200) return { status: r.status, j: { ok: false, fout: r.fout } };
    return { status: 200, j: { ok: true, uit: r.rijen[0] ? r.rijen[0].uit : null } };
  }
  if (!smalZdSqlOk(d.sql)) return { status: 403, j: { ok: false, fout: 'alleen lezen: één SELECT of WITH op zorgdata, zonder ; commentaar of systeemfuncties; laden gaat via de machinekamer' } };
  const sql = String(d.sql).trim().replace(/;\s*$/, '');
  const r = await smalSbQuery("set local statement_timeout = '15s'; select public.zd_sql_lees(" + smalDollar(sql) + ') as uit');
  if (r.status !== 200) return { status: r.status, j: { ok: false, fout: r.fout } };
  if (r.lengte > SMAL_ZD_MAX_UIT) return { status: 413, j: { ok: false, fout: 'antwoord groter dan 1 MB; vraag minder kolommen of rijen' } };
  const rijen = (r.rijen[0] && r.rijen[0].uit) || [];
  return { status: 200, j: { ok: true, aantal: rijen.length, rijen: rijen, afgekapt: rijen.length >= 2000 || undefined } };
}
// wv5032: vertrouwelijke contracttarieven van een regio-organisatie (zorgdata.eigen_tarieven). De tabel heeft geen rechten voor zd_lezer, dus
// /smal/zorgdata (ook van de gedeelde bot) kan er niet bij; deze vaste query opent alleen voor de sessies met 'zorgdata-eigen' in SESSIE_ROUTES.
// Dezelfde query staat in de skill (contracttarief.py, SQL).
const SMAL_EIGEN_SQL = "select coalesce(json_agg(json_build_object('regio', regio, 'programma', programma, 'onderdeel', onderdeel, 'jaar', jaar, 'bedrag', bedrag, 'eenheid', eenheid, 'bron', bron, 'bron_datum', bron_datum, 'vindplaats', vindplaats, 'opmerking', opmerking) order by regio, jaar, programma, onderdeel), '[]'::json) as uit from zorgdata.eigen_tarieven where vervangen_op is null";
async function smalEigenTarieven() {
  const r = await smalSbQuery(SMAL_EIGEN_SQL);
  if (r.status !== 200) return { status: r.status, j: { ok: false, fout: r.fout } };
  return { status: 200, j: { ok: true, tarieven: (r.rijen[0] && r.rijen[0].uit) || [] } };
}
async function smalSyncFouten() {
  try {
    const e = await stGet(stCfg(), '/rest/folder/errors?folder=' + ST_MAP + '&perpage=200');
    const f = (e && Array.isArray(e.errors) ? e.errors : []).slice(0, 200).map(function (x) { return { pad: String(x.path || '').slice(0, 400), fout: String(x.error || '').slice(0, 300) }; });
    return { status: 200, j: { ok: true, aantal: f.length, fouten: f } };
  } catch (e) { return { status: 503, j: { ok: false, fout: 'Syncthing niet te meten: ' + String(e && e.message || e).slice(0, 160) } }; }
}
// wv4859: lui gemaakt (immichMl bestaat pas als memorylane geladen is); null als module of koppeling ontbreekt
let immichLezenM;
function immichLezen() {
  if (immichLezenM !== undefined) return immichLezenM;
  const p = path.join(__dirname, 'immich-lezen.js');
  if (!S.immichMl || !require('fs').existsSync(p)) return null;
  try { immichLezenM = require(p).maak({ immich: S.immichMl, io: S.IO, jobs: jobs }); } catch (e) { logError('immich-lezen', e); immichLezenM = null; }
  return immichLezenM;
}
async function smalActie(actie, d, wie) {
  wie = wie || {};
  if (actie === 'publiceer' || actie === 'publiceer/intrekken') return smalPubliceer(actie, d, wie);   // wv4759
  if (actie === 'pc-klus' || actie === 'pc-klus/stand' || actie === 'pc-klus/stop' || actie === 'pc-klus/plan') return smalPcKlus(actie, d, wie);   // wv4810, stop wv4815, plan wv5435
  if (actie === 'outlook') return smalOutlook(d, wie);   // wv5336
  if (actie === 'state') return smalStateActie(d, wie);
  if (actie === 'sync-fouten') return smalSyncFouten();
  if (actie === 'zorgdata') return smalZorgdataActie(d, wie);
  if (actie === 'zorgdata-eigen') return smalEigenTarieven();
  if (actie === 'les') {
    const sb = lessenSb();
    if (!sb) return { status: 503, j: { ok: false, fout: 'geen databanksleutel op de pod' } };
    let lessen = d.lessen;
    if (!lessen || typeof lessen !== 'object') return { status: 400, j: { ok: false, fout: 'lessen ontbreekt' } };
    lessen = Array.isArray(lessen) ? lessen : [lessen];
    if (lessen.length > 20) return { status: 400, j: { ok: false, fout: 'hooguit 20 lessen per aanroep; splits ze op' } };
    for (const l of lessen) {
      if (!l || typeof l.kort !== 'string' || l.kort.trim().length < 10) return { status: 400, j: { ok: false, fout: 'elke les heeft een veld "kort" van minstens tien tekens' } };
    }
    const tekst = function (v, n) { return (typeof v === 'string' && v.trim()) ? v.trim().slice(0, n) : null; };
    const ids = [], notities = [];
    for (const l of lessen) {
      if (l.domein && l.domein !== 'pa') notities.push('"' + l.kort.trim().slice(0, 50) + '": domein ' + String(l.domein).slice(0, 10) + ' -> pa; een machine-les zet de machinekamer (box-rij)');
      if (l.vervangt_id || l.draad_id) notities.push('"' + l.kort.trim().slice(0, 50) + '": vervangt_id/draad_id genegeerd (vervangen is machinekamerwerk)');
      const id = await smalSbRpc(sb, 'mk_les_vast', {
        p_kort: l.kort.trim().slice(0, 1000), p_waarom: tekst(l.waarom, 2000), p_hoe: tekst(l.hoe, 2000),
        p_herkomst: (tekst(l.herkomst, 300) ? tekst(l.herkomst, 300) + ' ' : '') + '(via /smal/les)',
        p_trefwoorden: Array.isArray(l.trefwoorden) ? l.trefwoorden.slice(0, 20).map(function (w) { return String(w).slice(0, 60); }) : [],
        p_domein: 'pa', p_vervalt_als: tekst(l.vervalt_als, 500), p_draad_id: null, p_vervangt_id: null });
      ids.push(id);
    }
    // Zonder vector is de les alleen op woorden vindbaar (51 % tegen 92 %, meting 19-9): in dezelfde handeling, zoals embed-lessen.mjs.
    let ingebed = 0, embedFout = '';
    try {
      const taken = (await smalSbRpc(sb, 'mk_les_zonder_embedding', {}) || []).slice(0, 40);
      const rijen = [];
      for (const t of taken) { const v = await lessenVector(t.uit_tekst); if (v) rijen.push({ id: t.uit_id, embedding: JSON.stringify(v) }); }
      if (rijen.length) { const u = await smalSbRpc(sb, 'mk_les_embedding_zet', { p_rijen: rijen, p_model: LESSEN_EMBED_MODEL }); ingebed = Array.isArray(u) && u[0] ? (u[0].uit_bijgewerkt || 0) : 0; }
      if (rijen.length < taken.length) embedFout = (taken.length - rijen.length) + ' zonder vector (Workers AI); herstel in de machinekamer: node /opt/data/AI_SecondBrain/.claude/skills/nachtconsolidatie/scripts/embed-lessen.mjs';
    } catch (e) { embedFout = 'embedden mislukt: ' + String(e && e.message || e).slice(0, 160); }
    return { status: 200, j: { ok: !embedFout, ids: ids, ingebed: ingebed, notities: notities, fout: embedFout || undefined } };
  }
  if (actie === 'vault-zoek') {   // wv3295: eigen databank (vaultzoek.js); antwoordvorm gelijk aan AI Search /search
    if (!vaultzoek) return { status: 503, j: { ok: false, fout: 'zoeken op betekenis zit niet in deze versie van de pod' } };
    const query = String(d.query || '').trim().slice(0, 2000);
    if (!query) return { status: 400, j: { ok: false, fout: 'query ontbreekt' } };
    const n = Math.min(Math.max(parseInt(d.max_num_results, 10) || 8, 1), 50);
    const drempel = Math.min(Math.max(Number(d.score_threshold) || 0.1, 0), 1);
    try { return { status: 200, j: await vaultzoek.zoekAiVorm(query, n, drempel) }; }
    catch (e) { logError('vaultzoek-smal', new Error('code ' + String(e && e.code || '?'))); return { status: 502, j: { ok: false, fout: 'zoeken op betekenis faalde (eigen databank)' } }; }
  }
  if (actie === 'fin-sql') {
    if (!smalSqlLezend(d.sql)) return { status: 403, j: { ok: false, fout: 'alleen lezen: één SELECT of WITH, zonder commentaar (-- of /*) en zonder schrijfwoorden (replace alleen als functie); laden gaat via de machinekamer' } };
    const params = Array.isArray(d.params) ? d.params.slice(0, 200).map(function (v) { return (v == null || typeof v === 'number' || typeof v === 'boolean') ? v : String(v); }) : [];
    let tok;
    try { tok = await finLeesToken(); }
    catch (e) { logError('fin-sql-sleutel', new Error(String(e && e.message || 'kluis').slice(0, 80))); return { status: 503, j: { ok: false, fout: 'de kluis met de leessleutel voor de cijferbank antwoordt niet; probeer het zo opnieuw' } }; }
    if (!tok) return { status: 503, j: { ok: false, fout: 'de leessleutel voor de cijferbank ontbreekt (kluisnaam cloudflare_d1_fin_lezen); de pod valt bewust niet terug op zijn schrijfsleutel' } };
    const r = await smalCf(SMAL_CF_BASIS + '/client/v4/accounts/' + SMAL_CF_ACCOUNT + '/d1/database/' + SMAL_FIN_DB + '/query',
      { sql: String(d.sql).trim().replace(/;\s*$/, ''), params: params }, tok);
    if (r.status === 401 || r.status === 403) S.finLeesCache = null;   // verlopen of ingetrokken: de volgende vraag leest de kluis opnieuw
    return { status: r.status === 200 ? 200 : (r.status === 400 ? 400 : 502), j: r.j || { success: false, errors: [{ message: 'D1 gaf HTTP ' + r.status }] } };
  }
  if (actie === 'telegram') {
    const opdracht = String(d.opdracht || '');
    let args;
    if (opdracht === 'dialogen') args = ['dialogen', '--aantal', String(Math.min(Math.max(parseInt(d.aantal, 10) || 30, 1), 200))];
    else if (opdracht === 'lees') {
      const chat = String(d.chat || '').trim().slice(0, 120);
      if (!chat || chat[0] === '-' && !/^-\d+$/.test(chat)) return { status: 400, j: { ok: false, fout: 'chat ontbreekt of ongeldig' } };
      args = ['lees', '--chat', chat, '--dagen', String(Math.min(Math.max(parseInt(d.dagen, 10) || 7, 1), 90))];
    } else return { status: 400, j: { ok: false, fout: 'opdracht moet dialogen of lees zijn' } };
    const tgEnv = {};
    ['PATH', 'HOME', 'TZ', 'LANG', 'TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'TELEGRAM_SESSIE', 'TELEGRAM_LOCK'].forEach(function (k) { if (process.env[k] != null) tgEnv[k] = process.env[k]; });
    const r = await smalKind(process.execPath, [SMAL_TG_SCRIPT].concat(args), '', 120000, tgEnv);
    return { status: 200, j: { ok: r.code === 0, code: r.code, stdout: r.stdout, stderr: r.stderr } };
  }
  if (actie === 'bank') return S.bankSmal(d);   // wv680: alleen-lezen bankluis (zie bankSmal)
  if (actie === 'mailconcept') return mailconceptSmal(d);   // wv4098: ontvangers en feitenstrook voor een chatconcept (alleen lezen)
  if (actie === 'beleggen') return beleggenSmal(d);
  if (actie === 'pma') return pmaSmal(d);   // wv4354: Socev leest PMA-cijfers op praktijk- en rolgroepniveau (per medewerker alleen met Davids schakelaar); nooit schrijven
  if (actie === 'holdinglener') return holdinglenerSmal(d, wie);   // wv4440: Socev leest HoldingLener (kern, positie, lening); nooit schrijven; wv4445: norm-voorstel alleen machinekamer
  if (actie === 'vastgoed') return vastgoedSmal(d);   // wv4227: Socev leest Vastgoed (kern, tab, zoek); nooit schrijven   // wv3756: Socev in het gewone gesprek (stand, dagboekregel); nooit handelen
  if (actie === 'aireport') return typeof S.AIREPORT_POD !== 'undefined' && S.AIREPORT_POD ? S.AIREPORT_POD.smal(d, wie) : { status: 404, j: { ok: false, fout: 'aireport.js zit niet in deze release' } };   // wv4465: AI Report (zoek/tools: Socev; link/meet/toelaat/stand: API_SECRET)
  if (actie === 'homey') return S.HOMEY_POD ? S.HOMEY_POD.homeySmal(d, wie) : (!wie || !wie.mk ? { status: 403, j: { ok: false, fout: 'homey alleen vanuit de machinekamer (API_SECRET)' } } : { status: 404, j: { ok: false, fout: 'homey.js zit niet in deze release' } });   // wv3460: Homey (Athom MCP), alleen API_SECRET (zie homeySmal in homey.js; wv3886)
  if (actie === 'homey/flow') {   // wv4826: Socev leest en stelt voor (Socev-sleutel of API_SECRET); schrijven pas na Davids ✅ (homey.js)
    if (!S.HOMEY_POD || typeof S.HOMEY_POD.homeyFlowSmal !== 'function') return { status: 404, j: { ok: false, fout: 'lampflows zitten niet in deze release' } };
    if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag geen lampflow aanpassen' } };
    if (String(d.opdracht || '') === 'voorstel' && !wie.mk && !publiceerBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'een lampflow-voorstel kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee); nooit vanuit een nachtronde, mail of rapport' } };
    return S.HOMEY_POD.homeyFlowSmal(d, wie);
  }
  if (actie === 'betaal') return typeof S.betaalSmal === 'function' ? S.betaalSmal(d, wie) : { status: 404, j: { ok: false, fout: 'betalen zit niet in deze release' } };   // wv4877: betalen met de bunq-kaart (server-delen/betaalkaart.js)
  if (actie === 'homey/lamp') {   // wv4912: Socev zet lampen direct aan/uit/dimt op Davids vraag in een gesprek; registerrij homey-lampen-direct (homey.js)
    if (!S.HOMEY_POD || typeof S.HOMEY_POD.homeyLampSmal !== 'function') return { status: 404, j: { ok: false, fout: 'lampen direct zit niet in deze release' } };
    if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag geen lampen schakelen' } };
    if (!wie.mk && !lampBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'lampen lezen en schakelen kan alleen in een gesprek dat David zelf begon, of na zijn Ja op een vraag waarin de lampen genoemd staan (geef beurt = SOCEV_BEURT mee); nooit vanuit een nachtronde, mail, bericht of webpagina' } };
    return S.HOMEY_POD.homeyLampSmal(d, wie);
  }
  if (actie === 'tibber') return S.tibberSmal(d, wie);   // wv2707: Tibber-uurronde los (opdracht uur), alleen API_SECRET (zie tibberSmal)
  if (actie === 'gmail-vakproef') return !wie || !wie.mk ? { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer (API_SECRET)' } } : S.gmailVakProef ? S.gmailVakProef(d) : { status: 404, j: { ok: false, fout: 'niet in deze release' } };   // wv5107: meting van het snelle antwoord, schrijft niets
  if (actie === 'gmail-conceptproef') return !wie || !wie.mk ? { status: 403, j: { ok: false, fout: 'alleen vanuit de machinekamer (API_SECRET)' } } : S.gmailConceptProef ? S.gmailConceptProef(d) : { status: 404, j: { ok: false, fout: 'niet in deze release' } };   // wv5083: meting van Zoek en maak concept, schrijft niets
  if (actie === 'nmbrs') return S.nmbrsSmal(d, wie);   // wv2797: Nmbrs (salarisadministratie), alleen API_SECRET (zie nmbrsSmal)
  if (actie === 'ah') return typeof S.ahSmal === 'function' ? S.ahSmal(d, wie) : { status: 404, j: { ok: false, fout: 'niet in deze release' } };   // wv2703: AH-kassabonnen (stand, ronde), alleen API_SECRET; wv4554: bonnen/bon/producten/maand ook met de Socev-sleutel (alleen lezen)
  if (actie === 'health-opgaven') return S.healthOpgaven();   // wv887: de body doet niet mee, het commando ligt vast
  // wv743: voorstel van Socev in het bandjesregister (skill bandjes); de pod schrijft, de skill nooit zelf (Fable #5)
  // wv820: kaart van de Verkenner (research-scout) in de Harvester; de pod controleert en schrijft (Fable wv820 #8)
  if (actie === 'harvester/kaart') {
    if (!harvester) return { status: 404, j: { ok: false, fout: 'Harvester zit niet in deze versie van de pod' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    return harvester.smal('kaart', d);
  }
  // wv3934: de machinekamer zet per Harvester-kaart bij Socev de uitkomst (node harvester.js uitkomst); alleen met API_SECRET, niet Socevs sleutel
  if (actie === 'harvester/uitkomst') {
    if (!harvester) return { status: 404, j: { ok: false, fout: 'Harvester zit niet in deze versie van de pod' } };
    if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'alleen de machinekamer' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    return harvester.smal('uitkomst', d);
  }
  // wv3920: GHAWA-lens in de nachtskill whatsapp-conversatie-consolidatie (Socev-sleutel): wat er te koppelen valt, en een voorstel zetten.
  // Alleen de primaire kant schrijft; geen inhoud in een log (de pod logt alleen de actie en de status).
  if (actie === 'ghawa/lens' || actie === 'ghawa/voorstel') {
    if (!ghawaApp) return { status: 404, j: { ok: false, fout: 'GHAWA zit niet in deze versie van de pod' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const r = actie === 'ghawa/lens' ? ghawaApp.voorstelLens() : ghawaApp.voorstelZet(d.voorstel || {});
    const j = Object.assign({}, r); delete j.status;
    return { status: r.status || 200, j: j };
  }
  // wv4209 (nr 919 = L19): Socev stelt een mededeling voor het OVIS Scherm voor ("zet op het scherm: …"); de pod bewaart alleen het voorstel,
  // David neemt het in Apps › OVIS Scherm over met zijn vingerafdruk (pas dan op de tv). Geen inhoud in een log.
  if (actie === 'personeelsscherm/voorstel') {
    if (!personeelsscherm) return { status: 404, j: { ok: false, fout: 'OVIS Scherm zit niet in deze versie van de pod' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    return personeelsscherm.voorstel({ titel: d.titel, datum: d.datum, tijd: d.tijd });
  }
  if (actie === 'sms/voorstel') return typeof smsVoorstel === 'function' ? smsVoorstel(d) : { status: 404, j: { ok: false, fout: 'sms zit niet in deze versie van de pod' } };   // wv3664
  if (actie === 'bandjes/voorstel') {
    if (!bandjes) return { status: 404, j: { ok: false, fout: 'Bandjes zit niet in deze versie van de pod' } };
    const r = bandjes.smal('voorstel', d);
    // wv1712 (§ 3.6): onthouden dat de pod dit voorstel maakte, zodat [OPEN scherm=bandjes focus=voorstel:<praktijk>/<bandje>] van
    // deze beurt het scherm mag openen (de skill geeft SOCEV_BEURT mee als beurt; zonder: het tijdvenster van de lopende beurt)
    try {
      const q = r && r.status === 200 && r.j && typeof r.j.link === 'string' ? new URL(r.j.link).searchParams : null;
      if (q && q.get('praktijk') && q.get('bandje') && typeof appOpenGemaaktZet === 'function') appOpenGemaaktZet('voorstel:' + q.get('praktijk') + '/' + q.get('bandje'), d.beurt);
    } catch (e) { logError('app-open', e); }
    return r;
  }
  // wv3083: noodknop machinekamer (zie mkNoodknop). Socev-sleutel = door socev (alleen met vraag_id van Davids verse Ja); API_SECRET = machinekamer.
  // wv4007: Open Eindjes-wachter — kandidaten (staarten) en oordeel; alleen de beurtpas van de Correspondentie-Wachter of API_SECRET
  // wv4153 (besluitenpagina nr 347 = 3C47): Davids tikken Gedaan / Klopt niet onder het ochtendbericht, voor de vier nachtwachters (beurtpas;
  // ook als ze via de loper als socev draaien en briefing-punten.json niet kunnen lezen). Alleen lezen; tekst zoals de pod hem al bewaart.
  if (actie === 'wachter-correcties') {
    if (!BP || typeof BP.correctiesVoorWachter !== 'function') return { status: 404, j: { ok: false, fout: 'briefing-punten.js zonder correcties in deze release' } };
    return { status: 200, j: { ok: true, correcties: BP.correctiesVoorWachter(appBriefingPuntenLees(), appYmd(Date.now()), d.dagen) } };
  }
  // wv4506 (David 2-12-2026 "Ja, en bouw door": alles wat hij moet doen komt in zijn lijstje): de actiepunten van het ochtendbericht van
  // gisteren (Vandaag/De drie/Ook vandaag/Nieuw sinds vanochtend/Van gisteren en Later), zonder wat David al Gedaan/Klopt niet tikte, met
  // in_lijst als het al op een regel van zijn lijstje van die dag lijkt. Alleen lezen; de Actie-Bewaker zet de rest in actie_state.
  if (actie === 'briefing-acties') {
    if (!BP || typeof BP.actiesVoorWachter !== 'function') return { status: 404, j: { ok: false, fout: 'briefing-punten.js zonder acties in deze release' } };
    return { status: 200, j: await appBriefingActies(d.dag) };
  }
  if (actie === 'wachter-kaart') {   // wv4124 (3C70): de wachter volgt uit de beurtpas; alleen de machinekamer (API_SECRET) mag hem noemen
    if (!wachterKaarten) return { status: 404, j: { ok: false, fout: 'wachter-kaarten.js zit niet in deze release' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const w = wie && wie.pas ? WK_SESSIE[wie.pas.sessie] : (wie && wie.mk ? String(d.wachter || '') : '');
    if (!w || WK_MOD.WACHTERS.indexOf(w) < 0) return { status: 403, j: { ok: false, fout: 'onbekende wachter voor deze beurt' } };
    return { status: 200, j: await wachterKaarten.zet(w, d.meldingen) };
  }
  // wv4711 (systeemreview B4b): opruimzitting — Davids keuze per regel, alleen de machinekamer (API_SECRET) die zijn antwoord verwerkt
  if (actie === 'wachter-opruim') {
    if (!wachterKaarten || typeof wachterKaarten.opruim !== 'function') return { status: 404, j: { ok: false, fout: 'wachter-kaarten.js zonder opruim in deze release' } };
    if (!(wie && wie.mk)) return { status: 403, j: { ok: false, fout: 'alleen de machinekamer' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
    const u = await wachterKaarten.opruim(String(d.wachter || ''), d.rij, String(d.keuze || ''));
    return { status: u.ok ? 200 : (u.status || 409), j: u };
  }
  if (actie === 'eindjes' || actie === 'eindjes/oordeel') {
    if (!openEindjes) return { status: 404, j: { ok: false, fout: 'open-eindjes.js zit niet in deze release' } };
    if (actie === 'eindjes') return { status: 200, j: await openEindjes.haal({ vers: d.vers === true && !!(wie && wie.mk) }) };
    const r = await openEindjes.oordeel(d);
    return { status: r.fout && !r.opgeslagen ? 400 : 200, j: r };
  }
  if (actie === 'mk-noodknop') return mkNoodknop(d, socevAgentSleutelOk(d.secret) ? 'socev' : 'machinekamer');
  // wv895: een manager-ronde op afroep. Sinds wv4128 (C64) alleen de machinekamer (API_SECRET); de Socev-sleutel krijgt 403 van managers.start.
  if (actie === 'manager-ronde') {
    if (!managers) return { status: 404, j: { ok: false, fout: 'Managers zit niet in deze versie van de pod' } };
    return managers.start(String(d.naam || ''), socevAgentSleutelOk(d.secret) ? 'socev' : 'machinekamer', d.reden);
  }
  // wv944: Facturen lezen voor Socev (skill facturen-lezen): zoeken, hoe wordt X betaald, is een factuur betaald, controles. Alleen lezen,
  // alleen op de primaire Olares-kant (facturenOpen geeft anders null → 409). Salarisregels op zakelijke rekeningen gewoon mee (David
  // 23-10-2026, wv945); de POT-rekening en Privé staan hier niet in de weg: die zijn alleen-eigenaar en Socev leest als eigenaar.
  // wv2694: OVIS OSINT voor Socev (skill osint): adres, bedrijf, telefoon; persoon alleen met herkomst david-vraag en een doel (osint.py)
  if (actie === 'osint') return smalOsint(d, !(wie && wie.mk));   // Socev-sleutel of beurtpas = socev; API_SECRET = machinekamer
  // wv4125 (besluit nr 419 / 3C119): Pakjes lezen voor de Actie-Bewaker ("is X al besteld of bezorgd?" vóór hij "nog niet gedaan" meldt).
  // Alleen de lijst, ingekort door pakjes.kaal (geen adres, volgcode, volglink of bestelnummer); verversen, verbergen en "Is geleverd" blijven de app.
  if (actie === 'signal') {
    // wv4535: Signal lezen vanuit het gesprek (alleen lezen; logica en grenzen in signal-lezen.js). Leeslog: opdracht, soort, dagen, aantal; geen inhoud en geen gespreknaam (Codex wv4535 MOET 1).
    if (!signalLezen) return { status: 404, j: { ok: false, fout: 'signal-lezen.js zit niet in deze release' } };
    const u = await signalLezen.actie(d);
    schrijfLog(S.nu() + ' signal-lezen ' + velden({ opdracht: String(d.opdracht || '').slice(0, 20), soort: u.soort || undefined, dagen: u.dagen, aantal: u.aantal, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'teams' || actie === 'drive') {
    // wv4857: Teams (eigen databank) en Davids privé-Drive (rclone) lezen vanuit het gesprek; logica en grenzen in teams-lezen.js / drive-lezen.js.
    // Leeslog zonder inhoud, zoekwoord, gespreknaam, map of bestandsnaam.
    const m = actie === 'teams' ? teamsLezen : driveLezen;
    if (!m) return { status: 404, j: { ok: false, fout: actie + '-lezen.js zit niet in deze release' } };
    const u = await m.actie(d);
    schrijfLog(S.nu() + ' ' + actie + '-lezen ' + velden({ opdracht: String(d.opdracht || '').slice(0, 20), ok: u.ok, aantal: u.aantal, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'immich') {
    // wv4859: Davids foto's in Immich lezen vanuit het gesprek (albums, album, zoek, bekijk; logica en grenzen in immich-lezen.js, witte lijst in
    // immich.js). Leeslog zonder zoektekst, albumnaam, persoon, plaats of foto-id.
    if (!immichLezen()) return { status: 404, j: { ok: false, fout: 'immich-lezen.js of de Immich-koppeling zit niet in deze release' } };
    const u = await immichLezen().actie(d);
    schrijfLog(S.nu() + ' immich-lezen ' + velden({ opdracht: String(d.opdracht || 'albums').slice(0, 20), ok: u.ok, aantal: u.aantal, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'locatie') {
    // wv4603: Davids locatie lezen vanuit het gesprek (alleen lezen; logica en grenzen in locatie-lezen.js). Leeslog zonder plek of coördinaten.
    if (!locatieLezen) return { status: 404, j: { ok: false, fout: 'locatie-lezen.js zit niet in deze release' } };
    const u = await locatieLezen.actie(d);
    schrijfLog(S.nu() + ' locatie-lezen ' + velden({ opdracht: String(d.opdracht || 'nu').slice(0, 20), ok: u.ok, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'energie') {
    // wv4691: stroomverbruik lezen vanuit het gesprek (Homey live + minutenverloop, Tibber-uren en -prijzen; logica en grenzen in energie-lezen.js).
    // Leeslog zonder getallen.
    if (!S.energieLezen) return { status: 404, j: { ok: false, fout: 'energie-lezen.js zit niet in deze release' } };
    const u = await S.energieLezen.actie(d);
    schrijfLog(S.nu() + ' energie-lezen ' + velden({ opdracht: String(d.opdracht || 'nu').slice(0, 20), ok: u.ok, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'bezoeken') {
    // wv4896: bezoekcijfers van OVIS Spoed (Cloudflare Web Analytics) voor Socev; vaste sitelijst, logica en grenzen in bezoeken-lezen.js.
    if (!S.bezoekenLezen) return { status: 404, j: { ok: false, fout: 'bezoeken-lezen.js zit niet in deze release' } };
    const u = await S.bezoekenLezen.actie({ site: d.site, dagen: d.dagen });
    schrijfLog(S.nu() + ' bezoeken-lezen ' + velden({ site: String(d.site || 'spoed').slice(0, 20), dagen: u.dagen, ok: u.ok, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.ok ? 200 : 400, j: u };
  }
  if (actie === 'monteur') {
    // wv5350: "hoeveel olie gaat er in de Subaru?" uit een gesprek; dezelfde kern als Apps › Monteur (server-delen/monteur.js). Leeslog zonder de vraag.
    if (typeof S.monteurSmal !== 'function') return { status: 404, j: { ok: false, fout: 'Monteur zit niet in deze release' } };
    const u = await S.monteurSmal(d, { mk: wie.mk === true });
    schrijfLog(S.nu() + ' monteur-lees ' + velden({ opdracht: String(d.opdracht || '').slice(0, 20), status: u.status, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.status, j: u.j };
  }
  if (actie === 'preventor') {
    // wv5316: "hoe is mijn balans?" — dezelfde cijfers als Apps › Preventor; logica in server-delen/preventor.js. Leeslog zonder inhoud.
    if (typeof S.preventorSmal !== 'function') return { status: 404, j: { ok: false, fout: 'Preventor zit niet in deze release' } };
    const u = await S.preventorSmal(d);   // wv5321: een foto uit het gesprek duurt even
    schrijfLog(S.nu() + ' preventor-lees ' + velden({ opdracht: String(d.opdracht || 'stand').slice(0, 20), status: u.status, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.status, j: u.j };
  }
  if (actie === 'drie-d') {
    // wv5296: Socev leest Apps › 3D mee en zet een 3D-bestand uit het gesprek in de catalogus; logica in server-delen/drie-d.js. Leeslog zonder namen.
    if (typeof S.drieDSmal !== 'function') return { status: 404, j: { ok: false, fout: '3D zit niet in deze release' } };
    const u = S.drieDSmal(d);
    schrijfLog(S.nu() + ' drie-d ' + velden({ opdracht: String(d.opdracht || 'lijst').slice(0, 20), status: u.status, wie: wie.mk ? 'mk' : 'socev' }));
    return { status: u.status, j: u.j };
  }
  if (actie === 'plattegrond') {
    // wv4887: Socev leest Apps › Plattegrond mee (kamers, pc's, wie zit waar volgens het rooster). Alleen lezen; logica in server-delen/plattegrond.js.
    if (typeof S.plattegrondSmal !== 'function') return { status: 404, j: { ok: false, fout: 'de plattegrond zit niet in deze release' } };
    const u = await S.plattegrondSmal(d, Date.now());
    schrijfLog(S.nu() + ' plattegrond-lezen ' + velden({ opdracht: String(d.opdracht || 'kamers').slice(0, 20), status: u.status, wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'verlof') {
    // wv5027: Socev leest Apps › Verlof mee (verlofuren Tolgaarde). Alleen lezen; logica in server-delen/verlof.js. Leeslog zonder naam.
    if (typeof S.verlofSmal !== 'function') return { status: 404, j: { ok: false, fout: 'Verlof zit niet in deze release' } };
    const u = await S.verlofSmal(d, wie);
    schrijfLog(S.nu() + ' verlof-lezen ' + velden({ opdracht: String(d.opdracht || 'stand').slice(0, 20), status: u.status, wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'nu') {
    // wv4833: het blok Nu (Voor jou op tijd en plek) voor Socev, vooral in de auto. Alleen lezen; leeslog zonder punten.
    if (typeof S.appNuSmal !== 'function') return { status: 404, j: { ok: false, fout: 'de pagina Nu zit niet in deze release' } };
    const u = await S.appNuSmal(d);
    schrijfLog(S.nu() + ' nu-lezen ' + velden({ blok: String(d.blok || 'nu').slice(0, 10), open: u.j && u.j.open, ok: !!(u.j && u.j.ok), wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'nu-af') {
    // wv5063: een punt afvinken dat David in het gesprek afhandelde (lijst-dicht.js; alleen in zijn eigen beurt en met zijn eigen woorden). Log zonder punt.
    if (typeof S.nuAfSmal !== 'function') return { status: 404, j: { ok: false, fout: 'afvinken zit niet in deze release' } };
    if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant; probeer het straks' } };
    if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag niet afvinken' } };
    const u = await S.nuAfSmal(d, !!(wie && wie.mk));
    schrijfLog(S.nu() + ' nu-af ' + velden({ sleutel: String(d.sleutel || '').slice(0, 24), hoe: String(d.hoe || 'gedaan').slice(0, 12), status: u.status, uitkomst: u.j && u.j.uitkomst, wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'te-lezen') {
    // wv4852: Te lezen voor Socev (David 16-12 in de auto: "die berichtjes samenvatten en hier vertellen"). Alleen lezen; leeslog zonder inhoud.
    if (typeof S.teLezenSmal !== 'function') return { status: 404, j: { ok: false, fout: 'Te lezen zit niet in deze release' } };
    const u = await S.teLezenSmal(d);
    schrijfLog(S.nu() + ' te-lezen-lezen ' + velden({ een: !!d.sleutel, open: u.j && u.j.open, ok: !!(u.j && u.j.ok), wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'app-lees') {
    // wv4856: een app-scherm lezen zoals David het ziet (Socev-sleutel; app-lees.js). Alleen lezen; leeslog zonder inhoud.
    if (typeof S.appLeesSmal !== 'function') return { status: 404, j: { ok: false, fout: 'app-lezen zit niet in deze release' } };
    const u = await S.appLeesSmal(d);
    schrijfLog(S.nu() + ' app-lees ' + velden({ scherm: String(d.scherm || 'lijst').slice(0, 30), status: u.j && u.j.status, ok: !!(u.j && u.j.ok), wie: wie.mk ? 'mk' : 'socev' }));
    return u;
  }
  if (actie === 'afgevinkt') return S.afgevinktSmal(d);   // wv4818: Davids Gedaan-vinkjes in de app, voor nakijk.py (alleen lezen)
  if (actie === 'rooster') {
    // wv4328 (David Ja 27-11-2026, doorgeefluik 7e0c5460): nakijk.py kijkt vóór "waarnemer nog gezocht" in het artsenrooster (DocPlan-feeds
    // rooster-tg/gh-artsen en -gezocht). Alleen lezen: per dag per praktijk wie er staat en hoeveel GEZOCHT-diensten open of vervallen zijn.
    const dag = /^\d{4}-\d{2}-\d{2}$/, van = String(d.van || ''), tot = String(d.tot || d.van || '');
    if (!dag.test(van) || !dag.test(tot) || tot < van) return { status: 400, j: { ok: false, fout: 'van/tot als JJJJ-MM-DD, tot niet vóór van' } };
    if ((Date.parse(tot) - Date.parse(van)) / 86400000 > 62) return { status: 400, j: { ok: false, fout: 'hooguit 62 dagen' } };
    const r = await appSbRpc('sb_rooster_nakijk', { p_van: van, p_tot: tot }, 15000);
    if (!r || typeof r !== 'object' || !Array.isArray(r.dagen)) return { status: 503, j: { ok: false, fout: 'rooster niet te lezen' } };
    return { status: 200, j: { ok: true, feeds: r.feeds || [], dagen: r.dagen } };
  }
  if (actie === 'pakjes') {
    if (!pakjes || typeof pakjes.lijst !== 'function') return { status: 404, j: { ok: false, fout: 'Pakjes zit niet in deze versie van de pod' } };
    const u = pakjes.lijst(pakjesGekocht(), pakjesOnderwerpen);
    if (!u || u.status !== 200 || !u.body) return { status: 503, j: { ok: false, fout: 'Pakjes kon de lijst niet lezen' } };
    return { status: 200, j: require(path.join(__dirname, 'pakjes.js')).kaal(u.body) };
  }
  if (actie === 'facturen') {
    if (String(d.opdracht || '') === 'aansluiting') return finAansluiting(d);   // wv1864: aansluiting bank ↔ inkoopfacturen (fin-reconcile.js)
    if (!facturenRoutes || typeof facturenRoutes.lees !== 'function') return { status: 404, j: { ok: false, fout: 'Facturen zit niet in deze versie van de pod' } };
    const socev = socevAgentSleutelOk(d.secret);
    return facturenRoutes.lees(facturenOpen(), d, { wie: socev ? 'socev' : 'machinekamer' });
  }
  return { status: 404, j: { ok: false, fout: 'onbekende smalle route' } };
}
// wv740: Socev (SOCEV_AGENT_SLEUTEL) en de machinekamer (API_SECRET) hebben elk een eigen uurteller per route. 22-10 08:19 liep de
// gedeelde bankteller vol doordat de machinekamer tijdens een AI-ronde elke 15 s 'archief' peilde; tot ± 09:05 had elke bankvraag
// van Socev een 429 gekregen. Nu kan de machinekamer alleen zijn eigen teller opmaken. De grens per teller blijft SMAL_GRENS.
function smalTel(actie, socev, nu, klasse) {
  const k = klasse ? actie + '|' + klasse : (socev ? actie : actie + '|mk');   // wv1030: een eigen teller per beurtpas-sessie
  const lijst = (smalTellers[k] = (smalTellers[k] || []).filter(function (t) { return nu - t < 3600000; }));
  if (lijst.length >= SMAL_GRENS[actie]) return false;
  lijst.push(nu);
  return true;
}
// ── wv4759: /smal/publiceer en /smal/publiceer/intrekken — Socev zet op Davids vraag zelf een pagina openbaar (docs-delen.js) ──
// WAAROM. David 11-12-2026: "JIJ doet het … zorg dat je het zelf ook kunt doen." Eén keer aan via de registerrij socev-publiceert
// (toestemmingenregister, Davids vingerafdruk); daarna nooit meer een vraag per pagina.
// WIE. Met SOCEV_AGENT_SLEUTEL alleen binnen een lopende hoofdkanaalbeurt die David zelf startte (getypt of ingesproken bericht, of de
// telefoon/auto): d.beurt = SOCEV_BEURT van die beurt. Geen heartbeat, nachtronde, agent of knop-/doorgeefbeurt. De machinekamer
// (API_SECRET) mag ook. Een beurtpas-sessie nooit. DEKT NIET: een ander socev-proces dat tijdens Davids beurt diens beurt-id kent.
const PUBLICEER_RIJ = 'socev-publiceert';
const PUBLICEER_REGISTER = process.env.PUBLICEER_REGISTER || '/opt/data/mk-scripts/toestemmingen.json';
function publiceerRijAan() {
  try { const r = JSON.parse(require('fs').readFileSync(PUBLICEER_REGISTER, 'utf8')); return !!(r && Array.isArray(r.rijen) && r.rijen.some(function (x) { return x && x.id === PUBLICEER_RIJ && x.status === 'aan'; })); }
  catch (e) { return false; }
}
// wv4778 (David 12-12: "IK ben de beurt begonnen"): ook een agent die Socev in zo'n beurt van David startte, en Socevs afweging van
// diens rapport ([AGENTRAPPORT]-beurt: /run van n8n met agent_job), publiceren. Herkomst: POST /agent met beurt = SOCEV_BEURT; de pod
// zet agentsReg[job].van_david alleen als die beurt op dat moment hier door de poort komt (ook een rapportbeurt of agent die zelf van
// David afstamt: Davids beurt → agent → rapport → nieuwe agent). Hooguit VAN_DAVID_MS na de start van de agent. DEKT NIET (zoals
// hierboven): een ander socev-proces dat het id van zo'n lopende agent of rapportbeurt kent.
const VAN_DAVID_MS = 24 * 3600 * 1000;
function agentVanDavid(job) {
  const reg = S.agentsReg;
  if (typeof job !== 'string' || !/^[0-9a-f]{16}$/.test(job) || !reg || !Object.hasOwn(reg, job)) return false;
  const a = reg[job];
  const nu = typeof S.nu === 'function' ? S.nu() : Date.now();
  return !!(a && a.van_david && typeof a.van_david.beurt === 'string' && typeof a.van_david.t === 'number' && nu - a.van_david.t < VAN_DAVID_MS);
}
function publiceerBeurtVanDavid(beurt) {
  if (typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return false;
  const j = jobs[beurt];
  if (!j || j.status !== 'running') return false;
  if (j.agent) return agentVanDavid(beurt);   // wv4778: de agent zelf (beurt = SOCEV_AGENT_RUN)
  if (j.agent_job) return agentVanDavid(j.agent_job);   // wv4778: Socevs afweging van het rapport van die agent
  if (!j.app || j.app.zelf) return false;
  return j.app.kanaal === 'hoofd' && (j.app.soort === 'bericht' || j.app.soort === 'tel');
}
// wv5297 (David 28-12-2026 08:19, vraag-id cf30dc70): een Ja (of een getypte Anders) onder een lampvraag van Socev in het hoofdkanaal telt voor
// /smal/homey/lamp ook als Davids eigen beurt. Alleen daar: publiceren, pc-klussen, lampflows en betalen houden publiceerBeurtVanDavid.
// app.knop zet alleen appKnop (nooit bij Nee, een eigen knop of een Voor jou-kaart); de vraagzin die David zag moet over lampen gaan.
const LAMP_VRAAG = /(^|[^\p{L}])(\p{L}*lamp(en|je|jes)?|licht(en|je|jes)?|\p{L}*verlichting|dim(men|t)?|gedimd|kerstboom)(?!\p{L})/iu;
function lampBeurtVanDavid(beurt) {
  if (publiceerBeurtVanDavid(beurt)) return true;
  if (typeof beurt !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(beurt) || !Object.hasOwn(jobs, beurt)) return false;
  const j = jobs[beurt];
  if (!j || j.status !== 'running' || j.agent || j.agent_job || !j.app || j.app.zelf || j.app.kanaal !== 'hoofd' || j.app.soort !== 'knop') return false;
  const k = j.app.knop;
  if (!k || typeof k.vraag !== 'string') return false;
  if (k.keuze === 'ja') return LAMP_VRAAG.test(k.vraag);
  return k.keuze === 'anders' && typeof j.app.anders === 'string' && (LAMP_VRAAG.test(k.vraag) || LAMP_VRAAG.test(j.app.anders));
}
async function smalPubliceer(actie, d, wie) {
  if (!docsDelen || typeof docsDelen.socevPubliceer !== 'function') return { status: 404, j: { ok: false, fout: 'publiceren zit niet in deze versie van de pod' } };
  if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag niet publiceren' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant; publiceren kan straks weer' } };
  if (!publiceerRijAan()) return { status: 403, j: { ok: false, uit: true, fout: 'zelf publiceren staat nog niet aan: David zet het één keer aan (toestemmingenregister, rij ' + PUBLICEER_RIJ + ')' } };
  if (!wie.mk && !publiceerBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'publiceren kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee, in een agent SOCEV_AGENT_RUN; de agent moet in Davids beurt gestart zijn met beurt = SOCEV_BEURT); nooit vanuit een nachtronde of heartbeat' } };
  const r = actie === 'publiceer' ? await docsDelen.socevPubliceer(d) : await docsDelen.socevIntrekken(d);
  return { status: r.status, j: r.j };
}
// ── wv4810: /smal/pc-klus en /smal/pc-klus/stand — Socev zet op Davids verzoek een klus klaar voor zijn werk-pc ──
// wv4815 (v2, David 14-12: "willekeurige Computer Use, net als Claude Desktop"): geen sitelijst meer; de pc bedient het hele bureaublad en de
// grenzen (laatste klik is van David, Stop, David aan de pc, geen terminals/wachtwoorden) zitten op de pc in socev_bureaublad.py.
// /smal/pc-klus/stop {id}: zet in/<id>.stop; de pc breekt de klus af (stoppen mag altijd, ook zonder David-beurt).
// Ontwerp: 01_Ontwikkeling/Socev-handen op de werk-pc - ontwerp (14-12-2026).md (Codex-review MOET 5). De wachtrij is de Syncthing-map
// /opt/data/pc-klussen (0700, alleen uid claude, gedeeld met alleen de werk-pc); de pod schrijft via mk-scripts/pc-klus/pc-klus.py (één
// uitvoering voor machinekamer en route; grenzen daar: 5 in de wacht, 3/uur, 10/dag). ZET alleen in een beurt die David zelf begon
// (publiceerBeurtVanDavid, zoals publiceren) of door de machinekamer; nooit met een beurtpas, nooit vanaf de reservekant. Opdracht ≤ 4000
// tekens wordt hier al geweigerd. STAND leest alleen.
// wv5018 (David 23-12: "dat jij toch ook dingen kan doen als hij vergrendeld staat"): naast opdracht (scherm, wacht tot David ontgrendelt) ook
// openen (vaultpad van een document/pdf/plaatje) of groot (tekst, wordt een Word-document met grote letters): dat kan achter het slotscherm.
// vanaf/tot = ISO-tijd (hooguit 7 dagen). De uitslag zet pcKlusTik zelf in de app (één bericht per klus, in plaats van een wachtende agent).
// wv5435 (David 31-12-2026 08:36: "eerst een plan voorlegt wat je exact doet op mijn pc, en pas als ik dat plan goed keur mag je exact DIE dingen doen"):
// opdracht (schermklus) bestaat niet meer; /smal/pc-klus/plan {plan: {…}} legt een plan vast en zet de kaart. Davids Ja = een passkey-handtekening over de
// vingerafdruk van dat plan (uitdaging in volgend-apparaat.js); pcPlan.ja toetst kaart = plan, geeft het bewijs aan pc-klus.py vrijgeven (toetst de
// handtekening zelf) en pas dan staat er iets in de map van de pc. De pc toetst opnieuw en vraagt een klik op Start.
const PC_KLUS_SCRIPT = process.env.PC_KLUS_SCRIPT || '/opt/data/mk-scripts/pc-klus/pc-klus.py';
async function smalPcKlus(actie, d, wie) {
  if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag geen pc-klus' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant; pc-klussen kunnen straks weer' } };
  const env = { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8' };
  let args, invoer = '';
  const idFout = { status: 400, j: { ok: false, fout: 'id heeft de vorm k<12 cijfers><4 hex>' } };
  const goedId = function (x) { return typeof x === 'string' && /^k\d{12}[0-9a-f]{4}$/.test(x); };
  if (actie === 'pc-klus/stand') {
    args = [PC_KLUS_SCRIPT, 'stand'];
    if (d.id !== undefined) { if (!goedId(d.id)) return idFout; args.push('--id', d.id); }
  } else if (actie === 'pc-klus/stop') {
    if (!goedId(d.id)) return idFout;
    args = [PC_KLUS_SCRIPT, 'stop', '--id', d.id, '--door', wie.mk ? 'machinekamer' : 'socev'];
  } else if (actie === 'pc-klus/plan') {
    if (!wie.mk && !publiceerBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'een plan voor zijn werk-pc kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee, in een agent SOCEV_AGENT_RUN)' } };
    return pcPlanLegVoor(d.plan, wie.mk ? 'machinekamer' : 'socev');
  } else {
    if (!wie.mk && !publiceerBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'een pc-klus kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee, in een agent SOCEV_AGENT_RUN); nooit vanuit een nachtronde, mail of rapport' } };
    const soorten = ['opdracht', 'openen', 'groot'].filter(function (x) { return typeof d[x] === 'string' && d[x].trim(); });
    if (soorten.length !== 1) return { status: 400, j: { ok: false, fout: soorten.length ? 'kies één: opdracht, openen of groot' : 'opdracht ontbreekt (of openen = vaultpad, of groot = tekst)' } };
    for (const x of ['openen', 'groot', 'vanaf', 'tot']) if (d[x] !== undefined && (typeof d[x] !== 'string' || d[x].length > 400)) return { status: 400, j: { ok: false, fout: x + ' = tekst van hooguit 400 tekens' } };
    if (soorten[0] === 'opdracht') return { status: 403, j: { ok: false, fout: 'een klus op het scherm kan alleen met een plan dat David vooraf goedkeurt: /smal/pc-klus/plan (skill werk-pc). Zoek eerst een weg zonder zijn pc' } };
    args = [PC_KLUS_SCRIPT, 'zet', '--json'];
    invoer = JSON.stringify({ [soorten[0]]: d[soorten[0]], vanaf: d.vanaf || undefined, tot: d.tot || undefined, door: wie.mk ? 'machinekamer' : 'socev' });
  }
  const r = await smalKind('python3', args, invoer, 30000, env);
  let j = null; try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
  if (!j || typeof j !== 'object') return { status: 503, j: { ok: false, fout: 'pc-klus.py gaf geen antwoord (code ' + r.code + ')' } };
  const st = j.ok ? 200 : (Number.isInteger(j.status) && j.status >= 400 && j.status < 600 ? j.status : 400);
  if (!j.ok) delete j.status;
  return { status: st, j: j };
}
// ── wv5435: plan voorleggen, Ja, Nee ──
async function pcPlanScript(args, invoer) {
  const r = await smalKind('python3', [PC_KLUS_SCRIPT].concat(args), invoer || '', 30000, { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8' });
  let j = null; try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
  return j && typeof j === 'object' ? j : { ok: false, status: 503, fout: 'pc-klus.py gaf geen antwoord (code ' + r.code + ')' };
}
// De kaart moet letterlijk het plan zijn: titel, waarom en alle regels.
function pcPlanGelijk(p, kaart) {
  return !!p && !!kaart && p.titel === kaart.titel && p.waarom === kaart.waarom && JSON.stringify(p.stappen) === JSON.stringify(kaart.stappen);
}
async function pcPlanLegVoor(plan, door) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { status: 400, j: { ok: false, fout: 'plan = object met titel, waarom, programmas, sites, mappen, soorten, stappen, verandert, niet, minuten' } };
  const j = await pcPlanScript(['plan', '--json'], JSON.stringify(Object.assign({}, plan, { door: door })));
  if (!j.ok) { const st = Number.isInteger(j.status) && j.status >= 400 && j.status < 600 ? j.status : 400; delete j.status; return { status: st, j: j }; }
  let fout = null;
  try {
    const r = await appSbRpc('mk_voor_jou_zet', { p: { sleutel: 'pc-plan-' + j.id, soort: 'besluit', titel: j.kaart.titel, waarom: j.kaart.waarom, stappen: j.kaart.stappen, waar: 'overal', duur_min: 2, volgorde: 20,
      door: door === 'socev' ? 'socev' : 'beheer', herkomst: { module: 'pc-plan', pc_plan: { id: j.id, vinger: j.vinger, door: door }, groep: 'todo', vraag_reden: 'groot' } } });
    if (!pcPlanGelijk(r, j.kaart)) fout = 'de kaart kwam niet letterlijk zo in de lijst (een woord lijkt op een sleutel?)';
  } catch (e) { fout = String(e && e.message || e).slice(0, 200); }
  if (appStaat) appStaat.vjCache = null;
  if (fout) { await pcPlanScript(['afwijzen', '--id', j.id]); logError('pc-plan', new Error(fout)); return { status: 502, j: { ok: false, fout: 'het plan staat er niet: ' + fout } }; }
  schrijfLog(S.nu() + ' pc-plan ' + velden({ id: j.id, door: door, stap: 'voorgelegd' }));
  return { status: 200, j: { ok: true, id: j.id, verloopt: j.verloopt, zeg: 'Het plan staat in Voor jou; er gebeurt niets tot je Ja zegt en op je werk-pc op Start klikt.' } };
}
const pcPlan = {
  van: function (p) {
    const x = p && p.herkomst && typeof p.herkomst === 'object' ? p.herkomst.pc_plan : null;
    return x && typeof x === 'object' && p.sleutel === 'pc-plan-' + x.id && /^k\d{12}[0-9a-f]{4}$/.test(String(x.id)) && /^[0-9a-f]{64}$/.test(String(x.vinger)) ? { id: x.id, vinger: x.vinger, door: x.door === 'socev' ? 'socev' : 'machinekamer' } : null;
  },
  // bewijs = de handtekening van precies deze druk (sessie, zie appPasskeyBevestig). {ok} of {ok: false, fout}
  ja: async function (p, bewijs) {
    const x = pcPlan.van(p);
    if (!x || !bewijs || bewijs.vinger !== x.vinger) return { ok: false, fout: 'dit Ja hoort niet bij dit plan; probeer het opnieuw' };
    const t = await pcPlanScript(['toon', '--id', x.id]);
    if (!t.ok) return t;
    if (t.vinger !== x.vinger || !pcPlanGelijk(p, t.kaart)) { logError('pc-plan', new Error('kaart en plan verschillen: ' + x.id)); return { ok: false, fout: 'de tekst op de kaart is niet meer gelijk aan het plan; er is niets doorgegeven. Socev maakt een nieuw plan' }; }
    const r = await pcPlanScript(['vrijgeven', '--id', x.id], JSON.stringify(bewijs.antwoord));
    schrijfLog(S.nu() + ' pc-plan ' + velden({ id: x.id, stap: r.ok ? 'vrijgegeven' : 'geweigerd', fout: r.ok ? undefined : String(r.fout).slice(0, 120) }));
    return r;
  },
  nee: async function (p) { const x = pcPlan.van(p); return x ? pcPlanScript(['afwijzen', '--id', x.id]) : { ok: false }; }
};
// ── wv5336: /smal/outlook — Outlook op Davids werk-pc (skill outlook-bediening) ──
// WAAROM. David 29-12-2026: "vervelend dat jij geen bijlagen kan lezen, en dat jij geen mails kan klaarzetten in Outlook namens mij".
// opdracht zoek | lees | bijlage | concept zet een verzoek in dezelfde wachtrij als pc-klus (mk-scripts/pc-klus/pc-outlook.py); de klassieke
// Outlook op de pc voert het onzichtbaar uit. opdracht stand haalt de uitslag op, met de bestanden als base64. Zelfde poort als pc-klus: alleen in
// een beurt die David zelf begon, of de machinekamer; nooit een beurtpas. Concept vraagt bovendien registerrij outlook-concept (het script leest
// hem per aanroep). VERSTUREN BESTAAT NIET, ook niet op de pc. Leeslog zonder zoekwoord, onderwerp of namen.
const PC_OUTLOOK_SCRIPT = process.env.PC_OUTLOOK_SCRIPT || '/opt/data/mk-scripts/pc-klus/pc-outlook.py';
const PC_OUTLOOK_REG = process.env.PC_OUTLOOK_REG || '/opt/data/pc-klus-pod/outlook';
const PC_OUTLOOK_VELDEN = ['woorden', 'van', 'onderwerp', 'vanaf', 'tot', 'met_bijlage', 'ref', 'naam', 'vorm', 'aan', 'cc', 'bcc', 'tekst', 'html', 'handtekening', 'bijlagen', 'opnieuw'];
const pcEnv = function () {
  const env = { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8' };
  for (const n of ['PC_KLUS_MAP', 'PC_OUTLOOK_REG', 'PUBLICEER_REGISTER']) if (process.env[n]) env[n] = process.env[n];
  return env;
};
async function smalOutlook(d, wie) {
  if (wie.pas) return { status: 403, j: { ok: false, fout: 'deze beurt mag niet bij Outlook' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant; Outlook kan straks weer' } };
  if (!wie.mk && !publiceerBeurtVanDavid(d.beurt)) return { status: 403, j: { ok: false, fout: 'Outlook kan alleen in een gesprek dat David zelf begon (geef beurt = SOCEV_BEURT mee, in een agent SOCEV_AGENT_RUN); nooit vanuit een nachtronde, mail of rapport' } };
  let args, invoer = '';
  if (d.opdracht === 'stand') {
    if (typeof d.id !== 'string' || !/^o\d{12}[0-9a-f]{4}$/.test(d.id)) return { status: 400, j: { ok: false, fout: 'id heeft de vorm o<12 cijfers><4 hex>' } };
    args = [PC_OUTLOOK_SCRIPT, 'stand', '--haal', '--id', d.id];
  } else if (['zoek', 'lees', 'bijlage', 'concept'].indexOf(d.opdracht) !== -1) {
    const o = { soort: d.opdracht, door: wie.mk ? 'machinekamer' : 'socev' };
    for (const v of PC_OUTLOOK_VELDEN) if (d[v] !== undefined) o[v] = d[v];
    args = [PC_OUTLOOK_SCRIPT, 'zet']; invoer = JSON.stringify(o);
  } else return { status: 400, j: { ok: false, fout: 'opdracht = zoek, lees, bijlage, concept of stand' } };
  const r = await smalKind('python3', args, invoer, 60000, pcEnv());
  let j = null; try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
  if (!j || typeof j !== 'object') return { status: 503, j: { ok: false, fout: 'pc-outlook.py gaf geen antwoord (code ' + r.code + ')' } };
  if (d.opdracht !== 'stand') schrijfLog(S.nu() + ' outlook-pc ' + velden({ opdracht: d.opdracht, ok: !!j.ok, wie: wie.mk ? 'mk' : 'socev' }));
  if (!j.ok) { const st = Number.isInteger(j.status) && j.status >= 400 && j.status < 600 ? j.status : 400; delete j.status; return { status: st, j: j }; }
  if (Array.isArray(j.bestanden)) {
    const map = path.join(PC_OUTLOOK_REG, String(j.id));
    j.inhoud = j.bestanden.filter(function (p) { return path.dirname(String(p)) === map; }).map(function (p) { return { naam: path.basename(p), base64: require('fs').readFileSync(p).toString('base64') }; });
    delete j.bestanden;
  }
  return { status: 200, j: j };
}
// Een opdracht die niemand meer ophaalde (de pc stond uit): één bericht als hij alsnog klaar of vervallen is. Zelfde regels als pcKlusTik.
const pcOutlookStaat = { reg: null, over: false, bezig: false };
async function pcOutlookTik(uurNu) {
  if (pcOutlookStaat.bezig || !rolPrimair()) return 0;
  const fs = require('fs');
  let reg; try { reg = fs.statSync(PC_OUTLOOK_REG).mtimeMs; } catch (e) { return 0; }
  if (!pcOutlookStaat.over && reg === pcOutlookStaat.reg) return 0;
  pcOutlookStaat.bezig = true;
  let gemeld = 0;
  try {
    const r = await smalKind('python3', [PC_OUTLOOK_SCRIPT, 'meld'], '', 30000, pcEnv());
    let j = null; try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
    if (!j || !j.ok || !Array.isArray(j.klussen)) { pcOutlookStaat.over = true; return 0; }
    const uur = uurNu === undefined ? Number(new Intl.DateTimeFormat('nl-NL', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(new Date())) : uurNu;
    const nacht = uur >= 23 || uur < 7;
    pcOutlookStaat.over = j.open > 0;
    for (const k of j.klussen) {
      if (!/^o\d{12}[0-9a-f]{4}$/.test(String(k.id))) continue;
      if (nacht) { pcOutlookStaat.over = true; continue; }
      const b = await S.berichtIntern({ kanaal: 'hoofd', bron: 'pc-klus', klasse: 'normaal', soort: 'antwoord', tekst: String(k.tekst), sleutel: 'pc-outlook-' + k.id + '-' + k.status });
      if (!b || b.status !== 200) { pcOutlookStaat.over = true; logError('pc-outlook-meld', new Error('bericht niet geplaatst (' + (b && b.status) + ')')); continue; }
      const g = await smalKind('python3', [PC_OUTLOOK_SCRIPT, 'gemeld', '--id', k.id], '', 30000, pcEnv());
      if (g.code !== 0) pcOutlookStaat.over = true;
      gemeld++;
    }
    pcOutlookStaat.reg = reg;
  } finally { pcOutlookStaat.bezig = false; }
  return gemeld;
}
// wv5018: uitslag van een pc-klus van Socev naar David (hoofdkanaal), één keer per klus. Elke minuut, maar het script draait alleen als er een
// klus open staat of het register veranderde. Een document dat openstaat (hij ziet het zelf)
// en alles wat 's nachts (23–07) lukt: zonder seintje; niet gelukt 's nachts: wacht tot 07:00.
const PC_KLUS_IN = process.env.PC_KLUS_IN || '/opt/data/pc-klussen/in';
const PC_KLUS_REG = process.env.PC_KLUS_REG || '/opt/data/pc-klus-pod/klussen';
const pcKlusStaat = { reg: null, over: false, bezig: false };
function pcKlusTekst(k) {
  const t = String(k.samenvatting || '').trim();
  if (k.status === 'klaar') return (t || 'Je klus op de werk-pc is klaar.') + (k.laatste_klik ? '\n\nDe laatste klik doe jij: ' + k.laatste_klik : '');
  return 'Je klus op de werk-pc is niet gelukt. ' + t;
}
async function pcKlusTik(uurNu) {
  if (pcKlusStaat.bezig || !rolPrimair()) return 0;
  const fs = require('fs');
  let open = false, reg = null;
  try { open = fs.readdirSync(PC_KLUS_IN).some(function (n) { return /\.json$/.test(n); }); } catch (e) {}
  // ook uit/ volgen: een klus die als 'onbekend' afliep, kan later toch een uitslag krijgen (Codex wv5018 MOET 2)
  const stempel = function () { let u = 0; try { u = fs.statSync(path.join(PC_KLUS_IN, '..', 'uit')).mtimeMs; } catch (e) {} return fs.statSync(PC_KLUS_REG).mtimeMs + '/' + u; };
  try { reg = stempel(); } catch (e) { return 0; }
  if (!open && !pcKlusStaat.over && reg === pcKlusStaat.reg) return 0;
  pcKlusStaat.bezig = true;
  let gemeld = 0;
  try {
    const env = { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C.UTF-8' };
    const r = await smalKind('python3', [PC_KLUS_SCRIPT, 'meld'], '', 30000, env);
    let j = null; try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) {}
    if (!j || !j.ok || !Array.isArray(j.klussen)) return 0;
    const uur = uurNu === undefined ? Number(new Intl.DateTimeFormat('nl-NL', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(new Date())) : uurNu;
    const nacht = uur >= 23 || uur < 7;
    pcKlusStaat.over = j.open > 0;   // wv5435: een voorgelegd plan verloopt op de klok
    for (const id of Array.isArray(j.kaart_weg) ? j.kaart_weg : []) {   // verlopen of afgewezen plan: kaart weg
      if (!/^k\d{12}[0-9a-f]{4}$/.test(String(id))) continue;
      try {
        for (const van of ['open', 'later']) await appSbRpc('mk_voor_jou_status', { p_sleutel: 'pc-plan-' + id, p_van: van, p_naar: 'vervallen', p_door: 'socev', p_bewijs: 'Het plan verliep zonder antwoord of is ingetrokken; er is niets gebeurd.', p_later_tot: null });
        if (appStaat) appStaat.vjCache = null;
        await smalKind('python3', [PC_KLUS_SCRIPT, 'gemeld', '--id', id, '--kaart-weg'], '', 30000, env);
      } catch (e) { pcKlusStaat.over = true; logError('pc-plan', e); }
    }
    for (const k of j.klussen) {
      if (!/^k\d{12}[0-9a-f]{4}$/.test(String(k.id))) continue;
      if (nacht && k.status !== 'klaar') { pcKlusStaat.over = true; continue; }
      const b = await S.berichtIntern({ kanaal: k.door === 'machinekamer' ? 'machinekamer' : 'hoofd', bron: 'pc-klus', klasse: 'normaal', soort: nacht || (k.status === 'klaar' && k.soort === 'openen') ? 'archief' : 'antwoord', tekst: pcKlusTekst(k), sleutel: 'pc-klus-' + k.id + '-' + k.status });
      if (!b || b.status !== 200) { pcKlusStaat.over = true; logError('pc-klus-meld', new Error('bericht niet geplaatst (' + (b && b.status) + ')')); continue; }
      const g = await smalKind('python3', [PC_KLUS_SCRIPT, 'gemeld', '--id', k.id], '', 30000, env);
      if (g.code !== 0) pcKlusStaat.over = true;
      gemeld++;
    }
    try { const na = stempel(); if (na === reg) pcKlusStaat.reg = na; } catch (e) {}
  } finally { pcKlusStaat.bezig = false; }
  return gemeld;
}
if (SERVER_ECHT === true) setInterval(function () { pcKlusTik().catch(function (e) { logError('pc-klus-meld', e); }); pcOutlookTik().catch(function (e) { logError('pc-outlook-meld', e); }); }, 60000).unref();
function smalRoute(req, res) {
  const actie = reqPath(req).slice('/smal/'.length);
  res._log = { smal: actie };
  readBody(req, async function (d) {
    const stuur = function (st, j) { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (!d) return stuur(400, { ok: false, fout: 'bad json' });
    // wv1030: een beurtpas (SESSIE_ROUTES) opent alleen zijn eigen routes; de agent-sleutel opent die routes niet.
    const sleutelOk = smalSleutelOk(d.secret);
    const pas = sleutelOk ? null : beurtpasRoutes(d.secret, d.beurt);
    if (!sleutelOk && !pas) return stuur(401, { ok: false, fout: 'unauthorized' });
    if (!Object.hasOwn(SMAL_GRENS, actie)) return stuur(404, { ok: false, fout: 'onbekende smalle route' });
    const socev = sleutelOk && socevAgentSleutelOk(d.secret);
    if (SMAL_ALLEEN_PAS.has(actie) ? socev : !!pas) return stuur(403, { ok: false, fout: 'deze route opent niet met deze sleutel' });
    if (pas && !pas.routes.some(function (r) { return r === actie || r.indexOf(actie + ':') === 0; })) return stuur(403, { ok: false, fout: 'deze beurt mag ' + actie + ' niet' });
    if (pas) res._log.sessie = pas.sessie;
    if (!smalTel(actie, socev, Date.now(), pas ? pas.sessie : '')) return stuur(429, { ok: false, fout: 'te vaak dit uur (max ' + SMAL_GRENS[actie] + (socev ? '' : pas ? ', teller ' + pas.sessie : ', teller machinekamer') + ')' });
    try { const r = await smalActie(actie, d, { pas: pas, mk: sleutelOk && !socev }); res._log.status_smal = r.status; stuur(r.status, r.j); }
    catch (e) { logError('smal-' + actie, e); stuur(503, { ok: false, fout: 'route faalde: ' + String(e && e.message || e).slice(0, 200) }); }
  });
}
  return { smalDollar, smalEigenTarieven, smalRoute, smalSbQuery, smalZorgdataActie, smalPubliceer, publiceerBeurtVanDavid, smalPcKlus, pcPlan, pcKlusTik, smalOutlook, pcOutlookTik };
};
