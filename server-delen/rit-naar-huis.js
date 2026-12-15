'use strict';
// server-delen/rit-naar-huis.js — uit server.js geknipt (regels 20683–20875 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, TEL_VOORJOU_MAX, appAudit, appGevoelig, appKort, appLeesStreng, appRegister, appRolOk, appSchrijfJson, appSha, appStaat, appTeller, appVjAfgeleid, appVjGewoon, appVjOpmaakWeg, appVjPunten, appVjSeintTik, appVjZichtbaar, appVoorJouKeuze, appVoorJouKnop, appYmd, crypto, logError, path, telAudio, telAudit, telGeldig, telRegister, telRij, telRijBewaar, telRitLaad, telSoort, telStaat, telStuur, telUit, telWeiger, telWek, vjMoment } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): TEL_PLEK_MAX_MS, appActieRoute, appNuRitActies, appNuVerzamel, eindjesSql, telAppSessieVan, telViaApp, telVjKaart, telVjKaartVers
// ── wv4739 (systeemreview 8-12, keuze 2 = K2; David koos 9-12-2026 08:18 "in de auto naar huis"): Voor jou in de auto naar huis ──────
// Ontwerp, meting en review: mk-scripts/systeemreview-0812/bouw/k2/. Pure kant + dagbestand: rit-ronde.js. Hier de haken:
//   telRitRondeLus  (/tel-lus, Onderweg): versie van vandaag vastleggen; bij plek=Auto het aanbod wegen (één item 'zelf' met rit_ronde,
//                   zoals het ochtendaanbod; tik in Onderweg 6.8 = de Voor jou-ronde; nooit vanzelf voorlezen)
//   telDoenKaart    een doe-kaart zoals Onderweg hem krijgt (GEDAAN | LATER; gevoelig = alleen noemen, "bevestig je in de app")
//   telKaartWoord   ja/nee/gedaan uit de auto (tik: lijst=woord; stem: X-Tel-Kaart op /tel/beurt) = precies de app-knop via telViaApp
//                   (appVoorJouKnop / appVoorJouKeuze met tekst_id, Codex MOET 1); later/herhaal = alleen een antwoord terug
//   telRitSeintjeOverslaan / telRitTerugvalTik  het 17:15-seintje vervalt bij een vast te stellen rit; terugval om 20:00
// Toets: test/rit-ronde.test.js (puur) en test/tel-poort.sh § 8k2.
const ritRonde = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'rit-ronde.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('rit-ronde', e); return null; } })();
const TEL_RIT_RONDE = path.join(APP_DATA, 'rit-ronde.json');
const ritRondeBestand = ritRonde ? ritRonde.maak({
  lees: function () { try { return appLeesStreng(TEL_RIT_RONDE, { versie: 1, dagen: {} }); } catch (e) { logError('rit-ronde', e); return null; } },   // onleesbaar = niets (fail-closed)
  schrijf: function (j) { appSchrijfJson(TEL_RIT_RONDE, j); }
}) : null;
const TEL_KAARTWOORD_PER_UUR = 60;
const TEL_RIT_ELKE_MS = 30 * 1000;
appStaat.tellers['tel-kaartwoord'] = [];
telStaat.ritAfweging = {};

