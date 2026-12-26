'use strict';
/*
 * snel-bronnen.js — de lezers achter het snelle antwoord die niet al in de pod bestonden (wv5214, 26-12-2026). Alleen lezen, geen netwerk.
 *   facturen(w, o)   stand van een factuur per leverancier of nummer: Facturen-app + de betaalcontrole die er al is (o.lees = facturenRoutes.lees)
 *   saldi(o)         laatste bekende saldo per eigen rekening uit de bankluis op de pod (vier keer per dag ververst); nooit een bankopvraag
 *   adresTegen(p, o) noemt de Brain voor deze persoon een andere postcode dan Contacten? Dan is het adres niet zeker (Contacten kent geen datum)
 */
const { spawn } = require('child_process');
const M = require('./snel-mensen.js');

const LEV = (s) => M.norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const HOE = { overboeking: 'overboeking', incasso: 'automatische incasso' };
function facturen(w, o) {
  const db = o.db, vandaag = o.vandaag, nr = w.filter((x) => /\d{3,}/.test(x)), naam = w.filter((x) => !/\d{3,}/.test(x));
  const basis = "SELECT f.id, f.nummer, f.factuurdatum, f.incl_eur, f.status, f.entiteit, coalesce(l.naam, f.leverancier_naam) AS naam, f.leverancier_naam AS naam2 FROM factuur f LEFT JOIN leverancier l ON l.id = f.leverancier ";
  let r = nr.length ? db.prepare(basis + 'WHERE lower(f.nummer) = ? ORDER BY f.factuurdatum DESC LIMIT 10').all(nr[0].toLowerCase()) : db.prepare(basis + 'ORDER BY f.factuurdatum DESC LIMIT 1500').all();
  if (nr.length > 1) return null;
  if (naam.length) r = r.filter((x) => { const h = (LEV(x.naam) + ' ' + LEV(x.naam2)).split(' '); return naam.every((q) => h.some((y) => y.indexOf(M.norm(q)) === 0)); });
  r = r.filter((x) => x.status !== 'geen_factuur');
  if (!r.length) return null;
  // hetzelfde stuk = zelfde nummer, bedrag, leverancier en entiteit (een factuur komt soms twee keer binnen); anders zijn het twee facturen
  const sl = (x) => [LEV(x.nummer || x.id), x.incl_eur, LEV(x.naam), x.entiteit].join('|'), uniek = new Map(); r.forEach((x) => { if (!uniek.has(sl(x))) uniek.set(sl(x), []); uniek.get(sl(x)).push(x); });
  let groepen = Array.from(uniek.values());
  if (!nr.length) { const grens = new Date(Date.parse(vandaag) - 45 * 86400000).toISOString().slice(0, 10), vers = groepen.filter((g) => (g[0].factuurdatum || '') >= grens); groepen = vers.length ? vers : groepen.slice(0, 1); }
  return groepen.slice(0, 5).map((g) => {
    const f = g.find((x) => x.status !== 'dubbel') || g[0]; if (f.entiteit === 'prive') return { nummer: f.nummer, naam: f.naam, bedrag: f.incl_eur == null ? null : f.incl_eur / 100, datum: f.factuurdatum, stand: 'staat bij Privé in Facturen; of hij betaald is controleert Facturen daar niet' };
    const trans = new Map(); let b = null, middel = false;
    g.forEach((x) => { let u = null; try { u = o.lees(db, { opdracht: 'factuur', id: x.id }); } catch (e) { u = null; } const y = u && u.status === 200 && u.j && u.j.betaling; if (!y) return; if (!b || (y.betaald && !b.betaald)) b = y; if (y.betaald && ['vast', 'hoog'].indexOf(y.zekerheid) < 0) middel = true; (y.betaald ? y.regels || [] : []).forEach((t) => trans.set(t.id, t)); });
    if (!b || middel) return { onzeker: true };
    const l = Array.from(trans.values()).filter((t) => t.bedrag_centen < 0), dag = (d) => String(d).split('-').reverse().map(Number).join('-');
    const twee = l.length > 1 && l.every((t) => t.bedrag_centen === -f.incl_eur);
    const stand = b.betaald ? (twee ? 'LET OP, ' + l.length + ' keer betaald: ' + l.map((t) => dag(t.datum)).join(' en ') : 'betaald op ' + dag(b.wanneer)) + (HOE[b.hoe] ? ' (' + HOE[b.hoe] + ')' : '')
      : (f.status === 'te_beoordelen' ? 'staat nog bij Beoordelen in Facturen, en ik zie geen betaling' : 'verwerkt in Facturen, maar ik zie nog geen betaling');
    return { nummer: f.nummer, naam: f.naam, bedrag: f.incl_eur == null ? null : f.incl_eur / 100, datum: f.factuurdatum, stand: stand, bank_tot: b.betaald ? null : o.bankTot(f.entiteit) };
  });
}
function facturenZeker(w, o) { const l = facturen(w, o); return l && l.some((x) => x.onzeker) ? null : l; }
function bankTot(db, entiteit) { try { const r = db.prepare('SELECT max(boekdatum) AS d FROM bank_transactie WHERE entiteit = ?').get(entiteit); return r && r.d || null; } catch (e) { return null; } }

