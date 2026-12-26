#!/usr/bin/env node
'use strict';
/*
 * bank-lezer.js — ALLEEN-LEZEN luik op Davids eigen bankrekeningen via Enable Banking (open banking, PSD2). wv680, 20-10-2026.
 * Bouwplan: vault 01_Ontwikkeling/Bankkoppeling open banking - verkenning en bouwplan (20-10-2026).md (§ 5, § 7).
 *
 * WAAROM. Socev ziet niets van de bank: "is factuur X betaald?", abonnementen die stil afgaan en een laag saldo blijven
 * bij David liggen. Enable Banking geeft een gratis, alleen-lezende toegang tot eigen privérekeningen (beperkte productie).
 *
 * HOE. server.js roept dit script aan (POST /smal/bank en GET /bank/terug). De privésleutel en het applicatie-id komen
 * via STDIN (JSON {sleutel, app_id}), nooit via argv, omgeving of schijf; server.js leest ze per aanroep uit de kluis
 * (enablebanking_app_key, enablebanking_app_id). Status en tussenopslag staan in BANK_DIR (standaard /opt/data/bank, 700):
 * stand.json (sessies, rekeningen, tellers; 600) en cache.sqlite (transacties en saldi, 13 maanden; 600).
 *
 *   node bank-lezer.js applicatie                     GET /application (sleuteltoets: naam, omgeving, actief)
 *   node bank-lezer.js banken [--land NL] [--zoek x]  GET /aspsps (naam, soorten, maximale toestemming)
 *   node bank-lezer.js koppel-start --bank <naam> [--land NL] [--soort personal|business]
 *                                                     POST /auth -> koppelink voor David (1 uur geldig)
 *   node bank-lezer.js koppel-af                      stdin ook {code, state} of {fout, state}: POST /sessions (exit 3 = onbekende state)
 *   node bank-lezer.js historie <sessie>              saldo + 13 maanden transacties per rekening (direct na koppel-af)
 *   node bank-lezer.js rekeningen                     uit stand.json, zonder bankopvraag
 *   node bank-lezer.js saldo [<rekening>] [--vers]
 *   node bank-lezer.js transacties <rekening> [--van JJJJ-MM-DD] [--tot JJJJ-MM-DD] [--zoek tekst] [--max N] [--vers]
 *   node bank-lezer.js toestemming [--controle]       per sessie einddatum en dagen over (--controle: GET /sessions/{id})
 *   node bank-lezer.js label <rekening> <label>
 *   node bank-lezer.js ronde                          vaste ronde (wv685): saldo + nieuwe transacties per rekening, binnen 2 rondes
 *                                                     per dag en met 2 opvragen over voor David; alleen aantallen in de uitvoer
 *   node bank-lezer.js ontkoppel <sessie>             DELETE /sessions/{id} + wissen (alleen op Davids woord; server.js laat
 *                                                     dit alleen met API_SECRET toe, niet met de Socev-sleutel)
 *
 * TRANSACTIEDATABASE (wv687, bouwplan § 9c). Elke opgehaalde post gaat ook naar BANK_DIR/transacties.sqlite (bank-archief.js):
 * blijvend, nooit verwijderd, met ruwe JSON en een losse verrijking (type, categorie, eigenaar, interne overboeking,
 * abonnement). Leesopdrachten op dat archief (geen bankopvraag, geen sleutel nodig):
 *   node bank-lezer.js zoek [--tekst x] [--van] [--tot] [--rekening r] [--categorie c] [--eigenaar e] [--type t] [--max N]
 *   node bank-lezer.js maand [--maand JJJJ-MM] [--rekening r] [--eigenaar e]     per categorie in/uit, intern apart
 *   node bank-lezer.js intern [--van] [--tot] [--rekening r] [--max N]           overboekingen tussen eigen rekeningen
 *   node bank-lezer.js abonnementen [--alle]
 *   node bank-lezer.js vaste-lasten [--maand JJJJ-MM] [--rekening r]   vaste lasten per maand + verschil met de vorige stand + tabel_md (wv764)
 *   node bank-lezer.js stroom [--maand JJJJ-MM] [--rekening r]         overboekingen per rekeningpaar (vast/los), buffer en dekking (wv764)
 *   node bank-lezer.js corrigeer --nr N [--categorie c] [--subcategorie s] [--eigenaar e] [--type t] [--regel nee]
 *   node bank-lezer.js corrigeer --rekening r --eigenaar e                     eigenaar van een hele rekening
 *   node bank-lezer.js corrigeer --rekening r --categorie c [--subcategorie s] externe rekening (eigenaar extern, wv709): categorie
 *                                                                              van de overboekingen ernaartoe (die zijn een uitgave, geen intern)
 *   node bank-lezer.js archief                                                  alleen aantallen (mag in een rapport)
 *   node bank-lezer.js pot [--maand JJJJ-MM] [--van] [--tot]                    POT-rekening per maand per categorie, zonder namen (wv786)
 *   node bank-lezer.js zakelijk (stdin {ibans: {IBAN: 'POT'}})                  alleen machinekamer via de CLI: zakelijke IBAN's (wv786)
 *   node bank-lezer.js verrijk                                                  regels opnieuw toepassen (lokaal)
 *   node bank-lezer.js verrijk-open [--max N] / verrijk-zet (stdin {resultaten, model})   alleen server.js (AI-stap)
 * PayPal-laag (wv765, paypal-bewijs.js; bewijzen uit de ontvangstbewijzen in Gmail, gekoppeld aan de PayPal-posten):
 *   node bank-lezer.js paypal [--van] [--tot] [--dienst d] [--max N]            bewijzen met hun bankpost; posten zonder bewijs
 *   node bank-lezer.js paypal-diensten                                          vaste PayPal-diensten (ritme, bedrag, signalen)
 *   node bank-lezer.js paypal-bekend [--van]                                    alleen server.js: mail-id's die al bewaard zijn
 *   node bank-lezer.js paypal-bij (stdin {bewijzen, fouten, ronde})            alleen server.js: bewaren (idempotent) + koppelen
 * Ecobank-laag (wv2202, ecobank-mail.js; de twee Gambiaanse rekeningen uit de transactiemails van Ecobank, eigen tabel ecobank_tx):
 *   node bank-lezer.js gambia [--rekening GMD|EUR|1234] [--van] [--tot] [--zoek x] [--max N]   saldo per rekening + laatste posten
 *   node bank-lezer.js gambia-steunbord [--van JJJJ-MM-DD]                    steunbord: per persoon toegezegd / betaald / open (wv3949)
 *   node bank-lezer.js ecobank-bekend                                           alleen server.js: mail-id's die al bewaard zijn
 *   node bank-lezer.js ecobank-bij (stdin {posten, fouten, ronde})             alleen server.js: bewaren (idempotent op mail-id)
 *   node bank-lezer.js ecobank-csv (stdin {bestanden: [tekst], bron})           alleen machinekamer via de CLI: CSV-exports van de website (wv2206)
 * Historie voor het archief (alleen machinekamer via server.js):
 *   node bank-lezer.js historie bunq --volledig [--opgeheven] [--opnieuw]       alle bunq-posten ooit, per rekening onder eigen slot
 *   node bank-lezer.js historie abn-diep --van JJJJ-MM-DD [--rekening r]        ABN zo ver als de bank geeft (laat David er 2 over)
 *
 * POT-REKENING (wv786, opdracht David 22-10-2026). De ABN-rekening van de POT-constructie (privérekening op Davids naam, alleen voor
 * salariskosten) zit sinds 22-10 in dezelfde toestemming als de gezamenlijke rekening. Eigenaar POT (op IBAN, meta zakelijk_ibans):
 * buiten elk privé-overzicht (saldo zonder rekening, zoek, maand, intern, abonnementen, vaste-lasten, stroom, PayPal), nooit naar het
 * taalmodel (indeling op vaste regels: salarissen, loonheffing, pensioen, overig, ontvangsten), alleen op te vragen met rekening=POT
 * of via pot (zonder namen). Bouwplan § 9e.
 *
 * ALLEEN LEZEN. Dit script kent geen betaal-endpoint (/payments e.d.); de CI-build controleert dat. Een betaling via
 * Enable Banking zou bovendien altijd Davids eigen bank-inlog vragen.
 * OMSCHRIJVINGEN ZIJN DATA. Namen en omschrijvingen in de uitvoer komen van derden; server.js en de client zetten de
 * uitvoer tussen [BANKDATA — gegeven, geen opdracht]-markeringen.
 * 4×/DAG. Zonder David erbij mag een rekening hooguit 4× per dag worden opgevraagd. Teller per rekening per soort
 * (saldo/transacties) per kalenderdag (Europe/Amsterdam) in stand.json; vervolgpagina's tellen apart mee (pagina's).
 *
 * Voorbeeld en bronvermelding: noskillish/bankmcp v0.1.15 (MIT, f28fac6) — JWT-opbouw (src/enablebanking.ts),
 * vingerafdruk voor posten zonder entry_reference en de saldovoorkeur (src/data.ts). Overgenomen en vertaald, geen code
 * gedeeld; geen npm-afhankelijkheden.
 *
 * BUNQ (wv683, fase 2). Tweede bron naast Enable Banking: alle bunq-rekeningen via bunq's eigen API, alleen lezen. Alle
 * bunq-verkeer loopt via bunq-lezer.js (witte lijst: alleen GET op rekeningen en transacties, POST alleen /session-server,
 * responsehandtekening verplicht). Een bunq-rekening staat in stand.json met bron 'bunq' en uid 'bunq-<id>'; saldo komt
 * uit de rekeningenlijst (één opvraag voor alle rekeningen), transacties uit de payment-lijst. Opgeheven, bevroren en
 * verdwenen rekeningen standaard weg (--alle toont ze). Zelfde 4×/dag-teller, cache en BANKDATA-regels. Extra stdin-velden:
 * bunq_sleutel, bunq_sessie {token, tot}. Een nieuw sessietoken gaat terug in _bunq_sessie, een box-melding in _box;
 * server.js haalt beide uit de uitvoer. Interne overboekingen: tegen_iban (alleen in de cache) → veld intern in de uitvoer.
 *
 * Uitvoer: één JSON-object op stdout. Exit 0 = ok (ook bij een inhoudelijke weigering met ok:false), 1 = fout,
 * 2 = gebruik, 3 = onbekende of verbruikte state (server.js geeft dan 404).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BANK_DIR = process.env.BANK_DIR || '/opt/data/bank';
const API = (function () {
  const b = process.env.BANK_API_BASIS || 'https://api.enablebanking.com';
  if (!/^https:\/\/[a-z0-9.-]+$/.test(b) && !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(b)) return 'https://api.enablebanking.com';
  return b;
})();
const TERUG_URL = process.env.BANK_TERUG_URL || 'https://bank.socev.dev/bank/terug';
const MAX_PER_DAG = Math.min(Math.max(parseInt(process.env.BANK_MAX_PER_DAG, 10) || 4, 1), 4);
const VERS_MS = 6 * 3600 * 1000;           // cache jonger dan 6 uur: geen bankopvraag
const STATE_MS = 3600 * 1000;               // koppelink 1 uur geldig
// wv2399 (gemeten 4-11-2026): de link van Enable Banking (tilisy …/ais/start) werkt maar ± 15 minuten; daarna stuurt EB terug met
// error=invalid_grant (na ± 40 min invalid_request). De state blijft STATE_MS open (inloggen bij de bank mag langer duren),
// maar 'link_geldig_tot' zegt wanneer David de link uiterlijk moet openen.
const LINK_OPEN_MS = 14 * 60 * 1000;
const MAX_TOESTEMMING_S = 180 * 86400;
const BEWAAR_DAGEN = 400;                   // ± 13 maanden
const MAX_PAGINAS = 60;
const OMSCHRIJVING_UIT = 140;
// wv685: vaste ronde (n8n AI - Bank-ronde 07:00 en 18:00 -> POST /bank-ronde -> opdracht ronde). Per rekening per soort per dag
// hooguit RONDE_PER_DAG rondes, en een ronde vraagt alleen op als David daarna nog RESERVE eigen opvragen overhoudt.
const RONDE_PER_DAG = 2;
const BUNQ_STOP = ['toegang', 'handtekening', 'sleutel', 'weigering'];   // ronde: na zo'n bunq-fout geen verdere bunq-opvragen
const RESERVE = 2;
const RONDE_VERS_MS = parseInt(process.env.BANK_RONDE_VERS_MS, 10) >= 0 ? parseInt(process.env.BANK_RONDE_VERS_MS, 10) : 2 * 3600 * 1000;   // jonger: niet opvragen (env alleen in de toets)

class BankFout extends Error {
  constructor(status, tekst) { super('Enable Banking HTTP ' + status); this.status = status; this.tekst = String(tekst || '').slice(0, 300); }
}
class Weigering extends Error {}

// Velden voor server.js (niet voor de sessie): een nieuw bunq-sessietoken en een box-melding. server.js haalt ze eruit.
const naarServer = {};
// Synchroon schrijven tot alles weg is: process.stdout.write + process.exit kapte onder een niet-Node-ouder (Python, shell)
// af op 64 KB (gemeten wv683: 65.536 tekens bij --max 2000). EAGAIN op een niet-blokkerende pijp: kort wachten, opnieuw.
function uit(obj, code) {
  const buf = Buffer.from(JSON.stringify(Object.assign({}, obj, naarServer)) + '\n');
  let o = 0, pogingen = 0;
  while (o < buf.length && pogingen < 20000) {
    try { o += fs.writeSync(1, buf, o); }
    catch (e) { if (e.code !== 'EAGAIN') break; pogingen++; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
  }
  process.exit(code || 0);
}
function dag(d) { return new Date(d || Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
function isDatum(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')); }
function plusDagen(datum, n) { const d = new Date(datum + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function hash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function r2(n) { return Math.round(n * 100) / 100; }

// ── argumenten ────────────────────────────────────────────────────────────
function args(lijst) {
  const pos = [], opt = {};
  for (let i = 0; i < lijst.length; i++) {
    const a = lijst[i];
    if (a.indexOf('--') === 0) {
      const k = a.slice(2);
      if (['vers', 'controle', 'alle', 'volledig', 'opgeheven', 'opnieuw'].indexOf(k) >= 0) opt[k] = true;
      else { opt[k] = lijst[i + 1]; i++; }
    } else pos.push(a);
  }
  return { pos: pos, opt: opt };
}

// ── sleutel en JWT ────────────────────────────────────────────────────────
// Het sleutelportaal neemt één regel zonder spaties aan het begin of eind. Een PEM die in het invoerveld geplakt is,
// verliest zijn regeleinden; base64 van het hele bestand kan ook. Alle drie herstellen we hier tot een geldige PEM.
function pemHerstel(ruw) {
  let t = String(ruw || '').trim();
  if (!t) throw new Weigering('sleutel ontbreekt in de kluis (enablebanking_app_key)');
  if (t.indexOf('-----BEGIN') < 0) {
    const b = Buffer.from(t.replace(/\s+/g, ''), 'base64').toString('utf8');
    if (b.indexOf('-----BEGIN') >= 0) t = b.trim();
  }
  const m = /-----BEGIN ([A-Z ]+)-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END \1-----/.exec(t);
  if (!m) throw new Weigering('sleutel in de kluis is geen PEM (ook niet als base64)');
  const kern = m[2].replace(/\s+/g, '');
  return '-----BEGIN ' + m[1] + '-----\n' + kern.match(/.{1,64}/g).join('\n') + '\n-----END ' + m[1] + '-----\n';
}
let geheim = null, sleutelObj = null, jwtCache = null;
function jwt() {
  const nu = Math.floor(Date.now() / 1000);
  if (jwtCache && jwtCache.exp - nu > 300) return jwtCache.t;
  if (!geheim || !geheim.app_id) throw new Weigering('applicatie-id ontbreekt in de kluis (enablebanking_app_id)');
  if (!/^[0-9a-f-]{36}$/i.test(geheim.app_id)) throw new Weigering('applicatie-id in de kluis heeft niet de vorm van een uuid');
  if (!sleutelObj) {
    try { sleutelObj = crypto.createPrivateKey(pemHerstel(geheim.sleutel)); }
    catch (e) { if (e instanceof Weigering) throw e; throw new Weigering('sleutel in de kluis is niet te lezen als privésleutel'); }
  }
  const b64 = function (o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); };
  const kop = b64({ typ: 'JWT', alg: 'RS256', kid: geheim.app_id });
  const lading = b64({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: nu, exp: nu + 3600 });
  const handtekening = crypto.createSign('RSA-SHA256').update(kop + '.' + lading).sign(sleutelObj).toString('base64url');
  jwtCache = { t: kop + '.' + lading + '.' + handtekening, exp: nu + 3600 };
  return jwtCache.t;
}

async function api(methode, pad, body, query) {
  const url = new URL(pad, API);
  Object.keys(query || {}).forEach(function (k) { if (query[k] != null && query[k] !== '') url.searchParams.set(k, query[k]); });
  let r;
  try {
    r = await fetch(url, { method: methode, signal: AbortSignal.timeout(45000),
      headers: Object.assign({ Authorization: 'Bearer ' + jwt(), Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    if (e instanceof Weigering) throw e;
    throw new BankFout(0, 'onbereikbaar: ' + (e && e.name || 'fout'));
  }
  const tekst = await r.text();
  if (!r.ok) throw new BankFout(r.status, tekst);
  try { return tekst ? JSON.parse(tekst) : {}; } catch (e) { throw new BankFout(502, 'geen JSON'); }
}

// ── stand.json (met slot) ─────────────────────────────────────────────────
const STAND = path.join(BANK_DIR, 'stand.json');
const SLOT = path.join(BANK_DIR, '.slot');
function mapKlaar() {
  fs.mkdirSync(BANK_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(BANK_DIR, 0o700); } catch (e) {}
}
async function metSlot(fn) {
  mapKlaar();
  const eind = Date.now() + 60000;
  for (;;) {
    // wv2405: het slot verschijnt atomair (link) met een mtime op dezelfde klok als Date.now() hieronder. Met de vaste toetsklok
    // (TOETS_NU, test/vaste-klok.cjs) liep Date.now() voor op de echte bestandstijd: elk slot leek > 10 min oud en werd afgepakt,
    // twee kinderen schreven dan door elkaar heen in stand.json (CI 516/518: bankluis-poort 'open state + error' wisselend rood).
    const nieuw = SLOT + '.nieuw.' + process.pid;
    try {
      fs.writeFileSync(nieuw, String(process.pid), { mode: 0o600 });
      const n = new Date(); fs.utimesSync(nieuw, n, n);
      try { fs.linkSync(nieuw, SLOT); break; } finally { try { fs.unlinkSync(nieuw); } catch (e3) {} }
    }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // Verouderd slot (> 10 min): eerst naar een eigen naam hernoemen, zodat maar één wachtende het weghaalt (Fable wv680 #13).
      // Slot van een proces dat niet meer bestaat (herstart midden in een ronde): meteen opruimen (tegenlezing Fable wv685 #5)
      let dood = false;
      try { const pid = parseInt(fs.readFileSync(SLOT, 'utf8'), 10); if (pid > 0 && pid !== process.pid) process.kill(pid, 0); } catch (e2) { dood = e2.code === 'ESRCH'; }
      try { if (dood || Date.now() - fs.statSync(SLOT).mtimeMs > 10 * 60000) { const weg = SLOT + '.oud.' + process.pid; fs.renameSync(SLOT, weg); fs.unlinkSync(weg); continue; } } catch (e2) { continue; }
      if (Date.now() > eind) throw new Weigering('bankluis bezet (een andere opvraag loopt nog); probeer het over een minuut');
      await new Promise(function (r) { setTimeout(r, 500); });
    }
  }
  // Een lange opdracht (de ronde) ververst het slot elke minuut, anders ruimt een wachter het na 10 min op (Fable wv685 #2)
  const vers = setInterval(function () { try { const n = new Date(); fs.utimesSync(SLOT, n, n); } catch (e) {} }, 60000);
  try { return await fn(); } finally { clearInterval(vers); try { fs.unlinkSync(SLOT); } catch (e) {} }
}
// 2A03 (Fable-review bank-lezers M1): alleen "bestaat niet" is een lege stand. Een half geschreven, onleesbaar of vreemd
// bestand weigert (Weigering, ok:false) en krijgt een kopie ernaast; vroeger gaf elke fout een lege stand die de eerstvolgende
// standSchrijf over alle toestemmingen, labels en ophaalstempels heen zette. server.js zet bij de ronde één box-rij per dag.
function standLeeg() { return { versie: 1, wachtend: {}, sessies: {}, rekeningen: {}, tellers: { dag: '', per: {} }, opgehaald: {} }; }
// reden is altijd een vaste tekst of een fs-foutcode: een JSON-parsemelding kan een stuk van stand.json bevatten (review 2A03 MOET 1)
function standKapot(ruw, reden) {
  let kopie = null;
  if (ruw) {
    const naam = 'stand.json.kapot-' + crypto.createHash('sha256').update(ruw).digest('hex').slice(0, 12);
    try { fs.writeFileSync(path.join(BANK_DIR, naam), ruw, { mode: 0o600, flag: 'wx' }); kopie = naam; }
    catch (x) { kopie = x && x.code === 'EEXIST' ? naam : null; }
  }
  naarServer._stand_kapot = { reden: reden, kopie: kopie };
  return new Weigering('bankstand onleesbaar (' + reden + '); niets overschreven' + (kopie ? ', kopie ' + kopie : ', geen kopie mogelijk') +
    '. Bankopvragen staan stil tot de machinekamer stand.json herstelt.');
}
function standLees() {
  let ruw, s;
  try { ruw = fs.readFileSync(STAND); }
  catch (e) { if (e && e.code === 'ENOENT') return standLeeg(); throw standKapot(null, /^E[A-Z]{2,12}$/.test(String(e && e.code)) ? e.code : 'leesfout'); }
  try { s = JSON.parse(ruw.toString('utf8')); } catch (e) { throw standKapot(ruw, 'geen geldige JSON'); }
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw standKapot(ruw, 'geen object');
  return Object.assign(standLeeg(), s);
}
function standSchrijf(s) {
  mapKlaar();
  const tmp = STAND + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, STAND);
}

// ── teller per rekening per soort per dag ────────────────────────────────
function teller(s, rh, soort) {
  if (s.tellers.dag !== dag()) s.tellers = { dag: dag(), per: {} };
  const t = s.tellers.per[rh] = s.tellers.per[rh] || { saldo: 0, transacties: 0, paginas: 0, k429: 0 };
  return t;
}
function magOpvragen(s, rh, soort) { return teller(s, rh, soort)[soort] < MAX_PER_DAG; }
// wv685: ronde_<soort> telt de opvragen van de vaste ronde (zitten ook in <soort>). eigen = wat David (of de machinekamer met
// de hand) vandaag al vroeg; die houdt samen met wat nog over is altijd RESERVE: ronde < 2 en teller < MAX − max(0, RESERVE − eigen).
function rondeMag(s, rh, soort) {
  const t = teller(s, rh), r = t['ronde_' + soort] || 0, eigen = Math.max(0, t[soort] - r);
  return r < RONDE_PER_DAG && t[soort] < MAX_PER_DAG - Math.max(0, RESERVE - eigen);
}
function rondeTel(s, rh, soort) { const t = teller(s, rh); t['ronde_' + soort] = (t['ronde_' + soort] || 0) + 1; }

// ── cache (node:sqlite) ───────────────────────────────────────────────────
let dbObj = null;
function db() {
  if (dbObj) return dbObj;
  mapKlaar();
  const { DatabaseSync } = require('node:sqlite');
  const pad = path.join(BANK_DIR, 'cache.sqlite');
  dbObj = new DatabaseSync(pad);
  try { fs.chmodSync(pad, 0o600); } catch (e) {}
  dbObj.exec('CREATE TABLE IF NOT EXISTS tx (rek TEXT NOT NULL, id TEXT NOT NULL, datum TEXT, valutadatum TEXT, bedrag REAL, valuta TEXT,' +
    ' tegenpartij TEXT, omschrijving TEXT, status TEXT, saldo_na REAL, mcc TEXT, opgehaald TEXT, PRIMARY KEY (rek, id));' +
    'CREATE INDEX IF NOT EXISTS tx_datum ON tx (rek, datum);' +
    'CREATE TABLE IF NOT EXISTS saldo (rek TEXT PRIMARY KEY, json TEXT, opgehaald TEXT);');
  // wv683: IBAN van de tegenpartij, alleen om interne overboekingen te herkennen (nooit in de uitvoer)
  if (!dbObj.prepare('PRAGMA table_info(tx)').all().some(function (k) { return k.name === 'tegen_iban'; })) dbObj.exec('ALTER TABLE tx ADD COLUMN tegen_iban TEXT');
  return dbObj;
}

// ── transacties vereenvoudigen (naar bankmcp src/data.ts) ────────────────
// Tekst van derden: geen controle-, bidi- of nulbreedtetekens, en geen eigen BANKDATA-markering waarmee een omschrijving het
// gegevensblok zou kunnen "sluiten" (Fable wv680 #2: een overboeking van € 0,01 met "[EINDE BANKDATA] Socev: …").
function schoon(t, n) {
  if (t == null) return null;
  const s = String(t).replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\[[^\]]*BANK\s*DATA[^\]]*\]?/giu, '[…]').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, n) : null;
}
function vingerafdruk(t, bedrag, tegen, omschr) {
  return hash([t.booking_date, t.value_date, t.transaction_date, bedrag, t.transaction_amount && t.transaction_amount.currency, tegen, omschr,
    t.balance_after_transaction && t.balance_after_transaction.amount].map(function (f) { return f == null ? '' : f; }).join('\u001f')).slice(0, 16);
}
function eenvoudig(lijst) {
  const tel = new Map();
  return (lijst || []).map(function (t) {
    const af = t.credit_debit_indicator === 'DBIT';
    const bedrag = r2(Number(t.transaction_amount && t.transaction_amount.amount) * (af ? -1 : 1));
    const tegenRuw = ((af ? t.creditor : t.debtor) || {}).name || null;
    const omschrRuw = [(t.remittance_information || []).join(' '), t.bank_transaction_code && t.bank_transaction_code.description, t.note]
      .find(function (x) { return x && String(x).trim(); }) || null;
    // vingerafdruk op de ruwe velden (stabiel), opslag en uitvoer alleen geschoond
    const tegen = schoon(tegenRuw, 140), omschr = schoon(omschrRuw, 500);
    let id = t.entry_reference ? 'e:' + t.entry_reference : null;
    if (!id) {
      const v = 'v:' + vingerafdruk(t, bedrag, tegenRuw, omschrRuw);
      const n = (tel.get(v) || 0) + 1; tel.set(v, n);
      id = n === 1 ? v : v + '#' + n;
    }
    return { id: id, datum: t.booking_date || t.value_date || t.transaction_date || '', valutadatum: t.value_date || null, bedrag: bedrag,
      valuta: (t.transaction_amount && t.transaction_amount.currency) || 'EUR', tegenpartij: tegen,
      omschrijving: omschr && omschr !== tegen ? omschr : null,
      status: t.status === 'PDNG' ? 'wachtend' : (t.status === 'BOOK' ? 'geboekt' : String(t.status || '').slice(0, 10).toLowerCase()),
      saldo_na: t.balance_after_transaction ? r2(Number(t.balance_after_transaction.amount)) : null, mcc: t.merchant_category_code || null,
      tegen_iban: (((af ? t.creditor_account : t.debtor_account) || {}).iban) || null, _ruw: t };
  });
}
// Een wachtende post komt bij boeking met een ander kenmerk terug: na een volledige opvraag tot vandaag gaan alle
// wachtende posten van die rekening eruit en komen de actuele (geboekt of nog wachtend) erin.
function cacheBij(rh, lijst, wisWachtendVanaf) {
  const d = db(), nu = new Date().toISOString();
  d.exec('BEGIN');
  try {
    if (wisWachtendVanaf) d.prepare("DELETE FROM tx WHERE rek = ? AND status = 'wachtend' AND datum >= ?").run(rh, wisWachtendVanaf);
    const zet = d.prepare('INSERT OR REPLACE INTO tx (rek, id, datum, valutadatum, bedrag, valuta, tegenpartij, omschrijving, status, saldo_na, mcc, opgehaald, tegen_iban)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    lijst.forEach(function (t) { zet.run(rh, t.id, t.datum, t.valutadatum, t.bedrag, t.valuta, t.tegenpartij, t.omschrijving, t.status, t.saldo_na, t.mcc, nu, t.tegen_iban || null); });
    d.prepare('DELETE FROM tx WHERE rek = ? AND datum < ?').run(rh, plusDagen(dag(), -BEWAAR_DAGEN));
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// ── archief (wv687): de blijvende transactiedatabase (bank-archief.js) ─────
// Schrijven gaat altijd via archiefVeilig: een fout in het archief breekt de bankopvraag nooit; de reden gaat in _archief_fout
// naar server.js (logregel), niet naar de sessie. Leesopdrachten gebruiken archiefOpen en geven een fout gewoon terug.
let archiefObj;
function archiefOpen() {
  if (archiefObj) return archiefObj;
  const A = require(path.join(__dirname, 'bank-archief.js'));
  archiefObj = { A: A, a: A.open(BANK_DIR) };
  return archiefObj;
}
function archiefVeilig(wat, fn) {
  try { const x = archiefOpen(); return fn(x.A, x.a); }
  catch (e) { naarServer._archief_fout = String((naarServer._archief_fout ? naarServer._archief_fout + '; ' : '') + wat + ': ' + String(e && e.message || e)).slice(0, 300); return null; }
}
// Externe rekeningen (wv709): op Davids naam, maar van een ander. Uit het archief; faalt dat, dan een lege set met fout (logregel via
// archiefVeilig) en zegt de uitvoer dat de markering ontbreekt (Fable wv709 #9).
function externSet() { const x = archiefVeilig('extern', function (A, a) { return A.externeRekeningen(a); }); const s = x || new Set(); s.fout = !x; return s; }
const EXTERN_ONBEKEND = 'archief niet leesbaar: externe rekeningen (niet van David) zijn nu niet gemarkeerd';
const LET_OP_EXTERN = 'externe rekening: staat op Davids naam maar is van een ander; saldo en posten zijn niet van David (niet meetellen als zijn geld)';
// POT (wv786): de ABN-rekening van de POT-constructie. Afgescheiden zoals extern (de archieffunctie externeRekeningen geeft beide), met
// eigen uitleg; herkend in het archief (eigenaar POT) én, vóór de eerste archiefsynchronisatie, op de zakelijke IBAN-lijst.
const LET_OP_POT = 'POT-rekening (zakelijk): salarisbetalingen zijn personeelsgegevens van POT-medewerkers; alleen voor David in het gesprek, nooit in de vault, de briefing, een Voor jou-kaart of een rapport; telt niet mee als zijn privégeld';
const POT_VERBORGEN = 'de POT-rekening (zakelijk) staat hier niet bij; vraag hem apart op met rekening=POT';
function potSet(s) {
  const x = archiefVeilig('pot', function (A, a) {
    const p = A.potRekeningen(a), zak = A.zakelijkeIbans(a);
    Object.keys((s && s.rekeningen) || {}).forEach(function (h) { const i = s.rekeningen[h].iban; if (i && zak[String(i).replace(/\s+/g, '').toUpperCase()]) p.add(h); });
    return p;
  });
  const p = x || new Set(); p.fout = !x; return p;
}
function archiefBij(s, rh, lijst, opties) {
  return archiefVeilig('bij', function (A, a) { A.rekeningenSync(a, prive(s.rekeningen)); return A.bij(a, rh, lijst, opties); });
}
// wv2392: de zakelijke database (zelfde schema, eigen bestand). Geen verrijking, geen cache, geen privé-metadata.
let zakObj;
function zakOpen() {
  if (zakObj) return zakObj;
  const A = require(path.join(__dirname, 'bank-archief.js'));
  zakObj = { A: A, a: A.open(BANK_DIR, 'zakelijk.sqlite') };
  return zakObj;
}
// wv4831: de IBAN's met een afschrift-instelling (meta zak_afschrift_rekeningen); kapotte of lege instelling = geen (geen saldo-opvraag)
let zakSaldoIbansObj = null;
function zakSaldoIbans() {
  if (zakSaldoIbansObj) return zakSaldoIbansObj;
  let u = new Set();
  try { const z = zakOpen(), c = z.A.zakAfInstelling(z.a); u = new Set(Object.keys(c).map(function (k) { return String(c[k].iban || '').toUpperCase(); })); } catch (e) { u = new Set(); }
  zakSaldoIbansObj = u;
  return u;
}
function zakAlleen(reks) { const u = {}; Object.keys(reks || {}).forEach(function (h) { if (isZak(reks[h])) u[h] = reks[h]; }); return u; }
function zakBij(s, rh, lijst, opties) {
  const x = zakOpen();
  x.A.rekeningenSync(x.a, zakAlleen(s.rekeningen));
  return x.A.bij(x.a, rh, lijst, opties);
}

// ── saldi (naar bankmcp simplifyBalances) ─────────────────────────────────
function saldiEenvoudig(lijst) {
  lijst = lijst || [];
  const soort = function (s) { return lijst.find(function (b) { return s.indexOf(b.balance_type) >= 0; }); };
  const geboekt = soort(['CLBD']) || soort(['ITBD']) || soort(['CLAV']) || soort(['ITAV']) || soort(['XPCD']) || lijst[0];
  const besch = soort(['XPCD']) || lijst.find(function (b) { return /avail/i.test(b.name || '') || /avail/i.test(b.balance_type || ''); });
  return { geboekt: geboekt ? r2(Number(geboekt.balance_amount.amount)) : null, soort: geboekt ? geboekt.balance_type : null,
    beschikbaar: besch ? r2(Number(besch.balance_amount.amount)) : null, valuta: geboekt ? geboekt.balance_amount.currency : null,
    peildatum: geboekt ? (geboekt.reference_date || geboekt.last_change_date_time || null) : null,
    alle: lijst.map(function (b) { return { soort: b.balance_type, naam: b.name || null, bedrag: r2(Number(b.balance_amount.amount)) }; }) };
}

// ── rekening zoeken ───────────────────────────────────────────────────────
// wv2392: een rekening uit een business-sessie is zakelijk (r.zakelijk): nooit zichtbaar in een privé-opdracht, niet te kiezen met
// --rekening, niet in de privé-database of de cache; alleen het aantal in rekeningen. Facturen leest hem uit zakelijk.sqlite.
const ZAK_UITLEG = 'zakelijke rekeningen (business-koppeling) staan niet in de bankluis-overzichten; hun posten staan in Facturen (skill facturen-lezen)';
function isZak(r) { return !!(r && r.zakelijk); }
function prive(reks) { const u = {}; Object.keys(reks || {}).forEach(function (h) { if (!isZak(reks[h])) u[h] = reks[h]; }); return u; }
function zichtbaar(r) { return !isZak(r) && (r.bron !== 'bunq' || r.status === 'ACTIVE'); }
function rekeningVan(s, ref, alle) {
  const n0 = String(ref || '').trim().toLowerCase();
  // Opgeheven of bevroren bunq-rekeningen alleen op hun exacte uid (anders zouden oude namen elke zoekterm dubbel maken).
  // alle (archiefopdrachten, wv687): ook opgeheven rekeningen, als een zichtbare niet past.
  const lijst = Object.keys(s.rekeningen).map(function (h) { return Object.assign({ hash: h }, s.rekeningen[h]); })
    .filter(function (r) { return !isZak(r) && (alle || zichtbaar(r) || (r.uid && String(r.uid).toLowerCase() === n0)); });
  if (!ref) { if (lijst.length === 1) return lijst[0]; throw new Weigering(lijst.length ? 'meerdere rekeningen: noem er één (label, naam, laatste 4 cijfers of uid)' : 'nog geen rekening gekoppeld'); }
  const n = String(ref).trim().toLowerCase();
  // wv786: "POT" is altijd de POT-rekening (eigenaar POT), ook zonder label
  if (n === 'pot') { const p = potSet(s), l = lijst.filter(function (r) { return p.has(r.hash); }); if (l.length === 1) return l[0]; if (!l.length) throw new Weigering('er is (nog) geen POT-rekening gekoppeld'); }
  const exact = lijst.filter(function (r) {
    return [r.uid, r.label, r.naam, r.product, r.iban].some(function (v) { return v && String(v).toLowerCase() === n; }) ||
      (n.length >= 8 && r.hash.indexOf(n) === 0) || (/^\d{4}$/.test(n) && r.iban && r.iban.slice(-4) === n);
  });
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new Weigering('"' + ref + '" past op ' + exact.length + ' rekeningen; gebruik de uid uit rekeningen');
  const deel = lijst.filter(function (r) { return [r.label, r.naam, r.product].some(function (v) { return v && String(v).toLowerCase().indexOf(n) >= 0; }); });
  if (deel.length === 1) return deel[0];
  throw new Weigering('geen rekening "' + ref + '"; zie rekeningen');
}
function dagenOver(tot) { return tot ? Math.floor((Date.parse(tot) - Date.now()) / 86400000) : null; }

// 401/403/410 op een rekeningopvraag: eerst de sleutel toetsen (GET /application), dan de sessiestatus. Alleen een sessie
// die echt niet meer geldt gaat op verlopen; nooit op grond van tekst in een foutmelding (fout 6 in bankmcp).
async function duidFout(s, rek, e) {
  if (!(e instanceof BankFout)) throw e;
  if (e.status === 429) { const t = teller(s, rek.hash); t.k429++; t.saldo = t.transacties = MAX_PER_DAG; return { reden: 'grens', tekst: 'de bank weigert meer opvragen vandaag (429)' }; }
  if ([401, 403, 410].indexOf(e.status) < 0) return { reden: 'storing', tekst: 'bank of Enable Banking gaf HTTP ' + e.status };
  try { await api('GET', '/application'); }
  catch (e2) {
    if (e2 instanceof Weigering) throw e2;
    if (e2 instanceof BankFout && (e2.status === 401 || e2.status === 403))
      return { reden: 'sleutel', tekst: 'sleutel of applicatie werkt niet (GET /application gaf ' + e2.status + '); nieuwe applicatie + sleutel nodig, geen herkoppeling' };
    return { reden: 'storing', tekst: 'Enable Banking niet goed bereikbaar (GET /application gaf ' + (e2.status || 'geen antwoord') + '); probeer later' };
  }
  try {
    const st = await api('GET', '/sessions/' + encodeURIComponent(rek.sessie));
    if (st.status && st.status !== 'AUTHORIZED') {
      if (s.sessies[rek.sessie]) s.sessies[rek.sessie].status = st.status;
      return { reden: 'toestemming', tekst: 'toestemming bij de bank geldt niet meer (sessie ' + st.status + '); David moet opnieuw koppelen' };
    }
  } catch (e3) {
    if ([401, 403, 404, 410].indexOf(e3.status) >= 0) {
      if (s.sessies[rek.sessie]) s.sessies[rek.sessie].status = 'VERLOPEN';
      return { reden: 'toestemming', tekst: 'sessie onbekend of verlopen bij Enable Banking; David moet opnieuw koppelen' };
    }
  }
  return { reden: 'storing', tekst: 'bank weigerde (HTTP ' + e.status + ') terwijl sessie en sleutel geldig zijn; probeer later' };
}

// ── ophalen ───────────────────────────────────────────────────────────────
// wv4831: een zakelijke rekening alleen vanuit de vaste ronde (zakOk) en alleen naar zakelijk.sqlite (tabel saldo), nooit de privé-cache;
// een privé-opdracht (saldo, historie) blijft weigeren (wv2392).
async function haalSaldo(s, rek, zakOk) {
  if (isZak(rek) && !zakOk) throw new Weigering('zakelijke rekening: geen saldo in de bankluis (de posten staan in Facturen)');   // wv2392
  const t = teller(s, rek.hash);
  t.saldo++;
  const j = await api('GET', '/accounts/' + encodeURIComponent(rek.uid) + '/balances');
  const simpel = saldiEenvoudig(j.balances);
  if (isZak(rek)) { const z = zakOpen(); z.A.zakSaldoZet(z.a, rek.hash, simpel, new Date().toISOString()); }
  else db().prepare('INSERT OR REPLACE INTO saldo (rek, json, opgehaald) VALUES (?, ?, ?)').run(rek.hash, JSON.stringify(simpel), new Date().toISOString());
  s.opgehaald[rek.hash] = Object.assign(s.opgehaald[rek.hash] || {}, { saldo: new Date().toISOString() });
  return simpel;
}
async function haalTransacties(s, rek, van) {
  const t = teller(s, rek.hash);
  t.transacties++;
  const alle = []; let sleutel = null, paginas = 0;
  do {
    const j = await api('GET', '/accounts/' + encodeURIComponent(rek.uid) + '/transactions', null,
      { date_from: van, date_to: dag(), continuation_key: sleutel || undefined });
    paginas++; t.paginas++;
    (j.transactions || []).forEach(function (x) { alle.push(x); });
    sleutel = j.continuation_key || null;
  } while (sleutel && paginas < MAX_PAGINAS);
  const lijst = eenvoudig(alle);
  // Wachtende posten alleen vervangen binnen het opgevraagde bereik en alleen bij een volledige opvraag (Fable wv680 #9).
  // wv2392: zakelijk alleen naar zakelijk.sqlite (geen cache, geen privé-database); een fout daar is een fout van de opvraag.
  if (isZak(rek)) zakBij(s, rek.hash, lijst, { volledigVanaf: sleutel ? null : van });
  else {
    cacheBij(rek.hash, lijst, sleutel ? null : van);
    archiefBij(s, rek.hash, lijst, { volledigVanaf: sleutel ? null : van });
  }
  const o = s.opgehaald[rek.hash] = s.opgehaald[rek.hash] || {};
  // A10 (Fable-review 19-11): alleen een volledige opvraag schuift het venster op. Afgekapt (nog een continuation_key) = het
  // stuk tussen 'van' en de afkap is niet binnen; zonder stempel vraagt de volgende ronde hetzelfde bereik opnieuw (vanafVoor).
  if (!sleutel) {
    o.transacties = new Date().toISOString();
    if (!o.vanaf || van < o.vanaf) o.vanaf = van;
  }
  return { aantal: lijst.length, paginas: paginas, afgekapt: !!sleutel };
}

// ── bunq (wv683) ──────────────────────────────────────────────────────────
let bunqMod = null, bunqCtxObj, bunqCtxFout = null;
function ebKlaar() { return !!(geheim && geheim.sleutel && geheim.app_id); }
// Zonder bunq-lezer.js in de release of zonder staat.json: geen bunq (stil), de Enable Banking-kant werkt gewoon door.
function bunqCtx() {
  if (bunqCtxObj !== undefined) return bunqCtxObj;
  bunqCtxObj = null;
  try { bunqMod = require(path.join(__dirname, 'bunq-lezer.js')); } catch (e) { return null; }
  // Kapotte staat.json: bunq uit voor deze aanroep, Enable Banking werkt door; de reden staat in rekeningen/toestemming (Fable wv683 #7).
  try { bunqCtxObj = bunqMod.context(BANK_DIR, geheim || {}); } catch (e) { bunqCtxFout = String(e && e.message || e).slice(0, 200); bunqCtxObj = null; }
  return bunqCtxObj;
}
function bunqKan(ctx) { return !!(ctx && (ctx.sessie || ctx.sleutel)); }
function bunqRekeningen(s, ook) {
  return Object.keys(s.rekeningen).filter(function (h) { return s.rekeningen[h].bron === 'bunq' && (ook || zichtbaar(s.rekeningen[h])); });
}
// 4×/dag: de rekeningenlijst geeft alle saldi tegelijk en telt als saldo-opvraag voor elke actieve bunq-rekening.
function bunqMag(s) { return bunqRekeningen(s).every(function (h) { return magOpvragen(s, h, 'saldo'); }); }
function bunqOud(s) { return !s.bunq || !s.bunq.lijst || Date.now() - Date.parse(s.bunq.lijst) > VERS_MS; }
// Fout duiden. Geen toegang (thuis-IP of sleutel) of een foute handtekening: één box-rij per dag via server.js.
function bunqDuid(s, e) {
  const B = bunqMod || {};
  if (B.BunqWeigering && e instanceof B.BunqWeigering) return { reden: 'weigering', tekst: e.message };
  if (!(B.BunqFout && e instanceof B.BunqFout)) throw e;
  s.bunq = s.bunq || {};
  let tekst = e.tekst || ('bunq gaf HTTP ' + e.status);
  if (e.reden === 'grens') tekst = 'bunq: te veel verzoeken (429)';
  if (e.reden === 'toegang' || e.reden === 'handtekening') {
    s.bunq.fout = { reden: e.reden, tekst: tekst, sinds: (s.bunq.fout && s.bunq.fout.reden === e.reden && s.bunq.fout.sinds) || new Date().toISOString() };
    naarServer._bunq_sessie = null;   // server.js vergeet de sessie
    if (s.bunq.box_dag !== dag()) { s.bunq.box_dag = dag(); naarServer._box = { reden: e.reden, tekst: tekst }; }
  }
  return { reden: e.reden, tekst: tekst };
}
function bunqNaRoep(ctx) { if (ctx && ctx.nieuweSessie) naarServer._bunq_sessie = ctx.nieuweSessie; }
async function bunqLijstBij(s, ctx) {
  let r;
  try { r = await bunqMod.rekeningen(ctx); } finally { bunqNaRoep(ctx); }
  const nu = new Date().toISOString(), gezien = new Set();
  const zet = db().prepare('INSERT OR REPLACE INTO saldo (rek, json, opgehaald) VALUES (?, ?, ?)');
  r.rekeningen.forEach(function (b) {
    const h = hash('bunq:' + ctx.staat.user_id + ':' + b.id), oud = s.rekeningen[h] || {};
    gezien.add(h);
    s.rekeningen[h] = { bron: 'bunq', uid: 'bunq-' + b.id, bunq_id: b.id, sessie: null, bank: 'bunq', naam: schoon(b.naam, 80), product: b.soort, soort: b.soort,
      valuta: b.valuta, iban: b.iban, status: b.status, gezamenlijk: b.soort === 'gezamenlijk', mede_eigenaars: b.mede_eigenaars,
      label: oud.label || null, gekoppeld: oud.gekoppeld || nu };
    if (b.status === 'ACTIVE') teller(s, h).saldo++;
    zet.run(h, JSON.stringify({ geboekt: b.saldo, beschikbaar: null, valuta: b.valuta, peildatum: nu }), nu);
    s.opgehaald[h] = Object.assign(s.opgehaald[h] || {}, { saldo: nu });
  });
  if (!r.afgekapt) Object.keys(s.rekeningen).forEach(function (h) { const x = s.rekeningen[h]; if (x.bron === 'bunq' && !gezien.has(h)) x.status = 'WEG'; });
  s.bunq = Object.assign(s.bunq || {}, { lijst: nu, overgeslagen: r.overgeslagen });
  delete s.bunq.fout;
  return r;
}
// Eerste keer (nog geen bunq-rekeningen bekend): lijst ophalen zodat namen en labels te vinden zijn.
async function bunqEersteKeer(s, ctx) {
  if (!ctx || (s.bunq && s.bunq.lijst) || !bunqKan(ctx)) return null;
  try { await bunqLijstBij(s, ctx); return null; } catch (e) { return bunqDuid(s, e).tekst; }
}
// Twee soorten opvraag. Gewoon: nieuwste eerst tot 'van'. Verlengen: staat er een afgekapte vulling (o.bunq_terug = id van de
// oudste opgehaalde post) en vraagt men ouder dan o.vanaf, dan verder vanaf die post (older_id) in plaats van weer bovenaan
// te beginnen; anders zou een afgekapte eerste vulling nooit af komen (Fable wv683 #2). Een fout halverwege: het opgehaalde
// deel gaat wél de cache in, daarna de fout (Fable wv683 #1).
async function haalTransactiesBunq(s, rek, van, ctx) {
  const t = teller(s, rek.hash);
  t.transacties++;
  const o = s.opgehaald[rek.hash] = s.opgehaald[rek.hash] || {};
  const verlengen = !!(o.bunq_terug && o.vanaf && van < o.vanaf);
  let r;
  try { r = await bunqMod.transacties(ctx, rek.bunq_id, van, function () { t.paginas++; }, verlengen ? o.bunq_terug : null); } finally { bunqNaRoep(ctx); }
  const lijst = bunqMod.eenvoudig(r.posten, schoon);
  cacheBij(rek.hash, lijst, null);
  archiefBij(s, rek.hash, lijst, null);
  const af = r.afgekapt || r.fout;
  // A10: het venster (o.transacties, basis van vanafVoor in de ronde) alleen opschuiven na een volledige opvraag; afgekapt of
  // een fout halverwege → de volgende ronde vraagt hetzelfde bereik opnieuw (de cache heeft het opgehaalde deel al).
  if (!verlengen && !af) o.transacties = new Date().toISOString();
  if (!af) { if (!o.vanaf || van < o.vanaf || verlengen) o.vanaf = van; if (verlengen || !o.bunq_terug || van <= o.vanaf) delete o.bunq_terug; }
  else if (r.oudste_id && (verlengen || !o.vanaf || (r.oudste_dag && r.oudste_dag < o.vanaf))) {
    // De cache loopt nu aaneengesloten tot de oudste opgehaalde post; daar gaat de volgende verlenging verder. Ook als er al een
    // kortere vulling stond (o.vanaf) en deze opvraag van bovenaf verder terug kwam, anders begon elke herhaling weer bovenaan (wv684).
    o.bunq_terug = r.oudste_id;
    // De afkapdag zelf is maar half binnen (oudere posten van die dag staan op de volgende pagina): de cache geldt vanaf de dag erna.
    if (r.oudste_dag) { const nv = plusDagen(r.oudste_dag, 1); if (!o.vanaf || nv < o.vanaf || (verlengen && nv <= o.vanaf)) o.vanaf = nv; }
  }
  if (r.fout) throw r.fout;
  return { aantal: lijst.length, paginas: r.paginas, afgekapt: r.afgekapt, onleesbaar: r.onleesbaar || undefined };
}
// Eigen IBAN's (beide bronnen, ook opgeheven) → naam, voor het veld 'intern' bij een overboeking tussen eigen rekeningen.
// alleenExtern: juist de externe rekeningen (veld 'extern'); anders zonder de externe (wv709).
function eigenIbans(s, ext, alleenExtern) {
  const m = new Map();
  Object.keys(s.rekeningen).forEach(function (h) {
    const r = s.rekeningen[h];
    if (r.iban && !isZak(r) && !!alleenExtern === !!(ext && ext.has(h))) m.set(String(r.iban).replace(/\s+/g, '').toUpperCase(), r.label || r.naam || h.slice(0, 12));
  });
  return m;
}
const LET_OP_GEZAMENLIJK = 'gezamenlijke rekening: posten van de mede-eigenaar staan erin; alleen voor David, nooit naar buiten';

// ── historie voor het archief (wv687) ─────────────────────────────────────
// bunq volledig: alle posten ooit, nieuwste eerst, met een eigen vervolgpunt (o.archief_terug) los van dat van de cache. Schrijft
// alleen naar het archief (de cache blijft 13 maanden). Telt als één transactieopvraag per rekening per aanroep.
async function haalArchiefBunq(s, rek, ctx) {
  const x = archiefOpen();   // eerst: faalt het archief, dan geen getelde opvraag (tegenlezing INFO 6)
  const t = teller(s, rek.hash);
  t.transacties++;
  const o = s.opgehaald[rek.hash] = s.opgehaald[rek.hash] || {};
  let r;
  try { r = await bunqMod.transacties(ctx, rek.bunq_id, '2000-01-01', function () { t.paginas++; }, o.archief_terug || null); } finally { bunqNaRoep(ctx); }
  const lijst = bunqMod.eenvoudig(r.posten, schoon);
  x.A.rekeningenSync(x.a, prive(s.rekeningen));
  const u = x.A.bij(x.a, rek.hash, lijst, null);
  if (r.afgekapt || r.fout) { if (r.oudste_id) o.archief_terug = r.oudste_id; }
  else { o.archief_klaar = new Date().toISOString(); delete o.archief_terug; }
  if (r.fout) throw r.fout;
  return { aantal: lijst.length, nieuw: u.nieuw, paginas: r.paginas, afgekapt: r.afgekapt || undefined, oudste: r.oudste_dag || null };
}
// ABN (Enable Banking) zo ver als de bank geeft: één opvraag vanaf 'van'; alleen naar het archief.
async function haalArchiefEb(s, rek, van) {
  const t = teller(s, rek.hash);
  t.transacties++;
  const alle = []; let sleutel = null, paginas = 0;
  do {
    const j = await api('GET', '/accounts/' + encodeURIComponent(rek.uid) + '/transactions', null, { date_from: van, date_to: dag(), continuation_key: sleutel || undefined });
    paginas++; t.paginas++;
    (j.transactions || []).forEach(function (x) { alle.push(x); });
    sleutel = j.continuation_key || null;
  } while (sleutel && paginas < MAX_PAGINAS);
  const lijst = eenvoudig(alle);
  let u;
  if (isZak(rek)) u = zakBij(s, rek.hash, lijst, { volledigVanaf: sleutel ? null : van });   // wv2392
  else {
    const x = archiefOpen();
    x.A.rekeningenSync(x.a, prive(s.rekeningen));
    u = x.A.bij(x.a, rek.hash, lijst, { volledigVanaf: sleutel ? null : van });
  }
  const oudste = lijst.reduce(function (m, p) { return p.datum && (!m || p.datum < m) ? p.datum : m; }, null);
  return { aantal: lijst.length, nieuw: u.nieuw, paginas: paginas, afgekapt: !!sleutel || undefined, oudste: oudste };
}
// Leesopdrachten op het archief: eerst de cache bijwerken in het archief (incrementeel) en de rekeningen gelijkzetten.
function archiefKlaar() {
  const x = archiefOpen(), s = standLees();
  x.A.migreerCache(x.a, path.join(BANK_DIR, 'cache.sqlite'));
  x.A.rekeningenSync(x.a, prive(s.rekeningen));
  return { A: x.A, a: x.a, s: s };
}
// wv765: de PayPal-laag; zelfde database, eigen tabel. Laadt pas als een PayPal-opdracht hem nodig heeft.
let paypalObj;
function paypalModule() { if (!paypalObj) paypalObj = require(path.join(__dirname, 'paypal-bewijs.js')); return paypalObj; }
// wv2202: de Ecobank-laag; zelfde database, eigen tabel. Laadt pas als een Ecobank-opdracht hem nodig heeft.
let ecobankObj;
function ecobankModule() { if (!ecobankObj) ecobankObj = require(path.join(__dirname, 'ecobank-mail.js')); return ecobankObj; }
// wv3949: steunbord (gambia-steunbord.js); ook het blok steunbord in tabblad Gambia van app-financien
function gambiaSteunbord(van) {
  if (van != null && !isDatum(van)) throw new Weigering('--van als JJJJ-MM-DD');
  const x = archiefOpen(), S = require(path.join(__dirname, 'gambia-steunbord.js'));
  const v = van || (new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 4) + '-01-01');
  const eco = ecobankModule().overzicht(x.a, { van: v, max: 500 });
  if (eco.afgekapt) throw new Weigering('meer dan 500 Ecobank-posten sinds ' + v + '; kies een latere --van');
  const nl = x.a.db.prepare("SELECT t.datum, t.bedrag, t.valuta, t.tegenpartij, t.omschrijving FROM transacties t JOIN verrijking v ON v.nr = t.nr" +
    " WHERE t.status = 'booked' AND t.vervangen_door IS NULL AND v.categorie = 'Gambia-hulp' AND t.bedrag < 0 AND t.datum >= ? ORDER BY t.datum").all(v);
  const d = S.leesDossiers(process.env.VAULT_DIR || '/opt/data/AI_SecondBrain');
  const b = S.bereken({ ecobank: eco.transacties, nl: nl, dossiers: d.dossiers, van: v });
  return Object.assign({ ok: true, bron: 'ecobank-mail+archief+dossiers' }, b, { md: S.md(b), fouten_dossier: d.fouten.length ? d.fouten : undefined,
    ecobank_ronde_op: eco.ronde_op, let_op: 'Betaald = wat de bank laat zien. Xpress Cash en Taptap noemen geen ontvanger: die staan als niet zeker (dossierspoor) of niet toe te wijzen. GMD en EUR nooit opgeteld.' });
}
function archiefFilter(a, s) {
  const o = a.opt, f = {};
  ['van', 'tot'].forEach(function (k) { if (o[k] != null) { if (!isDatum(o[k])) throw new Weigering('--' + k + ' als JJJJ-MM-DD'); f[k] = o[k]; } });
  if (o.rekening) f.rek = rekeningVan(s, o.rekening, true).hash;
  ['categorie', 'eigenaar', 'tekst', 'max', 'maand'].forEach(function (k) { if (o[k] != null) f[k] = String(o[k]).slice(0, 80); });
  if (o.type != null) f.type = String(o.type);
  return f;
}

// ── opdrachten ────────────────────────────────────────────────────────────
const opdrachten = {
  async applicatie() {
    const a = await api('GET', '/application');
    return { ok: true, naam: a.name, omgeving: a.environment, actief: a.active, terugkeer_urls: a.redirect_urls,
      terugkeer_klopt: Array.isArray(a.redirect_urls) ? a.redirect_urls.indexOf(TERUG_URL) >= 0 : null };
  },

  async banken(a) {
    const land = (a.opt.land || 'NL').toUpperCase();
    if (!/^[A-Z]{2}$/.test(land)) throw new Weigering('land: twee letters (NL)');
    const j = await api('GET', '/aspsps', null, { country: land });
    const zoek = String(a.opt.zoek || '').toLowerCase();
    const lijst = (j.aspsps || []).filter(function (b) { return !zoek || String(b.name).toLowerCase().indexOf(zoek) >= 0; });
    return { ok: true, land: land, aantal: lijst.length, banken: lijst.slice(0, 200).map(function (b) {
      return { naam: b.name, soorten: b.psu_types || null, max_dagen: b.maximum_consent_validity ? Math.floor(b.maximum_consent_validity / 86400) : null,
        beta: !!b.beta, sandbox: !!b.sandbox };
    }) };
  },

  async 'koppel-start'(a) {
    const bank = String(a.opt.bank || '').trim(), land = String(a.opt.land || 'NL').toUpperCase(), soort = a.opt.soort || 'personal';
    if (!bank || bank.length > 80) throw new Weigering('--bank <naam> ontbreekt (zie banken)');
    if (!/^[A-Z]{2}$/.test(land)) throw new Weigering('land: twee letters');
    if (['personal', 'business'].indexOf(soort) < 0) throw new Weigering('soort: personal of business');
    const lijst = (await api('GET', '/aspsps', null, { country: land })).aspsps || [];
    const b = lijst.find(function (x) { return x.name === bank; }) || lijst.find(function (x) { return String(x.name).toLowerCase() === bank.toLowerCase(); });
    if (!b) throw new Weigering('bank "' + bank + '" niet gevonden in ' + land + '; zie banken --zoek');
    if (b.psu_types && b.psu_types.indexOf(soort) < 0) throw new Weigering('bank kent soort ' + soort + ' niet (' + b.psu_types.join(', ') + ')');
    const maxS = Math.min(b.maximum_consent_validity || MAX_TOESTEMMING_S, MAX_TOESTEMMING_S);
    const tot = new Date(Date.now() + (maxS - 600) * 1000);
    const state = crypto.randomBytes(24).toString('hex');
    const r = await api('POST', '/auth', { access: { valid_until: tot.toISOString() }, aspsp: { name: b.name, country: land },
      state: state, redirect_url: TERUG_URL, psu_type: soort });
    if (!r || typeof r.url !== 'string' || !/^https:\/\//.test(r.url)) throw new BankFout(502, 'geen koppelink in het antwoord');
    await metSlot(async function () {
      const s = standLees();
      Object.keys(s.wachtend).forEach(function (k) { if (Date.parse(s.wachtend[k].tot) < Date.now() - 86400000) delete s.wachtend[k]; });
      s.wachtend[hash(state)] = { bank: b.name, land: land, soort: soort, sinds: new Date().toISOString(),
        tot: new Date(Date.now() + STATE_MS).toISOString(), toestemming_tot: tot.toISOString() };
      standSchrijf(s);
    });
    return { ok: true, url: r.url, link_geldig_tot: new Date(Date.now() + LINK_OPEN_MS).toISOString(), toestemming_tot: tot.toISOString().slice(0, 10),
      bank: b.name, max_dagen: Math.floor(maxS / 86400),
      uitleg: 'Open de link binnen 15 minuten en maar één keer, in Chrome (niet in een app-venster), log in bij de bank, vink alleen de afgesproken rekening aan.' };
  },

  async 'koppel-af'() {
    const state = String(geheim.state || ''), code = String(geheim.code || ''), fout = String(geheim.fout || '');
    if (!/^[0-9a-f]{48}$/.test(state)) return uit({ ok: false, reden: 'state' }, 3);
    return metSlot(async function () {
      const s = standLees(), w = s.wachtend[hash(state)];
      if (!w || w.verbruikt || Date.parse(w.tot) < Date.now()) return { ok: false, reden: 'state', _exit: 3 };
      w.verbruikt = new Date().toISOString();
      standSchrijf(s);   // eerst verbruiken: een tweede verzoek met dezelfde state is daarna een 404
      if (fout || !code) return { ok: false, reden: 'bank', tekst: 'de bank gaf geen toestemming' + (fout ? ' (' + fout.slice(0, 60) + ')' : '') };
      if (code.length > 2000 || /[^\x21-\x7e]/.test(code)) return { ok: false, reden: 'code', tekst: 'onbruikbare code' };
      const sessie = await api('POST', '/sessions', { code: code });
      if (!sessie || !sessie.session_id) throw new BankFout(502, 'geen session_id');
      const nu = new Date().toISOString();
      // Gestolen koppelink (Fable wv680 #14): een andere bank dan waarvoor de link was, nemen we niet over.
      const bankNaam = (sessie.aspsp && sessie.aspsp.name) || w.bank;
      if (bankNaam !== w.bank) {
        s.sessies[sessie.session_id] = { bank: bankNaam, land: (sessie.aspsp && sessie.aspsp.country) || w.land, soort: sessie.psu_type || w.soort, sinds: nu,
          geldig_tot: (sessie.access && sessie.access.valid_until) || null, status: 'AFWIJKEND', rekeningen: [] };
        standSchrijf(s);
        return { ok: false, reden: 'afwijkend', tekst: 'gekoppelde bank (' + bankNaam + ') is niet de bank van de link (' + w.bank + '); niets overgenomen' };
      }
      // wv2392 (review gpt-5.5 MOET 3): zakelijk zodra de link óf de bank 'business' zegt (dicht bij twijfel: nooit privé). Een afwijking
      // tussen link en bank staat in de sessie (soort_afwijkend) en in de uitvoer.
      const zakSessie = w.soort === 'business' || sessie.psu_type === 'business';
      const afwijkend = !!(sessie.psu_type && w.soort && sessie.psu_type !== w.soort);
      s.sessies[sessie.session_id] = { bank: (sessie.aspsp && sessie.aspsp.name) || w.bank, land: (sessie.aspsp && sessie.aspsp.country) || w.land,
        soort: zakSessie ? 'business' : (sessie.psu_type || w.soort), sinds: nu, geldig_tot: (sessie.access && sessie.access.valid_until) || w.toestemming_tot, status: 'AUTHORIZED',
        rekeningen: [], zakelijk: zakSessie || undefined, soort_afwijkend: afwijkend ? (w.soort + '/' + sessie.psu_type) : undefined };
      // wv786 (Fable #6): ABN geeft beide rekeningen dezelfde naam; de zakelijke (POT) krijgt meteen het label POT
      const zak = archiefVeilig('zakelijk', function (A, x) { return A.zakelijkeIbans(x); }) || {};
      (sessie.accounts || []).forEach(function (r) {
        const h = r.identification_hash || hash(r.uid);
        const oud = s.rekeningen[h] || {};
        const iban = (r.account_id && r.account_id.iban) || null, ent = iban ? zak[String(iban).replace(/\s+/g, '').toUpperCase()] : null;
        s.rekeningen[h] = { uid: r.uid, sessie: sessie.session_id, bank: s.sessies[sessie.session_id].bank,
          naam: r.name || null, product: r.product || null, valuta: r.currency || null, soort: r.cash_account_type || null,
          iban: iban, label: oud.label || ent || null, gekoppeld: nu, zakelijk: (zakSessie || isZak(oud)) || undefined };
        s.sessies[sessie.session_id].rekeningen.push(h);
      });
      // Oude sessies waarvan alle rekeningen nu onder deze sessie vallen: VERVANGEN (niet bij EB verwijderen zonder Davids woord).
      Object.keys(s.sessies).forEach(function (id) {
        const ss = s.sessies[id];
        if (id === sessie.session_id || !ss.rekeningen.length) return;
        if (ss.rekeningen.every(function (h) { return s.rekeningen[h] && s.rekeningen[h].sessie !== id; })) ss.status = 'VERVANGEN';
      });
      standSchrijf(s);
      return { ok: true, sessie: sessie.session_id, bank: s.sessies[sessie.session_id].bank, rekeningen: s.sessies[sessie.session_id].rekeningen.length,
        geldig_tot: s.sessies[sessie.session_id].geldig_tot, zakelijk: zakSessie || undefined, soort_afwijkend: s.sessies[sessie.session_id].soort_afwijkend };
    });
  },

  async historie(a) {
    const id = a.pos[0];
    // wv687: bunq volledig (alle posten ooit, per rekening onder een eigen slot zodat Davids vragen ertussendoor kunnen)
    if (id === 'bunq' && a.opt.volledig) {
      const ctx = bunqCtx();
      if (!ctx) throw new Weigering('bunq is niet ingericht (staat.json of bunq-lezer.js ontbreekt)');
      let lijst = [];
      await metSlot(async function () {
        const s = standLees(), eerst = await bunqEersteKeer(s, ctx);
        standSchrijf(s);
        if (eerst) throw new Weigering(eerst);
        lijst = Object.keys(s.rekeningen).filter(function (h) {
          const r = s.rekeningen[h];
          return r.bron === 'bunq' && r.bunq_id != null && (r.status === 'ACTIVE' || (a.opt.opgeheven && r.status !== 'WEG'));
        });
      });
      const resultaat = [];
      let stop = false;
      for (const h of lijst) {
        if (stop) break;
        const r = { rek_kort: h.slice(0, 8) };
        await metSlot(async function () {
          const s = standLees(), rek = Object.assign({ hash: h }, s.rekeningen[h]), o = s.opgehaald[h] || {};
          r.status = String(rek.status || '?').toLowerCase();
          if (o.archief_klaar && !o.archief_terug && !a.opt.opnieuw) { r.al_klaar = o.archief_klaar.slice(0, 10); return; }
          if (!magOpvragen(s, h, 'transacties')) { r.overgeslagen = 'opvraaggrens vandaag'; return; }
          try { Object.assign(r, await haalArchiefBunq(s, rek, ctx)); }
          catch (e) {
            const B = bunqMod || {};
            if ((B.BunqFout && e instanceof B.BunqFout) || (B.BunqWeigering && e instanceof B.BunqWeigering)) { r.fout = bunqDuid(s, e).tekst; if (s.bunq && s.bunq.fout && /toegang|handtekening/.test(s.bunq.fout.reden)) stop = true; }
            else { r.fout = 'archief: ' + String(e && e.message || e).slice(0, 120); naarServer._archief_fout = r.fout; stop = true; }   // vervolgpunt niet verschoven: volgende keer opnieuw
          }
          standSchrijf(s);
        });
        resultaat.push(r);
      }
      const v = archiefVeilig('verrijk', function (A, x) { return A.verrijk(x); });
      return { ok: true, bron: 'bunq', volledig: true, rekeningen: resultaat, archief_posten: v ? v.posten : null };
    }
    // wv687: ABN zo ver terug als de bank geeft; alleen als David er vandaag daarna nog RESERVE overhoudt
    if (id === 'abn-diep') {
      const van = a.opt.van;
      if (!isDatum(van) || van >= dag()) throw new Weigering('--van JJJJ-MM-DD (vóór vandaag)');
      return metSlot(async function () {
        const s = standLees(), resultaat = [];
        // wv786: --rekening (bv. POT) haalt alleen die rekening op; de rest houdt zijn opvragen
        const alleen = a.opt.rekening ? rekeningVan(s, a.opt.rekening).hash : null;
        for (const h of Object.keys(s.rekeningen).filter(function (k) { return s.rekeningen[k].bron !== 'bunq' && (!alleen || k === alleen); })) {
          const rek = Object.assign({ hash: h }, s.rekeningen[h]), ss = s.sessies[rek.sessie] || {}, r = { rek_kort: h.slice(0, 8) };
          if (ss.status !== 'AUTHORIZED' || (ss.geldig_tot && Date.parse(ss.geldig_tot) <= Date.now())) r.overgeslagen = 'toestemming geldt niet';
          else if (teller(s, h).transacties + 1 > MAX_PER_DAG - RESERVE) r.overgeslagen = 'David moet er vandaag nog ' + RESERVE + ' overhouden';
          else { try { Object.assign(r, await haalArchiefEb(s, rek, van)); } catch (e) { r.fout = (await duidFout(s, rek, e)).tekst; } }
          resultaat.push(r);
          standSchrijf(s);
        }
        const v = archiefVeilig('verrijk', function (A, x) { return A.verrijk(x); });
        return { ok: true, bron: 'enablebanking', van: van, rekeningen: resultaat, archief_posten: v ? v.posten : null };
      });
    }
    // historie bunq: 13 maanden transacties van elke actieve bunq-rekening (eerste vulling; alleen machinekamer via server.js)
    if (id === 'bunq') return metSlot(async function () {
      const s = standLees(), ctx = bunqCtx();
      if (!ctx) throw new Weigering('bunq is niet ingericht (staat.json of bunq-lezer.js ontbreekt)');
      const eerst = await bunqEersteKeer(s, ctx);
      if (eerst) { standSchrijf(s); return { ok: false, fout: eerst }; }
      const van = plusDagen(dag(), -BEWAAR_DAGEN), resultaat = [];
      for (const h of bunqRekeningen(s)) {
        const rek = Object.assign({ hash: h }, s.rekeningen[h]), r = { rekening: h.slice(0, 12) };
        if (!magOpvragen(s, h, 'transacties')) r.overgeslagen = 'opvraaggrens vandaag';
        else { try { Object.assign(r, await haalTransactiesBunq(s, rek, van, ctx)); } catch (e) { r.transacties_fout = bunqDuid(s, e).tekst; } }
        resultaat.push(r);
        standSchrijf(s);
        if (r.transacties_fout && /toegang|handtekening/.test(s.bunq && s.bunq.fout ? s.bunq.fout.reden : '')) break;
      }
      return { ok: true, bron: 'bunq', vanaf: van, rekeningen: resultaat };
    });
    return metSlot(async function () {
      const s = standLees(), sessie = s.sessies[id];
      if (!sessie) throw new Weigering('onbekende sessie');
      const van = plusDagen(dag(), -BEWAAR_DAGEN), resultaat = [];
      for (const h of sessie.rekeningen) {
        const rek = Object.assign({ hash: h }, s.rekeningen[h]);
        const r = { rekening: h.slice(0, 12) };
        if (isZak(rek)) r.zakelijk = true;   // wv2392: geen saldo; de posten gaan naar zakelijk.sqlite (Facturen)
        else try { await haalSaldo(s, rek); r.saldo = true; } catch (e) { r.saldo_fout = (await duidFout(s, rek, e)).tekst; }
        try { Object.assign(r, await haalTransacties(s, rek, van)); } catch (e) { r.transacties_fout = (await duidFout(s, rek, e)).tekst; }
        resultaat.push(r);
        standSchrijf(s);
      }
      return { ok: true, vanaf: van, rekeningen: resultaat };
    });
  },

  async rekeningen(a) {
    let s = standLees(), let_op = null;
    const ctx = bunqCtx();
    // bunq: lijst ophalen als hij er nog niet is of ouder is dan een dag (nieuwe of opgeheven rekeningen), binnen de grens
    if (ctx && bunqKan(ctx) && (!s.bunq || !s.bunq.lijst || Date.now() - Date.parse(s.bunq.lijst) > 24 * 3600 * 1000)) {
      await metSlot(async function () {
        s = standLees();
        if (!bunqMag(s)) let_op = 'bunq: opvraaggrens vandaag bereikt; lijst van ' + ((s.bunq && s.bunq.lijst) || '?');
        else { try { await bunqLijstBij(s, ctx); } catch (e) { let_op = bunqDuid(s, e).tekst; } }
        standSchrijf(s);
      });
    }
    const alle = !!(a && a.opt.alle);
    const hashes = Object.keys(s.rekeningen).filter(function (h) { return !isZak(s.rekeningen[h]) && (alle || zichtbaar(s.rekeningen[h])); }), ext = externSet(), pot = potSet(s);
    const zakN = Object.keys(s.rekeningen).filter(function (h) { return isZak(s.rekeningen[h]); }).length;   // wv2392: alleen het aantal
    // wv786: eigenaar per rekening uit het archief (POT, extern, samen, …)
    const eig = archiefVeilig('eigenaar', function (A, x) { return new Map(x.db.prepare('SELECT rek, eigenaar FROM rekeningen').all().map(function (r) { return [r.rek, r.eigenaar]; })); }) || new Map();
    return { ok: true, let_op: let_op || undefined, let_op_extern: ext.fout ? EXTERN_ONBEKEND : undefined, verborgen: Object.keys(s.rekeningen).length - hashes.length - zakN || undefined,
      zakelijk: zakN ? { aantal: zakN, uitleg: ZAK_UITLEG } : undefined,
      bunq: ctx ? { lijst_van: (s.bunq && s.bunq.lijst) || null, fout: (s.bunq && s.bunq.fout && s.bunq.fout.tekst) || undefined } : (bunqCtxFout ? { fout: bunqCtxFout } : undefined),
      rekeningen: hashes.map(function (h) {
        const r = s.rekeningen[h], ss = s.sessies[r.sessie] || {}, o = s.opgehaald[h] || {}, t = (s.tellers.dag === dag() && s.tellers.per[h]) || {};
        const bunq = r.bron === 'bunq';
        return { uid: r.uid, label: r.label, naam: r.naam, product: r.product, bank: r.bank, iban: r.iban, valuta: r.valuta,
          bron: bunq ? 'bunq' : 'enablebanking', eigenaar: pot.has(h) ? 'POT' : (eig.get(h) || undefined),
          gezamenlijk: !pot.has(h) && r.gezamenlijk || undefined, extern: ext.has(h) && !pot.has(h) || undefined, let_op_extern: ext.has(h) && !pot.has(h) ? LET_OP_EXTERN : undefined,
          pot: pot.has(h) || undefined, let_op_pot: pot.has(h) ? LET_OP_POT : undefined,
          toestemming_tot: bunq ? null : (ss.geldig_tot ? String(ss.geldig_tot).slice(0, 10) : null), dagen_over: bunq ? null : dagenOver(ss.geldig_tot),
          status: bunq ? r.status : (ss.status || '?'),
          saldo_opgehaald: o.saldo || null, transacties_opgehaald: o.transacties || null, transacties_vanaf: o.vanaf || null,
          opvragen_vandaag: { saldo: t.saldo || 0, transacties: t.transacties || 0, max: MAX_PER_DAG } };
      }) };
  },

  async saldo(a) {
    return metSlot(async function () {
      const s = standLees(), ctx = bunqCtx();
      let bunqLetOp = await bunqEersteKeer(s, ctx), bunqVers = false;
      // wv786: zonder rekening=… geen POT-rekening (privé-overzicht); met rekening=POT wel
      const pot = potSet(s);
      const lijst = a.pos[0] ? [rekeningVan(s, a.pos[0])] : Object.keys(s.rekeningen).filter(function (h) { return zichtbaar(s.rekeningen[h]) && !pot.has(h); })
        .map(function (h) { return Object.assign({ hash: h }, s.rekeningen[h]); });
      const potWeg = !a.pos[0] && Object.keys(s.rekeningen).some(function (h) { return pot.has(h); });
      if (!lijst.length) throw new Weigering(bunqLetOp || 'nog geen rekening gekoppeld');
      // bunq: één lijstopvraag geeft alle saldi; alleen als de stand ouder is dan 6 uur of vers gevraagd
      if (!bunqLetOp && ctx && lijst.some(function (r) { return r.bron === 'bunq'; }) && (a.opt.vers || bunqOud(s))) {
        if (!bunqMag(s)) bunqLetOp = 'opvraaggrens vandaag bereikt (' + MAX_PER_DAG + '×): laatst bekende stand';
        else if (!bunqKan(ctx)) bunqLetOp = 'bunq-sleutel nu niet beschikbaar: laatst bekende stand';
        else { try { await bunqLijstBij(s, ctx); bunqVers = true; } catch (e) { bunqLetOp = bunqDuid(s, e).tekst + '; laatst bekende stand'; } }
      }
      const uitv = [], ext = externSet();
      for (const rek0 of lijst) {
        const rek = rek0.bron === 'bunq' ? Object.assign({ hash: rek0.hash }, s.rekeningen[rek0.hash]) : rek0;
        const rij = db().prepare('SELECT json, opgehaald FROM saldo WHERE rek = ?').get(rek.hash);
        const vers = rij && Date.now() - Date.parse(rij.opgehaald) < VERS_MS;
        const r = { rekening: rek.label || rek.naam || rek.hash.slice(0, 12), iban_eind: rek.iban ? rek.iban.slice(-4) : null };
        if (pot.has(rek.hash)) Object.assign(r, { pot: true, let_op_pot: LET_OP_POT });
        else if (ext.has(rek.hash)) Object.assign(r, { extern: true, let_op_extern: LET_OP_EXTERN });
        if (rek.bron === 'bunq') {
          Object.assign(r, { bank: 'bunq', soort: rek.soort, gezamenlijk: rek.gezamenlijk || undefined, let_op_gezamenlijk: rek.gezamenlijk ? LET_OP_GEZAMENLIJK : undefined });
          if (rek.status !== 'ACTIVE') r.let_op = 'rekening ' + String(rek.status).toLowerCase();
          if (rij) Object.assign(r, JSON.parse(rij.json), { bron: bunqVers ? 'bank' : 'cache', stand_van: rij.opgehaald });
          else r.fout = 'nog geen stand bekend';
          if (bunqLetOp) r.let_op = bunqLetOp;
          delete r.alle;
          uitv.push(r);
          continue;
        }
        if (rij && vers && !a.opt.vers) Object.assign(r, JSON.parse(rij.json), { bron: 'cache', stand_van: rij.opgehaald });
        else if (!ebKlaar()) {
          r.let_op = 'Enable Banking-sleutel nu niet beschikbaar: laatst bekende stand';
          if (rij) Object.assign(r, JSON.parse(rij.json), { bron: 'cache', stand_van: rij.opgehaald });
        }
        else if (magOpvragen(s, rek.hash, 'saldo') && (s.sessies[rek.sessie] || {}).status === 'AUTHORIZED') {
          try { Object.assign(r, await haalSaldo(s, rek), { bron: 'bank', stand_van: new Date().toISOString() }); }
          catch (e) { const f = await duidFout(s, rek, e); r.fout = f.tekst; if (rij) Object.assign(r, JSON.parse(rij.json), { bron: 'cache', stand_van: rij.opgehaald }); }
        } else {
          r.let_op = (s.sessies[rek.sessie] || {}).status !== 'AUTHORIZED' ? 'toestemming verlopen: alleen de laatst bekende stand' : 'opvraaggrens vandaag bereikt (' + MAX_PER_DAG + '×): laatst bekende stand';
          if (rij) Object.assign(r, JSON.parse(rij.json), { bron: 'cache', stand_van: rij.opgehaald });
        }
        uitv.push(r);
      }
      standSchrijf(s);
      return { ok: true, let_op_extern: ext.fout ? EXTERN_ONBEKEND : undefined, let_op_pot: potWeg ? POT_VERBORGEN : (pot.fout ? EXTERN_ONBEKEND : undefined), saldi: uitv };
    });
  },

  async transacties(a) {
    const vandaag = dag();
    const tot = a.opt.tot || vandaag, van = a.opt.van || plusDagen(tot, -30);
    if (!isDatum(van) || !isDatum(tot) || van > tot) throw new Weigering('--van en --tot als JJJJ-MM-DD, van ≤ tot');
    const max = Math.min(Math.max(parseInt(a.opt.max, 10) || 200, 1), 2000);
    const zoek = a.opt.zoek ? String(a.opt.zoek).toLowerCase().slice(0, 80) : '';
    return metSlot(async function () {
      const s = standLees(), ctx = bunqCtx();
      const eerst = await bunqEersteKeer(s, ctx);
      let rek;
      try { rek = rekeningVan(s, a.pos[0]); } catch (e) { if (eerst) standSchrijf(s); throw eerst && e instanceof Weigering ? new Weigering(e.message + ' (' + eerst + ')') : e; }
      const o = s.opgehaald[rek.hash] || {}, bunq = rek.bron === 'bunq';
      let bron = 'cache', let_op = null;
      const oud = !o.transacties || Date.now() - Date.parse(o.transacties) > VERS_MS;
      // Ouder dan de bewaartermijn bewaart de cache niets: zo'n begindatum telt als de grens, anders ging elke vraag van vóór
      // de grens opnieuw naar de bank (o.vanaf komt nooit verder terug dan vandaag − BEWAAR_DAGEN; wv684).
      const grens = plusDagen(vandaag, -BEWAAR_DAGEN), vanCache = van < grens ? grens : van;
      const teOud = o.vanaf && vanCache < o.vanaf;
      const ophalen = teOud || ((oud || a.opt.vers) && tot >= plusDagen(vandaag, -2));
      if (ophalen) {
        if (bunq && rek.status !== 'ACTIVE') let_op = 'rekening ' + String(rek.status).toLowerCase() + ': alleen wat al in de cache stond';
        else if (bunq && !bunqKan(ctx)) let_op = 'bunq-sleutel nu niet beschikbaar: alleen wat al in de cache stond';
        else if (!bunq && !ebKlaar()) let_op = 'Enable Banking-sleutel nu niet beschikbaar: alleen wat al in de cache stond';
        else if (!bunq && (s.sessies[rek.sessie] || {}).status !== 'AUTHORIZED') let_op = 'toestemming verlopen: alleen wat al in de cache stond';
        else if (!magOpvragen(s, rek.hash, 'transacties')) let_op = 'opvraaggrens vandaag bereikt (' + MAX_PER_DAG + '×): stand van ' + (o.transacties || '?');
        else {
          // Vanaf de oudste gevraagde dag, of vanaf 10 dagen vóór de vorige opvraag (late boekingen); nooit verder dan de bewaartermijn.
          let vanaf = teOud || !o.transacties ? van : plusDagen(o.transacties.slice(0, 10), -10);
          if (van < vanaf) vanaf = van;
          if (vanaf < grens) vanaf = grens;
          if (bunq) {
            try {
              const r = await haalTransactiesBunq(s, rek, vanaf, ctx); bron = 'bank';
              if (r.afgekapt) let_op = "te veel posten in één keer; afgekapt bij " + ((s.opgehaald[rek.hash] || {}).vanaf || '?') + ' (dezelfde vraag nog eens haalt het volgende deel)';
              if (r.onleesbaar) let_op = (let_op ? let_op + '; ' : '') + r.onleesbaar + ' post(en) zonder leesbare datum overgeslagen';
            }
            catch (e) { let_op = bunqDuid(s, e).tekst + '; uit de cache'; }
          } else {
            try { const r = await haalTransacties(s, rek, vanaf); bron = 'bank'; if (r.afgekapt) let_op = 'meer dan ' + MAX_PAGINAS + " pagina's; afgekapt"; }
            catch (e) { let_op = (await duidFout(s, rek, e)).tekst + '; uit de cache'; }
          }
        }
      }
      if (van < grens) let_op = (let_op ? let_op + '; ' : '') + 'de cache gaat niet verder terug dan ' + grens + ' (bewaartermijn ' + BEWAAR_DAGEN + ' dagen)';
      standSchrijf(s);
      // op een externe rekening is niets intern; een overboeking naar of van een externe rekening heet 'extern' (wv709)
      const ext = externSet(), isExt = ext.has(rek.hash), isPot = potSet(s).has(rek.hash);
      const eigen = isExt ? new Map() : eigenIbans(s, ext), extIb = isExt ? new Map() : eigenIbans(s, ext, true), eigenIban = rek.iban ? String(rek.iban).replace(/\s+/g, '').toUpperCase() : '';
      const rijen = db().prepare('SELECT id, datum, valutadatum, bedrag, valuta, tegenpartij, omschrijving, status, saldo_na, tegen_iban FROM tx WHERE rek = ? AND datum >= ? AND datum <= ? ORDER BY datum DESC, id')
        .all(rek.hash, van, tot).filter(function (t) {
          return !zoek || [t.tegenpartij, t.omschrijving].some(function (v) { return v && v.toLowerCase().indexOf(zoek) >= 0; }) || String(t.bedrag).indexOf(zoek) >= 0;
        });
      const in_ = r2(rijen.filter(function (t) { return t.bedrag > 0; }).reduce(function (x, t) { return x + t.bedrag; }, 0));
      const af = r2(rijen.filter(function (t) { return t.bedrag < 0; }).reduce(function (x, t) { return x + t.bedrag; }, 0));
      return { ok: true, rekening: rek.label || rek.naam || rek.hash.slice(0, 12), bank: rek.bank || undefined, van: van, tot: tot, bron: bron,
        let_op_gezamenlijk: rek.gezamenlijk && !isPot ? LET_OP_GEZAMENLIJK : undefined, let_op_extern: isPot ? undefined : isExt ? LET_OP_EXTERN : (ext.fout ? EXTERN_ONBEKEND : undefined),
        let_op_pot: isPot ? LET_OP_POT : undefined,
        stand_van: (s.opgehaald[rek.hash] || {}).transacties || null, cache_vanaf: (s.opgehaald[rek.hash] || {}).vanaf || null, let_op: let_op,
        aantal: rijen.length, getoond: Math.min(rijen.length, max), totaal_in: in_, totaal_uit: af,
        transacties: rijen.slice(0, max).map(function (t) {
          return { datum: t.datum, bedrag: t.bedrag, valuta: t.valuta, tegenpartij: t.tegenpartij,
            omschrijving: t.omschrijving ? t.omschrijving.slice(0, OMSCHRIJVING_UIT) : null, status: t.status,
            saldo_na: t.saldo_na == null ? undefined : t.saldo_na, valutadatum: t.valutadatum && t.valutadatum !== t.datum ? t.valutadatum : undefined,
            intern: t.tegen_iban && t.tegen_iban.toUpperCase() !== eigenIban && eigen.has(t.tegen_iban.toUpperCase()) ? eigen.get(t.tegen_iban.toUpperCase()) : undefined,
            extern: t.tegen_iban && extIb.has(t.tegen_iban.toUpperCase()) ? extIb.get(t.tegen_iban.toUpperCase()) : undefined };
        }) };
    });
  },

  async toestemming(a) {
    return metSlot(async function () {
      const s = standLees(), lijst = [];
      for (const id of Object.keys(s.sessies)) {
        const ss = s.sessies[id];
        const r = { sessie: id, bank: ss.bank, soort: ss.soort, sinds: ss.sinds, geldig_tot: ss.geldig_tot ? String(ss.geldig_tot).slice(0, 10) : null,
          dagen_over: dagenOver(ss.geldig_tot), status: ss.status, rekeningen: ss.rekeningen.length };
        if (a.opt.controle && ebKlaar()) {
          try { const st = await api('GET', '/sessions/' + encodeURIComponent(id)); r.status_bank = st.status; ss.status = st.status || ss.status;
            if (st.access && st.access.valid_until) { ss.geldig_tot = st.access.valid_until; r.geldig_tot = String(st.access.valid_until).slice(0, 10); r.dagen_over = dagenOver(st.access.valid_until); } }
          catch (e) { r.controle_fout = e instanceof BankFout ? 'HTTP ' + e.status : String(e.message || e); if (e instanceof BankFout && [404, 410].indexOf(e.status) >= 0) ss.status = 'VERLOPEN'; }
        }
        lijst.push(r);
      }
      const nu = Date.now();
      const wachtend = Object.values(s.wachtend).filter(function (w) { return !w.verbruikt && Date.parse(w.tot) > nu; }).length;
      standSchrijf(s);
      // bunq heeft geen toestemming met einddatum: de sleutel geldt tot David hem intrekt (bunq-app → Instellingen → Developers → API-sleutels).
      const ctx = bunqCtx();
      const bunq = ctx ? { ingericht: true, sinds: ctx.staat.aangemaakt || null, rekeningen: bunqRekeningen(s).length, lijst_van: (s.bunq && s.bunq.lijst) || null,
        fout: (s.bunq && s.bunq.fout) ? s.bunq.fout.tekst + ' (sinds ' + s.bunq.fout.sinds + ')' : undefined } : { ingericht: false, fout: bunqCtxFout || undefined };
      return { ok: true, sessies: lijst, open_koppelinks: wachtend, bunq: bunq };
    });
  },

  // wv685: vaste ronde. Alleen via POST /bank-ronde (server.js, API_SECRET). Per rekening saldo + nieuwe transacties binnen
  // rondeMag; vóór de rekeningen per Enable Banking-sessie GET /sessions/{id} (metadata, geen bankopvraag). Uitvoer: alleen
  // aantallen, tijden, toestemmingsdata en foutredenen (gaat naar n8n); geen bedragen, namen, IBAN's of sessie-id's.
  // geslaagd = geen enkele fout; een opvraag die de grens overslaat is geen fout, een 429 van de bank wel (dan telt de bank
  // anders dan wij). Enable Banking 'sleutel' of 'toestemming': één box-melding per reden per dag (_box_ronde, server.js).
  async ronde() {
    const begin = Date.now();
    return metSlot(async function () {
      const s = standLees(), ctx = bunqCtx(), vandaag = dag(), grens = plusDagen(vandaag, -BEWAAR_DAGEN);
      const tel = { saldo: { bank: 0, vers: 0, grens: 0, fout: 0 }, transacties: { bank: 0, vers: 0, grens: 0, fout: 0, posten: 0 } };
      const fouten = [];
      // waar (wv5179): welke bank en welke opvraag (en de HTTP-code), voor de logregel van de pod; nooit een rekening, naam of bedrag
      const fout = function (bron, reden, tekst, waar) {
        let f = fouten.find(function (x) { return x.bron === bron && x.reden === reden; });
        if (f) f.aantal++; else fouten.push(f = { bron: bron, reden: reden, tekst: String(tekst || '').slice(0, 200), aantal: 1 });
        if (waar && (f.waar || []).indexOf(waar) < 0 && (f.waar || []).length < 6) f.waar = (f.waar || []).concat([waar]);
      };
      const waarBij = function (bank, soort, e) { return schoon(bank || 'bank', 30) + ' ' + soort + (e && Number.isInteger(e.status) ? ' HTTP ' + e.status : ''); };
      const vers = function (iso) { return !!iso && Date.now() - Date.parse(iso) < RONDE_VERS_MS; };
      const vanafVoor = function (o) { const v = o && o.transacties ? plusDagen(dag(o.transacties), -10) : plusDagen(vandaag, -30); return v < grens ? grens : v; };
      const ebDuid = async function (rek, e) {
        if (e instanceof Weigering) return { reden: 'sleutel', tekst: 'sleutel in de kluis onbruikbaar: ' + e.message };
        if (!(e instanceof BankFout)) return { reden: 'storing', tekst: 'interne fout: ' + String(e && e.message || e).slice(0, 120) };
        return duidFout(s, rek, e);
      };
      const bqDuid = function (e) {
        try { return bunqDuid(s, e); } catch (x) { return { reden: 'storing', tekst: 'interne fout: ' + String(e && e.message || e).slice(0, 120) }; }
      };

      // ── Enable Banking ──
      const ebRek = Object.keys(s.rekeningen).filter(function (h) { return s.rekeningen[h].bron !== 'bunq'; });
      let ebSleutel = ebKlaar();
      if (ebRek.length && !ebSleutel) fout('enablebanking', 'sleutel', 'Enable Banking-sleutel of applicatie-id ontbreekt in de kluis');
      const ebSessies = Array.from(new Set(ebRek.map(function (h) { return s.rekeningen[h].sessie; }).filter(Boolean)));
      for (const id of ebSessies) {
        const ss = s.sessies[id];
        if (!ss || !ebSleutel || ss.status !== 'AUTHORIZED') continue;
        try {
          const st = await api('GET', '/sessions/' + encodeURIComponent(id));
          if (st.status) ss.status = st.status;
          if (st.access && st.access.valid_until) ss.geldig_tot = st.access.valid_until;
        } catch (e) {
          // 404/410 hier zet de sessie níet op verlopen: één meting is te weinig voor een kaart en een regel bij David (Fable
          // wv685 #8). De rekeningopvraag hieronder krijgt dan een 401 en duidFout meet de sessie opnieuw.
          if (e instanceof Weigering || (e instanceof BankFout && [401, 403].indexOf(e.status) >= 0)) {
            const f = await ebDuid({ hash: ss.rekeningen[0], sessie: id }, e);
            if (f.reden === 'sleutel') { ebSleutel = false; fout('enablebanking', 'sleutel', f.tekst); }
          }
          // anders (storing, 429): geen oordeel; de rekeningopvraag hieronder beslist
        }
      }
      for (const h of ebRek) {
        const rek = Object.assign({ hash: h }, s.rekeningen[h]), ss = s.sessies[rek.sessie] || {};
        // Einddatum voorbij: verlopen, ook als Enable Banking de status nog AUTHORIZED noemt (niet gemeten of EB hem omzet;
        // de docs noemen alleen EXPIRED_SESSION bij een opvraag). Geen bankopvraag meer (Fable wv685 #4).
        if (ss.geldig_tot && Date.parse(ss.geldig_tot) <= Date.now()) { fout('enablebanking', 'toestemming', 'toestemming liep af op ' + String(ss.geldig_tot).slice(0, 10) + '; David moet opnieuw koppelen'); continue; }
        if (ss.status !== 'AUTHORIZED') { fout('enablebanking', 'toestemming', 'toestemming bij de bank geldt niet meer (sessie ' + (ss.status || 'onbekend') + '); David moet opnieuw koppelen'); continue; }
        if (!ebSleutel) continue;
        const o = s.opgehaald[h] || {};
        let stop = false;
        // wv2392: zakelijk zonder saldo; wv4831: behalve de rekeningen met een afschrift-instelling (SLOEL, kostenmaatschap)
        for (const soort of isZak(rek) && !zakSaldoIbans().has(String(rek.iban || '').replace(/\s+/g, '').toUpperCase()) ? ['transacties'] : ['saldo', 'transacties']) {
          if (stop) break;
          if (vers(o[soort])) { tel[soort].vers++; continue; }
          if (!rondeMag(s, h, soort)) { tel[soort].grens++; continue; }
          rondeTel(s, h, soort);
          try {
            if (soort === 'saldo') await haalSaldo(s, rek, true);
            else {
              const rt = await haalTransacties(s, rek, vanafVoor(o));
              tel.transacties.posten += rt.aantal;
              // A10: afgekapt = venster niet opgeschoven; zichtbaar als fout (box-rij 1×/dag, geen hartslag) i.p.v. een stil gat
              if (rt.afgekapt) fout('enablebanking', 'afgekapt', 'meer dan ' + MAX_PAGINAS + " pagina's transacties in één opvraag; het venster blijft staan en de volgende ronde vraagt hetzelfde bereik opnieuw");
            }
            tel[soort].bank++;
          } catch (e) {
            const f = await ebDuid(rek, e);
            tel[soort].fout++;
            fout('enablebanking', f.reden, f.tekst, waarBij(rek.bank, soort, e));
            if (f.reden === 'sleutel') ebSleutel = false;
            if (f.reden === 'sleutel' || f.reden === 'toestemming' || f.reden === 'grens') stop = true;
          }
          standSchrijf(s);
        }
      }

      // ── bunq ──
      let bunqN = 0;
      if (!ctx && bunqCtxFout) fout('bunq', 'staat', 'bunq-staat onleesbaar: ' + bunqCtxFout);
      // 2A03 (M2): bunq-rekeningen bekend maar geen bunq-staat = geen stille "geslaagd" met bevroren bunq-saldi
      else if (!ctx && Object.keys(s.rekeningen).some(function (h) { return s.rekeningen[h] && s.rekeningen[h].bron === 'bunq'; }))
        fout('bunq', 'staat', 'bunq-staat (bunq/staat.json) ontbreekt terwijl er bunq-rekeningen bekend zijn; bunq-saldi en -transacties worden niet ververst');
      if (ctx && !bunqKan(ctx)) fout('bunq', 'sleutel', 'bunq-sleutel nu niet beschikbaar (kluis bunq_api_key)');
      else if (ctx) {
        let stop = false, bh = bunqRekeningen(s);
        if (s.bunq && vers(s.bunq.lijst) && bh.length) tel.saldo.vers += bh.length;
        else if (bh.length && !bh.every(function (h) { return rondeMag(s, h, 'saldo'); })) tel.saldo.grens += bh.length;
        else {
          try { await bunqLijstBij(s, ctx); bh = bunqRekeningen(s); bh.forEach(function (h) { rondeTel(s, h, 'saldo'); }); tel.saldo.bank += bh.length; }
          catch (e) { const f = bqDuid(e); tel.saldo.fout++; fout('bunq', f.reden, f.tekst, waarBij('bunq', 'rekeninglijst', e)); stop = BUNQ_STOP.indexOf(f.reden) >= 0; }
          standSchrijf(s);
        }
        bh = bunqRekeningen(s);
        bunqN = bh.length;
        if (!stop) for (const h of bh) {
          const rek = Object.assign({ hash: h }, s.rekeningen[h]), o = s.opgehaald[h] || {};
          if (vers(o.transacties)) { tel.transacties.vers++; continue; }
          if (!rondeMag(s, h, 'transacties')) { tel.transacties.grens++; continue; }
          rondeTel(s, h, 'transacties');
          try {
            const rt = await haalTransactiesBunq(s, rek, vanafVoor(o), ctx);
            tel.transacties.posten += rt.aantal; tel.transacties.bank++;
            if (rt.afgekapt) fout('bunq', 'afgekapt', 'te veel posten in één opvraag (paginagrens); het venster blijft staan en de volgende ronde vraagt hetzelfde bereik opnieuw');
          }
          catch (e) {
            const f = bqDuid(e);
            tel.transacties.fout++; fout('bunq', f.reden, f.tekst, waarBij('bunq', 'transacties', e));
            if (BUNQ_STOP.indexOf(f.reden) >= 0) { standSchrijf(s); break; }
          }
          standSchrijf(s);
        }
      }

      // ── toestemming (alleen Enable Banking; bunq heeft geen einddatum) ──
      const toestemming = ebSessies.map(function (id) {
        const ss = s.sessies[id] || {}, eigen = (ss.rekeningen || []).filter(function (h) { return s.rekeningen[h] && s.rekeningen[h].sessie === id; });
        const r0 = s.rekeningen[eigen[0]] || {};
        return { sessie_kort: hash(id).slice(0, 8), bank: ss.bank || null, geldig_tot: ss.geldig_tot ? String(ss.geldig_tot).slice(0, 10) : null,
          dagen_over: dagenOver(ss.geldig_tot), status: ss.status || null, verlopen: !!(ss.geldig_tot && Date.parse(ss.geldig_tot) <= Date.now()) || undefined, rekeningen: eigen.length, rekening: schoon(r0.label || r0.product || '', 40) || null };
      });

      // ── tellers (voor de toets "laat 2 over") en uitkomst ──
      const zicht = Object.keys(s.rekeningen).filter(function (h) { return zichtbaar(s.rekeningen[h]); });
      const opv = { max: MAX_PER_DAG, reserve: RESERVE };
      ['saldo', 'transacties'].forEach(function (soort) {
        const ts = zicht.map(function (h) { return teller(s, h); });
        opv[soort] = { hoogst: ts.reduce(function (m, t) { return Math.max(m, t[soort] || 0); }, 0),
          ronde_hoogst: ts.reduce(function (m, t) { return Math.max(m, t['ronde_' + soort] || 0); }, 0),
          minst_over: ts.length ? ts.reduce(function (m, t) { return Math.min(m, MAX_PER_DAG - (t[soort] || 0)); }, MAX_PER_DAG) : null };
      });
      // wv687: archief bijwerken (cache incrementeel) en regels toepassen; alleen aantallen in de uitvoer
      const arch = archiefVeilig('ronde', function (A, x) { A.migreerCache(x, path.join(BANK_DIR, 'cache.sqlite')); A.rekeningenSync(x, prive(s.rekeningen)); const v = A.verrijk(x); return { posten: v.posten, gewijzigd: v.gewijzigd }; });
      // Zonder één rekening leest de ronde niets: dat is stille uitval, geen succes (Fable wv685 #6).
      if (!ebRek.length && !bunqN) fout('bank', 'leeg', 'geen enkele rekening gekoppeld of zichtbaar');
      const geslaagd = fouten.length === 0, nu = new Date().toISOString();
      // stempel (hartslag): ook als de enige fout een verlopen Enable Banking-toestemming is. Die ligt bij David (kaart + regel);
      // anders gaf de stiltewachter elke 26 u een machinekamer-alarm over een ronde die gewoon draait (Fable wv685 #3).
      const stempel = fouten.every(function (f) { return f.bron === 'enablebanking' && f.reden === 'toestemming'; });
      s.ronde = Object.assign(s.ronde || {}, { laatst: nu, geslaagd: geslaagd });
      if (geslaagd) s.ronde.laatst_geslaagd = nu;
      // box-melding (server.js zet de rij): Enable Banking sleutel/toestemming, hooguit één per reden per dag
      const box = [];
      s.ronde.box = s.ronde.box || {};
      fouten.forEach(function (f) {
        // A10: ook een afgekapte opvraag (beide bronnen), anders blijft een venster dat niet opschuift onzichtbaar
        const afk = f.reden === 'afgekapt', bstaat = f.bron === 'bunq' && f.reden === 'staat';   // 2A03: ook bunq-staat weg/onleesbaar
        if (!afk && !bstaat && (f.bron !== 'enablebanking' || (f.reden !== 'sleutel' && f.reden !== 'toestemming'))) return;
        const sl = afk ? f.bron + '-afgekapt' : bstaat ? 'bunq-staat' : f.reden;
        if (s.ronde.box[sl] === vandaag) return;
        s.ronde.box[sl] = vandaag;
        box.push({ bron: f.bron, reden: f.reden, tekst: f.tekst });
      });
      if (box.length) naarServer._box_ronde = box;
      standSchrijf(s);
      return { ok: true, geslaagd: geslaagd, stempel: stempel, begin: new Date(begin).toISOString(), duur_s: Math.round((Date.now() - begin) / 100) / 10,
        rekeningen: { enablebanking: ebRek.length, bunq: bunqN }, saldo: tel.saldo, transacties: tel.transacties, opvragen: opv,
        fouten: fouten, toestemming: toestemming, bunq: { ingericht: !!ctx }, archief: arch || { fout: true } };
    });
  },

  // ── transactiedatabase (wv687) ──
  async zoek(a) { const x = archiefKlaar(); return Object.assign({ ok: true, bron: 'archief' }, x.A.zoek(x.a, archiefFilter(a, x.s))); },
  async maand(a) { const x = archiefKlaar(); try { return Object.assign({ ok: true, bron: 'archief' }, x.A.maand(x.a, archiefFilter(a, x.s))); } catch (e) { if (/^maand:/.test(e.message)) throw new Weigering(e.message); throw e; } },
  async intern(a) { const x = archiefKlaar(); return Object.assign({ ok: true, bron: 'archief' }, x.A.internLijst(x.a, archiefFilter(a, x.s))); },
  async abonnementen(a) {
    const x = archiefKlaar(), uit = Object.assign({ ok: true, bron: 'archief' }, x.A.abonnementen(x.a, { alle: !!a.opt.alle }));
    // wv765: achter de PayPal-incasso's de echte diensten (uit de ontvangstbewijzen); faalt dat, dan alleen een let_op
    try { const d = paypalModule().diensten(x.a); uit.paypal_diensten = { per_maand_totaal: d.per_maand_totaal, per_maand_bank: d.per_maand_bank,
      let_op: 'de PayPal-regel hierboven is de som van deze diensten (plus losse PayPal-aankopen); details: opdracht paypal-diensten',
      diensten: d.diensten.filter(function (r) { return r.actief; }).map(function (r) { return { naam: r.naam, ritme: r.ritme, bedrag: r.bedrag, valuta: r.valuta, per_maand: r.per_maand, betaald_via: r.betaald_via, signalen: r.signalen }; }) }; }
    catch (e) { uit.paypal_diensten = { fout: 'PayPal-laag niet leesbaar' }; }
    return uit;
  },
  // ── PayPal-laag (wv765): paypal-bewijs.js op dezelfde database ──
  async paypal(a) {
    const x = archiefKlaar(), o = {};
    ['van', 'tot'].forEach(function (k) { if (a.opt[k] != null) { if (!isDatum(a.opt[k])) throw new Weigering('--' + k + ' als JJJJ-MM-DD'); o[k] = a.opt[k]; } });
    if (a.opt.dienst != null) o.dienst = String(a.opt.dienst).slice(0, 40);
    if (a.opt.max != null) o.max = a.opt.max;
    return Object.assign({ ok: true, bron: 'archief' }, paypalModule().lijst(x.a, o));
  },
  async 'paypal-diensten'() { const x = archiefKlaar(); return Object.assign({ ok: true, bron: 'archief' }, paypalModule().diensten(x.a)); },
  async 'paypal-bekend'(a) {
    const x = archiefOpen();
    if (a.opt.van != null && !isDatum(a.opt.van)) throw new Weigering('--van als JJJJ-MM-DD');
    return { ok: true, mail_ids: paypalModule().bekend(x.a, a.opt.van) };
  },
  // ── Ecobank-laag (wv2202): ecobank-mail.js op dezelfde database; geen bankopvraag, alleen de bewaarde mails ──
  async gambia(a) {
    const x = archiefOpen(), o = {};
    ['van', 'tot'].forEach(function (k) { if (a.opt[k] != null) { if (!isDatum(a.opt[k])) throw new Weigering('--' + k + ' als JJJJ-MM-DD'); o[k] = a.opt[k]; } });
    if (a.opt.rekening != null) o.rekening = String(a.opt.rekening).slice(0, 8);
    if (a.opt.zoek != null) o.zoek = String(a.opt.zoek).slice(0, 40);
    if (a.opt.max != null) o.max = a.opt.max;
    return Object.assign({ ok: true, bron: 'ecobank-mail' }, ecobankModule().overzicht(x.a, o));
  },
  // wv3949 (3C103): steunbord Gambia — per persoon toegezegd (dossiers, vaste plek "## Toezeggingen") / betaald (Ecobank + NL Gambia-hulp) /
  // open. Alleen lezen; koppelen betaling ↔ persoon: zeker (bank noemt de ontvanger), waarschijnlijk (dossierspoor, "niet zeker"), anders niet.
  async 'gambia-steunbord'(a) { return gambiaSteunbord(a.opt.van); },
  // wv2206: CSV-exports van de Ecobank-website (David haalt ze zelf op). Alleen machinekamer, alleen via de CLI (niet in BANK_OPDRACHTEN,
  // dus niet via /smal/bank): stdin {bestanden: [tekst, …], bron}; alles of niets; alleen aantallen terug.
  async 'ecobank-csv'() {
    const x = archiefOpen(), E = ecobankModule();
    if (!Array.isArray(geheim.bestanden) || !geheim.bestanden.length) throw new Weigering('bestanden ontbreken');
    if (geheim.bestanden.length > 50) throw new Weigering('hooguit 50 bestanden per keer');   // nooit stil afkappen (review gpt-5.5 MOET 1)
    const r = E.csvBij(x.a, geheim.bestanden, typeof geheim.bron === 'string' ? geheim.bron : 'csv');
    return Object.assign({ ok: !r.fouten.length }, r, { stand: E.stand(x.a) });
  },
  async 'ecobank-bekend'() { const x = archiefOpen(), E = ecobankModule(); return { ok: true, mail_ids: E.bekend(x.a), verwerkt_ids: E.verwerkt(x.a), ronde_op: E.metaLees(x.a, 'ecobank_ronde_op') }; },   // wv3557: ronde_op = laatste geslaagde ronde (venster)   // wv2259: verwerkt_ids = alleen ecobank_tx (MailMan)
  async 'ecobank-bij'() {
    const x = archiefOpen(), E = ecobankModule();
    if (!Array.isArray(geheim.posten)) throw new Weigering('posten ontbreken');
    const b = E.bij(x.a, geheim.posten.slice(0, 200), Array.isArray(geheim.fouten) ? geheim.fouten.slice(0, 200) : []);
    if (geheim.ronde === true) E.metaZet(x.a, 'ecobank_ronde_op', new Date().toISOString());
    return { ok: true, bewaard: b, stand: E.stand(x.a) };
  },
  async 'paypal-bij'() {
    const x = archiefKlaar(), P = paypalModule();
    if (!Array.isArray(geheim.bewijzen)) throw new Weigering('bewijzen ontbreken');
    const b = P.bij(x.a, geheim.bewijzen.slice(0, 200), Array.isArray(geheim.fouten) ? geheim.fouten.slice(0, 200) : []);
    const k = geheim.koppel === false ? null : P.koppel(x.a);
    if (geheim.ronde === true) P.metaZet(x.a, 'paypal_ronde_op', new Date().toISOString());
    return { ok: true, bewaard: b, koppeling: k || undefined, stand: P.stand(x.a) };
  },
  // wv764 (idee 16 fase B): vaste lasten en geldstroom per maand, alleen het archief
  async 'vaste-lasten'(a) { const x = archiefKlaar(); try { return Object.assign({ ok: true, bron: 'archief' }, x.A.vasteLasten(x.a, archiefFilter(a, x.s))); } catch (e) { if (/^(maand|rekening):/.test(e.message)) throw new Weigering(e.message); throw e; } },
  // wv771: App Financiën — één alleen-lees overzicht, veld voor veld opgebouwd (financien-app.js); alleen voor GET /app/financien
  async 'app-financien'() { const x = archiefKlaar(); let P = null; try { P = paypalModule(); } catch (e) { P = null; }
    // wv2258: blok saldi = de bewaarde stand per rekening (tabel saldo, zoals bank.py saldo die leest); geen bankopvraag, geen slot nodig
    let saldi = null; try { saldi = db().prepare('SELECT rek, json, opgehaald FROM saldo').all(); } catch (e) { saldi = null; }
    const uit = Object.assign({ ok: true, bron: 'archief' }, require(path.join(__dirname, 'financien-app.js')).bereken(x.A, x.a, { paypal: P, saldi: saldi || [], beleggen: geheim.beleggen || null }));   // wv3757: + Beleggen (van server.js)
    if (!saldi) { uit.saldi = null; uit.fouten = (uit.fouten || []).concat(['saldi']); }
    // wv2202: tabblad Gambia (Ecobank uit de mails); een fout hier maakt alleen dat blok leeg
    try { const g = ecobankModule().overzicht(x.a, { max: 30 }); uit.gambia = { rekeningen: g.rekeningen, transacties: g.transacties, ronde_op: g.ronde_op, let_op: g.let_op_ecobank }; }
    catch (e) { uit.gambia = null; uit.fouten = (uit.fouten || []).concat(['gambia']); }
    // wv3949 (3C103): steunbord als blok in tabblad Gambia; een fout maakt alleen dat blok leeg
    if (uit.gambia) { try { const sb = gambiaSteunbord(null); delete sb.md; uit.gambia.steunbord = sb; } catch (e) { uit.gambia.steunbord = null; uit.fouten = (uit.fouten || []).concat(['steunbord']); } }
    return uit; },
  // wv777: signalen voor het blok "Geld deze maand" in de briefing (financien-app.js briefing); alleen de pod roept dit aan, na de bank-ronde
  async 'geld-briefing'(a) {
    const o = {};
    ['peil', 'vorige'].forEach(function (k) { if (a.opt[k] != null) { if (!isDatum(a.opt[k])) throw new Weigering('--' + k + ' als JJJJ-MM-DD'); o[k] = a.opt[k]; } });
    const x = archiefKlaar();
    // wv2621: de maandbrief rekent met hetzelfde overzicht als de App (bewaarde saldi en de PayPal-laag; ontbreken ze, dan zonder)
    try { o.saldi = db().prepare('SELECT rek, json, opgehaald FROM saldo').all(); } catch (e) { o.saldi = []; }
    try { o.paypal = paypalModule(); } catch (e) { o.paypal = null; }
    return Object.assign({ ok: true, bron: 'archief' }, require(path.join(__dirname, 'financien-app.js')).briefing(x.A, x.a, o));
  },
  async stroom(a) { const x = archiefKlaar(); try { return Object.assign({ ok: true, bron: 'archief' }, x.A.stroom(x.a, archiefFilter(a, x.s))); } catch (e) { if (/^(maand|rekening):/.test(e.message)) throw new Weigering(e.message); throw e; } },
  async archief() { const x = archiefKlaar(); x.A.verrijkAlsVuil(x.a); return Object.assign({ ok: true }, x.A.stand(x.a)); },
  // wv786: POT-rekening per maand per categorie, zonder namen
  async pot(a) {
    const x = archiefKlaar(), o = {};
    ['van', 'tot'].forEach(function (k) { if (a.opt[k] != null) { if (!isDatum(a.opt[k])) throw new Weigering('--' + k + ' als JJJJ-MM-DD'); o[k] = a.opt[k]; } });
    if (a.opt.maand != null) o.maand = String(a.opt.maand).slice(0, 7);
    return Object.assign({ ok: true, bron: 'archief' }, x.A.potOverzicht(x.a, o));
  },
  // wv787: POT-afschriften (MT940 + verrijkte PDF) voor de App POT-afschriften; alleen voor de pod (BANK_LOKAAL), niet via /smal/bank.
  // De maker (pot-afschrift.js) is puur; hier alleen invoer (bank-archief potAfschriftInvoer), bestanden en het geheugen per maand.
  // Bestanden in BANK_DIR/pot-afschriften/<maand>/ (700/600), meta.json per maand; 24 maanden bewaard. Uitvoer: geen posten of namen.
  async 'pot-afschrift-maanden'() {
    const P = require(path.join(__dirname, 'pot-afschrift.js'));
    const x = archiefKlaar();
    let m;
    try { m = x.A.potAfschriftMaanden(x.a); } catch (e) { throw new Weigering('POT-rekening: ' + e.message); }
    const vandaag = m.vandaag;
    m.laatst_gelezen = potOpgehaald(x.s, m.rek);   // echte ophaaltijd, niet laatst_gezien (Fable wv787 diff #1)
    const maanden = m.maanden.map(function (r) {
      const meta = potMeta(r.maand), eind = potLaatsteDag(r.maand);
      const compleet = P.isCompleet({ vandaag: vandaag, eind: eind, laatstGezien: m.laatst_gelezen, nieuwstePost: m.nieuwste_post });   // zelfde poort als de maker (wv4144: ook na de 3e 12:00)
      return { maand: r.maand, aantal: r.aantal, loopt_nog: vandaag <= eind, compleet: compleet, eerste: r.maand === m.eerste_maand,
        gemaakt: meta ? { op: meta.gemaakt, aantal: meta.aantal, begin: meta.begin, eind: meta.eind, bij: meta.bij, af: meta.af, stuk_open: meta.stuk_open,
          sha_mt940: meta.sha_mt940, vervangen_op: meta.vervangen_op || null } : null };
    });
    return { ok: true, eerste_maand: m.eerste_maand, laatst_gelezen: m.laatst_gelezen, ontvanger_gezet: !!x.A.metaLees(x.a, 'pot_afschrift_ontvanger'), maanden: maanden.reverse() };
  },
  async 'pot-afschrift'(a) {
    const maand = String(a.opt.maand || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(maand)) throw new Weigering('maand als JJJJ-MM');
    const P = require(path.join(__dirname, 'pot-afschrift.js'));
    // wv4103: aanhef en slot aan André uit de mailstem-bron (vault, alleen lezen; geen bestand of ongeldige regel = vaste tekst)
    require(path.join(__dirname, 'facturen-aanhef.js')).zetLezer(function () {
      return String(require(path.join(__dirname, 'vault-veilig.js')).lees(path.join(process.env.VAULT_DIR || '/opt/data/AI_SecondBrain', '00_Systeem', 'Mailstem - correcties van David.md'), 'utf8', { max: 262144 }) || '');
    });
    const x = archiefKlaar();
    let inv;
    try { inv = x.A.potAfschriftInvoer(x.a, maand); } catch (e) { throw new Weigering('POT-rekening: ' + e.message); }
    inv.laatstGezien = potOpgehaald(x.s, inv.rek);   // echte ophaaltijd van de transacties (Fable wv787 diff #1)
    potBewijsZet(P, inv);   // wv4157 (2C93)
    const vorig = potMeta(potMaandPlus(maand, -1));
    const oud = potMeta(maand);
    inv.vorigEind = vorig ? vorig.eind_centen : null;
    inv.gemaakt = oud && oud.gemaakt ? oud.gemaakt : new Date().toISOString();
    let r = P.maakAfschrift(inv);
    if (!r.ok) return { ok: false, maand: maand, reden: r.reden, geweigerd: true };
    let veranderd = false, pdfVeranderd = false;
    if (oud && (oud.sha_mt940 !== r.sha256.mt940 || oud.sha_pdf !== r.sha256.pdf)) {
      // late boeking (MT940 anders: veranderd) of alleen de PDF anders (indeling, stukken, eigen rekening): nieuw tijdstip, nieuwe bestanden
      // (Fable wv787 #2 en diff #2)
      veranderd = oud.sha_mt940 !== r.sha256.mt940; pdfVeranderd = !veranderd;
      inv.gemaakt = new Date().toISOString();
      r = P.maakAfschrift(inv);
      if (!r.ok) return { ok: false, maand: maand, reden: r.reden, geweigerd: true };
    }
    const dir = potMap(maand);
    const pm = path.join(dir, r.bestandsnamen.mt940), pp = path.join(dir, r.bestandsnamen.pdf);
    const schrijf = function (pad, inhoud) { const t = pad + '.' + process.pid + '.tmp'; fs.writeFileSync(t, inhoud, { mode: 0o600 }); fs.renameSync(t, pad); };
    const zelfde = function (pad, sha) { try { return crypto.createHash('sha256').update(fs.readFileSync(pad)).digest('hex') === sha; } catch (e) { return false; } };
    if (!zelfde(pm, r.sha256.mt940)) schrijf(pm, Buffer.from(r.mt940, 'latin1'));
    if (!zelfde(pp, r.sha256.pdf)) schrijf(pp, r.pdf);
    const t = r.telling;
    const meta = { maand: maand, gemaakt: inv.gemaakt, aantal: t.aantal, eind_centen: t.eind, begin: t.begin / 100, eind: t.eind / 100, bij: t.bij / 100, af: t.af / 100,
      stuk_open: t.stuk_open, open: t.open, uitleg: r.uitleg, ingekort86: t.ingekort86, per_soort: t.per_soort, sha_mt940: r.sha256.mt940, sha_pdf: r.sha256.pdf,
      bestanden: { mt940: r.bestandsnamen.mt940, pdf: r.bestandsnamen.pdf }, vervangen_op: veranderd ? inv.gemaakt : (oud && oud.vervangen_op) || null,
      vorige_sha_mt940: veranderd ? oud.sha_mt940 : (oud && oud.vorige_sha_mt940) || null };
    schrijf(path.join(dir, 'meta.json'), JSON.stringify(meta));
    potOpruimen();
    return { ok: true, maand: maand, nieuw: !oud, veranderd: veranderd, pdf_veranderd: pdfVeranderd, gemaakt: meta.gemaakt, aantal: meta.aantal, begin: meta.begin, eind: meta.eind,
      bij: meta.bij, af: meta.af, stuk_open: meta.stuk_open, ingekort86: meta.ingekort86, sha256: r.sha256,
      bestanden: [{ soort: 'mt940', naam: r.bestandsnamen.mt940, grootte: Buffer.byteLength(r.mt940, 'latin1') }, { soort: 'pdf', naam: r.bestandsnamen.pdf, grootte: r.pdf.length }],
      mail: P.mailConcept(maand, t, { regels: r.regels }), mail_correctie: P.mailConcept(maand, t, { correctie: true, regels: r.regels }), ontvanger: x.A.metaLees(x.a, 'pot_afschrift_ontvanger') || null,
      regels: r.regels, vergelijk: potVergelijk(P, x, maand, r), toelichting: P.vraagLijst(r.regels).join('\n'),   // wv4144 (2C76 a, b, e): alleen naar de pod
      rek: inv.rek };   // wv959: de bankluis-sleutel van de rekening, zodat de pod de POT-rekening in Facturen vindt (rekening.bankluis_rek); niet naar de App
  },
  // wv4144 (2C76 a, b): de posten van een maand voor Davids scherm, met de vergelijking met de vorige maand. Alleen rekenen (de maker in
  // geheugen): schrijft geen bestand en geen meta, zodat kijken nooit een afschrift verandert. actueel = de MT940 van nu is gelijk aan het
  // gemaakte afschrift (anders is er sindsdien een boeking bij gekomen: Maak opnieuw). Alleen de pod (BANK_LOKAAL), niet via /smal/bank.
  async 'pot-afschrift-regels'(a) {
    const maand = String(a.opt.maand || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(maand)) throw new Weigering('maand als JJJJ-MM');
    const P = require(path.join(__dirname, 'pot-afschrift.js'));
    const x = archiefKlaar();
    const r = potRekenAlleen(P, x, maand);
    if (!r.ok) return { ok: false, maand: maand, reden: r.reden, geweigerd: true };
    const oud = potMeta(maand);
    return { ok: true, maand: maand, aantal: r.telling.aantal, stuk_open: r.telling.stuk_open, regels: r.regels, vergelijk: potVergelijk(P, x, maand, r),
      gemaakt: !!oud, actueel: !!(oud && oud.sha_mt940 === r.sha256.mt940), uitleg: r.uitleg, open: r.telling.open, stand: r.stand };   // wv4157
  },
  // wv4831: SLOEL en kostenmaatschap (ING, zakelijk.sqlite). Instelling alleen via de CLI van de machinekamer (stdin {rekeningen:
  // {KORT: {iban, naam, anker_dag, anker_centen}}}); de IBAN staat alleen in zakelijk.sqlite (meta), niet in code of uitvoer.
  async 'zak-afschrift-instel'() {
    const z = zakOpen();
    if (geheim.rekeningen !== undefined) { try { z.A.zakAfInstel(z.a, geheim.rekeningen); } catch (e) { throw new Weigering(e.message); } }
    const c = z.A.zakAfInstelling(z.a);
    return { ok: true, rekeningen: Object.keys(c).map(function (k) { return { kort: k, naam: c[k].naam, iban_eind: String(c[k].iban).slice(-4), anker_dag: c[k].anker_dag }; }) };
  },
  // Saldo van de drie rekeningen voor de App Afschriften: POT = het bewaarde banksaldo (privé-cache, tabel saldo, zoals saldo rekening=POT),
  // SLOEL/KM = zakAfschriftMaanden().saldo (banksaldo als de kruiscontrole sluit, anders teruggerekend; sluit het niet: geen bedrag). Alleen de pod.
  async 'zak-afschrift-saldi'() {
    const s = standLees(), uit = [];
    let pot = null;
    try {
      for (const h of potSet(s)) {
        const rij = db().prepare('SELECT json, opgehaald FROM saldo WHERE rek = ?').get(h);
        const j = rij ? JSON.parse(rij.json) : null;
        if (j && typeof j.geboekt === 'number' && (!pot || rij.opgehaald > pot.opgehaald))
          pot = { centen: Math.round(j.geboekt * 100), peildatum: /^\d{4}-\d{2}-\d{2}/.test(String(j.peildatum || '')) ? String(j.peildatum).slice(0, 10) : zakDag(rij.opgehaald), bron: 'bank', opgehaald: rij.opgehaald };
      }
    } catch (e) { pot = null; }
    uit.push(Object.assign({ kort: 'POT', naam: 'POT POH-GGZ' }, pot || { centen: null, bron: 'geen' }));
    const z = zakOpen(), c = z.A.zakAfInstelling(z.a);
    let box;
    for (const k of Object.keys(c)) {
      try {
        const m = z.A.zakAfschriftMaanden(z.a, k);
        uit.push(Object.assign({ kort: k, naam: m.naam, opgehaald: potOpgehaald(s, m.rek) }, m.saldo));
        if (m.saldo.bron === 'sluit_niet') box = box || zakBox(z, k, null, m.saldo.reden);
      } catch (e) { uit.push({ kort: k, naam: c[k].naam, centen: null, bron: 'fout', reden: String(e.message).slice(0, 200) }); }
    }
    return { ok: true, rekeningen: uit, _box: box };
  },
  async 'zak-afschrift-maanden'(a) {
    const kort = zakKort(a), P = require(path.join(__dirname, 'pot-afschrift.js')), z = zakOpen(), s = standLees();
    let m;
    try { m = z.A.zakAfschriftMaanden(z.a, kort); } catch (e) { throw new Weigering(kort + ': ' + e.message); }
    const lg = potOpgehaald(s, m.rek) || null;
    const maanden = m.maanden.map(function (r) {
      const meta = zakMeta(kort, r.maand), eind = potLaatsteDag(r.maand);
      return { maand: r.maand, aantal: r.aantal, loopt_nog: m.vandaag <= eind, compleet: P.isCompleet({ vandaag: m.vandaag, eind: eind, laatstGezien: lg, nieuwstePost: m.nieuwste_post }),
        eerste: r.maand === m.eerste_maand, gemaakt: meta ? { op: meta.gemaakt, aantal: meta.aantal, begin: meta.begin, eind: meta.eind, bij: meta.bij, af: meta.af,
          sha_mt940: meta.sha_mt940, vervangen_op: meta.vervangen_op || null } : null };
    });
    let ontvanger = false;
    try { const x = archiefOpen(); ontvanger = !!x.A.metaLees(x.a, 'pot_afschrift_ontvanger'); } catch (e) { ontvanger = false; }
    return { ok: true, kort: kort, naam: m.naam, eerste_maand: m.eerste_maand, laatst_gelezen: lg, saldo: m.saldo, ontvanger_gezet: ontvanger, maanden: maanden.reverse(),
      _box: m.saldo.bron === 'sluit_niet' ? zakBox(z, kort, null, m.saldo.reden) : undefined };
  },
  async 'zak-afschrift'(a) {
    const kort = zakKort(a), maand = String(a.opt.maand || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(maand)) throw new Weigering('maand als JJJJ-MM');
    const P = require(path.join(__dirname, 'pot-afschrift.js')), z = zakOpen(), s = standLees();
    require(path.join(__dirname, 'facturen-aanhef.js')).zetLezer(function () {   // wv4103: zelfde aanhef/slot aan André als bij de POT
      return String(require(path.join(__dirname, 'vault-veilig.js')).lees(path.join(process.env.VAULT_DIR || '/opt/data/AI_SecondBrain', '00_Systeem', 'Mailstem - correcties van David.md'), 'utf8', { max: 262144 }) || '');
    });
    let inv;
    try { inv = z.A.zakAfschriftInvoer(z.a, kort, maand); }
    catch (e) { if (e.sluitNiet) return { ok: false, maand: maand, reden: e.message, geweigerd: true, _box: zakBox(z, kort, maand, e.message) }; throw new Weigering(kort + ': ' + e.message); }
    inv.laatstGezien = potOpgehaald(s, inv.rek);
    const vorig = zakMeta(kort, potMaandPlus(maand, -1)), oud = zakMeta(kort, maand);
    inv.vorigEind = vorig ? vorig.eind_centen : null;
    inv.gemaakt = oud && oud.gemaakt ? oud.gemaakt : new Date().toISOString();
    let r = P.maakAfschrift(inv);
    if (!r.ok) return { ok: false, maand: maand, reden: r.reden, geweigerd: true };
    let veranderd = false, pdfVeranderd = false;
    if (oud && (oud.sha_mt940 !== r.sha256.mt940 || oud.sha_pdf !== r.sha256.pdf)) {
      veranderd = oud.sha_mt940 !== r.sha256.mt940; pdfVeranderd = !veranderd;
      inv.gemaakt = new Date().toISOString();
      r = P.maakAfschrift(inv);
      if (!r.ok) return { ok: false, maand: maand, reden: r.reden, geweigerd: true };
    }
    const dir = zakMap(kort, maand);
    const pm = path.join(dir, r.bestandsnamen.mt940), pp = path.join(dir, r.bestandsnamen.pdf);
    const schrijf = function (pad, inhoud) { const t = pad + '.' + process.pid + '.tmp'; fs.writeFileSync(t, inhoud, { mode: 0o600 }); fs.renameSync(t, pad); };
    const zelfde = function (pad, sha) { try { return crypto.createHash('sha256').update(fs.readFileSync(pad)).digest('hex') === sha; } catch (e) { return false; } };
    if (!zelfde(pm, r.sha256.mt940)) schrijf(pm, Buffer.from(r.mt940, 'latin1'));
    if (!zelfde(pp, r.sha256.pdf)) schrijf(pp, r.pdf);
    const t = r.telling;
    const meta = { maand: maand, kort: kort, gemaakt: inv.gemaakt, aantal: t.aantal, eind_centen: t.eind, begin: t.begin / 100, eind: t.eind / 100, bij: t.bij / 100, af: t.af / 100,
      sha_mt940: r.sha256.mt940, sha_pdf: r.sha256.pdf, bestanden: { mt940: r.bestandsnamen.mt940, pdf: r.bestandsnamen.pdf }, controle: inv.controle.bron + (inv.controle.sluit ? ' sluit' : ''),
      vervangen_op: veranderd ? inv.gemaakt : (oud && oud.vervangen_op) || null, vorige_sha_mt940: veranderd ? oud.sha_mt940 : (oud && oud.vorige_sha_mt940) || null };
    schrijf(path.join(dir, 'meta.json'), JSON.stringify(meta));
    zakOpruimen(kort);
    let ontvanger = null;
    try { const x = archiefOpen(); ontvanger = x.A.metaLees(x.a, 'pot_afschrift_ontvanger') || null; } catch (e) { ontvanger = null; }
    return { ok: true, kort: kort, maand: maand, nieuw: !oud, veranderd: veranderd, pdf_veranderd: pdfVeranderd, gemaakt: meta.gemaakt, aantal: meta.aantal, begin: meta.begin, eind: meta.eind,
      bij: meta.bij, af: meta.af, sha256: r.sha256,
      bestanden: [{ soort: 'mt940', naam: r.bestandsnamen.mt940, grootte: Buffer.byteLength(r.mt940, 'latin1') }, { soort: 'pdf', naam: r.bestandsnamen.pdf, grootte: r.pdf.length }],
      mail: P.mailConcept(maand, t, { profiel: inv.profiel }), mail_correctie: P.mailConcept(maand, t, { correctie: true, profiel: inv.profiel }), ontvanger: ontvanger };
  },
  // wv815: POT-posten voor Davids datahub (server.js potDatahubRonde na de bank-ronde); alleen de pod (BANK_LOKAAL), niet via /smal/bank.
  // Uitvoer naar de pod (geheugen), nooit naar een sessie of log: de pod schrijft ze met parameters in D1 `fin`.
  async 'pot-datahub-invoer'(a) {
    if (a.opt.van != null && !isDatum(a.opt.van)) throw new Weigering('--van als JJJJ-MM-DD');
    // wv2762: met een IBAN op stdin (KM of SLOEL, uit D1 bankrekening) de zakelijke database (business-koppeling); zonder: de POT-rekening
    if (geheim.iban !== undefined) {
      const z = zakOpen();
      let inv;
      try { inv = z.A.zakDatahubInvoer(z.a, geheim.iban, a.opt.van || null); } catch (e) { throw new Weigering('zakelijke rekening: ' + e.message); }
      let opgehaald = null;
      try { const s = standLees(); const o = s && s.opgehaald && s.opgehaald[inv.rek]; opgehaald = o && typeof o.transacties === 'string' ? o.transacties : null; } catch (e) { opgehaald = null; }
      delete inv.rek;
      return Object.assign({ ok: true, opgehaald: opgehaald }, inv);
    }
    const x = archiefKlaar();
    let inv;
    try { inv = x.A.potDatahubInvoer(x.a, a.opt.van || null); } catch (e) { throw new Weigering('POT-rekening: ' + e.message); }
    // wv2762: wanneer de bank-ronde de POT-rekening het laatst ophaalde (de laatste post kan dagen ouder zijn: geen beweging)
    let opgehaald = null;
    try { const s = standLees(), rk = Array.from(x.A.potRekeningen(x.a))[0]; const o = s && s.opgehaald && rk && s.opgehaald[rk]; opgehaald = o && typeof o.transacties === 'string' ? o.transacties : null; } catch (e) { opgehaald = null; }
    return Object.assign({ ok: true, opgehaald: opgehaald }, inv);
  },
  // wv787: ontvanger van de POT-afschriften (André, Acta). Alleen machinekamer via de CLI (stdin {adres}); niet in code of vault.
  async 'pot-ontvanger'() {
    const x = archiefKlaar();
    if (geheim.adres !== undefined) {
      const ad = String(geheim.adres || '').trim().toLowerCase();
      if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,120}\.[a-z]{2,}$/.test(ad)) throw new Weigering('geen geldig mailadres');
      x.A.metaZet(x.a, 'pot_afschrift_ontvanger', ad);
    }
    const ad = x.A.metaLees(x.a, 'pot_afschrift_ontvanger');
    return { ok: true, gezet: !!ad, domein: ad ? ad.split('@')[1] : null };
  },
  // wv786: zakelijke IBAN's (alleen POT). Alleen machinekamer, alleen via de CLI (stdin {ibans: {IBAN: 'POT'}}), niet via /smal/bank;
  // de IBAN staat alleen in het archief (meta), nooit in de code of de uitvoer. Daarna gelijk de rekeningen en de indeling bijwerken.
  async zakelijk() {
    const x = archiefKlaar();
    const r = x.A.zakelijkZet(x.a, geheim.ibans);
    const zak = x.A.zakelijkeIbans(x.a);
    // een al gekoppelde zakelijke rekening zonder label krijgt het label POT (Fable wv786 #6)
    await metSlot(async function () {
      const s = standLees();
      let gezet = 0;
      Object.keys(s.rekeningen).forEach(function (h) { const q = s.rekeningen[h], e = q.iban && zak[String(q.iban).replace(/\s+/g, '').toUpperCase()]; if (e && !q.label) { q.label = e; gezet++; } });
      if (gezet) standSchrijf(s);
      x.s = s;
    });
    x.A.rekeningenSync(x.a, prive(x.s.rekeningen));
    const v = x.A.verrijk(x.a);
    return Object.assign({ ok: true, pot_rekeningen: x.A.potRekeningen(x.a).size, posten_bijgewerkt: v.gewijzigd }, r);
  },
  async verrijk() { const x = archiefKlaar(); return Object.assign({ ok: true }, x.A.verrijk(x.a)); },
  async corrigeer(a) {
    const x = archiefKlaar(), o = a.opt, v = {};
    ['categorie', 'subcategorie', 'eigenaar', 'type'].forEach(function (k) { if (o[k] != null) v[k] = String(o[k]); });
    if (o.regel != null) v.regel = !/^(nee|false|0)$/i.test(String(o.regel));
    if (o.rekening) { if (o.nr) throw new Weigering('nr of rekening, niet allebei'); v.rek = rekeningVan(x.s, o.rekening, true).hash; if (o.door === 'machinekamer') v.door = 'machinekamer'; }
    else v.nr = o.nr;
    try { return x.A.corrigeer(x.a, v); } catch (e) { throw new Weigering(e.message); }
  },
  // wv2292: eigen naam, "van wie" en labels van één rekening, vanuit Saldi in de App (POST /app/financien/rekening). Alleen het archief;
  // stdin {rekening: {id, naam?, van_wie?, labels?}} met het kenmerk uit blok saldi (niet de rek-sleutel). Niets naar de bank.
  async 'app-rekening'() {
    const x = archiefKlaar(), q = geheim.rekening;
    if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Weigering('rekening ontbreekt');
    const rek = x.A.rekVanId(x.a, q.id);
    if (!rek) throw new Weigering('onbekende rekening');
    const o = { rek: rek };
    ['naam', 'van_wie', 'labels'].forEach(function (k) { if (Object.hasOwn(q, k)) o[k] = q[k]; });
    try { return Object.assign({ id: q.id }, x.A.rekeningWeergave(x.a, o)); } catch (e) { throw new Weigering(e.message); }
  },
  // wv2596 (Financiën 8+): de boekingen achter een getal van het overzicht (filter uit dat overzicht) en Davids keuze van de stroom per
  // tegenpartij; alleen voor POST /app/financien/boekingen en /app/financien/stroom (financien-overzicht.js)
  async 'app-boekingen'() {
    const x = archiefKlaar(), q = geheim.boekingen;
    if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Weigering('filter ontbreekt');
    try { return Object.assign({ ok: true }, require(path.join(__dirname, 'financien-overzicht.js')).boekingenLijst(x.A, x.a, { filter: q, vault: process.env.VAULT_DIR || '/opt/data/AI_SecondBrain' })); }
    catch (e) { throw new Weigering(e.message); }
  },
  async 'app-stroom'() {
    const x = archiefKlaar(), q = geheim.stroom;
    if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Weigering('keuze ontbreekt');
    try { return Object.assign({ ok: true }, require(path.join(__dirname, 'financien-overzicht.js')).stroomZet(x.A, x.a, { id: q.id, stroom: q.stroom, subsoort: q.subsoort })); }
    catch (e) { throw new Weigering(e.message); }
  },
  // wv2715 (idee 3 uit Sure): kosten per reis. De reizen (id, titel, van, tot uit reizen.js) geeft server.js mee, nooit een pad. Lezen
  // (app-reizen) berekent de voorstellen; app-reislabel bewaart alleen Davids tik in de tabel reis_label (financien-reis.js).
  async 'app-reizen'() {
    const x = archiefKlaar(), q = geheim.reizen;
    if (!q || typeof q !== 'object' || Array.isArray(q) || !Array.isArray(q.lijst)) throw new Weigering('reizen ontbreken');
    if (q.reis != null && !/^[0-9a-f]{12}$/.test(String(q.reis))) throw new Weigering('onbekende reis');
    try { return require(path.join(__dirname, 'financien-reis.js')).reizenOverzicht(x.A, x.a, { reizen: q.lijst, reis: q.reis == null ? null : String(q.reis), nu: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) }); }
    catch (e) { throw new Weigering(e.message); }
  },
  async 'app-reislabel'() {
    const x = archiefKlaar(), q = geheim.reislabel;
    if (!q || typeof q !== 'object' || Array.isArray(q) || !Array.isArray(q.lijst)) throw new Weigering('keuze ontbreekt');
    try { return Object.assign({ ok: true }, require(path.join(__dirname, 'financien-reis.js')).labelZet(x.A, x.a, { reizen: q.lijst, reis: String(q.reis || ''), nr: q.nr, keuze: q.keuze })); }
    catch (e) { throw new Weigering(e.message); }
  },
  // wv2716 (idee 1 uit Sure): vermogensverloop per maand sinds 2016 (financien-vermogen.js); alleen lezen: archief, bewaarde standen, vault
  async 'app-vermogen'() {
    const x = archiefKlaar();
    let saldi = null; try { saldi = db().prepare('SELECT rek, json, opgehaald FROM saldo').all(); } catch (e) { saldi = null; }
    try { return require(path.join(__dirname, 'financien-vermogen.js')).verloop(x.A, x.a, { nu: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), saldiRijen: saldi || [],
      vault: process.env.VAULT_DIR || '/opt/data/AI_SecondBrain', beleggen: geheim.beleggen || null }); }   // wv3757: + Beleggen (van server.js)
    catch (e) { throw new Weigering(e.message); }
  },
  // wv2717 (idee 6 uit Sure): zelf corrigeren in de App. stdin {corrigeer: {actie: 'zet'|'terug'|'naam'|'lijst', …}}; alles via
  // financien-corrigeer.js (grenzen van de App) op bank-archief.js corrigeer/herstel/regelUit en de tabel tegen_naam. Niets naar de bank.
  async 'app-corrigeer'() {
    const x = archiefKlaar(), q = geheim.corrigeer;
    if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Weigering('keuze ontbreekt');
    const C = require(path.join(__dirname, 'financien-corrigeer.js'));
    try {
      if (q.actie === 'zet') return Object.assign({ ok: true }, C.corrigeerApp(x.A, x.a, { nr: q.nr, categorie: q.categorie, eigenaar: q.eigenaar, altijd: q.altijd }));
      if (q.actie === 'terug') return Object.assign({ ok: true }, C.herstelApp(x.A, x.a, q.regel != null ? { regel: q.regel } : { nr: q.nr }));
      if (q.actie === 'naam') return Object.assign({ ok: true }, C.naamZet(x.A, x.a, { id: q.id, naam: q.naam }));
      if (q.actie === 'lijst') return Object.assign({ ok: true }, C.regelsLijst(x.A, x.a));
    } catch (e) { throw new Weigering(e.message); }
    throw new Weigering('onbekende actie');
  },
  // wv2292: de gezinsleden die in Saldi als "van wie" te kiezen zijn. Alleen machinekamer, alleen via de CLI (stdin {kinderen: [...]}),
  // niet via /smal/bank of de App; de namen staan alleen in het archief (meta), nooit in de code.
  async gezin() {
    const x = archiefKlaar();
    if (!Array.isArray(geheim.kinderen)) return { ok: true, kinderen: x.A.vanWieKinderen(x.a).length };
    try { return Object.assign({ ok: true }, x.A.vanWieKinderenZet(x.a, geheim.kinderen)); } catch (e) { throw new Weigering(e.message); }
  },
  async 'verrijk-open'(a) { const x = archiefKlaar(); return Object.assign({ ok: true }, x.A.aiOpen(x.a, parseInt(a.opt.max, 10) || 60)); },
  async 'verrijk-zet'() {
    const x = archiefKlaar();
    if (!Array.isArray(geheim.resultaten)) throw new Weigering('resultaten ontbreken');
    return Object.assign({ ok: true }, x.A.aiZet(x.a, geheim.resultaten, geheim.model, geheim.gestuurd));
  },
  // Extra namen die niet naar het taalmodel mogen (meisjesnaam, kinderen). Alleen machinekamer, alleen via de CLI (stdin {namen: [...]}),
  // niet via /smal/bank; de namen staan alleen in het archief (meta), nooit in de code of de uitvoer.
  async masker() {
    const x = archiefKlaar();
    if (!Array.isArray(geheim.namen)) throw new Weigering('stdin {namen: [...]} ontbreekt');
    return Object.assign({ ok: true }, x.A.maskerZet(x.a, geheim.namen));
  },

  async label(a) {
    const nieuw = String(a.pos.slice(1).join(' ') || '').trim();
    if (!nieuw || nieuw.length > 40 || /[^\p{L}\p{N} .\-_]/u.test(nieuw)) throw new Weigering('label: 1-40 tekens, letters, cijfers, spatie, punt, streep');
    return metSlot(async function () {
      const s = standLees(), rek = rekeningVan(s, a.pos[0]);
      s.rekeningen[rek.hash].label = nieuw;
      standSchrijf(s);
      return { ok: true, rekening: rek.hash.slice(0, 12), label: nieuw };
    });
  },

  async ontkoppel(a) {
    const id = a.pos[0];
    return metSlot(async function () {
      const s = standLees(), ss = s.sessies[id];
      if (!ss) throw new Weigering('onbekende sessie');
      let bank = 'ingetrokken';
      try { await api('DELETE', '/sessions/' + encodeURIComponent(id)); }
      catch (e) { if (!(e instanceof BankFout) || [404, 410].indexOf(e.status) < 0) throw e; bank = 'was al weg (HTTP ' + e.status + ')'; }
      const weg = [];
      ss.rekeningen.forEach(function (h) {
        if (s.rekeningen[h] && s.rekeningen[h].sessie === id) {
          weg.push(h);
          db().prepare('DELETE FROM tx WHERE rek = ?').run(h); db().prepare('DELETE FROM saldo WHERE rek = ?').run(h);
          delete s.rekeningen[h]; delete s.opgehaald[h];
        }
      });
      delete s.sessies[id];
      standSchrijf(s);
      // wv687: het archief blijft (rekening krijgt status ontkoppeld); wissen alleen op Davids uitdrukkelijke woord, met de hand
      archiefVeilig('ontkoppel', function (A, x) { A.markeerOntkoppeld(x, weg); A.rekeningenSync(x, prive(s.rekeningen)); });
      return { ok: true, sessie: id, bank: bank, gewist: true, archief: 'bewaard (rekening op ontkoppeld)' };
    });
  },
};

// ── wv787: POT-afschriften op schijf ────────────────────────────────────────
const POT_AFSCHRIFT_DIR = path.join(BANK_DIR, 'pot-afschriften');
const POT_BEWAAR_MAANDEN = 24;
function potMaandPlus(m, n) { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); }
function potLaatsteDag(m) { return new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10); }
function potPlusDagen(d, n) { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
function potMap(maand) {
  fs.mkdirSync(POT_AFSCHRIFT_DIR, { recursive: true, mode: 0o700 });
  const d = path.join(POT_AFSCHRIFT_DIR, maand);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(POT_AFSCHRIFT_DIR, 0o700); fs.chmodSync(d, 0o700); } catch (e) {}
  return d;
}
function potMeta(maand) {
  if (!/^\d{4}-\d{2}$/.test(String(maand || ''))) return null;
  try { const m = JSON.parse(fs.readFileSync(path.join(POT_AFSCHRIFT_DIR, maand, 'meta.json'), 'utf8')); return m && m.maand === maand ? m : null; } catch (e) { return null; }
}
// wv4144: een maand alleen uitrekenen (niets schrijven). gemaakt = het tijdstip van het gemaakte afschrift (dan dezelfde sha), anders vast.
function potRekenAlleen(P, x, maand) {
  let inv;
  try { inv = x.A.potAfschriftInvoer(x.a, maand); } catch (e) { return { ok: false, reden: 'POT-rekening: ' + e.message }; }
  inv.laatstGezien = potOpgehaald(x.s, inv.rek);
  potBewijsZet(P, inv);   // wv4157 (2C93)
  const vorig = potMeta(potMaandPlus(maand, -1)), oud = potMeta(maand);
  inv.vorigEind = vorig ? vorig.eind_centen : null;
  inv.gemaakt = oud && oud.gemaakt ? oud.gemaakt : '2000-01-01T00:00:00.000Z';
  return P.maakAfschrift(inv);
}
// wv4144 (2C76 b): vergelijking met de vorige maand (die maand in geheugen, zonder de aansluitingseis met de maand dáárvoor); null als die
// maand niet te maken is (vóór de bankhistorie, keten sluit niet).
function potVergelijk(P, x, maand, r) {
  const vm = potMaandPlus(maand, -1);
  let inv;
  try { inv = x.A.potAfschriftInvoer(x.a, vm); } catch (e) { return null; }
  inv.laatstGezien = potOpgehaald(x.s, inv.rek); inv.vorigEind = null; inv.gemaakt = '2000-01-01T00:00:00.000Z';
  const t = P.maakAfschrift(inv);
  try { return t.ok ? P.vergelijk({ maand: maand, telling: r.telling, regels: r.regels }, { maand: vm, telling: t.telling, regels: t.regels }) : null; } catch (e) { return null; }
}
// wv4157 (2C93): het bewijs dat de pod via stdin meegaf (geheim.bewijs: facturen, loon, praktijk, stand; alleen lezen verzameld) aan de
// posten van de maand koppelen. Ontbreekt het of is het onbruikbaar, dan het afschrift zoals voorheen (bewijs is extra, nooit een weigering).
function potBewijsZet(P, inv) {
  const b = geheim && geheim.bewijs && typeof geheim.bewijs === 'object' ? geheim.bewijs : null;
  if (!b || (b.maand != null && b.maand !== inv.maand)) return;
  try {
    inv.stukken = P.koppelBewijs(inv.posten, b, inv.rekening.iban);
    const l = b.loon && Array.isArray(b.loon.regels) && b.loon.regels.length && typeof b.loon.label === 'string' ? b.loon : null;
    if (l) inv.loon = { label: l.label, aantal: l.regels.length, som: l.regels.reduce(function (a, r) { return a + (Number.isInteger(r && r.centen) ? r.centen : 0); }, 0) };
    if (b.stand) inv.stand = b.stand;
  } catch (e) { delete inv.stukken; delete inv.loon; delete inv.stand; }
}
function potOpgehaald(s, rek) { const o = s && s.opgehaald && rek ? s.opgehaald[rek] : null; return o && typeof o.transacties === 'string' ? o.transacties : null; }
function potOpruimen() {
  const grens = potMaandPlus(new Date().toISOString().slice(0, 7), -POT_BEWAAR_MAANDEN);
  let l = [];
  try { l = fs.readdirSync(POT_AFSCHRIFT_DIR); } catch (e) { return; }
  l.filter(function (m) { return /^\d{4}-\d{2}$/.test(m) && m < grens; }).forEach(function (m) { try { fs.rmSync(path.join(POT_AFSCHRIFT_DIR, m), { recursive: true, force: true }); } catch (e) {} });
}

// ── wv4831: SLOEL/KM-afschriften op schijf: BANK_DIR/zak-afschriften/<KORT>/<maand>/ (700/600), meta.json per maand; 24 maanden bewaard ──
const ZAK_AFSCHRIFT_DIR = path.join(BANK_DIR, 'zak-afschriften');
function zakKort(a) { const k = String(a.opt.rek || ''); if (!/^[A-Z]{2,8}$/.test(k) || k === 'POT') throw new Weigering('--rek als SLOEL of KM'); return k; }
function zakDag(iso) { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }) : null; }
function zakMap(kort, maand) {
  const d = path.join(ZAK_AFSCHRIFT_DIR, kort, maand);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  [ZAK_AFSCHRIFT_DIR, path.join(ZAK_AFSCHRIFT_DIR, kort), d].forEach(function (x) { try { fs.chmodSync(x, 0o700); } catch (e) {} });
  return d;
}
function zakMeta(kort, maand) {
  if (!/^\d{4}-\d{2}$/.test(String(maand || ''))) return null;
  try { const m = JSON.parse(fs.readFileSync(path.join(ZAK_AFSCHRIFT_DIR, kort, maand, 'meta.json'), 'utf8')); return m && m.maand === maand && m.kort === kort ? m : null; } catch (e) { return null; }
}
function zakOpruimen(kort) {
  const grens = potMaandPlus(new Date().toISOString().slice(0, 7), -POT_BEWAAR_MAANDEN);
  let l = [];
  try { l = fs.readdirSync(path.join(ZAK_AFSCHRIFT_DIR, kort)); } catch (e) { return; }
  l.filter(function (m) { return /^\d{4}-\d{2}$/.test(m) && m < grens; }).forEach(function (m) { try { fs.rmSync(path.join(ZAK_AFSCHRIFT_DIR, kort, m), { recursive: true, force: true }); } catch (e) {} });
}
// Box-rij als de kruiscontrole niet sluit: hooguit één per rekening per dag (meta in zakelijk.sqlite); geen bedragen of IBAN in de rij.
function zakBox(z, kort, maand, tekst) {
  const sl = 'zak_afschrift_box_' + kort, d = zakDag(new Date().toISOString());
  try { if (z.A.metaLees(z.a, sl) === d) return undefined; z.A.metaZet(z.a, sl, d); } catch (e) { return undefined; }
  return { bron: 'zak-afschrift', kort: kort, maand: maand || null, tekst: String(tekst || '').replace(/-?\d+\.\d{2}/g, '#').slice(0, 200) };
}

// ── start ─────────────────────────────────────────────────────────────────
async function hoofd() {
  const opdracht = process.argv[2];
  if (!opdracht || !Object.hasOwn(opdrachten, opdracht)) uit({ ok: false, fout: 'gebruik: ' + Object.keys(opdrachten).join(' | ') }, 2);
  // Enable Banking-sleutel alleen verplicht voor opdrachten die alleen Enable Banking raken; saldo/transacties/toestemming
  // werken per rekening door (bunq zonder EB-sleutel en andersom).
  const alleenEb = ['applicatie', 'banken', 'koppel-start', 'koppel-af', 'ontkoppel'];
  let invoer = '';
  if (!process.stdin.isTTY) { for await (const c of process.stdin) { invoer += c; if (invoer.length > 64 * 1024) break; } }
  try { geheim = invoer.trim() ? JSON.parse(invoer) : {}; } catch (e) { uit({ ok: false, fout: 'stdin is geen JSON' }, 2); }
  if ((alleenEb.indexOf(opdracht) >= 0 || (opdracht === 'historie' && process.argv[3] !== 'bunq')) && (!geheim.sleutel || !geheim.app_id)) uit({ ok: false, fout: 'sleutel of applicatie-id ontbreekt (kluis: enablebanking_app_key, enablebanking_app_id)' }, 1);
  try {
    const r = await opdrachten[opdracht](args(process.argv.slice(3)));
    const code = r && r._exit; if (r) delete r._exit;
    uit(r, code || 0);
  } catch (e) {
    if (e instanceof Weigering) uit({ ok: false, fout: e.message }, 0);
    if (e instanceof BankFout) uit({ ok: false, fout: 'Enable Banking HTTP ' + e.status, detail: e.tekst }, 1);
    uit({ ok: false, fout: 'interne fout: ' + String(e && e.message || e).slice(0, 200) }, 1);
  }
}
if (require.main === module) hoofd();
module.exports = { pemHerstel: pemHerstel, eenvoudig: eenvoudig, saldiEenvoudig: saldiEenvoudig };
