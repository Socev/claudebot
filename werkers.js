'use strict';
// Ploeg-register (wv1707, OVIS M4a; ontwerplijnen § 6 en de gemeten werkerslijst van M0, bijlage "OVIS - werkerslijst (24-10-2026)").
// Eén lijst van alle werkers: agents, wachters, managers en routines, met wat vast staat (naam, soort, module, skill, sessie, model,
// hartslagcomponent, uitkomst, uitzetbaar). Wat beweegt komt er live bij: het rooster en aan/uit uit n8n (n8n blijft de bron van het
// rooster, Fable #18: hier alleen het workflow-id), de hartslag uit machinekamer.hartslag. Pod-werkers buiten n8n (triggersoort
// pod-tijdklok of pod) dragen hun rooster hier, als tekst (de klok zelf staat in server.js / sb2-nacht.js).
// Daarnaast OVERIG: de actieve n8n-workflows die geen werker zijn (kanalen, luiken, JIMMY), zodat de check sluit: elke actieve
// n8n-workflow staat óf als werker óf als overig in dit bestand; een nieuwe die er niet in staat is een bevinding (Data Manager DM12).
// Managers: de weekronde en Nu draaien blijven in managers.js (veld manager = id daar); dit register verwijst, het rooster niet dubbel.
// Een nieuwe werker = één regel hier (+ test/werkers.sh telt mee). Geen netwerk in maak/stand; alleen de CLI (ronde) leest n8n en
// Supabase met de sleutels uit de omgeving van de aanroeper. Geen sleutels of inhoud in dit bestand.
// model: 'pod-standaard' = de workflow geeft geen model mee en draait op de standaard van de pod (§ 6.2 wil het altijd ingevuld: M4b).
// wv1733 (Opus-review M4): CISO-ronde, CISO-bezorger, Keten-attest (beveiliging), Bericht-foutteller (kanaal) en Locatie (de kwartierronde
// van de Stiltewachter kent de schakelaar niet) staan op uitzetbaar false: alleen pauze met vingerafdruk.
// wv1733 (M4b, groep managers): de vijf managers zonder hartslag stempelen nu (n8n-knopen Run gelukt? + Hartslag stempel) en geven, net als
// de CISO, model claude-opus-5-6 mee in de workflow. De andere groepen volgen (box-rij machinekamer 27-10).
const fs = require('fs');
const path = require('path');

const SOORTEN = ['agent', 'wachter', 'manager', 'routine'];
const SOORT_NAAM = { agent: 'Agents', wachter: 'Wachters', manager: 'Managers', routine: 'Routines' };

