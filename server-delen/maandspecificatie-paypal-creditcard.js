'use strict';
// server-delen/maandspecificatie-paypal-creditcard.js — uit server.js geknipt (regels 22545–22708 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_BANKLUIS, FACTUREN_BANKLUIS_ZAK, SERVER_ECHT, VAULT, VV, appSbRpc, appStaat, facturenMod, facturenOpen, facturenRoutes, facturenSpecMailluik, logError, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bankNuKort, nu
// ── wv2060: maandspecificatie PayPal en creditcard voor de boekhouder (David 30-10-2026 ± 23:15; bouwplan Facturen-app (App) § Log) ──
// André ziet in Exact per PayPal-betaling alleen "PayPal Europe" en per maand één ICS-incasso. Na de bank-ronde (na de PayPal-ronde):
// (1) per creditcard de Voor jou-kaart "ICS — transacties van <maand> uploaden" vanaf 3 dagen na de ICS-incasso, zolang het overzicht van
// die maand niet in Facturen staat; dicht (door agent, met bewijs) zodra het binnen is (ook kort na een upload in de app). (2) Vanaf de 3e
// het Gmail-concept aan André met de PDF van de vorige maand (facturen.js maandspec.concept → hetzelfde mailluik als de SEPA-specificatie
// → maandspec.uitkomst; spoor in de audit van Facturen). Zonder creditcard gaat het concept toch, met "nog niet aangeleverd"; komt het
// overzicht later binnen, dan één aanvulling. David verstuurt altijd zelf (grondwet 1). Eerst de maand FACTUREN_MAANDSPEC_VANAF (2026-10);
// eerdere maanden via de knop in de app of POST /facturen/maandspecificatie (API-geheim, machinekamer). Uitzetten: FACTUREN_MAANDSPEC=uit.
const MAANDSPEC_VANAF = /^\d{4}-\d{2}$/.test(String(process.env.FACTUREN_MAANDSPEC_VANAF || '')) ? process.env.FACTUREN_MAANDSPEC_VANAF : '2026-10';
const MAANDSPEC_DAG = 3, MAANDSPEC_PAYPAL_UITERLIJK = 6, MAANDSPEC_HERHAAL_TOT = 10;
const facturenMaandspecStaat = { bezig: false, kaartBezig: false, kaartTimer: null, laatste: null };
function facturenMaandspecAan() { return !!(facturenRoutes && facturenRoutes.maandspec && facturenRoutes.maandspec.aan && SERVER_ECHT && rolPrimair() && process.env.FACTUREN_MAANDSPEC !== 'uit'); }
function facturenMaandspecInfo() { try { return facturenRoutes && facturenRoutes.maandspec ? Object.assign({ aan: facturenMaandspecAan(), vanaf: MAANDSPEC_VANAF }, facturenMaandspecStaat.laatste || {}) : undefined; } catch (e) { return undefined; } }
// Eén box-rij per maand en reden (onthouden in de meta van Facturen, zodat een herstart niet nog eens meldt; grondwet 10).
function facturenMaandspecBox(fdb, maand, kop, tekst) {
  try {
    let gemeld = {};
    try { gemeld = JSON.parse(facturenMod.metaLees(fdb, 'maandspec_box') || '{}') || {}; } catch (e) { gemeld = {}; }
    if (gemeld[maand] === kop) return;
    gemeld[maand] = kop;
    facturenMod.metaZet(fdb, 'maandspec_box', JSON.stringify(Object.fromEntries(Object.entries(gemeld).slice(-12))));
    const pad = path.join(VAULT, '00_Systeem', 'Meldingen', 'machinekamer.md');
    const t = VV().lees(pad);
    const eerste = /\n## \[[a-z]{2,10}\] \d{4}-\d{2}-\d{2}/.exec(t);
    if (!eerste) return;
    const tijd = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
    const rij = '\n## [direct] ' + tijd + ' — Maandspecificatie ' + maand + ': ' + kop + ' #maandspec-andre (pod, automatisch)\n' +
      '- status: open\n- van: pod facturenMaandspecRonde (server.js, na de bank-ronde)\n' +
      '- gemeten: ' + String(tekst || '').replace(/[\r\n]+/g, ' ').slice(0, 200) + '\n' +
      '- gevolg als er niets gebeurt: André krijgt geen specificatie van PayPal en creditcard voor ' + maand + '.\n' +
      '- voorstel: eerst in Gmail bij Concepten kijken (bij "onbekend" staat hij er misschien al); dan POST /facturen/maandspecificatie {maand, nogmaals: true} of de knop in Apps › Facturen › Uploads.\n';
    VV().schrijf(pad, t.slice(0, eerste.index) + rij + t.slice(eerste.index));
  } catch (e) { logError('facturen-maandspec-box', e); }
}
// → { status, j } (gooit nooit). Zelfde patroon als facturenSpecConcept: voorbereiden (spoor aangevraagd) → mailluik → uitkomst (spoor).
async function facturenMaandspecConcept(fdb, rol, maand, o) {
  try {
    if (process.env.FACTUREN_MAANDSPEC === 'uit') return { status: 409, j: { ok: false, fout: 'de maandspecificatie staat uit op de pod; download de PDF' } };
    const v = facturenRoutes.maandspec.concept(fdb, rol, maand, { nu: Date.now(), primair: rolPrimair(), nogmaals: !!o.nogmaals, nagekomen: !!o.nagekomen, verwacht: o.verwacht || null, aanleiding: o.aanleiding });
    if (v.status !== 200) return v;
    if (v.j.klaar === false) return { status: 200, j: { ok: true, specificatie: { status: 'mislukt', reden: v.j.reden } } };
    let uit;
    try {
      const antw = await facturenSpecMailluik(v.j);
      uit = { ok: true, concept_id: antw.concept_id };
    } catch (e) {
      logError('facturen-maandspec', new Error(String(e && e.message || e).replace(/https?:\/\/\S+/g, '<url>').slice(0, 120)));
      uit = e && e.zeker ? { ok: false, reden: e.reden || 'het mailluik nam het concept niet aan' }
        : { ok: false, onzeker: true, reden: 'geen bevestiging van het mailluik; misschien staat het concept er toch' };
    }
    const u = facturenRoutes.maandspec.uitkomst(fdb, rol, maand, uit, { nu: Date.now(), primair: rolPrimair() });
    if (u.status !== 200) logError('facturen-maandspec', new Error('spoor niet gezet: ' + String(u.j && u.j.fout || u.status).slice(0, 80)));
    schrijfLog(S.nu() + ' facturen-maandspec ' + velden({ maand: maand, aanleiding: o.aanleiding, ok: uit.ok, onzeker: uit.onzeker, ics_ontbrak: v.j.ics_ontbrak }));
    return { status: 200, j: { ok: true, ics_ontbrak: v.j.ics_ontbrak, specificatie: u.j && u.j.specificatie ? u.j.specificatie : { status: uit.ok ? 'klaar' : uit.onzeker ? 'onbekend' : 'mislukt', reden: uit.reden } } };
  } catch (e) {
    logError('facturen-maandspec', e);
    return { status: 500, j: { ok: false, fout: 'fout op de pod' } };
  }
}
// De ICS-kaarten bijwerken: zetten waar de incasso ≥ 3 dagen oud is en het overzicht ontbreekt (alleen als er nog geen kaart met die sleutel
// is: een kaart die David parkeerde of dichtzette, blijft zoals hij is), dichtzetten waar het overzicht binnen is.
async function facturenMaandspecKaarten(plan) {
  const uit = { gezet: [], dicht: [], fouten: 0 };
  if (!plan || !plan.kaarten.length) return uit;
  const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: true });
  const punten = new Map(((j && j.punten) || []).filter(function (p) { return /^ics-upload-/.test(String(p.sleutel || '')); }).map(function (p) { return [p.sleutel, p]; }));
  for (const k of plan.kaarten) {
    const p = punten.get(k.sleutel);
    try {
      if (k.binnen) {
        if (p && (p.status === 'open' || p.status === 'later')) {
          await appSbRpc('mk_voor_jou_status', { p_sleutel: k.sleutel, p_van: p.status, p_naar: 'gedaan', p_door: 'agent',
            p_bewijs: S.bankNuKort() + ': het ICS-overzicht van ' + facturenRoutes.maandspec.naam(k.maand) + ' staat in Facturen.', p_samengevoegd_in: null, p_reden: 'facturen-maandspec: overzicht binnen' });
          uit.dicht.push(k.sleutel);
        }
        continue;
      }
      if (p || !k.open_vanaf || plan.vandaag < k.open_vanaf) continue;
      const r = await appSbRpc('mk_voor_jou_zet', { p: facturenRoutes.maandspec.kaart({ sleutel: k.sleutel, laatste4: k.laatste4, maand: k.maand, incasso_eerste: k.incasso_eerste, nuKort: S.bankNuKort() }) });
      if (r && r.sleutel) uit.gezet.push(k.sleutel); else { uit.fouten++; continue; }
      // een oudere open kaart van dezelfde kaart gaat op in de nieuwe: één upload dekt beide maanden (review wv2060 KAN 4)
      for (const [sl, q] of punten) {
        if (sl === k.sleutel || sl.indexOf('ics-upload-' + k.laatste4 + '-') !== 0 || sl >= k.sleutel || (q.status !== 'open' && q.status !== 'later')) continue;
        try {
          await appSbRpc('mk_voor_jou_status', { p_sleutel: sl, p_van: q.status, p_naar: 'samengevoegd', p_door: 'agent', p_bewijs: null, p_samengevoegd_in: k.sleutel, p_reden: 'facturen-maandspec: nieuwe ICS-kaart' });
          q.status = 'samengevoegd'; uit.dicht.push(sl);
        } catch (e) { uit.fouten++; logError('facturen-maandspec-kaart', e); }
      }
      if (r && r.voor_jou && r.voor_jou.geweigerd) logError('facturen-maandspec-kaart', new Error('veld geweigerd: ' + JSON.stringify(r.voor_jou.geweigerd).slice(0, 120)));
    } catch (e) { uit.fouten++; logError('facturen-maandspec-kaart', e); }
  }
  if (uit.gezet.length || uit.dicht.length) appStaat.vjCache = null;
  return uit;
}
// Kort na een ICS-upload in de app: alleen de kaarten (een upload maakt nooit een concept).
function facturenMaandspecKaartPlan(ms) {
  if (!facturenMaandspecAan() || facturenMaandspecStaat.kaartTimer) return;
  facturenMaandspecStaat.kaartTimer = setTimeout(function () {
    facturenMaandspecStaat.kaartTimer = null;
    if (facturenMaandspecStaat.kaartBezig) return;
    const fdb = facturenOpen();
    if (!fdb) return;
    facturenMaandspecStaat.kaartBezig = true;
    facturenMaandspecKaarten(facturenRoutes.maandspec.plan(fdb, Date.now(), MAANDSPEC_VANAF))
      .then(function (k) { if (k.gezet.length || k.dicht.length) schrijfLog(S.nu() + ' facturen-maandspec ' + velden({ kaart_gezet: k.gezet.length, kaart_dicht: k.dicht.length })); })
      .catch(function (e) { logError('facturen-maandspec-kaart', e); })
      .finally(function () { facturenMaandspecStaat.kaartBezig = false; });
  }, ms || 0);
}
// Na de bank-ronde (en na de PayPal-ronde). → alleen maand en uitkomst (naar n8n), of null als er niets te doen was.
async function facturenMaandspecRonde() {
  if (!facturenMaandspecAan()) return null;
  if (facturenMaandspecStaat.bezig) return { ok: false, fout: 'er loopt al een maandspec-ronde' };
  const fdb = facturenOpen();
  if (!fdb) return null;
  facturenMaandspecStaat.bezig = true;
  try {
    const nuMs = Date.now();
    const plan = facturenRoutes.maandspec.plan(fdb, nuMs, MAANDSPEC_VANAF);
    if (!plan) return null;
    const uit = {};
    if (!facturenMaandspecStaat.kaartBezig) {
      facturenMaandspecStaat.kaartBezig = true;
      try { const k = await facturenMaandspecKaarten(plan); if (k.gezet.length || k.dicht.length || k.fouten) uit.kaarten = { gezet: k.gezet.length, dicht: k.dicht.length, fouten: k.fouten || undefined }; }
      catch (e) { logError('facturen-maandspec-kaart', e); uit.kaarten = { fout: 'kaartstap faalde' }; }
      finally { facturenMaandspecStaat.kaartBezig = false; }
    }
    const v = plan.vorige, dag = Number(plan.vandaag.slice(8, 10)), st = v.stand;
    const rol = facturenRoutes.rolVoor(fdb, { ingang: 'app', wie: 'pod (maandronde)' });
    // een 409 omdat de stand net veranderde (David drukte, al klaar, bezig) is niets te doen, geen storing (review wv2060 KAN 1)
    const NIETS = ['bezig', 'al_klaar', 'misschien_al', 'stand_veranderd', 'geen_aanvulling'];
    const meld = function (maand, c) {
      if (c.status === 409 && c.j && NIETS.includes(c.j.code)) return { maand: maand, status: c.j.code };
      const s = c.j && c.j.specificatie ? c.j.specificatie.status : 'fout';
      if (s !== 'klaar') facturenMaandspecBox(fdb, maand, s === 'onbekend' ? 'concept onbekend' : 'concept niet klaargezet', (c.j && (c.j.fout || (c.j.specificatie && c.j.specificatie.reden))) || s);
      return { maand: maand, status: s, ics_ontbrak: c.j && c.j.ics_ontbrak || undefined };
    };
    if (v.maand >= MAANDSPEC_VANAF && dag >= MAANDSPEC_DAG) {
      // eerst als PayPal tot in deze maand is ingelezen (review wv2060 MOET 1); uiterlijk de 6e toch, dan staan de posten als "nog niet gekoppeld"
      const klaar = v.paypal_klaar || dag >= MAANDSPEC_PAYPAL_UITERLIJK;
      // opnieuw na een zeker mislukt eerste concept, één keer per dag tot de 10e (een mislukte aanvulling: box-rij, niet stil opnieuw)
      const opnieuw = st.status === 'mislukt' && !st.was_nagekomen && dag <= MAANDSPEC_HERHAAL_TOT && String(st.op || '').slice(0, 10) < new Date(nuMs).toISOString().slice(0, 10);
      if ((st.status === 'geen' || opnieuw) && klaar) {
        if (!v.paypal_klaar) facturenMaandspecBox(fdb, v.maand, 'PayPal niet bijgewerkt', 'de PayPal-koppeling is niet tot in deze maand ingelezen; het concept ging met PayPal-posten als "nog niet gekoppeld"');
        uit.concept = meld(v.maand, await facturenMaandspecConcept(fdb, rol, v.maand, { aanleiding: 'ronde', nogmaals: opnieuw, verwacht: opnieuw ? 'mislukt' : 'geen' }));
      } else if (st.status === 'geen') uit.wacht = 'PayPal nog niet tot in deze maand ingelezen';
      else if (st.status === 'onbekend') facturenMaandspecBox(fdb, v.maand, 'concept onbekend', 'het mailluik gaf geen bevestiging; misschien staat het concept er toch');
    }
    // de creditcard kwam na een concept zonder creditcard binnen: één aanvulling (hooguit één per ronde; drie maanden terug)
    const nm = (plan.nagekomen || []).find(function (m) { return m >= MAANDSPEC_VANAF; });
    if (nm && !uit.concept) uit.aanvulling = meld(nm, await facturenMaandspecConcept(fdb, rol, nm, { aanleiding: 'nagekomen', nagekomen: true, verwacht: 'klaar' }));
    facturenMaandspecStaat.laatste = Object.assign({ op: new Date(nuMs).toISOString() }, uit);
    return Object.keys(uit).length ? uit : null;
  } finally { facturenMaandspecStaat.bezig = false; }
}
// Na de bank-ronde: bankluis-rekeningen van Facturen read-only inlezen + bankcontrole (alleen aantallen terug; zonder bankluis-rekening niets).
function facturenNaBankRonde() {
  if (!facturenRoutes) return null;
  const fdb = facturenOpen();
  if (!fdb) return null;
  const r = facturenRoutes.bankluisRonde(fdb, { nu: Date.now(), pad: FACTUREN_BANKLUIS, padZakelijk: FACTUREN_BANKLUIS_ZAK });
  if (!r.rekeningen) return null;
  return { ok: r.ok, nieuw: r.nieuw, vervangen: r.vervangen, afgedekt: r.afgedekt || undefined, signalen: r.controle ? r.controle.signalen : undefined, fouten: (r.fouten || []).length || undefined };
}
  return { facturenMaandspecConcept, facturenMaandspecInfo, facturenMaandspecKaartPlan, facturenMaandspecRonde, facturenNaBankRonde };
};
