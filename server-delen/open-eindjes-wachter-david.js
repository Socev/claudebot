'use strict';
// server-delen/open-eindjes-wachter-david.js — uit server.js geknipt (regels 25371–25451 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CR_WA_WF, SERVER_ECHT, VAULT, VV, appSbRpc, crPost, fs, logError, ovisBoxRij, path, rolPrimair, sbBeheerQuery, schrijfLog, smalKind, telRitNu } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): SMAL_TG_SCRIPT, nu
// ── Open Eindjes-wachter (wv4007, bouwplan vault 01_Ontwikkeling "Open Eindjes-wachter (bouwplan 23-11-2026)", David Ja 25-11) ──
// Voorselectie (POST /smal/eindjes, beurtpas correspondentie-wachter 03:40 of API_SECRET), oordeel terug (/smal/eindjes/oordeel) en om
// 06:50 één kaart "Nog beantwoorden" (eindjesTik). Logica en grenzen in open-eindjes.js; hier alleen de io. Staat in /opt/data/open-eindjes
// (700/600, geen inhoud), state in machinekamer.open_eindjes (wis na 30 d). Alles lezen: niets verstuurd, beantwoord of als gelezen gemarkeerd.
const EINDJES_DIR = process.env.EINDJES_DIR || '/opt/data/open-eindjes';
const EINDJES_LEES_WF = 'GIuod668nbn9YPXI';   // Chat Reader (modus staart, geen bijlagen)
async function eindjesSql(q) {
  const r = await sbBeheerQuery(q, { ua: 'socev-open-eindjes/1', ms: 30000 });
  if (!r) throw new Error('geen databanktoegang');
  const t = await r.text();
  if (!r.ok) throw new Error('databank ' + r.status + ': ' + String(t).replace(/\s+/g, ' ').slice(0, 160));
  const j = t ? JSON.parse(t) : [];
  if (!Array.isArray(j)) throw new Error('databank: ' + String((j && j.message) || 'geen rijen').slice(0, 160));
  return j;
}
function eindjesTg(o) {
  const args = ['eindjes', '--staart', o.staart ? '1' : '0'];
  if (!o.staart && Array.isArray(o.ankerVoor) && o.ankerVoor.length) args.push('--anker-voor', o.ankerVoor.filter(function (x) { return /^-?\d{1,20}$/.test(String(x)); }).join(','));
  if (o.staart) args.push('--van', String(Math.floor(o.van)), '--tot', String(Math.floor(o.tot)), '--niet', (o.niet || []).join(','));
  const tgEnv = {};
  ['PATH', 'HOME', 'TZ', 'LANG', 'TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'TELEGRAM_SESSIE', 'TELEGRAM_LOCK'].forEach(function (k) { if (process.env[k] != null) tgEnv[k] = process.env[k]; });
  return smalKind(process.execPath, [S.SMAL_TG_SCRIPT].concat(args), '', 150000, tgEnv).then(function (r) {
    if (r.code !== 0) throw new Error('telegram-reader exit ' + r.code + ': ' + String(r.stderr || '').trim().slice(-160));
    return JSON.parse(String(r.stdout || '').trim().split('\n').pop());
  });
}
// wv4603: Davids locatie lezen vanuit het gesprek (POST /smal/locatie), alleen vaste SELECTs via eindjesSql. De plaatsnaam komt uit een
// lokale lijst (woonplaatsen-nl.json, BAG-woonplaatsen met middelpunt); er gaat geen locatie de pod uit (Codex wv4603 MOET 1).
// Socev (uid socev) kan /app/sb-sql niet gebruiken (EACCES op /run/pg).
const locatieLezen = (function () {
  const p = path.join(__dirname, 'locatie-lezen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ sql: eindjesSql, rit: telRitNu, routeZin: function () { return typeof S.routeZin === 'function' ? S.routeZin() : ''; } }); } catch (e) { logError('locatie-lezen', e); return null; }
})();
// wv4535: Signal lezen vanuit het gesprek (POST /smal/signal), alleen SELECT via eindjesSql (eigen databank).
const signalLezen = (function () {
  const p = path.join(__dirname, 'signal-lezen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ sql: eindjesSql }); } catch (e) { logError('signal-lezen', e); return null; }
})();
// wv4857: Teams lezen vanuit het gesprek (POST /smal/teams), alleen SELECT via eindjesSql; Davids privé-Drive lezen (POST /smal/drive) via de
// bestaande rclone-koppeling, alleen lsjson/query/copyid naar een eigen tijdelijke map (zie drive-lezen.js).
const teamsLezen = (function () {
  const p = path.join(__dirname, 'teams-lezen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ sql: eindjesSql }); } catch (e) { logError('teams-lezen', e); return null; }
})();
const driveLezen = (function () {
  const p = path.join(__dirname, 'drive-lezen.js');
  if (!fs.existsSync(p)) return null;
  try { const m = require(p); return m.maak(m.podIo()); } catch (e) { logError('drive-lezen', e); return null; }
})();
const openEindjes = (function () {
  const p = path.join(__dirname, 'open-eindjes.js');
  if (!fs.existsSync(p)) return null;
  try {
    const ams = function () { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); };
    return require(p).maak({
      nu: function () { return Math.floor(Date.now() / 1000); }, datum: ams,
      wa: function (sessie) { return crPost(CR_WA_WF, null, 'crWaUrl', process.env.N8N_WEBHOOK_WHATSAPP, { sessie: sessie, modus: 'overzicht' }); },
      waStaart: function (sessie, chatId, max) { return crPost(EINDJES_LEES_WF, null, 'eindjesLeesUrl', process.env.N8N_WEBHOOK_WHATSAPP, { sessie: sessie, chatId: chatId, modus: 'staart', max_spraak: max, dagen: 8, limit: 80 }); },
      contacten: async function (nrs) {
        const l = (nrs || []).filter(function (n) { return /^\+\d{6,15}$/.test(n); });
        if (!l.length) return {};
        const rijen = await eindjesSql("select t, min(c.weergavenaam) as naam from secondbrain.contacten c, unnest(c.telefoons_e164) t where t in (" + l.map(function (n) { return "'" + n + "'"; }).join(',') + ") group by t");
        const uit = {}; rijen.forEach(function (r) { if (r && r.t && r.naam) uit[r.t] = String(r.naam); }); return uit;
      },
      tg: eindjesTg, sql: eindjesSql, rpc: function (naam, args) { return appSbRpc(naam, args); },
      leeslog: function (regel) {
        const ok = VV().wijzig(path.join(VAULT, '30_Conversaties', 'Telegram', '_leeslog.md'), function (t) { return String(t).replace(/\s*$/, '\n') + regel + '\n'; }, { grendel: 5 });
        if (!ok) throw new Error('leeslog niet bijgeschreven');
      },
      box: function (t) { return ovisBoxRij(t); },
      staat: function () { try { return JSON.parse(fs.readFileSync(path.join(EINDJES_DIR, 'staat.json'), 'utf8')); } catch (e) { return {}; } },
      staatZet: function (o) {
        fs.mkdirSync(EINDJES_DIR, { recursive: true, mode: 0o700 });
        const tmp = path.join(EINDJES_DIR, '.staat.' + process.pid + '.tmp');
        fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(tmp, path.join(EINDJES_DIR, 'staat.json'));
      },
      log: function (o) { schrijfLog(S.nu() + ' open-eindjes ' + JSON.stringify(o).replace(/\d{9,}/g, '#').slice(0, 600)); } });
  } catch (e) { logError('open-eindjes', e); return null; }
})();
function openEindjesInfo() { if (!openEindjes) return { aan: false }; try { return openEindjes.info(); } catch (e) { return { aan: true, fout: true }; } }
// 06:50-06:59 (een kaart van ná 07:05 wacht tot 12:30); na een podherstart in het venster tot 11:00 alsnog (dan om 12:30 in Voor jou)
let eindjesTikBezig = false;
async function eindjesTik() {
  if (!openEindjes || eindjesTikBezig || !rolPrimair()) return;
  const hm = new Date().toLocaleTimeString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
  if (hm < '06:50' || hm >= '11:00') return;
  eindjesTikBezig = true;
  try { await openEindjes.kaartStap(); } catch (e) { logError('open-eindjes-kaart', e); } finally { eindjesTikBezig = false; }
}
if (openEindjes && SERVER_ECHT) { setInterval(function () { eindjesTik(); }, 60000).unref(); }
  return { driveLezen, eindjesSql, locatieLezen, openEindjes, openEindjesInfo, signalLezen, teamsLezen };
};
