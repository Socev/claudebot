'use strict';
// server-delen/onderweg-2bc.js — uit server.js geknipt (regels 21030–21265 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_TE_LEZEN, TEL_AFZEGGEN, TEL_LEASE_MS, TEL_TTL_MS, TEL_WACHT_MAX_S, appGeminiStem, appKort, appLeesStreng, appMoetIets, appRolOk, appSchrijfJson, appSha, appSpreektekst, appStaat, appTeLezen, appTeller, appVjAfgeleid, appVjPunten, appVoorleesDelen, crypto, jobs, logError, teLezenMod, telAudio, telDelen, telKostenRegel, telLuistert, telOchtendTel, telRij, telRijBewaar, telRitGetikt, telSessieOk, telSoort, telStaat, telStuur, telWeiger, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, routeAntwoord, telSnelstemAntwoord, telTussenDeel, telTussenWeg, zoekSnel, zoekSnelAan, zoekSnelVoer, podcastBegonnen, podcastGespeeld, telTerugMerk
// ── wv3826 (Onderweg fase 2b-b/c; besluitenpagina 434 + 484, David 21-11: "daar brengen we alles in onder", toestanden van het
// autodashboard). Ontwerp + Codex-review: mk-scripts/wv3826/ontwerp.md. Toets: test/tel-poort.sh § 8s. Geen nieuw /tel-pad (tunnel en
// Access laten er maar vijf door): de snelle vraag is een kop op POST /tel/beurt, Te lezen zijn lijsten op GET /tel/uit.
//
// 434 — snelle vraag: POST /tel/beurt met X-Tel-Snel: 1 (alleen Onderweg). Na Whisper GEEN Socev-beurt maar de kern van Zoek snel
// (zoekSnelVoer: lagen, natoets, geschiedenisregel soort zoek in hoofd.jsonl; geen chat_log, geen Opus). Het antwoord komt als gewoon item
// in de tel-rij (uitgifte, /tel/deel, /tel/gespeeld), zodat Onderweg het afspeelt zoals elk antwoord.
const TEL_SNEL_PER_UUR = 60;            // zelfde grens als Zoek snel in de app, eigen teller
const TEL_SNEL_PER_DAG = 300;
const TEL_SNEL_MS = 90 * 1000;          // zonder uitkomst na 90 s: fout-item (Zoek snel geeft het model 20 s)
const TEL_SNEL_VRAAG_MAX = 200;         // = ZOEK_SNEL_MAX
const TEL_SNEL_SPREEK_MAX = 600;
appStaat.tellers['tel-snel'] = []; appStaat.tellers['tel-sneldag'] = [];
function telSnelMod() { return typeof S.zoekSnel !== 'undefined' && S.zoekSnel && typeof S.zoekSnelVoer === 'function' && typeof S.zoekSnelAan === 'function'; }
function telSnelApparaat(t) { return { id: t.app_apparaat || t.id }; }
// null = mag; anders [status, zin, reden]
function telSnelKan(t) {
  if (!telSnelMod()) return [404, 'een snelle vraag kan nog niet op deze pod', 'snel: zoek-snel ontbreekt'];
  if (!S.zoekSnelAan()) return [409, 'Zoek snel staat uit', 'snel: zoek-snel uit'];
  const zs = appStaat.zoekSnel;
  if (zs && zs.bezig && zs.bezig[telSnelApparaat(t).id]) return [429, 'er loopt al een snelle vraag; even geduld', 'snel: bezig'];
  return null;
}
function telSnelStart(res, t, tekst, k) {
  const vraag = String(tekst).replace(/\s+/g, ' ').trim();
  if (vraag.length > TEL_SNEL_VRAAG_MAX) return telWeiger(res, 413, 'te lang voor een snelle vraag; stel hem gewoon aan Socev', 'snel te lang');
  const zf = telSnelKan(t);
  if (zf) return telWeiger(res, zf[0], zf[1], zf[2] + ' (tijdens)');
  const a = telSnelApparaat(t), zs = appStaat.zoekSnel = appStaat.zoekSnel || { ids: {}, bezig: {} };
  let id;
  do { id = crypto.randomBytes(8).toString('hex'); } while ((typeof jobs !== 'undefined' && jobs[id]) || telRij().some(function (y) { return y.id === id; }));
  zs.bezig[a.id] = true;
  k.snel = 1; k.tekens_in = vraag.length;
  telRij().push({ id: id, apparaat: t.id, soort: 'bezig', snel: true, t_start: Date.now(), tot: Date.now() + TEL_TTL_MS, k: k });
  telRijBewaar();
  res._tel.reden = 'snel ' + id;
  telStuur(res, 202, { ok: true, id: id, verstaan: vraag.slice(0, 600), snel: 'ja' });
  Promise.resolve().then(function () { const weg = typeof S.routeAntwoord === 'function' ? S.routeAntwoord(vraag) : null; return weg ? { status: 200, j: { ok: true, soort: 'antwoord', tekst: weg.tekst } } : S.zoekSnelVoer(a, id, vraag, true); })
    .then(function (r) { telNaSnel(id, r && r.status === 200 ? r.j : null); }, function (e) { logError('tel-snel', e); telNaSnel(id, null); })
    .finally(function () { delete zs.bezig[a.id]; });
}
// Wat hardop gaat: de zin van Zoek snel, plus de waarden die er niet al in staan; niets gevonden = de melding. Geen bronnen (die staan in de app).
function telSnelSpreek(j) {
  let s;
  if (j.soort === 'antwoord') {
    const tekst = String(j.tekst || '').trim();
    const w = (Array.isArray(j.waarden) ? j.waarden : []).filter(function (v) { return v && typeof v.waarde === 'string' && v.waarde && tekst.indexOf(v.waarde) < 0; })
      .slice(0, 5).map(function (v) { return (v.label ? String(v.label) + ': ' : '') + v.waarde; });
    s = [tekst].concat(w).filter(Boolean).join('\n');
  } else s = [String(j.melding || 'Niet gevonden.'), String(j.tekst || '')].filter(function (x) { return x.trim(); }).join(' ');
  s = appSpreektekst(s);
  if (s.length > TEL_SNEL_SPREEK_MAX) s = telKnipZin(s, TEL_SNEL_SPREEK_MAX) + ' De rest staat in de app.';
  return s || 'Niets gevonden.';
}
function telKnipZin(s, max) {
  const d = s.slice(0, max), i = Math.max(d.lastIndexOf('. '), d.lastIndexOf('.\n'), d.lastIndexOf('? '), d.lastIndexOf('! '));
  return (i > max / 2 ? d.slice(0, i + 1) : d.replace(/\s+\S*$/, '') + '…').trim();
}
function telNaSnel(id, j) {
  const x = telRij().find(function (y) { return y.id === id; });
  if (!x || x.soort !== 'bezig') return;
  const nu = Date.now();
  x.soort = j && j.ok ? 'antwoord' : 'fout';
  x.spreek = x.soort === 'fout' ? TEL_AFZEGGEN : telSnelSpreek(j);
  x.rest = false; x.vraag = null;
  x.t_klaar = nu; x.tot = nu + TEL_TTL_MS; delete telStaat.delen[x.id]; delete telStaat.audio[x.id];
  x.k = x.k || {};
  x.k.beurt_s = x.t_start ? Math.round((nu - x.t_start) / 100) / 10 : null; x.k.spreek_tekens = x.spreek.length; x.k.zoek = j ? String(j.soort || '').slice(0, 12) : 'fout';
  if (x.vr && S.telTussenWeg) S.telTussenWeg(x.vr);   // wv5215
  telRijBewaar();
  telWek(x.apparaat);
  if (telLuistert(x.apparaat) && !telStaat.gestopt) { const p = telAudio(x, 1); if (p) p.catch(function () {}); }
}

