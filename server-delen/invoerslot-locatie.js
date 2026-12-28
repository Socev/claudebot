'use strict';
// server-delen/invoerslot-locatie.js — uit server.js geknipt (regels 7432–7594 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BSN_MASKER, APP_LOCATIE_CACHE_MS, APP_LOCATIE_VERS_S, APP_OPEN_MS, APP_PLEKKEN, APP_REGISTER, APP_SLOT_VRIJ, APP_VAST_AGENDA_DICHT, appAudit, appGoedkeurderFout, appNoodLoopt, appRegister, appSbRpc, appSchrijfJson, appSessiesWeg, appStaat, appStuur, appTelegram, appWeiger, logError } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appKlok, locatieAppVraag
// ── fase 4: invoerslot op locatie (wv134; bouwplan § 4.10, § 4.11, § 6 fase 4) ──
function appPlekTekst(x) { return x && x.soort === 'vast' ? 'vaste plek ' + x.vaste_plek : 'reist mee'; }
// Keuze van de telefoon bij goedkeuren of wijzigen. Zonder soort: meereizend (zoals vóór fase 4).
function appPlekKeus(d) {
  const soort = d.soort === undefined || d.soort === null ? 'reist' : d.soort;
  if (soort === 'reist') return { soort: 'reist', vaste_plek: null };
  if (soort !== 'vast') return { fout: 'onbekende soort' };
  const plek = String(d.vaste_plek || '');
  if (!Object.prototype.hasOwnProperty.call(APP_PLEKKEN, plek)) return { fout: 'kies een vaste plek: ' + Object.keys(APP_PLEKKEN).join(', ') };
  return { soort: 'vast', vaste_plek: plek };
}
// Locatie van de databank (30 s bewaard). sinds/plek: vraagt ook of er na 'sinds' een melding kwam die NIET die plek is.
// Fout of geen antwoord = null; de aanroeper is dan dicht (fail-closed). Een fout wordt 10 s onthouden (geen stormloop).
async function appLocatie(sinds, plek) {
  const nu = Date.now(), sleutel = (sinds || '') + '|' + (plek || '');
  Object.keys(appStaat.locatie).forEach(function (k) { if (nu - appStaat.locatie[k].op > 5 * 60 * 1000) delete appStaat.locatie[k]; });
  const c = appStaat.locatie[sleutel];
  if (c && nu - c.op < (c.l ? APP_LOCATIE_CACHE_MS : 10 * 1000)) return c.l;
  let l = null;
  try {
    l = await appSbRpc('sb_app_locatie', sinds ? { p_sinds: sinds, p_plek: plek } : {});
    if (!l || typeof l !== 'object' || Array.isArray(l)) l = null;
  } catch (e) { logError('app-locatie', e); l = null; }
  appStaat.locatie[sleutel] = { op: Date.now(), l: l };
  return l;
}
// Openzetting weg (verlopen of andere plek gemeld): vers register, alleen als het nog dezelfde openzetting is.
function appOpenWeg(id, o, waarom) {
  try {
    const vers = appRegister();
    const x = vers.apparaten.find(function (y) { return y.id === id; });
    if (!x || !x.open || x.open.sinds !== o.sinds) return;
    x.open = null;
    appSchrijfJson(APP_REGISTER, vers);
    appAudit({ route: 'slot', m: '-', status: 200, apparaat: id, reden: 'openzetting weg: ' + waarom });
  } catch (e) { logError('app-register', e); }
}
// Het slot van één apparaat. Meereizend: altijd open. Vaste plek: open als de openzetting van de telefoon loopt (en sindsdien geen
// melding van een andere plek kwam), of als de laatste melding 0-20 min oud is (op 'ontvangen'), niet 'auto', en plek = de vaste plek.
// Al het andere is dicht, met de reden in gewone taal. Waar David wél is, staat er niet in (§ 4.11: alleen "op de plek / niet").
async function appSlot(a) {
  const uit = await appSlotWeeg(a);
  try { appSlotSpoor(a, uit); } catch (e) { logError('app-slot-spoor', e); }
  return uit;
}
// wv5311 (28-12-2026: David stond op Tolgaarde voor een dichte pc en er was niets van terug te vinden): de app kijkt zelf naar GET /app/slot en
// verstuurt dan niets, dus er kwam nooit een 423 in de audit. Nu één auditregel per apparaat zodra het slot dichtgaat of dicht blijft om een
// andere reden, en één als het weer opengaat; niet elke minuut. Bij dicht vraagt de pod Onderweg om een meting (proef naast Tasker; telt niet voor het slot).
function appSlotSpoor(a, uit) {
  if (!uit.vast) return;
  const spoor = appStaat.slotSpoor = appStaat.slotSpoor || {};
  const soort = uit.open ? 'open' : uit.reden.replace(/\d+/g, '#'), was = spoor[a.id];
  if (was === soort) return;
  spoor[a.id] = soort;
  if (uit.open) { if (was !== undefined) appAudit({ route: 'slot', m: '-', status: 200, apparaat: a.id, reden: 'slot weer open: ' + uit.reden }); return; }
  appAudit({ route: 'slot', m: '-', status: 423, apparaat: a.id, reden: 'slot dicht: ' + uit.reden });
  if (typeof S.locatieAppVraag === 'function') S.locatieAppVraag('slot');
}
async function appSlotWeeg(a) {
  // wv2369: agenda_knoppen = mag dit apparaat de agenda-✅/↩️ drukken (de app toont ze anders niet; schakelaar APP_VAST_AGENDA_DICHT)
  if (!a || a.soort !== 'vast') return { vast: false, open: true, agenda_knoppen: true };
  const uit = { vast: true, plek: a.vaste_plek || null, open: false, via: null, open_tot: null, reden: '', agenda_knoppen: !APP_VAST_AGENDA_DICHT };
  // wv2554: noodapparaat = open tot het einde van de noodstand, zonder telefoonsignaal (de telefoon is weg of meldt de verkeerde plek)
  let nl = null;
  try { nl = appNoodLoopt(appRegister()); } catch (e) { nl = null; }   // register onleesbaar: gewoon de regels hieronder (dicht)
  if (nl && nl.apparaat.id === a.id) {
    uit.open = true; uit.via = 'nood'; uit.open_tot = nl.nood.tot;
    uit.reden = 'noodstand (telefoon kwijt): open tot ' + S.appKlok(nl.nood.tot);
    return uit;
  }
  const naam = Object.prototype.hasOwnProperty.call(APP_PLEKKEN, a.vaste_plek) ? APP_PLEKKEN[a.vaste_plek] : null;
  if (!naam) { uit.reden = 'dit apparaat heeft geen geldige vaste plek; stel hem in op je telefoon'; return uit; }
  const o = a.open && Date.parse(a.open.tot) > Date.now() && a.open.sinds ? a.open : null;
  const l = await appLocatie(o ? o.sinds : null, o ? naam : null);
  if (o && l && l.anders_sinds === false) {
    uit.open = true; uit.via = 'open'; uit.open_tot = o.tot;
    uit.reden = 'tijdelijk opengezet vanaf je telefoon, tot ' + S.appKlok(o.tot);
    return uit;
  }
  if (o && l && l.anders_sinds === true) appOpenWeg(a.id, o, 'melding van een andere plek');
  else if (!o && a.open) appOpenWeg(a.id, a.open, 'verlopen');
  if (!l) { uit.reden = 'je locatie is nu niet te lezen, dus invoer is dicht'; return uit; }
  const leeftijd = Number(l.leeftijd_s);
  const min = Math.round(leeftijd / 60);
  if (l.toekomst === true || leeftijd < 0) uit.reden = 'je laatste locatiemelding heeft een tijd in de toekomst; dicht tot er een gewone melding is';
  else if (!l.ontvangen || l.leeftijd_s === null || !isFinite(leeftijd)) uit.reden = 'er is geen locatiemelding van je telefoon';
  else if (leeftijd > APP_LOCATIE_VERS_S) uit.reden = 'je laatste locatiemelding is ' + min + ' min oud (meer dan 20)';
  else if (!(Date.parse(l.nu) - Date.parse(l.gemeten) <= (APP_LOCATIE_VERS_S + 120) * 1000))   // review wv134 K5 (ook: tijd onleesbaar)
    uit.reden = 'je laatste locatiemeting is ' + Math.round((Date.parse(l.nu) - Date.parse(l.gemeten)) / 60000) + ' min oud (laat binnengekomen)';
  else if (l.klasse === 'auto') uit.reden = 'je bent niet op ' + a.vaste_plek + ' (laatste melding ' + min + ' min geleden)';   // § 4.11, niet 'onderweg'
  else if (l.plek === naam) { uit.open = true; uit.via = 'locatie'; uit.reden = 'je bent op ' + a.vaste_plek + ' (melding ' + min + ' min geleden)'; }
  else uit.reden = 'je bent niet op ' + a.vaste_plek + ' (laatste melding ' + min + ' min geleden)';
  return uit;
}
// Valt deze route onder het slot? Alles wat schrijft (POST) behalve APP_SLOT_VRIJ, plus downloaden (op een vaste-plek-pc landt
// een bestand in Downloads; Fable § 8g K6). Zichzelf intrekken mag altijd: dat maakt alleen dichter.
function appInvoerRoute(route, upload, d, a) {
  if (upload || route.indexOf('GET /app/bestand/') === 0 || route.indexOf('GET /app/facturen/document/') === 0) return true;   // wv833: facturen-stuk inzien = als downloaden
  if (route === 'GET /app/secondbrain') return true;   // wv832: de kaart (bestandsnamen) op een vaste plek alleen met open slot (Fable diffreview K7)
  // wv1901 (Opus-review MOET 2): de privé-Apps staan sinds wv1901 ook op een vaste plek open; hun downloads vallen daar onder het slot,
  // zoals elke download hierboven. Lezen niet (David 28-10: niets ongevraagd afschermen; een leesslot is een optie in het ontwerp).
  if (route.indexOf('GET /app/pot-afschriften/bestand/') === 0 || route.indexOf('GET /app/pot-afschriften/zak-bestand/') === 0 || route.indexOf('GET /app/mediatheek/bestand/') === 0) return true;   // wv4831: + zak-bestand
  if (route.indexOf('POST ') !== 0 || APP_SLOT_VRIJ.has(route)) return false;
  if (route === 'POST /app/apparaat/intrekken' && String(d.id || '') === a.id) return false;
  if (route === 'POST /app/concept' && !String(d.tekst == null ? '' : d.tekst).trim()) return false;   // wv159: concept wissen mag altijd
  if (route === 'POST /app/vast' && d.actie === 'los') return false;   // wv1051 (Fable diff #3): losmaken in het menu is geen invoer; vastzetten wel (onder het slot)
  if (/^POST \/app\/studio\/stop\/[a-f0-9]{16}$/.test(route)) return false;   // wv707 (Fable #8): stoppen is geen invoer
  return true;
}
// BSN-achtig: precies 9 cijfers (los of met spatie/punt/streepje ertussen) die de elfproef halen. Geen naamfilter (§ 4.11).
function appElfproef(c) {
  if (!/^\d{9}$/.test(c) || /^0+$/.test(c)) return false;
  let som = 0;
  for (let i = 0; i < 8; i++) som += Number(c[i]) * (9 - i);
  return (som - Number(c[8])) % 11 === 0;
}
// wv464: vervangt elk BSN-achtig getal door `vervang`; de rest van de tekst (ook regeleinden) blijft zoals hij was.
// Zonder treffer komt de tekst ongewijzigd terug; met treffer genormaliseerd zoals appOntmasker (onzichtbare opmaaktekens weg,
// NFKC), anders zou "111\u00ad222333" of vol-breedte "１１１…" langs het masker glippen en daarna toch als 111222333 in de beurt
// staan (Fable-diffreview wv464 #1).
function appBsnMasker(t, vervang) {
  const org = String(t == null ? '' : t), n = org.replace(/\p{Cf}/gu, '').normalize('NFKC');
  // Horizontale spaties zoals NBSP/smalle spatie/tab (komen mee bij plakken uit HIS of PDF) eerst gewoon maken (review wv134 K4);
  // teken voor teken, dus de posities in `tekst` gelden ook in `n`. Een regeleinde blijft een harde grens (twee BSN's onder
  // elkaar in een geplakte kolom; Fable-diffreview wv464 #2).
  const re = /(?<!\d)(?<!\d[ .,/-])\d(?:[ .,/-]?\d){8}(?![ .,/-]?\d)/g;
  const tekst = n.replace(/[^\S\r\n]/g, ' ');
  let m, uit = '', vanaf = 0, raak = false;
  while ((m = re.exec(tekst))) if (appElfproef(m[0].replace(/\D/g, ''))) { uit += n.slice(vanaf, m.index) + (vervang === undefined ? APP_BSN_MASKER : vervang); vanaf = m.index + m[0].length; raak = true; }
  return raak ? uit + n.slice(vanaf) : org;
}
function appBsnAchtig(t) {
  const s = String(t || '');
  return appBsnMasker(s, '\u0000') !== s;
}
async function appSlotRoute(req, res, a) {
  res._app.stil = true;   // de app vraagt dit elke minuut op een vaste-plek-apparaat
  appStuur(res, 200, Object.assign({ ok: true }, await appSlot(a)));
}
// Soort/vaste plek wijzigen: alleen vanaf de goedkeurder (telefoon), verse vingerafdruk. De telefoon zelf blijft meereizend.
function appApparaatWijzig(req, res, reg, a, s, d) {
  const f = appGoedkeurderFout(req, a, s, 'apparaten instellen');
  if (f) return appWeiger(res, 403, f[0], f[1]);
  const keus = appPlekKeus(d);
  if (keus.fout) return appWeiger(res, 400, keus.fout, 'plek-keus');
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === String(d.id || ''); });
  if (!x || !x.actief) return appWeiger(res, 404, 'onbekend apparaat', 'onbekend id');
  if (x.goedkeurder === true && keus.soort === 'vast') return appWeiger(res, 403, 'je telefoon (die nieuwe apparaten goedkeurt) blijft altijd meereizend', 'goedkeurder vast');
  if (x.soort === keus.soort && (x.vaste_plek || null) === keus.vaste_plek) return appStuur(res, 200, { ok: true, al: true });
  const van = appPlekTekst(x);
  x.soort = keus.soort; x.vaste_plek = keus.vaste_plek; x.open = null;
  x.plek_gewijzigd_op = new Date().toISOString(); x.plek_gewijzigd_door = a.id;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  if (x.id !== a.id) { appSessiesWeg(x.id); delete appStaat.uitdagingen[x.id]; }   // soortwissel: nieuwe sessie (en invoerslot) vanaf de volgende vingerafdruk
  res._app.reden = 'gewijzigd ' + x.id + ': ' + van + ' -> ' + appPlekTekst(x);
  appTelegram('Socev-app: "' + x.naam + '" is nu ' + appPlekTekst(x) + ' (was: ' + van + '), ingesteld vanaf "' + a.naam + '".' +
    (x.soort === 'vast' ? ' Invoer daar alleen als je telefoon zegt dat je op ' + x.vaste_plek + ' bent.' : ''));
  appStuur(res, 200, { ok: true, apparaat: { id: x.id, soort: x.soort, vaste_plek: x.vaste_plek } });
}
// Tijdelijk openzetten (2 u, eerder dicht bij een melding van een andere plek) of weer dichtzetten; alleen vanaf de telefoon.
async function appApparaatOpen(req, res, reg, a, s, d) {
  const f = appGoedkeurderFout(req, a, s, 'openzetten');
  if (f) return appWeiger(res, 403, f[0], f[1]);
  const actie = d.actie === 'open' || d.actie === 'dicht' ? d.actie : null;
  if (!actie) return appWeiger(res, 400, 'ongeldige actie', 'actie');
  // 'sinds' in de klok van de databank: daarmee vergelijkt sb_app_locatie 'ontvangen' (de podklok kan afwijken).
  let sinds = new Date().toISOString();
  if (actie === 'open') {
    try { const l = await appSbRpc('sb_app_locatie', {}); if (l && l.nu && isFinite(Date.parse(l.nu))) sinds = new Date(Date.parse(l.nu)).toISOString(); }
    catch (e) { logError('app-locatie', e); }
  }
  const vers = appRegister();
  const x = vers.apparaten.find(function (y) { return y.id === String(d.id || ''); });
  if (!x || !x.actief) return appWeiger(res, 404, 'onbekend apparaat', 'onbekend id');
  if (x.soort !== 'vast') return appWeiger(res, 409, 'alleen een apparaat met een vaste plek heeft een slot', 'niet vast');
  x.open = actie === 'open' ? { sinds: sinds, tot: new Date(Date.now() + APP_OPEN_MS).toISOString(), door: a.id } : null;
  try { appSchrijfJson(APP_REGISTER, vers); } catch (e) { logError('app-register', e); return appWeiger(res, 500, 'opslag', 'register niet schrijfbaar'); }
  res._app.reden = actie === 'open' ? 'opengezet ' + x.id + ' tot ' + S.appKlok(x.open.tot) : 'dichtgezet ' + x.id;
  appStuur(res, 200, { ok: true, open_tot: x.open ? x.open.tot : null, slot: await appSlot(x) });
}
  return { appApparaatOpen, appApparaatWijzig, appBsnMasker, appInvoerRoute, appPlekKeus, appPlekTekst, appSlot, appSlotRoute };
};