// ── werkers die n8n start (gemeten 27-10-2026 18:30, 98 actieve workflows; duiding uit M0 van 24-10) ──
const N8N = [
  {"id": "n8n-mYPR5ObQheQOcnyd", "naam": "Actie-Bewaker", "soort": "wachter", "n8n": "mYPR5ObQheQOcnyd", "sessie": "actie-bewaker", "skill": "actie-bewaker", "model": "claude-sonnet-5-6", "hartslag": ["wachter-actie"], "uitkomst": "ochtend_buffer + Bericht aan David (hoofd)"},
  {"id": "n8n-2sGqWO46keLSzNQw", "naam": "Agenda-Wachter", "soort": "wachter", "n8n": "2sGqWO46keLSzNQw", "sessie": "agenda-wachter", "skill": "agenda-wachter", "model": "claude-sonnet-5-6", "hartslag": ["wachter-agenda"], "uitkomst": "ochtend_buffer + Bericht aan David (hoofd)"},
  {"id": "n8n-J3JXCQYONcio5CtV", "naam": "Bank-ronde", "soort": "routine", "module": "financien", "n8n": "J3JXCQYONcio5CtV", "model": "geen", "hartslag": ["bank-ronde", "paypal-ronde"], "uitkomst": "Bericht aan David (hoofd) alleen bij nieuws/fout"},
  {"id": "n8n-Oo1wBLEJJYpua3UP", "naam": "Bericht-foutteller", "soort": "routine", "n8n": "Oo1wBLEJJYpua3UP", "model": "geen", "hartslag": [], "uitkomst": "Telegram", "uitzetbaar": false},
  {"id": "n8n-I33oOyrHzUdK1hSM", "naam": "CISO-bezorger", "soort": "routine", "n8n": "I33oOyrHzUdK1hSM", "model": "geen", "hartslag": ["ciso_bezorger"], "uitkomst": "Bericht aan David (machinekamer)", "uitzetbaar": false},
  {"id": "n8n-FyzsteLHpvRHhrdk", "naam": "CISO-ronde", "soort": "manager", "n8n": "FyzsteLHpvRHhrdk", "sessie": "ciso", "skill": "ciso", "model": "claude-opus-5-6", "hartslag": ["ciso"], "uitkomst": "box + Bericht aan David (machinekamer)", "manager": "ciso", "uitzetbaar": false},
  {"id": "n8n-8o2bg3RXj6EJ02yF", "naam": "Contacten Sync (Google → Supabase)", "soort": "routine", "n8n": "8o2bg3RXj6EJ02yF", "model": "geen", "hartslag": [], "uitkomst": "Supabase secondbrain.contacten"},
  {"id": "n8n-s671dCP1OdjwzBGU", "naam": "Correspondentie-Wachter", "soort": "wachter", "n8n": "s671dCP1OdjwzBGU", "sessie": "correspondentie-wachter", "skill": "correspondentie-wachter", "model": "claude-sonnet-5-6", "hartslag": ["wachter-correspondentie"], "uitkomst": "ochtend_buffer + Bericht aan David (hoofd)"},
  {"id": "n8n-xQuUyrEKLe0CsSqJ", "naam": "Dagsamenvatting", "soort": "wachter", "n8n": "xQuUyrEKLe0CsSqJ", "sessie": "dagsamenvatting", "model": "claude-sonnet-5-6", "hartslag": [], "uitkomst": "Bericht aan David (machinekamer)"},
  {"id": "n8n-61aJDhDfnOccwXvA", "naam": "Data Manager", "soort": "manager", "n8n": "61aJDhDfnOccwXvA", "sessie": "data-manager", "skill": "data-manager", "model": "claude-sonnet-5-6", "hartslag": ["data_manager"], "uitkomst": "box + ≤ 1 kaart + Bericht (machinekamer)", "manager": "data"},
  {"id": "n8n-B5BlzKh4YSeT1xra", "naam": "Design Manager", "soort": "manager", "n8n": "B5BlzKh4YSeT1xra", "sessie": "design-manager", "skill": "design-manager", "model": "claude-sonnet-5-6", "hartslag": ["design_manager"], "uitkomst": "box + ≤ 1 kaart + Bericht (machinekamer)", "manager": "design"},
  {"id": "n8n-me0Tg5w9EeaPL3Bo", "naam": "Facturen-ronde", "soort": "routine", "module": "facturen", "n8n": "me0Tg5w9EeaPL3Bo", "model": "geen", "hartslag": [], "uitkomst": "Facturen-app (pod)"},
  {"id": "n8n-JG9l6rX2YTDsIKwl", "naam": "Gambia Weekreview", "soort": "wachter", "n8n": "JG9l6rX2YTDsIKwl", "sessie": "hoofd", "skill": "gambia-weekreview", "model": "pod-standaard", "hartslag": [], "uitkomst": "Bericht aan David (hoofd)"},
  {"id": "n8n-WAMA9vIEgWs6dpqp", "naam": "Nieuwsbrief-bloemlezing", "soort": "routine", "module": "intake", "n8n": "WAMA9vIEgWs6dpqp", "model": "claude-sonnet-5-6", "hartslag": ["nieuwsbrief-bloemlezing"], "uitkomst": "Bericht aan David (hoofd, door de pod); machinekamer alleen bij een fout"},
  {"id": "n8n-Em9VynFMj1RpmZMJ", "naam": "Harvester-ronde", "soort": "routine", "module": "harvester", "n8n": "Em9VynFMj1RpmZMJ", "model": "claude-sonnet-5-6", "hartslag": ["harvester-ronde"], "uitkomst": "Bericht aan David (machinekamer)"},
  {"id": "n8n-MU9HdXpIpESnM7tB", "naam": "Health-rapporten", "soort": "routine", "module": "gezondheid", "n8n": "MU9HdXpIpESnM7tB", "model": "geen", "hartslag": [], "uitkomst": "health-pod"},
  {"id": "n8n-1LjJcxpO8ZJ6y6iQ", "naam": "Ideeënmotor", "soort": "manager", "n8n": "1LjJcxpO8ZJ6y6iQ", "sessie": "ideeenmotor", "model": "claude-opus-5-6", "hartslag": ["ideeenmotor"], "uitkomst": "werkvoorraad + Bericht aan David (machinekamer)"},
  {"id": "n8n-1w4T7mdQ1NqYSxJP", "naam": "Keten-attest", "soort": "manager", "n8n": "1w4T7mdQ1NqYSxJP", "sessie": "keten-attest", "model": "pod-standaard", "hartslag": ["ciso_dag", "olares_login"], "uitkomst": "hartslag + n8n-datatabel", "uitzetbaar": false},
  {"id": "n8n-2vnKvuZ4Cu3SEcNJ", "naam": "Locatie (Tasker)", "soort": "routine", "n8n": "2vnKvuZ4Cu3SEcNJ", "model": "geen", "hartslag": ["locatie"], "uitkomst": "Supabase locatie", "uitzetbaar": false},
  {"id": "n8n-DDk9idnKqy6fnRYv", "naam": "Machinekamer droomronde", "soort": "manager", "n8n": "DDk9idnKqy6fnRYv", "sessie": "telegram-debug", "model": "pod-standaard", "hartslag": ["droomronde"], "uitkomst": "Bericht aan David (machinekamer)"},
  {"id": "n8n-9tOfRu1yQeycCwrk", "naam": "Mail volgen", "soort": "wachter", "n8n": "9tOfRu1yQeycCwrk", "sessie": "hoofd", "skill": "achtergrondagent", "model": "pod-standaard", "hartslag": [], "uitkomst": "label Socev-volgt + achtergrondagent (mailconcept)"},
  {"id": "n8n-9att2bGQ1e6TlxoB", "naam": "MCP-gezondheidscheck", "soort": "manager", "n8n": "9att2bGQ1e6TlxoB", "sessie": "mcp-check", "model": "claude-opus-5-6", "hartslag": ["mcp_check"], "uitkomst": "n8n-datatabel"},
  {"id": "n8n-ZxyRaseEh3qE4iO9", "naam": "n8n Backup (nachtelijk)", "soort": "routine", "n8n": "ZxyRaseEh3qE4iO9", "model": "geen", "hartslag": [], "uitkomst": "back-up", "uitzetbaar": false},
  {"id": "n8n-KsFUIOHcYScyCqBQ", "naam": "n8n Backup Data Tables (nachtelijk)", "soort": "routine", "n8n": "KsFUIOHcYScyCqBQ", "model": "geen", "hartslag": [], "uitkomst": "back-up", "uitzetbaar": false},
  {"id": "n8n-vGPtvfzNhqVDVjgX", "naam": "n8n Git-backup (nachtelijk)", "soort": "routine", "n8n": "vGPtvfzNhqVDVjgX", "sessie": "n8n-git-backup", "model": "pod-standaard", "hartslag": [], "uitkomst": "git", "uitzetbaar": false},
  {"id": "n8n-am4hmDfEmCGOwCHD", "naam": "Outlook meelezen", "soort": "routine", "n8n": "am4hmDfEmCGOwCHD", "model": "claude-sonnet-5-6", "hartslag": ["outlook"], "uitkomst": "Supabase mail_register + Bericht (machinekamer)"},
  {"id": "n8n-zbotiGO4UHG8w10j", "naam": "Parro meelezen", "soort": "routine", "n8n": "zbotiGO4UHG8w10j", "sessie": "parro", "model": "pod-standaard", "hartslag": ["parro"], "uitkomst": "Bericht aan David (hoofd/machinekamer)"},
  {"id": "n8n-ExKOlDQ012gyJRuB", "naam": "Personeels-Wachter", "soort": "wachter", "n8n": "ExKOlDQ012gyJRuB", "sessie": "personeels-wachter", "skill": "personeels-wachter", "model": "claude-sonnet-5-6", "hartslag": ["wachter-personeel"], "uitkomst": "ochtend_buffer + meldingenbestand"},
  {"id": "n8n-8cvqdjorQoOYFcrF", "naam": "Quotumalarm (weeklimiet Claude)", "soort": "routine", "n8n": "8cvqdjorQoOYFcrF", "model": "geen", "hartslag": [], "uitkomst": "Bericht aan David (machinekamer)"},
  {"id": "n8n-OcLEvP7xgEd9khA3", "naam": "Research-scout", "soort": "manager", "n8n": "OcLEvP7xgEd9khA3", "sessie": "research-scout", "model": "claude-opus-5-6", "hartslag": ["research_scout"], "uitkomst": "Bericht aan David (machinekamer)"},
  {"id": "n8n-BIDXbs6nAN3vWLcJ", "naam": "Second Brain - Mail Processor", "soort": "routine", "module": "intake", "n8n": "BIDXbs6nAN3vWLcJ", "sessie": "hoofd", "model": "claude-sonnet-5-6", "hartslag": [], "uitkomst": "raw_input in de vault + mail_verwerkt"},
  {"id": "n8n-8swfS8Km2fhuJSdT", "naam": "Signal meelezen", "soort": "routine", "n8n": "8swfS8Km2fhuJSdT", "model": "geen", "hartslag": ["signal"], "uitkomst": "Supabase signal_* + Bericht (machinekamer)"},   // wv4617: signal_registreer stempelt 'signal' per kwartierrun (wv4540),
  {"id": "n8n-5yl8k8SWT4sK4spi", "naam": "Signal Nachtextractie", "soort": "wachter", "n8n": "5yl8k8SWT4sK4spi", "sessie": "signal", "model": "pod-standaard", "hartslag": [], "uitkomst": "vault + Bericht (hoofd/machinekamer)"},
  {"id": "n8n-fknxVgWDPcDAa4ZP", "naam": "Site-verversing", "soort": "routine", "n8n": "fknxVgWDPcDAa4ZP", "sessie": "site-verversing", "model": "pod-standaard", "hartslag": [], "uitkomst": "socev.dev"},
  {"id": "n8n-9aiWD9tXz448nS7E", "naam": "SMS Gateway", "soort": "routine", "n8n": "9aiWD9tXz448nS7E", "model": "geen", "hartslag": ["sms_aanvoer"], "uitkomst": "n8n-datatabel sms_inbox"},
  {"id": "n8n-W87J5NxDVGJOUagb", "naam": "Stiltewachter", "soort": "routine", "n8n": "W87J5NxDVGJOUagb", "model": "geen", "hartslag": ["stiltewachter"], "uitkomst": "Bericht aan David (hoofd/machinekamer)", "uitzetbaar": false},
  {"id": "n8n-I8Zp1BVfmcknTGmp", "naam": "Systeemrapport", "soort": "manager", "n8n": "I8Zp1BVfmcknTGmp", "sessie": "structuur-wachter", "skill": "systeemrapport", "model": "claude-opus-5-6", "hartslag": ["systeemrapport"], "uitkomst": "socev.dev + meldingenbestand"},
  {"id": "n8n-vmFrhWxNc7KrpdIL", "naam": "Teams extractie + consolidatie", "soort": "wachter", "n8n": "vmFrhWxNc7KrpdIL", "sessie": "hoofd", "skill": "teams-conversatie-consolidatie", "model": "pod-standaard", "hartslag": [], "uitkomst": "vault + Bericht (hoofd)"},
  {"id": "n8n-eS05MJkluKyINPls", "naam": "Teams meelezen", "soort": "routine", "n8n": "eS05MJkluKyINPls", "model": "claude-sonnet-5-6", "hartslag": ["teams"], "uitkomst": "Supabase teams_berichten + Bericht (machinekamer)"},
  {"id": "n8n-gNfADWC3tXqGpgBo", "naam": "Tokenboekhouding (nachtelijk)", "soort": "routine", "n8n": "gNfADWC3tXqGpgBo", "sessie": "tokenmeting", "model": "pod-standaard", "hartslag": [], "uitkomst": "n8n-datatabel"},
  {"id": "n8n-fyOInqi5keQTUG5Y", "naam": "UI Manager", "soort": "manager", "n8n": "fyOInqi5keQTUG5Y", "sessie": "ui-manager", "skill": "ui-manager", "model": "claude-sonnet-5-6", "hartslag": ["ui_manager"], "uitkomst": "box + ≤ 1 kaart + Bericht (machinekamer)", "manager": "ui", "bewust_uit": true},
  // wv4416 (DM12): UI Manager uit sinds 28-11 (deel van de Design Manager-ronde); de schaduw-heartbeat is tijdelijk (parallelweek wv3904,
  // 25-11 t/m 1-12) en hoort daarna uit: bewust_uit geeft alleen een bevinding als hij uit staat, dus nu en straks stil.
  {"id": "n8n-EglnMrMfAhjpveAQ", "naam": "Heartbeat - schaduw 08:00 (parallelweek wv3904, tijdelijk)", "soort": "wachter", "n8n": "EglnMrMfAhjpveAQ", "sessie": "heartbeat-schaduw", "model": "pod-standaard", "hartslag": [], "uitkomst": "alleen Data Table heartbeat_schaduw (niets naar David)", "bewust_uit": true},
  // wv4641: Model-manager (do 10:00) — pod-ronde zonder taalmodel; oordeel in de afwerkrij op Sonnet. Geen managerkaart in de app (fase 1).
  {"id": "n8n-DdhETt7TqefoW6Xt", "naam": "Model-manager", "soort": "manager", "n8n": "DdhETt7TqefoW6Xt", "sessie": "model-manager", "model": "claude-sonnet-5-6", "hartslag": ["model_manager"], "uitkomst": "box + register (00_Systeem/Modellen) + ≤ 1 kaart"},
  {"id": "n8n-7PzT2InwDZQo1acS", "naam": "MrLean", "soort": "manager", "n8n": "7PzT2InwDZQo1acS", "sessie": "mrlean", "skill": "mrlean", "model": "claude-sonnet-5-6", "hartslag": ["mrlean"], "uitkomst": "box + Voor jou-kaarten (voorstellen) + Bericht (machinekamer)", "manager": "mrlean"},
  {"id": "n8n-sYkXgXKcZx4nDndO", "naam": "Vault-Conciërge", "soort": "manager", "n8n": "sYkXgXKcZx4nDndO", "sessie": "vault-concierge", "skill": "vault-concierge", "model": "claude-opus-5-6", "hartslag": ["vault_concierge"], "uitkomst": "meldingenbestand + zondagsbriefing"},
  {"id": "n8n-gxtTrqieHdEFSMmy", "naam": "Voor jou-beheer", "soort": "wachter", "n8n": "gxtTrqieHdEFSMmy", "sessie": "voor-jou", "skill": "voor-jou-beheer", "model": "claude-sonnet-5-6", "hartslag": ["voor_jou"], "uitkomst": "Voor jou + Bericht (machinekamer)"},
  {"id": "n8n-1e5YVrDUV5aOAJaf", "naam": "Voorwerk (acties in porties)", "soort": "wachter", "n8n": "1e5YVrDUV5aOAJaf", "model": "geen", "hartslag": ["voorwerk_acties"], "uitkomst": "Telegram + Bericht (hoofd/machinekamer)"},
  {"id": "n8n-vzW6OWQfr8kbZdFR", "naam": "Voorwerk (herinneringsconcepten)", "soort": "wachter", "n8n": "vzW6OWQfr8kbZdFR", "sessie": "voorwerk-herinnering", "model": "pod-standaard", "hartslag": ["voorwerk_mail"], "uitkomst": "Voor jou-kaarten + Bericht (machinekamer)"},
  {"id": "n8n-BvUvLnM1wm1ckUN6", "naam": "Voorwerk (ochtendblok)", "soort": "wachter", "n8n": "BvUvLnM1wm1ckUN6", "sessie": "voorwerk-ochtend", "model": "pod-standaard", "hartslag": ["voorwerk_ochtend"], "uitkomst": "Bericht (machinekamer)"},
  {"id": "n8n-AJhUsI1jjHchzEYB", "naam": "Voorwerk (vergaderbriefings)", "soort": "wachter", "n8n": "AJhUsI1jjHchzEYB", "sessie": "voorwerk", "model": "pod-standaard", "hartslag": ["voorwerk"], "uitkomst": "Bericht (hoofd/machinekamer)"},
  {"id": "n8n-CH35hNIhH4aKJA4H", "naam": "Werkvoorraad-tikker", "soort": "routine", "n8n": "CH35hNIhH4aKJA4H", "sessie": "werkvoorraad-box", "model": "pod-standaard", "hartslag": ["werkvoorraad"], "uitkomst": "start agents + Bericht (machinekamer)", "uitzetbaar": false},
  {"id": "n8n-agntIie8d9mqOlm6", "naam": "WhatsApp Conversatie-consolidatie", "soort": "wachter", "n8n": "agntIie8d9mqOlm6", "sessie": "hoofd", "skill": "whatsapp-conversatie-consolidatie", "model": "pod-standaard", "hartslag": [], "uitkomst": "vault + Bericht (machinekamer)"},
  {"id": "n8n-1JUome7OI4f7tkul", "naam": "WhatsApp Gambia Weekextractie", "soort": "routine", "n8n": "1JUome7OI4f7tkul", "model": "gpt-transcribe", "hartslag": [], "uitkomst": "vault-dumps (Gambia)"},
  {"id": "n8n-DVUqVkEIt8rKPR7L", "naam": "WhatsApp Nachtextractie", "soort": "routine", "n8n": "DVUqVkEIt8rKPR7L", "model": "gpt-transcribe", "hartslag": [], "uitkomst": "vault-dumps"},
  {"id": "n8n-FjPfBi64ND5PboBW", "naam": "Dagelijkse briefing", "soort": "wachter", "n8n": "FjPfBi64ND5PboBW", "sessie": "hoofd", "model": "pod-standaard", "hartslag": [], "uitkomst": "Bericht aan David (hoofd) + audio"},
  {"id": "n8n-GYzoDYNbU70K6Xxl", "naam": "Dagplanner - proactieve dagstart", "soort": "wachter", "n8n": "GYzoDYNbU70K6Xxl", "sessie": "hoofd", "model": "pod-standaard", "hartslag": [], "uitkomst": "hoofdsessie (stuurbestand)"},
  {"id": "n8n-h9fgRMuNxFEowfTQ", "naam": "Dienstwaarschuwer", "soort": "routine", "n8n": "h9fgRMuNxFEowfTQ", "model": "geen", "hartslag": [], "uitkomst": "Bericht aan David (hoofd)"},
  {"id": "n8n-scxWN2NUtsDRVdIb", "naam": "FV2 - 2 Extractie (elke 30 min, :15/:45)", "soort": "routine", "module": "facturen", "n8n": "scxWN2NUtsDRVdIb", "model": "lokaal", "hartslag": [], "uitkomst": "Supabase fv", "bewust_uit": true},
  {"id": "n8n-NriiDaTuwS0xlDWS", "naam": "FV2 - Hulp - Waarneemdiensten iCal (1e van de maand 05:30)", "soort": "routine", "module": "facturen", "n8n": "NriiDaTuwS0xlDWS", "model": "geen", "hartslag": [], "uitkomst": "Supabase fv", "bewust_uit": true},
  {"id": "n8n-pwXNABV5CYnnv0as", "naam": "Heartbeat - proactief overdag", "soort": "wachter", "n8n": "pwXNABV5CYnnv0as", "sessie": "hoofd", "model": "pod-standaard", "hartslag": [], "uitkomst": "Bericht aan David (hoofd)"},
  {"id": "n8n-lKcF3Oxt8WVeELPJ", "naam": "Nachtconsolidatie - dromen (03:00)", "soort": "wachter", "n8n": "lKcF3Oxt8WVeELPJ", "sessie": "hoofd", "skill": "nachtconsolidatie", "model": "pod-standaard", "hartslag": [], "uitkomst": "vault (actueel, logboek, deadlines)"},
  {"id": "n8n-vNsdkyTQIaGhU0Fj", "naam": "Nachtelijke raw_input-verwerking", "soort": "wachter", "n8n": "vNsdkyTQIaGhU0Fj", "sessie": "hoofd", "skill": "second-brain-verwerk-raw-input", "model": "pod-standaard", "hartslag": [], "uitkomst": "vault + Bericht (hoofd/machinekamer)"},
  // wv2177 (Data Manager DM12, 1-11-2026): actief in n8n, nog niet in het register
  {"id": "n8n-a2uQmFJuV38kcwMJ", "naam": "MailMan", "soort": "routine", "module": "intake", "n8n": "a2uQmFJuV38kcwMJ", "model": "Jev (lokaal)", "hartslag": [], "uitkomst": "labels in Davids privé-Gmail + verkoopfacturen Doktersmaten naar Exact (grondwet 1 en 7)"},
  {"id": "n8n-IXfyQbJ1eTDWQ3Qh", "naam": "Meeleespod-seintjes", "soort": "routine", "n8n": "IXfyQbJ1eTDWQ3Qh", "model": "geen", "hartslag": [], "uitkomst": "Bericht aan David (app) bij een verlopen login of inlogvenster van de meelezers"},
  // wv2721 (Data Manager DM12, 8-11-2026): actief in n8n sinds 5-11 (wv2486), nog niet in het register
  {"id": "n8n-nprUcZeDfbL4m6U0", "naam": "GEZOCHT-agenda", "soort": "routine", "module": "facturen", "n8n": "nprUcZeDfbL4m6U0", "model": "geen", "hartslag": [], "uitkomst": "hele-dag-item GEZOCHT in de GEZOCHT-agenda's van Tolgaarde en Groenhouten op een vinkje in DocPlan › Bezetting (grondwet 1 en 7)"},
  {"id": "n8n-OQBs2wP6YugOHhQC", "naam": "Waarnemingzoeker", "soort": "routine", "n8n": "OQBs2wP6YugOHhQC", "model": "geen", "hartslag": [], "uitkomst": "Bericht aan David (hoofd)"},
  // wv3190 (Data Manager DM12, 16-11-2026): actief in n8n, nog niet in het register (Inlogwachter sinds 8-11, wv2786; Inhaalslag sinds 16-11, wv3169)
  {"id": "n8n-T3Dk2R7WUtoc9rKw", "naam": "Inlogwachter (Google)", "soort": "routine", "n8n": "T3Dk2R7WUtoc9rKw", "model": "geen", "hartslag": [], "uitkomst": "meting per Google-credential naar de pod (POST /inlog-meting → /health inlog_koppelingen); box-rij + bericht aan David bij een geweigerde inlog"},
  {"id": "n8n-SubbVZFYvCRVxjKH", "naam": "Inhaalslag (nachtklussen na een databankstoring)", "soort": "routine", "n8n": "SubbVZFYvCRVxjKH", "model": "geen", "hartslag": [], "uitkomst": "retry van mislukte nachtruns uit n8n Data Table inhaal_wachtrij; geen bericht (de tabel is het spoor)"},
];

