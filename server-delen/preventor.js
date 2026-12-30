'use strict';
// server-delen/preventor.js — wv5316: OVIS Preventor (Apps › Preventor). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_IO, appStaat, appStuur, appTeller, appUploadLijst, appUploadMap, appWeiger, fs, harvesterClaude, logError, loketMeld, nu, path, preventor, preventorFoto, schrijfLog, telSoort, telStuur, telWeiger } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): eindjesSql
// ── wv5316 (David 28-12-2026: "OVIS Preventor ... waar je inzichten geeft in hoe ik het doe"): zijn week, de dagen en wat samenhangt ──────
// De kern (preventor.js, preventor-reken.js) heeft de databank en rekent; dit deel geeft de routes. Alleen een app-sessie (David).
//   GET  /app/preventor               → de week, de dagstrook van 8 weken en de zeven vragen
//   GET  /app/preventor/dag/<datum>   → de cijfers en alle berichten van die dag
//   POST /app/preventor/oordeel       { id, oordeel: 'geen' | 'irritatie' | null }   David verbetert de lezing van één bericht
// wv5321 (David 28-12-2026: "foto's kan maken van zaken (maaltijden etc) ... die jij automatisch verwerkt"); de kern staat in preventor-foto.js:
//   GET  /app/preventor/foto                   → de laatste veertien dagen, de telling per dag en zijn middelen
//   GET  /app/preventor/foto/<id>              → één inzending (de telefoon vraagt hem op tot hij gelezen is)
//   GET  /app/preventor/foto/<id>/<n>          → de foto, klein; /<id>/origineel/<n> het origineel (voor "Geef aan Socev")
//   POST /app/preventor/foto    { beurt, n: [..], tekst, bron: 'camera' | 'gekozen', tijd }   foto's via /app/upload/<beurt>/<n>; dezelfde beurt = dezelfde inzending; n mag leeg zijn als er tekst is (wv5347)
//   POST /app/preventor/foto/terug { beurt }   "toch naar Brain" of "toch naar Analyseer" (wv5347)
//   POST /app/preventor/stuk    { id, factor? | weg? | door? | zeg? | gebruik?, per_dag? }
//   POST /app/preventor/foto/dag { datum, alles: true | false | null }   "dit was alles vandaag" (wv5333)
// wv5334 ("ongevraagd afentoe adviezen geven"); de kern staat in preventor-advies.js, de nachtstap roept preventorNacht aan:
//   POST /app/preventor/advies  { id, doe: 'doe' | 'niet' | 'later' | null }
//   POST /app/preventor/middel  { id, doe: 'stop' | 'weer' | 'niet' | 'wel' | 'terug' }
const PV_LINK = 'https://app.socev.dev/?app=preventor';
appStaat.tellers.preventor = [];
const PV_REGEL = { app: 'preventor', onderwerp: 'advies' };
const preventorAdvies = (function () {
  const p = path.join(__dirname, 'preventor-advies.js');
  try {
    return preventor && fs.existsSync(p) ? require(p).maak({ map: '/opt/data/preventor', db: preventor.db, stand: function () { return preventor.stand(pvVoeding()); }, voeding: pvVoeding,
      middelen: function () { return preventorFoto ? preventorFoto.overzicht().middelen : []; }, log: function (r) { schrijfLog(nu() + ' ' + r); }, claude: function (s, v, schema, opt) { return harvesterClaude(s, v, schema, opt); },
      // de regel in het ochtendbericht van datum, onder Uit je Apps; geen eigen bericht, kaart of seintje
      meld: function (tekst, datum) { return loketMeld(Object.assign({ laan: 'editie', editie: 'ochtend', datum: datum, tekst: tekst, doel: { scherm: 'preventor' }, link: PV_LINK }, PV_REGEL)); } }) : null;
  } catch (e) { logError('preventor-advies', e); return null; }
})();
/* faalt dit deel, dan blijft de rest van het scherm staan */
function pvAdvies(f) { try { return preventorAdvies ? f(preventorAdvies) : null; } catch (e) { logError('preventor-advies', e); return null; } }
function pvAntwoord(id, wat) {
  const zin = preventorAdvies ? preventorAdvies.antwoord(id, wat) : null;
  if (zin && wat) loketMeld(Object.assign({ laan: 'teller', aantal: 0 }, PV_REGEL)).catch(function (e) { logError('preventor-advies', e); });   // al beantwoord: dan niet nog in het ochtendbericht (aantal 0 haalt de regel weg)
  return zin;
}
/* nachtketenstap preventor: verzamelen, en daarna hooguit één keer per week kijken of er een advies is. Een fout meldt de keten. */
async function preventorNacht(ctx) {
  if (preventorFoto) preventorFoto.hervat().catch(function (e) { logError('preventor-foto', e); });   // wv5321: foto's en middelen die nog wachten
  if (!preventor) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
  const r = await preventor.ronde({ datum: ctx.datum });
  if (!r.ok || r.al_gedaan || !preventorAdvies) return r;   // niet alles binnen: geen advies op halve gegevens; de volgende nacht kijkt hij alsnog
  try { r.detail.advies = await preventorAdvies.ronde(ctx.datum); return r; } catch (e) { return { ok: false, reden: 'preventor-advies: ' + String(e && e.message || e).slice(0, 100), detail: r.detail }; }
}
function appPreventor(req, res, a, route, d) {
  if (!preventor) return appWeiger(res, 404, 'Preventor zit niet in deze versie van de pod', 'preventor ontbreekt');
  if (!appTeller('preventor', 1500, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens preventor');
  if (/^(GET|POST) \/app\/preventor\/(foto|stuk|middel)/.test(route)) return pvFoto(res, a, route, d);
  try {
    if (route === 'GET /app/preventor') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, preventor.stand(pvVoeding()), { advies: pvAdvies(function (A) { return A.toon(); }) })); }
    const m = /^GET \/app\/preventor\/dag\/(\d{4}-\d{2}-\d{2})$/.exec(route);
    if (m) {
      const u = pvDag(m[1]);
      res._app.stil = true;
      return u ? appStuur(res, 200, Object.assign({ ok: true }, u)) : appWeiger(res, 404, 'van deze dag is niets bewaard', 'preventor dag');
    }
    if (route === 'POST /app/preventor/oordeel') {
      const wat = d && d.oordeel === null ? null : String(d && d.oordeel || '-');
      if (!preventor.oordeel(d && d.id, wat)) return appWeiger(res, 400, 'dat bericht of oordeel ken ik niet', 'preventor oordeel');
      res._app.reden = 'preventor oordeel ' + (wat || 'terug');
      return appStuur(res, 200, { ok: true });
    }
    if (route === 'POST /app/preventor/advies') {
      const zin = pvAntwoord(d && d.id, d && d.doe === null ? null : String(d && d.doe || '-'));
      if (!zin) return appWeiger(res, 400, 'dat advies of antwoord ken ik niet', 'preventor advies');
      res._app.reden = 'preventor advies ' + (d.doe || 'terug');
      return appStuur(res, 200, { ok: true, zin: zin });
    }
    if (route === 'POST /app/preventor/gevoel') {   // wv5421: { datum, wat: { moe: 1..4 of null } }
      if (!preventor.gevoelZet(d && d.datum, d && d.wat && typeof d.wat === 'object' ? d.wat : null)) return appWeiger(res, 400, 'die dag of keuze ken ik niet', 'preventor gevoel');
      res._app.reden = 'preventor gevoel';
      return appStuur(res, 200, { ok: true, gevoel: (preventor.dag(d.datum) || {}).gevoel || null });
    }
    return appWeiger(res, 404, 'onbekend', 'preventor');
  } catch (e) {
    logError('preventor', e);
    return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'preventor fout');
  }
}
/* wv5421: hoe was je dag, op de rit naar huis (preventor-gevoel.js).
   GET /tel/uit?lijst=dagscore                                             → { ok, vraag: null | { datum, kop, vragen, al, eerste } }
   GET /tel/uit?lijst=dagscore&datum=<dag>&lengte=2&drukte=3… [&weg=ja] [&t=<ms van de tik>]    → bewaard; steeds alles wat hij al tikte, dus opnieuw sturen mag */
