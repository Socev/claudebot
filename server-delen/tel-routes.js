'use strict';
// server-delen/tel-routes.js — uit server.js geknipt (regels 20120–20404 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_CHATLOG_NIET, APP_KANALEN, DEFAULT_WS, TEL_BEURTEN_PER_DAG, TEL_BEURTEN_PER_UUR, TEL_CODE_POGINGEN, TEL_KOPPEL_PER_UUR, TEL_LOPEND_MAX, TEL_MAX_BYTES, TEL_MAX_S, TEL_REGISTER, TEL_ROUTE_RE, TEL_SLEUTEL_MS, TEL_TEKST_MAX, TEL_TTL_MS, TEL_UIT, TEL_VERZOEKEN_PER_UUR, TEL_WACHT_MAX_S, appAccessOk, appChatLogVoor, appGelijk, appOntmasker, appRolOk, appSchrijfJson, appSha, appStaat, appStartBeurt, appTelegram, appTeller, appWhisper, appYmd, crypto, fs, jobs, logError, reqPath, telAntwoordPoll, telApparaat, telAudit, telBezig, telConfig, telGeluidMislukt, telIngericht, telKaartStem, telOpname, telOpruim, telOudOpzij, telRegister, telRij, telRijBewaar, telSessieOk, telSoort, telStaat, telStuur, telToken, telUit, telUitgifte, telVolgende, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): huisMeldingenRoute, telGehoord, telTerugRoute, telDagscore, locatieAppRoute, locatieRouteRoute, locatieRouteWarm, routeContext, routeOverPlek, TEL_KAARTWOORD_PER_UUR, TEL_SNEL_PER_DAG, TEL_SNEL_PER_UUR, ritRonde, telAgendaLijst, telAgendaStem, telBijVoor, telDagbericht, telDeel, telGespeeld, telGesprekRoute, telGesprekStem, telHerhaalRoute, telKaartWoordRoute, telKaartWoordStem, telKentekens, telKiesSnelMag, telKiesStart, telOchtendAanbod, telRitAuto, telRitRondeLus, telRitStop, telSnelKan, telSnelStart, middenStart, telSnelstemAan, telAutoKort, telSnelstemWarm, autoPartnerWarm, telSpreektekst, telTussenPoll, telTussenStart, telUitschrijf, telVoorstem, telTeLezenGezien, telTeLezenLijst, telTeLezenStem, telTikRoute, telUitdagingRoute, telVingerJa, telVingerPubOk, telVoorJou, telVoorstelRoute, podcastAanbod, podcastVraag
// ── routes ──
function telIsPad(req) { const p = reqPath(req); return p === '/tel' || p.indexOf('/tel/') === 0; }
function handleTel(req, res) {
  const p = reqPath(req);
  res._log = { tel: 1 };
  res._tel = { route: p.replace(/\/[0-9a-f]{16}(\/[0-9]{1,2})?$/, '').slice(0, 40), status: 0, reden: null, apparaat: null, voorAuth: true, s: undefined, tekens: undefined };
  res.on('finish', function () {
    const o = res._tel;
    if (o.stil && res.statusCode === 200) return;
    if (o.stilWeiger) return;   // wv4725
    telAudit({ route: o.route, m: req.method, status: res.statusCode, apparaat: o.apparaat, reden: o.reden, s: o.s, tekens: o.tekens, stt: o.stt }, o.voorAuth);
  });
  const weg = function (st, f, r) { req.resume(); return telWeiger(res, st, f, r); };
  if (telUit()) return weg(503, 'de telefoonkoppeling staat uit (noodstop)', fs.existsSync(TEL_UIT) ? 'tel-uit' : 'app-uit');
  const route = req.method + ' ' + p;
  if (!TEL_ROUTE_RE.test(p) || !/^(GET \/tel\/(uit|deel\/)|POST \/tel\/(koppel|beurt|uit|gespeeld\/))/.test(route)) return weg(404, 'onbekend', 'pad/methode');
  appRolOk().then(function (primair) {
    if (!primair) return weg(503, 'Socev draait nu op de andere kant; probeer het zo opnieuw', 'rol passief');
    if (route === 'POST /tel/koppel') return telKoppel(req, res);
    const cfg = telConfig();
    return appAccessOk(req, cfg).then(function (afwijzing) {
      if (afwijzing) return weg(403, 'niet toegestaan', 'access: ' + afwijzing);
      const ap = telApparaat(req);
      if (ap.kapot) return weg(503, 'telefoonregister onleesbaar; vraag de machinekamer', 'register kapot');
      if (!ap.t) {
        // wv4725: een verlopen sleutel (de oude Tasker-lus klopt elke rit ± 1×/min aan) hooguit één auditregel per apparaat per dag
        if (ap.verlopen && ap.id) { res._tel.apparaat = ap.id; const dag = appYmd(Date.now()); telStaat.verlopenDag = telStaat.verlopenDag || {}; if (telStaat.verlopenDag[ap.id] === dag) res._tel.stilWeiger = true; else telStaat.verlopenDag[ap.id] = dag; }
        return weg(401, ap.verlopen ? 'sleutel verlopen; koppel de telefoon opnieuw in de app' : 'niet toegestaan', ap.fout);
      }
      const t = ap.t;
      res._tel.voorAuth = false; res._tel.apparaat = t.id;
      telStaat.soort[t.id] = telSoort(t);   // wv3700
      if (route === 'POST /tel/uit' && /^\/tel\/uit\?lijst=route$/.test(String(req.url || ''))) return telRoute(req, res, t);   // wv5318: eigen teller, zodat een rit nooit de vragen opmaakt
      if (route === 'POST /tel/uit' && /^\/tel\/uit\?lijst=monteur$/.test(String(req.url || ''))) return typeof S.telMonteur === 'function' ? S.telMonteur(req, res, t) : weg(404, 'onbekend', 'monteur');   // wv5350: eigen teller en eigen grens
      if (route === 'POST /tel/uit' && /^\/tel\/uit\?lijst=meldingen$/.test(String(req.url || ''))) return telMeldingen(req, res, t);   // wv5457: eigen teller
      if (!appTeller('tel-alles', TEL_VERZOEKEN_PER_UUR, 3600000)) return weg(429, 'te veel verzoeken', 'grens alles');
      if (route === 'POST /tel/beurt') return telBeurt(req, res, t);
      if (route === 'POST /tel/uit') return telLocatie(req, res, t);   // wv5311
      req.resume();
      if (route === 'GET /tel/uit') return telUitRoute(req, res, t);
      if (route.indexOf('GET /tel/deel/') === 0) { const d = p.split('/'); return S.telDeel(req, res, t, d[3], Number(d[4])); }
      if (route.indexOf('POST /tel/gespeeld/') === 0) return S.telGespeeld(req, res, t, p.split('/')[3]);
      return telWeiger(res, 404, 'onbekend', 'route');
    });
  }).catch(function (e) {
    logError('tel', e);
    if (!res.headersSent) { req.resume(); telWeiger(res, 500, 'fout op de pod', 'uitzondering'); }
  });
}

