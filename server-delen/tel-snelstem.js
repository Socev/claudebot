'use strict';
// server-delen/tel-snelstem.js — wv5215 (26-12-2026): in de auto meteen een stem, ook als het antwoord nog komt. Nieuw deel (geen knipsel); patroon: LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appSha, appSleutelMasker, appSpreektekst, appTeller, appWhisper, beurtStroom, crypto, fs, jobs, logError, path, telLuistert, telRij, telRijBewaar, telSoort, telStaat, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): TEL_DELEN_PER_DAG, appSpraakHint, beurtStappen, eindjesSql, openaiHulp
// ── wv5215 (David 26-12-2026 ± 16:50) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// WAAROM. In december was het na zijn vraag in de auto ± 32 s stil (helft), 1 op 10 keer ruim een minuut: uitschrijven 1,8 s, de beurt 24,6 s, en
// daarna nog 5,4 s voor het eerste geluid. HOE, zonder iets aan zijn telefoon te veranderen (Onderweg 6.6; die haalt elk deel in één keer op):
//   1. telUitschrijf: gpt-transcribe (± 0,45 s, beter in namen) in plaats van Whisper; Whisper blijft de terugval.
//   2. telStemStroom: dezelfde stem als altijd (nl-nl-assistant-6) langs de snelle ingang van Gemini (1,3-1,8 s in plaats van 4,2 s per zin).
//   3. GEHOORD: een eigen item in de tel-rij (veld tussen, vr = de vraag waar hij bij hoort) met één deel: een zacht geluidje. Tot 27-12 was dit een
//      ingesproken opener met een zin van een klein model; David hoorde daar gespeelde slimheid in (wv5246). Is het antwoord er eerder of komt er een
//      nieuwe vraag, dan is het 0,15 s stilte: nooit een 404, want dan zegt Onderweg "Voorlezen lukte niet". Eén keer uitgegeven, nooit herhaald.
//   4. Loopt de beurt na TUSSEN_LANG_MS nog, dan één keer waar hij in zoekt; is daar niets concreets over te zeggen, dan niets.
//   5. telVoorstem: zodra de eerste zin van het antwoord er staat (de rest wordt nog geschreven), alvast inspreken.
// wv5206 blijft gelden: een ouder antwoord komt nooit vóór het nieuwe; de tussenzin hoort bij één vraag.
// UIT zonder herstart: bestand /opt/data/tel-snelstem-uit (dan alles zoals vóór wv5215). /health.app.tel.snelstem: tellingen en tijden, geen inhoud.
const TSS_UIT = process.env.TEL_SNELSTEM_UIT || '/opt/data/tel-snelstem-uit';
const ASS_UIT = process.env.APP_SNELSPRAAK_UIT || '/opt/data/app-snelspraak-uit';
const TSS_DIR = process.env.TEL_STEM_DIR || '/opt/data/tel-stem';   // alleen de vaste openers (0600); nooit iets van David. Uitgezocht op 26-12: per opener de opname die het meest op de gewone stem lijkt (korte zinnetjes wisselen per keer)
const TSS_STEM = 'nl-nl-assistant-6', TSS_STEM_MODEL = process.env.TEL_STEM_MODEL || 'gemini-3.8-flash-lite-tts', TSS_STEM_RESERVE = 'gemini-3.8-flash-tts';
const TSS_GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';
const TSS_GEHOORD = '…';   // wat er op het scherm staat bij het geluidje
const TUSSEN_LEASE_MS = 20 * 1000;        // zolang een tussenzin speelt; het antwoord wacht hier hooguit zo lang op
const TUSSEN_GELDIG_MS = 25 * 1000;       // later opgehaald = stilte
const TUSSEN_LANG_MS = 20 * 1000;
const TUSSEN_LIJST_MS = 10 * 60 * 1000;   // speelt hij net het dagbericht of Te lezen af, dan zet Onderweg elk item achter een tik: geen tussenzin
const TSS_STT_MS = 5000;
let TSM = null;
try { TSM = require('./tel-stem.js'); } catch (e) { logError('tel-stem', e); }
const tssTel = { n: 0, tussen: 0, lang: 0, stil: 0, stt: { snel: 0, terugval: 0, ms: [] }, app: { snel: 0, terugval: 0, ms: [] }, eerste_ms: [], antwoord_ms: [], stem: { stroom: 0, terugval: 0, ms: [] }, voorstem: 0 };
const tussenStaat = {}, voorgesproken = {}, volgers = {};
function tssDuw(l, ms) { l.push(Math.round(ms)); if (l.length > 100) l.shift(); }
function telSnelstemAan() { try { return !!TSM && !fs.existsSync(TSS_UIT); } catch (e) { return false; } }
function tssVoor(t) { return telSnelstemAan() && telSoort(t) === 'onderweg'; }

