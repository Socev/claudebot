'use strict';
/*
 * gmail-concept-luik.js — het leesgereedschap van Zoek en maak concept in Gmail (wv5083, het Socev-lint stap 5; plan vault "01_Ontwikkeling/Socev in Gmail - het lint (plan 24-12-2026).md" § 3 en § 5).
 *
 * WAAROM. De schrijver van een concept leest mail van anderen. Hij krijgt daarom alleen leesgereedschap: geen schrijfrecht op Gmail, geen bestanden, geen web. Wat hij opleverde zet code klaar
 * (gmail-concept.js). Alles wat hij las staat hier als stuk met een nummer: daaruit komen de Bronnen bij de mail (nooit uit zijn eigen verhaal) en de controle of een besluit echt van David is.
 * Zelfde opzet als voorwerk-lees.js (de runner is dezelfde: voorwerkOnderzoek), maar zonder diens patiëntpoort en verboden mappen: David besloot 21-11-2026 dat er geen filter staat tussen hem,
 * zijn eigen gegevens en het taalmodel. Er gaat hier niets naar buiten; het concept leest hij zelf voor hij verstuurt.
 * SLOT (alleen voor de meting op beantwoorde mail): o.slot = { tot: ISO, draad } verbergt alles van op of na dat moment: mail, vaultbestanden en agenda-afspraken die daarna wijzigden, en het
 * gesprek zelf. Facturen en Nmbrs kennen geen stand van toen en zijn dan dicht.
 * eigen = van David zelf (zijn verzonden mail, zijn Brain, zijn agenda, zijn aanvulling): alleen zo'n stuk kan een besluit van hem dragen (gmail-concept.js bewijs()).
 * Als hoofdprogramma: de stdio-MCP-server die claude -p start; hij kent alleen de namen hieronder en geeft elke aanroep door aan de pod (voorwerk-lees.js relay).
 *
 * io = { vaultZoek(woorden[]) → [{ pad, mtime }], vaultLees(pad) → tekst, vaultTijd(pad) → ms, mailZoek(pv, query, max) → [{ id, thread_id, van, aan, onderwerp, datum, labels }],
 *   mailLees(pv, id) → { van, aan, onderwerp, datum, tekst, labels? }, bijlagen(pv, id) → [naam], bijlageTekst(pv, id, naam) → tekst, agenda(van, tot) → [{ titel, start, einde, agenda, plek, updated }],
 *   contact(naam) → [..], facturen(tegenpartij) → obj, nmbrs(naam) → obj, eigenAdres(adres) → bool, nu() }
 */
