'use strict';
/*
 * facturen-huur.js — de maandelijkse huurfactuur van Tolgaarde aan Podotherapeutisch Centrum RondOm B.V. in 2027 (wv4466; David 1-12-2026
 * 07:54/07:58 in de app: "Wil jij zorgen dat ze dan elke 1e van de maand verzonden worden? Ze moeten ook naar het verkoopadres van de
 * Tolgaarde van Exact." en "doe het inderdaad automatisch voor 2027"; Ja met verse vingerafdruk 10:29 op de kaart wv4466, vraag-id d7e31d39).
 * Ontwerp: vault 01_Ontwikkeling/Huurfactuur RondOm 2027 - elke maand zelf versturen (ontwerp 1-12-2026).md. Patroon: facturen-boekstuk.js
 * (wv2316), maar eenvoudiger: er wordt niets uit mail gelezen en niets gemaakt.
 *
 * De twaalf facturen (HUUR2027001 t/m 012, € 260 per maand zonder btw, factuurdatum de 1e) zijn vooraf gemaakt met de factuurgenerator
 * (skill, layout Tolgaarde; invoer .claude/skills/factuurgenerator/invoer/HUUR - RondOm onderhuur 2027.json) en liggen op de pod in
 * FACTUREN_DIR/huur/<nummer>.pdf; hun sha256 staat hieronder in REEKS. De ronde maakt zelf niets en verandert niets: wat David bij de proef
 * zag, is wat er gaat. Een PDF die afwijkt van zijn sha256 gaat nergens heen (ook niet als concept).
 *
 * Puur: geen taalmodel, geen netwerk, geen klok (de beller geeft de tijd mee), alleen crypto, facturen-aanhef.js en facturen-boekstuk.js
 * (zelfde feestdagen en Amsterdamse tijd). Alle I/O (PDF lezen, lees-luik, eigen staat in facturen.sqlite, register, verzender, mailluik,
 * app-bericht) krijgt de ronde van server.js mee (io).
 *
 * Automatisch versturen alleen als ALLES klopt: schakelaar FACTUREN_HUUR op auto, Davids eenmalige vrijgave met verse vingerafdruk
 * (huur_vrijgave, gelijk aan deze reeks en adressen), de rij huurfactuur-rondom-2027 in het toestemmingenregister op 'aan', de PDF gelijk aan
 * zijn sha256, het is de verzenddag van die maand (de 1e, of de eerstvolgende werkdag), tussen 09:00 en 12:00, en niets in Verzonden.
 * Anders, op de verzenddag (of later in de maand als de dag gemist is): een Gmail-concept aan dezelfde adressen met één regel aan David.
 *
 * De grens tegen dubbel versturen is de reservering 'verzenden' in huur_verzending (vastgelegd vóór de aanroep, één rij per termijn; een rij
 * die eenmaal bestaat gaat nooit terug naar "nog niets"). Geen antwoord van de verzender = 'onzeker': nooit opnieuw, na 24 uur terugzoeken in
 * Verzonden, anders één regel aan David.
 *
 * De adressen staan hier letterlijk: ze staan ook letterlijk op de witte lijst van de verzender (tools/n8n/facturen-verzender-toetsen.js,
 * zelfde repo); een factuuradres van een bedrijf en het Exact-verkoopadres van Tolgaarde, geen persoonsgegevens.
 */
const crypto = require('crypto');
const FA = require('./facturen-aanhef.js');
const BS = require('./facturen-boekstuk.js');   // alleen amsterdam() en werkdag(): zelfde feestdagen als de verzender

