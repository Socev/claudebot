'use strict';
// server-delen/inlogverloop-andere-koppelingen.js — uit server.js geknipt (regels 4474–4767 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODEX_HOME, CODEX_MK_VERBRUIK, SERVER_ECHT, account2BezwaarZonderTank, account2Token, fs, logError, ovisBoxRij, path, rolPrimair, schrijfLog, spawn, tokenGeweigerd, tokenHersteld, tokenMeldMag } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): account2Tank
// ── wv2786 (idee 38 meetpunt 3, 8-11-2026): inlogverloop-wachter voor de andere koppelingen ──────────────────────────
// WAAROM. Naast de Claude-inlogs (hierboven) draait Socev op koppelingen die stil kunnen verlopen of ingetrokken worden: de
// Google-OAuth-credentials in n8n (MailMan/Facturen hebben geen foutworkflow en hun knopen lopen door bij een fout: een dode Gmail-
// inlog gaf geen spoor), rclone-Drive (podstaat-back-up; zag alleen de Stiltewachter, na een dag, zonder handeling) en de Codex-
// inlog (reviews vallen stil terug). Gemeten 8-11 (wv2786): de credential-test van n8n (POST /credentials/{id}/test) zegt 'OK'
// zonder bij Google aan te kloppen (Sheets-credential van 16-6 bleef onveranderd); de echte, specifieke signalen zijn (a) een
// Google-API-aanroep met de credential in n8n (workflow AI - Inlogwachter (Google), elk kwartier → POST /inlog-meting),
// (b) rclone 'couldn't fetch token: invalid_grant' (exit 1, kruisproef met nep-token), (c) Codex: GET wham/usage met het eigen
// toegangstoken = 200, nep = 401 (kost niets, telt niet mee in de weekmeter). Antigravity niet: geen productiegebruik (runtime
// claude, geen terugval); inlog 8-11 nog geldig. Zelfde patroon als tokenGeweigerd: stand in /health (inlog_koppelingen), één
// box-rij per dag, na KOPPEL_DAVID_NA_MS aanhoudend één bericht aan David met de handeling (7-23 uur); geslaagd = terug.
const KOPPEL_DAVID_NA_MS = (!SERVER_ECHT && Number(process.env.KOPPEL_DAVID_NA_PROEF_MS) >= 0 && process.env.KOPPEL_DAVID_NA_PROEF_MS) ? Number(process.env.KOPPEL_DAVID_NA_PROEF_MS) : 30 * 60 * 1000;
const KOPPEL_TIK_MS = (!SERVER_ECHT && Number(process.env.KOPPEL_TIK_PROEF_MS) > 0) ? Number(process.env.KOPPEL_TIK_PROEF_MS) : 15 * 60 * 1000;
const KOPPEL_AUTH_RE = /invalid_grant|unauthorized_client|invalid_client|expired or revoked|invalid authentication credentials|UNAUTHENTICATED|authorization grant/i;
// Review wv2786 ZOU 1: bij rclone telt 'couldn't fetch token' alleen met een echte OAuth-foutcode (een netwerkfout tijdens verversen is geen weigering).
const KOPPEL_RCLONE_RE = /invalid_grant|unauthorized_client|invalid_client|expired or revoked/i;
const KOPPEL_N8N_STIL_MS = (!SERVER_ECHT && Number(process.env.KOPPEL_N8N_STIL_PROEF_MS) > 0) ? Number(process.env.KOPPEL_N8N_STIL_PROEF_MS) : 75 * 60 * 1000;   // review MOET 3: zonder n8n-meting langer dan dit = box-rij (1x/dag)
const KOPPEL_START = Date.now();
const KOPPEL_DEF = {
  'n8n-google': { naam: 'Google-koppeling(en) in n8n',
    gevolg: 'wat via die koppeling loopt (MailMan, Intake, Facturen, agenda, contacten, Drive-uitvoer) leest of schrijft niet meer.',
    voorstel: 'David: n8n › Credentials › <naam> › opnieuw verbinden met Google (zelfde account). Geen credential aanmaken.',
    tekst: function (hm, det) { return 'Google weigert sinds ' + hm + ' de inlog van ' + det + ' in n8n: wat daarop draait (mail, agenda, contacten of Drive) ligt stil. Open n8n, ga naar Credentials, open ' + det + ' en kies opnieuw verbinden (Sign in with Google), met hetzelfde Google-account.'; } },
  'rclone-drive': { naam: 'Google Drive-koppeling van de pod (rclone)',
    gevolg: 'de nachtelijke versleutelde podstaat-back-up gaat niet meer naar Drive.',
    voorstel: 'opnieuw autoriseren met de eigen client-id (stappenplan rclone eigen Google client-id): rclone authorize op Davids pc, blok via het sleutelportaal; daarna rclone about gdrive:.',
    tekst: function (hm) { return 'Google weigert sinds ' + hm + ' de Drive-koppeling van de pod: de nachtelijke back-up van de pod gaat niet meer naar Drive. Zeg in de machinekamer "Drive opnieuw koppelen"; die zet de stappen voor je klaar (eenmalig inloggen met je Google-account op je pc).'; } },
  'codex': { naam: 'Codex-inlog (ChatGPT-abonnement)',
    gevolg: 'reviews en Codex-beurten vallen terug op Claude of het API-tegoed.',
    voorstel: 'codex login --device-auth in de pod (CODEX_HOME /opt/data/.codex), David logt in met zijn ChatGPT-account; daarna codex login status + wham/usage 200.',
    tekst: function (hm) { return 'OpenAI weigert sinds ' + hm + ' de Codex-inlog (je ChatGPT-abonnement): reviews lopen nu via Claude of het API-tegoed. Zeg in de machinekamer "Codex opnieuw koppelen"; je krijgt dan een link en een code om in te loggen met je ChatGPT-account.'; } },
};
const koppelStaat = {};
const koppelDag = {};   // review ZOU 2: box- en berichtdag per koppeling, blijft staan na herstel (hooguit 1 rij en 1 bericht per dag)
const koppelGWeg = {};  // review MOET 1: per n8n-credential sinds wanneer geweigerd; weg alleen na een geslaagde meting van díe credential
const koppelLaatst = {};   // laatste meting per koppeling (ook geslaagd), voor /health
function koppelingGeweigerd(k, http, soort, detail) {
  const def = KOPPEL_DEF[k]; if (!def) return;
  const nu = Date.now();
  const s = koppelStaat[k] || (koppelStaat[k] = { sinds: nu, david_gemeld: false });
  s.laatst = nu; s.http = http || null; s.soort = String(soort || '').replace(/[\r\n]+/g, ' ').slice(0, 80); s.detail = String(detail || '').slice(0, 200);
  koppelEscaleer(k);
}
// Box-rij en bericht; ook vanuit koppelTik (review MOET 2: escalatie hangt niet af van een nieuwe meting).
function koppelEscaleer(k) {
  const def = KOPPEL_DEF[k], s = koppelStaat[k];
  if (!def || !s || !tokenMeldMag()) return;
  const nu = Date.now();
  const kd = koppelDag[k] || (koppelDag[k] = {});
  const dag = new Date(nu).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const sinds = new Date(s.sinds).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
  if (kd.box_dag !== dag) {
    kd.box_dag = dag;
    ovisBoxRij('\n## [direct] ' + new Date(nu).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — Inlog geweigerd: ' + def.naam +
      (s.detail ? ' (' + s.detail + ')' : '') + ' (automatisch)\n- status: open\n- van: pod server.js (wv2786, inlogverloop-wachter koppelingen; hooguit 1×/dag per koppeling)\n' +
      '- gemeten: sinds ' + sinds + ' ' + (s.http ? 'http ' + s.http + ', ' : '') + s.soort + '; /health inlog_koppelingen toont de stand.\n' +
      '- gevolg als er niets gebeurt: ' + def.gevolg + ' David krijgt na ' + Math.round(KOPPEL_DAVID_NA_MS / 60000) + ' min één bericht.\n' +
      '- voorstel: ' + def.voorstel + '\n');
  }
  const uur = Number(new Date(nu).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false }));
  if (kd.david_dag === dag) s.david_gemeld = true;   // vandaag al gemeld (ook vóór een tussentijds herstel): niet nog eens
  if (!s.david_gemeld && !s.bericht_bezig && nu - s.sinds >= KOPPEL_DAVID_NA_MS && nu - (s.poging_t || 0) >= KOPPEL_DAVID_NA_MS && uur >= 7 && uur < 23) {
    s.bericht_bezig = true; s.poging_t = nu;
    const hm = new Date(s.sinds).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    try {
      const kb = spawn('python3', [(!SERVER_ECHT && process.env.TOKEN_WACHT_PROEF) || '/opt/data/mk-scripts/bericht.py', '--klasse', 'normaal', '--sleutel', 'inlog-' + k, def.tekst(hm, s.detail || def.naam)],
        { detached: true, stdio: 'ignore', env: process.env });
      kb.on('error', function (e) { s.bericht_bezig = false; logError('inlog-koppeling-david', e); });
      kb.on('exit', function (code) { s.bericht_bezig = false; if (code === 0) { s.david_gemeld = true; kd.david_dag = dag; } else logError('inlog-koppeling-david', new Error('bericht.py exit ' + code)); });
      kb.unref();
    } catch (e) { s.bericht_bezig = false; logError('inlog-koppeling-david', e); }
  }
}
function koppelingHersteld(k) {
  const s = koppelStaat[k];
  if (!s) return;
  delete koppelStaat[k];
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'inlog-koppeling-hersteld', koppeling: k, sinds: new Date(s.sinds).toISOString(), david_gemeld: s.david_gemeld }));
}
function koppelMeting(k, uitkomst) { koppelLaatst[k] = { t: new Date().toISOString(), uitkomst: uitkomst }; }
function koppelingInfo() {
  const uit = {};
  Object.keys(KOPPEL_DEF).forEach(function (k) {
    const s = koppelStaat[k];
    uit[k] = { laatste_meting: koppelLaatst[k] || null, geweigerd: s ? { sinds: new Date(s.sinds).toISOString(), laatst: new Date(s.laatst).toISOString(), http: s.http, soort: s.soort, detail: s.detail, david_gemeld: s.david_gemeld } : null };
  });
  return uit;
}
// n8n-route: { metingen: [{ naam, ok, http, fout }] } van AI - Inlogwachter (Google). Alleen een inlogsoort (401 of KOPPEL_AUTH_RE) telt;
// een time-out of 5xx verandert niets. Terug naar 'goed' pas als elke eerder geweigerde credential nu ok is.
function koppelN8nGoogle(d) {
  const lijst = Array.isArray(d && d.metingen) ? d.metingen.slice(0, 20) : null;
  if (!lijst || !lijst.length) return { status: 400, j: { ok: false, fout: 'metingen ontbreken' } };
  const goed = [], weg = [], anders = [];
  let soort = '';
  lijst.forEach(function (m) {
    const naam = String(m && m.naam || '').replace(/[^A-Za-z0-9 .@()_-]/g, '').slice(0, 60) || '?';
    const fout = String(m && m.fout || '').slice(0, 300);
    const http = Number(m && m.http) || null;
    if (m && m.ok === true) goed.push(naam);
    else if (http === 401 || KOPPEL_AUTH_RE.test(fout)) { weg.push(naam); if (!soort) soort = (KOPPEL_AUTH_RE.exec(fout) || ['http 401'])[0]; }
    else anders.push(naam);
  });
  koppelMeting('n8n-google', { goed: goed.length, geweigerd: weg, andere_fout: anders });
  const nu = Date.now();
  goed.forEach(function (n) { delete koppelGWeg[n]; });
  weg.forEach(function (n) { if (!koppelGWeg[n]) koppelGWeg[n] = nu; });
  const nogWeg = Object.keys(koppelGWeg).sort();
  if (weg.length) koppelingGeweigerd('n8n-google', lijst.some(function (m) { return m && m.ok !== true && Number(m.http) === 401; }) ? 401 : null, soort, nogWeg.join(', '));
  else if (!nogWeg.length) koppelingHersteld('n8n-google');
  else if (koppelStaat['n8n-google']) koppelStaat['n8n-google'].detail = nogWeg.join(', ').slice(0, 200);
  return { status: 200, j: { ok: true, geweigerd: weg, andere_fout: anders.length } };
}
function koppelRclone() {
  return new Promise(function (ok) {
    let err = '', klaar = false;
    const bin = (!SERVER_ECHT && process.env.KOPPEL_RCLONE_PROEF) || 'rclone';
    let p;
    try { p = spawn(bin, ['about', 'gdrive:', '--json'], { stdio: ['ignore', 'ignore', 'pipe'], env: process.env }); } catch (e) { return ok(null); }
    const t = setTimeout(function () { try { p.kill('SIGKILL'); } catch (e) {} }, 60000);
    p.stderr.on('data', function (c) { if (err.length < 4000) err += c; });
    p.on('error', function () { if (!klaar) { klaar = true; clearTimeout(t); ok(null); } });
    p.on('close', function (code) {
      if (klaar) return; klaar = true; clearTimeout(t);
      const m = KOPPEL_RCLONE_RE.exec(err);
      if (code === 0) { koppelMeting('rclone-drive', 'goed'); koppelingHersteld('rclone-drive'); }
      else if (m) { koppelMeting('rclone-drive', 'geweigerd'); koppelingGeweigerd('rclone-drive', null, m[0], 'gdrive'); }
      else koppelMeting('rclone-drive', 'andere fout (exit ' + code + ')');
      ok(code);
    });
  });
}
async function koppelCodex() {
  let tok, acc, exp = 0;
  try {
    const a = JSON.parse(fs.readFileSync(path.join(CODEX_HOME, 'auth.json'), 'utf8'));
    tok = a && a.tokens && a.tokens.access_token; acc = a && a.tokens && a.tokens.account_id;
    exp = Number(JSON.parse(Buffer.from(String(tok).split('.')[1], 'base64url').toString('utf8')).exp) * 1000 || 0;
  } catch (e) { koppelMeting('codex', 'geen leesbare login'); return null; }
  // Een verlopen toegangstoken ververst Codex zelf bij het volgende gebruik (verversen hier zou het ene refresh-token kunnen breken).
  if (!tok || exp < Date.now() + 120000) {
    // Review MOET 2: verlopen toegangstoken = Codex moest bij gebruik verversen. Lukte dat (nieuw token), dan was exp verschoven.
    // Staan er ná het verlopen runs met fout 'inlog' (codex-verbruik.jsonl; codex_review.py herkent de inlogfout van codex-rs, review
    // wv2786 ronde 2) en geen geslaagde, dan faalde het verversen bij echt gebruik: dat is de weigering. Andere fouten tellen niet. Geen gebruik sindsdien = niets stilgelegd, niet gemeten.
    let mis = 0, goed = 0;
    try {
      const st = fs.statSync(CODEX_MK_VERBRUIK), van = Math.max(0, st.size - 65536), fd = fs.openSync(CODEX_MK_VERBRUIK, 'r');
      const buf = Buffer.alloc(st.size - van); fs.readSync(fd, buf, 0, buf.length, van); fs.closeSync(fd);
      buf.toString('utf8').split('\n').forEach(function (r) { try { const j = JSON.parse(r); const t = Date.parse(j.t); if (t > exp) { if (j.ok === true) goed++; else if (j.fout === 'inlog') mis++; } } catch (e) {} });
    } catch (e) {}
    if (mis > 0 && goed === 0) { koppelMeting('codex', 'geweigerd (verversen bij gebruik)'); koppelingGeweigerd('codex', null, 'verversen mislukt bij gebruik (' + mis + ' run(s) na verloop van het toegangstoken)', 'ChatGPT'); }
    else { if (goed > 0) koppelingHersteld('codex'); koppelMeting('codex', 'niet gemeten: toegangstoken verlopen, ' + (goed ? 'wel geslaagd gebruik' : 'geen gebruik') + ' sindsdien'); }
    return null;
  }
  let r;
  try {
    r = await fetch((!SERVER_ECHT && process.env.KOPPEL_CODEX_PROEF_URL) || 'https://chatgpt.com/backend-api/wham/usage', {
      headers: { authorization: 'Bearer ' + tok, 'chatgpt-account-id': String(acc || ''), 'user-agent': 'codex_cli_rs/0.160.0', originator: 'codex_cli_rs' },
      signal: AbortSignal.timeout(20000) });
  } catch (e) { koppelMeting('codex', 'andere fout (call)'); return null; }
  if (r.status === 200) { koppelMeting('codex', 'goed'); koppelingHersteld('codex'); }
  else if (r.status === 401) {
    let soort = 'http 401';
    try { const j = JSON.parse(await r.text()); soort = String(j && (j.detail || (j.error && (j.error.code || j.error.message))) || soort); } catch (e) {}
    koppelMeting('codex', 'geweigerd'); koppelingGeweigerd('codex', 401, soort, 'ChatGPT');
  } else koppelMeting('codex', 'andere fout (http ' + r.status + ')');
  return r.status;
}
function koppelTik() {
  if (!rolPrimair()) return;
  Object.keys(koppelStaat).forEach(function (k) { try { koppelEscaleer(k); } catch (e) { logError('inlog-escaleer', e); } });
  // Review MOET 3: komen de n8n-metingen niet meer binnen (workflow uit, 'Naar pod' faalt), dan één box-rij per dag.
  const lm = koppelLaatst['n8n-google'], ref = lm ? Date.parse(lm.t) : KOPPEL_START;
  if (Date.now() - ref > KOPPEL_N8N_STIL_MS && tokenMeldMag()) {
    const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), kd = koppelDag['n8n-stil'] || (koppelDag['n8n-stil'] = {});
    if (kd.box_dag !== dag) {
      kd.box_dag = dag;
      ovisBoxRij('\n## [direct] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — Inlogwachter Google stil: geen n8n-meting sinds ' +
        (lm ? lm.t.slice(0, 16).replace('T', ' ') + ' UTC' : 'de podstart') + ' (automatisch)\n- status: open\n- van: pod server.js (wv2786; hooguit 1×/dag)\n' +
        '- gevolg als er niets gebeurt: een verlopen Google-inlog in n8n valt weer stil weg.\n- voorstel: n8n AI - Inlogwachter (Google) (T3Dk2R7WUtoc9rKw) actief? laatste runs en knoop Naar pod nakijken.\n');
    }
  }
  koppelRclone().catch(function (e) { logError('inlog-rclone', e); });
  koppelCodex().catch(function (e) { logError('inlog-codex', e); });
}