// ── werkers buiten n8n (pod-tijdklok, pod-scripts, de tikker) — rooster als tekst, de klok staat in de code die erbij genoemd is ──
const POD = [
  { id: 'agents', naam: 'Achtergrondagents', soort: 'agent', trigger: 'tikker', rooster: 'de werkvoorraad-tikker (elke 2 min) en /agent op afroep',
    model: 'per opdracht', hartslag: [], uitkomst: 'Agent-rapport (machinekamer of hoofd); lijst in Agents', bron: 'server.js /agent, agent_jobs.json' },
  { id: 'bibliothecaris', naam: 'Bibliothecaris', soort: 'manager', module: 'intake', trigger: 'pod-tijdklok', rooster: 'elke nacht 02:30',
    model: 'geen', hartslag: ['bibliothecaris'], uitkomst: 'box-rij bij nieuwe bevindingen (BB1–BB8)', manager: 'bibliothecaris', bron: 'ovis-run.js bibliothecaris' },
  { id: 'ovis-compiler', klokken: ['server.js:ovisTik'], naam: 'OVIS-compiler', soort: 'routine', module: 'intake', trigger: 'pod-tijdklok', rooster: 'elke 5 min (databank), nacht 01:00 (pagina\'s)',
    model: 'geen', hartslag: [], uitkomst: 'secondbrain.knoop + gegenereerd blok in de entiteitpagina\'s', bron: 'ovis-register.js compileer' },
  { id: 'klus-titels', klokken: ['server-delen/klus-titels.js:klusTitelsTik'], naam: 'Titels van klussen', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 2 min, alleen bij een nieuwe klus',
    model: 'claude-haiku-5-5', hartslag: [], uitkomst: 'titel per klus in Agents, OVIS Code, Broedstoof en rapportkop (klus-titels.json)', bron: 'klus-titels.js' },   // wv5480
  { id: 'vakpodcast', klokken: ['server-delen/vakpodcast.js:vakpodcastTik'], naam: 'Vakpodcast', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'vrijdag 11:30 (inhalen tot zaterdag 13:30)',
    model: 'claude-opus-5-6 + Gemini-stem', hartslag: ['vakpodcast'], uitkomst: 'aflevering in Mediatheek + Bericht aan David (hoofd); box alleen bij een fout', bron: 'vakpodcast.js' },   // wv5386
  { id: 'sb2-linter', klokken: ['server.js:sb2NachtTik'], naam: 'SB2 frontmatter-linter', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke nacht 02:00–02:29',
    model: 'geen', hartslag: ['sb2_linter'], uitkomst: 'vault-manifest + box bij fouten', bron: 'sb2-nacht.js → socev-scripts linter.py' },
  // wv2177 (DM12): de nachtketen zelf (één slotstempel) en de zoekstappen erin stempelden zonder werker
  { id: 'sb2-nachtketen', klokken: ['server-delen/nachtketen.js:nachtketenTik'], naam: 'SB2-nachtketen (nachtstappen in volgorde)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke nacht tot 07:40',
    model: 'geen', hartslag: ['sb2_nachtketen'], uitkomst: 'slotstempel + box-rij bij een mislukte of onvolledige stap', uitzetbaar: false, bron: 'nachtketen.js, server.js NK_MOD' },
  // wv3190 (DM12): sb2-datumcontrole (wv2839) is een vierde sb2ZoekKlok in dezelfde nachtketen
  { id: 'sb2-zoeken', klokken: ['server-delen/zoek-snel-overdag-vers.js:sb2ZoekKlokTik'], naam: 'SB2 zoeken (feitenlijst, zoekindex, zoekleer, datumcontrole)', soort: 'routine', module: 'intake', trigger: 'pod-tijdklok', rooster: 'elke nacht 05:00–07:00 (in de nachtketen)',
    model: 'geen', hartslag: ['sb2-feitenlijst', 'sb2-zoekindex', 'sb2-zoekleer', 'sb2-datumcontrole'], uitkomst: 'secondbrain.identifier + zoekindex voor Zoek snel; datumkandidaten op de tijdlijn + meetstandregel in Meldingen',
    bron: 'server.js sb2ZoekKlok → socev-scripts feitenlijst.py, zoekindex.py, zoekleer.py, datumcontrole.py' },
  { id: 'socev-run-veeg', klokken: ['server.js:scriptsVeegTik'], naam: 'Opruimronde crash-vangnet', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke nacht 03:50–04:49',
    model: 'geen', hartslag: ['socev-run-veeg'], uitkomst: 'opgeruimde runs', bron: 'sb2-nacht.js → socev-run --veeg' },
  { id: 'homey-huis', klokken: ['server.js:HOMEY_POD.homeyHuisTik'], naam: 'Tijden in huis (Homey)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 15 min',
    model: 'geen', hartslag: [], uitkomst: 'tijden van sensoren, deuren, slot, lampen en persoon buiten in huis-tijden.sqlite (alleen lezen in Homey)', bron: 'homey.js homeyHuisTik → kindopdracht huis' },
  { id: 'ovis-kalender', klokken: ['server.js:ovisKalenderTik'], naam: 'OVIS Calendar (externe kalenders)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke dag 06:35–07:34',
    model: 'geen', hartslag: ['ovis-kalender'], uitkomst: 'kalenderfeeds in de databank', bron: 'sb2-nacht.js → kalender_feed.py' },
  { id: 'ovis-agenda', klokken: ['server.js:ovisAgendaTik'], naam: 'OVIS Calendar (spiegel Google-agenda\'s)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke dag 03:30–03:59',
    model: 'geen', hartslag: ['ovis-agenda'], uitkomst: 'agenda\'s alleen-lezen in de tijdlijn', bron: 'sb2-nacht.js → kalender_spiegel.py' },
  { id: 'ovis-deadlines', klokken: ['server.js:ovisDeadlinesTik'], naam: 'OVIS Calendar (deadline-register op de tijdlijn)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke nacht 03:45–03:59',
    model: 'geen', hartslag: ['ovis-deadlines'], uitkomst: 'deadlines in de databank + tijdlijn-momentopname voor de agenda-wachter', bron: 'sb2-nacht.js → kalender_deadlines.py' },
  { id: 'offsite', klokken: ['server-delen/wekker-offsite-backup.js:offsiteTik'], naam: 'Offsite-back-ups (podstaat, health-pod, Supabase)', soort: 'routine', trigger: 'pod', rooster: 'elke nacht, eerste wekkertik na middernacht / 02:40 / 03:00',
    model: 'geen', hartslag: ['podstaat_offsite', 'healthpod_offsite', 'supabase_offsite', 'pg_dump_offsite', 'appstaat_offsite'], uitkomst: 'versleuteld op Drive', uitzetbaar: false,
    bron: 'bin/vault-offsite.sh (sinds 16-11 ook bin/pgdump-offsite.sh: pg_dump van de eigen databank, wv3187; in het register sinds wv3871; sinds 9-12 ook bin/appstaat-offsite.sh: app-gesprekken en app-stand, wv4717, in het register sinds wv4787)' },
  { id: 'vaultzoek', klokken: ['server-delen/zoeken-betekenis-eigen-databank.js:vaultzoekTik'], naam: 'Zoeken op betekenis (eigen index)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke nacht 02:10–04:49',
    model: 'geen (embeddings bge-m3 via Workers AI, gratis dagtegoed)', hartslag: ['vaultzoek'], uitkomst: 'brokken + vectoren in de eigen databank (schema vaultzoek) voor vault-rag en Brain op betekenis',
    bron: 'server.js vaultzoekTik → vaultzoek-index.py (wv3295)' },
  // wv4164 (28-11-2026, besluitenpagina nr 26 / C13, David Ja 25-11): 'vault-r2' (sync-naar-r2.sh vanuit de droomronde) is gestopt; AI Search
  // 'vault' staat sinds 28-11 op pauze (wv3294), de kopie had geen afnemer meer. Hartslag vault_sync_r2 staat op actief=false. Weer aan: rij
  // terug, hartslag actief=true, stap 5 terug in de droomronde-prompt (n8n DDk9idnKqy6fnRYv).
  { id: 'uitwijk', naam: 'Uitwijk-sync en R230-nachtronde', soort: 'routine', trigger: 'pod', rooster: 'elke nacht',
    model: 'geen', hartslag: ['uitwijk_sync', 'r230_nachtcheck', 'uitwijk_cred', 'uitwijk_sleutelkopie'], uitkomst: 'uitwijkserver bij (ook de versleutelde n8n-credentials, 03:10); versleutelde uitwijksleutels ook op Drive en de NAS thuis (03:15)', uitzetbaar: false,
    bron: 'bouwplan uitwijk § 4.3 en § 13.7; uitwijk-cred.js en uitwijk-sleutelkopie.js (nachtketen)' },
  { id: 'syncthing', klokken: ['server-delen/syncthing.js:stMeet'], naam: 'Syncthing (vault ↔ thuis, laptop, werk-pc)', soort: 'routine', trigger: 'pod', rooster: 'stempel elke 30 min',
    model: 'geen', hartslag: ['syncthing'], uitkomst: 'vault op de apparaten', uitzetbaar: false, bron: 'server.js (wv1277)' },
  { id: 'comfyui', naam: 'Beeldmaker (ComfyUI op Olares)', soort: 'routine', trigger: 'pod', rooster: 'stempel elke 10 min zolang hij draait',
    model: 'geen', hartslag: ['comfyui'], uitkomst: 'Studio en Imagine kunnen beelden maken; blijft het stempel uit, dan een regel in Meldingen', uitzetbaar: false, bron: 'studio.js comfyLeeft (wv5167)' },
  { id: 'pot-verzending', klokken: ['server.js:potVzTik'], naam: 'POT-verzending (SLOEL-nota\'s)', soort: 'routine', trigger: 'pod', rooster: 'op de verzenddatum die David koos',
    model: 'geen', hartslag: [], uitkomst: 'één mail per nota naar het factuuradres (grondwet 1, uitzondering)', bron: 'server.js potVzTik' },
  { id: 'app-meldingen', klokken: ['server-delen/meldingen-fase3.js:appPushMeldTik'], naam: 'App-seintjes', soort: 'routine', trigger: 'pod', rooster: 'doorlopend',
    model: 'geen', hartslag: [], uitkomst: 'seintje op de telefoon', uitzetbaar: false, bron: 'server.js appPushMeldTik' },
  // wv3190 (DM12, 16-11-2026): pod-klokken en weekreeksen in de werkvoorraad die al stempelden zonder werker
  { id: 'beleggen-nieuws', klokken: ['server-delen/ovis-beleggen-fase-weekbericht.js:beleggenNieuwsTik'], naam: 'OVIS Beleggen (nieuws ophalen + weekbericht)', soort: 'routine', module: 'financien', trigger: 'pod-tijdklok', rooster: 'elke dag 06:40 (ophalen), zondag 09:00 (weekronde)',
    model: 'claude-sonnet-5-6', hartslag: ['beleggen-ophaal'], uitkomst: 'weekbericht aan David (hoofd) + box-rij bij een bron die drie dagen faalt', bron: 'server.js beleggenNieuwsTik → beleggen-nieuws.js (wv2993)' },
  { id: 'beleggen-mail', klokken: ['server-delen/ovis-beleggen-fase-weekbericht.js:beleggenMailTik'], naam: 'OVIS Beleggen (aankopen uit de DEGIRO-mail + ochtendvraag)', soort: 'routine', module: 'financien', trigger: 'pod-tijdklok', rooster: 'elk uur 07–23 (mail lezen), 08–21 één ochtendvraag per dag na een aankoop',
    model: 'geen', hartslag: [], uitkomst: 'transactie in Beleggen; vraag "waarom?" aan David (hoofd)', bron: 'server.js beleggenMailTik → beleggen-mail.js (wv3758)' },
  // wv4735 (systeemreview C1g-2): klokken die met hun App-blok naar server-delen/ verhuisden; vroeger op klokken-handwerk.txt (server.js:<naam>)
  { id: 'besluiten-tik', klokken: ['server-delen/besluiten.js:besluitenTik'], naam: 'Besluitenpagina (open besluiten naar de werkvoorraad)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 15 min (eerste na 4 min)',
    model: 'geen', hartslag: [], uitkomst: 'een werkvoorraadrij per besluit dat David tikte', bron: 'server-delen/besluiten.js besluitenTik' },
  { id: 'ghawa-deel', klokken: ['server-delen/ghawa.js:ghawaDeelTik'], naam: 'OVIS GHAWA (gedeelde lijst bijhouden)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke minuut (eerste na 2,5 min)',
    model: 'geen', hartslag: [], uitkomst: 'gedeelde GHAWA-stand; bericht bij een fout', bron: 'server-delen/ghawa.js ghawaDeelTik' },
  { id: 'ghawa-ronde', klokken: ['server-delen/ghawa.js:rolPrimair'], naam: 'OVIS GHAWA (bank en maandronde)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elk uur 09–21',
    model: 'geen', hartslag: [], uitkomst: 'GHAWA-bank bij; één kaart per maand bij ECG-cijfers ouder dan 35 dagen', bron: 'server-delen/ghawa.js rolPrimair' },
  { id: 'protocollen-vraag', klokken: ['server-delen/protocollen.js:protocollenTik'], naam: 'OVIS Protocollen (laat het aanpassen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 s overdag, 30 s \'s nachts; elk uur nieuwe foto\'s naar de pod',
    model: 'Opus, alleen bij een getypte vraag', hartslag: [], uitkomst: 'aangepaste tekst als concept op startpagina.tolgaarde.nl', bron: 'server-delen/protocollen.js protocollenTik' },
  { id: 'verlof-a4', klokken: ['server-delen/verlof.js:verlofMailTik'], naam: 'OVIS Verlof (A4 naar Cynthia)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 10 min; verstuurt één keer per maand, de 1e vanaf 09:00',
    model: 'geen', hartslag: [], uitkomst: 'één mail aan de praktijkmanager; anders een concept met een regel aan David', bron: 'server-delen/verlof.js verlofMailTik' },
  { id: 'verlof-site', klokken: ['server-delen/verlof.js:verlofSiteTik'], naam: 'OVIS Verlof (verlof.tolgaarde.nl)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 20 s Negeer en Kijk nu ophalen; Aurore elk uur van 8 t/m 19 op werkdagen',
    model: 'geen', hartslag: [], uitkomst: 'verse stand op verlof.tolgaarde.nl (D1 verlof-eu)', bron: 'server-delen/verlof.js verlofSiteTik' },
  { id: 'imagine-nacht', klokken: ['server-delen/imagine.js:imagineNachtSluit'], naam: 'OVIS Imagine (nachtkaart sluiten)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 10 min, alleen met een open nachtkaart',
    model: 'geen', hartslag: [], uitkomst: 'kaart dicht als alle stukken van die nacht besloten zijn', bron: 'server-delen/imagine.js imagineNachtSluit' },
  { id: 'mail-sluit', klokken: ['server-delen/mail-sluit.js:mailSluitTik'], naam: 'OVIS Mail (nachtelijke sluitcontrole, Niet in je inbox)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 10 min (één ronde per dag)',
    model: 'geen', hartslag: [], uitkomst: 'lijst Niet in je inbox; bufferrij bron mail', bron: 'server-delen/mail-sluit.js mailSluitTik' },
  { id: 'pakjes-tik', klokken: ['server-delen/pakjes.js:pakjesTik'], naam: 'OVIS Pakjes (zendingen volgen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 15 min (eerste na 1,5 min)',
    model: 'geen', hartslag: [], uitkomst: 'stand van de pakjes in de App', bron: 'server-delen/pakjes.js pakjesTik' },
  { id: 'personeelsscherm-tik', klokken: ['server-delen/personeelsscherm.js:personeelsschermTik'], naam: 'OVIS Personeelsscherm (bijwerken)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 min (eerste na bijna 3 min)',
    model: 'geen', hartslag: [], uitkomst: 'stand van het personeelsscherm', bron: 'server-delen/personeelsscherm.js personeelsschermTik' },
  { id: 'werkers-pauze', klokken: ['server-delen/ploeg.js:werkersPauzeTik'], naam: 'Ploeg-register (gepauzeerde werkers)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 2 min',
    model: 'geen', hartslag: [], uitkomst: 'pauze van werkers bijhouden en één keer melden', bron: 'server-delen/ploeg.js werkersPauzeTik' },
  { id: 'tabula-oogst', klokken: ['server-delen/tabula.js:tabulaOogstTik'], naam: 'Apps › Tabula (oogst)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 min',
    model: 'geen', hartslag: [], uitkomst: 'oogst in Tabula', bron: 'server-delen/tabula.js tabulaOogstTik' },
  { id: 'vastgoed-tik', klokken: ['server-delen/vastgoed.js:vastgoedTik'], naam: 'OVIS Vastgoed (ronde en register)', soort: 'wachter', trigger: 'pod-tijdklok', rooster: 'elke 15 min (eerste na 2 min)',
    model: 'geen', hartslag: [], uitkomst: 'vastgoedregister bij; bericht bij een afwijking', bron: 'server-delen/vastgoed.js vastgoedTik' },
  { id: 'gambia-reis', klokken: ['server-delen/gambia.js:rolPrimair'], naam: 'Apps › Gambia (reisstand)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elk uur 09–21',
    model: 'geen', hartslag: [], uitkomst: 'reisstand Gambia bij', bron: 'server-delen/gambia.js rolPrimair' },
  { id: 'gmail-opdracht', klokken: ['server-delen/gmail-labels.js:rolPrimair'], naam: 'Socev-labels in Gmail (opdrachten uitvoeren)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 2 min',
    model: 'geen', hartslag: [], uitkomst: 'labels in Gmail zoals Socev ze zette', bron: 'server-delen/gmail-labels.js rolPrimair' },
  { id: 'gmail-rij', klokken: ['server-delen/gmail-rij.js:gmailRijTik'], naam: 'Meer mails tegelijk uit Gmail (wachtrij van een selectie)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 10 s; doet niets als er geen klus loopt',
    model: 'geen', hartslag: [], uitkomst: 'per aangevinkte mail een concept, antwoord, label of taak, met de stand in Gmail', bron: 'server-delen/gmail-rij.js gmailRijTik' },
  { id: 'gmail-wacht', klokken: ['server-delen/gmail-extensie.js:gmailWachtTik'], naam: 'Wacht op jou in Gmail (gesprekken in de inbox lezen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 10 min, 06–23; hooguit 80 gesprekken per dag',
    model: 'claude-sonnet-5-6', hartslag: [], uitkomst: 'de lijst Wacht op jou boven de inbox in Gmail', bron: 'server-delen/gmail-extensie.js gmailWachtTik' },
  { id: 'mail-versturen', klokken: ['server-delen/mail-versturen.js:mailVersturenTik'], naam: 'Nakijken of een mail van de knop Versturen echt weg is', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 20 s; doet alleen iets zolang een verzending onzeker is of de kaart nog dicht moet',
    model: 'geen', hartslag: [], uitkomst: 'verstuurd om …, niet weggegaan, of onzeker onder de kaart of het bericht', bron: 'server-delen/mail-versturen.js mailVersturenTik' },
  { id: 'gmail-spoor', klokken: ['server-delen/gmail-spoor.js:gmailSpoorTik'], naam: 'Label Socev in Gmail, en kopieën van weggehaalde concepten opruimen', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 min; doet niets zolang de registerrij uit staat',
    model: 'geen', hartslag: [], uitkomst: 'het grijze label Socev op een mail waar Socev iets mee deed', bron: 'server-delen/gmail-spoor.js gmailSpoorTik' },
  { id: 'gmail-lintwacht', klokken: ['server-delen/gmail-extensie.js:gmailLintwachtTik'], naam: 'Staat het Socev-lint nog in Gmail', soort: 'wachter', trigger: 'pod-tijdklok', rooster: 'elke 10 min; oordeel over de vorige dag vanaf 06:00',
    model: 'geen', hartslag: [], uitkomst: 'box-rij #gmail-lint, alleen als het lint een dag niet stond', bron: 'server-delen/gmail-extensie.js gmailLintwachtTik' },
  { id: 'gmail-ronde', klokken: ['server-delen/gmail-extensie.js:gmailRondeTik', 'server-delen/gmail-extensie.js:gmailRondeStuurTik'], naam: 'Doktersmaten-ronde (facturen voor Exact klaarzetten)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 min; versturen elke minuut (ook het getekende stuk uit Gmail, staat uit)',
    model: 'geen', hartslag: [], uitkomst: 'lijst in Socev in Gmail bij Doktersmaten', bron: 'server-delen/gmail-extensie.js gmailRondeTik' },
  { id: 'aix-ronde', klokken: ['server-delen/ideeenbeurs.js:rolPrimair'], naam: 'Ideeënbeurs → AIX (uur- en weekronde)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elk uur; weekronde zondag vanaf 11:00',
    model: 'geen', hartslag: [], uitkomst: 'AIX-ronde; box-rij', bron: 'server-delen/ideeenbeurs.js rolPrimair' },
  { id: 'intake-tik', klokken: ['server-delen/intake-facturen.js:intakeTik'], naam: 'OVIS Intake (router: wat de Facturen-app wil weten)', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 5 min (eerste na 2 min)',
    model: 'geen', hartslag: [], uitkomst: 'intake-routerstand bij', bron: 'server-delen/intake-facturen.js intakeTik' },
  { id: 'lessen-box', klokken: ['server-delen/intake-facturen.js:lessenBoxTik'], naam: 'Werklessen naar de box', soort: 'routine', trigger: 'pod-tijdklok', rooster: 'elke 15 min (eerste na 2,5 min)',
    model: 'geen', hartslag: [], uitkomst: 'box-rij bij een nieuwe werkles', bron: 'server-delen/intake-facturen.js lessenBoxTik' },
  // wv4744 (systeemreview C1g-3): klokken die met hun sectie naar server-delen/ verhuisden; vroeger op klokken-handwerk.txt (server.js:<naam>)
  { id: 'ai-projects-sync', klokken: ['server-delen/ai-projects-sync.js:aipRonde'], naam: 'ai-projects-sync (code-map naar de pod)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (eerste na 6 min)",
    model: 'geen', hartslag: [], uitkomst: "ai-projects bij op de pod", bron: "server-delen/ai-projects-sync.js aipRonde" },
  { id: 'app-naast-telegram', klokken: ['server-delen/app-naast-telegram.js:appNaastTik'], naam: 'App naast Telegram (meetpunt 6)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elk uur (eerste na 3 min)",
    model: 'geen', hartslag: [], uitkomst: "meting app naast Telegram", bron: "server-delen/app-naast-telegram.js appNaastTik" },
  { id: 'dagplan-tik', klokken: ['server-delen/dagplan-vandaag-doen-zet.js:dagplanTik'], naam: 'Dagplan in Vandaag te doen', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut",
    model: 'geen', hartslag: [], uitkomst: "dagplan bij in Vandaag", bron: "server-delen/dagplan-vandaag-doen-zet.js dagplanTik" },
  { id: 'deadlines-lijstje', klokken: ['server-delen/deadlines-actielijstje.js:rolPrimair'], naam: 'Deadlines in het actielijstje (verwerken)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (rol primair)",
    model: 'geen', hartslag: [], uitkomst: "deadline-lijstje bij; verlopen deadlines verwerkt", bron: "server-delen/deadlines-actielijstje.js rolPrimair" },
  { id: 'lijst-dicht', klokken: ['server-delen/lijst-dicht.js:lijstDichtStil'], naam: 'Actielijstje: wat elders al dicht is eruit', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (rol primair), en na elke beurt in het hoofdkanaal",
    model: 'geen', hartslag: [], uitkomst: "regel uit het lijstje van vandaag als de deadline of het actiepunt al dicht is (wv5063)", bron: "server-delen/lijst-dicht.js lijstDichtStil" },
  { id: 'raad-tik', klokken: ['server-delen/raad.js:raadTik'], naam: 'Raad / forum-teller (ronde)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 2 min (eerste na 1,5 min)",
    model: 'geen', hartslag: [], uitkomst: "raadstand bij", bron: "server-delen/raad.js raadTik" },
  { id: 'herinnering-kaart', klokken: ['server-delen/herinneringen-jou-kaart.js:rolPrimair'], naam: 'Herinneringen als Voor jou-kaart', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (rol primair)",
    model: 'geen', hartslag: [], uitkomst: "herinnering als kaart in Voor jou", bron: "server-delen/herinneringen-jou-kaart.js rolPrimair" },
  { id: 'weekinhaal', klokken: ['server-delen/inhaal-gemiste-weekrondes.js:weekinhaalTik'], naam: 'Inhaal gemiste weekrondes', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke 15 min (eerste na 4 min)",
    model: 'geen', hartslag: [], uitkomst: "gemiste weekronde ingehaald; box-rij bij een fout", bron: "server-delen/inhaal-gemiste-weekrondes.js weekinhaalTik" },
  { id: 'agenda-potlood', klokken: ['server-delen/intake-kaart-zet-deadlines.js:agendaPotloodTik'], naam: 'Agenda-potlood (ronde)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 5 min",
    model: 'geen', hartslag: [], uitkomst: "potloodafspraken bij", bron: "server-delen/intake-kaart-zet-deadlines.js agendaPotloodTik" },
  { id: 'inlogverloop-koppelingen', klokken: ['server-delen/kanaalwachtrij-wees.js:S.koppelTik'], naam: 'Inlogverloop-wachter (rclone-Drive, Codex)', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elk kwartier (eerste na 3 min)",
    model: 'geen', hartslag: [], uitkomst: "stand per koppeling; melding bij een verlopen inlog", bron: "server-delen/kanaalwachtrij-wees.js S.koppelTik" },
  { id: 'hartslag-alarm', klokken: ['server-delen/klok-precies-n8n-keten.js:hartslagAlarmTik'], naam: 'Hartslag-alarm (gemiste rondes)', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke 15 min (eerste na 5 min)",
    model: 'geen', hartslag: [], uitkomst: "melding bij een gemiste hartslag", bron: "server-delen/klok-precies-n8n-keten.js hartslagAlarmTik" },
  { id: 'storingsdienst', klokken: ['server-delen/klok-precies-n8n-keten.js:storingsdienstTik'], naam: 'Storingsdienst', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke 5 min (eerste na 4 min)",
    model: 'geen', hartslag: ['storingsdienst'], uitkomst: "storing op de kaart in Meldingen en gevolgd; één bericht (machinekamer) alleen als zijn dag geraakt wordt", bron: "server-delen/klok-precies-n8n-keten.js storingsdienstTik" },
  { id: 'meld-opnieuw', klokken: ['server-delen/klok-precies-n8n-keten.js:meldOpnieuwTik'], naam: 'Melding opnieuw (open meldingen nalopen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut",
    model: 'geen', hartslag: [], uitkomst: "open melding opnieuw aangeboden", bron: "server-delen/klok-precies-n8n-keten.js meldOpnieuwTik" },
  { id: 'concept-leer', klokken: ['server-delen/leren-davids-aanpassingen-vervangen.js:toLocaleString'], naam: 'Leren van Davids aanpassingen (mailconcepten)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elk uur 07–22 (rol primair)",
    model: 'geen', hartslag: [], uitkomst: "leerstand bij; kaart \"vervangen?\"", bron: "server-delen/leren-davids-aanpassingen-vervangen.js toLocaleString" },
  { id: 'sb2-herstelproef', klokken: ['server-delen/maandklok-herstelproef.js:sb2HerstelproefTik'], naam: 'Maandklok herstelproef (SB2)', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke 5 min (één proef per maand)",
    model: 'geen', hartslag: [], uitkomst: "herstelproef; box-rij bij een fout", bron: "server-delen/maandklok-herstelproef.js sb2HerstelproefTik" },
  { id: 'memorylane-delen', klokken: ['server-delen/memorylane-logica-waarom-memorylane.js:memorylaneDelenTik'], naam: 'MemoryLane delen (memorylane.socev.dev)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut (eerste na 2 min)",
    model: 'geen', hartslag: [], uitkomst: "gedeelde herinneringen bij", bron: "server-delen/memorylane-logica-waarom-memorylane.js memorylaneDelenTik" },
  { id: 'herinneringen', klokken: ['server-delen/memorylane-r2-herinneringen-verhaal.js:herinneringenTik', 'server-delen/memorylane-r2-herinneringen-verhaal.js:herinneringenVerhaalTik', 'server-delen/memorylane-r2-herinneringen-verhaal.js:scansnapTik'], naam: 'MemoryLane herinneringen (opnames, verhaal, ScanSnap)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut (opnames, verhaal), elk kwartier (ScanSnap)",
    model: 'geen', hartslag: [], uitkomst: "herinneringen en verhalen bij", bron: "server-delen/memorylane-r2-herinneringen-verhaal.js herinneringenTik" },
  { id: 'nachtreset', klokken: ['server-delen/nachtreset-sessies-eigen-reset.js:nachtresetTik'], naam: 'Nachtreset van sessies zonder eigen reset', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (en 5 s na de start)",
    model: 'geen', hartslag: [], uitkomst: "sessies 's nachts vers", bron: "server-delen/nachtreset-sessies-eigen-reset.js nachtresetTik" },
  { id: 'wachter-kaarten', klokken: ['server-delen/nachtwachtermelding-kaart-passende-k.js:wachterKaartenTik'], naam: 'Nachtwachtermelding als kaart', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut",
    model: 'geen', hartslag: [], uitkomst: "kaart met passende knoppen per nachtwachtermelding", bron: "server-delen/nachtwachtermelding-kaart-passende-k.js wachterKaartenTik" },
  { id: 'aankomst-kaart', klokken: ['server-delen/ochtendbericht-drie-momenten-moment.js:aankomstTik'], naam: 'Ochtendbericht moment 3 (ter plekke)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 2 min",
    model: 'geen', hartslag: [], uitkomst: "ochtendbericht bij aankomst", bron: "server-delen/ochtendbericht-drie-momenten-moment.js aankomstTik" },
  { id: 'onderhoud-vault', klokken: ['server-delen/onderhoudsstand-vault.js:onderhoud.tik'], naam: 'Onderhoudsstand van de vault', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke 30 s (eerste na 5 s)",
    model: 'geen', hartslag: [], uitkomst: "onderhoudsstand bij; melding machinekamer bij een alarm", bron: "server-delen/onderhoudsstand-vault.js onderhoud.tik" },
  { id: 'open-eindjes', klokken: ['server-delen/open-eindjes-wachter-david.js:eindjesTik'], naam: 'Open Eindjes-wachter (kaartstap)', soort: 'wachter', trigger: 'pod-tijdklok', rooster: "elke minuut",
    model: 'geen', hartslag: [], uitkomst: "kaart bij een open eindje", bron: "server-delen/open-eindjes-wachter-david.js eindjesTik" },
  { id: 'openai-batch', klokken: ['server-delen/openai-hulp.js:openaiBatchTik'], naam: 'OpenAI-hulp (batches ophalen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min",
    model: 'geen', hartslag: [], uitkomst: "batchuitkomst binnen", bron: "server-delen/openai-hulp.js openaiBatchTik" },
  { id: 'ovis-code-stand', klokken: ['server-delen/ovis-code-fase.js:CODE_POD.codeStandTik', 'server-delen/ovis-code-fase.js:CODE_POD.codeDradenTik'], naam: 'OVIS Code (stand en draden)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elk uur (eerste na 3 en 4 min)",
    model: 'geen', hartslag: [], uitkomst: "stand en draden van OVIS Code bij", bron: "server-delen/ovis-code-fase.js CODE_POD.codeStandTik" },
  { id: 'ml-weekboek', klokken: ['server-delen/ovis-memorylane-weekboek.js:rolPrimair'], naam: 'MemoryLane Weekboek (koppelen)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 5 min (rol primair)",
    model: 'geen', hartslag: [], uitkomst: "weekboek gekoppeld en gedeeld", bron: "server-delen/ovis-memorylane-weekboek.js rolPrimair" },
  { id: 'tabula-overleg', klokken: ['server-delen/ovis-tabula-opdrachtenloket.js:tabulaOverleg.ronde'], naam: 'Tabula-opdrachtenloket (overlegblad)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elk half uur (eerste na 1,5 min)",
    model: 'geen', hartslag: [], uitkomst: "overlegblad bij", bron: "server-delen/ovis-tabula-opdrachtenloket.js tabulaOverleg.ronde" },
  { id: 'loket-avond', klokken: ['server-delen/nieuws-uit-je-apps.js:loketAvondTik'], naam: 'Nieuws uit je Apps (avond)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 5 min (één avondronde)",
    model: 'geen', hartslag: [], uitkomst: "nieuws uit de Apps klaar voor het ochtendbericht", bron: "server-delen/nieuws-uit-je-apps.js loketAvondTik" },
  { id: 'koppel-klus', klokken: ['server-delen/tik-gedaan-sluit-dezelfde.js:rolPrimair'], naam: 'Eén tik Gedaan sluit dezelfde klus overal', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 10 min (rol primair)",
    model: 'geen', hartslag: [], uitkomst: "gekoppelde klussen gesloten", bron: "server-delen/tik-gedaan-sluit-dezelfde.js rolPrimair" },
  { id: 'vj-seintje', klokken: ['server-delen/voor-jou-tabel.js:appVjDagTik'], naam: 'Voor jou-seintje', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut",
    model: 'geen', hartslag: [], uitkomst: "dagschema om 06:55 (praktijkdag 11:30/16:30, anders 07:00/12:30/17:15) en één seintje per moment (wv4793)", bron: "server-delen/voor-jou-tabel.js appVjDagTik + appVjSeintTik" },
  { id: 'vj-moment', klokken: ['server-delen/voor-jou.js:appVjMomentTik', 'server-delen/voor-jou.js:appVjWeekTik'], naam: 'Voor jou (moment en weekmoment)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke minuut (moment), elke 5 min (weekmoment)",
    model: 'geen', hartslag: [], uitkomst: "kaarten op hun moment zichtbaar", bron: "server-delen/voor-jou.js appVjMomentTik" },
  { id: 'weer-avond', klokken: ['server-delen/weer-ochtendbericht.js:weerAvondTik'], naam: 'Weer in het ochtendbericht (avond)', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 5 min (één avondronde)",
    model: 'geen', hartslag: [], uitkomst: "weer klaar voor het ochtendbericht", bron: "server-delen/weer-ochtendbericht.js weerAvondTik" },
  { id: 'zoek-overdag', klokken: ['server-delen/zoek-snel-overdag-vers.js:zoekOverdagSinds'], naam: 'Zoek snel overdag vers', soort: 'routine', trigger: 'pod-tijdklok', rooster: "elke 5 min (ronde als het langer dan een uur geleden is)",
    model: 'geen', hartslag: [], uitkomst: "Zoek snel-index overdag bij", bron: "server-delen/zoek-snel-overdag-vers.js zoekOverdagSinds" },
  { id: 'holdinglener-tik', klokken: ['server-delen/holdinglener.js:holdinglenerTik'], naam: 'OVIS HoldingLener (bank-stip en rente)', soort: 'wachter', module: 'financien', trigger: 'pod-tijdklok', rooster: 'elke 15 min; één ronde per vak na 07:30 en na 18:30 (tot 22:00), ECB-rente eens per dag',
    model: 'geen', hartslag: [], uitkomst: 'Voor jou-kaart bij een gemiste termijn of rentewijziging (holdinglener-rood-, holdinglener-rente-), box-rij bij een verouderde ECB-reeks',
    bron: 'server-delen/holdinglener.js holdinglenerTik → holdinglener.js (wv4441, wv4445; klok geduid in wv4733)' },
  { id: 'ovis-nza-wachter', klokken: ['server-delen/ovis-nza-fase-wachter.js:nzaWachterTik'], naam: 'OVIS NZa-wachter', soort: 'wachter', trigger: 'pod-tijdklok', rooster: 'elke dag één ronde tussen 07:50 en 09:49',
    model: 'geen', hartslag: ['ovis-nza-wachter'], uitkomst: 'NZa-bibliotheek + index, Nieuw op het scherm; bericht aan David alleen bij een nieuwe beschikking, beleidsregel, bezwaarbeslissing of CBb-uitspraak',
    bron: 'server.js nzaWachterTik → mk-scripts/ovis-nza/wachter.py ronde (wv3113)' },
  { id: 'cijfermeester-week', reeks: 'machinekamer:cijfermeester-week', naam: 'Cijfer-Meester weekronde', soort: 'routine', trigger: 'tikker', rooster: 'zondag 06:15 (werkvoorraadrij; het script zet zelf de rij van volgende week)',
    model: 'claude-sonnet-5-6', hartslag: ['cijfermeester_week'], uitkomst: 'zorgdata bijgewerkt (bronwachter + vaste CBS-recepten); box-rij alleen bij nieuws', bron: 'mk-scripts/cijfer-meester/week.py run (wv3080)' },
  { id: 'nhg-wachter', reeks: 'machinekamer:nhg-wachter', naam: 'NHG-wachter (bronnen OVIS Spoed)', soort: 'wachter', trigger: 'tikker', rooster: '1e van de maand 06:30 (werkvoorraadrij; het script zet zelf de rij van volgende maand)',
    model: 'claude-sonnet-5-6', hartslag: ['nhg_wachter'], uitkomst: 'stil bij gelijk; vraag aan David (knoppen) bij een gewijzigde NHG-bron; box-regel bij onleesbaar', bron: 'mk-scripts/wv-spoed/nhg-wachter.py run (wv2926)' },
  { id: 'leusdocs-ronde', reeks: 'machinekamer:leusdocs-ronde', naam: 'Leusdocs GGZ-aanmeldstop (weekronde)', soort: 'wachter', trigger: 'tikker', rooster: 'maandag 05:30 (werkvoorraadrij; het script zet zelf de rij van volgende week)',
    model: 'claude-sonnet-5-6 (oordeel gpt-5.5)', hartslag: ['leusdocs_ronde'], uitkomst: 'aanmeldstopvelden op leusdocs.nl bijgewerkt; twijfel als Voor jou-kaart; één regel aan David per week bij wijzigingen',
    bron: 'mk-scripts/leusdocs-ggz/ronde.py run (wv2862)' },
  { id: 'leusdocs-fto', reeks: 'machinekamer:leusdocs-fto', naam: 'Leusdocs FTO-medicatieafspraken (dagcontrole)', soort: 'wachter', trigger: 'tikker', rooster: 'elke dag 07:00 (werkvoorraadrij; het script zet zelf de rij van morgen)',
    model: 'claude-sonnet-5-6', hartslag: ['leusdocs_fto'], uitkomst: 'stil bij gelijk; vraag aan David (knoppen) bij een wijziging; box (dag 1) en David (dag 3) bij onleesbaar', bron: 'mk-scripts/leusdocs-fto/ronde.py run (wv2869)' },
  // wv3871 (DM12): weekcontrole van OVIS Crisis stempelde sinds 21-11 zonder werker
  { id: 'crisis-bronnen', reeks: 'machinekamer:crisis-bewaking', naam: 'OVIS Crisis weekcontrole (bronnen en interne nummers)', soort: 'wachter', trigger: 'tikker', rooster: 'elke maandag 06:00 (werkvoorraadrij)',
    model: 'claude-sonnet-5-6', hartslag: ['crisis_bronnen'], uitkomst: 'stil bij gelijk; box-rij of vraag aan David bij een verschil', bron: 'mk-scripts/crisis-bewaking/ronde.py run (wv3726)' },
  // wv4416 (DM12): de Strateeg (OVIS Beleggen, fictief geld) stempelt 'strateeg-dag' sinds 23-11 zonder werker
  { id: 'strateeg', klokken: ['server-delen/beleggen-strateeg.js:strateegKlokWacht'], naam: 'OVIS Beleggen › Strateeg (oefenen met fictief geld)', soort: 'routine', module: 'financien', trigger: 'pod-tijdklok', rooster: 'elke minuut; dagronde 07:00, kwartier 09:01–22:01, avond 22:05',
    model: 'geen', hartslag: ['strateeg-dag'], uitkomst: 'fictieve boeken in de eigen strateeg-databank (nooit een echte order); box-rij bij een fout', bron: 'server.js strateegApp → strateeg.js (wv3993)' },
  // wv4731 (C1d): reeks in de werkvoorraad die zichzelf herplant, stond nog niet in het register (gemeten 9-12-2026)
  { id: 'intake-nakijkronde', reeks: 'machinekamer:intake-nakijkronde', naam: 'Intake nakijkronde (wat vanzelf een plek kreeg)', soort: 'wachter', module: 'intake', trigger: 'tikker',
    rooster: 'eerste maandag van de maand 07:00 (werkvoorraadrij; het script zet zelf de rij van volgende maand)',
    model: 'claude-sonnet-5-6', hartslag: [], uitkomst: 'lijst "Even nakijken" in Intake; geen bericht als niets afwijkt', bron: 'mk-scripts/intake-nakijkronde/ronde.py (David 25-11-2026, nr 477)' },
];

