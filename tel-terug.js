'use strict';
// tel-terug.js (wv5391, 30-12-2026). David in de auto: "Wat ik eigenlijk wil, is dat de optie bestaat om eerdere berichten opnieuw te luisteren van
// die dag" en "hoe lang de podcast nog duurt … een afspeelknop en een pauzeknop". Onderweg haalt hier de lijst van vandaag op en speelt elk stuk
// zelf af als één bestand (pauze, terug, resterende tijd, verder waar je was).
//   merk     een deel dat de telefoon ophaalde: tekst van alle delen en het geluid van dit deel blijven tot de volgende dag staan
//   lijst    de podcast die nog niet uit is (of vandaag uit was), daarna wat Socev vandaag voorlas, nieuwste eerst
//   audio    het hele stuk; een deel dat hij nooit ophaalde (Stop halverwege) wordt nu pas ingesproken
//   plek     waar hij is; van een antwoord hier, van de podcast in vakpodcast.js (dan klopt het aanbod van de volgende rit)
// Niet erin: het dagbericht (heeft zijn eigen knop ernaast) en een doorlopend gesprek (dat staat als tekst in de app).
const fs = require('fs'), path = require('path');
const MAX = 40, STILTE_S = 0.25, TEKENS_PER_S = 14, ID_RE = /^[0-9a-f]{16}$/;

function kopVan(tekst) {   // de eerste zin, hooguit 60 tekens op een woordgrens
  const t = String(tekst || '').replace(/\s+/g, ' ').trim(), z = (/^.*?[.!?](?=\s|$)/.exec(t) || [t])[0];
  return z.length <= 60 ? z.replace(/\.$/, '') : z.slice(0, 60).replace(/\s+\S*$/, '') + '…';
}
function wavLees(b) {   // → {fmt, pcm}; fmt = de eerste 16 bytes van het fmt-blok
  if (!Buffer.isBuffer(b) || b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF') throw new Error('geen wav');
  let o = 12, fmt = null;
  while (o + 8 <= b.length) {
    const naam = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4);
    if (naam === 'fmt ') fmt = b.subarray(o + 8, o + 24);
    if (naam === 'data') { if (!fmt) break; return { fmt: fmt, pcm: b.subarray(o + 8, Math.min(b.length, o + 8 + n)) }; }   // wat erachter staat is geen geluid
    o += 8 + n + (n % 2);
  }
  throw new Error('wav zonder geluid');
}
function wavDuur(b) { const w = wavLees(b); return w.pcm.length / w.fmt.readUInt32LE(8); }
function wavSamen(l) {
  const w = l.map(wavLees), f = w[0].fmt;
  if (w.some(function (x) { return !x.fmt.equals(f); })) throw new Error('delen met een ander formaat');
  const stil = Buffer.alloc(Math.round(f.readUInt32LE(4) * STILTE_S) * f.readUInt16LE(12));
  const pcm = Buffer.concat(w.reduce(function (r, x, i) { return i ? r.concat([stil, x.pcm]) : [x.pcm]; }, [])), k = Buffer.alloc(44);
  k.write('RIFF', 0); k.writeUInt32LE(36 + pcm.length, 4); k.write('WAVEfmt ', 8); k.writeUInt32LE(16, 16); f.copy(k, 20); k.write('data', 36); k.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([k, pcm]);
}

