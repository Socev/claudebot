'use strict';
// server-delen/mail-sluit.js — uit server.js geknipt (regels 27668–27756 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { MAILMAN_DIR, SERVER_ECHT, appAgendaApi, foutOfKapot, fs, logError, mailman, ochtendBufferZet, ovisAms, ovisBoxRij, path, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): mailVanzelfWacht, CR_CONTACTEN_WF, nu, crPost
// ── wv3091: OVIS Mail fase 2 — de nachtelijke sluitcontrole en de lijst "Niet in je inbox gekomen" (mail-sluit.js; plan § 3.2–3.3). Eén keer
// per nacht (00:30–06:30, primaire kant, hooguit 3 pogingen) sluit de pod gisteren en herziet de twee dagen ervoor: elk binnengekomen gesprek
// is door David afgehandeld, door Socev weggezet, in de inbox, of staat op de lijst (met waarom). Alleen lezen via het leesluik (mail_dag).
// Staat in MAILMAN_DIR/sluit.json (600; 14 dagen; afzender en onderwerp alleen van lijstgesprekken, na de patiëntpoort). Eén regel in het
// ochtendbericht (ochtend_buffer, bron 'mail') alleen voor gesprekken die nieuw op de lijst kwamen; een storing (MailMan zag mail niet, of
// de controle lukte niet) = één box-rij. Log alleen tellingen.
const MAIL_SLUIT_PAD = path.join(MAILMAN_DIR, 'sluit.json');
async function mailSluitBekend(adres) {
  try { if (mailman.mailVerzondenAan(adres)) return true; } catch (e) { logError('mail-sluit-verzonden', e); }
  const j = await S.crPost(S.CR_CONTACTEN_WF, 'Webhook zoek', 'crContactenUrl', process.env.SUPABASE_RPC_CONTACTEN, { q: adres, limiet: 5 });
  if (!j || j.ok === false || !Array.isArray(j.treffers)) throw new Error('contacten gaven geen antwoord');
  return j.treffers.some(function (t) {
    const alle = (JSON.stringify([t && t.emails_plat, t && t.email_primair]).toLowerCase().match(/[^\s"',;<>\[\]{}]+@[^\s"',;<>\[\]{}]+/g) || []);
    return alle.indexOf(String(adres).toLowerCase()) >= 0;
  });
}
const mailSluit = (function () {
  const p = path.join(__dirname, 'mail-sluit.js');
  if (!fs.existsSync(p) || !mailman || typeof mailman.mailSluitBron !== 'function') return null;
  try {
    return require(p).maak({ fout: typeof foutOfKapot === 'function' ? foutOfKapot : logError,
      luik: function (body) { return appAgendaApi(body, { timeoutMs: 120000 }); },
      mailman: mailman,
      poort: function (stuk) { return require(path.join(__dirname, 'intake', 'patientpoort.js')).beoordeel(stuk); },
      bekend: mailSluitBekend,
      // B137: alleen 'bestaat niet' = null (lege staat); een leesfout of kapot JSON gooit (mail-sluit.js schrijft dan niets terug), met één kopie
      // van het kapotte bestand ernaast (sluit.json.kapot-<mtime>)
      lees: function () {
        let t;
        try { t = fs.readFileSync(MAIL_SLUIT_PAD, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
        try { const j = JSON.parse(t); if (j === null) throw new Error('null'); return j; }   // Codex MOET 1: alleen een ontbrekend bestand is null
        catch (e) {
          try { const apart = MAIL_SLUIT_PAD + '.kapot-' + Math.floor(fs.statSync(MAIL_SLUIT_PAD).mtimeMs); if (!fs.existsSync(apart)) fs.copyFileSync(MAIL_SLUIT_PAD, apart, fs.constants.COPYFILE_EXCL); } catch (x) {}
          throw Object.assign(new Error('sluit.json kapot'), { code: 'KAPOT' });
        }
      },
      schrijf: function (st) { const t = MAIL_SLUIT_PAD + '.tmp'; fs.writeFileSync(t, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(t, MAIL_SLUIT_PAD); } });
  } catch (e) { logError('mail-sluit', e); return null; }
})();
// via een functie (niet typeof op de const): de UI-toets laadt dit blok later in dezelfde vm, en een al geoptimaliseerde aanroeper ziet een
// later gedeclareerde const dan niet (gemeten 15-11); in de pod zelf is het gewoon de module
function mailSluitMod() { try { return mailSluit; } catch (e) { return null; } }
function mailSluitInfo() { if (!mailSluit) return { aan: false }; try { return mailSluit.info(); } catch (e) { return { aan: true, fout: true }; } }
// wv3881 (fase 2f): de bufferrij bron mail via de ene schrijver ochtendBufferZet (redactie-loket)
const mailSluitStand = { dag: '', pogingen: 0, ochtendPogingen: 0, bezig: false };
async function mailSluitTik() {
  if (!mailSluit || mailSluitStand.bezig || !rolPrimair()) return;
  const t = ovisAms(), m = t.uur * 60 + t.min;
  if (m < 30 || m > 390) return;   // 00:30–06:30: na middernacht, vóór het ochtendbericht (07:00)
  if (mailSluitStand.dag !== t.datum) { mailSluitStand.dag = t.datum; mailSluitStand.pogingen = 0; mailSluitStand.ochtendPogingen = 0; }
  mailSluitStand.bezig = true;
  try {
    const l = mailSluitInfo().laatste;
    const gedaan = !!(l && l.ok && l.op && mailSluitDag(Date.parse(l.op)) === t.datum);   // vannacht al geslaagd (ook na een herstart)
    if (!gedaan && mailSluitStand.pogingen < 3) {
      mailSluitStand.pogingen++;
      let r = null;
      try { r = await mailSluit.ronde(); } catch (e) { logError('mail-sluit-ronde', e); r = null; }
      const tel = r ? r.dagen.map(function (d) { return d.dag + ':' + d.tel.binnen + '/' + d.tel.lijst + (d.compleet ? '' : '?'); }).join(',') : '-';
      schrijfLog(S.nu() + ' mail-sluit poging=' + mailSluitStand.pogingen + ' ok=' + !!(r && r.ok) + ' dagen=' + tel + ' nieuw=' + (r ? r.nieuw.length : 0) + ' mist=' + (r ? r.mist : 0));
      if (r && r.mist > 0 && mailSluit.boxNieuw('mist-' + t.datum)) {
        ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Mail sluitcontrole: MailMan zag ' + r.mist + ' gesprek(ken) niet #ovis-mail-sluit\n- status: open\n- van: pod:mail-sluit — bevinding_id mail-sluit-mist-' + t.datum +
          '\n- wat ik zag: in de laatste drie dagen ' + r.mist + ' gesprek(ken) buiten de inbox, niet in spam of prullenbak, zonder besluit van MailMan (alleen tellingen; de gesprekken staan in de app onder ⚙ › Wat Socev met je mail doet)\n- voorstel: rondes van AI - MailMan nalopen (tabel ronde in mailman.sqlite, volledig/afgekapt) en /health mail_sluit\n');
      }
      // review wv3091 MOET 1: ook een onvolledige uitkomst (ok false) telt als mislukt; na 3 pogingen één box-rij
      // B137: een kapotte sluit.json heeft al een eigen box-rij (foutOfKapot); dan niet nog eens een nachtrij
      if ((!r || !r.ok) && mailSluitStand.pogingen >= 3 && !mailSluitInfo().kapot && mailSluit.boxNieuw('fout-' + t.datum)) {
        ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Mail sluitcontrole lukte vannacht niet (volledig) #ovis-mail-sluit\n- status: open\n- van: pod:mail-sluit — bevinding_id mail-sluit-fout-' + t.datum +
          '\n- wat ik zag: 3 pogingen zonder volledige uitkomst (leesluik mail_dag, MailMan of de contacten); wat wel lukte staat op de lijst, een eerdere volledige uitkomst van een dag blijft staan\n- voorstel: api.log (mail-sluit) en errors.log nalopen; n8n AI - Agenda-Wachter API actie mail_dag\n');
      }
    }
    if (typeof S.mailVanzelfWacht === 'function' && mailSluitStand.vreemd !== t.datum && t.uur >= 3) {   // wv5044: na de n8n-kopie van 02:45; schrijft er iets in Gmail dat niet op de lijst staat?
      mailSluitStand.vreemd = t.datum;
      try { await S.mailVanzelfWacht(mailSluit.boxNieuw); } catch (e) { logError('mail-vanzelf-wacht', e); }
    }
    // review wv3091 MOET 4: de ochtendregel los van de ronde bezorgen, opnieuw tot hij in de buffer staat (hooguit 6 keer per nacht)
    const o = mailSluit.ochtendOpen();
    if (o && mailSluitStand.ochtendPogingen < 6) {
      mailSluitStand.ochtendPogingen++;
      try { await ochtendBufferZet('mail', t.datum, o.tekst); mailSluit.ochtendGezet(); schrijfLog(S.nu() + ' mail-sluit ochtendregel gezet n=' + o.draden.length); }
      catch (e) {
        logError('mail-sluit-ochtend', e);
        if (mailSluitStand.ochtendPogingen >= 6 && mailSluit.boxNieuw('ochtend-' + t.datum)) {
          ovisBoxRij('\n## [log] ' + t.klok + ' — OVIS Mail: ochtendregel niet in de buffer gekomen #ovis-mail-sluit\n- status: open\n- van: pod:mail-sluit — bevinding_id mail-sluit-ochtend-' + t.datum +
            '\n- wat ik zag: 6 pogingen om de regel (' + o.draden.length + ' gesprek(ken) niet in de inbox) in ochtend_buffer te zetten mislukten; de lijst in de app is er wel\n- voorstel: n8n Data Table ochtend_buffer en errors.log (mail-sluit-ochtend)\n');
        }
      }
    }
  } finally { mailSluitStand.bezig = false; }
}
function mailSluitDag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
if (mailSluit && SERVER_ECHT) { setInterval(function () { mailSluitTik().catch(function (e) { logError('mail-sluit-tik', e); }); }, 10 * 60000).unref(); }
// ── einde wv3091 ──
  return { mailSluitInfo, mailSluitMod };
};
