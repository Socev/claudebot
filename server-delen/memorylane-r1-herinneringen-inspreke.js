'use strict';
// server-delen/memorylane-r1-herinneringen-inspreke.js — uit server.js geknipt (regels 18134–18388 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_NAAM_UITSPRAAK, APP_SPRAAK_MAX_BYTES, APP_SPRAAK_MAX_S, APP_SPRAAK_PER_UUR, APP_TTS_STIJL, APP_VOORLEES_DEEL, APP_VOORLEES_EERSTE, APP_VOORLEES_PER_DAG, APP_VOORLEES_PER_UUR, APP_VOORLEES_TEKST_MAX, VAULT, VV, appInhoudKlopt, appSbRpc, appStaat, appStuur, appTeller, appVraagLeeg, appWavSeconden, appWeiger, appWhisper, crypto, facturenMagOpenen, fs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_LUISTER_DAGEN, FACTUREN_DIR, HERINNERINGEN_MOD, appLuisterLees, appUitschrijf, appUitschrijfWarm, herinneringen, herinneringenVerhaal, telSnelstemAan, telStemStroom, telStemTerugval
// ── MemoryLane R1 (wv1969, 30-10-2026): herinneringen inspreken. Ontwerp vault "01_Ontwikkeling/Second Brain 2.0 - fase R rambles en
// herinneringen (ontwerp 29-10-2026).md" § 3.1. De app stuurt elk stuk van 60 s als ruwe WAV (zelfde vorm als /app/spraak, getekende
// inhoudshash X-App-Inhoud), daarna 'klaar' met het manifest (JSON). Logica, grenzen en waarom in herinneringen.js; hier alleen de poort:
//   POST /app/ramble/<ramble_id>/<n>   ruwe WAV → { ok, n, sha256, dubbel?, compleet } | 409 conflict
//   POST /app/ramble/<ramble_id>/klaar { aantal, sha256: [...], opgenomen_op, verteller? } → 200 compleet | 202 { ontbreekt } | 409
//   POST /app/ramble/<ramble_id>/weg   David gooit een nog niet afgesloten opname weg (staging weg; anders 409)
//   POST /app/ramble/<ramble_id>/categorie { categorie, gevoelig, gekozen_op } → categorie kiezen of wijzigen (31-10; ook mee met klaar)
//   GET  /app/ramble/<ramble_id>       → welke stukken de pod heeft (hervatten na een herstart van de app)
// Valt onder sessie, apparaatsleutel en (vaste plek) het invoerslot zoals elke POST; een stuk verlengt de sessie. Nooit tekst in het auditlog.
const APP_RAMBLE_STUK_RE = /^\/app\/ramble\/r[0-9]{8}-[0-9a-f]{16}\/[1-9][0-9]?$/;
appStaat.tellers.ramble = [];
function appRamble(req, res, a, route, d) {
  const weg = function (st, f, r) { req.resume(); return appWeiger(res, st, f, r); };
  if (!S.herinneringen) return weg(404, 'herinneringen inspreken staat niet in deze versie van de pod', 'ramble: geen module');
  const st = /^POST \/app\/ramble\/(r[0-9]{8}-[0-9a-f]{16})\/([1-9][0-9]?)$/.exec(route);
  const kl = /^POST \/app\/ramble\/(r[0-9]{8}-[0-9a-f]{16})\/klaar$/.exec(route);
  const wg = /^POST \/app\/ramble\/(r[0-9]{8}-[0-9a-f]{16})\/weg$/.exec(route);
  const ca = /^POST \/app\/ramble\/(r[0-9]{8}-[0-9a-f]{16})\/categorie$/.exec(route);
  const ga = /^GET \/app\/ramble\/(r[0-9]{8}-[0-9a-f]{16})$/.exec(route);
  const antw = function (id, wat, u) { res._app.reden = 'ramble ' + id + ' ' + wat + ' ' + u.status; return appStuur(res, u.status, u.body); };
  try {
    if (ga) return antw(ga[1], 'stand', S.herinneringen.stand(ga[1]));
    if (kl) return antw(kl[1], 'klaar', S.herinneringen.ontvangKlaar(kl[1], d, { apparaat: a.id }));
    if (wg) return antw(wg[1], 'weg', S.herinneringen.weg(wg[1]));
    if (ca) return antw(ca[1], 'categorie', typeof S.herinneringen.kiesCategorie === 'function' ? S.herinneringen.kiesCategorie(ca[1], d) : { status: 404, body: { ok: false, fout: 'onbekend' } });
    if (!st) return weg(404, 'onbekend', 'ramble pad');
  } catch (e) { logError('ramble', e); return weg(503, 'de pod kon de opname nu niet opslaan; de app probeert het opnieuw', 'ramble fout'); }
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/octet-stream') return weg(415, 'alleen een opname', 'ramble soort');
  const lengte = Number(req.headers['content-length']);
  if (!Number.isInteger(lengte) || lengte <= 44) return weg(400, 'geen opname', 'ramble lengte');
  if (lengte > S.HERINNERINGEN_MOD.STUK_MAX_BYTES) return weg(413, 'stuk te groot', 'ramble te groot');
  if (!appTeller('ramble', 600, 3600000)) return weg(429, 'te veel stukken dit uur', 'grens ramble');
  return S.HERINNERINGEN_MOD.leesStuk(req, lengte).then(function (x) {
    if (x.fout) return appWeiger(res, x.status, x.fout, 'ramble ' + x.fout);
    if (res._app.inhoud && !appInhoudKlopt(res, x.hash)) return appStuur(res, 401, { ok: false, fout: 'open opnieuw met je vingerafdruk', binding: 'inhoud' });   // wv316
    let u;
    try { u = S.herinneringen.ontvangStuk(st[1], Number(st[2]), x.buf, { apparaat: a.id }); }
    catch (e) { logError('ramble', e); return appWeiger(res, 503, 'de pod kon het stuk nu niet opslaan; de app probeert het opnieuw', 'ramble fout'); }
    return antw(st[1], 'stuk ' + st[2], u);
  });
}