// ── actieve n8n-workflows die geen werker zijn (kanaal, luik, JIMMY) ──
// bewust_uit (wv2177): staat uit in n8n en hoort uit te staan (de JIMMY-stromen, gemeten 1-11-2026); geen bevinding zolang hij uit staat.
// wv3871 (DM12): ook de FV2-stromen (alle 11 uit sinds 21-11-2026, David Ja op besluitenpagina nr 10, wv3673); bewust_uit geldt sinds
// wv3871 ook voor n8n-werkers (N8N), niet alleen voor OVERIG.
const OVERIG = [
  {"n8n": "LeqoYYEvJPhAKPS3", "naam": "Agenda-knoppen", "soort": "luik"},
  {"n8n": "JD0yNxPq79jXk25J", "naam": "Agenda-Wachter API", "soort": "luik"},
  {"n8n": "KH0DmU21dWxRy5Ma", "naam": "Agent-rapport", "soort": "kanaal", "sessie": "hoofd", "uitzetbaar": false},
  {"n8n": "uuWKUlbTnPaP1K78", "naam": "Bericht aan David", "soort": "kanaal", "uitzetbaar": false},
  {"n8n": "rNAH29kzj0PxqWb9", "naam": "Cijfermeester Bot", "soort": "kanaal", "sessie": "cijfermeester"},
  {"n8n": "MiWuPjabqip7dCNo", "naam": "Facturen-verzender", "soort": "luik"},
  {"n8n": "YvuAcDCy14yxKkxm", "naam": "Files-portaal", "soort": "luik", "sessie": "hoofd", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "3KSm6ON7lQFxdBve", "naam": "Foutmelder", "soort": "kanaal", "uitzetbaar": false},
  {"n8n": "Pxl1HeB7woGqcXzF", "naam": "Injectie-canary (Jev)", "soort": "luik"},
  {"n8n": "9a6vZy16RncxlQ8A", "naam": "Injectielabel (Jev)", "soort": "luik"},
  {"n8n": "5lBV2wlD8Y1wllqo", "naam": "Gmail-haal (teller)", "soort": "luik"},
  {"n8n": "QsoEDYT0T6yra1iK", "naam": "Injectielabel (pod)", "soort": "luik"},
  {"n8n": "Z0OxkHC6vk3WCCHA", "naam": "Kluisluik (webhook)", "soort": "luik", "bewust_uit": true},   // wv4122: uit sinds 26-11-2026, geen aanroeper (David Ja op besluitenpagina nr 73); dubbel met Secret-invoerluik
  {"n8n": "920QrJHctHygA4I3", "naam": "Gmail-MCP (proef)", "soort": "luik"},   // wv5240 (DM12): door andere stromen aangeroepen, leest Gmail via de toegang van Google (wv5171); schakelaar mk-scripts/gmail-mcp.py
  {"n8n": "nswuHzGv7uV50iQo", "naam": "Socev-lint in Gmail (privé)", "soort": "luik"},   // wv5240 (DM12): webhook van de pod, label Socev en eigen concepten (wv5087, aan sinds 25-12-2026)
  {"n8n": "dAsuhO7DTzGWDcnC", "naam": "Socev-lint in Gmail (Doktersmaten)", "soort": "luik"},   // wv5240 (DM12): idem voor Doktersmaten
  {"n8n": "ruUxLjRmYxgM8jzp", "naam": "Mailconcept naar Gmail", "soort": "luik"},
  {"n8n": "TZlV4BnfGZTe3ZlZ", "naam": "Doktersmaten naar Exact", "soort": "luik"},   // wv4942: webhook van de pod (Doktersmaten-ronde); inactief tot Davids Ja op de registerrij doktersmaten-ronde
  {"n8n": "4k8ImfVcA6FC96EF", "naam": "Mailconcept doktersmaten", "soort": "luik"},   // wv4617: webhook van de pod (wv4108/wv4314, aan sinds 1-12-2026)
  {"n8n": "gpBkDT6SAl9TCXxM", "naam": "Mailconcept vervangen", "soort": "luik"},   // wv4617: webhook van de pod (wv4300, aan sinds 1-12-2026)
  {"n8n": "u2XdwcstzRuzb0nC", "naam": "OCR-gateway (DeepSeek) v2 (serieel)", "soort": "luik"},
  {"n8n": "43WqW5Y1NKy6YOw4", "naam": "Ping (bewaking)", "soort": "luik"},
  {"n8n": "daBOTmx9VdovlvtV", "naam": "Poortwachter (Jev)", "soort": "luik"},
  {"n8n": "ZmtqbIKwoKp4UTHe", "naam": "Secret-invoerluik", "soort": "luik"},
  {"n8n": "3oiAigcCz6LNmeBd", "naam": "Socev Agenda", "soort": "luik"},
  {"n8n": "p79ai87zzTjMIuYq", "naam": "Verbeterlog (webhook)", "soort": "luik", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "Bl2ZEi8H36CbSu48", "naam": "Voorlezen (Gemini-stem)", "soort": "luik"},
  {"n8n": "j9pYhfuDIZ5W4dTV", "naam": "Promedico-agenda ontvanger", "soort": "luik"},   // wv3190 (DM12): doorgeefluik extensie → pod /promedico-agenda/stand (wv3132)
  {"n8n": "L2ODO5KsHlwiw4x1", "naam": "Voorwerk-blok (fase D)", "soort": "luik"},
  {"n8n": "SLYiYwqAabFlC8H3", "naam": "Voorwerk-knoppen", "soort": "luik"},
  {"n8n": "8SohM1ujMQqybT5p", "naam": "Werkkamer-bijlage", "soort": "luik", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "ca3ptS5xxeR6Tmbh", "naam": "Werkkamer-toegang", "soort": "luik", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "z7RCo4tFgVARf3UO", "naam": "Werkrooster Tolgaarde", "soort": "luik"},
  {"n8n": "GIuod668nbn9YPXI", "naam": "WhatsApp Chat Reader (webhook)", "soort": "luik"},
  {"n8n": "02Jga3TIAEigwgw0", "naam": "WhatsApp Chats Zoeken (webhook)", "soort": "luik"},
  {"n8n": "nDj2qyAC5hJL5eUU", "naam": "Claude Debug via Telegram", "soort": "kanaal", "sessie": "telegram-debug", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "OfQgM9h4qGY2dFm8", "naam": "Claude via Telegram", "soort": "kanaal", "sessie": "hoofd", "bewust_uit": true},   // wv4695 (systeemreview 8-12, keuze 5): uit sinds 9-12-2026, 0 runs in de bewaarde ± 14 dagen en geen aanroeper (David Ja op de keuzekaart 9-12 08:18); archiveren na 16-12
  {"n8n": "yeF9UZ6t7Z7PfBH1", "naam": "FV2 - 5 Dashboard + Status + SEPA-pagina (web)", "soort": "luik", "bewust_uit": true},
  {"n8n": "nbtGLStSN0sQ4ns3", "naam": "FV2 - 7 Bankimport (handmatig, uploadformulier)", "soort": "luik", "bewust_uit": true},
  {"n8n": "rA3bpcRfShuLXIk2", "naam": "FV2 - Hulp - Backtest Harvest (eenmalig, handmatig)", "soort": "luik", "bewust_uit": true},
  {"n8n": "rzFcROmWRQsINhBE", "naam": "FV2 - Sub - Forward na OK (dashboard/Telegram)", "soort": "luik", "bewust_uit": true},
  {"n8n": "Z8lwj3ctPEuXPqPE", "naam": "FV2 - Sub - Normaliseer document", "soort": "luik", "bewust_uit": true},
  {"n8n": "4R2JPMAwJq9xCZNi", "naam": "GHAWA Website via Telegram", "soort": "kanaal", "bewust_uit": true},   // wv3190: door David gearchiveerd 10-11-2026 (wv2885)
  {"n8n": "mPIDK1kI5x6zB6iu", "naam": "JIMMY - Chat via Telegram", "soort": "jimmy", "bewust_uit": true},
  {"n8n": "sXgSLOEYc9mBcThI", "naam": "JIMMY - Cijfercontrole", "soort": "jimmy", "bewust_uit": true},
  {"n8n": "yC3NwNYJgHo6B5jb", "naam": "JIMMY - Dromen", "soort": "jimmy", "bewust_uit": true},
  {"n8n": "HY55oGtbeTZKFz7q", "naam": "JIMMY - Heartbeat", "soort": "jimmy", "bewust_uit": true},
  {"n8n": "hVr3SeSsfyxXfXdp", "naam": "JIMMY - Wachters", "soort": "jimmy", "bewust_uit": true},
];

