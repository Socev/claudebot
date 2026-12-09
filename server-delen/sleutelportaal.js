'use strict';
// server-delen/sleutelportaal.js — uit server.js geknipt (regels 5691–6482 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appSbRpc, boxGeenGrendel, crypto, fs, logError, path, reqPath, rolPrimair, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_SLEUTEL_KLUIS_RE, APP_SLEUTEL_PORTAAL_KLUIS, appSleutelTekst, appStaat, nu, werkerBoxRij, appVjDag, appYmd, appKlok
// ── Sleutelportaal (4-10-2026, opdracht David: "een portaal waar ik alle sleutels gemaskeerd zie, en er zo een
// nieuwe in kan voeren, multi indien gewenst") ─────────────────────────────────────────────────────────────────
// Ontwerp + review: vault 01_Ontwikkeling/Beveiliging/Sleutelportaal (ontwerp).md. Kern:
// - Olares-inlog (ingang internal) + eigen tweede drempel: code via de debug-bot naar chat 40687. Intern
//   clusterverkeer komt zonder Olares-inlog binnen, dus de code is de echte grens tegen andere pods.
// - Beschermt NIET tegen de pod zelf: agents hier hebben dezelfde uid en bredere sleutels (Supabase-MCP).
// - Nooit een waarde in log, antwoord, foutmelding of Telegram. Foutteksten van buiten worden niet doorgegeven.
// - Kluis via RPC's die naast service_role een eigen portaalsleutel eisen (bestand, alleen de hash in de databank);
//   n8n via PATCH /credentials/{id} met isPartialData (gemeten 4-10: overige velden blijven staan).
const SP_PAD = '/sleutels';
const SP_SESSIE_MS = 15 * 60 * 1000;   // inactief; elke aanvraag verlengt
const SP_SESSIE_MAX_MS = 60 * 60 * 1000; // harde bovengrens vanaf inloggen
const SP_CODE_MS = 5 * 60 * 1000;
const SP_CODE_POGINGEN = 5;
const SP_CODE_INTERVAL_MS = 60 * 1000;
const SP_CODE_PER_UUR = 6;
const SP_CODE_PER_DAG = 10;
const SP_MAX_BODY = 256 * 1024;
const SP_MAX_VELDEN = 500;
const SP_CHAT = process.env.SLEUTELPORTAAL_CHAT || '40687';
const SP_N8N_UI = 'https://n8n.primumnonnocere.olares.com';
// wv349: typeof-guard, want sleutelportaal.sh en socev-app-poort.sh knippen dit blok los in een vm (zonder serverPad)
const SP_SLEUTEL_PAD = typeof serverPad === 'function'
  ? serverPad('sleutelportaal', process.env.SLEUTELPORTAAL_SLEUTEL, '/opt/data/.sleutelportaal/rpc.key', serverProefDeel('sleutelportaal-rpc.key'))
  : (process.env.SLEUTELPORTAAL_SLEUTEL || '/opt/data/.sleutelportaal/rpc.key');
const SP_META_PAD = path.join(VAULT, '00_Systeem/Beveiliging/Sleutelregister - portaalgegevens.json');
const SP_HOST_RE = /^[a-z0-9-]+\.primumnonnocere\.olares\.com$/;
// Het geheime veld per n8n-credentialtype (gemeten met /credentials/schema/{type} op 4-10). Andere types: handmatig.
const SP_N8N_VELD = {
  anthropicApi: 'apiKey', openAiApi: 'apiKey', googlePalmApi: 'apiKey', perplexityApi: 'apiKey', openRouterApi: 'apiKey',
  n8nApi: 'apiKey', airtableTokenApi: 'accessToken', telegramApi: 'accessToken', openWeatherMapApi: 'accessToken',
  whatsAppApi: 'accessToken', httpHeaderAuth: 'value', httpBasicAuth: 'password', supabaseApi: 'serviceRole',
};
// Sleutels waar het portaal zelf op draait: na vervangen pas de oude intrekken na een pod-herstart.
const SP_EIGEN = ['supabase_service_role', 'n8n_api_key', 'telegram_debug_bot_token'];

const spStaat = { code: null, codeTijden: [], sessie: null, schemaCache: {} };

function spEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function spHash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function spGelijk(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// Socev-blauw + OVIS-favicon voor spPagina en bankPagina (wv1373, Design Manager DS5/DS10): huisstijl inline vóór de eigen CSS,
// favicon als data:-URI (vandaar img-src data: in de CSP; verder laadt de pagina niets). Ontbreekt de module, dan de kale pagina met
// een leeg icoon (data:,). De <link rel="icon"> staat letterlijk in elke paginakop: zo ziet de Design Manager (DS10) hem.
const huisstijlPod = (function () { try { return require('./huisstijl-pod.js'); } catch (e) { logError('huisstijl-pod', e); return { HUISSTIJL: '', POD_FAVICON: '' }; } })();
const POD_FAVICON = huisstijlPod.POD_FAVICON || 'data:,';
// Zonder module (Opus-review wv1373 ZOU 1): de --sb-tokens op systeemkleuren, zodat velden, knoppen en tekst leesbaar blijven.
const POD_STIJL_NOOD = ':root{color-scheme:light dark;--sb-font:system-ui,sans-serif;--sb-mono:monospace;--sb-achter:Canvas;--sb-vlak:Canvas;' +
  '--sb-vlak-2:ButtonFace;--sb-rand:GrayText;--sb-rand-veld:CanvasText;--sb-tekst:CanvasText;--sb-zacht:GrayText;--sb-accent:Highlight;' +
  '--sb-blauw-vul:ButtonFace;--sb-op-blauw:ButtonText;--sb-ok-tekst:CanvasText;--sb-wacht-tekst:CanvasText;--sb-fout-tekst:CanvasText}' +
  'button{border:1px solid ButtonText}';
function podStijl() { return '<style>' + (huisstijlPod.HUISSTIJL || POD_STIJL_NOOD) + '</style>'; }
function spKoppen(extra) {
  return Object.assign({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0', 'Pragma': 'no-cache', 'Expires': '0',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  }, extra || {});
}
function spCookies(req) {
  const uit = {};
  String(req.headers.cookie || '').split(';').forEach(function (d) {
    const i = d.indexOf('='); if (i > 0) uit[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  });
  return uit;
}
const SP_COOKIE = '__Host-sleutelportaal';

// Geldige sessie of null. Eén sessie tegelijk; verlopen = weg.
function spSessie(req) {
  const s = spStaat.sessie;
  if (!s) return null;
  if (Date.now() > s.tot) { spStaat.sessie = null; return null; }
  const c = spCookies(req)[SP_COOKIE];
  if (!c || !/^[0-9a-f]{64}$/.test(c) || !spGelijk(spHash(c), s.idHash)) return null;
  s.tot = Math.min(s.start + SP_SESSIE_MAX_MS, Date.now() + SP_SESSIE_MS);
  return s;
}

// POST alleen same-origin vanaf een Olares-host: Origin moet exact https://<Host> zijn. 'null' of afwezig = weg.
function spOriginOk(req) {
  // Achter de Olares-proxy kan Host herschreven zijn; x-forwarded-host is dan de echte. Een browser kan geen van
  // beide kiezen bij een formulier van een andere site, en Origin moet er exact bij passen.
  const origin = String(req.headers.origin || '');
  const hosts = [req.headers.host, req.headers['x-forwarded-host']].map(function (h) { return String(h || '').split(',')[0].trim().toLowerCase().replace(/:443$/, ''); });
  return hosts.some(function (h) { return SP_HOST_RE.test(h) && origin === 'https://' + h; });
}

function spBody(req, cb) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/x-www-form-urlencoded') return cb('soort');
  const lengte = Number(req.headers['content-length'] || 0);
  if (lengte > SP_MAX_BODY) { req.resume(); return cb('groot'); }
  const delen = []; let n = 0, klaar = false;
  req.on('data', function (c) {
    if (klaar) return;
    n += c.length;
    if (n > SP_MAX_BODY) { klaar = true; delen.length = 0; req.destroy(); return cb('groot'); }
    delen.push(c);
  });
  req.on('error', function () { if (!klaar) { klaar = true; cb('lezen'); } });
  req.on('end', function () {
    if (klaar) return; klaar = true;
    const p = new URLSearchParams(Buffer.concat(delen).toString('utf8'));
    delen.length = 0;
    const uit = {}; let aantal = 0;
    for (const [k, v] of p) { if (++aantal > SP_MAX_VELDEN) return cb('velden'); uit[k] = v; }
    cb(null, uit);
  });
}

function spPortaalsleutel() {
  try { return fs.readFileSync(SP_SLEUTEL_PAD, 'utf8').trim(); } catch (e) { return ''; }
}

async function spRpc(fn, args) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE;
  const sleutel = spPortaalsleutel();
  if (!url || !key) return { ok: false, reden: 'Supabase niet ingesteld in de pod' };
  if (!sleutel) return { ok: false, reden: 'portaalsleutel ontbreekt in de pod' };
  try {
    const r = await fetch(url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({ p_sleutel: sleutel }, args || {})),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) { await r.text().catch(function () {}); return { ok: false, reden: 'Supabase gaf HTTP ' + r.status }; }
    const j = await r.json();
    return j && typeof j === 'object' ? j : { ok: false, reden: 'onverwacht antwoord van Supabase' };
  } catch (e) {
    logError('sleutelportaal-rpc', e);
    return { ok: false, reden: 'Supabase niet bereikbaar' };
  }
}

function spLog(sessie, plek, naam, actie, uitkomst, reden) {
  return spRpc('sb_sleutelportaal_log', {
    p_sessie: sessie ? sessie.kenmerk : null, p_plek: plek, p_naam: naam || null, p_actie: actie,
    p_uitkomst: uitkomst, p_reden: reden || null,
  }).catch(function () {});
}

function spN8nBasis() {
  const u = String(process.env.N8N_API_URL || process.env.N8N_MCP_URL || '');
  const i = u.indexOf('/mcp');
  return (i > 0 ? u.slice(0, i) : u).replace(/\/$/, '');
}
async function spN8n(methode, pad, body) {
  const basis = spN8nBasis(), key = process.env.N8N_API_KEY;
  if (!basis || !key) return { status: 0, json: null };
  try {
    const r = await fetch(basis + '/api/v1' + pad, {
      method: methode,
      headers: { 'X-N8N-API-KEY': key, 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, json: j };
  } catch (e) {
    logError('sleutelportaal-n8n', e);
    return { status: 0, json: null };
  }
}
async function spN8nLijst() {
  const alle = []; let cursor = null;
  for (let i = 0; i < 20; i++) {
    const r = await spN8n('GET', '/credentials?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    if (r.status !== 200 || !r.json || !Array.isArray(r.json.data)) return null;
    r.json.data.forEach(function (c) { alle.push({ id: c.id, naam: c.name, type: c.type, aangemaakt: c.createdAt, gewijzigd: c.updatedAt }); });
    cursor = r.json.nextCursor; if (!cursor) break;
  }
  return alle;
}
// Bestaat het geheime veld echt in het schema van dit type? Uur cache. Onbekend = niet schrijven.
async function spN8nVeld(type) {
  const veld = SP_N8N_VELD[type];
  if (!veld) return null;
  const c = spStaat.schemaCache[type];
  if (c && Date.now() - c.t < 3600000) return c.ok ? veld : null;
  const r = await spN8n('GET', '/credentials/schema/' + encodeURIComponent(type));
  const ok = r.status === 200 && r.json && r.json.properties && Object.prototype.hasOwnProperty.call(r.json.properties, veld);
  if (r.status === 200) spStaat.schemaCache[type] = { t: Date.now(), ok: !!ok };
  return ok ? veld : null;
}

async function spTelegram(tekst) {
  const tok = process.env.TELEGRAM_DEBUG_BOT_TOKEN;
  if (!tok) return false;
  try {
    const r = await fetch('https://api.telegram.org/bot' + tok + '/sendMessage', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: SP_CHAT, text: tekst, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    await r.text().catch(function () {});
    return r.ok;
  } catch (e) { logError('sleutelportaal-telegram', { name: e && e.name, code: e && e.code }); return false; }
}

function spMeta() {
  try { const j = JSON.parse(fs.readFileSync(SP_META_PAD, 'utf8')); return j && typeof j === 'object' ? j : {}; }
  catch (e) { return {}; }
}

function spDatum(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  return d.toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', year: 'numeric' });
}
function spDagen(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return '';
  return Math.floor((Date.now() - d.getTime()) / 86400000) + ' d';
}
// wv2491: zelfde stand als de App Sleutelbos (socev-app src/sleutelbos.ts stand): afgehandeld (ingetrokken, behouden, dood) en een
// bewezen vervanging na het lek (vervangen_op) zijn nooit "verlopen"; een wijzigdatum na lek_op (niet bij OAuth) = waarschijnlijk vervangen.
// m = registerrij (mag ontbreken), gewijzigd = ISO-tijd uit kluis of n8n, type = n8n-type.
function spVoor(datum, m, gewijzigd, type) {
  m = m && typeof m === 'object' ? m : {};
  // review wv2491 MOET 2: strikt (2026-02-31 telt niet); MOET 1 + ZOU 1: kalenderdagen in Nederland, geen vaste offset of afronding
  const isDag = function (v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v; };
  const dagNL = function (t) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t); };
  const dagnr = function (v) { return Math.round(Date.parse(v + 'T00:00:00Z') / 86400000); };
  const af = ['ingetrokken', 'behouden', 'dood'].indexOf(m.afhandeling) >= 0 ? m.afhandeling : null;
  const afTekst = af ? (af === 'behouden' ? 'bewust behouden' : af === 'dood' ? 'al ongeldig' : 'ingetrokken') + (isDag(m.stand_op) ? ' (' + spDatum(m.stand_op + 'T12:00:00Z') + ')' : '') : '';
  if (!datum) return af ? '<span class="klein">' + spEsc(afTekst) + '</span>' : '';
  if (!isDag(datum)) return spEsc(datum);
  const dagen = dagnr(datum) - dagnr(dagNL(Date.now()));
  const dt = spEsc(spDatum(datum + 'T12:00:00Z'));
  if (af) return '<span>' + dt + '<br><span class="klein">niet meer nodig: ' + spEsc(afTekst) + '</span></span>';
  if (dagen >= 0) return '<span class="' + (dagen <= 14 ? 'bijna' : '') + '">' + dt + '</span>';
  const lek = isDag(m.lek_op) ? m.lek_op : null;
  const vanaf = lek || new Date((dagnr(datum) - 180) * 86400000).toISOString().slice(0, 10);
  const bewezen = isDag(m.vervangen_op) ? m.vervangen_op : m.afhandeling === 'vervangen' && isDag(m.stand_op) ? m.stand_op : null;
  if (bewezen && bewezen > vanaf) return '<span>' + dt + '<br><span class="klein">vervangen op ' + spEsc(spDatum(bewezen + 'T12:00:00Z')) + ' (na de streefdatum)</span></span>';
  let gew = null;
  if (lek && gewijzigd && !/oauth/i.test(String(type || ''))) {
    const t = Date.parse(gewijzigd);
    if (!isNaN(t)) gew = dagNL(t);
  }
  if (gew && gew > lek) return '<span class="bijna">' + dt + '<br><span class="klein">gewijzigd op ' + spEsc(spDatum(gew + 'T12:00:00Z')) + ', waarschijnlijk vervangen (register bevestigt het nog niet)</span></span>';
  return '<span class="laat">' + dt + ' (verlopen)</span>';
}

function spPagina(titel, inhoud) {
  return '<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + spEsc(titel) + '</title>' +
    '<link rel="icon" type="image/png" sizes="32x32" href="' + POD_FAVICON + '">' + podStijl() + '<style>' +
    'html{background:var(--sb-achter)}body{font:15px/1.45 var(--sb-font);margin:0;background:var(--sb-achter);color:var(--sb-tekst)}' +
    'main{max-width:1200px;margin:0 auto;padding:20px}h1{font-size:22px}h2{font-size:18px;margin-top:28px}' +
    'table{border-collapse:collapse;width:100%;background:var(--sb-vlak)}th,td{border-bottom:1px solid var(--sb-rand);padding:6px 8px;text-align:left;vertical-align:top}' +
    'th{background:var(--sb-vlak-2);font-weight:600}code{font-size:13px;font-family:var(--sb-mono)}.klein{color:var(--sb-zacht);font-size:13px}' +
    '.laat{color:var(--sb-fout-tekst);font-weight:600}.bijna{color:var(--sb-wacht-tekst);font-weight:600}.ok{color:var(--sb-ok-tekst);font-weight:600}.fout{color:var(--sb-fout-tekst);font-weight:600}' +
    'input[type=password],input[type=text]{width:100%;box-sizing:border-box;padding:6px;border:1px solid var(--sb-rand-veld);border-radius:4px;font:inherit;color:inherit;background:var(--sb-vlak)}' +
    'button{padding:8px 16px;font:inherit;border:0;border-radius:4px;background:var(--sb-blauw-vul);color:var(--sb-op-blauw);cursor:pointer}' +
    'button.licht{background:var(--sb-vlak-2);color:var(--sb-tekst);border:1px solid var(--sb-rand-veld)}' +
    '.balk{position:sticky;bottom:0;background:var(--sb-vlak);border-top:1px solid var(--sb-rand-veld);padding:10px 0;margin-top:16px}' +
    '.blok{background:var(--sb-vlak);border:1px solid var(--sb-rand);border-radius:6px;padding:14px;margin:12px 0}' +
    ':focus-visible{outline:3px solid var(--sb-accent);outline-offset:2px}' +
    '@media(max-width:800px){td,th{display:block}tr{display:block;border-bottom:2px solid var(--sb-rand-veld)}th{display:none}}' +
    '</style></head><body class="sb"><main>' + inhoud + '</main></body></html>';
}

function spStuur(res, status, html, koppen) { res.writeHead(status, spKoppen(koppen)); res.end(html); }

function spInlogPagina(melding, codeVerstuurd) {
  return spPagina('Sleutelportaal', '<h1>Sleutelportaal</h1>' +
    (melding ? '<p class="blok">' + spEsc(melding) + '</p>' : '') +
    '<div class="blok"><p>Tweede stap: vraag een code aan. De debug-bot stuurt hem naar je Telegram (5 minuten geldig).</p>' +
    '<form method="post" action="' + SP_PAD + '/code"><button' + (codeVerstuurd ? ' class="licht"' : '') + '>Stuur code</button></form></div>' +
    '<div class="blok"><form method="post" action="' + SP_PAD + '/inloggen" autocomplete="off">' +
    '<label for="c">Code uit Telegram</label><br><input type="text" id="c" name="c" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" style="max-width:12em">' +
    ' <button>Inloggen</button></form></div>');
}

function spRegelsHtml(regels) {
  return regels.map(function (r) {
    return '<tr><td>' + spEsc(r.naam) + '</td><td>' + spEsc(r.plek) + '</td><td class="' + (r.ok ? 'ok' : 'fout') + '">' + spEsc(r.uitkomst) + '</td><td>' +
      (r.nazorg || []).map(function (n) { return spEsc(n); }).join('<br>') + '</td></tr>';
  }).join('');
}

async function spOverzicht(req, res, sessie, uitkomsten) {
  const meta = spMeta();
  const mk = (meta.kluis && typeof meta.kluis === 'object') ? meta.kluis : {}, mn = (meta.n8n && typeof meta.n8n === 'object') ? meta.n8n : {}, mh = Array.isArray(meta.handmatig) ? meta.handmatig : [];
  const [kluis, n8n, audit] = await Promise.all([
    spRpc('sb_sleutelportaal_overzicht', {}), spN8nLijst(), spRpc('sb_sleutelportaal_auditlog', { p_aantal: 50 }),
  ]);
  // Veldkoppeling ligt in de sessie: de browser stuurt alleen w<n>; wat w<n> betekent bepaalt de server.
  sessie.velden = {}; let n = 0;
  sessie.weg = {};   // wv1786: welke namen deze pagina mag laten weggooien (de server beslist, niet het formulier)
  sessie.formToken = crypto.randomBytes(16).toString('hex');
  let h = '<h1>Sleutelportaal</h1><p class="klein">Ingelogd; zonder activiteit uitgelogd om ' +
    spEsc(new Date(sessie.tot).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' })) +
    ' (uiterlijk een uur na inloggen; sla bij veel sleutels tussentijds op). Waarden worden nooit getoond; alleen de laatste 4 tekens bij lange sleutels en een vingerafdruk (eerste 6 tekens van de sha256) om te vergelijken.</p>' +
    '<form method="post" action="' + SP_PAD + '/uitloggen"><input type="hidden" name="t" value="' + sessie.csrf + '"><button class="licht">Uitloggen</button></form>';
  if (uitkomsten) {
    h += '<h2>Uitkomst</h2><table><tr><th>Sleutel</th><th>Plek</th><th>Uitkomst</th><th>Wat nu</th></tr>' + spRegelsHtml(uitkomsten) + '</table>';
  }
  h += '<form method="post" action="' + SP_PAD + '/opslaan" autocomplete="off"><input type="hidden" name="t" value="' + sessie.csrf + '"><input type="hidden" name="f" value="' + sessie.formToken + '">' +
    // Enter in een veld neemt de eerste knop van het formulier: dat moet opslaan zijn, niet 'Vorige terugzetten'.
    '<button style="position:absolute;left:-9999px" tabindex="-1" aria-hidden="true">Alles opslaan</button>';

  // 30-10-2026 (David: "het is zoeken naar het invoerveld"): nieuwe kluissleutel bovenaan, vóór de lange lijsten, met een eigen opslaanknop.
  if (kluis.ok) {
    const nw = 'w' + (++n), nn = 'w' + (++n);
    sessie.velden[nn] = { plek: 'kluis-nieuw-naam' }; sessie.velden[nw] = { plek: 'kluis-nieuw', naamVeld: nn };
    h += '<div class="blok"><strong>Nieuwe kluissleutel</strong> <span class="klein">(naam: kleine letters, cijfers, underscores; de pod ziet hem pas als de machinekamer hem op de witte lijst zet)</span><br>' +
      '<input type="text" name="' + nn + '" placeholder="naam_van_sleutel" pattern="[a-z0-9_]{3,64}" autocomplete="off" spellcheck="false" style="max-width:24em"> ' +
      '<input type="password" name="' + nw + '" autocomplete="new-password" spellcheck="false" placeholder="waarde" style="max-width:32em"> ' +
      '<button>Opslaan</button></div>';
  }
  h += '<h2>Supabase-kluis</h2>';
  if (!kluis.ok) h += '<p class="fout">Kluis niet te lezen: ' + spEsc(kluis.reden || 'onbekend') + '</p>';
  else {
    h += '<table><tr><th>Naam</th><th>Waarvoor</th><th>Klasse</th><th>Gewijzigd</th><th>Vervangen vóór</th><th>Nu</th><th>Nieuwe waarde</th></tr>';
    (Array.isArray(kluis.sleutels) ? kluis.sleutels : []).forEach(function (s) {
      const m = mk[s.naam] || {};
      let veld;
      if (s.geweigerd) veld = '<span class="klein">niet via het portaal: ' + spEsc(s.geweigerd) + '</span>';
      else {
        const w = 'w' + (++n); sessie.velden[w] = { plek: 'kluis', naam: s.naam, witte_lijst: !!s.witte_lijst };
        veld = '<input type="password" name="' + w + '" autocomplete="new-password" spellcheck="false" aria-label="nieuwe waarde ' + spEsc(s.naam) + '">';
        if (s.vorige_van) {
          veld += '<br><button class="licht" name="terug" value="' + spEsc(s.naam) + '" formaction="' + SP_PAD + '/terugzetten">Vorige terugzetten</button>' +
            ' <span class="klein">vorige van ' + spEsc(spDatum(s.vorige_van)) + '</span>';
        }
      }
      // wv1786 (Sleutelwissel 2 § C): weggooien = hernoemen naar weg__<datum>__<naam>; definitief weg na 14 dagen. Alleen proef_-rijen
      // en vorige-kopieën; welke dat zijn zegt de kluis (weg_kan / vorige_weg_kan), een gewone rij kan alleen de machinekamer.
      if (s.weg_kan) {
        sessie.weg[s.naam] = true;
        veld += '<br><button class="licht" name="weg" value="' + spEsc(s.naam) + '" formaction="' + SP_PAD + '/weggooien">Weggooien</button>' +
          ' <span class="klein">proefrij' + (s.vorige_van ? ', vorige gaat mee' : '') + '</span>';
      } else if (s.vorige_weg_kan) {
        sessie.weg[s.naam + '__vorige'] = true;
        veld += '<br><button class="licht" name="weg" value="' + spEsc(s.naam + '__vorige') + '" formaction="' + SP_PAD + '/weggooien">Vorige weggooien</button>';
      }
      h += '<tr><td><code>' + spEsc(s.naam) + '</code>' + (s.witte_lijst ? '<br><span class="klein">pod leest hem bij start</span>' : '') + '</td><td>' +
        spEsc(m.waarvoor || s.omschrijving || '') + (m.klasse === undefined ? '<br><span class="klein">niet in het register</span>' : '') + '</td><td>' + spEsc(m.klasse || '') +
        '</td><td>' + spEsc(spDatum(s.gewijzigd)) + '<br><span class="klein">' + spEsc(spDagen(s.gewijzigd)) + '</span></td><td>' + spVoor(m.vervangen_voor, m, s.gewijzigd) +
        '</td><td><code>' + spEsc(s.gemaskeerd) + '</code>' + (s.vingerafdruk ? '<br><span class="klein">#' + spEsc(s.vingerafdruk) + '</span>' : '') + '</td><td>' + veld + '</td></tr>';
    });
    h += '</table>';
    const weg = Array.isArray(kluis.weg) ? kluis.weg : [];
    if (weg.length) {
      h += '<p class="klein">Weggegooid (gaan 14 dagen na de datum definitief weg; terughalen kan tot dan via de machinekamer): ' +
        weg.map(function (w) { return '<code>' + spEsc(w.naam) + '</code>'; }).join(', ') + '</p>';
    }
  }

  h += '<h2>n8n-credentials</h2>';
  if (!n8n) h += '<p class="fout">n8n niet te lezen.</p>';
  else {
    h += '<p class="klein">n8n geeft waarden nooit terug; daarom geen maskering. n8n bewaart geen vorige waarde: trek de oude sleutel bij de aanbieder pas in als de test hieronder of een productierun slaagt.</p>' +
      '<table><tr><th>Naam</th><th>Type</th><th>Klasse</th><th>Gewijzigd</th><th>Vervangen vóór</th><th>Nieuwe waarde</th></tr>';
    n8n.sort(function (a, b) { return (a.type + a.naam).localeCompare(b.type + b.naam); });
    const typen = Array.from(new Set(n8n.map(function (c) { return c.type; })));
    const veldPerType = {};
    (await Promise.all(typen.map(spN8nVeld))).forEach(function (v, i) { veldPerType[typen[i]] = v; });
    n8n.forEach(function (c) {
      const m = mn[c.naam] || {};
      const veld = veldPerType[c.type];
      let invoer;
      if (veld) {
        const w = 'w' + (++n); sessie.velden[w] = { plek: 'n8n', id: c.id, naam: c.naam, type: c.type, veld: veld };
        invoer = '<input type="password" name="' + w + '" autocomplete="new-password" spellcheck="false" aria-label="nieuwe waarde ' + spEsc(c.naam) + '">' +
          '<span class="klein">veld ' + spEsc(veld) + '</span>';
      } else {
        invoer = '<a href="' + SP_N8N_UI + '/home/credentials/' + encodeURIComponent(c.id) + '" rel="noreferrer" target="_blank">in n8n zelf</a>';
      }
      h += '<tr><td>' + spEsc(c.naam) + (m.waarvoor ? '<br><span class="klein">' + spEsc(m.waarvoor) + '</span>' : '') + '</td><td><code>' + spEsc(c.type) + '</code></td><td>' + spEsc(m.klasse || '') +
        '</td><td>' + spEsc(spDatum(c.gewijzigd)) + '<br><span class="klein">' + spEsc(spDagen(c.gewijzigd)) + '</span></td><td>' + spVoor(m.vervangen_voor, m, c.gewijzigd, c.type) + '</td><td>' + invoer + '</td></tr>';
    });
    h += '</table>';
  }
  h += '<div class="balk"><button>Alles opslaan</button> <span class="klein">Alleen ingevulde velden worden opgeslagen.</span></div></form>';

  h += '<h2>Handmatig</h2><table><tr><th>Sleutel</th><th>Plek</th><th>Waarvoor</th><th>Klasse</th><th>Vervangen vóór</th><th>Hoe</th></tr>';
  mh.filter(function (x) { return x && typeof x === 'object'; }).forEach(function (x) {
    h += '<tr><td>' + spEsc(x.naam) + '</td><td>' + spEsc(x.plek) + '</td><td>' + spEsc(x.waarvoor) + '</td><td>' + spEsc(x.klasse || '') + '</td><td>' + spVoor(x.vervangen_voor, x) + '</td><td>' + spEsc(x.instructie) + '</td></tr>';
  });
  h += '</table>';

  h += '<h2>Auditlog</h2>';
  if (!audit.ok) h += '<p class="fout">Auditlog niet te lezen.</p>';
  else {
    h += '<table><tr><th>Tijd</th><th>Sessie</th><th>Plek</th><th>Naam</th><th>Actie</th><th>Uitkomst</th><th>Reden</th></tr>';
    (audit.regels || []).forEach(function (r) {
      h += '<tr><td>' + spEsc(new Date(r.tijd).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' })) + '</td><td><code>' + spEsc(r.sessie || '') + '</code></td><td>' + spEsc(r.plek) +
        '</td><td>' + spEsc(r.naam || '') + '</td><td>' + spEsc(r.actie) + '</td><td>' + spEsc(r.uitkomst) + '</td><td>' + spEsc(r.reden || '') + '</td></tr>';
    });
    h += '</table>';
  }
  spStuur(res, 200, spPagina('Sleutelportaal', h));
}

function spNazorgKluis(v, meta) {
  const m = (meta.kluis || {})[v.naam] || {};
  const uit = [];
  if (v.witte_lijst) uit.push('De pod gebruikt de nieuwe waarde pas na een herstart van de claudebot-app; vraag het de machinekamer (de pod kan zichzelf niet herstarten).');
  if (SP_EIGEN.indexOf(v.naam) >= 0) uit.push('Het portaal draait zelf op deze sleutel: trek de oude pas in na die herstart.');
  if (m.nazorg) uit.push(m.nazorg);
  uit.push('Vorige waarde blijft bewaard: "Vorige terugzetten" draait dit terug.');
  return uit;
}

// Eén sleutel wegschrijven (kluis of n8n). Gedeeld door het portaal (/sleutels) en het app-luik (POST /app/sleutels/vervang,
// wv157): één schrijfroute, één auditlog (secondbrain.sleutelportaal_log). Geeft nooit de waarde terug; redenen van buiten
// gaan door spSchoon. t = { plek: 'kluis'|'n8n', naam, waarde, nieuw?, v: { naam, witte_lijst? | id, type, veld } }.
async function spSchrijfTaak(kenmerk, t, meta) {
  if (t.plek === 'kluis') {
    const r = await spRpc('sb_sleutelportaal_schrijven', { p_sessie: kenmerk, p_naam: t.v.naam, p_waarde: t.waarde, p_nieuw: !!t.nieuw });
    if (r.ok) {
      const tekst = r.actie === 'ongewijzigd' ? 'ongewijzigd (zelfde waarde)' : r.actie === 'aangemaakt' ? 'aangemaakt' : 'opgeslagen';
      return { naam: t.naam, plek: 'kluis', ok: true, uitkomst: tekst, actie: r.actie,
        nazorg: r.actie === 'aangemaakt' ? ['Nieuw in de kluis. Moet de pod hem lezen? Vraag de machinekamer om hem op de witte lijst te zetten.'] : r.actie === 'ongewijzigd' ? [] : spNazorgKluis(t.v, meta) };
    }
    return { naam: t.naam, plek: 'kluis', ok: false, uitkomst: 'mislukt: ' + spSchoon(r.reden, t.waarde), nazorg: [] };
  }
  if (t.plek === 'n8n') {
    const veld = await spN8nVeld(t.v.type);
    let ok = false, reden = '', test = '';
    if (!veld || veld !== t.v.veld) reden = 'type niet (meer) ondersteund; doe het in n8n zelf';
    else {
      const body = { data: {}, isPartialData: true }; body.data[veld] = t.waarde;
      const r = await spN8n('PATCH', '/credentials/' + encodeURIComponent(t.v.id), body);
      ok = r.status === 200;
      if (!ok) reden = r.status === 404 ? 'credential bestaat niet meer' : r.status === 403 ? 'geen recht (403)' : r.status === 400 ? 'n8n weigerde de invoer (400)' : 'n8n-fout ' + (r.status || 'onbereikbaar');
      else {
        const tr = await spN8n('POST', '/credentials/' + encodeURIComponent(t.v.id) + '/test');
        if (tr.status === 200 && tr.json && tr.json.status === 'OK') test = 'n8n-test: geslaagd';
        else if (tr.status === 200 && tr.json && /No testing function/i.test(String(tr.json.message || ''))) test = 'n8n-test: dit type is niet te testen; kijk naar de eerstvolgende productierun';
        else if (tr.status === 200 && tr.json) test = 'n8n-test: MISLUKT (' + spSchoon(String(tr.json.message || 'fout').slice(0, 80), t.waarde) + ') - klopt de sleutel?';
        else test = 'n8n-test: niet uit te voeren';
      }
    }
    spLog({ kenmerk: kenmerk }, 'n8n', t.naam, 'bijwerken', ok ? 'opgeslagen' : 'mislukt', ok ? test.slice(0, 120) : reden);
    const m = ((meta && meta.n8n) || {})[t.naam] || {};
    const nazorg = ok ? [test, 'n8n bewaart geen vorige waarde: oude sleutel pas intrekken als dit goed blijkt.'].concat(m.nazorg ? [m.nazorg] : [])
      .concat(t.v.type === 'telegramApi' ? ['Controleer of de Telegram-trigger nog berichten ontvangt; zo niet, workflow uit- en aanzetten.'] : []) : [];
    return { naam: t.naam, plek: 'n8n', ok: ok, uitkomst: ok ? 'opgeslagen' : 'mislukt: ' + reden, nazorg: nazorg };
  }
  return { naam: t.naam, plek: String(t.plek), ok: false, uitkomst: 'mislukt: onbekende plek', nazorg: [] };
}

async function spOpslaan(req, res, sessie, velden) {
  const meta = spMeta();
  const uitkomsten = [];
  const kaart = sessie.velden || {};
  // Eerst alles verzamelen, dan pas schrijven: een fout in veld 3 houdt veld 1 en 2 niet tegen.
  const taken = [];
  Object.keys(kaart).forEach(function (w) {
    const v = kaart[w]; const waarde = typeof velden[w] === 'string' ? velden[w].trim() : '';
    if (!waarde || v.plek === 'kluis-nieuw-naam') return;
    if (v.plek === 'kluis-nieuw') {
      const naam = String(velden[v.naamVeld] || '').trim();
      taken.push({ plek: 'kluis', naam: naam || '(geen naam)', nieuw: true, waarde: waarde, v: { naam: naam } });
    } else taken.push({ plek: v.plek, naam: v.naam, waarde: waarde, v: v });
  });
  for (const t of taken) {
    const u = await spSchrijfTaak(sessie.kenmerk, t, meta);
    if (u.ok) u.nazorg = sleutelNaSchrijven(t, u, 'het sleutelportaal (sessie ' + sessie.kenmerk + ')', 'sleutelportaal');   // wv4172
    uitkomsten.push(u);
  }
  if (taken.length) {
    const goed = uitkomsten.filter(function (u) { return u.ok; }).map(function (u) { return u.naam; });
    const fout = uitkomsten.filter(function (u) { return !u.ok; }).map(function (u) { return u.naam; });
    spTelegram('Sleutelportaal (sessie ' + sessie.kenmerk + '): ' + goed.length + ' opgeslagen' + (goed.length ? ' (' + goed.join(', ') + ')' : '') +
      (fout.length ? ', ' + fout.length + ' mislukt (' + fout.join(', ') + ')' : '') + '. Niet door jou gedaan? Meld het direct aan de machinekamer.');
  } else uitkomsten.push({ naam: '-', plek: '-', ok: false, uitkomst: 'niets ingevuld', nazorg: [] });
  return spOverzicht(req, res, sessie, uitkomsten);
}

// Vangnet: een reden van buiten mag de ingevoerde waarde (of een stuk ervan) nooit terugtonen.
function spSchoon(tekst, waarde) {
  let t = String(tekst == null ? '' : tekst);
  if (waarde && waarde.length >= 4) {
    t = t.split(waarde).join('••••');
    for (let i = 0; i + 8 <= waarde.length && i < 8192; i++) t = t.split(waarde.slice(i, i + 8)).join('••••');
  }
  return t.slice(0, 200);
}

function spCodeAanvraag(req, res) {
  const nu = Date.now();
  spStaat.codeTijden = spStaat.codeTijden.filter(function (t) { return nu - t < 86400000; });
  const laatste = spStaat.codeTijden[spStaat.codeTijden.length - 1] || 0;
  const perUur = spStaat.codeTijden.filter(function (t) { return nu - t < 3600000; }).length;
  if (nu - laatste < SP_CODE_INTERVAL_MS) return spStuur(res, 429, spInlogPagina('Er is net een code verstuurd. Wacht een minuut voor een nieuwe.', true));
  if (perUur >= SP_CODE_PER_UUR || spStaat.codeTijden.length >= SP_CODE_PER_DAG) {
    spLog(null, 'portaal', null, 'code', 'geweigerd', 'grens bereikt');
    return spStuur(res, 429, spInlogPagina('Te veel codes aangevraagd. Probeer het later, of vraag de machinekamer.', true));
  }
  spStaat.codeTijden.push(nu);
  const code = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
  const zout = crypto.randomBytes(16).toString('hex');
  spStaat.code = { hash: spHash(zout + code), zout: zout, tot: nu + SP_CODE_MS, pogingen: 0 };
  const via = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '?').split(',')[0].trim().slice(0, 45);
  return spTelegram('Sleutelportaal: code ' + code + ' (5 min geldig). Aangevraagd via ' + via + '. Niet zelf aangevraagd? Niet invullen en meld het de machinekamer.')
    .then(function (ok) {
      spLog(null, 'portaal', null, 'code', ok ? 'verstuurd' : 'mislukt', ok ? 'via ' + via : 'Telegram niet bereikbaar');
      if (!ok) { spStaat.code = null; return spStuur(res, 502, spInlogPagina('De code kon niet via Telegram worden verstuurd. Probeer het over een minuut opnieuw, of vraag de machinekamer.')); }
      spStuur(res, 200, spInlogPagina('Code verstuurd naar je Telegram (debug-bot). Vul hem hieronder in.', true));
    });
}

function spInloggen(req, res, velden) {
  const c = spStaat.code;
  const invoer = String(velden.c || '').trim();
  if (!c || Date.now() > c.tot) { spStaat.code = null; return spStuur(res, 403, spInlogPagina('Geen geldige code (verlopen of niet aangevraagd). Vraag een nieuwe aan.')); }
  c.pogingen++;
  if (!/^[0-9]{8}$/.test(invoer) || !spGelijk(spHash(c.zout + invoer), c.hash)) {
    const over = SP_CODE_POGINGEN - c.pogingen;
    if (over <= 0) { spStaat.code = null; spLog(null, 'portaal', null, 'inloggen', 'geweigerd', 'te veel pogingen'); }
    return spStuur(res, 403, spInlogPagina(over > 0 ? 'Code klopt niet. Nog ' + over + ' poging(en).' : 'Code ongeldig gemaakt na te veel pogingen. Vraag een nieuwe aan.'));
  }
  spStaat.code = null;
  const id = crypto.randomBytes(32).toString('hex');
  const kenmerk = spHash(id).slice(0, 8);
  spStaat.sessie = { idHash: spHash(id), kenmerk: kenmerk, start: Date.now(), tot: Date.now() + SP_SESSIE_MS, csrf: crypto.randomBytes(24).toString('hex'), velden: {}, formToken: null };
  spLog(spStaat.sessie, 'portaal', null, 'inloggen', 'geslaagd', null);
  spStuur(res, 303, '', {
    Location: SP_PAD,
    'Set-Cookie': SP_COOKIE + '=' + id + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + Math.floor(SP_SESSIE_MAX_MS / 1000),
  });
}

// Gaat er na het schrijven iets mis bij het opbouwen van de pagina, dan moet David dat zien: er kan al iets
// opgeslagen zijn, en het auditlog en de Telegram-melding zeggen wat.
function spFoutNaSchrijven(res) {
  return function (e) {
    logError('sleutelportaal', e);
    if (!res.headersSent) spStuur(res, 500, spPagina('Fout', '<p>Er ging iets mis bij het tonen van de uitkomst. Er kan al iets zijn opgeslagen: kijk in Telegram (melding van de debug-bot) en in het auditlog op <a href="' + SP_PAD + '">het overzicht</a>.</p>'));
  };
}

function sleutelportaalIsPad(req) { const p = reqPath(req); return p === SP_PAD || p.indexOf(SP_PAD + '/') === 0; }

function sleutelportaal(req, res) {
  const p = reqPath(req);
  res._log = { portaal: 'sleutels' };
  if (req.method === 'GET' && p === SP_PAD + '/') return spStuur(res, 303, '', { Location: SP_PAD });
  if (req.method === 'GET' && p === SP_PAD) {
    const s = spSessie(req);
    if (!s) return spStuur(res, 200, spInlogPagina(''));
    return spOverzicht(req, res, s).catch(function (e) { logError('sleutelportaal', e); spStuur(res, 500, spPagina('Fout', '<p>Er ging iets mis bij het laden.</p>')); });
  }
  if (req.method !== 'POST') return spStuur(res, 405, spPagina('Niet toegestaan', '<p>Niet toegestaan.</p>'), { Allow: 'GET, POST' });
  if (!spOriginOk(req)) { req.resume(); return spStuur(res, 403, spPagina('Geweigerd', '<p>Geweigerd: verkeerde herkomst.</p>')); }
  spBody(req, function (fout, velden) {
    if (fout) return spStuur(res, 400, spPagina('Geweigerd', '<p>Ongeldig verzoek.</p>'));
    try {
      if (p === SP_PAD + '/code') return spCodeAanvraag(req, res);
      if (p === SP_PAD + '/inloggen') return spInloggen(req, res, velden);
      const s = spSessie(req);
      if (!s) return spStuur(res, 403, spInlogPagina('Sessie verlopen. Log opnieuw in.'));
      if (!spGelijk(String(velden.t || ''), s.csrf)) return spStuur(res, 403, spPagina('Geweigerd', '<p>Geweigerd: formulier niet geldig. Herlaad de pagina.</p>'));
      if (p === SP_PAD + '/uitloggen') {
        spStaat.sessie = null;
        return spStuur(res, 303, '', { Location: SP_PAD, 'Set-Cookie': SP_COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0' });
      }
      // Eenmalig formuliertoken: dubbel verzenden of 'vernieuwen' schrijft niets twee keer.
      if (!s.formToken || !spGelijk(String(velden.f || ''), s.formToken)) {
        return spStuur(res, 409, spPagina('Al verwerkt', '<p>Dit formulier is al verwerkt of verouderd. <a href="' + SP_PAD + '">Terug naar het overzicht</a>.</p>'));
      }
      s.formToken = null;
      if (p === SP_PAD + '/terugzetten') {
        const naam = String(velden.terug || '');
        const bekend = Object.keys(s.velden || {}).some(function (w) { return s.velden[w].plek === 'kluis' && s.velden[w].naam === naam; });
        if (!bekend) return spOverzicht(req, res, s, [{ naam: naam, plek: 'kluis', ok: false, uitkomst: 'onbekende sleutel', nazorg: [] }]);
        const ookIngevuld = Object.keys(s.velden || {}).some(function (w) { return typeof velden[w] === 'string' && velden[w].trim() && s.velden[w].plek !== 'kluis-nieuw-naam'; });
        return spRpc('sb_sleutelportaal_terugzetten', { p_sessie: s.kenmerk, p_naam: naam }).then(function (r) {
          if (r.ok) spTelegram('Sleutelportaal (sessie ' + s.kenmerk + '): vorige waarde teruggezet voor ' + naam + '.');
          const v = Object.keys(s.velden).map(function (w) { return s.velden[w]; }).find(function (x) { return x.naam === naam; }) || {};
          return spOverzicht(req, res, s, [{ naam: naam, plek: 'kluis', ok: !!r.ok, uitkomst: r.ok ? 'teruggezet (huidige en vorige gewisseld)' : 'mislukt: ' + (r.reden || 'onbekend'),
            nazorg: (r.ok && v.witte_lijst ? ['De pod gebruikt hem pas na een herstart van de claudebot-app; vraag het de machinekamer.'] : [])
              .concat(ookIngevuld ? ['LET OP: de nieuwe waarden die je had ingevuld zijn NIET opgeslagen (je koos terugzetten). Vul ze opnieuw in.'] : []) }]);
        }).catch(spFoutNaSchrijven(res));
      }
      if (p === SP_PAD + '/weggooien') {
        const naam = String(velden.weg || '');
        if (!s.weg || !Object.prototype.hasOwnProperty.call(s.weg, naam)) return spOverzicht(req, res, s, [{ naam: naam.slice(0, 80), plek: 'kluis', ok: false, uitkomst: 'mag hier niet weggegooid worden', nazorg: [] }]);
        const ookIngevuld = Object.keys(s.velden || {}).some(function (w) { return typeof velden[w] === 'string' && velden[w].trim() && s.velden[w].plek !== 'kluis-nieuw-naam'; });
        return spRpc('sb_sleutelportaal_weg', { p_sessie: s.kenmerk, p_naam: naam, p_vraag: null }).then(function (r) {
          if (r.ok) spTelegram('Sleutelportaal (sessie ' + s.kenmerk + '): ' + naam + ' weggegooid (' + (r.ook_vorige ? 'met vorige, ' : '') + 'definitief weg na ' + (r.definitief_na || '14 dagen') + '). Niet door jou gedaan? Meld het direct aan de machinekamer.');
          return spOverzicht(req, res, s, [{ naam: naam, plek: 'kluis', ok: !!r.ok, uitkomst: r.ok ? 'weggegooid' + (r.ook_vorige ? ' (vorige ging mee)' : '') : 'mislukt: ' + (r.reden || 'onbekend'),
            nazorg: (r.ok ? ['Staat nu als ' + String(r.nieuwe_naam || '') + ' in de kluis; op ' + String(r.definitief_na || '') + ' of later haalt de wekelijkse CISO-ronde hem definitief weg. Terughalen kan tot dan via de machinekamer.'] : [])
              .concat(ookIngevuld ? ['LET OP: de nieuwe waarden die je had ingevuld zijn NIET opgeslagen (je koos weggooien). Vul ze opnieuw in.'] : []) }]);
        }).catch(spFoutNaSchrijven(res));
      }
      if (p === SP_PAD + '/opslaan') return spOpslaan(req, res, s, velden).catch(spFoutNaSchrijven(res));
      return spStuur(res, 404, spPagina('Niet gevonden', '<p>Niet gevonden.</p>'));
    } catch (e) {
      logError('sleutelportaal', e);
      return spStuur(res, 500, spPagina('Fout', '<p>Er ging iets mis.</p>'));
    }
  });
}
// ── wv4172 (besluitenpagina nr 198 = 2C98, David Ja 25-11-2026): Sleutelbos zonder huiswerk ──
// "Zal ik Sleutelbos zo maken dat je na het toevoegen of vervangen van een sleutel niets meer hoeft door te geven en bovenaan ziet wat er
// te doen is?" Na een GESLAAGDE schrijfactie (app of sleutelportaal; niet bij 'ongewijzigd') werkt de pod zelf het register bij
// (portaalgegevens.json: vervangen_op of toegevoegd_op, klasse B, vervangen_voor = vandaag + 180 d) en zet hij één box-rij #sleutelbos-nazorg
// voor de machinekamer (waarvoor, Sleutelregister.md, witte lijst/herstart). Draait pas na het schrijven en kan het niet terugdraaien of
// tegenhouden: een fout hier wordt gelogd en eerlijk in de nazorg gezegd. Nooit een waarde: alleen namen en datums.
// Ontwerp + review: mk-scripts/wv4172/ontwerp.md (Codex GO; MOET 1 vervalt: met vervangen_voor + 180 d is de stand "op tijd", ook bij een lek van vandaag).
const SLEUTEL_PERIODE_DAGEN = 180;
const SLEUTEL_VERBODEN_NAAM = new Set(['__proto__', 'constructor', 'prototype']);
const sleutelVandaag = function () { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now()); };
const sleutelPlus = function (ymd, n) { return new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); };
// → { ok, voor, bestond, waarvoor, afhandeling } | { ok: false, reden }
function sleutelRegisterBij(plek, naam, soort, via) {
  const vandaag = sleutelVandaag(), voor = sleutelPlus(vandaag, SLEUTEL_PERIODE_DAGEN), sec = plek === 'kluis' ? 'kluis' : 'n8n';
  if (typeof naam !== 'string' || !naam || naam.length > 200 || SLEUTEL_VERBODEN_NAAM.has(naam)) return { ok: false, reden: 'naam niet bruikbaar als registersleutel' };
  let reden = null, info = null;
  try {
    const ok = VV().wijzig(SP_META_PAD, function (t) {
      let j = null;
      try { j = JSON.parse(t); } catch (e) { reden = 'register onleesbaar'; return null; }
      if (!j || typeof j !== 'object' || !j[sec] || typeof j[sec] !== 'object' || Array.isArray(j[sec])) { reden = 'register zonder sectie ' + sec; return null; }
      const oud = Object.prototype.hasOwnProperty.call(j[sec], naam) ? j[sec][naam] : undefined;
      if (oud !== undefined && (!oud || typeof oud !== 'object' || Array.isArray(oud))) { reden = 'registerrij heeft een onbekende vorm'; return null; }
      const m = oud || {};
      if (soort === 'nieuw') { if (!oud) m.waarvoor = ''; m.toegevoegd_op = vandaag; }
      else m.vervangen_op = vandaag;
      m.klasse = 'B'; m.vervangen_voor = voor; m.vervangen_via = via;
      if (!oud) j[sec][naam] = m;
      // wv4184 (2C71): bestelling van de machinekamer (sectie verwacht) -> uitleg in de registerrij; levering via Sleutelbos krijgt een
      // geleverd-merk dat pas weggaat als de databank kaart en klus heeft afgehandeld (Codex MOET 2: herhaalbaar, niet alleen gelogd)
      let lev = null;
      if (sec === 'kluis' && via === 'sleutelbos') {
        const vw = j.verwacht && typeof j.verwacht === 'object' && !Array.isArray(j.verwacht) ? j.verwacht : null;
        const b = vw && Object.prototype.hasOwnProperty.call(vw, naam) && vw[naam] && typeof vw[naam] === 'object' && !Array.isArray(vw[naam]) ? vw[naam] : null;
        let uitBestelling = false;
        if (b && typeof b.waarvoor === 'string' && b.waarvoor.trim() && !(typeof m.waarvoor === 'string' && m.waarvoor.trim())) { m.waarvoor = b.waarvoor.trim().slice(0, 200); uitBestelling = true; }
        const tMs = Date.now();
        lev = { naam: naam, op: new Date(tMs).toISOString(), wanneer: sleutelWanneer(tMs), soort: soort, besteld: !!b, uitleg: uitBestelling };
        if (b) b.geleverd = { op: lev.op, wanneer: lev.wanneer, soort: soort, uitleg: uitBestelling };
      }
      info = { bestond: !!oud, waarvoor: typeof m.waarvoor === 'string' && m.waarvoor.trim() !== '', afhandeling: typeof m.afhandeling === 'string' ? m.afhandeling.slice(0, 20) : null, levering: lev };
      return JSON.stringify(j, null, 1) + '\n';   // het bestand staat in precies dit formaat (gemeten: rondgang identiek)
    }, { grendel: 5, geenGrendel: boxGeenGrendel });
    return ok && info ? Object.assign({ ok: true, voor: voor }, info) : { ok: false, reden: reden || 'niet geschreven' };
  } catch (e) { logError('sleutel-register', e); return { ok: false, reden: 'schrijffout' }; }
}
function sleutelBoxRij(soort, plek, naam, wie, reg, witteLijst) {
  const nm = String(naam).replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 120), w = String(wie || '').replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 80);
  const doen = [];
  if (!reg.ok) doen.push('registerrij zelf bijwerken (klasse B, ' + (soort === 'nieuw' ? 'toegevoegd_op' : 'vervangen_op') + ' vandaag, vervangen_voor + 180 d)');
  if (!reg.ok || !reg.waarvoor) doen.push('waarvoor invullen in het register (portaalgegevens.json)');
  if (reg.ok && reg.bestond && soort === 'nieuw') doen.push('registerrij bestond al (oude sleutel met deze naam' + (reg.afhandeling ? ', afhandeling ' + reg.afhandeling : '') + '): standvelden nakijken');
  doen.push('Sleutelregister.md bijwerken (overzicht/logboek)');
  if (soort === 'nieuw') doen.push('moet de pod hem lezen: op de witte lijst zetten en een Voor jou-kaart voor de herstart');
  else if (witteLijst) doen.push('de pod leest hem pas na een herstart: Voor jou-kaart voor de herstart als die nog niet loopt');
  if (plek === 'n8n') doen.push('oude sleutel bij de dienst pas intrekken na een geslaagde productierun');
  doen.push('heeft de dienst een eigen einddatum (GitHub, Cloudflare): vervangen_voor daarop zetten');
  return S.werkerBoxRij('Sleutelbos: ' + (soort === 'nieuw' ? 'nieuwe sleutel ' : 'sleutel vervangen ') + nm + ' #sleutelbos-nazorg', [
    'status: open',
    'van: pod (server.js sleutelNaSchrijven, wv4172)',
    'wat: ' + (soort === 'nieuw' ? 'nieuwe sleutel' : 'vervangen') + ' in ' + (plek === 'kluis' ? 'de Supabase-kluis' : 'n8n') + ', door David via ' + w + '; geen waarde in deze rij',
    'register: ' + (reg.ok ? 'vanzelf bijgewerkt (klasse B, vervangen vóór ' + reg.voor + ')' : 'NIET bijgewerkt (' + reg.reden + ')'),
    'te doen (machinekamer): ' + doen.join('; '),
  ]);
}
// Vaste huiswerkzinnen uit spSchrijfTaak/spNazorgKluis die vervallen zodra de box-rij er staat
const SLEUTEL_HUISWERK = [/^Nieuw in de kluis\. Moet de pod hem lezen\?/, /vraag het de machinekamer \(de pod kan zichzelf niet herstarten\)/];
// t = schrijftaak, u = uitkomst van spSchrijfTaak, wie = 'de app ("<apparaat>")' of 'het sleutelportaal'. → nieuwe nazorg (array)
function sleutelNaSchrijven(t, u, wie, via) {
  const nazorg = Array.isArray(u && u.nazorg) ? u.nazorg.slice() : [];
  if (!u || !u.ok || u.actie === 'ongewijzigd' || (t.plek !== 'kluis' && t.plek !== 'n8n')) return nazorg;
  const soort = t.nieuw ? 'nieuw' : 'vervangen';
  let reg = { ok: false, reden: 'niet geprobeerd' }, box = false;
  try { reg = sleutelRegisterBij(t.plek, t.naam, soort, via); } catch (e) { logError('sleutel-register', e); }
  try { box = !!sleutelBoxRij(soort, t.plek, t.naam, wie, reg, !!(t.v && t.v.witte_lijst)); } catch (e) { logError('sleutel-box', e); }
  const uit = box ? nazorg.filter(function (x) { return !SLEUTEL_HUISWERK.some(function (r) { return r.test(String(x)); }); }) : nazorg;
  if (box && t.v && t.v.witte_lijst && soort === 'vervangen') uit.unshift('De pod gebruikt de nieuwe waarde pas na een herstart van de claudebot-app; Socev heeft dat doorgegeven aan de machinekamer.');
  const voorNL = reg.ok ? Number(reg.voor.slice(8, 10)) + '-' + Number(reg.voor.slice(5, 7)) + '-' + reg.voor.slice(0, 4) : '';
  if (reg.ok) uit.push(soort === 'nieuw' ? 'Staat in het sleutelregister; volgende keer vervangen vóór ' + voorNL + '.' : 'Het sleutelregister is bijgewerkt: vervangen vandaag, volgende keer vóór ' + voorNL + '.');
  else uit.push('Het sleutelregister kon niet vanzelf worden bijgewerkt (' + reg.reden + ').');
  uit.push(box ? 'Socev heeft het doorgegeven aan de machinekamer' + (soort === 'nieuw' ? ' (uitleg in het register en, als de pod hem moet lezen, de witte lijst)' : '') + '. Jij hoeft niets meer door te geven.'
    : 'Doorgeven aan de machinekamer lukte niet; meld het daar even.');
  if (reg.ok && reg.levering) uit.levering = reg.levering;   // wv4184: de app-route handelt kaart en klus af (async, sleutelLevering)
  return uit;
}

// ── wv4184 (besluitenpagina nr 171 = 2C71, David Ja 25-11-2026): Sleutelbos als bestelbalie ──
// De machinekamer zet een bestelling in het register (sectie verwacht, mk-scripts/sleutel-bestel.py) en een Voor jou-kaart met doel
// {scherm sleutelbos, focus sleutel:<naam>}. Plakt David die sleutel in Sleutelbos (verse vingerafdruk, gewone poort hierboven), dan:
// uitleg uit de bestelling in de registerrij (sleutelRegisterBij), en hier: de databank sluit de kaart(en) met dat doel en geeft de klus
// die erop wachtte vrij (mk_voor_jou_sleutel_geleverd, migratie mk-scripts/wv4184/migratie.sql). Lukt dat niet (databank weg), dan blijft
// het geleverd-merk in het register staan en probeert de pod het opnieuw (bij GET /app/sleutels en na de start); pas na ok weg.
// Nooit een waarde: alleen naam, tijd en soort. Ontwerp + Codex-review: mk-scripts/wv4184/ontwerp.md.
const SLEUTEL_BESTEL_MAX = 20;
const sleutelWanneer = function (tMs) { return S.appVjDag(S.appYmd(tMs)) + ' ' + S.appKlok(new Date(tMs).toISOString()); };
const sleutelLevBezig = new Set();
// Bewijs en aanvulling: vaste vormen (de databank toetst het bewijs letterlijk)
function sleutelLevTekst(lev) {
  return { bewijs: 'app ' + lev.wanneer + ': David plakte de sleutel in Sleutelbos (vingerafdruk)',
    erbij: '[Pod, wv4184] David plakte sleutel ' + lev.naam + ' in Sleutelbos (' + lev.wanneer + ', verse vingerafdruk): ' + (lev.soort === 'nieuw' ? 'nieuwe kluissleutel' : 'bestaande kluissleutel vervangen') +
      '. Het sleutelregister is bijgewerkt (klasse B' + (lev.uitleg ? ', uitleg uit de bestelling' : '') + '). De pod las de waarde niet en zette hem niet op de witte lijst; moet de pod hem lezen: witte lijst + herstartkaart (zie box-rij #sleutelbos-nazorg).' };
}
// Het register bijwerken na de databank: bestelling weg als het geleverd-merk nog het onze is; zonder bestelling (alleen een kaart)
// bij een fout een merk erbij zetten zodat de herhaling het oppakt. Fout hier = gelogd (de levering zelf is al gebeurd).
function sleutelLevRegister(lev, klaar) {
  try {
    VV().wijzig(SP_META_PAD, function (t) {
      let j; try { j = JSON.parse(t); } catch (e) { return null; }
      if (!j || typeof j !== 'object') return null;
      const vw = j.verwacht && typeof j.verwacht === 'object' && !Array.isArray(j.verwacht) ? j.verwacht : null;
      const b = vw && Object.prototype.hasOwnProperty.call(vw, lev.naam) && vw[lev.naam] && typeof vw[lev.naam] === 'object' ? vw[lev.naam] : null;
      if (klaar) {
        if (!b || !b.geleverd || b.geleverd.op !== lev.op) return null;
        delete vw[lev.naam];
      } else {
        if (b) return null;   // merk staat er al (sleutelRegisterBij)
        if (!vw) j.verwacht = {};
        j.verwacht[lev.naam] = { waarvoor: '', door: 'pod', geleverd: { op: lev.op, wanneer: lev.wanneer, soort: lev.soort, uitleg: false } };
      }
      return JSON.stringify(j, null, 1) + '\n';
    }, { grendel: 5, geenGrendel: boxGeenGrendel });
  } catch (e) { logError('sleutel-bestel', e); }
}
// → { ok, kaarten, vrij } | { ok: false, reden }
async function sleutelLevering(lev) {
  if (!lev || SLEUTEL_VERBODEN_NAAM.has(lev.naam) || sleutelLevBezig.has(lev.naam)) return { ok: false, reden: 'bezig' };
  sleutelLevBezig.add(lev.naam);
  try {
    const tk = sleutelLevTekst(lev);
    let r = null, fout = null;
    try { r = await appSbRpc('mk_voor_jou_sleutel_geleverd', { p_naam: lev.naam, p_bewijs: tk.bewijs, p_erbij: tk.erbij }, 8000); } catch (e) { fout = e; logError('sleutel-bestel', e); }
    if (r && r.ok === true) {
      S.appStaat.vjCache = null; S.appStaat.vjWvCache = null; S.appStaat.wvCache = null;
      const vrij = Array.isArray(r.vrij) ? r.vrij : [], kaarten = Array.isArray(r.kaarten) ? r.kaarten : [];
      if (lev.besteld || kaarten.length) schrijfLog(S.nu() + ' sleutel-bestel ' + velden({ naam: lev.naam, kaarten: kaarten.length, vrij: vrij.map(function (x) { return 'wv' + x; }).join(',') || '-' }));
      sleutelLevRegister(lev, true);
      return { ok: true, kaarten: kaarten.length, vrij: vrij.length };
    }
    // Een vormfout (r.ok false) komt niet vanzelf goed: niet eindeloos herhalen
    if (r && r.ok === false) { logError('sleutel-bestel', new Error('geweigerd: ' + String(r.reden || '').slice(0, 120))); sleutelLevRegister(lev, true); return { ok: false, reden: String(r.reden || 'geweigerd').slice(0, 120) }; }
    sleutelLevRegister(lev, false);
    return { ok: false, reden: fout ? 'databank niet bereikbaar' : 'geen antwoord', later: true };
  } finally { sleutelLevBezig.delete(lev.naam); }
}
function sleutelLevNazorg(lev, r) {
  if (r && r.ok && r.vrij > 0) return 'Socev had hierom gevraagd: de kaart in Voor jou is dicht en de klus die erop wachtte gaat verder.';
  if (r && r.ok && r.kaarten > 0) return 'Socev had hierom gevraagd: de kaart in Voor jou is dicht.';
  if (r && r.ok) return lev.besteld ? 'Socev had hierom gevraagd; de bestelling is afgehandeld.' : null;
  if (r && r.later && lev.besteld) return 'De kaart in Voor jou gaat vanzelf dicht zodra Socev de databank weer bereikt.';
  return null;
}
// Herhaling: geleverde bestellingen waarvan de afhandeling nog niet lukte (hooguit eens per minuut, op de achtergrond)
let sleutelLevHerhaalOp = 0;
function sleutelLevHerhaal() {
  if (Date.now() - sleutelLevHerhaalOp < 60000 || !rolPrimair()) return;
  sleutelLevHerhaalOp = Date.now();
  const vw = spMeta().verwacht;
  if (!vw || typeof vw !== 'object' || Array.isArray(vw)) return;
  Object.keys(vw).slice(0, SLEUTEL_BESTEL_MAX).forEach(function (naam) {
    const g = vw[naam] && vw[naam].geleverd;
    if (!S.APP_SLEUTEL_KLUIS_RE.test(naam) || !g || typeof g !== 'object' || typeof g.op !== 'string' || !/^\d{1,2}-\d{1,2} \d{1,2}:\d{2}$/.test(String(g.wanneer || ''))) return;
    sleutelLevering({ naam: naam, op: g.op, wanneer: g.wanneer, soort: g.soort === 'vervangen' ? 'vervangen' : 'nieuw', besteld: vw[naam].door !== 'pod', uitleg: g.uitleg === true })
      .catch(function (e) { logError('sleutel-bestel', e); });
  });
}
setTimeout(function () { try { sleutelLevHerhaal(); } catch (e) { logError('sleutel-bestel', e); } }, 90000).unref();
// Wat de app toont: open bestellingen (nog niet geleverd), alleen vaste vormen; een maaklink alleen als https zonder inlog in het adres
// (de app toont hem bovendien alleen bij een bekende aanbieder: de links in Sleutelbos komen nooit zomaar van de pod of uit de vault)
function sleutelBestellingen(meta, kluisNamen) {
  const vw = meta && meta.verwacht && typeof meta.verwacht === 'object' && !Array.isArray(meta.verwacht) ? meta.verwacht : {};
  return Object.keys(vw).filter(function (naam) {
    const b = vw[naam];
    return S.APP_SLEUTEL_KLUIS_RE.test(naam) && !/__/.test(naam) && !S.APP_SLEUTEL_PORTAAL_KLUIS.has(naam) && b && typeof b === 'object' && !Array.isArray(b) && !b.geleverd && b.door !== 'pod';
  }).slice(0, SLEUTEL_BESTEL_MAX).map(function (naam) {
    const b = vw[naam];
    let link = null;
    try { const u = new URL(String(b.maaklink || '')); if (u.protocol === 'https:' && !u.username && !u.password && String(b.maaklink).length <= 300) link = u.href; } catch (e) { link = null; }
    const dag = typeof b.besteld_op === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.besteld_op) ? b.besteld_op : null;
    return { naam: naam, waarvoor: S.appSleutelTekst(typeof b.waarvoor === 'string' ? b.waarvoor : '', 200), maaklink: link, besteld_op: dag, bestaat: !!(kluisNamen && kluisNamen.has(naam)) };
  });
}
// ── einde wv4184 (pod-deel; app-routes hieronder roepen sleutelLevering) ──
// ── einde sleutelportaal ─────────────────────────────────────────────────────
  return { POD_FAVICON, SP_CHAT, podStijl, sleutelBestellingen, sleutelLevHerhaal, sleutelLevNazorg, sleutelLevering, sleutelNaSchrijven, sleutelportaal, sleutelportaalIsPad, spMeta, spN8n, spN8nLijst, spN8nVeld, spRpc, spSchrijfTaak };
};
