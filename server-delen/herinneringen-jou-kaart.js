'use strict';
// server-delen/herinneringen-jou-kaart.js — uit server.js geknipt (regels 12715–12775 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VV, appRolOk, appSbRpc, appStaat, appTeller, appYmd, dlDroog, dlRegister, fs, logError, path, reqLogExtra, reqPath, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): DAGPLAN_MOD, appVjDag, berichtBody, berichtGeheimOk, berichtStuur, dagplanErbij, nu, socevAgentSleutelOk
// ── Herinneringen als Voor jou-kaart (wv3905, nr 356 = 3C56; waarom en werking in herinnering-kaart.js) ──
// POST /herinnering/kaart (Socev met SOCEV_AGENT_SLEUTEL, of het pod-geheim): de heartbeat maakt van een herinnering die iets van David
// vraagt één kaart (Gedaan / Later / Niet meer nodig) en wijst er in zijn bericht naar. De tik gaat met de sluitroute van wv3707 terug in
// het register (na de ↩️-minuut, timer na de tik + elke 10 min); een regel die elders al afgehandeld werd, zet de open kaart dicht.
const HK_MOD = (function () { try { return require(path.join(__dirname, 'herinnering-kaart.js')); } catch (e) { logError('herinnering-kaart', e); return null; } })();
const hkKaart = HK_MOD && HK_MOD.maak({
  mag: function () { return rolPrimair(); },
  droog: dlDroog,
  lees: function () { return VV().lees(dlRegister(), 'utf8'); },
  wijzig: function (f) { return VV().wijzig(dlRegister(), f); },
  lijst: async function () { const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: false }); return (j && j.punten) || []; },
  zet: async function (p) { const r = await appSbRpc('mk_voor_jou_zet', { p: p }); appStaat.vjCache = null; return r; },   // wv4518: de bewaarde kaart (toon_vanaf)
  status: async function (b) { const r = await appSbRpc('mk_voor_jou_status', b); appStaat.vjCache = null; return r; },
  vandaag: function () { return appYmd(Date.now()); },
  log: function (s) { schrijfLog(S.nu() + ' ' + s); },
});
function hkVerwerkStil(waar) { if (!hkKaart || !rolPrimair()) return Promise.resolve(null); return hkKaart.verwerk().catch(function (e) { logError('herinnering-kaart ' + waar, e); return null; }); }
function hkNaKeuze(sleutel) { if (hkKaart && HK_MOD.SLEUTEL_RE.test(String(sleutel || ''))) setTimeout(function () { hkVerwerkStil('tik'); }, HK_MOD.RUST_MS + 10000).unref(); }
function herinneringKaartIsPad(req) { return reqPath(req) === '/herinnering/kaart'; }
// B4b (wv4714, systeemreview 8-12 voorstel 4c): "herinner me om …" = de Voor jou-kaart plus een seintje met de zaak op dat moment, via de
// klok van dagplan-app.js (bron herinnering-david, soort dag). Niet bij een kaart die al dicht is; het seintje vervalt als David de kaart
// vóór het moment Gedaan/Niet meer nodig tikt (nogNodig). Uit: bestand /opt/data/herinnering-om-uit (dan alleen de kaart, seintje null).
const HERINNERING_OM_UIT = process.env.HERINNERING_OM_UIT || '/opt/data/herinnering-om-uit';
function herinneringOm(u, datum, om, titel) {
  try {
    if (fs.existsSync(HERINNERING_OM_UIT)) return { ok: false, fout: 'seintje op tijd staat uit' };
    if (!S.dagplanErbij || !S.DAGPLAN_MOD) return { ok: false, fout: 'dagplan-klok ontbreekt in deze pod' };
    if (u.al === 'dicht') return { ok: false, fout: 'kaart is al dicht' };
    const [h, m] = om.split(':').map(Number);
    const wanneer = S.DAGPLAN_MOD.msVan(datum, h, m);
    const r = S.dagplanErbij.erbijOp({ wanneer: wanneer, kaart: u.kaart, tekst: String(u.titel || titel || '').trim() || String(titel || '') });
    if (!r.ok) return { ok: false, fout: r.fout };
    const a = S.DAGPLAN_MOD.ams(wanneer);
    return { ok: true, op: S.appVjDag(a.ymd) + ' ' + om.padStart(5, '0'), nieuw: r.nieuw === true, verschoven: r.verschoven === true };
  } catch (e) { logError('herinnering-om', e); return { ok: false, fout: 'seintje niet gezet: ' + String(e && e.message || e).slice(0, 120) }; }
}
function herinneringKaartRoute(req, res) {
  if (req.method !== 'POST') { req.resume(); return S.berichtStuur(res, 405, { ok: false, fout: 'alleen POST' }); }
  S.berichtBody(req, 16 * 1024, function (fout, d) {
    if (fout === 'afgebroken') return;
    if (fout || !d) return S.berichtStuur(res, 400, { ok: false, fout: 'ongeldige json' });
    if (!(S.socevAgentSleutelOk(d.secret) || S.berichtGeheimOk(d))) return S.berichtStuur(res, 401, { ok: false, fout: 'niet toegestaan' });
    if (!hkKaart) return S.berichtStuur(res, 503, { ok: false, fout: 'herinnering-kaart.js ontbreekt' });
    if (!appTeller('herinnering-kaart', 60, 3600000)) return S.berichtStuur(res, 429, { ok: false, fout: 'te vaak dit uur (max 60)' });
    const v = { sleutel: typeof d.sleutel === 'string' ? d.sleutel : '', datum: typeof d.datum === 'string' ? d.datum : '', titel: typeof d.titel === 'string' ? d.titel : '',
      wat: typeof d.wat === 'string' ? d.wat : '', entiteit: typeof d.entiteit === 'string' ? d.entiteit : '', vrij: d.vrij === true, afspraak: d.afspraak === true,   // wv4471: afspraak
      toon_vanaf: typeof d.toon_vanaf === 'string' ? d.toon_vanaf.trim().slice(0, 10) : '' };   // wv4518: vanaf welke dag in Voor jou (JJJJ-MM-DD)
    const om = typeof d.om === 'string' ? d.om.trim() : '';   // B4b (wv4714): HH:MM = seintje op dat moment (samen met datum)
    if (om && (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(om) || !/^\d{4}-\d{2}-\d{2}$/.test(v.datum))) return S.berichtStuur(res, 400, { ok: false, fout: 'om moet HH:MM zijn, samen met datum (JJJJ-MM-DD)' });
    appRolOk().then(async function (primair) {
      if (!primair) return S.berichtStuur(res, 409, { ok: false, fout: 'passief' });
      await hkVerwerkStil('route');
      const u = await hkKaart.kaartVoor(v);
      if (om && u.ok) u.seintje = herinneringOm(u, v.datum, om, v.titel);
      reqLogExtra(res, { reden: 'herinnering ' + (u.ok ? (u.nieuw ? 'nieuw' : u.al) : 'fout') });   // geen titels in het log
      S.berichtStuur(res, u.ok ? 200 : 400, u);
    }).catch(function (e) { logError('herinnering-kaart', e); S.berichtStuur(res, 500, { ok: false, fout: 'kaart niet gezet: ' + String(e && e.message || e).slice(0, 160) }); });
  });
}
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) {   // wv3955: poort- en UI-toets laden dit blok zonder SERVER_ECHT
  setInterval(function () { if (rolPrimair()) hkVerwerkStil('ronde'); }, 10 * 60000).unref(); }
  return { herinneringKaartIsPad, herinneringKaartRoute, hkNaKeuze };
};
