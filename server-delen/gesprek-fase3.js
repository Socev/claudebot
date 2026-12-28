'use strict';
// server-delen/gesprek-fase3.js — uit server.js geknipt (regels 7596–8186 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_BEURTEN, APP_CM_KOP, APP_DATA, APP_IO, APP_KANALEN, APP_KNOP_KANALEN, APP_LOG_DIR, APP_LOG_MS, APP_NZA_KOP, APP_OMLIJSTING, APP_UIT, APP_UPLOAD_DIR, APP_VRAGEN, CODE_APPS, CODE_IDS, CODE_WERK, DEFAULT_WS, MK_TEKST, appAudit, appLeesStreng, appSchrijfJson, appStaat, appStuur, appVraagVan, appWeiger, codeDraadVanKanaal, codeIdVanKanaal, crypto, enqueue, fs, jobs, logError, path, processJob, resolveKeuze, rolPrimair, sessionKey } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_IO_MERK, APP_KANAAL_VAN_CHAT, CODE_POD, NZA_VRAGEN, ROL_START_WACHT_MS, appChatLog, appLopendWeg, appLopendZet, appPoetsPlan, appPushNaBeurt, doorgeefTerugKlaar, doorgeefTerugNeem, rol, rolEerste, telLuistert, telNaBeurt, voorpostLogVeld, snelOnthoud, snelStaart, snelStaartKlaar, lijstDichtStil
// ── fase 3: gesprek (bouwplan § 4.5, § 4.7, § 4.8) ──
function appOmlijsting() {
  // wv4708 (systeemreview B2): de vaste omlijsting komt uit de release (mk-tekst.js OMLIJSTING: geen debug-bot, geen "hoort op het
  // hoofdkanaal"); het oude bestand alleen als de module ontbreekt.
  if (typeof MK_TEKST !== 'undefined' && MK_TEKST && typeof MK_TEKST.OMLIJSTING === 'string' && MK_TEKST.OMLIJSTING.length > 100) return MK_TEKST.OMLIJSTING;
  try { const t = fs.readFileSync(APP_OMLIJSTING, 'utf8').replace(/\s+$/, ''); return t.length > 100 ? t : ''; } catch (e) { return ''; }
}
// Zelfde herkenning als de hoofdbot (n8n "Claude via Telegram" > Opmaak): precies één regel VRAAG AAN DAVID:, niet
// genummerd. Hash = FNV-1a van de vraagregel (zelfde als vraag_id in Telegram).
// wv1035: "VRAAG AAN DAVID: geen." (24-10 07:01, agentrapport wv900) is geen vraag en krijgt geen knoppen. Leeg telt als geen
// vraag, en zo ook de hele regel geen / geen vraag(en) (deze keer, nu, vandaag) / niets / niks / nee / none / nvt / n.v.t. / - / — /
// (geen), met of zonder punt of opmaak (Fable-diffreview wv1035). "Geen bezwaar als ik X doe?" blijft een vraag: alleen de hele regel telt.
function appVraagLeeg(zin) {
  let s = String(zin || '').replace(/[*_`]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  s = s.replace(/[\s.!;:,]+$/, '').replace(/^\(\s*(.*?)\s*\)$/, '$1').replace(/[\s.!;:,]+$/, '');
  return !s || /^(?:geen(?: vra(?:ag|gen))?(?: (?:deze keer|nu|vandaag|voor nu))?|niets|niks|nee|none|no|n\.? ?v\.? ?t|[-\u2010-\u2015]+)$/.test(s);
}
function appVraagUit(raw) {
  raw = String(raw || '');
  const vq = /^[^\S\n]*[*_]*VRAAG AAN DAVID:[*_]*[^\S\n]*(.+)$/m.exec(raw);
  if (!vq || (raw.match(/^[^\S\n]*[*_]*VRAAG AAN DAVID:/gm) || []).length !== 1 || /^\(?\d+[.)]/.test(vq[1].replace(/^[*_\s]+/, '')) || appVraagLeeg(vq[1])) return null;
  let h = 0x811c9dc5;
  for (const ch of vq[1]) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return { hash: h.toString(16).padStart(8, '0'), tekst: vq[1].replace(/[*_]+\s*$/, '').trim() };
}
// wv4179 (besluitenpagina nr 364 = 3C64, David Ja 25-11-2026 22:22): Socev mag bij een vraag twee of drie eigen antwoorden als knop
// aanbieden (naast Anders), behalve bij versturen, agenda, verwijderen en geld. Schrijfwijze: direct onder de vraagregel één regel
// "KNOPPEN: <antwoord 1> | <antwoord 2> | <antwoord 3>". Puur: geeft de antwoorden (2–3, elk 1–40 tekens, uniek, geen link of pad,
// niet ja/nee/anders zelf) of null; het vraag-id blijft de hash van de vraagzin. Of ze mogen (gevoelig) beslist appVraagRij.
const APP_KNOPPEN_RE = /^[^\S\n]*[*_]*KNOPPEN:[*_]*[^\S\n]*(.*)$/;
function appVraagKnoppen(raw, nu) {
  const regels = String(raw || '').split('\n');
  const i = regels.findIndex(function (l) { return /^[^\S\n]*[*_]*VRAAG AAN DAVID:/.test(l); });
  if (i < 0 || i + 1 >= regels.length) return null;
  const m = APP_KNOPPEN_RE.exec(regels[i + 1]);
  if (!m) return null;
  const delen = m[1].split('|').map(function (x) { return x.replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim(); });
  if (delen.length < 2 || delen.length > 3) return null;
  const gezien = {};
  for (const d of delen) {
    const k = d.toLowerCase().replace(/[.!?]+$/, '');
    if (!d || d.length > 40 || /https?:|www\.|[/\\]/i.test(d) || /^(?:ja|nee|anders)$/.test(k) || gezien[k]) return null;
    gezien[k] = 1;
    if (!appKnopDatumOk(d, nu)) return null;   // Codex ontwerpreview MOET 1
  }
  return delen;
}
// Codex ontwerpreview wv4179 MOET 1: een datum in een eigen knop moet bestaan (31-11 niet) en een weekdag ervoor moet erbij passen
// ("dinsdag 2-12" terwijl 2-12 een woensdag is = fout). Zonder jaartal: de eerstvolgende keer vanaf gisteren. Termijnen ("over 3
// dagen") toetst de pod niet (restrisico in het ontwerp). Fout = geen eigen knoppen (dan Ja/Nee/Anders).
const APP_WEEKDAG = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
function appKnopDatumOk(d, nu) {
  const re = /(?:\b([a-z]+)\.?\s+)?\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?\b/gi;
  let m, ok = true;
  const t0 = Number.isFinite(nu) ? nu : Date.now();
  while ((m = re.exec(String(d)))) {
    const dag = +m[2], mnd = +m[3];
    let jaar = m[4] ? (m[4].length === 2 ? 2000 + +m[4] : +m[4]) : null;
    if (mnd < 1 || mnd > 12 || dag < 1) { ok = false; break; }
    if (jaar == null) {
      const nuJ = new Date(t0).getUTCFullYear();
      jaar = Date.UTC(nuJ, mnd - 1, dag) < t0 - 86400000 * 2 ? nuJ + 1 : nuJ;
    }
    const x = new Date(Date.UTC(jaar, mnd - 1, dag));
    if (x.getUTCMonth() !== mnd - 1 || x.getUTCDate() !== dag) { ok = false; break; }
    const woord = String(m[1] || '').toLowerCase();
    const isWd = APP_WEEKDAG.indexOf(woord) >= 0 || /^(?:zo|ma|di|wo|do|vr|za)$/.test(woord);
    if (isWd && APP_WEEKDAG[x.getUTCDay()].slice(0, 2) !== woord.slice(0, 2)) { ok = false; break; }
  }
  return ok;
}
// Registerrij voor een vraag (appNaBeurt en /bericht): eigen knoppen alleen als zin + antwoorden samen niet gevoelig zijn en het bericht
// geen doorgeefvraag is (#mk-werklijst: daar horen Ja en "Ja, en bouw door"). Biedt Socev knoppen die gevoelig zijn, dan wordt de vraag
// gevoelig op de samengevoegde tekst (fail-closed: Ja met vingerafdruk).
function appVraagRij(vraag, raw, kanaal, t, extra) {
  const kn = appVraagKnoppen(raw);
  const gev = appVraagHandeling(raw) || appGevoelig(vraag.tekst + (kn ? '\n' + kn.join('\n') : ''));   // wv4738: HANDELING-regel wint
  const rij = Object.assign({ kanaal: kanaal, t: t, antwoord: null, gevoelig: !!gev, gevoelig_reden: gev || undefined }, extra || {});
  if (kn && !gev && !/#mk-werklijst/i.test(String(raw || ''))) rij.knoppen = kn;
  return rij;
}
// Voor de app: [{id, tekst}] (zelfde vorm als de wachterknoppen van wv4124), alleen bij een niet-gevoelige rij met knoppen
function appVraagKnoppenVeld(rij) {
  if (!rij || rij.gevoelig !== false || !Array.isArray(rij.knoppen) || rij.knoppen.length < 2) return undefined;
  return rij.knoppen.slice(0, 3).map(function (x, i) { return { id: 'k' + (i + 1), tekst: String(x) }; });
}
// wv135 (bouwplan § 4.4d, idee Albert van der Veer): een Ja op een vraag over versturen, verwijderen, agenda of geld vraagt in
// de app een verse vingerafdruk. De pod beslist uit de vraagzin in Socevs eigen antwoord, niet uit wat de browser zegt. De
// CLAUDE.md-regel ([APP]) is het tweede slot voor wat de woorden missen.
// wv2433 (MrLean ML5, David Ja 5-11-2026): preciezer. 'versturen' alleen bij versturen of delen naar anderen (sturen, mailen, appen,
// publiceren, posten op een site, doorsturen, uitnodigen, namens, tekenen, bellen) of een mail/bericht/concept/antwoord mét een
// ontvanger (aan/naar iemand anders dan jou of Socev); losse woorden als bericht, plaats, deel, reageer, meld tellen niet meer.
// 'verwijderen' bij weggooien, wissen, eruit/uit X halen, opruimen of opzeggen; herstarten, resetten en dichtzetten niet meer, en
// vervangen, stoppen, uitzetten, afsluiten alleen bij iets van David in de vraag; en opruimen van eigen machinekamer-werk (werkbestanden, proefbestanden, werkbomen, eigen
// sleutelkopieën) niet zolang er niets van David in de vraag staat (APP_INTERN_RE zonder APP_DAVID_RE). 'agenda', 'geld' en
// 'grondwet' ongewijzigd. Fail-closed blijft (lege tekst = gevoelig).
// Regressieset: /opt/data/mk-scripts/wv135/vragen-regressie.txt en /opt/data/mk-scripts/wv2433/ (toets op 30 dagen vragen).
// wv2433: de oude, brede woordenlijst blijft onder eigen naam voor berichtVraagOpKaart (wv1820): daar onderscheidt hij alleen
// 'andere handeling, zelfde onderwerp' (herstarten ≠ repareren) en verandert er niets. De vingerafdruk volgt appGevoelig hieronder.
const APP_HANDELING = [
  // Stammen zonder \b ervoor (versturen, toesturen, leeggemaakt; Fable-review diff wv135 #1). Tekst is vooraf in kleine letters en
  // zonder accenten (ë -> e). Regressieset: /opt/data/mk-scripts/wv135/vragen-regressie.txt.
  ['versturen', /stuur|sturen|zend|mail|\bsms|\bapp(en|je|jes|t)\b|whatsapp|bericht|publice|\bpost(en)?\b|plaats|doorgeef|doorgeven|geef\b[^.?!]*\bdoor\b|\bdeel\b|\bdelen\b|laten weten|laat\b[^.?!]*\bweten\b|informe|reageer|reageren|beantwoord|antwoord\b[^.?!]*\b(aan|naar)\b|uitnodig|nodig\b[^.?!]*\buit\b|meld(?!ing)|inschrijv|uitschrijv|schrijf\b[^.?!]*\b(in|uit)\b|toezeg|zeg\b[^.?!]*\btoe\b|namens|\b(onder)?teken(en|t)?\b|\bbel(len|t)?\b|terugbel|accept|indien|dien\b[^.?!]*\bin\b|aanvra|vraag\b[^.?!]*\baan\b/],
  ['verwijderen', /verwijder|\bwis(sen)?\b|schrap|\bweg\b|weghal|weggooi|annule|\bzeg\b[^.?!]*\b(af|op)\b|afzeg|opzeg|intrek|trek\b[^.?!]*\bin\b|archive|leeg|opruim|ruim\b[^.?!]*\bop\b|opschon|schoon\b[^.?!]*\bop\b|vernietig|\bstop|beeindig|overschrijf|overschrijv|vervang|afsluit|sluit\b[^.?!]*\baf\b|uitzet|zet\b[^.?!]*\buit\b|reset|herstart|formatte|dichtzet|zet\b[^.?!]*\bdicht\b|ontkoppel|uittrek|inkort|\bkort\b[^.?!]*\bin\b/],
  ['agenda', /agenda|afspra|inplan|plan\b[^.?!]*\bin\b|verzet|verplaats|reserve|\bboek|verschuif|schuif\b[^.?!]*\bop\b/],
  ['geld', /betaal|betalen|overmaak|overmaken|maak\b[^.?!]*\bover\b|bestel|\bkoop|kopen|aanschaf|factur|declar|incass|\bgeld\b|€|euro|bedrag|voldoe|abonnement|contract/],
  // wv2347: een Ja die de grondregels wijzigt (grondwet, bevoegdheden, privacy- of patiëntregels) vraagt altijd een vingerafdruk, ook als de
  // vraag geen woord over versturen/verwijderen/agenda/geld bevat (3-11: Ja op "Grondwet 3 — mag Intake een vermoeden van patiëntgegevens
  // zonder vraag doorlaten?" kwam zonder). Als laatste, zodat de reden van bestaande vragen niet verandert. Tweede slot: herkomst.grondwet.
  ['grondwet', /grondwet|grondregel|toestemming(?:en|s)register|\bbevoegdhe(id|den)\b|patientgegeven|patientdata|persoonsgegeven|privacyregel|privacyfilter|privacycontrole|privacygrens|patientpoort|patientcontrole/],
];
function appHandeling(tekst) {
  const t = String(tekst || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!t.trim()) return 'onleesbaar';   // fail-closed
  for (const [reden, re] of APP_HANDELING) if (re.test(t)) return reden;
  return null;
}

const APP_ONTVANGER = String.raw`\b(?:aan|naar)\s+(?!(?:jou|jezelf|mij|me|mezelf|david|socev|de app|het overzicht|de machinekamer|de werklijst|de werkvoorraad|telegram|de pod|de server)\b)`;
const APP_BERICHT = String.raw`(?:mail|bericht|antwoord|reactie|concept|\bbrief|herinnering|uitnodiging|appje|\bsms|whatsapp)`;
const APP_GEVOELIG = [
  // Stammen zonder \b ervoor (versturen, toesturen, leeggemaakt; Fable-review diff wv135 #1). Tekst is vooraf in kleine letters en
  // zonder accenten (ë -> e).
  ['publiceren', new RegExp(String.raw`publice|\bpost(?:en|t)\b(?!\s+van\b)|\bgepost\b|\bpost\b[^.?!]*\bop\b|\bonline\b|\bop (?:de |je |een |het )?(?:site|website|forum|linkedin|facebook|instagram|deel)\b|(?:forum|site|linkedin|facebook|instagram|blog|nieuwsbrief|werkkamer)[^.?!]*\bplaats(?:en|t)?\b|\bplaats(?:en|t)?\b[^.?!]*\b(?:forum|site|website|linkedin|facebook|instagram|blog|nieuwsbrief|werkkamer)`)],   // wv4738: eigen reden (was versturen); plaatsen alleen op een site/forum
  ['versturen', new RegExp([
    String.raw`(?<!be|aan|bij)stuur|(?<!aan|bij)sturen|\b(?:ver|door|toe|op|uit|terug|mee)?zend`,
    String.raw`\b(?:e-?)?mail(?:en|t|de|den)\b|\bsms(?:en|t|te|ten)\b|\bapp(?:en|je|jes|t)\b|whatsapp(?:en|t)\b`,
    // wv4738 (K1): publiceren is een eigen reden (hieronder, vóór versturen); 'plaatsen' telt niet meer (in Todoist of de vault plaatsen is
    // intern; op een site/forum vangt het publiceren-patroon); doorgeven alleen met een ontvanger buiten David/Socev/machinekamer.
    String.raw`\bdelen\b|\bdeel\b[^.?!]*\b(?:met|aan)\b|\bgedeeld|doorge(?:ef|ven)(?!luik)[^.?!]*` + APP_ONTVANGER + String.raw`|\bgeef\b[^.?!]*\bdoor\b[^.?!]*` + APP_ONTVANGER,
    String.raw`declareer|declareren|gedeclareerd`,
    String.raw`laten weten|laat\b[^.?!]*\bweten\b|informe|\breageren\b|\breageer\b[^.?!]*\bop\b|beantwoord|uitnodig|nodig\b[^.?!]*\buit\b`,
    String.raw`aanmeld|afmeld|\bmeld\b[^.?!]*\b(?:aan|af)\b|\bmeld(?:en|t)?\b[^?!\n]*\bbij\b(?!\s+(?:jou|mij|david|socev)\b)|inschrijv|uitschrijv|schrijf (?:je|jou|hem|haar|ons|hen|me|mij)\b[^.?!]*\b(?:in|uit)\b`,
    String.raw`toezeg|zeg\b[^.?!]*\btoe\b|namens|\b(?:onder)?teken(?:en|t)?\b|\bbel(?:len|t)?\b|terugbel|accept|indien|dien\b[^.?!]*\bin\b|aanvra`,
  ].join('|'))],
  // wv4738 (K1): de ontvanger-patronen (bericht/concept/antwoord aan X, iets vragen aan X) tellen niet bij een voorbereiding (concept
  // klaarzetten, opstellen, voorbereiden) zonder hard verzendwerkwoord: dan gaat er niets weg; het versturen zelf vraagt later zijn eigen Ja.
  ['versturen', new RegExp([String.raw`vraag\b[^.?!]*` + APP_ONTVANGER, APP_BERICHT + String.raw`[^.?!]*` + APP_ONTVANGER, APP_ONTVANGER + String.raw`[^.?!]*` + APP_BERICHT].join('|')), 'voorbereid'],
  ['verwijderen', /verwijder|\bwis(?:sen|t)?\b|schrap|weggooi|gooi\b[^.?!]*\bweg\b|vernietig|archive|leeg(?!lo[o]?p)|opruim|ruim\b[^.?!]*\bop\b|opschon|schoon\b[^.?!]*\bop\b|weghal|haal\b[^.?!]*\bweg\b|\bweg\b|\beruit\b|afhal|\bhaal\b[^.?!]*\baf\b|\b(?:haal|halen)\b[^.?!]*\buit\b|\buit\b[^.?!]*\b(?:halen|haal|gehaald)\b|overschrijf|overschrijv|formatte|inkort|\bkort\b[^.?!]*\bin\b|annule|\bzeg\b[^.?!]*\b(?:af|op)\b|afzeg|opzeg|intrek|trek\b[^.?!]*\bin\b|beeindig/, 'intern'],
  // Vervangen, stoppen, uitzetten, afsluiten en ontkoppelen alleen als er iets van David in de vraag staat (APP_DAVID_RE): dan raakt het
  // zijn gegevens (back-ups, mail, Todoist); anders is het een technische handeling.
  ['verwijderen', /vervang|\bstop(?:pen|t)?\b|uitzet|zet\b[^.?!]*\buit\b|afsluit|sluit\b[^.?!]*\baf\b|ontkoppel/, 'david'],
  ['agenda', /agenda|afspra|inplan|plan\b[^.?!]*\bin\b|verzet|verplaats|reserve|\bboek|verschuif|schuif\b[^.?!]*\bop\b/, 'naam'],
  // wv4738 (K1, David 9-12-2026: vingerafdruk alleen bij betalen, niet bij elk geldwoord): alleen betaalwerkwoorden. Weg: factuur,
  // declaratie, geld, €, euro, bedrag, abonnement, contract (een vraag óver geld of de Facturen-app voert niets uit); declareren = versturen.
  ['geld', /betaal|betalen|overmaak|overmaken|maak\b[^.?!]*\bover\b|bestel|\bkoop|kopen|aanschaf|incass|voldoe|kwijtschel/, 'naam'],
  // wv2347: een Ja die de grondregels wijzigt (grondwet, bevoegdheden, privacy- of patiëntregels) vraagt altijd een vingerafdruk, ook als de
  // vraag geen woord over versturen/verwijderen/agenda/geld bevat (3-11: Ja op "Grondwet 3 — mag Intake een vermoeden van patiëntgegevens
  // zonder vraag doorlaten?" kwam zonder). Als laatste, zodat de reden van bestaande vragen niet verandert. Tweede slot: herkomst.grondwet.
  ['grondwet', /grondwet|grondregel|toestemming(?:en|s)register|\bbevoegdhe(id|den)\b|patientgegeven|patientdata|persoonsgegeven|privacyregel|privacyfilter|privacycontrole|privacygrens|patientpoort|patientcontrole/],
];
// wv2433: opruimen van eigen machinekamer-werk is geen verwijderen van Davids gegevens. Alleen als er zo'n werkwoord in de vraag staat en
// niets dat van David is (mail, agenda, bestanden, rijen in zijn apps, back-ups, accounts, BSN, of 'je'/'jou'); bij twijfel blijft het verwijderen. Opzeggen, annuleren,
// intrekken en beëindigen krijgen deze uitzondering nooit.
const APP_INTERN_RE = /proefbestand|proefpagina|proefkopie|proefrij|testbestand|wegwerp|werkbestand|werkmap|werkboom|werkbomen|worktree|werkkopie|tussenbestand|logdump|logarchief|sleutelkopie|eigen kopie|\bwv\d{2,5}\b|mk-scripts/;
const APP_DAVID_RE = /mail|agenda|afspra|todoist|\btaak|\btaken\b|notitie|dossier|vault|second ?brain|\bdrive\b|foto|contact|document|\bscan|back-?up|reservekopie|immich|album|factu|transactie|concept|bericht|\bchat|whatsapp|\bpagina|\brij(?:en)?\b|\bjouw\b|herinnering|patient|genoom|\bdna\b|account|\bbsn|privacy|workflow|annule|opzeg|afzeg|\bzeg\b|intrek|\btrek\b|beeindig/;
const APP_JIJ_RE = /\b(?:je|jou|jouw|jullie|david)\b/;
// wv2907 (nazorg ML5, meting wv2904): de App-naam 'Facturen' (geld: factur) en de knopnaam 'Verplaats' (agenda: verplaats) maakten
// bouw- en ontwerpvragen gevoelig ("Facturen op de pc — werktafel met tabel?", "Intake stap 5 — Geschiedenis met Verplaats bouwen?").
// Smalle uitzondering, alleen voor agenda en geld, en alleen als ALLES klopt (anders gevoelig, fail-closed):
// - één regel, geen voorstel erbij (Codex-review MOET 1: een opdracht in 'Voorstel: Verplaats …' is geen knopnaam);
// - elk woord staat in APP_NAAM_WOORDEN (vaste lijst App-, scherm- en vulwoorden; Codex MOET 2: een onbekend werkwoord als
//   'kwijtschelden' of 'bijwerken' houdt de vraag gevoelig), met minstens één scherm- of bouwwoord en geen blokwoord;
// - de naam staat op naamplek: de App aan het begin vóór het gedachtestreepje, de knop met hoofdletter na 'knop'/'met' of tussen
//   aanhalingstekens. Alleen de naam wordt weggelaten en de oorspronkelijke regex opnieuw getoetst. De geldregex zelf blijft gelijk.
const APP_NAAM_APP_RE = /^\s*(?:ovis\s+)?facturen(?:-app)?(?:\s+op\s+(?:de\s+|het\s+|je\s+)?(?:pc|laptop|telefoon|tablet|werk-pc))?\s*[—–-]\s/i;
const APP_NAAM_KNOP_RE = /(?:(?<=\b(?:knop|knoppen|met)\s+)Verplaats|['"‘’“”]Verplaats['"‘’“”])(?![\p{L}\p{N}])/gu;
const APP_NAAM_UI_RE = /\b(?:vormgeving|opmaak|werk(?:tafel|bank)|inklappen|tabel|kolom(?:men)?|scherm|(?:groeps)?knop(?:pen)?|weergave)\b/;
const APP_NAAM_BOUW_RE = /\b(?:bouw(?:en|t)?|inbouwen|inrichten)\b/;
const APP_NAAM_BLOK = /€|\beuro|bedrag|betaal|betalen|betaling|\biban\b|rekening|overmaak|overmaken|incass|declar|\bfactuur\b|boekhoud|\bsepa\b|leverancier|stuur|sturen|zend|mail|verwijder|\bwis|\bweg|afspra|agenda|\bboek(?:en|t)?\b|bestel|\bkoop|kopen|abonnement|contract|\bgeld\b|keuze/;
const APP_NAAM_WOORDEN = new Set(('facturen facturen-app intake ovis app socev-app geschiedenis stap verplaats ' +
  'gesprek vanzelf inklappen kolom kolommen werktafel werkbank tabel knop knoppen groepsknoppen scherm weergave vormgeving opmaak bouwen inbouwen inrichten ' +
  'op de het je pc laptop telefoon tablet werk-pc met en voor in zal ik mag een zo twee drie vier').split(' '));
function appGevoeligZonderNaam(n, t, re) {
  if (/[\r\n]/.test(n.trim()) || APP_NAAM_BLOK.test(t)) return false;
  // Codex-review ronde 2: alleen a-z, cijfers, spaties en gewone leestekens; elk ander teken (ook niet-Latijnse letters) = gevoelig
  if (!/^[a-z0-9 ?.,:'"\u2018\u2019\u201c\u201d\u2014\u2013-]+$/.test(t.trim())) return false;
  const woorden = t.split(/[^a-z0-9-]+/).filter((w) => /[a-z0-9]/.test(w));
  if (!woorden.length || !woorden.every((w) => APP_NAAM_WOORDEN.has(w) || /^\d{1,2}$/.test(w))) return false;
  const ui = APP_NAAM_UI_RE.test(t);
  let n2 = ui ? n.replace(APP_NAAM_APP_RE, 'app — ') : n;
  if (ui || APP_NAAM_BOUW_RE.test(t)) n2 = n2.replace(APP_NAAM_KNOP_RE, 'knop');
  if (n2 === n) return false;
  return !re.test(n2.toLowerCase());
}
// wv4738 (K1): voorbereiden zonder verzenden, en de vorm van het doorgeefluik (wv1267: die Ja zet alleen één werkvoorraadrij met een vaste
// opdrachttekst van de pod; wat die klus daarna verstuurt, betaalt of verwijdert vraagt een eigen kaart of vraag met vingerafdruk).
const APP_VOORBEREID_RE = /concept|klaarzet|klaar te zetten|\bzet\b[^.?!]*\bklaar\b|opstel|\bstel\b[^.?!]*\bop\b|voorbereid|\bbereid\b[^.?!]*\bvoor\b/;
const APP_HARD_VERZEND_RE = /(?<!be|aan|bij)stuur|(?<!aan|bij)sturen|\b(?:ver|door|toe|op|uit|terug|mee)?zend|\b(?:e-?)?mail(?:en|t|de|den)\b|\bsms(?:en|t|te|ten)\b|\bapp(?:en|t)\b|whatsapp(?:en|t)\b|publice/;
const APP_DOORGEEF_VRAAG_RE = /^[*_\s]*zal ik dit op de werklijst van de machinekamer zetten\s*:/;
function appGevoelig(tekst) {
  const n = String(tekst || '').normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const t = n.toLowerCase();
  if (!t.trim()) return 'onleesbaar';   // fail-closed
  if (APP_DOORGEEF_VRAAG_RE.test(t)) return null;   // wv4738: doorgeefvraag = op de werklijst, geen handeling
  for (const [reden, re, uitz] of APP_GEVOELIG) {
    if (!re.test(t)) continue;
    if (uitz === 'voorbereid' && APP_VOORBEREID_RE.test(t) && !APP_HARD_VERZEND_RE.test(t)) continue;   // wv4738
    if (uitz === 'intern' && APP_INTERN_RE.test(t) && !APP_DAVID_RE.test(t) && !APP_JIJ_RE.test(t)) continue;   // review MOET 2: 'je'/'jou' = van David, fail-closed
    if (uitz === 'david' && !APP_DAVID_RE.test(t)) continue;
    if (uitz === 'naam' && appGevoeligZonderNaam(n, t, re)) continue;   // wv2907
    return reden;
  }
  return null;
}
// wv4738 (systeemreview K1, David Ja 9-12-2026): de vingerafdruk hoort bij de handeling, niet bij een woord. De pod kent de handeling uit
// een veld: kaartveld herkomst.handeling (werkvoorraad.py --voor-jou "handeling", databank mk_voor_jou_van_wv), de regel "HANDELING: <klasse>"
// onder Socevs vraagregel, voorstel.handeling op de Besluitenpagina (besluiten.js) en de routes zelf (appVersOk). Een expliciete klasse kan
// alleen strenger maken; zonder klasse blijft appGevoelig hierboven het (smalle) vangnet. Onbekende waarde = 'onleesbaar' (fail-closed).
// Reden-namen blijven het bestaande vocabulaire waar dat er al was (betalen -> geld, toestemmingenregister -> grondwet). Ontwerp + review:
// mk-scripts/systeemreview-0812/bouw/k1/.
const APP_HANDELINGEN = { versturen: 'versturen', betalen: 'geld', verwijderen: 'verwijderen', publiceren: 'publiceren', sleutel: 'sleutel', toestemmingenregister: 'grondwet', agenda: 'agenda' };
function appHandelingReden(v) {
  if (v === undefined || v === null) return null;
  const k = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(APP_HANDELINGEN, k) ? APP_HANDELINGEN[k] : 'onleesbaar';
}
const APP_HANDELING_REGEL_RE = /^[^\S\n]*[*_]*HANDELING:[*_]*[^\S\n]*([^\n]*)$/gim;
// Alle HANDELING-regels in Socevs bericht; geen = null; één onbekende of twee verschillende = de strengste (onbekend = onleesbaar).
function appVraagHandeling(raw) {
  let uit = null, m;
  const rang = { agenda: 1, versturen: 2, verwijderen: 2, publiceren: 2, geld: 3, sleutel: 3, grondwet: 4, onleesbaar: 4 };
  APP_HANDELING_REGEL_RE.lastIndex = 0;
  while ((m = APP_HANDELING_REGEL_RE.exec(String(raw || '')))) {
    const r = appHandelingReden(m[1].replace(/[*_`.]+/g, ' ').trim());
    if (!uit || (rang[r] || 4) > (rang[uit] || 4)) uit = r;
  }
  return uit;
}
// Getypte tekst mag geen knopdruk of andere herkomstmarkering nabootsen: Socev herkent een bevestigde knop aan een beurt die
// begint met "[APP] [KNOP] David drukte JA" (Fable-ontwerpreview wv135 #2). Regels die met zo'n markering beginnen krijgen
// "(getypt) " ervoor; de weergave in de app houdt Davids eigen tekst.
// wv264: een beurt van de telefoon (/tel) krijgt "(gesproken)" in plaats van "(getypt)"; [AUTO] kan dus ook niet nagebootst worden.
function appOntmasker(t, merk) {
  // Eerst normaliseren: onzichtbare opmaaktekens (zero-width, BOM, zachte afbreking, woordverbinder) weg en NFKC (vol-breedte ［ -> [),
  // anders glipt "​[KNOP]" erdoor (Fable-review diff wv135 #2). Daarna ELKE markering, waar ook in de tekst (ook na "> " of
  // "**"), en niet alleen aan het begin van een regel.
  return String(t).replace(/\p{Cf}/gu, '').normalize('NFKC')
    .replace(/\[(\s*)(KNOP|APP|AUTO|REPLY OP VRAAG|ANTWOORD\s*OP|FILES-PORTAAL|MACHINEKAMER|Systeem|WERKVOORRAAD|HEARTBEAT|OPEN)\b/gi, '(' + (merk || 'getypt') + ') [$1$2');   // wv628: ANTWOORD OP; wv1712: OPEN (Socev stuurt de weergave, § 3.6)
}

function appUitvoer(j) {
  const r = (j && j.result) || {};
  let out = typeof r.output === 'string' ? r.output : '';
  if (r.output_file) { try { out = fs.readFileSync(r.output_file, 'utf8'); } catch (e) { out = ''; } }
  return out.trim();
}
function appKlok(iso) {
  try { return new Date(iso || Date.now()).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }); }
  catch (e) { return new Date(iso || Date.now()).toISOString().slice(11, 16); }
}

