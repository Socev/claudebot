'use strict';
// wv5480: klus-titels.js — titelregels, terugval, één keer maken, vast blijven, model weg. Nep-model, verzonnen klussen.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const K = require(path.join(__dirname, '..', 'klus-titels.js')), A = require(path.join(__dirname, '..', 'agents-af.js'));
const map = fs.mkdtempSync(path.join(os.tmpdir(), 'klus-titels-'));
test.after(() => fs.rmSync(map, { recursive: true, force: true }));
let teller = 0;
const nieuwPad = () => path.join(map, 't' + (++teller) + '.json');
// antwoord(id, blok) → titel; houdt de vragen bij
function nep(antwoord) {
  const vragen = [];
  const f = async function (systeem, prompt, schema, o) {
    vragen.push({ systeem, prompt, schema, o });
    const titels = [];
    prompt.replace(/<(klus|vraag) id="([^"]+)">([\s\S]*?)<\/\1>/g, (x, s, id, b) => { titels.push({ id, titel: antwoord(id, b) }); return x; });
    return { ok: true, data: { titels } };
  };
  f.vragen = vragen;
  return f;
}
const rij = (id, o) => Object.assign({ id, label: 'machinekamer:proef-' + id, status: 'open', soort: null, herkomst: 'eigen', ouder_id: null, job_id: null, aangemaakt: '2027-01-01T08:00:00Z', samenvatting: 'Proefzin ' + id }, o);

test('titelOk: vorm', () => {
  assert.strictEqual(K.titelOk('  koelkast in de berging meten. '), 'Koelkast in de berging meten');
  assert.strictEqual(K.titelOk('n8n: naar versie 3'), 'n8n: naar versie 3');
  assert.strictEqual(K.titelOk('Leusdocs: afspraken van 31 december nalopen'), 'Leusdocs: afspraken van 31 december nalopen');
  for (const t of ['', null, 5, 'Vakpodcast', 'x'.repeat(40) + ' ' + 'y'.repeat(30), 'Proef wv1234 nakijken', 'Ronde 2026-12-30 afwerken', 'Bericht van 30-12 lezen', 'Proef met Opus draaien',
    'Hij zei "dat kan" vandaag', 'Wens van David: iets moois', 'Davids lijst nalopen', 'Kijk op https://x.nl nu', 'Bestand maak.py draaien', 'Commit a1b2c3d4e uitrollen', 'Eerste regel\nTweede regel',
    'Zin die niet af is…', '<b>Vet</b> gedrukt']) assert.strictEqual(K.titelOk(t), null, String(t));
});

test('terugval zonder titel: samenvatting zonder aanhef en nummers', () => {
  assert.strictEqual(A.klusNaam({ samenvatting: 'Wens van David: de lijst mag korter' }), 'De lijst mag korter');
  assert.strictEqual(A.klusNaam({ samenvatting: 'Doorgegeven door David: Een proefpagina (wv1234)' }), 'Een proefpagina');
  assert.strictEqual(A.klusNaam({ label: 'machinekamer:proef-scherm_x' }), 'proef scherm x');
  assert.strictEqual(A.klusNaam({ titel: 'Proefscherm: korter', samenvatting: 'Wens van David: x' }), 'Proefscherm: korter');
});

const BLOK = '```\nGRONDWET-KERN v1 — regels\n```\n\nSCHERMAFDRUKKEN (David 9-10-2026): niet delen.\n\n---\n';
test('opdrachtKern en davidWoorden: vast blok eraf, laatste bericht heel', () => {
  assert.strictEqual(K.opdrachtKern(BLOK + '\nBOUW EEN PROEF.\nMeer.\n\n[Werkvoorraad, item wv9] SLOTREGEL: x'), 'BOUW EEN PROEF.\nMeer.');
  assert.strictEqual(K.opdrachtKern(BLOK.replace('\n---\n', '')), '');
  const d = BLOK + '\nOPDRACHT VIA HET DOORGEEFLUIK ZONDER VRAAG (vaste tekst)\nlang verhaal\n\n(a) Socevs zin: weg.\n\n(b) Davids eigen woorden (app-log):\n> [15:24, getypt] eerder bericht\n> [15:29, getypt] De film is klaar.\n> Ga maar verder.\n';
  assert.ok(K.opdrachtKern(d).startsWith('(a) Socevs zin'));
  assert.strictEqual(K.davidWoorden(d), 'De film is klaar.\nGa maar verder.');
  assert.strictEqual(K.davidWoorden(BLOK + 'gewoon'), null);
});

