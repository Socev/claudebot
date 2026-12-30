'use strict';
// server-delen/rij-beurt-item-schijf.js — uit server.js geknipt (regels 19939–20075 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VOORLEES_TEKST_MAX, TEL_AFZEGGEN, TEL_DELEN_MAX, TEL_DELEN_PER_DAG, TEL_LEASE_MS, TEL_RIJ, TEL_TTL_MS, appGeminiStem, appLeesStreng, appSchrijfJson, appSpreektekst, appTeller, appVoorleesDelen, appVraagLeeg, jobs, logError, telKostenRegel, telLuistert, telOnderwegVelden, telStaat, telStuur, telVraagzin } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, TEL_SNEL_MS, TEL_ZELF_AANKONDIG_MS, TEL_ZELF_HERHAAL_MS, ritRonde, telBelletje, telOchtendMp3, telRitSluit, telPraatBezig, telSnelstemAan, telStemDelen, telTussenNieuweVraag, telTussenWeg, telVoorgesproken, podcastDelen, podcastMp3
// ── uit-rij: per beurt één item; op schijf (zonder audio) zodat een herstart geen antwoord kwijtraakt ──
function telRij() {
  if (telStaat.rij) return telStaat.rij;
  let j = null;
  try { j = appLeesStreng(TEL_RIJ, { versie: 1, items: [] }); } catch (e) { logError('tel-rij', e); j = { versie: 1, items: [] }; }
  const nu = Date.now();
  telStaat.rij = (Array.isArray(j.items) ? j.items : []).filter(function (x) { return x && /^[0-9a-f]{16}$/.test(String(x.id)) && typeof x.apparaat === 'string'; });
  // Wat bij de vorige processtart nog liep, komt nooit meer af (een uitrol wacht erop; dit is dus een crash): fout-item.
  let om = 0;
  telStaat.rij.forEach(function (x) { if (x.soort === 'bezig') { x.soort = 'fout'; x.spreek = TEL_AFZEGGEN; x.t_klaar = nu; x.tot = nu + TEL_TTL_MS; om++; } });
  telStaat.rij.forEach(function (x) { if (x.tussen && !x.opzij) x.opzij = nu; if (x.praat) { x.praat = false; x.bewaard = nu; } });   // wv5216/wv5246: het gesprek van vóór de herstart is weg; het antwoord staat in de app en komt terug als hij weer een gesprek opent
     // wv5215: een tussenzin van vóór de herstart hoort nergens meer bij
  if (om) telRijBewaar();
  return telStaat.rij;
}
function telRijBewaar() {
  try { appSchrijfJson(TEL_RIJ, { versie: 1, items: telStaat.rij || [] }); return true; } catch (e) { logError('tel-rij-schrijf', e); return false; }
}
function telOpruim() {
  const nu = Date.now(), rij = telRij();
  try { S.telRitSluit(nu); } catch (e) { logError('tel-rit', e); }   // wv3779: rit dicht als de telefoon stilvalt (minuuttik en elke melding)
  // Een beurt die niet meer loopt maar nooit afkwam (vervallen door de noodstop, job opgeruimd): fout-item, anders blijft
  // 'bezig' staan en houdt hij de grens van 3 bezet.
  let om = false;
  rij.forEach(function (x) {
    const j = typeof jobs !== 'undefined' ? jobs[x.id] : null;
    if (x.soort === 'bezig' && (x.snel ? nu - (x.t_start || 0) > S.TEL_SNEL_MS : (!j || (j.status !== 'pending' && j.status !== 'running' && nu - (j.done_at || 0) > 60000)))) {   // wv3826: snel heeft geen job
      x.soort = 'fout'; x.spreek = TEL_AFZEGGEN; x.t_klaar = nu; x.tot = nu + TEL_TTL_MS; om = true; telWek(x.apparaat);
    }
  });
  // gespeelde items blijven tot hun houdbaarheid (gespeeld is idempotent), maar zonder audio
  const blijf = rij.filter(function (x) { return x.soort === 'bezig' || nu < x.tot; });
  if (blijf.length !== rij.length || om) {
    rij.forEach(function (x) { if (blijf.indexOf(x) < 0) { telKostenRegel(x, x.gespeeld ? 'gespeeld' : 'verlopen'); delete telStaat.audio[x.id]; delete telStaat.delen[x.id]; } });
    telStaat.rij = blijf; telRijBewaar();
  }
}
function telBezig(apparaat) { return telRij().some(function (x) { return x.apparaat === apparaat && x.soort === 'bezig'; }) ? 'ja' : 'nee'; }
function telVolgende(apparaat) {
  const nu = Date.now();
  const open = telRij().filter(function (x) { return x.apparaat === apparaat && x.soort !== 'bezig' && !x.gespeeld && !x.praat && !x.bewaard && nu < x.tot; });   // wv5216: praat = het open gesprek spreekt dit zelf uit; wv5246: bewaard = het gesprek is dicht, nooit meer vanzelf
  // Nooit twee tegelijk (Fable-review diff #1): zolang een uitgegeven item nog speelt (lease loopt, niet gespeeld), wacht de rest.
  // Een aankondiging houdt alleen de ± 20 s van belletje + zin vast; het wachten op een tik heeft geen lease (wv275, Fable #2).
  if (open.some(function (x) { return x.lease_tot > nu; })) return null;
  const eigen = open.find(function (x) { return x.soort !== 'zelf' && !x.opzij && !(x.tussen && x.uitgegeven); });   // wv5215: een tussenzin gaat hooguit één keer mee
  // wv5206: opzij = niet meer vanzelf; vraagt de telefoon hem zelf op, dan telt zijn lease hierboven gewoon
  if (eigen) return eigen;
  // uit zichzelf: meteen, dan één herhaling na TEL_ZELF_HERHAAL_MS; daarna alleen nog met een tik af te spelen (deel n)
  return open.find(function (x) { return x.soort === 'zelf' && !x.opzij && (x.aangeboden_n || 0) < (x.ochtend || x.podcast || x.rit_ronde || x.rit_voorlees ? 1 : 2) && (!x.aangeboden_n || nu - x.aangeboden_t >= S.TEL_ZELF_HERHAAL_MS); }) || null;   // wv4152: het ochtendaanbod zonder herhaling
}
// wv5206 (David 26-12: "de eerste vraag lukte het voorlezen niet, bij de tweede kwam eerst het oude antwoord"). De pod herstartte 2 s nadat
// het antwoord was uitgegeven; de telefoon kreeg geen geluid, en het item bleef 3 min vastgehouden en kwam ná de volgende vraag terug.
// 1. telNietVoorgelezen telt mee in /health lopend.onopgehaald: een uitrol wacht tot het antwoord is afgespeeld. Per item hooguit
//    TEL_VOORLEES_WACHT_MS na zijn laatste teken van leven (klaar, uitgegeven, deel gevraagd), dus een telefoon die weg is houdt niets op.
const TEL_VOORLEES_WACHT_MS = 2 * 60 * 1000;
function telNietVoorgelezen() {
  const nu = Date.now();
  return telStaat.inBehandeling + (S.telPraatBezig ? S.telPraatBezig() : 0) + telRij().filter(function (x) {   // inBehandeling: een vraag die nog wordt uitgeschreven (nog geen beurt)
    if (x.soort === 'bezig' || x.gespeeld || x.opzij || x.bewaard || nu >= x.tot) return false;
    // iets uit zichzelf telt pas als de telefoon de inhoud ophaalt (deel >= 1, niet de aankondiging); een aanbod dat op een tik wacht houdt geen uitrol tegen
    const t = x.soort === 'zelf' ? (x.deel_n ? x.deel_t || 0 : 0) : Math.max(x.t_klaar || 0, x.uitgifte_t || 0, x.deel_t || 0);
    return nu - t < TEL_VOORLEES_WACHT_MS;
  }).length;
}
// 2. Gevraagd geluid dat nooit aankwam (toch een herstart, een crash): vraagt Onderweg weer om werk, dan is zijn poging voorbij en gaat het
//    antwoord meteen opnieuw mee, in plaats van na de lease van 3 min. Alleen Onderweg: zijn lus vraagt pas verder als hij klaar is met
//    voorlezen. Een deel dat wel aankwam (deel_ok) of nog gemaakt wordt (deelOpen) blijft vast: dat kan nog spelen.
function telGeluidMislukt(apparaat) {
  const nu = Date.now(); let los = 0;
  telRij().forEach(function (x) {
    if (x.apparaat !== apparaat || x.soort === 'bezig' || x.soort === 'zelf' || x.tussen || x.gespeeld || x.opzij || !(x.lease_tot > nu)) return;
    if (!(x.deel_t >= x.uitgifte_t) || !x.deel_n || x.deel_ok === x.deel_n || telStaat.deelOpen[x.id] || (x.uitgegeven || 0) >= 4) return;
    x.lease_tot = 0; los++;
  });
  if (los) telRijBewaar();
  return los;
}
// 3. Een nieuwe vraag van dezelfde telefoon: een ouder antwoord waarvan hij het geluid al vroeg, komt niet meer vanzelf vóór het nieuwe.
//    Het staat in de app en blijft op te vragen; het wordt niet als gespeeld geboekt. Nooit opgehaalde antwoorden blijven gewoon in de rij
//    (twee vragen vlak na elkaar = twee antwoorden).
function telOudOpzij(apparaat) {
  if (S.telTussenNieuweVraag) S.telTussenNieuweVraag(apparaat);   // wv5215: de tussenzin van de vorige vraag vervalt altijd, opgehaald of niet
  const nu = Date.now(); let n = 0;
  telRij().forEach(function (x) {
    if (x.apparaat !== apparaat || x.soort === 'bezig' || x.soort === 'zelf' || x.tussen || x.gespeeld || x.opzij || !(x.deel_t >= x.uitgifte_t)) return;
    x.opzij = nu; x.lease_tot = 0; n++;
  });
  if (n) telRijBewaar();
  return n;
}
// Wat hardop gaat: alles tot een regel "Verder in de app:" (of "Verder in Telegram:"), zonder de VRAAG AAN DAVID-regel
// (daarvoor één zin aan het eind), met de regels van Voorlezen in de app. Deterministisch, geen model.
function telSpreektekst(antwoord, waar) {
  waar = waar || 'de app';
  let t = String(antwoord || '').replace(/\r\n?/g, '\n');
  const m = /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:/im.exec(t);
  if (m) t = t.slice(0, m.index);
  let vraag = false;
  t = t.replace(/^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*(.*)$/gm, function (r, z) { if (!appVraagLeeg(z)) vraag = true; return ''; });   // wv1035: 'geen' is geen vraag
  let s = appSpreektekst(t);
  if (s.length > APP_VOORLEES_TEKST_MAX) s = s.slice(0, APP_VOORLEES_TEKST_MAX);
  if (vraag) s = (s ? s + '\n' : '') + 'Ik heb een vraag voor je in ' + waar + '.';
  return s || 'Ik heb een antwoord voor je in ' + waar + '.';
}
function telDelen(x) {
  if (x.ochtend) return ['(ochtendbericht)'];   // wv4152: één deel, de bewaarde mp3 van de briefing (geen stem)
  if (x.podcast) return S.podcastDelen ? S.podcastDelen(x) : [];   // wv5386: bewaarde hoofdstukken, geen stem
  if (x.tussen) return new Array(x.delen_n || 1).fill('(tussenzin)');   // wv5215: het geluid komt uit telTussenDeel
  if (x.rit_ronde && S.ritRonde) return [S.ritRonde.OUD_DEEL];   // wv4739: Onderweg 6.8 vraagt geen deel; tik = de ronde
  if (!telStaat.delen[x.id]) {
    let d = (telStaat.soort[x.apparaat] === 'onderweg' && S.telStemDelen && S.telStemDelen(x.spreek || TEL_AFZEGGEN)) || appVoorleesDelen(x.spreek || TEL_AFZEGGEN);   // wv5215: eerste deel = één korte zin
    if (d.length > TEL_DELEN_MAX) { d = d.slice(0, TEL_DELEN_MAX); d[TEL_DELEN_MAX - 1] += ' De rest staat in de app.'; }
    telStaat.delen[x.id] = d;
    if (x.soort !== 'bezig') { x.k = x.k || {}; x.k.delen = d.length; }
  }
  return telStaat.delen[x.id];
}
// Audio van deel n (0 = aankondiging): één keer maken, in het geheugen tot gespeeld of verlopen.
function telAudio(x, n) {
  const a = telStaat.audio[x.id] = telStaat.audio[x.id] || {};
  if (a[n]) return a[n];
  if (x.podcast && n >= 1 && !S.podcastMp3) return null;
  if ((x.ochtend || x.podcast) && n >= 1) {   // wv4152; wv5386
    a[n] = x.podcast ? S.podcastMp3(x, n) : S.telOchtendMp3(x);
    a[n].catch(function () { if (telStaat.audio[x.id] && telStaat.audio[x.id][n]) delete telStaat.audio[x.id][n]; });
    return a[n];
  }
  const tekst = n === 0 ? x.aankondiging : telDelen(x)[n - 1];
  if (!tekst) return null;
  const al = n >= 1 && S.telVoorgesproken ? S.telVoorgesproken(tekst) : null;   // wv5215: ingesproken terwijl de rest nog werd geschreven
  if (al) {
    x.k = x.k || {}; const mt = x.k.tts = x.k.tts || {};
    a[n] = al.p.then(function (w) { ['ok', 'tekens', 'tok_in', 'tok_uit', 'audio_s'].forEach(function (v) { mt[v] = Math.round(((mt[v] || 0) + (al.meet[v] || 0)) * 10) / 10; }); mt.alvast = (mt.alvast || 0) + 1; return w; }, function () { return appGeminiStem(tekst, mt, { vlug: true }); });
    a[n].catch(function () { if (telStaat.audio[x.id] && telStaat.audio[x.id][n]) delete telStaat.audio[x.id][n]; });
    return a[n];
  }
  if (!appTeller('tel-delen', TEL_DELEN_PER_DAG, 86400000)) return Promise.reject(Object.assign(new Error('dagplafond'), { plafond: true }));
  x.k = x.k || {};
  a[n] = appGeminiStem(tekst, x.k.tts = x.k.tts || {}, { vlug: true });   // wv5215
  if (n === 0 && x.soort === 'zelf') a[n] = a[n].then(S.telBelletje);   // wv275: belletje vóór de aankondiging
  a[n].catch(function () { if (telStaat.audio[x.id] && telStaat.audio[x.id][n]) delete telStaat.audio[x.id][n]; });   // opnieuw proberen mag
  return a[n];
}
function telAntwoordPoll(apparaat, obj) {
  const p = telStaat.polls[apparaat];
  if (!p) return;
  delete telStaat.polls[apparaat];
  clearTimeout(p.timer);
  if (p.res._tel) { p.res._tel.reden = obj.id ? 'item ' + obj.soort : 'leeg (' + (obj.reden || 'tijd') + ')'; if (obj.id) p.res._tel.stil = false; }
  delete obj.reden;
  telStuur(p.res, 200, obj);
}
function telUitgifte(x) {
  // Een aankondiging krijgt alleen een korte lease (belletje + zin) en een teller voor de ene herhaling; de volle lease pas bij deel >= 1.
  if (x.soort === 'zelf') { x.aangeboden_n = (x.aangeboden_n || 0) + 1; x.aangeboden_t = Date.now(); x.lease_tot = Date.now() + S.TEL_ZELF_AANKONDIG_MS; }
  else x.lease_tot = Date.now() + (x.tussen ? Math.min(TEL_LEASE_MS, 20000) : TEL_LEASE_MS);   // wv5215: op een tussenzin wacht het antwoord hooguit 20 s
  x.uitgegeven = (x.uitgegeven || 0) + 1; x.uitgifte_t = Date.now();   // uitgifte_t: wv622 (vrijgeven na een netwerkgat)
  telRijBewaar();
  const uit = { ok: true, id: x.id, soort: x.soort, onderwerp: x.onderwerp || '', delen: telDelen(x).length, aankondigen: x.aankondiging ? 'ja' : 'nee', bezig: telBezig(x.apparaat),
    rest_s: Math.max(0, Math.round((x.tot - Date.now()) / 1000)) };   // wv275: Tasker laat %SocevWacht zo lang staan (Fable diff 2e ronde A)
  return telStaat.soort[x.apparaat] === 'onderweg' ? Object.assign(uit, telOnderwegVelden(x)) : uit;   // wv3700
}
function telWek(apparaat) {
  if (!telStaat.polls[apparaat]) return;
  const x = telVolgende(apparaat);
  if (x) telAntwoordPoll(apparaat, telUitgifte(x));
}
// Na afloop van een /tel-beurt (vanuit appNaBeurt, vóór "opgehaald"): het item klaarzetten en wegschrijven.
// true = staat op schijf (dan mag de beurt als opgehaald tellen).
function telNaBeurt(jobId, antwoord, ok) {
  const x = telRij().find(function (y) { return y.id === jobId; });
  if (!x) return true;
  const nu = Date.now(), js = typeof jobs !== 'undefined' && jobs[jobId] && jobs[jobId].app;
  if (js && js.snel) antwoord = String(antwoord || '').replace(/\n+\*Bron: [^\n]*\*\s*$/, '');   // wv5215: de bronregel van een snel antwoord staat in de app, niet voorlezen
  x.soort = ok && antwoord ? 'antwoord' : 'fout';
  x.spreek = x.soort === 'fout' ? TEL_AFZEGGEN : telSpreektekst(antwoord);
  x.rest = x.soort !== 'fout' && /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:/im.test(String(antwoord || ''));   // wv3700: Onderweg toont "Lees de rest"
  x.vraag = x.soort !== 'fout' ? telVraagzin(antwoord) : null;   // wv3770: het autodashboard toont de Ja/Nee-vraag met JA / NEE
  const jv = typeof jobs !== 'undefined' && jobs[jobId] && jobs[jobId].app ? jobs[jobId].app.vraag : null;   // wv3862: vraag-id voor de vingerafdruk-JA
  x.vraag_hash = x.vraag && jv && /^[a-f0-9]{8}$/.test(String(jv.hash)) ? jv.hash : null;
  x.t_klaar = nu; x.tot = nu + TEL_TTL_MS; delete telStaat.delen[x.id]; delete telStaat.audio[x.id];
  const jr = typeof jobs !== 'undefined' && jobs[jobId] && jobs[jobId].result;
  x.k = x.k || {};
  x.k.claude = jr && jr.verbruik ? jr.verbruik : null; x.k.beurt_s = x.t_start ? Math.round((nu - x.t_start) / 100) / 10 : null;
  x.k.spreek_tekens = x.spreek.length;
  if (typeof S.telGehoord !== 'undefined' && S.telGehoord) S.telGehoord.klaar(x, telDelen(x));   // wv5395
  if (x.vr && S.telTussenWeg) S.telTussenWeg(x.vr);   // wv5215: het antwoord is er; een tussenzin die nog niet weg is, vervalt
  // Luistert de telefoon, dan deel 1 alvast maken (snel geluid); anders pas als hij het vraagt.
  const alvast = !x.praat && !x.bewaard && !x.gespeeld && telLuistert(x.apparaat) && !telStaat.gestopt;   // wv5216: in een gesprek spreekt het model
  if (alvast) { const p = telAudio(x, 1); if (p) p.catch(function () {}); }
  const goed = telRijBewaar();
  telWek(x.apparaat);
  if (alvast && S.telSnelstemAan && S.telSnelstemAan() && telDelen(x).length > 1) { const p = telAudio(x, 2); if (p) p.catch(function () {}); }   // wv5215: deel 2 ook, het eerste deel is kort
  return goed;
}
  return { telAntwoordPoll, telAudio, telBezig, telDelen, telGeluidMislukt, telNaBeurt, telNietVoorgelezen, telOpruim, telOudOpzij, telRij, telRijBewaar, telSpreektekst, telUitgifte, telVolgende, telWek };
};