const HUUR = {
  sleutel: 'rondom-2027',
  registerrij: 'huurfactuur-rondom-2027',
  entiteit: 'tolgaarde', entiteit_naam: 'Huisartsenpraktijk Tolgaarde B.V.',
  afnemer: 'Podotherapeutisch Centrum RondOm B.V.',
  omschrijving: 'huur unit 2.18 (dinsdag)',
  bedrag_centen: 26000,
  aan: 'facturen-pcr@rondompodotherapeuten.nl',          // David 1-12-2026 07:58 (factuuradres RondOm)
  cc: '453248tt@verkoop.exactonline.nl',                 // het verkoopadres van Tolgaarde in Exact (zoals het concept HUUR2026001)
};
// Vaste reeks: termijn → nummer, sha256 van de PDF (gemaakt 1-12-2026). De verzenddag rekent verzenddag() uit (toets: 4-1, 3-5, 2-8).
const REEKS = [
  ['2027-01', 'HUUR2027001', '34ad2a006994773a89bcfd345ddd64f7073af8a092dadf1f0619adbbd863bdbc'],
  ['2027-02', 'HUUR2027002', '15182dba410a29e7fd4aa866f314713a746c344b7c4652188c52138b636dd52f'],
  ['2027-03', 'HUUR2027003', '048d4fce9dd4a0345662907ac526cc2ef779d797e085cec2411bc98da9baff6a'],
  ['2027-04', 'HUUR2027004', '79412b4dca413b810f18d7f121a608a0305ac9b6769669da81f32f583be3f2fe'],
  ['2027-05', 'HUUR2027005', '50d14af9ad109181ee54f7c0f0e79671c66ff6f858d6e9c98c48ba1ab4c5606a'],
  ['2027-06', 'HUUR2027006', 'e11b7df643110dbe40674e3424e45c9998e703e6500d7abcd3c73d7640192c1c'],
  ['2027-07', 'HUUR2027007', 'e66794db9ed646d0d03a2ffd82cdd8ed32549a5fdabc55855336577c7e717845'],
  ['2027-08', 'HUUR2027008', '796308ab02b8922819effa492726c07d8d28129ba8ff2523f18613a1293aeb60'],
  ['2027-09', 'HUUR2027009', 'b9336a4d023a97fcea103edf77f10ee701db761eedb49ba6232f91f752339c7a'],
  ['2027-10', 'HUUR2027010', '790b9831f744ba61cfcad03c8c00fa0d80774de97d323c5118ac443397a0056e'],
  ['2027-11', 'HUUR2027011', '9177f1ad19982f3a999d2f8d9ebff3f3df1b0ca1ab184e88eac41a3aa34d10d3'],
  ['2027-12', 'HUUR2027012', '92102a9572bff1ea54c250a0dffc6acdb2193bebf9c0fb9a2c80d7e93d745669'],
].map(([termijn, nummer, sha256]) => ({ termijn, nummer, sha256 }));
const VAN_UUR = 9, TOT_UUR = 12, ONZEKER_UUR = 24, VERZENDEN_MIN = 15;
const STATUSSEN = ['verzenden', 'verstuurd', 'onzeker', 'onzeker_gemeld', 'concept_bezig', 'concept', 'concept_mislukt', 'concept_onzeker', 'door_david', 'niet_gemaakt'];
const BEVESTIGING = BS.BEVESTIGING;   // 'knop-ja-vers-kaart': Ja met verse vingerafdruk, telefoon of meereizend, op een kaart
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const TERMIJN_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const KAART_RE = /^huur-vrijgave-\d{1,9}$/;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ymdPlus = (ymd, d) => new Date(Date.parse(ymd + 'T12:00:00Z') + d * 864e5).toISOString().slice(0, 10);
function maandNaam(t) { const m = TERMIJN_RE.exec(String(t || '')); return m ? MAANDEN[Number(m[2]) - 1] + ' ' + m[1] : String(t || ''); }
function eur(c) { return '€ ' + (Math.floor(c / 100)).toLocaleString('nl-NL') + ',' + String(c % 100).padStart(2, '0'); }
// De 1e van de maand, of (weekend, feestdag) de eerstvolgende werkdag.
function verzenddag(termijn) { let d = termijn + '-01'; for (let i = 0; i < 10 && !BS.werkdag(d); i++) d = ymdPlus(d, 1); return d; }
function termijnRij(termijn) { return REEKS.find((r) => r.termijn === termijn) || null; }
function bestandsnaam(nummer) { return 'Tolgaarde - Factuur ' + nummer + '.pdf'; }

