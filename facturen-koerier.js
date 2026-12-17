'use strict';
/*
 * facturen-koerier.js — de koerier van de Facturen-app (wv855, fase F4, 23-10-2026). Bouwplan: vault "01_Ontwikkeling/Facturen-app -
 * bouwplan (App, 22-10-2026).md" § 4.1, § 4.4, § 4.5 en § 7 F4; contracten in mk-scripts/facturen/overdracht-2210/contracten/
 * (koerier-api.md, bronnen.md, verzender.md); ontwerp + Fable-review vooraf: mk-scripts/facturen/fasen/F4-ontwerp.md.
 *
 * WAAROM. Facturen moeten vanzelf binnenkomen (één verzamelpostvak) en na Davids klik (Bevestigen in de App) vanzelf naar de boekhouder.
 * De koerier doet het werk tussen de App-kant en de buitenwereld: postvak lezen via het bestaande lees-luik, pdftotext (vluchtig), en de
 * bevestigde opdrachten via de n8n-verzender als Gmail-concept (modus concept, tot Davids Ja na de schaduwweek in F5).
 *
 * VORM. Eén ronde per n8n-tik (POST /facturen-ronde). Geen netwerk- of bestandsmodule: lees-luik en verzender komen als functies uit
 * server.js (io.luik, io.luikBytes, io.verzender); de stukken leest facturen-db.js. De enige procesaanroep is pdftotext met een vast pad,
 * PDF op stdin en tekst op stdout: de tekst blijft in het geheugen, gaat naar het besliskader en valt weg (nooit naar schijf, db of log).
 * CI-poort (.github/workflows/build.yml): alleen crypto, child_process (execFile van /usr/bin/pdftotext) en de Facturen-buren.
 * SCHADUW PDF-lezer (wv1431): na de transactie van een bericht of upload geeft de koerier de stukken (bytes, vluchtige tekst) en de uitkomst
 * van de kern door aan io.pdfSchaduw (server.js → pdf-lezer.js, K1: via io, zoals pdftotext). Die bepaalt zelf of het bericht naar Claude
 * mag (sinds wv3762 zonder patiëntregel) en logt alleen velden en verschilvlaggen. Niets in de app verandert; een fout daar raakt de ronde niet.
 * LIVE PDF-lezer (wv1921): staat Facturen live in pdf-lezer.json, dan leest Claude elke PDF VÓÓR de transactie (io.pdfLive; sinds
 * wv3762 zonder patiëntrem, ook bij een kenmerk of na "gewoon verwerken"; een Intake-stuk alleen met Jev onder de drempel); per document gaan model_kandidaat en de lokale tekst (ook OCR) als controle mee de kern in, en vallen daarna weg. Geen
 * antwoord, uit of het rondebudget op: de kern leest zoals voorheen alleen de tekstregels.
 * WORD → PDF (wv4879): een Intake-bijlage die een Word- (.docx) of OpenDocument-tekst (.odt) is, zet io.naarPdf (server.js → omzet.js: pandoc
 * --sandbox, Chromium zonder JS en netwerk, eigen kindproces; niets naar buiten) eerst om naar een PDF; die gaat daarna als gewone PDF door
 * dezelfde controle. Het origineel blijft in Intake (blob) en in de mail. Lukt het omzetten niet, dan telt de bijlage als niet gelezen.
 *
 * NIET ONDERHANDELBAAR. Niets gaat naar buiten zonder dat een mens Bevestigen klikte (alleen opdrachten uit de wachtrij, na verstuur_na).
 * Vóór elke verzending de consistentiecontrole (bytes opnieuw → sha256, bijlagen en vingerafdruk opnieuw uit de verse rijen, niet prive,
 * doeladres uit de entiteitentabel); wijkt iets af → geweigerd + signaal, geen nieuwe poging. Privé kan niet: de database weigert al een
 * opdracht voor prive, de koerier weigert hem nog eens. De tweede grens ligt buiten de pod (witte lijst + plafond in de verzender).
 *
 * IDEMPOTENTIE (Gmail kent geen sleutel; Fable F4 MOET 1+2). Het token (FV + factuur-id, FA + afschrift-id) staat in het onderwerp. Vóór
 * de aanroep een reservering (gecommit). Heeft deze factuur of dit afschrift ooit een reservering gehad, dan eerst zoeken (Concepten +
 * Verzonden) op het token; een treffer aan hetzelfde doeladres wordt overgenomen, er komt geen tweede. Een zoekfout is nooit "niet
 * gevonden": dan wordt er deze ronde niets verstuurd. Een time-out van de verzender is "geen resultaat": de opdracht blijft opgehaald en
 * komt na 30 min terug (dan eerst zoeken). Vóór het claimen loopt de voorronde de opgehaalde opdrachten met een reservering na, zodat
 * ook de derde poging niet stil als mislukt eindigt terwijl het concept er staat.
 */
const crypto = require('crypto');
const { execFile } = require('child_process');
const K = require('./facturen-kern.js');
const D = require('./facturen-db.js');
const F = require('./facturen.js');
const BJ = require('./facturen-bonjacht-ronde.js');   // wv3973: bonjacht op de lijsten van de boekhouder

const PDFTOTEXT = '/usr/bin/pdftotext';
const GRENS = {
  verzendingen: 8,          // claims per ronde (60–85 facturen per maand; de tik loopt elk uur)
  rondeMs: 150000,          // na 2,5 min geen nieuwe verzending meer (de n8n-knoop wacht 6 min)
  perUur: 30,               // pod-plafond (naast het plafond in de verzender): reserveringen in het laatste uur
  detectie: 40,             // tokens per ronde in de verzend-detectie (10 per zoekopdracht)
  tokensPerZoek: 10,
  // wv3074: concept verdwenen (David gooide het bewust weg) — pas na twee missers ≥ 45 min uit elkaar, alleen voor een concept dat al
  // ≥ 2 uur in Gmail hoort te staan, en nooit meer dan 3 per ronde (meer = eerder een kapot lees-luik dan Davids hand: rem, niets doen)
  conceptMinMs: 2 * 3600000,
  conceptMistMs: 45 * 60000,
  conceptWegPerRonde: 3,
  verwijderdDagen: 30,      // zo lang kijkt de detectie nog of een "weg" concept toch in Verzonden opduikt
  teLezen: 20,              // handmatige uploads per ronde
  berichten: 60,            // nieuwe mails per ronde (de rest de volgende ronde)
  bronDagen: 14,            // het postvak kijkt zo ver terug (eerste ronde) en altijd 2 dagen vóór de laatste geslaagde ronde
  bijlageBytes: 20 * 1024 * 1024,
  tekst: 200000,
  intake: 10,               // OVIS Intake-stukken per ronde (wv1919)
  handBerichten: 30,        // wv4490: met de hand verstuurde mails per ronde (de rest de volgende ronde)
  handMs: 60000,            // wv4490: de ingang loopt vóór de verzending; daarna geen nieuw bericht meer (de rest de volgende ronde)
  herkansMs: 3000,          // wv4706: een mislukte zoekvraag van postvak/met_de_hand na zo lang één keer opnieuw (o.pauzeMs in toetsen)
  waarschuwMs: 3 * 3600000, // wv4706: een losse zoekfout is een waarschuwing; staat dezelfde ≥ 3 uur achter elkaar, dan weer een fout (500)
  tellerDagen: 14,          // wv4706: meta koerier_teller bewaart rondes/ok/fout/waarschuwing per dag zo lang
};
// wv4490: de eerste ronde van de bron met_de_hand kijkt terug tot het begin van de F5-meting (23-10-2026); daarna zoals het postvak.
const HAND_START = '2026-10-23';
// wv2969 (David 12-11-2026, eisen van de Exact-Scanservice; vault 10_Zakelijk/_Gedeeld/Relaties/Exact.md): naar een entiteit met route exact
// gaat alleen de PDF (geen UBL-XML: geen bewijs dat de scanmail XML verwerkt, 0 mails van Exact sinds 9-2026), ≤ 15 MB, ≤ 150 pagina's,
// bestandsnaam ≤ 99 tekens incl. extensie en uniek binnen de mail. Wat niet past wordt geweigerd met een reden die David in Facturen ziet
// (signaal verzending mislukt); er gaat niets half naar Exact. Route mail (Acta) en de POT-afschriften blijven zoals ze waren.
const EXACT = { bytes: 15 * 1024 * 1024, paginas: 150, naam: 99 };
const OPGEHAALD_MS = K.OPGEHAALD_TIMEOUT_MS;
const TOKEN_RE = /\[ref (F[VA][0-9a-f]{16})\]/;

