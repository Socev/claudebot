'use strict';
// tel-gehoord.js (wv5395, 30-12-2026). David: "Jij kunt bijhouden welk antwoord echt heeft afgespeeld en niet … of het volume wel aanstond … Als jij een
// tekst van 2 minuten stuurt en ik heb maar 1 minuut geluisterd, dan moet ik dat wel bij Te lezen zien." Per gesproken antwoord in de auto één regel:
//   klaar    het antwoord ligt klaar voor de telefoon (tot wanneer hij het nog kan ophalen staat erbij)
//   meet     Onderweg 8.4 meldt per deel tot waar het klonk en hoeveel seconden de telefoon (bijna) stil stond; de beste keer telt
//   gespeeld een oudere Onderweg of Tasker meldt alleen "gespeeld": dat telt als gehoord, meer weten we dan niet
// stand(id): null = van vóór deze meting (nooit een punt) · wacht · gehoord · nvt · en de drie die in Te lezen komen: niet · deels · stil.
// Niets binnen als de tijd om is = niet gehoord. Puur: bestanden en klok komen van buiten.
const MIS_S = 3, TEKENS_PER_S = 14, BEWAAR_MS = 9 * 86400000, MAX = 300, ID_RE = /^[0-9a-f]{16}$/;   // 9 dagen: Te lezen toont er 7

const rond = function (n) { return Math.round(n * 10) / 10; };
function duurTekst(s) { s = Math.round(s); if (s < 60) return s + (s === 1 ? ' seconde' : ' seconden'); const m = Math.round(s / 60); return m === 1 ? 'een minuut' : m + ' minuten'; }
// ?m=4.0/4.0,1.2/31.0&stil=0.0&vol=53 → {delen: [[4,4],[1.2,31]], stil, vol}; m=- = geen seconde geklonken; heel=ja = in één keer uitgeluisterd. Anders null.
function leesMeting(q) {
  const m = String(q.get('m') || ''), stil = String(q.get('stil') || '0'), vol = String(q.get('vol') || '');
  if (q.get('heel') === 'ja') return { heel: true };
  if (!/^(-|\d{1,5}(\.\d)?\/\d{1,5}(\.\d)?(,\d{1,5}(\.\d)?\/\d{1,5}(\.\d)?){0,98})$/.test(m) || !/^\d{1,5}(\.\d)?$/.test(stil) || !/^\d{0,3}$/.test(vol)) return null;
  return { delen: m === '-' ? [] : m.split(',').map(function (d) { const p = d.split('/').map(Number); return [Math.min(p[0], p[1]), p[1]]; }), stil: Number(stil), vol: vol === '' ? null : Number(vol) };
}
// Wat miste hij? delen = de voorgelezen teksten; een deel dat nooit begon telt met zijn geschatte duur.
function reken(delen, g) {
  if (g.heel) return { mis: 0, eind: 0, stil: 0, duur: 0, tot: '' };
  let eind = 0, duur = 0, tot = '', los = false;
  delen.forEach(function (t, i) {
    const p = g.delen[i], d = p ? p[1] : t.length / TEKENS_PER_S, s = p ? p[0] : 0;
    duur += d; eind += d - s;
    if (!los && s > 0) tot = tot + ' ' + (d - s > 0.5 ? t.slice(0, Math.round(t.length * s / d)).replace(/\S*$/, '') : t);
    if (d - s > 0.5) los = true;
  });
  return { mis: rond(eind + g.stil), eind: rond(eind), stil: rond(g.stil), duur: rond(duur), tot: tot.replace(/\s+/g, ' ').trim().split(' ').slice(-7).join(' ') };
}