// 484 — "lees voor wat er ligt": Te lezen (zelfde lijst als de app: appTeLezen, met Moet iets eruit) in de auto. Alleen Onderweg, zelfde
// sloten als Voor jou. lijst=telezen: titels zonder tekst. lijst=telezenstem&sleutel&deel: het stuk (alleen vóór "Verder in de app:",
// ± 1.500 tekens) in delen met de pod-stem; 80 stemaanroepen per dag (± 30 stukken). lijst=telezengezien&sleutel: het punt op gezien via te-lezen.js zet()
// (zoals het vinkje in de app: alleen id + tijd, terug te zetten), alleen als deze sleutel alle delen van dit stuk het afgelopen uur
// kreeg (= helemaal voorgelezen). Nooit een knopdruk: geen vragen.json, kaart, chat_log of beurt.
const TEL_TELEZEN_MAX = 15;
const TEL_TELEZEN_TEKENS = 1500;
const TEL_TELEZEN_PER_UUR = 60;
const TEL_TELEZEN_GEZIEN_PER_UUR = 120;
const TEL_TELEZEN_STEM_PER_DAG = 80;   // elke echte stemaanroep telt (ook vooruitladen en opnieuw na een fout; Codex MOET 1). Een deel ± 900 tekens
                                         // ± 45 s ± $0,01; een stuk van 1.500 tekens = 2–3 delen ± $0,02: hooguit ± $0,80 per dag (± 30 stukken)
