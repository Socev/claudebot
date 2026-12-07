'use strict';
// wv4651 (Model-manager fase 2): Studio laat vier betaalde Comfy-partnerknopen toe (FLUX 3, Bria, Kling, Stable Audio), met prijs vooraf,
// plafond $ 20 per kalendermaand, saldotoets, verse vingerafdruk per keer en kosten uit het saldoverschil. Toetst tegen een nagebootste
// ComfyUI (object_info van de echte knopen, 7-12-2026) en een nagebootst saldo-eindpunt:
//   ingebouwde flows (gelijk aan studio-flows/betaald-*), catalogus (prijs, sleutel), weigeringen vóór de vingerafdruk (plafond, saldo laag of
//   onleesbaar, 4K, knoop buiten de lijst, twee partnerknopen, gewijzigde badge), indienen (sleutel alleen in extra_data, vaste waarden),
//   verrekend/geschat/vrijgegeven, afwijking = dicht + box, video via SaveVideo → /view → 0 bytes, herstart, Imagine weigert betaald, en dat de
//   sleutel nergens op schijf of in een log staat.
// Raakt /opt/data niet. Gebruik: node test/studio-wv4651.test.js
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
process.chdir(path.join(__dirname, '..'));
const studioMod = require('../studio.js');
let fout = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fout++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 700) + ']' : '')); }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
async function totDat(f, ms) { const t = Date.now() + (ms || 8000); while (Date.now() < t) { if (await f()) return true; await slaap(20); } return false; }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'wv4651-'));
const SLEUTEL = 'comfyui-nepsleutel-' + 'q'.repeat(40);
const OI = JSON.parse(fs.readFileSync(path.join(__dirname, 'studio-wv4651-object-info.json'), 'utf8'));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 5)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(500, 1)]);
const FLAC = Buffer.concat([Buffer.from('fLaC', 'latin1'), Buffer.alloc(300, 3)]);

