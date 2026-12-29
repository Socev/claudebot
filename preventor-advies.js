'use strict';
/**
 * preventor-advies.js — OVIS Preventor stap D (wv5334): af en toe één advies, ongevraagd.
 * WAAROM. David 28-12-2026: "OVIS Preventor kan dan ongevraagd afentoe adviezen geven, en zich bij laten sturen door de tijd heen obv alle context".
 * WAT. Hooguit één keer per week één regel: een advies, of het antwoord op de vraag of een eerder advies hielp. Meestal niets, en dan staat er ook niets.
 *   Waarover: alleen de vaste lijst ONDERWERPEN, elk aan een vaste vraag of vergelijking uit preventor-reken.js gebonden, met één richting waarin hij iets kan doen.
 *   Daar geldt een strengere grens dan op het scherm (Z_ADVIES), want deze toets draait elke week opnieuw en zo krijgt toeval vaker een kans; en het verschil moet
 *   groot genoeg zijn om iets voor te doen. Daarnaast: een aandachtspunt bij een vast middel, met een nagekeken bronpagina (preventor-foto.js).
 *   Bewust niet: irritatie (de aanleiding lag tot nu toe bij Socev), meer eten na een korte nacht (geen moraal over eten) en stappen (reeks van vóór de knieoperatie).
 *   Alarmerende waarden zijn geen advies; die volgen de weg van de health-pod.
 * WIE SCHRIJFT. Vaste code kiest het onderwerp en levert de cijfers; een model mag de reden vlotter opschrijven; wat hij kan doen staat er letterlijk zoals de code het zegt. keur() weigert elk getal dat niet is aangeleverd,
 *   een omgekeerde richting, een oorzaak en een oordeel; dan (of zonder model) staat er de vaste tekst uit de code.
 * ANTWOORD. doe = na vier weken nameten met dezelfde regels, en ook zeggen als het niet te zeggen is; niet = dit onderwerp nooit meer; later = na vier weken weer mogelijk.
 *   Geen antwoord: na twee weken weg, twaalf weken rust; na twee keer geen antwoord nooit meer.
 * Uit: leg een bestand 'advies-uit' in de map van de databank.
 * o = { db(), map, claude(systeem, prompt, schema, opt), stand() (preventor.stand), voeding(), middelen(), meld(tekst, datum), nu?, log? }
 */
const fs = require('fs'), path = require('path'), R = require('./preventor-reken.js');
const RUST = 7, OPEN = 14, LATER = 28, NAMETEN = 28, NAMETEN_MAX = 56, VOOR = 56, STIL = 84, NODIG = 15, TOON_UITKOMST = 14, DINSDAG = 2, MODEL = 'claude-sonnet-5-6';
const { plus, datum, nl, klok } = R;
const dagenTussen = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const MAAT = { slaap: { eenheid: 'uur', dec: 1, min: 0.25, werk: 'sliep je', op: 'langer', neer: 'korter' }, hrv: { eenheid: 'ms', dec: 0, min: 2, werk: 'was je hrv', op: 'hoger', neer: 'lager' } };
const getal = (v, m) => nl(Math.abs(v), MAAT[m].dec) + ' ' + MAAT[m].eenheid;

