'use strict';
/*
 * route-woorden.js — van meetpunten naar woorden (wv5318, David 28-12-2026: "echt meer de hele route … De kracht zit in context!").
 * Puur: geen netwerk, geen databank. Alles wat een taal- of stemmodel over zijn plek krijgt komt hiervandaan: weg, plaats, richting en tijden, nooit coördinaten.
 *
 * WEGEN. wegen-nl.json.gz = Nationaal Wegenbestand (Rijkswaterstaat, open data): alle A- en N-wegen en de doorgaande straten, op de pod zelf. Er gaat geen plek naar een kaartendienst.
 * Gemaakt met mk-scripts/wv5318/haal-wegen.py en maak-wegen.py. PLAATSEN. woonplaatsen-nl.json (wv4603): dichtstbijzijnde plaatsmidden, dus "bij", nooit "in".
 * NIET RADEN. Een weg telt pas als meerdere punten op rij erop liggen, in zijn rijrichting, en geen andere weg net zo goed past. Anders: weg onbekend.
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const VAK = 200, MAX_M = 35, WOONPLAATS_KM = 15;

// WGS84 → rijksdriehoek (benadering van Schreutelkamp en Strang van Hees, ruim binnen een meter)
function rd(lat, lon) {
  const a = 0.36 * (lat - 52.15517440), b = 0.36 * (lon - 5.38720621), a2 = a * a, b2 = b * b;
  return [155000 + 190094.945 * b - 11832.228 * a * b - 114.221 * a2 * b - 32.391 * b * b2 - 0.705 * a - 2.340 * a2 * a * b - 0.608 * a * b * b2 - 0.008 * b2 + 0.148 * a2 * b * b2,
    463000 + 309056.544 * a + 3638.893 * b2 + 73.077 * a2 - 157.984 * a * b2 + 59.788 * a2 * a + 0.433 * b - 6.439 * a2 * b2 - 0.032 * a * b + 0.092 * b2 * b2 - 0.054 * a * b2 * b2];
}
function meter(a, b) { const k = Math.cos(a.lat * Math.PI / 180); return Math.hypot((b.lon - a.lon) * 111320 * k, (b.lat - a.lat) * 110540); }

/* wegen: [[naam, plaats|null, 'A'|'N'|'S', [x,y,dx,dy,…], …]] → zoeker. ± 0,3 s en 15 MB; daarna een paar microseconden per punt. */
function maakWegen(wegen) {
  let n = 0; wegen.forEach(function (w) { for (let i = 3; i < w.length; i++) n += w[i].length / 2 - 1; });
  const S = new Int32Array(n * 4), W = new Uint16Array(n), vak = new Map(); let k = 0, volgend = new Int32Array(n * 2), wie = new Int32Array(n * 2), m = 1;   // per vak een ketting: platte rijen, anders kost dit het tienvoudige geheugen
  const hang = function (q, z) { const kop = vak.get(q); if (kop !== undefined && wie[kop] === z) return; if (m >= wie.length) { const a = new Int32Array(m * 2), b = new Int32Array(m * 2); a.set(volgend); b.set(wie); volgend = a; wie = b; } volgend[m] = kop === undefined ? 0 : kop; wie[m] = z; vak.set(q, m++); };
  const sleutel = function (x, y) { return Math.floor(x / VAK) * 5000 + Math.floor(y / VAK); };
  wegen.forEach(function (w, wi) { for (let i = 3; i < w.length; i++) { const l = w[i]; let x = l[0], y = l[1];
    for (let j = 2; j < l.length; j += 2) { const x2 = x + l[j], y2 = y + l[j + 1]; S[k * 4] = x; S[k * 4 + 1] = y; S[k * 4 + 2] = x2; S[k * 4 + 3] = y2; W[k] = wi;
      const st = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / (VAK / 2))); let vorig = null;
      for (let s = 0; s <= st; s++) { const q = sleutel(x + (x2 - x) * s / st, y + (y2 - y) * s / st); if (q === vorig) continue; vorig = q; hang(q, k); }
      k++; x = x2; y = y2; } } });
  const naam = wegen.map(function (w) { return [w[0], w[1], w[2]]; });   // de lijnen zelf kunnen weg
  /* Welke wegen liggen binnen 35 m van dit punt, in zijn rijrichting? → Map(weg → afstand) */
  function bij(p) {
    const q = rd(p.lat, p.lon), uit = new Map(), koers = p.koers != null && (p.spd == null || p.spd > 4) ? p.koers : null;
    if (!(q[0] > 0 && q[0] < 300000 && q[1] > 300000 && q[1] < 640000)) return uit;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let h = vak.get(sleutel(q[0] + i * VAK, q[1] + j * VAK)) || 0; h; h = volgend[h]) { const z = wie[h];
      const ax = S[z * 4], ay = S[z * 4 + 1], bx = S[z * 4 + 2] - ax, by = S[z * 4 + 3] - ay, L = bx * bx + by * by, t = L ? Math.max(0, Math.min(1, ((q[0] - ax) * bx + (q[1] - ay) * by) / L)) : 0;
      const d = Math.hypot(q[0] - ax - t * bx, q[1] - ay - t * by); if (d > MAX_M || (uit.has(W[z]) && uit.get(W[z]) <= d)) continue;
      if (koers !== null && L > 100) { let v = Math.abs(Math.atan2(bx, by) * 180 / Math.PI - koers) % 180; if (v > 90) v = 180 - v; if (v > 35) continue; }
      if (naam[W[z]][2] === 'S' && p.spd > 25) continue;   // harder dan 90: geen straat
      uit.set(W[z], d); }
    return uit;
  }
  /* De weg waar hij op l[i] rijdt, gezien met de punten eromheen (hooguit 2 ervoor en erna, binnen twee minuten). null = niet zeker. */
  function op(l, i, na) {
    const l2 = []; for (let j = Math.max(0, i - 2 - (na ? 0 : 2)); j <= Math.min(l.length - 1, i + (na ? 2 : 0)); j++) if (Math.abs(l[j].t - l[i].t) < 120000 && !(l[j].acc > MAX_M)) l2.push(l[j].wegen || (l[j].wegen = bij(l[j])));
    if (!l2.length || !l[i].wegen) return null; const som = new Map();
    l2.forEach(function (m) { m.forEach(function (d, w) { const s = som.get(w) || { p: 0, n: 0 }; s.p += MAX_M + 5 - d; s.n++; som.set(w, s); }); });
    const r = Array.from(som).sort(function (a, b) { return b[1].p - a[1].p; }), a = r[0]; if (!a || a[1].n < Math.max(l2.length > 1 ? 2 : 1, Math.ceil(l2.length * 0.6)) || !l[i].wegen.has(a[0])) return null;
    if (l2.length === 1 && l[i].wegen.size > 1) return null;
    if (r[1] && r[1][1].p > a[1].p * 0.8 && !(naam[a[0]][2] !== 'S' && naam[r[1][0]][2] === 'S')) return null;   // twee wegen even goed: niet kiezen; een nummer wint van een straatnaam
    const w = naam[a[0]]; return { naam: w[0], plaats: w[1], soort: w[2] };
  }
  return { bij: bij, op: op, stukken: n, wegen: naam.length };
}
let zoeker;
function wegen() { if (zoeker === undefined) { try { zoeker = maakWegen(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'wegen-nl.json.gz')))).wegen); } catch (e) { zoeker = null; } } return zoeker; }
let plaatsen;
function woonplaats(p) {
  if (plaatsen === undefined) { try { plaatsen = require('./woonplaatsen-nl.json').rijen; } catch (e) { plaatsen = []; } }
  let b = null, bd = WOONPLAATS_KM * 1000; plaatsen.forEach(function (w) { if (Math.abs(w[3] - p.lat) > 0.15) return; const d = meter(p, { lat: w[3], lon: w[4] }); if (d < bd) { bd = d; b = w; } }); return b ? b[0] : null;
}