function maak(o) {   // o: dir, nu(), dag(ms), klok(ms) → '12:29', stem(tekst) → wav, fout(e), podcast { stuk(), audio(id), plek(id, s, klaar) } of null
  const STAAT = path.join(o.dir, 'stand.json');
  let st = null;
  function lees() {
    if (!st) { try { st = JSON.parse(fs.readFileSync(STAAT, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') o.fout(e); } if (!st || !Array.isArray(st.stukken)) st = { v: 1, stukken: [] }; }
    const dag = o.dag(o.nu()), weg = st.stukken.filter(function (x) { return x.dag !== dag; });
    if (weg.length) { st.stukken = st.stukken.filter(function (x) { return x.dag === dag; }); weg.forEach(wis); bewaar(); }
    return st;
  }
  function bewaar() {
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(STAAT + '.tmp', JSON.stringify(st), { mode: 0o600 }); fs.renameSync(STAAT + '.tmp', STAAT);
  }
  function pad(id, n) { return path.join(o.dir, id + '-' + n + '.wav'); }
  function wis(x) { for (let n = 1; n <= x.delen.length; n++) fs.rmSync(pad(x.id, n), { force: true }); }
  function legWeg(x, n, wav) { x.duur[n] = Math.round(wavDuur(wav) * 10) / 10; fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(pad(x.id, n), wav, { mode: 0o600 }); }

  function merk(id, n, wav, delen, kop) {
    if (!ID_RE.test(id) || !(n >= 1 && n <= delen.length)) return;
    const s = lees(), nu = o.nu();
    let x = s.stukken.find(function (y) { return y.id === id; });
    if (!x) {
      x = { id: id, dag: o.dag(nu), t: nu, kop: kopVan(kop || delen.join(' ')), delen: delen.slice(), duur: {}, plek_s: 0, plek_t: 0 };
      s.stukken.push(x);
      while (s.stukken.length > MAX) wis(s.stukken.shift());
    }
    if (x.duur[n]) return;
    legWeg(x, n, wav); bewaar();
  }
  function duurVan(x) { return Math.max(1, Math.round(x.delen.reduce(function (a, d, i) { return a + (x.duur[i + 1] || d.length / TEKENS_PER_S) + (i ? STILTE_S : 0); }, 0))); }
  function podcast() { try { return o.podcast ? o.podcast.stuk() : null; } catch (e) { o.fout(e); return null; } }
  function lijst() {
    const p = podcast(), l = lees().stukken.slice().sort(function (a, b) { return b.t - a.t; }).map(function (x) {
      return { id: x.id, soort: 'antwoord', kop: x.kop, tijd: o.klok(x.t), t: x.t, duur_s: duurVan(x), plek_s: x.plek_s, plek_t: x.plek_t, gehoord: 'nee', stukken: [] }; });
    if (!p) return l;
    if (p.gehoord === 'nee') return [p].concat(l);   // nog niet uit: bovenaan
    const i = l.findIndex(function (x) { return x.t < p.t; });
    l.splice(i < 0 ? l.length : i, 0, p);
    return l;
  }
  const loopt = {};   // twee keer tikken = één keer inspreken
  function audio(id) { return loopt[id] || (loopt[id] = haal(id).finally(function () { delete loopt[id]; })); }
  async function haal(id) {   // → { soort, buf } of null
    const p = podcast();
    if (p && p.id === id) return { soort: 'audio/mpeg', buf: await o.podcast.audio(id) };
    const x = lees().stukken.find(function (y) { return y.id === id; });
    if (!x) return null;
    const l = [];
    for (let n = 1; n <= x.delen.length; n++) {
      let b = null;
      try { b = fs.readFileSync(pad(id, n)); wavLees(b); } catch (e) { b = null; }
      if (!b) { b = await o.stem(x.delen[n - 1]); legWeg(x, n, b); if (lees().stukken.indexOf(x) < 0) wis(x); else bewaar(); }
      l.push(b);
    }
    return { soort: 'audio/wav', buf: wavSamen(l) };
  }
  function plek(id, s, klaar) {
    const p = podcast();
    if (p && p.id === id) { o.podcast.plek(id, s, klaar); return true; }
    const x = lees().stukken.find(function (y) { return y.id === id; });
    if (!x) return false;
    x.plek_s = klaar ? 0 : Math.min(s, duurVan(x)); x.plek_t = o.nu(); bewaar();
    return true;
  }
  return { merk: merk, lijst: lijst, audio: audio, plek: plek };
}
module.exports = { maak: maak, kopVan: kopVan, wavLees: wavLees, wavDuur: wavDuur, wavSamen: wavSamen };