function saldi(o) {
  const open = (p) => new (require('node:sqlite').DatabaseSync)(p, { readOnly: true });
  const c = open(o.cache), t = open(o.archief);
  try {
    const s = new Map(c.prepare('SELECT rek, json, opgehaald FROM saldo').all().map((r) => [r.rek, r]));
    return t.prepare("SELECT rek, iban_eind, naam, label, weergavenaam, eigenaar, status FROM rekeningen WHERE status = 'ACTIVE'").all().map((r) => {
      const x = s.get(r.rek); let j = null; try { j = x ? JSON.parse(x.json) : null; } catch (e) { j = null; }
      return { naam: r.weergavenaam || r.label || r.naam, eind: r.iban_eind, extern: r.eigenaar === 'extern', saldo: j && typeof j.geboekt === 'number' ? j.geboekt : null, op: x ? x.opgehaald : null };
    });
  } finally { c.close(); t.close(); }
}

/* Regels in de Brain met voor- en achternaam (of op de eigen pagina van die persoon) en een postcode. Eén andere postcode = tegenspraak. */
function adresTegen(p, o) {
  const eigen = new Set(p.adres.map((x) => (/\b(\d{4})\s?([A-Z]{2})\b/i.exec(x.w) || []).slice(1).join('').toUpperCase()).filter(Boolean));
  if (!eigen.size) return Promise.resolve(true);   // zonder postcode is er niets om na te kijken
  const w = M.woorden(M.naamKern(p.naam)), voor = w[0], achter = w.slice(1).filter((x) => !M.TUSSEN.has(x)); if (!voor || !achter.length) return Promise.resolve(true);
  const laatst = achter[achter.length - 1];
  return new Promise((klaar) => {
    const k = spawn('grep', ['-rniIE', '--include=*.md', '-m', '400', '\\b[1-9][0-9]{3} ?[A-Z]{2}\\b', '10_Zakelijk', '20_Prive'], { cwd: o.vault, stdio: ['ignore', 'pipe', 'ignore'] });
    let uit = '', af = false; const tm = setTimeout(() => { af = true; k.kill('SIGKILL'); }, o.ms || 1500);
    k.stdout.setEncoding('utf8'); k.stdout.on('data', (x) => { if (uit.length < 8e6) uit += x; });
    k.on('error', () => { clearTimeout(tm); klaar(true); });
    k.on('close', () => {
      clearTimeout(tm); if (af) return klaar(true);
      klaar(uit.split('\n').some((r) => {
        const pad = r.slice(0, r.indexOf('.md:') + 3), t = M.norm(r); const inPad = M.norm(pad.split('/').pop()); const erin = (h) => h.indexOf(voor) >= 0 && h.indexOf(laatst) >= 0;
        if (!erin(inPad) && !erin(t)) return false;
        const pcs = Array.from(r.slice(pad.length).matchAll(/\b([1-9]\d{3})\s?([A-Z]{2}|[a-z]{2})\b/g)).filter((m) => !/^(?:19|20)/.test(m[1]) || /\d\s?[a-zA-Z]{0,2},?\s*$/.test(r.slice(0, pad.length + m.index))).map((m) => (m[1] + m[2]).toUpperCase());   // "2026 AH" is een jaar, "Laan 3, 2012 AB" een postcode
        return pcs.some((x) => !eigen.has(x));   // ook "oud adres …, nieuw adres …" op één regel is tegenspraak
      }));
    });
  });
}
module.exports = { facturen: facturenZeker, bankTot, saldi, adresTegen };
