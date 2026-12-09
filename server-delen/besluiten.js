'use strict';
// server-delen/besluiten.js — uit server.js geknipt (regels 38824–38922 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CODE_APPS, SERVER_ECHT, appSbRpc, appStaat, appStuur, appTeller, appVersOk, appWeiger, appWerkvoorraad, fs, logError, mkBlokVoor, ovisBoxRij, path, rolPrimair, schrijfLog, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv3588 (David 20-11-2026 23:57): Besluitenpagina — App Besluiten, alle voorstellen uit de reviews stap voor stap Ja / Nee / toelichting ──
// WAAROM en werking in besluiten.js. GET /app/besluiten = scherm (voorstellen + antwoorden), POST /app/besluiten/antwoord = één antwoord
// (zetten, wijzigen, wissen). Een Ja op een gevoelig voorstel (geld, versturen, verwijderen) eist een verse vingerafdruk (zoals een gevoelige
// Ja in Voor jou) en verbruikt die. Elk kwartier (echte pod, rol primair) biedt besluitenTik de rustige, nieuwe antwoorden als één
// werkvoorraadrij aan de machinekamer aan; een fout één keer per soort per dag in de box.
const BESLUITEN_DIR = typeof serverPad === 'function' ? serverPad('besluiten_dir', process.env.BESLUITEN_DIR, '/opt/data/besluiten', serverProefDeel('besluiten')) : (process.env.BESLUITEN_DIR || '/opt/data/besluiten');
let besluitenMod = null;
try { besluitenMod = require(path.join(__dirname, 'besluiten.js')); } catch (e) { besluitenMod = null; }
appStaat.tellers.besluiten = [];
appStaat.tellers.besluiten_antwoord = [];
const besluitenStand = { laatste_ok: null, laatste_fout: null, reden: null, gemeld: {} };
function besluitenFoutTekst(e) { return String(e && e.message || e || 'onbekend').replace(/[^\p{L}\p{N} ._:()'-]/gu, ' ').slice(0, 120); }
function appBesluiten(req, res, a, s, route, d) {
  if (!besluitenMod) return appWeiger(res, 404, 'Besluiten zit niet in deze versie van de pod', 'besluiten ontbreekt');
  const appRoute3714 = /^GET \/app\/besluiten\/app\/([a-z0-9-]{2,30})$/.exec(String(route));
  if (route === 'GET /app/besluiten' || appRoute3714) {
    if (!appTeller('besluiten', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens besluiten');
    // wv3714: GET /app/besluiten/app/<OVIS Code-id> = het rapportboek van die app (zelfde voorstellen en antwoorden, met stand, cijfers en
    // telling); het pad (geen query) valt onder de handtekening van het verzoek
    const app = appRoute3714 ? appRoute3714[1] : null;
    if (app !== null && !(typeof CODE_APPS !== 'undefined' && CODE_APPS.app(app))) return appWeiger(res, 400, 'onbekende app', 'besluiten app');
    return (async function () {
      let koppeling = null, standFout = null;
      if (typeof besluitenMod.schermMetStand === 'function') {
        try { const wv = await appWerkvoorraad(); koppeling = besluitenKoppelBij(wv && wv.items); }
        catch (e) { logError('besluiten-stand', e); standFout = 'de stand van de klussen is nu niet te lezen'; try { koppeling = besluitenMod.leesKoppeling(BESLUITEN_DIR); } catch (x) { koppeling = null; } }
      }
      let body;
      try { body = typeof besluitenMod.schermMetStand === 'function' ? besluitenMod.schermMetStand(BESLUITEN_DIR, koppeling, app) : besluitenMod.scherm(BESLUITEN_DIR); }
      catch (e) {
        if (e && e.code === 'ENOENT') return appStuur(res, 200, { ok: true, leeg: true, telling: { totaal: 0, beantwoord: 0 }, voorstellen: [], cijfers: [] });
        logError('besluiten', e); return appWeiger(res, 503, 'De besluitenlijst kon niet gelezen worden; de machinekamer kijkt ernaar', 'besluiten lees');
      }
      if (standFout) body.stand_fout = standFout;
      if (app) res._app.stil = true;   // het rapportboek ververst bij het openen van een app-pagina
      res._app.reden = 'besluiten ' + (app ? app + ' ' : '') + body.telling.beantwoord + '/' + body.telling.totaal;
      return appStuur(res, 200, body);
    })().catch(function (e) { logError('besluiten', e); if (!res.headersSent) appWeiger(res, 503, 'De besluitenlijst kon niet gelezen worden', 'besluiten fout'); });
  }
  // POST /app/besluiten/antwoord
  if (!appTeller('besluiten_antwoord', 1500, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens besluiten antwoord');
  const inv = d && typeof d === 'object' ? d : {};
  let gevoelig = false;
  try { gevoelig = besluitenMod.vraagtVingerafdruk(BESLUITEN_DIR, inv.nr, String(inv.keuze || '')); }
  catch (e) { logError('besluiten', e); return appWeiger(res, 503, 'De besluitenlijst kon niet gelezen worden', 'besluiten lees'); }
  if (gevoelig) {
    if (!appVersOk(a, s)) { res._app.reden = 'besluit gevoelig, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig deze Ja met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;   // één vingerafdruk = één gevoelige Ja
  }
  let r;
  try { r = besluitenMod.antwoord(BESLUITEN_DIR, inv, new Date().toISOString(), String(a && (a.naam || a.id) || '').slice(0, 40)); }
  catch (e) { logError('besluiten', e); return appWeiger(res, 503, 'Je antwoord kon niet bewaard worden; probeer het zo opnieuw', 'besluiten schrijf'); }
  if (!r.ok) return appStuur(res, r.status || 400, { ok: false, fout: r.fout, huidig: r.huidig || null });
  res._app.reden = 'besluit ' + r.voorstel + ' ' + (r.antwoord ? r.antwoord.keuze : 'gewist') + (gevoelig ? ' (vingerafdruk)' : '');
  return appStuur(res, 200, { ok: true, nr: Number(r.voorstel), antwoord: r.antwoord });
}
// wv3714: het geheugen voorstel → werkvoorraadrij bijwerken (bij elke lezing en elk kwartier, Codex MOET 1); kapot = 1×/dag in de box
function besluitenKoppelBij(items) {
  let vs = [];
  try { vs = JSON.parse(fs.readFileSync(path.join(BESLUITEN_DIR, 'voorstellen.json'), 'utf8')).voorstellen || []; } catch (e) { vs = []; }
  const u = besluitenMod.koppelBij(BESLUITEN_DIR, items, new Date().toISOString(), vs);
  if (u.kapot) {
    const sleutel = 'koppeling:' + new Date().toISOString().slice(0, 10);
    if (!besluitenStand.gemeld[sleutel]) { besluitenStand.gemeld[sleutel] = true; try { ovisBoxRij('Rapportboek (wv3714): ' + BESLUITEN_DIR + '/koppeling.json was onleesbaar en is opnieuw opgebouwd uit de werkvoorraad van de laatste 3 dagen; oudere klare klussen tellen pas weer mee na mk-scripts/wv3714/zaai.py. #besluitenpagina'); } catch (x) { logError('besluiten', x); } }
  }
  return u.koppeling;
}
// wv3714: knop "Nieuw cijfer vragen" in OVIS Code (alleen Davids tik in de app). Eén werkvoorraadrij per app per dag (label met datum: nog
// eens tikken = dezelfde rij), herkomst david; het rapport landt bij de app (label met het app-voorvoegsel). Geen andere bijwerking.
appStaat.tellers.code_cijfer = [];
let besluitenLoopt = false;
async function besluitenTik() {
  if (!besluitenMod || besluitenLoopt || !rolPrimair()) return;
  besluitenLoopt = true;
  try {
    const u = await besluitenMod.ronde({ dir: BESLUITEN_DIR, nu: function () { return Date.now(); },
      zet: async function (p) {
        const z = await appSbRpc('mk_werkvoorraad_zet', { p_label: p.label, p_prompt: mkBlokVoor(p.prompt), p_status: 'open', p_volgorde: 15, p_max_minuten: 120,
          p_samenvatting: p.samenvatting, p_notitie: 'pod wv3588: besluitenpagina' }, 20000);
        if (!z || !z.ok || !z.id) throw new Error('werkvoorraad gaf geen rij terug');
        try { await appSbRpc('mk_werkvoorraad_herkomst', { p_id: z.id, p_herkomst: 'david' }); } catch (e) { logError('besluiten', e); }
        return { id: z.id, bestond: !!z.bestond };
      } });
    besluitenStand.laatste_ok = new Date().toISOString(); besluitenStand.reden = null;
    // wv3714 (Codex MOET 1): het geheugen voorstel → rij elk kwartier bijwerken, ook als niemand een app-pagina opent
    if (typeof besluitenMod.koppelBij === 'function') { try { appStaat.wvCache = null; const wv = await appWerkvoorraad(); besluitenKoppelBij(wv && wv.items); } catch (e) { logError('besluiten-stand', e); } }
    if (u && u.aangeboden) schrijfLog(S.nu() + ' besluiten: ' + u.aangeboden + ' antwoord(en) aangeboden in rij ' + u.rij + (u.bestond ? ' (bestond)' : ''));
  } catch (e) {
    logError('besluiten', e);
    besluitenStand.laatste_fout = new Date().toISOString(); besluitenStand.reden = besluitenFoutTekst(e);
    const sleutel = (e && e.code === 'KAPOT' ? 'kapot' : 'zet') + ':' + new Date().toISOString().slice(0, 10);
    if (!besluitenStand.gemeld[sleutel]) {
      besluitenStand.gemeld[sleutel] = true;
      try { ovisBoxRij('Besluitenpagina (wv3588): antwoorden konden niet aan de machinekamer aangeboden worden: ' + besluitenStand.reden + '. De antwoorden zelf staan in ' + BESLUITEN_DIR + '/antwoorden.json; de pod probeert het elk kwartier opnieuw. #besluitenpagina'); } catch (x) { logError('besluiten', x); }
    }
  } finally { besluitenLoopt = false; }
}
if (besluitenMod && typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setTimeout(function () { besluitenTik(); }, 240000).unref(); setInterval(function () { besluitenTik(); }, 15 * 60000).unref(); }
// ── einde Besluitenpagina ──
  return { BESLUITEN_DIR, appBesluiten };
};
