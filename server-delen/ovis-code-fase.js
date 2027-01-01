'use strict';
// server-delen/ovis-code-fase.js — uit server.js geknipt (regels 11022–11145 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_ANTWOORD_OP_KANALEN, APP_BESTANDEN_DIR, APP_BESTANDEN_MS, APP_BESTAND_DEEL, APP_BESTAND_MAX, APP_BESTAND_PER_UUR, APP_BEURT_LABEL_MAX, APP_JOB_RE, APP_KANAAL_VAN_CHAT, APP_KANALEN, APP_KNOP_KANALEN, APP_LOG_DIR, APP_RIJ_KANALEN, APP_VRAAG_GELDIG_MS, CODE_APPS, CODE_IDS, CODE_WERK, DEFAULT_WS, LESSEN_DOMEIN, NACHTRESET_SESSIES, OVIS_CODE_DIR, RUNTIMES_LIJST, SERVER_ECHT, VAULT, VV, appAgentsReg, appBestandBron, appBestandPad, appBestandSha, appBestandShasVul, appBestandenIndex, appBestandenZichtbaar, appBewaardVan, appDradenUit, appGeschiedenisRuw, appKlusNaam, appLabelGewoon, appLeesEcht, appLogPad, appSbRpc, appStaat, appStuur, appTeller, appVeiligeNaam, appVragen, appWeiger, appWerkvoorraad, codeIdVanKanaal, fs, jobs, logError, ovisBoxRij, path, reqPath, rolPrimair, saveSessions, schrijfLog, sessieResetOp, sessieSleutel, sessionKey, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_SLEUTEL_VORM_RE, BESLUITEN_DIR, appMoetIets, appMoetLog, appVjAfgeleid, appVjOpJou, appVjPunten, bandjes, chatSessions, mkBlokVoor, nu
// ── wv3227/wv3243: OVIS Code fase 1 en 2 (bouwplan vault 01_Ontwikkeling/OVIS Code - bouwplan (16-11-2026).md) ──
// wv3883: de functies (werkbestanden, plek van 2 tegelijk, GET /app/code/apps, draden, vaultkopie, uurstappen, Nieuw cijfer) staan in
// code-apps.js pod(S); hier alleen de koppeling. Getters: lui gelezen (geen TDZ), typeof-afscherming zoals voorheen.
const CODE_POD = typeof CODE_APPS !== 'undefined' && CODE_APPS && typeof CODE_APPS.pod === 'function' ? CODE_APPS.pod({
    get APP_ANTWOORD_OP_KANALEN() { return APP_ANTWOORD_OP_KANALEN; },
    get APP_BESTANDEN_DIR() { return APP_BESTANDEN_DIR; },
    get APP_KANAAL_VAN_CHAT() { return APP_KANAAL_VAN_CHAT; },
    get APP_KANALEN() { return APP_KANALEN; },
    get APP_KNOP_KANALEN() { return APP_KNOP_KANALEN; },
    get APP_LOG_DIR() { return APP_LOG_DIR; },
    get APP_RIJ_KANALEN() { return APP_RIJ_KANALEN; },
    get APP_SLEUTEL_VORM_RE() { return S.APP_SLEUTEL_VORM_RE; },
    get APP_VRAAG_GELDIG_MS() { return APP_VRAAG_GELDIG_MS; },
    get BESLUITEN_DIR() { return S.BESLUITEN_DIR; },
    get CODE_APPS() { return CODE_APPS; },
    get CODE_IDS() { return CODE_IDS; },
    get CODE_WERK() { return typeof CODE_WERK !== 'undefined' ? CODE_WERK : undefined; },
    get DEFAULT_WS() { return DEFAULT_WS; },
    get LESSEN_DOMEIN() { return typeof LESSEN_DOMEIN !== 'undefined' ? LESSEN_DOMEIN : undefined; },
    get NACHTRESET_SESSIES() { return typeof NACHTRESET_SESSIES !== 'undefined' ? NACHTRESET_SESSIES : undefined; },
    get OVIS_CODE_DIR() { return OVIS_CODE_DIR; },
    get RUNTIMES_LIJST() { return RUNTIMES_LIJST; },
    get VAULT() { return VAULT; },
    get VV() { return VV; },
    get __dirname() { return __dirname; },
    get appAgentsReg() { return appAgentsReg; },
    get appBewaardVan() { return appBewaardVan; },
    get appDradenUit() { return appDradenUit; },
    get appGeschiedenisRuw() { return appGeschiedenisRuw; },
    get appLogPad() { return appLogPad; },
    get appMoetIets() { return S.appMoetIets; },
    get appMoetLog() { return S.appMoetLog; },
    get appSbRpc() { return appSbRpc; },
    get appStaat() { return appStaat; },
    get appStuur() { return appStuur; },
    get appTeller() { return appTeller; },
    get appVjAfgeleid() { return S.appVjAfgeleid; },
    get appVjOpJou() { return S.appVjOpJou; },
    get appVjPunten() { return S.appVjPunten; },
    get appVragen() { return appVragen; },
    get appWeiger() { return appWeiger; },
    get appWerkvoorraad() { return appWerkvoorraad; },
    get chatSessions() { return S.chatSessions; },
    get codeIdVanKanaal() { return codeIdVanKanaal; },
    get jobs() { return jobs; },
    get logError() { return logError; },
    get mkBlokVoor() { return S.mkBlokVoor; },
    get nu() { return S.nu; },
    get ovisBoxRij() { return ovisBoxRij; },
    get rolPrimair() { return typeof rolPrimair !== 'undefined' ? rolPrimair : undefined; },
    get saveSessions() { return saveSessions; },
    get schrijfLog() { return schrijfLog; },
    get sessieResetOp() { return sessieResetOp; },
    get sessieSleutel() { return sessieSleutel; },
    get sessionKey() { return sessionKey; },
    get velden() { return velden; }
  }) : null;
