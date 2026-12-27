'use strict';
// server-delen/gmail-extensie.js — wv4900: Socev in Gmail (privé-extensie). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { bankSmal, gmailKopVan, gmailVakDelen, gmailVakDoenAan, INTAKE_DIR, MAILMAN_DIR, SERVER_ECHT, VAULT, VV, appAgendaApi, appBeschrijf, appBindingCheck, appGelijk, appSleutelLees, appStuur, appTeller, appVersOk, appWebhookUrl, appWeiger, facturenLuikBytes, facturenOpen, fs, gmailConcept, gmailConceptRegel, gmailEntiteiten, gmailOpdracht, gmailSnel, gmailSpoor, gmailTeken, gmailVoorstelIo, gmailZoekAlles, harvesterClaude, intakeProces, logError, mailGesprekLees, mailVoorwerk, mailconceptDoktersmaten, mailman, ovisBoxRij, path, pdfTijdelijk, rolPrimair, schrijfLog } = S;
  const luikVoorrang = function (b, o) { return appAgendaApi(Object.assign({ voorrang: true }, b), o); };   // wv5161: David kijkt naar Gmail, dus eerst
  // via S.<naam>: nu
// ── wv4900 (David 19-12-2026 00:33, "Ja, en bouw door tot ik het kan proberen"): Socev in Gmail — de extensie praat met de pod ──────────────
// Logica en waarom in gmail-extensie.js. Hier de koppeling: apparaatsleutel-controle (appBindingCheck, zelfde handtekening als de app),
// MailMan (mailLaag, voorwerkBron, conceptOpen, mailNaar) en de opdrachtregistratie van gmail-opdracht.js (knop, stand). Register:
// /opt/data/gmail-opdracht/extensies.json (0600). Routes (server.js handleApp):
//   zonder app-sessie, getekend met de sleutel van de extensie:  POST /app/gmail/ext/koppel | stand | draad | doe | merkjes; wv4942: ronde | overslaan | stuur | terug; wv4963: beeld | post | postterug; wv5050: meting; wv5065: lijst; wv5071: deed; wv5109: selectie
//   met Davids app-sessie:                                       GET /app/gmail/extensies, POST /app/gmail/koppel (verse vingerafdruk) | afwijs | ontkoppel
const GMAIL_EXT_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const GMAIL_EXT_UUR = { koppel: 20, stand: 600, draad: 2400, doe: 120, merkjes: 1200, ronde: 600, overslaan: 200, stuur: 60, terug: 120, beeld: 120, post: 30, postterug: 60, meting: 120, lijst: 900, deed: 900, selectie: 900 };
// ── wv4942 (David 21-12-2026 22:20): de Doktersmaten-ronde (gmail-ronde.js). Lezen: MailMan-logboek, lees-luik (account doktersmaten), Facturen-
// databank (alleen lezen). Labels en archief (wv4947) gaan via dezelfde workflow, alleen met "labels" in ruim van die registerrij. Versturen: alleen met registerrij doktersmaten-ronde op aan + ronde.json {workflow}; de n8n-workflow kent alleen het
// pod-geheim en heeft de twee Exact-adressen hard in zich. GMAIL_RONDE_REGISTER: hetzelfde bestand als de andere registerrijen.
const GMAIL_RONDE_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
const gmailRonde = (function () {
  try {
    if (!mailman || typeof mailman.postvakBerichten !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-ronde.js'))) return null;
    const R = require(path.join(__dirname, 'gmail-ronde.js'));
    return R.maak({ dir: GMAIL_EXT_DIR, io: {
      log: function (sinds) { return mailman.postvakBerichten({ postvak: R.POSTVAK, sinds: sinds }); },
      draadLog: function (pv, draad) { return mailman.postvakBerichten({ postvak: pv, draad: draad }); },
      bijlage: function (body) { return facturenLuikBytes(body); },
      mail: function (id, account) { return luikVoorrang(Object.assign({ actie: 'mail_lezen', id: id }, account ? { account: account } : {}), { timeoutMs: 20000 }); },
      tekst: function (bytes) { return pdfTijdelijk(bytes, async function (f, map) {   // alleen op de pod: pdftotext, en bij een scan tesseract (2 pagina's); bestand meteen weg
        const t = await intakeProces('pdftotext', ['-q', '-layout', '-l', '4', '-enc', 'UTF-8', f, '-'], { ms: 30000 });
        if (t != null && t.replace(/\s/g, '').length >= 60) return { tekst: t, ocr: false };
        if (await intakeProces('pdftoppm', ['-q', '-r', '200', '-scale-to', '2400', '-l', '2', '-png', f, path.join(map, 'p')], { ms: 45000 }) == null) return null;
        let uit = '';
        for (const n of fs.readdirSync(map).filter(function (x) { return /^p.*\.png$/.test(x); }).sort()) uit += (await intakeProces('tesseract', [path.join(map, n), 'stdout', '-l', 'nld+eng', '--psm', '3'], { ms: 45000 }) || '') + '\n';
        return { tekst: uit, ocr: true };
      }); },
      facturen: function () { const f = facturenOpen(); return f && f.db || null; },
      eigenBank: async function (tekst, van) { if (typeof bankSmal !== 'function') return null; const r = await bankSmal({ opdracht: 'zoek', tekst: tekst, van: van, max: 50 }); return r && r.status === 200 && r.j && r.j.ok !== false && Array.isArray(r.j.posten) ? r.j.posten : null; },   // wv5184: zonder geheim, alleen zoeken in wat er al is
      register: function () { const j = JSON.parse(fs.readFileSync(GMAIL_RONDE_REGISTER, 'utf8')); return (Array.isArray(j.rijen) ? j.rijen : []).find(function (x) { return x && x.id === R.REGISTER_RIJ; }) || null; },
      stuur: async function (wf, body) {
        const geheim = process.env.API_SECRET;
        if (!geheim) return { status: 401, j: { fout: 'de pod mist zijn geheim' } };
        const url = await appWebhookUrl(wf, null, 'gmailRondeUrl', false);   // één aanroep, nooit een tweede poging: een time-out kan al verstuurd zijn
        const x = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
        let j = null; try { j = await x.json(); } catch (e) { j = null; }
        return { status: x.status, j: j };
      },
      regel: function (t) { schrijfLog(S.nu() + ' ' + t); },
      fout: logError
    } });
  } catch (e) { logError('gmail-ronde', e); return null; }
})();
function gmailRondeTik() { if (rolPrimair() && gmailRonde) gmailRonde.tik().catch(function (e) { logError('gmail-ronde', e); }); }
function gmailRondeStuurTik() { if (rolPrimair() && gmailRonde) gmailRonde.verzendTik().catch(function (e) { logError('gmail-ronde', e); }).then(function () { return gmailRonde.labelTik(); }).catch(function (e) { logError('gmail-ronde', e); }).then(function () { return gmailPost ? gmailPost.tik() : 0; }).catch(function (e) { logError('mail-post', e); }); }   // wv4947: ook de labels (zetten, terugzetten); wv4963: en het getekende stuk
if (gmailRonde && SERVER_ECHT) {
  setInterval(gmailRondeTik, 5 * 60000).unref();
  setInterval(gmailRondeStuurTik, 60000).unref();
}
// ── wv4963 (Socev in Gmail 0.4, § D): het concept met het getekende stuk versturen, 10 minuten na Davids druk. UIT tot registerrij gmail-getekend-versturen op aan staat, post.json het
// workflow-id heeft én die workflow actief is. Zelfde register als hierboven.
const gmailPost = (function () {
  try {
    if (!gmailOpdracht || typeof gmailOpdracht.voorstelRij !== 'function' || !fs.existsSync(path.join(__dirname, 'mail-post.js'))) return null;
    const M = require(path.join(__dirname, 'mail-post.js'));
    return M.maak({ db: gmailOpdracht._db, fout: logError, regel: function (t) { schrijfLog(S.nu() + ' ' + t); }, io: {
      register: function () { const j = JSON.parse(fs.readFileSync(GMAIL_RONDE_REGISTER, 'utf8')); return (Array.isArray(j.rijen) ? j.rijen : []).find(function (x) { return x && x.id === M.REGISTER_RIJ; }) || null; },
      workflow: function () { return JSON.parse(fs.readFileSync(path.join(GMAIL_EXT_DIR, 'post.json'), 'utf8')).workflow; },
      rij: gmailOpdracht.voorstelRij,
      concept: function (draad, sinds) { return gmailConceptRegel(draad, sinds, 'prive'); },
      deelnemers: async function (draad) { const A = require(path.join(__dirname, 'mail-ontvangers.js')).adressen, g = await mailGesprekLees(draad); return g.berichten.filter(function (b) { return !(b.labels || []).includes('DRAFT'); }).flatMap(function (b) { return [b.van, b.aan, b.cc].flatMap(A); }); },
      stuur: async function (wf, body) {
        const geheim = process.env.API_SECRET;
        if (!geheim) return { status: 401, j: { fout: 'de pod mist zijn geheim' } };
        const url = await appWebhookUrl(wf, null, 'gmailPostUrl', false);   // één aanroep, nooit een tweede poging: een time-out kan al verstuurd zijn
        const x = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim }, body)), signal: AbortSignal.timeout(120000) });
        let j = null; try { j = await x.json(); } catch (e) { j = null; }
        return { status: x.status, j: j };
      } } });
  } catch (e) { logError('mail-post', e); return null; }
})();
// Is dit gesprek in Doktersmaten een factuur voor de ronde? Dan geen voorstel ernaast (mail-voorstel.js).
function gmailIsFactuur(draad) { try { const r = gmailRonde ? gmailRonde.draadRegel(draad) : null; return !!(r && r.hoofd && !r.hoofd.twijfel); } catch (e) { logError('gmail-ronde', e); return false; } }
// ── wv5065 (het Socev-lint, stap 2): de bronnen voor de regel boven de inbox (gmail-lijst.js). Alleen lezen: MailMans zaken en logboek, het lees-luik (map Concepten van beide postvakken, de
// inbox van Doktersmaten, en de kop van een mail waarvan MailMan de naam na 14 dagen wiste), het conceptregister en het voorstel dat er al ligt.
// wv5089: wacht dit gesprek nog op David (gmail-wacht.js)? Eén aanroep Sonnet zonder gereedschap per nieuw bericht dat in de inbox blijft staan; de tekst komt uit hetzelfde lees-luik als het voorstel.
const gmailWacht = (function () {
  try {
    if (!gmailOpdracht || !gmailVoorstelIo || typeof harvesterClaude !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-wacht.js'))) return null;
    return require(path.join(__dirname, 'gmail-wacht.js')).maak({ db: gmailOpdracht._db, fout: logError, claude: harvesterClaude, gesprek: gmailVoorstelIo.gesprek });
  } catch (e) { logError('gmail-wacht', e); return null; }
})();
const gmailLijst = (function () {
  try {
    if (!gmailOpdracht || !gmailVoorstelIo || !fs.existsSync(path.join(__dirname, 'gmail-lijst.js'))) return null;
    const M = require(path.join(__dirname, 'gmail-lijst.js')), account = function (pv) { return pv === 'doktersmaten' ? { account: 'doktersmaten' } : {}; };
    const zoek = gmailZoekAlles;
    let reg = { m: null, tijd: -1 };
    return M.maak({ fout: logError,
      zaken: function () {
        return mailman.voorwerkBron({ sinds: '2000-01-01' }).filter(function (z) { return z.inbox === 'ja'; }).map(function (z) {
          const j = z.jev || {}; return { draad: z.draad, gmail_id: z.gmail_id, wie: z.naam || z.afzender, wat: z.onderwerp, laatste: z.laatste, reden: z.reden, actie: typeof j.actie_anders === 'number' ? j.actie_anders : j.actie, beantwoord: z.beantwoord };
        });
      },
      // wv5089: de hele inbox, één regel per gesprek. Privé de gesprekkenlijst van het luik (threads.list, ± 1 s); Doktersmaten kent het luik alleen als losse berichten. Niet compleet = een fout, nooit een halve lijst.
      inbox: async function (pv) {
        if (pv === 'prive') {
          const uit = []; let pagina = '';
          for (let i = 0; i < 5; i++) {
            const j = await luikVoorrang(Object.assign({ actie: 'mail_lijst', map: 'inbox', max: 100 }, pagina ? { pagina: pagina } : {}), { timeoutMs: 30000 });
            // 'deels mislukt' = van een gesprek kwamen de koppen niet; het gesprek zelf staat wel in de lijst (threads.list is dan gewoon compleet), dus niets ontbreekt
            if (!j || j.fout || !Array.isArray(j.gesprekken) || (j.melding && !/^deels mislukt/.test(j.melding))) throw new Error('lees-luik: de inbox kwam niet');
            for (const g of j.gesprekken) { if (!/^[0-9a-f]{12,24}$/.test(String(g.draad || ''))) throw new Error('lees-luik: de inbox is niet te lezen'); uit.push({ draad: g.draad, gmail_id: g.inn || null, van: g.van_inn || g.van || '', wat: g.onderwerp || null, datum: g.datum_inn || g.datum || null, labels: g.labels || [], eigen: g.eigen === true }); }
            pagina = String(j.volgende || ''); if (!pagina) return uit;
          }
          throw new Error('lees-luik: de inbox is te lang');
        }
        const per = new Map();
        for (const m of (await zoek(pv, 'in:inbox', 50, true)).sort(function (a, b) { return String(b.datum).localeCompare(String(a.datum)); })) {   // nieuwste eerst
          const d = String(m.thread_id || ''), lab = Array.isArray(m.labels) ? m.labels : [], x = per.get(d);
          if (!x) per.set(d, { draad: d, gmail_id: String(m.id), van: m.van, wat: m.onderwerp, datum: m.datum, labels: lab, eigen: lab.includes('SENT') }); else x.labels = x.labels.concat(lab);
        }
        return Array.from(per.values());
      },
      inboxNu: function (pv, draden, ms) { if (pv === 'prive' && typeof mailman.inboxNu === 'function') mailman.inboxNu(draden, ms); },
      wacht: gmailWacht,
      inFacturen: function (pv, draad) { const n = pv === 'prive' && typeof mailman.mailNaarStand === 'function' ? mailman.mailNaarStand({ draad: draad, postvak: pv }) : null; return !!(n && n.facturen); },
      zaak: function (pv, draad) {
        const z = gmailVoorstelIo.zaak(pv, draad); if (!z) return null;
        const b = mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }).find(function (x) { return x.gmail_id === z.gmail_id; }) || {};
        return Object.assign({}, z, { wie: b.naam || b.afzender || null, wat: b.onderwerp || null });
      },
      factuur: gmailIsFactuur,
      concepten: async function (pv) { return (await zoek(pv, 'in:drafts')).map(function (m) { return { id: String(m.id || ''), draad: String(m.thread_id || ''), aan: m.aan, onderwerp: m.onderwerp, datum: m.datum }; }); },
      register: function () {   // welk concept is van Socev? thread_id uit het conceptregister (elk concept via concepthulp.py staat daar)
        const f = path.join(VAULT, '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl');
        try {
          const t = fs.statSync(f).mtimeMs;
          if (reg.m && reg.tijd === t) return reg.m;
          const m = new Map();
          for (const r of fs.readFileSync(f, 'utf8').split('\n')) { if (!r) continue; try { const j = JSON.parse(r); if (/^[0-9a-f]{12,24}$/.test(String(j.thread_id || ''))) m.set(j.thread_id, { wie: j.wie || null, aan: j.aan || null, onderwerp: j.onderwerp || null }); } catch (e) { /* halve regel */ } }
          reg = { m: m, tijd: t };
        } catch (e) { if (!e || e.code !== 'ENOENT') logError('gmail-lijst', e); if (!reg.m) return new Map(); }
        return reg.m;
      },
      voorstel: function (pv, draad, gid) { const v = mailVoorwerk && mailVoorwerk.voorstel; return v && typeof v.kijk === 'function' ? v.kijk(pv, draad, gid) : null; },
      gedrukt: function (pv) { return gmailOpdracht.gedrukt(pv); },
      kop: async function (pv, id) { const m = await luikVoorrang(Object.assign({ actie: 'mail_lezen', id: id }, account(pv)), { timeoutMs: 20000 }); return m && m.id ? { wie: M.naamUit(m.van), wat: m.onderwerp } : null; },
      ronde: function () {
        if (!gmailRonde) return null;
        const w = gmailRonde.ronde().verzonden.filter(function (v) { return v.terug; });
        return { n: gmailRonde.aantal(), wacht: w.length ? { n: w.length, stuur_na: w.map(function (v) { return v.stuur_na; }).sort().pop(), ids: w.map(function (v) { return v.id; }) } : null };
      } });
  } catch (e) { logError('gmail-lijst', e); return null; }
})();
function gmailWachtTik() { const u = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' })); if (rolPrimair() && gmailLijst && gmailWacht && u >= 6 && u < 23) gmailLijst.tik().catch(function (e) { logError('gmail-wacht', e); }); }
if (gmailLijst && gmailWacht && SERVER_ECHT) setInterval(gmailWachtTik, 10 * 60000).unref();
// ── wv5078 (het Socev-lint, stap 4): Naar boekhouder in Doktersmaten (gmail-boekhouder.js). Leest de mail en de bijlagen via het lees-luik; het concept gaat over dezelfde pod-route als concepthulp.py
// (mailconceptDoktersmaten: registerrij, één concept per gesprek, conceptregister). Het adres komt uit de instellingen van Facturen.
const gmailBoekhouder = (function () {
  try {
    if (!gmailOpdracht || !gmailVoorstelIo || !gmailEntiteiten || !mailman || typeof mailman.postvakBerichten !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-boekhouder.js'))) return null;
    const dm = { account: 'doktersmaten' };
    return require(path.join(__dirname, 'gmail-boekhouder.js')).maak({ db: gmailOpdracht._db, fout: logError, entiteiten: gmailEntiteiten,
      log: function (draad) { return mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }); },
      lijst: async function (id) { const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: id }, dm)), l = r && r.json && r.json.bijlagen; if (!Array.isArray(l)) throw new Error('lees-luik: geen bijlagenlijst'); return l.filter(function (b) { return b && !b.inline; }).map(function (b) { return b.naam; }); },
      haal: async function (id, naam) { const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: id, naam: naam }, dm)); return r && r.bytes || null; },
      mail: async function (id) { const m = await luikVoorrang(Object.assign({ actie: 'mail_lezen', id: id }, dm), { timeoutMs: 30000 }); if (!m || String(m.id || '') !== id) throw new Error('lees-luik gaf de mail niet'); return { van: m.van, datum: m.datum_lokaal || m.datum, onderwerp: m.onderwerp, tekst: m.tekst || '' }; },
      nieuwer: function (draad, id) { return gmailVoorstelIo.nieuwerBericht('doktersmaten', draad, id); },
      ging: function (draad, na) { const v = mailVoorwerk && mailVoorwerk.voorstel; return v && typeof v.ging === 'function' ? v.ging('doktersmaten', draad, na) : null; },
      concept: function (d, draad) { return mailconceptDoktersmaten(d, draad); },
      conceptNog: function (draad, na) { return gmailLijst ? gmailLijst.conceptNog('doktersmaten', draad, na) : null; } });
  } catch (e) { logError('gmail-boekhouder', e); return null; }
})();
// ── wv5071 (het Socev-lint, stap 3): wat Socev met een mail deed (gmail-deed.js). Alleen lezen uit de logboeken die er al zijn; MailMan en Intake elk met een eigen leesverbinding.
const gmailDeed = (function () {
  try {
    if (!gmailOpdracht || !gmailRonde || !fs.existsSync(path.join(__dirname, 'gmail-deed.js'))) return null;
    const open = {}, lees = function (naam, bestand) {
      if (open[naam] || !fs.existsSync(bestand)) return open[naam] || null;
      const { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(bestand, { readOnly: true });
      d.exec('PRAGMA busy_timeout = 3000;'); return (open[naam] = d);
    };
    const regels = function (pad) {   // een bestand met een JSON-regel per stuk, opnieuw gelezen als het veranderde
      let c = { t: -1, l: [] };
      return function () {
        let t = 0; try { t = fs.statSync(pad).mtimeMs; } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
        if (t !== c.t) c = { t, l: VV().lees(pad, 'utf8', { max: 16 * 1024 * 1024 }).split('\n').map(function (r) { try { return r ? JSON.parse(r) : null; } catch (e) { return null; } }).filter(Boolean) };
        return c.l;
      };
    };
    const register = regels(path.join(VAULT, '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl')), ochtend = regels(path.join(VAULT, '01_Ontwikkeling', 'Voorwerk', 'voorwerk-ochtend.jsonl'));
    return require(path.join(__dirname, 'gmail-deed.js')).maak({ fout: logError, register,
      db: function (naam) {
        if (naam === 'mailman') return lees(naam, path.join(MAILMAN_DIR, 'mailman.sqlite'));
        if (naam === 'intake') return lees(naam, path.join(INTAKE_DIR, 'intake.sqlite'));
        if (naam === 'ronde') return gmailRonde._db();
        if (naam === 'opdracht') return gmailOpdracht._db();
        const f = naam === 'facturen' ? facturenOpen() : null; return f && f.db || null;
      },
      boekhouder: function () { return gmailBoekhouder ? gmailBoekhouder.adres() : null; },
      ochtend: function () { return new Set(ochtend().map(function (r) { return r.status === 'klaar' && r.concept_id; }).filter(Boolean)); },
      naarStand: function (d) { return mailman && typeof mailman.mailNaarStand === 'function' ? mailman.mailNaarStand(d) : null; },
      conceptNog: function (pv, draad, na) { return gmailLijst ? gmailLijst.conceptNog(pv, draad, na) : null; },
      conceptStand: function (pv, draad) { return gmailSpoor && gmailSpoor.conceptWeg ? gmailSpoor.conceptWeg.stand(pv, draad) : null; } });   // wv5087: kan het concept weg, of terug (concept-weg.js)
  } catch (e) { logError('gmail-deed', e); return null; }
})();
if (gmailSpoor) gmailSpoor.metDeed(gmailDeed);   // wv5087: het label Socev volgt dezelfde bron
// ── wv5075 (plan § 8): een dag met gebruik maar zonder lint in Gmail geeft één rij in de box van de machinekamer, nooit een melding aan David (gmail-lintwacht.js).
const gmailLintwacht = (function () {
  try { return fs.existsSync(path.join(__dirname, 'gmail-lintwacht.js')) ? require(path.join(__dirname, 'gmail-lintwacht.js')).maak({ dir: GMAIL_EXT_DIR, box: ovisBoxRij, fout: logError }) : null; }
  catch (e) { logError('gmail-lintwacht', e); return null; }
})();
function gmailLintwachtTik() { if (rolPrimair() && gmailLintwacht) try { gmailLintwacht.tik(); } catch (e) { logError('gmail-lintwacht', e); } }
if (gmailLintwacht && SERVER_ECHT) setInterval(gmailLintwachtTik, 10 * 60000).unref();
// ── wv5076 (het open vak, 0.8): de poort weegt alleen Davids getypte zin (Sonnet zonder gereedschap, zelfde weg als mail-voorstel.js); de abonnementsregel leest één mail als het onderwerp
// op een betaling lijkt (lees-luik, alleen lezen) en bewaart ja of nee.
const gmailVak = (function () { try { return typeof harvesterClaude === 'function' ? require(path.join(__dirname, 'gmail-vak.js')).maak({ claude: harvesterClaude, fout: logError }) : null; } catch (e) { logError('gmail-vak', e); return null; } })();
const gmailAbonnement = (function () {
  try {
    if (!gmailOpdracht || !mailman || typeof mailman.voorwerkBron !== 'function' || typeof mailman.postvakBerichten !== 'function') return null;
    return require(path.join(__dirname, 'gmail-abonnement.js')).maak({ db: gmailOpdracht._db, fout: logError,
      kop: function (pv, draad) {
        if (pv === 'doktersmaten') { const l = mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }).filter(function (b) { return !b.uit && !b.concept; }), b = l[l.length - 1]; return b ? { gmail_id: b.gmail_id, onderwerp: b.onderwerp } : null; }
        const z = mailman.voorwerkBron({ draad: draad })[0]; return z ? { gmail_id: z.gmail_id, onderwerp: z.onderwerp } : null;
      },
      lees: async function (pv, id) { const m = await luikVoorrang(Object.assign({ actie: 'mail_lezen', id: id }, pv === 'doktersmaten' ? { account: 'doktersmaten' } : {}), { timeoutMs: 20000 }); return m && String(m.id || '') === id ? { van: m.van, onderwerp: m.onderwerp, tekst: m.tekst } : null; } });
  } catch (e) { logError('gmail-abonnement', e); return null; }
})();
const gmailExt = (function () {
  try {
    if (!gmailOpdracht) return null;
    const vd = typeof gmailVakDelen === 'function' ? gmailVakDelen({ ext: function () { return gmailExt; }, ronde: gmailRonde, deed: gmailDeed, post: gmailPost, conceptWeg: gmailSpoor && gmailSpoor.conceptWeg || null, lijst: gmailLijst, zoek: gmailZoekAlles, mail: function (pv, id) { return luikVoorrang(Object.assign({ actie: 'mail_lezen', id: id }, pv === 'doktersmaten' ? { account: 'doktersmaten' } : {}), { timeoutMs: 15000 }); } }) : {};   // wv5109 (server-delen/gmail-rij.js)
    return require(path.join(__dirname, 'gmail-extensie.js')).maak({ dir: GMAIL_EXT_DIR, prive: process.env.GMAIL_EXT_PRIVE || 'd.schaap@gmail.com', ronde: gmailRonde,
      io: {
        sleutel: appSleutelLees,
        check: appBindingCheck,
        gelijk: appGelijk,
        beschrijf: appBeschrijf,
        laag: function (draad) { return mailman && typeof mailman.mailLaag === 'function' ? (mailman.mailLaag([draad]) || {})[draad] || null : null; },
        laatste: function (draad, pv) {
          if (pv === 'doktersmaten') {
            const l = mailman && typeof mailman.postvakBerichten === 'function' ? mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }).filter(function (b) { return !b.uit && !b.concept; }) : [];
            return l.length ? l[l.length - 1].gmail_id : null;
          }
          const z = mailman && typeof mailman.voorwerkBron === 'function' ? mailman.voorwerkBron({ draad: draad }) : []; return z && z[0] && z[0].gmail_id || null; },
        conceptOpen: function (draden) { return mailman && typeof mailman.conceptOpen === 'function' ? mailman.conceptOpen(draden) : new Set(); },
        naar: function (d) { return mailman && typeof mailman.mailNaar === 'function' ? mailman.mailNaar(d) : { status: 404, j: { ok: false, fout: 'MailMan zit niet in deze versie van de pod' } }; },
        naarTerug: function (d) { return mailman && typeof mailman.mailNaarTerug === 'function' ? mailman.mailNaarTerug(d) : { status: 404, j: { ok: false, fout: 'terugdraaien zit niet in deze versie van de pod' } }; },
        naarStand: function (d) { return mailman && typeof mailman.mailNaarStand === 'function' ? mailman.mailNaarStand(d) : null; },
        lijst: gmailLijst,
        boekhouder: gmailBoekhouder,
        deed: gmailDeed,
        wacht: gmailLintwacht,
        daad: vd.daad || null,
        wachtrij: vd.rij || null,
        afspraken: vd.afspraken || null,
        stop: function (pv, draad, nr) { return gmailOpdracht.stop(pv, draad, nr); },
        leestNiet: function (pv, draad) { const k = gmailKopVan ? gmailKopVan(pv, draad) : null; return !!(k && k.van && require(path.join(__dirname, 'gmail-wacht.js')).leestNiet(k.van)); },
        vak: gmailVak,
        abonnement: gmailAbonnement,
        concept: gmailConcept || null,
        snel: gmailSnel || null,
        conceptWeg: gmailSpoor && gmailSpoor.conceptWeg || null,
        knop: function (x) { return gmailOpdracht.knop(x); },
        stand: function (draad, pv) { return gmailOpdracht.stand(draad, pv); },
        voorstel: mailVoorwerk && mailVoorwerk.voorstel || null,
        rij: function (pv, draad, nr) { return gmailOpdracht.voorstelRij(pv, draad, nr); },
        beeld: function (nr) { return gmailTeken ? gmailTeken.beeld(nr) : null; },
        voorbeeld: function (pv, mail, naam, sha) { return gmailTeken && gmailTeken.voorbeeld ? gmailTeken.voorbeeld(pv, mail, naam, sha) : null; },
        post: gmailPost,
        fout: logError
      } });
  } catch (e) { logError('gmail-ext', e); return null; }
})();
// Wat de extensie-route terugkrijgt (uit gmail-extensie.js) → antwoord + auditregel. Nooit een id, vraag of inhoud in de reden.
function gmailExtStuur(res, u) {
  if (u.reden) res._app.reden = String(u.reden).slice(0, 120);
  if (u.apparaat) res._app.apparaat = u.apparaat;
  if (u.stil) res._app.stil = true;
  return appStuur(res, u.status, u.j);
}
async function appGmailExt(req, res, route, d, lichaam) {
  if (!gmailExt) return appWeiger(res, 404, 'Socev in Gmail zit niet in deze versie van de pod', 'gmail-ext ontbreekt');
  const soort = route.slice('POST /app/gmail/ext/'.length);
  if (!appTeller('gmail-ext-' + soort, GMAIL_EXT_UUR[soort] || 60, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens gmail-ext ' + soort);
  let u;
  try { u = await gmailExt.ext(req, soort, d, lichaam); } catch (e) { logError('gmail-ext', e); return appWeiger(res, 500, 'fout op de pod', 'gmail-ext uitzondering'); }
  return gmailExtStuur(res, u);
}
function appGmailBeheer(req, res, a, s, route, d) {
  if (!gmailExt) return appWeiger(res, 404, 'Socev in Gmail zit niet in deze versie van de pod', 'gmail-beheer ontbreekt');
  const soort = route === 'GET /app/gmail/extensies' ? 'lijst' : route.slice('POST /app/gmail/'.length);
  if (soort !== 'lijst' && !appTeller('gmail-beheer', 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens gmail-beheer');
  let u;
  try { u = gmailExt.beheer(soort, d, soort === 'koppel' ? appVersOk(a, s) : false); } catch (e) { logError('gmail-ext', e); return appWeiger(res, 500, 'fout op de pod', 'gmail-beheer uitzondering'); }
  return gmailExtStuur(res, u);
}
function gmailExtInfo() { return gmailExt ? Object.assign(gmailExt.info(), gmailRonde ? { ronde: gmailRonde.health() } : {}, gmailSnel ? { snel: gmailSnel.health() } : {}, gmailPost ? { post: gmailPost.health() } : {}, gmailConcept ? { concept: { aan: gmailConcept.aan() } } : {}, typeof gmailVakDoenAan === 'function' ? { vak_doen: { aan: gmailVakDoenAan() } } : {}, gmailWacht ? { wacht: gmailWacht.health() } : {}, gmailSpoor ? gmailSpoor.info() : {}) : { aan: false }; }
function gmailExtBijgewerkt() { try { return gmailExt ? gmailExt.bijgewerkt() : null; } catch (e) { logError('gmail-ext', e); return null; } }   // wv5050: voor de controle op de kaart (vj-controle.js)
// ── einde wv4900 ──
// wv4944: ging deze factuur al uit Doktersmaten naar Exact? Alleen lezen, voor het factuurdetail; een fout = niets tonen.
function gmailHandNaarExact(v) { try { return gmailRonde ? gmailRonde.handNaarExact(v) : null; } catch (e) { logError('gmail-ronde', e); return null; } }
  return { appGmailBeheer, appGmailExt, gmailExtBijgewerkt, gmailExtInfo, gmailHandNaarExact, gmailIsFactuur };
};
