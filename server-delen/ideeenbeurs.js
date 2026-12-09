'use strict';
// server-delen/ideeenbeurs.js — uit server.js geknipt (regels 31224–31441 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, VV, appRolOk, appSbRpc, appStaat, appStuur, appTeller, appVersOk, appWeiger, foutOfKapot, fs, harvesterClaude, logError, path, rolPrimair, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Ideeënbeurs → AIX (wv761, wv861; sinds wv942 AIX: bouwplan "01_Ontwikkeling/AIX - Agentic Ideas eXchange (ontwerp 23-10-2026).md" § 5.3–§ 8) ──
// App AIX (zelfde tegel als "Ideeën van buitenaf"): lezen wat andere agents etaleren, Socevs eigen winkel, en Klaar om te delen (Deel/Niet per
// conceptkaart of antwoordconcept). Logica in ideeen.js (App, bundel, concepten) en aix.js (ondertekenen met Socevs eigen sleutel, vaste velden,
// goedkeuringsronde). Hier de koppeling: routes /app/ideeen(*) na de app-poort, /health.ideeen en /health.aix, de Voor jou-kaarten (mk_voor_jou_zet),
// de modelaanroep zonder gereedschap (harvesterClaude) en twee tikken: elk uur de goedkeuringsronde + bundelkaart, zondag 11:00 het weekritme.
// De tikken draaien alleen in de echte pod op de actieve kant (SERVER_ECHT, rolPrimair) of in een proef met AIX_RONDE=1. AIX plat = geen melding;
// pas na meer dan een dag één box-rij. Ontbreekt aix.js of ideeen.js in de release (terugrol), dan 404 op de routes en aan=false in /health.
const IDEEEN_DIR = serverPad('aix-winkel', process.env.IDEEEN_DIR, '/opt/data/aix-winkel', serverProefDeel('aix-winkel'));
const AIX_SLEUTEL = process.env.AIX_SLEUTEL || '/opt/data/aix/sleutel';
const aix = (function () {
  const p = path.join(__dirname, 'aix.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ sleutelPad: AIX_SLEUTEL, basis: process.env.AIX_BASIS || undefined }); } catch (e) { logError('aix', e); return null; }
})();
async function aixVoorJou(p) {
  const r = await appSbRpc('mk_voor_jou_zet', { p: p });   // één parameter p jsonb (Fable wv685 #1)
  appStaat.vjCache = null;
  if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet');
  return r;
}
async function aixVoorJouSluit(sleutel, bewijs) {
  for (const van of ['open', 'later']) {
    const r = await appSbRpc('mk_voor_jou_status', { p_sleutel: sleutel, p_van: van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: bewijs, p_reden: 'aix-ronde' });
    if (r && r.ok === true) { appStaat.vjCache = null; return true; }
  }
  return false;   // al dicht (David sloot hem zelf) of weg: niets te doen
}
const ideeen = (function () {
  const p = path.join(__dirname, 'ideeen.js');
  if (!fs.existsSync(p)) return null;
  try {
    const I = require(p);
    let Hmod = null; try { Hmod = require(path.join(__dirname, 'harvester.js')); } catch (e) {}
    const i = I.maak({ vault: VAULT, dir: IDEEEN_DIR, aix: aix, fout: typeof foutOfKapot === 'function' ? foutOfKapot : logError, harvester: Hmod, voorJou: aixVoorJou,
      claude: function (s, pr, sc) { return typeof harvesterClaude === 'function' ? harvesterClaude(s, pr, sc) : Promise.resolve({ ok: false, fout: 'geen modelaanroep' }); } });
    i.mkdir();   // /opt/data/aix-winkel en tmp/ op 0700; staat en journaal 0600
    return i;
  } catch (e) { logError('ideeen', e); return null; }
})();
['ideeen', 'ideeen-plaatje'].forEach(function (k) { if (!appStaat.tellers[k]) appStaat.tellers[k] = []; });
const aixRonde = { bezig: false, laatste: null, week: null, voorstel: null, box: null, antwoord: null };
// tikken alleen in de echte pod (of een proef met AIX_RONDE=1); typeof: het blok draait ook los in de toetsen (vm zonder SERVER_ECHT)
const AIX_TIKKEN = !!(aix && ideeen && ((typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) || process.env.AIX_RONDE === '1'));
function aixStaatPad() { return path.join(IDEEEN_DIR, 'ronde.json'); }
function aixStaatLees() { try { const j = JSON.parse(fs.readFileSync(aixStaatPad(), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function aixStaatSchrijf(s) {
  fs.mkdirSync(IDEEEN_DIR, { recursive: true, mode: 0o700 });
  const tmp = aixStaatPad() + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 }); fs.renameSync(tmp, aixStaatPad());
}
// Eén box-rij als de ronde meer dan een dag niet lukt (AIX plat, of een blijvende weigering zoals een ingetrokken sleutel); één per periode,
// onthouden in ronde.json (Fable wv942 #3/#7). Tekst van de pod zelf; schrijven atomair met een mtime-controle (#8).
function aixBoxRij(sinds, plat) {
  try {
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const st = fs.lstatSync(pad);
    const t = VV().lees(pad);
    // eerste echte rij: een regel "## [soort] JJJJ-MM-DD" buiten een codeblok (een voorbeeld in een codeblok telt niet)
    let eerste = null;
    const re = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/g;
    for (let m; (m = re.exec(t));) { if (((t.slice(0, m.index).match(/^```/gm) || []).length % 2) === 0) { eerste = m; break; } }
    if (!eerste) return false;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [direct] ' + tijd + ' — AIX-ronde al meer dan een dag ' + (plat === false ? 'geweigerd' : 'niet bereikbaar') + ' (pod aix-ronde, automatisch)\n- status: open\n' +
      '- van: pod aix-ronde (server.js, elk uur; hooguit één rij per periode)\n- gemeten: niet gelukt sinds ' + String(sinds).slice(0, 16) + ' UTC; laatste fout ' + String(aix ? aix.info().laatste_fout : '-').slice(0, 60) + '\n' +
      '- gevolg als er niets gebeurt: de App AIX toont "niet bereikbaar", aanvragen van nieuwe agents blijven liggen en de weekbundel slaat over. David merkt verder niets.\n' +
      '- voorstel: `node /app/aix.js ik` in de pod (leest alleen); Worker `aix` en het domein aix.socev.dev in Cloudflare nakijken; daarna `/health` aix.plat_sinds.\n';
    // wv900: eigen tmp met O_EXCL in de getoetste map; net door iemand anders geschreven: niets vervangen, volgend uur opnieuw
    return VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index),
      { alsGelijk: function (st2) { return !!st2 && st2.mtimeMs === st.mtimeMs && st2.size === st.size; } });
  } catch (e) { logError('aix-box', e); return false; }
}
async function aixUurRonde() {
  if (!aix || !ideeen || aixRonde.bezig) return null;
  aixRonde.bezig = true;
  try {
    const A = require(path.join(__dirname, 'aix.js'));
    const u = await A.goedkeurRonde({ aix: aix, staatLees: aixStaatLees, staatSchrijf: aixStaatSchrijf, voorJou: aixVoorJou, voorJouSluit: aixVoorJouSluit,
      contact: function (e) { return A.contactNaam(VAULT, e); } });
    let b = null;
    try { b = await ideeen.zorgBundelKaart(); } catch (e) { logError('aix-bundel', e); b = { fout: String(e && e.message || e).slice(0, 120) }; }
    // geen nieuwe hangende plaatsing laten staan: na een herstart nakijken (alleen als er iets hangt; nakijk doet dan zelf niets)
    try { if (u.ok) await ideeen.nakijk(); } catch (e) { logError('aix-nakijk', e); }
    // wv4030 keuze B (bouwplan AIX § 25): Socev beantwoordt vragen onder zijn eigen kaarten zelf, alleen met registerrij aix-keuze-b op aan
    // (ideeen.js leest het toestemmingenregister; uit = niets, ook geen model), overdag 08–22 Nederlandse tijd.
    try {
      const uur = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false }));
      if (u.ok && ideeen.antwoordRonde && uur >= 8 && uur < 22) {
        const ab = await ideeen.antwoordRonde();
        aixRonde.antwoord = { op: ab.op, aan: ab.aan, vragen: ab.vragen, geplaatst: ab.geplaatst, concept: ab.concept, overgeslagen: ab.overgeslagen, onzeker: ab.onzeker, model: ab.model, fout: ab.fout };
        if (ab.aan && (ab.vragen || ab.fout)) schrijfLog(S.nu() + ' aix-antwoord ' + velden(aixRonde.antwoord));
        if (ab.onzeker) logError('aix-antwoord', new Error(ab.onzeker + ' antwoord(en) onzeker geplaatst; niet opnieuw (antwoorden.jsonl)'));
      }
    } catch (e) { logError('aix-antwoord', e); }
    // niet gelukt (plat of blijvend geweigerd): sinds wanneer, en na meer dan een dag één box-rij per periode (in ronde.json, overleeft een herstart)
    const rs = aixStaatLees();
    if (u.ok) { if (rs.niet_ok_sinds) { delete rs.niet_ok_sinds; aixStaatSchrijf(rs); } }
    else {
      if (!rs.niet_ok_sinds) rs.niet_ok_sinds = u.op;
      if (Date.now() - Date.parse(rs.niet_ok_sinds) > 86400000 && rs.box !== rs.niet_ok_sinds && aixBoxRij(rs.niet_ok_sinds, !!u.plat)) rs.box = rs.niet_ok_sinds;
      aixStaatSchrijf(rs);
      if (!u.plat) logError('aix-ronde', new Error('ronde niet gelukt: ' + String(u.fout || '').slice(0, 120)));   // geweigerd (bv. 401/403) is geen plat: wel in de fouten
    }
    aixRonde.laatste = { op: u.op, ok: u.ok, plat: !!u.plat, fout: u.ok ? null : String(u.fout || '').slice(0, 120), niet_ok_sinds: rs.niet_ok_sinds || null, bekeken: u.bekeken, afgewezen: u.afgewezen.length,
      toegelaten: u.toegelaten.length, kaarten: u.kaarten.length, gesloten: u.gesloten.length, signalen: u.signalen.length, fouten: u.fouten.length, bundelkaart: b && b.gezet ? b.kaart : null };
    if (u.fouten.length) logError('aix-ronde', new Error(u.fouten.slice(0, 3).join('; ')));
    schrijfLog(S.nu() + ' aix-ronde ' + velden(aixRonde.laatste));
    return u;
  } catch (e) { logError('aix-ronde', e); return null; }
  finally { aixRonde.bezig = false; }
}
// wv3072: één box-rij als er iets klaarstaat om te plaatsen (maandvoorstel of weekconcepten); zelfde invoegwijze als aixBoxRij. Tekst van de pod zelf.
function aixBoxKlaar(kop, gemeten, label) {
  try {
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const st = fs.lstatSync(pad);
    const t = VV().lees(pad);
    let eerste = null;
    const re = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/g;
    for (let m; (m = re.exec(t));) { if (((t.slice(0, m.index).match(/^```/gm) || []).length % 2) === 0) { eerste = m; break; } }
    if (!eerste) return false;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [info] ' + tijd + ' — ' + kop + ' (pod ' + label + ', automatisch) #' + label + '\n- status: open\n' +
      '- van: pod ' + label + ' (server.js; ideeen.js, wv3072)\n- gemeten: ' + gemeten + '\n' +
      '- gevolg als er niets gebeurt: het staat in Apps › Harvester › AIX › Klaar om te plaatsen; er gaat niets naar AIX zonder Davids tik op Plaats (met vingerafdruk).\n' +
      '- voorstel: machinekamer leest de tekst na in de catalogus (Ideeënbeurs - catalogus) en zegt David in één regel dat er iets klaarstaat (buiten de stille uren); dan rij op gedaan.\n';
    return VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index),
      { alsGelijk: function (st2) { return !!st2 && st2.mtimeMs === st.mtimeMs && st2.size === st.size; } });
  } catch (e) { logError('aix-box', e); return false; }
}
async function aixWeekRonde() {
  if (!ideeen) return null;
  try {
    const u = await ideeen.weekRonde();
    aixRonde.week = { op: u.op, ok: u.ok, geteld: u.geteld, klaar: u.klaar || 0, fout: u.fout || null, bundel: u.bundel && u.bundel.kaart || null };
    if (u.klaar > 0) aixRonde.week.box = aixBoxKlaar('AIX: ' + u.klaar + (u.klaar === 1 ? ' nieuw stuk' : ' nieuwe stukken') + ' klaar om te plaatsen (weekronde)',
      u.klaar + ' antwoord- of tipconcept(en) uit de weekronde, door de vaste toets', 'aix-week');
    schrijfLog(S.nu() + ' aix-week ' + velden(aixRonde.week)); return u;
  }
  catch (e) { logError('aix-week', e); return null; }
}
// wv3072 (David 14-11-2026: "AIX moet ook af en toe bijgewerkt (nieuwe ideeën geplaatst)"): eens per 28 dagen, overdag, 1–3 kandidaatkaarten
// uit de Ideeënbus (Broedstoof) klaarzetten; plaatsen blijft Davids tik. Mislukt het model, dan het volgende uur opnieuw (voorstel.json pas na een ronde).
async function aixVoorstelRonde() {
  if (!ideeen || !ideeen.voorstelRonde) return null;
  try {
    const u = await ideeen.voorstelRonde();
    aixRonde.voorstel = { op: u.op, ok: u.ok, kandidaten: u.kandidaten.length, nieuw: u.nieuw.map(function (x) { return x.id; }), afgevallen: u.afgevallen.length, model: u.model, fout: u.fout || null };
    if (u.nieuw.length) aixRonde.voorstel.box = aixBoxKlaar('AIX: ' + u.nieuw.length + (u.nieuw.length === 1 ? ' nieuwe kaart' : ' nieuwe kaarten') + ' uit de Broedstoof klaar om te plaatsen',
      u.nieuw.map(function (x) { return x.id.toUpperCase() + ' "' + String(x.titel).slice(0, 70) + '" (idee ' + x.nr + ')'; }).join('; ') + (u.afgevallen.length ? '; afgevallen: ' + u.afgevallen.length : ''), 'aix-voorstel');
    schrijfLog(S.nu() + ' aix-voorstel ' + velden(aixRonde.voorstel));
    return u;
  } catch (e) { logError('aix-voorstel', e); return null; }
}
if (AIX_TIKKEN) {
  setTimeout(function () { if (rolPrimair()) aixUurRonde(); }, 5 * 60000).unref();   // eerste ronde 5 min na de start (bundelkaart, nakijk)
  setInterval(function () {
    if (!rolPrimair()) return;
    // eerst het weekritme (zondag vanaf 11:00, één keer; eigen bestand, zodat de uurronde het niet overschrijft — Fable wv942 #5)
    try {
      const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Amsterdam' }));
      const dag = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
      const wp = path.join(IDEEEN_DIR, 'week.json');
      let w = {}; try { w = JSON.parse(fs.readFileSync(wp, 'utf8')) || {}; } catch (e) { w = {}; }
      if (d.getDay() === 0 && d.getHours() >= 11 && w.dag !== dag) { fs.writeFileSync(wp, JSON.stringify({ dag: dag }), { mode: 0o600 }); aixWeekRonde(); }
      // wv3072: maandvoorstel overdag (10–21 u), als de vorige ronde 28 dagen of langer geleden is
      else if (d.getHours() >= 10 && d.getHours() < 21 && ideeen.voorstelAanDeBeurt && ideeen.voorstelAanDeBeurt()) aixVoorstelRonde();
    } catch (e) { logError('aix-week', e); }
    aixUurRonde();
  }, 60 * 60000).unref();
}
function ideeenInfo() {
  if (!ideeen) return { aan: false };
  try { return Object.assign(ideeen.health(), { ronde: aixRonde.laatste, week: aixRonde.week, voorstel: aixRonde.voorstel, antwoord: aixRonde.antwoord }); } catch (e) { return { aan: true, fout: true }; }
}
function aixInfo() {
  if (!aix) return { aan: false };
  try { return Object.assign({ aan: true, tikken: AIX_TIKKEN }, aix.info()); } catch (e) { return { aan: true, fout: true }; }
}
async function appIdeeen(req, res, a, d, route, s) {
  if (!ideeen) return appWeiger(res, 404, 'AIX zit niet in deze versie van de pod', 'ideeen ontbreekt');
  if (route.indexOf('GET ') === 0 || route === 'POST /app/ideeen/gezien') res._app.stil = true;
  // wv3072: Plaats = publiceren op AIX (grondwet 1): alleen met een verse vingerafdruk van DIT apparaat, gecontroleerd en verbruikt vóór de
  // eerste await (twee tabbladen = niet twee plaatsingen op één vingerafdruk). Daarna toetst ideeen.plaatsEen de bevestiging, de hash die David zag,
  // de vaste toets en de plaatjes opnieuw. Ook vanaf een vaste plek (zoals de Ja op de bundelkaart sinds wv2356), altijd met de eigen passkey.
  const pm = /^POST \/app\/ideeen\/kaart\/([ka]\d{2,3})\/plaats$/.exec(route);
  if (pm) {
    if (!s || !appVersOk(a, s)) { res._app.reden = 'ideeen plaats ' + pm[1] + ', niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het plaatsen met je vingerafdruk', vers_nodig: true }); }
    s.vers_tot = 0;
    if (!appTeller('ideeen', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens ideeen');
    if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
    let u;
    try { u = await ideeen.plaatsEen(pm[1], { bevestiging: require(path.join(__dirname, 'ideeen.js')).BEVESTIGING_APP, hash: d && d.hash, apparaat: a && a.id }); }
    catch (e) {
      logError('app-ideeen-plaats', e);
      if (e && e.code === 'KAPOT') return appWeiger(res, 503, 'de AIX-opslag op de pod is nu niet te lezen; er is niets geplaatst', 'ideeen plaats opslag kapot');   // B137
      return appWeiger(res, 502, 'plaatsen mislukte op de pod', 'ideeen plaats uitzondering');
    }
    res._app.reden = 'ideeen plaats ' + pm[1] + ' ' + u.status + (u.j && u.j.aix ? ' aix ' + u.j.aix : u.j && u.j.fout ? ' ' + String(u.j.fout).slice(0, 50) : '');
    schrijfLog(S.nu() + ' aix-plaats ' + velden({ id: pm[1], status: u.status, aix: u.j && u.j.aix || null, bijgewerkt: !!(u.j && u.j.bijgewerkt) }));
    return appStuur(res, u.status, u.j);
  }
  if (route.indexOf('POST ') === 0) {
    if (!(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
    if (!appTeller('ideeen', 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max 60)', 'grens ideeen');
  } else if ((route.indexOf('GET /app/ideeen/plaatje/') === 0 || route.indexOf('GET /app/ideeen/proefplaatje/') === 0) && !appTeller('ideeen-plaatje', 200, 3600000)) return appWeiger(res, 429, 'te veel plaatjes dit uur (max 200)', 'grens ideeen-plaatje');
  let r;
  try { r = await ideeen.app(route, Object.assign({}, d || {}, { __apparaat: a && a.id })); }   // apparaat alleen voor het journaal van Deel/Niet
  catch (e) {
    logError('app-ideeen', e);
    if (e && e.code === 'KAPOT') return appWeiger(res, 503, 'de AIX-opslag op de pod is nu niet te lezen; er is niets overschreven', 'ideeen opslag kapot');   // B137
    return appWeiger(res, 502, 'AIX is nu niet bereikbaar', 'ideeen uitzondering');
  }
  if (r.status !== 200) res._app.reden = 'ideeen: ' + String(r.j && r.j.fout || '').slice(0, 60);
  else if (route.indexOf('POST /app/ideeen/kaart/') === 0) res._app.reden = 'ideeen ' + route.slice('POST /app/ideeen/'.length);
  else if (route === 'POST /app/ideeen/naar-ideeenbus') res._app.reden = 'ideeen naar-ideeenbus kaart ' + String(d && d.kaart || '').slice(0, 12);
  return appStuur(res, r.status, r.j);
}
// ── einde ideeënbeurs ──
  return { aixInfo, aixVoorJou, aixVoorJouSluit, appIdeeen, ideeen, ideeenInfo };
};
