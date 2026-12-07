'use strict';
// wv4654 (vervolg op wv4633): Studio-flow Panorama — motor `panorama` in dezelfde Olares-app als Foto's → 3D (taaksoort "panorama", AnyStitch).
// Toetst met een nep-loper (taakmap-protocol van splat/taakloper.py 0.3.0), een nagebootste ComfyUI (rij + VRAM), een nep-Immich met
// verzonnen proefbeelden (effen kleurvlakken, door Pillow gemaakt, mét EXIF/GPS) en de echte studio-beeld.py:
//   ingebouwde flow (neergezet, gelijk aan studio-flows/panorama/flow.yaml), veld 2–8 zonder filmpje, weigeringen bij Maak, taak.json
//   { soort, projectie, doelbeeld }, volgorde = keuze, geen metadata naar Olares, fase uit stand.json, panorama.png naar Bestanden, taakmap en
//   werkmap leeg, beeldverhouding/lange zijde vóór het indienen, netwerktoets alleen_hami, PNG > 20 MB → JPEG, mislukte loper, voorvoegsel.
// Raakt /opt/data niet. Gebruik: node test/studio-wv4654.test.js
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto'), { execFileSync } = require('child_process');
process.chdir(path.join(__dirname, '..'));
const studioMod = require('../studio.js');
const SPL = require('../studio-splat.js');
let fout = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fout++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 700) + ']' : '')); }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
async function totDat(f, ms) { const t = Date.now() + (ms || 20000); while (Date.now() < t) { if (await f()) return true; await slaap(25); } return false; }
const uuid = () => crypto.randomUUID();
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv4654-'));
function jpegKop(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const uit = []; let i = 2;
  while (i + 4 <= b.length) { if (b[i] !== 0xff) return null; const m = b[i + 1]; uit.push(m); if (m === 0xda) break; i += 2 + b.readUInt16BE(i + 2); }
  return uit;
}
const py = (code, args) => execFileSync('python3', ['-I', '-c', code].concat(args || [])).toString().trim();

// ── proefbeelden (verzonnen: effen kleur per foto, EXIF met GPS en oriëntatie) ──
const B = path.join(W, 'beelden'); fs.mkdirSync(B);
py(`
import sys
from PIL import Image
d = sys.argv[1]
def maak(naam, maat, kleur, orient=None):
    im = Image.new('RGB', maat, kleur)
    ex = Image.Exif()
    ex[0x010f] = 'Nepmerk'
    ex[0x8825] = {1: 'N', 2: (52.0, 10.0, 0.0), 3: 'E', 4: (5.0, 20.0, 0.0)}
    if orient: ex[0x0112] = orient
    im.save(d + '/' + naam, 'JPEG', quality=90, exif=ex.tobytes())
maak('rood.jpg', (2400, 1800), (220, 20, 20))
maak('groen.jpg', (2400, 1800), (20, 200, 20))
maak('blauw.jpg', (2400, 1800), (20, 20, 220))
maak('geel.jpg', (2400, 1800), (230, 230, 20))
maak('staand.jpg', (1800, 2400), (120, 120, 120))
maak('gedraaid.jpg', (2400, 1800), (200, 100, 50), orient=6)
maak('klein.jpg', (800, 600), (90, 90, 90))
Image.new('RGB', (1625, 934), (40, 80, 120)).save(d + '/uit.png')
import os
Image.frombytes('RGB', (3000, 2600), os.urandom(3000 * 2600 * 3)).save(d + '/groot.png', compress_level=1)
`, [B]);
const GROOT = fs.statSync(path.join(B, 'groot.png')).size;
// kapotte PNG: geldige kop, afgekapt midden in de beelddata (review r1 ZOU 1)
fs.writeFileSync(path.join(B, 'kapot.png'), fs.readFileSync(path.join(B, 'groot.png')).subarray(0, 4000));

