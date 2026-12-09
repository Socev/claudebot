'use strict';
// server-delen/verloren-app-antwoord-herstart.js — uit server.js geknipt (regels 4190–4303 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FG_MAX_MS, IO, KILL_GRACE_MS, SERVER_ECHT, fs, groepSignaal, jobs, logError, path, rolPrimair, schrijfLog, socevPad, transcriptLeesAsync, weesEindtekst } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_BEURT_LOPEND, APP_JOB_RE, APP_KANAAL_VAN_CHAT, APP_KANALEN, APP_SPIEGEL_ANTWOORD_MAX, appBewaar, appKnopRijZet, appLogLees, appLogSchrijf, appLopendLees, appLopendWeg, appLopendZet, appProcStat, appVraagLeeg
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
async function appVerlorenAfronden(id, x) {
  let vooraf;   // wv715: socev-transcript (groot, hoofdkanaal) asynchroon via de loper, niet synchroon in de lus
  if (x.transcript && socevPad(x.transcript)) { try { vooraf = await transcriptLeesAsync(x.transcript); } catch (err) { vooraf = ''; logError('app-verloren-lees', err); } }
  const e = weesEindtekst({ transcript: x.transcript || null, tekst_vooraf: vooraf, runtime: x.runtime, job_id: id, started: Number(x.gestart) || 0, anker: path.join(IO, id) + path.sep });
  const ok = !!(e.tekst && !e.limiet);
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
    let t = e.tekst;
    if (t.length > S.APP_SPIEGEL_ANTWOORD_MAX) t = t.slice(0, S.APP_SPIEGEL_ANTWOORD_MAX) + ' …';   // C10
    antwoord = APP_VERLOREN_KOP + (Array.from(t.matchAll(/^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.*)$/gm)).some(function (m) { return !S.appVraagLeeg(m[1]); }) ? ' _(de knoppen onder de vraag vervallen; typ je antwoord)_' : '') + '\n\n' + t;
  } else {
    fout = e.limiet ? 'limiet-na-herstart' : 'verloren-na-herstart';
    if (x.soort === 'knop' && x.knop) S.appKnopRijZet(x.knop, id, function (v) { v.antwoord = null; });   // C6: de vraag weer open
    antwoord = x.soort === 'knop' ? 'Je knopdruk is niet verwerkt doordat de server herstartte; de knoppen onder de vraag staan weer open.'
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
  appVerlorenLog(id, x.kanaal, ok ? 'antwoord na herstart' : fout);
  return true;
}
  return { APP_VERLOREN_GRENS_MS, appLopendLeeft, appVerlorenRonde };
};
