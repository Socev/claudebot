'use strict';
/*
 * gmail-doe.js — het open vak in Gmail verandert iets (wv5109, het Socev-lint stap 7; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 4; David 24-12-2026 11:09
 * "Ja, en bouw door tot ik het kan proberen").
 *
 * gmail-vak.js zegt wat er mag (plan: alleen wat Davids eigen woorden dekken), dit bestand voert het uit: code, nooit een agent, en alleen over wegen die er al waren. Er bestaan hier zes handelingen:
 *   brain, facturen   mailman.mailNaar (MailMan zet het label); terug zolang het label er niet staat
 *   taak, herinner    één taak in Davids Todoist; de titel is wat hij typte, anders het onderwerp zonder link, adres of rekeningnummer; terugdraaien vinkt hem af (niets wordt verwijderd)
 *   terugdraaien      wat in Socev deed nog terug kan, over dezelfde wegen; is er meer dan één ding, dan vraagt Socev welk
 *   ronde             Doktersmaten naar Exact (gmail-ronde.js stuur); altijd pas na een tweede druk, met welk stuk, de waarschuwingen en het bedrag in de vraag
 *   voortaan          een vaste afspraak voor deze afzender (wv5190, stap 8): Socev schrijft hem uit met hoeveel mails het waren; pas de druk op Zet aan (voortaan_ja) maakt de regel in MailMan (mailman.js
 *                     AFSPRAAK: Brain, Facturen, label Nieuwsbrief, label Overig). Het adres komt uit de kop van de mail zoals MailMan hem kent, nooit uit de tekst of uit de extensie
 * Versturen, doorsturen, betalen en verwijderen bestaan niet: daar is hier geen code voor. Niets uit een mail (adres, rekeningnummer, link) komt in een handeling.
 *
 * NOOIT TWEE KEER. Elke taak krijgt eerst een rij (vak_daad, unieke sleutel); viel de pod uit tussen het vragen en het antwoord van Todoist, dan is hij onzeker en wordt hij niet nog eens gemaakt.
 * EEN VRAAG (vak_vraag). De knoppen bij een terugvraag staan op de pod: de extensie stuurt alleen het nummer en welke knop. Eén keer te gebruiken, een uur geldig, alleen bij dezelfde mail of selectie.
 *
 * io = { nu, fout, db(), aan() → bool, naar(d), naarTerug(d), kop(pv, draad) → Promise<{ wie, onderwerp }>, link(pv, draad), todoist(body, sleutel) → Promise<{ status, j }>, todoistAf(id) → Promise<{ status }>,
 *   deed(pv, draad) → regels van deze mail (gmail-deed.js), terug(pv, draad, t) → { status, j } (de bestaande wegen), ronde(draad) → hoofd (gmail-ronde.js draadRegel) of null, rondeStuur(stukken, ext) → { status, j },
 *   afspraak: { kijk(d), zet(d) } (mailman.js afspraakKijk, afspraakZet), kopAdres(pv, gmail_id) → Promise<adres uit de kop>, telAfzender(pv, adres) → Promise<aantal mails in 30 dagen> }
 */