// ── nep-Immich ──
const IM = { assets: {}, albums: {} };
function zetFoto(bestand) { const id = uuid(); IM.assets[id] = { pad: path.join(B, bestand) }; return id; }
const immich = {
  fotoInfo: async (id) => (IM.assets[id] ? { beeld: true, mime: 'image/jpeg', grootte: fs.statSync(IM.assets[id].pad).size, prullenbak: false, eigenaar: 'ik' } : null),
  origineel: async (id) => ({ data: fs.readFileSync(IM.assets[id].pad) }),
  beeld: async () => { throw new Error('niet verwacht'); },
  albumFotos: async (albumId) => { const l = IM.albums[albumId]; if (!l) { const e = new Error('x'); e.code = 'HTTP'; e.status = 404; throw e; } return l.map((x) => Object.assign({}, x)); },
  nieuwsteFotos: async () => [],
  mijnId: async () => 'ik',
};

// ── nagebootste ComfyUI ──
const comfy = http.createServer((req, res) => {
  const stuur = (j) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (req.url === '/queue') return stuur({ queue_running: [], queue_pending: [] });
  if (req.url === '/system_stats') return stuur({ system: { ram_free: 60e9 }, devices: [{ vram_free: 23400 * 1048576, vram_total: 25e9 }] });
  res.writeHead(404); res.end('{}');
});

// ── nep-loper (0.3.0, soort panorama). Scenario per taak: NL.volgende = { uit, klaar, meting } ──
const TAKEN = path.join(W, 'taken'), OPSLAG = path.join(W, 'splats'), BUNDEL = path.join(W, 'bundel');
fs.mkdirSync(TAKEN, { mode: 0o700 }); fs.mkdirSync(BUNDEL);
const NL = { bezig: false, taak: null, gezien: [], scenario: null, fasen: [] };
const HAMI = ['tcp 10.233.1.177:6000 01'];
const POD = ['tcp 10.233.1.177:6000 01', 'tcp 10.233.98.105:8086 01', 'tcp 192.168.20.54:50002 06'];
function standaard() { return { uit: 'uit.png', meting: { ok: true, fotos: 3, totaal_s: 206.4, panorama: [1625, 934], canvas: [1625, 934], tegels: 2, keuzes: { geheugen: 'bf16' }, vram_piek_toestel_mib: 20500, netwerkpogingen: 0, spoor: '/splat/geheim.py regel 1' },
  klaar: { ok: true, status: 'ok', soort: 'panorama', exitcode: 0, duur_s: 207.5, loper: '0.3.0', netwerk: { verbindingen_naar_buiten: POD.length, details: POD, rekenproces_sockets: 1, rekenproces_details: HAMI } } }; }
function lopertik() {
  const hp = path.join(TAKEN, '..loper.json.tmp'); fs.writeFileSync(hp, JSON.stringify({ versie: '0.3.0-nep', bezig: NL.bezig, taak: NL.taak, tijd_s: Date.now() / 1000 })); fs.renameSync(hp, path.join(TAKEN, '.loper.json'));
  for (const n of fs.readdirSync(TAKEN)) {
    if (!/^[a-z]{2}-[a-f0-9]{16}$/.test(n)) continue;
    const m = path.join(TAKEN, n);
    try {
      if (fs.existsSync(path.join(m, 'klaar.json'))) continue;
      if (!fs.existsSync(path.join(m, 'geclaimd'))) {
        if (NL.bezig) continue;
        fs.writeFileSync(path.join(m, 'geclaimd'), '{}');
        const inv = fs.readdirSync(path.join(m, 'invoer')).sort();
        NL.gezien.push({ naam: n, taak: JSON.parse(fs.readFileSync(path.join(m, 'taak.json'), 'utf8')), invoer: inv, kop: inv.map((f) => jpegKop(fs.readFileSync(path.join(m, 'invoer', f)))),
          kleur: inv.map((f) => py('import sys; from PIL import Image; im = Image.open(sys.argv[1]); print(*im.resize((1, 1)).getpixel((0, 0)), *im.size)', [path.join(m, 'invoer', f)])) });
        NL.bezig = true; NL.taak = n; NL.start = Date.now(); NL.fase = 0;
        continue;
      }
      if (NL.taak !== n) continue;
      if (Date.now() - NL.start > 100 && NL.fase === 0) { NL.fase = 1; fs.writeFileSync(path.join(m, 'stand.json'), JSON.stringify({ fase: 'schilderen tegel 2', hartslag: 'x' })); }
      if (Date.now() - NL.start < 600) continue;
      const sc = NL.scenario || standaard();
      fs.mkdirSync(path.join(m, 'uit'), { recursive: true });
      if (sc.uit) fs.copyFileSync(path.join(B, sc.uit), path.join(m, 'uit', 'panorama.png'));
      fs.writeFileSync(path.join(m, 'meting.json'), JSON.stringify(sc.meting));
      fs.writeFileSync(path.join(m, 'klaar.json'), JSON.stringify(sc.klaar));
      NL.bezig = false; NL.taak = null;
    } catch (e) { if (e && e.code !== 'ENOENT') throw e; }
  }
}
const loperTimer = setInterval(lopertik, 30);