// ── wv4731 (systeemreview C1d): huishoudtimers in de pod-code die niets plannen (wachthond, opruimen, meten, een lopende taak volgen) ──
// Elke setInterval-plek in de pod-code hoort bij een werker (veld klokken: sleutel <bestand>:<naam>), staat hier met reden, of staat nog op
// klokken-handwerk.txt (van vóór 9-12, mag alleen krimpen). Toets: node tools/klokken.js --toets (CI + snelle kern). Een klok die op een
// tijdstip of rooster iets doet voor David of het systeem is een werker, geen huishouden.
const KLOK_INTERN = {
  'server-delen/tel-praat.js:clearInterval': 'kijkt tijdens één open gesprek in de auto of de noodstop aan gaat, en stopt met dat gesprek (wv5216); plant niets',
  'tel-keten.js:pomp': 'het hart van één gesprek in de auto: geluid doorgeven en sluiten als het stil is; stopt met dat gesprek (wv5216)',
  'openai-hulp.js:weg': 'kijkt tijdens één antwoord of het nog gewild is en breekt het anders af; stopt met dat verzoek (wv5248)',
  'ws-klein.js:eind': 'teken van leven op één open lijn met de telefoon; stopt met die lijn (wv5216)',
  'server-delen/tel-snelstem.js:stop': 'volgt één lopende autobeurt en stopt met die beurt (eerste zin alvast inspreken, wv5215); plant niets',
  'server-delen/locatie-app.js:locatieAppTik': 'proef locatie in Onderweg: hooguit drie keer per dag om een meting vragen om de antwoordtijd te meten, twee weken lang (wv5311); niets naar David',
  'server-delen/snel-antwoord.js:snelAan': 'mensenlijst en diensten voor het snelle antwoord warm houden in het geheugen (elke 20 min, alleen lezen; wv5214)',
  'server-delen/smal-state-smal-sync.js:pcKlusTik': 'uitslag van een klaargezette werk-pc-klus of late Outlook-opdracht (wv5336) één keer in de app zetten; plant zelf niets (wv5018, geregistreerd in wv5027)',
  'server-delen/kanaalwachtrij-wees.js:account2MeetRonde': 'verbruik van abonnement 2 meten voor /health en de tank (elke 10 min)',   // wv4744: was handwerk
  'server-delen/voor-jou-tabel.js:VJ_KNOPLINK_MOD.tik': 'verlopen Voor jou-knoplinks van schijf opruimen (elk uur)',   // wv4744: was handwerk
  'server-delen/mailman.js:mailmanContactVers': 'contactenlijst van de MailMan-poort vers houden (elk uur, na een fout elke 5 min)',   // wv4735: was handwerk
  'bank-lezer.js:fs.utimesSync': 'slotbestand vers houden zolang een bankronde loopt',
  'beurt-stappen.js:tik': 'stappen van een lopende beurt volgen',
  'codex-mk.js:dood': 'wachthond van een lopende Codex-run',
  'datums.js:veeg': 'geheugen van de datumlezer opruimen',
  'imagine.js:incRonde': 'werkrij van Imagine afwerken (wat in de rij staat, geen rooster)',
  'imagine.js:opruim': 'oude Imagine-bestanden opruimen',
  'omzet.js:rss': 'geheugenwacht van een omzet-kindproces',
  'ophalen.js:mapGrootte': 'downloadgrootte bewaken tijdens het ophalen',
  'personeelsscherm.js:t': 'browsercode van de tv-pagina (draait op het scherm, niet op de pod)',
  'schijfdruk.js:nvTik': 'schijfdrukmeter (eigen proces), meten',
  'schijfdruk.js:tik': 'schijfdrukmeter (eigen proces), meten',
  'schijfdruk.js:vrijTik': 'schijfdrukmeter (eigen proces), vrije ruimte per uur meten (wv5243)',
  'shopper-vergelijk.js:opruimen': 'oude vergelijkingen uit het geheugen opruimen',
  'socev-loper.js:opruimen': 'afgeronde taken van de loper opruimen',
  'studio.js:k.kill': 'Stop-knop tijdens een ffmpeg-taak bewaken',
  'studio.js:vrijRonde': 'werkrij van Studio afwerken (wat in de rij staat, geen rooster)',
  'supervisor.js:DB_NEVEN.forEach': 'uit-schakelaar van de nevenprocessen bewaken',
  'supervisor.js:clearInterval': 'wachten tot het kindproces gestopt is',
  'tabula-loket.js:nu': 'verbinding met het loket levend houden (ping)',
  'tabula-loket.js:tik': 'vangnet van de loketverbinding',
  'server.js:proefOuderNu': 'proefserver stopt als de ouder weg is',
  'server-delen/loper-klant.js:transcriptMtime': 'wachthond van een lopende beurt',   // wv4744: was server.js:transcriptMtime
  'server-delen/tweede-brein-codex.js:transcriptMtime': 'wachthond van een lopende beurt',   // wv4744: was server.js:transcriptMtime
  'server-delen/derde-brein-gemini.js:gespreksMtime': 'wachthond van een lopend gesprek',   // wv4744: was server.js:gespreksMtime
  'server-delen/kanaalwachtrij-wees.js:appLopendLeeft': 'wachthond van een lopende app-beurt',   // wv4744: was server.js:appLopendLeeft
  'server-delen/zoeksnel.js:h.huidig': 'eerste teken van een lopende voorpost meten',
  'server.js:ms': 'eventloop-meter voor /health',
  'server.js:schijfdrukVraag': 'schijfdruk meten voor /health',
  'server.js:dbVraag': 'databank meten voor /health',
  'server-delen/kanaalwachtrij-wees.js:loperPing': 'loper meten voor /health en storing',   // wv4744: was server.js:loperPing
  'server-delen/noodstop.js:Object.keys': 'verlopen sessies en uitdagingen uit het geheugen opruimen',   // wv4744: was server.js:Object.keys
  'server-delen/app-telefoon.js:telOpruim': 'telefoonkoppeling: verlopen codes en wachtende vragen opruimen',   // wv4744: was server.js:telOpruim
  'server-delen/tabs-agents-fase5a.js:appBestandenOpruim': 'app-bestanden ouder dan de bewaartermijn opruimen',   // wv4744: was server.js:appBestandenOpruim
  'server-delen/luisterrij.js:appLuisterOpruimen': 'luisterrij van de app opruimen',   // wv4744: was server.js:appLuisterOpruimen
  'server-delen/verharding-opruimen-drie-lagen.js:opruimJobs': 'afgeronde agent-taken uit het geheugen opruimen',   // wv4744: was server.js:opruimJobs
  'server.js:berichtVeeg': 'oude berichtsporen opruimen',
  'server-delen/kanaalwachtrij-wees.js:weesRonde': 'agents zonder ouder (na een herstart) herkennen',   // wv4744: was server.js:weesRonde
  'server-delen/inhaal-gemiste-weekrondes.js:podKlok.tik': 'de pod-klok zelf; het rooster staat in pod-klok.js KLOKKEN (elke klok is een n8n-werker)',   // wv4744: was server.js:podKlok.tik
  'server-delen/inhaal-gemiste-weekrondes.js:podKlok.opruimen': 'log van de pod-klok inkorten',   // wv4744: was server.js:podKlok.opruimen
  'server-delen/inhaal-gemiste-weekrondes.js:S.podKlokMeetN8n': 'meten of de n8n-workflow van een pod-klok uit staat',   // wv4744: was server.js:podKlokMeetN8n
  'server-delen/argv-detector.js:argvDetTick': 'opdrachtregel van een kindproces volgen',   // wv4744: was server.js:argvDetTick
  'server-delen/tunnel-socev-olares.js:tunnelWacht': 'tunnel meten voor /health',   // wv4744: was server.js:tunnelWacht
  'server.js:autoWacht': 'wachtrij van automatische berichten afwerken',
  'server.js:autoWachtTik': 'wachtrij van automatische berichten afwerken',
};