const crypto = require('crypto');
const VAK = require('./gmail-vak.js');
const VRAAG_MS = 3600000, BEZIG_MS = 60000, DAG = 86400000, TAAK_DAG_MAX = 60;
const kort = function (s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const groot = function (t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };

function maak(io) {
  const start = (io.nu || Date.now)(), nu = io.nu || Date.now, iso = function (ms) { return new Date(ms == null ? nu() : ms).toISOString(); };
  let klaar = false;
  function db() {
    const d = io.db();
    if (!klaar) {
      d.exec(`CREATE TABLE IF NOT EXISTS vak_daad (id INTEGER PRIMARY KEY, sleutel TEXT NOT NULL UNIQUE, postvak TEXT NOT NULL, thread_id TEXT NOT NULL, gmail_id TEXT, soort TEXT NOT NULL CHECK (soort IN ('taak','herinner')),
          titel TEXT NOT NULL, wanneer TEXT, status TEXT NOT NULL CHECK (status IN ('bezig','klaar','mislukt','onzeker','terug')), taak_id TEXT, tijd TEXT NOT NULL, klaar TEXT);
        CREATE INDEX IF NOT EXISTS vak_daad_draad ON vak_daad (postvak, thread_id);
        CREATE TABLE IF NOT EXISTS vak_vraag (nr INTEGER PRIMARY KEY, postvak TEXT NOT NULL, thread_id TEXT NOT NULL, zin TEXT, zeg TEXT NOT NULL, keuzes TEXT NOT NULL, stukken TEXT, tijd TEXT NOT NULL, gebruikt TEXT);`);
      klaar = true;
    }
    return d;
  }
  // ── taak en herinnering ──
  async function taak(pv, draad, ber, a, zin) {
    let kop = {}; try { kop = await io.kop(pv, draad) || {}; } catch (e) { io.fout('gmail-doe', e); }
    const wie = VAK.titelSchoon(kop.wie), over = VAK.titelSchoon(kop.onderwerp), her = a.k === 'herinner';
    const titel = kort(a.titel ? groot(a.titel) : her ? 'Nog kijken naar de mail' + (wie ? ' van ' + wie : '') + (over ? ': ' + over : '') : over ? (wie ? wie + ': ' : '') + over : 'Mail' + (wie ? ' van ' + wie : '') + ' afhandelen', 200);
    const w = a.wanneer || null, sleutel = crypto.createHash('sha256').update([pv, draad, a.k, a.titel || '', w ? w.dag + (w.tijd || '') : ''].join('\n')).digest('hex').slice(0, 32), d = db();   // alleen uit Davids eigen woorden, nooit uit de kop van de mail: die kan intussen anders zijn (Codex MOET)
    const naam = her ? 'De herinnering' : 'De taak', dag = w ? ' voor ' + VAK.datumZin(w) : '';
    const oud = d.prepare('SELECT * FROM vak_daad WHERE sleutel = ?').get(sleutel);
    if (oud && oud.status === 'bezig' && nu() - Date.parse(oud.tijd) < BEZIG_MS && Date.parse(oud.tijd) >= start) return { ok: true, al: true, zeg: naam + ' wordt net gemaakt' };
    if (oud && (oud.status === 'onzeker' || oud.status === 'bezig')) { d.prepare("UPDATE vak_daad SET status = 'onzeker' WHERE id = ?").run(oud.id); return { ok: false, zeg: 'Onzeker of ' + naam.toLowerCase() + ' al in Todoist staat; kijk daar even' }; }
    if (oud && oud.status === 'klaar') return { ok: true, al: true, zeg: naam + ' stond er al', nr: oud.id };
    if (Number(d.prepare("SELECT count(*) n FROM vak_daad WHERE tijd >= ? AND status <> 'mislukt'").get(iso(nu() - DAG)).n) >= TAAK_DAG_MAX) return { ok: false, zeg: 'Vandaag al ' + TAAK_DAG_MAX + ' taken uit Gmail; morgen weer' };
    const id = oud ? oud.id : Number(d.prepare("INSERT INTO vak_daad (sleutel, postvak, thread_id, gmail_id, soort, titel, wanneer, status, tijd) VALUES (?, ?, ?, ?, ?, ?, ?, 'bezig', ?)").run(sleutel, pv, draad, ber || null, a.k, titel, w ? JSON.stringify(w) : null, iso()).lastInsertRowid);
    if (oud) d.prepare("UPDATE vak_daad SET status = 'bezig', tijd = ?, klaar = NULL, taak_id = NULL WHERE id = ?").run(iso(), id);
    const body = { content: titel, description: (zin ? 'Je typte in Gmail: ' + kort(zin, 300) + '\n' : '') + (a.titel && (wie || over) ? 'Mail' + (wie ? ' van ' + wie : '') + (over ? ': ' + over : '') + '\n' : '') + io.link(pv, draad) };
    if (w) { if (w.tijd) body.due_datetime = w.dag + 'T' + w.tijd + ':00'; else body.due_date = w.dag; }
    let r = null; try { r = await io.todoist(body, sleutel + (oud ? '-' + nu() : '')); } catch (e) { io.fout('gmail-doe', e); }
    const goed = !!(r && r.status >= 200 && r.status < 300 && r.j && r.j.id), nee = !!(r && r.status >= 400 && r.status < 500);
    d.prepare('UPDATE vak_daad SET status = ?, taak_id = ?, klaar = ? WHERE id = ?').run(goed ? 'klaar' : nee ? 'mislukt' : 'onzeker', goed ? String(r.j.id).slice(0, 60) : null, iso(), id);
    if (goed) return { ok: true, zeg: her ? 'Je krijgt een herinnering op ' + VAK.datumZin(w) + ' (in Todoist)' : 'Taak gemaakt' + dag + ': ' + kort(titel, 60), nr: id };
    return { ok: false, zeg: nee ? 'Todoist nam ' + naam.toLowerCase() + ' niet aan; er is niets gemaakt' : 'Onzeker of ' + naam.toLowerCase() + ' in Todoist staat; kijk daar even' };
  }
  async function taakTerug(pv, draad, nr) {
    const d = db(), r = d.prepare('SELECT * FROM vak_daad WHERE id = ? AND postvak = ? AND thread_id = ?').get(Number(nr) || 0, pv, draad);
    if (!r) return { status: 404, j: { ok: false, fout: 'die taak hoort niet bij deze mail' } };
    if (r.status === 'terug') return { status: 200, j: { ok: true, al: true, terug: true } };
    if (r.status !== 'klaar' || !r.taak_id) return { status: 409, j: { ok: false, fout: 'die taak staat niet zeker in Todoist; kijk daar even' } };
    let u = null; try { u = await io.todoistAf(r.taak_id); } catch (e) { io.fout('gmail-doe', e); }
    if (!u || !((u.status >= 200 && u.status < 300) || u.status === 404)) return { status: 502, j: { ok: false, fout: 'Todoist antwoordde niet; de taak staat er nog' } };
    d.prepare("UPDATE vak_daad SET status = 'terug', klaar = ? WHERE id = ?").run(iso(), r.id);
    return { status: 200, j: { ok: true, terug: true } };
  }
  // ── de rest ──
  function naar(pv, draad, ber, k) {
    const n = k === 'brain' ? 'Brain' : 'Facturen'; let r;
    try { r = io.naar({ draad: draad, naar: k, postvak: pv, bericht: ber || null }); } catch (e) { io.fout('gmail-doe', e); return { ok: false, zeg: 'Naar ' + n + ' lukte niet; er is niets veranderd' }; }
    if (r.status >= 300 || !r.j || !r.j.ok) return { ok: false, zeg: groot(kort(r.j && r.j.fout || 'naar ' + n + ' lukte niet', 160)) };
    return { ok: true, al: !!r.j.al, zeg: r.j.al && !r.j.wacht ? 'Staat al in ' + n : r.j.al ? 'Gaat al naar ' + n : 'Gaat naar ' + n };
  }
  const TERUG = { naar: function (t) { return 'Naar ' + (t.naar === 'brain' ? 'Brain' : 'Facturen'); } };
  function kanTerug(pv, draad) { return (io.deed(pv, draad) || []).filter(function (x) { return x && x.terug && !x.weg; }); }
  async function terug(pv, draad, a) {
    const l = kanTerug(pv, draad);
    if (a.t) { const x = l.find(function (y) { return JSON.stringify(y.terug) === JSON.stringify(a.t); }); if (!x) return { ok: false, zeg: 'Dat kan niet meer terug; zie Socev deed', knop: 'deed' }; return draai(pv, draad, x); }
    if (!l.length) return { ok: false, zeg: 'Hier valt niets meer terug te draaien', knop: 'deed' };
    if (l.length === 1 && l[0].terug.soort !== 'concept') return draai(pv, draad, l[0]);
    return { vraag: { zeg: l.length === 1 ? 'Het concept weghalen?' : 'Wat zal ik terugdraaien?', keuzes: l.slice(0, 2).map(function (x) { return { tekst: l.length === 1 ? 'Ja, haal weg' : naamVan(x), acts: [{ k: 'terugdraaien', t: x.terug }] }; }).concat({ tekst: 'Niets', acts: [] }) } };
  }
  const naamVan = function (x) { return kort(TERUG[x.terug.soort] ? TERUG[x.terug.soort](x.terug) : x.wat, 34); };
  async function draai(pv, draad, x) {
    let r = null; try { r = x.terug.soort === 'taak' ? await taakTerug(pv, draad, x.terug.id) : await io.terug(pv, draad, x.terug); } catch (e) { io.fout('gmail-doe', e); }
    if (!r || r.status >= 300 || !r.j || !r.j.ok || (r.j.te_laat && !r.j.terug)) return { ok: false, zeg: groot(kort(r && r.j && r.j.fout || (r && r.j && r.j.te_laat ? 'te laat: hij is al weg' : 'terugdraaien lukte niet; zie Socev deed'), 160)), knop: 'deed' };
    return { ok: true, zeg: 'Teruggedraaid: ' + x.wat.charAt(0).toLowerCase() + x.wat.slice(1) };
  }
  // Naar Exact: nooit meteen. De vraag noemt stuk, bedrag en waarschuwingen; de keuze bewaart welke waarschuwingen David zag, en de ronde weigert als er een bij kwam.
  function ronde(pv, draad, a) {
    let h = null; try { h = pv === 'doktersmaten' ? io.ronde(draad) : null; } catch (e) { io.fout('gmail-doe', e); }
    if (!h || h.twijfel) return { ok: false, zeg: 'Socev ziet hier geen factuur voor Exact' };
    if (h.handwerk) return { ok: false, zeg: 'Deze nota moet je zelf openen en doorsturen' };
    if (!h.versturen || !h.versturen.aan) return { ok: false, zeg: 'Naar Exact staat nog uit' };
    if (['wacht', 'bezig', 'onzeker'].includes(h.stand)) return { ok: false, zeg: 'Deze gaat al naar Exact; zie de regel erboven' };
    const alleen = h.stand === 'weg', stuk = h.stukken.filter(function (s) { return s.kies; }), kan = h.stukken.filter(function (s) { return s.kan; }), kies = stuk.length ? stuk : kan.length === 1 ? kan : [];
    if (alleen && !(a.handeling && h.versturen.labels)) return { ok: false, zeg: 'Deze is al bij Exact' };
    if (!alleen && !h.gelezen) return { ok: false, zeg: 'Socev leest het stuk nog; probeer het zo weer' };
    if (!alleen && !kies.length) return { ok: false, zeg: 'Kies eerst welk stuk mee moet, bij de drie puntjes' };
    const doel = alleen ? h.doel : a.doel || h.doel, bedrag = (kies.find(function (s) { return s.bedrag; }) || {}).bedrag, lab = h.versturen.labels;
    const maakAct = function (dl) { const hd = lab ? a.handeling || (dl === 'verkoop' ? 'betaald' : (h.voorstel && h.voorstel.inkoop) || 'nog_betalen') : null; return { k: 'ronde_ja', id: h.id, doel: dl, handeling: hd, kies: kies.map(function (s) { return s.i; }), gezien: h.waar.map(function (w) { return w.code; }), alleen: alleen }; };
    const zo = function (x) { return groot(x.doel || 'factuur') + (x.handeling ? ', ' + (x.handeling === 'betaald' ? (x.doel === 'verkoop' ? 'verwerkt' : 'betaald') : 'nog betalen') : ''); };
    const let_ = h.waar.length ? ' Let op: ' + kort(h.waar.map(function (w) { return w.tekst; }).join(' '), 220) : '';
    if (alleen) { const x = maakAct(doel); return { vraag: { zeg: 'Al bij Exact. Labels op ' + (x.handeling === 'betaald' ? 'betaald (gaat uit de inbox)' : 'nog betalen') + '?', keuzes: [{ tekst: 'Ja', acts: [x] }, { tekst: 'Nee', acts: [] }] } }; }
    const zeg = 'Naar Exact' + (bedrag ? ', ' + bedrag : '') + (kies.length > 1 ? ', ' + kies.length + ' stukken' : '') + '?' + let_;
    return { vraag: doel ? { zeg: zeg, keuzes: [{ tekst: zo(maakAct(doel)), acts: [maakAct(doel)] }, { tekst: 'Nee', acts: [] }] } : { zeg: zeg, keuzes: ['inkoop', 'verkoop'].map(function (dl) { return { tekst: zo(maakAct(dl)), acts: [maakAct(dl)] }; }).concat({ tekst: 'Nee', acts: [] }) } };
  }
  function rondeJa(a, ext) {
    const r = io.rondeStuur([a.alleen ? { id: a.id, alleen_label: true, handeling: a.handeling } : { id: a.id, doel: a.doel, kies: a.kies, gezien: a.gezien, handeling: a.handeling }], ext);
    if (r.status >= 300 || !r.j.ok) return { ok: false, zeg: groot(kort(r.j.fout || 'dat lukte niet; er is niets verstuurd', 200)) };
    return { ok: true, zeg: a.alleen ? 'Labels worden gezet' : 'Gaat over tien minuten naar Exact; terugdraaien kan tot dan' };
  }
  // ── voortaan (wv5190) ──
  const VOORTAAN = { brain: ['gaat', 'naar Brain'], facturen: ['gaat', 'naar Facturen'], nieuwsbrief: ['krijgt', 'het label Nieuwsbrief'], overig: ['krijgt', 'het label Overig'] };
  const binnen = function (p, ms) { let t; return Promise.race([p, new Promise(function (_, nee) { t = setTimeout(function () { nee(new Error('duurde te lang')); }, ms); })]).finally(function () { clearTimeout(t); }); };
  async function voortaan(pv, draad, ber, a) {
    const v = Object.prototype.hasOwnProperty.call(VOORTAAN, a.naar) ? VOORTAAN[a.naar] : null; if (!v || !io.afspraak) return { ok: false, zeg: 'Dat kan geen vaste afspraak worden' };
    const basis = { postvak: pv, draad: draad, bericht: ber || null, naar: a.naar }, mis = function (r) { return { ok: false, zeg: groot(kort(r.j && r.j.fout || 'dat lukte niet; er is niets veranderd', 200)) }; };
    let r = io.afspraak.kijk(basis);
    if (r.status === 200 && r.j.ok && r.j.kop_nodig) { let k = null; try { k = await binnen(io.kopAdres(pv, r.j.kop_nodig), 15000); } catch (e) { io.fout('gmail-doe', e); } if (!k) return { ok: false, zeg: 'Socev kon de afzender niet lezen; probeer het zo nog eens' }; r = io.afspraak.kijk(Object.assign(basis, { adres: String(k) })); }
    if (r.status !== 200 || !r.j.ok) return mis(r);
    const j = r.j; if (j.al) return { ok: true, al: true, zeg: 'Die loopt al: elke mail van ' + j.adres + ' ' + v[0] + ' ' + v[1] + (j.regel ? ' (een regel in MailMan)' : ''), knop: j.regel ? null : 'deed' };
    let n = null; try { n = await binnen(io.telAfzender(pv, j.adres), 9000); } catch (e) { io.fout('gmail-doe', e); }
    const dertig = Number.isInteger(n), tal = dertig ? n : j.n14, uit = ['De laatste ' + (dertig ? 30 : 14) + ' dagen ' + (tal === 0 ? 'kwam er geen.' : tal === 1 ? 'was dat er 1.' : 'waren dat er ' + tal + '.')];
    if (j.vervangt) uit.push('Dit komt in plaats van ' + VOORTAAN[j.vervangt][1] + '.');
    if (pv === 'prive' && a.naar !== 'facturen' && j.facturen14) uit.push('Let op: ' + j.facturen14 + ' daarvan ' + (j.facturen14 === 1 ? 'ging' : 'gingen') + ' naar Facturen; dat stopt dan.');
    if (pv === 'doktersmaten') uit.push('Een factuur blijft hier voor Exact.');
    if (a.naar === 'facturen') uit.push('Zoals nu gaat de mail uit je inbox zodra Facturen de factuur heeft.'); else uit.push('De mail blijft in je inbox.');
    uit.push('Het geldt vanaf de volgende mail; stoppen kan bij Socev deed.');
    if (a.deel) uit.push('Een voorwaarde erbij kan niet; het geldt voor elke mail.');
    const zin = 'Voortaan ' + v[0] + ' elke mail van ' + j.adres + ' ' + v[1] + '.';
    return { vraag: { zeg: zin + ' ' + uit.join(' '), afspraak: { naar: a.naar, zin: zin, uitleg: uit }, keuzes: [{ tekst: 'Zet aan', acts: [{ k: 'voortaan_ja', naar: a.naar, adres: j.adres }] }, { tekst: 'Nee', acts: [] }] } };
  }
  function voortaanJa(pv, a, ext) {   // de toets zelf (adres, postvak, gevolg) staat in mailman.js en geldt hier nog eens
    const r = io.afspraak.zet({ postvak: pv, adres: a.adres, naar: a.naar }, ext ? 'gmail ' + ext : 'gmail');
    if (r.status !== 200 || !r.j.ok) return { ok: false, zeg: groot(kort(r.j && r.j.fout || 'dat lukte niet; er is niets veranderd', 200)) };
    return { ok: true, al: !!r.j.al, zeg: r.j.al ? 'Die afspraak liep al' : 'De afspraak staat aan', knop: 'deed' };
  }
  /*
   * Eén handeling bij één mail. → { ok, zeg, al, knop } of { vraag } (dan is er nog niets gebeurd). Een onbekende handeling doet niets.
   */
  async function voer(pv, draad, ber, a, x) {
    x = x || {};
    if (!io.aan()) return { ok: false, zeg: 'Het vak kan nu niets veranderen' };
    if (a.k === 'brain' || a.k === 'facturen') return a.k === 'facturen' && pv !== 'prive' ? { ok: false, zeg: 'Vanuit dit postvak gaat er niets naar Facturen' } : naar(pv, draad, ber, a.k);
    if (a.k === 'taak' || a.k === 'herinner') return taak(pv, draad, ber, a.k === 'herinner' && !a.wanneer ? Object.assign({}, a, { wanneer: { dag: iso(nu() + 7 * DAG).slice(0, 10), tijd: null } }) : a, x.zin);
    if (a.k === 'terugdraaien') return terug(pv, draad, a);
    if (a.k === 'ronde') return ronde(pv, draad, a);
    if (a.k === 'ronde_ja' && x.keuze === true) return rondeJa(a, x.ext);   // alleen van een bewaarde vraag waar David op drukte
    if (a.k === 'voortaan') return voortaan(pv, draad, ber, a);
    if (a.k === 'voortaan_ja' && x.keuze === true && io.afspraak) return voortaanJa(pv, a, x.ext);   // alleen van een bewaarde vraag: zijn druk op Zet aan
    return { ok: false, zeg: 'Dat kan Socev hier niet' };
  }
  // Meer handelingen bij één mail, op volgorde; hooguit één vraag → { zeg, knop, vraag, goed }
  async function alles(pv, draad, ber, acts, x) {
    const uit = []; let vraag = null;
    for (const a of acts) { const r = await voer(pv, draad, ber, a, x); if (r.vraag) { if (!vraag) vraag = r.vraag; else uit.push({ ok: false, zeg: 'Eén vraag tegelijk: vraag de rest zo nog eens' }); } else uit.push(r); }
    return { zeg: uit.map(function (r) { return r.zeg; }).join('. '), knop: (uit.find(function (r) { return r.knop; }) || {}).knop || (uit.some(function (r) { return r.ok && !r.al; }) ? 'deed' : null), goed: uit.length > 0 && uit.every(function (r) { return r.ok; }), vraag: vraag };
  }
  // ── de ene vraag ──
  function vraagZet(pv, waar, v, zin, stukken) {
    db().prepare("UPDATE vak_vraag SET gebruikt = 'vervangen' WHERE postvak = ? AND thread_id = ? AND gebruikt IS NULL").run(pv, waar);
    const nr = Number(db().prepare('INSERT INTO vak_vraag (postvak, thread_id, zin, zeg, keuzes, stukken, tijd) VALUES (?, ?, ?, ?, ?, ?, ?)').run(pv, waar, zin || null, v.zeg, JSON.stringify(v.keuzes.slice(0, 3)), stukken ? JSON.stringify(stukken) : null, iso()).lastInsertRowid);
    return { nr: nr, zeg: v.zeg, afspraak: v.afspraak || null, keuzes: v.keuzes.slice(0, 3).map(function (k) { return { tekst: k.tekst, nee: !k.acts.length }; }) };
  }
  function vraagStukken(pv, waar, nr) { const r = db().prepare('SELECT stukken FROM vak_vraag WHERE nr = ? AND postvak = ? AND thread_id = ?').get(Number(nr) || 0, pv, waar); return r ? JSON.parse(r.stukken || '[]') : null; }   // bij welke mails hoort deze vraag
  // Zijn druk op een van de knoppen → { keuze: { tekst, acts, deel }, zin, stukken } of { fout }
  function vraagKies(pv, waar, nr, i) {
    const d = db(), r = d.prepare('SELECT * FROM vak_vraag WHERE nr = ? AND postvak = ? AND thread_id = ?').get(Number(nr) || 0, pv, waar);
    if (!r || r.gebruikt === 'vervangen' || nu() - Date.parse(r.tijd) > VRAAG_MS) return { fout: 'die vraag geldt niet meer; typ het nog eens' };
    const l = JSON.parse(r.keuzes), k = Number.isInteger(i) ? l[i] : null; if (!k) return { fout: 'onbekende keuze' };
    if (Number(d.prepare('UPDATE vak_vraag SET gebruikt = ? WHERE nr = ? AND gebruikt IS NULL').run(String(i), r.nr).changes) !== 1) return { fout: 'daar drukte je al op', al: true };
    return { keuze: k, zin: r.zin, stukken: JSON.parse(r.stukken || 'null') };
  }
  function opruim() { const t = iso(nu() - 60 * DAG); db().prepare('DELETE FROM vak_vraag WHERE tijd < ?').run(t); db().prepare('DELETE FROM vak_daad WHERE tijd < ?').run(t); }
  return { voer, alles, naar, taakTerug, vraagZet, vraagStukken, vraagKies, opruim, aan: function () { return io.aan() === true; }, _db: db };
}
module.exports = { maak, VRAAG_MS };