if (typeof CODE_WERK !== 'undefined' && CODE_WERK && CODE_POD) { try { CODE_WERK.alleDraden().forEach(function (x) { CODE_POD.codeDraadAan(x.id, x.d); }); } catch (e) { logError('ovis-code-draden', e); } }
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT && typeof CODE_WERK !== 'undefined' && CODE_POD) {   // typeof: de poorttoets laadt dit blok als knipsel
  setInterval(function () { CODE_POD.codeStandTik(); }, 60 * 60 * 1000).unref();
  setTimeout(function () { CODE_POD.codeStandTik(); }, 3 * 60 * 1000).unref();
  setInterval(function () { CODE_POD.codeDradenTik(); }, 60 * 60 * 1000).unref();   // wv3243
  setTimeout(function () { CODE_POD.codeDradenTik(); }, 4 * 60 * 1000).unref();
}
async function appAgentRapport(req, res, jobId) {
  if (!APP_JOB_RE.test(jobId)) return appWeiger(res, 404, 'onbekend', 'rapport id');
  const m = appBewaardVan(jobId);
  if (!m || !m.rapport) return appWeiger(res, 404, 'van deze agent is geen rapport bewaard', 'rapport ' + jobId + ' weg');
  let tekst;
  try { tekst = await appLeesEcht(path.join(APP_BESTANDEN_DIR, m.dag, jobId, 'rapport.md'), 'utf8'); }
  catch (e) { logError('app-rapport', e); return appWeiger(res, 404, 'van deze agent is geen rapport bewaard', 'rapport ' + jobId + ' onleesbaar'); }
  res._app.reden = 'rapport ' + jobId;
  const a = appAgentsReg()[jobId];
  appStuur(res, 200, { ok: true, job_id: jobId, label: m.label || a ? appKlusNaam(null, { job_id: jobId, label: m.label || a.label }) : null, gelukt: m.ok, op: m.op, tekst: tekst });
}
async function appBestanden(req, res) {
  res._app.stil = true;
  let items;
  try { items = appBestandenIndex(); } catch (e) { logError('app-bestanden', e); return appWeiger(res, 503, 'de bestandenlijst is nu niet leesbaar', 'index'); }
  let perJob = {};
  try { const wv = await appWerkvoorraad(); ((wv && wv.items) || []).forEach(function (w) { if (w.job_id) perJob[w.job_id] = w; }); } catch (e) { perJob = {}; }
  // wv3547 (actieplan 2B15): de hele bewaartermijn, geen grens van 200 klussen meer; anders vielen klussen van vóór ± 3-11 uit de lijst en
  // zei de kaartlink naar zo'n werkbestand ten onrechte "opgeruimd" (gemeten 20-11: 356 klussen binnen 30 dagen, lijst ± 140 kB, 31 ms)
  const zicht = appBestandenZichtbaar(items).filter(function (m) { return m.bestanden && m.bestanden.length; });   // wv2663
  try { await appBestandShasVul(zicht); } catch (e) { logError('app-bestanden-sha', e); }   // wv4892 (idee 2): sha per bestand
  const labelVan = function (m) {
    const w = perJob[m.job_id];
    return m.soort === 'agent' ? appKlusNaam(w, m) : m.soort === 'socev' ? 'bericht · ' + String(m.label || '').slice(0, 40)
      : m.soort === 'studio' ? 'Studio · ' + String(m.label || '').slice(0, 80)
      : (m.soort === 'beurt' && m.label) ? Array.from(String(m.label)).slice(0, APP_BEURT_LABEL_MAX).join('') : null;   // wv707; wv3061: beurt = begin van Davids vraag
  };
  // wv4895 (versiebeheer): wat makers vervingen of introkken (meta.versies, ook uit een klus zonder bestanden), en welke berichtbestanden naar
  // het bestand van een agent wijzen (de regel "Er is een nieuwere versie" onder een bestandsknop in het gesprek). Oudere app: negeert ze.
  const relaties = [], verwijzingen = {};
  items.forEach(function (m) {
    if (m.versie_fout) relaties.push({ soort: 'fout', op: m.op, job_id: m.job_id, kanaal: m.kanaal || null, label: labelVan(m), door_n: null, doel: null, naam: '',
      reden: String(m.versie_fout).slice(0, 200) });   // Codex MOET 1: een onleesbare opgave is zichtbaar, niet stil
    (Array.isArray(m.versies) ? m.versies : []).forEach(function (v) {
      if (!v || (v.soort !== 'vervangt' && v.soort !== 'intrekken')) return;
      const d = v.doel && APP_JOB_RE.test(String(v.doel.job_id)) && Number.isInteger(v.doel.n) ? { job_id: v.doel.job_id, n: v.doel.n } : null;
      relaties.push({ soort: v.soort, op: m.op, job_id: m.job_id, kanaal: m.kanaal || null, label: labelVan(m), door_n: Number.isInteger(v.door_n) ? v.door_n : null,
        doel: d, naam: String(v.naam || '').slice(0, 160), reden: v.reden ? String(v.reden).slice(0, 200) : null });
    });
    (Array.isArray(m.bestanden) ? m.bestanden : []).forEach(function (b) {
      if (b && b.van && APP_JOB_RE.test(String(b.van.job_id)) && Number.isInteger(b.van.n) && Number.isInteger(b.n)) verwijzingen[m.job_id + '/' + b.n] = b.van.job_id + '/' + b.van.n;
    });
  });
  const lijst = zicht.map(function (m) {
    return { job_id: m.job_id, soort: m.soort, kanaal: m.kanaal, app: m.app, op: m.op,
      label: labelVan(m),
      bron: appBestandBron(m),   // wv3061: Van wie (socev | machinekamer | studio)
      bestanden: m.bestanden.map(function (b) {
        const sha = appBestandSha(m, b);   // wv4892: inhoudshash (16 hex); ontbreekt als het bestand niet leesbaar is
        return sha ? { n: b.n, naam: appVeiligeNaam(b.naam, new Set()), grootte: b.grootte, sha: sha } : { n: b.n, naam: appVeiligeNaam(b.naam, new Set()), grootte: b.grootte };
      }),
      overgeslagen: m.overgeslagen || 0, weg: Array.isArray(m.weg) ? m.weg : undefined, vol: m.vol === true, na_herstart: m.na_herstart === true,
      rapport: m.soort === 'agent' && !!m.rapport };   // wv3730 (2C81c): knop "Lees het rapport" bij een agentklus
  });
  appStuur(res, 200, { ok: true, items: lijst, bewaar_dagen: Math.round(APP_BESTANDEN_MS / 86400000), relaties: relaties, verwijzingen: verwijzingen });
}
const APP_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', html: 'text/html', ics: 'text/calendar', zip: 'application/zip', apk: 'application/vnd.android.package-archive', mp3: 'audio/mpeg',
  ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', mp4: 'video/mp4' };   // flac: muziek uit Studio (wv736)
