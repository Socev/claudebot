'use strict';
// server-delen/sleutelluik.js — uit server.js geknipt (regels 18560–18798 van 731f72b) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStaat, appStuur, appTelegram, appTeller, appVastBeheerDicht, appVersOk, appWeiger, logError, rolPrimair, sleutelBestellingen, sleutelLevHerhaal, sleutelLevNazorg, sleutelLevering, sleutelNaSchrijven, spMeta, spN8n, spN8nLijst, spN8nVeld, spRpc, spSchrijfTaak } = S;
// ── Sleutelluik (wv157, fase 6b; bouwplan § 4.9 en § 6 fase 6) ──
// David (opgave 7-10): "sleutelinvoerluik geïntegreerd" in plaats van het sleutelportaal met Olares-login + Telegram-code.
// Vervangt een BESTAANDE sleutel via dezelfde schrijfroute als het portaal (spSchrijfTaak: kluis-RPC met de portaalsleutel en
// een __vorige-kopie; n8n PATCH isPartialData + credential-test) en hetzelfde auditlog (secondbrain.sleutelportaal_log, sessie
// 'app-<apparaat>'). Alleen schrijven: GET geeft naam, waar gebruikt, klasse, laatst gewijzigd en "vervangen vóór" - nooit de
// waarde, geen masker, geen vingerafdruk. POST: verse vingerafdruk van dít apparaat (verbruikt vóór de eerste await), nooit
// vanaf een apparaat met een vaste plek (APP_BEHEER_ROUTES), alleen op de primaire kant, 10 per uur. De waarde komt niet in
// auditlog, foutlog, Telegram of antwoord. Grens: geen terugzetten (portaal). Sinds wv2481 (App Sleutelbos) ook een nieuwe kluisnaam:
// appSleutelNieuw hieronder.
const APP_SLEUTELS_PER_UUR = 10;
const APP_SLEUTEL_KLUIS_RE = /^[a-z0-9_]{3,64}$/;
const APP_SLEUTEL_N8N_RE = /^[A-Za-z0-9_-]{1,64}$/;
// Fable-review wv157 M1: sleutels waar het alarm (debug-bot), de kluistoegang, de schrijfroute of het brein zelf op draaien,
// alleen via het sleutelportaal: een typefout of gekaapte app-build zou ze anders bij de volgende herstart uitzetten.
const APP_SLEUTEL_PORTAAL_KLUIS = new Set(['supabase_service_role', 'n8n_api_key', 'telegram_debug_bot_token', 'claude_code_oauth_token', 'telegram_bot_token']);   // = SP_EIGEN + brein + hoofdbot
const APP_SLEUTEL_PORTAAL_N8N_TYPEN = new Set(['telegramApi', 'n8nApi', 'supabaseApi']);
const APP_SLEUTEL_PORTAAL_TEKST = 'alleen via het sleutelportaal: Socev draait er zelf op (alarm, kluis of brein)';
const appSleutelTekst = function (v, n) { return v == null ? null : String(v).slice(0, n); };
// wv2491 (David 5-11-2026: "een sleutel die 28-10 is vervangen en die 18-10 verloopt..?"): de afhandeling uit het register mee,
// zodat de app "verlopen" niet meer alleen op de streefdatum zet (stand in socev-app src/sleutelbos.ts). Alleen vaste vormen: datums
// JJJJ-MM-DD, afhandeling uit een vaste lijst; al het andere wordt null (een tikfout in het register maakt een sleutel nooit 'afgehandeld').
const APP_SLEUTEL_AFHANDELING = ['vervangen', 'ingetrokken', 'behouden', 'dood'];
function appSleutelStandVelden(m) {
  const dag = function (v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v ? v : null; };   // ook geen 2026-02-31 (review)
  return { vervangen_op: dag(m.vervangen_op), stand_op: dag(m.stand_op), lek_op: dag(m.lek_op),
    afhandeling: APP_SLEUTEL_AFHANDELING.indexOf(m.afhandeling) >= 0 ? m.afhandeling : null };
}
async function appSleutelLijst() {
  const meta = spMeta();
  const mk = (meta.kluis && typeof meta.kluis === 'object') ? meta.kluis : {}, mn = (meta.n8n && typeof meta.n8n === 'object') ? meta.n8n : {};
  const [kluis, n8n, gebruik] = await Promise.all([spRpc('sb_sleutelportaal_overzicht', {}), spN8nLijst(), sleutelGebruikKaart()]);
  const fouten = [], uit = [];
  if (!kluis.ok || !Array.isArray(kluis.sleutels)) fouten.push('kluis');
  else kluis.sleutels.forEach(function (x) {
    if (!x || typeof x.naam !== 'string' || /__vorige$/.test(x.naam)) return;
    const m = mk[x.naam] && typeof mk[x.naam] === 'object' ? mk[x.naam] : {};
    // Bewust een witte lijst van velden: gemaskeerd en vingerafdruk uit de RPC gaan NIET mee (opdracht: ook geen begin/eind).
    uit.push(Object.assign({ plek: 'kluis', id: x.naam, naam: x.naam, waarvoor: appSleutelTekst(m.waarvoor || x.omschrijving || '', 200), klasse: appSleutelTekst(m.klasse || '', 4),
      in_register: m.klasse !== undefined, gewijzigd: x.gewijzigd || null, vervangen_voor: appSleutelTekst(m.vervangen_voor || null, 10),
      pod_herstart: !!x.witte_lijst, let_op: appSleutelTekst(m.nazorg || null, 400),
      kan: !!(!x.geweigerd && !APP_SLEUTEL_PORTAAL_KLUIS.has(x.naam)),
      waarom_niet: x.geweigerd ? appSleutelTekst(x.geweigerd, 120) : APP_SLEUTEL_PORTAAL_KLUIS.has(x.naam) ? APP_SLEUTEL_PORTAAL_TEKST : null,
      // wv1786 (Fable-review #3): de vorige van een sleutel waar Socev zelf op draait alleen via het portaal, net als vervangen
      weg_kan: x.weg_kan === true, vorige_weg_kan: x.vorige_weg_kan === true && !APP_SLEUTEL_PORTAAL_KLUIS.has(x.naam), vorige_van: typeof x.vorige_van === 'string' ? x.vorige_van : null  }, appSleutelStandVelden(m)));
  });
  if (!n8n) fouten.push('n8n');
  else {
    const typen = Array.from(new Set(n8n.map(function (c) { return c.type; })));
    const veld = {};
    (await Promise.all(typen.map(spN8nVeld))).forEach(function (v, i) { veld[typen[i]] = v; });
    n8n.forEach(function (c) {
      const m = mn[c.naam] && typeof mn[c.naam] === 'object' ? mn[c.naam] : {};
      uit.push(Object.assign({ plek: 'n8n', id: String(c.id), naam: appSleutelTekst(c.naam, 120), type: appSleutelTekst(c.type, 60), waarvoor: appSleutelTekst(m.waarvoor || '', 200),
        klasse: appSleutelTekst(m.klasse || '', 4), in_register: m.klasse !== undefined, gewijzigd: c.gewijzigd || null,
        vervangen_voor: appSleutelTekst(m.vervangen_voor || null, 10), let_op: appSleutelTekst(m.nazorg || null, 400),
        kan: !!veld[c.type] && !APP_SLEUTEL_PORTAAL_N8N_TYPEN.has(c.type),
        waarom_niet: APP_SLEUTEL_PORTAAL_N8N_TYPEN.has(c.type) ? APP_SLEUTEL_PORTAAL_TEKST : veld[c.type] ? null : 'dit soort sleutel kan alleen in n8n zelf',
        gebruik: sleutelGebruikVan(gebruik, c.id)  }, appSleutelStandVelden(m)));
    });
  }
  // wv4172 (e): de handmatige sleutels (chart, pod-env, bij een dienst) alleen-lezen, in een eigen veld zodat een oudere app ze niet als n8n-rij tekent
  const handmatig = (Array.isArray(meta.handmatig) ? meta.handmatig : []).filter(function (h) { return h && typeof h === 'object' && typeof h.naam === 'string' && h.naam.trim(); }).slice(0, 100)
    .map(function (h) { return Object.assign({ naam: appSleutelTekst(h.naam, 120), waar: appSleutelTekst(h.plek || '', 160), waarvoor: appSleutelTekst(h.waarvoor || '', 200), klasse: appSleutelTekst(h.klasse || '', 4),
      vervangen_voor: appSleutelTekst(h.vervangen_voor || null, 10), instructie: appSleutelTekst(h.instructie || null, 400) }, appSleutelStandVelden(h)); });
  // wv4184 (2C71): open bestellingen van de machinekamer; zonder leesbare kluis geen 'bestaat' (dan null: de app kiest niets)
  const kluisNamen = fouten.indexOf('kluis') < 0 ? new Set(uit.filter(function (x) { return x.plek === 'kluis'; }).map(function (x) { return x.naam; })) : null;
  const verwacht = sleutelBestellingen(meta, kluisNamen).map(function (b) { return kluisNamen ? b : Object.assign(b, { bestaat: null }); });
  return { sleutels: uit, fouten: fouten, handmatig: handmatig, verwacht: verwacht };
}