// ── uitschrijven ──
const naamCache = { t: 0, personeel: [], ix: null, p: null };   // ix: voornamen uit personeel en contacten, alleen op de pod
function personeelNamen() {
  try {
    const l = JSON.parse(fs.readFileSync(path.join(process.env.NMBRS_DIR || '/opt/data/nmbrs', 'mensen.json'), 'utf8')).mensen, dag = new Date().toISOString().slice(0, 10), uit = [];
    (Array.isArray(l) ? l : []).forEach(function (m) { if (m && m.naam && (!m.eind || m.eind >= dag) && !uit.some(function (x) { return x.naam === m.naam; })) uit.push({ naam: String(m.naam), wat: m.functie || 'personeel' }); });
    return uit;
  } catch (e) { if (e.code !== 'ENOENT') logError('tel-namen', e); return []; }
}
function namenVers() {   // loopt achter de vraag om; een koude lijst houdt niets op
  if (Date.now() - naamCache.t < 30 * 60000) return;
  naamCache.t = Date.now(); naamCache.personeel = personeelNamen();
  naamCache.p = Promise.resolve(typeof S.eindjesSql === 'function' ? S.eindjesSql("select distinct split_part(weergavenaam, ' ', 1) as v from secondbrain.contacten where weergavenaam is not null") : [])
    .then(function (r) { naamCache.ix = TSM.naamIndex(naamCache.personeel.map(function (x) { return x.naam; }).concat((Array.isArray(r) ? r : []).map(function (x) { return x.v; })), naamCache.personeel.map(function (x) { return x.naam; })); }).catch(function (e) { logError('tel-namen', e); });   // wv5216: eigen mensen mogen één klank schelen
}
const tssVlak = function (s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
async function namenHint() {
  let h = '';
  try { if (typeof S.appSpraakHint === 'function') h = (await Promise.race([S.appSpraakHint(), new Promise(function (r) { setTimeout(function () { r({ tekst: '' }); }, 150); })])).tekst || ''; } catch (e) { h = ''; }
  return ['Socev', h].filter(Boolean).join(', ').slice(0, 900);   // geen namen van collega's mee (zelfde regel als spraak-namen.js)
}
// Eén opname langs gpt-transcribe → de tekst ('' = niets verstaan), of null als het niet lukte (de aanroeper valt dan terug op Whisper). De auto en, sinds
// wv5221, inspreken in de app (appSpraak). Namen van collega's gaan niet mee naar buiten: die zet namenRecht op de pod recht.
async function snelUit(buf, o) {
  if (!TSM || !S.openaiHulp || typeof S.openaiHulp.transcribeer !== 'function') return null;
  const r = await S.openaiHulp.transcribeer({ afnemer: o.afnemer, audio: buf, mime: o.soort === 'wav' ? 'audio/wav' : 'audio/mp4', naam: o.soort === 'wav' ? 'vraag.wav' : 'vraag.m4a', seconden: o.s, namen: o.namen, ms: Math.round(TSS_STT_MS + 100 * (o.s || 0)) });
  if (!r || !r.ok) return null;
  if (!naamCache.ix && naamCache.p) await Promise.race([naamCache.p, new Promise(function (k) { setTimeout(k, 400); })]);   // koud: heel even op de namen wachten
  const t = r.tekst, kern = tssVlak(t).replace(/[^a-z0-9]+/g, '');
  return TSM.spook(t) || (kern.length > 12 && tssVlak(o.namen).replace(/[^a-z0-9]+/g, '').indexOf(kern) >= 0) ? '' : TSM.namenRecht(t, naamCache.ix);   // nagepraat namenlijstje = niets verstaan
}
// → { tekst, weg: 'snel'|'whisper' }; gooit alleen als ook de terugval faalt (zoals appWhisper).
async function telUitschrijf(buf, o) {
  const t0 = Date.now();
  if (o && o.t && tssVoor(o.t) && S.openaiHulp && typeof S.openaiHulp.transcribeer === 'function') {
    try {
      const t = await snelUit(buf, { afnemer: 'auto-spraak', soort: o.soort, s: o.s, namen: await namenHint() });
      if (t !== null) { tssTel.stt.snel++; tssDuw(tssTel.stt.ms, Date.now() - t0); return { tekst: t, weg: 'snel' }; }
    } catch (e) { logError('tel-uitschrijf', e); }
    tssTel.stt.terugval++;
  }
  return { tekst: await appWhisper(buf), weg: 'whisper' };
}
// wv5221: inspreken in de app (WAV 16 kHz). hint = de namenlijst van het gesprek (appSpraakHint). null = niet gelukt of uitgezet: dan Whisper.
// UIT zonder herstart: bestand /opt/data/app-snelspraak-uit. /health.app.tel.snelstem.app: tellingen en tijden, geen inhoud.
function appUitschrijfWarm() {   // zodra de opname binnenkomt: de namen en de sleutel klaar (in de app komt een opname bijna altijd koud)
  try {
    if (!TSM || fs.existsSync(ASS_UIT)) return;
    namenVers();
    if (S.openaiHulp && typeof S.openaiHulp.warm === 'function') S.openaiHulp.warm().catch(function () {});
  } catch (e) { logError('app-uitschrijf-warm', e); }   // voorbereiden mag een opname nooit tegenhouden
}
async function appUitschrijf(wav, o) {
  const t0 = Date.now();
  try {
    if (fs.existsSync(ASS_UIT)) return null;
    const t = await snelUit(wav, { afnemer: 'app-spraak', soort: 'wav', s: o.s, namen: ['Socev', o.hint].filter(Boolean).join(', ').slice(0, 900) });
    if (t !== null) { tssTel.app.snel++; tssDuw(tssTel.app.ms, Date.now() - t0); return t; }
  } catch (e) { logError('app-uitschrijf', e); }
  tssTel.app.terugval++;
  return null;
}

// ── de stem langs de snelle ingang (generateContent als stroom); gooit bij een fout, appGeminiStem valt dan terug op de oude ingang ──
async function telStemStroom(tekst, meet) {
  const t0 = Date.now(), r = await fetch(TSS_GEMINI + TSS_STEM_MODEL + ':streamGenerateContent?alt=sse', { method: 'POST', signal: AbortSignal.timeout(Math.min(40000, 6000 + 35 * tekst.length)),
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY_AUTO, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: tekst }] }], generationConfig: { responseModalities: ['AUDIO'], seed: 7, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TSS_STEM } } } } }) });
  if (!r.ok || !r.body) throw Object.assign(new Error('Gemini-stroom ' + r.status), { status: r.status });
  const st = [], dec = new TextDecoder(); let b = '', rate = 24000, u = null, reden = null;
  const regel = function (l) {
    if (l.indexOf('data:') !== 0) return;
    const j = JSON.parse(l.slice(5)), c = (j.candidates || [])[0] || {};
    if (j.usageMetadata) u = j.usageMetadata;
    if (c.finishReason) reden = c.finishReason;
    ((c.content || {}).parts || []).forEach(function (p) { if (!p.inlineData) return; const m = /rate=(\d+)/.exec(p.inlineData.mimeType || ''); if (m) rate = Number(m[1]); st.push(Buffer.from(p.inlineData.data, 'base64')); });
  };
  for await (const c of r.body) { b += dec.decode(c, { stream: true }); let i; while ((i = b.indexOf('\n')) >= 0) { regel(b.slice(0, i).trim()); b = b.slice(i + 1); } }
  if (b.trim()) regel(b.trim());
  const raw = Buffer.concat(st), s = raw.length / 2 / rate;
  // afgebroken of veel te kort voor de tekst (een normale stem haalt ± 15 tekens per seconde): niet afspelen, de oude ingang probeert het
  if (reden !== 'STOP' || s < 0.2 || s < tekst.length / 45) throw Object.assign(new Error('Gemini-stroom onvolledig (' + reden + ')'), { status: 0 });
  if (meet) {
    meet.ok = (meet.ok || 0) + 1; meet.tekens = (meet.tekens || 0) + tekst.length; meet.audio_s = Math.round(((meet.audio_s || 0) + s) * 10) / 10;
    meet.tok_in = (meet.tok_in || 0) + (u && Number(u.promptTokenCount) || 0); meet.tok_uit = (meet.tok_uit || 0) + (u && Number(u.candidatesTokenCount) || 0);
  }
  tssTel.stem.stroom++; tssDuw(tssTel.stem.ms, Date.now() - t0);
  return TSM.wav(TSM.trim(raw, rate, 40, 260), rate);
}
// wv5216: dezelfde stem, stukje voor stukje (eerste klank na ± 0,3 s) voor het gesprek in de auto. op(pcm24k), weg() = niet meer nodig. Vaste zinnetjes en openers van schijf.
function telOpenerPcm(z) { try { const b = fs.readFileSync(openerPad(z)); return b.length > 2000 ? TSM.trim(b.subarray(44), 24000, 20, 100) : null; } catch (e) { if (e.code !== 'ENOENT') logError('tel-opener', e); return null; } }
async function telStemPcm(tekst, op, weg) {
  const al = tekst.length < 80 ? telOpenerPcm(tekst) : null; if (al) return op(al);
  if (!stemMag()) throw new Error('dagplafond');
  // wv5248: 429 of 5xx (gemeten 27-12: de grens per minuut) = meteen dezelfde stem bij het grotere model, dat een eigen grens heeft; anders zegt hij niets
  const t0 = Date.now(), vraag = function (model) { return fetch(TSS_GEMINI + model + ':streamGenerateContent?alt=sse', { method: 'POST', signal: AbortSignal.timeout(Math.min(60000, 8000 + 60 * tekst.length)), headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY_AUTO, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: tekst }] }], generationConfig: { responseModalities: ['AUDIO'], seed: 7, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TSS_STEM } } } } }) }); };
  if (Date.now() < geminiDicht) return reserveStem(tekst, op, weg);
  let r = null; try { r = await vraag(TSS_STEM_MODEL); if (!r.ok) { const soort = await geminiNee(r); if (soort === 'even') { r = await vraag(TSS_STEM_RESERVE); if (!r.ok) await geminiNee(r); } } } catch (e) { logError('tel-stem-net', e); r = null; }
  if (!r || !r.ok) return reserveStem(tekst, op, weg);
  if (!r.ok || !r.body) throw Object.assign(new Error('Gemini-stroom ' + r.status), { status: r.status });
  const dec = new TextDecoder(); let b = '', eerste = false;
  const regel = function (l) { if (l.indexOf('data:') !== 0) return; const c = ((JSON.parse(l.slice(5)).candidates || [])[0] || {}).content; ((c && c.parts) || []).forEach(function (p) { if (!p.inlineData || !/^audio\/(?:l16|pcm)/i.test(p.inlineData.mimeType || '')) return; if (!eerste) { eerste = true; tssTel.stem.stroom++; tssDuw(tssTel.stem.ms, Date.now() - t0); } op(Buffer.from(p.inlineData.data, 'base64')); }); };
  for await (const c of r.body) { if (weg()) return; b += dec.decode(c, { stream: true }); let i; while ((i = b.indexOf('\n')) >= 0) { regel(b.slice(0, i).trim()); b = b.slice(i + 1); } }
  if (b.trim()) regel(b.trim()); if (!eerste) throw new Error('Gemini-stroom leeg');
}
function telStemTerugval() { tssTel.stem.terugval++; }
function stemMag() { return appTeller('tel-delen', S.TEL_DELEN_PER_DAG, 86400000); }

