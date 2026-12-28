#!/usr/bin/env bash
# wv4098 (nr 339 = 3C39, nr 348 = 3C48): POST /smal/mailconcept met de ECHTE server.js op een losse poort. Feitenstrook zonder draad (geen
# luik nodig), invoerfouten, sleutel. Verzonnen tekst. Gebruik: bash test/mailconcept-smal.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node - <<'JS'
const vrijePoort = require(require('path').resolve('test/vrije-poort.js'));
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn } = require('child_process');
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mailconcept-smal-'));
let fout = 0;
function toets(naam, ok, extra) { console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (extra ? '  [' + extra + ']' : '')); if (!ok) fout++; }
const slaap = (ms) => new Promise((r) => setTimeout(r, ms));
['home', 'vault', 'repo', 'io', 'jobout'].forEach((m) => fs.mkdirSync(path.join(d, m), { recursive: true }));
['server.js', 'mail-ontvangers.js', 'voorwerk-poort.js', 'mailconcept-vanzelf.js', 'concept-leer.js', 'vault-veilig.js'].forEach((f) => fs.copyFileSync(f, path.join(d, f)));
fs.cpSync('server-delen', path.join(d, 'server-delen'), { recursive: true });   // wv4744 (C1g-3): kerndelen verplicht
const poort = vrijePoort(), sbPoort = vrijePoort(), n8nPoort = vrijePoort();
// wv4882: nep-n8n. NepWorkflow123 bestaat niet (= niet bereikt, zoals voorheen); NepWorkflow456 heeft een webhook die de aanroep bewaart.
const n8nAanroepen = [];
const n8n = http.createServer((req, res) => { res.setHeader('content-type', 'application/json');
  if (req.url === '/api/v1/workflows/NepWorkflow456') return res.end(JSON.stringify({ nodes: [{ type: 'n8n-nodes-base.webhook', name: 'Webhook', parameters: { path: 'mc-dm-proef' } }] }));
  if (req.url === '/webhook/mc-dm-proef' && req.method === 'POST') { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => {
    const b = JSON.parse(s); n8nAanroepen.push(b);
    res.end(JSON.stringify({ ok: true, concept_id: 'r-1234567890', thread_id: b.thread_id || '19b2c3d4e5f6a7b8', bijlagen: (b.bijlagen || []).length })); }); return; }
  res.statusCode = 404; res.end('{}'); }).listen(n8nPoort, '127.0.0.1');
// nep-Supabase: alleen de rolstand (actieve kant = olares), anders blijft de pod passief en weigert /smal
const sb = http.createServer((req, res) => { res.setHeader('content-type', 'application/json');
  if (req.url.indexOf('/rest/v1/rpc/uitwijk_stand_lees') === 0) return res.end(JSON.stringify([{ actieve_kant: 'olares', sinds: null }]));
  res.statusCode = 404; res.end('[]'); }).listen(sbPoort, '127.0.0.1');
