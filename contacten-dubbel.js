'use strict';
// Contacten opruimen (wv5401, idee 56, David 30-12-2026): welke kaarten in Davids Google-contacten zijn dezelfde persoon? Pure functies op de
// nachtelijke spiegel secondbrain.contacten; dit bestand leest en schrijft niets, en niets gaat naar Google.
// Grondregel: twijfel is niet samenvoegen. Drie uitkomsten:
//   zeker         mobiel nummer, mailadres of volledige naam plus vast nummer gelijk, en achternaam én voorletter passen bij elkaar
//   waarschijnlijk één sterk gegeven klopt, het andere is niet te toetsen (alleen een voornaam, getrouwde naam, gelijke naam zonder gedeeld gegeven)
//   niet          kaarten die alleen een nummer of adres delen (gezin, praktijk, bedrijf); die blijven staan
// Een groep kan meer dan twee kaarten hebben. De sleutel van een groep hangt aan haar kaarten: komt er een kaart bij, dan is het een nieuwe vraag.
const crypto = require('crypto');

const TUSSEN = new Set(['van', 'de', 'der', 'den', 'ten', 'ter', 'te', 't', 'v', 'vd', 'vande', 'het', 'la', 'le', 'du', 'di', 'da', 'el', 'al', 'aan', 'op', 'in', 'bij', 'von', 'o', 'en']);
// woorden die een beroep, rol of plaats aangeven, geen naam
const ROL = new Set(['huisarts', 'huisartsen', 'waarnemer', 'waarneem', 'waarnemend', 'wrnmr', 'wrn', 'wnr', 'wner', 'wn', 'w', 'arts', 'scen', 'poh', 'ggz', 'patient', 'dr', 'drs', 'mr', 'mw', 'dhr', 'mevr', 'aios', 'haio', 'afoort',
  'mobiel', 'mob', 'thuis', 'werk', 'prive', 'nieuw', 'oud', 'planner', 'hagro', 'tel']);
