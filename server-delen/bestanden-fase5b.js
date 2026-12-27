'use strict';
// server-delen/bestanden-fase5b.js — uit server.js geknipt (regels 8239–8784 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BEURTEN, APP_BEURT_LOPEND, APP_DATA, APP_ECHT, APP_IO, APP_KANALEN, APP_RIJ_GETYPT_MAX, APP_TEKST_MAX, APP_UIT, APP_UPLOAD_BESTAND_MAX, APP_UPLOAD_BEURT_MAX, APP_UPLOAD_DEEL, APP_UPLOAD_DELEN_MAX, APP_UPLOAD_DIR, APP_UPLOAD_GROOT_MAX, APP_UPLOAD_MAX_N, APP_UPLOAD_MS, APP_UPLOAD_PER_UUR, APP_UPLOAD_SCHIJF_RESERVE, APP_UPLOAD_TOTAAL_MAX, DEFAULT_WS, appBeurtIds, appGetyptInRij, appInhoudKlopt, appLeesJson, appLopendLees, appMagBeurt, appOntmasker, appRijAan, appSchrijfJson, appSha, appStaat, appStartBeurt, appStartFout, appStuur, appTeller, appWachtInRij, appWeiger, codeIdVanKanaal, crypto, fs, jobs, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_ANTWOORD_OP_GEVOELIG, APP_ANTWOORD_OP_KANALEN, APP_ANTWOORD_SOORTEN, APP_CHATLOG_NIET, APP_JOB_RE, NZA_STUK, NZA_VRAGEN, NZA_VRAGEN_DRAAD_RE, appAntwoordOpRegel, appAntwoordOpZoek, appAntwoordVanSocev, appConceptWeg, appHoofdStart, appOverLabel, appOverRegel, appRijStaart, nzaDoorvraagPrompt, nzaStukIn, pmaChatIn, voorpostBijStart, voorpostStart, SNEL_VERDER, middenAan, middenStart, snelBeurt, snelProbeer
// ── fase 5b: bestanden (wv99, bouwplan § 4.7) ──
// Klaarstaand: APP_UPLOAD_DIR/<apparaat>/<sha256(beurt_id) 32>/<n> + <n>.json {naam}. Alleen hetzelfde apparaat kan ze in
// een beurt gebruiken; na het starten van de beurt (of na een uur, of bij de noodstop) weg.
function appUploadMap(a, bid) { return path.join(APP_UPLOAD_DIR, a.id, appSha(bid).slice(0, 32)); }
function appUploadLijst(dir) {
  let namen;
  try { namen = fs.readdirSync(dir); } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
  const uit = [];
  namen.forEach(function (f) {
    const m = /^([1-9][0-9]?)\.json$/.exec(f);
    if (!m) return;
    const meta = appLeesJson(path.join(dir, f), null);
    if (!meta || typeof meta.naam !== 'string' || !meta.naam) return;
    let st;
    try { st = fs.statSync(path.join(dir, m[1])); } catch (e) { return; }
    if (st.isFile()) uit.push({ n: Number(m[1]), naam: meta.naam, grootte: st.size });
  });
  return uit.sort(function (x, y) { return x.n - y.n; });
}
// Verlopen klaarstaande mappen weg (alles bij de noodstop); geeft het aantal bytes dat daarna nog klaarstaat.
function appUploadOpruim(alles) {
  let bytes = 0;
  let apparaten = [];
  try { apparaten = fs.readdirSync(APP_UPLOAD_DIR); } catch (e) { if (!e || e.code !== 'ENOENT') logError('app-upload-opruim', e); return 0; }
  apparaten.forEach(function (ap) {
    const ad = path.join(APP_UPLOAD_DIR, ap);
    let mappen = [];
    try { mappen = fs.readdirSync(ad); } catch (e) { return; }
    mappen.forEach(function (m) {
      const md = path.join(ad, m);
      try {
        if (alles || Date.now() - fs.statSync(md).mtimeMs > APP_UPLOAD_MS) return fs.rmSync(md, { recursive: true, force: true });
        fs.readdirSync(md).forEach(function (f) { try { bytes += fs.statSync(path.join(md, f)).size; } catch (e) {} });
      } catch (e) { logError('app-upload-opruim', e); }
    });
  });
  return bytes;
}
// io/<job> van app-beurten met bestanden die nooit draaiden (pod herstart, job na 24 u opgeruimd): weg. Alleen mappen met
// het merkteken; een wachtende of lopende app-beurt blijft staan (Fable-review wv99 M1).
const APP_IO_MERK = '.app-upload';
function appIoOpruim() {
  let n = 0, namen = [];
  if (!APP_ECHT && !process.env.IO_DIR) return 0;   // wv318: een proefserver ruimt nooit de echte io op (andere jobs-lijst)
  try { namen = fs.readdirSync(APP_IO); } catch (e) { return 0; }
  const lopend = fs.existsSync(APP_BEURT_LOPEND) ? appLopendLees() : {};
  namen.forEach(function (id) {
    if (!/^[a-f0-9]{16}$/.test(id)) return;
    const j = jobs[id];
    if (j && (j.status === 'pending' || j.status === 'running')) return;
    if (lopend[id]) return;   // wv716: de opvangronde leest hier nog out/ en codex-last.md
    try {
      if (!fs.existsSync(path.join(APP_IO, id, APP_IO_MERK))) return;
      fs.rmSync(path.join(APP_IO, id), { recursive: true, force: true }); n++;
    } catch (e) { logError('app-io-opruim', e); }
  });
  return n;
}
// Bestandsnaam uit de app: alleen het laatste deel, geen stuurtekens of richtingstekens, geen verborgen bestand, ≤ 120 tekens.
function appSchoneNaam(n) {
  let s = String(n || '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  if (/^\.+$/.test(s)) s = '';
  if (s.charAt(0) === '.') s = '_' + s.slice(1);
  const tekens = Array.from(s);
  if (tekens.length > 120) {
    const p = s.lastIndexOf('.'), ext = (p > 0 && s.length - p <= 10) ? s.slice(p) : '';
    s = Array.from(ext ? s.slice(0, p) : s).slice(0, 120 - ext.length).join('') + ext;
  }
  return s;
}
// Dubbele namen uniek: image.jpg, image (2).jpg, … (hoofdletterongevoelig).
function appUniekeNaam(naam, gehad) {
  const p = naam.lastIndexOf('.');
  const stam = p > 0 ? naam.slice(0, p) : naam, ext = p > 0 ? naam.slice(p) : '';
  let k = naam, i = 2;
  while (gehad.has(k.toLowerCase())) k = stam + ' (' + (i++) + ')' + ext;
  gehad.add(k.toLowerCase());
  return k;
}
const APP_BEELD_RE = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i;
// Standaardopdrachten van Telegram, letterlijk (CLAUDE.md § Socev-app; bouwplan § 8 #21).
const APP_FOTO_OPDRACHT = 'Analyseer de bijgevoegde foto (lees alle zichtbare tekst en begrijp de inhoud) en verwerk de relevante informatie direct in mijn Second Brain volgens de vault-conventies (zie CLAUDE.md, AGENTS.md en de index.md): werk de juiste pagina(s) bij of maak ze aan, met bronvermelding. Geef daarna een korte samenvatting van wat je hebt vastgelegd en op welke pagina(s).';
function appBestandenPrompt(tekst, namen, groot) {
  // wv3224: een groot bestand (> 20 MB, tot 200 MB) niet in één keer inlezen
  const grootRegel = groot && groot.length ? ' Groot: ' + groot.join(', ') + '; lees dat in delen (bijvoorbeeld pdftotext of per paginabereik), niet in één keer.' : '';
  const kop = 'David stuurde via de app ' + (namen.length === 1 ? '1 bestand' : namen.length + ' bestanden') + ' in één bericht: ' +
    namen.join(', ') + '. ' + (namen.length === 1 ? 'Het staat' : 'Ze staan') + ' in je invoermap.' + grootRegel;
  const bundel = namen.length > 1 ? 'Dit is één bundel, geen losse berichten (zoals het bestandenportaal): doe het met alle bestanden samen en antwoord één keer.' : '';
  if (tekst) return kop + '\n\nZijn tekst:\n' + tekst + (bundel ? '\n\n' + bundel : '');
  const fotos = namen.filter(function (n) { return APP_BEELD_RE.test(n); }), docs = namen.filter(function (n) { return !APP_BEELD_RE.test(n); });
  const delen = [];
  if (fotos.length) delen.push(APP_FOTO_OPDRACHT + (namen.length > 1 ? ' (Geldt voor: ' + fotos.join(', ') + '.)' : ''));
  docs.forEach(function (n) { delen.push('Zet dit bestand om naar nette markdown: ' + n); });
  return kop + '\n\nGeen tekst erbij; de standaardopdracht van Telegram geldt:\n' + delen.join('\n') + (bundel ? '\n\n' + bundel : '');
}

// wv3224: vrije ruimte op de schijf van de uploadmap (null = niet te meten; dan geen weigering op schijfruimte)
function appUploadVrij() {
  try { const st = fs.statfsSync(fs.existsSync(APP_UPLOAD_DIR) ? APP_UPLOAD_DIR : APP_DATA); return st.bavail * st.bsize; } catch (e) { return null; }
}
const APP_UPLOAD_SCHIJF_VOL = 'de pod heeft nu te weinig schijfruimte voor dit bestand; zet het in de vault of stuur een link (de machinekamer is gewaarschuwd)';
function appUploadSchijfVol(extra) {
  const vrij = appUploadVrij();
  if (vrij === null || vrij - extra >= APP_UPLOAD_SCHIJF_RESERVE) return false;
  logError('app-upload-schijf', new Error('te weinig vrij voor upload: ' + Math.round(vrij / 1048576) + ' MB vrij, ' + Math.round(extra / 1048576) + ' MB gevraagd'));
  return true;
}
const appUploadMb = function (b) { return Math.round(b / 1048576) + ' MB'; };

// POST /app/upload/<beurt_id>/<n>: één bestand, ruwe bytes (application/octet-stream), naam in X-App-Naam (URI-gecodeerd).
// Hetzelfde n nog eens = vervangen (herhaling na een time-out). Fouten komen terug; een half bestand blijft nooit staan.
// wv3224: POST /app/upload/<beurt_id>/<n>/<i>/<k> = stuk i van k van een groot bestand (appUploadDeel).
function appUpload(req, res, reg, a, rest) {
  const weg = function (st, f, r) { req.resume(); return appWeiger(res, st, f, r); };
  const m = /^([a-z0-9-]{8,64})\/([1-9][0-9]?)(?:\/([1-9][0-9]?)\/([1-9][0-9]?))?$/.exec(rest);
  if (!m || Number(m[2]) > APP_UPLOAD_MAX_N) return weg(400, 'ongeldig uploadadres', 'upload pad');
  if (m[3] !== undefined) return appUploadDeel(req, res, a, m[1], Number(m[2]), Number(m[3]), Number(m[4]), weg);
  const bid = m[1], n = Number(m[2]);
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/octet-stream') return weg(415, 'alleen ruwe bestandsinhoud', 'upload soort');
  let naam = '';
  const kop = String(req.headers['x-app-naam'] || '');
  if (kop.length <= 1000) { try { naam = appSchoneNaam(decodeURIComponent(kop)); } catch (e) { naam = ''; } }
  if (!naam) return weg(400, 'bestandsnaam ontbreekt', 'upload naam');
  const lengte = req.headers['content-length'] !== undefined ? Number(req.headers['content-length']) : null;
  if (lengte !== null && lengte > APP_UPLOAD_BESTAND_MAX) return weg(413, 'bestand te groot (max ' + (APP_UPLOAD_BESTAND_MAX >> 20) + ' MB per bestand)', 'upload te groot');
  if (appBeurtIds()[appSha(bid)]) return weg(409, 'dit bericht is al verstuurd', 'upload na beurt');
  if (!appTeller(String(a.id).indexOf('fac-') === 0 ? 'upload-fac' : 'upload', APP_UPLOAD_PER_UUR, 3600000)) return weg(429, 'te veel bestanden dit uur (max ' + APP_UPLOAD_PER_UUR + ')', 'grens upload');   // wv856: de Facturen-ingang telt apart (diffreview #2)
  const dir = appUploadMap(a, bid);
  let klaar;
  try { klaar = appUploadLijst(dir); } catch (e) { logError('app-upload', e); return weg(503, 'opslag op de pod onleesbaar', 'upload lijst'); }
  const anderen = klaar.filter(function (x) { return x.n !== n; });
  if (anderen.length >= APP_UPLOAD_MAX_N) return weg(413, 'te veel bestanden in één bericht (max ' + APP_UPLOAD_MAX_N + ')', 'upload aantal');
  if (appUploadOpruim(false) > APP_UPLOAD_TOTAAL_MAX) return weg(507, 'de pod heeft nu geen ruimte voor meer bestanden; probeer het over een uur', 'upload vol');
  if (appUploadSchijfVol(lengte || APP_UPLOAD_BESTAND_MAX)) return weg(507, APP_UPLOAD_SCHIJF_VOL, 'upload schijf vol');   // wv3224
  const max = Math.min(APP_UPLOAD_BESTAND_MAX, APP_UPLOAD_BEURT_MAX - anderen.reduce(function (t, x) { return t + x.grootte; }, 0));
  const teGroot = 'bestanden samen te groot (max ' + (APP_UPLOAD_BEURT_MAX >> 20) + ' MB per bericht)';
  if (max <= 0 || (lengte !== null && lengte > max)) return weg(413, teGroot, 'upload samen te groot');
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { logError('app-upload', e); return weg(500, 'opslag op de pod mislukt', 'upload map'); }
  const deel = path.join(dir, n + '.deel-' + crypto.randomBytes(4).toString('hex'));
  let ws;
  try { ws = fs.createWriteStream(deel, { flags: 'wx', mode: 0o600 }); } catch (e) { logError('app-upload', e); return weg(500, 'opslag op de pod mislukt', 'upload open'); }
  let bytes = 0, af = false;
  const hash = res._app.inhoud ? crypto.createHash('sha256') : null;   // wv316: getekende inhoudshash narekenen
  // Eerst het halve bestand weg (pas na 'close': het openen loopt asynchroon), dan pas antwoorden.
  const mis = function (st, f, r) {
    if (af) return; af = true;
    req.resume();
    const klaar = function () { fs.rm(deel, { force: true }, function () {
      if (res.headersSent) return;
      if (st === 401) { res._app.reden = r; return appStuur(res, 401, { ok: false, fout: f, binding: 'inhoud' }); }   // wv316
      appWeiger(res, st, f, r);
    }); };
    if (ws.closed) klaar(); else { ws.once('close', klaar); ws.destroy(); }
  };
  ws.on('error', function (e) { logError('app-upload', e); mis(500, 'opslag op de pod mislukt', 'upload schrijven'); });
  req.on('aborted', function () { mis(400, 'upload afgebroken', 'upload afgebroken'); });
  req.on('error', function () { mis(400, 'upload afgebroken', 'upload afgebroken'); });
  req.on('data', function (c) {
    if (af) return;
    bytes += c.length;
    if (bytes > max) return mis(413, max < APP_UPLOAD_BESTAND_MAX ? teGroot : 'bestand te groot (max ' + (APP_UPLOAD_BESTAND_MAX >> 20) + ' MB per bestand)', 'upload te groot (stroom)');
    if (hash) hash.update(c);
    if (!ws.write(c)) { req.pause(); ws.once('drain', function () { if (!af) req.resume(); }); }
  });
  req.on('end', function () {
    if (af) return;
    if (!bytes) return mis(400, 'leeg bestand', 'upload leeg');
    if (lengte !== null && bytes !== lengte) return mis(400, 'upload onvolledig', 'upload lengte');
    if (hash && !appInhoudKlopt(res, hash)) return mis(401, 'open opnieuw met je vingerafdruk', 'binding fout:inhoud');
    ws.end(function () {
      if (af) return;
      try {
        if (fs.existsSync(APP_UIT)) throw Object.assign(new Error('noodstop'), { noodstop: true });
        if (appBeurtIds()[appSha(bid)]) throw Object.assign(new Error('al verstuurd'), { al: true });
        const tmp = deel + '.json';   // uniek per stroom (Fable-review wv99 Z4)
        fs.writeFileSync(tmp, JSON.stringify({ naam: naam, t: new Date().toISOString() }), { mode: 0o600 });
        fs.renameSync(deel, path.join(dir, String(n)));
        fs.renameSync(tmp, path.join(dir, n + '.json'));
        appUploadDelenWeg(dir, n);   // wv3224: een eerder half groot bestand onder hetzelfde nummer is nu vervangen
      } catch (e) {
        if (e && e.noodstop) return mis(503, 'de app staat uit (noodstop)', 'app-uit (tijdens upload)');
        if (e && e.al) return mis(409, 'dit bericht is al verstuurd', 'upload na beurt');
        logError('app-upload', e); return mis(500, 'opslag op de pod mislukt', 'upload afronden');
      }
      af = true;
      res._app.reden = 'upload ' + n + ' (' + bytes + ' B)';
      appStuur(res, 200, { ok: true, n: n, naam: naam, grootte: bytes });
    });
  });
}

// wv3224: stuk i van k van één groot bestand. Elk stuk komt in <n>.d<i> (eerst tijdelijk, pas na volledige ontvangst en een kloppende
// getekende inhoudshash op zijn plek); welke stukken binnen zijn staat in <n>.delen.json {naam, k, ontvangen, laatste, bezig}. Zijn alle k
// er, dan voegt één verzoek ze samen tot <n> + <n>.json, precies zoals een gewone upload; daarvoor ziet appUploadLijst/appBeurt het niet.
// Een stuk dat halverwege afbreekt telt niet mee en raakt een eerder goed stuk niet (Codex-review MOET 1). Het antwoord noemt wat nog ontbreekt
// (ontbreekt), zodat de app na een onderbreking alleen die stukken opnieuw stuurt. Opruimen: de map gaat na een uur zonder
// beweging weg (appUploadOpruim, zoals elke klaarstaande upload), bij versturen van de beurt (appUploadWeg) of de noodstop.
function appUploadDelenWeg(dir, n) {
  let namen = [];
  try { namen = fs.readdirSync(dir); } catch (e) { return; }
  const re = new RegExp('^' + n + '\\.(d[1-9][0-9]?(\\..*)?|delen\\.json(\\..*)?|samen\\..*)$');
  namen.forEach(function (f) { if (re.test(f)) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch (e) { logError('app-upload-deel', e); } } });
}
// Codex-review wv3224 MOET 2/3: wat lopende grote bestanden nog mogen worden, telt al mee (reservering = k × 8 MiB per bestand, min wat er al ligt).
// Geeft { totaal: nog te komen over alle mappen, map: { <n>: k × 8 MiB } voor de gevraagde map }.
function appUploadReservering(eigenDir) {
  const uit = { totaal: 0, map: {} };
  let apparaten = [];
  try { apparaten = fs.readdirSync(APP_UPLOAD_DIR); } catch (e) { return uit; }
  apparaten.forEach(function (ap) {
    let mappen = [];
    try { mappen = fs.readdirSync(path.join(APP_UPLOAD_DIR, ap)); } catch (e) { return; }
    mappen.forEach(function (m) {
      const md = path.join(APP_UPLOAD_DIR, ap, m);
      let namen = [];
      try { namen = fs.readdirSync(md); } catch (e) { return; }
      namen.forEach(function (f) {
        const x = /^([1-9][0-9]?)\.delen\.json$/.exec(f);
        if (!x) return;
        const st = appLeesJson(path.join(md, f), null);
        if (!st || !Number.isInteger(st.k) || !Array.isArray(st.ontvangen)) return;
        uit.totaal += Math.max(0, st.k - st.ontvangen.length) * APP_UPLOAD_DEEL;
        if (md === eigenDir) uit.map[x[1]] = st.k * APP_UPLOAD_DEEL;
      });
    });
  });
  return uit;
}
const APP_UPLOAD_SAMEN_STIL_MS = 2 * 60 * 1000;   // een samenvoeging die zo lang 'bezig' staat, is afgebroken (herstart)
function appUploadDeel(req, res, a, bid, n, i, k, weg) {
  if (String(a.id).indexOf('fac-') === 0) return weg(400, 'ongeldig uploadadres', 'upload deel fac');   // alleen Davids eigen app
  if (k < 2 || i > k) return weg(400, 'ongeldig uploadadres', 'upload deel pad');
  if (k > APP_UPLOAD_DELEN_MAX) return weg(413, 'bestand te groot (max ' + appUploadMb(APP_UPLOAD_GROOT_MAX) + ' per bestand)', 'upload deel aantal');
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/octet-stream') return weg(415, 'alleen ruwe bestandsinhoud', 'upload soort');
  let naam = '';
  const kop = String(req.headers['x-app-naam'] || '');
  if (kop.length <= 1000) { try { naam = appSchoneNaam(decodeURIComponent(kop)); } catch (e) { naam = ''; } }
  if (!naam) return weg(400, 'bestandsnaam ontbreekt', 'upload naam');
  const lengte = req.headers['content-length'] !== undefined ? Number(req.headers['content-length']) : NaN;
  if (!Number.isInteger(lengte) || lengte < 1 || lengte > APP_UPLOAD_DEEL || (i < k && lengte !== APP_UPLOAD_DEEL)) return weg(400, 'ongeldig stuk', 'upload deel lengte');
  if (appBeurtIds()[appSha(bid)]) return weg(409, 'dit bericht is al verstuurd', 'upload na beurt');
  // per uur telt één groot bestand als één upload (het eerste stuk), niet als 25
  if (i === 1 && !appTeller('upload', APP_UPLOAD_PER_UUR, 3600000)) return weg(429, 'te veel bestanden dit uur (max ' + APP_UPLOAD_PER_UUR + ')', 'grens upload');
  const dir = appUploadMap(a, bid);
  let klaar;
  try { klaar = appUploadLijst(dir); } catch (e) { logError('app-upload', e); return weg(503, 'opslag op de pod onleesbaar', 'upload lijst'); }
  const anderen = klaar.filter(function (x) { return x.n !== n; });
  if (anderen.length >= APP_UPLOAD_MAX_N) return weg(413, 'te veel bestanden in één bericht (max ' + APP_UPLOAD_MAX_N + ')', 'upload aantal');
  const statPad = path.join(dir, n + '.delen.json');
  let stand = appLeesJson(statPad, null);
  const nieuw = !stand || stand.k !== k || stand.naam !== naam || !Array.isArray(stand.ontvangen);
  const teGroot = 'bestanden samen te groot (max ' + appUploadMb(APP_UPLOAD_BEURT_MAX) + ' per bericht)';
  // herhaling van een stuk nadat dit bestand al compleet is (het antwoord ging verloren): meteen compleet, niets opnieuw
  const alKlaar = !stand && klaar.find(function (x) { return x.n === n && x.naam === naam && x.grootte > (k - 1) * APP_UPLOAD_DEEL && x.grootte <= k * APP_UPLOAD_DEEL; });
  if (alKlaar) { req.resume(); res._app.reden = 'upload ' + n + ' deel ' + i + '/' + k + ' al compleet'; return appStuur(res, 200, { ok: true, n: n, deel: i, k: k, compleet: true, naam: naam, grootte: alKlaar.grootte, al: true }); }
  if (nieuw) {
    // grenzen met reservering (Codex MOET 2/3): complete andere bestanden + lopende andere (k × 8 MiB) + dit bestand (k × 8 MiB) per bericht;
    // alles wat klaarstaat + wat lopende uploads nog mogen worden + dit bestand over alle mappen
    const res2 = appUploadReservering(dir);
    const lopend = Object.keys(res2.map).reduce(function (t, x) { return Number(x) === n ? t : t + res2.map[x]; }, 0);
    if (anderen.reduce(function (t, x) { return t + x.grootte; }, 0) + lopend + (k - 1) * APP_UPLOAD_DEEL + (i === k ? lengte : 1) > APP_UPLOAD_BEURT_MAX) return weg(413, teGroot, 'upload samen te groot');
    if (appUploadOpruim(false) + res2.totaal + k * APP_UPLOAD_DEEL > APP_UPLOAD_TOTAAL_MAX) return weg(507, 'de pod heeft nu geen ruimte voor meer bestanden; probeer het over een uur', 'upload vol');
  }
  if (appUploadSchijfVol(nieuw ? 2 * k * APP_UPLOAD_DEEL : 2 * APP_UPLOAD_DEEL)) return weg(507, APP_UPLOAD_SCHIJF_VOL, 'upload schijf vol');   // ×2: stukken + samengevoegd
  // Codex MOET 1: elk stuk eerst in een eigen tijdelijk bestand; pas na volledige ontvangst + geldige inhoudshash wordt het <n>.d<i>.
  // Een afgebroken of afgekeurde herhaling raakt zo nooit een stuk dat al goed binnen was.
  const tmpPad = path.join(dir, n + '.d' + i + '.' + crypto.randomBytes(4).toString('hex'));
  let ws;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (nieuw) {   // ander bestand onder hetzelfde nummer (of het eerste stuk): opnieuw beginnen
      appUploadDelenWeg(dir, n);
      stand = { naam: naam, k: k, ontvangen: [], laatste: null, t: new Date().toISOString() };
      const tmp = statPad + '.' + crypto.randomBytes(4).toString('hex');
      fs.writeFileSync(tmp, JSON.stringify(stand), { mode: 0o600 });
      fs.renameSync(tmp, statPad);
    }
    ws = fs.createWriteStream(tmpPad, { flags: 'wx', mode: 0o600 });
  } catch (e) { logError('app-upload-deel', e); return weg(500, 'opslag op de pod mislukt', 'upload deel map'); }
  let bytes = 0, af = false;
  const hash = res._app.inhoud ? crypto.createHash('sha256') : null;
  const mis = function (st, f, r) {
    if (af) return; af = true;
    req.resume();
    const klaar2 = function () { fs.rm(tmpPad, { force: true }, function () {
      if (res.headersSent) return;
      if (st === 401) { res._app.reden = r; return appStuur(res, 401, { ok: false, fout: f, binding: 'inhoud' }); }
      appWeiger(res, st, f, r);
    }); };
    if (ws.closed) klaar2(); else { ws.once('close', klaar2); ws.destroy(); }
  };
  ws.on('error', function (e) { logError('app-upload-deel', e); mis(500, 'opslag op de pod mislukt', 'upload deel schrijven'); });
  req.on('aborted', function () { mis(400, 'upload afgebroken', 'upload afgebroken'); });
  req.on('error', function () { mis(400, 'upload afgebroken', 'upload afgebroken'); });
  req.on('data', function (c) {
    if (af) return;
    bytes += c.length;
    if (bytes > lengte) return mis(400, 'upload onvolledig', 'upload deel te lang');
    if (hash) hash.update(c);
    if (!ws.write(c)) { req.pause(); ws.once('drain', function () { if (!af) req.resume(); }); }
  });
  req.on('end', function () {
    if (af) return;
    if (bytes !== lengte) return mis(400, 'upload onvolledig', 'upload deel lengte');
    if (hash && !appInhoudKlopt(res, hash)) return mis(401, 'open opnieuw met je vingerafdruk', 'binding fout:inhoud');
    ws.end(function () {
      if (af) return;
      // synchroon (één tik): stand lezen, stuk plaatsen, stand bijwerken en zo nodig het samenvoegen claimen — gelijktijdige stukken
      // kunnen elkaar zo niet overschrijven en er voegt er hooguit één samen
      let st2, ontbreekt;
      try {
        if (fs.existsSync(APP_UIT)) throw Object.assign(new Error('noodstop'), { noodstop: true });
        if (appBeurtIds()[appSha(bid)]) throw Object.assign(new Error('al verstuurd'), { al: true });
        st2 = appLeesJson(statPad, null);
        if (!st2 || st2.k !== k || st2.naam !== naam || !Array.isArray(st2.ontvangen)) throw Object.assign(new Error('vervangen'), { vervangen: true });
        fs.renameSync(tmpPad, path.join(dir, n + '.d' + i));
        if (st2.ontvangen.indexOf(i) < 0) st2.ontvangen.push(i);
        if (i === k) st2.laatste = bytes;
        ontbreekt = [];
        for (let x = 1; x <= k; x++) if (st2.ontvangen.indexOf(x) < 0) ontbreekt.push(x);
        const bezig = st2.bezig && Date.now() - Date.parse(st2.bezig) < APP_UPLOAD_SAMEN_STIL_MS;
        if (!ontbreekt.length && !bezig) st2.bezig = new Date().toISOString();
        else if (!ontbreekt.length) ontbreekt = null;   // een ander verzoek voegt al samen
        const tmp = statPad + '.' + crypto.randomBytes(4).toString('hex');
        fs.writeFileSync(tmp, JSON.stringify(st2), { mode: 0o600 });
        fs.renameSync(tmp, statPad);
      } catch (e) {
        if (e && e.noodstop) return mis(503, 'de app staat uit (noodstop)', 'app-uit (tijdens upload)');
        if (e && e.al) return mis(409, 'dit bericht is al verstuurd', 'upload na beurt');
        if (e && e.vervangen) return mis(409, 'dit bestand werd intussen opnieuw begonnen; probeer het opnieuw', 'upload deel vervangen');
        logError('app-upload-deel', e); return mis(500, 'opslag op de pod mislukt', 'upload deel afronden');
      }
      af = true;
      const reden = 'upload ' + n + ' deel ' + i + '/' + k + ' (' + bytes + ' B)';
      if (ontbreekt === null) { res._app.reden = reden + ' samenvoegen loopt al'; return appStuur(res, 200, { ok: true, n: n, deel: i, k: k, compleet: false, ontbreekt: [], bezig: true }); }
      if (ontbreekt.length) { res._app.reden = reden; return appStuur(res, 200, { ok: true, n: n, deel: i, k: k, compleet: false, ontbreekt: ontbreekt }); }
      appUploadSamenvoegen(dir, n, st2, bid, function (fout, grootte) {
        if (fout) {
          res._app.reden = reden + ' samenvoegen: ' + fout.reden;
          return appWeiger(res, fout.status, fout.tekst, fout.reden);
        }
        res._app.reden = reden + ' compleet ' + grootte + ' B';
        appStuur(res, 200, { ok: true, n: n, deel: i, k: k, compleet: true, naam: naam, grootte: grootte });
      });
    });
  });
}
// Alle k stukken achter elkaar in <n>.samen.<rand> (asynchroon: 200 MB kopiëren mag de pod niet stilzetten), dan synchroon de
// laatste controles (noodstop, beurt al verstuurd, grootte, berichtgrens met de echte maten) en pas dan <n> + <n>.json.
function appUploadSamenvoegen(dir, n, st, bid, klaar) {
  const doel = path.join(dir, n + '.samen.' + crypto.randomBytes(4).toString('hex'));
  const grootte = (st.k - 1) * APP_UPLOAD_DEEL + st.laatste;
  const ws = fs.createWriteStream(doel, { flags: 'wx', mode: 0o600 });
  let i = 1, gedaan = false;
  const fout = function (status, tekst, reden, e) {
    if (gedaan) return; gedaan = true;
    if (e) logError('app-upload-samen', e);
    ws.destroy();
    fs.rm(doel, { force: true }, function () {
      // de claim loslaten, zodat een volgende poging opnieuw kan samenvoegen (de stukken blijven staan)
      try { const s2 = appLeesJson(path.join(dir, n + '.delen.json'), null); if (s2 && s2.bezig) { delete s2.bezig; fs.writeFileSync(path.join(dir, n + '.delen.json'), JSON.stringify(s2), { mode: 0o600 }); } } catch (e2) {}
      klaar({ status: status, tekst: tekst, reden: reden });
    });
  };
  ws.on('error', function (e) { fout(500, 'opslag op de pod mislukt', 'upload samen schrijven', e); });
  const volgende = function () {
    if (gedaan) return;
    if (i > st.k) return ws.end(af);
    const p = path.join(dir, n + '.d' + i);
    let verwacht = i < st.k ? APP_UPLOAD_DEEL : st.laatste;
    let lst;
    try { lst = fs.statSync(p); } catch (e) { return fout(409, 'een stuk van het bestand ontbreekt; probeer het opnieuw', 'upload samen stuk weg', e); }
    if (lst.size !== verwacht) return fout(500, 'opslag op de pod mislukt', 'upload samen stukgrootte');
    const rs = fs.createReadStream(p);
    rs.on('error', function (e) { fout(500, 'opslag op de pod mislukt', 'upload samen lezen', e); });
    rs.on('end', function () { i++; volgende(); });
    rs.pipe(ws, { end: false });
  };
  const af = function () {
    if (gedaan) return;
    try {
      if (fs.existsSync(APP_UIT)) return fout(503, 'de app staat uit (noodstop)', 'app-uit (tijdens upload)');
      if (appBeurtIds()[appSha(bid)]) return fout(409, 'dit bericht is al verstuurd', 'upload na beurt');
      if (fs.statSync(doel).size !== grootte) return fout(500, 'opslag op de pod mislukt', 'upload samen grootte');
      const anderen = appUploadLijst(dir).filter(function (x) { return x.n !== n; });
      if (anderen.reduce(function (t, x) { return t + x.grootte; }, 0) + grootte > APP_UPLOAD_BEURT_MAX) {
        gedaan = true; fs.rmSync(doel, { force: true }); appUploadDelenWeg(dir, n);
        return klaar({ status: 413, tekst: 'bestanden samen te groot (max ' + appUploadMb(APP_UPLOAD_BEURT_MAX) + ' per bericht)', reden: 'upload samen te groot (afronden)' });
      }
      const tmp = path.join(dir, n + '.samen.' + crypto.randomBytes(4).toString('hex') + '.json');
      fs.writeFileSync(tmp, JSON.stringify({ naam: st.naam, t: new Date().toISOString(), delen: st.k }), { mode: 0o600 });
      fs.renameSync(doel, path.join(dir, String(n)));
      fs.renameSync(tmp, path.join(dir, n + '.json'));
      gedaan = true;
      appUploadDelenWeg(dir, n);
    } catch (e) { return fout(500, 'opslag op de pod mislukt', 'upload samen afronden', e); }
    klaar(null, grootte);
  };
  ws.once('open', volgende);
}