// Een doe-kaart (soort doen) zoals Onderweg hem krijgt; null = hoort niet in de auto (dicht, onzichtbaar, per vraag)
function telDoenKaart(p) {
  if (!p || p.soort !== 'doen' || p.status !== 'open' || !appVjZichtbaar(p, appYmd(Date.now()))) return null;
  const titel = appKort(appVjGewoon(appVjOpmaakWeg(p.titel)), 160), waarom = p.waarom ? appKort(appVjGewoon(appVjOpmaakWeg(p.waarom)), 900) : null;
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const vw = p.voorwaarde && typeof p.voorwaarde === 'object' ? p.voorwaarde : null;
  let gev = appGevoelig(titel + (waarom ? '\n' + waarom : ''));
  if (gev === null && h.grondwet === true) gev = 'grondwet';
  if (gev === null && ((vw && vw.veld === 'sleutel') || /sleutel/i.test(String(p.doel || h.doel || '')))) gev = 'sleutels';
  return { id: p.id, soort: 'doen', titel: titel, vraag: null, voorstel: null, deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(p.deadline || '')) ? p.deadline : null,
    tekst_id: appSha(String(p.titel || '') + '\n' + String(p.waarom || '')).slice(0, 8), waarom: waarom, gevoelig: gev !== null, reden: gev, kanaal: null };
}
// wv4793: een route- of belpunt uit het actielijstje (nu-pagina appNuRitActies) als doe-kaart voor de rit-ronde. tekst_id over de hele regel
// (een gewijzigde regel = 409, zoals bij een kaart); gevoelig zoals een doe-kaart (alleen noemen, bevestigen in de app).
function telActieKaart(x) {
  if (!x || !Number.isInteger(x.id) || !x.titel) return null;
  const titel = appKort(appVjGewoon(appVjOpmaakWeg(x.titel)), 160);
  const gev = appGevoelig(titel);
  return { id: x.id, soort: 'doen', titel: titel, vraag: null, voorstel: null, deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(x.deadline || '')) ? x.deadline : null,
    tekst_id: appSha('actie\n' + x.datum + '\n' + x.positie + '\n' + x.regel).slice(0, 8), waarom: x.entiteit ? 'Uit je actielijstje, ' + x.entiteit + '.' : 'Uit je actielijstje.',
    gevoelig: gev !== null, reden: gev, kanaal: null, actie: true };
}
async function telActieKaartVers(id) {
  if (typeof S.appNuRitActies !== 'function' || !(id >= 900000000)) return null;
  const acties = await S.appNuRitActies();
  const x = (acties || []).find(function (a) { return a.id === id; });
  return x ? { kaart: telActieKaart(x), actie: x } : null;
}
async function telDoenKaartVers(id) {
  appStaat.vjCache = null;
  const punten = await appVjPunten();
  return telDoenKaart(punten.find(function (x) { return x && x.id === id; }));
}
// Hoeveel kaarten kan hij in de auto afhandelen (niet gevoelig, Ja/Nee met knop of doe-kaart)?
async function telRitKaartenN() {
  const punten = await appVjPunten();
  let afMap = {};
  try { afMap = (await appVjAfgeleid(punten, Date.now())).map || {}; } catch (e) { logError('rit-ronde', e); }
  const vandaag = appYmd(Date.now());
  let n = 0;
  for (const p of punten) {
    if (n >= TEL_VOORJOU_MAX) break;
    if (!p || !appVjZichtbaar(p, vandaag)) continue;
    let k = null;
    try { k = p.soort === 'doen' ? telDoenKaart(p) : p.soort === 'besluit' ? await S.telVjKaart(p, afMap) : null; } catch (e) { continue; }
    if (k && !k.gevoelig) n++;
  }
  // wv4793: + de route- en belpunten uit het actielijstje (die leest de ronde ook voor)
  if (typeof S.appNuRitActies === 'function') {
    try { (await S.appNuRitActies() || []).forEach(function (x) { const k = telActieKaart(x); if (k && !k.gevoelig) n++; }); } catch (e) { logError('rit-ronde', e); }
  }
  return n;
}
// De laatste locatiemelding op of vóór t (ms): {klasse, gemeten}
async function telRitLocatie(t) {
  const iso = new Date(t).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)) return null;
  const r = await S.eindjesSql("select klasse, gemeten from secondbrain.locatie where gemeten <= '" + iso + "'::timestamptz and gemeten > '" + iso + "'::timestamptz - interval '3 hours' order by gemeten desc limit 1");
  const x = r && r[0];
  return x ? { klasse: String(x.klasse || ''), gemeten: Date.parse(x.gemeten) } : null;
}
function telRitNuMs() { return Date.now(); }   // tel-poort § 8k2 zet de klok vast
// wv4835 (David 15-12-2026, "Ja, en bouw door"): bij vertrek van de praktijk leest Onderweg de onderweg-punten meteen voor (één gewoon
// gesproken item, elke Onderweg-versie; geen tik, geen melding). Vervangt het aanbod met tik van wv4739 (eiste 6.8, kwam nooit).
// De punten: nu-blok.ritPunten over dezelfde lijst als de pagina Nu (lijstje + open kaarten). Vastleggen vóór de rij, zoals het aanbod.
const nuBlokMod = (function () { try { if (typeof __dirname !== 'string') return null; return require(path.join(__dirname, 'nu-blok.js')); } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) logError('rit-ronde', e); return null; } })();
async function telRitPuntenBron(nu) { return S.appNuVerzamel(nu, null); }   // tel-poort § 8k2 vervangt deze regel
async function telRitVertrekRijen(nu) {
  const tot = new Date(nu + ritRonde.LOC_NA_MS).toISOString(), van = new Date(nu - ritRonde.VERTREK_MS).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(tot) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(van)) return [];
  const r = await S.eindjesSql("select klasse, status, gemeten from secondbrain.locatie where gemeten <= '" + tot + "'::timestamptz and gemeten > '" + van + "'::timestamptz order by gemeten desc limit 40");
  return (r || []).map(function (x) { return { klasse: String(x.klasse || ''), status: String(x.status || ''), gemeten: Date.parse(x.gemeten) }; });
}
async function telRitRondeLus(t, q) {
  if (!ritRonde || !ritRondeBestand || !ritRonde.magVoorlezen || !nuBlokMod) return null;
  const v = /^[0-9]{1,3}$/.test(String(q.get('v') || '')) ? Number(q.get('v')) : null;
  if (v) ritRondeBestand.versie(v);
  if (!(q.has('plek') && telStaat.plek[t.id] && telStaat.plek[t.id].auto)) return null;
  const nu = telRitNuMs(), dagNu = ritRonde.klok(nu).ymd;
  if (telUit() || telStaat.gestopt || telStaat.ritLoopt || Date.now() - (telStaat.ritAfweging[t.id] || 0) < TEL_RIT_ELKE_MS) return null;
  telStaat.ritAfweging[t.id] = Date.now();
  const voor = ritRonde.magVoorlezen({ nu: nu, uit: ritRondeBestand.uit(), vertrek: nu, dag: ritRondeBestand.dag(dagNu) || {}, n: 1 });   // eerst zonder databank
  if (!voor.ja) return null;
  telStaat.ritLoopt = true;
  try {
    const o = telRitLaad().open;
    let vertrek = null;
    try {
      const rijen = await telRitVertrekRijen(nu);
      const lb = o && Number.isFinite(o.begin) && !rijen.some(function (x) { return x.klasse === 'werk' && x.status === 'Autorijden'; }) ? await telRitLocatie(o.begin + ritRonde.LOC_NA_MS) : null;
      vertrek = ritRonde.vertrekUit(rijen, nu, o ? { begin: o.begin } : null, lb);
    } catch (e) { logError('rit-ronde', e); return null; }
    if (vertrek == null) return null;
    let titels = [];
    try {
      const vz = await telRitPuntenBron(nu);
      titels = nuBlokMod.ritPunten(vz && vz.alle, vz && vz.vandaag).map(function (p) { return appKort(appVjGewoon(appVjOpmaakWeg(p.titel)), 200); }).filter(Boolean);
    } catch (e) { logError('rit-ronde', e); return null; }
    const nu2 = telRitNuMs();
    const a = ritRonde.magVoorlezen({ nu: nu2, uit: ritRondeBestand.uit(), vertrek: vertrek, dag: ritRondeBestand.dag(dagNu) || {}, n: titels.length });
    if (!a.ja) { telAudit({ route: 'rit-ronde', m: '-', status: 200, apparaat: t.id, reden: 'voorlezen niet: ' + a.reden }); return null; }
    const p = telStaat.plek[t.id];
    if (!p || !p.auto || Date.now() - p.t > S.TEL_PLEK_MAX_MS) return null;
    const tekst = ritRonde.voorleesTekst(titels);
    if (!tekst) return null;
    // eerst vastleggen, dan pas in de rij: na een herstart nooit een tweede keer
    const d = ritRondeBestand.werk(dagNu, function (x) { x.voorgelezen = (Array.isArray(x.voorgelezen) ? x.voorgelezen : []).concat({ t: new Date(nu2).toISOString(), vertrek: new Date(vertrek).toISOString(), n: titels.length }); return true; });
    if (!d) return null;
    const tx = Date.now();
    const x = { id: crypto.randomBytes(8).toString('hex'), apparaat: t.id, soort: 'zelf', rit_voorlees: dagNu, spreek: tekst, rest: false,
      t_start: tx, t_klaar: tx, tot: tx + ritRonde.VOORLEES_TTL_MS, k_gelogd: 'nvt' };
    telRij().push(x);
    telRijBewaar();
    telAudit({ route: 'rit-ronde', m: '-', status: 200, apparaat: t.id, reden: 'voorlezen ' + titels.length + ' punten' });
    telWek(t.id);
    const au = telAudio(x, 1); if (au) au.catch(function () {});   // het eerste deel alvast maken
    return x;
  } finally { telStaat.ritLoopt = false; }
}
function telRitGetikt(x) {
  if (!ritRondeBestand) return;
  if (x.rit_voorlees) {   // wv4835: het voorleesitem is helemaal gespeeld
    ritRondeBestand.werk(x.rit_voorlees, function (d) { const l = Array.isArray(d.voorgelezen) ? d.voorgelezen : []; const y = l[l.length - 1]; if (!y || y.gespeeld) return false; y.gespeeld = new Date().toISOString(); return true; });
    telAudit({ route: 'rit-ronde', m: '-', status: 200, apparaat: x.apparaat, reden: 'voorlezen gespeeld' });
    return;
  }
  ritRondeBestand.werk(x.rit_ronde, function (d) { if (d.getikt) return false; d.getikt = new Date().toISOString(); return true; });
  telAudit({ route: 'rit-ronde', m: '-', status: 200, apparaat: x.apparaat, reden: 'aanbod getikt' });
}
// GET /tel/uit?lijst=woord&id=<kaart>&woord=ja|nee|gedaan&tekst_id=<8 hex> (tik op JA/NEE/GEDAAN in de rit-ronde)
async function telKaartWoordRoute(req, res, t, q) {
  if (telSoort(t) !== 'onderweg' || !ritRonde) return telWeiger(res, 404, 'onbekend', 'woord: geen onderweg-sleutel');
  if (!appTeller('tel-kaartwoord', TEL_KAARTWOORD_PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens kaartwoord');
  const id = String(q.get('id') || ''), woord = String(q.get('woord') || ''), tid = String(q.get('tekst_id') || '');
  if (!/^[1-9]\d{0,8}$/.test(id) || !/^[a-f0-9]{8}$/.test(tid) || ['ja', 'nee', 'gedaan'].indexOf(woord) < 0) return telWeiger(res, 400, 'ongeldige tik', 'woord velden');
  return telKaartWoord(req, res, t, Number(id), tid, woord, 'tik');
}
// POST /tel/beurt met X-Tel-Kaart (na Whisper): alleen een volledige uitspraak uit de vaste lijst telt; anders 422, nooit een beurt
async function telKaartWoordStem(req, res, t, id, tid, tekst) {
  const woord = ritRonde.woordUit(tekst);
  if (!woord) {
    if (ritRondeBestand) ritRondeBestand.tel('niet_herkend');
    res._tel.reden = 'kaartwoord niet herkend #' + id;
    return telStuur(res, 422, { ok: false, niet_herkend: true, fout: 'niet verstaan; zeg ja, nee, gedaan of later, of tik', verstaan: String(tekst).slice(0, 120) });
  }
  return telKaartWoord(req, res, t, id, tid, woord, 'stem');
}
async function telKaartWoord(req, res, t, id, tid, woord, bron) {
  if (!(await appRolOk())) return telWeiger(res, 503, 'Socev draait op de reserve', 'rol passief (woord)');
  let k = null, soort = null, actie = null;
  try {
    if (id >= 900000000) {   // wv4793: een punt uit het actielijstje
      const ak = await telActieKaartVers(id);
      if (ak) { k = ak.kaart; actie = ak.actie; soort = 'doen'; }
    } else {
      k = await S.telVjKaartVers(id); soort = k ? 'besluit' : null;
      if (!k) { k = await telDoenKaartVers(id); soort = k ? 'doen' : null; }
    }
  } catch (e) { logError('rit-ronde', e); return telWeiger(res, 503, 'de lijst is nu niet te lezen', 'woord lezen'); }
  const telW = function (w) { if (ritRondeBestand) ritRondeBestand.tel(w); };
  if (!k) { telW('weg'); return telWeiger(res, 409, 'deze kaart staat niet meer open', 'woord kaart weg #' + id); }
  if (k.tekst_id !== tid) { telW('gewijzigd'); return telStuur(res, 409, { ok: false, fout: 'de kaart is intussen veranderd; lees hem opnieuw', tekst_gewijzigd: true }); }
  if (!ritRonde.woordPast(woord, soort)) {
    res._tel.reden = 'woord ' + woord + ' past niet bij ' + soort + ' #' + id;
    return telStuur(res, 422, { ok: false, niet_herkend: true, fout: soort === 'doen' ? 'zeg gedaan of later' : 'zeg ja, nee of later', woord: woord });
  }
  if (woord === 'later' || woord === 'herhaal') { telW(woord); res._tel.reden = 'woord ' + woord + ' #' + id; return telStuur(res, 200, { ok: true, woord: woord }); }
  if (k.gevoelig) { telW('gevoelig'); res._tel.reden = 'woord: kaart gevoelig ' + (k.reden || '?'); return telStuur(res, 409, { ok: false, fout: 'dit bevestig je in de Socev-app', gevoelig: k.reden || 'onbekend' }); }
  let reg, a;
  try { reg = appRegister(); } catch (e) { logError('app-register', e); return telWeiger(res, 503, 'apparaatregister onleesbaar; vraag de machinekamer', 'woord register'); }
  a = reg.apparaten.find(function (x) { return x && x.id === t.app_apparaat && x.actief && x.credential && x.credential.id; });
  if (!a) return telWeiger(res, 409, 'je telefoon is in de Socev-app niet meer gekoppeld; bevestig in de app', 'woord: app-apparaat');
  let u2;
  if (actie) {
    // wv4793: precies de knop Gedaan van het actielijstje (POST /app/actie); geen nieuwe route
    u2 = await S.telViaApp(S.appActieRoute, [req, a, { datum: actie.datum, positie: actie.positie, keuze: 'gedaan', tekst_id: tid }]);   // Codex MOET 1: tekst_id ook in de knoproute
    appAudit({ route: '/app/actie', m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: (bron === 'stem' ? 'stem' : 'tik') + ' via onderweg ' + t.id + ' (rit-ronde, actie): ' + (u2.reden || '') });
    if (u2.status === 200 && u2.j && u2.j.ok !== true && u2.j.uitkomst === 'al_afgehandeld') u2.j.ok = true;   // al afgevinkt = gedaan
  } else if (soort === 'besluit') {
    const sEcht = S.telAppSessieVan(t) || { apparaat: a.id, credential: a.credential.id, start: Date.now(), vers_tot: 0, tot: Date.now() + 60000, binding: null };
    const sKopie = Object.assign({}, sEcht, { credential: a.credential.id, vers_tot: 0, onderweg: t.id, onderweg_tik: true });
    u2 = await S.telViaApp(appVoorJouKnop, [req, reg, a, sKopie, { id: k.id, keuze: woord, tekst_id: tid }]);
    appAudit({ route: '/app/voor-jou/knop', m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: (bron === 'stem' ? 'stem' : 'tik') + ' via onderweg ' + t.id + ' (rit-ronde): ' + (u2.reden || '') });
  } else {
    u2 = await S.telViaApp(appVoorJouKeuze, [req, a, { id: k.id, keuze: 'gedaan', van: 'open', tekst_id: tid }]);   // Codex MOET 1: tekst_id in dezelfde handeling
    appAudit({ route: '/app/voor-jou/keuze', m: 'ONDERWEG', status: u2.status, apparaat: a.id, reden: (bron === 'stem' ? 'stem' : 'tik') + ' via onderweg ' + t.id + ' (rit-ronde): ' + (u2.reden || '') });
  }
  const ok = u2.status === 200 && u2.j.ok === true;
  telW(ok ? woord : 'mislukt');
  const fout = ok ? undefined : u2.j.vers_nodig ? 'dit bevestig je in de Socev-app' : u2.j.tekst_gewijzigd ? 'de kaart is intussen veranderd; lees hem opnieuw' : String(u2.j.fout || 'lukte niet').slice(0, 160);
  const zin = ok ? (woord === 'gedaan' ? 'Gedaan.' : woord === 'ja' ? 'Ja doorgegeven.' : 'Nee doorgegeven.') : undefined;
  res._tel.reden = 'woord ' + bron + ' ' + woord + ' #' + id + ' -> ' + u2.status;
  telStuur(res, ok ? 200 : (u2.status >= 400 ? u2.status : 409), { ok: ok, woord: woord, zin: zin, fout: fout, melding: ok && u2.j.melding ? String(u2.j.melding).slice(0, 200) : undefined, gevoelig: u2.j.vers_nodig ? 'onbekend' : undefined });
}
// Het 17:15-seintje: overslaan als de rit vast te stellen is (werkdag, vandaag op de praktijk, Onderweg ≥ 6.8 meldde zich vandaag)
async function telRitSeintjeOverslaan(m) {
  if (!ritRonde || !ritRondeBestand || !vjMoment || telUit()) return false;
  const k = ritRonde.klok(m);
  const wd = new Date(Date.UTC(Number(k.ymd.slice(0, 4)), Number(k.ymd.slice(5, 7)) - 1, Number(k.ymd.slice(8, 10)))).getUTCDay();
  if (!ritRonde.isDerdeMoment(m, vjMoment.momentenVan(wd))) return false;
  const dag = ritRondeBestand.dag(k.ymd);
  if (!dag || ritRondeBestand.uit()) return false;
  const actief = (function () { try { return telRegister().apparaten.some(function (x) { return x && telGeldig(x) && telSoort(x) === 'onderweg'; }); } catch (e) { return false; } })();
  if (!actief || !(Number(dag.versie) >= ritRonde.VERSIE_MIN) || !k.werkdag) return false;
  let praktijk = false;
  try {
    const r = await S.eindjesSql("select count(*)::int as n from secondbrain.locatie where klasse = 'werk' and gemeten >= (date_trunc('day', now() at time zone 'Europe/Amsterdam') at time zone 'Europe/Amsterdam')");
    praktijk = Number(r && r[0] && r[0].n) > 0;
  } catch (e) { logError('rit-ronde', e); return false; }   // niet vast te stellen = het gewone seintje
  if (!ritRonde.seintjeOverslaan({ uit: false, werkdag: k.werkdag, praktijk: praktijk, versieVandaag: dag.versie })) return false;
  ritRondeBestand.werk(k.ymd, function (d) { d.seintje_overgeslagen = new Date().toISOString(); d.moment = new Date(m).toISOString(); return true; });
  return true;
}
// Terugval: 17:15 overgeslagen en om 20:00 nog geen aanbod (rit niet gezien) = alsnog het gewone seintje (één keer)
async function telRitTerugvalTik(nu) {
  if (!ritRonde || !ritRondeBestand || telStaat.ritTerugvalBezig) return null;
  const ymd = ritRonde.klok(nu).ymd, dag = ritRondeBestand.dag(ymd);
  if (!dag || !ritRonde.terugvalNu(nu, dag)) return null;
  const m = Date.parse(dag.moment || '');
  if (!Number.isFinite(m)) return null;
  telStaat.ritTerugvalBezig = true;
  try {
    const d = ritRondeBestand.werk(ymd, function (x) { if (x.terugval) return false; x.terugval = new Date(nu).toISOString(); return true; });   // eerst vastleggen: nooit twee keer
    if (!d) return null;
    const r = await appVjSeintTik(nu, m);
    telAudit({ route: 'rit-ronde', m: '-', status: 200, apparaat: null, reden: 'terugval seintje ' + (r && r.zin ? 'verstuurd' : 'niets nieuws') });
    return r;
  } finally { telStaat.ritTerugvalBezig = false; }
}
  return { TEL_KAARTWOORD_PER_UUR, ritRonde, ritRondeBestand, telActieKaart, telActieKaartVers, telDoenKaart, telDoenKaartVers, telKaartWoordRoute, telKaartWoordStem, telRitGetikt, telRitRondeLus, telRitSeintjeOverslaan, telRitTerugvalTik };
};