const env = Object.assign({}, process.env, {
  HOME: path.join(d, 'home'), VAULT_DIR: path.join(d, 'vault'), REPO_DIR: path.join(d, 'repo'), IO_DIR: path.join(d, 'io'), APP_BESTANDEN_DIR: path.join(d, 'app-bestanden'), APP_LOG_DIR: path.join(d, 'app-log'), APP_DATA_DIR: path.join(d, 'app-data'), APP_UIT_BESTAND: path.join(d, 'app-uit'), TEL_UIT_BESTAND: path.join(d, 'tel-uit'),
  JOBOUT_DIR: path.join(d, 'jobout'), API_LOG: path.join(d, 'api.log'), SYNC_LOG: path.join(d, 'sync.log'),
  RUNTIME_FILE: path.join(d, 'runtime.json'), CODEX_HOME: path.join(d, 'codex'), SLEUTELPORTAAL_SLEUTEL: path.join(d, 'geen.key'),
  UITROL_MARKER: path.join(d, 'uitrol-wacht'), CONCEPT_LEER_DIR: path.join(d, 'concept-leer'), CONCEPT_LEER_REGISTER: path.join(d, 'geen-register.json'), ROL_BESTAND: path.join(d, 'rol'), AGY_MCP_TMP: path.join(d, 'agy-mcp.json'), TUNNEL_UIT_POD: '1',
  SUPABASE_URL: 'http://127.0.0.1:' + sbPoort, SUPABASE_SERVICE_ROLE: 'proef', SOCEV_KANT: 'olares',
  N8N_API_URL: 'http://127.0.0.1:' + n8nPoort, N8N_API_KEY: 'proef', OFFSITE_INTERVAL_MIN: '0', AUTO_UIT_POD: '1', LESSEN_INJECTIE: '0', API_SECRET: 'proef', MAX_AGENTS: '1', PORT: String(poort)
});
delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.SCHEIDS_URL; delete env.SOCEV_AGENT_RUN; delete env.N8N_WEBHOOK_AGENDA_API;
const uit = fs.openSync(path.join(d, 'stdout.log'), 'a');
const p = spawn(process.execPath, [path.join(d, 'server.js')], { env, detached: true, stdio: ['ignore', uit, uit] });
function post(pad, body) {
  return new Promise((ok, nok) => {
    const r = http.request({ host: '127.0.0.1', port: poort, path: pad, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) {} ok({ st: res.statusCode, j }); });
    });
    r.on('error', nok); r.end(JSON.stringify(body));
  });
}
(async function () {
  try {
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { try { const x = await post('/smal/mailconcept', {}); up = x.st !== 409; } catch (e) {} if (!up) await slaap(200); }
    toets('server start', up);
    let r = await post('/smal/mailconcept', { secret: 'fout', opdracht: 'feiten', concept: 'Dat wordt € 450.' });
    toets('verkeerde sleutel = 401', r.st === 401, r.st);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'feiten', concept: 'Hoi,\n\nDat wordt € 450, uiterlijk 1 februari.\n\nGroet, David',
      stukken: [{ naam: 'offerte.txt', tekst: 'Totaal EUR 450,00' }] });
    toets('feiten: 200', r.st === 200 && r.j && r.j.ok === true, JSON.stringify(r.j).slice(0, 200));
    toets('feiten: precies de verzonnen datum niet onderbouwd', r.j && r.j.regel === '2 feiten; niet onderbouwd: 1 februari.' && r.j.onderbouwd[0].bron === 'stuk: offerte.txt', r.j && r.j.regel);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'feiten', concept: 'kort', draad: 'aa11bb22cc33dd44' });
    toets('feiten: te kort = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'feiten', concept: 'Tot 3 december, groet David', draad: 'aa11bb22cc33dd44' });
    toets('feiten: draad niet te lezen = eerlijk gezegd', r.st === 200 && r.j.draad_gelezen === false && /niet te lezen/.test(r.j.regel), r.j && r.j.regel);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'feiten', concept: 'Groet. ' + 'x'.repeat(20000) + ' € 999' });
    toets('feiten: te lang = 413, nooit stil afkappen (review MOET 1)', r.st === 413 && /zelf na/.test(r.j.fout), r.st);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'draad', draad: '../x' });
    toets('draad: geen hex = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'draad', draad: 'aa11bb22cc33dd44' });
    toets('draad: luik weg = 502 met gewone taal', r.st === 502 && /loop de ontvangers zelf na/.test(r.j.fout), r.st);
    // wv4107 (nr 406/473): registerregel door de pod + tekst 30 dagen op de pod; vervangen zonder registerrij = geen kaart
    fs.mkdirSync(path.join(d, 'vault', '01_Ontwikkeling', '0b-werkmap'), { recursive: true });
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'register', concept_id: 'r1234567890', draad: 'aa11bb22cc33dd44', aan: 'x@voorbeeld.invalid', onderwerp: 'Re: Proef', concept: 'Hoi,\n\nVerzonnen proeftekst.\n\nGroet,\nDavid', bijlagen: ['a.pdf'] });
    const reg = (function () { try { return fs.readFileSync(path.join(d, 'vault', '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl'), 'utf8'); } catch (e) { return ''; } })();
    toets('register: 200, regel met hash en bijlage, tekst bewaard', r.st === 200 && r.j.bewaard === true && /"concept_id":"r1234567890"/.test(reg) && /"bijlagen":\["a.pdf"\]/.test(reg) && reg.indexOf('Verzonnen') < 0, JSON.stringify(r.j) + reg.slice(0, 200));
    toets('register: tekst op de pod (0600)', (fs.statSync(path.join(d, 'concept-leer', 'concepten.sqlite')).mode & 0o777) === 0o600);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'register', concept_id: 'x', draad: 'aa11bb22cc33dd44', concept: 'Hoi daar' });
    toets('register: geen concept-id = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'vervang', draad: 'aa11bb22cc33dd44', aan: 'x@voorbeeld.invalid', onderwerp: 'Re: Proef', concept: 'Nieuwe versie, verzonnen.' });
    toets('vervang: zonder registerrij geen kaart (uit)', r.st === 200 && r.j.kaart === false && r.j.reden === 'uit', JSON.stringify(r.j));
    // wv4108 (nr 448): doktersmaten-concept alleen met registerrij aan én workflow ingericht; invoer streng; nooit zonder draad
    const dm = { secret: 'proef', opdracht: 'doktersmaten', draad: 'aa11bb22cc33dd44', aan: 'x@voorbeeld.invalid', onderwerp: 'Re: Proef', concept: 'Hoi,\n\nVerzonnen proeftekst.\n\nGroet,\nDavid' };
    r = await post('/smal/mailconcept', dm);
    toets('doktersmaten: zonder registerrij uit, niets gemaakt', r.st === 200 && r.j.gemaakt === false && r.j.reden === 'uit' && /in de chat/.test(r.j.regel), JSON.stringify(r.j));
    fs.writeFileSync(path.join(d, 'geen-register.json'), JSON.stringify({ rijen: [{ id: 'mailconcept-doktersmaten', status: 'gebouwd maar uit' }] }));
    r = await post('/smal/mailconcept', dm);
    toets('doktersmaten: rij niet op aan = uit', r.st === 200 && r.j.reden === 'uit', JSON.stringify(r.j));
    fs.writeFileSync(path.join(d, 'geen-register.json'), JSON.stringify({ rijen: [{ id: 'mailconcept-doktersmaten', status: 'aan' }] }));
    r = await post('/smal/mailconcept', dm);
    toets('doktersmaten: rij aan maar workflow niet ingericht = uit', r.st === 200 && r.j.gemaakt === false && r.j.reden === 'niet_ingericht', JSON.stringify(r.j));
    fs.writeFileSync(path.join(d, 'concept-leer', 'doktersmaten.json'), JSON.stringify({ workflow: 'NepWorkflow123' }));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { draad: '' }));
    toets('doktersmaten: zonder draad = 400 (geen nieuwe draad)', r.st === 400, r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { van: '"D. Schaap" <d.schaap@voorbeeld.invalid>' }));
    toets('doktersmaten: van buiten doktersmaten = 400', r.st === 400 && /doktersmaten-adres/.test(r.j.fout), r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { onderwerp: 'Re: Proef\r\nBcc: x@voorbeeld.invalid' }));
    toets('doktersmaten: regeleinde in onderwerp = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: ['a.pdf'] }));
    toets('doktersmaten: bijlagen = 400', r.st === 400 && /bijlagen/.test(r.j.fout), r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { van: 'Dokters Maten <doktersmaten@hpgroenhouten.nl>' }));
    toets('doktersmaten: geldige aanroep, n8n onbereikbaar = niets gemaakt, eerlijk gezegd', r.st === 200 && r.j.gemaakt === false && r.j.reden === 'niet_bereikt' && /in de chat/.test(r.j.regel), JSON.stringify(r.j));
    const reg2 = (function () { try { return fs.readFileSync(path.join(d, 'vault', '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl'), 'utf8'); } catch (e) { return ''; } })();
    toets('doktersmaten: geen registerregel zonder concept', reg2.indexOf('doktersmaten') < 0);
    // wv4882: bijlagen en nieuwe mail alleen met ruim op de registerrij
    r = await post('/smal/mailconcept', Object.assign({}, dm, { draad: '', nieuw: true }));
    toets('doktersmaten: nieuw zonder ruim = uit, niets gemaakt', r.st === 200 && r.j.gemaakt === false && r.j.reden === 'nieuw_uit' && /in de chat/.test(r.j.regel), JSON.stringify(r.j));
    fs.writeFileSync(path.join(d, 'geen-register.json'), JSON.stringify({ rijen: [{ id: 'mailconcept-doktersmaten', status: 'aan', ruim: ['bijlagen', 'nieuw'] }] }));
    fs.writeFileSync(path.join(d, 'concept-leer', 'doktersmaten.json'), JSON.stringify({ workflow: 'NepWorkflow456' }));
    const pdf = Buffer.from('%PDF-1.4 verzonnen proefbestand').toString('base64');
    r = await post('/smal/mailconcept', Object.assign({}, dm, { nieuw: true }));
    toets('doktersmaten: draad én nieuw = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: [{ naam: 'a.pdf', inhoud_base64: 'geen base64!' }] }));
    toets('doktersmaten: kapotte base64 = 400', r.st === 400 && /base64/.test(r.j.fout), JSON.stringify(r.j));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: Array.from({ length: 11 }, (x, i) => ({ naam: i + '.pdf', inhoud_base64: pdf })) }));
    toets('doktersmaten: 11 bijlagen = 400', r.st === 400, r.st);
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: [{ naam: 'groot.pdf', inhoud_base64: Buffer.alloc(12 * 1024 * 1024, 1).toString('base64') }] }));
    toets('doktersmaten: groter dan 11 MB = 400', r.st === 400 && /11 MB/.test(r.j.fout), JSON.stringify(r.j).slice(0, 200));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { draad: '', nieuw: true, klus: 'a1b2c3d4e5f60718', wie: ' Aart\nX ', wat: 'boekstuk', onderwerp: 'Proef nieuw', bijlagen: [{ naam: 'Contract proef.pdf', mime: 'application/pdf', inhoud_base64: pdf }] }));
    const a1 = n8nAanroepen[n8nAanroepen.length - 1] || {};
    toets('doktersmaten: nieuw met bijlage gemaakt', r.st === 200 && r.j.gemaakt === true && r.j.bijlagen === 1 && r.j.thread_id === '19b2c3d4e5f6a7b8' && /nieuwe mail/.test(r.j.regel) && /1 bijlage/.test(r.j.regel), JSON.stringify(r.j));
    toets('doktersmaten: n8n kreeg nieuw, lege draad, bijlage en het pod-geheim', a1.nieuw === true && a1.thread_id === '' && a1.secret === 'proef' && a1.bijlagen && a1.bijlagen[0].naam === 'Contract proef.pdf' && a1.bijlagen[0].inhoud_base64 === pdf, JSON.stringify(Object.keys(a1)));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: [{ naam: 'b.pdf', inhoud_base64: pdf }] }));
    const a2 = n8nAanroepen[n8nAanroepen.length - 1] || {};
    toets('doktersmaten: antwoord in draad met bijlage gemaakt', r.st === 200 && r.j.gemaakt === true && r.j.thread_id === 'aa11bb22cc33dd44' && a2.nieuw === undefined, JSON.stringify(r.j));
    const reg3 = (function () { try { return fs.readFileSync(path.join(d, 'vault', '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl'), 'utf8'); } catch (e) { return ''; } })();
    toets('doktersmaten: registerregel met klus, wie en wat (wv4967)', /"klus":"a1b2c3d4e5f60718","wie":"Aart X","wat":"boekstuk"/.test(reg3), reg3.slice(-300));
    toets('doktersmaten: registerregel met bijlagennaam en nieuw', /"nieuw":true/.test(reg3) && /Contract proef\.pdf/.test(reg3) && reg3.indexOf(pdf) < 0, reg3.slice(0, 300));
    fs.writeFileSync(path.join(d, 'geen-register.json'), JSON.stringify({ rijen: [{ id: 'mailconcept-doktersmaten', status: 'aan', ruim: ['nieuw'] }] }));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { bijlagen: [{ naam: 'b.pdf', inhoud_base64: pdf }] }));
    toets('doktersmaten: ruim zonder bijlagen = bijlagen 400', r.st === 400 && /bijlagen/.test(r.j.fout), r.st);
    toets('wv5304: de zin zegt niet meer dat collega\'s meekijken', (await post('/smal/mailconcept', dm)).j.regel === 'Het concept staat in de draad in het doktersmaten-postvak; David opent het daar en verstuurt zelf.');
    const n0 = n8nAanroepen.length;
    r = await post('/smal/mailconcept', Object.assign({}, dm, { opdracht: 'doktersmaten-vanzelf' }));
    toets('wv5304 vanzelf: gesprek niet na te lezen = geen concept, n8n niet aangeroepen', r.st === 200 && r.j.gemaakt === false && r.j.reden === 'onleesbaar' && n8nAanroepen.length === n0, JSON.stringify(r.j));
    r = await post('/smal/mailconcept', Object.assign({}, dm, { opdracht: 'doktersmaten-vanzelf', draad: '', nieuw: true }));
    toets('wv5304 vanzelf: nooit een nieuwe mail', r.st === 200 && r.j.gemaakt === false && n8nAanroepen.length === n0, JSON.stringify(r.j));
    fs.appendFileSync(path.join(d, 'vault', '01_Ontwikkeling', '0b-werkmap', 'conceptregister.jsonl'), JSON.stringify({ concept_id: 'r-99999', thread_id: 'aa11bb22cc33dd44', postvak: 'doktersmaten', vanzelf: true, run: '2026-12-29' }) + '\n');
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'vanzelf-lijst', run: '2026-12-29' });
    toets('wv5304 vanzelf-lijst: alleen wat de pod die dag uit zichzelf zette', r.st === 200 && JSON.stringify(r.j.concepten) === '[{"concept_id":"r-99999","thread_id":"aa11bb22cc33dd44"}]', JSON.stringify(r.j));
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'draad', postvak: 'doktersmaten', draad: 'aa11bb22cc33dd44' });
    toets('wv5304 draad in Doktersmaten: niet te lezen = 502, geen val naar privé', r.st === 502 && /\(Doktersmaten\)/.test(r.j.fout), JSON.stringify(r.j));
    r = await post('/smal/mailconcept', { secret: 'proef', opdracht: 'stuur' });
    toets('onbekende opdracht = 400 (geen concept maken)', r.st === 400, r.st);
  } finally { try { process.kill(-p.pid, 'SIGKILL'); } catch (e) {} sb.close(); n8n.close(); }
  process.exit(fout ? 1 : 0);
})();
JS
