'use strict';
// server-delen/dagregel-klusrapporten-archief.js — uit server.js geknipt (regels 4140–4188 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { logError, path, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_DATA, APP_KANALEN, appLeesStreng, appLogLees, appSchrijfJson, appYmd, berichtFout, berichtIntern, berichtLogTijd, klusArchief, klusArchiefAan
// ── wv4698 (A3): dagregel van de klusrapporten in het archief ──
// Eén bericht per dag in de machinekamer (bron klusdag, soort archief = geen seintje), vanaf 07:10 tot 12:00 Nederlandse tijd, alleen als er in het
// venster iets in het archief kwam. Venster = van de bewaarde grens tot tot nu, zonder gaten of dubbel (Codex ronde 1 MOET 2, ronde 2 MOET 1): eerst
// lopend {dag, van, tot} op schijf, dan het bericht (sleutel klusdag:<dag>, dus een herhaling na een crash is dubbel-vrij), dan pas de grens.
function klusDagPad() { return process.env.KLUSDAG_PAD || path.join(S.APP_DATA, 'klusdag.json'); }   // lui: APP_DATA staat verderop
const KLUSDAG_VAN_MIN = 7 * 60 + 10, KLUSDAG_TOT_MIN = 12 * 60, KLUSDAG_STAP_MS = 5 * 60 * 1000;
let klusDagBezig = false, klusDagLaatst = 0;
function klusDagMinuut(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = Number(x.value); });
  return p.hour * 60 + p.minute;
}
async function klusDagRijen(van, tot) {
  const kanalen = Object.keys(S.APP_KANALEN).filter(function (k) { return k === 'machinekamer' || /^code-/.test(k); });
  const uit = [];
  for (const k of kanalen) {
    let items = [];
    try { items = await S.appLogLees(k); } catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
    items.forEach(function (x) { const t = Date.parse(x && x.t); if (x && x.archief === true && x.bron === 'agentrapport' && t > van && t <= tot) uit.push({ antwoord: x.antwoord, ok: x.ok !== false, kanaal: k }); });
  }
  return uit;
}
async function klusDagRonde(nu, opties) {
  opties = opties || {};
  if (klusDagBezig || !S.klusArchiefAan()) return null;
  if (!opties.nu && nu - klusDagLaatst < KLUSDAG_STAP_MS) return null;
  const min = klusDagMinuut(nu);
  if (!opties.nu && !(min >= KLUSDAG_VAN_MIN && min < KLUSDAG_TOT_MIN)) return null;
  klusDagBezig = true; klusDagLaatst = nu;
  try {
    const vandaag = S.appYmd(nu);
    let st;
    try { st = S.appLeesStreng(klusDagPad(), {}); } catch (e) { logError('klusdag', e); return null; }
    if (!st || typeof st !== 'object') st = {};
    if (st.dag === vandaag && !st.lopend) return null;
    const v = st.lopend && st.lopend.dag && st.lopend.van && st.lopend.tot ? st.lopend
      : { dag: vandaag, van: st.tot || new Date(nu - 24 * 3600 * 1000).toISOString(), tot: new Date(nu).toISOString() };
    if (!st.lopend) { st.lopend = v; S.appSchrijfJson(klusDagPad(), st); }
    const rijen = await klusDagRijen(Date.parse(v.van), Date.parse(v.tot));
    const tekst = S.klusArchief.dagregel(rijen);
    if (tekst) {
      const r = await S.berichtIntern({ kanaal: 'machinekamer', bron: 'klusdag', klasse: 'normaal', sleutel: 'klusdag:' + v.dag, tekst: tekst });
      if (!r || r.status !== 200) { logError('klusdag', S.berichtFout(r)); return { ok: false }; }   // lopend blijft staan: volgende ronde zelfde venster
    }
    S.appSchrijfJson(klusDagPad(), { dag: v.dag, tot: v.tot });
    schrijfLog(S.berichtLogTijd() + ' klusdag ' + velden({ dag: v.dag, rapporten: rijen.length, bericht: tekst ? 'ja' : 'nee' }));
    return { ok: true, rapporten: rijen.length, tekst: tekst };
  } finally { klusDagBezig = false; }
}
  return { klusDagRonde };
};
