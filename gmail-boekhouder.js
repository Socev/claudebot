'use strict';
/*
 * gmail-boekhouder.js — Naar boekhouder: één druk in Doktersmaten zet de bijlage van deze mail als concept klaar voor de boekhouder (wv5078, het Socev-lint stap 4; plan vault
 * "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 3; David 24-12-2026 11:09 "Ja, en bouw door tot ik het kan proberen").
 *
 * WAAROM. David stuurt bonnetjes, declaraties en schadenota's uit Doktersmaten met de hand door naar de boekhouder: 72 mails in een jaar, 9 in december 2026, bijna altijd met twee of drie
 * woorden erbij ("Bonnetje Groenhouten"). Zo ziet het concept er dus ook uit, als doorstuurmail in hetzelfde gesprek: hij kijkt en drukt op Verzenden.
 * VEILIG. Geen taalmodel. Het adres komt uit de instellingen van Facturen (entiteit.afschrift_doel of boekhoud_doel met route mail), nooit uit de mail; staan daar twee verschillende adressen en
 * heeft Groenhouten er zelf geen, dan is er geen knop. Er wordt niets verstuurd: het concept loopt over mailconceptDoktersmaten (server.js, registerrij mailconcept-doktersmaten: één concept per
 * gesprek, vaste bestandssoorten, 11 MB). Alleen bijlagen uit de binnengekomen mail zelf; kan er één niet mee, dan komt er geen half concept maar een zin waarom.
 * OPSLAG. Eén rij in opdracht.sqlite (soort boekhouder, alleen id's en stand) en de namen van de bijlagen per bericht (tabel boek_stuk), zodat een plaatje in een handtekening geen knop geeft.
 * PUUR: adresUit, echteNaam, kopregel, tekst, onderwerp.
 * io = { db() → opdracht.sqlite, nu(), fout(soort, e), entiteiten() → [{ sleutel, boekhoud_doel, boekhoud_route, afschrift_doel, actief }], log(draad) → berichten uit MailMan (oud → nieuw),
 *   lijst(gmail_id) → Promise<[naam]>, haal(gmail_id, naam) → Promise<Buffer>, mail(gmail_id) → Promise<{ van, datum, onderwerp, tekst }>, concept(d, draad) → Promise<{ status, j }>,
 *   nieuwer(draad, gmail_id) → Promise<bool> (staat er in Gmail zelf een later bericht van een ander? gooit als dat niet zeker is), ging(draad, na) → ISO of null (stuurde David na dat moment al iets uit dit gesprek naar de boekhouder; mail-gewoonte.js weet dat ook als MailMan de namen al wiste), conceptNog(draad, na) → true | false | null }
 */
const ID = /^[0-9a-f]{12,24}$/, ADRES = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;
const MAX_BYTES = 11 * 1024 * 1024, MAX_STUKS = 10, TEKST_MAX = 4000, KWIJT_MS = 5 * 60000, LEES_WEER_MS = 5 * 60000, DAG = 86400000;
// Plaatjes uit de opmaak: "image001.png" maakt Outlook van een logo. "image0.jpeg" is een foto van een iPhone, vaak het bonnetje zelf.
const LOS_BEELD = /^(?:image(?:\d{3,})?|logo\w*|brand[-_]\w+|outlook-\w+|banner\w*|icon\w*)[^.\d]*\.?(?:png|jpe?g|gif|svg)?$/i;
const echteNaam = function (n) { return typeof n === 'string' && !!n.trim() && !LOS_BEELD.test(n.trim()); };
const KAN = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain', xml: 'application/xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const isExact = function (a) { return /@(?:[\w-]+\.)*exactonline\./i.test(a); };

