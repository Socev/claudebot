'use strict';
/*
 * tel-keten.js — een echt gesprek in de auto (wv5216, David 26-12-2026 ± 16:50: "dat je echt veel meer richting een gesprek komt"). Bouwplan in de vault:
 * 01_Ontwikkeling/Snel antwoord en gesprek in de auto (bouwplan 26-12-2026).md. Puur: geen fs, geen eigen netwerk; server-delen/tel-praat.js koppelt.
 *
 * HOE. De pod luistert de hele tijd mee (het OOR: hoort begin en eind van Davids zinnen boven het autogeluid en boven zijn eigen echo uit), schrijft uit, zoekt meteen in de vaste
 * registers en zegt het antwoord letterlijk zoals de bron het geeft, met de gewone Socev-stem als stroom. Weet geen register het, dan een zacht geluidje (gehoord) en een gewone Socev-beurt; David
 * mag intussen doorpraten. Geen vulzinnen (wv5246, David 27-12: "Ik ben er nog mee bezig … voelt als simulatie van slimheid"): Socev zegt alleen iets als het iets zegt. Praat hij door Socev heen, dan zwijgt die; bromde hij alleen, dan gaat Socev verder waar hij was.
 * WAAROM GEEN SPRAAK-NAAR-SPRAAKMODEL. Vergeleken op 26-12 met twintig nagespeelde gesprekken (mk-scripts/snelheid-2612/gesprek): GPT-Live-1.2, GPT-Realtime-2.1, Gemini 4 Live en 3.8 Live.
 * De beste (GPT-Live) begon na 1,9 s, gaf het antwoord uit een register na 3,0 s (deze keten: 1,0 s), rekende tijden verkeerd om (17.40 werd "tien voor zes") en zei soms al iets
 * vóór er gezocht was. Blind luisteren: deze keten 24-16 tegen GPT-Live, 25-15 tegen de knop. En hij kost geen $ 0,05 per minuut.
 */
const G = require('./tel-gesprek.js');
const { maakOor, onbekend, soortSnel, HANGT, RATE } = G, voorStem = function (t) { return G.inWoorden(G.voorStem(t)); };
const TS = require('./tel-stem.js'), PT = require('./tel-partner.js');
const plat = function (s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’‘]/g, "'"); };
const HANGWOORD = /\b(?:haar|hem|hen|hun|die|dit|deze|daar|dan|ze|hij|zij|samen|ervan|daarvan|daarover|eraan|daaraan|dezelfde|zelfde)\b|^\W*(?:en|of|maar|nee|wacht)\b/i;
const DUID_SYS = 'Je krijgt het einde van een gesprek in de auto tussen David en zijn assistent Socev (spraakherkenning, dus met foutjes), en Davids laatste woorden. Antwoord met JSON {"soort":"vraag"|"gesprek"|"ander"|"niets","vraag":"…","over":"…","zeg":"…","vervangt":true|false}. ' +
  'vraag = hij wil iets weten of gedaan krijgen: geef in "vraag" zijn vraag of opdracht als één zelfstandige Nederlandse zin, in zijn eigen woorden en vanuit hem gezien (ik, mijn), waarin elke verwijzing (haar, dat, daar, "en dinsdag?") is ingevuld uit het gesprek; verander niets aan namen, getallen of bedoeling, voeg niets toe, beantwoord niets, reken niets uit. Geef in "over" waar het over gaat, in twee tot vijf woorden vanuit Socev gezien ("je mail aan de garage"). ' +
  'gesprek = het antwoord staat al letterlijk in wat Socev in dit gesprek zei (hij wil het nog eens, langzamer of maar één stukje ervan horen), of hij vraagt of je er nog bent: geef in "zeg" het antwoord, dus nooit zijn vraag, en alleen het stukje waar hij om vraagt ("hoe laat was de tandarts?" → "De tandarts is om half twee."), in één korte zin, met de woorden, namen en getallen precies zoals Socev ze zei. Vraagt hij om uitleg, korter, simpeler of meer, of staat het er niet letterlijk, dan is het een vraag. ' +
  'ander = hij praat tegen iemand anders in de auto of het is de radio (schat, jongens, doe het raam eens dicht). niets = hij bromt of bedankt, of zei nog geen hele zin. vervangt = true alleen als hij zijn vorige vraag verbetert of aanvult (nee niet dit maar dat; in dezelfde maand bedoel ik). De spraakherkenning hoort een naam of woord soms net verkeerd: past een woord niet maar een gelijk klinkend woord uit het gesprek of de woordenlijst wel, neem dat. Is er echt geen zin van te maken, dan niets.';
const AANSPREEK = /^\W*(?:schat(?:je)?|lieverd|liefje|lief|jongens|meiden|meisje|pap|papa|mam|mama|(?!Socev)\p{Lu}\p{Ll}{2,}(?=,))\b/u, NOGEENS = /\b(?:nog (?:eens|een keer|een maal|’?s)|herhaal|langzamer?|wat zei|zei je|zeg dat|ook (?:al)?weer|hoe laat was|welke? .* (?:zei|noemde))\b/i;
const DANK = ['Graag gedaan.', 'Tuurlijk.', 'Geen dank.'], HIER = 'Ja, zeg het maar.', NIET = ['Dat verstond ik niet goed. Zeg je het nog een keer?', 'Sorry, wat zei je?'], MISLUKT = 'Dat is niet gelukt. Vraag het me straks nog eens.';
const VAST = DANK.concat(HIER, NIET);   // één keer goed ingesproken, op de pod bewaard (korte zinnetjes klinken anders per keer anders)
const HANG_MS = 1500, VOORUIT_MS = 700, NOG_ZELFDE_MS = 1500, DICHT_MS = 380, DICHT_HARD_MS = 230, DEMP_MS = 160, NOG_MS = 7000, NOG_P_MS = 9000, RUST_MS = 60000, RUST_DAG_MS = 5000, REG_WACHT_MS = 900, FLARD_MS = 1000, EERST_MIN = 16, LOS_MIN = 90, MAX_MS = 20 * 60000, WACHT_MAX_MS = 150000, KOP_MS = 20000, LEEG_MAX_MS = 60000, RAW_MAX_MS = 300000, KLAAR_NET_MS = 4000, LAATSTE_MS = 45000, NALOOP_MS = 15000, BROK = RATE * 2 * 40 / 1000;
/*
 * NIETS KWIJT EN KLAAR (wv5326, David 29-12-2026 06:08: "het complete begin mist … er is ook geen antwoord gekomen"). Gemeten in zijn gesprek van 06:02, 53 s: (1) een beurt hield alleen de
 * laatste twaalf stukjes tussen twee pauzes vast, dus van een lang verhaal viel het begin weg (van 36,6 s geluid bleef 25,6 s over). Nu wordt na KOP_MS de tekst tot daar vastgezet (b.kop) en alleen
 * het vervolg opnieuw uitgeschreven. (2) Hij tikte binnen een seconde na zijn laatste woord op Klaar, zoals bij de oude knop: "ik ben uitgepraat". Dat sloot het gesprek zonder antwoord. Nu krijgt
 * hij dan nog dat ene antwoord (naloop): hooguit NALOOP_MS na zijn tik, anders alleen in de app. Tikt hij terwijl Socev praat of later dan KLAAR_NET_MS na zijn laatste woord, dan is het gewoon klaar.
 */