/* uit = [vraag of vergelijking, maat]; kant = de richting van het verschil waarbij dit advies past; doe(x) en reden(x) maken de vaste twee zinnen; nacht(g, d, x) = telt de nacht vóór dag d mee bij het nameten */
const lange = (x) => 'een werkdag van ' + nl(x.grens, 1) + ' uur of langer';
const ONDERWERPEN = [
  { id: 'slaap-werkdag', kort: 'Eerder naar bed voor een werkdag', uit: [['rooster-slaap', 'slaap']], kant: -1, waar: 'voor een werkdag ', nacht: (g, d) => d.rooster === 1,
    doe: () => 'Ga voor een werkdag eens 30 minuten eerder naar bed.', reden: (v) => 'In die nachten slaap je gemiddeld ' + v + ' korter dan voor een vrije dag' },
  { id: 'laat-eten', kort: 'Eerder klaar met eten', uit: [['laat-slaap', 'slaap'], ['laat-hrv', 'hrv']], kant: -1, waar: '', nacht: () => true,
    doe: (x) => 'Probeer een paar avonden voor ' + klok(x.grens) + ' klaar te zijn met eten.', reden: (v, m) => (m === 'slaap' ? 'Na een later laatste moment slaap je gemiddeld ' + v + ' korter' : 'Na een later laatste moment is je hrv in de nacht gemiddeld ' + v + ' lager') },
  { id: 'lange-dag', kort: 'Eerder naar bed na een lange werkdag', uit: [['werk-slaap', 'slaap'], ['werk-hrv', 'hrv']], kant: -1, waar: 'na een lange werkdag ', nacht: (g, d, x) => { const v = g.d.get(plus(d.datum, -1)); return !!v && v.werkdag && v.uren >= x.grens; },
    doe: (x) => 'Ga na ' + lange(x) + ' eens 30 minuten eerder naar bed.', reden: (v, m) => (m === 'slaap' ? 'Na zulke dagen slaap je gemiddeld ' + v + ' korter dan na kortere werkdagen' : 'Na zulke dagen is je hrv in de nacht gemiddeld ' + v + ' lager dan na kortere werkdagen') },
  { id: 'sport', kort: 'Training in een drukke week', uit: [['sport-slaap', 'slaap']], kant: 1, waar: '', nacht: () => true,
    doe: () => 'Houd ook in een drukke week je training erin.', reden: (v) => 'Na een dag met sport slaap je gemiddeld ' + v + ' langer dan na een dag zonder' },
];

/* samen = overzicht().samen; middelen = preventor-foto.js overzicht().middelen → wat er op dit moment te zeggen valt, het vaste feit eerst, dan het sterkste verband */
function kandidaten(samen, middelen) {
  const alle = new Map(samen.vragen.concat(samen.lang.lijst).map((x) => [x.id, x])), uit = [];
  ONDERWERPEN.forEach((o) => {
    const l = o.uit.map(([id, maat]) => ({ x: alle.get(id), maat })).filter(({ x, maat }) => x && x.stand === 'verband' && x.sterk && Math.sign(x.verschil) === o.kant && Math.abs(x.verschil) >= MAAT[maat].min)
      .sort((a, b) => Math.abs(b.x.verschil / b.x.marge) - Math.abs(a.x.verschil / a.x.marge))[0];
    if (!l) return;
    const v = getal(l.x.verschil, l.maat), n = l.x.groepen[0] + l.x.groepen[1], doe = o.doe(l.x);
    uit.push({ onderwerp: o.id, kracht: Math.abs(l.x.verschil / l.x.marge), gegevens: { bron: l.x.id, maat: l.maat, grens: l.x.grens == null ? null : l.x.grens }, model: true,
      doe, vast: doe + ' ' + o.reden(v, l.maat) + ' (' + n + ' nachten' + (l.x.id === 'rooster-slaap' ? ' sinds ' + datum(samen.lang.vanaf, true) : '') + ').', moet: [v.split(' ')[0]].concat(doe.match(GETAL) || []), woord: o.kant < 0 ? MAAT[l.maat].neer : MAAT[l.maat].op, tegen: o.kant < 0 ? MAAT[l.maat].op : MAAT[l.maat].neer });
  });
  uit.sort((a, b) => b.kracht - a.kracht);
  const vast = (middelen || []).filter((m) => m.gebruik === 'vast' && !m.gestopt && m.toets).map((m) => { const p = m.toets.punten.find((y) => y.url); return p && { onderwerp: 'middel:' + plat(m.stof || m.naam), kracht: 0, gegevens: { middel: m.naam, bron: { naam: p.bron, url: p.url } }, model: false, vast: m.naam + ': ' + p.tekst }; }).filter(Boolean);
  return vast.concat(uit);
}
const plat = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* wat al gezegd is bepaalt wat nog mag; rijen = tabel advies, vandaag = 'jjjj-mm-dd' */
function magNu(rijen, vandaag) {
  if (rijen.some((r) => [r.datum, r.uitkomst_datum].some((d) => d && dagenTussen(d, vandaag) < RUST))) return false;   // hooguit één regel per week, advies of uitkomst
  return !rijen.some((r) => !r.antwoord && dagenTussen(r.datum, vandaag) < OPEN);   // er ligt er nog een
}
function onderwerpMag(rijen, onderwerp, vandaag) {
  const l = rijen.filter((r) => r.onderwerp === onderwerp);
  if (l.some((r) => r.antwoord === 'niet' || r.antwoord === 'doe') || l.filter((r) => !r.antwoord).length >= 2) return false;
  return l.every((r) => (r.antwoord === 'later' ? dagenTussen(r.antwoord_datum, vandaag) >= LATER : dagenTussen(r.datum, vandaag) >= STIL));
}
const kies = (rijen, lijst, vandaag) => (magNu(rijen, vandaag) ? lijst.find((k) => onderwerpMag(rijen, k.onderwerp, vandaag)) || null : null);