// een tegel of afspraak kan zelf een kaartpunt als naam hebben: ook dat gaat niet als getal naar een model
const zonderPunt = function (t) { return String(t).replace(/-?\d{1,3}[.,]\d{3,}\s*[,;\s]\s*-?\d{1,3}[.,]\d{3,}/g, 'een punt op de kaart'); };
const klok = function (ms) { return new Date(ms).toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }); };
const WIND = ['het noorden', 'het noordoosten', 'het oosten', 'het zuidoosten', 'het zuiden', 'het zuidwesten', 'het westen', 'het noordwesten'];
const naarWind = function (k) { return WIND[Math.round(k / 45) % 8]; };
const vastePlek = function (p, plekken) { return (plekken || []).map(function (x) { return { x: x, d: meter(p, x) }; }).filter(function (y) { return y.d <= y.x.straal + Math.min(p.acc || 0, 100); }).sort(function (a, b) { return a.d - b.d; }).map(function (y) { return y.x; })[0] || null; };
const wegZin = function (w) { return w.soort === 'S' ? w.naam + (w.plaats ? ' in ' + w.plaats : '') : 'de ' + w.naam; };
const plekZin = function (p, plekken) { const v = vastePlek(p, plekken); if (v) return v.naam; const w = woonplaats(p); return w ? 'bij ' + w : 'een onbekende plek'; };