function nuIso(nu) { return new Date(nu).toISOString(); }
function dagAmsterdam(nu) { return new Date(nu).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function kort(s, n) { return s == null ? null : String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
function sha256(b) { return crypto.createHash('sha256').update(b).digest('hex'); }
function json(v, standaard) { if (typeof v !== 'string') return v == null ? standaard : v; try { return JSON.parse(v); } catch (e) { return standaard; } }
// Een fout van buiten noemt nooit inhoud: alleen een soort (code, http-status).
function foutSoort(e) { return kort((e && (e.code || e.name)) || 'fout', 40); }

// ───────────────────────────── pdftotext (vluchtig) ─────────────────────────────

/*
 * PDF-bytes → tekst in het geheugen. Vast pad, geen shell, PDF op stdin, tekst op stdout, lege omgeving, time-out 20 s, uitvoer ≤ 4 MB.
 * stderr wordt niet gelezen (daar kan een stukje van het document in staan). → { ok, tekst, tekstlaag } | { ok:false, fout }
 */
function pdfNaarTekst(bytes, o) {
  o = o || {};
  return new Promise(function (klaar) {
    let kind;
    try {
      kind = execFile(o.pad || PDFTOTEXT, ['-q', '-layout', '-enc', 'UTF-8', '-', '-'],
        { timeout: o.timeoutMs || 20000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', env: {}, windowsHide: true },
        function (err, stdout) {
          if (err) return klaar({ ok: false, fout: err.killed ? 'tijd' : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'te_lang' : 'pdftotext' });
          const vol = String(stdout || ''), tekst = vol.slice(0, GRENS.tekst);
          // wv2969: pdftotext sluit elke pagina af met een form feed; geteld op de volle uitvoer (gemeten 12-11: 55 van 55 echte PDF's = pdfinfo)
          klaar({ ok: true, tekst, tekstlaag: /\S/.test(tekst), paginas: (vol.match(/\f/g) || []).length });
        });
    } catch (e) { return klaar({ ok: false, fout: 'pdftotext' }); }
    kind.stdin.on('error', function () {});
    kind.stdin.end(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  });
}

// ───────────────────────────── kleine pure hulpjes (getoetst) ─────────────────────────────

function tokenVan(op) { return op.factuur ? 'FV' + op.factuur : 'FA' + op.afschrift; }
// Oorspronkelijke afzender van een doorgestuurde mail: het eerste "Van:"/"From:" na een doorstuurkop (bronnen.md). Lukt dat niet: null.
const DOORSTUUR_KOP = /-{2,}\s*(?:forwarded message|doorgestuurd bericht|oorspronkelijk bericht|original message)\s*-{2,}|begin (?:forwarded message|doorgestuurd bericht)\s*:/i;
function oorspronkelijkeAfzender(tekst) {
  const t = String(tekst || '');
  const i = t.search(DOORSTUUR_KOP);
  if (i < 0) return null;
  const m = /^[ \t>*]*(?:Van|From)[ \t]*:[ \t*]*([^\n]{1,300})$/im.exec(t.slice(i, i + 4000));
  if (!m) return null;
  const a = /([A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24})/.exec(m[1]);
  return a ? a[1].toLowerCase() : null;
}
function isDoorgestuurd(m, eigen) {
  const van = String(m.van || '').toLowerCase();
  return /^\s*(?:fwd?|fw|doorst(?:uurd)?)\s*:/i.test(String(m.onderwerp || '')) || (eigen || []).some((x) => van.indexOf(x) >= 0);
}
// wv2464: eigen verzonden mail aan anderen (label SENT of DRAFT, geen eigen adres onder de ontvangers, ook niet als +alias) is nooit een
// binnengekomen factuur (het interne boekstuk aan de boekhouder kwam zo als factuur binnen). Zonder labels geen oordeel (false).
function eigenVerzondenAanAnderen(m, eigen) {
  const lab = m && Array.isArray(m.labels) ? m.labels : [];
  if (!lab.includes('SENT') && !lab.includes('DRAFT')) return false;
  const ontv = [].concat(m.aan || [], m.cc || [], m.bcc || []).join(',').toLowerCase().match(/[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}/g) || [];
  return !ontv.some((x) => { const at = x.lastIndexOf('@'), p = x.indexOf('+'); const k = p > 0 && p < at ? x.slice(0, p) + x.slice(at) : x; return (eigen || []).includes(x) || (eigen || []).includes(k); });
}
function adresIn(veld, adres) { return String(veld || '').toLowerCase().indexOf(String(adres || '').toLowerCase()) >= 0; }
function gmailDag(ymd) { return String(ymd).replace(/-/g, '/'); }
function plusDagen(ymd, n) { return K.plusDagen(ymd, n); }

// De verzender neemt alleen PDF, UBL-XML en (bij een afschrift) MT940 aan. De extensie volgt uit de inhoud, niet uit de naam; iets anders
// (een foto, een kantoorbestand) is niet verzendbaar → null, dan weigert de controle (diffreview wv855 #2 en natoets).
// MT940 begint met ':20:', of (ABN-export, ook wat pot-afschrift.js maakt) met de kop BIC / 940 / BIC en dan ':20:' (wv2852: zonder
// die kop werd elk ABN-afschrift geweigerd). Streng: alleen die drie regels mogen vóór ':20:' staan.
const MT940_KOP = /^\s*(?:[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\r?\n940\r?\n[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\r?\n)?:20:/;
// max (wv2969, route exact): hele naam incl. extensie ≤ max tekens, stuurtekens en dubbele spaties eruit; zonder max zoals vóór wv2969 (110 + extensie).
function naamMetExtensie(naam, mime, bytes, soort, max) {
  let stam = String(naam || 'stuk').replace(/[\\/]/g, '_').replace(/\.(pdf|xml|940|sta|mt940)$/i, '');
  stam = max ? stam.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max - 4).trim() || 'stuk' : stam.slice(0, 110) || 'stuk';
  const b = bytes || Buffer.alloc(0);
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return stam + '.pdf';
  if (/^\s*(?:\ufeff)?<(?:\?xml|(?:\w+:)?(?:Invoice|CreditNote)\b)/.test(b.subarray(0, 300).toString('utf8'))) return stam + '.xml';
  if (soort === 'boekhouder_afschrift' && MT940_KOP.test(b.subarray(0, 80).toString('latin1'))) return stam + '.940';
  return null;
}
// wv2969: namen uniek binnen één mail (hoofdletterongevoelig): de tweede wordt "stam (2).pdf", ingekort zodat hij binnen max blijft.
function uniekeNamen(bijlagen, max) {
  const gezien = new Set();
  return bijlagen.map(function (b) {
    let naam = b.naam;
    const m = /^(.*)(\.[a-z0-9]{3})$/i.exec(naam) || [naam, naam, ''];
    for (let i = 2; gezien.has(naam.toLowerCase()); i++) { const x = ' (' + i + ')'; naam = m[1].slice(0, max - m[2].length - x.length).trim() + x + m[2]; }
    gezien.add(naam.toLowerCase());
    return Object.assign({}, b, { naam });
  });
}
function mb(n) { return (Math.round(n / 104857.6) / 10).toLocaleString('nl-NL'); }
// Onderwerp en tekst van de mail aan de boekhouder: kort, zonder factuurtekst, met het token.
function mailVoor(fdb, op, modus) {
  const e = fdb.db.prepare('SELECT naam, naam_kort FROM entiteit WHERE sleutel = ?').get(op.entiteit) || {};
  const ent = kort(e.naam_kort || e.naam || op.entiteit, 60);
  const tok = tokenVan(op);
  if (op.factuur) {
    const f = fdb.db.prepare('SELECT f.nummer, f.leverancier_naam, l.naam AS lev FROM factuur f LEFT JOIN leverancier l ON l.id = f.leverancier WHERE f.id = ?').get(op.factuur) || {};
    const wat = [kort(f.lev || f.leverancier_naam, 80), kort(f.nummer, 40)].filter(Boolean).join(' ');
    return { onderwerp: kort('Inkoopfactuur ' + ent + (wat ? ' — ' + wat : ''), 180) + ' [ref ' + tok + ']',
      tekst: 'Kenmerk ' + tok + ', opdracht ' + op.id + '.\n\nInkoopfactuur voor ' + kort(e.naam || ent, 120) + '.\n' + (modus === 'versturen' ? 'Verstuurd' : 'Klaargezet') + ' door Socev (assistent van David Schaap) na zijn akkoord.\n' };
  }
  const a = fdb.db.prepare('SELECT periode FROM pot_afschrift WHERE id = ?').get(op.afschrift) || {};
  // wv4144 (2C76 e): de posten met een vraagteken (toelichting van de afschriftmaker, meta per afschrift) staan in de mail
  const tl = String(D.metaLees(fdb, 'afschrift_toelichting:' + op.afschrift) || '').slice(0, 1500);
  const n = tl ? tl.split('\n').filter((x) => /^- /.test(x) && !/^- en \d+ meer/.test(x)).length : 0;
  const vraag = tl ? '\n' + (n === 1 ? 'Bij deze betaling staat een vraagteken (daar hoort een bon of factuur bij):' : 'Bij deze betalingen staat een vraagteken (daar hoort een bon of factuur bij):') + '\n' + tl + '\nLaat maar weten welke je nog mist.\n' : '';
  return { onderwerp: 'Bankafschrift ' + ent + ' ' + kort(a.periode, 10) + ' [ref ' + tok + ']',
    tekst: 'Kenmerk ' + tok + ', opdracht ' + op.id + '.\n\nBankafschrift ' + kort(e.naam || ent, 120) + ' over ' + kort(a.periode, 10) + ' (MT940 en PDF).\n' + vraag +
      (modus === 'versturen' ? 'Verstuurd' : 'Klaargezet') + ' door Socev (assistent van David Schaap) na zijn akkoord.\n' };
}

// ───────────────────────────── consistentiecontrole ─────────────────────────────

/*
 * Vóór elke verzending, met eigen code (niet de claimcontrole van facturen-db.js): doeladres opnieuw uit de entiteitentabel, entiteit
 * niet prive, bijlagen opnieuw opgebouwd uit de verse factuur (of het verse afschrift), elk stuk opnieuw van schijf en opnieuw gehasht,
 * vingerafdruk opnieuw uitgerekend uit de verse rijen = de vingerafdruk van het akkoord. Het is geen vertrouwensgrens (zelfde proces,
 * zelfde database); het vangt een wijziging ná het akkoord en een beschadigd bestand. → { ok, bijlagen: [{naam, mime, bytes}], vingerafdruk }
 * of { ok:false, reden } (zonder inhoud).
 */
function controleer(fdb, op) {
  if (op.entiteit === 'prive') return { ok: false, reden: 'opdracht voor privé' };
  const e = fdb.db.prepare('SELECT sleutel, boekhoud_doel, afschrift_doel, boekhoud_route FROM entiteit WHERE sleutel = ?').get(op.entiteit);
  if (!e || e.sleutel === 'prive') return { ok: false, reden: 'entiteit onbekend of privé' };
  const doel = op.soort === 'boekhouder_factuur' ? e.boekhoud_doel : e.afschrift_doel;
  if (!doel || doel !== op.doeladres) return { ok: false, reden: 'doeladres wijkt af van de entiteitentabel' };
  let regel, verse;
  if (op.soort === 'boekhouder_factuur') {
    const f = D.factuurVoorKern(fdb, op.factuur);
    if (!f) return { ok: false, reden: 'factuur ontbreekt' };
    if (f.entiteit === 'prive' || f.entiteit !== op.entiteit) return { ok: false, reden: 'entiteit van de factuur wijkt af' };
    if (f.status !== 'wordt_verstuurd') return { ok: false, reden: 'factuur staat niet onderweg (' + f.status + ')' };
    verse = F.bijlagenVan(fdb, f);
    regel = { factuur_id: f.id, entiteit: f.entiteit, bedrag_centen: f.incl, doeladres: doel };
  } else {
    const a = fdb.db.prepare('SELECT a.*, r.entiteit FROM pot_afschrift a JOIN rekening r ON r.id = a.rekening WHERE a.id = ?').get(op.afschrift);
    if (!a) return { ok: false, reden: 'afschrift ontbreekt' };
    if (a.entiteit === 'prive' || a.entiteit !== op.entiteit) return { ok: false, reden: 'entiteit van het afschrift wijkt af' };
    if (a.status !== 'in_wachtrij') return { ok: false, reden: 'afschrift staat niet in de wachtrij (' + a.status + ')' };
    verse = [a.mt940_document, a.pdf_document].map((id) => fdb.db.prepare('SELECT naam, mime, sha256 FROM document WHERE id = ?').get(id)).filter(Boolean)
      .map((x) => ({ naam: x.naam, mime: x.mime, sha256: x.sha256 }));
    regel = { afschrift_id: a.id, entiteit: a.entiteit, periode: a.periode, doeladres: doel };
  }
  const opgeslagen = (json(op.bijlagen, []) || []).map((b) => (typeof b === 'string' ? b : b && b.sha256));
  if (verse.length !== opgeslagen.length || verse.some((b, i) => b.sha256 !== opgeslagen[i])) return { ok: false, reden: 'bijlagen wijken af van de verse rijen' };
  let vingerafdruk;
  try { vingerafdruk = K.vingerafdruk({ id: op.id, soort: op.soort, doeladres: doel, regel, bijlagen: verse }); }
  catch (e2) { return { ok: false, reden: 'vingerafdruk niet op te bouwen (' + foutSoort(e2) + ')' }; }
  if (vingerafdruk !== op.vingerafdruk) return { ok: false, reden: 'vingerafdruk wijkt af van het akkoord' };
  // wv2969: de vingerafdruk dekt alle stukken van het akkoord (ook de UBL), zodat opdrachten van vóór deze wijziging niet vastlopen; naar
  // Exact gaat daarvan alleen de PDF (een deelverzameling van wat David akkoord gaf, nooit iets erbij).
  const exact = op.soort === 'boekhouder_factuur' && e.boekhoud_route === 'exact';
  let bijlagen = [];
  for (const b of verse) {
    let bytes;
    try { bytes = D.stukLees(fdb, b.sha256); } catch (e3) { return { ok: false, reden: 'stuk ontbreekt of is beschadigd' }; }
    if (sha256(bytes) !== b.sha256) return { ok: false, reden: 'stuk komt niet overeen met zijn sha256' };
    const naam = naamMetExtensie(b.naam, b.mime, bytes, op.soort, exact ? EXACT.naam : null);
    if (!naam) return { ok: false, reden: 'bijlagetype niet verzendbaar (alleen PDF, UBL of MT940)' };
    bijlagen.push({ naam, mime: b.mime || 'application/octet-stream', bytes });
  }
  if (exact) {
    bijlagen = bijlagen.filter((b) => /\.pdf$/.test(b.naam));
    if (!bijlagen.length) return { ok: false, reden: 'geen PDF: Exact neemt alleen een PDF aan, geen UBL-bestand (XML). Vraag de leverancier om de factuur als PDF' };
    const groot = bijlagen.reduce((n, b) => n + b.bytes.length, 0);
    if (groot > EXACT.bytes) return { ok: false, reden: 'te groot voor Exact (' + mb(groot) + ' MB, Exact neemt tot 15 MB): verklein of splits de PDF, of boek hem zelf in' };
    bijlagen = uniekeNamen(bijlagen, EXACT.naam);
  }
  return { ok: true, bijlagen, vingerafdruk, exact };
}

// ───────────────────────────── lees-luik: zoeken op het token ─────────────────────────────

// wv4162: LuikFout en zoeken komen uit de gedeelde gmail-zoek.js (ook pot-verzend en pot-maand); geen lijst, een melding of een
// onvolledig antwoord = fout (nooit "niets gevonden"; diffreview wv855 #1). .vol = het ruwe antwoord zat vol (vóór het filteren).
const GZ = require('./gmail-zoek.js');
const LuikFout = GZ.LuikFout;
const ZOEK_MAX = 25;
const zoek = (io, query) => GZ.zoek(io, query, ZOEK_MAX, { metId: true });
// wv4706 (systeemreview 8-12, B1): de uurronde faalde 2–9× per dag op één zoekvraag van het lees-luik (time-out na 15 s, "deels mislukt",
// "fout bij zoeken"); het uur erna lukte dezelfde vraag. Postvak en met_de_hand vragen daarom één keer opnieuw na GRENS.herkansMs. Alleen
// lezen; de tweede fout gaat gewoon door (dan geldt "een zoekfout is nooit niets gevonden" zoals voorheen).
async function zoekHerkans(io, query, o) {
  try { return await zoek(io, query); }
  catch (e) {
    if (!(e instanceof LuikFout)) throw e;
    const ms = o && Number.isFinite(o.pauzeMs) ? o.pauzeMs : GRENS.herkansMs;
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
    return zoek(io, query);
  }
}
/*
 * Staat er al een mail met dit token (concept of verzonden)? → null (geen), of { id, verzonden, passend, opdracht }. passend = de mail gaat
 * naar dit doeladres én noemt (in de eerste regel, dus in de snippet) een opdracht van deze factuur of dit afschrift met dezelfde bijlagen
 * en hetzelfde adres; alleen dan neemt de koerier hem over. Een treffer die niet past (oud concept met andere stukken of een ander adres):
 * niet overnemen en ook niet opnieuw maken (diffreview wv855 #4). Een zoekfout gooit LuikFout.
 */
const OPDRACHT_RE = /opdracht ([0-9a-f]{16})/;
async function zoekToken(fdb, io, op) {
  const tok = tokenVan(op);
  const mails = await zoek(io, 'subject:' + tok + ' {in:draft in:sent}');
  const raak = mails.filter((m) => { const t = TOKEN_RE.exec(String(m.onderwerp || '')); return t && t[1] === tok; });
  if (!raak.length) return null;
  const past = (m) => {
    if (!adresIn(m.aan, op.doeladres)) return false;
    const x = OPDRACHT_RE.exec(String(m.snippet || ''));
    if (!x) return false;
    const ander = fdb.db.prepare('SELECT * FROM opdracht WHERE id = ?').get(x[1]);
    return !!ander && ander.soort === op.soort && (ander.factuur || null) === (op.factuur || null) && (ander.afschrift || null) === (op.afschrift || null) &&
      ander.doeladres === op.doeladres && JSON.stringify((json(ander.bijlagen, []) || []).map((b) => b.sha256)) === JSON.stringify((json(op.bijlagen, []) || []).map((b) => b.sha256));
  };
  const sent = (m) => (m.labels || []).includes('SENT') && !(m.labels || []).includes('DRAFT');
  const goed = raak.filter(past);
  if (!goed.length) return { id: raak[0].id, verzonden: raak.some(sent), passend: false };
  const m = goed.find(sent) || goed[0];
  return { id: m.id, verzonden: sent(m), passend: true };
}

// ───────────────────────────── de ronde ─────────────────────────────

/*
 * Eén ronde. io = { luik(body) → json, luikBytes(body) → { bytes } | { json }, verzender(v) → { status, j }, pdftotext?(bytes) },
 * o = { nu (ms, start), klok?() → ms, wie? }. Alleen aanroepen op de primaire kant (server.js: rolPoort + facturenOpen).
 * → { ok, fouten: [{wat, soort}], backup?, voorronde, detectie, verzending, upload, postvak }
 */
// wv4706: was het enige wat misging de zoekvraag zelf? → de foutsoort (luik_23, luik_deels_mislukt, …), anders null. Postvak geeft dan
// {ok:false, fout:'zoeken'} (de soort staat in bron_ronde), met_de_hand {ok:false, fouten:[{wat:'mail_zoeken', melding}]} zonder iets anders.
function alleenZoekfout(r) {
  if (!r || r.ok !== false) return null;
  if (r.fout === 'zoeken') return String(r.soort || 'mail_zoeken');
  const f = Array.isArray(r.fouten) ? r.fouten : [];
  return f.length === 1 && f[0] && f[0].wat === 'mail_zoeken' && !(r.aantallen && r.aantallen.fout > 0) ? String(f[0].melding || 'mail_zoeken') : null;
}
// wv4706: elke ronde telt zichzelf (meta koerier_teller {dag: {rondes, ok, waarschuwing, fout}}, GRENS.tellerDagen); ook een ronde die gooit
// (server.js roept telRonde dan met 'fout'). Nooit een fout naar buiten: de teller mag de ronde niet breken.
function telRonde(fdb, nu, soort) {
  try {
    const t = json(D.metaLees(fdb, 'koerier_teller'), {}) || {};
    const dag = dagAmsterdam(nu), grens = dagAmsterdam(nu - GRENS.tellerDagen * 86400000);
    for (const d of Object.keys(t)) if (!/^\d{4}-\d\d-\d\d$/.test(d) || d <= grens) delete t[d];
    const r = t[dag] || (t[dag] = { rondes: 0, ok: 0, waarschuwing: 0, fout: 0 });
    r.rondes++;
    if (soort === 'ok' || soort === 'waarschuwing' || soort === 'fout') r[soort]++;
    D.metaZet(fdb, 'koerier_teller', JSON.stringify(t));
  } catch (e) { /* teller is bijzaak */ }
}
// → { vandaag, gisteren, zeven_dagen } voor /health (nul-rijen als er niets is)
function tellerStand(fdb, nu) {
  const t = json(D.metaLees(fdb, 'koerier_teller'), {}) || {};
  const leeg = () => ({ rondes: 0, ok: 0, waarschuwing: 0, fout: 0 });
  const som = leeg();
  for (let i = 0; i < 7; i++) { const r = t[dagAmsterdam(nu - i * 86400000)]; if (r) for (const k of Object.keys(som)) som[k] += Number(r[k]) || 0; }
  return { vandaag: Object.assign(leeg(), t[dagAmsterdam(nu)] || {}), gisteren: Object.assign(leeg(), t[dagAmsterdam(nu - 86400000)] || {}), zeven_dagen: som };
}
async function ronde(fdb, io, o) {
  o = o || {};
  const start = Number.isFinite(o.nu) ? o.nu : Date.now();
  const klok = typeof o.klok === 'function' ? o.klok : () => Date.now();
  const wie = o.wie || 'koerier';
  const pdf = typeof io.pdftotext === 'function' ? io.pdftotext : pdfNaarTekst;
  const uit = { ok: true, fouten: [], waarschuwingen: [], voorronde: { gezocht: 0, overgenomen: 0 }, detectie: { gezocht: 0, verstuurd: 0, concept_mist: 0, concept_weg: 0 },
    verzending: { geclaimd: 0, gelukt: 0, overgenomen: 0, mislukt: 0, geweigerd: 0, geen_resultaat: 0, definitief: 0 } };
  let luikOk = true;
  const fout = (wat, e) => { uit.ok = false; uit.fouten.push({ wat, soort: foutSoort(e) }); };
  // wv4706: alleen de zoekvraag van een bron faalde (ook na de herkansing) → waarschuwing, de ronde blijft ok (geen 500). De bron schreef zelf
  // bron_ronde ok=0, dus zijn venster schuift niet op; de verzending kijkt naar uit.met_de_hand zelf. Staat dezelfde waarschuwing
  // GRENS.waarschuwMs achter elkaar (meta koerier_luikwaarschuwing {wat: sinds}), dan is het weer een fout 'aanhoudend'.
  const lw = json(D.metaLees(fdb, 'koerier_luikwaarschuwing'), {}) || {};
  const lwSinds = lw && typeof lw === 'object' && !Array.isArray(lw) ? lw : {};
  const waarschuw = (wat, soort) => {
    const sinds = Date.parse(lwSinds[wat]);
    if (!Number.isFinite(sinds)) lwSinds[wat] = nuIso(start);
    else if (start - sinds >= GRENS.waarschuwMs) { fout(wat, { code: 'aanhoudend' }); return; }
    uit.waarschuwingen.push({ wat, soort: kort(soort, 60) });
  };
  const goed = (wat) => { delete lwSinds[wat]; };

  // 0. back-up (eerste ronde na 02:00 op een dag zonder back-up)
  if (F.backupNodig(fdb, start)) {
    const b = F.ronde(fdb, { nu: start }); uit.backup = b.backup;
    if (!b.backup || !b.backup.ok) fout('backup', { code: 'backup' });
    if (b.herbeoordeling) { uit.herbeoordeling = b.herbeoordeling; if (!b.herbeoordeling.ok) fout('herbeoordeling', { code: 'herbeoordeling' }); }   // wv1317
  }

  // 0b. wv2356: facturen die op "eerst nabellen" wachten opnieuw langs de IBAN-poort (eerdere eigen betalingen, archief, nagebeld, feit)
  try { const ih = F.ibanHerbereken(fdb, start); if (ih.bekend) uit.iban_bekend = ih.bekend; } catch (e) { fout('iban', e); }

  // 0c. met de hand naar de boekhouder (wv4490): Davids eigen verzonden mail aan het Exact-inkoopadres van een entiteit → in de app als
  //     met_de_hand. Vóór de verzending (review MOET 1): een bevestigde factuur waarvan de opdracht nog wacht, vervalt hier eerst. Komt
  //     hetzelfde stuk later via het postvak of de Intake, dan is het daar dubbel op sha256; stond het er al (te_beoordelen), dan gaat het hier om.
  const handBron = fdb.db.prepare("SELECT * FROM bron WHERE soort = 'met_de_hand' ORDER BY naam LIMIT 1").get() || D.transactie(fdb, function () {
    const b = { id: D.nieuwId(), soort: 'met_de_hand', naam: 'met_de_hand', actief: 1 }; D.voegToe(fdb, 'bron', b); return b; });
  if (handBron.actief !== 1) uit.met_de_hand = { aan: false };
  else if (luikOk) {
    try {
      uit.met_de_hand = await leesMetDeHand(fdb, handBron, io, pdf, { klok, wie, start, pauzeMs: o.pauzeMs });
      const zf = alleenZoekfout(uit.met_de_hand);
      if (zf) waarschuw('met_de_hand', zf); else if (!uit.met_de_hand.ok) uit.ok = false; else goed('met_de_hand');
    } catch (e) { fout('met_de_hand', e); }
  }
  else uit.met_de_hand = { overgeslagen: luikOk ? 'tijd' : 'lees-luik' };

  // 1. voorronde: opgehaald > 30 min mét reservering → eerst zoeken (anders maakt de claim hem bij poging 3 stil "mislukt" terwijl het
  //    concept er staat, of verstuurt hij opnieuw; Fable F4 MOET 2)
  for (const op of fdb.db.prepare("SELECT * FROM opdracht WHERE status = 'opgehaald' AND verzend_reservering IS NOT NULL AND opgehaald_op <= ? ORDER BY opgehaald_op LIMIT 20")
    .all(nuIso(start - OPGEHAALD_MS))) {
    if (klok() - start > GRENS.rondeMs) break;
    try {
      uit.voorronde.gezocht++;
      const t = await zoekToken(fdb, io, op);
      if (t && t.passend) {
        // wv2480: alleen 'versturen' als hij echt in Verzonden staat én direct gereserveerd was; een concept dat bleef staan = concept
        D.opdrachtResultaat(fdb, op.id, { status: 'gelukt', extern_id: t.id, modus: t.verzonden && op.modus === 'versturen' ? 'versturen' : 'concept', overgenomen: true }, { nu: klok(), wie });
        uit.voorronde.overgenomen++;
      }
    } catch (e) { if (e instanceof LuikFout) { luikOk = false; fout('lees-luik', e); break; } fout('voorronde', e); }
  }

  // 2. verzend-detectie (modus concept): oudste eerst (bijgewerkt_op draait mee), 10 tokens per zoekopdracht
  //    wv3074: staat het token van een factuurconcept niet in Verzonden, dan ook in Concepten kijken; nergens = David gooide het weg →
  //    na de tweede misser concept_verwijderd (stil). Een factuur op concept_verwijderd blijft nog 30 dagen meekijken in Verzonden.
  if (luikOk) {
    fdb.db.prepare("DELETE FROM meta WHERE sleutel LIKE 'concept_mist:%' AND substr(sleutel, 14) NOT IN " +
      "(SELECT o.id FROM opdracht o JOIN factuur f ON f.id = o.factuur WHERE f.status = 'concept_klaar' AND o.status = 'gelukt')").run();
    const wacht = fdb.db.prepare("SELECT o.*, f.status AS f_status, f.bijgewerkt_op AS f_bijgewerkt FROM opdracht o LEFT JOIN factuur f ON f.id = o.factuur LEFT JOIN pot_afschrift a ON a.id = o.afschrift " +
      "WHERE o.status = 'gelukt' AND o.modus = 'concept' AND (f.status = 'concept_klaar' OR (f.status = 'concept_verwijderd' AND f.bijgewerkt_op >= ?) OR a.status = 'in_wachtrij') " +
      'ORDER BY o.bijgewerkt_op, o.id LIMIT ?').all(nuIso(start - GRENS.verwijderdDagen * 86400000), GRENS.detectie);
    const weg = [];
    for (let i = 0; i < wacht.length; i += GRENS.tokensPerZoek) {
      const deel = wacht.slice(i, i + GRENS.tokensPerZoek);
      const perTok = new Map(deel.map((op) => [tokenVan(op), op]));
      let mails;
      try { mails = await zoek(io, 'in:sent subject:(' + [...perTok.keys()].join(' OR ') + ')'); uit.detectie.gezocht += deel.length; }
      catch (e) { luikOk = false; fout('lees-luik', e); break; }
      const inSent = new Set();
      for (const m of mails) {
        const t = TOKEN_RE.exec(String(m.onderwerp || ''));
        if (t) inSent.add(t[1]);   // wv3074: elke treffer in Verzonden (ook naar een ander adres) = het concept is niet "weg"
        const op = t && perTok.get(t[1]);
        if (!op || !(m.labels || []).includes('SENT') || (m.labels || []).includes('DRAFT') || !adresIn(m.aan, op.doeladres)) continue;
        try { if (D.verzondenGezien(fdb, op.id, { nu: klok(), wie, message_id: m.id }).gewijzigd) uit.detectie.verstuurd++; } catch (e) { fout('detectie', e); }
        perTok.delete(t[1]);
      }
      // wv3074: concept verdwenen? Alleen als het Verzonden-antwoord niet vol zat (een vol antwoord kan treffers missen).
      const kand = mails.vol ? [] : deel.filter((op) => op.f_status === 'concept_klaar' && !inSent.has(tokenVan(op)) &&
        String(op.f_bijgewerkt || '') <= nuIso(start - GRENS.conceptMinMs));
      if (kand.length) {
        let concepten;
        try { concepten = await zoek(io, 'in:draft subject:(' + kand.map(tokenVan).join(' OR ') + ')'); }
        catch (e) { luikOk = false; fout('lees-luik', e); break; }
        if (!concepten.vol) {
          const inDraft = new Set();
          for (const m of concepten) { const t = TOKEN_RE.exec(String(m.onderwerp || '')); if (t) inDraft.add(t[1]); }
          for (const op of kand) {
            const k = 'concept_mist:' + op.id;
            const eerst = D.metaLees(fdb, k);
            if (inDraft.has(tokenVan(op))) { if (eerst) fdb.db.prepare('DELETE FROM meta WHERE sleutel = ?').run(k); continue; }
            if (!eerst || !Number.isFinite(Date.parse(eerst))) { D.metaZet(fdb, k, nuIso(klok())); uit.detectie.concept_mist++; continue; }
            if (Date.parse(eerst) <= klok() - GRENS.conceptMistMs) weg.push(op);
          }
        }
      }
      const tijd = nuIso(klok());
      for (const op of perTok.values()) fdb.db.prepare('UPDATE opdracht SET bijgewerkt_op = ? WHERE id = ? AND status = \'gelukt\'').run(tijd, op.id);   // rotatie
    }
    if (weg.length > GRENS.conceptWegPerRonde) fout('concept_weg', { code: 'rem' });   // te veel tegelijk: niets doen, wel zichtbaar in /health
    else for (const op of weg) {
      try {
        if (D.conceptVerdwenen(fdb, op.id, { nu: klok(), wie, reden: 'concept in Gmail verwijderd door David (niet in Concepten, niet in Verzonden; koerier, twee keer gezocht)' }).gewijzigd) uit.detectie.concept_weg++;
        fdb.db.prepare('DELETE FROM meta WHERE sleutel = ?').run('concept_mist:' + op.id);
      } catch (e) { fout('concept_weg', e); }
    }
  }

  // 3. claimen en verzenden — niet als het lees-luik stuk is (dan kan de koerier niet eerst zoeken) of het pod-plafond bereikt is
  const laatsteUur = Number(fdb.db.prepare('SELECT count(*) AS n FROM opdracht WHERE verzend_reservering_op >= ?').get(nuIso(start - 3600000)).n);
  // review wv4490 ronde 2 MOET 1: is Davids eigen verzonden mail niet (helemaal) gelezen (zoekfout, ingang faalde, of nog mails voor de
  // volgende ronde), dan deze ronde niets versturen: een wachtende opdracht kan juist bij zo'n mail horen. Een los bericht dat faalde of een
  // volle dag blokkeert niet (dat zou blijvend zijn); de uitval is zichtbaar in de hartslag.
  const mh = uit.met_de_hand || {};
  const handOnvolledig = mh.aan !== false && (!mh.aantallen || (mh.fouten || []).some((x) => x.wat === 'mail_zoeken') ||
    (mh.niet_gelezen || []).some((x) => /volgende ronde/.test(x)));
  if (!luikOk) uit.verzending.niet_gestart = 'lees-luik';
  else if (handOnvolledig) uit.verzending.niet_gestart = 'met_de_hand';
  else if (laatsteUur >= GRENS.perUur) { uit.verzending.plafond = true; }
  else {
    // één voor één claimen zolang het rondebudget het toelaat: wat geclaimd is, wordt ook geprobeerd (diffreview wv855 #7)
    // wv2480: concept of direct wordt per opdracht gekozen (D.reserveerKies); de oude verzendmodus telt niet meer. Of de verzender direct
    // kent (Toetsen-hash), vraagt de koerier één keer per ronde en alleen als direct verzenden vrijgegeven is.
    let directKlaar = false;
    if (D.metaLees(fdb, 'versturen_vrijgegeven') === '1' && typeof io.directKlaar === 'function') { try { directKlaar = (await io.directKlaar()) === true; } catch (e) { directKlaar = false; } }
    uit.verzending.direct = 0; uit.verzending.direct_terug = 0; uit.verzending.direct_onzeker = 0;
    const max = Math.min(GRENS.verzendingen, GRENS.perUur - laatsteUur);
    while (uit.verzending.geclaimd < max && luikOk && klok() - start <= GRENS.rondeMs) {
      let claim;
      try { claim = D.claimOpdrachten(fdb, start, { wie, max: 1 }); }
      catch (e) { fout('claim', e); break; }
      uit.verzending.definitief += claim.definitief.length;
      uit.verzending.geweigerd += claim.geweigerd.length;
      if (claim.fouten.length) fout('claim', { code: 'rij' });
      if (!claim.opdrachten.length) break;
      uit.verzending.geclaimd++;
      const op = fdb.db.prepare('SELECT * FROM opdracht WHERE id = ?').get(claim.opdrachten[0].id);
      try { await verstuurEen(fdb, io, op, { klok, wie, pdf, directKlaar }, uit); }
      catch (e) {
        if (e instanceof LuikFout) { luikOk = false; fout('lees-luik', e); }
        else { fout('verzending', e); if (e && e.stopVerzenden) break; }
      }
    }
    if (klok() - start > GRENS.rondeMs) uit.verzending.budget_op = true;
  }

  // 4. handmatige PDF-uploads (te_lezen): Davids eigen handeling, dus ook als het postvak uit staat
  try { uit.upload = await leesUploads(fdb, pdf, { klok, wie, start, io }); } catch (e) { fout('upload', e); }

  // 5. verzamelpostvak (alleen als de bron aan staat; tot F5 uit)
  const bron = fdb.db.prepare("SELECT * FROM bron WHERE soort = 'verzamelpostvak' AND actief = 1 ORDER BY naam LIMIT 1").get();
  if (bron && luikOk && klok() - start <= GRENS.rondeMs * 2) {
    try {
      uit.postvak = await leesPostvak(fdb, bron, io, pdf, { klok, wie, start, pauzeMs: o.pauzeMs });
      const zf = alleenZoekfout(uit.postvak);
      if (zf) waarschuw('postvak', zf); else if (!uit.postvak.ok) uit.ok = false; else goed('postvak');
    } catch (e) { fout('postvak', e); }
  }
  else uit.postvak = bron ? { overgeslagen: luikOk ? 'tijd' : 'lees-luik' } : { aan: false };

  // 5b. OVIS Intake (wv1919): stukken die de router naar de facturenlens stuurde; los van het lees-luik (bytes komen uit de Intake-blob)
  if (io.intake && typeof io.intake.lijst === 'function' && typeof io.intake.uitkomst === 'function') {
    if (klok() - start <= GRENS.rondeMs * 2) { try { uit.intake = await leesIntake(fdb, io, pdf, { klok, wie, start }); if (!uit.intake.ok) uit.ok = false;
      for (const w of uit.intake.waarschuwingen || []) uit.waarschuwingen.push(w); } catch (e) { fout('intake', e); } }   // wv4879: stuk zonder document
    else uit.intake = { overgeslagen: 'tijd' };
  }

  // 5c. bonjacht (wv3973, besluit 2C57): lijsten "betaald, bon ontbreekt" van de boekhouder herkennen, de bon zoeken en in Beoordelen zetten.
  //     Alleen lezen via het lees-luik; zonder lijst gebeurt er niets (één zoekvraag per account). Een fout raakt de rest van de ronde niet.
  if (luikOk && klok() - start <= GRENS.rondeMs * 2) {
    try {
      uit.bonjacht = await BJ.ronde(fdb, io, { klok, wie, pdf });
      const bf = uit.bonjacht && uit.bonjacht.ok === false ? (uit.bonjacht.fouten || []) : null;
      // wv4706: alleen zoekfouten (de lijstzoekvraag kijkt elke ronde newer_than terug, een gemiste ronde haalt de volgende in) = waarschuwing
      if (bf && bf.length && bf.every((x) => /^zoeken:/.test(String(x)))) waarschuw('bonjacht', bf[0]);
      else if (bf) fout('bonjacht', { code: bf[0] || 'bonjacht' });
      else if (uit.bonjacht && uit.bonjacht.ok === true) goed('bonjacht');
    }
    catch (e) { fout('bonjacht', e); }
  } else uit.bonjacht = { overgeslagen: luikOk ? 'tijd' : 'lees-luik' };

  // 6. hartslag (alleen soorten en aantallen)
  D.metaZet(fdb, 'koerier_luikwaarschuwing', JSON.stringify(lwSinds));
  D.metaZet(fdb, 'koerier_ronde', JSON.stringify({ op: nuIso(start), eind: nuIso(klok()), ok: uit.ok, fout: uit.fouten.length ? uit.fouten.map((f) => f.wat + ':' + f.soort).join(', ').slice(0, 200) : null,
    waarschuwing: uit.waarschuwingen.length ? uit.waarschuwingen.map((f) => f.wat + ':' + f.soort).join(', ').slice(0, 200) : null,
    verzending: uit.verzending, detectie: uit.detectie }));
  telRonde(fdb, start, uit.ok ? (uit.waarschuwingen.length ? 'waarschuwing' : 'ok') : 'fout');
  return uit;
}

// wv2969: null = elke PDF ≤ 150 pagina's; anders de reden (zonder inhoud). Een te lange tekst (> 4 MB uit pdftotext) is ruim meer dan 150 pagina's.
async function exactPaginas(bijlagen, pdf) {
  for (const b of bijlagen) {
    let t;
    try { t = await pdf(b.bytes); } catch (e) { t = { ok: false, fout: 'pdftotext' }; }
    if (t && !t.ok && t.fout === 'te_lang') return 'te veel pagina\'s voor Exact (meer dan 150): splits de PDF of boek hem zelf in';
    const n = t && t.ok ? (Number.isSafeInteger(t.paginas) ? t.paginas : (String(t.tekst || '').match(/\f/g) || []).length) : null;
    if (n == null) return 'paginatal van de PDF niet vast te stellen (Exact neemt tot 150 pagina\'s): open de PDF en stuur hem zo nodig zelf';
    if (n > EXACT.paginas) return 'te veel pagina\'s voor Exact (' + n + ', Exact neemt tot 150): splits de PDF of boek hem zelf in';
  }
  return null;
}
// Eén opdracht: controleren, zo nodig eerst zoeken, reserveren, verzenden, uitkomst vastleggen.
/*
 * wv2480: de bijlagen vers lezen vlak vóór een directe verzending (review MOET 4: positief bewijs). Elke PDF met tekstlaag (≥ 40 tekens), een
 * UBL zonder ingebedde PDF, en de patiëntregel over alle tekst samen zonder kenmerk. De tekst blijft in deze functie (vluchtig).
 * → { ok } | { ok:false, reden }
 */
async function leesBewijs(bijlagen, pdf, soort) {
  const teksten = [];
  for (const b of bijlagen || []) {
    // wv4144 (2C76 f): bij een POT-afschrift is de MT940 een vaste bijlage; vers gelezen = de kop klopt (de inhoud is door de sha al gelijk aan het akkoord)
    if (soort === 'boekhouder_afschrift' && /\.940$/i.test(b.naam)) {
      if (!Buffer.isBuffer(b.bytes) || !MT940_KOP.test(b.bytes.subarray(0, 80).toString('latin1'))) return { ok: false, reden: 'MT940 niet te lezen' };
      continue;
    }
    if (/\.pdf$/i.test(b.naam)) {
      let t;
      try { t = await pdf(b.bytes); } catch (e) { t = { ok: false }; }
      if (!t || !t.ok || !t.tekstlaag || String(t.tekst || '').replace(/\s/g, '').length < 40) return { ok: false, reden: 'bijlage niet volledig leesbaar (geen tekstlaag)' };
      teksten.push(t.tekst);
    } else if (/\.xml$/i.test(b.naam)) {
      let s;
      try { s = K.stapSoort({ sha256: sha256(b.bytes), naam: b.naam, mime: 'application/xml', ubl_xml: b.bytes.toString('utf8') }); } catch (e) { s = null; }
      if (!s || s.soort !== 'ubl' || !s.ubl) return { ok: false, reden: 'UBL niet te lezen' };
      if (s.ubl.heeft_pdf) return { ok: false, reden: 'UBL met ingebedde PDF (niet lokaal gelezen)' };
      teksten.push(s.ubl._tekst);
    } else return { ok: false, reden: 'bijlagetype niet direct te versturen' };
  }
  if (!teksten.length) return { ok: false, reden: 'geen bijlage gelezen' };
  const pk = K.stapPatientkenmerk(teksten);
  teksten.length = 0;
  return pk.kenmerk ? { ok: false, reden: 'kenmerk van patiëntgegevens in een bijlage' } : { ok: true };
}
async function verstuurEen(fdb, io, op, o, uit) {
  const wie = o.wie, klok = o.klok;
  const c = controleer(fdb, op);
  if (!c.ok) { D.opdrachtResultaat(fdb, op.id, { status: 'geweigerd', fout: c.reden }, { nu: klok(), wie }); uit.verzending.geweigerd++; return; }
  const tok = tokenVan(op);
  // ooit gereserveerd voor deze factuur of dit afschrift (ook een eerdere opdracht, bv. vóór Opnieuw proberen)? Dan eerst zoeken.
  const eerder = fdb.db.prepare('SELECT 1 FROM opdracht WHERE verzend_reservering IS NOT NULL AND ' + (op.factuur ? 'factuur = ?' : 'afschrift = ?')).get(op.factuur || op.afschrift);
  if (eerder) {
    const t = await zoekToken(fdb, io, op);   // een zoekfout gooit LuikFout: niets versturen
    if (t && !t.passend) {
      D.opdrachtResultaat(fdb, op.id, { status: 'geweigerd', fout: t.verzonden ? 'er is al een mail met dit kenmerk verzonden (andere stukken of een ander adres); nakijken'
        : 'er staat al een concept met dit kenmerk (andere stukken of een ander adres): verwijder het oude concept in Gmail en kies Opnieuw proberen' }, { nu: klok(), wie });
      uit.verzending.geweigerd++;
      return;
    }
    if (t) {
      // verzonden en eerder als direct gereserveerd → versturen; anders concept (een verzonden concept ziet de verzend-detectie)
      const vm = t.verzonden && fdb.db.prepare("SELECT 1 FROM opdracht WHERE modus = 'versturen' AND verzend_reservering IS NOT NULL AND " + (op.factuur ? 'factuur = ?' : 'afschrift = ?')).get(op.factuur || op.afschrift) ? 'versturen' : 'concept';
      D.opdrachtResultaat(fdb, op.id, { status: 'gelukt', extern_id: t.id, modus: vm, vingerafdruk_koerier: c.vingerafdruk, overgenomen: true }, { nu: klok(), wie });
      uit.verzending.overgenomen++;
      return;
    }
  }
  // wv2969: Exact neemt hooguit 150 pagina's; geteld met pdftotext (de enige PDF-lezer hier). Niet te tellen = niet versturen (zichtbaar).
  if (c.exact) {
    const p = await exactPaginas(c.bijlagen, o.pdf || pdfNaarTekst);
    if (p) { D.opdrachtResultaat(fdb, op.id, { status: 'geweigerd', fout: p }, { nu: klok(), wie }); uit.verzending.geweigerd++; return; }
  }
  // wv2480: concept of direct. Eerst (alleen als de opdracht direct kan) de bijlagen vers lezen; dan in één transactie kiezen, het dagplafond
  // tellen en reserveren (D.reserveerKies = ook de hercontrole op de verse rijen). Tussen die transactie en de aanroep zit geen await.
  let bewijs = null;
  if (!eerder && o.directKlaar && D.directBesluit(fdb, op, {}).direct) bewijs = await leesBewijs(c.bijlagen, o.pdf || pdfNaarTekst, op.soort);
  const keuze = D.reserveerKies(fdb, op.id, { sleutel: tok, nu: klok(), wie, bewijs, verzender: !!o.directKlaar });
  let modus = keuze.modus;
  let mail = mailVoor(fdb, op, modus);
  let antw;
  try { antw = await io.verzender({ modus, aan: op.doeladres, onderwerp: mail.onderwerp, tekst: mail.tekst, token: tok, bijlagen: c.bijlagen }); }
  catch (e) {
    if (e && e.zekerNietVerstuurd && modus === 'versturen') antw = { status: 0, j: { code: 'vooraf' }, vooraf: true };   // direct kon niet: zo meteen concept
    else if (e && e.zekerNietVerstuurd) { D.opdrachtResultaat(fdb, op.id, { status: 'mislukt', fout: 'verzender: ' + foutSoort(e) }, { nu: klok(), wie }); uit.verzending.mislukt++; throw stopNa(e); }
    else {
      uit.verzending.geen_resultaat++;   // time-out of verbinding weg: misschien wél gemaakt → opgehaald laten, na 30 min eerst zoeken
      if (modus === 'versturen') { uit.verzending.direct_onzeker++; D.verzendNotitie(fdb, op, 'direct onzeker (geen antwoord van de verzender): nooit opnieuw direct; eerst zoeken, anders concept', { nu: klok(), wie }); }
      return;
    }
  }
  // wv2480: weigerde de verzender DIRECT vóór Gmail (Toetsen 4xx, verkeerd geheim, plafond, vooraf), dan is er zeker niets gemaakt: dezelfde
  // ronde als concept, met de reden in het besluitspoor. Een fout ná de toets (502 Gmail) is onzeker: geen tweede poging (na 30 min zoeken).
  if (modus === 'versturen' && antw && (antw.vooraf || (antw.status >= 400 && antw.status < 500))) {
    const code = kort((antw.j && antw.j.code) || antw.status, 30);
    D.terugNaarConcept(fdb, op.id, { sleutel: tok, nu: klok(), wie, reden: 'verzender weigerde direct (' + code + '): concept' });
    uit.verzending.direct_terug++;
    modus = 'concept'; mail = mailVoor(fdb, op, modus);
    try { antw = await io.verzender({ modus, aan: op.doeladres, onderwerp: mail.onderwerp, tekst: mail.tekst, token: tok, bijlagen: c.bijlagen }); }
    catch (e) {
      if (e && e.zekerNietVerstuurd) { D.opdrachtResultaat(fdb, op.id, { status: 'mislukt', fout: 'verzender: ' + foutSoort(e) }, { nu: klok(), wie }); uit.verzending.mislukt++; throw stopNa(e); }
      uit.verzending.geen_resultaat++; return;
    }
  }
  const st = antw && antw.status, j = (antw && antw.j) || {};
  // extern_id = de message-id van het concept (dezelfde id die het lees-luik bij het zoeken geeft); anders de draft-id
  const ext = (typeof j.message_id === 'string' && j.message_id) || (typeof j.extern_id === 'string' && j.extern_id) || null;
  if (st === 200 && j.ok === true && ext) {
    const r = D.opdrachtResultaat(fdb, op.id, { status: 'gelukt', extern_id: ext, modus: j.modus === 'versturen' && modus === 'versturen' ? 'versturen' : 'concept', vingerafdruk_koerier: c.vingerafdruk }, { nu: klok(), wie });
    if (r.ok) { uit.verzending.gelukt++; if (modus === 'versturen' && j.modus === 'versturen') uit.verzending.direct++; }
    return;
  }
  if (modus === 'versturen') {   // wv2480: direct, en de uitkomst is onduidelijk (Gmail-fout na de toets, 200 zonder id, 5xx): nooit opnieuw direct
    uit.verzending.direct_onzeker++; uit.verzending.geen_resultaat++;
    D.verzendNotitie(fdb, op, 'direct onzeker (verzender http ' + (Number(st) || 0) + (j.code ? ' ' + kort(j.code, 30) : '') + '): nooit opnieuw direct; eerst zoeken, anders concept', { nu: klok(), wie });
    return;   // opgehaald laten: na 30 min zoekt de voorronde/verstuurEen eerst op het token; niets gevonden → concept
  }
  if (st === 403 && ['witte_lijst', 'versturen_uit'].includes(j.code)) {
    D.opdrachtResultaat(fdb, op.id, { status: 'geweigerd', fout: 'verzender weigert (' + j.code + ')' }, { nu: klok(), wie });
    uit.verzending.geweigerd++;
    return;
  }
  if (st === 200) { uit.verzending.geen_resultaat++; return; }   // 200 zonder extern_id: onduidelijk → niet als mislukt tellen, eerst zoeken
  // verkeerd geheim of plafond: zeker niets gemaakt, en elke volgende opdracht zou hetzelfde krijgen → geen resultaat en de ronde stopt met
  // verzenden (diffreview wv855 #3); de opdracht komt na 30 min terug
  if (st === 401 || st === 429) { uit.verzending.geen_resultaat++; const e = new Error('verzender ' + st); e.code = st === 401 ? 'verzender_geheim' : 'verzender_plafond'; e.stopVerzenden = true; throw e; }
  const r = D.opdrachtResultaat(fdb, op.id, { status: 'mislukt', fout: 'verzender http ' + (Number(st) || 0) + (j.code ? ' ' + kort(j.code, 30) : '') }, { nu: klok(), wie });
  uit.verzending.mislukt++;
  if (r.definitief) uit.verzending.definitief++;
  // wv4162 (C17): een 5xx of geen status = de verzender is stuk; elke volgende opdracht zou hetzelfde krijgen → de ronde stopt met verzenden
  if (!(Number(st) >= 400 && Number(st) < 500)) { const e = new Error('verzender ' + (Number(st) || 0)); e.code = 'verzender_storing'; e.stopVerzenden = true; throw e; }
}
// wv4162 (C17): een fout die zeker vóór de verzending lag (webhook niet gevonden, verbinding geweigerd) is ook een storing: ronde stoppen
function stopNa(e) { const f = new Error('verzender ' + foutSoort(e)); f.code = 'verzender_storing'; f.stopVerzenden = true; return f; }

// ───────────────────────────── schaduw PDF-lezer (wv1431) ─────────────────────────────

// Na de transactie, nooit ervoor. De kern-uitkomst per factuur uit de database (alleen de velden die de schaduw vergelijkt).
// overgeslagen: bijlagen van het bericht die niet als document meegingen (alleen nog informatie; wv3762: de PDF-lezer sluit niets meer).
function schaduwPdf(fdb, io, berichtId, bericht, documenten, ruw, facturen, overgeslagen) {
  if (typeof io.pdfSchaduw !== 'function' || !documenten.length) return;
  try {
    const q = fdb.db.prepare('SELECT f.status, f.nummer, f.factuurdatum, f.incl, f.iban, f.entiteit, d.sha256 AS document, u.sha256 AS ubl_document, d.tekstlaag ' +
      'FROM factuur f LEFT JOIN document d ON d.id = f.document LEFT JOIN document u ON u.id = f.ubl_document WHERE f.id = ?');
    const kern = (facturen || []).map((f) => q.get(f.id)).filter(Boolean).map((x) => Object.assign({}, x, { scan: x.tekstlaag === 0 }));
    io.pdfSchaduw({ soort: 'facturen', bericht_id: berichtId || null, bericht: bericht || null, kern, overgeslagen: Number.isInteger(overgeslagen) ? overgeslagen : null,
      documenten: documenten.map((d) => ({ sha256: d.sha256, naam: d.naam, mime: d.mime, tekst: d.tekst, tekstlaag: d.tekstlaag, ubl_xml: d.ubl_xml,
        bytes: ruw.get(d.sha256) || null, patientkenmerk_koerier: !!d.patientkenmerk_koerier })) });
  } catch (e) { /* schaduw: nooit de ronde raken */ }
}

// Vóór de transactie (wv1921). docs: [{ sha256, naam, mime, tekst?, ubl_xml?, patientkenmerk_koerier }], ruw: Map sha256 → bytes. Zet per
// document model_kandidaat en ocr_tekst (vluchtig; de koerier wist ze na de transactie). → aantal gelezen documenten.
// wv3660 (David 21-11-2026): een scan (PDF zonder bruikbare tekstlaag) die Claude niet las (lezer niet live, grens, fout) kreeg geen enkele
// lezing: Beoordelen zei "velden met de hand invullen". Nu lokale OCR (io.ocrLokaal: pdftoppm + tesseract op de pod); de kern haalt er de
// velden als voorstel uit, toetst het patiëntkenmerk (vlag) en herkent een uitgaande factuur. wv3762 (review Fable ZOU 1): ook als Claude
// las maar de lokale lezing van de PDF-lezer te weinig gaf (< 40 tekens): dan is deze OCR de steuntekst voor Claude's bedragen en IBAN.
// Zelf geen taalmodel. Vluchtig zoals de rest (gewist na de transactie). → aantal gelezen.
function zonderWitLen(x) { return String(x || '').replace(/\s/g, '').length; }
async function ocrZonderModel(io, docs, ruw, o) {
  if (!io || typeof io.ocrLokaal !== 'function') return 0;
  let n = 0;
  for (const d of docs) {
    if (o && typeof o.klok === 'function' && o.klok() - o.start > GRENS.rondeMs) break;   // review ZOU 4: rondebudget op → volgende keer met de hand
    if (d.mime !== 'application/pdf' || (typeof d.ocr_tekst === 'string' && d.ocr_tekst.replace(/\s/g, '').length >= 40)) continue;
    if (!d.model_kandidaat && typeof d.ocr_tekst === 'string') continue;   // zonder Claude: één lezing is genoeg (zoals voorheen)
    if (d.tekstlaag !== false && String(d.tekst || '').trim().length >= 20) continue;   // gelijk aan K.stapSoort: dit is geen scan
    const b = ruw.get(d.sha256);
    if (!b) continue;
    let r = null;
    try { r = await io.ocrLokaal(b); } catch (e) { r = null; }
    if (r && r.ok && typeof r.tekst === 'string' && (typeof d.ocr_tekst !== 'string' || zonderWitLen(r.tekst) > zonderWitLen(d.ocr_tekst))) { d.ocr_tekst = r.tekst; n++; }
  }
  return n;
}
async function pdfLive(io, bericht, docs, ruw, overgeslagen, o) {
  if (typeof io.pdfLive !== 'function' || !docs.some((d) => d.tekst != null || d.mime === 'application/pdf')) return 0;
  if (o && typeof o.klok === 'function' && o.klok() - o.start > GRENS.rondeMs) return 0;   // rondebudget op: deze keer de tekstregels
  let r = null;
  try {
    r = await io.pdfLive({ soort: 'facturen', bericht: bericht || null, overgeslagen: Number.isInteger(overgeslagen) ? overgeslagen : null,
      documenten: docs.map((d) => ({ sha256: d.sha256, naam: d.naam, mime: d.mime, ubl_xml: d.ubl_xml, bytes: ruw.get(d.sha256) || null, patientkenmerk_koerier: !!d.patientkenmerk_koerier })) });
  } catch (e) { r = null; }
  if (!r || !r.open || !r.perDoc) return 0;
  let n = 0;
  for (const d of docs) { const x = r.perDoc[d.sha256]; if (x && x.kandidaat) { d.model_kandidaat = x.kandidaat; d.ocr_tekst = typeof x.ocr_tekst === 'string' ? x.ocr_tekst : null; n++; } }
  return n;
}

// ───────────────────────────── te_lezen-uploads ─────────────────────────────

async function leesUploads(fdb, pdf, o) {
  const tel = { gelezen: 0, facturen: 0, fout: 0, claude: 0 };
  // een upload die drie keer faalt, wordt overgeslagen en telt niet mee in de 20 (anders houden kapotte PDF's elke nieuwere tegen; diffreview wv855 #6)
  const pogingen = json(D.metaLees(fdb, 'koerier_upload_fout'), {}) || {};
  const opgegeven = Object.keys(pogingen).filter((k) => pogingen[k] >= 3 && /^[0-9a-f]{16}$/.test(k));
  tel.overgeslagen = opgegeven.length;
  const docs = fdb.db.prepare("SELECT d.* FROM document d WHERE d.te_lezen = 1 AND d.soort = 'pdf' AND NOT EXISTS (SELECT 1 FROM factuur f WHERE f.document = d.id OR f.ubl_document = d.id) " +
    'AND d.id NOT IN (SELECT value FROM json_each(?)) ORDER BY d.aangemaakt_op LIMIT ?').all(JSON.stringify(opgegeven), GRENS.teLezen);
  for (const d of docs) {
    if (o.klok() - o.start > GRENS.rondeMs * 2) break;
    try {
      const bytes = D.stukLees(fdb, d.sha256);
      const t = await pdf(bytes);
      if (!t.ok) throw Object.assign(new Error('pdftotext'), { code: t.fout });
      const docs = [{ sha256: d.sha256, naam: d.naam, mime: d.mime || 'application/pdf', bytes: d.bytes, tekst: t.tekst, tekstlaag: t.tekstlaag }];
      const ruw = new Map([[d.sha256, bytes]]);
      tel.claude = (tel.claude || 0) + await pdfLive(o.io || {}, null, docs, ruw, 0, o);
      await ocrZonderModel(o.io || {}, docs, ruw, o);   // wv3660 (review ZOU 6): ook een geüploade scan
      const v = F.verwerkBericht(fdb, { bericht: null, documenten: docs }, { wie: o.wie, nu: o.klok(), geupload_door: d.geupload_door });
      schaduwPdf(fdb, o.io || {}, null, null, docs, ruw, v.facturen, 0);
      for (const x of docs) { x.tekst = null; x.ocr_tekst = null; x.model_kandidaat = null; }
      tel.gelezen++; tel.facturen += v.facturen.length;
      delete pogingen[d.id];
    } catch (e) { tel.fout++; pogingen[d.id] = (pogingen[d.id] || 0) + 1; }
  }
  for (const k of Object.keys(pogingen)) {
    if (pogingen[k] < 3 && !docs.some((d) => d.id === k)) delete pogingen[k];
    else if (pogingen[k] >= 3 && !fdb.db.prepare('SELECT 1 FROM document WHERE id = ? AND te_lezen = 1').get(k)) delete pogingen[k];
  }
  D.metaZet(fdb, 'koerier_upload_fout', JSON.stringify(pogingen));
  hartslag(fdb, 'upload', 'upload', o, { ok: tel.fout === 0, aantallen: tel, fouten: [] });
  return tel;
}

function hartslag(fdb, soort, naam, o, r) {
  D.transactie(fdb, function () {
    let b = fdb.db.prepare('SELECT id FROM bron WHERE soort = ? ORDER BY naam LIMIT 1').get(soort);
    if (!b) { b = { id: D.nieuwId() }; D.voegToe(fdb, 'bron', { id: b.id, soort, naam, actief: soort === 'upload' ? 1 : 0 }); }
    rondeVoor(fdb, b.id, o, r);
  });
}
function rondeVoor(fdb, bronId, o, r) {
  D.voegToe(fdb, 'bron_ronde', { bron: bronId, start: nuIso(o.start || o.klok()), eind: nuIso(o.klok()), ok: r.ok ? 1 : 0, aantallen: r.aantallen, fouten: r.fouten || [], niet_gelezen: r.niet_gelezen || null });
}

// ───────────────────────────── verzamelpostvak ─────────────────────────────

/*
 * Het verzamelpostvak via het lees-luik (bronnen.md): zoeken in een venster (bij 25 treffers het venster halveren), per nieuw bericht de
 * bijlagenlijst, per PDF/XML de bytes (≤ 8 MB per mail: daarboven "te groot", niet gelezen), pdftotext vluchtig, bij doorgestuurde mail
 * de oorspronkelijke afzender uit de mailtekst (die tekst wordt nergens bewaard). Dan bericht + stukken + besliskader in één transactie.
 */
async function leesPostvak(fdb, bron, io, pdf, o) {
  const tel = { berichten_gezien: 0, nieuw: 0, bijlagen: 0, te_groot: 0, fout: 0, facturen: 0, claude: 0 };
  const fouten = [], nietGelezen = [];
  const query = D.metaLees(fdb, 'koerier_query') || 'to:d.schaap+facturen@gmail.com has:attachment';
  const eigen = (json(D.metaLees(fdb, 'koerier_eigen_adressen'), null) || ['d.schaap@gmail.com', 'dokterschaap@gmail.com']).map((x) => String(x).toLowerCase());
  const vandaag = dagAmsterdam(o.start);
  const laatst = fdb.db.prepare('SELECT max(start) AS s FROM bron_ronde WHERE bron = ? AND ok = 1').get(bron.id).s;
  let van = plusDagen(vandaag, -GRENS.bronDagen);
  if (laatst) { const l = plusDagen(dagAmsterdam(Date.parse(laatst)), -2); if (l > van) van = l; }
  const mails = new Map();
  let afgekapt = false;
  async function venster(q, a, b, diepte) {
    const lijst = await zoekHerkans(io, q + ' after:' + gmailDag(a) + ' before:' + gmailDag(b), o);
    const dagen = K.dagenTussen(a, b);
    if (lijst.length >= 25 && dagen > 1 && diepte < 8) { const m = plusDagen(a, Math.floor(dagen / 2)); await venster(q, a, m, diepte + 1); await venster(q, m, b, diepte + 1); return; }
    if (lijst.length >= 25) afgekapt = true;
    for (const m of lijst) if (!mails.has(m.id)) mails.set(m.id, m);
  }
  // wv1973 (OVIS MailMan B5, bouwplan O.6): MailMan zet het label FACTUUR soms later dan de ontvangst (Jev-wacht, inhaalslag, live zetten),
  // dus buiten het venster hierboven (laatste ronde min 2 dagen). Een tweede zoekvraag (meta koerier_query_label, bv. 'label:FACTUUR
  // has:attachment') kijkt altijd GRENS.bronDagen terug; wat al gelezen is valt er hieronder af (bericht.message_id), dezelfde pdf via
  // +facturen én het label geeft in de app "dubbel" op sha256. Geen meta = als vóór wv1973.
  const labelQuery = D.metaLees(fdb, 'koerier_query_label');
  try {
    await venster(query, plusDagen(van, -1), plusDagen(vandaag, 1), 0);
    if (labelQuery) await venster(labelQuery, plusDagen(vandaag, -GRENS.bronDagen - 1), plusDagen(vandaag, 1), 0);
  }
  catch (e) { hartslag(fdb, 'verzamelpostvak', bron.naam, o, { ok: false, aantallen: tel, fouten: [{ wat: 'mail_zoeken', melding: foutSoort(e) }] }); return { ok: false, fout: 'zoeken', soort: foutSoort(e), aantallen: tel }; }
  if (afgekapt) nietGelezen.push('meer dan 25 mails op één dag');
  const bekend = fdb.db.prepare('SELECT 1 FROM bericht WHERE bron = ? AND message_id = ?');
  const eigenUit = [...mails.values()].filter((m) => eigenVerzondenAanAnderen(m, eigen)).length;   // wv2464
  if (eigenUit) tel.eigen_verzonden = eigenUit;
  const nieuw = [...mails.values()].filter((m) => !bekend.get(bron.id, m.id) && !eigenVerzondenAanAnderen(m, eigen)).sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
  tel.berichten_gezien = mails.size;
  for (const m of nieuw.slice(0, GRENS.berichten)) {
    try { tel.facturen += await leesBericht(fdb, bron, io, pdf, m, eigen, o, tel, nietGelezen); tel.nieuw++; }
    catch (e) { tel.fout++; fouten.push({ wat: 'bericht', id: kort(m.id, 40), melding: foutSoort(e) }); if (e instanceof LuikFout) break; }
  }
  if (nieuw.length > GRENS.berichten) nietGelezen.push('nog ' + (nieuw.length - GRENS.berichten) + ' mails voor de volgende ronde');
  const ok = tel.fout === 0;
  hartslag(fdb, 'verzamelpostvak', bron.naam, o, { ok, aantallen: tel, fouten, niet_gelezen: nietGelezen.length ? nietGelezen : null });
  return { ok, aantallen: tel };
}
// x (wv4490, alleen de bron met_de_hand): { na(shas) in dezelfde transactie, zonderEigenAfzender: een eigen adres als afzender wordt leeg }
async function leesBericht(fdb, bron, io, pdf, m, eigen, o, tel, nietGelezen, x) {
  x = x || {};
  let lijst;
  try { lijst = await io.luik({ actie: 'mail_bijlage', id: m.id }); } catch (e) { throw new LuikFout(foutSoort(e)); }
  if (!lijst || typeof lijst !== 'object') throw new LuikFout('geen_lijst');
  const documenten = [];
  const totaalBijlagen = Array.isArray(lijst.bijlagen) ? lijst.bijlagen.length : 0;
  if (lijst.fout) {
    if (/te groot/i.test(String(lijst.fout))) { tel.te_groot++; nietGelezen.push('bijlagen > 8 MB'); }
    else throw new LuikFout('bijlagenlijst');
  } else {
    const kand = (Array.isArray(lijst.bijlagen) ? lijst.bijlagen : []).filter((b) => b && typeof b.naam === 'string' &&
      (/pdf/i.test(String(b.mime)) || /\.(pdf|xml)$/i.test(b.naam) || /xml/i.test(String(b.mime))));
    const namen = new Set();
    for (const b of kand.slice(0, 10)) {
      if (namen.has(b.naam)) continue;   // dubbele naam: het lees-luik geeft er maar één
      namen.add(b.naam);
      let r;
      try { r = await io.luikBytes({ actie: 'mail_bijlage', id: m.id, naam: b.naam }); } catch (e) { throw new LuikFout(foutSoort(e)); }
      if (!r || !r.bytes) { if (r && r.json && /te groot/i.test(String(r.json.fout))) { tel.te_groot++; continue; } throw new LuikFout('bijlage'); }
      const bytes = Buffer.isBuffer(r.bytes) ? r.bytes : Buffer.from(r.bytes);
      if (!bytes.length || bytes.length > GRENS.bijlageBytes) { tel.te_groot++; continue; }
      tel.bijlagen++;
      const isPdf = bytes.subarray(0, 5).toString('latin1') === '%PDF-';
      const isXml = !isPdf && /^\s*(?:﻿)?</.test(bytes.subarray(0, 200).toString('utf8'));
      if (!isPdf && !isXml) continue;
      const doc = { naam: kort(b.naam, 255), mime: isPdf ? 'application/pdf' : 'application/xml', bytes: bytes.length, _bytes: bytes };
      if (isPdf) { const t = await pdf(bytes); doc.tekst = t.ok ? t.tekst : ''; doc.tekstlaag = !!(t.ok && t.tekstlaag); }
      else doc.ubl_xml = bytes.toString('utf8');
      doc.patientkenmerk_koerier = !!(doc.tekst && K.stapPatientkenmerk([doc.tekst]).kenmerk);
      documenten.push(doc);
    }
  }
  let afzender = kort(m.van, 320);
  if (documenten.length && isDoorgestuurd(m, eigen)) {
    try { const vol = await io.luik({ actie: 'mail_lezen', id: m.id }); const a = oorspronkelijkeAfzender(vol && vol.tekst); if (a) afzender = a; }
    catch (e) { /* dan blijft de doorstuurder de afzender (bronnen.md) */ }
  }
  // wv4490: Davids eigen verzonden mail (een PDF uit een portaal, of het origineel niet te vinden): zijn eigen adres is geen leverancier
  // (de kern zou zijn naam als leveranciersnaam nemen, of het stuk als uitgaand zien)
  if (x.zonderEigenAfzender && afzender) {
    const a = String(afzender).toLowerCase(), zelf = String(m.van || '').toLowerCase().match(/[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}/);
    if ((zelf && a.indexOf(zelf[0]) >= 0) || eigen.some((e) => a.indexOf(e) >= 0)) afzender = null;
  }
  // stukken eerst naar schijf (atomair, idempotent), dan in één transactie bericht + besliskader
  const ruw = new Map();
  for (const d of documenten) { const st = D.stukSchrijf(fdb, d._bytes); d.sha256 = st.sha256; ruw.set(d.sha256, d._bytes); delete d._bytes; }
  if (documenten.length) tel.claude = (tel.claude || 0) + await pdfLive(io, { afzender, onderwerp: m.onderwerp }, documenten, ruw, totaalBijlagen - documenten.length, o);
  if (documenten.length) await ocrZonderModel(io, documenten, ruw, o);   // wv3660
  let n = 0, nieuwId = null, vf = null;
  D.transactie(fdb, function () {
    if (fdb.db.prepare('SELECT 1 FROM bericht WHERE bron = ? AND message_id = ?').get(bron.id, m.id)) return;
    const id = D.nieuwId();
    nieuwId = id;
    D.voegToe(fdb, 'bericht', { id, bron: bron.id, message_id: kort(m.id, 200), draad_id: kort(m.thread_id, 200), afzender, onderwerp: kort(m.onderwerp, 300),
      datum_lokaal: kort(m.datum_lokaal, 40), bron_link: 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(String(m.id).slice(0, 100)), ontvangen_op: nuIso(o.klok()) });
    if (!documenten.length) return;
    const v = F.verwerkBericht(fdb, { bericht: { id, message_id: m.id, afzender, onderwerp: m.onderwerp }, documenten }, { wie: o.wie, nu: o.klok() });
    n = v.facturen.length; vf = v.facturen;
    if (x.na) x.na(documenten.map((d) => d.sha256));   // wv4490: in dezelfde transactie (met_de_hand), zodat er geen moment te_beoordelen tussen zit
  });
  if (vf) schaduwPdf(fdb, io, nieuwId, { afzender, onderwerp: m.onderwerp }, documenten, ruw, vf, totaalBijlagen - documenten.length);
  for (const d of documenten) { d.tekst = null; d.ubl_xml = null; d.ocr_tekst = null; d.model_kandidaat = null; }   // vluchtig: weg (de schaduw houdt zijn eigen verwijzing tot hij klaar is)
  ruw.clear();
  return n;
}


// ───────────────────────────── met de hand naar de boekhouder (wv4490) ─────────────────────────────

/*
 * wv4490 (Facturen na F5, bouwplan Facturen-app § 10): David stuurt soms zelf een factuur naar het Exact-inkoopadres van een entiteit (een
 * doorgestuurde leveranciersmail, of een PDF die hij uit een portaal haalde). Gemeten 23-10 t/m 1-12: 13 van de 20 stonden niet in de app;
 * 10 daarvan kwamen nooit langs de facturenlens van de Intake (nooit in de Intake, of een eigen bestand). Daarom leest de koerier die eigen
 * verzonden mail zelf: in:sent met bijlage aan een inkoopadres uit de entiteitentabel (route exact; het mailadres van de boekhouder krijgt
 * ook correspondentie en blijft erbuiten), zonder het token van de koerier ([ref F…]). Elk bericht gaat door hetzelfde besliskader als het
 * postvak (leesBericht); een factuur die daar op te_beoordelen uitkomt, of die al op te_beoordelen stond (zelfde sha256, uit het postvak of de
 * Intake), gaat in dezelfde transactie naar met_de_hand met de entiteit van het adres (D.metDeHand). Nooit een opdracht: wat David zelf
 * verstuurde, verstuurt de app niet nog eens; een later binnenkomend zelfde bestand is dubbel op sha256.
 */
function inkoopAdressen(fdb) {
  const r = fdb.db.prepare("SELECT sleutel, lower(boekhoud_doel) AS a FROM entiteit WHERE boekhoud_route = 'exact' AND sleutel <> 'prive' AND boekhoud_doel LIKE '%_@_%'").all();
  return r.filter((x) => /^[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(x.a));
}
// De entiteit van een met de hand verstuurde mail: precies één inkoopadres in aan/cc → die entiteit; geen of meer → null.
function handEntiteit(m, adressen) {
  const ontv = [].concat(m.aan || [], m.cc || []).join(',').toLowerCase().match(/[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}/g) || [];
  const ents = [...new Set(adressen.filter((x) => ontv.includes(x.a)).map((x) => x.sleutel))];
  return ents.length === 1 ? ents[0] : null;
}
function isMetDeHand(m, adressen) {
  const lab = Array.isArray(m && m.labels) ? m.labels : [];
  if (!lab.includes('SENT') || lab.includes('DRAFT')) return false;
  if (/\[ref F[VA][0-9a-f]{16}\]/.test(String(m.onderwerp || ''))) return false;   // de koerier zelf (concept dat David verstuurde, of direct)
  return handEntiteit(m, adressen) !== null;
}
async function leesMetDeHand(fdb, bron, io, pdf, o) {
  const tel = { berichten_gezien: 0, nieuw: 0, bijlagen: 0, te_groot: 0, fout: 0, facturen: 0, claude: 0, met_de_hand: 0, al_in_app: 0, zonder_factuur: 0 };
  const fouten = [], nietGelezen = [];
  const adressen = inkoopAdressen(fdb);
  const rond = (r) => { D.transactie(fdb, function () { rondeVoor(fdb, bron.id, o, r); }); return r; };
  if (!adressen.length) return rond({ ok: true, aantallen: tel, niet_gelezen: ['geen inkoopadressen'] });
  const eigen = (json(D.metaLees(fdb, 'koerier_eigen_adressen'), null) || ['d.schaap@gmail.com', 'dokterschaap@gmail.com']).map((x) => String(x).toLowerCase());
  const vandaag = dagAmsterdam(o.start);
  const laatst = fdb.db.prepare('SELECT max(start) AS s FROM bron_ronde WHERE bron = ? AND ok = 1').get(bron.id).s;
  let van = laatst ? plusDagen(dagAmsterdam(Date.parse(laatst)), -2) : [HAND_START, plusDagen(vandaag, -GRENS.bronDagen)].sort()[0];
  if (laatst && van < plusDagen(vandaag, -GRENS.bronDagen)) van = plusDagen(vandaag, -GRENS.bronDagen);
  // bleef er de vorige keer iets liggen (plafond of tijd), dan kijkt dit venster terug tot de dag van de oudste die bleef liggen
  const rest = D.metaLees(fdb, 'koerier_hand_rest');
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(rest || '')) && rest < van) van = rest;
  // review wv4490 ZOU 1: ook cc; MOET 2: een volle dag (25 = het plafond van het luik) per adres opnieuw; nog vol = niet geslaagd (zichtbaar)
  const query = (l) => 'in:sent has:attachment {' + l.map((x) => 'to:' + x.a + ' cc:' + x.a).join(' ') + '}';
  const mails = new Map();
  let afgekapt = false;
  async function venster(a, b, diepte, l) {
    const lijst = await zoekHerkans(io, query(l) + ' after:' + gmailDag(a) + ' before:' + gmailDag(b), o);
    const dagen = K.dagenTussen(a, b);
    if (lijst.length >= 25 && dagen > 1 && diepte < 8) { const m = plusDagen(a, Math.floor(dagen / 2)); await venster(a, m, diepte + 1, l); await venster(m, b, diepte + 1, l); return; }
    if (lijst.length >= 25 && l.length > 1) { for (const x of l) await venster(a, b, diepte + 1, [x]); return; }
    if (lijst.length >= 25) afgekapt = true;
    for (const m of lijst) if (!mails.has(m.id)) mails.set(m.id, m);
  }
  // in stukken van hooguit 7 dagen: het luik haalt volle mails op en meldt bij een groot venster 'deels mislukt' (terugtoets 1-12)
  try { const eind = plusDagen(vandaag, 1); for (let a = plusDagen(van, -1); a < eind; a = plusDagen(a, 7)) await venster(a, [plusDagen(a, 7), eind].sort()[0], 0, adressen); }
  catch (e) { return rond({ ok: false, aantallen: tel, fouten: [{ wat: 'mail_zoeken', melding: foutSoort(e) }] }); }
  if (afgekapt) nietGelezen.push('meer dan 25 mails op één dag');
  const bekend = fdb.db.prepare('SELECT 1 FROM bericht WHERE bron = ? AND message_id = ?');
  const kand = [...mails.values()].filter((m) => isMetDeHand(m, adressen));
  const nieuw = kand.filter((m) => !bekend.get(bron.id, m.id)).sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
  tel.berichten_gezien = kand.length;
  let gelezen = 0;
  const leesStart = o.klok();   // het budget telt vanaf het lezen (het zoeken zelf is begrensd door het luik), anders kan een trage zoekvraag elke ronde alles opeten
  for (const m of nieuw) {
    if (gelezen >= GRENS.handBerichten || (gelezen > 0 && o.klok() - leesStart > GRENS.handMs)) break;
    gelezen++;
    const ent = handEntiteit(m, adressen);
    try {
      tel.facturen += await leesBericht(fdb, bron, io, pdf, m, eigen, o, tel, nietGelezen, { zonderEigenAfzender: true, na: function (shas) {
        const r = D.metDeHand(fdb, shas, { nu: o.klok(), wie: o.wie, entiteit: ent, message_id: m.id });
        tel.met_de_hand += r.gezet.length; tel.al_in_app += r.al; tel.zonder_factuur += r.zonder;
      } });
      tel.nieuw++;
    } catch (e) { tel.fout++; fouten.push({ wat: 'bericht', id: kort(m.id, 40), melding: foutSoort(e) }); if (e instanceof LuikFout) break; }
  }
  if (nieuw.length > gelezen) {
    nietGelezen.push('nog ' + (nieuw.length - gelezen) + ' mails voor de volgende ronde');
    D.metaZet(fdb, 'koerier_hand_rest', String(nieuw[gelezen].dag_lokaal || dagAmsterdam(Date.parse(nieuw[gelezen].datum) || o.start)).slice(0, 10));
  } else if (D.metaLees(fdb, 'koerier_hand_rest')) D.metaZet(fdb, 'koerier_hand_rest', '');
  // een volle dag die ook per adres vol bleef: niet geslaagd, zodat het venster de volgende ronde niet voorbij die dag schuift
  return rond({ ok: tel.fout === 0 && !afgekapt, aantallen: tel, fouten, niet_gelezen: nietGelezen.length ? nietGelezen : null });
}

// ───────────────────────────── OVIS Intake als tweede bron (wv1919) ─────────────────────────────

/*
 * OVIS Intake stap 3d (bouwplan vault "01_Ontwikkeling/OVIS Intake - één ingang en router (bouwplan 24-10-2026).md" § 12.4.4). Een stuk dat
 * de router naar de facturenlens stuurde (bestemming 'aangeboden') leest de koerier hier als bericht in: bytes uit de Intake-blob (via
 * io.intake.lijst, in het geheugen), pdftotext vluchtig, hetzelfde besliskader (F.verwerkBericht, dubbel op sha256: een pdf die al via het
 * verzamelpostvak binnenkwam wordt stil overgeslagen), daarna terugmelden (io.intake.uitkomst → bestemming 'bevestigd' + uitvoering in
 * intake.sqlite). Bevestigen in de Facturen-app blijft Davids knop: hier wordt alleen ingelezen. De router geeft alleen stukken die de
 * patiëntmarker doorliet (nooit een vastgehouden stuk); Claude (PDF-lezer live) en de schaduw alleen met een Jev-uitslag onder de drempel
 * en niet na Davids "gewoon verwerken", gelijk aan de kennislens. Eén bronrij per Intake-bron (naam 'intake:<bron>'), message_id = de id in
 * die bron (Gmail-id), zodat MailMan (factuur verwerkt, factuurstap) dit bericht vindt zoals een bericht uit het verzamelpostvak.
 */
// wv4879: welke kantoorsoort is deze bijlage? Zip-kop (PK\x03\x04) én naam of mime van een Word-/OpenDocument-tekst; anders null (ook .doc).
function kantoorSoort(bytes, naam, mime) {
  if (!bytes || bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return null;
  const n = String(naam || '').toLowerCase(), m = String(mime || '').toLowerCase();
  if (/\.docx$/.test(n) || m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (/\.odt$/.test(n) || m === 'application/vnd.oasis.opendocument.text') return 'odt';
  return null;
}
// → de PDF-bytes of null. Nooit een fout naar buiten: een mislukte omzetting is een niet gelezen bijlage.
async function kantoorNaarPdf(io, bytes, soort, naam) {
  if (!io || typeof io.naarPdf !== 'function') return null;
  let r = null;
  try { r = await io.naarPdf(bytes, soort, naam); } catch (e) { r = null; }
  const b = r && r.ok && r.bytes ? (Buffer.isBuffer(r.bytes) ? r.bytes : Buffer.from(r.bytes)) : null;
  return b && b.length && b.length <= GRENS.bijlageBytes && b.subarray(0, 5).toString('latin1') === '%PDF-' ? b : null;
}
// wv4879: deze codes gaan over één stuk (wat erin zit), niet over de koerier of de pod: een waarschuwing, de ronde blijft ok (geen 500). De
// router krijgt de fout terug en geeft het stuk na vijf pogingen aan David.
const INTAKE_STUK_CODES = ['geen_document', 'te_groot', 'ontbreekt', 'stuk'];
function intakeNaam(bron) { return 'intake:' + String(bron || 'onbekend').replace(/[^a-z0-9:-]/gi, '').slice(0, 60); }
function intakeBron(fdb, bron) {
  const naam = intakeNaam(bron);
  let b = fdb.db.prepare("SELECT * FROM bron WHERE soort = 'intake' AND naam = ?").get(naam);
  if (!b) { b = { id: D.nieuwId(), soort: 'intake', naam, actief: 1 }; D.voegToe(fdb, 'bron', b); }
  return b;
}
const intakeTel = () => ({ stukken: 0, ingelezen: 0, al_ingelezen: 0, facturen: 0, documenten: 0, fout: 0, claude: 0, knoop_id: 0, omgezet: 0, niet_bruikbaar: 0 });
async function leesIntake(fdb, io, pdf, o) {
  const tel = intakeTel();
  const fouten = [], waarschuwingen = [];
  const per = new Map();   // wv2617: intakeNaam → { bron, tel, fouten } (de hartslag per Intake-bron)
  let stukken;
  try { stukken = await io.intake.lijst(GRENS.intake); } catch (e) { intakeHartslag(fdb, o, false, per); return { ok: false, fout: 'lijst', aantallen: tel }; }
  if (!Array.isArray(stukken)) { intakeHartslag(fdb, o, false, per); return { ok: false, fout: 'lijst', aantallen: tel }; }
  const eigen = (json(D.metaLees(fdb, 'koerier_eigen_adressen'), null) || ['d.schaap@gmail.com', 'dokterschaap@gmail.com']).map((x) => String(x).toLowerCase());
  for (const s of stukken) {
    if (o.klok() - o.start > GRENS.rondeMs * 2) break;
    const naam = intakeNaam(s && s.bron);
    if (!per.has(naam)) per.set(naam, { bron: s && s.bron, tel: intakeTel(), fouten: [] });
    const p = per.get(naam);
    p.tel.stukken++;
    try {
      const r = await leesIntakeStuk(fdb, io, pdf, s, eigen, o, p.tel);
      await io.intake.uitkomst(s.stuk_id, s.versie, { ok: true, uitkomst: r });
    } catch (e) {
      // wv4879: een stuk zonder bruikbaar document (bv. een Word-bijlage die niet om te zetten was) is een waarschuwing, geen fout van de ronde
      if (e && INTAKE_STUK_CODES.indexOf(e.code) >= 0) { p.tel.niet_bruikbaar++; waarschuwingen.push({ wat: 'intake_stuk', soort: kort(e.code, 40) }); }
      else { p.tel.fout++; p.fouten.push({ wat: 'stuk', id: kort(s && s.stuk_id, 40), melding: foutSoort(e) }); }
      try { await io.intake.uitkomst(s.stuk_id, s.versie, { ok: false, code: foutSoort(e) }); } catch (e2) { /* volgende ronde opnieuw (blijft aangeboden) */ }
    }
  }
  for (const p of per.values()) { for (const k of Object.keys(tel)) tel[k] += p.tel[k]; fouten.push(...p.fouten); }
  intakeHartslag(fdb, o, true, per);
  return { ok: tel.fout === 0, aantallen: tel, waarschuwingen };
}
/*
 * wv2617 (David 7-11-2026, Engineer-knop: rode melding 'intake:gmail:david' terwijl alles liep). Vroeger alleen een ronde als er stukken waren
 * (en op de eerste Intake-bron op naam): een dag zonder Intake-factuur kleurde de bron na 26 u rood. Nu na elke lijst-aanroep een ronde voor
 * elke Intake-bron die de koerier kent (minstens intake:gmail:david): gelukte lijst → ok tenzij een stuk van die bron faalde; mislukte lijst
 * → ok 0 (dan terecht rood).
 */
function intakeHartslag(fdb, o, lijstOk, per) {
  D.transactie(fdb, function () {
    intakeBron(fdb, 'gmail:david');
    for (const p of per.values()) intakeBron(fdb, p.bron);
    for (const b of fdb.db.prepare("SELECT id, naam FROM bron WHERE soort = 'intake' ORDER BY naam").all()) {
      const p = per.get(b.naam);
      const t = p ? p.tel : intakeTel();
      rondeVoor(fdb, b.id, o, lijstOk ? { ok: t.fout === 0, aantallen: t, fouten: p ? p.fouten : [] } : { ok: false, aantallen: t, fouten: [{ wat: 'lijst' }] });
    }
  });
}
async function leesIntakeStuk(fdb, io, pdf, s, eigen, o, tel) {
  if (!s || typeof s.stuk_id !== 'string' || !Array.isArray(s.documenten)) throw Object.assign(new Error('stuk onvolledig'), { code: 'stuk' });
  if (s.ontbreekt > 0) throw Object.assign(new Error('bijlage niet meer in Intake'), { code: 'ontbreekt' });
  const bron = D.transactie(fdb, function () { return intakeBron(fdb, s.bron); });
  const mid = kort(s.bron_id || s.stuk_id, 200);
  if (fdb.db.prepare('SELECT 1 FROM bericht WHERE bron = ? AND message_id = ?').get(bron.id, mid)) { tel.al_ingelezen++; return 'al_ingelezen'; }
  const documenten = [];
  let kantoorMis = 0;   // wv4879: Word-/ODT-bijlagen die niet om te zetten waren
  for (const b of s.documenten) {
    let bytes = Buffer.isBuffer(b.bytes) ? b.bytes : Buffer.from(b.bytes || '');
    if (!bytes.length || bytes.length > GRENS.bijlageBytes) continue;
    let isPdf = bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    const isXml = !isPdf && /^\s*(?:﻿)?</.test(bytes.subarray(0, 200).toString('utf8'));
    let naam = b.naam;
    const ks = !isPdf && !isXml ? kantoorSoort(bytes, b.naam, b.mime) : null;
    if (ks) {
      const pdfBytes = await kantoorNaarPdf(io, bytes, ks, b.naam);
      if (!pdfBytes) { kantoorMis++; continue; }
      bytes = pdfBytes; isPdf = true; tel.omgezet++;
      naam = String(b.naam || 'document').replace(/\.(docx|odt)$/i, '') + '.pdf';
    }
    if (!isPdf && !isXml) continue;
    const doc = { naam: kort(naam, 255), mime: isPdf ? 'application/pdf' : 'application/xml', bytes: bytes.length, _bytes: bytes };
    if (isPdf) { const t = await pdf(bytes); doc.tekst = t.ok ? t.tekst : ''; doc.tekstlaag = !!(t.ok && t.tekstlaag); }
    else doc.ubl_xml = bytes.toString('utf8');
    doc.patientkenmerk_koerier = !!(doc.tekst && K.stapPatientkenmerk([doc.tekst]).kenmerk);
    documenten.push(doc);
  }
  // review wv1919 MOET 1: een te grote of onleesbare bijlage is geen geslaagde levering (anders verdween de factuur stil uit Intake): fout
  // richting de router, die het na vijf pogingen aan David teruggeeft
  // wv4879: een Word-bijlage naast een gelezen pdf/UBL die niet om te zetten was, houdt het stuk niet tegen (vóór wv4879 bood de router hem niet
  // eens aan); zonder enig document blijft het geen_document
  if (s.te_groot > 0 || documenten.length + kantoorMis < s.documenten.length || !documenten.length) throw Object.assign(new Error('bijlage te groot of geen pdf/UBL'), { code: s.te_groot > 0 ? 'te_groot' : 'geen_document' });
  tel.documenten += documenten.length;
  let afzender = kort(s.van, 320);
  if (documenten.length && s.mailtekst && isDoorgestuurd({ van: s.van, onderwerp: s.onderwerp }, eigen)) { const a = oorspronkelijkeAfzender(s.mailtekst); if (a) afzender = a; }
  const ruw = new Map();
  for (const d of documenten) { const st = D.stukSchrijf(fdb, d._bytes); d.sha256 = st.sha256; ruw.set(d.sha256, d._bytes); delete d._bytes; }
  // wv3762 (David 21-11-2026 14:00): Claude leest ook een stuk na "gewoon verwerken" van de patiëntmarker (geen patiëntrem vóór het model).
  // Jev (injectiedetector, beveiliging) blijft: zonder Jev-uitslag onder de drempel geen model, zoals de kennislens.
  const model = s.jev === 'onder';
  if (documenten.length && model) tel.claude += await pdfLive(io, { afzender, onderwerp: s.onderwerp }, documenten, ruw, 0, o);
  if (documenten.length) await ocrZonderModel(io, documenten, ruw, o);   // wv3660/wv3762: scan zonder (bruikbare) lokale tekst → lokale OCR
  // wv3660: een scan die David vrijgaf na de patiëntmarker van Intake ("gewoon verwerken") en die Facturen zelf niet kon lezen (geen OCR-tekst):
  // alleen de eigenaar. Een leesbaar stuk toetst de kern zelf (review ZOU 3: anders viel elke vrijgegeven inkoopfactuur uit de betaalstroom).
  // wv3762: dit is een vlag (wie de factuur ziet), geen rem vóór Claude. "Zelf gelezen" = minstens 40 tekens lokale tekst (zelfde drempel als
  // velden_ocr in de kern), met of zonder Claude; las alleen Claude het stuk, dan telt het als niet zelf gelezen.
  if (s.na_keuze === true) for (const d of documenten) if (d.mime === 'application/pdf' && !(d.tekstlaag !== false && String(d.tekst || '').trim().length >= 20) && !(typeof d.ocr_tekst === 'string' && d.ocr_tekst.replace(/\s/g, '').length >= 40)) d.patientkenmerk_koerier = true;
  let vf = null, nieuwId = null, al = false;
  D.transactie(fdb, function () {
    if (fdb.db.prepare('SELECT 1 FROM bericht WHERE bron = ? AND message_id = ?').get(bron.id, mid)) { al = true; return; }
    nieuwId = D.nieuwId();
    D.voegToe(fdb, 'bericht', { id: nieuwId, bron: bron.id, message_id: mid, draad_id: kort(s.thread_id, 200), afzender, onderwerp: kort(s.onderwerp, 300),
      datum_lokaal: kort(s.ontvangen, 40), bron_link: s.bron === 'gmail:david' && /^[0-9a-f]{12,24}$/.test(mid) ? 'https://mail.google.com/mail/u/0/#all/' + mid : null, ontvangen_op: nuIso(o.klok()) });
    if (!documenten.length) return;
    // wv2480: het Intake-label mogelijk medisch gaat als besluit mee (alleen als de router het meegeeft; anders geen direct verzenden)
    const v = F.verwerkBericht(fdb, { bericht: { id: nieuwId, message_id: mid, afzender, onderwerp: s.onderwerp }, documenten },
      { wie: o.wie, nu: o.klok(), mogelijk_medisch: typeof s.mogelijk_medisch === 'boolean' ? s.mogelijk_medisch : undefined });
    vf = v.facturen;
  });
  if (al) { tel.al_ingelezen++; return 'al_ingelezen'; }
  if (vf && model) schaduwPdf(fdb, io, nieuwId, { afzender, onderwerp: s.onderwerp }, documenten, ruw, vf, 0);
  for (const d of documenten) { d.tekst = null; d.ubl_xml = null; d.ocr_tekst = null; d.model_kandidaat = null; }
  ruw.clear();
  tel.ingelezen++;
  const n = vf ? vf.length : 0;
  tel.facturen += n;
  // knoop_id (§ 12.4.4): domein alleen als de afzender met DKIM vaststaat en het geen doorgestuurde mail van David is
  if (n && typeof io.knoopVoor === 'function') {
    const echt = s.dkim === 'uitgelijnd' && afzender === kort(s.van, 320) && !eigen.includes(String(s.van || '').toLowerCase());
    tel.knoop_id += await knoopVul(fdb, io, vf.map((f) => f.id), echt ? String(s.van).split('@')[1] : null, o);
  }
  return n ? 'facturen:' + n : 'al_in_facturen';
}
/*
 * leverancier.knoop_id deterministisch vullen (§ 12.4.4): KvK van de factuur (of het vaste afzenderdomein) gelijk aan een ACTIEF kenmerk van
 * precies één organisatie in het OVIS-register (io.knoopVoor, de router kent het register). Twijfel = niets; een gevulde knoop_id wordt nooit
 * overschreven. → aantal gevulde leveranciers.
 */
async function knoopVul(fdb, io, factuurIds, domein, o) {
  let n = 0;
  for (const id of factuurIds || []) {
    const f = fdb.db.prepare('SELECT f.leverancier, f.leverancier_kvk, l.knoop_id FROM factuur f JOIN leverancier l ON l.id = f.leverancier WHERE f.id = ?').get(id);
    if (!f || f.knoop_id || (!f.leverancier_kvk && !domein)) continue;
    let k = null;
    try { k = await io.knoopVoor({ kvk: f.leverancier_kvk || null, domein: domein || null }); } catch (e) { k = null; }
    if (!k) continue;
    const wanneer = nuIso(o.klok());
    D.transactie(fdb, function () {
      if (fdb.db.prepare('UPDATE leverancier SET knoop_id = ?, bijgewerkt_op = ? WHERE id = ? AND knoop_id IS NULL').run(k, wanneer, f.leverancier).changes === 1) {
        D.audit(fdb, { wie: o.wie, wat: 'knoop_id', object_soort: 'leverancier', object_id: f.leverancier, na: { knoop_id: k, via: f.leverancier_kvk ? 'kvk' : 'domein' }, wanneer });
        n++;
      }
    });
  }
  return n;
}

module.exports = { kantoorSoort, kantoorNaarPdf, INTAKE_STUK_CODES, ronde, telRonde, tellerStand, alleenZoekfout, leesIntake, leesMetDeHand, isMetDeHand, handEntiteit, ocrZonderModel, eigenVerzondenAanAnderen, knoopVul, controleer, pdfNaarTekst, oorspronkelijkeAfzender, isDoorgestuurd, tokenVan, mailVoor, zoekToken, naamMetExtensie, uniekeNamen, exactPaginas, LuikFout, GRENS, EXACT, PDFTOTEXT, TOKEN_RE };
