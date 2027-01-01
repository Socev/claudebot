'use strict';
// nu-blok.js — wv4792 (bouwstap 2 van wv4790 "Voor jou op tijd en plek"; David 13-12-2026 19:35: "gedoseerd als takenlijst ...
// locatiegebonden, en tijdgebonden", 19:41: "noodzaak laat zich niet sturen door een maximum. Wat nodig is nodig.").
// Puur: geen bestand, geen netwerk, geen klok van zichzelf. Ontwerp: 01_Ontwikkeling/Voor jou op tijd en plek - ontwerp (13-12-2026).md § 2.
//
// Eén punt (genormaliseerd door de route, server-delen/nu-pagina.js):
//   { sleutel, bron: 'actie'|'kaart', titel, entiteit (uit het actielijstje, 'Privé' / 'Holding' / … of null), groep (kaartveld groep of null),
//     waar (kaartveld: 'pc'|'praktijk'|'thuis'|'auto'|'pixel' of null), deadline (JJJJ-MM-DD of null), vraag (bool), volg (oorspronkelijke volgorde) }
// indeel(punten, { vandaag, blok }) → { blok, punten: [...met kopje, mee], ook: { werk, rit, thuis }, overig: [...] }
// Niets valt weg: wat niet in het blok van nu staat, staat in overig (de app toont het onder "Ook nog"). Geen maximum, nergens.

const BLOKKEN = ['werk', 'rit', 'thuis', 'weekend'];
const KOPJES = {
  eerst: 'Eerst', geld: 'Geld', personeel: 'Personeel', praktijk: 'Praktijk', ovis: 'OVIS',
  route: 'Route', bellen: 'Bellen', thuis: 'Thuis',
};
const KOPJE_VOLGORDE = {
  werk: ['eerst', 'geld', 'personeel', 'praktijk', 'ovis', 'route', 'bellen', 'thuis'],
  rit: ['eerst', 'route', 'bellen', 'thuis', 'geld', 'personeel', 'praktijk', 'ovis'],
  thuis: ['eerst', 'thuis', 'route', 'bellen', 'geld', 'personeel', 'praktijk', 'ovis'],
  weekend: ['eerst', 'route', 'bellen', 'thuis', 'geld', 'personeel', 'praktijk', 'ovis'],
};
const KOPJE_BLOK = { geld: 'werk', personeel: 'werk', praktijk: 'werk', ovis: 'werk', route: 'rit', bellen: 'rit', thuis: 'thuis' };

// Trefwoorden (ontwerp § 2). Alleen voor de indeling op de pagina; twijfel = werkblok (daar zit David aan de pc).
const ROUTE_RE = /\bhaal\b[^.;]*\bop\b|\bophalen\b|\bafhalen\b|\blangs\b|\bwegbrengen\b|\bbrengen\b|\btanken\b|\bboodschappen\b/i;
const BEL_RE = /\bbel\b|\bbellen\b|\bbelt\b|\bterugbellen\b|\breserveer\w*|\breserveren\b|\bantwoord\b|\bbeantwoord\b|\bregel\b/i;
const GELD_RE = /betaal|betalen|betaling|loonheffing|factuur(?!adres)|facturen|factureer|\bdeclaratie(?!-)|dividend|\bbtw\b|\bbonnen\b|-bon\b|\bbon\b|lening|incasso|afschrijving|aangifte|vaste opdracht|terugbetal|\bsepa\b|jaarrekening/i;
const PERS_RE = /ziek|beter ?meld|\bbeter\b|verlof|\bcontract\b|arbeidscontract|arbeidsovereenkomst|jaargesprek|gespreksverslag|sollicit|vacature|ziektewet|\buwv\b|salaris|\bloon\b|loondienst|in dienst|uit dienst|personeel|medewerker|beeldscherm|aanmelden|\bcao\b|functionering|\barbo/i;
// Kaartvelden: groep (vj-groep.js) en waar
const KAART_WERK = { personeel: 'personeel', geld: 'geld', intake: 'praktijk', nza: 'praktijk', onderhoud: 'ovis' };

// Entiteit → soort. Werk: de praktijken, POT, HAGRO, Holding, OVIS; Privé / Gezin = privé; GHAWA = thuis (stichting, 's avonds).
function entiteitSoort(e) {
  const s = String(e || '').trim().toLowerCase();
  if (!s) return null;
  if (/^(priv[eé]|gezin|familie|schapies)/.test(s)) return 'prive';
  if (/^ghawa/.test(s)) return 'ghawa';
  if (/^ovis/.test(s)) return 'ovis';
  if (/^holding/.test(s)) return 'holding';
  return 'werk';   // Tolgaarde, Groenhouten, POT, HAGRO, DocPlan, Dokters Maten … en elke onbekende: twijfel = werk
}

