'use strict';
// server-delen/noodknop.js — uit server.js geknipt (regels 30627–30719 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_KANALEN, DEFAULT_WS, fs, jobs, logError, managersKnopJa, ovisAms, ovisBoxRij, schrijfLog, serverPad, serverProefDeel } = S;
// ── Noodknop machinekamer (wv3083, 14-11-2026; bouwplan vault 01_Ontwikkeling/Noodknop machinekamer (bouwplan 14-11-2026).md) ──
// WAAROM. 14-11 liep een machinekamerbeurt twee keer tot de bovengrens van 30 min (wachtlussen in de beurt); Davids berichten stonden in
// de rij, de wachtende uitrol telde de beurt mee en David moest de pod herstarten (drie agents afgebroken). Socev zag het, maar kon alleen
// meten. David 21:37: "Jij bent de allesoverzienende chief of staff. Jij moet bij nood de rechten en mogelijkheden hebben in te grijpen."
// WAT. mkNoodknop stopt alleen de LOPENDE beurt van de machinekamersessie (telegram-debug: app én debug-bot) via dezelfde stopingang als
// de smalle poort (progress.stoppen: procesgroep SIGTERM, daarna SIGKILL). Wat erachter in de rij staat, loopt daarna gewoon door
// (enqueue); achtergrondagents, het hoofdkanaal, de uitrol en de werkvoorraad raakt hij niet. Het antwoord van de gestopte beurt zegt wie
// hem stopte en na hoeveel minuten (processJob); elke stop geeft een regel in het podlog en een box-rij.
// WIE. POST /smal/mk-noodknop {secret, vraag_id?}: Socev (SOCEV_AGENT_SLEUTEL) alleen met Davids verse Ja (app-knop, ≤ 15 min, één Ja =
// één stop) op precies MK_NOOD_VRAAG en alleen als de beurt al MK_NOOD_MIN_MS loopt; de machinekamer (API_SECRET) direct. {opdracht: 'stand'}
// leest alleen (looptijd, rij). SMAL_GRENS 12/uur voor stand en stop samen; stoppen begrenst de Ja (één Ja = één stop).
// DEKT NIET: dezelfde uid (zie managersKnopJa). Ergste geval bij misbruik: een machinekamerbeurt wordt afgebroken (geen gegevens, niets naar buiten).
const MK_NOOD_VRAAG = 'Zal ik de vastgelopen machinekamer stoppen?';
const MK_NOOD_KNOP_MS = 15 * 60 * 1000;
const MK_NOOD_MIN_MS = 5 * 60 * 1000;
const MK_NOOD_PAD = serverPad('mk-noodknop', process.env.MK_NOODKNOP_PAD, '/opt/data/mk-noodknop.json', serverProefDeel('mk-noodknop.json'));
let mkNoodBezig = false;
function mkNoodJobs(status) {
  const sessie = APP_KANALEN.machinekamer;
  return Object.keys(jobs).filter(function (id) { const j = jobs[id]; return j && !j.agent && j.workspace === DEFAULT_WS && j.chat_id === sessie && j.status === status; });
}
function mkNoodGebruikt() {
  try { const x = JSON.parse(fs.readFileSync(MK_NOOD_PAD, 'utf8')); return Array.isArray(x.gebruikt) ? x.gebruikt.map(String) : []; }
  catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }   // onleesbaar = weigeren (anders telt een gebruikte Ja opnieuw)
}
function mkNoodTekst(j) {
  const n = j.noodknop || {};
  const min = Math.max(0, Math.round((n.t - (j.started || j.created || n.t)) / 60000));
  if (n.door === 'david') return 'Je stopte dit antwoord' + (min >= 1 ? ' na ' + min + ' min' : '') + '.';   // wv4698: stopknop in de app
  return 'Deze beurt is gestopt met de noodknop' + (n.door === 'socev' ? ' (door Socev, op jouw Ja)' : ' (door de machinekamer)') + ' na ' + min +
    ' minuten. Wat erna in de rij stond, komt nu aan de beurt.';
}
async function mkNoodknop(d, door) {
  if (door !== 'socev' && door !== 'machinekamer') return { status: 400, j: { ok: false, fout: 'onbekende aanroeper' } };
  if (d && d.opdracht === 'stand') {   // alleen lezen: loopt er een machinekamerbeurt, hoe lang al, en hoeveel staat erachter
    const nu = Date.now();
    return { status: 200, j: { ok: true, lopend: mkNoodJobs('running').map(function (id) { const j = jobs[id]; return { liep_min: Math.round((nu - (j.started || j.created || nu)) / 60000), via: j.app ? 'app' : 'telegram' }; }),
      wachtend: mkNoodJobs('pending').length, stoppen_mag_socev_na_min: Math.round(MK_NOOD_MIN_MS / 60000), vraag: 'VRAAG AAN DAVID: ' + MK_NOOD_VRAAG } };
  }
  if (mkNoodBezig) return { status: 409, j: { ok: false, fout: 'de noodknop is al bezig' } };
  mkNoodBezig = true;
  try {
    const wachtend = function () { return mkNoodJobs('pending').length; };
    const doelen = function () {
      const nu = Date.now();
      return mkNoodJobs('running').filter(function (id) { return door !== 'socev' || nu - (jobs[id].started || jobs[id].created || nu) >= MK_NOOD_MIN_MS; });
    };
    if (!mkNoodJobs('running').length) return { status: 409, j: { ok: false, fout: 'er loopt nu geen beurt in de machinekamer; niets gestopt', wachtend: wachtend() } };
    if (!doelen().length) return { status: 409, j: { ok: false, fout: 'de machinekamerbeurt loopt nog geen ' + Math.round(MK_NOOD_MIN_MS / 60000) + ' minuten; de noodknop werkt pas daarna', wachtend: wachtend() } };
    let ja = null, gebruikt = [];
    if (door === 'socev') {
      const h = String(d && d.vraag_id || '').trim().toLowerCase();
      if (!/^[0-9a-f]{8}$/.test(h)) return { status: 400, j: { ok: false, fout: 'vraag_id ontbreekt: de 8 tekens uit Davids Ja-knop op "' + MK_NOOD_VRAAG + '"' } };
      try { gebruikt = mkNoodGebruikt(); } catch (e) { logError('mk-noodknop', e); return { status: 503, j: { ok: false, fout: 'het register van de noodknop is onleesbaar; niets gestopt' } }; }
      let b;
      try { b = await managersKnopJa(h, gebruikt); } catch (e) { b = { ok: false, fout: 'vragenregister onleesbaar' }; }
      if (!b || !b.ok) return { status: 403, j: { ok: false, fout: String((b && b.fout) || 'geen Ja van David gevonden').replace('voor een ronde', 'voor de noodknop') } };
      if (!(Date.now() - b.t <= MK_NOOD_KNOP_MS)) return { status: 403, j: { ok: false, fout: 'Davids Ja is ouder dan 15 minuten; vraag het opnieuw' } };
      if (String(b.tekst || '').trim().toLowerCase() !== MK_NOOD_VRAAG.toLowerCase()) return { status: 403, j: { ok: false, fout: 'Davids Ja hoort bij een andere vraag; de vraag moet precies zijn: VRAAG AAN DAVID: ' + MK_NOOD_VRAAG } };
      ja = b;
    }
    // na de await opnieuw kijken: de beurt kan intussen klaar zijn
    const ids = doelen().filter(function (id) { const j = jobs[id]; return j.progress && typeof j.progress.stoppen === 'function'; });
    if (!ids.length) return { status: 409, j: { ok: false, fout: 'er loopt nu geen machinekamerbeurt die te stoppen is (net klaar, of nog aan het opstarten); niets gestopt', wachtend: wachtend() } };
    if (ja) {
      // eerst de Ja als gebruikt vastleggen, dan pas stoppen: één Ja = één stop, ook na een herstart
      try {
        const tmp = MK_NOOD_PAD + '.nieuw.' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({ gebruikt: gebruikt.concat([ja.sleutel]).slice(-100) }), { mode: 0o600 });
        fs.renameSync(tmp, MK_NOOD_PAD);
      } catch (e) { logError('mk-noodknop', e); return { status: 503, j: { ok: false, fout: 'de Ja kon niet worden vastgelegd; niets gestopt' } }; }
    }
    const t = Date.now();
    const gestopt = [];
    ids.forEach(function (id) {
      const j = jobs[id];
      j.noodknop = { door: door, t: t };
      // Codex-review wv3083 ZOU 1: een stopfout niet als gelukt melden (de beurt zou doorlopen terwijl box en antwoord "gestopt" zeggen)
      try { j.progress.stoppen(); } catch (e) { logError('mk-noodknop', e); delete j.noodknop; return; }
      gestopt.push({ job_id: id, liep_min: Math.round((t - (j.started || j.created || t)) / 60000), via: j.app ? 'app' : 'telegram' });
    });
    if (!gestopt.length) return { status: 500, j: { ok: false, fout: 'stoppen mislukte op de pod; de beurt loopt nog' + (ja ? ' (Davids Ja is verbruikt: vraag opnieuw)' : '') } };
    const n = wachtend();
    schrijfLog(JSON.stringify({ t: new Date(t).toISOString(), soort: 'mk-noodknop', door: door, gestopt: gestopt.map(function (g) { return g.job_id; }), wachtend: n }));
    const k = ovisAms().klok;
    ovisBoxRij('\n## [direct] ' + k + ' — Noodknop: machinekamerbeurt gestopt door ' + (door === 'socev' ? 'Socev (op Davids Ja)' : 'de machinekamer') + ' (automatisch, wv3083) #mk-noodknop\n' +
      '- status: open\n- van: pod (noodknop)\n' +
      gestopt.map(function (g) { return '- gestopt: job ' + g.job_id + ' (' + g.via + ') na ' + g.liep_min + ' min\n'; }).join('') +
      '- daarna in de rij: ' + n + '\n- te doen: nagaan waarom de beurt vastliep (podlog en transcript van de job); niets opnieuw starten wat David niet vroeg\n');
    return { status: 200, j: { ok: true, gestopt: gestopt, wachtend: n } };
  } finally { mkNoodBezig = false; }
}
// ── einde noodknop machinekamer ──
  return { mkNoodTekst, mkNoodknop };
};