// Vaste mailtekst (concept en automatisch dezelfde: wat David in de proef ziet, gaat zo de deur uit). Aanhef en slot uit de mailstem-bron
// (facturen-aanhef.js, vaste vormen; anders de terugval hieronder).
function mail(r) {
  const gr = FA.groet('RondOm', { aanhef: 'Beste,', slot: ['Met vriendelijke groet,', 'David Schaap'] });
  const onderwerp = 'Factuur ' + r.nummer + ' — ' + HUUR.omschrijving + ' ' + maandNaam(r.termijn) + ' — Huisartsenpraktijk Tolgaarde';
  const bericht = [gr.aanhef, '', 'Hierbij de factuur voor de huur van unit 2.18 (dinsdag) over ' + maandNaam(r.termijn) + ': ' + r.nummer + ', ' + eur(HUUR.bedrag_centen) +
    '. De betaalgegevens staan op de factuur.', ''].concat(gr.slot, ['Huisartsenpraktijk Tolgaarde']).join('\n');
  return { onderwerp, bericht };
}

// ── vrijgave (eenmalig, Ja met verse vingerafdruk op de pod-kaart; knoproute in server.js zoals het boekstuk) ──────────────────────────
// De reeks zoals vrijgegeven: verandert een PDF, het bedrag of een adres, dan telt de vrijgave niet meer.
function reeksHash() { return sha(JSON.stringify([HUUR.sleutel, HUUR.bedrag_centen, HUUR.aan, HUUR.cc, REEKS.map((r) => [r.termijn, r.nummer, r.sha256])])); }
const kaartHash = (p) => sha(JSON.stringify([String(p && p.titel || ''), String(p && p.waarom || ''), (p && Array.isArray(p.stappen) ? p.stappen : []).map(String)]));
// De registerrij letterlijk (toestemming.py zet eist precies 'Registerrij <id>: «<tekst>»' als één stap; de app knipt een stap op 400 tekens).
const REGELTEKST = 'Elke maand van 2027 de huurfactuur van Tolgaarde aan Podotherapeutisch Centrum RondOm B.V. (unit 2.18, € 260 zonder btw, HUUR2027001 t/m 012, ' +
  'de PDF\'s van 1-12-2026): op de 1e (weekend of feestdag: eerstvolgende werkdag) tussen 9 en 12 uur één mail aan het factuuradres van RondOm, cc Exact-verkoop ' +
  'Tolgaarde. Twijfel of dag gemist: concept.';
// herkomst.register is in de databank de Open vragen-sleutel (JJJJ-MM-DD UU:MM#kenmerk, wv621), niet de registerrij: weglaten (wv4483, 1-12:
// mk_voor_jou_zet weigerde de kaart met http 400). De registerrij staat letterlijk in de stappen.
function kaartVrijgave(x) {
  const r = REEKS[0], m = mail(r);
  return { sleutel: 'huur-vrijgave-' + x.id, soort: 'besluit', volgorde: 22, waar: 'overal', prive: true, duur_min: 2,
    titel: 'Huurfactuur RondOm — vanaf 4 januari elke maand zelf versturen (toestemmingenregister)?',
    herkomst: { handmatig: 'facturen-huur', soort: 'vrijgave', vrijgave_id: x.id, grondwet: true, doel: { scherm: 'facturen' } },
    waarom: 'Je vroeg op 1-12 om in 2027 elke maand de huurfactuur aan RondOm te sturen, met Exact in cc. Met Ja (met je vingerafdruk) doet de pod dat vanaf ' +
      '4 januari zelf, precies zoals de proefmail van januari. Nee of niets: elke maand een concept in Gmail dat jij verstuurt.',
    stappen: [
      x.voorbeeld === 'proef' ? 'De januarifactuur kreeg je net als proefmail op je eigen testadres: zo gaat hij naar RondOm (aan ' + HUUR.aan + ', cc Exact).' : 'De januarifactuur staat als concept in Gmail.',
      'Registerrij ' + HUUR.registerrij + ': «' + REGELTEKST + '»',
      'Onderwerp: ' + m.onderwerp.replace('HUUR2027001', 'HUUR2027<nr>').replace('januari 2027', '<maand> 2027'),
      'Verzenddagen: 4 januari (1 januari is Nieuwjaar), 3 mei en 2 augustus; de andere maanden de 1e.',
      'Klopt iets niet (andere PDF, ander adres, dag gemist, twijfel), dan wordt het een concept en hoor je waarom. Nooit twee keer dezelfde maand.',
      'Stoppen kan altijd: zeg het Socev, dan wordt het weer een concept.'] };
}
// p = verse kaartrij, v = huur_vrijgave-rij met kaart_sleutel = p.sleutel. → null (mag) of een reden in gewone taal.
function vrijgaveToets(p, v) {
  if (!p || !KAART_RE.test(String(p.sleutel || ''))) return 'geen vrijgavekaart';
  if (!v || 'huur-vrijgave-' + v.id !== p.sleutel) return 'de vrijgave hoort niet bij deze kaart';
  if (!v.kaart_tekst_hash || kaartHash(p) !== v.kaart_tekst_hash) return 'de kaart is niet meer de kaart die de pod maakte';
  if (v.ingetrokken_op) return 'de vrijgave is ingetrokken';
  if (v.vraag_id) return 'de huurfactuur is al vrijgegeven';
  if (v.reeks_hash !== reeksHash()) return 'de facturen of adressen veranderden sinds de kaart';
  return null;
}
// Geldt de vrijgave nu? v = de laatste niet-ingetrokken vrijgave met vraag_id.
function vrijgaveGeldig(v) { return !!(v && v.vraag_id && v.bevestiging === BEVESTIGING && !v.ingetrokken_op && v.reeks_hash === reeksHash()); }

