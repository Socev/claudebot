'use strict';
// server-delen/onderhoudsstand-vault.js — uit server.js geknipt (regels 2910–2954 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { jobLog, logError, nu, schrijfLog, serverPad, serverProefDeel, spawn } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): berichtFout, berichtIntern
// ── Onderhoudsstand van de vault (wv1271, Second Brain 2.0 fase 1a; bouwplan § 7.1 punt 1 en § 8) ──────────────
// Schakelbestand (alleen claude): zolang het aan staat weigert /run automatische beurten (503 'onderhoud'; Telegram van David en
// alleen-lezen gaan door), starten geen machinekamer-agents, managerrondes of OVIS-tikken, en houdt de pod de vault-grendel vast
// (bisync, vault-tar en OVIS-nachtronde wachten). Na 2 uur één alarm in de machinekamer; nooit vanzelf hervatten (Fable MOET 4).
// Zetten en opheffen: socev-scripts sb2 onderhoud.py.
const ONDERHOUD_BESTAND = serverPad('onderhoud', process.env.ONDERHOUD_BESTAND, '/opt/data/onderhoudsstand.json', serverProefDeel('onderhoudsstand.json'));
const ONDERHOUD_LOCK = serverPad('onderhoud_lock', process.env.ONDERHOUD_LOCK, '/opt/data/bin/.vault.lock', serverProefDeel('vault.lock'));
// wv1275: POST /datums (datumdetector uit de scripts-release; schaduwlog voor de Mail Processor). Zonder module: 404.
const datums = (function () { try { return require('./datums.js').maak({ fout: logError }); } catch (e) { logError('datums-module', e); return null; } })();
// wv3254: POST /ophalen — "haal deze link op" op de gedeelde browser (ophalen.js: kind met kale omgeving, proxy alleen naar openbare adressen,
// tempo per site, hooguit twee tegelijk, pdf's naar /opt/data/browser-downloads/<datum>/). Zonder module: 404.
const ophalen = (function () { try { return require('./ophalen.js').maak(); } catch (e) { logError('ophalen-module', e); return null; } })();
const ONDERHOUD_MOD = (function () { try { return require('./onderhoud.js'); } catch (e) { logError('onderhoud-module', e); return null; } })();
// Zonder module (oude release-inhoud): nooit wachten, stand 'onbekend' in /health.
const onderhoud = !ONDERHOUD_MOD ? { stand: function () { return { aan: false, onbekend: true }; }, houdtTegen: function () { return false; },
  tik: function () { return Promise.resolve({}); } } : ONDERHOUD_MOD.maak({ bestand: ONDERHOUD_BESTAND, lock: ONDERHOUD_LOCK, houderBestand: ONDERHOUD_BESTAND + '.houder',
  alarmBestand: ONDERHOUD_BESTAND + '.alarm', spawn: spawn, fout: logError, log: function (s) { schrijfLog(nu() + ' ' + s); },
  tijdNl: function (iso) { return new Date(iso).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); },
  bericht: function (tekst, sleutel) {
    return S.berichtIntern({ kanaal: 'machinekamer', bron: 'onderhoud', klasse: 'normaal', tekst: tekst, sleutel: sleutel }).then(function (r) {
      if (r.status !== 200) throw S.berichtFout(r);   // wv3238: soort 'melding' bestond niet (400); machinekamer = archief
      return r;
    });
  } });
setTimeout(function () { onderhoud.tik().catch(function (e) { logError('onderhoud-tik', e); }); }, 5000).unref();
setInterval(function () { onderhoud.tik().catch(function (e) { logError('onderhoud-tik', e); }); }, 30 * 1000).unref();

// Eén regel op het moment dat een job zijn eindstatus krijgt. Bewust GEEN
// uitvoer, alleen de omvang ervan: de uitvoer kan patientgegevens of
// persoonsgegevens bevatten en hoort niet op schijf in een logbestand.
function jobEindLog(jobId, j, ws) {
  const r = j.result || {};
  const out = (typeof r.output === 'string') ? r.output : '';
  jobLog({
    job_id: jobId,
    workspace: ws,
    status: j.status,
    ok: r.ok ? 1 : 0,
    seconden: Math.round((((j.done_at || Date.now()) - (j.started || j.created || Date.now()))) / 1000),
    exit_code: (r.exit_code === undefined || r.exit_code === null) ? 'n.v.t.' : r.exit_code,
    uitvoer_bytes: (r.output_bytes !== undefined) ? r.output_bytes : Buffer.byteLength(out, 'utf8'),
    model: j.agent ? j.model : undefined, advisor: j.agent ? j.advisor : undefined,   // wv479: alleen agents (leeg = niet in de regel)
    effort: j.effort, effort_soort: j.effort_soort   // wv2111; wv5265: ook bij gesprekken en rondes
  });
}
  return { ONDERHOUD_LOCK, datums, jobEindLog, onderhoud, ophalen };
};