(async () => {
  // ── studio-splat.js los ──
  const cfgPx = SPL.cfgVan({ taken: TAKEN, uid: process.getuid(), voorvoegsel: 'px-' });
  toets('u1 mapNaam met voorvoegsel px- (proef), standaard st-', SPL.mapNaam('0123456789abcdef', cfgPx) === 'px-0123456789abcdef' && SPL.mapNaam('0123456789abcdef') === 'st-0123456789abcdef'
    && SPL.mapNaam('0123456789abcdef', SPL.cfgVan({ voorvoegsel: '../' })) === 'st-0123456789abcdef');
  fs.mkdirSync(path.join(TAKEN, 'st-0123456789abcdef'));
  toets('u2 mapToets kijkt alleen naar het eigen voorvoegsel', SPL.mapToets(SPL.cfgVan({ taken: TAKEN, uid: process.getuid() }), 'st-0123456789abcdef') && !SPL.mapToets(cfgPx, 'st-0123456789abcdef'));
  fs.rmdirSync(path.join(TAKEN, 'st-0123456789abcdef'));
  const nt = (rek, det, pog) => SPL.netwerkToets({ netwerk: { verbindingen_naar_buiten: det.length, details: det, rekenproces_sockets: rek.length, rekenproces_details: rek } }, { netwerkpogingen: pog || 0 }, ['192.168.20.54'], { alleen_hami: true });
  toets('u3 netwerk: alleen de GPU-deler (10.233.x.x:6000) = schoon', nt(HAMI, POD).ok === true && nt([], []).ok === true);
  toets('u4 netwerk: rekenproces naar 10.233.x.x:8080 = afwijking (ook binnen het cluster)', nt(['tcp 10.233.98.105:8080 01'], POD).afwijking === true && /naast die van de GPU-deler/.test(nt(['tcp 10.233.98.105:8080 01'], POD).reden));
  toets('u5 netwerk: udp naar :6000 of de Olares-host = afwijking; zonder alleen_hami (3D) blijft het oude gedrag', nt(['udp 10.233.1.177:6000 01'], POD).afwijking === true && nt(['tcp 192.168.20.54:6000 01'], POD).afwijking === true
    && SPL.netwerkToets({ netwerk: { verbindingen_naar_buiten: 0, details: [], rekenproces_sockets: 1, rekenproces_details: ['tcp 10.233.98.105:8080 01'] } }, { netwerkpogingen: 0 }, []).ok === true);
  toets('u6 metingKortPano: geen paden of spoor, wel maten en geheugenstand', (() => { const m = SPL.metingKortPano(standaard().meting); return !('spoor' in m) && m.tegels === 2 && m.geheugen === 'bf16' && JSON.stringify(m.panorama) === '[1625,934]'; })());

  // ── studio ──
  await new Promise((r) => comfy.listen(0, '127.0.0.1', r));
  await totDat(() => fs.existsSync(path.join(TAKEN, '.loper.json')));
  const DIR = path.join(W, 'studio'); fs.mkdirSync(path.join(DIR, 'flows'), { recursive: true });
  const bewaard = {}, logs = [], fouts = [], boxen = [];
  const bewaar = (id, out) => { const l = fs.readdirSync(out); bewaard[id] = l.map((n) => ({ naam: n, bytes: fs.readFileSync(path.join(out, n)) })); return { bestanden: l.map((n, i) => ({ n: i + 1, naam: n, grootte: fs.statSync(path.join(out, n)).size })) }; };
  const S = studioMod.maak({ dir: DIR, bewaar, primair: () => true, sleutel: async () => null, routerUrl: 'http://127.0.0.1:1', comfyUrl: 'http://127.0.0.1:' + comfy.address().port, flowstudioUrl: 'http://127.0.0.1:1',
    taalmodelUrl: null, immich: () => immich, log: (r) => logs.push(r), fout: (w, e) => fouts.push(w + ': ' + (e && e.message)),
    splat: { taken: TAKEN, opslag: OPSLAG, bundel: BUNDEL, uid: process.getuid(), olares_hosts_vast: ['192.168.20.54'], claim_ms: 3000, stop_bevestig_ms: 700, hangt_box_ms: 900, wees_ms: 1000, vrij_min: 1024 * 1024 },
    box: (kop, regels) => boxen.push({ kop, regels }), wisBewaard: () => true, tempo: { poll: 30, wachtStap: 40, wachtMax: 1500 } });
  const flowBestand = path.join(DIR, 'flows', 'panorama', 'flow.yaml');
  toets('f1 ingebouwde flow neergezet en gelijk aan studio-flows/panorama/flow.yaml', fs.existsSync(flowBestand)
    && JSON.stringify(JSON.parse(fs.readFileSync(flowBestand, 'utf8'))) === JSON.stringify(JSON.parse(fs.readFileSync('studio-flows/panorama/flow.yaml', 'utf8'))));
  fs.writeFileSync(flowBestand, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(flowBestand, 'utf8')), { max_per_dag: 30 })));
  studioMod.maak({ dir: DIR, bewaar, primair: () => false, sleutel: async () => null, immich: () => immich, log: () => {}, fout: () => {}, splat: { taken: TAKEN, opslag: OPSLAG, bundel: BUNDEL, uid: process.getuid() } });
  toets('f2 bestaat de flow al (aangepast), dan blijft hij zoals hij is', JSON.parse(fs.readFileSync(flowBestand, 'utf8')).max_per_dag === 30);
  const fl = (await S.flows()).flows.find((f) => f.id === 'panorama');
  const vb = fl && fl.velden.find((v) => v.soort === 'beelden'), vp = fl && fl.velden.find((v) => v.naam === 'projectie');
  toets('f3 flow klaar: motor panorama, uitvoer beeld, alleen-privé-zin, motornaam AnyStitch', fl && fl.klaar === true && fl.motor === 'panorama' && fl.uitvoer === 'beeld' && /privé/.test(fl.waarschuwing) && /AnyStitch/.test(fl.motor_naam), fl);
  toets('f4 veld: 2–8, album of los, geen filmpje, doel panorama', vb && vb.min === 2 && vb.max === 8 && JSON.stringify(vb.bron) === '["immich_album","immich"]' && !vb.film && vb.doel === 'panorama', vb);
  toets('f5 keuze vorm: rond (standaard) of plat', vp && vp.standaard === 'cylindrical' && vp.opties.map((o) => o.waarde).join() === 'cylindrical,rectilinear', vp);

  const ctx = { versOk: () => true, versVerbruik: () => {}, apparaat: 'toets' };
  let bn = 0; const nb = () => 'beurt-' + (++bn) + '-' + crypto.randomBytes(3).toString('hex');
  const wacht = async (id) => { await totDat(() => { const t = S.taak(id); return t && ['klaar', 'mislukt', 'gestopt'].includes(t.status); }, 60000); return S.taak(id); };
  const maak = (fotos, extra) => S.maak({ flow: 'panorama', beurt_id: nb(), velden: Object.assign({ fotos: fotos }, extra || {}) }, ctx);
  const rood = zetFoto('rood.jpg'), groen = zetFoto('groen.jpg'), blauw = zetFoto('blauw.jpg'), geel = zetFoto('geel.jpg');

  // ── weigeringen bij Maak ──
  let r = await maak({ immich: [rood] });
  toets('m1 één foto = geweigerd (2–8)', r.status === 400 && /2 tot 8/.test(r.fout), r);
  r = await maak({ immich: Array.from({ length: 9 }, () => zetFoto('rood.jpg')) });
  toets('m2 negen foto\'s = geweigerd', r.status === 400 && /2 tot 8/.test(r.fout), r);
  r = await maak({ immich_video: uuid() });
  toets('m3 filmpje = geweigerd', r.status === 400 && /filmpje kan hier niet/.test(r.fout), r);
  const groot = uuid(); IM.albums[groot] = Array.from({ length: 9 }, (_, i) => ({ id: zetFoto('rood.jpg'), beeld: true, dag: '2026-12-0' + (i % 9 + 1), tijd: '10:00' }));
  r = await maak({ immich_album: groot });
  toets('m4 album met 9 foto\'s = geweigerd met uitleg', r.status === 409 && /9 foto's/.test(r.fout) && /los/.test(r.fout), r);
  r = await maak({ immich: [rood, groen] }, { projectie: 'equirectangular' });
  toets('m5 onbekende vorm = geweigerd', r.status === 400, r);

  // ── gewone weg: 3 losse foto's in keuzevolgorde blauw, rood, groen ──
  NL.scenario = null;
  const fasen = [];
  r = await maak({ immich: [blauw, rood, groen] });
  toets('g1 maak: taak in de rij, velden zonder ids', r.status === 200 && r.taak && /3 foto's uit Immich/.test(r.taak.velden.fotos) && !JSON.stringify(r.taak).includes(blauw), r);
  const id1 = r.taak.id;
  const faseTimer = setInterval(() => { const t = S.taak(id1); if (t && t.fase && fasen[fasen.length - 1] !== t.fase) fasen.push(t.fase); }, 10);
  let t = await wacht(id1); clearInterval(faseTimer);
  const g = NL.gezien[NL.gezien.length - 1];
  toets('g2 klaar, bestand panorama.png in Bestanden (alleen dat)', t.status === 'klaar' && bewaard[id1] && bewaard[id1].map((x) => x.naam).join() === 'panorama.png', [t.status, t.reden, bewaard[id1] && bewaard[id1].map((x) => x.naam)]);
  toets('g3 PNG ongewijzigd overgenomen', bewaard[id1] && bewaard[id1][0].bytes.equals(fs.readFileSync(path.join(B, 'uit.png'))));
  toets('g4 taak.json: soort panorama, projectie cylindrical (standaard), doelbeeld avg, geen 3D-velden', g && g.taak.soort === 'panorama' && g.taak.projectie === 'cylindrical' && g.taak.doelbeeld === 'avg' && g.taak.id === g.naam && !('long_side' in g.taak), g && g.taak);
  toets('g5 invoer 01–03.jpg in keuzevolgorde (blauw, rood, groen)', g && g.invoer.join() === '01.jpg,02.jpg,03.jpg' && /^2\d \d+ 2\d\d|^\d{1,2} \d{1,2} 2\d\d/.test(g.kleur[0]) && /^2\d\d /.test(g.kleur[1]) && /^\d{1,2} (1|2)\d\d /.test(g.kleur[2]), g && g.kleur);
  toets('g6 lange zijde 1600 (≥ 1024), geen EXIF/XMP/ICC naar Olares', g && g.kleur.every((k) => / 1600 1200$/.test(k)) && g.kop.every((k) => k && !k.some((m) => [0xe1, 0xe2, 0xed].includes(m))), g && [g.kleur, g.kop]);
  toets('g7 fase uit stand.json zichtbaar ("panorama maken: schilderen tegel 2")', fasen.includes('panorama maken: schilderen tegel 2'), fasen);
  toets('g8 gedeelde taakmap weg (Davids foto\'s), werkmap leeg', !fs.readdirSync(TAKEN).some((n) => n.startsWith('st-')) && !fs.existsSync(path.join(DIR, 'werk', id1, 'fotos')) && !fs.existsSync(path.join(DIR, 'werk', id1, 'ruw')), fs.readdirSync(TAKEN));
  toets('g9 meting: panorama-maat, tegels, geheugen, netwerk schoon (rekenproces alleen GPU-deler)', t.splat && JSON.stringify(t.splat.panorama) === '[1625,934]' && t.splat.tegels === 2 && t.splat.geheugen === 'bf16'
    && t.meting && t.meting.netwerk && t.meting.netwerk.pogingen === 0 && t.meting.netwerk.rekenproces_anders === 0 && t.splat.projectie === 'cylindrical', [t.splat, t.meting]);
  toets('g10 geen asset-id of pad in taken.json, log of audit', !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(fs.readFileSync(path.join(DIR, 'taken.json'), 'utf8') + logs.join('\n') + (fs.existsSync(path.join(DIR, 'audit.jsonl')) ? fs.readFileSync(path.join(DIR, 'audit.jsonl'), 'utf8') : ''))
    && !JSON.stringify(t).includes('/splat/'), logs.slice(-3));

  // ── plat, album van 4 (volgorde op opnametijd) ──
  const alb = uuid(); IM.albums[alb] = [{ id: geel, beeld: true, dag: '2026-12-02', tijd: '10:00' }, { id: rood, beeld: true, dag: '2026-12-01', tijd: '10:00' },
    { id: blauw, beeld: true, dag: '2026-12-03', tijd: '10:00' }, { id: groen, beeld: true, dag: '2026-12-04', tijd: '10:00' }];
  r = await maak({ immich_album: alb }, { projectie: 'rectilinear' });
  t = await wacht(r.taak.id);
  const g2 = NL.gezien[NL.gezien.length - 1];
  toets('a1 album van 4: klaar, plat (rectilinear), 4 foto\'s op opnametijd (rood, geel, blauw, groen)', t.status === 'klaar' && g2.taak.projectie === 'rectilinear' && g2.invoer.length === 4
    && /^2\d\d \d{1,2} /.test(g2.kleur[0]) && /^2\d\d 2\d\d /.test(g2.kleur[1]), [t.status, t.reden, g2.kleur]);

  // ── vóór het indienen: vorm en maat ──
  let nGezien = NL.gezien.length;
  r = await maak({ immich: [rood, zetFoto('staand.jpg')] });
  t = await wacht(r.taak.id);
  toets('v1 staand naast liggend = mislukt met uitleg, niets naar de 3D-app', t.status === 'mislukt' && /niet dezelfde vorm/.test(t.reden) && /niets naar de videokaart/.test(t.reden) && NL.gezien.length === nGezien, [t.status, t.reden]);
  toets('v2 werkmap ook dan leeg', !fs.existsSync(path.join(DIR, 'werk', r.taak.id, 'fotos')) && !fs.existsSync(path.join(DIR, 'werk', r.taak.id, 'ruw')) && !fs.readdirSync(TAKEN).some((n) => n.startsWith('st-')));
  r = await maak({ immich: [rood, zetFoto('gedraaid.jpg')] });
  t = await wacht(r.taak.id);
  toets('v3 EXIF-gedraaide foto telt rechtop (staand) = andere vorm', t.status === 'mislukt' && /niet dezelfde vorm/.test(t.reden), [t.status, t.reden]);
  r = await maak({ immich: [zetFoto('klein.jpg'), zetFoto('klein.jpg')] });
  t = await wacht(r.taak.id);
  const gk = NL.gezien[NL.gezien.length - 1];
  toets('v4 foto kleiner dan 1024 px gaat door op eigen maat (niet vergroot, geteld)', t.status === 'klaar' && gk.kleur.every((k) => / 800 600$/.test(k)) && t.splat.klein === 2, [t.status, t.reden, gk && gk.kleur, t.splat]);
  // ── netwerk ──
  NL.scenario = standaard(); NL.scenario.klaar.netwerk.rekenproces_details = ['tcp 10.233.98.105:8080 01'];
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('n1 rekenproces met een andere verbinding = mislukt, niets bewaard, box-rij', t.status === 'mislukt' && /netwerkafwijking/.test(t.reden) && /panorama is niet bewaard/.test(t.reden) && !bewaard[r.taak.id]
    && boxen.length === 1 && /panorama-taak/.test(boxen[0].kop) && boxen[0].regels.some((x) => /motorPanorama/.test(x)) && !fs.readdirSync(TAKEN).some((n) => n.startsWith('st-')), [t.reden, boxen]);
  NL.scenario = standaard(); NL.scenario.meting.netwerkpogingen = 1;
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('n2 één netwerkpoging = mislukt', t.status === 'mislukt' && /1 netwerkpoging/.test(t.reden) && boxen.length === 2, t.reden);
  NL.scenario = standaard(); NL.scenario.klaar.netwerk.details = POD.concat(['tcp 8.8.8.8:443 01']); NL.scenario.klaar.netwerk.verbindingen_naar_buiten = 4;
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('n3 pod-verbinding naar buiten Olares = mislukt', t.status === 'mislukt' && /buiten Olares/.test(t.reden), t.reden);

  // ── loper faalt / geen PNG / te groot ──
  NL.scenario = standaard(); NL.scenario.uit = null; NL.scenario.klaar = Object.assign(NL.scenario.klaar, { ok: false, status: 'fout', fout: "ValueError: foto's hebben niet dezelfde beeldverhouding /splat/x.py" }); NL.scenario.meting.ok = false;
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('l1 loper meldt fout = mislukt met zijn reden (zonder pad)', t.status === 'mislukt' && /^panorama maken mislukte: .*beeldverhouding/.test(t.reden) && !/\/splat\//.test(t.reden), t.reden);
  NL.scenario = standaard(); NL.scenario.uit = 'rood.jpg';
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('l2 uitvoer is geen PNG = mislukt, niets bewaard', t.status === 'mislukt' && /geen geldig panorama/.test(t.reden) && !bewaard[r.taak.id] && !fs.readdirSync(TAKEN).some((n) => n.startsWith('st-')), t.reden);
  NL.scenario = standaard(); NL.scenario.uit = 'groot.png';
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  const bj = bewaard[r.taak.id];
  toets('l3 PNG > 20 MB (' + Math.round(GROOT / 1e6) + ' MB) = JPEG 92 in Bestanden met noot', GROOT > 20 * 1024 * 1024 && t.status === 'klaar' && bj && bj.length === 1 && bj[0].naam === 'panorama.jpg'
    && bj[0].bytes[0] === 0xff && bj[0].bytes.length < 20 * 1024 * 1024 && /JPEG/.test(t.noot || ''), [t.status, t.reden, t.noot, bj && bj.map((x) => [x.naam, x.bytes.length])]);
  NL.scenario = standaard(); NL.scenario.uit = 'kapot.png';
  r = await maak({ immich: [rood, groen] });
  t = await wacht(r.taak.id);
  toets('l5 PNG met geldige kop maar kapotte beelddata = mislukt (volledig gedecodeerd), niets bewaard', t.status === 'mislukt' && /geen geldig panorama \(het panorama is onleesbaar\)/.test(t.reden) && !bewaard[r.taak.id], t.reden);
  const PYS = path.join(__dirname, '..', 'studio-beeld.py');
  const pj = (max, doel) => { try { return JSON.parse(execFileSync('python3', ['-I', PYS, 'pano-jpeg', path.join(B, 'groot.png'), doel, String(max)]).toString()); } catch (e) { return JSON.parse(String(e.stdout)); } };
  const j1 = pj(1500000, path.join(W, 'j1.jpg'));
  toets('l6 pano-jpeg: past hij niet, dan lagere kwaliteit/kleiner tot ≤ grens (1,5 MB)', j1.ok === true && fs.statSync(path.join(W, 'j1.jpg')).size <= 1500000 && j1.bytes === fs.statSync(path.join(W, 'j1.jpg')).size && (j1.kwaliteit < 92 || j1.breed < 3000), j1);
  const j2 = pj(1000, path.join(W, 'j2.jpg'));
  toets('l7 pano-jpeg: onhaalbare grens = nette weigering, geen bestand', j2.ok === false && /past ook als JPEG niet/.test(j2.reden) && !fs.existsSync(path.join(W, 'j2.jpg')), j2);
  toets('l4 geen fouten gelogd', fouts.length === 0, fouts);

  // ── minuutronde: proefmap met een ander voorvoegsel blijft staan; eigen weesmap gaat weg ──
  const px = path.join(TAKEN, 'px-0123456789abcdef'), stw = path.join(TAKEN, 'st-fedcba9876543210');
  for (const m of [px, stw]) { fs.mkdirSync(m, { mode: 0o700 }); fs.writeFileSync(path.join(m, 'geclaimd'), '{}'); fs.writeFileSync(path.join(m, 'klaar.json'), '{"ok":true}'); const o = (Date.now() - 3600e3) / 1000; fs.utimesSync(m, o, o); }
  NL.bezig = true; NL.taak = 'anders';   // de nep-loper laat ze staan
  S._splatRonde();
  await slaap(50);
  toets('r1 minuutronde wist de eigen weesmap, niet de map van een losse proef (px-)', !fs.existsSync(stw) && fs.existsSync(px), fs.readdirSync(TAKEN));
  NL.bezig = false; NL.taak = null; fs.rmSync(px, { recursive: true });

  clearInterval(loperTimer); comfy.close();
  fs.rmSync(W, { recursive: true, force: true });
  console.log('\n' + goed + ' groen, ' + fout + ' rood');
  process.exit(fout ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