// Voorcontrole van één termijn. x = { r: REEKS-rij, pdf: Buffer | null } → [redenen in gewone taal]
function controle(x) {
  const red = [];
  if (!x.r) return ['geen factuur voor deze maand in de reeks'];
  if (!TERMIJN_RE.test(x.r.termijn) || x.r.termijn.slice(0, 4) !== '2027') red.push('de maand valt buiten 2027');
  if (!x.pdf || !x.pdf.length) red.push('de PDF van ' + x.r.nummer + ' ontbreekt op de pod');
  else if (sha(x.pdf) !== x.r.sha256) red.push('de PDF van ' + x.r.nummer + ' is niet meer de PDF van 1-12-2026');
  else if (x.pdf.slice(0, 4).toString('latin1') !== '%PDF') red.push('het bestand van ' + x.r.nummer + ' is geen PDF');
  return red;
}

// ── de ronde ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/*
 * io = {
 *   pdf(nummer) → Buffer | null                                              de vaste PDF op de pod
 *   zoek(query) → { mails: [{ id, datum, van, onderwerp }], melding }      lees-luik mail_zoeken (melding = deels of niet gelukt)
 *   staat: { lees(termijn) → rij | null, open() → [rijen met status verzenden, concept_bezig of onzeker, oudste eerst], reserveer(rij) → bool
 *            (INSERT; false = bestond al), zet(termijn, van, velden) → bool, vrijgave() → rij | null }
 *   registerAan() → bool                                                    rij huurfactuur-rondom-2027 in het toestemmingenregister op 'aan'
 *   verzenderOk() → bool (gepubliceerde verzender kent bron huur)
 *   verstuur({ bron, modus, ref, aan, cc, onderwerp, bericht, van, bijlage: { naam, bytes } }) → { status, j }; gooit met zekerNietVerstuurd vóór de aanroep
 *   concept({ aan, cc, onderwerp, bericht, bijlage: { naam, mime, inhoud_base64 } }) → { concept_id }; gooit (e.zeker = zeker geen concept)
 *   bericht(tekst) → één regel in de app (hoofdkanaal)
 * }
 * o = { nu: ms, modus: 'auto' | 'concept', van: afzender }
 * → { termijn, stap, status?, reden?, fouten: [] }
 */