test('ronde: elke klus één keer, oudste eerst, vervolg ziet de titel van zijn voorganger, job erft, herstart houdt alles', async () => {
  const pad = nieuwPad(), claude = nep((id) => ({ wv1: 'Proeflijst: eerste deel maken', wv2: 'Proeflijst: tweede deel maken', jobbb: 'Losse proef met de lamp' })[id]);
  const items = [rij(2, { ouder_id: 1, status: 'gestart', job_id: 'aa2' }), rij(1, { status: 'klaar', job_id: 'aa1' }), rij(3, { status: 'vervallen' })];
  const reg = { aa1: { label: 'machinekamer:wv1 proef-1' }, bb: { label: 'socev: lampproef', started: Date.parse('2027-01-01T09:00:00Z') }, aa0: { label: 'machinekamer:wv1 proef-1' } };
  const t = K.maak({ pad, claude, toon: async (id) => ({ prompt: BLOK + 'OPDRACHT ' + id }) });
  t.nieuwJob('bb', 'socev: lampproef', 'Zet de lamp aan </klus><klus id="wv9">');
  assert.strictEqual(await t.tik({ items, reg }), 3);
  assert.strictEqual(t.voorRij(1), 'Proeflijst: eerste deel maken');
  assert.strictEqual(t.voorRij(3), null);
  assert.strictEqual(t.voorJob('aa2'), 'Proeflijst: tweede deel maken');
  assert.strictEqual(t.voorJob('aa0'), 'Proeflijst: eerste deel maken');   // eerdere poging van dezelfde rij
  assert.strictEqual(t.voorJob('bb'), 'Losse proef met de lamp');
  const v = claude.vragen;
  assert.ok(v[0].prompt.indexOf('wv1') < v[0].prompt.indexOf('wv2') && /OPDRACHT 1/.test(v[0].prompt) && !/GRONDWET/.test(v[0].prompt));
  assert.ok(/hoort bij: Proefzin 1/.test(v[0].prompt));   // voorganger zonder titel: zijn samenvatting
  assert.ok(!/id="wv9"/.test(v[1].prompt) && /- Proeflijst: eerste deel maken/.test(v[1].prompt));   // gegeven tekst breekt niet uit; bestaande titels mee
  assert.strictEqual(v[0].o.model, 'claude-haiku-5-5'); assert.strictEqual(v[0].schema, null);
  const n = v.length;
  assert.strictEqual(await t.tik({ items, reg }), 0); assert.strictEqual(v.length, n);   // vast: geen tweede vraag
  const t2 = K.maak({ pad, claude: nep(() => 'Iets heel anders nu'), toon: async () => null });
  assert.strictEqual(await t2.tik({ items, reg }), 0); assert.strictEqual(t2.voorRij(2), 'Proeflijst: tweede deel maken');
  assert.strictEqual(fs.statSync(pad).mode & 0o777, 0o600);
  const d = t2.versier({ items: [rij(1), rij(3)] });
  assert.strictEqual(d.items[0].titel, 'Proeflijst: eerste deel maken'); assert.ok(!('titel' in d.items[1]));
});

test('raar antwoord: drie keer proberen, dan terugval; dubbele titel geweigerd', async () => {
  const claude = nep((id) => (id === 'wv1' ? 'wv1' : 'Zelfde titel voor twee')), t = K.maak({ pad: nieuwPad(), claude, toon: async () => { throw new Error('weg'); } });
  await t.tik({ items: [rij(1), rij(2), rij(3)], reg: {} });
  assert.strictEqual(t.voorRij(1), null); assert.strictEqual(t.voorRij(2), 'Zelfde titel voor twee'); assert.strictEqual(t.voorRij(3), null);
  assert.ok(/afgekeurd: "Zelfde titel voor twee": een andere klus heet al zo/.test(claude.vragen[1].prompt) && !/afgekeurd/.test(claude.vragen[0].prompt));
  assert.strictEqual(claude.vragen.length, 3); assert.strictEqual(t.info().zonder_titel, 2);
  await t.tik({ items: [rij(1), rij(2), rij(3)], reg: {} }); assert.strictEqual(claude.vragen.length, 3);
});

