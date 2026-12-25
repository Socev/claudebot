'use strict';
// wv4120 (26-11-2026, besluitenpagina nr 407 = 3C107, David Ja 25-11 22:00): op elke storingskaart in Meldingen twee vaste regels:
// "Gevolg voor jou" (één zin per automatisering, uit deze vaste tabel, niet door een model verzonnen) en "Ingehaald" (ja met tijdstip /
// nee / hoeft niet / niet vast te stellen, deterministisch). Of David er een bericht over krijgt beslist
// storingsdienst.js (opvolging, wv4948). Ontwerp + Codex-review: mk-scripts/wv4120/ontwerp.md.
//
// Tabel per n8n-workflow-id (Stiltewachter-stroom: pijplijn_id uit stilte_state, dus dezelfde rij):
//   gevolg    één zin in gewone taal: wat David merkt als deze automatisering één keer niet doet wat hij moet doen;
//   raakt_dag true = David mist iets in zijn dag (ochtendoverzicht, bericht, concept, mail die hij leest); alleen dan kan er een bericht komen;
//   inhaal    'vanzelf'    de volgende gewone run neemt het achtergebleven werk mee (poller op wachtrij/label/sinds-laatste);
//             'hoeft-niet' er blijft niets liggen (losse vraag op het moment zelf, of een controle die de volgende keer gewoon opnieuw doet);
//             'nodig'      het werk van die run is weg tot iemand hem inhaalt.
// wv4948 (22-12-2026, David: "pas te zien krijg als het voor MIJ relevant wordt"): voor de opvolging in storingsdienst.js, alleen bij raakt_dag:
//   geduld_uur  zo lang na het eerste alarm mag het zichzelf herstellen; daarna pas één bericht (zonder: GEDULD_UUR = 4);
//   los         true = het werk van precies die run gaat verloren (een concept, een knop, een sms): een latere goede run bewijst niets;
//   doe         wat David zelf kan doen, één zin (zonder: niets, de machinekamer heeft hem op de lijst).
// Bij een stil-alarm telt raakt_david uit stilte_state (de Stiltewachter is daar de bron), niet raakt_dag hier.
// Uitbreiden = één regel; test/storing-gevolg.sh eist dat elke sleutel in werkers.js staat (actief of als overig) of als hartslag-stroom.