async function appBestand(req, res, rest) {
  const m0 = /^([a-f0-9]{16})\/(\d{1,3})(?:\/([1-9]\d?)\/([1-9]\d?))?$/.exec(rest);
  if (!m0) return appWeiger(res, 404, 'onbekend', 'bestand pad');
  const jobId = m0[1], n = Number(m0[2]), deel = m0[3] ? Number(m0[3]) : 0;   // wv5228: /<i>/<k> = stuk i van k van een groot bestand
  if (deel && !appTeller('bestand-deel', APP_BESTAND_PER_UUR * 34, 3600000)) return appWeiger(res, 429, 'te veel downloads dit uur', 'grens bestand-deel');
  if (!deel && !appTeller('bestand', APP_BESTAND_PER_UUR, 3600000)) return appWeiger(res, 429, 'te veel downloads dit uur (max ' + APP_BESTAND_PER_UUR + ')', 'grens bestand');
  const m = appBewaardVan(jobId);
  let b = m && (m.bestanden || []).find(function (x) { return x.n === n; });
  // wv3064: het geluid van een bandje dat nog niet in de centrale staat, bewaart Bandjes zelf langer dan 30 dagen
  const bw = !b && S.bandjes && S.bandjes.bewaardBestand ? S.bandjes.bewaardBestand(jobId, n) : null;
  if (bw) b = { n: n, naam: bw.naam };
  if (!b) return appWeiger(res, 404, 'dit bestand is er niet (meer); de pod bewaart bestanden 30 dagen', 'bestand ' + jobId + '/' + n + ' weg');
  const bpad = bw ? bw.pad : appBestandPad(m, b);   // wv2663: een verwijzing leest het bestand van de agent
  if (!bpad) return appWeiger(res, 404, 'dit bestand is er niet (meer); de pod bewaart bestanden 30 dagen', 'bestand ' + jobId + '/' + n + ' verwijzing weg');
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(String(b.naam)) || [])[1];
  const naam = appVeiligeNaam(b.naam, new Set()), type = APP_MIME[String(ext || '').toLowerCase()] || 'application/octet-stream';
  let inhoud;
  try {
    // wv5228: boven APP_BESTAND_MAX geen inhoud in één antwoord, maar {delen, grootte}; de app haalt daarna de stukken op. Nooit het hele bestand in het geheugen.
    const fh = await fs.promises.open(bpad, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const grootte = (await fh.stat()).size, k = Math.ceil(grootte / APP_BESTAND_DEEL);
      if (deel) {
        if (Number(m0[4]) !== k || deel > k) return appWeiger(res, 409, 'dit bestand is intussen veranderd; open het opnieuw', 'bestand ' + jobId + '/' + n + ' stuk ' + deel + '/' + m0[4] + ' klopt niet');
        const van = (deel - 1) * APP_BESTAND_DEEL, buf = Buffer.alloc(Math.min(APP_BESTAND_DEEL, grootte - van));
        let gelezen = 0;
        while (gelezen < buf.length) { const r = await fh.read(buf, gelezen, buf.length - gelezen, van + gelezen); if (!r.bytesRead) throw new Error('korter dan verwacht'); gelezen += r.bytesRead; }
        res._app.reden = 'bestand ' + jobId + '/' + n + ' stuk ' + deel + '/' + k;
        return appStuur(res, 200, { ok: true, deel: deel, delen: k, grootte: grootte, inhoud: buf.toString('base64') });
      }
      if (grootte > APP_BESTAND_MAX) {
        res._app.reden = 'bestand ' + jobId + '/' + n + ' in ' + k + ' stukken';
        return appStuur(res, 200, { ok: true, naam: naam, type: type, grootte: grootte, delen: k });
      }
      inhoud = await fh.readFile();
    } finally { await fh.close(); }
  }
  catch (e) { logError('app-bestand', e); return appWeiger(res, 404, 'dit bestand is er niet (meer)', 'bestand ' + jobId + '/' + n + ' onleesbaar'); }
  res._app.reden = 'bestand ' + jobId + '/' + n;
  appStuur(res, 200, { ok: true, naam: naam, type: type, grootte: inhoud.length,
    inhoud: inhoud.toString('base64') });
}

function appIsPad(req) { const p = reqPath(req); return p === '/app' || p.indexOf('/app/') === 0; }
  return { CODE_POD, appAgentRapport, appBestand, appBestanden, appIsPad };
};
