'use strict';
// server-delen/nachtketen.js — uit server.js geknipt (regels 25688–25957 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { NACHTKETEN_DIR, OVIS_NACHT_MAX_MS, SERVER_ECHT, appBriefingRustStap, appN8n, appPortieOpruimStap, appSbRpc, appWeesVast, avgSpiegelRonde, boxArchief, contactringen, deadlineVerlopenStap, fs, gezondheidWeekStap, herstelReferentie, imagineNachtKaartStap, imagineNachtStap, intakePublicatie, intakeVoorstelMaak, jobs, logError, loketOchtendEditie, mlStraatNacht, mailStemProfielRonde, nachtketenAan, onderhoud, ovis, ovisAgenda, ovisAms, ovisBiblioRonde, ovisBoxRij, ovisDeadlines, ovisKalender, ovisLoopt, ovisNachtRonde, ovisStaatLees, path, rolPrimair, sb2BerichtenAan, sb2BerichtenRonde, sb2Datumcontrole, sb2Feitenlijst, sb2Nacht, sb2Proefloper, sb2ProefloperAan, sb2Steekwoorden, sb2SteekwoordenAan, sb2SynapsenAan, sb2SynapsenRonde, sb2Zoekindex, sb2Zoekleer, schrijfLog, scriptsVeeg, systeemoverzicht, takeoutWachterRonde, uitrolWacht, uitwijkCred, uitwijkSleutelkopie, weerOchtend, werkbomenOpruimRonde } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): besluitenlijstMaak, entiteitNuMaak, ghawaOchtendStap, mlWeekboek, nu, pmaExportStap, preventorNacht, promedicoBotsingen, rol, secondbrain, tripperBoekingenStap
// ── Nachtketen (wv1868, SB2 fase 3d; ontwerp vault "01_Ontwikkeling/Second Brain 2.0 - fase 3 intake, nachtketen en schrijvers (ontwerp
// 28-10-2026).md" § 4; logica en waarom in nachtketen.js) ──
// Elke minuut (echte pod, rol primair, vlag aan). Stappen in volgorde; elke stap gebruikt hetzelfde object en dezelfde stempel als zijn oude
// klok (Opus-review MOET 6), zodat de vlag in beide richtingen niets dubbel draait. Geen nieuwe stap zolang een uitrol op stilte wacht
// (MOET 5) of de onderhoudsstand aan is. /health.nachtketen.lopend telt in uitrol.sh mee. Ontbreekt nachtketen.js: geen keten en de oude
// klokken lopen gewoon (nachtketenActief).
const NACHT_N8N = {
  nachtconsolidatie: { id: 'lKcF3Oxt8WVeELPJ', naam: 'nachtconsolidatie', vanaf: [3, 0] },
  rawInput: { id: 'vNsdkyTQIaGhU0Fj', naam: 'raw_input', vanaf: [5, 0] },
  teams: { id: 'vmFrhWxNc7KrpdIL', naam: 'teams', vanaf: [5, 30] },
  whatsapp: { id: 'agntIie8d9mqOlm6', naam: 'whatsapp-consolidatie', vanaf: [5, 45] }
};
const NACHTRIJ_CHAT = '40687';   // het kanaal waarin n8n de nachtbeurten achter elkaar zet (§ 2.2)
function nachtAmsVan(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  return { datum: p.year + '-' + p.month + '-' + p.day, uur: Number(p.hour), min: Number(p.minute) };
}
function nachtrijPodBezig() {
  for (const id in jobs) { const j = jobs[id]; if (j && !j.agent && String(j.chat_id) === NACHTRIJ_CHAT && (j.status === 'pending' || j.status === 'running')) return true; }
  return Object.keys(appWeesVast).some(function (id) { return String(appWeesVast[id]).indexOf(NACHTRIJ_CHAT) >= 0; });
}
const NK_MOD = (function () { const p = path.join(__dirname, 'nachtketen.js'); try { return fs.existsSync(p) ? require(p) : null; } catch (e) { logError('nachtketen', e); return null; } })();
// voorwaarde: n8n-schrijvers klaar, of na het vangnet toch (met onvolledig als dat zo is afgesproken)
function nachtN8nVoorwaarde(lijst, vangnet, onvolledig) {
  return async function (ctx) {
    const a = ctx.ams, voorbij = a.uur * 60 + a.min >= vangnet[0] * 60 + vangnet[1];
    let r;
    try { r = await NK_MOD.n8nKlaar(lijst, appN8n, a, nachtAmsVan, nachtrijPodBezig); } catch (e) { r = { klaar: false, reden: String(e && e.message || e).slice(0, 80) }; }
    if (r.klaar) return { ga: true, notitie: r.notitie || null };
    if (!voorbij) return { wacht: r.reden };
    return onvolledig ? { ga: true, onvolledig: 'vangnet ' + vangnet.join(':') + ' (' + r.reden + ')' } : { ga: true, notitie: 'vangnet ' + vangnet.join(':') + ' (' + r.reden + ')' };
  };
}
function nachtDagStap(k) {   // dagronde/veeg via doe(): { al_gedaan } | { bezig } | { exit }
  return async function (ctx) {
    if (!k || typeof k.doe !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
    const u = await k.doe({ ams: ctx.ams, opSpawn: ctx.opSpawn });
    if (u && u.bezig) return { wacht: 'loopt al' };
    if (u && u.al_gedaan) return { ok: true, al_gedaan: true };
    return u && u.exit === 0 ? { ok: true, detail: { ms: u.ms } } : { ok: false, reden: 'exit ' + (u ? u.exit : '?'), detail: { ms: u && u.ms } };
  };
}
function nachtOvisVrij() { return !(ovisLoopt.nu && Date.now() - ovisLoopt.sinds < OVIS_NACHT_MAX_MS + 60000); }
const nachtketen = (function () {
  if (!NK_MOD) return null;
  try {
    const st = [
      { naam: 'ovis-nacht', start_na: [1, 0], limiet_min: 20, pogingen: 3, doe: async function (ctx) {
        if (!ovis) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const t = ovisAms(), s = ovisStaatLees();
        if (s.nacht_datum === ctx.datum) return { ok: true, al_gedaan: true };
        if (!nachtOvisVrij()) return { wacht: 'ovis ' + ovisLoopt.nu };
        ovisLoopt.nu = 'nacht'; ovisLoopt.sinds = Date.now();
        try {
          const r = await ovisNachtRonde({ datum: ctx.datum, klok: t.klok }, { buitenVenster: true, opSpawn: ctx.opSpawn });
          return r.ok ? { ok: true, detail: { paginas: r.nacht.paginas, blokken: r.nacht.blokken } } : { ok: false, reden: 'ovis-nacht mislukt', meld: true, detail: { fouten: r.nacht.fouten } };
        } finally { ovisLoopt.nu = null; }
      } },
      { naam: 'sb2-linter-manifest', na: ['ovis-nacht'], limiet_min: 35, pogingen: 2, meldtZelf: true, doe: async function (ctx) {
        if (!sb2Nacht) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const u = await sb2Nacht.tik({ ams: ctx.ams, keten: true, onderhoud: function () { return !!onderhoud.stand().aan; }, opSpawn: ctx.opSpawn });
        if (!u) return { wacht: 'loopt al' };
        if (u.overgeslagen) return { wacht: u.overgeslagen };
        if (u.al_gedaan) return { ok: true, al_gedaan: true };
        return u.ok ? { ok: true, detail: { linter: u.linter.exit, manifest: u.manifest.exit === null ? 'al' : u.manifest.exit, verschil: u.verschil && u.verschil.totaal } }
          : { ok: false, reden: 'linter ' + u.linter.exit + ' manifest ' + u.manifest.exit + (u.opruimen ? ' (opruimen overgeslagen)' : '') };
      } },
      { naam: 'bibliothecaris', start_na: [2, 30], na: ['sb2-linter-manifest'], limiet_min: 15, pogingen: 2, inProces: true, meldtZelf: true, doe: async function (ctx) {
        if (!ovis) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const t = ovisAms(), s = ovisStaatLees();
        if (s.biblio_datum === ctx.datum) return { ok: true, al_gedaan: true };
        if (!nachtOvisVrij()) return { wacht: 'ovis ' + ovisLoopt.nu };
        ovisLoopt.nu = 'bibliothecaris'; ovisLoopt.sinds = Date.now();
        try {
          const r = await ovisBiblioRonde({ datum: ctx.datum, klok: t.klok }, s);
          return r.ok ? { ok: true, detail: { open: r.open, nieuw: r.nieuw } } : { ok: false, reden: 'bibliothecaris: ' + String(r.zin || '').slice(0, 80) };
        } finally { ovisLoopt.nu = null; }
      } },
      // wv1869 (SB2 fase 3b): publicatieservice (bronnotities + register), ná de Bibliothecaris; met de schakelaar uit: al_gedaan
      { naam: 'intake-publicatie', start_na: [2, 40], na: ['bibliothecaris'], limiet_min: 15, pogingen: 2, inProces: true, doe: async function () {
        if (!intakePublicatie) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const r = await intakePublicatie.ronde();
        if (r.uit) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
        if (r.wacht) return { wacht: r.wacht };
        const d = { in_scope: r.in_scope, geschreven: r.geschreven, gelijk: r.gelijk, afgerond: r.afgerond, geblokkeerd: r.geblokkeerd, tussendoor: r.tussendoor };
        return r.fout ? { ok: false, reden: 'publicatie: ' + r.fout + ' fout(en)' + (r.reden ? ' (' + r.reden.slice(0, 60) + ')' : ''), detail: d } : { ok: true, detail: d };
      } },
      // wv1945 (SB2 fase 3c): voorstelservice + sweep Tolgaarde, ná de publicatie (bronnotities bestaan dan); met de schakelaar uit: al_gedaan
      { naam: 'intake-voorstel', start_na: [2, 42], na: ['intake-publicatie'], limiet_min: 20, pogingen: 2, inProces: true, doe: async function () {
        const m = intakeVoorstelMaak();
        if (!m) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const r = await m.ronde();
        if (r.uit) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
        if (r.wacht) return { wacht: r.wacht };
        const d = { kandidaten: r.kandidaten, naar_model: r.naar_model, aanroepen: r.aanroepen, goedgekeurd: r.goedgekeurd, claims_nieuw: r.claims_nieuw, paginas: r.paginas, geschreven: r.geschreven, geblokkeerd: r.geblokkeerd, model_fout: r.model_fout };
        return r.fout ? { ok: false, reden: 'voorstel: ' + r.fout + ' fout(en)' + (r.reden ? ' (' + r.reden.slice(0, 60) + ')' : ''), detail: d } : { ok: true, detail: d };
      } },
      // wv2383 (SB2 fase 6 § 6.2): berichtverbindingen (vermeldingen uit afzender/ontvangers + target_org_id) ná de voorstelservice en vóór
      // de synapsen; met de schakelaar uit: al_gedaan
      { naam: 'sb2-berichten', start_na: [2, 43], na: ['intake-voorstel'], limiet_min: 10, pogingen: 2, inProces: true, doe: async function () {
        if (!sb2BerichtenAan()) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
        return sb2BerichtenRonde();
      } },
      // wv2022 (SB2 fase 6f): synapsen ná de voorstelservice (claims van vannacht) en vóór de proefloper; met de schakelaar uit: al_gedaan
      // wv2383: ook ná sb2-berichten (de vermeldingen van vannacht)
      { naam: 'sb2-synapsen', start_na: [2, 43], na: ['intake-voorstel', 'sb2-berichten'], limiet_min: 5, pogingen: 2, inProces: true, doe: async function () {
        if (!sb2SynapsenAan()) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
        return sb2SynapsenRonde();
      } },
      // wv1963 (SB2 fase 6c): proefloper ná de publicatie (L3 leest de stand van vannacht); met de schakelaar uit: al_gedaan. meldtZelf:
      // een mislukte ronde meldt socev-run zelf (box + bericht), rood per proef schrijft het script (review wv1963 ZOU 1).
      // wv2022: ook ná sb2-synapsen, zodat de rij SYN (synapse = bron) de herberekening van vannacht ziet
      { naam: 'sb2-proefloper', start_na: [2, 45], na: ['intake-publicatie', 'sb2-synapsen'], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: async function (ctx) {
        if (!sb2ProefloperAan()) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
        return nachtDagStap(sb2Proefloper)(ctx);
      } },
      // wv1962 (SB2 fase 6a): na podstaat (± 00:30) en ná de 01:xx-nachtgrendel; in-process, zelf begrensd (rclone 3 min, reconcile 5 min)
      { naam: 'sb2-herstelreferentie', start_na: [2, 5], limiet_min: 10, pogingen: 2, inProces: true, doe: async function (ctx) {
        if (!herstelReferentie) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return herstelReferentie.ronde(ctx);
      } },
      // wv2041: versleutelde n8n-credentials naar de R230, na het versiebriefje (02:45) en vóór uitwijk-sync (03:30); meldt zelf (box #uitwijk-cred-auto)
      { naam: 'uitwijk-cred', start_na: [3, 10], limiet_min: 20, pogingen: 2, inProces: true, meldtZelf: true, doe: async function (ctx) {
        if (!uitwijkCred) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return uitwijkCred.ronde(ctx);
      } },
      // wv3893: versleutelde uitwijksleutels van de R230 naar Drive + NAS thuis, ná uitwijk-cred (verse n8n-export); meldt zelf (box #uitwijk-sleutelkopie-auto)
      { naam: 'uitwijk-sleutelkopie', start_na: [3, 15], na: ['uitwijk-cred'], limiet_min: 10, pogingen: 2, inProces: true, meldtZelf: true, doe: async function (ctx) {
        if (!uitwijkSleutelkopie) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return uitwijkSleutelkopie.ronde(ctx);
      } },
      { naam: 'ovis-agenda', start_na: [3, 30], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: nachtDagStap(ovisAgenda) },
      // wv3145 (Promedico-agenda fase 2): ná de Google-spiegel (ook na een fout daarvan: dan niet-beoordeelbaar-pagina's en geen rij) de
      // botsingenpagina's + hooguit één ochtend_buffer-rij bron promedico; een fout meldt de keten (meldtZelf false)
      { naam: 'promedico-botsingen', start_na: [3, 35], na: ['ovis-agenda'], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        if (!S.promedicoBotsingen) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return S.promedicoBotsingen.doe({ ams: ctx.ams });
      } },
      { naam: 'ovis-deadlines', start_na: [3, 45], na: ['ovis-agenda'], limiet_min: 5, pogingen: 2, meldtZelf: true,
        voorwaarde: nachtN8nVoorwaarde([NACHT_N8N.nachtconsolidatie], [3, 55], false), doe: nachtDagStap(ovisDeadlines) },
      // wv4717 (systeemreview 8-12, B6): verlopen regels (> 14 dagen over datum) uit ## Actueel van het deadline-register ongewijzigd naar
      // ## Afgehandeld met een VERLOPEN-merkteken (deadline-lijstje.js sluitVerlopen; niets gewist). Ná ovis-deadlines (de nachtconsolidatie van
      // 03:00 heeft dan geschreven); alleen primair, onder de vaultgrendel. Een fout meldt de keten (meldtZelf false).
      { naam: 'deadline-verlopen', start_na: [3, 50], na: ['ovis-deadlines'], limiet_min: 2, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        return deadlineVerlopenStap(ctx);
      } },
      { naam: 'secondbrain-kaart', start_na: [3, 50], limiet_min: 5, pogingen: 2, inProces: true, doe: async function (ctx) {
        if (!S.secondbrain) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        const d = ctx.datum.split('-').map(Number);   // zelfde datumvorm als de oude 03:50-klok (J-M-D zonder voorloopnul)
        return { ok: true, al_gedaan: !S.secondbrain.nacht(d[0] + '-' + d[1] + '-' + d[2]) || undefined };
      } },
      // wv3750 (besluitenpagina nr 483 = 3C183): de vaste landkaart van Brain, ná de kaartbouw; rekenen in een worker_thread met harde grens
      // 150 s; alleen bij succes een nieuwe schikking.json, anders blijft die van gisteren (de app tekent dan die). Een fout meldt de keten.
      { naam: 'secondbrain-schik', start_na: [3, 52], na: ['secondbrain-kaart'], limiet_min: 5, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        if (!S.secondbrain || typeof S.secondbrain.schikNacht !== 'function') return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return S.secondbrain.schikNacht(ctx.datum);
      } },
      { naam: 'veeg', start_na: [3, 50], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: nachtDagStap(scriptsVeeg) },
      // wv2526: AVG-stukken per praktijk naar hun privé-repo; kindproces met eigen harde grens (4 min); een fout meldt alleen de keten (box-rij)
      { naam: 'avg-spiegel', start_na: [4, 0], limiet_min: 5, pogingen: 2, meldtZelf: false, doe: function (ctx) { return avgSpiegelRonde(ctx); } },
      // wv2902: wekelijkse archiefstap box + Open vragen (box-archief.js); doet binnen 7 dagen na de vorige geslaagde ronde niets (al_gedaan);
      // vóór de droomronde van 05:30, die alleen nog naloopt. Een fout meldt de keten (meldtZelf false).
      { naam: 'box-archief', start_na: [4, 20], limiet_min: 5, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        if (!boxArchief) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return boxArchief.ronde(ctx);
      } },
      // wv4729 (systeemreview C1e): nieuwe notities onderaan het Systeemoverzicht naar hun archiefpagina; ok false als de kern > 100 kB
      // blijft (iemand schreef boven het merkteken). Een fout meldt de keten (meldtZelf false).
      { naam: 'systeemoverzicht-indelen', start_na: [4, 22], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        if (!systeemoverzicht) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return systeemoverzicht.ronde(ctx);
      } },
      // wv4178 (C52): werkbomen + gemergde takken opruimen (opruim.py; regels in het script); kindproces met harde grens 540 s;
      // een fout meldt de keten (meldtZelf false), nieuwe overgeslagen mappen meldt de stap zelf in één box-rij.
      { naam: 'werkbomen-opruim', start_na: [4, 25], limiet_min: 11, pogingen: 2, meldtZelf: false, doe: function (ctx) { return werkbomenOpruimRonde(ctx); } },
      // wv4334: boekingsbevestiging → eigen blok van de komende reispagina (reis-boekingen.js); in-proces, schakelaar aan.json; meldt via de keten
      { naam: 'tripper-boekingen', start_na: [4, 30], limiet_min: 10, pogingen: 2, inProces: true, meldtZelf: false, doe: function () { return S.tripperBoekingenStap(); } },
      // wv3304: Takeout-wachter (klaar-mail + Drive → controlelijst voor de NAS, stand.json lezen, Drive-ruimte); kindproces met eigen harde
      // grens (300 s); vóór de NAS-run van 05:30. Een fout meldt alleen de keten (box-rij), meldingen per export zet het script zelf.
      { naam: 'takeout-wachter', start_na: [4, 40], limiet_min: 6, pogingen: 2, meldtZelf: false, doe: function (ctx) { return takeoutWachterRonde(ctx); } },
      // wv4110 (nr 500): blokje "Zo schrijft David aan deze persoon" op de persoonspagina's + register voor alle schrijvers; kindproces 420 s
      { naam: 'mailstem-profiel', start_na: [4, 45], limiet_min: 9, pogingen: 2, meldtZelf: false, doe: function (ctx) { return mailStemProfielRonde(ctx); } },
      { naam: 'sb2-feitenlijst', start_na: [5, 0], na: ['bibliothecaris'], limiet_min: 7, pogingen: 2, meldtZelf: true,
        voorwaarde: nachtN8nVoorwaarde([NACHT_N8N.rawInput, NACHT_N8N.teams, NACHT_N8N.whatsapp], [6, 40], true), doe: nachtDagStap(sb2Feitenlijst) },
      { naam: 'sb2-zoekindex', na: ['sb2-feitenlijst'], limiet_min: 15, pogingen: 2, meldtZelf: true, doe: nachtDagStap(sb2Zoekindex) },
      { naam: 'sb2-zoekleer', na: ['sb2-zoekindex'], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: nachtDagStap(sb2Zoekleer) },
      // wv2839: datumcontrole (meetstand § 2.8) ná de n8n-schrijvers (via sb2-feitenlijst) en ná ovis-deadlines (spiegel + register van vannacht)
      { naam: 'sb2-datumcontrole', start_na: [5, 0], na: ['ovis-deadlines', 'sb2-feitenlijst'], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: nachtDagStap(sb2Datumcontrole) },
      // wv3715 (3C165, David Ja 21-11): per eigen entiteit "Nu" (3-5 regels met bron) ná het deadline-register en de n8n-consolidaties
      // (via sb2-feitenlijst, vangnet 06:40); één modelbeurt (harvesterClaude, Sonnet, abonnement). Een fout meldt de keten (box-rij);
      // gisteren blijft dan staan (de app toont het grijs met de datum).
      { naam: 'entiteit-nu', start_na: [6, 0], na: ['ovis-deadlines', 'sb2-feitenlijst'], limiet_min: 15, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        const m = typeof S.entiteitNuMaak === 'function' ? S.entiteitNuMaak() : null;
        if (!m) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return m.ronde({ datum: ctx.datum });
      } },
      { naam: 'ovis-kalender', start_na: [6, 35], limiet_min: 7, pogingen: 2, meldtZelf: true, doe: nachtDagStap(ovisKalender) },
      // wv2389 (idee 28): weerregel voor de briefing van 07:00; stil bij een fout (ok:true met detail.fout), box-rij pas op de tweede dag
      { naam: 'weer-ochtend', start_na: [6, 40], limiet_min: 3, pogingen: 2, inProces: true, doe: async function (ctx) {
        if (!weerOchtend) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return weerOchtend.doe({ ams: ctx.ams });
      } },
      // wv3936 (2C64): Gezondheid "Deze week" — bij een nieuwe afwijking één regel in het loket vóór apps-editie; een fout meldt de keten (box-rij)
      // wv4219 (L31): PMA-exportherinnering — kwartaalkaart in de eerste week, ochtendregel bij > 45 dagen achter; een fout meldt de keten (box-rij)
      { naam: 'pma-export', start_na: [6, 30], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return S.pmaExportStap(ctx); } },
      { naam: 'gezondheid-week', start_na: [6, 30], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return gezondheidWeekStap(ctx); } },
      // wv3940 (3C46): Laat rusten bij een Gambia-contact geldt 6 dagen; de correctierij van een tik geldt maar één ochtend, dus schrijft
      // deze stap de rij van vandaag opnieuw (uit de bewaarde standen van gisteren + lopende Laat rusten) zolang er één loopt. Niets lopend =
      // niets doen (de rij van de tik blijft zoals hij is). Een fout meldt de keten (box-rij); de briefing kent het contact dan één dag niet.
      // wv4506 (stap 3): oude kaartjes van de weekstapel (week, zonder keuze, al verlopen, ouder dan 14 dagen) uit voorwerk_portie; een fout meldt de keten
      { naam: 'portie-opruim', start_na: [5, 10], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return appPortieOpruimStap(ctx); } },
      { naam: 'briefing-rust', start_na: [6, 45], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return appBriefingRustStap(ctx); } },
      // wv3955 (L02): GHAWA vergelijkt met de vorige ochtend; bij een verandering één regel in het loket vóór apps-editie, anders niets
      { naam: 'ghawa-ochtend', start_na: [6, 30], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return S.ghawaOchtendStap(ctx); } },
      // wv3815 (2C59 fase 2): ochtendeditie "Uit je Apps" als bufferrij bron 'apps' vóór de briefing van 07:00; een fout meldt de keten (box-rij)
      { naam: 'apps-editie', start_na: [6, 50], limiet_min: 3, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return loketOchtendEditie(ctx); } },
      // wv5315: OVIS Preventor stap 1 — werk, slaap/hrv, sport en Davids toon van de laatste 14 dagen vastleggen (preventor.js); ná de ochtendstappen van
      // David, want de toon vraagt een modelaanroep. Schakelaar = bestand /opt/data/preventor/uit. Een fout meldt de keten (box-rij), David hoort niets.
      { naam: 'preventor', start_na: [6, 55], na: ['apps-editie'], limiet_min: 20, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return S.preventorNacht(ctx); } },   // wv5334: verzamelen, daarna hooguit wekelijks een advies (server-delen/preventor.js)
      // wv5402 (Broedstoof idee 57): nieuwe vergaderverslagen → besluiten in de besluitenlijst van die entiteit; ná raw_input (via sb2-feitenlijst)
      // en als laatste (ná preventor), zodat een lange modelronde de ochtendstappen vóór 07:00 nooit ophoudt.
      // Geen nieuw verslag = geen modelaanroep. Een fout meldt de keten (box-rij); het verslag blijft "te doen" en gaat de volgende nacht mee.
      { naam: 'besluitenlijst', start_na: [6, 56], na: ['sb2-feitenlijst', 'preventor'], limiet_min: 20, pogingen: 2, inProces: true, meldtZelf: false, doe: async function (ctx) {
        const m = typeof S.besluitenlijstMaak === 'function' ? S.besluitenlijstMaak() : null;
        return m ? m.ronde({ datum: ctx.datum }) : { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
      } },
      // wv4131 (2C90): zondag het Weekboek van MemoryLane (één Sonnet-aanroep) + één loketregel vóór apps-editie (06:50); andere dagen al_gedaan.
      // Te weinig stof = overgeslagen (ok). Mislukt na twee pogingen = box-rij van de stap zelf (meldtZelf).
      // wv4109 (L18): levende herinneringen — 01:00 zet hooguit drie oude MemoryLane-foto's als filmpje in de stapel van Imagine (stil als er
      // nog een nachtstuk op Davids besluit wacht); 06:40 stopt wat nog loopt en zet hooguit één Voor jou-kaart. Schakelaar imagine/nacht.json.
      { naam: 'imagine-nacht', start_na: [1, 0], limiet_min: 15, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return imagineNachtStap(ctx); } },
      { naam: 'imagine-nacht-kaart', start_na: [6, 40], limiet_min: 5, pogingen: 2, inProces: true, meldtZelf: false, doe: function (ctx) { return imagineNachtKaartStap(ctx); } },
      { naam: 'ml-weekboek', start_na: [6, 0], limiet_min: 10, pogingen: 2, inProces: true, meldtZelf: true, doe: async function (ctx) {
        if (typeof S.mlWeekboek === 'undefined' || !S.mlWeekboek) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return S.mlWeekboek.stap({ datum: ctx.datum });
      } },
      // wv2894 (idee 19d): zondag één regel over de binnenste kring voor de briefing van 07:00; stil bij een fout (box-rij), anders al_gedaan
      { naam: 'contactringen', start_na: [6, 40], na: ['weer-ochtend'], limiet_min: 5, pogingen: 2, inProces: true, doe: async function (ctx) {
        if (!contactringen) return { ok: true, al_gedaan: true, detail: { niet_in_release: true } };
        return contactringen.doe({ ams: ctx.ams });
      } },
      // wv1430: ná de n8n-schrijvers (nachtconsolidatie, raw_input, Teams, WhatsApp) en ná zoeken; achter ovis-kalender zodat die voorgaat
      { naam: 'sb2-steekwoorden', start_na: [5, 0], na: ['ovis-deadlines', 'sb2-zoekleer'], limiet_min: 30, pogingen: 2, meldtZelf: true,
        voorwaarde: nachtN8nVoorwaarde([NACHT_N8N.nachtconsolidatie, NACHT_N8N.rawInput, NACHT_N8N.teams, NACHT_N8N.whatsapp], [6, 40], false),
        doe: async function (ctx) {
          if (!sb2SteekwoordenAan()) return { ok: true, al_gedaan: true, detail: { schakelaar: 'uit' } };
          return nachtDagStap(sb2Steekwoorden)(ctx);
        } },
      // wv5127: De straat (MemoryLane) — nieuwe en verplaatste herinneringen een echte lijst. 01:05 zet het rekenscript los aan (tot ± een uur, buiten de
      // keten om), 04:50 leest de uitslag; een fout meldt de keten (box-rij), David hoort niets en alles blijft hangen zoals het hing.
      { naam: 'ml-straat', start_na: [1, 5], limiet_min: 2, pogingen: 1, inProces: true, meldtZelf: false, doe: async function () { return mlStraatNacht ? mlStraatNacht.start() : { ok: true, al_gedaan: true, detail: { niet_in_release: true } }; } },
      { naam: 'ml-straat-uitslag', start_na: [4, 50], limiet_min: 2, pogingen: 1, inProces: true, meldtZelf: false, doe: async function (ctx) { return mlStraatNacht ? mlStraatNacht.uitslag(ctx) : { ok: true, al_gedaan: true, detail: { niet_in_release: true } }; } }
    ];
    return NK_MOD.maak({ staatMap: NACHTKETEN_DIR, stappen: st, ams: ovisAms, einde: [7, 40],
      onderhoud: function () { return !!onderhoud.stand().aan; },
      magStarten: function () { return !uitrolWacht().wacht; },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: logError,
      hartslag: function (sam) { return appSbRpc('mk_hartslag_stempel', { p_component: 'sb2_nachtketen', p_gemeten_rijen: sam.klaar, p_bevindingen: sam.onvolledig ? 1 : 0 }); },
      boxRij: function (sam) {
        const t = ovisAms();
        const wat = sam.meld.map(function (f) { return f.naam + ' (' + f.reden + ')'; }).concat(sam.onvolledig ? ['zoeken onvolledig: ' + sam.onvolledig] : []).join('; ');
        ovisBoxRij('\n## [nachtketen] ' + t.klok + ' — nachtketen ' + sam.datum + ': ' + (sam.meld.length ? sam.meld.length + ' stap(pen) fout' : 'zoeken onvolledig') + ' (automatisch, wv1868)\n- status: open\n- van: pod (nachtketen)\n' +
          '- gemeten: ' + wat.slice(0, 600) + '. Stand per stap in /opt/data/scripts-staat/nachtketen/' + sam.datum + '.json en /health.nachtketen.\n' +
          '- gevolg als er niets gebeurt: ' + (sam.onvolledig ? 'de zoekindex van vannacht mist misschien pagina\'s van de late n8n-schrijvers; morgennacht opnieuw.' : 'de genoemde klus liep vannacht niet af; morgennacht opnieuw.') + '\n' +
          '- voorstel: oorzaak in het podlog (regels nachtketen) en de n8n-runs nalopen; vlag uit (aan.json) zet de oude klokken terug.\n');
      } });
  } catch (e) { logError('nachtketen', e); return null; }
})();
function nachtketenInfo() {
  if (!nachtketen) return { aan: false, module: false };
  try { return Object.assign(nachtketen.info(), { aan: nachtketenAan() }); } catch (e) { return { fout: true }; }
}
const NACHTKETEN_RUST_MS = 10 * 60 * 1000;   // wv3169
async function nachtketenTik() {
  if (!nachtketen || !SERVER_ECHT || !rolPrimair() || !nachtketenAan()) return;
  // wv3169: pas na 10 min onafgebroken primair (flakkerende minuten na een databankherstel verbranden anders de pogingen)
  if (NK_MOD && typeof NK_MOD.rolRustig === 'function' && !NK_MOD.rolRustig(S.rol.rol, S.rol.sinds_rol, Date.now(), NACHTKETEN_RUST_MS)) return;
  try { await nachtketen.tik(); } catch (e) { logError('nachtketen-tik', e); }
}
if (nachtketen && SERVER_ECHT) { setInterval(function () { nachtketenTik(); }, 60000).unref(); }
  return { nachtketen, nachtketenInfo };
};
