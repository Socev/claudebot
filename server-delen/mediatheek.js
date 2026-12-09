'use strict';
// server-delen/mediatheek.js — uit server.js geknipt (regels 26871–26908 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, appStuur, appTeller, appWeiger, fs, logError, path } = S;
// ── Mediatheek (wv1269, 26-10-2026; opdracht David 24-10 17:02, box-rij "Opdracht David: Mediatheek-app in de Socev-app") ──
// App Mediatheek: de liedjes en andere artistieke uitingen, per categorie, afspelen en downloaden. Sinds wv1397 (27-10) één beschrijving
// (.md, bron_soort: mediatheek) naast elk bestand in 20_Prive; 20_Prive/Mediatheek.md is de kaft (volgorde en uitleg). Logica en
// padcontrole in mediatheek.js (alleen bestanden uit `bestanden:` van een geldige beschrijving, in dezelfde map, onder 20_Prive, vaste
// extensies, realpath, geen symlink of hardlink, ≤ 20 MB; een kapotte beschrijving = "te herstellen", de rest blijft). Hier: GET /app/mediatheek (lijst, stil bij 200) en GET /app/mediatheek/bestand/<id> (base64 in JSON, zoals
// /app/bestand: de app speelt het af als blob, dus geen Range nodig, ook niet in Safari). Privé-module: op elk apparaat open, het bestand
// onder het invoerslot (wv1901/wv3446). Ontbreekt mediatheek.js in de release (terugrol), dan 404 en /health.mediatheek.aan=false.
const MEDIATHEEK_MOD = (function () { const p = path.join(__dirname, 'mediatheek.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('mediatheek', e); return null; } })();
const mediatheek = (function () { try { return MEDIATHEEK_MOD ? MEDIATHEEK_MOD.maak({ vault: process.env.APP_VAULT_DIR || VAULT, fout: logError }) : null; } catch (e) { logError('mediatheek', e); return null; } })();
let mediatheekBezig = 0;
function mediatheekInfo() {
  if (!mediatheek) return { aan: false };
  try { return mediatheek.health(); } catch (e) { return { aan: true, fout: true }; }
}
async function appMediatheek(req, res, a, route) {
  if (!mediatheek) return appWeiger(res, 404, 'De Mediatheek zit niet in deze versie van de pod', 'mediatheek ontbreekt');
  const lijst = route === 'GET /app/mediatheek';
  if (!appTeller('mediatheek', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 300)', 'grens mediatheek');
  if (lijst) {
    let r;
    try { r = mediatheek.stand(); } catch (e) { logError('app-mediatheek', e); return appWeiger(res, 500, 'fout op de pod', 'mediatheek uitzondering'); }
    if (r.status === 200) res._app.stil = true;
    else res._app.reden = 'mediatheek lijst (' + r.status + ')';
    return appStuur(res, r.status, Object.assign({ vaste_plek: false }, r.j));
  }
  if (!appTeller('mediatheek-bestand', 120, 3600000)) return appWeiger(res, 429, 'te veel bestanden dit uur (max 120)', 'grens mediatheek-bestand');
  // hooguit twee antwoorden tegelijk onderweg (± 27 MB JSON elk bij 20 MB): de teller zakt pas als het antwoord weg is (review wv1269 ZOU 2)
  if (mediatheekBezig >= 2) return appWeiger(res, 429, 'even geduld: er worden al twee bestanden geladen', 'mediatheek bezig');
  const id = route.slice('GET /app/mediatheek/bestand/'.length);
  mediatheekBezig++;
  let los = false;
  const laatLos = function () { if (!los) { los = true; mediatheekBezig--; } };
  let r;
  try { r = mediatheek.bestand(id); } catch (e) { logError('app-mediatheek', e); r = { status: 500, j: { ok: false, fout: 'fout op de pod' } }; }
  if (typeof res.once === 'function') res.once('close', laatLos); else laatLos();
  res._app.reden = 'mediatheek bestand ' + id + (r.ext ? ' ' + r.ext : '') + (r.status !== 200 ? ' (' + r.status + ')' : '');
  return appStuur(res, r.status, r.j);
}
  return { appMediatheek, mediatheekInfo };
};
