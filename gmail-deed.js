'use strict';
/*
 * gmail-deed.js — wat deed Socev met deze mail, en vandaag? (wv5071, het Socev-lint stap 3; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 2 en § 3;
 * David 24-12-2026 07:53: bang voor dingen die gebeuren zonder dat hij het weet; 11:09 "Ja, en bouw door tot ik het kan proberen".)
 *
 * Eén leesroute over de logboeken die er al zijn; er komt geen databank bij en hier wordt niets geschreven of gewijzigd:
 *   mailman.sqlite    labels die MailMan zette of weghaalde, uit de inbox gehaald, factuurstap, en Davids druk op Naar Brain / Naar Facturen met het terugdraaien
 *   ronde.sqlite      Doktersmaten naar Exact, met de labels
 *   opdracht.sqlite   de knoppen in Gmail (concept, uitzoeken, taak, vraag, voorstel), de vaste kring (voorwerk, vanzelf) en het getekende stuk
 *   conceptregister   elk ander concept dat Socev in Gmail zette
 *   intake.sqlite en facturen.sqlite   waar de mail daarna bleef, en wat Facturen ermee verstuurde
 * Per regel: tijd, wat in gewone taal, welke mail, vanzelf of op zijn druk, kan het terug (en langs welke bestaande route), en zo niet: waarom, met de weg die er wel is.
 * Teruggedraaid of niet bewaard blijft staan (weg = de reden, doorgestreept in Gmail). Gewone labels staan per soort op één regel met de mails erachter: volledig, maar geen lijst van veertig.
 * De grenzen (400 regels per dag, 400 mails per regel, 200 regels per gesprek) liggen ver boven wat er op een dag binnenkomt (± 60 mails); komt hij er toch overheen, dan zegt meer hoeveel er ontbreken.
 * n = precies het aantal regels dat nog geldt. Is een logboek niet te lezen, dan staat dat in mist: nooit een stille lege lijst.
 *
 * wv5087 (stap 6): een concept van Socev kan weg zolang David het niet aanraakte (terug: { soort: 'concept', id }) en een dag lang terug (her); dat weet concept-weg.js. spoor() geeft de mails waar het
 * label Socev op hoort (gmail-socevlabel.js): concept, in Brain, in Facturen, naar Exact of de boekhouder; niet een mail met alleen een label.
 *
 * io = { nu, fout(soort, e), db(naam) → DatabaseSync of null (mailman | ronde | opdracht | intake | facturen), register() → regels van het conceptregister, ochtend() → Set concept-id's die het
 *   voorwerk van de ochtend zelf maakte, boekhouder() → het vaste adres of null (wv5078), naarStand({ draad, postvak }) → { terug: { brain, facturen } }, conceptNog(pv, draad, na) → true | false | null (null = niet bekend),
 *   conceptStand(pv, draad) → concept-weg.js stand, of null (staat uit, of niet van Socev) }
 */
