'use strict';
// server-delen/mailconcept-chatroute.js — uit server.js geknipt (regels 23630–23705 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { crypto, logError, mailGesprekLees, mailStemGids, mailconceptDoktersmaten, mcHerkomst, mcVanzelfLijst, path, potVzRegister } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): conceptLeer, conceptVervangKaart, gmailLees
// ── wv4098 (besluitenpagina nr 348 = 3C48 en nr 339 = 3C39, David Ja 25-11-2026 21:46): mailconcept in de chatroute ─────────────────
// WAAROM. Socev zei bij elk draadconcept "cc zie ik niet" en niets keek of een bedrag of datum in een chatconcept ergens vandaan kwam.
// WAT. POST /smal/mailconcept {secret, opdracht, …} (SOCEV_AGENT_SLEUTEL of API_SECRET; 60 per uur), alleen lezen, nooit een concept:
//   opdracht 'draad'  {draad}                       → aan, cc, afzendadres en onderwerp voor een antwoord (mail-ontvangers.js) + meldregel
//   opdracht 'feiten' {concept, draad?, stukken?}   → feitenstrook: elke waarde langs de draad, de meegegeven stukken en Davids schrijfgids
// Geeft geen mailtekst terug, alleen adressen, het onderwerp en de waarden die al in Socevs eigen concept staan.
async function mailconceptSmal(d) {
  const O = require(path.join(__dirname, 'mail-ontvangers.js'));
  const draad = d.draad == null || d.draad === '' ? '' : String(d.draad);
  if (draad && !/^[0-9a-f]{12,24}$/.test(draad)) return { status: 400, j: { ok: false, fout: 'draad = Gmail-threadId (hex)' } };
  const dm = d.postvak === 'doktersmaten';   // wv5304: ontvangers en feitenstrook ook voor een Doktersmaten-gesprek (gmailLees: berichten zonder concepten, de laatste zes)
  const lees = async function () {
    if (dm) try { const g = await S.gmailLees.gesprek('doktersmaten', draad); return g && g.berichten.length ? g : null; } catch (e) { logError('mailconcept-gesprek', e); return null; }
    try { return await mailGesprekLees(draad); } catch (e) { logError('mailconcept-gesprek', e); return null; }
  };
  if (d.opdracht === 'draad') {
    if (!draad) return { status: 400, j: { ok: false, fout: 'draad ontbreekt' } };
    const g = await lees();
    if (!g) return { status: 502, j: { ok: false, fout: 'het lees-luik gaf deze draad niet ' + (dm ? '(Doktersmaten)' : '(alleen privé-Gmail)') + '; loop de ontvangers zelf na' } };
    const r = O.ontvangers(g.berichten);
    if (!r) return { status: 404, j: { ok: false, fout: 'geen bericht in deze draad' } };
    const concept = (Array.isArray(g.concepten) && g.concepten.length > 0) || g.berichten.some(function (b) { return b && Array.isArray(b.labels) && b.labels.indexOf('DRAFT') >= 0; });
    return { status: 200, j: { ok: true, draad, soort: r.soort, aan: r.aan, cc: r.cc, van: r.van, van_adres: r.van_adres, van_reden: r.van_reden,
      onderwerp: O.antwoordOnderwerp(r.onderwerp), weggelaten: r.weggelaten, eigen_weg: r.eigen_weg, concept_in_draad: concept, regel: O.ontvangersRegel(r) } };
  }
  if (d.opdracht === 'feiten') {
    const concept = typeof d.concept === 'string' ? d.concept : '';
    if (concept.trim().length < 5) return { status: 400, j: { ok: false, fout: 'concept ontbreekt' } };
    // review Codex wv4098 MOET 1: nooit stil afkappen (dan zou de strook waarden na de grens niet zien en toch "alles onderbouwd" zeggen)
    if (concept.length > 20000) return { status: 413, j: { ok: false, fout: 'concept langer dan 20.000 tekens: de strook controleert dit niet; loop de getallen zelf na' } };
    const stukken = (Array.isArray(d.stukken) ? d.stukken : []).slice(0, 10).filter(function (x) { return x && typeof x === 'object'; })
      .map(function (x) { return { naam: String(x.naam || 'stuk').slice(0, 120), tekst: String(x.tekst || '').slice(0, 300000) }; });
    let teksten = [], gelezen = false;
    if (draad) {
      const g = await lees();
      if (g) { gelezen = true; teksten = g.berichten.filter(function (b) { return b && !(Array.isArray(b.labels) && b.labels.indexOf('DRAFT') >= 0); }).map(function (b) { return [b.onderwerp, b.tekst].map(function (x) { return typeof x === 'string' ? x : ''; }).join('\n'); }); }
    }
    let stem = '';
    try { stem = mailStemGids(); } catch (e) { stem = ''; }
    const f = O.feitenStrook(concept, { draad: teksten, stukken, stem });
    if (draad && !gelezen) f.regel += ' (De draad was niet te lezen: alleen de stukken en je ondertekening telden.)';
    return { status: 200, j: Object.assign({ ok: true, draad_gelezen: gelezen, stukken: stukken.length }, f) };
  }
  // wv4107 (nr 406 = 3C106): registerregel (hash, zoals de skill) door de pod + concepttekst 30 dagen op de pod
  if (d.opdracht === 'register') {
    const id = String(d.concept_id || ''), td = draad;
    const tekst = typeof d.concept === 'string' ? d.concept : '';
    if (!/^r-?[0-9]{5,25}$/.test(id) || !td) return { status: 400, j: { ok: false, fout: 'concept_id (r…) en draad (thread_id uit het webhookantwoord) zijn verplicht' } };
    if (tekst.trim().length < 5) return { status: 400, j: { ok: false, fout: 'concept ontbreekt' } };
    const bijl = (Array.isArray(d.bijlagen) ? d.bijlagen : []).slice(0, 10).map(function (x) { return String(x).slice(0, 120); });
    const regel = { aangemaakt: new Date().toISOString(), concept_id: id, thread_id: td, aan: String(d.aan || '').slice(0, 500), onderwerp: String(d.onderwerp || '').slice(0, 300),
      hash: crypto.createHash('sha256').update(tekst).digest('hex'), tekens: tekst.length };
    if (bijl.length) regel.bijlagen = bijl;
    Object.assign(regel, mcHerkomst(d));   // wv4967
    if (typeof d.outdir_bestand === 'string' && d.outdir_bestand) regel.outdir_bestand = d.outdir_bestand.slice(0, 120);
    try { potVzRegister(regel); } catch (e) { logError('mailconcept-register', e); return { status: 500, j: { ok: false, fout: 'registerregel niet geschreven; schrijf hem zelf zoals de skill zegt' } }; }
    let b = { ok: false, fout: 'module ontbreekt' };
    if (S.conceptLeer) { try { b = S.conceptLeer.bewaar({ concept_id: id, draad: td, aan: regel.aan, cc: String(d.cc || '').slice(0, 1000), onderwerp: regel.onderwerp, tekst, bron: 'chat', bijlagen: bijl.length, bijlage_namen: bijl });
      if (b.ok) await S.conceptLeer.merk(id); } catch (e) { logError('concept-leer-bewaar', e); b = { ok: false, fout: 'bewaren mislukt' }; } }
    return { status: 200, j: { ok: true, register: true, bewaard: !!b.ok, bewaard_tot: b.bewaard_tot || null, regel: b.ok ? 'In het register; de tekst blijft 30 dagen op de pod om te zien wat David eraan verandert.' : 'In het register (tekst niet bewaard: ' + (b.fout || '?') + ').' } };
  }
  // wv4107 (nr 473 = 3C173): na een 409 van de webhook. Eigen, onbewerkt concept + registerrij aan → kaart "vervangen?" (alleen de pod handelt na Davids Ja)
  if (d.opdracht === 'vervang') {
    if (!draad) return { status: 400, j: { ok: false, fout: 'draad ontbreekt' } };
    const body = { aan: String(d.aan || ''), cc: String(d.cc || ''), van: String(d.van || ''), onderwerp: String(d.onderwerp || ''), bericht: typeof d.concept === 'string' ? d.concept : '',
      bijlagen: d.bijlagen, bijlagen_weg: d.bijlagen_weg === true };
    let k;
    try { k = await S.conceptVervangKaart(draad, body); } catch (e) { logError('concept-vervang', e); k = { ok: false, reden: 'fout' }; }
    const zin = { uit: 'Vervangen staat (nog) uit.', bewerkt: 'Het oude concept is bewerkt (of anders dan wat Socev maakte): niet vervangen.', geen_eigen: 'Het oude concept is niet van Socev (of ouder dan 30 dagen).',
      meer_concepten: 'Er staan meer concepten in de draad.', bijlagen: 'Aan het oude concept hangt een bijlage en ik kan niet vaststellen dat David er niets aan veranderde: niet vervangen.',
      bijlagen_uit: 'Vervangen met een bijlage staat (nog) uit.', bijlage_fout: 'De bijlage kan niet mee: ' + (k.fout || '') + '.', bijlage_valt_weg: 'Aan het oude concept hangt ' + (k.fout || 'een bijlage') + ': geef die opnieuw mee met --bijlage, of zeg --bijlagen-weg als hij eraf moet.',
      loopt: 'Er loopt al een vervanging in deze draad; kijk met vervang-stand.', niet_gelukt: 'Vervangen lukte niet; het oude concept staat er nog (' + (k.fout || '?') + ').',
      onzeker: 'Niet vast te stellen of het concept vervangen is (' + (k.fout || '?') + '): probeer het niet opnieuw, lees de draad met het lees-luik en zeg David wat er staat.', onleesbaar: 'De draad was niet te lezen.', geen_concept: 'Er staat geen concept meer in de draad: zet het nieuwe gewoon met de webhook.' };
    if (k.ok && k.direct) return { status: 200, j: { ok: true, kaart: false, vervangen: true, bijlagen: k.bijlagen, regel: 'Vervangen: de nieuwe versie staat op de plek van je oude concept in de draad' + (k.bijlagen ? ', met ' + k.bijlagen + (k.bijlagen === 1 ? ' bijlage' : ' bijlagen') : ', zonder bijlage') + '. Zeg David in één regel dat je je eigen concept verving en dat hij alleen nog verstuurt; de registerregel is al geschreven.' } };
    return { status: 200, j: k.ok ? { ok: true, kaart: true, bijlagen: Array.isArray(d.bijlagen) ? d.bijlagen.length : 0, regel: 'In Voor jou staat nu de knop "oude verwijderen en vervangen?". De nieuwe tekst ook in de chat zetten.' }
      : { ok: true, kaart: false, reden: k.reden, regel: (zin[k.reden] || 'Geen kaart (' + k.reden + ').') + (['bijlage_valt_weg', 'bijlage_fout', 'loopt', 'onzeker', 'geen_concept'].indexOf(k.reden) >= 0 ? '' : ' Zet de nieuwe tekst in de chat, zoals de skill zegt.') } };
  }
  if (d.opdracht === 'vervang-stand') {
    if (!draad || !S.conceptLeer) return { status: 400, j: { ok: false, fout: 'draad ontbreekt' } };
    const st = S.conceptLeer.vervangStand(draad);
    return { status: 200, j: Object.assign({ ok: true }, st) };
  }
  if (d.opdracht === 'doktersmaten') return mailconceptDoktersmaten(d, draad);   // wv4108 (nr 448): alleen met registerrij aan
  // wv5304: een wachter uit zichzelf; eigen opdrachtnaam, zodat een oudere pod (zonder de patiënttoets) hem weigert in plaats van hem gewoon te zetten
  if (d.opdracht === 'doktersmaten-vanzelf') return mailconceptDoktersmaten(Object.assign({}, d, { vanzelf: true }), draad);
  if (d.opdracht === 'vanzelf-lijst') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.run || ''))) return { status: 400, j: { ok: false, fout: 'run = JJJJ-MM-DD' } };
    try { return { status: 200, j: { ok: true, concepten: mcVanzelfLijst(d.run) } }; } catch (e) { logError('mailconcept-vanzelf', e); return { status: 500, j: { ok: false, fout: 'register niet te lezen' } }; }
  }
  return { status: 400, j: { ok: false, fout: "opdracht 'draad', 'feiten', 'register', 'vervang', 'vervang-stand' of 'doktersmaten'" } };
}
  return { mailconceptSmal };
};
