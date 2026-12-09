'use strict';
// server-delen/knoppen-actielijstje-dezelfde-knoppe.js — uit server.js geknipt (regels 12423–12447 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs } = S;
// ── Knoppen bij het actielijstje (wv173; bouwplan § 4.9): dezelfde knoppen als onder het ochtendlijstje in Telegram ──
// ✅ gedaan, ⏭ volgende week, 🗑 laten vallen en ↩️ terugdraaien gaan naar de tweede ingang van *AI - Voorwerk-knoppen* (Knop (app)):
// dezelfde rij-toets, claim en schrijfstappen (Todoist, actie_state, correspondentie_state) als een tik in Telegram, en het
// Telegram-bericht wordt daar ook opnieuw getekend als er een is (wv452: sinds 13-10 gaat het lijstje alleen naar de app,
// message_id 0; Telegram met knoppen alleen nog als terugval; wv456: daarom noemen de weigerteksten hier Telegram niet meer).
// Geen eigen logica op de pod: die zoekt alleen de rij op (datum + positie;
// nonce en message_id gaan nooit naar de app) en geeft de pop-uptekst van n8n door. Sleutel: sinds wv424 een eigen
// (appKnopSleutel), in n8n alleen als sha256-vingerafdruk; daarvoor die van het Socev-schrijfluik. Sinds wv181 ook 📅 (blok): dezelfde
// Blok-tak als in Telegram (claim, één voorstel per 30 min per item; AI - Voorwerk-blok zoekt het uur). Het voorstel komt als
// agendaknop (✅/❌) in het hoofdkanaal van de app (wv325, bericht_route agenda = app; Telegram alleen als de pod het niet aanneemt);
// app en pod schrijven zelf niets in de agenda. Niet via een app-beurt + Poortwachter: Voorwerk-blok
// slaat de Poortwachter bewust over (Davids ✅ is de bevestiging) en een app-bevestiging gaf toch hooguit oranje = ✅ in Telegram.
// wv424: Knop (app) van Agenda-knoppen en Voorwerk-knoppen heeft een eigen sleutel die alleen server.js gebruikt (n8n kent de
// sha256). Daarvoor was het N8N_WEBHOOK_SOCEV_AGENDA, die elke Socev-sessie heeft voor zijn agendavoorstellen: zo'n sessie kon
// dus zelf een app-knopdruk nadoen. Bestand (0600, buiten socev-app-data), gemaakt door de machinekamer; ontbreekt het, dan
// geven de knoppen 503. Dekt niet: dezelfde uid kan het bestand lezen (zie MK_SESSIES).
const APP_KNOP_SLEUTEL_PAD = process.env.APP_KNOP_SLEUTEL_PAD || '/opt/data/.socev-geheim/knop-app.key';
function appKnopSleutel() {
  try { const k = fs.readFileSync(APP_KNOP_SLEUTEL_PAD, 'utf8').trim(); return /^[0-9a-f]{64}$/.test(k) ? k : ''; } catch (e) { return ''; }
}
const APP_VOORWERK_KNOP_WF = process.env.APP_VOORWERK_KNOP_WF || 'SLYiYwqAabFlC8H3';   // AI - Voorwerk-knoppen
// wv3698 (3C36): Later als keuze (later_morgen = volgende werkdag, later = volgende week, later_datum = d.tot, morgen t/m 90 dagen) en de
// besluitknoppen bij de 3e aanbieding (wacht_op, geef_door: 7 dagen later met een notitie). Telegram kent alleen de eerste vijf.
const APP_ACTIE_KEUZE = { gedaan: 'g', later: 'l', laten_vallen: 'w', terug: 'o', blok: 'b', later_morgen: 'm', later_datum: 'd', wacht_op: 'a', geef_door: 'p' };
const APP_ACTIES_PER_UUR = 200;   // wv3710: de weekstapel is ± 45 kaartjes in één keer (was 60)
  return { APP_ACTIES_PER_UUR, APP_ACTIE_KEUZE, APP_VOORWERK_KNOP_WF, appKnopSleutel };
};
