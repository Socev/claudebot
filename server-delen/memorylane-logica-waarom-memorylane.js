'use strict';
// server-delen/memorylane-logica-waarom-memorylane.js — uit server.js geknipt (regels 27313–27371 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { HERINNERINGEN_DIR, HERINNERINGEN_MOD, SERVER_ECHT, VAULT, VV, elevenCredits, fs, herinneringen, herinneringenVerhaal, intake, logError, onderhoud, openaiPodGeheimen, ovisAms, ovisBoxRij, path, pdfSdk, pdfSleutel, rolPrimair, sbBeheerKan, sbBeheerQuery, studioSleutel } = S;
// ── MemoryLane (wv2114, 31-10-2026; ontwerp vault fase R § 14). Logica en waarom in memorylane-delen.js; hier alleen de kluis (Immich en
// het smalle Cloudflare-token; op het moment van gebruik via de Management-API, 10 min in het geheugen, nooit in process.env), de app-routes
// en de tik. wv4115 (David 25-11-2026, besluitenpagina nr 61 = C51 en nr 121 = 2C21): de oude deellinks met wachtwoord (deel.socev.dev/h/,
// /app/memorylane/link/…, zicht, toch-delen, foto-delen, toon-opname, delen) en Plaatje maken zijn weg; delen alleen via memorylane.socev.dev.
//   GET  /app/memorylane/lijst | /app/memorylane/h/<hid> | /app/memorylane/personen (wv2449, hoofdpersonen + geboortedatum; niet in de toonmodus)
//   GET  /app/memorylane/h/<hid>/gevel/k (wv2314, de straat: miniatuur van de gevel, zonder fotolijst; toonmodus alleen toonbaar, anders 404)
//   POST /app/memorylane/h/<hid>/titel {titel} · wanneer {van, tot} (wv2180) · tekst {tekst, soort} · categorie {categorie, gevoelig}
//   POST /app/memorylane/h/<hid>/pand {pand: ouders|thuis|cafe|praktijk|station of null} (wv5085, De straat; niet in de toonmodus)
//   POST /app/memorylane/stuk/<sid>/opnemen|afwijzen|bewaren|weggooien
//   POST /app/memorylane/h/<hid>/verteller (verse vingerafdruk; 202, maakt op de achtergrond) · POST …/verteller/weg · GET …/verteller/<n> (wv2366)
//   POST /app/memorylane/h/<hid>/verteller-verhaal {opnieuw?} (verse vingerafdruk; 202: eerst het vertelscript via Claude, dan ElevenLabs) ·
//        POST …/verteller-verhaal/weg · GET …/verteller-verhaal/<n> (wv2484, Als verhaal vertellen)
// Naar buiten (een kring aan, noodstop open): verse vingerafdruk en nooit vanaf een vaste plek (zoals Docs › Delen). Dichter maken mag altijd.
// wv2120: ook immich_api_key (David maakte hem 31-10 in Immich; rechten ruimer dan nodig, de witte lijst in immich.js is de grens)
// wv2738: ook cloudflare_memorylane (Davids smalle Cloudflare-token: alleen D1 + R2) voor memorylanePubliek hieronder
const ML_KLUIS = { immich_api_key: true, cloudflare_memorylane: true };
const mlKluisCache = new Map();   // naam → { w, tot }; alleen in het geheugen
async function mlKluis(naam) {
  if (!ML_KLUIS[naam]) return null;
  const c = mlKluisCache.get(naam);
  if (c && Date.now() < c.tot) return c.w;
  if (!sbBeheerKan()) return null;
  const r = await sbBeheerQuery("select decrypted_secret as w from vault.decrypted_secrets where name = '" + naam + "'", { ua: 'socev-memorylane/1', ms: 20000 });
  if (!r.ok) { await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + r.status); }
  const rijen = await r.json();
  const w = Array.isArray(rijen) && rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w : '';
  mlKluisCache.set(naam, { w: w || null, tot: Date.now() + (w ? 10 : 2) * 60 * 1000 });
  return w || null;
}
// wv2120 (David JA 31-10 20:15): Immich op Olares als fotobron voor MemoryLane. Alleen lezen + lege albums aanmaken (witte lijst in immich.js).
const IMMICH_BASIS = process.env.IMMICH_URL || 'https://immich.primumnonnocere.olares.com';
const immichMl = (function () {
  if (!SERVER_ECHT && !process.env.ML_IMMICH_TOETS) return null;
  try { return require(path.join(__dirname, 'immich.js')).maak({ basis: IMMICH_BASIS, sleutel: function () { return mlKluis('immich_api_key'); } }); }
  catch (e) { logError('immich', e); return null; }
})();
const memorylaneDelen = (function () {
  const p = path.join(__dirname, 'memorylane-delen.js');
  if (!fs.existsSync(p) || !intake || !herinneringen || !HERINNERINGEN_MOD) return null;
  try {
    return require(p).maak({ db: intake._db, vault: VAULT, vv: VV(), dir: HERINNERINGEN_DIR, immich: immichMl, verhaal: herinneringenVerhaal,
      // wv2938: video's afspelen — kleine versie per video in herinneringen/video (cache), statische ffmpeg op het volume (niet in het image)
      video: { dir: path.join(HERINNERINGEN_DIR, 'video'), ffmpeg: process.env.ML_FFMPEG || '/opt/data/tools/ffmpeg/ffmpeg' },
      marker: require(path.join(__dirname, 'intake', 'patientpoort.js')), geheimen: function () { try { return openaiPodGeheimen(); } catch (e) { return []; } },
      // wv2366: de verteller in Davids eigen stem via de Olares Router (zelfde sleutel en route als Studio/Bandjes, eigen plafond in de module)
      eleven: { sleutel: function () { return studioSleutel(); }, routerUrl: process.env.STUDIO_ROUTER_URL, credits: elevenCredits || undefined },
      // wv2484: het vertelscript voor "Als verhaal vertellen" via Claude (zelfde sleutel en SDK als het verhaal en de PDF-lezer)
      claude: { sleutel: pdfSleutel, sdk: pdfSdk },
      // wv5085: De straat — beginindeling panden.json lezen, panden-nu.json schrijven voor de beeldmaker; een proefserver blijft van de echte map af
      wereldBron: process.env.ML_WERELD_BRON || (SERVER_ECHT ? '/opt/data/ml-wereld/bron' : null),
      categorieen: HERINNERINGEN_MOD.CATEGORIEEN, onderhoudAan: function () { return onderhoud.stand().aan === true; }, nachtgrendel: function () { return ovisAms().uur === 1; },
      fout: logError, box: function (t) { ovisBoxRij(t); } });
  } catch (e) { logError('memorylane-delen', e); return null; }
})();
// wv5074: Het huis (logica en waarom in memorylane-huis.js). GET /app/memorylane/huis/plaat (alle omslagen op één beeld) en
// GET /app/memorylane/h/<hid>/ruimte (dieptekaart bij één foto); alleen David, niet in de toonmodus. De plaat gaat mee op de MemoryLane-tik.
const mlHuis = (function () {
  const p = path.join(__dirname, 'memorylane-huis.js');
  if (!memorylaneDelen || !immichMl || !fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: path.join(HERINNERINGEN_DIR, 'wereld'), omslagen: function () { return memorylaneDelen.omslagen(); }, miniatuur: function (id) { return immichMl.beeld(id, 'klein'); },
      inAlbum: function (hid, id) { return memorylaneDelen.inAlbum(hid, id); }, mag: function () { return rolPrimair(); }, fout: logError });
  } catch (e) { logError('ml-huis', e); return null; }
})();
function memorylaneDelenInfo() { if (!memorylaneDelen) return { module: false }; try { return Object.assign({ module: true, huis: mlHuis ? mlHuis.info() : null }, memorylaneDelen.info()); } catch (e) { return { fout: true }; } }
let mlTikLoopt = false;
async function memorylaneDelenTik() {
  if (!memorylaneDelen || mlTikLoopt || !rolPrimair()) return;
  mlTikLoopt = true;
  try { await memorylaneDelen.tik(); } catch (e) { logError('ml-tik', e); } finally { mlTikLoopt = false; }
  if (mlHuis) mlHuis.tik();   // wv5074: niet op wachten; doet niets als er geen omslag veranderde
}
if (memorylaneDelen && SERVER_ECHT) { setTimeout(function () { memorylaneDelenTik(); }, 120000).unref(); setInterval(function () { memorylaneDelenTik(); }, 60000).unref(); }
  return { immichMl, mlHuis, memorylaneDelen, memorylaneDelenInfo, memorylaneDelenTik, mlKluis };
};