// woorden waaraan je een organisatie herkent: die kaarten zijn geen persoon
const ORG = /praktijk|huisartsen|kliniek|ziekenhuis|centrum|school|service|^St\.? |\b(?:hap|cpa|zh|bv|vvaa|sms|poh mobiel|alerts?|saldo|contact|algemeen|post|bereikbaarheid\w*|triage\w*|spoed|winkel|restaurant|hotel|garage|apotheek|fysio|therapie|haptonomie|ergotherapie|gemeente|stichting|bureau|bank|taxi|studio|planner)\b/i;
// woorden die niets zeggen over wélke organisatie het is
const ORG_VAAG = new Set(['huisartsen', 'huisartsenpraktijk', 'huisartsenpost', 'praktijk', 'hap', 'ziekenhuis', 'contact', 'algemeen', 'saldo', 'nummer']);
const orgWoorden = function (s) { return uniek(klein(s).split(/[^a-z0-9]+/).filter(function (x) { return x.length > 2 && !TUSSEN.has(x) && !ORG_VAAG.has(x); })); };
const KAAL = function (s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
const klein = function (s) { return KAAL(s).toLowerCase().replace(/ij/g, 'y').replace(/['’`]/g, ''); };
const uniek = function (l) { return Array.from(new Set(l)); };
const isMobiel = function (n) { return /^\+316\d{8}$/.test(n); };
const isMail = function (s) { return /\S+@\S+/.test(String(s || '')); };
const ALGEMEEN_MAIL = /^(?:info|sales|support|contact|office|admin|administratie|receptie|huisarts(?:en)?|huisartsenpraktijk|praktijk|assistente?s?|post|mail|secretariaat|planning|klantenservice|service|projectbureau|noreply|no-reply)@/i;

const PUNT = /^(?:[A-Z][a-z]?\.)+[A-Z]?$/;   // L.A. en M.W. zijn voorletters, geen lidwoord of mevrouw
// "Voorbeeld, M.S.W. van" · "Anna van Voorbeeld-Proef" · "ABC. Voorbeeld" · "Voorbeeld , A. (Anna) den" · "Voorbeeld de, A"
function naamDelen(ruw) {
  const heel = KAAL(ruw).replace(/[’`]/g, "'").replace(/wn'er/gi, 'wner').replace(/\s+/g, ' ').trim();
  const uit = { roep: '', letters: '', achter: [], achterTekst: '', komma: false, org: false, mail: false, stel: false, leeg: !heel || heel === '(geen naam)' };
  if (uit.leeg) return uit;
  if (isMail(heel) || /^\S+@/.test(heel)) { uit.mail = true; return uit; }
  if (ORG.test(heel.replace(/\([^)]*\)/g, ' ').replace(/(?:-\s*|\s)huisarts\b/gi, ' ')) && !/,\s*[A-Z]\./.test(heel)) uit.org = true;
  uit.stel = !uit.org && /[A-Za-z]\s*(?:\/|&|\+| en )\s*[A-Z][a-z]/.test(heel.replace(/\([^)]*\)/g, ' '));   // één kaart voor twee mensen
  let haak = '';
  let s = heel.replace(/\(([^)]*)\)/g, function (m, x) { const w = x.trim(); if (/^[A-Z][a-z]{2,}$/.test(w) && !ROL.has(w.toLowerCase())) haak = haak || w; return ' '; });
  // rolwoorden achteraan eraf ("… - Huisarts", "… POH-GGZ Prive"), woord voor woord
  const eindw = s.trim().split(/\s+/);
  while (eindw.length > 1) { const w = eindw[eindw.length - 1], d = w.split('-').filter(Boolean); if (w !== '-' && !(d.length && w.length > 1 && d.every(function (x) { return x.length > 1 && ROL.has(x.toLowerCase()); }))) break; eindw.pop(); }
  s = eindw.join(' ');
  s = s.replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim();
  const rolWeg = function (l) { return l.filter(function (w) { return !ROL.has(w.toLowerCase().replace(/[^a-z]/g, '')) || PUNT.test(w); }); };
  const isLetters = function (w) { return /^(?:[A-Z][a-z]?\.)+[A-Z]?\.?$/.test(w) || /^[A-Z]{1,5}\.?$/.test(w); };
  const letters = function (l) { return l.map(function (w) { return w.replace(/[^A-Za-z]/g, ''); }).join('').replace(/[a-z]/g, ''); };
  let voor = [], achter = [];
  const k = s.indexOf(',');
  if (k > 0) {
    uit.komma = true;
    const na = rolWeg(s.slice(k + 1).replace(/,/g, ' ').trim().split(' ').filter(Boolean));
    voor = na.filter(function (w) { return !TUSSEN.has(klein(w).replace(/[^a-z]/g, '')) || PUNT.test(w); });
    const tNa = na.filter(function (w) { return voor.indexOf(w) < 0; });
    const vk = rolWeg(s.slice(0, k).trim().split(' ').filter(Boolean));
    // "Voorbeeld de" → tussenvoegsel achteraan hoort vooraan
    const eind = []; while (vk.length > 1 && TUSSEN.has(klein(vk[vk.length - 1]))) eind.unshift(vk.pop());
    achter = tNa.concat(eind, vk);
  } else {
    let w = rolWeg(s.split(' ').filter(Boolean));
    // "A Voorbeeld de": tussenvoegsel achteraan hoort bij de achternaam
    const eind = []; while (w.length > 2 && TUSSEN.has(klein(w[w.length - 1]))) eind.unshift(w.pop());
    let i = 0;
    if (w.length && !isLetters(w[0])) { voor.push(w[0]); i = 1; }
    while (i < w.length && isLetters(w[i]) && w.length > 1) { voor.push(w[i]); i++; }
    if (!voor.length && w.length) { voor.push(w[0]); i = 1; }
    achter = eind.concat(w.slice(i));
  }
  const vl = voor.filter(isLetters), vn = voor.filter(function (w) { return !isLetters(w); });
  uit.letters = letters(vl).toUpperCase();
  uit.roep = haak || vn.join(' ');
  if (!uit.letters && uit.roep) uit.letters = uit.roep.charAt(0).toUpperCase();
  uit.achterTekst = achter.join(' ');
  uit.achter = uniek(klein(achter.join(' ')).split(/[^a-z0-9]+/).filter(function (x) { return x.length > 2 && !TUSSEN.has(x) && !ROL.has(x); }));
  return uit;
}

// Passen voorletters/roepnamen bij elkaar? 'ja' (genoeg bewijs) · 'kan' (te weinig om te toetsen) · 'nee' (spreken elkaar tegen)
function voorPast(a, b) {
  if (a.stel !== b.stel) return 'nee';
  const ra = klein(a.roep), rb = klein(b.roep);
  if (ra && rb) {
    if (ra === rb) return 'ja';
    const k = Math.min(ra.length, rb.length);
    if (k >= 3 && (ra.indexOf(rb) === 0 || rb.indexOf(ra) === 0) && !/[ -]/.test(ra + rb)) return 'ja';
    if (k >= 3 && ra.slice(0, 3) === rb.slice(0, 3) && !/[ -]/.test(ra + rb)) return 'kan';
    return 'nee';
  }
  if (!a.letters || !b.letters) return 'kan';
  if (ra || rb) {   // roepnaam tegenover voorletters: Anna / A.B.; Hans / J.J. is niet te toetsen
    const l = ra ? b.letters : a.letters, r = (ra || rb).charAt(0).toUpperCase();
    return l.charAt(0) === r || l.indexOf(r) > 0 ? 'ja' : 'kan';
  }
  const x = a.letters.length <= b.letters.length ? a.letters : b.letters, y = x === a.letters ? b.letters : a.letters;
  if (y.indexOf(x) === 0) return 'ja';
  if (x.length === 1 && y.indexOf(x) > 0) return 'ja';   // B. / A.B.
  const yi = function (z) { return z.charAt(0).replace('Y', 'I'); };
  return yi(x) === yi(y) ? 'kan' : 'nee';
}

function kaart(c) {
  const nummers = uniek((c.telefoons_e164 || []).concat(c.telefoon_primair || []).filter(function (n) { return /^\+\d{9,15}$/.test(n); }));
  const mails = uniek((c.emails_plat || []).concat(c.email_primair || []).map(function (m) { return String(m).trim().toLowerCase(); }).filter(isMail));
  const n = naamDelen(c.weergavenaam);
  return { c: c, id: c.resource_name, naam: String(c.weergavenaam || '(geen naam)'), n: n, nummers: nummers, mails: mails };
}

// "Anne Marie" naast "Voorbeeld, A.M.": de voorletters als het twee voornamen zijn, anders ''
function tweeVoornamen(n) { return !n.komma && n.roep && !/ /.test(n.achterTekst) && n.achter.length === 1 ? n.roep.charAt(0).toUpperCase() + n.achter[0].charAt(0).toUpperCase() : ''; }

// Een paar kaarten: { klasse: 'zeker'|'waarschijnlijk'|'niet', reden }
function vergelijk(a, b) {
  const mob = a.nummers.filter(function (x) { return isMobiel(x) && b.nummers.indexOf(x) >= 0; });
  const vast = a.nummers.filter(function (x) { return !isMobiel(x) && b.nummers.indexOf(x) >= 0; });
  const mail = a.mails.filter(function (x) { return b.mails.indexOf(x) >= 0; });
  const eigenMail = mail.filter(function (x) { return !ALGEMEEN_MAIL.test(x); });
  const wat = mob.length ? 'zelfde mobiele nummer' : eigenMail.length ? 'zelfde mailadres' : vast.length ? 'zelfde vaste nummer' : mail.length ? 'zelfde algemene mailadres' : '';
  const wat2 = mob.length && eigenMail.length ? 'zelfde mobiele nummer en mailadres' : wat;
  const sterk = mob.length > 0 || eigenMail.length > 0;
  const uit = function (klasse, reden) { return { klasse: klasse, reden: reden }; };
  const verjA = String(a.c.verjaardag || ''), verjB = String(b.c.verjaardag || '');
  if (verjA && verjB && verjA.slice(-5) !== verjB.slice(-5)) return uit('niet', 'twee verschillende verjaardagen');
  if (a.n.leeg || b.n.leeg) return sterk ? uit('waarschijnlijk', wat2 + '; één kaart heeft geen naam') : uit('niet', 'kaart zonder naam');
  // naam is een mailadres: "info@voorbeeld nl" en "info@voorbeeld.nl"
  if (a.n.mail || b.n.mail) {
    if (!mail.length && !sterk) return uit('niet', '');
    if (a.n.mail && b.n.mail) return klein(a.naam).replace(/[^a-z0-9]/g, '') === klein(b.naam).replace(/[^a-z0-9]/g, '') ? uit('zeker', 'twee keer hetzelfde losse mailadres') : uit('waarschijnlijk', wat2);
    const los = a.n.mail ? a : b;   // die kaart is alleen het mailadres en staat al op de andere
    return sterk || (mail.length && los.nummers.length === 0) ? uit('waarschijnlijk', wat2 + '; één kaart heeft alleen een mailadres als naam') : uit('niet', 'delen alleen het ' + wat);
  }
  const gelijkeNaam = klein(a.naam).replace(/[^a-z0-9]/g, '') === klein(b.naam).replace(/[^a-z0-9]/g, '');
  if (a.n.org || b.n.org) {
    if (a.n.org !== b.n.org) return uit('niet', 'een persoon en een organisatie met ' + (wat || 'een gelijk gegeven'));
    const tegen = /spoed|dienst|triage/i;
    if (gelijkeNaam) return wat ? uit('zeker', 'zelfde naam en ' + wat) : uit('waarschijnlijk', 'zelfde naam');
    if (!wat) return uit('niet', '');
    if (tegen.test(a.naam) || tegen.test(b.naam)) return uit('niet', 'twee lijnen van één organisatie');
    const wa = orgWoorden(a.naam), wb = orgWoorden(b.naam), kl = wa.length <= wb.length ? wa : wb, gr = kl === wa ? wb : wa;
    if (!mail.length && !(kl.length && kl.every(function (x) { return gr.indexOf(x) >= 0; }))) return uit('niet', 'delen het ' + wat + ', maar de naam is anders');
    return uit('waarschijnlijk', wat + ', naam van de organisatie anders geschreven');
  }
  const deel = a.n.achter.filter(function (x) { return b.n.achter.indexOf(x) >= 0; });
  const past = voorPast(a.n, b.n);
  if (deel.length) {
    if (past === 'nee') return uit('niet', sterk ? 'zelfde achternaam en ' + wat2 + ', maar een andere voornaam of voorletter (gezin?)' : wat ? 'zelfde achternaam en ' + wat + ', maar een andere voornaam of voorletter' : '');
    if (sterk) return past === 'ja' ? uit('zeker', 'achternaam en voorletter passen, en ' + wat2) : uit('waarschijnlijk', 'zelfde achternaam en ' + wat2 + '; de voorletters passen niet vanzelf (familie?)');
    const zelfde = a.n.achter.join(' ') === b.n.achter.join(' ');
    const heelNaam = zelfde && ((a.n.roep && b.n.roep && klein(a.n.roep) === klein(b.n.roep)) || (a.n.letters === b.n.letters && a.n.letters.length > 1 && !a.n.roep && !b.n.roep));
    if (heelNaam && vast.length) return uit('zeker', 'zelfde volledige naam en ' + wat);
    if (heelNaam) return uit('waarschijnlijk', 'zelfde volledige naam, geen gedeeld nummer of mailadres');
    if (vast.length && past === 'ja') return uit('waarschijnlijk', 'achternaam en voorletter passen, en ' + wat);
    return uit('niet', wat ? 'delen alleen het ' + wat : '');
  }
  if (!sterk) return uit('niet', wat ? 'delen alleen het ' + wat + ', verschillende namen' : '');
  if (!a.n.achter.length || !b.n.achter.length) {   // alleen een voornaam: Anna / Voorbeeld, A.B.
    if (past === 'ja') return uit('waarschijnlijk', wat2 + '; één kaart heeft alleen een voornaam');
    const kaal = klein((a.n.achter.length ? b : a).naam).replace(/[^a-z]/g, ''), lang = (a.n.achter.length ? a : b).n.achter;
    if (lang.some(function (x) { return x.length >= 4 && kaal.indexOf(x) >= 0; })) return uit('waarschijnlijk', wat2 + '; de achternaam zit in de andere naam');
    return uit('niet', wat2 + ', maar de namen passen niet bij elkaar');
  }
  if (past === 'ja' && ((a.n.letters === b.n.letters && a.n.letters.length > 1) || (a.n.roep && b.n.roep))) return uit('waarschijnlijk', wat2 + ' en dezelfde voornaam of voorletters; andere achternaam (getrouwd?)');
  if ((b.n.komma && tweeVoornamen(a.n) === b.n.letters) || (a.n.komma && tweeVoornamen(b.n) === a.n.letters)) return uit('waarschijnlijk', wat2 + '; twee voornamen passen bij de voorletters');
  return uit('niet', wat2 + ', maar een andere naam');
}

const kaleNaam = function (n) {   // "A.B. van Voorbeeld" / "Anna den Voorbeeld"
  const l = n.letters.length > 1 || !n.roep ? n.letters.split('').join('.') + (n.letters ? '.' : '') : '';
  const at = n.achterTekst.split(' ').map(function (w) { return TUSSEN.has(klein(w)) ? w.toLowerCase() : w; }).join(' ').replace(/\bvan van\b/g, 'van');   // "Anna Den Voorbeeld" → "Anna den Voorbeeld"
  return [n.roep || l, at].filter(Boolean).join(' ').replace(/\s+/g, ' ').replace(/(^|[ -])t (?=[A-Z])/, "$1't ").trim();
};
const leesbaar = function (s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); };

// De kaart die overblijft als David Ja zegt: alles van beide, niets valt weg; oude namen gaan naar de notitie.
function samen(kaarten, gekoppeld) {
  const vast = kaarten.slice().sort(function (x, y) {   // blijft staan: aan Second Brain gekoppeld, dan met de meeste gegevens
    const g = Number(gekoppeld.has(y.id)) - Number(gekoppeld.has(x.id)); if (g) return g;
    const v = function (k) { return ((k.c.groepen || []).indexOf('Starred') >= 0 ? 10 : 0) + k.nummers.length + k.mails.length + ['organisatie', 'functie', 'verjaardag', 'notities', 'bijnaam'].filter(function (f) { return k.c[f]; }).length + (k.c.adressen || []).length; };
    return v(y) - v(x) || (x.id < y.id ? -1 : 1);
  });
  const personen = kaarten.filter(function (k) { return !k.n.org && !k.n.mail && !k.n.leeg; });
  let naam;
  if (personen.length) {
    const score = function (k) { return (k.n.roep ? 100 : 0) + (k.n.achter.length ? 50 : 0) + Math.min(k.n.letters.length, 5) * 2 + k.n.achter.length + (k.n.komma ? 0 : 1) - (/\d/.test(k.naam) ? 5 : 0) - (/(?:^| )[A-Z]\./.test(k.n.achterTekst) ? 30 : 0) - k.n.achterTekst.length / 1000; };
    const best = personen.slice().sort(function (x, y) { return score(y) - score(x) || (x.id < y.id ? -1 : 1); })[0];
    // de achternaam: die van de beste kaart; mist die een tussenvoegsel dat een andere kaart met dezelfde achternaam wel heeft, dan die
    const tv = function (k) { return k.n.achterTekst.split(/[ -]/).filter(function (w) { return TUSSEN.has(klein(w)); }).length; };
    const over = function (k) { return k.n.achterTekst.split(/[ -]/).filter(function (w) { return !TUSSEN.has(klein(w)); }).length; };
    const bron = best.n.achter.length ? personen.filter(function (k) { return k.n.achter.slice().sort().join(' ') === best.n.achter.slice().sort().join(' ') && over(k) <= over(best); }).sort(function (x, y) { return tv(y) - tv(x) || Number(y === best) - Number(x === best); })[0] || best
      : personen.find(function (k) { return k.n.achter.length; });
    naam = bron ? kaleNaam({ roep: best.n.roep, letters: best.n.letters, achterTekst: bron.n.achterTekst })       : best.naam;
    const vol = tweeVoornamen(best.n) && personen.find(function (k) { return k.n.komma && k.n.letters === tweeVoornamen(best.n); });
    if (vol) naam = kaleNaam({ roep: best.naam, letters: '', achterTekst: vol.n.achterTekst });
  } else { const m = kaarten.filter(function (k) { return !k.n.leeg; }).sort(function (x, y) { return Number(isMail(x.naam)) - Number(isMail(y.naam)) || Number(/^\S+@\S+\.\w+$/.test(y.naam)) - Number(/^\S+@\S+\.\w+$/.test(x.naam)) || y.naam.length - x.naam.length; })[0]; naam = m ? m.naam : '(geen naam)'; }
  const alle = function (f) { return uniek([].concat.apply([], vast.map(f)).map(leesbaar).filter(Boolean)); };
  const nummers = alle(function (k) { return k.nummers; }).sort(function (x, y) { return Number(isMobiel(y)) - Number(isMobiel(x)); });
  const anders = personen.some(function (x) { return x.n.achter.length && personen.some(function (y) { return y.n.achter.length && !tweeVoornamen(x.n) && !tweeVoornamen(y.n) && !x.n.achter.some(function (w) { return y.n.achter.indexOf(w) >= 0; }); }); });
  const mob = nummers.filter(function (x) { return isMobiel(x) || x.indexOf('+31') !== 0; }).length;   // buitenlandse nummers zijn meestal mobiel
  const kort = alle(function (k) { return (k.c.telefoons || []).filter(function (t) { return !/^\+\d{9,15}$/.test(t.e164 || ''); }).map(function (t) { return t.waarde; }); });
  const oud = uniek(kaarten.map(function (k) { return leesbaar(k.naam); })).filter(function (x) { return x && x !== naam && x !== '(geen naam)'; });
  const notities = uniek(vast.map(function (k) { return String(k.c.notities || '').trim(); }).filter(Boolean));   // letterlijk, met regeleinden
  if (oud.length) notities.push('Stond ook als: ' + oud.join('; '));
  return { blijft: vast[0].id, naam: naam, nummers: nummers.concat(kort), mails: alle(function (k) { return k.mails; }), organisatie: alle(function (k) { return [k.c.organisatie]; }), functie: alle(function (k) { return [k.c.functie]; }),
    adressen: alle(function (k) { return (k.c.adressen || []).map(function (a) { return a.volledig || [a.straat, a.postcode, a.plaats].filter(Boolean).join(' '); }); }), websites: alle(function (k) { return (k.c.websites || []).map(function (w) { return w.waarde; }); }),
    bijnaam: alle(function (k) { return [k.c.bijnaam]; }), verjaardag: alle(function (k) { return [k.c.verjaardag]; }), groepen: alle(function (k) { return k.c.groepen || []; }), notities: notities,
    let_op: [mob > 1 ? 'Er blijven ' + mob + ' mobiele nummers op staan; één kan oud zijn.' : '', anders ? 'De kaarten hebben een andere achternaam; de andere naam blijft in de notitie staan.' : ''].filter(Boolean).join(' ') };
}
const sleutel = function (ids) { return crypto.createHash('sha256').update(ids.slice().sort().join('|')).digest('hex').slice(0, 16); };
const toon = function (k) {
  return { id: k.id, naam: k.naam, nummers: k.nummers, mails: k.mails, organisatie: k.c.organisatie || '', functie: k.c.functie || '', bijnaam: k.c.bijnaam || '', verjaardag: k.c.verjaardag || '',
    adressen: (k.c.adressen || []).map(function (a) { return leesbaar(a.volledig); }).filter(Boolean), groepen: k.c.groepen || [], notities: String(k.c.notities || '').trim() };
};

// contacten = rijen uit secondbrain.contacten; gekoppeld = resource_names die aan een partij in Second Brain hangen
function maakLijst(contacten, gekoppeld) {
  const kop = new Set(gekoppeld || []);
  const k = (contacten || []).filter(function (c) { return c && c.resource_name; }).map(kaart).sort(function (a, b) { return a.id < b.id ? -1 : 1; });
  // kandidaten: samen op een nummer, mailadres of (roepnaam/voorletters + achternaam); alleen die paren vergelijken
  const vak = new Map(), stop = function (s, i) { if (!vak.has(s)) vak.set(s, new Set()); vak.get(s).add(i); };
  k.forEach(function (x, i) {
    x.nummers.forEach(function (n) { stop('n:' + n, i); });
    x.mails.forEach(function (m) { stop('m:' + m, i); });
    if (!x.n.leeg) stop('a:' + klein(x.naam).replace(/[^a-z0-9]/g, ''), i);
    if (x.n.achter.length && (x.n.roep || x.n.letters.length > 1)) stop('p:' + (klein(x.n.roep) || x.n.letters) + '|' + x.n.achter.join(' '), i);
  });
  const paren = new Map();
  vak.forEach(function (s) { const l = Array.from(s); if (l.length < 2 || l.length > 40) return;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const p = l[i] < l[j] ? l[i] + '-' + l[j] : l[j] + '-' + l[i]; if (!paren.has(p)) paren.set(p, null); } });
  paren.forEach(function (_, p) { const ij = p.split('-').map(Number); paren.set(p, vergelijk(k[ij[0]], k[ij[1]])); });
  const van = function (i, j) { return paren.get(i < j ? i + '-' + j : j + '-' + i) || vergelijk(k[i], k[j]); };
  // groeperen: eerst de zekere paren, dan de waarschijnlijke; nooit twee kaarten bij elkaar waarvan de namen elkaar tegenspreken
  const groepVan = k.map(function (_, i) { return i; }), leden = k.map(function (_, i) { return [i]; });
  const botst = function (x, y) { return x.some(function (i) { return y.some(function (j) { const a = k[i].n, b = k[j].n; const v = van(i, j); if (v.klasse !== 'niet') return false;
    if (/verjaardag/.test(v.reden)) return true; if (a.leeg || b.leeg || a.mail || b.mail) return false; if (a.org !== b.org) return true;
    return voorPast(a, b) === 'nee' || (a.achter.length > 0 && b.achter.length > 0 && !a.achter.some(function (z) { return b.achter.indexOf(z) >= 0; })); }); }); };
  const zwak = new Set();
  ['zeker', 'waarschijnlijk'].forEach(function (klasse) { paren.forEach(function (v, p) {
    if (v.klasse !== klasse) return; const ij = p.split('-').map(Number), g = groepVan[ij[0]], h = groepVan[ij[1]];
    if (g === h) return; if (botst(leden[g], leden[h])) return;
    leden[g] = leden[g].concat(leden[h]); leden[h].forEach(function (i) { groepVan[i] = g; }); leden[h] = [];
    if (klasse === 'waarschijnlijk' || zwak.has(h)) zwak.add(g);
  }); });
  const groepen = leden.map(function (l, g) { return { l: l, g: g }; }).filter(function (x) { return x.l.length > 1; }).map(function (x) {
    const kaarten = x.l.map(function (i) { return k[i]; }); // zeker = élk paar in de groep is zeker; via een tussenkaart (M. naast Mark en Maria) is het hooguit waarschijnlijk
    const elkZeker = x.l.every(function (i, a) { return x.l.slice(a + 1).every(function (j) { return van(i, j).klasse === 'zeker'; }); }), klasse = zwak.has(x.g) || !elkZeker ? 'waarschijnlijk' : 'zeker';
    const redenen = []; for (let i = 0; i < x.l.length; i++) for (let j = i + 1; j < x.l.length; j++) { const v = van(x.l[i], x.l[j]); if (v.klasse === klasse) redenen.push(v.reden); }
    const s = samen(kaarten, kop);
    const viaTussen = klasse === 'waarschijnlijk' && !zwak.has(x.g);
    return { id: sleutel(kaarten.map(function (q) { return q.id; })), klasse: klasse, reden: viaTussen ? 'niet elke kaart past even goed bij de andere' : uniek(redenen)[0] || '', kaarten: kaarten.map(toon), samen: s };
  }).sort(function (a, b) { return a.samen.naam.localeCompare(b.samen.naam, 'nl'); });
  // gedeelde gegevens die geen dubbele kaart zijn: per nummer of adres wie het delen
  const niet = new Map(); vak.forEach(function (s, w) { if (!/^[nm]:/.test(w)) return; const l = Array.from(s), g = uniek(l.map(function (i) { return groepVan[i]; })); if (g.length < 2) return;
    const sl = g.slice().sort().join('-'); if (niet.has(sl)) { niet.get(sl).wat.push(w.slice(2)); return; }
    const v = l.length > 2 ? null : van(l[0], l[1]);
    niet.set(sl, { wat: [w.slice(2)], wie: g.map(function (x) { return leden[x].length > 1 ? samen(leden[x].map(function (i) { return k[i]; }), kop).naam : k[leden[x][0]].naam; }),
      reden: g.length > 2 || !v ? 'verschillende mensen op één nummer of adres' : v.klasse === 'niet' && v.reden ? v.reden : 'lijken twee verschillende mensen (gezin?)' }); });
  const lijstNiet = Array.from(niet.values());
  lijstNiet.sort(function (a, b) { return b.wie.length - a.wie.length || (a.wat[0] < b.wat[0] ? -1 : 1); });
  const zonder = k.filter(function (x) { return !x.nummers.length && !x.mails.length && !(x.c.telefoons || []).length; }).length;
  return { kaarten: k.length, groepen: groepen, niet: lijstNiet, zonder_gegevens: zonder };
}

// Vingerafdruk van wat David zag toen hij koos: alle spiegelvelden van de kaarten in een groep. Is een kaart daarna veranderd, dan klopt hij niet
// meer en vraagt het samenvoegen in Google het opnieuw (tools/contacten, wv5409). Volgorde van kaarten en van sleutels telt niet.
const VINGERVELDEN = ['resource_name', 'weergavenaam', 'bijnaam', 'organisatie', 'functie', 'telefoons', 'adressen', 'websites', 'groepen', 'verjaardag', 'notities', 'telefoons_e164', 'emails_plat'];
const vast = function (o) { return Array.isArray(o) ? o.map(vast) : o && typeof o === 'object' ? Object.keys(o).sort().map(function (k) { return [k, vast(o[k])]; }) : o == null ? '' : o; };
const keuzeVinger = function (rijen) {
  const l = rijen.map(function (r) { return JSON.stringify(VINGERVELDEN.map(function (v) { return vast(v === 'groepen' ? (r[v] || []).slice().sort() : r[v]); })); }).sort();
  return crypto.createHash('sha256').update(l.join('\n')).digest('hex').slice(0, 32);
};

module.exports = { naamDelen: naamDelen, voorPast: voorPast, vergelijk: function (a, b) { return vergelijk(kaart(a), kaart(b)); }, maakLijst: maakLijst, sleutel: sleutel, keuzeVinger: keuzeVinger };