// Het vaste adres van de boekhouder voor een entiteit, of anders het enige dat in de instellingen staat; twee verschillende = geen (nooit gokken).
function adresUit(rijen, sleutel) {
  const van = function (r) { return [r.afschrift_doel, r.boekhoud_route === 'mail' ? r.boekhoud_doel : null].filter(function (a) { return typeof a === 'string' && ADRES.test(a) && !isExact(a); }).map(function (a) { return a.toLowerCase(); }); };
  const l = (rijen || []).filter(function (r) { return r && r.actief && r.sleutel !== 'prive'; }), eigen = l.find(function (r) { return r.sleutel === sleutel; }), e = eigen ? van(eigen) : [];
  if (e.length) return e[0];
  const alle = Array.from(new Set(l.flatMap(van)));
  return alle.length === 1 ? alle[0] : null;
}
const SOORT = [[/schadenota/i, 'Schadenota'], [/declaratie/i, 'Declaratie'], [/jaaropga(?:ve|af)/i, 'Jaaropgave'], [/afschrift/i, 'Afschrift'], [/uitkering/i, 'Uitkering'], [/bon(?:netje|nen|netjes)?\b|kassa|pinbetaling/i, 'Bonnetje'], [/credit(?:nota|factuur)/i, 'Creditnota'], [/factuur|\bnota\b/i, 'Nota']];
function kopregel(onderw, namen, mail) {   // eerst het onderwerp en de bestandsnaam, anders de eerste zinnen van de mail
  let t = [onderw].concat(namen).join(' ').replace(/[_.]/g, ' '); const zoek = function () { return SOORT.find(function (x) { return x[0].test(t); }); }, n = namen.length;
  let s = zoek(); if (!s) { t = String(mail || '').slice(0, 300); s = zoek(); }
  return (!s ? (n > 1 ? 'Stukken' : 'Stuk') : s[1] === 'Bonnetje' && (n > 1 || /bonnen|bonnetjes/i.test(t)) ? 'Bonnetjes' : s[1]) + ' Groenhouten';
}
const onderwerp = function (o, kop) { const t = kort(o, 280); return /^(?:fwd?|doorge\w*|doorst\w*)\s*:/i.test(t) && t.replace(/^[^:]*:/, '').trim() ? t : 'Fwd: ' + (t.replace(/^(?:fwd?|doorge\w*|doorst\w*)\s*:\s*$/i, '') || kop); };
const datumMooi = function (d) { const t = Date.parse(d); if (!Number.isFinite(t)) return kort(d, 60); const f = function (o) { return new Intl.DateTimeFormat('nl-NL', Object.assign({ timeZone: 'Europe/Amsterdam' }, o)).format(new Date(t)); }; return f({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + ' om ' + f({ hour: '2-digit', minute: '2-digit' }); };
// Zoals een gewone doorstuurmail: zijn paar woorden, met eronder van wie het kwam en wat er stond (zonder het citaat daar weer onder)
function tekst(kop, m, zonderCitaat) {
  const t = zonderCitaat(m.tekst || '').replace(/\n{3,}/g, '\n\n').trim();
  return kop + '\n\n---------- Forwarded message ---------\nVan: ' + kort(m.van, 200) + '\nDatum: ' + datumMooi(m.datum) + '\nOnderwerp: ' + (kort(m.onderwerp, 280) || '(geen)') + (t ? '\n\n' + (t.length > TEKST_MAX ? t.slice(0, TEKST_MAX) + ' […]' : t) : '') + '\n';
}

function maak(io) {
  const nu = io.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); }, zonderCitaat = require('./mail-voorstel.js').zonderCitaat;
  const leest = new Map(), bezig = new Set();
  let klaar = null;
  function db() { const d = io.db(); if (klaar !== d) { d.exec('CREATE TABLE IF NOT EXISTS boek_stuk (gmail_id TEXT PRIMARY KEY, namen TEXT NOT NULL, tijd TEXT NOT NULL)'); d.prepare('DELETE FROM boek_stuk WHERE tijd < ?').run(iso(nu() - 120 * DAG)); klaar = d; } return d; }
  // Doktersmaten is van Groenhouten; in privé kan het om elke entiteit gaan: dan alleen als er maar één boekhouder is (Codex MOET 3)
  function adres(prive) { try { return adresUit(io.entiteiten(), prive ? null : 'groenhouten'); } catch (e) { io.fout('gmail-boekhouder', e); return null; } }
  // Het nieuwste binnengekomen bericht met een stuk, uit het MailMan-logboek (soorten bestand); null = geen, of MailMan kent de mail nog niet
  const bron = function (l) { return l.filter(function (b) { return !b.uit && !b.concept && (b.bijlagen || []).some(function (m) { return !/^text\/(?!csv|xml)|calendar|pkcs7|pgp/i.test(m); }); }).pop() || null; };
  // Namen van de echte stukken; onbekend = nu ophalen (null), zo weten we of een plaatje een bonnetje of een logo is
  function namen(id) {
    const r = db().prepare('SELECT namen FROM boek_stuk WHERE gmail_id = ?').get(id);
    if (r) return JSON.parse(r.namen);
    const vorig = leest.get(id);
    if (vorig === true || (vorig && nu() - vorig < LEES_WEER_MS)) return vorig === true ? null : [];
    leest.set(id, true);
    Promise.resolve().then(function () { return leesNamen(id); }).then(function () { leest.delete(id); }, function (e) { if (leest.size > 200) leest.clear(); leest.set(id, nu()); io.fout('gmail-boekhouder', e); });
    return null;
  }
  async function leesNamen(id) {
    const l = (await io.lijst(id)).filter(echteNaam).map(function (n) { return String(n); });
    db().prepare('INSERT OR REPLACE INTO boek_stuk (gmail_id, namen, tijd) VALUES (?, ?, ?)').run(id, JSON.stringify(l), iso());
    return l;
  }
  const rij = function (id) { return db().prepare("SELECT * FROM opdracht WHERE postvak = 'doktersmaten' AND soort = 'boekhouder' AND gmail_id = ?").get(id); };
  const zet = function (id, status, reden, uitkomst) { db().prepare("UPDATE opdracht SET status = ?, klaar = ?, reden = ?, uitkomst = ? WHERE postvak = 'doktersmaten' AND soort = 'boekhouder' AND gmail_id = ?").run(status, iso(), reden || null, uitkomst || null, id); };
  function herstel(r) {   // de pod herstartte midden in het klaarzetten: niet raden of het er staat
    if (r && r.status === 'loopt' && !bezig.has(r.gmail_id) && nu() - Date.parse(r.gestart) > KWIJT_MS) { zet(r.gmail_id, 'mislukt', 'onbekend', 'Onzeker of het concept er staat; kijk onder deze mail.'); return rij(r.gmail_id); }
    return r;
  }
  /*
   * De knop bij deze mail: null (geen knop), { leest: true }, of { stand: 'kan' | 'bezig' | 'concept' | 'weg', op, fout }. weg = Davids mail aan de boekhouder staat al in dit gesprek.
   */
  function stand(draad) {
    if (!ID.test(String(draad || ''))) return null;
    const l = io.log(draad), b = bron(l), a = b ? adres() : null; if (!b || !a) return null;
    const uit = l.filter(function (x) { return x.uit && !x.concept && x.ontvangen > b.ontvangen && (x.aan || []).some(function (y) { return String(y).toLowerCase().includes(a); }); }).pop();
    let ging = uit ? uit.ontvangen : null; if (!ging && io.ging) try { ging = io.ging(draad, b.ontvangen); } catch (e) { io.fout('gmail-boekhouder', e); }
    if (ging) return { stand: 'weg', op: ging };
    const r = herstel(rij(b.gmail_id));
    if (r && r.status === 'loopt') return { stand: 'bezig' };
    if (r && r.status === 'concept' && io.conceptNog(draad, r.klaar) !== false) return { stand: 'concept', op: r.klaar };
    const n = namen(b.gmail_id); if (!n) return { leest: true };
    return n.length ? { stand: 'kan', n: n.length, fout: r && r.status === 'mislukt' && nu() - Date.parse(r.klaar) < DAG ? r.uitkomst : null } : null;
  }
  // David drukte. De rij staat er meteen (de knop zegt bezig); ophalen en klaarzetten loopt door, ook als hij verder klikt.
  function druk(draad, ziet) {   // ziet = het laatste bericht dat hij in Gmail voor zich heeft
    const s = stand(draad), nee = function (code, t) { return { status: code, j: { ok: false, fout: t } }; };
    if (!s) return nee(409, 'bij deze mail zit geen stuk voor de boekhouder');
    if (s.leest) return nee(409, 'Socev kijkt nog welke bijlage erbij zit; druk zo nog eens');
    if (s.stand !== 'kan') return { status: 200, j: { ok: true, al: s.stand } };
    const b = bron(io.log(draad)), t = iso(), d = db();
    d.prepare(`INSERT INTO opdracht (postvak, soort, thread_id, gmail_id, bericht, gezien, gestart, status, bron) VALUES ('doktersmaten', 'boekhouder', ?, ?, ?, ?, ?, 'loopt', 'knop')
      ON CONFLICT (postvak, soort, gmail_id) DO UPDATE SET status = 'loopt', gezien = excluded.gezien, gestart = excluded.gestart, klaar = NULL, reden = NULL, uitkomst = NULL, keer = keer + 1`).run(draad, b.gmail_id, b.gmail_id, t, t);
    bezig.add(b.gmail_id);
    const p = werk(draad, b.gmail_id, !ziet || io.log(draad).some(function (x) { return x.gmail_id === ziet; })).catch(function (e) { io.fout('gmail-boekhouder', e); zet(b.gmail_id, 'mislukt', 'lezen', 'De bijlage was niet op te halen; er staat nog niets klaar.'); }).finally(function () { bezig.delete(b.gmail_id); });
    return { status: 200, j: { ok: true }, _klaar: p };
  }
  async function werk(draad, id, bekend) {
    const mis = function (reden, t) { zet(id, 'mislukt', reden, t); };
    // MailMan loopt tot een kwartier achter: een herziene versie van het stuk mag nooit onder de oude vallen (Codex MOET 4)
    let nieuwer = null; try { nieuwer = await io.nieuwer(draad, id); } catch (e) { io.fout('gmail-boekhouder', e); }
    if (nieuwer || (nieuwer === null && !bekend)) return mis('nieuwer bericht', 'Er kwam net iets nieuws in dit gesprek; Socev ziet het binnen een kwartier. Er staat nog niets klaar.');
    const a = adres(); if (!a) return mis('adres', 'Er staat geen vast adres van de boekhouder in Facturen.');
    const n = await leesNamen(id), ext = function (x) { return (/\.([a-z0-9]{2,5})$/i.exec(x) || ['', ''])[1].toLowerCase(); };
    if (!n.length) return mis('geen stuk', 'Er zit geen stuk bij deze mail.');
    if (n.length > MAX_STUKS) return mis('te veel', 'Er zitten ' + n.length + ' stukken bij, dat is meer dan er in een concept passen. Stuur deze zelf door.');
    const vreemd = n.find(function (x) { return !Object.prototype.hasOwnProperty.call(KAN, ext(x)); });
    if (vreemd) return mis('soort', '"' + kort(vreemd, 60) + '" kan Socev niet meesturen. Stuur deze zelf door.');
    if (new Set(n).size < n.length) return mis('dubbele naam', 'Twee bijlagen heten hetzelfde; Socev kan ze niet uit elkaar houden. Stuur deze zelf door.');
    const m = await io.mail(id), bijlagen = []; let som = 0;
    for (const x of n) {
      const b = await io.haal(id, x); if (!b || !b.length) return mis('lezen', '"' + kort(x, 60) + '" was niet op te halen; er staat nog niets klaar.');
      som += b.length; if (som > MAX_BYTES) return mis('te groot', 'De bijlagen zijn samen te groot voor een concept (meer dan 11 MB). Stuur deze zelf door.');
      bijlagen.push({ naam: x.length > 200 ? x.slice(0, 190) + '.' + ext(x) : x, mime: KAN[ext(x)], inhoud_base64: b.toString('base64') });
    }
    const kop = kopregel(m.onderwerp, n, zonderCitaat(m.tekst || '')), u = await io.concept({ aan: a, onderwerp: onderwerp(m.onderwerp, kop), concept: tekst(kop, m, zonderCitaat), bijlagen, wie: 'de boekhouder', wat: n.length > 1 ? n.length + ' bijlagen' : 'bijlage' }, draad), j = u && u.j || {};
    if (j.gemaakt && j.bijlagen === n.length) return zet(id, 'concept', 'klaar', null);
    if (j.gemaakt) return mis('bijlagen', 'Het concept staat er, maar niet alle bijlagen hangen eraan. Kijk het na voordat je verstuurt.');
    return mis(j.reden || 'fout', { bestaand_concept: 'Er staat al een concept in dit gesprek; verstuur dat eerst of gooi het weg.', uit: 'Concepten in Doktersmaten staan uit.', onbekend: 'Onzeker of het concept er staat; kijk onder deze mail.' }[j.reden] || (u && u.status === 429 ? 'Hooguit 10 concepten per uur in dit postvak; probeer het straks nog eens.' : 'Het concept lukte niet; er staat nog niets klaar.'));
  }
  return { stand, druk, adres };
}
module.exports = { maak, adresUit, echteNaam, LOS_BEELD, kopregel, onderwerp, tekst };