const PV = { prive: 'gmail:david', doktersmaten: 'gmail:groenhouten' }, ID_RE = /^[0-9a-f]{12,24}$/;
const VANDAAG_MAX = 400, MAIL_MAX = 200, LEDEN_MAX = 400, EXACT_TERUG_MS = 10 * 60000;
const HOOFD = { INTAKE: 'brain', FACTUUR: 'facturen' }, NAAR_WAT = { brain: 'Naar Brain', facturen: 'Naar Facturen' }, JUIST = { intake: 'brain', factuur: 'facturen' };
const PLEK = { TG: 'Tolgaarde', GH: 'Groenhouten', HAGRO: 'HAGRO', POT: 'POT', HOLD: 'Holding', PHBV: 'Praktijkhouders', SEL: 'SEL', DBH: 'DBH', GHAWA: 'GHAWA', PRIVE: 'Privé' };
const UIT = {
  vast: 'De afspraak stop je onderaan Socev deed. Het label haal je in Gmail zelf weg; Socev zet het niet terug.',
  label: 'Een label haal je in Gmail zelf weg; Socev zet het niet terug.',
  inbox: 'Hij staat in Alle berichten; in Gmail zet je hem terug in je inbox.',
  concept: 'Weghalen doe je nog zelf: open het concept in Gmail en gooi het weg.',
  conceptWeg: 'Het concept staat er niet meer: verstuurd of weggegooid.',
  conceptKan: 'Weghalen kan zolang jij er niets aan veranderde; terugzetten kan daarna nog een dag.',
  exact: 'Het stuk ligt bij Exact; weghalen kan alleen daar.',
  verstuurd: 'De mail is verstuurd; dat is niet terug te halen.'
};
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const lijst = function (x) { try { const l = JSON.parse(x || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch (e) { return []; } };
const klok = function (iso) { return new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' }); };
const dagVan = function (ms) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); };
// Middernacht in Nederland, vandaag of `terug` dagen eerder (ook goed op de dag dat de klok verspringt)
function dagStart(ms, terug) {
  const d = new Date(dagVan(ms) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (terug || 0));
  const dag = d.toISOString().slice(0, 10);
  for (const uur of ['+02:00', '+01:00']) { const t = Date.parse(dag + 'T00:00:00' + uur); if (dagVan(t) === dag && dagVan(t - 1) !== dag) return t; }
  return Date.parse(dag + 'T00:00:00+01:00');
}
// "Marja Visser <marja@…>" of "marja@…" → de naam, anders wat er voor de @ staat
function naamUit(van) { const s = String(van || ''), m = /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(s), a = (m ? m[2] : s).split(',')[0].trim(); return kort((m && m[1]) || a.split('@')[0] || '', 60); }

// De agendakaart: alleen als het verslag van die klus zegt dat hij er staat; de afspraak zelf zet David er met zijn vingerafdruk in
function kaartVan(u) { const t = String(u || ''), k = t.split(/[.;\n]/).some(function (z) { return /\bkaart\b[^.]{0,40}\b(?:staat|ligt|klaargezet|gemaakt)\b|\b(?:staat|ligt|klaargezet)\b[^.]{0,40}\b(?:als )?kaart\b/i.test(z) && !/\b(?:geen|niet|nog|moet\w*|kon|kan|kunnen|wordt|zodra|straks|als je|mislukt\w*|lukte)\b/i.test(z); }); return k ? { wat: 'Agendakaart klaargezet', vast: 'wacht op je vingerafdruk', uitleg: 'De kaart staat in Voor jou in de Socev-app; na je vingerafdruk staat hij in je agenda.', link: { tekst: 'Open kaart', voorjou: true } } : { wat: 'Afspraak nagekeken', uitleg: kort(t.replace(/^\s*Uitkomst:\s*/i, ''), 200) }; }
function maak(io) {
  const nu = io.nu || Date.now;
  const db = function (naam) { const d = io.db(naam); if (!d) throw new Error(naam + ' is niet te openen'); return d; };
  // waar = { draad } of { sinds: ISO }: dezelfde vraag voor één gesprek of voor een dag
  const filter = function (w, draadKol, tijdKol) { return w.draad ? [draadKol + ' = ?', w.draad] : [tijdKol + ' >= ?', w.sinds]; };
  const naam = function (r) { return kort(r.van_naam || (r.afzender ? naamUit(r.afzender) : ''), 60); };

  // ── waar bleef hij: Intake en Facturen ──
  function inBrain(pv, gid) {
    const s = db('intake').prepare('SELECT s.stuk_id, l.staat, l.keuze FROM stuk s LEFT JOIN live_stuk l ON l.stuk_id = s.stuk_id WHERE s.bron = ? AND s.bron_id = ? ORDER BY s.versie DESC LIMIT 1').get(PV[pv], gid);
    if (!s) return null;
    const u = db('intake').prepare("SELECT lens, doel FROM uitvoering WHERE stuk_id = ? AND lens IN ('kennis', 'geen', 'facturen') ORDER BY id DESC LIMIT 1").get(s.stuk_id) || {}, k = String(s.keuze || '');
    const link = { tekst: 'Open Intake', intake: s.stuk_id };
    if (/^geen:/.test(k)) return { weg: 'niet bewaard', link: null };
    if (/^facturen:/.test(k)) return { uitleg: 'Jij zette hem in Intake door naar Facturen.', link };
    if (s.staat === 'weg') return { weg: 'weggegooid in Intake', link: null };
    if (s.staat === 'bewaard') return { uitleg: (k === 'hard' ? 'Buiten Brain gehouden: Socev zag een patiëntkenmerk.' : 'Alleen bewaard in Intake, niet in Brain.') + ' In Intake laat je hem alsnog verwerken.', link };
    if (s.staat === 'twijfel' || s.staat === 'vastgehouden') return { uitleg: 'Wacht in Intake op jouw keuze.', link };
    if (u.lens === 'geen') return { uitleg: 'Socev bewaarde hem niet in Brain; in Intake geef je hem alsnog een plek.', link };
    if (u.lens !== 'kennis') return { uitleg: s.staat === 'klaar' ? 'Verwerkt in Intake.' : 'Ligt in Intake.', link };
    return { spoor: true, uitleg: 'Staat in Brain' + (u.doel ? ' bij ' + (PLEK[u.doel] || u.doel) : '') + '. Niet bewaren kan in Intake.', link };
  }
  const FAC_BRON = { prive: ['verzamelpostvak', 'intake:gmail:david'], doktersmaten: ['intake:gmail:groenhouten'] };
  function inFacturen(pv, gid) {
    const f = db('facturen').prepare(`SELECT f.id, f.status FROM factuur f JOIN bericht b ON b.id = f.bericht JOIN bron r ON r.id = b.bron WHERE b.message_id = ? AND r.naam IN (${FAC_BRON[pv].map(function () { return '?'; }).join(',')}) ORDER BY f.id`).all(gid, ...FAC_BRON[pv]);
    if (!f.length) return { uitleg: 'Nog niet ingelezen. Hoort hij er niet, zet hem straks in Facturen op Geen factuur.', link: { tekst: 'Open Facturen', factuur: '' } };
    if (f.every(function (x) { return x.status === 'geen_factuur'; })) return { weg: 'geen factuur', link: null };
    return { spoor: true, uitleg: 'Staat in Facturen. Klopt dat niet, zet hem daar op Geen factuur.', link: { tekst: 'Open Facturen', factuur: f.find(function (x) { return x.status !== 'geen_factuur'; }).id } };
  }

  // ── MailMan ──
  function uitMailman(pv, w) {
    const d = db('mailman'), p = PV[pv], uit = [], kop = 'b.afzender, b.van_naam, b.onderwerp, b.id bid, b.juist, b.juist_door, b.juist_tijd, b.keuze_tijd, b.gelezen_tijd, b.regel_id';
    const vaste = new Set(d.prepare("SELECT id FROM regel WHERE bron = 'gmail'").all().map(function (r) { return r.id; })), VAST = { INTAKE: 1, FACTUUR: 1, NIEUWSBRIEF: 1, OVERIG: 1 };   // wv5190: een vaste afspraak die werkte, elke keer een eigen regel
    const bij = function (f, waar, extra) { return d.prepare(`SELECT ${extra ? extra + ', ' : ''}${kop}, b.thread_id bdraad FROM ${f} LEFT JOIN besluit b ON b.postvak = x.postvak AND b.gmail_id = x.gmail_id WHERE x.postvak = ? AND ${waar[0]}`).all(p, waar[1]); };
    const basis = function (r, o) { return Object.assign({ draad: r.thread_id || r.bdraad, gid: r.gmail_id, wie: naam(r), titel: kort(r.onderwerp, 160), vanzelf: true }, o); };
    const terugKan = {}, naarTerug = function (draad, k) {   // dezelfde regel als de knop in het lint: tot het label onderweg is
      if (!terugKan[draad]) try { terugKan[draad] = (io.naarStand({ draad, postvak: pv }) || {}).terug || {}; } catch (e) { io.fout('gmail-deed', e); terugKan[draad] = {}; }
      return terugKan[draad][k] ? { soort: 'naar', naar: k } : null;
    };
    const staat = new Set();
    for (const r of bij('label_staat x', filter(w, 'x.thread_id', 'x.gezet'), 'x.*')) {
      if (!r.gezet || !['mailman', 'keuze'].includes(r.bron) || r.label === 'AI/MailMan') continue;   // AI/MailMan is de wachtrij van Naar Brain; een label van David zelf is niet van Socev
      const k = HOOFD[r.label], zelf = r.bron === 'keuze' || (r.juist_door === 'mail-app' && !!k && JUIST[r.juist] === k);
      if (r.label === 'INTAKE' && r.keus === 'draad') continue;   // het label staat op het hele gesprek; alleen dit bericht ging niet apart mee
      const va = !zelf && r.bron === 'mailman' && vaste.has(r.regel_id) && !!VAST[r.label];
      if (va && !k) { uit.push(basis(r, { t: r.gezet, wat: 'Label ' + r.label + ', vaste afspraak', uitleg: UIT.vast })); continue; }
      if (!k || (k === 'facturen' && pv !== 'prive')) { uit.push(basis(r, { t: r.gezet, wat: 'Label ' + r.label, vanzelf: !zelf, groep: 'label ' + r.label, uitleg: UIT.label })); continue; }
      if (!r.weg) staat.add(r.gmail_id + k);
      const e = basis(r, { t: zelf && r.juist_tijd ? r.juist_tijd : r.gezet, wat: NAAR_WAT[k] + (va ? ', vaste afspraak' : ''), vanzelf: !zelf });
      if (k === 'facturen') { Object.assign(e, inFacturen(pv, r.gmail_id)); if (r.gelezen_tijd) e.uitleg = ['Op gelezen gezet.', e.uitleg].filter(Boolean).join(' '); }
      else {
        const rt = d.prepare("SELECT status FROM route WHERE postvak = ? AND gmail_id = ? AND doel = 'intake'").get(p, r.gmail_id) || {}, s = inBrain(pv, r.gmail_id);
        if (s) Object.assign(e, s);
        else if (rt.status === 'ingetrokken' || (r.weg && r.weg_door === 'david' && rt.status !== 'verwerkt')) e.weg = 'label eraf, niet verwerkt';
        else e.uitleg = 'Onderweg. Haal je het label INTAKE er in Gmail af voordat Socev hem ophaalt, dan gaat hij niet mee.';
      }
      uit.push(e);
    }
    // op zijn druk, en het label staat er nog niet
    for (const r of bij('besluit x', filter(w, 'x.thread_id', 'x.juist_tijd'), 'x.gmail_id, x.thread_id')) {
      const k = JUIST[r.juist];
      if (r.juist_door !== 'mail-app' || !k || r.keuze_tijd || staat.has(r.gmail_id + k)) continue;
      const t = naarTerug(r.thread_id, k); uit.push(basis(r, { t: r.juist_tijd, wat: NAAR_WAT[k], vanzelf: false, terug: t, uitleg: t ? 'Het label komt er binnen een kwartier op; tot dan kan hij terug.' : 'Het label wordt nu gezet.' }));
    }
    const kopVan = function (draad) { return d.prepare("SELECT afzender, van_naam, onderwerp FROM besluit WHERE postvak = ? AND thread_id = ? AND onderwerp IS NOT NULL ORDER BY (COALESCE(labels, '') LIKE '%SENT%' OR COALESCE(labels, '') LIKE '%DRAFT%'), id DESC LIMIT 1").get(p, draad) || {}; };
    for (const r of d.prepare('SELECT thread_id, doel, bericht gmail_id, tijd FROM naar_wens WHERE postvak = ? AND ' + filter(w, 'thread_id', 'tijd')[0]).all(p, filter(w)[1])) {
      const k = JUIST[r.doel]; if (k) uit.push(basis(Object.assign(r, kopVan(r.thread_id)), { t: r.tijd, wat: NAAR_WAT[k], vanzelf: false, terug: naarTerug(r.thread_id, k), uitleg: 'MailMan ziet deze mail binnen een kwartier; tot dan kan hij terug.' }));
    }
    // teruggedraaid: blijft staan met de tijd van zijn druk
    const fd = filter(w, 'b.thread_id', 'w.tijd');
    for (const r of d.prepare(`SELECT w.id wid, w.tijd, w.oud, b.gmail_id, b.thread_id, ${kop} FROM wijziging w JOIN besluit b ON b.id = CAST(w.sleutel AS INTEGER) WHERE w.wat = 'naar_terug' AND b.postvak = ? AND ${fd[0]}`).all(p, fd[1])) {
      let j = null; try { j = JSON.parse(r.oud || 'null'); } catch (e) { j = null; }
      const k = JUIST[j && j.juist]; if (!k) continue;
      const v = d.prepare("SELECT tijd FROM wijziging WHERE wat = 'naar' AND sleutel = ? AND id < ? ORDER BY id DESC LIMIT 1").get(String(r.bid), r.wid);
      uit.push(basis(r, { t: v ? v.tijd : r.tijd, wat: NAAR_WAT[k], vanzelf: false, weg: 'teruggedraaid' }));
    }
    for (const r of d.prepare("SELECT id wid, tijd, sleutel, oud FROM wijziging WHERE wat = 'naar_wens_terug' AND " + (w.draad ? 'sleutel = ?' : 'tijd >= ? AND instr(sleutel, ?) = 1')).all(...(w.draad ? [p + ' ' + w.draad] : [w.sinds, p + ' ']))) {
      let j = null; try { j = JSON.parse(r.oud || 'null'); } catch (e) { j = null; }
      const k = JUIST[j && j.doel], draad = r.sleutel.slice(p.length + 1); if (k) uit.push(basis(Object.assign({ thread_id: draad }, kopVan(draad)), { t: j.tijd || r.tijd, wat: NAAR_WAT[k], vanzelf: false, weg: 'teruggedraaid' }));
    }
    // labels die Socev weghaalde (FACTUUR hoort bij de factuurstap hieronder)
    for (const r of bij('label_staat x', filter(w, 'x.thread_id', 'x.weg'), 'x.*')) {
      if (!r.weg || r.weg_door !== 'mailman' || r.label === 'FACTUUR' || r.label === 'AI/MailMan') continue;
      uit.push(basis(r, { t: r.weg, wat: 'Label ' + r.label + ' eraf', groep: 'eraf ' + r.label, uitleg: ['TODO', 'ACTIE_DS'].includes(r.label) ? 'Jij had de mail opgeruimd.' : 'Er staat een beter label op.' }));
    }
    for (const r of bij('factuurstap x', filter(w, 'b.thread_id', 'x.stap_tijd'), 'x.*')) if (r.stap && r.stap_tijd) uit.push(basis(r, { t: r.stap_tijd, wat: 'Label FACTUUR/' + (r.stap === 'is_betaald' ? 'Is_betaald' : 'In_SEPA'), groep: 'stap ' + r.stap, uitleg: UIT.label }));
    for (const r of bij('concept_klaar x', filter(w, 'x.thread_id', 'x.gezet'), 'x.gmail_id, x.thread_id, x.gezet')) if (r.gezet) uit.push(basis(r, { t: r.gezet, wat: 'Label CONCEPT_KLAAR', groep: 'label CONCEPT_KLAAR', uitleg: 'Gaat er vanzelf af als het concept weg is.' }));
    // uit de inbox gehaald, of teruggezet
    for (const [kol, wat, uitleg] of [['archief_tijd', 'Uit je inbox, staat in Facturen', UIT.inbox], ['terug_tijd', 'Terug in je inbox gezet', 'Geen factuur, of nog door jou te betalen.']])
      for (const r of bij('besluit x', filter(w, 'x.thread_id', 'x.' + kol), 'x.gmail_id, x.thread_id, x.' + kol + ' tijd')) if (r.tijd) uit.push(basis(r, { t: r.tijd, wat, groep: kol, uitleg }));
    for (const r of bij('ecobank_mail x', filter(w, 'b.thread_id', 'x.archief_tijd'), 'x.*')) if (r.archief_tijd) uit.push(basis(r, { t: r.archief_tijd, wat: 'Ecobank-melding uit je inbox', groep: 'ecobank', uitleg: UIT.inbox }));
    for (const r of bij('vanzelf_weg x', filter(w, 'x.thread_id', 'x.weg_tijd'), 'x.*')) if (r.weg_tijd) uit.push(basis(r, { t: r.weg_tijd, wat: 'Nieuwsbrief uit je inbox', groep: r.terug_tijd ? null : 'vanzelf', weg: r.terug_tijd ? 'teruggezet' : null, uitleg: UIT.inbox }));
    for (const r of bij('verkoop x', filter(w, 'x.thread_id', 'x.verstuurd_tijd'), 'x.gmail_id, x.thread_id, x.verstuurd_tijd')) if (r.verstuurd_tijd) uit.push(basis(r, { t: r.verstuurd_tijd, wat: 'Naar Exact, verkoop', spoor: true, vast: 'staat in Exact', uitleg: UIT.exact }));
    return uit;
  }

  // ── Doktersmaten naar Exact ──
  const zonderBedrag = function (t) { let l = null; try { l = JSON.parse(t || 'null'); } catch (e) { l = null; } return Array.isArray(l) && l.length > 0 && l.every(function (y) { return y && !y.fout && (y.bedrag == null || y.bedrag === ''); }); };   // Socev las het stuk en vond er geen: dat blijft erbij staan
  const STAND = { nog_betalen: ['nog betalen', 'nog betalen'], betaald: ['betaald', 'verwerkt'] };
  function uitRonde(pv, w) {
    if (pv !== 'doktersmaten') return [];
    const d = db('ronde'), uit = [], f = filter(w, 'x.draad', 'x.gemaakt');
    const basis = function (r, o) { return Object.assign({ t: r.gemaakt, draad: r.draad, gid: r.gmail_id, wie: naam(r), titel: kort(r.onderwerp, 160), vanzelf: false }, o); };
    for (const r of d.prepare(`SELECT x.*, b.naam van_naam, b.afzender, b.onderwerp, b.stukken bstukken, (SELECT soort FROM handeling h WHERE h.verzending = x.id ORDER BY h.id DESC LIMIT 1) hand FROM verzending x LEFT JOIN bericht b ON b.gmail_id = x.gmail_id WHERE ${f[0]}`).all(f[1])) {
      const e = basis(r, { wat: 'Naar Exact, ' + r.doel + (STAND[r.hand] ? ', ' + STAND[r.hand][r.doel === 'verkoop' ? 1 : 0] : '') + (zonderBedrag(r.bstukken) ? ', zonder bedrag' : '') });
      if (r.status === 'wacht') Object.assign(e, { wat: e.wat.replace(/^Naar Exact/, 'Gaat ' + klok(r.stuur_na) + ' naar Exact'), terug: { soort: 'exact', id: r.gmail_id }, uitleg: 'Tot dan kan hij terug.' });
      else if (r.status === 'bezig') e.uitleg = 'Gaat nu weg.';
      else if (r.status === 'verstuurd') Object.assign(e, { spoor: true, vast: 'staat in Exact', uitleg: UIT.exact });
      else if (r.status === 'al_doorgestuurd') Object.assign(e, { vast: 'was er al', uitleg: 'Deze factuur was al doorgestuurd; Socev stuurde hem niet nog eens.' });
      else if (r.status === 'onzeker') Object.assign(e, { let: true, vast: 'onzeker', uitleg: 'Onzeker of deze wegging. Kijk in Verzonden; Socev stuurt hem niet opnieuw.' });
      else if (r.fout) Object.assign(e, { weg: 'niet verstuurd', uitleg: kort(r.fout, 160).replace(/^niet verstuurd:\s*/i, '').replace(/^./, function (c) { return c.toUpperCase(); }) });
      else e.weg = r.status === 'teruggedraaid' ? 'teruggedraaid' : 'niet verstuurd';
      uit.push(e);
    }
    // wv5132: "Niet sturen" of "Hoort hier niet": de factuur is uit de lijst, de mail bleef staan; terug kan altijd
    const g = filter(w, 'draad', 'weg');
    for (const r of d.prepare(`SELECT gmail_id, draad, naam van_naam, afzender, onderwerp, weg FROM bericht WHERE weg IS NOT NULL AND ${g[0]}`).all(g[1])) uit.push(basis(r, { t: r.weg, wat: 'Uit de facturenlijst, niet naar Exact', terug: { soort: 'lijst', id: r.gmail_id }, uitleg: 'De mail bleef staan. Terugdraaien zet hem weer bij Facturen.' }));
    const laatste = d.prepare('SELECT id FROM handeling WHERE gmail_id = ? ORDER BY id DESC LIMIT 1');
    for (const r of d.prepare(`SELECT x.*, b.naam van_naam, b.afzender, b.onderwerp FROM handeling x LEFT JOIN bericht b ON b.gmail_id = x.gmail_id WHERE x.verzending IS NULL AND ${f[0]}`).all(f[1])) {
      const e = basis(r, { wat: 'Op ' + STAND[r.soort][0] + ' gezet' });
      if (r.status === 'terug' || r.status === 'terug_zetten') e.weg = 'teruggedraaid';
      else if (r.status === 'mislukt') Object.assign(e, { weg: 'niet gelukt', uitleg: kort(r.fout, 160) });
      else if (Date.parse(r.gemaakt) > nu() - EXACT_TERUG_MS && laatste.get(r.gmail_id).id === r.id) Object.assign(e, { terug: { soort: 'exact', id: r.gmail_id }, uitleg: 'Terugdraaien kan 10 minuten.' });
      else e.uitleg = UIT.label;
      uit.push(e);
    }
    return uit;
  }

  // ── knoppen, vaste kring, getekend stuk ──
  // wv5132: een uitgevoerd voorstel staat er als iets dat gebeurd is (niet in de gebiedende wijs); de zin van het voorstel staat ernaast
  const VDEED = { invullen: 'Ingevuld, concept klaargezet', uitzoeken: 'Uitgezocht, concept klaargezet' }, VKLAAR = { antwoord: 'Uitgezocht, geen concept', teken: 'Nagekeken, geen concept', invullen: 'Nagekeken, geen concept', taak: 'Taak gemaakt', herinner: 'Herinnering gemaakt', uitzoeken: 'Uitgezocht' };
  const w3b = 'Concept aan de boekhouder';
  const DEED = { antwoord: ['Concept klaargezet', 'Uitgezocht, geen concept', 'Concept maken'], kring: ['Concept klaargezet', 'Nagekeken, geen antwoord nodig', 'Concept maken'], zoek_uit: ['Uitgezocht, concept klaargezet', 'Uitgezocht', 'Uitzoeken'],
    todo: ['Taak gemaakt', 'Taak gemaakt', 'Taak maken'], boekhouder: ['Concept aan de boekhouder', 'Concept aan de boekhouder', 'Concept aan de boekhouder maken'], vraag: ['Vraag beantwoord, concept klaargezet', 'Vraag beantwoord', 'Vraag beantwoorden'], voorstel: ['', '', ''] };
  function conceptUitleg(pv, draad, t) { let n = null; try { n = io.conceptNog ? io.conceptNog(pv, draad, t) : null; } catch (e) { io.fout('gmail-deed', e); } return n === false ? { vast: 'concept weg', uitleg: UIT.conceptWeg } : { vast: 'weg te gooien in Gmail', uitleg: UIT.concept }; }
  function uitOpdracht(pv, w) {
    const d = db('opdracht'), uit = [], f = filter(w, 'x.thread_id', 'COALESCE(x.klaar, x.gestart, x.gezien)');
    for (const r of d.prepare(`SELECT x.* FROM opdracht x WHERE x.postvak = ? AND ${f[0]}`).all(pv, f[1])) {
      let v = null, stuk = null; try { v = JSON.parse(r.voorstel || 'null'); stuk = JSON.parse(r.stuk || 'null'); } catch (e) { v = null; }
      const w3 = DEED[r.soort] || ['Opdracht klaar', 'Opdracht klaar', 'Opdracht'], zin = r.soort === 'voorstel' ? kort(v && v.zin || 'Voorstel uitgevoerd', 120) : null;
      const e = { t: r.klaar || r.gestart || r.gezien, draad: r.thread_id, gid: r.bericht || r.gmail_id, wie: '', titel: r.soort === 'vraag' ? kort(r.vraag, 160) : '', vanzelf: r.soort === 'kring', job: r.job_id, van: r.gestart || r.gezien };
      if (stuk && stuk.naam ) uit.push({ t: r.gestart || r.gezien, draad: r.thread_id, gid: e.gid, wie: '', titel: kort(stuk.naam, 160), vanzelf: false, wat: 'Handtekening gezet', vast: 'op jouw druk', uitleg: 'Op bladzijde ' + (Number(stuk.pagina) || 1) + ' van ' + kort(stuk.naam, 120) + ', op jouw druk. Dit stuk gaat alleen weg als jij het concept verstuurt.' });
      if (r.status === 'wacht' || r.status === 'loopt') { uit.push(Object.assign(e, { t: r.gestart || r.gezien, wat: zin || w3[2], bezig: true })); continue; }
      if (r.status === 'vraag') { let c = null; try { c = JSON.parse(r.concept || 'null'); } catch (x) { c = null; } uit.push(Object.assign(e, { wat: 'Concept, wacht op je antwoord', vast: 'nog niet in Gmail', uitleg: 'De vraag staat bij de mail: ' + kort(c && c.vraag && c.vraag.zin || '', 160) })); continue; }   // wv5083
      if (r.status === 'opgegeven' && r.reden === 'nieuwere druk') continue;
      if (r.status === 'opgegeven' && r.reden === 'gestopt') { uit.push(Object.assign(e, { wat: zin || w3[2], weg: 'gestopt' })); continue; }   // wv5109
      if (r.status === 'opgegeven' && r.reden === 'teruggedraaid') { uit.push(Object.assign(e, { wat: zin ? VDEED[v && v.soort] || 'Concept klaargezet' : w3[0], isConcept: true, weg: 'teruggedraaid' })); continue; }   // wv5087
      const af = function () { let a = null; try { a = JSON.parse(r.af || 'null'); } catch (x) { a = null; } return a && ID_RE.test(String(a.draad || '')) ? a : null; }, elders = function (a) { return Object.assign({ isConcept: true, cpv: a.postvak || pv, cdraad: a.draad }, conceptUitleg(a.postvak || pv, a.draad, r.klaar)); };
      if (zin) e.titel = zin;
      if (r.status === 'concept') Object.assign(e, { wat: zin ? VDEED[v && v.soort] || 'Concept klaargezet' : w3[0], isConcept: true }, conceptUitleg(pv, r.thread_id, r.klaar));
      else if (r.status === 'klaar' && v && v.soort === 'boekhouder') { const a = af(); if (a) Object.assign(e, { wat: w3b }, elders(a)); else e.wat = zin; }
      else if (r.status === 'klaar' && af()) Object.assign(e, { wat: zin ? VDEED[v && v.soort] || 'Concept klaargezet' : w3[0] }, elders(af()));   // wv5087: het concept dat uit een vraag of uitzoekklus kwam staat er nu bij
      else if (r.status === 'klaar' && v && v.soort === 'afspraak' && r.soort === 'voorstel') Object.assign(e, kaartVan(r.uitkomst));
      else if (r.status === 'klaar') Object.assign(e, { wat: zin ? VKLAAR[v && v.soort] || zin : w3[1] }, r.soort === 'todo' || (v && (v.soort === 'taak' || v.soort === 'herinner')) ? { vast: 'staat in Todoist', uitleg: 'Weghalen doe je in Todoist.' } : {});
      else Object.assign(e, { wat: zin || w3[2], weg: 'niet gelukt', titel: r.soort === 'vraag' ? e.titel : '' }, (r.soort === 'boekhouder' || r.concept) && r.uitkomst ? { uitleg: kort(r.uitkomst, 200) } : {});
      uit.push(e);
    }
    const g = filter(w, 'x.draad', 'x.gemaakt'), heeft = d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'post'").get();
    if (pv === 'prive' && heeft) for (const r of d.prepare(`SELECT x.* FROM post x WHERE ${g[0]}`).all(g[1])) {
      let aan = []; try { aan = [].concat(JSON.parse(r.aan)); } catch (e) { aan = [r.aan]; }
      const e = { t: r.gemaakt, draad: r.draad, gid: null, wie: '', titel: '', vanzelf: false, wat: 'Getekend stuk naar ' + aan.map(naamUit).join(', ') };
      if (r.status === 'wacht') Object.assign(e, { terug: { soort: 'post', id: r.id }, uitleg: 'Gaat om ' + klok(r.stuur_na) + ' weg.' });
      else if (r.status === 'bezig') e.uitleg = 'Gaat nu weg.';
      else if (r.status === 'verstuurd') Object.assign(e, { spoor: true, vast: 'verstuurd', uitleg: UIT.verstuurd });
      else if (r.status === 'onzeker') Object.assign(e, { let: true, vast: 'onzeker', uitleg: 'Onzeker of deze wegging. Kijk in Verzonden.' });
      else e.weg = /terug/.test(r.status) && !r.fout ? 'teruggedraaid' : 'niet verstuurd';
      uit.push(e);
    }
    return uit;
  }

  // ── wv5109: een taak of herinnering die het vak zelf maakte (gmail-doe.js); terugdraaien vinkt hem af in Todoist ──
  function uitVak(pv, w) {
    const d = db('opdracht'); if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vak_daad'").get()) return [];
    const f = filter(w, 'x.thread_id', 'x.tijd');
    return d.prepare(`SELECT x.* FROM vak_daad x WHERE x.postvak = ? AND ${f[0]}`).all(pv, f[1]).map(function (r) {
      const e = { t: r.tijd, draad: r.thread_id, gid: r.gmail_id, wie: '', titel: kort(r.titel, 160), vanzelf: false, wat: r.soort === 'herinner' ? 'Herinnering gemaakt' : 'Taak gemaakt' };
      if (r.status === 'klaar') return Object.assign(e, { terug: { soort: 'taak', id: r.id }, uitleg: 'Staat in Todoist. Terugdraaien vinkt hem daar af.' });
      if (r.status === 'terug') return Object.assign(e, { weg: 'teruggedraaid' });
      if (r.status === 'bezig') return Object.assign(e, { bezig: true });
      return Object.assign(e, r.status === 'onzeker' ? { let: true, vast: 'onzeker', uitleg: 'Onzeker of hij in Todoist staat. Kijk daar even.' } : { weg: 'niet gelukt' });
    });
  }

  // ── elk ander concept van Socev; wat al bij een knop of de vaste kring staat niet nog eens ──
  function uitRegister(pv, w, ops) {
    let boek = null; try { boek = io.boekhouder ? io.boekhouder() : null; } catch (e) { io.fout('gmail-deed', e); }
    let och = new Set(); try { och = io.ochtend ? io.ochtend() : och; } catch (e) { io.fout('gmail-deed', e); }
    return io.register().filter(function (r) {
      return r && ID_RE.test(String(r.thread_id || '')) && (r.postvak === 'doktersmaten') === (pv === 'doktersmaten') && Date.parse(r.aangemaakt) > 0 && (w.draad ? r.thread_id === w.draad : r.aangemaakt >= w.sinds);
    }).filter(function (r) {
      const t = Date.parse(r.aangemaakt);
      return r.bron === 'terugzet' || !ops.some(function (o) { return (o.job && o.job === r.klus) || (!r.klus && o.isConcept && o.draad === r.thread_id && t >= Date.parse(o.van) - 60000 && t <= Date.parse(o.t) + 120000); });
    }).map(function (r) {
      return Object.assign({ t: r.aangemaakt, draad: r.thread_id, gid: null, wie: kort(r.wie, 60), aan: r.aan, isConcept: true, titel: kort(r.onderwerp, 160), bron: r.bron, wat: r.bron === 'vervang' ? 'Concept vervangen' : r.bron === 'terugzet' ? 'Concept teruggezet' : boek && String(r.aan || '').toLowerCase().includes(boek) ? w3b : 'Concept klaargezet',
        vanzelf: /-auto$/.test(String(r.soort || '')) || r.bron === 'pot-verzend' || och.has(r.concept_id) }, conceptUitleg(pv, r.thread_id, r.aangemaakt));
    });
  }

  // ── wat de Facturen-app met deze mail verstuurde of klaarzette ──
  function uitFacturen(pv, w) {
    const d = db('facturen'), uit = [], b = FAC_BRON[pv], vr = b.map(function () { return '?'; }).join(',');
    const haal = function (tabel, kolommen, tijd, ok) {
      const f = filter(w, 'b.draad_id', tijd);
      return d.prepare(`SELECT ${kolommen}, ${tijd} tijd, f.id fid, f.leverancier_naam, b.message_id, b.draad_id, b.onderwerp, b.afzender FROM ${tabel} x JOIN factuur f ON f.id = x.factuur JOIN bericht b ON b.id = f.bericht JOIN bron r ON r.id = b.bron WHERE ${ok} AND r.naam IN (${vr}) AND ${f[0]}`).all(...b, f[1]);
    };
    const rij = function (r, o) { return Object.assign({ t: r.tijd, draad: r.draad_id, gid: r.message_id, wie: kort(r.leverancier_naam, 60) || naamUit(r.afzender), titel: kort(r.onderwerp, 160), spoor: true, link: { tekst: 'Open Facturen', factuur: r.fid } }, o); };
    for (const r of haal('opdracht', 'x.modus, x.aangemaakt_door, x.doeladres', 'x.verzend_reservering_op', "x.status = 'gelukt' AND x.verzend_reservering_op IS NOT NULL")) {
      const naar = /exactonline/i.test(r.doeladres) ? 'Exact' : 'de boekhouder';
      uit.push(rij(r, Object.assign({ vanzelf: !/^david/i.test(String(r.aangemaakt_door || '')) }, r.modus === 'concept' ? { wat: 'Concept naar ' + naar + ' klaargezet', vast: 'weg te gooien in Gmail', uitleg: 'Weghalen doe je zelf in Concepten.' } : { wat: 'Factuur naar ' + naar + ' gestuurd', uitleg: naar === 'Exact' ? UIT.exact : UIT.verstuurd })));
    }
    for (const r of haal('betaal_verzending', 'x.aangemaakt_door', 'x.verzonden_op', "x.status = 'verstuurd'")) uit.push(rij(r, { vanzelf: !/^david/i.test(String(r.aangemaakt_door || '')), wat: 'NOG BETALEN naar Cynthia gestuurd', uitleg: UIT.verstuurd }));
    return uit;
  }

  // wv5087: per gesprek hoort Terugdraaien of Terugzetten bij het nieuwste concept; een oudere versie is vervangen of was teruggedraaid
  function conceptTerug(pv, uit) {
    const per = new Map();
    for (const x of uit) if (x.isConcept) { const k = (x.cpv || pv) + ' ' + (x.cdraad || x.draad); if (!per.has(k)) per.set(k, []); per.get(k).push(x); }
    for (const l of per.values()) {
      l.sort(function (a, b) { return String(b.t).localeCompare(String(a.t)); });
      l.forEach(function (x, i) { const n = i && l[i - 1].bron; if (x.weg || !n) return; if (n === 'terugzet') Object.assign(x, { weg: 'teruggedraaid' }); else if (n === 'vervang') Object.assign(x, { vast: 'vervangen', uitleg: 'Er kwam een nieuwere versie voor in de plaats.' }); });
      const x = l[0], draad = x.cdraad || x.draad; let s = null; try { s = io.conceptStand ? io.conceptStand(x.cpv || pv, draad) : null; } catch (e) { io.fout('gmail-deed', e); }
      if (!s || Date.parse(x.t) < Date.parse(s.gemaakt) - 5000) continue;
      if (s.weg) Object.assign(x, { weg: 'teruggedraaid', uitleg: s.her ? 'Terugzetten kan tot ' + (dagVan(Date.parse(s.weg) + 86400000) === dagVan(nu()) ? 'vandaag ' : 'morgen ') + klok(Date.parse(s.weg) + 86400000) + '.' : '', her: s.her ? Object.assign({ soort: 'concept', id: s.her }, x.cpv && x.cpv !== pv ? { postvak: x.cpv } : {}) : null });
      else if (x.weg || x.vast === 'concept weg') continue;
      else if (s.kan) { Object.assign(x, { terug: Object.assign({ soort: 'concept', id: s.kan }, x.cpv && x.cpv !== pv ? { postvak: x.cpv } : {}), uitleg: s.onzeker || UIT.conceptKan }); if (s.onzeker) x.let = true; delete x.vast; }
      else if (s.bezig) x.uitleg = 'Socev is ermee bezig.';
      else if (s.niet) x.uitleg = s.niet;
    }
  }
  // wv5087: de gesprekken waar het label Socev op hoort. Voor één gesprek moet elk logboek te lezen zijn, anders zou het label er ten onrechte af gaan.
  function spoor(pv, w) {
    if (!geldig(pv, w.draad)) return [];
    const h = haal(pv, w); if (w.draad && h.mist.length) throw new Error('niet te lezen: ' + h.mist.join(', '));
    return h.l.filter(function (x) { return (x.spoor || x.isConcept) && !x.weg && !x.bezig && ID_RE.test(String(x.draad || '')); }).map(function (x) { return { draad: x.draad, gid: x.gid && ID_RE.test(String(x.gid)) ? x.gid : null, t: x.t }; });
  }
  function haal(pv, w) {
    const uit = [], mist = [], doe = function (naam_, f) { try { const l = f(); for (const x of l) uit.push(x); return l; } catch (e) { io.fout('gmail-deed', e); mist.push(naam_); return []; } };
    doe('MailMan', function () { return uitMailman(pv, w); });
    doe('Exact', function () { return uitRonde(pv, w); });
    const ops = doe('de knoppen', function () { return uitOpdracht(pv, w); });
    doe('taken', function () { return uitVak(pv, w); });
    doe('concepten', function () { return uitRegister(pv, w, ops); });
    doe('Facturen', function () { return uitFacturen(pv, w); });
    conceptTerug(pv, uit);
    // het label CONCEPT_KLAAR hoort bij het concept: staat dat er al, dan niet nog een regel
    const metConcept = new Set(uit.filter(function (x) { return x.isConcept; }).map(function (x) { return x.draad; }));
    for (let i = uit.length - 1; i >= 0; i--) if (uit[i].groep === 'label CONCEPT_KLAAR' && metConcept.has(uit[i].draad)) uit.splice(i, 1);
    // namen erbij waar een logboek ze niet heeft (MailMan bewaart ze 14 dagen)
    const koppen = new Map();
    for (const x of uit) if (!x.wie || !x.titel) {
      if (!koppen.has(x.draad)) { let k = {}; try { k = db('mailman').prepare("SELECT afzender, van_naam, onderwerp FROM besluit WHERE postvak = ? AND thread_id = ? AND onderwerp IS NOT NULL ORDER BY (COALESCE(labels, '') LIKE '%SENT%' OR COALESCE(labels, '') LIKE '%DRAFT%'), id DESC LIMIT 1").get(PV[pv], x.draad) || {}; } catch (e) { io.fout('gmail-deed', e); } koppen.set(x.draad, k); }
      const k = koppen.get(x.draad); x.wie = x.wie || (x.aan && String(k.afzender || '').toLowerCase() !== String(x.aan).toLowerCase() ? naamUit(x.aan) : naam(k)); x.titel = x.titel || kort(k.onderwerp, 160);
    }
    return { l: uit.filter(function (x) { return x.t; }).sort(function (a, b) { return String(b.t).localeCompare(String(a.t)); }), mist };
  }
  function rij(x) {
    const r = { id: '', t: x.t, wat: x.wat, draad: x.draad, wie: x.wie || '', titel: x.titel || '', vanzelf: !!x.vanzelf };
    for (const k of ['terug', 'her', 'weg', 'vast', 'uitleg', 'link', 'let', 'bezig']) if (x[k]) r[k] = x[k];
    if (r.weg) { delete r.terug; delete r.vast; }
    return r;
  }
  // Gewone labels (groep) op één regel per soort, met de mails erachter; één mail blijft een gewone regel
  function bundel(l) {
    const per = new Map(), uit = [];
    for (const x of l) {
      if (!x.groep || x.weg) { uit.push(rij(x)); continue; }
      const k = x.groep + (x.vanzelf ? '' : ' zelf'), g = per.get(k);
      if (!g) { const r = rij(x); per.set(k, { r, leden: [x] }); uit.push(r); } else g.leden.push(x);
    }
    for (const g of per.values()) if (g.leden.length > 1) {
      g.r.n = g.leden.length; g.r.wie = ''; g.r.titel = '';
      if (g.leden.length > LEDEN_MAX) g.r.meer = g.leden.length - LEDEN_MAX;
      g.r.leden = g.leden.slice(0, LEDEN_MAX).map(function (x) { return { t: x.t, draad: x.draad, wie: x.wie, titel: x.titel }; });
    }
    return uit;
  }
  // In één gesprek: hetzelfde op dezelfde dag (een draad met zes berichten) is één regel; wat terug kan of teruggedraaid is blijft los
  function perMail(l) {
    const per = new Map(), uit = [];
    for (const x of l) {
      const k = x.wat + dagVan(Date.parse(x.t)) + !!x.vanzelf, g = x.terug || x.weg || x.bezig ? null : per.get(k);
      if (g) { g.n = (g.n || 1) + 1; continue; }
      const r = rij(x); uit.push(r); if (!x.terug && !x.weg && !x.bezig) per.set(k, r);
    }
    return uit;
  }
  const telt = function (l) { return l.filter(function (r) { return !r.weg && !r.bezig; }).length; };
  const nummer = function (l, v) { l.forEach(function (r) { r.id = v + require('crypto').createHash('sha256').update([r.t, r.wat, r.draad, r.weg || '', r.vanzelf].join('|')).digest('hex').slice(0, 10); }); return l; };
  function lopend(pv, draad) { try { return Number(db('opdracht').prepare("SELECT count(*) n FROM opdracht WHERE postvak = ? AND status IN ('wacht', 'loopt') AND thread_id <> ?").get(pv, draad || '').n); } catch (e) { io.fout('gmail-deed', e); return 0; } }
  const geldig = function (pv, draad) { return Object.prototype.hasOwnProperty.call(PV, pv) && (draad == null || ID_RE.test(String(draad))); };
  // Het hele vakje: deze mail (als er een open is), vandaag (de andere mails) en gisteren
  function toon(pv, draad) {
    if (!geldig(pv, draad)) return { n: 0, mail: null, vandaag: [], gisteren: [], loopt: 0, mist: [] };
    const van = dagStart(nu(), 0), alles = haal(pv, { sinds: new Date(dagStart(nu(), 1)).toISOString() }), m = draad ? haal(pv, { draad: String(draad) }) : null;
    const rest = alles.l.filter(function (x) { return x.draad !== draad; }), v = bundel(rest.filter(function (x) { return Date.parse(x.t) >= van; })), g = bundel(rest.filter(function (x) { return Date.parse(x.t) < van && !x.bezig; }));
    const mail = m ? perMail(m.l) : null;
    return { n: telt(mail || v), loopt: lopend(pv, draad), mail: mail && nummer(mail.slice(0, MAIL_MAX), 'm'), meer: (mail && mail.length > MAIL_MAX ? mail.length - MAIL_MAX : 0), vandaag: nummer(v.slice(0, VANDAAG_MAX), 'v'), gisteren: nummer(g.slice(0, VANDAAG_MAX), 'g'), meer_vandaag: Math.max(0, v.length - VANDAAG_MAX), meer_gisteren: Math.max(0, g.length - VANDAAG_MAX),
      mist: Array.from(new Set(alles.mist.concat(m ? m.mist : []))) };
  }
  // Alleen het getal op de knop, voor bij de andere antwoorden (draad, lijst)
  function tel(pv, draad) {
    if (!geldig(pv, draad)) return { n: 0, loopt: 0 };
    const h = haal(pv, draad ? { draad: String(draad) } : { sinds: new Date(dagStart(nu(), 0)).toISOString() });
    return { n: telt(draad ? perMail(h.l) : bundel(h.l)), loopt: lopend(pv, draad) };
  }
  return { toon, tel, spoor };
}
module.exports = { maak, dagStart, naamUit, PV, kaartVan };