async function ronde(io, o) {
  const A = BS.amsterdam(o.nu), termijn = A.ymd.slice(0, 7);
  const uit = { termijn, stap: 'niets', fouten: [] };
  const iso = new Date(o.nu).toISOString(), mn = maandNaam(termijn);

  // 1. eerst alles wat ergens bleef hangen, van elke termijn (ook na een maandwissel of na 2027; review wv4466 ZOU 1): nooit opnieuw
  //    versturen; na 24 uur terugzoeken in Verzonden, anders één regel aan David
  for (const h of io.staat.open()) {
    const u = await herstel(io, o, h);
    if (u) return u;
  }
  const r = termijnRij(termijn);
  if (!r) return uit;
  const st = io.staat.lees(termijn);
  if (st) { uit.stap = 'al'; uit.status = st.status; return uit; }

  // 2. alleen vanaf de verzenddag, op een werkdag, vanaf 09:00. Na 12:00 of een latere dag van de maand: concept.
  const dag = verzenddag(termijn);
  if (A.ymd < dag || !BS.werkdag(A.ymd) || A.uur < VAN_UUR) return uit;
  const laat = A.ymd > dag ? 'de verzenddag (' + dag.slice(8, 10).replace(/^0/, '') + ' ' + MAANDEN[Number(termijn.slice(5, 7)) - 1] + ') was gemist' : A.uur >= TOT_UUR ? 'het lukte niet vóór 12:00' : null;

  // 3. de vaste PDF
  let pdf = null;
  try { pdf = io.pdf(r.nummer); } catch (e) { pdf = null; }
  const c = controle({ r, pdf });
  if (c.length) {
    if (io.staat.reserveer({ termijn, nummer: r.nummer, status: 'niet_gemaakt', reden: c.join('; ').slice(0, 300), aangemaakt_op: iso, bijgewerkt_op: iso })) {
      await io.bericht('Huurfactuur RondOm ' + mn + ': niet verstuurd en geen concept, want ' + c.join('; ') + '. Vraag Socev om ' + r.nummer + ' opnieuw klaar te zetten.').catch(() => uit.fouten.push('bericht'));
    }
    uit.stap = 'niet_gemaakt'; uit.reden = c.join('; '); return uit;
  }

  // 4. al in Verzonden (David kan hem zelf gestuurd hebben)
  const vz = await zoekVerzonden(io, r);
  if (vz.fout) { uit.fouten.push('luik'); return uit; }
  if (vz.gevonden) {
    io.staat.reserveer({ termijn, nummer: r.nummer, status: 'door_david', reden: 'stond al in Verzonden', aangemaakt_op: iso, bijgewerkt_op: iso });
    uit.stap = 'door_david'; return uit;
  }

  // 5. mag het automatisch?
  const v = io.staat.vrijgave();
  let register = false;
  try { register = io.registerAan() === true; } catch (e) { register = false; }
  const redenen = [];
  if (o.modus !== 'auto') redenen.push('automatisch versturen staat uit op de pod');
  else if (!v || !v.vraag_id) redenen.push('nog niet door jou vrijgegeven');
  else if (!vrijgaveGeldig(v)) redenen.push('de vrijgave geldt niet meer (facturen of adressen veranderden)');
  else if (!register) redenen.push('de regel in het toestemmingenregister staat niet aan');
  if (laat) redenen.push(laat);
  const m = mail(r), bijlage = { naam: bestandsnaam(r.nummer), bytes: pdf };
  if (redenen.length) return await terugval(io, uit, r, m, bijlage, redenen, iso);

  // 6. verzender gezond? (anders wachten tot 12:00, dan concept)
  let ok = false;
  try { ok = await io.verzenderOk(); } catch (e) { ok = false; }
  if (!ok) { uit.fouten.push('toetsen'); uit.stap = 'wacht'; uit.reden = 'verzender niet in orde'; return uit; }

  // 7. reserveren (de enige grens tegen dubbel), dan versturen
  if (!io.staat.reserveer({ termijn, nummer: r.nummer, status: 'verzenden', aan: HUUR.aan, cc: HUUR.cc, pdf_sha256: r.sha256, aangemaakt_op: iso, bijgewerkt_op: iso })) { uit.stap = 'al'; return uit; }
  let res;
  try {
    res = await io.verstuur({ bron: 'huur', modus: 'versturen', ref: r.nummer, aan: HUUR.aan, cc: HUUR.cc, onderwerp: m.onderwerp, bericht: m.bericht, van: o.van, bijlage });
  } catch (e) {
    if (e && e.zekerNietVerstuurd) {
      io.staat.zet(termijn, 'verzenden', { status: 'concept_bezig', reden: 'verzender niet bereikt: ' + String(e.message || e).slice(0, 80) });
      return await conceptNu(io, uit, r, m, bijlage, ['de verzender was niet te bereiken']);
    }
    io.staat.zet(termijn, 'verzenden', { status: 'onzeker', reden: 'geen antwoord van de verzender' });
    uit.stap = 'onzeker'; return uit;
  }
  if (res && res.status === 200 && res.j && res.j.ok === true && typeof res.j.message_id === 'string' && res.j.message_id) {
    io.staat.zet(termijn, 'verzenden', { status: 'verstuurd', verzonden_op: iso, message_id: res.j.message_id.slice(0, 80) });
    uit.stap = 'verstuurd';
    await io.bericht('Huurfactuur RondOm ' + mn + ' (' + r.nummer + ', ' + eur(HUUR.bedrag_centen) + ') gestuurd.').catch(() => uit.fouten.push('bericht'));
    return uit;
  }
  // een weigering van de verzender (4xx met ok:false) = zeker niet verstuurd → concept; al het andere = onzeker
  if (res && res.status >= 400 && res.status < 500 && res.j && res.j.ok === false) {
    const code = String(res.j.code || res.status).slice(0, 30);
    io.staat.zet(termijn, 'verzenden', { status: 'concept_bezig', reden: 'verzender weigerde (' + code + ')' });
    return await conceptNu(io, uit, r, m, bijlage, ['de verzender weigerde (' + code + ')']);
  }
  io.staat.zet(termijn, 'verzenden', { status: 'onzeker', reden: 'verzender gaf HTTP ' + (res && res.status) });
  uit.stap = 'onzeker'; return uit;
}
// Een rij die bleef hangen (st = rij uit staat.open()). → uit (er gebeurde iets of er was een fout) of null (niets te doen, volgende).
async function herstel(io, o, st) {
  const t = st.termijn, r = termijnRij(t) || { termijn: t, nummer: st.nummer }, mn = maandNaam(t);
  const uit = { termijn: t, stap: 'al', status: st.status, fouten: [] };
  if ((st.status === 'verzenden' || st.status === 'concept_bezig') && o.nu - Date.parse(st.bijgewerkt_op) > VERZENDEN_MIN * 60e3) {
    const wasConcept = st.status === 'concept_bezig';
    if (io.staat.zet(t, st.status, { status: wasConcept ? 'concept_onzeker' : 'onzeker', reden: 'geen uitkomst vastgelegd (pod herstart tijdens het ' + (wasConcept ? 'klaarzetten' : 'versturen') + '?)' })) {
      uit.stap = wasConcept ? 'concept_onzeker' : 'onzeker';
      // review wv2316 MOET 2: niet stil; het concept kan er wel of niet staan, David kijkt
      if (wasConcept) await io.bericht('Huurfactuur RondOm ' + mn + ': het klaarzetten van het concept werd onderbroken. Kijk bij Concepten in Gmail of ' + r.nummer + ' er staat; zo niet, vraag Socev het opnieuw.').catch(() => uit.fouten.push('bericht'));
    }
    return uit;
  }
  if (st.status === 'onzeker' && o.nu - Date.parse(st.bijgewerkt_op) > ONZEKER_UUR * 3600e3) {
    const v = await zoekVerzonden(io, r);
    if (v.fout) { uit.fouten.push('luik'); return uit; }
    if (v.gevonden) { io.staat.zet(t, 'onzeker', { status: 'verstuurd', reden: 'teruggevonden in Verzonden' }); uit.stap = 'onzeker_gevonden'; return uit; }
    if (io.staat.zet(t, 'onzeker', { status: 'onzeker_gemeld' })) {
      await io.bericht('Huurfactuur RondOm ' + mn + ' (' + r.nummer + '): de verzender gaf geen bevestiging en ik vind hem niet in Verzonden. Stuur hem even zelf; de PDF staat bij Tolgaarde › Financieel.').catch(() => uit.fouten.push('bericht'));
    }
    uit.stap = 'onzeker_gemeld'; return uit;
  }
  return null;
}
// Al verzonden aan RondOm met dit factuurnummer (het nummer is uniek): zonder datumgrens, zodat ook een vroeg of zelf verstuurde factuur
// telt (review wv4466 MOET 1). Alleen een onderwerp met het nummer telt als zeker.
async function zoekVerzonden(io, r) {
  const j = await io.zoek(`in:sent to:${HUUR.aan} "${r.nummer}"`);
  if (!j || j.melding || !Array.isArray(j.mails)) return { fout: true };
  return { gevonden: j.mails.some((m) => String(m.onderwerp || '').indexOf(r.nummer) >= 0) };
}
async function terugval(io, uit, r, m, bijlage, redenen, iso) {
  if (!io.staat.reserveer({ termijn: r.termijn, nummer: r.nummer, status: 'concept_bezig', aan: HUUR.aan, cc: HUUR.cc, pdf_sha256: r.sha256, reden: redenen.join('; ').slice(0, 300), aangemaakt_op: iso, bijgewerkt_op: iso })) { uit.stap = 'al'; return uit; }
  return conceptNu(io, uit, r, m, bijlage, redenen);
}
async function conceptNu(io, uit, r, m, bijlage, redenen) {
  const waarom = redenen.join('; '), mn = maandNaam(r.termijn);
  try {
    const a = await io.concept({ aan: HUUR.aan, cc: HUUR.cc, onderwerp: m.onderwerp, bericht: m.bericht, bijlage: { naam: bijlage.naam, mime: 'application/pdf', inhoud_base64: bijlage.bytes.toString('base64') } });
    io.staat.zet(r.termijn, 'concept_bezig', { status: 'concept', message_id: a && a.concept_id ? String(a.concept_id).slice(0, 80) : null });
    uit.stap = 'concept';
    await io.bericht('Huurfactuur RondOm ' + mn + ' (' + r.nummer + ') staat als concept in Gmail, met Exact in cc (' + waarom + '). Versturen doe je zelf.').catch(() => uit.fouten.push('bericht'));
  } catch (e) {
    const zeker = !!(e && e.zeker);
    io.staat.zet(r.termijn, 'concept_bezig', { status: zeker ? 'concept_mislukt' : 'concept_onzeker', reden: (waarom + '; concept: ' + String(e && (e.reden || e.message) || e)).slice(0, 300) });
    uit.stap = zeker ? 'concept_mislukt' : 'concept_onzeker'; uit.fouten.push('concept');
    await io.bericht('Huurfactuur RondOm ' + mn + ' (' + r.nummer + '): ' + (zeker ? 'het concept kon ik niet klaarzetten' : 'het mailluik gaf geen bevestiging; kijk bij Concepten of hij er staat') + ' (' + waarom + '). De PDF staat bij Tolgaarde › Financieel.').catch(() => uit.fouten.push('bericht'));
  }
  uit.reden = waarom;
  return uit;
}