function maak(o) {   // o: lees() → object, schrijf(object), nu(), fout(e)
  let st = null;
  function staat() {
    if (!st) { const j = o.lees(); st = j && j.per && typeof j.per === 'object' ? j : { versie: 1, per: {} }; }   // onleesbaar: lees() gooit, en dan wordt er ook niets overschreven
    return st.per;
  }
  function bewaar() {
    const per = staat(), nu = o.nu(), ids = Object.keys(per).sort(function (a, b) { return per[b].t - per[a].t; });
    ids.forEach(function (id, i) { if (i >= MAX || nu - per[id].t > BEWAAR_MS) delete per[id]; });
    try { o.schrijf(st); } catch (e) { o.fout(e); }
  }
  function klaar(id, delen, tot) {
    const per = staat();
    if (!ID_RE.test(id) || per[id]) return;
    per[id] = { t: o.nu(), tot: tot, delen: delen.map(String), af: null }; bewaar();
  }
  function meet(id, g) {
    const x = staat()[id];
    if (!x) return false;
    const r = reken(x.delen, g); r.vol = g.vol == null ? null : g.vol; r.op = o.nu(); r.gemeten = true;
    if (!x.af || !x.af.gemeten || r.mis < x.af.mis) { x.af = r; bewaar(); }
    return true;
  }
  function zonder(id, nvt) {   // gespeeld zonder meting, of het hoefde niet meer (hij vroeg intussen iets anders)
    const x = staat()[id];
    if (!x || x.af) return;
    x.af = { mis: 0, nvt: !!nvt, op: o.nu() }; bewaar();
  }
  function stand(id) {
    const x = staat()[id];
    if (!x) return null;
    const a = x.af;
    if (!a) return o.nu() < x.tot ? { stand: 'wacht', zin: '' } : { stand: 'niet', zin: 'Niet voorgelezen in de auto.' };
    if (a.nvt) return { stand: 'nvt', zin: '' };
    const klonk = a.duur - a.eind, geenGeluid = a.duur > 0 && klonk - a.stil < Math.min(1, a.duur / 2);   // de speling van 3 s geldt aan het eind, niet voor een kort antwoord dat nooit klonk
    if (a.mis <= MIS_S && !geenGeluid) return { stand: 'gehoord', zin: '', gemeten: !!a.gemeten };
    if (klonk < Math.min(1, a.duur / 2)) return { stand: 'niet', zin: 'Niet voorgelezen in de auto.' };
    if (a.stil >= klonk / 2) return { stand: 'stil', zin: 'Voorgelezen in de auto, maar het geluid van je telefoon stond ' + (a.stil >= klonk - 1 ? '' : 'grotendeels ') + 'uit of bijna uit.' };
    const l = [];
    if (a.eind > MIS_S) l.push('In de auto gehoord tot “… ' + a.tot + '”; ' + duurTekst(a.eind) + ' niet.');
    if (a.stil > MIS_S || !l.length) l.push('Het geluid van je telefoon stond ' + duurTekst(a.stil) + ' uit of bijna uit.');
    return { stand: 'deels', zin: l.join(' ') };
  }
  const gemist = function (s) { return !!s && (s.stand === 'niet' || s.stand === 'deels' || s.stand === 'stil'); };
  // Voor Socev: wat David de laatste uren in de auto miste, nieuwste drie.
  function lijst(ms, gelezen) {
    const per = staat(), nu = o.nu();
    return Object.keys(per).filter(function (id) { return nu - per[id].t < ms; }).sort(function (a, b) { return per[b].t - per[a].t; })
      .map(function (id) { return { id: id, t: per[id].t, kop: per[id].delen.join(' ').slice(0, 90), s: stand(id) }; }).filter(function (x) { return gemist(x.s) && !(gelezen && gelezen(x)); }).slice(0, 3);
  }
  return { klaar: klaar, meet: meet, zonder: zonder, stand: stand, lijst: lijst };
}
const GEMIST = ['niet', 'deels', 'stil'];
module.exports = { maak: maak, leesMeting: leesMeting, reken: reken, duurTekst: duurTekst, GEMIST: GEMIST, MIS_S: MIS_S };