appStaat.tellers['tel-dagscore'] = [];
async function telDagscore(req, res, t, q) {
  if (!preventor || telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'dagscore');
  if (!appTeller('tel-dagscore', 400, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens dagscore');
  try {
    if (q.has('datum')) {
      const datum = q.get('datum'), w = {};
      ['lengte', 'drukte', 'spanning', 'moe'].forEach(function (id) { if (q.has(id)) w[id] = Number(q.get(id)); });
      const n = Object.keys(w).length, weg = q.get('weg') === 'ja', getikt = /^\d{13}$/.test(q.get('t') || '') ? Number(q.get('t')) : Date.now();
      if ((!n && !weg) || Object.values(w).includes(0) || (n && !preventor.gevoelZet(datum, w, getikt)) || (weg && !preventor.gevoelWeg(datum))) return telWeiger(res, 400, 'onbekende dagscore', 'dagscore inhoud');
      res._tel.reden = 'dagscore ' + n + ' van 4' + (weg ? ' · weg' : '');
      return telStuur(res, 200, { ok: true });
    }
    const lr = appStaat.locatieRoute || {}, punten = lr.punten || [];
    const v = await preventor.gevoelVraag(punten[punten.length - 1] || null, lr.plekken || [], async function (vanaf) {
      const r = await S.eindjesSql("select (extract(epoch from min(gemeten)) * 1000)::bigint::text as a, (extract(epoch from max(gemeten)) * 1000)::bigint::text as b from secondbrain.locatie where klasse = 'werk' and gemeten >= '" + vanaf + "'::timestamptz");
      return [Number(r[0] && r[0].a) || 0, Number(r[0] && r[0].b) || 0];
    });
    res._tel.stil = !(v && v.eerste); res._tel.reden = 'dagscore gevraagd';
    return telStuur(res, 200, { ok: true, vraag: v });
  } catch (e) { logError('dagscore', e); return telWeiger(res, 503, 'dat lukte nu niet', 'dagscore fout'); }   // Onderweg bewaart zijn tikken en stuurt ze opnieuw
}
// wv5333: eten en middelen horen bij het inzicht; faalt dat deel, dan blijft de rest van het scherm staan
function pvVoeding() { try { return preventorFoto ? preventorFoto.perDag() : null; } catch (e) { logError('preventor-voeding', e); return null; } }
function pvDag(datum) {
  let f = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(datum))) try { f = preventorFoto ? preventorFoto.dagFotos(datum) : null; } catch (e) { logError('preventor-voeding', e); }
  return preventor.dag(datum, pvVoeding(), f);
}
function pvFout(res, e) {
  if (e && e.david) return appWeiger(res, e.status || 400, e.message, 'preventor foto');
  logError('preventor-foto', e);
  return appWeiger(res, 503, 'Dat lukte nu niet; probeer het zo opnieuw', 'preventor foto fout');
}
async function pvFoto(res, a, route, d) {
  const F = preventorFoto;
  if (!F) return appWeiger(res, 404, "Foto's zitten nog niet in deze versie van de pod", 'preventor-foto ontbreekt');
  try {
    let m;
    if (route === 'GET /app/preventor/foto') { res._app.stil = true; return appStuur(res, 200, Object.assign({ ok: true }, F.overzicht())); }
    if ((m = /^GET \/app\/preventor\/foto\/([a-f0-9]{12})(?:\/(origineel\/)?(\d{1,2}))?$/.exec(route))) {
      res._app.stil = true;
      if (!m[3]) { const u = F.een(m[1]); return u ? appStuur(res, 200, { ok: true, inzending: u }) : appWeiger(res, 404, 'deze foto ken ik niet', 'preventor foto'); }
      const p = m[2] ? F.origineel(m[1], m[3]) : null, b = m[2] ? (p ? fs.readFileSync(p) : null) : F.beeld(m[1], m[3]);
      return b ? appStuur(res, 200, { ok: true, mime: p ? ({ '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic', '.avif': 'image/avif' }[path.extname(p)] || 'image/jpeg') : 'image/jpeg', data: b.toString('base64') }) : appWeiger(res, 404, 'deze foto is niet te tonen', 'preventor beeld');
    }
    if (route === 'POST /app/preventor/foto') {
      const beurt = String(d && d.beurt || ''), ns = Array.isArray(d && d.n) ? d.n : [];
      if (!/^[a-z0-9-]{8,64}$/.test(beurt) || (!ns.length && !String(d.tekst || '').trim()) || ns.length > 10 || ns.some(function (n) { return !Number.isInteger(n) || n < 1; })) return appWeiger(res, 400, 'geen foto gekozen', 'preventor foto');
      const dir = appUploadMap(a, beurt), lijst = appUploadLijst(dir), fds = [], sleutel = a.id + '|' + beurt;
      let r = F.vanSleutel(sleutel);
      if (!r) {
        try {
          for (const n of ns) {
            if (!lijst.some(function (b) { return b.n === n; })) return appWeiger(res, 409, 'de foto kwam niet helemaal binnen', 'preventor foto upload');
            fds.push(fs.openSync(path.join(dir, String(n)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW));
          }
          r = await F.neem({ sleutel: sleutel, fds: fds, tekst: d.tekst, bron: !ns.length ? 'tekst' : d.bron === 'camera' ? 'camera' : 'gekozen', tijd: Number(d.tijd) || null });
        } finally { fds.forEach(function (fd) { try { fs.closeSync(fd); } catch (e) { /* al dicht */ } }); }
      }
      ns.forEach(function (n) { try { fs.rmSync(path.join(dir, String(n)), { force: true }); fs.rmSync(path.join(dir, n + '.json'), { force: true }); } catch (e) { logError('preventor-foto', e); } });   // pas nu het bewaard is
      try { fs.rmdirSync(dir); } catch (e) { /* niet leeg of al weg: de opruimronde */ }
      F.verwerk(r.id).catch(function (e) { logError('preventor-foto', e); });
      res._app.reden = 'preventor foto ' + ns.length;
      return appStuur(res, 200, { ok: true, inzending: F.een(r.id) });
    }
    if (route === 'POST /app/preventor/foto/terug') { const al = F.terug(a.id + '|' + String(d && d.beurt || '')); res._app.reden = 'preventor foto terug'; return appStuur(res, 200, { ok: true, terug: al }); }
    if (route === 'POST /app/preventor/stuk') {
      const id = String(d && d.id || '');
      const u = d.zeg !== undefined ? await F.zeg(id, d.zeg) : d.gebruik !== undefined ? F.gebruik(id, d) : F.zet(id, d);
      res._app.reden = 'preventor stuk';
      return appStuur(res, 200, { ok: true, stuk: u });
    }
    if (route === 'POST /app/preventor/foto/dag') { const t = F.heleDag(d && d.datum, d && d.alles); res._app.reden = 'preventor hele dag'; return appStuur(res, 200, { ok: true, telling: t }); }
    if (route === 'POST /app/preventor/middel') { F.middelDoe(d && d.id, d && d.doe); return appStuur(res, 200, { ok: true, middelen: F.overzicht().middelen }); }
    return appWeiger(res, 404, 'onbekend', 'preventor');
  } catch (e) { return pvFout(res, e); }
}
// Vanuit het gesprek: David zette een foto in het gesprek, of zegt iets over een eerdere ("halve portie"). Zelfde kern en zelfde uitkomst als in de App.
async function preventorFotoSmal(d) {
  const F = preventorFoto, fout = function (status, f) { return { status: status, j: { ok: false, fout: f, link: PV_FOTO } }; };
  if (!F) return fout(404, 'preventor-foto.js zit niet in deze release');
  const klaar = function (i) { return { status: 200, j: { ok: true, inzending: i, telling_van_die_dag: F.dagTelling(i.datum), link: PV_FOTO,
    let_op: 'Calorieën zijn een schatting van een foto (laag en hoog = de bandbreedte). De telling is wat er op foto\'s staat, niet alles wat hij at. Staat er een vraag, stel die in één zin. Bij een nieuw middel zonder gebruik: vraag of hij het standaard neemt en hoe vaak.' } }; };
  try {
    if (d.opdracht === 'eten') { const dag = String(d.datum || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(dag)) return fout(400, 'datum als jjjj-mm-dd'); const o = F.overzicht(); return { status: 200, j: { ok: true, datum: dag, telling: F.dagTelling(dag), inzendingen: o.inzendingen.filter(function (i) { return i.datum === dag; }), let_op: 'Alleen wat op foto\'s staat; geen telling = onbekend, niet: niets gegeten. heel = de dag is compleet; anders is het totaal te laag en zegt het niets over hoeveel hij at.', link: PV_FOTO } }; }
    if (d.opdracht === 'middelen') return { status: 200, j: { ok: true, middelen: F.overzicht().middelen, link: PV_FOTO } };
    if (d.opdracht === 'alles') return { status: 200, j: { ok: true, datum: d.datum, telling: F.heleDag(String(d.datum || ''), d.alles === undefined ? true : d.alles), link: PV_FOTO } };
    if (d.opdracht === 'zeg') return { status: 200, j: { ok: true, stuk: await F.zeg(String(d.id || ''), d.tekst), link: PV_FOTO } };
    if (d.opdracht === 'gebruik') return { status: 200, j: { ok: true, stuk: F.gebruik(String(d.id || ''), d), link: PV_FOTO } };
    if (d.opdracht === 'middel') { F.middelDoe(d.id, d.doe); return { status: 200, j: { ok: true, middelen: F.overzicht().middelen, link: PV_FOTO } }; }
    const o = require('./drie-d.js').openUitBeurt(APP_IO, String(d.job || ''), 'in', d.bestand);
    if (o.fout) return fout(400, o.fout);
    let r;
    try { r = await F.neem({ sleutel: 'gesprek|' + d.job + '|' + o.naam, fds: [o.fd], tekst: d.tekst, bron: 'gesprek', tijd: Date.now() }); } finally { try { fs.closeSync(o.fd); } catch (e) { /* al dicht */ } }
    const w = F.verwerk(r.id).catch(function (e) { logError('preventor-foto', e); });
    await Promise.race([w, new Promise(function (ja) { setTimeout(ja, 170000).unref(); })]);
    return klaar(F.een(r.id));
  } catch (e) { if (e && e.david) return fout(e.status || 400, e.message); logError('preventor-foto', e); return fout(503, 'dat lukte nu niet; de foto is bewaard als hij binnen was'); }
}
const PV_FOTO = 'https://app.socev.dev/foto';
// POST /smal/preventor — Socev beantwoordt "hoe is mijn balans?" met dezelfde cijfers als het scherm. Alleen lezen.
function preventorSmal(d) {
  const fout = function (status, f) { return { status: status, j: { ok: false, fout: f, link: PV_LINK } }; };
  if (!preventor) return fout(404, 'preventor.js zit niet in deze release');
  const opdracht = String(d && d.opdracht || 'stand');
  if (['foto', 'zeg', 'gebruik', 'middel', 'eten', 'alles', 'middelen'].includes(opdracht)) return preventorFotoSmal(d);   // wv5321: een belofte
  if (opdracht === 'dag') { const u = pvDag(d.datum); return u ? { status: 200, j: Object.assign({ ok: true, opdracht: opdracht }, u, { link: PV_LINK }) } : fout(404, 'van deze dag is niets bewaard (datum als jjjj-mm-dd)'); }
  if (opdracht === 'advies') { const zin = pvAntwoord(d.id, d.doe === 'terug' ? null : String(d.doe || '-')); return zin ? { status: 200, j: { ok: true, zin: zin, link: PV_LINK } } : fout(400, 'dat advies of antwoord ken ik niet (doe, niet, later, terug)'); }
  if (opdracht !== 'stand') return fout(400, 'onbekende opdracht (stand, dag, advies)');
  const u = preventor.stand(pvVoeding());
  if (u.leeg) return fout(404, 'er is nog niets verzameld');
  const regels = u.regels.map(function (r) { return { naam: r.naam, waarde: r.waarde, tegen_zijn_acht_weken: r.bij, details: r.details.map(function (x) { return x.join(': '); }) }; });
  return { status: 200, j: { ok: true, opdracht: opdracht, van: u.van, tot: u.tot, loopt_achter: u.achter || undefined, uitgezet: u.uit || undefined, zin: u.zin, advies_nu: pvAdvies(function (A) { return A.toon(); }) || undefined, adviezen_tot_nu: pvAdvies(function (A) { return A.eerder(); }) || undefined, regels: regels,
    hangt_samen: { volledige_dagen: u.samen.dagen, gevonden: u.samen.gevonden, vragen: u.samen.vragen.map(function (v) { return { vraag: v.vraag, antwoord: v.tekst }; }) },
    over_langere_tijd: { vanaf: u.samen.lang.vanaf, dagen: u.samen.lang.dagen, roosterdagen: u.samen.lang.werkdagen, uitkomsten: u.samen.lang.lijst.map(function (l) { return l.tekst; }) },
    toonlezing: u.toon, eten_op_fotos: u.voeding || undefined,
    let_op: 'Van huis voor werk = van vertrek van huis tot aankomst thuis op dagen dat hij op de praktijk was, volgens zijn telefoon; visites, reistijd en wat hij onderweg naar huis nog deed tellen mee, thuiswerk niet. Irritatie = een lezing door een model die David zelf kan verbeteren; naar Socev en naar anderen (zijn eigen mail en WhatsApp) staan apart, tel ze niet op. Gaat samen met, nooit: komt door. Een vraag die nog te vroeg is: zeg dat, geef geen voorlopig cijfer. Rooster is een planning voor Tolgaarde. Eten komt van foto\'s en is een schatting; alleen hele dagen tellen. Een dag zonder of met weinig foto\'s is onbekend: nooit zeggen dat hij toen weinig at, en geen tekort of gemiddelde noemen dat hier niet staat.', link: PV_LINK } };
}
// ── einde OVIS Preventor ──
  return { appPreventor, preventorSmal, preventorNacht, telDagscore };
};
