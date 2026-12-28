'use strict';
// drie-d.js — wv5296 (David 28-12-2026: "OVIS 3D - waar jij 3D-modellen bijhoudt. Klein en groot ... Als catalogus"): kern van Apps › 3D.
// WAAROM. Davids 3D-modellen (gebouwen, voorwerpen, dingen voor de 3D-printer) lagen verspreid over mappen en sites. HOE. Eén map per model in
// DRIE_D_DIR: <id>/model.json, <id>/plaatje.webp en <id>/b/<sha256>. Bestanden zijn op inhoud genoemd en worden nooit overschreven of gewist;
// een nieuwe versie komt erbij en de oude blijft. Weg = alleen verborgen (weg: true), met Zet terug. Geen namen of adressen van modellen in deze
// repo (die is openbaar): de vulling staat op de pod (mk-scripts/wv5296/zaai.js). Routes: server-delen/drie-d.js. Bouwplan: vault 01_Ontwikkeling.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const ID = /^[a-f0-9]{10}$/, B = /^[a-f0-9]{16}$/;
const SOORTEN = ['gebouw', 'voorwerp', 'print'], STANDEN = ['', 'bezig', 'klaar', 'geprint'];
const BESTAND_MAX = 200 * 1024 * 1024, PER_KEER = 10, MODELLEN_MAX = 500, VERSIES_MAX = 100, PLAATJE_MAX = 44 * 1024;
const TOONBAAR = ['glb', '3mf', 'stl', 'obj', 'step', 'stp'];   // volgorde = voorkeur voor het voorbeeld (glb en 3mf dragen kleur)

const regel = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const tekst = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, n);
const naamUit = (n) => regel(String(n || '').replace(/[\/\\]/g, '_'), 120) || 'bestand';
const extVan = (n) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(n)); return m ? m[1].toLowerCase() : ''; };
// Een link van David: alleen https; het Claude-ontwerp alleen op Claude zelf (de app zet er een knop "Verder bewerken in Claude" op).
function link(v, claude) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || s.length > 500) return null;
  if (claude && !/^(?:www\.)?claude\.(?:ai|site)$/.test(u.hostname)) return null;
  return u.href;
}