const TEL_TELEZEN_GEHAALD_MS = 60 * 60 * 1000;
const TEL_TELEZEN_AUDIO_MAX = 12;
const TEL_SLEUTEL_TL_RE = /^t:[a-f0-9]{16}$/;
appStaat.tellers['tel-telezen'] = []; appStaat.tellers['tel-telezen-gezien'] = []; appStaat.tellers['tel-telezenstem'] = [];
telStaat.telezen = { audio: {}, gehaald: {} };
async function telOwSloten(res, t, naam, teller, max) {
  if (telSoort(t) !== 'onderweg') { telWeiger(res, 404, 'onbekend', naam + ': geen onderweg-sleutel'); return false; }
  if (!telSessieOk(t)) { telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (' + naam + ')'); return false; }
  if (typeof teLezenMod === 'undefined' || !teLezenMod) { telWeiger(res, 404, 'Te lezen zit niet in deze versie van de pod', naam + ': module'); return false; }
  if (teller && !appTeller(teller, max, 3600000)) { telWeiger(res, 429, 'te vaak dit uur', 'grens ' + naam); return false; }
  if (!(await appRolOk())) { telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (' + naam + ')'); return false; }
  return true;
}
async function telTeLezenPunten() {
  const nu = Date.now();
  let moet = [];
  try { const punten = await appVjPunten(); moet = (await appMoetIets(punten, nu, await appVjAfgeleid(punten, nu))) || []; } catch (e) { logError('tel-telezen', e); moet = []; }
  const tl = await appTeLezen(null, moet, nu);
  return (tl && Array.isArray(tl.punten) ? tl.punten : []).filter(function (p) { return p && TEL_SLEUTEL_TL_RE.test(String(p.sleutel)); });
}
function telTeLezenTitel(p) {
  const kaal = function (x) { return String(x).replace(/\*\*|__|`/g, ''); };
  if (p.titel) return appKort(kaal(p.titel), 120);
  if (p.van) return 'Antwoord op: ' + appKort(kaal(p.van), 80);
  const r = String(p.bericht || '').split('\n').map(function (z) { return z.replace(/[#*_`>|]/g, '').trim(); }).find(function (z) { return /[\p{L}\p{N}]/u.test(z); });
  return appKort(r || 'Bericht', 80);
}
// De tekst die hardop gaat: titel, dan het bericht tot "Verder in de app:", zonder opmaak, geknipt op ± 1.500 tekens (zinsgrens).
function telTeLezenTekst(p) {
  let t = String(p.bericht || '').replace(/\r\n?/g, '\n');
  const m = /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:/im.exec(t);
  if (m) t = t.slice(0, m.index);
  let s = appSpreektekst(t);
  if (s.length > TEL_TELEZEN_TEKENS) s = telKnipZin(s, TEL_TELEZEN_TEKENS) + '\nDe rest staat in de app.';
  else if (p.afgekapt || m) s += '\nDe rest staat in de app.';
  const kop = appSpreektekst(telTeLezenTitel(p));
  return (kop ? kop + '\n' : '') + (s || 'Dit bericht heeft geen tekst om voor te lezen.');
}
function telTeLezenDelen(p) { return appVoorleesDelen(telTeLezenTekst(p)); }
async function telTeLezenLijst(req, res, t) {
  if (!(await telOwSloten(res, t, 'telezen', 'tel-telezen', TEL_TELEZEN_PER_UUR))) return;
  let punten;
  try { punten = await telTeLezenPunten(); } catch (e) { logError('tel-telezen', e); return telWeiger(res, 503, 'Te lezen is nu niet te lezen', 'telezen lezen'); }
  const lijst = punten.slice(0, TEL_TELEZEN_MAX).map(function (p) {
    return { sleutel: p.sleutel, soort: p.soort, titel: telTeLezenTitel(p), delen: telTeLezenDelen(p).length, t: p.t };
  });
  res._tel.reden = 'telezen ' + lijst.length;
  telStuur(res, 200, { ok: true, telezen: lijst, meer: Math.max(0, punten.length - lijst.length) });
}
async function telTeLezenPunt(res, sl) {
  if (!TEL_SLEUTEL_TL_RE.test(sl)) { telWeiger(res, 400, 'ongeldig stuk', 'telezen sleutel'); return null; }
  let punten;
  try { punten = await telTeLezenPunten(); } catch (e) { logError('tel-telezen', e); telWeiger(res, 503, 'Te lezen is nu niet te lezen', 'telezen lezen'); return null; }
  const p = punten.find(function (x) { return x.sleutel === sl; });
  if (!p) { telWeiger(res, 404, 'dit stuk staat niet meer bij Te lezen', 'telezen weg'); return null; }
  return p;
}
// wv4852 (David 16-12-2026 08:31, in de auto: "Kun jij die berichtjes ter info samenvatten en hier vertellen?"): POST /smal/te-lezen voor
// Socev (skill voor-jou-beheer/te-lezen.py). Dezelfde open punten als Onderweg voorleest (telTeLezenPunten: zonder Moet iets en zonder wat
// David al afvinkte), alleen lezen; afvinken blijft de app. Zonder sleutel: per punt titel en de voorleestekst (± 1.500 tekens, zoals
// Onderweg); met sleutel (t:<job>): dat ene punt met de volle tekst (tot 6.000 tekens, de grens van Te lezen zelf).
const TEL_TELEZEN_SMAL_MAX = 40;
async function teLezenSmal(d) {
  d = d || {};
  if (typeof teLezenMod === 'undefined' || !teLezenMod) return { status: 404, j: { ok: false, fout: 'Te lezen zit niet in deze versie van de pod' } };
  const sl = d.sleutel == null || d.sleutel === '' ? '' : String(d.sleutel);
  if (sl && !TEL_SLEUTEL_TL_RE.test(sl)) return { status: 400, j: { ok: false, fout: 'sleutel is t:<16 tekens>' } };
  let punten;
  try { punten = await telTeLezenPunten(); } catch (e) { logError('smal-te-lezen', e); return { status: 503, j: { ok: false, fout: 'Te lezen is nu niet te lezen' } }; }
  const kop = function (p) {
    return { sleutel: p.sleutel, soort: p.soort, kanaal: p.kanaal, t: p.t, titel: telTeLezenTitel(p), van: p.van || null, merk: p.merk || null,
      mislukt: p.ok === false, auto: p.auto || null, bestanden: Array.isArray(p.bestanden) ? p.bestanden.length : 0 };
  };
  if (sl) {
    const p = punten.find(function (x) { return x.sleutel === sl; });
    if (!p) return { status: 404, j: { ok: false, fout: 'dit stuk staat niet (meer) bij Te lezen' } };
    return { status: 200, j: { ok: true, punt: Object.assign(kop(p), { tekst: String(p.bericht || ''), afgekapt: !!p.afgekapt }) } };
  }
  const lijst = punten.slice(0, TEL_TELEZEN_SMAL_MAX).map(function (p) {
    const t = telTeLezenTekst(p);   // knipt bij "Verder in de app:", op ± 1.500 tekens of bij de grens van Te lezen, en zegt dat dan op de laatste regel
    return Object.assign(kop(p), { tekst: t, ingekort: /\nDe rest staat in de app\.$/.test(t) });
  });
  return { status: 200, j: { ok: true, open: punten.length, punten: lijst, meer: Math.max(0, punten.length - lijst.length), bijgewerkt: new Date().toISOString() } };
}
async function telTeLezenStem(req, res, t, sl, deelT) {
  if (!(await telOwSloten(res, t, 'telezenstem', null, 0))) return;
  if (!/^[1-9]\d?$/.test(deelT)) return telWeiger(res, 400, 'ongeldig deel', 'telezenstem deel');
  const p = await telTeLezenPunt(res, sl);
  if (!p) return;
  const d = telTeLezenDelen(p), n = Number(deelT);
  if (n > d.length) return telWeiger(res, 404, 'geen deel', 'telezenstem deel ' + n);
  if (!process.env.GEMINI_API_KEY_AUTO) return telWeiger(res, 503, 'voorlezen staat nu niet aan op de pod', 'geen gemini-sleutel');
  const tz = telStaat.telezen, vers = appSha(d.join('\n')).slice(0, 12);
  const maak = function (m) {   // audio van deel m (Promise), of null als het dagplafond op is
    const key = sl + ':' + vers + ':' + m;
    if (tz.audio[key]) return tz.audio[key];
    if (!appTeller('tel-telezenstem', TEL_TELEZEN_STEM_PER_DAG, 86400000)) return null;   // vóór elke echte aanroep
    const ks = Object.keys(tz.audio);
    if (ks.length >= TEL_TELEZEN_AUDIO_MAX) delete tz.audio[ks[0]];
    const pr = tz.audio[key] = appGeminiStem(d[m - 1], {});
    pr.catch(function () { if (tz.audio[key] === pr) delete tz.audio[key]; });
    return pr;
  };
  const pr = maak(n);
  if (!pr) return telWeiger(res, 429, 'genoeg voorgelezen voor vandaag', 'grens telezen dag');
  let wav;
  try {
    let tm = null;
    wav = await Promise.race([pr, new Promise(function (_, nee) { tm = setTimeout(function () { nee(Object.assign(new Error('duurde te lang'), { traag: true })); }, TEL_WACHT_MAX_S * 1000); })]);
    clearTimeout(tm);
  } catch (e) {
    if (!(e && e.traag)) logError('tel-telezenstem', e);
    return telWeiger(res, 503, 'inspreken lukte niet', 'telezenstem gemini');
  }
  if (n < d.length) { const v = maak(n + 1); if (v) v.catch(function () {}); }   // het volgende deel alvast
  // bijhouden welke delen dit apparaat kreeg: gezien mag pas als het hele stuk (deze versie) is opgehaald
  const gk = t.id + '|' + sl, g = tz.gehaald[gk] && tz.gehaald[gk].vers === vers ? tz.gehaald[gk] : (tz.gehaald[gk] = { vers: vers, delen: {}, t: 0 });
  g.delen[n] = 1; g.t = Date.now(); g.n = d.length;
  Object.keys(tz.gehaald).forEach(function (x) { if (Date.now() - tz.gehaald[x].t > TEL_TELEZEN_GEHAALD_MS) delete tz.gehaald[x]; });
  res._tel.reden = 'telezenstem ' + n + '/' + d.length;
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
  res.end(wav);
}
async function telTeLezenGezien(req, res, t, sl) {
  if (!(await telOwSloten(res, t, 'telezengezien', 'tel-telezen-gezien', TEL_TELEZEN_GEZIEN_PER_UUR))) return;
  const p = await telTeLezenPunt(res, sl);
  if (!p) return;
  const vers = appSha(telTeLezenDelen(p).join('\n')).slice(0, 12), g = telStaat.telezen.gehaald[t.id + '|' + sl];
  if (!g || g.vers !== vers || Date.now() - g.t > TEL_TELEZEN_GEHAALD_MS || Object.keys(g.delen).length < g.n) return telWeiger(res, 409, 'eerst helemaal voorlezen', 'telezen gezien zonder voorlezen');
  let staat;
  try { staat = appLeesStreng(APP_TE_LEZEN, {}); } catch (e) { logError('tel-telezen', e); return telWeiger(res, 503, 'Te lezen is nu niet te lezen', 'telezen staat'); }
  const z = teLezenMod.zet(staat, { job_id: p.job_id, kanaal: p.kanaal, actie: 'gezien' }, Date.now(), null);
  if (z.fout) return telWeiger(res, 409, z.fout, 'telezen gezien ' + z.fout);
  try { appSchrijfJson(APP_TE_LEZEN, z.staat); } catch (e) { logError('tel-telezen', e); return telWeiger(res, 503, 'opslaan lukte niet', 'telezen schrijven'); }
  delete telStaat.telezen.gehaald[t.id + '|' + sl];
  res._tel.reden = 'telezen gezien';
  telStuur(res, 200, { ok: true, gezien: true });
}