function appRolOk() {
  // Alleen de actieve kant neemt beurten aan (zoals /run via rolPoort); na een processtart hooguit even wachten op de eerste lezing.
  if (S.rol.eerste) return Promise.resolve(rolPrimair());
  let t = null;
  return Promise.race([S.rolEerste, new Promise(function (r) { t = setTimeout(r, S.ROL_START_WACHT_MS); })])
    .then(function () { clearTimeout(t); return rolPrimair(); });
}
function appLopend(kanaal) {
  return Object.keys(jobs).some(function (id) { const j = jobs[id]; return j.app && !j.eigen_rij && j.app.kanaal === kanaal && (j.status === 'pending' || j.status === 'running'); });
}

// beurt_id -> job, 24 u; in het geheugen en (best effort) op schijf, zodat ook een herhaling na een herstart geen tweede beurt geeft.
function appBeurtIds() {
  if (!appStaat.beurtIds) {
    // kapot bestand: verder met het geheugen (een beurt mag niet blokkeren), maar niet stil (Fable-review wv56 #9)
    try { appStaat.beurtIds = appLeesStreng(APP_BEURTEN, {}); } catch (e) { logError('app-beurten', e); appStaat.beurtIds = {}; }
  }
  const nu = Date.now(), m = appStaat.beurtIds;
  Object.keys(m).forEach(function (k) { if (!m[k] || nu - m[k].t > 86400000) delete m[k]; });
  return m;
}
function appVragen() { return appLeesStreng(APP_VRAGEN, {}); }
// wv3931 (2C77, David Ja 22-11 18:26): de wissel naar Telegram (naar_telegram, voorlopig/bevestig/terug, schaduwvraag) is weg; een
// vraag van Socev in de app wordt altijd in de app beantwoord. Oude velden naar_telegram* in vragen.json en berichten.json tellen niet meer.
function appVragenSchrijf(v) {
  const nu = Date.now();
  Object.keys(v).forEach(function (k) { if (!v[k] || nu - Date.parse(v[k].t || 0) > APP_LOG_MS) delete v[k]; });
  appSchrijfJson(APP_VRAGEN, v);
  if (typeof S.appPoetsPlan === 'function') S.appPoetsPlan();   // wv5086: een vraag beantwoord = precies dat seintje van de telefoon
}

