'use strict';
// server-delen/tel-voor-jou.js — uit server.js geknipt (regels 20875–20921 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { TEL_VOORJOU_MAX, TEL_VOORJOU_PER_UUR, appKort, appRolOk, appTeller, appVjAfgeleid, appVjGewoon, appVjKnopStand, appVjKnopVorm, appVjOpmaakWeg, appVjPunten, appVjRegisterVraag, appVjZichtbaar, appYmd, logError, telDoenKaart, telSessieOk, telSoort, telStuur, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appNuRitActies, appVjBriefing, telActieKaart, telVoorstelKnoppen, telVoorstelVan
// ── einde wv4739 ──
async function telVoorJou(req, res, t) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'voorjou: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (voorjou)');
  if (!appTeller('tel-voorjou', TEL_VOORJOU_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens voorjou');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (voorjou)');
  let punten, afMap = {};
  try { punten = await appVjPunten(); } catch (e) { logError('tel-voorjou', e); return telWeiger(res, 503, 'de lijst is nu niet te lezen', 'voorjou lezen'); }
  try { afMap = (await appVjAfgeleid(punten, Date.now())).map || {}; } catch (e) { logError('tel-voorjou', e); }
  const vandaag = appYmd(Date.now()), lijst = [];
  const metDoen = /^(?:\?|.*&)met=doen(?:&|$)/.test(String(req.url || '').replace(/^[^?]*/, ''));   // wv4739: Onderweg 6.8 (rit-ronde) wil ook de doe-kaarten
  const open = punten.filter(function (p) { return p && (p.soort === 'besluit' || (metDoen && p.soort === 'doen')) && appVjZichtbaar(p, vandaag); });
  for (const p of open) {
    if (lijst.length >= TEL_VOORJOU_MAX) break;
    let k;
    try { k = p.soort === 'doen' ? telDoenKaart(p) : await telVjKaart(p, afMap); } catch (e) { logError('tel-voorjou', e); continue; }
    if (!k) continue;
    const vs = S.telVoorstelVan(p.id);   // wv3771: wat er in de auto al klaargezet is (alleen als het nog op deze tekst slaat)
    lijst.push(Object.assign(k, { auto: vs && vs.tekst_id === k.tekst_id ? vs.keuze : null }));
  }
  // wv4793 (Voor jou op tijd en plek § 4): in de rit-ronde (met=doen) ook de route- en belpunten uit het actielijstje, als doe-kaart met een
  // vast getal-id (≥ 900000000); GEDAAN gaat via lijst=woord naar de knop van het lijstje. Na de kaarten, zonder eigen maximum.
  let nActies = 0;
  if (metDoen && typeof S.appNuRitActies === 'function') {
    try {
      const acties = await S.appNuRitActies();
      (acties || []).forEach(function (x) { const k = S.telActieKaart(x); if (k) { lijst.push(k); nActies++; } });
    } catch (e) { logError('tel-voorjou', e); }
  }
  // wv4017: de open ✅-voorstellen (agenda, sms) uit het hoofdkanaal; JA = eerst de herhaalvraag (lijst=herhaal), dan de tweede tik
  let voorstellen = [];
  try { voorstellen = typeof S.telVoorstelKnoppen === 'function' ? await S.telVoorstelKnoppen() : []; } catch (e) { logError('tel-herhaal', e); }
  res._tel.reden = 'voorjou ' + lijst.length + (nActies ? ' (waarvan ' + nActies + ' actie)' : '') + (voorstellen.length ? ' + ' + voorstellen.length + ' voorstel' : '');
  telStuur(res, 200, { ok: true, voorjou: lijst, voorstellen: voorstellen });
}

// wv3700/wv3771: één open Ja/Nee-kaart zoals Onderweg hem krijgt (null = geen knop mogelijk); tekst_id = dezelfde als onder de knop in de app
async function telVjKaart(p, afMap) {
  const st = appVjKnopStand(p, await appVjRegisterVraag(p), afMap);
  const k = appVjKnopVorm(st);
  if (!k.kan) return null;
  // wv4016: waarom (de uitleg; de kaartstem zegt hem nu ook), gevoelig + reden (Onderweg: tik = knopdruk alleen als niet gevoelig), kanaal
  const bv = S.appVjBriefing(p);
  return { id: p.id, titel: appKort(appVjGewoon(appVjOpmaakWeg(p.titel)), 160), vraag: k.vraag ? appKort(k.vraag, 600) : null, voorstel: k.voorstel ? appKort(k.voorstel, 400) : null,
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(p.deadline || '')) ? p.deadline : null, tekst_id: k.tekst_id,
    waarom: p.waarom ? appKort(appVjGewoon(appVjOpmaakWeg(p.waarom)), 900) : null, gevoelig: !!k.gevoelig, reden: k.gevoelig ? (st.gevoeligReden || 'onbekend') : null, kanaal: k.kanaal,
    briefing: bv ? { dag: bv.dag, punt: bv.punt } : undefined };
}
async function telVjKaartVers(id) {
  const punten = await appVjPunten();
  const p = punten.find(function (x) { return x && x.id === id; });
  if (!p || p.soort !== 'besluit' || !appVjZichtbaar(p, appYmd(Date.now()))) return null;
  let afMap = {};
  try { afMap = (await appVjAfgeleid(punten, Date.now())).map || {}; } catch (e) { logError('tel-voorstel', e); }
  return telVjKaart(p, afMap);
}
  return { telVjKaart, telVjKaartVers, telVoorJou };
};
