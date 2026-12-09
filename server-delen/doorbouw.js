'use strict';
// server-delen/doorbouw.js — uit server.js geknipt (regels 36473–36578 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAntwoord, appEenRegel, appKlok, appSbRpc, appStaat, appWerkvoorraad, doorgeefAan, doorgeefHerken, jobs, logError, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv3692 (besluitenpagina nr 420 = 3C120, David Ja 21-11-2026 12:42): "Ja, en bouw door tot ik het kan proberen" ──
// Ontwerp: mk-scripts/wv3692/ontwerp.md (Codex-review). Meting: op 37 kaarten "… zo bouwen?" zei David 29x Ja, 7x Anders, nooit Nee; hij
// stuurt bij maar houdt bijna nooit tegen: een rem (Stop) past beter dan een poort (nog een Ja-kaart).
// - Knop: naast "Ja" een tweede Ja "Ja, en bouw door" onder (a) de doorgeefvraag van Socev (#mk-werklijst, appKnop) en (b) een Voor jou-
//   besluitkaart wv<id> waarvan de rij geblokkeerd op David wacht. Nooit bij een gevoelige vraag (vingerafdruk-Ja: versturen, verwijderen,
//   geld, agenda, grondwet). De pod beslist (doorbouw op de knop / op het Moet iets-punt); een doorbouw waar het niet kan = 400, nooit
//   stil een gewone Ja.
// - Vastlegging (deterministisch, geen taalmodel): bij de start van de [KNOP]-beurt de doorwerk-opdracht op de rij met een vast citaat
//   (DOORBOUW_CITAAT); werkvoorraad.py/de databank accepteren dat als citaat van David (datum op/na 11-10-2026), vervolgrijen erven hem.
// - De machinekamer (mk-tekst.js, doorgeefluik-opdracht) ziet die doorwerk-opdracht en zet na ontwerp + review geen "zo bouwen?"-kaart maar
//   een mededelingskaart doorbouw-<rij> (mk-scripts/doorbouw.py meld) met de knoppen Stop en Anders, en bouwt door.
// - Stop (Nee op kaart doorbouw-<rij>): de pod zelf zet alle open/geblokkeerde rijen van de keten (de rij + afstammelingen via ouder_id) op
//   vervallen, stopt een gestarte rij van de keten (jobs[..].progress.stoppen) en zet die ook op vervallen, haalt de doorwerk-opdracht eraf;
//   daarna gewoon de [KNOP]-beurt in de machinekamer met wat er gebeurde. Anders = de gewone Anders-route.
const DOORBOUW_KNOP = 'Ja, en bouw door tot ik het kan proberen';
const DOORBOUW_PREFIX = '"' + DOORBOUW_KNOP + '"';
const DOORBOUW_STOP_RE = /^doorbouw-([1-9]\d{0,8})$/;
const DOORBOUW_TWEEDE_MS = Number(process.env.DOORBOUW_TWEEDE_MS) || 30000;
function doorbouwCitaat(hash, ms) {
  const d = new Date(ms);
  let dmy;
  try { const p = d.toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', year: 'numeric' }).split(/\D+/).filter(Boolean); dmy = p[0] + '-' + p[1] + '-' + p[2]; }
  catch (e) { dmy = d.getUTCDate() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCFullYear(); }
  return DOORBOUW_PREFIX + ' (knop in de app, vraag-id ' + hash + ') — David ' + dmy + ' ' + appKlok(d.toISOString());
}
function doorbouwStopSleutel(sl) { return DOORBOUW_STOP_RE.test(String(sl || '')); }
function doorbouwIs(doorwerk) { return String(doorwerk || '').indexOf(DOORBOUW_PREFIX) === 0; }
// Mag onder deze doorgeefvraag "Ja, en bouw door"? (luik aan, niet gevoelig, echte doorgeefvraag)
function doorbouwLuikKan(rij, vz, bericht) {
  try { return !!(rij && rij.gevoelig === false && typeof doorgeefHerken === 'function' && doorgeefHerken(rij, vz, bericht) && doorgeefAan()); } catch (e) { return false; }
}
// wv3810: veld doorbouw op een vraag in de gesprekgeschiedenis en in het opgehaalde antwoord (vraagknoppen in het hoofdkanaal): true alleen
// bij een nog open doorgeefvraag waaronder "Ja, en bouw door" kan (zelfde toets als appKnop); anders undefined (veld weg, oude app negeert het).
function doorbouwVraagVeld(rij, vz, bericht) {
  try { return rij && !appAntwoord(rij) && doorbouwLuikKan(rij, vz, bericht) ? true : undefined; } catch (e) { return undefined; }
}
// De werkvoorraadrij achter een Voor jou-kaart wv<id> als hij geblokkeerd op David wacht; anders null. items = mk_werkvoorraad_stand.items.
function doorbouwKaartRij(p, items) {
  const m = /^wv([1-9]\d{0,8})$/.exec(String(p && p.sleutel || ''));
  if (!m || !Array.isArray(items)) return null;
  const w = items.find(function (x) { return Number(x.id) === Number(m[1]); });
  return w && w.status === 'geblokkeerd' && /^\s*david/i.test(String(w.geblokkeerd_door || '')) ? w : null;
}
async function doorbouwKaartKan(p, k) {
  if (!p || p.soort !== 'besluit' || !k || k.gevoelig || k.waaromNiet || k.beantwoord || k.elders) return null;
  if (!/^wv[1-9]\d{0,8}$/.test(String(p.sleutel || ''))) return null;
  let items = null;
  try { const wv = await appWerkvoorraad(); items = (wv && wv.items) || null; } catch (e) { logError('doorbouw', e); return null; }
  return doorbouwKaartRij(p, items);
}
// Legt de machtiging vast op rij id. Geeft {ok, id} of {ok: false, id, reden}; werpt nooit.
async function doorbouwVastleggen(id, hash, ms) {
  try {
    const r = await appSbRpc('mk_werkvoorraad_doorwerk', { p_id: Number(id), p_opdracht: doorbouwCitaat(hash, ms) });
    appStaat.wvCache = null;
    schrijfLog(S.nu() + ' doorbouw ' + velden({ rij: id, vraag: hash, uitkomst: r && r.ok === true ? 'vastgelegd' : 'geweigerd' }));
    return r && r.ok === true ? { ok: true, id: Number(id) } : { ok: false, id: Number(id), reden: appEenRegel(String((r && r.fout) || 'geweigerd'), 160) };
  } catch (e) { logError('doorbouw', e); return { ok: false, id: Number(id), reden: appEenRegel(String(e && e.message || e), 120) }; }
}
function doorbouwStaart(u) {
  if (!u) return '';
  return u.ok ? '\n[Systeem (wv3692): David koos "' + DOORBOUW_KNOP + '". De pod legde dat vast als doorwerk-opdracht op werkvoorraadrij wv' + u.id +
      ' (vervolgrijen met --ouder-job erven hem). Geef de rij vrij zoals bij een Ja. Na ontwerp en review komt er geen "zo bouwen?"-kaart meer maar de mededeling met Stop (doorbouw.py meld); uitzonderingen (versturen, betalen, verwijderen, afspraak, credentials) blijven een eigen kaart.]'
    : '\n[Systeem (wv3692): David koos "' + DOORBOUW_KNOP + '", maar de pod kon dat NIET vastleggen op wv' + u.id + ' (' + u.reden + '). Zet het zelf met werkvoorraad.py doorwerk --id ' + u.id +
      ' --opdracht \'' + DOORBOUW_PREFIX + ' (knop in de app) — David <d-m-jjjj>\' en meld het in de box.]';
}
// Stop: de keten van rij `rij` tegenhouden. Werpt nooit; geeft een samenvatting.
async function doorbouwStop(rij, tweede) {
  const uit = { rij: rij, vervallen: [], gestopt: [], al_af: [], fout: [] };
  let items = [];
  try { appStaat.wvCache = null; const d = await appSbRpc('mk_werkvoorraad_stand', {}); items = (d && d.items) || []; }
  catch (e) { logError('doorbouw', e); uit.fout.push('werkvoorraad niet te lezen'); return uit; }
  const ids = new Set([Number(rij)]);
  for (let groei = true; groei;) {
    groei = false;
    items.forEach(function (x) { if (!ids.has(Number(x.id)) && x.ouder_id != null && ids.has(Number(x.ouder_id))) { ids.add(Number(x.id)); groei = true; } });
  }
  const keten = items.filter(function (x) { return ids.has(Number(x.id)); });
  if (!keten.length) uit.fout.push('rij wv' + rij + ' niet in de werkvoorraad');
  for (const x of keten) {
    const st = String(x.status || '');
    try {
      if (st === 'gestart') {
        const j = x.job_id && jobs[x.job_id];
        if (j && j.status !== 'done' && j.progress && typeof j.progress.stoppen === 'function') { j.progress.stoppen(); uit.gestopt.push(Number(x.id)); }
      }
      if (st === 'open' || st === 'geblokkeerd' || st === 'gestart') {
        await appSbRpc('mk_werkvoorraad_bijwerk', { p_id: Number(x.id), p_status: 'vervallen', p_geblokkeerd_door: null, p_notitie: 'Stop van David (doorbouw-mededeling, wv3692)', p_volgorde: null, p_niet_voor: null });
        uit.vervallen.push(Number(x.id));
      } else uit.al_af.push(Number(x.id));
      if (doorbouwIs(x.doorwerk_opdracht)) await appSbRpc('mk_werkvoorraad_doorwerk', { p_id: Number(x.id), p_opdracht: null });
    } catch (e) { logError('doorbouw', e); uit.fout.push('wv' + x.id + ': ' + appEenRegel(String(e && e.message || e), 80)); }
  }
  appStaat.wvCache = null;
  schrijfLog(S.nu() + ' doorbouw-stop ' + velden({ rij: rij, vervallen: uit.vervallen.join(',') || '-', gestopt: uit.gestopt.join(',') || '-', fout: uit.fout.length, ronde: tweede ? 2 : 1 }));
  // review r3 (restrisico): een gestopte agent kan net vóór zijn stop nog een vervolgrij gezet hebben; na 30 s nog één ronde over de keten
  if (!tweede && uit.gestopt.length) { const t = setTimeout(function () { doorbouwStop(rij, true).catch(function (e) { logError('doorbouw', e); }); }, DOORBOUW_TWEEDE_MS); if (t && t.unref) t.unref(); }
  return uit;
}
function doorbouwStopStaart(u) {
  const l = function (a) { return a.length ? a.map(function (n) { return 'wv' + n; }).join(', ') : 'geen'; };
  return '\n[Systeem (wv3692): David drukte STOP op de doorbouw-mededeling van wv' + u.rij + '. De pod deed dit al zelf: op vervallen ' + l(u.vervallen) +
    '; lopende agent gestopt bij ' + l(u.gestopt) + '; al afgerond ' + l(u.al_af) + (u.fout.length ? '; NIET gelukt: ' + u.fout.join('; ') : '') +
    '. Zet niets opnieuw in gang. Ruim een halve worktree van die klus op (niet uitrollen), zet de box-rij op gestopt en meld David in één regel wat er al af of uitgerold was.]';
}
// ── einde wv3692 ──
  return { DOORBOUW_KNOP, doorbouwKaartKan, doorbouwLuikKan, doorbouwStaart, doorbouwStop, doorbouwStopSleutel, doorbouwStopStaart, doorbouwVastleggen, doorbouwVraagVeld };
};