// ── nagebootst saldo (cent, met breuken zoals gemeten) ──
const SAL = { cent: 2500, hits: 0, kop: [], kapot: false, kost: 6.864, val: 0 };
const saldo = http.createServer((req, res) => {
  SAL.hits++; SAL.kop.push(req.headers['x-api-key'] || '');
  if (SAL.kapot || req.headers['x-api-key'] !== SLEUTEL) { res.writeHead(SAL.kapot ? 500 : 401); return res.end('{}'); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ summary: { balance: { amount_cents: SAL.cent, currency: 'USD' }, spend_micros: 0 } }));
});
// ── nagebootste ComfyUI ──
const C = { prompts: [], uploads: [], views: [], histDel: [], rij: { queue_running: [], queue_pending: [] }, hist: {}, oi: OI, weiger: false, bestanden: {} };
const comfy = http.createServer((req, res) => {
  const delen = []; req.on('data', (c) => delen.push(c));
  req.on('end', () => {
    const body = Buffer.concat(delen);
    const stuur = (st, j) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    const u = req.url;
    if (u === '/object_info') return stuur(200, C.oi);
    if (u === '/queue' && req.method === 'GET') return stuur(200, C.rij);
    if (u === '/system_stats') return stuur(200, { system: { ram_free: 60e9 }, devices: [{ vram_total: 25e9, vram_free: 23000 * 1048576 }] });
    if (u === '/prompt' && req.method === 'POST') {
      const j = JSON.parse(body.toString()); C.prompts.push(j);
      if (C.weiger) return stuur(400, { error: { type: 'prompt_outputs_failed_validation', message: 'nep' }, node_errors: {} });
      const pid = 'pid-' + C.prompts.length;
      // klaar bij de volgende /history; kosten na een korte vertraging van het saldo af
      const klassen = Object.values(j.prompt).map((n) => n.class_type);
      const outs = {};
      for (const id of Object.keys(j.prompt)) {
        const n = j.prompt[id];
        if (n.class_type === 'PreviewImage') outs[id] = { images: [{ filename: 'ComfyUI_temp_x_00001_.png', subfolder: '', type: 'temp' }] };
        if (n.class_type === 'PreviewAudio') outs[id] = { audio: [{ filename: 'ComfyUI_temp_a_00001_.flac', subfolder: '', type: 'temp' }] };
        if (n.class_type === 'SaveVideo') { const f = 'vid_0000' + C.prompts.length + '_.mp4'; C.bestanden['studio-betaald/' + f] = MP4; outs[id] = { images: [{ filename: f, subfolder: 'studio-betaald', type: 'output' }], animated: [true] }; }
      }
      C.hist[pid] = { status: { status_str: C.foutRun ? 'error' : 'success', completed: !C.foutRun }, outputs: C.foutRun ? {} : outs, klassen };
      if (SAL.kost > 0) setTimeout(() => { SAL.cent -= SAL.kost; }, SAL.val);
      return stuur(200, { prompt_id: pid, number: 1 });
    }
    let m = /^\/history\/(.+)$/.exec(u);
    if (m) { const pid = decodeURIComponent(m[1]); return stuur(200, C.hist[pid] ? { [pid]: C.hist[pid] } : {}); }
    if (u === '/history' && req.method === 'POST') { const j = JSON.parse(body.toString()); C.histDel.push(j); (j.delete || []).forEach((p) => delete C.hist[p]); return stuur(200, {}); }
    if (u.indexOf('/view?') === 0) {
      const q = new URLSearchParams(u.slice(6)); C.views.push(q.get('type') + ':' + q.get('subfolder') + '/' + q.get('filename'));
      if (q.get('type') === 'output') { const b = C.bestanden[q.get('subfolder') + '/' + q.get('filename')]; res.writeHead(b ? 200 : 404, { 'Content-Type': 'video/mp4' }); return res.end(b || ''); }
      const flac = /\.flac$/.test(q.get('filename'));
      res.writeHead(200, { 'Content-Type': flac ? 'audio/flac' : 'image/png' }); return res.end(flac ? FLAC : PNG);
    }
    if (u === '/upload/image') {
      const t = body.toString('latin1');
      const naam = /filename="([^"]+)"/.exec(t)[1], sub = /name="subfolder"\r\n\r\n([^\r]*)/.exec(t)[1], soort = /name="type"\r\n\r\n([^\r]*)/.exec(t)[1];
      const inh = t.split('\r\n\r\n')[1].split('\r\n--')[0];
      C.uploads.push({ naam, sub, soort, bytes: inh.length });
      C.bestanden[sub + '/' + naam] = Buffer.from(inh, 'latin1');
      return stuur(200, { name: naam, subfolder: sub, type: soort });
    }
    if (u === '/interrupt' || u === '/free' || (u === '/queue' && req.method === 'POST')) return stuur(200, {});
    stuur(404, {});
  });
});