function leesModel(dir, id) {
  if (!ID.test(String(id))) return null;
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, id, 'model.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return m && m.id === id && Array.isArray(m.versies) ? m : null;
}
function schrijf(dir, m) {
  const p = path.join(dir, m.id, 'model.json'), tmp = p + '.' + crypto.randomBytes(4).toString('hex');
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeSync(fd, JSON.stringify(m, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, p);
}
function ids(dir) { try { return fs.readdirSync(dir).filter((n) => ID.test(n)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
// Eén kapotte model.json houdt de catalogus niet tegen: hij wordt geteld (kapot) en de rest staat er gewoon.
function alle(dir) {
  const uit = [], kapot = [];
  for (const id of ids(dir)) { let m = null; try { m = leesModel(dir, id); } catch (e) { m = null; } if (m) uit.push(m); else if (fs.existsSync(path.join(dir, id, 'model.json'))) kapot.push(id); }
  uit.sort((a, b) => String(b.bijgewerkt).localeCompare(String(a.bijgewerkt)) || a.naam.localeCompare(b.naam, 'nl'));
  return { modellen: uit, kapot };
}
const laatste = (m) => m.versies[m.versies.length - 1] || null;
function toonKies(bestanden) {
  for (const e of TOONBAAR) { const b = bestanden.find((x) => x.ext === e); if (b) return b.b; }
  return null;
}
function plaatjeStand(dir, id) { try { const st = fs.statSync(path.join(dir, id, 'plaatje.webp')); return Math.round(st.mtimeMs); } catch (e) { return 0; } }
// Wat de app krijgt: het hele model, met het tijdstip van het plaatje (0 = nog geen plaatje; de app maakt er dan een).
function voorApp(dir, m) { return Object.assign({}, m, { plaatje: plaatjeStand(dir, m.id), versies: m.versies.map((v) => { const u = Object.assign({}, v); delete u.beurt; return u; }) }); }

function velden(d, oud) {
  const o = oud || {}, uit = {};
  const heeft = (k) => d && Object.prototype.hasOwnProperty.call(d, k);
  uit.naam = heeft('naam') ? regel(d.naam, 80) : o.naam || '';
  if (!uit.naam) return { ok: false, fout: 'geef het model een naam' };
  uit.soort = heeft('soort') ? String(d.soort) : o.soort || 'voorwerp';
  if (SOORTEN.indexOf(uit.soort) < 0) return { ok: false, fout: 'soort: gebouw, voorwerp of om te printen' };
  uit.stand = heeft('stand') ? String(d.stand || '') : o.stand || '';
  if (STANDEN.indexOf(uit.stand) < 0) return { ok: false, fout: 'stand onbekend' };
  uit.project = heeft('project') ? regel(d.project, 60) : o.project || '';
  uit.maat = heeft('maat') ? regel(d.maat, 80) : o.maat || '';
  uit.notitie = heeft('notitie') ? tekst(d.notitie, 2000) : o.notitie || '';
  uit.site = heeft('site') ? link(d.site, false) : o.site || '';
  if (uit.site === null) return { ok: false, fout: 'de link naar de site moet met https:// beginnen' };
  uit.claude = heeft('claude') ? link(d.claude, true) : o.claude || '';
  if (uit.claude === null) return { ok: false, fout: 'de Claude-link moet een adres op claude.ai zijn' };
  return { ok: true, velden: uit };
}
// Eén bestand naar de opslag: kopiëren uit een open fd (nooit twee keer op naam openen), hash onderweg, dan pas op zijn plek.
function bewaarBestand(map, fd, naam) {
  const st = fs.fstatSync(fd);
  if (!st.isFile() || st.size < 1) throw Object.assign(new Error('leeg'), { klant: 'leeg bestand: ' + naam });
  if (st.size > BESTAND_MAX) throw Object.assign(new Error('groot'), { klant: 'bestand te groot (hooguit 200 MB): ' + naam });
  fs.mkdirSync(map, { recursive: true, mode: 0o700 });
  const tmp = path.join(map, 'tmp-' + crypto.randomBytes(6).toString('hex')), h = crypto.createHash('sha256'), buf = Buffer.allocUnsafe(1024 * 1024);
  let n = 0;
  const uit = fs.openSync(tmp, 'wx', 0o600);
  try {
    for (;;) {
      const k = fs.readSync(fd, buf, 0, buf.length, n);
      if (!k) break;
      n += k;
      if (n > BESTAND_MAX) throw Object.assign(new Error('groot'), { klant: 'bestand te groot (hooguit 200 MB): ' + naam });
      h.update(buf.subarray(0, k));
      fs.writeSync(uit, buf, 0, k);
    }
    fs.fsyncSync(uit);
  } catch (e) { fs.closeSync(uit); fs.rmSync(tmp, { force: true }); throw e; }
  fs.closeSync(uit);
  const sha = h.digest('hex'), doel = path.join(map, sha);
  if (fs.existsSync(doel)) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, doel);
  return { b: sha.slice(0, 16), sha, naam: naamUit(naam), ext: extVan(naam), grootte: n };
}
// bronnen = [{ fd, naam }]. beurt = kenmerk van deze ene handeling: een herhaling (antwoord kwijt) geeft hetzelfde model terug, geen dubbel.
function toevoeg(dir, bronnen, d, nuIso, beurt) {
  if (!Array.isArray(bronnen) || !bronnen.length) return { ok: false, status: 400, fout: 'geen bestand gevonden; kies het opnieuw' };
  if (bronnen.length > PER_KEER) return { ok: false, status: 400, fout: 'hooguit ' + PER_KEER + ' bestanden per keer' };
  const kenmerk = beurt ? crypto.createHash('sha256').update(String(beurt)).digest('hex').slice(0, 24) : '';
  let m = null;
  if (d && d.bij) {
    m = leesModel(dir, d.bij);
    if (!m) return { ok: false, status: 404, fout: 'dit model is er niet (meer)' };
    if (m.versies.length >= VERSIES_MAX) return { ok: false, status: 409, fout: 'dit model heeft al ' + VERSIES_MAX + ' versies' };
  } else {
    const v = velden(d || {}, null);
    if (!v.ok) return { ok: false, status: 400, fout: v.fout };
    if (ids(dir).length >= MODELLEN_MAX) return { ok: false, status: 409, fout: 'er staan al ' + MODELLEN_MAX + ' modellen in de catalogus' };
    m = Object.assign({ id: crypto.randomBytes(5).toString('hex') }, v.velden, { gemaakt: nuIso, bijgewerkt: nuIso, versies: [] });
  }
  const map = path.join(dir, m.id, 'b');
  let bestanden;
  try { bestanden = bronnen.map((x) => bewaarBestand(map, x.fd, x.naam)); } catch (e) { if (e.klant) return { ok: false, status: 400, fout: e.klant }; throw e; }
  bestanden = bestanden.filter((b, i) => bestanden.findIndex((x) => x.b === b.b) === i);
  const vorige = laatste(m);
  if (vorige && vorige.bestanden.length === bestanden.length && bestanden.every((b) => vorige.bestanden.some((x) => x.b === b.b))) return { ok: true, al: true, model: m };
  const versie = { v: (vorige ? vorige.v : 0) + 1, op: nuIso, noot: regel(d && d.noot, 200), bestanden, toon: toonKies(bestanden), meting: null };
  if (kenmerk) versie.beurt = kenmerk;
  m.versies.push(versie);
  m.bijgewerkt = nuIso;
  delete m.weg;
  schrijf(dir, m);
  // het plaatje hoort bij de vorige versie: weg ermee, de app maakt een nieuw zodra zij het model ziet (alleen als deze versie een voorbeeld heeft)
  if (vorige && versie.toon) fs.rmSync(path.join(dir, m.id, 'plaatje.webp'), { force: true });
  return { ok: true, model: m };
}
function vanBeurt(dir, beurt) {   // al verwerkt? (herhaling na een kwijtgeraakt antwoord; de uploads zijn dan al weg)
  const k = crypto.createHash('sha256').update(String(beurt)).digest('hex').slice(0, 24);
  return alle(dir).modellen.find((m) => m.versies.some((v) => v.beurt === k)) || null;
}
function bewaar(dir, d, nuIso) {
  const m = leesModel(dir, d && d.id);
  if (!m) return { ok: false, status: 404, fout: 'dit model is er niet (meer)' };
  const v = velden(d, m);
  if (!v.ok) return { ok: false, status: 400, fout: v.fout };
  Object.assign(m, v.velden, { bijgewerkt: nuIso });
  schrijf(dir, m);
  return { ok: true, model: m };
}
function zetWeg(dir, id, weg) {
  const m = leesModel(dir, id);
  if (!m) return { ok: false, status: 404, fout: 'dit model is er niet (meer)' };
  if (weg) m.weg = true; else delete m.weg;
  schrijf(dir, m);
  return { ok: true, model: m };
}
// De app meet en tekent het model; de pod bewaart de uitkomst. v moet de versie zijn waarvoor gemeten is, anders hoort de meting nergens bij.
function meting(dir, d) {
  const m = leesModel(dir, d && d.id);
  const v = m && m.versies.find((x) => x.v === (d && d.v));
  if (!v) return { ok: false, status: 404, fout: 'dit model is er niet (meer)' };
  const g = d.meting;
  if (g) {
    const mt = Array.isArray(g.maat) ? g.maat.map(Number) : [];
    if (mt.length !== 3 || mt.some((x) => !Number.isFinite(x) || x < 0 || x > 1e8)) return { ok: false, status: 400, fout: 'ongeldige maat' };
    const heel = (x) => (Number.isInteger(x) && x >= 0 && x < 1e9 ? x : null);
    v.meting = { maat: mt.map((x) => Math.round(x * 100) / 100), driehoeken: heel(g.driehoeken), dicht: typeof g.dicht === 'boolean' ? g.dicht : null, open: heel(g.open) };
  }
  if (d.plaatje != null && v === laatste(m)) {
    const s = String(d.plaatje);
    const buf = s.length <= PLAATJE_MAX * 1.4 && /^[A-Za-z0-9+/]+={0,2}$/.test(s) ? Buffer.from(s, 'base64') : null;
    if (!buf || buf.length < 64 || buf.length > PLAATJE_MAX || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return { ok: false, status: 400, fout: 'ongeldig plaatje' };
    const p = path.join(dir, m.id, 'plaatje.webp'), tmp = p + '.' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tmp, buf, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, p);
  }
  if (g) schrijf(dir, m);
  return { ok: true, model: m };
}
function plaatje(dir, id) {
  if (!leesModel(dir, id)) return null;
  try { return fs.readFileSync(path.join(dir, id, 'plaatje.webp')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function bestand(dir, id, b) {   // → { fd, grootte, naam } of null; de aanroeper sluit de fd
  const m = B.test(String(b)) ? leesModel(dir, id) : null;
  const x = m && m.versies.reduce((r, v) => r || v.bestanden.find((y) => y.b === b), null);
  if (!x || !/^[a-f0-9]{64}$/.test(x.sha)) return null;
  let fd;
  try { fd = fs.openSync(path.join(dir, id, 'b', x.sha), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ELOOP') return null; throw e; }
  const st = fs.fstatSync(fd);
  if (!st.isFile() || st.size !== x.grootte) { fs.closeSync(fd); return null; }
  return { fd, grootte: st.size, naam: x.naam };
}
// Een bestand uit de map van een beurt (io/<job>/in of out) openen voor Socev. In out kan Socev zelf schrijven: dus geen koppelingen volgen, en
// na het openen nakijken waar het bestand écht ligt (een verwisselde map telt dan ook niet) en dat het geen harde koppeling is.
function openUitBeurt(ioDir, job, map, naam) {
  if (!/^[a-f0-9]{16}$/.test(String(job)) || (map !== 'in' && map !== 'out')) return { fout: 'job (16 tekens) en map (in of out) ontbreken' };
  const n = String(naam || '');
  if (!n || n.length > 255 || n === '.' || n === '..' || /[\/\\\u0000]/.test(n)) return { fout: 'bestand: alleen de naam, geen pad' };
  const basis = path.join(fs.realpathSync(ioDir), job, map);
  let fd;
  try { fd = fs.openSync(path.join(basis, n), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch (e) { return { fout: 'dit bestand staat niet in de map van deze beurt' }; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || fs.readlinkSync('/proc/self/fd/' + fd) !== path.join(basis, n)) { fs.closeSync(fd); return { fout: 'dit is geen gewoon bestand in de map van deze beurt' }; }
  } catch (e) { try { fs.closeSync(fd); } catch (x) { /* al dicht */ } return { fout: 'dit bestand is niet te lezen' }; }
  return { fd, naam: n };
}
// Voor Socev: kort en leesbaar, zonder hashes.
const SOORT_WOORD = { gebouw: 'gebouw', voorwerp: 'voorwerp', print: 'om te printen' };
const komma = (x, d) => String(Math.round(x * (d || 10)) / (d || 10)).replace('.', ',');
function maatTekst(m) {
  if (m.maat) return m.maat;
  const g = (laatste(m) || {}).meting;
  if (!g) return '';
  if (m.soort === 'gebouw' || (m.soort !== 'print' && Math.max(...g.maat) >= 1000)) return g.maat.map((x) => komma(x / 1000, m.soort === 'gebouw' ? 10 : 100)).join(' × ') + ' m';   // zelfde regel als maatTekst in de app
  return g.maat.map((x) => komma(x)).join(' × ') + ' mm';
}
function kort(m) {
  const v = laatste(m), g = v && v.meting;
  return { id: m.id, naam: m.naam, soort: SOORT_WOORD[m.soort] || m.soort, project: m.project || undefined, stand: m.stand || undefined, maat: maatTekst(m) || undefined,
    dicht: m.soort === 'print' && g && g.dicht !== null ? (g.dicht ? 'ja' : 'nee, ' + (g.open || 0) + ' open randen') : undefined, versies: m.versies.length,
    bestanden: v ? v.bestanden.map((b) => b.naam) : [], voorbeeld_in_3d: !!(v && v.toon), site: m.site || undefined, claude_ontwerp: m.claude || undefined, notitie: m.notitie || undefined, bijgewerkt: m.bijgewerkt };
}
const plat = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
function zoek(modellen, z) {   // elk woord moet ergens staan; "Carbage run" vindt ook "Carbagerun"
  const heel = plat(z), woorden = String(z || '').split(/\s+/).map(plat).filter(Boolean);
  if (!heel) return modellen;
  return modellen.filter((m) => { const t = plat([m.naam, m.project, SOORT_WOORD[m.soort], m.notitie].join(' ')); return t.includes(heel) || woorden.every((w) => t.includes(w)); });
}
module.exports = { ID, B, BESTAND_MAX, PER_KEER, SOORTEN, leesModel, alle, voorApp, velden, toevoeg, vanBeurt, bewaar, zetWeg, meting, plaatje, bestand, openUitBeurt, kort, zoek, link, laatste };