const WERKERS = N8N.map(function (w) { return Object.assign({ trigger: 'n8n' }, w); }).concat(POD);
const PER_ID = {};
WERKERS.forEach(function (w) { PER_ID[w.id] = w; });
const BEKEND_N8N = new Set(N8N.map(function (w) { return w.n8n; }).concat(OVERIG.map(function (w) { return w.n8n; })));

// ── rooster uit een n8n-workflow (live; alleen de triggerknopen die niet uit staan) ──
const DAGEN = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const twee = function (n) { return String(n).padStart(2, '0'); };
// eenvoudige cron (minuut uur * * dag) in gewone taal; de rest blijft "cron …"
function cronTekst(e) {
  const m = /^(\d{1,2}) (\d{1,2}(?:,\d{1,2})*|\d{1,2}-\d{1,2}) \* \* (\*|[0-7](?:[,-][0-7])*)$/.exec(e);
  if (!m) { const n = /^(\d{1,2}(?:,\d{1,2})*) (\*|\d{1,2}-\d{1,2}) \* \* \*$/.exec(e); return n ? 'elk uur op :' + n[1].split(',').map(twee).join('/:') + (n[2] === '*' ? '' : ' (' + n[2] + ' uur)') : 'cron ' + e; }
  const dag = m[3] === '*' ? 'elke dag' : m[3] === '1-5' ? 'werkdagen' : m[3].split(',').map(function (d) { return /-/.test(d) ? d.split('-').map(function (x) { return DAGEN[Number(x) % 7]; }).join('–') : DAGEN[Number(d) % 7]; }).join('/');
  const uren = /-/.test(m[2]) ? m[2].split('-').map(twee).join('–') + ' uur elk uur op :' + twee(m[1]) : m[2].split(',').map(function (u) { return twee(u) + ':' + twee(m[1]); }).join(', ');
  return dag + ' ' + uren;
}
function intervalTekst(iv) {
  const u = Number(iv.triggerAtHour || 0), m = Number(iv.triggerAtMinute || 0);
  switch (iv.field || 'days') {
    case 'cronExpression': return cronTekst(String(iv.expression || '').trim());
    case 'minutes': return 'elke ' + (iv.minutesInterval || 1) + ' min';
    case 'hours': return (Number(iv.hoursInterval || 1) === 1 ? 'elk uur' : 'elke ' + iv.hoursInterval + ' uur') + (iv.triggerAtMinute != null ? ' op :' + twee(m) : '');
    case 'days': return (Number(iv.daysInterval || 1) === 1 ? 'elke dag ' : 'elke ' + iv.daysInterval + ' dagen ') + twee(u) + ':' + twee(m);
    case 'weeks': return (Array.isArray(iv.triggerAtDay) ? iv.triggerAtDay : [iv.triggerAtDay || 0]).map(function (d) { return DAGEN[Number(d) % 7] || '?'; }).join('/') + ' ' + twee(u) + ':' + twee(m);
    case 'months': return 'dag ' + (iv.triggerAtDayOfMonth || 1) + ' van de maand ' + twee(u) + ':' + twee(m);
    default: return 'rooster (' + String(iv.field).slice(0, 20) + ')';
  }
}
function rooster(wf) {
  const uit = [];
  ((wf && Array.isArray(wf.nodes)) ? wf.nodes : []).forEach(function (n) {
    if (!n || n.disabled) return;
    const t = String(n.type || '');
    if (t === 'n8n-nodes-base.scheduleTrigger') {
      const l = (n.parameters && n.parameters.rule && Array.isArray(n.parameters.rule.interval)) ? n.parameters.rule.interval : [{}];
      l.forEach(function (iv) { uit.push(intervalTekst(iv || {})); });
    } else if (t === 'n8n-nodes-base.cron') uit.push('cron');
    else if (t === 'n8n-nodes-base.webhook' || t === 'n8n-nodes-base.formTrigger') { if (uit.indexOf('op afroep') < 0) uit.push('op afroep'); }
    else if (/telegramTrigger$/i.test(t)) { if (uit.indexOf('bij een bericht') < 0) uit.push('bij een bericht'); }
    else if (t === 'n8n-nodes-base.executeWorkflowTrigger') { if (uit.indexOf('door een andere workflow') < 0) uit.push('door een andere workflow'); }
    else if (t === 'n8n-nodes-base.errorTrigger') { if (uit.indexOf('bij een fout') < 0) uit.push('bij een fout'); }
  });
  return uit.join(' · ').slice(0, 160);
}

