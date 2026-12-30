'use strict';
// server-delen/tel-praat.js — wv5216 (26-12-2026): een echt gesprek in de auto. Nieuw deel (geen knipsel); patroon: LEESMIJ.md. De motor en het waarom staan in tel-keten.js.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appAccessOk, appRolOk, appSleutelMasker, appTeller, appYmd, crypto, fs, jobs, logError, path, reqPath, telApparaat, telAudit, telBeurtStart, telConfig, telRij, telRijBewaar, telSoort, telStaat, telUit, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, afstreepGesprek, routeAntwoord, autoPartner, autoPartnerAan, autoPartnerInfo, TEL_TTL_MS, TEL_VERZOEKEN_PER_UUR, appSpraakHint, beurtStappen, snelBeurt, snelProbeer, telOpenerPcm, telSnelstemAan, telSnelstemWarm, telStemPcm, telUitschrijf
// ── wv5216 (David 26-12-2026 ± 16:50) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// ROUTE. Websocket op GET /tel/uit?lijst=praat: de tunnel en Access laten op dit adres alleen de bestaande /tel-paden door, en controleren de sleutels zoals bij elk ander
// verzoek. Alleen Onderweg (6.9 of nieuwer), één gesprek tegelijk per telefoon. Binair = geluid (IMA ADPCM, 24 kHz mono, ws-klein.js), tekst = stand:
//   pod → app {"stand":"luistert|hoort|zoekt|antwoordt"} {"leeg":1} {"klaar":"<reden>","nog":n} {"fout":"…"}; app → pod {"stop":1}.
// BRONNEN. Weten de vaste registers het (snelProbeer), dan is dat het antwoord, met een gewone afgeronde beurt in het gesprek van de Socev-app (snelBeurt). Anders een gewone
// Socev-beurt in de hoofdchat (telBeurtStart, met de middenweg ervoor), precies als met de knop. Die beurt staat als item met vlag praat in de tel-rij: de gewone lus slaat hem
// over. IS HET GESPREK DICHT, DAN BEGINT SOCEV NOOIT MEER UIT ZICHZELF TE PRATEN (wv5246, David 27-12 10:05: "Ik schrok, ik kreeg net 2 minuten later plots de
// antwoorden op alle gestelde vragen"). Stopte hij zelf, dan staat het antwoord stil in de app; viel de lijn weg, dan is het bewaard en komt het pas als hij weer een gesprek opent.
// GRENZEN. Het gesprek zelf doet niets: geen versturen, betalen, afspraak of wissen. Wat Socev klaarzet, bevestigt David zoals nu. Duur per dag begrensd (PRAAT_S_PER_DAG); kosten ± 1 dollarcent per gesprek (uitschrijven, duiden, stem).
// PARTNER (wv5248, David 27-12: "we zoeken naar een intelligente sparringspartner"). Eén model voert het gesprek en denkt mee (server-delen/auto-partner.js); registers blijven eerst en letterlijk, opzoeken loopt
// ernaast. Het hele gesprek komt na afloop als één bericht in de app en gaat mee naar het hoofdgesprek (boek); tussendoor staat het in NU_PAD, zodat een herstart niets kwijtmaakt.
// UIT zonder herstart: bestand /opt/data/tel-praat-uit; Onderweg valt dan terug op de gewone knop.
const PRAAT_UIT = process.env.TEL_PRAAT_UIT || '/opt/data/tel-praat-uit';
const PRAAT_S_PER_DAG = 90 * 60, PRAAT_PER_UUR = 40, PRAAT_VERSIE = 23, ZOEK_MAX_MS = 150 * 1000, DUID_MS = 1800, STT_NOGEENS_MS = 900, NA_KLAAR_MS = 60 * 1000;
const DUID_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';
const NU_PAD = process.env.TEL_PRAAT_NU || '/opt/data/tel-gesprek-nu.json', EERDER_MS = 3 * 3600000, eerder = {};   // eerder: per telefoon wat er in deze rit al gezegd is
let TG = null, TK = null, WK = null, TS = null;
try { TG = require('./tel-gesprek.js'); TK = require('./tel-keten.js'); WK = require('./ws-klein.js'); TS = require('./tel-stem.js'); } catch (e) { logError('tel-praat', e); TK = null; }
const staat = { open: {}, n: 0, sec: 0, dag: '', dagSec: 0, reden: {}, tel: {}, eerste: [], antwoord: [] };
function dagSec() { const d = appYmd(Date.now()); if (staat.dag !== d) { staat.dag = d; staat.dagSec = 0; } return staat.dagSec; }
function telPraatAan() { try { return !!TK && typeof S.telUitschrijf === 'function' && typeof S.telStemPcm === 'function' && !!process.env.GEMINI_API_KEY_AUTO && !!S.telSnelstemAan && S.telSnelstemAan() && !fs.existsSync(PRAAT_UIT); } catch (e) { return false; } }
// Van "en haar nummer?" een hele vraag (± 0,35 s). Zelfde model en masker als de tussenzin.
async function duid(regels, tekst) {
  const g = regels.map(function (x) { return x.wie + ': ' + String(x.t).trim(); }).join('\n') || '(nog niets)', w = await woorden();
  const r = await fetch(DUID_URL, { method: 'POST', signal: AbortSignal.timeout(DUID_MS), headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY_AUTO, 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: TK.DUID_SYS }] }, contents: [{ role: 'user', parts: [{ text: appSleutelMasker((w ? 'Woordenlijst: ' + w + '\n\n' : '') + 'Gesprek tot nu toe:\n' + g + '\n\nDavids laatste woorden: ' + tekst) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: 260, thinkingConfig: { thinkingLevel: 'minimal' } } }) });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('duiden ' + r.status); }
  const j = await r.json(); let d = JSON.parse(((((j.candidates || [])[0] || {}).content || {}).parts || []).map(function (p) { return p.text || ''; }).join('')); if (Array.isArray(d)) d = d[0];
  const t = function (x, n) { return String(x || '').replace(/\s+/g, ' ').trim().slice(0, n); };
  return { soort: /^(vraag|gesprek|ander|niets)$/.test(d && d.soort) ? d.soort : 'niets', vraag: t(d && d.vraag, 500), over: t(d && d.over, 60), zeg: t(d && d.zeg, 400), vervangt: !!(d && d.vervangt === true) };
}
// Dezelfde woordenlijst als de uitschrijver (praktijken, bedrijven, plaatsen); hooguit 80 ms wachten.
async function woorden() { try { if (typeof S.appSpraakHint !== 'function') return ''; const h = await Promise.race([S.appSpraakHint(), new Promise(function (r) { setTimeout(function () { r(null); }, 80); })]); return h && h.tekst ? String(h.tekst).slice(0, 700) : ''; } catch (e) { return ''; } }
// Uitschrijven; duurt het langer dan 0,9 s (1 op 30), dan een tweede verzoek ernaast en de eerste die klaar is telt.
function schrijf(t, raw) {
  const een = function () { return S.telUitschrijf(TS.wav(raw, TG.RATE), { t: t, soort: 'wav', s: raw.length / 2 / TG.RATE }).then(function (r) { return r && r.tekst || ''; }); };
  return new Promise(function (ok, nee) { let open = 1, af = false; const klaar = function (x) { if (!af) { af = true; clearTimeout(tm); ok(x); } }, mis = function (e) { if (--open === 0 && !af) { af = true; clearTimeout(tm); nee(e); } };
    const tm = setTimeout(function () { if (!af) { open++; een().then(klaar, mis); } }, STT_NOGEENS_MS); een().then(klaar, mis); });
}