// ── de reservestem (wv5248). 27-12-2026 12:00: het maandplafond van het Gemini-project was op en in de auto bleef het stil. Eerst dezelfde stem bij het grotere model (bij een grens per minuut), dan de stem van OpenAI. ──
let geminiDicht = 0;
async function geminiNee(r) { const t = await r.text().catch(function () { return ''; }); tssTel.stem.reserve = (tssTel.stem.reserve || 0) + 1; if (/spending cap|billing/i.test(t)) { geminiDicht = Date.now() + 15 * 60000; tssTel.stem.plafond = new Date().toISOString(); logError('tel-stem', new Error('Gemini: het maandplafond is op')); return 'plafond'; } return r.status === 429 || r.status >= 500 ? 'even' : 'nee'; }
async function reserveStem(tekst, op, weg) { const h = S.openaiHulp; if (!h || typeof h.stem !== 'function') throw new Error('geen reservestem'); const r = await h.stem({ afnemer: 'reservestem', tekst: tekst, op: op, weg: weg, ms: 8000 + 60 * tekst.length }); if (!r.ok && !(weg && weg())) throw new Error('reservestem ' + r.status); }
// Voor wie een heel stuk als WAV wil (Voorlezen, de knop in de auto): null = ook de reserve lukt niet.
async function telReserveWav(tekst) { try { const st = []; await reserveStem(tekst, function (b) { st.push(b); }, function () { return false; }); return TSM.wav(TSM.trim(Buffer.concat(st), 24000, 40, 260), 24000); } catch (e) { logError('reservestem', e); return null; } }
// ── vaste zinnetjes van het gesprek (tel-keten.js VAST): één keer goed ingesproken, op schijf ──
function openerPad(z) { return path.join(TSS_DIR, appSha(TSS_STEM_MODEL + TSS_STEM + '|' + z).slice(0, 24) + '.wav'); }
let warmT = 0;
// Bij elke melding vanuit de auto (hooguit eens per 20 min): openers, namen en de sleutel klaar, zodat de eerste vraag van de rit niet koud begint.
function telSnelstemWarm() {
  if (!telSnelstemAan() || Date.now() - warmT < 20 * 60000 || telStaat.gestopt) return;
  warmT = Date.now(); namenVers();
  if (S.openaiHulp && typeof S.openaiHulp.warm === 'function') S.openaiHulp.warm().catch(function () {});
  if (typeof S.appSpraakHint === 'function') Promise.resolve(S.appSpraakHint()).catch(function () {});
}

