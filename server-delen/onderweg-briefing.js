'use strict';
// server-delen/onderweg-briefing.js — uit server.js geknipt (regels 23011–23280 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BRIEFING_PUNT_ID, APP_BRIEFING_PUNT_PER_UUR, APP_JOB_RE, BP, TEL_VOORJOU_MAX, appAudit, appBriefingLaad, appBriefingPuntZet, appBriefingVaultBestaat, appGeminiStem, appKnop, appKort, appOntmasker, appRegister, appRolOk, appSbRpc, appSpreektekst, appStaat, appTeller, appVjAfgeleid, appVjGewoon, appVjOpmaakWeg, appVjPunten, appVjZichtbaar, appVoorJouKnop, appVragen, appYmd, logError, schrijfLog, telAppSessieVan, telSessieOk, telSoort, telStaat, telStuur, telViaApp, telVjKaart, telVjKaartVers, telWeiger, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu, telTikVoorstel, briefingVragenEerder, briefingAgendaDag
// ── wv4016 (Onderweg — dagbriefing als gesprek, fase 1; David Ja 22-11 22:33 met vingerafdruk, vraag-id c4d5ba57) ─────────────────
// Ontwerp: vault 01_Ontwikkeling/Onderweg - dagbriefing als gesprek (bouwplan 24-11-2026).md (Codex NO-GO, 2 MOET verwerkt: fase 2
// apart; een gesproken ja voert niets uit, alleen de tik). Toets: test/tel-poort.sh § 8y.
// 1. Vragen uit de briefing: berichtNieuw haalt het verborgen blok ```socev-autovragen eruit (briefing-punten.js autovragen); hier wordt
//    elke vraag een gewone Voor jou-besluitkaart: sleutel briefing-<dag>-<n>, kanaal hoofd (prive), waarom = Socevs uitleg, deadline = de
//    dag (vervalt aan het eind ervan: appVjZichtbaar en appVjKnopStand), herkomst {module: 'briefing', briefing: {dag, punt, gevoelig}}.
//    module = de beheerronde laat hem ongemoeid (modulekaart). Gevoelig = het strengste van Socevs label en appGevoelig (appVjKnopStand).
//    Een Ja werkt dus overal hetzelfde (app, auto): dezelfde [KNOP]-beurt met de uitleg als context.
// 2. GET /tel/uit?lijst=gesprek: de briefing van vandaag als stukken (tekst, punt, vraag direct na zijn punt) + het aantal andere open
//    hoofdkanaalvragen; lijst=gesprekstem&s=<stem> = dat stuk met de pod-stem (vooruit gemaakt, 60 echte stemaanroepen per dag).
// 3. GET /tel/uit?lijst=tik&soort=vraag|kaart&doel=<job:hash>|<kaart-id>&keuze=ja|nee[&tekst_id=]: een tik op ✓ JA / ✗ NEE in Onderweg is
//    dezelfde knopdruk als in de app (appKnop / appVoorJouKnop met een sessiekopie, via 'onderweg'), ook rijdend en zonder vingerafdruk,
//    alleen voor een NIET-gevoelige vraag of kaart (gevoelig = 409: agenda met de vingerafdruk-JA, de rest in de Socev-app). Een gesproken
//    ja is nooit een knopdruk: dat blijft een [AUTO]-beurt (en Onderweg zegt dan "tik op JA").
const BRIEFING_VJ_RE = /^briefing-(\d{4}-\d{2}-\d{2})-([1-9])$/;
const APP_GEV_RANG = { agenda: 1, versturen: 2, verwijderen: 2, publiceren: 2, geld: 3, sleutel: 3, grondwet: 4, onleesbaar: 4 };   // wv4738: publiceren, sleutel
function appGevStrengst(a, b) {
  if (!b) return a || null;
  if (!a) return b;
  return (APP_GEV_RANG[b] || 4) > (APP_GEV_RANG[a] || 4) ? b : a;
}
// { dag, punt, gevoelig (null = geen label) } of null: alleen voor een kaart met de sleutelvorm én herkomst.briefing van dezelfde dag
function appVjBriefing(p) {
  const m = BRIEFING_VJ_RE.exec(String((p && p.sleutel) || ''));
  const h = m && p.herkomst && typeof p.herkomst === 'object' && p.herkomst.briefing && typeof p.herkomst.briefing === 'object' ? p.herkomst.briefing : null;
  if (!h || h.dag !== m[1]) return null;
  const g = String(h.gevoelig || '-');
  return { dag: m[1], n: Number(m[2]), punt: typeof h.punt === 'string' && APP_BRIEFING_PUNT_ID.test(h.punt) ? h.punt : null,
    gevoelig: g === '-' ? null : ['agenda', 'versturen', 'geld'].indexOf(g) >= 0 ? g : 'versturen' };
}
function appVjBriefingVerlopen(p, vandaag) { const b = appVjBriefing(p); return !!(b && b.dag < vandaag); }
function appVjBriefingContext(p) {
  const b = appVjBriefing(p);
  if (!b) return '';
  // wv4260: is de kaart ingekort (titel > 90 of waarom > 400), dan de volle vraag en uitleg uit herkomst.briefing
  const hb = p.herkomst.briefing;
  const vol = typeof hb.uitleg === 'string' ? (typeof hb.vraag === 'string' ? 'Volledige vraag: ' + hb.vraag + ' ' : '') + hb.uitleg : String(p.waarom || '');
  const w = appOntmasker(appVjOpmaakWeg(vol), 'kaart');
  // Codex MOET 1 (ronde 1): de vraag is de opdracht, de uitleg alleen toelichting; een waarde (bedrag, datum, ontvanger) uit de uitleg geldt
  // niet als bevestigd, en alles wat gevoelig is loopt langs de gewone sloten (concept in plaats van versturen, Poortwachter, geen betaling)
  return '\n(Deze vraag stelde je zelf in je ochtendbriefing van ' + b.dag + ' (verborgen blok socev-autovragen). Je uitleg op de kaart, die David ook hoorde: ' + JSON.stringify(appKort(w, 900)) +
    '. De Ja geldt voor de vraag zoals hij er staat; de uitleg is toelichting. Bij Ja doe je wat de vraag zegt, binnen wat je in die uitleg beloofde en nooit meer; ' +
    'een bedrag, datum, tijd of ontvanger uit de uitleg geldt niet als door David gecontroleerd: controleer hem zelf tegen de bron voor je iets doet, en twijfel = eerst vragen. ' +
    'Versturen blijft een concept, een agendawijziging gaat langs de Poortwachter, betalen doe je nooit. Bij Nee doe je niets en zeg je dat in één zin.)';
}
// Na een geslaagd briefingbericht: de vragen als kaarten (idempotent op sleutel), oude briefingvragen op vervallen, en de stem vooruit.
async function briefingAutovragenZet(av, tekst, dag) {
  if (!(await appRolOk())) return { gezet: 0, reden: 'reserve' };
  let model = null;
  try { model = BP.punten(tekst, dag, { bestaat: appBriefingVaultBestaat }); } catch (e) { logError('briefing-autovragen', e); }
  let gezet = 0, fouten = 0, vervallen = 0, herhaald = 0, eerder = [];
  // wv5186: een vraag die David in de laatste 14 dagen al beantwoordde wordt niet opnieuw een kaart; lezen mislukt = gewoon vragen
  try { if (av.vragen.length) eerder = await S.briefingVragenEerder(); } catch (e) { logError('briefing-autovragen', e); }
  for (let i = 0; i < av.vragen.length && i < BP.AV_MAX; i++) {
    const v = av.vragen[i];
    if (BP.alGevraagd(v.vraag, eerder)) { herhaald++; continue; }   // het nummer (i) blijft staan: een beantwoorde kaart van vandaag wordt zo nooit overschreven
    // wv5302: bij een agendavraag staat vooraan wat er die dag al in de agenda staat; niet te lezen = de vraag zoals hij was
    let uitleg = v.uitleg;
    try {
      const d = /agenda/i.test(v.vraag) && S.briefingAgendaDag ? BP.vraagDatum(v.vraag, dag) : null;
      const al = d ? BP.agendaStaatAl(v.vraag, await S.briefingAgendaDag(d)) : null;
      if (al) uitleg = al + ' ' + uitleg;
    } catch (e) { logError('briefing-autovragen', e); }
    // wv4260: titel <= 90 en waarom <= 400 (databankgrenzen); een ingekorte titel krijgt de volle vraag vooraan in waarom én in herkomst
    const kt = BP.kaartVanVraag(v.vraag, uitleg);
    const hb = { dag: dag, punt: model ? BP.puntBij(model, v.punt) : null, gevoelig: v.gevoelig };
    if (kt.kort) hb.vraag = v.vraag;
    if (kt.waarom.indexOf(uitleg) < 0) hb.uitleg = uitleg;   // Codex MOET 2: de ingekorte uitleg niet kwijt (Ja-context, Onderweg)
    const p = { sleutel: 'briefing-' + dag + '-' + (i + 1), soort: 'besluit', titel: kt.titel, waarom: kt.waarom, stappen: [], deadline: dag, waar: 'overal', prive: true,
      herkomst: { module: 'briefing', briefing: hb } };
    try { const r = await appSbRpc('mk_voor_jou_zet', { p: p }); if (r && r.sleutel) gezet++; else fouten++; }
    catch (e) {
      fouten++; logError('briefing-autovragen', e);
      if (typeof schrijfLog === 'function') schrijfLog(S.nu() + ' briefing-autovragen-fout ' + velden({ n: i + 1, titel: kt.titel.length, waarom: kt.waarom.length, fout: String((e && e.message) || e).slice(0, 120) }));
    }
  }
  appStaat.vjCache = null;
  try {
    for (const p of await appVjPunten()) {
      const b = appVjBriefing(p);
      if (!b) continue;   // wv4260: geen briefingkaart (gaf elke ochtend een TypeError, waardoor oude briefingvragen nooit vervielen)
      // eerdere dag, of (Codex ZOU 1) een vervangende briefing van vandaag met minder vragen: de overtollige van vandaag ook dicht
      const weg = b.dag < dag || (b.dag === dag && b.n > Math.min(av.vragen.length, BP.AV_MAX));
      if (!weg || (p.status !== 'open' && p.status !== 'later')) continue;
      const r = await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'vervallen', p_door: 'agent', p_later_tot: null,
        p_bewijs: b.dag < dag ? 'vraag uit de ochtendbriefing van ' + b.dag + '; vervalt aan het eind van die dag' : 'niet meer in de nieuwe ochtendbriefing van ' + b.dag, p_reden: 'wv4016 briefingvraag einde dag' });
      if (r && r.ok === true) vervallen++;
    }
  } catch (e) { logError('briefing-autovragen', e); }
  appStaat.vjCache = null;
  if (typeof schrijfLog === 'function') schrijfLog(S.nu() + ' briefing-autovragen ' + velden({ dag: dag, vragen: av.vragen.length, gezet: gezet, herhaald: herhaald, fouten: fouten + av.fouten.length, vervallen: vervallen }));
  setTimeout(function () { telGesprekVooruit().catch(function (e) { logError('tel-gesprek', e); }); }, 2000);
  return { gezet: gezet, fouten: fouten, vervallen: vervallen, herhaald: herhaald };
}

