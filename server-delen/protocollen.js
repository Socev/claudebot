'use strict';
// server-delen/protocollen.js — wv5416 (30-12-2026): OVIS Protocollen (startpagina.tolgaarde.nl), de getypte vraag naar het taalmodel. Nieuw deel (geen knipsel); patroon: LEESMIJ.md. Uitleg: protocollen-vraag.js.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, SMAL_CF_ACCOUNT, SMAL_CF_BASIS, fs, harvesterClaude, logError, path, rolPrimair, smalCf } = S;
const PROTOCOLLEN_DIR = '/opt/data/ovis-protocollen';
let PROT_VRAAG = null; try { PROT_VRAAG = require('./protocollen-vraag.js'); } catch (e) { logError('protocollen-vraag-laden', e); }
let protocollenCfg = { op: 0, d1: null };
function protocollenD1() {
  if (Date.now() - protocollenCfg.op > 60000) { let d1 = null; try { const c = JSON.parse(fs.readFileSync(path.join(PROTOCOLLEN_DIR, 'site.json'), 'utf8')); if (/^[0-9a-f-]{36}$/.test(String(c.d1))) d1 = c.d1; } catch (e) {} protocollenCfg = { op: Date.now(), d1 }; }
  return protocollenCfg.d1;
}
const protocollenVraag = PROT_VRAAG ? PROT_VRAAG.maak({
  nu: () => Date.now(), fout: logError, claude: harvesterClaude,
  mag: () => SERVER_ECHT === true && rolPrimair() && !!protocollenD1(),
  uit: () => { try { return fs.existsSync(path.join(PROTOCOLLEN_DIR, 'vraag-uit')); } catch (e) { return true; } },
  d1: async (batch) => {
    const r = await smalCf(SMAL_CF_BASIS + '/client/v4/accounts/' + SMAL_CF_ACCOUNT + '/d1/database/' + protocollenD1() + '/query', { batch });
    if (!(r.status === 200 && r.j && r.j.success === true && Array.isArray(r.j.result) && r.j.result.length === batch.length && r.j.result.every((x) => x && x.success !== false))) throw new Error('D1 gaf HTTP ' + r.status);   // nooit sql of waarden in de fout
    return r.j.result.map((x) => ({ results: Array.isArray(x.results) ? x.results : [] }));
  },
  box: (tekst) => { try { S.ovisBoxRij('\n## [direct] ' + new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — OVIS Protocollen: vragen op startpagina.tolgaarde.nl blijven liggen #ovis-protocollen (pod, automatisch)\n- status: open\n- van: pod server-delen/protocollen.js\n- gemeten: ' + String(tekst).replace(/[\r\n]+/g, ' ').slice(0, 200) + '\n- gevolg als er niets gebeurt: laten aanpassen werkt niet; zelf typen en definitief maken wel\n'); } catch (e) { logError('protocollen-box', e); } }
}) : null;
// Foto's die op de site worden toegevoegd staan alleen in R2. Elk uur haalt de pod wat hier ontbreekt naar media/ (naam = sha256 van de inhoud, nagerekend); die map gaat elke nacht mee in de back-up.
let protocollenMediaOp = 0;
async function protocollenMedia() {
  if (!PROT_VRAAG || !protocollenVraag || !protocollenVraag.info().aan || Date.now() - protocollenMediaOp < 3600000) return; protocollenMediaOp = Date.now();
  const map = path.join(PROTOCOLLEN_DIR, 'media'); fs.mkdirSync(map, { recursive: true, mode: 0o700 }); const er = new Set(fs.readdirSync(map));
  const r = await smalCf(SMAL_CF_BASIS + '/client/v4/accounts/' + SMAL_CF_ACCOUNT + '/d1/database/' + protocollenD1() + '/query', { sql: 'SELECT sha FROM media' });
  const L = r.status === 200 && r.j && r.j.success === true ? r.j.result[0].results.map((x) => x.sha).filter((x) => /^[0-9a-f]{64}$/.test(x) && !er.has(x)) : []; let mis = 0;
  for (const sha of L.slice(0, 40)) {
    const g = await fetch(SMAL_CF_BASIS + '/client/v4/accounts/' + SMAL_CF_ACCOUNT + '/r2/buckets/tolgaarde-protocollen/objects/' + sha, { headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN, 'cf-r2-jurisdiction': 'eu' }, signal: AbortSignal.timeout(60000) });
    const b = g.status === 200 ? Buffer.from(await g.arrayBuffer()) : null; if (!b || require('crypto').createHash('sha256').update(b).digest('hex') !== sha) { mis++; continue; }
    fs.writeFileSync(path.join(map, '.' + sha), b, { mode: 0o600 }); fs.renameSync(path.join(map, '.' + sha), path.join(map, sha));
  }
  if (r.status !== 200 || mis) throw new Error('foto\'s ophalen: HTTP ' + r.status + ', ' + mis + ' mislukt');
}
// overdag elke 5 s (iemand zit te wachten), 's avonds laat en 's nachts elke halve minuut; een vraag kost de D1-API één aanroep
let protocollenLaatst = 0;
async function protocollenTik() {
  if (!protocollenVraag) return; const u = Number(new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam', hour: '2-digit' }).slice(0, 2)), stap = u >= 7 && u < 23 ? 4500 : 29000;
  if (Date.now() - protocollenLaatst < stap) return; protocollenLaatst = Date.now(); await protocollenVraag.tik();
}
function protocollenInfo() { return protocollenVraag ? protocollenVraag.info() : { aan: false }; }
if (SERVER_ECHT) setInterval(function () { protocollenTik().catch((e) => logError('protocollen-vraag', e)); protocollenMedia().catch((e) => logError('protocollen-media', e)); }, 5000).unref();
  return { protocollenInfo };
};