// Proef (machinekamer, vóór de vrijgave): de echte factuur van een termijn naar Davids testalias via de verzender met bron huur, zonder cc.
// Geen staat; de beller legt het spoor in de audit. → { ok, status, code, termijn, nummer, sha256 } of { ok: false, reden }
async function proef(io, o) {
  const r = termijnRij(String(o.termijn || ''));
  if (!r) return { ok: false, reden: 'geen termijn uit de reeks' };
  let pdf = null;
  try { pdf = io.pdf(r.nummer); } catch (e) { pdf = null; }
  const c = controle({ r, pdf });
  if (c.length) return { ok: false, reden: c.join('; ') };
  const m = mail(r);
  const res = await io.verstuur({ bron: 'huur', modus: 'versturen', ref: r.nummer, aan: o.aan, onderwerp: m.onderwerp, bericht: m.bericht, van: o.van, bijlage: { naam: bestandsnaam(r.nummer), bytes: pdf } });
  return { ok: !!(res && res.status === 200 && res.j && res.j.ok === true && res.j.message_id), status: res && res.status, code: res && res.j ? res.j.code || null : null, termijn: r.termijn, nummer: r.nummer, sha256: r.sha256 };
}

module.exports = { HUUR, REEKS, STATUSSEN, BEVESTIGING, VAN_UUR, TOT_UUR, REGELTEKST, KAART_RE, maandNaam, verzenddag, termijnRij, bestandsnaam, mail, reeksHash, kaartHash,
  kaartVrijgave, vrijgaveToets, vrijgaveGeldig, controle, ronde, proef, zoekVerzonden };