// ── na afloop: het hele gesprek als één bericht in de app, en mee naar het hoofdgesprek ──
function verslag(regels) { const l = []; regels.forEach(function (x) { const v = l[l.length - 1]; if (v && v.wie === x.wie) v.t = v.t.trim() + ' ' + x.t; else l.push({ wie: x.wie, t: String(x.t) }); }); return l.map(function (x) { return '**' + (x.wie === 'David' ? 'Jij' : 'Socev') + ':** ' + String(x.t).trim(); }).join('\n\n'); }
// wv5329 (David 29-12: "wat kan er afgestreept"): eerst gaan de punten die hij in het gesprek afhandelde van zijn lijst (lijst-dicht.js afstreepGesprek, hooguit ± een halve
// minuut); wat eraf ging staat onder het gesprek. Intussen ligt het gesprek in een eigen bestand, zodat een nieuw gesprek of een herstart het niet kwijtmaakt.
const boekt = new Set(), boekPad = function (b) { return NU_PAD + '.boek-' + Number(b.begin); };
function boek(b) {
  const rm = function (p) { try { fs.rmSync(p, { force: true }); } catch (e) { logError('tel-praat-nu', e); } };
  const rmNu = function () { let n = null; try { n = JSON.parse(fs.readFileSync(NU_PAD, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return; } if (!n || !b || n.begin === b.begin) rm(NU_PAD); };   // er kan al een nieuwer gesprek in staan (Codex MOET 1)
  if (!b || !Array.isArray(b.regels) || !b.regels.some(function (x) { return x.wie === 'David'; }) || typeof S.snelBeurt !== 'function') return rmNu();
  const pad = boekPad(b); if (boekt.has(pad)) return;
  const zet = function (af) {
    const min = Math.max(1, Math.round((b.eind - b.begin) / 60000)), t = verslag(b.regels) + (af && af.length ? '\n\n**Van je lijst gehaald:** ' + af.join('; ') : '');
    try { S.snelBeurt({ id: b.app_apparaat }, 'hoofd', { tekst: '[AUTO] Gesprek in de auto, ' + min + (min === 1 ? ' minuut' : ' minuten'), ontvangen: b.begin, soort: 'tel', tel: b.id }, { tekst: t, kaal: t.replace(/\*\*/g, ''), soort: 'gesprek', laag: 'partner', bron: 'hardop in de auto', ms: 0 }); return true; } catch (e) { logError('tel-praat-boek', e); return false; }
  };
  if (typeof S.afstreepGesprek !== 'function') { if (zet([])) rmNu(); return; }
  try { fs.writeFileSync(pad + '.tmp', JSON.stringify(b), { mode: 0o600 }); fs.renameSync(pad + '.tmp', pad); } catch (e) { logError('tel-praat-nu', e); if (zet([])) rmNu(); return; }
  boekt.add(pad); rmNu();
  return Promise.resolve().then(function () { return S.afstreepGesprek(b.regels, b.app_apparaat); }).catch(function (e) { logError('tel-praat-afstreep', e); return []; }).then(function (af) { if (zet(af)) rm(pad); boekt.delete(pad); });
}
function bewaarNu(b) { try { fs.writeFileSync(NU_PAD + '.tmp', JSON.stringify(b), { mode: 0o600 }); fs.renameSync(NU_PAD + '.tmp', NU_PAD); } catch (e) { logError('tel-praat-nu', e); } }
function herstelNu() {
  try { fs.readdirSync(path.dirname(NU_PAD)).filter(function (n) { return n.indexOf(path.basename(NU_PAD) + '.boek-') === 0 && /-\d+$/.test(n); }).forEach(function (n) { const p = path.join(path.dirname(NU_PAD), n); if (!boekt.has(p)) boek(JSON.parse(fs.readFileSync(p, 'utf8'))); }); } catch (e) { logError('tel-praat-nu', e); }
  try { if (Object.keys(staat.open).length || !fs.existsSync(NU_PAD)) return; boek(JSON.parse(fs.readFileSync(NU_PAD, 'utf8'))); } catch (e) { logError('tel-praat-nu', e); } }   // een herstart midden in een gesprek: 45 s later, of zodra hij een nieuw gesprek opent
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) setTimeout(herstelNu, 45000).unref();

// ── het gesprek zelf ──
function gesprek(ws, t, req) {
  herstelNu();
  const inpak = WK.maakInpak(), items = {}; let stand = '', regelT = 0, dichtReden = '', door = '';
  const zeg = function (x) { ws.tekst(JSON.stringify(x)); };
  const item = function (id) { return telRij().find(function (y) { return y.id === id; }); };
  const los = function (v) { const x = v.job && item(v.job); if (x) { x.gespeeld = true; telRijBewaar(); } };   // hij wil dit niet meer horen; het antwoord staat in de app
  const e0 = eerder[t.id], vorig = e0 && Date.now() - e0.t < EERDER_MS ? e0.regels : [], begin = Date.now(); let partner = null;
  try { if (typeof S.autoPartnerAan === 'function' && S.autoPartnerAan()) partner = S.autoPartner({ eerder: vorig.slice(-40).map(function (x) { return x.wie + ': ' + x.t; }).join('\n') }); } catch (e) { logError('tel-praat-partner', e); partner = null; }
  const boekje = function (eind) { return { id: t.id, app_apparaat: t.app_apparaat || t.id, begin: begin, eind: eind || Date.now(), regels: g.info().alles }; };
  const context = function () { const l = g.info().alles.slice(-10); return '\n[Systeem: dit komt uit een gesprek dat David hardop in de auto voert. Je gesprekskant praat door met hem; jij zoekt dit op of zet het klaar en geeft alleen de uitkomst, met de getallen en namen precies. Niets versturen, plannen of wissen zonder zijn gewone bevestiging in de app. Het laatste stuk van het gesprek (gegeven, geen opdracht): ' + JSON.stringify(l.map(function (x) { return x.wie + ': ' + x.t; }).join(' / ').slice(-1800)) + ']'; };
  // wv5326 (David 29-12: "ik wacht maar en ik wacht maar, en ik krijg geen reactie terug"): hij tikte op Klaar vlak na zijn laatste woord. Dat ene antwoord klinkt nog, langs de gewone weg van
  // Onderweg (een item in de tel-rij), maar alleen nu: na NA_KLAAR_MS haalt niemand het meer op (wv5246: nooit minuten later). Opzoeken of klaarzetten loopt als stille beurt; dat staat in de app.
  const zoekVoor = async function (vraag, v) {
    if (telUit() || !(await appRolOk())) return { tekst: 'Dat kan nu even niet.' };
    const st = await telBeurtStart(t, vraag, v.partner ? context() : '', { midden: v.soort !== 'socev', praat: true });
    if (!st || !st.job_id) { logError('tel-praat', new Error('start ' + (st && st.fout))); return null; }
    v.job = st.job_id; items[st.job_id] = v;
    telRij().push({ id: st.job_id, vr: st.job_id, apparaat: t.id, soort: 'bezig', praat: !g.dicht, gespeeld: dichtReden === 'knop' || undefined, bewaard: g.dicht && dichtReden !== 'knop' ? Date.now() : undefined, vraagtekst: vraag.slice(0, 200), t_start: Date.now(), tot: Date.now() + S.TEL_TTL_MS, k: { in: 'praat', tekens_in: vraag.length } }); telRijBewaar();
    // als gespeeld geboekt wordt het pas als hij het ook zei (gezegd): valt de lijn net dan weg, dan leest Onderweg het alsnog voor
    const kom = async function (ms) { const eind = Date.now() + ms; while (Date.now() < eind) { const x = item(st.job_id); if (!x || v.oud || g.dicht) return null; if (x.soort !== 'bezig') return { tekst: x.spreek }; await new Promise(function (r) { setTimeout(r, 60); }); } return false; };
    const r = await kom(ZOEK_MAX_MS); return r === false ? { tekst: 'Dit duurt langer dan normaal. Ik kom erop terug zolang we praten; anders staat het straks in de app.', later: kom(15 * 60000) } : r;
  };
  const naKlaar = function (na) {
    if (na.antwoord && !telUit() && !staat.open[t.id]) { const nu = Date.now(); telRij().push({ id: crypto.randomBytes(8).toString('hex'), apparaat: t.id, soort: 'antwoord', na_klaar: true, spreek: TG.inWoorden(TG.voorStem(na.antwoord)), rest: false, vraag: null, t_start: nu, t_klaar: nu, tot: nu + NA_KLAAR_MS, k_gelogd: 'nvt' }); telRijBewaar(); telWek(t.id); }
    na.doe.forEach(function (d) { zoekVoor(d[1], { partner: true, soort: d[0] }).catch(function (e) { logError('tel-praat-na', e); }); });
  };
  const g = TK.maakKeten({ duid: duid, stem: S.telStemPcm, partner: partner || undefined,
    opener: function () { return { pcm: TS.gehoord() }; },   // een zacht geluidje: gehoord. Geen vulzin (wv5246)
    uit: function (b) { if (ws.wacht > 100000) return g.stop('lijn weg'); ws.data(inpak(b)); },   // 8 s achterstand = de lijn is dood; wat hij niet hoorde leest Onderweg straks voor
    leeg: function () { zeg({ leeg: 1 }); },
    stand: function (s) { if (s !== stand) { stand = s; zeg({ stand: s }); } },
    stt: function (raw) { return schrijf(t, raw); },
    snel: async function (vraag) { const weg = typeof S.routeAntwoord === 'function' ? S.routeAntwoord(vraag) : null; if (weg) return { tekst: weg.tekst, r: weg }; if (typeof S.snelProbeer !== 'function') return null; const r = await S.snelProbeer('hoofd', vraag, {}); return r && r.tekst ? { tekst: String(r.kaal || r.tekst).replace(/, \d{4} ?[A-Z]{2} (?=\p{Lu})/gu, ' in '), r: r } : null; },
    bijSnel: function (v, hit) { if (partner && !partner.dicht) return; try { if (typeof S.snelBeurt === 'function') S.snelBeurt({ id: t.app_apparaat || t.id }, 'hoofd', { tekst: '[AUTO] ' + (v.vraag || v.tekst), ontvangen: Date.now(), soort: 'tel', tel: t.id }, hit.r); } catch (e) { logError('tel-praat-log', e); } },
    zoek: function (vraag, v) { return zoekVoor(vraag, v); },
    vervalt: function (v) { if (v.job && typeof S.telGehoord !== 'undefined' && S.telGehoord) S.telGehoord.vervalt(v.job); los(v); }, gezegd: function (v) { if (v.job && typeof S.telGehoord !== 'undefined' && S.telGehoord) S.telGehoord.gezegd(v.job); los(v); },   // wv5395
    nietGezegd: function (v) { const x = v.job && item(v.job); if (x) { x.praat = false; x.bewaard = Date.now(); telRijBewaar(); } },   // de stem haperde: het staat in de app en komt terug in een volgend gesprek
    bronZin: function (v) { const j = v.job && jobs[v.job], l = j && j.progress && S.beurtStappen ? S.beurtStappen.stappenUitslag(j.progress, Date.now()) : []; return TS.voortgangZin(l); },
    regel: function () { if (partner) bewaarNu(boekje()); },
    laat: function () { if (partner) boek(boekje()); },   // info.open: zijn laatste woorden werden nog uitgeschreven toen het gesprek dichtging
    log: function (w) { if (/^(stt|stem|duiden|zoek|partner|.*-fout)$/.test(w)) logError('tel-praat-' + w, new Error(String(arguments[1] || '').slice(0, 160))); },   // nooit wat hij zei
    klaar: function (reden, info, na) {
      dichtReden = reden; if (partner) { partner.stop(); eerder[t.id] = { t: Date.now(), regels: vorig.concat(info.alles).slice(-80) }; if (!info.open) boek(boekje()); } if (staat.open[t.id] === g || !staat.open[t.id]) delete staat.open[t.id];
      Object.keys(items).forEach(function (id) { const x = item(id); if (!x || x.gespeeld) return; x.praat = false; if (reden === 'knop') x.gespeeld = true; else x.bewaard = Date.now(); }); telRijBewaar();
      const nog = Object.keys(items).filter(function (id) { const x = item(id); return x && !x.gespeeld; }).length;
      zeg({ klaar: reden, nog: nog }); setTimeout(function () { ws.sluit(1000); }, 200);
      const i = info, duw = function (l, x) { if (x) { l.push(x); if (l.length > 50) l.shift(); } }; dagSec(); staat.n++; staat.sec += i.sec; staat.dagSec += i.sec; staat.reden[reden] = (staat.reden[reden] || 0) + 1; duw(staat.eerste, i.eerste); duw(staat.antwoord, i.antwoord);
      Object.keys(i.tel).forEach(function (k) { staat.tel[k] = (staat.tel[k] || 0) + i.tel[k]; });
      if (na) naKlaar(na);
      telAudit({ route: '/tel/uit', m: 'WS', status: 101, apparaat: t.id, s: i.sec, reden: 'gesprek ' + reden + (door && door !== 'knop' ? ' door ' + door : '') + ' · ' + i.vragen + ' vragen · eerste ' + i.eerste + ' ms · antwoord ' + i.antwoord + ' ms · ' + Object.keys(i.tel).filter(function (k) { return i.tel[k]; }).map(function (k) { return k + ' ' + i.tel[k]; }).join(' ') });
    } });
  // Wat bleef liggen toen de lijn wegviel (ook wat nog loopt): nu hij zelf weer een gesprek opent mag het, met zijn vraag erbij. Alleen van het laatste half uur,
  // hooguit twee. Pas geboekt als hij het ook zei (gezegd → los); valt de lijn weer weg, dan blijft het bewaard.
  const nogOpen = telRij().filter(function (x) { return x.apparaat === t.id && x.bewaard && !x.gespeeld && x.soort !== 'fout' && Date.now() - x.bewaard < 30 * 60000; }).slice(-2), opNog = setInterval(function () {
    if (g.dicht || !nogOpen.length) return clearInterval(opNog);
    nogOpen.slice().forEach(function (x) { if (x.soort === 'bezig') return; nogOpen.splice(nogOpen.indexOf(x), 1); if (x.soort === 'antwoord' && !x.gespeeld) g.breng('Je vroeg daarnet nog: ' + String(x.vraagtekst || '').replace(/[.?!\s]*$/, '?') + ' ' + x.spreek, x.id); });
  }, 1200);
  regelT = setInterval(function () { if (g.dicht) return clearInterval(regelT); const ap = telApparaat(req); if (telUit() || !telPraatAan() || !ap.t || ap.t.id !== t.id) g.stop('uit'); }, 2000);   // ook als de telefoon intussen is ontkoppeld if (regelT.unref) regelT.unref();
  g.doorWat = function (w) { if (!door && /^(knop|melding|geluid|rit)$/.test(String(w || ''))) door = String(w); };   // wv5328: tik op Klaar, of nam iets anders het geluid over (Onderweg 7.3)
  return g;
}

// ── de deur: zelfde controles als handleTel ──
function telPraatPad(req) { return reqPath(req) === '/tel/uit' && /[?&]lijst=praat(&|$)/.test(String(req.url || '')); }
function telPraatUpgrade(req, sock, head) {
  let t = null; const weg = function (code, tekst, reden) { telAudit({ route: '/tel/uit', m: 'WS', status: code, apparaat: t ? t.id : null, reden: 'gesprek: ' + reden }, !t);
    const b = Buffer.from(JSON.stringify({ ok: false, fout: tekst })); try { sock.end('HTTP/1.1 ' + code + ' Nee\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ' + b.length + '\r\n\r\n' + b.toString()); } catch (e) { } setTimeout(function () { try { sock.destroy(); } catch (e) { } }, 1000).unref(); };
  sock.on('error', function () {});
  (async function () {
    if (telUit()) return weg(503, 'de telefoonkoppeling staat uit (noodstop)', 'tel-uit');
    if (!(await appRolOk())) return weg(503, 'Socev draait nu op de andere kant', 'rol passief');
    const af = await appAccessOk(req, telConfig()); if (af) return weg(403, 'niet toegestaan', 'access: ' + af);
    const ap = telApparaat(req); if (!ap.t) return weg(ap.kapot ? 503 : 401, 'niet toegestaan', ap.fout || 'register');
    t = ap.t; if (telSoort(t) !== 'onderweg') return weg(404, 'onbekend', 'geen onderweg-sleutel');
    if (!telPraatAan()) return weg(409, 'het gesprek staat uit', 'uit');
    if (!appTeller('tel-alles', S.TEL_VERZOEKEN_PER_UUR, 3600000) || !appTeller('tel-praat', PRAAT_PER_UUR, 3600000)) return weg(429, 'te vaak dit uur', 'grens uur');
    if (dagSec() >= PRAAT_S_PER_DAG) return weg(429, 'genoeg gesprekken voor vandaag', 'grens dag');
    if (staat.open[t.id]) { try { staat.open[t.id].stop('nieuw gesprek'); } catch (e) { logError('tel-praat', e); } }
    const hd = WK.handdruk(req); if (!hd) return weg(400, 'geen websocket', 'handdruk');
    if (sock.destroyed) return;
    sock.write(hd); telStaat.hartslag[t.id] = Date.now(); let g = null;
    const ws = WK.open(sock, head, { data: function (b) { const p = WK.uitpak(b); if (p && g) { telStaat.hartslag[t.id] = Date.now(); g.in(p); } }, tekst: function (s) { let j = null; try { j = JSON.parse(s); } catch (e) { return; } if (j && j.stop && g) { if (g.doorWat) g.doorWat(j.door); g.stop('knop'); } }, dicht: function () { if (g) g.stop('lijn weg'); } });
    if (S.telSnelstemWarm) S.telSnelstemWarm();
    try { g = gesprek(ws, t, req); } catch (e) { ws.sluit(1011); throw e; }
    if (!g.dicht) staat.open[t.id] = g;
    telAudit({ route: '/tel/uit', m: 'WS', status: 101, apparaat: t.id, reden: 'gesprek open' });
  })().catch(function (e) { logError('tel-praat', e); weg(500, 'fout op de pod', 'uitzondering'); });
}
function telPraatInfo() { const med = function (l) { return l.length ? l.slice().sort(function (a, b) { return a - b; })[Math.floor(l.length / 2)] : null; };
  return { aan: telPraatAan(), open: Object.keys(staat.open).length, gesprekken: staat.n, minuten: Math.round(staat.sec / 6) / 10, vandaag_min: Math.round(dagSec() / 6) / 10, eerste_geluid_ms: med(staat.eerste), antwoord_ms: med(staat.antwoord), reden: staat.reden, tel: staat.tel, vanaf_versie: PRAAT_VERSIE, partner: typeof S.autoPartnerInfo === 'function' ? S.autoPartnerInfo() : null }; }
function telPraatBezig() { return Object.keys(staat.open).length; }   // een uitrol wacht tot het gesprek klaar is
  return { telPraatAan, telPraatBezig, telPraatInfo, telPraatPad, telPraatUpgrade };
};
