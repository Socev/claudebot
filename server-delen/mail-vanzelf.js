'use strict';
// server-delen/mail-vanzelf.js — wv5044: "Wat Socev met je mail doet" (⚙ in de app). Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { CONCEPT_LEER_DIR, MAILMAN_DIR, VAULT, VV, appStuur, appTeller, appWebhookUrl, appWeiger, fs, logError, ovisAms, ovisBoxRij, path, rolPrimair, sbBeheerQuery, schrijfLog, serverPad, serverProefDeel } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): facturenOpen, nu, potDhD1
// ── wv5044 (David 24-12-2026 07:53): het Mail-scherm is weg; deze lijst zegt wat er nog vanzelf met zijn mail gebeurt. Logica in mail-vanzelf.js.
// Alleen lezen: elke databank los geopend met readOnly en weer dicht. Het antwoord blijft 2 minuten staan (elke keer openen = 6 databanken).
const MV_GMAIL_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht';
const MV_N8N = serverPad('n8nkopie', process.env.MAIL_VANZELF_N8N, '/opt/data/n8n-backup-repo', serverProefDeel('n8nkopie'));
const MV_REGISTER = process.env.TOESTEMMINGEN_PAD || '/opt/data/mk-scripts/toestemmingen.json';
const MV_VOLG_WF = '9tOfRu1yQeycCwrk';
function mvDb(bestand) {
  return function (sql, w) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(bestand, { readOnly: true });
    try { db.exec('PRAGMA busy_timeout = 3000;'); return db.prepare(sql).all(...(w || [])); } finally { db.close(); }
  };
}
const mvRegels = function (f) { return VV().lees(f, 'utf8', { max: 8 * 1024 * 1024 }).split('\n').filter(Boolean).map(function (r) { try { return JSON.parse(r); } catch (e) { return null; } }); };
const mvJson = function (f) { return JSON.parse(fs.readFileSync(f, 'utf8')); };
// de nachtelijke kopie van n8n (02:45): alleen bestanden waar mail in voorkomt worden ontleed; één voor één, zodat de pod niet stilstaat
let mvWf = null;
async function mvWorkflows() {
  const map = path.join(MV_N8N, 'workflows'), op = fs.statSync(path.join(MV_N8N, 'index.json')).mtime.toISOString();
  if (mvWf && mvWf.op === op) return mvWf;
  const lijst = [];
  for (const n of (await fs.promises.readdir(map)).filter(function (x) { return x.endsWith('.json'); })) {
    const t = await fs.promises.readFile(path.join(map, n), 'utf8');
    if (/gmail|emailSend|microsoftOutlook/i.test(t)) lijst.push(JSON.parse(t));
  }
  if (!lijst.length) throw new Error('n8n-kopie zonder mailworkflows');
  mvWf = { op, lijst };
  return mvWf;
}
const mailVanzelf = (function () {
  try {
    if (!fs.existsSync(path.join(__dirname, 'mail-vanzelf.js'))) return null;
    return require(path.join(__dirname, 'mail-vanzelf.js')).maak({ fout: logError,
      register: function () { const r = mvJson(MV_REGISTER).rijen; if (!Array.isArray(r)) throw new Error('register zonder rijen'); return r; },
      mailman: mvDb(path.join(MAILMAN_DIR, 'mailman.sqlite')),
      opdracht: mvDb(path.join(MV_GMAIL_DIR, 'opdracht.sqlite')),
      ronde: mvDb(path.join(MV_GMAIL_DIR, 'ronde.sqlite')),
      verlof: mvDb(path.join(process.env.VERLOF_DIR || '/opt/data/verlof', 'verlof.sqlite')),
      concepten: mvDb(path.join(CONCEPT_LEER_DIR, 'concepten.sqlite')),
      socevlabel: mvDb(path.join(MV_GMAIL_DIR, 'socev-label.sqlite')),   // wv5087
      conceptweg: mvDb(path.join(CONCEPT_LEER_DIR, 'concept-weg.sqlite')),
      facturen: function (sql, w) { const f = S.facturenOpen(); if (!f || !f.db) throw new Error('facturen dicht'); return f.db.prepare(sql).all(...w); },
      kring: function () { return mvJson(path.join(MV_GMAIL_DIR, 'kring.json')); },
      sluit: function () { return mvJson(path.join(MAILMAN_DIR, 'sluit.json')); },
      conceptregister: function () { return mvRegels(path.join(VAULT, '01_Ontwikkeling/0b-werkmap/conceptregister.jsonl')); },
      ochtendlog: function () { return mvRegels(path.join(VAULT, '01_Ontwikkeling/Voorwerk/voorwerk-ochtend.jsonl')); },
      databank: async function (sql) { const r = await sbBeheerQuery(sql, { ms: 8000 }); if (!r || !r.ok) throw new Error('databank'); return r.json(); },
      pot: async function (sql, w) { return (await S.potDhD1([{ sql, params: w }], 8000))[0].results; },
      volgt: async function () {
        const geheim = process.env.N8N_WEBHOOK_MAILCONCEPT;
        if (!geheim) throw new Error('volgen niet ingericht');
        const r = await fetch(await appWebhookUrl(MV_VOLG_WF, null, 'mailVolgenUrl', false), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: geheim, actie: 'lijst' }), signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('volgen http ' + r.status);
        return r.json();
      },
      workflows: mvWorkflows });
  } catch (e) { logError('mail-vanzelf', e); return null; }
})();
const mvStand = { op: 0, j: null, loopt: null };
async function appMailVanzelf(req, res, a) {
  if (!mailVanzelf) return appWeiger(res, 404, 'Deze lijst zit niet in deze versie van de pod', 'mail-vanzelf ontbreekt');
  if (!appTeller('mail-vanzelf', 120, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens mail-vanzelf');
  try {
    if (!mvStand.j || Date.now() - mvStand.op > 120000) {
      if (!mvStand.loopt) mvStand.loopt = mailVanzelf.overzicht().then(function (j) { mvStand.j = j; mvStand.op = Date.now(); }).finally(function () { mvStand.loopt = null; });
      await mvStand.loopt;
    }
  } catch (e) { logError('mail-vanzelf', e); return appWeiger(res, 500, 'fout op de pod', 'mail-vanzelf uitzondering'); }
  res._app.reden = 'mail vanzelf';
  return appStuur(res, 200, mvStand.j);
}
// Eén keer per nacht, na de sluitcontrole (mail-sluit.js roept hem aan): schrijft er iets in Gmail dat niet op de lijst staat? Dan één box-rij per
// onderdeel (geen melding aan David); de lijst in de app zegt het ook.
async function mailVanzelfWacht(boxNieuw) {
  if (!mailVanzelf || !rolPrimair()) return;
  const M = require(path.join(__dirname, 'mail-vanzelf.js')), v = M.vreemd((await mvWorkflows()).lijst);
  schrijfLog(S.nu() + ' mail-vanzelf vreemd=' + v.length);
  const t = ovisAms();
  for (const id of [...new Set(v.map(function (x) { return x.id; }))]) {
    if (!boxNieuw('vreemd-' + id)) continue;
    const w = v.filter(function (x) { return x.id === id; });
    ovisBoxRij('\n## [week] ' + t.klok + ' — n8n schrijft in Gmail buiten de lijst "Wat Socev met je mail doet" #mail-vanzelf\n- status: open\n- van: pod:mail-vanzelf — bevinding_id mail-vanzelf-' + id +
      '\n- wat ik zag: workflow ' + w[0].naam + ' (' + id + '), knoop ' + w.map(function (x) { return x.knoop; }).join(', ') + '\n- voorstel: hoort het zo (toestemmingenregister), zet het dan in mail-vanzelf.js (REGELS en SCHRIJFT); anders de knoop uit\n');
  }
}
// ── einde wv5044 ──
  return { appMailVanzelf, mailVanzelfWacht };
};