// ── de twee zinnen ──
const SYSTEEM = `Je schrijft voor David één kort advies van precies twee zinnen, in gewoon Nederlands, met je en jij. Je krijgt de vaste tekst als gegeven. Zin 1 is wat hij kan proberen: neem die letterlijk over. Zin 2 zegt waarom, met de cijfers: die schrijf je vlot en in je eigen woorden, zonder haakjes.
Gebruik alleen getallen die in de vaste tekst staan, precies zo geschreven, en houd dezelfde richting aan (korter blijft korter). Voeg geen feit, getal, oorzaak of belofte toe. De cijfers gaan samen; schrijf nooit dat het een door het ander komt. Niet belerend: geen moeten, geen oordeel over gezond, goed of slecht. Geen gedachtestreepje, geen opsomming, geen aanhef.
Antwoord met alleen dit JSON-object: {"tekst":"..."}`;
const GETAL = /\d+(?:[.,:]\d+)*/g;
const TELWOORD = /\b(?:nul|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|[a-z]+tien|[a-z]*tig|honderd|duizend)(?:maal|voud|tal)?\b|\b(?:hal(?:f|ve)\w*|anderhal\w*|kwart\w*|driekwart|helft|dubbel\w*|procent|een (?:uur|minuut|nacht|dag|week|maand|keer|derde|vijfde|tiende))\b|%/gi;
const VERBODEN = /\b(?:door(?:dat)?|omdat|want|waardoor|daardoor|hierdoor|dankzij|zodat|vanwege|veroorza\w*|gevolg|leidt|moet\w*|hoort|(?:on)?gezond\w*|goed|slecht\w*|beter|risico|gevaar\w*|te veel|te weinig|fout|schuld|arts|garand\w*)\b|https?:|[—–\n]/i;
/* null = goed, anders waarom niet; k = een kandidaat met doe, vast, moet, woord en tegen */
function keur(tekst, k) {
  if (typeof tekst !== 'string' || tekst.trim() !== tekst || tekst.length < 40 || tekst.length > 320) return 'lengte';
  if (!/[.]$/.test(tekst) || (tekst.match(/[.!?](?=\s|$)/g) || []).length !== 2) return 'geen twee zinnen';
  if (!tekst.startsWith(k.doe + ' ')) return 'handeling';   // wat hij kan doen schrijft alleen de code: een omgedraaid advies ('later naar bed') is zo onmogelijk
  const mag = new Set(k.vast.match(GETAL)), heeft = tekst.match(GETAL) || [];
  if (heeft.some((x) => !mag.has(x))) return 'getal';
  if (k.moet.some((x) => !heeft.includes(x))) return 'getal ontbreekt';
  const tel = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(TELWOORD) || [], woorden = new Set(tel(k.vast));
  if (tel(tekst).some((x) => !woorden.has(x))) return 'telwoord';
  const heel = (w) => new RegExp('\\b' + w + '\\b', 'i').test(tekst);
  if (!heel(k.woord) || heel(k.tegen)) return 'richting';
  return VERBODEN.test(tekst) ? 'woord' : null;
}

