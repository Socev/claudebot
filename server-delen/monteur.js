'use strict';
// server-delen/monteur.js — wv5350: OVIS Monteur (Apps › Monteur en de Carbagerun-stand van Onderweg). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appSha, appStaat, appStuur, appTeller, appUploadLijst, appUploadMap, appWeiger, appWhisper, fs, harvesterClaude, logError, nu, openaiHulp, path, schrijfLog, telStuur, telWeiger } = S;
// ── wv5350 (David 29-12-2026, plan Carbagerun v5): de kern staat in monteur.js, alles over de auto op /opt/data/monteur (openbare repo) ──
//   GET  /app/monteur                      → kaarten, stappenplannen, bronnen en de laatste dertig beurten
//   GET  /app/monteur/zoek/<woorden>       → pagina's uit het handboek (zonder model)
//   GET  /app/monteur/pagina/<nr>          → de pagina als plaatje
//   GET  /app/monteur/plaat/<id>           → een uitsnede uit het handboek met Nederlandse woorden (wv5362)
//   POST /app/monteur/vraag { tekst, beurt?, foto: [n], spraak: n, geluid: n }   bestanden via /app/upload/<beurt>/<n>
//   POST /tel/uit?lijst=monteur            { doe: 'stand' | 'vraag' | 'pagina' | 'plaat', tekst, foto: [base64], spraak: base64, geluid: base64, id }   Onderweg
//   POST /smal/monteur                     { opdracht: 'vraag' | 'zoek' | 'kaarten', tekst }   Socev en de toets (de machinekamer ook foto, spraak, geluid, waar en proef)
const MT_MAP = '/opt/data/monteur', MT_BODY = 14 * 1024 * 1024, MT_DEEL = 9 * 1024 * 1024, MT_UUR = 60;
appStaat.tellers.monteur = []; appStaat.tellers['monteur-vraag'] = [];
const monteur = (function () {
  const p = path.join(__dirname, 'monteur.js');
  try {
    return SERVER_ECHT && fs.existsSync(p) ? require(p).maak({ map: MT_MAP, claude: function (s, v, schema, o) { return harvesterClaude(s, v, schema, o); }, whisper: function (wav, hint) { return appWhisper(wav, hint); },
      luister: openaiHulp ? function (v) { return openaiHulp.vraag(Object.assign({ afnemer: 'monteur-geluid', model: 'gpt-6.3-astra', effort: 'medium', max_uit: 8000 }, v)); } : null,   // wv5363
      log: function (r) { schrijfLog(nu() + ' ' + r); }, fout: logError }) : null;
  } catch (e) { logError('monteur', e); return null; }
})();
function monteurInfo() { return monteur ? monteur.info() : { module: false }; }
let mtBezig = 0;
/* hooguit twee vragen tegelijk; een derde wacht niet maar hoort het meteen */
async function mtVraag(v) {
  if (!appTeller('monteur-vraag', MT_UUR, 3600000)) { const e = new Error('Rustig aan, dat waren er veel dit uur. De kaarten doen het wel.'); e.david = true; e.status = 429; throw e; }
  if (mtBezig >= 2) { const e = new Error('Ik ben nog met je vorige vraag bezig.'); e.david = true; e.status = 429; throw e; }
  mtBezig++; try { return await monteur.vraag(v); } finally { mtBezig--; }
}
/* een bijlage als base64 in het verzoek zelf (Onderweg, en de toets van de machinekamer) */
function mtDeel(x) {
  if (x == null || x === '') return null;
  if (typeof x !== 'string' || x.length > MT_DEEL * 4 / 3 || !/^[A-Za-z0-9+/=\s]+$/.test(x)) { const e = new Error('Dat bestand kon ik niet lezen.'); e.david = true; throw e; }
  return Buffer.from(x, 'base64');
}
function mtFout(e) { return e && e.david ? { st: e.status || 400, t: e.message } : (logError('monteur', e), { st: 503, t: 'Dat lukte nu niet. Kijk bij de kaarten en stappenplannen, of probeer het zo nog eens.' }); }
async function appMonteur(req, res, a, route, d) {
  if (!monteur) return appWeiger(res, 404, 'Monteur zit niet in deze versie van de pod', 'monteur ontbreekt');
  if (!appTeller('monteur', 900, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens monteur');
  try {
    let m;
    if (route === 'GET /app/monteur') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, monteur.stand(), { gesprek: monteur.gesprek(30) })); }
    if ((m = /^GET \/app\/monteur\/zoek\/(.{1,300})$/.exec(route))) { let t = ''; try { t = decodeURIComponent(m[1]); } catch (e) { t = ''; } res._app.stil = true; return appStuur(res, 200, { ok: true, paginas: monteur.zoek(t) }); }
    if ((m = /^GET \/app\/monteur\/pagina\/(\d{1,6})$/.exec(route))) {
      const b = await monteur.beeld(m[1]), r = monteur.paginaTekst(m[1]); res._app.stil = true;
      return b ? appStuur(res, 200, { ok: true, pagina: monteur.rijVan(r), mime: 'image/png', data: b.toString('base64') }) : appWeiger(res, 404, 'die pagina ken ik niet', 'monteur pagina');
    }
    if ((m = /^GET \/app\/monteur\/plaat\/([a-z-]{2,30})$/.exec(route))) {
      const b = monteur.plaat(m[1]); res._app.stil = true;
      return b ? appStuur(res, 200, { ok: true, mime: 'image/webp', data: b.toString('base64') }) : appWeiger(res, 404, 'die plaat ken ik niet', 'monteur plaat');
    }
    if (route === 'POST /app/monteur/vraag') {
      const beurt = String(d && d.beurt || ''), foto = Array.isArray(d && d.foto) ? d.foto.slice(0, 4) : [], een = function (n) { return n == null ? null : n; };
      const alle = foto.concat([een(d.spraak), een(d.geluid)].filter(function (n) { return n !== null; }));
      if (alle.some(function (n) { return !Number.isInteger(n) || n < 1 || n > 99; }) || (alle.length && !/^[a-z0-9-]{8,64}$/.test(beurt))) return appWeiger(res, 400, 'dat bestand ken ik niet', 'monteur beurt');
      const dir = alle.length ? appUploadMap(a, beurt) : '', lijst = alle.length ? appUploadLijst(dir) : [];
      const lees = function (n) {
        if (!lijst.some(function (b) { return b.n === n; })) { const e = new Error('Het bestand kwam niet helemaal binnen. Probeer het nog eens.'); e.david = true; e.status = 409; throw e; }
        const fd = fs.openSync(path.join(dir, String(n)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try { if (fs.fstatSync(fd).size > 25 * 1024 * 1024) { const e = new Error('Dat bestand is te groot.'); e.david = true; throw e; } return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
      };
      const v = { tekst: d.tekst, waar: 'app', fotos: foto.map(lees), spraak: d.spraak == null ? null : lees(d.spraak), geluid: d.geluid == null ? null : lees(d.geluid) };
      const r = await mtVraag(v);
      alle.forEach(function (n) { try { fs.rmSync(path.join(dir, String(n)), { force: true }); fs.rmSync(path.join(dir, n + '.json'), { force: true }); } catch (e) { logError('monteur', e); } });   // pas weg als de vraag met zijn bijlagen bewaard is; bij een weigering kan hij hetzelfde nog eens sturen
      res._app.reden = 'monteur vraag ' + r.antwoord.zeker;
      return appStuur(res, 200, { ok: true, beurt: r });
    }
    return appWeiger(res, 404, 'onbekend', 'monteur');
  } catch (e) { const f = mtFout(e); return appWeiger(res, f.st, f.t, 'monteur fout'); }
}
/* Onderweg: alles in één verzoek, want de telefoon heeft geen uploadroute en langs de weg telt elke rondgang */
function telMonteur(req, res, t) {
  if (!monteur) { req.resume(); return telWeiger(res, 404, 'Monteur zit niet in deze versie van de pod', 'monteur ontbreekt'); }
  if (!appTeller('monteur', 900, 3600000)) { req.resume(); return telWeiger(res, 429, 'te vaak dit uur', 'grens monteur'); }
  const st = []; let n = 0, af = false;
  const klok = setTimeout(function () { if (!af) { af = true; telWeiger(res, 408, 'De verbinding is te traag. Kijk bij de kaarten.', 'monteur traag'); req.destroy(); } }, 90000);
  req.on('data', function (c) { if (af) return; n += c.length; if (n > MT_BODY) { af = true; clearTimeout(klok); telWeiger(res, 413, 'Dat is te veel in één keer. Neem minder foto\'s.', 'monteur te groot'); req.destroy(); return; } st.push(c); });
  req.on('aborted', function () { af = true; clearTimeout(klok); });
  req.on('end', function () {
    if (af) return; af = true; clearTimeout(klok);
    (async function () {
      let d = null; try { d = JSON.parse(Buffer.concat(st).toString('utf8') || '{}'); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) return telWeiger(res, 400, 'dat bericht kon ik niet lezen', 'monteur json');
      res._tel.reden = 'monteur ' + String(d.doe || '').replace(/[^a-z]/g, '').slice(0, 10);
      if (d.doe === 'stand') return telStuur(res, 200, Object.assign({ ok: true }, monteur.stand()));
      if (d.doe === 'pagina') { const b = await monteur.beeld(d.id); return b ? telStuur(res, 200, { ok: true, data: b.toString('base64') }) : telWeiger(res, 404, 'die pagina ken ik niet', 'monteur pagina'); }
      if (d.doe === 'plaat') { const b = monteur.plaat(d.id); return b ? telStuur(res, 200, { ok: true, data: b.toString('base64') }) : telWeiger(res, 404, 'die plaat ken ik niet', 'monteur plaat'); }
      if (d.doe === 'vraag') {
        const r = await mtVraag({ tekst: d.tekst, waar: 'auto', fotos: (Array.isArray(d.foto) ? d.foto.slice(0, 3) : []).map(mtDeel).filter(Boolean), spraak: mtDeel(d.spraak), geluid: mtDeel(d.geluid) });
        return telStuur(res, 200, { ok: true, beurt: r });
      }
      return telWeiger(res, 400, 'onbekend', 'monteur doe');
    })().catch(function (e) { const f = mtFout(e); if (!res.headersSent) telWeiger(res, f.st, f.t, 'monteur fout'); });
  });
}
async function monteurSmal(d, wie) {
  if (!monteur) return { status: 404, j: { ok: false, fout: 'monteur zit niet in deze release' } };
  const w = String(d && d.opdracht || '');
  try {
    if (w === 'kaarten') return { status: 200, j: Object.assign({ ok: true }, monteur.stand()) };
    if (w === 'zoek') return { status: 200, j: { ok: true, paginas: monteur.zoek(d.tekst) } };
    // alleen de machinekamer: foto, stem en geluid als base64 (zelfde weg als Onderweg), en proef: true = niet in Davids gesprek zetten (wv5355)
    if (w === 'vraag' && wie && wie.mk) return { status: 200, j: { ok: true, beurt: await mtVraag({ tekst: d.tekst, waar: d.waar === 'auto' ? 'auto' : 'socev', proef: d.proef === true,
      fotos: (Array.isArray(d.foto) ? d.foto.slice(0, 3) : []).map(mtDeel).filter(Boolean), spraak: mtDeel(d.spraak), geluid: mtDeel(d.geluid) }) } };
    if (w === 'vraag') return { status: 200, j: { ok: true, beurt: await mtVraag({ tekst: d.tekst, waar: 'socev' }) } };
    return { status: 400, j: { ok: false, fout: 'opdracht: vraag, zoek of kaarten' } };
  } catch (e) { const f = mtFout(e); return { status: f.st, j: { ok: false, fout: f.t } }; }
}
  return { appMonteur, telMonteur, monteurSmal, monteurInfo };
};