// wv4172 (d) en (e) hieronder; (a) en (c) — register + box-rij na schrijven — staan in het sleutelportaal-blok (sleutelNaSchrijven), gedeeld met het portaal.
// (d) Per n8n-koppeling: in welke (niet-gearchiveerde) werkstromen hij zit. Alleen lezen, met de API-sleutel die de lijst al gebruikt;
// tussenopslag 1 uur in het geheugen (oude kaart meteen geven, op de achtergrond verversen); meetfout = null (de app toont dan niets).
const SLEUTEL_GEBRUIK_MS = 3600000, SLEUTEL_GEBRUIK_FOUT_MS = 300000;
const sleutelGebruik = { op: 0, kaart: null, bezig: null, fout_op: 0 };
async function sleutelGebruikMeet() {
  const per = new Map(); let cursor = null;
  for (let i = 0; i < 30; i++) {
    const r = await spN8n('GET', '/workflows?limit=100&excludePinnedData=true' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    if (r.status !== 200 || !r.json || !Array.isArray(r.json.data)) return null;
    r.json.data.forEach(function (w) {
      if (!w || w.isArchived === true) return;
      const ids = new Set();
      (Array.isArray(w.nodes) ? w.nodes : []).forEach(function (n) {
        if (n && n.credentials && typeof n.credentials === 'object') Object.keys(n.credentials).forEach(function (k) { const c = n.credentials[k]; if (c && c.id != null) ids.add(String(c.id)); });
      });
      ids.forEach(function (id) {
        const g = per.get(id) || { aantal: 0, actief: 0, namen: [] };
        g.aantal++; if (w.active === true) g.actief++;
        g.namen.push({ naam: String(w.name || '').replace(/[\r\n]+/g, ' ').slice(0, 80), actief: w.active === true });
        per.set(id, g);
      });
    });
    cursor = r.json.nextCursor; if (!cursor) return per;
  }
  return null;   // meer dan 3000 workflows: onvolledig telt niet als meting
}
async function sleutelGebruikKaart() {
  const c = sleutelGebruik, nu = Date.now();
  if (c.kaart && nu - c.op < SLEUTEL_GEBRUIK_MS) return c.kaart;
  if (!c.bezig && nu - c.fout_op >= SLEUTEL_GEBRUIK_FOUT_MS) {
    c.bezig = sleutelGebruikMeet().catch(function (e) { logError('sleutel-gebruik', e); return null; })
      .then(function (k) { if (k) { c.kaart = k; c.op = Date.now(); } else c.fout_op = Date.now(); c.bezig = null; return k; });
  }
  if (c.kaart) return c.kaart;   // verouderd maar bruikbaar; de verversing loopt op de achtergrond
  return c.bezig ? await c.bezig : null;
}
function sleutelGebruikVan(kaart, id) {
  if (!kaart) return null;
  const g = kaart.get(String(id));
  if (!g) return { aantal: 0, actief: 0, namen: [] };
  const namen = g.namen.slice().sort(function (a, b) { return (b.actief ? 1 : 0) - (a.actief ? 1 : 0) || a.naam.localeCompare(b.naam, 'nl'); }).slice(0, 8);
  return { aantal: g.aantal, actief: g.actief, namen: namen };
}
async function appSleutels(req, res, a) {
  // wv1901/wv3446: de lijst (namen, nooit waarden) op elk apparaat; vast blijft het echte soort (vervangen en weggooien zijn beheer)
  const l = await appSleutelLijst();
  try { sleutelLevHerhaal(); } catch (e) { logError('sleutel-bestel', e); }   // wv4184: een eerder mislukte afhandeling opnieuw (achtergrond)
  appStuur(res, 200, { ok: true, sleutels: l.sleutels, fouten: l.fouten, handmatig: l.handmatig, verwacht: l.verwacht, vast: appVastBeheerDicht(a), primair: rolPrimair(), per_uur: APP_SLEUTELS_PER_UUR });
}
async function appSleutelVervang(req, res, reg, a, s, d) {
  // De waarde meteen uit het verzoekobject halen; vanaf hier bestaat hij alleen in deze functie.
  const waarde = typeof d.waarde === 'string' ? d.waarde.trim() : '';
  d.waarde = undefined;
  const plek = String(d.plek || ''), id = String(d.id == null ? '' : d.id);
  if (!rolPrimair()) return appWeiger(res, 409, 'deze kant van Socev is nu passief; vervangen kan alleen op de actieve kant', 'niet primair');
  if (plek !== 'kluis' && plek !== 'n8n') return appWeiger(res, 400, 'onbekende plek', 'sleutel plek');
  if (!(plek === 'kluis' ? APP_SLEUTEL_KLUIS_RE.test(id) && !/__vorige$/.test(id) : APP_SLEUTEL_N8N_RE.test(id))) return appWeiger(res, 400, 'onbekende sleutel', 'sleutel id');
  if (waarde.length < 8 || waarde.length > 8192 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(waarde))
    return appWeiger(res, 400, 'de nieuwe waarde moet 8 tot 8192 tekens zijn, op één regel', 'sleutel waarde vorm');
  // Pas na de vormcontrole (geen vingerafdruk verspillen aan een verzoek dat toch niet mag; vgl. wv138 K2), en vóór de eerste
  // await verbruikt: één vingerafdruk = één vervanging, ook met twee tabbladen tegelijk.
  if (!appVersOk(a, s)) { res._app.reden = 'sleutel, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het vervangen met je vingerafdruk', vers_nodig: true }); }
  appStaat.tellers.sleutels = appStaat.tellers.sleutels || [];
  if (!appTeller('sleutels', APP_SLEUTELS_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak vervangen dit uur', 'grens sleutels');
  s.vers_tot = 0;
  // Welke sleutel het is, beslist de pod uit de actuele lijst (niet uit wat de browser meestuurt).
  let t = null;
  if (plek === 'kluis') {
    const k = await spRpc('sb_sleutelportaal_overzicht', {});
    if (!k.ok || !Array.isArray(k.sleutels)) return appWeiger(res, 503, 'de kluis is nu niet te lezen; er is niets gewijzigd', 'sleutel kluis lezen');
    const x = k.sleutels.find(function (y) { return y && y.naam === id; });
    if (!x) return appWeiger(res, 404, 'deze sleutel bestaat niet (meer); er is niets gewijzigd', 'sleutel onbekend');
    if (x.geweigerd) return appWeiger(res, 403, 'niet via de app: ' + String(x.geweigerd).slice(0, 120), 'sleutel geweigerd');
    if (APP_SLEUTEL_PORTAAL_KLUIS.has(x.naam)) return appWeiger(res, 403, APP_SLEUTEL_PORTAAL_TEKST, 'sleutel portaal-only');
    t = { plek: 'kluis', naam: x.naam, waarde: waarde, v: { naam: x.naam, witte_lijst: !!x.witte_lijst } };
  } else {
    const l = await spN8nLijst();
    if (!l) return appWeiger(res, 503, 'n8n is nu niet te lezen; er is niets gewijzigd', 'sleutel n8n lezen');
    const c = l.find(function (y) { return String(y.id) === id; });
    if (!c) return appWeiger(res, 404, 'deze sleutel bestaat niet (meer); er is niets gewijzigd', 'sleutel onbekend');
    const veld = await spN8nVeld(c.type);
    if (APP_SLEUTEL_PORTAAL_N8N_TYPEN.has(c.type)) return appWeiger(res, 403, APP_SLEUTEL_PORTAAL_TEKST, 'sleutel portaal-only');
    if (!veld) return appWeiger(res, 400, 'dit soort sleutel kan alleen in n8n zelf', 'sleutel n8n-type');
    t = { plek: 'n8n', naam: String(c.naam), waarde: waarde, v: { id: c.id, naam: String(c.naam), type: c.type, veld: veld } };
  }
  const u = await spSchrijfTaak('app-' + a.id.slice(0, 12), t, spMeta());
  t.waarde = undefined;
  res._app.reden = ('sleutel ' + t.plek + ' ' + t.naam + ': ' + (u.ok ? (u.actie || 'opgeslagen') : 'mislukt')).slice(0, 120);
  if (!(u.ok && u.actie === 'ongewijzigd')) {
    appTelegram('Socev-app: sleutel "' + t.naam + '" (' + (t.plek === 'kluis' ? 'Supabase-kluis' : 'n8n') + ') ' + (u.ok ? 'vervangen' : 'NIET vervangen (' + String(u.uitkomst).slice(0, 80) + ')') +
      ' vanuit de app ("' + a.naam + '"). Niet jij? /app-noodstop en meld het de machinekamer.');
  }
  if (!u.ok) return appStuur(res, 422, { ok: false, fout: String(u.uitkomst).slice(0, 200), naam: t.naam, plek: t.plek });   // geen 502: de app leest dat als 'pod weg'
  // wv4172: register + box-rij vanzelf (geen huiswerk); de knop "Vorige terugzetten" bestaat alleen in het portaal
  const nz = sleutelNaSchrijven(t, u, 'de app ("' + a.naam + '")', 'sleutelbos');
  const nazorg = nz.map(function (x) { return /Vorige terugzetten/.test(x) ? 'De vorige waarde blijft bewaard; terugzetten kan in het sleutelportaal (/sleutels) of via de machinekamer.' : String(x).slice(0, 400); });
  // wv4184 (2C71): een kaart die om deze sleutel vroeg gaat dicht en de wachtende klus gaat verder (de databank beslist)
  if (nz.levering) { const ln = sleutelLevNazorg(nz.levering, await sleutelLevering(nz.levering).catch(function (e) { logError('sleutel-bestel', e); return null; })); if (ln) nazorg.unshift(ln); }
  appStuur(res, 200, { ok: true, naam: t.naam, plek: t.plek, uitkomst: String(u.uitkomst).slice(0, 200), nazorg: nazorg });
}

// wv2481 (idee 9 meetpunt 4, App Sleutelbos; David 5-11-2026 14:32): POST /app/sleutels/nieuw { naam, waarde } — een NIEUWE kluissleutel
// aanmaken vanuit de app, zodat David voor een nieuwe sleutel niet meer via het sleutelportaal met een Telegram-code hoeft. Zelfde
// schrijfweg als het portaalveld 'kluis-nieuw' (spSchrijfTaak met nieuw: true; de kluis-RPC weigert een bestaande naam en logt in
// secondbrain.sleutelportaal_log) en dezelfde poort als vervangen: actieve kant, nooit vanaf een vaste plek (APP_BEHEER_ROUTES), verse
// vingerafdruk (verbruikt vóór de eerste await), teller sleutels. De waarde gaat nooit terug en komt niet in audit, log of Telegram.
// Alleen de kluis: n8n-credentials maak je in n8n zelf (type en velden verschillen per dienst). Een nieuwe sleutel staat niet op de
// witte lijst: de pod leest hem pas als de machinekamer hem daar zet (nazorg zegt dat).
async function appSleutelNieuw(req, res, reg, a, s, d) {
  const waarde = typeof d.waarde === 'string' ? d.waarde.trim() : '';
  d.waarde = undefined;
  const naam = typeof d.naam === 'string' ? d.naam.trim() : '';   // geen String(): ['x'] zou dan 'x' worden
  if (!rolPrimair()) return appWeiger(res, 409, 'deze kant van Socev is nu passief; een sleutel toevoegen kan alleen op de actieve kant', 'niet primair');
  if (!APP_SLEUTEL_KLUIS_RE.test(naam) || /__vorige$/.test(naam) || /^weg__/.test(naam) || /__/.test(naam))
    return appWeiger(res, 400, 'de naam mag alleen kleine letters, cijfers en _ bevatten (3 tot 64 tekens, geen dubbele _)', 'sleutel nieuw naam');
  if (waarde.length < 8 || waarde.length > 8192 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(waarde))
    return appWeiger(res, 400, 'de waarde moet 8 tot 8192 tekens zijn, op één regel', 'sleutel nieuw waarde vorm');
  if (waarde === naam) return appWeiger(res, 400, 'de waarde lijkt op de naam; plak de sleutel zelf in het waardeveld', 'sleutel nieuw waarde = naam');
  if (!appVersOk(a, s)) { res._app.reden = 'sleutel nieuw, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het toevoegen met je vingerafdruk', vers_nodig: true }); }
  appStaat.tellers.sleutels = appStaat.tellers.sleutels || [];
  if (!appTeller('sleutels', APP_SLEUTELS_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens sleutels');
  s.vers_tot = 0;
  const k = await spRpc('sb_sleutelportaal_overzicht', {});
  if (!k.ok || !Array.isArray(k.sleutels)) return appWeiger(res, 503, 'de kluis is nu niet te lezen; er is niets toegevoegd', 'sleutel nieuw kluis lezen');
  if (k.sleutels.some(function (y) { return y && y.naam === naam; }) || APP_SLEUTEL_PORTAAL_KLUIS.has(naam))
    return appWeiger(res, 409, 'deze naam bestaat al; gebruik Vervangen bij die sleutel', 'sleutel nieuw bestaat al');
  const t = { plek: 'kluis', naam: naam, nieuw: true, waarde: waarde, v: { naam: naam } };
  const u = await spSchrijfTaak('app-' + a.id.slice(0, 12), t, spMeta());
  t.waarde = undefined;
  res._app.reden = ('sleutel nieuw ' + naam + ': ' + (u.ok ? (u.actie || 'aangemaakt') : 'mislukt')).slice(0, 120);
  appTelegram('Socev-app: nieuwe kluissleutel "' + naam + '" ' + (u.ok ? 'toegevoegd' : 'NIET toegevoegd (' + String(u.uitkomst).slice(0, 80) + ')') +
    ' vanuit de app ("' + a.naam + '"). Niet jij? /app-noodstop en meld het de machinekamer.');
  // review wv2481 MOET 1: twee tabbladen tegelijk -> de kluis weigert de tweede met 'naam bestaat al'; dat is een conflict (409), geen 422
  if (!u.ok) return appStuur(res, /bestaat al/.test(String(u.uitkomst)) ? 409 : 422, { ok: false, fout: String(u.uitkomst).slice(0, 200), naam: naam });
  // wv4172: geen "laat de machinekamer hem in het register zetten" meer; de pod zet hem er zelf in en geeft de rest door (box-rij)
  const nz = sleutelNaSchrijven(t, u, 'de app ("' + a.naam + '")', 'sleutelbos');
  const nazorg = nz.map(function (x) { return String(x).slice(0, 400); });
  if (nz.levering) { const ln = sleutelLevNazorg(nz.levering, await sleutelLevering(nz.levering).catch(function (e) { logError('sleutel-bestel', e); return null; })); if (ln) nazorg.unshift(ln); }   // wv4184
  appStuur(res, 200, { ok: true, naam: naam, plek: 'kluis', uitkomst: String(u.uitkomst).slice(0, 200), nazorg: nazorg });
}

// wv1786 (Sleutelwissel 2 § C): POST /app/sleutels/weg { naam } — een proef_-rij of de vorige-kopie van een sleutel weggooien.
// Weggooien = hernoemen naar weg__<datum>__<naam> in de kluis (sb_sleutelportaal_weg; waarde ongemoeid, definitief weg na 14 dagen via
// de CISO-ronde). Zelfde poort als vervangen: actieve kant, nooit vanaf een vaste plek (APP_BEHEER_ROUTES), verse vingerafdruk (verbruikt
// vóór de eerste await), teller sleutels. Welke rij weg mag, zegt de kluis zelf (weg_kan / vorige_weg_kan), niet de browser; een gewone
// rij kan hier nooit weg (die eist een besluitkaart met Davids Ja; dat doet de machinekamer).
async function appSleutelWeg(req, res, reg, a, s, d) {
  const naam = typeof d.naam === 'string' ? d.naam : '';   // geen String(): ['x'] zou dan 'x' worden
  if (!rolPrimair()) return appWeiger(res, 409, 'deze kant van Socev is nu passief; weggooien kan alleen op de actieve kant', 'niet primair');
  if (!/^[a-z0-9_]{3,72}$/.test(naam) || /^weg__/.test(naam)) return appWeiger(res, 400, 'onbekende sleutel', 'sleutel weg id');
  if (!appVersOk(a, s)) { res._app.reden = 'sleutel weg, niet vers'; return appStuur(res, 403, { ok: false, fout: 'bevestig het weggooien met je vingerafdruk', vers_nodig: true }); }
  appStaat.tellers.sleutels = appStaat.tellers.sleutels || [];
  if (!appTeller('sleutels', APP_SLEUTELS_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens sleutels');
  s.vers_tot = 0;
  const k = await spRpc('sb_sleutelportaal_overzicht', {});
  if (!k.ok || !Array.isArray(k.sleutels)) return appWeiger(res, 503, 'de kluis is nu niet te lezen; er is niets gewijzigd', 'sleutel weg kluis lezen');
  const vorige = /__vorige$/.test(naam), basis = vorige ? naam.slice(0, -'__vorige'.length) : naam;
  const x = k.sleutels.find(function (y) { return y && y.naam === basis; });
  if (!x || !(vorige ? x.vorige_weg_kan === true : x.weg_kan === true)) return appWeiger(res, 403, 'deze sleutel kan niet vanuit de app weg; alleen een proefrij of een vorige-kopie', 'sleutel weg niet toegestaan');
  if (APP_SLEUTEL_PORTAAL_KLUIS.has(basis)) return appWeiger(res, 403, APP_SLEUTEL_PORTAAL_TEKST, 'sleutel weg portaal-only');   // Fable-review wv1786 #3
  const r = await spRpc('sb_sleutelportaal_weg', { p_sessie: 'app-' + a.id.slice(0, 12), p_naam: naam, p_vraag: null });
  res._app.reden = ('sleutel weg ' + naam + ': ' + (r.ok ? 'weggegooid' : 'mislukt')).slice(0, 120);
  appTelegram('Socev-app: kluisrij "' + naam + '" ' + (r.ok ? 'weggegooid' + (r.ook_vorige ? ' (met vorige)' : '') + ', definitief weg na ' + (r.definitief_na || '14 dagen') : 'NIET weggegooid (' + String(r.reden || 'onbekend').slice(0, 80) + ')') +
    ' vanuit de app ("' + a.naam + '"). Niet jij? /app-noodstop en meld het de machinekamer.');
  if (!r.ok) return appStuur(res, 422, { ok: false, fout: String(r.reden || 'mislukt').slice(0, 200), naam: naam });
  appStuur(res, 200, { ok: true, naam: naam, ook_vorige: r.ook_vorige === true, definitief_na: typeof r.definitief_na === 'string' ? r.definitief_na.slice(0, 10) : null,
    nazorg: ['Definitief weg vanaf ' + (r.definitief_na || 'over 14 dagen') + ' (de wekelijkse CISO-ronde ruimt op). Tot dan kan de machinekamer hem terughalen.'] });
}
  return { APP_SLEUTEL_KLUIS_RE, APP_SLEUTEL_PORTAAL_KLUIS, appSleutelNieuw, appSleutelTekst, appSleutelVervang, appSleutelWeg, appSleutels };
};