// ── hielp het? ──
/* rij = een advies waarop hij Doe ik zei; tot = de laatste volle dag → { klaar, tekst } of null als er nog geen vier weken om zijn. Te weinig nachten: doortellen tot 56 dagen. */
function nameting(g, rij, tot) {
  const o = ONDERWERPEN.find((x) => x.id === rij.onderwerp), x = JSON.parse(rij.gegevens), begin = rij.antwoord_datum, op = dagenTussen(begin, tot);
  if (!o || op < NAMETEN) return null;
  const punten = (eind) => { const uit = []; g.d.forEach((d) => { if (d.datum <= plus(begin, -VOOR) || d.datum > eind || !o.nacht(g, d, x)) return; d.een[x.maat].forEach(([app, w]) => uit.push({ dag: d.datum, groep: d.datum > begin, vak: app + (o.waar ? '' : d.werkdag ? '|werkdag' : '|vrij'), w })); }); return uit; };
  const na = (p) => p.filter((y) => y.groep).length;   // klaarzetten geeft per dag één meting per maat, dus een punt is een nacht
  let eind = plus(begin, NAMETEN), p = punten(eind);
  while (na(p) < NODIG && eind < tot && dagenTussen(begin, eind) < NAMETEN_MAX) { eind = plus(eind, 1); p = punten(eind); }
  const r = R.vergelijk(p, R.Z995), kop = o.kort + '. ', m = MAAT[x.maat];
  if (na(p) < NODIG && dagenTussen(begin, eind) < NAMETEN_MAX) return { klaar: false };
  if (r.verschil == null || Math.min(r.a, r.b) < NODIG) return { klaar: true, tekst: kop + 'Of het hielp, is niet te zeggen: er zijn ' + Math.min(na(p), r.verschil == null ? Infinity : r.a) + ' nachten erna en ' + (p.length - na(p)) + ' ervoor gemeten, en dat is te weinig om te vergelijken.' };
  const w = Math.round(dagenTussen(begin, eind) / 7), wat = 'in de ' + w + ' weken erna ' + m.werk + ' ' + o.waar + 'gemiddeld ' + getal(r.verschil, x.maat) + ' ' + (r.verschil > 0 ? m.op : m.neer) + ' dan in de 8 weken ervoor', n = r.a + ' nachten';
  if (!r.duidelijk) return { klaar: true, tekst: kop + 'Of het hielp, is niet te zeggen: ' + wat + ', en dat kan toeval zijn (marge ' + getal(r.marge, x.maat) + ', ' + n + ').' };
  return { klaar: true, tekst: kop + (r.verschil > 0 ? 'Het lijkt te helpen: ' : 'Het hielp niet: ') + wat + ' (marge ' + getal(r.marge, x.maat) + ', ' + n + ').' };
}