// Geschiedenis: asynchroon en fail-open. Een schrijffout raakt nooit de beurt of Telegram (bouwplan § 4.7, review #8).
function appLogPad(kanaal) { return path.join(APP_LOG_DIR, kanaal + '.jsonl'); }
async function appLogSchrijf(kanaal, o) {
  try {
    await fs.promises.mkdir(APP_LOG_DIR, { recursive: true, mode: 0o700 });
    await fs.promises.appendFile(appLogPad(kanaal), JSON.stringify(o) + '\n', { mode: 0o600 });
    const dag = new Date().toISOString().slice(0, 10);
    if (appStaat.logOpgeschoond[kanaal] !== dag) {
      appStaat.logOpgeschoond[kanaal] = dag;
      const grens = Date.now() - APP_LOG_MS;
      const regels = (await fs.promises.readFile(appLogPad(kanaal), 'utf8')).split('\n').filter(Boolean);
      const blijf = regels.filter(function (l) { try { return Date.parse(JSON.parse(l).t) >= grens; } catch (e) { return false; } });
      if (blijf.length < regels.length) {
        const tmp = appLogPad(kanaal) + '.nieuw.' + process.pid;
        await fs.promises.writeFile(tmp, blijf.map(function (l) { return l + '\n'; }).join(''), { mode: 0o600 });
        await fs.promises.rename(tmp, appLogPad(kanaal));
      }
    }
    return true;
  } catch (e) { logError('app-log', e); return false; }
}
async function appLogLees(kanaal) {
  const t = await fs.promises.readFile(appLogPad(kanaal), 'utf8');
  return t.split('\n').filter(Boolean).map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}