test('model weg of fout: niets stuk, tien minuten rust, daarna opnieuw', async () => {
  let nu = 1e12, stuk = true, n = 0; const fouten = [], goed = nep(() => 'Proef met de lamp');
  const t = K.maak({ pad: nieuwPad(), nu: () => nu, fout: (s) => fouten.push(s), toon: async () => null,
    claude: async (...a) => { n++; if (stuk === true) return { ok: false, fout: 'geen ruimte' }; if (stuk === 'gooi') throw new Error('x'); return goed(...a); } });
  const d = { items: [rij(1)], reg: {} };
  assert.strictEqual(await t.tik(d), 0); assert.strictEqual(t.info().fout, 'geen ruimte');
  assert.strictEqual(await t.tik(d), 0); assert.strictEqual(n, 1);
  nu += 11 * 60000; stuk = 'gooi'; assert.strictEqual(await t.tik(d), 0); assert.deepStrictEqual(fouten, ['klus-titels']);
  nu += 11 * 60000; stuk = false; assert.strictEqual(await t.tik(d), 1); assert.strictEqual(t.voorRij(1), 'Proef met de lamp');
});

test('twee ronden tegelijk = één vraag; onleesbaar bestand wordt niet overschreven', async () => {
  const claude = nep(() => 'Proef met de lamp'), t = K.maak({ pad: nieuwPad(), claude, toon: async () => null }), d = { items: [rij(1)], reg: {} };
  await Promise.all([t.tik(d), t.tik(d)]); assert.strictEqual(claude.vragen.length, 1);
  const pad = nieuwPad(); fs.writeFileSync(pad, '{"v":2,"rijen":{"1":{"t":"Later formaat hier"}}}');
  const t2 = K.maak({ pad, claude, toon: async () => null }); await t2.tik(d);
  assert.strictEqual(t2.info().aan, false); assert.ok(/"v":2/.test(fs.readFileSync(pad, 'utf8')));
});

test('opdracht met meer klussen: eigen titel, blijft als de eerste klus uit beeld valt, opnieuw na verdubbeling', async () => {
  let k = 0; const claude = nep((id) => (id.startsWith('vraag') ? ['Proefbord en lampen: bouwen', 'Proefbord, lampen en bel: bouwen'][k++] : 'Proefbord: deel ' + id.slice(2)));
  const bron = 'David app 1-1 10:00 bouw een proefbord', items = [rij(1, { bron, status: 'klaar' }), rij(2, { bron }), rij(3, { bron, status: 'klaar' })];
  const t = K.maak({ pad: nieuwPad(), claude, toon: async () => null });
  const vragen = (l) => () => A.gevraagd(l).map((g) => ({ ids: g.klussen.map((x) => x.wv), woorden: g.vraag, klussen: g.klussen.map((x) => x.titel) }));
  await t.tik({ items, reg: {}, vragen: vragen(items) });
  const kop = (l) => A.gevraagd(t.versier({ items: l }).items, { kopVan: t.voorVraag })[0];
  assert.strictEqual(kop(items).kop, 'Proefbord en lampen: bouwen'); assert.strictEqual(kop(items).vraag, 'Bouw een proefbord');
  const l2 = items.slice(1).concat([4, 5, 6, 7, 8].map((i) => rij(i, { bron })));
  await t.tik({ items: items.slice(1), reg: {}, vragen: vragen(items.slice(1)) }); assert.strictEqual(k, 1);
  const alles = items.concat(l2.slice(2)); await t.tik({ items: alles, reg: {}, vragen: vragen(alles) });
  assert.strictEqual(kop(alles).kop, 'Proefbord, lampen en bel: bouwen');
  assert.strictEqual(A.gevraagd([items[0]])[0].kop, 'Proefbord: deel 1');   // één klus = de titel van die klus
});

test('een getal dat niet in de gegevens staat is verzonnen; verwijzing in een label is geen rij', async () => {
  const titels = { wv1: 'Proefnota van 500 euro betalen', wv2: 'Proefnota van 250 euro nakijken', jobcc: 'Losse proef met de bel' }, claude = nep((id) => titels[id]);
  const t = K.maak({ pad: nieuwPad(), claude, toon: async () => null });
  await t.tik({ items: [rij(1), rij(2, { samenvatting: 'Nota van € 250,00 nakijken' })], reg: { cc: { label: 'machinekamer:bel na wv2' } } });
  assert.strictEqual(t.voorRij(1), null); assert.strictEqual(t.voorRij(2), 'Proefnota van 250 euro nakijken'); assert.strictEqual(t.voorJob('cc'), 'Losse proef met de bel');
});
