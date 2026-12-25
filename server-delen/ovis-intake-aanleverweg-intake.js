'use strict';
// server-delen/ovis-intake-aanleverweg-intake.js — uit server.js geknipt (regels 22950–23133 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { ONDERHOUD_LOCK, VAULT, VV, appSbRpc, appStaat, fs, logError, onderhoud, ovisAms, ovisBoxRij, path, reqPath, rolPrimair, schrijfLog, serverPad, serverProefDeel, spawn } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): intakeLiveBron, intakeRouterHaal, intakeRouterInfo, intakeRouterStand, nu, pdfSdk, pdfSleutel
// ── OVIS Intake: de aanleverweg /intake/* (wv1282, bouwstap A, 25-10-2026) ──
// Ontwerp + Fable-review vooraf: vault "01_Ontwikkeling/OVIS Intake - aanleverprotocol (ontwerp 25-10-2026).md". Logica, sloten en waarom in
// intake-ingang.js; profielen in intake/profielen/; marker = intake/patientpoort.js (patientpoort-2.0, telstand tenzij INTAKE_DIR/marker.json
// iets anders zegt). Hier alleen de koppeling: de route (vóór handleRequest; de pod-credential van /run werkt hier niet: alleen Bearer-
// sleutels uit INTAKE_DIR/sleutels.json, en die werken nergens anders), pdftotext voor de marker, de ronde elke 5 min (onvolledig na
// een uur, herhaalronde, bewaartermijn) en één dagtelling in de box (alleen als er iets binnenkwam of openstaat). Ontbreekt
// intake-ingang.js in de release (terugrol), dan 404 op /intake/* en intake.aan=false in /health.
const INTAKE_DIR = serverPad('intake', process.env.INTAKE_DIR, '/opt/data/intake', serverProefDeel('intake'));
function intakeStuur(res, status, obj, kop) {
  const h = Object.assign({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, kop || {});
  let body;
  if (Buffer.isBuffer(obj) || typeof obj === 'string') { body = obj; if (!h['Content-Type']) h['Content-Type'] = 'application/octet-stream'; }
  else { body = JSON.stringify(obj); h['Content-Type'] = 'application/json'; }
  try { res.writeHead(status, h); res.end(body); } catch (e) { logError('intake-stuur', e); }
}
function intakePdfTekst(pad) {
  return new Promise(function (klaar) {
    let k, uit = '', af = false;
    const eind = function (t) { if (!af) { af = true; klaar(t); } };
    try { k = spawn('pdftotext', ['-q', '-l', '40', '-enc', 'UTF-8', pad, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return eind(null); }
    const tm = setTimeout(function () { try { k.kill('SIGKILL'); } catch (e) {} eind(null); }, 30000);
    k.stdout.setEncoding('utf8');
    k.stdout.on('data', function (c) { if (uit.length < 2e6) uit += c; });
    k.on('error', function () { clearTimeout(tm); eind(null); });
    k.on('close', function (code) { clearTimeout(tm); eind(code === 0 ? uit : null); });
  });
}
const intake = (function () {
  const p = path.join(__dirname, 'intake-ingang.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({ dir: INTAKE_DIR, vault: VAULT, profielenDir: path.join(__dirname, 'intake', 'profielen'),
      filterPad: fs.existsSync(path.join(__dirname, 'bisync-filter.txt')) ? path.join(__dirname, 'bisync-filter.txt') : '/app/bisync-filter.txt',   // release: het filter van het image (wv813)
      primair: function () { return rolPrimair(); }, vv: VV(), stuur: intakeStuur,
      fout: logError, pdftekst: intakePdfTekst, nachtgrendel: function () { return ovisAms().uur === 1; }, meld: intakeMeldHangers,
      vrijeBytes: function (d) { try { const st = fs.statfsSync(d); return st.bavail * st.bsize; } catch (e) { return null; } },
      marker: require(path.join(__dirname, 'intake', 'patientpoort.js')),
      // wv1832 (SB2 fase 3a): R1 onderhoudsstand van de vault; spiegel naar secondbrain via public.sb2_intake_registreer (schakelaar intake/spiegel.json)
      onderhoudAan: function () { return onderhoud.stand().aan === true; },
      sbRpc: function (fn, body) { return appSbRpc(fn, body, 60000); },
      versie: function () { return process.env.RELEASE_SHA || process.env.IMAGE_SHA || ''; },
      // wv1916: live bron (router.json live) → de router schrijft de vault, deze laag antwoordt vault "router"
      liveBron: function (b) { return S.intakeLiveBron(b); },
      // wv1964 (SB2 fase 6d): poort bij binnenkomst weigerde inhoud met een tombstone → één box-rij per dag (alleen bron en sha-begin, nooit inhoud)
      meldTombstone: function (x) { intakeMeldTombstone(x); } });
  } catch (e) { logError('intake', e); return null; }
})();
function intakeIsPad(req) { const p = reqPath(req); return p === '/intake' || p.indexOf('/intake/') === 0; }
function intakeMeldTombstone(x) {
  const t = ovisAms(), stempel = path.join(INTAKE_DIR, 'tombstone-gemeld');
  let laatst = '';
  try { laatst = fs.readFileSync(stempel, 'utf8').trim(); } catch (e) {}
  if (laatst === t.datum) return;
  try { fs.writeFileSync(stempel, t.datum, { mode: 0o600 }); } catch (e) { logError('intake-tombstone', e); return; }
  ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Intake weigerde verwijderde inhoud (tombstone) (automatisch, wv1964)\n- status: open\n- van: pod:intake\n' +
    '- wat ik zag: ' + String(x && x.bron || '?').slice(0, 40) + (x && x.sha && x.sha.length ? ', sha ' + x.sha.join(', ') + '…' : '') + (x && x.stuk_id ? ', zelfde bron als verwijderd stuk ' + x.stuk_id : '') +
    ' — niet opgeslagen. Hooguit één rij per dag; meer in intake.sqlite › spoor (soort tombstone_geweigerd).\n' +
    '- voorstel: niets als dit een herhaalde aanlevering is; kwam het terug uit een teruggezette kopie, dan herstelproef/handhaven nalopen.\n');
}
// wv1869 (SB2 fase 3b): publicatieservice — bronnotities in <entiteit>/Bronnen/ en het gegenereerde blok in _register.md via
// secondbrain.outbox_publication (public.sb2_publicatie_*, sb2_outbox_*); logica en waarom in intake-publicatie.js. Eén ronde per nacht als
// nachtketen-stap intake-publicatie. Schakelaar intake/publicatie.json {"aan": true, "entiteiten": ["TG"]} (uit of weg = niets).
function intakePublicatieStand() {
  try {
    const st = fs.lstatSync(path.join(INTAKE_DIR, 'publicatie.json'));
    if (!st.isFile()) return null;
    const j = JSON.parse(fs.readFileSync(path.join(INTAKE_DIR, 'publicatie.json'), 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch (e) { return null; }
}
const intakePublicatie = (function () {
  const p = path.join(__dirname, 'intake-publicatie.js');
  if (!intake || !intake._db || !fs.existsSync(p)) return null;
  try {
    return require(p).maak({ db: intake._db, vault: VAULT, vv: VV(), schakelaar: intakePublicatieStand,
      rpc: function (fn, body) { return appSbRpc(fn, body, 30000); },
      // onderhoudsstand, nachtgrendel (01:xx) of de vault-grendel bezet (bisync, vault-tar, OVIS-nacht): wachten; vóór elk stuk getoetst
      pauze: function () {
        try { if (onderhoud.stand().aan === true || ovisAms().uur === 1) return true; } catch (e) { return true; }
        try { return require('child_process').spawnSync('flock', ['-n', ONDERHOUD_LOCK, 'true'], { timeout: 2000 }).status !== 0; } catch (e) { return true; }
      },
      versie: function () { return process.env.RELEASE_SHA || process.env.IMAGE_SHA || ''; },
      staatBestand: path.join(INTAKE_DIR, 'publicatie-stand.json'), slot: path.join(INTAKE_DIR, 'publicatie.lock'),
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: logError,
      meld: function (t) { ovisBoxRij('\n## [log] ' + ovisAms().klok + ' — ' + t + ' (automatisch, wv1869)\n- status: open\n- van: pod (intake-publicatie)\n' +
        '- gevolg als er niets gebeurt: de bronnotitie of het register op die plek wordt niet meer bijgewerkt.\n' +
        '- voorstel: verschil nakijken (outbox_publication + besluit handmatige_wijziging); vrijgeven met mk-scripts/wv1869/vrijgeven.py.\n'); } });
  } catch (e) { logError('intake-publicatie', e); return null; }
})();
function intakePublicatieInfo() {
  const s = intakePublicatieStand();
  if (!intakePublicatie) return { aan: !!(s && s.aan === true), module: false };
  const l = intakePublicatie.laatste();
  return { aan: !!(s && s.aan === true), entiteiten: s && Array.isArray(s.entiteiten) ? s.entiteiten.slice(0, 12) : [],
    laatste: l ? { op: l.op, in_scope: l.in_scope, geschreven: l.geschreven, gelijk: l.gelijk, afgerond: l.afgerond, geblokkeerd: l.geblokkeerd, fout: l.fout, per_entiteit: l.per_entiteit } : null };
}
// wv1945 (SB2 fase 3c): voorstelservice met citaatcontrole + sweep Tolgaarde — per live verwerkt mailstuk naar Tolgaarde voorstellen met een
// letterlijk citaat (secondbrain.claim + claim_evidence via public.sb2_voorstel_*), daarna per dossierpagina het blok "Nieuwe feiten uit bronnen"
// via dezelfde outbox als 3b; logica en waarom in intake-voorstel.js. Eén ronde per nacht als nachtketen-stap intake-voorstel (na intake-publicatie).
// Model via de sleutel van de pdf-lezer (anthropic_api_key_pdf, kluis, nooit in env). Schakelaar intake/voorstel.json {"aan": true, "entiteiten": ["TG"]}.
function intakeVoorstelStand() {
  try {
    const f = path.join(INTAKE_DIR, 'voorstel.json');
    const st = fs.lstatSync(f);
    if (!st.isFile()) return null;
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch (e) { return null; }
}
function intakeRouterLive() {
  try { const j = JSON.parse(fs.readFileSync(path.join(INTAKE_DIR, 'router.json'), 'utf8')); return j && j.aan === true && j.live && typeof j.live === 'object' ? j.live : {}; } catch (e) { return {}; }
}
let intakeVoorstel = null, intakeVoorstelFout = false;
function intakeVoorstelMaak() {
  if (intakeVoorstel || intakeVoorstelFout) return intakeVoorstel;   // een mislukte lading logt één keer (review KAN 8)
  const p = path.join(__dirname, 'intake-voorstel.js');
  if (!intake || !intake._db || !fs.existsSync(p)) return null;
  try {
    intakeVoorstel = require(p).maak({ db: intake._db, blobDir: path.join(INTAKE_DIR, 'blob'), vault: VAULT, vv: VV(), schakelaar: intakeVoorstelStand,
      routerLive: intakeRouterLive, rpc: function (fn, body) { return appSbRpc(fn, body, 30000); },
      sleutel: S.pdfSleutel, sdk: S.pdfSdk, patientpoort: require(path.join(__dirname, 'intake', 'patientpoort.js')),
      kaartZet: async function (p2) { const r = await appSbRpc('mk_voor_jou_zet', { p: p2 }); appStaat.vjCache = null; if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet'); return r; },
      pauze: function () {
        try { if (onderhoud.stand().aan === true || ovisAms().uur === 1) return true; } catch (e) { return true; }
        try { return require('child_process').spawnSync('flock', ['-n', ONDERHOUD_LOCK, 'true'], { timeout: 2000 }).status !== 0; } catch (e) { return true; }
      },
      versie: function () { return process.env.RELEASE_SHA || process.env.IMAGE_SHA || ''; },
      staatBestand: path.join(INTAKE_DIR, 'voorstel-stand.json'), slot: path.join(INTAKE_DIR, 'voorstel.lock'),
      log: function (r) { schrijfLog(S.nu() + ' ' + r); }, fout: logError,
      meld: function (t) { ovisBoxRij('\n## [log] ' + ovisAms().klok + ' — ' + t + ' (automatisch, wv1945)\n- status: open\n- van: pod (intake-voorstel)\n' +
        '- gevolg als er niets gebeurt: het blok Nieuwe feiten uit bronnen op die pagina wordt niet meer bijgewerkt.\n' +
        '- voorstel: verschil nakijken (outbox_publication + besluit handmatige_wijziging); vrijgeven met mk-scripts/wv1869/vrijgeven.py.\n'); } });
    return intakeVoorstel;
  } catch (e) { intakeVoorstelFout = true; logError('intake-voorstel', e); return null; }
}
function intakeVoorstelInfo() {
  const s = intakeVoorstelStand();
  const m = intakeVoorstelMaak();
  if (!m) return { aan: !!(s && s.aan === true), module: false };
  const l = m.laatste();
  return { aan: !!(s && s.aan === true), entiteiten: s && Array.isArray(s.entiteiten) ? s.entiteiten.slice(0, 12) : [],
    laatste: l ? { op: l.op, kandidaten: l.kandidaten, al_gedaan: l.al_gedaan, naar_model: l.naar_model, aanroepen: l.aanroepen, goedgekeurd: l.goedgekeurd,
      claims_nieuw: l.claims_nieuw, paginas: l.paginas, geschreven: l.geschreven, geblokkeerd: l.geblokkeerd, model_fout: l.model_fout, fout: l.fout, usd: l.usd } : null };
}
function intakeInfo() { if (!intake) return { aan: false }; try { return Object.assign({ aan: true }, intake.info(), { router: S.intakeRouterInfo(), publicatie: intakePublicatieInfo(), voorstel: intakeVoorstelInfo() }); } catch (e) { return { aan: true, fout: true }; } }
// Dagtelling (ontwerp § 4.3/§ 5.2): één box-rij per dag over gisteren, stil als er niets binnenkwam en niets openstaat.
function intakeDagTelling() {
  const t = ovisAms();
  if (t.uur < 7) return;
  const stempel = path.join(INTAKE_DIR, 'telling-dag');
  let laatst = '';
  try { laatst = fs.readFileSync(stempel, 'utf8').trim(); } catch (e) {}
  if (laatst === t.datum) return;
  try { fs.writeFileSync(stempel, t.datum, { mode: 0o600 }); } catch (e) { logError('intake-telling', e); return; }
  try { intakeSpraakToets(t); } catch (e) { logError('intake-spraak', e); }
  // Nederlandse middernacht van vandaag in UTC (verschil klok Amsterdam − UTC, in minuten)
  const n = new Date(), ver = ((t.uur * 60 + t.min) - (n.getUTCHours() * 60 + n.getUTCMinutes()) + 1440 + 720) % 1440 - 720;
  const tot = new Date(t.datum + 'T00:00:00Z').getTime() - ver * 60000;
  const r = intake.telling(new Date(tot - 86400000).toISOString(), new Date(tot).toISOString());
  const bronnen = Object.keys(r.per_bron);
  const open = Object.keys(r.open);
  const regels = bronnen.map(function (b) { const x = r.per_bron[b]; return b + ': ' + Object.keys(x).filter(function (k) { return x[k]; }).map(function (k) { return k + ' ' + x[k]; }).join(', '); });
  // Stil (ontwerp § 4.3, grondwet 10): alleen een rij als er iets geweigerd, afwijkend, gemarkeerd of blijven liggen is; zorg = status open
  const zorg = open.length > 0 || bronnen.some(function (b) { return r.per_bron[b].geweigerd || r.per_bron[b].afwijkend; });
  const markers = bronnen.some(function (b) { return r.per_bron[b].marker_gemarkeerd || r.per_bron[b].marker_niet_te_lezen; });
  let rr = '';
  const ir = S.intakeRouterStand() ? S.intakeRouterHaal() : null;
  if (ir) { try { rr = ir.regel(ir.telling(new Date(tot - 86400000).toISOString(), new Date(tot).toISOString())); } catch (e) { logError('intake-router-telling', e); } }
  if (!zorg && !markers && !rr) return;
  ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Intake: dagtelling aanleveringen\n- status: ' + (zorg ? 'open' : 'afgehandeld') + '\n- van: pod:intake — bevinding_id intake-telling-' + t.datum +
    '\n- wat ik zag: ' + (regels.join('; ') || 'geen aanleveringen') + (open.length ? '; open: ' + open.map(function (k) { return k + ' ' + r.open[k]; }).join(', ') : '') + (rr ? '\n- ' + rr : '') +
    '\n- voorstel: niets bij alleen dubbel/0 geweigerd; anders stuk-id in intake.sqlite (tabel aanlevering) nalopen\n');
}
// wv5155: leverde een WhatsApp-run van het laatste etmaal spraakberichten aan en kreeg er geen één tekst, dan doet de uitschrijver het niet
// (model gestopt, sleutel, tegoed) terwijl de run groen is → één box-rij. Eén keer per dag, samen met de dagtelling; anders stil.
function intakeSpraakToets(t) {
  const stil = intake.spraak(new Date(Date.now() - 86400000).toISOString()).filter(function (r) { return r.spraak > 0 && r.zonder_tekst >= r.spraak; });
  if (!stil.length) return;
  ovisBoxRij('\n## [log] ' + t.klok + ' — WhatsApp-spraakberichten komen zonder tekst binnen (automatisch, wv5155)\n- status: open\n- van: pod:intake — bevinding_id intake-spraak-' + t.datum +
    '\n- wat ik zag: ' + stil.map(function (r) { return r.bron + ' run ' + r.run + ': ' + r.zonder_tekst + ' van ' + r.spraak + ' spraakberichten niet uitgeschreven'; }).join('; ') +
    '\n- gevolg als er niets gebeurt: wat er in spraakberichten gezegd wordt, komt niet in de Second Brain; de n8n-run blijft groen\n' +
    '- voorstel: knoop "Transcribeer spraak" in die run openen (n8n, workflows WhatsApp Nachtextractie en Gambia Weekextractie) en de foutmelding lezen; model gpt-transcribe bij OpenAI\n');
}
// Hangers (wv1303): stukken die > 1 u op 'wacht' staan of 'mislukt' zijn; de aanleverende workflow kreeg 202 en ziet dat niet. Eén rij met
// stuk-id, profiel, bron en status (nooit inhoud); intake-ingang.js zet ze pas op gemeld als deze functie true geeft.
let intakeMeldFoutDag = '';
function intakeMeldHangers(h) {
  const t = ovisAms(), TOON = 10;
  const stand = function (x) { return x.stuk_id + ' (' + x.profiel + ', ' + x.bron + ', ' + x.status + ', binnen ' + String(x.sinds || '').slice(0, 16).replace('T', ' ') + ' UTC' + (x.pogingen ? ', ' + x.pogingen + ' schrijfpogingen' : '') + ')'; };
  const ok = ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Intake: ' + h.length + (h.length === 1 ? ' stuk blijft' : ' stukken blijven') + ' hangen (vault niet geschreven)\n- status: open\n- van: pod:intake — bevinding_id intake-hangt-' + h[0].stuk_id +
    '\n- wat ik zag: ' + h.slice(0, TOON).map(stand).join('; ') + (h.length > TOON ? '; en ' + (h.length - TOON) + ' meer (in intake.sqlite: kolom gemeld met dezelfde tijd)' : '') +
    '\n- voorstel: oorzaak nalopen in het podlog (intake-schrijf) en /health intake (onderhoud, schijf, symlink); stuk in intake.sqlite (tabel stuk/overgang). wacht wordt elke 5 min opnieuw geprobeerd; mislukt niet meer: na herstel status wacht, pogingen 0 en gemeld leeg zetten\n') === true;
  if (!ok && intakeMeldFoutDag !== t.datum) { intakeMeldFoutDag = t.datum; logError('intake-meld', new Error('box-rij over ' + h.length + ' hangende stukken niet geschreven; volgende ronde opnieuw')); }
  return ok;
}
  return { INTAKE_DIR, intake, intakeDagTelling, intakeInfo, intakeIsPad, intakePdfTekst, intakePublicatie, intakeVoorstelMaak };
};
