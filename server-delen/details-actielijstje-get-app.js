'use strict';
// server-delen/details-actielijstje-get-app.js — uit server.js geknipt (regels 15221–15299 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PORTIE_LEES, APP_PORTIE_TABEL, APP_VJ_DETAIL_PER_UUR, appKort, appN8nRijen, appSleutelMasker, appStuur, appTeller, appVjOpmaakWeg, appWeiger, logError } = S;
// ── Details bij het actielijstje (wv335; bouwplan Voor jou § 2, § 4.4): GET /app/vandaag/actie/<datum>/<positie> ──
// Uit voorwerk_portie de bron + sleutel van die regel, dan alleen-lezen de bron zelf: de Todoist-taak (inhoud, beschrijving, link),
// de actie_state-rij (volledige tekst, bronpagina-naam, deadline) of de correspondentie_state-rij (onderwerp, aan, datum, Gmail-link).
// Altijd de volle brontekst, ook als het oude patiëntvangnet de regel ooit verving door "tekst weggelaten" (wv576, David 16-10:
// naar hem toe nooit filteren); alleen sleutelachtige tekst blijft weg. Op een apparaat met een vaste plek geen privébronnen
// (Todoist-project Privé, privé-entiteiten, het privé-postvak).
// Niets op schijf; niet in het geheugen van Vandaag.
const APP_ACTIE_STATE_TABEL = process.env.APP_ACTIE_STATE_TABEL || 'vNAY2dVRpSx1l3Ri';
const APP_CORR_STATE_TABEL = process.env.APP_CORR_STATE_TABEL || 'pnX6vvg2iv256HAB';
// Todoist-project Privé. De Inbox niet: daar staan ook de werktaken (label socev; gemeten 10-10), en de regeltekst staat op een vaste
// plek toch al in het actielijstje
// Zoals appKort, maar regels blijven (een Todoist-beschrijving is vaak een lijstje)
function appVjRegels(s, n) {
  s = String(s == null ? '' : s).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
}
async function appTodoistTaak(id) {
  const tok = process.env.TODOIST_MCP_TOKEN;
  if (!tok) throw new Error('todoist niet ingericht');
  const r = await fetch('https://api.todoist.com/api/v1/tasks/' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + tok, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('todoist http ' + r.status);
  return r.json();
}
async function appVandaagActieDetail(req, res, a, rest) {
  res._app.stil = true;
  const m = /^(\d{4}-\d{2}-\d{2})\/([1-9]\d{0,8})$/.exec(rest);   // wv3710: ook de weekstapel; wv4791: daglijst zonder maximum (geen praktische grens)
  if (!m) return appWeiger(res, 404, 'onbekend', 'actie-detail pad');
  const datum = m[1], positie = Number(m[2]);
  if (!appTeller('vjdetail', APP_VJ_DETAIL_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur; probeer het straks', 'grens details');
  let rijen;
  try { rijen = await appN8nRijen(APP_PORTIE_TABEL, null, APP_PORTIE_LEES); } catch (e) { logError('app-actie-detail', e); return appWeiger(res, 503, 'het actielijstje is nu niet te lezen', 'actie-detail lezen'); }
  const rij = rijen.find(function (r) { return r && r.datum === datum && Number(r.positie) === positie; });
  if (!rij) return appWeiger(res, 404, 'deze actie ken ik niet (meer); ververs je dag', 'actie-detail onbekend');
  const bron = String(rij.bron || ''), sl = String(rij.sleutel || '');
  const regel = appKort(appSleutelMasker(String(rij.regel || rij.titel || '').replace(/^\d+\.\s*/, '')), 220);
  const uit = { ok: true, datum: datum, positie: positie, bron: bron === 'todoist' ? 'Todoist' : bron === 'actie_state' ? 'actiepunt (notulen, app-groep of overleg)' : bron === 'correspondentie_state' ? 'mail waarin je iets beloofde of vroeg' : 'onbekend',
    regel: regel, tekst: null, toelichting: null, verwacht: null, deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(rij.hard || '')) ? rij.hard : null,
    bronpagina: null, aan: null, onderwerp: null, op: null, link: null, link_tekst: null, verborgen: false, prive: false, fout: null };   // verborgen: sinds wv580 altijd false (de app kent het veld)
  try {
    if (bron === 'todoist' && /^[A-Za-z0-9]{6,40}$/.test(sl)) {
      const t = await appTodoistTaak(sl);
      if (!t) uit.fout = 'deze Todoist-taak bestaat niet meer (afgevinkt of verwijderd)';
      else {
        const tekst = appSleutelMasker(t.content || ''), besch = appSleutelMasker(t.description || '');
        uit.tekst = appKort(appVjOpmaakWeg(tekst), 500); uit.toelichting = besch ? appVjRegels(besch, 1500) : null;
        const due = t.deadline && t.deadline.date ? t.deadline.date : t.due && t.due.date ? String(t.due.date).slice(0, 10) : null;
        if (due && /^\d{4}-\d{2}-\d{2}$/.test(due)) uit.deadline = due;
        uit.verwacht = t.checked ? 'al afgevinkt in Todoist' : 'afvinken in Todoist als het gedaan is (of ✅ hier)';
        uit.link = 'https://app.todoist.com/app/task/' + sl; uit.link_tekst = 'Open in Todoist';
      }
    } else if (bron === 'actie_state' && /^[A-Za-z0-9._-]{3,120}$/.test(sl)) {
      const r = (await appN8nRijen(APP_ACTIE_STATE_TABEL, { type: 'and', filters: [{ columnName: 'actie_id', condition: 'eq', value: sl }] }, 1))[0];
      if (!r) uit.fout = 'dit actiepunt staat niet meer in de bewaking';
      else {
        uit.tekst = appKort(appSleutelMasker(r.actie), 1000);
        const pg = /([^\/|,]+?)\.md\b/.exec(String(r.bron || ''));
        uit.bronpagina = pg ? appKort(appSleutelMasker(pg[1].trim()), 160) : null;
        const dl = [r.deadline, r.uiterlijk].map(String).find(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); });
        if (dl) uit.deadline = dl;
        uit.verwacht = (r.eigenaar && !/^david$/i.test(String(r.eigenaar)) ? 'eigenaar ' + appKort(r.eigenaar, 60) + '; ' : '') + 'jij zorgt dat het gebeurt' + (r.entiteit ? ' (' + appKort(r.entiteit, 60) + ')' : '');
      }
    } else if (bron === 'correspondentie_state' && /^[a-f0-9]{10,24}$/.test(sl)) {
      const r = (await appN8nRijen(APP_CORR_STATE_TABEL, { type: 'and', filters: [{ columnName: 'thread_id', condition: 'eq', value: sl }] }, 1))[0];
      const maten = r && /doktersmaten/i.test(String(r.bron || ''));
      if (!r) uit.fout = 'deze mail staat niet meer in de bewaking';
      else {   // Fable wv335 #1: ook de naam door de sleuteltoets
        uit.onderwerp = appKort(appSleutelMasker(r.onderwerp), 300); uit.aan = r.tegenpartij ? appKort(appSleutelMasker(r.tegenpartij), 160) : null;
        uit.op = /^\d{4}-\d{2}-\d{2}/.test(String(r.verzonden_op || '')) ? String(r.verzonden_op).slice(0, 10) : null;
        const dl = String(r.uiterlijk || ''); if (/^\d{4}-\d{2}-\d{2}$/.test(dl)) uit.deadline = dl;
        uit.verwacht = r.type === 'belofte_david' ? 'je beloofde hier iets; afronden of laten weten' : 'je wacht op antwoord; nabellen of laten vallen';
        uit.link = 'https://mail.google.com/mail/?authuser=' + (maten ? 'doktersmaten@hapleusden.nl' : 'd.schaap@gmail.com') + '#all/' + sl;
        uit.link_tekst = maten ? 'Open de draad (doktersmaten)' : 'Open de draad in Gmail';
      }
    } else uit.fout = 'van deze bron heb ik geen details';
  } catch (e) { logError('app-actie-detail', e); uit.fout = 'de bron is nu niet te lezen; probeer het zo opnieuw'; }
  res._app.reden = 'actie-detail ' + datum + '#' + positie + (uit.verborgen ? ' verborgen' : uit.fout ? ' fout' : '');
  appStuur(res, 200, uit);
}
  return { APP_ACTIE_STATE_TABEL, appTodoistTaak, appVandaagActieDetail };
};
