'use strict';
// server-delen/sms-tik.js — uit server.js geknipt (regels 21624–21701 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { PORT, SECRET, appAgendaKnop, appAgendaKnoppen, appAgendaKnoppenBewaar, appAgendaVorm, appStuur, appWebhookUrl, appWeiger, berichtStuur, crypto, logError, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv3664 (besluitenpagina nr 3, C06): een sms gaat pas weg na Davids tik (zie sms-tik.js voor het waarom) ─────────────────────────
// Socev: POST /smal/sms/voorstel {secret, naar, tekst, naam?} → de pod zet via zijn eigen /bericht (bron sms) een bericht met ✅/❌ in het
// hoofdgesprek; nummer en tekst staan bij die knop in agenda-knoppen.json (0600, 50 u), nooit in een log. ✅ (verse vingerafdruk) →
// appSmsKnop: eenmalige pas (60 s, geheugen) → POST verzendtak van AI - SMS Gateway {pas, naar, tekst} → n8n toetst de pas via
// POST /bericht/sms-pas (pod-geheim) → sms-gate. Eén ✅ = hooguit één verzending: de claim (sms.geclaimd) staat op schijf vóór de aanroep,
// ook een herstart of time-out geeft geen tweede. Het leesgeheim van Socev opent de verzendtak niet meer.
const SMS_WF = process.env.SMS_WF || '9aiWD9tXz448nS7E';   // AI - SMS Gateway, webhookknoop "SMS Verzenden"
const SMS_KNOP_MS = 12 * 3600 * 1000;
const SMS_N8N_MS = 45 * 1000;
const smsTik = (function () {   // typeof: de poorttoets laadt dit blok los in een vm zonder require/__dirname (dan stil null: sms = 503)
  if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
  try { return require(path.join(__dirname, 'sms-tik.js')); } catch (e) { logError('sms-tik', e); return null; }
})();
const smsPassen = smsTik ? smsTik.passen({ nu: Date.now, toeval: function () { return crypto.randomBytes(16).toString('hex'); } }) : null;
const smsWacht = new Map();   // nonce -> voorstel, alleen tijdens de eigen /bericht-aanroep van smsVoorstel
function smsWachtNeem(nonce) { const v = smsWacht.get(nonce); smsWacht.delete(nonce); return v || null; }
async function smsVoorstel(d) {
  if (!smsTik) return { status: 404, j: { ok: false, fout: 'sms zit niet in deze versie van de pod' } };
  const v = smsTik.valideer(d);
  if (typeof v === 'string') return { status: 400, j: { ok: false, fout: v } };
  const nonce = crypto.randomBytes(16).toString('hex'), verloopt = Date.now() + SMS_KNOP_MS;
  smsWacht.set(nonce, v);
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + '/bericht', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: SECRET, kanaal: 'hoofd', bron: 'sms', klasse: 'normaal', tekst: smsTik.berichtTekst(v), agenda: { nonce: nonce, soort: 'uitvoeren', verloopt: verloopt } }),
      signal: AbortSignal.timeout(20000) });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok !== true || typeof j.id !== 'string') return { status: 503, j: { ok: false, fout: 'voorstel niet in de app gezet (' + String((j && (j.fout || j.error)) || 'HTTP ' + r.status).slice(0, 80) + ')' } };
    schrijfLog(S.nu() + ' sms voorstel ' + velden({ bericht: j.id }));   // nooit nummer of tekst in het log
    return { status: 200, j: { ok: true, bericht: j.id, verloopt: new Date(verloopt).toISOString(), uitleg: 'Het voorstel staat in de app met ✅/❌. Er is niets verstuurd; dat gebeurt pas na Davids ✅.' } };
  } finally { smsWacht.delete(nonce); }
}
function smsPasRoute(res, d) {
  const pr = smsPassen ? smsPassen.toets(d) : { status: 200, j: { ok: false } };
  res._log = Object.assign(res._log || {}, { sms_pas: pr.j.ok ? 'ja' : 'nee' });
  return berichtStuur(res, pr.status, pr.j);
}
async function smsVerzendN8n(body) {
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(SMS_WF, 'SMS Verzenden', 'smsVerzendUrl', poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(SMS_N8N_MS) });
    if (r.status === 404 && poging === 0) { await r.text().catch(function () {}); continue; }   // webhookpad gewijzigd: één keer opnieuw opzoeken
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, j: j };
  }
  throw new Error('sms-verzenden niet gevonden');
}
// Na alle controles van appAgendaRoute (knop open, niet verlopen, verse vingerafdruk bij ✅, bezig gezet en bewaard, uurgrens, rol).
async function appSmsKnop(res, id, knop, keuze, terug) {
  const e = appAgendaKnoppen()[id], K = appAgendaKnop(id, knop);
  if (!e || !e.sms || !K || knop !== 'uitvoeren' || !smsTik) { terug(); return appWeiger(res, 404, 'deze knop ken ik niet (meer)', 'sms onbekend'); }
  const klaar = function (pagina, uitkomst) {
    K.stand = 'klaar'; K.sinds = null; K.pagina = pagina; K.uitkomst = uitkomst;
    appAgendaKnoppenBewaar();   // mislukt: gelogd; de claim (sms.geclaimd) stond al op schijf
    res._app.reden = 'sms ' + keuze + ' -> ' + pagina;
    return appStuur(res, 200, { ok: pagina === 'uitgevoerd' || pagina === 'afgewezen', pagina: pagina, melding: uitkomst, agenda: appAgendaVorm(e) });
  };
  if (keuze === 'nee') return klaar('afgewezen', '❌ Niet verstuurd.');
  if (e.sms.geclaimd) {   // een eerdere ✅ is al naar de sms-dienst gegaan (pod herstartte midden in die aanroep): nooit een tweede
    const t = 'Al afgehandeld: deze ✅ is al eerder gedrukt; kijk in je berichten-app of de sms weg is.';
    K.stand = 'klaar'; K.sinds = null; K.pagina = 'gebruikt'; K.uitkomst = K.uitkomst || t; appAgendaKnoppenBewaar();
    res._app.reden = 'sms al geclaimd';
    return appStuur(res, 409, { ok: false, al_afgehandeld: true, fout: t, melding: t, agenda: appAgendaVorm(e) });
  }
  e.sms.geclaimd = new Date().toISOString();
  if (!appAgendaKnoppenBewaar()) { delete e.sms.geclaimd; terug(); return appWeiger(res, 500, 'opslaan lukte niet; probeer het zo opnieuw', 'sms claim'); }
  let pas;
  try { pas = smsPassen.maak(e.sms); } catch (x) { logError('sms-pas', x); return klaar('mislukt', '⚠️ Niet verstuurd: de pod kon geen pas maken.'); }
  let r = null, fout = null;
  try { r = await smsVerzendN8n({ pas: pas, naar: e.sms.naar, tekst: e.sms.tekst }); } catch (x) { fout = x; }
  if (fout) logError('sms-verzenden', new Error('verzendtak gaf geen antwoord (' + (/timeout|abort/i.test(String(fout.name) + ' ' + String(fout.message)) ? 'time-out' : String(fout.message).slice(0, 60)) + ')'));
  else if (r.status !== 200) logError('sms-verzenden', new Error('verzendtak HTTP ' + r.status));
  const u = smsTik.uitkomst(fout, r && r.status, r && r.j, e.sms.naar);
  return klaar(u.pagina, u.tekst);
}
// ── einde wv3664 ──
  return { appSmsKnop, smsPasRoute, smsVoorstel, smsWachtNeem };
};
