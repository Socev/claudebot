'use strict';
// server-delen/ovis-beleggen-fase-weekbericht.js — uit server.js geknipt (regels 27874–27942 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appAgendaApi, appSbRpc, beleggenApp, beleggenPeilTik, berichtIntern, fs, harvesterClaude, logError, loketOvergang, ovisAms, ovisBoxRij, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv2993: OVIS Beleggen fase 2 — weekbericht met nieuws (ontwerp mk-scripts/ovis-beleggen/fase2/ontwerp-fase2.md; David Ja 13-11 08:36:
// zondag 09:00, SEC-stukken zonder contactadres). Logica in beleggen-nieuws.js; hier de koppeling: ophalen via harvester.veiligHaal (alleen https/443,
// openbare adressen, ≤ 3 MB, tijdgrenzen) met een eigen user-agent ZONDER contactadres, weging via harvesterClaude (Sonnet, geen gereedschap),
// seintje via berichtIntern (bron beleggen-week, soort dag, sleutel per ISO-week), box-rij bij een bron die drie dagen faalt, hartslag
// 'beleggen-ophaal'. Eigen klok zoals weerAvondTik: elke 5 min, alleen echte pod met rol primair; werk alleen 06:40 (ophalen, eens per dag) en
// zondag 09:00 (weekronde); seintje alleen 07:00–22:00. Log: alleen aantallen (geen bedrijfsnamen, koppen of bedragen).
// wv3728 (besluit nr 138 / 2C38, David Ja 21-11 met vingerafdruk): de ochtendronde haalt eerst slotkoersen (api.nasdaq.com, onofficieel; alleen
// beurscode + datum), de ECB-wisselkoers en zoekt beurscode + SEC-nummer (efts.sec.gov, alleen de kale bedrijfsnaam); kaartjes gaan vanzelf aan.
// Op een dag waarop de ochtendronde al liep (na een uitrol) doet de eerste tik alleen de koersronde. GET /app/beleggen geeft stand.vandaag.
const BELEGGEN_UA = 'OVIS-Beleggen/1 (+https://socev.dev)';
const BELEGGEN_KOERS_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';   // wv3728
const beleggenNieuws = (function () {
  const p = path.join(__dirname, 'beleggen-nieuws.js');
  if (!beleggenApp || !fs.existsSync(p)) return null;
  try {
    const H = require(path.join(__dirname, 'harvester.js'));
    return require(p).maak({ beleggen: beleggenApp, leesFeed: H.leesFeed,
      haal: async function (url, accept) { const r = await H.veiligHaal(url, { ua: BELEGGEN_UA }, accept); return r.body; },
      // wv3728: slotkoersen (api.nasdaq.com hangt zonder browser-UA, gemeten 21-11); zelfde poort (https/443, openbaar adres, grenzen); alleen beurscode + datum in het adres
      haalKoers: async function (url, accept) { const r = await H.veiligHaal(url, { ua: BELEGGEN_KOERS_UA, koppen: H.NASDAQ_KOPPEN }, accept); return r.body; },
      claude: harvesterClaude, klok: ovisAms,
      bericht: async function (tekst, sleutel) {
        // wv3882 (2C59 fase 3): eerst het loket (avondeditie); het losse bericht pas weg als de regel al eens in een editie stond en de schuif aan is
        const l = await loketOvergang({ app: 'beleggen', onderwerp: 'week', laan: 'editie', editie: 'eerstvolgende', datum: ovisAms().datum, tekst: tekst, doel: { scherm: 'beleggen' } });
        if (l.overgezet) return { ok: true, loket: true };
        const r = await berichtIntern({ kanaal: 'hoofd', bron: 'beleggen-week', klasse: 'normaal', soort: 'dag', tekst: tekst, sleutel: sleutel });
        return { ok: !!(r && r.status === 200 && r.j && r.j.ok), id: r && r.j && r.j.id };
      },
      boxRij: function (t) { return ovisBoxRij(t); },
      hartslag: function (n, b) { return appSbRpc('mk_hartslag_stempel', { p_component: 'beleggen-ophaal', p_gemeten_rijen: n, p_bevindingen: b }); },
      log: function (o) { schrijfLog(S.nu() + ' beleggen-nieuws ' + velden(o)); } });
  } catch (e) { logError('beleggen-nieuws', new Error('laden faalde')); return null; }
})();
let beleggenNieuwsBezig = false;
async function beleggenNieuwsTik() {
  if (!beleggenNieuws || !SERVER_ECHT || !rolPrimair() || beleggenNieuwsBezig) return;
  beleggenNieuwsBezig = true;
  try { await beleggenNieuws.tik(); }
  catch (e) { logError('beleggen-nieuws', new Error('tik faalde')); }   // geen inhoud in de log
  finally { beleggenNieuwsBezig = false; }
  beleggenPeilTik();   // wv3757: na de koersronde, ook als die faalde (dan de laatst bekende koers met markering)
}
if (beleggenNieuws && SERVER_ECHT) { setInterval(function () { beleggenNieuwsTik(); }, 5 * 60000).unref(); }
// wv3758 (besluitenpagina nr 912 = L12, David Ja 21-11 13:19 met vingerafdruk): Beleggen zonder huiswerk. beleggen-mail.js leest de
// transactiebevestigingen van DEGIRO via het lees-luik (alleen lezen; hooguit eens per uur 07–23) en zet ze via de bestaande invoer in Beleggen;
// de ochtend na een aankoop één vraag in het gesprek (berichtIntern, bron beleggen-waarom, sleutel per dag, 08–21). Nooit DEGIRO, nooit handelen.
// Log: alleen aantallen. Ontwerp + review: mk-scripts/wv3758/ontwerp.md.
const beleggenMail = (function () {
  const p = path.join(__dirname, 'beleggen-mail.js');
  if (!beleggenApp || !fs.existsSync(p)) return null;
  try {
    return require(p).maak({ beleggen: beleggenApp,
      luik: function (body) { return appAgendaApi(body, { timeoutMs: 60000 }); },
      bericht: async function (tekst, sleutel) {
        const r = await berichtIntern({ kanaal: 'hoofd', bron: 'beleggen-waarom', klasse: 'normaal', soort: 'dag', tekst: tekst, sleutel: sleutel });
        return { ok: !!(r && r.status === 200 && r.j && r.j.ok) };
      },
      log: function (o) { schrijfLog(S.nu() + ' beleggen-mail ' + velden(o)); } });
  } catch (e) { logError('beleggen-mail', new Error('laden faalde')); return null; }
})();
let beleggenMailBezig = false;
async function beleggenMailTik() {
  if (!beleggenMail || !SERVER_ECHT || !rolPrimair() || beleggenMailBezig) return;
  beleggenMailBezig = true;
  try { await beleggenMail.tik(); }
  catch (e) { logError('beleggen-mail', new Error('tik faalde')); }   // geen inhoud in de log
  finally { beleggenMailBezig = false; }
}
if (beleggenMail && SERVER_ECHT) { setInterval(function () { beleggenMailTik(); }, 5 * 60000).unref(); }
  return { BELEGGEN_KOERS_UA, BELEGGEN_UA, beleggenMail, beleggenNieuws };
};