async function appBeurt(req, res, reg, a, s, d, opt) {   // opt (wv4129): { conceptHouden } voor een bericht dat niet uit het chatvak komt
  const kanaal = String(d.kanaal || '');
  if (!APP_KANALEN[kanaal]) return appWeiger(res, 400, 'onbekend kanaal', 'kanaal');
  const bid = String(d.beurt_id || '');
  if (!/^[a-z0-9-]{8,64}$/.test(bid)) return appWeiger(res, 400, 'beurt_id ontbreekt', 'beurt_id');
  // Bestanden (wv99): alleen de nummers van wat dit apparaat voor deze beurt_id al heeft geüpload; naam en grootte komen
  // van de pod, niet uit dit verzoek.
  let nrs = [];
  // wv200 (§ 4.9c): geen bijlagen in het kanaal van de Cijfer-Meester (de inbox gaat via 90_Cijfermeester/00_INPUT). Wat al
  // via /app/upload/... klaarstaat, blijft hooguit een uur staan en ruimt de opruimer op.
  if (kanaal === 'cijfer-meester' && Array.isArray(d.bestanden) && d.bestanden.length) return appWeiger(res, 400, 'geen bijlagen bij de Cijfer-Meester; stuur bestanden in het hoofdkanaal', 'bestanden cijfer-meester');
  // wv3087 weigerde hier elke bijlage bij OVIS NZa; sinds wv4223 (L35) gaat een bijlage als nieuw stuk het dossier in (nzaStukIn hieronder)
  if (kanaal === 'ovis-nza' && d.draad && Array.isArray(d.bestanden) && d.bestanden.length) return appWeiger(res, 400, 'een nieuw stuk stuur je als gewoon bericht, niet als doorvraag', 'bestanden ovis-nza draad');
  // wv3156: doorvragen in een vraagdraad (tab Vragen van het NZa-scherm); alleen in kanaal ovis-nza, de draad moet bestaan
  let draad = null;
  if (d.draad !== undefined && d.draad !== null && d.draad !== '') {
    if (kanaal !== 'ovis-nza') return appWeiger(res, 400, 'doorvragen kan alleen bij OVIS NZa', 'draad kanaal');
    if (typeof d.draad !== 'string' || !S.NZA_VRAGEN_DRAAD_RE.test(d.draad)) return appWeiger(res, 400, 'onbekende vraag', 'draad vorm');
    if (!S.NZA_VRAGEN || !S.NZA_VRAGEN.bestaat(d.draad)) return appWeiger(res, 404, 'deze vraag staat er niet (meer); stel je vraag opnieuw', 'draad weg');
    const c = S.NZA_VRAGEN.context(d.draad);
    if (!c) return appWeiger(res, 409, 'op deze vraag kwam nog geen antwoord; stel je vraag opnieuw', 'draad zonder antwoord');
    if (c.vol) return appWeiger(res, 409, 'deze vraag heeft al veel vervolgvragen; begin een nieuwe vraag', 'draad vol');
    draad = d.draad;
  }
  if (d.bestanden !== undefined && d.bestanden !== null) {
    if (!Array.isArray(d.bestanden) || d.bestanden.length > APP_UPLOAD_MAX_N) return appWeiger(res, 400, 'ongeldige bestandenlijst', 'bestanden lijst');
    nrs = d.bestanden.map(function (x) { return Number(x && typeof x === 'object' ? x.n : x); });
    if (nrs.some(function (x, i) { return !Number.isInteger(x) || x < 1 || x > APP_UPLOAD_MAX_N || nrs.indexOf(x) !== i; })) return appWeiger(res, 400, 'ongeldige bestandenlijst', 'bestanden lijst');
  }
  const tekst = String(d.tekst == null ? '' : d.tekst).replace(/\r\n?/g, '\n').trim();
  if (!tekst && !nrs.length) return appWeiger(res, 400, 'leeg bericht', 'leeg');
  const over = S.appOverLabel(kanaal, d.over);   // wv4235 (L51): het label "Over: …" uit de app (alleen het gesprek met Socev)
  if (tekst.length > APP_TEKST_MAX) return appWeiger(res, 413, 'bericht te lang (max ' + APP_TEKST_MAX + ' tekens)', 'te lang');
  const bh = appSha(bid);
  if (appStaat.beurtStartend && appStaat.beurtStartend[bh]) {   // wv171: dezelfde beurt_id wacht nog op chat_log
    const jid = await appStaat.beurtStartend[bh];
    if (jid) { res._app.reden = 'herhaling ' + jid; return appStuur(res, 200, { ok: true, job_id: jid, al: true, in_rij: appWachtInRij(jid) }); }
  }
  const eerder = appBeurtIds()[bh];
  if (eerder) { res._app.reden = 'herhaling ' + eerder.job; return appStuur(res, 200, { ok: true, job_id: eerder.job, al: true, in_rij: appWachtInRij(eerder.job) }); }
  let upload = null;
  if (nrs.length) {
    const dir = appUploadMap(a, bid);
    let klaar;
    try { klaar = appUploadLijst(dir); } catch (e) { logError('app-upload', e); return appWeiger(res, 503, 'opslag op de pod onleesbaar', 'upload lijst'); }
    const ontbreekt = nrs.filter(function (x) { return !klaar.some(function (k) { return k.n === x; }); });
    if (ontbreekt.length) {
      res._app.reden = 'bestanden ontbreken ' + ontbreekt.join(',');
      return appStuur(res, 409, { ok: false, fout: 'niet alle bestanden zijn aangekomen; probeer het opnieuw', ontbreekt: ontbreekt });
    }
    const gekozen = klaar.filter(function (k) { return nrs.indexOf(k.n) >= 0; });
    if (gekozen.reduce(function (t, k) { return t + k.grootte; }, 0) > APP_UPLOAD_BEURT_MAX) return appWeiger(res, 413, 'bestanden samen te groot', 'bestanden samen te groot');
    const gehad = new Set();
    upload = { dir: dir, lijst: gekozen.map(function (k) { return { n: k.n, doel: appUniekeNaam(k.naam, gehad), grootte: k.grootte }; }) };
  }
  // wv628 (§ 4.2 1c): "Antwoord hierop" = het id van een bericht in hetzelfde gesprek; de pod zoekt het zelf op (de app stuurt
  // geen tekst mee). Machinekamer en (wv2964) hoofdkanaal, niet de Cijfer-Meester; onbekend of ouder dan 3 dagen = 400.
  let antwOp = null;
  if (d.antwoord_op !== undefined && d.antwoord_op !== null && d.antwoord_op !== '') {
    if (!S.APP_ANTWOORD_OP_KANALEN[kanaal]) return appWeiger(res, 400, '"Antwoord hierop" kan hier niet', 'antwoord_op kanaal');
    if (!S.APP_JOB_RE.test(String(d.antwoord_op))) return appWeiger(res, 400, 'dit bericht ken ik niet (meer); stuur je antwoord zonder citaat', 'antwoord_op vorm');
    antwOp = await S.appAntwoordOpZoek(kanaal, String(d.antwoord_op));
    if (antwOp.fout) return appWeiger(res, antwOp.status, antwOp.fout, antwOp.reden);
  }
  const rijAan = appRijAan(kanaal);   // wv628: machinekamer, wv2965: hoofd, wv3931: Cijfer-Meester en NZa (OVIS Code via CODE_IDS)
  if (!(await appMagBeurt(res, kanaal, rijAan ? 'getypt' : false))) return;
  // wv2965: chat_log pas bij de start (hoofd). wv3931: altijd; het oude pad (chat_log bij binnenkomst + wachtlus) is weg.
  const chatlogBijStart = kanaal === 'hoofd';
  // Codex-review wv2965 MOET 1: ontvangsttijd en "bezig" vastleggen vóór het wachten (de job ontstaat pas daarna; een voorstel dat in die
  // wachttijd verschijnt, mag niet vóór dit bericht komen te staan)
  const ontvangen = Date.now();
  const bezigBijOntvangst = chatlogBijStart &&
    Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === APP_KANALEN[kanaal] && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
  // L4 (review hoofdkanaal 20-11): na de awaits hierboven ook beurtStartend opnieuw (zelfde beurt_id van een tweede verzoek)
  if (appStaat.beurtStartend && appStaat.beurtStartend[bh]) {
    const jid = await appStaat.beurtStartend[bh];
    if (jid) { res._app.reden = 'herhaling ' + jid; return appStuur(res, 200, { ok: true, job_id: jid, al: true, in_rij: appWachtInRij(jid) }); }
  }
  const ids = appBeurtIds();
  if (ids[bh]) { res._app.reden = 'herhaling ' + ids[bh].job; return appStuur(res, 200, { ok: true, job_id: ids[bh].job, al: true, in_rij: appWachtInRij(ids[bh].job) }); }   // tweede kwam tijdens de rolcheck
  const namen = upload ? upload.lijst.map(function (x) { return x.doel; }) : [];
  // wv171: Davids rij in chat_log vóór de beurt; kanaal en beurt_id zijn zolang gereserveerd (appLopend, herhaling hierboven)
  let klaarJob = null;
  appStaat.beurtStartend = appStaat.beurtStartend || {};
  appStaat.beurtStartend[bh] = new Promise(function (r) { klaarJob = r; });
  let st, inRij = false;
  try {
    // wv2964: met "Antwoord hierop" in het hoofdkanaal eerst het geciteerde bericht als Socev-rij (1 ms eerder, zoals een knopdruk in de
    // app), zodat de Poortwachter Davids getypte rij aan dát bericht koppelt en niet aan het laatste. Davids rij blijft alleen zijn eigen
    // tekst met bevestiging 'getypt' (een getypt antwoord, ook met citaat, is nooit een knopdruk).
    const chatRijen = function (tsD) {
      return (antwOp && kanaal === 'hoofd' ? [{ rol: 'socev', ts: tsD - 1, tekst: String(antwOp.x.antwoord || '') }] : [])
        .concat([{ rol: 'david', ts: tsD, bevestiging: 'getypt', tekst: tekst ? appOntmasker(tekst) : '[' + upload.lijst.length + ' bestand(en)]' }]);
    };
    // wv2965: in het hoofdkanaal schrijft bijStart de rijen (en zet de systeemregel als het niet lukt); de andere kanalen hebben geen chat_log
    const gelogd = true;
    // wv628: [ANTWOORD OP] vóór Davids tekst; is het geciteerde bericht een open gevoelige vraag, dan een regel dat getypt niet telt
    const kop = (over ? S.appOverRegel(over) + '\n' : '') + (antwOp ? S.appAntwoordOpRegel(antwOp.x) + '\n' : '');   // wv4235: label vóór het citaat
    const staartOp = antwOp && antwOp.gevoeligOpen ? '\n' + S.APP_ANTWOORD_OP_GEVOELIG : '';
    // review #14: met bijlagen blijft de beurt beginnen met de bundelregel (CLAUDE.md); het citaat komt er dan achter
    // wv4223 (L35): bijlage in het NZa-gesprek = nieuw stuk voor het dossier; eerst kopie + werkvoorraadrij, lukt dat niet dan geen beurt
    let nzaStuk = null;
    if (kanaal === 'ovis-nza' && upload) nzaStuk = await S.nzaStukIn(upload, bh);
    // wv4212 (L26): een PMA-ZIP in het gesprek met Socev → de pod controleert hem en geeft Socev het blok met de link naar PMA › Inlezen
    let pmaChat = '';
    if (kanaal === 'hoofd' && upload) { try { pmaChat = S.pmaChatIn(upload); } catch (e) { pmaChat = ''; } }
    let promptTekst = nzaStuk && nzaStuk.meta ? S.NZA_STUK.agentKop(nzaStuk.meta, appOntmasker(tekst)) + staartOp : (upload ? appBestandenPrompt(appOntmasker(tekst), namen, upload.lijst.filter(function (x) { return x.grootte > APP_UPLOAD_BESTAND_MAX; }).map(function (x) { return x.doel + ' (' + appUploadMb(x.grootte) + ')'; })) + (kop ? '\n' + kop.replace(/\n$/, '') : '') : kop + appOntmasker(tekst)) + staartOp + (gelogd ? '' : S.APP_CHATLOG_NIET);
    if (pmaChat) promptTekst += pmaChat;   // wv4212
    let draadFout = null;
    if (draad) { const dp = S.nzaDoorvraagPrompt(draad, promptTekst); if (dp.fout) draadFout = dp.fout; else promptTekst = dp.tekst; }   // wv3156
    // wv628 (review #7): na de laatste await opnieuw tellen, anders komen twee gelijktijdige verzoeken er allebei door
    if (nzaStuk && nzaStuk.fout) st = { fout: 'nza-stuk' };   // wv4223
    else if (rijAan && appGetyptInRij(kanaal) >= APP_RIJ_GETYPT_MAX) st = { fout: 'rij vol' };
    else if (draadFout) st = { fout: 'draad', melding: draadFout };   // wv3156
    else {
      // in_rij zoals appKnop (wv405): elke niet-agent-beurt op dit gesprek, ook een lopende Telegram-beurt of de droomronde
      const chatId = APP_KANALEN[kanaal];
      inRij = Object.keys(jobs).some(function (id) { const j = jobs[id]; return !j.agent && !j.eigen_rij && j.chat_id === chatId && j.workspace === DEFAULT_WS && (j.status === 'pending' || j.status === 'running'); });
      let jidRef = null;
      // wv5214 (David 26-12-2026, "2 seconden klaar"): weet een vast register het zeker, dan is dat HET antwoord: geen rij, geen beurt, geen voorpost.
      const verder = /^\s*zoek verder\b/i.test(tekst);   // de knop onder een snel antwoord stuurt "Zoek verder: <vraag>"; ook getypt altijd de gewone weg
      const snel = !opt && !upload && !draad && typeof S.snelProbeer === 'function' ? await S.snelProbeer(kanaal, tekst, { citaat: !!antwOp, verder: verder }) : null;
      if (verder && typeof S.SNEL_VERDER === 'string') promptTekst += S.SNEL_VERDER;
      // wv4199 (3C161): voorpost — alleen hoofdkanaal, getypt; start nu, de grondige wacht in bijStart hooguit VOORPOST.WACHT_MS
      // wv4338 (stap 2): ook met bijlage, "Antwoord hierop" en label (wv4235): die gaan als context mee (citaat, label, bestandsnamen)
      const jobVooraf = crypto.randomBytes(8).toString('hex');   // wv5214: ook de middenweg (hoofd en machinekamer) kent zijn beurt vooraf
      const middenKan = !snel && !opt && !upload && !draad && !verder && !antwOp && typeof S.middenStart === 'function';
      const midden = middenKan ? S.middenStart(kanaal, tekst, jobVooraf, { over: over || '' }) : null;
      const vpJob = !snel && kanaal === 'hoofd' && typeof S.voorpostStart === 'function' ? jobVooraf : null;
      const vpP = vpJob && typeof S.voorpostStart === 'function' ? S.voorpostStart(vpJob, tekst, { zonderZoek: typeof S.middenAan === 'function' && S.middenAan(), bijlagen: !!upload, antwoordOp: !!antwOp,
        context: { citaat: antwOp ? String(antwOp.x.antwoord || '').slice(0, 1200) : '', over: over || '', bestanden: namen } }) : null;
      st = snel ? { job_id: S.snelBeurt(a, kanaal, { beurt_id: bid, tekst: tekst, over: over || undefined, ontvangen: ontvangen }, snel) } : appStartBeurt(a, kanaal, promptTekst, { beurt_id: bid, soort: 'bericht', tekst: tekst, upload: upload, rij: rijAan || undefined, job_id: vpJob || (midden ? jobVooraf : undefined),
        antwoord_op: antwOp ? antwOp.x.job_id : undefined, draad: draad || undefined, over: over || undefined,   // wv3156; wv4235
        antwoord_op_eigen: antwOp ? S.APP_ANTWOORD_SOORTEN[antwOp.x.soort] === true : undefined,   // wv4703: een antwoord van Socev, geen bericht van n8n/agent
        antwoord_op_socev: antwOp ? S.appAntwoordVanSocev(antwOp.x) : undefined,   // wv4950: Socevs eigen bericht (ochtendbericht, heartbeat …)
        // wv628 (§ 4.2 1a/1b): rijregel en tussendoor-regel pas bij de start (wat er dan afrondde of binnenkwam)
        bijStartVoor: midden ? function () { return midden.wacht(); } : undefined,   // wv5214: eerst hooguit 7 s de middenweg; die rondt de beurt dan zelf af
        bijStart: kanaal === 'machinekamer' ? function () { return S.appRijStaart(jidRef, kanaal, !!antwOp); }
          : codeIdVanKanaal(kanaal) ? function () { return S.appRijStaart(jidRef, kanaal, !!antwOp, true); }   // wv3227
          : chatlogBijStart ? function () { return Promise.all([S.appHoofdStart(jidRef, inRij || bezigBijOntvangst, chatRijen, ontvangen), (vpP && typeof S.voorpostBijStart === 'function' ? S.voorpostBijStart(jidRef, vpP, ontvangen) : '')]).then(function (x) { return (x[0] || '') + (x[1] || ''); }); }   // wv2965 (met Zoek snel, wv1252); wv4199 voorpost
          : undefined });
      jidRef = st.job_id || null;
    }
  } finally { delete appStaat.beurtStartend[bh]; klaarJob(st && st.job_id || null); }
  if (!st.job_id) return appStartFout(res, st);
  ids[bh] = { job: st.job_id, t: Date.now() };
  try { appSchrijfJson(APP_BEURTEN, ids); } catch (e) { logError('app-beurten', e); }
  if (jobs[st.job_id] && jobs[st.job_id].app && jobs[st.job_id].app.snel) inRij = false;   // wv5214: het antwoord is er al, ook als Socev nog met iets anders bezig is
  res._app.reden = 'beurt ' + kanaal + ' ' + st.job_id + (jobs[st.job_id] && jobs[st.job_id].app && jobs[st.job_id].app.snel ? ' snel' : '') + (namen.length ? ' + ' + namen.length + ' bestand(en)' : '') + (inRij ? ' (in de rij)' : '') + (antwOp ? ' (antwoord op ' + antwOp.x.job_id + ')' : '');
  if (!(opt && opt.conceptHouden)) S.appConceptWeg(a.id, kanaal);   // wv159: verstuurd = geen concept meer (wv4129: niet bij Waarom?, dat komt niet uit het chatvak)
  appStuur(res, 200, { ok: true, job_id: st.job_id, bestanden: namen, in_rij: inRij });
}
  return { APP_IO_MERK, appBeurt, appIoOpruim, appUniekeNaam, appUpload, appUploadLijst, appUploadMap, appUploadOpruim };
};
