'use strict';
// server-delen/gmail-concept.js — wv5083 (het Socev-lint, stap 5): Zoek en maak concept met een open vraag in plaats van een gok. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, VV, appAgendaApi, facturenLuikBytes, fs, gmailOpdracht, gmailVoorstelIo, harvesterClaude, logError, mailGesprekLees, mailStemGids, mailStemProfiel, mailconceptDoktersmaten, mailman, path, potVzConcept, potVzRegister, schrijfLog, voorwerkKind, voorwerkLuikIo, voorwerkOnderzoek } = S;
  // via S.<naam> (bestaat pas later in server.js, of verandert): conceptLeer, conceptVervangKaart, nu
// ── wv5083: logica en waarom in gmail-concept.js; het leesgereedschap van de schrijver in gmail-concept-luik.js. Hier de koppeling: lezen in beide postvakken (lees-luik), de vault, Davids stem, en
// het concept zetten over de twee bestaande wegen (privé: het mailconcept-luik met vervangen van een eigen, onaangeroerd concept; Doktersmaten: mailconceptDoktersmaten). Nooit versturen.
// Schakelaar GMAIL_OPDRACHT_DIR/concept.json {"aan": true}; ontbreekt = uit: dan start de knop een agent, zoals tot nu toe.
const GMAIL_CONCEPT_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht', GC_SCHRIJVER = 'claude-opus-5-6', GC_RUN_MS = 7 * 60000;
const KAN = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const extVan = function (n) { return (/\.([a-z0-9]{2,5})$/i.exec(String(n || '')) || ['', ''])[1].toLowerCase(); }, postvakLog = { prive: 'gmail:david', doktersmaten: 'gmail:groenhouten' };
const rekening = function (pv) { return pv === 'doktersmaten' ? { account: 'doktersmaten' } : {}; };
let gmailLees = null;   // wv5107: hetzelfde lezen (gesprek, luik, bijlagen) voor het snelle antwoord (server-delen/gmail-snel.js); los van de schakelaar van het concept
const gmailConcept = (function () {
  try {
    if (!gmailOpdracht || !gmailVoorstelIo || !mailman || typeof voorwerkOnderzoek !== 'function' || !fs.existsSync(path.join(__dirname, 'gmail-concept.js')) || !fs.existsSync(path.join(__dirname, 'gmail-concept-luik.js'))) return null;
    const G = require(path.join(__dirname, 'gmail-concept.js')), L = require(path.join(__dirname, 'gmail-concept-luik.js')), O = require(path.join(__dirname, 'mail-ontvangers.js')), basis = voorwerkLuikIo();
    const eigenAdres = function (a) { return O.EIGEN.includes(String(a || '').toLowerCase()); };
    const mailLees = async function (pv, id) {
      const m = await appAgendaApi(Object.assign({ actie: 'mail_lezen', id: String(id) }, rekening(pv)), { timeoutMs: 30000 });
      return m && String(m.id || '') === String(id) ? { id: m.id, van: m.van, aan: m.aan, cc: m.cc || '', onderwerp: m.onderwerp, datum: m.datum_lokaal || m.datum, tekst: typeof m.tekst === 'string' ? m.tekst : '' } : null;
    };
    const namen = async function (pv, id) { const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: id }, rekening(pv))), l = r && r.json && r.json.bijlagen; return (Array.isArray(l) ? l : []).filter(function (b) { return b && b.naam && !b.inline; }).map(function (b) { return b.naam; }); };
    const haal = async function (pv, id, naam) { const r = await facturenLuikBytes(Object.assign({ actie: 'mail_bijlage', id: id, naam: naam }, rekening(pv))); return r && r.bytes || null; };
    const alsTekst = async function (naam, buf) {
      const e = extVan(naam); if (['txt', 'csv', 'md', 'xml', 'ics', 'html'].includes(e)) return buf.toString('utf8');
      return e === 'pdf' ? voorwerkKind('pdftotext', ['-q', '-l', '20', '-layout', '-', '-'], buf, 30000) : e === 'docx' ? voorwerkKind('pandoc', ['-f', 'docx', '-t', 'plain', '--wrap=none'], buf, 30000) : '';
    };
    // Het gesprek, oud naar nieuw, zonder concepten; slot = alleen wat er voor dat moment was (meting)
    async function gesprek(pv, draad, slot) {
      const voor = slot ? Date.parse(slot.tot) : Infinity; let l, con = [];
      if (pv === 'prive') { const alle = (await mailGesprekLees(draad)).berichten; con = alle.filter(function (b) { return (b.labels || []).includes('DRAFT'); }).map(function (b) { return b.id; }); l = alle.filter(function (b) { return !con.includes(b.id); }).map(function (b) { return { id: b.id, thread_id: draad, van: b.van, aan: b.aan, cc: b.cc, datum: b.datum, onderwerp: b.onderwerp, tekst: b.tekst || '', labels: b.labels || [], bijlagen: (b.bijlagen || []).filter(function (x) { return x && x.naam && !x.inline; }).map(function (x) { return x.naam; }) }; }); }
      else { l = []; const log = mailman.postvakBerichten({ postvak: postvakLog[pv], draad: draad }); con = log.filter(function (b) { return b.concept; }).map(function (b) { return b.gmail_id; }); for (const b of log.filter(function (x) { return !x.concept && Date.parse(x.ontvangen) < voor; }).slice(-6)) { const m = await mailLees(pv, b.gmail_id); if (m) l.push(Object.assign(m, { thread_id: draad, labels: b.uit ? ['SENT'] : [], bijlagen: b.bijlagen.length ? await namen(pv, b.gmail_id) : [] })); } }
      return { berichten: l.filter(function (b) { return Date.parse(b.datum) < voor; }).sort(function (a, b) { return Date.parse(a.datum) - Date.parse(b.datum); }), concepten: con };
    }
    const luikIo = { nu: Date.now, eigenAdres, mailLees, bijlagen: namen,
      bijlageTekst: async function (pv, id, naam) { const b = await haal(pv, id, naam); return b ? alsTekst(naam, b) : ''; },
      mailZoek: async function (pv, q, max) { const j = await appAgendaApi(Object.assign({ actie: 'mail_zoeken', query: q, max: max }, rekening(pv)), { timeoutMs: 30000 }); if (!j || !Array.isArray(j.mails)) throw new Error('lees-luik: zoeken mislukt'); return j.mails.filter(function (m) { return !(m.labels || []).includes('DRAFT'); }); },
      vaultZoek: async function (woorden) {   // elk woord in de naam of in de tekst; alle woorden samen
        const per = await Promise.all(woorden.map(async function (w) {
          const a = await voorwerkKind('find', [VAULT, '-path', '*/.*', '-prune', '-o', '-type', 'f', '-iname', '*' + w.replace(/[*?\[\]\\]/g, '') + '*', '-print'], '', 20000), b = await voorwerkKind('grep', ['-rIl', '-i', '-F', '--include=*.md', '--exclude-dir=.*', '--', w, VAULT], '', 20000);
          return new Set((a + '\n' + b).split('\n').filter(Boolean));
        }));
        return Array.from(per[0]).filter(function (f) { return per.every(function (s) { return s.has(f); }); }).map(function (f) { let t = 0; try { t = fs.statSync(f).mtimeMs; } catch (e) { t = 0; } return { pad: path.relative(VAULT, f).split(path.sep).join('/'), mtime: t }; });
      },
      vaultTijd: async function (p) { return fs.statSync(path.join(VAULT, p)).mtimeMs; }, vaultLees: basis.vaultLees,
      agenda: async function (van, tot) { const j = await appAgendaApi({ actie: 'agenda', start: van, end: new Date(Date.parse(tot) + 86400000).toISOString().slice(0, 10) }); return (j && Array.isArray(j.events) ? j.events : []).filter(function (e) { return e && e.status !== 'cancelled'; }).map(function (e) { return { titel: e.titel, start: e.start, einde: e.einde, agenda: e.kalender, plek: e.locatie, updated: e.updated }; }); },
      contact: basis.contact, facturen: basis.facturen, nmbrs: basis.nmbrs };
    gmailLees = { gesprek: gesprek, luik: function (slot) { return L.maakLuik(luikIo, { slot: slot }); }, io: luikIo, eigenAdres: eigenAdres };
    // wv5304: het hele Doktersmaten-gesprek voor de patiënttoets van een concept uit zichzelf; onvolledig = gooien
    gmailLees.heel = function (draad) {
      return require(path.join(__dirname, 'mailconcept-vanzelf.js')).heelGesprek(draad, { log: function (d) { return mailman.postvakBerichten({ postvak: postvakLog.doktersmaten, draad: d }); },
        zoek: async function (q) { const j = await appAgendaApi({ actie: 'mail_zoeken', account: 'doktersmaten', query: q, max: 25 }, { timeoutMs: 30000 }); if (!j || j.fout || !Array.isArray(j.mails)) throw new Error('lees-luik: zoeken mislukt'); return j.mails; },
        mail: async function (id) { const m = await appAgendaApi({ actie: 'mail_lezen', account: 'doktersmaten', id: id }, { timeoutMs: 30000 }); return m && String(m.id || '') === id ? m : null; },
        namen: async function (id) { const r = await facturenLuikBytes({ actie: 'mail_bijlage', account: 'doktersmaten', id: id }), l = r && r.json && r.json.bijlagen; return Array.isArray(l) ? l.map(function (b) { return String(b && b.naam || ''); }) : null; } });
    };
    function stem(van, slot) {
      let gids = '', prof = '', corr = ''; const M = require(path.join(__dirname, 'mailvoorwerk.js'));
      try { gids = String(mailStemGids() || '').slice(0, 20000); } catch (e) { logError('gmail-concept', e); }
      if (!slot) try { prof = String(mailStemProfiel(van) || '').slice(0, 1200); } catch (e) { prof = ''; }
      try { corr = M.correctieRegels(String(VV().lees(path.join(VAULT, '00_Systeem', 'Mailstem - correcties van David.md'), 'utf8', { max: 262144 }) || '')); } catch (e) { corr = ''; }
      return (gids ? '\n\nSCHRIJFGIDS VOOR DAVIDS MAILSTEM (alleen toon en vorm; geen bron voor besluiten):\n' + gids : '') + (prof ? '\n\nZO SCHRIJFT DAVID AAN DEZE PERSOON (alleen de vorm):\n' + prof : '') + (corr ? '\n\nCORRECTIES VAN DAVID (gaan voor):\n' + corr : '');
    }
    // Het concept in het gesprek → { ok, aan, wie } of { ok: false, reden, zin }
    async function zet(x) {
      const o = O.ontvangers(x.berichten), n = x.berichten[x.berichten.length - 1], mis = function (reden, zin) { return { ok: false, reden: reden, zin: zin }; };
      const BESTAAT = 'Er staat al een concept in dit gesprek; verstuur dat of gooi het weg en druk dan op Opnieuw.', ONZEKER = 'Onzeker of het concept er staat; kijk onder deze mail.';
      if (!o || !o.aan.length) return mis('ontvangers', 'Socev weet niet aan wie dit antwoord moet; er staat nog niets klaar.');
      const onderwerp = O.antwoordOnderwerp(o.onderwerp || n.onderwerp) || 'Re: (geen onderwerp)', wie = String((/^\s*"?([^"<@]+?)"?\s*</.exec(String(n.van || '')) || ['', ''])[1]).trim().split(/\s+/)[0] || '', aan = o.aan.join(', '), cc = o.cc.join(', ');
      if (x.pv === 'doktersmaten') {
        const u = await mailconceptDoktersmaten({ aan: aan, cc: cc, onderwerp: onderwerp, concept: x.tekst, bijlagen: x.bijlagen, wie: wie }, x.draad), j = u && u.j || {};
        if (j.gemaakt) return j.bijlagen === x.bijlagen.length ? { ok: true, aan: aan, wie: wie } : mis('onvolledig', 'Het concept staat er, maar niet alle bijlagen hangen eraan. Kijk het na voordat je verstuurt.');
        return j.reden === 'bestaand_concept' ? mis('bestaand', BESTAAT) : j.reden === 'onbekend' ? mis('onzeker', ONZEKER) : mis('zetten', u && u.status === 429 ? 'Hooguit 10 concepten per uur in dit postvak; probeer het straks nog eens.' : 'Het concept lukte niet; er staat nog niets klaar.');
      }
      const body = Object.assign({ aan: aan, onderwerp: onderwerp, bericht: x.tekst, thread_id: x.draad }, cc ? { cc: cc } : {}, o.van ? { van: o.van } : {}, x.bijlagen.length ? { bijlagen: x.bijlagen } : {});
      let a = null; try { a = await potVzConcept(body); } catch (e) { logError('gmail-concept-zet', e); return mis('onzeker', ONZEKER); }
      const j = a && a.j || {};
      if (a && a.status === 409) {
        let k = null; try { k = await S.conceptVervangKaart(x.draad, body); } catch (e) { logError('gmail-concept-vervang', e); }
        return k && k.ok && k.direct ? { ok: true, aan: aan, wie: wie } : k && k.reden === 'onzeker' ? mis('onzeker', ONZEKER) : k && k.ok ? mis('kaart', 'Er staat al een concept van Socev; in Voor jou staat de knop om het te vervangen.') : mis('bestaand', BESTAAT);
      }
      if (!a || a.status !== 200 || j.ok !== true || !/^r-?[0-9]{5,25}$/.test(String(j.concept_id || ''))) return a && a.status >= 400 && a.status < 500 ? mis('zetten', 'Het concept lukte niet; er staat nog niets klaar.') : mis('onzeker', ONZEKER);
      const bn = x.bijlagen.map(function (b) { return b.naam.slice(0, 120); });
      try { potVzRegister(Object.assign({ aangemaakt: new Date().toISOString(), concept_id: j.concept_id, thread_id: String(j.thread_id || x.draad), aan: aan.slice(0, 500), onderwerp: onderwerp, hash: require('crypto').createHash('sha256').update(x.tekst).digest('hex'), tekens: x.tekst.length, bron: 'gmail-concept' }, wie ? { wie: wie } : {}, bn.length ? { bijlagen: bn } : {})); } catch (e) { logError('gmail-concept-register', e); }
      if (S.conceptLeer) try { const b = S.conceptLeer.bewaar({ concept_id: j.concept_id, draad: String(j.thread_id || x.draad), aan: aan, cc: cc, onderwerp: onderwerp, tekst: x.tekst, bron: 'gmail-concept', bijlagen: bn.length, bijlage_namen: bn }); if (b && b.ok) S.conceptLeer.merk(j.concept_id).catch(function (e) { logError('concept-leer-merk', e); }); } catch (e) { logError('concept-leer-bewaar', e); }
      return Number(j.bijlagen || 0) === bn.length ? { ok: true, aan: aan, wie: wie } : mis('onvolledig', 'Het concept staat er, maar niet alle bijlagen hangen eraan. Kijk het na voordat je verstuurt.');
    }
    return G.maak({ db: gmailOpdracht._db, fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); }, eigenAdres, gesprek, zet, mailLees,
      aan: function () { try { return JSON.parse(fs.readFileSync(path.join(GMAIL_CONCEPT_DIR, 'concept.json'), 'utf8')).aan === true; } catch (e) { return false; } },
      luik: function (slot) { return L.maakLuik(luikIo, { slot: slot }); },
      onderzoek: function (o) { return voorwerkOnderzoek(Object.assign({ door: 'david', script: 'gmail-concept-luik.js', model: GC_SCHRIJVER, effort: 'medium', ms: GC_RUN_MS }, o)); },
      claude: harvesterClaude, stem: stem,
      feiten: function (tekst, bronnen) { const f = O.feitenStrook(tekst, { draad: bronnen, stem: (function () { try { return mailStemGids(); } catch (e) { return ''; } })() }); return f.niet_onderbouwd.map(function (y) { return y.ruw; }); },
      nieuwer: function (pv, draad, id) { return pv === 'doktersmaten' ? gmailVoorstelIo.nieuwerBericht(pv, draad, id) : Promise.resolve(false); },   // privé las gesprek() net rechtstreeks uit Gmail
      bijlage: async function (b) {
        const e = extVan(b.naam); if (!KAN[e]) return null;
        const buf = b.pad ? VV().lees(path.join(VAULT, b.pad), null, { max: 11 * 1024 * 1024 }) : await haal(b.postvak, b.mail, b.naam);
        return buf && buf.length && buf.length <= 11 * 1024 * 1024 ? { naam: String(b.naam).slice(0, 200), mime: KAN[e], inhoud_base64: Buffer.from(buf).toString('base64') } : null;
      } });
  } catch (e) { logError('gmail-concept', e); return null; }
})();
// POST /smal/gmail-conceptproef (alleen API_SECRET): de meting van plan § 9. { postvak, draad, tot } → het concept zoals het toen geworden was, met de controle erbij. Zet niets neer, bewaart niets.
async function gmailConceptProef(d) {
  if (!gmailConcept) return { status: 404, j: { ok: false, fout: 'gmail-concept ontbreekt' } };
  if (!['prive', 'doktersmaten'].includes(d.postvak) || !/^[0-9a-f]{12,24}$/.test(String(d.draad || '')) || !Number.isFinite(Date.parse(d.tot || ''))) return { status: 400, j: { ok: false, fout: 'postvak, draad en tot (ISO) zijn nodig' } };
  try { return { status: 200, j: await gmailConcept.proef({ pv: d.postvak, draad: String(d.draad), tot: new Date(d.tot).toISOString() }) }; } catch (e) { logError('gmail-concept-proef', e); return { status: 500, j: { ok: false, fout: 'proef mislukt' } }; }
}
// ── einde wv5083 ──
  return { gmailConcept, gmailConceptProef, gmailLees };
};