/* Punten van één rit → wat er te vertellen is. Een weg telt mee vanaf 400 m, een los flitsje niet. */
function rit(l, plekken) {
  l = l.filter(function (p) { return !(p.acc > 60); }); if (!l.length) return null;
  const Z = wegen(), stuk = []; let m = 0, gat = 0;
  l.forEach(function (p, i) {
    const d = i ? meter(l[i - 1], p) : 0; m += d; if (i && p.t - l[i - 1].t > 5 * 60000 && d > 1000) gat += p.t - l[i - 1].t;
    const w = Z ? Z.op(l, i, true) : null, naam = w ? wegZin(w) : null, v = stuk[stuk.length - 1];
    if (v && v.naam === naam) v.m += d; else stuk.push({ naam: naam, m: d, t: p.t });
  });
  const via = []; stuk.filter(function (s) { return s.naam && s.m >= 400; }).forEach(function (s) { const v = via[via.length - 1]; if (v && v.naam === s.naam) v.m += s.m; else via.push({ naam: s.naam, m: s.m, t: s.t }); });
  const a = l[0], b = l[l.length - 1];
  return { begin: a.t, eind: b.t, van: plekZin(a, plekken), naar: plekZin(b, plekken), km: Math.round(m / 100) / 10, wegen: via.map(function (x) { return { weg: x.naam, om: klok(x.t), km: Math.round(x.m / 100) / 10 }; }), zonder_meting_min: Math.round(gat / 60000) };
}

/* Waar rijdt hij nu? s: { punten (deze rit, oud → nieuw), los (losse meting), plekken, loopt, nav: {t, naam}, afspraak: {om, titel, locatie}, sinds (Onderweg open sinds, zonder route) } → { zin, kort, vers_s } of null */
function nu(s, nuMs) {
  const l = (s.punten || []).filter(function (p) { return p.t <= nuMs + 60000; }); let p = l[l.length - 1] || null; const uitRit = !!p && !(s.los && s.los.t > p.t); if (!uitRit) p = s.los || null;
  if (!p || nuMs - p.t > 3 * 3600000) return null;
  const oud = Math.max(0, Math.round((nuMs - p.t) / 1000)), Z = wegen(), reeks = uitRit ? l.slice(-5) : [p], w = Z && !(p.acc > 60) ? Z.op(reeks, reeks.length - 1, false) : null, v = vastePlek(p, s.plekken), bij = woonplaats(p), rijdt = p.spd != null && p.spd >= 2;
  const waar = v && !rijdt ? 'bij ' + v.naam : w ? 'op ' + wegZin(w) + (w.soort !== 'S' && bij ? ', bij ' + bij : '') : bij ? 'bij ' + bij + (rijdt ? ' (welke weg is niet zeker)' : '') : 'buiten de plaatsenlijst (plaats onbekend)';
  const tijd = oud < 25 ? 'net gemeten' : oud < 90 ? oud + ' seconden geleden gemeten' : 'laatst gemeten om ' + klok(p.t) + ', ' + Math.round(oud / 60) + ' minuten geleden; hij kan nu ergens anders zijn';
  const gang = p.spd == null ? '' : rijdt ? ', ' + (oud < 90 ? 'rijdt ' : 'reed ') + Math.round(p.spd * 3.6) + ' km per uur' + (p.koers != null ? ' naar ' + naarWind(p.koers) : '') : ', staat stil';
  const kort = waar + gang + ' (' + tijd + ')', extra = [];
  if (uitRit && s.loopt !== false && l.length > 1) {
    const r = rit(l, s.plekken); extra.push('Deze rit: vertrokken om ' + klok(r.begin) + ' van ' + r.van.replace(/^bij /, 'bij ') + ', ' + String(r.km).replace('.', ',') + ' km gereden' + (r.wegen.length ? ', via ' + r.wegen.map(function (x) { return x.weg; }).slice(-8).join(', ') : ''));
    const eerder = l.filter(function (x) { return p.t - x.t >= 5 * 60000 && p.t - x.t < 15 * 60000; }).pop();
    if (eerder && rijdt) { const d = (s.plekken || []).map(function (x) { return { naam: x.naam, nu: meter(p, x), min: meter(eerder, x) - meter(p, x) }; }).filter(function (x) { return x.min > 1500; }).sort(function (a, b) { return a.nu - b.nu; })[0]; if (d) extra.push('Hij komt dichter bij ' + d.naam + ' (nog ' + Math.round(d.nu / 1000) + ' km hemelsbreed); of hij daarheen gaat is niet zeker'); }
  } else if (s.sinds && nuMs - s.sinds < 6 * 3600000) extra.push('Onderweg staat open sinds ' + klok(s.sinds));
  if (s.nav && nuMs - s.nav.t < 3 * 3600000 && (!uitRit || s.nav.t > l[0].t - 15 * 60000)) extra.push('Om ' + klok(s.nav.t) + ' koos hij in Onderweg de navigatie naar "' + zonderPunt(s.nav.naam) + '"');
  if (s.afspraak) extra.push('Eerstvolgende afspraak met een plek in zijn agenda: ' + s.afspraak.om + ' ' + zonderPunt(s.afspraak.titel + ' (' + s.afspraak.locatie + ')'));
  return { zin: kort + '.' + (extra.length ? ' ' + extra.join('. ') + '.' : ''), kort: kort, vers_s: oud, rijdt: rijdt, waar: waar };
}