// Na afloop van een app-beurt: vraag vastleggen (alleen job:hash), antwoord in de geschiedenis, en pas dán "opgehaald"
// (een dichte app houdt een uitrol dan niet op; § 4.5).
async function appNaBeurt(jobId) {
  // wv716 (Fable wv703 C2): het register altijd leeg, ook als de regel in het app-log niet lukte (de app toont het antwoord
  // dan uit het geheugen); anders pakt de opvangronde na een latere herstart een beurt op die David al beantwoord zag.
  try {
    const j = jobs[jobId];
    if (!j || !j.app) return;
    const r = j.result || {};
    const out = appUitvoer(j);
    const vraag = appVraagVan(j.app.kanaal, out);
    if (vraag) {
      // gevoelig één keer bepalen en vastleggen (Fable-ontwerpreview wv135 #6); een rij zonder dit veld (ouder) telt als gevoelig
      try { const v = appVragen(); v[jobId + ':' + vraag.hash] = appVraagRij(vraag, out, j.app.kanaal, new Date().toISOString(),
        j.app.voorpostParkeer ? { voorpost: { bericht: String(j.app.tekst || '').slice(0, 4000), getypt: appKlok(new Date(j.created).toISOString()) } } : undefined); appVragenSchrijf(v); }   // wv4179: + eigen knoppen; wv4199: geparkeerde wedervraag
      catch (e) { logError('app-vragen', e); }
    }
    j.app.vraag = vraag;
    if (r.ok !== false && out && !j.app.zelf && !j.app.snel) S.appChatLog(j.app.kanaal, [{ rol: 'socev', ts: Date.now(), tekst: out }]);   // wv171; wv4598: de zelf-route schreef hem al
    const goed = await appLogSchrijf(j.app.kanaal, { t: new Date().toISOString(), job_id: jobId, beurt_id: j.app.beurt_id, soort: j.app.soort,
      getypt: new Date(j.created).toISOString(), antwoord_op: j.app.antwoord_op || undefined,   // wv628: typtijd (sorteren) en Antwoord hierop
      apparaat: j.app.apparaat, tekst: j.app.tekst, invoer: (j.app.invoer && j.app.invoer.length) ? j.app.invoer : undefined, antwoord: out, ok: r.ok !== false, fout: r.ok === false ? String(r.error || 'onbekend').slice(0, 200) : undefined,
      vraag_hash: vraag ? vraag.hash : undefined, bestanden: Array.isArray(r.files) ? r.files.map(function (f) { return f && f.name; }).filter(Boolean) : [],
      open: j.app.open || undefined, draad: j.app.draad || undefined, over: j.app.over || undefined, fasen: j.fasen || undefined, snel: j.app.snel || undefined, voorpost: typeof S.voorpostLogVeld === 'function' ? S.voorpostLogVeld(j, jobId) : undefined });   // wv4199: eerste reactie (tekst die David zag) + tijden/kosten   // wv1712: alleen het veld; uitgeleverd alleen aan j.app.apparaat (appGeschiedenis); wv3156: draad; wv4180: fasen (alleen tijden)
    j.app.gelogd = goed;
    // wv5246: een beurt uit de eigen rij (de auto) kent het hoofdgesprek nog niet; dat hoort hem bij zijn volgende beurt (snelStaart)
    if (j.eigen_rij && !j.app.snel && r.ok !== false && out && typeof S.snelOnthoud === 'function') S.snelOnthoud(j.app.kanaal, j.app.tekst, out, 'in de auto');
    // wv3156: een antwoord van OVIS NZa wordt (of komt in) een vraagdraad; fail-open, het app-log blijft de bron (lijst() haalt in)
    if (j.app.kanaal === 'ovis-nza' && S.NZA_VRAGEN) {
      S.NZA_VRAGEN.naAntwoord({ job_id: jobId, soort: j.app.soort, tekst: j.app.tekst, getypt: new Date(j.created).toISOString(), t: new Date().toISOString(),
        antwoord: out, ok: r.ok !== false, fout: r.ok === false ? String(r.error || 'onbekend').slice(0, 200) : undefined, draad: j.app.draad || undefined })
        .catch(function () { logError('nza-vragen', new Error('opslaan na beurt faalde')); });
    }
    // wv264: een beurt van de telefoon zet eerst zijn uit-item op schijf; pas dan telt hij als opgehaald (anders gooit een
    // uitrol het antwoord tussen klaar en bewaard weg). Luistert de telefoon, dan geen seintje: het antwoord klinkt al.
    const telGoed = j.app.soort === 'tel' ? S.telNaBeurt(jobId, out, r.ok !== false) : true;
    if (goed && telGoed && !j.opgehaald) j.opgehaald = Date.now();
    if (!(j.app.soort === 'tel' && S.telLuistert(j.app.tel))) S.appPushNaBeurt(jobId);   // fase 5c: seintje als de app het antwoord niet binnen 20 s ophaalt
    if (j.app.kanaal === 'hoofd' && typeof S.lijstDichtStil === 'function') S.lijstDichtStil('beurt');   // wv5063: wat Socev net sloot, meteen uit het lijstje
  } finally { S.appLopendWeg(jobId); }
}