/*
 * PARTNER (wv5248, David 27-12: "we zoeken naar een intelligente sparringspartner in de auto"). Is o.partner er, dan voert één model het gesprek (tel-partner.js: instructie, keuring). Registers
 * blijven eerst en letterlijk; de rest beantwoordt de partner zelf, zin voor zin terwijl hij schrijft. Opzoeken loopt ernaast en komt terug als het er is. Valt hij uit, dan de weg van hierboven.
 * o: { uit(buf), leeg(), stand(x), stt(raw), duid(regels, tekst) → { soort, vraag, over, zeg, vervangt }, snel(vraag) → { tekst } | null, bijSnel(v, hit), zoek(vraag, v) → { tekst, later?: Promise },
 *   partner: { zeg(bericht, op(heel)) → { ok, tekst }, breek(), bron() → [teksten], dicht } | undefined,
 *   regel(x) bij elke gesproken regel,
 *   stem(tekst, op(buf), weg() → bool) → Promise, bronZin(v), opener(tekst) → { tekst, pcm } | null, log(…), klaar(reden, info, na: { antwoord, doe: [[soort, tekst]] } | null), laat(info) als info.open: het hele verslag, gezegd(v), nietGezegd(v), vervalt(v) }  →  { in(buf), stop(reden), info(), dicht }
 */
