'use strict';
// server-delen/onderweg-gesprek.js — uit server.js geknipt (regels 21520–21753 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CF_ACCOUNT, TEL_TTL_MS, TEL_WACHT_MAX_S, appGeminiStem, appKort, appRolOk, appSpreektekst, appStaat, appTeller, appVandaag, appYmdPlus, crypto, jobs, logError, telBeurtStart, telRij, telRijBewaar, telSessieOk, telSoort, telStaat, telStuur, telUit, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): routeAntwoord, TEL_SNEL_PER_DAG, TEL_SNEL_PER_UUR, TEL_SNEL_VRAAG_MAX, zoekSnelVoer, telNaSnel, telSnelApparaat, telSnelKan, snelBeurt, snelProbeer, telSnelstemAan, telTussenNu, telTussenStart
// ── wv3878 (opzet Fable "Onderweg — opzet door Fable" § 6 stap 2, David Ja 22-11 14:35; ontwerp + review: bouwplan Onderweg
// § "Onderweg 6.2 — stap 2"). Toets: test/tel-poort.sh § 8w. Geen nieuw /tel-pad (tunnel en Access laten er maar vijf door).
//
// 1. Agendaregel: GET /tel/uit?lijst=agenda = wat er vandaag nog in je agenda staat, uit dezelfde bron als Vandaag in de app (appVandaag:
//    het lees-luik van AI - Agenda-Wachter API, live, 3 min bewaard; gemeten 22-11 ± 1 s). Niet de spiegel in de databank: die wordt maar
//    één keer per nacht bijgewerkt (gemeten 22-11 18:20: laatst gezien 21-11 02:30, één afspraak minder dan live). Geen Socev-beurt.
//    Onderweg rekent de regel "Straks 9:00 … · daarna …" zelf uit begin/eind (blijft kloppen tussen twee keer lezen); de pod geeft de
//    voorleeszin. lijst=agendastem = die zin met de pod-stem; bij lijst=agenda alvast gemaakt (vooruit), zodat "lees mijn dag voor"
//    meteen speelt. 40 echte stemaanroepen per dag (ook vooruit), in het geheugen per zin (sha). Titels alleen in het antwoord, nooit
//    in een log. Alleen lezen: geen vragen.json, kaart, chat_log of beurt.
// 2. Eén microfoon: POST /tel/beurt met X-Tel-Kies: 1 (alleen Onderweg; zie telBeurt). Na Whisper eerst Zoek snel; alleen een echt
//    antwoord (soort antwoord, dus met bron en natoets) komt als snel item terug. Niets gevonden, een handeling, een fout, Zoek snel uit/bezig/vol of
//    een vraag > 200 tekens = dezelfde gewone Socev-beurt als zonder kop (het item houdt zijn plek en krijgt de job-id). Een misser komt
//    niet in het app-log en niet als systeemregel bij Socev (zoekSnelVoer stilBijMis). Telt als gewone vraag (tel-beurt), plus de
//    Zoek snel-tellers als Zoek snel geprobeerd wordt.
const TEL_AGENDA_PER_UUR = 120;
const TEL_AGENDA_MAX = 8;
const TEL_AGENDA_TITEL = 80;
const TEL_AGENDASTEM_PER_DAG = 40;   // een dagzin ± 300 tekens ± 20 s ± $0,005: hooguit ± $0,20 per dag
appStaat.tellers['tel-agenda'] = []; appStaat.tellers['tel-agendastem'] = [];
telStaat.agendastem = { wav: {}, bezig: {} };
// Lokale tijd (Europe/Amsterdam) op dag ymd om klok HH:MM, als ms. Twee stappen: de verschuiving op het eerste antwoord opnieuw meten,
// anders rekent hij op de dag van de klokwissel vroege tijden een uur verkeerd (Codex MOET 2; toets 29-3 en 25-10).
function telLokaalMs(ymd, hhmm) {
  const gok = Date.parse(ymd + 'T' + hhmm + ':00Z');
  if (!Number.isFinite(gok)) return null;
  const verschil = function (t) { const d = Date.parse(new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).replace(' ', 'T') + 'Z'); return Number.isFinite(d) ? d - t : null; };
  const v1 = verschil(gok);
  if (v1 === null) return null;
  const v2 = verschil(gok - v1);
  return v2 === null ? null : gok - v2;
}
// De afspraken van vandaag die nog niet voorbij zijn, en de eerste drie van morgen. begin/eind in ms (eind null = onbekend: blijft staan).
function telAgendaItems(d, nu) {
  const morgen = d.morgen, middernacht = telLokaalMs(morgen, '00:00'), overmorgen = telLokaalMs(appYmdPlus(morgen, 1), '00:00');
  const vorm = function (x, dag, eindDag) {
    const titel = appKort(String(x.titel || '(zonder titel)').replace(/\s+/g, ' ').trim(), TEL_AGENDA_TITEL);
    if (x.hele_dag) return { titel: titel, hele_dag: true, begin: telLokaalMs(dag, '00:00'), eind: eindDag, van: null, tot: null };
    const b = Date.parse(x.start);
    // tot "00:00" = eindigt om middernacht (appAfspraken rekent de dag van einde − 1 ms); tot null = loopt door na vandaag
    const e = x.tot && x.tot !== '00:00' ? telLokaalMs(dag, x.tot) : eindDag;
    return { titel: titel, hele_dag: false, begin: Number.isFinite(b) ? b : null, eind: e, van: x.van || null, tot: x.tot && x.tot !== '00:00' ? x.tot : null };
  };
  const ag = d.agenda || {};
  const nog = (Array.isArray(ag.vandaag) ? ag.vandaag : []).map(function (x) { return vorm(x, d.vandaag, middernacht); })
    .filter(function (x) { return x.eind === null || x.eind > nu; }).slice(0, TEL_AGENDA_MAX);
  const mo = (Array.isArray(ag.morgen) ? ag.morgen : []).map(function (x) { return vorm(x, morgen, overmorgen); }).slice(0, 3);
  return { nog: nog, morgen: mo };
}
// De voorleeszin ("lees mijn dag voor"). Hangt alleen van nu af via wat er al begonnen of voorbij is: dezelfde zin tot de volgende
// afspraak begint of eindigt (dan blijft de stem bewaard).
function telAgendaZin(a, nu, onvolledig) {
  const delen = [];
  a.nog.filter(function (x) { return !x.hele_dag; }).forEach(function (x) {
    if (x.begin !== null && x.begin <= nu) delen.push('Nu: ' + x.titel + (x.tot ? ', tot ' + x.tot : '') + '.');
    else delen.push('Om ' + (x.van || '') + ': ' + x.titel + '.');
  });
  const hele = a.nog.filter(function (x) { return x.hele_dag; });
  if (hele.length) delen.push('Hele dag: ' + hele.map(function (x) { return x.titel; }).join(', ') + '.');
  let s;
  if (delen.length) s = 'Vandaag nog in je agenda.\n' + delen.join('\n');
  else {
    s = 'Vandaag staat er niets meer in je agenda.';
    const m = a.morgen.find(function (x) { return !x.hele_dag && x.van; }), mh = a.morgen.find(function (x) { return x.hele_dag; });
    s += m ? '\nMorgen om ' + m.van + ': ' + m.titel + '.' : mh ? '\nMorgen hele dag: ' + mh.titel + '.' : '\nMorgen ook nog niets.';
  }
  if (onvolledig) s += '\nNiet alle agenda\'s waren te lezen.';
  return appSpreektekst(s);
}
async function telAgendaSloten(res, t, naam) {
  if (telSoort(t) !== 'onderweg') { telWeiger(res, 404, 'onbekend', naam + ': geen onderweg-sleutel'); return false; }
  if (!telSessieOk(t)) { telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (' + naam + ')'); return false; }
  if (!appTeller('tel-agenda', TEL_AGENDA_PER_UUR, 3600000)) { telWeiger(res, 429, 'te vaak dit uur', 'grens ' + naam); return false; }
  if (!(await appRolOk())) { telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (' + naam + ')'); return false; }
  return true;
}
async function telAgendaNu() {
  const d = await appVandaag();
  if (!d || !d.agenda) throw Object.assign(new Error('agenda niet te lezen'), { leeg: true });   // appVandaag logde de oorzaak al
  const nu = Date.now(), a = telAgendaItems(d, nu);
  const onvolledig = (Array.isArray(d.fouten) ? d.fouten : []).some(function (f) { return /agenda/i.test(String(f)); });
  const zin = telAgendaZin(a, nu, onvolledig);
  return { d: d, a: a, zin: zin, sha: crypto.createHash('sha256').update(zin).digest('hex').slice(0, 16), onvolledig: onvolledig };
}
// De stem van één zin: bewaard (hooguit 6), of één aanroep tegelijk per zin; elke echte aanroep telt (ook vooruit).
function telAgendaStemMaak(zin, sha) {
  const AST = telStaat.agendastem;
  if (AST.wav[sha]) return Promise.resolve(AST.wav[sha]);
  if (AST.bezig[sha]) return AST.bezig[sha];
  if (!process.env.GEMINI_API_KEY_AUTO) return Promise.reject(Object.assign(new Error('geen gemini-sleutel'), { status: 503, zin: 'voorlezen staat nu niet aan op de pod' }));
  if (!appTeller('tel-agendastem', TEL_AGENDASTEM_PER_DAG, 86400000)) return Promise.reject(Object.assign(new Error('grens dag'), { status: 429, zin: 'genoeg voorgelezen voor vandaag' }));
  let tm = null;
  const p = Promise.race([appGeminiStem(zin, {}), new Promise(function (_, nee) { tm = setTimeout(function () { nee(Object.assign(new Error('duurde te lang'), { traag: true })); }, TEL_WACHT_MAX_S * 1000); })])
    .then(function (wav) {
      const ks = Object.keys(AST.wav);
      if (ks.length >= 6) delete AST.wav[ks[0]];
      AST.wav[sha] = wav;
      return wav;
    })
    .finally(function () { clearTimeout(tm); delete AST.bezig[sha]; });
  AST.bezig[sha] = p;
  return p;
}
async function telAgendaLijst(req, res, t) {
  if (!(await telAgendaSloten(res, t, 'agenda'))) return;
  let x;
  try { x = await telAgendaNu(); } catch (e) { if (!(e && e.leeg)) logError('tel-agenda', e); return telWeiger(res, 503, 'je agenda is nu niet te lezen', 'agenda lezen'); }
  const AST = telStaat.agendastem;
  if (!AST.wav[x.sha]) telAgendaStemMaak(x.zin, x.sha).catch(function (e) { if (!(e && (e.traag || e.status))) logError('tel-agendastem', e); });   // vooruit
  const stem = AST.wav[x.sha] ? 'klaar' : AST.bezig[x.sha] ? 'bezig' : 'nee';
  res._tel.stil = true;   // Onderweg leest hem bij openen en elke paar minuten; alleen weigeringen in het auditlog (titels nooit)
  telStuur(res, 200, { ok: true, vandaag: x.d.vandaag, nu: Date.now(), items: x.a.nog, morgen: x.a.morgen, zin: x.zin, stem: stem,
    onvolledig: x.onvolledig, bijgewerkt: new Date(x.d.op).toISOString() });
}
// wv4644 (David 7-12 "een aparte pagina voor de kentekens ... kenteken, auto, 0 tot 100 en de waarde"): de laatst gespotte
// kentekens voor de Kentekens-pagina van Onderweg. Bron = D1 `kentekens` (Worker kentekens.socev.dev): tabel opvraging = elke
// opvraging van de Socev Kenteken-knop (via spraak), met de catalogusprijs uit plate (RDW kent geen dagwaarde). Alleen lezen;
// per kenteken de laatste keer, nieuwste eerst. 60 s bewaard. Namen en streepjes zoals de Worker ze uitspreekt (autoNaam/streepjes).
const TEL_KENTEKEN_DB = process.env.KENTEKENS_D1 || '95bdd128-69ad-4113-91a7-db268e2d2a22';
const TEL_KENTEKEN_MAX = 60, TEL_KENTEKEN_PER_UUR = 120, TEL_KENTEKEN_BEWAAR_MS = 60000;
const TEL_KENTEKEN_SQL = "SELECT o.kenteken AS k, MAX(o.ts) AS ts, o.gevonden AS g, o.merk AS m, o.handelsbenaming AS h, " +
  "o.acceleratie_0_100 AS a, o.zekerheid AS z, p.catalogusprijs AS prijs FROM opvraging o LEFT JOIN plate p ON p.kenteken = o.kenteken " +
  "WHERE o.via = 'spraak' AND o.herkend = 1 AND o.kenteken IS NOT NULL GROUP BY o.kenteken ORDER BY ts DESC LIMIT ?1";
var telKentekenBewaard = null;   // { t, items }; var: de tel-poort-toets zet hem terug
async function telKentekenD1(sql, params) {
  const tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!tok) throw new Error('kentekens: geen cloudflare-token');
  const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + APP_CF_ACCOUNT + '/d1/database/' + TEL_KENTEKEN_DB + '/query', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql: sql, params: params || [] }), signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(function () { return null; });
  if (!r.ok || !j || !j.success || !Array.isArray(j.result) || !j.result[0] || !Array.isArray(j.result[0].results))
    throw new Error('kentekens http ' + r.status);
  return j.result[0].results;
}
// XX-99-99 enz. (de 14 RDW-patronen; anders zonder streepjes)
function telKentekenNet(k) {
  const s = String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 6) return s;
  const soort = s.split('').map(function (c) { return /\d/.test(c) ? 'C' : 'L'; }).join('');
  const P = { LLCCCC: [2, 2, 2], CCCCLL: [2, 2, 2], CCLLCC: [2, 2, 2], LLCCLL: [2, 2, 2], LLLLCC: [2, 2, 2], CCLLLL: [2, 2, 2],
    CCLLLC: [2, 3, 1], CLLLCC: [1, 3, 2], LLCCCL: [2, 3, 1], LCCCLL: [1, 3, 2], LLLCCL: [3, 2, 1], LCCLLL: [1, 2, 3],
    CLLCCC: [1, 2, 3], CCCLLC: [3, 2, 1] };
  const d = P[soort];
  if (!d) return s;
  return [s.slice(0, d[0]), s.slice(d[0], d[0] + d[1]), s.slice(d[0] + d[1])].join('-');
}
function telKentekenAuto(merk, hb) {
  const netjes = function (x) { return String(x || '').split(/(\s+|-|\/)/).map(function (w) { return /^[A-Za-z]{4,}$/.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w; }).join('').trim(); };
  const m = String(merk || '').trim();
  let h = String(hb || '').trim();
  for (const stuk of [m, m.replace(/[\s-]/g, ''), m.split(/[\s-]/)[0] || '']) {
    if (stuk.length >= 2 && h.toUpperCase().startsWith(stuk.toUpperCase())) { h = h.slice(stuk.length).replace(/^[\s-]+/, ''); break; }
  }
  return netjes([m, h].filter(Boolean).join(' ')) || null;
}
function telKentekenRij(r) {
  const getal = function (v) { const n = Number(v); return v === null || v === undefined || v === '' || !isFinite(n) ? null : n; };
  const a = getal(r.a), prijs = getal(r.prijs), t = Date.parse(String(r.ts || ''));
  return { kenteken: telKentekenNet(r.k).slice(0, 12), auto: r.g ? (telKentekenAuto(r.m, r.h) || '').slice(0, 60) || null : null,
    nul100: a !== null && a > 0 && a < 60 ? Math.round(a * 10) / 10 : null,
    zeker: ({ hoog: 'zeker', middel: 'schatting', laag: 'gok' })[String(r.z || '')] || null,
    prijs: prijs !== null && prijs > 0 ? Math.round(prijs) : null, t: isFinite(t) ? t : null, gevonden: !!r.g };
}
async function telKentekens(req, res, t) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'kentekens: geen onderweg-sleutel');
  if (!appTeller('tel-kentekens', TEL_KENTEKEN_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens kentekens');
  let items;
  const b = telKentekenBewaard;
  if (b && Date.now() - b.t < TEL_KENTEKEN_BEWAAR_MS) items = b.items;
  else {
    try { items = (await telKentekenD1(TEL_KENTEKEN_SQL, [TEL_KENTEKEN_MAX])).map(telKentekenRij); }
    catch (e) { logError('tel-kentekens', e); return telWeiger(res, 503, 'je kentekens zijn nu niet te lezen', 'kentekens lezen'); }
    telKentekenBewaard = { t: Date.now(), items: items };
  }
  if (res.headersSent) return;
  res._tel.stil = true;   // geen kentekens in het auditlog; alleen weigeringen
  telStuur(res, 200, { ok: true, nu: Date.now(), items: items });
}
async function telAgendaStem(req, res, t) {
  if (!(await telAgendaSloten(res, t, 'agendastem'))) return;
  let x, wav;
  try { x = await telAgendaNu(); } catch (e) { if (!(e && e.leeg)) logError('tel-agenda', e); return telWeiger(res, 503, 'je agenda is nu niet te lezen', 'agendastem lezen'); }
  try { wav = await telAgendaStemMaak(x.zin, x.sha); } catch (e) {
    if (e && e.status) return telWeiger(res, e.status, e.zin, 'agendastem ' + e.message);
    if (!(e && e.traag)) logError('tel-agendastem', e);
    return telWeiger(res, 503, 'inspreken lukte niet', 'agendastem gemini');
  }
  res._tel.reden = 'agendastem ' + x.a.nog.length;
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
  res.end(wav);
}
// Eén microfoon: mag Zoek snel het eerst proberen? Nee = meteen de gewone beurt (geen fout voor David).
function telKiesSnelMag(t, tekst) {
  const vraag = String(tekst).replace(/\s+/g, ' ').trim();
  if (vraag.length > S.TEL_SNEL_VRAAG_MAX || S.telSnelKan(t)) return false;
  return appTeller('tel-snel', S.TEL_SNEL_PER_UUR, 3600000) && appTeller('tel-sneldag', S.TEL_SNEL_PER_DAG, 86400000);
}
function telKiesStart(res, t, tekst, k) {
  const vraag = String(tekst).replace(/\s+/g, ' ').trim();
  const a = S.telSnelApparaat(t), zs = appStaat.zoekSnel = appStaat.zoekSnel || { ids: {}, bezig: {} };
  let id;
  do { id = crypto.randomBytes(8).toString('hex'); } while ((typeof jobs !== 'undefined' && jobs[id]) || telRij().some(function (y) { return y.id === id; }));
  zs.bezig[a.id] = true;
  k.kies = 'snel'; k.tekens_in = vraag.length;
  // snel: true zolang Zoek snel loopt (geen job: telOpruim geeft hem 90 s, Uit je rit telt hem niet)
  telRij().push({ id: id, vr: id, apparaat: t.id, soort: 'bezig', snel: true, t_start: Date.now(), tot: Date.now() + TEL_TTL_MS, k: k });
  telRijBewaar();
  res._tel.reden = 'kies ' + id;
  telStuur(res, 202, { ok: true, id: id, verstaan: String(tekst).slice(0, 600) });
  const vlug = S.telSnelstemAan && S.telSnelstemAan();
  if (vlug && k.s && S.telTussenStart) S.telTussenStart(t, { vr: id, tekst: tekst, na: TEL_KIES_TUSSEN_NA_MS });   // wv5215: een opname zonder zeker antwoord krijgt meteen een stem
  Promise.resolve().then(function () { return vlug ? telKiesVlug(a, id, t, tekst, vraag) : S.zoekSnelVoer(a, id, vraag, true, { stilBijMis: true }); })
    .then(function (r) {
      const j = r && r.status === 200 && r.j && r.j.ok ? r.j : null;
      if (j && j.soort === 'antwoord') return S.telNaSnel(id, j);
      return telKiesDoor(id, t, tekst, j ? String(j.soort || 'geen') : 'fout');
    }, function (e) { logError('tel-kies', e); return telKiesDoor(id, t, tekst, 'fout'); })
    .catch(function (e) { logError('tel-kies', e); S.telNaSnel(id, null); })
    .finally(function () { delete zs.bezig[a.id]; });
}
// wv5215: de snelle laag van wv5214 (vaste registers, zeker of niets, hooguit 1,5 s) in plaats van Zoek snel met een model (gemeten 26-12: helft 3,5 s, 14 van
// 133 fout, en bij een misser begon de gewone beurt 4 tot 8 s later). Zit die laag niet in deze pod, dan Zoek snel met een grens, en nooit voor een adres,
// telefoonnummer of mailadres (die waren fout). Zelfde uitkomstvorm als zoekSnelVoer.
const TEL_KIES_TUSSEN_NA_MS = 350, TEL_KIES_ZOEK_MS = 3500;
const TEL_CONTACT_RE = /\b(adres\w*|telefoon\w*|nummer\w*|mobiel\w*|mailadres\w*|e-?mail\w*|woont|wonen|bereik\w*)\b/i;
async function telKiesVlug(a, id, t, tekst, vraag) {
  const weg = typeof S.routeAntwoord === 'function' ? S.routeAntwoord(tekst) : null;   // wv5318: waar ben ik, hoe laat reed ik weg
  if (weg || typeof S.snelProbeer === 'function') {
    const r = weg || await S.snelProbeer('hoofd', tekst, {});
    if (!r || !r.tekst) { if (S.telTussenNu) S.telTussenNu(id); return null; }
    try { if (typeof S.snelBeurt === 'function') S.snelBeurt(a, 'hoofd', { tekst: '[AUTO] ' + tekst, ontvangen: Date.now(), soort: 'tel', tel: t.id }, r); } catch (e) { logError('tel-kies-log', e); }   // geschiedenis en wat de grote sessie moet weten
    return { status: 200, j: { ok: true, soort: 'antwoord', tekst: r.kaal || r.tekst } };
  }
  if (TEL_CONTACT_RE.test(vraag)) return null;
  let tm; const grens = new Promise(function (k) { tm = setTimeout(function () { k(null); }, TEL_KIES_ZOEK_MS); });
  return Promise.race([S.zoekSnelVoer(a, id, vraag, true, { stilBijMis: true }), grens]).finally(function () { clearTimeout(tm); });
}
// Zoek snel had niets: dezelfde vraag als gewone Socev-beurt; het wachtende item krijgt de job-id (Onderweg merkt niets).
async function telKiesDoor(id, t, tekst, waarom) {
  const x = telRij().find(function (y) { return y.id === id; });
  if (!x || x.soort !== 'bezig') return;   // al opgeruimd (90 s)
  if (telUit() || !(await appRolOk())) return S.telNaSnel(id, null);
  const st = await telBeurtStart(t, tekst, '', { midden: true });   // wv5215: een nieuwe vraag mag ook langs de middenweg (wv5214)
  const y = telRij().find(function (z) { return z.id === id; });
  if (!st.job_id) { logError('tel-kies', new Error('start ' + st.fout)); return S.telNaSnel(id, null); }
  if (!y || y.soort !== 'bezig') return;   // intussen opgeruimd; het antwoord staat dan alleen in de app
  y.id = st.job_id; y.snel = false;
  y.k = y.k || {}; y.k.kies = 'socev'; y.k.zoek = String(waarom).slice(0, 12);
  telRijBewaar();
}
// ── einde wv3878 ──
  return { telAgendaLijst, telAgendaStem, telKentekens, telKiesSnelMag, telKiesStart };
};