async function meetTank(account) {
  // wv781: account 2 (tweede Max-abonnement) meet met zijn eigen token en schrijft in machinekamer.tankmeting_2
  const tw = account === 2;
  const tok = tw ? await account2Token() : process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!tok) return { ok: false, account: tw ? 2 : 1, fout: tw ? 'token van account 2 niet beschikbaar' : 'CLAUDE_CODE_OAUTH_TOKEN ontbreekt' };
  let r;
  try {
    r = await fetch((!SERVER_ECHT && process.env.TANK_PROEF_URL) || 'https://api.anthropic.com/v1/messages', {   // proefingang wv781
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tok,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'oauth-2025-04-20',
        'content-type': 'application/json',
        'user-agent': 'claude-cli/2.1.268 (external, cli)',
      },
      body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 1, messages: [{ role: 'user', content: '.' }] }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    return { ok: false, fout: 'call mislukt: ' + String(e && e.message || e).slice(0, 160) };
  }
  // wv2748: een geweigerde inlog is geen 'geen headers' maar een eigen, gemelde fout (zie tokenGeweigerd).
  if (r.status === 401) {
    let soort = 'authentication_error';
    try { const j = JSON.parse(await r.text()); soort = (j && j.error && (j.error.type + ': ' + String(j.error.message || ''))) || soort; } catch (e) {}
    tokenGeweigerd(tw ? 2 : 1, 401, soort);
    return { ok: false, account: tw ? 2 : 1, fout: 'inlog geweigerd (http 401)', http: 401 };
  }
  const h = (n) => r.headers.get('anthropic-ratelimit-unified-' + n);
  const getal = (n) => { const v = h(n); return v === null ? null : Number(v); };
  const moment = (n) => { const v = getal(n); return v ? new Date(v * 1000).toISOString() : null; };
  // Fail-closed: zonder tellers is er niets te melden, en dan mag dit NIET als volle tank
  // doorgaan. Een tank die niet te lezen is, is geen volle tank. Sinds 31-10-2026 telt alleen de
  // weekteller: Anthropic stopte met de 5-uurslimiet en stuurt geen 5h-koppen meer (David 17:31).
  // vijf_uur blijft als veld bestaan maar is dan null (niet gemeten), nooit een verzonnen 0.
  if (getal('7d-utilization') === null) {
    return { ok: false, fout: 'geen rate-limit-headers', http: r.status };
  }
  tokenHersteld(tw ? 2 : 1);
  const benut7 = getal('7d-utilization');
  const reset7iso = moment('7d-reset');
  const uit = {
    ok: true, account: tw ? 2 : 1,
    gemeten_op: new Date().toISOString(),
    bron: 'anthropic-ratelimit-unified-* headers op /v1/messages',
    vijf_uur: { benut: getal('5h-utilization'), status: h('5h-status'), reset: moment('5h-reset') },
    zeven_dagen: { benut: benut7, status: h('7d-status'), reset: reset7iso },
    status: h('status') || h('7d-status'),   // 31-10: unified-status kwam nog mee; valt hij weg, dan beslist de weekstatus
    overage: { status: h('overage-status'), reden_uit: h('overage-disabled-reason') },
    terugval_bij: getal('fallback-percentage'),
    representatief: h('representative-claim'),
  };
  // Het 7d-venster is VAST (gemeten 12-9-2026: za 21:00Z tot za 21:00Z), dus de start is uit
  // de reset terug te rekenen. 'per_resterende_dag' is het getal dat stuurt: bij een vroege
  // reset mag er plots veel meer per dag dan de lineaire 14,3%.
  if (reset7iso) {
    const reset = new Date(reset7iso).getTime();
    const start = reset - 7 * 86400000;
    const nu = Date.now();
    const verstreken = Math.max(0, Math.min(1, (nu - start) / (7 * 86400000)));
    const urenOver = (reset - nu) / 3600000;
    uit.quotum = {
      venster_start: new Date(start).toISOString(),
      verstreken: Math.round(verstreken * 1000) / 1000,
      voorsprong: Math.round((benut7 - verstreken) * 1000) / 1000,
      uren_resterend: Math.round(urenOver * 10) / 10,
      dagquotum_lineair: 0.143,
      per_resterende_dag: urenOver > 0 ? Math.round(((1 - benut7) / (urenOver / 24)) * 1000) / 1000 : null,
    };
  }
  // Wegschrijven gaat via de RPC, die ook het oordeel en de reset-detectie doet: één
  // definitie van "te hard" en "reset", niet twee. Mislukt dat, dan is de meting nog geldig.
  const sbUrl = process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE;
  if (sbUrl && sbKey && reset7iso && rolPrimair()) {   // passief: meten mag, wegschrijven niet (uitwijk stap 3)
    try {
      const b = await fetch(sbUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + (tw ? 'mk_tank2_schrijf' : 'mk_tank_schrijf'), {
        method: 'POST',
        headers: { apikey: sbKey, authorization: 'Bearer ' + sbKey, 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({
          p_vijf_uur: uit.vijf_uur.benut, p_zeven_dagen: benut7,
          p_zeven_dagen_reset: reset7iso, p_vijf_uur_reset: uit.vijf_uur.reset,
          p_status: uit.status, p_overage: uit.overage.status, p_bindend: uit.representatief,
        }, tw ? { p_bruikbaar: account2BezwaarZonderTank() === null } : {})),
        signal: AbortSignal.timeout(15000),
      });
      const t = await b.text();
      if (b.ok) {
        const rij = JSON.parse(t)[0] || {};
        uit.oordeel = rij.oordeel;
        uit.reset_gezien = rij.reset_gezien === true;
        uit.bewaard = true;
      } else {
        uit.bewaard = false;
        uit.bewaarfout = 'http ' + b.status + ' ' + t.slice(0, 120);
      }
    } catch (e) {
      uit.bewaard = false;
      uit.bewaarfout = String(e && e.message || e).slice(0, 120);
    }
  } else {
    uit.bewaard = false;
    uit.bewaarfout = 'SUPABASE_URL of SUPABASE_SERVICE_ROLE ontbreekt';
  }
  if (tw) S.account2Tank = { tijd: Date.now(), data: uit };
  return uit;
}
  return { KOPPEL_TIK_MS, koppelN8nGoogle, koppelTik, koppelingInfo, meetTank };
};