// wv4176 (besluitenpagina nr 450 = 3C150, David Ja 25-11-2026): de namenlijst voor het uitschrijven in het gesprek (spraak-namen.js: eigen
// entiteiten, Apps, gezin, partners, leveranciers, Woordenlijst; nooit personen uit register of facturen). Ontbreekt de module (terugrol) of
// faalt hij, dan gaat het uitschrijven gewoon door met alleen "Socev". Nooit namen in het log: alleen het aantal.
// Pas bij de eerste opname geladen (undefined = nog niet geprobeerd).
let SPRAAK_NAMEN_MOD;
function spraakNamenMod() {
  if (SPRAAK_NAMEN_MOD !== undefined) return SPRAAK_NAMEN_MOD;
  if (typeof __dirname !== 'string') return null;   // los geladen knipsel (poorttoets): later opnieuw
  try { const p = path.join(__dirname, 'spraak-namen.js'); SPRAAK_NAMEN_MOD = fs.existsSync(p) ? require(p) : null; } catch (e) { logError('spraak-namen', e); SPRAAK_NAMEN_MOD = null; }
  return SPRAAK_NAMEN_MOD;
}
let spraakNamen = null;
function spraakNamenMaak() {
  const M = spraakNamenMod();
  if (spraakNamen || !M) return spraakNamen;
  try {
    spraakNamen = M.maak({
      register: function () { return appSbRpc('ovis_register_lees', { p_log_sinds: null }); },
      gezin: function (max) { return typeof S.herinneringenVerhaal !== 'undefined' && S.herinneringenVerhaal && S.herinneringenVerhaal.namen ? S.herinneringenVerhaal.namen.hint(max) : ''; },
      facturen: function () {
        if (typeof facturenMagOpenen !== 'function' || typeof S.FACTUREN_DIR !== 'string' || !facturenMagOpenen()) return null;
        const pad = path.join(S.FACTUREN_DIR, 'facturen.sqlite');
        if (!fs.existsSync(pad)) return null;
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(pad, { readOnly: true });
        try {
          // review wv4176 MOET 1: synchroon, dus nooit wachten op een slot (busy_timeout 0): vergrendeld = de bron gooit en valt deze ronde weg
          // (1 min later opnieuw). Gemeten 27-11: de telling duurt ± 2 ms (WAL, alleen lezen); hooguit eens per 10 min.
          db.exec('PRAGMA busy_timeout = 0;');
          return db.prepare("select l.knoop_id as knoop_id, l.naam as naam, count(*) as n from factuur f join leverancier l on l.id = f.leverancier where f.factuurdatum >= date('now', '-365 day') group by l.id").all();
        } finally { try { db.close(); } catch (e) { /* al dicht */ } }
      },
      lees: function (rel) { return VV().lees(path.join(VAULT, rel), 'utf8'); } });
  } catch (e) { logError('spraak-namen', e); spraakNamen = null; }
  return spraakNamen;
}
// → { tekst } (leeg bij een fout; nooit gooien, nooit langer dan 3 s wachten)
function appSpraakHint() {
  const m = spraakNamenMaak();
  if (!m) return Promise.resolve({ tekst: '' });
  return Promise.race([m.hint(), new Promise(function (r) { setTimeout(function () { r(''); }, 3000); })])
    .then(function (t) { return { tekst: String(t || '') }; }, function (e) { logError('spraak-namen', e); return { tekst: '' }; });
}