(async function () {
  await new Promise((r) => comfy.listen(0, '127.0.0.1', r));
  await new Promise((r) => saldo.listen(0, '127.0.0.1', r));
  const CURL = 'http://127.0.0.1:' + comfy.address().port, SURL = 'http://127.0.0.1:' + saldo.address().port + '/api/billing/usage/timeseries?months=1';
  const DIR = path.join(W, 'studio'), BEWAAR = path.join(W, 'bestanden');
  fs.mkdirSync(path.join(DIR, 'flows'), { recursive: true });
  const bewaard = {};
  const bewaar = (jobId, outdir, meta) => {
    const dir = path.join(BEWAAR, jobId); fs.mkdirSync(path.join(dir, 'b'), { recursive: true });
    const lijst = [];
    for (const n of fs.readdirSync(outdir).sort()) { const doel = path.join(dir, 'b', String(lijst.length + 1)); const g = fs.statSync(path.join(outdir, n)).size; fs.renameSync(path.join(outdir, n), doel); lijst.push({ n: lijst.length + 1, naam: n, grootte: g }); }
    const m = { job_id: jobId, soort: meta.soort, label: meta.label, bestanden: lijst, studio: meta.studio };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(m)); bewaard[jobId] = m; return m;
  };
  let sleutel = null;
  const logs = [], fouts = [], boxen = [];
  const maakStudio = () => studioMod.maak({ dir: DIR, bewaar, primair: () => true, sleutel: async () => null, comfySleutel: async () => sleutel, comfySaldoUrl: SURL,
    comfyUrl: CURL, routerUrl: 'http://127.0.0.1:1', flowstudioUrl: 'http://127.0.0.1:1', meminfo: '/proc/meminfo', taalmodelUrl: null,
    log: (r) => logs.push(r), fout: (w, e) => fouts.push(w + ': ' + (e && e.message)), box: (kop, regels) => { boxen.push({ kop, regels }); },
    tempo: { poll: 20, wachtStap: 20, wachtMax: 1500, comfyNa: 400, comfyNaStap: 30 } });
  let S = maakStudio();
  let vers = false, verbruikt = 0;
  const ctx = { versOk: () => vers, versVerbruik: () => { vers = false; verbruikt++; }, apparaat: 'toets' };
  let bid = 0; const nb = () => 'beurt-' + (++bid) + '-xxxxxxxx';
  const wachtKlaar = async (id, ms) => { await totDat(() => { const t = S.taak(id); return t && ['klaar', 'mislukt', 'gestopt', 'onderbroken'].includes(t.status); }, ms || 8000); return S.taak(id); };
  const regels = () => { try { return fs.readFileSync(path.join(DIR, 'comfy-verbruik.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((r) => JSON.parse(r)); } catch (e) { return []; } };

  // 1. ingebouwde flows, gelijk aan de leesbare kopie
  const namen = ['betaald-beeld-maken', 'betaald-beeld-bewerken', 'betaald-achtergrond-weg', 'betaald-foto-naar-filmpje', 'betaald-muziek'];
  toets('1 vijf betaalde flows neergezet en gelijk aan studio-flows/', namen.every((n) => ['flow.yaml', 'flow.json'].every((b) =>
    JSON.stringify(JSON.parse(fs.readFileSync(path.join(DIR, 'flows', n, b), 'utf8'))) === JSON.stringify(JSON.parse(fs.readFileSync(path.join('studio-flows', n, b), 'utf8'))))), namen);
  let c = await S.flows();
  let bm = c.flows.find((f) => f.id === 'betaald-beeld-maken');
  toets('1 zonder Comfy-sleutel: betaalde flows wachten', namen.every((n) => { const f = c.flows.find((x) => x.id === n); return f && f.klaar === false && /Comfy-sleutel/.test(f.reden); }), c.flows.filter((f) => f.betaald).map((f) => f.reden));
  sleutel = SLEUTEL;
  c = await S.flows();
  bm = c.flows.find((f) => f.id === 'betaald-beeld-maken');
  toets('1 met sleutel: klaar, betaald, vingerafdruk per keer, prijs en maandstand in de regel, geen ElevenLabs-credits',
    namen.every((n) => c.flows.find((x) => x.id === n).klaar) && bm.betaald === true && bm.aanbieder === 'comfy' && bm.vers_per_keer === true && bm.credits_tabel === null
    && /\$ 0,07/.test(bm.prijs) && /deze maand \$ 0,000 van \$ 20,00/.test(bm.prijs) && /FLUX 3/.test(bm.motor_naam) && /gaat naar buiten/.test(bm.motor_naam), bm);

  // 2. maak beeld: vingerafdruk pas na de toetsen; daarna één aanroep met de sleutel alleen in extra_data
  let r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'een poster met een baobab bij zonsondergang', grootte: '1K' } }, ctx);
  toets('2 zonder verse vingerafdruk: 403 met de prijs, niets ingediend', r.status === 403 && r.vers_nodig === true && /\$ 0,069/.test(r.fout) && C.prompts.length === 0, r);
  vers = true; SAL.kost = 6.864;
  const voorSaldo = SAL.hits;
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'een poster met een baobab bij zonsondergang', grootte: '1K', seed: 72528014071864 } }, ctx);
  toets('2 met vingerafdruk: taak in de rij, vingerafdruk verbruikt', r.status === 200 && verbruikt === 1 && vers === false, r);
  let t = await wachtKlaar(r.taak.id);
  let p = C.prompts[C.prompts.length - 1];
  toets('2 klaar, beeld in Bestanden', t.status === 'klaar' && t.bestanden.length === 1, t);
  toets('2 seed binnen het maximum van de knoop (2^32−1), ook als het seed-veld groter is', Number.isInteger(p.prompt['1'].inputs.seed) && p.prompt['1'].inputs.seed <= 4294967295 && p.prompt['1'].inputs.seed >= 0, p.prompt['1'].inputs);
  toets('2 sleutel alleen in extra_data.api_key_comfy_org; grounding uit (vast); resolutie 1K', p.extra_data && p.extra_data.api_key_comfy_org === SLEUTEL && Object.keys(p.extra_data).length === 1
    && p.prompt['1'].inputs.grounding === false && p.prompt['1'].inputs.resolution === '1K' && !JSON.stringify(p.prompt).includes(SLEUTEL), p);
  toets('2 saldo gelezen bij Maak, vóór het indienen en erna (met de sleutel als X-API-Key)', SAL.hits - voorSaldo >= 3 && SAL.kop.every((k) => k === SLEUTEL), SAL.hits - voorSaldo);
  let rg = regels().filter((x) => x.taak === t.id);
  toets('2 comfy-verbruik: gereserveerd → verrekend $ 0,06864 (gemeten)', rg.length === 2 && rg[0].soort === 'gereserveerd' && rg[1].soort === 'verrekend' && Math.abs(rg[1].usd - 0.06864) < 1e-6 && rg[1].usd_schat === 0.06864, rg);
  toets('2 taak: kosten_usd en noot met de kosten; geen ElevenLabs-credits', t.kosten_usd === 0.06864 && t.kosten_credits === 0 && /Kosten: \$ 0,069 van het Comfy-tegoed \(gemeten\)/.test(t.noot || ''), t);
  toets('2 geschiedenisregel gewist', !C.hist['pid-' + C.prompts.length], Object.keys(C.hist));
  c = await S.flows();
  toets('2 maandstand in de prijsregel bijgewerkt', /deze maand \$ 0,069/.test(c.flows.find((f) => f.id === 'betaald-beeld-maken').prijs), c.flows.find((f) => f.id === 'betaald-beeld-maken').prijs);

  // 3. weigeringen vóór de vingerafdruk
  vers = true; let n0 = C.prompts.length;
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '4K' } }, ctx);
  toets('3 4K (niet in de keuzelijst van de flow) geweigerd', r.status === 400 && vers === true && C.prompts.length === n0, r);
  SAL.cent = 5;   // 5 cent over
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '1K' } }, ctx);
  toets('3 saldo lager dan de prijs: geweigerd, vingerafdruk niet verbruikt', r.status === 409 && /tegoed is te laag/.test(r.fout) && vers === true && C.prompts.length === n0, r);
  SAL.cent = 2400; SAL.kapot = true;
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '1K' } }, ctx);
  toets('3 saldo onleesbaar: geweigerd', r.status === 503 && /saldo/.test(r.fout) && vers === true && C.prompts.length === n0, r);
  SAL.kapot = false;
  // plafond: een eerdere taak deze maand van $ 19,95
  const maand = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 7);
  fs.appendFileSync(path.join(DIR, 'comfy-verbruik.jsonl'), JSON.stringify({ t: new Date().toISOString(), taak: 'aaaaaaaaaaaaaaaa', aanbieder: 'comfy', maand, soort: 'verrekend', usd_schat: 19.0, usd: 19.9 }) + '\n'
    + JSON.stringify({ t: new Date().toISOString(), taak: 'bbbbbbbbbbbbbbbb', aanbieder: 'comfy', maand: '2026-01', soort: 'verrekend', usd_schat: 50, usd: 50 }) + '\n');
  S = maakStudio();
  c = await S.flows();
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '1K' } }, ctx);
  toets('3 plafond: $ 19,97 deze maand + $ 0,07 > $ 20 → geweigerd (andere maand telt niet mee), vingerafdruk niet verbruikt', r.status === 409 && r.plafond === true && /19,97/.test(r.fout) && vers === true && C.prompts.length === n0, r);
  fs.writeFileSync(path.join(DIR, 'comfy-verbruik.jsonl'), regels().filter((x) => x.taak !== 'aaaaaaaaaaaaaaaa').map((x) => JSON.stringify(x)).join('\n') + '\n');
  S = maakStudio();
  // knoop buiten de lijst, twee partnerknopen, partnerknoop in een gewone flow, gewijzigde badge
  const zet = (naam, y, api) => { fs.mkdirSync(path.join(DIR, 'flows', naam), { recursive: true }); fs.writeFileSync(path.join(DIR, 'flows', naam, 'flow.yaml'), JSON.stringify(y)); fs.writeFileSync(path.join(DIR, 'flows', naam, 'flow.json'), JSON.stringify(api)); };
  const yb = { titel: 'x', motor: 'comfyui', status: 'actief', uitvoer: 'beeld', betaald: 'comfy', velden: [{ naam: 'opdracht', label: 'o', soort: 'tekstvak', verplicht: true, pad: '1.inputs.prompt' }] };
  const flux = { class_type: 'Flux3ImageNode', inputs: { prompt: '', aspect_ratio: '1:1', resolution: '1K', grounding: true, safety_tolerance: 2, seed: 1 } };
  zet('t-buiten', yb, { 1: { class_type: 'FluxProUltraImageNode', inputs: { prompt: '' } }, 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } } });
  zet('t-twee', yb, { 1: flux, 3: Object.assign({}, flux), 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } } });
  zet('t-gewoon', Object.assign({}, yb, { betaald: undefined }), { 1: flux, 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } } });
  zet('t-mix', yb, { 1: flux, 3: { class_type: 'FluxProUltraImageNode', inputs: { prompt: '' } }, 2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } } });
  c = await S.flows();
  const fl = (id) => c.flows.find((f) => f.id === id);
  toets('3 betaalde flow met een knoop buiten de witte lijst: kapot', fl('t-buiten') && fl('t-buiten').klaar === false && /precies één betaalde knoop/.test(fl('t-buiten').reden), fl('t-buiten'));
  toets('3 betaalde flow met twee partnerknopen: kapot', fl('t-twee') && fl('t-twee').klaar === false, fl('t-twee'));
  vers = true;
  r = await S.maak({ flow: 't-mix', beurt_id: nb(), velden: { opdracht: 'x' } }, ctx);
  toets('3 betaalde flow met een tweede, niet-toegestane partnerknoop: geweigerd bij Maak', r.status === 409 && /FluxProUltraImageNode is een betaalde partnerknoop/.test(r.fout) && vers === true && C.prompts.length === n0, r);
  r = await S.maak({ flow: 't-gewoon', beurt_id: nb(), velden: { opdracht: 'x' } }, ctx);
  t = r.taak ? await wachtKlaar(r.taak.id) : null;
  toets('3 partnerknoop in een gewone (niet-betaalde) flow: mislukt bij de knopentoets, niets ingediend', t && t.status === 'mislukt' && /betaalde partnerknoop/.test(t.reden) && C.prompts.length === n0, t || r);
  C.oi = JSON.parse(JSON.stringify(OI)); C.oi.Flux3ImageNode.price_badge.expr = C.oi.Flux3ImageNode.price_badge.expr.replace('0.06864', '0.09');
  S = maakStudio();
  vers = true;
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '1K' } }, ctx);
  toets('3 prijsbadge bij Comfy veranderd: geweigerd tot herijkt', r.status === 409 && /prijs van Flux3ImageNode is bij Comfy veranderd/.test(r.fout) && vers === true && C.prompts.length === n0, r);
  C.oi = OI; S = maakStudio();

  // 4. geen saldoverschil = geschat; afwijzing door ComfyUI = vrijgegeven; afwijking = dicht + box
  vers = true; SAL.kost = 0;
  r = await S.maak({ flow: 'betaald-muziek', beurt_id: nb(), velden: { opdracht: 'rustige kora-muziek', duur: 30 } }, ctx);
  t = await wachtKlaar(r.taak.id);
  rg = regels().filter((x) => x.taak === t.id);
  p = C.prompts[C.prompts.length - 1];
  toets('4 muziek: geluid in Bestanden, duur 30 doorgegeven', t.status === 'klaar' && t.bestanden.some((b) => /\.flac$/.test(b.naam)) && p.prompt['1'].inputs.duration === 30, t);
  toets('4 geen saldoverschil binnen de wachttijd: geschat (de schatting $ 0,097 telt)', rg[rg.length - 1].soort === 'geschat' && t.kosten_usd === 0.09653 && /geschat/.test(t.noot), rg);
  vers = true; C.weiger = true; SAL.kost = 0;
  r = await S.maak({ flow: 'betaald-muziek', beurt_id: nb(), velden: { opdracht: 'x', duur: 10 } }, ctx);
  t = await wachtKlaar(r.taak.id);
  rg = regels().filter((x) => x.taak === t.id);
  toets('4 ComfyUI keurt de flow af (400): mislukt, vrijgegeven (niets betaald)', t.status === 'mislukt' && rg[rg.length - 1].soort === 'vrijgegeven' && t.kosten_usd === 0, rg);
  C.weiger = false;
  vers = true; SAL.kost = 2.574 * 3;   // Bria rekent 3× zo veel
  zet('t-bria', Object.assign({}, yb, { velden: [] }), { 1: { class_type: 'EmptyImage', inputs: { width: 64, height: 64, batch_size: 1, color: 0 } },
    2: { class_type: 'BriaRemoveImageBackground', inputs: { image: ['1', 0], moderation: 'true', seed: 0, model: 'RMBG3' } }, 3: { class_type: 'PreviewImage', inputs: { images: ['2', 0] } } });
  r = await S.maak({ flow: 't-bria', beurt_id: nb(), velden: {} }, ctx);
  t = await wachtKlaar(r.taak.id);
  p = C.prompts[C.prompts.length - 1];
  toets('4 Bria: moderation vast op "false" (pod), ook als de flow iets anders zegt', p.prompt['2'].inputs.moderation === 'false', p.prompt['2']);
  toets('4 rekende 3× de schatting: verrekend met het gemeten bedrag, betaalde flows dicht, box-rij', regels().filter((x) => x.taak === t.id).pop().usd > 0.077 && fs.existsSync(path.join(DIR, 'comfy-blok.json')) && boxen.length === 1 && /meer dan verwacht/.test(boxen[0].kop), { boxen, r: regels().filter((x) => x.taak === t.id) });
  c = await S.flows();
  vers = true;
  r = await S.maak({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x', grootte: '1K' } }, ctx);
  toets('4 dicht: flows niet klaar met reden, Maak geweigerd', /staan dicht/.test(c.flows.find((f) => f.id === 'betaald-beeld-maken').reden) && r.status === 409 && vers === true, r);
  fs.rmSync(path.join(DIR, 'comfy-blok.json'));

  // 5. video: SaveVideo met prefix en mp4 van de pod, filmpje via /view, daarna 0 bytes; geen foto nodig in deze toetsflow
  zet('t-film', Object.assign({}, yb, { uitvoer: 'video', velden: [{ naam: 'opdracht', label: 'o', soort: 'tekstvak', verplicht: true, pad: '2.inputs.prompt' },
    { naam: 'duur', label: 'd', soort: 'keuze', standaard: 5, pad: '2.inputs.duration', opties: [{ label: '5', waarde: 5 }, { label: '10', waarde: 10 }] },
    { naam: 'geluid', label: 'g', soort: 'schakel', standaard: false, pad: '2.inputs.generate_audio' }] }),
    { 1: { class_type: 'EmptyImage', inputs: { width: 512, height: 512, batch_size: 1, color: 0 } },
      2: { class_type: 'KlingImageToVideoWithAudio', inputs: { model_name: 'kling-v2-6', start_frame: ['1', 0], prompt: '', mode: 'pro', duration: 5, generate_audio: false } },
      3: { class_type: 'SaveVideo', inputs: { video: ['2', 0], filename_prefix: 'iets/anders', format: 'auto' } } });
  vers = true; SAL.kost = 70;
  r = await S.maak({ flow: 't-film', beurt_id: nb(), velden: { opdracht: 'de bladeren bewegen', duur: 5, geluid: true } }, ctx);
  toets('5 filmpje 5 s met geluid: prijs $ 0,70 vooraf', r.status === 200 && r.taak && S.taak(r.taak.id) && true, r);
  t = await wachtKlaar(r.taak.id);
  p = C.prompts[C.prompts.length - 1];
  const vn = p && p.prompt['3'];
  toets('5 SaveVideo: prefix studio-betaald/vid en mp4/h264 van de pod', vn && vn.inputs.filename_prefix === 'studio-betaald/vid' && vn.inputs.format === 'mp4' && vn.inputs['format.codec'] === 'h264', vn);
  toets('5 klaar, filmpje.mp4 in Bestanden, kosten $ 0,70 gemeten', t.status === 'klaar' && t.bestanden.some((b) => b.naam === 'filmpje.mp4') && Math.abs(t.kosten_usd - 0.7) < 1e-6, t);
  const up = C.uploads.filter((x) => x.sub === 'studio-betaald');
  toets('5 filmpje op Olares 0 bytes gemaakt (upload type output, overwrite), geschiedenis weg', up.length >= 1 && up[0].bytes === 0 && up[0].soort === 'output' && C.bestanden['studio-betaald/' + up[0].naam].length === 0, { up, views: C.views });
  vers = true;
  r = await S.maak({ flow: 't-film', beurt_id: nb(), velden: { opdracht: 'x', duur: 10, geluid: true } }, ctx);
  toets('5 10 s met geluid = $ 1,40 (onder het taakmaximum $ 1,50): toegestaan', r.status === 200, r);
  if (r.taak) await wachtKlaar(r.taak.id);

  // 6. Imagine (geheugen-taak) weigert betaalde flows
  r = await S.maakGeheugen({ flow: 'betaald-beeld-maken', beurt_id: nb(), velden: { opdracht: 'x' }, klaar: () => {} }, ctx);
  toets('6 Imagine kan een betaalde flow niet starten', r.status === 404, r);

  // 7. herstart met een open, al ingediende reservering → geschat; niet ingediend → vrijgegeven
  const tk = JSON.parse(fs.readFileSync(path.join(DIR, 'taken.json'), 'utf8'));
  tk.taken.push({ id: 'cccccccccccccccc', beurt_id: 'b-c-xxxxxxxx', flow: 'betaald-beeld-maken', status: 'bezig', gemaakt: new Date().toISOString(), aangeroepen: true, betaald: true, aanbieder: 'comfy', prijs_vooraf: 0.06864, velden: {} });
  tk.taken.push({ id: 'dddddddddddddddd', beurt_id: 'b-d-xxxxxxxx', flow: 'betaald-beeld-maken', status: 'wacht', gemaakt: new Date().toISOString(), betaald: true, aanbieder: 'comfy', prijs_vooraf: 0.06864, velden: {} });
  fs.writeFileSync(path.join(DIR, 'taken.json'), JSON.stringify(tk));
  fs.appendFileSync(path.join(DIR, 'comfy-verbruik.jsonl'), JSON.stringify({ t: new Date().toISOString(), taak: 'cccccccccccccccc', aanbieder: 'comfy', maand, soort: 'gereserveerd', usd_schat: 0.06864 }) + '\n'
    + JSON.stringify({ t: new Date().toISOString(), taak: 'dddddddddddddddd', aanbieder: 'comfy', maand, soort: 'gereserveerd', usd_schat: 0.06864 }) + '\n');
  S = maakStudio();
  const lc = regels().filter((x) => x.taak === 'cccccccccccccccc').pop(), ld = regels().filter((x) => x.taak === 'dddddddddddddddd').pop();
  toets('7 herstart: ingediend → geschat (telt), niet ingediend → vrijgegeven', lc.soort === 'geschat' && lc.na_herstart === true && ld.soort === 'vrijgegeven', { lc, ld });

  // 8. de sleutel staat nergens op schijf of in een log
  const alles = [];
  const loop = (d) => { for (const n of fs.readdirSync(d)) { const p2 = path.join(d, n); if (fs.statSync(p2).isDirectory()) loop(p2); else alles.push(fs.readFileSync(p2).toString('latin1')); } };
  loop(W);
  toets('8 sleutel niet in taken.json, audit, comfy-verbruik, Bestanden of de log', !alles.some((x) => x.includes(SLEUTEL)) && !logs.concat(fouts).join('\n').includes(SLEUTEL) && !JSON.stringify(S.taken()).includes(SLEUTEL), fouts);
  toets('8 geen onverwachte fouten', fouts.filter((x) => !/studio-comfy-box/.test(x)).length === 0, fouts);

  console.log(fout + ' ROOD, ' + goed + ' GROEN');
  comfy.close(); saldo.close();
  fs.rmSync(W, { recursive: true, force: true });
  process.exit(fout ? 1 : 0);
})().catch((e) => { console.log('ROOD  onverwacht: ' + (e && e.stack)); process.exit(1); });