// De entiteit uit een regel van het actielijstje: de laatste groep tussen haakjes aan het eind, bv. "(Privé, uiterlijk 14-12)",
// "(deadline Privé / School, uiterlijk 16-12)", "(HAGRO (Groenhouten en Tolgaarde), uiterlijk 31-12; komt terug op 24-12)".
// Geeft { titel (zonder die groep), entiteit, onder (na de schuine streep) } of { titel, entiteit: null } als er geen groep is.
function uitRegel(regel) {
  const s = String(regel == null ? '' : regel).trim();
  if (!s.endsWith(')')) return { titel: s, entiteit: null, onder: null };
  let diep = 0, i = s.length - 1;
  for (; i >= 0; i--) {
    if (s[i] === ')') diep++;
    else if (s[i] === '(') { diep--; if (diep === 0) break; }
  }
  if (i <= 0) return { titel: s, entiteit: null, onder: null };
  const binnen = s.slice(i + 1, -1).replace(/^deadline\s+/i, '');
  // eerste komma of puntkomma buiten haakjes
  let d = 0, j = 0;
  for (; j < binnen.length; j++) {
    const c = binnen[j];
    if (c === '(') d++; else if (c === ')') d--;
    else if (d === 0 && (c === ',' || c === ';')) break;
  }
  const kop = binnen.slice(0, j).trim();
  if (j >= binnen.length || !kop || kop.length > 60 || /^(uiterlijk|open|gemeld|komt|vraag)\b/i.test(kop)) return { titel: s, entiteit: null, onder: null };
  const delen = kop.split(/\s+\/\s+/);
  const entiteit = delen[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
  return { titel: s.slice(0, i).trim(), entiteit: entiteit || null, onder: delen.length > 1 ? delen.slice(1).join(' / ').trim() : null };
}

// Blok en kopje van één punt (los van het moment): { blok: 'werk'|'rit'|'thuis', kopje }
function indeling(p) {
  const t = String(p.titel || '');
  const g = p.groep && Object.prototype.hasOwnProperty.call(KAART_WERK, p.groep) ? KAART_WERK[p.groep] : null;
  if (g) return { blok: 'werk', kopje: g };
  const soort = entiteitSoort(p.entiteit);
  if (soort === 'ovis') return { blok: 'werk', kopje: 'ovis' };
  if (soort === 'holding') return { blok: 'werk', kopje: 'geld' };
  if (p.waar === 'thuis') return { blok: 'thuis', kopje: 'thuis' };
  if (p.waar === 'auto') return { blok: 'rit', kopje: BEL_RE.test(t) ? 'bellen' : 'route' };
  if (p.waar === 'pc' || p.waar === 'praktijk' || soort === 'werk') return { blok: 'werk', kopje: werkKopje(t) };
  if (soort === 'ghawa') return { blok: 'thuis', kopje: 'thuis' };
  if (soort === 'prive') {
    if (ROUTE_RE.test(t)) return { blok: 'rit', kopje: 'route' };
    if (BEL_RE.test(t)) return { blok: 'rit', kopje: 'bellen' };
    return { blok: 'thuis', kopje: 'thuis' };
  }
  // geen entiteit en geen werkgroep (een Todo-kaart, een vraag): onderweg alleen bij een duidelijk route-woord; verder twijfel = werk
  if (ROUTE_RE.test(t)) return { blok: 'rit', kopje: 'route' };
  return { blok: 'werk', kopje: werkKopje(t) };
}
function werkKopje(t) {
  if (GELD_RE.test(t)) return 'geld';
  if (PERS_RE.test(t)) return 'personeel';
  return 'praktijk';
}

function plusDag(ymd, n) { return new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function weekdag(ymd) { return new Date(ymd + 'T12:00:00Z').getUTCDay(); }   // 0 = zondag
const isYmd = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

// Rang voor de volgorde: verlopen, vandaag, morgen, vraag, de rest
function rang(p, vandaag) {
  const d = isYmd(p.deadline) ? p.deadline : null;
  if (d && d < vandaag) return 0;
  if (d === vandaag) return 1;
  if (d === plusDag(vandaag, 1)) return 2;
  if (p.vraag) return 3;
  return 4;
}
function vergelijk(vandaag) {
  return function (a, b) {
    const r = rang(a, vandaag) - rang(b, vandaag);
    if (r) return r;
    const da = isYmd(a.deadline) ? a.deadline : '9999', db = isYmd(b.deadline) ? b.deadline : '9999';
    if (da !== db) return da < db ? -1 : 1;
    return (Number(a.volg) || 0) - (Number(b.volg) || 0);
  };
}

// wv5489 (David 1-1-2027: "Ik zie niets wat op mij wacht, bij 'Voor jou'?"): kan hij nu iets met een open kaart, of pas op een andere plek?
// null = nu (ook: overal, telefoon, of de termijn is morgen of eerder, zoals "Eerst" hierboven); anders de plek in gewone woorden. Eén regel
// voor de knop in Agents, de stand van een klus, de Broedstoof, OVIS Code en de regel in Voor jou. ctx: { vandaag, blok, praktijkdag, opWerk }
function plekNodig(p, ctx) {
  ctx = ctx || {};
  if (!p || (isYmd(p.deadline) && isYmd(ctx.vandaag) && p.deadline <= plusDag(ctx.vandaag, 1))) return null;
  const b = ctx.blok;
  if (p.waar === 'praktijk') return ctx.opWerk || (b === 'werk' && ctx.praktijkdag) ? null : 'als je op de praktijk bent';
  if (p.waar === 'pc') return ctx.opWerk || b === 'werk' ? null : 'als je achter de pc zit';
  if (p.waar === 'auto') return b === 'rit' || b === 'weekend' ? null : 'als je bij de auto bent';
  if (p.waar === 'thuis') return b === 'thuis' || b === 'weekend' ? null : 'als je thuis bent';
  return null;
}

// Het blok van nu uit de klok (Nederlandse tijd: { dag 0–6, min }), de praktijkdag (rooster; terugval locatie werk) en de Onderweg-rit.
// Rit gaat voor alles; za/zo = weekend; ma–vr 06:00 tot 17:30 (praktijkdag) of 17:00 = werk, anders thuis.
function blokNu(o) {
  o = o || {};
  if (o.rijdt === true) return 'rit';
  if (o.dag === 0 || o.dag === 6) return 'weekend';
  const eind = o.praktijkdag ? 17 * 60 + 30 : 17 * 60;
  return Number(o.min) >= 6 * 60 && Number(o.min) < eind ? 'werk' : 'thuis';
}
function blokNaam(blok, o) {
  o = o || {};
  if (blok === 'werk') {
    if (o.praktijkdag && Number(o.min) >= 16 * 60) return 'Afsluiten' + (o.praktijk ? ' op ' + o.praktijk : '');
    return 'Werkblok' + (o.praktijkdag && o.praktijk ? ' op ' + o.praktijk : '');
  }
  if (blok === 'rit') return Number(o.min) >= 12 * 60 ? 'Rit naar huis' : 'Onderweg';
  if (blok === 'thuis') return 'Thuis';
  if (blok === 'weekend') return 'Weekend';
  return 'Alles';
}

// De hele indeling. ctx: { vandaag, blok ('werk'|'rit'|'thuis'|'weekend'|'alles') }
function indeel(punten, ctx) {
  const vandaag = ctx && isYmd(ctx.vandaag) ? ctx.vandaag : null;
  if (!vandaag) throw new Error('indeel: vandaag ontbreekt');
  const blok = ctx.blok === 'alles' || BLOKKEN.indexOf(ctx.blok) >= 0 ? ctx.blok : 'werk';
  const morgen = plusDag(vandaag, 1);
  // weekend: alles wat vóór (of op) de komende dinsdag moet, gaat mee (ontwerp § 2)
  const wd = weekdag(vandaag);
  const dinsdag = plusDag(vandaag, ((2 - wd) + 7) % 7 || 7);
  const alle = (Array.isArray(punten) ? punten : []).filter(Boolean).map(function (p, i) {
    const x = indeling(p);
    const d = isYmd(p.deadline) ? p.deadline : null;
    const mee = !!d && d <= morgen;
    return Object.assign({}, p, { volg: Number.isFinite(Number(p.volg)) ? Number(p.volg) : i, thuisblok: x.blok, soortkopje: x.kopje,
      verlopen: !!d && d < vandaag, mee: mee, kopje: mee ? 'eerst' : x.kopje, weekend: x.blok !== 'werk' || mee || (!!d && d <= dinsdag) });
  });
  const hier = function (p) {
    if (blok === 'alles') return true;
    if (p.mee) return true;
    if (blok === 'weekend') return p.weekend;
    return p.thuisblok === blok;
  };
  const sorteer = vergelijk(vandaag);
  const volgorde = KOPJE_VOLGORDE[blok === 'alles' ? 'werk' : blok];
  const opKopje = function (a, b) { return (volgorde.indexOf(a.kopje) - volgorde.indexOf(b.kopje)) || sorteer(a, b); };
  const inBlok = alle.filter(hier).sort(opKopje);
  const overig = alle.filter(function (p) { return !hier(p); }).sort(function (a, b) {
    return (BLOKKEN.indexOf(a.thuisblok) - BLOKKEN.indexOf(b.thuisblok)) || (KOPJE_VOLGORDE.werk.indexOf(a.kopje) - KOPJE_VOLGORDE.werk.indexOf(b.kopje)) || sorteer(a, b);
  });
  const ook = { werk: 0, rit: 0, thuis: 0 };
  overig.forEach(function (p) { ook[p.thuisblok]++; });
  return { blok: blok, punten: inBlok, overig: overig, ook: ook, kopjes: volgorde.map(function (k) { return { id: k, naam: KOPJES[k] }; }) };
}

// wv4835 (David 15-12-2026: "alleen echte onderweg-punten, niets dubbel, elk punt los"): hetzelfde punt uit het lijstje en uit Voor jou
// telt één keer. Dubbel = na normaliseren (kleine letters, alleen letters en cijfers) gelijk, of de ene titel is de andere plus alleen een
// staart met haakjesgroepen en/of een termijn ("Kerststukjes maken — wo 16 december (meester X) — uiterlijk 16-12" en "Kerststukjes
// maken — wo 16 december"). Geen algemene begin-vergelijking: "Bel de garage (auto A)" en "(auto B)" blijven twee (Codex MOET 1).
function dubbelNorm(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
// termijn = uiterlijk/deadline, of voor/vóór/tot met een datum of dag erachter (Codex r2: "(voor auto A)" is inhoud)
const TERMIJN = '(?:uiterlijk|deadline|(?:voor|vóór|tot)\\s+(?=\\d|(?:ma|di|wo|do|vr|za|zo)\\b|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|morgen|vandaag|overmorgen|eind|begin|medio))';
const STAART_RE = [/\s*\([^()]*\)\s*$/, /\s*\([^()]*$/, new RegExp('\\s+[—–-]\\s*' + TERMIJN + '[^()]*$', 'i'), new RegExp('\\s*\\(' + TERMIJN + '[^()]*\\)\\s*$', 'i')];
function dubbelKern(titel) {
  let t = String(titel || '').trim();
  for (let i = 0; i < 6; i++) {
    const v = t;
    STAART_RE.forEach(function (re) { t = t.replace(re, ''); });
    t = t.replace(/[\s.,;:·…—–-]+$/, '');
    if (t === v) break;
  }
  return dubbelNorm(t);
}
// meta: alleen wat zeker geen inhoud is eraf (termijnstaart, een afgekapte open haakjesgroep), gesloten haakjesgroepen blijven
function dubbelMeta(titel) {
  let t = String(titel || '').trim();
  for (let i = 0; i < 4; i++) { const v = t; t = t.replace(STAART_RE[1], '').replace(STAART_RE[2], '').replace(STAART_RE[3], '').replace(/[\s.,;:·…—–-]+$/, ''); if (t === v) break; }
  return dubbelNorm(t);
}
function dubbelSleutel(titel) { return { vol: dubbelNorm(titel), kern: dubbelKern(titel), meta: dubbelMeta(titel) }; }
function ontdubbel(punten) {
  const gezien = [];
  return (Array.isArray(punten) ? punten : []).filter(function (p) {
    const k = dubbelSleutel(p && p.titel);
    if (!k.vol) return true;
    const dubbel = gezien.some(function (g) { return g.vol === k.vol || (k.meta && k.meta === g.meta) || (k.kern && k.kern === g.vol) || (g.kern && g.kern === k.vol); });
    if (!dubbel) gezien.push(k);
    return !dubbel;
  });
}
// wv4835: de punten die in de auto voorgelezen worden: open, eigen blok rit (ophalen, langs, brengen, tanken, bellen, regelen, of kaartveld
// waar = auto), geen Ja/Nee-vraag; niet wat alleen meekomt omdat het vandaag of morgen moet. Volgorde: verlopen/vandaag eerst, dan het lijstje.
function ritPunten(punten, vandaag) {
  if (!isYmd(vandaag)) throw new Error('ritPunten: vandaag ontbreekt');
  const uit = (Array.isArray(punten) ? punten : []).filter(function (p) { return p && !p.af && !p.vraag && indeling(p).blok === 'rit'; })
    .map(function (p, i) { return Object.assign({}, p, { volg: Number.isFinite(Number(p.volg)) ? Number(p.volg) : i }); })
    .sort(vergelijk(vandaag));
  return ontdubbel(uit);
}

module.exports = { plekNodig, indeel, ritPunten, ontdubbel, dubbelSleutel, indeling, uitRegel, blokNu, blokNaam, entiteitSoort, rang, KOPJES, KOPJE_VOLGORDE, KOPJE_BLOK, BLOKKEN };
