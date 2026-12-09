'use strict';
// wv4702 (systeemreview 8-12-2026, bouwlijst A4 "seintjes", David 8-12 22:56 "Bouw, test"): minder telefoonseintjes zonder iets te verbergen.
// Alles staat meteen in de app; alleen het zoemen van de telefoon verandert. Puur (geen bestand, geen netwerk): server.js beslist hiermee.
// Gemeten 25-11 t/m 8-12: 31 seintjes per dag, 183 van de 434 een antwoord op een vraag die David op de spreekkamer-pc typte (de pc mag
// geen seintje, dus zoemde de Pixel naast het scherm waar hij al zat); 07:xx-uur vaak 2–3 seintjes binnen 15 minuten.
//
// 1. Wachtlus (antwoord op Davids eigen beurt): was David bezig toen het antwoord klaar was, dan geen seintje maar elke 30 s kijken:
//    zag hij het gesprek intussen → stil; geen invoer meer sinds 2 min (vrager op een vaste plek: 15 min, hij zit dan in consult naast
//    het scherm met het antwoord) en niet gezien → seintje; na 30 min nog bezig en niet gezien → seintje (nooit een ongezien antwoord
//    zonder seintje, Codex-review MOET 1).
// 2. Rust (berichten van bronnen en de Voor jou-momenten): geen nieuw seintje zolang het vorige bezorgde seintje (< 3 u, na de start
//    van deze pod) nog onbeantwoord op het scherm ligt: geen invoer van David en geen zichtbare app op de telefoon sinds dat seintje.
//    Storing zoemt altijd; een antwoord op zijn eigen vraag (rust: false) ook.

const WACHT_TIK_MS = 30 * 1000;
const WACHT_MAX_MS = 30 * 60 * 1000;
const STIL_REIST_MS = 2 * 60 * 1000;
const STIL_VAST_MS = 15 * 60 * 1000;
const RUST_MS = 3 * 3600 * 1000;

// o = { start, nu (ms), gezien (bool), laatsteInvoer (ms of 0), vragerVast (bool), bezigNu (bool) } → 'stil' | 'stuur' | 'wacht'
function wachtBeslis(o) {
  if (o.gezien) return 'stil';
  if (!(o.nu - o.start < WACHT_MAX_MS)) return 'stuur';
  if (o.bezigNu) return 'wacht';
  const grens = o.vragerVast ? STIL_VAST_MS : STIL_REIST_MS;
  const sinds = o.nu - (Number(o.laatsteInvoer) || 0);
  return sinds >= grens ? 'stuur' : 'wacht';
}

// o = { soort, rust (false = nooit), laatst ({op, status} uit push.json), podStart (ms), nu (ms), actiefSinds(ms) → bool } → true = overslaan
function rustOverslaan(o) {
  if (o.rust === false || o.soort === 'storing') return false;
  const l = o.laatst;
  if (!l || !(Number(l.status) >= 200 && Number(l.status) < 300)) return false;
  const op = Date.parse(l.op);
  if (!Number.isFinite(op) || !(op >= o.podStart) || !(o.nu - op < RUST_MS) || op > o.nu) return false;
  return !o.actiefSinds(op);
}

module.exports = { wachtBeslis: wachtBeslis, rustOverslaan: rustOverslaan, WACHT_TIK_MS: WACHT_TIK_MS, WACHT_MAX_MS: WACHT_MAX_MS,
  STIL_REIST_MS: STIL_REIST_MS, STIL_VAST_MS: STIL_VAST_MS, RUST_MS: RUST_MS };
