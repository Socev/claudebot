'use strict';
// server-delen/nieuwsbrief-bloemlezing.js — uit server.js geknipt (regels 24424–24475 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appAgendaApi, appRolOk, appSbRpc, appStuur, appTeller, appWeiger, berichtIntern, fs, harvester, harvesterClaude, logError, ovisBoxRij, path, serverPad, serverProefDeel } = S;
// ── wv2190: nieuwsbrief-bloemlezing (bouwplan vault 01_Ontwikkeling/Nieuwsbrief-bloemlezing - wekelijks (bouwplan 1-11-2026).md) ──
// Logica in nieuwsbrief.js; hier de koppeling: lees-luik (appAgendaApi, alleen mail_zoeken/mail_lezen), modelaanroep zonder tools
// (harvesterClaude: Sonnet, account 2), vault alleen lezen via vault-veilig (twee vaste pagina's), bericht via berichtIntern (bron
// nieuwsbrief) en de hartslag. Ontbreekt nieuwsbrief.js in de release, dan 404 op de route en nieuwsbrief.aan=false in /health.
const NIEUWSBRIEF_DIR = serverPad('nieuwsbrief', process.env.NIEUWSBRIEF_DIR, '/opt/data/nieuwsbrief', serverProefDeel('nieuwsbrief'));
const nieuwsbrief = (function () {
  const p = path.join(__dirname, 'nieuwsbrief.js');
  if (!fs.existsSync(p)) return null;
  try {
    const n = require(p).maak({ dir: NIEUWSBRIEF_DIR, fout: logError,
      luik: function (b) { return appAgendaApi(b, { timeoutMs: 60000 }); },   // wv2641: 15 s was te krap (TimeoutError 7-11 09:15)
      claude: harvesterClaude,
      leesVault: function (rel) { return VV().lees(path.join(VAULT, rel)); },
      bericht: async function (b) {
        const r = await berichtIntern({ kanaal: b.kanaal, bron: 'nieuwsbrief', klasse: 'normaal', tekst: b.tekst, sleutel: b.sleutel });
        return { ok: !!(r && r.status === 200 && r.j && r.j.ok), status: r && r.status, id: r && r.j && r.j.id };
      },
      hartslag: async function (gelezen, punten) {
        await appSbRpc('mk_hartslag_stempel', { p_component: 'nieuwsbrief-bloemlezing', p_gemeten_rijen: gelezen, p_bevindingen: punten });
        return true;
      },
      box: function (t) { return ovisBoxRij(t); } });   // wv5390: alleen als de uitgestelde ronde mislukt
    n.mkdir();   // /opt/data/nieuwsbrief op 0700, staat 0600
    return n;
  } catch (e) { logError('nieuwsbrief', e); return null; }
})();
function nieuwsbriefInfo() {
  if (!nieuwsbrief) return { aan: false };
  try { return nieuwsbrief.health(); } catch (e) { return { aan: true, fout: true }; }
}
function harvesterInfo() {
  if (!harvester) return { aan: false };
  try { return harvester.health(); } catch (e) { return { aan: true, fout: true }; }
}
async function appHarvester(req, res, a, d, route) {
  if (!harvester) return appWeiger(res, 404, 'Harvester zit niet in deze versie van de pod', 'harvester ontbreekt');
  if (route === 'GET /app/harvester' || route === 'GET /app/harvester/teller') res._app.stil = true;   // wv3933: teller = alleen lezen
  else {
    if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
    if (!appTeller('harvester', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens harvester');
    if (route === 'POST /app/harvester/bron-nieuw' && !appTeller('harvester-bron', 10, 3600000)) return appWeiger(res, 429, 'te vaak een bron toegevoegd dit uur (max 10)', 'grens harvester-bron');
  }
  let r;
  try { r = await harvester.app(route, d || {}); }
  catch (e) {
    logError('app-harvester', e);
    if (e && e.code === 'KAPOT') return appWeiger(res, 503, 'de opslag van de Harvester is nu niet te lezen; er is niets overschreven', 'harvester opslag kapot');   // B137
    return appWeiger(res, 500, 'fout op de pod', 'harvester uitzondering');
  }
  if (r.status !== 200) res._app.reden = 'harvester: ' + String(r.j && r.j.fout || '').slice(0, 60);
  else if (route !== 'GET /app/harvester') res._app.reden = 'harvester ' + route.slice('POST /app/harvester/'.length) + ' ' + String(d && d.id || '').slice(0, 40);
  return appStuur(res, r.status, r.j);
}
  return { appHarvester, harvesterInfo, nieuwsbrief, nieuwsbriefInfo };
};