// POST /app/spraak: ruwe WAV (application/octet-stream) -> { tekst }. Invoer: valt onder het invoerslot (vaste plek).
function appSpraak(req, res, a) {
  const weg = function (st, f, r) { req.resume(); return appWeiger(res, st, f, r); };
  if (!process.env.CLOUDFLARE_AI_TOKEN_AUTO) return weg(503, 'inspreken staat nu niet aan op de pod', 'spraak: geen sleutel');
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/octet-stream') return weg(415, 'alleen een opname', 'spraak soort');
  const lengte = Number(req.headers['content-length']);
  if (!Number.isInteger(lengte) || lengte <= 44) return weg(400, 'geen opname', 'spraak lengte');
  if (lengte > APP_SPRAAK_MAX_BYTES) return weg(413, 'opname te lang (hooguit ' + APP_SPRAAK_MAX_S / 60 + ' minuten)', 'spraak te lang');
  if (!appTeller('spraak', APP_SPRAAK_PER_UUR, 3600000)) return weg(429, 'te vaak ingesproken dit uur (max ' + APP_SPRAAK_PER_UUR + ')', 'grens spraak');
  if (typeof S.appUitschrijfWarm === 'function') S.appUitschrijfWarm();   // wv5221
  let stukken = [], n = 0, af = false;
  const mis = function (st, f, r) { if (af) return; af = true; stukken = []; req.resume(); appWeiger(res, st, f, r); };
  req.on('aborted', function () { mis(400, 'opname afgebroken', 'spraak afgebroken'); });
  req.on('error', function () { mis(400, 'opname afgebroken', 'spraak afgebroken'); });
  req.on('data', function (c) {
    if (af) return;
    n += c.length;
    if (n > lengte) return mis(400, 'opname onvolledig', 'spraak lengte (stroom)');
    stukken.push(c);
  });
  req.on('end', function () {
    if (af) return;
    af = true;
    const wav = Buffer.concat(stukken, n);
    stukken = [];
    if (res._app.inhoud && !appInhoudKlopt(res, crypto.createHash('sha256').update(wav))) return appStuur(res, 401, { ok: false, fout: 'open opnieuw met je vingerafdruk', binding: 'inhoud' });   // wv316
    const s = n === lengte ? appWavSeconden(wav) : null;
    if (s === null) return appWeiger(res, 400, 'geen geldige opname', 'spraak wav');
    if (s < 0.3) return appWeiger(res, 400, 'opname te kort', 'spraak te kort');
    // wv5221: eerst gpt-transcribe (appUitschrijf in tel-snelstem.js); null = niet gelukt of uitgezet, dan Whisper zoals altijd
    appSpraakHint().then(async function (h) {
      const M = spraakNamenMod(), snel = typeof S.appUitschrijf === 'function' ? await S.appUitschrijf(wav, { s: s, hint: h.tekst }) : null;
      const tekst = snel !== null ? snel : await appWhisper(wav, h.tekst, M ? M.MAX_TEKENS : 0);
      return { tekst: h.tekst && M && M.nagepraat(tekst, 'Socev, ' + h.tekst) ? '' : tekst, namen: h.tekst ? h.tekst.split(', ').length : 0, weg: snel !== null ? 'snel' : 'whisper' };
    }).then(function (u) {
      const tekst = u.tekst;
      res._app.reden = 'spraak ' + Math.round(s) + ' s -> ' + tekst.length + ' tekens, namenlijst ' + u.namen + ', ' + u.weg;
      appStuur(res, 200, { ok: true, tekst: tekst, seconden: Math.round(s) });
    }, function (e) {
      logError('app-spraak', e);
      // geen 502: de app leest dat als 'pod weg'
      appWeiger(res, 503, 'uitschrijven lukte niet (' + String(e && e.name === 'TimeoutError' ? 'duurde te lang' : e && e.message || e).slice(0, 60) + '); probeer het nog eens', 'spraak: ' + String(e && e.message || e).slice(0, 60));
    });
  });
}