async function telDeel(req, res, t, id, n) {
  const x = telRij().find(function (y) { return y.id === id && y.apparaat === t.id; });
  if (x && x.tussen && n >= 1 && S.telTussenDeel) return S.telTussenDeel(res, x, n);   // wv5215: vervallen of niet gelukt = een tel stilte, nooit een fout
  if (!x || x.soort === 'bezig' || x.gespeeld || Date.now() > x.tot) return telWeiger(res, 404, 'geen deel', 'onbekend item');
  if (!Number.isInteger(n) || n < 0 || (n === 0 && !x.aankondiging) || n > telDelen(x).length) return telWeiger(res, 404, 'geen deel', 'deel ' + n + ' bestaat niet');
  if (!process.env.GEMINI_API_KEY_AUTO) return telWeiger(res, 503, 'voorlezen staat nu niet aan op de pod', 'geen gemini-sleutel');
  if (n >= 1 && x.ochtend) { if (!x.ochtend_tik) { x.ochtend_tik = Date.now(); telRijBewaar(); } telOchtendTel(x.ochtend, 'getikt'); }   // wv4152: David tikte op het aanbod (deel 0 = alleen de aankondiging; Codex MOET 1)
  if (n >= 1 && x.podcast && S.podcastBegonnen) S.podcastBegonnen(x, n);   // wv5386
  if (n >= 1) x.lease_tot = Math.max(x.lease_tot || 0, Date.now() + TEL_LEASE_MS);   // wie afspeelt, houdt het item vast (deel 0 = aankondiging niet: wv275)
  const eerste = !(x.deel_t >= x.uitgifte_t) || x.deel_n !== n;
  x.deel_t = Date.now();
  if (eerste) { x.deel_n = n; x.deel_ok = null; telRijBewaar(); }   // wv622: de telefoon heeft dit item ontvangen (op schijf: ook na een herstart niet meer vrijgeven)
  // wv5206: is dit deel echt de deur uit? deel_ok = het laatst helemaal verstuurde deel (op schijf), deelOpen = er loopt nog een verzoek
  if (n >= 1) {
    telStaat.deelOpen[x.id] = (telStaat.deelOpen[x.id] || 0) + 1;
    res.on('finish', function () { if (res.statusCode === 200 && x.deel_n === n) { x.deel_ok = n; telRijBewaar(); } });
    res.on('close', function () { if (--telStaat.deelOpen[x.id] <= 0) delete telStaat.deelOpen[x.id]; });
  }
  let wav;
  try {
    const p = telAudio(x, n);
    if (!p) return telWeiger(res, 404, 'geen deel', 'geen tekst');
    let tm = null;
    wav = await Promise.race([p, new Promise(function (_, nee) { tm = setTimeout(function () { nee(Object.assign(new Error('duurde te lang'), { traag: true })); }, TEL_WACHT_MAX_S * 1000); })]);
    clearTimeout(tm);
  } catch (e) {
    if (e && e.plafond) return telWeiger(res, 429, 'genoeg voorgelezen voor vandaag', 'grens delen dag');
    if (!(e && e.traag)) logError('tel-deel', e);
    return telWeiger(res, 503, 'inspreken lukte niet', 'gemini: ' + String(e && e.message || e).slice(0, 60));
  }
  if (typeof S.telTerugMerk === 'function') S.telTerugMerk(x, n, wav, telDelen(x));   // wv5391: terugluisteren
  if (n === 1 && S.telSnelstemAntwoord) S.telSnelstemAntwoord(x);   // wv5215: hoe lang was het stil
  // het volgende deel alvast (zonder op het antwoord te wachten)
  if (n >= 1 && n < telDelen(x).length) { const v = telAudio(x, n + 1); if (v) v.catch(function () {}); }
  res._tel.stil = true;
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': (x.ochtend || x.podcast) && n >= 1 ? 'audio/mpeg' : 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
  res.end(wav);
}