// ── de tussenzin ──
function vraagItem(vr) { return telRij().find(function (x) { return x.vr === vr && !x.tussen; }) || null; }
function nieuwId() { let id; do { id = crypto.randomBytes(8).toString('hex'); } while (jobs[id] || telRij().some(function (y) { return y.id === id; })); return id; }
function duwTussen(t, vr, spreek, delenN, soort) {
  const nu = Date.now(), x = { id: nieuwId(), apparaat: t.id, soort: 'antwoord', tussen: soort, vr: vr, spreek: spreek, delen_n: delenN, t_start: nu, t_klaar: nu, tot: nu + 10 * 60000, k_gelogd: 'nvt' };
  telRij().push(x); telRijBewaar();
  return x;
}
/*
 * Meteen na het 202-antwoord. o: { vr, tekst, na (ms wachten: zo lang mag de snelle laag nog winnen) }. Alleen voor een opname: een tekstbeurt van
 * Onderweg (JA/NEE klaarzetten) hoort stil te blijven. Het item van de vraag moet al in de rij staan (veld vr).
 */
function telTussenStart(t, o) {
  if (!tssVoor(t) || !process.env.GEMINI_API_KEY_AUTO || telStaat.gestopt) return;
  if (Date.now() - ((telStaat.lijstT || {})[t.id] || 0) < TUSSEN_LIJST_MS) return;
  const vr = o.vr, st = tussenStaat[vr] = { t: Date.now(), af: null };
  tssTel.n++;
  Object.keys(tussenStaat).forEach(function (k) { if (Date.now() - tussenStaat[k].t > 30 * 60000) delete tussenStaat[k]; });
  st.weg = new Promise(function (r) { st.af = r; });   // antwoord klaar of nieuwe vraag: wie op de zin wacht, krijgt meteen stilte
  const geef = function () {
    const v = vraagItem(vr);
    if (st.item || st.klaar || !v || v.soort !== 'bezig' || !telLuistert(t.id)) return;
    const x = duwTussen(t, vr, TSS_GEHOORD, 1, 'tussen'); st.item = x.id;
    tssTel.tussen++;
    telWek(t.id);
  };
  st.geef = geef;
  if (o.na) setTimeout(geef, o.na).unref(); else geef();
  st.lang = setTimeout(function () { telTussenLang(t, vr).catch(function (e) { logError('tel-tussen-lang', e); }); }, TUSSEN_LANG_MS);
  if (st.lang.unref) st.lang.unref();
}
// De snelle laag weet het niet: niet langer wachten met de tussenzin.
function telTussenNu(vr) { const st = tussenStaat[vr]; if (st && st.geef) st.geef(); }
function tssSpreek(z) { return appSpreektekst(z); }   // "Socev" klinkt als Zo-kef
async function telTussenLang(t, vr) {
  const st = tussenStaat[vr], nog = function () { const v = vraagItem(vr); return st && !st.klaar && v && v.soort === 'bezig' && telLuistert(t.id) && !telStaat.gestopt && telSnelstemAan() ? v : null; };
  const v = nog();
  if (!v) return;
  const j = jobs[v.id], stappen = j && j.progress && S.beurtStappen ? S.beurtStappen.stappenUitslag(j.progress, Date.now()) : [];
  const zin = TSM.voortgangZin(stappen);
  if (!zin || !stemMag()) return;
  st.langGeluid = await telStemStroom(tssSpreek(zin), null);
  if (!nog()) return;
  duwTussen(t, vr, zin, 1, 'lang'); tssTel.lang++;
  telWek(t.id);
}
// Het antwoord is er, of er kwam een nieuwe vraag: wat nog niet is uitgegeven gaat niet meer; wat al speelt, krijgt voor de rest stilte.
function telTussenWeg(vr) {
  const st = tussenStaat[vr]; if (st) { st.klaar = true; clearTimeout(st.lang); if (st.af) st.af(null); }
  telRij().forEach(function (x) { if (x.tussen && x.vr === vr && !x.gespeeld && !x.opzij && !x.uitgegeven) x.opzij = Date.now(); });
}
function telTussenNieuweVraag(apparaat) {
  telRij().forEach(function (x) { if (x.tussen && x.apparaat === apparaat && !x.gespeeld && !x.opzij) { x.opzij = Date.now(); x.lease_tot = 0; } });
  Object.keys(tussenStaat).forEach(function (vr) { const v = vraagItem(vr); if (v && v.apparaat === apparaat) telTussenWeg(vr); });
}
// Onderweg vraagt pas weer om werk als hij klaar is met het vorige item. Staat er dan nog een tussenzin open, dan speelde hij niet (hij staat bij hem in de
// wachtrij, of het geluid kwam niet aan): loslaten, zodat het antwoord er niet op wacht.
function telTussenPoll(apparaat) {
  let n = 0;
  telRij().forEach(function (x) { if (x.tussen && x.apparaat === apparaat && x.uitgegeven && !x.gespeeld && !x.opzij) { x.opzij = Date.now(); x.lease_tot = 0; n++; } });
  if (n) telRijBewaar();
}
async function telTussenDeel(res, x, n) {
  const st = tussenStaat[x.vr], nu = Date.now(), v = vraagItem(x.vr);
  const weg = function () { return x.opzij || !st || st.klaar || !v || v.soort !== 'bezig' || Date.now() - x.t_klaar > TUSSEN_GELDIG_MS; };
  x.deel_t = nu; x.lease_tot = x.opzij ? 0 : Math.max(x.lease_tot || 0, nu + TUSSEN_LEASE_MS);
  let wav = null;
  if (!weg()) {
    try {
      if (n === 1) wav = x.tussen === 'lang' ? st.langGeluid : TSM.wav(TSM.gehoord(), 24000);
    } catch (e) { logError('tel-tussen-deel', e); }
    if (weg()) wav = null;
  }
  if (!wav) tssTel.stil++;
  else if (n === 1 && v && v.k && !v.k.eerste_ms && v.k.t0) { v.k.eerste_ms = Date.now() - v.k.t0; tssDuw(tssTel.eerste_ms, v.k.eerste_ms); }
  const b = wav || TSM.stilte(150);
  res._tel.stil = true;
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(b);
}
// Het eerste geluid van het antwoord zelf (telDeel, deel 1): zonder tussenzin is dat ook het eerste geluid.
function telSnelstemAntwoord(x) {
  const k = x && x.k; if (!k || !k.t0 || k.antwoord_ms) return;
  k.antwoord_ms = Date.now() - k.t0; tssDuw(tssTel.antwoord_ms, k.antwoord_ms);
  if (!k.eerste_ms) { k.eerste_ms = k.antwoord_ms; tssDuw(tssTel.eerste_ms, k.eerste_ms); }
}