const amsDag = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
function maak(o) {
  const nu = o.nu || Date.now, log = o.log || function () {}, vandaag = () => amsDag(nu());
  let klaarDb = null;
  function db() {
    const d = o.db();
    if (klaarDb === d) return d;
    d.exec(`CREATE TABLE IF NOT EXISTS advies (id INTEGER PRIMARY KEY, datum TEXT NOT NULL, onderwerp TEXT NOT NULL, tekst TEXT NOT NULL, vast TEXT NOT NULL, gegevens TEXT NOT NULL, model TEXT,
        antwoord TEXT CHECK (antwoord IN ('doe', 'niet', 'later')), antwoord_datum TEXT, uitkomst TEXT, uitkomst_datum TEXT);
      CREATE TABLE IF NOT EXISTS advies_kijk (datum TEXT PRIMARY KEY);`);
    klaarDb = d;
    return d;
  }
  const rijen = () => db().prepare('SELECT * FROM advies ORDER BY id').all();
  const isMiddel = (r) => r.onderwerp.startsWith('middel:');
  async function schrijf(k) {
    if (!k.model) return { tekst: k.vast, model: null };
    let a = null, waarom = 'geen antwoord';
    try { a = await o.claude(SYSTEEM, JSON.stringify({ vaste_tekst: k.vast }), null, { model: MODEL, effort: 'medium', timeoutMs: 120000 }); } catch (e) { a = null; }
    if (a && a.ok && a.data) waarom = keur(a.data.tekst, k);
    if (waarom) log('preventor-advies vaste tekst: ' + waarom);
    return waarom ? { tekst: k.vast, model: null } : { tekst: a.data.tekst, model: MODEL };
  }
  /* na de nachtstap van Preventor. Elke dinsdag één keer kijken (de regel staat dan woensdag in het ochtendbericht); een gemiste dinsdag haalt hij in. → { detail } */
  async function ronde(dag) {
    if (fs.existsSync(path.join(o.map, 'advies-uit'))) return { schakelaar: 'uit' };
    const laatst = db().prepare('SELECT max(datum) AS d FROM advies_kijk').get().d, dinsdag = plus(dag, -((new Date(dag + 'T12:00:00Z').getUTCDay() - DINSDAG + 7) % 7));
    if (laatst && laatst >= dinsdag) return { gekeken: false };   // sinds de laatste dinsdag is er al gekeken
    const s = o.stand();
    if (s.leeg || s.achter || s.uit) return { gekeken: false, reden: 'gegevens lopen achter' };
    const al = rijen(), klaar = () => db().prepare('INSERT OR IGNORE INTO advies_kijk (datum) VALUES (?)').run(dag);
    if (!al.some((r) => [r.datum, r.uitkomst_datum].some((d) => d && dagenTussen(d, dag) < RUST))) {
      const open = al.filter((r) => r.antwoord === 'doe' && !r.uitkomst && !isMiddel(r));
      if (open.length) {
        const g = R.klaarzetten(db().prepare('SELECT * FROM dag WHERE datum <= ? ORDER BY datum').all(s.tot), [], null, o.voeding());
        for (const r of open) {
          const u = nameting(g, r, s.tot);
          if (!u || !u.klaar) continue;
          db().prepare('UPDATE advies SET uitkomst = ?, uitkomst_datum = ? WHERE id = ?').run(u.tekst, dag, r.id); klaar();
          await o.meld(u.tekst, plus(dag, 1));
          return { gekeken: true, uitkomst: r.onderwerp };
        }
      }
    }
    const k = kies(al, kandidaten(s.samen, o.middelen()), dag);
    if (!k) { klaar(); return { gekeken: true, advies: null }; }
    const t = await schrijf(k);
    db().prepare('INSERT INTO advies (datum, onderwerp, tekst, vast, gegevens, model) VALUES (?,?,?,?,?,?)').run(dag, k.onderwerp, t.tekst, k.vast, JSON.stringify(k.gegevens), t.model); klaar();
    await o.meld(t.tekst, plus(dag, 1));
    return { gekeken: true, advies: k.onderwerp, tekst: t.model ? 'model' : 'vast' };
  }

  // ── voor de App en het gesprek ──
  const bronVan = (r) => (isMiddel(r) ? JSON.parse(r.gegevens).bron : null);
  /* wat er nu onder de zin staat: een advies zonder antwoord, of de uitkomst van een eerder advies; meestal null */
  function toon() {
    const v = vandaag(), l = rijen().reverse(), a = l.find((r) => !r.antwoord && dagenTussen(r.datum, v) < OPEN), u = l.find((r) => r.uitkomst && dagenTussen(r.uitkomst_datum, v) < TOON_UITKOMST);
    return a ? { id: a.id, soort: 'advies', tekst: a.tekst, bron: bronVan(a) } : u ? { id: u.id, soort: 'uitkomst', tekst: u.uitkomst, bron: null } : null;
  }
  /* wat: 'doe' | 'niet' | 'later' | null (toch niet) → wat er nu gebeurt, in één zin; null = ken ik niet of niet meer te wijzigen */
  function antwoord(id, wat) {
    if (![null, 'doe', 'niet', 'later'].includes(wat)) return null;
    const v = vandaag(), n = db().prepare('UPDATE advies SET antwoord = ?, antwoord_datum = ? WHERE id = ? AND uitkomst IS NULL').run(wat, wat ? v : null, Number(id) || 0).changes;
    if (Number(n) !== 1) return null;
    const r = db().prepare('SELECT * FROM advies WHERE id = ?').get(Number(id));
    return wat === null ? 'Het advies staat er weer.' : wat === 'niet' ? 'Goed, hierover geen advies meer.' : wat === 'later' ? 'Goed, op zijn vroegst na ' + datum(plus(v, LATER)) + ' nog eens.'
      : isMiddel(r) ? 'Goed. Of dit helpt, is met je metingen niet na te gaan.' : 'Goed. Na ' + datum(plus(v, NAMETEN)) + ' lees je hier of het hielp.';
  }
  const eerder = () => rijen().reverse().slice(0, 20).map((r) => ({ id: r.id, datum: r.datum, tekst: r.tekst, antwoord: r.antwoord, antwoord_op: r.antwoord_datum, uitkomst: r.uitkomst, bron: bronVan(r) || undefined }));
  return { ronde, toon, antwoord, eerder };
}
module.exports = { maak, kandidaten, kies, keur, nameting, ONDERWERPEN, SYSTEEM };
