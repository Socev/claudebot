'use strict';
// server-delen/meldingenkanaal-fase.js — uit server.js geknipt (regels 13736–13905 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_JOB_RE, APP_STILTE_TABEL, APP_VRAAG_GELDIG_MS, appAntwoord, appGeschiedenisRuw, appLogLees, appLogPad, appMoetFactuurKlaar, appN8nRijen, appStaat, appStilLees, appVjVraagJobs, appVraagKnoppenVeld, appVraagUit, appVragen, appYmd, fs, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appAgendaKnoppen, appAgendaVorm, appTeLezenStaat, appVjGekoppeld, doorbouwLuikKan, teLezenMod
// ── wv594: één meldingenkanaal fase 4 (bouwplan "Eén meldingenkanaal" § 4.5; fase 3 punt a, ontwerp wv804 § 0) ──
// Moet iets: open app-vragen (< 72 u, onbeantwoord, niet naar Telegram, geen Telegram-beurt; soort leeg of socev, dus geen
// voorjou), wachtende agenda-✅ (uitvoeren open en nog niet verlopen) en dag-berichten van vandaag in het hoofdkanaal (meld dag,
// of zonder meld: dringend; de briefing niet, die heeft een eigen kaart bovenaan Voor jou). Ontdubbeld tegen open kaarten: eerst de
// koppeling (herkomst.vraag = job:hash, appVjGekoppeld; review wv588 M3-rest), dan een wv-nummer in de vraagzin dat in een open
// kaarttitel staat. wv1004 (David 24-10: na een Ja op de kaart kwam de chatversie van dezelfde vraag juist tevoorschijn): ook dichte
// kaarten (appVjPunten geeft < 7 dagen dicht mee); de koppeling herkomst.vraag bij elke status, een wv-nummer of de klus (kaartJobs:
// ouder_job van de rij die de kaart zette = agent_job van het agentrapport) bij een dichte besluitkaart alleen voor een vraag van vóór
// het sluiten (een latere vraag is een nieuwe; Fable wv1004 #1). Doe-kaarten nemen via wv of klus niets over (Fable wv926 #6).
// Een verborgen vraag houdt zijn v:-sleutel in gezien-david.json (de opruim doet alleen k:); onschadelijk. Per punt de berichttekst (de app toont hem pas na "Lees en beantwoord"), begrensd. Puur: getoetst in 9d.
// review wv594 #6: hooguit 6000 tekens per bericht (30 punten ≈ 180 kB per lading); een dag-punt alleen een kort begin (de app toont
// er één regel van). Langer = afgekapt: true; de app zet er dan geen knoppen onder maar verwijst naar het gesprek (review #7).
const APP_MOET_BERICHT_MAX = 6000;
const APP_MOET_DAG_MAX = 600;
const APP_MOET_MAX = 30;
const APP_MOET_WV_RE = /\bwv\s?(\d{2,4})\b/gi;
// wv2317 (David 3-11: "Aanvoer stil" bleef staan terwijl de aanvoer al terug was): een stiltewachter-dagbericht telt niet meer
// zodra elke stroom die erin staat in stilte_state weer gezond is met laatste_executie ná het bericht (zelfde regel als de
// stilte-kaarten in appMeldingenVerzamel). Geen stand (null), geen leesbare stroom of één stroom nog niet terug: blijft staan.
function appStilWeerTerug(tekst, stilte, t) {
  if (!Array.isArray(stilte)) return false;
  const s = appStilLees(tekst);
  if (!s.length) return false;
  const nu = {};
  stilte.forEach(function (r) { if (r && r.naam) nu[String(r.naam)] = r; });
  return s.every(function (x) {
    const st = nu[x.naam];
    return !!(st && st.status === 'gezond' && st.laatste_executie && Date.parse(st.laatste_executie) > t);
  });
}
const APP_AGENDA_PROEF_RE = /SOCEV PROEF|\bDavids proefagenda\b/;   // wv3828
// wv4450 (David 30-11-2026 19:06, "twee keer een heartbeat ... wat is het?"): Doen = wat David moet doen of beslissen. Deze bronnen staan
// op soort dag voor het seintje (MELD_SOORT, ongewijzigd), maar zijn een mededeling of staan al op een eigen plek; ze komen niet als
// "let op" in Doen (wel in het gesprek, met seintje). Een dringend bericht van zo'n bron telt wel (echte storing).
//   heartbeat: herinneringen; wat te doen is staat als kaart in Doen/Calendar (30-11: papierbak, fysio, VSG dubbel). Een vraag erin = vraag.
//   aankomst, weer-avond, nieuwsbrief, beleggen-week, apps-avond, vastgoed, pakjes: alleen bericht, niets te beslissen.
//   herinnering-david: Davids eigen herinnering, staat al in Vandaag te doen. actielijst: eigen paneel Vandaag te doen.
//   dienstwaarschuwer: aanstaande diensten (agenda-informatie).
// Blijven in Doen: stiltewachter-david (aanvoer stil), facturen-bank/-nogbetalen/-sepa-door/-boekstuk, bank-ronde, pot-loonrun
// (betaaldatum kiezen), pot-antwoord (mislukte knop), beleggen-waarom (vraagt één zin), en elke andere of nieuwe bron.
const APP_MOET_MEDEDELING = { heartbeat: 1, aankomst: 1, 'weer-avond': 1, nieuwsbrief: 1, 'beleggen-week': 1, 'apps-avond': 1, vastgoed: 1, pakjes: 1,
  'herinnering-david': 1, actielijst: 1, dienstwaarschuwer: 1 };