// wv277 (hoofdkanaal-bouwplan § 4.8): een beurt uit Telegram (/run met bron "telegram": *Claude via Telegram* en *Claude Debug via
// Telegram*) ook in het app-log, zodat het gesprek in de app compleet is. Na afloop, asynchroon en fail-open (een schrijffout raakt
// de Telegram-beurt nooit); geen seintje, geen vraag in vragen.json (de knoppen staan in Telegram), geen chat_log (dat doet n8n al).
// Alleen hoofdkanaal en machinekamer in de vault-werkmap, nooit 'lezen', niet bij de noodstop. Van de machinekamer alleen Davids deel van de prompt.
const APP_SPIEGEL_MAX = 20000, APP_SPIEGEL_ANTWOORD_MAX = 60000;   // antwoord: zelfde grens als /bericht (Fable § 8 #9)
function appSpiegelTekst(kanaal, prompt) {
  let t = String(prompt || '');
  const m = '\nDe vraag van David:\n', i = t.indexOf(m);
  if (kanaal === 'machinekamer' && t.indexOf('[MACHINEKAMER]') === 0 && i >= 0) t = t.slice(i + m.length);
  return t.length > APP_SPIEGEL_MAX ? t.slice(0, APP_SPIEGEL_MAX) + ' …' : t;
}
async function appTelegramSpiegel(jobId, prompt, files) {
  const j = jobs[jobId];
  if (!j || j.bron !== 'telegram' || j.app || j.gereedschap || j.workspace !== DEFAULT_WS) return false;   // GHAWA/Jimmy: eigen werkmap, nooit hier
  const kanaal = S.APP_KANAAL_VAN_CHAT[j.chat_id];
  if (APP_KNOP_KANALEN[kanaal] !== true || fs.existsSync(APP_UIT)) return false;   // hoofd en machinekamer (Fable wv277 #7)
  const r = j.result || {};
  let antwoord = appUitvoer(j);
  if (antwoord.length > APP_SPIEGEL_ANTWOORD_MAX) antwoord = antwoord.slice(0, APP_SPIEGEL_ANTWOORD_MAX) + ' …';
  return appLogSchrijf(kanaal, { t: new Date(j.done_at || Date.now()).toISOString(), getypt: new Date(j.created || j.done_at || Date.now()).toISOString(), job_id: jobId, soort: 'telegram', tekst: appSpiegelTekst(kanaal, prompt),
    invoer: Array.isArray(files) && files.length ? files.map(function (f) { return f && String(f.name || '').slice(0, 200); }).filter(Boolean) : undefined,
    antwoord: antwoord, ok: r.ok !== false, fout: r.ok === false ? String(r.error || 'onbekend').slice(0, 200) : undefined,
    bestanden: Array.isArray(r.files) ? r.files.map(function (f) { return f && f.name; }).filter(Boolean) : [] });
}