function telGespeeld(req, res, t, id) {
  const x = telRij().find(function (y) { return y.id === id && y.apparaat === t.id; });
  if (!x) return telWeiger(res, 404, 'onbekend', 'onbekend item');
  if (x.soort === 'bezig') return telWeiger(res, 409, 'nog niet klaar', 'gespeeld op een lopende beurt');   // Fable #4
  const al = !!x.gespeeld;
  if (typeof S.telGehoord !== 'undefined' && S.telGehoord) S.telGehoord.gespeeld(id, new URLSearchParams(String(req.url || '').split('?')[1] || ''));   // wv5395: tot waar het klonk, en hoe hard
  if (!al) { x.gespeeld = new Date().toISOString(); telKostenRegel(x, 'gespeeld'); telRijBewaar(); if (x.ochtend && x.ochtend_tik) telOchtendTel(x.ochtend, 'gespeeld'); if (x.podcast && S.podcastGespeeld) S.podcastGespeeld(x); if ((x.rit_ronde || x.rit_voorlees) && typeof telRitGetikt === 'function') telRitGetikt(x); }
  delete telStaat.audio[x.id];
  res._tel.reden = al ? 'gespeeld (al)' : 'gespeeld';
  res._tel.stil = false;
  telStuur(res, 200, { ok: true, al: al });
}
  return { TEL_SNEL_MS, TEL_SNEL_PER_DAG, TEL_SNEL_PER_UUR, TEL_SNEL_VRAAG_MAX, telDeel, telGespeeld, telNaSnel, telSnelApparaat, telSnelKan, telSnelStart, telTeLezenGezien, telTeLezenLijst, telTeLezenStem, teLezenSmal };
};