// Antwoord (markdown) -> spreektekst: alle zinnen blijven, alleen wat je niet hardop zegt gaat eruit (tabellen, code,
// links, opmaak, emoji); "Socev" klinkt fonetisch. Deterministisch, geen model.
function appSpreektekst(t) {
  let s = String(t || '').replace(/\r\n?/g, '\n');
  // Codeblokken in één doorgang. Zonder taal is het meestal een concept om te plakken (WhatsApp, sms): voorlezen; een
  // grafiek, code of data niet (Fable K4).
  s = s.replace(/```([^\n`]*)\n?([\s\S]*?)(?:```|$)/g, function (m, taal, inhoud) {
    taal = taal.trim();
    return '\n' + (taal === 'socev-weergave' ? 'De grafiek staat in de app.' : taal ? 'Het tekstblok staat in de app.' : inhoud) + '\n';
  });
  s = s.replace(/(^|\n)(?:[ \t]*\|[^\n]*(?:\n|$))+/g, '\nDe tabel staat in de app.\n');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/(?:https?:\/\/|www\.)\S+/g, 'een link');
  s = s.replace(/`([^`\n]*)`/g, '$1');
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '').replace(/^[ \t]*>[ \t]?/gm, '');
  s = s.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '');
  s = s.replace(/^[ \t]*(?:[-*+•]|\d{1,2}[.)])[ \t]+/gm, '');
  s = s.replace(/\*\*|__|~~|\*/g, '').replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,;:!?)]|$)/g, '$1$2');
  s = s.replace(/^VRAAG AAN DAVID:[ \t]*(.*)$/gm, function (r, z) { return appVraagLeeg(z) ? '' : 'Mijn vraag aan je: ' + z; });   // wv1035
  s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '');
  s = s.split('\n').map(function (r) { return r.replace(/[ \t]+/g, ' ').trim(); }).filter(function (r) { return /[\p{L}\p{N}]/u.test(r); })
    .map(function (r) { return /[.!?:;…,]$/.test(r) ? r : r + '.'; }).join('\n');
  s = s.replace(/(De (?:tabel|grafiek) staat in de app\.|Het tekstblok staat in de app\.)(?:\n\1)+/g, '$1');
  return s.replace(/\bSocev('s|s)?\b/gi, function (m, g) { return APP_NAAM_UITSPRAAK + (g ? "'s" : ''); }).trim();
}
// Delen op zinsgrens: het eerste kort (snel geluid), daarna ± 900 tekens. Een te lange zin knipt op een komma of spatie.
function appVoorleesDelen(s) {
  const zinnen = String(s || '').match(/(?:[^.!?…\n]|[.!?…](?![\s]|$))+(?:[.!?…]+|\n|$)/g) || [];   // 1.088.000 en 09.00 blijven heel
  const delen = [];
  let huidig = '';
  const grens = function () { return delen.length ? APP_VOORLEES_DEEL : APP_VOORLEES_EERSTE; };
  zinnen.forEach(function (z) {
    z = z.trim();
    if (!z) return;
    // ook het eerste deel kort houden als de eerste zin al lang is (Fable K3)
    while (z.length > (delen.length || huidig ? APP_VOORLEES_DEEL : APP_VOORLEES_EERSTE)) {
      if (huidig) { delen.push(huidig); huidig = ''; }
      const max = delen.length ? APP_VOORLEES_DEEL : APP_VOORLEES_EERSTE;
      let i = z.lastIndexOf(', ', max);
      if (i < max / 2) i = z.lastIndexOf(' ', max);
      if (i < 1) i = max;
      delen.push(z.slice(0, i + 1).trim());
      z = z.slice(i + 1).trim();
    }
    if (huidig && huidig.length + 1 + z.length > grens()) { delen.push(huidig); huidig = ''; }
    huidig = huidig ? huidig + ' ' + z : z;
  });
  if (huidig) delen.push(huidig);
  return delen;
}
// Eén deel inspreken met de Gemini-stem; WAV terug. Twee pogingen bij een time-out of serverfout (niet bij 4xx: kosten),
// samen binnen 55 s (de Function wacht 90 s; ruimte voor slot-check en tunnel, Fable K2).
// meet (optioneel, wv339): telt per geslaagde aanroep tekens, tokens (usage van de Interactions-API) en seconden geluid.
// wv5215 (26-12-2026): o.vlug = eerst langs de snelle ingang (telStemStroom: zelfde stem, ± 1 s in plaats van ± 4 s
// per zin). Lukt dat niet, dan gewoon de ingang hieronder. De auto gebruikt dit, en Voorlezen voor deel 1 (wv5221); schakelaar /opt/data/tel-snelstem-uit.
async function appGeminiStem(tekst, meet, o) {
  if (o && o.vlug && typeof S.telStemStroom === 'function' && S.telSnelstemAan()) {
    try { return await S.telStemStroom(tekst, meet); } catch (e) { S.telStemTerugval(); logError('tel-stem-stroom', e); }
  }
  const t0 = Date.now(), budget = 55000;
  const body = JSON.stringify({ model: 'gemini-3.8-flash-tts',
    input: [{ type: 'user_input', content: [{ type: 'text', text: tekst, annotations: [{ type: 'speech_metadata', style: APP_TTS_STIJL }] }] }],
    response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'nl-nl-assistant-6' }] } });
  for (let poging = 1; ; poging++) {
    try {
      if (meet) meet.pogingen = (meet.pogingen || 0) + 1;
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', { method: 'POST',
        signal: AbortSignal.timeout(Math.max(1000, Math.min(45000, 8000 + 40 * tekst.length, budget - (Date.now() - t0)))),
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY_AUTO, 'Content-Type': 'application/json' }, body: body });
      const j = await r.json().catch(function () { return {}; });
      if (!r.ok) throw Object.assign(new Error('Gemini ' + r.status), { status: r.status });
      const c = j.steps && j.steps[0] && j.steps[0].content && j.steps[0].content[0];
      if (!c || !c.data) throw Object.assign(new Error('Gemini: geen audio'), { status: 422 });
      const raw = Buffer.from(String(c.data).split(',').pop(), 'base64');
      const riff = raw.toString('ascii', 0, 4) === 'RIFF';
      if (meet) {
        const u = j.usage || {}, s = riff ? appWavDuur(raw) : raw.length / 48000;
        meet.ok = (meet.ok || 0) + 1; meet.tekens = (meet.tekens || 0) + tekst.length;
        meet.tok_in = (meet.tok_in || 0) + (Number(u.total_input_tokens) || 0); meet.tok_uit = (meet.tok_uit || 0) + (Number(u.total_output_tokens) || 0);
        meet.audio_s = Math.round(((meet.audio_s || 0) + (s || 0)) * 10) / 10;
      }
      if (riff) return raw;
      const kop = Buffer.alloc(44);   // kale PCM (24 kHz mono 16 bit, zoals het kastje meet): WAV-kop erom
      kop.write('RIFF', 0, 'ascii'); kop.writeUInt32LE(36 + raw.length, 4); kop.write('WAVEfmt ', 8, 'ascii'); kop.writeUInt32LE(16, 16);
      kop.writeUInt16LE(1, 20); kop.writeUInt16LE(1, 22); kop.writeUInt32LE(24000, 24); kop.writeUInt32LE(48000, 28); kop.writeUInt16LE(2, 32);
      kop.writeUInt16LE(16, 34); kop.write('data', 36, 'ascii'); kop.writeUInt32LE(raw.length, 40);
      return Buffer.concat([kop, raw]);
    } catch (e) {
      if (!(poging < 2 && (!e.status || e.status >= 500) && budget - (Date.now() - t0) > 15000)) { const w = (!e.status || e.status === 429 || e.status >= 500) && typeof S.telReserveWav === 'function' ? await S.telReserveWav(tekst) : null; if (w) return w; throw e; }   // wv5248: Gemini weigert (maandplafond, storing), dan de reservestem
    }
  }
}
function appWavDuur(b) {
  let i = 12, rate = 0;
  while (i + 8 <= b.length) {
    const t = b.toString('ascii', i, i + 4), n = b.readUInt32LE(i + 4);
    if (t === 'fmt ' && n >= 16 && i + 24 <= b.length) rate = b.readUInt32LE(i + 16);
    if (t === 'data') return rate > 0 ? Math.min(n, b.length - i - 8) / rate : 0;
    i += 8 + n + (n % 2);
  }
  return 0;
}
// POST /app/voorlees { tekst, deel }: zonder opslag op de pod (elke vraag maakt de delen opnieuw uit dezelfde tekst);
// de app vraagt deel 1, speelt het af en haalt intussen het volgende. Antwoord: base64-WAV in JSON (de Function geeft
// alleen JSON van de pod door, zoals bij GET /app/bestand).
async function appVoorlees(req, res, a, d) {
  if (!process.env.GEMINI_API_KEY_AUTO) return appWeiger(res, 503, 'voorlezen staat nu niet aan op de pod', 'voorlees: geen sleutel');
  // wv4127: een stuk uit de luisterrij komt op verwijzing (de tekst staat op de pod, niet op het toestel)
  if (d.stuk !== undefined) {
    const st = S.appLuisterLees(d.stuk);
    if (!st) return appWeiger(res, 404, 'dit stuk is niet meer bewaard (de luisterrij houdt een voorgelezen stuk ' + S.APP_LUISTER_DAGEN + ' dagen)', 'voorlees: stuk weg');
    d = { tekst: st.tekst, deel: d.deel };
  }
  if (typeof d.tekst !== 'string' || !d.tekst.trim()) return appWeiger(res, 400, 'geen tekst', 'voorlees leeg');
  if (d.tekst.length > APP_VOORLEES_TEKST_MAX) return appWeiger(res, 413, 'te lang om voor te lezen (max ' + APP_VOORLEES_TEKST_MAX + ' tekens)', 'voorlees te lang');
  const deel = d.deel === undefined ? 1 : d.deel;
  if (!Number.isInteger(deel) || deel < 1 || deel > 99) return appWeiger(res, 400, 'ongeldig deel', 'voorlees deel');
  const delen = appVoorleesDelen(appSpreektekst(d.tekst));
  if (!delen.length) return appWeiger(res, 422, 'hier staat niets in om voor te lezen', 'voorlees niets');
  if (deel > delen.length) return appWeiger(res, 400, 'ongeldig deel', 'voorlees deel te hoog');
  if (!appTeller('voorlees', APP_VOORLEES_PER_UUR, 3600000)) return appWeiger(res, 429, 'te veel voorgelezen dit uur', 'grens voorlees');
  if (!appTeller('voorleesdag', APP_VOORLEES_PER_DAG, 86400000)) return appWeiger(res, 429, 'genoeg voorgelezen voor vandaag (max ' + APP_VOORLEES_PER_DAG + ' delen per dag)', 'grens voorlees dag');
  let wav;
  // wv5221: het eerste (korte) deel langs de snelle ingang: geluid na 2,4 s in plaats van 5,8 s, in een blinde vergelijking even goed (8 tegen 7, 1 gelijk).
  // De lange delen erna niet: daar won de gewone ingang 8 van de 10 keer, en ze worden toch al opgehaald terwijl het vorige deel speelt.
  try { wav = await appGeminiStem(delen[deel - 1], undefined, { vlug: deel === 1 }); } catch (e) {
    logError('app-voorlees', e);
    return appWeiger(res, 503, 'inspreken lukte niet (' + (e && e.name === 'TimeoutError' ? 'duurde te lang' : String(e && e.message || e).slice(0, 60)) + ')', 'voorlees: ' + String(e && e.message || e).slice(0, 60));
  }
  res._app.reden = 'voorlees deel ' + deel + '/' + delen.length + ' (' + delen[deel - 1].length + ' tekens)';
  appStuur(res, 200, { ok: true, deel: deel, delen: delen.length, type: 'audio/wav', audio: wav.toString('base64') });
}
  return { APP_RAMBLE_STUK_RE, appGeminiStem, appRamble, appSpraak, appSpraakHint, appSpreektekst, appVoorlees, appVoorleesDelen };
};