function appStartBeurt(a, kanaal, promptTekst, meta) {
  // Een verzoek dat vóór de noodstop door de poort kwam en pas daarna hier aankomt, start niets (Fable-review wv89 #3).
  if (fs.existsSync(APP_UIT)) return { fout: 'noodstop' };
  const chatId = APP_KANALEN[kanaal];
  let prompt = '[APP] ' + promptTekst;
  // wv3227: OVIS Code — werkbestanden eerst in orde (anders start de beurt niet, § 5f.4), dan de vaste kop uit de release
  const codeId = codeIdVanKanaal(kanaal);
  const codeDr = codeDraadVanKanaal(kanaal);   // wv3243: draad onder de app
  if (codeId) {
    if (!S.CODE_POD.codeWerkToets(codeId).ok) return { fout: 'werkbestanden' };
    if (codeDr) {
      const x = CODE_WERK.draadLees(codeDr.id, codeDr.d);
      if (!x) return { fout: 'werkbestanden' };
      if (x.gesloten) return { fout: 'draad dicht' };
      prompt = S.CODE_POD.codeKopMet(CODE_APPS.draadKop(codeDr.id, codeDr.d, x.titel, x.doel, CODE_WERK.werkmap(codeId)), S.CODE_POD.codeDraadBlok(codeDr.id, x)) + '\n' + prompt;
    } else prompt = S.CODE_POD.codeKopMet(CODE_APPS.kop(codeId, CODE_WERK.werkmap(codeId)), S.CODE_POD.codeOverzicht(codeId)) + '\n' + prompt;   // wv3243: STAND + regel per draad
  }
  if (kanaal === 'cijfer-meester') prompt = APP_CM_KOP + '\n' + prompt;   // wv200: kop vóór [APP], geen omlijsting
  if (kanaal === 'ovis-nza') prompt = APP_NZA_KOP + '\n' + prompt;   // wv3087: idem
  if (kanaal === 'machinekamer') {
    const om = appOmlijsting();
    if (!om) return { fout: 'omlijsting' };
    prompt = om + '\n' + prompt;
  }
  const keuze = resolveKeuze({});
  if (keuze.fout) return { fout: 'brein' };
  const jobId = meta.job_id || crypto.randomBytes(8).toString('hex');   // wv405: een knopdruk legt zijn job vooraf vast
  // Bestanden (wv99): vóór de wachtrij naar io/<job>/in, zodat een schrijffout hier terugkomt in plaats van stil te
  // verdwijnen (bouwplan § 4.7). Harde koppeling: lukt er één niet, dan staat alles nog klaar voor een nieuwe poging.
  if (meta.upload) {
    const indir = path.join(APP_IO, jobId, 'in');
    try {
      fs.mkdirSync(indir, { recursive: true, mode: 0o700 });
      // Merkteken: draait deze beurt nooit (herstart, 24-uursopruiming), dan ruimt appIoOpruim de map op (Fable-review wv99 M1).
      fs.writeFileSync(path.join(APP_IO, jobId, S.APP_IO_MERK), '', { mode: 0o600 });
      meta.upload.lijst.forEach(function (x) {
        const van = path.join(meta.upload.dir, String(x.n)), naar = path.join(indir, x.doel);
        // wv1343: kopie: true (scan uit de Intake-blobopslag) = altijd een eigen inode; loperJobmap zet een ACL voor socev op de jobmap,
        // en die mag nooit op de blob zelf komen (Opus-review wv1343 MOET 2)
        if (meta.upload.kopie === true) fs.copyFileSync(van, naar, fs.constants.COPYFILE_EXCL);
        else { try { fs.linkSync(van, naar); } catch (e) { if (e && e.code === 'EXDEV') fs.copyFileSync(van, naar, fs.constants.COPYFILE_EXCL); else throw e; } }
      });
    } catch (e) {
      logError('app-upload-zet', e);
      try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e2) {}
      return { fout: 'bestanden' };
    }
  }
  // wv5246 (David 27-12: drie vragen uit de auto stonden vier minuten achter een lange beurt): meta.eigen = eigen sessie én eigen rij. Rechten, kanaal en
  // geschiedenis blijven die van het hoofdgesprek; processJob geeft een overzicht van dat gesprek mee, en het hoofdgesprek hoort achteraf wat er gezegd is.
  jobs[jobId] = { status: 'pending', created: Date.now(), workspace: DEFAULT_WS, chat_id: chatId, runtime: keuze.runtime, sessie_eigen: meta.eigen || undefined, eigen_rij: meta.eigen ? true : undefined,
    app: { kanaal: kanaal, apparaat: a.id, beurt_id: meta.beurt_id || null, soort: meta.soort, tekst: meta.tekst, tel: meta.tel || undefined,
      herpakt: meta.herpakt || undefined,   // wv5301
      invoer: meta.upload ? meta.upload.lijst.map(function (x) { return x.doel; }) : (Array.isArray(meta.invoer) ? meta.invoer : []), rij: meta.rij || undefined, antwoord_op: meta.antwoord_op || undefined,
      antwoord_op_eigen: meta.antwoord_op ? meta.antwoord_op_eigen === true : undefined,   // wv4703: citeert David een antwoord van Socev zelf?
      antwoord_op_socev: meta.antwoord_op ? meta.antwoord_op_socev === true : undefined,   // wv4950: of een eigen bericht van Socev (ochtendbericht …)
      anders: meta.soort === 'knop' && typeof meta.anders === 'string' && meta.anders.trim() ? meta.anders : undefined,   // wv4843: Davids Anders-toelichting (alleen uit appKnop)
      knop: meta.soort === 'knop' && meta.knop ? meta.knop : undefined,   // wv5297: {keuze, vraag} van Davids Ja/Anders in het gesprek (alleen uit appKnop)
      draad: (kanaal === 'ovis-nza' && meta.draad) || undefined, over: (kanaal === 'hoofd' && meta.over) || undefined } };   // wv4235   // wv3156: doorvraag in een vraagdraad
  // wv628 (§ 4.2 1a): een getypt machinekamer-bericht staat tot zijn start ook op schijf (rij.json), zodat een herstart het niet
  // stil weggooit; weg bij de start (gestart), bij Haal terug en bij de noodstop.
  if (meta.rij) appRijZet(jobId, { kanaal: kanaal, apparaat: a.id, beurt_id: meta.beurt_id || null, tekst: meta.tekst, getypt: new Date(jobs[jobId].created).toISOString(), invoer: jobs[jobId].app.invoer });
  // Zelfde wachtrij als /run: een Telegram-bericht en een app-bericht in hetzelfde gesprek lopen na elkaar.
  enqueue(sessionKey(DEFAULT_WS, meta.eigen || chatId), function () {
    // Nog in de wachtrij toen de noodstop kwam: vervalt, ook als de app intussen weer aan staat (Fable-review wv89 #3).
    const j = jobs[jobId];
    if (!j) { try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {} if (meta.bijVerval) meta.bijVerval(); if (meta.rij) appRijWeg(jobId); return Promise.resolve(); }   // al opgeruimd: processJob zou niets wissen
    const vervalt = function () {
      if (j.app.snel) return true;   // wv5214: de middenweg gaf het antwoord al (snel-antwoord.js middenKlaar)
      if (j.app.teruggehaald) return true;   // wv628: Haal terug heeft de beurt al afgesloten en opgeruimd (appRijTerug)
      // wv628: een getypt bericht uit de rij start niet meer als deze kant intussen passief is (wissel naar de reservekant): de
      // vault-sync staat hier dan stil. Niet verwerkt, net als na een herstart. Bewust alleen voor getypte berichten (review #12):
      // knopdrukken in de rij en Telegram-beurten lopen zoals vóór wv628 door; een vals passief (Supabase > 180 s weg) kost hier
      // hooguit een bericht dat David opnieuw stuurt.
      if (meta.rij && !rolPrimair()) {
        j.status = 'done'; j.done_at = Date.now(); j.opgehaald = true;
        j.result = { ok: false, error: 'niet verwerkt, stond in de rij (Socev wisselde naar de andere kant)' };
        j.app.rijVerloren = true;   // de regel in het log schrijft appRijVerlorenLog, niet de geschiedenis uit het geheugen
        try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {}
        appRijVerlorenLog(jobId, { kanaal: kanaal, apparaat: j.app.apparaat, beurt_id: j.app.beurt_id, tekst: j.app.tekst, getypt: new Date(j.created).toISOString(), invoer: j.app.invoer }, 'andere kant')
          .then(function (ok) { j.app.gelogd = ok; });
        appRijWeg(jobId);
        return true;
      }
      if (!j.app.noodstop && !fs.existsSync(APP_UIT)) return false;
      j.status = 'done'; j.done_at = Date.now(); j.opgehaald = true;   // opgehaald: houdt een uitrol niet op
      j.result = { ok: false, error: 'vervallen door de noodstop' };
      try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {}   // processJob ruimt dan niet op
      if (meta.bijVerval) meta.bijVerval();   // wv405: een knopdruk die vervalt, laat zijn vraag weer open
      if (meta.rij) appRijWeg(jobId);
      return true;
    };
    if (vervalt()) return Promise.resolve();
    // wv3227: OVIS Code — hooguit CODE_MAX_TEGELIJK beurten tegelijk over alle apps; tot er plek is blijft dit bericht zichtbaar in de rij
    // (wacht_op_plek). Vervalt het intussen (noodstop, Haal terug, andere kant), dan geen plek en geen start.
    const plek = codeId ? S.CODE_POD.codePlekNeem(jobId, vervalt) : Promise.resolve(true);
    return plek.then(function (kreeg) {
    if (!kreeg) return;
    // wv3227: vlak voor de start nog eens de werkbestanden (kan intussen veranderd zijn); afgekeurd = niet starten
    if (codeId && (!S.CODE_POD.codeWerkToets(codeId).ok || (codeDr && !(CODE_WERK.draadLees(codeDr.id, codeDr.d) || {}).titel))) {   // wv3243: draad weg = ook niet starten
      j.status = 'done'; j.done_at = Date.now(); j.app.gestart = true; if (meta.rij) appRijWeg(jobId);
      j.result = { ok: false, error: 'werkbestanden', output: S.CODE_POD.CODE_WERK_TEKST };
      S.CODE_POD.codePlekLos(jobId);
      try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {}
      return appNaBeurt(jobId).catch(function (e) { logError('app-na-beurt', e); });
    }
    // wv405: wat pas bij de start mag (knopdruk uit de rij: chat_log + "gestart"); geeft een staart voor de prompt. Een fout
    // hier houdt de beurt niet tegen.
    const voor = meta.bijStart ? Promise.resolve().then(meta.bijStartVoor || function () {}).catch(function (e) { logError('app-bij-start', e); }).then(function () { return vervalt() ? '' : meta.bijStart(); }).catch(function (e) { logError('app-bij-start', e); return ''; }) : Promise.resolve('');
    return voor.then(function (staart) {
      if (vervalt()) { if (S.CODE_POD) S.CODE_POD.codePlekLos(jobId); return; }
      // wv4199 (3C161): de voorpost stelde binnen de grens een niet-gevoelige wedervraag → die is het antwoord; de grondige start niet (geen sessie,
      // geen proces). Zelfde afloop als een beurt (appNaBeurt: vragenregister met eigen knoppen, chat_log-rij van Socev, app-log, seintje).
      if (j.app.voorpostParkeer) {
        j.app.gestart = true;
        if (meta.rij) appRijWeg(jobId);
        j.status = 'done'; j.done_at = Date.now();
        j.result = { ok: true, output: j.app.voorpostParkeer.tekst, files: [] };
        try { fs.rmSync(path.join(APP_IO, jobId), { recursive: true, force: true }); } catch (e) {}
        return appNaBeurt(jobId).catch(function (e) { logError('app-na-beurt', e); });
      }
      // wv628 (§ 4.2 1a, review #3): "gestart" in dezelfde tik als de laatste controle: processJob zet running pas na await
      // lessenBlok, en in dat venster mag Haal terug niet meer lukken. Vanaf hier niet meer in rij.json.
      j.app.gestart = true;
      if (meta.rij) appRijWeg(jobId);
      // wv716: vanaf hier op schijf (beurt-lopend.json), zodat een herstart deze beurt niet stil laat verdwijnen
      S.appLopendZet(jobId, function () {
        return { kanaal: kanaal, chat_id: chatId, beurt_id: j.app.beurt_id || null, soort: j.app.soort, apparaat: j.app.apparaat || null,
          tekst: String(j.app.tekst || '').slice(0, APP_SPIEGEL_MAX), getypt: new Date(j.created).toISOString(), antwoord_op: j.app.antwoord_op || undefined,
          invoer: (j.app.invoer && j.app.invoer.length) ? j.app.invoer : undefined, gestart: Date.now(), runtime: keuze.runtime, knop: meta.knop_sleutel || undefined,
          draad: j.app.draad || undefined, over: j.app.over || undefined,   // wv3156
          // wv5301: genoeg om dit bericht na een containerherstart één keer opnieuw op te pakken (appHerpak)
          opdracht: meta.soort === 'bericht' && String(meta.opdracht || promptTekst).length <= 200000 ? (meta.opdracht || promptTekst) : undefined, herpakt: meta.herpakt || undefined,
          antwoord_op_eigen: j.app.antwoord_op_eigen, antwoord_op_socev: j.app.antwoord_op_socev };
      });
      // review #8: het tussendoor-venster van het volgende bericht begint pas bij dit bericht als dit echt start
      if (j.app.tussendoorTot) { appStaat.tussendoorTot = appStaat.tussendoorTot || {}; if (!(appStaat.tussendoorTot[kanaal] > j.app.tussendoorTot)) appStaat.tussendoorTot[kanaal] = j.app.tussendoorTot; }
      // appNaBeurt NIET teruggeven: een trage schijf mag de volgende beurt (ook uit Telegram) niet ophouden (Fable-review wv56 #3)
      // wv4598: open terugmeldingen van het doorgeefluik (werklijst-Ja zonder beurt) gaan mee; weg pas als deze beurt goed afliep
      const snelTk = !meta.eigen && typeof S.snelStaart === 'function' ? S.snelStaart(kanaal, jobId) : '';   // wv5214: korte vragen die de pod intussen zelf beantwoordde
      const terugTk = kanaal === 'hoofd' && !meta.eigen && typeof S.doorgeefTerugNeem === 'function' ? S.doorgeefTerugNeem(jobId) : '';
      return processJob(jobId, prompt + (staart || '') + snelTk + terugTk, '', [], chatId, DEFAULT_WS, keuze, '').then(function () {
        if (terugTk) S.doorgeefTerugKlaar(jobId);
        if (snelTk && typeof S.snelStaartKlaar === 'function') S.snelStaartKlaar(kanaal, jobId);
        if (S.CODE_POD) S.CODE_POD.codePlekLos(jobId);
        if (codeId) S.CODE_POD.codeVaultKopieLater(codeId);   // wv3243: leeskopie in de vault na elke OVIS Code-beurt
        appNaBeurt(jobId).catch(function (e) { logError('app-na-beurt', e); });
      }, function (e) { if (terugTk) S.doorgeefTerugKlaar(jobId); if (S.CODE_POD) S.CODE_POD.codePlekLos(jobId); throw e; });
    });
    });
  });
  // Alleen een eigen klaarstaande map onder APP_UPLOAD_DIR opruimen, nooit een bronopslag. Bij de scankaart (kopie: true) is
  // meta.upload.dir de Intake-blobmap <aa>/ met ook andere originelen; die wissen kostte 26-10 zeven scans en twee mails (wv1409).
  if (meta.upload && meta.upload.kopie !== true) {
    const rel = path.relative(APP_UPLOAD_DIR, String(meta.upload.dir || ''));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) { try { fs.rmSync(meta.upload.dir, { recursive: true, force: true }); } catch (e) { logError('app-upload-weg', e); } }
    else logError('app-upload-weg', new Error('uploadmap buiten APP_UPLOAD_DIR, niet opgeruimd'));
  }
  return { job_id: jobId };
}
function appStartFout(res, st) {
  if (st.fout === 'noodstop') return appWeiger(res, 503, 'de app staat uit (noodstop)', 'app-uit (tijdens het verzoek)');
  if (st.fout === 'omlijsting') return appWeiger(res, 503, 'de machinekamer-omlijsting ontbreekt op de pod', 'omlijsting ontbreekt');
  if (st.fout === 'werkbestanden') { res._app.reden = 'werkbestanden afgekeurd'; return appStuur(res, 409, { ok: false, fout: S.CODE_POD.CODE_WERK_TEKST, werkbestanden: true }); }   // wv3227
  if (st.fout === 'draad dicht') return appWeiger(res, 409, 'deze draad is gesloten; heropen hem eerst', 'code draad dicht');   // wv3243
  if (st.fout === 'bestanden') return appWeiger(res, 500, 'de bestanden konden op de pod niet klaargezet worden; probeer het opnieuw', 'bestanden klaarzetten');
  if (st.fout === 'draad') return appWeiger(res, 409, st.melding || 'doorvragen lukt nu niet', 'draad (na wachten)');   // wv3156
  if (st.fout === 'nza-stuk') return appWeiger(res, 503, 'je stuk kon nu niet worden doorgegeven aan de machinekamer; probeer het zo nog eens', 'nza-stuk doorgeven');   // wv4223
  if (st.fout === 'rij vol') return appWeiger(res, 429, 'er staan al ' + APP_RIJ_GETYPT_MAX + ' berichten in de rij; wacht tot Socev er een heeft opgepakt', 'getypt rij vol (na wachten)');   // wv628
  return appWeiger(res, 503, 'Socev kan nu geen beurt starten; probeer het zo opnieuw', 'start ' + st.fout);
}
// Gemeenschappelijke voorwaarden voor alles wat een beurt start (bericht, knop).
// wv405: een knopdruk (rij) mag bij een bezig kanaal in de rij, hooguit APP_KNOP_RIJ_MAX tegelijk per kanaal; een getypt
// bericht niet (de app zet het invoerveld dan dicht; 409 hier is het vangnet voor een tweede apparaat).
const APP_KNOP_RIJ_MAX = 3;
const APP_KNOP_WACHT_MELD_MS = 30 * 1000;   // langer in de rij: regel in de prompt dat hij wachtte
function appKnopInRij(kanaal) {
  return Object.keys(jobs).filter(function (id) { const j = jobs[id]; return j.app && j.app.kanaal === kanaal && j.app.soort === 'knop' && j.status === 'pending'; }).length;
}
// wv628 (ontwerp parallelle draden § 4.2 1a): in de machinekamer gaat ook een getypt bericht bij een bezig kanaal in de rij, hooguit
// APP_RIJ_GETYPT_MAX tegelijk (eigen teller naast de knopdrukken; in appBeurt na de laatste await opnieuw geteld). De Cijfer-Meester
// hield toen de 409. wv2965 (David 12-11-2026, fase 1+): ook het hoofdkanaal; daar gaat Davids rij in chat_log pas bij de start (bijStart,
// zoals een knopdruk, wv405), en stond het bericht in de rij dan met zijn typtijd als ts, zodat de Poortwachter het nooit koppelt aan
// een voorstel dat Socev pas na het typen deed (en het tijdens de lopende beurt nog niet als Davids laatste rij telt).
// wv3931 (2C77, David Ja 22-11 18:26): één startpad. Ook de Cijfer-Meester en OVIS NZa zetten een getypt bericht in de rij, de
// telefoonbeurt schrijft zijn chat_log-rij pas bij de start (telHoofdStart) en de uitknop rij-getypt-uit (oude pad: chat_log bij
// binnenkomst, startend-teller, wachtlussen) is weg. De app ziet de rij aan rij_getypt in de geschiedenis.
const APP_RIJ_GETYPT_MAX = 3;
const APP_RIJ_KANALEN = { machinekamer: true, hoofd: true, 'cijfer-meester': true, 'ovis-nza': true };
(typeof CODE_IDS === 'undefined' ? [] : CODE_IDS).forEach(function (id) { APP_RIJ_KANALEN[CODE_APPS.KANAAL_VOOR + id] = true; });   // wv3227: OVIS Code zoals de machinekamer
const APP_RIJ = path.join(APP_DATA, 'rij.json');   // job -> {kanaal, apparaat, beurt_id, tekst, getypt, invoer}; alleen niet-gestarte berichten
function appRijAan(kanaal) { return APP_RIJ_KANALEN[kanaal] === true; }
// review #6: een herhaling (zelfde beurt_id) hoort ook te horen dat het bericht nog in de rij staat
function appWachtInRij(id) { const j = jobs[id]; return !!(j && j.app && j.status === 'pending' && !j.app.gestart && !j.app.teruggehaald); }
function appGetyptInRij(kanaal) {
  return Object.keys(jobs).filter(function (id) { const j = jobs[id]; return j.app && j.app.kanaal === kanaal && j.app.soort === 'bericht' && j.status === 'pending' && !j.app.teruggehaald && !j.app.gestart; }).length;   // review #7: gestart = niet meer in de rij
}
// rij.json: best effort (een schrijffout houdt de beurt niet tegen, wel gelogd). Kapot = opnieuw beginnen met dit bericht.
function appRijLees() { try { return appLeesStreng(APP_RIJ, {}); } catch (e) { logError('app-rij', e); return {}; } }
function appRijZet(jobId, x) { try { const r = appRijLees(); r[jobId] = x; appSchrijfJson(APP_RIJ, r); return true; } catch (e) { logError('app-rij', e); return false; } }
function appRijWeg(jobId) {
  try {
    if (!fs.existsSync(APP_RIJ)) return;
    const r = appRijLees();
    if (!r[jobId]) return;
    delete r[jobId];
    if (Object.keys(r).length) appSchrijfJson(APP_RIJ, r); else fs.unlinkSync(APP_RIJ);
  } catch (e) { logError('app-rij', e); }
}
// Regel "niet verwerkt, stond in de rij" in het app-log; de app zet de tekst dan terug in het invoerveld van dat apparaat (het concept
// op de pod is versleuteld met de apparaatsleutel, die de pod bij de opstart niet heeft). Bijlagen gaan niet mee terug.
function appRijVerlorenLog(jobId, x, waarom) {
  const kanaal = APP_KANALEN[x && x.kanaal] ? x.kanaal : null;
  if (!kanaal) return Promise.resolve(false);
  return appLogSchrijf(kanaal, { t: new Date().toISOString(), job_id: jobId, beurt_id: x.beurt_id || null, soort: 'rij-verloren', apparaat: x.apparaat || null,
    tekst: String(x.tekst || ''), getypt: x.getypt || undefined, invoer: Array.isArray(x.invoer) && x.invoer.length ? x.invoer : undefined, antwoord: '', ok: false,
    fout: 'niet verwerkt, stond in de rij' + (waarom ? ' (' + waarom + ')' : '') });
}
// Opstart: wat nog in rij.json staat, is in een vorig proces nooit gestart (uitrol, herstart, crash). Niet opnieuw in de rij (de
// context is dan veranderd), wel zichtbaar als "niet verwerkt" en terug in het invoerveld. Alleen wat gelogd is, gaat eruit.
async function appRijOpstart() {
  let r;
  try { r = appLeesStreng(APP_RIJ, {}); }
  catch (e) { logError('app-rij', e); try { fs.renameSync(APP_RIJ, APP_RIJ + '.kapot'); } catch (e2) {} return 0; }
  const ids = Object.keys(r).filter(function (id) { return !jobs[id]; });
  const klaar = [];
  for (const id of ids) { if (await appRijVerlorenLog(id, r[id], 'herstart')) klaar.push(id); }
  klaar.forEach(appRijWeg);
  if (ids.length) appAudit({ route: 'rij-opstart', m: '-', status: 200, apparaat: null, reden: ids.length + ' bericht(en) uit de rij niet verwerkt' + (klaar.length < ids.length ? ', ' + (ids.length - klaar.length) + ' niet te loggen' : '') });
  return klaar.length;
}
  return { APP_KNOP_RIJ_MAX, APP_KNOP_WACHT_MELD_MS, APP_RIJ_GETYPT_MAX, APP_RIJ_KANALEN, APP_SPIEGEL_ANTWOORD_MAX, appBeurtIds, appGetyptInRij, appGevoelig, appHandeling, appHandelingReden, appKlok, appKnopInRij, appLogLees, appLogPad, appLogSchrijf, appLopend, appNaBeurt, appOmlijsting, appOntmasker, appRijAan, appRijOpstart, appRijWeg, appRolOk, appStartBeurt, appStartFout, appTelegramSpiegel, appUitvoer, appVraagHandeling, appVraagKnoppen, appVraagKnoppenVeld, appVraagLeeg, appVraagRij, appVraagUit, appVragen, appVragenSchrijf, appWachtInRij };
};
