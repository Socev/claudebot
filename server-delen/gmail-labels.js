'use strict';
// server-delen/gmail-labels.js — uit server.js geknipt (regels 27494–27565 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { PORT, SECRET, SERVER_ECHT, VAULT, appAgendaApi, appBewaardVan, autoGrondwet, fs, gmailTeken, http, jobs, logError, mailVoorwerk, mailman, path, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): agentsReg, nu, gmailConcept
// ── wv4105 (besluitenpagina nr 162 = 2C62): Socev-labels in Gmail. Logica en waarom in gmail-opdracht.js; ontwerp + Codex-ontwerpreview:
// mk-scripts/wv4105/ontwerp.md. Hier de koppeling: het lees-luik (alleen mail_zoeken), POST /agent op deze pod (vaste socev:-labels, chat 40687,
// zoals Shopper), het agentregister, het conceptregister van de skill (alleen lezen) en de Jev-scores van MailMan. Schakelaar
// /opt/data/gmail-opdracht/stand.json {"aan": false} = uit (ontbreekt = aan). De pod schrijft niets in Gmail; het label eraf na afloop gaat via
// MailMan (wv4283, soort opdracht_weg, aan zodra labelset2["gmail:david"].ids de drie Socev-labels kent).
const GMAIL_OPDRACHT_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const GMAIL_OPDRACHT_LABELS = ['socev: Antwoord uit Gmail', 'socev: Zoek uit vanuit Gmail', 'socev: Todo uit Gmail', 'socev: Mail vaste kring', 'socev: Vraag uit Gmail', 'socev: Voorstel uit Gmail', 'socev: Selectie uit Gmail'];   // wv4720: + vaste kring (B4d)
function gmailOpdrachtAan() {
  try { const j = JSON.parse(fs.readFileSync(path.join(GMAIL_OPDRACHT_DIR, 'stand.json'), 'utf8')); return !(j && j.aan === false); }
  catch (e) { return !(e && e.code !== 'ENOENT'); }   // ontbreekt = aan; onleesbaar = uit (dicht)
}
// Staat er in het conceptregister (01_Ontwikkeling/0b-werkmap/conceptregister.jsonl, regel van de skill mailconcept-aanmaken) een concept in
// deze draad van na `sinds`? Leest alleen het staartstuk (256 kB).
function gmailOpdrachtConceptNa(draad, sinds, postvak) { return !!gmailConceptRegel(draad, sinds, postvak); }
// wv4967: het concept dat uit een knop in Gmail kwam: de regel met het klusnummer (concepthulp.py geeft het mee; ook een nieuwe mail in een ander gesprek of postvak), anders de regel
// van dit gesprek van na de start.
function gmailConceptUit(rij) {
  const j = gmailRegels(function (x) { return x.klus === rij.job_id; }, rij.job_id) || gmailConceptRegel(rij.thread_id, rij.gestart, rij.postvak);
  if (!j || !/^[0-9a-f]{12,24}$/.test(String(j.thread_id || ''))) return null;
  return { draad: j.thread_id, postvak: j.postvak === 'doktersmaten' ? 'doktersmaten' : 'prive', aan: String(j.aan || ''), wie: String(j.wie || ''), wat: String(j.wat || ''), bijlagen: Array.isArray(j.bijlagen) ? j.bijlagen.length : 0 };
}
function gmailConceptRegel(draad, sinds, postvak) {   // wv4942: een Doktersmaten-draad telt alleen met postvak doktersmaten in de regel; wv4963: de (laatste) regel zelf, voor het concept-id
  const grens = Date.parse(sinds) - 60000;
  return gmailRegels(function (j) { return j.thread_id === draad && (String(j.postvak || '') === 'doktersmaten') === (postvak === 'doktersmaten') && Date.parse(j.aangemaakt) >= grens; }, draad);
}
function gmailRegels(past, naald) {   // de laatste passende regel uit het staartstuk
  const f = path.join(VAULT, '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl');
  let fd = null;
  try {
    fd = fs.openSync(f, 'r');
    const n = fs.fstatSync(fd).size, len = Math.min(n, 262144), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, n - len);
    return buf.toString('utf8').split('\n').map(function (r) {
      if (!naald || r.indexOf(naald) < 0) return null;
      try { return JSON.parse(r); } catch (e) { return null; }
    }).filter(function (j) { return !!j && past(j); }).pop() || null;
  } catch (e) { return null; }
  finally { if (fd != null) try { fs.closeSync(fd); } catch (e) {} }
}
// wv4942: het rapport van de agent voor het Socev-paneel (stond in 0.1 wel klaar maar was nergens aangesloten: het paneel kreeg nooit een antwoord)
function gmailUitkomst(job) {
  const j = jobs && jobs[job];
  const r = j && j.result;
  if (!r) return null;
  if (typeof r.output === 'string' && r.output) return r.output;
  if (r.output_file) { try { return fs.readFileSync(r.output_file, 'utf8').slice(0, 8000); } catch (e) { return null; } }
  return null;
}
const gmailOpdracht = (function () {
  const p = path.join(__dirname, 'gmail-opdracht.js');
  if (!fs.existsSync(p) || !fs.existsSync(path.join(__dirname, 'gmail-zoek.js'))) return null;
  try {
    return require(p).maak({ dir: GMAIL_OPDRACHT_DIR, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); },
      io: {
        aan: gmailOpdrachtAan,
        luik: function (body) { return appAgendaApi(body, { timeoutMs: 20000 }); },
        grondwet: function () { return typeof autoGrondwet === 'function' ? autoGrondwet() : null; },
        // wv4942: berichten en Jev-injectiescore van een Doktersmaten-draad uit het MailMan-logboek
        berichten: function (draad, pv) { return pv === 'doktersmaten' && mailman && typeof mailman.postvakBerichten === 'function' ? mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }) : []; },
        jev: function (draad, pv) { if (pv === 'doktersmaten') { const l = mailman && typeof mailman.postvakBerichten === 'function' ? mailman.postvakBerichten({ postvak: 'gmail:groenhouten', draad: draad }) : []; return { injectie: l.reduce(function (n, b) { return Math.max(n, b.injectie || 0); }, 0), aan_ai: 0 }; }
          const z = mailman && typeof mailman.voorwerkBron === 'function' ? mailman.voorwerkBron({ draad: draad }) : []; return z && z[0] && z[0].jev || null; },
        // wv4720 (systeemreview B4d): vaste kring. kring.json {aan, sinds, adressen {adres: rol}} (ontbreekt/onleesbaar = uit); bron = MailMan-zaken
        kring: function () { try { return JSON.parse(fs.readFileSync(path.join(GMAIL_OPDRACHT_DIR, 'kring.json'), 'utf8')); } catch (e) { return null; } },
        kringBron: function (d) { return mailman && typeof mailman.kringBron === 'function' ? mailman.kringBron(d) : null; },
        conceptNa: gmailOpdrachtConceptNa,
        conceptUit: gmailConceptUit,
        conceptWeg: function (pv, draad) { return S.gmailSpoor && S.gmailSpoor.conceptWeg ? S.gmailSpoor.conceptWeg.isWeg(pv, draad) : false; },   // wv5087 (server-delen/gmail-spoor.js), geladen na dit deel
        concept: function () { return S.gmailConcept || null; },   // wv5083: Zoek en maak concept met een open vraag (gmail-concept.js), geladen na dit deel
        bestanden: function (job) { const m = appBewaardVan(job); return m && Array.isArray(m.bestanden) ? m.bestanden.filter(function (b) { return b && !b.van && Number.isInteger(b.n); }) : []; },   // wv4967: wat de klus in Werkbestanden zette
        versVoorstel: function (r, v) { return mailVoorwerk && mailVoorwerk.voorstel ? mailVoorwerk.voorstel.vers(r.postvak, r.thread_id, v) : Promise.resolve({ ok: false, fout: 'het voorstel is niet te controleren' }); },   // wv4963: een voorstel dat moest wachten
        teken: function (x) { return gmailTeken ? gmailTeken.tekenen(x) : Promise.resolve({ ok: false, reden: 'tekenen kan niet in deze versie van de pod' }); },   // wv4963: alleen vanuit een voorstel waar David op drukte
        uitkomst: gmailUitkomst,
        agentStand: function (job) {
          const a = S.agentsReg && S.agentsReg[job];
          if (!a) return null;
          if (a.status === 'pending' || a.status === 'running') return 'loopt';
          return a.ok === true ? 'klaar' : a.ok === false ? 'mislukt' : (a.ended ? 'klaar' : 'loopt');
        },
        stopAgent: function (job) {   // wv5109: David drukte op Stop bij de mail; het afgebroken verslag gaat nergens heen (stil), hij deed het zelf
          const j = jobs && jobs[job], a = S.agentsReg && S.agentsReg[job]; if (!j || j.status === 'done' || !j.progress || typeof j.progress.stoppen !== 'function') return false;
          if (a) a.intern_stil = 'gmail-stop'; j.progress.stoppen(); return true;
        },
        startAgent: function (prompt, label, soort) {
          return new Promise(function (klaar) {
            if (!SECRET || !GMAIL_OPDRACHT_LABELS.includes(label)) return klaar({ ok: false, status: 0 });
            const body = JSON.stringify({ secret: SECRET, prompt: prompt, label: label, chat_id: '40687', max_minuten: 30, effort: label === 'socev: Vraag uit Gmail' || (label === 'socev: Selectie uit Gmail' && soort === 'vraag') ? 'medium' : undefined });   // wv5076: het vak: 46 s in plaats van bijna twee minuten, zelfde antwoord
            const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/agent', timeout: 15000,
              headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (res) {
              let t = '';
              res.on('data', function (x) { if (t.length < 4096) t += x; });
              res.on('end', function () { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } klaar(res.statusCode === 200 && j && j.ok ? { ok: true, job_id: j.job_id } : { ok: false, status: res.statusCode }); });
            });
            r.on('timeout', function () { r.destroy(new Error('timeout')); });
            r.on('error', function () { klaar({ ok: false, status: 0 }); });
            r.end(body);
          });
        }
      } });
  } catch (e) { logError('gmail-opdracht', e); return null; }
})();
function gmailOpdrachtInfo() { if (!gmailOpdracht) return { aan: false, module: false }; try { return gmailOpdracht.health(); } catch (e) { return { fout: true }; } }
if (gmailOpdracht && SERVER_ECHT) {
  setInterval(function () { if (rolPrimair()) gmailOpdracht.tik().catch(function (e) { logError('gmail-opdracht', e); }).then(function () { if (gmailTeken) gmailTeken.opruim(); }); }, 2 * 60000).unref();
}
// ── einde wv4105 ──
  return { gmailConceptRegel, gmailOpdracht, gmailOpdrachtConceptNa, gmailOpdrachtInfo };
};