function maakKeten(o) {
  const nu = Date.now, t0 = nu(), log = o.log || function () {}, regels = [], alles = [], vragen = [];
  let dicht = false, speelTot = 0, luid = 0, laatsteDavid = nu(), laatsteStem = nu(), klaarSoort = null, sttOpen = 0, beurt = null, begonT = 0, overStem = false, alvast = null, dankNr = 0, afsluiten = false;
  const tel = { gehoord: 0, register: 0, zoek: 0, uit_gesprek: 0, onderbroken: 0, hervat: 0, niet_verstaan: 0, stem_fout: 0, partner: 0, partner_mis: 0, naloop: 0, vulzin_weg: 0, getal_weg: 0, stil: 0 }, ms = { eerste: null, antwoord: null };
  const regel = function (wie, t) { const x = { wie: wie, t: t }; regels.push(x); alles.push(x); if (regels.length > 40) regels.shift(); if (alles.length > 800) alles.shift(); if (o.regel) setTimeout(function () { if (loopt()) o.regel(x); }, 0); return x; };

  let na = null;   // hij tikte net op Klaar: de microfoon is dicht, zijn laatste woorden en dat ene antwoord komen nog
  const loopt = function () { return !dicht || (!!na && !na.weg); };   // daarna is het gesprek geboekt en mag er niets meer bewaard worden

  // ── de mond: zinnen in volgorde, hooguit VOORUIT_MS vooruit naar de telefoon, zodat onderbreken meteen werkt en een gat in het net niet hoorbaar is ──
  const rij = []; const straks = [];   // gezegd wordt pas geboekt als het ook geklonken heeft
  let nuZin = null, demp = false, pauze = null, nieuwZin = null;
  function zeg(tekst, meta) {   // meta: { v, pcm, lees (dezelfde tekst zoals je hem opschrijft) }
    const l = meta.pcm ? [{ tekst: tekst, pcm: [meta.pcm], af: true }] : stukken(tekst).map(function (z) { return { tekst: z, pcm: [], af: false }; });
    l.forEach(function (z, i) { z.meta = meta; z.lees = l.length === 1 ? meta.lees : ''; z.eerst = i === 0; z.n = 0; z.p = 0; rij.push(z); });
    l.slice(0, 2).forEach(maakStem);
  }
  // Eén verzoek per antwoord: de stem stroomt, dus de eerste klank komt even snel, en los ingesproken korte zinnetjes klinken elk net anders. Alleen een lang antwoord in stukken.
  function stukken(t) { const uit = []; TS.zinnen(t).forEach(function (z) { const l = uit.length - 1; if (l >= 0 && uit[l].length + z.length < 420) uit[l] += ' ' + z; else uit.push(z); }); return uit; }
  function maakStem(z) {
    if (z.af || z.bezig) return; z.bezig = true; let laat = null;
    // de stem begint en eindigt met stilte: het begin eraf, zodat hij meteen klinkt
    const op = function (b) { if (z.weg) return; if (!z.klinkt) { const a = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1))); let i = 0; while (i < a.length && Math.abs(a[i]) < 260) i++; if (i >= a.length) return; z.klinkt = true; b = b.subarray(Math.max(0, i - 720) * 2, b.length & ~1); } if (laat) { b = Buffer.concat([laat, b]); laat = null; } if (b.length % 2) { laat = b.subarray(b.length - 1); b = b.subarray(0, b.length - 1); } z.pcm.push(Buffer.from(b)); };
    Promise.resolve(o.stem(z.tekst, op, function () { return z.weg || dicht; })).catch(function (e) { tel.stem_fout++; log('stem', e.message); if (!z.klinkt && !z.weg && !z.nogeens) { z.nogeens = true; z.bezig = false; maakStem(z); return 'nogeens'; } z.mis = true; }).then(function (r) { if (r !== 'nogeens') z.af = true; });
  }
  function neem(z) { let b = z.over || Buffer.alloc(0); while (b.length < BROK && z.p < z.pcm.length) b = Buffer.concat([b, z.pcm[z.p++]]); const uit = b.subarray(0, BROK); z.over = b.length > BROK ? b.subarray(BROK) : null; return uit; }
  function pomp() {
    if (dicht || pauze) return; const t = nu();
    while (true) {
      if (!nuZin) { while (rij.length && rij[0].weg) rij.shift(); if (!rij.length) return; if (oor.praat || (sttOpen && !rij[0].meta.pcm)) return;   // nooit beginnen terwijl hij praat
        nuZin = rij.shift(); if (rij[0]) maakStem(rij[0]); nuZin.t = 0; }
      if (speelTot - t > VOORUIT_MS) return;
      const b = neem(nuZin);
      if (!b.length) { if (!nuZin.af) return; if (nuZin.klinkt && !nuZin.meta.pcm) regel('Socev', nuZin.lees || nuZin.tekst); if (nuZin.mis && nuZin.meta.v) { nuZin.meta.v.mis = true; if (o.nietGezegd) o.nietGezegd(nuZin.meta.v); }   // de stem haperde: het antwoord gaat alsnog de gewone weg
        else if (nuZin.meta.v && !nuZin.meta.v.mis && !nuZin.meta.pcm && !nuZin.meta.v.loopt && !rij.some(function (z) { return z.meta.v === nuZin.meta.v; })) { const v = nuZin.meta.v; v.gezegd = true; straks.push({ v: v, t: speelTot }); } speelTot = Math.max(speelTot, t) + (nuZin.meta.pcm ? 60 : 180); nuZin = null; continue; }
      if (!nuZin.t) { nuZin.t = Math.max(t, speelTot); const v = nuZin.meta.v; if (beurt && beurt.t && !ms.eerste) ms.eerste = Math.round(nuZin.t - beurt.t + 340); if (v && !nuZin.meta.pcm && !ms.antwoord && v.klaar) ms.antwoord = Math.round(nuZin.t - v.beurt.t + 340); nieuwZin = nuZin.tekst; o.stand('antwoordt'); }
      let s = 0; for (let i = 0; i < b.length - 1; i += 16) { const x = b.readInt16LE(i); s += x * x; } luid = Math.sqrt(s / (b.length / 16));
      const d = demp ? zacht(b) : b; speelTot = Math.max(speelTot, t) + b.length / 48; laatsteStem = speelTot; nuZin.n += b.length; o.uit(d); if (nieuwZin !== null) { if (o.tekst && nieuwZin) o.tekst('socev', nieuwZin + ' '); nieuwZin = null; }
    }
  }
  function zacht(b) { const u = Buffer.from(b); for (let i = 0; i + 1 < u.length; i += 2) u.writeInt16LE(Math.round(u.readInt16LE(i) * 0.22), i); return u; }
  function stil() { o.leeg(); speelTot = nu(); straks.forEach(function (x) { x.t = 0; }); luid = 0; }
  const praat = function () { return nu() < speelTot; };
  // Wat hij niet meer hoeft te horen; het antwoord zelf staat in de app.
  function schrap(z) { z.weg = true; const v = z.meta.v; if (v && !v.gezegd && !v.geschrapt && !dicht && o.vervalt) { v.geschrapt = true; o.vervalt(v); } }
  function wisMond() { (pauze ? pauze.zinnen : []).concat(rij, nuZin ? [nuZin] : []).forEach(schrap); rij.length = 0; nuZin = null; pauze = null; }
  function onderbreek() {   // hij praat door Socev heen: stil, maar onthoud waar hij was
    if (!nuZin && !rij.length) { if (praat()) stil(); return; }
    pauze = { zinnen: (nuZin ? [nuZin] : []).concat(rij), over: Math.max(0, speelTot - nu()) }; rij.length = 0; nuZin = null; tel.onderbroken++; stil(); log('onderbroken');
  }
  // Hij bromde alleen: verder waar Socev was, een halve seconde terug op een stil plekje (niet de hele zin opnieuw).
  function hervat() {
    const p = pauze; pauze = null; if (!p) return; const l = p.zinnen.filter(function (z) { return !z.weg; }); if (!l.length) return; tel.hervat++; log('hervat');
    const z = l[0]; if (z.n > 0) {
      const heel = Buffer.concat(z.pcm), plek = Math.max(0, Math.min(heel.length, z.n - p.over * 48) - 24000) & ~1, W = 2880; let best = plek, laag = Infinity;
      for (let i = Math.max(0, plek - 48000); i + W <= Math.min(heel.length, plek + 24000); i += 960) { let e = 0; for (let k = i; k < i + W; k += 8) { const x = heel.readInt16LE(k); e += x * x; } if (e < laag) { laag = e; best = i; } }
      z.pcm = [heel.subarray(plek > 4800 ? best & ~1 : 0)]; z.p = 0; z.n = 0; z.over = null; z.t = 0; if (!z.af) z.bezig = true;
    }
    l.forEach(function (x) { rij.push(x); });
  }

  // ── de partner: één model dat het gesprek voert ──
  const DOOR = '[Hij was nog niet uitgepraat. Vergeet je vorige antwoord, ook je ZOEK- of SOCEV-regel; hieronder staat alles wat hij zei. Reageer daarop alsof het de eerste keer is.]';
  const P = { nr: 0, bezig: false, noten: [], in: [], bron: [], klokT: nu() };   // noten: wat hij bij de volgende beurt moet weten; in: gevonden, nog in te brengen
  const partnerAan = function () { return !!o.partner && !o.partner.dicht; };
  const uitgezegd = function () { const z = (pauze ? pauze.zinnen : []).concat(rij, nuZin ? [nuZin] : []).filter(function (x) { return !x.weg && !x.meta.pcm; }); return z; };
  // Stelde Socev net een vraag en is die (bijna) uitgesproken? Dan is "ja" of "nee" het antwoord erop.
  function antwoordtOp() { const z = uitgezegd(), l = regels.filter(function (x) { return x.wie === 'Socev'; }).pop(), slot = z.length ? z[z.length - 1].tekst : l && l.t; if (!/\?["”’]?\s*$/.test(slot || '')) return false; if (!z.length) return regels.indexOf(l) >= regels.length - 3; const p = pauze, k = z[0]; return z.length === 1 && k.af && !!p && Buffer.concat(k.pcm).length - (k.n - p.over * 48) < 48 * 1300; }
  // Hij zei iets nieuws terwijl er nog een antwoord klaarlag op wat hij eerder zei: dat mag nu niet alsnog beginnen. Op een halve zin van dezelfde beurt vervalt het; anders wacht het tot duidelijk is of hij iets wilde.
  function nogNiet(b) {
    if (b) { const van = function (z) { return z.meta.v && z.meta.v.beurt === b; }; [rij, pauze ? pauze.zinnen : []].forEach(function (l) { for (let i = l.length - 1; i >= 0; i--) if (van(l[i])) schrap(l.splice(i, 1)[0]); }); if (nuZin && van(nuZin)) { schrap(nuZin); nuZin = null; stil(); } if (pauze && !pauze.zinnen.length) pauze = null; }
    if (!pauze && (nuZin || rij.length)) onderbreek();
  }
  // Wat hoorde hij van een antwoord waar hij doorheen praatte? Naar verhouding van het geluid, in hele woorden.
  function gehoordTot(z) { const w = (z.lees || z.tekst).split(' '), heel = z.af ? z.pcm.reduce(function (a, b) { return a + b.length; }, 0) : z.tekst.length * 62 * 48, tot = Math.max(0, z.n - (pauze ? pauze.over : Math.max(0, speelTot - nu())) * 48); return w.slice(0, Math.floor(w.length * Math.min(1, tot / (heel || 1)))).join(' '); }
  function ctx(eigen) { return { bron: (o.partner.bron ? o.partner.bron() : []).concat(P.bron), gesprek: regels.map(function (x) { return x.t; }).concat(P.bron.slice(-4), eigen || []) }; }
  // Zijn nieuwe woorden gaan vóór: wat er nog te zeggen was vervalt (gevonden antwoorden gaan als aantekening mee), en het model hoort tot waar hij het meekreeg.
  function vorigeWeg(noten) {
    const z = uitgezegd(); if (!z.length) return; const k = pauze || z[0].n ? z[0] : null, t = k && k.n ? gehoordTot(k) : '';
    if (t) { regel('Socev', t + ' …'); [regels, alles].forEach(function (l) { const i = l.length - 1; if (i > 0 && l[i - 1].wie === 'David') { const x = l[i]; l[i] = l[i - 1]; l[i - 1] = x; } }); }
    noten.push(t ? '[Hij praatte door je heen. Hij hoorde nog: "… ' + t.split(' ').slice(-9).join(' ') + '". De rest niet.]' : '[Je vorige antwoord heeft hij niet gehoord.]');
    z.forEach(function (x) { const v = x.meta.v; if (v && v.gevonden && !v.gezegd && !(k && k.meta.v === v && t.length > (k.lees || k.tekst).length / 2)) { straksWeer(v); const i = noten.indexOf(v.noot); if (i >= 0) noten.splice(i, 1); } });
  }
  // Gevonden, maar hij praatte er net doorheen: niet kwijtraken, na zijn beurt opnieuw inbrengen (hooguit twee keer; daarna staat het in de app).
  function straksWeer(z) { if (z.weer >= 2 || z.gezegd || P.in.indexOf(z) >= 0) return; z.weer = (z.weer || 0) + 1; z.geschrapt = true; P.in.push(z); }
  /* Eén bericht naar het model; wat het zegt klinkt meteen. h: { v, poort: Promise (tot dan houdt hij zijn mond), tegen() (het register wist het: dan zegt hij niets), begin() } → { ok, gezegd, doe: [[soort, tekst]], stil, geknipt } */
  async function draai(bericht, h) {
    const nr = ++P.nr, v = h.v, u = { ok: false, gezegd: 0, doe: [], stil: false, geknipt: false }, buf = [], eigen = []; let open = !h.poort, dichtgeknipt = false; P.bezig = true; tel.partner++; v.loopt = true;
    const mag = function () { return nr === P.nr && !v.oud && !dicht; };
    const spreek = function () { if (!buf.length || !open || !mag()) return; const t = buf.splice(0).join(' '); if (!u.gezegd && h.begin) h.begin(); u.gezegd++; v.klaar0 = true; zeg(voorStem(t), { v: v, lees: t }); pomp(); };
    // De eerste zin meteen (samen met de volgende als hij heel kort is); de rest in één stuk, want losse zinnetjes klinken elk anders. Dreigt er een gat, dan eerder.
    const duw = function (af) { const n = buf.join(' ').length; if (!n) return; if (af || (!u.gezegd && n >= EERST_MIN) || n > 420 || (u.gezegd && n >= LOS_MIN && !rij.length && !nuZin && speelTot - nu() < 900)) spreek(); };
    const lezer = PT.maakLezer({ vlug: true, stil: function () { u.stil = true; }, doe: function (s, t) { u.doe.push([s, t]); },
      zin: function (z) { if (dichtgeknipt) return; if (PT.vul(z)) { tel.vulzin_weg++; log('vulzin', z); return; } const m = PT.vreemd(z, ctx(eigen)); if (m.length) { tel.getal_weg++; dichtgeknipt = true; u.geknipt = z; log('getal', z, m.join(',')); return; } eigen.push(z); buf.push(z); duw(false); } });
    if (h.poort) h.poort.then(function () { if (h.tegen()) return; open = true; duw(false); });
    let r; try { r = await o.partner.zeg(bericht, function (x) { if (mag()) lezer.voeg(x, false); }); } catch (e) { log('partner', e.message); r = { ok: false }; }
    if (h.poort) await h.poort;
    if (mag() && !(h.tegen && h.tegen())) { lezer.voeg(r.ok || lezer.n ? r.tekst || lezer.heel : '', true); open = true; duw(true); }
    v.loopt = false; if (nr === P.nr) P.bezig = false; u.ok = !!r.ok; if (!r.ok && !r.afgebroken && mag()) { tel.partner_mis++; log('partner', r.fout || 'geen antwoord'); }
    if (u.gezegd && !uitgezegd().some(function (z) { return z.meta.v === v; }) && !v.gezegd && !v.mis) { v.gezegd = true; straks.push({ v: v, t: speelTot }); }
    u.mag = mag(); return u;
  }
  async function partner(v, s, door) {
    const noten = P.noten.splice(0); if (P.bezig) { o.partner.breek(); noten.push(door ? DOOR : '[Je vorige antwoord heeft hij niet gehoord.]'); } else { const n = noten.length; vorigeWeg(noten); if (door) noten.splice(n, noten.length, DOOR); }
    if (nu() - P.klokT > 4 * 60000) { P.klokT = nu(); noten.push('[Het is nu ' + PT.klokRegel(nu()) + '.]'); }
    let hit = null, af = null; const poort = new Promise(function (r) { af = r; }), reg = register(v, s).then(function (x) { hit = x; }, function () {}).then(af), grens = setTimeout(af, REG_WACHT_MS);
    const leeg = function () { const p = pauze; pauze = null; if (p) p.zinnen.forEach(schrap); rij.splice(0).forEach(schrap); if (nuZin) { schrap(nuZin); nuZin = null; stil(); } afsluiten = false; };
    vragen.push(v); o.stand('zoekt');
    const klaar = draai(noten.concat('David: ' + v.tekst).join('\n'), { v: v, poort: poort, tegen: function () { return !!hit && !v.klaar0; }, begin: leeg });
    await poort; clearTimeout(grens); if (v.oud || dicht) return;
    if (hit && !v.klaar0) { P.nr++; P.bezig = false; o.partner.breek(); leeg(); v.vraag = v.vraag || v.tekst; P.bron.push(hit.tekst); P.noten.push('[Op zijn vraag "' + v.vraag + '" hoorde hij meteen uit het register: "' + hit.tekst + '". Jouw antwoord niet.]'); return pakSnel(v, hit); }
    void reg; let u = await klaar; if (!u.mag) return;
    if (u.geknipt && !u.gezegd && !u.doe.length && u.ok) { u = await draai('[Dit klonk niet, want een getal erin staat nergens in je gegevens: "' + u.geknipt + '". Zeg het opnieuw met het getal zoals het er staat, of zonder getal.]', { v: v, begin: leeg }); if (!u.mag) return; }
    if (!u.ok && !u.gezegd) { vragen.splice(vragen.indexOf(v), 1); return duid(v, s); }   // het model is weg: de gewone weg
    v.klaar = true; v.klaarT = nu(); v.vraag = v.tekst; if (u.doe.length || u.gezegd) afsluiten = false;
    if (u.geknipt && !u.doe.length && !u.gezegd) u.doe.push(['zoek', v.tekst]);   // hij noemde een getal dat nergens staat: opzoeken in plaats van zeggen
    if (u.doe.length && !u.gezegd) { leeg(); speelOpener(v.beurt); }
    v.z = u.doe.slice(0, 2).map(function (d) { return ernaast(v, d[0], d[1], !u.gezegd && u.doe.length === 1); }).filter(Boolean);
    if (!u.gezegd && !u.doe.length) { tel.stil++; if (pauze) hervat(); }
  }
  // Weet een vast register het? Zijn eigen woorden; is het een vervolgje ("en haar nummer?"), dan de hele vraag van het snelle model.
  async function register(v, s) {
    if (s !== 'vraag' || AANSPREEK.test(v.tekst)) return null; const kort = v.tekst.split(/\s+/).length <= 9;
    if (!HANGWOORD.test(v.tekst)) { const h = await pak(v.tekst); if (h || !kort) return h; } else if (!kort) return null;
    const i = regels.indexOf(v.beurt.regel), voor = regels.slice(Math.max(0, i - 10), Math.max(0, i)); if (!voor.length) return null;
    const d = await o.duid(voor, v.tekst); if (!d || d.soort !== 'vraag' || !d.vraag || plat(d.vraag) === plat(v.tekst) || !G.letterlijk(voorStem(d.vraag), [v.tekst].concat(voor.map(function (x) { return x.t; })).map(voorStem).join(' . '))) return null;
    const h = await pak(d.vraag); if (h) v.vraag = d.vraag; return h;
  }
  function ernaast(v, soort, vraag, puur) {
    if (vragen.some(function (x) { return x.partner && !x.klaar && !x.oud && plat(x.vraag) === plat(vraag); })) return null;
    const z = { t: v.t, beurt: { t: v.beurt.t }, tekst: vraag, vraag: vraag, partner: true, soort: soort, puur: puur && soort === 'zoek', na: P.nr, klaar: false, oud: false }; vragen.push(z);
    (async function () { const h = soort === 'zoek' ? await pak(vraag) : null; if (z.oud || dicht) return; if (h) { tel.register++; if (o.bijSnel) o.bijSnel(z, h); return lever(z, h.tekst); } return zoek(z); })().catch(function (e) { log('zoek', e.message); });
    return z;
  }
  // Gevonden. Vroeg hij alleen dit en gebeurde er sindsdien niets, dan letterlijk zoals de bron het geeft; anders brengt de partner het in zodra niemand praat.
  function brengIn(z, tekst) {
    (z.nog || []).forEach(clearTimeout); z.klaar = true; z.klaarT = nu(); z.gevonden = String(tekst).slice(0, 1400); z.stem = voorStem(tekst).slice(0, 1400); P.bron.push(z.gevonden);
    if (z.puur && P.nr === z.na && !oor.praat && !sttOpen && !rij.length && !nuZin) { P.noten.push(z.noot = '[Dit is al opgezocht en letterlijk aan hem verteld, vraag "' + z.vraag + '": "' + z.gevonden + '"]'); zeg(z.stem, { v: z, lees: z.gevonden }); return pomp(); }
    P.in.push(z);
  }
  async function inbrengen() {
    const z = P.in.shift(); if (!z || z.oud) return; const noten = P.noten.splice(0);
    const u = await draai(noten.concat('[GEVONDEN op "' + z.vraag + '"' + (z.weer ? ', nog niet verteld' : '') + ']: ' + z.gevonden).join('\n'), { v: z }); if (dicht) return;
    if (!u.mag) { if (!u.gezegd) straksWeer(z); return; }
    if (u.gezegd) return; if (u.stil && u.ok) { tel.stil++; z.gezegd = true; if (o.vervalt) o.vervalt(z); return; }
    P.noten.push('[Letterlijk aan hem verteld: "' + z.gevonden + '"]'); zeg(voorStem('Over je vraag: ' + z.vraag.replace(/[.?!\s]*$/, '?')) + ' ' + z.stem, { v: z }); pomp();
  }

  // ── het oor ──
  const oor = maakOor({
    begin: function (over) { overStem = over; laatsteDavid = begonT = nu(); if (beurt) beurt.nog = true; o.stand('hoort'); },
    duurt: function (hard, duur) { laatsteDavid = nu(); if (!praat() || pauze) return; if (hard >= DEMP_MS) demp = true; if (hard >= DICHT_HARD_MS && duur >= DICHT_MS) onderbreek(); },
    vast: function (raw) { if (dicht) return; const b = beurt && !beurt.af && begonT - beurt.t < (beurt.v ? NOG_ZELFDE_MS : 6000) ? beurt.raw : []; alvast = { n: raw.length, t: nu(), kopNr: beurt && b === beurt.raw ? beurt.kopNr : 0, p: Promise.resolve(o.stt(Buffer.concat(b.concat(raw)))) }; alvast.p.catch(function () {}); },
    eind: function (raw) { demp = false; const t = nu(); laatsteDavid = t; verstaan(raw, t, overStem).catch(function (e) { log('verstaan-fout', e.message); }); },
  });
  function echoTekst(t) { const w = plat(t).match(/[a-z]{3,}|\d+/g) || [], r = ' ' + plat(regels.filter(function (x) { return x.wie === 'Socev'; }).slice(-3).map(function (x) { return x.t; }).join(' ') + ' ' + (nuZin ? nuZin.tekst : '')).replace(/[^a-z0-9]+/g, ' ') + ' '; return w.length > 0 && w.every(function (x) { return r.indexOf(' ' + x) >= 0; }) && soortSnel(t) !== 'vraag'; }
  const duurMs = function (l) { return l.reduce(function (a, x) { return a + x.length; }, 0) / 48; };
  function noteer(b, volg, tekst) {   // de nieuwste uitschrijving telt; een oudere die later binnenkomt niet meer
    if (volg < b.tekstVan) return; b.tekstVan = volg; b.tekst = tekst;
    if (!b.regel || (regels.indexOf(b.regel) < 0 && alles.indexOf(b.regel) < 0)) b.regel = regel('David', tekst); else if (b.regel.t !== tekst) { b.regel.t = tekst; if (o.regel && loopt()) o.regel(b.regel); }
  }
  function soortP(tekst, metP) { const s = soortSnel(tekst); if (metP && s === 'dank' && tekst.split(/\s+/).length > 7) return 'iets'; return metP && s === 'niets' && antwoordtOp() ? 'iets' : s; }   // "nee" op een vraag van Socev is een antwoord, geen gebrom
  // Hoort dit bij dezelfde beurt? Gemeten van zijn vorige laatste woord tot hij weer begon.
  async function verstaan(raw, t, over) {
    const zelfde = beurt && !beurt.af && begonT - beurt.t < (beurt.v ? NOG_ZELFDE_MS : 6000), b = zelfde ? beurt : (beurt = { af: false, raw: [], kop: '', kopNr: 0, tekst: '', tekstVan: 0, regel: null });
    b.raw.push(raw); while (b.raw.length > 1 && duurMs(b.raw) > RAW_MAX_MS) { b.raw.shift(); log('stt', 'uitschrijven lukt al minuten niet'); } b.nog = false; b.t = t; const volg = (b.volg = (b.volg || 0) + 1);
    if (b.v && !b.v.klaar) laatVallen(b.v);   // hij praat door: de vorige duiding vervalt
    if (b.v && b.v.z) b.v.z.forEach(laatVallen);
    const stukjes = b.raw.slice(), kop = b.kop, kopNr = b.kopNr; let mis = false;   // elke uitschrijving = het vastgezette begin + alles daarna
    sttOpen++; let tekst = ''; const al = alvast; alvast = null; try { tekst = String(await (al && al.kopNr === kopNr && raw.length >= al.n && raw.length - al.n < 48 * 260 && nu() - al.t < 1200 ? al.p : o.stt(Buffer.concat(stukjes))) || '').trim(); } catch (e) { mis = true; log('stt', e.message); } finally { sttOpen--; }
    const lang = duurMs(stukjes); if (!mis && b.kopNr === kopNr && lang > (tekst ? KOP_MS : LEEG_MAX_MS)) { b.kop = [kop, tekst].filter(Boolean).join(' '); b.kopNr++; b.raw = b.raw.slice(stukjes.length); }
    tekst = [kop, tekst].filter(Boolean).join(' ');
    log('verstaan', tekst, nu() - t + ' ms'); if (volg !== b.volg) { if (tekst && !(over && echoTekst(tekst))) noteer(b, volg, tekst); return; }   // hij praatte door: wel alvast bewaren wat er staat
    if (!tekst) { if (!oor.praat) hervat(); return; }
    if (over && echoTekst(tekst)) { log('eigen stem', tekst); if (!b.tekst) b.af = true; hervat(); return; }
    noteer(b, volg, tekst); if (o.tekst) o.tekst('david', tekst);
    if (b.nog || dicht) return;
    const metP = partnerAan(), s = soortP(tekst, metP); klaarSoort = s;
    if (s === 'leeg' || s === 'niets') { b.af = s === 'niets'; hervat(); return; }
    if (s === 'dank') { b.af = true; wisMond(); afsluiten = true; if (nu() - laatsteStem > 300) zeg(DANK[dankNr++ % DANK.length], {}); return; }
    if (s === 'stop') { b.af = true; vragen.forEach(function (v) { if (!v.klaar) laatVallen(v); }); if (P.bezig) { P.nr++; P.bezig = false; o.partner.breek(); } P.in.splice(0).forEach(function (z) { if (o.vervalt) o.vervalt(z); }); wisMond(); stil(); afsluiten = true; return; }
    if (s === 'contact') { b.af = true; hervat(); if (!rij.length) { const v = vragen.filter(function (x) { return !x.klaar && !x.oud && (x.zoekt || !x.beurt.v); }).pop(); zeg(v ? stand(v) : HIER, {}); } return; }
    // een halve zin ("wat is het nummer van"): even laten uitpraten; komt er niets meer, dan toch duiden
    if (metP) nogNiet(volg > 1 ? b : null);
    const flard = metP && tekst.split(/\s+/).length <= 2 && !antwoordtOp();   // "Het." of "Teun." is het begin van een zin
    if ((HANGT.test(tekst) && !(metP && /\p{L}{2,}\W+(?:eigenlijk|weten|in totaal|vorig jaar)\?\s*$/iu.test(tekst))) || flard) { await new Promise(function (r) { setTimeout(r, flard ? FLARD_MS : HANG_MS); }); if (volg !== b.volg || b.nog || b.v || dicht) return; }
    const v = b.v = { t: nu(), beurt: b, tekst: tekst, vraag: null, klaar: false, oud: false }; v.p = (metP ? partner(v, s, volg > 1) : duid(v, s)).catch(function (e) { log('duid-fout', e.message); if (!v.klaar && !v.oud) zoek(v); });
  }
  function laatVallen(v) { if (v.oud || v.klaar) return; v.oud = true; (v.nog || []).forEach(clearTimeout); if (v.job && o.vervalt) o.vervalt(v); }
  const pak = function (x) { return Promise.resolve(o.snel(x)).catch(function () { return null; }); };
  async function duid(v, s) {
    const i = regels.indexOf(v.beurt.regel), voor = regels.slice(Math.max(0, i - 10), Math.max(0, i)), nieuw = function () { const p = pauze; pauze = null; if (p) p.zinnen.forEach(schrap); rij.forEach(function (z) { if (z.meta.v && z.meta.v !== v && z.meta.v.beurt === v.beurt) schrap(z); }); if (nuZin && nuZin.meta.v && nuZin.meta.v !== v && nuZin.meta.v.beurt === v.beurt) { schrap(nuZin); nuZin = null; stil(); } afsluiten = false; };
    const p = o.duid(voor, v.tekst); p.catch(function () {}); let hit = null;
    if (s === 'vraag' && !HANGWOORD.test(v.tekst)) hit = await pak(v.tekst);
    if (v.oud) return;
    if (hit) { v.vraag = v.tekst; nieuw(); vragen.push(v); return pakSnel(v, hit); }
    if (s === 'vraag' && !oor.praat && !AANSPREEK.test(v.tekst)) { nieuw(); speelOpener(v.beurt); }
    let d; try { d = await p; } catch (e) { log('duiden', e.message); d = { soort: s === 'vraag' ? 'vraag' : 'niets', vraag: v.tekst }; }
    if (v.oud) return; log('duid', d.soort, d.vraag || d.zeg);
    // het snelle model mag verwijzingen invullen, geen getal, tijd of bedrag erbij bedenken: dan gelden zijn eigen woorden
    if (d.vraag && !G.letterlijk(voorStem(d.vraag), [v.tekst].concat(voor.map(function (x) { return x.t; })).map(voorStem).join(' . '))) { log('eigen woorden'); d.vraag = v.tekst; }
    if (d.soort === 'vraag') { hit = await pak(d.vraag || v.tekst); if (v.oud) return; if (!hit) speelOpener(v.beurt); }
    if (d.soort === 'gesprek') { const z = voorStem(d.zeg || '');
      const stuk = z && !/\?\s*$/.test(z) && plat(z).replace(/[^a-z]/g, '') !== plat(v.tekst).replace(/[^a-z]/g, '') ? bronstuk(z, v.tekst) : null;
      if (stuk) { nieuw(); v.klaar = true; v.klaarT = nu(); v.stem = stuk; tel.uit_gesprek++; vragen.push(v); return zeg(/langza/i.test(v.tekst) ? stuk.replace(/, /g, '. ') : stuk, { v: v }); }
      d = { soort: 'vraag', vraag: d.vraag || v.tekst }; }
    if (d.soort === 'niets' || d.soort === 'ander') { v.klaar = true; if (pauze) return hervat(); if (s === 'vraag' && (d.soort === 'niets' || v.beurt.opener) && !AANSPREEK.test(v.tekst)) { tel.niet_verstaan++; zeg(NIET[dankNr++ % 2], {}); } return; }   // het klonk als een vraag maar er is geen chocola van te maken
    nieuw(); v.vraag = d.vraag || v.tekst; v.over = d.over && !onbekend(d.over, [v.tekst].concat(voor.map(function (x) { return x.t; })), true).length ? d.over : ''; v.vervangt = d.vervangt; 
    if (v.vervangt) { vragen.forEach(laatVallen); wisMond(); }
    speelOpener(v.beurt); vragen.push(v); if (hit) return pakSnel(v, hit);
    return zoek(v);
  }
  // Herhalen mag alleen als zijn woorden daar echt op slaan: een dag of naam die hij noemt staat erin, en hij vraagt om herhaling of noemt er iets uit ("En dinsdag?" is dus een nieuwe vraag).
  function slaatOp(tekst, stuk) {
    const b = ' ' + plat(stuk).replace(/[^a-z0-9]+/g, ' ') + ' ', moet = (plat(tekst).match(/\b(?:(?:maan|dins|woens|donder|vrij|zater|zon)dag|januari|februari|maart|april|juni|juli|augustus|september|oktober|november|december|vandaag|morgen|gisteren|vorig|volgend)\b/g) || []).concat((tekst.match(/(?<=\p{L}[^.!?]*\s)\p{Lu}\p{L}{2,}/gu) || []).map(plat).filter(function (x) { return !/^so[ck]e/.test(x); }));
    if (!moet.every(function (x) { return b.indexOf(' ' + x) >= 0; })) return false;
    return NOGEENS.test(tekst) || (plat(tekst).match(/[a-z]{4,}/g) || []).some(function (x) { return !/^(?:hadden|hebben|heeft|over|gemaakt|weer|eigenlijk|ervan|waren|moet|moest|staat|werkt)$/.test(x) && b.indexOf(' ' + x) >= 0; });
  }
  // Hij zegt nooit de zin van het model, maar het onveranderde stukje van Socev waar die op slaat: zo kan een naam niet bij het verkeerde bedrag belanden.
  function bronstuk(z, tekst) {
    const namen = z.match(/(?<=\p{L}[^.!?]*\s)\p{Lu}\p{L}{2,}/gu) || [], getal = G.getallen(z).some(function (x) { return x !== 'n1'; }), woord = function (x) { return (plat(x).match(/[a-z]{4,}/g) || []).filter(function (w) { return G.getallen(w).length === 0; }); };
    const past = function (stuk) { const b = ' ' + plat(stuk).replace(/[^a-z0-9]+/g, ' ') + ' '; if (!namen.every(function (n) { return b.indexOf(' ' + plat(n)) >= 0; }) || !G.letterlijk(z, stuk)) return false; const w = woord(z), n = w.filter(function (x) { return b.indexOf(x) >= 0; }).length; return getal || namen.length ? true : w.length > 0 && n >= w.length * 0.6; };
    const socev = regels.filter(function (x) { return x.wie === 'Socev'; }).slice(-12).reverse();
    for (const r of socev) for (const zin of TS.zinnen(r.t)) { if (!past(zin) || !slaatOp(tekst, zin)) continue; const l = zin.replace(/[.!?]+$/, '').split(/[,;:] /); if (l.length > 1 && l.every(function (x) { return woord(x).length; })) { const k = l.filter(function (x) { return past(x) && slaatOp(tekst, x) && woord(tekst + ' ' + z).some(function (w) { return woord(x).indexOf(w) >= 0; }); }).sort(function (a, b) { return a.length - b.length; })[0]; if (k) return k[0].toUpperCase() + k.slice(1) + '.'; } return zin; }
    return null;
  }
  function speelOpener(b) {
    if (b.opener || !o.opener || dicht || oor.praat || praat() || nuZin || rij.length) return; b.opener = true;
    const z = o.opener(b.tekst); if (z && z.pcm && z.pcm.length) { tel.gehoord++; log('gehoord'); zeg('', { pcm: z.pcm }); pomp(); }
  }
  function pakSnel(v, hit) { tel.register++; if (o.bijSnel) o.bijSnel(v, hit); lever(v, hit.tekst); }
  function lever(v, tekst) {
    if (v.klaar || v.oud) return; if (v.partner) return brengIn(v, tekst); v.klaar = true; v.klaarT = nu(); v.stem = voorStem(tekst).slice(0, 1400);
    const leeft = function (x) { return x.gezegd || (nuZin && nuZin.meta.v === x) || rij.some(function (z) { return !z.weg && z.meta.v === x; }); };
    if (vragen.some(function (x) { return x !== v && x.klaar && x.stem === v.stem && v.klaarT - x.klaarT < 8000 && (plat(x.vraag) === plat(v.vraag) || v.beurt === x.beurt) && leeft(x); })) { log('zelfde antwoord'); if (o.gezegd) o.gezegd(v); return; }   // hij vulde alleen aan wat al beantwoord werd
    const later = vragen.some(function (x) { return x !== v && x.t > v.t && !x.oud; });   // hij vroeg intussen iets anders: zeg waar dit over gaat
    zeg((later && v.over ? 'Nog even over ' + String(v.over).replace(/[.?!]+$/, '') + ': ' : '') + v.stem, { v: v }); pomp();
  }
  async function zoek(v) {
    if (v.zoekt || v.klaar) return; v.zoekt = true; tel.zoek++; o.stand('zoekt'); const t = nu();
    v.nog = v.partner && !v.puur ? [] : [setTimeout(function () { nog(v); }, v.partner ? NOG_P_MS : NOG_MS)];
    const eerst = v.t + NOG_ZELFDE_MS - 700 - nu(); if (eerst > 0) await new Promise(function (r) { setTimeout(r, eerst); });
    if (v.oud || dicht) { v.nog.forEach(clearTimeout); return; }
    let r = null; try { r = await o.zoek(v.vraag || v.tekst, v); } catch (e) { log('zoek', e.message); }
    v.nog.forEach(clearTimeout); if (v.oud || dicht) return; log('gevonden na', nu() - t);
    if (r && r.later) { if (!v.partner) zeg(voorStem(r.tekst), {}); else if (o.later) o.later(v); r = await Promise.resolve(r.later).catch(function () { return null; }); if (!r || !r.tekst || v.oud || dicht) return; }   // de melding zelf telt nooit als antwoord
    lever(v, r && r.tekst ? r.tekst : MISLUKT);
  }
  // Eén keer, en alleen wat waar is: waar hij in zoekt en hoe lang dat meestal duurt (gemeten: een gewone beurt is in de helft van de gevallen na 25 s klaar).
  function nog(v) { if (v.klaar || v.oud || dicht || praat() || oor.praat || rij.length || vragen[vragen.length - 1] !== v) return; v.gemeld = true; if (v.partner) return zeg('Dat kost een halve minuut zoeken.', {}); zeg(voorStem((o.bronZin && o.bronZin(v)) || 'Dit moet ik opzoeken.') + ' Reken op een halve minuut; praat gerust door.', {}); }
  function stand(v) { const s = Math.round((nu() - v.t) / 5000) * 5; return voorStem((o.bronZin && o.bronZin(v)) || 'Ik zoek het nog op.') + (s >= 10 ? ' Ik ben nu ' + G.vol(s) + ' seconden bezig.' : '') + (s < 30 ? ' Meestal duurt het een halve minuut.' : ' Dat is langer dan normaal.'); }

  const tik = setInterval(function () {
    if (dicht) return; pomp(); const t = nu(); while (straks.length && straks[0].t <= t) { const x = straks.shift(); if (o.gezegd) o.gezegd(x.v); }
    if (pauze && !oor.praat && !sttOpen && !P.bezig && t - laatsteDavid > 2500) hervat();   // er kwam niets verstaanbaars achteraan
    if (P.in.length && !P.bezig && !oor.praat && !sttOpen && !pauze && !nuZin && !rij.length && t > speelTot + 250 && t - laatsteDavid > 500) inbrengen();
    const bezig = nuZin || rij.length || sttOpen || oor.praat || P.bezig || P.in.length || vragen.some(function (v) { return v.zoekt && !v.klaar && !v.oud && t - v.t < WACHT_MAX_MS; });
    if (t - t0 > MAX_MS) return stop('te lang'); if (!bezig && t - Math.max(laatsteDavid, laatsteStem, speelTot, t0) > (afsluiten ? RUST_DAG_MS : RUST_MS)) return stop('stil');
  }, 40);
  setTimeout(function () { if (!dicht) o.stand('luistert'); }, 0);
  function info(open) { return { open: !!open, sec: Math.round((nu() - t0) / 1000), eerste: ms.eerste, antwoord: ms.antwoord, tel: tel, regels: regels, alles: alles, vragen: vragen.length }; }
  function stop(reden) {
    if (na) { if (reden !== 'knop' && reden !== 'lijn weg') na.af(null); return; }   // de telefoon hangt na Klaar zelf op; een nieuw gesprek of uit = meteen boeken
    if (dicht) return; const v = beurt && beurt.v, sprak = !!nuZin || praat(), net = nu() - laatsteDavid < KLAAR_NET_MS;
    const wil = reden === 'knop' && partnerAan() && net && !sprak && (oor.praat || sttOpen > 0 || (!!beurt && !beurt.af && !!beurt.tekst && !(v && !v.oud && (v.klaar || v.klaar0))));
    if (reden !== 'lijn weg') straks.splice(0).forEach(function (x) { if (o.gezegd) o.gezegd(x.v); }); dicht = true; clearInterval(tik); const brak = P.bezig || !!v; if (P.bezig) { P.nr++; P.bezig = false; o.partner.breek(); } vragen.forEach(function (x) { (x.nog || []).forEach(clearTimeout); }); wisMond(); log('dicht', reden);
    if ((!oor.praat && !sttOpen && !wil) || reden === 'nieuw gesprek' || reden === 'uit') return o.klaar(reden, info(), null);
    // Uitschrijven kan haperen: zijn woorden wachten daarop (LAATSTE_MS), ook als het voor een antwoord hardop dan te laat is (NALOOP_MS).
    const T = na = { weg: false, laat: false, af: function (u) { if (T.weg) return; T.weg = true; clearTimeout(T.klok); const open = sttOpen > 0; o.klaar(reden, info(open), T.laat && u ? { antwoord: '', doe: u.doe.length ? u.doe : [] } : u); if (open) T.rest(); },
      rest: async function () { const tot = nu() + LAATSTE_MS; while (sttOpen && nu() < tot) await new Promise(function (r) { setTimeout(r, 100); }); if (o.laat) o.laat(info(false)); } };   // al een nieuw gesprek: het verslag volgt zodra zijn laatste woorden er zijn
    T.klok = setTimeout(function () { T.laat = true; if (!sttOpen) T.af(wil && beurt && beurt.tekst && !beurt.af ? { antwoord: '', doe: [['socev', beurt.tekst]] } : null); }, NALOOP_MS);
    naloop(wil, brak).then(na.af, function (e) { log('naloop-fout', e.message); na.af(null); });
  }
  async function naloop(wil, brak) {
    if (oor.praat) oor.slot(); const tot = nu() + LAATSTE_MS; while (sttOpen && nu() < tot) await new Promise(function (r) { setTimeout(r, 25); });   // zijn laatste woorden horen erbij
    const b = beurt, metP = partnerAan(); if (na.weg || !wil || !b || b.af || !b.tekst) return null; const s = soortP(b.tekst, metP); if (s !== 'vraag' && s !== 'iets') return null; if (na.laat) return { antwoord: '', doe: [['socev', b.tekst]] };
    tel.naloop++; const v = { t: nu(), beurt: b, tekst: b.tekst, vraag: b.tekst }, geef = function (t, doe) { if (na.weg) return null; if (t) regel('Socev', t); return { antwoord: t, doe: doe || [] }; };
    const hit = await Promise.race([register(v, s).catch(function () { return null; }), new Promise(function (r) { setTimeout(r, REG_WACHT_MS); })]); if (na.weg) return null; if (hit) { tel.register++; if (o.bijSnel) o.bijSnel(v, hit); return geef(hit.tekst); }
    if (metP) for (let k = 0, bericht = P.noten.splice(0).concat(brak ? DOOR : [], 'David: ' + b.tekst, '[Hij tikte op Klaar: hij is uitgepraat en wacht op je antwoord. Daarna is het gesprek dicht, dus geen wedervraag. Reageer in elk geval kort op wat hij vertelde; STIL alleen bij de radio of als hij het tegen iemand anders had.]').join('\n'); k < 2; k++) {
      const uit = [], doe = []; let knip = ''; const lezer = PT.maakLezer({ stil: function () {}, doe: function (x, t) { doe.push([x, t]); }, zin: function (z) { if (knip) return; if (PT.vul(z)) { tel.vulzin_weg++; return; } if (PT.vreemd(z, ctx(uit)).length) { tel.getal_weg++; knip = z; return; } uit.push(z); } });
      tel.partner++; const r = await o.partner.zeg(bericht, function () {}); if (na.weg) return null; if (!r.ok) { tel.partner_mis++; break; } lezer.voeg(r.tekst, true);
      if (knip && !uit.length && !doe.length) { bericht = '[Dit klonk niet, want een getal erin staat nergens in je gegevens: "' + knip + '". Zeg het opnieuw met het getal zoals het er staat, of zonder getal.]'; continue; }
      if (!uit.length && !doe.length) { tel.stil++; return null; }
      return geef(uit.concat(doe.length ? (doe[0][0] === 'zoek' ? 'Dat zoek ik op; het staat straks in de app.' : uit.length ? [] : 'Dat pak ik op; het staat straks in de app.') : []).join(' '), doe.slice(0, 2));
    }
    return geef('Daar kom ik zo op terug, in de app.', [['socev', b.tekst]]);   // het model is weg: een gewone beurt, en dat zeggen
  }
  function breng(tekst, job) { if (dicht || !tekst) return; P.bron.push(tekst); P.noten.push('[Letterlijk aan hem verteld, nog van een vorig gesprek: "' + tekst.slice(0, 1400) + '"]'); zeg(voorStem(tekst).slice(0, 1400), { v: { job: job, klaar: true, t: nu(), beurt: { t: nu() }, tekst: tekst } }); }   // iets uit een vorig gesprek dat hij nog niet hoorde
  return { breng: breng, partner: P, in: function (buf) { if (!dicht) oor.in(buf, nu() < speelTot + 120 ? Math.max(luid, 900) : 0); }, stop: stop, info: info, get dicht() { return dicht; } };
}
module.exports = { maakKeten, DUID_SYS, VAST };
