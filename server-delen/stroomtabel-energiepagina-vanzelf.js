'use strict';
// server-delen/stroomtabel-energiepagina-vanzelf.js — uit server.js geknipt (regels 30202–30248 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { FACTUREN_DIR, KLOKKEN_DIR, VAULT, VV, facturenKoerier, facturenMagOpenen, facturenMod, fs, logError, ovisAms, ovisBoxRij, path, rolPrimair, schrijfLog, tibberUurDraai, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appFinCache, nu
// ── wv2704: stroomtabel op de energiepagina vanzelf bij (Financiën › Uitgaven › Stroom, wv2700) ─────────────────────────────────────
// WAAROM. De maandtabel op 20_Prive/Financien/Energieverbruik thuis (Tibber).md was eenmalig gevuld (t/m okt 2026); zonder bijwerken loopt
// de post Stroom vanaf december achter. HOE. Eén keer per dag na de bankronde (zoals de Tibber-ronde): stroom-tabel.js leest de Tibber-
// facturen van de laatste 120 dagen uit facturen.sqlite (alleen lezen, privé, niet 'geen factuur'), haalt kWh en kale prijs uit de
// PDF-tekst (pdftotext van de koerier, vluchtig) en zet een maand die nog niet in de tabel staat erbij via vault-veilig wijzig. Een
// afwijkende bestaande rij of een onleesbare factuur: niets schrijven, één box-rij per geval (#stroomtabel). Geen netwerk, geen bedrag in
// een log. Staat (dag, gemelde gevallen, laatste uitkomst zonder bedragen) in KLOKKEN_DIR/stroom-tabel.json.
// Lui geladen en zonder top-level verwijzingen: dit stuk staat in het knipsel van test/tibber-uur.sh (vm zonder KLOKKEN_DIR).
let stroomTabelMod;   // undefined = nog niet geprobeerd, null = niet in deze release
let stroomTabelBezig = false;
function stroomTabelM() {
  if (stroomTabelMod !== undefined) return stroomTabelMod;
  stroomTabelMod = null;
  try { const p = path.join(__dirname, 'stroom-tabel.js'); if (fs.existsSync(p)) stroomTabelMod = require(p); } catch (e) { logError('stroom-tabel', e); }
  return stroomTabelMod;
}
function stroomTabelStaatPad() { return path.join(KLOKKEN_DIR, 'stroom-tabel.json'); }
function stroomTabelStaat() { try { return JSON.parse(fs.readFileSync(stroomTabelStaatPad(), 'utf8')); } catch (e) { return null; } }
function stroomTabelNaBankRonde() {
  const stroomTabel = stroomTabelM();
  if (!stroomTabel || !facturenMod || !facturenKoerier || stroomTabelBezig || !facturenMagOpenen()) return;
  const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const vorige = stroomTabelStaat();
  if (vorige && vorige.dag === dag) return;
  stroomTabelBezig = true;
  let fdb = null;
  stroomTabel.ronde({
    openFacturen: function () { fdb = facturenMod.open(FACTUREN_DIR, { alleenLezen: true }); const f = fdb; return { db: f.db, sluit: function () { facturenMod.sluit(f); } }; },
    stukLees: function (sha) { return facturenMod.stukLees(fdb, sha); },
    pdfNaarTekst: function (buf) { return facturenKoerier.pdfNaarTekst(buf); },
    vaultWijzig: function (fn) { return VV().wijzig(path.join(VAULT, stroomTabel.P_ENERGIE), fn, { krimpGrens: true }); },
    boxRij: ovisBoxRij, staatLees: stroomTabelStaat,
    staatZet: function (o) { const d = stroomTabelStaatPad(), t = d + '.tmp'; fs.mkdirSync(KLOKKEN_DIR, { recursive: true }); fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, d); },
    ams: function () { const t = ovisAms(); return { datum: dag, klok: t.klok }; }
  }).then(function (u) {
    schrijfLog(S.nu() + ' stroom-tabel ' + velden({ ok: u.ok, facturen: u.facturen, erbij: (u.toegevoegd || []).join(','), twijfel: (u.twijfel || []).join(','), reden: u.reden || '' }));
    if (u.toegevoegd && u.toegevoegd.length) S.appFinCache = null;
  }).catch(function (e) { logError('stroom-tabel', e); }).finally(function () { stroomTabelBezig = false; fdb = null; });
}
// POST /smal/tibber: alleen nog de uurronde (wv2707). De Data API-opdrachten (link, ronde, apparaten, stand) zijn sinds wv3930 weg.
async function tibberSmal(d, wie) {
  if (!wie || !wie.mk) return { status: 403, j: { ok: false, fout: 'tibber alleen vanuit de machinekamer (API_SECRET)' } };
  if (String(d.opdracht || '') !== 'uur') return { status: 400, j: { ok: false, fout: 'opdracht: uur (laadhistorie per auto staat sinds 22-11-2026 uit)' } };
  if (!rolPrimair()) return { status: 409, j: { ok: false, fout: 'Socev draait nu op de reservekant' } };
  const u = await tibberUurDraai('machinekamer');
  return { status: u.reden === 'bezig' ? 409 : u.reden === 'module' ? 404 : 200, j: u };
}
  return { stroomTabelNaBankRonde, tibberSmal };
};
