'use strict';
// studio.js — tab Studio in de Socev-app (wv707, fase 1, 21-10-2026).
// Bouwplan: vault 01_Ontwikkeling/Studio - ComfyUI in de Socev-app (bouwplan 21-10-2026).md (§ 4 ontwerp, § 5 techniek, § 7 veiligheid).
//
// WAAROM. David (21-10): één tab om beeld en geluid te maken: flow kiezen, paar velden, Maak, resultaat in de app. Fase 1 = alleen
// GRATIS motoren; betaalde diensten (ElevenLabs, OpenAI, Gemini via Router) komen in fase 2 met eigen sleutels en plafonds.
//
// MOTOREN (fase 1).
// - router: Olares Router (https://f3395cd5.<olares>/v1). Elk FlowStudio-project dat David publiceert, verschijnt in /v1/models
//   als model "Olares/<project-id>" met een formulier in flowstudio.parameters; Studio toont het vanzelf als flow ("flows toevoegen
//   zonder code" = via FlowStudio). Alleen owned_by Olares (lokaal, gratis); betaalde aanbieders blijven buiten de catalogus. Altijd met
//   de eigen sleutel router_studio_key uit de kluis (gelezen op het moment van de aanroep, nooit gelogd); zonder sleutel staat de flow
//   op "wacht op sleutel" en gaat er niets naar Router. Beeld: POST /v1/images/generations met Prefer: respond-async, pollen op de
//   Location (of /v1/images/generations/<id>), dan outputs[].content_url ophalen. Die vorm komt uit een openbaar voorbeeld
//   (github.com/RonnyPfannschmidt/homelab-images, routerimages.py) en GET-metingen op 21-10; de eerste echte aanroep meet hem.
//   Muziek (mode music_generation, wv736): zelfde vorm op /v1/music/generations (GET /v1/music/generations/<id> bestaat, gemeten
//   22-10); de eerste echte aanroep is de meting.
//   GEHEUGEN (wv736). FlowStudio start per project een motor die veel servergeheugen wil (OpenMOSS en MiniMax: estHostMemMib 49152);
//   is dat er niet, dan faalt de taak pas na precies 10 min met engine_host_mem_unavailable (gemeten 21/22-10). Daarom leest de pod
//   vóór het indienen FlowStudio GET /api/projects/<id> (zonder login, zonder sleutel) en vergelijkt estHostMemMib met MemAvailable
//   uit /proc/meminfo (in de pod = de hele machine). Te weinig en de motor staat op "standby": meteen mislukt, niets naar Router.
//   Kan FlowStudio of meminfo niet gelezen worden, of draait de motor al (status niet standby): niet blokkeren (oude gedrag).
//   ONZEKER: FlowStudio's eigen maat is niet bekend. Zijn veld availableHostMemMib (85.889) is statisch, niet live (MemAvailable was
//   toen 22 GiB); misschien rekent hij met Kubernetes-reserveringen in plaats van MemAvailable. De controle is dus een NOODZAKELIJKE
//   voorwaarde: genoeg MemAvailable garandeert niet dat de motor start, te weinig betekent wel (vrijwel) zeker dat hij niet start.
// - piper: Piper op de pod (/opt/data/piper, stem nl_NL-ronnie-medium, CPU), tekst → WAV. Proefstem, geen GPU.
// - comfyui: rechtstreeks ComfyUI (https://d9ce03380.<olares>), alleen als terugval. Elke flow gaat vóór elk indienen door de
//   knopentoets (KNOPEN hieronder: vaste lijst in de pod, niet in de flow) en /object_info; Save → Preview (fotoflows sinds wv2983:
//   Save/Preview → SaveImageWebsocket, resultaat over de websocket, niets in ComfyUI's tijdelijke map; eigen /history-regel na elke
//   taak gewist); de taak wacht als ComfyUI
//   iets anders doet (gedeeld met Davids browser) en onderbreekt alleen zijn eigen prompt_id; /free alleen bij een lege rij.
//
// GRENZEN. 1 taak tegelijk, hooguit 5 in de rij, 30 per dag (Europe/Amsterdam), max_seconden per flow. Een flow op "proef" draait
// alleen met een verse vingerafdruk per keer; Activeer (ook met vingerafdruk) zet hem op actief. Resultaten via de BESTAANDE
// bewaarfunctie van de tab Bestanden (deps.bewaar = appBewaar in server.js: jobmap van 16 hex, b/<n>, meta.json, 30 dagen).
// Per taak één auditregel zonder prompttekst. ComfyUI, FlowStudio en Router worden nooit gestart, gestopt of gewijzigd.
//
// BANDJES (wv743; bouwplan "Bandjes - mini-app voor telefoonbandjes (bouwplan 22-10-2026)" § 5.4). De mini-app Bandjes (bandjes.js)
// gebruikt deze motorlaag: zelfde wachtrij, grenzen, vingerafdruk-regel en Bestanden. Vijf raakpunten: (1) flows met "verborgen": true
// staan niet in de Studio-lijst; (2) een flow met "telefoonversie": true krijgt vóór het bewaren de twee telefoonversies (audio.js; mislukt
// dat, dan wordt het origineel toch bewaard met een noot); (3) een taak kan een `bron` dragen ({ soort: 'bandje', praktijk, bandje,
// versie, tekst_hash, stem }), alleen vanuit de server (derde argument van maak, nooit uit de invoer van de app); (4) het label in
// Bestanden komt dan uit die bron ("tolgaarde · tg-buiten · v3"); (5) deps.naKlaar(taak) na afloop, los en met eigen catch, zodat een
// fout daarin nooit de afronding raakt die de wachtrij vrijgeeft.
//
// GEHEUGEN-TAKEN (wv2984, OVIS Imagine fase 1; ontwerp mk-scripts/ovis-imagine/ontwerp-incognito.md). maakGeheugen() neemt een foto als
// Buffer (van imagine.js, nooit uit de app rechtstreeks) en levert het resultaat als Buffer terug aan een callback: geen werkmap, geen
// Bestanden, nooit in taken.json (st.geheugen i.p.v. st.taken), wel dezelfde rij en hetzelfde slot (één taak tegelijk met de Studio).
// Alleen fotoflows met websocket-uitvoer (zonder SaveImageWebsocket in ComfyUI: geweigerd, nooit de Preview-weg). Pillow via een pijp
// (studio-beeld.py pijp-*: stdin → fd 3), dus ook geen tijdelijk bestand. Een GEHEIME taak (incognito) daarbovenop:
//   - audit en log alleen { soort: 'incognito', uitkomst, duur_s }; geen flow, taak-id, maten, reden of meting; fout() alleen vaste teksten;
//   - de pod kiest zelf de ComfyUI-prompt-id en zet hem VÓÓR het indienen in het merkbestand (deps.merk, 0600: alleen prompt-id's en of
//     /free nog moet). Lukt dat schrijven niet, dan niets indienen. Een id gaat pas uit het merk als zijn geschiedenisregel aantoonbaar weg
//     is; /free (ook de uitvoercache van ComfyUI) alleen bij een lege rij. geheimNaloop() doet dat elke minuut, bij Alles wissen en na
//     een herstart (merk gelezen bij het laden); tot het merk leeg is en de invoer 1×1 is: nog_te_wissen.
//
// FOTO'S → 3D (wv3272, InfiniSplat fase 2 rij A, 17-11-2026; ontwerp /opt/data/mk-opdrachten/wv3270-splat-fase2/ontwerp.md, Codex r1 verwerkt).
// Vijfde motor `splat`: de Olares-app `splat` (eigen videokaart) rekent een 3D-scène (Gaussian splats) uit 2–32 foto's. Veldsoort `beelden`
// (één per flow, alleen bij motor splat): { immich_album: <uuid> } (de pod kiest uit het album alleen beelden, op opnametijd, gelijkmatig
// hooguit 32) of { immich: [<uuid>, …] } (2–32, uniek). De asset-ids staan alleen in het geheugen van dit proces (st.splatIds), nooit in
// taken.json, audit of log; daar staan alleen aantal en bron (album|los). De motor (motorSplat):
//   poort   ruimte (scènes samen + 1 GB ≤ 10 GB, schijf ≥ 5 GB vrij), hartslag van de app (taken/.loper.json ≤ 60 s oud), VRAM via dezelfde wacht
//           als ComfyUI-flows (rij leeg, vrij ≥ gpu_mib_schatting, hooguit 30 min);
//   foto's  Immich (origineel jpg/png/webp ≤ 20 MB, anders het grote voorbeeld) → studio-beeld.py splat-voor (rechtop, ≤ 1600 px, JPEG 92
//           zonder metadata, getoetst op APP1/APP2/APP13) → taakmap st-<id>.nieuw → rename (protocol van de proef, Systeemoverzicht);
//   volgen  elke POLL stand.json/klaar.json (O_NOFOLLOW, ≤ 64 kB); niet geclaimd binnen 2 min = weg + mislukt; grens 16 min;
//   stop    leeg `stop` in de taakmap; het slot gaat pas vrij als de app het bevestigt (klaar.json, of hartslag bezig:false ná het verzoek).
//           Geen bevestiging binnen 2 min: taak mislukt, st.splatHangt houdt de rij dicht; de minuutronde kijkt verder. Hartslag > 10 min weg:
//           box-rij, en dan mogen ComfyUI/Imagine weer (splat-taken blijven geweigerd tot de app terug is) (review r1 MOET 2);
//   netwerk netwerkpogingen > 0 of een adres buiten 10.233.0.0/16 en 192.168.20.54 = mislukt + box-rij (ontwerp § 2);
//   inpakken scene.ply via een fd gekopieerd naar /opt/data/splats/<id>/ruw.ply (review r1 MOET 1), splat-transform 2.6.0 (CPU, nice 10):
//           vol.sog (≤ 3 mln puntjes) en licht.sog (1 mln), kaart.json met controlegetallen; de taakmap (met Davids foto's) meteen weg;
//           na het inpakken opnieuw gemeten: boven het plafond gaat ruw.ply meteen weg (review r1 ZOU 1);
//   Bestanden alleen voorbeeld.jpg (zodat de resultaatkaart werkt); de scène zelf via GET /app/studio/splat/<id>/<licht|vol>.sog.
// Opruimen (minuutronde): ruw.ply na 30 dagen; st-*-mappen van geen lopende taak, ouder dan 1 uur, alleen na klaar.json of als de app
// niet (meer) bezig is. Een scène blijft tot David hem wist (POST /app/studio/splat/<id>/verwijder: map + voorbeeld in Bestanden).
// Hulpstukken voor de gedeelde taakmap: studio-splat.js (ontbreekt die, dan staat de flow op "kapot", de rest van Studio werkt gewoon).
//
// PANORAMA (wv4654, vervolg op wv4633, 7-12-2026). Zesde motor `panorama`: dezelfde Olares-app (loper 0.3.0) met taaksoort "panorama" (AnyStitch v1:
// Depth Anything 3 schat diepte en camerastand, FLUX.2-klein schildert de naden dicht). Alleen privé (FLUX Non-Commercial, DA3 CC BY-NC).
// Flow ingebouwd (PANORAMA_FLOW, één keer neergezet). Veld `beelden` met 2–8 foto's (heel album van hooguit 8, of los in de volgorde waarin
// David ze koos; geen filmpje), keuze projectie cylindrical (standaard) of rectilinear. motorPanorama hergebruikt de stukken van motorSplat:
//   splatPoort (hartslag, ComfyUI-rij leeg, VRAM ≥ gpu_mib_schatting), splatFotosKlaar (Immich → splat-voor: rechtop, ≤ 1600 px, zonder
//   metadata; nooit kleiner dan 1024, een kleinere foto blijft zo; daarna de toets op dezelfde beeldverhouding ± 1 %, anders mislukt zonder
//   dat er iets naar Olares ging),
//   taakmap st-<id> met taak.json { soort, projectie, doelbeeld: avg } en invoer/01.jpg … (volgorde = keuze), splatVolg (fase uit stand.json,
//   bv. "schilderen tegel 2"; grens 62 min, de loper stopt zelf na 60), netwerktoets met alleen_hami: het rekenproces mag alleen de verbinding
//   van Olares' GPU-deler naar zijn scheduler hebben (tcp 10.233.x.x:6000), netwerkpogingen 0.
//   Uitkomst uit/panorama.png via een fd-kopie naar de taakmap van de pod, de gedeelde taakmap (met Davids foto's) meteen weg; PNG > 20 MB
//   wordt JPEG 92 (studio-beeld.py pano-jpeg). Bestanden: alleen panorama.png (gemeten 7-12: 1,5–1,7 MB bij 2 en 8 foto's).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
let splatModCache = null;
function splatLib() { if (splatModCache === null) { try { splatModCache = require('./studio-splat.js'); } catch (e) { splatModCache = false; } } return splatModCache || null; }

const GRENS = { rij: 5, per_dag: 30, tekst_max: 3000, aantal_max: 4, bestand_max: 20 * 1024 * 1024, taken_bewaar_ms: 30 * 86400000 };
const ROUTER_MODELLEN_MS = 60 * 1000;
const OBJECT_INFO_MS = 10 * 60 * 1000;
const COMFY_WACHT_MAX_MS = 30 * 60 * 1000;    // zo lang wacht een taak op een lege ComfyUI-wachtrij / genoeg vrij VRAM
const COMFY_WACHT_STAP_MS = 15 * 1000;
const COMFY_FREE_NA_MS = 10 * 60 * 1000;
const COMFY_HARTSLAG_MS = 10 * 60 * 1000;     // wv5167
const POLL_MS = 3000;
// ── Veldsoort 'beeld' (wv2482, fotoherstel fase 1, 7-11-2026; ontwerp "Studio - fotoherstel op Olares (ontwerp 5-11-2026)" § 7) ──
// De app zet de foto via de bestaande /app/upload/<beurt>/<n> klaar en noemt in maak alleen { n }; server.js geeft hem via ctx.neemUpload.
// De pod toetst hem (type uit de bytes, ≤ 20 MB, volledig decoderen met Pillow in studio-beeld.py, ≤ 50 MP), verkleint hem tot de grens
// van de stand (standaard 4 MP; een flow mag lager, per keuze bv. ×4 → 1 MP) en zet hem in ComfyUI onder ÉÉN vaste naam (overwrite;
// er draait één taak tegelijk). Na afloop, ook bij fout of stop, overschrijft de pod die naam met een leeg beeld van 1×1: in ComfyUI's
// invoermap staat zo nooit meer dan de foto van de lopende taak. Lukt dat niet (ComfyUI weg, pod herstart), dan blijft een vlag staan en
// probeert vrijRonde het elke minuut opnieuw. Een LoadImage in een flow mag alleen die vaste naam lezen (geen andere bestanden van
// ComfyUI). Uitvoer: hooguit 16 MP; groter dan 10 MB wordt JPEG 92 (Bestanden en de telefoon). De invoer gaat als voor.<ext> mee naar
// Bestanden (voor/na-schuif in de app), het resultaat als na-<n>.<ext>. Nooit een bestandsnaam of beeld in een log of audit.
const BEELD = { naam: 'fotoherstel-invoer.png', map: 'studio', max_bytes: 20 * 1024 * 1024, max_mp_in: 4, max_mp_uit: 16,
  uit_lees_max: 96 * 1024 * 1024, jpg_boven: 10 * 1024 * 1024, py_ms: 120 * 1000 };
// ── Geheugenpoort voor zware ComfyUI-flows (wv2679, 7-11-2026; ontwerp fotoherstel § 10 "Krassen weg weer aan") ──
// Aanleiding: Qwen-Image-Edit (foto-herstel) liet 7-11 13:56 het geheugen van Olares vollopen; Olares stopte toen het lokale taalmodel.
// Gemeten 7-11 20:05 (taalmodel uit): VRAM vrij 23,7 → 3,8 GB, ComfyUI-RAM vrij 55,6 → 20,4 GB, MemAvailable machine 69 → 54 GB;
// na POST /free weer 59,8 GB / 69 GB. Het VRAM-cijfer van ComfyUI zag het draaiende taalmodel NIET (13:40: 23,7 GB vrij terwijl het
// liep), dus die toets alleen beschermt niet. Een flow met ram_mib_schatting > 0 krijgt daarom vóór elke run (bij een lege rij):
//   1. zonder_taalmodel: true → GET <taalmodel>/health. ALLEEN een volledig gelezen 503 met lege body telt als 'uit' (zo antwoordt
//      Olares voor een gestopte app, gemeten 7-11). Al het andere — 2xx, 503 mét tekst (llama.cpp laadt), redirect, 401/403, 502/504,
//      onleesbare body, time-out — = geweigerd (review wv2679 MOET 1: liever niets dan het geheugen vol).
//   2. ComfyUI ram_free ≥ ram_mib_schatting, MemAvailable van de machine (/proc/meminfo, in de pod = Olares) ≥ ram_mib_schatting +
//      host_marge_mib, en VRAM vrij ≥ gpu_mib_schatting. Te weinig: één keer POST /free (alleen bij een lege rij) en opnieuw meten;
//      nog te weinig = geweigerd in gewone taal (niet 30 min wachten zoals bij gewone flows).
//   3. vrij_na: true → na elke run (ook bij fout of stop) POST /free als de rij leeg is, zodat de gewichten niet in het RAM blijven.
//   Restrisico (review wv2679 MOET 2, niet op te lossen): ComfyUI kent geen slot, en Davids browser gebruikt hem rechtstreeks. Binnen
//   de pod draait één Studio-taak tegelijk; vlak vóór elke /free wordt de rij opnieuw gelezen, en direct ná het indienen nog eens:
//   staat er dan ander werk vóór of naast de onze, dan haalt de pod zijn eigen taak weg en weigert. ComfyUI voert taken één voor één
//   uit en /free pas tussen twee taken (het onderbreekt niets); werk dat ná ons binnenkomt wacht tot wij klaar zijn.
const GEHEUGEN = { host_marge_mib: 10000, taalmodel: 'https://366ada1d.primumnonnocere.olares.com', taalmodel_ms: 8000, na_free_ms: 3000 };
// Voorbewerking van de foto vóór ComfyUI (wv2679), per keuze-optie, alleen uit deze vaste lijst (studio-beeld.py 'voor'):
//   grijs-niveaus: grijs + niveaus (1 %–99 %) gemeten in het binnenste zonder egale scanrand, toegepast op het hele beeld (maten gelijk).
//   Gemeten op drie publieke foto's als vale sepia-scan: DDColor gaf zonder dit een roze/bruine waas (tinten 1–3, 'warm' tot 97 %),
//   met dit echte kleuren (tinten 5–6). Het voor-beeld in Bestanden blijft het origineel.
const VOORBEWERKING = ['grijs-niveaus'];
// ── Immich als bron en bestemming (wv2614, fotoherstel fase 2; ontwerp § 6/§ 7; David Ja 7-11-2026 08:00) ──
// BRON. In het fotoveld kan de app in plaats van { n } ook { immich: <asset-id> } sturen (albums en miniaturen via /app/studio/immich/*).
// De pod haalt dan zelf het ORIGINEEL (GET /api/assets/<id>/original) als dat een foto in jpg/png/webp is van ≤ 20 MB; anders (HEIC, RAW,
// groter) het grote voorbeeldbeeld van Immich (± 1440 px), met die melding als noot. Daarna precies dezelfde toets als een upload.
// BESTEMMING. "Zet in Immich" bij een klaar resultaat: de pod uploadt het na-bestand uit Bestanden als NIEUWE foto (naam
// socev-studio-<taak>.<ext>, opnamedatum van het origineel, beschrijving "Hersteld met AI (<model>), …" als de flow een ai_model noemt),
// maakt een stapel (nieuw bovenop, origineel eronder) als het origineel nog geen stapel heeft, en zet de nieuwe foto in dezelfde albums als
// het origineel. Bij een upload als bron: alleen in het album dat David kiest. Het origineel wordt nooit gewijzigd of verwijderd (witte
// lijst in immich.js). Eén keer per taak (taak.immich); in log en audit alleen taak-id en tellingen, nooit albumnamen of asset-ids.
const IMMICH = { albums_max: 20, fotos_max: 500, upload_max: 25 * 1024 * 1024, nieuwste: 24 };   // wv4173: nieuwste = rij in de kiezer
// ── Video (wv3266, OVIS Imagine "Laat bewegen"; plan vault "OVIS Imagine - foto naar bewegend beeld (Fable 5.2, 15-11-2026)" § 3.2 en § Log 17-11) ──
// Een geheugen-taak met uitvoer 'video' (alleen via imagine.js, niet in incognito, nooit via de Studio-tab): de flow eindigt in SaveImageWebsocket,
// elk beeld van de clip komt als PNG over de websocket (81 bij Wan, 124 bij MiniMax; gemeten tot 288 MB per clip), de pod maakt er met ffmpeg
// een mp4 van (H.264, yuv420p, crf 20, zonder geluid, faststart) en geeft die plus het eerste beeld (affiche) aan imagine.js. In ComfyUI blijft
// niets staan (geen SaveVideo: de knopentoets weigert elke andere uitvoerknoop). Eén videotaak tegelijk (ook niet in de rij een tweede).
// GEHEUGENWACHT (David 16-11: de Olares-noodgreep "memory critical" stopte ComfyUI tijdens een video-run; gemeten 17-11: ComfyUI ram_free zakte
// bij het VAE-decoderen seconden lang tot 9,1 GB bij MiniMax shift 24, 19,0 GB bij MiniMax standaard, 56,9 GB bij Wan met versneller):
// vóór elke videotaak POST /free (bij een lege rij), tijdens de taak elke 2 s /system_stats; ram_free onder 12 GB = eigen prompt onderbreken,
// taak "afgebroken: server te vol", geen herhaling. Een videoflow moet daarnaast de geheugenpoort hebben (ram_mib_schatting, zonder_taalmodel,
// vrij_na), anders weigert de motor hem.
const VIDEO = { beelden_max: 160, bytes_max: 800 * 1024 * 1024, ram_wacht_bytes: 12e9, ram_wacht_ms: 2000, ffmpeg_ms: 180 * 1000, crf: 20,
  ffmpeg: '/opt/data/tools/ffmpeg/ffmpeg' };
// wv4185 (Film → 3D, besluitenpagina 2C74): één filmpje uit Immich in plaats van losse foto's. De pod haalt de afspeelversie op (Immichs
// /video/playback, in een eigen werkmap, ≤ 2 GB), ffmpeg haalt er ± 192 beeldjes gelijkmatig uit (lange zijde ≤ 1600, alleen het beeld,
// alleen een gewoon filmformaat als invoer), studio-beeld.py video-kies kiest per 1/32 van het filmpje het scherpste en daarna gaat het
// verder als bij losse foto's (splat-voor, taakmap, InfiniSplat). Filmpje en beeldjes staan alleen kort in de werkmap van de taak.
const FILM = { min_s: 3, max_s: 180, bytes_max: 2 * 1024 ** 3, haal_ms: 10 * 60 * 1000, kandidaten: 192, kandidaten_max: 400, fps_max: 12,
  ffmpeg_ms: 5 * 60 * 1000, zijde: 1600, formaten: 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts' };
function pngMaat(b) {
  if (!b || b.length < 24 || b[0] !== 0x89 || b.subarray(1, 4).toString('latin1') !== 'PNG' || b.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { breed: b.readUInt32BE(16), hoog: b.readUInt32BE(20) };
}
// wv4654: flow Panorama (leesbare kopie: studio-flows/panorama/flow.yaml; test/studio-wv4654.test.js houdt ze gelijk)
const PANORAMA_FLOW = {"titel": "Panorama", "uitleg": "Naait 2 tot 8 overlappende foto's aan elkaar tot één panorama, ook als je tussen de foto's een stap opzij deed. Kies ze van links naar rechts (of in de volgorde waarin je ze nam). Rekent op de eigen videokaart (Olares, AnyStitch); niets gaat naar buiten.", "waarschuwing": "Alleen privé: de modellen (FLUX.2-klein, Depth Anything 3) mogen niet voor iets zakelijks of GHAWA. Alleen je eigen foto's, nooit iets uit de praktijk of met patiënten.", "motor": "panorama", "status": "proef", "uitvoer": "beeld", "bron": "Olares-app splat, taaksoort panorama (AnyStitch v1 + FLUX.2-klein-base-9B + Depth Anything 3 Giant; FLUX Non-Commercial en CC BY-NC: alleen privé); wv4633/wv4654. Ingebouwd in studio.js (PANORAMA_FLOW); dit bestand is de leesbare kopie.", "tijd": "± 3–10 min (2 foto's ± 3 min, 8 foto's ± 10 min)", "max_seconden": 1800, "gpu_mib_schatting": 21000, "max_per_dag": 8, "prijs": {"eenheid": "panorama", "bedrag": 0, "bron": "lokaal op Olares"}, "velden": [{"naam": "fotos", "label": "2–8 overlappende foto's (heel album of losse)", "soort": "beelden", "verplicht": true}, {"naam": "projectie", "label": "Vorm", "soort": "keuze", "verplicht": true, "standaard": "cylindrical", "opties": [{"label": "Rond (breed rondkijken)", "waarde": "cylindrical", "uitleg": "Voor een brede blik om je heen: rechte lijnen buigen iets aan de randen."}, {"label": "Plat (gevel, muur, 2–3 foto's)", "waarde": "rectilinear", "uitleg": "Rechte lijnen blijven recht; past bij een smal stuk, zoals een gevel of muurschildering."}]}]};
// wv4651: de vijf betaalde Comfy-flows (leesbare kopie: studio-flows/betaald-*/; test/studio-wv4651.test.js houdt ze gelijk). Eén keer neergezet
// zoals Panorama; bestaat de map al (ook aangepast), dan niets.
const BETAALD_FLOWS = {"betaald-beeld-maken":{"yaml":{"titel":"Beeld maken — FLUX 3 (betaald)","uitleg":"Maakt een beeld uit je beschrijving met FLUX 3 van Black Forest Labs, een van de beste beeldmodellen. Voor posters, promo en presentaties. Kost geld van het Comfy-tegoed: prijs vooraf, elke keer je vingerafdruk, plafond € 20 per maand (wv4651).","waarschuwing":"Gaat naar buiten (via het Comfy-tegoed naar Black Forest Labs, Duitsland). Alleen eigen of openbaar materiaal; nooit iets uit de praktijk of met patiënten. Herkenbare mensen liever met de gratis lokale flows.","motor":"comfyui","betaald":"comfy","status":"proef","uitvoer":"beeld","bron":"wv4651: Flux3ImageNode (comfy_api_nodes.nodes_bfl) in ComfyUI 0.46; prijs en witte lijst in studio.js (BETAALD).","tijd":"± 10–40 s","max_seconden":300,"max_per_dag":20,"ai_model":"FLUX 3","velden":[{"naam":"opdracht","label":"Wat wil je zien?","soort":"tekstvak","verplicht":true,"max":3000,"pad":"1.inputs.prompt","rol":"prompt"},{"naam":"vorm","label":"Vorm","soort":"keuze","standaard":"1:1","pad":"1.inputs.aspect_ratio","opties":[{"label":"Vierkant","waarde":"1:1"},{"label":"Liggend 16:9","waarde":"16:9"},{"label":"Staand 9:16","waarde":"9:16"},{"label":"Liggend 4:3","waarde":"4:3"},{"label":"Staand 3:4","waarde":"3:4"}]},{"naam":"grootte","label":"Grootte","soort":"keuze","standaard":"1K","pad":"1.inputs.resolution","opties":[{"label":"1K (± 1 MP) · $ 0,07","waarde":"1K"},{"label":"2K (± 4 MP) · $ 0,14","waarde":"2K"}]},{"naam":"seed","label":"Seed","soort":"seed","meer":true,"pad":"1.inputs.seed"}]},"json":{"1":{"class_type":"Flux3ImageNode","inputs":{"prompt":"","aspect_ratio":"1:1","resolution":"1K","grounding":false,"safety_tolerance":2,"seed":42}},"2":{"class_type":"PreviewImage","inputs":{"images":["1",0]}}}},"betaald-beeld-bewerken":{"yaml":{"titel":"Foto bewerken — FLUX 3 (betaald)","uitleg":"Past een foto aan naar je beschrijving met FLUX 3 (bijvoorbeeld: andere achtergrond, tekst erbij, stijl van een poster). Noem de foto in je opdracht 'image 1'. Kost geld van het Comfy-tegoed: prijs vooraf, elke keer je vingerafdruk, plafond € 20 per maand (wv4651).","waarschuwing":"Gaat naar buiten (via het Comfy-tegoed naar Black Forest Labs, Duitsland). Alleen eigen of openbaar materiaal; nooit iets uit de praktijk of met patiënten. Herkenbare mensen liever met de gratis lokale flows.","motor":"comfyui","betaald":"comfy","status":"proef","uitvoer":"beeld","bron":"wv4651: Flux3ImageNode met één referentiebeeld; prijs en witte lijst in studio.js (BETAALD).","tijd":"± 10–40 s","max_seconden":300,"max_per_dag":20,"ai_model":"FLUX 3","velden":[{"naam":"foto","label":"Foto","soort":"beeld","verplicht":true,"pad":"1.inputs.image"},{"naam":"opdracht","label":"Wat moet er anders?","soort":"tekstvak","verplicht":true,"max":3000,"pad":"2.inputs.prompt","rol":"prompt"},{"naam":"vorm","label":"Vorm","soort":"keuze","standaard":"auto","pad":"2.inputs.aspect_ratio","opties":[{"label":"Zoals de foto","waarde":"auto"},{"label":"Vierkant","waarde":"1:1"},{"label":"Liggend 16:9","waarde":"16:9"},{"label":"Staand 9:16","waarde":"9:16"}]},{"naam":"grootte","label":"Grootte","soort":"keuze","standaard":"1K","pad":"2.inputs.resolution","opties":[{"label":"1K (± 1 MP) · $ 0,07","waarde":"1K"},{"label":"2K (± 4 MP) · $ 0,14","waarde":"2K"}]},{"naam":"seed","label":"Seed","soort":"seed","meer":true,"pad":"2.inputs.seed"}]},"json":{"1":{"class_type":"LoadImage","inputs":{"image":"studio/fotoherstel-invoer.png"}},"2":{"class_type":"Flux3ImageNode","inputs":{"prompt":"","images.image_1":["1",0],"aspect_ratio":"auto","resolution":"1K","grounding":false,"safety_tolerance":2,"seed":42}},"3":{"class_type":"PreviewImage","inputs":{"images":["2",0]}}}},"betaald-achtergrond-weg":{"yaml":{"titel":"Achtergrond weg — Bria (betaald)","uitleg":"Haalt de achtergrond van een foto weg (Bria RMBG 3); je krijgt een PNG met doorzichtige achtergrond, voor posters en presentaties. Kost geld van het Comfy-tegoed: prijs vooraf, elke keer je vingerafdruk, plafond € 20 per maand (wv4651).","waarschuwing":"Gaat naar buiten (via het Comfy-tegoed naar Bria). Alleen eigen of openbaar materiaal; nooit iets uit de praktijk of met patiënten. Herkenbare mensen liever met de gratis lokale flows.","motor":"comfyui","betaald":"comfy","status":"proef","uitvoer":"beeld","bron":"wv4651: BriaRemoveImageBackground (RMBG3); prijs bevestigd met de saldometing van 7-12 ($ 0,02574).","tijd":"± 10 s","max_seconden":180,"max_per_dag":30,"ai_model":"Bria RMBG 3","velden":[{"naam":"foto","label":"Foto","soort":"beeld","verplicht":true,"pad":"1.inputs.image"}]},"json":{"1":{"class_type":"LoadImage","inputs":{"image":"studio/fotoherstel-invoer.png"}},"2":{"class_type":"BriaRemoveImageBackground","inputs":{"image":["1",0],"moderation":"false","seed":0,"model":"RMBG3"}},"3":{"class_type":"PreviewImage","inputs":{"images":["2",0]}}}},"betaald-foto-naar-filmpje":{"yaml":{"titel":"Foto → filmpje — Kling (betaald)","uitleg":"Maakt van één foto een filmpje van 5 of 10 seconden (Kling 2.6), eventueel met geluid erbij. Beschrijf wat er moet bewegen. Kost geld van het Comfy-tegoed: prijs vooraf, elke keer je vingerafdruk, plafond € 20 per maand (wv4651).","waarschuwing":"Gaat naar buiten (via het Comfy-tegoed naar Kling (Kuaishou, China)). Alleen eigen of openbaar materiaal; nooit iets uit de praktijk of met patiënten. Herkenbare mensen liever met de gratis lokale flows.","motor":"comfyui","betaald":"comfy","status":"proef","uitvoer":"video","bron":"wv4651: KlingImageToVideoWithAudio (kling-v2-6, pro) → SaveVideo (mp4, door de pod leeggemaakt na het ophalen).","tijd":"± 1–5 min","max_seconden":900,"max_per_dag":10,"ai_model":"Kling 2.6","velden":[{"naam":"foto","label":"Foto (begin van het filmpje)","soort":"beeld","verplicht":true,"pad":"1.inputs.image"},{"naam":"opdracht","label":"Wat moet er bewegen?","soort":"tekstvak","verplicht":true,"max":2500,"pad":"2.inputs.prompt","rol":"prompt"},{"naam":"duur","label":"Lengte","soort":"keuze","standaard":5,"pad":"2.inputs.duration","opties":[{"label":"5 seconden","waarde":5},{"label":"10 seconden","waarde":10}]},{"naam":"geluid","label":"Met geluid (kost het dubbele)","soort":"schakel","standaard":false,"pad":"2.inputs.generate_audio"}]},"json":{"1":{"class_type":"LoadImage","inputs":{"image":"studio/fotoherstel-invoer.png"}},"2":{"class_type":"KlingImageToVideoWithAudio","inputs":{"model_name":"kling-v2-6","start_frame":["1",0],"prompt":"","mode":"pro","duration":5,"generate_audio":false}},"3":{"class_type":"SaveVideo","inputs":{"video":["2",0],"filename_prefix":"studio-betaald/vid","format":"mp4"}}}},"betaald-muziek":{"yaml":{"titel":"Muziek — Sonilo (betaald)","uitleg":"Maakt muziek uit je beschrijving (Sonilo), zonder zang, van 10 seconden tot ruim 3 minuten. Voor onder een filmpje of presentatie. Kost geld van het Comfy-tegoed: prijs vooraf, elke keer je vingerafdruk, plafond € 20 per maand (wv4651).","waarschuwing":"Gaat naar buiten (via het Comfy-tegoed naar Sonilo). Alleen eigen of openbaar materiaal; nooit iets uit de praktijk of met patiënten. Herkenbare mensen liever met de gratis lokale flows.","motor":"comfyui","betaald":"comfy","status":"proef","uitvoer":"geluid","bron":"wv4651: SoniloTextToMusic, prijs per seconde (vooraf vast door de gekozen lengte). Stable Audio 2.5 gaf 7-12 'API Error: Not Found'.","tijd":"± 20–90 s","max_seconden":420,"max_per_dag":20,"ai_model":"Sonilo","velden":[{"naam":"opdracht","label":"Wat voor muziek?","soort":"tekstvak","verplicht":true,"max":2000,"pad":"1.inputs.prompt","rol":"prompt"},{"naam":"duur","label":"Lengte","soort":"keuze","standaard":30,"pad":"1.inputs.duration","opties":[{"label":"10 s · $ 0,03","waarde":10},{"label":"30 s · $ 0,10","waarde":30},{"label":"60 s · $ 0,19","waarde":60},{"label":"2 min · $ 0,39","waarde":120},{"label":"3 min 10 · $ 0,61","waarde":190}]}]},"json":{"1":{"class_type":"SoniloTextToMusic","inputs":{"prompt":"","duration":30,"seed":0}},"2":{"class_type":"PreviewAudio","inputs":{"audio":["1",0]}}}}};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LEEG_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');   // 1×1
function beeldSoort(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
const FS_PROJECT_MS = 60 * 1000;               // cache van FlowStudio /api/projects/<id> (estHostMemMib, status)

// ── ElevenLabs via Olares Router (wv782, fase 2 deel stem, 22-10-2026; bouwplan Studio § 5.4, § 6, § 7) ──
// GEMETEN 22-10 (mk-scripts/elevenlabs/voortgang.md): Router declareert POST /v1/audio/speech en /v1/text-to-speech/<id> NIET voor de
// ElevenLabs-modellen (422 audio_operation_not_supported), maar stuurt POST /v1/text-to-speech/<voice_id>/stream?output_format=… 1-op-1
// door naar api.elevenlabs.io (body { text, model_id }; ElevenLabs-kop character-cost komt terug). Router telt die aanroepen als
// "audio_unmetered" (cost_usd 0): het Router-budget op de sleutel beschermt dus NIET; de credit-rem hieronder is het enige slot in Socev.
// wv2751 (David 8-11): geen euro's meer. Elke aanroep gaat van Davids vooruitbetaalde ElevenLabs-bundel (credits) af; de rem is de
// gezamenlijke credit-rem van elevenlabs-credits.js (met de verteller), die alleen voorkomt dat de bundel op raakt (pay-as-you-go).
// Eén aanroep per taak (twee = dubbel betalen) in pcm_24000 (op elk ElevenLabs-abonnement; pcm_44100 vraagt Pro); de pod maakt er een
// WAV van en audio.js de telefoonversies. Prijs vooraf = tekens × tarief (bouwplan § 6: $ 0,08 / $ 0,04 per 1.000 tekens, naar boven
// afgerond en als euro geteld, dus ruim); achteraf blijft die schatting staan, met de ElevenLabs-credits erbij (die rekenen anders:
// 12 tekens kostten 5 credits). Nooit automatisch opnieuw; de tekst gaat nooit in een log, audit of meta.
// wv803 (22-10, David 17:04 "er is zelfs al een v4"): eleven_v4 staat niet in de Router-catalogus, maar de Router stuurt model_id 1-op-1
// door: met model "elevenlabs/eleven_v3" (een model dat de Router wél kent) en model_id "eleven_v4" → 200; een verzonnen model_id → 400
// model_not_found (ElevenLabs valideert dus echt). `router` = het Router-model per ElevenLabs-model. Elke aanroep stuurt language_code "nl",
// apply_text_normalization (flash: auto, want "on" is daar alleen voor Enterprise) en voice_settings (speed 0,7–1,2, stability 0–1);
// alle vier modellen namen dat 22-10 aan (voortgang-2.md). Pauzes vertaalt spreektekst.js per model.
const ELEVEN = {
  modellen: {
    eleven_v4: { naam: 'v4 (beste, standaard)', router: 'eleven_v3' },
    eleven_v3: { naam: 'v3 (expressiever)', router: 'eleven_v3' },
    eleven_multilingual_v2: { naam: 'Multilingual v2', router: 'eleven_multilingual_v2' },
    eleven_flash_v2_5: { naam: 'Flash v2.5 (sneller, minder credits)', router: 'eleven_flash_v2_5', normalisatie: 'auto' },
  },
  standaard: 'eleven_v4',
  taal: 'nl',
  stemgevoel: { snelheid: { min: 0.7, max: 1.2, standaard: 0.95 }, stabiliteit: { min: 0, max: 1, standaard: 0.5 }, gelijkenis: 0.75 },
  formaat: 'pcm_24000', rate: 24000,
  stem_re: /^[A-Za-z0-9]{8,40}$/,
};
const CREDITS = require('./elevenlabs-credits.js');
// wv2751: credits vooraf (ruime schatting per model; de echte komen uit de kop character-cost)
function prijsVooraf(tekens, model) { return CREDITS.schat(tekens, Object.hasOwn(ELEVEN.modellen, model) ? model : ELEVEN.standaard); }
function creditsTabel() { return Object.keys(ELEVEN.modellen).reduce(function (o, k) { o[k] = CREDITS.PER_TEKEN[k] || 1; return o; }, {}); }
function pcmNaarWav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ── Betaalde Comfy-partnerknopen (wv4651, Model-manager fase 2, 7-12-2026; ontwerp vault 01_Ontwikkeling/Model-manager (ontwerp 2026-12-07).md
// § Fase 2; David Ja 7-12 10:15: Comfy-tegoed, plafond € 20 per maand, geen automatisch bijladen). Codex-ontwerpreview r1 verwerkt.
// GEMETEN 7-12 (ComfyUI 0.46): de sleutel gaat per aanroep mee in /prompt extra_data.api_key_comfy_org; ComfyUI haalt hem zelf uit /queue,
// /history en de logs (proef met een nepwaarde). Saldo: cloud.comfy.org/api/billing/usage/timeseries (kop X-API-Key) summary.balance.amount_cents
// (met breuken), na een echte Bria-aanroep binnen 5 s bijgewerkt: 2500 → 2497,426 = precies de badgeprijs. spend_micros loopt per uur achter.
// REGELS. (1) Witte lijst hieronder, nooit uit flow.yaml: een flow met betaald: "comfy" heeft precies één van deze knopen; elke andere partnerknoop
// blijft geweigerd. (2) Prijs vooraf = prijsfunctie over de ingevulde knoopwaarden (uit de price_badge van 7-12); de pod toetst bij elk gebruik of
// de badge in ComfyUI nog dezelfde is (hash), anders weigeren (review MOET 1: een gewijzigde prijs is geen grens meer). Geen knoop met een
// onbegrensde prijs (Seed Audio rekent per minuut uitvoer zonder duurgrens: niet op de lijst). (3) Plafond $ 20 per kalendermaand (Europe/
// Amsterdam) = € 20 bij een vaste, ruime koers 1 € = 1 $ (7-12-2026; de euro is meer waard, dus nooit meer dan € 20). Telling in
// comfy-verbruik.jsonl: gereserveerd vóór de aanroep, daarna verrekend = max(gemeten saldoverschil, schatting) of geschat = schatting (review
// MOET 2/3: nooit lager boeken dan de schatting; een saldodaling kan ook van Davids eigen browser komen). (4) Saldo vlak vóór het indienen:
// onleesbaar of lager dan de schatting = niets indienen. (5) Elke taak een verse vingerafdruk, ná de plafond- en saldotoets. (6) Rekende Comfy
// meer dan 1,5 × de schatting, dan gaan alle betaalde flows dicht (comfy-blok.json) tot de machinekamer herijkt; box-rij. (7) Nooit automatisch
// opnieuw, nooit bijladen of tegoed kopen.
const BETAALD = {
  plafond_usd_maand: 20, koers: { usd_per_eur: 1, datum: '2026-12-07', noot: 'ruim: € 20 is meer dan $ 20' }, taak_max_usd: 1.5,
  saldo_url: 'https://cloud.comfy.org/api/billing/usage/timeseries?months=1', saldo_ms: 15000, na_max_ms: 60000, na_stap_ms: 5000, afwijking: 1.5,
  maker: 'Comfy-tegoed',
  knopen: {
    // FLUX 3 (Black Forest Labs, Duitsland): beeld maken én bewerken (0–10 referentiebeelden); 4K ($ 0,868) niet; grounding (zoeken op het web) uit
    Flux3ImageNode: { module: 'comfy_api_nodes.nodes_bfl', badge: '6060bec292a8ebf5', maker: 'FLUX 3 (Black Forest Labs, Duitsland)',
      vast: { grounding: false },
      prijs: function (i) { const t = { '0.75K': 0.05863, '1K': 0.06864, '1.5K': 0.1001, '2K': 0.143 }; return Object.hasOwn(t, i.resolution) ? t[i.resolution] : null; },
      tekst: '$ 0,07 per beeld (1K) of $ 0,14 (2K)' },
    // Bria RMBG (achtergrond weg): vaste prijs, bevestigd met de saldometing van 7-12 (2,574 cent)
    BriaRemoveImageBackground: { module: 'comfy_api_nodes.nodes_bria', badge: '5b1a9920c4e60927', maker: 'Bria (Israël/VS)',
      vast: { moderation: 'false' }, prijs: function () { return 0.02574; }, tekst: '$ 0,026 per foto' },
    // Kling 2.6 (Kuaishou, China): foto → filmpje van 5 of 10 s, met of zonder geluid; $ 0,07 per seconde, ×2 met geluid
    KlingImageToVideoWithAudio: { module: 'comfy_api_nodes.nodes_kling', badge: 'c9f28691d0db3b7e', maker: 'Kling 2.6 (Kuaishou, China)',
      prijs: function (i) { return (i.duration === 5 || i.duration === 10) && typeof i.generate_audio === 'boolean' ? 0.07 * i.duration * (i.generate_audio ? 2 : 1) : null; },
      tekst: '$ 0,35 per 5 s ($ 0,70 met geluid); 10 s het dubbele' },
    // Sonilo (muziek uit tekst, tot 6 min; wij tot 190 s): $ 0,0032175 per seconde, vooraf vast door de gekozen duur. Stable Audio 2.5 gaf in de
    // echte proef van 7-12 "API Error: Not Found" (niets afgeschreven) en staat daarom niet op de lijst.
    SoniloTextToMusic: { module: 'comfy_api_nodes.nodes_sonilo', badge: '8fc9b08fc2cc6a0b', maker: 'Sonilo',
      prijs: function (i) { return Number.isInteger(i.duration) && i.duration >= 1 && i.duration <= 190 ? 0.0032175 * i.duration : null; },
      tekst: '$ 0,10 per 30 s muziek ($ 0,0032 per seconde)' },
  },
  // video-uitvoer: ComfyUI heeft geen schijfloze video-uitvoer; één SaveVideo in onze map (prefix en mp4/h264 van de pod), via /view gelezen en
  // daarna 0 bytes gemaakt (upload type output, overwrite; gemeten 7-12), zoals Naar SVG (wv4637)
  video_uit: { klasse: 'SaveVideo', module: 'comfy_extras.nodes_video', map: 'studio-betaald', prefix: 'studio-betaald/vid', max_bytes: 300 * 1024 * 1024 },
};
function badgeHash(k) { return crypto.createHash('sha256').update(JSON.stringify(k && k.price_badge)).digest('hex').slice(0, 16); }
function usdTekst(x) { return '$ ' + (Math.round(Number(x) * 1000) / 1000).toFixed(Number(x) < 0.1 ? 3 : 2).replace('.', ','); }

// ── Knopentoets (bouwplan § 5.3 stap 2, § 7; Fable M2). Vaste lijst IN DE POD: een flow kan zichzelf niet toestaan. ──
// Toegestaan: kern (python_module "nodes" of "comfy_extras.*") minus de weigerlijst, plus custom nodes op naam uit CUSTOM_WIT
// (leeg: David noemt ze zelf). Geweigerd: comfy_api_nodes.* (betaald via Comfy-krediet), alles met file/path/url/download/eval/exec
// e.d. in de naam, de gemeten voorbeelden van 21-10, en elke Save-knoop zonder Preview-tegenhanger (schrijft in ComfyUI's uitvoermap).
const KNOPEN = {
  weiger_naam: ['EvaluateStrings', 'StringEvaluate', 'LoadTextFile', 'SaveTextFile', 'ServerDownloader', 'LoadImageFromUrl', 'ReadJSONFile',
    'VHS_LoadVideoPath', 'VHS_LoadAudio', 'VHS_LoadImagePath', 'VHS_LoadImagesPath', 'VHS_LoadVideoFFmpegPath'],
  weiger_patroon: /(file|path|url|download|upload|eval|exec|shell|script|python|http|request|webhook|socket|subprocess|command|save|write|export)/i,
  // knopen met output_node die wél mogen: ze schrijven alleen in ComfyUI's temp-map (Preview) of tonen tekst (Fable wv707 #1)
  preview_ok: ['PreviewImage', 'PreviewAudio', 'PreviewAny'],
  save_naar_preview: { SaveImage: 'PreviewImage', SaveAudio: 'PreviewAudio' },
  // wv2482: pakketknopen alleen op naam ÉN pakketmap (python_module custom_nodes.<map>, kleine letters): een ander pakket met dezelfde
  // knoopnaam komt er niet door. Beide pakketten kozen David 7-11 (kaart "Fotoherstel … gezichten standaard trouw"): DDColor (inkleuren,
  // houdt de helderheid van het origineel) en Facerestore CF (CodeFormer, schuif gezichten). Vaste modellijsten, geen pad- of URL-invoer.
  custom_wit: {
    DDColor_Colorize: ['comfyui-ddcolor'],
    FaceRestoreModelLoader: ['facerestore_cf'],
    FaceRestoreCFWithModel: ['facerestore_cf'],
    // wv4637 (Imagine "Naar SVG", wv4622/wv4636: jtydhr88/ComfyUI-UnlimitedSVG, MIT, commit 57784b1a): taalmodel laden + beeld → SVG-object.
    // Geen pad- of URL-invoer (model_name = keuzelijst, verder beeld, getallen, masker); schrijven doet alleen SaveSVGNode (svg_uit hieronder)
    UnlimitedSVGLoader: ['comfyui-unlimitedsvg'],
    UnlimitedSVGImageToSVG: ['comfyui-unlimitedsvg'],
  },
  // LoadImage leest een bestand uit ComfyUI's invoermap: alleen de vaste Studio-naam, nooit een ander (wv2482)
  laad_beeld: ['LoadImage'],
  // wv2983 (OVIS Imagine fase 0): fotoflows sturen hun resultaat over de websocket in plaats van naar ComfyUI's tijdelijke map.
  // SaveImageWebsocket (meegeleverd met ComfyUI, gemeten 0.43.0) stuurt elk beeld als PNG-bericht (4 bytes soort 1, 4 bytes formaat
  // 2 = PNG) naar de client van de taak en schrijft niets op schijf; zijn /history-regel heeft outputs {}. Gemeten 12-11-2026 door de
  // Olares-poort: 1, 4 en 16 MP (tot 48 MB) heel en pixel-gelijk. Alleen deze klasse uit precies deze module; Save/Preview in een
  // fotoflow wordt deze knoop als hij er is (anders blijft het Preview, zoals voorheen; t.meting.uitvoer zegt welke).
  ws_beeld: { klasse: 'SaveImageWebsocket', module: 'custom_nodes.websocket_image_save' },
  // wv3044 (OVIS Imagine "opdracht uitbreiden"): een tekstflow in een geheugen-taak toont alleen de uitgang 0 (generated_text) van een
  // van deze kernknopen in precies één PreviewAny; de tekst komt over de websocket ('executed' naar de client van de taak), de
  // /history-regel wist de pod meteen erna (histWis, zoals bij elke taak)
  tekst_bron: ['TextGenerate', 'TextGenerateV2'],
  tekst_max: 8000,
  // wv4637 (Imagine "Naar SVG"): ComfyUI 0.46 kent geen schijfloze SVG-uitvoer (gemeten wv4636: alleen SaveSVGNode neemt een SVG aan, de
  // websocket-voortgang mist het laatste stuk). Daarom precies één SaveSVGNode in een geheugen-taak met uitvoer 'svg', met als enige invoer
  // uitgang 0 van een knoop uit bron; de bestandsnaam zet de pod (prefix, nooit iets uit de flow). Het bestand (met de hele prompt in
  // <metadata>) leest de pod via /view en overschrijft het daarna met een lege SVG (upload type output, overwrite); histWisNu doet dat vóór
  // elke wis van een geschiedenisregel, dus ook na stop, time-out of herstart. Op Olares blijft per omzetting alleen een leeg bestandje.
  svg_uit: { klasse: 'SaveSVGNode', module: 'comfy_extras.nodes_images', bron: ['UnlimitedSVGImageToSVG'], map: 'imagine-svg', prefix: 'imagine-svg/svg',
    max_bytes: 4 * 1024 * 1024, leeg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
};
function svgUitKan(info) {
  const k = info && Object.hasOwn(info, KNOPEN.svg_uit.klasse) && info[KNOPEN.svg_uit.klasse];
  return !!(k && k.python_module === KNOPEN.svg_uit.module && k.output_node === true);
}
function wsKan(info) {
  const k = info && Object.hasOwn(info, KNOPEN.ws_beeld.klasse) && info[KNOPEN.ws_beeld.klasse];
  return !!(k && k.python_module === KNOPEN.ws_beeld.module && k.output_node === true);
}
function knoopToets(klasse, info, betaald) {
  if (typeof klasse !== 'string' || !/^[A-Za-z0-9_+.\- ]{1,120}$/.test(klasse)) return 'ongeldige knoopnaam';
  if (KNOPEN.weiger_naam.indexOf(klasse) >= 0) return 'knoop ' + klasse + ' staat op de weigerlijst';
  if (KNOPEN.weiger_patroon.test(klasse)) return 'knoop ' + klasse + ' kan bestanden, adressen of code raken';
  const k = info && info[klasse];
  if (!k) return 'knoop ' + klasse + ' bestaat niet in deze ComfyUI';
  // elke uitvoerknoop buiten de Preview-lijst schrijft in ComfyUI's uitvoermap (SaveVideo, CheckpointSave, VAESave …)
  if (k.output_node === true && KNOPEN.preview_ok.indexOf(klasse) < 0) return 'knoop ' + klasse + ' schrijft in ComfyUI\'s uitvoermap';
  const mod = String(k.python_module || '');
  if (mod === 'comfy_api_nodes' || mod.indexOf('comfy_api_nodes.') === 0) {
    // wv4651: alleen in een betaalde flow, alleen de klassen van de witte lijst uit precies hun module, en alleen met dezelfde prijsbadge als 7-12
    if (!betaald || !Object.hasOwn(BETAALD.knopen, klasse)) return 'knoop ' + klasse + ' is een betaalde partnerknoop';
    if (BETAALD.knopen[klasse].module !== mod) return 'knoop ' + klasse + ' komt uit een andere module dan verwacht';
    if (badgeHash(k) !== BETAALD.knopen[klasse].badge) return 'de prijs van ' + klasse + ' is bij Comfy veranderd; de machinekamer moet hem eerst opnieuw nakijken';
    return null;
  }
  if (mod === 'nodes' || mod.indexOf('comfy_extras.') === 0) return null;
  if (mod.indexOf('custom_nodes.') === 0 && Object.hasOwn(KNOPEN.custom_wit, klasse)
    && KNOPEN.custom_wit[klasse].indexOf(mod.slice('custom_nodes.'.length).split('.')[0].toLowerCase()) >= 0) return null;
  return 'knoop ' + klasse + ' komt uit een pakket buiten de witte lijst (' + mod.slice(0, 60) + ')';
}
// Veldtypen tegen /object_info. Een link ([knoop-id, uitgang]) mag altijd (het type controleert ComfyUI); een waarde moet passen.
function veldToets(klasse, naam, w, info) {
  const k = info[klasse], inp = k.input || {};
  const spec = (inp.required && inp.required[naam]) || (inp.optional && inp.optional[naam]);
  if (Array.isArray(w) && w.length === 2 && typeof w[0] === 'string' && Number.isInteger(w[1])) return null;   // link
  if (!spec) {
    const basis = naam.split('.')[0];
    const bs = (inp.required && inp.required[basis]) || (inp.optional && inp.optional[basis]);
    if (naam.indexOf('.') > 0 && bs && bs[0] === 'COMFY_DYNAMICCOMBO_V3' && (typeof w !== 'object' || w === null)) return null;
    // wv3044: DynamicGroup (Load LoRA (Text Encoder), ComfyUI 0.44): '<groep>.<rij>.<veld>', rij < max, veld uit het sjabloon, waarde getoetst
    if (bs && bs[0] === 'COMFY_DYNAMICGROUP_V3') {
      const g = /^[^.]+\.(0|[1-9][0-9]?)\.([^.]+)$/.exec(naam), go = bs[1] || {}, tpl = go.template || {};
      const ts = g && ((tpl.required && Object.hasOwn(tpl.required, g[2]) && tpl.required[g[2]]) || (tpl.optional && Object.hasOwn(tpl.optional, g[2]) && tpl.optional[g[2]]));
      if (!ts || Number(g[1]) >= Math.min(20, Number(go.max) || 20)) return 'veld ' + naam + ' bestaat niet bij ' + klasse;
      return waardeToets(ts, naam, w);
    }
    return 'veld ' + naam + ' bestaat niet bij ' + klasse;
  }
  return waardeToets(spec, naam, w);
}
function waardeToets(spec, naam, w) {
  const t = spec[0], opt = spec[1] || {};
  if (Array.isArray(t)) return t.indexOf(w) >= 0 ? null : 'waarde van ' + naam + ' staat niet in de keuzelijst';
  if (t === 'COMBO' || t === 'COMFY_DYNAMICCOMBO_V3') {
    const o = Array.isArray(opt.options) ? opt.options.map(function (x) { return x && typeof x === 'object' ? x.key : x; }) : null;
    return !o || o.indexOf(w) >= 0 ? null : 'waarde van ' + naam + ' staat niet in de keuzelijst';
  }
  if (t === 'INT') return Number.isInteger(w) ? null : naam + ' moet een geheel getal zijn';
  if (t === 'FLOAT') return typeof w === 'number' && isFinite(w) ? null : naam + ' moet een getal zijn';
  if (t === 'BOOLEAN') return typeof w === 'boolean' ? null : naam + ' moet ja/nee zijn';
  if (t === 'STRING') return typeof w === 'string' && w.length <= 20000 ? null : naam + ' moet tekst zijn';
  return naam + ' (' + String(t).slice(0, 30) + ') kan alleen via een koppeling';
}
// Volledige toets van een API-JSON; herschrijft Save → Preview in de kopie. Geeft { fout } of { prompt }.
// wv2983: opties.ws → SaveImage én PreviewImage worden SaveImageWebsocket (alleen als wsKan(info)); ws_knopen = hun ids.
function flowToets(api, info, opties) {
  const ws = !!(opties && opties.ws);
  const tekst = !!(opties && opties.geheugen && opties.tekst);   // wv3044
  const svg = !!(opties && opties.geheugen && opties.svg);   // wv4637
  const betaald = !!(opties && opties.betaald && !opties.geheugen);   // wv4651: alleen in Studio, nooit in een geheugen-taak (Imagine)
  const video = betaald && !!opties.video;   // wv4651: precies één SaveVideo met de uitgang van de partnerknoop
  if (video && (ws || tekst || svg)) return { fout: 'een betaalde videoflow heeft alleen video-uitvoer' };
  const betaaldKnopen = [], videoKnopen = [];
  if (ws && tekst) return { fout: 'een tekstflow heeft geen beelduitvoer' };
  if (svg && (ws || tekst)) return { fout: 'een SVG-flow heeft alleen SVG-uitvoer' };
  if (svg && !svgUitKan(info)) return { fout: 'SaveSVGNode ontbreekt in deze ComfyUI' };
  if (ws && !wsKan(info)) return { fout: 'SaveImageWebsocket ontbreekt in deze ComfyUI' };
  const wsKnopen = [], tekstKnopen = [], svgKnopen = [];
  if (!api || typeof api !== 'object' || Array.isArray(api)) return { fout: 'flow.json is geen ComfyUI-API-export' };
  const uit = {};
  const ids = Object.keys(api);
  if (!ids.length || ids.length > 300) return { fout: 'flow.json heeft geen of te veel knopen' };
  for (const id of ids) {
    const n = api[id];
    if (!n || typeof n.class_type !== 'string' || !n.inputs || typeof n.inputs !== 'object') return { fout: 'knoop ' + id + ' is onvolledig' };
    let klasse = KNOPEN.save_naar_preview[n.class_type] || n.class_type;
    if (ws && (klasse === 'PreviewImage' || klasse === KNOPEN.ws_beeld.klasse)) {
      // wv2983: alleen het beeld gaat mee; geen bestandsnaam, geen andere velden
      if (!Array.isArray(n.inputs.images) || n.inputs.images.length !== 2 || typeof n.inputs.images[0] !== 'string' || !Number.isInteger(n.inputs.images[1]))
        return { fout: 'knoop ' + id + ': de uitvoerknoop heeft geen beeld als invoer' };
      if (!api[n.inputs.images[0]]) return { fout: 'knoop ' + id + ' verwijst naar een knoop die er niet is' };
      wsKnopen.push(String(id));
      uit[id] = { class_type: KNOPEN.ws_beeld.klasse, inputs: { images: n.inputs.images } };
      continue;
    }
    // wv3044: tekstflow (Imagine "opdracht uitbreiden"): precies één PreviewAny met als enige invoer de uitgang 0 van een TextGenerate-knoop
    if (tekst && klasse === 'PreviewAny') {
      const sr = n.inputs.source;
      if (Object.keys(n.inputs).length !== 1 || !Array.isArray(sr) || sr.length !== 2 || typeof sr[0] !== 'string' || sr[1] !== 0
        || !Object.hasOwn(api, sr[0]) || !api[sr[0]] || KNOPEN.tekst_bron.indexOf(api[sr[0]].class_type) < 0)
        return { fout: 'knoop ' + id + ': de tekstuitvoer mag alleen de gemaakte tekst tonen' };
      const ft = knoopToets(klasse, info);
      if (ft) return { fout: ft };
      tekstKnopen.push(String(id));
      uit[id] = { class_type: klasse, inputs: { source: sr } };
      continue;
    }
    // wv4637: SVG-flow (Imagine "Naar SVG"): precies één SaveSVGNode met als enige invoer uitgang 0 van een SVG-maker; naam van de pod
    if (svg && klasse === KNOPEN.svg_uit.klasse) {
      const sr = n.inputs.svg;
      if (!Array.isArray(sr) || sr.length !== 2 || typeof sr[0] !== 'string' || sr[1] !== 0 || !Object.hasOwn(api, sr[0]) || !api[sr[0]]
        || KNOPEN.svg_uit.bron.indexOf(api[sr[0]].class_type) < 0 || Object.keys(n.inputs).some(function (k) { return k !== 'svg' && k !== 'filename_prefix'; }))
        return { fout: 'knoop ' + id + ': de SVG-uitvoer mag alleen de gemaakte SVG bewaren' };
      svgKnopen.push(String(id));
      uit[id] = { class_type: klasse, inputs: { svg: sr, filename_prefix: KNOPEN.svg_uit.prefix } };
      continue;
    }
    // wv4651: betaalde videoflow — precies één SaveVideo met als enige invoer uitgang 0 van de partnerknoop; prefix en mp4/h264 van de pod
    if (video && klasse === BETAALD.video_uit.klasse) {
      const sr = n.inputs.video;
      const kv = info && Object.hasOwn(info, klasse) && info[klasse];
      if (!kv || kv.python_module !== BETAALD.video_uit.module || kv.output_node !== true) return { fout: 'SaveVideo ontbreekt in deze ComfyUI' };
      if (!Array.isArray(sr) || sr.length !== 2 || typeof sr[0] !== 'string' || sr[1] !== 0 || !Object.hasOwn(api, sr[0]) || !api[sr[0]]
        || !Object.hasOwn(BETAALD.knopen, api[sr[0]].class_type))
        return { fout: 'knoop ' + id + ': de video-uitvoer mag alleen het filmpje van de betaalde knoop bewaren' };
      videoKnopen.push(String(id));
      uit[id] = { class_type: klasse, inputs: { video: sr, filename_prefix: BETAALD.video_uit.prefix, format: 'mp4', 'format.codec': 'h264' } };
      continue;
    }
    // wv3038: in een geheugen-taak (Imagine) alleen beelduitvoer via de websocket; elke andere uitvoerknoop (PreviewAny met de uitgeschreven
    // beschrijving, PreviewAudio …) zet inhoud in ComfyUI's geschiedenis of tijdelijke map en wordt geweigerd
    if (opties && opties.geheugen && info && Object.hasOwn(info, klasse) && info[klasse] && info[klasse].output_node === true)
      return { fout: 'knoop ' + id + ' (' + klasse + ') zet uitvoer bij ComfyUI; in Imagine mag alleen het beeld via de websocket' };
    const f = knoopToets(klasse, info, betaald);
    if (f) return { fout: f };
    const bk = betaald && Object.hasOwn(BETAALD.knopen, klasse) ? BETAALD.knopen[klasse] : null;   // wv4651
    if (bk) betaaldKnopen.push(String(id));
    const inputs = {};
    // wv2482: een LoadImage leest alleen de vaste Studio-invoer; die naam staat pas na de upload in ComfyUI's keuzelijst (en object_info
    // is 10 min gecachet), dus alleen DIE waarde slaat de lijsttoets over
    const laadt = KNOPEN.laad_beeld.indexOf(klasse) >= 0;
    if (laadt && n.inputs.image !== BEELD.map + '/' + BEELD.naam) return { fout: 'knoop ' + id + ': een LoadImage mag alleen de foto van deze taak lezen' };
    for (const naam of Object.keys(n.inputs)) {
      if (KNOPEN.save_naar_preview[n.class_type] && naam === 'filename_prefix') continue;   // Preview kent geen bestandsnaam
      if (laadt && naam === 'image') { inputs[naam] = n.inputs[naam]; continue; }
      if (laadt && naam === 'upload') continue;   // UI-veld van de knop, geen invoer
      const fv = veldToets(klasse, naam, n.inputs[naam], info);
      if (fv) return { fout: 'knoop ' + id + ': ' + fv };
      inputs[naam] = n.inputs[naam];
    }
    // wv4651: vaste waarden van de witte lijst (bv. FLUX 3 zonder zoeken op het web) gaan altijd over wat de flow zegt
    if (bk && bk.vast) for (const k of Object.keys(bk.vast)) inputs[k] = bk.vast[k];
    // wv4651 (echte proef 7-12): Studio's seed-veld geeft getallen tot 2^53; de partnerknopen kennen een eigen maximum (FLUX 3 2^32−1, Stable Audio
    // 2^32−2) en ComfyUI keurt de flow anders af. Binnen het maximum van de knoop terugbrengen (de seed zegt bij deze knopen weinig).
    if (bk && Number.isInteger(inputs.seed)) {
      const ki = info[klasse] && info[klasse].input || {}, sp = (ki.required && ki.required.seed) || (ki.optional && ki.optional.seed);
      const mx = sp && sp[1] && Number.isSafeInteger(sp[1].max) ? sp[1].max : null;
      if (mx != null && mx >= 0 && (inputs.seed > mx || inputs.seed < 0)) inputs.seed = Math.abs(inputs.seed) % (mx + 1);
    }
    for (const naam of Object.keys(n.inputs)) {
      const w = n.inputs[naam];
      if (Array.isArray(w) && w.length === 2 && typeof w[0] === 'string' && !api[w[0]]) return { fout: 'knoop ' + id + ' verwijst naar een knoop die er niet is' };
    }
    uit[id] = { class_type: klasse, inputs: inputs };
  }
  if (ws && !wsKnopen.length) return { fout: 'de flow heeft geen beelduitvoer' };
  // wv4651: een betaalde flow heeft precies één partnerknoop (zo is de prijs die van die ene knoop); een videoflow precies één SaveVideo
  if (betaald && betaaldKnopen.length !== 1) return { fout: 'een betaalde flow moet precies één betaalde knoop hebben' };
  if (betaald && video !== (videoKnopen.length === 1) ) return { fout: video ? 'de betaalde videoflow moet precies één video-uitvoer hebben' : 'video-uitvoer kan alleen in een betaalde videoflow' };
  if (betaald) {
    const n = uit[betaaldKnopen[0]], usd = BETAALD.knopen[n.class_type].prijs(n.inputs);
    if (typeof usd !== 'number' || !isFinite(usd) || usd <= 0) return { fout: 'deze instelling van ' + n.class_type + ' heeft geen bekende prijs; niets ingediend' };
    if (usd > BETAALD.taak_max_usd) return { fout: 'kost ' + usdTekst(usd) + ', meer dan ' + usdTekst(BETAALD.taak_max_usd) + ' per keer; kies een kleinere instelling' };
    const r = ws ? { prompt: uit, ws_knopen: wsKnopen } : { prompt: uit };
    r.betaald = { knoop: betaaldKnopen[0], klasse: n.class_type, usd: Math.round(usd * 1e5) / 1e5 };
    if (video) r.video_knopen = videoKnopen;
    return r;
  }
  if (tekst) return tekstKnopen.length === 1 ? { prompt: uit, tekst_knopen: tekstKnopen } : { fout: 'de tekstflow moet precies één tekstuitvoer hebben' };
  if (svg) return svgKnopen.length === 1 ? { prompt: uit, svg_knopen: svgKnopen } : { fout: 'de SVG-flow moet precies één SVG-uitvoer hebben' };
  return ws ? { prompt: uit, ws_knopen: wsKnopen } : { prompt: uit };
}

// wv5167 (26-12-2026): elke bijwerking van ComfyUI wist het gezichtsmodel (facerestore_cf leest alleen ComfyUI's eigen map), en dan weigerde
// de knopentoets Opknappen en Inkleuren helemaal, ook met Gezichten op "uit" (de standaard). Alleen voor flows met die knoop: een schakelknoop met
// een vaste stand wordt vervangen door de gekozen kant, en wat daarna nergens meer aan hangt gaat eruit. Zo vraagt "uit" het model niet.
// Uitvoerknopen (waar in de flow niets naar verwijst) blijven altijd staan. Geeft een nieuwe api; de invoer blijft ongemoeid.
const GEZICHT_KNOOP = 'FaceRestoreModelLoader';
function isLink(w, api) { return Array.isArray(w) && w.length === 2 && typeof w[0] === 'string' && Number.isInteger(w[1]) && Object.hasOwn(api, w[0]); }
function gezichtSnoei(api) {
  if (!api || typeof api !== 'object' || Array.isArray(api)) return api;
  const ids = Object.keys(api);
  if (ids.some(function (id) { return !api[id] || !api[id].inputs || typeof api[id].inputs !== 'object'; })) return api;   // onvolledig: flowToets zegt het
  if (!ids.some(function (id) { return api[id].class_type === GEZICHT_KNOOP; })) return api;
  const naar = function (w, diep) {
    if (!isLink(w, api) || diep > 20) return w;
    const n = api[w[0]];
    if (n.class_type !== 'ComfySwitchNode' || typeof n.inputs.switch !== 'boolean' || w[1] !== 0) return w;
    const kant = n.inputs.switch ? n.inputs.on_true : n.inputs.on_false;
    return isLink(kant, api) ? naar(kant, diep + 1) : w;
  };
  const doel = {};
  ids.forEach(function (id) { Object.values(api[id].inputs).forEach(function (w) { if (isLink(w, api)) doel[w[0]] = true; }); });
  const uit = {}, rij = ids.filter(function (id) { return !doel[id]; });
  while (rij.length) {
    const id = rij.pop();
    if (Object.hasOwn(uit, id)) continue;
    const inputs = {};
    Object.keys(api[id].inputs).forEach(function (k) { const w = naar(api[id].inputs[k], 0); inputs[k] = w; if (isLink(w, api)) rij.push(w[0]); });
    uit[id] = Object.assign({}, api[id], { inputs: inputs });
  }
  return Object.keys(uit).length ? uit : api;
}
// Staat het gezichtsmodel van deze flow niet (meer) in ComfyUI? Dan zeggen wat wél werkt in plaats van een knoopnummer.
function gezichtFout(api, info) {
  const mist = Object.keys(api || {}).some(function (id) { const n = api[id]; return n && n.class_type === GEZICHT_KNOOP && n.inputs && info && Object.hasOwn(info, GEZICHT_KNOOP) && !!veldToets(GEZICHT_KNOOP, 'model_name', n.inputs.model_name, info); });
  return mist ? 'Gezichten bijwerken kan nu niet: het model daarvoor is weg na een bijwerking van ComfyUI. Zet Gezichten op "uit"; de rest werkt gewoon. Er is niets gestart.' : null;
}

function hex16() { return crypto.randomBytes(8).toString('hex'); }
// audio.js pas laden als een flow hem nodig heeft (wv743): ontbreekt hij, dan faalt alleen de telefoonversie (zacht), niet Studio
let audioCache = null;
function audioMod() { return audioCache || (audioCache = require('./audio.js')); }
function dagNL(t) { return new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function schoon(t, max) { return String(t == null ? '' : t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max); }
// Foutteksten van buiten door een filter voor ze in een log of de app komen (sleutelachtige reeksen weg).
function foutTekst(t) {
  return schoon(t, 300).replace(/(Bearer\s+)\S+/gi, '$1[weg]').replace(/\b(sk|rk|key|tok)[-_][A-Za-z0-9_-]{8,}/gi, '[weg]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[weg]');
}
// Vaste FlowStudio-labels in gewone taal; onbekende labels blijven zoals David ze in FlowStudio zette.
const LABEL_NL = { 'Text (User Prompt)': 'Wat wil je zien?', 'Batch generate': 'Aantal', Megapixels: 'Grootte (megapixels)',
  'Negative Prompt (empty = reference default)': 'Wat wil je níet zien? (leeg = standaard)', 'Music description': 'Beschrijving van de muziek',
  Lyrics: 'Songtekst', 'Duration (sec)': 'Duur (seconden)' };
const MUZIEK_DUUR = { min: 5, max: 300 };     // seconden; begrenst de GPU-tijd van één muziektaak (wv736)
const MUZIEK_AANTAL_MAX = 2;                   // 2 × 300 s blijft binnen max_seconden van een muziekflow (Fable wv736 #3)
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'video/webm': 'webm' };

function maak(deps) {
  const DIR = deps.dir;
  const FLOWS = path.join(DIR, 'flows');
  const WERK = path.join(DIR, 'werk');
  const TAKEN = path.join(DIR, 'taken.json');
  const AUDIT = path.join(DIR, 'audit.jsonl');
  const ROUTER = String(deps.routerUrl || 'https://f3395cd5.primumnonnocere.olares.com').replace(/\/+$/, '');
  const FLOWSTUDIO = String(deps.flowstudioUrl || 'https://9ff9df3a.primumnonnocere.olares.com').replace(/\/+$/, '');
  const MEMINFO = deps.meminfo || '/proc/meminfo';
  const COMFY = String(deps.comfyUrl || 'https://d9ce03380.primumnonnocere.olares.com').replace(/\/+$/, '');
  const PIPER = deps.piper || { bin: '/opt/data/piper/piper', model: '/opt/data/piper/nl_NL-ronnie-medium.onnx', data: '/opt/data/piper/espeak-ng-data' };
  const doeFetch = deps.fetch || fetch;
  const klok = deps.nu || Date.now;
  const T = Object.assign({ poll: POLL_MS, wachtStap: COMFY_WACHT_STAP_MS, wachtMax: COMFY_WACHT_MAX_MS, fsTimeout: 6000,
    taalmodelMs: GEHEUGEN.taalmodel_ms, naFree: GEHEUGEN.na_free_ms, ramWacht: VIDEO.ram_wacht_ms, comfyNa: BETAALD.na_max_ms, comfyNaStap: BETAALD.na_stap_ms }, deps.tempo || {});
  const FFMPEG = deps.ffmpeg || VIDEO.ffmpeg;   // wv3266
  // wv2679: adres van het lokale taalmodel (alleen GET /health); deps.taalmodelUrl === null = geen taalmodel (toets)
  const TAALMODEL = deps.taalmodelUrl === null ? null : String(deps.taalmodelUrl || GEHEUGEN.taalmodel).replace(/\/+$/, '');   // tempo: alleen de toets
  const log = deps.log || function () {};
  const fout = deps.fout || function () {};
  const st = { taken: [], rij: [], bezig: null, lokaal: { sleutel: null, flows: {} }, router: { op: 0, modellen: null, fout: null },
    fs: {}, info: { op: 0, d: null }, comfyLaatst: 0, comfyFreeGedaan: true, timer: null, histWis: [],
    geheugen: [], gTel: { dag: '', n: 0 }, merk: { pids: [], free: false }, herstartMerk: false, naloopBezig: null, blok: false, freeVraag: false };   // wv2984
  const MERK = deps.merk || null;   // wv2984: pad van het incognito-merkbestand (null = geen geheime taken)
  // wv3272: motor splat; deps.splat = alleen de toets (paden, tempo); deps.box(kop, regels) = box-rij in de machinekamer
  const SP = splatLib() ? splatLib().cfgVan(deps.splat) : null;
  // wv4654: ingebouwde flow Panorama. De release bevat geen studio-flows/, dus de pod zet hem één keer neer als de map nog ontbreekt
  // (bestaat hij al, ook aangepast, dan niets). Zo ziet een oudere pod hem nooit als "onbekende motor".
  if (deps.ingebouwd !== false) {
    const doel = path.join(FLOWS, 'panorama');
    try {
      if (!fs.existsSync(doel)) {
        fs.mkdirSync(path.join(doel + '.nieuw'), { recursive: true });
        fs.writeFileSync(path.join(doel + '.nieuw', 'flow.yaml'), JSON.stringify(PANORAMA_FLOW, null, 1) + '\n', { mode: 0o644 });
        fs.renameSync(doel + '.nieuw', doel);
        log('studio flow panorama neergezet (ingebouwd)');
      }
    } catch (e) { fout('studio-ingebouwd', e); }
  }
  if (deps.ingebouwd !== false) {
    for (const naam of Object.keys(BETAALD_FLOWS)) {
      const doel = path.join(FLOWS, naam);
      try {
        if (fs.existsSync(doel)) continue;
        fs.rmSync(doel + '.nieuw', { recursive: true, force: true });
        fs.mkdirSync(doel + '.nieuw', { recursive: true });
        fs.writeFileSync(path.join(doel + '.nieuw', 'flow.yaml'), JSON.stringify(BETAALD_FLOWS[naam].yaml, null, 1) + '\n', { mode: 0o644 });
        fs.writeFileSync(path.join(doel + '.nieuw', 'flow.json'), JSON.stringify(BETAALD_FLOWS[naam].json, null, 1) + '\n', { mode: 0o644 });
        fs.renameSync(doel + '.nieuw', doel);
        log('studio flow ' + naam + ' neergezet (ingebouwd, wv4651)');
      } catch (e) { fout('studio-ingebouwd', e); }
    }
  }
  st.splatIds = new Map();     // taak-id → asset-ids (alleen in het geheugen)
  st.splatHangt = null;        // { taak, naam, sinds, lang, box } zolang de app een stop niet bevestigde

  // ── opslag ──
  function mkdir(p) { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); }
  function schrijfJson(f, data) { mkdir(path.dirname(f)); const t = f + '.nieuw.' + process.pid; fs.writeFileSync(t, JSON.stringify(data, null, 1), { mode: 0o600 }); fs.renameSync(t, f); }
  function bewaarTaken() {
    const grens = klok() - GRENS.taken_bewaar_ms;
    st.taken = st.taken.filter(function (t) { return Date.parse(t.gemaakt) > grens; }).slice(-300);
    try { schrijfJson(TAKEN, { versie: 1, taken: st.taken }); return true; } catch (e) { fout('studio-taken', e); return false; }
  }
  function audit(o) {
    try { mkdir(DIR); fs.appendFileSync(AUDIT, JSON.stringify(Object.assign({ t: new Date(klok()).toISOString() }, o)) + '\n', { mode: 0o600 }); }
    catch (e) { fout('studio-audit', e); }
  }

  // ── verbruik en credit-rem (wv782 write-ahead; wv2751 credits i.p.v. euro's) ──
  // verbruik.jsonl: per ElevenLabs-taak eerst 'gereserveerd' (vóór de aanroep, synchroon in maak), daarna 'verrekend' (geleverd),
  // 'geschat' (aanroep gedaan, uitkomst onbekend: telt mee) of 'vrijgegeven' (nooit aangeroepen of door de aanbieder geweigerd: telt niet).
  // De laatste regel per taak telt; een open reservering telt mee. Geen tekst, alleen credits (credits_schat vooraf, credits = de kop).
  // Oude regels (vóór wv2751) hebben eur; die tellen alleen met hun credits mee.
  const VERBRUIK = path.join(DIR, 'verbruik.jsonl');
  const C = deps.credits || CREDITS.maak({ nu: klok });
  const vb = {};   // taak → { t, aanbieder, maand, soort, credits_schat, credits }
  (function laadVerbruik() {
    let t = '';
    try { t = fs.readFileSync(VERBRUIK, 'utf8'); } catch (e) { return; }
    t.split('\n').forEach(function (r) {
      if (!r.trim()) return;
      try { const o = JSON.parse(r); if (o && typeof o.taak === 'string' && (typeof o.eur === 'number' || typeof o.credits_schat === 'number')) vb[o.taak] = o; } catch (e) {}
    });
  })();
  function verbruikZet(taak, aanbieder, soort, schat, extra) {
    const o = Object.assign({ t: new Date(klok()).toISOString(), taak: taak, aanbieder: aanbieder, maand: (vb[taak] && vb[taak].maand) || dagNL(klok()).slice(0, 7),
      soort: soort, credits_schat: Math.max(0, Math.round(Number(schat) || 0)) }, extra || {});
    mkdir(DIR);
    fs.appendFileSync(VERBRUIK, JSON.stringify(o) + '\n', { mode: 0o600 });   // gooit bij een volle schijf: dan geen aanroep
    vb[taak] = o;
    return o;
  }
  // review wv2751 MOET 3: een open reservering van vóór wv2751 heeft alleen eur; dan een ruime schatting uit tekens en model
  function schatVan(o) { return typeof o.credits_schat === 'number' ? o.credits_schat : typeof o.tekens === 'number' ? CREDITS.schat(o.tekens, o.model) : 0; }
  function creditsVan(o) { return o.soort === 'vrijgegeven' ? 0 : typeof o.credits === 'number' ? o.credits : schatVan(o); }
  // credits die Studio (en Bandjes via Studio) sinds iso bij ElevenLabs verbruikte — bron voor de gezamenlijke credit-rem
  function creditsSinds(iso) {
    let s = 0;
    Object.keys(vb).forEach(function (k) { const o = vb[k]; if (o.aanbieder === 'elevenlabs' && String(o.t) >= iso) s += creditsVan(o); });
    return s;
  }
  C.bron('studio', creditsSinds);
  function bundelUit() { const b = C.stand(); return Object.assign({ tekst: C.tekst(b), studio_periode: creditsSinds(b.periode_van) }, b); }
  // ── wv4651: Comfy-verbruik, los van de ElevenLabs-rem (zie BETAALD) ──
  // comfy-verbruik.jsonl: per taak 'gereserveerd' (usd_schat, vóór de aanroep), daarna 'verrekend' (usd = gemeten saldoverschil; telt als
  // max(usd, usd_schat)), 'geschat' (aangeroepen, kosten niet gemeten: usd_schat telt) of 'vrijgegeven' (nooit ingediend of door ComfyUI geweigerd
  // vóór het uitvoeren: telt niet). Laatste regel per taak telt; een open reservering telt mee. Geen opdrachttekst, geen sleutel.
  const CVERBRUIK = path.join(DIR, 'comfy-verbruik.jsonl');
  const CBLOK = path.join(DIR, 'comfy-blok.json');
  const cvb = {};
  (function laadComfy() {
    let t = '';
    try { t = fs.readFileSync(CVERBRUIK, 'utf8'); } catch (e) { return; }
    t.split('\n').forEach(function (r) {
      if (!r.trim()) return;
      try { const o = JSON.parse(r); if (o && typeof o.taak === 'string' && typeof o.usd_schat === 'number') cvb[o.taak] = o; } catch (e) {}
    });
  })();
  function cZet(taak, soort, schat, extra) {
    const o = Object.assign({ t: new Date(klok()).toISOString(), taak: taak, aanbieder: 'comfy', maand: (cvb[taak] && cvb[taak].maand) || dagNL(klok()).slice(0, 7),
      soort: soort, usd_schat: Math.max(0, Math.round((Number(schat) || 0) * 1e5) / 1e5) }, extra || {});
    mkdir(DIR);
    fs.appendFileSync(CVERBRUIK, JSON.stringify(o) + '\n', { mode: 0o600 });   // gooit bij een volle schijf: dan geen aanroep
    cvb[taak] = o;
    return o;
  }
  function cTelt(o) {
    if (!o || o.soort === 'vrijgegeven') return 0;
    const sch = Number(o.usd_schat) || 0;
    return o.soort === 'verrekend' ? Math.max(Number(o.usd) || 0, sch) : sch;
  }
  function cMaand() {
    const m = dagNL(klok()).slice(0, 7);
    let s = 0;
    Object.keys(cvb).forEach(function (k) { if (cvb[k].maand === m) s += cTelt(cvb[k]); });
    return Math.round(s * 1e5) / 1e5;
  }
  function cBlok() { try { const j = JSON.parse(fs.readFileSync(CBLOK, 'utf8')); return j && j.reden ? j : null; } catch (e) { return null; } }
  // Saldo in dollars (summary.balance.amount_cents / 100) of een fout; sleutel alleen in de kop, nooit in een fout of log
  const SALDO_URL = deps.comfySaldoUrl || BETAALD.saldo_url;
  async function comfySaldo() {
    const k = typeof deps.comfySleutel === 'function' ? await deps.comfySleutel() : null;
    if (!k) throw new Error('geen Comfy-sleutel');
    const r = await doeFetch(SALDO_URL, { headers: { 'X-API-Key': k, 'User-Agent': 'socev-studio/1' }, signal: AbortSignal.timeout(BETAALD.saldo_ms) });
    const j = await r.json().catch(function () { return null; });
    const c = j && j.summary && j.summary.balance && j.summary.balance.amount_cents;
    if (!r.ok || typeof c !== 'number' || !isFinite(c)) throw new Error('saldo onleesbaar (HTTP ' + r.status + ')');
    return c / 100;
  }
  function betaaldStand() { return { maand_usd: cMaand(), plafond_usd: BETAALD.plafond_usd_maand, dicht: cBlok() ? true : false }; }
  (function laad() {
    try {
      const j = JSON.parse(fs.readFileSync(TAKEN, 'utf8'));
      st.taken = Array.isArray(j.taken) ? j.taken : [];
    } catch (e) { st.taken = []; }
    // Na een herstart loopt er niets meer: wat wachtte of bezig was, telt als onderbroken (nooit vanzelf opnieuw).
    let n = 0;
    st.taken.forEach(function (t) {
      if (t.status === 'wacht' || t.status === 'bezig') { t.status = 'onderbroken'; t.reden = 'de pod herstartte tijdens deze taak'; t.eind = new Date(klok()).toISOString(); n++; }
    });
    if (n) bewaarTaken();
    try { fs.rmSync(WERK, { recursive: true, force: true }); } catch (e) {}
    // wv782: open reserveringen na een herstart afsluiten. Was de aanbieder al aangeroepen, dan 'geschat' (telt mee, want misschien
    // geleverd en betaald); anders 'vrijgegeven'.
    Object.keys(vb).forEach(function (k) {
      if (vb[k].soort !== 'gereserveerd') return;
      const t = st.taken.find(function (x) { return x.id === k; });
      try { verbruikZet(k, vb[k].aanbieder, t && t.aangeroepen ? 'geschat' : 'vrijgegeven', t && t.aangeroepen ? schatVan(vb[k]) : 0, { na_herstart: true }); }
      catch (e) { fout('studio-verbruik', e); }
    });
    // wv4651: idem voor het Comfy-verbruik; een aangeroepen taak telt met zijn schatting
    Object.keys(cvb).forEach(function (k) {
      if (cvb[k].soort !== 'gereserveerd') return;
      const t = st.taken.find(function (x) { return x.id === k; });
      try { cZet(k, t && t.aangeroepen ? 'geschat' : 'vrijgegeven', cvb[k].usd_schat, { na_herstart: true }); } catch (e) { fout('studio-comfy-verbruik', e); }
    });
  })();

  // ── catalogus: lokale flows (map per flow; flow.yaml in JSON-vorm, want JSON is geldige YAML en de pod heeft geen YAML-lezer) ──
  function lokaleFlows() {
    let namen = [];
    try { namen = fs.readdirSync(FLOWS).filter(function (n) { return /^[a-z0-9][a-z0-9-]{1,40}$/.test(n); }).sort(); } catch (e) { namen = []; }
    // herladen op bestandstijd (§ 5.2, Fable K13): sleutel = namen + mtimes; ongewijzigd = uit het geheugen
    const delen = namen.map(function (n) {
      let a = 0, b = 0;
      try { a = fs.statSync(path.join(FLOWS, n, 'flow.yaml')).mtimeMs; } catch (e) {}
      try { b = fs.statSync(path.join(FLOWS, n, 'flow.json')).mtimeMs; } catch (e) {}
      return n + ':' + a + ':' + b;
    });
    const sleutel = delen.join('|');
    if (st.lokaal.sleutel === sleutel) return st.lokaal.flows;
    const flows = {};
    for (const n of namen) {
      const f = { id: n, bron: 'lokaal', fout: null };
      try {
        const y = JSON.parse(fs.readFileSync(path.join(FLOWS, n, 'flow.yaml'), 'utf8'));
        Object.assign(f, {
          titel: schoon(y.titel, 80) || n, uitleg: schoon(y.uitleg, 300), motor: String(y.motor || ''), status: String(y.status || 'proef'),
          uitvoer: String(y.uitvoer || 'beeld'), velden: Array.isArray(y.velden) ? y.velden : [], prijs: y.prijs || null,
          max_seconden: Math.max(10, Math.min(1800, Number(y.max_seconden) || 600)), gpu_mib_schatting: Math.max(0, Number(y.gpu_mib_schatting) || 0),
          tijd: schoon(y.tijd, 80), max_per_dag: Math.max(0, Math.min(GRENS.per_dag, Number(y.max_per_dag) || 0)),
          verborgen: y.verborgen === true, telefoonversie: y.telefoonversie === true, bandje: y.bandje === true,   // wv743
          stem: /^[a-z0-9]{2,20}:[A-Za-z0-9_.\/-]{1,80}$/.test(String(y.stem || '')) ? String(y.stem) : null,
          ai_model: /^[A-Za-z0-9][A-Za-z0-9 .+-]{1,39}$/.test(String(y.ai_model || '')) ? String(y.ai_model) : null,   // wv2614: beschrijving in Immich
          // wv2679: geheugenpoort (zie GEHEUGEN); alleen strenger te maken, de marge en het taalmodeladres staan in de pod
          ram_mib_schatting: Math.max(0, Math.min(200000, Number(y.ram_mib_schatting) || 0)), vrij_na: y.vrij_na === true, zonder_taalmodel: y.zonder_taalmodel === true,
          fps: Math.max(8, Math.min(30, Math.round(Number(y.fps) || 16))),   // wv3266: beelden per seconde van de mp4 (uitvoer video)
        });
        if (['comfyui', 'piper', 'elevenlabs', 'splat', 'panorama'].indexOf(f.motor) < 0) f.fout = 'onbekende motor';   // wv4654: panorama
        f.waarschuwing = schoon(y.waarschuwing, 240) || null;   // wv3272: vast schermzinnetje van de flow
        if (['proef', 'actief', 'uit'].indexOf(f.status) < 0) f.fout = 'onbekende status';
        if (f.motor === 'comfyui') f.api = JSON.parse(fs.readFileSync(path.join(FLOWS, n, 'flow.json'), 'utf8'));
        f.velden = f.velden.map(veldNorm).filter(Boolean);
        const nBeeld = f.velden.filter(function (v) { return v.soort === 'beeld'; }).length;   // wv2482
        if (nBeeld > 1) f.fout = 'hooguit één foto per flow';
        else if (nBeeld && f.motor !== 'comfyui') f.fout = 'een foto als invoer kan alleen bij ComfyUI';
        // wv3272: meerdere foto's alleen bij motor splat, precies één zo'n veld; zonder studio-splat.js kan het niet
        const nBeelden = f.velden.filter(function (v) { return v.soort === 'beelden'; }).length;
        if (nBeelden && f.motor !== 'splat' && f.motor !== 'panorama') f.fout = 'meerdere foto\'s als invoer kan alleen bij de 3D-motor';
        if (f.motor === 'splat') {
          f.uitvoer = '3d';
          if (nBeelden !== 1 || nBeeld) f.fout = 'een 3D-flow heeft precies één veld met foto\'s nodig';
          else if (!SP) f.fout = 'de 3D-onderdelen ontbreken in deze versie van de pod';
        }
        if (f.motor === 'panorama') {
          // wv4654: één PNG in Bestanden; 2–8 foto's (album of los, geen filmpje); de grenzen komen uit de pod, niet uit flow.yaml
          f.uitvoer = 'beeld';
          if (nBeelden !== 1 || nBeeld) f.fout = 'een panorama-flow heeft precies één veld met foto\'s nodig';
          else if (!SP) f.fout = 'de 3D-onderdelen ontbreken in deze versie van de pod';
          else f.velden = f.velden.map(function (v) {
            if (v.soort !== 'beelden') return v;
            const o = Object.assign({}, v, { min: SP.pano_min, max: SP.pano_max, bron: ['immich_album', 'immich'], doel: 'panorama' });
            delete o.film;
            return o;
          });
        }
        if (f.motor === 'elevenlabs') {
          // wv782: betaald. Tarieven en modellen uit de pod (ELEVEN), nooit uit flow.yaml: een flow kan zichzelf niet goedkoper maken.
          f.betaald = true; f.aanbieder = 'elevenlabs'; f.uitvoer = 'geluid';
          f.bestandsnaam = /^[a-z]{2,20}$/.test(String(y.bestandsnaam || '')) ? String(y.bestandsnaam) : 'stem';
          f.velden = f.velden.filter(function (v) { return ['model', 'snelheid', 'stabiliteit'].indexOf(v.naam) < 0; });
          f.velden.push({ naam: 'model', label: 'Model', soort: 'keuze', verplicht: true, meer: true, standaard: ELEVEN.standaard,
            opties: Object.keys(ELEVEN.modellen).map(function (k) { return { label: ELEVEN.modellen[k].naam, waarde: k }; }) });
          // wv803: stemgevoel uit de pod (grenzen gemeten), als getal-velden onder "meer"
          const sg = ELEVEN.stemgevoel;
          f.velden.push({ naam: 'snelheid', label: 'Snelheid (1 = normaal)', soort: 'getal', verplicht: false, meer: true, standaard: sg.snelheid.standaard, min: sg.snelheid.min, max: sg.snelheid.max, stap: 0.05 });
          f.velden.push({ naam: 'stabiliteit', label: 'Stabiliteit (hoger = rustiger, lager = expressiever)', soort: 'getal', verplicht: false, meer: true, standaard: sg.stabiliteit.standaard, min: sg.stabiliteit.min, max: sg.stabiliteit.max, stap: 0.05 });
          const tv = f.velden.find(function (v) { return v.naam === 'tekst'; }), sv = f.velden.find(function (v) { return v.naam === 'stem'; });
          if (!tv || !sv) f.fout = 'een ElevenLabs-flow heeft de velden tekst en stem nodig';
        }
        if (y.betaald === 'comfy') {
          // wv4651: betaald via het Comfy-tegoed. Welke knoop, wat hij kost en het plafond staan in de pod (BETAALD), niet hier.
          f.betaald = true; f.aanbieder = 'comfy';
          if (f.motor !== 'comfyui') f.fout = 'betaald via Comfy kan alleen bij ComfyUI';
          else if (['beeld', 'geluid', 'video'].indexOf(f.uitvoer) < 0) f.fout = 'onbekende uitvoer voor een betaalde flow';
          else if (f.verborgen) f.fout = 'een betaalde flow staat altijd zichtbaar in Studio';
          else {
            const pk = Object.keys(f.api || {}).map(function (k) { return f.api[k] && f.api[k].class_type; }).filter(function (c) { return Object.hasOwn(BETAALD.knopen, c); });
            if (pk.length !== 1) f.fout = 'een betaalde flow moet precies één betaalde knoop hebben';
            else f.betaald_klasse = pk[0];
          }
        } else if (y.betaald !== undefined && y.betaald !== false) f.fout = 'onbekende betaalwijze';
      } catch (e) { f.fout = 'flow.yaml of flow.json onleesbaar'; f.titel = f.titel || n; f.status = 'uit'; }
      flows[n] = f;
    }
    st.lokaal = { sleutel: sleutel, flows: flows };
    return flows;
  }
  // Een veld uit flow.yaml of uit flowstudio.parameters naar één vorm.
  function veldNorm(v) {
    if (!v || typeof v !== 'object') return null;
    const naam = String(v.naam || v.key || '');
    if (!/^[A-Za-z0-9_:.\-]{1,80}$/.test(naam)) return null;
    let soort = String(v.soort || v.type || 'tekst');
    soort = { text: 'tekst', textarea: 'tekstvak', number: 'getal', select: 'keuze', batch: 'aantal', boolean: 'schakel' }[soort] || soort;
    if (['tekst', 'tekstvak', 'getal', 'keuze', 'aantal', 'schakel', 'seed', 'beeld', 'beelden'].indexOf(soort) < 0) return null;
    const o = { naam: naam, label: schoon(v.label || naam, 80), soort: soort, verplicht: v.verplicht === true || v.required === true,
      meer: v.meer === true, standaard: v.standaard !== undefined ? v.standaard : v.default };
    if (soort === 'keuze') {
      const opties = (Array.isArray(v.opties) ? v.opties : Array.isArray(v.options) ? v.options : []).map(function (x) {
        const o = x && typeof x === 'object' ? { label: schoon(x.label, 60), waarde: x.waarde !== undefined ? x.waarde : x.value } : { label: schoon(x, 60), waarde: x };
        // wv2482: een keuze mag per optie meer knoopwaarden tegelijk zetten (bv. gezichten uit/licht/sterk = sterkte + mengen); alleen
        // gewone waarden, alleen paden van de vorm <knoop>.inputs.<veld> (de knopentoets ziet de ingevulde flow daarna nog)
        if (x && typeof x === 'object' && x.zet && typeof x.zet === 'object' && !Array.isArray(x.zet)) {
          const z = {};
          Object.keys(x.zet).slice(0, 12).forEach(function (k) {
            if (/^[A-Za-z0-9_:]{1,40}\.inputs\.[A-Za-z0-9_.]{1,80}$/.test(k) && ['string', 'number', 'boolean'].indexOf(typeof x.zet[k]) >= 0) z[k] = x.zet[k];
          });
          if (Object.keys(z).length) o.zet = z;
        }
        if (x && typeof x === 'object' && x.uitleg) o.uitleg = schoon(x.uitleg, 160);
        if (x && typeof x === 'object' && VOORBEWERKING.indexOf(x.voorbewerking) >= 0) o.voorbewerking = x.voorbewerking;   // wv2679
        return o;
      }).filter(function (x) { return ['string', 'number', 'boolean'].indexOf(typeof x.waarde) >= 0; }).slice(0, 40);
      if (!opties.length) return null;
      o.opties = opties;
    }
    if (soort === 'getal') { o.min = isFinite(Number(v.min)) ? Number(v.min) : null; o.max = isFinite(Number(v.max)) ? Number(v.max) : null; o.stap = Number(v.stap) || null; }
    if (soort === 'aantal') { o.min = 1; o.max = GRENS.aantal_max; if (o.standaard == null) o.standaard = 1; }
    if (soort === 'tekst' || soort === 'tekstvak') o.max = Math.min(GRENS.tekst_max, Number(v.max) || GRENS.tekst_max);
    if (soort === 'beeld') {
      // wv2482: grens in megapixel; de pod-grens (4 MP) is het plafond, een flow kan alleen lager. max_mp_per: { "<veld>=<waarde>": mp }
      const mp = Number(v.max_mp);
      o.max_mp = isFinite(mp) && mp > 0 ? Math.min(BEELD.max_mp_in, mp) : BEELD.max_mp_in;
      o.max_mp_per = {};
      if (v.max_mp_per && typeof v.max_mp_per === 'object') Object.keys(v.max_mp_per).slice(0, 12).forEach(function (k) {
        const g = Number(v.max_mp_per[k]);
        if (/^[A-Za-z0-9_:.\-]{1,80}=[A-Za-z0-9_.\-]{1,40}$/.test(k) && isFinite(g) && g > 0) o.max_mp_per[k] = Math.min(o.max_mp, g);
      });
      o.verplicht = true;
    }
    if (soort === 'beelden') { o.min = 2; o.max = 32; o.verplicht = true; o.bron = ['immich_album', 'immich', 'immich_video']; o.film = { min_s: FILM.min_s, max_s: FILM.max_s }; }   // wv3272; wv4185 film
    if (v.pad !== undefined) o.pad = (Array.isArray(v.pad) ? v.pad : [v.pad]).map(String).filter(function (p) { return /^[A-Za-z0-9_:]{1,40}\.inputs\.[A-Za-z0-9_.]{1,80}$/.test(p); });
    if (v.associateRole === 'prompt' || v.rol === 'prompt') o.rol = 'prompt';
    return o;
  }

  // ── catalogus: Router (FlowStudio-projecten als model) ──
  // De catalogus (alleen lezen) gaat wél naar Router, ook zonder sleutel; met sleutel gaat die mee (Fable wv707 #13).
  async function routerModellen(vers, sleutel) {
    if (!vers && st.router.modellen && klok() - st.router.op < ROUTER_MODELLEN_MS) return st.router.modellen;
    try {
      const r = await doeFetch(ROUTER + '/v1/models', { redirect: 'manual', headers: sleutel ? { Authorization: 'Bearer ' + sleutel } : {}, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { await r.text().catch(function () {}); throw new Error('Router gaf HTTP ' + r.status); }
      const j = await r.json();
      st.router = { op: klok(), modellen: Array.isArray(j && j.data) ? j.data : [], fout: null };
    } catch (e) {
      st.router.fout = foutTekst(e && e.message || e);
      st.router.op = klok();
      if (!st.router.modellen) st.router.modellen = [];
    }
    return st.router.modellen;
  }
  function routerFlow(m, sleutel, sleutelFout) {
    const id = String(m && m.id || '');
    const mm = /^Olares\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(id);
    if (!mm || m.owned_by !== 'Olares' || !m.flowstudio || !Array.isArray(m.flowstudio.parameters)) return null;
    const mode = String(m.mode || '');
    const uitvoer = mode === 'image_generation' ? 'beeld' : mode === 'music_generation' ? 'muziek' : mode === 'video_generation' ? 'video' : null;
    if (!uitvoer) return null;
    const velden = m.flowstudio.parameters.map(veldNorm).filter(Boolean);
    velden.forEach(function (v) {
      if (LABEL_NL[v.label]) v.label = LABEL_NL[v.label];
      // optionele tekstvelden naast de prompt (zoals de negatieve prompt) onder "Meer": het formulier blijft kort
      if (!v.verplicht && v.rol !== 'prompt' && (v.soort === 'tekst' || v.soort === 'tekstvak')) v.meer = true;
    });
    if (uitvoer === 'muziek') velden.forEach(function (v) {
      // de songtekst hoort bij muziek in beeld (niet onder Meer); de duur begrenst de GPU-tijd
      if (v.naam === 'lyrics' && (v.soort === 'tekst' || v.soort === 'tekstvak')) { v.soort = 'tekstvak'; v.meer = false; }
      if (v.naam === 'max_duration' && v.soort === 'getal') {
        v.min = Math.max(MUZIEK_DUUR.min, v.min == null ? MUZIEK_DUUR.min : v.min); v.max = Math.min(MUZIEK_DUUR.max, v.max == null ? MUZIEK_DUUR.max : v.max);
      }
      if (v.soort === 'aantal') v.max = Math.min(v.max, MUZIEK_AANTAL_MAX);
    });
    if ((m.canonical_fields || []).indexOf('seed') >= 0 && !velden.some(function (v) { return v.naam === 'seed'; }))
      velden.push({ naam: 'seed', label: 'Seed (zelfde getal = zelfde uitkomst)', soort: 'seed', meer: true, standaard: null, verplicht: false });
    let reden = null;
    if (uitvoer === 'video') reden = 'nog niet klaar: de videoroute van Router is nog niet gebouwd';
    else if (m.readiness && m.readiness !== 'ready') reden = 'FlowStudio meldt: ' + schoon(m.readiness, 40);
    else if (sleutelFout) reden = 'de kluis is nu niet bereikbaar; de Router-sleutel kan niet gelezen worden';
    else if (!sleutel) reden = 'wacht op sleutel';
    return { id: 'fs-' + mm[1], project: mm[1], bron: 'router', model: id, titel: schoon(m.name, 80) || id, uitleg: 'FlowStudio-project op Olares', motor: 'router',
      status: 'actief', uitvoer: uitvoer, velden: velden, max_seconden: uitvoer === 'muziek' ? 1200 : 900, gpu_mib_schatting: 0, reden: reden,
      tijd: uitvoer === 'beeld' ? '± 1 min; eerste keer langer' : uitvoer === 'muziek' ? 'enkele minuten; eerste keer langer' : '' };
  }

  // ── geheugencontrole vóór een FlowStudio-taak (wv736; zie de kop) ──
  function vrijGeheugenMib() {
    try {
      const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(fs.readFileSync(MEMINFO, 'utf8'));
      return m ? Math.floor(Number(m[1]) / 1024) : null;
    } catch (e) { return null; }
  }
  // FlowStudio-project lezen: alleen GET, zonder kop (de Router-sleutel gaat nooit naar FlowStudio). Onleesbaar = null (1 min onthouden).
  async function fsProject(pid, vers) {
    const c = st.fs[pid];
    if (!vers && c && klok() - c.op < FS_PROJECT_MS) return c.d;
    let d = null;
    try {
      const r = await doeFetch(FLOWSTUDIO + '/api/projects/' + pid, { redirect: 'manual', signal: AbortSignal.timeout(T.fsTimeout) });
      if (r.ok) {
        const j = await r.json().catch(function () { return null; });   // onbekende /api-paden geven HTML met 200 (gemeten)
        const nodig = j && Number(j.estHostMemMib);
        if (j && j.id === pid && isFinite(nodig) && nodig > 0) d = { nodig_mib: Math.round(nodig), status: schoon(j.status, 30).toLowerCase(),
          lopend: isFinite(Number(j.runningJobCount)) ? Number(j.runningJobCount) : null };
      } else await r.text().catch(function () {});
    } catch (e) { d = null; }
    st.fs[pid] = { op: klok(), d: d };
    return d;
  }
  // Tekort = { nodig_mib, vrij_mib } of null. Alleen als de motor op standby staat: draait hij al, dan zit zijn geheugen al in gebruik
  // en zegt MemAvailable niets meer over deze taak.
  async function geheugenTekort(pid, vers) {
    if (!pid) return null;
    const p = await fsProject(pid, vers);
    if (!p || p.status !== 'standby' || p.lopend > 0) return null;   // loopt er al een taak, dan is de motor warm
    const vrij = vrijGeheugenMib();
    if (vrij == null || vrij >= p.nodig_mib) return null;
    return { nodig_mib: p.nodig_mib, vrij_mib: vrij };
  }
  function geheugenTekst(nodigMib, vrijMib, uitvoer) {
    const gb = function (x) { return Math.round(x / 1024); };
    const nodig = nodigMib > 0 ? nodigMib : 48 * 1024;
    // meldt FlowStudio een tekort terwijl de pod genoeg ziet, dan rekent FlowStudio anders (zie ONZEKER in de kop): beide getallen noemen
    const stand = vrijMib == null ? ' GB nodig)' : vrijMib < nodig ? ' GB nodig, nu ' + gb(vrijMib) + ' GB vrij)'
      : ' GB nodig; FlowStudio meldt een tekort, de pod ziet ' + gb(vrijMib) + ' GB vrij)';
    return 'Olares heeft nu te weinig vrij geheugen voor FlowStudio (± ' + gb(nodig) + stand + (uitvoer === 'beeld' ? '; MOSS-Image rechtstreeks werkt wel' : '');
  }
  // De fout van Router/FlowStudio als het geheugen op is (gemeten 22-10: error als tekst, error_code upstream_capacity_unavailable).
  function isGeheugenFout(j) {
    if (!j || typeof j !== 'object') return false;
    const e = j.error, pr = j.provider_response && typeof j.provider_response === 'object' ? j.provider_response : {};
    const teksten = [j.error_code, pr.error_code, typeof e === 'string' ? e : e && (e.code || e.message), typeof pr.error === 'string' ? pr.error : pr.error && (pr.error.code || pr.error.message)];
    return teksten.some(function (x) { return /engine_host_mem_unavailable|upstream_capacity_unavailable/i.test(String(x || '')); })
      || (e && typeof e === 'object' && /upstream_capacity_unavailable/i.test(String(e.type || '')));
  }
  function flowUit(f) {
    const klaar = !f.fout && !f.reden && f.status !== 'uit';
    return { id: f.id, titel: f.titel, uitleg: f.uitleg || '', motor: f.motor,
      motor_naam: f.aanbieder === 'comfy' ? 'betaald · ' + (BETAALD.knopen[f.betaald_klasse] || {}).maker + ' via het Comfy-tegoed (gaat naar buiten)'   // wv4651
        : f.motor === 'router' ? 'lokaal · FlowStudio via Router' : f.motor === 'piper' ? 'lokaal · Piper op de pod (CPU)'
        : f.motor === 'elevenlabs' ? 'betaald · ElevenLabs via Router (de tekst gaat naar ElevenLabs, VS)'
        : f.motor === 'splat' ? 'lokaal · 3D-app op Olares (eigen videokaart)'
        : f.motor === 'panorama' ? 'lokaal · 3D-app op Olares (eigen videokaart, AnyStitch; alleen privé)' : 'lokaal · ComfyUI rechtstreeks',   // wv4654
      waarschuwing: f.waarschuwing || null,   // wv3272
      status: f.status, uitvoer: f.uitvoer, klaar: klaar, reden: f.fout || f.reden || (f.status === 'uit' ? 'staat uit' : null),
      prijs: f.aanbieder === 'comfy' ? (BETAALD.knopen[f.betaald_klasse] || {}).tekst + '; deze maand ' + usdTekst(cMaand()) + ' van ' + usdTekst(BETAALD.plafond_usd_maand) + ' gebruikt; elke keer je vingerafdruk'   // wv4651
        : f.betaald ? 'ElevenLabs-credits · ± 1 credit per 2 tekens (v3 en Multilingual 1 per teken)' : 'gratis', tijd: f.tijd || '',
      vers_per_keer: f.status === 'proef' || f.betaald === true, bandje: f.bandje === true, stem: f.stem || null,
      betaald: f.betaald === true, aanbieder: f.aanbieder || null,
      credits_tabel: f.aanbieder === 'elevenlabs' ? creditsTabel() : null,   // wv2751: credits per teken per model
      velden: (f.velden || []).map(function (v) {
        const o = Object.assign({}, v); delete o.pad;
        if (o.opties) o.opties = o.opties.map(function (x) { const y = Object.assign({}, x); delete y.zet; delete y.voorbewerking; return y; });   // wv2482, wv2679
        return o;
      }) };
  }
  async function catalogus(vers) {
    let sleutelFout = false;
    const sleutel = await deps.sleutel().catch(function (e) { fout('studio-sleutel', e); sleutelFout = true; return null; });
    const ms = await routerModellen(vers, sleutel);
    const lijst = [];
    ms.forEach(function (m) { const f = routerFlow(m, !!sleutel, sleutelFout); if (f) lijst.push(f); });
    // geheugen: alleen voor flows die verder klaar zijn, zodat de flow in de app niet "klaar" lijkt (FlowStudio-cache 1 min)
    await Promise.all(lijst.filter(function (f) { return !f.reden; }).map(async function (f) {
      const g = await geheugenTekort(f.project, false);
      if (g) { f.reden = geheugenTekst(g.nodig_mib, g.vrij_mib, f.uitvoer); f.geheugen = g; }
    }));
    const lok = lokaleFlows();
    // wv4651: Comfy-sleutel alleen lezen als er een betaalde Comfy-flow is; zonder sleutel of met een open blokkade wacht de flow
    let csl = null, cslFout = false;
    const cblok = cBlok();
    if (Object.keys(lok).some(function (k) { return lok[k].aanbieder === 'comfy' && !lok[k].fout; }) && typeof deps.comfySleutel === 'function')
      csl = await deps.comfySleutel().catch(function (e) { fout('studio-comfy-sleutel', e); cslFout = true; return null; });
    // wv782: een betaalde flow zonder Router-sleutel wacht (kopie: het cache-object van lokaleFlows blijft schoon)
    Object.keys(lok).forEach(function (k) {
      const f = lok[k];
      if (f.aanbieder === 'comfy' && !f.fout) {
        const r = cblok ? 'Comfy rekende meer dan verwacht; de betaalde flows staan dicht tot de machinekamer het nakijkt'
          : !csl ? (cslFout ? 'de kluis is nu niet bereikbaar; de Comfy-sleutel kan niet gelezen worden' : 'wacht op de Comfy-sleutel (comfy_org_api_key)') : null;
        lijst.push(r ? Object.assign({}, f, { reden: r }) : f);
        return;
      }
      if ((f.motor === 'splat' || f.motor === 'panorama') && !f.fout) { const r = splatReden(); if (r) { lijst.push(Object.assign({}, f, { reden: r })); return; } }   // wv3272
      if (f.aanbieder === 'elevenlabs' && !f.fout && !sleutel) lijst.push(Object.assign({}, f, { reden: sleutelFout ? 'de kluis is nu niet bereikbaar; de Router-sleutel kan niet gelezen worden' : 'wacht op de Router-sleutel (router_studio_key)' }));
      else lijst.push(f);
    });
    return { flows: lijst, sleutel: !!sleutel, router_fout: st.router.fout };
  }

  // ── stand ──
  function vandaagN() { const d = dagNL(klok()); return st.taken.filter(function (t) { return dagNL(Date.parse(t.gemaakt)) === d; }).length + (st.gTel.dag === d ? st.gTel.n : 0); }
  function stand() {
    const maand = dagNL(klok()).slice(0, 7);
    // alleen de tijd tussen indienen en klaar (niet het wachten op een bezette ComfyUI; Fable wv707 #12)
    const gpuS = st.taken.filter(function (t) { return t.gpu_s > 0 && dagNL(Date.parse(t.gemaakt)).slice(0, 7) === maand; })
      .reduce(function (s, t) { return s + t.gpu_s; }, 0);
    return { vandaag: vandaagN(), per_dag: GRENS.per_dag, in_rij: st.rij.length, rij_max: GRENS.rij, bezig: st.bezig ? (st.bezig.geheim ? 'incognito' : st.bezig.naloop ? 'opruimen' : st.bezig.id) : null,
      gpu_minuten_maand: Math.round(gpuS / 6) / 10, elevenlabs: bundelUit(), comfy: betaaldStand(),   // wv4651
      splat_wacht: st.splatHangt ? (st.splatHangt.lang ? 'de 3D-app reageert niet; 3D-taken wachten' : 'wacht tot de 3D-app stopt') : null };   // wv3272
  }
  function taakUit(t) {
    return { id: t.id, flow: t.flow, titel: t.titel, motor: t.motor, uitvoer: t.uitvoer, status: t.status, fase: t.fase || null, procent: t.procent == null ? null : t.procent,
      reden: t.reden || null, gemaakt: t.gemaakt, start: t.start || null, eind: t.eind || null, duur_s: t.duur_s || null, velden: t.velden,
      bestanden: t.bestanden || [], plek_in_rij: t.status === 'wacht' ? st.rij.indexOf(t.id) + 1 : null, meting: t.meting || null,
      bron: t.bron || null, noot: t.noot || null, splat: t.splat || null,   // wv3272: alleen bron, aantallen, maten
      seintje: t.seintje && t.seintje !== 'stil' ? t.seintje : null,   // wv4173: wanneer het seintje ging (null = geen)
      beeld: t.beeld ? { breed: t.beeld.breed, hoog: t.beeld.hoog, verkleind: t.beeld.verkleind === true, immich: t.beeld.immich || null } : null,   // wv2482, wv2614
      immich: t.immich ? { stapel: t.immich.stapel === true, albums: t.immich.albums || 0, dubbel: t.immich.dubbel === true, link: t.immich.link || null, noot: t.immich.noot || null } : null,   // wv2614
      betaald: t.betaald === true, kosten_credits: t.betaald && t.aanbieder !== 'comfy' ? (vb[t.id] ? creditsVan(vb[t.id]) : t.prijs_vooraf || 0) : 0,
      kosten_staat: t.betaald && t.aanbieder !== 'comfy' && vb[t.id] ? vb[t.id].soort : t.aanbieder === 'comfy' && cvb[t.id] ? cvb[t.id].soort : null, credits: t.credits == null ? null : t.credits,
      kosten_usd: t.aanbieder === 'comfy' ? (cvb[t.id] ? cTelt(cvb[t.id]) : t.prijs_vooraf || 0) : undefined };   // wv4651
  }

  // ── invoer ──
  function waardenVan(f, invoer) {
    const uit = {};
    invoer = invoer && typeof invoer === 'object' ? invoer : {};
    for (const v of f.velden) {
      let w = invoer[v.naam];
      if (w === undefined || w === null || w === '') w = v.standaard;
      if (v.soort === 'tekst' || v.soort === 'tekstvak') {
        w = schoon(w == null ? '' : w, 20000);
        if (w.length > v.max) return { fout: v.label + ': hooguit ' + v.max + ' tekens' };
        if (v.verplicht && !w.trim()) return { fout: v.label + ' is leeg' };
      } else if (v.soort === 'keuze') {
        const o = v.opties.find(function (x) { return String(x.waarde) === String(w); });
        if (!o) return { fout: v.label + ': kies een van de opties' };
        w = o.waarde;
      } else if (v.soort === 'getal' || v.soort === 'aantal') {
        w = Number(w);
        if (!isFinite(w)) return { fout: v.label + ' moet een getal zijn' };
        if (v.min != null && w < v.min) return { fout: v.label + ': minstens ' + v.min };
        if (v.max != null && w > v.max) return { fout: v.label + ': hooguit ' + v.max };
        if (v.soort === 'aantal') w = Math.round(w);
      } else if (v.soort === 'seed') {
        w = (w === undefined || w === null || w === '') ? crypto.randomInt(0, 2 ** 47) : Number(w);
        if (!Number.isSafeInteger(w) || w < 0) return { fout: 'seed moet een geheel getal ≥ 0 zijn' };
      } else if (v.soort === 'schakel') {
        w = w === true || w === 'true' || w === 1;
      } else if (v.soort === 'beelden') {
        // wv3272: heel Immich-album of 2–32 losse foto's uit Immich; ids alleen als UUID. wv4654: grenzen en bronnen per veld (panorama 2–8, geen filmpje)
        const bronMag = function (b) { return !Array.isArray(v.bron) || v.bron.indexOf(b) >= 0; };
        const mn = Number.isInteger(v.min) ? v.min : 2, mx = Number.isInteger(v.max) ? v.max : 32;
        if (w && typeof w === 'object' && !Array.isArray(w) && typeof w.immich_album === 'string') {
          if (!bronMag('immich_album')) return { fout: v.label + ': een heel album kan hier niet; kies losse foto\'s' };
          if (!UUID_RE.test(w.immich_album)) return { fout: v.label + ': onbekend album in Immich' };
          w = { album: w.immich_album };
        } else if (w && typeof w === 'object' && Array.isArray(w.immich)) {
          const l = w.immich.map(String);
          if (l.length < mn || l.length > mx) return { fout: v.label + ': kies ' + mn + ' tot ' + mx + ' foto\'s' };
          if (!l.every(function (x) { return UUID_RE.test(x); })) return { fout: v.label + ': onbekende foto in Immich' };
          if (new Set(l).size !== l.length) return { fout: v.label + ': een foto staat er twee keer in' };
          w = { los: l };
        } else if (w && typeof w === 'object' && !Array.isArray(w) && typeof w.immich_video === 'string') {
          // wv4185: één filmpje uit Immich
          if (!bronMag('immich_video')) return { fout: v.label + ': een filmpje kan hier niet; kies foto\'s' };
          if (!UUID_RE.test(w.immich_video)) return { fout: v.label + ': onbekend filmpje in Immich' };
          w = { video: w.immich_video };
        } else return { fout: v.label + ': kies een album, foto\'s of een filmpje uit Immich' };
      } else if (v.soort === 'beeld') {
        // wv2482: alleen het nummer van een klaarstaande upload van dít apparaat; naam en inhoud komen van de pod
        // wv2614: of het id van een foto in Immich (de pod haalt hem zelf)
        if (w && typeof w === 'object' && typeof w.immich === 'string') {
          if (!UUID_RE.test(w.immich)) return { fout: v.label + ': onbekende foto in Immich' };
          w = { immich: w.immich };
        } else {
          const n = w && typeof w === 'object' ? Number(w.n) : NaN;
          if (!Number.isInteger(n) || n < 1 || n > 10) return { fout: v.label + ': kies eerst een foto' };
          w = { n: n };
        }
      }
      uit[v.naam] = w;
    }
    return { waarden: uit };
  }

  // ── bron van een taak (wv743): alleen deze velden, alleen bekende vormen ──
  function bronNorm(b) {
    if (!b || typeof b !== 'object' || b.soort !== 'bandje') return null;
    const o = { soort: 'bandje', praktijk: String(b.praktijk || ''), bandje: String(b.bandje || ''), versie: Number(b.versie),
      tekst_hash: String(b.tekst_hash || ''), stem: schoon(b.stem, 100) };
    if (b.model && Object.hasOwn(ELEVEN.modellen, String(b.model))) o.model = String(b.model);   // wv782
    if (b.proef === true) o.proef = true;   // wv803: één proefzin; bandjes.naKlaar laat het register dan ongemoeid
    if (Number.isInteger(b.basis) && b.basis >= 0) o.basis = b.basis;   // wv830: registerversie bij Maak (versie = de werkversie)
    if (!/^[a-z]{2,20}$/.test(o.praktijk) || !/^[a-z]{2}-[a-z0-9-]{2,30}$/.test(o.bandje) || !Number.isInteger(o.versie) || o.versie < 0 || !/^[a-f0-9]{8,64}$/.test(o.tekst_hash)) return null;
    return o;
  }
  function bronLabel(b) { return b.praktijk + ' · ' + b.bandje + ' · v' + b.versie + (b.proef ? ' · proefzin' : ''); }

  // ── foto als invoer (wv2482; zie BEELD bovenaan) ──
  // python3 -I studio-beeld.py <stand> …: één JSON-regel terug; exit 2 = geweigerd met reden. Nooit de bestandsnaam doorgeven.
  const PY = deps.python || { bin: 'python3', script: path.join(__dirname, 'studio-beeld.py') };
  function beeldPy(args, ms) {
    return new Promise(function (klaar) {
      let k, uit = '', af = false;
      const eind = function (r) { if (af) return; af = true; clearTimeout(tm); klaar(r); };
      try { k = spawn(PY.bin, ['-I', PY.script].concat(args), { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch (e) { return klaar({ ok: false, reden: 'de beeldcontrole start niet' }); }
      const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ ok: false, reden: 'de beeldcontrole duurde te lang' }); }, ms || BEELD.py_ms);
      k.stdout.on('data', function (b) { if (uit.length < 4000) uit += b; });
      k.on('error', function () { eind({ ok: false, reden: 'de beeldcontrole start niet' }); });
      k.on('close', function (code) {
        let j = null;
        try { j = JSON.parse(uit.trim().split('\n').pop()); } catch (e) { j = null; }
        if (!j || typeof j !== 'object') return eind({ ok: false, reden: 'de beeldcontrole gaf geen antwoord (code ' + code + ')' });
        if (code !== 0 || j.ok !== true) return eind({ ok: false, reden: schoon(j.reden || 'foto geweigerd', 120) });
        eind(j);
      });
    });
  }
  // wv2984: zelfde controle zonder bestand. Bytes op stdin, nieuw beeld (als dat er is) van fd 3, JSON van stdout.
  // → { ok:true, ...json, bytes: Buffer|null } of { ok:false, reden }. Nooit een pad, nooit beeldinhoud in een melding.
  function beeldPijp(args, buf) {
    return new Promise(function (klaar) {
      let k, uit = '', af = false;
      const fd3 = []; let n3 = 0;
      const eind = function (r) { if (af) return; af = true; clearTimeout(tm); fd3.length = 0; klaar(r); };
      try { k = spawn(PY.bin, ['-I', PY.script].concat(args), { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'pipe', 'ignore', 'pipe'] }); }
      catch (e) { return klaar({ ok: false, reden: 'de beeldcontrole start niet' }); }
      const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ ok: false, reden: 'de beeldcontrole duurde te lang' }); }, BEELD.py_ms);
      k.stdout.on('data', function (b) { if (uit.length < 4000) uit += b; });
      k.stdio[3].on('data', function (b) { n3 += b.length; if (n3 <= BEELD.uit_lees_max) fd3.push(b); });
      k.stdio[3].on('error', function () {});
      k.stdin.on('error', function () {});
      k.on('error', function () { eind({ ok: false, reden: 'de beeldcontrole start niet' }); });
      k.on('close', function (code) {
        let j = null;
        try { j = JSON.parse(uit.trim().split('\n').pop()); } catch (e) { j = null; }
        if (!j || typeof j !== 'object') return eind({ ok: false, reden: 'de beeldcontrole gaf geen antwoord (code ' + code + ')' });
        if (code !== 0 || j.ok !== true) return eind({ ok: false, reden: schoon(j.reden || 'beeld geweigerd', 120) });
        if (n3 > BEELD.uit_lees_max) return eind({ ok: false, reden: 'het beeld werd te groot' });
        j.bytes = n3 ? Buffer.concat(fd3) : null;
        eind(j);
      });
      k.stdin.end(buf);
    });
  }
  // wv4637 (Imagine "Naar SVG"): svg-schoon.py (python3 -I, zelfde map) saneert de SVG van ComfyUI; stdin = SVG, stdout = één JSON-regel
  // { ok, svg, weg } of { ok: false, reden }. Geen tijdelijk bestand, vaste omgeving, harde tijdgrens. Aangeroepen door imagine.js.
  const SVG_PY = deps.svgSchoon || { bin: PY.bin, script: path.join(__dirname, 'svg-schoon.py'), ms: 30 * 1000, max: 16 * 1024 * 1024 };
  function svgSchoon(buf) {
    return new Promise(function (klaar) {
      let k, n = 0, af = false;
      const uit = [];   // review Codex ZOU 1: buffers, pas aan het eind als UTF-8 lezen (geen teken over een chunkgrens kapot)
      const eind = function (r) { if (af) return; af = true; clearTimeout(tm); klaar(r); };
      try { k = spawn(SVG_PY.bin, ['-I', SVG_PY.script], { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'pipe', 'ignore'] }); }
      catch (e) { return klaar({ ok: false, reden: 'schoonmaken start niet' }); }
      const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ ok: false, reden: 'schoonmaken duurde te lang' }); }, SVG_PY.ms);
      k.stdout.on('data', function (b) { n += b.length; if (n <= SVG_PY.max) uit.push(b); });
      k.stdin.on('error', function () {});
      k.on('error', function () { eind({ ok: false, reden: 'schoonmaken start niet' }); });
      k.on('close', function (code) {
        let j = null;
        if (n <= SVG_PY.max) { try { j = JSON.parse(Buffer.concat(uit).toString('utf8').trim().split('\n').pop()); } catch (e) { j = null; } }
        uit.length = 0;
        if (!j || typeof j !== 'object' || code !== 0) return eind({ ok: false, reden: 'schoonmaken gaf geen antwoord' });
        if (j.ok !== true || typeof j.svg !== 'string') return eind({ ok: false, reden: schoon(j.reden || 'geweigerd', 120) });
        eind({ ok: true, svg: j.svg, weg: j.weg && typeof j.weg === 'object' ? { elementen: Number(j.weg.elementen) || 0, attributen: Number(j.weg.attributen) || 0 } : null });
      });
      k.stdin.end(buf);
    });
  }
  // Grens voor deze taak: max_mp van het veld, of lager via max_mp_per ("schaal=4": 1).
  function beeldGrens(v, waarden) {
    let g = v.max_mp;
    Object.keys(v.max_mp_per || {}).forEach(function (k) {
      const i = k.indexOf('=');
      if (String(waarden[k.slice(0, i)]) === k.slice(i + 1)) g = Math.min(g, v.max_mp_per[k]);
    });
    return g;
  }
  const mpTekst = function (b, h) { return String(Math.round(b * h / 1e5) / 10).replace('.', ',') + ' MP'; };
  // Neemt de klaarstaande upload over, toetst en verkleint hem in een eigen tijdelijke map. Geeft { fout, status } of
  // { map, beeld, noot, weg } — weg() verbruikt de upload pas als de taak echt in de rij staat (een 403 vers_nodig laat hem staan).
  async function beeldKlaar(f, waarden, ctx, beurt) {
    const v = f.velden.find(function (x) { return x.soort === 'beeld'; });
    if (!v) return null;
    let x, bronNoot = null, immichBron = null;
    if (waarden[v.naam].immich) {
      const hi = await immichHaal(waarden[v.naam].immich);
      if (hi.fout) return hi;
      x = { bytes: hi.bytes, weg: null }; bronNoot = hi.noot; immichBron = waarden[v.naam].immich;
    } else {
      if (typeof (ctx && ctx.neemUpload) !== 'function') return { status: 400, fout: 'foto\'s als invoer kunnen hier niet' };
      x = ctx.neemUpload(beurt, waarden[v.naam].n);
    }
    if (!x || !Buffer.isBuffer(x.bytes)) return { status: 409, fout: 'de foto is niet (meer) aangekomen; kies hem opnieuw' };
    if (x.bytes.length > BEELD.max_bytes) return { status: 413, fout: 'foto groter dan 20 MB' };
    const soort = beeldSoort(x.bytes);
    if (!soort) return { status: 415, fout: 'alleen jpg, png of webp (HEIC: eerst omzetten of een schermafdruk maken)' };
    const grens = beeldGrens(v, waarden);
    const map = path.join(WERK, '_in-' + hex16());
    const opruim = function () { try { fs.rmSync(map, { recursive: true, force: true }); } catch (e) {} };
    try {
      mkdir(map);
      const bron = path.join(map, 'bron.' + soort);
      fs.writeFileSync(bron, x.bytes, { mode: 0o600 });
      const r = await beeldPy(['neem', bron, path.join(map, 'klein'), String(grens)]);
      if (!r.ok) { opruim(); return { status: 400, fout: 'foto geweigerd: ' + r.reden }; }
      const fmt = { JPEG: 'jpg', PNG: 'png', WEBP: 'webp' }[r.formaat];
      if (fmt !== soort) { opruim(); return { status: 415, fout: 'foto geweigerd: de inhoud past niet bij het bestandstype' }; }
      let invoer = bron, ext = soort, b = r.breed, h = r.hoog, noot = null;
      if (r.verkleind) {
        ext = r.ext === 'jpg' ? 'jpg' : 'png'; invoer = path.join(map, 'klein.' + ext); b = r.nieuw_breed; h = r.nieuw_hoog;
        if (!fs.existsSync(invoer)) { opruim(); return { status: 500, fout: 'verkleinen van de foto lukte niet' }; }
        fs.rmSync(bron, { force: true });
        noot = 'foto verkleind van ' + mpTekst(r.breed, r.hoog) + ' naar ' + mpTekst(b, h) + ' (grens voor deze stand: ' + String(grens).replace('.', ',') + ' MP)';
      }
      fs.renameSync(invoer, path.join(map, 'invoer.' + ext));
      if (bronNoot) noot = noot ? bronNoot + '; ' + noot : bronNoot;
      const bb = { veld: v.naam, breed: b, hoog: h, ext: ext, verkleind: !!r.verkleind, grens_mp: grens };
      if (immichBron) bb.immich = immichBron;   // wv2614
      return { map: map, beeld: bb, noot: noot,
        weg: function () { try { if (x.weg) x.weg(); } catch (e) { fout('studio-upload-weg', e); } }, opruim: opruim };
    } catch (e) { opruim(); fout('studio-beeld', e); return { status: 500, fout: 'de foto kon niet klaargezet worden' }; }
  }

  // ── Immich als bron en bestemming (wv2614; zie IMMICH bovenaan) ──
  const immichBezig = new Set();
  function immichClient() { const c = typeof deps.immich === 'function' ? deps.immich() : deps.immich; return c && typeof c.fotoInfo === 'function' ? c : null; }
  function immichNiet(e) { fout('studio-immich', e); return { status: 503, fout: e && e.code === 'GEEN_SLEUTEL' ? 'Immich-sleutel ontbreekt' : 'Immich is nu niet bereikbaar' }; }
  // → { bytes, noot } of { status, fout }. Origineel als dat jpg/png/webp ≤ 20 MB is, anders het grote voorbeeldbeeld met noot.
  async function immichHaal(id) {
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    let info;
    try { info = await im.fotoInfo(id); } catch (e) { return immichNiet(e); }
    if (!info) return { status: 404, fout: 'deze foto staat niet (meer) in Immich' };
    if (!info.beeld) return { status: 415, fout: 'dit is een video; kies een foto' };
    if (info.prullenbak) return { status: 409, fout: 'deze foto ligt in de prullenbak van Immich' };
    const soortOk = ['image/jpeg', 'image/png', 'image/webp'].indexOf(info.mime) >= 0, maatOk = info.grootte == null || info.grootte <= BEELD.max_bytes;
    let reden = !soortOk ? 'geen jpg, png of webp' : !maatOk ? 'groter dan 20 MB' : null;
    if (!reden) {
      try { const o = await im.origineel(id); return { bytes: o.data, noot: null }; }
      catch (e) { if (e && (e.code === 'SOORT' || e.code === 'GROOT')) reden = e.code === 'GROOT' ? 'groter dan 20 MB' : 'geen jpg, png of webp'; else return immichNiet(e); }
    }
    try { const p = await im.beeld(id, 'groot'); return { bytes: p.data, noot: 'het origineel in Immich is ' + reden + ': gewerkt met het grote voorbeeldbeeld van Immich (± 1440 px)' }; }
    catch (e) { return immichNiet(e); }
  }
  async function immichAlbums() {
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    let l;
    try { l = await im.albums(); } catch (e) { return immichNiet(e); }
    const uit = l.map(function (a) { return { id: a.id, naam: a.naam, aantal: a.aantal, omslag: a.omslag, memorylane: /(^|\n)memorylane:[0-9a-f]{16}\s*$/.test(a.omschrijving || '') || / \(ML\)$/.test(a.naam || '') }; });
    uit.sort(function (a, b) { return (b.memorylane ? 1 : 0) - (a.memorylane ? 1 : 0) || String(a.naam).localeCompare(String(b.naam), 'nl'); });
    return { status: 200, albums: uit };
  }
  async function immichFotos(albumId) {
    if (!UUID_RE.test(String(albumId || ''))) return { status: 400, fout: 'onbekend album' };
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    try { const l = await im.albumFotos(albumId, IMMICH.fotos_max); return { status: 200, fotos: l.filter(function (x) { return x.beeld; }).map(function (x) { return { id: x.id, ratio: x.ratio }; }) }; }
    catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return { status: 404, fout: 'dit album bestaat niet (meer)' }; return immichNiet(e); }
  }
  // wv4173 (2C84 c): rij "Nieuwste foto's" bovenaan de kiezer (ook Imagine): Davids eigen tijdlijn, nieuwste eerst, alleen beelden
  async function immichNieuwste() {
    const im = immichClient();
    if (!im || typeof im.nieuwsteFotos !== 'function') return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    try { const l = await im.nieuwsteFotos(IMMICH.nieuwste); return { status: 200, fotos: l.map(function (x) { return { id: x.id, ratio: x.ratio, dag: x.dag }; }) }; }
    catch (e) { return immichNiet(e); }
  }
  // wv4173 (2C84 b): vóór Maak bij "Heel album" één regel of het album geschikt lijkt voor 3D. ALLEEN EEN HINT: Maak blijft altijd kan.
  // Een 3D-scène vraagt foto's van één plek kort na elkaar, met overlap. Tijd en plek van de beelden zijn de enige maat die we zonder
  // de foto's zelf hebben; overlap meten we niet. Drempels (nog niet geijkt: er is nog geen echte scène gemaakt): tijdspanne ≤ 2 uur en
  // (geen GPS, of 80 % binnen 150 m van het midden) = geschikt; meer dan een dag, of 80 % pas binnen 1 km = waas; daartussen = twijfel.
  // Video's en de prullenbak tellen niet (zoals bij het rekenen). Geen ids, namen of coördinaten in het antwoord: alleen het oordeel.
  const HINT = { geschikt_ms: 2 * 3600 * 1000, waas_ms: 24 * 3600 * 1000, geschikt_m: 150, waas_m: 1000, deel: 0.8, gps_min: 0.5 };
  function afstandM(a, b) {
    const r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function mediaan(l) { const x = l.slice().sort(function (a, b) { return a - b; }); const m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; }
  function duurTekst(ms) {
    const min = Math.round(ms / 60000);
    if (min < 1) return 'binnen een minuut';
    if (min < 90) return 'in ' + min + ' minuten';
    const uur = Math.round(ms / 3600000);
    if (uur < 36) return 'over ' + uur + ' uur';
    return 'over ' + Math.round(ms / 86400000) + ' dagen';
  }
  function meterTekst(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (Math.round(m / 100) / 10).toString().replace('.', ',') + ' km'; }
  function geschiktOordeel(l) {
    const n = l.length, min = SP ? SP.fotos_min : 2, max = SP ? SP.fotos_max : 32;
    if (n < min) return { oordeel: 'te-weinig', n: n, regel: 'Dit album heeft minder dan ' + min + ' foto\'s (video\'s tellen niet): dat kan niet.' };
    const t = l.map(function (x) { return x.ms; }).filter(function (x) { return typeof x === 'number' && isFinite(x); }).sort(function (a, b) { return a - b; });
    const span = t.length >= 2 ? t[t.length - 1] - t[0] : null;
    const g = l.filter(function (x) { return x.lat != null && x.lon != null; });
    let straal = null;
    if (g.length >= 2 && g.length >= HINT.gps_min * n) {
      const mid = { lat: mediaan(g.map(function (x) { return x.lat; })), lon: mediaan(g.map(function (x) { return x.lon; })) };
      const d = g.map(function (x) { return afstandM(mid, x); }).sort(function (a, b) { return a - b; });
      straal = d[Math.min(d.length - 1, Math.ceil(HINT.deel * d.length) - 1)];
    }
    const kies = n > max ? ' Socev kiest er ' + max + ' uit.' : '';
    if (span == null) return { oordeel: 'onbekend', n: n, regel: n + ' foto\'s, maar zonder opnametijd: niet te zeggen of dit een goede scène wordt.' + kies };
    const ver = straal != null && straal > HINT.waas_m, dichtbij = straal == null || straal <= HINT.geschikt_m;
    if (span > HINT.waas_ms || ver) {
      const waarom = span > HINT.waas_ms ? 'foto\'s ' + duurTekst(span) + ' verspreid' : 'foto\'s op plekken tot ' + meterTekst(straal) + ' uit elkaar';
      return { oordeel: 'waas', n: n, regel: n + ' ' + waarom + ': dit wordt waarschijnlijk een waas. Beter: één plek, kort na elkaar, van alle kanten.' + kies };
    }
    if (span <= HINT.geschikt_ms && dichtbij)
      return { oordeel: 'geschikt', n: n, regel: n + ' foto\'s ' + duurTekst(span) + (straal != null ? ' op één plek' : '') + ': geschikt voor 3D.' + kies };
    const waarom = span > HINT.geschikt_ms ? 'genomen ' + duurTekst(span) : 'op plekken tot ' + meterTekst(straal) + ' uit elkaar';
    return { oordeel: 'twijfel', n: n, regel: n + ' foto\'s ' + waarom + ': kan lukken, maar wordt mogelijk wazig.' + kies };
  }
  async function immichGeschikt(albumId) {
    if (!UUID_RE.test(String(albumId || ''))) return { status: 400, fout: 'onbekend album' };
    const im = immichClient();
    if (!im || typeof im.albumTijdPlek !== 'function') return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    let l;
    try { l = await im.albumTijdPlek(albumId, IMMICH.fotos_max); }
    catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return { status: 404, fout: 'dit album bestaat niet (meer)' }; return immichNiet(e); }
    return Object.assign({ status: 200 }, geschiktOordeel(Array.isArray(l) ? l : []));
  }
  async function immichMini(id) {
    if (!UUID_RE.test(String(id || ''))) return { status: 400, fout: 'onbekende foto' };
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    try { const b = await im.beeld(id, 'klein'); return { status: 200, mime: b.mime, data: b.data.toString('base64') }; }
    catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return { status: 404, fout: 'deze foto staat niet (meer) in Immich' }; return immichNiet(e); }
  }
  // POST /app/studio/taak/<id>/immich { n?, album? } — één keer per taak; na de upload wordt taak.immich altijd bewaard (ook bij een fout
  // daarna), zodat een tweede tik nooit een tweede foto maakt.
  async function zetInImmich(id, d) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    const t = st.taken.find(function (x) { return x.id === id; });
    if (!t) return { status: 404, fout: 'deze taak bestaat niet' };
    if (t.immich) return { status: 200, taak: taakUit(t), al: true };
    if (t.status !== 'klaar' || !t.beeld) return { status: 409, fout: 'alleen een klaar fotoresultaat kan naar Immich' };
    if (immichBezig.has(t.id)) return { status: 409, fout: 'is al bezig' };
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    d = d && typeof d === 'object' ? d : {};
    const na = (t.bestanden || []).filter(function (b) { return /^na-\d+\.(png|jpe?g|webp)$/.test(String(b.naam)); });
    const b = d.n === undefined ? na[0] : na.find(function (x) { return x.n === Number(d.n); });
    if (!b) return { status: 404, fout: 'geen resultaat om te bewaren' };
    const bron = t.beeld.immich || null;
    if (!bron && !UUID_RE.test(String(d.album || ''))) return { status: 400, fout: 'kies een album in Immich' };
    if (typeof deps.leesBewaard !== 'function') return { status: 409, fout: 'Bestanden is hier niet te lezen' };
    const data = deps.leesBewaard(t.id, b.n);
    if (!Buffer.isBuffer(data)) return { status: 410, fout: 'het resultaat staat niet meer in Bestanden (30 dagen)' };
    if (!beeldSoort(data) || data.length > IMMICH.upload_max) return { status: 415, fout: 'het resultaat is geen jpg, png of webp van hooguit 25 MB' };
    immichBezig.add(t.id);
    try {
      let albums, opname, stapelKan = false, geenStapel = null;
      try {
        if (bron) {
          const info = await im.fotoInfo(bron);
          if (!info || info.prullenbak) return { status: 409, fout: 'het origineel staat niet meer in Immich' };
          albums = (await im.albumsVan(bron)).slice(0, IMMICH.albums_max);
          opname = info.opname || new Date(Date.parse(t.gemaakt)).toISOString();
          // vooraf bepalen (de beschrijving kan na het uploaden niet meer veranderen): geen stapel als het origineel al in een stapel zit
          // of van een ander account is (gedeelde foto; Immich stapelt alleen eigen foto's)
          const ik = await im.mijnId(), mag = !info.stapel && await im.magStapelen();
          stapelKan = !info.stapel && mag && !!ik && info.eigenaar === ik;
          geenStapel = info.stapel ? 'het origineel zat al in een stapel' : !mag ? 'de Immich-sleutel mag nog geen stapels maken' : !stapelKan ? 'het origineel is van een ander account' : null;
        } else {
          const a = await im.album(d.album);
          if (!a) return { status: 404, fout: 'dit album bestaat niet (meer)' };
          albums = [a];
          opname = new Date(Date.parse(t.gemaakt)).toISOString();
        }
      } catch (e) { return immichNiet(e); }
      const f = (await catalogus(false)).flows.find(function (x) { return x.id === t.flow; });
      const model = f && f.ai_model;
      const beschrijving = model ? 'Hersteld met AI (' + model + ')' + (!bron ? '; het origineel staat niet in Immich' : stapelKan ? ', origineel in de stapel' : '; het origineel staat los in Immich') : null;
      let up;
      try { up = await im.uploaden({ data: data, taak: t.id, opname: opname, beschrijving: beschrijving }); } catch (e) { return immichNiet(e); }
      const link = im.basis ? im.basis + '/photos/' + up.id : null;
      if (!up.nieuw) {
        t.immich = { asset: up.id, dubbel: true, stapel: false, albums: 0, link: link, op: new Date(klok()).toISOString(), noot: 'deze foto stond al in Immich; niets gestapeld en niets aan albums toegevoegd' };
      } else {
        t.immich = { asset: up.id, stapel: false, albums: 0, link: link, op: new Date(klok()).toISOString(), noot: null };
        bewaarTaken();   // eerst vastleggen dat de foto er is (een fout hieronder mag geen tweede upload geven)
        const noten = [];
        if (bron && stapelKan) {
          try { const r = await im.stapelen(up.id, bron); t.immich.stapel = r.gestapeld === true; if (!r.gestapeld) noten.push('geen stapel: ' + r.reden); }
          catch (e) { fout('studio-immich', e); noten.push('stapel maken lukte niet'); }
        } else if (bron) noten.push('geen stapel: ' + geenStapel);
        let n = 0, mis = 0;
        for (const a of albums) { try { if (await im.inAlbum(a.id, up.id)) n++; else mis++; } catch (e) { mis++; fout('studio-immich', e); } }
        t.immich.albums = n;
        if (mis) noten.push(mis + (mis === 1 ? ' album' : ' albums') + ' lukte niet');
        if (bron && !albums.length) noten.push('het origineel zat in geen enkel album');
        t.immich.noot = noten.length ? noten.join('; ') : null;
      }
      bewaarTaken();
      audit({ taak: t.id, flow: t.flow, motor: t.motor, uitkomst: 'immich', immich_bron: !!bron, stapel: t.immich.stapel, albums: t.immich.albums, dubbel: t.immich.dubbel === true });
      log('studio taak=' + t.id + ' immich=gezet stapel=' + t.immich.stapel + ' albums=' + t.immich.albums + (t.immich.dubbel ? ' dubbel' : ''));
      return { status: 200, taak: taakUit(t) };
    } finally { immichBezig.delete(t.id); }
  }

  // ── POST /app/studio/maak ──
  // ctx: { versOk(): bool (synchroon), versVerbruik(): void, apparaat }
  // extra: alleen vanuit de server (bandjes, wv743): { bron: { soort: 'bandje', praktijk, bandje, versie, tekst_hash, stem } }
  async function maakTaak(d, ctx, extra) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief; Studio werkt alleen op de actieve kant' };
    const flowId = String(d.flow || '');
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(flowId)) return { status: 400, fout: 'onbekende flow' };
    const beurt = String(d.beurt_id || '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(beurt)) return { status: 400, fout: 'beurt_id ontbreekt' };
    const al = st.taken.find(function (t) { return t.beurt_id === beurt; });
    if (al) return { status: 200, taak: taakUit(al), al: true };
    const c = await catalogus(false);
    const f = c.flows.find(function (x) { return x.id === flowId; });
    if (!f) return { status: 404, fout: 'deze flow bestaat niet (meer)' };
    if (f.fout || f.reden || f.status === 'uit') return { status: 409, fout: 'deze flow kan nu niet: ' + (f.fout || f.reden || 'staat uit') };
    if (f.uitvoer === 'tekst') return { status: 409, fout: 'deze stap kan alleen via Imagine (opdracht uitbreiden)' };
    if (f.uitvoer === 'svg') return { status: 409, fout: 'deze stap kan alleen via Imagine (Naar SVG)' };   // wv4637: de Studio-weg kent het leegmaken niet   // wv3044: de Studio-weg zou de tekst in ComfyUI's geschiedenis laten
    if (f.uitvoer === 'video' && f.motor === 'comfyui' && f.aanbieder !== 'comfy') return { status: 409, fout: 'bewegend beeld kan alleen via Imagine (Laat bewegen)' };   // wv4651: betaald filmpje wel   // wv3266: alleen de geheugen-weg met geheugenwacht
    const w = waardenVan(f, d.velden);
    if (w.fout) return { status: 400, fout: w.fout };
    // wv782: betaald — stem en model uit de witte lijst, prijs vooraf en plafond (vóór de vingerafdruk: geen vingerafdruk verbruiken
    // voor een taak die toch geweigerd wordt)
    let prijs = 0;
    if (f.aanbieder === 'comfy') {
      // wv4651: prijs uit de ingevulde flow (witte lijst + badge-hash), plafond en saldo — allemaal vóór de vingerafdruk
      if (cBlok()) return { status: 409, fout: 'Comfy rekende eerder meer dan verwacht; de betaalde flows staan dicht tot de machinekamer het nakijkt' };
      const vi = vulIn(f.api, f, w.waarden);
      if (vi.fout) return { status: 400, fout: vi.fout };
      let info;
      try { info = await objectInfo(); } catch (e) { return { status: 503, fout: foutTekst(e.message) }; }
      const tk = flowToets(vi.api, info, { betaald: true, video: f.uitvoer === 'video' });
      if (tk.fout) return { status: 409, fout: 'deze flow kan nu niet: ' + tk.fout };
      prijs = tk.betaald.usd;
      const al = cMaand();
      if (al + prijs > BETAALD.plafond_usd_maand + 1e-9) return { status: 409, plafond: true, fout: 'Dit kost ' + usdTekst(prijs) + '; deze maand is al ' + usdTekst(al) + ' van het plafond van ' + usdTekst(BETAALD.plafond_usd_maand) + ' (€ 20) gebruikt. Er is niets gestart.' };
      let saldo;
      try { saldo = await comfySaldo(); } catch (e) { return { status: 503, fout: 'het Comfy-saldo is nu niet te lezen; er is niets gestart' }; }
      if (saldo < prijs) return { status: 409, fout: 'Het Comfy-tegoed is te laag (nog ' + usdTekst(saldo) + ', dit kost ' + usdTekst(prijs) + '). Er is niets gestart; bijladen doe je zelf bij Comfy.' };
    } else if (f.betaald) {
      if (!ELEVEN.stem_re.test(String(w.waarden.stem || ''))) return { status: 400, fout: 'onbekende stem (ElevenLabs voice-id)' };
      if (!Object.hasOwn(ELEVEN.modellen, String(w.waarden.model || ''))) return { status: 400, fout: 'onbekend model' };
      const tekst = String(w.waarden.tekst || '').trim();
      if (!tekst) return { status: 400, fout: 'de tekst is leeg' };
      prijs = prijsVooraf(tekst.length, w.waarden.model);
    }
    // wv3272: 3D — eerst de goedkope vingerafdrukvraag, dan ruimte en (bij een album) de lijst uit Immich; ids alleen in het geheugen
    let sp = null;
    if (f.motor === 'splat' || f.motor === 'panorama') {   // wv4654: panorama zelfde weg (geen scène-opslag, dus geen ruimtetoets)
      if (f.status === 'proef' && !ctx.versOk()) return { status: 403, fout: 'deze flow is nog op proef: bevestig met je vingerafdruk', vers_nodig: true };
      const rz = f.motor === 'splat' ? splatLib().ruimteToets(SP) : null;
      if (rz) return { status: 409, fout: 'Kan nu niet: ' + rz + '.' };
      const v = f.velden.find(function (x) { return x.soort === 'beelden'; });
      const kz = w.waarden[v.naam];
      if (kz.album) {
        const a = await splatAlbum(kz.album);
        if (a.fout) return a;
        if (f.motor === 'panorama' && a.in_album > SP.pano_max) return { status: 409, fout: 'dit album heeft ' + a.in_album + ' foto\'s; een panorama maakt Socev van 2 tot ' + SP.pano_max + ' foto\'s. Kies ze los, van links naar rechts' };
        sp = { veld: v.naam, bron: 'album', ids: a.ids, in_album: a.in_album };
      } else if (kz.video) {
        const vi = await splatFilmToets(kz.video);   // wv4185
        if (vi.fout) return vi;
        sp = { veld: v.naam, bron: 'video', ids: [], video: kz.video, duur: vi.duur };
      } else sp = { veld: v.naam, bron: 'los', ids: kz.los.slice() };
    }
    // wv2482: foto overnemen en toetsen vóór het synchrone stuk (async: Pillow). Elke weigering hieronder ruimt de map weer op.
    let bk = null;
    if (f.velden.some(function (v) { return v.soort === 'beeld'; })) {
      if (f.motor !== 'comfyui') return { status: 409, fout: 'een foto als invoer kan alleen bij ComfyUI' };
      // eerst de goedkope vingerafdrukvraag (alleen kijken; verbruiken gebeurt in het synchrone stuk), dan pas Pillow
      if (f.status === 'proef' && !ctx.versOk()) return { status: 403, fout: 'deze flow is nog op proef: bevestig met je vingerafdruk', vers_nodig: true };
      bk = await beeldKlaar(f, w.waarden, ctx, beurt);
      if (bk && bk.fout) {
        // diffreview MOET 3: een herhaling van dezelfde beurt terwijl de eerste de upload al verbruikte = de bestaande taak
        const al2 = st.taken.find(function (t) { return t.beurt_id === beurt; });
        if (al2) return { status: 200, taak: taakUit(al2), al: true };
        return { status: bk.status, fout: bk.fout };
      }
    }
    const r = maakSync(f, w, ctx, beurt, prijs, extra, bk, sp);
    if (bk) bk.opruim();   // na een geslaagde taak is de map al verplaatst (niets te doen); anders weg
    return r;
  }
  function maakSync(f, w, ctx, beurt, prijs, extra, bk, sp) {
    // vanaf hier synchroon tot de taak in de rij staat (twee tabbladen = niet twee keer dezelfde vingerafdruk)
    if (st.taken.find(function (t) { return t.beurt_id === beurt; })) return { status: 200, taak: taakUit(st.taken.find(function (t) { return t.beurt_id === beurt; })), al: true };
    if (vandaagN() >= GRENS.per_dag) return { status: 429, fout: 'vandaag al ' + GRENS.per_dag + ' taken gemaakt; morgen weer' };
    if (st.rij.length >= GRENS.rij) return { status: 429, fout: 'er staan al ' + GRENS.rij + ' taken in de rij; wacht tot er een klaar is' };
    const flowMax = Number(f.max_per_dag) || 0, dag = dagNL(klok());
    if (flowMax > 0 && st.taken.filter(function (t) { return t.flow === f.id && dagNL(Date.parse(t.gemaakt)) === dag; }).length >= flowMax)
      return { status: 429, fout: 'deze flow heeft vandaag al ' + flowMax + ' taken gehad; morgen weer' };
    if (f.aanbieder === 'comfy') {
      // wv4651: plafond opnieuw (synchroon: twee tabbladen tegelijk), dan pas de vingerafdruk verbruiken
      if (cBlok()) return { status: 409, fout: 'Comfy rekende eerder meer dan verwacht; de betaalde flows staan dicht tot de machinekamer het nakijkt' };
      if (cMaand() + prijs > BETAALD.plafond_usd_maand + 1e-9) return { status: 409, plafond: true, fout: 'Dit kost ' + usdTekst(prijs) + '; daarmee gaat deze maand over het plafond van ' + usdTekst(BETAALD.plafond_usd_maand) + ' (€ 20). Er is niets gestart.' };
      if (!ctx.versOk()) return { status: 403, fout: 'kost ' + usdTekst(prijs) + ' van het Comfy-tegoed: bevestig met je vingerafdruk', vers_nodig: true };
      ctx.versVerbruik();
    } else if (f.betaald) {
      const bs = C.stand();
      if (!C.past(prijs, bs)) return { status: 409, plafond: true, fout: C.weigering(prijs, 'dit bandje', bs) };
      if (!ctx.versOk()) return { status: 403, fout: 'kost ± ' + C.getal(prijs) + ' ElevenLabs-credits: bevestig met je vingerafdruk', vers_nodig: true };
      ctx.versVerbruik();
    } else if (f.status === 'proef') {
      if (!ctx.versOk()) return { status: 403, fout: 'deze flow is nog op proef: bevestig met je vingerafdruk', vers_nodig: true };
      ctx.versVerbruik();
    }
    const t = { id: hex16(), beurt_id: beurt, flow: f.id, titel: f.titel, motor: f.motor, uitvoer: f.uitvoer, status: 'wacht', fase: 'in de rij',
      procent: null, gemaakt: new Date(klok()).toISOString(), velden: w.waarden, bestanden: [], proef: f.status === 'proef', apparaat: ctx.apparaat || null };
    const bron = bronNorm(extra && extra.bron);
    if (bron) t.bron = bron;
    if (bk) {
      // wv2482: de getoetste foto naar de werkmap van deze taak; in velden en taken.json alleen '(foto)' en de afmetingen
      try { mkdir(path.join(WERK, t.id)); fs.renameSync(bk.map, path.join(WERK, t.id, 'in')); }
      catch (e) { fout('studio-beeld', e); return { status: 500, fout: 'de foto kon niet klaargezet worden' }; }
      t.velden[bk.beeld.veld] = '(foto)';
      t.beeld = bk.beeld;
      if (bk.noot) t.noot = bk.noot;
    }
    if (sp) {
      // wv3272: in velden en taken.json alleen het aantal en de bron; de ids alleen in het geheugen (st.splatIds)
      t.velden[sp.veld] = sp.bron === 'video' ? '(één filmpje uit Immich' + (sp.duur ? ', ' + sp.duur + ' s' : '') + ')'
        : '(' + sp.ids.length + ' foto\'s ' + (sp.bron === 'album' ? 'uit een album' : 'uit Immich') + ')';
      t.splat = { bron: sp.bron, fotos: sp.ids.length };
      if (sp.in_album) t.splat.in_album = sp.in_album;
      if (sp.bron === 'video' && sp.duur) t.splat.film_s = sp.duur;   // wv4185
      st.splatIds.set(t.id, sp.bron === 'video' ? { video: sp.video } : sp.ids);
    }
    if (f.aanbieder === 'comfy') {
      // wv4651: write-ahead in comfy-verbruik.jsonl (lukt het niet, dan geen taak en dus geen aanroep)
      t.betaald = true; t.aanbieder = 'comfy'; t.prijs_vooraf = prijs;
      try { cZet(t.id, 'gereserveerd', prijs, { flow: f.id, knoop: f.betaald_klasse }); }
      catch (e) { fout('studio-comfy-verbruik', e); return { status: 500, fout: 'de reservering kon niet bewaard worden; er is niets aangeroepen' }; }
    } else if (f.betaald) {
      // write-ahead: eerst reserveren, dan pas in de rij (lukt het schrijven niet, dan geen taak en dus geen aanroep)
      t.betaald = true; t.aanbieder = f.aanbieder; t.prijs_vooraf = prijs;
      try { verbruikZet(t.id, f.aanbieder, 'gereserveerd', prijs, { model: w.waarden.model, tekens: String(w.waarden.tekst || '').trim().length }); }
      catch (e) { fout('studio-verbruik', e); return { status: 500, fout: 'de reservering kon niet bewaard worden; er is niets aangeroepen' }; }
    }
    st.taken.push(t);
    st.rij.push(t.id);
    bewaarTaken();
    if (bk) bk.weg();   // pas nu de upload verbruiken
    setImmediate(volgende);
    return { status: 200, taak: taakUit(t) };
  }

  // ── wv2984: geheugen-taak (OVIS Imagine; zie de kop) ──
  // o: { flow, velden (zonder het fotoveld), beeld: Buffer, beurt_id, geheim: bool, apparaat, klaar(uitkomst) }
  // wv2990: zonder beeld voor een flow zonder fotoveld (tekst naar beeld, Imagine "Nieuw beeld uit tekst"): geen upload, wel websocket-uitvoer
  // uitkomst: { status: 'klaar'|'mislukt'|'gestopt', reden, beelden: [{ bytes, breed, hoog, ext }], duur_s, model, flow }
  // ctx als bij maak (versOk/versVerbruik): een flow op proef vraagt ook hier elke keer een verse vingerafdruk.
  async function maakGeheugen(o, ctx) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    if (!o || typeof o.klaar !== 'function' || (o.beeld != null && !Buffer.isBuffer(o.beeld))) return { status: 400, fout: 'geen beeld' };
    const metBeeld = Buffer.isBuffer(o.beeld);   // wv2990
    const geheim = o.geheim === true;
    if (geheim && !MERK) return { status: 409, fout: 'incognito kan hier niet' };
    if (geheim && st.blok) return { status: 409, fout: NOG_TE_WISSEN };
    const beurt = String(o.beurt_id || '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(beurt)) return { status: 400, fout: 'beurt_id ontbreekt' };
    const al = st.geheugen.find(function (t) { return t.beurt_id === beurt; });
    if (al) return { status: 200, taak: geheugenUit(al), al: true };
    const flowId = String(o.flow || '');
    const c = await catalogus(false);
    const f = c.flows.find(function (x) { return x.id === flowId; });
    if (!f || f.motor !== 'comfyui' || f.betaald) return { status: 404, fout: 'deze bewerking bestaat niet (meer)' };   // wv4651: betaald nooit via Imagine
    if (f.fout || f.reden || f.status === 'uit') return { status: 409, fout: 'deze bewerking kan nu niet: ' + (f.fout || f.reden || 'staat uit') };
    const v = f.velden.find(function (x) { return x.soort === 'beeld'; });
    if (metBeeld && !v) return { status: 409, fout: 'deze bewerking neemt geen foto' };
    if (metBeeld && f.uitvoer === 'tekst') return { status: 400, fout: 'deze stap neemt geen foto' };   // wv3044
    if (f.uitvoer === 'svg' && (!metBeeld || o.svg !== true)) return { status: 400, fout: 'deze stap kan alleen via Naar SVG' };   // wv4637
    if (!metBeeld && (v || (f.uitvoer !== 'beeld' && f.uitvoer !== 'tekst'))) return { status: 400, fout: 'geen beeld' };   // wv2990: alleen tekst naar beeld zonder foto; wv3044: of tekst naar tekst
    // wv3266: video alleen met een foto, niet geheim, één tegelijk (ook geen tweede in de rij)
    if (f.uitvoer === 'video' && geheim) return { status: 409, fout: 'laten bewegen kan niet in incognito' };
    if (f.uitvoer === 'video' && videoLoopt()) return { status: 409, fout: 'er wordt al een filmpje gemaakt; wacht tot dat klaar is' };
    const telt = f.uitvoer !== 'tekst' && f.uitvoer !== 'svg';   // wv3044: opdracht uitbreiden telt niet voor de 30 per dag (Imagine begrenst het zelf); wel voor de rij; wv4637: Naar SVG ook niet
    const invoer = Object.assign({}, o.velden && typeof o.velden === 'object' ? o.velden : {});
    if (v) invoer[v.naam] = { n: 1 };
    const w = waardenVan(f, invoer);
    if (w.fout) return { status: 400, fout: w.fout };
    if (f.status === 'proef' && !ctx.versOk()) return { status: 403, fout: 'deze bewerking is nog op proef: bevestig met je vingerafdruk', vers_nodig: true };
    let soort = null, grens = null, r = null;
    if (metBeeld) {
      if (o.beeld.length > BEELD.max_bytes) return { status: 413, fout: 'beeld groter dan 20 MB' };
      soort = beeldSoort(o.beeld);
      if (!soort) return { status: 415, fout: 'alleen jpg, png of webp' };
      grens = beeldGrens(v, w.waarden);
      r = await beeldPijp(['pijp-neem', String(grens)], o.beeld);
      if (!r.ok) return { status: 400, fout: 'beeld geweigerd: ' + r.reden };
      if ({ JPEG: 'jpg', PNG: 'png', WEBP: 'webp' }[r.formaat] !== soort) return { status: 415, fout: 'beeld geweigerd: de inhoud past niet bij het bestandstype' };
    }
    // vanaf hier synchroon tot de taak in de rij staat
    const al2 = st.geheugen.find(function (t) { return t.beurt_id === beurt; });
    if (al2) return { status: 200, taak: geheugenUit(al2), al: true };
    if (geheim && st.blok) return { status: 409, fout: NOG_TE_WISSEN };
    if (f.uitvoer === 'video' && videoLoopt()) return { status: 409, fout: 'er wordt al een filmpje gemaakt; wacht tot dat klaar is' };   // wv3266: na de await opnieuw
    if (telt && vandaagN() >= GRENS.per_dag) return { status: 429, fout: 'vandaag al ' + GRENS.per_dag + ' bewerkingen gemaakt; morgen weer' };
    if (st.rij.length >= GRENS.rij) return { status: 429, fout: 'er staan al ' + GRENS.rij + ' taken in de rij; wacht tot er een klaar is' };
    const bytes = metBeeld ? (r.verkleind ? r.bytes : o.beeld) : null;
    if (metBeeld && !bytes) return { status: 500, fout: 'verkleinen van het beeld lukte niet' };
    if (f.status === 'proef') {
      if (!ctx.versOk()) return { status: 403, fout: 'deze bewerking is nog op proef: bevestig met je vingerafdruk', vers_nodig: true };
      ctx.versVerbruik();
    }
    const dag = dagNL(klok());
    if (st.gTel.dag !== dag) st.gTel = { dag: dag, n: 0 };
    if (telt) st.gTel.n++;
    const t = { id: hex16(), beurt_id: beurt, geheugen: true, geheim: geheim, flow: f.id, titel: f.titel, motor: f.motor, uitvoer: f.uitvoer,
      status: 'wacht', fase: 'in de rij', procent: null, gemaakt: new Date(klok()).toISOString(), velden: w.waarden, bestanden: [],
      proef: f.status === 'proef', apparaat: String(o.apparaat || ''), model: f.ai_model || null,
      beeld: metBeeld ? { veld: v.naam, breed: r.verkleind ? r.nieuw_breed : r.breed, hoog: r.verkleind ? r.nieuw_hoog : r.hoog, ext: r.verkleind ? r.ext : soort,
        verkleind: !!r.verkleind, grens_mp: grens } : null,
      _in: bytes, _uit: [], _tekst: null, _svg: null, _klaar: o.klaar };
    if (v) t.velden[v.naam] = '(foto)';
    st.geheugen.push(t);
    st.rij.push(t.id);
    setImmediate(volgende);
    return { status: 200, taak: geheugenUit(t) };
  }
  function videoLoopt() { return st.geheugen.some(function (t) { return t.uitvoer === 'video' && (t.status === 'wacht' || t.status === 'bezig'); }); }   // wv3266
  function geheugenUit(t) {
    return { id: t.id, status: t.status, fase: t.fase || null, procent: t.procent == null ? null : t.procent, gemaakt: t.gemaakt, start: t.start || null,
      plek_in_rij: t.status === 'wacht' ? st.rij.indexOf(t.id) + 1 : null, flow: t.flow, titel: t.titel, reden: t.reden || null };
  }
  function vindTaak(id) { return st.taken.find(function (x) { return x.id === id; }) || st.geheugen.find(function (x) { return x.id === id; }); }
  // Stop van een geheugen-taak (Imagine): uit de rij of de lopende onderbreken. apparaat (als gegeven) = alleen eigen geheime taken.
  function stopGeheugen(id, apparaat) {
    const t = st.geheugen.find(function (x) { return x.id === id; });
    if (!t || (t.geheim && apparaat !== undefined && t.apparaat !== String(apparaat))) return { status: 404, fout: 'deze taak bestaat niet (meer)' };
    if (t.status === 'wacht') {
      st.rij = st.rij.filter(function (x) { return x !== id; });
      t.status = 'gestopt'; t.reden = 'uit de rij gehaald'; t.eind = new Date(klok()).toISOString(); t.fase = null;
      const u = geheugenUit(t);
      geheugenAf(t);
      return { status: 200, taak: u };
    }
    if (t.status === 'bezig' && st.bezig && st.bezig.id === id) {
      const c = st.bezig.ctl;
      c.gestopt = true; t.fase = 'stoppen';
      try { if (c.stop) c.stop(); } catch (e) {}
      try { if (c.wek) c.wek(); } catch (e) {}
      return { status: 200, taak: geheugenUit(t) };
    }
    return { status: 409, fout: 'deze taak loopt niet meer' };
  }
  // Afronding van een geheugen-taak: callback (eigen catch), daarna alle verwijzingen naar de bytes los en uit st.geheugen.
  function geheugenAf(t) {
    const u = { status: t.status, reden: t.reden || null, duur_s: t.duur_s || 0, model: t.model, flow: t.flow,
      beelden: t.status === 'klaar' ? t._uit.slice() : [], tekst: t.status === 'klaar' && typeof t._tekst === 'string' ? t._tekst : null,   // wv3044
      svg: t.status === 'klaar' && Buffer.isBuffer(t._svg) ? t._svg : null };   // wv4637
    const k = t._klaar;
    t._in = null; t._uit = []; t._tekst = null; t._svg = null; t._klaar = null;
    if (t.geheim) t.velden = null;
    st.geheugen = st.geheugen.filter(function (x) { return x !== t; });
    try { if (k) Promise.resolve(k(u)).catch(function () { fout(t.geheim ? 'imagine-incognito' : 'imagine-klaar', new Error('afronden mislukt')); }); }
    catch (e) { fout(t.geheim ? 'imagine-incognito' : 'imagine-klaar', new Error('afronden mislukt')); }
  }

  // ── wv4651: afrekenen van een betaalde Comfy-taak (synchroon, in de afronding) ──
  // Niet ingediend of door ComfyUI geweigerd vóór het uitvoeren (t.geweigerd) = vrijgegeven. Ingediend: gemeten saldoverschil > 0 = verrekend
  // (telt als max(verschil, schatting)), anders geschat (schatting telt). Meer dan BETAALD.afwijking × de schatting = alle betaalde flows dicht + box.
  function comfyAf(t) {
    const schat = Number(t.prijs_vooraf) || 0;
    let o;
    if (!t.aangeroepen || t.geweigerd) o = cZet(t.id, 'vrijgegeven', schat);
    else if (typeof t.gemeten_usd === 'number' && t.gemeten_usd > 0) o = cZet(t.id, 'verrekend', schat, { usd: Math.round(t.gemeten_usd * 1e5) / 1e5 });
    else o = cZet(t.id, 'geschat', schat, { reden: t.gemeten_usd === 0 ? 'geen saldoverschil binnen ' + Math.round(BETAALD.na_max_ms / 1000) + ' s' : 'saldo na afloop niet te lezen' });
    const telt = cTelt(o);
    if (o.soort !== 'vrijgegeven') {
      const zin = 'Kosten: ' + usdTekst(telt) + ' van het Comfy-tegoed' + (o.soort === 'verrekend' ? (Math.abs((o.usd || 0) - schat) < 0.0005 ? ' (gemeten)' : ' (gemeten ' + usdTekst(o.usd) + ', geschat ' + usdTekst(schat) + ')') : ' (geschat; het saldo liet geen verschil zien)')
        + '; deze maand ' + usdTekst(cMaand()) + ' van ' + usdTekst(BETAALD.plafond_usd_maand) + '.';
      t.noot = t.noot ? t.noot + ' ' + zin : zin;
    }
    if (o.soort === 'verrekend' && o.usd > schat * BETAALD.afwijking + 0.01) {
      try { schrijfJson(CBLOK, { reden: 'meer dan verwacht', taak: t.id, flow: t.flow, knoop: cvb[t.id].knoop || null, geschat_usd: schat, gemeten_usd: o.usd, op: new Date(klok()).toISOString() }); }
      catch (e) { fout('studio-comfy-blok', e); }
      log('studio comfy-blok taak=' + t.id + ' geschat=' + schat + ' gemeten=' + o.usd);
      if (typeof deps.box === 'function') {
        try { Promise.resolve(deps.box('Studio: Comfy rekende meer dan verwacht (wv4651)', ['taak ' + t.id + ' flow ' + t.flow + ': geschat ' + usdTekst(schat) + ', gemeten saldoverschil ' + usdTekst(o.usd) + '.',
          'Alle betaalde Comfy-flows staan dicht (' + CBLOK + '). Herijk de prijs in studio.js (BETAALD) of verklaar het verschil (Davids eigen ComfyUI-gebruik?), dan het bestand weg.'])).catch(function (e) { fout('studio-comfy-box', e); }); }
        catch (e) { fout('studio-comfy-box', e); }
      }
    }
  }

  // ── wv4173 (besluitenpagina nr 184 = 2C84 a): seintje als een lange taak klaar of mislukt is ──
  // Studio slaapt zodra David wegtikt; een 3D-scène kost minuten. Daarom: duurde een eigen Studio-taak (van Maak tot einde) langer dan
  // een minuut en is hij klaar of mislukt, dan één seintje (de gewone lege push; een tik opent Studio bij dat resultaat). Niet voor een
  // taak met bron (Bandjes heeft zijn eigen kaart), niet voor Imagine (geheugen-taken: eigen seintje bij de filmstapel), niet na Stop
  // (David deed dat zelf), niet in de stille uren (23–07: dan alleen het resultaat in Studio). Eén keer per taak: t.seintje = tijd.
  const SEINTJE_NA_MS = 60 * 1000;
  function stilleUren() { const u = Number(new Date(klok()).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false })) % 24; return u >= 23 || u < 7; }
  function seintjeNa(t) {
    if (typeof deps.seintje !== 'function' || t.geheugen || t.bron || t.seintje) return;
    if (t.status !== 'klaar' && t.status !== 'mislukt') return;
    const duur = Date.parse(t.eind) - Date.parse(t.gemaakt);
    if (!(duur > SEINTJE_NA_MS)) return;
    if (stilleUren()) { t.seintje = 'stil'; return; }
    t.seintje = new Date(klok()).toISOString();
    try { Promise.resolve(deps.seintje(t.id)).catch(function (e) { fout('studio-seintje', e); }); } catch (e) { fout('studio-seintje', e); }
  }

  // ── wachtrij: één tegelijk ──
  function volgende() {
    if (st.bezig || !st.rij.length) return;
    if (st.splatHangt && !st.splatHangt.lang) return;   // wv3272 (review r1 MOET 2): eerst moet de 3D-app de stop bevestigen
    const id = st.rij.shift();
    const t = vindTaak(id);
    if (!t || t.status !== 'wacht') return setImmediate(volgende);
    const ctl = { gestopt: false, stop: null };
    st.bezig = { id: id, ctl: ctl, geheim: t.geheim === true, apparaat: t.apparaat };
    t.status = 'bezig'; t.start = new Date(klok()).toISOString(); t.fase = 'start';
    if (!t.geheugen) bewaarTaken();
    // Eindafhandeling in try/finally: wat er ook gooit (schijf vol, log), st.bezig komt altijd vrij en het proces krijgt nooit een
    // onafgehandelde afwijzing (Fable wv707 #5).
    voer(t, ctl).then(function (r) { return r; }, function (e) { return { fout: foutTekst(e && e.message || e) }; }).then(function (r) { try {
      t.eind = new Date(klok()).toISOString();
      t.duur_s = Math.round((Date.parse(t.eind) - Date.parse(t.start)) / 1000);
      // wv782: geleverd en betaald = afmaken en bewaren, ook als Stop daarna kwam (Fable wv782 #5a)
      if (ctl.gestopt && !(r && r.ok && t.geleverd)) { t.status = 'gestopt'; t.reden = r && r.noot ? r.noot : 'gestopt op je verzoek'; }
      else if (r && r.ok) { t.status = 'klaar'; t.procent = 100; }
      else { t.status = 'mislukt'; t.reden = (r && r.fout) || 'onbekende fout'; }
      t.fase = null;
      if (t.geheugen) {
        // wv2984: geen werkmap, geen verbruik, geen Bestanden. Geheim: alleen de telregel (geen flow, id, reden of maten).
        if (t.geheim) { audit({ soort: 'incognito', uitkomst: t.status, duur_s: t.duur_s }); log('studio incognitotaak uitkomst=' + t.status + ' duur_s=' + t.duur_s); }
        else {
          audit({ taak: t.id, flow: t.flow, motor: t.motor, uitkomst: t.status, duur_s: t.duur_s, bestanden: t._uit.length, bron: 'imagine', proef: !!t.proef,
            reden: t.status === 'klaar' ? null : String(t.reden || '').slice(0, 160) });
          log('studio taak=' + t.id + ' flow=' + t.flow + ' bron=imagine uitkomst=' + t.status + ' duur_s=' + t.duur_s
            + (t.meting && t.meting.ram_vrij_min_mib != null ? ' ram_vrij_min_mib=' + t.meting.ram_vrij_min_mib : ''));   // wv3266: geheugenwacht
        }
        geheugenAf(t);
        return;
      }
      try { fs.rmSync(path.join(WERK, t.id), { recursive: true, force: true }); } catch (e) {}
      // wv782: reservering verrekenen. Geleverd = de schatting vooraf (met credits erbij); aanroep gedaan maar uitkomst onbekend =
      // 'geschat' (telt mee); nooit aangeroepen of door de aanbieder geweigerd (HTTP-fout, ElevenLabs rekent die niet) = vrijgegeven.
      if (t.betaald && t.aanbieder === 'comfy') {
        try { comfyAf(t); } catch (e) { fout('studio-comfy-verbruik', e); }   // wv4651
      } else if (t.betaald) {
        const soort = t.geleverd ? 'verrekend' : (t.aangeroepen && !t.geweigerd ? 'geschat' : 'vrijgegeven');
        try { verbruikZet(t.id, t.aanbieder, soort, t.prijs_vooraf, t.credits != null ? { credits: t.credits } : null); }
        catch (e) { fout('studio-verbruik', e); }
      }
      audit({ taak: t.id, flow: t.flow, motor: t.motor, uitkomst: t.status, duur_s: t.duur_s, bestanden: (t.bestanden || []).length,
        kosten_credits: t.betaald && t.aanbieder !== 'comfy' && vb[t.id] ? creditsVan(vb[t.id]) : 0, credits: t.credits == null ? undefined : t.credits,
        kosten_usd: t.aanbieder === 'comfy' && cvb[t.id] ? cTelt(cvb[t.id]) : undefined, kosten_soort: t.aanbieder === 'comfy' && cvb[t.id] ? cvb[t.id].soort : undefined,   // wv4651
        proef: !!t.proef, reden: t.status === 'klaar' ? null : String(t.reden || '').slice(0, 160) });
      log('studio taak=' + t.id + ' flow=' + t.flow + ' motor=' + t.motor + ' uitkomst=' + t.status + ' duur_s=' + t.duur_s);
      seintjeNa(t);   // wv4173 (2C84 a)
      // wv743: los van de afronding, met eigen catch (synchroon gooien én een afgewezen belofte); raakt de finally nooit
      if (t.bron && deps.naKlaar) {
        try { Promise.resolve(deps.naKlaar(taakUit(t))).catch(function (e) { fout('studio-naklaar', e); }); } catch (e) { fout('studio-naklaar', e); }
      }
    } catch (e) { fout('studio-afronden', t.geheim ? new Error('afronden mislukt') : e); } finally {
      st.bezig = null;
      try { if (!t.geheugen) bewaarTaken(); } catch (e) {}
      setImmediate(volgende);
    } }).catch(function (e) { fout('studio-volgende', t.geheim ? new Error('volgende mislukt') : e); st.bezig = null; });
  }
  async function voer(t, ctl) {
    const c = await catalogus(false);
    const f = c.flows.find(function (x) { return x.id === t.flow; });
    if (!f) return { fout: 'de flow is intussen weg' };
    if (t.geheugen) return f.motor === 'comfyui' ? motorComfy(t, f, null, ctl) : { fout: 'onbekende motor' };   // wv2984: alles in het geheugen
    const out = path.join(WERK, t.id, 'out');
    mkdir(out);
    let r;
    if (f.motor === 'piper') r = await motorPiper(t, f, out, ctl);
    else if (f.motor === 'router') r = await motorRouter(t, f, out, ctl);
    else if (f.motor === 'comfyui') r = await motorComfy(t, f, out, ctl);
    else if (f.motor === 'elevenlabs') r = await motorEleven(t, f, out, ctl);
    else if (f.motor === 'splat') r = await motorSplat(t, f, out, ctl);   // wv3272
    else if (f.motor === 'panorama') r = await motorPanorama(t, f, out, ctl);   // wv4654
    else return { fout: 'onbekende motor' };
    if (!r || !r.ok || (ctl.gestopt && !t.geleverd)) return r;
    // wv743: telefoonversies (8 kHz PCM + µ-law) naast het origineel; mislukt het, dan het origineel toch bewaren met een noot
    if (f.telefoonversie) {
      // wv803: eerst het origineel op een gewone luistersterkte (ElevenLabs leverde piek −11 dBFS, RMS ± −31: in de app nauwelijks
      // hoorbaar, David 22-10 "hoor ik niets"); mislukt dat, dan blijft het origineel zoals het kwam
      t.fase = 'geluid op sterkte brengen';
      try { const n = await audioMod().normaliseer(out); if (n && n.length) t.meting = Object.assign({}, t.meting || {}, { versterking_db: n[0].versterking_db }); }
      catch (e) { fout('studio-normaliseer', e); }
      t.fase = 'telefoonversie maken';
      try { await audioMod().telefoonversie(out); }
      catch (e) { t.noot = 'telefoonversie mislukt (' + foutTekst(e && e.message || e) + '); alleen het origineel is bewaard'; fout('studio-telefoonversie', e); }
    }
    // bewaren via de bestaande bewaarfunctie van Bestanden (Fable M1); bij een bandje het label uit de bron (wv743)
    const m = deps.bewaar(t.id, out, { soort: 'studio', label: t.bron ? bronLabel(t.bron) : f.titel, ok: true, app: true,
      studio: { flow: f.id, motor: f.motor, kosten_credits: t.betaald && t.aanbieder !== 'comfy' ? (t.credits != null ? t.credits : t.prijs_vooraf) : 0, duur_s: Math.round((klok() - Date.parse(t.start)) / 1000) } });
    if (!m || !m.bestanden || !m.bestanden.length) return { fout: m && m.vol ? 'de opslag op de pod zit vol (2 GB); er is niets bewaard' : 'het resultaat kon niet bewaard worden' };
    t.bestanden = m.bestanden.map(function (b) { return { n: b.n, naam: b.naam, grootte: b.grootte }; });
    return { ok: true };
  }

  // ── motor piper ──
  function motorPiper(t, f, out, ctl) {
    return new Promise(function (klaar) {
      const tekst = String(t.velden.tekst || Object.values(t.velden).find(function (x) { return typeof x === 'string'; }) || '').trim();
      if (!tekst) return klaar({ fout: 'geen tekst' });
      t.fase = 'inspreken'; t.procent = null;
      const doel = path.join(out, 'bandje.wav');
      let k;
      try {
        k = spawn(PIPER.bin, ['--model', PIPER.model, '--espeak_data', PIPER.data, '--output_file', doel], {
          env: { LD_LIBRARY_PATH: path.dirname(PIPER.bin), PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'ignore', 'pipe'] });
      } catch (e) { return klaar({ fout: 'Piper start niet' }); }
      let err = '', klaarGemeld = false;
      const eind = function (r) { if (klaarGemeld) return; klaarGemeld = true; clearTimeout(tm); klaar(r); };
      const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'Piper deed er langer over dan ' + f.max_seconden + ' s' }); }, f.max_seconden * 1000);
      ctl.stop = function () { try { k.kill('SIGKILL'); } catch (e) {} };
      k.stderr.on('data', function (b) { if (err.length < 4000) err += b; });
      k.on('error', function () { eind({ fout: 'Piper start niet' }); });
      k.on('close', function (code) {
        if (ctl.gestopt) return eind({ fout: 'gestopt' });
        let g = 0; try { g = fs.statSync(doel).size; } catch (e) {}
        if (code !== 0 || g < 100) return eind({ fout: 'Piper faalde (code ' + code + ')' });
        eind({ ok: true });
      });
      k.stdin.on('error', function () {});
      k.stdin.end(tekst.replace(/\s*\n\s*/g, ' ') + '\n');
    });
  }

  // ── motor elevenlabs (wv782; via Olares Router, altijd met eigen sleutel; één aanroep, nooit opnieuw) ──
  async function motorEleven(t, f, out, ctl) {
    const sleutel = await deps.sleutel().catch(function () { return null; });
    if (!sleutel) return { fout: 'de Router-sleutel ontbreekt (router_studio_key); er is niets aangeroepen' };
    const tekst = String(t.velden.tekst || '').trim().replace(/\s*\n\s*/g, ' ');
    const stem = String(t.velden.stem || ''), model = String(t.velden.model || '');
    const md = ELEVEN.modellen[model], sg = ELEVEN.stemgevoel;
    const tussen = function (v, g) { v = Number(v); return Number.isFinite(v) ? Math.min(g.max, Math.max(g.min, v)) : g.standaard; };
    if (!tekst || !ELEVEN.stem_re.test(stem) || !Object.hasOwn(ELEVEN.modellen, model)) return { fout: 'tekst, stem of model ongeldig; er is niets aangeroepen' };
    if (ctl.gestopt) return { fout: 'gestopt' };
    t.fase = 'inspreken bij ElevenLabs'; t.procent = null;
    // eerst vastleggen dát er aangeroepen wordt (een herstart midden in de aanroep laat de reservering dan als 'geschat' staan)
    // lukt dat schrijven niet, dan niet aanroepen (Fable wv782 #6: anders telt een herstart de reservering als vrijgegeven)
    t.aangeroepen = true;
    if (!bewaarTaken()) { t.aangeroepen = false; return { fout: 'de taak kon niet bewaard worden (schijf?); er is niets aangeroepen' }; }
    const ac = new AbortController();
    ctl.stop = function () { try { ac.abort(); } catch (e) {} };
    let r;
    try {
      r = await doeFetch(ROUTER + '/v1/text-to-speech/' + stem + '/stream?output_format=' + ELEVEN.formaat, { method: 'POST', redirect: 'manual',
        headers: { Authorization: 'Bearer ' + sleutel, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: tekst, model_id: model, model: 'elevenlabs/' + (md.router || model), language_code: ELEVEN.taal,
          apply_text_normalization: md.normalisatie || 'on',
          voice_settings: { stability: tussen(t.velden.stabiliteit, sg.stabiliteit), similarity_boost: sg.gelijkenis, speed: tussen(t.velden.snelheid, sg.snelheid), use_speaker_boost: true } }),
        signal: AbortSignal.any([ac.signal, AbortSignal.timeout(f.max_seconden * 1000)]) });
    } catch (e) {
      return { fout: ctl.gestopt ? 'gestopt' : 'ElevenLabs/Router gaf geen antwoord (' + foutTekst(e && e.message || e) + '); kosten als geschat geteld' };
    }
    const cc = Number(r.headers.get('character-cost'));
    if (isFinite(cc) && cc >= 0) t.credits = cc;
    const rid = r.headers.get('request-id');
    t.meting = { model: model, formaat: ELEVEN.formaat, http: r.status, request_id: rid && /^[A-Za-z0-9_-]{4,64}$/.test(rid) ? rid : null, tekens: tekst.length,
      snelheid: tussen(t.velden.snelheid, sg.snelheid), stabiliteit: tussen(t.velden.stabiliteit, sg.stabiliteit) };
    if (!r.ok) {
      // een 3xx/4xx betekent: niets gemaakt, ElevenLabs rekent het niet (gemeten 22-10: validatiefout vóór het inspreken). Een 5xx kan
      // ná het genereren komen (Router-proxy valt om): dan geschat, telt mee (Fable wv782 #2).
      t.geweigerd = r.status < 500;
      const j = await r.json().catch(function () { return null; });
      const d = j && (j.detail || j.error) || {};
      const melding = typeof d === 'string' ? d : (d.message || d.code || d.status || '');
      if (r.status === 401 || r.status === 403 || /permission|unauthori[sz]ed|forbidden/i.test(String(melding)))
        return { fout: 'de Router-sleutel mag ElevenLabs (nog) niet aanroepen: ' + foutTekst(melding) };
      if (r.status === 429) return { fout: 'ElevenLabs is even te druk of het tegoed is op (429): ' + foutTekst(melding) };
      return { fout: 'ElevenLabs weigerde (' + r.status + '): ' + foutTekst(melding) };
    }
    let pcm;
    try { pcm = await leesMax(r, GRENS.bestand_max); }
    catch (e) { return { fout: ctl.gestopt ? 'gestopt' : 'het geluid kwam niet volledig binnen (' + foutTekst(e && e.message || e) + '); kosten als geschat geteld' }; }
    if (!pcm) return { fout: 'het geluid was groter dan ' + Math.round(GRENS.bestand_max / 1048576) + ' MB' };
    if (pcm.length < 200) return { fout: 'ElevenLabs gaf (bijna) geen geluid terug' };
    t.geleverd = true;
    fs.writeFileSync(path.join(out, (f.bestandsnaam || 'stem') + '.wav'), pcmNaarWav(pcm.subarray(0, pcm.length - (pcm.length % 2)), ELEVEN.rate), { mode: 0o600 });
    return { ok: true };
  }

  // ── motor router (FlowStudio via Olares Router; altijd met eigen sleutel) ──
  // Router-pad uit een Location of content_url: een pad /v1/… of een absolute URL (welke host ook) met zo'n pad. Het pad gaat
  // altijd naar ROUTER zelf: de sleutel gaat nooit naar een ander adres (Fable wv707 #3d).
  function routerPad(u) {
    let p = String(u || '');
    const m = /^https?:\/\/[^/]+(\/.*)$/i.exec(p);
    if (m) p = m[1];
    if (!/^\/v1\/[A-Za-z0-9_\-/.?=&%]{1,300}$/.test(p) || p.indexOf('..') >= 0 || p.indexOf('//') >= 0) return null;
    return p;
  }
  const KLAAR = ['completed', 'succeeded', 'success', 'done', 'finished'];
  const FOUT = ['failed', 'error', 'cancelled', 'canceled', 'expired', 'rejected'];
  async function motorRouter(t, f, out, ctl) {
    const sleutel = await deps.sleutel();
    if (!sleutel) return { fout: 'de Router-sleutel ontbreekt (router_studio_key)' };
    const route = f.uitvoer === 'beeld' ? 'images' : f.uitvoer === 'muziek' ? 'music' : null;
    if (!route) return { fout: 'deze soort flow kan Studio nog niet maken' };
    // geheugen vers nakijken vlak vóór het indienen (de taak kan een tijd in de rij hebben gestaan); te weinig = niets naar Router
    t.fase = 'geheugen van Olares nakijken';
    const g = await geheugenTekort(f.project, true);
    // meting bij elke Router-taak: welke FlowStudio-status en hoeveel vrij geheugen er vóór het indienen was. Zo meet de eerste geslaagde
    // run (en de taak erna) of FlowStudio een warme motor echt anders dan "standby" noemt (Fable wv736 #2: alleen standby is ooit gezien).
    const fsP = st.fs[f.project] && st.fs[f.project].d;
    const voor = { fs_status: fsP ? fsP.status : null, fs_lopend: fsP ? fsP.lopend : null, geheugen_nodig_mib: fsP ? fsP.nodig_mib : null, geheugen_vrij_mib: vrijGeheugenMib() };
    if (g) { t.meting = voor; return { fout: geheugenTekst(g.nodig_mib, g.vrij_mib, f.uitvoer) }; }
    const geheugenFout = function () {
      const p = st.fs[f.project] && st.fs[f.project].d;
      return geheugenTekst(p ? p.nodig_mib : null, vrijGeheugenMib(), f.uitvoer);
    };
    const params = {};
    let prompt = '', n = 1, seed = null;
    for (const v of f.velden) {
      const w = t.velden[v.naam];
      // muziek: batch_count ook onder flowstudio.params (opdracht wv736; de vorm meet de eerste aanroep), beeld zoals gemeten in wv718
      if (v.soort === 'aantal') { n = w; if (route === 'music') params[v.naam] = w; continue; }
      if (v.naam === 'seed' && v.soort === 'seed') { seed = w; continue; }
      if (v.rol === 'prompt') prompt = w;
      params[v.naam] = w;
    }
    const body = { model: f.model, prompt: prompt, n: n, flowstudio: { params: params } };
    if (seed != null) body.seed = seed;
    const kop = { Authorization: 'Bearer ' + sleutel, 'Content-Type': 'application/json', Prefer: 'respond-async' };
    t.fase = 'indienen bij Router';
    const ac = new AbortController();
    ctl.stop = function () { ac.abort(); };
    const grens = klok() + f.max_seconden * 1000;
    // redirect manual: een 3xx naar elders wordt nooit met de sleutel gevolgd (Fable wv707 #3)
    const haal = function (pad, extra, ms) {
      return doeFetch(ROUTER + pad, Object.assign({ redirect: 'manual', headers: { Authorization: 'Bearer ' + sleutel }, signal: AbortSignal.any([ac.signal, AbortSignal.timeout(ms)]) }, extra || {}));
    };
    let r = await haal('/v1/' + route + '/generations', { method: 'POST', headers: kop, body: JSON.stringify(body) }, 60000);
    let job = await r.json().catch(function () { return null; });
    if (!r.ok || !job || typeof job !== 'object') {
      if (isGeheugenFout(job)) return { fout: geheugenFout() };
      return { fout: 'Router weigerde (' + r.status + '): ' + foutTekst(job && job.error ? (typeof job.error === 'string' ? job.error : job.error.message || job.error.code) : '') };
    }
    t.gpu_start = klok();
    const pollPad = routerPad(r.headers.get('location')) || (job.id && /^[A-Za-z0-9_-]{1,100}$/.test(String(job.id)) ? '/v1/' + route + '/generations/' + job.id : null);
    t.meting = Object.assign({ router_id: job.id ? String(job.id).slice(0, 100) : null }, voor);
    const uitvoer = function (j) { return Array.isArray(j.outputs) && j.outputs.length ? j.outputs : Array.isArray(j.data) && j.data.length ? j.data : null; };
    // Klaar = een klaar-status, of (zonder status) uitvoer erin. Fout = een fout-status. Al het andere: blijven pollen tot de grens
    // (een onbekende tussenstatus mag nooit "mislukt" geven terwijl de GPU doorwerkt; Fable wv707 #3a/b).
    for (;;) {
      const status = String(job.status || '').toLowerCase();
      if (FOUT.indexOf(status) >= 0) {
        if (isGeheugenFout(job)) return { fout: geheugenFout() };
        return { fout: 'FlowStudio meldt: ' + foutTekst(job.error && (job.error.message || job.error.code || job.error) || status) };
      }
      if (KLAAR.indexOf(status) >= 0 || (!status && uitvoer(job))) break;
      if (ctl.gestopt) return { fout: 'gestopt', noot: 'gestopt op je verzoek; de generatie kan in FlowStudio nog even doorlopen' };
      if (!pollPad) return { fout: 'Router gaf geen taak-id terug (status ' + foutTekst(status || 'leeg') + ')' };
      if (klok() > grens) return { fout: 'Router was na ' + f.max_seconden + ' s nog niet klaar; de generatie kan in FlowStudio nog doorlopen' };
      t.fase = status === 'queued' || status === 'pending' ? 'in de rij bij FlowStudio' : 'bezig in FlowStudio';
      const pr = Number(job.progress);
      if (isFinite(pr) && pr >= 0) t.procent = Math.round(pr <= 1 ? pr * 100 : Math.min(99, pr));
      await wacht(T.poll, ctl);
      if (ctl.gestopt) continue;
      r = await haal(pollPad, null, 30000);
      const j = await r.json().catch(function () { return null; });
      if (!r.ok || !j || typeof j !== 'object') return { fout: 'Router gaf bij het nakijken HTTP ' + r.status };
      job = j;
    }
    t.gpu_s = Math.round((klok() - t.gpu_start) / 1000);
    const outs = uitvoer(job);
    if (!outs) return { fout: 'Router gaf geen resultaat terug' };
    let i = 0;
    for (const o of outs.slice(0, GRENS.aantal_max)) {
      i++;
      t.fase = 'ophalen ' + i + ' van ' + Math.min(outs.length, GRENS.aantal_max);
      let buf, type;
      if (o && typeof o.b64_json === 'string') {
        if (o.b64_json.length > GRENS.bestand_max * 1.4) return { fout: 'resultaat groter dan 20 MB' };
        buf = Buffer.from(o.b64_json, 'base64'); type = route === 'images' ? 'image/png' : '';
      } else {
        const pad = routerPad(o && (o.content_url || o.url));
        if (!pad) return { fout: 'Router gaf een onbruikbaar resultaatadres' };
        const rr = await haal(pad, null, 60000);
        if (!rr.ok) { await rr.body?.cancel().catch(function () {}); return { fout: 'resultaat ophalen gaf HTTP ' + rr.status }; }
        type = String(rr.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        buf = await leesMax(rr, GRENS.bestand_max);
        if (!buf) return { fout: 'resultaat groter dan 20 MB' };
      }
      const ext = EXT[type] || soortVan(buf) || (route === 'images' ? 'png' : 'flac');
      fs.writeFileSync(path.join(out, (route === 'images' ? 'beeld-' : 'muziek-') + i + '.' + ext), buf, { mode: 0o600 });
    }
    return { ok: true };
  }
  // Extensie uit de eerste bytes als Router geen bruikbaar content-type geeft (muziek: vorm nog niet gemeten).
  function soortVan(b) {
    if (!b || b.length < 12) return null;
    const h = b.subarray(0, 12).toString('latin1');
    if (b[0] === 0x89 && h.slice(1, 4) === 'PNG') return 'png';
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
    if (h.slice(0, 4) === 'RIFF' && h.slice(8, 12) === 'WAVE') return 'wav';
    if (h.slice(0, 4) === 'RIFF' && h.slice(8, 12) === 'WEBP') return 'webp';
    if (h.slice(0, 4) === 'fLaC') return 'flac';
    if (h.slice(0, 4) === 'OggS') return 'ogg';
    if (h.slice(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
    return null;
  }
  // Antwoord lezen met een bovengrens: content-length vooraf, anders tellend afbreken (nooit honderden MB in de heap; Fable wv707 #6).
  async function leesMax(r, max) {
    const cl = Number(r.headers.get('content-length'));
    if (isFinite(cl) && cl > max) { await r.body?.cancel().catch(function () {}); return null; }
    if (!r.body) return Buffer.from(await r.arrayBuffer());
    const delen = []; let n = 0;
    const lezer = r.body.getReader();
    for (;;) {
      const { done, value } = await lezer.read();
      if (done) break;
      n += value.length;
      if (n > max) { await lezer.cancel().catch(function () {}); return null; }
      delen.push(Buffer.from(value));
    }
    return Buffer.concat(delen);
  }

  // ── motor comfyui (terugval; knopentoets vóór elk indienen) ──
  async function comfyGet(p, ms) {
    const r = await doeFetch(COMFY + p, { signal: AbortSignal.timeout(ms || 20000) });
    if (r.status === 503) { await r.text().catch(function () {}); const e = new Error('ComfyUI staat uit; zet hem aan in de ComfyUI Launcher'); e.uit = true; throw e; }
    if (!r.ok) { await r.text().catch(function () {}); throw new Error('ComfyUI gaf HTTP ' + r.status + ' op ' + p.split('?')[0]); }
    return r;
  }
  async function comfyPost(p, body) {
    const r = await doeFetch(COMFY + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(function () { return null; });
    return { ok: r.ok, status: r.status, j: j };
  }
  // wv2482: foto onder de vaste naam (multipart zoals de ComfyUI-UI; overwrite) en terug naar 1×1. Antwoord moet precies die naam
  // noemen: maakt ComfyUI toch een andere naam (overwrite genegeerd), dan die óók leegmaken en weigeren.
  async function comfyUploadNaam(buf, naam) {
    const fd = new FormData();
    fd.append('image', new Blob([buf], { type: 'image/png' }), naam);
    fd.append('type', 'input'); fd.append('subfolder', BEELD.map); fd.append('overwrite', 'true');
    const r = await doeFetch(COMFY + '/upload/image', { method: 'POST', body: fd, signal: AbortSignal.timeout(60000) });
    const j = await r.json().catch(function () { return null; });
    return { ok: r.ok, status: r.status, j: j };
  }
  async function comfyUpload(buf) {
    let r;
    try { r = await comfyUploadNaam(buf, BEELD.naam); } catch (e) { return { fout: 'de foto kon niet naar ComfyUI: ' + foutTekst(e && e.message || e) }; }
    if (r.status === 503) return { fout: 'ComfyUI staat uit; zet hem aan in de ComfyUI Launcher' };
    if (!r.ok || !r.j) return { fout: 'ComfyUI nam de foto niet aan (HTTP ' + r.status + ')' };
    if (r.j.name !== BEELD.naam || String(r.j.subfolder || '') !== BEELD.map) {
      const ander = String(r.j.name || '');
      if (/^[A-Za-z0-9_.\- ()]{1,120}$/.test(ander) && String(r.j.subfolder || '') === BEELD.map) { try { await comfyUploadNaam(LEEG_PNG, ander); } catch (e) {} }
      return { fout: 'ComfyUI gaf de foto een andere naam; niets ingediend' };
    }
    return { ok: true };
  }
  async function comfyLeeg() {
    try { const r = await comfyUploadNaam(LEEG_PNG, BEELD.naam); return r.ok && r.j && r.j.name === BEELD.naam; }
    catch (e) { return false; }
  }
  const VUIL = path.join(DIR, 'comfy-invoer-vuil');
  function zetVuil(aan) {
    try { if (aan) { mkdir(DIR); fs.writeFileSync(VUIL, new Date(klok()).toISOString() + '\n', { mode: 0o600 }); } else fs.rmSync(VUIL, { force: true }); }
    catch (e) { fout('studio-beeld-vlag', e); }
  }
  async function objectInfo() {
    if (st.info.d && klok() - st.info.op < OBJECT_INFO_MS) return st.info.d;
    const r = await comfyGet('/object_info', 60000);
    st.info = { op: klok(), d: await r.json() };
    return st.info.d;
  }
  async function comfyStats() {
    const j = await (await comfyGet('/system_stats')).json();
    const dev = j && j.devices && j.devices[0] || {};
    return { vram_vrij_mib: Math.round((dev.vram_free || 0) / 1048576), vram_totaal_mib: Math.round((dev.vram_total || 0) / 1048576),
      ram_vrij_mib: Math.round(((j && j.system && j.system.ram_free) || 0) / 1048576) };
  }
  // ── wv2679: geheugenpoort (zie GEHEUGEN bovenaan) ──
  async function taalmodelDraait() {
    if (!TAALMODEL) return false;
    try {
      const r = await doeFetch(TAALMODEL + '/health', { redirect: 'manual', signal: AbortSignal.timeout(T.taalmodelMs) });
      let tekst = null;
      try { tekst = await r.text(); } catch (e) { tekst = null; }
      if (r.status === 503 && tekst !== null && !tekst.trim()) return false;   // gestopte Olares-app: 503 zonder tekst
      if (r.status >= 200 && r.status < 300) return true;
      if (r.status === 503 && tekst) return true;   // llama.cpp laadt zijn model (503 met tekst)
      return null;   // onverwacht (redirect, 401/403, 502, onleesbaar): niet na te gaan → geweigerd
    } catch (e) { return null; }
  }
  function gb(mib) { return String(Math.round(mib / 1024)); }
  function geheugenMeting(f, s) {
    const host = vrijGeheugenMib();
    const tekort = s.ram_vrij_mib < f.ram_mib_schatting || host == null || host < f.ram_mib_schatting + GEHEUGEN.host_marge_mib
      || s.vram_vrij_mib < f.gpu_mib_schatting;
    return { tekort: tekort, host: host };
  }
  async function geheugenPoort(t, f, voor, ctl) {
    if (f.zonder_taalmodel) {
      t.fase = 'controle: draait het taalmodel op Olares?';
      const d = await taalmodelDraait();
      if (d !== false) return { fout: d ? 'Kan nu niet: het lokale taalmodel op Olares draait weer, en samen lopen ze het geheugen van Olares vol. Er is niets gestart.'
        : 'Kan nu niet: niet na te gaan of het lokale taalmodel op Olares uit staat, en samen lopen ze het geheugen vol. Er is niets gestart; probeer het straks opnieuw.' };
    }
    let s = voor, m = geheugenMeting(f, s);
    if (m.tekort) {
      // één keer opruimen, alleen als de rij NU nog leeg is (niet onder andermans werk), en opnieuw meten
      let q;
      try { q = await comfyRij(); } catch (e) { return { fout: foutTekst(e.message) }; }
      if (q.lopend.length || q.wacht.length) return { fout: 'ComfyUI kreeg net ander werk; er is niets gestart. Probeer het zo opnieuw.' };
      try { const fr = await comfyPost('/free', { unload_models: true, free_memory: true }); if (fr.ok) st.comfyFreeGedaan = true; } catch (e) { /* opnieuw meten beslist */ }
      await wacht(T.naFree, ctl);
      if (ctl.gestopt) return { fout: 'gestopt' };
      try { s = await comfyStats(); } catch (e) { return { fout: foutTekst(e.message) }; }
      m = geheugenMeting(f, s);
    }
    if (m.tekort) return { fout: 'Te weinig geheugen vrij op Olares voor deze bewerking: nodig ± ' + gb(f.ram_mib_schatting) + ' GB werkgeheugen en '
      + gb(f.gpu_mib_schatting) + ' GB videogeheugen, vrij nu ' + (m.host == null ? '?' : gb(Math.max(0, Math.min(m.host - GEHEUGEN.host_marge_mib, s.ram_vrij_mib))))
      + ' GB en ' + gb(s.vram_vrij_mib) + ' GB. Er is niets gestart. Probeer het later opnieuw, of kies Opknappen of Inkleuren: die hebben veel minder nodig.' };
    return { voor: Object.assign({}, s, { host_vrij_mib: m.host }) };
  }
  async function vrijNa(t) {
    try {
      const pid = t.meting && t.meting.prompt_id;
      if (!pid) return;   // Fable KAN 2: niets ingediend = niets geladen; Davids cache niet weggooien
      let q = await comfyRij();
      // Fable ZOU 2: na stop of time-out staat onze eigen prompt nog even als lopend (interrupt duurt even): kort wachten en herlezen
      for (let i = 0; i < 3 && q.lopend.length === 1 && !q.wacht.length && Array.isArray(q.lopend[0]) && String(q.lopend[0][1]) === pid; i++) {
        await wacht(T.naFree); q = await comfyRij();
      }
      if (q.lopend.length || q.wacht.length) return;   // iemand anders gebruikt ComfyUI: niet onder zijn handen weghalen (10-min-ronde doet het later)
      const fr = await comfyPost('/free', { unload_models: true, free_memory: true });
      if (!fr.ok) return;
      st.comfyFreeGedaan = true;
      if (t.meting) {
        await wacht(T.naFree);
        try { const na = await comfyStats(); t.meting.ram_vrij_na_free_mib = na.ram_vrij_mib; t.meting.vram_vrij_na_free_mib = na.vram_vrij_mib; } catch (e) {}
      }
    } catch (e) { fout('studio-free-na', e); }
  }
  async function comfyRij() {
    const q = await (await comfyGet('/queue')).json();
    return { lopend: Array.isArray(q.queue_running) ? q.queue_running : [], wacht: Array.isArray(q.queue_pending) ? q.queue_pending : [] };
  }
  function vulIn(api, f, waarden) {
    const kopie = JSON.parse(JSON.stringify(api));
    let voorbewerking = null;
    const zet = function (p, w, naam) {
      const m = /^([^.]+)\.inputs\.(.+)$/.exec(p);
      if (!m || !kopie[m[1]] || !kopie[m[1]].inputs) return 'veld ' + naam + ' wijst naar een knoop die er niet is';
      kopie[m[1]].inputs[m[2]] = w;
      return null;
    };
    for (const v of f.velden) {
      // wv2482: een fotoveld wijst altijd naar de image-invoer van een LoadImage en krijgt de vaste Studio-naam
      if (v.soort === 'beeld') {
        if (!(v.pad || []).length) return { fout: 'fotoveld ' + v.naam + ' heeft geen pad' };
        for (const p of v.pad) {
          const m = /^([^.]+)\.inputs\.image$/.exec(p);
          if (!m || !kopie[m[1]] || KNOPEN.laad_beeld.indexOf(kopie[m[1]].class_type) < 0) return { fout: 'fotoveld ' + v.naam + ' moet naar een LoadImage wijzen' };
          kopie[m[1]].inputs.image = BEELD.map + '/' + BEELD.naam;
        }
        continue;
      }
      for (const p of v.pad || []) { const e = zet(p, waarden[v.naam], v.naam); if (e) return { fout: e }; }
      // wv2482: keuze met per optie een vaste set knoopwaarden
      if (v.soort === 'keuze') {
        const o = (v.opties || []).find(function (x) { return String(x.waarde) === String(waarden[v.naam]); });
        for (const p of Object.keys((o && o.zet) || {})) { const e = zet(p, o.zet[p], v.naam); if (e) return { fout: e }; }
        if (o && o.voorbewerking) voorbewerking = o.voorbewerking;   // wv2679
      }
    }
    return { api: gezichtSnoei(kopie), voorbewerking: voorbewerking };   // wv5167
  }
  // Alleen de toets (ook voor de machinekamer bij het nakijken van een nieuwe flow): geeft null of de reden.
  async function toetsFlow(api) {
    const info = await objectInfo();
    const r = flowToets(api, info);
    return r.fout || null;
  }
  // wv4651: een betaalde Comfy-taak meet na afloop (ook bij fout of stop) het saldo opnieuw, als hij is ingediend
  async function motorComfy(t, f, out, ctl) {
    if (t.aanbieder !== 'comfy') return motorComfyKern(t, f, out, ctl);
    try { return await motorComfyKern(t, f, out, ctl); }
    finally { if (t.aangeroepen && !t.geweigerd) await comfyNa(t); }
  }
  async function comfyNa(t) {
    t.fase = 'kosten nameten'; t.procent = null;
    const voor = t.saldo_voor;
    if (typeof voor !== 'number') { t.gemeten_usd = null; return; }
    const tot = klok() + T.comfyNa;
    let laatst = null;
    for (;;) {
      try { laatst = await comfySaldo(); } catch (e) { laatst = null; }
      if (laatst != null && voor - laatst > 0.000005) { t.gemeten_usd = Math.round((voor - laatst) * 1e5) / 1e5; return; }
      if (klok() >= tot) break;
      await wacht(T.comfyNaStap);
    }
    t.gemeten_usd = laatst == null ? null : 0;
  }
  async function motorComfyKern(t, f, out, ctl) {
    const v = vulIn(f.api, f, t.velden);
    if (v.fout) return { fout: v.fout };
    let info;
    try { info = await objectInfo(); } catch (e) { return { fout: foutTekst(e.message) }; }
    const gf = gezichtFout(v.api, info);   // wv5167
    if (gf) return { fout: gf };
    // wv2983: een fotoflow stuurt zijn resultaat over de websocket als ComfyUI SaveImageWebsocket kent (niets in de tijdelijke map)
    // wv2984: een geheugen-taak (Imagine) alleen zo; zonder die knoop geen terugval op de Preview-weg
    const tekstTaak = !!t.geheugen && t.uitvoer === 'tekst';   // wv3044: opdracht uitbreiden (tekst over de websocket, geen beeld)
    const videoTaak = !!t.geheugen && t.uitvoer === 'video';   // wv3266: Laat bewegen (beelden over de websocket, mp4 op de pod)
    const svgTaak = !!t.geheugen && t.uitvoer === 'svg';   // wv4637: Naar SVG (bestand via /view, daarna leeg overschreven)
    if (t.uitvoer === 'svg' && !svgTaak) return { fout: 'Naar SVG kan alleen via Imagine; niets ingediend' };
    const betaaldVideo = !t.geheugen && t.aanbieder === 'comfy' && t.uitvoer === 'video';   // wv4651: filmpje via SaveVideo
    if (t.uitvoer === 'video' && !videoTaak && !betaaldVideo) return { fout: 'bewegend beeld kan alleen via Imagine; niets ingediend' };
    if (videoTaak && !(f.ram_mib_schatting > 0 && f.zonder_taalmodel && f.vrij_na)) return { fout: 'een videoflow moet de geheugenpoort hebben (werkgeheugen, taalmodel uit, vrijgeven na afloop); niets ingediend' };
    if (t.geheugen && !tekstTaak && !svgTaak && !wsKan(info)) return { fout: 'ComfyUI kent SaveImageWebsocket niet (meer); zonder kan Imagine niets maken. Er is niets ingediend.' };
    // wv4651: een betaalde taak is nooit een geheugen-taak (maakGeheugen weigert hem); een betaald filmpje gaat via SaveVideo, niet de websocket
    const toets = t.aanbieder === 'comfy' ? flowToets(v.api, info, { ws: !betaaldVideo && !!t.beeld && wsKan(info), betaald: true, video: betaaldVideo })
      : flowToets(v.api, info, { ws: !tekstTaak && !svgTaak && (!!t.beeld || !!t.geheugen) && wsKan(info), geheugen: !!t.geheugen, tekst: tekstTaak, svg: svgTaak });   // wv2990: een geheugen-taak altijd via de websocket; wv3038: en niets anders
    if (toets.fout) return { fout: 'knopentoets: ' + toets.fout };
    // wv4651: de prijs bij het indienen mag niet hoger zijn dan de gereserveerde (bij Maak)
    if (t.aanbieder === 'comfy' && !(toets.betaald && toets.betaald.usd <= (Number(t.prijs_vooraf) || 0) + 1e-9)) return { fout: 'de prijs veranderde sinds Maak; er is niets ingediend' };
    if (tekstTaak && !(toets.tekst_knopen && toets.tekst_knopen.length === 1)) return { fout: 'knopentoets: zonder tekstuitvoer kan Imagine niets uitbreiden; niets ingediend' };
    if (svgTaak && !(toets.svg_knopen && toets.svg_knopen.length === 1)) return { fout: 'knopentoets: zonder SVG-uitvoer kan Imagine niets omzetten; niets ingediend' };   // wv4637
    if (t.geheugen && !tekstTaak && !svgTaak && !(toets.ws_knopen && toets.ws_knopen.length)) return { fout: 'knopentoets: zonder websocket-uitvoer kan Imagine niets maken; niets ingediend' };   // wv2990 (Fable KAN 3)
    // wv2482 (diffreview MOET 2): een LoadImage alleen in een taak met een eigen foto (anders leest hij wat er toevallig staat)
    if (!t.beeld && Object.keys(toets.prompt).some(function (k) { return KNOPEN.laad_beeld.indexOf(toets.prompt[k].class_type) >= 0; }))
      return { fout: 'knopentoets: een LoadImage kan alleen in een flow met een fotoveld' };
    // en staat er nog een foto van een vorige taak in ComfyUI (1×1 mislukt), dan eerst die weg; lukt dat niet, dan niets indienen
    if (fs.existsSync(VUIL)) {
      if (await comfyLeeg()) zetVuil(false);
      else return { fout: 'de foto van een vorige taak kon nog niet uit ComfyUI gehaald worden; niets ingediend' };
    }
    // Gedeelde ComfyUI (§ 5.3 stap 4, Fable M3): alleen indienen bij een lege wachtrij en genoeg vrij VRAM; anders wachten.
    const tot = klok() + T.wachtMax;
    let voor;
    for (;;) {
      if (ctl.gestopt) return { fout: 'gestopt' };
      let q;
      try { q = await comfyRij(); voor = await comfyStats(); } catch (e) { return { fout: foutTekst(e.message) }; }
      if (!q.lopend.length && !q.wacht.length && f.ram_mib_schatting > 0) {
        if (videoTaak) {
          // wv3266 (geheugenwacht): vóór elke videotaak de gewichten van een vorige taak uit het geheugen van ComfyUI, alleen bij een lege rij
          t.fase = 'geheugen vrijmaken';
          let fr = null;
          try { fr = await comfyPost('/free', { unload_models: true, free_memory: true }); } catch (e) { fr = null; }
          if (!fr || !fr.ok) return { fout: 'ComfyUI gaf het geheugen niet vrij vóór het filmpje; er is niets gestart. Probeer het zo opnieuw.' };
          st.comfyFreeGedaan = true;
          await wacht(T.naFree, ctl);
          if (ctl.gestopt) return { fout: 'gestopt' };
          try { voor = await comfyStats(); } catch (e) { return { fout: foutTekst(e.message) }; }
        }
        // wv2679: zware flow — geen wachten op geheugen, maar meten, één keer /free, en anders een duidelijke weigering
        const g = await geheugenPoort(t, f, voor, ctl);
        if (g.fout) return { fout: g.fout };
        voor = g.voor;
        break;
      }
      if (!q.lopend.length && !q.wacht.length && voor.vram_vrij_mib >= f.gpu_mib_schatting) break;
      if (klok() > tot) return { fout: 'ComfyUI bleef ' + Math.round(T.wachtMax / 60000) + ' min bezig met iets anders; niets ingediend' };
      t.fase = q.lopend.length || q.wacht.length ? 'wacht: ComfyUI is bezig met iets anders' : 'wacht: te weinig vrij videogeheugen (' + voor.vram_vrij_mib + ' MiB)';
      await wacht(T.wachtStap, ctl);
    }
    const clientId = 'socev-studio-' + t.id;
    t.meting = { vram_vrij_voor_mib: voor.vram_vrij_mib, ram_vrij_voor_mib: voor.ram_vrij_mib, uitvoer: toets.tekst_knopen ? 'websocket-tekst' : toets.svg_knopen ? 'svg-bestand' : toets.ws_knopen ? 'websocket' : 'preview' };
    if (voor.host_vrij_mib != null) t.meting.host_vrij_voor_mib = voor.host_vrij_mib;
    if (!f.vrij_na) return motorComfyIn(t, f, out, ctl, toets, clientId, v.voorbewerking);
    // wv2679: na een zware flow altijd de gewichten uit het geheugen (ook bij fout of stop)
    try { return await motorComfyIn(t, f, out, ctl, toets, clientId, v.voorbewerking); }
    finally { await vrijNa(t); }
  }
  async function motorComfyIn(t, f, out, ctl, toets, clientId, voorbewerking) {
    if (!t.beeld) {
      // wv2990: tekst naar beeld (geheugen-taak zonder foto): geen upload. Een geheime taak zet eerst het merk, zoals de fotoweg (merkErbij in comfyDraai
      // doet het daarna nog eens per prompt-id, ook vóór de POST)
      if (t.geheim && !merkStart()) return { fout: 'incognito kon niet veilig starten (merk niet te schrijven); er is niets naar de beeldserver gegaan' };
      return comfyDraai(t, f, out, ctl, toets, clientId);
    }
    // wv2482: de foto pas nu naar ComfyUI (de rij is leeg), en daarna ALTIJD terug naar 1×1 — ook bij fout, stop of een uitzondering
    let buf, invoer = null;
    if (t.geheugen) {
      // wv2984: invoer uit het geheugen; voorbewerking via de pijp (geen bestand)
      buf = t._in;
      if (!Buffer.isBuffer(buf)) return { fout: 'het beeld van deze taak is weg' };
      if (voorbewerking) {
        const r = await beeldPijp(['pijp-voor', voorbewerking], buf);
        if (!r.ok || !r.bytes) return { fout: 'het beeld kon niet voorbewerkt worden' + (r.reden ? ': ' + r.reden : '') };
        buf = r.bytes;
        t.meting.voorbewerking = voorbewerking;
      }
    } else {
      invoer = path.join(WERK, t.id, 'in', 'invoer.' + t.beeld.ext);
      try { buf = fs.readFileSync(invoer); } catch (e) { return { fout: 'de foto van deze taak is weg (herstart?)' }; }
      try { fs.copyFileSync(invoer, path.join(out, 'voor.' + t.beeld.ext)); } catch (e) { return { fout: 'de foto kon niet klaargezet worden' }; }
    }
    if (voorbewerking && !t.geheugen) {
      // wv2679: alleen wat ComfyUI krijgt verandert; voor.<ext> in Bestanden blijft het origineel
      const vb = path.join(WERK, t.id, 'in', 'voorbewerkt.png');
      const r = await beeldPy(['voor', invoer, vb, voorbewerking]);
      try { if (r.ok) buf = fs.readFileSync(vb); } catch (e) { r.ok = false; } finally { try { fs.rmSync(vb, { force: true }); } catch (e) {} }
      if (!r.ok) return { fout: 'de foto kon niet voorbewerkt worden' + (r.reden ? ': ' + r.reden : '') };
      t.meting.voorbewerking = voorbewerking;
    }
    t.fase = 'foto naar ComfyUI';
    // wv2984 (review ontwerp MOET 1): een geheime taak zet het merk (free = na een herstart opruimen) vóór de upload; lukt dat niet: niets
    if (t.geheim && !merkStart()) return { fout: 'incognito kon niet veilig starten (merk niet te schrijven); er is niets naar de beeldserver gegaan' };
    zetVuil(true);
    try {
      const u = await comfyUpload(buf);
      if (!u.ok) return { fout: u.fout };
      return await comfyDraai(t, f, out, ctl, toets, clientId);
    } finally {
      const l = await comfyLeeg();
      if (l) zetVuil(false);
      else fout('studio-beeld-leeg', new Error('1x1 overschrijven lukte niet; vrijRonde probeert het opnieuw'));
      buf = null;
    }
  }
  async function comfyDraai(t, f, out, ctl, toets, clientId) {
    t.fase = 'indienen bij ComfyUI';
    let pid = null, klaarWs = false, wsFout = null, ws = null;
    // wv2983: websocket-uitvoer. De socket hoort alleen bij onze clientId: ComfyUI stuurt 'executing' en de beeldberichten alleen
    // naar de client van de taak. Een beeld telt alleen als het binnenkomt terwijl een van onze uitvoerknopen draait, als PNG
    // (latente voorproefjes zijn JPEG); hooguit 8 beelden, elk ≤ uit_lees_max, samen ≤ 2 × uit_lees_max. Berichten die vóór het
    // prompt_id binnenkomen (taak al klaar voor het antwoord op /prompt) worden per prompt_id onthouden.
    const wsModus = Array.isArray(toets.ws_knopen) && toets.ws_knopen.length > 0;
    // wv3044: tekstuitvoer — alleen het 'executed'-bericht van de ene tekstknoop (per prompt_id onthouden, zoals klaar/fout)
    const tekstModus = !wsModus && Array.isArray(toets.tekst_knopen) && toets.tekst_knopen.length === 1;
    const svgModus = !wsModus && !tekstModus && !!t.geheugen && Array.isArray(toets.svg_knopen) && toets.svg_knopen.length === 1;   // wv4637
    const videoUit = !wsModus && !tekstModus && !svgModus && !t.geheugen && Array.isArray(toets.video_knopen) && toets.video_knopen.length === 1;   // wv4651
    const wsBeelden = [], perPid = {};
    let wsKnoop = null, wsBytes = 0, wsDicht = false;
    // wv3266: een videotaak krijgt alle beelden van de clip (hooguit VIDEO.beelden_max, samen ≤ VIDEO.bytes_max); verder als hierboven
    const vid = !!t.geheugen && t.uitvoer === 'video' && wsModus;
    const maxN = vid ? VIDEO.beelden_max : 8, maxTot = vid ? VIDEO.bytes_max : 2 * BEELD.uit_lees_max;
    let wachter = null;
    const eind = function (p) { return perPid[p] || (perPid[p] = { klaar: false, fout: null }); };
    try {
      ws = new WebSocket(COMFY.replace(/^http/, 'ws') + '/ws?clientId=' + clientId);
      ws.binaryType = 'arraybuffer';
      ws.onmessage = function (ev) {
        if (typeof ev.data !== 'string') {
          if (!wsModus) return;
          const b = Buffer.from(ev.data);
          if (b.length < 9 || b.readUInt32BE(0) !== 1 || b.readUInt32BE(4) !== 2 || toets.ws_knopen.indexOf(String(wsKnoop)) < 0) return;
          if (wsBeelden.length >= maxN || b.length - 8 > BEELD.uit_lees_max || wsBytes + b.length > maxTot) { wsFout = wsFout || 'ComfyUI stuurde te veel of te grote beelden'; return; }
          wsBytes += b.length;
          wsBeelden.push(b.subarray(8));
          return;
        }
        let m; try { m = JSON.parse(String(ev.data)); } catch (e) { return; }
        const d = m && m.data || {};
        if (m.type === 'executing') wsKnoop = d.node == null ? null : String(d.node);
        if (d.prompt_id == null) return;
        const e = eind(String(d.prompt_id));
        if (m.type === 'executing' && d.node === null) e.klaar = true;
        else if (m.type === 'execution_success') e.klaar = true;
        else if (m.type === 'execution_error') e.fout = foutTekst(d.exception_message || 'fout in ComfyUI');
        else if (m.type === 'execution_interrupted') e.fout = 'onderbroken in ComfyUI';
        else if (tekstModus && m.type === 'executed' && String(d.node) === toets.tekst_knopen[0]) {
          const tx = d.output && Array.isArray(d.output.text) && d.output.text.length === 1 && typeof d.output.text[0] === 'string' ? d.output.text[0] : null;
          if (tx === null) e.fout = e.fout || 'ComfyUI gaf geen leesbare tekst terug';
          else if (tx.length > KNOPEN.tekst_max) e.fout = e.fout || 'ComfyUI gaf een te lange tekst terug';
          else e.tekst = tx;
        }
        if (!pid || String(d.prompt_id) !== pid) return;
        if (m.type === 'progress' && d.max > 0) { t.procent = Math.max(0, Math.min(99, Math.round(100 * d.value / d.max))); t.fase = 'bezig in ComfyUI'; }
      };
      ws.onerror = function () {};
      ws.onclose = function () { wsDicht = true; };
    } catch (e) { ws = null; }   // zonder websocket: alleen /history pollen (niet bij websocket-uitvoer, zie hieronder)
    const sluit = function () { try { if (ws) ws.close(); } catch (e) {} };
    try {
      if (wsModus || tekstModus) {
        // zonder open socket komt het resultaat nergens aan: dan niets indienen
        const tot = klok() + 15000;
        while (ws && ws.readyState === 0 && !wsDicht && klok() < tot && !ctl.gestopt) await wacht(25, ctl);
        if (!ws || ws.readyState !== 1) return { fout: ctl.gestopt ? 'gestopt' : 'geen websocket-verbinding met ComfyUI; niets ingediend' };
      }
      if (f.ram_mib_schatting > 0) {
        // wv2679 (Fable KAN 1): tussen meting en hier zitten voorbewerking en upload; de machine nog één keer meten (lokaal, gratis)
        const host = vrijGeheugenMib();
        if (host == null || host < f.ram_mib_schatting + GEHEUGEN.host_marge_mib) return { fout: 'Te weinig geheugen vrij op Olares voor deze bewerking (vlak voor het starten gemeten). Er is niets gestart. Probeer het later opnieuw.' };
      }
      // wv2984: een geheime taak kiest zijn prompt-id zelf en zet hem eerst in het merk (lukt dat niet: niets indienen)
      let eigenPid = null;
      if (t.geheim) {
        eigenPid = crypto.randomUUID();
        t.meting.prompt_id = eigenPid;   // review diff MOET 1: vóór de POST als lopend bekend, zodat de naloop hem niet als 'weg' uit het merk haalt
        if (!merkErbij(eigenPid)) { t.meting.prompt_id = null; return { fout: 'incognito kon niet veilig starten (merk niet te schrijven); er is niets ingediend' }; }
      }
      // wv4651: betaald — sleutel en saldo vlak vóór het indienen; de sleutel alleen in extra_data (ComfyUI haalt hem uit /queue en /history)
      let extra = null;
      if (t.aanbieder === 'comfy') {
        let k = null;
        try { k = typeof deps.comfySleutel === 'function' ? await deps.comfySleutel() : null; } catch (e) { k = null; }
        if (!k) return { fout: 'de Comfy-sleutel is nu niet te lezen; er is niets ingediend' };
        let sv;
        try { sv = await comfySaldo(); } catch (e) { return { fout: 'het Comfy-saldo is nu niet te lezen; er is niets ingediend' }; }
        if (sv < (Number(t.prijs_vooraf) || 0)) return { fout: 'het Comfy-tegoed is te laag (nog ' + usdTekst(sv) + '); er is niets ingediend' };
        if (ctl.gestopt) return { fout: 'gestopt' };
        t.saldo_voor = sv;
        t.aangeroepen = true;   // vóór de POST: na een herstart telt hij dan als geschat
        bewaarTaken();
        extra = { api_key_comfy_org: k };
      }
      const body = eigenPid ? { prompt: toets.prompt, client_id: clientId, prompt_id: eigenPid } : { prompt: toets.prompt, client_id: clientId };
      if (extra) body.extra_data = extra;
      const p = await comfyPost('/prompt', body);
      extra = null;
      if (!p.ok || !p.j || !p.j.prompt_id) {
        if (t.aanbieder === 'comfy' && p.status === 400) t.geweigerd = true;   // wv4651: ComfyUI keurde de flow af vóór het uitvoeren: niets betaald
        if (eigenPid) pid = eigenPid;   // staat hij toch in ComfyUI, dan ruimt de naloop hem op (het merk houdt hem vast)
        return { fout: 'ComfyUI weigerde de flow: ' + foutTekst(p.j && p.j.error ? (p.j.error.message || p.j.error.type) : 'HTTP ' + p.status) };
      }
      pid = String(p.j.prompt_id);
      if (eigenPid && pid !== eigenPid && !merkErbij(pid)) { await comfyEigenStop(pid); return { fout: 'incognito kon niet veilig verder (merk niet te schrijven); de taak is gestopt' }; }
      t.meting.prompt_id = pid;
      const ev0 = eind(pid);
      t.gpu_start = klok();
      st.comfyLaatst = klok(); st.comfyFreeGedaan = false;   // vanaf hier ruimt de 10-min-ronde ook op als alles hieronder misgaat
      if (f.ram_mib_schatting > 0) {
        // wv2679 (review Codex MOET 2, Fable MOET 1): kwam er tussen de geheugenmeting en het indienen werk van een ander binnen, dan klopt
        // de meting niet meer: eigen taak uit de rij (altijd, ook als de rij niet te lezen is) of afbreken, en weigeren. Wat ná ons
        // binnenkomt, wacht in ComfyUI tot wij klaar zijn.
        let q = null;
        for (let i = 0; i < 3 && !q; i++) { try { q = await comfyRij(); } catch (e) { q = null; } }
        const ander = !q || q.lopend.some(function (x) { return !Array.isArray(x) || String(x[1]) !== pid; })
          || (!q.lopend.length && q.wacht.length && !(Array.isArray(q.wacht[0]) && String(q.wacht[0][1]) === pid));
        if (ander) {
          try { await comfyPost('/queue', { delete: [pid] }); } catch (e) {}
          await comfyEigenStop(pid);
          return { fout: q ? 'ComfyUI kreeg net ander werk; er is niets gestart. Probeer het zo opnieuw.'
            : 'ComfyUI antwoordde niet meer na het indienen; de taak is mogelijk toch gestart en wordt binnen 10 min opgeruimd.' };
        }
      }
      const grens = klok() + f.max_seconden * 1000;
      if (vid) wachter = ramWachter(ctl);   // wv3266: geheugenwacht zolang de clip loopt
      let hist = null, snel = 0;
      for (;;) {
        // na "klaar" van de websocket hooguit 20 snelle peilingen, daarna weer het gewone tempo (Fable wv707 #7)
        await wacht((klaarWs || ev0.klaar) && snel++ < 20 ? 50 : T.poll, ctl);
        st.comfyLaatst = klok();
        if (wachter && wachter.te_vol) {
          // wv3266: werkgeheugen van ComfyUI onder de grens — eigen prompt onderbreken, niets herhalen
          await comfyEigenStop(pid);
          t.meting.geheugenwacht = 'afgebroken';
          log('studio taak=' + t.id + ' geheugenwacht: afgebroken bij ram_vrij_mib=' + wachter.min_mib);
          return { fout: 'afgebroken: server te vol (het werkgeheugen van ComfyUI zakte onder ' + Math.round(VIDEO.ram_wacht_bytes / 1e9) + ' GB); er wordt niets herhaald' };
        }
        if (ctl.gestopt || klok() > grens) {
          await comfyEigenStop(pid);
          return ctl.gestopt ? { fout: 'gestopt' } : { fout: 'ComfyUI deed er langer over dan ' + f.max_seconden + ' s; eigen taak gestopt' };
        }
        klaarWs = ev0.klaar;
        if (ev0.fout) wsFout = ev0.fout;
        // wv2983 (Codex MOET 2): bij een fout van onze kant de eigen taak in ComfyUI stoppen (comfyEigenStop doet niets als hij al klaar is)
        if (wsFout) { await comfyEigenStop(pid); return { fout: wsFout }; }
        if (wsModus || tekstModus) {
          // de beeldberichten (en bij tekst het 'executed'-bericht) komen op de socket vóór execution_success; /history alleen voor een foutmelding
          if (klaarWs) break;
          if (wsDicht) { await comfyEigenStop(pid); return { fout: 'de verbinding met ComfyUI viel weg; het resultaat kwam niet aan' }; }
        }
        try { const h = await (await comfyGet('/history/' + encodeURIComponent(pid))).json(); hist = h && h[pid]; } catch (e) { if (e.uit) return { fout: e.message }; hist = null; }
        if (hist && hist.status && hist.status.status_str === 'error') { return { fout: 'ComfyUI meldt een fout in de flow' }; }
        if (wsModus || tekstModus) continue;
        if (hist && hist.outputs && (hist.status ? hist.status.completed !== false : true) && Object.keys(hist.outputs).length) { break; }
      }
      t.gpu_s = Math.round((klok() - t.gpu_start) / 1000);
      if (wachter) { wachter.aan = false; t.meting.ram_vrij_min_mib = wachter.min_mib; }
      if (vid) {
        // wv3266: alle beelden moeten PNG zijn van dezelfde maat; dan de mp4 (ffmpeg via een pijp, alleen het eindbestand kort op schijf)
        const n = wsBeelden.length, m0 = pngMaat(wsBeelden[0]);
        if (n < 2 || !m0) return { fout: 'ComfyUI gaf geen bruikbare beelden voor een filmpje terug' };
        if (wsBeelden.some(function (b) { const m = pngMaat(b); return !m || m.breed !== m0.breed || m.hoog !== m0.hoog; })) return { fout: 'de beelden van het filmpje hebben niet allemaal dezelfde maat' };
        if (m0.breed % 2 || m0.hoog % 2 || m0.breed * m0.hoog > BEELD.max_mp_uit * 1e6) return { fout: 'de maat van het filmpje klopt niet' };
        t.fase = 'filmpje maken'; t.procent = 99;
        const mp = await maakMp4(wsBeelden, f.fps, ctl);
        if (mp.fout) return { fout: mp.fout };
        t._uit.push({ bytes: mp.bytes, ext: 'mp4', breed: m0.breed, hoog: m0.hoog, video: true, beelden: n, fps: f.fps, affiche: Buffer.from(wsBeelden[0]) });
        t.meting.uit_breed = m0.breed; t.meting.uit_hoog = m0.hoog; t.meting.beelden = n; t.meting.mp4_bytes = mp.bytes.length; t.meting.mp4_s = mp.duur_s;
        try { const na = await comfyStats(); t.meting.vram_vrij_na_mib = na.vram_vrij_mib; t.meting.ram_vrij_na_mib = na.ram_vrij_mib; } catch (e) {}
        return { ok: true };
      }
      if (videoUit) {
        // wv4651: het filmpje van onze ene SaveVideo via /view naar de werkmap; leegmaken op Olares doet histWisNu (finally hieronder)
        const b = videoBestand(hist.outputs[toets.video_knopen[0]]);
        if (!b) return { fout: 'ComfyUI gaf geen filmpje terug' };
        const rr = await comfyGet('/view?filename=' + encodeURIComponent(b.filename) + '&subfolder=' + encodeURIComponent(b.subfolder) + '&type=output', 180000);
        const buf = await leesMax(rr, BETAALD.video_uit.max_bytes);
        if (!buf || buf.length < 32 || buf.subarray(4, 8).toString('latin1') !== 'ftyp') return { fout: 'het filmpje was leeg, onleesbaar of groter dan ' + Math.round(BETAALD.video_uit.max_bytes / 1048576) + ' MB' };
        fs.writeFileSync(path.join(out, 'filmpje.mp4'), buf, { mode: 0o600 });
        t.meting.mp4_bytes = buf.length;
        return { ok: true };
      }
      if (svgModus) {
        // wv4637: het SVG-bestand van onze ene SaveSVGNode via /view in het geheugen van de taak (t._svg → geheugenAf → imagine.js, dat hem
        // saneert). Leegmaken op Olares gebeurt in histWisNu (finally hieronder), vóór de geschiedenisregel weggaat.
        const o = hist.outputs[toets.svg_knopen[0]];
        const b = svgBestand(o);
        if (!b) return { fout: 'ComfyUI gaf geen SVG-bestand terug' };
        const rr = await comfyGet('/view?filename=' + encodeURIComponent(b.filename) + '&subfolder=' + encodeURIComponent(b.subfolder) + '&type=output', 60000);
        const buf = await leesMax(rr, KNOPEN.svg_uit.max_bytes);
        if (!buf || !buf.length) return { fout: 'het SVG-bestand was leeg of groter dan ' + Math.round(KNOPEN.svg_uit.max_bytes / 1048576) + ' MB' };
        t._svg = buf;
        t.meting.svg_bytes = buf.length;
        try { const na = await comfyStats(); t.meting.vram_vrij_na_mib = na.vram_vrij_mib; t.meting.ram_vrij_na_mib = na.ram_vrij_mib; } catch (e) {}
        return { ok: true };
      }
      if (tekstModus) {
        // wv3044: de tekst alleen in het geheugen van de taak (t._tekst → geheugenAf → imagine.js); nooit in een log, audit of bestand
        const tx = typeof ev0.tekst === 'string' ? schoon(ev0.tekst, KNOPEN.tekst_max).trim() : '';
        if (!tx) return { fout: 'ComfyUI gaf geen tekst terug' };
        t._tekst = tx;
        try { const na = await comfyStats(); t.meting.vram_vrij_na_mib = na.vram_vrij_mib; t.meting.ram_vrij_na_mib = na.ram_vrij_mib; } catch (e) {}
        return { ok: true };
      }
      // uitvoer via /view (type temp: Preview); niets blijft in ComfyUI's uitvoermap. wv2983: bij websocket-uitvoer de ontvangen beelden
      let i = 0, uitFout = null;
      const bronnen = wsModus ? [{ ws: true }] : Object.keys(hist.outputs).map(function (nid) { return hist.outputs[nid]; });
      for (const o of bronnen) {
        const lijst = o.ws ? wsBeelden : [].concat(o.images || [], o.audio || []);
        for (const b of lijst) {
          if (i >= 8) break;
          let buf, ext;
          if (o.ws) { buf = b; ext = 'png'; }
          else {
            if (!b || typeof b.filename !== 'string' || !/^[A-Za-z0-9_.\- ()]{1,200}$/.test(b.filename)) continue;
            const q = 'filename=' + encodeURIComponent(b.filename) + '&subfolder=' + encodeURIComponent(String(b.subfolder || '')) + '&type=' + encodeURIComponent(String(b.type || 'temp'));
            const rr = await comfyGet('/view?' + q, 60000);
            buf = await leesMax(rr, t.beeld ? BEELD.uit_lees_max : GRENS.bestand_max);
            if (!buf) continue;
            ext = ((/\.([a-z0-9]{2,5})$/i.exec(b.filename) || [])[1] || 'png').toLowerCase();
          }
          if (!o.audio && t.geheugen) {   // wv2990: ook tekst naar beeld (geen t.beeld)
            // wv2984: zelfde toets via de pijp, resultaat alleen in het geheugen
            const soort = beeldSoort(buf);
            if (!soort) { uitFout = 'ComfyUI gaf iets terug dat geen jpg, png of webp is'; continue; }
            const r = await beeldPijp(['pijp-uit', String(BEELD.max_mp_uit), String(BEELD.jpg_boven)], buf);
            if (!r.ok) { uitFout = 'resultaat geweigerd: ' + r.reden; continue; }
            i++;
            t._uit.push({ bytes: r.omgezet && r.bytes ? r.bytes : buf, breed: r.breed, hoog: r.hoog, ext: r.omgezet && r.bytes ? 'jpg' : soort });
            t.meting.uit_breed = r.breed; t.meting.uit_hoog = r.hoog;
            continue;
          }
          if (t.beeld && !o.audio) {
            // wv2482: resultaat toetsen (≤ 16 MP, leesbaar) en boven 10 MB als JPEG 92; naam na-<n> naast voor.<ext>
            const soort = beeldSoort(buf);
            if (!soort) { uitFout = 'ComfyUI gaf iets terug dat geen jpg, png of webp is'; continue; }
            const tmp = path.join(out, '.uit-' + (i + 1) + '.' + soort), jpg = path.join(out, '.uit-' + (i + 1) + '.jpg');
            fs.writeFileSync(tmp, buf, { mode: 0o600 });
            const r = await beeldPy(['uit', tmp, jpg, String(BEELD.max_mp_uit), String(BEELD.jpg_boven)]);
            if (!r.ok) { fs.rmSync(tmp, { force: true }); fs.rmSync(jpg, { force: true }); uitFout = 'resultaat geweigerd: ' + r.reden; continue; }
            i++;
            if (r.omgezet) { fs.rmSync(tmp, { force: true }); fs.renameSync(jpg, path.join(out, 'na-' + i + '.jpg')); }
            else fs.renameSync(tmp, path.join(out, 'na-' + i + '.' + soort));
            t.meting.uit_breed = r.breed; t.meting.uit_hoog = r.hoog;
            continue;
          }
          i++;
          fs.writeFileSync(path.join(out, (o.audio ? 'geluid-' : 'beeld-') + i + '.' + ext), buf, { mode: 0o600 });
        }
      }
      if (!i) return { fout: uitFout || 'ComfyUI gaf geen beeld of geluid terug' };
      try { const na = await comfyStats(); t.meting.vram_vrij_na_mib = na.vram_vrij_mib; t.meting.ram_vrij_na_mib = na.ram_vrij_mib; } catch (e) {}
      return { ok: true };
    } finally {
      sluit();
      if (wachter) { wachter.aan = false; if (t.meting && wachter.min_mib != null) t.meting.ram_vrij_min_mib = wachter.min_mib; }
      wsBeelden.length = 0;
      Object.keys(perPid).forEach(function (k) { perPid[k].tekst = null; });   // wv3044
      // wv2983: onze regel uit ComfyUI's geschiedenis (daar staat de opdrachttekst en bij Preview de verwijzing naar het resultaat).
      // Nu wissen en natellen; staat hij er nog (stop of time-out: de regel komt pas ná afloop), dan wist vrijRonde hem later.
      // wv3044: bij tekstuitvoer staat de gemaakte tekst in die regel; gemeten 14-11 (echte ComfyUI 0.44): na execution_success staat de
      // prompt nog even in de rij, dus de eerste poging faalt bijna altijd. Daarom hier hooguit 15 s opnieuw (elke 250 ms) vóór de minuutronde.
      if (pid && (tekstModus || vid || svgModus)) { for (let i = 0; i < 60; i++) { if (await histWisNu(pid)) break; await wacht(250); } }   // wv4637: ook het SVG-bestand meteen leeg   // wv3266: ook de bewegingsopdracht
      else if (pid && videoUit) { for (let i = 0; i < 60; i++) { if (await histWisNu(pid)) break; await wacht(250); } }   // wv4651: het betaalde filmpje meteen 0 bytes
      if (pid) await histWis(pid);
    }
  }
  // ── wv3266: geheugenwacht en mp4 (zie VIDEO bovenaan) ──
  // Elke T.ramWacht ms /system_stats; ram_free onder VIDEO.ram_wacht_bytes = te_vol en de pollende lus wakker maken. Eigen slaap (niet wacht(),
  // dat zet ctl.wek voor de hoofdlus).
  function ramWachter(ctl) {
    const w = { aan: true, te_vol: false, min_mib: null, n: 0 };
    (async function () {
      while (w.aan) {
        try {
          const j = await (await comfyGet('/system_stats')).json();
          const vrij = Number(j && j.system && j.system.ram_free);
          if (w.aan && isFinite(vrij) && vrij >= 0) {   // review Codex ZOU 2: ook 0 telt (en breekt af)
            w.n++;
            const mib = Math.round(vrij / 1048576);
            w.min_mib = w.min_mib == null ? mib : Math.min(w.min_mib, mib);
            if (vrij < VIDEO.ram_wacht_bytes) { w.te_vol = true; w.aan = false; try { if (ctl.wek) ctl.wek(); } catch (e) {} break; }
          }
        } catch (e) { /* volgende meting */ }
        await new Promise(function (r) { setTimeout(r, T.ramWacht); });
      }
    })().catch(function () {});
    return w;
  }
  // PNG-beelden → mp4 (H.264, yuv420p, crf 20, zonder geluid, faststart, zonder metadata). Invoer via stdin; uitvoer kort in de werkmap (mp4 met
  // faststart vraagt een bestand), meteen gelezen en weg. → { bytes, duur_s } of { fout }
  function maakMp4(beelden, fps, ctl) {
    return new Promise(function (klaar) {
      try { if (!fs.statSync(FFMPEG).isFile()) return klaar({ fout: 'geen ffmpeg op de pod' }); } catch (e) { return klaar({ fout: 'geen ffmpeg op de pod' }); }
      mkdir(WERK);
      const uit = path.join(WERK, 'video-' + hex16() + '.mp4');
      const t0 = klok();
      let k, af = false, err = '', tm = null, stopTik = null;   // vooraf: eind() kan al vóór de spawn nodig zijn
      const eind = function (r) {
        if (af) return; af = true; clearTimeout(tm); clearInterval(stopTik);
        let bytes = null;
        if (!r) { try { bytes = fs.readFileSync(uit); } catch (e) { bytes = null; } }
        try { fs.rmSync(uit, { force: true }); } catch (e) {}
        if (r) return klaar(r);
        if (!bytes || bytes.length < 32 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') return klaar({ fout: 'ffmpeg maakte geen leesbaar filmpje' });
        klaar({ bytes: bytes, duur_s: Math.round((klok() - t0) / 100) / 10 });
      };
      const args = ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(fps), '-i', 'pipe:0',
        '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(VIDEO.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        '-map_metadata', '-1', '-threads', '2', '-y', uit];
      try { k = spawn(FFMPEG, args, { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['pipe', 'ignore', 'pipe'] }); }
      catch (e) { return eind({ fout: 'ffmpeg start niet' }); }
      tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'ffmpeg deed er langer over dan ' + Math.round(VIDEO.ffmpeg_ms / 1000) + ' s' }); }, VIDEO.ffmpeg_ms);
      // review Codex ZOU 1: Stop werkt ook tijdens het encoderen (niet pas na de tijdgrens)
      stopTik = setInterval(function () { if (ctl && ctl.gestopt && !af) { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'gestopt' }); } }, 250);
      k.stderr.on('data', function (b) { if (err.length < 600) err += b; });
      k.stdin.on('error', function () {});
      k.on('error', function () { eind({ fout: 'ffmpeg start niet' }); });
      k.on('close', function (code) {
        if (af) { try { fs.rmSync(uit, { force: true }); } catch (e) {} return; }   // na Stop of tijdgrens: wat ffmpeg nog schreef, ook weg
        if (code !== 0) return eind({ fout: 'ffmpeg faalde (code ' + code + '): ' + foutTekst(err.split('\n')[0] || '') });
        eind(null);
      });
      (async function () {
        for (const b of beelden) {
          if (af || (ctl && ctl.gestopt)) break;
          if (!k.stdin.write(b)) await new Promise(function (r) {   // één paar luisteraars per wachtmoment, daarna weer weg (anders stapelen ze op)
            const door = function () { k.stdin.removeListener('drain', door); k.removeListener('close', door); r(); };
            k.stdin.once('drain', door); k.once('close', door);
          });
        }
        try { k.stdin.end(); } catch (e) {}
      })().catch(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'ffmpeg kreeg de beelden niet' }); });
    });
  }
  // Eerst de rij: zolang onze prompt daar staat, is zijn regel er nog niet (ComfyUI schrijft hem bij het afronden, onder dezelfde slot
  // als het uit de rij halen). Pas als hij niet meer in de rij staat, wissen en natellen.
  // wv4637: eerst elk SVG-bestand uit onze map in die regel leeg overschrijven; lukt dat niet, dan de regel laten staan (volgende ronde
  // opnieuw), anders weten we de bestandsnaam niet meer
  async function histWisNu(pid) {
    try {
      const q = await comfyRij();
      if (q.lopend.concat(q.wacht).some(function (x) { return Array.isArray(x) && String(x[1]) === pid; })) return false;
      const h0 = await (await comfyGet('/history/' + encodeURIComponent(pid))).json();
      const outs = h0 && Object.hasOwn(h0, pid) && h0[pid] && h0[pid].outputs;
      if (outs && typeof outs === 'object') {
        for (const nid of Object.keys(outs)) {
          const b = svgBestand(outs[nid]) || videoBestand(outs[nid]);   // wv4651: ook het betaalde filmpje
          if (b && !(await svgLeeg(b))) return false;
        }
      }
      const r = await comfyPost('/history', { delete: [pid] });
      if (!r.ok) return false;
      const h = await (await comfyGet('/history/' + encodeURIComponent(pid))).json();
      return !h || !Object.hasOwn(h, pid);
    } catch (e) { return false; }
  }
  // wv4637: { filename, subfolder } van een SVG-bestand in onze map (uitvoer van SaveSVGNode), of null
  function svgBestand(o) {
    const l = o && Array.isArray(o.images) ? o.images : null;
    const b = l && l.length === 1 ? l[0] : null;
    if (!b || typeof b.filename !== 'string' || !/^[A-Za-z0-9_.\-]{1,120}\.svg$/.test(b.filename) || b.filename.indexOf('..') >= 0) return null;
    if (String(b.subfolder || '') !== KNOPEN.svg_uit.map || String(b.type || '') !== 'output') return null;
    return { filename: b.filename, subfolder: KNOPEN.svg_uit.map };
  }
  // wv4651: { filename, subfolder } van een filmpje in de map van de betaalde video-uitvoer, of null
  function videoBestand(o) {
    const l = o && Array.isArray(o.images) ? o.images : null;
    const b = l && l.length === 1 ? l[0] : null;
    if (!b || typeof b.filename !== 'string' || !/^[A-Za-z0-9_.\-]{1,120}\.mp4$/.test(b.filename) || b.filename.indexOf('..') >= 0) return null;
    if (String(b.subfolder || '') !== BETAALD.video_uit.map || String(b.type || '') !== 'output') return null;
    return { filename: b.filename, subfolder: BETAALD.video_uit.map, video: true };
  }
  async function svgLeeg(b) {
    try {
      const fd = new FormData();
      // wv4651: een filmpje wordt 0 bytes (gemeten 7-12: /upload/image neemt elk bestand, overwrite)
      fd.append('image', b.video ? new Blob([Buffer.alloc(0)], { type: 'video/mp4' }) : new Blob([KNOPEN.svg_uit.leeg], { type: 'image/svg+xml' }), b.filename);
      fd.append('type', 'output'); fd.append('subfolder', b.subfolder); fd.append('overwrite', 'true');
      const r = await doeFetch(COMFY + '/upload/image', { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(function () { return null; });
      return r.ok && !!j && j.name === b.filename && String(j.subfolder || '') === b.subfolder && j.type === 'output';
    } catch (e) { return false; }
  }
  async function histWis(pid) {
    const weg = await histWisNu(pid);
    if (weg && st.merk.pids.indexOf(pid) >= 0) merkWeg(pid);   // wv2984
    if (!weg && !st.histWis.some(function (x) { return x.pid === pid; })) st.histWis.push({ pid: pid, sinds: klok() });
    if (st.histWis.length > 50) st.histWis.splice(0, st.histWis.length - 50);
    return weg;
  }
  // vrijRonde: regels die bij het afronden nog niet weg konden. Alleen wissen als de taak niet meer in de rij staat (een lopende taak
  // komt pas ná afloop in de geschiedenis); na 2 uur opgeven met een logregel.
  async function histRonde() {
    if (!st.histWis.length || st.bezig) return;
    for (const x of st.histWis.slice()) {
      const weg = await histWisNu(x.pid);
      if (weg || klok() - x.sinds > 2 * 3600 * 1000) {
        st.histWis = st.histWis.filter(function (y) { return y !== x; });
        if (!weg) log('studio comfy-geschiedenis: een regel bleef 2 uur staan; opgegeven');
      }
    }
  }
  // Onderbreken alleen als ComFyUI NU onze eigen prompt draait; staat hij nog in de rij, dan alleen die uit de rij halen (Fable M3).
  async function comfyEigenStop(pid) {
    try {
      const q = await comfyRij();
      const loopt = q.lopend.some(function (x) { return Array.isArray(x) && String(x[1]) === pid; });
      if (loopt) await comfyPost('/interrupt', { prompt_id: pid });
      else if (q.wacht.some(function (x) { return Array.isArray(x) && String(x[1]) === pid; })) await comfyPost('/queue', { delete: [pid] });
    } catch (e) { fout('studio-comfy-stop', e); }
  }
  // ── wv2984: incognito-merk en naloop op ComfyUI (zie de kop) ──
  // Merk = { pids: [prompt-id's van geheime taken waarvan de geschiedenisregel nog niet aantoonbaar weg is], free: /free nog nodig }.
  // Alleen in het bestand als er iets in staat; leeg = bestand weg. Schrijven atomair (0600); een schrijffout = false (dan niets indienen).
  function merkSchrijf() {
    if (!MERK) return false;
    try {
      if (!st.merk.pids.length && !st.merk.free) { fs.rmSync(MERK, { force: true }); return true; }
      mkdir(path.dirname(MERK));
      const tmp = MERK + '.nieuw.' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify({ pids: st.merk.pids, free: st.merk.free }) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, MERK);
      return true;
    } catch (e) { fout('imagine-incognito', new Error('merk schrijven mislukt')); return false; }
  }
  function merkErbij(pid) {
    if (st.merk.pids.indexOf(pid) < 0) st.merk.pids.push(pid);
    const vorigFree = st.merk.free;
    st.merk.free = true;
    if (merkSchrijf()) return true;
    st.merk.pids = st.merk.pids.filter(function (x) { return x !== pid; }); st.merk.free = vorigFree;
    return false;
  }
  function merkStart() {
    if (st.merk.free) return merkSchrijf() || fs.existsSync(MERK);
    st.merk.free = true;
    if (merkSchrijf()) return true;
    st.merk.free = false;
    return false;
  }
  function merkWeg(pid) { st.merk.pids = st.merk.pids.filter(function (x) { return x !== pid; }); merkSchrijf(); }
  (function merkLaad() {
    if (!MERK) return;
    try {
      const j = JSON.parse(fs.readFileSync(MERK, 'utf8'));
      const pids = Array.isArray(j.pids) ? j.pids.filter(function (x) { return typeof x === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(x); }).slice(0, 200) : [];
      st.merk = { pids: pids, free: true };
      st.herstartMerk = true;   // er liep een incognitosessie toen de pod stopte
    } catch (e) { if (e && e.code !== 'ENOENT') { st.merk = { pids: [], free: true }; st.herstartMerk = true; } }
    if (st.herstartMerk) { st.blok = true; st.freeVraag = true; }
  })();
  const NOG_TE_WISSEN = 'incognito wacht nog tot een vorige sessie op de beeldserver gewist is; probeer het zo opnieuw';
  // prompt-id van de geheime taak die NU loopt (die mag in het merk staan zonder dat er iets 'nog te wissen' is)
  function lopendPid() { const t = st.bezig && st.bezig.geheim ? vindTaak(st.bezig.id) : null; return t && t.meting ? t.meting.prompt_id || null : null; }
  // nog te wissen = een geheime regel die niet bij de lopende taak hoort, of een gevraagde /free die nog niet lukte, of de blokkade
  // na een herstart of een mislukt wissen. Blokkeren van nieuwe incognitotaken alleen op st.blok (anders blokkeert elke taak de volgende).
  function nogTeWissen() {
    if (!MERK) return false;
    const lp = lopendPid();
    return st.blok || st.merk.pids.some(function (p) { return p !== lp; }) || (st.freeVraag && st.merk.free);
  }
  // Naloop: invoer 1×1, per prompt-id uit het merk de geschiedenisregel weg (staat hij nog in de rij: eerst stoppen, later opnieuw),
  // /free alleen als ComfyUI niets te doen heeft en de pod niets laat lopen. Geeft het gemeten lijstje terug.
  async function geheimNaloop(vraagFree) {
    if (vraagFree && st.merk.free) st.freeVraag = true;
    if (st.naloopBezig) return st.naloopBezig;
    st.naloopBezig = (async function () {
      const stappen = [];
      // review ontwerp MOET 4: invoer en /free alleen met het slot van de motor (st.bezig): geen taak kan intussen uploaden of indienen
      const slot = !st.bezig;
      if (slot) st.bezig = { id: '_naloop', ctl: { gestopt: false }, naloop: true };
      try {
      // 1. invoer op de beeldserver
      if (slot && fs.existsSync(VUIL)) { if (await comfyLeeg()) zetVuil(false); }
      stappen.push(Object.assign({ stap: 'invoer', ok: !fs.existsSync(VUIL) }, !slot && fs.existsSync(VUIL) ? { wacht: true } : {}));
      // 2. geschiedenis
      let q = null;
      try { q = await comfyRij(); } catch (e) { q = null; }
      let weg = 0;
      const lp = lopendPid();
      for (const pid of st.merk.pids.slice()) {
        if (!q) break;
        if (pid === lp) continue;   // de lopende taak ruimt zijn eigen regel op
        const inRij = q.lopend.concat(q.wacht).some(function (x) { return Array.isArray(x) && String(x[1]) === pid; });
        if (inRij) { if (!(st.bezig && st.bezig.geheim)) await comfyEigenStop(pid); continue; }
        if (await histWisNu(pid)) { merkWeg(pid); weg++; }
      }
      stappen.push({ stap: 'geschiedenis', ok: !!q && !st.merk.pids.some(function (p) { return p !== lp; }), n: weg });
      // 3. werkgeheugen van ComfyUI (gewichten én de uitvoercache), alleen op verzoek (wissen, verlopen, herstart)
      if (slot && st.freeVraag && st.merk.free && !st.merk.pids.length) {
        try {
          const q2 = await comfyRij();
          if (!q2.lopend.length && !q2.wacht.length) {
            const fr = await comfyPost('/free', { unload_models: true, free_memory: true });
            if (fr.ok) { st.merk.free = false; st.freeVraag = false; st.comfyFreeGedaan = true; merkSchrijf(); }
          }
        } catch (e) { /* volgende ronde */ }
      }
      stappen.push(Object.assign({ stap: 'geheugen', ok: !(st.freeVraag && st.merk.free) }, !slot && st.freeVraag && st.merk.free ? { wacht: true } : {}));   // review Fable ZOU 1
      } finally { if (slot) { st.bezig = null; setImmediate(volgende); } }
      const schoon = stappen.every(function (x) { return x.ok; });
      if (schoon) st.blok = false;
      return { stappen: stappen, schoon: schoon };
    })();
    try { return await st.naloopBezig; } finally { st.naloopBezig = null; }
  }
  // Alles wissen (Imagine, één apparaat): eigen wachtende geheime taken uit de rij, de lopende stoppen en hooguit 30 s wachten, dan de naloop.
  async function geheimWis(apparaat) {
    const eigen = function (t) { return t.geheim && t.apparaat === String(apparaat); };
    let gestopt = 0;
    st.geheugen.filter(function (t) { return eigen(t) && t.status === 'wacht'; }).forEach(function (t) { stopGeheugen(t.id); gestopt++; });
    const loopt = st.geheugen.find(function (t) { return eigen(t) && t.status === 'bezig'; });
    if (loopt) { stopGeheugen(loopt.id); gestopt++; }
    const tot = klok() + 30000;
    while (st.geheugen.some(eigen) && klok() < tot) await wacht(100);
    const r = await geheimNaloop(true);
    r.stappen.unshift({ stap: 'taken', ok: !st.geheugen.some(eigen), n: gestopt });
    r.schoon = r.stappen.every(function (x) { return x.ok; });
    if (!r.schoon) st.blok = true;   // tot de minuutronde het alsnog schoon krijgt: geen nieuwe incognitotaken
    return r;
  }

  // GPU teruggeven (§ 5.3 stap 8): 10 min na de laatste Studio-taak in ComfyUI, alleen bij een lege rij, één keer.
  // wv5167: levensteken van de beeldmaker. Na een bijwerking in de Olares Market start het ComfyUI-proces niet vanzelf (gemeten 25-11 en 25-12)
  // en niemand merkte het. Elke 10 min: antwoordt /system_stats echt als ComfyUI, dan een hartslag "comfyui"; blijft die 30 min uit, dan zet
  // AI - Stiltewachter (rij hartslag-comfyui, elk uur) één regel in Meldingen. Een uitgezette ComfyUI geeft 503, dus geen stempel.
  async function comfyLeeft() {
    if (typeof deps.hartslag !== 'function' || !deps.primair() || klok() - (st.comfyHartslag || 0) < COMFY_HARTSLAG_MS) return;
    let j;
    try { j = await (await comfyGet('/system_stats')).json(); } catch (e) { return; }   // uit of onbereikbaar: volgende minuut opnieuw
    if (!j || !j.system || !j.system.comfyui_version) return;
    try { await deps.hartslag(); st.comfyHartslag = klok(); } catch (e) { fout('studio-hartslag', e); st.comfyHartslag = klok() - COMFY_HARTSLAG_MS + 5 * 60 * 1000; }
  }
  async function vrijRonde() {
    comfyLeeft().catch(function () {});   // wv5167
    try { splatRonde(); } catch (e) { fout('studio-splat-ronde', e); }   // wv3272
    // wv2482: staat er nog een foto in ComfyUI (1×1 mislukt of pod herstart midden in een taak), dan eerst die leegmaken
    if (!st.bezig && fs.existsSync(VUIL)) { if (await comfyLeeg()) { zetVuil(false); log('studio comfy-invoer alsnog leeggemaakt'); } }
    await histRonde().catch(function () {});   // wv2983
    if (nogTeWissen()) await geheimNaloop().catch(function () {});   // wv2984
    if (st.comfyFreeGedaan || st.bezig || klok() - st.comfyLaatst < COMFY_FREE_NA_MS) return;
    try {
      const q = await comfyRij();
      if (q.lopend.length || q.wacht.length) return;
      const fr = await comfyPost('/free', { unload_models: true, free_memory: true });
      if (!fr.ok) return;   // wv2984 (review Fable ZOU 2): een mislukte /free telt niet als gedaan
      st.comfyFreeGedaan = true;
      log('studio comfy /free na ' + Math.round((klok() - st.comfyLaatst) / 60000) + ' min rust');
    } catch (e) { if (!(e && e.uit)) fout('studio-free', e); else st.comfyFreeGedaan = true; }
  }
  function wacht(ms, ctl) {
    return new Promise(function (r) {
      const tm = setTimeout(r, ms);
      if (ctl) ctl.wek = function () { clearTimeout(tm); r(); };
    });
  }

  // ── wv3272: motor splat (Foto's → 3D; zie de kop en studio-splat.js) ──
  function splatReden() {
    if (!SP) return 'de 3D-onderdelen ontbreken in deze versie van de pod';
    if (st.splatHangt) return st.splatHangt.lang ? 'de 3D-app reageert niet meer op een stop; de machinekamer kijkt ernaar' : 'de 3D-app is nog bezig met stoppen van de vorige taak';
    const h = splatLib().leesHartslag(SP, klok());
    return h.vers ? null : 'de 3D-app staat uit';
  }
  // Heel album: alleen beelden (geen video's), op opnametijd, gelijkmatig hooguit 32. → { ids, in_album } of { status, fout }
  async function splatAlbum(albumId) {
    const im = immichClient();
    if (!im || typeof im.albumFotos !== 'function') return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    let l;
    try { l = await im.albumFotos(albumId, IMMICH.fotos_max); }
    catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return { status: 404, fout: 'dit album bestaat niet (meer)' }; return immichNiet(e); }
    const beelden = (Array.isArray(l) ? l : []).filter(function (x) { return x && x.beeld === true && UUID_RE.test(String(x.id)); })
      .map(function (x, i) { return { id: x.id, k: String(x.dag || '') + ' ' + String(x.tijd || ''), i: i }; })
      .sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i; });   // opnametijd; gelijk = volgorde van Immich
    if (beelden.length < SP.fotos_min) return { status: 409, fout: 'dit album heeft minder dan ' + SP.fotos_min + ' foto\'s (video\'s tellen niet)' };
    const k = Math.min(SP.fotos_max, beelden.length), ids = [];
    for (let j = 0; j < k; j++) ids.push(beelden[k === 1 ? 0 : Math.round(j * (beelden.length - 1) / (k - 1))].id);
    return { ids: Array.from(new Set(ids)), in_album: beelden.length };
  }
  // ── wv4185: Film → 3D ──
  // Bij Maak: is het een filmpje van Davids eigen Immich, niet in de prullenbak, en (als Immich de duur kent) 3 s tot 3 min?
  async function splatFilmToets(id) {
    const im = immichClient();
    if (!im || typeof im.videoNaarBestand !== 'function') return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    let info;
    try { info = await im.fotoInfo(id); } catch (e) { return immichNiet(e); }
    if (!info) return { status: 404, fout: 'dit filmpje staat niet (meer) in Immich' };
    if (info.beeld) return { status: 415, fout: 'dit is een foto; kies een filmpje (of kies foto\'s)' };
    if (info.prullenbak) return { status: 409, fout: 'dit filmpje ligt in de prullenbak van Immich' };
    // review Codex MOET 1: alleen Davids eigen filmpjes (niet een gedeeld filmpje van een ander in een gedeeld album)
    let mijn = null;
    try { mijn = typeof im.mijnId === 'function' ? await im.mijnId() : null; } catch (e) { return immichNiet(e); }
    if (!mijn || info.eigenaar !== mijn) return { status: 403, fout: 'dit filmpje is niet van jou (gedeeld door iemand anders); kies een eigen filmpje' };
    const d = Number(info.duur) || null;
    if (d && d < FILM.min_s) return { status: 409, fout: 'dit filmpje is korter dan ' + FILM.min_s + ' seconden; loop langzaam rond, ± 20 seconden' };
    if (d && d > FILM.max_s) return { status: 409, fout: 'dit filmpje is langer dan ' + Math.round(FILM.max_s / 60) + ' minuten; neem er een van ± 20 seconden' };
    return { duur: d };
  }
  // Nieuwste filmpjes van de eigen tijdlijn (kiezer "Kies een filmpje"); → { fotos: [{ id, ratio, dag, duur }] }
  async function immichFilmpjes() {
    const im = immichClient();
    if (!im || typeof im.nieuwsteFotos !== 'function') return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    try { const l = await im.nieuwsteFotos(IMMICH.nieuwste, true); return { status: 200, fotos: l.map(function (x) { return { id: x.id, ratio: x.ratio, dag: x.dag, duur: x.duur }; }) }; }
    catch (e) { return immichNiet(e); }
  }
  // De filmpjes in een album (zelfde lijst als de foto's, alleen de video's)
  async function immichAlbumFilmpjes(albumId) {
    if (!UUID_RE.test(String(albumId || ''))) return { status: 400, fout: 'onbekend album' };
    const im = immichClient();
    if (!im) return { status: 409, fout: 'Immich is hier niet gekoppeld' };
    try { const l = await im.albumFotos(albumId, IMMICH.fotos_max); return { status: 200, fotos: l.filter(function (x) { return x.beeld === false; }).map(function (x) { return { id: x.id, ratio: x.ratio, dag: x.dag, duur: x.duur }; }) }; }
    catch (e) { if (e && e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return { status: 404, fout: 'dit album bestaat niet (meer)' }; return immichNiet(e); }
  }
  // ffmpeg los draaien met tijdgrens en Stop; → { code, err } of { fout }
  function ffmpegDraai(args, ms, ctl) {
    return new Promise(function (klaar) {
      try { if (!fs.statSync(FFMPEG).isFile()) return klaar({ fout: 'geen ffmpeg op de pod' }); } catch (e) { return klaar({ fout: 'geen ffmpeg op de pod' }); }
      let k, af = false, err = '', tm = null, stopTik = null;
      const eind = function (r) { if (af) return; af = true; clearTimeout(tm); clearInterval(stopTik); klaar(r); };
      try { k = spawn('nice', ['-n', '10', FFMPEG].concat(args), { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['ignore', 'ignore', 'pipe'] }); }
      catch (e) { return eind({ fout: 'ffmpeg start niet' }); }
      tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'ffmpeg deed er langer over dan ' + Math.round(ms / 1000) + ' s' }); }, ms);
      stopTik = setInterval(function () { if (ctl && ctl.gestopt && !af) { try { k.kill('SIGKILL'); } catch (e) {} eind({ fout: 'gestopt' }); } }, 250);
      k.stderr.on('data', function (b) { if (err.length < 4000) err += b; });
      k.on('error', function () { eind({ fout: 'ffmpeg start niet' }); });
      k.on('close', function (code) { eind({ code: code, err: err }); });
    });
  }
  async function filmBeeldjes(id, werk, ruwIn, ctl, t) {
    const im = immichClient();
    if (!im || typeof im.videoNaarBestand !== 'function') return { fout: 'Immich is hier niet gekoppeld' };
    let info;
    try { info = await im.fotoInfo(id); } catch (e) { return { fout: 'Immich is nu niet bereikbaar' }; }
    if (!info || info.beeld || info.prullenbak) return { fout: 'het filmpje staat niet (meer) in Immich' };
    let mijn = null;
    try { mijn = typeof im.mijnId === 'function' ? await im.mijnId() : null; } catch (e) { mijn = null; }
    if (!mijn || info.eigenaar !== mijn) return { fout: 'het filmpje is niet (meer) van jou in Immich' };   // review Codex MOET 1
    const filmPad = path.join(werk, 'film'), kand = path.join(werk, 'kand');
    const weg = function () { try { fs.rmSync(filmPad, { force: true }); } catch (e) {} try { fs.rmSync(kand, { recursive: true, force: true }); } catch (e) {} };
    const t0 = klok();
    try { await im.videoNaarBestand(id, filmPad, FILM.bytes_max, FILM.haal_ms); }
    catch (e) { weg(); return { fout: e && e.code === 'GROOT' ? 'het filmpje is groter dan ' + Math.round(FILM.bytes_max / 1024 ** 3) + ' GB' : e && e.code === 'SOORT' ? 'Immich gaf geen filmpje terug' : 'het filmpje ophalen uit Immich mislukte' }; }
    if (ctl.gestopt) { weg(); return { fout: 'gestopt' }; }
    // duur uit de kop (ffmpeg -i zonder uitvoer eindigt met code 1; de regel Duration staat dan wel in stderr)
    const inv = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', FILM.formaten, '-i', filmPad];
    const kop = await ffmpegDraai(inv, 60000, ctl);
    if (kop.fout) { weg(); return { fout: kop.fout }; }
    const m = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(kop.err || '');
    const duur = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
    if (!isFinite(duur) || duur <= 0) { weg(); return { fout: 'dit filmpje kan de pod niet lezen' }; }
    if (duur < FILM.min_s) { weg(); return { fout: 'het filmpje is korter dan ' + FILM.min_s + ' seconden' }; }
    if (duur > FILM.max_s + 1) { weg(); return { fout: 'het filmpje is langer dan ' + Math.round(FILM.max_s / 60) + ' minuten' }; }
    const fps = Math.max(0.5, Math.min(FILM.fps_max, FILM.kandidaten / duur));
    t.fase = 'beeldjes uit het filmpje halen';
    fs.mkdirSync(kand, { mode: 0o700 });
    const z = FILM.zijde;
    const r = await ffmpegDraai(inv.concat(['-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
      '-vf', 'fps=' + fps.toFixed(4) + ",scale='if(gte(iw,ih),min(" + z + ",iw),-2)':'if(gte(iw,ih),-2,min(" + z + ",ih))'",
      '-frames:v', String(FILM.kandidaten_max), '-q:v', '2', '-threads', '2', '-f', 'image2', path.join(kand, '%04d.jpg')]), FILM.ffmpeg_ms, ctl);
    try { fs.rmSync(filmPad, { force: true }); } catch (e) {}
    if (r.fout || r.code !== 0) { weg(); return { fout: r.fout || 'ffmpeg kon het filmpje niet lezen (code ' + r.code + ')' }; }
    if (ctl.gestopt) { weg(); return { fout: 'gestopt' }; }
    t.fase = 'de scherpste beeldjes kiezen';
    const pk = await beeldPy(['video-kies', kand, ruwIn, String(SP.fotos_max)], SP.voor_ms);
    weg();
    if (!pk.ok) return { fout: 'beeldjes geweigerd: ' + pk.reden };
    log('studio splat taak=' + t.id + ' film_s=' + Math.round(duur * 10) / 10 + ' kandidaten=' + pk.kandidaten + ' gekozen=' + pk.n + ' bewogen=' + pk.bewogen + ' ms=' + (klok() - t0));
    return { duur_s: Math.round(duur * 10) / 10, kandidaten: pk.kandidaten, bewogen: Number(pk.bewogen) || 0, ms_s: Math.round((klok() - t0) / 100) / 10,
      scherpte: { alle: pk.scherpte_alle, gekozen: pk.scherpte_gekozen, laagste: pk.scherpte_laagste } };
  }
  function splatBox(kop, regels) { try { if (typeof deps.box === 'function') deps.box(kop, regels); } catch (e) { fout('studio-splat-box', e); } }
  // ── wv4654: gedeelde stukken van motorSplat en motorPanorama (zelfde 3D-app, zelfde taakmap, zelfde poort) ──
  // Poort: hartslag van de app, ComfyUI-rij leeg en genoeg vrij videogeheugen (zelfde wacht als ComfyUI-flows). → null (door) of { fout }
  async function splatPoort(t, f, L, ctl) {
    const tot = klok() + T.wachtMax;
    let voor;
    for (;;) {
      if (ctl.gestopt) return { fout: 'gestopt' };
      const h = L.leesHartslag(SP, klok());
      if (!h.vers) return { fout: 'de 3D-app staat uit (geen hartslag); er is niets klaargezet' };
      let q;
      try { q = await comfyRij(); voor = await comfyStats(); } catch (e) { return { fout: 'videogeheugen niet te meten (ComfyUI): ' + foutTekst(e.message) + '; er is niets klaargezet' }; }
      if (!h.bezig && !q.lopend.length && !q.wacht.length && voor.vram_vrij_mib >= f.gpu_mib_schatting) break;
      if (klok() > tot) return { fout: 'de videokaart bleef ' + Math.round(T.wachtMax / 60000) + ' min bezet; niets klaargezet' };
      t.fase = h.bezig ? 'wacht: de 3D-app rekent nog iets anders' : q.lopend.length || q.wacht.length ? 'wacht: ComfyUI is bezig met iets anders'
        : 'wacht: te weinig vrij videogeheugen (' + voor.vram_vrij_mib + ' MiB)';
      await wacht(T.wachtStap, ctl);
    }
    t.meting = { vram_vrij_voor_mib: voor.vram_vrij_mib };
    return null;
  }
  // Foto's ophalen (Immich, of beeldjes uit een filmpje) en klaarzetten (studio-beeld.py splat-voor: rechtop, ≤ 1600 px, zonder metadata).
  // out = map voor Bestanden (dan gaat voorbeeld.jpg daarheen) of null (voorbeeld weg). → { fotos: [{ naam, bytes }], maten, klaarMap } of { fout }
  async function splatFotosKlaar(t, ids, film, ctl, out) {
    const werk = path.join(WERK, t.id), ruwIn = path.join(werk, 'ruw'), klaarMap = path.join(werk, 'fotos');
    mkdir(ruwIn); mkdir(klaarMap);
    t.fase = 'foto\'s ophalen uit Immich'; t.procent = 0;
    let mis = 0, voorbeeldNoot = 0;
    if (film) {
      // wv4185: filmpje → beeldjes (ffmpeg) → per stuk het scherpste (video-kies) → ruwIn/01.jpg …; daarna als bij foto's
      t.fase = 'filmpje ophalen uit Immich';
      const fb = await filmBeeldjes(film, werk, ruwIn, ctl, t);
      if (fb.fout) { try { fs.rmSync(ruwIn, { recursive: true, force: true }); } catch (e) {} return { fout: fb.fout === 'gestopt' ? 'gestopt' : fb.fout + '; er is niets klaargezet' }; }
      Object.assign(t.splat, { film_s: fb.duur_s, kandidaten: fb.kandidaten, scherpte: fb.scherpte, bewogen: fb.bewogen, film_beeldjes_s: fb.ms_s });
      t.procent = 30;
    }
    for (let i = 0; i < ids.length; i++) {
      if (ctl.gestopt) return { fout: 'gestopt' };
      const hi = await immichHaal(ids[i]);
      if (hi.fout) { if (hi.status === 503 || hi.status === 409) return { fout: hi.fout + '; er is niets klaargezet' }; mis++; continue; }
      const soort = beeldSoort(hi.bytes);
      if (!soort || hi.bytes.length > BEELD.max_bytes) { mis++; continue; }
      if (hi.noot) voorbeeldNoot++;
      fs.writeFileSync(path.join(ruwIn, String(i + 1).padStart(2, '0') + '.' + soort), hi.bytes, { mode: 0o600, flag: 'wx' });
      t.procent = Math.round((i + 1) / ids.length * 30);
    }
    t.fase = 'foto\'s klaarzetten (rechtop, zonder metadata)';
    const pv = await beeldPy(['splat-voor', ruwIn, klaarMap], SP.voor_ms);
    try { fs.rmSync(ruwIn, { recursive: true, force: true }); } catch (e) {}
    if (!pv.ok) return { fout: 'foto\'s geweigerd: ' + pv.reden };
    t.splat.fotos = pv.n;
    const over = mis + (Number(pv.overgeslagen) || 0);
    if (over) t.splat.overgeslagen = over;
    if (voorbeeldNoot) t.noot = voorbeeldNoot + ' foto(\'s) uit Immich waren geen jpg/png/webp of groter dan 20 MB: gewerkt met het grote voorbeeldbeeld';
    try { if (out) fs.copyFileSync(path.join(klaarMap, 'voorbeeld.jpg'), path.join(out, 'voorbeeld.jpg')); fs.rmSync(path.join(klaarMap, 'voorbeeld.jpg')); }
    catch (e) { return { fout: 'het voorbeeldplaatje ontbreekt' }; }
    const fotos = fs.readdirSync(klaarMap).filter(function (n) { return /^\d{2}\.jpg$/.test(n); }).sort()
      .map(function (n) { return { naam: n, bytes: fs.readFileSync(path.join(klaarMap, n)) }; });
    const maten = Array.isArray(pv.maten) ? pv.maten.filter(function (m) { return Array.isArray(m) && m.length === 2 && m.every(function (x) { return Number.isInteger(x) && x > 0; }); }) : null;
    return { fotos: fotos, maten: maten, klaarMap: klaarMap, overgeslagen: over };
  }
  // Volgen tot klaar.json of een bevestigde stop, daarna de netwerktoets. o: { grens_ms, rekenen, wat, resultaat, faseRe, meting, netwerk }
  // → { k, s, nt } (klaar.json ok en netwerk schoon; de taakmap staat er nog) of { fout[, noot] } (de taakmap is dan al weg of de rij hangt).
  async function splatVolg(t, naam, L, ctl, o) {
    const start = klok();
    let stopOp = null, grensFout = null, s = null;
    t.fase = 'wacht tot de 3D-app de taak oppakt'; t.procent = null;
    for (;;) {
      await wacht(T.poll, ctl);
      s = L.leesTaakmap(SP, naam);
      if (s.weg) return { fout: 'de taakmap van de 3D-app verdween of klopt niet meer; niets bewaard' };
      if (s.klaar) break;
      if (!stopOp && !s.geclaimd && klok() - start > SP.claim_ms) {
        // niet opgepakt: eerst stop (pakt hij hem toch net, dan rekent hij niet), dan weg
        L.schrijfStop(SP, naam);
        const s2 = L.leesTaakmap(SP, naam);
        if (!s2.geclaimd) { L.wisTaakmap(SP, naam); return { fout: 'de 3D-app pakte de taak niet op binnen ' + Math.round(SP.claim_ms / 60000) + ' min; er is niets gerekend' }; }
        stopOp = klok(); grensFout = 'de 3D-app pakte de taak te laat op';
      }
      if (!stopOp) {
        if (s.geclaimd) t.fase = o.rekenen + (s.stand && typeof s.stand.fase === 'string' && o.faseRe.test(s.stand.fase) ? ': ' + s.stand.fase : '');
        if (ctl.gestopt || klok() - start > o.grens_ms) {
          if (!ctl.gestopt) grensFout = 'de 3D-app deed er langer over dan ' + Math.round(o.grens_ms / 60000) + ' min';
          L.schrijfStop(SP, naam);
          stopOp = klok(); t.fase = 'stoppen';
        }
        continue;
      }
      // stop gevraagd: bevestiging = klaar.json (hierboven) of hartslag bezig:false ná het verzoek
      const hb = L.leesHartslag(SP, klok());
      if (hb.vers && !hb.bezig && hb.tijd_s * 1000 > stopOp) break;
      if (klok() - stopOp > SP.stop_bevestig_ms) {
        st.splatHangt = { taak: t.id, naam: naam, sinds: stopOp, lang: false, box: false };
        log('studio splat taak=' + t.id + ' stop niet bevestigd; rij dicht tot de 3D-app stopt');
        return { fout: (grensFout || 'gestopt') + '; de 3D-app bevestigt de stop nog niet, nieuwe taken wachten tot hij gestopt is', noot: 'gestopt; de 3D-app moet de stop nog bevestigen' };
      }
    }
    // klaar.json of bevestigde stop
    const k = s && s.klaar ? s.klaar : null;
    const hosts = k ? await L.hostAdressen(SP) : [];   // wv4185: adres van de Olares-host per taak (wisselt na een herstart)
    const nt = k ? L.netwerkToets(k, s.meting, hosts, o.netwerk) : null;
    if (k && !hosts.length) log('studio splat taak=' + t.id + ' adres van de Olares-host niet op te zoeken; alleen het cluster telt als binnen');
    if (k) {
      t.meting = Object.assign(t.meting || {}, { rekenen: o.meting(s.meting), loper_duur_s: Number(k.duur_s) || null, loper: schoon(k.loper, 12),
        netwerk: { pogingen: nt.pogingen, sockets: nt.sockets, rekenproces: nt.rekenproces, buiten: nt.buiten } });
      if (nt.rekenproces_anders != null) t.meting.netwerk.rekenproces_anders = nt.rekenproces_anders;   // wv4654
      log('studio splat taak=' + t.id + ' status=' + schoon(k.status || (k.ok ? 'ok' : 'fout'), 10) + ' duur_s=' + (Number(k.duur_s) || 0) + ' netwerkpogingen=' + nt.pogingen
        + ' sockets=' + nt.sockets + ' rekenproces=' + nt.rekenproces + ' buiten=' + nt.buiten + (o.wat !== '3D' ? ' soort=' + o.wat : ''));
    }
    if (nt && nt.afwijking) {
      L.wisTaakmap(SP, naam);
      splatBox('Studio ' + o.wat + '-taak: netwerkafwijking bij de 3D-app (' + nt.reden + ') #infinisplat (pod, automatisch)', ['status: open',
        'van: pod studio.js ' + (o.wat === '3D' ? 'motorSplat' : 'motorPanorama') + ', taak ' + t.id, 'gemeten: netwerkpogingen ' + nt.pogingen + ', sockets ' + nt.sockets + ', rekenproces ' + nt.rekenproces + ', buiten Olares ' + nt.buiten
          + (nt.rekenproces_anders != null ? ', rekenproces naast de GPU-deler ' + nt.rekenproces_anders : ''),
        'gevolg: de taak is als mislukt gemarkeerd en ' + (o.resultaat || 'de scène') + ' is niet bewaard; de taakmap is gewist',
        'host nu: ' + (hosts.length ? hosts.join(', ') : 'niet op te zoeken') + ' (' + SP.olares_host + ')',
        'voorstel: klaar.json/meting.json van de volgende taak naast fase 1 leggen (plan InfiniSplat § Log); adressen duiden met gethostbyaddr']);
      return { fout: 'netwerkafwijking bij de 3D-app (' + nt.reden + '); ' + (o.resultaat || 'de scène') + ' is niet bewaard' };
    }
    if (stopOp || ctl.gestopt) { L.wisTaakmap(SP, naam); return { fout: grensFout || 'gestopt' }; }
    if (k && k.ok === true && nt.ontbreekt) { L.wisTaakmap(SP, naam); return { fout: 'de netwerkmeting van de 3D-app ontbreekt (' + nt.reden + '); ' + (o.resultaat || 'de scène') + ' is niet bewaard' }; }
    if (!k || k.ok !== true) {
      L.wisTaakmap(SP, naam);
      return { fout: o.rekenen + ' mislukte' + (k && k.fout ? ': ' + foutTekst(String(k.fout).replace(/\/[^\s:'"]+/g, '…')).slice(0, 160) : '') };
    }
    return { k: k, s: s, nt: nt };
  }
  // ── wv4654: motor panorama (AnyStitch v1 in dezelfde 3D-app, taaksoort "panorama"; zie de kop) ──
  const PANO_PROJECTIES = ['cylindrical', 'rectilinear'];
  async function motorPanorama(t, f, out, ctl) {
    const L = splatLib();
    const keuze = st.splatIds.get(t.id);
    st.splatIds.delete(t.id);
    const ids = Array.isArray(keuze) ? keuze : null;
    if (!L || !SP) return { fout: 'de 3D-onderdelen ontbreken in deze versie van de pod' };
    if (st.splatHangt) return { fout: 'de 3D-app heeft een vorige stop nog niet bevestigd; er is niets gestart' };
    if (!ids || ids.length < SP.pano_min || ids.length > SP.pano_max) return { fout: 'de lijst met foto\'s is er niet meer (pod herstart?); kies ze opnieuw' };
    t.splat = Object.assign({}, t.splat || {});
    // 1. poort (hartslag, ComfyUI-rij leeg, genoeg vrij videogeheugen)
    const pt = await splatPoort(t, f, L, ctl);
    if (pt) return pt;
    // 2. foto's ophalen en klaarzetten; daarna de toets op aantal, lange zijde en beeldverhouding (± 1 %, dezelfde grens als de loper)
    const fk = await splatFotosKlaar(t, ids, null, ctl, null);
    if (fk.fout) return fk;
    const fotos = fk.fotos;
    const opruim = function () { fotos.length = 0; try { fs.rmSync(fk.klaarMap, { recursive: true, force: true }); } catch (e) {} };
    const niets = '; er is niets naar de videokaart gestuurd';
    const maten = fk.maten;
    if (fotos.length < SP.pano_min || fotos.length > SP.pano_max) { opruim(); return { fout: 'er bleven ' + fotos.length + ' bruikbare foto\'s over (2 tot 8 nodig)' + niets }; }
    if (!maten || maten.length !== fotos.length) { opruim(); return { fout: 'de maten van de foto\'s zijn niet te meten' + niets }; }
    // lange zijde: splat-voor verkleint tot 1600 (nooit onder 1024); een kleinere foto blijft op zijn eigen maat (de proeffoto's van de makers zijn 800 px)
    const klein = maten.filter(function (m) { return Math.max(m[0], m[1]) < SP.pano_zijde_min; }).length;
    if (klein) t.splat.klein = klein;
    const vh = maten.map(function (m) { return m[0] / m[1]; });
    if (Math.max.apply(null, vh) / Math.min.apply(null, vh) > 1.01) {
      opruim();
      return { fout: 'de foto\'s hebben niet dezelfde vorm (bijvoorbeeld staand en liggend door elkaar, of één bijgesneden). Een panorama kan alleen van foto\'s met dezelfde beeldverhouding' + niets };
    }
    if (fk.overgeslagen) t.noot = (t.noot ? t.noot + '; ' : '') + fk.overgeslagen + ' foto(\'s) waren onleesbaar en zijn overgeslagen';
    if (ctl.gestopt) { opruim(); return { fout: 'gestopt' }; }
    // 3. taakmap klaarzetten: taak.json { soort, projectie, doelbeeld }, foto's als 01.jpg … in de volgorde waarin David ze koos
    const projectie = PANO_PROJECTIES.indexOf(t.velden && t.velden.projectie) >= 0 ? t.velden.projectie : PANO_PROJECTIES[0];
    t.splat.projectie = projectie;
    let naam;
    try { naam = L.maakTaakmap(SP, t.id, fotos, { soort: 'panorama', projectie: projectie, doelbeeld: 'avg' }); }
    catch (e) { L.wisTaakmap(SP, L.mapNaam(t.id, SP) + '.nieuw'); return { fout: 'de taak kon niet klaargezet worden: ' + schoon(e && e.message, 100) }; }
    finally { opruim(); }
    // 4. volgen; het rekenproces mag alleen de verbinding van de GPU-deler hebben
    const v = await splatVolg(t, naam, L, ctl, { grens_ms: SP.pano_grens_ms, rekenen: 'panorama maken', wat: 'panorama', resultaat: 'het panorama',
      faseRe: /^[a-z0-9 ]{2,40}$/, meting: L.metingKortPano, netwerk: { alleen_hami: true } });
    if (v.fout) return v;
    // 5. panorama overnemen (fd-kopie) en de taakmap meteen weg (Davids foto's)
    t.fase = 'panorama overnemen';
    let pk;
    try { pk = await L.kopieerUit(SP, naam, 'panorama.png', out, 'panorama.png', SP.pano_uit_max); }
    catch (e) { L.wisTaakmap(SP, naam); try { fs.rmSync(path.join(out, 'panorama.png'), { force: true }); } catch (x) {} return { fout: 'panorama overnemen mislukte: ' + schoon(e && e.message, 120) }; }
    L.wisTaakmap(SP, naam);
    const pp = path.join(out, 'panorama.png');
    let kop = Buffer.alloc(0);
    try { const fd = fs.openSync(pp, 'r'); try { kop = Buffer.alloc(24); fs.readSync(fd, kop, 0, 24, 0); } finally { fs.closeSync(fd); } } catch (e) {}
    // kop eerst (goedkoop), dan volledig decoderen met een pixelgrens (review r1 ZOU 1)
    const pt2 = pngMaat(kop) ? await beeldPy(['pano-toets', pp], SP.voor_ms) : { ok: false };
    if (!pt2.ok) { try { fs.rmSync(pp, { force: true }); } catch (e) {} return { fout: 'de 3D-app gaf geen geldig panorama' + (pt2.reden ? ' (' + pt2.reden + ')' : ' (geen PNG)') }; }
    const maat = { breed: pt2.breed, hoog: pt2.hoog };
    let naamUit = 'panorama.png', bytes = pk.bytes;
    if (pk.bytes > GRENS.bestand_max) {
      // groter dan wat Bestanden bewaart: JPEG (alleen de pixels), zo nodig lagere kwaliteit of kleiner tot hij past (review r1 ZOU 2)
      t.fase = 'panorama verkleinen tot JPEG';
      const j = await beeldPy(['pano-jpeg', pp, path.join(out, 'panorama.jpg'), String(GRENS.bestand_max)], SP.voor_ms);
      try { fs.rmSync(pp, { force: true }); } catch (e) {}
      let jb = 0;
      try { jb = fs.lstatSync(path.join(out, 'panorama.jpg')).size; } catch (e) {}
      if (!j.ok || !jb || jb > GRENS.bestand_max) { try { fs.rmSync(path.join(out, 'panorama.jpg'), { force: true }); } catch (e) {} return { fout: 'het panorama is groter dan 20 MB en omzetten naar JPEG mislukte' + (j.reden ? ': ' + j.reden : '') }; }
      naamUit = 'panorama.jpg'; bytes = jb;
      if (j.breed !== maat.breed) { maat.breed = j.breed; maat.hoog = j.hoog; }
      t.noot = (t.noot ? t.noot + '; ' : '') + 'het panorama als PNG was ' + Math.round(pk.bytes / 1e6) + ' MB: bewaard als JPEG' + (j.kwaliteit && j.kwaliteit < 92 ? ' (kwaliteit ' + j.kwaliteit + ')' : '');
    }
    const rk = t.meting && t.meting.rekenen ? t.meting.rekenen : {};
    Object.assign(t.splat, { panorama: [maat.breed, maat.hoog], bestand: naamUit, bytes: bytes, rekenen_s: Number(v.k.duur_s) || null,
      tegels: rk.tegels || null, geheugen: rk.geheugen || null, vram_piek_mib: rk.vram_piek_toestel_mib || null });
    t.fase = 'bewaren';
    return { ok: true };
  }
  async function motorSplat(t, f, out, ctl) {
    const L = splatLib();
    const keuze = st.splatIds.get(t.id);
    st.splatIds.delete(t.id);
    const film = keuze && !Array.isArray(keuze) && UUID_RE.test(String(keuze.video)) ? keuze.video : null;   // wv4185
    const ids = Array.isArray(keuze) ? keuze : film ? [] : null;
    if (!L || !SP) return { fout: 'de 3D-onderdelen ontbreken in deze versie van de pod' };
    if (st.splatHangt) return { fout: 'de 3D-app heeft een vorige stop nog niet bevestigd; er is niets gestart' };
    if (!film && (!ids || ids.length < SP.fotos_min)) return { fout: 'de lijst met foto\'s is er niet meer (pod herstart?); kies ze opnieuw' };
    t.splat = Object.assign({}, t.splat || {});
    // 1. poort: ruimte, hartslag, ComfyUI-rij leeg en genoeg vrij videogeheugen (zelfde wacht als ComfyUI-flows)
    const rz = L.ruimteToets(SP);
    if (rz) return { fout: 'Kan nu niet: ' + rz + '. Er is niets gestart.' };
    const pt = await splatPoort(t, f, L, ctl);
    if (pt) return pt;
    // 2. foto's ophalen (Immich) en klaarzetten (studio-beeld.py splat-voor); nooit een id of naam in fase, log of reden
    const fk = await splatFotosKlaar(t, ids, film, ctl, out);
    if (fk.fout) return fk;
    const fotos = fk.fotos;
    if (ctl.gestopt) return { fout: 'gestopt' };
    // 3. taakmap klaarzetten (st-<id>.nieuw → st-<id>)
    let naam;
    try { naam = L.maakTaakmap(SP, t.id, fotos); }
    catch (e) { L.wisTaakmap(SP, L.mapNaam(t.id, SP) + '.nieuw'); return { fout: 'de taak kon niet klaargezet worden: ' + schoon(e && e.message, 100) }; }
    finally { fotos.length = 0; try { fs.rmSync(fk.klaarMap, { recursive: true, force: true }); } catch (e) {} }
    // 4. volgen (klaar.json of bevestigde stop) en de netwerktoets
    const v = await splatVolg(t, naam, L, ctl, { grens_ms: SP.grens_ms, rekenen: '3D rekenen', wat: '3D', faseRe: /^[a-z ]{2,30}$/, meting: L.metingKort });
    if (v.fout) return v;
    const k = v.k, s = v.s;
    // 5. scène overnemen (fd-kopie) en de taakmap meteen weg (Davids foto's)
    const doel = path.join(SP.opslag, t.id);
    const weg = function () { try { fs.rmSync(doel, { recursive: true, force: true }); } catch (e) {} };
    try { fs.mkdirSync(SP.opslag, { recursive: true, mode: 0o700 }); fs.mkdirSync(doel, { mode: 0o700 }); }
    catch (e) { L.wisTaakmap(SP, naam); return { fout: 'de opslagmap voor de scène kon niet gemaakt worden' }; }
    t.fase = 'scène overnemen';
    let ruw;
    try { ruw = await L.kopieerRuw(SP, naam, doel); }
    catch (e) { L.wisTaakmap(SP, naam); weg(); return { fout: 'scène overnemen mislukte: ' + schoon(e && e.message, 120) }; }
    L.wisTaakmap(SP, naam);
    const puntjes = L.plyPuntjes(path.join(doel, 'ruw.ply'));
    if (!puntjes) { weg(); return { fout: 'de scène van de 3D-app is onleesbaar (geen ply-kop)' }; }
    // 6. inpakken (CPU in de pod)
    const t0 = klok();
    const maten = { vol: Math.min(puntjes, SP.vol_max), licht: Math.min(puntjes, SP.licht) };
    for (const m of ['vol', 'licht']) {
      if (ctl.gestopt) { weg(); return { fout: 'gestopt' }; }
      t.fase = 'inpakken: ' + (m === 'vol' ? 'volle' : 'lichte') + ' maat';
      const args = puntjes > maten[m] ? ['ruw.ply', '-F', String(maten[m]), m + '.sog'] : ['ruw.ply', m + '.sog'];
      const r = await L.splatTransform(SP, doel, args, SP.inpak_ms, ctl);
      if (!r.ok) { weg(); return { fout: r.fout === 'gestopt' ? 'gestopt' : 'inpakken mislukte: ' + r.fout }; }
      t.splat['inpakken_' + m + '_s'] = Math.round(r.ms / 100) / 10;
    }
    try { fs.copyFileSync(path.join(out, 'voorbeeld.jpg'), path.join(doel, 'voorbeeld.jpg')); fs.chmodSync(path.join(doel, 'voorbeeld.jpg'), 0o600); } catch (e) {}
    const bytes = {}, sha = {};
    for (const b of ['licht.sog', 'vol.sog', 'voorbeeld.jpg']) {
      try { const p = path.join(doel, b); const s2 = fs.lstatSync(p); if (!s2.isFile()) throw new Error('geen bestand'); bytes[b] = s2.size; sha[b] = await L.sha256Bestand(p); }
      catch (e) { weg(); return { fout: 'na het inpakken ontbreekt ' + b }; }
    }
    bytes['ruw.ply'] = ruw.bytes; sha['ruw.ply'] = ruw.sha256;
    const kaart = { taak: t.id, gemaakt: new Date(klok()).toISOString(), fotos: t.splat.fotos, bron: t.splat.bron,
      film: t.splat.bron === 'video' ? { s: t.splat.film_s || null, kandidaten: t.splat.kandidaten || null, scherpte: t.splat.scherpte || null, bewogen: t.splat.bewogen || 0 } : undefined,   // wv4185
      model: { bundel_git: L.bundelGit(SP), gewichten_sha256: SP.gewichten_sha256, loper: k.loper ? schoon(k.loper, 12) : null },
      puntjes: { ruw: puntjes, vol: maten.vol, licht: maten.licht }, bytes: bytes, sha256: sha,
      meting: L.metingKort(s.meting), netwerk: t.meting.netwerk, duur: { rekenen_s: Number(k.duur_s) || null, inpakken_s: Math.round((klok() - t0) / 1000) },
      ruw_tot: new Date(klok() + SP.ruw_ms).toISOString() };
    try { schrijfJson(path.join(doel, 'kaart.json'), kaart); } catch (e) { weg(); return { fout: 'kaart.json schrijven mislukte' }; }
    // 7. plafond opnieuw (review r1 ZOU 1): erboven gaat ruw.ply meteen weg, de scène blijft
    if (L.du(SP.opslag) > SP.plafond) {
      try { fs.rmSync(path.join(doel, 'ruw.ply'), { force: true }); } catch (e) {}
      t.noot = (t.noot ? t.noot + '; ' : '') + 'de 3D-scènes zitten boven ' + Math.round(SP.plafond / 1024 ** 3) + ' GB: de ruwe scène is meteen gewist (opnieuw inpakken kan dan niet)';
    }
    Object.assign(t.splat, { puntjes: { ruw: puntjes, vol: maten.vol, licht: maten.licht }, bytes: { licht: bytes['licht.sog'], vol: bytes['vol.sog'] },
      rekenen_s: Number(k.duur_s) || null, inpakken_s: kaart.duur.inpakken_s, vram_piek_mib: kaart.meting.vram_piek_toestel_mib || null });
    t.fase = 'bewaren';
    return { ok: true };
  }
  // Minuutronde (en bij het laden): hangende stop volgen, weesmappen in de gedeelde taakmap, ruw.ply na 30 dagen.
  function splatRonde() {
    const L = splatLib();
    if (!L || !SP) return;
    const nu = klok();
    const h = L.leesHartslag(SP, nu);
    if (st.splatHangt) {
      const sh = st.splatHangt, s = L.leesTaakmap(SP, sh.naam);
      const ok = s.weg || !!s.klaar || (h.vers && !h.bezig && h.tijd_s * 1000 > sh.sinds);
      if (ok) {
        if (!s.weg) L.wisTaakmap(SP, sh.naam);
        log('studio splat stop alsnog bevestigd na ' + Math.round((nu - sh.sinds) / 60000) + ' min; rij weer open');
        st.splatHangt = null;
        setImmediate(volgende);
      } else if (!h.vers && nu - sh.sinds > SP.hangt_box_ms && !sh.lang) {
        sh.lang = true;
        if (!sh.box) { sh.box = true; splatBox('Studio 3D-app reageert niet op een stop #infinisplat (pod, automatisch)', ['status: open',
          'van: pod studio.js splatRonde, taak ' + sh.taak, 'gemeten: geen hartslag (taken/.loper.json) meer sinds ruim ' + Math.round(SP.hangt_box_ms / 60000) + ' min na het stopverzoek',
          'gevolg: 3D-taken worden geweigerd tot de app weer een hartslag geeft; ComfyUI en Imagine draaien weer',
          'voorstel: `olares-eigen status splat`; zo nodig `olares-eigen restart splat`; daarna ruimt de minuutronde de taakmap op']); }
        setImmediate(volgende);
      }
    }
    // weesmappen: st-* van geen lopende taak, ouder dan wees_ms; alleen na klaar.json, zonder claim, of als de app niet (meer) bezig is
    let namen = [];
    try { if (L.echteMap(SP.taken, SP.uid)) namen = fs.readdirSync(SP.taken); } catch (e) { namen = []; }
    const vv = L.voorvoegsel(SP);   // wv4654: alleen het eigen voorvoegsel (een losse proef gebruikt een ander)
    const lopend = st.bezig && !st.bezig.geheim ? vv + st.bezig.id : null;
    namen.forEach(function (n) {
      const m = /^([a-z]{2}-)([a-f0-9]{16})(\.nieuw)?$/.exec(n);
      if (!m || m[1] !== vv || n === lopend || n === lopend + '.nieuw' || (st.splatHangt && st.splatHangt.naam === n)) return;
      let mt = 0;
      try { mt = fs.lstatSync(path.join(SP.taken, n)).mtimeMs; } catch (e) { return; }
      const s = L.leesTaakmap(SP, n);
      if (s.weg) return;
      if (!m[3] && s.geclaimd && !s.klaar) {
        // geclaimd zonder klaar.json en niet van ons (pod herstart): eerst stop, dan houdt het slot dicht tot de app het bevestigt
        if (!(h.vers && !h.bezig) && !st.splatHangt) {
          L.schrijfStop(SP, n);
          st.splatHangt = { taak: m[2], naam: n, sinds: nu, lang: false, box: false };
          log('studio splat wees-taakmap ' + n + ' nog bezig bij de 3D-app; stop gevraagd, rij dicht tot bevestigd');
          return;
        }
        if (!(h.vers && !h.bezig)) return;
      }
      if (nu - mt < SP.wees_ms) return;
      if (L.wisTaakmap(SP, n)) log('studio splat wees-taakmap weg (' + (s.klaar ? 'klaar' : s.geclaimd ? 'app niet bezig' : 'nooit opgepakt') + ')');
    });
    // ruw.ply na 30 dagen
    let scènes = [];
    try { scènes = fs.readdirSync(SP.opslag).filter(function (x) { return L.TAAK_RE.test(x); }); } catch (e) { scènes = []; }
    scènes.forEach(function (id) {
      const p = path.join(SP.opslag, id, 'ruw.ply');
      try { const s = fs.lstatSync(p); if (nu - s.mtimeMs > SP.ruw_ms) { fs.rmSync(p, { force: true }); log('studio splat ruw.ply weg na ' + Math.round(SP.ruw_ms / 86400000) + ' dagen'); } } catch (e) {}
    });
  }
  // Routes (server.js): kaart, bestand (fd voor een stroom), verwijderen. Alleen scènes met een kaart.json van dezelfde taak.
  function splatScene(id) {
    const L = splatLib();
    if (!L || !SP || !L.TAAK_RE.test(String(id))) return null;
    const dir = path.join(SP.opslag, id);
    if (!L.echteMap(dir)) return null;
    const k = L.leesJsonVeilig(path.join(dir, 'kaart.json'), 256 * 1024);
    return k && k.taak === id ? { dir: dir, kaart: k } : null;
  }
  function splatKaart(id) {
    const sc = splatScene(id);
    if (!sc) return { status: 404, fout: 'deze 3D-scène bestaat niet (meer)' };
    const k = sc.kaart;
    return { status: 200, kaart: { taak: k.taak, gemaakt: k.gemaakt, fotos: k.fotos, bron: k.bron, puntjes: k.puntjes,
      bytes: { licht: k.bytes && k.bytes['licht.sog'], vol: k.bytes && k.bytes['vol.sog'] }, duur: k.duur, ruw: splatLib().bestaatL(path.join(sc.dir, 'ruw.ply')) } };
  }
  // wv4173 (2C84 d): vaste lijst "Mijn 3D-scènes" uit de scènemap zelf, los van de taaklijst (die vervalt na 30 dagen of 60 nieuwere
  // taken). Alleen mappen met een geldige kaart.json van dezelfde taak (splatScene); nieuwste eerst; geen foto-ids of namen.
  function splatLijst() {
    const L = splatLib();
    if (!L || !SP) return { status: 200, scenes: [] };
    let namen = [];
    try { namen = fs.readdirSync(SP.opslag).filter(function (x) { return L.TAAK_RE.test(x); }); } catch (e) { namen = []; }
    const uit = [];
    namen.forEach(function (id) {
      const sc = splatScene(id);
      if (!sc) return;
      const k = sc.kaart, b = k.bytes || {};
      const vb = (function () { try { const x = fs.lstatSync(path.join(sc.dir, 'voorbeeld.jpg')); return x.isFile() && x.size <= 4 * 1024 * 1024; } catch (e) { return false; } })();
      uit.push({ id: id, gemaakt: typeof k.gemaakt === 'string' ? k.gemaakt : null, fotos: Number(k.fotos) || 0, bron: k.bron === 'album' ? 'album' : k.bron === 'video' ? 'video' : 'los',
        puntjes: k.puntjes && typeof k.puntjes === 'object' ? { ruw: Number(k.puntjes.ruw) || 0, vol: Number(k.puntjes.vol) || 0, licht: Number(k.puntjes.licht) || 0 } : null,
        bytes: { licht: Number(b['licht.sog']) || 0, vol: Number(b['vol.sog']) || 0 }, voorbeeld: vb, bezig: !!(st.bezig && st.bezig.id === id) });
    });
    uit.sort(function (a, b) { return String(b.gemaakt || '').localeCompare(String(a.gemaakt || '')); });
    return { status: 200, scenes: uit };
  }
  // Het voorbeeldplaatje uit de scènemap zelf (het exemplaar in Werkbestanden vervalt na 30 dagen). Alleen een echt bestand, ≤ 4 MB.
  function splatVoorbeeld(id) {
    const sc = splatScene(id);
    if (!sc) return { status: 404, fout: 'deze 3D-scène bestaat niet (meer)' };
    let fd;
    try { fd = fs.openSync(path.join(sc.dir, 'voorbeeld.jpg'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); }
    catch (e) { return { status: 404, fout: 'deze scène heeft geen voorbeeld' }; }
    try {
      const s = fs.fstatSync(fd);
      if (!s.isFile() || s.size > 4 * 1024 * 1024) return { status: 404, fout: 'deze scène heeft geen voorbeeld' };
      return { status: 200, mime: 'image/jpeg', data: fs.readFileSync(fd).toString('base64') };
    } catch (e) { return { status: 404, fout: 'deze scène heeft geen voorbeeld' }; }
    finally { try { fs.closeSync(fd); } catch (e) {} }
  }
  // → { status: 200, fd, grootte } (de aanroeper sluit de fd via de stroom) of { status, fout }
  function splatBestand(id, maat) {
    if (maat !== 'licht' && maat !== 'vol') return { status: 404, fout: 'onbekende maat' };
    const sc = splatScene(id);
    if (!sc) return { status: 404, fout: 'deze 3D-scène bestaat niet (meer)' };
    let fd;
    try { fd = fs.openSync(path.join(sc.dir, maat + '.sog'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); }
    catch (e) { return { status: 404, fout: 'dit bestand van de scène ontbreekt' }; }
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.size > 200 * 1024 * 1024) { fs.closeSync(fd); return { status: 404, fout: 'dit bestand van de scène ontbreekt' }; }
    return { status: 200, fd: fd, grootte: s.size };
  }
  function splatWis(id) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    const sc = splatScene(id);
    if (!sc) return { status: 404, fout: 'deze 3D-scène bestaat niet (meer)' };
    if (st.bezig && st.bezig.id === id) return { status: 409, fout: 'deze taak loopt nog' };
    try { fs.rmSync(sc.dir, { recursive: true, force: true }); } catch (e) { fout('studio-splat-wis', e); return { status: 500, fout: 'wissen lukte niet' }; }
    let bestanden = false;
    try { bestanden = typeof deps.wisBewaard === 'function' ? deps.wisBewaard(id) === true : false; } catch (e) { fout('studio-splat-wis', e); }
    const t = st.taken.find(function (x) { return x.id === id; });
    if (t && t.splat) { t.splat.gewist = new Date(klok()).toISOString(); t.bestanden = bestanden ? [] : t.bestanden; bewaarTaken(); }
    audit({ taak: id, motor: 'splat', uitkomst: 'scene-gewist', bestanden_gewist: bestanden });
    log('studio splat taak=' + id + ' scène gewist' + (bestanden ? ' (+ voorbeeld in Bestanden)' : ''));
    return { status: 200, gewist: true, bestanden: bestanden };
  }
  if (SP) { try { splatRonde(); } catch (e) { fout('studio-splat-ronde', e); } }   // na een herstart meteen kijken (hangende taakmap houdt de rij dicht)

  // ── stop / activeer ──
  function stopTaak(id) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    const t = st.taken.find(function (x) { return x.id === id; });
    if (!t) return { status: 404, fout: 'deze taak bestaat niet' };
    if (t.status === 'wacht') {
      st.rij = st.rij.filter(function (x) { return x !== id; });
      t.status = 'gestopt'; t.reden = 'uit de rij gehaald'; t.eind = new Date(klok()).toISOString(); t.fase = null;
      if (t.betaald && t.aanbieder === 'comfy') { try { cZet(t.id, 'vrijgegeven', t.prijs_vooraf); } catch (e) { fout('studio-comfy-verbruik', e); } }   // wv4651
      else if (t.betaald) { try { verbruikZet(t.id, t.aanbieder, 'vrijgegeven', 0); } catch (e) { fout('studio-verbruik', e); } }   // wv782
      st.splatIds.delete(t.id);   // wv3272
      audit({ taak: t.id, flow: t.flow, motor: t.motor, uitkomst: 'gestopt', duur_s: 0, bestanden: 0, kosten_credits: 0 });
      bewaarTaken();
      return { status: 200, taak: taakUit(t) };
    }
    if (t.status === 'bezig' && st.bezig && st.bezig.id === id) {
      const c = st.bezig.ctl;
      c.gestopt = true; t.fase = 'stoppen';
      try { if (c.stop) c.stop(); } catch (e) {}
      try { if (c.wek) c.wek(); } catch (e) {}
      return { status: 200, taak: taakUit(t) };
    }
    return { status: 409, fout: 'deze taak loopt niet meer' };
  }
  // Activeer (alleen lokale flows op proef). ctx.versOk/versVerbruik als bij maak.
  function activeer(id, ctx) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    const lok = lokaleFlows();
    const f = lok[id];
    if (!f) return { status: 404, fout: 'alleen een flow van de machinekamer kan op proef staan' };
    if (f.fout) return { status: 409, fout: 'deze flow is kapot: ' + f.fout };
    if (f.status !== 'proef') return { status: 409, fout: 'deze flow staat niet op proef' };
    if (!ctx.versOk()) return { status: 403, fout: 'bevestig het activeren met je vingerafdruk', vers_nodig: true };
    ctx.versVerbruik();
    const p = path.join(FLOWS, id, 'flow.yaml');
    try {
      const y = JSON.parse(fs.readFileSync(p, 'utf8'));
      y.status = 'actief';
      y.geactiveerd = new Date(klok()).toISOString();
      const tmp = p + '.nieuw.' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(y, null, 1) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, p);
    } catch (e) { fout('studio-activeer', e); return { status: 500, fout: 'activeren lukte niet' }; }
    st.lokaal.sleutel = null;
    audit({ flow: id, activeer: true, apparaat: ctx.apparaat || null });
    return { status: 200, flow: flowUit(lokaleFlows()[id] || f) };
  }

  // wv4096: terug op proef (elke keer weer een vingerafdruk). Strenger dan nu, dus zonder vingerafdruk; alleen lokale flows die actief staan.
  function opProef(id, ctx) {
    if (!deps.primair()) return { status: 409, fout: 'deze kant van Socev is nu passief' };
    const f = lokaleFlows()[id];
    if (!f) return { status: 404, fout: 'alleen een flow van de machinekamer kan op proef staan' };
    if (f.fout) return { status: 409, fout: 'deze flow is kapot: ' + f.fout };
    if (f.status !== 'actief') return { status: 409, fout: 'deze flow staat niet vast aan' };
    const p = path.join(FLOWS, id, 'flow.yaml');
    try {
      const y = JSON.parse(fs.readFileSync(p, 'utf8'));
      y.status = 'proef';
      delete y.geactiveerd;
      y.terug_op_proef = new Date(klok()).toISOString();
      const tmp = p + '.nieuw.' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(y, null, 1) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, p);
    } catch (e) { fout('studio-opproef', e); return { status: 500, fout: 'terugzetten lukte niet' }; }
    st.lokaal.sleutel = null;
    audit({ flow: id, op_proef: true, apparaat: (ctx && ctx.apparaat) || null });
    return { status: 200, flow: flowUit(lokaleFlows()[id] || f) };
  }

  st.timer = setInterval(function () { vrijRonde().catch(function () {}); }, 60 * 1000);
  if (st.timer.unref) st.timer.unref();
  // wv2984: na een herstart met een merk niet een minuut wachten
  if (nogTeWissen()) { const tv = setTimeout(function () { geheimNaloop().catch(function () {}); }, T.naloopStart == null ? 5000 : T.naloopStart); if (tv.unref) tv.unref(); }

  return {
    // GET /app/studio/flows
    // o.verborgen (alleen de server, voor de stemmenlijst van Bandjes): ook de verborgen flows
    flows: async function (o) {
      const c = await catalogus(false);
      return { flows: c.flows.filter(function (f) { return f.status !== 'uit' && (!f.verborgen || (o && o.verborgen === true)); }).map(flowUit), sleutel: c.sleutel,
        router_bereikbaar: !c.router_fout, stand: stand(), immich: !!immichClient() };   // wv2614: bron/bestemming Immich beschikbaar
    },
    maak: maakTaak,
    immichAlbums: immichAlbums, immichFotos: immichFotos, immichMini: immichMini, zetInImmich: zetInImmich,   // wv2614
    taken: function () { return { taken: st.taken.slice(-60).reverse().map(taakUit), stand: stand() }; },
    // licht (Fable wv707 #2): alleen wat wacht of loopt, zonder velden; de app pollt dit tijdens een taak
    lopend: function () { return { taken: st.taken.filter(function (t) { return t.status === 'wacht' || t.status === 'bezig'; }).map(function (t) { const o = taakUit(t); delete o.velden; return o; }), stand: stand() }; },
    taak: function (id) { const t = st.taken.find(function (x) { return x.id === id; }); return t ? taakUit(t) : null; },
    stop: stopTaak,
    activeer: activeer,
    opProef: opProef,   // wv4096
    teller: stand,
    health: function () { return { taken_vandaag: vandaagN(), bezig: !!st.bezig, in_rij: st.rij.length, splat: SP ? { hangt: !!st.splatHangt } : null }; },
    toetsFlow: toetsFlow,
    _comfyLeeft: comfyLeeft,   // wv5167: alleen de toets
    _vrijRonde: vrijRonde,   // wv2482: alleen de toets (anders elke minuut via de timer)
    // wv2984: OVIS Imagine (geheugen-taken; incognito)
    maakGeheugen: maakGeheugen, geheugenTaak: function (id) { const t = st.geheugen.find(function (x) { return x.id === id; }); return t ? geheugenUit(t) : null; },
    stopGeheugen: stopGeheugen, geheimWis: geheimWis, geheimNaloop: geheimNaloop, svgSchoon: svgSchoon,   // wv4637
    incognito: function () { return { nog_te_wissen: nogTeWissen(), blok: st.blok, herstart: st.herstartMerk }; },
    beeldPijp: beeldPijp, immichHaal: immichHaal, flowVan: async function (id) { const c = await catalogus(false); const f = c.flows.find(function (x) { return x.id === id; }); return f ? flowUit(f) : null; },
    splatKaart: splatKaart, splatBestand: splatBestand, splatWis: splatWis, _splatRonde: splatRonde,   // wv3272
    splatLijst: splatLijst, splatVoorbeeld: splatVoorbeeld, immichNieuwste: immichNieuwste, immichGeschikt: immichGeschikt,
    immichFilmpjes: immichFilmpjes, immichAlbumFilmpjes: immichAlbumFilmpjes,   // wv4185
    _geschiktOordeel: geschiktOordeel,   // wv4173
    stopTimers: function () { clearInterval(st.timer); },
    _st: st,
  };
}

module.exports = { maak: maak, gezichtSnoei: gezichtSnoei, gezichtFout: gezichtFout, flowToets: flowToets, knoopToets: knoopToets, KNOPEN: KNOPEN, GRENS: GRENS, BEELD: BEELD, VIDEO: VIDEO };