const { relay } = require('./voorwerk-lees.js');
const STUK_MAX = 40000, STUKKEN_MAX = 40, LIJSTEN_MAX = 25, AANROEPEN_MAX = 50, ZOEK_MAX = 20, MAIL_MAX = 12, DAG = 86400000;
const EXT = /\.(md|txt|docx|pdf)$/i, ID = /^[0-9a-f]{12,24}$/;
const POSTVAK = { type: 'string', enum: ['prive', 'doktersmaten'], description: 'weglaten = allebei' };
const T = function (naam, uitleg, props, verplicht) { return { name: naam, description: uitleg, inputSchema: { type: 'object', properties: props, required: verplicht, additionalProperties: false } }; };
const TOOLS = [
  T('vault_zoek', 'Zoek in Davids Second Brain (notities, dossiers, contracten, WhatsApp, notulen) op één tot vier woorden. Geeft paden met de datum van de laatste wijziging, nieuwste eerst; lees een stuk met vault_lees.', { woorden: { type: 'string' } }, ['woorden']),
  T('vault_lees', 'Lees één stuk uit de vault (md, txt, docx of pdf als tekst) op het pad uit vault_zoek.', { pad: { type: 'string' } }, ['pad']),
  T('mail_zoek', 'Zoek in Davids mail, ook wat hij zelf verstuurde, nieuwste eerst. Gewone woorden, of een Gmail-zoekvraag (from:, to:, subject:, in:sent). Lees er één met mail_lees.', { zoek: { type: 'string' }, postvak: POSTVAK }, ['zoek']),
  T('mail_lees', 'Lees één mail uit een lijst (id uit die lijst).', { id: { type: 'string' } }, ['id']),
  T('bijlage_lees', 'Lees een bijlage van een mail als tekst (id van de mail, naam van de bijlage).', { id: { type: 'string' }, naam: { type: 'string' } }, ['id', 'naam']),
  T('agenda', 'Afspraken in Davids agenda\'s tussen twee datums (JJJJ-MM-DD, hooguit 31 dagen).', { van: { type: 'string' }, tot: { type: 'string' } }, ['van', 'tot']),
  T('contact', 'Zoek een persoon of organisatie in Davids contacten.', { naam: { type: 'string' } }, ['naam']),
  T('facturen', 'Zakelijke betaalhistorie met een tegenpartij: wat is er betaald en wanneer.', { tegenpartij: { type: 'string' } }, ['tegenpartij']),
  T('nmbrs', 'Medewerker in de salarisadministratie: functie, uren, schaal en trede, contract- en ingangsdata.', { naam: { type: 'string' } }, ['naam'])
];
const s = function (x) { return typeof x === 'string' ? x : x == null ? '' : String(x); };
const schoon = function (x, n) { return s(x).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, n); };
const ymd = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(s(x)) && Number.isFinite(Date.parse(x + 'T00:00:00Z')) ? s(x) : null; };
const adres = function (v) { const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s(v)) || /([^\s<>",;]+@[^\s<>",;]+)/.exec(s(v)); return m ? m[1].toLowerCase() : ''; };

// Alleen wat David zelf schreef: zonder de kop van het stuk en zonder het citaat van de ander eronder (liever te veel weg dan te weinig)
function eigenDeel(t) {
  t = String(t || ''); const i = t.indexOf('\n\n'), b = i < 0 ? t : t.slice(i + 2);
  const m = /^(?:(?:On|Op) [\s\S]{5,200}?(?:wrote|schreef)[\s\S]{0,200}?:[ \t]*$|-{3,} ?(?:Oorspronkelijk|Original|Forwarded|Doorgestuurd)|_{10,}|(?:Van|From): )/m.exec(b);
  return (m ? b.slice(0, m.index) : b).split('\n').filter(function (r) { return !/^\s*>/.test(r); }).join('\n');
}
// Een pad binnen de vault: relatief, geen .., geen verborgen map (daar staan skills en sleutels van de pod, geen kennis van David)
function padOk(p) {
  const r = s(p).trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!r || r.length > 400 || r[0] === '/' || /\u0000/.test(r) || r.split('/').some(function (d) { return d === '' || d[0] === '.'; })) return null;
  return EXT.test(r) ? r : null;
}
// Dit schreven anderen (of een machine voor hen): een WhatsApp-gesprek of notulen in de Brain is een vindplaats, maar daarin spreekt niet alleen David
const VAN_ANDEREN = /^(?:30_Conversaties|raw_input)(?:\/|$)/;