// Klein lichaam (koppel): hooguit 256 bytes, elk Content-Type (Tasker stuurt de body zoals hij is).
function telKlein(req, cb, max) {
  max = max || 256;
  const d = []; let n = 0, af = false;
  req.on('data', function (c) { if (af) return; n += c.length; if (n > max) { af = true; req.resume(); return cb('groot'); } d.push(c); });
  req.on('error', function () { if (!af) { af = true; cb('lezen'); } });
  req.on('end', function () { if (af) return; af = true; cb(null, Buffer.concat(d).toString('utf8')); });
}
function telKoppel(req, res) {
  if (!telIngericht()) { req.resume(); return telWeiger(res, 503, 'niet ingericht', 'niet ingericht'); }
  // Zonder open code: kale 401 zonder de teller te verbruiken (anders blokkeren 10 kale verzoeken Davids koppelen een uur; Fable #5)
  if (!telStaat.code || Date.now() > telStaat.code.tot) { telStaat.code = null; req.resume(); return telWeiger(res, 401, 'geen geldige koppelcode; maak een nieuwe in de app', 'geen code'); }
  if (!appTeller('tel-koppel', TEL_KOPPEL_PER_UUR, 3600000)) { req.resume(); return telWeiger(res, 429, 'te veel pogingen dit uur', 'grens koppel'); }
  telKlein(req, function (fout, tekst) {
    if (fout) return telWeiger(res, 400, 'ongeldig verzoek', 'body ' + fout);
    let code = '', soort = 'tasker', pub = null, bewijs = null;
    try {
      const j = JSON.parse(tekst); code = String(j && typeof j === 'object' ? j.code : j);
      if (j && typeof j === 'object' && j.app === 'onderweg') soort = 'onderweg';   // wv3700; zonder app = Tasker (Codex MOET 2)
      if (soort === 'onderweg' && typeof j.pub === 'string' && typeof j.bewijs === 'string') { pub = j.pub; bewijs = j.bewijs; }   // wv3862
    } catch (e) { code = String(tekst); }
    code = code.replace(/[\s"'-]/g, '');
    const k = telStaat.code;
    if (!k || Date.now() > k.tot) { telStaat.code = null; return telWeiger(res, 401, 'geen geldige koppelcode; maak een nieuwe in de app', 'geen code'); }
    if (!/^\d{8}$/.test(code) || !appGelijk(appSha(code), k.hash)) {
      if (++k.pogingen >= TEL_CODE_POGINGEN) telStaat.code = null;
      return telWeiger(res, 401, 'koppelcode klopt niet', 'code fout (' + k.pogingen + ')');
    }
    telStaat.code = null;   // eenmalig
    const tok = telToken();
    if (!tok) return telWeiger(res, 503, 'niet ingericht', 'geen servicetoken');
    const sleutel = crypto.randomBytes(32).toString('hex'), id = crypto.randomBytes(8).toString('hex'), nu = new Date();
    let reg;
    try { reg = telRegister(); } catch (e) { logError('tel-register', e); return telWeiger(res, 503, 'telefoonregister onleesbaar; vraag de machinekamer', 'register kapot'); }
    // één sleutel per soort (wv3700: Tasker en Onderweg naast elkaar): opnieuw koppelen maakt alleen de oude sleutel van dezelfde soort ongeldig
    const weg = [];
    reg.apparaten.forEach(function (x) { if (x.actief && telSoort(x) === soort) { x.actief = false; x.sleutel_hash = null; x.ingetrokken_op = nu.toISOString(); x.ingetrokken_door = 'opnieuw gekoppeld'; weg.push(x.id); } });
    reg.apparaten = reg.apparaten.filter(function (x) { return Date.now() - Date.parse(x.ingetrokken_op || x.gekoppeld || 0) < 90 * 86400000; });
    const vinger = pub ? S.telVingerPubOk(pub, bewijs, code) : null;   // wv3862: fout bewijs = koppelen zonder vingerafdruk-JA
    reg.apparaten.push(Object.assign({ id: id, naam: soort === 'onderweg' ? 'Pixel (Onderweg)' : 'Pixel (Tasker)', soort: soort, sleutel_hash: appSha(sleutel), app_apparaat: k.app_apparaat, gekoppeld: nu.toISOString(),
      verloopt: new Date(nu.getTime() + TEL_SLEUTEL_MS).toISOString(), actief: true },
      vinger ? { vinger_pub: vinger.pub, vinger_id: vinger.id, vinger_sinds: nu.toISOString() } : {}));
    try { appSchrijfJson(TEL_REGISTER, reg); } catch (e) { logError('tel-register-schrijf', e); return telWeiger(res, 503, 'opslaan op de pod mislukte; probeer het opnieuw', 'register schrijven'); }
    weg.forEach(function (a) { telAntwoordPoll(a, { ok: true, bezig: 'nee', reden: 'opnieuw gekoppeld' }); });
    res._tel.voorAuth = false; res._tel.apparaat = id; res._tel.reden = 'gekoppeld (' + soort + ')' + (vinger ? ' met vingerafdruk-JA ' + vinger.id : pub ? ' (vingerafdruk-bewijs klopt niet)' : '');
    appTelegram('Socev-app: ' + (soort === 'onderweg' ? 'de app Onderweg' : 'Tasker') + ' op de telefoon is gekoppeld (spraak in de auto' + (vinger ? ', met JA via vingerafdruk' : '') + '). Niet jij? /app-noodstop en meld het de machinekamer.');
    telStuur(res, 200, Object.assign({ ok: true, sleutel: sleutel, cf_id: tok.client_id, cf_geheim: tok.client_secret, apparaat: id, verloopt: reg.apparaten[reg.apparaten.length - 1].verloopt },
      soort === 'onderweg' ? { vingerja: vinger ? 'ja' : 'nee' } : {}));
  }, 1024);
}

function telBeurt(req, res, t) {
  const weg = function (st, f, r) { req.resume(); return telWeiger(res, st, f, r); };
  // wv3826 (434): kop X-Tel-Snel: 1 = snelle vraag via Zoek snel (geen Socev-beurt); alleen Onderweg
  const snel = req.headers['x-tel-snel'] !== undefined;
  if (snel && (String(req.headers['x-tel-snel']).trim() !== '1' || telSoort(t) !== 'onderweg')) return weg(404, 'onbekend', 'snel: ' + (telSoort(t) !== 'onderweg' ? 'geen onderweg-sleutel' : 'kop'));
  // wv3878 (één microfoon): kop X-Tel-Kies: 1 = de pod kiest: eerst Zoek snel, niets gevonden = gewone Socev-beurt. Alleen Onderweg.
  const kies = req.headers['x-tel-kies'] !== undefined;
  if (kies && (String(req.headers['x-tel-kies']).trim() !== '1' || telSoort(t) !== 'onderweg' || snel)) return weg(404, 'onbekend', 'kies: ' + (telSoort(t) !== 'onderweg' ? 'geen onderweg-sleutel' : 'kop'));
  // wv4016: kop X-Tel-Bij: <stem van een stuk> = 🎤 Reageer op een punt of vraag van de gespreksbriefing (alleen Onderweg; niet met snel of kies)
  const bij = req.headers['x-tel-bij'] !== undefined ? String(req.headers['x-tel-bij']).trim() : null;
  if (bij !== null && (!/^[a-f0-9]{12}$/.test(bij) || telSoort(t) !== 'onderweg' || snel || kies)) return weg(404, 'onbekend', 'bij: ' + (telSoort(t) !== 'onderweg' ? 'geen onderweg-sleutel' : 'kop'));
  // wv4739 (K2): kop X-Tel-Kaart: <id>.<tekst_id> = een gesproken antwoord op die Voor jou-kaart in de rit-ronde (ja/nee/gedaan/later/herhaal);
  // nooit een Socev-beurt (zie telKaartWoord)
  const kaartKop = req.headers['x-tel-kaart'] !== undefined ? String(req.headers['x-tel-kaart']).trim() : null;
  const kaartM = kaartKop !== null ? /^([1-9]\d{0,8})\.([a-f0-9]{8})$/.exec(kaartKop) : null;
  if (kaartKop !== null && (!kaartM || telSoort(t) !== 'onderweg' || snel || kies || bij !== null || !S.ritRonde)) return weg(404, 'onbekend', 'kaart: ' + (telSoort(t) !== 'onderweg' ? 'geen onderweg-sleutel' : 'kop'));
  if (!telSessieOk(t)) return weg(423, 'open eerst even de Socev-app', 'geen app-sessie');
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const tekstSoort = ct === 'text/plain';
  if (!tekstSoort && !/^(audio\/[a-z0-9.+-]+|video\/3gpp|application\/octet-stream)$/.test(ct)) return weg(415, 'alleen een opname of tekst', 'soort ' + ct.slice(0, 30));
  const max = tekstSoort ? TEL_TEKST_MAX * 4 : TEL_MAX_BYTES;
  const lengte = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
  if (lengte !== null && !(Number.isInteger(lengte) && lengte >= 0)) return weg(400, 'ongeldig verzoek', 'lengte');
  if (lengte !== null && lengte > max) return weg(413, tekstSoort ? 'te lang (hooguit ' + TEL_TEKST_MAX + ' tekens)' : 'opname te groot (hooguit 5 MB)', 'te groot ' + lengte);
  const lopend = telRij().filter(function (x) { return x.soort === 'bezig'; }).length + telStaat.inBehandeling;
  if (lopend >= TEL_LOPEND_MAX) return weg(429, 'Socev is nog bezig met je vorige vragen', 'grens lopend');
  if (kaartM) {   // wv4739: eigen grens, telt niet als vraag
    if (!appTeller('tel-kaartwoord', S.TEL_KAARTWOORD_PER_UUR, 3600000)) return weg(429, 'te vaak dit uur; tik op de knoppen', 'grens kaartwoord');
  } else if (snel) {
    const zs = S.telSnelKan(t);
    if (zs) return weg(zs[0], zs[1], zs[2]);
    if (!appTeller('tel-snel', S.TEL_SNEL_PER_UUR, 3600000)) return weg(429, 'te veel snelle vragen dit uur', 'grens snel uur');
    if (!appTeller('tel-sneldag', S.TEL_SNEL_PER_DAG, 86400000)) return weg(429, 'genoeg snelle vragen voor vandaag', 'grens snel dag');
  } else {
    if (!appTeller('tel-beurt', TEL_BEURTEN_PER_UUR, 3600000)) return weg(429, 'te veel vragen dit uur', 'grens uur');
    if (!appTeller('tel-beurtdag', TEL_BEURTEN_PER_DAG, 86400000)) return weg(429, 'genoeg vragen voor vandaag', 'grens dag');
  }
  telStaat.inBehandeling++;
  let vrij = false;
  const klaar = function () { if (!vrij) { vrij = true; telStaat.inBehandeling--; } };
  res.on('close', klaar);
  let stukken = [], n = 0, af = false;
  const mis = function (st, f, r) { if (af) return; af = true; stukken = []; klaar(); telWeiger(res, st, f, r); req.resume(); };
  req.on('aborted', function () { mis(400, 'opname afgebroken', 'afgebroken'); });
  req.on('error', function () { mis(400, 'opname afgebroken', 'afgebroken'); });
  req.on('data', function (c) {
    if (af) return;
    n += c.length;
    if (n > max) return mis(413, tekstSoort ? 'te lang (hooguit ' + TEL_TEKST_MAX + ' tekens)' : 'opname te groot (hooguit 5 MB)', 'te groot (stroom)');
    stukken.push(c);
  });
  req.on('end', function () {
    if (af) return;
    af = true;
    const buf = Buffer.concat(stukken, n);
    stukken = [];
    (async function () {
      let tekst;
      const k = { in: tekstSoort ? 'tekst' : null };
      if (tekstSoort) {
        tekst = buf.toString('utf8').replace(/\r\n?/g, '\n').trim();
        if (tekst.length > TEL_TEKST_MAX) return telWeiger(res, 413, 'te lang (hooguit ' + TEL_TEKST_MAX + ' tekens)', 'te lang');
        res._tel.tekens = tekst.length;
      } else {
        const o = telOpname(buf);
        if (!o) return telWeiger(res, 400, 'geen geldige opname (MPEG4/AAC, 3GPP of WAV)', 'opname onbekend');
        res._tel.s = Math.round(o.s);
        if (o.s > TEL_MAX_S + 5) return telWeiger(res, 413, 'opname te lang (hooguit 3 minuten)', 'te lang ' + Math.round(o.s) + ' s');
        if (o.s < 0.3) return telWeiger(res, 422, 'ik heb je niet verstaan', 'te kort');
        if (!process.env.CLOUDFLARE_AI_TOKEN_AUTO) return telWeiger(res, 503, 'uitschrijven staat nu niet aan op de pod', 'geen whisper-sleutel');
        k.t0 = Date.now(); k.in = o.soort; k.s = Math.round(o.s * 10) / 10; res._tel.stt = 1;
        const t0 = Date.now();
        try {
          const uit = S.telUitschrijf ? await S.telUitschrijf(buf, { t: t, soort: o.soort, s: o.s }) : { tekst: await appWhisper(buf) };   // wv5215
          tekst = uit.tekst; k.stt_weg = uit.weg; k.stt_ms = Date.now() - t0;
        } catch (e) {
          logError('tel-whisper', e);
          return telWeiger(res, 503, 'uitschrijven lukte niet', 'whisper: ' + String(e && e.message || e).slice(0, 60));
        }
        res._tel.tekens = tekst.length;
      }
      if (!tekst || !/[\p{L}\p{N}]/u.test(tekst)) return telWeiger(res, 422, 'ik heb je niet verstaan', 'niets verstaan');
      if (telUit()) return telWeiger(res, 503, 'de telefoonkoppeling staat uit (noodstop)', 'uit (tijdens het verzoek)');
      if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait nu op de andere kant; probeer het zo opnieuw', 'rol passief (tijdens)');
      if (kaartM) return S.telKaartWoordStem(req, res, t, Number(kaartM[1]), kaartM[2], tekst);   // wv4739
      if (telSoort(t) === 'onderweg') { const oz = telOudOpzij(t.id); if (oz) telAudit({ route: '/tel/beurt', m: 'POST', status: 202, apparaat: t.id, reden: 'oud antwoord opzij ' + oz }); }   // wv5206
      if (!bij && typeof S.podcastVraag === 'function' && S.podcastVraag(res, t, tekst)) return;   // wv5386: "speel de podcast"
      if (snel) return S.telSnelStart(res, t, tekst, k);   // wv3826
      if (kies && S.telKiesSnelMag(t, tekst)) return S.telKiesStart(res, t, tekst, k);   // wv3878; anders meteen een gewone beurt
      if (kies) k.kies = 'socev';
      let extra = '';
      if (bij) {   // wv4016
        const bv = await S.telBijVoor(t, tekst, bij);
        if (bv.klaar) { res._tel.reden = bv.reden; return telStuur(res, bv.status, bv.body); }
        extra = bv.extra; k.bij = 'ja';
      }
      const st = await telBeurtStart(t, tekst, extra);
      if (!st.job_id) return telWeiger(res, 503, 'Socev kan nu geen beurt starten; probeer het zo opnieuw', 'start ' + st.fout);
      k.tekens_in = tekst.length;
      telRij().push({ id: st.job_id, vr: st.job_id, apparaat: t.id, soort: 'bezig', t_start: Date.now(), tot: Date.now() + TEL_TTL_MS, k: k });
      telRijBewaar();
      res._tel.reden = 'beurt ' + st.job_id;
      telStuur(res, 202, Object.assign({ ok: true, id: st.job_id }, telSoort(t) === 'onderweg' ? { verstaan: tekst.slice(0, 600) } : {}));   // wv3700
      if (!tekstSoort && S.telTussenStart) S.telTussenStart(t, { vr: st.job_id, tekst: tekst });   // wv5215: meteen een stem
    })().catch(function (e) { logError('tel-beurt', e); telWeiger(res, 500, 'fout op de pod', 'uitzondering beurt'); }).finally(klaar);
  });
}

// De gewone Socev-beurt uit de auto: chat_log-rij met [AUTO] en de beurt in het hoofdkanaal (ook de terugval van de keuze-microfoon, wv3878).
// wv3931 (2C77): de chat_log-rij gaat pas bij de start (bijStart), zoals een getypt bericht (wv2965): liep er een beurt, dan met de
// ontvangsttijd als ts (de Poortwachter koppelt hem dan nooit aan een voorstel dat pas na het inspreken kwam), anders ná de laatste rij.
async function telBeurtStart(t, tekst, extra, o) {
  const veilig = appOntmasker(tekst, 'gesproken');
  const ontvangen = Date.now();
  const bezig = Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === APP_KANALEN.hoofd && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
  const vlug = telSoort(t) === 'onderweg' && S.telSnelstemAan && S.telSnelstemAan();   // wv5215: eerst het antwoord, kort; en de eerste zin alvast inspreken
  const plek = typeof S.routeContext === 'function' && telSoort(t) === 'onderweg' ? S.routeContext() : '', gemist = typeof S.telGehoord !== 'undefined' && S.telGehoord ? S.telGehoord.staart() : '', overPlek = typeof S.routeOverPlek === 'function' && S.routeOverPlek(tekst);   // wv5318: waar hij is, uit het geheugen; de kleine zoeksessie kent zijn plek niet
  const jid = vlug ? crypto.randomBytes(8).toString('hex') : undefined, midden = jid && o && o.midden && !overPlek && typeof S.middenStart === 'function' ? S.middenStart('hoofd', tekst, jid, {}) : null;   // wv5214: de kleine zoeksessie; weet die het zeker, dan is dat het antwoord
  const st = await appStartBeurt({ id: t.app_apparaat || t.id }, 'hoofd', '[AUTO] ' + veilig + (extra || '') + plek + gemist + (vlug ? S.telAutoKort : ''),   // wv4016: extra = context van 🎤 Reageer
    { beurt_id: null, soort: 'tel', eigen: 'auto', tekst: '[AUTO] ' + tekst, tel: t.id, job_id: jid, bijStartVoor: midden ? function () { return midden.wacht(); } : undefined, bijStart: function () { return telHoofdStart(bezig, veilig, ontvangen); } });
  if (vlug && st && st.job_id && !(o && o.praat)) S.telVoorstem(st.job_id, S.telSpreektekst);
  return st;
}
function telHoofdStart(wachtte, veilig, ontvangen) {
  const ts = wachtte ? ontvangen : Math.max(Date.now(), (appStaat.chatlogLaatsteTs || 0) + 2);
  return appChatLogVoor('hoofd', [{ rol: 'david', ts: ts, bevestiging: 'gesproken', tekst: '[AUTO] ' + veilig }])
    .then(function (g) { return g ? '' : APP_CHATLOG_NIET; }, function (e) { logError('app-chatlog', e); return APP_CHATLOG_NIET; });
}

function telUitRoute(req, res, t) {
  const q = new URLSearchParams(String(req.url || '').split('?')[1] || '');
  const w = q.has('wacht') ? Number(q.get('wacht')) : 0;
  if (!Number.isInteger(w) || w < 0 || w > TEL_WACHT_MAX_S) return telWeiger(res, 400, 'wacht moet 0 tot ' + TEL_WACHT_MAX_S + ' zijn', 'wacht');
  if (q.has('lijst')) {   // wv3700 voorjou, wv3770 dagbericht, wv3771 voorstel en kaartstem
    if (/^(gesprek|gesprekstem|telezen|telezenstem|kaartstem|voorstel|woord)$/.test(q.get('lijst')) || (q.get('lijst') === 'dagbericht' && q.get('audio') === '1')) (telStaat.lijstT = telStaat.lijstT || {})[t.id] = Date.now();   // wv5215: Onderweg speelt zelf iets af, dan geen tussenzin
    if (q.get('lijst') === 'voorjou') return S.telVoorJou(req, res, t);
    if (q.get('lijst') === 'dagbericht') return S.telDagbericht(req, res, t, q.get('audio') === '1');
    if (q.get('lijst') === 'kaartstem') return telKaartStem(req, res, t, String(q.get('id') || ''));   // wv3771
    if (q.get('lijst') === 'voorstel') return S.telVoorstelRoute(req, res, t, String(q.get('id') || ''), String(q.get('keuze') || ''), String(q.get('tekst_id') || ''));   // wv3771
    if (q.get('lijst') === 'telezen') return S.telTeLezenLijst(req, res, t);   // wv3826 (484)
    if (q.get('lijst') === 'telezenstem') return S.telTeLezenStem(req, res, t, String(q.get('sleutel') || ''), String(q.get('deel') || ''));
    if (q.get('lijst') === 'telezengezien') return S.telTeLezenGezien(req, res, t, String(q.get('sleutel') || ''));
    if (q.get('lijst') === 'uitdaging') return S.telUitdagingRoute(req, res, t);   // wv3862: echte JA met vingerafdruk
    if (q.get('lijst') === 'vingerja') return S.telVingerJa(req, res, t, q);
    if (q.get('lijst') === 'agenda') return S.telAgendaLijst(req, res, t);   // wv3878: de regel "Straks 9:00 …" en "lees mijn dag voor"
    if (q.get('lijst') === 'agendastem') return S.telAgendaStem(req, res, t);
    if (q.get('lijst') === 'kentekens') return S.telKentekens(req, res, t);   // wv4644: de laatst gespotte kentekens (Onderweg › Kentekens)
    if (q.get('lijst') === 'gesprek') return S.telGesprekRoute(req, res, t);   // wv4016: de briefing als gesprek
    if (q.get('lijst') === 'gesprekstem') return S.telGesprekStem(req, res, t, String(q.get('s') || ''));
    if (q.get('lijst') === 'tik') return S.telTikRoute(req, res, t, q);   // wv4016: een tik op JA/NEE = de knopdruk (niet gevoelig)
    if (q.get('lijst') === 'woord') return S.telKaartWoordRoute(req, res, t, q);   // wv4739: GEDAAN / JA / NEE in de rit-ronde (zelfde functie als de stem)
    if (q.get('lijst') === 'herhaal') return S.telHerhaalRoute(req, res, t, q);   // wv4017: eerste tik op JA bij een ✅-voorstel = de herhaalzin
    if (/^terug(audio|plek)?$/.test(q.get('lijst')) && typeof S.telTerugRoute === 'function') return S.telTerugRoute(req, res, t, q).catch(function (e) { logError('tel-terug', e); telWeiger(res, 500, 'fout op de pod', 'uitzondering'); });   // wv5391: eerdere berichten van vandaag
    if (q.get('lijst') === 'gehoord' && typeof S.telGehoord !== 'undefined' && S.telGehoord) return S.telGehoord.route(req, res, t, q);   // wv5395: tot waar een antwoord klonk
    if (q.get('lijst') === 'dagscore' && typeof S.telDagscore === 'function') return S.telDagscore(req, res, t, q);   // wv5421: hoe was je dag, op de rit naar huis
    if (q.get('lijst') === 'rit') return telRitMeldt(res, t, q);   // wv5310: begin, auto weg/terug, einde
    return telWeiger(res, 400, 'onbekende lijst', 'lijst');
  }
  res._tel.stil = true;   // de hartslag (± 1 per minuut) niet in het auditlog; alleen weigeringen
  telStaat.hartslag[t.id] = Date.now();
  // wv275: Tasker v6 meldt zijn plek mee (&plek=%SocevPlek); ongezet stuurt Tasker de letterlijke naam = niet Auto
  if (q.has('plek')) telStaat.plek[t.id] = { t: Date.now(), auto: /^auto$/i.test(String(q.get('plek') || '').trim()) };
  if (q.has('plek') && telStaat.plek[t.id].auto) { try { S.telRitAuto(t); } catch (e) { logError('tel-rit', e); } }   // wv3779: ritten (alleen Onderweg)
  telAntwoordPoll(t.id, { ok: true, bezig: telBezig(t.id), reden: 'vervangen' });   // één open lange vraag per apparaat (vóór het opruimen: Fable #3)
  if (S.telTussenPoll) S.telTussenPoll(t.id);   // wv5215: vraagt hij weer om werk, dan is een open tussenzin voorbij
  telOpruim();
  telTelefoonMeldt(t, q);
  if (telSoort(t) === 'onderweg') { const gm = telGeluidMislukt(t.id); if (gm) telAudit({ route: '/tel/uit', m: 'GET', status: 200, apparaat: t.id, reden: 'geluid niet aangekomen, opnieuw ' + gm }); }   // wv5206
  if (typeof S.locatieRouteWarm === 'function' && telSoort(t) === 'onderweg') S.locatieRouteWarm();   // wv5318
  if (typeof S.autoPartnerWarm === 'function' && telSoort(t) === 'onderweg' && telStaat.plek[t.id] && telStaat.plek[t.id].auto) S.autoPartnerWarm();   // wv5248: agenda, open punten en laatste berichten klaar vóór hij begint te praten
  if (S.telSnelstemWarm && telSoort(t) === 'onderweg') S.telSnelstemWarm();   // wv5215: openers, namen en sleutel klaar vóór de eerste vraag
  if (q.has('plek') && telStaat.plek[t.id].auto) S.telOchtendAanbod(t).catch(function (e) { logError('tel-ochtend', e); });   // wv4152
  if (q.has('plek') && telStaat.plek[t.id].auto && typeof S.podcastAanbod === 'function') S.podcastAanbod(t).catch(function (e) { logError('vakpodcast', e); });   // wv5386
  if (telSoort(t) === 'onderweg' && typeof S.telRitRondeLus === 'function') S.telRitRondeLus(t, q).catch(function (e) { logError('rit-ronde', e); });   // wv4739 (K2)
  const x = telVolgende(t.id);
  if (x) { res._tel.stil = false; res._tel.reden = 'item ' + x.soort; return telStuur(res, 200, telUitgifte(x)); }
  if (!w || telStaat.gestopt) return telStuur(res, 200, { ok: true, bezig: telBezig(t.id) });
  const p = { res: res, timer: setTimeout(function () { telAntwoordPoll(t.id, { ok: true, bezig: telBezig(t.id), reden: 'tijd' }); }, w * 1000) };
  telStaat.polls[t.id] = p;
  res.on('close', function () { if (telStaat.polls[t.id] === p) { clearTimeout(p.timer); delete telStaat.polls[t.id]; } });
}

// wv5311: metingen van Onderweg (proef naast Tasker), als inhoud op het bestaande pad; zie locatie-app.js
function telLocatie(req, res, t) {
  if (telSoort(t) !== 'onderweg' || !/^\/tel\/uit\?lijst=locatie$/.test(String(req.url || '')) || typeof S.locatieAppRoute !== 'function') { req.resume(); return telWeiger(res, 404, 'onbekend', 'locatie'); }
  telKlein(req, function (fout, tekst) {
    if (fout) return telWeiger(res, 413, 'melding te groot of afgebroken', 'locatie: body ' + fout);
    S.locatieAppRoute(res, t, tekst).catch(function (e) { logError('locatie-app', e); telWeiger(res, 500, 'fout op de pod', 'uitzondering'); });
  }, 24 * 1024);
}

// wv5457: meldingen van de Google Home-app (via Tasker en Onderweg); zie huis-meldingen.js
function telMeldingen(req, res, t) {
  if (telSoort(t) !== 'onderweg' || typeof S.huisMeldingenRoute !== 'function') { req.resume(); return telWeiger(res, 404, 'onbekend', 'meldingen'); }
  if (!appTeller('tel-meldingen', 240, 3600000)) { req.resume(); return telWeiger(res, 429, 'te veel verzoeken', 'grens meldingen'); }
  telKlein(req, function (fout, tekst) {
    if (fout) return telWeiger(res, 413, 'melding te groot of afgebroken', 'meldingen: body ' + fout);
    try { S.huisMeldingenRoute(res, t, tekst); } catch (e) { logError('huis-meldingen', e); telWeiger(res, 500, 'fout op de pod', 'uitzondering'); }
  }, 256 * 1024);
}

// wv5318: de punten van een rit; zie locatie-route.js
function telRoute(req, res, t) {
  if (telSoort(t) !== 'onderweg' || typeof S.locatieRouteRoute !== 'function') { req.resume(); return telWeiger(res, 404, 'onbekend', 'route'); }
  telKlein(req, function (fout, tekst) {
    if (fout) return telWeiger(res, 413, 'melding te groot of afgebroken', 'route: body ' + fout);
    S.locatieRouteRoute(res, t, tekst).catch(function (e) { logError('locatie-route', e); telWeiger(res, 500, 'fout op de pod', 'uitzondering'); });
  }, 64 * 1024);
}

// wv5310: Onderweg 7.0 meldt wanneer een rit begon, de auto-Bluetooth erbij kwam, wegviel of terugkwam en wanneer hij sloot. Eén auditregel per
// melding (nameting); weg of gesloten = hij luistert niet meer: open vraag dicht, plek niet meer Auto; stop sluit ook de rit.
function telRitMeldt(res, t, q) {
  const stand = String(q.get('stand') || ''), reden = String(q.get('reden') || ''), na = Number(q.get('na') || 0), s = Number(q.get('s') || 0), waar = String(q.get('waar') || '');
  if (telSoort(t) !== 'onderweg' || !/^(start|auto|los|terug|stop|uitval)$/.test(stand) || !/^[a-z]{1,12}$/.test(reden) || !Number.isInteger(na) || na < 0 || na > 604800 || !Number.isInteger(s) || s < 0 || s > 604800 || !/^[A-Za-z0-9 .,:<>_$()\/-]{0,300}$/.test(waar) || (waar && stand !== 'uitval')) return telWeiger(res, 400, 'onbekende ritmelding', 'rit');
  // wv5328: Onderweg 7.3 meldt na een plotseling einde waarom (soort, plek in de code, versie; geen inhoud). Verandert niets aan de rit.
  if (stand === 'uitval' && /^(fout|native|hangt|start|stil)$/.test(reden)) logError('onderweg-uitval', new Error(reden + (s > 60 ? ' (' + s + ' s geleden)' : '') + ': ' + waar));
  if (stand === 'stop') { const gesloten = Date.now() - s * 1000; S.telRitStop(t, gesloten, gesloten - (reden === 'bluetooth' ? na * 1000 : 0)); }
  if ((stand === 'los' || stand === 'stop') && s < 60) {
    telStaat.plek[t.id] = { t: Date.now(), auto: false };
    telAntwoordPoll(t.id, { ok: true, bezig: telBezig(t.id), reden: 'rit' });
  }
  res._tel.reden = 'rit ' + stand + ' · ' + reden + (na ? ' · na ' + na + ' s' : '') + (s > 60 ? ' · ' + s + ' s later gemeld' : '') + (waar ? ' · ' + waar : '');
  return telStuur(res, 200, { ok: true });
}

// wv622 (Tasker v7, 19-10-2026): de lus meldt zijn versie (&v=7), hoeveel aanvragen sinds de vorige geslaagde mislukten
// (&fouten=n: een netwerkgat) en de vaste zin die Tasker zelf uitsprak (&zin=<code>, bv. traag, geennet, nietverstaan). Alleen
// meten (auditregel zonder inhoud, versie in /health), met één gevolg: meldt de telefoon fouten, dan kan een item op de mislukte
// lange vraag zijn uitgegeven aan een dode verbinding. Is er sinds die uitgifte geen enkel deel gevraagd, dan heeft de telefoon
// het nooit gezien: lease los, zodat het meteen weer meegaat in plaats van na 3 min.
const TEL_ZIN_RE = /^[a-z][a-z0-9-]{1,23}$/;
function telTelefoonMeldt(t, q) {
  const v = /^[0-9]{1,3}$/.test(String(q.get('v') || '')) ? Number(q.get('v')) : null;
  const f = /^[0-9]{1,5}$/.test(String(q.get('fouten') || '')) ? Number(q.get('fouten')) : 0;
  const zin = TEL_ZIN_RE.test(String(q.get('zin') || '')) && q.get('zin') !== 'geen' ? q.get('zin') : null;
  const oud = telStaat.telefoon[t.id];
  telStaat.telefoon[t.id] = { versie: v, t: Date.now() };
  const regel = function (reden, extra) { telAudit(Object.assign({ route: '/tel/uit', m: 'GET', status: 200, apparaat: t.id, reden: reden }, extra || {})); };
  if (!oud || oud.versie !== v) regel('telefoon versie ' + (v === null ? 'onbekend' : v));
  if (zin) regel('telefoon zei ' + zin);
  if (f > 0) {
    const nu = Date.now();
    let los = 0;
    telRij().forEach(function (x) {
      if (x.apparaat === t.id && x.soort !== 'bezig' && !x.gespeeld && x.lease_tot > nu && x.uitgifte_t && !(x.deel_t >= x.uitgifte_t)) {
        x.lease_tot = 0; los++;
        if (x.soort === 'zelf' && x.aangeboden_n > 0) x.aangeboden_n--;   // het verloren aanbod telt niet als de ene herhaling (Fable wv622 #6)
      }
    });
    if (los) telRijBewaar();
    regel('telefoon netwerkgat', { fouten: f, los: los });
  }
}
  return { handleTel, telBeurtStart, telIsPad };
};