// ── delen en alvast inspreken ──
function telStemDelen(spreek) { return telSnelstemAan() ? TSM.delen(TSM.nummersUit(spreek)) : null; }   // een telefoonnummer zoals je het zegt; op het scherm blijven het cijfers
// Zolang de beurt schrijft: staat de eerste (en tweede) zin vast, dan alvast inspreken. maakSpreek = telSpreektekst (zelfde regels als het eindantwoord).
function telVoorstem(jobId, maakSpreek) {
  if (!telSnelstemAan() || !process.env.GEMINI_API_KEY_AUTO || volgers[jobId]) return;
  const gezien = {}; let n = 0; const t0 = Date.now();
  const stop = function () { clearInterval(tik); delete volgers[jobId]; };
  const tik = setInterval(function () {
    try {
      const j = jobs[jobId];
      if (!j || (j.status !== 'pending' && j.status !== 'running') || Date.now() - t0 > 15 * 60000 || telStaat.gestopt) return stop();
      const p = j.progress;
      if (!p || typeof p.deel !== 'string' || p.deel.length < 12) return;
      const tekst = beurtStroom && beurtStroom.deelVoorApp ? beurtStroom.deelVoorApp(p.deel) : p.deel;
      if (!tekst || gezien.lengte === tekst.length) return;
      gezien.lengte = tekst.length;
      const d = TSM.delen(TSM.nummersUit(maakSpreek(tekst)));
      for (let i = 0; i < Math.min(2, d.length - 1); i++) {   // het laatste deel groeit nog
        const s = appSha(d[i]);
        if (voorgesproken[s] || n >= 6 || !stemMag()) continue;
        n++; tssTel.voorstem++;
        const meet = {}; voorgesproken[s] = { t: Date.now(), meet: meet, p: telStemStroom(d[i], meet) };
        voorgesproken[s].p.catch(function () { delete voorgesproken[s]; });
      }
      Object.keys(voorgesproken).forEach(function (s) { if (Date.now() - voorgesproken[s].t > 5 * 60000) delete voorgesproken[s]; });
    } catch (e) { logError('tel-voorstem', e); stop(); }
  }, 150);
  if (tik.unref) tik.unref();
  volgers[jobId] = tik;
}
function telVoorgesproken(tekst) { const v = voorgesproken[appSha(tekst)]; return telSnelstemAan() && v ? v : null; }
function telSnelstemInfo() {
  const med = function (l, q) { const s = l.slice().sort(function (a, b) { return a - b; }); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : null; };
  const m = function (l) { return { n: l.length, helft: med(l, 0.5), een_op_tien: med(l, 0.9) }; };
  return { aan: telSnelstemAan(), vragen: tssTel.n, gehoord: tssTel.tussen, na_20s: tssTel.lang, stil_deel: tssTel.stil, eerste_geluid_ms: m(tssTel.eerste_ms), antwoord_ms: m(tssTel.antwoord_ms),
    uitschrijven: { snel: tssTel.stt.snel, terugval: tssTel.stt.terugval, ms: m(tssTel.stt.ms) }, app: { aan: !fs.existsSync(ASS_UIT), snel: tssTel.app.snel, terugval: tssTel.app.terugval, ms: m(tssTel.app.ms) }, stem: { stroom: tssTel.stem.stroom, terugval: tssTel.stem.terugval, ms: m(tssTel.stem.ms) }, alvast: tssTel.voorstem, namen: naamCache.personeel.length };
}
  const telAutoKort = TSM ? TSM.AUTO_KORT : '';
  return { telReserveWav, appUitschrijf, appUitschrijfWarm, telAutoKort, telOpenerPcm, telSnelstemAan, telSnelstemAntwoord, telSnelstemInfo, telSnelstemWarm, telStemDelen, telStemPcm, telStemStroom, telStemTerugval, telTussenDeel, telTussenNieuweVraag, telTussenNu, telTussenPoll, telTussenStart, telTussenWeg, telUitschrijf, telVoorgesproken, telVoorstem };
};
