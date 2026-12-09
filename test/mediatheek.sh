#!/usr/bin/env bash
# Toetst mediatheek.js (wv1269, App Mediatheek; opdracht David 24-10-2026; sinds wv1397 één beschrijving per bestand) en de koppeling in
# server.js. Toetst: de oude paginavorm (alleen nog voor de overzetting), de kaft (koppen, uitleg, paginalinks; oude regels en het sjabloon
# tellen niet), beschrijvingen (velden, omschrijving, datum, favoriet, twee bestanden, categorie zonder kop achteraan, kaft weg = stukken
# blijven), één fout = één stuk (geen kop, veld dubbel, lijst, datum, geen categorie, andere map, buiten 20_Prive, soort, ontbreekt,
# zonder zusterbestand, niet genoemd, symlink, hardlink, FIFO), niet van ons (gewone bronnotitie, symlink-beschrijving, punt-map,
# koppelmap), NFD-naam, bestand (base64, type, 404 zonder geldige beschrijving, ook uit een warme lijst, 413), /health zonder inhoud,
# zonder ovis-register.js, en server.js (dispatch, privé-module dicht op een vaste plek, tellers vooraf, stil bij 200, reden zonder pad,
# /health, uitrol-lijst, Dockerfile); sinds wv4118 ook volgorde nieuw → oud, nieuw/toegevoegd en speelduur (mp3/wav/m4a). Raakt de echte vault niet. Gebruik: bash test/mediatheek.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), path = require('path'), os = require('os');
const M = require('./mediatheek.js');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }

(async function () {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'mt1269-'));
  const V = path.join(W, 'vault');
  const zet = (p, t) => { fs.mkdirSync(path.dirname(path.join(V, p)), { recursive: true }); fs.writeFileSync(path.join(V, p), t); };
  const MP3 = Buffer.from('ID3\u0003\u0000proef-mp3-inhoud', 'binary');
  zet('20_Prive/Bronnen/Shizzle/Lied A (Sven).mp3', MP3);
  zet('20_Prive/Bronnen/Shizzle/Lied B.mp3', MP3);
  zet('20_Prive/Bronnen/Shizzle/Hoes.pdf', '%PDF-1.4');
  zet('20_Prive/Bronnen/Shizzle/Tekst.md', '# tekst\n');
  zet('20_Prive/Bronnen/Shizzle/Pagina.html', '<p>x</p>');
  zet('20_Prive/.verborgen/geheim.mp3', MP3);
  zet('10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3', MP3);
  zet('00_Systeem/x.mp3', MP3);
  zet('20_Prive/Niet gelinkt.mp3', MP3);
  zet('20_Prive/Groot.mp3', Buffer.alloc(10));
  fs.mkdirSync(path.join(V, '20_Prive/Map.mp3'), { recursive: true });
  fs.symlinkSync(path.join(V, '10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3'), path.join(V, '20_Prive/Link.mp3'));
  fs.writeFileSync(path.join(W, 'buiten.mp3'), MP3);
  const pagina = [
    '---', 'type: index', 'updated: 2026-10-24', '---', '', '# Mediatheek', '', 'Uitleg voor Socev met [[20_Prive/Bronnen/Shizzle/Lied B.mp3|mp3]].', '',
    '## Shizzle', '',
    '- **"Lied A!"** — Sven, 19-10-2026; feestnummer met een couplet per lid. Bestand',
    '  [[20_Prive/Bronnen/Shizzle/Lied A (Sven).mp3|mp3]].',
    '- **"Single"** — Sven, 23-10-2026; de "single" met albumhoes.',
    '  *Nog geen bestand:* kwam als spraakbericht in de groep.',
    '- **Twee bestanden** — Stef, 2026-01-05. Bestanden [[20_Prive/Bronnen/Shizzle/Lied B.mp3|mp3]] en [hoes](20_Prive/Bronnen/Shizzle/Hoes.pdf).',
    '',
    'Meer over de liedjes: [[20_Prive/Shizzle/Index|Shizzle]] § Liedjes.',
    '',
    '## Gedichten',
    '',
    '- **Bundel** — Davids eigen bundel, ± 2000–2004: [[20_Prive/Gedichten/Index|Gedichten]] en [[10_Zakelijk/X|zakelijk]].',
    '',
    '## Proeven',
    '- **Buiten** — x, 1-2-2026. Bestand [[10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3|mp3]] [[00_Systeem/x.mp3|mp3]] [[../buiten.mp3|mp3]] [[/etc/passwd.mp3|x]] [[20_Prive/.verborgen/geheim.mp3|mp3]] [[20_Prive/../10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3|mp3]].',
    '- **Soorten** — x, 1-2-2026. Bestand [[20_Prive/Bronnen/Shizzle/Tekst.md|md]] [[20_Prive/Bronnen/Shizzle/Pagina.html|html]].',
    '- **Raar** — x, 1-2-2026. Bestand [[20_Prive/Link.mp3|mp3]] [[20_Prive/Map.mp3|mp3]] [[20_Prive/Weg.mp3|mp3]] [[20_Prive/Groot.mp3|mp3]] [[20_Prive/Bronnen/Shizzle/Lied%20B.mp3|mp3]].',
    '### Sub',
    '- **Onder sub** — Wie, 2026-02-03',
    '',
  ].join('\n');
  zet('20_Prive/Mediatheek.md', pagina);

  // ── 1. lezen ──
  const O = M.leesPagina(pagina);
  toets('1a drie onderwerpen, intro boven het eerste overgeslagen', JSON.stringify(O.map((o) => o.naam)) === '["Shizzle","Gedichten","Proeven"]', O.map((o) => o.naam));
  const a = O[0].items[0];
  toets('1b titel zonder quotes, wie, datum ISO', a.titel === 'Lied A!' && a.wie === 'Sven' && a.datum === '2026-10-19', a);
  toets('1c omschrijving zonder "Bestand [[…]]"', a.omschrijving === 'feestnummer met een couplet per lid.', a.omschrijving);
  toets('1d vervolgregel hoort bij het item (bestand gevonden)', a.bestanden.length === 1 && a.bestanden[0].pad === '20_Prive/Bronnen/Shizzle/Lied A (Sven).mp3', a.bestanden);
  const s = O[0].items[1];
  toets('1e "Nog geen bestand" = noot, niet in de omschrijving', s.noot === 'kwam als spraakbericht in de groep.' && s.omschrijving === 'de "single" met albumhoes.' && s.bestanden.length === 0, s);
  const t = O[0].items[2];
  toets('1f ISO-datum en twee bestanden (wikilink + md-link)', t.datum === '2026-01-05' && t.bestanden.length === 2 && t.bestanden[1].ext === 'pdf' && t.omschrijving === null, t);
  toets('1g uitleg van het onderwerp als platte tekst', O[0].uitleg[0] === 'Meer over de liedjes: Shizzle § Liedjes.', O[0].uitleg);
  const g = O[1].items[0];
  toets('1h zonder datum: wie leeg, omschrijving heel, paginalink', g.wie === null && g.datum === null && /^Davids eigen bundel, ± 2000–2004: Gedichten en zakelijk\.$/.test(g.omschrijving) && g.paginas[0].pad === '20_Prive/Gedichten/Index.md', g);
  toets('1i ### valt onder het lopende onderwerp', O[2].items.length === 4 && O[2].items[3].titel === 'Onder sub' && O[2].items[3].datum === '2026-02-03', O[2].items.map((i) => i.titel));
  toets('1j schoonDoel weigert .., absoluut, punt-map, schema, NUL', ['../a.mp3', '/etc/a.mp3', '20_Prive/.x/a.mp3', 'https://x/a.mp3', 'a\u0000.mp3', '20_Prive//a.mp3'].every((p) => M.schoonDoel(p) === null) && M.schoonDoel('20_Prive/a b.mp3#x|y') === '20_Prive/a b.mp3');

  // ── 2. wv1397: beschrijvingen naast het bestand ──
  const SH = '20_Prive/Bronnen/Shizzle', FL = '20_Prive/Bronnen/Archief/Muziek';
  const besch = (velden, romp) => ['---', 'type: bron', 'bron_soort: mediatheek', 'domein: Prive', 'access_context: strikt_prive', 'status: actueel']
    .concat(velden, ['---', '', romp === undefined ? 'Omschrijving van het stuk.' : romp, '', 'Meer: [[20_Prive/Shizzle/Index]].', '']).join('\n');
  const bl = (pad) => ['bestanden:', '  - "[[' + pad + ']]"'];
  zet(SH + '/Lied C.mp3', MP3);
  zet(SH + '/Lied C.md', besch(['categorie: Shizzle', 'titel: "Lied C: het vervolg"', 'wie: Sven', 'datum: 2026-10-23   # dag bekend', 'favoriet: true'].concat(bl(SH + '/Lied C.mp3')), '# Kop\n\nSpoken word in de toon\nvan een **rapport**.'));
  zet(SH + '/Lied D.m4a', MP3); zet(SH + '/Lied D.pdf', '%PDF-1.4');
  zet(SH + '/Lied D.md', besch(['categorie: shizzle', 'titel: Lied D', 'datum_tekst: oktober 2026', 'bestanden:', '  - "[[' + SH + '/Lied D.m4a]]"', '  - "[[Lied D.pdf]]"']));
  zet(FL + '/Track 1.mp3', MP3); zet(FL + '/Track 1.md', besch(['categorie: Eigen muziek', 'titel: Track 1', 'wie: David', 'datum: 11-3-2002'].concat(bl(FL + '/Track 1.mp3'))));
  zet(FL + '/Track zonder.mp3', MP3);   // geen beschrijving: telt bij zonder_beschrijving
  zet(FL + '/Project.flp', 'flp');     // geen geluid: telt niet
  zet('20_Prive/Bronnen/Overig/Ding.mp3', MP3); zet('20_Prive/Bronnen/Overig/Ding.md', besch(['categorie: Aardig', 'titel: Ding'].concat(bl('20_Prive/Bronnen/Overig/Ding.mp3'))));
  // kapot: elk raakt alleen zichzelf
  const K = '20_Prive/Bronnen/Kapot';
  zet(K + '/Geen kop.mp3', MP3); zet(K + '/Geen kop.md', 'bron_soort: mediatheek\ncategorie: Shizzle\n\nvergeten streepjes\n');
  zet(K + '/Dubbel.mp3', MP3); zet(K + '/Dubbel.md', besch(['categorie: Shizzle', 'categorie: Anders'].concat(bl(K + '/Dubbel.mp3'))));
  zet(K + '/Lijst.mp3', MP3); zet(K + '/Lijst.md', besch(['categorie: [Shizzle, Anders]'].concat(bl(K + '/Lijst.mp3'))));
  zet(K + '/Datum.mp3', MP3); zet(K + '/Datum.md', besch(['categorie: Shizzle', 'datum: 2026-13-45'].concat(bl(K + '/Datum.mp3'))));
  zet(K + '/Geen cat.mp3', MP3); zet(K + '/Geen cat.md', besch(bl(K + '/Geen cat.mp3')));
  zet(K + '/Andere map.mp3', MP3); zet(K + '/Andere map.md', besch(['categorie: Shizzle'].concat(bl(SH + '/Lied C.mp3'))));
  zet(K + '/Buiten.mp3', MP3); zet(K + '/Buiten.md', besch(['categorie: Shizzle', 'bestanden:', '  - "[[' + K + '/Buiten.mp3]]"', '  - "[[10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3]]"']));
  zet(K + '/Soort.mp3', MP3); zet(K + '/Soort.html', '<p>x</p>'); zet(K + '/Soort.md', besch(['categorie: Shizzle', 'bestanden:', '  - "[[' + K + '/Soort.mp3]]"', '  - "[[' + K + '/Soort.html]]"']));
  zet(K + '/Ontbreekt.mp3', MP3); zet(K + '/Ontbreekt.md', besch(['categorie: Shizzle', 'bestanden:', '  - "[[' + K + '/Ontbreekt.mp3]]"', '  - "[[' + K + '/Weg.flp]]"']));
  zet(K + '/Zonder zus.md', besch(['categorie: Shizzle'].concat(bl(K + '/Bestaat niet.mp3'))));   // losgeraakt: het mp3 is verhuisd
  zet(K + '/Niet genoemd.mp3', MP3); zet(K + '/Niet genoemd.md', besch(['categorie: Shizzle'].concat(bl(K + '/Dubbel.mp3'))));
  zet(K + '/Twee links.mp3', MP3); zet(K + '/Twee links.md', besch(['categorie: Shizzle', 'bestanden:', '  - "[[' + K + '/Twee links.mp3]] [[' + K + '/Dubbel.mp3]]"']));
  zet(K + '/Geen lijst.mp3', MP3); zet(K + '/Geen lijst.md', besch(['categorie: Shizzle']));
  zet(K + '/Pad.mp3', MP3); zet(K + '/Pad.md', besch(['categorie: Shizzle', 'bestanden:', '  - "[[' + K + '/Pad.mp3]]"', '  - "[[../../10_Zakelijk/x.mp3]]"']));
  // symlink- en hardlinkbestand
  fs.symlinkSync(path.join(V, '10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3'), path.join(V, K, 'Link.mp3'));
  zet(K + '/Link.md', besch(['categorie: Shizzle'].concat(bl(K + '/Link.mp3'))));
  fs.linkSync(path.join(V, '10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3'), path.join(V, K, 'Hard.mp3'));
  zet(K + '/Hard.md', besch(['categorie: Shizzle'].concat(bl(K + '/Hard.mp3'))));
  // niet van ons: een gewone bronnotitie naast een pdf, een beschrijving die zelf een symlink is, een punt-map, een symlink-map
  zet('20_Prive/Bronnen/Brief.pdf', '%PDF'); zet('20_Prive/Bronnen/Brief.md', '---\ntype: bron\nbron_soort: pdf\n---\nkapot: [\n');
  zet('20_Prive/Bronnen/Kapotte notitie.pdf', '%PDF'); zet('20_Prive/Bronnen/Kapotte notitie.md', 'geen kop, gewone tekst\n');
  zet('10_Zakelijk/Besch.md', besch(['categorie: Shizzle'].concat(bl('10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3'))));
  zet('20_Prive/Bronnen/Gelinkt.mp3', MP3); fs.symlinkSync(path.join(V, '10_Zakelijk/Besch.md'), path.join(V, '20_Prive/Bronnen/Gelinkt.md'));
  zet('20_Prive/.verborgen/geheim.md', besch(['categorie: Shizzle'].concat(bl('20_Prive/.verborgen/geheim.mp3'))));
  zet('10_Zakelijk/Map/Opname.mp3', MP3); zet('10_Zakelijk/Map/Opname.md', besch(['categorie: Shizzle'].concat(bl('20_Prive/Koppelmap/Opname.mp3'))));
  fs.symlinkSync(path.join(V, '10_Zakelijk/Map'), path.join(V, '20_Prive/Koppelmap'));
  // NFD-naam op schijf, NFC in de beschrijving (Drive/macOS): zelfde bestand
  zet(SH + '/' + 'Köln.mp3'.normalize('NFD'), MP3); zet(SH + '/Köln.md', besch(['categorie: Shizzle', 'titel: Köln'].concat(bl(SH + '/Köln.mp3'))));
  // de kaft: koppen, uitleg, oude opsommingsregels en het sjabloon tellen niet
  const kaft = ['---', 'type: index', '---', '', '# Mediatheek', '', 'Zo werkt het:', '', '```markdown', '---', 'bron_soort: mediatheek', 'categorie: Shizzle', '## Geen kop', '---', '```', '',
    '## Eigen muziek (Fruityloops, 2001–2005)', '', 'Zelfgemaakt; zie [[20_Prive/Archief/Rommel|Rommel]] en [[10_Zakelijk/X|zakelijk]].', '',
    '## Shizzle', '', '- **"Oud"** — Sven, 19-10-2026; oude regel. Bestand', '  [[20_Prive/Bronnen/Shizzle/Lied A (Sven).mp3|mp3]].', '', 'Meer over de liedjes: [[20_Prive/Shizzle/Index|Shizzle]].', '',
    '## Gedichten van David', '', 'Davids bundel: [[20_Prive/Gedichten/Index|Gedichten]].', '', '## Leeg', '', '- alleen een oude regel', ''].join('\n');
  zet('20_Prive/Mediatheek.md', kaft);
  const K1 = M.leesKaft(kaft);
  toets('2a kaft: koppen in volgorde, sjabloon in code-blok telt niet', JSON.stringify(K1.map((k) => k.naam)) === '["Eigen muziek (Fruityloops, 2001–2005)","Shizzle","Gedichten van David","Leeg"]', K1.map((k) => k.naam));
  toets('2b kaft: oude opsommingsregel is geen uitleg, alinea wel', JSON.stringify(K1[1].uitleg) === '["Meer over de liedjes: Shizzle."]' && K1[3].uitleg.length === 0, K1[1].uitleg);
  toets('2c kaft: paginalinks uit de uitleg', K1[2].paginas[0].pad === '20_Prive/Gedichten/Index.md' && K1[0].paginas.length === 2, K1.map((k) => k.paginas));
  toets('2d catSleutel: haakjes, hoofdletters, accenten', M.catSleutel('Eigen muziek (Fruityloops, 2001–2005)') === 'eigen muziek' && M.catSleutel('SHÏZZLE') === 'shizzle');

  const m = M.maak({ vault: V, cacheMs: 0 });
  const st = m.stand();
  toets('2e stand 200 zonder interne velden', st.status === 200 && !('_perId' in st.j) && st.j.kaft === true, st.status);
  const O1 = st.j.onderwerpen;
  toets('2f volgorde: koppen van de kaft, categorie zonder kop achteraan, lege kop weg', JSON.stringify(O1.map((o) => o.naam)) === '["Eigen muziek (Fruityloops, 2001–2005)","Shizzle","Gedichten van David","Aardig"]', O1.map((o) => o.naam));
  const sz = O1[1].items;
  toets('2g Shizzle: drie stukken (C, Köln, D; categorie zonder hoofdletter telt mee), op datum, de oude regel niet', JSON.stringify(sz.map((i) => i.titel)) === '["Lied C: het vervolg","Köln","Lied D"]', sz.map((i) => i.titel));
  const c = sz[0];
  toets('2h velden: wie, datum, favoriet, omschrijving = eerste alinea zonder kop en opmaak', c.wie === 'Sven' && c.datum === '2026-10-23' && c.favoriet === true && c.omschrijving === 'Spoken word in de toon van een rapport.' && c.datum_tekst === null, c);
  toets('2i bestand-id = sha256 van het pad (zelfde sleutels als vóór wv1397), geen pad naar buiten', c.bestanden.length === 1 && c.bestanden[0].id === M.idVan(SH + '/Lied C.mp3') && c.bestanden[0].soort === 'audio' && c.bestanden[0].grootte === MP3.length && !('pad' in c.bestanden[0]), c.bestanden);
  const d = sz[2];
  toets('2j datum_tekst, twee bestanden (alleen-naam-link in dezelfde map), pdf = bestand', d.datum === null && d.datum_tekst === 'oktober 2026' && d.bestanden.length === 2 && d.bestanden[1].soort === 'bestand' && d.bestanden[1].id === M.idVan(SH + '/Lied D.pdf') && d.favoriet === false, d);
  toets('2k datum d-m-jjjj wordt ISO', O1[0].items[0].datum === '2002-03-11', O1[0].items[0]);
  toets('2l Gedichten: alleen uitleg en paginalink, geen stukken; paginalink buiten 20_Prive valt weg', O1[2].items.length === 0 && O1[2].paginas.length === 1 && O1[0].paginas.length === 1 && O1[0].paginas[0].pad === '20_Prive/Archief/Rommel.md', O1.map((o) => o.paginas));
  toets('2m NFD-naam op schijf, NFC in de beschrijving: zelfde bestand, speelbaar', sz[1].bestanden.length === 1 && sz[1].bestanden[0].id === M.idVan(SH + '/Köln.mp3') && m.bestand(sz[1].bestanden[0].id).status === 200);
  const TH = Object.fromEntries(st.j.te_herstellen.map((t) => [t.naam, t.reden]));
  const verwacht = { 'Geen kop.md': /frontmatter/, 'Dubbel.md': /twee keer/, 'Lijst.md': /één waarde/, 'Datum.md': /datum is onleesbaar/, 'Geen cat.md': /categorie ontbreekt/,
    'Andere map.md': /andere map/, 'Buiten.md': /andere map/, 'Soort.md': /soort bestand/, 'Ontbreekt.md': /Weg\.flp ontbreekt/, 'Zonder zus.md': /geen mediabestand met dezelfde naam/,
    'Niet genoemd.md': /staat niet bij bestanden/, 'Twee links.md': /meer dan één link/, 'Geen lijst.md': /bestanden ontbreekt/, 'Pad.md': /geen pad/, 'Link.md': /koppeling of map/, 'Hard.md': /hardlink/ };
  const mis = Object.keys(verwacht).filter((k) => !verwacht[k].test(TH[k] || ''));
  toets('2n elke kapotte beschrijving in te_herstellen met een reden in gewone taal', !mis.length, mis.map((k) => k + ': ' + TH[k]));
  toets('2o niet van ons: gewone bronnotitie, kapotte notitie zonder bron_soort, symlink-beschrijving, punt-map, symlink-map', Object.keys(TH).length === Object.keys(verwacht).length, Object.keys(TH));
  toets('2p tellers: 5 stukken, 6 bestanden, 1 ontbreekt, 16 te herstellen, 3 zonder beschrijving (Track zonder + Lied A en B uit deel 1; geluid naast een kapotte beschrijving telt bij te herstellen)', st.j.tel.items === 5 && st.j.tel.bestanden === 6 && st.j.tel.ontbreekt === 1 && st.j.tel.te_herstellen === 16 && st.j.tel.zonder_beschrijving === 3, st.j.tel);
  toets('2q de kaft telt niet als beschrijving (sjabloon in code-blok)', !TH['Mediatheek.md']);

  // ── 3. bestand ──
  const id = c.bestanden[0].id;
  const b = m.bestand(id);
  toets('3a bestand: base64, type, naam', b.status === 200 && Buffer.from(b.j.inhoud, 'base64').equals(MP3) && b.j.type === 'audio/mpeg' && b.j.naam === 'Lied C.mp3', b.status);
  toets('3b id van een bestand zonder beschrijving = 404', m.bestand(M.idVan(FL + '/Track zonder.mp3')).status === 404);
  toets('3c id van een gesprek buiten 20_Prive (in een kapotte beschrijving) = 404', m.bestand(M.idVan('10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3')).status === 404);
  toets('3d id van symlink, hardlink, punt-map, koppelmap = 404', [K + '/Link.mp3', K + '/Hard.mp3', '20_Prive/.verborgen/geheim.mp3', '20_Prive/Koppelmap/Opname.mp3', '20_Prive/Bronnen/Gelinkt.mp3', K + '/Buiten.mp3'].every((p) => m.bestand(M.idVan(p)).status === 404));
  toets('3e geen id-vorm = 404', ['', 'x', '../../etc/passwd', 'A'.repeat(16), null].every((x) => m.bestand(x).status === 404));
  const bron = fs.readFileSync('./mediatheek.js', 'utf8').replace('const MAX_BESTAND = 20 * 1024 * 1024;', 'const MAX_BESTAND = 5;');
  const kp = path.join(process.cwd(), '.mt-klein-' + process.pid + '.js'); fs.writeFileSync(kp, bron);
  let kl, mk;
  try { mk = require(kp).maak({ vault: V, cacheMs: 0 }); kl = mk.stand().j.onderwerpen[1].items[0].bestanden[0]; } finally { fs.unlinkSync(kp); }
  toets('3f te groot: in de lijst gemarkeerd, bestand 413', kl.te_groot === true && mk.bestand(kl.id).status === 413, kl);
  // de lijst mag een minuut oud zijn, de toegang niet: beschrijving weg = meteen 404, ook met een warme lijst
  const mc = M.maak({ vault: V, cacheMs: 600000 });
  toets('3g warme lijst: bestand 200', mc.bestand(id).status === 200);
  const cTekst = fs.readFileSync(path.join(V, SH, 'Lied C.md'), 'utf8');
  fs.unlinkSync(path.join(V, SH, 'Lied C.md'));
  toets('3h beschrijving weg = 404 (ook uit een warme lijst)', mc.bestand(id).status === 404);
  zet(SH + '/Lied C.md', cTekst.replace(SH + '/Lied C.mp3', K + '/Dubbel.mp3'));
  toets('3i beschrijving omgezet naar een bestand in een andere map = 404', mc.bestand(id).status === 404);
  zet(SH + '/Lied C.md', cTekst);
  toets('3j lijst blijft ± 1 minuut (geen nieuwe zoektocht)', mc.lijst() === mc.lijst());
  require('child_process').execFileSync('mkfifo', [path.join(V, K, 'Fifo.mp3')]);
  zet(K + '/Fifo.md', besch(['categorie: Shizzle'].concat(bl(K + '/Fifo.mp3'))));
  const t0 = Date.now();
  const sF = m.stand().j;
  toets('3k FIFO = te herstellen en 404, zonder te blokkeren', /koppeling of map/.test((sF.te_herstellen.find((t) => t.naam === 'Fifo.md') || {}).reden || '') && m.bestand(M.idVan(K + '/Fifo.mp3')).status === 404 && Date.now() - t0 < 2000, sF.te_herstellen);
  fs.unlinkSync(path.join(V, SH, 'Lied C.mp3')); fs.symlinkSync(path.join(V, '10_Zakelijk/Tolgaarde/Medewerkers/gesprek.mp3'), path.join(V, SH, 'Lied C.mp3'));
  toets('3l bestand vervangen door een symlink na de lijst = 404', mc.bestand(id).status === 404);
  fs.unlinkSync(path.join(V, SH, 'Lied C.mp3')); zet(SH + '/Lied C.mp3', MP3);
  // pagina weg = stukken blijven (zonder uitleg, categorieën op naam)
  fs.renameSync(path.join(V, '20_Prive/Mediatheek.md'), path.join(W, 'kaft.md'));
  const zk = m.stand();
  toets('3m kaft weg: stukken blijven, categorieën op naam, zonder uitleg', zk.status === 200 && zk.j.kaft === false && zk.j.tel.items === 5 && JSON.stringify(zk.j.onderwerpen.map((o) => o.naam)) === '["Aardig","Eigen muziek","Shizzle"]' && zk.j.onderwerpen.every((o) => !o.uitleg.length), zk.j.onderwerpen.map((o) => o.naam));
  fs.renameSync(path.join(W, 'kaft.md'), path.join(V, '20_Prive/Mediatheek.md'));
  // 20_Prive zelf een koppeling naar een andere map, of afwezig: 503
  const V2 = path.join(W, 'vault2'); fs.mkdirSync(path.join(V2, '10_Zakelijk'), { recursive: true });
  fs.writeFileSync(path.join(V2, '10_Zakelijk', 'g.mp3'), MP3); fs.writeFileSync(path.join(V2, '10_Zakelijk', 'g.md'), besch(['categorie: X'].concat(bl('20_Prive/g.mp3'))));
  fs.symlinkSync(path.join(V2, '10_Zakelijk'), path.join(V2, '20_Prive'));
  const m2 = M.maak({ vault: V2, cacheMs: 0 });
  toets('3n 20_Prive als koppeling: 503, bestand onbereikbaar', m2.stand().status === 503 && m2.bestand(M.idVan('20_Prive/g.mp3')).status === 503);
  toets('3o zonder 20_Prive: 503 met uitleg', M.maak({ vault: path.join(W, 'leeg') }).stand().status === 503);
  // zonder ovis-register.js (terugrol van één bestand): elke beschrijving te herstellen, de pod valt niet om
  const los = path.join(W, 'los'); fs.mkdirSync(los); fs.copyFileSync('./mediatheek.js', path.join(los, 'mediatheek.js'));
  const sl = require(path.join(los, 'mediatheek.js')).maak({ vault: V, cacheMs: 0 }).stand();
  toets('3p zonder frontmatter-lezer: 0 stukken, alles te herstellen met reden', sl.status === 200 && sl.j.tel.items === 0 && sl.j.te_herstellen.some((t) => /lezer/.test(t.reden)), sl.j.tel);
  // oude vorm (alleen nog voor de overzetting): leesPagina blijft werken
  toets('3q leesPagina (oude vorm) leest nog', M.leesPagina(pagina)[0].items[0].titel === 'Lied A!');

  // ── 3c. review wv1397: races tussen controle en open, de kaft als koppeling of FIFO, [[x]] zonder aanhalingstekens, afkappen ──
  const EV = fs.realpathSync(V);
  const RD = path.join(EV, '20_Prive/Bronnen/Race'), ZD = path.join(EV, '10_Zakelijk/Race');
  zet('20_Prive/Bronnen/Race/Race.mp3', MP3); zet('20_Prive/Bronnen/Race/Race.md', besch(['categorie: Shizzle'].concat(bl('20_Prive/Bronnen/Race/Race.mp3'))));
  const GEHEIM = Buffer.from('ID3 gesprek uit 10_Zakelijk');
  zet('10_Zakelijk/Race/Race.mp3', GEHEIM); zet('10_Zakelijk/Race/Race.md', fs.readFileSync(path.join(RD, 'Race.md')));
  const RT = path.join(RD, 'Race.mp3'), rid = M.idVan('20_Prive/Bronnen/Race/Race.mp3');
  const wissel = (koppeling) => {   // Race is een echte map of een koppeling naar 10_Zakelijk/Race
    const isK = fs.lstatSync(RD).isSymbolicLink();
    if (koppeling && !isK) { fs.renameSync(RD, RD + '-echt'); fs.symlinkSync(ZD, RD); }
    if (!koppeling && isK) { fs.unlinkSync(RD); fs.renameSync(RD + '-echt', RD); }
  };
  const echtFs = { openSync: fs.openSync, lstatSync: fs.lstatSync, realpathSync: fs.realpathSync };
  const haak = (f) => { fs.openSync = function (p, ...a) { f('open', p); return echtFs.openSync.call(fs, p, ...a); };
    fs.lstatSync = function (p, ...a) { f('lstat', p); return echtFs.lstatSync.call(fs, p, ...a); };
    fs.realpathSync = function (p, ...a) { f('realpath', p); return echtFs.realpathSync.call(fs, p, ...a); }; };
  const haakLos = () => Object.assign(fs, echtFs);
  const mr = M.maak({ vault: V, cacheMs: 600000 });
  toets('3r race-proef: zonder ingreep 200 met het eigen bestand', mr.bestand(rid).status === 200 && Buffer.from(mr.bestand(rid).j.inhoud, 'base64').equals(MP3));
  // lstat ziet de koppeling (inode van het gesprek), realpath de echte map, open weer de koppeling (review MOET 1)
  let r3s;
  haak((w, p) => { if (p !== RT) return; if (w === 'lstat' || w === 'open') wissel(true); if (w === 'realpath') wissel(false); });
  try { r3s = mr.bestand(rid); } finally { haakLos(); wissel(false); }
  toets('3s tussenmap wordt een koppeling tussen de controles: 404, geen inhoud uit 10_Zakelijk', r3s.status === 404 && !r3s.j.inhoud, r3s.status);
  // tussen controle en open een hardlink erbij, of een ander bestand op die naam
  haak((w, p) => { if (w === 'open' && p === RT) fs.linkSync(RT, RT + '.tweede'); });
  try { r3s = mr.bestand(rid); } finally { haakLos(); try { fs.unlinkSync(RT + '.tweede'); } catch (e) { /* weg */ } }
  toets('3t hardlink tussen controle en open: 404 (fstat nlink)', r3s.status === 404, r3s.status);
  haak((w, p) => { if (w === 'open' && p === RT) { fs.unlinkSync(RT); fs.writeFileSync(RT, GEHEIM); } });
  try { r3s = mr.bestand(rid); } finally { haakLos(); fs.writeFileSync(RT, MP3); }
  toets('3u ander bestand op dezelfde naam tussen controle en open: 404 (fstat inode)', r3s.status === 404, r3s.status);
  // de kaft als koppeling naar een pagina buiten 20_Prive: niet gelezen
  const KAFT = path.join(EV, '20_Prive/Mediatheek.md'), kaftTekst = fs.readFileSync(KAFT);
  zet('10_Zakelijk/Pers/gesprek.md', '## Geheime kop\n\nVertrouwelijke alinea.\n');
  fs.unlinkSync(KAFT); fs.symlinkSync(path.join(EV, '10_Zakelijk/Pers/gesprek.md'), KAFT);
  const sk = m.stand().j;
  toets('3v kaft als koppeling naar 10_Zakelijk: kaft false, geen kop of tekst van buiten', sk.kaft === false && !JSON.stringify(sk).includes('Geheim') && !JSON.stringify(sk).includes('Vertrouwelijk'), sk.onderwerpen.map((o) => o.naam));
  fs.unlinkSync(KAFT); require('child_process').execFileSync('mkfifo', [KAFT]);
  let t1 = Date.now();
  const sf = m.stand().j;
  toets('3w kaft is een FIFO: kaft false, zonder te blokkeren', sf.kaft === false && Date.now() - t1 < 2000);
  fs.unlinkSync(KAFT); fs.writeFileSync(KAFT, kaftTekst);
  haak((w, p) => { if (w === 'open' && p === KAFT) { fs.unlinkSync(KAFT); require('child_process').execFileSync('mkfifo', [KAFT]); } });
  t1 = Date.now();
  let sf2;
  try { sf2 = m.stand().j; } finally { haakLos(); fs.unlinkSync(KAFT); fs.writeFileSync(KAFT, kaftTekst); }
  toets('3x kaft wordt een FIFO vlak voor het openen: geen blokkade, kaft false, stukken blijven', sf2.kaft === false && sf2.tel.items === 6 && Date.now() - t1 < 2000, sf2.tel);
  // bestanden: [[x]] zonder aanhalingstekens (inline) en een beschrijving met lange frontmatter vóór bron_soort
  zet('20_Prive/Bronnen/Race/Inline.mp3', MP3);
  zet('20_Prive/Bronnen/Race/Inline.md', '---\nbron_soort: mediatheek\ncategorie: Shizzle\nbestanden: [[20_Prive/Bronnen/Race/Inline.mp3]]\n---\n');
  zet('20_Prive/Bronnen/Race/Lang.mp3', MP3);
  zet('20_Prive/Bronnen/Race/Lang.md', '---\nnotitie: "' + 'x'.repeat(6000) + '"\nbron_soort: mediatheek\ncategorie: Shizzle\nbestanden:\n  - "[[20_Prive/Bronnen/Race/Lang.mp3]]"\n---\n');
  const si = m.stand().j, tit = si.onderwerpen.find((o) => o.naam === 'Shizzle').items.map((i) => i.titel);
  toets('3y bestanden: [[x]] zonder aanhalingstekens en lange frontmatter vóór bron_soort worden herkend', tit.includes('Inline') && tit.includes('Lang'), [tit, si.te_herstellen.filter((t) => /Inline|Lang/.test(t.naam))]);
  // afkappen wordt gemeld
  const kb = fs.readFileSync('./mediatheek.js', 'utf8').replace('MAX_INGANGEN = 60000', 'MAX_INGANGEN = 20');
  const kpa = path.join(process.cwd(), '.mt-kap-' + process.pid + '.js'); fs.writeFileSync(kpa, kb);
  let ha;
  try { ha = require(kpa).maak({ vault: V, cacheMs: 0 }).health(); } finally { fs.unlinkSync(kpa); }
  toets('3z zoektocht afgekapt: afgekapt true in /health', ha.afgekapt === true && m.health().afgekapt === false, ha);
  for (const n of ['Race.md', 'Inline.md', 'Lang.md']) fs.unlinkSync(path.join(RD, n));

  // ── 4. health ──
  const h = m.health();
  toets('4 /health: alleen aantallen, met te_herstellen en zonder_beschrijving', h.aan && h.pagina === true && h.items === 5 && h.te_herstellen === 17 && h.zonder_beschrijving === 3 && h.afgekapt === false && Object.keys(h).length === 8, h);

  // ── 5. server.js ──
  const src = require(require('path').resolve('test/server-bron.js')).plat();
  toets('5a dispatch lijst en bestand/<16 hex>', src.indexOf("if (route === 'GET /app/mediatheek' || /^GET \\/app\\/mediatheek\\/bestand\\/[a-f0-9]{16}$/.test(route)) return typeof appMediatheek === 'function'") > 0);
  toets('5b privé-module (vaste plek dicht)', /const APP_PRIVE_MODULES = \[[^\]]*'mediatheek'/.test(src));
  toets('5c tellers vooraf in appStaat', /tellers: \{[^}]*mediatheek: \[\], 'mediatheek-bestand': \[\]/.test(src));
  toets('5d /health.mediatheek', /mediatheek: typeof mediatheekInfo === 'function' \? mediatheekInfo\(\) : \{ aan: false \}/.test(src));
  toets('5e uitrol-lijst en Dockerfile (ook ovis-register.js: de frontmatter-lezer)', /RELEASE_OPTIONEEL="[^"]*\bmediatheek\.js\b/m.test(fs.readFileSync('uitrol.sh', 'utf8')) && /RELEASE_OPTIONEEL="[^"]*\bovis-register\.js\b/m.test(fs.readFileSync('uitrol.sh', 'utf8')) && /COPY mediatheek\.js \/app\/release-bootstrap\/mediatheek\.js/.test(fs.readFileSync('Dockerfile', 'utf8')) && /COPY ovis-register\.js \/app\/release-bootstrap\/ovis-register\.js/.test(fs.readFileSync('Dockerfile', 'utf8')));
  const vm = require('vm');
  const hb = src.indexOf('// ── Mediatheek (wv1269'), he = src.indexOf('// ── einde mediatheek ──');
  toets('5f blokmarkers', hb > 0 && he > hb);
  const gestuurd = [];
  const ctx = vm.createContext({ require, process: { env: { APP_VAULT_DIR: V } }, __dirname: process.cwd(), path, fs, console, VAULT: '/bestaat/niet',
    logError: () => {}, appTeller: () => true,
    appWeiger: (res, s, f) => gestuurd.push({ s, f }), appStuur: (res, s, j) => gestuurd.push({ s, j }), Object, JSON, String });
  // wv1901/wv3446: de echte privélijst uit server.js (staat buiten dit blok); afscherm-schakelaar en appPriveDicht zijn weg
  const prive = /^const APP_PRIVE_MODULES = [^\n]*\n/m.exec(src)[0];
  vm.runInContext(prive + src.slice(hb, he) + ';globalThis.__mt = { appMediatheek, mediatheekInfo };', ctx, { filename: 'server.js#mediatheek' });
  const r1 = { _app: {} };
  await ctx.__mt.appMediatheek({}, r1, { soort: 'meereizend' }, 'GET /app/mediatheek');
  toets('5g lijst 200, stil, vaste_plek false, APP_VAULT_DIR gebruikt', gestuurd[0].s === 200 && gestuurd[0].j.vaste_plek === false && gestuurd[0].j.onderwerpen.length === 4 && r1._app.stil === true, gestuurd[0].s);
  const r2 = { _app: {} };
  await ctx.__mt.appMediatheek({}, r2, { soort: 'meereizend' }, 'GET /app/mediatheek/bestand/' + id);
  toets('5h bestand 200, reden met id en extensie, geen pad', gestuurd[1].s === 200 && r2._app.reden === 'mediatheek bestand ' + id + ' mp3' && !/Lied|Prive/.test(r2._app.reden), r2._app.reden);
  const r3 = { _app: {} };
  await ctx.__mt.appMediatheek({}, r3, { soort: 'vast' }, 'GET /app/mediatheek');
  toets('5i wv1901: vaste plek: dezelfde lijst (David 28-10: op alle pc\'s alles)', gestuurd[2].s === 200 && gestuurd[2].j.vaste_plek === false && gestuurd[2].j.onderwerpen.length === 4, gestuurd[2].s);
  await ctx.__mt.appMediatheek({}, { _app: {} }, { soort: 'vast' }, 'GET /app/mediatheek/bestand/' + id);
  toets('5j wv1901: vaste plek: bestand 200', gestuurd[3].s === 200, gestuurd[3].s);
  toets('5k info', ctx.__mt.mediatheekInfo().items === 5);
  // review wv1269 ZOU 2: hooguit twee antwoorden tegelijk onderweg; de teller zakt pas bij 'close'
  const EE = require('events');
  const open = [new EE(), new EE()]; open.forEach((r) => { r._app = {}; });
  const idA = id;   // Lied C (in 3l even een symlink, daarna hersteld)
  for (const r of open) await ctx.__mt.appMediatheek({}, r, { soort: 'meereizend' }, 'GET /app/mediatheek/bestand/' + idA);
  const n0 = gestuurd.length;
  await ctx.__mt.appMediatheek({}, Object.assign(new EE(), { _app: {} }), { soort: 'meereizend' }, 'GET /app/mediatheek/bestand/' + idA);
  toets('5l derde tegelijk = 429', gestuurd[n0].s === 429, gestuurd[n0]);
  open[0].emit('close'); open[0].emit('close');
  await ctx.__mt.appMediatheek({}, Object.assign(new EE(), { _app: {} }), { soort: 'meereizend' }, 'GET /app/mediatheek/bestand/' + idA);
  toets('5m na close (één keer geteld) weer plek', gestuurd[n0 + 1].s === 200, gestuurd[n0 + 1] && gestuurd[n0 + 1].s);

  // ── 6. wv3063: een stuk dat elders staat (extern: in plaats van een mediabestand ernaast) ──
  const V3 = path.join(W, 'vault3'), ES = '20_Prive/Bronnen/Eigen software';
  const zet3 = (p, t) => { fs.mkdirSync(path.dirname(path.join(V3, p)), { recursive: true }); fs.writeFileSync(path.join(V3, p), t); };
  const REL = 'https://github.com/Voorbeeld/proef-app/releases/tag/installer-2026-01-02';
  zet3('20_Prive/Mediatheek.md', '---\ntype: index\n---\n\n## Eigen software\n\nProgramma\'s die David zelf maakte.\n');
  zet3(ES + '/Goed.md', besch(['categorie: "Eigen software"', 'titel: "Proef-app — installer"', 'wie: David', 'datum: 2026-01-02', 'extern: "' + REL + '"'], 'Installer van de proef-app.'));
  zet3(ES + '/Zonder omschrijving.md', '---\nbron_soort: mediatheek\ncategorie: Eigen software\nextern: ' + REL + '\n---\n\n## Alleen een kop\n');
  zet3(ES + '/Http.md', besch(['categorie: Eigen software', 'extern: "http://github.com/Voorbeeld/proef-app/releases"']));
  zet3(ES + '/Andere host.md', besch(['categorie: Eigen software', 'extern: "https://github.com.voorbeeld.nl/x"']));
  zet3(ES + '/Subdomein.md', besch(['categorie: Eigen software', 'extern: "https://gist.github.com/x"']));
  zet3(ES + '/Te lang.md', besch(['categorie: Eigen software', 'extern: "https://github.com/' + 'a'.repeat(290) + '"']));
  zet3(ES + '/Gebruiker.md', besch(['categorie: Eigen software', 'extern: "https://iemand@github.com/x"']));
  zet3(ES + '/Lijst.md', besch(['categorie: Eigen software', 'extern:', '  - "' + REL + '"']));
  zet3(ES + '/Ook bestanden.md', besch(['categorie: Eigen software', 'extern: "' + REL + '"'].concat(bl(ES + '/Ook bestanden.msi'))));
  zet3(ES + '/Wint.mp3', MP3);   // bestand ernaast wint: extern (ook een fout adres) telt dan niet
  zet3(ES + '/Wint.md', besch(['categorie: Eigen software', 'titel: Wint', 'extern: "http://elders.voorbeeld/x"'].concat(bl(ES + '/Wint.mp3'))));
  zet3(ES + '/Geen extern.md', besch(['categorie: Eigen software']));
  const m3 = M.maak({ vault: V3, cacheMs: 0 }), s3 = m3.stand().j;
  const es = (s3.onderwerpen.find((o) => o.naam === 'Eigen software') || { items: [] }).items;
  const TH3 = Object.fromEntries(s3.te_herstellen.map((t) => [t.naam, t.reden]));
  const goedS = es.find((i) => i.titel === 'Proef-app — installer');
  toets('6a extern goed: stuk met titel, wie, datum, omschrijving, extern { url, naam GitHub }, geen bestanden', !!goedS && goedS.wie === 'David' && goedS.datum === '2026-01-02' && goedS.omschrijving === 'Installer van de proef-app.' && goedS.bestanden.length === 0 && goedS.extern && goedS.extern.url === REL && goedS.extern.naam === 'GitHub', goedS);
  const zo = es.find((i) => i.titel === 'Zonder omschrijving');
  toets('6b extern zonder omschrijving en zonder titel (onaangehaald adres): geldig stuk, titel = naam van de beschrijving, omschrijving leeg', !!zo && zo.omschrijving === null && zo.extern && zo.extern.url === REL, es.map((i) => i.titel));
  const verw3 = { 'Http.md': /adres bij extern is niet toegestaan/, 'Andere host.md': /niet toegestaan/, 'Subdomein.md': /niet toegestaan/, 'Te lang.md': /niet toegestaan.*300/,
    'Gebruiker.md': /niet toegestaan/, 'Lijst.md': /geen lijst/, 'Ook bestanden.md': /haal dan bestanden weg/, 'Geen extern.md': /^er staat geen mediabestand met dezelfde naam naast deze beschrijving$/ };
  const mis3 = Object.keys(verw3).filter((k) => !verw3[k].test(TH3[k] || ''));
  toets('6c te herstellen met reden: http, andere host, subdomein, te lang, gebruikersdeel, lijst, extern én bestanden, zonder extern = oude reden', !mis3.length && Object.keys(TH3).length === Object.keys(verw3).length, mis3.map((k) => k + ': ' + TH3[k]).concat(Object.keys(TH3)));
  const wint = es.find((i) => i.titel === 'Wint');
  toets('6d extern én bestand ernaast: het bestand wint (afspeelbaar, geen extern, fout adres telt niet)', !!wint && wint.bestanden.length === 1 && !('extern' in wint) && m3.bestand(wint.bestanden[0].id).status === 200 && !TH3['Wint.md'], wint);
  toets('6e tellers: 3 stukken (2 elders), 1 bestand, 8 te herstellen; /health zonder adres', s3.tel.items === 3 && s3.tel.extern === 2 && s3.tel.bestanden === 1 && s3.tel.te_herstellen === 8 && m3.health().items === 3 && !JSON.stringify(m3.health()).includes('github'), s3.tel);
  toets('6f een stuk dat elders staat heeft geen bestand-id; de kaft-categorie telt het', es.length === 3 && s3.onderwerpen[0].naam === 'Eigen software' && goedS && goedS.bestanden.length === 0 && m3.bestand(M.idVan(ES + '/Goed.md')).status === 404);
  const EA = M.externAdres;
  toets('6g externAdres: alleen https, github.com, geen poort/gebruiker/spatie/aanhalingsteken/backslash/schema-truc; hoofdletters in de host mogen',
    !!EA(REL) && EA('https://GitHub.com/x').url === 'https://github.com/x' && EA('https://github.com').url === 'https://github.com/' &&
    ['http://github.com/x', 'https://github.com:444/x', 'https://a:b@github.com/x', 'https://github.com/a b', 'https://github.com/"x', 'https://github.com\\@evil.nl/',
     'javascript:alert(1)//https://github.com/', 'https://evil.nl/https://github.com/', 'https://github.com.', ' https://evil.nl', 'https://github.com/' + 'x'.repeat(300), '', null, ['https://github.com/x']]
      .every((x) => EA(x) === null), ['https://github.com.', 'https://github.com:444/x'].map((x) => EA(x)));
  toets('6h hostlijst is vast in de code (alleen github.com)', JSON.stringify(M.EXTERN_HOSTS) === '{"github.com":"GitHub"}');

  // ── 7. wv4118: nieuwste eerst, nieuw, toegevoegd, speelduur ──
  const V7 = path.join(W, 'vault7'), Z7 = (p, t) => { fs.mkdirSync(path.dirname(path.join(V7, p)), { recursive: true }); fs.writeFileSync(path.join(V7, p), t); };
  // echte mp3-frames (MPEG-1 laag 3, 128 kbit/s, 44,1 kHz, stereo): 417 bytes per frame, 1152 monsters
  const frame = (xing) => { const f = Buffer.alloc(417); f[0] = 0xff; f[1] = 0xfb; f[2] = 0x90; f[3] = 0x00; if (xing) { f.write('Xing', 36, 'latin1'); f.writeUInt32BE(1, 40); f.writeUInt32BE(xing, 44); } return f; };
  const CBR = Buffer.concat(Array.from({ length: 106 }, () => frame()));            // 106 × 417 bytes × 8 / 128000 = 2,76 s
  const VBR = Buffer.concat([frame(3828), frame(), frame()]);                        // 3828 × 1152 / 44100 = 100,0 s
  const id3 = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 20]), Buffer.alloc(20), VBR]);   // ID3v2 van 30 bytes ervoor
  const wav = Buffer.alloc(44 + 16000); wav.write('RIFF', 0, 'latin1'); wav.writeUInt32LE(36 + 16000, 4); wav.write('WAVEfmt ', 8, 'latin1'); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36, 'latin1'); wav.writeUInt32LE(16000, 40);
  const doos = (naam, inhoud) => { const k = Buffer.alloc(8); k.writeUInt32BE(8 + inhoud.length, 0); k.write(naam, 4, 'latin1'); return Buffer.concat([k, inhoud]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(171500, 16);   // versie 0: tijdschaal 1000, duur 171,5 s
  const m4a = Buffer.concat([doos('ftyp', Buffer.from('M4A isom', 'latin1')), doos('mdat', Buffer.alloc(5000)), doos('moov', doos('mvhd', mvhd))]);   // moov aan het eind
  const NEP = Buffer.concat([Buffer.from('\u0001\n\u0001audio/mpeg\u0000?\u0000Encryption-Method:AES128CBC', 'latin1'), Buffer.alloc(3000, 0xff)]);   // versleutelde beltoon
  const D7 = M.duurUitKop, rl = (b) => (p, n) => b.slice(p, p + n);
  toets('7a duur mp3: CBR uit de bitrate, Xing-teller, ID3v2 ervoor', D7(rl(CBR), CBR.length, 'mp3') === 2.8 && D7(rl(VBR), VBR.length, 'mp3') === 100 && D7(rl(id3), id3.length, 'mp3') === 100, [D7(rl(CBR), CBR.length, 'mp3'), D7(rl(VBR), VBR.length, 'mp3'), D7(rl(id3), id3.length, 'mp3')]);
  toets('7b duur wav (byteRate) en m4a (mvhd, moov aan het eind)', D7(rl(wav), wav.length, 'wav') === 2 && D7(rl(m4a), m4a.length, 'm4a') === 171.5, [D7(rl(wav), wav.length, 'wav'), D7(rl(m4a), m4a.length, 'm4a')]);
  toets('7c geen duur: nep-mp3 (proef, versleuteld, één losse frame-kop), ogg, kapotte m4a', D7(rl(MP3), MP3.length, 'mp3') === null && D7(rl(NEP), NEP.length, 'mp3') === null && D7(rl(Buffer.alloc(100)), 100, 'ogg') === null && D7(rl(Buffer.from('xxxxmoov')), 8, 'm4a') === null);
  const S7 = '20_Prive/Bronnen/Shizzle';
  const st7 = (naam, velden, inhoud) => { Z7(S7 + '/' + naam + '.mp3', inhoud || CBR); Z7(S7 + '/' + naam + '.md', besch(['categorie: Shizzle', 'titel: ' + naam].concat(velden, bl(S7 + '/' + naam + '.mp3')))); };
  st7('Oud', ['datum: 2026-10-19']);
  st7('Midden', ['datum: 2026-10-24', 'favoriet: true'], VBR);
  st7('Zonder datum', ['datum_tekst: oktober 2026']);
  st7('Vers', ['datum: 2026-11-25']);                              // nieuw op datum
  st7('Oud maar net erbij', ['datum: 2005-01-01', 'toegevoegd: 2026-11-20']);   // nieuw door toegevoegd
  st7('Lang geleden erbij', ['datum: 2026-11-01', 'toegevoegd: 2026-10-01']);  // toegevoegd wint van datum: niet nieuw
  st7('Toekomst', ['datum: 2027-05-01']);                           // tikfout: niet nieuw
  Z7(S7 + '/Fout.mp3', CBR); Z7(S7 + '/Fout.md', besch(['categorie: Shizzle', 'toegevoegd: gisteren'].concat(bl(S7 + '/Fout.mp3'))));
  const NU = Date.parse('2026-11-26T03:00:00Z');
  const m7 = M.maak({ vault: V7, cacheMs: 0, nu: () => NU }), s7 = m7.stand().j, it7 = s7.onderwerpen[0].items;
  toets('7d volgorde: nieuw bovenaan (jongste toevoeging eerst), dan datum nieuw → oud, zonder datum achteraan',
    JSON.stringify(it7.map((i) => i.titel)) === '["Vers","Oud maar net erbij","Toekomst","Lang geleden erbij","Midden","Oud","Zonder datum"]', it7.map((i) => i.titel));
  toets('7e nieuw: alleen Vers en Oud maar net erbij; toegevoegd in het stuk', it7.filter((i) => i.nieuw).map((i) => i.titel).join('|') === 'Vers|Oud maar net erbij' && it7[1].toegevoegd === '2026-11-20' && it7[0].toegevoegd === null, it7.map((i) => [i.titel, i.nieuw, i.toegevoegd]));
  toets('7f duur per bestand in de lijst (CBR 2,8 s, Xing 100 s); te herstellen: onleesbare toegevoegd', it7[0].bestanden[0].duur === 2.8 && it7.find((i) => i.titel === 'Midden').bestanden[0].duur === 100 && /toegevoegd is onleesbaar/.test((s7.te_herstellen[0] || {}).reden || ''), [it7[0].bestanden[0], s7.te_herstellen]);
  toets('7g 14 dagen later is niets meer nieuw', M.maak({ vault: V7, cacheMs: 0, nu: () => NU + 15 * 864e5 }).stand().j.onderwerpen[0].items.every((i) => !i.nieuw));
  // duur volgt een gewijzigd bestand (cache op inode:grootte:mtime) en volgt geen koppeling
  Z7(S7 + '/Vers.mp3', VBR);
  const tijd = new Date(NU + 5000); fs.utimesSync(path.join(V7, S7, 'Vers.mp3'), tijd, tijd);
  toets('7h gewijzigd bestand: nieuwe duur', m7.stand().j.onderwerpen[0].items[0].bestanden[0].duur === 100, m7.stand().j.onderwerpen[0].items[0].bestanden[0]);
  toets('7i bestaande toets 2g: zelfde volgorde in deel 2 (C, Köln, D)', JSON.stringify(sz.map((i) => i.titel)) === '["Lied C: het vervolg","Köln","Lied D"]');

  fs.rmSync(W, { recursive: true, force: true });
  console.log('\n' + goed + ' groen, ' + fouten + ' rood');
  process.exit(fouten ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
JS
