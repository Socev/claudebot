'use strict';
// server-delen/dagplan-vandaag-doen-zet.js — uit server.js geknipt (regels 25260–25338 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VV, appProjVault, appRolOk, appSbRpc, appStuur, appTeller, appWeiger, appYmd, berichtIntern, logError, ovisBoxRij, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Dagplan in Vandaag te doen + Zet erbij (wv3906, nr 456 = 3C156, David Ja 22-11 18:15; ontwerp mk-scripts/wv3906/ontwerp.md) ──
// GET /app/vandaag krijgt `dagplan` (vers uit heartbeat.md § Dagplan vandaag, buiten de 3-min-cache, plus Davids eigen herinneringen).
// POST /app/dagplan/veeg {sleutel} = "- [x] … — weggeveegd door David" (alleen een regel die nog "- [ ]" is, niet in een tikvenster);
// POST /app/dagplan/weg {id} = eigen herinnering weg; POST /app/dagplan/erbij {tekst} = herinnering op een tijdstip (tijd zonder
// taalmodel, dagplan-app.js tijdUit). Eigen klok elke minuut (echte pod, rol primair): rijp = bericht in het hoofdgesprek via
// berichtIntern (bron herinnering-david, soort dag = met seintje; sleutel per herinnering = geen dubbele bij een herstart).
const DAGPLAN_MOD = (function () { try { return require(path.join(__dirname, 'dagplan-app.js')); } catch (e) { logError('dagplan-app', e); return null; } })();
const DAGPLAN_ERBIJ_DIR = serverPad('dagplan-erbij', process.env.DAGPLAN_ERBIJ_DIR, '/opt/data/scripts-staat/dagplan-erbij', serverProefDeel('dagplan-erbij'));
const dagplanErbij = DAGPLAN_MOD && DAGPLAN_MOD.maak({
  staatPad: path.join(DAGPLAN_ERBIJ_DIR, 'erbij.json'),
  melden: async function (tekst, sl) {
    const r = await berichtIntern({ kanaal: 'hoofd', bron: 'herinnering-david', klasse: 'normaal', soort: 'dag', tekst: tekst, sleutel: sl });
    if (!r || r.status !== 200) throw new Error('bericht niet bezorgd (' + (r && r.status) + ')');
  },
  boxRij: function (t) { return ovisBoxRij(t); },
  // wv4714: een getimed seintje bij een Voor jou-kaart alleen als die kaart nog open of later staat (lijst = open/later + 7 dagen dicht)
  nogNodig: async function (x) {
    const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: false });
    const p = ((j && j.punten) || []).find(function (q) { return q && q.sleutel === x.kaart; });
    return !!p && (p.status === 'open' || p.status === 'later');
  },
  log: function (o) { schrijfLog(S.nu() + ' dagplan ' + velden(o)); },
});
function dagplanPad() { return path.join(appProjVault(), 'heartbeat.md'); }
function dagplanStand() {
  if (!DAGPLAN_MOD) return null;
  const vandaag = appYmd(Date.now());
  let plan = { datum: null, regels: [] }, fout = null;
  try { plan = DAGPLAN_MOD.lees(VV().lees(dagplanPad(), 'utf8'), vandaag); } catch (e) { logError('dagplan-lees', e); fout = 'het dagplan is nu niet te lezen'; }
  let zelf = [];
  try { zelf = dagplanErbij ? dagplanErbij.zichtbaar(Date.now()) : []; } catch (e) { logError('dagplan-erbij', e); fout = fout || 'je eigen herinneringen zijn nu niet te lezen'; }
  return { datum: plan.datum, vandaag: vandaag, regels: plan.regels, zelf: zelf, fout: fout };
}
async function appDagplanRoute(req, res, a, route, d) {
  if (!DAGPLAN_MOD || !dagplanErbij) return appWeiger(res, 404, 'het dagplan staat niet in deze versie van de pod', 'dagplan geen module');
  if (!appTeller('dagplan', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60); probeer het straks opnieuw', 'grens dagplan');
  if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later opnieuw', 'rol passief');
  const terug = function (extra) { return appStuur(res, 200, Object.assign({ ok: true, dagplan: dagplanStand() }, extra || {})); };
  if (route === 'POST /app/dagplan/veeg') {
    const sl = String(d.sleutel || '');
    if (!/^[0-9a-f]{12}$/.test(sl)) return appWeiger(res, 400, 'ongeldige regel', 'dagplan veeg sleutel');
    const a2 = DAGPLAN_MOD.ams(Date.now()), hm = String(a2.h).padStart(2, '0') + ':' + String(a2.m).padStart(2, '0');
    let uit = null;
    try {
      VV().wijzig(dagplanPad(), function (oud) {
        const r = DAGPLAN_MOD.veeg(oud, sl, { vandaag: appYmd(Date.now()), hhmm: hm, nuMin: a2.h * 60 + a2.m });
        uit = r; return r.tekst || null;
      }, { grendel: 5 });
    } catch (e) { logError('dagplan-veeg', e); return appWeiger(res, 503, 'wegvegen lukte nu niet; probeer het zo opnieuw', 'dagplan veeg fout'); }
    if (!uit || !uit.tekst) return appWeiger(res, (uit && uit.status) || 409, (uit && uit.fout) || 'het dagplan veranderde net; ververs', 'dagplan veeg ' + ((uit && uit.status) || 'race'));
    res._app.reden = 'dagplan veeg';
    schrijfLog(S.nu() + ' dagplan veeg ' + sl);   // geen tekst in het log
    return terug();
  }
  if (route === 'POST /app/dagplan/weg') {
    const id = String(d.id || '');
    if (!/^[0-9a-f]{12}$/.test(id)) return appWeiger(res, 400, 'ongeldige herinnering', 'dagplan weg id');
    let r;
    try { r = dagplanErbij.weg(id); } catch (e) { logError('dagplan-weg', e); return appWeiger(res, 503, 'weghalen lukte nu niet', 'dagplan weg fout'); }
    if (!r.ok) return appWeiger(res, r.status, r.fout, 'dagplan weg ' + r.status);
    res._app.reden = 'dagplan weg';
    return terug();
  }
  if (route === 'POST /app/dagplan/erbij') {
    let r;
    try { r = dagplanErbij.erbij(String(d.tekst == null ? '' : d.tekst)); } catch (e) { logError('dagplan-erbij', e); return appWeiger(res, 503, 'erbij zetten lukte nu niet', 'dagplan erbij fout'); }
    if (!r.ok) return appWeiger(res, r.status, r.fout, 'dagplan erbij ' + r.status);
    res._app.reden = 'dagplan erbij';
    return terug({ gezet: { tijd: r.tijd, dag: r.dag, tekst: r.tekst } });
  }
  return appWeiger(res, 404, 'onbekend', 'dagplan route');
}
let dagplanTikBezig = false;
async function dagplanTik() {
  if (!dagplanErbij || !SERVER_ECHT || !rolPrimair() || dagplanTikBezig) return;
  dagplanTikBezig = true;
  try { await dagplanErbij.tik(); } catch (e) { logError('dagplan-tik', e); } finally { dagplanTikBezig = false; }
}
if (dagplanErbij && SERVER_ECHT) { setInterval(function () { dagplanTik(); }, 60000).unref(); }
  return { DAGPLAN_MOD, appDagplanRoute, dagplanErbij, dagplanStand };
};