function appMoetIetsUit(perKanaal, vragen, agendaKnoppen, kaarten, nu, kaartJobs, afgeleid, stilte, opties) {
  const weg = (opties && opties.weg) || {}, factuurKlaar = (opties && opties.factuurKlaar) || {};   // wv2560
  const momentSinds = opties && Number.isFinite(opties.momentSinds) ? opties.momentSinds : null, uitgesteld = opties && opties.uitgesteld;   // wv3967
  const vandaag = appYmd(nu), gekoppeld = {}, kaartWv = {}, kaartJob = {};
  // tot = tot wanneer gestelde vragen wijken: open of later (review wv594 #1: ook geparkeerd) = altijd, dicht = tot gesloten_op
  const totZet = function (o, k, tot) { if (!(o[k] >= tot)) o[k] = tot; };
  (kaarten || []).forEach(function (p) {
    if (!p || !p.status) return;
    const wacht = p.status === 'open' || p.status === 'later', g = S.appVjGekoppeld(p, afgeleid);   // wv1018: ook de afgeleide koppeling
    if (g) gekoppeld[g] = 1;
    // Fable-diffreview wv926 #6: alleen een besluitkaart neemt een vraag met hetzelfde wv-nummer of van dezelfde klus over
    if (p.soort !== 'besluit') return;
    const tot = wacht ? Infinity : Date.parse(p.gesloten_op || '');
    if (!(tot > 0)) return;   // dicht zonder sluittijd: niets
    String(p.titel || '').replace(APP_MOET_WV_RE, function (m, n) { totZet(kaartWv, n, tot); return m; });
    ((kaartJobs && kaartJobs[p.id]) || []).forEach(function (j) { totZet(kaartJob, j, tot); });
  });
  // wv4450 (David 30-11 19:06): een vraag waarop David getypt reageerde met Antwoord hierop (zijn bericht met antwoord_op = die job,
  // in hetzelfde gesprek, na de vraag) is beantwoord: weg uit Doen, net als na een knopdruk. Het register (vragen.json) blijft
  // ongemoeid: een getypt antwoord is geen knopdruk, de knoppen in het gesprek zelf werken zoals voorheen.
  const getyptOp = {};
  ['hoofd', 'machinekamer'].forEach(function (kanaal) {
    (perKanaal[kanaal] || []).forEach(function (x) {
      if (!x || x.soort !== 'bericht' || x.ok === false || !APP_JOB_RE.test(String(x.antwoord_op || ''))) return;
      const t = Date.parse(x.getypt || x.t);
      if (isFinite(t) && !(getyptOp[kanaal + ':' + x.antwoord_op] >= t)) getyptOp[kanaal + ':' + x.antwoord_op] = t;
    });
  });
  const uit = [];
  ['hoofd', 'machinekamer'].forEach(function (kanaal) {
    (perKanaal[kanaal] || []).forEach(function (x) {
      if (!x || !APP_JOB_RE.test(String(x.job_id || '')) || x.soort === 'telegram') return;   // een vraag daarin beantwoordt David alleen in Telegram
      const t = Date.parse(x.t);
      if (!isFinite(t)) return;
      const basis = { kanaal: kanaal, job_id: x.job_id, t: new Date(t).toISOString(), bron: x.soort === 'socev' ? x.bron || null : null, socev: x.soort === 'socev' };
      const e = agendaKnoppen && agendaKnoppen[x.job_id];
      if (e && e.kanaal === kanaal) {
        // wv3828 (David 21-11 20:12, "Wat moet ik met deze enorme lijst??"): een proefvoorstel van een machinekamer-klus (proefagenda,
        // titel SOCEV PROEF) hoort nooit in Davids lijst; het blijft gewoon in het machinekamer-gesprek staan, alleen niet als Moet iets.
        if (APP_AGENDA_PROEF_RE.test(String(x.antwoord || ''))) return;
        const vorm = S.appAgendaVorm(e, nu);
        if (vorm.knoppen.some(function (k) { return k.knop === 'uitvoeren' && k.open && Date.parse(k.verloopt) > nu; })) {
          uit.push(Object.assign({ punt: 'a:' + x.job_id, soort: 'agenda', bericht: appMoetBericht(x.antwoord), afgekapt: appMoetAf(x.antwoord), agenda: vorm }, basis));
          return;
        }
      }
      if (x.vraag_hash) {
        const id = x.job_id + ':' + x.vraag_hash, r = vragen && vragen[id];
        if (!r || (r.soort && r.soort !== 'socev') || r.kanaal !== kanaal || appAntwoord(r)) return;
        if (getyptOp[kanaal + ':' + x.job_id] > t) return;   // wv4450: David antwoordde getypt met Antwoord hierop
        if (!(nu - Date.parse(r.t || x.t) < APP_VRAAG_GELDIG_MS)) return;
        const v = appVraagUit(x.antwoord);
        if (!v || v.hash !== x.vraag_hash || gekoppeld[id]) return;
        let wv = false;
        v.tekst.replace(APP_MOET_WV_RE, function (m, n) { if (t < kaartWv[n]) wv = true; return m; });   // alleen de vraagzin: een rapport noemt vaak tientallen wv-nummers
        if (wv || (x.agent_job && t < kaartJob[x.agent_job])) return;
        // wv3967 (David 22-11, vaste momenten): een vraag uit een machinekamer-klus komt pas in Voor jou na het eerstvolgende vaste moment
        // (07:15, 12:30, 17:15); in het machinekamer-gesprek staat hij meteen. Davids eigen getypte beurt (soort bericht) wacht niet.
        if (kanaal === 'machinekamer' && x.soort === 'socev' && momentSinds != null && t > momentSinds) { if (uitgesteld) uitgesteld.n++; return; }
        uit.push(Object.assign({ punt: 'v:' + id, soort: 'vraag', hash: x.vraag_hash, tekst: v.tekst, gevoelig: r.gevoelig !== false, knoppen: appVraagKnoppenVeld(r), bericht: appMoetBericht(x.antwoord), afgekapt: appMoetAf(x.antwoord),   // wv4179: knoppen
          doorbouw: (typeof S.doorbouwLuikKan === 'function' && S.doorbouwLuikKan(r, v.tekst, x.antwoord)) || undefined }, basis));   // wv3692
        return;
      }
      const dag = x.meld ? x.meld === 'dag' : x.klasse === 'dringend';
      if (kanaal === 'hoofd' && x.soort === 'socev' && dag && x.klasse !== 'stil' && x.bron !== 'briefing' && x.ok !== false && appYmd(t) === vandaag
        && !(APP_MOET_MEDEDELING[x.bron] && x.klasse !== 'dringend')   // wv4450
        && !(x.bron === 'stiltewachter-david' && appStilWeerTerug(x.antwoord, stilte, t))   // wv2317
        && !weg[x.job_id] && !(x.bron === 'facturen-bank' && factuurKlaar[x.job_id]))   // wv2560: Weg door David; factuur weer gezien
        uit.push(Object.assign({ punt: 'd:' + x.job_id, soort: 'dag', bericht: appMoetBericht(x.antwoord, APP_MOET_DAG_MAX), afgekapt: appMoetAf(x.antwoord, APP_MOET_DAG_MAX) }, basis));
    });
  });
  const rang = { dag: 0, agenda: 1, vraag: 2 };
  return uit.sort(function (p, q) { return rang[p.soort] - rang[q.soort] || q.t.localeCompare(p.t); }).slice(0, APP_MOET_MAX);
}
function appMoetBericht(t, max) { t = String(t || ''); max = max || APP_MOET_BERICHT_MAX; return t.length > max ? t.slice(0, max) + '\n\n…' : t; }
function appMoetAf(t, max) { return String(t || '').length > (max || APP_MOET_BERICHT_MAX); }
// Het app-log van de laatste 73 uur, bewaard op mtime + grootte (GET /app/voor-jou leest elke paar minuten per apparaat).
async function appMoetLog(kanaal) {
  let st;
  try { st = await fs.promises.stat(appLogPad(kanaal)); } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
  const c = (appStaat.moetLog = appStaat.moetLog || {})[kanaal];
  if (c && c.mtime === st.mtimeMs && c.size === st.size && Date.now() - c.op < 3600000) return c.items.slice();   // review #4: appGeschiedenisRuw vult en sorteert
  const grens = Date.now() - APP_VRAAG_GELDIG_MS - 3600000;
  const items = (await appLogLees(kanaal)).filter(function (x) { return Date.parse(x.t) >= grens; });
  appStaat.moetLog[kanaal] = { mtime: st.mtimeMs, size: st.size, op: Date.now(), items: items };
  return items;
}
async function appMoetIets(kaarten, nu, af, uitgesteld) {
  let per = af && af.per;   // wv1018: al gelezen door appVjAfgeleid
  if (!per) {
    per = {};
    for (const k of ['hoofd', 'machinekamer']) {
      const r = await appGeschiedenisRuw(k, appMoetLog);
      if (r.fout) throw r.fout;
      per[k] = r.items;
    }
  }
  let jobs = af && af.jobs;
  if (!jobs) { try { jobs = await appVjVraagJobs(); } catch (e) { logError('app-voor-jou', e); jobs = {}; } }   // dan zoals voor wv1004: alleen koppeling en wv-nummer
  // wv2317: stilte_state alleen lezen als er vandaag een stiltewachter-dagbericht in het hoofdkanaal staat
  const vandaag = appYmd(nu);
  const stilNodig = (per.hoofd || []).some(function (x) { return x && x.bron === 'stiltewachter-david' && appYmd(Date.parse(x.t)) === vandaag; });
  // wv2560: een dag-bericht dat David met Weg wegzette (te-lezen.json gezien, op de pod: op alle apparaten weg) en een facturen-bank-bericht
  // van vandaag waarvan niets meer speelt. Onleesbaar: niets weg (dan blijft het staan zoals voor wv2560).
  let weg = {};
  if (S.teLezenMod) { try { weg = S.appTeLezenStaat().gezien; } catch (e) { logError('te-lezen', e); weg = {}; } }
  const fb = (per.hoofd || []).filter(function (x) { return x && x.bron === 'facturen-bank' && APP_JOB_RE.test(String(x.job_id || '')) && appYmd(Date.parse(x.t)) === vandaag; });
  let factuurKlaar = null;
  try { factuurKlaar = fb.length && typeof appMoetFactuurKlaar === 'function' ? appMoetFactuurKlaar(fb) : null; } catch (e) { logError('facturen-betaalmelding-klaar', e); }
  return appMoetIetsUit(per, appVragen(), S.appAgendaKnoppen(), kaarten, nu, jobs, af && af.map, stilNodig ? await appStilteNu() : null,
    { weg: weg, factuurKlaar: factuurKlaar, momentSinds: null, uitgesteld: uitgesteld });   // wv3967; wv4471: niets wacht meer op een vast moment
}
// wv2317: stilte_state voor Moet iets, 60 s bewaard (Voor jou en de draden vragen elke paar seconden). Onleesbaar: de laatste stand
// van hooguit 10 min, anders null (dan blijft het bericht gewoon staan, zoals vóór wv2317).
async function appStilteNu() {
  const c = appStaat.stilteNu;
  if (c && Date.now() - c.op < 60000) return c.rijen;
  try {
    const r = await appN8nRijen(APP_STILTE_TABEL, null, 100);
    if (!Array.isArray(r)) throw new Error('stilte_state onleesbaar');   // review wv2317 ZOU 1: dan de oude stand (hooguit 10 min)
    appStaat.stilteNu = { op: Date.now(), goed: Date.now(), rijen: r };
  } catch (e) {
    logError('app-voor-jou', e);
    const oud = c && c.rijen && Date.now() - c.goed < 600000 ? c.rijen : null;
    appStaat.stilteNu = { op: Date.now(), goed: c ? c.goed : 0, rijen: oud };
  }
  return appStaat.stilteNu.rijen;
}
  return { appMoetBericht, appMoetIets, appMoetLog };
};
