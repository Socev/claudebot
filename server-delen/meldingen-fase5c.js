'use strict';
// server-delen/meldingen-fase5c.js — uit server.js geknipt (regels 11147–11185 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, appStaat, path } = S;
// ── fase 5c: Meldingen en seintjes (web-push) (wv100, 8-10-2026; bouwplan § 4.6 en § 4.9) ──
// Meldingen: alleen lezen, uit wat nu al als foutmelding of wachtermelding naar de debug-bot gaat én ergens bewaard
// wordt: Foutmelder en Stiltewachter (n8n Data Table ochtend_buffer, bronnen foutmelder/stiltewachter, 14 dagen), de
// stand van de Stiltewachter (Data Table stilte_state) en de externe wachter (socev-wachter /stand). Geen enkele
// Telegram-workflow gewijzigd: de pod leest die opslag met zijn n8n-API-sleutel. Elke storing in gewone taal (welke
// automatisering, wat er misging, of hij sindsdien weer goed liep); de techniek klein eronder.
// Seintjes: VAPID (ES256). De privésleutel staat in de kluis (socev_app_vapid_private, PKCS8 base64url), wordt gelezen
// via RPC sb_app_vapid_lezen (alleen service_role) en blijft in het geheugen. ZONDER inhoud: geen payload, dus geen
// versleuteling en geen abonnementssleutels op de pod; de service worker toont altijd "Socev heeft iets voor je".
// Per apparaat alleen het endpoint (vaste lijst pushdiensten); een ingetrokken apparaat krijgt niets en valt eruit.
// Wanneer: (1) een app-antwoord is klaar en de app haalt het binnen 20 s niet op (dicht of op de achtergrond);
// (2) alleen als David het per apparaat aanzet: een nieuwe storing of stilgevallen aanvoer, 07-22 u, hooguit 1 per uur.
const APP_PUSH = path.join(APP_DATA, 'push.json');                    // per apparaat: endpoint, soorten, laatste uitslag
const APP_MELD_GEZIEN = path.join(APP_DATA, 'meldingen-gezien.json'); // per apparaat: tot wanneer Meldingen gezien is
const APP_MELD_TABEL = process.env.APP_MELD_TABEL || 'LIclFLTGAaaJOx1w';     // n8n Data Table ochtend_buffer
const APP_STILTE_TABEL = process.env.APP_STILTE_TABEL || 'MF6DKIGzWVT8FAdy'; // n8n Data Table stilte_state
const APP_STILTELOG_TABEL = process.env.APP_STILTELOG_TABEL || 'e6Agcx8S6rzfXXNc'; // n8n Data Table stiltelog (stil/hersteld per stroom; wv4129)
const APP_WACHTER_URL = process.env.APP_WACHTER_URL || 'https://socev-wachter.d-schaap.workers.dev/stand';
const APP_MELD_DAGEN = 14;
// wv446 (David 12-10: "blijft er eentje als storing staan, maar dan wel met de opmerking dat er eigenlijk niets mee moet"):
// afgehandeld per kaart op de pod (niet per apparaat), een eenmalig geweigerd verzoek geen storing, en een storing die 3 dagen
// niet terugkwam terwijl de automatisering sindsdien slaagde: opgelost.
const APP_MELD_AF = path.join(APP_DATA, 'meldingen-af.json');   // per kaart: afgehandeld t/m welke melding (laatst + aantal)
const APP_MELD_WEIGER_MS = 24 * 3600 * 1000;   // geweigerd verzoek: zo lang een stille regel; zo vaak (≥ 3) binnen dit venster = storing
const APP_MELD_WEIGER_STORING = 3;
const APP_MELD_RUSTIG_MS = 3 * 86400000;       // zo lang niet teruggekomen: nakijken of hij sindsdien slaagde
const APP_MELD_CACHE_MS = 60 * 1000;
const APP_MELD_HERSTEL_MAX = 12;            // hooguit zoveel automatiseringen per verversing nakijken in n8n
const APP_PUSH_WACHT_MS = 20 * 1000;        // antwoord klaar en de app haalt het niet op: dan pas een seintje
const APP_PUSH_MELD_MS = 60 * 60 * 1000;    // meldingen: hooguit 1 seintje per uur per apparaat
const APP_PUSH_MELD_TIK_MS = 5 * 60 * 1000;
const APP_PUSH_TTL_S = 6 * 3600;
const APP_PUSH_PER_UUR = 20;                // aan/uit/soorten
const APP_PUSH_PROEF_PER_UUR = 5;
// Alleen de pushdiensten van Chrome/Android, Edge/Windows, Firefox en Safari; een ander adres neemt de pod niet aan
// (de pod doet er een POST naartoe: geen willekeurige bestemmingen).
const APP_PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^[a-z0-9-]{1,40}\.notify\.windows\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/];
appStaat.tellers.push = appStaat.tellers.push || [];
appStaat.tellers.pushproef = appStaat.tellers.pushproef || [];
  return { APP_MELD_AF, APP_MELD_CACHE_MS, APP_MELD_DAGEN, APP_MELD_GEZIEN, APP_MELD_HERSTEL_MAX, APP_MELD_RUSTIG_MS, APP_MELD_TABEL, APP_MELD_WEIGER_MS, APP_MELD_WEIGER_STORING, APP_PUSH, APP_PUSH_HOSTS, APP_PUSH_MELD_MS, APP_PUSH_MELD_TIK_MS, APP_PUSH_PER_UUR, APP_PUSH_PROEF_PER_UUR, APP_PUSH_TTL_S, APP_PUSH_WACHT_MS, APP_STILTELOG_TABEL, APP_STILTE_TABEL, APP_WACHTER_URL };
};
