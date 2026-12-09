'use strict';
// server-delen/ploeg.js — uit server.js geknipt (regels 30801–30991 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, VAULT, VV, appN8n, appN8nZend, appSbRpc, appStaat, appStuur, appTelegram, appTeller, appVastBeheerDicht, appVersOk, appWeiger, boxGeenGrendel, fs, logError, path, ringkaartRijen, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Ploeg-register (wv1707, OVIS M4a; ontwerplijnen § 6) ──
// GET /app/werkers: alle agents, wachters, managers en routines uit werkers.js, met het live rooster en aan/uit uit n8n (de actieve
// workflows, 25 per pagina, alleen hun triggerknopen bewaard, 5 min buffer, één lezing tegelijk) en de hartslag (dezelfde 60 s-buffer als de ringkaart). Alleen lezen; Nu draaien blijft /app/managers/ronde. Vaste plek:
// geen sessie, skill, bron, uitkomst, id's of namen in de check. Ontbreekt werkers.js in de release (terugrol), dan 404 en toont de app de Ploeg zonder register.
const WERKERS_MOD = (function () { const p = path.join(__dirname, 'werkers.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('werkers', e); return null; } })();
const WERKERS_N8N_MS = 5 * 60000;
let werkersN8n = null;   // { t, l } of null; l = null bij een fout
let werkersN8nBezig = null;   // de lopende lezing: gelijktijdige verzoeken delen hem (Opus-review wv1707 #6)
async function werkersWorkflowsLees() {
  let l = null;
  try {
    l = [];
    let cursor = null, n = 0;
    do {   // 25 per pagina: elke pagina heeft de eigen 8 s van appN8n (de hele lijst is ± 4,7 MB; Opus-review #7)
      const j = await appN8n('/workflows?limit=25&active=true&excludePinnedData=true' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!j || !Array.isArray(j.data)) throw new Error('n8n: antwoord zonder lijst');
      j.data.forEach(function (w) { if (w && w.active && !w.isArchived) l.push(WERKERS_MOD.kaal(w)); });
      cursor = j.nextCursor;
    } while (cursor && ++n < 40);
    if (cursor) throw new Error('n8n: meer dan 40 pagina\'s');
    werkersN8n = { t: Date.now(), l: l };
  } catch (e) { logError('app-werkers', e); l = null; werkersN8n = { t: Date.now() - WERKERS_N8N_MS + 30000, l: null }; }   // fout: 30 s niet opnieuw
  return l;
}
async function werkersWorkflows() {
  if (werkersN8n && Date.now() - werkersN8n.t < WERKERS_N8N_MS) return werkersN8n.l;
  if (!werkersN8nBezig) werkersN8nBezig = werkersWorkflowsLees().finally(function () { werkersN8nBezig = null; });
  return werkersN8nBezig;
}
let werkersLaatst = null;   // voor /health: { t, n8n_actief, ontbreekt, niet_actief, hartslag_zonder_werker }
async function appWerkers(req, res, a) {
  if (!WERKERS_MOD) return appWeiger(res, 404, 'Het Ploeg-register zit niet in deze versie van de pod', 'werkers ontbreekt');
  appStaat.tellers.werkers = appStaat.tellers.werkers || [];
  if (!appTeller('werkers', 300, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens werkers');
  let uit;
  try {
    const wf = await werkersWorkflows();
    const hs = typeof ringkaartRijen === 'function' ? await ringkaartRijen() : null;
    const sk = await werkersSchakelaars(false);   // wv1733
    uit = WERKERS_MOD.stand({ workflows: wf, hartslag: hs, schakelaars: sk });
    // wv1901: alles zichtbaar; schakelen is beheer. Sinds wv2547 ook op een vaste plek (verse vingerafdruk), behalve als APP_VAST_BEHEER_DICHT
    if (appVastBeheerDicht(a)) Object.keys(uit.groepen || {}).forEach(function (g) { (uit.groepen[g] || []).forEach(function (k) { k.kan = []; }); });
    const c = uit.check;
    werkersLaatst = { t: new Date().toISOString(), n8n_actief: c.n8n_actief, ontbreekt: c.ontbreekt ? c.ontbreekt.length : null,
      niet_actief: c.niet_actief ? c.niet_actief.length : null, hartslag_zonder_werker: c.hartslag_zonder_werker ? c.hartslag_zonder_werker.length : null };
  } catch (e) { logError('app-werkers', e); return appWeiger(res, 500, 'fout op de pod', 'werkers uitzondering'); }
  res._app.stil = true;   // de app ververst zolang de Ploeg in beeld is
  return appStuur(res, 200, Object.assign({ ok: true }, uit));
}
function werkersInfo() { return { aan: !!WERKERS_MOD, werkers: WERKERS_MOD ? WERKERS_MOD.WERKERS.length : 0, laatst: werkersLaatst }; }
// ── wv1733 (OVIS M4b): schakelaar per werker (ontwerplijnen § 6.2) ──
// POST /app/werkers/schakel {id, actie: uit|pauze|aan}. uit = één knop (alleen uitzetbare n8n-werkers); pauze = 1 uur, alleen voor wat
// niet uit mag, met vingerafdruk; aan = altijd met vingerafdruk. De stand staat in Supabase machinekamer.schakelaar (RPC's
// mk_schakelaar_*): de Stiltewachter en de Data Manager lezen daar "uit door David" en alarmeren dan niet. Uit/pauze schrijft eerst de
// rij en deactiveert dan n8n (mislukt dat, dan gaat de rij weer weg); aan activeert eerst en wist dan de rij. n8n publiceert bij
// activeren de nieuwste versie (gemeten 27-10 op een wegwerpworkflow): staat er sinds het uitzetten een concept klaar, dan weigert
// aanzetten en gaat het via de machinekamer. Nooit archiveren of verwijderen (grondwet 6). Een verlopen pauze zet de pod-tik aan.
const WERKERS_SCHAKEL_MS = 30 * 1000;
let werkersSchakel = null;   // { t, l } ; l = rijen of null bij een meetfout
const werkersSchakelBezig = new Set();   // één schakeling tegelijk per werker (route en pauze-tik)
async function werkersSchakelaars(vers) {
  if (!vers && werkersSchakel && Date.now() - werkersSchakel.t < WERKERS_SCHAKEL_MS) return werkersSchakel.l;
  let l = null;
  try { const j = await appSbRpc('mk_schakelaar_stand', {}); l = j && Array.isArray(j.rijen) ? j.rijen : null; if (!l) throw new Error('schakelaarstand zonder rijen'); }
  catch (e) { logError('werkers-schakel', e); l = null; }
  werkersSchakel = { t: l ? Date.now() : Date.now() - WERKERS_SCHAKEL_MS + 5000, l: l };   // een meetfout maar 5 s bewaren
  return l;
}
function werkerBoxRij(kop, regels) {
  try {
    return VV().wijzig(path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md'), function (t) {
      const eerste = /\n## \[[a-z]{2,16}\] \d{4}-\d{2}-\d{2}/.exec(t);
      const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
      return eerste ? t.slice(0, eerste.index) + '\n## [log] ' + tijd + ' — ' + kop + '\n' + regels.map(function (r) { return '- ' + r; }).join('\n') + '\n' + t.slice(eerste.index) : null;
    }, { grendel: 5, geenGrendel: boxGeenGrendel });   // wv1944 R3: eerst de mapgrendel van vault_veilig.wijzig (hooguit 5 s), dan pas lezen
  } catch (e) { logError('werkers-box', e); return false; }
}
const werkerKlok = function (iso) { return new Date(iso).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }); };
// → { ok, al } of { fout }
async function werkerAanzetten(w, sk) {
  const wf = await appN8n('/workflows/' + encodeURIComponent(w.n8n));
  if (wf && wf.isArchived) return { fout: 'de workflow is gearchiveerd in n8n' };
  if (wf && wf.active) { await appSbRpc('mk_schakelaar_wis', { p_werker: w.id }); return { ok: true, al: true }; }
  if (!sk || !sk.versie || !wf || wf.versionId !== sk.versie)
    return { fout: 'in n8n staat sinds het uitzetten een nieuwe, niet-gepubliceerde versie klaar; aanzetten zou die meteen live zetten. Dat gaat via de machinekamer' };
  await appN8nZend('POST', '/workflows/' + encodeURIComponent(w.n8n) + '/activate');
  await appSbRpc('mk_schakelaar_wis', { p_werker: w.id });
  return { ok: true };
}
async function appWerkerSchakel(req, res, a, s, d) {
  if (!WERKERS_MOD || typeof WERKERS_MOD.schakelKeuze !== 'function') return appWeiger(res, 404, 'De schakelaar zit niet in deze versie van de pod', 'schakel ontbreekt');
  if (appVastBeheerDicht(a)) return appWeiger(res, 403, 'niet op een vaste plek', 'schakel vaste plek');   // ook APP_BEHEER_ROUTES (wv1901; sinds wv2547 uit)
  const id = String(d.id == null ? '' : d.id).slice(0, 80), actie = String(d.actie == null ? '' : d.actie);
  const w = Object.prototype.hasOwnProperty.call(WERKERS_MOD.PER_ID, id) ? WERKERS_MOD.PER_ID[id] : null;
  const rijen = await werkersSchakelaars(true);
  if (!rijen) return appWeiger(res, 503, 'de schakelaarstand is nu niet leesbaar; probeer het zo nog eens', 'schakel stand onleesbaar');
  const sk = rijen.filter(function (r) { return r && r.werker === id; })[0] || null;
  const k = WERKERS_MOD.schakelKeuze(w, actie, sk);
  if (k.fout) return appWeiger(res, k.status || 400, k.fout, 'schakel ' + actie);
  if (k.al) return appStuur(res, 200, { ok: true, al: true, id: id });
  if (werkersSchakelBezig.has(id)) return appWeiger(res, 409, 'er loopt al een schakeling voor deze werker', 'schakel bezig');   // Opus-review wv1733 KAN-1
  // pas na de keuzeregels: geen vingerafdruk verspillen aan iets dat toch niet mag (zoals de modellenwissel)
  const versEis = k.vers || (a && a.soort === 'vast');   // wv2547: op een vaste plek elke schakeling met de vingerafdruk van dat apparaat
  if (versEis && !appVersOk(a, s)) { res._app.reden = 'schakel, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig met je vingerafdruk', vers_nodig: true }); }
  appStaat.tellers.schakel = appStaat.tellers.schakel || [];
  if (!appTeller('schakel', 20, 3600000)) return appWeiger(res, 429, 'te vaak geschakeld dit uur', 'grens schakel');
  if (versEis) s.vers_tot = 0;   // één vingerafdruk = één schakeling
  const door = 'David (app, ' + String(a && a.naam || 'apparaat').slice(0, 60) + ')';
  werkersSchakelBezig.add(id);   // de has-toets staat vóór de vingerafdruk; hiertussen geen await
  try {
    if (actie === 'aan') {
      const r = await werkerAanzetten(w, sk);
      if (r.fout) return appWeiger(res, 409, r.fout, 'schakel aan geweigerd');
      res._app.reden = 'schakel aan ' + w.id;
    } else {
      const wf = await appN8n('/workflows/' + encodeURIComponent(w.n8n));
      if (!wf || !wf.active) return appWeiger(res, 409, 'staat al uit in n8n, niet via deze knop; aanzetten gaat via de machinekamer', 'schakel al inactief');
      if (!wf.activeVersionId) return appWeiger(res, 409, 'n8n geeft geen gepubliceerde versie; uitzetten via de machinekamer', 'schakel geen versie');
      // Opus-review wv1733 M1/Z1: staat er al een concept klaar, dan zou aanzetten (ook na een pauze) dat concept publiceren of weigeren
      if (wf.versionId !== wf.activeVersionId) return appWeiger(res, 409, 'in n8n staat een niet-gepubliceerde wijziging klaar; ' + (actie === 'uit' ? 'uitzetten' : 'pauzeren') + ' gaat nu via de machinekamer', 'schakel concept klaar');
      // het einde van een pauze rekent de databank uit (now() + 60 min), niet de podklok (Opus-review KAN-2)
      const rij = await appSbRpc('mk_schakelaar_zet', { p_werker: w.id, p_n8n_id: w.n8n, p_stand: actie, p_tot: actie === 'pauze' ? new Date(Date.now() + WERKERS_MOD.PAUZE_MS).toISOString() : null,
        p_componenten: w.hartslag || [], p_versie: String(wf.activeVersionId), p_door: door, p_notitie: actie === 'uit' ? 'uit door David' : 'pauze door David' });
      const tot = rij && rij.tot ? String(rij.tot) : new Date(Date.now() + WERKERS_MOD.PAUZE_MS).toISOString();
      try { await appN8nZend('POST', '/workflows/' + encodeURIComponent(w.n8n) + '/deactivate'); }
      catch (e) {
        logError('werkers-schakel', e);
        // Opus-review M2: een time-out kan toch gelukt zijn. Staat hij nu uit, dan blijft de rij (anders zet niemand hem weer aan)
        let nog = null;
        try { nog = await appN8n('/workflows/' + encodeURIComponent(w.n8n)); } catch (e3) { logError('werkers-schakel', e3); }
        if (!nog || nog.active !== false) {
          if (nog) await appSbRpc('mk_schakelaar_wis', { p_werker: w.id }).catch(function (e2) { logError('werkers-schakel', e2); });
          return appWeiger(res, 502, nog ? 'n8n weigerde het uitzetten; er is niets veranderd' : 'n8n antwoordde niet; kijk zo in de Ploeg wat de stand is', 'schakel deactivate');
        }
      }
      werkerBoxRij(w.naam + (actie === 'uit' ? ' uitgezet' : ' gepauzeerd tot ' + werkerKlok(tot)) + ' door David (Ploeg-schakelaar, automatisch)', [
        'status: afgehandeld (ter kennis; ' + (actie === 'uit' ? 'aanzetten kan David in de app, Machinekamer › Ploeg' : 'de pod zet hem na het uur zelf weer aan') + ')',
        'van: pod werkers-schakelaar (server.js, wv1733), ' + door,
        'gemeten: n8n-workflow `' + w.n8n + '` gedeactiveerd; gepubliceerde versie bewaard in machinekamer.schakelaar' + ((w.hartslag || []).length ? '; hartslag ' + w.hartslag.join(', ') : '; geen hartslagcomponent'),
        'gevolg: ' + w.naam + ' start geen runs ' + (actie === 'uit' ? 'tot David hem aanzet' : 'tot ' + werkerKlok(tot)) + '. Stiltewachter en Data Manager tellen dit niet als storing.']);
      res._app.reden = 'schakel ' + actie + ' ' + w.id;
    }
  } catch (e) { logError('werkers-schakel', e); return appWeiger(res, 502, 'n8n of de databank gaf een fout; kijk zo in de Ploeg wat de stand is', 'schakel uitzondering'); }
  finally { werkersSchakelBezig.delete(id); werkersN8n = null; werkersSchakel = null; }
  return appStuur(res, 200, { ok: true, id: id, actie: actie });
}
// Verlopen pauze: de pod zet hem weer aan (elke 2 min, alleen de primaire echte pod). Lukt het niet, één box-rij per pauze; de
// Stiltewachter ziet een pauze 30 min na het einde weer als gewone stilte.
const werkersPauzeGemeld = new Set();
let werkersUitGekeken = 0;
let werkersPauzeBezig = false;
async function werkersPauzeTik() {
  if (!WERKERS_MOD || typeof WERKERS_MOD.schakelKeuze !== 'function' || !SERVER_ECHT || !rolPrimair() || werkersPauzeBezig) return;
  werkersPauzeBezig = true;
  try {
    const rijen = await werkersSchakelaars(true);
    const kijkUit = ++werkersUitGekeken % 15 === 1;   // uit-rijen ± elk half uur nalopen, niet elke tik
    for (const r of (rijen || [])) {
      if (!r || werkersSchakelBezig.has(r.werker)) continue;
      const w = Object.prototype.hasOwnProperty.call(WERKERS_MOD.PER_ID, r.werker) ? WERKERS_MOD.PER_ID[r.werker] : null;
      if (r.stand === 'uit') {   // Opus-review Z2: draait de workflow toch (met de hand aangezet, of de wis mislukte), dan weg met de rij
        if (!w || !w.n8n || !kijkUit) continue;
        try { const wf = await appN8n('/workflows/' + encodeURIComponent(w.n8n)); if (wf && wf.active === true) { await appSbRpc('mk_schakelaar_wis', { p_werker: r.werker }); werkersN8n = null; schrijfLog(S.nu() + ' werkers: ' + r.werker + ' draait weer, uit-rij gewist'); } }
        catch (e) { logError('werkers-pauze', e); }
        continue;
      }
      if (r.stand !== 'pauze' || !r.verlopen) continue;
      let uit;
      werkersSchakelBezig.add(r.werker);
      try { uit = w && w.n8n ? await werkerAanzetten(w, r) : { fout: 'werker niet (meer) in het register' }; }
      catch (e) { uit = { fout: String(e && e.message || e).slice(0, 160) }; }
      finally { werkersSchakelBezig.delete(r.werker); }
      if (uit.ok) { werkersN8n = null; schrijfLog(S.nu() + ' werkers: pauze voorbij, ' + r.werker + ' weer aan'); continue; }
      const sleutel = r.werker + '|' + r.sinds;
      if (werkersPauzeGemeld.has(sleutel)) continue;
      werkersPauzeGemeld.add(sleutel);
      // Opus-review M3: de box leest David niet; voor wat niet uit mag één bericht in de machinekamer, met wat er nodig is
      if (w && w.uitzetbaar === false && typeof appTelegram === 'function')
        appTelegram('Ploeg: ' + w.naam + ' had een pauze tot ' + werkerKlok(r.tot) + ', maar Socev kreeg hem niet weer aan (' + String(uit.fout).slice(0, 160) +
          '). Hij draait nu niet. Nodig: in n8n activeren, of in de app op Aanzetten drukken.').catch(function () {});
      werkerBoxRij((w ? w.naam : r.werker) + ': pauze voorbij maar niet weer aangezet (Ploeg-schakelaar, automatisch)', [
        'status: open', 'van: pod werkers-pauze (server.js, wv1733)',
        'gemeten: pauze tot ' + werkerKlok(r.tot) + '; aanzetten mislukte: ' + uit.fout,
        'gevolg als er niets gebeurt: ' + (w ? w.naam : r.werker) + ' blijft uit; de Stiltewachter telt hem 30 min na het einde weer als stil',
        'voorstel: in n8n nakijken en activeren, dan `mk_schakelaar_wis(\'' + r.werker + '\')`']);
    }
  } catch (e) { logError('werkers-pauze', e); }
  finally { werkersPauzeBezig = false; }
}
if (typeof SERVER_ECHT !== "undefined" && SERVER_ECHT) { setInterval(function () { werkersPauzeTik(); }, 2 * 60000).unref(); }
// ── einde Ploeg-register ──
  return { appWerkerSchakel, appWerkers, werkerBoxRij, werkersInfo };
};