const GEVOLG = {
  // ── nachtwachters en ochtend: raken zijn dag ──
  FjPfBi64ND5PboBW: { naam: 'Dagelijkse briefing', raakt_dag: true, geduld_uur: 1, inhaal: 'nodig', gevolg: 'Je ochtendbericht kwam niet, of later dan normaal.' },
  '2sGqWO46keLSzNQw': { naam: 'Agenda-Wachter', raakt_dag: true, inhaal: 'nodig', gevolg: 'De nachtcontrole van je agenda (botsingen, boekingen, reistijd) ontbreekt in je ochtendoverzicht.' },
  s671dCP1OdjwzBGU: { naam: 'Correspondentie-Wachter', raakt_dag: true, inhaal: 'nodig', gevolg: 'De nachtcontrole op onbeantwoorde mails en je eigen open toezeggingen ontbreekt in je ochtendoverzicht.' },
  ExKOlDQ012gyJRuB: { naam: 'Personeels-Wachter', raakt_dag: true, inhaal: 'nodig', gevolg: 'De nachtcontrole op contracten, einddata en personeelstermijnen ontbreekt in je ochtendoverzicht.' },
  mYPR5ObQheQOcnyd: { naam: 'Actie-Bewaker', raakt_dag: true, inhaal: 'nodig', gevolg: 'De nachtcontrole op open actiepunten uit notulen en WhatsApp ontbreekt in je ochtendoverzicht.' },
  lKcF3Oxt8WVeELPJ: { naam: 'Nachtconsolidatie', raakt_dag: true, geduld_uur: 8, inhaal: 'nodig', gevolg: 'Wat je gisteren met Socev besprak, is (nog) niet vastgelegd in je Second Brain; Socev kan het vandaag vergeten zijn.' },
  // ── kanalen en concepten: hij wacht erop ──
  OfQgM9h4qGY2dFm8: { naam: 'Claude via Telegram', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Stel je vraag opnieuw in de app.', inhaal: 'nodig', gevolg: 'Een bericht van jou aan Socev via Telegram kreeg (nog) geen antwoord.' },
  ruUxLjRmYxgM8jzp: { naam: 'Mailconcept naar Gmail', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Mis je een concept, vraag het dan hier opnieuw.', inhaal: 'nodig', gevolg: 'Een mailconcept dat Socev voor je klaarzette, staat mogelijk niet in Gmail.' },
  // ── meelezen: komt later binnen ──
  am4hmDfEmCGOwCHD: { naam: 'Outlook meelezen', raakt_dag: true, geduld_uur: 6, inhaal: 'nodig', gevolg: 'Werkmail uit Outlook komt later of niet bij Socev; overzichten kunnen die mail missen.' },
  eS05MJkluKyINPls: { naam: 'Teams meelezen', raakt_dag: true, geduld_uur: 6, inhaal: 'nodig', gevolg: 'Teams-berichten komen later of niet bij Socev; overzichten kunnen die berichten missen.' },
  zbotiGO4UHG8w10j: { naam: 'Parro meelezen', raakt_dag: true, geduld_uur: 6, inhaal: 'nodig', gevolg: 'Berichten uit Parro (school) komen later of niet bij Socev.' },
  '8swfS8Km2fhuJSdT': { naam: 'Signal meelezen', raakt_dag: true, geduld_uur: 6, inhaal: 'vanzelf', gevolg: 'Nieuwe Signal-berichten komen later bij Socev; de volgende lezing (elk kwartier) haalt ze op.' },
  BIDXbs6nAN3vWLcJ: { naam: 'Second Brain - Mail Processor', raakt_dag: true, geduld_uur: 12, inhaal: 'vanzelf', gevolg: 'Nieuwe mail komt later in je Second Brain; de volgende ronde (elke 3 uur) neemt hem mee.' },
  '9tOfRu1yQeycCwrk': { naam: 'Mail volgen', raakt_dag: true, geduld_uur: 6, inhaal: 'vanzelf', gevolg: 'Een mail die je liet volgen (label Socev-volgt) wordt later opgepakt.' },
  // ── nachtextracties: later in de Second Brain ──
  DVUqVkEIt8rKPR7L: { naam: 'WhatsApp Nachtextractie', raakt_dag: false, inhaal: 'nodig', gevolg: 'De WhatsApp-berichten van gisteren staan (nog) niet in je Second Brain.' },
  agntIie8d9mqOlm6: { naam: 'WhatsApp Conversatie-consolidatie', raakt_dag: false, inhaal: 'nodig', gevolg: 'De WhatsApp-gesprekken van gisteren zijn (nog) niet bijgewerkt in je Second Brain.' },
  '5yl8k8SWT4sK4spi': { naam: 'Signal Nachtextractie', raakt_dag: false, inhaal: 'nodig', gevolg: 'De Signal-berichten van gisteren staan (nog) niet in je Second Brain.' },
  vmFrhWxNc7KrpdIL: { naam: 'Teams extractie + consolidatie', raakt_dag: false, inhaal: 'nodig', gevolg: 'De Teams-gesprekken van dit dagdeel zijn (nog) niet bijgewerkt in je Second Brain.' },
  '8o2bg3RXj6EJ02yF': { naam: 'Contacten Sync', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Een nieuw of gewijzigd contact uit Google is nog niet bekend bij Socev.' },
  MU9HdXpIpESnM7tB: { naam: 'Health-rapporten', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een gezondheidsrapport komt later of niet in je gezondheidsdossier.' },
  // ── op verzoek (luiken): er blijft niets liggen ──
  '02Jga3TIAEigwgw0': { naam: 'WhatsApp Chats Zoeken', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Een zoekvraag van Socev in je WhatsApp mislukte; dat antwoord kan onvolledig zijn geweest.' },
  GIuod668nbn9YPXI: { naam: 'WhatsApp Chat Reader', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Socev kon een WhatsApp-gesprek even niet lezen; dat antwoord kan onvolledig zijn geweest.' },
  JD0yNxPq79jXk25J: { naam: 'Agenda-Wachter API', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Socev kon je agenda even niet lezen; een antwoord of controle van dat moment kan onvolledig zijn.' },
  Bl2ZEi8H36CbSu48: { naam: 'Voorlezen', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Een audiobericht dat je vroeg, kwam niet; vraag het zo nodig opnieuw.' },
  ZmtqbIKwoKp4UTHe: { naam: 'Secret-invoerluik', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een sleutel die net is ingevoerd, is mogelijk niet opgeslagen.' },
  // ── achter de schermen: niets dat hij merkt ──
  I33oOyrHzUdK1hSM: { naam: 'CISO-bezorger', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Een beveiligingsbericht komt later in de machinekamer; aan je dag verandert niets.' },
  CH35hNIhH4aKJA4H: { naam: 'Werkvoorraad-tikker', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Klussen van de machinekamer starten later; je merkt het alleen als je op een rapport wacht.' },
  '2vnKvuZ4Cu3SEcNJ': { naam: 'Locatie (Tasker)', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Socev weet even niet waar je bent; meldingen kunnen dan op een minder handig moment komen.' },
  nDj2qyAC5hJL5eUU: { naam: 'Claude Debug via Telegram', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een bericht in het debug-kanaal op Telegram kreeg (nog) geen antwoord.' },
  pwXNABV5CYnnv0as: { naam: 'Heartbeat - proactief overdag', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Een tussentijds seintje van Socev bleef uit; de volgende ronde kijkt opnieuw.' },
  vGPtvfzNhqVDVjgX: { naam: 'n8n Git-backup', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; alleen de reservekopie van de automatiseringen van die nacht ontbreekt.' },
  fknxVgWDPcDAa4ZP: { naam: 'Site-verversing', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'socev.dev toont nog de vorige stand.' },
  '1LjJcxpO8ZJ6y6iQ': { naam: 'Ideeënmotor', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de ideeënronde van die dag valt uit.' },
  '7PzT2InwDZQo1acS': { naam: 'MrLean', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de wekelijkse lean-ronde met voorstellen schuift op.' },
  OcLEvP7xgEd9khA3: { naam: 'Research-scout', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de onderzoeksronde van die dag valt uit.' },
  Oo1wBLEJJYpua3UP: { naam: 'Bericht-foutteller', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de telling van mislukte berichten liep even niet.' },
  // ── wv4948: de overige actieve automatiseringen met een foutmelder (gemeten 22-12-2026) ──
  // knoppen, concepten en berichten: het werk van precies die run is weg als hij mislukt (los)
  LeqoYYEvJPhAKPS3: { naam: 'Agenda-knoppen', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Kijk in je agenda of de afspraak er goed in staat.', inhaal: 'nodig', gevolg: 'Een agendawijziging waarop je tikte, is mogelijk niet uitgevoerd.' },
  SLYiYwqAabFlC8H3: { naam: 'Voorwerk-knoppen', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Kijk of het punt nog op je lijst staat en tik dan opnieuw.', inhaal: 'nodig', gevolg: 'Een tik op een punt van je actielijst is mogelijk niet verwerkt.' },
  KH0DmU21dWxRy5Ma: { naam: 'Agent-rapport', raakt_dag: true, geduld_uur: 1, los: true, inhaal: 'nodig', gevolg: 'Een rapport van een achtergrondklus staat mogelijk niet in je gesprek; bij Bestanden staat het wel.' },
  '9aiWD9tXz448nS7E': { naam: 'SMS Gateway', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Verwacht je een sms-bericht, kijk dan op je telefoon.', inhaal: 'nodig', gevolg: 'Een sms die net binnenkwam of wegging, is mogelijk niet verwerkt.' },
  MiWuPjabqip7dCNo: { naam: 'Facturen-verzender', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een factuur of boekstuk ging mogelijk niet weg; Facturen meldt dat zelf aan je.' },
  '4k8ImfVcA6FC96EF': { naam: 'Mailconcept doktersmaten', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Mis je een concept, vraag het dan opnieuw.', inhaal: 'nodig', gevolg: 'Een mailconcept voor de praktijkmailbox staat er mogelijk niet.' },
  gpBkDT6SAl9TCXxM: { naam: 'Mailconcept vervangen', raakt_dag: true, geduld_uur: 1, los: true, doe: 'Lees het concept na voor je het verstuurt.', inhaal: 'nodig', gevolg: 'Een aangepast mailconcept is mogelijk niet bijgewerkt; de oude versie kan er nog staan.' },
  IXfyQbJ1eTDWQ3Qh: { naam: 'Meeleespod-seintjes', raakt_dag: true, geduld_uur: 1, los: true, inhaal: 'nodig', gevolg: 'Een seintje dat je bij Outlook, Teams of Parro opnieuw moet inloggen, kwam mogelijk niet aan.' },
  // ochtend en vaste berichten
  GYzoDYNbU70K6Xxl: { naam: 'Dagplanner', raakt_dag: true, geduld_uur: 3, inhaal: 'nodig', gevolg: 'De dagplanning ontbreekt in je ochtendbericht.' },
  '1e5YVrDUV5aOAJaf': { naam: 'Voorwerk (acties)', raakt_dag: true, geduld_uur: 2, inhaal: 'nodig', gevolg: 'Je actielijst van vandaag ontbreekt in het ochtendbericht.' },
  vzW6OWQfr8kbZdFR: { naam: 'Voorwerk (herinneringsconcepten)', raakt_dag: true, inhaal: 'nodig', gevolg: 'De herinneringsmails van vandaag staan niet klaar in je concepten.' },
  BvUvLnM1wm1ckUN6: { naam: 'Voorwerk (ochtendblok)', raakt_dag: true, geduld_uur: 3, inhaal: 'nodig', gevolg: 'Het klaargezette werk voor vandaag ontbreekt in je ochtendbericht.' },
  AJhUsI1jjHchzEYB: { naam: 'Voorwerk (vergaderbriefings)', raakt_dag: true, geduld_uur: 2, inhaal: 'nodig', gevolg: 'De voorbereiding voor een vergadering van morgen staat mogelijk niet klaar.' },
  h9fgRMuNxFEowfTQ: { naam: 'Dienstwaarschuwer', raakt_dag: true, inhaal: 'nodig', gevolg: 'Het weekbericht over je aanstaande diensten kwam niet.' },
  OQBs2wP6YugOHhQC: { naam: 'Waarnemingzoeker', raakt_dag: true, inhaal: 'nodig', gevolg: 'Het bericht over praktijken die waarneming zoeken kwam vandaag niet.' },
  a2uQmFJuV38kcwMJ: { naam: 'MailMan', raakt_dag: true, geduld_uur: 4, inhaal: 'vanzelf', gevolg: 'Nieuwe mail wordt later gelabeld en opgeruimd.' },
  // later in de Second Brain, op verzoek of achter de schermen
  vNsdkyTQIaGhU0Fj: { naam: 'Nachtelijke raw_input-verwerking', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Ingeleverde stukken worden een nacht later verwerkt.' },
  '1JUome7OI4f7tkul': { naam: 'WhatsApp Gambia Weekextractie', raakt_dag: false, inhaal: 'nodig', gevolg: 'De Gambia-berichten van deze week staan (nog) niet in je Second Brain.' },
  JG9l6rX2YTDsIKwl: { naam: 'Gambia Weekreview', raakt_dag: false, inhaal: 'nodig', gevolg: 'Het weekoverzicht Gambia van zaterdag kwam niet.' },
  nprUcZeDfbL4m6U0: { naam: 'GEZOCHT-agenda', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een GEZOCHT-regel in de praktijkagenda is mogelijk niet bijgewerkt.' },
  '3oiAigcCz6LNmeBd': { naam: 'Socev Agenda', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Een agendavoorstel van Socev kwam niet door; Socev meldt dat in het gesprek zelf.' },
  daBOTmx9VdovlvtV: { naam: 'Poortwachter', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Een agendavoorstel kon niet worden gecontroleerd en is dus niet geplaatst.' },
  z7RCo4tFgVARf3UO: { naam: 'Werkrooster Tolgaarde', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Socev kon het werkrooster even niet lezen.' },
  j9pYhfuDIZ5W4dTV: { naam: 'Promedico-agenda ontvanger', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'De stand van de praktijkagenda in Socev loopt even achter.' },
  rNAH29kzj0PxqWb9: { naam: 'Cijfermeester Bot', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'De Cijfer-Meester op Telegram gaf geen antwoord; in de app werkt hij.' },
  gxtTrqieHdEFSMmy: { naam: 'Voor jou-beheer', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'De opruimronde van Voor jou schuift op naar de volgende (ochtend of middag).' },
  xQuUyrEKLe0CsSqJ: { naam: 'Dagsamenvatting', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'De samenvatting van gisteren in de machinekamer ontbreekt.' },
  T3Dk2R7WUtoc9rKw: { naam: 'Inlogwachter (Google)', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; de controle van de Google-koppelingen loopt later.' },
  '43WqW5Y1NKy6YOw4': { naam: 'Ping (bewaking)', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; een controlepuls van de bewaking viel uit.' },
  L2ODO5KsHlwiw4x1: { naam: 'Voorwerk-blok', raakt_dag: false, inhaal: 'nodig', gevolg: 'Een onderdeel van het klaargezette werk ontbreekt.' },
  QsoEDYT0T6yra1iK: { naam: 'Injectielabel (pod)', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; een veiligheidscontrole op een stuk loopt later.' },
  '9a6vZy16RncxlQ8A': { naam: 'Injectielabel (Jev)', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; een veiligheidscontrole op een mail loopt later.' },
  '5lBV2wlD8Y1wllqo': { naam: 'Gmail-haal (teller)', raakt_dag: true, geduld_uur: 1, inhaal: 'vanzelf', gevolg: 'Socev kan even niet in je mail zoeken; het zegt dat erbij.' },
  Pxl1HeB7woGqcXzF: { naam: 'Injectie-canary', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; een proef van de veiligheidscontrole viel uit.' },
  u2XdwcstzRuzb0nC: { naam: 'OCR-gateway', raakt_dag: false, inhaal: 'nodig', gevolg: 'De tekst uit een gescand stuk is mogelijk niet uitgelezen.' },
  SubbVZFYvCRVxjKH: { naam: 'Inhaalslag', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; mislukte nachtklussen worden later ingehaald.' },
  '1w4T7mdQ1NqYSxJP': { naam: 'Keten-attest', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de controle op de nachtklussen ontbreekt vandaag.' },
  '9att2bGQ1e6TlxoB': { naam: 'MCP-gezondheidscheck', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de nachtcontrole van de koppelingen valt uit.' },
  DDk9idnKqy6fnRYv: { naam: 'Machinekamer droomronde', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; de ochtendronde van de machinekamer schuift een dag op.' },
  FyzsteLHpvRHhrdk: { naam: 'CISO-ronde', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de wekelijkse beveiligingsronde schuift op.' },
  '61aJDhDfnOccwXvA': { naam: 'Data Manager', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de weekronde schuift op.' },
  B5BlzKh4YSeT1xra: { naam: 'Design Manager', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de ronde schuift op.' },
  DdhETt7TqefoW6Xt: { naam: 'Model-manager', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de weekronde schuift op.' },
  I8Zp1BVfmcknTGmp: { naam: 'Systeemrapport', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; het wekelijkse systeemrapport schuift op.' },
  gNfADWC3tXqGpgBo: { naam: 'Tokenboekhouding', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Niets dat je merkt; de verbruiksmeting van een dag ontbreekt.' },
  sYkXgXKcZx4nDndO: { naam: 'Vault-Conciërge', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de weekronde schuift op.' },
  ZxyRaseEh3qE4iO9: { naam: 'n8n Backup', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; de reservekopie van die nacht ontbreekt.' },
  KsFUIOHcYScyCqBQ: { naam: 'n8n Backup Data Tables', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; de reservekopie van die nacht ontbreekt.' },
  W87J5NxDVGJOUagb: { naam: 'Stiltewachter', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Niets dat je merkt; de controle op stilgevallen aanvoer loopt een uur later.' },
  // ── Stiltewachter-stromen zonder n8n-workflow (pijplijn_id = hartslag-…) ──
  'hartslag-locatie': { naam: 'Locatie van je telefoon', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Socev weet even niet waar je bent; meldingen kunnen dan op een minder handig moment komen.' },
  'hartslag-bank': { naam: 'Bank-ronde', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Nieuwe banktransacties komen later in je overzichten.' },
  'hartslag-paypal': { naam: 'PayPal-ronde', raakt_dag: false, inhaal: 'vanzelf', gevolg: 'Nieuwe PayPal-betalingen komen later in je overzichten.' },
  'hartslag-harvester': { naam: 'Harvester-ronde', raakt_dag: false, inhaal: 'nodig', gevolg: 'Niets dat je merkt; de oogst van nieuwe bronnen voor de Second Brain schuift op.' },
  'hartslag-comfyui': { naam: 'Beeldmaker (ComfyUI)', raakt_dag: false, inhaal: 'hoeft-niet', gevolg: 'Studio en Imagine maken geen beelden zolang ComfyUI uit staat. Zet hem aan in de ComfyUI Launcher op Olares.' },   // wv5167
  'hartslag-syncthing': { naam: 'Syncthing', raakt_dag: true, geduld_uur: 6, inhaal: 'vanzelf', gevolg: 'Wijzigingen in je Second Brain komen later aan op de Synology en je pc\'s.' },
};

const INHAAL_REDEN = { 'hoeft-niet': 'er blijft niets liggen; de volgende keer gaat het gewoon opnieuw.' };

function regel(id) { return id && Object.prototype.hasOwnProperty.call(GEVOLG, String(id)) ? GEVOLG[String(id)] : null; }

// Gevolg voor de kaart. r = regel of null; uitgezocht = de gevolgzin van het onderzoek (storingsdienst) als die er is.
function gevolgTekst(r, uitgezocht) {
  if (r) return { tekst: r.gevolg, bron: 'vast' };
  if (uitgezocht && !/^niet vast te stellen/i.test(uitgezocht)) return { tekst: uitgezocht, bron: 'onderzoek' };
  return { tekst: 'Niet vastgelegd wat je hiervan merkt.', bron: 'onbekend' };
}

// Ingehaald, deterministisch. i = { soort: 'storing'|'stil', zelfherstel: bool, r: regel|null,
//   onderzoek: { stand: 'bewezen'|'onzeker'|'kapot'|'afwachten', afloop, afloop_op }|null, herstel: { stand: 'weer-goed'|'nog-fout'|'onbekend', op, tekst }|null }
// → { stand: 'ja'|'nee'|'hoeft-niet'|'onbekend', op: ISO|null, toelichting }
function ingehaald(i) {
  const r = i.r, o = i.onderzoek || null, h = i.herstel || null;
  const vanzelf = !!(i.zelfherstel || (r && r.inhaal === 'vanzelf'));
  // Codex MOET 1 (ontwerpreview): een stroom die weer aanlevert bewijst herstel, niet dat de gemiste aanvoer is ingehaald; dat telt
  // alleen bij een stroom die zijn achterstand zelf meeneemt (inhaal vanzelf). Een storing met bewezen afloop (ingehaald, retry gelukt,
  // ZELFHERSTEL-run) is wél bewijs.
  const stilZonderBewijs = i.soort === 'stil' && !vanzelf;
  if (o && o.stand === 'bewezen' && !stilZonderBewijs) return { stand: 'ja', op: o.afloop_op || null, toelichting: o.afloop || '' };
  if (h && h.stand === 'weer-goed' && vanzelf) return { stand: 'ja', op: h.op || null, toelichting: h.tekst || '' };
  if (r && r.inhaal === 'hoeft-niet') return { stand: 'hoeft-niet', op: null, toelichting: INHAAL_REDEN['hoeft-niet'] };
  if ((h && h.stand === 'nog-fout') || (o && o.stand === 'kapot')) return { stand: 'nee', op: null, toelichting: (o && o.stand === 'kapot' ? o.afloop : h && h.tekst) || 'het gaat nog mis.' };
  if (vanzelf) return { stand: 'nee', op: null, toelichting: 'nog niet; de volgende gewone run neemt het mee.' };
  if (o && o.stand === 'afwachten') return { stand: 'nee', op: null, toelichting: o.afloop || 'nog niet opnieuw gedraaid.' };
  if (stilZonderBewijs && ((o && o.stand === 'bewezen') || (h && h.stand === 'weer-goed')))
    return { stand: 'onbekend', op: null, toelichting: String((h && h.stand === 'weer-goed' && h.tekst) || (o && o.afloop) || 'levert weer aan.').replace(/\.?$/, '') + '; of wat in de stille tijd binnen had moeten komen alsnog binnen is, is niet te zien.' };
  return { stand: 'onbekend', op: null, toelichting: (o && o.afloop) || (h && h.tekst) || '' };
}
function ingehaaldTekst(x, klok) {
  const t = x.toelichting ? ' — ' + String(x.toelichting).replace(/^\s+/, '') : '';
  if (x.stand === 'ja') return 'Ja' + (x.op ? ', ' + klok(x.op) : '') + t;
  if (x.stand === 'hoeft-niet') return 'Hoeft niet' + t;
  if (x.stand === 'nee') return 'Nee' + t;
  return 'Niet vast te stellen' + t;
}

module.exports = { GEVOLG, regel, gevolgTekst, ingehaald, ingehaaldTekst };