const TEL_GESPREK_PER_UUR = 60;
const TEL_GESPREKSTEM_PER_DAG = 60;   // ± 15-20 stukken per briefing ± $0,002 per stuk; hooguit ± $0,12 per dag (vooruit + op verzoek)
const TEL_TIK_PER_UUR = 60;
appStaat.tellers['tel-gesprek'] = []; appStaat.tellers['tel-gesprekstem'] = []; appStaat.tellers['tel-tik'] = [];
telStaat.gesprek = { dag: null, wav: {}, bezig: {} };
// De stukken van vandaag (null = geen briefing van vandaag of geen punten: Onderweg speelt dan de mp3). Leest de kaarten vers.
async function telGesprekStukken() {
  const b = await appBriefingLaad();
  const vandaag = appYmd(Date.now());
  if (!b || b.dag !== vandaag || !b.p || !BP || typeof BP.gesprek !== 'function') return null;
  let punten = [];
  try { punten = await appVjPunten(); } catch (e) { logError('tel-gesprek', e); punten = []; }
  let afMap = {};
  try { afMap = (await appVjAfgeleid(punten, Date.now())).map || {}; } catch (e) { logError('tel-gesprek', e); }
  const vragen = [], kaarten = {};
  for (const p of punten) {
    const bv = appVjBriefing(p);
    if (!bv || bv.dag !== vandaag || p.soort !== 'besluit' || (p.status !== 'open' && p.status !== 'later')) continue;
    let k = null;
    try { k = await telVjKaart(p, afMap); } catch (e) { logError('tel-gesprek', e); }
    if (!k) continue;   // al beantwoord of geen knop: niet meer vragen
    kaarten[p.id] = k;
    // wv4260: ingekorte titel → de volle vraag uit herkomst gesproken, en uit de uitleg weggelaten (die begint dan met dezelfde vraag)
    const hv = typeof p.herkomst.briefing.vraag === 'string' ? appKort(appVjGewoon(appVjOpmaakWeg(p.herkomst.briefing.vraag)), 600) : null;
    let uitleg = k.waarom || '';
    if (typeof p.herkomst.briefing.uitleg === 'string') uitleg = appKort(appVjGewoon(appVjOpmaakWeg(p.herkomst.briefing.uitleg)), 900);
    else if (hv && uitleg.indexOf(hv) === 0) uitleg = uitleg.slice(hv.length).trim();
    vragen.push({ n: bv.n, punt_id: bv.punt, vraag: hv || k.vraag || k.titel, uitleg: uitleg, kaart_id: p.id });
  }
  vragen.sort(function (x, y) { return x.n - y.n; });
  const stukken = BP.gesprek(b.p, vragen, { dag: b.dag, spreek: appSpreektekst, kaart: function (v) { const k = kaarten[v.kaart_id]; return k ? { id: k.id, tekst_id: k.tekst_id, gevoelig: k.gevoelig, reden: k.reden } : null; } });
  if (!stukken || !stukken.some(function (s) { return s.soort === 'punt'; })) return null;
  // andere open vragen in het hoofdkanaal (niet die van deze briefing): "Er liggen nog n vragen van eerder"
  let nog = 0;
  for (const p of punten) {
    if (nog >= TEL_VOORJOU_MAX || !p || p.soort !== 'besluit' || appVjBriefing(p) || !appVjZichtbaar(p, vandaag)) continue;
    try { const k = await telVjKaart(p, afMap); if (k && k.kanaal === 'hoofd') nog++; } catch (e) { logError('tel-gesprek', e); }
  }
  return { dag: b.dag, job_id: b.job_id, stukken: stukken, nog: nog };
}
async function telGesprekWav(tekst, sl) {
  const g = telStaat.gesprek, dag = appYmd(Date.now());
  if (g.dag !== dag) { g.dag = dag; g.wav = {}; g.bezig = {}; }
  if (g.wav[sl]) return g.wav[sl];
  if (g.bezig[sl]) return g.bezig[sl];
  if (!process.env.GEMINI_API_KEY_AUTO) throw Object.assign(new Error('geen gemini-sleutel'), { code: 'sleutel' });
  if (!appTeller('tel-gesprekstem', TEL_GESPREKSTEM_PER_DAG, 86400000)) throw Object.assign(new Error('plafond'), { code: 'plafond' });
  const p = (async function () {
    let tm = null;
    try {
      const wav = await Promise.race([appGeminiStem(tekst, {}), new Promise(function (_, nee) { tm = setTimeout(function () { nee(Object.assign(new Error('duurde te lang'), { traag: true })); }, 45000); })]);
      if (g.dag === dag) g.wav[sl] = wav;
      return wav;
    } finally { clearTimeout(tm); delete g.bezig[sl]; }
  })();
  g.bezig[sl] = p;
  return p;
}
// Vooruit: alle stukken van vandaag na elkaar inspreken (één tegelijk; bij het plafond of zonder sleutel stoppen).
let telGesprekVooruitBezig = null;
function telGesprekVooruit() {
  if (telGesprekVooruitBezig) return telGesprekVooruitBezig;
  telGesprekVooruitBezig = (async function () {
    const g = await telGesprekStukken();
    if (!g) return 0;
    let n = 0;
    for (const s of g.stukken) {
      if (telStaat.gesprek.dag === g.dag && telStaat.gesprek.wav[s.stem]) continue;
      try { await telGesprekWav(s.spreek, s.stem); n++; } catch (e) { if (e && (e.code === 'plafond' || e.code === 'sleutel')) break; if (!(e && e.traag)) logError('tel-gesprek', e); }
    }
    return n;
  })().finally(function () { telGesprekVooruitBezig = null; });
  return telGesprekVooruitBezig;
}
async function telGesprekRoute(req, res, t) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'gesprek: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (gesprek)');
  if (!appTeller('tel-gesprek', TEL_GESPREK_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens gesprek');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (gesprek)');
  let g;
  try { g = await telGesprekStukken(); } catch (e) { logError('tel-gesprek', e); return telWeiger(res, 503, 'de briefing is nu niet te lezen', 'gesprek lezen'); }
  if (!g) { res._tel.reden = 'gesprek geen'; return telStuur(res, 200, { ok: true, gesprek: null }); }
  const klaar = telStaat.gesprek.dag === g.dag ? telStaat.gesprek.wav : {};
  const uit = g.stukken.map(function (s) {
    return { i: s.i, soort: s.soort, tekst: s.tekst, uitleg: s.uitleg || undefined, punt_id: s.punt_id || undefined, rubriek: s.rubriek || undefined, stem: s.stem, klaar: !!klaar[s.stem],
      kaart: s.kaart || undefined };
  });
  res._tel.reden = 'gesprek ' + uit.length + ' stukken, ' + uit.filter(function (s) { return s.soort === 'vraag'; }).length + ' vragen';
  telStuur(res, 200, { ok: true, gesprek: { dag: g.dag, stukken: uit, nog: g.nog } });
  if (uit.some(function (s) { return !s.klaar; })) telGesprekVooruit().catch(function (e) { logError('tel-gesprek', e); });
}
async function telGesprekStem(req, res, t, sl) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'gesprekstem: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (gesprekstem)');
  if (!/^[a-f0-9]{12}$/.test(sl)) return telWeiger(res, 400, 'ongeldig stuk', 'gesprekstem s');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (gesprekstem)');
  let wav = telStaat.gesprek.dag === appYmd(Date.now()) ? telStaat.gesprek.wav[sl] : null;
  if (!wav) {
    let g;
    try { g = await telGesprekStukken(); } catch (e) { logError('tel-gesprek', e); return telWeiger(res, 503, 'de briefing is nu niet te lezen', 'gesprekstem lezen'); }
    const s = g && g.stukken.find(function (x) { return x.stem === sl; });
    if (!s) return telWeiger(res, 404, 'dit stuk staat niet (meer) in de briefing', 'gesprekstem weg');
    try { wav = await telGesprekWav(s.spreek, sl); } catch (e) {
      if (e && e.code === 'plafond') return telWeiger(res, 429, 'genoeg voorgelezen voor vandaag', 'grens gesprekstem dag');
      if (e && e.code === 'sleutel') return telWeiger(res, 503, 'voorlezen staat nu niet aan op de pod', 'geen gemini-sleutel');
      if (!(e && e.traag)) logError('tel-gesprek', e);
      return telWeiger(res, 503, 'inspreken lukte niet', 'gesprekstem gemini');
    }
  }
  res._tel.reden = 'gesprekstem'; res._tel.stil = true;   // ± 15 per briefing: alleen weigeringen in het auditlog (de lijst-regel telt het gebruik)
  if (res.headersSent) return;
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
  res.end(wav);
}
// 3. De tik. Zelfde sessiekopie als de vingerafdruk-JA (wv3976: geen app-sessie nodig), maar zonder verse vingerafdruk: appKnop eist die
// bij elke gevoelige Ja zelf nog eens (403 vers_nodig), dus een gevoelige vraag kan hier nooit doorkomen, ook niet als de toets hieronder mist.
async function telTikRoute(req, res, t, q) {
  if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'tik: geen onderweg-sleutel');
  if (!telSessieOk(t)) return telWeiger(res, 423, 'open eerst even de Socev-app', 'geen app-sessie (tik)');
  if (!appTeller('tel-tik', TEL_TIK_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens tik');
  const soort = String(q.get('soort') || ''), doel = String(q.get('doel') || ''), keuze = String(q.get('keuze') || ''), tid = String(q.get('tekst_id') || '');
  if (['ja', 'nee'].indexOf(keuze) < 0) return telWeiger(res, 400, 'ongeldige tik', 'tik keuze');
  if (soort === 'voorstel') { if (!APP_JOB_RE.test(doel)) return telWeiger(res, 400, 'ongeldige tik', 'tik doel'); }   // wv4017
  else if (soort === 'vraag') { if (!/^[a-f0-9]{16}:[a-f0-9]{8}$/.test(doel)) return telWeiger(res, 400, 'ongeldige tik', 'tik doel'); }
  else if (soort === 'kaart') { if (!/^[1-9]\d{0,8}$/.test(doel) || !/^[a-f0-9]{8}$/.test(tid)) return telWeiger(res, 400, 'ongeldige tik', 'tik kaart'); }
  else return telWeiger(res, 400, 'ongeldige tik', 'tik soort');
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (tik)');
  let reg, a;
  try { reg = appRegister(); } catch (e) { logError('app-register', e); return telWeiger(res, 503, 'apparaatregister onleesbaar; vraag de machinekamer', 'tik register'); }
  a = reg.apparaten.find(function (x) { return x && x.id === t.app_apparaat && x.actief && x.credential && x.credential.id; });
  if (!a) return telWeiger(res, 409, 'je telefoon is in de Socev-app niet meer gekoppeld; bevestig in de app', 'tik: app-apparaat');
  const sEcht = telAppSessieVan(t) || { apparaat: a.id, credential: a.credential.id, start: Date.now(), vers_tot: 0, tot: Date.now() + 60000, binding: null };
  const sKopie = Object.assign({}, sEcht, { credential: a.credential.id, vers_tot: 0, onderweg: t.id, onderweg_tik: true });
  if (soort === 'voorstel') return S.telTikVoorstel(req, res, t, q, a, sEcht, keuze);   // wv4017: ✅/❌ van een agenda- of sms-voorstel
  const gevZin = function (r) { return r === 'agenda' ? 'dit bevestig je met je vingerafdruk als je stilstaat' : 'dit bevestig je in de Socev-app' + (r ? ' (' + r + ')' : ''); };
  let u2;
  if (soort === 'vraag') {
    let rij;
    try { rij = appVragen()[doel]; } catch (e) { logError('app-vragen', e); return telWeiger(res, 503, 'vragenregister onleesbaar; vraag de machinekamer', 'tik vragen'); }
    if (!rij) return telWeiger(res, 404, 'deze vraag ken ik niet (meer)', 'tik: onbekende vraag');
    if (rij.kanaal !== 'hoofd') return telWeiger(res, 409, 'deze vraag bevestig je in de Socev-app', 'tik: kanaal ' + rij.kanaal);
    if (keuze === 'ja' && rij.gevoelig !== false) { res._tel.reden = 'tik: gevoelig ' + (rij.gevoelig_reden || '?'); return telStuur(res, 409, { ok: false, fout: gevZin(rij.gevoelig_reden), gevoelig: rij.gevoelig_reden || 'onbekend' }); }
    u2 = await telViaApp(appKnop, [req, reg, a, sKopie, { job_id: doel.split(':')[0], vraag_hash: doel.split(':')[1], keuze: keuze }]);
    appAudit({ route: '/app/knop', m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: 'tik via onderweg ' + t.id + ': ' + (u2.reden || '') });
  } else {
    let k;
    try { k = await telVjKaartVers(Number(doel)); } catch (e) { logError('tel-tik', e); return telWeiger(res, 503, 'de lijst is nu niet te lezen', 'tik lezen'); }
    if (!k) return telWeiger(res, 409, 'deze kaart staat niet meer open of heeft geen knop', 'tik kaart weg #' + doel);
    if (k.tekst_id !== tid) return telWeiger(res, 409, 'de vraag is intussen veranderd', 'tik tekst gewijzigd #' + doel);
    if (keuze === 'ja' && k.gevoelig) { res._tel.reden = 'tik: kaart gevoelig ' + (k.reden || '?'); return telStuur(res, 409, { ok: false, fout: gevZin(k.reden), gevoelig: k.reden || 'onbekend' }); }
    u2 = await telViaApp(appVoorJouKnop, [req, reg, a, sKopie, { id: k.id, keuze: keuze, tekst_id: tid }]);
    appAudit({ route: '/app/voor-jou/knop', m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: 'tik via onderweg ' + t.id + ': ' + (u2.reden || '') });
  }
  const ok = u2.status === 200 && u2.j.ok === true;
  const fout = ok ? undefined : u2.j.vers_nodig ? 'dit bevestig je in de Socev-app' : u2.j.tekst_gewijzigd ? 'de vraag is veranderd; lees hem opnieuw' : String(u2.j.fout || 'lukte niet').slice(0, 160);
  res._tel.reden = 'tik ' + soort + ' ' + keuze + ' -> ' + u2.status;
  telStuur(res, ok ? 200 : (u2.status >= 400 ? u2.status : 409), { ok: ok, fout: fout, in_rij: u2.j.in_rij || undefined, beantwoord: ok ? keuze : undefined });
}
// 🎤 Reageer (kop X-Tel-Bij): "gedaan"/"klopt niet" bij een punt = de punt-stand (wv3685) zonder Socev-beurt; een kort gesproken "ja" op een
// vraag voert niets uit (Codex MOET 2): 409 tik_ja, Onderweg zegt "Tik op JA". Al het andere = een gewone [AUTO]-beurt met het stuk als context.
// Is het stuk er niet meer (nieuwe dag, vervangen briefing): gewone beurt zonder context.
const TEL_GEDAAN_RE = /^\s*(?:dat is |is |al )?gedaan\s*[.!]?\s*$/i;
const TEL_KLOPTNIET_RE = /^\s*(?:dat |het )?klopt niet\s*[.!]?\s*$/i;
const TEL_KORTJA_RE = /^\s*(?:ja|jawel|ja graag|graag|ja,? doe maar|doe maar|doe dat maar|ja hoor|prima|ja,? prima|ok[eé]?|okay|akkoord|ja,? (?:dat is |is )?goed|is goed|ja,? graag)\s*[.!]?\s*$/i;
async function telBijVoor(t, tekst, bij) {
  let g = null;
  try { g = await telGesprekStukken(); } catch (e) { logError('tel-gesprek', e); }
  const s = g && g.stukken.find(function (x) { return x.stem === bij; });
  if (!s) return { extra: '' };
  if (s.soort === 'vraag' && TEL_KORTJA_RE.test(tekst)) return { klaar: true, status: 409, body: { ok: false, tik_ja: true, fout: 'Tik op JA om het te doen' }, reden: 'bij: gesproken ja (geen knopdruk)' };
  const stand = s.soort === 'punt' && s.punt_id ? (TEL_GEDAAN_RE.test(tekst) ? 'gedaan' : TEL_KLOPTNIET_RE.test(tekst) ? 'klopt_niet' : null) : null;
  if (stand) {   // Codex MOET (ronde 3): een herkend "gedaan"/"klopt niet" valt nooit stil door naar een beurt; lukt het niet, dan zegt hij dat
    let b = null, punt = null;
    try { b = await appBriefingLaad(); punt = b && b.p ? b.p.punten.find(function (x) { return x.id === s.punt_id; }) : null; } catch (e) { logError('briefing-punten', e); }
    if (!punt) return { klaar: true, status: 409, body: { ok: false, fout: 'dit punt staat niet meer in de briefing van vandaag' }, reden: 'bij: punt weg' };
    if (!appTeller('briefingpunt', APP_BRIEFING_PUNT_PER_UUR, 3600000)) return { klaar: true, status: 429, body: { ok: false, fout: 'te vaak dit uur; tik het straks in de app' }, reden: 'bij: grens briefing-punt' };
    try { await appBriefingPuntZet(b.dag, punt, stand); }
    catch (e) { logError('briefing-punten', e); return { klaar: true, status: 500, body: { ok: false, fout: 'opslaan lukte niet; tik het in de app' }, reden: 'bij: punt opslaan mislukt' }; }
    return { klaar: true, status: 200, body: { ok: true, stand: stand, zin: stand === 'gedaan' ? 'Genoteerd: gedaan.' : 'Genoteerd: klopt niet.' }, reden: 'bij: punt ' + stand };
  }
  const wat = s.soort === 'vraag' ? 'de vraag die je in je ochtendbriefing stelde' : 'dit stuk uit je ochtendbriefing van vandaag';
  const inhoud = s.soort === 'vraag' ? s.tekst + ' (' + (s.uitleg || '') + ')' : s.tekst;
  return { extra: '\n(In de auto reageert David hiermee op ' + wat + ': ' + JSON.stringify(appKort(appOntmasker(inhoud, 'briefing'), 1500)) + '. Een gesproken beurt is nooit een knopdruk.)' };
}
// ── einde wv4016 ──
  return { TEL_TIK_PER_UUR, appGevStrengst, appVjBriefing, appVjBriefingContext, appVjBriefingVerlopen, briefingAutovragenZet, telBijVoor, telGesprekRoute, telGesprekStem, telTikRoute };
};
