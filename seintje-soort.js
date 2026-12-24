'use strict';
// wv4121 (besluitenpagina nr 316 = 3C16, David Ja 25-11-2026 22:00): het seintje op het vergrendelscherm zegt wat voor soort het
// is, nog steeds zonder inhoud. De push zelf blijft leeg (bouwplan § 4.6); de pod onthoudt per apparaat welk soort hij net stuurde,
// en de service worker haalt dat op bij de stand die hij toch al vraagt (GET /app/seintje-stand, 4 s). Alleen een vast woord uit
// SOORTEN gaat over de lijn; de tekst bij elk woord staat in de service worker. Lukt het ophalen niet, dan de zin van vroeger.
//
// Waarom alle soorten en niet alleen het laatste: alle pushes hebben Topic socev, dus de pushdienst vervangt een nog niet
// bezorgde push door de volgende. Een vraag en daarna een rapport kunnen zo als één push binnenkomen; dan moet de service worker
// beide soorten horen, anders overschrijft het rapport de vraag alsnog.

const SOORTEN = ['betalen', 'vraag', 'storing', 'voorjou', 'machinekamer', 'antwoord'];   // wv5004: betalen = nu goedkeuren in bunq (de zin komt uit appStaat.betaalSein); wv4471: voorjou = het seintje op een vast moment   // volgorde = voorrang bij tonen
const ITEMS_MAX = 40, ITEM_MS = 72 * 3600 * 1000;   // wv5086: stukken per soort; 72 u = zo lang heeft een vraag knoppen
const BEWAAR_MS = 6 * 3600 * 1000;   // = APP_PUSH_TTL_S: langer houdt de pushdienst een seintje ook niet vast

function geldig(s) { return SOORTEN.indexOf(s) >= 0; }

// Een antwoord op Davids eigen beurt (appPushNaBeurt): machinekamer en OVIS Code = "Machinekamer klaar" (bouwwerk), een vraag
// in het hoofdkanaal = "Vraag voor je" (machinekamervragen zoemen niet, bouwplan § 7-3), al het andere = "Antwoord van Socev klaar".
function soortVanBeurt(kanaal, vraag) {
  const k = String(kanaal || '');
  const bouw = k === 'machinekamer' || /^code-/.test(k);
  if (vraag && (bouw || k === 'hoofd')) return 'vraag';   // wv5086: ook in de machinekamer: staat er een vraag met knoppen in, dan zegt het seintje dat
  return bouw ? 'machinekamer' : 'antwoord';
}

// wv5086 (David 24-12-2026): een antwoord op een knopdruk van David zelf (Ja/Nee/Anders/Gedaan) zoemt niet, tenzij er een nieuwe vraag in
// staat of er iets misging. Het antwoord staat gewoon in de app en telt daar als nieuw. o = { soort (j.app.soort), vraag, ok, uitvoer }
const MIS_RE = /⚠|❌|\bmislukt|\bmisgegaan|\b(?:ging|gaat)\b[^.\n]{0,30}\bmis\b|\bniet gelukt|\blukt(?:e)?\b[^.\n]{0,30}\bniet\b|\bkon\b[^.\n]{0,40}\bniet\b|\bniet (?:verwerkt|gestart|opgeslagen|verstuurd)\b/i;
function knopStil(o) {
  if (!o || o.soort !== 'knop' || o.vraag || o.ok === false) return false;
  const t = String(o.uitvoer || '').trim();
  return !!t && !MIS_RE.test(t.slice(0, 400));   // leeg antwoord = er ging iets mis
}

// Een bundel berichten via /bericht (berichtPushNu): rijen uit de berichtenindex ({soort, klasse, bron}). Een vraag of agendaknop
// gaat voor; een dringend bericht dat geen vraag is (de tussenregel van meldSoort: storingsalarm) of de Stiltewachter = storing.
function soortVanBerichten(kanaal, rijen) {
  const k = String(kanaal || '');
  if (k === 'machinekamer' || /^code-/.test(k)) return 'machinekamer';
  const r = (rijen || []).filter(Boolean);
  if (r.some(function (x) { return x.soort === 'vraag'; })) return k === 'hoofd' ? 'vraag' : 'antwoord';
  if (r.some(function (x) { return x.klasse === 'dringend' || x.bron === 'stiltewachter-david'; })) return 'storing';
  return 'antwoord';
}

