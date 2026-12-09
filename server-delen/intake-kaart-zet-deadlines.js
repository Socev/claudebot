'use strict';
// server-delen/intake-kaart-zet-deadlines.js — uit server.js geknipt (regels 27617–27708 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { AGENDA_LOG_TABEL, KLOKKEN_DIR, SERVER_ECHT, SOCEV_AGENDA_WF, VAULT, VV, appAgendaApi, appN8nRijen, appSbRpc, appWebhookUrl, fs, harvesterClaude, kalenderApp, logError, ovisAms, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv4134 (besluitenpagina nr 442 = 3C142, David Ja 25-11-2026 21:54): Intake-kaart met "Zet bij Deadlines?" / "Zet in agenda?" ──
// Waarom en werking in intake-datum.js. Bron = de kandidaten van de datumdetector met bron.stuk (sb_kalender_gevonden); agenda alleen via een
// Poortwachter-kaart (Davids ✅ met vingerafdruk, rij agenda-socev); geen tweede voorstel naast een potlood (agenda-potlood.json).
// Staat: KLOKKEN_DIR/intake-datum.json. Uit: bestand intake-datum.uit in KLOKKEN_DIR (dan geen veld en 404 op de knop).
const intakeDatum = (function () {
  const p = path.join(__dirname, 'intake-datum.js');
  if (!fs.existsSync(p) || !kalenderApp) return null;
  try {
    return require(p).maak({
      rpc: function (fn, body) { return appSbRpc(fn, body); },
      potloodIds: function () {
        let s;
        try { s = JSON.parse(fs.readFileSync(path.join(KLOKKEN_DIR, 'agenda-potlood.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
        const uit = [];
        for (const it of Object.values((s && s.items) || {})) if (it && Array.isArray(it.ids)) for (const x of it.ids) uit.push(Number(x));
        return uit;
      },
      oordeel: function (id, oordeel) { return kalenderApp.app({ methode: 'POST', pad: '/app/kalender/gevonden', nu: Date.now(), body: { id: id, oordeel: oordeel } }); },
      luik: function (body) { return socevAgendaLuik(body); },
      vv: VV(), vault: VAULT, staatPad: path.join(KLOKKEN_DIR, 'intake-datum.json'),
      fout: function (w, e) { logError(w, e); },
    });
  } catch (e) { logError('intake-datum', e); return null; }
})();
function intakeDatumUit() { return fs.existsSync(path.join(KLOKKEN_DIR, 'intake-datum.uit')); }
async function intakeDatumErbij(body) {
  if (!intakeDatum || intakeDatumUit()) return body;
  try { return await intakeDatum.erbij(body); } catch (e) { logError('intake-datum-erbij', e); return body; }
}
async function socevAgendaLuik(body) {
  const geheim = process.env.N8N_WEBHOOK_SOCEV_AGENDA;
  if (!geheim) throw new Error('socev-agendaluik niet ingericht');
  for (let poging = 0; poging < 2; poging++) {
    const url = await appWebhookUrl(SOCEV_AGENDA_WF, 'Socev webhook', 'socevAgendaUrl', poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(Object.assign({}, body, { secret: geheim })), signal: AbortSignal.timeout(90000) });
    if (r.status === 404 && poging === 0) continue;
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (j && typeof j === 'object') return j;   // ook een 400/409 met uitleg: de module kijkt naar ok / knop_verstuurd
    throw new Error('socev-agendaluik http ' + r.status);
  }
  throw new Error('socev-agendaluik niet gevonden');
}
const agendaPotlood = (function () {
  const p = path.join(__dirname, 'agenda-potlood.js');
  if (!fs.existsSync(p) || !kalenderApp) return null;
  try {
    return require(p).maak({
      gevonden: async function (nu) { const u = await kalenderApp.app({ methode: 'GET', pad: '/app/kalender/gevonden', nu: nu }); return u && u.status === 200 ? u.body : null; },
      oordeel: function (id, oordeel) { return kalenderApp.app({ methode: 'POST', pad: '/app/kalender/gevonden', nu: Date.now(), body: { id: id, oordeel: oordeel } }); },
      luik: socevAgendaLuik,
      overslaan: intakeDatum ? function () { return intakeDatum.gekozenIds(); } : null,   // wv4134: David koos al via de Intake-kaart
      // wv3978: het stuk (vaultpad, al gecontroleerd door stukLink) en één modelvraag per kandidaat (harvesterClaude: Sonnet, abonnement, geen gereedschap;
      // geen patiëntfilter: Davids afspraak). Haiku is in de pod nergens beproefd: niet gekozen (een stille modelfout = nooit meer een potlood).
      lees: function (pad) {
        // review MOET 2: realpath, zodat een symlink in de vault nooit een bestand erbuiten laat lezen
        const v = fs.realpathSync(VAULT), f = fs.realpathSync(path.resolve(v, String(pad)));
        if (f.indexOf(v + path.sep) !== 0 || !/\.md$/.test(f) || !fs.statSync(f).isFile()) return null;
        return fs.readFileSync(f, 'utf8').slice(0, 20000);
      },
      model: function (systeem, prompt, schema) { return harvesterClaude(systeem, prompt, schema, { timeoutMs: 120000 }); },
      agenda: function (body) { return appAgendaApi(body, { timeoutMs: 60000 }); },
      // wv4421: Davids rooster (tijdlijn, feed rooster-tg-artsen; dezelfde bron als agenda-narekenen); fout = geen vertrekblokken
      rooster: function (van, tot) { return appSbRpc('sb_kalender_tijdlijn', { p_van: van, p_tot: tot }, 20000); },
      afwijzingen: async function (filters) {
        const set = new Set();
        for (const f of filters) {
          const rijen = await appN8nRijen(AGENDA_LOG_TABEL, f, 100);
          for (const r of rijen) if (r && r.actie === 'david_afgewezen' && typeof r.correlatie_id === 'string') set.add(r.correlatie_id);
        }
        return set;
      },
      staatPad: path.join(KLOKKEN_DIR, 'agenda-potlood.json'),
      log: function (x) { schrijfLog(S.nu() + ' agenda-potlood ' + velden({ ok: x.ok, nieuw: x.nieuw, weg: x.weg, overgenomen: x.overgenomen, verlopen: x.verlopen, kaart: x.kaart, kaart_fout: x.kaart_fout, fout: x.fout || 0, mutaties: x.mutaties,
        afgewezen: x.afgewezen || 0, blok_nieuw: x.blok_nieuw || 0, blok_weg: x.blok_weg || 0, blok_vervallen: x.blok_vervallen || 0, agenda_fout: x.agenda_fout || 0, afwijs_fout: x.afwijs_fout || 0,
        niet_david: x.niet_david || 0, model: x.model || 0, model_fout: x.model_fout || 0, niet_gaat: x.niet_gaat || 0, rooster_fout: x.rooster_fout || 0 })); },
    });
  } catch (e) { logError('agenda-potlood', e); return null; }
})();
function agendaPotloodInfo() { if (!agendaPotlood) return { aan: false }; try { return Object.assign(agendaPotlood.info(), agendaPotloodUit() ? { uit: true } : {}); } catch (e) { return { fout: true }; } }
function agendaPotloodUit() { return process.env.AGENDA_POTLOOD === 'uit' || fs.existsSync(path.join(KLOKKEN_DIR, 'agenda-potlood.uit')); }
let agendaPotloodVorige = 0;
async function agendaPotloodTik() {
  if (!agendaPotlood || !SERVER_ECHT || !rolPrimair() || agendaPotloodUit()) return;
  const a = ovisAms();
  if (a.uur < 7 || (a.uur === 7 && a.min < 5) || a.uur >= 11) return;
  if (Date.now() - agendaPotloodVorige < 55 * 60000 || agendaPotlood.vandaagVol(Date.now())) return;
  agendaPotloodVorige = Date.now();
  try { await agendaPotlood.ronde({ nu: Date.now() }); } catch (e) { logError('agenda-potlood-tik', e); }
}
if (agendaPotlood && SERVER_ECHT) { setInterval(function () { agendaPotloodTik(); }, 5 * 60000).unref(); }
  return { agendaPotloodInfo, intakeDatum, intakeDatumErbij };
};
