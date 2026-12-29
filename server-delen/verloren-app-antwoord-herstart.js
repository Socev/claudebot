'use strict';
// server-delen/verloren-app-antwoord-herstart.js — uit server.js geknipt (regels 4190–4303 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FG_MAX_MS, IO, KILL_GRACE_MS, SERVER_ECHT, fs, groepSignaal, jobs, logError, path, rolPrimair, schrijfLog, socevPad, transcriptBeurtVerloop, transcriptLees, transcriptLeesAsync, weesEindtekst } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appBestandLinks, APP_BESTANDEN_DIR, APP_BEURT_LOPEND, APP_JOB_RE, APP_KANAAL_VAN_CHAT, APP_KANALEN, APP_SPIEGEL_ANTWOORD_MAX, appBewaar, appKnopRijZet, appLogLees, appLogSchrijf, appLopendLees, appLopendWeg, appLopendZet, appProcStat, appStartBeurt, appVraagLeeg
// ── wv716: verloren app-antwoord na een herstart (ontwerp wv703 C, Fable-review C1–C11) ──────────────────────────────────
// Per rij in beurt-lopend.json zonder jobs[id] (dus van een vorig proces), alleen als primair:
//   1 staat de job al in het app-log van het kanaal: uit het register, verder niets (C11: per id één keer lezen);
//   2 leeft de CLI nog (pid + pid_start, geen zombie): wachten; boven FG_MAX_MS + 5 min stoppen zoals weesStop (C3);
//   3 anders: de eindtekst van DEZE beurt uit het transcript (C1) of codex-last.md; tekst en geen limiet = het antwoord met de kop
//     "na een herstart", anders een regel "verloren" (een knopdruk zet zijn vraag weer open, C6). Bestanden uit io/<id>/out via
//     appBewaar, alleen voor de kanalen van APP_KANAAL_VAN_CHAT (C8). Geen vraag_hash (een oude VRAAG AAN DAVID krijgt geen
//     geldige knoppen), geen chat_log en geen seintje: in het hoofdkanaal komt de regel onderaan, in de machinekamer valt hij op
//     zijn typtijd en ziet David hem na het verversen (Fable C9, aanvaard). Lukt het app-log niet: blijft staan, volgende ronde.
// Eén ronde tegelijk (C4). Laag 2 van C1 (de kanaalwachtrij vasthouden zolang een wees-CLI leeft): appWeesVasthouden, wv722.
// wv722: alleen een proefkopie (toets) mag de grens korter zetten
const APP_VERLOREN_GRENS_MS = (!SERVER_ECHT && Number(process.env.APP_VERLOREN_GRENS_MS) > 0) ? Number(process.env.APP_VERLOREN_GRENS_MS) : FG_MAX_MS + 5 * 60 * 1000;
const APP_VERLOREN_KOP = '_(Antwoord na een herstart van de server)_';
let appVerlorenLoopt = null;
const appVerlorenLogGezien = {};
function appVerlorenRonde() {
  if (appVerlorenLoopt) return appVerlorenLoopt;
  if (!rolPrimair()) return Promise.resolve(0);
  appVerlorenLoopt = appVerlorenRondeKern().catch(function (e) { logError('app-verloren', e); return 0; })
    .finally(function () { appVerlorenLoopt = null; });
  return appVerlorenLoopt;
}
function appVerlorenLog(id, kanaal, uitkomst) {
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-verloren-beurt', job_id: id, kanaal: kanaal || null, uitkomst: uitkomst }));
}
function appLopendLeeft(x) {
  const st = S.appProcStat(x && x.pid);
  if (!st || st.state === 'Z' || st.state === 'X') return false;
  // Fable-diffreview wv716 #2: stat was bij de spawn onleesbaar (pid_start leeg): dan telt een levend pid als levend (tot de grens;
  // stoppen doet de ronde dan niet, want zonder starttijd is pid-hergebruik niet uit te sluiten)
  return x.pid_start ? st.start === String(x.pid_start) : true;
}
async function appVerlorenRondeKern() {
  if (!fs.existsSync(S.APP_BEURT_LOPEND)) return 0;
  const reg = S.appLopendLees();
  let n = 0;
  for (const id of Object.keys(reg)) {
    if (jobs[id]) continue;   // van dit proces: de finally van appNaBeurt ruimt op
    const x = reg[id];
    if (!S.APP_JOB_RE.test(id) || !x || typeof x !== 'object' || !S.APP_KANALEN[x.kanaal]) { S.appLopendWeg(id); appVerlorenLog(id, x && x.kanaal, 'ongeldige rij'); continue; }
    if (!appVerlorenLogGezien[id]) {
      let regels;
      try { regels = await S.appLogLees(x.kanaal); }
      catch (e) { if (e && e.code === 'ENOENT') regels = []; else { logError('app-verloren', e); continue; } }
      if (regels.some(function (l) { return l && l.job_id === id; })) { S.appLopendWeg(id); appVerlorenLog(id, x.kanaal, 'stond al in het app-log'); continue; }
      appVerlorenLogGezien[id] = true;
    }
    if (appLopendLeeft(x)) {
      const nu = Date.now(), oud = nu - (Number(x.gestart) || 0);
      if (oud <= APP_VERLOREN_GRENS_MS) continue;
      if (!x.pid_start) {   // zonder starttijd geen signaal (pid-hergebruik niet uit te sluiten); na twee keer de grens toch afronden
        if (oud <= 2 * APP_VERLOREN_GRENS_MS) continue;
      } else {
        if (!x.stop_t) {
          S.appLopendZet(id, function (y) { return y ? Object.assign(y, { stop_t: nu }) : null; });
          groepSignaal(x.pid, 'SIGTERM', x.loper_id);
          appVerlorenLog(id, x.kanaal, 'cli boven de grens: SIGTERM naar procesgroep ' + x.pid);
        } else if (nu - x.stop_t > KILL_GRACE_MS) {
          groepSignaal(x.pid, 'SIGKILL', x.loper_id);
          appVerlorenLog(id, x.kanaal, 'cli boven de grens: SIGKILL naar procesgroep ' + x.pid);
        }
        continue;
      }
    }
    if (await appVerlorenAfronden(id, x)) n++;
  }
  return n;
}
// ── wv5301 (28-12-2026): een getypt bericht dat door een herstart afbrak één keer vanzelf opnieuw oppakken ──
// 25-12 00:28 en 27-12 17:47 kreeg David "verloren gegaan; vraag het opnieuw". Een herstart van alleen server.js kost niets (de CLI loopt door, het
// antwoord komt hierboven); dit is voor een containerherstart, waarbij de CLI meesterft. Zelfde job-id, dus één regel in het gesprek en de app
// volgt hem gewoon verder. Alleen als ALLES klopt, anders de regel "verloren" zoals altijd:
//  - een getypt bericht (geen knopdruk: die vraag gaat weer open; geen telefoonbeurt), nog niet eerder opgepakt (een beurt die zelf de pod
//    omtrekt, komt zo nooit in een kring), hooguit een uur oud, niet op de bovengrens gestopt;
//  - David typte in dit gesprek intussen niets nieuws, en niets anders ging in deze sessie verder;
//  - het verloop is te lezen en er is nog niets gestart dat naar buiten gaat, geld kost of iets weghaalt (APP_HERPAK_RISICO; twijfel = niet).
// Socev krijgt erbij dat hij eerst nagaat wat er al gedaan is. Een opgepakte beurt kan niet betalen (betaalkaart.js).
const APP_HERPAK_MAX_MS = 60 * 60 * 1000;
const APP_HERPAK_LEES = /^(?:Read|Grep|Glob|LS|ToolSearch|TodoWrite|WebSearch|WebFetch) /;
const APP_HERPAK_RISICO = /betaal|betalen|bunq|overmaak|overmaken|verstuur|versturen|verzend|verzonden|\bsend|\bsms|whatsapp|bericht\.py|publice|\bdeel\.socev|forum|agenda-schrijv|poortwachter|printen|\/print|verwijder|delete|\brm\s|\bdrop\s|truncate|archiveer|archive_|git push|\/agent\b|werkvoorraad\.py\W+zet|execute_workflow|mailconcept|gmail-concept|bestel|\/lamp|pc-klus/i;
async function appHerpakMag(id, x, vooraf) {
  const nee = function (reden) { return { mag: false, reden: reden }; };
  if (x.soort !== 'bericht' || typeof x.opdracht !== 'string' || !x.opdracht) return nee(null);
  if (x.herpakt) return nee('was al opnieuw opgepakt');
  if (x.stop_t) return nee('op de bovengrens gestopt');
  if (!(Date.now() - (Number(x.gestart) || 0) < APP_HERPAK_MAX_MS)) return nee('te oud');
  let verloop = { laatste: true, tools: [] };
  if (x.pid) {
    if (!x.transcript) return nee('verloop niet te lezen');
    verloop = transcriptBeurtVerloop(vooraf, path.join(IO, id) + path.sep);
    if (!verloop) return nee('verloop niet te lezen');
  }
  if (!verloop.laatste) return nee('het gesprek ging al verder');
  if (verloop.tools.some(function (t) { return !APP_HERPAK_LEES.test(t) && APP_HERPAK_RISICO.test(t.replace(/\brm\s+(?:-\w+\s+)?(?:\/tmp\/[\w.\/-]+\s*)+/g, ' ')); })) return nee('al iets in gang');
  // wat David meestuurde: nog in io/<job>/in, of al verhuisd naar de bewaarmap (appInvoerBewaar)
  let map = '';
  if (Array.isArray(x.invoer) && x.invoer.length) {
    const dagen = [Number(x.gestart), Number(x.gestart) + APP_HERPAK_MAX_MS].map(function (t) { return new Date(t).toISOString().slice(0, 10); });
    map = [path.join(IO, id, 'in')].concat(dagen.map(function (d) { return path.join(S.APP_BESTANDEN_DIR, d, id, 'in'); }))
      .find(function (m) { return x.invoer.every(function (n) { return fs.existsSync(path.join(m, String(n))); }); });
    if (!map) return nee('meegestuurde bestanden weg');
  }
  let regels;
  try { regels = await S.appLogLees(x.kanaal); } catch (e) { if (e && e.code === 'ENOENT') regels = []; else return nee('gesprek niet te lezen'); }
  const sinds = Date.parse(x.getypt) || 0;
  if (regels.some(function (r) { return r.soort === 'bericht' && r.job_id !== id && Date.parse(r.getypt || r.t) > sinds; })) return nee('David typte al iets nieuws');
  return { mag: true, reden: null, map: map, gedaan: verloop.tools.length };
}
// Synchroon: tussen de laatste controle en de job in de rij zit geen await (geen tweede bericht ertussen, geen tweede ronde).
function appHerpak(id, x, her) {
  if (jobs[id] || Object.keys(jobs).some(function (k) { const j = jobs[k]; return j && j.app && j.app.kanaal === x.kanaal && j.app.soort === 'bericht' && !j.eigen_rij; })) { her.reden = 'David typte al iets nieuws'; return false; }
  // eerst op schijf dat hij opgepakt is: breekt ook deze poging af, dan is het klaar
  const nu = Date.now();
  if (!S.appLopendZet(id, function (y) { return y ? Object.assign(y, { herpakt: nu }) : null; })) { her.reden = 'register niet te schrijven'; return false; }
  const regel = '\n\n[Systeem: de server herstartte midden in je antwoord op dit bericht. De pod legt het je één keer opnieuw voor; David heeft niets herhaald en wacht nog op antwoord. ' +
    (her.gedaan ? 'Je was al begonnen: kijk eerst in dit gesprek' + (x.transcript ? ' (en anders in ' + x.transcript + ')' : '') + ' wat je al deed en ga na wat daarvan gelukt is. Doe niets dubbel: geen tweede klus, rij, kaart, concept, ' +
      'afspraak of bestand. Was je bezig met een zware toets of build, draai die niet op dezelfde manier opnieuw. Maak af wat ontbreekt. ' : '') +
    'Geef één volledig antwoord en begin niet over de herstart.' + (her.map ? ' De meegestuurde bestanden staan in ' + her.map + '.' : '') + ']';
  const st = S.appStartBeurt({ id: x.apparaat || null }, x.kanaal, x.opdracht + regel, { job_id: id, beurt_id: x.beurt_id || null, soort: 'bericht', tekst: String(x.tekst || ''), invoer: x.invoer,
    antwoord_op: x.antwoord_op, antwoord_op_eigen: x.antwoord_op_eigen, antwoord_op_socev: x.antwoord_op_socev, draad: x.draad, over: x.over, herpakt: nu, opdracht: x.opdracht,
    bijVerval: function () { S.appLopendWeg(id); } });
  if (!st || !st.job_id) { her.reden = 'start lukte niet (' + String((st && st.fout) || '?').slice(0, 40) + ')'; return false; }
  jobs[id].created = Date.parse(x.getypt) || jobs[id].created;   // typtijd: het antwoord hoort in het gesprek bij zijn eigen bericht
  delete appVerlorenLogGezien[id];
  appVerlorenLog(id, x.kanaal, 'opnieuw opgepakt' + (her.gedaan ? ' (' + her.gedaan + ' stappen gedaan)' : ''));
  return true;
}
async function appVerlorenAfronden(id, x) {
  let vooraf;   // wv715: socev-transcript (groot, hoofdkanaal) asynchroon via de loper, niet synchroon in de lus
  if (x.transcript && socevPad(x.transcript)) { try { vooraf = await transcriptLeesAsync(x.transcript); } catch (err) { vooraf = ''; logError('app-verloren-lees', err); } }
  else if (x.transcript) { try { vooraf = transcriptLees(x.transcript); } catch (err) { vooraf = ''; } }   // wv5301: één keer lezen (eindtekst en verloop)
  const e = weesEindtekst({ transcript: x.transcript || null, tekst_vooraf: vooraf, runtime: x.runtime, job_id: id, started: Number(x.gestart) || 0, anker: path.join(IO, id) + path.sep, anker_laatst: !!x.herpakt });
  const ok = !!(e.tekst && !e.limiet);
  const her = ok || e.limiet ? { mag: false, reden: null } : await appHerpakMag(id, x, vooraf);
  if (her.mag && appHerpak(id, x, her)) return false;
  // Bestanden eerst, en hun namen in het register: lukt het app-log hierna niet, dan zijn ze al verhuisd en hergebruikt de
  // volgende ronde de namen (een tweede appBewaar vindt niets meer).
  let bestanden = Array.isArray(x.bestanden) ? x.bestanden : null;
  if (!bestanden) {
    bestanden = [];
    const k = S.APP_KANAAL_VAN_CHAT[x.chat_id];
    if (k) {
      const m = S.appBewaar(id, path.join(IO, id, 'out'), { soort: 'beurt', kanaal: k, app: true, na_herstart: true, ok: ok });
      if (m && Array.isArray(m.bestanden)) bestanden = m.bestanden.map(function (b) { return b.naam; });
    }
    S.appLopendZet(id, function (y) { return y ? Object.assign(y, { bestanden: bestanden }) : null; });
  }
  let antwoord, fout;
  if (ok) {
    let t = typeof S.appBestandLinks === 'function' ? S.appBestandLinks(e.tekst, id).tekst : e.tekst;   // wv5358
    if (t.length > S.APP_SPIEGEL_ANTWOORD_MAX) t = t.slice(0, S.APP_SPIEGEL_ANTWOORD_MAX) + ' …';   // C10
    antwoord = APP_VERLOREN_KOP + (Array.from(t.matchAll(/^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.*)$/gm)).some(function (m) { return !S.appVraagLeeg(m[1]); }) ? ' _(de knoppen onder de vraag vervallen; typ je antwoord)_' : '') + '\n\n' + t;
  } else {
    fout = e.limiet ? 'limiet-na-herstart' : 'verloren-na-herstart';
    if (x.soort === 'knop' && x.knop) S.appKnopRijZet(x.knop, id, function (v) { v.antwoord = null; });   // C6: de vraag weer open
    antwoord = x.soort === 'knop' ? 'Je knopdruk is niet verwerkt doordat de server herstartte; de knoppen onder de vraag staan weer open.'
      : her.reden === 'al iets in gang' ? 'Dit antwoord brak af doordat de server herstartte, en er was al iets in gang gezet dat niet dubbel mag. Vraag het opnieuw; dan kijk ik eerst wat er al gebeurd is.'
      : 'Dit antwoord is verloren gegaan doordat de server herstartte; vraag het opnieuw.';
  }
  const goed = await S.appLogSchrijf(x.kanaal, { t: new Date().toISOString(), job_id: id, beurt_id: x.beurt_id || null, soort: x.soort || 'bericht',
    getypt: x.getypt || undefined, antwoord_op: x.antwoord_op || undefined, apparaat: x.apparaat || null, tekst: String(x.tekst || ''),
    invoer: Array.isArray(x.invoer) && x.invoer.length ? x.invoer : undefined, antwoord: antwoord, ok: ok, fout: fout, na_herstart: true, bestanden: bestanden,
    draad: x.kanaal === 'ovis-nza' && typeof x.draad === 'string' && /^d-[a-f0-9]{16}$/.test(x.draad) ? x.draad : undefined,   // wv3156
    over: x.kanaal === 'hoofd' && typeof x.over === 'string' ? x.over : undefined });   // wv4235
  if (!goed) {
    // Fable-diffreview wv716 #1: de append kan gelukt zijn terwijl de dagelijkse opschoning daarna faalde; de volgende ronde leest
    // het app-log dus opnieuw (stap 1), anders komt er een tweede regel onder Davids vraag.
    delete appVerlorenLogGezien[id];
    appVerlorenLog(id, x.kanaal, 'app-log niet schrijfbaar, volgende ronde opnieuw');
    return false;
  }
  S.appLopendWeg(id);
  delete appVerlorenLogGezien[id];
  try { fs.rmSync(path.join(IO, id), { recursive: true, force: true }); } catch (err) {}
  appVerlorenLog(id, x.kanaal, ok ? 'antwoord na herstart' : fout + (her.reden ? ' (niet opnieuw opgepakt: ' + her.reden + ')' : ''));
  return true;
}
  return { APP_VERLOREN_GRENS_MS, appLopendLeeft, appVerlorenRonde };
};