function maakLuik(io, o) {
  o = o || {};
  const nu = typeof io.nu === 'function' ? io.nu : Date.now, slot = o.slot && Number.isFinite(Date.parse(o.slot.tot)) ? { t: Date.parse(o.slot.tot), draad: s(o.slot.draad) } : null;
  const stukken = new Map(), lijsten = [], log = [], mails = new Map(), tel = { aanroepen: 0, stukken: 0, lijsten: 0, tegengehouden: 0, geweigerd: 0 };
  const magMail = function (m) { return !slot || ((Date.parse(m.datum) || Infinity) < slot.t && s(m.thread_id) !== slot.draad); };
  // Eén stuk vastleggen. x = { soort, naam, datum?, eigen?, id? (gmail), postvak?, draad?, pad?, bijlage? } → { id, tekst voor het model }
  function leg(x, tekst) {
    let t = schoon(tekst, STUK_MAX + 1); const af = t.length > STUK_MAX; if (af) t = t.slice(0, STUK_MAX);
    if (!t.trim()) return null;
    const id = 'S' + (stukken.size + 1); stukken.set(id, Object.assign({ eigen: false }, x, { id: id, tekst: t })); tel.stukken++;
    log.push({ id: id, soort: x.soort });
    return { id: id, tekst: '[STUK ' + id + ' | ' + x.naam + (x.datum ? ' | ' + x.datum : '') + (x.eigen ? ' | van David zelf' : '') + (af ? ' | afgekapt' : '') + ']\n[BRONTEKST]\n' + t + '\n[EINDE BRONTEKST]' };
  }
  const uit = function (x, tekst) { if (tel.stukken >= STUKKEN_MAX) return 'grens: genoeg gelezen; schrijf het concept met wat je hebt.'; const r = leg(x, tekst); return r ? r.tekst : 'leeg: ' + x.naam; };
  // Uit Doktersmaten schrijven ook collega's: daar is een verzonden mail alleen van David als zijn naam eronder staat
  function mailStuk(m, pv) { const ons = (m.labels || []).includes('SENT') || io.eigenAdres(adres(m.van)), eigen = ons && ((pv !== 'doktersmaten' && !/^doktersmaten@/.test(adres(m.van))) || /\b(?:David|Schaap)\b/i.test(eigenDeel('\n\n' + s(m.tekst)).slice(-400))); return { soort: 'mail', naam: (ons ? (eigen ? 'Mail van David aan ' : 'Mail van de praktijk aan ') + schoon(m.aan, 80) : 'Mail van ' + schoon(m.van, 80)) + ' · ' + schoon(m.onderwerp, 100), datum: schoon(m.datum, 30), eigen: eigen, id_mail: s(m.id), postvak: pv, draad: s(m.thread_id) }; }
  const mailTekst = function (m) { return 'Van: ' + schoon(m.van, 200) + '\nAan: ' + schoon(m.aan, 300) + '\nOnderwerp: ' + schoon(m.onderwerp, 300) + '\nDatum: ' + schoon(m.datum, 40) + '\n\n' + s(m.tekst); };
  const regel = function (m, pv) { mails.set(s(m.id), Object.assign({}, m, { postvak: pv })); return '- id ' + m.id + ' · ' + schoon(m.datum, 25) + ' · van ' + schoon(m.van, 80) + ' · aan ' + schoon(m.aan, 80) + ' · ' + schoon(m.onderwerp, 140); };
  async function zoekMail(q, pv) {
    const voor = slot ? ' before:' + new Date(slot.t + DAG).toISOString().slice(0, 10).replace(/-/g, '/') : '', l = [];
    await Promise.all((pv ? [pv] : ['prive', 'doktersmaten']).map(async function (p) { try { for (const m of await io.mailZoek(p, q + ' -in:drafts' + voor, MAIL_MAX) || []) if (m && ID.test(s(m.id)) && magMail(m)) l.push({ m: m, pv: p }); } catch (e) { l.fout = true; } }));
    const uitL = l.sort(function (a, b) { return (Date.parse(b.m.datum) || 0) - (Date.parse(a.m.datum) || 0); }).slice(0, MAIL_MAX + 4); uitL.fout = l.fout; return uitL;
  }
  const lijst = function (naam, l) { if (tel.lijsten >= LIJSTEN_MAX) return 'grens: genoeg gezocht; schrijf het concept met wat je hebt.'; tel.lijsten++; if (l.length) lijsten.push(l.join('\n')); return l.length ? naam + '\n' + l.join('\n') : null; };
  const DICHT = 'niet beschikbaar: hiervan is de stand van toen niet bekend';
  const ACTIES = {
    vault_zoek: async function (a) {
      const w = s(a.woorden).replace(/["'()*?\[\]\\]/g, ' ').trim().split(/\s+/).filter(function (x) { return x.length > 1; }).slice(0, 4);
      if (!w.length || w.join('').length < 3) return 'één tot vier woorden, samen minstens drie letters';
      const l = (await io.vaultZoek(w) || []).filter(function (x) { return padOk(x.pad) && (!slot || x.mtime < slot.t); }).sort(function (x, y) { return y.mtime - x.mtime; }).slice(0, ZOEK_MAX);
      return lijst('Gevonden in de vault voor "' + w.join(' ') + '" (nieuwste eerst):', l.map(function (x) { return '- ' + x.pad + ' · gewijzigd ' + new Date(x.mtime).toISOString().slice(0, 10); })) || 'niets gevonden voor "' + w.join(' ') + '" (dat zegt niet dat het er niet is)';
    },
    vault_lees: async function (a) {
      const p = padOk(a.pad); if (!p) { tel.geweigerd++; return 'geweigerd: geen pad uit vault_zoek'; }
      let t = 0; try { t = await io.vaultTijd(p); } catch (e) { return 'niet te lezen: ' + p; }
      if (slot && !(t < slot.t)) return 'niet te lezen: ' + p;
      let x; try { x = await io.vaultLees(p); } catch (e) { return 'niet te lezen: ' + p; }
      return uit({ soort: 'brain', naam: p.split('/').pop().replace(EXT, ''), pad: p, datum: new Date(t).toISOString().slice(0, 10), eigen: !VAN_ANDEREN.test(p) }, x);
    },
    mail_zoek: async function (a) {
      const q = s(a.zoek).replace(/\b(?:before|after|older|newer|older_than|newer_than|in:draft\w*)[:\s]?\S*/gi, ' ').replace(/[{}]/g, ' ').replace(/\s+/g, ' ').trim();
      if (q.length < 3 || q.length > 200) return 'een zoekvraag van 3 tot 200 tekens, zonder datumfilter';
      const l = await zoekMail(q, a.postvak === 'prive' || a.postvak === 'doktersmaten' ? a.postvak : null);
      return lijst('Mail voor "' + q + '" (nieuwste eerst):', l.map(function (x) { return regel(x.m, x.pv); })) || (l.fout ? 'zoeken lukte nu niet' : 'geen mail voor "' + q + '" (dat zegt niet dat het er niet is)');
    },
    mail_lees: async function (a) {
      const id = s(a.id).trim(), b = mails.get(id); if (!b) { tel.geweigerd++; return 'geweigerd: alleen een id uit een lijst van deze klus'; }
      const m = await io.mailLees(b.postvak, id); if (!m) return 'niet te lezen';
      const heel = Object.assign({}, b, { van: m.van || b.van, aan: m.aan || b.aan, onderwerp: m.onderwerp || b.onderwerp, tekst: m.tekst });
      return uit(mailStuk(heel, b.postvak), mailTekst(heel));
    },
    bijlage_lees: async function (a) {
      const id = s(a.id).trim(), b = mails.get(id), naam = s(a.naam); if (!b || !naam) { tel.geweigerd++; return 'geweigerd: alleen een mail uit deze klus'; }
      const l = await io.bijlagen(b.postvak, id); if (!(l || []).includes(naam)) return 'die bijlage is er niet; wel: ' + ((l || []).join(' · ') || 'geen bijlagen');
      const t = await io.bijlageTekst(b.postvak, id, naam);
      return s(t).trim() ? uit({ soort: 'bijlage', naam: naam, datum: schoon(b.datum, 30), id_mail: id, postvak: b.postvak, draad: s(b.thread_id), bijlage: naam }, t) : 'deze bijlage is niet als tekst te lezen';
    },
    agenda: async function (a) {
      const van = ymd(a.van), tot = ymd(a.tot); if (!van || !tot) return 'van en tot als JJJJ-MM-DD';
      const dv = Date.parse(van), dt = Date.parse(tot); if (dt < dv || dt - dv > 31 * DAG || Math.abs(dv - nu()) > 400 * DAG) return 'hooguit 31 dagen, binnen ruim een jaar van vandaag';
      const l = (await io.agenda(van, tot) || []).filter(function (e) { return !slot || (Date.parse(e.updated) || Infinity) < slot.t; }).slice(0, 80);
      return l.length ? uit({ soort: 'agenda', naam: 'Agenda ' + van + (tot === van ? '' : ' t/m ' + tot), eigen: true }, l.map(function (e) { return '- ' + schoon(e.start, 30) + ' – ' + schoon(e.einde, 30) + ' · ' + schoon(e.titel, 160) + (e.plek ? ' · ' + schoon(e.plek, 100) : '') + (e.agenda ? ' (' + schoon(e.agenda, 40) + ')' : ''); }).join('\n')) : 'geen afspraken gevonden; dat is geen toezegging dat David kan';
    },
    contact: async function (a) {
      const t = s(a.naam).trim(); if (t.length < 3 || t.length > 80) return 'naam: 3 tot 80 tekens';
      const l = await io.contact(t) || []; return l.length ? uit({ soort: 'contact', naam: 'Contacten: ' + t }, l.slice(0, 10).map(function (c) { return '- ' + schoon(JSON.stringify(c), 600); }).join('\n')) : 'niet in de contacten';
    },
    facturen: async function (a) {
      if (slot) return DICHT; const t = s(a.tegenpartij).trim(); if (t.length < 3 || t.length > 80) return 'tegenpartij: 3 tot 80 tekens';
      const j = await io.facturen(t); return j ? uit({ soort: 'facturen', naam: 'Betalingen: ' + t }, JSON.stringify(j, null, 1)) : 'niets gevonden in Facturen (dat zegt niet dat er niet betaald is)';
    },
    nmbrs: async function (a) {
      if (slot) return DICHT; const t = s(a.naam).trim(); if (t.length < 3 || t.length > 80) return 'naam: 3 tot 80 tekens';
      const j = await io.nmbrs(t); return j && j.ok !== false ? uit({ soort: 'nmbrs', naam: 'Nmbrs: ' + t }, JSON.stringify(j, null, 1)) : 'Nmbrs gaf geen antwoord';
    }
  };
  async function roep(naam, args) {
    if (!Object.prototype.hasOwnProperty.call(ACTIES, naam)) return { fout: true, tekst: 'onbekend gereedschap' };
    if (tel.aanroepen >= AANROEPEN_MAX) return { fout: true, tekst: 'grens bereikt; schrijf het concept met wat je hebt.' };
    tel.aanroepen++;
    try { return { tekst: await ACTIES[naam](args && typeof args === 'object' ? args : {}) }; } catch (e) { return { fout: true, tekst: 'niet gelukt (' + naam + '); dat zegt niets over het antwoord' }; }
  }
  // Voor de start: het gesprek zelf en de nieuwste mails eromheen zijn ook stukken, met dezelfde nummering
  function vooraf(m, pv, kort) { mails.set(s(m.id), Object.assign({}, m, { postvak: pv })); const t = s(m.tekst); const r = leg(mailStuk(m, pv), mailTekst(Object.assign({}, m, { tekst: kort && t.length > kort ? t.slice(0, kort) + '\n[…]' : t }))); return r ? r.tekst + ((m.bijlagen || []).length ? '\nBijlagen bij deze mail (id ' + m.id + '): ' + m.bijlagen.join(' · ') : '') : ''; }
  function eigenWoorden(naam, tekst) { const r = leg({ soort: 'david', naam: naam, eigen: true }, tekst); return r ? r.tekst : ''; }
  function voorafStuk(x, tekst) { const r = leg(x, tekst); return r ? r.tekst : ''; }   // wv5107: het begin van een bijlage dat de pod al las (gmail-snel.js)
  return { roep, stukken, lijsten, log, tel, vooraf, voorafStuk, eigenWoorden, zoekMail, regel };
}
if (require.main === module) relay(TOOLS, 'gmail-concept');
module.exports = { maakLuik, padOk, adres, eigenDeel, TOOLS, _grenzen: { STUK_MAX, STUKKEN_MAX, AANROEPEN_MAX } };
