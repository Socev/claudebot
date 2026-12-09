'use strict';
// server-delen/stuk-toevoegen-nza-gesprek.js — uit server.js geknipt (regels 28010–28049 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appLogSchrijf, appSbRpc, crypto, fs, logError, mkBlokVoor, path, schrijfLog, serverPad, serverProefDeel, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv4223 (besluitenpagina nr 935 = L35): een stuk toevoegen door het in het NZa-gesprek te sturen (nza-stuk.js; ontwerp + review
// mk-scripts/wv4223). Kopie buiten de vault + één werkvoorraadrij; de machinekamer volgt de route van het hoofdkanaal (raw_input DBH →
// verwerk-raw-input → Bronnen → stukken.json → bouw-index) en meldt terug via POST /nza/stuk-klaar; de pod zet één regel in het gesprek.
const NZA_STUK = (function () {
  const p = path.join(__dirname, 'nza-stuk.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ dir: serverPad('nza-app-in', process.env.NZA_APP_IN, '/opt/data/ovis-nza/app-in', serverProefDeel('nza/app-in')) }); }
  catch (e) { logError('nza-stuk', new Error('laden faalde')); return null; }
})();
async function nzaStukIn(upload, bh) {
  if (!NZA_STUK) return { fout: 'module' };
  const id = NZA_STUK.idVan(bh);
  let z0;
  try {
    try { NZA_STUK.opruim(); } catch (e) { logError('nza-stuk-opruim', e); }
    z0 = NZA_STUK.zet(id, upload.lijst.map(function (x) { return { van: path.join(upload.dir, String(x.n)), naam: x.doel, grootte: x.grootte }; }));
  } catch (e) { logError('nza-stuk-zet', e); NZA_STUK.weg(id); return { fout: 'kopie' }; }
  let z;
  try {
    z = await appSbRpc('mk_werkvoorraad_zet', { p_label: 'machinekamer:nza-stuk-' + id, p_prompt: mkBlokVoor(NZA_STUK.opdracht(id, z0.meta)), p_status: 'open',
      p_volgorde: 30, p_max_minuten: 60,
      p_samenvatting: 'OVIS NZa: David stuurde ' + (z0.meta.bestanden.length === 1 ? 'een stuk' : z0.meta.bestanden.length + ' stukken') + ' in het NZa-gesprek; in het dossier zetten en terugmelden',
      p_notitie: 'pod wv4223: bijlage in het NZa-gesprek (' + id + ')' }, 20000);
  } catch (e) { logError('nza-stuk-rij', e); z = null; }
  if (!z || !z.ok || !z.id) { if (z0.nieuw) NZA_STUK.weg(id); return { fout: 'rij' }; }
  try { await appSbRpc('mk_werkvoorraad_herkomst', { p_id: z.id, p_herkomst: 'david' }); } catch (e) { logError('nza-stuk-rij', e); }
  schrijfLog(S.nu() + ' nza-stuk ' + velden({ id: id, bestanden: z0.meta.bestanden.length, rij: z.id, al: z.bestond ? 'ja' : 'nee' }));
  return { id: id, meta: z0.meta, rij: z.id };
}
async function nzaStukKlaar(d) {
  if (!NZA_STUK) return { status: 404, j: { ok: false, fout: 'niet in deze versie' } };
  const r = NZA_STUK.klaar(d);
  if (r.status !== 200) return r;
  const goed = await appLogSchrijf('ovis-nza', { t: new Date().toISOString(), job_id: crypto.randomBytes(8).toString('hex'), soort: 'socev', bron: 'dossier',
    klasse: 'normaal', tekst: '', antwoord: r.regel, ok: true, bestanden: [] });
  if (!goed) return { status: 500, j: { ok: false, fout: 'gesprek niet schrijfbaar' } };
  try { r.klaar(); } catch (e) { logError('nza-stuk-klaar', e); }
  schrijfLog(S.nu() + ' nza-stuk-klaar ' + velden({ id: String(d.id), status: r.j.status }));
  return r;
}
  return { NZA_STUK, nzaStukIn, nzaStukKlaar };
};