// ── hartslagrij → oordeel (mk_hartslag_stand geeft het al; uit een kale tabelrij rekenen we het zelf) ──
function oordeel(r, nu) {
  if (r && ['vers', 'te_laat', 'nooit', 'onbeoordeelbaar'].indexOf(r.oordeel) >= 0) return r.oordeel;
  if (!r || !r.laatste_ronde) return 'nooit';
  const t = Date.parse(r.laatste_ronde);
  if (!isFinite(t)) return 'onbeoordeelbaar';
  return r.drempel_min && nu - t > r.drempel_min * 60000 ? 'te_laat' : 'vers';
}
const ERG = { nooit: 3, te_laat: 2, onbeoordeelbaar: 1, vers: 0 };

// Alleen wat stand nodig heeft van een n8n-workflow (de triggerknopen), zodat de buffer klein blijft
const TRIGGER = /(scheduleTrigger|\.cron|\.webhook|formTrigger|telegramTrigger|executeWorkflowTrigger|errorTrigger)$/i;
function kaal(w) {
  return { id: w.id, name: String(w.name || ''), active: !!w.active, isArchived: !!w.isArchived,
    nodes: (Array.isArray(w.nodes) ? w.nodes : []).filter(function (n) { return n && TRIGGER.test(String(n.type || '')); })
      .map(function (n) { return { type: n.type, disabled: !!n.disabled, parameters: n.type === 'n8n-nodes-base.scheduleTrigger' ? n.parameters : undefined }; }) };
}
// stand(o): o.workflows = de actieve n8n-workflows uit de API ([{id, name, active, nodes}], kaal of volledig) of null bij een meetfout;
// o.hartslag = rijen van mk_hartslag_stand of machinekamer.hartslag, of null; o.nu (ms). Op elk apparaat alles (wv3446: vaste-plektak weg).
// wv4617 (DM12): een n8n-werker waarvan de pod-klok live staat (wv4601, C71 stap a) start de pod zelf; de n8n-workflow staat dan
// bewust uit (de pod start alleen als n8n inactief is). Geen bevinding, geen status 'uit'. o.podKlok = lijst n8n-id's (toets) of het modusbestand.
function podKlokLive(o) {
  if (o && Array.isArray(o.podKlok)) return new Set(o.podKlok);
  try {
    const pk = require('./pod-klok');
    const pad = process.env.POD_KLOK_MODUS || path.join(process.env.KLOKKEN_DIR || '/opt/data/scripts-staat/klokken', 'pod-klok-modus.json');
    const m = pk.leesModus(pad);
    return new Set(pk.KLOKKEN.filter(function (k) { return m[k.klok] === 'live'; }).map(function (k) { return k.id; }));
  } catch (e) { return new Set(); }
}

function stand(o) {
  o = o || {};
  const pkl = podKlokLive(o);
  const nu = o.nu || Date.now();
  if (!Array.isArray(o.workflows)) o = Object.assign({}, o, { workflows: null });   // een vreemde vorm telt als niet gemeten (Opus-review #5)
  if (!Array.isArray(o.hartslag)) o = Object.assign({}, o, { hartslag: null });
  const wf = {};
  (Array.isArray(o.workflows) ? o.workflows : []).forEach(function (w) { if (w && w.id) wf[w.id] = w; });
  const hs = {};
  (Array.isArray(o.hartslag) ? o.hartslag : []).forEach(function (r) { if (r && r.component) hs[r.component] = r; });
  const sch = schakelPerWerker(o.schakelaars);
  const kaarten = WERKERS.map(function (w) {
    const live = w.n8n ? wf[w.n8n] : null;
    const slagen = (w.hartslag || []).map(function (c) {
      const r = hs[c];
      return { c: c, oordeel: o.hartslag ? oordeel(r, nu) : 'onbeoordeelbaar', laatst: r && r.laatste_ronde ? new Date(r.laatste_ronde).toISOString() : null,
        drempel: r && typeof r.drempel_min === 'number' ? r.drempel_min : null };
    });
    let status;
    let sk = sch ? sch[w.id] || null : null;
    // Opus-review wv1733 Z2: een uit-rij terwijl n8n de workflow actief noemt (met de hand aangezet, of de wis mislukte) telt niet
    if (sk && sk.stand === 'uit' && w.n8n && o.workflows && live && live.active) sk = null;
    if (sk && sk.stand === 'uit') status = 'uit door David';
    else if (sk && sk.stand === 'pauze') status = sk.verlopen ? 'pauze voorbij, nog uit' : 'pauze';
    else if (w.n8n && o.workflows && (!live || !live.active) && !pkl.has(w.n8n)) status = 'uit';
    else if (!slagen.length) status = 'geen hartslag';
    else {
      const ergst = slagen.reduce(function (x, s) { return ERG[s.oordeel] > ERG[x] ? s.oordeel : x; }, 'vers');
      status = { vers: 'op tijd', te_laat: 'te laat', nooit: 'nog nooit', onbeoordeelbaar: 'onbekend' }[ergst];
    }
    const laatst = slagen.reduce(function (x, s) { return s.laatst && (!x || s.laatst > x) ? s.laatst : x; }, null);
    const k = { id: w.id, naam: w.naam, soort: w.soort, module: w.module || null, trigger: w.trigger,
      rooster: w.n8n && o.workflows && pkl.has(w.n8n) && !(live && live.active) ? 'pod-klok (n8n staat bewust uit)' : w.n8n ? (live && live.active ? rooster(live) || 'geen rooster (alleen met de hand)' : (o.workflows ? 'staat uit in n8n' : 'n8n nu niet leesbaar')) : (w.rooster || ''),
      actief: w.n8n ? (o.workflows ? (!!(live && live.active) || pkl.has(w.n8n)) : null) : true,
      model: w.model, uitkomst: w.uitkomst, uitzetbaar: w.uitzetbaar !== false, status: status, laatst: laatst, hartslag: slagen,
      manager: w.manager || null, n8n: w.n8n || null,
      // wv1733 (OVIS M4b): schakelaar. kan = wat de knop mag (leeg buiten n8n of als de stand niet leesbaar is)
      schakelaar: sk ? { stand: sk.stand, sinds: sk.sinds || null, tot: sk.tot || null } : null,
      // geen knop voor wat zonder rij al uit staat in n8n (zou toch 409 geven; Opus-review KAN-4)
      kan: !w.n8n || !sch ? [] : sk ? ['aan'] : (o.workflows && !(live && live.active)) ? [] : (w.uitzetbaar === false ? ['pauze'] : ['uit']) };
    k.sessie = w.sessie || null; k.skill = w.skill || null; k.bron = w.bron || null;
    return k;
  });
  const groepen = {};
  SOORTEN.forEach(function (s) { groepen[s] = kaarten.filter(function (k) { return k.soort === s; }); });
  const c = check(o.workflows, o.hartslag, o.schakelaars, pkl);
  return { groepen: groepen, overig: { aantal: OVERIG.length, per_soort: telPer(OVERIG) }, check: c,
    fout: { n8n: o.workflows ? null : 'het rooster uit n8n is nu niet leesbaar', hartslag: o.hartslag ? null : 'de hartslag is nu niet leesbaar',
      schakelaar: sch ? null : 'de schakelaarstand is nu niet leesbaar' } };
}
function telPer(l) { const t = {}; l.forEach(function (w) { t[w.soort] = (t[w.soort] || 0) + 1; }); return t; }

// check: elke actieve n8n-workflow staat in het register (als werker of als overig); elke n8n-werker is actief; elke hartslagcomponent
// hoort bij een werker (proefrijen niet). null-velden = niet gemeten.
function check(workflows, hartslag, schakelaars, pkl) {
  pkl = pkl || new Set();
  const uit = { n8n_actief: null, ontbreekt: null, niet_actief: null, hartslag_zonder_werker: null };
  const sch = schakelPerWerker(schakelaars) || {};   // wv1733: door David uitgezet of gepauzeerd = geen bevinding (wel een verlopen pauze)
  if (Array.isArray(workflows)) {
    const actief = workflows.filter(function (w) { return w && w.active && !w.isArchived; });
    const ids = new Set(actief.map(function (w) { return w.id; }));
    uit.n8n_actief = actief.length;
    uit.ontbreekt = actief.filter(function (w) { return !BEKEND_N8N.has(w.id); }).map(function (w) { return { id: w.id, naam: String(w.name || '').slice(0, 80) }; });
    uit.niet_actief = N8N.filter(function (w) { return !ids.has(w.n8n) && !w.bewust_uit && !pkl.has(w.n8n) && !(sch[w.id] && sch[w.id].geldig && !sch[w.id].verlopen); }).map(function (w) { return { id: w.n8n, naam: w.naam }; })
      .concat(OVERIG.filter(function (w) { return !ids.has(w.n8n) && !w.bewust_uit; }).map(function (w) { return { id: w.n8n, naam: w.naam, overig: true }; }));
  }
  if (Array.isArray(hartslag)) {
    const gekend = new Set();
    WERKERS.forEach(function (w) { (w.hartslag || []).forEach(function (c) { gekend.add(c); }); });
    uit.hartslag_zonder_werker = hartslag.filter(function (r) { return r && r.component && !/proef/i.test(r.component) && !gekend.has(r.component); })
      .map(function (r) { return String(r.component).slice(0, 60); });
  }
  return uit;
}

// ── schakelaar (wv1733, OVIS M4b; ontwerplijnen § 6.2) ──
// Stand in Supabase machinekamer.schakelaar (RPC mk_schakelaar_stand → {rijen}); geen rij = aan. uit = n8n gedeactiveerd door David
// (één knop), pauze = 1 uur uit voor wat niet uit mag (kanalen, back-ups, beveiliging; vingerafdruk), daarna zet de pod hem zelf aan.
// Aanzetten altijd met vingerafdruk. Alleen n8n-werkers: pod-werkers krijgen hun schakelaar in een volgende stap.
function schakelPerWerker(rijen) {
  if (!Array.isArray(rijen)) return null;
  const m = {};
  rijen.forEach(function (r) { if (r && typeof r.werker === 'string' && (r.stand === 'uit' || r.stand === 'pauze')) m[r.werker] = r; });
  return m;
}
const SCHAKEL_ACTIES = ['uit', 'aan', 'pauze'];
// schakelKeuze(werker, actie, huidige rij of null) → { fout, status } of { actie, vers, al }
function schakelKeuze(w, actie, sk) {
  if (!w) return { fout: 'onbekende werker', status: 404 };
  if (SCHAKEL_ACTIES.indexOf(actie) < 0) return { fout: 'ongeldige keuze', status: 400 };
  if (!w.n8n) return { fout: w.naam + ' draait niet in n8n; zijn schakelaar volgt', status: 409 };
  if (actie === 'aan') return sk ? { actie: 'aan', vers: true } : { actie: 'aan', al: true };
  if (sk) return sk.stand === actie ? { actie: actie, al: true } : { fout: 'staat al ' + (sk.stand === 'uit' ? 'uit' : 'op pauze') + '; zet hem eerst aan', status: 409 };
  if (actie === 'uit' && w.uitzetbaar === false) return { fout: w.naam + ' mag niet uit (kanaal, back-up of beveiliging); alleen pauze van een uur', status: 409 };
  if (actie === 'pauze' && w.uitzetbaar !== false) return { fout: 'pauze is alleen voor wat niet uit mag; gebruik uitzetten', status: 409 };
  return { actie: actie, vers: actie === 'pauze' };
}
const PAUZE_MS = 60 * 60 * 1000;