// Vlak vóór de push: het soort onthouden (vóór de fetch, want de service worker kan de stand al vragen voordat de pushdienst
// antwoordt). Eén registratie per soort (Codex MOET 1: twintig antwoorden verdringen een vraag niet) met een oplopend volgnummer
// als cursor (Codex MOET 2: geen gelijke milliseconden). st = { n, gehaald, jongste, per: { soort: { op, n } } }; geeft st terug.
// wv4740 (K4): info = { ow, later } van een seintje uit zichzelf: het onderwerp (≤ 40, al door seintje-onderwerp.js) en het eenmalige
// Later-token. Een seintje zonder info (antwoord op Davids eigen vraag) wist het onderwerp van dat soort: dan de vaste tekst, zoals vroeger.
// wv5086: info.items = waar dit seintje over gaat: [{ id: job of bericht, v: vraag-hash, r: reden, d: doel }]. Een soort is één melding op de
// telefoon; de stukken eronder tellen op (≤ ITEMS_MAX), en de melding hoort weg als er geen enkel stuk meer openstaat. st staat in push.json
// (per apparaat, veld seintje) en overleeft dus een herstart; de Later-tokens niet (die leven in het geheugen van de pod).
function noteer(st, soort, nu, info) {
  st = st && typeof st === 'object' ? st : {};
  if (!st.per || typeof st.per !== 'object') st.per = {};
  if (typeof st.n !== 'number') st.n = 0;
  if (typeof st.gehaald !== 'number') st.gehaald = 0;
  if (geldig(soort)) {
    st.n += 1;
    const oud = st.per[soort];
    const vorige = (oud && Array.isArray(oud.items) ? oud.items : []).filter(function (x) { return x && nu - x.op < ITEM_MS; });
    const erbij = (info && Array.isArray(info.items) && info.items.length ? info.items : [{}]).map(function (x) {
      const y = { op: nu, n: st.n };   // n = het volgnummer van deze verzending
      ['id', 'v', 'r', 'd'].forEach(function (k) { if (typeof x[k] === 'string' && x[k]) y[k] = x[k].slice(0, 80); });
      return y;
    });
    st.per[soort] = { op: nu, n: st.n, items: vorige.concat(erbij).slice(-ITEMS_MAX) };
    if (info && typeof info.ow === 'string' && info.ow && info.ow.length <= 41) st.per[soort].ow = info.ow;
    if (info && typeof info.later === 'string' && /^[a-f0-9]{32}$/.test(info.later)) st.per[soort].later = info.later;
    st.jongste = soort;
  }
  return st;
}
// wv4740: onderwerp en Later-token bij de soorten die haal() teruggeeft (alleen wat er is)
function extraBij(st, soorten) {
  const ow = {}, later = {};
  (soorten || []).forEach(function (s) { const x = st && st.per && st.per[s]; if (!x) return; if (x.ow) ow[s] = x.ow; if (x.later) later[s] = x.later; });
  const uit = {};
  if (Object.keys(ow).length) uit.onderwerpen = ow;
  if (Object.keys(later).length) uit.later = later;
  return uit;
}

