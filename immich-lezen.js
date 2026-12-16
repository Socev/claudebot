'use strict';
// wv4859 (David 16-12-2026: "alles wat ik kan lezen ook door jou gelezen kan worden"): Socev had geen route naar Davids foto's in Immich
// (Olares; David ziet ze in Immich en MemoryLane). Dit is de leeskant van POST /smal/immich:
//   albums                                   alle albums: naam, aantal, periode, gedeeld, id (nieuwste periode eerst)
//   album  {album: <id|naam>}               de foto's van één album per maand (id, dag, tijd, plaats, video, favoriet), hooguit 200
//   zoek   {zoek?, persoon?, plaats?, van?, tot?, max ≤ 50, pagina?}
//                                            met zoek: Immich slimme zoek (op betekenis: "strand", "verjaardag met taart"); zonder: op
//                                            persoon/plaats/datum, nieuwste eerst. persoon = naam van een gezicht in Immich; plaats = stad, anders land
//   bekijk {id, maat?: groot|klein, beurt}   miniatuur (klein ± 250 px) of voorbeeld (groot ± 1440 px, standaard), NOOIT het origineel, als
//                                            bestand in de jobmap van die beurt (IO/<beurt>/immich-<id>-<maat>.<ext>) zodat Socev het met Read
//                                            bekijkt. Niet in out/: dat gaat als bijlage naar David. Zonder lopende beurt: alleen de link.
// ALLEEN LEZEN: alle verzoeken gaan door de witte lijst van immich.js (de echte grens; de kluissleutel heeft ruimere rechten). Geen upload,
// album, deellink of wijziging via deze route. GEEN eigen filter op inhoud (Davids lijnen 1-3): wat Immich teruggeeft, krijgt Socev; waar
// een foto staat (archief, vergrendeld) zegt het veld waar. Albumfoto's laten de prullenbak weg (bestaand gedrag van immich.albumFotos).
// Schrijven in de jobmap: alleen IO/<beurt> zelf (eigenaar = de pod; socev kan die map niet vervangen) met O_CREAT|O_EXCL|O_NOFOLLOW, dus
// nooit door een symlink heen; bestaat het bestand al als gewoon bestand, dan hergebruiken.
// o = { immich: client uit immich.js, io: IO-map, jobs: jobtabel, basis?: Immich-adres voor links, fs? }

const path = require('path');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BEURT_RE = /^[A-Za-z0-9_-]{6,64}$/;
const DAG_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;
const MAX_ALBUM = 200, MAX_ZOEK = 50, MAX_BEKIJK = 60;
const EXT = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

function u(x) { return typeof x === 'string' && UUID_RE.test(x); }
function geheel(v, min, max, standaard) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : standaard; }
function dag(x) { return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 10) : null; }
// 'JJJJ', 'JJJJ-MM' of 'JJJJ-MM-DD' → ISO-grens (van = begin, tot = einde van die periode); anders null
function grens(x, eind) {
  const s = String(x == null ? '' : x).trim();
  let j, m, d;
  const r = DAG_RE.exec(s);
  if (r) { j = +r[1]; m = +r[2]; d = r[3] ? +r[3] : null; } else if (/^\d{4}$/.test(s)) { j = +s; m = null; d = null; } else return null;
  if (j < 1900 || j > 2100 || (m !== null && (m < 1 || m > 12))) return null;
  if (d !== null && (d < 1 || d > new Date(Date.UTC(j, m, 0)).getUTCDate())) return null;   // Codex ZOU 2: geen 31 februari
  let t;
  if (!eind) t = Date.UTC(j, m === null ? 0 : m - 1, d === null ? 1 : d);
  else if (d !== null) t = Date.UTC(j, m - 1, d + 1) - 1;
  else if (m !== null) t = Date.UTC(j, m, 1) - 1;
  else t = Date.UTC(j + 1, 0, 1) - 1;
  const iso = new Date(t).toISOString();
  return Number.isFinite(t) ? iso : null;
}
function foutTekst(e) {
  if (!e) return 'onbekende fout';
  if (e.code === 'GEEN_SLEUTEL') return 'geen Immich-sleutel op de pod';
  if (e.code === 'NET') return 'Immich (Olares) is nu niet bereikbaar';
  if (e.code === 'HTTP') return 'Immich gaf HTTP ' + e.status;
  if (e.code === 'WITTE_LIJST') return 'dit verzoek staat niet op de leeslijst';
  if (e.code === 'GROOT') return 'antwoord van Immich te groot';
  if (e.code === 'SOORT') return 'Immich gaf geen beeld terug';
  return String(e.message || e).slice(0, 160);
}

