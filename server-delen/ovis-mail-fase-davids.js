'use strict';
// server-delen/ovis-mail-fase-davids.js — uit server.js geknipt (regels 23919–23951 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAgendaApi, datums, fs, logError, mailIntakeStukken, mailVoorwerk, mailman, mailmanIntakeOpen, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): mailAppLuikBytes, mailAppPasMaak, mailAppTodoist, mailAppToestemming, mailSluitMod
// ── wv3077: OVIS Mail fase 1 — Davids eigen privé-Gmail in de Mail-App, met de laag van Socev erover (mail-app.js; plan vault
// "01_Ontwikkeling/OVIS Mail - opnieuw bekeken (Fable 5.2, 14-11-2026).md"). Hier alleen de koppeling: het leesluik (mail_lijst,
// mail_gesprek, mail_bijlage; alleen lezen), MailMans zaakregister (mailLaag, mailRegel, mailNaar), het voorwerk (lijst, kandidaat), de
// patiëntpoort, de datumdetector en Todoist (één taak op Davids tik met het bestaande token). Mailtekst gaat alleen door het geheugen naar
// de App: niets op schijf, in het log alleen de route en de map (nooit de zoekvraag, een onderwerp of tekst).
const mailApp = (function () {
  const p = path.join(__dirname, 'mail-app.js');
  if (!fs.existsSync(p) || !mailman || typeof mailman.mailLaag !== 'function') return null;
  try {
    const MV = fs.existsSync(path.join(__dirname, 'mailvoorwerk.js')) ? require(path.join(__dirname, 'mailvoorwerk.js')) : null;
    return require(p).maak({ fout: logError,
      luik: function (body) { return appAgendaApi(Object.assign({ voorrang: true }, body), { timeoutMs: 20000 }); },
      bijlage: function (b) { return S.mailAppLuikBytes(b); },
      mailman: mailman,
      voorwerkLijst: function (draden) { return typeof mailVoorwerk !== 'undefined' && mailVoorwerk ? mailVoorwerk.lijst(draden) : {}; },   // typeof: de UI-toets laadt dit blok los
      voorwerkKan: function (draden) {
        const uit = {};
        if (!MV || typeof mailman.voorwerkBron !== 'function') return uit;
        const n = Date.now();
        for (const dr of draden.slice(0, 60)) { const z = mailman.voorwerkBron({ draad: dr })[0]; if (z && MV.kandidaat(z, n, false).ok) uit[dr] = true; }
        return uit;
      },
      intakeStuk: function (draad) { return typeof mailIntakeStukken === 'function' ? mailIntakeStukken(mailmanIntakeOpen(), [draad]).get(draad) || null : null; },
      poort: function (stuk) { return require(path.join(__dirname, 'intake', 'patientpoort.js')).beoordeel(stuk); },
      datums: async function (d) { if (typeof datums === 'undefined' || !datums) return []; const r = await datums.verwerk({ tekst: d.tekst, anker: d.anker }); return r.status === 200 && r.j && Array.isArray(r.j.treffers) ? r.j.treffers : []; },
      todoist: function (b) { return S.mailAppTodoist(b); },
      labelIds: function () { return typeof mailman.mailLabelIds === 'function' ? mailman.mailLabelIds() : null; },   // wv3090 fase 1b
      toestemming: function () { return S.mailAppToestemming(); },
      pas: function (x) { return S.mailAppPasMaak(x); },
      // wv3091: een gelukte terugzetting in de inbox haalt het gesprek van de lijst "Niet in je inbox gekomen" (typeof/try: de UI-toets laadt dit blok los)
      sluitKlaar: function (t) { try { const ms = typeof S.mailSluitMod === 'function' ? S.mailSluitMod() : null; if (ms) ms.klaar({ draad: t, hoe: 'terug' }); } catch (e) { logError('mail-sluit-klaar', e); } } });
  } catch (e) { logError('mail-app', e); return null; }
})();
  return { mailApp };
};