// wv5086: de pushdienst weigerde dit seintje (4xx/5xx): het staat niet op de telefoon, dus de stukken van deze beurt eraf.
function terug(st, soort, n) {
  const x = st && st.per && st.per[soort];
  if (!x || !Array.isArray(x.items)) return st;
  x.items = x.items.filter(function (y) { return y.n !== n; });
  if (!x.items.length) delete st.per[soort];
  else if (x.n === n) x.n = x.items.reduce(function (m, y) { return Math.max(m, y.n || 0); }, 0);   // anders telt het vorige seintje straks als nieuw
  return st;
}
// De stand van één soort: toestand(soort, item) → 'leeft' | 'klaar' (gezien of beantwoord) | 'weg' (de app op dit apparaat ruimde hem al op).
// Eén levend stuk = de melding blijft; geen enkel, en minstens één klaar = de melding hoort weg; alles weg = er staat niets meer.
function soortStand(st, soort, toestand) {
  const x = st.per[soort], l = x && Array.isArray(x.items) ? x.items : [];
  let klaar = false;
  for (let i = l.length - 1; i >= 0; i--) { const t = toestand(soort, l[i]); if (t === 'leeft') return 'leeft'; if (t === 'klaar') klaar = true; }
  return klaar ? 'klaar' : 'weg';
}
// Wat moet er van de telefoon af? dood = soorten zonder levend stuk die er nog kunnen staan en waarvoor nog geen opruim-push ging;
// levend = wat blijft; onbezorgd = er is een levend seintje dat de service worker nog niet ophaalde (de opruim-push mag dat niet verdringen).
// Betalen blijft altijd met rust (iets lezen is geen goedkeuring in bunq).
function opruim(st, toestand) {
  const uit = { dood: [], levend: [], onbezorgd: false, nrs: {} };   // nrs: het volgnummer waarop dit oordeel gaat
  if (!st || !st.per || typeof st.per !== 'object') return uit;
  SOORTEN.forEach(function (s) {
    const x = st.per[s];
    if (!x || s === 'betalen') { if (x && x.n > (st.gehaald || 0)) uit.onbezorgd = true; return; }
    const t = soortStand(st, s, toestand);
    if (t === 'leeft') { uit.levend.push(s); if (x.n > (st.gehaald || 0)) uit.onbezorgd = true; } else if (t === 'klaar' && x.pz !== x.n) { uit.dood.push(s); uit.nrs[s] = x.n; }
  });
  return uit;
}
// Alleen afvinken wat beoordeeld is: kwam er intussen een nieuw seintje van dat soort bij (hoger nummer), dan hoort dat er niet bij.
function opgeruimd(st, nrs) { Object.keys(nrs || {}).forEach(function (s) { const x = st && st.per && st.per[s]; if (x && x.n === nrs[s]) x.pz = x.n; }); return st; }
// Waar een tik op dit soort landt: het jongste stuk dat nog openstaat, anders het jongste.
function raak(st, soort, toestand) {
  const x = st && st.per && st.per[soort], l = x && Array.isArray(x.items) ? x.items : [];
  for (let i = l.length - 1; i >= 0; i--) if (toestand(soort, l[i]) === 'leeft') return l[i];
  return l.length ? l[l.length - 1] : null;
}

// De service worker vraagt de stand: alle soorten die sinds zijn vorige vraag zijn verstuurd (op voorrang, elk één keer). Niets
// nieuws (dezelfde push nog eens, of een poets-push terwijl er nog iets ongezien is) = het jongste soort met herhaal (zonder zoem).
// Niets bekend (pod herstart, alleen een proef) = lege lijst: de service worker toont dan de zin van vroeger.
// wv5086: met toestand telt alleen wat nog openstaat (een beantwoorde vraag komt nooit meer terug, ook niet als herhaling) en komt leven mee:
// alle soorten die op de telefoon mogen blijven staan. De service worker haalt de rest weg.
function haal(st, nu, toestand) {
  if (!st || !st.per || typeof st.per !== 'object') return Object.assign({ soorten: [], herhaal: false }, toestand ? { leven: [] } : {});
  const leeft = function (s) { return !toestand || s === 'betalen' || soortStand(st, s, toestand) === 'leeft'; };
  const vers = SOORTEN.filter(function (s) { const x = st.per[s]; return x && typeof x.op === 'number' && nu - x.op < BEWAAR_MS && leeft(s); });
  const nieuw = vers.filter(function (s) { return st.per[s].n > (st.gehaald || 0); });
  st.gehaald = typeof st.n === 'number' ? st.n : 0;
  if (toestand) {
    const leven = SOORTEN.filter(function (s) { return st.per[s] && leeft(s); });
    SOORTEN.forEach(function (s) { if (st.per[s] && leven.indexOf(s) < 0) st.per[s].pz = st.per[s].n; });
    // niets nieuws, maar er staat nog iets open (ook ouder dan 6 uur): dat als herhaling, voor een service worker die leven niet kent
    const nog = leven.filter(function (s) { return s !== 'betalen' || vers.indexOf(s) >= 0; }), h = !nieuw.length && nog.length > 0;
    const s = nieuw.length ? nieuw : h ? [nog.indexOf(st.jongste) >= 0 ? st.jongste : nog[0]] : [];
    return Object.assign({ soorten: s, herhaal: !!h, leven: leven }, extraBij(st, leven.concat(s)));
  }
  if (nieuw.length) return Object.assign({ soorten: nieuw, herhaal: false }, extraBij(st, nieuw));
  if (vers.indexOf(st.jongste) >= 0) return Object.assign({ soorten: [st.jongste], herhaal: true }, extraBij(st, [st.jongste]));
  return { soorten: [], herhaal: false };
}

module.exports = { SOORTEN, BEWAAR_MS, ITEM_MS, geldig, soortVanBeurt, soortVanBerichten, knopStil, noteer, terug, haal, opruim, opgeruimd, raak };