// ── vragen die de metingen zelf beantwoorden, zonder model ──
const kaal = function (t) { return String(t || '').toLowerCase().replace(/[?!.,]/g, ' ').replace(/(^|\s)(?:(?:hé|hey|hallo|socev|eigenlijk|precies|even|ongeveer|ook alweer|zeg)(?=\s|$)\s*)+/g, '$1').replace(/\s+/g, ' ').trim(); };
const WAAR = /^(?:waar (?:ben|rijd?|zit) ik(?: (?:nu|hier))?|(?:op )?welke weg (?:rijd?|zit|ben) ik(?: (?:nu|hier))?(?: op)?|op welke weg is dit|welke weg is dit)$/;
const WEG = /^(?:hoe laat|wanneer) (?:reed ik (?:net |vandaag )?weg|ben ik (?:net |vandaag )?(?:weggereden|vertrokken)|vertrok ik(?: net)?)$/, LANG = /^hoe lang (?:rijd?|zit|ben) ik (?:nu )?al(?: (?:onderweg|in de auto|te rijden))?$/;
/* Gaat de vraag over de plek of de weg? Dan niet langs een zoekpad dat zijn plek niet kent. */
function overPlek(t) { const k = kaal(t); return /\b(waar (?:ben|rijd?|zit) ik|welke weg|welke afslag|hoe ver (?:is|nog|moet)|hoe lang (?:nog|duurt|rijd?|doe ik)|hoe laat ben ik|(?:hier )?in de buurt|hier(?:zo)?|dichtstbijzijnde|onderweg|langs (?:welke|de) weg|reed ik|tankstation|laadpaal|omrijden|file)\b/.test(k); }
function antwoord(vraag, s, nuMs) {
  const k = kaal(vraag), l = s.punten || [];
  if (WAAR.test(k)) { const n = nu(s, nuMs); if (!n || n.vers_s > 90 || /onbekend/.test(n.waar)) return null; return (n.rijdt ? 'Je rijdt ' : 'Je bent ') + n.waar.replace(/ \(welke weg is niet zeker\)/, '; welke weg weet ik niet zeker') + '.'; }
  if ((WEG.test(k) || LANG.test(k)) && l.length > 1 && s.loopt !== false && nuMs - l[l.length - 1].t < 10 * 60000) {
    const van = plekZin(l[0], s.plekken); if (WEG.test(k)) return 'Je reed om ' + klok(l[0].t) + ' weg' + (/onbekende/.test(van) ? '' : /^bij /.test(van) ? ' ' + van : ' van ' + van) + '.';
    const min = Math.max(1, Math.round((nuMs - l[0].t) / 60000)); return 'Je rijdt nu ' + (min < 90 ? min + (min === 1 ? ' minuut' : ' minuten') : Math.floor(min / 60) + ' uur en ' + (min % 60) + ' minuten') + ', sinds ' + klok(l[0].t) + '.';
  }
  return null;
}
module.exports = { rd: rd, meter: meter, maakWegen: maakWegen, wegen: wegen, woonplaats: woonplaats, vastePlek: vastePlek, plekZin: plekZin, rit: rit, nu: nu, antwoord: antwoord, overPlek: overPlek, zonderPunt: zonderPunt, klok: klok };