function maak(o) {
  const im = o.immich, fs = o.fs || require('fs');
  const basis = String(o.basis || (im && im.basis) || '').replace(/\/+$/, '');
  const link = function (id) { return basis ? basis + '/photos/' + id : undefined; };

  async function alleAlbums() {
    const r = await im.verzoek('GET', '/api/albums');
    return (Array.isArray(r) ? r : []).filter(function (a) { return a && u(a.id); }).map(function (a) {
      return { id: a.id, naam: typeof a.albumName === 'string' ? a.albumName.slice(0, 200) : '', aantal: Number.isFinite(a.assetCount) ? a.assetCount : 0,
        van: dag(a.startDate), tot: dag(a.endDate), gedeeld: a.shared === true || undefined };
    });
  }
  async function albums() {
    const l = await alleAlbums();
    l.sort(function (a, b) { return String(b.van || '').localeCompare(String(a.van || '')) || a.naam.localeCompare(b.naam); });
    return { ok: true, aantal: l.length, albums: l };
  }
  async function album(d) {
    const x = String(d.album == null ? '' : d.album).trim();
    if (!x) return { ok: false, fout: 'album: geef een album-id of (deel van de) naam' };
    const l = await alleAlbums();
    let a = u(x) ? l.find(function (y) { return y.id === x; }) : null;
    if (!a) {
      const k = x.toLowerCase();
      const gelijk = l.filter(function (y) { return y.naam.toLowerCase() === k; });
      const deel = gelijk.length ? gelijk : l.filter(function (y) { return y.naam.toLowerCase().indexOf(k) >= 0; });
      if (!deel.length) return { ok: false, fout: 'geen album met die naam; vraag eerst albums op', aantal: 0 };
      if (deel.length > 1) return { ok: true, keuze: deel.slice(0, 30), aantal: 0, uitleg: 'meer albums passen; kies er een met het id' };
      a = deel[0];
    }
    const fotos = await im.albumFotos(a.id, geheel(d.max, 1, MAX_ALBUM, MAX_ALBUM));
    const per = new Map();
    fotos.forEach(function (f) {
      const m = f.dag ? f.dag.slice(0, 7) : 'onbekend';
      if (!per.has(m)) per.set(m, []);
      per.get(m).push({ id: f.id, dag: f.dag || undefined, tijd: f.tijd ? f.tijd.slice(11, 16) : undefined, plaats: f.plaats || undefined,
        video: f.beeld === false || undefined, duur: f.duur || undefined, fav: f.fav || undefined });
    });
    const maanden = Array.from(per.keys()).sort().map(function (m) { return { maand: m, aantal: per.get(m).length, fotos: per.get(m) }; });
    const totaal = Number.isFinite(fotos.totaal) ? fotos.totaal : fotos.length;
    return { ok: true, album: a, totaal: totaal, aantal: fotos.length, afgekapt: totaal > fotos.length || undefined, maanden: maanden };
  }
  async function zoek(d) {
    const tekst = String(d.zoek == null ? '' : d.zoek).trim().slice(0, 300);
    const persoon = String(d.persoon == null ? '' : d.persoon).trim().slice(0, 100);
    const plaats = String(d.plaats == null ? '' : d.plaats).trim().slice(0, 100);
    const van = d.van != null && d.van !== '' ? grens(d.van, false) : null;
    const tot = d.tot != null && d.tot !== '' ? grens(d.tot, true) : null;
    if ((d.van != null && d.van !== '' && !van) || (d.tot != null && d.tot !== '' && !tot)) return { ok: false, fout: 'van/tot: gebruik JJJJ, JJJJ-MM of JJJJ-MM-DD' };
    if (!tekst && !persoon && !plaats && !van && !tot) return { ok: false, fout: 'zoek: geef een zoektekst, persoon, plaats of periode' };
    const max = geheel(d.max, 1, MAX_ZOEK, 25), pagina = geheel(d.pagina, 1, 20, 1);
    let personen = [];
    if (persoon) {
      personen = (await im.zoekPersonen(persoon)).slice(0, 5);
      if (!personen.length) return { ok: true, aantal: 0, fotos: [], uitleg: 'Immich kent geen persoon met die naam (alleen gezichten die David in Immich een naam gaf); zoek dan op tekst of plaats' };
    }
    const x = { tekst: tekst || undefined, personen: personen.map(function (p) { return p.id; }), van: van || undefined, tot: tot || undefined, max: max, pagina: pagina };
    let r = await im.zoekFotos(Object.assign({ stad: plaats || undefined }, x));
    let plaatsAls = plaats ? 'stad' : undefined;
    if (plaats && !r.fotos.length) { r = await im.zoekFotos(Object.assign({ land: plaats }, x)); plaatsAls = 'land'; }
    r.fotos.forEach(function (f) { f.link = link(f.id); });
    return { ok: true, soort: tekst ? 'slim' : 'gegevens', personen: personen.length ? personen : undefined, plaats_als: plaatsAls,
      van: van ? van.slice(0, 10) : undefined, tot: tot ? tot.slice(0, 10) : undefined, pagina: pagina, aantal: r.fotos.length, volgende: r.volgende || undefined, fotos: r.fotos };
  }
  // De jobmap van een lopende beurt (IO/<beurt>), als echte map; anders null
  function jobmap(beurt) {
    if (typeof beurt !== 'string' || !BEURT_RE.test(beurt) || !o.jobs || !Object.hasOwn(o.jobs, beurt)) return null;
    const j = o.jobs[beurt];
    if (!j || j.status !== 'running') return null;
    const p = path.join(o.io, beurt);
    try { const st = fs.lstatSync(p); return st.isDirectory() ? p : null; } catch (e) { return null; }
  }
  async function bekijk(d) {
    const id = String(d.id || '');
    if (!u(id)) return { ok: false, fout: 'bekijk: geef het id van een foto' };
    const maat = d.maat === 'klein' ? 'klein' : 'groot';
    const map = jobmap(d.beurt);
    if (!map) return { ok: false, fout: 'bekijk kan alleen binnen een lopende beurt (geef beurt = SOCEV_BEURT mee, in een agent SOCEV_AGENT_RUN); hier is de link', link: link(id) };
    let namen = [];
    try { namen = fs.readdirSync(map).filter(function (n) { return n.indexOf('immich-') === 0; }); } catch (e) { /* leeg */ }
    const bestaand = namen.find(function (n) { return n.indexOf('immich-' + id + '-' + maat + '.') === 0; });
    if (bestaand) {
      const p = path.join(map, bestaand);
      try { const st = fs.lstatSync(p); if (st.isFile()) return { ok: true, pad: p, bytes: st.size, maat: maat, link: link(id), opnieuw: true }; } catch (e) { /* door */ }
      return { ok: false, fout: 'bestand bestaat al maar is geen gewoon bestand', link: link(id) };
    }
    if (namen.length >= MAX_BEKIJK) return { ok: false, fout: 'al ' + MAX_BEKIJK + " foto's bekeken in deze beurt; geef David de links", link: link(id) };
    const b = await im.beeld(id, maat);
    const ext = EXT[b.mime];
    if (!ext) return { ok: false, fout: 'Immich gaf geen jpg, webp of png', link: link(id) };
    const p = path.join(map, 'immich-' + id + '-' + maat + '.' + ext);
    let fd;
    try { fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o640); }
    catch (e) { return { ok: false, fout: e.code === 'EEXIST' ? 'bestand bestaat al (vraag opnieuw)' : 'kon niet schrijven in de jobmap', link: link(id) }; }
    // 0640 los gezet (umask): met de standaard-ACL van een socev-jobmap krijgt socev via de ACL-mask alleen r-- (lezen, niet schrijven)
    let goed = false;
    try { fs.fchmodSync(fd, 0o640); let w = 0; while (w < b.data.length) w += fs.writeSync(fd, b.data, w, b.data.length - w); goed = true; }
    finally { fs.closeSync(fd); if (!goed) { try { fs.unlinkSync(p); } catch (e) { /* weg */ } } }   // Codex ZOU 1: geen half bestand achterlaten
    return { ok: true, pad: p, bytes: b.data.length, mime: b.mime, maat: maat, link: link(id) };
  }

  async function actie(d) {
    d = d || {};
    if (!im) return { ok: false, fout: 'Immich-koppeling zit niet in deze pod' };
    const op = String(d.opdracht || 'albums');
    try {
      if (op === 'albums') return await albums();
      if (op === 'album') return await album(d);
      if (op === 'zoek') return await zoek(d);
      if (op === 'bekijk') return await bekijk(d);
      return { ok: false, fout: 'opdracht moet albums, album, zoek of bekijk zijn' };
    } catch (e) { return { ok: false, fout: foutTekst(e) }; }
  }
  return { actie: actie, albums: albums, album: album, zoek: zoek, bekijk: bekijk };
}

module.exports = { maak: maak, grens: grens, MAX_BEKIJK: MAX_BEKIJK };