// ── 00_Systeem/Ploeg.md (gegenereerd; zelfde patroon als de Datakaart) ──
const AMS_TIJD = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const cel = function (s) { return String(s == null ? '' : s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim(); };
// ── wv4731 (systeemreview C1d): één planner-register. Per werker langs welke van de vier manieren hij gepland wordt, en één tabel
// "wat wanneer draait" over alle vier. Rooster komt uit stand() (n8n live, pod-klok, pod-code en werkvoorraad als tekst).
const MANIER = { 'n8n': 'n8n-rooster', 'pod-klok': 'pod-klok', 'pod': 'pod-code', 'werkvoorraad': 'werkvoorraad-reeks' };
const AFROEP = /^(op afroep|bij een bericht|door een andere workflow|bij een fout|geen rooster|uit in n8n|\(n8n niet gemeten\))/;
function manierVan(k) {
  if (k.trigger === 'tikker') return k.id === 'agents' ? null : 'werkvoorraad';
  if (k.trigger === 'pod' || k.trigger === 'pod-tijdklok') return 'pod';
  if (/^pod-klok/.test(String(k.rooster || ''))) return 'pod-klok';
  if (k.actief === false || AFROEP.test(String(k.rooster || '')) || !k.rooster) return null;
  return 'n8n';
}
function planners(st) {
  const alle = [];
  SOORTEN.forEach(function (s) { (st.groepen[s] || []).forEach(function (k) { const m = manierVan(k); if (m) alle.push({ k: k, m: m }); }); });
  const per = {}; alle.forEach(function (x) { per[x.m] = (per[x.m] || 0) + 1; });
  const klokWerker = WERKERS.reduce(function (a, w) { return a + (w.klokken || []).length; }, 0);
  const r = ['## Planners: wat wanneer draait', '',
    '> Eén register voor de vier manieren van plannen (wv4731). Nieuwe klok = nieuwe werker in `claudebot-src/werkers.js`: n8n-workflow (de',
    '> Data Manager meldt elke actieve workflow buiten het register), pod-klok (`pod-klok.js`, elke klok is een n8n-werker), een klok in de',
    '> pod-code (veld `klokken`; `node tools/klokken.js --toets` in CI en de uitrolpoort weigert een setInterval buiten het register) of een',
    '> werkvoorraad-reeks (veld `reeks`).', '',
    '**Stand:** ' + ['n8n', 'pod-klok', 'pod', 'werkvoorraad'].map(function (m) { return (per[m] || 0) + ' ' + MANIER[m]; }).join(', ') +
      '. Klokken in de pod-code: ' + klokWerker + ' bij een werker, ' + Object.keys(KLOK_INTERN).length + ' soorten huishoudtimers (wachthond, opruimen, meten);' +
      ' de rest van vóór 9-12 staat op `klokken-handwerk.txt` en mag alleen krimpen.', '',
    '| Manier | Werker | Rooster |', '|---|---|---|'];
  const volg = { 'n8n': 0, 'pod-klok': 1, 'pod': 2, 'werkvoorraad': 3 };
  alle.sort(function (a, b) { return volg[a.m] - volg[b.m] || String(a.k.naam).localeCompare(String(b.k.naam), 'nl'); });
  let pk = {};
  try { require('./pod-klok').KLOKKEN.forEach(function (k) { pk[k.id] = k.cron; }); } catch (e) { pk = {}; }
  alle.forEach(function (x) {
    const rooster = x.m === 'pod-klok' && x.k.n8n && pk[x.k.n8n] ? cronTekst(pk[x.k.n8n]) + ' (n8n staat bewust uit)' : x.k.rooster;
    r.push('| ' + [MANIER[x.m], x.k.naam, rooster].map(cel).join(' | ') + ' |');
  });
  r.push('');
  return r;
}
function markdown(st, datum) {
  const r = ['---', 'type: systeem', 'onderwerp: Ploeg — alle agents, wachters, managers en routines (gegenereerd)', 'updated: ' + datum,
    'bron: claudebot-src/werkers.js (register) + n8n (rooster, aan/uit) + machinekamer.hartslag', '---', '',
    '# Ploeg', '', '> Gegenereerd door `werkers.js ronde` in de Data Manager-ronde (DM12). Niet met de hand bewerken: wijzig het register',
    '> `claudebot-src/werkers.js` (review + uitrol). Ontwerp: [[01_Ontwikkeling/OVIS - ontwerplijnen (bouwplan 24-10-2026)]] § 6.', ''];
  const c = st.check;
  r.push('**Stand ' + datum + ':** ' + SOORTEN.map(function (s) { return st.groepen[s].length + ' ' + SOORT_NAAM[s].toLowerCase(); }).join(', ') +
    '; daarnaast ' + st.overig.aantal + ' kanalen, luiken en JIMMY-stromen in n8n. ' +
    (c.n8n_actief == null ? 'n8n niet gemeten.' : c.n8n_actief + ' actieve n8n-workflows, ' + c.ontbreekt.length + ' niet in het register, ' +
      c.niet_actief.length + ' uit of weg.') + (c.hartslag_zonder_werker && c.hartslag_zonder_werker.length ? ' Hartslag zonder werker: ' + c.hartslag_zonder_werker.join(', ') + '.' : ''), '');
  planners(st).forEach(function (x) { r.push(x); });
  SOORTEN.forEach(function (s) {
    r.push('## ' + SOORT_NAAM[s] + ' (' + st.groepen[s].length + ')', '', '| Werker | Module | Rooster | Model | Hartslag | Uitkomst | Uitzetbaar |', '|---|---|---|---|---|---|---|');
    st.groepen[s].forEach(function (k) {
      r.push('| ' + [k.naam + (k.n8n ? ' (`' + k.n8n + '`)' : ''), k.module || '—', k.rooster, k.model,
        k.status + (k.laatst ? ', ' + AMS_TIJD.format(new Date(k.laatst)) : ''), k.uitkomst, k.uitzetbaar ? 'ja' : 'nee (alleen pauze)'].map(cel).join(' | ') + ' |');
    });
    r.push('');
  });
  if (c.ontbreekt && c.ontbreekt.length) {
    r.push('## Niet in het register', '');
    c.ontbreekt.forEach(function (w) { r.push('- ' + cel(w.naam) + ' (`' + w.id + '`)'); });
    r.push('');
  }
  return r.join('\n') + '\n';
}

// ── CLI voor de Data Manager-ronde (en de machinekamer): node werkers.js ronde [--md <pad>] [--json <pad>] ──
// Leest n8n (N8N_API_URL of N8N_MCP_URL + N8N_API_KEY) en de hartslag (eigen databank via /app/sb-sql, SB_SQL_LOKAAL=1, alleen een SELECT).
// Uitvoer: de check als JSON op stdout. Exit 0 = alles in het register, 1 = bevinding, 2 = meetfout.
async function haalN8n() {
  const u = String(process.env.N8N_API_URL || process.env.N8N_MCP_URL || ''), i = u.indexOf('/mcp');
  const basis = (i > 0 ? u.slice(0, i) : u).replace(/\/$/, ''), k = process.env.N8N_API_KEY;
  if (!basis || !k) throw new Error('n8n-API niet ingesteld (N8N_API_URL/N8N_MCP_URL + N8N_API_KEY)');
  const uit = [];
  let cursor = null;
  for (let n = 0; n < 40; n++) {
    const r = await fetch(basis + '/api/v1/workflows?limit=25&active=true&excludePinnedData=true' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      { headers: { 'X-N8N-API-KEY': k, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('n8n http ' + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.data)) throw new Error('n8n: antwoord zonder lijst');
    j.data.forEach(function (w) { if (w && w.active && !w.isArchived) uit.push(kaal(w)); });
    cursor = j.nextCursor;
    if (!cursor) return uit;
  }
  throw new Error('n8n: meer dan 40 pagina\'s');
}

// wv3180/wv3896: beheer-SQL alleen nog met SB_SQL_LOKAAL=1 via /app/sb-sql (eigen Postgres
// over de socket, zelfde uitvoervorm). Geeft een Response; null = geen toegang. Kindproces met minimale omgeving, query via stdin.
function sbBeheerKan() {
  return process.env.SB_SQL_LOKAAL === '1';   // wv3896: de Management-API-terugval naar het oude Supabase-project is weg
}
function sbBeheerQuery(sql, opties) {
  const o = opties || {};
  const ms = o.ms || 20000;
  if (process.env.SB_SQL_LOKAAL === '1') {
    return new Promise(function (resolve) {
      let uit = '', fout = '', klaar = false;
      const einde = function (st, t) { if (klaar) return; klaar = true; clearTimeout(klok); resolve(new Response(t, { status: st, headers: { 'content-type': 'application/json' } })); };
      const k = require('child_process').spawn(process.env.SB_SQL_BIN || '/app/sb-sql', [], { stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || '/opt/data', SB_SQL_TIMEOUT_MS: String(ms) } });
      const klok = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} }, ms + 2000);
      k.stdout.on('data', function (d) { uit += d; });
      k.stderr.on('data', function (d) { if (fout.length < 8192) fout += d; });
      k.on('error', function () { einde(503, JSON.stringify({ message: 'Failed to run sql query: sb-sql niet te starten' })); });
      k.on('close', function (code) {
        if (code === 0) return einde(201, uit || '[]');
        let msg = 'sb-sql faalde'; try { msg = JSON.parse(fout.trim().split('\n').pop()).message || msg; } catch (e) {}
        einde(code === null ? 504 : 400, JSON.stringify({ message: 'Failed to run sql query: ' + msg }));
      });
      k.stdin.on('error', function () {});
      k.stdin.end(sql);
    });
  }
  return Promise.resolve(null);   // wv3896: zonder SB_SQL_LOKAAL geen toegang (geen terugval naar Supabase meer)
}
async function haalHartslag() {
  if (!sbBeheerKan()) throw new Error('geen eigen databank (SB_SQL_LOKAAL)');
  const r = await sbBeheerQuery('select component, drempel_min, laatste_ronde, minuten_sinds, oordeel from public.mk_hartslag_stand()', { ua: 'socev-werkers/1.0', ms: 30000 });
  if (!r.ok) throw new Error('supabase http ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('supabase: antwoord is geen lijst');
  return j;
}
// wv1733: schakelaarstand (dezelfde RPC als de pod); fout = null, dan telt een uitgezette werker als 'uit of weg' en staat er een fout bij
async function haalSchakelaars() {
  if (!sbBeheerKan()) throw new Error('geen eigen databank (SB_SQL_LOKAAL)');
  const r = await sbBeheerQuery('select public.mk_schakelaar_stand() as s', { ua: 'socev-werkers/1.0', ms: 30000 });
  if (!r.ok) throw new Error('supabase schakelaar http ' + r.status);
  const j = await r.json();
  const s = Array.isArray(j) && j[0] ? j[0].s : null;
  if (!s || !Array.isArray(s.rijen)) throw new Error('supabase: schakelaarstand zonder rijen');
  return s.rijen;
}
async function cli(argv) {
  const arg = function (n) { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  if (argv[0] !== 'ronde') { process.stderr.write('gebruik: node werkers.js ronde [--md <pad>] [--json <pad>]\n'); return 2; }
  let wf = null, hs = null;
  const fout = [];
  try { wf = await haalN8n(); } catch (e) { fout.push(String(e.message || e)); }
  try { hs = await haalHartslag(); } catch (e) { fout.push(String(e.message || e)); }
  let sk = null;
  try { sk = await haalSchakelaars(); } catch (e) { fout.push(String(e.message || e)); }
  const st = stand({ workflows: wf, hartslag: hs, schakelaars: sk });
  const datum = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(st, null, 1));
  if (arg('--md') && wf) {
    const md = markdown(st, datum);
    // vault-veilig.js staat in dezelfde release (byte-gelijk aan de mk-scripts-kopie); zonder die module niet schrijven (Opus-review wv1707 #2)
    let VV = null;
    try { VV = require(path.join(__dirname, 'vault-veilig.js')); } catch (e) { VV = null; }
    if (!VV || typeof VV.schrijf !== 'function') { fout.push('vault-veilig.js ontbreekt: Ploeg.md niet geschreven'); }
    else VV.schrijf(arg('--md'), md);
  }
  const telling = {}; SOORTEN.forEach(function (s) { telling[s] = st.groepen[s].length; });
  process.stdout.write(JSON.stringify({ datum: datum, telling: telling, overig: st.overig.aantal, check: st.check, fout: fout }, null, 1) + '\n');
  if (fout.length || st.check.n8n_actief == null || st.check.hartslag_zonder_werker == null) return 2;
  return st.check.ontbreekt.length || st.check.niet_actief.length || (st.check.hartslag_zonder_werker || []).length ? 1 : 0;
}

module.exports = { WERKERS: WERKERS, OVERIG: OVERIG, KLOK_INTERN: KLOK_INTERN, SOORTEN: SOORTEN, PER_ID: PER_ID, rooster: rooster, intervalTekst: intervalTekst, oordeel: oordeel,
  stand: stand, check: check, markdown: markdown, planners: planners, manierVan: manierVan, kaal: kaal, schakelKeuze: schakelKeuze, schakelPerWerker: schakelPerWerker, PAUZE_MS: PAUZE_MS };

if (require.main === module) cli(process.argv.slice(2)).then(function (c) { process.exitCode = c; }, function (e) { process.stderr.write(String(e && e.stack || e) + '\n'); process.exitCode = 2; });
